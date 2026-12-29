'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'voice.js'), 'utf8');

function load(langs) {
  const spoken = [];
  const shown = [];
  const voices = langs.map((lang) => ({ lang, name: 'Voice ' + lang }));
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

  it('cycles English, Chinese, Marathi and Hindi', () => {
    const { V, spoken, shown } = load(['en-US', 'zh-HK', 'zh-CN', 'mr-IN', 'hi-IN']);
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
    const { V, spoken, shown } = load(['en-US', 'zh-CN', 'hi-IN']);
    for (let i = 0; i < 3; i++) V.say('storm', true);
    assert.equal(shown[2].lang, 'mr-IN');
    assert.ok(shown[2].text.includes('ळ'));
    assert.equal(spoken[2].voice.lang, 'hi-IN');
    assert.ok(!spoken[2].text.includes('ळ'));
  });
});
