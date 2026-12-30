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
