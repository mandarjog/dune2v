/* global Dune2 */
/**
 * The commander's ornithopter: a riveted, weather-worn machine with an exposed
 * engine driving four wings of doped fabric over wooden ribs. Local -z is forward.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const cache = {};
  let seed = 99;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  // Fuselage stations: z, half width, half height, centre height.
  const HULL = [
    [-4.6, 0.12, 0.12, -0.15], [-4.3, 0.45, 0.42, -0.12], [-3.8, 0.72, 0.68, -0.05], [-3.0, 0.92, 0.88, 0.0], [-2.0, 1.05, 1.0, 0.05],
    [-0.8, 1.1, 1.05, 0.08], [0.6, 1.06, 1.0, 0.1], [1.8, 0.9, 0.88, 0.14], [3.2, 0.66, 0.68, 0.22], [4.8, 0.45, 0.5, 0.3],
    [6.4, 0.28, 0.36, 0.38], [7.8, 0.13, 0.22, 0.44], [8.4, 0.03, 0.08, 0.46],
  ];
  function section(z) {
    let i = 0;
    while (i < HULL.length - 2 && HULL[i + 1][0] < z) i++;
    const A = HULL[i], B = HULL[i + 1], P = HULL[Math.max(0, i - 1)], Q = HULL[Math.min(HULL.length - 1, i + 2)];
    const t = Math.max(0, Math.min(1, (z - A[0]) / (B[0] - A[0])));
    const cr = (k) => {
      const a = P[k], b = A[k], c = B[k], d = Q[k];
      return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    };
    return { w: Math.max(0.02, cr(1)), h: Math.max(0.02, cr(2)), y: cr(3) };
  }
  /** Point on the hull skin; angle 0 is the right side, PI/2 the top. */
  function skin(z, a, grow) {
    const s = section(z), c = Math.cos(a), n = Math.sin(a), g = grow || 0;
    const sq = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.8);
    return [sq(c) * (s.w + g), s.y + sq(n) * (s.h + g), z];
  }

  /** A smooth sheet over a grid of points f(u, v) -> [x, y, z], wound to face `hint(p)`. */
  function sheet(nu, nv, f, hint) {
    const pos = [], idx = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(...f(i / nu, j / nv));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
    // Settle the winding from the middle of the sheet.
    const at = (k) => new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
    const m = ((nv >> 1) * nu + (nu >> 1)) * 6;
    const A = at(idx[m]), N = at(idx[m + 1]).sub(A).cross(at(idx[m + 2]).sub(A));
    if (N.dot(new THREE.Vector3(...hint(A.toArray()))) < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  const outward = (p) => [p[0], p[1] - section(p[2]).y, 0];
  const panel = (z0, z1, a0, a1, grow, nu, nv) => sheet(nu || 16, nv || 10, (u, v) => skin(z0 + (z1 - z0) * v, a0 + (a1 - a0) * u, grow), outward);

  // ---------- painted surfaces ----------
  const PI = Math.PI, TAU = PI * 2;
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d'); };
  function texture(g, srgb) {
    const t = new THREE.CanvasTexture(g.canvas);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.flipY = false;
    return t;
  }
  const mix = (a, b, t) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
  /** Soft round blot. */
  function blot(g, x, y, r, rgb, a, sx) {
    g.save(); g.translate(x, y); g.scale(sx || 1, 1);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, r);
    gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(-r, -r, 2 * r, 2 * r);
    g.restore();
  }
  /** Streak fading out along x (or y when `down`). */
  function streak(g, x, y, len, w, rgb, a, down) {
    const gr = down ? g.createLinearGradient(0, y, 0, y + len) : g.createLinearGradient(x, 0, x + len, 0);
    gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    if (down) g.fillRect(x - w / 2, y, w, len); else g.fillRect(x, y - w / 2, len, w);
  }
  /** Fine mottling laid over a canvas from a small tile of noise. */
  let grainTile = null;
  function grain(g, w, h, a, size) {
    if (!grainTile) {
      grainTile = canvas(128, 128);
      const im = grainTile.createImageData(128, 128);
      for (let i = 0; i < im.data.length; i += 4) { const v = rnd() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
      grainTile.putImageData(im, 0, 0);
    }
    g.save(); g.globalAlpha = a; g.globalCompositeOperation = 'overlay'; g.imageSmoothingEnabled = true;
    const s = size || 256;
    for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) g.drawImage(grainTile.canvas, x, y, s, s);
    g.restore();
  }
  const data = (h, r, b, a) => `rgba(${h | 0},${r | 0},${b | 0},${a == null ? 1 : a})`;

  // ---------- fabric ----------
  /**
   * Doped linen over `ribs` bays. Returns the colour and a second map holding
   * relief (r), roughness (g) and how much light the cloth lets through (b).
   */
  function fabric(tone, mark, len, chord, ribs, spars) {
    const W = len > 4 ? 2048 : 512, H = len > 4 ? 512 : 512;
    const g = canvas(W, H), d = canvas(W, H);
    const px = W / len, py = H / chord, bw = W / ribs;
    g.fillStyle = tone; g.fillRect(0, 0, W, H);
    d.fillStyle = data(110, 150, 235); d.fillRect(0, 0, W, H);
    // Each bolt of cloth took the dope a little differently.
    for (let i = 0; i < ribs; i += 2) {
      const v = rnd() - 0.5;
      g.fillStyle = v < 0 ? `rgba(60,44,26,${-v * 0.16})` : `rgba(240,225,190,${v * 0.16})`;
      g.fillRect(i * bw, 0, bw * 2, H);
      d.fillStyle = data(110, 140 + v * 50, 250 - (v + 0.5) * 70); d.fillRect(i * bw, 0, bw * 2, H);
    }
    for (let i = 0; i < (len > 4 ? 220 : 50); i++) {
      const x = rnd() * W, y = rnd() * H, r = (0.1 + rnd() * 0.5) * py, dark = rnd() < 0.6;
      blot(g, x, y, r, dark ? '58,42,24' : '235,222,190', 0.05 + rnd() * 0.1, px / py);
      if (dark) blot(d, x, y, r, '110,190,120', 0.35, px / py);
    }
    grain(g, W, H, 0.16, 512); grain(g, W, H, 0.1, 160);
    // Repair patches of fresher linen, pinked at the edge.
    const patches = len > 4 ? 3 : 1;
    for (let i = 0; i < patches; i++) {
      const x = (0.15 + rnd() * 0.45) * W, y = (0.25 + rnd() * 0.45) * H, w = (0.25 + rnd() * 0.2) * px, h = (0.2 + rnd() * 0.2) * py;
      g.fillStyle = 'rgba(225,210,175,0.28)'; g.fillRect(x, y, w, h);
      g.strokeStyle = 'rgba(60,45,28,0.25)'; g.lineWidth = 2; g.setLineDash([5, 4]); g.strokeRect(x, y, w, h); g.setLineDash([]);
      d.fillStyle = data(118, 130, 130); d.fillRect(x, y, w, h);
    }
    // National marking near the tip, drawn to come out round on the wing.
    if (mark) for (const [c, solid] of [[g, false], [d, true]]) {
      c.save();
      c.translate(0.742 * W, 0.46 * H);
      c.scale(px / py, 1); c.scale(H / 256, H / 256);
      const col = (k, t) => (solid ? data(112, 135, t) : k);
      const disc = (r, k) => { c.fillStyle = k; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill(); };
      c.globalAlpha = solid ? 1 : 0.62;
      if (mark === 'ger') {
        const cross = (w, l, k) => { c.fillStyle = k; c.fillRect(-w, -l, 2 * w, 2 * l); c.fillRect(-l, -w, 2 * l, 2 * w); };
        cross(22, 86, col('#b9b09a', 170)); cross(13, 88, col('#1b1a18', 40));
      } else if (mark === 'uk') {
        disc(84, col('#2b3f66', 150)); disc(56, col('#b3ab95', 170)); disc(28, col('#84301f', 110));
      } else {
        disc(84, col('#2b3f66', 150));
        c.fillStyle = col('#b3ab95', 170); c.beginPath();
        for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, r = i % 2 ? 32 : 80; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
        c.fill(); disc(20, col('#84301f', 110));
      }
      c.restore();
    }
    // Spars buried in the wing show through the skin.
    for (const [v, t, end] of spars) {
      const y = v * H, h = t * py;
      const gr = g.createLinearGradient(0, y - h, 0, y + h);
      gr.addColorStop(0, 'rgba(50,36,22,0)'); gr.addColorStop(0.5, 'rgba(50,36,22,0.12)'); gr.addColorStop(1, 'rgba(50,36,22,0)');
      g.fillStyle = gr; g.fillRect(0, y - h, end * W, 2 * h);
      d.fillStyle = data(112, 150, 60, 0.6); d.fillRect(0, y - h * 0.4, end * W, h * 0.8);
    }
    // Ribs: the cloth dips between them and is taped over each one.
    const rw = Math.max(4, 0.035 * px);
    for (let i = 0; i <= ribs; i++) {
      const x = i * bw;
      if (i < ribs) {
        const gr = g.createLinearGradient(x, 0, x + bw, 0);
        gr.addColorStop(0, 'rgba(35,25,15,0.26)'); gr.addColorStop(0.25, 'rgba(35,25,15,0.04)'); gr.addColorStop(0.55, 'rgba(255,240,210,0.1)'); gr.addColorStop(0.8, 'rgba(35,25,15,0.04)'); gr.addColorStop(1, 'rgba(35,25,15,0.26)');
        g.fillStyle = gr; g.fillRect(x, 0, bw, H);
        // Wrinkles pulled from the rib ends.
        g.strokeStyle = 'rgba(50,36,22,0.12)'; g.lineWidth = 2;
        for (const s of [0, 1]) {
          const x0 = x + s * bw, dx = (s ? -1 : 1) * bw;
          g.beginPath(); g.moveTo(x0, H); g.lineTo(x0 + dx * 0.3, H * 0.8); g.moveTo(x0, H * 0.62); g.lineTo(x0 + dx * 0.22, H * 0.5); g.stroke();
        }
        // False rib stiffening the nose.
        g.fillStyle = 'rgba(45,32,20,0.2)'; g.fillRect(x + bw / 2 - rw / 2, 0, rw, H * 0.2);
        d.fillStyle = data(140, 150, 60); d.fillRect(x + bw / 2 - rw / 2, 0, rw, H * 0.2);
      }
      g.fillStyle = 'rgba(48,34,20,0.4)'; g.fillRect(x - rw / 2, 0, rw, H);
      g.fillStyle = 'rgba(230,215,180,0.22)'; g.fillRect(x - rw * 1.3, 0, rw * 0.8, H); g.fillRect(x + rw * 0.5, 0, rw * 0.8, H);
      g.fillStyle = 'rgba(40,30,20,0.3)';
      for (let y = 12; y < H; y += 22) g.fillRect(x - rw * 0.9, y, rw * 1.8, 3);
      d.fillStyle = data(130, 160, 140); d.fillRect(x - rw * 1.3, 0, rw * 2.6, H);
      d.fillStyle = data(170, 160, 30); d.fillRect(x - rw / 2, 0, rw, H);
    }
    // Oil blown back over the root.
    for (let i = 0; i < (len > 4 ? 70 : 30); i++) {
      const x = rnd() * rnd() * W * 0.45, y = rnd() * H * 0.4, l = H * (0.3 + rnd() * 0.7), w = (0.015 + rnd() * 0.07) * px;
      streak(g, x, y, l, w, '32,25,18', 0.06 + rnd() * 0.16, true);
      streak(d, x, y, l, w, '110,110,90', 0.5, true);
    }
    blot(g, 0, H * 0.5, H * 0.8, '35,27,18', 0.45, (px / py) * 0.9);
    blot(d, 0, H * 0.5, H * 0.8, '110,170,80', 0.6, (px / py) * 0.9);
    // Doubled cloth and grime at both edges.
    const e = g.createLinearGradient(0, 0, 0, H);
    e.addColorStop(0, 'rgba(40,30,20,0.5)'); e.addColorStop(0.16, 'rgba(40,30,20,0)'); e.addColorStop(0.88, 'rgba(40,30,20,0)'); e.addColorStop(1, 'rgba(40,30,20,0.4)');
    g.fillStyle = e; g.fillRect(0, 0, W, H);
    const th = d.createLinearGradient(0, 0, 0, H);
    th.addColorStop(0, 'rgba(110,160,60,0.6)'); th.addColorStop(0.35, 'rgba(110,160,60,0)'); th.addColorStop(1, 'rgba(110,160,60,0)');
    d.fillStyle = th; d.fillRect(0, 0, W, H);
    d.fillStyle = data(125, 160, 90); d.fillRect(0, 0, W, H * 0.07);
    d.fillStyle = data(130, 170, 110); d.fillRect(0, H * 0.965, W, H * 0.035);
    g.fillStyle = 'rgba(40,30,20,0.3)'; g.fillRect(0, H * 0.965, W, 3);
    return { map: texture(g, true), dat: texture(d, false) };
  }

  function cloth(T) {
    const m = new THREE.MeshStandardMaterial({ map: T.map, roughnessMap: T.dat, roughness: 1, side: THREE.DoubleSide, bumpMap: T.dat, bumpScale: 0.8 });
    // Sunlight and the glow of the sand come through the linen, stopped by ribs and spars.
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          float thru = texture2D(roughnessMap, vRoughnessMapUv).b;
          vec3 tint = diffuseColor.rgb * vec3(1.05, 0.78, 0.5);
          vec3 glow = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
            vec3 L = directionalLights[0].direction, S = directionalLights[0].color;
            float nl = dot(normal, L);
            float back = max(-nl, 0.0);
            float fore = pow(max(dot(-geometryViewDir, L), 0.0), 3.0);
            // Light scattered inside the doped skin reaches the eye from either face.
            float warm = 1.0 - smoothstep(0.6, 1.0, S.b / max(S.r, 0.001));
            glow += S * (back * 0.22 + fore * (0.06 + 0.12 * back) + mix(0.03, 0.09, warm) * (0.6 + 0.4 * abs(nl)));
          #endif
          glow += (irradiance + iblIrradiance) * 0.16 + vec3(0.05, 0.042, 0.032);
          reflectedLight.directDiffuse *= 0.76;
          reflectedLight.directSpecular *= 0.6;
          totalEmissiveRadiance += tint * glow * thru;
        }`);
    };
    m.customProgramCacheKey = () => 'craft-cloth';
    return m;
  }

  // ---------- fuselage skin ----------
  const Z0 = -4.6, Z1 = 8.4;
  /**
   * Detail laid over the armor shading of the whole hull, unrolled from the keel:
   * a colour wash around mid grey and a map of relief (r), recognition paint (g) and soot (b).
   */
  function hullSkin(N) {
    const W = 2048, H = 1024, g = canvas(W, H), d = canvas(W, H);
    const X = (z) => ((z - Z0) / (Z1 - Z0)) * W, Y = (a) => ((a + PI / 2) / TAU) * H;
    const both = (a) => [a, PI - a];
    const rect = (c, z0, z1, a0, a1, f) => { c.fillStyle = f; c.fillRect(X(z0), Y(a0), X(z1) - X(z0), Y(a1) - Y(a0)); };
    g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
    d.fillStyle = data(128, 0, 0); d.fillRect(0, 0, W, H);

    // Forward: separate plates, each a shade of its own, seamed and riveted.
    const seam = (x0, y0, x1, y1) => {
      for (const [c, f, w, o] of [[g, 'rgba(10,10,10,0.8)', 4, 0], [g, 'rgba(240,240,240,0.35)', 2.5, 4], [d, data(30, 0, 0), 5, 0]]) {
        c.strokeStyle = f; c.lineWidth = w; c.beginPath(); c.moveTo(x0 + o, y0 + o); c.lineTo(x1 + o, y1 + o); c.stroke();
      }
    };
    const rivets = (x0, y0, x1, y1) => {
      const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 16));
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n;
        g.fillStyle = 'rgba(20,16,12,0.4)'; g.fillRect(x - 1, y - 1, 4, 4);
        g.fillStyle = 'rgba(215,200,170,0.3)'; g.fillRect(x - 2, y - 2, 3, 3);
        d.fillStyle = data(200, 0, 0); d.fillRect(x - 2, y - 2, 4, 4);
      }
    };
    const chips = (x, y, r, n) => {
      for (let i = 0; i < n; i++) {
        const cx = x + (rnd() - 0.5) * 2 * r * (rnd()), cy = y + (rnd() - 0.5) * 2 * r * rnd(), s = 1.5 + rnd() * rnd() * 7;
        g.fillStyle = rnd() < 0.7 ? 'rgba(235,232,225,0.6)' : 'rgba(190,110,70,0.7)';
        g.beginPath(); g.ellipse(cx, cy, s * 1.4, s * 0.8, rnd() * 3, 0, 7); g.fill();
        d.fillStyle = data(122, 0, 0); d.fillRect(cx - s, cy - s * 0.6, s * 2, s * 1.2);
      }
    };
    const zs = [-4.6, -4.05, -3.2, -2.4, -1.6, -0.7, 0.2, 1.1, 2.0];
    const rows = 10;
    for (let i = 0; i < zs.length - 1; i++) {
      for (let j = 0; j < rows; j++) {
        const off = (i % 2) * 0.5, a0 = -PI / 2 + ((j + off) / rows) * TAU, a1 = Math.min(1.5 * PI, a0 + TAU / rows);
        const v = rnd() - 0.5;
        rect(g, zs[i], zs[i + 1], a0, a1, v < 0 ? `rgba(20,20,20,${-v * 0.4})` : `rgba(235,235,235,${v * 0.36})`);
        rect(d, zs[i], zs[i + 1], a0, a1, data(128, 0, 0));
        blot(d, (X(zs[i]) + X(zs[i + 1])) / 2, (Y(a0) + Y(a1)) / 2, 50, '150,0,0', 0.7, 1.3);
        if (rnd() < 0.5) blot(d, X(zs[i]) + rnd() * 100, Y(a0) + rnd() * 90, 14 + rnd() * 16, '100,0,0', 0.6);
        seam(X(zs[i]), Y(a0), X(zs[i + 1]), Y(a0));
        rivets(X(zs[i]) + 10, Y(a0) + 8, X(zs[i + 1]) - 10, Y(a0) + 8);
        rivets(X(zs[i + 1]) - 8, Y(a0) + 20, X(zs[i + 1]) - 8, Y(a1) - 10);
        if (rnd() < 0.6) chips(X(zs[i + 1]), Y(a0 + rnd() * 0.6), 30, 10);
        if (rnd() < 0.5) chips(X(zs[i]) + rnd() * 100, Y(a0), 30, 8);
      }
      seam(X(zs[i + 1]), 0, X(zs[i + 1]), H);
    }
    // Access hatches with quarter-turn fasteners, and louvres.
    const hatch = (z0, z1, a0, a1) => {
      const x = X(z0), y = Y(a0), w = X(z1) - x, h = Y(a1) - y;
      g.fillStyle = 'rgba(30,24,18,0.18)'; g.fillRect(x, y, w, h);
      d.fillStyle = data(150, 0, 0); d.fillRect(x, y, w, h);
      seam(x, y, x + w, y); seam(x + w, y, x + w, y + h); seam(x, y + h, x + w, y + h); seam(x, y, x, y + h);
      for (const [u, v] of [[0.1, 0.15], [0.9, 0.15], [0.1, 0.85], [0.9, 0.85], [0.5, 0.15], [0.5, 0.85]]) {
        g.fillStyle = 'rgba(240,240,240,0.7)'; g.beginPath(); g.arc(x + u * w, y + v * h, 4, 0, 7); g.fill();
        g.fillStyle = '#1a1612'; g.fillRect(x + u * w - 3, y + v * h - 1, 6, 2);
      }
      chips(x + w * 0.5, y + h, 40, 12);
    };
    const louvres = (z, n, a0, a1) => {
      for (let i = 0; i < n; i++) {
        const x = X(z + i * 0.13), y = Y(a0), h = Y(a1) - y;
        streak(g, x, y + h / 2, 120 + rnd() * 120, h * 0.8, '25,20,15', 0.18);
        g.fillStyle = 'rgba(12,10,8,0.9)'; g.fillRect(x, y, 8, h);
        g.fillStyle = 'rgba(210,195,165,0.35)'; g.fillRect(x - 4, y, 4, h);
        d.fillStyle = data(20, 0, 0); d.fillRect(x, y, 8, h);
        d.fillStyle = data(220, 0, 0); d.fillRect(x - 5, y, 5, h);
      }
    };
    for (const f of [(a) => a, (a) => PI - a]) {
      const span = (a0, a1) => [Math.min(f(a0), f(a1)), Math.max(f(a0), f(a1))];
      louvres(-0.55, 7, ...span(-0.25, 0.02));
      louvres(-2.3, 5, ...span(-0.05, 0.3));
      hatch(-3.1, -2.5, ...span(-0.3, 0.25));
      hatch(0.3, 1.0, ...span(-0.75, -0.35));
      hatch(-1.5, -0.8, ...span(-0.8, -0.4));
      // Scuffing where the crew climb aboard.
      chips(X(-2.6), Y(f(0.75)), 110, 70);
      chips(X(-4.1), Y(f(0.3)), 90, 50);
      chips(X(-4.1), Y(f(1.1)), 90, 40);
    }

    // Aft: fabric stretched over stringers and formers.
    const nS = 16;
    for (let j = 0; j < nS; j++) {
      const y = (j / nS) * H, h = H / nS, x = X(2);
      const gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, 'rgba(25,20,14,0.3)'); gr.addColorStop(0.5, 'rgba(230,215,180,0.1)'); gr.addColorStop(1, 'rgba(25,20,14,0.3)');
      g.fillStyle = gr; g.fillRect(x, y, W - x, h);
      const gd = d.createLinearGradient(0, y, 0, y + h);
      gd.addColorStop(0, data(180, 0, 0)); gd.addColorStop(0.5, data(105, 0, 0)); gd.addColorStop(1, data(180, 0, 0));
      d.fillStyle = gd; d.fillRect(x, y, W - x, h);
      g.fillStyle = 'rgba(225,210,175,0.2)'; g.fillRect(x, y - 3, W - x, 6);
    }
    for (let z = 2.65; z < 8.3; z += 0.62) {
      const gr = g.createLinearGradient(X(z) - 30, 0, X(z) + 30, 0);
      gr.addColorStop(0, 'rgba(25,20,14,0)'); gr.addColorStop(0.45, 'rgba(25,20,14,0.2)'); gr.addColorStop(0.55, 'rgba(230,215,180,0.14)'); gr.addColorStop(1, 'rgba(25,20,14,0)');
      g.fillStyle = gr; g.fillRect(X(z) - 30, 0, 60, H);
      d.fillStyle = data(170, 0, 0, 0.5); d.fillRect(X(z) - 4, 0, 8, H);
    }
    // Lacing along the belly.
    g.strokeStyle = 'rgba(200,185,150,0.4)'; g.lineWidth = 2; g.beginPath();
    for (let x = X(2), i = 0; x < W; x += 10, i++) g.lineTo(x, 14 + (i % 2) * 12);
    g.stroke();

    // Weathering over everything.
    for (let i = 0; i < 420; i++) blot(g, rnd() * W, rnd() * H, 15 + rnd() * 80, rnd() < 0.6 ? '30,28,26' : '225,225,225', 0.05 + rnd() * 0.1, 1.6);
    grain(g, W, H, 0.22, 700); grain(g, W, H, 0.14, 200);
    for (let i = 0; i < 160; i++) streak(g, rnd() * W, rnd() * H, 60 + rnd() * 260, 2 + rnd() * 8, rnd() < 0.7 ? '25,25,25' : '220,220,220', 0.06 + rnd() * 0.12);

    // Recognition band round the tail, brushed on over the cloth.
    const bands = N.id === 'ger' ? 'wkw' : N.id === 'uk' ? 'wrw' : 'rwb';
    rect(d, 4.75, 5.41, -PI / 2, 1.5 * PI, data(128, 255, 0));
    for (let j = 0; j < nS; j++) {
      const y = (j / nS) * H, h = H / nS, gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, 'rgba(25,20,14,0.3)'); gr.addColorStop(0.5, 'rgba(25,20,14,0)'); gr.addColorStop(1, 'rgba(25,20,14,0.3)');
      g.fillStyle = gr; g.fillRect(X(4.75), y, X(5.41) - X(4.75), h);
    }
    for (let i = 0; i < 40; i++) blot(g, X(4.75 + rnd() * 0.66), rnd() * H, 10 + rnd() * 30, '40,40,40', 0.2);
    grain(g, W, H, 0.08, 300);

    // Shade under the engine and around the wing drives.
    blot(g, X(0.2), Y(PI / 2), 110, '15,12,10', 0.75, 2.6);
    blot(g, X(-2.8), Y(PI / 2), 100, '15,12,10', 0.6, 1.8);
    for (const a of both(0.5)) for (const z of [-1.1, 1.25]) {
      blot(g, X(z), Y(a), 90, '15,12,10', 0.6, 1.3);
      for (let i = 0; i < 14; i++) streak(g, X(z) + rnd() * 40, Y(a) + (rnd() - 0.5) * 90, 100 + rnd() * 300, 3 + rnd() * 10, '20,16,12', 0.3);
    }
    // Soot streaming aft from each exhaust.
    d.save(); d.globalCompositeOperation = 'lighter';
    for (const a of both(0.95)) {
      const y = Y(a), down = a < PI / 2 ? -1 : 1;
      for (let i = 0; i < 26; i++) streak(d, X(-0.8 + rnd() * 2.4), y + (rnd() - 0.5) * 70, 150 + rnd() * 300, 6 + rnd() * 20, '0,0,255', 0.3);
      for (let i = 0; i < 24; i++) {
        const t = i / 23;
        blot(d, X(2.1 + t * 4.6), y + down * t * 30, 40 + t * 70, '0,0,255', 0.5 * (1 - t * 0.9), 2.4);
      }
      for (let i = 0; i < 70; i++) streak(d, X(2.0 + rnd() * 1.0), y + (rnd() - 0.5) * (rnd() + 0.3) * 130 + down * 15, 200 + rnd() * 550, 4 + rnd() * 20, '0,0,255', 0.12 + rnd() * 0.25);
    }
    d.restore();
    const wash = texture(g, false), dat = texture(d, false);
    wash.wrapT = dat.wrapT = THREE.RepeatWrapping;
    const C = { w: N.white, k: N.black, r: N.red, b: N.blue };
    const m = D.FPArmor.material(N.scheme), base = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      base(sh);
      Object.assign(sh.uniforms, { hWash: { value: wash }, hDat: { value: dat }, hBand: { value: [...bands].map((b) => C[b].c) } });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 huv; varying vec2 vH;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = huv;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vH; uniform sampler2D hWash; uniform sampler2D hDat; uniform vec3 hBand[3];')
        .replace('// Caked earth low down', `vec3 hd = texture2D(hDat, vH).rgb;
          vec3 hw = texture2D(hWash, vH).rgb * 2.0;
          col *= hw * hw * 1.08;
          float soot = clamp(hd.b, 0.0, 0.92);
          dusty *= (1.0 - soot) * (1.0 - hd.g);
          col = mix(col, vec3(0.012, 0.01, 0.009), soot);
          kR = mix(kR, 0.95, soot);
          // Caked earth low down`)
        .replace('kO *= vOcc;', `float bandI = (vP.z - 4.75) / 0.22;
          vec3 bandC = (bandI < 1.0 ? hBand[0] : bandI < 2.0 ? hBand[1] : hBand[2]) * (1.0 + det.r * 0.8) * mix(vec3(1.0), hw, 0.6);
          col = mix(col, mix(bandC, vec3(0.012, 0.01, 0.009), soot * 0.8), hd.g);
          kO *= vOcc;`)
        .replace('reflectedLight.indirectSpecular *= kO;', 'reflectedLight.indirectSpecular *= kO * 0.6;')
        .replace('normal = normalize(tbn * mapN);', `normal = normalize(tbn * mapN);
          {
            vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
            vec2 dh = vec2(dFdx(hd.r), dFdy(hd.r)) * 0.02;
            vec3 r1 = cross(py, normal), r2 = cross(normal, px);
            float dt = dot(px, r1);
            normal = normalize(abs(dt) * normal - sign(dt) * (dh.x * r1 + dh.y * r2));
          }`);
    };
    m.customProgramCacheKey = () => 'craft-hull';
    return m;
  }

  // ---------- shapes ----------
  function withUV(g, nu, nv, f) {
    const uv = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) uv.push(...f(i / nu, j / nv));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  }
  const mesh = (g, m, name) => { const o = new THREE.Mesh(g, m); o.name = name || ''; o.castShadow = o.receiveShadow = true; return o; };
  /** Smooth pipe through points, its radius r(t) or constant, closed at both ends. */
  function pipe(k, mat, pts, r, seg, n) {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    const R = typeof r === 'function' ? r : () => r;
    n = n || Math.max(6, pts.length * 4);
    const fr = c.computeFrenetFrames(n, false), P = c.getSpacedPoints(n);
    const g = sheet(seg || 8, n + 2, (u, v) => {
      const j = Math.round(v * (n + 2)), i = Math.max(0, Math.min(n, j - 1));
      const rad = j === 0 || j === n + 2 ? 0.0005 : R(i / n), a = u * TAU;
      return P[i].clone().addScaledVector(fr.normals[i], Math.cos(a) * rad).addScaledVector(fr.binormals[i], Math.sin(a) * rad).toArray();
    }, (p) => new THREE.Vector3(...p).sub(P[Math.round(((n + 2) >> 1)) - 1]).toArray());
    return k.add(mat, g);
  }
  /** Rounded body lofted along z through [z, halfWidth, halfHeight, y, x?]. */
  function body(k, mat, st, seg) {
    const c = new THREE.CatmullRomCurve3(st.map((s) => new THREE.Vector3(s[1], s[2], s[3])), false, 'catmullrom', 0.5);
    const c2 = new THREE.CatmullRomCurve3(st.map((s) => new THREE.Vector3(s[4] || 0, s[0], 0)), false, 'catmullrom', 0.5);
    const mid = c.getPoint(0.5), mid2 = c2.getPoint(0.5);
    const g = sheet(seg || 16, st.length * 3, (u, v) => {
      const p = c.getPoint(v), q = c2.getPoint(v), a = u * TAU;
      return [q.x + Math.cos(a) * Math.max(0.002, p.x), p.z + Math.sin(a) * Math.max(0.002, p.y), q.y];
    }, (p) => [p[0] - mid2.x, p[1] - mid.z, 0]);
    return k.add(mat, g);
  }
  /** Turned part along x; profile [[radius, out]] from the inside outward. */
  function turned(k, mat, prof, s, x, y, z, seg) {
    const g = new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(p[0], p[1])), seg || 20);
    g.rotateZ((-s * PI) / 2);
    return k.add(mat, g, x, y, z);
  }

  /** Wing planform at span fraction u: leading and trailing edge. */
  function plan(u, c) {
    const taper = 1 - 0.5 * u * u;
    const tip = u > 0.86 ? Math.sqrt(Math.max(0, 1 - ((u - 0.86) / 0.14) ** 2)) : 1;
    const mid = c * 0.1 + u * u * c * 0.6;
    const half = c * 0.5 * taper * Math.max(0.04, tip) * (u < 0.08 ? 0.7 + (u / 0.08) * 0.3 : 1);
    return [mid - half, mid + half];
  }

  // ---------- flex ----------
  // Full-weight deflection of each flex shape, in meters at the tip.
  const BEND = 2.0, WHIP = 1.0, TWIST = 0.5, BILLOW = 0.07;
  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  /** Rise of the wing at span fraction u under each shape. */
  const bendAt = (u) => BEND * u * u * (0.55 + 0.45 * u);
  const whipAt = (u) => WHIP * u * u * (3.2 * u - 2.2);
  /**
   * Give a wing's geometry the shapes it flexes through: an overall bend, a late curl of the
   * tip, twist about the spar, and (for cloth) the linen bellying between ribs.
   */
  function flex(g, s, len, chord, ribs) {
    const P = g.attributes.position, N = g.attributes.normal, n = P.count;
    const shapes = [
      (u) => bendAt(u),
      (u) => whipAt(u),
      (u, z) => ((TWIST * (z - plan(Math.min(u, 0.86), chord)[0])) / chord) * sm(0.05, 0.85, u),
    ];
    if (ribs) shapes.push((u, z) => {
      const [a, b] = plan(u, chord), v = Math.max(0, Math.min(1, (z - a) / Math.max(0.05, b - a)));
      const bay = Math.sin(((u * ribs + 1e-6) % 1) * PI);
      return BILLOW * bay * Math.sin(Math.min(1, v * 1.05) * PI) * sm(0.95, 0.85, u) * sm(0, 0.15, u);
    });
    g.morphTargetsRelative = true;
    g.morphAttributes.position = []; g.morphAttributes.normal = [];
    const e = 0.02;
    for (const F of shapes) {
      const dp = new Float32Array(n * 3), dn = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        const x = Math.max(0, P.getX(k) * s), z = P.getZ(k), u = Math.min(1, x / len);
        dp[k * 3 + 1] = F(u, z);
        const x0 = Math.max(0, x - e), x1 = Math.min(len, x + e);
        const gx = x1 > x0 ? (s * (F(x1 / len, z) - F(x0 / len, z))) / (x1 - x0) : 0;
        const gz = (F(u, z + e) - F(u, z - e)) / (2 * e);
        dn[k * 3] = -gx * N.getY(k); dn[k * 3 + 2] = -gz * N.getY(k);
      }
      g.morphAttributes.position.push(new THREE.BufferAttribute(dp, 3));
      g.morphAttributes.normal.push(new THREE.BufferAttribute(dn, 3));
    }
    g.computeBoundingSphere();
    g.boundingSphere.radius += BEND + WHIP;
    return g;
  }

  // ---------- wingbeat ----------
  const MAX_HZ = 2.4; // over twelve frames to a beat at 30 fps
  const FRAMES_PER_BEAT = 10;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (v, to, k, dt) => v + (to - v) * (1 - Math.exp(-k * dt));
  /** State of one craft's wingbeat. */
  const beatState = () => ({ phase: 0, t: 0, fresh: true, hz: 1.7, amp: 0.25, hang: 0, rush: 0, work: 0, glide: 0, turn: 0, rollIn: 0, brake: 0, gap: PI, frame: 1 / 60 });

  /** What the wings want to be doing for the flight as it stands. */
  function want(f, accel) {
    const speed = f.speed || 0;
    const climb = clamp((f.climb || 0) / 14, -1, 1);
    const hang = f.hover ? 1 : 1 - sm(6, 26, speed);
    const rush = f.hover ? 0 : sm(40, 90, speed);
    const push = f.hover ? 0 : clamp(accel / 12, -1, 1);
    const work = clamp(Math.max(0, climb) + Math.max(0, push) * 0.6 + (f.takeoff > 0 ? 0.5 : 0), 0, 1);
    const glide = clamp(-climb * 1.3 - rush * 0.6, 0, 1) * (f.hover ? 0.35 : 1);
    const turn = clamp(-(f.roll || 0) / 0.65, -1, 1);
    const hz = 1.65 + 0.5 * hang + 0.5 * work + 0.7 * rush - 0.45 * glide;
    const amp = (0.25 + 0.12 * hang + 0.15 * work * (1 - 0.6 * hang) + 0.01 * rush) * (1 - 0.72 * glide);
    return { hz: Math.min(MAX_HZ, hz), amp: Math.min(0.42, amp), hang, rush, work, glide, turn, brake: Math.max(0, -push), gap: PI - 1.5 * work * (1 - hang * 0.7) };
  }

  /** Carry the wingbeat forward by dt seconds, reading but never changing the flight f. */
  function beat(S, f, dt) {
    dt = clamp(dt || 0, 0, 0.1);
    let accel = 0, rollRate = 0;
    if (!S.fresh && dt > 0) {
      accel = clamp((f.speed - S.speed) / dt, -30, 30);
      rollRate = clamp((f.roll - S.roll) / dt, -4, 4);
      S.frame = ease(S.frame, dt, 2, dt);
    } else if (S.fresh && dt > 0) S.frame = dt;
    S.speed = f.speed; S.roll = f.roll;
    S.accel = S.fresh ? 0 : ease(S.accel, accel, 3, dt);
    const W = want(f, S.accel);
    for (const k in W) S[k] = S.fresh ? W[k] : ease(S[k], W[k], k === 'gap' ? 1.5 : k === 'turn' ? 6 : 2.5, dt);
    S.rollIn = ease(S.rollIn, clamp(-rollRate / 2, -1, 1), 8, dt);
    S.fresh = false;
    // However slow the frames come, a beat is never sampled too coarsely to follow.
    S.rate = Math.min(S.hz, MAX_HZ, 1 / (FRAMES_PER_BEAT * Math.max(S.frame, 1 / 240)));
    S.phase = (S.phase + dt * S.rate * TAU) % TAU;
    S.t = (S.t + dt) % (TAU * 10);
    return S;
  }

  /**
   * Pose of one wing. side is +1 on the right; aft marks the rear pair.
   * lift raises the wing, pitch raises its leading edge, sweep carries it forward;
   * bend, whip, twist and billow weigh the flex shapes, positive upward.
   */
  function pose(S, side, aft, o) {
    o = o || {};
    const p = S.phase + (aft ? S.gap : 0);
    // The downstroke is a little quicker than the recovery.
    const q = p + 0.16 * (1 - Math.cos(p));
    const out = -side * S.turn; // +1 on the outside of a turn
    const amp = S.amp * (aft ? 0.92 : 1) * (1 + 0.28 * out);
    const h = Math.cos(q);
    const drive = Math.min(1.3, amp / 0.3);
    const rest = (aft ? 0.0 : 0.14) + 0.08 * S.hang + 0.06 * S.glide + 0.05 * S.work - 0.03 * S.rush + 0.05 * out;
    const breathe = Math.sin(S.t * 1.3 + (aft ? 1 : 0)) * 0.012;
    o.lift = rest + amp * h + breathe;
    // Velocity of the stroke, and the same a little later for the parts that trail it.
    const vel = -Math.sin(q - 0.25), late = -Math.sin(q - 0.95);
    const load = 0.16 + 0.22 * Math.abs(S.turn) + 0.12 * S.glide + 0.1 * S.work;
    o.bend = load - 0.55 * drive * vel;
    o.whip = -0.45 * drive * late;
    const warp = -side * S.rollIn * 0.5 + out * 0.22;
    o.twist = (0.7 + 0.3 * S.hang) * drive * -vel + warp * 0.6;
    o.billow = 0.5 - 1.1 * drive * vel;
    o.pitch = 0.14 * drive * vel * (1 + 0.4 * S.hang) + 0.08 * S.brake - 0.06 * S.rush - 0.1 * warp;
    // Hanging, the wings row fore and aft as well; at speed they fold back.
    const row = (0.03 + 0.1 * S.hang) * drive * Math.sin(q);
    o.sweep = (aft ? -0.22 : 0.08) + (aft ? 0.12 : 0.1) * S.hang - (aft ? 0.2 : 0.3) * S.rush - 0.08 * S.glide + 0.1 * S.brake + 0.11 * out + row;
    return o;
  }

  function build(owner) {
    const A = D.FPArmor, N = D.FPWW1.livery(D.FPWW1.nationOf(owner));
    seed = 99;
    const root = new THREE.Group();
    const k = A.kit(N.mat, 3.2);
    const dusk = mix(N.base, '#6e604a', 0.5);
    const cowl = A.paint('paint', dusk, { wear: 0.25 });
    const leather = A.paint('cloth', '#4a3020');
    const cast = A.paint('steel', '#4a4743');

    // Nose cap and the hoops that bound the plated fore body.
    k.add(N.steel, panel(-4.6, -4.05, 0, TAU, 0.015, 32, 6));
    body(k, N.steel, [[-4.68, 0.005, 0.005, -0.155], [-4.66, 0.08, 0.08, -0.155], [-4.6, 0.14, 0.14, -0.15], [-4.5, 0.24, 0.23, -0.14]], 20);
    const hoop = (mat, z, r, g) => {
      const pts = [];
      for (let i = 0; i <= 32; i++) pts.push(skin(z, (i / 32) * TAU, g || 0.01));
      pipe(k, mat, pts, r, 6, 40);
    };
    hoop(N.strap, -4.05, 0.03, 0.015);
    hoop(N.strap, 2.0, 0.035, 0.005);

    // Canopy frame over the glazing.
    const C0 = -3.9, C1 = -1.7;
    const dome = (u, v, g) => {
      const z = C0 + (C1 - C0) * v, s = section(z), a = u * PI;
      const swell = Math.sin(Math.min(1, v * 1.15 + 0.08) * PI) * 0.55 + 0.02;
      const w = s.w * (0.78 - 0.2 * Math.abs(v - 0.5));
      return [Math.cos(a) * (w + (g || 0)), s.y + s.h * 0.62 + Math.sin(a) * (s.h * 0.38 + swell + (g || 0)), z];
    };
    const along = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
    for (const v of [0.03, 0.3, 0.58, 0.84]) pipe(k, N.trim, along(16, (u) => dome(u, v, 0.012)), 0.03, 6, 20);
    for (const u of [0.28, 0.5, 0.72]) pipe(k, N.trim, along(12, (v) => dome(u, v, 0.012)), 0.026, 6, 16);
    // Padded coaming where the glazing meets the hull.
    for (const s of [0, 1]) {
      const rim = along(14, (v) => {
        let u = 0;
        for (; u < 0.45; u += 0.005) {
          const p = dome(s ? 1 - u : u, v), q = section(p[2]);
          if ((Math.abs(p[0]) / q.w) ** 2.5 + (Math.abs(p[1] - q.y) / q.h) ** 2.5 < 1) break;
        }
        return dome(s ? 1 - u : u, v, 0.01);
      });
      pipe(k, leather, rim, 0.055, 8, 20);
    }
    // Fairing from the canopy back to the engine.
    const top = section(0).y + section(0).h;
    body(k, cowl, [[-2.3, 0.3, 0.2, 0.85], [-2.0, 0.44, 0.3, 0.9], [-1.6, 0.4, 0.27, 0.95], [-1.2, 0.36, 0.25, 1.0], [-0.95, 0.32, 0.22, 1.05], [-0.85, 0.01, 0.01, 1.05]], 20);

    // Engine on the spine: crankcase, two banks of finned cylinders, exhausts.
    body(k, cast, [[-1.15, 0.01, 0.01, top], [-1.1, 0.26, 0.2, top + 0.02], [-0.95, 0.36, 0.27, top + 0.04], [1.3, 0.36, 0.27, top + 0.04], [1.5, 0.28, 0.2, top], [1.6, 0.01, 0.01, top - 0.05]], 18);
    body(k, N.trim, [[-0.95, 0.01, 0.01, top + 0.26], [-0.85, 0.2, 0.09, top + 0.27], [1.2, 0.2, 0.09, top + 0.27], [1.35, 0.01, 0.01, top + 0.25]], 14);
    body(k, cowl, [[1.3, 0.3, 0.2, top - 0.08], [1.55, 0.34, 0.22, top - 0.1], [2.0, 0.27, 0.16, top - 0.16], [2.5, 0.14, 0.09, top - 0.24], [2.8, 0.01, 0.01, top - 0.32]], 16);
    for (let i = 0; i < 4; i++) pipe(k, N.strap, along(8, (u) => [Math.cos(u * PI) * 0.21, top + 0.27 + Math.sin(u * PI) * 0.1, -0.6 + i * 0.55]), 0.025, 6, 10);
    k.cyl(N.brass, 0.07, 0.08, 0.08, 0, top + 0.38, 0.05, 0, 0, 0, 12);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const z = -0.85 + i * 0.4, tilt = -s * 0.7;
        k.cyl(N.gun, 0.12, 0.13, 0.5, s * 0.5, top + 0.12, z, 0, 0, tilt, 12);
        for (let f = 0; f < 4; f++) k.cyl(N.steel, 0.165, 0.165, 0.025, s * (0.4 + f * 0.065), top + f * 0.078, z, 0, 0, tilt, 12);
        k.ball(cast, 0.13, s * 0.66, top + 0.31, z, 1, 0.9, 1);
        pipe(k, N.rust, [[s * 0.7, top + 0.3, z + 0.05], [s * 0.88, top + 0.2, z + 0.1], [s * 0.95, top - 0.05, z + 0.18], [s * 0.95, top - 0.22, z + 0.3]], 0.045, 6, 8);
        pipe(k, N.brass, [[s * 0.15, top + 0.34, z], [s * 0.4, top + 0.4, z], [s * 0.6, top + 0.38, z]], 0.025, 5, 6);
      }
      pipe(k, N.rust, [[s * 0.95, top - 0.22, -0.75], [s * 0.95, top - 0.22, 0.4], [s * 0.95, top - 0.22, 1.5], [s * 0.97, top - 0.17, 2.1], [s * 0.98, top - 0.1, 2.5]], (t) => (t < 0.05 ? 0.04 + t : 0.085 + 0.02 * Math.max(0, t - 0.7) * 3), 10, 20);
      k.tube(N.hole, 0.08, 0.02, s * 0.98, top - 0.1, 2.505, 10);
      for (const z of [-0.3, 0.9]) k.tube(N.steel, 0.1, 0.06, s * 0.95, top - 0.22, z, 10);

      // Drive housings faired into the hull, and push rods for each wing.
      for (const z of [-1.1, 1.25]) {
        body(k, cowl, [[z - 0.75, 0.01, 0.01, 0.5, s * 0.85], [z - 0.45, 0.2, 0.22, 0.53, s * 0.95], [z - 0.1, 0.3, 0.34, 0.55, s * 1.0], [z + 0.25, 0.28, 0.32, 0.55, s * 1.0], [z + 0.7, 0.14, 0.18, 0.5, s * 0.92], [z + 1.0, 0.01, 0.01, 0.45, s * 0.8]], 16);
        turned(k, N.trim, [[0.36, -0.2], [0.34, 0.0], [0.3, 0.08], [0.24, 0.12], [0.0, 0.13]], s, s * 1.2, 0.55, z);
        turned(k, N.gun, [[0.22, 0.1], [0.21, 0.22], [0.17, 0.27], [0.0, 0.28]], s, s * 1.2, 0.55, z);
        turned(k, N.brass, [[0.1, 0.26], [0.09, 0.32], [0.05, 0.35], [0.0, 0.355]], s, s * 1.2, 0.55, z, 12);
        for (let b = 0; b < 8; b++) k.ball(N.steel, 0.025, s * 1.3, 0.55 + Math.sin((b / 8) * TAU) * 0.28, z + Math.cos((b / 8) * TAU) * 0.28);
        k.rod(N.steel, 0.04, [s * 1.38, 0.4, z], [s * 0.85, -0.45, z + 0.25], 8);
        k.rod(N.gun, 0.075, [s * 1.16, 0.05, z + 0.1], [s * 0.85, -0.45, z + 0.25], 10);
        k.ball(N.gun, 0.08, s * 1.16, 0.05, z + 0.1);
        k.ball(N.trim, 0.13, s * 0.92, -0.42, z + 0.24, 0.8, 1, 1.4);
        k.ball(N.steel, 0.07, s * 1.38, 0.4, z);
      }
      // Fuel lead following the skin.
      const side = s > 0 ? -0.55 : PI + 0.55;
      pipe(k, N.brass, along(8, (t) => skin(-1.5 + t * 3.1, side, t === 0 || t === 1 ? -0.05 : 0.04)), 0.028, 6, 16);

      // Landing skids with upturned toes.
      k.rod(N.gun, 0.055, [s * 0.6, -0.7, -2.2], [s * 1.15, -1.75, -1.9], 8, 0.045);
      k.rod(N.gun, 0.055, [s * 0.6, -0.65, 0.8], [s * 1.15, -1.75, 0.6], 8, 0.045);
      k.rod(N.steel, 0.025, [s * 0.5, -0.8, -0.6], [s * 1.15, -1.75, -1.9], 6);
      for (const z of [-1.9, 0.6]) k.tube(N.gun, 0.085, 0.22, s * 1.15, -1.78, z, 10);
      pipe(k, N.wood2, [[s * 1.15, -1.5, -2.6], [s * 1.15, -1.7, -2.35], [s * 1.15, -1.78, -1.9], [s * 1.15, -1.78, -0.6], [s * 1.15, -1.78, 0.6], [s * 1.15, -1.72, 1.2]], (t) => 0.04 + 0.03 * Math.min(1, Math.min(t, 1 - t) * 8), 8, 24);
    }

    // Tail: a swept vee of fabric surfaces with bracing.
    const FLESH = { usa: '#a08c68', ger: '#857c6a', uk: '#9c8866' };
    const tone = FLESH[N.id] || FLESH.usa;
    const TR = 7;
    const tailMat = cloth(fabric(mix(tone, '#6f6248', 0.7), null, 2.05, 1.8, TR, [[0.72, 0.06, 1]]));
    const curve = (pts, x) => {
      let i = 0;
      while (i < pts.length - 2 && pts[i + 1][0] < x) i++;
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    };
    const lead = [[0, 6.3], [1.0, 6.85], [1.8, 7.45], [2.05, 7.85]], trail = [[0, 8.1], [1.2, 8.3], [1.95, 8.2], [2.05, 8.0]];
    const later = [];
    for (const s of [-1, 1]) {
      const t = A.kit(N.mat, 3.2);
      const P = (u, v) => {
        const x = u * 2.05, a = curve(lead, x), b = curve(trail, x);
        const bay = Math.sin(((u * TR) % 1) * PI);
        return [x * s, 0.03 + Math.sin(v * PI) * (0.05 - 0.025 * bay), a + (b - a - 0.06 * bay * v) * v];
      };
      const nu = TR * 6, nv = 8;
      const g = withUV(sheet(nu, nv, P, () => [0, 1, 0]), nu, nv, (u, v) => [u, v]);
      pipe(t, N.wood2, along(10, (u) => P(u, 0.02)), (q) => 0.055 - 0.025 * q, 8, 16);
      pipe(t, N.wood2, [P(1, 0.02), P(1, 0.5), P(1, 1)], 0.03, 6, 4);
      const M = new THREE.Matrix4().makeRotationZ(s * 0.3).setPosition(0, 0.45, 0);
      const m = t.build('tail');
      m.geometry.applyMatrix4(M); g.applyMatrix4(M);
      root.add(m);
      later.push(mesh(g, tailMat, 'tailcloth'));
      k.rod(N.gun, 0.035, [s * 0.1, 0.2, 6.9], [s * 1.15, 0.82, 7.5], 6);
    }

    const hull = k.build('hull');
    root.add(hull);
    const sk = A.kit(hullSkin(N), 3.2), huv = [];
    const hide = A.paint('cloth', dusk, { scale: 1.5 }), plate = A.paint('paint', dusk, { wear: 0.1, scale: 2.2 }), belly = N.trimPlate;
    for (const [mat, z0, z1, a0, a1, nu, nv] of [[plate, Z0, 2, 0, PI, 20, 32], [belly, Z0, 2, -PI / 2, 0, 10, 32], [belly, Z0, 2, PI, 1.5 * PI, 10, 32], [hide, 2, Z1, -PI / 2, 1.5 * PI, 40, 32]]) {
      const Zf = (v) => z0 + (z1 - z0) * v, Af = (u) => a0 + (a1 - a0) * u;
      const g = withUV(sheet(nu, nv, (u, v) => skin(Zf(v), Af(u)), outward), nu, nv, (u, v) => [(Zf(v) - Z0) / (Z1 - Z0), (Af(u) + PI / 2) / TAU]);
      sk.add(mat, g);
      for (const q of sk.list[sk.list.length - 1].g.attributes.uv.array) huv.push(q);
    }
    const skinMesh = sk.build('skin');
    skinMesh.geometry.setAttribute('huv', new THREE.Float32BufferAttribute(huv, 2));
    root.add(skinMesh);
    A.bakeOcclusion(root);
    for (const o of later) root.add(o);
    const glass = new THREE.Mesh(sheet(24, 16, (u, v) => dome(u, v), (p) => [p[0], 1, 0]), new THREE.MeshStandardMaterial({ color: 0x1c2326, roughness: 0.12, metalness: 0.6 }));
    glass.castShadow = true;
    root.add(glass);

    // Wings, each one continuous surface that bends and twists along its span.
    const RIBS = 20;
    for (let i = 0; i < 2; i++) {
      const len = i ? 7.2 : 8.2, chord = i ? 1.75 : 1.95, cut = 0.45;
      const mat = cloth(fabric(tone, N.id, len, 1.9, RIBS, [[0.22, 0.06, 0.97], [0.62, 0.045, 0.85]]));
      for (const s of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.name = 'wing';
        pivot.position.set(s * 1.4, 0.62 + (i ? 0.12 : 0), -1.1 + i * 2.35);
        pivot.rotation.order = 'YZX';
        pivot.userData = { side: s, phase: i * PI, swing: 0.24, rest: i ? 0.0 : 0.14, sweep: i ? -0.22 : 0.08 };
        // The old hinge stays as a marker riding the bent wing.
        const tip = new THREE.Group();
        tip.name = 'tip';
        tip.position.set(s * len * cut, 0, 0);
        pivot.add(tip);
        const P = (u, v) => {
          const [a, b] = plan(u, chord);
          // Cloth sags between the ribs and its trailing edge is scalloped.
          const f = (u * RIBS + 1e-6) % 1, bay = Math.sin(f * PI), edge = Math.pow(bay, 0.7);
          const fade = Math.min(1, Math.max(0, (0.95 - u) / 0.1));
          const sc = edge * 0.1 * (1 - u * 0.4) * fade;
          const camber = Math.sin(Math.pow(v, 0.75) * PI) * 0.13 * (1 - u * 0.6);
          const sag = bay * 0.035 * Math.sin(Math.min(1, v * 1.1) * PI * 0.85) * fade;
          return [u * len * s, camber - sag, a + (b - a - sc * v * v) * v];
        };
        const nU = RIBS * 5, nV = 8;
        const g = withUV(sheet(nU, nV, P, () => [0, 1, 0]), nU, nV, (u, v) => [u, v]);
        const cl = mesh(flex(g, s, len, chord, RIBS), mat, 'cloth');
        cl.updateMorphTargets();
        pivot.add(cl);
        const sp = A.kit(N.mat, 3.2);
        const end = 0.985;
        pipe(sp, N.wood2, along(28, (q) => P(end * q, 0.04)), (q) => 0.07 * (1 - end * q * 0.72), 8, 56);
        // Streamlined root fitting clamped round the spar.
        const z0 = P(0.02, 0.04)[2], z1 = P(0.02, 0.7)[2];
        body(sp, cast, [[z0 - 0.1, 0.01, 0.01, 0.02, s * 0.05], [z0 - 0.02, 0.16, 0.08, 0.03, s * 0.05], [z0 + 0.3, 0.18, 0.1, 0.06, s * 0.06], [z1 - 0.2, 0.12, 0.07, 0.06, s * 0.04], [z1 + 0.1, 0.01, 0.01, 0.03, s * 0.02]], 14);
        sp.rod(cast, 0.05, P(0, 0.62), P(0.08, 0.62), 8, 0.02);
        const r0 = P(0, 0.04), r1 = P(0.1, 0.04);
        sp.rod(N.gun, 0.1, r0, r1, 10, 0.075);
        sp.rod(N.steel, 0.085, P(0.095, 0.04), P(0.11, 0.04), 10);
        sp.rod(N.steel, 0.035, [0, -0.15, 0], [s * 2.2, P(2.2 / len, 0.25)[1] - 0.01, P(2.2 / len, 0.25)[2]], 6);
        sp.ball(N.gun, 0.08, 0, -0.12, 0);
        const spar = sp.build('spar');
        flex(spar.geometry, s, len, chord, 0);
        spar.updateMorphTargets();
        pivot.add(spar);
        root.add(pivot);
      }
    }
    root.userData = { eye: [0, 0.9, -2.8], radius: 4, height: 3, len: 12, beat: 0.62 };
    return root;
  }

  D.FPCraft = {
    get(three, owner) {
      THREE = three;
      return cache[owner] || (cache[owner] = build(owner));
    },
    make(three, owner) {
      const o = D.FPCraft.get(three, owner).clone(true);
      const wings = [];
      for (const w of o.children) if (w.name === 'wing') {
        w.userData = Object.assign({}, w.userData, { tip: w.getObjectByName('tip') });
        w.rotation.y = w.userData.side * w.userData.sweep;
        wings.push({ w, parts: w.children.filter((c) => c.morphTargetInfluences) });
      }
      const S = (o.flap = beatState()), P = {};
      /** Move the wings to suit the flight f. */
      o.animate = (f, dt) => {
        beat(S, f, dt);
        for (const { w, parts } of wings) {
          const { side, phase, tip } = w.userData;
          pose(S, side, phase !== 0, P);
          w.rotation.set(P.pitch, side * P.sweep, side * P.lift);
          for (const m of parts) {
            const k = m.morphTargetInfluences;
            k[0] = P.bend; k[1] = P.whip; k[2] = P.twist;
            if (k.length > 3) k[3] = P.billow;
          }
          const rise = (u) => P.bend * bendAt(u) + P.whip * whipAt(u), len = Math.abs(tip.position.x) / 0.45;
          tip.position.y = rise(0.45);
          tip.rotation.z = side * Math.atan((rise(1) - rise(0.45)) / (len * 0.55));
        }
      };
      return o;
    },
    // The wingbeat on its own, free of any geometry.
    beatState, beat, pose, MAX_HZ,
  };
})(typeof window !== 'undefined' ? window : globalThis);
