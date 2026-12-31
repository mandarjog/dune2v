/* global Dune2 */
/**
 * Battle damage on tanks still fighting in the ground view. Shell strikes, scorch and
 * soot are drawn inside the armor shader of js/fp/armor.js, so no geometry is touched
 * and no shader is compiled on the first hit. A damaged tank gets its own copies of the
 * armor material, which carry where its strikes are. Smoke grows with the damage.
 * The strikes are baked in assets/fp/ww1strike_arm.jpg: gouges, dished plate with blown
 * rivets, small punched holes and, near destruction, one or two larger breaks.
 * Purely visual.
 */
(function (global) {
  const D = (global.Dune2 = global.Dune2 || {});

  const SLOTS = 12; // strikes one tank can carry
  const HULL = 8; // of those, strikes from lost health
  const KEEP = 4; // painted numbers kept clear
  const SMOKE_FROM = 0.25;
  // How far an opening reaches from its center, in strike radii, at its widest: gouge, dish, punch, break.
  const REACH = [0.16, 0.16, 0.15, 0.23];
  const BIG = 2; // larger breaks one tank may carry
  const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1]]; // outward x, z: right, left, front, rear

  const PARS = `
          uniform vec4 wdA[${SLOTS}]; uniform vec4 wdB[${SLOTS}]; uniform vec4 wdK[${KEEP}]; uniform vec4 wdS; uniform mat3 wdV;
          // Eight baked strikes: gouge, dished plate, four punched holes, two larger breaks.
          // Upper half: opening (0.5 on its edge), paint stripped, soot. Lower half: tilt, fresh steel.
          uniform sampler2D wdTex;
          vec3 wdGlow = vec3(0.0); vec3 wdTilt = vec3(0.0); float wdLit = 1.0;
          float wdH(float n) { return fract(sin(n * 91.345) * 47453.5453); }
          vec3 wdAt(vec2 p, float c, float low, float lod) {
            vec2 o = vec2(mod(c, 4.0), 3.0 - floor(c / 4.0) - low * 2.0);
            return textureLod(wdTex, (o + clamp(p * 0.5 + 0.5, 0.015, 0.985)) * 0.25, lod).rgb;
          }`;

  // wdS: x strikes in use, y how badly hurt, z how hot inside.
  // wdA: center and radius. wdB: outward normal, w = depth of the strike + 2 * (shape + 8 if mirrored), or 40 + depth on the running gear.
  const BODY = `
          if (wdS.x > 0.5 && kind != 6.0) {
            float wdPx = px;
            float wdKeep = 1.0;
            for (int i = 0; i < ${KEEP}; i++) {
              vec4 K = wdK[i];
              if (K.w <= 0.0) break;
              vec3 q = vP - K.xyz;
              wdKeep = min(wdKeep, mix(0.25, 1.0, smoothstep(K.w * 0.8, K.w * 2.4, length(q * vec3(1.0, 1.7, 1.0)) + mid * 1.2 + det2.r)));
            }
            float isMark = kind == 7.0 ? 1.0 : 0.0;
            float plateK = kind < 1.5 ? 1.0 : 0.0;
            float k = wdKeep * mix(1.0, 0.35, isMark);
            float metal = k * (1.0 - isMark) * (kind < 3.5 ? 1.0 : 0.3);
            float hoK = smoothstep(0.2, 0.3, k) * (1.0 - isMark) * plateK;
            vec3 wdEye = normalize(vViewPosition) * wdV;
            vec3 wdSun = vec3(0.0, 1.0, 0.0);
            #if NUM_DIR_LIGHTS > 0
            wdSun = directionalLights[0].direction * wdV;
            #endif
            float soot = 0.0, strip = 0.0, bare = 0.0, hole = 0.0, near_ = 0.0, lit = 1.0, shade = 1.0, thruK = 0.0;
            vec3 tilt = vec3(0.0), inC = vec3(0.0), glow = vec3(0.0);
            float grain = md.b * 1.5 + det.r;
            float afar = smoothstep(0.015, 0.06, wdPx); // scoured paint and bared steel hold up at fighting distance
            for (int i = 0; i < ${SLOTS}; i++) {
              if (float(i) >= wdS.x) break;
              vec4 A = wdA[i];
              vec3 q = (vP - A.xyz) / A.w;
              if (abs(q.x) > 1.5 || abs(q.z) > 1.5 || q.y > 2.6 || q.y < -1.4) continue;
              vec4 B = wdB[i];
              float gear = step(39.0, B.w);
              float off = dot(q, B.xyz);
              float face = dot(N0, B.xyz);
              float reach = (1.0 - smoothstep(0.6 + gear * 0.2, 1.2 + gear * 0.2, abs(off))) * mix(smoothstep(-0.5, 0.1, face), 1.0, gear * 0.7);
              if (reach <= 0.0) continue;
              vec3 T = vec3(B.z, 0.0, -B.x);
              vec2 p = vec2(dot(q, T), q.y);
              float code = floor((B.w - gear * 40.0) * 0.5 + 0.01);
              float deep = B.w - gear * 40.0 - code * 2.0;
              float c = mod(code, 8.0), mir = code > 7.5 ? -1.0 : 1.0;
              float seed = fract(dot(A.xyz, vec3(3.17, 7.31, 5.13))) * 40.0;
              float aa = clamp(wdPx / A.w, 0.002, 0.25);
              float lod = clamp(log2(aa * 128.0), 0.0, 4.0);
              // Smoke that breathed out of the break climbs the plate above it.
              float climb = smoothstep(0.35, 0.9, deep) * (1.0 - gear * 0.5);
              if (climb > 0.0 && p.y > -0.2) {
                float lean = (wdH(seed) - 0.5) * 0.25;
                float wid = 0.2 + 0.18 * max(p.y, 0.0);
                float run_ = textureLod(tWear, vec2(p.x * 0.3 + seed, p.y * 0.15 + seed * 0.3), 5.0).b - 0.3;
                float wob = textureLod(tWear, p * 0.2 + seed * 0.17, 4.5).b - 0.5;
                float pl = (1.0 - smoothstep(wid * 0.1, wid * 1.6, max(abs(p.x - lean * p.y) + wob * 0.4, 0.0))) * smoothstep(-0.2, 0.3, p.y) * (1.0 - smoothstep(0.7, 1.4, abs(p.x)));
                pl *= 1.0 - smoothstep(0.3, 1.2 + climb * 1.0, p.y - (run_ - 0.2) * 0.5 + wob);
                soot = max(soot, pl * climb * (0.7 + 0.2 * clamp(run_ * 2.0, 0.0, 1.0)) * reach * (1.0 - smoothstep(2.2, 2.6, p.y)));
              }
              vec2 pm = vec2(p.x * mir, p.y);
              // Soot spreads wider than the break itself.
              vec2 pso = pm * 0.85;
              if (abs(pso.x) < 1.0 && abs(pso.y) < 1.0) soot = max(soot, min(1.0, wdAt(pso, c, 0.0, max(lod - 0.2, 0.0)).b * 1.05) * reach * mix(1.0, 0.8, gear));
              if (abs(p.x) >= 1.0 || abs(p.y) >= 1.0) continue;
              vec3 M = wdAt(pm, c, 0.0, lod);
              vec3 L = wdAt(pm, c, 1.0, lod);
              float flat_ = reach * smoothstep(0.3, 0.6, face) * (1.0 - smoothstep(0.35, 0.7, abs(off)));
              if (gear > 0.5) {
                bare = max(bare, L.b * reach * 0.5);
                continue;
              }
              strip = max(strip, M.g * reach * smoothstep(0.0, 0.4, face) * (1.0 + afar * 0.2));
              bare = max(bare, L.b * flat_ * ((c < 0.5 ? 1.0 : 0.8) + afar * 0.5));
              near_ = max(near_, (1.0 - smoothstep(0.2, 0.7, length(p))) * deep * flat_);
              vec2 tl = (L.rg - 0.5) * 2.0 * vec2(mir, 1.0) * flat_ * (c < 0.5 ? 1.1 : 1.0);
              tilt += T * tl.x + vec3(0.0, tl.y, 0.0);
              // The rim of the dish keeps the sun off its near side.
              float ln = dot(wdSun, B.xyz);
              vec2 l2 = vec2(dot(wdSun, T), wdSun.y);
              lit = min(lit, 1.0 - 0.5 * clamp(-dot(tl, l2) * 1.8, 0.0, 1.0) * smoothstep(0.0, 0.3, ln));
              shade *= clamp(1.0 - length(tl) * 0.25, 0.75, 1.0);
              // The opening widens a little at range, never past the reach its spot was chosen for.
              float lim = c > 5.5 ? ${REACH[3]} : c > 1.5 ? ${REACH[2]} : ${REACH[1]};
              float e = min(0.04 + aa * 2.0, 0.12), th = 0.5 - afar * 0.08;
              float o = smoothstep(th - e, th + e, M.r) * (1.0 - smoothstep(lim - 0.02, lim, length(p))) * flat_;
              if (o > hole) {
                hole = o;
                vec2 ray = -vec2(dot(wdEye, T), wdEye.y) / max(dot(wdEye, B.xyz), 0.4);
                // Through the thickness of the plate: its broken edge shows all round, widest on the far side.
                vec2 p2 = p + (ray + vec2(0.0, -0.3)) * 0.03 / A.w;
                float back = wdAt(vec2(p2.x * mir, p2.y), c, 0.0, lod).r;
                float thru = c < 1.5 ? 0.85 : smoothstep(th + 0.02, th + 0.07, min(back, M.r - 0.02));
                float lipUp = clamp(0.5 - p.y / max(length(p), 1e-3) * 0.6, 0.0, 1.0);
                vec3 wall = vec3(0.14, 0.13, 0.12) * max(0.5, 0.8 + grain) * (0.5 + 0.8 * lipUp);
                // Behind it, the dim hull: a frame member close behind the plate and machinery further in.
                vec2 m = (p + ray * 0.12 / A.w) * A.w;
                float tw = wdH(seed + 1.0) < 0.5 ? 1.45 + (wdH(seed + 2.0) - 0.5) * 0.4 : (wdH(seed + 2.0) - 0.5) * 0.9;
                float gx = dot(m, vec2(cos(tw), sin(tw))) - (wdH(seed + 3.0) - 0.5) * 0.1;
                float rw = 0.004 + wdPx;
                float rib = 1.0 - smoothstep(0.018, 0.018 + rw, abs(gx));
                float bevel = clamp(gx / 0.018, -1.0, 1.0);
                vec2 far_ = (p + ray * 0.6 / A.w) * A.w;
                vec3 tx = textureLod(tWear, far_ * 1.3 + seed * 0.1, 1.0 + lod).rgb;
                float pipe = 1.0 - smoothstep(0.02, 0.03 + wdPx, abs(fract((far_.y + far_.x * 0.4) / 0.2 + seed) - 0.5) * 0.2);
                float pool = exp(-dot(far_ + vec2(0.0, 0.05), far_ + vec2(0.0, 0.05)) * 30.0);
                vec3 inside = vec3(0.02, 0.0175, 0.015) * (0.4 + tx.b * 1.2 + tx.r * 0.6) * (0.8 + pool * 1.2);
                inside = mix(inside, vec3(0.05, 0.042, 0.034) * (0.6 + tx.b), pipe * 0.7);
                inside = mix(inside, vec3(0.08, 0.072, 0.064) * (0.5 + 0.8 * (bevel * 0.5 + 0.5)) * (0.7 + tx.r * 0.6), rib * 0.9);
                inside *= mix(0.55, 1.0, smoothstep(th + 0.05, th + 0.3, back));
                inC = mix(wall, inside, thru);
                thruK = thru;
                // A low, broken glow of embers deep inside the worst breaks.
                float hot = wdS.z * smoothstep(0.75, 1.0, deep) * step(5.5, c);
                float em = smoothstep(0.0, -0.15, far_.y / A.w) * smoothstep(0.3, 0.8, textureLod(tWear, far_ * 0.8 + seed * 0.1, 4.0).b);
                glow = vec3(0.8, 0.16, 0.02) * em * em * hot * thru * (1.0 - rib) * 0.12;
              }
            }
            // Soot gathered high on a badly hurt hull, in rising streaks.
            float film = 0.0;
            if (wdS.y > 0.35) {
              float st_ = textureLod(tWear, vec2(wp.x * 0.2, wp.y * 0.08), 4.0).b - 0.3;
              film = smoothstep(0.35, 0.95, wdS.y) * smoothstep(-0.02, 0.1, broad + mid * 0.6 + (height - 1.5) * 0.04 + (st_ - 0.2) * 0.06) * 0.35;
            }
            // Paint blistered and browned around the burn, then stripped to scorched steel.
            float sk = clamp(max(soot, film), 0.0, 1.0) * k;
            col = mix(col, col * vec3(0.68, 0.56, 0.47), smoothstep(0.02, 0.5, soot) * 0.6 * k);
            float sp = smoothstep(0.25 - kFar * 0.2, 0.75 + kFar * 0.2, strip) * metal * plateK;
            vec3 scale_ = mix(vec3(0.095, 0.088, 0.082), vec3(0.105, 0.07, 0.05), clamp(0.4 + mid * 3.0 + det2.r * 2.0, 0.0, 1.0)) * max(0.4, 0.6 + wr.r * 0.8 + grain * 0.8);
            col = mix(col, scale_ * (1.0 + afar * 0.35), sp * 0.8);
            kR = mix(kR, 0.6, sp); kM = mix(kM, 0.25, sp); kSpec = mix(kSpec, 1.0, sp);
            vec3 char_ = vec3(0.016, 0.014, 0.013) * max(0.3, 1.0 + det.r * 1.5 + md.b) + col * 0.06;
            float skc = sk * mix(0.9, 0.6 - afar * 0.25, sp);
            col = mix(col, char_, skc);
            kR = mix(kR, 0.92, skc); kM *= 1.0 - skc; kGl *= 1.0 - skc * 0.7; kSpec = mix(kSpec, 0.7, skc);
            // Seams sprung open near a heavy strike.
            float sprung = smoothstep(0.35, 0.7, seam + (wr.r - 0.5) * 0.5) * smoothstep(0.2, 0.7, near_) * hoK * (1.0 - kFar);
            col *= 1.0 - sprung * 0.75;
            // Fresh steel where the shell scored the plate or broke it.
            float st = clamp(bare, 0.0, 1.0) * metal * (1.0 - sk * 0.3);
            col = mix(col, vec3(0.22, 0.21, 0.2) * max(0.5, 1.0 + grain * 0.8), st * 0.75);
            kR = mix(kR, 0.5, st); kM = mix(kM, 0.45, st); kGl = mix(kGl, 1.0, st);
            // Faces turned to the sky take more of its light, so the bent plate reads in shade too.
            float bent = clamp(length(tilt), 0.0, 1.0) * k;
            col *= clamp(1.0 + (tilt.y + (tilt.x + tilt.z) * 0.3) * k * 0.5, 0.6, 1.3);
            kO *= mix(1.0, shade, k);
            wdLit = mix(1.0, lit, k);
            float ho = hole * hoK;
            col = mix(col, inC, ho);
            kR = mix(kR, 0.9, ho); kM *= 1.0 - ho; kGl *= 1.0 - ho * 0.9; kN *= 1.0 - max(ho, bent * 0.5); kSpec *= 1.0 - ho;
            kBend *= 1.0 - ho;
            wdLit *= 1.0 - ho * (0.4 + 0.4 * thruK); kO *= 1.0 - ho * thruK * 0.2;
            wdTilt = tilt * k * (1.0 - ho) * (1.0 - isMark);
            wdGlow = glow * ho;
          }`;
  const NORMAL = `
           if (wdS.x > 0.5) normal = normalize(normal + wdV * wdTilt);`;
  const LIGHT = '\nreflectedLight.directDiffuse *= wdLit; reflectedLight.directSpecular *= wdLit;';
  // wdG: side, z, half length and top of the stretch of track blown away.
  const VPARS = '\nuniform vec4 wdG;';
  const VBODY = `
           if (wdG.z > 0.0 && run.w > 0.5 && run.w < 1.5 && position.x * wdG.x > 0.0 && runTo.y < wdG.w && abs(runTo.x - wdG.y) < wdG.z) transformed = vec3(position.x, runTo.y, runTo.x);`;
  const GLOW = '\ntotalEmissiveRadiance += wdGlow;';

  // ---------- carried onto the wreck ----------
  // The same strikes stay on the hull after js/fp/scorch.js takes it over.
  const WRECK_PARS = `
          uniform vec4 wdA[${SLOTS}]; uniform vec4 wdB[${SLOTS}]; uniform float wdCount; uniform sampler2D wdTex;
          vec3 wdAt(vec2 p, float c, float low, float lod) {
            vec2 o = vec2(mod(c, 4.0), 3.0 - floor(c / 4.0) - low * 2.0);
            return textureLod(wdTex, (o + clamp(p * 0.5 + 0.5, 0.015, 0.985)) * 0.25, lod).rgb;
          }`;
  const WRECK = `
          if (wdCount > 0.5 && !loose && kind < 3.5) {
            float wSoot = 0.0, wStrip = 0.0, wHole = 0.0, wLow = 0.0, wSky = 0.0;
            for (int i = 0; i < ${SLOTS}; i++) {
              if (float(i) >= wdCount) break;
              vec4 A = wdA[i];
              vec3 d = (vH - A.xyz) / A.w;
              if (abs(d.x) > 1.5 || abs(d.z) > 1.5 || d.y > 2.4 || d.y < -1.4) continue;
              vec4 B = wdB[i];
              float off = abs(dot(d, B.xyz)), face = dot(HN, B.xyz);
              float reach = (1.0 - smoothstep(0.6, 1.2, off)) * smoothstep(-0.5, 0.1, face);
              if (reach <= 0.0) continue;
              vec2 p = vec2(d.x * B.z - d.z * B.x, d.y);
              float code = floor(B.w * 0.5 + 0.01), deep = B.w - code * 2.0, c = mod(code, 8.0), mir = code > 7.5 ? -1.0 : 1.0;
              float climb = smoothstep(0.35, 0.9, deep);
              wSoot = max(wSoot, kFan(p, 0.3, lick - 0.5) * climb * 0.8 * reach * (1.0 - smoothstep(1.6, 2.4, p.y)) * (1.0 - smoothstep(0.8, 1.4, abs(p.x))));
              float e = clamp(px / A.w, 0.002, 0.25), lod = clamp(log2(e * 128.0), 0.0, 4.0);
              vec2 pm = vec2(p.x * mir, p.y), pso = pm * 0.85;
              if (abs(pso.x) < 1.0 && abs(pso.y) < 1.0) wSoot = max(wSoot, min(1.0, wdAt(pso, c, 0.0, max(lod - 0.3, 0.0)).b * 1.05) * reach);
              if (abs(p.x) >= 1.0 || abs(p.y) >= 1.0) continue;
              vec3 M = wdAt(pm, c, 0.0, lod);
              wStrip = max(wStrip, M.g * reach * smoothstep(0.0, 0.4, face));
              float on = reach * smoothstep(0.3, 0.6, face) * (1.0 - smoothstep(0.35, 0.7, off)) * (1.0 - inHole);
              float lim = c > 5.5 ? ${REACH[3]} : c > 1.5 ? ${REACH[2]} : ${REACH[1]}, we = min(0.04 + e * 2.0, 0.12);
              float o = smoothstep(0.5 - we - kFar * 0.06, 0.5 + we - kFar * 0.06, M.r) * (1.0 - smoothstep(lim - 0.02, lim, length(p))) * on * (kind < 1.5 ? 1.0 : 0.0);
              if (o > wHole) { wHole = o; wLow = c > 5.5 ? clamp(0.5 - p.y * 5.0, 0.0, 1.0) : 0.0; }
              wSky += (wdAt(pm, c, 1.0, lod).g - 0.5) * 2.0 * on;
            }
            float sp = smoothstep(0.35 - kFar * 0.3, 0.65 + kFar * 0.3, wStrip) * (kind < 1.5 ? 1.0 : 0.0) * (1.0 - burnt);
            col = mix(col, vec3(0.11, 0.09, 0.078) * grain, sp * 0.85);
            float ws = wSoot * mix(0.9, 0.5, sp) * mix(1.0, 0.6, burnt);
            col = mix(col, vec3(0.016, 0.014, 0.013) * grain + col * 0.06, ws);
            kR = mix(kR, 0.92, ws); kM *= 1.0 - ws; kGl *= 1.0 - ws * 0.6;
            col *= clamp(1.0 + wSky * 0.5, 0.6, 1.3);
            col = mix(col, vec3(0.016, 0.014, 0.013), wHole);
            kR = mix(kR, 1.0, wHole); kM *= 1.0 - wHole; kGl *= 1.0 - wHole; kN *= 1.0 - wHole; kO *= 1.0 - wHole * 0.8;
            // Fire shows through the wider breaks while it lasts.
            float fl = clamp((b2 - 0.85 + wLow * 0.5 + (wr.b - 0.5) * 0.6) * 1.8, 0.0, 1.0) * heatIn * smoothstep(0.3, 2.0, scAge.x) * step(0.001, wLow);
            kGlow += mix(vec3(0.6, 0.08, 0.01), vec3(1.3, 0.36, 0.05), fl) * fl * wHole * 0.7;
          }`;

  function wreckUniforms(U) {
    const T = D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.ww1strike;
    U.wdA = { value: new Float32Array(SLOTS * 4) }; U.wdB = { value: new Float32Array(SLOTS * 4) }; U.wdCount = { value: 0 };
    U.wdTex = { value: (T && T.arm) || (U.tWear && U.tWear.value) || null };
  }

  /** What a tank about to be wrecked carries: the strikes on its hull and the lay of its paint. */
  function bequest(obj) {
    const W = obj.wounds;
    if (!W) return null;
    const h = W.hosts[0], mesh = h.H.lod.levels[0].object, m = mesh.material;
    if (mesh.onBeforeRender && m.userData.vary) mesh.onBeforeRender(null, null, null, null, m);
    const v = m.userData.vary && m.userData.vary.value;
    const A = new Float32Array(SLOTS * 4), B = new Float32Array(SLOTS * 4);
    let n = 0;
    for (let i = 0; i < h.U.S[0]; i++) {
      if (h.U.B[i * 4 + 3] >= 40 || h.U.A[i * 4 + 1] < -1e3) continue; // the running gear breaks up on its own
      A.set(h.U.A.subarray(i * 4, i * 4 + 4), n * 4); B.set(h.U.B.subarray(i * 4, i * 4 + 4), n * 4); n++;
    }
    return { A, B, n, paint: v ? [v.x, v.y] : null };
  }

  /** Hand that on to a wreck's uniforms. */
  function inherit(U, left) {
    if (!U.wdCount) return;
    U.wdCount.value = left ? left.n : 0;
    if (!left) return;
    U.wdA.value.set(left.A); U.wdB.value.set(left.B);
    if (left.paint) { U.charSeed.value.x = left.paint[0]; U.charSeed.value.y = left.paint[1]; }
  }

  let NONE = null;
  const blank = () => ({ A: new Float32Array(SLOTS * 4), B: new Float32Array(SLOTS * 4), K: new Float32Array(KEEP * 4), S: [0, 0, 0, 0], G: [0, 0, 0, 0], V: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
  /** Uniforms for an armor material; without `W` they draw no damage. */
  function uniforms(U, W) {
    const w = W || NONE || (NONE = blank());
    U.wdA = { value: w.A }; U.wdB = { value: w.B }; U.wdK = { value: w.K }; U.wdS = { value: w.S }; U.wdV = { value: w.V }; U.wdG = { value: w.G };
    const T = D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.ww1strike;
    U.wdTex = { value: (T && T.arm) || (U.tWear && U.tWear.value) || null };
    return U;
  }

  function rng(seed) {
    let s = (Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9) >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  // ---------- where a model can be struck ----------
  const surveys = new Map();
  const CELL = 0.15;

  /** The armored parts of a model: the hull, then the body of each mount. */
  function hostsOf(obj) {
    const out = [{ t: null, lod: obj.children[0], at: [0, 0, 0] }];
    for (const m of D.FPWW1.mounts(obj)) {
      const lod = m.t.children.find((c) => c.isLOD);
      if (lod) out.push({ t: m.t, lod, at: m.t.position.toArray(), free: !m.arc, gun: [m.gun.position.x, m.gun.position.y, m.z] });
    }
    return out;
  }

  // Surveys worked out ahead of need (js/fp/newmodels.js), used only if they were made from the same hull.
  const ahead = new Map();
  const aheadStats = { used: 0, missed: 0 };
  const DIST = [];
  for (let dv = -5; dv <= 5; dv++) for (let du = -5; du <= 5; du++) DIST.push(Math.hypot(du, dv) * CELL);
  function trackOf(obj) {
    const track = { z0: 1e9, z1: -1e9, top: 0 }, run = obj.children[0].levels[0].object.geometry.attributes.run;
    if (run) for (let i = 0, A = run.array; i < A.length; i += 4) if (A[i + 3] === 1) { track.z0 = Math.min(track.z0, A[i]); track.z1 = Math.max(track.z1, A[i]); track.top = Math.max(track.top, A[i + 1]); }
    return track;
  }
  function madeFrom(obj, marks) {
    const geos = hostsOf(obj).map((H) => { const g = H.lod.levels[H.lod.levels.length - 1].object.geometry; return (D.FPTankKit && D.FPTankKit.plain(g)) || g; });
    const pose = D.FPWW1.mounts(obj).map((m) => [m.t.position.x, m.t.position.y, m.t.position.z, m.arc ? [m.arc[0], m.arc[1], m.gun.position.y, m.z, m.reach].join() : ''].join()).join(';');
    return { geos, pose, marks, track: trackOf(obj) };
  }
  function same(a, b) {
    return a.marks === b.marks && a.pose === b.pose && a.geos.length === b.geos.length && a.geos.every((g, i) => g === b.geos[i]) &&
      a.track.z0 === b.track.z0 && a.track.z1 === b.track.z1 && a.track.top === b.track.top;
  }
  function survey(obj, marks) {
    const key = obj.userData.key;
    if (surveys.has(key)) return surveys.get(key);
    let job = null;
    const A = ahead.get(key);
    if (A) {
      ahead.delete(key);
      try {
        if (same(A.from, madeFrom(obj, marks))) {
          aheadStats.used++;
          if (A.R) { surveys.set(key, A.R); return A.R; }
          job = A.job;
        } else aheadStats.missed++;
      } catch (e) { job = null; }
    }
    if (!job) return surveyNow(obj, marks);
    let s;
    try {
      do s = job.next(); while (!s.done);
    } catch (e) { return surveyNow(obj, marks); }
    surveys.set(key, s.value);
    return s.value;
  }
  /** The same survey in one go. It stays a plain function, which runs faster than the generator. */
  function surveyNow(obj, marks) {
    const U = obj.userData, key = U.key;
    if (surveys.has(key)) return surveys.get(key);
    const hosts = hostsOf(obj);
    const keep = [];
    const turret = hosts.findIndex((h) => h.t && h.t.name === 'turret');
    for (const s of marks || []) {
      const e = s.m.elements, h = s.host ? turret : 0;
      if (h < 0) continue;
      const o = hosts[h].at;
      keep.push({ h, p: [e[12], e[13], e[14]], w: [e[12] + o[0], e[13] + o[1], e[14] + o[2]], r: Math.max(0.3, Math.max(s.w, s.h) * 0.55) });
    }
    const ext = Math.max(U.len || 6, (U.half || 2) * 2) * 0.5 + 1.5, top = (U.height || 3) + 1;
    const nu = Math.ceil((ext * 2) / CELL), nv = Math.ceil(top / CELL);
    const G = SIDES.map(() => ({ d: new Float32Array(nu * nv).fill(-1e9), k: new Int8Array(nu * nv).fill(-1), h: new Int8Array(nu * nv), f: new Float32Array(nu * nv) }));
    const track = { z0: 1e9, z1: -1e9, top: 0 };
    hosts.forEach((H, hi) => {
      const g0 = H.lod.levels[H.lod.levels.length - 1].object.geometry, g = (D.FPTankKit && D.FPTankKit.plain(g0)) || g0, A = g.attributes;
      if (!A.surf || g.index) return;
      const P = A.position.array, S = A.surf.array, o = H.at;
      for (let i = 0, n = P.length / 3; i < n; i += 3) {
        const kind = Math.round(S[i * 4]);
        const a = [P[i * 3] + o[0], P[i * 3 + 1] + o[1], P[i * 3 + 2] + o[2]];
        const b = [P[i * 3 + 3] + o[0], P[i * 3 + 4] + o[1], P[i * 3 + 5] + o[2]];
        const c = [P[i * 3 + 6] + o[0], P[i * 3 + 7] + o[1], P[i * 3 + 8] + o[2]];
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nrm = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], nl = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1;
        for (let s = 0; s < 4; s++) {
          const ax = s < 2 ? 0 : 2, ua = 2 - ax, sg = SIDES[s][0] + SIDES[s][1];
          const au = (a[ua] + ext) / CELL, av = a[1] / CELL, bu = (b[ua] + ext) / CELL, bv = b[1] / CELL, cu = (c[ua] + ext) / CELL, cv = c[1] / CELL;
          const det = (bu - au) * (cv - av) - (cu - au) * (bv - av);
          if (Math.abs(det) < 1e-4) continue;
          const u0 = Math.max(0, Math.floor(Math.min(au, bu, cu))), u1 = Math.min(nu - 1, Math.ceil(Math.max(au, bu, cu)));
          const v0 = Math.max(0, Math.floor(Math.min(av, bv, cv))), v1 = Math.min(nv - 1, Math.ceil(Math.max(av, bv, cv)));
          const g2 = G[s];
          for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
            const x = u + 0.5 - au, y = v + 0.5 - av;
            const wb = (x * (cv - av) - (cu - au) * y) / det, wc = ((bu - au) * y - x * (bv - av)) / det, wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            const d = (a[ax] * wa + b[ax] * wb + c[ax] * wc) * sg, j = v * nu + u;
            if (d > g2.d[j]) { g2.d[j] = d; g2.k[j] = kind; g2.h[j] = hi; g2.f[j] = Math.abs(nrm[ax]) / nl; }
          }
        }
      }
    });
    // Thin fittings such as fixed guns can slip between samples: mark the cells their corners fall in.
    hosts.forEach((H) => {
      const g0 = H.lod.levels[H.lod.levels.length - 1].object.geometry, g = (D.FPTankKit && D.FPTankKit.plain(g0)) || g0, A = g.attributes;
      if (!A.surf || g.index) return;
      const P = A.position.array, S = A.surf.array, o = H.at, w = [0, 0, 0];
      for (let i = 0, n = P.length / 3; i < n; i++) {
        const kind = Math.round(S[i * 4]);
        if (kind !== 2 && kind !== 6) continue;
        w[0] = P[i * 3] + o[0]; w[1] = P[i * 3 + 1] + o[1]; w[2] = P[i * 3 + 2] + o[2];
        const v = Math.floor(w[1] / CELL);
        if (v < 0 || v >= nv) continue;
        for (let s = 0; s < 4; s++) {
          const ax = s < 2 ? 0 : 2, u = Math.floor((w[2 - ax] + ext) / CELL);
          if (u < 0 || u >= nu) continue;
          const j = v * nu + u, d = w[ax] * (SIDES[s][0] + SIDES[s][1]);
          if (G[s].k[j] >= 0 && G[s].k[j] <= 1 && d > G[s].d[j] - 0.03) G[s].f[j] = 0;
        }
      }
    });
    const run = hosts[0].lod.levels[0].object.geometry.attributes.run;
    if (run) for (let i = 0, A = run.array; i < A.length; i += 4) if (A[i + 3] === 1) { track.z0 = Math.min(track.z0, A[i]); track.z1 = Math.max(track.z1, A[i]); track.top = Math.max(track.top, A[i + 1]); }
    if (track.z0 > track.z1) Object.assign(track, { z0: -(U.len || 6) * 0.4, z1: (U.len || 6) * 0.4, top: 0.9 });
    const at = (s, u, v) => {
      const d = G[s].d[v * nu + u] * (SIDES[s][0] + SIDES[s][1]), w = (u + 0.5) * CELL - ext, y = (v + 0.5) * CELL;
      return s < 2 ? [d, y, w] : [w, y, d];
    };
    // Where guns sit and swing, in the model's frame: hull plate there takes no opening.
    const guns = [];
    for (const m of D.FPWW1.mounts(obj)) {
      const o = m.t.position, g = m.gun.position, len = Math.abs(m.z) + (m.reach || 1);
      if (!m.arc) continue;
      guns.push({ p: [o.x, o.y + g.y, o.z], r: 0.7 });
      for (let i = -2; i <= 2; i++) {
        const yaw = m.arc[0] + (m.arc[1] * i) / 2, dx = -Math.sin(yaw), dz = -Math.cos(yaw);
        for (let t = 0.4; t <= len; t += 0.4) guns.push({ p: [o.x + dx * t, o.y + g.y, o.z + dz * t], r: 0.3 });
      }
    }
    const size = Math.max(0.7, Math.min(1.15, (U.len || 6) / 7));
    const SPAN = 5;
    const spots = SIDES.map((_, s) => {
      const g = G[s], good = [], any = [], ua = s < 2 ? 2 : 0, ax = 2 - ua, sg = SIDES[s][0] + SIDES[s][1];
      const near = guns.filter((G2) => G2.p[ax] * sg > -0.5);
      for (let v = 3; v < nv - 2; v++) for (let u = 2; u < nu - 2; u++) {
        const j = v * nu + u;
        if (g.k[j] < 0 || g.k[j] > 1 || g.f[j] < 0.75) continue;
        const h = g.h[j], H = hosts[h];
        if (h && !H.free) continue; // mantlets and ball mounts
        const p = at(s, u, v);
        // Radius of solid plate around this spot, clear of outline, openings, fittings and guns.
        let fit = SPAN * CELL, room = 0;
        for (let dv = -SPAN; dv <= SPAN; dv++) for (let du = -SPAN; du <= SPAN; du++) {
          const dist = Math.hypot(du, dv) * CELL;
          if (dist > SPAN * CELL + 0.2) continue;
          const uu = u + du, vv = v + dv;
          let ok = uu >= 0 && vv >= 0 && uu < nu && vv < nv;
          if (ok) {
            const q = vv * nu + uu;
            ok = g.k[q] >= 0 && g.k[q] <= 1 && g.h[q] === h && g.f[q] > 0.6 && Math.abs(g.d[q] - g.d[j]) < 0.07 + dist * 0.45;
          }
          if (ok) room++; else fit = Math.min(fit, dist - CELL * 0.75);
        }
        for (const K of keep) fit = Math.min(fit, Math.hypot(K.w[0] - p[0], K.w[1] - p[1], K.w[2] - p[2]) - K.r - 0.15);
        if (h) {
          // Clear of the turret's own gun and the plate it comes through.
          const gx = p[0] - H.at[0] - H.gun[0], gy = p[1] - H.at[1] - H.gun[1], gz = p[2] - H.at[2] - H.gun[2];
          fit = Math.min(fit, Math.hypot(gx, gy, Math.max(0, gz)) - 0.45);
        } else {
          for (const G2 of near) {
            if ((G2.p[ax] - p[ax]) * sg < -0.5) continue;
            fit = Math.min(fit, Math.hypot(G2.p[ua] - p[ua], G2.p[1] - p[1]) - G2.r);
          }
        }
        const spot = { s, h, p, room, fit };
        if (fit >= REACH[2] * size * 1.15 + 0.05) good.push(spot);
        else if (fit >= 0.02 && room > 20) any.push(spot);
      }
      // Where plate is scarce, take what can still hold a small punched hole before bare corners.
      const some = good.concat(any.filter((c) => c.fit >= REACH[2] * size * 0.8));
      const L = good.length >= 12 ? good : some.length >= 6 ? some : good.concat(any);
      // Plate standing well out from the flank, such as a sponson, takes no larger break.
      if (s < 2 && L.length) {
        const out = L.map((c) => c.p[0] * sg).sort((a, b) => a - b)[L.length >> 1];
        for (const c of L) c.out = c.p[0] * sg > out + 0.4;
      }
      return L;
    });
    /** Depth of the outermost surface seen from side s at (along, y). */
    const surface = (s, w, y) => {
      const u = Math.floor((w + ext) / CELL), v = Math.floor(y / CELL);
      let best = null, bd = 1e9;
      for (let dv = -3; dv <= 3; dv++) for (let du = -3; du <= 3; du++) {
        const uu = u + du, vv = v + dv;
        if (uu < 0 || vv < 0 || uu >= nu || vv >= nv || G[s].k[vv * nu + uu] < 0) continue;
        const d = du * du + dv * dv;
        if (d < bd) { bd = d; best = { p: at(s, uu, vv), h: G[s].h[vv * nu + uu] }; }
      }
      return best;
    };
    const R = { spots, keep, track, surface, top: U.height || 3, at: hosts.map((h) => h.at), size };
    surveys.set(key, R);
    return R;
  }
  /** Work on the survey of a model for about `ms` milliseconds. True once it is ready. */
  function prepare(obj, marks, ms) {
    const key = obj.userData.key;
    if (!key || !obj.children[0] || !obj.children[0].isLOD || surveys.has(key)) return true;
    let A = ahead.get(key);
    if (!A) ahead.set(key, (A = { from: madeFrom(obj, marks), job: surveying(obj, marks, true), R: null }));
    if (A.R) return true;
    const end = performance.now() + ms;
    try {
      for (;;) {
        const s = A.job.next();
        if (s.done) { A.R = s.value; A.job = null; return true; }
        if (performance.now() >= end) return false;
      }
    } catch (e) { ahead.delete(key); throw e; }
  }
  function* surveying(obj, marks, quick) {
    const U = obj.userData;
    const hosts = hostsOf(obj);
    const keep = [];
    const turret = hosts.findIndex((h) => h.t && h.t.name === 'turret');
    for (const s of marks || []) {
      const e = s.m.elements, h = s.host ? turret : 0;
      if (h < 0) continue;
      const o = hosts[h].at;
      keep.push({ h, p: [e[12], e[13], e[14]], w: [e[12] + o[0], e[13] + o[1], e[14] + o[2]], r: Math.max(0.3, Math.max(s.w, s.h) * 0.55) });
    }
    const ext = Math.max(U.len || 6, (U.half || 2) * 2) * 0.5 + 1.5, top = (U.height || 3) + 1;
    const nu = Math.ceil((ext * 2) / CELL), nv = Math.ceil(top / CELL);
    const G = SIDES.map(() => ({ d: new Float32Array(nu * nv).fill(-1e9), k: new Int8Array(nu * nv).fill(-1), h: new Int8Array(nu * nv), f: new Float32Array(nu * nv) }));
    const track = { z0: 1e9, z1: -1e9, top: 0 };
    for (let hi = 0; hi < hosts.length; hi++) {
      const H = hosts[hi];
      const g0 = H.lod.levels[H.lod.levels.length - 1].object.geometry, g = (D.FPTankKit && D.FPTankKit.plain(g0)) || g0, A = g.attributes;
      if (!A.surf || g.index) continue;
      const P = A.position.array, S = A.surf.array, o = H.at;
      for (let i = 0, n = P.length / 3; i < n; i += 3) {
        if (quick && (i & 511) === 0) yield;
        const kind = Math.round(S[i * 4]);
        const a = [P[i * 3] + o[0], P[i * 3 + 1] + o[1], P[i * 3 + 2] + o[2]];
        const b = [P[i * 3 + 3] + o[0], P[i * 3 + 4] + o[1], P[i * 3 + 5] + o[2]];
        const c = [P[i * 3 + 6] + o[0], P[i * 3 + 7] + o[1], P[i * 3 + 8] + o[2]];
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nrm = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], nl = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1;
        for (let s = 0; s < 4; s++) {
          const ax = s < 2 ? 0 : 2, ua = 2 - ax, sg = SIDES[s][0] + SIDES[s][1];
          const au = (a[ua] + ext) / CELL, av = a[1] / CELL, bu = (b[ua] + ext) / CELL, bv = b[1] / CELL, cu = (c[ua] + ext) / CELL, cv = c[1] / CELL;
          const det = (bu - au) * (cv - av) - (cu - au) * (bv - av);
          if (Math.abs(det) < 1e-4) continue;
          const u0 = Math.max(0, Math.floor(Math.min(au, bu, cu))), u1 = Math.min(nu - 1, Math.ceil(Math.max(au, bu, cu)));
          const v0 = Math.max(0, Math.floor(Math.min(av, bv, cv))), v1 = Math.min(nv - 1, Math.ceil(Math.max(av, bv, cv)));
          const g2 = G[s];
          for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
            const x = u + 0.5 - au, y = v + 0.5 - av;
            const wb = (x * (cv - av) - (cu - au) * y) / det, wc = ((bu - au) * y - x * (bv - av)) / det, wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            const d = (a[ax] * wa + b[ax] * wb + c[ax] * wc) * sg, j = v * nu + u;
            if (d > g2.d[j]) { g2.d[j] = d; g2.k[j] = kind; g2.h[j] = hi; g2.f[j] = Math.abs(nrm[ax]) / nl; }
          }
        }
      }
    }
    // Thin fittings such as fixed guns can slip between samples: mark the cells their corners fall in.
    for (const H of hosts) {
      const g0 = H.lod.levels[H.lod.levels.length - 1].object.geometry, g = (D.FPTankKit && D.FPTankKit.plain(g0)) || g0, A = g.attributes;
      if (!A.surf || g.index) continue;
      const P = A.position.array, S = A.surf.array, o = H.at, w = [0, 0, 0];
      for (let i = 0, n = P.length / 3; i < n; i++) {
        if (quick && (i & 2047) === 0) yield;
        const kind = Math.round(S[i * 4]);
        if (kind !== 2 && kind !== 6) continue;
        w[0] = P[i * 3] + o[0]; w[1] = P[i * 3 + 1] + o[1]; w[2] = P[i * 3 + 2] + o[2];
        const v = Math.floor(w[1] / CELL);
        if (v < 0 || v >= nv) continue;
        for (let s = 0; s < 4; s++) {
          const ax = s < 2 ? 0 : 2, u = Math.floor((w[2 - ax] + ext) / CELL);
          if (u < 0 || u >= nu) continue;
          const j = v * nu + u, d = w[ax] * (SIDES[s][0] + SIDES[s][1]);
          if (G[s].k[j] >= 0 && G[s].k[j] <= 1 && d > G[s].d[j] - 0.03) G[s].f[j] = 0;
        }
      }
    }
    const run = hosts[0].lod.levels[0].object.geometry.attributes.run;
    if (run) for (let i = 0, A = run.array; i < A.length; i += 4) if (A[i + 3] === 1) { track.z0 = Math.min(track.z0, A[i]); track.z1 = Math.max(track.z1, A[i]); track.top = Math.max(track.top, A[i + 1]); }
    if (track.z0 > track.z1) Object.assign(track, { z0: -(U.len || 6) * 0.4, z1: (U.len || 6) * 0.4, top: 0.9 });
    const at = (s, u, v) => {
      const d = G[s].d[v * nu + u] * (SIDES[s][0] + SIDES[s][1]), w = (u + 0.5) * CELL - ext, y = (v + 0.5) * CELL;
      return s < 2 ? [d, y, w] : [w, y, d];
    };
    // Where guns sit and swing, in the model's frame: hull plate there takes no opening.
    const guns = [];
    for (const m of D.FPWW1.mounts(obj)) {
      const o = m.t.position, g = m.gun.position, len = Math.abs(m.z) + (m.reach || 1);
      if (!m.arc) continue;
      guns.push({ p: [o.x, o.y + g.y, o.z], r: 0.7 });
      for (let i = -2; i <= 2; i++) {
        const yaw = m.arc[0] + (m.arc[1] * i) / 2, dx = -Math.sin(yaw), dz = -Math.cos(yaw);
        for (let t = 0.4; t <= len; t += 0.4) guns.push({ p: [o.x + dx * t, o.y + g.y, o.z + dz * t], r: 0.3 });
      }
    }
    const size = Math.max(0.7, Math.min(1.15, (U.len || 6) / 7));
    const SPAN = 5;
    const spots = [];
    for (let s = 0; s < SIDES.length; s++) {
      const g = G[s], good = [], any = [], ua = s < 2 ? 2 : 0, ax = 2 - ua, sg = SIDES[s][0] + SIDES[s][1];
      const near = guns.filter((G2) => G2.p[ax] * sg > -0.5);
      for (let v = 3; v < nv - 2; v++) for (let u = 2; u < nu - 2; u++) {
        if (quick && u === 2 && v % 3 === 0) yield;
        const j = v * nu + u;
        if (g.k[j] < 0 || g.k[j] > 1 || g.f[j] < 0.75) continue;
        const h = g.h[j], H = hosts[h];
        if (h && !H.free) continue; // mantlets and ball mounts
        const p = at(s, u, v);
        // Radius of solid plate around this spot, clear of outline, openings, fittings and guns.
        let fit = SPAN * CELL, room = 0;
        for (let dv = -SPAN; dv <= SPAN; dv++) for (let du = -SPAN; du <= SPAN; du++) {
          const dist = quick ? DIST[(dv + 5) * 11 + du + 5] : Math.hypot(du, dv) * CELL;
          if (dist > SPAN * CELL + 0.2) continue;
          const uu = u + du, vv = v + dv;
          let ok = uu >= 0 && vv >= 0 && uu < nu && vv < nv;
          if (ok) {
            const q = vv * nu + uu;
            ok = g.k[q] >= 0 && g.k[q] <= 1 && g.h[q] === h && g.f[q] > 0.6 && Math.abs(g.d[q] - g.d[j]) < 0.07 + dist * 0.45;
          }
          if (ok) room++; else fit = Math.min(fit, dist - CELL * 0.75);
        }
        for (const K of keep) fit = Math.min(fit, Math.hypot(K.w[0] - p[0], K.w[1] - p[1], K.w[2] - p[2]) - K.r - 0.15);
        if (h) {
          // Clear of the turret's own gun and the plate it comes through.
          const gx = p[0] - H.at[0] - H.gun[0], gy = p[1] - H.at[1] - H.gun[1], gz = p[2] - H.at[2] - H.gun[2];
          fit = Math.min(fit, Math.hypot(gx, gy, Math.max(0, gz)) - 0.45);
        } else {
          for (const G2 of near) {
            if ((G2.p[ax] - p[ax]) * sg < -0.5) continue;
            fit = Math.min(fit, Math.hypot(G2.p[ua] - p[ua], G2.p[1] - p[1]) - G2.r);
          }
        }
        const spot = { s, h, p, room, fit };
        if (fit >= REACH[2] * size * 1.15 + 0.05) good.push(spot);
        else if (fit >= 0.02 && room > 20) any.push(spot);
      }
      // Where plate is scarce, take what can still hold a small punched hole before bare corners.
      const some = good.concat(any.filter((c) => c.fit >= REACH[2] * size * 0.8));
      const L = good.length >= 12 ? good : some.length >= 6 ? some : good.concat(any);
      // Plate standing well out from the flank, such as a sponson, takes no larger break.
      if (s < 2 && L.length) {
        const out = L.map((c) => c.p[0] * sg).sort((a, b) => a - b)[L.length >> 1];
        for (const c of L) c.out = c.p[0] * sg > out + 0.4;
      }
      spots.push(L);
    }
    /** Depth of the outermost surface seen from side s at (along, y). */
    const surface = (s, w, y) => {
      const u = Math.floor((w + ext) / CELL), v = Math.floor(y / CELL);
      let best = null, bd = 1e9;
      for (let dv = -3; dv <= 3; dv++) for (let du = -3; du <= 3; du++) {
        const uu = u + du, vv = v + dv;
        if (uu < 0 || vv < 0 || uu >= nu || vv >= nv || G[s].k[vv * nu + uu] < 0) continue;
        const d = du * du + dv * dv;
        if (d < bd) { bd = d; best = { p: at(s, uu, vv), h: G[s].h[vv * nu + uu] }; }
      }
      return best;
    };
    return { spots, keep, track, surface, top: U.height || 3, at: hosts.map((h) => h.at), size };
  }

  // ---------- one tank's record ----------
  const records = new WeakMap(); // game -> unit id -> record
  function recordOf(game, id, key) {
    let M = records.get(game);
    if (!M) records.set(game, (M = new Map()));
    if (M.size > 300 && game.units) { const on = new Set(game.units.map((q) => q.id)); for (const k of M.keys()) if (!on.has(k)) M.delete(k); }
    let R = M.get(id);
    if (!R || R.key !== key) M.set(id, (R = { key, hull: [], gear: [], crew: null, rnd: rng(id * 31 + 7), made: 0, from: null }));
    return R;
  }

  /** How many strikes a tank that has lost `hurt` of its health shows. */
  const wanted = (hurt) => (hurt > 0.005 ? Math.min(HULL, 1 + Math.floor(hurt * 9)) : 0);
  /** Strength of the smoke, 0..1. */
  const smokiness = (hurt) => (hurt <= SMOKE_FROM ? 0 : Math.min(1, (hurt - SMOKE_FROM) / 0.7));

  const sideOf = (x, z) => (Math.abs(x) * 1.6 > Math.abs(z) ? (x > 0 ? 0 : 1) : z < 0 ? 2 : 3);
  const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  function choose(S, R, from, need) {
    if (from && from.spot && !from.used) { const c = from.spot; from.used = true; from.x = SIDES[c.s][0]; from.z = SIDES[c.s][1]; return c; }
    const taken = R.hull.concat(R.crew ? [R.crew] : []);
    let order;
    if (from && from.at) order = [sideOf(from.at[0], from.at[2] * 0.8)];
    else if (from) order = [sideOf(from.x, from.z)];
    else {
      // Spread around the hull, flanks and bow first.
      const turn = [0, 1, 2, 0, 1, 3, 0, 1, 2], flip = R.flip;
      order = [turn[R.made % turn.length]];
      if (flip && order[0] < 2) order[0] = 1 - order[0];
    }
    order = order.concat([0, 1, 2, 3]);
    for (const s of order) {
      const L = S.spots[s];
      if (!L.length) continue;
      let best = null, bs = -1e9;
      const aim = from && from.at && s === order[0] ? from.at : null;
      // Fire from a known side lands about the middle of it, where js/fp/gunfire.js bursts.
      let mid = null;
      if (from && !from.at && !from.used && s === order[0]) {
        const ua = s < 2 ? 2 : 0;
        let lo = 1e9, hi = -1e9;
        for (const c of L) { lo = Math.min(lo, c.p[ua]); hi = Math.max(hi, c.p[ua]); }
        mid = [0, S.top * (0.4 + R.rnd() * 0.2), 0];
        mid[ua] = (lo + hi) / 2 + (R.rnd() - 0.5) * 0.6 * (hi - lo);
        mid[2 - ua] = L[0].p[2 - ua];
      }
      const tries = aim || mid ? L.length : 16;
      for (let i = 0; i < tries; i++) {
        const c = L[aim || mid ? i : Math.floor(R.rnd() * L.length)];
        let room = 2.5;
        for (const t of taken) room = Math.min(room, gap(t.p, c.p));
        const tight = (c.fit < (need || 0.25) * S.size || (need > 0.35 && c.out) ? 1 : 0) + (c.h && c.s < 2 ? 0.3 : 0);
        const score = aim ? -gap(c.p, aim) - Math.max(0, 0.7 - room) * 3 : mid ? -gap(c.p, mid) - Math.max(0, 1.0 - room) * 3 - tight * 0.8 : Math.min(room, 1.9) + Math.min(c.fit, 0.6) * 1.5 + R.rnd() * 0.5 - tight;
        if (score > bs) { bs = score; best = c; }
      }
      if (best) return best;
    }
    return null;
  }

  const gradeOf = (shape) => { const c = shape % 8; return c < 2 ? c : c < 6 ? 2 : 3; };

  /** A strike of the wanted grade, or a lesser one where the plate around `c` is too narrow. */
  function strike(S, R, c, deep, grade, scale) {
    R.made++;
    let r = (1.0 + R.rnd() * 0.2) * S.size * (scale || 1);
    if (R.turn == null) R.turn = Math.floor(R.rnd() * 8);
    const n = R.turn++;
    if (grade === 3 && (c.out || c.fit < REACH[3] * r + 0.08)) grade = 2;
    if (grade > 0 && c.fit < REACH[grade] * r) {
      if (c.fit >= REACH[2] * r * 0.7) { grade = 2; r = c.fit / REACH[2]; } else grade = 0;
    }
    const cell = grade < 2 ? grade : grade === 2 ? 2 + (n % 4) : 6 + (n % 2);
    return { s: c.s, h: c.h, p: c.p, r, deep, gear: false, k: 0, fit: c.fit, shape: cell + ((n >> 2) % 2 ? 8 : 0) };
  }

  function gearStrike(S, R, id, n, from) {
    // The hull sags onto the side whose track is gone (see syncUnits in view.js).
    const side = id % 2 ? -1 : 1;
    const T = S.track, len = T.z1 - T.z0;
    let z = T.z0 + len * (n ? 0.12 : 0.5 + R.rnd() * 0.25);
    if (!n && from && from.at && Math.sign(from.at[0]) === side) z = Math.max(T.z0 + 0.4, Math.min(T.z1 - 0.4, from.at[2]));
    for (const g of R.gear) if (Math.abs(g.p[2] - z) < 1) z = T.z0 + len * 0.88;
    const y = Math.max(0.45, Math.min(n ? 0.9 : 0.7, T.top * 0.6));
    const s = side > 0 ? 0 : 1;
    const hit = S.surface(s, z, y);
    if (!hit) return null;
    return { s, h: 0, p: hit.p, r: 1.0 * S.size, deep: n ? 1 : 0.6, gear: true, k: 0, shape: 1 };
  }

  /** Bring a record in line with the unit. True if anything was added or dropped. */
  function settle(S, R, u, fresh) {
    const hurt = Math.max(0, Math.min(1, 1 - u.hp / u.hpMax));
    if (R.flip == null) R.flip = R.rnd() < 0.5;
    let changed = false;
    const from = R.from;
    R.from = null;
    const add = (w) => { if (w) { w.k = fresh ? 1 : 0; changed = true; } return w; };
    const gear = Math.min(2, u.trackHits || 0);
    while (R.gear.length < gear) { const w = add(gearStrike(S, R, u.id, R.gear.length, from)); if (!w) break; R.gear.push(w); }
    if (R.gear.length > gear) { R.gear.length = gear; changed = true; }
    const bigs = () => R.hull.reduce((n, w) => n + (gradeOf(w.shape) === 3 ? 1 : 0), R.crew && gradeOf(R.crew.shape) === 3 ? 1 : 0);
    if (u.critHits && !R.crew) { const c = choose(S, R, from, 0.3); if (c) R.crew = add(strike(S, R, c, 1, bigs() < BIG ? 3 : 2)); }
    else if (!u.critHits && R.crew) { R.crew = null; changed = true; }
    const want = Math.max(0, wanted(hurt) - R.gear.length - (R.crew ? 1 : 0));
    while (R.hull.length < want) {
      const i = R.hull.length, x = R.rnd();
      // Later strikes bite deeper; the plate breaks open only near destruction.
      const big = i >= 6 && bigs() < BIG;
      const grade = big ? 3 : i < 2 ? (x < 0.3 ? 0 : x < 0.55 ? 1 : 2) : x < 0.08 ? 0 : x < 0.38 ? 1 : 2;
      const c = choose(S, R, from, big ? 0.4 : 0.25);
      if (!c) break;
      R.hull.push(add(strike(S, R, c, big ? 1 : Math.min(0.9, 0.12 + i * 0.1 + R.rnd() * 0.3), grade)));
      if (from) { from.at = null; from.used = true; }
    }
    if (R.hull.length > want) { R.hull.length = want; changed = true; }
    return changed;
  }

  // ---------- drawing ----------
  const live = new Set();

  function dress(v, S, R) {
    const obj = v.obj, scheme = D.FPWW1.livery(obj.userData.nation).scheme;
    const W = { obj, S, R, hosts: [], hp: -1, gear: -1, crew: -1, hurt: -1, moving: true, puff: Math.random() * 0.2, puff2: 0, vent: null };
    hostsOf(obj).forEach((H, i) => {
      const U = blank();
      S.keep.filter((K) => K.h === i).slice(0, KEEP).forEach((K, j) => U.K.set([K.p[0], K.p[1], K.p[2], K.r], j * 4));
      const mat = D.FPArmor.material(Object.assign({}, scheme, { ground: true, wounds: U }));
      const host = { H, U, mat, base: H.lod.levels[0].object.material, run: null };
      if (host.base.userData.runBy) host.base = D.FPWW1.livery(obj.userData.nation).ground;
      const turn = (renderer, scene, camera, geometry, mesh) => {
        const e = mesh.modelViewMatrix.elements, V = U.V;
        V[0] = e[0]; V[1] = e[1]; V[2] = e[2]; V[3] = e[4]; V[4] = e[5]; V[5] = e[6]; V[6] = e[8]; V[7] = e[9]; V[8] = e[10];
      };
      mat.onBeforeRender = turn;
      host.turn = turn;
      for (const l of H.lod.levels) if (l.object.material === host.base) l.object.material = mat;
      W.hosts[i] = host;
    });
    W.gone = () => strip(obj);
    obj.addEventListener('removed', W.gone);
    obj.wounds = W;
    live.add(obj);
    return W;
  }

  /** Follow the hull onto the material its running tracks use. */
  function follow(W) {
    const h = W.hosts[0], mesh = h.H.lod.levels[0].object, m = mesh.material;
    if (m === h.mat || m === h.run || !m.userData.wounds) return;
    uniforms(m.userData.wounds, h.U);
    m.onBeforeRender = h.turn;
    h.run = m;
  }

  /** Take the damage off a model and free its materials. */
  function strip(obj) {
    const W = obj.wounds;
    if (!W) return;
    obj.wounds = null;
    live.delete(obj);
    obj.removeEventListener('removed', W.gone);
    for (const h of W.hosts) {
      for (const l of h.H.lod.levels) if (l.object.material === h.mat) l.object.material = h.base;
      h.mat.dispose();
    }
  }

  function fill(W, hurt, dt) {
    const R = W.R;
    let moving = false;
    const n = W.hosts.map(() => 0);
    const all = R.crew ? R.gear.concat([R.crew], R.hull) : R.gear.concat(R.hull);
    for (const w of all) {
      if (w.k < 1) { w.k = Math.min(1, w.k + dt * 6); moving = true; }
      const h = W.hosts[w.h];
      if (!h || n[w.h] >= SLOTS) continue;
      const o = h.H.at, j = n[w.h]++ * 4, d = SIDES[w.s];
      h.U.A[j] = w.p[0] - o[0]; h.U.A[j + 1] = w.p[1] - o[1]; h.U.A[j + 2] = w.p[2] - o[2]; h.U.A[j + 3] = w.r * (0.4 + 0.6 * w.k);
      h.U.B[j] = d[0]; h.U.B[j + 1] = 0; h.U.B[j + 2] = d[1]; h.U.B[j + 3] = w.deep + 2 * w.shape + (w.gear ? 40 : 0);
    }
    const heat = Math.max(R.crew ? 0.8 : 0, Math.max(0, Math.min(1, (hurt - 0.6) / 0.3)));
    W.hosts.forEach((h, i) => {
      // A part without strikes of its own still takes the film of soot.
      h.U.S[0] = n[i] || (hurt > 0.35 ? 1 : 0);
      if (!n[i]) { h.U.A[1] = -1e4; h.U.A[3] = 1; }
      h.U.S[1] = hurt;
      h.U.S[2] = heat;
    });
    const gone = R.gear[1], G = W.hosts[0].U.G;
    if (gone) { G[0] = gone.s ? -1 : 1; G[1] = gone.p[2]; G[2] = 0.6 * W.S.size; G[3] = W.S.track.top > 2 ? 1.3 : W.S.track.top + 0.2; } else G[2] = 0;
    W.hurt = hurt;
    W.moving = moving;
  }

  // ---------- where fire came from ----------
  const inbound = new Map(); // unit id -> { x, z, at, t }
  let clock = 0;

  /** Note the player's aimed shot at a unit; `at` is in that model's frame. */
  function aim(id, at) {
    if (!at) return;
    inbound.set(id, { at: [at.x, at.y, at.z], t: clock });
  }

  function watch(game, dt) {
    clock += dt;
    const L = game.projectiles;
    if (!L) return;
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      if (s.targetId == null || s.ground) continue;
      const was = inbound.get(s.targetId);
      if (was && was.at && clock - was.t < 4) continue;
      if (was && was.id === s.id) { was.t = clock; continue; }
      inbound.set(s.targetId, { id: s.id, x: s.x, y: s.y, t: clock });
    }
    if (inbound.size > 200) for (const [k, q] of inbound) if (clock - q.t > 5) inbound.delete(k);
  }

  function source(game, u, obj) {
    let q = inbound.get(u.id);
    if (q && clock - q.t > 4) q = null;
    if (q && q.at) { inbound.delete(u.id); return { at: q.at.slice() }; }
    let x, y;
    if (q) { x = q.x; y = q.y; inbound.delete(u.id); }
    else {
      for (const f of game.fx || []) if (f.type === 'tracer' && Math.abs(f.x1 - u.x) < 0.3 && Math.abs(f.y1 - u.y) < 0.3) { x = f.x0; y = f.y0; break; }
      if (x == null) return null;
    }
    const dx = x - u.x, dz = y - u.y, r = obj.rotation.y, c = Math.cos(r), s = Math.sin(r);
    return { x: dx * c - dz * s, z: dx * s + dz * c };
  }

  /**
   * Where a burst drawn by js/fp/gunfire.js should sit on hull view `v`: on the strike
   * this hit just left, when that lies toward the gun. `hit`, `fx`, `fz` in the model's frame.
   */
  function burstAt(v, hit, fx, fz) {
    const W = v && v.obj && v.obj.wounds;
    if (!W || !W.fresh) return hit;
    const w = W.fresh;
    W.fresh = null;
    if (clock - W.freshAt > 0.25) return hit;
    const d = SIDES[w.s];
    return d[0] * fx + d[1] * fz > 0.2 ? w.p : hit;
  }

  /**
   * The spot a strike would take on hull view `v` from direction (fx, fz) in its frame,
   * for a shell still in flight that will do about `dmg`. `others` are spots promised already.
   */
  function foresee(v, fx, fz, dmg, others, rnd) {
    const obj = v.obj, u = v.u;
    if (!u || !(u.hpMax > 0) || !obj.children || !obj.children[0] || !obj.children[0].isLOD || !obj.userData.key) return null;
    const W = obj.wounds;
    if (!W && !v.whole) return null;
    const R = W ? W.R : { hull: [], gear: [], crew: null, made: 0 };
    const n = R.hull.length + others.length, room = HULL - R.gear.length - (R.crew ? 1 : 0);
    // Other fire may land meanwhile, so any shell that could leave a strike is given its spot.
    if (!(dmg > 0) || R.hull.length >= room) return null;
    const S = W ? W.S : survey(obj, v.marks);
    const Q = { hull: R.hull.concat(others), crew: R.crew, rnd, made: R.made, flip: R.flip }, need = Math.min(n, room - 1) >= 6 ? 0.4 : 0.25;
    const faces = (s) => SIDES[s][0] * fx + SIDES[s][1] * fz;
    const first = sideOf(fx, fz);
    if (S.spots[first].length && faces(first) > 0.2) return choose(S, Q, { x: fx, z: fz }, need);
    // That side has no clear plate: take the other side turned to the gun.
    for (let s = 0; s < 4; s++) if (s !== first && S.spots[s].length && faces(s) > 0.2) return choose(S, Q, { x: SIDES[s][0], z: SIDES[s][1] }, need);
    return null;
  }

  function emit(fx, obj, p, k, ox, oz) {
    const r = obj.rotation.y, c = Math.cos(r), s = Math.sin(r), o = obj.position;
    fx.fume(o.x + p[0] * c + p[2] * s, o.y + p[1], o.z - p[0] * s + p[2] * c, k, (ox || 0) * c + (oz || 0) * s, -(ox || 0) * s + (oz || 0) * c);
  }

  /**
   * Each frame for a drawn tank in the ground view. Returns true when this has taken
   * over the tank's smoke.
   */
  function sync(game, u, v, dt, dist, isMe, fx) {
    const obj = v.obj;
    const hurt = Math.max(0, Math.min(1, 1 - u.hp / u.hpMax));
    let W = obj.wounds;
    if (!W && hurt <= 0.005 && !u.trackHits && !u.critHits) {
      v.whole = true;
      const M = records.get(game);
      if (M) M.delete(u.id);
      return false;
    }
    if (!obj.children[0] || !obj.children[0].isLOD || !obj.userData.key) return false;
    const gear = u.trackHits || 0, crew = u.critHits || 0;
    if (!W || W.hp !== u.hp || W.gear !== gear || W.crew !== crew) {
      const S = W ? W.S : survey(obj, v.marks);
      const known = records.has(game) && records.get(game).has(u.id);
      const R = W ? W.R : recordOf(game, u.id, obj.userData.key);
      if (!W) W = dress(v, S, R);
      const hitNow = W.hp < 0 ? v.whole : u.hp < W.hp || gear > W.gear || crew > W.crew;
      if (hitNow) { R.from = source(game, u, obj); const c = !(R.from && R.from.at) && D.FPShotLine && D.FPShotLine.claim(game, u, R.key); if (c) R.from = { spot: c.spot, x: SIDES[c.spot.s][0], z: SIDES[c.spot.s][1] }; }
      const had = R.hull.length, hadGear = R.gear.length, hadCrew = R.crew;
      settle(S, R, u, !v.whole && !known);
      if (hitNow) {
        W.fresh = (R.crew && !hadCrew ? R.crew : R.hull.length > had ? R.hull[had] : R.gear.length > hadGear ? R.gear[hadGear] : null) || null;
        W.freshAt = clock;
      }
      W.hp = u.hp; W.gear = gear; W.crew = crew; W.moving = true;
      v.whole = false;
      if (!R.hull.length && !R.gear.length && !R.crew) {
        strip(obj);
        records.get(game).delete(u.id);
        v.whole = true;
        return false;
      }
    }
    // Links are torn out one by one, which needs the material that knows each link.
    if (W.R.gear.length > 1 && !obj.running) D.FPWW1.run(obj, 0.001, 0, 1);
    follow(W);
    if (W.moving) fill(W, hurt, dt);
    if (isMe || !fx || !fx.fume) return false;

    if (dt > 0 && dist < 180) {
      // Many smoking tanks share the budget.
      const k = smokiness(hurt), far = (dist < 90 ? 1 : 0.5) / Math.max(1, live.size / 6);
      if (fx.plume && (k > 0 || W.R.gear.length)) fx.plume(W, v, crew ? 0 : k);
      if (k > 0 && !crew) {
        W.puff -= dt;
        if (W.puff <= 0) {
          W.puff = (0.32 - 0.16 * k) / far * (0.8 + Math.random() * 0.4);
          if (!W.vent) {
            const P = D.FPWreckFire && D.FPWreckFire.plan(obj);
            W.vent = P && P.vents[0] ? P.vents[0].at : [0, v.info.height * 0.75, v.info.len * 0.2];
          }
          emit(fx, obj, [W.vent[0], W.vent[1] + 0.15, W.vent[2]], k);
        }
      }
      // A wisp from a struck track, and from the deepest hole once the inside burns.
      const R = W.R;
      let w = R.gear[R.gear.length - 1], k2 = R.gear.length > 1 ? 0.3 : 0.12;
      if (!w && k > 0.55 && !crew && live.size <= 6) { for (const q of R.hull) if (!q.h && (!w || q.deep > w.deep)) w = q; k2 = k * 0.45; }
      if (w && dist < 90 && (W.puff2 -= dt) <= 0) {
        W.puff2 = 0.4 + Math.random() * 0.2;
        const d = SIDES[w.s];
        emit(fx, obj, [w.p[0] + d[0] * 0.6, w.p[1] + 0.1, w.p[2] + d[1] * 0.6], k2, d[0], d[1]);
      }
    }
    return !crew;
  }

  D.FPWounds = { WRECK_PARS, WRECK, wreckUniforms, bequest, inherit, PARS, VPARS, VBODY, BODY, NORMAL, GLOW, LIGHT, uniforms, sync, aim, burstAt, foresee, strip, watch, wanted, smokiness, survey, prepare, aheadStats, drop: () => ahead.clear(), live, REACH, gradeOf };
})(typeof window !== 'undefined' ? window : globalThis);
