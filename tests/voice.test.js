'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'voice.js'), 'utf8');

function load(langs, mode) {
  const spoken = [];
  const shown = [];
  const voices = langs.map((v) => (typeof v === 'string' ? { lang: v, name: 'Voice ' + v } : v));
  const win = {
    performance,
    speechSynthesis: { getVoices: () => voices, cancel() {}, speak: (u) => spoken.push(u) },
    SpeechSynthesisUtterance: function (text) {
      this.text = text;
    },
  };
  win.window = win;
  vm.runInNewContext(SRC, win);
  const V = win.Dune2.FPVoice;
  if (mode) V.setMode(mode);
  V.start((who, text, lang) => shown.push({ who, text, lang }));
  return { V, spoken, shown };
}

describe('FPVoice', () => {
  it('has every line in every language', () => {
    const { V } = load([]);
    for (const id of ['zh', 'mr', 'hi']) {
      for (const k in V.LINES) {
        assert.equal(V.TRANSLATIONS[id][k].length, V.LINES[k].length, id + '.' + k);
        for (const line of V.TRANSLATIONS[id][k]) assert.ok(line.length > 0);
      }
    }
  });

  it('speaks English in British, French and German accents by default', () => {
    const { V, spoken, shown } = load(['en-US', 'zh-CN', 'hi-IN', 'en-GB', 'fr-FR', 'de-DE']);
    assert.equal(V.mode(), 'en');
    for (let i = 0; i < 4; i++) V.say('none', true);
    assert.deepEqual(spoken.map((u) => u.voice.lang), ['en-GB', 'fr-FR', 'de-DE', 'en-GB']);
    for (const l of shown) assert.equal(l.text, V.LINES.none[0]);
    assert.equal(spoken[0].text, V.LINES.none[0]);
    assert.notEqual(spoken[1].text, V.LINES.none[0]); // respelled for the French voice
  });

  it('prefers clear voices for each accent', () => {
    const { V, spoken } = load([
      { lang: 'en-GB', name: 'Flo (English (United Kingdom))' },
      { lang: 'en-GB', name: 'Daniel' },
      { lang: 'fr-FR', name: 'Eddy (French (France))' },
      { lang: 'fr-CA', name: 'Amélie' },
      { lang: 'fr-FR', name: 'Thomas' },
      { lang: 'de-DE', name: 'Shelley (German (Germany))' },
      { lang: 'de-DE', name: 'Anna' },
    ]);
    for (let i = 0; i < 30; i++) V.say('hold', true);
    assert.deepEqual([...new Set(spoken.map((u) => u.voice.name))].sort(), ['Anna', 'Daniel', 'Thomas']);
  });

  it('falls back to plain English without accent voices', () => {
    const { V, spoken } = load(['en-US']);
    for (let i = 0; i < 3; i++) V.say('none', true);
    for (const u of spoken) {
      assert.equal(u.voice.lang, 'en-US');
      assert.equal(u.text, V.LINES.none[0]);
    }
  });

  it('M steps through English, Multilingual and Off', () => {
    const { V, spoken } = load(['en-GB']);
    assert.equal(V.cycle(), 'Multilingual');
    assert.equal(V.cycle(), 'Off');
    assert.equal(V.say('hold', true), false);
    assert.equal(spoken.length, 0);
    assert.equal(V.cycle(), 'English');
    assert.ok(V.say('hold', true));
  });

  it('never hands "!" or ":" to a voice of another language', () => {
    for (const mode of ['en', 'multi']) {
      const { V, spoken, shown } = load(['en-US', 'fr-FR', 'de-DE', 'zh-CN', 'mr-IN', 'hi-IN'], mode);
      for (const k in V.LINES) for (let i = 0; i < 24; i++) { V.start((who, text, lang) => shown.push({ who, text, lang })); V.say(k, true); }
      let foreign = 0;
      for (const u of spoken) {
        if (u.lang.startsWith('en')) continue;
        foreign++;
        assert.ok(!/[!！?？:：]/.test(u.text), u.text);
      }
      assert.ok(foreign > 0);
      assert.ok(shown.some((l) => /[!！]/.test(l.text)));
    }
  });

  it('only subtitles a line in a language the browser cannot speak', () => {
    const { V, spoken, shown } = load(['en-US'], 'multi');
    for (let i = 0; i < 4; i++) assert.ok(V.say('attack', true));
    assert.equal(shown.length, 4);
    assert.deepEqual(spoken.map((u) => u.lang), ['en-US']);
  });

  it('cycles English, Chinese, Marathi and Hindi in multilingual mode', () => {
    const { V, spoken, shown } = load(['en-US', 'zh-HK', 'zh-CN', 'mr-IN', 'hi-IN'], 'multi');
    assert.ok(V.say('hold', true));
    assert.equal(V.say('hold'), false); // a dropped line keeps its turn
    V.say('hold', true);
    V.stop();
    V.start((who, text, lang) => shown.push({ who, text, lang }));
    for (let i = 0; i < 3; i++) V.say('hold', true);
    const want = ['en-US', 'zh-CN', 'mr-IN', 'hi-IN', 'en-US'];
    assert.deepEqual(spoken.map((u) => u.voice.lang), want);
    assert.deepEqual(shown.map((l) => l.lang), want);
    assert.ok(V.TRANSLATIONS.mr.hold.includes(spoken[2].text));
  });

  it('reads Marathi with a Hindi voice when no Marathi voice exists', () => {
    const { V, spoken, shown } = load(['en-US', 'zh-CN', 'hi-IN'], 'multi');
    for (let i = 0; i < 3; i++) V.say('storm', true);
    assert.equal(shown[2].lang, 'mr-IN');
    assert.ok(shown[2].text.includes('ळ'));
    assert.equal(spoken[2].voice.lang, 'hi-IN');
    assert.ok(!spoken[2].text.includes('ळ'));
  });
});
