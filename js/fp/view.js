/* global Dune2 */
/** First-person vehicle view layered over single-player games. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const F = () => D.FPFrame;

  const VIEW_DIST = 420;
  const SHADOW_DIST = 140;

  let game = null;
  let THREE = null;
  let loading = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let sun = null;
  let sunDir = null;
  let hemi = null;
  let backdrop = null;
  let moodName = null;
  let composer = null;
  let ao = null;
  let grade = null;
  let fx = null;
  let terrain = null;
  let terrainMap = null;
  let els = {};

  const units = new Map();
  const buildings = new Map();
  const worms = new Map();
  const prev = new Map();
  const prevShells = new Map();
  const seenFx = new WeakSet();
  const shellStart = new Map();
  const keys = Object.create(null);

  const st = {
    active: false,
    armed: false,
    unitId: null,
    map: null,
    prevSpeed: 2,
    look: 0,
    pitch: -0.04,
    locked: false,
    releasing: false,
    drag: false,
    fireHeld: false,
    recoil: 0,
    shake: 0,
    hurt: 0,
    lastHp: 0,
    aim: null,
    squad: [],
    squadAt: 0,
    hudAt: 0,
    tacAt: 0,
    spiceAt: 0,
    time: 0,
    toastUntil: 0,
    camY: 0,
    pendingEnter: null,
    flight: null,
    cockpit: false,
  };
  let craft = null;
  let markers = null;

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  function buildDom() {
    const wrap = document.getElementById('game-wrap');
    const corner = wrap.querySelector('.corner-actions');
    els.toggle = el('button', 'corner-btn fp-toggle hidden', 'Enter vehicle');
    els.toggle.type = 'button';
    els.toggle.id = 'btn-fp-toggle';
    els.toggle.title = 'Click one of your vehicles to drive it (V)';
    els.toggle.setAttribute('aria-pressed', 'false');
    corner.prepend(els.toggle);
    els.toggle.addEventListener('click', () => {
      D.FP.setArmed(!st.armed);
      els.toggle.blur();
    });

    els.fly = el('button', 'corner-btn fp-fly hidden', 'Ornithopter');
    els.fly.type = 'button';
    els.fly.id = 'btn-fp-fly';
    els.fly.title = 'Board the ornithopter for a reconnaissance flight (O)';
    corner.prepend(els.fly);
    els.fly.addEventListener('click', () => {
      els.fly.blur();
      D.FP.fly();
    });

    els.mood = el('button', 'corner-btn fp-mood hidden', 'Sky');
    els.mood.type = 'button';
    els.mood.id = 'btn-fp-mood';
    els.mood.title = 'Switch the 3D lighting mood (test)';
    corner.prepend(els.mood);
    els.mood.addEventListener('click', () => {
      els.mood.blur();
      cycleMood();
    });

    els.hint = el('div', 'fp-hint hidden', 'Click one of your vehicles to enter it · Esc to cancel');
    wrap.appendChild(els.hint);

    els.view = el('div', 'fp-view hidden');
    els.view.id = 'fp-view';
    els.canvas = el('canvas', 'fp-canvas');
    els.canvas.id = 'fp-canvas';
    els.view.appendChild(els.canvas);
    els.hud = el(
      'div',
      'fp-hud',
      `<div class="fp-vignette"></div>
       <div class="fp-hurt"></div>
       <div class="fp-cross"><i></i><i></i><i></i><i></i></div>
       <div class="fp-target"></div>
       <div class="fp-toast"></div>
       <div class="fp-compass"><div class="fp-compass-strip"></div></div>
       <div class="fp-voice"><b></b><span></span></div>
       <div class="fp-status">
         <div class="fp-name"></div>
         <div class="fp-bar"><span></span></div>
         <div class="fp-row"><span class="fp-hp"></span><span class="fp-speed"></span></div>
         <div class="fp-row"><span class="fp-ammo"></span><span class="fp-ready"></span></div>
         <div class="fp-reload"><span></span></div>
       </div>
       <div class="fp-squad"></div>
       <div class="fp-keys">
         <b>W/S</b> drive · <b>A/D</b> steer · <b>Mouse</b> aim · <b>Click/Space</b> fire<br>
         <b>F</b> squad fire · <b>G</b> follow me · <b>X</b> hold · <b>Tab</b> free mouse · <b>M</b> voice · <b>Esc</b> exit
       </div>
       <div class="fp-keys fp-flykeys">
         <b>Mouse</b> steer · <b>W/S</b> speed · <b>Shift</b> boost · <b>A/D</b> bank<br>
         <b>Space/C</b> climb/descend · <b>V</b> cockpit · <b>Tab</b> free mouse · <b>M</b> voice · <b>Esc</b> land
       </div>
       <button type="button" class="corner-btn fp-exit" id="btn-fp-exit">Exit vehicle</button>
       <button type="button" class="corner-btn fp-mood-in hidden" id="btn-fp-mood-in">Sky</button>`
    );
    els.view.appendChild(els.hud);
    wrap.appendChild(els.view);
    const q = (s) => els.hud.querySelector(s);
    els.hurt = q('.fp-hurt');
    els.cross = q('.fp-cross');
    els.target = q('.fp-target');
    els.toast = q('.fp-toast');
    els.voice = q('.fp-voice');
    els.compass = q('.fp-compass-strip');
    const names = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
    let strip = '';
    for (let deg = -180; deg <= 540; deg += 15) {
      const n = ((deg % 360) + 360) % 360;
      strip += `<span style="left:${deg * 4}px">${names[n] || (n % 45 === 0 ? n : '·')}</span>`;
    }
    els.compass.innerHTML = strip;
    els.name = q('.fp-name');
    els.bar = q('.fp-bar span');
    els.hp = q('.fp-hp');
    els.speed = q('.fp-speed');
    els.ammo = q('.fp-ammo');
    els.ready = q('.fp-ready');
    els.reload = q('.fp-reload span');
    els.squad = q('.fp-squad');
    els.exit = q('.fp-exit');
    els.exit.addEventListener('click', () => D.FP.exit());
    els.moodIn = q('.fp-mood-in');
    els.moodIn.addEventListener('click', () => {
      els.moodIn.blur();
      cycleMood();
    });

    const top = document.querySelector('#sidebar .sidebar-top');
    els.tac = el('div', 'fp-tactical hidden');
    els.tac.id = 'fp-tactical';
    els.tacTitle = el('div', 'section-title fp-tac-title hidden', 'Tactical map');
    top.after(els.tacTitle, els.tac);

    els.map = document.getElementById('game-canvas');
    els.wrap = wrap;

    els.canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) st.fireHeld = false;
      if (e.button === 2) st.drag = false;
    });
    els.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', onLockChange);
    window.addEventListener('blur', clearKeys);
    window.addEventListener('resize', () => st.active && resize());
  }

  function clearKeys() {
    for (const k in keys) keys[k] = false;
    st.fireHeld = false;
    st.drag = false;
  }

  function loadThree() {
    if (THREE) return Promise.resolve(THREE);
    if (!loading) {
      const url = new URL('js/vendor/three.module.min.js', document.baseURI).href;
      loading = import(url).then(async (m) => {
        await D.FPAssets.load(m);
        THREE = m;
        D.FPModels.init(THREE);
        return m;
      });
      loading.catch(() => (loading = null));
    }
    return loading;
  }

  const GRADE = {
    uniforms: {
      tDiffuse: { value: null },
      time: { value: 0 },
      hurt: { value: 0 },
      texel: { value: null },
      sharpen: { value: 0.6 },
      shadowTint: { value: [0.94, 0.98, 1.06] },
      lightTint: { value: [1.05, 1.0, 0.93] },
      sat: { value: 1.08 },
      contrast: { value: 1.06 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform float time; uniform float hurt; uniform vec2 texel; uniform float sharpen; varying vec2 vUv;
      uniform vec3 shadowTint; uniform vec3 lightTint; uniform float sat; uniform float contrast;
      void main(){
        vec2 c = vUv - 0.5;
        float r = dot(c, c);
        vec3 col = texture2D(tDiffuse, vUv).rgb;
        // Contrast-adaptive sharpening.
        vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
        vec3 mn = min(col, min(min(n, s), min(e, w)));
        vec3 mx = max(col, max(max(n, s), max(e, w)));
        vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
        vec3 wt = -amp * mix(0.125, 0.2, sharpen);
        col = clamp((col + (n + s + e + w) * wt) / (1.0 + 4.0 * wt), 0.0, 1.0);
        if (hurt > 0.01) {
          vec2 off = c * hurt * 0.04 * r;
          col.r = texture2D(tDiffuse, vUv + off).r;
          col.b = texture2D(tDiffuse, vUv - off).b;
        }
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l), col, sat);
        col = (col - 0.5) * contrast + 0.5;
        col *= mix(shadowTint, lightTint, smoothstep(0.15, 0.8, l));
        col *= 1.0 - smoothstep(0.12, 0.55, r) * 0.45;
        float g = fract(sin(dot(vUv * 1000.0 + time, vec2(12.9898, 78.233))) * 43758.5453);
        col += (g - 0.5) * 0.008;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
  };

  function initScene() {
    if (renderer) return;
    renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.9;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(new THREE.Color(0.62, 0.47, 0.34), 0.0016);
    camera = new THREE.PerspectiveCamera(70, 1, 0.15, 4000);
    camera.rotation.order = 'YXZ';

    backdrop = D.FPMood.create(THREE, scene);
    hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0.5);
    scene.add(hemi);
    sun = new THREE.DirectionalLight(0xffdcb0, 3.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -80;
    sc.right = sc.top = 80;
    sc.near = 10;
    sc.far = 500;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 3;
    scene.add(sun, sun.target);
    fx = D.FPEffects.create(THREE, scene);

    const A = D.FPAssets.addons;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    composer = new A.EffectComposer(renderer, rt);
    composer.addPass(new A.RenderPass(scene, camera));
    ao = new A.GTAOPass(scene, camera, 1, 1);
    ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.1, samples: 12 });
    ao.blendIntensity = 0.85;
    // Keep the sky and horizon out of the ambient occlusion depth pass.
    const hide = ao.overrideVisibility.bind(ao);
    ao.overrideVisibility = () => {
      hide();
      backdrop.sky.visible = backdrop.horizon.visible = false;
    };
    const restore = ao.restoreVisibility.bind(ao);
    ao.restoreVisibility = () => {
      restore();
      backdrop.sky.visible = backdrop.horizon.visible = true;
    };
    composer.addPass(ao);
    composer.addPass(new A.UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.45, 2.2));
    composer.addPass(new A.OutputPass());
    grade = new A.ShaderPass(GRADE);
    composer.addPass(grade);

    const ringGeo = new THREE.RingGeometry(0.92, 1, 32);
    ringGeo.rotateX(-Math.PI / 2);
    els.ringGeo = ringGeo;
    els.ringMat = new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.18, depthWrite: false });
    els.targetRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff5040, transparent: true, opacity: 0.8, depthWrite: false }));
    els.targetRing.visible = false;
    scene.add(els.targetRing);
  }

  function fogDensity() {
    const d = D.FPMood.get(moodName).fogDensity;
    return st.flight ? d * 0.56 : d;
  }

  function applyMood() {
    const name = D.FPMood.forGame(game);
    if (renderer && name !== moodName) {
      moodName = name;
      const { mood: m, sunDir: dir, env } = backdrop.apply(name, renderer);
      sunDir = dir;
      scene.environment = env;
      scene.environmentIntensity = m.env;
      renderer.toneMappingExposure = m.exposure;
      sun.color.setRGB(...m.sun);
      sun.intensity = m.sunIntensity;
      hemi.color.setRGB(...m.hemiSky);
      hemi.groundColor.setRGB(...m.hemiGround);
      hemi.intensity = m.hemiIntensity;
      scene.fog.color.setRGB(...m.fog);
      scene.fog.density = fogDensity();
      fx.setDust(m.dust);
      const g = grade.uniforms;
      g.shadowTint.value = new THREE.Vector3(...m.shadowTint);
      g.lightTint.value = new THREE.Vector3(...m.lightTint);
      g.sat.value = m.saturation;
      g.contrast.value = m.contrast;
    }
    const label = 'Sky: ' + D.FPMood.get(name).label;
    els.mood.textContent = label;
    els.moodIn.textContent = label + ' (L)';
  }

  function cycleMood() {
    if (!D.FPMood.selectable(game)) return;
    D.FPMood.next(game);
    applyMood();
    if (st.active) toast('Sky: ' + D.FPMood.get(moodName).label);
  }

  function clearEntities() {
    for (const m of [units, buildings, worms]) {
      for (const v of m.values()) scene.remove(v.obj);
      m.clear();
    }
    prev.clear();
    prevShells.clear();
    shellStart.clear();
    if (fx) fx.clear();
  }

  function ensureTerrain() {
    if (terrainMap === game.map) return;
    clearEntities();
    if (terrain) {
      scene.remove(terrain.group);
      terrain.group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    }
    terrain = D.FPTerrain.build(THREE, game.map);
    terrainMap = game.map;
    scene.add(terrain.group);
  }

  function resize() {
    if (!renderer) return;
    const w = els.view.clientWidth || 800;
    const h = els.view.clientHeight || 600;
    renderer.setSize(w, h, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    const pr = renderer.getPixelRatio();
    grade.uniforms.texel.value = new THREE.Vector2(1 / (w * pr), 1 / (h * pr));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fx.resize(h * renderer.getPixelRatio(), camera.fov);
  }

  function pilot() {
    const u = D.Entities.getById(game, st.unitId);
    return u && u.hp > 0 && u.pilot ? u : null;
  }

  function setSpeed(v) {
    game.speedMult = v;
    if (D.UI) {
      D.UI.refreshSpeedHud(game);
      D.UI.syncSpeedSelect(game);
    }
  }

  function lockFailed() {
    // Browsers refuse a re-lock right after Esc; only a view that never locked falls back.
    if (st.everLocked || st.noLock || !st.active) return;
    st.noLock = true;
    toast('Hold right mouse and drag to aim');
  }

  function lockPointer() {
    if (!els.canvas.requestPointerLock) return lockFailed();
    try {
      const r = els.canvas.requestPointerLock();
      if (r && r.catch) r.catch(lockFailed);
    } catch (e) {
      lockFailed();
    }
  }

  function releasePointer() {
    if (document.pointerLockElement === els.canvas) {
      st.releasing = true;
      document.exitPointerLock();
    }
  }

  function onLockChange() {
    const was = st.locked;
    st.locked = document.pointerLockElement === els.canvas;
    if (st.locked) {
      st.releasing = false;
      st.everLocked = true;
      st.noLock = false;
      return;
    }
    st.fireHeld = false;
    // The browser swallows Esc while locked; treat that unlock as exit.
    if (was && st.active && !st.releasing) D.FP.exit();
    st.releasing = false;
  }

  function onMouseDown(e) {
    if (!st.active) return;
    e.preventDefault();
    if (e.button === 2) {
      st.drag = true;
      return;
    }
    if (e.button !== 0) return;
    if (!st.locked && !st.noLock) {
      lockPointer();
      return;
    }
    if (!st.locked && st.noLock) lockPointer();
    if (st.flight) return;
    st.fireHeld = true;
    tryFire(true);
  }

  function onMouseMove(e) {
    if (!st.active || !(st.locked || st.drag)) return;
    const s = 0.0022;
    if (st.flight) {
      D.FPFlight.steer(st.flight, (e.movementX || 0) * s, -(e.movementY || 0) * s);
      return;
    }
    // Moving the mouse right turns clockwise on the map.
    st.look += (e.movementX || 0) * s;
    st.pitch = Math.max(-0.6, Math.min(0.45, st.pitch - (e.movementY || 0) * s));
  }

  function toast(text) {
    els.toast.textContent = text;
    els.toast.classList.add('show');
    st.toastUntil = st.time + 2.2;
  }

  function tryFire(fresh) {
    const u = pilot();
    if (!u) return;
    const aim = computeAim(u);
    const r = D.Pilot.fire(game, u, aim);
    if (r.ok) {
      const kind = D.config.units[u.type].weapon.kind;
      st.recoil = kind === 'shell' ? 1 : 0.25;
      st.shake = Math.max(st.shake, kind === 'shell' ? 0.5 : 0.08);
      st.hudAt = 0;
      consumeFx();
    } else if (fresh) {
      D.FPAudio.dry();
      if (r.reason === 'unarmed') {
        toast('This vehicle has no weapon');
        D.FPVoice.say('unarmed');
      } else if (r.reason === 'ammo') {
        toast('Recharging shells');
        D.FPVoice.say('recharge');
      } else if (r.reason === 'cooldown') D.FPVoice.say('reload');
    }
  }

  function command(kind) {
    const u = pilot();
    if (!u) return;
    const aim = computeAim(u);
    const r = D.Pilot.command(game, u, kind, aim);
    st.squadAt = 0;
    if (!r.count) {
      toast('No friendly units nearby');
      D.FPVoice.say('none', true);
      return;
    }
    const n = r.count + (r.count === 1 ? ' unit' : ' units');
    if (kind === 'follow') {
      toast(n + ' following you');
      D.FPVoice.say('follow', true);
    } else if (kind === 'hold') {
      toast(n + ' holding position');
      D.FPVoice.say('hold', true);
    } else if (r.targetId != null) {
      toast(n + ' attacking ' + entityName(D.Entities.getById(game, r.targetId)));
      D.FPVoice.say('attack', true);
    } else {
      toast(n + ' firing at that position');
      D.FPVoice.say('ground', true);
    }
  }

  function entityName(e) {
    if (!e) return '';
    const def = e.tileW != null ? D.config.buildings[e.type] : D.config.units[e.type];
    return (def && def.name) || e.type;
  }

  function computeAim(u) {
    camera.updateMatrixWorld();
    const o = camera.getWorldPosition(new THREE.Vector3());
    const d = camera.getWorldDirection(new THREE.Vector3());
    let best = null;
    let bestT = Infinity;
    const c = new THREE.Vector3();
    const test = (e, v, r, h) => {
      c.set(v.obj.position.x, v.obj.position.y + h * 0.5, v.obj.position.z).sub(o);
      const t = c.dot(d);
      if (t <= 0 || t > 200) return;
      const miss = Math.sqrt(Math.max(0, c.lengthSq() - t * t));
      // Slight aim assist grows with distance.
      if (miss > r + t * 0.012) return;
      if (t < bestT) {
        bestT = t;
        best = e;
      }
    };
    for (const e of game.units) {
      if (e.owner === u.owner || e.hp <= 0) continue;
      const v = units.get(e.id);
      if (!v || !v.obj.visible) continue;
      test(e, v, v.info.radius, v.info.height);
    }
    for (const b of game.buildings) {
      if (b.owner === u.owner || b.hp <= 0 || b.type === 'concrete') continue;
      const v = buildings.get(b.id);
      if (!v || !v.obj.visible) continue;
      test(b, v, Math.min(b.tileW, b.tileH) * F().TILE * 0.45, v.info.height);
    }

    // March the camera ray against the terrain.
    let groundT = 200;
    for (let t = 2; t < 200; t += t < 40 ? 0.5 : 2) {
      const x = o.x + d.x * t;
      const y = o.y + d.y * t;
      const z = o.z + d.z * t;
      if (y <= terrain.heightAt(x, z)) {
        groundT = t;
        break;
      }
    }
    if (best && bestT <= groundT + 4) {
      const p = best.tileW != null ? D.Entities.buildingCenter(best) : best;
      return { targetId: best.id, x: p.x, y: p.y, dist: Math.hypot(p.x - u.x, p.y - u.y), entity: best };
    }
    const def = D.config.units[u.type];
    const range = def.weapon ? def.weapon.range : 4;
    let x = F().toMapX(o.x + d.x * groundT);
    let y = F().toMapY(o.z + d.z * groundT);
    let dist = Math.hypot(x - u.x, y - u.y);
    if (groundT >= 200 || dist > range * 1.5) {
      const dir = F().dir(F().facingFromDir(d.x, d.z));
      x = u.x + dir.x * range;
      y = u.y + dir.z * range;
      dist = range;
    }
    return { targetId: null, x, y, dist, entity: null };
  }

  // ---------- entities ----------

  function groundKind(u) {
    const tx = Math.floor(u.x);
    const ty = Math.floor(u.y);
    const T = D.config.terrain;
    const t = D.Map.tileAt(game.map, tx, ty);
    if (t !== T.ROCK && t !== T.CLIFF) return 'sand';
    for (const b of game.buildings) {
      if (b.type === 'concrete' && tx >= b.tileX && ty >= b.tileY && tx < b.tileX + b.tileW && ty < b.tileY + b.tileH) return 'paved';
    }
    return 'rock';
  }

  /** Random spray of sand or pebbles from one of a moving vehicle's tracks. */
  function kickUp(v, ground, x, y, z, dirSign, k, mps, isMe) {
    const d = F().dir(v.hull);
    const fx0 = d.x * dirSign;
    const fz0 = d.z * dirSign;
    // Right-hand side of the travel direction.
    const rx = -fz0;
    const rz = fx0;
    const side = Math.random() < 0.5 ? -1 : 1;
    const half = v.info.radius * 0.6;
    // Mostly from the leading end, where the driver can see it.
    const along = v.info.len * (0.35 + Math.random() * 0.2);
    const px = x + fx0 * along + rx * side * half;
    const pz = z + fz0 * along + rz * side * half;
    const py = terrain.heightAt(px, pz);
    const fwd = mps + 2 + Math.random() * 3;
    const out = 1 + Math.random() * 2.5;
    const vx = fx0 * fwd + rx * side * out;
    const vz = fz0 * fwd + rz * side * out;
    const at = isMe ? null : { x: px, y: py, z: pz };
    if (ground === 'sand') {
      fx.sandKick(px, py, pz, vx, vz, k);
      D.FPAudio.sand(k, at);
    } else {
      const hull = { x: x + fx0 * v.info.len * 0.3 + rx * side * half * 0.5, y, z: z + fz0 * v.info.len * 0.3 + rz * side * half * 0.5, vx: fx0 * mps, vz: fz0 * mps };
      fx.pebbles(px, py, pz, vx, vz, k, hull, (b) => D.FPAudio.clink(isMe ? null : b));
      D.FPAudio.gravel(k, at);
    }
  }

  function unitView(u) {
    let v = units.get(u.id);
    if (v) return v;
    const obj = D.FPModels.unit(u.type, u.owner);
    obj.rotation.order = 'YXZ';
    const parts = D.FPModels.parts(obj);
    if (parts.gun) parts.gun.rotation.order = 'YXZ';
    const info = obj.userData;
    const ring = new THREE.Mesh(els.ringGeo, els.ringMat);
    ring.scale.setScalar(info.radius + 0.8);
    ring.position.y = 0.25;
    ring.visible = false;
    obj.add(ring);
    v = { obj, parts, info, ring, hull: u.facing || 0, aim: u.facing || 0, roll: 0, tilt: 0, walk: 0, kick: 0, shadow: true, dust: 0, gunZ: parts.gun ? parts.gun.position.z : 0 };
    scene.add(obj);
    units.set(u.id, v);
    return v;
  }

  function buildingView(b) {
    let v = buildings.get(b.id);
    if (v) return v;
    const obj = D.FPModels.building(b.type, b.owner, b.tileW, b.tileH);
    const c = D.Entities.buildingCenter(b);
    const x = F().toWorldX(c.x);
    const z = F().toWorldZ(c.y);
    // Rest on the highest ground under the footprint so swells never bury the floor.
    const hx = (b.tileW * F().TILE) / 2;
    const hz = (b.tileH * F().TILE) / 2;
    let top = -Infinity;
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) top = Math.max(top, terrain.heightAt(x + (i / 2) * hx * 0.95, z + (j / 2) * hz * 0.95));
    }
    obj.position.set(x, b.type === 'concrete' ? top - 0.1 : top - 0.3, z);
    terrain.clearStones(x, z, hx, hz);
    const parts = D.FPModels.parts(obj);
    v = { obj, parts, info: obj.userData, aim: 0, shadow: true };
    scene.add(obj);
    buildings.set(b.id, v);
    return v;
  }

  function setShadow(v, on) {
    if (v.shadow === on) return;
    v.shadow = on;
    v.obj.traverse((o) => {
      if (o.isMesh && o !== v.ring) o.castShadow = on;
    });
  }

  function interp(u, alpha) {
    const p = prev.get(u.id);
    if (!p) return { x: u.x, y: u.y, f: u.facing };
    return {
      x: p.x + (u.x - p.x) * alpha,
      y: p.y + (u.y - p.y) * alpha,
      f: p.f + F().angleDiff(p.f, u.facing) * alpha,
    };
  }

  function groundTilt(x, z, facing, len) {
    const d = F().dir(facing);
    const h = len / 2;
    const front = terrain.heightAt(x + d.x * h, z + d.z * h);
    const back = terrain.heightAt(x - d.x * h, z - d.z * h);
    // right = (-d.z, d.x)
    const rx = -d.z;
    const rz = d.x;
    const w = len / 4;
    const right = terrain.heightAt(x + rx * w, z + rz * w);
    const left = terrain.heightAt(x - rx * w, z - rz * w);
    return { pitch: Math.atan2(front - back, len), roll: Math.atan2(right - left, len / 2) };
  }

  function syncUnits(dt, alpha, me) {
    const live = new Set();
    const cx = camera.position.x;
    const cz = camera.position.z;
    const squadIds = new Set(st.squad);
    for (const u of game.units) {
      live.add(u.id);
      const v = unitView(u);
      const p = interp(u, alpha);
      const x = F().toWorldX(p.x);
      const z = F().toWorldZ(p.y);
      const dist = Math.hypot(x - cx, z - cz);
      const air = !!st.flight;
      const limit = v.info.infantry ? (air ? 200 : 150) : air ? 600 : VIEW_DIST;
      // Units can overlap in the simulation; keep them from filling the camera.
      const tooClose = !air && u !== me && dist < v.info.radius * 0.8;
      const vis = dist < limit && !tooClose && D.Renderer.shouldDrawUnit(game, u);
      v.obj.visible = vis;
      if (!vis) continue;
      setShadow(v, dist < (v.info.infantry ? 50 : SHADOW_DIST));

      const pv = prev.get(u.id);
      const mx = pv ? u.x - pv.x : 0;
      const my = pv ? u.y - pv.y : 0;
      const moved = Math.hypot(mx, my);
      const def = D.config.units[u.type];
      const speed01 = Math.min(1, moved / (D.config.DT_SEC * (def.speed || 1)));
      const isMe = u === me;

      if (isMe) {
        v.hull = p.f;
        v.aim = st.look;
      } else {
        const moving = moved > 1e-4;
        const hullTarget = moving ? Math.atan2(my, mx) : v.parts.turret ? v.hull : u.facing;
        const rate = v.info.infantry ? 8 : 3.2;
        v.hull = F().turnToward(v.hull, hullTarget, rate * dt);
        const aiming = !moving || Math.abs(F().angleDiff(Math.atan2(my, mx), u.facing)) > 0.2;
        v.aim = F().turnToward(v.aim, aiming ? u.facing : v.hull, 4 * dt);
      }

      const y = terrain.heightAt(x, z);
      const step = (moved / D.config.DT_SEC) * F().TILE * dt * (game.speedMult || 1);
      v.walk += step;
      let bob = 0;
      if (!v.info.infantry && speed01 > 0.05) bob = Math.sin(v.walk * 1.7) * 0.03 * speed01;
      v.obj.position.set(x, y + bob, z);
      v.obj.rotation.y = F().yaw(v.hull);
      if (!v.info.infantry && dist < 160) {
        const t = groundTilt(x, z, v.hull, v.info.len);
        const k = Math.min(1, dt * 8);
        v.tilt += (t.pitch - v.tilt) * k;
        v.roll += (t.roll - v.roll) * k;
        v.obj.rotation.x = v.tilt;
        v.obj.rotation.z = v.roll;
      }
      if (v.parts.turret) v.parts.turret.rotation.y = F().yaw(v.aim) - F().yaw(v.hull);
      if (v.parts.gun) {
        v.kick = Math.max(0, v.kick - dt * 3);
        v.parts.gun.position.z = v.gunZ + v.kick * 0.5;
        v.parts.gun.rotation.x = isMe ? Math.max(-0.15, Math.min(0.3, st.pitch)) : 0.03;
      }
      const dirSign = isMe && u.pilot.speed < 0 ? -1 : 1;
      for (const w of v.parts.wheels) w.rotation.x -= (dirSign * step) / w.userData.r;
      if (v.parts.soldiers.length) {
        const ss = v.parts.soldiers;
        for (let i = 1; i < ss.length; i++) ss[i].holder.visible = dist < 60;
      }
      if (v.parts.soldiers.length && dist < 110) {
        v.animAcc = (v.animAcc || 0) + dt;
        // Distant soldiers animate at a lower rate.
        if (dist < 40 || v.animAcc > 0.08) {
          const mps = (moved / D.config.DT_SEC) * F().TILE * (game.speedMult || 1);
          const aiming = !!(u.order && (u.order.type === 'attack' || u.order.type === 'attack-ground')) || v.kick > 0;
          for (const s of v.parts.soldiers) D.FPSoldiers.update(s, v.animAcc, mps, aiming);
          v.kick = Math.max(0, v.kick - v.animAcc);
          v.animAcc = 0;
        }
      }
      v.ring.visible = squadIds.has(u.id) && (st.squad.length <= 12 || dist < 25);

      if (!v.info.infantry && speed01 > 0.2 && dist < 120) {
        const ground = groundKind(u);
        v.dust -= dt;
        if (v.dust <= 0) {
          v.dust = 0.12 + Math.random() * 0.1;
          const d = F().dir(v.hull);
          const back = v.info.len / 2;
          const k = Math.min(1, speed01) * (isMe ? 0.6 : 1) * (ground === 'sand' ? 1 : 0.35);
          fx.dust(x - d.x * back, y, z - d.z * back, k);
        }
        if (ground !== 'paved' && (isMe || dist < 60) && Math.random() < dt * (isMe ? 2.5 : 1.2) * (0.4 + speed01)) {
          kickUp(v, ground, x, y, z, dirSign, speed01, (moved / D.config.DT_SEC) * F().TILE, isMe);
        }
      }
      if (!v.info.infantry && u.hp < u.hpMax * 0.35 && dist < 150 && Math.random() < dt * 6) {
        fx.burn(x, y + v.info.height, z);
      }
    }
    for (const [id, v] of units) {
      if (!live.has(id)) {
        scene.remove(v.obj);
        units.delete(id);
      }
    }
  }

  function syncBuildings(dt) {
    const live = new Set();
    for (const b of game.buildings) {
      live.add(b.id);
      const v = buildingView(b);
      const dist = Math.hypot(v.obj.position.x - camera.position.x, v.obj.position.z - camera.position.z);
      v.obj.visible = dist < (st.flight ? 800 : VIEW_DIST + 100) && D.Renderer.shouldDrawBuilding(game, b);
      if (!v.obj.visible) continue;
      setShadow(v, dist < SHADOW_DIST + 20);
      v.obj.scale.y = Math.max(0.08, b.buildProgress);
      if (v.parts.turret && b._aimFacing != null) {
        v.aim = F().turnToward(v.aim, b._aimFacing, 2.5 * dt);
        v.parts.turret.rotation.y = F().yaw(v.aim);
      }
    }
    for (const [id, v] of buildings) {
      if (!live.has(id)) {
        scene.remove(v.obj);
        buildings.delete(id);
      }
    }
  }

  function syncWorms(dt) {
    const live = new Set();
    for (const w of game.worms || []) {
      live.add(w.id);
      let v = worms.get(w.id);
      if (!v) {
        v = D.FPWorm.create(THREE, scene);
        v.obj = v.group;
        let best = null;
        let bd = Infinity;
        for (const o of game.units) {
          const d = Math.hypot(o.x - w.x, o.y - w.y);
          if (d < bd) {
            bd = d;
            best = o;
          }
        }
        if (best) v.heading = Math.atan2(best.y - w.y, best.x - w.x);
        worms.set(w.id, v);
      }
      const dist = Math.hypot(F().toWorldX(w.x) - camera.position.x, F().toWorldZ(w.y) - camera.position.z);
      v.group.visible = dist < VIEW_DIST;
      if (!v.group.visible) continue;
      D.FPWorm.update(THREE, v, w, dt, terrain, fx);
      if (dist < 80) st.shake = Math.max(st.shake, (1 - dist / 80) * (w.phase === 'surface' ? 0.5 : 0.25));
    }
    for (const [id, v] of worms) {
      if (!live.has(id)) {
        scene.remove(v.obj);
        worms.delete(id);
      }
    }
  }

  function worldPoint(mx, my, lift) {
    const x = F().toWorldX(mx);
    const z = F().toWorldZ(my);
    return new THREE.Vector3(x, terrain.heightAt(x, z) + (lift || 0), z);
  }

  function sourceView(id) {
    return units.get(id) || buildings.get(id) || null;
  }

  function muzzleOf(id, mx, my) {
    const v = sourceView(id);
    if (v && v.parts.muzzle && v.obj.visible) {
      v.obj.updateMatrixWorld(true);
      return v.parts.muzzle.getWorldPosition(new THREE.Vector3());
    }
    return worldPoint(mx, my, 1.8);
  }

  function consumeFx() {
    for (const f of game.fx || []) {
      if (seenFx.has(f)) continue;
      seenFx.add(f);
      const mx = f.x != null ? f.x : f.x0;
      const my = f.y != null ? f.y : f.y0;
      if (mx == null) continue;
      const wx = F().toWorldX(mx);
      const wz = F().toWorldZ(my);
      const dist = Math.hypot(wx - camera.position.x, wz - camera.position.z);
      if (dist > 380) continue;
      if (f.type === 'muzzle') {
        const kind = f.wk || 'bullet';
        const p = muzzleOf(f.src, f.x, f.y);
        const v = sourceView(f.src);
        const d = F().dir(v ? v.aim : 0);
        if (v) v.kick = 1;
        fx.muzzle(p, new THREE.Vector3(d.x, 0, d.z), kind);
        D.FPAudio.shot(kind, p, f.src === st.unitId);
      } else if (f.type === 'tracer') {
        const kind = f.wk || 'bullet';
        const a = muzzleOf(f.src, f.x0, f.y0);
        const b = worldPoint(f.x1, f.y1, 1.1);
        fx.tracer(a, b, kind);
        if (kind !== 'shell') fx.impact(b, kind === 'rocket' ? 'rocket' : 'bullet');
        if (kind === 'rocket') D.FPAudio.explode(b, 0.3);
      } else if (f.type === 'explode') {
        if (f.impact && f.wk !== 'shell') continue;
        const p = worldPoint(f.x, f.y, 0.6);
        if (f.color === '#c2a05a') {
          for (let i = 0; i < 6; i++) fx.dust(p.x, p.y, p.z, 1.5);
          continue;
        }
        if (f.kill && dist < 90) D.FPVoice.say(f.owner === D.Game.me(game) ? 'lost' : 'kill');
        let s = f.heavy ? 1.4 : 0.9;
        if (f.kill === 'building') s = 3;
        else if (f.kill === 'vehicle') s = 1.8;
        else if (f.kill === 'infantry') s = 0.5;
        else if (!f.impact) s = Math.min(2.5, (f.r || 0.5) * 2);
        fx.explode(p, s);
        D.FPAudio.explode(p, s);
        if (dist < 40) st.shake = Math.max(st.shake, (1 - dist / 40) * 0.6 * s);
      } else if (f.type === 'worm_gulp') {
        const p = worldPoint(f.x, f.y, 0);
        fx.sandBurst(p.x, p.y, p.z, 0.8);
      }
    }
  }

  function syncShells(alpha) {
    const live = new Set();
    for (const s of game.projectiles || []) {
      live.add(s.id);
      let start = shellStart.get(s.id);
      if (!start) {
        const m = muzzleOf(s.src, s.x, s.y);
        start = { m, x: s.x, y: s.y, len: Math.max(0.1, Math.hypot(s.tx - s.x, s.ty - s.y)) };
        shellStart.set(s.id, start);
      }
      const pv = prevShells.get(s.id) || s;
      const x = pv.x + (s.x - pv.x) * alpha;
      const y = pv.y + (s.y - pv.y) * alpha;
      const k = Math.min(1, Math.hypot(x - start.x, y - start.y) / start.len);
      const end = worldPoint(s.tx, s.ty, 1);
      const p = worldPoint(x, y, 0);
      p.x += (start.m.x - F().toWorldX(start.x)) * (1 - k);
      p.z += (start.m.z - F().toWorldZ(start.y)) * (1 - k);
      p.y = start.m.y + (end.y - start.m.y) * k + Math.sin(k * Math.PI) * (s.heavy ? 8 : 0.6);
      if (p.distanceTo(camera.position) < 380) fx.shell(s.id, p);
    }
    fx.endShells();
    for (const id of shellStart.keys()) if (!live.has(id)) shellStart.delete(id);
  }

  function placeCamera(u, dt) {
    const v = units.get(u.id);
    v.obj.updateMatrixWorld(true);
    const eye = v.info.eye;
    // Eye offset is in the turret's frame when there is a turret.
    const local = new THREE.Vector3(eye[0], eye[1], eye[2]);
    let pos;
    if (v.parts.turret) {
      const t = v.parts.turret;
      local.sub(t.position);
      pos = t.localToWorld(local);
    } else {
      pos = v.obj.localToWorld(local);
    }
    const sp = Math.abs(u.pilot.speed) / (D.config.units[u.type].speed || 1);
    const vib = 0.012 + sp * 0.03;
    st.recoil = Math.max(0, st.recoil - dt * 3);
    st.shake = Math.max(0, st.shake - dt * 1.8);
    const sh = st.shake * 0.12;
    pos.y += Math.sin(st.time * 31) * vib + (Math.random() - 0.5) * sh;
    pos.x += (Math.random() - 0.5) * sh;
    camera.position.copy(pos);
    camera.rotation.y = F().yaw(st.look);
    camera.rotation.x = st.pitch + st.recoil * 0.025 + v.tilt * 0.25 * Math.cos(F().angleDiff(v.hull, st.look));
    camera.rotation.z = v.roll * 0.2;
    camera.updateMatrixWorld();
  }

  function updateHud(u) {
    const def = D.config.units[u.type];
    const w = def.weapon;
    els.name.textContent = def.name;
    const r = Math.max(0, u.hp / u.hpMax);
    els.bar.style.width = (r * 100).toFixed(1) + '%';
    els.bar.style.background = r > 0.6 ? '#3ecf4a' : r > 0.3 ? '#e0c040' : '#e04040';
    els.hp.textContent = 'HP ' + Math.ceil(u.hp) + '/' + u.hpMax;
    els.speed.textContent = Math.round(Math.abs(u.pilot.speed) * F().TILE * 3.6) + ' km/h';
    if (!w) {
      els.ammo.textContent = 'Unarmed';
      els.ready.textContent = '';
      els.reload.style.width = '0%';
    } else {
      const ws = u.weapon;
      const mag = w.recharge && ws.ammoMax;
      els.ammo.textContent = mag ? 'Shells ' + Math.floor(ws.ammo) + '/' + ws.ammoMax : w.kind === 'shell' ? 'Cannon' : 'Machine gun';
      const ready = D.Combat.weaponReady(u);
      const charging = mag && ws.ammo < ws.ammoMax;
      els.ready.textContent = ready ? (charging ? 'READY · CHARGING' : 'READY') : mag && ws.ammo < 1 ? 'RECHARGING' : 'RELOADING';
      els.ready.classList.toggle('ok', ready);
      const bar = mag ? ws.ammo / ws.ammoMax : 1 - ws.cooldownLeft / D.Combat.manualCooldown(w);
      els.reload.style.width = (Math.max(0, Math.min(1, bar)) * 100).toFixed(1) + '%';
    }
    const a = st.aim;
    const inRange = !!(w && a && a.entity && D.Combat.inWeaponRange(w, a.dist));
    els.cross.classList.toggle('lock', inRange);
    els.cross.classList.toggle('far', !!(a && a.entity && !inRange));
    if (a && a.entity) {
      const m = Math.round(a.dist * F().TILE);
      els.target.textContent = entityName(a.entity) + ' · ' + m + ' m' + (w && !inRange ? ' · out of range' : '');
    } else els.target.textContent = '';
    els.squad.innerHTML = st.squad.length
      ? '<b>' + st.squad.length + '</b> friendly units in command range'
      : 'No friendly units in command range';
  }

  function drawTactical(u) {
    const c = els.map;
    const g = c.getContext('2d');
    const s = D.Renderer.worldToScreen(game, u.x, u.y);
    const T = D.config.TILE_SIZE;
    g.save();
    g.strokeStyle = 'rgba(125,255,176,0.9)';
    g.lineWidth = 1.5;
    for (const id of st.squad) {
      const o = D.Entities.getById(game, id);
      if (!o) continue;
      const p = D.Renderer.worldToScreen(game, o.x, o.y);
      g.beginPath();
      g.arc(p.x, p.y, T * 0.5, 0, Math.PI * 2);
      g.stroke();
    }
    const half = ((camera.fov * Math.PI) / 180) * 0.5 * camera.aspect;
    const def = D.config.units[u.type] || {};
    const reach = (st.flight ? D.FPFlight.RECON_RADIUS : def.weapon ? def.weapon.range : 3) * T;
    g.fillStyle = 'rgba(255,240,180,0.18)';
    g.beginPath();
    g.moveTo(s.x, s.y);
    g.arc(s.x, s.y, reach, st.look - half, st.look + half);
    g.closePath();
    g.fill();
    g.strokeStyle = '#ffe9a0';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(s.x, s.y, T * 0.65, 0, Math.PI * 2);
    g.stroke();
    if (st.aim && st.aim.entity) {
      const p = D.Renderer.worldToScreen(game, st.aim.x, st.aim.y);
      g.strokeStyle = '#ff5040';
      g.beginPath();
      g.arc(p.x, p.y, T * 0.7, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();

    const mm = document.getElementById('minimap');
    const m = mm.getContext('2d');
    const mx = (u.x / game.map.width) * mm.width;
    const my = (u.y / game.map.height) * mm.height;
    m.save();
    m.strokeStyle = '#ffe9a0';
    m.lineWidth = 2;
    m.beginPath();
    m.arc(mx, my, 5, 0, Math.PI * 2);
    m.moveTo(mx, my);
    const d = F().dir(st.look);
    m.lineTo(mx + d.x * 12, my + d.z * 12);
    m.stroke();
    m.restore();
  }

  function callouts(u) {
    for (const w of game.worms || []) {
      if (Math.hypot(w.x - u.x, w.y - u.y) < 15 && D.FPVoice.say('worm', true)) return;
    }
    for (const a of game.alerts || []) {
      if ((a.id || 0) > st.alertSeq) {
        st.alertSeq = a.id;
        if (a.seat === u.owner && a.kind === 'under_attack' && Math.hypot(a.x - u.x, a.y - u.y) > 10) D.FPVoice.say('underAttack');
      }
    }
    if (!st.squad.length) return;
    for (const o of game.units) {
      if (o.owner !== u.owner && o.hp > 0 && Math.hypot(o.x - u.x, o.y - u.y) < 8 && D.Renderer.shouldDrawUnit(game, o)) {
        D.FPVoice.say('contact');
        return;
      }
    }
  }

  function modalOpen() {
    const U = D.UI;
    return !!(U && ((U.isHelpOpen && U.isHelpOpen()) || (U.isFeedbackOpen && U.isFeedbackOpen()) || (U.isUnitInfoOpen && U.isUnitInfoOpen())));
  }

  function syncAvailability() {
    const ok = D.Pilot.available(game) && game.phase === 'playing';
    els.toggle.classList.toggle('hidden', !ok || st.active);
    els.fly.classList.toggle('hidden', !ok || st.active);
    const pick = ok && D.FPMood.selectable(game);
    els.mood.classList.toggle('hidden', !pick || st.active);
    els.moodIn.classList.toggle('hidden', !pick);
    if (pick && els.moodMap !== game.map) {
      els.moodMap = game.map;
      applyMood();
    }
    if (!ok && st.armed) D.FP.setArmed(false);
  }

  /** Load assets and set up the scene. Returns a promise while loading or on failure. */
  function prepare(key, again) {
    if (!THREE) {
      st.pendingEnter = key;
      els.hint.textContent = 'Loading 3D view…';
      els.hint.classList.remove('hidden');
      return loadThree().then(
        () => {
          els.hint.textContent = 'Click one of your vehicles to enter it · Esc to cancel';
          els.hint.classList.toggle('hidden', !st.armed);
          if (st.pendingEnter !== key) return false;
          st.pendingEnter = null;
          return again();
        },
        (err) => {
          console.error('3D view failed to load', err);
          els.hint.textContent = 'Click one of your vehicles to enter it · Esc to cancel';
          D.FP.setArmed(false);
          D.Game.pushMessage(game, 'Could not load the 3D view.');
          return false;
        }
      );
    }
    try {
      initScene();
    } catch (e) {
      console.error('3D view failed to start', e);
      D.Game.pushMessage(game, '3D view needs WebGL.');
      D.FP.setArmed(false);
      return Promise.resolve(false);
    }
    if (st.active) D.FP.exit();
    ensureTerrain();
    applyMood();
    return null;
  }

  function openView(type) {
    D.FP.setArmed(false);
    st.active = true;
    st.map = game.map;
    st.prevSpeed = game.speedMult || 1;
    st.recoil = st.shake = st.hurt = 0;
    st.squadAt = st.hudAt = st.tacAt = 0;
    clearKeys();
    for (const f of game.fx || []) seenFx.add(f);
    game.placement = null;
    game.selection.ids = [];
    game.cameraFollowId = null;
    setSpeed(1);

    document.getElementById('app').classList.add('fp-mode');
    els.view.classList.remove('hidden');
    els.tac.classList.remove('hidden');
    els.tacTitle.classList.remove('hidden');
    els.tac.appendChild(els.map);
    D.Renderer.resize();
    resize();
    syncAvailability();
    if (D.UI) {
      D.UI.invalidateSelection();
      D.UI.refresh(game);
    }
    D.FPAudio.start(type);
    lockPointer();
    st.alertSeq = game._alertSeq || 0;
    st.voiceAt = st.time + 3;
    st.enteredAt = st.time;
    D.FPVoice.start((who, text) => {
      els.voice.firstChild.textContent = who;
      els.voice.lastChild.textContent = text;
      els.voice.classList.add('show');
      st.voiceUntil = st.time + 3;
    });
  }

  function flightView() {
    const f = st.flight;
    return { id: -1, type: 'ornithopter', owner: f.owner, x: F().toMapX(f.x), y: F().toMapY(f.z) };
  }

  function updateFlight(dt) {
    const f = st.flight;
    const T = F().TILE;
    D.FPFlight.step(
      f,
      {
        throttle: (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0),
        turn: (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0),
        lift: (keys.Space ? 1 : 0) - (keys.KeyC ? 1 : 0),
        boost: !!(keys.ShiftLeft || keys.ShiftRight),
      },
      dt,
      terrain.heightAt,
      { w: game.map.width * T, h: game.map.height * T }
    );
    st.look = f.heading;
    craft.position.set(f.x, f.y + Math.sin(st.time * 1.7) * 0.15, f.z);
    craft.rotation.set(f.pitch, F().yaw(f.heading), f.roll);
    const beat = st.time * (16 + f.speed * 0.15);
    for (const w of craft.wings) {
      const { side, phase } = w.userData;
      w.rotation.z = side * (0.12 + Math.sin(beat + phase) * 0.38);
      w.rotation.x = Math.cos(beat + phase) * 0.25;
    }
    craft.visible = !st.cockpit;
    craft.updateMatrixWorld(true);

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(craft.quaternion);
    if (st.cockpit) {
      const e = craft.userData.eye;
      camera.position.copy(craft.localToWorld(new THREE.Vector3(e[0], e[1], e[2])));
      camera.rotation.set(f.pitch - 0.18, F().yaw(f.heading), f.roll * 0.6);
    } else {
      // Chase camera trails behind the craft along its flight direction.
      const flat = new THREE.Vector3(fwd.x, fwd.y * 0.5, fwd.z).normalize();
      const back = 15 + (f.speed / D.FPFlight.BOOST) * 3;
      const want = craft.position.clone().addScaledVector(flat, -back);
      want.y += 6.5;
      want.y = Math.max(want.y, terrain.heightAt(want.x, want.z) + 2);
      if (!st.camPos) st.camPos = want.clone();
      st.camPos.lerp(want, 1 - Math.exp(-dt * 10));
      camera.position.copy(st.camPos);
      const look = craft.position.clone().addScaledVector(flat, 12);
      look.y -= 4;
      camera.up.set(0, 1, 0);
      camera.lookAt(look);
      camera.rotateZ(f.roll * 0.25);
    }
    const fov = 70 + Math.max(0, f.speed - D.FPFlight.CRUISE) * 0.22;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov += (fov - camera.fov) * Math.min(1, dt * 3);
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();

    const fv = flightView();
    game.recon = { owner: f.owner, x: fv.x, y: fv.y, r: D.FPFlight.RECON_RADIUS };
    if (st.time >= st.squadAt) {
      st.squadAt = st.time + 0.25;
      const r = D.FPFlight.scan(game, f);
      st.recon = r.found;
      if (r.fresh) D.FPVoice.say('recon');
    }
    updateMarkers();
  }

  function updateMarkers() {
    if (!markers) {
      const g = new THREE.OctahedronGeometry(0.45, 0);
      markers = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.12, 0.08), transparent: true, opacity: 0.8, depthTest: false, fog: false }), 300);
      markers.frustumCulled = false;
      markers.renderOrder = 5;
      scene.add(markers);
    }
    const m4 = new THREE.Matrix4();
    let n = 0;
    for (const e of st.recon || []) {
      if (n >= 300 || e.hp <= 0) continue;
      const v = sourceView(e.id);
      if (!v) continue;
      const p = v.obj.position;
      const d = camera.position.distanceTo(p);
      const k = Math.max(1, d / 90);
      m4.makeScale(k, k * 1.4, k).setPosition(p.x, p.y + (v.info.height || 3) + 3 * k, p.z);
      markers.setMatrixAt(n++, m4);
    }
    markers.count = n;
    markers.instanceMatrix.needsUpdate = true;
    markers.visible = true;
  }

  function updateFlightHud() {
    const f = st.flight;
    els.name.textContent = 'Ornithopter';
    els.bar.style.width = '100%';
    els.bar.style.background = '#8fdcff';
    els.hp.textContent = 'ALT ' + Math.round(f.alt || 0) + ' m';
    els.speed.textContent = Math.round(f.speed * 3.6) + ' km/h';
    els.ammo.textContent = 'Recon';
    els.ready.textContent = f.speed > 70 ? 'BOOST' : 'CRUISE';
    els.ready.classList.add('ok');
    els.reload.style.width = ((f.speed / D.FPFlight.BOOST) * 100).toFixed(1) + '%';
    els.target.textContent = '';
    const now = (st.recon || []).length;
    els.squad.innerHTML = '<b>' + now + '</b> hostiles in view · <b>' + f.spotted.size + '</b> spotted';
  }

  function present(dt, u, hud) {
    // Snap the shadow frustum to texels so shadows do not shimmer while driving.
    const texel = 160 / 2048;
    let sx = camera.position.x;
    let sz = camera.position.z;
    if (st.flight) {
      const d = F().dir(st.flight.heading);
      sx = st.flight.x + d.x * 50;
      sz = st.flight.z + d.z * 50;
    }
    sun.target.position.set(Math.round(sx / texel) * texel, 0, Math.round(sz / texel) * texel);
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 250);
    backdrop.follow(camera.position);

    if (st.time >= st.spiceAt) {
      terrain.refreshSpice();
      st.spiceAt = st.time + 3;
    }

    // Drop ambient occlusion if the machine cannot hold a smooth frame rate.
    if (ao.enabled && st.time - st.enteredAt > 4) {
      st.slow = dt > 1 / 35 ? (st.slow || 0) + dt : Math.max(0, (st.slow || 0) - dt * 0.5);
      if (st.slow > 3) ao.enabled = false;
    }
    grade.uniforms.time.value = st.time % 10;
    grade.uniforms.hurt.value = st.hurt;
    composer.render(dt);

    if (st.time >= st.hudAt) {
      hud();
      st.hudAt = st.time + 0.1;
    }
    if (st.time > st.toastUntil) els.toast.classList.remove('show');
    if (st.time > (st.voiceUntil || 0)) els.voice.classList.remove('show');
    // Map north is -y, so a compass bearing is the map facing plus 90 degrees.
    const bearing = ((((st.look * 180) / Math.PI + 90) % 360) + 360) % 360;
    els.compass.style.transform = `translateX(${-bearing * 4}px)`;
    if (st.time >= st.voiceAt) {
      st.voiceAt = st.time + 1;
      callouts(u);
    }

    if (st.time >= st.tacAt) {
      const view = D.Renderer.viewSize();
      game.camera.x = u.x * D.config.TILE_SIZE - view.w / 2;
      game.camera.y = u.y * D.config.TILE_SIZE - view.h / 2;
      game.hoverTile = null;
      D.Renderer.draw(game);
      drawTactical(u);
      st.tacAt = st.time + 1 / 15;
    }
  }

  D.FP = {
    init(g) {
      game = g;
      buildDom();
    },

    isActive() {
      return st.active;
    },

    isArmed() {
      return st.armed;
    },

    setArmed(on) {
      st.armed = !!on && D.Pilot.available(game);
      els.toggle.classList.toggle('on', st.armed);
      els.toggle.setAttribute('aria-pressed', String(st.armed));
      els.hint.classList.toggle('hidden', !st.armed);
      els.map.classList.toggle('fp-picking', st.armed);
      if (st.armed) {
        game.placement = null;
        loadThree().catch(() => {});
      }
    },

    /** Map click while armed. */
    pick(wx, wy) {
      let best = null;
      let bd = 0.8;
      for (const u of game.units) {
        if (!D.Pilot.canPilot(game, u)) continue;
        const d = Math.hypot(u.x - wx, u.y - wy);
        if (d < bd) {
          bd = d;
          best = u;
        }
      }
      if (!best) {
        D.Game.pushMessage(game, 'Click one of your vehicles to enter it.');
        return false;
      }
      D.FP.enter(best.id);
      return true;
    },

    enter(id) {
      const u = D.Entities.getById(game, id);
      if (!D.Pilot.canPilot(game, u) || game.phase !== 'playing') return Promise.resolve(false);
      const wait = prepare(id, () => D.FP.enter(id));
      if (wait) return wait;
      if (!D.Pilot.enter(game, u)) return Promise.resolve(false);
      st.unitId = u.id;
      st.look = u.facing;
      st.pitch = -0.05;
      st.lastHp = u.hp;
      openView(u.type);
      const v = unitView(u);
      v.hull = u.facing;
      v.aim = u.facing;
      v.obj.position.copy(worldPoint(u.x, u.y, 0));
      v.obj.rotation.set(0, F().yaw(u.facing), 0);
      camera.position.copy(v.obj.position);
      toast('Driving ' + D.config.units[u.type].name);
      D.FPVoice.say('enter', true);
      return Promise.resolve(true);
    },

    /** Board the commander's ornithopter. */
    fly() {
      if (!D.Pilot.available(game) || game.phase !== 'playing') return Promise.resolve(false);
      const wait = prepare('ornithopter', () => D.FP.fly());
      if (wait) return wait;
      st.flight = D.FPFlight.launch(game, terrain.heightAt);
      st.cockpit = false;
      st.look = st.flight.heading;
      st.unitId = null;
      st.aim = null;
      st.squad = [];
      st.camPos = null;
      craft = D.FPModels.ornithopter(st.flight.owner);
      craft.rotation.order = 'YXZ';
      craft.wings = craft.children.filter((c) => c.name === 'wing');
      scene.add(craft);
      openView('ornithopter');
      els.hud.classList.add('flying');
      els.exit.textContent = 'Land';
      scene.fog.density = fogDensity();
      camera.position.set(st.flight.x, st.flight.y + 6, st.flight.z);
      toast('Ornithopter launched');
      D.FPVoice.say('takeoff', true);
      return Promise.resolve(true);
    },

    exit(reason) {
      st.pendingEnter = null;
      if (!st.active) return;
      st.active = false;
      clearKeys();
      releasePointer();
      const flight = st.flight ? flightView() : null;
      if (flight) {
        if (craft) scene.remove(craft);
        craft = null;
        if (markers) markers.visible = false;
        st.flight = null;
        st.recon = [];
        game.recon = null;
        els.hud.classList.remove('flying');
        els.exit.textContent = 'Exit vehicle';
        scene.fog.density = fogDensity();
        camera.fov = 70;
        camera.updateProjectionMatrix();
      }
      const u = st.map === game.map && st.unitId != null ? D.Entities.getById(game, st.unitId) : null;
      if (u) D.Pilot.exit(game, u);
      D.FPAudio.stop();
      D.FPVoice.stop();
      els.voice.classList.remove('show');
      els.view.classList.add('hidden');
      els.tac.classList.add('hidden');
      els.tacTitle.classList.add('hidden');
      document.getElementById('app').classList.remove('fp-mode');
      els.wrap.prepend(els.map);
      D.Renderer.resize();
      if (st.map === game.map) {
        setSpeed(st.prevSpeed);
        const v = units.get(st.unitId);
        const x = flight ? flight.x : u ? u.x : v ? F().toMapX(v.obj.position.x) : null;
        const y = flight ? flight.y : u ? u.y : v ? F().toMapY(v.obj.position.z) : null;
        if (x != null) {
          const view = D.Renderer.viewSize();
          game.camera.x = x * D.config.TILE_SIZE - view.w / 2;
          game.camera.y = y * D.config.TILE_SIZE - view.h / 2;
          D.Renderer.clampCamera(game);
        }
        if (u && u.hp > 0) game.selection.ids = [u.id];
        if (reason) D.Game.pushMessage(game, reason);
      }
      st.unitId = null;
      st.squad = [];
      if (fx) fx.clear();
      syncAvailability();
      if (D.UI) {
        D.UI.invalidateSelection();
        D.UI.refresh(game);
      }
    },

    /** Returns true when the key was handled here. */
    onKeyDown(e) {
      if (!st.active) {
        if (!D.Pilot.available(game) || game.phase !== 'playing' || modalOpen()) return false;
        if (e.code === 'Escape' && st.armed) {
          e.preventDefault();
          D.FP.setArmed(false);
          return true;
        }
        if (e.code === 'KeyO' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          D.FP.fly();
          return true;
        }
        if (e.code === 'KeyV' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          const sel = game.selection.ids.map((id) => D.Entities.getById(game, id)).find((u) => D.Pilot.canPilot(game, u));
          if (sel && !st.armed) D.FP.enter(sel.id);
          else D.FP.setArmed(!st.armed);
          return true;
        }
        return false;
      }
      if (modalOpen()) return e.code !== 'Escape';
      if (e.ctrlKey || e.metaKey) return false;
      keys[e.code] = true;
      if (st.flight) {
        if (e.code === 'KeyV' && !e.repeat) {
          st.cockpit = !st.cockpit;
          st.camPos = null;
        }
        if (!['Escape', 'Tab', 'KeyM', 'KeyL', 'Slash'].includes(e.code)) {
          e.preventDefault();
          return true;
        }
      }
      switch (e.code) {
        case 'Escape':
          D.FP.exit();
          break;
        case 'Tab':
          if (!e.repeat) st.locked ? releasePointer() : lockPointer();
          break;
        case 'Space':
          if (!e.repeat) tryFire(true);
          break;
        case 'KeyF':
          if (!e.repeat) command('fire');
          break;
        case 'KeyG':
          if (!e.repeat) command('follow');
          break;
        case 'KeyM':
          if (!e.repeat) toast(D.FPVoice.toggle() ? 'Voice on' : 'Voice off');
          break;
        case 'KeyL':
          if (!e.repeat) cycleMood();
          break;
        case 'KeyX':
          if (!e.repeat) command('hold');
          break;
        case 'Slash':
          releasePointer();
          D.UI.showHelp();
          break;
        default:
          break;
      }
      e.preventDefault();
      return true;
    },

    onKeyUp(e) {
      keys[e.code] = false;
    },

    /** Called right before each simulation tick. */
    beforeTick() {
      if (!st.active) return;
      const u = st.flight ? null : pilot();
      if (u) {
        const fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
        const turn = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
        D.Pilot.setInput(u, fwd, turn, st.look);
      }
      prev.clear();
      for (const o of game.units) prev.set(o.id, { x: o.x, y: o.y, f: o.facing });
      prevShells.clear();
      for (const s of game.projectiles || []) prevShells.set(s.id, { x: s.x, y: s.y });
    },

    /** Returns true when the first-person view rendered this frame. */
    frame(dt, alpha) {
      syncAvailability();
      if (!st.active) return false;
      if (game.map !== st.map || !D.Pilot.available(game) || game.phase !== 'playing') {
        D.FP.exit();
        return false;
      }
      if (st.flight) {
        st.time += dt;
        if (modalOpen()) {
          clearKeys();
          releasePointer();
        }
        updateFlight(dt);
        syncUnits(dt, alpha, null);
        syncBuildings(dt);
        syncWorms(dt);
        st.shake = Math.max(0, st.shake - dt * 1.8);
        els.hurt.style.opacity = 0;
        els.targetRing.visible = false;
        consumeFx();
        syncShells(alpha);
        fx.update(dt);
        const f = st.flight;
        D.FPAudio.update(camera.position, camera.getWorldDirection(new THREE.Vector3()), f.speed / D.FPFlight.BOOST, keys.KeyW ? 1 : 0.3);
        present(dt, flightView(), updateFlightHud);
        return true;
      }
      const u = pilot();
      if (!u) {
        D.FP.exit('Your vehicle was destroyed.');
        return false;
      }
      st.time += dt;
      if (modalOpen()) {
        clearKeys();
        releasePointer();
      }

      // Steering also carries the view around with the hull.
      const v = unitView(u);
      const before = v.hull;
      const p = interp(u, alpha);
      st.look += F().angleDiff(before, p.f);

      if (st.time >= st.squadAt) {
        st.squad = D.Pilot.squad(game, u).map((o) => o.id);
        st.squadAt = st.time + 0.25;
      }
      syncUnits(dt, alpha, u);
      syncBuildings(dt);
      syncWorms(dt);
      placeCamera(u, dt);

      if (u.hp < st.lastHp) {
        st.hurt = 1;
        st.shake = Math.max(st.shake, 0.7);
        D.FPAudio.hit();
        D.FPVoice.say(u.hp < u.hpMax * 0.3 ? 'lowHp' : 'hit');
      }
      st.lastHp = u.hp;
      if (u.pilot.impact > 0.05) {
        st.shake = Math.max(st.shake, Math.min(0.8, u.pilot.impact * 1.5));
        if (u.pilot.impact > 0.15) D.FPAudio.bump(u.pilot.impact);
      }
      u.pilot.impact = 0;
      st.hurt = Math.max(0, st.hurt - dt * 2);
      els.hurt.style.opacity = st.hurt.toFixed(2);

      consumeFx();
      syncShells(alpha);
      if (Math.random() < dt * 3) {
        const a = Math.random() * Math.PI * 2;
        const r = 20 + Math.random() * 60;
        const hx = camera.position.x + Math.cos(a) * r;
        const hz = camera.position.z + Math.sin(a) * r;
        fx.haze(hx, terrain.heightAt(hx, hz) + 2, hz);
      }
      fx.update(dt);

      if (st.fireHeld || keys.Space) tryFire(false);

      st.aim = computeAim(u);
      const tv = st.aim.entity && sourceView(st.aim.entity.id);
      els.targetRing.visible = !!tv;
      if (tv) {
        els.targetRing.position.set(tv.obj.position.x, tv.obj.position.y + 0.3, tv.obj.position.z);
        els.targetRing.scale.setScalar((tv.info.radius || 6) + 0.8);
      }

      const def = D.config.units[u.type];
      D.FPAudio.update(camera.position, camera.getWorldDirection(new THREE.Vector3()), u.pilot.speed / def.speed, u.pilot.throttle);

      present(dt, u, () => updateHud(u));
      return true;
    },

    /** Debug handle for inspection and control self-tests. */
    debug() {
      return { THREE, scene, camera, renderer, composer, ao, sunDir, sun, hemi, grade, backdrop, mood: moodName, units, buildings, terrain, craft, state: st };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
