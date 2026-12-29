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
  };
})(typeof window !== 'undefined' ? window : globalThis);
