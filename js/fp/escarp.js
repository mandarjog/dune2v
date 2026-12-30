/* global Dune2 */
/**
 * The broken country beyond the rim of the field, seen from the ground: mesas, buttes and
 * eroded ridges that rise behind the cliff and leave gaps open to the ranges. Scenery only;
 * it stands outside the map or on its outermost strip of cliff, and nothing collides with it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const INSET = 10; // how far onto the rim's cliff tile the rock may reach
  const REACH = 300; // how far beyond the map it runs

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

  function smin(a, b, k) {
    const q = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - q * q * k * 0.25;
  }

  /** Where the masses of rock stand around a W by H field. */
  function layout(W, H, seed) {
    const list = [];
    let k = 0;
    const rnd = () => hash(seed + k++, 4242);
    // Sides: origin, along, outward.
    const sides = [[0, 0, 1, 0, 0, -1, W], [W, 0, 0, 1, 1, 0, H], [W, H, -1, 0, 0, 1, W], [0, H, 0, -1, -1, 0, H]];
    let kind = Math.floor(rnd() * 3);
    const scale = Math.max(0.7, Math.min(1, Math.max(W, H) / 900));
    for (const [ox, oz, ax, az, nx, nz, len] of sides) {
      const count = Math.max(2, Math.round(len / 340));
      const slot = len / count;
      const put = (a, out, ra, ro, top, mesa, turn) => {
        const x = ox + ax * a + nx * out, z = oz + az * a + nz * out;
        // Keep the skyline toward the low sun a little lower, so the sun and its shafts stay clear.
        const cx = x - W / 2, cz = z - H / 2, cl = Math.hypot(cx, cz) || 1;
        const sunward = smooth(0.5, 0.95, (cx * -0.82 + cz * -0.57) / cl);
        const c = Math.cos(turn || 0), s = Math.sin(turn || 0);
        list.push({ x, z, ax: ax * c + nx * s, az: az * c + nz * s, ra, ro, top: top * scale * (1 - 0.35 * sunward), mesa, tilt: (rnd() - 0.5) * 0.24, s: rnd() * 90 });
      };
      for (let i = 0; i < count; i++) {
        const at = (i + 0.5 + (rnd() - 0.5) * 0.35) * slot;
        const type = kind++ % 3; // 0 mesa, 1 ridge, 2 a butte before a ridge
        const big = 0.85 + rnd() * 0.3, sg = rnd() < 0.5 ? -1 : 1;
        if (type === 0) {
          put(at, 105 + rnd() * 40, slot * 0.3 * big, 62 + rnd() * 16, 40 + rnd() * 12, 1, (rnd() - 0.5) * 0.3);
          put(at + sg * slot * 0.2, 40, slot * 0.16, 40, 16 + rnd() * 8, 1, sg * 0.15);
        } else if (type === 1) {
          put(at, 120 + rnd() * 40, slot * 0.34 * big, 75, 52 + rnd() * 14, 0, (rnd() - 0.5) * 0.4);
          put(at - sg * slot * 0.16, 50, slot * 0.18, 44, 22 + rnd() * 8, 0, -sg * 0.3);
        } else {
          put(at - sg * slot * 0.08, 80 + rnd() * 30, 85 + rnd() * 20, 48, 36 + rnd() * 10, 1, (rnd() - 0.5) * 0.5);
          put(at + sg * slot * 0.22, 150 + rnd() * 30, 100 + rnd() * 20, 65, 44 + rnd() * 10, 0, (rnd() - 0.5) * 0.5);
          put(at + sg * slot * 0.05, 38, slot * 0.17, 40, 14 + rnd() * 6, 1, 0.1);
        }
      }
      // A shoulder over the corner, so the square of the field does not show.
      list.push({ x: ox + nx * 80 - ax * 80, z: oz + nz * 80 - az * 80, ax: 0.7071, az: 0.7071, ra: 95, ro: 80, top: 20 + rnd() * 12, mesa: rnd() < 0.5 ? 1 : 0, tilt: 0.1, s: rnd() * 90 });
    }
    return list;
  }

  /** Gullies running down a slope: `u` runs across them in meters, `v` along them. 0 in a gully, 1 on a spur. */
  function flutes(u, v, w) {
    const a = Math.abs(noise(u / w, v / (w * 5)) * 2 - 1);
    const b = Math.abs(noise(u / (w * 0.45) + 31, v / (w * 2.5) + 7) * 2 - 1);
    const c = Math.abs(noise(u / (w * 0.22) + 71, v / (w * 1.4) + 3) * 2 - 1);
    return Math.min(1, (a * 0.6 + b * 0.28 + c * 0.12) * 1.9);
  }

  /** Height of the rock above the level of the rim at a world point, `d` meters beyond the map. */
  function field(list) {
    return (x, z, d) => {
      const wx = x + (fbm(x / 110, z / 110, 2) - 0.5) * 70;
      const wz = z + (fbm(x / 110 + 40, z / 110 + 9, 2) - 0.5) * 70;
      let best = 0;
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        const dx = wx - m.x, dz = wz - m.z;
        const a = dx * m.ax + dz * m.az, o = dz * m.ax - dx * m.az;
        const na = a / m.ra, no = o / m.ro;
        if (na > 1.9 || na < -1.9 || no > 1.9 || no < -1.9) continue;
        const r0 = m.mesa > 0 ? Math.pow(Math.pow(Math.abs(na), 2.6) + Math.pow(Math.abs(no), 2.6), 1 / 2.6) : Math.sqrt(na * na + no * no);
        if (r0 > 1.9) continue;
        // Past the ends and flanks of a ridge, or the skirt of a mesa, it adds nothing.
        if (m.mesa > 0 ? r0 > 1.81 : Math.abs(na) > 1.37 || Math.abs(no) > 1.88) continue;
        const per = (m.ra + m.ro) * 0.5;
        const ang = Math.atan2(no, na);
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const lobe = (noise(ca * 1.7 + m.s, sa * 1.7 + m.s * 0.7) - 0.5) * 0.5 + (noise(ca * 4.5 + m.s, sa * 4.5 + 3.3) - 0.5) * 0.22;
        let h = 0;
        if (m.mesa > 0) {
          // Gullies fan out from the heart of the mass.
          const u = ang * per + m.s * 10, v = r0 * per;
          // Close the seam where the angle wraps.
          let fl = flutes(u, v, 38);
          if (ang > 2.4) fl += (flutes(u - 6.2832 * per, v, 38) - fl) * smooth(2.4, 3.14, ang);
          const r = r0 + lobe + (0.5 - fl) * 0.2;
          // Mesa: a concave skirt of fallen rock, a sheer fluted wall, a nearly level cap.
          const sk = Math.max(0, 1 - Math.max(r - 0.74, 0) / 0.6);
          const wall = smooth(0.87, 0.75, r + (0.5 - fl) * 0.1);
          const bench = smooth(1.05, 0.97, r + lobe * 0.5);
          const upper = smooth(0.62, 0.52, r0 + lobe * 1.1 + (0.5 - fl) * 0.1);
          const cap = 1 + m.tilt * na + (noise(x / 60 + m.s, z / 60) - 0.5) * 0.05;
          h = m.top * (0.32 * sk * sk * (0.65 + 0.6 * fl) + 0.14 * bench + 0.4 * wall * cap + 0.16 * upper * cap);
        } else {
          // Ridge: a long crest with saddles, spurs running down both flanks.
          const along = Math.pow(1 - smooth(0.1, 1.25, Math.abs(na) + lobe * 0.3), 0.8);
          const crest = 0.45 + 0.7 * fbm(a / 120 + m.s, m.s + 3, 3) + 0.3 * ridged(a / 70 + m.s, m.s, 3);
          const oo = o + (noise(a / 90, m.s + 5) - 0.5) * m.ro * 0.7, off = Math.abs(oo) / (m.ro * 1.25);
          let g = flutes(a + m.s * 7, oo, 55);
          if (oo < 12) g += (flutes(a + m.s * 7 + 500, oo, 55) - g) * smooth(12, -12, oo);
          const t = Math.max(0, 1 - off - (0.5 - g) * 0.42 * smooth(0.05, 0.45, off));
          const cragH = (ridged(x / 30 + m.s, z / 30, 3) - 0.33) * 0.12;
          const flank = smooth(0.0, 0.35, 1 - t);
          h = m.top * along * crest * Math.max(0, Math.pow(t, 1.45) * (1 - (0.3 - 0.55 * g) * flank) + cragH * t);
        }
        // Masses merge softly.
        const k = 5, q = Math.max(k - Math.abs(h - best), 0) / k;
        best = Math.max(h, best) + (best > 0 && h > 0 ? q * q * k * 0.25 : 0);
      }
      // Stretches where the rim itself climbs into a higher, broken scarp.
      const s = x + z * 0.93;
      const sc = d < 110 ? smooth(0.6, 0.72, fbm(x / 150 + 70, z / 150, 2)) : 0;
      if (sc > 0 && d < 110) {
        const g = flutes(s, d, 30);
        const e = d + (g - 0.5) * 18;
        const prof = smooth(-6, 14, e) * (1 - smooth(40, 100, d));
        best = Math.max(best, sc * prof * (6 + 12 * fbm(x / 70, z / 70 + 20, 2)) * (0.8 + 0.3 * g));
      }
      if (best <= 0.01) return 0;
      // Beds: harder layers stand steep, softer ones lie back.
      const bed = 8, by = best / bed + (noise(x / 120, z / 120) - 0.5) * 1.2;
      const f = by - Math.floor(by);
      const terr = (smooth(0.3, 0.75, f) - f) * bed;
      const grit = (fbm(x / 14 + 9, z / 14, 2) - 0.5) * 3.5;
      return Math.max(0, best + (terr * 0.55 + grit) * smooth(3, 12, best));
    };
  }

  /** Sample positions along one axis: dense at the rim and coarser outward. */
  function axis(len, step) {
    const out = [];
    for (let d = 0, s = step; d < REACH; d += s, s *= d > 110 ? 1.07 : d > 40 ? 1.012 : 1.0) out.push(d);
    out.push(REACH);
    const inner = [];
    for (let d = INSET; d > 0.01; d -= 2) inner.push(d);
    const n = Math.max(2, Math.round((len - 2 * INSET) / step));
    const mid = [];
    for (let i = 0; i <= n; i++) mid.push(INSET + ((len - 2 * INSET) * i) / n);
    const lo = [...out.slice().reverse().map((d) => -d), ...inner.slice(1).reverse()];
    const hi = [...inner.slice(1).map((d) => len - d), ...out.map((d) => len + d)];
    return Float32Array.from([...lo, ...mid, ...hi]);
  }

  const crag = { value: null };
  let asked = false;
  /** Scanned crag relief: normal in red and green, tone in blue. Level until it has loaded. */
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

  /** The sandstone of the rim, shaded more lightly: these faces lie far off and need none of the ground's layers. */
  function material(THREE) {
    const T = D.FPAssets.tex, W = D.FPRain;
    loadCrag(THREE);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, W.wetU, D.FPShadows && D.FPShadows.hullU, {
        tCrag: crag, tCliff: { value: T.cliffwall.diff }, nCliff: { value: T.cliffwall.nor }, tBed: { value: T.rock.diff },
      });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 eInfo; varying vec4 vE; varying vec3 vWPos; varying vec3 vWNrm; varying float vLens;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vE = eInfo; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = objectNormal;
          float lens = projectionMatrix[1][1] * 0.7002; vLens = 1.0 / mix(1.0, lens, smoothstep(1.25, 1.9, lens));`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          #define SUN_GROUND
          uniform sampler2D tCrag, tCliff, nCliff, tBed;
          varying vec4 vE; varying vec3 vWPos; varying vec3 vWNrm; varying float vLens;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
          ${W.wetGLSL}
          vec3 eN; float eDirect = 1.0, eAmb = 1.0;
          // Scanned relief laid on the three axes: the push on the normal, and the tone.
          vec4 cragAt(vec3 p, vec3 bw, vec3 dx, vec3 dy, float s, float o) {
            vec3 q = p * s + o; dx *= s; dy *= s;
            vec4 r = vec4(0.0);
            if (bw.x > 0.03) { vec3 t = textureGrad(tCrag, q.zy, dx.zy, dy.zy).rgb; r += vec4(0.0, t.y * 2.0 - 1.0, t.x * 2.0 - 1.0, t.z - 0.5) * bw.x; }
            if (bw.z > 0.03) { vec3 t = textureGrad(tCrag, q.xy, dx.xy, dy.xy).rgb; r += vec4(t.x * 2.0 - 1.0, t.y * 2.0 - 1.0, 0.0, t.z - 0.5) * bw.z; }
            if (bw.y > 0.03) { vec3 t = textureGrad(tCrag, q.xz, dx.xz, dy.xz).rgb; r += vec4(t.x * 2.0 - 1.0, 0.0, t.y * 2.0 - 1.0, t.z - 0.5) * bw.y; }
            r.w /= 0.16;
            return r;
          }`)
        .replace('#include <map_fragment>', `
          vec3 cn = normalize(vWNrm);
          vec2 wp = vWPos.xz;
          float slope = 1.0 - cn.y;
          vec3 cdx = dFdx(vWPos), cdy = dFdy(vWPos);
          float cDist = length(vViewPosition) * vLens;
          float macro = vn(wp * 0.02) * 0.6 + vn(wp * 0.09) * 0.4;
          float micro = vn(wp * 0.7);
          float cMid = 1.0 - smoothstep(150.0, 420.0, cDist);
          vec3 bw = pow(abs(cn) * vec3(1.5, 1.0, 1.5), vec3(6.0)); bw /= (bw.x + bw.y + bw.z);
          vec3 ebw = pow(abs(cn), vec3(4.0)); ebw /= (ebw.x + ebw.y + ebw.z);
          const vec3 CL = vec3(0.3, 0.55, 0.15);
          // Gullies and beds as on the rim.
          vec2 gp = wp / 9.0;
          float g0 = vn(gp) * 0.65 + vn(gp * 2.6 + 5.0) * 0.35;
          float gX = vn(gp + vec2(0.12, 0.0)) * 0.65 + vn(gp * 2.6 + vec2(5.31, 5.0)) * 0.35;
          float gZ = vn(gp + vec2(0.0, 0.12)) * 0.65 + vn(gp * 2.6 + vec2(5.0, 5.31)) * 0.35;
          vec2 gGrad = vec2(gX - g0, gZ - g0) / 1.08;
          float along = (wp.x + wp.y * 0.7) / 14.0;
          float brk = vn(vec2(along, vWPos.y / 5.0) + 31.0);
          float bedY = vWPos.y / 4.0 + (vn(wp / 50.0) - 0.5) * 2.0 + (g0 - 0.5) * 0.7;
          bedY += 0.35 * sin(bedY * 1.7);
          float bedF = fract(bedY);
          float bedAA = clamp((length(cdx) + length(cdy)) * 0.4, 0.03, 0.3);
          float bedOn = (0.35 + 0.65 * smoothstep(0.25, 0.6, brk)) * cMid;
          float lip = smoothstep(0.0, 0.35 + bedAA, bedF) * (1.0 - smoothstep(0.75 - bedAA, 1.0, bedF));

          const float S1 = 1.0 / 13.0;
          vec3 cp = vWPos * S1 + vec3(g0 * 0.15, g0 * 0.05, g0 * 0.15), ax = cdx * S1, ay = cdy * S1;
          float L = 0.0; vec3 pert = vec3(0.0);
          if (bw.x > 0.02) { L += dot(textureGrad(tCliff, cp.zy, ax.zy, ay.zy).rgb, CL) / 0.117 * bw.x; vec2 t = textureGrad(nCliff, cp.zy, ax.zy, ay.zy).xy * 2.0 - 1.0; pert += vec3(0.0, t.y, t.x) * bw.x; }
          if (bw.z > 0.02) { L += dot(textureGrad(tCliff, cp.xy, ax.xy, ay.xy).rgb, CL) / 0.117 * bw.z; vec2 t = textureGrad(nCliff, cp.xy, ax.xy, ay.xy).xy * 2.0 - 1.0; pert += vec3(t.x, t.y, 0.0) * bw.z; }
          // As on the rim, the top-down grain is added over the whole face.
          L += dot(textureGrad(tBed, cp.xz * 1.3, ax.xz * 1.3, ay.xz * 1.3).rgb, CL) / 0.162;
          vec4 crag = cragAt(vWPos, ebw, cdx, cdy, 1.0 / 64.0, 0.13);
          vec4 crag2 = vec4(0.0);
          float k2 = 1.0 - smoothstep(300.0, 600.0, cDist);
          if (k2 > 0.0) crag2 = cragAt(vWPos, ebw, cdx, cdy, 1.0 / 23.0, 0.61) * k2;
          float eK = smoothstep(0.0, 10.0, vE.z);
          float tone = crag.w + crag2.w * 0.5;

          float steep = smoothstep(0.12, 0.45, slope);
          float band = smoothstep(0.0, 1.0, vn(vec2(bedY * 1.3, 3.5)));
          vec3 stoneT = mix(vec3(0.25, 0.13, 0.06), vec3(0.29, 0.19, 0.11), mix(0.45, band, steep));
          stoneT *= mix(1.0, 0.85 + brk * 0.3, steep);
          vec3 col = stoneT * clamp(1.0 + (L - 1.0) * 1.6, 0.2, 2.2) * (0.85 + macro * 0.3);
          float hollow = smoothstep(0.25, 0.7, g0);
          col *= mix(1.0, 0.6 + 0.5 * hollow, steep) * mix(1.0, 0.7 + 0.38 * lip, steep * bedOn) * mix(0.65, 1.08, smoothstep(0.45, 1.25, L));
          float ledge = (smoothstep(0.65, 0.9, bedF) * (1.0 - smoothstep(0.9, 1.0, bedF)) * 0.9 - (1.0 - smoothstep(0.0, 0.35, bedF)) * 0.7) * steep * bedOn;
          vec3 cN = normalize(cn + pert * 1.6 - vec3(gGrad.x, 0.0, gGrad.y) * mix(6.0, 4.5, eK) * steep + vec3(0.0, ledge, 0.0));
          float ragC = (L - 1.0) * 0.3 + (g0 - 0.5) * 0.5 + (micro - 0.5) * 0.15;
          float onLedge = smoothstep(0.88, 1.0, mix(cn.y, cN.y, 0.4) + ragC * 0.2) * 0.5;
          float foot = 1.0 - smoothstep(0.15, 0.7, 0.05 + 0.95 * smoothstep(0.5, 7.0, vE.z) + ragC);
          float driftC = clamp(max(onLedge, foot), 0.0, 1.0);
          vec3 bank = mix(vec3(0.53, 0.355, 0.19), vec3(0.50, 0.335, 0.175) * (0.9 + macro * 0.2), steep * 0.8);
          col = mix(col, bank * 0.85, driftC);
          // Broad formations of redder and paler stone.
          float fm = vWPos.y / 13.0 + (vn(wp / 150.0) - 0.5) * 2.0 + crag.w * 0.05;
          float fmB = smoothstep(0.25, 0.75, vn(vec2(fm * 1.2, 7.5)));
          vec3 fmT = mix(vec3(1.0, 0.84, 0.76), vec3(1.06, 1.1, 1.16), fmB);
          col *= mix(vec3(1.0), fmT * clamp(1.0 + tone * 0.2, 0.55, 1.5), eK * (1.0 - driftC * 0.6));
          cN = normalize(cN + (crag.xyz + crag2.xyz * 0.6) * eK);
          float eScree = smoothstep(0.74, 0.9, mix(cn.y, cN.y, 0.5) + tone * 0.06 + ragC * 0.3) * eK;
          col = mix(col, vec3(0.47, 0.32, 0.17) * clamp(1.0 + tone * 0.1, 0.7, 1.3) * (0.9 + macro * 0.2), eScree * 0.55);
          eN = normalize(mix(cN, normalize(cn + pert * 0.25 + crag.xyz * 0.4), driftC * 0.8));
          // Spurs stand pale and gullies hold shade.
          col *= 0.99 * mix(0.8, 1.08, smoothstep(0.55, 1.05, vE.x)) * (1.0 + 0.16 * vE.w * eK);
          #if NUM_DIR_LIGHTS > 0
          vec3 toSun = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz;
          float rLow = 1.0 - smoothstep(0.3, 0.62, toSun.y);
          // Shadows the masses throw on one another under the low sun.
          // Faces turned a little toward or away from the sun are told apart more clearly.
          float turn = dot(eN, toSun) - dot(cn, toSun);
          eDirect = mix(1.0, mix(0.1, 1.15, vE.y), rLow) * clamp(1.0 + turn * 0.8 * eK, 0.6, 1.4);
          eAmb = mix(mix(0.6, 1.4, smoothstep(0.55, 1.05, vE.x)), mix(0.85, 1.2, smoothstep(0.5, 1.08, vE.x)), rLow) * (1.0 + mix(0.3, 0.15, rLow) * vE.w * eK);
          #endif
          if (uWet.x > 0.0) col = wetAlbedo(col, 0.62, uWet.x * 0.92);
          diffuseColor.rgb *= col;`)
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(eN, 0.0)).xyz);')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.directDiffuse *= eDirect;
          reflectedLight.indirectDiffuse *= 1.0 - (1.0 - min(eDirect, 1.0)) * vec3(0.12, 0.11, 0.07);
          reflectedLight.directSpecular *= min(eDirect, 1.0);
          reflectedLight.indirectDiffuse *= eAmb;
          reflectedLight.indirectSpecular *= eAmb;`)
        .replace('#include <fog_fragment>', `vec3 gLit = gl_FragColor.rgb;
          #include <fog_fragment>
          #if defined( USE_FOG ) && defined( FOG_EXP2 )
          if (gSun.w > 0.0) {
            // Seen from afar the rock joins the nearest ridge of the range, as the rim does.
            float gD2 = length(vGRay);
            float gK = smoothstep(380.0, 700.0, gD2 * sqrt(vLens)) * smoothstep(0.5, 5.0, vWPos.y) * gSun.w * (1.0 - smoothstep(0.0022, 0.0045, fogDensity));
            if (gK > 0.001) {
              vec3 gDir2 = vGRay / gD2;
              vec3 gA = gAir(fogColor, gDir2);
              float al = (vWPos.x + vWPos.z) * 0.7 + (vWPos.x - vWPos.z) * 0.3;
              vec2 gq = vec2(al / 45.0 + vWPos.y / 60.0, vWPos.y / 22.0);
              float gully = vn(gq) * 0.6 + vn(gq * vec2(2.7, 1.8) + 9.0) * 0.4;
              float mass = vn(vWPos.xz / 160.0 + 3.0);
              float gBack = smoothstep(0.1, 1.0, gFacing(gDir2)) * (1.0 - smoothstep(0.4, 0.8, gSun.y));
              vec3 stone = fogColor * vec3(0.5, 0.4, 0.35) * (0.4 + 1.2 * smoothstep(0.2, 0.8, gully)) * (1.0 - 0.35 * gBack);
              stone = mix(stone, gLit * (0.55 + 0.6 * gully), 0.45);
              stone = mix(stone, gLit * (0.7 + 0.3 * gully), 0.6);
              float veil = mix(0.55, 0.25, smoothstep(1.0, 14.0, vWPos.y)) + (mass - 0.5) * 0.3 * (1.0 - 0.6 * smoothstep(14.0, 40.0, vWPos.y))
                + 0.1 * smoothstep(14.0, 50.0, vWPos.y) + 0.14 * smoothstep(700.0, 1300.0, gD2);
              vec3 ridge = mix(stone, mix(gPlain(gA), gA, smoothstep(0.0, 20.0, vWPos.y)), veil);
              gl_FragColor.rgb = mix(gl_FragColor.rgb, ridge, gK);
            }
          }
          #endif`);
    };
    mat.customProgramCacheKey = () => 'fp-escarp';
    return mat;
  }

  /**
   * Build the meshes for a field W by H meters. `ground(x, z)` is the height of the terrain
   * and the plain beyond it; `rim(x, z)` is how much cliff stands on the nearest stretch of rim.
   */
  /** Normals, sky and sunlight for one row of vertices. */
  function shader(X, Z, Y, up, used, TOP, TX, TZ, M, NB, RADII, SUN, rise, NRM, INFO) {
    const nx = X.length, nz = Z.length, XA = TX.at, XW = TX.w, ZA = TZ.at, ZW = TZ.w, ns = SUN.length;
    const top = (p, q) => {
      const k = XA[p] + ZA[q], u = XW[p], v = ZW[q];
      const a = TOP[k], b = TOP[k + 1], c = TOP[k + nx], e = TOP[k + nx + 1];
      return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v;
    };
    return (j) => {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!used[k]) continue;
      const i0 = Math.max(0, i - 1), i1 = Math.min(nx - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(nz - 1, j + 1);
      const gx = (Y[j * nx + i1] - Y[j * nx + i0]) / (X[i1] - X[i0]), gz = (Y[j1 * nx + i] - Y[j0 * nx + i]) / (Z[j1] - Z[j0]);
      const l = Math.hypot(gx, 1, gz);
      NRM[k * 3] = -gx / l; NRM[k * 3 + 1] = 1 / l; NRM[k * 3 + 2] = -gz / l;
      const y = Y[k], p = i * M, o = j * M;
      TX.fill(i); TZ.fill(j);
      // Sky seen from here.
      let occ = 0;
      for (let n = 0; n < 32; n += 4) {
        let s = 0;
        for (let q = 0; q < 4; q++) s = Math.max(s, (top(p + n + q, o + n + q) - y) / RADII[q]);
        occ += s / Math.sqrt(1 + s * s);
      }
      const open = 1 - occ / 8;
      // Whether the low sun reaches here.
      let lit = 1;
      for (let n = 0; n < ns; n++) {
        const r = SUN[n], c = (y + 0.8 + r * rise - top(p + 32 + n, o + 32 + n)) / r;
        lit = Math.min(lit, c * 9 + 0.5);
        if (lit <= 0) break;
      }
      // Openness to the sky, sunlight at sunset, height over the ground, spur (+) or gully (-).
      INFO[k * 4] = Math.max(0.4, Math.min(1.12, 1.12 - (1 - open) * 1.5));
      INFO[k * 4 + 1] = Math.max(0, Math.min(1, lit));
      INFO[k * 4 + 2] = up[k];
      let nb = 0;
      for (let n = NB; n < M; n += 2) nb += top(p + n, o + n) + top(p + n + 1, o + n + 1);
      INFO[k * 4 + 3] = Math.max(-1, Math.min(1, (y - nb / 16) / 5));
    }

    };
  }

  function build(THREE, W, H, ground, rim) {
    if (Math.min(W, H) < 100) return { meshes: [], mat: null };
    const span = Math.max(W, H);
    const step = Math.max(3, span / 320);
    const X = axis(W, step), Z = axis(H, step);
    const nx = X.length, nz = Z.length, N = nx * nz;
    const seed = Math.floor(W * 7 + H * 13);
    const F = field(layout(W, H, seed));
    const Y = new Float32Array(N), G = new Float32Array(N), up = new Float32Array(N);
    // Ground at the nearest point of the map's edge, the same all the way out along a row or column.
    const edgeX = new Float64Array(nx * 2).fill(NaN), edgeZ = new Float64Array(nz * 2).fill(NaN);
    const edge = (i, j, x, z) => {
      const cx = Math.max(0, Math.min(W, x)), cz = Math.max(0, Math.min(H, z));
      const A = cx === x ? edgeX : edgeZ, e = cx === x ? i * 2 + (z > 0 ? 1 : 0) : j * 2 + (x > 0 ? 1 : 0);
      if (cx !== x && cz !== z) return ground(cx, cz);
      let g = A[e];
      if (g !== g) g = A[e] = ground(cx, cz);
      return g;
    };
    for (let j = 0; j < nz; j++) {
      const z = Z[j], oz = Math.max(-z, z - H);
      for (let i = 0; i < nx; i++) {
        const x = X[i], ox = Math.max(-x, x - W), k = j * nx + i;
        const d = ox > 0 && oz > 0 ? Math.hypot(ox, oz) : Math.max(ox, oz);
        if (d < -INSET - 0.01) { Y[k] = G[k] = 0; continue; }
        const g = ground(x, z);
        G[k] = g;
        const has = rim(x, z);
        let h = has > 0 ? F(x, z, d) * has : 0;
        if (h > 0 && d < 60) {
          // Spurs reach out over the crest of the rim; the bays between them hold back.
          const g2 = flutes(x + z * 0.93 + 200, d, 26);
          const lim = Math.max(0, d + INSET - 1 - (1 - g2) * 10 * smooth(-INSET, 4, d));
          const cap = lim * (0.7 + 0.8 * g2) + lim * lim * 0.05;
          h = Math.max(0, smin(h, cap, 6));
        }
        // Far out the rock sinks back into the plain.
        h *= 1 - smooth(REACH * 0.6, REACH * 0.97, d);
        up[k] = h;
        // Beyond the rim the masses keep their footing at the rim's level for a while.
        const hold = d > 0 ? Math.max(0, edge(i, j, x, z) - g) * smooth(0, 12, h) * (1 - smooth(60, 220, d)) : 0;
        Y[k] = g + hold + h - 1.0 * (1 - smooth(0, 2.5, h)) - (d < -INSET + 0.5 ? 3 : 0);
      }
    }
    // Wear off single needles the grid cannot carry.
    const Y0 = Y.slice();
    for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      if (up[k] < 4) continue;
      const avg = (Y0[k - 1] + Y0[k + 1] + Y0[k - nx] + Y0[k + nx]) * 0.25;
      const ex = Y0[k] - avg;
      if (ex > 1.5) Y[k] -= (ex - 1.5) * 0.7;
      else if (ex < -2.5) Y[k] -= (ex + 2.5) * 0.5;
    }
    // Lookup into the uneven grid.
    const finder = (A) => {
      const a0 = A[0], n = Math.ceil(A[A.length - 1] - a0) + 2, T = new Int32Array(n);
      for (let t = 0, i = 0; t < n; t++) { while (i < A.length - 2 && A[i + 1] <= a0 + t) i++; T[t] = i; }
      return (v) => { let i = T[Math.max(0, Math.min(n - 1, (v - a0) | 0))]; while (i < A.length - 2 && A[i + 1] <= v) i++; return i; };
    };
    const fx = finder(X), fz = finder(Z);
    const TOP = new Float32Array(N);
    for (let k = 0; k < N; k++) TOP[k] = Math.max(Y[k], G[k]);
    const m = D.FPMood && D.FPMood.get ? D.FPMood.get('sunset') : { elevation: 15, azimuth: 215 };
    const el = (m.elevation * Math.PI) / 180, az = (m.azimuth * Math.PI) / 180;
    const sx = Math.cos(az), sz = Math.sin(az), rise = Math.tan(el);
    const DIRS = [], RADII = [6, 14, 30, 60];
    for (let q = 0; q < 8; q++) DIRS.push([Math.cos(q * 0.785 + 0.3), Math.sin(q * 0.785 + 0.3)]);

    const used = new Uint8Array(N);
    const live = (k) => up[k] > 0.6 || up[k + 1] > 0.6 || up[k + nx] > 0.6 || up[k + nx + 1] > 0.6;
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const k = j * nx + i;
      if (live(k)) used[k] = used[k + 1] = used[k + nx] = used[k + nx + 1] = 1;
    }
    // Every offset at which the surface is sampled around a vertex: sky, sun, then neighbours.
    const OFF = [], SUN = [];
    for (const [cx, cz] of DIRS) for (let q = 0; q < 4; q++) OFF.push([cx * RADII[q], cz * RADII[q]]);
    for (let r = 4; r < 320; r *= 1.3) (SUN.push(r), OFF.push([sx * r, sz * r]));
    const NB = OFF.length;
    for (const [cx, cz] of DIRS) OFF.push([cx * 10, cz * 10], [cx * 22, cz * 22]);
    const M = OFF.length;
    // Where each sample falls along an axis depends on that axis alone, so it is found once per column and row.
    const taps = (A, f, e, stride) => {
      const at = new Int32Array(A.length * M), w = new Float64Array(A.length * M), known = new Uint8Array(A.length);
      const fill = (i) => {
        if (known[i]) return;
        known[i] = 1;
        for (let s = 0; s < M; s++) {
          const p = A[i] + OFF[s][e], c = f(p);
          at[i * M + s] = c * stride;
          w[i * M + s] = Math.max(0, Math.min(1, (p - A[c]) / (A[c + 1] - A[c])));
        }
      };
      return { at, w, fill };
    };
    const TX = taps(X, fx, 0, 1), TZ = taps(Z, fz, 1, nx);
    const NRM = new Float32Array(N * 3), INFO = new Float32Array(N * 4);
    const shade = shader(X, Z, Y, up, used, TOP, TX, TZ, M, NB, RADII, SUN, rise, NRM, INFO);
    for (let j = 0; j < nz; j++) shade(j);

    const mat = material(THREE);
    const meshes = [];
    const map = new Int32Array(N).fill(-1);
    // Pieces, so that only those in view are drawn.
    const C = 4;
    const cut = (c, A, f, len) => (c === 0 ? 0 : c === C ? A.length - 1 : f(c === 1 ? INSET + 1 : c === C - 1 ? len - INSET - 1 : (len * c) / C));
    for (let cj = 0; cj < C; cj++) for (let ci = 0; ci < C; ci++) {
      if (ci > 0 && ci < C - 1 && cj > 0 && cj < C - 1) continue;
      const ia = cut(ci, X, fx, W), ib = cut(ci + 1, X, fx, W), ja = cut(cj, Z, fz, H), jb = cut(cj + 1, Z, fz, H);
      const idx = [], P = [], Nn = [], I = [], mine = [];
      const v = (k) => {
        if (map[k] < 0) {
          map[k] = mine.length; mine.push(k);
          P.push(X[k % nx], Y[k], Z[(k / nx) | 0]);
          Nn.push(NRM[k * 3], NRM[k * 3 + 1], NRM[k * 3 + 2]);
          I.push(INFO[k * 4], INFO[k * 4 + 1], INFO[k * 4 + 2], INFO[k * 4 + 3]);
        }
        return map[k];
      };
      for (let j = ja; j < jb; j++) for (let i = ia; i < ib; i++) {
        const k = j * nx + i;
        if (!live(k)) continue;
        const a = v(k), b = v(k + 1), c = v(k + nx), e = v(k + nx + 1);
        // Split along the diagonal that follows the form.
        if (Math.abs(Y[k] - Y[k + nx + 1]) < Math.abs(Y[k + 1] - Y[k + nx])) idx.push(a, c, e, a, e, b);
        else idx.push(a, c, b, b, c, e);
      }
      for (const k of mine) map[k] = -1;
      if (!idx.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
      geo.setAttribute('eInfo', new THREE.Float32BufferAttribute(I, 4));
      geo.setIndex(idx);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'escarp';
      mesh.matrixAutoUpdate = false;
      meshes.push(mesh);
    }
    return { meshes, mat };
  }

  D.FPEscarp = { build, layout, INSET, REACH };
})(typeof window !== 'undefined' ? window : globalThis);
