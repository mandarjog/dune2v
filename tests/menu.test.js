'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('index.html');
const start = html.indexOf('<div id="menu-modal"');
const menu = html.slice(start, html.indexOf('<div id="help-modal"'));

describe('Main menu', () => {
  it('keeps every control the game binds', () => {
    assert.ok(start > 0);
    const ids = ['menu-title', 'btn-continue', 'btn-start', 'btn-start-mass', 'opt-mcv-start', 'opt-recharge', 'opt-worms',
      'sp-house-pick', 'sp-house-hint', 'mp-name-input', 'mp-house-pick', 'mp-title-input', 'btn-mp-host', 'btn-live',
      'btn-replays', 'mp-code-input', 'btn-mp-join', 'btn-help-menu-footer', 'btn-unit-info', 'btn-feedback', 'menu-build-rev'];
    for (const id of ids) {
      assert.equal(html.split(`id="${id}"`).length - 1, 1, id + ' appears once');
      assert.ok(menu.includes(`id="${id}"`), id + ' is in the menu');
    }
    for (const id of ['opt-mcv-start', 'opt-recharge', 'opt-worms']) assert.ok(menu.includes(`for="${id}"`));
    assert.match(menu, /id="btn-continue"[^>]*style="display: none"/);
  });

  it('offers the three houses in both pickers', () => {
    for (const g of ['sp-house-pick', 'mp-house-pick']) {
      const at = menu.indexOf(`id="${g}"`);
      const chips = [...menu.slice(at, at + 2000).matchAll(/class="house-chip house-(\w+)[^"]*"\s+data-house="(\w+)"/g)].slice(0, 3);
      assert.deepEqual(chips.map((c) => c[2]), ['atreides', 'harkonnen', 'ordos']);
    }
  });

  it('loads its rendered images locally within budget', () => {
    const srcs = [...menu.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(srcs.length, 4);
    let total = 0;
    for (const s of srcs) {
      assert.match(s, /^assets\/menu\/\w+\.jpg$/);
      const buf = fs.readFileSync(path.join(root, s));
      assert.equal(buf.readUInt16BE(0), 0xffd8, s + ' is a JPEG');
      total += buf.length;
    }
    assert.ok(total < 1.5 * 1024 * 1024, 'menu images total ' + total);
  });

  it('scopes its styles to the menu and uses no external fonts', () => {
    assert.ok(html.includes('href="css/menu.css"'));
    const css = read('css/menu.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/@import|@font-face|url\(/.test(css));
    const flat = css.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').replace(/@media[^{]+\{/g, '');
    const sels = [...flat.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(','));
    assert.ok(sels.length > 20);
    for (const s of sels) assert.ok(s.trim().startsWith('#menu-modal'), 'unscoped: ' + s.trim());
  });
});

describe('Main menu video', () => {
  const tag = (menu.match(/<video[^>]*>/) || [''])[0];
  const attr = (n) => (tag.match(new RegExp(`\\s${n}="([^"]*)"`)) || [])[1];

  it('is a silent inline loop over a matching still', () => {
    for (const a of ['autoplay', 'muted', 'loop', 'playsinline']) assert.match(tag, new RegExp(`\\s${a}[\\s>]`));
    assert.doesNotMatch(tag, /\scontrols[\s>]/);
    assert.equal(attr('poster'), menu.match(/<img[^>]*src="([^"]+)"/)[1]);
    assert.ok(html.indexOf('src="js/menuvideo.js"') > html.indexOf('src="js/main.js"'));
    assert.match(read('css/menu.css'), /prefers-reduced-motion: reduce\)\s*\{[^@]*\.tm-backdrop-video \{ display: none; \}/);
  });

  it('ships a faststart H.264 file without sound, within 8 MB', () => {
    const src = attr('data-src');
    assert.match(src, /^assets\/menu\/\w+\.mp4$/);
    const buf = fs.readFileSync(path.join(root, src));
    assert.ok(buf.length <= 8 * 1024 * 1024, 'video is ' + buf.length);
    const boxes = [];
    for (let at = 0; at + 8 <= buf.length;) {
      const n = buf.readUInt32BE(at);
      assert.ok(n >= 8);
      boxes.push(buf.toString('latin1', at + 4, at + 8));
      at += n;
    }
    assert.equal(boxes[0], 'ftyp');
    assert.ok(boxes.indexOf('moov') > 0 && boxes.indexOf('moov') < boxes.indexOf('mdat'), 'moov before mdat');
    const moov = buf.subarray(0, buf.indexOf('mdat'));
    assert.ok(moov.includes('avc1'), 'H.264');
    assert.ok(!moov.includes('soun'), 'no audio track');
    const mvhd = moov.indexOf('mvhd') + 4;
    const secs = moov.readUInt32BE(mvhd + 16) / moov.readUInt32BE(mvhd + 12);
    assert.ok(secs >= 8 && secs <= 15, 'loop lasts ' + secs);
  });

  // A stand-in page for js/menuvideo.js.
  function page({ hidden = false, calm = false, reject = null } = {}) {
    const vm = require('node:vm');
    const classes = (init) => { const s = new Set(init); return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c) }; };
    const on = {};
    let watch, change;
    const menu = { classList: classes(hidden ? ['hidden'] : []) };
    const video = {
      classList: classes([]), paused: true, src: '', plays: 0,
      getAttribute: () => 'v.mp4',
      addEventListener: (k, f) => { on[k] = f; },
      play() { this.plays++; if (reject) return Promise.reject(Object.assign(new Error(reject), { name: reject })); this.paused = false; on.playing(); return Promise.resolve(); },
      pause() { this.paused = true; },
    };
    const mq = { matches: calm, addEventListener: (k, f) => { change = f; } };
    const win = { matchMedia: () => mq, MutationObserver: class { constructor(f) { watch = f; } observe() {} } };
    vm.runInNewContext(read('js/menuvideo.js'), { window: win });
    const ctl = win.Dune2.MenuVideo.attach(menu, video, win);
    return {
      video, ctl, on, live: () => video.classList.contains('tm-playing'),
      show(v) { menu.classList[v ? 'remove' : 'add']('hidden'); watch(); },
      calm(v) { mq.matches = v; change(); },
    };
  }
  const tick = () => new Promise((r) => setImmediate(r));

  it('plays while the menu shows and rests while it is hidden', () => {
    const p = page();
    assert.equal(p.video.src, 'v.mp4');
    assert.ok(p.video.muted && !p.video.paused && p.live());
    p.show(false);
    assert.ok(p.video.paused);
    p.on.playing();
    assert.ok(p.video.paused, 'stays paused');
    p.show(true);
    assert.ok(!p.video.paused && p.live());
  });

  it('loads nothing until the menu is first shown', () => {
    const p = page({ hidden: true });
    assert.equal(p.video.src, '');
    p.show(true);
    assert.ok(!p.video.paused);
  });

  it('keeps the still when motion is reduced', () => {
    const p = page({ calm: true });
    assert.equal(p.video.src, '');
    assert.ok(!p.live());
    p.calm(false);
    assert.ok(p.live());
    p.calm(true);
    assert.ok(p.video.paused && !p.live());
  });

  it('falls back to the still when playback fails', async () => {
    const p = page({ reject: 'NotAllowedError' });
    await tick();
    assert.ok(p.ctl.failed() && !p.live());
    p.show(false); p.show(true);
    assert.equal(p.video.plays, 1);

    const q = page();
    q.on.error();
    assert.ok(q.ctl.failed() && !q.live() && q.video.paused);

    const r = page({ reject: 'AbortError' });
    await tick();
    assert.ok(!r.ctl.failed(), 'an interrupted start is no failure');
  });
});
