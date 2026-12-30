/* global Dune2 */
/**
 * The country beyond the map as the ornithopter sees it: mesas, buttes and eroded ridges
 * standing in the outer desert with their shadows baked in, and layered ranges seated on
 * the far edge of that desert. Scenery for the flight only; flyover.js owns and shows it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const NEAR = 22; // nearest the rock may come to the map
  const REACH = 1900; // how far beyond the map the masses stand
  const FOOT = 2750; // meters from the eye at which the ranges stand on the desert
  function hash(x, y) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  const TAB = new Float32Array(256 * 256);
  for (let i = 0; i < TAB.length; i++) TAB[i] = hash(i & 255, (i >> 8) + 911);
  function noise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const x0 = ix & 255, x1 = (ix + 1) & 255, y0 = (iy & 255) << 8, y1 = ((iy + 1) & 255) << 8;
    const a = TAB[y0 + x0], b = TAB[y0 + x1], c = TAB[y1 + x0], d = TAB[y1 + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  function fbm(x, y, n) {
    let s = 0, a = 0.5, t = 0;
    for (let i = 0; i < n; i++) {
      s += noise(x, y) * a; t += a; a *= 0.5;
      const u = x * 1.6 - y * 1.2 + 17.3; y = x * 1.2 + y * 1.6 + 5.1; x = u;
    }
    return s / t;
  }
  /** Sharp crests with worn flanks. */
  function ridged(x, y, n) {
    let s = 0, a = 0.5, t = 0, w = 1;
    for (let i = 0; i < n; i++) {
      let r = 1 - Math.abs(noise(x, y) * 2 - 1);
      r *= r;
      s += r * a * w; t += a;
      w = Math.min(1, r * 1.6 + 0.25);
      a *= 0.5;
      const u = x * 1.6 - y * 1.2 + 31.7; y = x * 1.2 + y * 1.6 + 11.9; x = u;
    }
    return s / t;
  }
  function smooth(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  /** Gullies running down a slope: `u` runs across them in meters, `v` along them. 0 in a gully, 1 on a spur. */
  function flutes(u, v, w) {
    const a = Math.abs(noise(u / w, v / (w * 5)) * 2 - 1);
    const b = Math.abs(noise(u / (w * 0.45) + 31, v / (w * 2.5) + 7) * 2 - 1);
    const c = Math.abs(noise(u / (w * 0.22) + 71, v / (w * 1.4) + 3) * 2 - 1);
    return Math.min(1, (a * 0.6 + b * 0.28 + c * 0.12) * 1.9);
  }

  const SUN_AZ = (215 * Math.PI) / 180, SUN_EL = (18 * Math.PI) / 180; // the light flyover.js gives the sunset
  const SX = Math.cos(SUN_AZ), SZ = Math.sin(SUN_AZ), RISE = Math.tan(SUN_EL);

  /** Clusters of rock around a W by H field. Each cluster is a few masses that merge. */
  function layout(W, H, rim) {
    let k = 0;
    const seed = Math.floor(W * 7 + H * 13);
    const rnd = () => hash(seed + k++, 977);
    const cx = W / 2, cz = H / 2;
    const clusters = [];
    const mass = (x, z, ang, ra, ro, top, mesa) => ({ x, z, ax: Math.cos(ang), az: Math.sin(ang), ra, ro, top, mesa, tilt: (rnd() - 0.5) * 0.1, s: rnd() * 90 });
    // Point `out` meters beyond the rim along bearing a.
    const at = (a, out) => {
      const dx = Math.cos(a), dz = Math.sin(a);
      const t = Math.min(cx / Math.max(1e-4, Math.abs(dx)), cz / Math.max(1e-4, Math.abs(dz)));
      return [cx + dx * (t + out), cz + dz * (t + out)];
    };
    const sunward = (a) => smooth(0.6, 0.97, Math.cos(a - SUN_AZ));
    const sc = Math.max(0.75, Math.min(1.15, Math.max(W, H) / 960));

    // Near ring: where the tank view has its larger masses, low tables of rock behind the rim.
    const near = D.FPEscarp && D.FPEscarp.layout ? D.FPEscarp.layout(W, H, seed) : [];
    let n0 = 0;
    for (const m of near) {
      if (m.top < 26 || n0++ % 2) continue;
      const has = rim ? rim(Math.max(0, Math.min(W, m.x)), Math.max(0, Math.min(H, m.z))) : 1;
      if (has < 0.5) continue;
      let ox = m.x < 0 ? -1 : m.x > W ? 1 : 0, oz = m.z < 0 ? -1 : m.z > H ? 1 : 0;
      const l = Math.hypot(ox, oz) || 1;
      // Step back from the rim so the craft never flies into rock.
      const back = Math.max(0, 250 - Math.max(-m.x, m.x - W, -m.z, m.z - H));
      const x = m.x + (ox / l) * back, z = m.z + (oz / l) * back, ang = Math.atan2(m.az, m.ax);
      const A = Math.min(130, m.ra * 1.1), O = 62, T = Math.min(55, m.top * 1.05) * has;
      clusters.push({ ring: 0, list: [mass(x, z, ang, A, O, T, 1), mass(x + m.ax * A * 1.0, z + m.az * A * 1.0, ang + 0.5, A * 0.5, O * 0.7, T * 0.6, 1)] });
    }

    // Middle and far rings, with open desert between them.
    const rings = [[620, 9, 190, 105, 75], [1150, 10, 290, 155, 120], [1650, 11, 380, 200, 165]];
    rings.forEach(([out, n, ra, ro, top], r) => {
      const a0 = rnd() * 6.283;
      for (let i = 0; i < n; i++) {
        const a = a0 + ((i + (rnd() - 0.5) * 0.5) / n) * 6.283;
        const skip = rnd();
        const o = out + (rnd() - 0.4) * 240;
        if (skip < (r === 0 ? 0.25 : 0.2)) continue;
        const [x, z] = at(a, o);
        const low = 1 - 0.45 * sunward(a);
        const big = 0.8 + rnd() * 0.45;
        const A = ra * big * sc, O = ro * big * sc, T = top * (0.7 + rnd() * 0.55) * low * sc;
        const ang = a + 1.5708 + (rnd() - 0.5) * 1.2;
        const kind = (i + r * 2) % 4;
        const ca = Math.cos(ang), sa = Math.sin(ang), sg = rnd() < 0.5 ? -1 : 1;
        const off = (u, v, turn, ra2, ro2, t2, mesa) => mass(x + ca * u * sg - sa * v, z + sa * u * sg + ca * v, ang + turn, ra2, ro2, t2, mesa);
        const list = [];
        if (kind === 0 || kind === 3) {
          // A broad mesa, a lower shoulder and a butte broken off its end.
          list.push(mass(x, z, ang, A, O, T, 1));
          list.push(off(0.75 * A, 0.45 * O, 0.5, A * 0.55, O * 0.7, T * 0.62, 1));
          if (kind === 0) list.push(off(-1.45 * A, 0.2 * O, 0.3, O * 0.5, O * 0.42, T * 0.85, 1));
        } else if (kind === 1) {
          list.push(mass(x, z, ang, A * 1.4, O * 1.2, T * 1.05, 0));
          list.push(off(0.4 * A, 0.8 * O, -0.6, A * 0.8, O * 0.8, T * 0.6, 0));
        } else {
          // A cluster of buttes.
          list.push(mass(x, z, ang, A * 0.55, O * 0.8, T * 1.1, 1));
          list.push(off(0.95 * A, 0.5 * O, 0.4, O * 0.55, O * 0.45, T * 0.8, 1));
          list.push(off(-0.8 * A, -0.5 * O, -0.3, A * 0.5, O * 0.6, T * 0.55, 1));
        }
        clusters.push({ ring: r + 1, list });
      }
    });
    return clusters;
  }

  /** Height of one mass above its footing. */
  function shape(m, x, z, wx, wz) {
    const dx = wx - m.x, dz = wz - m.z;
    const a = dx * m.ax + dz * m.az, o = dz * m.ax - dx * m.az;
    const na = a / m.ra, no = o / m.ro;
    if (na > 1.9 || na < -1.9 || no > 1.9 || no < -1.9) return 0;
    const per = (m.ra + m.ro) * 0.5, u1 = Math.max(0.7, per / 90); // scale of the detail
    if (m.mesa > 0) {
      const r0 = Math.pow(Math.pow(Math.abs(na), 2.5) + Math.pow(Math.abs(no), 2.5), 1 / 2.5);
      if (r0 > 1.9) return 0;
      const ang = Math.atan2(no, na), ca = Math.cos(ang), sa = Math.sin(ang);
      // Bays and promontories eat into the outline.
      const lobe = (noise(ca * 1.6 + m.s, sa * 1.6 + m.s * 0.7) - 0.5) * 0.6 + (noise(ca * 4.2 + m.s, sa * 4.2 + 3.3) - 0.5) * 0.3;
      const u = ang * per + m.s * 10, v = r0 * per, w = 46 * Math.sqrt(u1);
      let fl = flutes(u, v, w);
      if (ang > 2.4) fl += (flutes(u - 6.2832 * per, v, w) - fl) * smooth(2.4, 3.14, ang);
      const r = r0 + lobe + (0.5 - fl) * 0.16;
      // A long concave apron of fallen rock, a bench, and a sheer wall under a level cap.
      const sk = Math.max(0, 1 - Math.max(r - 0.7, 0) / 0.75);
      const wall = smooth(0.8, 0.72, r + (0.5 - fl) * 0.07);
      const bench = smooth(1.02, 0.95, r + lobe * 0.6);
      const upper = smooth(0.55, 0.49, r0 + lobe * 1.3 + (0.5 - fl) * 0.08);
      const cap = 1 + m.tilt * na + (noise(x / (70 * u1) + m.s, z / (70 * u1)) - 0.5) * 0.04;
      return m.top * (0.4 * sk * sk * (0.75 + 0.45 * fl) + 0.1 * bench + 0.4 * wall * cap + 0.12 * upper * cap);
    }
    const ang = Math.atan2(no, na);
    const lobe = (noise(Math.cos(ang) * 1.7 + m.s, Math.sin(ang) * 1.7 + m.s * 0.7) - 0.5) * 0.5;
    const along = Math.pow(1 - smooth(0.1, 1.35, Math.abs(na) + lobe * 0.3), 0.8);
    if (along <= 0) return 0;
    const crest = 0.55 + 0.5 * fbm(a / (140 * u1) + m.s, m.s + 3, 3) + 0.35 * ridged(a / (80 * u1) + m.s, m.s, 3);
    const oo = o + (noise(a / (110 * u1), m.s + 5) - 0.5) * m.ro * 0.7, off = Math.abs(oo) / (m.ro * 1.4);
    const w = 60 * u1, b = 12 * u1;
    let g = flutes(a + m.s * 7, oo, w);
    if (oo < b) g += (flutes(a + m.s * 7 + 500, oo, w) - g) * smooth(b, -b, oo);
    const t = Math.max(0, 1 - off - (0.5 - g) * 0.45 * smooth(0.05, 0.45, off));
    const cragH = (ridged(x / (40 * u1) + m.s, z / (40 * u1), 3) - 0.33) * 0.12;
    const flank = smooth(0.0, 0.35, 1 - t);
    return m.top * along * crest * Math.max(0, Math.pow(t, 1.6) * (1 - (0.3 - 0.6 * g) * flank) + cragH * t);
  }

  /** Sample the height field of a cluster on a square grid. */
  function sample(list, step, W, H, ground) {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9, per = 0;
    for (const m of list) {
      const r = Math.max(m.ra, m.ro) * 1.75;
      x0 = Math.min(x0, m.x - r); z0 = Math.min(z0, m.z - r); x1 = Math.max(x1, m.x + r); z1 = Math.max(z1, m.z + r);
      per = Math.max(per, (m.ra + m.ro) * 0.5);
    }
    const u1 = Math.max(0.8, Math.min(2.2, per / 90));
    const nx = Math.ceil((x1 - x0) / step) + 1, nz = Math.ceil((z1 - z0) / step) + 1, N = nx * nz;
    const up = new Float32Array(N), G = new Float32Array(N), Y = new Float32Array(N);
    const bed = 9 * u1;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * step, z = z0 + j * step, k = j * nx + i;
      const g = (G[k] = ground(x, z));
      Y[k] = g - 2;
      if (i === 0 || j === 0 || i === nx - 1 || j === nz - 1) continue;
      const ox = Math.max(-x, x - W), oz = Math.max(-z, z - H);
      const d = ox > 0 && oz > 0 ? Math.hypot(ox, oz) : Math.max(ox, oz);
      if (d < NEAR) continue;
      const ws = 150 * u1;
      const wx = x + (fbm(x / ws, z / ws, 2) - 0.5) * 80 * u1, wz = z + (fbm(x / ws + 40, z / ws + 9, 2) - 0.5) * 80 * u1;
      let h = 0;
      for (const m of list) {
        const v = shape(m, x, z, wx, wz);
        if (v <= 0) continue;
        const q = Math.max(6 - Math.abs(v - h), 0) / 6;
        h = Math.max(h, v) + (h > 0 ? q * q * 1.5 : 0);
      }
      if (h <= 0.05) continue;
      const by = h / bed + (noise(x / (130 * u1), z / (130 * u1)) - 0.5) * 1.2, f = by - Math.floor(by);
      h += ((smooth(0.3, 0.75, f) - f) * bed * 0.4 + (fbm(x / (20 * u1) + 9, z / (20 * u1), 2) - 0.5) * 3 * u1) * smooth(3, 14 * u1, h);
      h = Math.max(0, h) * smooth(NEAR, NEAR + 90, d);
      up[k] = h;
      Y[k] = g + h - 2 * (1 - smooth(0, 3, h));
    }
    const Y0 = Y.slice();
    for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      if (up[k] < 4) continue;
      const ex = Y0[k] - (Y0[k - 1] + Y0[k + 1] + Y0[k - nx] + Y0[k + nx]) * 0.25, lim = step * 0.5;
      if (ex > lim) Y[k] -= (ex - lim) * 0.7;
      else if (ex < -lim * 1.6) Y[k] -= (ex + lim * 1.6) * 0.5;
    }
    return { x0, z0, step, nx, nz, up, G, Y, u1 };
  }

  const crag = { value: null };
  let asked = false;
  /** Scanned crag relief shared with the tank view's escarpments. Level until it has loaded. */
  function loadCrag(THREE) {
    if (!crag.value) {
      const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
      t.needsUpdate = true;
      crag.value = t;
    }
    if (asked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    asked = true;
    new THREE.TextureLoader().load(new URL('assets/fp/crag_nor.jpg', document.baseURI).href, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      t.colorSpace = THREE.NoColorSpace;
      crag.value = t;
    }, undefined, () => { asked = false; });
  }

  const ROCK_HEAD = `
    uniform sampler2D tCrag; uniform float uLandLow;
    varying vec4 vE; varying float vU;
    float eDirect = 1.0, eAmb = 1.0;
    vec4 cragAt(vec3 p, vec3 bw, vec3 dx, vec3 dy, float s, float o) {
      vec3 q = p * s + o; dx *= s; dy *= s;
      vec4 r = vec4(0.0);
      if (bw.x > 0.0) { vec3 t = textureGrad(tCrag, q.zy, dx.zy, dy.zy).rgb; r += vec4(0.0, t.y * 2.0 - 1.0, t.x * 2.0 - 1.0, t.z - 0.5) * bw.x; }
      if (bw.z > 0.0) { vec3 t = textureGrad(tCrag, q.xy, dx.xy, dy.xy).rgb; r += vec4(t.x * 2.0 - 1.0, t.y * 2.0 - 1.0, 0.0, t.z - 0.5) * bw.z; }
      if (bw.y > 0.0) { vec3 t = textureGrad(tCrag, q.xz, dx.xz, dy.xz).rgb; r += vec4(t.x * 2.0 - 1.0, 0.0, t.y * 2.0 - 1.0, t.z - 0.5) * bw.y; }
      r.w /= 0.16;
      return r;
    }`;

  const ROCK_BODY = `
    vec3 cn = normalize(vWN);
    vec2 wp = vW.xz;
    vec3 cdx = dFdx(vW), cdy = dFdy(vW);
    float px = max(length(cdx), length(cdy));
    float u1 = vU;
    vec4 n1 = textureGrad(tN, wp / (410.0 * u1), cdx.xz / (410.0 * u1), cdy.xz / (410.0 * u1));
    vec4 n2 = textureGrad(tN, wp / (97.0 * u1) + 0.37, cdx.xz / (97.0 * u1), cdy.xz / (97.0 * u1));
    vec3 bw = pow(abs(cn), vec3(6.0)); bw /= (bw.x + bw.y + bw.z);
    bw = max(bw - 0.08, 0.0); bw /= (bw.x + bw.y + bw.z);
    vec4 c1 = cragAt(vW, bw, cdx, cdy, 1.0 / (70.0 * u1), 0.13);
    vec4 c2 = vec4(0.0);
    float k2 = 1.0 - smoothstep(0.4, 1.1, px / u1);
    if (k2 > 0.0) c2 = cragAt(vW, bw, cdx, cdy, 1.0 / (24.0 * u1), 0.61) * k2;
    float tone = c1.w + c2.w * 0.5;
    float steep = smoothstep(0.1, 0.4, 1.0 - cn.y);

    // Beds of redder and paler stone run level through each mass, broken by the crags.
    float along = (wp.x + wp.y * 0.7) / (900.0 * u1);
    float fy = vW.y / (150.0 * u1) + (n1.g - 0.5) * 0.25 + c1.w * 0.004;
    float fm = textureGrad(tN, vec2(fy, along), vec2(cdx.y / (150.0 * u1), 0.0), vec2(cdy.y / (150.0 * u1), 0.001)).r;
    float fb = textureGrad(tN, vec2(fy * 3.1 + 0.4, along * 2.0), vec2(cdx.y / (48.0 * u1), 0.0), vec2(cdy.y / (48.0 * u1), 0.001)).g;
    vec3 stone = mix(vec3(0.225, 0.145, 0.097), vec3(0.35, 0.245, 0.168), smoothstep(0.3, 0.7, fm));
    stone *= mix(vec3(1.0), vec3(1.06, 0.95, 0.9), smoothstep(0.4, 0.65, n1.r));
    stone *= mix(1.0, 0.86 + 0.28 * fb, steep);
    vec3 col = stone * clamp(1.0 + tone * 0.2, 0.55, 1.5) * (0.9 + 0.2 * n2.g);

    float rel = mix(0.7, 1.0, steep);
    vec3 cN = normalize(cn + (c1.xyz * 1.1 + c2.xyz * 0.6) * rel);
    // Ledges catch the light along the beds.
    cN = normalize(cN + vec3(0.0, (fb - 0.5) * 0.9 * steep, 0.0));
    float rag = tone * 0.06 + (n2.r - 0.5) * 0.3;
    // Scree and blown sand lie on the gentler slopes and caps.
    float scree = smoothstep(0.74, 0.94, mix(cn.y, cN.y, 0.5) + rag);
    vec3 grit = mix(uSand * 0.72, uRock * 1.05, 0.45) * clamp(1.0 + tone * 0.12, 0.7, 1.35) * (0.9 + 0.2 * n2.g);
    col = mix(col, grit, scree * 0.75);
    float foot = max(1.0 - smoothstep(0.0, 0.9, smoothstep(1.0, 10.0 * u1, vE.z) + rag * 1.2), 1.0 - smoothstep(0.8, 3.5 * u1, vE.z));
    vec3 sand = uSand * (0.88 + 0.24 * n1.r) * (0.95 + 0.1 * n2.g) * 0.9;
    col = mix(col, sand, foot);
    gN = normalize(mix(cN, normalize(mix(cn, vec3(0.0, 1.0, 0.0), 0.6)), foot));
    float eK = smoothstep(0.0, 10.0 * u1, vE.z);
    col *= mix(1.0, mix(0.86, 1.06, smoothstep(0.55, 1.05, vE.x)), 1.0 - foot * 0.7) * (1.0 + 0.14 * vE.w * eK);
    float turn = dot(gN, uSun) - dot(cn, uSun);
    eDirect = mix(1.0, mix(0.22, 1.2, vE.y), uLandLow) * clamp(1.0 + turn * 0.7 * eK, 0.65, 1.35);
    eAmb = mix(mix(0.72, 1.4, smoothstep(0.55, 1.05, vE.x)), mix(0.9, 1.2, smoothstep(0.5, 1.08, vE.x)), uLandLow) * (1.0 + mix(0.28, 0.12, uLandLow) * vE.w * eK);
    eAmb = mix(eAmb, 1.0, foot * 0.7);
    diffuseColor.rgb = col; gR = 0.95; gE = vec3(0.0);`;

  const ROCK_LIGHT = `
    reflectedLight.directDiffuse *= eDirect;
    reflectedLight.directSpecular *= min(eDirect, 1.0);
    reflectedLight.indirectDiffuse *= eAmb;
    reflectedLight.indirectSpecular *= eAmb;`;

  /** Read by the outer desert: light and shade the masses throw on the sand around them. */
  const LAND_GLSL = `
    uniform sampler2D tLand; uniform vec4 uLand; uniform float uLandLow;
    vec4 landAt(vec2 p){ return textureLod(tLand, (p - uLand.xy) * uLand.zw, 0.0); }`;

  /**
   * Build the masses around a W by H field. `ground(x, z)` is the desert they stand on,
   * `rim(x, z)` how much cliff bounds the map there. `make(key, vh, vb, fh, fb)` dresses a material.
   */
  function build(THREE, W, H, ground, rim, make, blur) {
    const clusters = layout(W, H, rim);
    const fields = [];
    const big = Math.max(1, Math.max(W, H) / 1100);
    for (const c of clusters) fields.push(sample(c.list, [6, 10.5, 15, 21][c.ring] * big, W, H, ground));

    // One coarse field of everything, for the shadows on the sand.
    const LN = 512, span = Math.max(W, H) + 2 * (REACH + 500), cell = span / LN;
    const lx = W / 2 - span / 2, lz = H / 2 - span / 2;
    const top = new Float32Array(LN * LN), base = new Float32Array(LN * LN), mask = new Float32Array(LN * LN);
    const sampler = (F) => (x, z) => {
      const fx = (x - F.x0) / F.step, fz = (z - F.z0) / F.step;
      if (fx < 0 || fz < 0 || fx >= F.nx - 1 || fz >= F.nz - 1) return -1e4;
      const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * F.nx + i, Y = F.Y;
      return (Y[k] * (1 - u) + Y[k + 1] * u) * (1 - v) + (Y[k + F.nx] * (1 - u) + Y[k + F.nx + 1] * u) * v;
    };
    for (let j = 0; j < LN; j++) for (let i = 0; i < LN; i++) top[j * LN + i] = base[j * LN + i] = ground(lx + (i + 0.5) * cell, lz + (j + 0.5) * cell);
    for (const F of fields) {
      F.at = sampler(F);
      const i0 = Math.max(0, ((F.x0 - lx) / cell) | 0), i1 = Math.min(LN - 1, ((F.x0 + F.nx * F.step - lx) / cell) | 0);
      const j0 = Math.max(0, ((F.z0 - lz) / cell) | 0), j1 = Math.min(LN - 1, ((F.z0 + F.nz * F.step - lz) / cell) | 0);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * LN + i, h = F.at(lx + (i + 0.5) * cell, lz + (j + 0.5) * cell);
        if (h > top[k]) top[k] = h;
      }
    }
    for (let k = 0; k < top.length; k++) mask[k] = smooth(2, 30, top[k] - base[k]);
    const coarse = (x, z) => {
      const i = ((x - lx) / cell) | 0, j = ((z - lz) / cell) | 0;
      return i < 0 || j < 0 || i >= LN || j >= LN ? 0 : top[j * LN + i];
    };
    const lit = new Float32Array(LN * LN).fill(1);
    for (let j = 0; j < LN; j++) for (let i = 0; i < LN; i++) {
      const k = j * LN + i, x = lx + (i + 0.5) * cell, z = lz + (j + 0.5) * cell, y = top[k];
      let l = 1;
      for (let r = cell * 1.5; r < 700; r += Math.max(cell, r * 0.12)) {
        const c = (y + 1 + r * RISE - coarse(x + SX * r, z + SZ * r)) / r;
        l = Math.min(l, c * 10 + 0.5);
        if (l <= 0) break;
      }
      lit[k] = Math.max(0, l);
    }
    const litS = blur(lit, LN, LN, 1);
    const apron = blur(blur(mask, LN, LN, 3), LN, LN, 3);
    const data = new Uint8Array(LN * LN * 4);
    for (let k = 0; k < top.length; k++) {
      data[k * 4] = litS[k] * 255;
      data[k * 4 + 1] = Math.min(1, apron[k] * 2.2) * 255;
      data[k * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, LN, LN);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;

    loadCrag(THREE);
    const U = { tCrag: crag, tLand: { value: tex }, uLand: { value: new THREE.Vector4(lx, lz, 1 / span, 1 / span) }, uLandLow: { value: 1 } };
    const mat = make('fly-land', 'attribute vec4 eInfo; attribute float eU; varying vec4 vE; varying float vU;', 'vE = eInfo; vU = eU;', ROCK_HEAD, ROCK_BODY);
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      prev(sh, r);
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>' + ROCK_LIGHT);
    };

    const group = new THREE.Group();
    group.name = 'fly-land';
    const DIRS = [];
    for (let q = 0; q < 8; q++) DIRS.push([Math.cos(q * 0.785 + 0.3), Math.sin(q * 0.785 + 0.3)]);
    let tris = 0;
    // Eight sectors around the map, so that few draws are needed and those behind are skipped.
    const bins = Array.from({ length: 8 }, () => ({ P: [], Nn: [], I: [], S: [], idx: [] }));
    for (const F of fields) {
      const { nx, nz, step, Y, G, up, u1 } = F;
      const T = (x, z) => { const h = F.at(x, z); return h > -1e3 ? Math.max(h, coarse(x, z) - 3) : coarse(x, z); };
      const map = new Int32Array(nx * nz).fill(-1);
      const bearing = Math.atan2(F.z0 + (nz * step) / 2 - H / 2, F.x0 + (nx * step) / 2 - W / 2);
      const { P, Nn, I, S, idx } = bins[Math.floor(((bearing + Math.PI) / (2 * Math.PI)) * 8) % 8];
      const live = (k) => up[k] > 0.8 || up[k + 1] > 0.8 || up[k + nx] > 0.8 || up[k + nx + 1] > 0.8;
      const R = [8, 18, 36, 70].map((r) => Math.max(step * 1.5, r * u1));
      const v = (k) => {
        if (map[k] >= 0) return map[k];
        map[k] = P.length / 3;
        const i = k % nx, j = (k / nx) | 0, x = F.x0 + i * step, z = F.z0 + j * step, y = Math.max(Y[k], G[k]);
        const gx = (Y[k + (i < nx - 1 ? 1 : 0)] - Y[k - (i > 0 ? 1 : 0)]) / (2 * step), gz = (Y[k + (j < nz - 1 ? nx : 0)] - Y[k - (j > 0 ? nx : 0)]) / (2 * step);
        const l = Math.hypot(gx, 1, gz);
        P.push(x, Y[k], z); Nn.push(-gx / l, 1 / l, -gz / l);
        let occ = 0, nb = 0;
        for (const [cx, cz] of DIRS) {
          let s = 0;
          for (let q = 0; q < 4; q++) {
            const h = T(x + cx * R[q], z + cz * R[q]);
            if (q < 2) nb += h;
            s = Math.max(s, (h - y) / R[q]);
          }
          occ += s / Math.sqrt(1 + s * s);
        }
        let sh = 1;
        for (let r = step * 1.5; r < 600; r *= 1.3) {
          const c = (y + step * 0.3 + r * RISE - T(x + SX * r, z + SZ * r)) / r;
          sh = Math.min(sh, c * 9 + 0.5);
          if (sh <= 0) break;
        }
        I.push(Math.max(0.4, Math.min(1.12, 1.12 - (occ / 8) * 1.5)), Math.max(0, sh), up[k], Math.max(-1, Math.min(1, (y - nb / 16) / (6 * u1))));
        S.push(u1);
        return map[k];
      };
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const k = j * nx + i;
        if (!live(k)) continue;
        const a = v(k), b = v(k + 1), c = v(k + nx), e = v(k + nx + 1);
        if (Math.abs(Y[k] - Y[k + nx + 1]) < Math.abs(Y[k + 1] - Y[k + nx])) idx.push(a, c, e, a, e, b);
        else idx.push(a, c, b, b, c, e);
      }
    }
    for (const { P, Nn, I, S, idx } of bins) {
      if (!idx.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
      geo.setAttribute('eInfo', new THREE.Float32BufferAttribute(I, 4));
      geo.setAttribute('eU', new THREE.Float32BufferAttribute(S, 1));
      geo.setIndex(idx);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'fly-land';
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = -1; // ahead of the desert they hide
      group.add(mesh);
      tris += idx.length / 3;
    }
    return { group, mat, tex, U, tris };
  }

  // ---------- runaway cliffs ----------
  const TAME = 20; // no cliff of the map stands this tall
  /**
   * In the far corner of large maps the crag cells run out and the rim shoots up a hundred meters.
   * For the flight only, bring such ground back to the height of the rim. Returns null when all is well.
   */
  function tame(THREE, ground, util) {
    const src = ground.U.tRel.value.image, { width: w, height: h, data } = src;
    const F = ground.U.uField.value, step = F.z / 8, pad = F.w * F.z;
    const dec = THREE.DataUtils.fromHalfFloat, enc = THREE.DataUtils.toHalfFloat;
    // Half floats above 20 m have an exponent of 19 or more.
    const lim = enc(TAME + 6);
    let i0 = w, j0 = h, i1 = -1, j1 = -1;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const v = data[(j * w + i) * 4];
      if (v > lim && v < 0x8000) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    }
    if (i1 < 0) return null;
    const M = 110;
    i0 = Math.max(0, i0 - M); j0 = Math.max(0, j0 - M); i1 = Math.min(w - 1, i1 + M); j1 = Math.min(h - 1, j1 + M);
    const bw = i1 - i0 + 1, bh = j1 - j0 + 1;
    const H0 = new Float32Array(bw * bh), H1 = new Float32Array(bw * bh), hot = new Float32Array(bw * bh);
    const cliff = ground.U.tG.value.image.data;
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = j * bw + i;
      H0[k] = dec(data[((j + j0) * w + i + i0) * 4]);
      hot[k] = H0[k] > TAME - 4 ? 1 : 0;
    }
    const near = util.blur(util.blur(hot, bw, bh, 30), bw, bh, 30);
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = j * bw + i, x = (i + i0 + 0.5) * step - pad, z = (j + j0 + 0.5) * step - pad;
      const c = cliff[((j + j0) * w + i + i0) * 4] / 255;
      // Broken rim of the usual height.
      const dc = ground.kit.cliffDist(x, z);
      const want = smooth(-3, 8, dc) * (7 + 6 * fbm(x / 45, z / 45, 2) + 4 * (ridged(x / 16, z / 16, 2) - 0.3)) + 0.5;
      const t = Math.max(smooth(0.0, 0.12, near[k]), smooth(TAME - 6, TAME, H0[k])) * (c > 0 || H0[k] > 4 ? 1 : 0);
      H1[k] = H0[k] + (Math.min(H0[k], want) - H0[k]) * t;
    }
    const S1 = util.blur(util.blur(H1, bw, bh, 1), bw, bh, 1);
    const out = new Uint16Array(data), drop = new Uint16Array(w * h * 4);
    const D1 = new Float32Array(bw * bh), K = new Float32Array(bw * bh);
    for (let k = 0; k < K.length; k++) K[k] = H0[k] - H1[k] > 0.3 ? 1 : 0;
    // Spread the hold a little, so lone needles between samples come down too.
    const hold = util.blur(util.blur(K, bw, bh, 4), bw, bh, 3);
    for (let k = 0; k < K.length; k++) {
      K[k] = Math.max(K[k], smooth(0.02, 0.3, hold[k]));
      if (K[k] > 0) { H1[k] = H0[k] + (Math.min(H0[k], S1[k]) - H0[k]) * K[k]; D1[k] = H0[k] - H1[k]; }
      else H1[k] = H0[k];
    }
    const gone = util.blur(Float32Array.from(K, (v) => (v > 0 ? 1 : 0)), bw, bh, 6);
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = j * bw + i, o = (j + j0) * w + i + i0;
      // Red: height to hold the ground to. Green: how firmly. Blue: stones here are buried.
      drop[o * 4] = enc(H1[k]); drop[o * 4 + 1] = enc(K[k]); drop[o * 4 + 2] = gone[j * bw + i] > 0.02 ? enc(1) : 0;
      const l = i > 0 ? k - 1 : k, r = i < bw - 1 ? k + 1 : k, u = j > 0 ? k - bw : k, d = j < bh - 1 ? k + bw : k;
      if (!(K[k] || K[l] || K[r] || K[u] || K[d])) continue;
      const nx = -(H1[r] - H1[l]) / (2 * step), nz = -(H1[d] - H1[u]) / (2 * step), n = Math.hypot(nx, nz, 1);
      out[o * 4] = enc(H1[k]); out[o * 4 + 2] = enc(nx / n); out[o * 4 + 3] = enc(nz / n);
    }
    const dropAt = (x, z) => {
      let fx = (x + pad) / step - 0.5 - i0, fz = (z + pad) / step - 0.5 - j0;
      if (fx < -1 || fz < -1 || fx > bw || fz > bh) return 0;
      fx = Math.max(0, Math.min(bw - 1.001, fx)); fz = Math.max(0, Math.min(bh - 1.001, fz));
      const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, k = j * bw + i;
      return (D1[k] * (1 - a) + D1[k + 1] * a) * (1 - b) + (D1[k + bw] * (1 - a) + D1[k + bw + 1] * a) * b;
    };
    const tex = new THREE.DataTexture(drop, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const lower = (f) => (x, z) => f(x, z) - dropAt(x, z);
    return { rel: { image: { data: out, width: w, height: h }, type: THREE.HalfFloatType }, drop: tex, dropAt, heightAt: lower(ground.heightAt), rideAt: lower(ground.rideAt) };
  }
  const TAME_V = 'uniform sampler2D tDrop; uniform float uDrop;\nvec3 dropAt(vec2 p){ return uDrop > 0.5 ? textureLod(tDrop, churnUv(p, uField), 0.0).rgb : vec3(0.0); }\nfloat held(vec2 p, float y){ vec3 q = dropAt(p); return q.y > 0.0 ? mix(y, min(y, q.x), q.y) : y; }\n';
  // Past the foot of the ranges the desert, already lost in the air, dips out of their way.
  const SINK_V = 'uniform vec4 uFar;';
  const SINK = 'transformed.y -= 400.0 * smoothstep(uFar.y * 0.97, uFar.y * 1.12, length(position.xz - cameraPosition.xz));';

  // ---------- ranges seated on the far desert ----------
  // Spliced into the flight's copy of the horizon shader, whose uniforms it reads.
  const RANGE_GLSL = `
    uniform vec4 uRange; // x: dip of the foot (sine), y: veil of storm and rain, z: overcast, w: height scale
    float rH(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float rN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(rH(i), rH(i + vec2(1, 0)), f.x), mix(rH(i + vec2(0, 1)), rH(i + vec2(1, 1)), f.x), f.y); }
    float rLod = 0.0;
    float rMask(float u, float v){ return textureLod(map, vec2(u, clamp(v, 0.01, 0.99) * 0.5), rLod).r; }
    vec2 rRock(float u, float v){
      float m = rMask(u, v);
      if (m < 0.05 || v > 0.97) return vec2(0.0);
      float m2 = min(rMask(u, v + 0.006), min(rMask(u + 0.0003, v + 0.003), rMask(u - 0.0003, v + 0.003)));
      float cover = smoothstep(0.2, 0.75, mix(m, m2, 0.5)) * step(v, 0.97);
      float inner = (1.0 - smoothstep(0.4, 0.9, rMask(u, v + 0.015))) * 0.012;
      vec3 c = textureLod(map, vec2(u, 0.5 + clamp(v - inner, 0.01, 0.99) * 0.5), rLod).rgb;
      return vec2(dot(c, vec3(0.2126, 0.7152, 0.0722)), cover);
    }
    vec4 rOver(vec4 b, vec3 c, float a){ return vec4(c * a + b.rgb * (1.0 - a), a + b.a * (1.0 - a)); }
    float rSpan(float x, float a, float b){ return mix(a, b, abs(fract(x) * 2.0 - 1.0)); }
    vec4 rRange(vec3 d){
      vec3 A = uAir + airGlow(d);
      float e = (d.y - uRange.x) / uRange.w;
      // One level of detail for every layer, taken before any branch.
      float lod = log2(max(max(fwidth(vUv.x) * 4096.0, fwidth(e) * 3.75 * 192.0), 1.0));
      rLod = lod;
      if (e < -0.004) return vec4(A, 1.0);
      if (e > 0.13) return vec4(A, 0.0);
      vec2 r = normalize(d.xz + 1e-5);
      float f = dot(r, normalize(uAirSun.xz + 1e-5));
      float veil = uRange.y, keep = 1.0 - veil, wet = uRange.z;
      float lit = glowK * keep;
      float back = smoothstep(0.1, 1.0, f) * lit, front = smoothstep(0.2, -1.0, f) * lit;
      vec3 hi = A * mix(vec3(1.0), vec3(0.93, 0.96, 1.06), smoothstep(0.0, 0.1, e) * (1.0 - back) * keep);
      vec3 rock = tint * gain * mix(vec3(1.0), vec3(1.3, 1.08, 0.9), front) * (1.0 - 0.45 * back);
      float u = vUv.x;
      vec4 o = vec4(0.0);

      float gate = rN(r * 2.2 + 8.0);
      vec2 q = rRock(u + 0.43, 0.40 + e * 4.0 + 0.36 * (1.0 - smoothstep(0.4, 0.8, gate)));
      float rel = clamp(q.x / 0.22, 0.5, 1.8);
      vec3 c = rock * 0.26 * mix(1.0, rel, 0.6);
      o = rOver(o, mix(hi, c, (0.28 - 0.06 * wet) * keep), q.y);

      q = rRock(u, 0.385 + e * 3.75);
      rel = clamp(q.x / 0.22, 0.45, 2.0);
      float broad = rN(r * 4.0 + 3.0);
      c = rock * 0.29 * max(mix(1.0, rel, 1.3 - 0.5 * back), 0.2);
      float depth = 0.28 + 0.16 * broad + 0.12 * wet + 0.06 * back;
      float clear = (1.0 - depth) * mix(0.5, 1.0, smoothstep(0.005, 0.07, e)) * keep;
      o = rOver(o, mix(hi, c, clear), q.y);

      rLod = lod + 0.6;
      float swell = smoothstep(0.3, 0.75, rN(r * 3.5 + 17.0));
      q = rRock(rSpan(u * 1.5 + 0.2, 0.03, 0.5), 0.40 + (e + 0.003) * 6.5 + 0.12 * (1.0 - swell));
      rel = clamp(q.x / 0.22, 0.5, 1.9);
      c = rock * vec3(1.08, 1.0, 0.92) * 0.3 * max(mix(1.0, rel, 1.1 - 0.4 * back), 0.5);
      clear = (0.58 - 0.16 * wet - 0.12 * back) * mix(0.6, 1.0, smoothstep(0.0, 0.04, e)) * keep;
      o = rOver(o, mix(A, c, clear), q.y);

      rLod = lod + 1.1;
      float swell2 = smoothstep(0.25, 0.75, rN(r * 5.0 + 51.0));
      q = rRock(rSpan(u * 2.5 + 0.6, 0.76, 0.99), 0.50 + (e + 0.003) * 8.0 + 0.1 * (1.0 - swell2));
      rel = clamp(q.x / 0.22, 0.55, 1.8);
      c = mix(rock * 0.28, A * 0.7, 0.4) * max(mix(1.0, rel, 1.0), 0.6);
      clear = (0.64 - 0.2 * wet - 0.15 * back) * keep;
      o = rOver(o, mix(A, c, clear), q.y);

      vec3 res = o.rgb / max(o.a, 1e-3);
      // Dust lies along the foot, unevenly, and the foot itself is the color the desert ends in.
      float pool = exp(-max(e, 0.0) / 0.02) * (0.7 + 0.5 * broad);
      res = mix(res, A, 0.75 * min(pool, 1.0));
      float foot = 1.0 - smoothstep(0.0, 0.014, e);
      return vec4(mix(res, A, foot), mix(o.a, 1.0, foot));
    }
`;

  /** Sine of the elevation at which the desert, seen from height y, has given way to the ranges. */
  const dip = (y) => { const h = Math.max(0, y - 4); return -h / Math.hypot(FOOT, h); };

  D.AirLand = { NEAR, REACH, FOOT, LAND_GLSL, RANGE_GLSL, TAME_V, SINK_V, SINK, layout, build, dip, tame };
})(typeof window !== 'undefined' ? window : globalThis);
