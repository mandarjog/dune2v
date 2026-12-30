'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const media = require('../server/media');

describe('Video serving with byte ranges', () => {
  const body = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
  let dir, srv, url;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2media'));
    const file = path.join(dir, 'a.mp4');
    fs.writeFileSync(file, body);
    srv = http.createServer((req, res) => media.serve(req, res, file, body.length, { 'Content-Type': 'video/mp4' }));
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${srv.address().port}/a.mp4`;
  });
  after(() => { srv.close(); srv.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });

  const get = (range, method = 'GET') => new Promise((ok, no) => {
    http.get(url, { method, headers: range ? { Range: range } : {} }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => ok({ status: res.statusCode, h: res.headers, body: Buffer.concat(parts) }));
    }).on('error', no);
  });

  it('sends the whole file and offers ranges', async () => {
    const r = await get();
    assert.equal(r.status, 200);
    assert.equal(r.h['accept-ranges'], 'bytes');
    assert.equal(r.h['content-type'], 'video/mp4');
    assert.equal(r.h['content-length'], '1000');
    assert.deepEqual(r.body, body);
  });

  it('answers the probe Safari opens with', async () => {
    const r = await get('bytes=0-1');
    assert.equal(r.status, 206);
    assert.equal(r.h['content-range'], 'bytes 0-1/1000');
    assert.equal(r.h['content-length'], '2');
    assert.deepEqual(r.body, body.subarray(0, 2));
  });

  it('serves open-ended, suffix and overlong ranges', async () => {
    for (const [q, a, b] of [['bytes=100-199', 100, 199], ['bytes=900-', 900, 999], ['bytes=-50', 950, 999], ['bytes=-5000', 0, 999], ['bytes=990-5000', 990, 999]]) {
      const r = await get(q);
      assert.equal(r.status, 206, q);
      assert.equal(r.h['content-range'], `bytes ${a}-${b}/1000`, q);
      assert.deepEqual(r.body, body.subarray(a, b + 1), q);
    }
  });

  it('refuses ranges past the end and ignores ones it cannot read', async () => {
    const r = await get('bytes=1000-');
    assert.equal(r.status, 416);
    assert.equal(r.h['content-range'], 'bytes */1000');
    for (const q of ['bytes=5-2', 'bytes=-', 'items=0-5', 'bytes=0-1,5-6', 'nonsense']) assert.equal((await get(q)).status, 200, q);
    assert.equal(media.parseRange('bytes=0-', 0), false);
  });

  it('answers HEAD without a body', async () => {
    const r = await get('bytes=10-19', 'HEAD');
    assert.equal(r.status, 206);
    assert.equal(r.h['content-length'], '10');
    assert.equal(r.body.length, 0);
  });

  it('is wired into the server for .mp4 files', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
    assert.match(src, /'\.mp4': 'video\/mp4'/);
    assert.match(src, /require\('\.\/media'\)/);
    assert.match(src, /startsWith\('video\/'\)\)\s*\{\s*return media\.serve\(req, res, filePath, st\.size/);
  });
});
