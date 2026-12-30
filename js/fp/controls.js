/* global Dune2 */
/** The player's control preferences for the 3D views, and the math of zoom and the chase camera. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const STORE = 'dune2.fpControls';
  const BASE = 0.0022; // radians per pixel at sensitivity 1
  const DEFAULTS = { sens: 1, invertY: false, follow: false, chase: false, hints: true };
  const SENS = [0.3, 3];
  const ZOOMS = [2, 3, 4.5];
  const CHASE = { near: 0.65, far: 2.2, pitch: [-1.1, 0.3] };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const SWING = 1; // how gradually the chase camera draws in ahead of a wall beside its boom
  const CLEAR = 3; // meters above a roof over which a wall lets the boom go
  const prefs = Object.assign({}, DEFAULTS);

  function clean(k, v) {
    if (k === 'sens') return isFinite(v) && v !== null ? clamp(+v, SENS[0], SENS[1]) : DEFAULTS.sens;
    return typeof v === 'boolean' ? v : DEFAULTS[k];
  }

  function load() {
    try {
      const saved = global.localStorage && JSON.parse(global.localStorage.getItem(STORE) || '{}');
      for (const k in DEFAULTS) if (saved && k in saved) prefs[k] = clean(k, saved[k]);
    } catch (e) { /* keep the defaults */ }
  }
  function save() {
    try { if (global.localStorage) global.localStorage.setItem(STORE, JSON.stringify(prefs)); } catch (e) { /* not kept */ }
  }
  load();

  D.FPControls = {
    SENS,
    ZOOMS,
    CHASE,
    prefs,

    set(k, v) {
      if (!(k in DEFAULTS)) return;
      prefs[k] = clean(k, v);
      save();
      return prefs[k];
    },
    reset() {
      Object.assign(prefs, DEFAULTS);
      save();
    },

    /** Vertical field of view in degrees that magnifies `fov` by `zoom`. */
    fov(fov, zoom) {
      if (zoom === 1) return fov;
      return (Math.atan(Math.tan((fov * Math.PI) / 360) / zoom) * 360) / Math.PI;
    },

    /** Radians turned per pixel. Zoomed in, the picture moves under the hand at the same pace. */
    sens(zoom) {
      return (BASE * prefs.sens) / (zoom || 1);
    },

    /** Pitch change for a mouse movement: up looks up unless inverted. */
    lift(dy) {
      return (prefs.invertY ? 1 : -1) * (dy || 0);
    },

    /**
     * Where the chase camera sits for a hull at (x, y, z). The pivot rides above the roof so
     * the crosshair clears the hull; looking up lowers the camera only so far.
     */
    chase(x, y, z, len, height, look, pitch, scale) {
      const d = D.FPFrame.dir(look);
      const dist = (len * 1.35 + 6) * scale;
      const pivot = y + height + 1.2 + dist * 0.08;
      const tilt = Math.max(-0.2, -pitch + 0.04);
      const run = Math.cos(tilt) * dist;
      return { x: x - d.x * run, y: pivot + Math.sin(tilt) * dist, z: z - d.z * run, px: x, py: pivot, pz: z, dist };
    },

    /**
     * Share of the boom of chase placement `c` to keep clear of `walls` ({ x0, z0, x1, z1, top }).
     * A wall just beside or below the boom draws it in partway, so that swinging or
     * driving past a corner moves the camera smoothly instead of in one jump.
     */
    room(c, walls) {
      const dx = c.x - c.px, dy = c.y - c.py, dz = c.z - c.pz, len = Math.hypot(dx, dz);
      if (len < 1e-6) return 1;
      const ux = dx / len, uz = dz / len, reach = len * 1.3;
      let room = 1.2;
      for (const b of walls) {
        const ox = Math.max(b.x0 - c.px, 0, c.px - b.x1), oz = Math.max(b.z0 - c.pz, 0, c.pz - b.z1);
        if (ox * ox + oz * oz > reach * reach) continue;
        const at = (x, z) => {
          const wx = x - c.px, wz = z - c.pz, t = Math.hypot(wx, wz) / len;
          if (t - 0.1 >= room) return;
          const off = Math.abs(Math.atan2(ux * wz - uz * wx, ux * wx + uz * wz));
          const over = Math.max(0, c.py + dy * t - b.top);
          const r = Math.max(0.15, t - 0.1) + (off * (0.5 + t)) / SWING + over / CLEAR;
          if (r < room) room = r;
        };
        // Points fixed on the outline, so the result changes smoothly as the boom swings.
        const nx = Math.ceil((b.x1 - b.x0) / 0.5), nz = Math.ceil((b.z1 - b.z0) / 0.5);
        for (let i = 0; i <= nx; i++) {
          const x = b.x0 + ((b.x1 - b.x0) * i) / nx;
          at(x, b.z0); at(x, b.z1);
        }
        for (let i = 1; i < nz; i++) {
          const z = b.z0 + ((b.z1 - b.z0) * i) / nz;
          at(b.x0, z); at(b.x1, z);
        }
        // Where the boom itself crosses the outline, and where it would come down on the roof.
        for (const x of [b.x0, b.x1]) {
          const k = Math.abs(ux) > 1e-9 ? (x - c.px) / ux : -1, z = c.pz + uz * k;
          if (k > 0 && z >= b.z0 && z <= b.z1) at(x, z);
        }
        for (const z of [b.z0, b.z1]) {
          const k = Math.abs(uz) > 1e-9 ? (z - c.pz) / uz : -1, x = c.px + ux * k;
          if (k > 0 && x >= b.x0 && x <= b.x1) at(x, z);
        }
        if (c.py > b.top) {
          for (let i = 1; i <= 10; i++) {
            const t = (i / 10) * 1.3, x = c.px + dx * t, z = c.pz + dz * t;
            at(clamp(x, b.x0, b.x1), clamp(z, b.z0, b.z1));
          }
        }
      }
      // Round off where the boom starts to give way.
      if (room >= 1.2) return 1;
      return room <= 0.8 ? room : room - ((room - 0.8) * (room - 0.8)) / 0.8;
    },

    /**
     * Decides which presses on the tactical map give orders. The press that picks a
     * vehicle opens the view and then reaches the same canvas again as the tactical
     * map, so only a press begun with the view already open counts. The rest of a
     * double click that opened the view is ignored too.
     */
    mapGate() {
      let begun = null, openedAt = -1e9;
      return {
        opened(now) { openedAt = now; begun = null; },
        /** Call before any other handler sees the press. */
        begin(e, open) { begun = open ? e : null; },
        allows(e, now) {
          if (!e || e !== begun) return false;
          begun = null;
          return !(e.detail > 1 && now - openedAt < 1500);
        },
      };
    },

    /** Draw in with `room`, which already glides, and let the boom back out gently. */
    pull(now, want, dt) {
      return want < now ? want : now + (want - now) * (1 - Math.exp(-dt * 3));
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
