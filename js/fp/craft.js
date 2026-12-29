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

  // ---------- fabric ----------
  function fabric(tone, mark, len) {
    const cv = document.createElement('canvas');
    cv.width = 1024; cv.height = 256;
    const g = cv.getContext('2d');
    g.fillStyle = tone;
    g.fillRect(0, 0, 1024, 256);
    // Weathering.
    for (let i = 0; i < 260; i++) {
      const x = rnd() * 1024, y = rnd() * 256, r = 10 + rnd() * 70;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const c = rnd() < 0.6 ? '50,38,24' : '230,215,180';
      gr.addColorStop(0, `rgba(${c},${0.05 + rnd() * 0.08})`);
      gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // National marking near the tip, drawn to come out round on the wing.
    g.save();
    g.translate(760, 118);
    g.scale((1024 / len) / (256 / 1.9), 1);
    const disc = (r, c) => { g.fillStyle = c; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); };
    g.globalAlpha = 0.55;
    if (mark === 'ger') {
      const cross = (w, l, c) => { g.fillStyle = c; g.fillRect(-w, -l, 2 * w, 2 * l); g.fillRect(-l, -w, 2 * l, 2 * w); };
      cross(22, 86, '#b9b09a'); cross(13, 88, '#1b1a18');
    } else {
      disc(84, '#2b3f66'); disc(56, '#b3ab95'); disc(28, '#84301f');
      if (mark !== 'uk') {
        disc(84, '#2b3f66');
        g.fillStyle = '#b3ab95'; g.beginPath();
        for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 32 : 80; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
        g.fill(); disc(20, '#84301f');
      }
    }
    g.restore();
    // Ribs with the cloth sagging between them.
    const ribs = Math.round(len / 0.42);
    for (let i = 0; i < ribs; i++) {
      const x = (i / ribs) * 1024, w = 1024 / ribs;
      const gr = g.createLinearGradient(x, 0, x + w, 0);
      gr.addColorStop(0, 'rgba(30,22,14,0.18)'); gr.addColorStop(0.4, 'rgba(255,240,210,0.07)'); gr.addColorStop(1, 'rgba(30,22,14,0.18)');
      g.fillStyle = gr; g.fillRect(x, 0, w, 256);
      g.fillStyle = 'rgba(45,34,24,0.3)'; g.fillRect(x, 0, 2, 256);
    }
    // Oil streaks trailing back from the root and grime along the leading edge.
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(35,28,20,${0.04 + rnd() * 0.1})`;
      g.fillRect(rnd() * rnd() * 500, 0, 3 + rnd() * 10, 100 + rnd() * 156);
    }
    const e = g.createLinearGradient(0, 0, 0, 256);
    e.addColorStop(0, 'rgba(40,30,20,0.45)'); e.addColorStop(0.15, 'rgba(40,30,20,0)'); e.addColorStop(0.9, 'rgba(40,30,20,0)'); e.addColorStop(1, 'rgba(40,30,20,0.35)');
    g.fillStyle = e; g.fillRect(0, 0, 1024, 256);
    // Seams and a couple of repair patches.
    g.fillStyle = 'rgba(235,220,190,0.16)';
    for (let i = 0; i < 3; i++) g.fillRect(150 + rnd() * 450, 60 + rnd() * 120, 30 + rnd() * 30, 30 + rnd() * 30);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.flipY = false;
    return t;
  }

  function cloth(tex) {
    const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide, bumpMap: tex, bumpScale: 0.4 });
    // A little sunlight comes through the linen.
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(0.16, 0.13, 0.1);');
    };
    m.customProgramCacheKey = () => 'craft-cloth';
    return m;
  }

  /** Wing planform at span fraction u: leading and trailing edge. */
  function plan(u, c) {
    const taper = 1 - 0.5 * u * u;
    const tip = u > 0.86 ? Math.sqrt(Math.max(0, 1 - ((u - 0.86) / 0.14) ** 2)) : 1;
    const mid = c * 0.1 + u * u * c * 0.6;
    const half = c * 0.5 * taper * Math.max(0.04, tip) * (u < 0.08 ? 0.7 + (u / 0.08) * 0.3 : 1);
    return [mid - half, mid + half];
  }

  function build(owner) {
    const A = D.FPArmor, N = D.FPWW1.livery(D.FPWW1.nationOf(owner));
    seed = 99;
    const root = new THREE.Group();
    const k = A.kit(N.mat, 3.2);
    const PI = Math.PI;
    const dusk = '#' + new THREE.Color(N.base).lerp(new THREE.Color('#6e604a'), 0.5).getHexString();
    const hide = A.paint('cloth', dusk, { scale: 1.5 });
    const cowl = A.paint('plate', dusk, { camo: 0, scale: 2.2 });

    // Plated fore body, fabric-covered tail.
    k.add(cowl, panel(-4.6, 2.0, 0, PI, 0, 16, 26));
    k.add(N.trimPlate, panel(-4.6, 2.0, PI, 2 * PI, 0, 12, 20));
    k.add(hide, panel(2.0, 8.4, -PI / 2, 1.5 * PI, 0, 20, 24));
    k.add(N.steel, panel(-4.6, -4.05, 0, 2 * PI, 0.015, 20, 4));
    // Frame hoops and stringers.
    for (const z of [-3.2, -1.6, 0.2, 2.0]) k.add(N.strap, panel(z - 0.04, z + 0.04, 0, 2 * PI, 0.018, 24, 1));
    for (const z of [3.3, 4.5, 5.6, 6.7]) k.add(N.trim, panel(z - 0.03, z + 0.03, 0, 2 * PI, 0.012, 20, 1));
    for (const a of [0.12, 0.5, 0.88, 1.3, 1.7]) k.add(N.trim, panel(2.0, 8.2, a * PI - 0.03, a * PI + 0.03, 0.012, 1, 16));
    // Recognition band round the tail.
    const bands = N.id === 'ger' ? [N.white, N.black, N.white] : N.id === 'uk' ? [N.white, N.red, N.white] : [N.red, N.white, N.blue];
    bands.forEach((b, i) => k.add(b, panel(4.75 + i * 0.22, 4.97 + i * 0.22, 0, 2 * PI, 0.02, 20, 1)));

    // Canopy frame over the glazing.
    const C0 = -3.9, C1 = -1.7;
    const dome = (u, v, g) => {
      const z = C0 + (C1 - C0) * v, s = section(z), a = u * PI;
      const swell = Math.sin(Math.min(1, v * 1.15 + 0.08) * PI) * 0.55 + 0.02;
      const w = s.w * (0.78 - 0.2 * Math.abs(v - 0.5));
      return [Math.cos(a) * (w + (g || 0)), s.y + s.h * 0.62 + Math.sin(a) * (s.h * 0.38 + swell + (g || 0)), z];
    };
    for (const v of [0.02, 0.3, 0.58, 0.84]) for (let i = 0; i < 8; i++) k.rod(N.trim, 0.035, dome(i / 8, v, 0.01), dome((i + 1) / 8, v, 0.01), 5);
    for (const u of [0.02, 0.28, 0.5, 0.72, 0.98]) for (let i = 0; i < 8; i++) k.rod(N.trim, 0.035, dome(u, i / 8, 0.01), dome(u, (i + 1) / 8, 0.01), 5);

    // Engine on the spine: crankcase, two banks of finned cylinders, exhausts.
    const top = section(0).y + section(0).h;
    k.box(N.gun, 0.7, 0.4, 2.5, 0, top + 0.05, 0.2, 0, 0, 0, 0.06);
    k.box(N.trim, 0.5, 0.12, 2.2, 0, top + 0.28, 0.2, 0, 0, 0, 0.03);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const z = -0.85 + i * 0.4, tilt = -s * 0.7;
        k.cyl(N.gun, 0.12, 0.13, 0.5, s * 0.5, top + 0.12, z, 0, 0, tilt, 10);
        for (let f = 0; f < 3; f++) k.cyl(N.steel, 0.16, 0.16, 0.03, s * (0.42 + f * 0.08), top + 0.02 + f * 0.1, z, 0, 0, tilt, 10);
      }
      k.tube(N.brass, 0.05, 2.3, s * 0.68, top + 0.33, 0.15, 8);
      k.tube(N.rust, 0.08, 2.4, s * 0.95, top - 0.22, 0.4, 8);
      k.rod(N.rust, 0.08, [s * 0.95, top - 0.22, 1.6], [s * 0.98, top - 0.1, 2.5], 8, 0.1);
      // Drive housings and push rods for each wing.
      for (const z of [-1.1, 1.25]) {
        k.axle(N.trim, 0.3, 0.5, s * 1.12, 0.55, z, 14);
        k.axle(N.gun, 0.2, 0.6, s * 1.18, 0.55, z, 12);
        k.axle(N.brass, 0.09, 0.66, s * 1.2, 0.55, z, 8);
        k.rod(N.steel, 0.05, [s * 1.3, 0.35, z], [s * 0.85, -0.45, z + 0.25], 6);
        k.rod(N.gun, 0.08, [s * 1.12, 0.05, z + 0.1], [s * 0.85, -0.45, z + 0.25], 8);
      }
      // Side vents and a fuel lead.
      for (let i = 0; i < 5; i++) k.box(N.hole, 0.05, 0.3, 0.07, s * 1.08, -0.1, -0.4 + i * 0.2, 0, 0, 0, 0);
      k.rod(N.brass, 0.03, [s * 1.0, -0.5, -1.5], [s * 0.98, -0.48, 1.6], 5);
      
      // Landing skids.
      k.rod(N.gun, 0.06, [s * 0.6, -0.7, -2.2], [s * 1.15, -1.75, -1.9], 6);
      k.rod(N.gun, 0.06, [s * 0.6, -0.65, 0.8], [s * 1.15, -1.75, 0.6], 6);
      k.rod(N.steel, 0.03, [s * 0.5, -0.8, -0.6], [s * 1.15, -1.75, -1.9], 5);
      k.tube(N.wood2, 0.07, 3.6, s * 1.15, -1.78, -0.6, 8);
    }

    // Tail: a swept vee of fabric surfaces with bracing.
    const tail = A.paint('cloth', '#85765a', { scale: 1.5 });
    for (const s of [-1, 1]) {
      const t = A.kit(N.mat, 3.2);
      const pts = [[0, 6.3], [1.0, 6.85], [1.8, 7.45], [2.05, 7.85], [1.95, 8.2], [1.2, 8.3], [0, 8.1]].map(([x, z]) => [x * s, z]);
      t.top(tail, pts, 0.06, 0, 0.02);
      for (let i = 1; i < 6; i++) {
        const x = i * 0.3, z0 = 6.36 + x * 0.62, z1 = 8.1 + Math.min(x, 1.2) * 0.14 - 0.04;
        t.box(N.cloth, 0.04, 0.08, z1 - z0, x * s, 0.03, (z0 + z1) / 2, 0, 0, 0, 0);
      }
      t.rod(N.wood2, 0.06, [0, 0.03, 6.32], [s * 1.8, 0.03, 7.47], 6);
      t.rod(N.steel, 0.035, [0, 0.03, 7.75], [s * 1.95, 0.03, 7.95], 5);
      const m = t.build('tail');
      const g = m.geometry;
      g.applyMatrix4(new THREE.Matrix4().makeRotationZ(s * 0.3).setPosition(0, 0.45, 0));
      m.castShadow = m.receiveShadow = true;
      root.add(m);
      k.rod(N.gun, 0.04, [s * 0.1, 0.2, 6.9], [s * 1.15, 0.82, 7.5], 5);
    }

    const hull = k.build('hull');
    root.add(hull);
    A.bakeOcclusion(root);
    const glass = new THREE.Mesh(sheet(12, 10, (u, v) => dome(u, v), (p) => [p[0], 1, 0]), new THREE.MeshStandardMaterial({ color: 0x151a1c, roughness: 0.18, metalness: 0.6 }));
    glass.castShadow = true;
    root.add(glass);

    // Wings, each in an inner and an outer panel that flexes against the stroke.
    const FLESH = { usa: '#a09070', ger: '#857f70', uk: '#9c8c6c' };
    for (let i = 0; i < 2; i++) {
      const len = i ? 7.2 : 8.2, chord = i ? 1.75 : 1.95, cut = 0.45;
      const mat = cloth(fabric(FLESH[N.id] || FLESH.usa, N.id, len));
      for (const s of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.name = 'wing';
        pivot.position.set(s * 1.4, 0.62 + (i ? 0.12 : 0), -1.1 + i * 2.35);
        pivot.rotation.order = 'YZX';
        pivot.userData = { side: s, phase: i * PI, swing: 0.24, rest: i ? 0.0 : 0.14, sweep: i ? -0.22 : 0.08 };
        const tip = new THREE.Group();
        tip.name = 'tip';
        tip.position.set(s * len * cut, 0, 0);
        pivot.add(tip);
        [[pivot, 0, cut, 0], [tip, cut, 1, cut]].forEach(([host, u0, u1, off]) => {
          const P = (u, v) => {
            const [a, b] = plan(u, chord);
            // Scalloped trailing edge between ribs.
            const sc = Math.sin(((u * 19) % 1) * PI) * 0.05;
            return [(u - off) * len * s, Math.sin(v * PI) * 0.1 * (1 - u * 0.6), a + (b - a - sc * v) * v];
          };
          const nU = Math.round((u1 - u0) * 57);
          const g = sheet(nU, 4, (a, v) => P(u0 + (u1 - u0) * a, v), () => [0, 1, 0]);
          const uv = [];
          for (let j = 0; j <= 4; j++) for (let q = 0; q <= nU; q++) uv.push(u0 + ((u1 - u0) * q) / nU, j / 4);
          g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
          const m = new THREE.Mesh(g, mat);
          m.castShadow = m.receiveShadow = true;
          host.add(m);
          const sp = A.kit(N.mat, 3.2);
          const n = 8;
          for (let q = 0; q < n; q++) {
            const ua = u0 + ((u1 - u0) * q) / n, ub = u0 + ((u1 - u0) * (q + 1)) / n;
            if (ua > 0.95) break;
            sp.rod(N.wood2, 0.075 * (1 - ua * 0.7), P(ua, 0.06), P(ub, 0.06), 6, 0.075 * (1 - ub * 0.7));
            if (ua < 0.7) sp.rod(N.wood2, 0.03 * (1 - ua * 0.6), P(ua, 0.62), P(ub, 0.62), 5);
          }
          if (!off) {
            sp.box(N.gun, 0.7, 0.16, 0.9, s * 0.25, 0.02, 0.1, 0, 0, 0, 0.03);
            sp.rod(N.steel, 0.04, [0, -0.15, 0], [s * 2.2, -0.02, -0.3], 5);
          } else sp.axle(N.steel, 0.08, 0.2, 0, 0.02, P(cut, 0.3)[2], 8);
          host.add(sp.build('spar'));
        });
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
      for (const w of o.children) if (w.name === 'wing') {
        w.userData = Object.assign({}, w.userData, { tip: w.getObjectByName('tip') });
        w.rotation.y = w.userData.side * w.userData.sweep;
      }
      return o;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
