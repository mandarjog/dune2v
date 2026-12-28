/* global Dune2 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  function softTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.3, 'rgba(255,255,255,0.6)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }

  /** Billowy smoke sprite: rgb holds fake lighting, alpha the density. */
  function smokeTexture(THREE) {
    const S = 128;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = (x - S / 2) / (S / 2);
        const dy = (y - S / 2) / (S / 2);
        const r = Math.hypot(dx, dy);
        const n = D.FPTerrain.fbm(x * 0.05, y * 0.05);
        const a = Math.max(0, Math.min(1, (1 - r) * 1.8 - (0.5 - n) * 1.6)) * Math.max(0, 1 - r * r);
        const l = Math.max(0.35, Math.min(1, 0.75 - dy * 0.35 + (n - 0.5) * 0.8));
        const i = (y * S + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = l * 255;
        img.data[i + 3] = a * 255;
      }
    }
    g.putImageData(img, 0, 0);
    return new THREE.CanvasTexture(c);
  }

  /** Fixed-size pool of point sprites with per-particle size, color and alpha. */
  function pool(THREE, scene, max, additive, tex) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(max * 3);
    const col = new Float32Array(max * 4);
    const size = new Float32Array(max * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('psize', new THREE.BufferAttribute(size, 2).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, scale: { value: 600 }, fogCol: { value: new THREE.Color() }, fogDen: { value: 0 } },
      vertexShader: `
        attribute vec4 pcolor; attribute vec2 psize; uniform float scale; uniform float fogDen;
        varying vec4 vColor; varying float vRot; varying float vFog;
        void main() {
          vColor = pcolor; vRot = psize.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = max(0.1, -mv.z);
          vFog = 1.0 - exp(-fogDen * fogDen * d * d);
          vColor.a *= smoothstep(0.5, 4.0, d);
          gl_PointSize = min(900.0, psize.x * scale / d);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform vec3 fogCol; varying vec4 vColor; varying float vRot; varying float vFog;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float c = cos(vRot), s = sin(vRot);
          vec4 t = texture2D(map, vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5);
          float a = t.a * vColor.a;
          if (a < 0.01) discard;
          gl_FragColor = vec4(mix(vColor.rgb * t.rgb, fogCol, vFog * ${additive ? '0.0' : '1.0'}), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = additive ? 3 : 2;
    scene.add(pts);
    const list = [];
    return {
      mat,
      spawn(p) {
        if (list.length >= max) list.shift();
        p.age = 0;
        p.rot = Math.random() * 6.28;
        p.spin = (Math.random() - 0.5) * 0.8;
        list.push(p);
      },
      update(dt) {
        let n = 0;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          p.age += dt;
          if (p.age >= p.life) continue;
          const drag = Math.exp(-(p.drag || 0) * dt);
          p.vx *= drag;
          p.vy = p.vy * drag - (p.grav || 0) * dt;
          p.vz *= drag;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const t = p.age / p.life;
          pos[n * 3] = p.x;
          pos[n * 3 + 1] = p.y;
          pos[n * 3 + 2] = p.z;
          const c0 = p.c0;
          const c1 = p.c1 || c0;
          col[n * 4] = c0[0] + (c1[0] - c0[0]) * t;
          col[n * 4 + 1] = c0[1] + (c1[1] - c0[1]) * t;
          col[n * 4 + 2] = c0[2] + (c1[2] - c0[2]) * t;
          const fadeIn = Math.min(1, t * 8);
          col[n * 4 + 3] = p.a * fadeIn * (1 - t);
          size[n * 2] = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
          size[n * 2 + 1] = p.rot + p.spin * p.age;
          list[n++] = p;
        }
        list.length = n;
        geo.setDrawRange(0, n);
        geo.attributes.position.needsUpdate = true;
        geo.attributes.pcolor.needsUpdate = true;
        geo.attributes.psize.needsUpdate = true;
      },
      clear() {
        list.length = 0;
        geo.setDrawRange(0, 0);
      },
    };
  }

  const rnd = (a) => (Math.random() - 0.5) * 2 * a;
  const FIRE = [3.2, 1.3, 0.3];
  const EMBER = [0.8, 0.12, 0.02];
  const SMOKE = [0.08, 0.07, 0.06];
  const SMOKE2 = [0.42, 0.36, 0.3];
  const DUST = [0.75, 0.52, 0.32];

  D.FPEffects = {
    create(THREE, scene) {
      const smoke = pool(THREE, scene, 3000, false, smokeTexture(THREE));
      const glow = pool(THREE, scene, 1500, true, softTexture(THREE));
      if (scene.fog) {
        smoke.mat.uniforms.fogCol.value.copy(scene.fog.color);
        smoke.mat.uniforms.fogDen.value = scene.fog.density;
      }

      const tracerGeo = new THREE.BoxGeometry(0.07, 0.07, 1);
      tracerGeo.translate(0, 0, -0.5);
      const tracerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 2.6, 0.8), toneMapped: false });
      const shellGeo = new THREE.SphereGeometry(0.18, 8, 6);
      const shellMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 3.5, 1.0), toneMapped: false });

      // Shockwave rings and lingering scorch marks.
      const waveGeo = new THREE.RingGeometry(0.8, 1, 48);
      waveGeo.rotateX(-Math.PI / 2);
      const waves = [];
      const scorchTex = softTexture(THREE);
      const scorchGeo = new THREE.PlaneGeometry(1, 1);
      scorchGeo.rotateX(-Math.PI / 2);
      const scorches = [];
      function scorch(p, s) {
        let m = scorches.length >= 40 ? scorches.shift() : null;
        if (!m) {
          m = new THREE.Mesh(
            scorchGeo,
            new THREE.MeshBasicMaterial({ map: scorchTex, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
          );
          scene.add(m);
        }
        m.position.set(p.x, p.y - 0.45, p.z);
        m.scale.setScalar(5 * s);
        m.userData.life = 30;
        scorches.push(m);
      }
      const tracers = [];
      const shells = new Map();

      const lights = [];
      for (let i = 0; i < 4; i++) {
        const l = new THREE.PointLight(0xffa040, 0, 40, 2);
        scene.add(l);
        lights.push({ l, life: 0, max: 1, peak: 0 });
      }
      let li = 0;
      function flash(p, peak, life) {
        const s = lights[li++ % lights.length];
        s.l.position.copy(p);
        s.life = s.max = life;
        s.peak = peak;
      }

      // Pebbles thrown up by vehicles on rocky ground.
      const PEBBLES = 160;
      const pebbleMesh = new THREE.InstancedMesh(
        new THREE.DodecahedronGeometry(1, 0),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }),
        PEBBLES
      );
      pebbleMesh.frustumCulled = false;
      pebbleMesh.count = 0;
      pebbleMesh.name = 'pebbles';
      const pc = new THREE.Color();
      for (let i = 0; i < PEBBLES; i++) {
        const l = 0.12 + Math.random() * 0.14;
        pebbleMesh.setColorAt(i, pc.setRGB(l, l * 0.72, l * 0.45));
      }
      scene.add(pebbleMesh);
      const pebbles = [];
      const pm = new THREE.Matrix4();
      const pq = new THREE.Quaternion();
      const pe = new THREE.Euler();
      const pp = new THREE.Vector3();
      const ps = new THREE.Vector3();

      function puff(P, x, y, z, o) {
        P.spawn(Object.assign({ x, y, z, vx: 0, vy: 0, vz: 0, a: 0.6, s0: 1, s1: 3, life: 1, c0: DUST }, o));
      }

      const api = {
        resize(h, fov) {
          const s = h / (2 * Math.tan((fov * Math.PI) / 360));
          smoke.mat.uniforms.scale.value = s;
          glow.mat.uniforms.scale.value = s;
        },

        dust(x, y, z, strength) {
          puff(smoke, x + rnd(1), y + 0.4, z + rnd(1), {
            vx: rnd(1) + 0.8, vy: 0.6 + Math.random(), vz: rnd(1) + 0.3,
            drag: 1.2, life: 1.6 + Math.random(), s0: 1.2, s1: 4 + strength * 3, a: 0.22 * strength,
          });
        },

        /** A spray of sand thrown from a track or wheel. */
        sandKick(x, y, z, vx, vz, k) {
          const n = 3 + Math.floor(Math.random() * 3 * k + 1);
          for (let i = 0; i < n; i++) {
            puff(smoke, x + rnd(0.3), y + 0.3, z + rnd(0.3), {
              vx: vx + rnd(1.5), vy: 4 + Math.random() * 4 * k, vz: vz + rnd(1.5),
              drag: 0.8, grav: 5, life: 0.8 + Math.random() * 0.6, s0: 0.6, s1: 2 + k, a: 0.6, c0: [DUST[0] * 1.15, DUST[1] * 1.15, DUST[2] * 1.15],
            });
          }
          for (let i = 0; i < 6; i++) {
            puff(smoke, x + rnd(0.3), y + 0.2, z + rnd(0.3), {
              vx: vx + rnd(2.5), vy: 5 + Math.random() * 5, vz: vz + rnd(2.5),
              grav: 14, life: 0.8, s0: 0.25, s1: 0.15, a: 0.9, c0: [DUST[0] * 0.8, DUST[1] * 0.8, DUST[2] * 0.8],
            });
          }
        },

        /**
         * Pebbles thrown from a track. Some arc back onto the hull and bounce off it;
         * onHit is called when one strikes the vehicle.
         */
        pebbles(x, y, z, vx, vz, k, hull, onHit) {
          const n = 3 + Math.floor(Math.random() * 5 * k + 1);
          for (let i = 0; i < n; i++) {
            if (pebbles.length >= PEBBLES) pebbles.shift();
            const b = {
              x: x + rnd(0.3), y: y + 0.3, z: z + rnd(0.3),
              vx: vx + rnd(2), vy: 5 + Math.random() * 4 * k, vz: vz + rnd(2),
              s: 0.04 + Math.random() * 0.05, life: 1.2, rot: Math.random() * 6, ground: y,
            };
            if (hull && i < 2 && Math.random() < 0.6) {
              // Aim this one at the hull so it lands on the armor.
              const t = 0.35 + Math.random() * 0.2;
              const tx = hull.x + rnd(1.2) + hull.vx * t;
              const tz = hull.z + rnd(1.2) + hull.vz * t;
              const ty = hull.y + 1.7 + Math.random() * 0.6;
              b.vx = (tx - b.x) / t;
              b.vz = (tz - b.z) / t;
              b.vy = (ty - b.y) / t + 0.5 * 18 * t;
              b.hitAt = t;
              b.onHit = onHit;
            }
            pebbles.push(b);
          }
          puff(smoke, x, y + 0.3, z, { vx, vy: 2.5, vz, drag: 1, life: 0.8, s0: 0.5, s1: 1.6, a: 0.25, c0: DUST });
        },

        muzzle(p, dir, kind) {
          const big = kind === 'shell';
          const n = big ? 8 : 2;
          for (let i = 0; i < n; i++) {
            const sp = (big ? 10 : 4) * Math.random();
            puff(glow, p.x, p.y, p.z, {
              vx: dir.x * sp + rnd(1.5), vy: dir.y * sp + rnd(1.5), vz: dir.z * sp + rnd(1.5),
              drag: 6, life: big ? 0.16 : 0.07, s0: big ? 1.6 : 0.5, s1: big ? 0.6 : 0.2, a: 1, c0: FIRE, c1: EMBER,
            });
          }
          if (big || kind === 'rocket') {
            for (let i = 0; i < (big ? 6 : 3); i++) {
              puff(smoke, p.x, p.y, p.z, {
                vx: dir.x * 3 + rnd(1.5), vy: 0.8 + rnd(0.5), vz: dir.z * 3 + rnd(1.5),
                drag: 2, life: 1.8, s0: 0.8, s1: big ? 4 : 2, a: 0.35, c0: SMOKE2,
              });
            }
            if (big) flash(p, 60, 0.12);
          }
        },

        tracer(a, b, kind) {
          const dist = a.distanceTo(b);
          if (dist < 0.5) return;
          const count = kind === 'bullet' ? 3 : 1;
          for (let i = 0; i < count; i++) {
            const m = new THREE.Mesh(tracerGeo, tracerMat);
            const end = b.clone();
            if (i) end.add(new THREE.Vector3(rnd(0.8), rnd(0.4), rnd(0.8)));
            m.position.copy(a);
            // Box is extended along -z, so orient with the same yaw helper plus pitch.
            const d = end.clone().sub(a).normalize();
            m.rotation.order = 'YXZ';
            m.rotation.y = D.FPFrame.yaw(D.FPFrame.facingFromDir(d.x, d.z));
            m.rotation.x = Math.asin(Math.max(-1, Math.min(1, d.y)));
            m.visible = false;
            scene.add(m);
            tracers.push({ m, a: a.clone(), b: end, t: -i * 0.07, dur: Math.max(0.06, dist / (kind === 'rocket' ? 60 : 260)), kind });
          }
        },

        impact(p, kind, heavy) {
          if (kind === 'bullet') {
            for (let i = 0; i < 3; i++) puff(smoke, p.x + rnd(0.6), p.y, p.z + rnd(0.6), { vy: 2, vx: rnd(1), vz: rnd(1), drag: 2, life: 0.7, s0: 0.3, s1: 1.2, a: 0.4 });
            puff(glow, p.x, p.y, p.z, { life: 0.08, s0: 0.6, s1: 0.2, a: 1, c0: FIRE });
            return;
          }
          api.explode(p, heavy ? 1.4 : kind === 'rocket' ? 0.6 : 0.9);
        },

        explode(p, s) {
          for (let i = 0; i < 14 * s + 4; i++) {
            puff(glow, p.x + rnd(s), p.y + Math.random() * s, p.z + rnd(s), {
              vx: rnd(5 * s), vy: Math.random() * 7 * s, vz: rnd(5 * s), drag: 3,
              life: 0.4 + Math.random() * 0.5, s0: 2.2 * s, s1: 4 * s, a: 0.5, c0: FIRE, c1: EMBER,
            });
          }
          for (let i = 0; i < 10 * s + 3; i++) {
            puff(smoke, p.x + rnd(1.5 * s), p.y + 0.5, p.z + rnd(1.5 * s), {
              vx: rnd(3 * s), vy: 2 + Math.random() * 4 * s, vz: rnd(3 * s), drag: 1.2,
              life: 2.5 + Math.random() * 2.5, s0: 2 * s, s1: 8 * s, a: 0.55, c0: SMOKE, c1: SMOKE2,
            });
          }
          for (let i = 0; i < 8; i++) {
            puff(smoke, p.x, p.y + 0.3, p.z, {
              vx: rnd(8 * s), vy: 1, vz: rnd(8 * s), drag: 2.5, life: 1.5, s0: 1.5, s1: 5 * s, a: 0.35,
            });
          }
          for (let i = 0; i < 10 * s; i++) {
            puff(glow, p.x, p.y + 0.5, p.z, {
              vx: rnd(10), vy: 6 + Math.random() * 10, vz: rnd(10), grav: 18, life: 0.9, s0: 0.25, s1: 0.1, a: 1, c0: FIRE, c1: EMBER,
            });
          }
          flash(p, 200 * s, 0.4);
          if (s >= 0.8) {
            scorch(p, s);
            const w = new THREE.Mesh(waveGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(2, 1.2, 0.6), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
            w.position.set(p.x, p.y - 0.2, p.z);
            scene.add(w);
            waves.push({ m: w, t: 0, s });
          }
        },

        sandPlume(x, y, z, ox, oz, s) {
          puff(smoke, x, y + 0.5, z, {
            vx: ox * (3 + Math.random() * 4) * s + 1.5, vy: (3 + Math.random() * 6) * s, vz: oz * (3 + Math.random() * 4) * s,
            drag: 1.1, life: 2.2 + Math.random() * 1.8, s0: 3, s1: 10 + 8 * s, a: 0.38 * s + 0.1, c0: DUST, c1: [0.62, 0.45, 0.3],
          });
          if (Math.random() < 0.5) {
            puff(smoke, x, y + 0.5, z, {
              vx: ox * 6 + rnd(3), vy: 8 + Math.random() * 8 * s, vz: oz * 6 + rnd(3),
              grav: 16, life: 1.2, s0: 0.8, s1: 1.6, a: 0.6, c0: [0.5, 0.34, 0.2],
            });
          }
        },

        sandBurst(x, y, z, s) {
          for (let i = 0; i < 60; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 6 + Math.random() * 14 * s;
            puff(smoke, x + Math.cos(a) * 5, y + 1, z + Math.sin(a) * 5, {
              vx: Math.cos(a) * sp, vy: 6 + Math.random() * 16 * s, vz: Math.sin(a) * sp,
              drag: 1.4, life: 2.5 + Math.random() * 2.5, s0: 4, s1: 16 + Math.random() * 10, a: 0.5, c0: DUST, c1: [0.6, 0.44, 0.3],
            });
          }
          for (let i = 0; i < 40; i++) {
            puff(smoke, x, y + 2, z, {
              vx: rnd(14), vy: 14 + Math.random() * 14, vz: rnd(14), grav: 18, life: 1.8, s0: 1.2, s1: 2.5, a: 0.7, c0: [0.48, 0.32, 0.18],
            });
          }
        },

        haze(x, y, z) {
          puff(smoke, x, y, z, { vx: 4, vy: 0.2, vz: 1.5, life: 5, s0: 6, s1: 14, a: 0.07 });
        },

        burn(x, y, z) {
          puff(smoke, x + rnd(0.5), y, z + rnd(0.5), { vx: 1, vy: 2.5, vz: 0.4, drag: 0.4, life: 3, s0: 1, s1: 5, a: 0.4, c0: SMOKE, c1: SMOKE2 });
        },

        shell(id, p) {
          let s = shells.get(id);
          if (!s) {
            s = { m: new THREE.Mesh(shellGeo, shellMat), seen: 0 };
            scene.add(s.m);
            shells.set(id, s);
          }
          s.m.position.copy(p);
          s.seen = 1;
          puff(glow, p.x, p.y, p.z, { life: 0.12, s0: 0.5, s1: 0.1, a: 0.8, c0: FIRE, c1: EMBER });
        },

        endShells() {
          for (const [id, s] of shells) {
            if (!s.seen) {
              scene.remove(s.m);
              shells.delete(id);
            } else s.seen = 0;
          }
        },

        setDust(c) {
          DUST[0] = c[0];
          DUST[1] = c[1];
          DUST[2] = c[2];
        },

        update(dt) {
          if (scene.fog) {
            smoke.mat.uniforms.fogCol.value.copy(scene.fog.color);
            smoke.mat.uniforms.fogDen.value = scene.fog.density;
          }
          smoke.update(dt);
          glow.update(dt);
          let pn = 0;
          for (let i = 0; i < pebbles.length; i++) {
            const b = pebbles[i];
            b.life -= dt;
            if (b.life <= 0) continue;
            if (b.hitAt != null) {
              b.hitAt -= dt;
              if (b.hitAt <= 0) {
                b.hitAt = null;
                b.vx = -b.vx * 0.3 + rnd(2);
                b.vz = -b.vz * 0.3 + rnd(2);
                b.vy = 2 + Math.random() * 2;
                if (b.onHit) b.onHit(b);
              }
            }
            b.vy -= 18 * dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.z += b.vz * dt;
            if (b.y < b.ground) {
              b.y = b.ground;
              b.vy *= -0.3;
              b.vx *= 0.5;
              b.vz *= 0.5;
            }
            b.rot += dt * 12;
            pq.setFromEuler(pe.set(b.rot, b.rot * 0.7, 0));
            pm.compose(pp.set(b.x, b.y, b.z), pq, ps.setScalar(b.s * Math.min(1, b.life * 4)));
            pebbleMesh.setMatrixAt(pn, pm);
            pebbles[pn++] = b;
          }
          pebbles.length = pn;
          pebbleMesh.count = pn;
          pebbleMesh.instanceMatrix.needsUpdate = true;
          for (let i = tracers.length - 1; i >= 0; i--) {
            const tr = tracers[i];
            tr.t += dt;
            if (tr.t < 0) continue;
            const k = tr.t / tr.dur;
            if (k >= 1) {
              scene.remove(tr.m);
              tracers.splice(i, 1);
              continue;
            }
            tr.m.visible = true;
            tr.m.position.lerpVectors(tr.a, tr.b, k);
            tr.m.scale.set(tr.kind === 'rocket' ? 2.5 : 1, tr.kind === 'rocket' ? 2.5 : 1, tr.kind === 'rocket' ? 1.2 : 3);
            if (tr.kind === 'rocket') puff(smoke, tr.m.position.x, tr.m.position.y, tr.m.position.z, { life: 0.8, s0: 0.3, s1: 1.2, a: 0.3, c0: SMOKE2 });
          }
          for (let i = waves.length - 1; i >= 0; i--) {
            const w = waves[i];
            w.t += dt;
            const k = w.t / 0.45;
            if (k >= 1) {
              scene.remove(w.m);
              w.m.material.dispose();
              waves.splice(i, 1);
              continue;
            }
            w.m.scale.setScalar(1 + k * 9 * w.s);
            w.m.material.opacity = 0.5 * (1 - k);
          }
          for (const m of scorches) {
            m.userData.life -= dt;
            m.material.opacity = 0.55 * Math.max(0, Math.min(1, m.userData.life / 5));
          }
          for (const s of lights) {
            s.life = Math.max(0, s.life - dt);
            s.l.intensity = s.peak * (s.life / s.max);
          }
        },

        clear() {
          smoke.clear();
          glow.clear();
          pebbles.length = 0;
          pebbleMesh.count = 0;
          for (const tr of tracers) scene.remove(tr.m);
          tracers.length = 0;
          for (const s of shells.values()) scene.remove(s.m);
          shells.clear();
          for (const s of lights) s.l.intensity = s.life = 0;
          for (const w of waves) {
            scene.remove(w.m);
            w.m.material.dispose();
          }
          waves.length = 0;
          for (const m of scorches) {
            scene.remove(m);
            m.material.dispose();
          }
          scorches.length = 0;
        },
      };
      return api;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
