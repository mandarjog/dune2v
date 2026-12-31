/* global Dune2 */
/**
 * Banks of backfill and drifted sand around the foundations of buildings in the ground view.
 *
 * Each bank is fitted to the ground under it: it climbs the face of the slab unevenly, runs
 * up to the lip as a graded ramp before doors and gates, and eases out into the plain. All
 * banks share one mesh drawn with the terrain's own material and kept in the terrain's group,
 * so the command view, the flyover and the inset never see them. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const STEP = 1.0; // meters between columns along a side
  const ROWS = [0, 0.12, 0.27, 0.45, 0.65, 0.85, 1];
  const FAN = 4; // columns turning each corner
  const FAR = 5; // the furthest a bank reaches from its slab

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;

  /** Exact height, normal and layers of the rendered ground. */
  function reader(terrain) {
    const geo = terrain && terrain.mesh && terrain.mesh.geometry;
    if (!geo || !geo.parameters || !geo.attributes.layers || !geo.attributes.normal) return null;
    const nx = geo.parameters.widthSegments + 1, ny = geo.parameters.heightSegments + 1;
    const cell = geo.parameters.width / (nx - 1);
    const A = geo.attributes, P = A.position.array, N = A.normal.array, L = A.layers.array, Q = A.apron ? A.apron.array : null;
    return (x, z, o) => {
      const fx = Math.max(0, Math.min(nx - 1.001, x / cell)), fz = Math.max(0, Math.min(ny - 1.001, z / cell));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, a = j * nx + i;
      let ka, kb, kc, wa, wb, wc;
      if (u + v <= 1) (ka = a), (kb = a + 1), (kc = a + nx), (wb = u), (wc = v), (wa = 1 - u - v);
      else (ka = a + nx + 1), (kb = a + nx), (kc = a + 1), (wb = 1 - u), (wc = 1 - v), (wa = u + v - 1);
      const at = (B, s, e) => B[ka * s + e] * wa + B[kb * s + e] * wb + B[kc * s + e] * wc;
      o.y = at(P, 3, 1); o.nx = at(N, 3, 0); o.nz = at(N, 3, 2);
      for (let e = 0; e < 4; e++) o.l[e] = at(L, 4, e);
      for (let e = 0; e < 3; e++) o.q[e] = Q ? at(Q, 3, e) : 0;
      return o;
    };
  }

  /** The slab a building stands on, in world meters. */
  function slabOf(b, v) {
    const T = D.FPFrame.TILE, p = v.obj.position;
    const flat = b.type === 'concrete', wall = b.type === 'wall';
    const inset = flat ? 0.1 : wall ? 0.05 : 0.3;
    return {
      b, x: p.x, y: p.y, z: p.z, flat,
      hx: (b.tileW * T) / 2 - inset, hz: (b.tileH * T) / 2 - inset,
      top: p.y + (flat ? 0.2 : wall ? 1.0 : 0.8),
      ways: (v.obj.userData && v.obj.userData.ways) || [],
    };
  }

  /** Columns around a slab: where each leaves the face, which way it runs, and how much of a ramp it is. */
  function columns(s) {
    const out = [];
    // Sides in order, each with its outward normal; f matches models.js (0 +z, 1 -z, 2 +x, 3 -x).
    const sides = [[0, 0, 1], [2, 1, 0], [1, 0, -1], [3, -1, 0]];
    for (const [f, nx, nz] of sides) {
      const tx = nz, tz = -nx; // along the side
      const half = nx ? s.hz : s.hx, off = nx ? s.hx : s.hz;
      const n = Math.max(2, Math.round((2 * half) / STEP));
      for (let i = 0; i <= n; i++) {
        const a = -half + (2 * half * i) / n;
        const x = nx * off + tx * a, z = nz * off + tz * a;
        let ramp = 0, wide = 0;
        for (const w of s.ways) {
          if (w[0] !== f) continue;
          const d = Math.abs((nx ? z : x) - w[1]) - w[2];
          const k = 1 - smooth(0, w[3] ? 3 : 3.2, d);
          if (k > ramp) (ramp = k), (wide = w[3] || 0);
        }
        const edge = smooth(0, 1.5, half - Math.abs(a));
        out.push({ x, z, dx: nx, dz: nz, ramp: ramp * edge, wide });
      }
      const cx = nx * off + tx * half, cz = nz * off + tz * half, a0 = Math.atan2(nz, nx);
      for (let i = 1; i < FAN; i++) {
        const a = a0 - ((i / FAN) * Math.PI) / 2;
        out.push({ x: cx, z: cz, dx: Math.cos(a), dz: Math.sin(a), ramp: 0, wide: 0, corner: Math.sin((i / FAN) * Math.PI) });
      }
    }
    return out;
  }

  const inside = (o, x, z, m) => Math.abs(x - o.x) < o.hx + m && Math.abs(z - o.z) < o.hz + m;

  /** Lay out the bank of one slab. */
  function bank(s, others, read) {
    const N = D.FPTerrain.noise;
    const near = others.filter((o) => o !== s && Math.abs(o.x - s.x) < o.hx + s.hx + FAR && Math.abs(o.z - s.z) < o.hz + s.hz + FAR);
    const cols = columns(s), C = cols.length, R = ROWS.length, n = C * R;
    const g = { l: [0, 0, 0, 0], q: [0, 0, 0] };
    const B = {
      s, C, n, grow: 1,
      pos: new Float32Array(n * 3), nor: new Float32Array(n * 3), lay: new Float32Array(n * 4),
      apr: new Float32Array(n * 3), info: new Float32Array(n * 4),
      y: new Float32Array(n), h: new Float32Array(n), gx: new Float32Array(n), gz: new Float32Array(n),
      reach: new Float32Array(C), cols,
    };
    for (let c = 0; c < C; c++) {
      const q = cols[c], x0 = s.x + q.x, z0 = s.z + q.z;
      read(x0, z0, g);
      const face = Math.max(0, s.top - g.y); // how much of the slab shows here
      const big = N(x0 / 9 + 3.1, z0 / 9 + 7.7), mid = N(x0 / 3.6 + 11.3, z0 / 3.6 + 1.9), small = N(x0 / 1.7 + 5.5, z0 / 1.7 + 23.1);
      const heap = smooth(0.25, 0.78, big * 0.65 + mid * 0.35);
      const soft = 1 - smooth(0.3, 0.8, g.l[0]); // open sand drifts higher
      // Loose fill covers part of the face and always leaves a lip of concrete.
      let share = mix(0.38, 0.8, heap) + soft * 0.12 + (small - 0.5) * 0.12 - (q.corner || 0) * 0.12;
      let tall = Math.min(Math.max(0, face - 0.2), face * clamp01(share), 1.1);
      let reach = 1.1 + tall * 3.0 + (mid - 0.5) * 0.8;
      if (q.ramp > 0) {
        const up = Math.min(Math.max(0, face - 0.1), 1.4);
        tall = mix(tall, up, q.ramp);
        reach = mix(reach, Math.max(reach, Math.min(FAR, 2.0 + up * 3.2)), q.ramp);
      }
      reach = Math.max(0.8, Math.min(FAR, reach));
      // Stop short of concrete paving and of a neighbor's slab.
      let room = FAR + 1;
      for (const o of near) {
        for (let d = 0.1; d < Math.min(room, reach + 0.6); d += 0.2) {
          if (inside(o, x0 + q.dx * d, z0 + q.dz * d, 0.15)) { room = d; break; }
        }
      }
      if (room < reach + 0.6) {
        const keep = smooth(0.6, 2.2, room);
        tall *= keep;
        reach = Math.max(0.3, Math.min(reach, room - 0.3));
      }
      tall *= 1 - smooth(0.05, 0.4, g.l[1]);
      B.reach[c] = reach;
      const sandy = mix(0.5, 0.95, smooth(0.35, 0.7, N(x0 / 6 + 41, z0 / 6 + 17))) * (1 - q.ramp * 0.4);
      for (let r = 0; r < R; r++) {
        const k = c * R + r, t = ROWS[r];
        const d = r === 0 ? -0.12 : t * reach;
        const x = x0 + q.dx * d, z = z0 + q.dz * d;
        read(x, z, g);
        // Drifts lie concave against the wall; ramps run nearly straight.
        const drift = Math.pow(1 - t, 1.7), grade = mix(Math.pow(1 - t, 1.3), 1 - t * t * (3 - 2 * t), 0.4);
        let h = tall * mix(drift, grade, q.ramp);
        h += (N(x / 1.3 + 9, z / 1.3 + 2) - 0.5) * 0.12 * Math.sin(Math.PI * t) * Math.min(1, tall * 2) * (1 - q.ramp);
        h = Math.max(0, Math.min(h, s.top - 0.05 - g.y));
        for (const o of near) if (inside(o, x, z, 0.2)) h = Math.min(h, Math.max(0, o.top - 0.15 - g.y));
        B.pos[k * 3] = x; B.pos[k * 3 + 2] = z;
        B.y[k] = g.y; B.h[k] = h; B.gx[k] = g.nx; B.gz[k] = g.nz;
        for (let e = 0; e < 4; e++) B.lay[k * 4 + e] = g.l[e];
        for (let e = 0; e < 3; e++) B.apr[k * 3 + e] = g.q[e];
        B.info[k * 4 + 2] = sandy;
        B.info[k * 4 + 3] = t;
      }
    }
    shape(B, 1);
    if (D.FPSlabWear && D.FPSlabWear.bank) B.spill = D.FPSlabWear.bank(B, ROWS);
    return B;
  }

  /** Raise a bank to `grow` of its full height. */
  function shape(B, grow) {
    const { C, cols, pos, nor, info } = B, R = ROWS.length;
    B.grow = grow;
    const H = (c, r) => B.h[((c + C) % C) * R + r] * grow;
    for (let c = 0; c < C; c++) {
      const q = cols[c], reach = B.reach[c];
      for (let r = 0; r < R; r++) {
        const k = c * R + r, t = ROWS[r], h = H(c, r);
        // The toe dips just under the ground where both look the same.
        pos[k * 3 + 1] = B.y[k] + h + 0.025 - 0.14 * (1 - smooth(0, 0.05, h));
        const r0 = Math.max(0, r - 1), r1 = Math.min(R - 1, r + 1);
        const out = (H(c, r1) - H(c, r0)) / ((ROWS[r1] - ROWS[r0]) * reach);
        const ka = ((c + C - 1) % C) * R + r, kb = ((c + 1) % C) * R + r;
        const ex = pos[kb * 3] - pos[ka * 3], ez = pos[kb * 3 + 2] - pos[ka * 3 + 2], el = Math.hypot(ex, ez);
        const along = el > 0.05 ? (H(c + 1, r) - H(c - 1, r)) / el : 0;
        // The terrain shader leans slopes further, so give it only part of the bank's.
        const lean = 0.6;
        const nx = B.gx[k] - lean * (q.dx * out + (el > 0.05 ? (ex / el) * along : 0));
        const nz = B.gz[k] - lean * (q.dz * out + (el > 0.05 ? (ez / el) * along : 0));
        const l = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        nor[k * 3] = nx * l; nor[k * 3 + 1] = l; nor[k * 3 + 2] = nz * l;
        info[k * 4] = smooth(0.01, 0.16, h) * (1 - smooth(0.6, 1, t));
        info[k * 4 + 1] = 0.3 * (1 - smooth(0, 0.9, t * reach)) * smooth(0.02, 0.15, h);
      }
    }
  }

  /** The terrain's material, with loose fill and drifted sand over the bank. */
  function material(THREE, ground) {
    const m = new THREE.MeshStandardMaterial({ roughness: ground.roughness, metalness: ground.metalness, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    m.onBeforeCompile = (sh, r) => {
      ground.onBeforeCompile(sh, r);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 bank; varying vec4 vBank;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBank = bank;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vBank;')
        // Fill lies in a ragged fringe, catching in the hollows between stones.
        .replace('float apronK = vApron.x;', `
          float bRag = vn(vWPos.xz * 1.7 + 5.0) * 0.6 + vn(vWPos.xz * 5.3 + 1.0) * 0.4 - 0.5;
          float bK = smoothstep(0.0, 1.0, vBank.x + bRag * 0.9 * (1.0 - abs(vBank.x * 2.0 - 1.0)));
          float apronK = max(vApron.x, bK * 0.75);`)
        .replace('vec3 groundCol = mix(gnd, soil, wSoil * 0.8);', 'wSoil *= 1.0 - 0.6 * bK;\nvec3 groundCol = mix(gnd, soil, wSoil * 0.8);')
        .replace('groundCol = mix(groundCol, bed, wBed);', `
          wBed *= 1.0 - smoothstep(0.15, 0.6, bK + (gl - 0.19) * 1.5 * (1.0 - abs(bK * 2.0 - 1.0)));
          groundCol = mix(groundCol, bed, wBed);`)
        .replace('vec3 drift = ', `
          wDrift = max(wDrift, bK * vBank.z * (1.0 - smoothstep(0.17, 0.32, gl) * 0.5));
          vec3 drift = `)
        .replace('float slope = 1.0 - vWNrm.y;', 'float slope = (1.0 - vWNrm.y) * (1.0 - bK);')
        .replace('float flat_ = (1.0 - smoothstep(0.02, 0.08, slope)) * (1.0 - wC);', 'float flat_ = (1.0 - smoothstep(0.02, 0.08, slope)) * (1.0 - wC) * (1.0 - bK);')
        .replace('diffuseColor.rgb *= col;', 'col *= 1.0 - vBank.y;\ndiffuseColor.rgb *= col;');
      if (D.FPSlabWear && D.FPSlabWear.footing) D.FPSlabWear.footing(sh);
    };
    m.customProgramCacheKey = () => 'fp-footing';
    return m;
  }

  const BASE = [['position', 'pos', 3], ['normal', 'nor', 3], ['layers', 'lay', 4], ['apron', 'apr', 3], ['bank', 'info', 4]], SPILT = BASE.concat([['swSpill', 'spill', 1]]);
  const attrs = () => (D.FPSlabWear && D.FPSlabWear.bank ? SPILT : BASE);

  /** How far a bank has risen: it follows the slab up while the building goes up. */
  const growth = (b) => (b.buildProgress >= 1 ? 1 : Math.floor(smooth(0.5, 1, b.buildProgress) * 12) / 12);

  function create(THREE, terrain) {
    const read = reader(terrain);
    if (!read) return null;
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material(THREE, D.FPYard ? D.FPYard.material(terrain) : terrain.mesh.material));
    mesh.name = 'footing';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = -1; // before the ground it covers
    mesh.visible = false;
    terrain.group.add(mesh);
    return { THREE, read, mesh, banks: [], cache: new Map(), key: '', wait: 0 };
  }

  function rebuild(F, slabs) {
    const banks = [], cache = new Map();
    for (const s of slabs) {
      if (s.flat) continue;
      let key = s.y.toFixed(3);
      for (const o of slabs) if (o !== s && Math.abs(o.x - s.x) < o.hx + s.hx + FAR && Math.abs(o.z - s.z) < o.hz + s.hz + FAR) key += ',' + o.b.id;
      let e = F.cache.get(s.b.id);
      if (!e || e.key !== key) e = { key, B: bank(s, slabs, F.read) };
      e.B.s = s;
      cache.set(s.b.id, e);
      banks.push(e.B);
    }
    F.gone = new Map();
    for (const [id, e] of F.cache) if (!cache.has(id)) F.gone.set(id, e.B);
    F.cache = cache;
    F.banks = banks;
    let n = 0;
    for (const B of banks) (B.at = n), (n += B.n);
    const geo = new F.THREE.BufferGeometry(), R = ROWS.length, idx = [];
    for (const [name, , size] of attrs()) geo.setAttribute(name, new F.THREE.BufferAttribute(new Float32Array(n * size), size));
    for (const B of banks) {
      shape(B, growth(B.s.b));
      for (const [name, f, size] of attrs()) geo.attributes[name].array.set(B[f], B.at * size);
      for (let c = 0; c < B.C; c++) {
        const a = B.at + c * R, b = B.at + ((c + 1) % B.C) * R;
        for (let r = 0; r < R - 1; r++) idx.push(a + r, a + r + 1, b + r, b + r, a + r + 1, b + r + 1);
      }
    }
    geo.setIndex(idx);
    F.mesh.geometry.dispose();
    F.mesh.geometry = geo;
    F.mesh.visible = n > 0;
  }

  const live = new WeakMap();

  D.FPFooting = {
    ROWS, FAR, reader, slabOf, bank, shape, growth,
    /** Lay every bank out afresh at the next sync, as on newly built ground. */
    renew(terrain) {
      const F = live.get(terrain);
      if (!F) return;
      F.cache = new Map();
      F.gone = null;
      F.banks = [];
      F.key = null;
      F.wait = 0;
      F.mesh.visible = false;
    },
    /** The bank just taken from around building `id`, as a mesh of its own that can settle away. */
    take(terrain, id) {
      const F = live.get(terrain), B = F && F.gone && F.gone.get(id);
      if (!B || !(B.grow > 0)) return null;
      F.gone.delete(id);
      const T = F.THREE, geo = new T.BufferGeometry(), R = ROWS.length, idx = [], full = B.grow;
      for (const [name, f, size] of attrs()) geo.setAttribute(name, new T.BufferAttribute(B[f], size));
      for (let c = 0; c < B.C; c++) {
        const a = c * R, b = ((c + 1) % B.C) * R;
        for (let r = 0; r < R - 1; r++) idx.push(a + r, a + r + 1, b + r, b + r, a + r + 1, b + r + 1);
      }
      geo.setIndex(idx);
      if (D.FPYard) D.FPYard.carry(terrain, geo);
      const mesh = new T.Mesh(geo, F.mesh.material);
      mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.renderOrder = -1;
      F.mesh.parent.add(mesh);
      return {
        mesh,
        settle(k) {
          shape(B, full * (1 - k));
          for (const name of ['position', 'normal', 'bank']) geo.attributes[name].needsUpdate = true;
        },
        dispose() { mesh.removeFromParent(); geo.dispose(); },
      };
    },
    /** A stand-in for the banks of `terrain`. */
    probe(THREE, terrain) {
      let F = live.get(terrain);
      if (F === undefined) live.set(terrain, (F = create(THREE, terrain)));
      if (!F) return null;
      const geo = new THREE.BufferGeometry();
      for (const [name, , size] of attrs()) geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(3 * size), size));
      geo.setIndex([0, 1, 2]);
      const s = new THREE.Mesh(geo, F.mesh.material);
      s.receiveShadow = true;
      return s;
    },
    /** Keep the banks in step with the buildings standing on this ground. */
    sync(THREE, game, terrain, views) {
      let F = live.get(terrain);
      if (F === undefined) live.set(terrain, (F = create(THREE, terrain)));
      if (!F) return null;
      // Changes in the list of buildings show at once; fog lifting is checked now and then.
      const list = game.buildings;
      const stamp = list.length + ':' + (list.length ? list[list.length - 1].id : 0);
      if (stamp !== F.stamp || --F.wait <= 0) {
        F.stamp = stamp; F.wait = 20;
        let key = '';
        const shown = [];
        for (const b of list) {
          const v = views.get(b.id);
          if (!v || (D.Renderer && !D.Renderer.shouldDrawBuilding(game, b))) continue;
          shown.push(b); key += b.id + ',';
        }
        if (key !== F.key) { F.key = key; rebuild(F, shown.map((b) => slabOf(b, views.get(b.id)))); }
      }
      for (const B of F.banks) {
        if (B.grow >= 1) continue;
        const g = growth(B.s.b);
        if (g === B.grow) continue;
        shape(B, g);
        const A = F.mesh.geometry.attributes;
        for (const [name, f, size] of attrs()) {
          if (f === 'lay' || f === 'apr') continue;
          A[name].array.set(B[f], B.at * size);
          A[name].needsUpdate = true;
        }
      }
      return F;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
