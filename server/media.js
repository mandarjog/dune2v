'use strict';
// Serves video files with HTTP byte ranges, which Safari needs before it will play them.
const fs = require('fs');

/**
 * Reads a Range header for a file of `size` bytes.
 * Returns { start, end } (inclusive), null when the whole file should be sent
 * (no header, another unit, several ranges or bad syntax), or false when the range lies outside the file.
 */
function parseRange(header, size) {
  if (typeof header !== 'string') return null;
  const m = /^bytes=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0 || size === 0) return false;
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] === '' ? Infinity : Number(m[2]);
  if (end < start) return null;
  if (start >= size) return false;
  return { start, end: Math.min(end, size - 1) };
}

/** Answers a GET or HEAD for `filePath`, whose size in bytes is `size`. */
function serve(req, res, filePath, size, headers) {
  const out = Object.assign({ 'Accept-Ranges': 'bytes' }, headers);
  const range = parseRange(req.headers.range, size);
  if (range === false) {
    res.writeHead(416, Object.assign(out, { 'Content-Range': `bytes */${size}`, 'Content-Length': 0 }));
    res.end();
    return;
  }
  if (range) {
    out['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    out['Content-Length'] = range.end - range.start + 1;
  } else out['Content-Length'] = size;
  res.writeHead(range ? 206 : 200, out);
  if (req.method === 'HEAD' || size === 0) { res.end(); return; }
  const stream = fs.createReadStream(filePath, range || undefined);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

module.exports = { parseRange, serve };
