'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'audio.js'), 'utf8');

/** Just enough of Web Audio to see which sources start, when, and for how long. */
function load() {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  const node = (o) => Object.assign({ connect: (d) => d, disconnect() {} }, o);
  const started = [];
  const source = (o) => {
    const s = node(Object.assign({ start: (t = 0, off = 0) => ((s.t = t), (s.off = off), started.push(s)), stop: (t) => (s.end = t) }, o));
    return s;
  };
  class AudioContext {
    constructor() {
      Object.assign(this, { state: 'running', currentTime: 10, sampleRate: 8000, destination: node(), listener: {} });
    }
    createDynamicsCompressor() { return node({ threshold: param(), ratio: param() }); }
    createGain() { return node({ gain: param() }); }
    createBiquadFilter() { return node({ frequency: param(), Q: param() }); }
    createPanner() { return node({ positionX: param(), positionY: param(), positionZ: param() }); }
    createOscillator() { return source({ frequency: param() }); }
    createBufferSource() { return source({ loop: false, playbackRate: param() }); }
    createBuffer(ch, length, sampleRate) {
      const data = Array.from({ length: ch }, () => new Float32Array(length));
      return { numberOfChannels: ch, length, duration: length / sampleRate, getChannelData: (c) => data[c] };
    }
  }
  let ctx;
  const win = { AudioContext: function () { return (ctx = new AudioContext()); }, performance };
  win.window = win;
  vm.runInNewContext(SRC, win);
  const A = win.Dune2.FPAudio;
  A.start('combatTank');
  const update = () => A.update({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: -1 }, 0, 0);
  update();
  started.length = 0;
  const stereo = (secs) => started.find((s) => s.buffer && s.buffer.numberOfChannels === 2 && s.buffer.duration === secs);
  return { A, ctx, started, update, stereo };
}

describe('FPAudio', () => {
  it('has noise for the whole length of every blast', () => {
    const { A, started } = load();
    const p = { x: 5, y: 2, z: 5 };
    A.shot('shell', p, true);
    for (const size of [0.3, 0.9, 1.8, 3]) A.explode(p, size);
    const bursts = started.filter((s) => s.buffer);
    assert.equal(bursts.length, 6);
    for (const s of bursts) assert.ok(s.loop || s.off + (s.end - s.t) <= s.buffer.duration, 'blast outruns its noise');
  });

  it('does not let long fading tails crowd out new sounds', () => {
    const { A, ctx, started } = load();
    const p = { x: 5, y: 2, z: 5 };
    for (let i = 0; i < 40; i++) A.explode(p, 3);
    assert.equal(started.filter((s) => s.buffer).length, 29);
    started.length = 0;
    A.dry();
    assert.equal(started.length, 0);
    ctx.currentTime += 2.01; // the tails still have two seconds to run
    A.dry();
    assert.equal(started.length, 1);
  });

  it('spreads rain synthesis over several frames', () => {
    const { A, update, stereo } = load();
    A.weather(0.4, 0, 1);
    update();
    assert.equal(stereo(5), undefined);
    for (let i = 0; i < 1000 && !stereo(5); i++) update();
    const rain = stereo(5);
    assert.ok(rain && rain.loop);
    for (let c = 0; c < 2; c++) assert.ok(rain.buffer.getChannelData(c).some((v) => Math.abs(v) > 0.05));
  });

  it('holds thunder back until its rumble is ready, keeping its arrival time', () => {
    const { A, update, stereo } = load();
    A.thunder(900, 1);
    assert.equal(stereo(7), undefined);
    for (let i = 0; i < 1000 && !stereo(7); i++) update();
    const t = stereo(7);
    assert.ok(t);
    assert.ok(Math.abs(t.t - 11.3) < 1e-9);
    for (let c = 0; c < 2; c++) assert.ok(Math.abs(t.buffer.getChannelData(c).reduce((m, v) => Math.max(m, Math.abs(v)), 0) - 1) < 1e-6);
  });

  it('drops waiting thunder when the view is left', () => {
    const { A, update, stereo } = load();
    A.thunder(900, 1);
    A.stop();
    A.start('combatTank');
    A.weather(0.4, 0, 1);
    for (let i = 0; i < 1000; i++) update();
    assert.equal(stereo(7), undefined);
    A.thunder(900, 1);
    assert.ok(stereo(7));
  });
});
