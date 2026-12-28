/* global Dune2 */
/**
 * Textured top-down terrain. Reuses the 3D view's ground textures and blends
 * terrain types with soft, irregular edges. Falls back to flat colors when
 * the textures are unavailable.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const FILES = {
    sand: 'dsand_diff.jpg',
    gravel: 'gravel_diff.jpg',
    rock: 'drock_diff.jpg',
    cliff: 'dcliff_diff.jpg',
    bed: 'rock_diff.jpg',
    armor: 'armor_diff.jpg',
    panel: 'panel_diff.jpg',
    cladding: 'cladding_diff.jpg',
    concrete: 'concrete_diff.jpg',
  };
  const MS = 4; // mask samples per tile
  const images = {};
  const tiles = {};
  const listeners = [];
  let ready = false;
  let started = false;

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }

  function hash(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function noise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function smooth(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  /** A tinted, contrast-adjusted copy of a texture at a given size. */
  function makeTile(src, size, o) {
    const c = canvas(size, size);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, size, size);
    const img = g.getImageData(0, 0, size, size);
    const d = img.data;
    const mean = [0, 0, 0];
    const n = size * size;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mean[k] += d[i * 4 + k] / n;
    const ml = mean[0] * 0.3 + mean[1] * 0.59 + mean[2] * 0.11;
    const tint = o.tint;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const l = d[p] * 0.3 + d[p + 1] * 0.59 + d[p + 2] * 0.11;
      const rel = 1 + (l / ml - 1) * o.contrast;
      for (let k = 0; k < 3; k++) {
        const chroma = (d[p + k] / mean[k] - l / ml) * (o.chroma || 0);
        d[p + k] = tint[k] * (rel + chroma);
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  /** Grayscale detail map centered on mid gray, for overlaying on sprites. */
  function makeDetail(src, size, contrast) {
    return makeTile(src, size, { tint: [128, 128, 128], contrast, chroma: 0.15 });
  }

  function build() {
    tiles.sand = makeTile(images.sand, 256, { tint: [204, 166, 110], contrast: 1.25, chroma: 0.3 });
    tiles.dune = makeTile(images.sand, 320, { tint: [186, 142, 88], contrast: 1.9, chroma: 0.3 });
    tiles.gravel = makeTile(images.gravel, 192, { tint: [128, 104, 80], contrast: 1.25, chroma: 0.6 });
    tiles.rock = makeTile(images.rock, 256, { tint: [112, 94, 76], contrast: 1.4, chroma: 0.5 });
    tiles.soil = makeTile(images.rock, 220, { tint: [92, 72, 56], contrast: 1.2, chroma: 0.4 });
    tiles.bed = makeTile(images.bed, 256, { tint: [146, 126, 104], contrast: 1.4, chroma: 0.3 });
    tiles.cliff = makeTile(images.cliff, 256, { tint: [74, 58, 46], contrast: 1.6, chroma: 0.4 });
    tiles.spice = makeTile(images.gravel, 180, { tint: [206, 98, 26], contrast: 1.5, chroma: 0.3 });
    tiles.spiceHeavy = makeTile(images.gravel, 160, { tint: [170, 62, 14], contrast: 1.3, chroma: 0.2 });
    tiles.concrete = makeTile(images.concrete, 128, { tint: [150, 140, 124], contrast: 1.8, chroma: 0.3 });
    tiles.dArmor = makeDetail(images.armor, 128, 1.6);
    tiles.dPanel = makeDetail(images.panel, 128, 1.5);
    tiles.dClad = makeDetail(images.cladding, 96, 1.5);
    tiles.dConcrete = makeDetail(images.concrete, 128, 1.8);
  }

  function load() {
    if (started || typeof Image === 'undefined' || typeof document === 'undefined') return;
    started = true;
    const names = Object.keys(FILES);
    let left = names.length;
    let failed = false;
    for (const n of names) {
      const im = new Image();
      im.onload = () => {
        images[n] = im;
        if (--left === 0 && !failed) {
          try {
            build();
            ready = true;
            for (const fn of listeners) fn();
          } catch (e) {
            ready = false;
          }
        }
      };
      im.onerror = () => {
        failed = true;
        left--;
      };
      im.src = 'assets/fp/' + FILES[n];
    }
  }

  function pattern(g, tile, ox, oy) {
    const p = g.createPattern(tile, 'repeat');
    if (p.setTransform && (ox || oy)) p.setTransform(new DOMMatrix([1, 0, 0, 1, ox || 0, oy || 0]));
    return p;
  }

  function blurField(src, w, h) {
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        let n = 0;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const xx = Math.max(0, Math.min(w - 1, x + i));
            const yy = Math.max(0, Math.min(h - 1, y + j));
            const k = i === 0 && j === 0 ? 4 : i === 0 || j === 0 ? 2 : 1;
            s += src[yy * w + xx] * k;
            n += k;
          }
        }
        out[y * w + x] = s / n;
      }
    }
    return out;
  }

  function sample(f, w, h, x, y) {
    const fx = Math.max(0, Math.min(w - 1.001, x - 0.5));
    const fy = Math.max(0, Math.min(h - 1.001, y - 0.5));
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const i = iy * w + ix;
    const a = f[i] + (f[i + 1] - f[i]) * tx;
    const b = f[i + w] + (f[i + w + 1] - f[i + w]) * tx;
    return a + (b - a) * ty;
  }

  function field(map, fn) {
    const f = new Float32Array(map.width * map.height);
    for (let i = 0; i < f.length; i++) f[i] = fn(map.tiles[i], i);
    return f;
  }

  /** Organic coverage mask for a per-tile field. */
  function maskCanvas(f, w, h, seed, lo, hi, gain) {
    const mw = w * MS;
    const mh = h * MS;
    const c = canvas(mw, mh);
    const g = c.getContext('2d');
    const img = g.createImageData(mw, mh);
    const d = img.data;
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const mx = (x + 0.5) / MS;
        const my = (y + 0.5) / MS;
        const v = sample(f, w, h, mx, my);
        if (v <= 0.001) continue;
        const n = noise(mx * 0.9 + seed, my * 0.9 + seed) * 0.65 + noise(mx * 2.7 + seed, my * 2.7) * 0.35;
        const edge = (n - 0.5) * 0.55 * (1 - Math.abs(Math.min(1, v) * 2 - 1));
        const a = gain ? Math.min(1, Math.max(0, v + edge * 0.6) * gain) : smooth(lo, hi, v + edge);
        const p = (y * mw + x) * 4;
        d[p] = d[p + 1] = d[p + 2] = 255;
        d[p + 3] = a * 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  let scratch = null;
  function layer(dst, tile, mask, ox, oy, alpha) {
    const W = dst.canvas.width;
    const H = dst.canvas.height;
    if (!scratch || scratch.width !== W || scratch.height !== H) scratch = canvas(W, H);
    const g = scratch.getContext('2d');
    g.globalCompositeOperation = 'copy';
    g.fillStyle = pattern(g, tile, ox, oy);
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'destination-in';
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(mask, 0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    dst.globalAlpha = alpha == null ? 1 : alpha;
    dst.drawImage(scratch, 0, 0);
    dst.globalAlpha = 1;
  }

  /** Soft relief shading so dunes, plateaus and cliffs read as raised. */
  function relief(map, rock, dune, cliff) {
    const w = map.width;
    const h = map.height;
    const mw = w * MS;
    const mh = h * MS;
    const hgt = new Float32Array(mw * mh);
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const mx = (x + 0.5) / MS;
        const my = (y + 0.5) / MS;
        const r = smooth(0.3, 0.7, sample(rock, w, h, mx, my));
        const dn = sample(dune, w, h, mx, my);
        const c = smooth(0.2, 0.8, sample(cliff, w, h, mx, my));
        const ridge = 1 - Math.abs(noise(mx * 0.11 + my * 0.05, my * 0.16) * 2 - 1);
        const sand = noise(mx * 0.09, my * 0.09) * 1.2 + ridge * ridge * (0.5 + dn * 1.6);
        const sw = noise(mx * 0.8 + 17, my * 0.8 + 5) * 0.7 + noise(mx * 1.4 + 3, my * 1.4 + 29) * 0.3;
        hgt[y * mw + x] = sand * (1 - r) + r * 1.6 + c * 6 + (smooth(0.25, 0.75, sw) - 0.5) * 0.18;
      }
    }
    const cv = canvas(mw, mh);
    const g = cv.getContext('2d');
    const img = g.createImageData(mw, mh);
    const d = img.data;
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const i = y * mw + x;
        const dx = hgt[y * mw + Math.min(mw - 1, x + 1)] - hgt[y * mw + Math.max(0, x - 1)];
        const dy = hgt[Math.min(mh - 1, y + 1) * mw + x] - hgt[Math.max(0, y - 1) * mw + x];
        const l = (dx + dy) * 0.8;
        const macro = (noise(x / MS * 0.05 + 9, y / MS * 0.05) - 0.5) * 0.18;
        const v = Math.max(-0.35, Math.min(0.25, l + macro));
        const p = i * 4;
        if (v < 0) {
          d[p] = 40;
          d[p + 1] = 24;
          d[p + 2] = 10;
          d[p + 3] = -v * 255;
        } else {
          d[p] = 255;
          d[p + 1] = 236;
          d[p + 2] = 200;
          d[p + 3] = v * 200;
        }
      }
    }
    g.putImageData(img, 0, 0);
    return cv;
  }

  let base = null;
  let baseMap = null;
  let baseSig = 0;
  let spiceDirty = false;
  let spiceAt = 0;
  let lastGame = null;

  function terrainSig(map) {
    const T = D.config.terrain;
    let s = 0;
    for (let i = 0; i < map.tiles.length; i++) {
      let t = map.tiles[i];
      if (t === T.SPICE || t === T.SPICE_HEAVY) t = T.SAND;
      s = (Math.imul(s, 31) + t) | 0;
    }
    return s;
  }

  function buildBase(map) {
    const T = D.config.terrain;
    const t = D.config.TILE_SIZE;
    const w = map.width;
    const h = map.height;
    const c = canvas(w * t, h * t);
    const g = c.getContext('2d');
    g.fillStyle = pattern(g, tiles.sand);
    g.fillRect(0, 0, c.width, c.height);

    const dune = blurField(field(map, (id) => (id === T.DUNE ? 1 : 0)), w, h);
    const rock = blurField(field(map, (id) => (id === T.ROCK || id === T.CLIFF ? 1 : 0)), w, h);
    const cliff = blurField(field(map, (id) => (id === T.CLIFF ? 1 : 0)), w, h);

    layer(g, tiles.dune, maskCanvas(dune, w, h, 3, 0.2, 0.7), 37, 91, 0.85);
    const rockMask = maskCanvas(rock, w, h, 11, 0.38, 0.6);
    layer(g, tiles.gravel, rockMask);
    // Patches of soil, bedrock and drifted sand within the gravel.
    const patches = (seed, f, lo, hi) => {
      const p = new Float32Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = noise(x * f + seed, y * f + seed * 0.7) * 0.7 + noise(x * f * 2.3 + seed, y * f * 2.3) * 0.3;
          p[y * w + x] = smooth(0.5, 0.9, rock[y * w + x]) * smooth(lo, hi, n);
        }
      }
      return maskCanvas(p, w, h, seed, 0.25, 0.65);
    };
    layer(g, tiles.rock, patches(40, 0.25, 0.45, 0.7), 0, 0, 0.7);
    layer(g, tiles.soil, patches(71, 0.3, 0.5, 0.68), 0, 0, 0.75);
    layer(g, tiles.bed, patches(93, 0.22, 0.56, 0.66), 0, 0, 0.8);
    layer(g, tiles.sand, patches(120, 0.3, 0.6, 0.75), 13, 29, 0.4);
    layer(g, tiles.cliff, maskCanvas(cliff, w, h, 23, 0.3, 0.6));

    g.imageSmoothingEnabled = true;
    g.drawImage(relief(map, rock, dune, cliff), 0, 0, c.width, c.height);
    return c;
  }

  function drawSpice(g, map) {
    const T = D.config.terrain;
    const w = map.width;
    const h = map.height;
    let any = false;
    const sp = field(map, (id, i) => {
      if (id !== T.SPICE && id !== T.SPICE_HEAVY) return 0;
      any = true;
      return Math.min(1, 0.35 + map.spiceAmount[i] / 600);
    });
    if (!any) return;
    const soft = blurField(sp, w, h);
    layer(g, tiles.spice, maskCanvas(soft, w, h, 31, 0, 0, 1.15), 0, 0, 0.8);
    const heavy = blurField(field(map, (id) => (id === T.SPICE_HEAVY ? 1 : 0)), w, h);
    layer(g, tiles.spiceHeavy, maskCanvas(heavy, w, h, 41, 0.25, 0.7), 0, 0, 0.75);
  }

  D.TopView = {
    load,
    get ready() {
      return ready;
    },
    onReady(fn) {
      listeners.push(fn);
    },
    tile(name) {
      return ready ? tiles[name] : null;
    },
    pattern,

    /** Paints the textured terrain into ctx. Returns false when textures are missing. */
    paintTerrain(ctx, game) {
      load();
      lastGame = game;
      if (!ready) return false;
      const map = game.map;
      const sig = terrainSig(map);
      if (baseMap !== map || baseSig !== sig || !base) {
        base = buildBase(map);
        baseMap = map;
        baseSig = sig;
      }
      ctx.drawImage(base, 0, 0);
      drawSpice(ctx, map);
      spiceDirty = false;
      spiceAt = performance.now();
      return true;
    },

    markSpice() {
      spiceDirty = true;
    },

    /** True when only spice changed since the last paint and a repaint can wait. */
    deferSpice(map) {
      if (!ready || baseMap !== map || performance.now() - spiceAt > 1000) return false;
      if (terrainSig(map) !== baseSig) return false;
      spiceDirty = true;
      return true;
    },

    /** Repaints changing spice at most once a second. */
    spiceDue() {
      return ready && spiceDirty && performance.now() - spiceAt > 1000;
    },
  };

  listeners.push(() => {
    if (lastGame && lastGame.map) lastGame.map.terrainDirty = true;
    if (D.Sprites && D.Sprites.clearCache) D.Sprites.clearCache();
    if (D.UI && D.UI.invalidateSelection) D.UI.invalidateSelection();
    for (const img of document.querySelectorAll('img[data-sprite]')) {
      const [kind, type, size, col] = img.dataset.sprite.split('|');
      img.src = D.Sprites.getIconCanvas(kind, type, +size, col || undefined).src;
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
