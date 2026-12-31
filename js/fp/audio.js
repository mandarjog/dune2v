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
  let gale = { wind: 0, storm: 0, rain: 0 };
  let showerBuf = null, rumbleBuf = null, shower = null, thunderBus = null;
  let stormJob = null, lateBolt = null;
  let voices = 0;
  const tails = []; // when long bursts give back their voice
  let listener = { x: 0, y: 0, z: 0 };
  const lastAt = {};
  let ground = null; // recorded sound of driving, laid out as in CLIPS: [start, length, count]
  let groundLoad = null;
  let rolling = null;
  const CLIPS = { sand: [0.5, 12, 1], gravel: [13.55, 7, 1], kick: [21.1, 1.1, 6], scatter: [28, 0.7, 4], knock: [31, 0.22, 8] };

  function loadGround() {
    if (groundLoad || !global.fetch) return;
    groundLoad = global.fetch('assets/fp/ground.m4a')
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('ground sounds: ' + r.status))))
      .then((b) => new Promise((ok, no) => ctx.decodeAudioData(b, ok, no)))
      .then((buf) => {
        ground = buf;
        if (engine && !engine.lfo) startRolling();
      })
      .catch((e) => console.warn('Could not load ground sounds', e));
  }

  /** One clip played round and round without a seam. */
  function roll(name) {
    const [t, len] = CLIPS[name];
    const s = ctx.createBufferSource();
    s.buffer = ground;
    s.loop = true;
    s.loopStart = t;
    s.loopEnd = t + len;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0;
    f.frequency.value = 3000;
    const g = ctx.createGain();
    g.gain.value = 0;
    s.connect(f).connect(g).connect(master);
    s.start(0, t + Math.random() * len);
    return { s, f, g };
  }
  function startRolling() {
    if (ground && !rolling) rolling = { sand: roll('sand'), gravel: roll('gravel'), soft: 0 };
  }
  function clip(name, dest, gain, rate) {
    const [t0, len, n] = CLIPS[name];
    const t = t0 + Math.floor(Math.random() * n) * (len + 0.05);
    const s = ctx.createBufferSource();
    s.buffer = ground;
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    // Ramp the ends so a decoder's small offset cannot click.
    const now = ctx.currentTime, dur = len / rate;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.004);
    g.gain.setValueAtTime(gain, now + dur * 0.8);
    g.gain.linearRampToValueAtTime(0, now + dur);
    s.connect(g).connect(dest);
    voices++;
    s.onended = () => voices--;
    s.start(now, t, len);
  }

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
    if (!ctx || ctx.state !== 'running') return false;
    for (let i = tails.length - 1; i >= 0; i--) if (tails[i] <= ctx.currentTime) (tails.splice(i, 1), voices--);
    if (voices > 28) return false;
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
    // Loop, or a long blast runs off the end of the noise and is cut short.
    const s = noise(true);
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(dest);
    voices++;
    const off = Math.random() * 1.0, left = noiseBuf.duration - off;
    // A fading tail past the end of the buffer holds no voice, so it crowds out no new sound.
    if (dur + 0.05 > left) tails.push(t + left);
    else s.onended = () => voices--;
    s.start(t, off);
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
    if (!air) {
      loadGround();
      startRolling();
    }
  }

  // Rain and thunder are synthesized a slice at a time, so the first drops do not stall a frame.
  function* buffer(secs, fill) {
    const b = ctx.createBuffer(2, Math.floor(ctx.sampleRate * secs), ctx.sampleRate);
    for (let c = 0; c < 2; c++) yield* fill(b.getChannelData(c), ctx.sampleRate);
    return b;
  }
  /** Soft wash of falling rain with single drops pattering through it. */
  function makeShower() {
    return buffer(5, function* (d, sr) {
      let lo = 0, hi = 0;
      for (let i = 0; i < d.length; i++) {
        const n = Math.random() * 2 - 1;
        lo += (n - lo) * 0.35;
        hi += (lo - hi) * 0.06;
        d[i] = (lo - hi) * 0.8;
        if (i % 32768 === 32767) yield;
      }
      for (let k = 0; k < 2500; k++) {
        const at = Math.floor(Math.random() * d.length), len = Math.floor(sr * (0.002 + Math.random() * 0.006));
        const a = Math.pow(Math.random(), 4) * 0.5, w = (Math.PI * 2 * (900 + Math.random() * 3500)) / sr;
        for (let i = 0; i < len * 3; i++) d[(at + i) % d.length] += a * Math.exp(-i / (len * 0.6)) * (Math.sin(i * w) * 0.6 + (Math.random() - 0.5));
        if (k % 25 === 24) yield;
      }
    });
  }
  /** Deep rolling noise for thunder. */
  function makeRumble() {
    return buffer(7, function* (d, sr) {
      let a = 0, b = 0, c = 0, peak = 0, e = 0;
      const n = d.length, rolls = Array.from({ length: 9 }, () => [0.3 + Math.random() * 3.5, 0.25 + Math.random() * 0.7]);
      const k = 900 / sr;
      for (let i = 0; i < n; i++) {
        const t = i / sr, x = Math.random() * 2 - 1;
        a += (x - a) * k; b += (a - b) * k; c += (b - c) * k * 0.12;
        if (i % 64 === 0) {
          e = 0.35;
          for (const [at, w] of rolls) { const o = (t - at) / w; e += Math.exp(-o * o) * 0.5; }
          e *= Math.min(1, t / 0.35) * Math.pow(1 - i / n, 1.6);
          if (i % 32768 === 32704) yield;
        }
        d[i] = (b - c) * e;
        peak = Math.max(peak, Math.abs(d[i]));
      }
      for (let i = 0; i < n; i++) d[i] /= peak;
    });
  }
  function* makeStorm() {
    showerBuf = yield* makeShower();
    rumbleBuf = yield* makeRumble();
  }
  /** Carry on synthesizing for about 2 ms; true once everything is ready. */
  function brewStorm() {
    if (rumbleBuf) return true;
    stormJob = stormJob || makeStorm();
    const clock = global.performance || Date, end = clock.now() + 2;
    for (let i = 0; i < 16; i++) {
      if (stormJob.next().done) return !(stormJob = null);
      if (clock.now() > end) break;
    }
    return false;
  }
  function startShower() {
    const s = ctx.createBufferSource();
    s.buffer = showerBuf;
    s.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0;
    s.connect(g).connect(master);
    s.start(0, Math.random() * 4);
    shower = { s, g };
  }

  function stopLoops() {
    lateBolt = null;
    if (shower) (shower.s.stop(), shower.g.disconnect(), (shower = null));
    if (thunderBus) (thunderBus.disconnect(), (thunderBus = null));
    if (rolling) {
      for (const r of [rolling.sand, rolling.gravel]) (r.s.stop(), r.g.disconnect());
      rolling = null;
    }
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

  function rumble(dist, power, at) {
    if (!thunderBus) (thunderBus = ctx.createGain()).connect(master);
    // Hold the delay short of the truth so flash and rumble read as one event.
    const t = Math.max(ctx.currentTime, at + 0.3 + dist / 900), near = 1 - Math.min(1, dist / 1600);
    const s = ctx.createBufferSource();
    s.buffer = rumbleBuf;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 350 + near * 900;
    const g = ctx.createGain();
    g.gain.value = 0.12 + power * 0.25 + near * 0.25;
    s.connect(f).connect(g).connect(thunderBus);
    s.start(t, Math.random() * 0.2);
    if (near > 0.4) burst(thunderBus, t, 1.2, 'lowpass', 3500, 200, (near - 0.4) * 1.5);
  }

  const GROUND = { sand: 0.4, gravel: 0.32, kick: 0.2, scatter: 0.22, knock: 0.22 };
  /** Keep repeats of the driver's own ground sounds apart, and thin out those of others. */
  function rest(kind, p, gap) {
    const key = kind + (p ? 'Other' : 'Me'), t = ctx.currentTime;
    if (lastAt[key] && t - lastAt[key] < gap) return false;
    lastAt[key] = t;
    return true;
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
      engine.ng.gain.setTargetAtTime(Math.abs(speed01) * 0.12 * (rolling ? 1 - rolling.soft : 1), t, 0.2);
      const howl = gale.wind * 0.6 + gale.storm;
      wind.wf.frequency.setTargetAtTime(350 + Math.sin(t * 0.3) * 120 + Math.abs(speed01) * 300 + howl * (250 + Math.sin(t * 1.3) * 120), t, 0.5);
      wind.wg.gain.setTargetAtTime(0.05 + gale.wind * 0.12 + gale.storm * 0.22, t, 0.6);
      wind.hg.gain.setTargetAtTime(gale.wind * 0.012 * (1 - gale.rain) + gale.storm * 0.035, t, 0.6);
      if ((gale.rain > 0.01 || lateBolt) && brewStorm() && lateBolt) {
        const [dist, power, at] = lateBolt;
        lateBolt = null;
        rumble(dist, power, at);
      }
      if (gale.rain > 0.01 && !shower && showerBuf) startShower();
      if (shower) shower.g.gain.setTargetAtTime(gale.rain * 0.22, t, 0.6);
    },

    /** Blowing wind, sandstorm and rain levels, each 0 to 1. */
    weather(w, s, r) {
      gale.wind = w;
      gale.storm = s;
      gale.rain = r || 0;
    },

    /** Thunder from a strike `dist` meters off, arriving late as sound does. */
    thunder(dist, power) {
      if (!wind || !allow('thunder', null, 0)) return;
      if (rumbleBuf) rumble(dist, power, ctx.currentTime);
      else lateBolt = [dist, power, ctx.currentTime];
    },

    shot(kind, p, own, late) {
      if (!allow(kind, own ? null : p, kind === 'bullet' ? 0.06 : 0.08)) return;
      const dest = out(own ? null : p);
      const t = ctx.currentTime + (late > 0 && !own ? Math.min(late, 0.5) : 0);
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

    explode(p, size, late) {
      if (!allow('boom', p, 0.07)) return;
      const dest = out(p);
      const t = ctx.currentTime + (late > 0 ? Math.min(late, 0.5) : 0);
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

    /** Tracks rolling over loose ground: pace, and the share of them in sand and in gravel. */
    ground(pace, sand, gravel) {
      if (!rolling) return;
      const t = ctx.currentTime, k = Math.min(1, pace * 1.1);
      const set = (r, g) => {
        r.g.gain.setTargetAtTime(g * Math.sqrt(k), t, k > 0.02 ? 0.25 : 0.35);
        r.f.frequency.setTargetAtTime(1800 + k * 6000, t, 0.3);
        r.s.playbackRate.setTargetAtTime(0.75 + k * 0.3, t, 0.3);
      };
      // Near full pace this clip plays just as recorded, and slower it only mellows a little.
      const ks = k, r = rolling.sand;
      r.g.gain.setTargetAtTime(GROUND.sand * sand * Math.sqrt(ks), t, k > 0.02 ? 0.25 : 0.35);
      r.f.frequency.setTargetAtTime(3000 + ks * 11000, t, 0.3);
      r.s.playbackRate.setTargetAtTime(0.85 + ks * 0.15, t, 0.3);
      set(rolling.gravel, GROUND.gravel * gravel);
      // Sand swallows the grind of the tracks.
      rolling.soft = 0.85 * sand + 0.5 * gravel;
    },

    /** A spill of sand thrown off the tracks. */
    sand(k, p) {
      if (!ground || !allow('sand', p || null, 0.5) || !rest('sand', p, 0.45)) return;
      clip('kick', out(p), GROUND.kick * (0.5 + 0.5 * k) * (0.7 + Math.random() * 0.4), 0.92 + Math.random() * 0.16);
    },

    /** Gravel scattered from under the tracks. */
    gravel(k, p) {
      if (!ground || !allow('gravel', p || null, 0.5) || !rest('gravel', p, 0.35)) return;
      clip('scatter', out(p), GROUND.scatter * (0.5 + 0.5 * k) * (0.7 + Math.random() * 0.4), 0.85 + Math.random() * 0.2);
    },

    /** A pebble knocking against the hull. */
    clink(p) {
      if (!ground || !allow('clink', p || null, 0.3) || !rest('clink', p, 0.09)) return;
      clip('knock', out(p), GROUND.knock * (0.5 + Math.random() * 0.5), 0.85 + Math.random() * 0.3);
    },

    dry() {
      if (!allow('dry', null, 0)) return;
      burst(master, ctx.currentTime, 0.04, 'highpass', 3000, 2500, 0.2);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
