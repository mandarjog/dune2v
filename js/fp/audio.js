/* global Dune2 */
/** Synthesized positional battlefield audio for the first-person view. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let ctx = null;
  let master = null;
  let output = null;
  let tap = null;
  let noiseBuf = null;
  let engine = null;
  let wind = null;
  let gale = { wind: 0, storm: 0 };
  let voices = 0;
  let listener = { x: 0, y: 0, z: 0 };
  const lastAt = {};

  function ensure() {
    if (ctx) return true;
    const AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 6;
    master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(comp);
    comp.connect(ctx.destination);
    output = comp;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }

  function noise(loop) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = !!loop;
    return s;
  }

  function out(p) {
    if (!p) return master;
    const pan = ctx.createPanner();
    pan.panningModel = 'equalpower';
    pan.distanceModel = 'inverse';
    pan.refDistance = 12;
    pan.rolloffFactor = 1.1;
    pan.maxDistance = 600;
    pan.positionX.value = p.x;
    pan.positionY.value = p.y;
    pan.positionZ.value = p.z;
    pan.connect(master);
    return pan;
  }

  function allow(kind, p, gap) {
    if (!ctx || ctx.state !== 'running' || voices > 28) return false;
    if (p) {
      const d = Math.hypot(p.x - listener.x, p.z - listener.z);
      if (d > 350) return false;
      const now = ctx.currentTime;
      if (d > 30 && lastAt[kind] && now - lastAt[kind] < gap) return false;
      lastAt[kind] = now;
    }
    return true;
  }

  function burst(dest, t, dur, type, f0, f1, gain) {
    const s = noise();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(dest);
    voices++;
    s.onended = () => voices--;
    s.start(t, Math.random() * 1.0);
    s.stop(t + dur + 0.05);
  }

  function thump(dest, t, f0, f1, dur, gain, type) {
    const o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  function startLoops(type) {
    const light = type === 'trike' || type === 'quad';
    const air = type === 'ornithopter';
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o2.type = 'square';
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 220;
    const g = ctx.createGain();
    g.gain.value = 0.08;
    o1.connect(f);
    o2.connect(f);
    f.connect(g).connect(master);
    const n = noise(true);
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = light ? 700 : 350;
    const ng = ctx.createGain();
    ng.gain.value = 0;
    n.connect(nf).connect(ng).connect(master);
    o1.start();
    o2.start();
    n.start();
    engine = { o1, o2, f, g, n, ng, base: air ? 90 : light ? 55 : 32 };
    if (air) {
      // Wingbeat flutter on the engine tone.
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 14;
      const depth = ctx.createGain();
      depth.gain.value = 0.05;
      lfo.connect(depth).connect(g.gain);
      lfo.start();
      engine.lfo = lfo;
    }

    const w = noise(true);
    const wf = ctx.createBiquadFilter();
    wf.type = 'lowpass';
    wf.frequency.value = 420;
    const wg = ctx.createGain();
    wg.gain.value = 0.05;
    w.connect(wf).connect(wg).connect(master);
    w.start(0, 0.7);
    const h = noise(true);
    const hf = ctx.createBiquadFilter();
    hf.type = 'bandpass';
    hf.frequency.value = 2400;
    hf.Q.value = 0.6;
    const hg = ctx.createGain();
    hg.gain.value = 0;
    h.connect(hf).connect(hg).connect(master);
    h.start(0, 1.3);
    wind = { w, wf, wg, h, hf, hg };
  }

  function stopLoops() {
    if (engine) {
      engine.o1.stop();
      engine.o2.stop();
      engine.n.stop();
      if (engine.lfo) engine.lfo.stop();
      engine.g.disconnect();
      engine.ng.disconnect();
      engine = null;
    }
    if (wind) {
      wind.w.stop();
      wind.wg.disconnect();
      wind.h.stop();
      wind.hg.disconnect();
      wind = null;
    }
  }

  D.FPAudio = {
    start(type) {
      if (!ensure()) return;
      if (ctx.state === 'suspended') ctx.resume();
      stopLoops();
      startLoops(type);
    },

    stop() {
      if (ctx) stopLoops();
    },

    /** A fresh audio track carrying everything the player hears, for recording. */
    capture() {
      if (!ensure() || !ctx.createMediaStreamDestination) return null;
      if (ctx.state === 'suspended') ctx.resume();
      if (!tap) {
        tap = ctx.createMediaStreamDestination();
        output.connect(tap);
      }
      return tap.stream.getAudioTracks()[0].clone();
    },

    update(pos, fwd, speed01, throttle) {
      if (!ctx || !engine) return;
      listener = { x: pos.x, y: pos.y, z: pos.z };
      const L = ctx.listener;
      const t = ctx.currentTime;
      if (L.positionX) {
        L.positionX.value = pos.x;
        L.positionY.value = pos.y;
        L.positionZ.value = pos.z;
        L.forwardX.value = fwd.x;
        L.forwardY.value = fwd.y;
        L.forwardZ.value = fwd.z;
        L.upX.value = 0;
        L.upY.value = 1;
        L.upZ.value = 0;
      }
      const load = Math.min(1, Math.abs(speed01) * 0.8 + Math.abs(throttle) * 0.3);
      const f = engine.base * (1 + load * 1.4);
      engine.o1.frequency.setTargetAtTime(f, t, 0.15);
      engine.o2.frequency.setTargetAtTime(f * 0.5, t, 0.15);
      engine.f.frequency.setTargetAtTime(180 + load * 500, t, 0.15);
      engine.g.gain.setTargetAtTime(0.06 + load * 0.06, t, 0.15);
      engine.ng.gain.setTargetAtTime(Math.abs(speed01) * 0.12, t, 0.2);
      const howl = gale.wind * 0.6 + gale.storm;
      wind.wf.frequency.setTargetAtTime(350 + Math.sin(t * 0.3) * 120 + Math.abs(speed01) * 300 + howl * (250 + Math.sin(t * 1.3) * 120), t, 0.5);
      wind.wg.gain.setTargetAtTime(0.05 + gale.wind * 0.12 + gale.storm * 0.22, t, 0.6);
      wind.hg.gain.setTargetAtTime(gale.wind * 0.012 + gale.storm * 0.035, t, 0.6);
    },

    /** Blowing wind and sandstorm levels, each 0 to 1. */
    weather(w, s) {
      gale = { wind: w, storm: s };
    },

    shot(kind, p, own) {
      if (!allow(kind, own ? null : p, kind === 'bullet' ? 0.06 : 0.08)) return;
      const dest = out(own ? null : p);
      const t = ctx.currentTime;
      const k = own ? 0.7 : 1;
      if (kind === 'shell') {
        thump(dest, t, 110, 28, 0.9, 1.0 * k);
        burst(dest, t, 1.4, 'lowpass', 2500, 120, 1.0 * k);
        burst(dest, t, 0.12, 'highpass', 1500, 800, 0.4 * k);
      } else if (kind === 'rocket') {
        burst(dest, t, 0.7, 'bandpass', 600, 2200, 0.5 * k);
        thump(dest, t, 160, 60, 0.2, 0.4 * k);
      } else {
        for (let i = 0; i < 3; i++) {
          burst(dest, t + i * 0.07, 0.08, 'bandpass', 1800, 500, 0.6 * k);
          thump(dest, t + i * 0.07, 180, 70, 0.06, 0.3 * k, 'square');
        }
      }
    },

    explode(p, size) {
      if (!allow('boom', p, 0.07)) return;
      const dest = out(p);
      const t = ctx.currentTime;
      thump(dest, t, 80, 22, 0.8 + size * 0.5, 0.9);
      burst(dest, t, 1.2 + size, 'lowpass', 1800, 80, 0.9);
    },

    hit() {
      if (!allow('hit', null, 0)) return;
      const t = ctx.currentTime;
      thump(master, t, 140, 40, 0.4, 0.8);
      burst(master, t, 0.3, 'bandpass', 2500, 900, 0.5);
      thump(master, t, 900, 700, 0.25, 0.08, 'triangle');
    },

    radio() {
      if (!allow('radio', null, 0)) return;
      const t = ctx.currentTime;
      burst(master, t, 0.08, 'bandpass', 2000, 1800, 0.15);
      thump(master, t + 0.08, 1200, 1200, 0.07, 0.08, 'square');
      thump(master, t + 0.18, 1500, 1500, 0.09, 0.08, 'square');
      burst(master, t + 0.3, 0.1, 'bandpass', 2000, 1500, 0.12);
    },

    squelch(end) {
      if (!ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      burst(master, t, end ? 0.12 : 0.07, 'bandpass', 2400, 1600, 0.12);
      if (!end) thump(master, t, 1800, 1800, 0.04, 0.04, 'square');
    },

    bump(k) {
      if (!ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      if (lastAt.bump && t - lastAt.bump < 0.4) return;
      lastAt.bump = t;
      const g = Math.min(0.8, k);
      thump(master, t, 90, 40, 0.25, g);
      burst(master, t, 0.15, 'bandpass', 900, 400, g * 0.5);
    },

    /** Soft hiss of sand thrown up by the tracks. */
    sand(k, p) {
      if (!allow('sand', p || null, 0.15)) return;
      const dest = out(p);
      const t = ctx.currentTime;
      const dur = 0.35 + Math.random() * 0.3;
      const s = noise();
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 0.8;
      f.frequency.setValueAtTime(1800 + Math.random() * 800, t);
      f.frequency.exponentialRampToValueAtTime(900, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05 + k * 0.06, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(dest);
      voices++;
      s.onended = () => voices--;
      s.start(t, Math.random());
      s.stop(t + dur + 0.05);
    },

    /** Crunch and rattle of gravel under the tracks. */
    gravel(k, p) {
      if (!allow('gravel', p || null, 0.15)) return;
      const dest = out(p);
      const t = ctx.currentTime;
      const n = 3 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) {
        const f = 1200 + Math.random() * 2200;
        burst(dest, t + Math.random() * 0.25, 0.025 + Math.random() * 0.03, 'bandpass', f, f * 0.6, 0.08 + k * 0.1);
      }
      burst(dest, t, 0.18, 'lowpass', 700, 250, 0.06 + k * 0.06);
    },

    /** A pebble striking the hull with a short, dull thud. */
    clink(p) {
      if (!allow('clink', p || null, 0.1)) return;
      const t = ctx.currentTime;
      if (!p && lastAt.clinkMe && t - lastAt.clinkMe < 0.06) return;
      if (!p) lastAt.clinkMe = t;
      const dest = out(p);
      const f = 140 + Math.random() * 80;
      const g = 0.12 + Math.random() * 0.08;
      thump(dest, t, f, f * 0.5, 0.07 + Math.random() * 0.04, g, 'sine');
      burst(dest, t, 0.05, 'lowpass', 700 + Math.random() * 300, 180, g * 1.4);
      burst(dest, t, 0.015, 'bandpass', 1100, 700, g * 0.3);
    },

    dry() {
      if (!allow('dry', null, 0)) return;
      burst(master, ctx.currentTime, 0.04, 'highpass', 3000, 2500, 0.2);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
