/* global Dune2 */
/**
 * Top-down sprites for buildings and units.
 * Static art is textured and cached; moving parts are drawn each frame.
 * draw*(ctx, type, x, y, w, h, opts) — top-left box in pixel space.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const iconCache = new Map();
  const spriteCache = new Map();
  const TAU = Math.PI * 2;

  function rgb(hex) {
    const n = hex.replace('#', '');
    const full = n.length === 3 ? n.split('').map((c) => c + c).join('') : n;
    const v = parseInt(full, 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function css(c, a) {
    const r = Math.round(Math.max(0, Math.min(255, c[0])));
    const g = Math.round(Math.max(0, Math.min(255, c[1])));
    const b = Math.round(Math.max(0, Math.min(255, c[2])));
    return a == null ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
  }
  function mix(a, b, t) {
    const A = typeof a === 'string' ? rgb(a) : a;
    const B = typeof b === 'string' ? rgb(b) : b;
    return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
  }
  function shade(c, amt) {
    const C = typeof c === 'string' ? rgb(c) : c;
    return amt >= 0 ? mix(C, [255, 255, 255], amt) : mix(C, [0, 0, 0], -amt);
  }

  function palette(col) {
    const base = rgb(col);
    return {
      house: base,
      hull: mix(base, [120, 108, 90], 0.42),
      hull2: shade(mix(base, [90, 82, 70], 0.5), -0.15),
      trim: shade(base, 0.08),
      concrete: [150, 136, 114],
      concrete2: [118, 106, 90],
      steel: [112, 108, 100],
      dark: [44, 40, 36],
      spice: [196, 104, 36],
      hazard: [206, 160, 52],
      canvas: [132, 116, 86],
    };
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function circle(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
  }
  function poly(ctx, pts) {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
  }

  /** Overlays a grayscale texture on the current path. */
  function texture(ctx, name, x, y, w, h, strength) {
    const T = D.TopView && D.TopView.tile(name);
    if (!T) return;
    ctx.save();
    ctx.clip();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = strength == null ? 0.8 : strength;
    ctx.fillStyle = D.TopView.pattern(ctx, T, Math.floor(x * 7) % 64, Math.floor(y * 13) % 64);
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  /** A raised, textured block with a drop shadow and lit top edge. */
  function block(ctx, x, y, w, h, c, tex, o) {
    o = o || {};
    const r = o.r != null ? o.r : Math.min(w, h) * 0.08;
    const lift = o.lift != null ? o.lift : Math.max(1.5, Math.min(w, h) * 0.12);
    if (lift > 0) {
      ctx.fillStyle = 'rgba(20,12,4,0.4)';
      roundRect(ctx, x + lift, y + lift, w, h, r);
      ctx.fill();
    }
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, css(shade(c, 0.18)));
    g.addColorStop(1, css(shade(c, -0.22)));
    ctx.fillStyle = g;
    roundRect(ctx, x, y, w, h, r);
    ctx.fill();
    texture(ctx, tex || 'dPanel', x, y, w, h, o.strength);
    roundRect(ctx, x, y, w, h, r);
    ctx.strokeStyle = css(shade(c, -0.6), 0.9);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,240,215,0.28)';
    ctx.beginPath();
    ctx.moveTo(x + r, y + 1);
    ctx.lineTo(x + w - r, y + 1);
    ctx.moveTo(x + 1, y + r);
    ctx.lineTo(x + 1, y + h - r);
    ctx.stroke();
  }

  /** A domed cylinder seen from above. */
  function dome(ctx, x, y, r, c, tex, lift) {
    const l = lift != null ? lift : r * 0.3;
    ctx.fillStyle = 'rgba(20,12,4,0.4)';
    circle(ctx, x + l, y + l, r);
    ctx.fill();
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.05, x, y, r);
    g.addColorStop(0, css(shade(c, 0.35)));
    g.addColorStop(0.6, css(c));
    g.addColorStop(1, css(shade(c, -0.45)));
    ctx.fillStyle = g;
    circle(ctx, x, y, r);
    ctx.fill();
    texture(ctx, tex || 'dArmor', x - r, y - r, r * 2, r * 2, 0.6);
    circle(ctx, x, y, r);
    ctx.strokeStyle = css(shade(c, -0.65), 0.9);
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function pad(ctx, w, h, P) {
    const m = Math.max(1, Math.min(w, h) * 0.03);
    ctx.fillStyle = 'rgba(20,12,4,0.35)';
    roundRect(ctx, m + 1.5, m + 1.5, w - m * 2, h - m * 2, 3);
    ctx.fill();
    ctx.fillStyle = css(P.concrete2);
    roundRect(ctx, m, m, w - m * 2, h - m * 2, 3);
    ctx.fill();
    texture(ctx, 'dConcrete', m, m, w - m * 2, h - m * 2, 0.9);
    ctx.strokeStyle = 'rgba(30,24,18,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 16; x < w - 4; x += 16) {
      ctx.moveTo(x + 0.5, m);
      ctx.lineTo(x + 0.5, h - m);
    }
    for (let y = 16; y < h - 4; y += 16) {
      ctx.moveTo(m, y + 0.5);
      ctx.lineTo(w - m, y + 0.5);
    }
    ctx.stroke();
    roundRect(ctx, m, m, w - m * 2, h - m * 2, 3);
    ctx.strokeStyle = 'rgba(30,24,18,0.7)';
    ctx.stroke();
  }

  function stripe(ctx, x, y, w, h, P) {
    ctx.fillStyle = css(P.trim);
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.fillRect(x, y, w, Math.max(0.6, h * 0.3));
  }

  function hazard(ctx, x, y, w, h) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = '#c9a034';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#2a2620';
    for (let i = -h; i < w; i += 5) {
      poly(ctx, [[x + i, y + h], [x + i + h, y], [x + i + h + 2.5, y], [x + i + 2.5, y + h]]);
      ctx.fill();
    }
    ctx.restore();
  }

  function vent(ctx, x, y, s, P) {
    block(ctx, x - s / 2, y - s / 2, s, s, P.steel, 'dClad', { lift: 1.5, r: 1 });
    ctx.fillStyle = css(P.dark);
    circle(ctx, x, y, s * 0.34);
    ctx.fill();
  }

  function pipe(ctx, x0, y0, x1, y1, wd, c) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(20,12,4,0.35)';
    ctx.lineWidth = wd;
    ctx.beginPath();
    ctx.moveTo(x0 + 1.2, y0 + 1.2);
    ctx.lineTo(x1 + 1.2, y1 + 1.2);
    ctx.stroke();
    ctx.strokeStyle = css(c);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = Math.max(0.5, wd * 0.3);
    ctx.beginPath();
    ctx.moveTo(x0 - wd * 0.2, y0 - wd * 0.2);
    ctx.lineTo(x1 - wd * 0.2, y1 - wd * 0.2);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  function roof(ctx, x, y, w, h, P, tex) {
    block(ctx, x, y, w, h, P.concrete, 'dPanel', { lift: Math.max(2, Math.min(w, h) * 0.14) });
    const i = Math.max(2, Math.min(w, h) * 0.1);
    block(ctx, x + i, y + i, w - i * 2, h - i * 2, P.hull, tex || 'dClad', { lift: 0, r: 2 });
    stripe(ctx, x + i, y + i, w - i * 2, Math.max(1.5, h * 0.07), P);
  }

  function stack(ctx, x, y, r, P) {
    dome(ctx, x, y, r, P.steel, 'dClad', r * 0.8);
    ctx.fillStyle = '#15120f';
    circle(ctx, x, y, r * 0.6);
    ctx.fill();
  }

  function crates(ctx, x, y, s, P) {
    block(ctx, x, y, s, s, P.canvas, 'dClad', { lift: 1, r: 0.5 });
    block(ctx, x + s + 1, y + 1, s * 0.8, s * 0.8, shade(P.canvas, -0.15), 'dClad', { lift: 1, r: 0.5 });
  }

  // ─── Animated parts ──────────────────────────────────────

  function fan(ctx, x, y, r, t, blades) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(t);
    ctx.fillStyle = '#b8b2a6';
    for (let i = 0; i < (blades || 4); i++) {
      ctx.rotate(TAU / (blades || 4));
      poly(ctx, [[0, 0], [r, -r * 0.25], [r * 0.9, r * 0.2]]);
      ctx.fill();
    }
    ctx.fillStyle = '#3a3632';
    circle(ctx, 0, 0, r * 0.22);
    ctx.fill();
    ctx.restore();
  }

  function smoke(ctx, x, y, r, t, seed, tint) {
    for (let i = 0; i < 4; i++) {
      const k = (t * 0.35 + i / 4 + seed) % 1;
      const px = x + k * r * 5 + Math.sin(k * 5 + seed * 9) * r * 0.6;
      const py = y - k * r * 3;
      const a = (1 - k) * 0.35 * Math.min(1, k * 6);
      ctx.fillStyle = `rgba(${tint || '70,64,58'},${a.toFixed(3)})`;
      circle(ctx, px, py, r * (0.7 + k * 1.8));
      ctx.fill();
    }
  }

  function beacon(ctx, x, y, r, t, col) {
    const on = 0.35 + 0.65 * Math.max(0, Math.sin(t));
    const c = typeof col === 'string' ? rgb(col) : col;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
    g.addColorStop(0, css(c, 0.55 * on));
    g.addColorStop(1, css(c, 0));
    ctx.fillStyle = g;
    circle(ctx, x, y, r * 3);
    ctx.fill();
    ctx.fillStyle = css(shade(c, 0.4 * on));
    circle(ctx, x, y, r);
    ctx.fill();
  }

  function flag(ctx, x, y, s, t, c) {
    ctx.fillStyle = 'rgba(20,12,4,0.35)';
    circle(ctx, x + 1.5, y + 1.5, s * 0.12);
    ctx.fill();
    ctx.fillStyle = css(c);
    ctx.beginPath();
    ctx.moveTo(x, y - s * 0.25);
    for (let i = 1; i <= 4; i++) ctx.lineTo(x + (s * i) / 4, y - s * 0.25 + Math.sin(t * 6 - i) * s * 0.08 * i * 0.5);
    for (let i = 4; i >= 0; i--) ctx.lineTo(x + (s * i) / 4, y + s * 0.25 + Math.sin(t * 6 - i) * s * 0.08 * i * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = '#ddd';
    circle(ctx, x, y, Math.max(1, s * 0.1));
    ctx.fill();
  }

  function sparks(ctx, x, y, s, t) {
    const burst = Math.floor(t * 3);
    if (burst % 3 === 2) return;
    ctx.fillStyle = 'rgba(255,220,140,0.9)';
    for (let i = 0; i < 4; i++) {
      const a = burst * 1.7 + i * 1.6;
      const k = (t * 3) % 1;
      ctx.fillRect(x + Math.cos(a) * s * k, y + Math.sin(a) * s * k, 1.2, 1.2);
    }
    ctx.fillStyle = 'rgba(200,230,255,0.8)';
    circle(ctx, x, y, 1.2);
    ctx.fill();
  }

  function specialFlag(ctx, w, h, c, t) {
    const s = Math.min(w, h);
    const fx = w * 0.74;
    const fy = h * 0.1;
    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth = Math.max(1.2, s * 0.05);
    ctx.beginPath();
    ctx.moveTo(fx, fy + s * 0.4);
    ctx.lineTo(fx, fy);
    ctx.stroke();
    const wv = Math.sin((t || 0) * 5) * s * 0.04;
    ctx.fillStyle = css(shade(c, 0.2));
    poly(ctx, [[fx, fy], [fx + s * 0.3, fy + s * 0.1 + wv], [fx, fy + s * 0.2]]);
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#e8c547';
    circle(ctx, fx, fy, Math.max(1.5, s * 0.045));
    ctx.fill();
  }

  // ─── Buildings ───────────────────────────────────────────
  // Each entry has a static `art` and an optional `anim`.

  const B = {};

  B.concrete = {
    art(ctx, w, h) {
      const T = D.TopView && D.TopView.tile('concrete');
      ctx.fillStyle = T ? D.TopView.pattern(ctx, T) : '#8a8070';
      ctx.fillRect(0.5, 0.5, w - 1, h - 1);
      ctx.strokeStyle = 'rgba(40,32,24,0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
      ctx.strokeStyle = 'rgba(40,32,24,0.25)';
      ctx.beginPath();
      ctx.moveTo(w / 2, 1);
      ctx.lineTo(w / 2, h - 1);
      ctx.moveTo(1, h / 2);
      ctx.lineTo(w - 1, h / 2);
      ctx.stroke();
    },
  };

  B.constructionYard = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      roof(ctx, w * 0.1, h * 0.42, w * 0.78, h * 0.46, P);
      block(ctx, w * 0.1, h * 0.1, w * 0.3, h * 0.28, P.concrete, 'dPanel', { lift: 4 });
      block(ctx, w * 0.15, h * 0.15, w * 0.2, h * 0.18, P.hull2, 'dArmor', { lift: 0 });
      stripe(ctx, w * 0.15, h * 0.15, w * 0.2, 2, P);
      crates(ctx, w * 0.5, h * 0.14, w * 0.1, P);
      vent(ctx, w * 0.7, h * 0.68, w * 0.14, P);
      pipe(ctx, w * 0.2, h * 0.78, w * 0.55, h * 0.78, 2, P.steel);
      block(ctx, w * 0.76, h * 0.12, w * 0.14, h * 0.14, P.concrete2, 'dConcrete', { lift: 2 });
    },
    anim(ctx, w, h, P, t, on) {
      const cx = w * 0.83;
      const cy = h * 0.19;
      const a = Math.PI * 0.85 + (on ? Math.sin(t * 0.4) * 0.45 : 0);
      const len = w * 0.62;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.fillStyle = 'rgba(20,12,4,0.3)';
      ctx.fillRect(-w * 0.1 + 3, 3, len + w * 0.1, 3);
      ctx.fillStyle = css(P.hazard);
      ctx.fillRect(-w * 0.12, -1.8, len + w * 0.12, 3.6);
      ctx.strokeStyle = 'rgba(60,40,10,0.6)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let i = 0; i < len; i += 4) {
        ctx.moveTo(i, -1.8);
        ctx.lineTo(i + 4, 1.8);
      }
      ctx.stroke();
      ctx.fillStyle = css(P.dark);
      ctx.fillRect(-w * 0.14, -3, w * 0.08, 6);
      const tr = on ? 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(t * 0.7)) : 0.6;
      ctx.fillStyle = css(P.steel);
      ctx.fillRect(len * tr - 2, -2.5, 4, 5);
      ctx.fillStyle = css(P.concrete);
      ctx.fillRect(len * tr - 3, -3, 6, 6);
      ctx.restore();
      ctx.fillStyle = css(P.dark);
      circle(ctx, cx, cy, 3);
      ctx.fill();
      if (on) fan(ctx, w * 0.7, h * 0.68, w * 0.045, t * 6);
      beacon(ctx, w * 0.25, h * 0.24, 1.5, t * 3, P.trim);
    },
  };

  B.windtrap = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      roof(ctx, w * 0.08, h * 0.1, w * 0.84, h * 0.8, P);
      for (const fx of [0.3, 0.7]) {
        const cx = w * fx;
        const cy = h * 0.5;
        const r = w * 0.19;
        dome(ctx, cx, cy, r, P.steel, 'dClad', 3);
        ctx.strokeStyle = css(P.trim);
        ctx.lineWidth = 2;
        circle(ctx, cx, cy, r - 1);
        ctx.stroke();
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.8);
        g.addColorStop(0, '#0c0b0a');
        g.addColorStop(1, '#3a3530');
        ctx.fillStyle = g;
        circle(ctx, cx, cy, r * 0.78);
        ctx.fill();
      }
    },
    anim(ctx, w, h, P, t, on) {
      for (const fx of [0.3, 0.7]) {
        const cx = w * fx;
        const cy = h * 0.5;
        const r = w * 0.19;
        fan(ctx, cx, cy, r * 0.72, on ? t * 7 + fx : fx, 5);
        if (on) {
          ctx.strokeStyle = `rgba(140,210,255,${(0.25 + 0.2 * Math.sin(t * 3 + fx * 4)).toFixed(3)})`;
          ctx.lineWidth = 1.2;
          circle(ctx, cx, cy, r * 0.82);
          ctx.stroke();
        }
      }
    },
  };

  B.refinery = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      roof(ctx, w * 0.06, h * 0.12, w * 0.46, h * 0.76, P);
      // Unloading bay.
      block(ctx, w * 0.12, h * 0.5, w * 0.3, h * 0.32, P.dark, 'dArmor', { lift: 0 });
      hazard(ctx, w * 0.12, h * 0.82, w * 0.3, 2.5);
      pipe(ctx, w * 0.5, h * 0.35, w * 0.72, h * 0.3, 3, P.steel);
      pipe(ctx, w * 0.5, h * 0.65, w * 0.72, h * 0.7, 3, P.steel);
      for (const fy of [0.3, 0.7]) {
        dome(ctx, w * 0.75, h * fy, h * 0.2, P.steel, 'dClad', 3);
        dome(ctx, w * 0.75, h * fy, h * 0.15, P.spice, 'dArmor', 0);
        ctx.strokeStyle = css(P.trim);
        ctx.lineWidth = 1.5;
        circle(ctx, w * 0.75, h * fy, h * 0.18);
        ctx.stroke();
      }
      stack(ctx, w * 0.16, h * 0.28, h * 0.09, P);
      vent(ctx, w * 0.38, h * 0.3, h * 0.14, P);
    },
    anim(ctx, w, h, P, t, on) {
      if (!on) return;
      smoke(ctx, w * 0.16, h * 0.28, h * 0.08, t, 0.1, '120,90,60');
      fan(ctx, w * 0.38, h * 0.3, h * 0.045, t * 5);
      // Spice flowing through the pipes.
      ctx.fillStyle = 'rgba(255,170,60,0.9)';
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.8 + i / 3) % 1;
        circle(ctx, w * (0.5 + 0.18 * k), h * (0.35 - 0.04 * k), 1.1);
        ctx.fill();
        circle(ctx, w * (0.5 + 0.18 * k), h * (0.65 + 0.04 * k), 1.1);
        ctx.fill();
      }
      beacon(ctx, w * 0.27, h * 0.66, 1.6, t * 2.5, '#ffb040');
    },
  };

  B.silo = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      pipe(ctx, w * 0.28, h * 0.5, w * 0.72, h * 0.5, 3, P.steel);
      pipe(ctx, w * 0.5, h * 0.28, w * 0.5, h * 0.72, 3, P.steel);
      for (const fx of [0.29, 0.71]) {
        for (const fy of [0.29, 0.71]) {
          const r = w * 0.19;
          dome(ctx, w * fx, h * fy, r, P.steel, 'dClad', 3);
          dome(ctx, w * fx, h * fy, r * 0.75, P.spice, 'dArmor', 0);
          ctx.strokeStyle = css(P.trim);
          ctx.lineWidth = 1.8;
          circle(ctx, w * fx, h * fy, r * 0.88);
          ctx.stroke();
          ctx.fillStyle = css(P.dark);
          circle(ctx, w * fx, h * fy, r * 0.2);
          ctx.fill();
        }
      }
    },
    anim(ctx, w, h, P, t, on) {
      if (!on) return;
      const i = Math.floor(t * 1.5) % 4;
      const fx = i % 2 ? 0.71 : 0.29;
      const fy = i < 2 ? 0.29 : 0.71;
      beacon(ctx, w * fx, h * fy, 1.4, Math.PI / 2, '#ffc060');
      ctx.strokeStyle = `rgba(255,190,90,${(0.2 + 0.15 * Math.sin(t * 2)).toFixed(3)})`;
      ctx.lineWidth = 1;
      circle(ctx, w * 0.5, h * 0.5, w * 0.06);
      ctx.stroke();
    },
  };

  B.barracks = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      for (const fy of [0.12, 0.54]) {
        const x = w * 0.1;
        const y = h * fy;
        const bw = w * 0.8;
        const bh = h * 0.34;
        ctx.fillStyle = 'rgba(20,12,4,0.4)';
        roundRect(ctx, x + 3, y + 3, bw, bh, bh * 0.3);
        ctx.fill();
        const g = ctx.createLinearGradient(0, y, 0, y + bh);
        g.addColorStop(0, css(shade(P.hull, 0.25)));
        g.addColorStop(0.5, css(P.hull));
        g.addColorStop(1, css(shade(P.hull, -0.4)));
        ctx.fillStyle = g;
        roundRect(ctx, x, y, bw, bh, bh * 0.3);
        ctx.fill();
        texture(ctx, 'dClad', x, y, bw, bh, 0.8);
        ctx.strokeStyle = 'rgba(20,16,12,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 1; i < 8; i++) {
          ctx.moveTo(x + (bw * i) / 8, y + 1);
          ctx.lineTo(x + (bw * i) / 8, y + bh - 1);
        }
        ctx.stroke();
        stripe(ctx, x + 3, y + bh / 2 - 1.5, bw - 6, 3, P);
        roundRect(ctx, x, y, bw, bh, bh * 0.3);
        ctx.strokeStyle = 'rgba(20,16,12,0.8)';
        ctx.stroke();
        ctx.fillStyle = css(P.dark);
        ctx.fillRect(x + bw - 2, y + bh * 0.3, 3, bh * 0.4);
      }
    },
    anim(ctx, w, h, P, t, on) {
      flag(ctx, w * 0.16, h * 0.5, w * 0.2, on ? t : 0, P.trim);
      if (on) {
        beacon(ctx, w * 0.9, h * 0.29, 1.2, t * 1.7, '#ffd890');
        beacon(ctx, w * 0.9, h * 0.71, 1.2, t * 1.7 + 2, '#ffd890');
      }
    },
  };

  function factory(heavy) {
    return {
      art(ctx, w, h, P) {
        pad(ctx, w, h, P);
        roof(ctx, w * 0.07, h * 0.08, w * 0.86, h * 0.7, P);
        // Sawtooth skylights.
        const n = heavy ? 4 : 3;
        for (let i = 0; i < n; i++) {
          const sx = w * (0.16 + (i * 0.68) / n);
          block(ctx, sx, h * 0.2, (w * 0.6) / n, h * 0.42, P.hull2, 'dClad', { lift: 1.5, r: 1 });
          ctx.fillStyle = 'rgba(150,190,210,0.55)';
          ctx.fillRect(sx + (w * 0.6) / n - 2, h * 0.22, 1.5, h * 0.38);
        }
        // Vehicle door.
        block(ctx, w * 0.3, h * 0.78, w * 0.4, h * 0.14, P.dark, 'dArmor', { lift: 0, r: 1 });
        hazard(ctx, w * 0.3, h * 0.92, w * 0.4, 2.5);
        if (heavy) {
          stack(ctx, w * 0.86, h * 0.16, h * 0.09, P);
          stack(ctx, w * 0.74, h * 0.14, h * 0.07, P);
        } else stack(ctx, w * 0.84, h * 0.16, h * 0.08, P);
      },
      anim(ctx, w, h, P, t, on) {
        if (!on) return;
        if (heavy) {
          smoke(ctx, w * 0.86, h * 0.16, h * 0.08, t, 0.3);
          smoke(ctx, w * 0.74, h * 0.14, h * 0.06, t, 0.7);
        } else smoke(ctx, w * 0.84, h * 0.16, h * 0.07, t, 0.5, '110,104,96');
        // Light moving along the assembly line.
        const k = (t * 0.3) % 1;
        ctx.fillStyle = 'rgba(255,200,120,0.55)';
        ctx.fillRect(w * (0.16 + 0.66 * k), h * 0.66, w * 0.06, 2);
        sparks(ctx, w * 0.5, h * 0.85, h * 0.08, t);
        beacon(ctx, w * 0.27, h * 0.85, 1.3, t * 4, '#ffb040');
        beacon(ctx, w * 0.73, h * 0.85, 1.3, t * 4 + Math.PI, '#ffb040');
      },
    };
  }
  B.lightFactory = factory(false);
  B.heavyFactory = factory(true);

  B.repairYard = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      block(ctx, w * 0.12, h * 0.14, w * 0.76, h * 0.72, shade(P.steel, -0.35), 'dArmor', { lift: 0 });
      ctx.strokeStyle = 'rgba(220,190,80,0.5)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(w * 0.3, h * 0.25, w * 0.4, h * 0.5);
      ctx.setLineDash([]);
      for (const fy of [0.1, 0.84]) block(ctx, w * 0.08, h * fy, w * 0.84, h * 0.07, P.hull, 'dClad', { lift: 2, r: 1 });
      block(ctx, w * 0.14, h * 0.2, w * 0.12, h * 0.2, P.hull2, 'dClad', { lift: 2 });
      ctx.fillStyle = '#5fd08a';
      const cx = w * 0.2;
      const cy = h * 0.3;
      ctx.fillRect(cx - 1, cy - 3.5, 2, 7);
      ctx.fillRect(cx - 3.5, cy - 1, 7, 2);
    },
    anim(ctx, w, h, P, t, on) {
      const gx = w * (0.35 + 0.3 * (on ? 0.5 + 0.5 * Math.sin(t * 0.6) : 0.5));
      ctx.fillStyle = 'rgba(20,12,4,0.35)';
      ctx.fillRect(gx + 1, h * 0.12, 4, h * 0.8);
      ctx.fillStyle = css(P.hazard);
      ctx.fillRect(gx - 2, h * 0.08, 4, h * 0.84);
      const ty = h * (0.3 + 0.4 * (on ? 0.5 + 0.5 * Math.sin(t * 1.1) : 0.5));
      ctx.fillStyle = css(P.dark);
      ctx.fillRect(gx - 3.5, ty - 3.5, 7, 7);
      if (on) sparks(ctx, gx + 4, ty, h * 0.1, t + 0.4);
    },
  };

  function turretBase(ctx, w, h, P, r) {
    pad(ctx, w, h, P);
    const cx = w / 2;
    const cy = h / 2;
    const pts = [];
    for (let i = 0; i < 8; i++) pts.push([cx + Math.cos((i / 8) * TAU + 0.39) * r, cy + Math.sin((i / 8) * TAU + 0.39) * r]);
    ctx.fillStyle = 'rgba(20,12,4,0.4)';
    poly(ctx, pts.map((p) => [p[0] + 2, p[1] + 2]));
    ctx.fill();
    ctx.fillStyle = css(P.concrete);
    poly(ctx, pts);
    ctx.fill();
    texture(ctx, 'dPanel', cx - r, cy - r, r * 2, r * 2);
    poly(ctx, pts);
    ctx.strokeStyle = 'rgba(30,24,18,0.8)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = css(P.trim);
    ctx.lineWidth = 1.5;
    circle(ctx, cx, cy, r * 0.72);
    ctx.stroke();
  }

  function turretHead(ctx, w, h, P, ang, len, twin) {
    const r = Math.min(w, h) * 0.24;
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(ang);
    ctx.fillStyle = css(P.dark);
    if (twin) {
      ctx.fillRect(r * 0.4, -r * 0.45, len, r * 0.25);
      ctx.fillRect(r * 0.4, r * 0.2, len, r * 0.25);
    } else {
      ctx.fillRect(r * 0.4, -r * 0.16, len, r * 0.32);
      ctx.fillStyle = css(P.trim);
      ctx.fillRect(r * 0.4 + len - 2, -r * 0.22, 2, r * 0.44);
    }
    const g = ctx.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, css(shade(P.hull, 0.25)));
    g.addColorStop(1, css(shade(P.hull, -0.3)));
    ctx.fillStyle = g;
    poly(ctx, [[r, -r * 0.4], [r * 0.3, -r], [-r, -r * 0.8], [-r, r * 0.8], [r * 0.3, r], [r, r * 0.4]]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,8,6,0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = css(P.trim);
    ctx.fillRect(-r * 0.6, -r * 0.15, r * 0.9, r * 0.3);
    ctx.restore();
  }

  B.gunTurret = {
    art(ctx, w, h, P) {
      turretBase(ctx, w, h, P, Math.min(w, h) * 0.42);
    },
    anim(ctx, w, h, P, t, on, o) {
      turretHead(ctx, w, h, P, o.facing != null ? o.facing : -Math.PI / 2, Math.min(w, h) * 0.36, true);
      if (on) beacon(ctx, w / 2, h / 2, 1, t * 3, P.trim);
    },
  };

  B.longRangeTower = {
    art(ctx, w, h, P) {
      turretBase(ctx, w, h, P, Math.min(w, h) * 0.44);
      dome(ctx, w / 2, h / 2, Math.min(w, h) * 0.3, P.concrete2, 'dPanel', 2);
    },
    anim(ctx, w, h, P, t, on, o) {
      turretHead(ctx, w, h, P, o.facing != null ? o.facing : -Math.PI / 2, Math.min(w, h) * 0.6, false);
      specialFlag(ctx, w, h, P.house, t);
    },
  };

  B.wall = {
    art(ctx, w, h, P) {
      block(ctx, w * 0.06, h * 0.06, w * 0.88, h * 0.88, P.concrete, 'dPanel', { lift: 2, r: 2 });
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 2; j++) block(ctx, w * (0.14 + i * 0.4), h * (0.14 + j * 0.4), w * 0.32, h * 0.32, P.concrete2, 'dConcrete', { lift: 1, r: 1 });
      }
      stripe(ctx, w * 0.06, h * 0.47, w * 0.88, Math.max(1.5, h * 0.07), P);
    },
  };

  B.radar = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      roof(ctx, w * 0.14, h * 0.14, w * 0.72, h * 0.72, P);
      block(ctx, w * 0.2, h * 0.7, w * 0.6, h * 0.1, [16, 34, 22], 'dArmor', { lift: 0, r: 1 });
      dome(ctx, w / 2, h * 0.45, w * 0.1, P.steel, 'dArmor', 2);
    },
    anim(ctx, w, h, P, t, on) {
      const cx = w / 2;
      const cy = h * 0.45;
      const r = w * 0.3;
      const a = on ? t * 1.2 : 0.6;
      if (on) {
        ctx.fillStyle = 'rgba(100,230,140,0.22)';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, r * 1.25, a - 0.9, a);
        ctx.closePath();
        ctx.fill();
      }
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.fillStyle = 'rgba(20,12,4,0.35)';
      ctx.beginPath();
      ctx.ellipse(4, 3, r * 0.45, r, 0, 0, TAU);
      ctx.fill();
      const g = ctx.createLinearGradient(-r * 0.4, 0, r * 0.4, 0);
      g.addColorStop(0, '#8a8e92');
      g.addColorStop(1, '#e2e4e6');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.42, r, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = '#3a3c40';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.strokeStyle = '#2a2a2a';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(r * 0.7, 0);
      ctx.stroke();
      ctx.restore();
      beacon(ctx, cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7, 1.3, t * 5, '#ff5040');
      if (on) {
        ctx.fillStyle = '#3f8';
        circle(ctx, w * (0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t * 3))), h * 0.75, 1.3);
        ctx.fill();
      }
    },
  };

  B.fallback = {
    art(ctx, w, h, P) {
      pad(ctx, w, h, P);
      roof(ctx, w * 0.1, h * 0.1, w * 0.8, h * 0.8, P);
    },
  };

  // ─── Units ───────────────────────────────────────────────
  // Drawn facing +x around the origin, in a box of size s.

  function hullShape(ctx, pts, c, s) {
    const g = ctx.createLinearGradient(0, -s * 0.3, 0, s * 0.3);
    g.addColorStop(0, css(shade(c, 0.2)));
    g.addColorStop(1, css(shade(c, -0.3)));
    ctx.fillStyle = g;
    poly(ctx, pts.map((p) => [p[0] * s, p[1] * s]));
    ctx.fill();
    texture(ctx, 'dArmor', -s / 2, -s / 2, s, s, 0.7);
    poly(ctx, pts.map((p) => [p[0] * s, p[1] * s]));
    ctx.strokeStyle = 'rgba(12,10,8,0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  function rect(x0, y0, x1, y1, c) {
    c = c || 0.05;
    return [[x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]];
  }
  function treads(ctx, s, len, off, wd) {
    for (const k of [-1, 1]) {
      ctx.fillStyle = '#26221e';
      roundRect(ctx, -len * s, (k * off - wd / 2) * s, len * 2 * s, wd * s, wd * s * 0.3);
      ctx.fill();
      ctx.fillStyle = 'rgba(140,130,115,0.35)';
      for (let x = -len + 0.04; x < len; x += 0.08) ctx.fillRect(x * s, (k * off - wd / 2) * s, 0.8, wd * s);
    }
  }
  function wheel(ctx, x, y, s, l, wd) {
    ctx.fillStyle = '#1e1b18';
    roundRect(ctx, (x - l / 2) * s, (y - wd / 2) * s, l * s, wd * s, 1);
    ctx.fill();
  }
  function barrel(ctx, x0, x1, y, wd, s) {
    ctx.fillStyle = '#3a3632';
    ctx.fillRect(x0 * s, (y - wd / 2) * s, (x1 - x0) * s, wd * s);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(x0 * s, (y - wd / 2) * s, (x1 - x0) * s, Math.max(0.5, wd * s * 0.3));
    ctx.fillStyle = '#1c1a18';
    ctx.fillRect((x1 - 0.06) * s, (y - wd * 0.7) * s, 0.06 * s, wd * 1.4 * s);
  }
  const SHADOWS = { trike: [0.4, 0.28], quad: [0.42, 0.34], combatTank: [0.46, 0.36], siegeTank: [0.5, 0.42], harvester: [0.5, 0.38], mcv: [0.5, 0.4] };
  // Soldiers stand upright in a three-quarter view so they read as people at map scale.
  const SQUADS = {
    infantry: { kind: 'rifle', size: 0.7, at: [[0.24, -0.14], [-0.24, 0.0], [0.04, 0.34]] },
    trooper: { kind: 'rocket', size: 0.8, at: [[0.2, -0.08], [-0.2, 0.26]] },
    saboteur: { kind: 'blade', size: 1.0, at: [[-0.1, 0.3]] },
  };

  function limb(ctx, x0, y0, x1, y1, w, c) {
    ctx.strokeStyle = 'rgba(16,12,8,0.85)';
    ctx.lineWidth = w * 1.35 + 0.15;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.strokeStyle = css(c);
    ctx.lineWidth = w;
    ctx.stroke();
  }

  function part(ctx, x, y, w, h, r, c) {
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, css(shade(c, 0.2)));
    g.addColorStop(1, css(shade(c, -0.25)));
    ctx.fillStyle = g;
    roundRect(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.strokeStyle = 'rgba(16,12,8,0.85)';
    ctx.lineWidth = Math.max(0.3, Math.min(w, h) * 0.1);
    ctx.stroke();
  }

  /** One soldier facing +x with feet at the origin; h is the standing height. */
  function soldier(ctx, h, P, kind, stride) {
    const heavy = kind === 'rocket';
    const sneak = kind === 'blade';
    const suit = sneak ? mix(P.house, [40, 38, 34], 0.7) : mix([150, 128, 96], P.house, 0.18);
    const vest = sneak ? mix(P.house, [30, 28, 26], 0.45) : mix(P.house, [110, 98, 80], 0.25);
    const helm = sneak ? shade(suit, -0.1) : mix(P.house, [120, 108, 90], 0.3);
    const skin = [176, 128, 92];
    const boot = [38, 32, 26];
    const u = h / 10;
    const bob = Math.abs(stride) * 0.25 * u;
    const hip = -4.3 * u - bob;
    const wide = heavy ? 1.18 : sneak ? 0.9 : 1;
    ctx.lineCap = 'round';

    // Legs and boots.
    for (const k of [-1, 1]) {
      const fx = k * stride * 1.5 * u + k * 0.45 * u;
      const lift = Math.max(0, -k * stride) * 0.6 * u;
      limb(ctx, k * 0.5 * u, hip, fx, -0.5 * u - lift, 1.15 * u * wide, k < 0 ? shade(suit, -0.25) : shade(suit, -0.1));
      ctx.fillStyle = css(boot);
      roundRect(ctx, fx - 0.6 * u, -1.0 * u - lift, 1.6 * u, 1.0 * u, 0.35 * u);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(0, -bob);
    // Backpack.
    part(ctx, -2.4 * u * wide, -7.6 * u, 1.5 * u, 3.0 * u, 0.5 * u, sneak ? [52, 46, 38] : [104, 90, 66]);
    // Torso and vest.
    part(ctx, -1.5 * u * wide, -7.9 * u, 3.0 * u * wide, 3.9 * u, 0.9 * u, suit);
    part(ctx, -1.25 * u * wide, -7.5 * u, 2.6 * u * wide, 2.5 * u, 0.6 * u, vest);
    ctx.fillStyle = css(shade(vest, -0.45));
    ctx.fillRect(-1.4 * u * wide, -4.8 * u, 2.8 * u * wide, 0.45 * u);
    if (heavy) part(ctx, -1.9 * u, -8.0 * u, 3.8 * u, 1.2 * u, 0.5 * u, shade(vest, 0.1));

    // Head and helmet.
    ctx.fillStyle = css(skin);
    circle(ctx, 0.35 * u, -8.7 * u, 1.05 * u);
    ctx.fill();
    ctx.strokeStyle = 'rgba(16,12,8,0.8)';
    ctx.lineWidth = Math.max(0.3, 0.2 * u);
    ctx.stroke();
    if (sneak) {
      ctx.fillStyle = css(helm);
      circle(ctx, 0.1 * u, -8.9 * u, 1.35 * u);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = css(skin);
      ctx.fillRect(0.6 * u, -9.1 * u, 0.8 * u, 0.45 * u);
    } else {
      const g = ctx.createLinearGradient(-1 * u, -10.4 * u, 1.4 * u, -8.6 * u);
      g.addColorStop(0, css(shade(helm, 0.3)));
      g.addColorStop(1, css(shade(helm, -0.2)));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0.25 * u, -8.85 * u, 1.4 * u, 1.35 * u, 0, Math.PI, 0);
      ctx.quadraticCurveTo(2.1 * u, -8.6 * u, 1.6 * u, -8.55 * u);
      ctx.lineTo(-1.2 * u, -8.55 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Weapon and the arm holding it.
    if (sneak) {
      limb(ctx, 0.4 * u, -7.0 * u, 2.0 * u, -5.6 * u, 0.9 * u, suit);
      limb(ctx, 2.1 * u, -5.6 * u, 3.8 * u, -6.8 * u, 0.45 * u, [210, 212, 214]);
    } else if (heavy) {
      // Launcher tube resting on the shoulder.
      part(ctx, -2.6 * u, -7.6 * u, 6.8 * u, 1.2 * u, 0.4 * u, [78, 82, 64]);
      ctx.fillStyle = '#1e1c18';
      ctx.fillRect(3.8 * u, -7.65 * u, 0.6 * u, 1.3 * u);
      ctx.fillRect(-2.8 * u, -7.65 * u, 0.5 * u, 1.3 * u);
      limb(ctx, 0.6 * u, -6.2 * u, 2.0 * u, -6.7 * u, 1.0 * u, shade(suit, 0.05));
    } else {
      limb(ctx, -0.4 * u, -5.8 * u, 4.2 * u, -6.6 * u, 0.7 * u, [40, 36, 32]);
      limb(ctx, 0.2 * u, -7.1 * u, 1.8 * u, -6.1 * u, 0.95 * u, shade(suit, 0.08));
    }
    ctx.restore();
    ctx.lineCap = 'butt';
  }

  function drawSquad(ctx, type, col, s, P, opts) {
    const q = SQUADS[type];
    const facing = opts.facing || 0;
    const dir = Math.cos(facing) < -0.01 ? -1 : 1;
    const frame = opts.step == null ? -1 : Math.abs(Math.floor(opts.step * 4)) % 4;
    const m = Math.ceil(s * 0.5);
    const c = cached(`s:${type}:${col}:${s.toFixed(1)}:${dir}:${frame}`, s, s, m, (g) => {
      g.translate(s / 2, s / 2);
      const h = q.size * s;
      // Each man turns where he stands; the squad's places stay put.
      const spots = q.at.map((p, i) => ({ x: p[0] * s, y: p[1] * s + h * 0.3, i })).sort((a, b) => a.y - b.y);
      for (const p of spots) {
        g.fillStyle = 'rgba(20,12,4,0.38)';
        g.beginPath();
        g.ellipse(p.x + h * 0.12, p.y + h * 0.02, h * 0.3, h * 0.11, 0, 0, TAU);
        g.fill();
      }
      for (const p of spots) {
        g.save();
        g.translate(p.x, p.y);
        g.scale(dir, 1);
        const stride = frame < 0 ? 0.25 : Math.sin(((frame + p.i * 2) / 4) * TAU + 0.6);
        soldier(g, h, P, q.kind, stride);
        g.restore();
      }
    }, 2);
    ctx.drawImage(c, -s / 2 - m, -s / 2 - m, s + m * 2, s + m * 2);
  }

  const U = {
    trike(ctx, s, P) {
      wheel(ctx, 0.28, 0, s, 0.18, 0.1);
      wheel(ctx, -0.24, -0.26, s, 0.2, 0.12);
      wheel(ctx, -0.24, 0.26, s, 0.2, 0.12);
      hullShape(ctx, [[0.36, 0], [0.05, -0.14], [-0.34, -0.2], [-0.34, 0.2], [0.05, 0.14]], P.hull, s);
      ctx.fillStyle = css(P.canvas);
      circle(ctx, -s * 0.08, 0, s * 0.08);
      ctx.fill();
      barrel(ctx, 0.05, 0.3, 0, 0.05, s);
    },
    quad(ctx, s, P) {
      for (const x of [-0.26, 0.24]) for (const y of [-0.3, 0.3]) wheel(ctx, x, y, s, 0.2, 0.13);
      hullShape(ctx, rect(-0.4, -0.24, 0.4, 0.24, 0.08), P.hull, s);
      ctx.fillStyle = 'rgba(120,160,180,0.8)';
      ctx.fillRect(s * 0.18, -s * 0.14, s * 0.06, s * 0.28);
      barrel(ctx, 0, 0.42, -0.05, 0.05, s);
      barrel(ctx, 0, 0.42, 0.05, 0.05, s);
      dome(ctx, -s * 0.08, 0, s * 0.14, P.hull2, 'dArmor', 1);
    },
    combatTank(ctx, s, P) {
      treads(ctx, s, 0.42, 0.26, 0.16);
      hullShape(ctx, rect(-0.4, -0.22, 0.4, 0.22, 0.06), P.hull, s);
      ctx.fillStyle = 'rgba(20,16,12,0.5)';
      for (let i = 0; i < 3; i++) ctx.fillRect((-0.36 + i * 0.05) * s, -s * 0.12, 1, s * 0.24);
      barrel(ctx, 0.05, 0.55, 0, 0.08, s);
      hullShape(ctx, [[0.16, -0.08], [0.04, -0.17], [-0.22, -0.15], [-0.22, 0.15], [0.04, 0.17], [0.16, 0.08]], P.hull2, s);
      ctx.fillStyle = css(P.trim);
      ctx.fillRect(-s * 0.16, -s * 0.03, s * 0.2, s * 0.06);
    },
    siegeTank(ctx, s, P) {
      treads(ctx, s, 0.46, 0.3, 0.2);
      hullShape(ctx, rect(-0.44, -0.26, 0.44, 0.26, 0.06), P.hull, s);
      barrel(ctx, 0.1, 0.58, -0.08, 0.09, s);
      barrel(ctx, 0.1, 0.58, 0.08, 0.09, s);
      hullShape(ctx, rect(-0.26, -0.2, 0.18, 0.2, 0.06), P.hull2, s);
      ctx.fillStyle = css(P.trim);
      ctx.fillRect(-s * 0.2, -s * 0.04, s * 0.3, s * 0.08);
    },
    harvester(ctx, s, P) {
      treads(ctx, s, 0.44, 0.28, 0.16);
      hullShape(ctx, rect(-0.44, -0.26, 0.42, 0.26, 0.06), P.hull, s);
      ctx.fillStyle = '#3a3632';
      ctx.fillRect(s * 0.4, -s * 0.3, s * 0.1, s * 0.6);
      hullShape(ctx, rect(0.12, -0.16, 0.34, 0.16, 0.03), P.hull2, s);
      ctx.fillStyle = 'rgba(120,160,180,0.8)';
      ctx.fillRect(s * 0.28, -s * 0.12, s * 0.04, s * 0.24);
      ctx.fillStyle = '#2e2214';
      ctx.fillRect(-s * 0.38, -s * 0.18, s * 0.44, s * 0.36);
    },
    mcv(ctx, s, P) {
      treads(ctx, s, 0.46, 0.3, 0.16);
      hullShape(ctx, rect(-0.46, -0.28, 0.14, 0.28, 0.05), P.hull, s);
      hullShape(ctx, rect(0.16, -0.24, 0.46, 0.24, 0.05), P.hull2, s);
      ctx.fillStyle = 'rgba(120,160,180,0.8)';
      ctx.fillRect(s * 0.38, -s * 0.18, s * 0.05, s * 0.36);
      ctx.fillStyle = css(P.hazard);
      ctx.fillRect(-s * 0.42, -s * 0.04, s * 0.6, s * 0.08);
      ctx.fillStyle = css(P.trim);
      for (let i = 0; i < 3; i++) ctx.fillRect((-0.38 + i * 0.16) * s, -s * 0.26, s * 0.04, s * 0.52);
    },
  };

  function scale() {
    return Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  }

  function cached(key, w, h, margin, paint, minScale) {
    let c = spriteCache.get(key);
    if (c) return c;
    const k = Math.max(scale(), minScale || 1);
    c = document.createElement('canvas');
    c.width = Math.ceil((w + margin * 2) * k);
    c.height = Math.ceil((h + margin * 2) * k);
    const g = c.getContext('2d');
    g.setTransform(k, 0, 0, k, margin * k, margin * k);
    paint(g);
    spriteCache.set(key, c);
    return c;
  }

  D.Sprites = {
    /** Draw building into ctx at pixel rect. opts: { ownerColor, time, powered, facing, alpha, seed, damage } */
    drawBuilding(ctx, type, x, y, w, h, opts) {
      opts = opts || {};
      const col = opts.ownerColor || '#4a90d9';
      const def = B[type] || B.fallback;
      const P = palette(col);
      const m = 8;
      const c = cached(`b:${type}:${col}:${w}x${h}`, w, h, m, (g) => def.art(g, w, h, P));
      ctx.save();
      if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
      ctx.drawImage(c, x - m, y - m, w + m * 2, h + m * 2);
      ctx.translate(x, y);
      const t = (opts.time || 0) + (opts.seed || 0) * 1.37;
      if (def.anim) def.anim(ctx, w, h, P, t, opts.powered !== false, opts);
      if (opts.damage > 0.4) {
        const r = Math.min(w, h) * 0.12;
        smoke(ctx, w * 0.35, h * 0.4, r, t * 1.3, 0.2, '30,26,22');
        if (opts.damage > 0.7) {
          ctx.fillStyle = `rgba(255,${120 + Math.floor(60 * Math.sin(t * 13))},40,0.85)`;
          circle(ctx, w * 0.35, h * 0.4, r * (0.5 + 0.2 * Math.sin(t * 17)));
          ctx.fill();
        }
      }
      ctx.restore();
    },

    /** Draw unit into ctx at pixel rect centered conceptually in box. */
    drawUnit(ctx, type, x, y, w, h, opts) {
      opts = opts || {};
      const col = opts.ownerColor || '#4a90d9';
      const s = Math.min(w, h);
      const fn = U[type];
      const P = palette(col);
      if (SQUADS[type]) {
        ctx.save();
        if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
        ctx.translate(x + w / 2, y + h / 2);
        drawSquad(ctx, type, col, s, P, opts);
        ctx.restore();
        if (type === 'saboteur') {
          ctx.save();
          if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
          ctx.translate(x + s * 0.12, y - s * 0.05);
          specialFlag(ctx, w, h, P.house, 0);
          ctx.restore();
        }
        return;
      }
      const m = Math.ceil(s * 0.2);
      const c = cached(`u:${type}:${col}:${s.toFixed(1)}`, s, s, m, (g) => {
        g.translate(s / 2, s / 2);
        if (fn) fn(g, s, P);
        else hullShape(g, rect(-0.3, -0.3, 0.3, 0.3), P.hull, s);
      });
      ctx.save();
      if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
      ctx.translate(x + w / 2, y + h / 2);
      const sh = SHADOWS[type];
      if (sh) {
        ctx.fillStyle = 'rgba(20,12,4,0.35)';
        ctx.beginPath();
        ctx.ellipse(s * 0.07, s * 0.07, sh[0] * s, sh[1] * s, opts.facing || 0, 0, TAU);
        ctx.fill();
      }
      ctx.rotate(opts.facing || 0);
      ctx.drawImage(c, -s / 2 - m, -s / 2 - m, s + m * 2, s + m * 2);
      if (type === 'harvester' && opts.cargoRatio > 0) {
        ctx.fillStyle = '#e09020';
        ctx.fillRect(-s * 0.38, -s * 0.18, s * 0.44 * Math.min(1, opts.cargoRatio), s * 0.36);
      }
      ctx.restore();
      if (type === 'siegeTank') {
        ctx.save();
        if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
        ctx.translate(x, y);
        specialFlag(ctx, w, h, P.house, 0);
        ctx.restore();
      }
    },

    /**
     * Cached square icon as a new <img> (or canvas clone) for UI.
     * Returns a fresh DOM node each call so it can be appended safely.
     */
    getIconCanvas(kind, type, size, ownerColor) {
      const key = `${kind}:${type}:${size}:${ownerColor || ''}`;
      let dataUrl = iconCache.get(key);
      if (!dataUrl) {
        const c = document.createElement('canvas');
        const dpr = scale();
        c.width = Math.round(size * dpr);
        c.height = Math.round(size * dpr);
        const ictx = c.getContext('2d');
        ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ictx.fillStyle = '#1c1814';
        ictx.fillRect(0, 0, size, size);
        ictx.strokeStyle = '#3d3428';
        ictx.strokeRect(0.5, 0.5, size - 1, size - 1);
        const pad = size * 0.1;
        const col = ownerColor || '#4a90d9';
        const box = size - pad * 2;
        if (kind === 'building') {
          const def = D.config && D.config.buildings && D.config.buildings[type];
          const ar = def ? def.tileW / def.tileH : 1;
          const bw = ar >= 1 ? box : box * ar;
          const bh = ar >= 1 ? box / ar : box;
          D.Sprites.drawBuilding(ictx, type, (size - bw) / 2, (size - bh) / 2, bw, bh, {
            ownerColor: col,
            time: 0.8,
            powered: true,
          });
        } else {
          D.Sprites.drawUnit(ictx, type, pad, pad, box, box, {
            ownerColor: col,
            facing: -0.4,
            cargoRatio: type === 'harvester' ? 0.6 : 0,
          });
        }
        dataUrl = c.toDataURL('image/png');
        iconCache.set(key, dataUrl);
      }
      const img = document.createElement('img');
      img.src = dataUrl;
      img.width = size;
      img.height = size;
      img.alt = type;
      img.dataset.sprite = [kind, type, size, ownerColor || ''].join('|');
      img.draggable = false;
      return img;
    },

    clearCache() {
      iconCache.clear();
      spriteCache.clear();
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
