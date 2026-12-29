/* global Dune2 */
/** Ambient wind gusts, sandstorms and thunderstorms. Presentation only: the simulation never reads it. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // Map directions the wind blows toward. North is -y.
  const DIRS = [
    { x: 0, y: -1, label: 'South to north' },
    { x: 1, y: 0, label: 'West to east' },
  ];
  const KINDS = ['calm', 'wind', 'storm', 'rain'];
  const big = (kind) => kind === 'storm' || kind === 'rain';
  const states = new WeakMap();

  const between = (a, b) => a + Math.random() * (b - a);
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const ease = (v) => {
    const t = clamp01(v);
    return t * t * (3 - 2 * t);
  };

  function param() {
    if (typeof location === 'undefined') return null;
    const w = (new URLSearchParams(location.search).get('weather') || '').toLowerCase();
    const k = { thunderstorm: 'rain', sandstorm: 'storm' }[w] || w;
    return KINDS.includes(k) ? k : null;
  }

  function begin(s, kind) {
    s.kind = kind;
    s.t = 0;
    s.seq++;
    if (kind === 'calm') {
      s.dur = between(18, 40);
      return;
    }
    s.dir = DIRS[s.turn++ % DIRS.length];
    if (kind === 'wind') {
      s.dur = between(11, 17);
      s.rise = 3;
      s.fall = 4;
      s.peak = between(0.7, 1);
    } else {
      s.dur = between(45, 60);
      s.rise = 10;
      s.fall = 10;
      s.peak = 1;
      // Sandstorms and thunderstorms take turns.
      s.nextBig = kind === 'storm' ? 'rain' : 'storm';
      s.strikeIn = between(1, 2.5);
      s.stormIn = between(180, 300);
    }
  }

  function levels(s) {
    s.wind = 0;
    s.storm = 0;
    s.front = 0;
    s.rain = 0;
    if (s.kind === 'calm') return;
    const out = ease((s.dur - s.t) / s.fall);
    const gust = 0.85 + 0.15 * Math.sin(s.clock * 0.9) * Math.sin(s.clock * 0.37 + 1);
    if (s.kind === 'wind') {
      s.wind = s.peak * ease(s.t / s.rise) * out * gust;
      return;
    }
    if (s.kind === 'rain') {
      s.rain = ease(s.t / s.rise) * out;
      s.wind = 0.45 * s.rain * gust;
      return;
    }
    // The storm front rolls in from upwind and swallows the view as it arrives.
    s.front = clamp01(s.t / s.rise);
    s.storm = ease((s.front - 0.55) / 0.45) * out;
    s.wind = ease(s.t / (s.rise * 0.6)) * out * gust;
  }

  /** Let loose a bolt of lightning. */
  function strike(s) {
    const pulses = [[0, 1]];
    for (let i = 0, n = 1 + Math.floor(Math.random() * 3), t = 0; i < n; i++) pulses.push([(t += between(0.08, 0.2)), between(0.45, 0.95)]);
    const dist = between(350, 1400);
    s.bolt = { id: s.bolt ? s.bolt.id + 1 : 1, t: 0, dist, side: between(-0.6, 0.6), any: between(0, Math.PI * 2), ahead: Math.random() < 0.8, power: 1 - ((dist - 350) / 1050) * 0.5, pulses };
    s.strikeIn = between(3, 9);
  }
  function lightning(s, dt) {
    if (s.bolt) s.bolt.t += dt;
    if (s.rain > 0.6 && (s.strikeIn -= dt) <= 0) strike(s);
    s.flash = 0;
    if (s.bolt && s.bolt.t < 1.6) {
      for (const [at, k] of s.bolt.pulses) if (s.bolt.t >= at) s.flash = Math.max(s.flash, k * Math.exp(-(s.bolt.t - at) * 9));
      s.flash = Math.max(s.flash, 0.25 * Math.exp(-s.bolt.t * 2.5)) * s.bolt.power * clamp01(s.rain * 1.5);
    }
  }

  function speed(s) {
    return s.wind * 14 + s.storm * 12;
  }

  function create() {
    const s = { kind: 'calm', t: 0, dur: between(6, 12), stormIn: between(120, 200), turn: 0, dir: DIRS[0], clock: 0, seq: 0, travel: { x: 0, y: 0 }, hold: null, wind: 0, storm: 0, front: 0, rain: 0, wet: 0, flash: 0, bolt: null, strikeIn: 0, nextBig: 'storm' };
    const p = param();
    if (p) hold(s, p);
    return s;
  }

  function hold(s, kind) {
    begin(s, kind);
    s.hold = kind;
    if (kind !== 'calm') s.t = s.rise;
    levels(s);
    if (kind === 'rain') s.wet = 1;
  }

  // ---- Top-down overlay ----
  let puff = null;
  function puffSprite() {
    if (puff) return puff;
    const S = 128;
    puff = document.createElement('canvas');
    puff.width = puff.height = S;
    const g = puff.getContext('2d');
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      const r = i ? 18 + (i % 3) * 6 : 0;
      const x = S / 2 + Math.cos(a) * r;
      const y = S / 2 + Math.sin(a) * r;
      const rad = i ? 26 : 50;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, 'rgba(236,196,140,0.75)');
      grd.addColorStop(1, 'rgba(236,196,140,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, S, S);
    }
    return puff;
  }

  function hash(i, k) {
    const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return v - Math.floor(v);
  }

  const wrap = (v, n) => ((v % n) + n) % n;

  function drawRain(ctx, s, w, h) {
    const area = Math.max(0.35, (w * h) / (1000 * 800));
    ctx.save();
    ctx.fillStyle = `rgba(28,38,54,${(0.4 * s.rain).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
    const dx = s.dir.x * 0.35 + 0.15, dy = 1 + s.dir.y * 0.35;
    const n = Math.min(500, Math.round(320 * area * s.rain));
    ctx.strokeStyle = 'rgba(190,205,225,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const v = s.clock * (700 + hash(i, 3) * 500), l = 12 + hash(i, 4) * 14;
      const x = wrap(hash(i, 1) * w + v * dx, w), y = wrap(hash(i, 2) * h + v * dy, h);
      ctx.moveTo(x, y);
      ctx.lineTo(x - dx * l, y - dy * l);
    }
    ctx.stroke();
    if (s.flash > 0.02) {
      const b = s.bolt, x0 = w * (0.5 + b.side * 0.45), y1 = h * (0.35 + (b.any / 6.3) * 0.4);
      ctx.fillStyle = `rgba(210,222,255,${(0.4 * s.flash).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      ctx.beginPath();
      let x = x0;
      ctx.moveTo(x, 0);
      for (let i = 1; i <= 14; i++) ctx.lineTo((x += (hash(i, b.id) - 0.5) * 60), (y1 * i) / 14);
      ctx.lineJoin = 'round';
      for (const [lw, a] of [[10, 0.18], [4, 0.5], [1.6, 1]]) {
        ctx.strokeStyle = `rgba(225,232,255,${Math.min(1, a * s.flash * 1.6).toFixed(3)})`;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  D.Weather = {
    DIRS,
    KINDS,

    forGame(game) {
      let s = states.get(game.map);
      if (!s) states.set(game.map, (s = create()));
      return s;
    },

    /** Advance the weather by real seconds. Returns the kind that just began, if any. */
    update(game, dt) {
      if (!game || !game.map) return null;
      const s = D.Weather.forGame(game);
      s.clock += dt;
      let began = null;
      if (s.hold) {
        if (s.kind !== 'calm') s.t = Math.min(s.t + dt, s.dur - s.fall);
      } else {
        s.t += dt;
        if (!big(s.kind)) s.stormIn -= dt;
        if (s.t >= s.dur) {
          if (s.kind !== 'calm') begin(s, 'calm');
          else begin(s, s.stormIn <= 0 ? s.nextBig : 'wind');
          began = s.kind;
        } else if (s.kind === 'calm' && s.stormIn <= 0) {
          begin(s, s.nextBig);
          began = s.kind;
        }
      }
      levels(s);
      // Rain soaks into the ground over some seconds and dries off slowly after.
      if (s.hold === 'rain') s.wet = 1;
      else if (s.rain > 0 || s.wet > 0) s.wet = clamp01(s.wet + dt * (s.rain * 0.09 - (s.rain < 0.3 ? 0.025 + s.storm * 0.03 : 0)));
      lightning(s, dt);
      const v = speed(s) * dt;
      s.travel.x += s.dir.x * v;
      s.travel.y += s.dir.y * v;
      return began;
    },

    /** Wind speed in meters per second. */
    speed(s) {
      return speed(s);
    },

    /** Start a weather event now. */
    start(game, kind) {
      const s = D.Weather.forGame(game);
      s.hold = null;
      begin(s, kind);
      levels(s);
      return s;
    },

    hold(game, kind) {
      const s = D.Weather.forGame(game);
      hold(s, kind);
      return s;
    },

    /** A bolt now, while it rains. */
    strike(game) {
      const s = D.Weather.forGame(game);
      strike(s);
      lightning(s, 0);
      return s.bolt;
    },

    /** Testing sessions may trigger weather by hand. */
    selectable(game) {
      return !!game && (game.scenario === 'mass' || !!(D.config.features && D.config.features.debugCheats) || !!param());
    },

    next(game) {
      const s = D.Weather.forGame(game);
      return D.Weather.start(game, KINDS[(KINDS.indexOf(s.kind) + 1) % KINDS.length]);
    },

    /** Drifting dust over the top-down map. */
    drawMap(ctx, game, w, h) {
      if (!game.map || typeof document === 'undefined') return;
      const s = D.Weather.forGame(game);
      if (s.kind === 'rain') {
        if (s.rain > 0.01) drawRain(ctx, s, w, h);
        return;
      }
      if (s.wind < 0.01 && s.storm < 0.01) return;
      const img = puffSprite();
      const T = D.config.TILE_SIZE;
      const px = T / 10; // pixels per meter
      const cam = game.camera;
      const ang = Math.atan2(s.dir.y, s.dir.x);
      ctx.save();
      if (s.storm > 0.01) {
        ctx.fillStyle = `rgba(150,92,44,${(0.38 * s.storm).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }
      const area = (w * h) / (1000 * 800);
      const scale = Math.max(0.35, area);
      const count = Math.round(Math.min(160, (s.kind === 'storm' ? 96 : 26) * scale));
      const pad = 160;
      const bw = w + pad * 2;
      const bh = h + pad * 2;
      for (let i = 0; i < count; i++) {
        const k = 0.7 + hash(i, 3) * 0.8;
        const x = wrap(hash(i, 1) * bw + s.travel.x * px * k - cam.x, bw) - pad;
        const y = wrap(hash(i, 2) * bh + s.travel.y * px * k - cam.y, bh) - pad;
        const life = wrap(s.clock * (0.25 + hash(i, 4) * 0.2) + hash(i, 5), 1);
        const fade = Math.sin(life * Math.PI);
        const big = i % 3 === 0 ? s.storm : 0;
        const len = (70 + hash(i, 6) * 90) * (1 + big * 1.6);
        const wid = len * (0.22 + big * 0.4);
        const extra = i >= 26 * scale ? s.storm : 1;
        ctx.globalAlpha = fade * extra * (0.45 * s.wind + 0.25 * s.storm);
        if (ctx.globalAlpha < 0.01) continue;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang);
        ctx.drawImage(img, -len / 2, -wid / 2, len, wid);
        ctx.restore();
      }
      // Fine grit streaking along the wind.
      ctx.strokeStyle = 'rgb(250,220,170)';
      ctx.lineWidth = 1;
      const grit = Math.round((40 + 120 * s.storm) * scale);
      ctx.globalAlpha = 0.4 * s.wind + 0.15 * s.storm;
      ctx.beginPath();
      for (let i = 0; i < grit; i++) {
        const k = 1.4 + hash(i, 9) * 1.2;
        const x = wrap(hash(i, 7) * w + s.travel.x * px * k - cam.x, w);
        const y = wrap(hash(i, 8) * h + s.travel.y * px * k - cam.y, h);
        const l = 6 + hash(i, 10) * 14;
        ctx.moveTo(x, y);
        ctx.lineTo(x - s.dir.x * l, y - s.dir.y * l);
      }
      ctx.stroke();
      ctx.restore();
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
