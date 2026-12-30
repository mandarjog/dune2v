/* global Dune2 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let canvas = null;
  let ctx = null;
  let minimap = null;
  let mctx = null;
  let mmScale = 1; // canvas pixels per minimap unit
  let terrainCanvas = null;
  let tctx = null;
  /** 1px/tile fog mask (shroud + dim) — much cheaper than per-tile fillRect */
  let fogCanvas = null;
  const wormViews = new Map();
  let fctx = null;
  let fogCacheOwner = null;
  let viewW = 800;
  let viewH = 600;

  function ts() {
    return D.config.TILE_SIZE;
  }

  function ownerColor(owner) {
    if (D.Seats && D.Seats.color) return D.Seats.color(owner);
    return owner === 'player' ? D.config.colors.player : D.config.colors.enemy;
  }

  function terrainColor(id, spiceAmt) {
    const C = D.config.colors;
    const T = D.config.terrain;
    switch (id) {
      case T.SAND:
        return C.sand;
      case T.DUNE:
        return C.dune;
      case T.ROCK:
        return C.rock;
      case T.SPICE:
        return C.spice;
      case T.SPICE_HEAVY:
        return C.spiceHeavy;
      case T.CLIFF:
        return C.cliff;
      default:
        return '#000';
    }
  }

  let lastConcrete = -1;
  function concreteCount(game) {
    let n = 0;
    for (const b of game.buildings) if (b.type === 'concrete' && b.buildProgress >= 1) n++;
    return n;
  }

  function me(game) {
    return D.Game.me(game);
  }

  /** The live 3D command view when it is presenting this canvas. */
  const live = () => (D.Command && D.Command.active() ? D.Command : null);

  // ---------- quicksand over a sandworm ----------
  // Shading is laid over the map's own sand, so it takes that sand's colour.
  let sandArt = null, sandGame = null;
  const sandFalls = [], sandNear = new Map();
  const SAND_R = 2.0; // funnel radius in tiles
  const SAND_FILL = 2.6; // seconds to fill in
  const SAND_DROP = 1.2;
  const sat01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const ease01 = (a, b, v) => { const t = sat01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

  function sandCanvas(n, fn) {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d'), img = g.createImageData(n, n), d = img.data, o = [0, 0];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      o[0] = o[1] = 0;
      fn(((i + 0.5) / n) * 2 - 1, ((j + 0.5) / n) * 2 - 1, o);
      // o[0] < 0 darkens, > 0 lightens.
      const k = (j * n + i) * 4, v = o[0];
      if (v < 0) (d[k] = 58), (d[k + 1] = 34), (d[k + 2] = 14);
      else (d[k] = 255), (d[k + 1] = 236), (d[k + 2] = 196);
      d[k + 3] = sat01(Math.abs(v)) * 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  }
  function sandKit() {
    if (sandArt) return sandArt;
    let seed = 1234;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const G = Float32Array.from({ length: 64 * 64 }, rnd);
    const noise = (x, y, wrap) => {
      const i = Math.floor(x), j = Math.floor(y), u = ease01(0, 1, x - i), v = ease01(0, 1, y - j), w = wrap || 64;
      const at = (a, b) => G[(((b % 64) + 64) % 64) * 64 + (((a % w) + w) % w)];
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
    };
    const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.15;
    // The funnel: lit from the upper left, the sprite spans 1.5 radii.
    const hgt = (x, y) => {
      const a = Math.atan2(y, x), r = Math.hypot(x, y) * 1.5 * (1 + 0.07 * Math.sin(a * 2 + 1) + 0.05 * Math.sin(a * 3 + 2) + 0.03 * Math.sin(a * 7));
      const c = sat01(1 - r), e = (c * c) / (c + 0.1);
      const rim = Math.exp(-(((r - 1.08) / 0.18) ** 2)) * Math.max(0, 0.5 + 0.5 * Math.sin(a * 3 + 0.5) + 0.3 * Math.sin(a * 5));
      return -e * 0.75 + rim * 0.07 + (fbm(x * 5 + 9, y * 5 + 4) - 0.5) * 0.05 * sat01(1.4 - r);
    };
    const bowl = sandCanvas(160, (x, y, o) => {
      const e = 0.02, r = Math.hypot(x, y) * 1.5;
      if (r > 1.48) return;
      const gx = (hgt(x + e, y) - hgt(x - e, y)) / (2 * e * 1.5), gy = (hgt(x, y + e) - hgt(x, y - e)) / (2 * e * 1.5);
      const lit = (gx + gy) * 0.75, deep = sat01(-hgt(x, y) / 0.68);
      const fade = 1 - ease01(1.15, 1.45, r + (fbm(x * 4, y * 4 + 20) - 0.5) * 0.3);
      o[0] = (lit * 0.6 - deep * deep * 0.4 - deep * 0.08 - (1 - ease01(0, 0.3, r)) * 0.2) * fade;
      o[0] = Math.max(-0.75, Math.min(0.35, o[0]));
    });
    // Streams of running sand, curled toward the middle.
    const streams = (lo, hi, n, off) => sandCanvas(128, (x, y, o) => {
      const r = Math.hypot(x, y);
      if (r < lo || r > hi) return;
      const a = Math.atan2(y, x) / (Math.PI * 2) + 0.5 + 0.22 * Math.log(r + 0.1);
      const u = a * n, v = r * 3 + off;
      const s = noise(u, v, n) * 0.6 + noise(u * 2, v * 2.3 + 11, n * 2) * 0.4;
      const m = ease01(lo, lo + (hi - lo) * 0.35, r) * (1 - ease01(hi - (hi - lo) * 0.35, hi, r));
      o[0] = (s - 0.5) * 1.3 * m;
    });
    const patch = sandCanvas(96, (x, y, o) => {
      const r = Math.hypot(x, y), n = fbm(x * 3 + 30, y * 3 + 30);
      o[0] = -(0.12 + (n - 0.5) * 0.4) * (1 - ease01(0.3, 1, r + (n - 0.5) * 0.5));
    });
    const puff = document.createElement('canvas');
    puff.width = puff.height = 64;
    const pg = puff.getContext('2d'), gr = pg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(214,184,134,0.75)'); gr.addColorStop(0.5, 'rgba(206,174,124,0.4)'); gr.addColorStop(1, 'rgba(200,168,120,0)');
    pg.fillStyle = gr; pg.fillRect(0, 0, 64, 64);
    const grains = Array.from({ length: 46 }, () => ({ a: rnd() * 6.283, p: rnd(), s: 0.6 + rnd() * 0.8, l: rnd() < 0.5 }));
    return (sandArt = { bowl, outer: streams(0.4, 1, 24, 3), inner: streams(0.05, 0.62, 16, 17), patch, puff, grains });
  }
  function sandSprite(img, x, y, r, alpha, turn) {
    if (alpha <= 0.01 || r <= 0) return;
    ctx.globalAlpha = Math.min(1, alpha);
    if (turn) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(turn);
      ctx.drawImage(img, -r, -r, r * 2, r * 2);
      ctx.restore();
    } else ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }
  const sandSafe = (u) => (D.Worms && D.Worms.isSafeUnitType ? D.Worms.isSafeUnitType(u.type) : u.type === 'harvester' || u.type === 'saboteur');

  function sandStep(v, w, now) {
    const dt = Math.min(0.1, Math.max(0, now - v.at));
    v.at = now; v.t += dt;
    if (w) {
      const k = 1 - Math.exp(-dt * 12), mx = (w.x - v.x) * k, my = (w.y - v.y) * k;
      v.x += mx; v.y += my;
      v.w = w;
    }
    if (w && w.phase === 'surface' && v.mode === 'rumble') (v.mode = 'up'), (v.age = w.phaseT > 2 ? 1 : 0), (v.from = v.open);
    if (v.mode !== 'down' && (!w || w.phase === 'dive')) (v.mode = 'down'), (v.age = 0), (v.from = v.open), (v.stir0 = v.stir);
    v.age += dt;
    if (v.mode === 'rumble') {
      const q = sat01((w.phaseT || 0) / ((D.config.worms || {}).rumbleSec || 2));
      v.stir = ease01(0, 0.3, v.t) * (0.5 + 0.5 * q);
      v.open = 0.3 * ease01(0.1, 1, q);
      v.spin += dt * (0.15 + 0.4 * q);
    } else if (v.mode === 'up') {
      const s = sat01(v.age / 0.8);
      v.open = v.from + (1 - v.from) * (1 - (1 - s) * (1 - s));
      v.stir = Math.max(0.3, v.stir - dt);
      v.spin += dt;
      const last = v.trail[v.trail.length - 1];
      if (!last || Math.hypot(last.x - v.x, last.y - v.y) > 0.5) v.trail.push({ x: v.x, y: v.y, t: v.t, a: v.t * 3 });
    } else {
      v.open = v.from * (1 - ease01(0, SAND_FILL, v.age));
      v.stir = v.stir0 * (1 - ease01(0, 1, v.age));
      v.spin += dt * (1 - ease01(0, SAND_FILL, v.age)) * 0.8;
      if (v.age > SAND_FILL + 1.5) return false;
    }
    while (v.trail.length && v.t - v.trail[0].t > 3) v.trail.shift();
    return true;
  }

  /** Advance and draw every funnel, including those still filling in. */
  function drawSand(game, shown) {
    if (!wormViews.size && !shown.length && !sandFalls.length) return;
    const now = performance.now() / 1000;
    if (sandGame !== game.map) (wormViews.clear(), (sandFalls.length = 0), sandNear.clear(), (sandGame = game.map));
    for (const w of shown) {
      const v = wormViews.get(w.id);
      if (v && ((v.mode === 'down' && w.phase !== 'dive') || Math.hypot(v.x - w.x, v.y - w.y) > 8)) wormViews.delete(w.id);
      D.Renderer.drawWorm(game, w);
    }
    for (const [id, v] of wormViews) {
      if (shown.some((w) => w.id === id)) continue;
      if ((game.worms || []).some((w) => w.id === id) || now - v.at > 2 || !sandStep(v, null, now)) { wormViews.delete(id); continue; }
      paintSand(game, v);
    }
    // Units that were near a funnel and are gone have been swallowed.
    for (const [id, n] of sandNear) {
      if (game.units.includes(n.u)) { if (now - n.at > 0.5) sandNear.delete(id); continue; }
      sandNear.delete(id);
      if (n.u.hp <= 0 && now - n.at < 1 && wormViews.has(n.v.id) && (game.fx || []).some((f) => f.color === '#c2a05a' && Math.abs(f.x - n.u.x) < 0.5 && Math.abs(f.y - n.u.y) < 0.5)) sandFalls.push({ u: n.u, v: n.v, t: now, cx: n.v.x, cy: n.v.y, ox: n.u.x - n.v.x, oy: n.u.y - n.v.y });
    }
    for (const v of wormViews.values()) {
      if (v.mode === 'down' && v.age > 0.5) continue;
      for (const u of game.units) {
        if (Math.abs(u.x - v.x) > 3.5 || Math.abs(u.y - v.y) > 3.5 || sandSafe(u) || !D.Renderer.shouldDrawUnit(game, u)) continue;
        sandNear.set(u.id, { u, v, at: now });
      }
    }
    const A = sandKit(), t = ts();
    for (let i = sandFalls.length - 1; i >= 0; i--) {
      const f = sandFalls[i], q = (now - f.t) / SAND_DROP;
      if (q >= 1) { sandFalls.splice(i, 1); continue; }
      f.cx += (f.v.x - f.cx) * 0.08; f.cy += (f.v.y - f.cy) * 0.08;
      const e = ease01(0, 1, q), r = Math.hypot(f.ox, f.oy) * (1 - 0.8 * e), a = Math.atan2(f.oy, f.ox) + q * 1.1;
      const s = D.Renderer.worldToScreen(game, f.cx + Math.cos(a) * r, f.cy + Math.sin(a) * r);
      const def = D.config.units[f.u.type], size = (def && def.kind === 'infantry' ? t * 0.7 : t * 0.9) * (1 - 0.45 * e);
      ctx.globalAlpha = 1 - ease01(0.45, 1, q);
      D.Sprites.drawUnit(ctx, f.u.type, s.x - size / 2, s.y - size / 2, size, size, { ownerColor: ownerColor(f.u.owner), facing: (f.u.facing || 0) + q * 1.4, cargoRatio: 0, step: null });
      ctx.globalAlpha = 1;
      sandSprite(A.puff, s.x, s.y, size * (0.6 + q * 0.6), 0.3 + 0.7 * Math.sin(q * Math.PI));
    }
  }

  function paintSand(game, v) {
    const A = sandKit(), t = ts(), s = D.Renderer.worldToScreen(game, v.x, v.y);
    const R = SAND_R * t * (0.7 + 0.3 * v.open);
    if (s.x < -R * 4 || s.y < -R * 4 || s.x > viewW + R * 4 || s.y > viewH + R * 4) return;
    const fade = v.mode === 'down' ? 1 - ease01(SAND_FILL * 0.6, SAND_FILL + 1.5, v.age) : ease01(0, 0.4, v.t);
    for (const p of v.trail) {
      const q = D.Renderer.worldToScreen(game, p.x, p.y);
      sandSprite(A.patch, q.x, q.y, R * 0.8, 0.55 * (1 - (v.t - p.t) / 3) * fade, p.a);
    }
    sandSprite(A.patch, s.x, s.y, R * 1.5, 0.7 * fade * Math.max(v.open, v.stir * 0.6), v.seed);
    // Tremors run outward through the sand.
    if (v.stir > 0.02) {
      for (let i = 0; i < 3; i++) {
        const ph = (v.t * 0.9 + i / 3) % 1, r = R * (0.35 + ph * 1.1);
        const al = v.stir * Math.sin(ph * Math.PI);
        ctx.lineCap = 'round';
        for (let k = 0; k < 7; k++) {
          const a0 = k * 0.9 + i * 2 + v.seed, rr = r * (1 + 0.08 * Math.sin(k * 3 + i));
          ctx.lineWidth = 7; ctx.strokeStyle = `rgba(90,58,26,${0.1 * al})`;
          ctx.beginPath(); ctx.arc(s.x, s.y, rr, a0, a0 + 0.6); ctx.stroke();
          ctx.lineWidth = 2.5; ctx.strokeStyle = `rgba(90,58,26,${0.22 * al})`;
          ctx.beginPath(); ctx.arc(s.x, s.y, rr, a0 + 0.1, a0 + 0.5); ctx.stroke();
          ctx.strokeStyle = `rgba(255,236,196,${0.2 * al})`;
          ctx.beginPath(); ctx.arc(s.x, s.y, rr + 3, a0 + 0.1, a0 + 0.5); ctx.stroke();
        }
        ctx.lineCap = 'butt';
      }
    }
    sandSprite(A.bowl, s.x, s.y, R * 1.5, v.open);
    // Running sand in two crossfaded phases, each sliding inward; the inner ring turns faster.
    const flow = v.open * (v.mode === 'down' ? 1 - ease01(0.3, SAND_FILL, v.age) : 1);
    if (flow > 0.02) {
      for (let i = 0; i < 2; i++) {
        const ph = (v.spin * 0.6 + i * 0.5) % 1, w = 1 - Math.abs(ph * 2 - 1), k = 1.12 - ph * 0.24;
        sandSprite(A.outer, s.x, s.y, R * 1.08 * k, w * flow * 0.9, v.spin * 0.5 + i * 2.1 + ph * 0.3);
        sandSprite(A.inner, s.x, s.y, R * 1.08 * k, w * flow, v.spin * 1.5 + i * 1.3 + ph * 0.6);
      }
    }
    const n = Math.round(A.grains.length * Math.max(flow, v.stir * 0.5));
    for (let i = 0; i < n; i++) {
      const g = A.grains[i], ph = (g.p + v.spin * 0.45 * g.s + (v.mode === 'rumble' ? v.t * 0.1 : 0)) % 1;
      const r = R * 1.15 * (1 - ph) * (1 - ph * 0.3), a = g.a + ph * ph * 4 + ph;
      const al = Math.sin(ph * Math.PI) * 0.7 * Math.max(flow, v.stir * 0.6);
      ctx.fillStyle = g.l ? `rgba(255,232,190,${al})` : `rgba(80,52,24,${al})`;
      ctx.fillRect(s.x + Math.cos(a) * r, s.y + Math.sin(a) * r, 1.8, 1.8);
    }
    // A little dust turning over the rim.
    for (let i = 0; i < 6; i++) {
      const a = i * 1.047 + v.spin * 0.7 + v.seed, r = R * (0.85 + 0.15 * Math.sin(i * 2.4));
      sandSprite(A.puff, s.x + Math.cos(a) * r, s.y + Math.sin(a) * r, R * 0.4, 0.35 * Math.max(flow, v.stir));
    }
  }

  /** A puff of sand where a unit is caught or goes under. */
  function sandFx(game, f) {
    const A = sandKit(), t = ts(), s = D.Renderer.worldToScreen(game, f.x, f.y), life = Math.max(0, f.life || 0);
    const seed = (f.x * 7.13 + f.y * 3.71) % 6.283;
    if (f.type === 'explode' || f.type === 'worm_gulp') {
      const gulp = f.type === 'worm_gulp' || (f.r || 0) > 0.7, full = gulp ? 0.5 : 0.28;
      const q = sat01(1 - life / full), r = (f.r || 0.6) * t * (0.7 + q * 0.8);
      for (let i = 0; i < 6; i++) {
        const a = seed + i * 1.047 + q * 1.2, d = r * (gulp ? 0.9 - q * 0.6 : 0.3 + q * 0.5);
        sandSprite(A.puff, s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, r * 0.55, (1 - q) * 0.9);
      }
      ctx.fillStyle = `rgba(120,84,44,${(1 - q) * 0.8})`;
      for (let i = 0; i < 10; i++) {
        const a = seed * 3 + i * 2.4, d = r * (0.4 + ((i * 0.37) % 0.6)) * (0.6 + q * 0.6);
        ctx.fillRect(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, 2, 2);
      }
      return;
    }
    // Trembling grains round the edge; the funnel itself shows the rest.
    const r = (f.r || 1) * t * 1.25, al = Math.min(0.6, life * 3);
    ctx.fillStyle = `rgba(110,76,40,${al})`;
    for (let i = 0; i < 8; i++) {
      const a = seed + i * 0.785 + (game.tick || 0) * 0.05, d = r * (0.9 + 0.2 * Math.sin(i * 5.1 + seed));
      ctx.fillRect(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, 1.6, 1.6);
    }
  }

  /** Draw a unit, sunk and tilted if quicksand has hold of it. */
  function drawCaught(game, u) {
    const n = sandNear.get(u.id), w = n && n.v.w;
    if (!n || n.v.mode !== 'up' || !w || !w.chew || !w.chew[u.id]) return D.Renderer.drawUnit(game, u);
    const s = D.Renderer.worldToScreen(game, u.x, u.y), c = D.Renderer.worldToScreen(game, n.v.x, n.v.y);
    const k = ease01(0, 0.4, (w.phaseT || 0) - ((w.chew[u.id].nextT || 0) - ((D.config.worms || {}).biteIntervalSec || 0.8))) * 0.6 + 0.4;
    ctx.save();
    ctx.translate(s.x + (c.x - s.x) * 0.15 * k, s.y + (c.y - s.y) * 0.15 * k);
    ctx.rotate(0.3 * k);
    ctx.scale(1 - 0.15 * k, 1 - 0.15 * k);
    ctx.translate(-s.x, -s.y);
    D.Renderer.drawUnit(game, u);
    ctx.restore();
    sandSprite(sandKit().puff, s.x + (c.x - s.x) * 0.25, s.y + (c.y - s.y) * 0.25, ts() * 0.55, 0.6 * k);
  }

  D.Renderer = {
    init(gameCanvas, minimapCanvas) {
      canvas = gameCanvas;
      ctx = canvas.getContext('2d');
      minimap = minimapCanvas;
      mctx = minimap.getContext('2d');
      terrainCanvas = document.createElement('canvas');
      tctx = terrainCanvas.getContext('2d');
      if (D.TopView) D.TopView.load();
      D.Renderer.resize();
    },

    resize() {
      if (!canvas) return;
      const wrap = canvas.parentElement;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewW = wrap.clientWidth || 800;
      viewH = wrap.clientHeight || 600;
      canvas.width = Math.floor(viewW * dpr);
      canvas.height = Math.floor(viewH * dpr);
      canvas.style.width = viewW + 'px';
      canvas.style.height = viewH + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },

    viewSize() {
      return { w: viewW, h: viewH };
    },

    worldToScreen(game, wx, wy) {
      if (live()) return live().toScreen(game, wx, wy);
      const t = ts();
      return {
        x: wx * t - game.camera.x,
        y: wy * t - game.camera.y,
      };
    },

    screenToWorld(game, sx, sy) {
      if (live()) return live().toWorld(game, sx, sy);
      const t = ts();
      return {
        x: (sx + game.camera.x) / t,
        y: (sy + game.camera.y) / t,
      };
    },

    /** Cheap one-tile spice fade without rebuilding the whole cache. */
    paintSpiceTile(map, tx, ty) {
      if (!tctx || !map || !terrainCanvas || !terrainCanvas.width) return;
      if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return;
      if (D.TopView && D.TopView.ready) {
        D.TopView.markSpice();
        return;
      }
      const t = ts();
      const i = ty * map.width + tx;
      const id = map.tiles[i];
      tctx.fillStyle = terrainColor(id, map.spiceAmount[i]);
      tctx.fillRect(tx * t, ty * t, t, t);
      if (id === D.config.terrain.SPICE || id === D.config.terrain.SPICE_HEAVY) {
        const a = Math.min(0.35, map.spiceAmount[i] / 1500);
        tctx.fillStyle = `rgba(255,120,0,${a})`;
        tctx.fillRect(tx * t, ty * t, t, t);
      }
    },

    rebuildTerrain(game) {
      if (!game.map) return;
      const map = game.map;
      const t = ts();
      if (terrainCanvas.width !== map.width * t || terrainCanvas.height !== map.height * t) {
        terrainCanvas.width = map.width * t;
        terrainCanvas.height = map.height * t;
      }
      const textured = D.TopView && D.TopView.paintTerrain(tctx, game);
      for (let ty = 0; !textured && ty < map.height; ty++) {
        for (let tx = 0; tx < map.width; tx++) {
          const i = ty * map.width + tx;
          const id = map.tiles[i];
          tctx.fillStyle = terrainColor(id, map.spiceAmount[i]);
          tctx.fillRect(tx * t, ty * t, t, t);
          // subtle spice density tint
          if (id === D.config.terrain.SPICE || id === D.config.terrain.SPICE_HEAVY) {
            const a = Math.min(0.35, map.spiceAmount[i] / 1500);
            tctx.fillStyle = `rgba(255,120,0,${a})`;
            tctx.fillRect(tx * t, ty * t, t, t);
          }
          // grid tick every 4
          if ((tx + ty) % 2 === 0 && id === D.config.terrain.ROCK) {
            tctx.fillStyle = 'rgba(0,0,0,0.06)';
            tctx.fillRect(tx * t, ty * t, t, t);
          }
        }
      }
      // concrete overlays (slab pattern)
      for (const b of game.buildings) {
        if (b.type !== 'concrete' || b.buildProgress < 1) continue;
        D.Sprites.drawBuilding(
          tctx,
          'concrete',
          b.tileX * t,
          b.tileY * t,
          b.tileW * t,
          b.tileH * t,
          { ownerColor: D.config.colors.concrete }
        );
      }
      map.terrainDirty = false;
      lastConcrete = concreteCount(game);
      D.Renderer._mmCache = null;
    },

    clampCamera(game) {
      if (!game.map) return;
      if (live()) return live().clamp(game);
      const t = ts();
      const maxX = Math.max(0, game.map.width * t - viewW);
      const maxY = Math.max(0, game.map.height * t - viewH);
      game.camera.x = Math.max(0, Math.min(maxX, game.camera.x));
      game.camera.y = Math.max(0, Math.min(maxY, game.camera.y));
    },

    draw(game) {
      if (!ctx || !game.map) return;
      const map = game.map;
      if (D.Command && D.Command.present(game, ctx, viewW, viewH)) return;
      if (map.terrainDirty && D.TopView && concreteCount(game) === lastConcrete && D.TopView.deferSpice(map)) map.terrainDirty = false;
      if (map.terrainDirty || (D.TopView && D.TopView.spiceDue())) D.Renderer.rebuildTerrain(game);
      D.Renderer.clampCamera(game);

      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, viewW, viewH);

      // terrain
      ctx.drawImage(
        terrainCanvas,
        game.camera.x,
        game.camera.y,
        viewW,
        viewH,
        0,
        0,
        viewW,
        viewH
      );

      // FOW on terrain only — entities draw above so your buildings never
      // disappear under "explored but not visible" dimming when a harvester leaves.
      // Replay: spectator view (no FOW overlay; both houses drawn).
      if (D.Map.fogVisible(game) && game.fog) {
        D.Renderer.drawFog(game);
      }

      // buildings (player always; enemy if explored)
      const sortedBuildings = game.buildings.slice().sort((a, b) => a.id - b.id);
      for (const b of sortedBuildings) {
        D.Renderer.drawBuilding(game, b);
      }

      // Sandworms under units — opaque body used to fully hide survivors so it
      // looked like a swallow, then they "came back" when the worm dived.
      const local = me(game);
      const shownWorms = (game.worms || []).filter(
        (w) =>
          !D.Map.fogVisible(game) ||
          D.Map.isVisible(game, local, Math.floor(w.x), Math.floor(w.y)) ||
          D.Map.isExplored(game, local, Math.floor(w.x), Math.floor(w.y))
      );
      drawSand(game, shownWorms);

      // units (player always; enemy only if currently visible)
      const sortedUnits = game.units.slice().sort((a, b) => a.id - b.id);
      for (const u of sortedUnits) {
        if (!D.Renderer.shouldDrawUnit(game, u)) continue;
        if (sandNear.size) drawCaught(game, u);
        else D.Renderer.drawUnit(game, u);
      }

      // projectiles — show if shell tile or path endpoint is visible to local player
      for (const p of game.projectiles || []) {
        if (D.Map.fogVisible(game) && p.owner !== local) {
          const visHere = D.Map.isVisible(game, local, Math.floor(p.x), Math.floor(p.y));
          const visTgt =
            p.tx != null && D.Map.isVisible(game, local, Math.floor(p.tx), Math.floor(p.ty));
          if (!visHere && !visTgt) continue;
        }
        const s = D.Renderer.worldToScreen(game, p.x, p.y);
        const friendly = p.owner === local;
        const col = friendly ? '#9cf' : '#f96';
        const big = p.fromTurret || p.kind === 'shell' || p.heavy;
        const heavy = !!p.heavy;
        // Trail toward target for readability (longer for siege / LRT)
        if (p.tx != null && p.ty != null) {
          const ang = Math.atan2(p.ty - p.y, p.tx - p.x);
          const tail = heavy ? 22 : big ? 14 : 8;
          ctx.strokeStyle = col;
          ctx.globalAlpha = heavy ? 0.55 : 0.35;
          ctx.lineWidth = heavy ? 3.5 : big ? 2 : 1;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(s.x - Math.cos(ang) * tail, s.y - Math.sin(ang) * tail);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(s.x, s.y, heavy ? 7 : big ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = heavy ? 1.5 : 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // fx
      if (game.fx) {
        for (const f of game.fx) {
          const fx = f.x != null ? f.x : f.x0;
          const fy = f.y != null ? f.y : f.y0;
          if (
            D.Map.fogVisible(game) &&
            fx != null &&
            !D.Map.isVisible(game, local, Math.floor(fx), Math.floor(fy)) &&
            !D.Map.isExplored(game, local, Math.floor(fx), Math.floor(fy))
          ) {
            continue;
          }
          if (f.type === 'tracer') {
            const s0 = D.Renderer.worldToScreen(game, f.x0, f.y0);
            const s1 = D.Renderer.worldToScreen(game, f.x1, f.y1);
            ctx.strokeStyle = f.color || '#fff';
            ctx.lineWidth = f.wide ? 3.5 : 2;
            ctx.globalAlpha = Math.max(0, Math.min(1, f.life * (f.wide ? 6 : 10)));
            ctx.beginPath();
            ctx.moveTo(s0.x, s0.y);
            ctx.lineTo(s1.x, s1.y);
            ctx.stroke();
            ctx.globalAlpha = 1;
            ctx.lineWidth = 1;
          } else if (f.type === 'muzzle') {
            const s = D.Renderer.worldToScreen(game, f.x, f.y);
            const a = Math.max(0, f.life * 8);
            ctx.fillStyle = f.color || '#ffc';
            ctx.globalAlpha = a;
            ctx.beginPath();
            ctx.arc(s.x, s.y, (f.r || 0.3) * ts() * (1.4 - f.life), 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
          } else if (f.type === 'explode' && f.color === '#c2a05a') {
            sandFx(game, f);
          } else if (f.type === 'explode') {
            const s = D.Renderer.worldToScreen(game, f.x, f.y);
            ctx.fillStyle = `rgba(255,160,40,${Math.max(0, f.life * 2)})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, (f.r || 0.5) * ts() * (1.2 - f.life), 0, Math.PI * 2);
            ctx.fill();
          } else if (f.type === 'wormsign' || f.type === 'worm_body' || f.type === 'worm_gulp') {
            sandFx(game, f);
          }
        }
      }

      if (D.Weather) D.Weather.drawMap(ctx, game, viewW, viewH);

      // placement ghost
      if (game.placement && game.phase === 'playing') {
        D.Renderer.drawGhost(game);
      }

      // selection box
      if (game.selection.box) {
        const b = game.selection.box;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        ctx.setLineDash([]);
      }

      // hover tile
      if (game.hoverTile && game.phase === 'playing') {
        const t = ts();
        const s = D.Renderer.worldToScreen(game, game.hoverTile.tx, game.hoverTile.ty);
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.strokeRect(s.x, s.y, t, t);
      }

      D.Renderer.drawMinimap(game);
    },

    shouldDrawUnit(game, u) {
      if (!D.Map.fogVisible(game)) return true;
      const o = me(game);
      if (u.owner === o) return true;
      return D.Map.isVisible(game, o, Math.floor(u.x), Math.floor(u.y));
    },

    shouldDrawBuilding(game, b) {
      if (!D.Map.fogVisible(game)) return true;
      const o = me(game);
      if (b.owner === o) return true;
      // explored buildings remain visible (classic)
      const c = D.Entities.buildingCenter(b);
      return (
        D.Map.isExplored(game, o, Math.floor(c.x), Math.floor(c.y)) ||
        D.Map.isVisible(game, o, Math.floor(c.x), Math.floor(c.y))
      );
    },

    drawFog(game) {
      if (!D.Map.fogVisible(game)) return;
      const map = game.map;
      const owner = me(game);
      const fog = game.fog[owner];
      if (!fog) return;
      const t = ts();
      const w = map.width;
      const h = map.height;

      // Rebuild 1px-per-tile fog mask only when sim marks dirty (not every frame)
      if (
        !fogCanvas ||
        fogCanvas.width !== w ||
        fogCanvas.height !== h ||
        fogCacheOwner !== owner ||
        game._fogDrawDirty
      ) {
        if (!fogCanvas) {
          fogCanvas = document.createElement('canvas');
          fctx = fogCanvas.getContext('2d', { alpha: true });
        }
        if (fogCanvas.width !== w || fogCanvas.height !== h) {
          fogCanvas.width = w;
          fogCanvas.height = h;
        }
        const img = fctx.createImageData(w, h);
        const d = img.data;
        // Shroud ~#000 opaque; explored-not-visible dim ~45% black
        for (let i = 0; i < w * h; i++) {
          const p = i * 4;
          if (!fog.explored[i]) {
            d[p] = 0;
            d[p + 1] = 0;
            d[p + 2] = 0;
            d[p + 3] = 255;
          } else if (!fog.visible[i]) {
            d[p] = 0;
            d[p + 1] = 0;
            d[p + 2] = 0;
            d[p + 3] = 115; // ~0.45 * 255
          } else {
            d[p + 3] = 0;
          }
        }
        // Soften the mask so fog edges are not square.
        const al = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) al[i] = d[i * 4 + 3];
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            let sum = 0;
            for (let j = -1; j <= 1; j++) {
              const yy = Math.max(0, Math.min(h - 1, y + j));
              for (let i = -1; i <= 1; i++) sum += al[yy * w + Math.max(0, Math.min(w - 1, x + i))];
            }
            d[(y * w + x) * 4 + 3] = sum / 9;
          }
        }
        fctx.putImageData(img, 0, 0);
        fogCacheOwner = owner;
        game._fogDrawDirty = false;
      }

      if (live()) return fogCanvas;
      // Scale mask to world pixels and align with camera
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        fogCanvas,
        0,
        0,
        w,
        h,
        -game.camera.x,
        -game.camera.y,
        w * t,
        h * t
      );
    },

    /** Small magazine pips under unit/building when Recharge is on (cheap). */
    drawAmmoPips(sx, sy, ammo, ammoMax, width) {
      if (
        !D.config.features ||
        !D.config.features.recharge ||
        ammoMax == null ||
        ammoMax <= 0
      ) {
        return;
      }
      const n = Math.max(1, Math.min(8, ammoMax | 0));
      const filled = Math.max(0, Math.min(n, Math.floor(ammo || 0)));
      const recharging = (ammo || 0) < ammoMax - 0.02;
      const gap = 2;
      const pipW = Math.max(2, (width - gap * (n - 1)) / n);
      const y = sy;
      for (let i = 0; i < n; i++) {
        const x = sx + i * (pipW + gap);
        ctx.fillStyle =
          i < filled
            ? 'rgba(230, 190, 60, 0.95)'
            : 'rgba(40, 40, 40, 0.65)';
        ctx.fillRect(x, y, pipW, 3);
      }
      // Pulse outline while magazine not full (recharging)
      if (recharging) {
        const pulse =
          0.35 + 0.45 * Math.abs(Math.sin((performance.now?.() || Date.now()) * 0.006));
        ctx.strokeStyle = `rgba(230, 190, 60, ${pulse})`;
        ctx.lineWidth = 1;
        ctx.strokeRect(sx - 1, y - 1, width + 2, 5);
      }
    },

    drawBuilding(game, b) {
      if (b.type === 'concrete') return; // drawn into terrain cache
      if (!D.Renderer.shouldDrawBuilding(game, b)) return;
      const t = ts();
      const L = live();
      const box = L && L.buildingBox(game, b);
      if (L && !box) return;
      const s = L ? box : D.Renderer.worldToScreen(game, b.tileX, b.tileY);
      const w = L ? box.w : b.tileW * t;
      const h = L ? box.h : b.tileH * t;
      if (s.x > viewW + 40 || s.y > viewH + 40 || s.x + w < -40 || s.y + h < -40) return;
      const col = ownerColor(b.owner);
      const alpha = b.buildProgress < 1 ? 0.4 + 0.6 * b.buildProgress : 1;
      const time = performance.now() / 1000;

      // scaffolding under construction
      if (b.buildProgress < 1 && !L) {
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(s.x + 1, s.y + 1, w - 2, h - 2);
        ctx.setLineDash([]);
        ctx.restore();
      }

      if (!L) D.Sprites.drawBuilding(ctx, b.type, s.x, s.y, w, h, {
        ownerColor: col,
        alpha,
        time,
        powered: b.buildProgress >= 1 && game.power[b.owner]?.ratio >= 0.5,
        facing: b._aimFacing || -Math.PI / 2,
        seed: b.id,
        damage: b.buildProgress >= 1 ? 1 - b.hp / b.hpMax : 0,
      });

      if (b.buildProgress < 1) {
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(s.x + 4, s.y + h - 10, w - 8, 5);
        ctx.fillStyle = D.config.colors.hpOk;
        ctx.fillRect(s.x + 4, s.y + h - 10, (w - 8) * b.buildProgress, 5);
      }

      if (b.buildProgress >= 1 && b.hp < b.hpMax) {
        D.Renderer.drawHpBar(s.x + 4, s.y - 6, w - 8, b.hp / b.hpMax);
      }

      if (
        b.buildProgress >= 1 &&
        b.weapon &&
        b.weapon.ammoMax &&
        D.config.features.recharge
      ) {
        D.Renderer.drawAmmoPips(
          s.x + 4,
          s.y + h + 2,
          b.weapon.ammo,
          b.weapon.ammoMax,
          w - 8
        );
      }

      if (!L && game.selection.ids.includes(b.id)) {
        ctx.strokeStyle = D.config.colors.selection;
        ctx.lineWidth = 2;
        ctx.strokeRect(s.x + 0.5, s.y + 0.5, w - 1, h - 1);
      }
    },

    /** Quicksand over a sandworm. Glides between simulation ticks. */
    drawWorm(game, w) {
      const now = performance.now() / 1000;
      let v = wormViews.get(w.id);
      if (!v) wormViews.set(w.id, (v = { id: w.id, x: w.x, y: w.y, at: now, t: 0, age: 0, mode: 'rumble', open: 0, stir: 0, spin: 0, from: 0, stir0: 0, trail: [], seed: (w.x * 1.7 + w.y) % 6.283, w }));
      sandStep(v, w, now);
      paintSand(game, v);
    },

    drawUnit(game, u) {
      const t = ts();
      const L = live();
      const s = L ? L.unitAt(game, u) : D.Renderer.worldToScreen(game, u.x, u.y);
      if (!s) return;
      if (s.x < -t * 2 || s.y < -t * 2 || s.x > viewW + t * 2 || s.y > viewH + t * 2) return;
      const col = ownerColor(u.owner);
      const def = D.config.units[u.type];
      const size = L ? s.size :
        def && def.kind === 'infantry' ? t * 0.7 : u.type === 'mcv' || u.type === 'harvester' ? t * 1.05 : t * 0.9;
      const half = size / 2;

      if (!L) D.Sprites.drawUnit(ctx, u.type, s.x - half, s.y - half, size, size, {
        ownerColor: col,
        facing: u.facing || 0,
        cargoRatio: u.cargoMax ? u.cargo / u.cargoMax : 0,
        step: def && def.kind === 'infantry' && u.path && u.path.length ? (u.x + u.y) * 3 + (u.id % 7) * 0.25 : null,
      });

      if (!L && (game.selection.ids.includes(u.id) || u.selected)) {
        ctx.strokeStyle = D.config.colors.selection;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, half + 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Magazine pips under combat vehicles when Recharge is on
      if (
        !L && // the 3D command view draws its own gauges
        u.weapon &&
        u.weapon.ammoMax &&
        D.config.features.recharge &&
        D.Renderer.shouldDrawUnit(game, u)
      ) {
        const barW = size * 0.9;
        D.Renderer.drawAmmoPips(
          s.x - barW / 2,
          s.y + half + 4,
          u.weapon.ammo,
          u.weapon.ammoMax,
          barW
        );
      }

      // Attack-ground aim marker for selected units
      if (
        (game.selection.ids.includes(u.id) || u.selected) &&
        u.order &&
        u.order.type === 'attack-ground' &&
        u.order.x != null
      ) {
        const g = D.Renderer.worldToScreen(game, u.order.x, u.order.y);
        ctx.strokeStyle = 'rgba(230, 100, 40, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(g.x - 6, g.y);
        ctx.lineTo(g.x + 6, g.y);
        ctx.moveTo(g.x, g.y - 6);
        ctx.lineTo(g.x, g.y + 6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(g.x, g.y, 8, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Flashing alert when pathing/dock/silos stuck
      if (u.stuck) {
        const pulse = 0.45 + 0.55 * Math.abs(Math.sin((game.tick || 0) * 0.35));
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.fillStyle = u.stuckReason === 'silos' ? '#e0c040' : '#ff4040';
        ctx.beginPath();
        ctx.arc(s.x + half * 0.55, s.y - half * 0.55, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.globalAlpha = Math.min(1, pulse + 0.2);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        // Outer ring pulse
        ctx.globalAlpha = pulse * 0.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, half + 6 + pulse * 3, 0, Math.PI * 2);
        ctx.strokeStyle = u.stuckReason === 'silos' ? '#e0c040' : '#ff4040';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }

      if (!L && u.hp < u.hpMax) {
        D.Renderer.drawHpBar(s.x - half, s.y - half - 6, size, u.hp / u.hpMax);
      }
      if (u._repairing) {
        ctx.save();
        ctx.fillStyle = 'rgba(80, 220, 120, 0.95)';
        ctx.strokeStyle = 'rgba(20, 60, 30, 0.8)';
        ctx.lineWidth = 1;
        const px = s.x + half * 0.45;
        const py = s.y - half * 0.55;
        ctx.fillRect(px - 1.5, py - 5, 3, 10);
        ctx.fillRect(px - 5, py - 1.5, 10, 3);
        ctx.restore();
      }
    },

    drawHpBar(x, y, w, ratio) {
      ctx.fillStyle = '#222';
      ctx.fillRect(x, y, w, 4);
      const c =
        ratio > 0.6
          ? D.config.colors.hpOk
          : ratio > 0.3
            ? D.config.colors.hpMid
            : D.config.colors.hpLow;
      ctx.fillStyle = c;
      ctx.fillRect(x, y, w * Math.max(0, ratio), 4);
    },

    drawGhost(game) {
      const p = game.placement;
      const def = D.config.buildings[p.type];
      if (!def) return;
      const t = ts();
      const ok = D.Map.canPlace(game, p.type, p.tileX, p.tileY, me(game));
      const s = D.Renderer.worldToScreen(game, p.tileX, p.tileY);
      const w = def.tileW * t;
      const h = def.tileH * t;
      ctx.fillStyle = ok ? 'rgba(74,144,217,0.18)' : 'rgba(192,57,43,0.22)';
      ctx.fillRect(s.x, s.y, w, h);
      D.Sprites.drawBuilding(ctx, p.type, s.x, s.y, w, h, {
        ownerColor: ok ? (me(game) === 'player' ? D.config.colors.player : D.config.colors.enemy) : (me(game) === 'player' ? D.config.colors.enemy : D.config.colors.player),
        alpha: 0.55,
        time: game.tick * D.config.DT_SEC,
        powered: true,
      });
      ctx.strokeStyle = ok ? '#4a90d9' : '#c0392b';
      ctx.lineWidth = 2;
      ctx.strokeRect(s.x + 0.5, s.y + 0.5, w - 1, h - 1);
    },

    /** Size of the minimap in the units its markers are drawn in. */
    minimapSize() {
      return { w: minimap.width / mmScale, h: minimap.height / mmScale };
    },

    drawMinimap(game) {
      if (!mctx || !minimap || !game.map) return;
      const map = game.map;
      const view = live();
      const pic = view && view.survey ? view.survey(game) : null;
      // The rendered terrain gets twice the pixels; markers keep their units through a transform.
      const scale = pic ? 2 : 1;
      if (scale !== mmScale) {
        minimap.width = (minimap.width / mmScale) * scale;
        minimap.height = (minimap.height / mmScale) * scale;
        mmScale = scale;
        minimap.classList.toggle('mm-live', !!pic);
        mctx.setTransform(scale, 0, 0, scale, 0, 0);
      }
      const mw = minimap.width / scale;
      const mh = minimap.height / scale;
      const sx = mw / map.width;
      const sy = mh / map.height;

      if (!pic && !D.Renderer._mmCache) {
        const c = document.createElement('canvas');
        c.width = mw;
        c.height = mh;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        g.drawImage(terrainCanvas, 0, 0, mw, mh);
        D.Renderer._mmCache = c;
      }
      mctx.fillStyle = '#000';
      mctx.fillRect(0, 0, mw, mh);
      if (pic) {
        const fade = pic.fade();
        if (fade < 1) mctx.drawImage(pic.prev, 0, 0, mw, mh);
        mctx.globalAlpha = fade;
        mctx.drawImage(pic.image, 0, 0, mw, mh);
        mctx.globalAlpha = 1;
        // Concrete was part of the 2D terrain picture.
        mctx.fillStyle = D.config.colors.concrete;
        mctx.globalAlpha = 0.75;
        for (const b of game.buildings) {
          if (b.type === 'concrete' && b.buildProgress >= 1) mctx.fillRect(b.tileX * sx, b.tileY * sy, b.tileW * sx, b.tileH * sy);
        }
        mctx.globalAlpha = 1;
      } else mctx.drawImage(D.Renderer._mmCache, 0, 0);
      if (D.Map.fogVisible(game) && game.fog && fogCanvas && fogCacheOwner === me(game)) {
        mctx.imageSmoothingEnabled = true;
        mctx.drawImage(fogCanvas, 0, 0, mw, mh);
      }

      const o = me(game);
      // Radar (powered): enemy blips on minimap in explored fog, not only active vision
      const hasRadar = game.buildings.some(
        (b) =>
          b.owner === o &&
          b.type === 'radar' &&
          b.buildProgress >= 1 &&
          b.hp > 0 &&
          b.powered !== false
      );

      // buildings — both sides in replay; radar helps enemy base outlines if explored
      for (const b of game.buildings) {
        if (b.type === 'concrete') continue;
        if (game.replay || !D.Map.fogVisible(game) || b.owner === o) {
          /* draw */
        } else if (hasRadar) {
          const c = D.Entities.buildingCenter(b);
          if (!D.Map.isExplored(game, o, Math.floor(c.x), Math.floor(c.y))) continue;
        } else if (!D.Renderer.shouldDrawBuilding(game, b)) {
          continue;
        }
        mctx.fillStyle = ownerColor(b.owner);
        mctx.fillRect(
          b.tileX * sx,
          b.tileY * sy,
          Math.max(1, b.tileW * sx),
          Math.max(1, b.tileH * sy)
        );
      }

      // units — radar shows enemy in explored areas on the minimap
      for (const u of game.units) {
        if (u.owner === o || game.replay || !D.Map.fogVisible(game)) {
          // own / spectator
        } else if (hasRadar) {
          if (!D.Map.isExplored(game, o, Math.floor(u.x), Math.floor(u.y))) continue;
        } else if (!D.Map.isVisible(game, o, Math.floor(u.x), Math.floor(u.y))) {
          continue;
        }
        mctx.fillStyle = ownerColor(u.owner);
        const r = u.owner === o ? 2 : hasRadar && u.owner !== o ? 2.5 : 2;
        mctx.fillRect(u.x * sx - r / 2, u.y * sy - r / 2, r, r);
      }

      // worm blips
      if (game.worms) {
        for (const w of game.worms) {
          if (
            D.Map.fogVisible(game) &&
            !game.replay &&
            !D.Map.isVisible(game, o, Math.floor(w.x), Math.floor(w.y)) &&
            !D.Map.isExplored(game, o, Math.floor(w.x), Math.floor(w.y))
          ) {
            continue;
          }
          mctx.strokeStyle = w.phase === 'rumble' ? '#ffd060' : '#ff7a2a';
          mctx.lineWidth = 2.5;
          mctx.beginPath();
          mctx.arc(w.x * sx, w.y * sy, w.phase === 'surface' ? 6 : 4, 0, Math.PI * 2);
          mctx.stroke();
        }
      }

      // camera rect
      const t = ts();
      if (live()) {
        mctx.strokeStyle = '#fff';
        mctx.lineWidth = 1;
        mctx.beginPath();
        live().footprint(game).forEach((p, i) => (i ? mctx.lineTo(p.x * sx, p.y * sy) : mctx.moveTo(p.x * sx, p.y * sy)));
        mctx.closePath();
        mctx.stroke();
        return;
      }
      mctx.strokeStyle = '#fff';
      mctx.lineWidth = 1;
      mctx.strokeRect(
        (game.camera.x / t) * sx,
        (game.camera.y / t) * sy,
        (viewW / t) * sx,
        (viewH / t) * sy
      );
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
