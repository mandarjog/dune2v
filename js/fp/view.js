/* global Dune2 */
/** First-person vehicle view layered over single-player games. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const F = () => D.FPFrame;

  const VIEW_DIST = 420;
  const SHADOW_DIST = 140;
  const LOWEST = -1.2; // how far down the driver can look

  let game = null;
  let THREE = null;
  let loading = null;
  let renderer = null;
  let scene = null;
  let nearShadows = null;
  let prelink = null;
  let camera = null;
  let sun = null;
  let sunDir = null;
  let hemi = null;
  let backdrop = null;
  let moodName = null;
  let mood = null;
  let moodK = -1;
  let composer = null;
  let ao = null;
  let grade = null;
  let fx = null;
  let weather = null;
  let lit = null;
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
  const wrecks = [];
  const remains = []; // fallen soldiers and burnt-out hulls
  let pennants = null;
  let cabin = null; // the inside of the tank being driven
  let numbers = null; // painted on tanks and buildings in the first-person view
  const breeze = { x: 0, z: -1.5 };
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
    chasing: false, // third-person camera behind the vehicle
    chaseK: 1, // its distance, scaled
    chaseNow: 1,
    chasePull: 1, // share of that distance left clear of walls
    zoomOn: false, // gun sight latched with Z or the wheel
    zoomHeld: false, // held with the right mouse button
    zoomI: 1,
    zoom: 1, // magnification shown now
    cruise: false,
    align: false,
    free: false, // looking around the ornithopter
    freeYaw: 0,
    freePitch: 0,
    flyK: 1,
    flyNow: 1,
    mark: null, // where troops were last sent
    panel: false,
  };
  let lent = null;
  let cmd = null; // the live 3D command view while it owns the scene, or the flyover borrowing its world
  const over = () => !!cmd && !cmd.air; // seen through the command camera
  const snd = new Proxy({}, { get: (_, k) => (cmd && !cmd.air ? () => {} : D.FPAudio[k]) });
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

    els.weather = el('button', 'corner-btn fp-weather hidden', 'Weather');
    els.weather.type = 'button';
    els.weather.id = 'btn-fp-weather';
    els.weather.title = 'Trigger wind, a sandstorm or a thunderstorm (test)';
    corner.prepend(els.weather);
    els.weather.addEventListener('click', () => {
      els.weather.blur();
      cycleWeather();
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
       <div class="fp-scope"><span></span></div>
       <div class="fp-cross"><i></i><i></i><i></i><i></i></div>
       <div class="fp-target"></div>
       <div class="fp-toast"></div>
       <div class="fp-threat"></div>
       <div class="fp-hit"></div>
       <div class="fp-resume hidden"></div>
       <div class="fp-compass"><div class="fp-compass-strip"></div></div>
       <div class="fp-voice"><b></b><span></span></div>
       <div class="fp-status">
         <div class="fp-hull" title="Hull heading against your aim"><i></i><b></b></div>
         <div class="fp-name"></div>
         <div class="fp-bar"><span></span></div>
         <div class="fp-row"><span class="fp-hp"></span><span class="fp-speed"></span></div>
         <div class="fp-row"><span class="fp-ammo"></span><span class="fp-ready"></span></div>
         <div class="fp-reload"><span></span></div>
         <div class="fp-boost"><span></span></div>
       </div>
       <div class="fp-squad"></div>
       <div class="fp-keys">
         <b>W/S</b> drive · <b>A/D</b> steer · <b>Shift</b> boost · <b>E</b> cruise · <b>Q</b> turn to aim · <b>Click/Space</b> fire · <b>RMB/Z</b> zoom<br>
         <b>F</b> squad fire · <b>B</b> advance · <b>G</b> follow me · <b>X</b> hold · <b>T</b> switch vehicle<br>
         <b>C</b> chase view · <b>V</b> cockpit · <b>Tab</b> free mouse · <b>M</b> voice · <b>R</b> record · <b>Esc Esc</b> exit
       </div>
       <div class="fp-keys fp-flykeys">
         <b>Mouse</b> steer · <b>W/S</b> faster/slower · <b>Shift</b> boost · <b>A/D</b> bank · <b>Space/C</b> climb/descend<br>
         <b>H</b> hover · <b>Q/E</b> strafe · <b>Click/F</b> send troops · <b>T</b> take vehicle · <b>RMB</b> look around · <b>Z</b> zoom<br>
         <b>V</b> cockpit · <b>Tab</b> free mouse · <b>M</b> voice · <b>R</b> record · <b>Esc Esc</b> land
       </div>
       <button type="button" class="corner-btn fp-opts-btn" id="btn-fp-opts" title="Mouse and camera settings">Controls</button>
       <div class="fp-opts hidden">
         <label>Mouse sensitivity <output class="fp-sens-out"></output><input type="range" class="fp-sens" min="0.3" max="3" step="0.05"></label>
         <label><input type="checkbox" data-opt="invertY"> Invert mouse up/down</label>
         <label><input type="checkbox" data-opt="follow"> Hull turns to follow my aim</label>
         <label><input type="checkbox" data-opt="chase"> Drive from the chase view</label>
         <label><input type="checkbox" data-opt="hints"> Show key hints</label>
         <p><b>Wheel</b> zooms or moves the camera. <b>+/−</b> change game speed. Click the tactical map or minimap to send troops there; in a vehicle, right-click it to fire there.</p>
         <button type="button" class="corner-btn fp-opts-reset">Reset</button>
       </div>
       <button type="button" class="corner-btn fp-exit" id="btn-fp-exit">Exit vehicle</button>
       <button type="button" class="corner-btn fp-record" id="btn-fp-record" title="Record the 3D view with sound (R)">Record (R)</button>
       <button type="button" class="corner-btn fp-mood-in hidden" id="btn-fp-mood-in">Sky</button>
       <button type="button" class="corner-btn fp-weather-in hidden" id="btn-fp-weather-in">Weather</button>
       <button type="button" class="corner-btn fp-voice-in" id="btn-fp-voice-in" title="Switch voice callouts between English accents, several languages and off (M)">Voice</button>`
    );
    els.view.appendChild(els.hud);
    wrap.appendChild(els.view);
    const q = (s) => els.hud.querySelector(s);
    els.scope = q('.fp-scope');
    els.scopeLabel = q('.fp-scope span');
    els.hull = q('.fp-hull b');
    els.boost = q('.fp-boost');
    els.boostBar = q('.fp-boost span');
    buildOptions(q);
    els.hurt = q('.fp-hurt');
    els.threat = q('.fp-threat');
    els.cross = q('.fp-cross');
    els.target = q('.fp-target');
    els.toast = q('.fp-toast');
    els.hit = q('.fp-hit');
    els.resume = q('.fp-resume');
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
    els.record = q('.fp-record');
    if (!D.FPRecorder.supported()) els.record.classList.add('hidden');
    els.record.addEventListener('click', () => {
      els.record.blur();
      toggleRecording();
    });
    els.moodIn = q('.fp-mood-in');
    els.moodIn.addEventListener('click', () => {
      els.moodIn.blur();
      cycleMood();
    });
    els.weatherIn = q('.fp-weather-in');
    els.weatherIn.addEventListener('click', () => {
      els.weatherIn.blur();
      cycleWeather();
    });
    els.voiceIn = q('.fp-voice-in');
    els.voiceIn.addEventListener('click', () => {
      els.voiceIn.blur();
      cycleVoice();
    });
    labelVoice();

    const top = document.querySelector('#sidebar .sidebar-top');
    els.tac = el('div', 'fp-tactical hidden');
    els.tac.id = 'fp-tactical';
    els.tacTitle = el('div', 'section-title fp-tac-title hidden', 'Tactical map · click to send troops');
    top.after(els.tacTitle, els.tac);

    els.map = document.getElementById('game-canvas');
    els.wrap = wrap;

    els.canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) st.fireHeld = false;
      if (e.button === 2) st.drag = st.zoomHeld = st.free = false;
    });
    els.canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('mousedown', (e) => mapGate.begin(e, st.active), true);
    const onMap = (mini) => (e) => {
      if (!st.active) return;
      if (mapGate.allows(e, performance.now())) onMapClick(e, mini);
      else e.preventDefault();
    };
    els.map.addEventListener('mousedown', onMap(false));
    const mm = document.getElementById('minimap');
    if (mm) {
      mm.addEventListener('mousedown', onMap(true));
      mm.addEventListener('contextmenu', (e) => st.active && e.preventDefault());
    }
    els.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', onLockChange);
    window.addEventListener('blur', clearKeys);
    window.addEventListener('resize', () => st.active && resize());
  }

  function clearKeys() {
    for (const k in keys) keys[k] = false;
    st.fireHeld = false;
    st.drag = st.zoomHeld = st.free = false;
  }

  function buildOptions(q) {
    const C = D.FPControls;
    els.opts = q('.fp-opts');
    const btn = q('.fp-opts-btn'), sens = q('.fp-sens'), out = q('.fp-sens-out');
    const boxes = [...els.opts.querySelectorAll('[data-opt]')];
    syncOptions = () => {
      sens.value = C.prefs.sens;
      out.textContent = C.prefs.sens.toFixed(2) + '×';
      for (const b of boxes) b.checked = C.prefs[b.dataset.opt];
      els.hud.classList.toggle('nohints', !C.prefs.hints);
    };
    btn.addEventListener('click', () => {
      btn.blur();
      showOptions(!st.panel);
    });
    // A focused field would swallow the driving keys.
    const done = (e) => e.target.blur();
    sens.addEventListener('input', () => (C.set('sens', +sens.value), syncOptions()));
    sens.addEventListener('change', done);
    sens.addEventListener('pointerup', done);
    for (const b of boxes) {
      b.addEventListener('change', () => {
        C.set(b.dataset.opt, b.checked);
        if (b.dataset.opt === 'chase' && !st.flight) setChase(b.checked);
        syncOptions();
        b.blur();
      });
    }
    q('.fp-opts-reset').addEventListener('click', (e) => {
      e.target.blur();
      C.reset();
      if (!st.flight) setChase(false);
      syncOptions();
    });
    syncOptions();
  }
  let syncOptions = () => {};

  function showOptions(on) {
    st.panel = !!on;
    els.opts.classList.toggle('hidden', !st.panel);
    if (st.panel) {
      syncOptions();
      releasePointer();
    }
  }

  function resetControls() {
    st.zoomOn = st.zoomHeld = st.cruise = st.align = st.free = false;
    st.zoom = 1;
    st.freeYaw = st.freePitch = 0;
    st.mark = null;
    st.chasePull = 1;
    st.chaseNow = st.chaseK;
    st.flyNow = st.flyK;
    els.hud.classList.remove('zoomed');
    els.hud.classList.remove('quiet');
    showOptions(false);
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

  /**
   * Only the scene pass draws edges that need multisampling. The composer would
   * otherwise run every full-screen pass after it through multisampled targets
   * too, so keep one such target for the scene and two plain ones for the rest.
   */
  function keepMultisamplingToScene(c) {
    const sceneRT = c.renderTarget2;
    const first = c.renderTarget1;
    first.samples = 0;
    first.depthBuffer = false;
    const second = first.clone();
    c.swapBuffers = () => {
      const was = c.readBuffer;
      c.readBuffer = c.writeBuffer;
      c.writeBuffer = was === sceneRT ? second : was;
    };
    const render = c.render.bind(c);
    c.render = (dt) => {
      c.readBuffer = sceneRT;
      c.writeBuffer = first;
      render(dt);
      c.readBuffer = sceneRT;
      c.writeBuffer = first;
    };
    const setSize = c.setSize.bind(c);
    c.setSize = (w, h) => {
      setSize(w, h);
      second.setSize(first.width, first.height);
    };
  }

  /**
   * Bloom would add its glow onto the scene in a full-screen pass of its own, and
   * without ambient occlusion that pass lands in the multisampled scene target.
   * The tone-mapping pass reads the scene anyway, so it adds the same glow there.
   */
  function foldBloomIntoOutput(bloom, output) {
    const m = output.material, glow = (output.uniforms.tBloom = { value: null });
    m.fragmentShader = m.fragmentShader
      .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse; uniform sampler2D tBloom;')
      .replace('gl_FragColor = texture2D( tDiffuse, vUv );', `gl_FragColor = texture2D( tDiffuse, vUv );
			vec4 glow = texture2D( tBloom, vUv );
			gl_FragColor.rgb += glow.rgb * glow.a;
			gl_FragColor.a += glow.a;`);
    const quad = bloom.fsQuad, draw = quad.render.bind(quad);
    quad.render = (r) => { if (quad.material !== bloom.blendMaterial) draw(r); };
    // Leave the scene target unbound too; only that last blend would touch it.
    const render = bloom.render.bind(bloom);
    let bind = null, sceneRT = null;
    const bindUnlessScene = function (t, face, level) { if (t !== sceneRT) bind.call(this, t, face, level); };
    bloom.render = (r, write, read, dt, mask) => {
      bind = r.setRenderTarget; sceneRT = read;
      r.setRenderTarget = bindUnlessScene;
      try { render(r, write, read, dt, mask); } finally { r.setRenderTarget = bind; }
      glow.value = bloom.renderTargetsHorizontal[0].texture;
    };
  }

  /**
   * The ambient occlusion pass draws the scene a second time, right after the scene
   * pass. Nothing has moved in between and its normal material reads no shadows, so
   * it reuses the matrices and shadow maps of that pass. It also remembers only the
   * few objects it hides, where the stock pass records the visibility of every one.
   */
  function reuseSceneWork(pass) {
    const hidden = [], was = [];
    const hide = (o) => {
      if (o.visible === false) return;
      if (o.isPoints || o.isLine) {
        hidden.push(o); was.push(o.visible);
        o.visible = false;
        return;
      }
      const c = o.children;
      for (let i = 0; i < c.length; i++) hide(c[i]);
    };
    pass.overrideVisibility = () => hide(pass.scene);
    pass.restoreVisibility = () => {
      for (let i = 0; i < hidden.length; i++) hidden[i].visible = was[i];
      hidden.length = was.length = 0;
    };
    const draw = pass.renderOverride.bind(pass);
    pass.renderOverride = (r, material, target, color, alpha) => {
      const s = pass.scene, sm = r.shadowMap, matrices = s.matrixWorldAutoUpdate, shadows = sm.autoUpdate;
      s.matrixWorldAutoUpdate = sm.autoUpdate = false;
      try { draw(r, material, target, color, alpha); } finally { s.matrixWorldAutoUpdate = matrices; sm.autoUpdate = shadows; }
    };
  }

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
    nearShadows = D.FPShadows.create(THREE, scene, camera, sun);
    fx = D.FPEffects.create(THREE, scene);
    weather = D.FPWeather.create(THREE, scene);
    D.FPShadows.splitCasters(renderer);
    prelink = D.FPPrelink.install(THREE, renderer);
    lit = D.FPRain.lights(THREE, sun, hemi, scene);
    pennants = D.FPWW1.flags(scene);
    numbers = D.FPNumbers.batch(scene);
    cabin = D.FPCabin.create(THREE, scene);

    const A = D.FPAssets.addons;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    composer = new A.EffectComposer(renderer, rt);
    keepMultisamplingToScene(composer);
    composer.addPass(new A.RenderPass(scene, camera));
    ao = new A.GTAOPass(scene, camera, 1, 1);
    ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.1, samples: 12 });
    ao.blendIntensity = 0.85;
    if (weather.haboob) weather.haboob.occlusion(ao);
    if (D.FPSandspout) D.FPSandspout.occlusion(ao);
    reuseSceneWork(ao);
    // Keep the sky, horizon, smoke and falling sand out of the ambient occlusion depth pass.
    const hide = ao.overrideVisibility.bind(ao);
    ao.overrideVisibility = () => {
      hide();
      backdrop.sky.visible = backdrop.horizon.visible = weather.group.visible = fx.group.visible = false;
      cabin.hide = cabin.mesh.visible;
      cabin.mesh.visible = false;
      for (const v of worms.values()) v.falls.visible = false;
      D.FPSoldiers.shade(false);
    };
    const restore = ao.restoreVisibility.bind(ao);
    ao.restoreVisibility = () => {
      restore();
      cabin.mesh.visible = cabin.hide;
      backdrop.sky.visible = backdrop.horizon.visible = weather.group.visible = fx.group.visible = true;
      for (const v of worms.values()) v.falls.visible = true;
      D.FPSoldiers.shade(true);
    };
    if (D.FPDetail) D.FPDetail.occlusion(ao);
    if (D.FPFarFolk) D.FPFarFolk.occlusion(ao);
    if (D.FPCraterRide) D.FPCraterRide.occlusion(ao);
    composer.addPass(ao);
    const bloom = new A.UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.45, 2.2), output = new A.OutputPass();
    foldBloomIntoOutput(bloom, output);
    composer.addPass(bloom);
    composer.addPass(output);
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
    const d = mood.fogDensity;
    return st.flight ? d * 0.56 : d;
  }

  function applyMood() {
    const name = D.FPMood.forGame(game);
    const k = D.FPMood.blend(game);
    if (renderer && k !== moodK && (Math.abs(k - moodK) > 0.002 || k === 0 || k === 1)) {
      moodName = name;
      moodK = k;
      const { mood: m, sunDir: dir, env } = backdrop.apply(k, renderer);
      mood = m;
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
      weather.setDust(m.dust);
      const g = grade.uniforms;
      g.shadowTint.value = new THREE.Vector3(...m.shadowTint);
      g.lightTint.value = new THREE.Vector3(...m.lightTint);
      g.sat.value = m.saturation;
      g.contrast.value = m.contrast;
    }
    const label = D.FPMood.get(name).label;
    if (els.mood.textContent !== label) {
      els.mood.textContent = label;
      els.moodIn.textContent = 'Sky: ' + label + ' (L)';
    }
  }

  function cycleMood() {
    if (!D.FPMood.selectable(game)) return;
    D.FPMood.next(game);
    applyMood();
    if (st.active) toast('Sky: ' + D.FPMood.get(moodName).label);
  }

  const WEATHER_LABEL = { calm: 'Calm', wind: 'Wind', storm: 'Sandstorm', rain: 'Thunderstorm' };

  const pane = { speed: 0, aspect: 1, inside: false };

  function labelWeather() {
    const s = D.Weather.forGame(game);
    if (els.weatherSeq === s.seq && els.weatherMap === game.map) return;
    els.weatherSeq = s.seq;
    els.weatherMap = game.map;
    els.weather.textContent = WEATHER_LABEL[s.kind];
    els.weatherIn.textContent = 'Weather: ' + WEATHER_LABEL[s.kind] + ' (K)';
  }

  function cycleWeather() {
    if (!D.Weather.selectable(game)) return;
    const s = D.Weather.next(game);
    labelWeather();
    if (st.active) toast(s.kind === 'calm' ? 'Weather: Calm' : WEATHER_LABEL[s.kind] + ' · ' + s.dir.label);
  }

  /** Apply the current wind, sandstorm or thunderstorm to the 3D scene. */
  function updateWeather(dt) {
    applyMood();
    const s = D.Weather.forGame(game);
    const m = mood;
    const k = s.storm;
    // Smoke from prolonged fighting hangs over the field.
    const smog = fx.smog;
    const haze = Math.min(1, k + s.wind * 0.1 + smog * 0.12);
    const fog = scene.fog.color;
    const d = m.dust;
    fog.setRGB(m.fog[0] + (d[0] * 0.62 - m.fog[0]) * haze, m.fog[1] + (d[1] * 0.55 - m.fog[1]) * haze, m.fog[2] + (d[2] * 0.5 - m.fog[2]) * haze);
    const thick = st.flight ? 0.004 : 0.0115;
    const base = fogDensity() * (1 + s.wind * 0.45 + smog * 0.7) + s.rain * 0.0022;
    scene.fog.density = base + (thick - base) * k;
    sun.intensity = m.sunIntensity * (1 - k * 0.78) * (1 - smog * 0.1);
    hemi.intensity = m.hemiIntensity * (1 + k * 0.3);
    scene.environmentIntensity = m.env * (1 - k * 0.3);
    sun.color.setRGB(m.sun[0], m.sun[1], m.sun[2]);
    hemi.color.setRGB(m.hemiSky[0], m.hemiSky[1], m.hemiSky[2]);
    // Light inside a sandstorm is filtered through the dust.
    if (k > 0) hemi.color.lerp(fog, 0.6 * k);
    D.FPRain.shade(s, lit, 1);
    if (terrain.soak) terrain.soak(D.FPRain.wetU.uWet.value[0]);
    // Wet weather drains the warmth from the picture.
    grade.uniforms.sat.value = m.saturation * (1 - 0.3 * s.rain);
    grade.uniforms.lightTint.value.set(m.lightTint[0] * (1 - 0.13 * s.rain), m.lightTint[1], m.lightTint[2] * (1 + 0.18 * s.rain));
    backdrop.weather(m, fog, Math.min(1, k + s.wind * 0.08 + smog * 0.1));
    // A faint breeze always moves the air; it veers slowly when the wind changes.
    const v = 2.6 + Math.sin(s.clock * 0.21) * 0.8 + D.Weather.speed(s) * 0.8;
    const ease = 1 - Math.exp(-dt * 1.5);
    breeze.x += (s.dir.x * v - breeze.x) * ease;
    breeze.z += (s.dir.y * v - breeze.z) * ease;
    fx.setWind(breeze.x, breeze.z);
    fx.setLight(sunDir, m.sun, sun.intensity, m.hemiSky);
    weather.setLight(sunDir, m.glowStrength * (1 - k * 0.7), sun.color, m.glowStrength);
    backdrop.air(m, sunDir, (1 - 0.8 * k) * (1 - 0.9 * s.rain) * (1 - 0.3 * smog), game.map, !cmd && !st.flight, s.clock);
    if (cmd) cmd.light(s, dt, fogDensity());
    if (over()) return;
    weather.update(s, camera.position, terrain, !!st.flight, dt, st.look);
    backdrop.rain(m, s.rain, weather.rain);
    if (st.flight) {
      pane.speed = st.flight.speed;
      pane.aspect = camera.aspect;
      pane.inside = st.cockpit;
      weather.shield(s, pane, dt);
    } else weather.shield(null);
    D.FPAudio.weather(s.wind, k, s.rain);
    if (s.bolt && s.bolt.id !== st.bolt) {
      st.bolt = s.bolt.id;
      if (s.bolt.t < 0.5) D.FPAudio.thunder(s.bolt.dist, s.bolt.power);
    }
    if (st.weatherSeq !== s.seq) {
      if (s.kind === 'storm' && s.t < 3) {
        toast('Sandstorm incoming');
        D.FPVoice.say('storm', true);
      } else if (s.kind === 'calm' && st.weatherKind === 'storm') D.FPVoice.say('stormEnd');
      else if (s.kind === 'rain' && s.t < 3) toast('Thunderstorm incoming');
      st.weatherSeq = s.seq;
      st.weatherKind = s.kind;
    }
  }

  function dropView(v) {
    scene.remove(v.obj);
    if (v.rubble) v.rubble.dispose();
    if (v.obj.running) D.FPWW1.release(v.obj);
  }

  function clearEntities() {
    if (D.FPUnload) D.FPUnload.clear();
    for (const m of [units, buildings, worms]) {
      for (const v of m.values()) dropView(v);
      m.clear();
    }
    prev.clear();
    prevShells.clear();
    shellStart.clear();
    aimedWalls.clear();
    wrecks.length = 0;
    clearRemains();
    if (fx) {
      fx.clear();
      fx.clearTracks();
    }
    if (pennants) {
      pennants.begin(0, 0);
      pennants.end();
      numbers.end();
    }
  }

  function ensureTerrainSwap() {
    const kept = D.FPTerrain.park(terrain, game.map);
    if (!terrain) return;
    scene.remove(terrain.group);
    if (!kept) terrain.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    terrain = null;
  }

  function ensureTerrain() {
    if (terrainMap === game.map) return;
    clearEntities();
    ensureTerrainSwap();
    terrain = D.FPTerrain.reuse(THREE, game.map);
    terrainMap = game.map;
    scene.add(terrain.group);
    fx.setView(camera, terrain.heightAt, looseAt);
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
    if (st.everLocked && st.active && !st.locked && performance.now() - (st.lostAt || 0) < 2500) toast('Click again in a moment to take the mouse');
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
      st.releasing = st.lostLock = false;
      showOptions(false);
      syncResume();
      st.everLocked = true;
      st.noLock = false;
      return;
    }
    st.fireHeld = st.zoomHeld = st.free = false;
    // The browser swallows Esc while locked; treat that unlock as exit.
    // Browsers keep Esc to themselves while the pointer is locked, and drop the
    // lock for other reasons too. Stay in the view and let the next Esc leave it.
    if (was && st.active) {
      st.lostAt = performance.now();
      st.lostLock = !st.releasing;
    }
    syncResume();
    st.releasing = false;
  }

  function syncResume() {
    const show = st.active && st.lostLock && !st.locked;
    els.resume.classList.toggle('hidden', !show);
    if (show) els.resume.innerHTML = 'Mouse released · <b>Click</b> to resume · <b>Esc</b> to ' + (st.flight ? 'land' : 'leave the vehicle');
  }

  function onMouseDown(e) {
    if (!st.active) return;
    e.preventDefault();
    if (e.button === 2) {
      // With the mouse captured the right button is free for the sight or a look around.
      if (st.locked) {
        if (st.flight) st.free = true;
        else st.zoomHeld = true;
      } else st.drag = true;
      return;
    }
    if (e.button !== 0) return;
    if (!st.locked && !st.noLock) {
      lockPointer();
      return;
    }
    if (!st.locked && st.noLock) lockPointer();
    if (st.flight) return directTroops();
    st.fireHeld = true;
    tryFire(true);
  }

  function pitchRange() {
    return inCabin() ? D.FPCabin.PITCH : st.chasing ? D.FPControls.CHASE.pitch : [LOWEST, 0.45];
  }

  function onMouseMove(e) {
    if (!st.active || !(st.locked || st.drag)) return;
    const s = D.FPControls.sens(st.zoom);
    const turn = (e.movementX || 0) * s, lift = D.FPControls.lift(e.movementY) * s;
    if (st.flight) {
      if (st.free) {
        st.freeYaw += turn;
        st.freePitch = Math.max(-1.1, Math.min(0.6, st.freePitch + lift));
      } else D.FPFlight.steer(st.flight, turn, lift);
      return;
    }
    // Moving the mouse right turns clockwise on the map.
    st.look += turn;
    const [lo, hi] = pitchRange();
    st.pitch = Math.max(lo, Math.min(hi, st.pitch + lift));
  }

  const zooming = () => st.zoomOn || st.zoomHeld;

  /** Wheel: one run from the far chase camera, in through the hatch, to the strongest sight. */
  function onWheel(e) {
    if (!st.active) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    if (!dy) return;
    const inward = dy < 0, C = D.FPControls;
    // Trackpads stream small steps; gather them before changing stage.
    const now = performance.now();
    if (now - (st.wheelAt || 0) > 300 || Math.sign(st.wheelSum || 0) === -Math.sign(dy)) st.wheelSum = 0;
    st.wheelAt = now;
    const stage = () => {
      st.wheelSum = (st.wheelSum || 0) + dy;
      if (Math.abs(st.wheelSum) < 60 || now < (st.wheelRest || 0)) return false;
      st.wheelSum = 0;
      st.wheelRest = now + 220;
      return true;
    };
    if (zooming()) {
      if (!stage()) return;
      if (inward) st.zoomI = Math.min(C.ZOOMS.length - 1, st.zoomI + 1);
      else if (st.zoomI > 0) st.zoomI--;
      else if (!st.zoomHeld) st.zoomOn = false;
      return;
    }
    const grow = Math.exp(Math.max(-120, Math.min(120, dy)) * 0.0015);
    if (st.flight) {
      if (!st.cockpit && !(inward && st.flyK <= 0.6)) st.flyK = Math.max(0.6, Math.min(3, st.flyK * grow));
      else if (inward && stage()) (st.zoomOn = true), (st.zoomI = 0);
      return;
    }
    if (st.chasing && !(inward && st.chaseK <= C.CHASE.near)) {
      st.chaseK = Math.max(C.CHASE.near, Math.min(C.CHASE.far, st.chaseK * grow));
      st.wheelSum = 0;
      return;
    }
    if (inCabin() && !inward) return;
    if (!stage()) return;
    if (inward && st.chasing) setChase(false);
    else if (inward) (st.zoomOn = true), (st.zoomI = 0);
    else (st.chaseK = st.chaseNow = C.CHASE.near), setChase(true);
  }

  function toggleZoom() {
    if (!st.zoomOn && st.zoomI === 0) st.zoomI = 1;
    st.zoomOn = !st.zoomOn;
  }

  /** Ease the magnification toward what is asked for. */
  function stepZoom(dt) {
    const want = zooming() ? D.FPControls.ZOOMS[st.zoomI] : 1;
    st.zoom += (want - st.zoom) * (1 - Math.exp(-dt * 14));
    if (Math.abs(want - st.zoom) < 0.01) st.zoom = want;
    const on = zooming();
    if (on !== st.zoomShown) els.hud.classList.toggle('zoomed', (st.zoomShown = on));
    if (on && st.zoomLabel !== want) els.scopeLabel.textContent = (st.zoomLabel = want) + '×';
  }

  const baseFov = () => (inCabin() ? D.FPCabin.FOV : 70);
  /** The sight is always taken from the gunner's seat. */
  const inChase = () => st.chasing && !st.cockpit && !zooming();

  function setChase(on) {
    if (on && st.cockpit) leaveCabin();
    st.chasing = !!on;
    st.chasePull = 1;
    if (D.FPControls.prefs.chase !== st.chasing) D.FPControls.set('chase', st.chasing);
    const [lo, hi] = pitchRange();
    st.pitch = Math.max(lo, Math.min(hi, st.pitch));
    if (st.chasing && st.pitch > -0.08) st.pitch = -0.1;
  }

  const inCabin = () => st.active && !st.flight && st.cockpit && cabin.mesh.visible;
  function setFov(f) {
    if (camera.fov === f) return;
    camera.fov = f;
    camera.updateProjectionMatrix();
    fx.resize((els.view.clientHeight || 600) * renderer.getPixelRatio(), f);
  }
  function leaveCabin() {
    st.cockpit = false;
    cabin.leave();
    els.hud.classList.remove('inside');
    setFov(70);
  }
  /** Duck inside the tank, or climb back to the hatch. */
  function toggleCabin() {
    if (st.cockpit) return leaveCabin();
    const v = units.get(st.unitId);
    if (!v || !v.info.nation) return;
    st.cockpit = true;
    st.zoomOn = false;
    const id = st.unitId, nation = v.info.nation;
    const go = () => {
      if (!st.active || st.flight || !st.cockpit || st.unitId !== id) return;
      st.pitch = Math.max(D.FPCabin.PITCH[0], Math.min(D.FPCabin.PITCH[1], st.pitch));
      cabin.enter(nation);
      els.hud.classList.add('inside');
      setFov(D.FPCabin.FOV);
    };
    if (cabin.ready(nation)) return go();
    cabin.load(nation).then(go, () => {
      if (st.active && st.cockpit && !st.flight) (st.cockpit = false), toast('The cockpit view could not be loaded');
    });
  }

  function toast(text) {
    els.toast.textContent = text;
    els.toast.classList.add('show');
    st.toastUntil = st.time + 2.2;
  }

  function labelVoice() {
    els.voiceIn.textContent = 'Voice: ' + D.FPVoice.label() + ' (M)';
  }

  function cycleVoice() {
    D.FPVoice.cycle();
    labelVoice();
    const mode = D.FPVoice.mode();
    if (!mode) els.voice.classList.remove('show');
    toast(mode === 'en' ? 'Voice: English accents' : mode === 'multi' ? 'Voice: multilingual' : 'Voice off');
  }

  function syncRecord() {
    const on = D.FPRecorder.isRecording();
    const s = Math.floor(D.FPRecorder.elapsed());
    const label = on ? `Stop ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} (R)` : 'Record (R)';
    if (els.record.textContent !== label) els.record.textContent = label;
    els.record.classList.toggle('on', on);
    els.record.setAttribute('aria-pressed', String(on));
  }

  function toggleRecording() {
    if (!st.active) return;
    if (D.FPRecorder.isRecording()) {
      D.FPRecorder.stop();
    } else {
      const ok = D.FPRecorder.start(els.canvas, (name) => {
        syncRecord();
        const msg = name ? 'Video saved: ' + name : 'Recording failed';
        if (st.active) toast(msg);
        else D.Game.pushMessage(game, msg);
      });
      toast(ok ? 'Recording · press R to stop' : 'Recording is not available in this browser');
    }
    syncRecord();
  }

  function tryFire(fresh) {
    const u = pilot();
    if (!u) return;
    const aim = computeAim(u);
    const r = D.Pilot.fire(game, u, aim);
    if (r.ok) {
      // A round aimed at a building lands where the sight lay on it.
      const bv = aim.entity && aim.entity.tileW != null && D.FPScars && buildings.get(aim.targetId);
      if (bv) {
        const eye = sightRay(true), h = D.FPScars.aim(bv, eye.o, eye.d);
        if (h) {
          const p = (game.projectiles || [])[game.projectiles.length - 1];
          if (D.config.units[u.type].weapon.projectile) { if (p && p.src === u.id) aimedWalls.set(p.id, h); }
          else aimedWall = { id: bv.id, h };
        }
      }
      if (aim.at && !r.strayed) {
        if (D.FPWounds) D.FPWounds.aim(aim.targetId, aim.at);
        const p = (game.projectiles || [])[game.projectiles.length - 1];
        if (p && p.src === u.id && D.config.units[u.type].weapon.projectile) aimedShots.set(p.id, aim.at);
      }
      const kind = D.config.units[u.type].weapon.kind;
      if (!D.FPJolt) st.recoil = kind === 'shell' ? 1 : 0.25;
      cabin.flare(kind === 'shell' ? 1 : 0.4);
      if (!D.FPJolt) st.shake = Math.max(st.shake, kind === 'shell' ? 0.5 : 0.08);
      st.hudAt = 0;
      if (D.FPShotLine && !D.config.units[u.type].weapon.projectile) D.FPShotLine.fired(u, aim, sightRay(), r.strayed);
      consumeFx();
      aimedWall = null;
      if (D.FPShotLine) D.FPShotLine.done();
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

  function command(kind, at) {
    const u = pilot();
    if (!u) return;
    let aim = at || computeAim(u);
    // Troops can be sent well past the reach of the gun.
    if (!at && kind === 'advance' && !aim.entity && aim.far) aim = aim.far;
    const r = D.Pilot.command(game, u, kind, aim);
    st.squadAt = 0;
    if (r.blocked) return toast('Troops cannot get there');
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
    } else if (kind === 'advance') {
      toast(n + ' advancing to that position');
      D.FPVoice.say('follow', true);
      markGround(r.x, r.y);
    } else {
      toast(n + ' firing at that position');
      D.FPVoice.say('ground', true);
      markGround(aim.x, aim.y);
    }
  }

  function markGround(x, y) {
    st.mark = { x, y, until: st.time + 6 };
  }

  /** Show for a few seconds where troops were sent. */
  function drawMark() {
    if (!els.markRing) {
      els.markRing = new THREE.Mesh(els.ringGeo, new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false, fog: false }));
      els.markRing.renderOrder = 5;
      scene.add(els.markRing);
    }
    const m = st.mark, left = m ? m.until - st.time : 0;
    els.markRing.visible = left > 0;
    if (left <= 0) return (st.mark = null);
    els.markRing.position.copy(worldPoint(m.x, m.y, 0.4));
    const far = Math.max(1, camera.position.distanceTo(els.markRing.position) / 120);
    els.markRing.scale.setScalar((4 + Math.max(0, left - 5.5) * 8) * far);
    els.markRing.material.opacity = Math.min(0.85, left);
  }

  /** From the air: send the nearest troops at whatever lies under the crosshair. */
  function directTroops(at) {
    const f = st.flight;
    if (!f || f.lost) return;
    const aim = at || airAim();
    if (!aim) return toast('Aim at the ground or an enemy to send troops');
    const r = D.Pilot.direct(game, f.owner, aim);
    if (r.blocked) return toast('Troops cannot get there');
    if (!r.count) {
      toast('No troops to send');
      return D.FPVoice.say('none', true);
    }
    const n = r.count + (r.count === 1 ? ' unit' : ' units');
    toast(r.targetId != null ? n + ' attacking ' + entityName(D.Entities.getById(game, r.targetId)) : n + ' advancing to that position');
    D.FPVoice.say(r.targetId != null ? 'attack' : 'follow', true);
    markGround(r.x, r.y);
  }

  const mapGate = D.FPControls.mapGate();

  /** Orders given on the tactical map or the minimap. */
  function onMapClick(e, mini) {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    const c = e.currentTarget, r = c.getBoundingClientRect();
    const me = D.Game.me(game);
    let w = null, hit = null;
    if (mini) {
      w = { x: ((e.clientX - r.left) / r.width) * game.map.width, y: ((e.clientY - r.top) / r.height) * game.map.height };
    } else {
      const view = D.Renderer.viewSize();
      const sx = ((e.clientX - r.left) / r.width) * view.w, sy = ((e.clientY - r.top) / r.height) * view.h;
      if (st.tac3d) {
        D.Command.within(() => {
          w = D.Renderer.screenToWorld(game, sx, sy);
          const p = D.Command.pick(game, sx, sy);
          if (p && p.entity && p.entity.owner !== me) hit = p.entity;
        });
      } else {
        w = D.Renderer.screenToWorld(game, sx, sy);
        let bd = 0.8;
        for (const o of game.units) {
          if (o.owner === me || o.hp <= 0 || !D.Renderer.shouldDrawUnit(game, o)) continue;
          const d = Math.hypot(o.x - w.x, o.y - w.y);
          if (d < bd) (bd = d), (hit = o);
        }
        if (!hit) hit = game.buildings.find((b) => b.owner !== me && b.hp > 0 && b.type !== 'concrete' && w.x >= b.tileX && w.y >= b.tileY && w.x < b.tileX + b.tileW && w.y < b.tileY + b.tileH && D.Renderer.shouldDrawBuilding(game, b)) || null;
      }
    }
    if (!w || !isFinite(w.x) || !isFinite(w.y)) return;
    const aim = { x: w.x, y: w.y, targetId: hit ? hit.id : null };
    if (st.flight) directTroops(aim);
    else command(e.button === 2 ? 'fire' : 'advance', aim);
  }

  function sightRay(whole) {
    camera.updateMatrixWorld();
    const o = camera.getWorldPosition(new THREE.Vector3());
    const d = camera.getWorldDirection(new THREE.Vector3());
    // Recoil and blows move the picture, never the aim.
    if (D.FPJolt && !st.flight) D.FPJolt.sight(units.get(st.unitId), camera, o, d);
    // Nothing between a chase camera and what it follows counts.
    if (st.rayFrom && !whole) o.addScaledVector(d, st.rayFrom);
    return { o, d };
  }

  /** The entity among `list` nearest the line of sight. */
  function underSight(list, o, d, reach, slack) {
    let best = null, bs = Infinity;
    const c = new THREE.Vector3();
    for (const e of list) {
      const v = sourceView(e.id);
      if (!v || !v.obj.visible) continue;
      const b = e.tileW != null;
      const r = b ? Math.min(e.tileW, e.tileH) * F().TILE * 0.45 : v.info.radius || 2;
      c.set(v.obj.position.x, v.obj.position.y + (v.info.height || 3) * 0.5, v.obj.position.z).sub(o);
      const t = c.dot(d);
      if (t <= 0 || t > reach) continue;
      const miss = Math.sqrt(Math.max(0, c.lengthSq() - t * t));
      if (miss > r + (t * slack) / st.zoom) continue;
      const score = miss / (r + 1) + t * 0.002;
      if (score < bs) (bs = score), (best = e);
    }
    return best;
  }

  /** The enemy under the crosshair from the air. */
  function airTarget(o, d) {
    const me = st.flight.owner;
    const foes = game.units.filter((e) => e.owner !== me && e.hp > 0);
    return underSight(foes, o, d, 700, 0.02) || underSight(game.buildings.filter((b) => b.owner !== me && b.hp > 0 && b.type !== 'concrete'), o, d, 700, 0.005);
  }

  function airAim() {
    const { o, d } = sightRay();
    const e = airTarget(o, d);
    if (e) {
      const p = e.tileW != null ? D.Entities.buildingCenter(e) : e;
      return { targetId: e.id, x: p.x, y: p.y, entity: e };
    }
    for (let t = 2; t < 900; t += Math.max(1, t * 0.01)) {
      const x = o.x + d.x * t, z = o.z + d.z * t;
      if (o.y + d.y * t <= terrain.heightAt(x, z)) {
        const mx = F().toMapX(x), my = F().toMapY(z);
        return mx < 0 || my < 0 || mx >= game.map.width || my >= game.map.height ? null : { targetId: null, x: mx, y: my };
      }
    }
    return null;
  }

  /** Take over the vehicle under the crosshair, or the nearest one. */
  function switchVehicle() {
    const { o, d } = sightRay();
    if (st.flight && st.flight.lost) return;
    const from = st.flight ? flightView() : pilot();
    if (!from) return;
    const reach = st.flight ? 40 : D.Pilot.SWITCH_RADIUS;
    const mine = game.units.filter((e) => !e.pilot && D.Pilot.canPilot(game, e) && Math.hypot(e.x - from.x, e.y - from.y) <= reach);
    const to = underSight(mine, o, d, 700, 0.02) || D.Pilot.nearestVehicle(game, from.x, from.y, reach);
    if (!to) return toast('No other vehicle of yours nearby');
    if (st.flight) return D.FP.enter(to.id);
    const inside = st.cockpit;
    if (!D.Pilot.transfer(game, from, to)) return;
    if (inside) leaveCabin();
    seat(to);
    st.cruise = st.align = false;
    st.squadAt = st.hudAt = 0;
    if (inside) toggleCabin();
    toast('Now driving ' + entityName(to));
    D.FPVoice.say('enter', true);
  }

  function seat(u) {
    const old = units.get(u.id);
    const facing = old && old.drive ? old.hull : u.facing;
    if (old && old.drive) u.facing = u.pilot.aim = ((facing % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    prev.delete(u.id);
    st.unitId = u.id;
    st.look = u.facing;
    st.pitch = st.chasing ? -0.1 : -0.05;
    st.peekSide = 0;
    st.lastHp = u.hp;
    st.chasePull = 1;
  }

  function stepGameSpeed(dir) {
    const steps = [0.5, 1, 1.5, 2, 3];
    let i = steps.indexOf(game.speedMult || 1);
    if (i < 0) i = 1;
    const v = steps[Math.max(0, Math.min(steps.length - 1, i + dir))];
    setSpeed(v);
    D.FP.keepSpeed(v);
    toast('Game speed ' + v + '×');
  }

  function entityName(e) {
    if (!e) return '';
    const def = e.tileW != null ? D.config.buildings[e.type] : D.config.units[e.type];
    const name = (def && def.name) || e.type;
    return numbered(e) ? name + ' #' + e.id : name;
  }

  /** Tanks and buildings carry their id painted on them. */
  function numbered(e) {
    return e.tileW != null ? e.type !== 'concrete' : D.FPWW1.has(e.type);
  }

  const aimedShots = new Map(); // projectile id -> spot on the target's hull
  const aimedWalls = new Map(); // projectile id -> spot on the target building
  let aimedWall = null;
  const PART_LABEL = { track: 'TRACKS', crew: 'CREW' };
  const HIT_LABEL = { track: 'Track hit', disabled: 'Tracks destroyed · vehicle disabled', critical: 'Critical hit!', wrecked: 'Critical hit · destroyed', stray: 'Missed weak spot' };

  /** Nearest enemy tank under the ray, with the part it strikes. */
  function hullUnderRay(u, o, d) {
    let found = null;
    const ro = new THREE.Vector3(), rd = new THREE.Vector3(), inv = new THREE.Matrix4();
    for (const e of game.units) {
      if (e.owner === u.owner || e.hp <= 0) continue;
      const v = units.get(e.id);
      if (!v || !v.obj.visible || !v.parts.mounts) continue;
      ro.copy(v.obj.position).sub(o);
      const along = ro.dot(d);
      if (along <= 0 || along > 200 || ro.lengthSq() - along * along > 64) continue;
      v.obj.updateMatrixWorld();
      inv.copy(v.obj.matrixWorld).invert();
      ro.copy(o).applyMatrix4(inv);
      rd.copy(d).transformDirection(inv);
      const h = D.FPWW1.partAt(v.obj, e.type, ro.toArray(), rd.toArray());
      if (h && (!found || h.t < found.t)) found = { e, t: h.t, part: h.part, at: ro.clone().addScaledVector(rd, h.t) };
    }
    return found;
  }

  function computeAim(u) {
    const { o, d } = sightRay();
    let best = null;
    let bestT = Infinity, sunk = false;
    const c = new THREE.Vector3();
    const test = (e, v, r, h, at, dy) => {
      const p = at || v.obj.position;
      c.set(p.x, p.y + h * 0.5 + (dy || 0), p.z).sub(o);
      const t = c.dot(d);
      if (t <= 0 || t > 200) return;
      const miss = Math.sqrt(Math.max(0, c.lengthSq() - t * t));
      // Slight aim assist grows with distance.
      if (miss > r + (t * 0.012) / st.zoom) return;
      if (t < bestT) {
        bestT = t;
        best = e;
        sunk = !!dy;
      }
    };
    const exact = hullUnderRay(u, o, d);
    if (exact) {
      best = exact.e;
      bestT = exact.t;
    }
    for (const e of exact ? [] : game.units) {
      if (e.owner === u.owner || e.hp <= 0) continue;
      const v = units.get(e.id);
      if (!v || !v.obj.visible) continue;
      test(e, v, v.info.radius, v.info.height);
      // A man who has stepped round a hull still stands for his squad.
      if (v.parts.soldiers) for (const s of v.parts.soldiers) {
        if (s.holder.visible && s.idle && s.idle.dodge && s.idle.dodge.on) test(e, v, 0.9, v.info.height, s.holder.getWorldPosition(new THREE.Vector3()));
        const dy = D.FPCraterMen && s.holder.visible ? D.FPCraterMen.drop(s) : 0;
        if (dy < -0.05) test(e, v, 0.9, v.info.height, s.holder.getWorldPosition(new THREE.Vector3()), dy);
      }
    }
    for (const b of exact ? [] : game.buildings) {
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
    if (best && (bestT <= groundT + 4 || (sunk && bestT <= groundT + 12))) {
      const p = best.tileW != null ? D.Entities.buildingCenter(best) : best;
      return { targetId: best.id, x: p.x, y: p.y, dist: Math.hypot(p.x - u.x, p.y - u.y), entity: best, part: exact ? exact.part : null, at: exact ? exact.at : null };
    }
    const w = D.Pilot.weaponOf(u);
    const range = w ? w.range : 4;
    let x = F().toMapX(o.x + d.x * groundT);
    let y = F().toMapY(o.z + d.z * groundT);
    let dist = Math.hypot(x - u.x, y - u.y);
    const dir = F().dir(F().facingFromDir(d.x, d.z));
    const far = groundT >= 200 ? { x: u.x + dir.x * 12, y: u.y + dir.z * 12 } : { x, y };
    if (groundT >= 200 || dist > range * 1.5) {
      x = u.x + dir.x * range;
      y = u.y + dir.z * range;
      dist = range;
    }
    return { targetId: null, x, y, dist, entity: null, far };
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

  /** What lies under a track at a world point. */
  function underfoot(x, z) {
    const tile = groundKind({ x: F().toMapX(x), y: F().toMapY(z) });
    return tile === 'rock' ? (D.FPYard && !cmd ? D.FPYard.under(terrain.surfaceAt(x, z), x, z) : terrain.surfaceAt(x, z)) : tile;
  }

  /** What a track throws up there: the ground underfoot, with spice told apart from plain sand. */
  function looseAt(x, z) {
    const under = underfoot(x, z);
    return under === 'sand' && terrain.spiceAt && terrain.spiceAt(x, z) > 0.4 ? 'spice' : under;
  }

  /** A heavier spray of sand, a few crumbs of earth or a scatter of pebbles off the back of a track. */
  function kickUp(at, under, bx, bz, ox, oz, pace, k, hullV, isMe) {
    const y = terrain.heightAt(at.x, at.z);
    const throwV = Math.min(6, 2 + pace * 0.4) * (0.7 + Math.random() * 0.6), out = 0.4 + Math.random() * 1.2;
    const vx = bx * throwV + ox * out, vz = bz * throwV + oz * out;
    const heard = isMe ? null : { x: at.x, y, z: at.z };
    if (under === 'sand' || under === 'spice') {
      fx.sandKick(at.x, y, at.z, vx, vz, k, under);
      D.FPAudio.sand(k, heard);
    } else if (under === 'soil') {
      fx.dirt(at.x, y, at.z, vx, vz, k);
      D.FPAudio.sand(k * 0.5, heard);
    } else if (under === 'pebbles') {
      // Some stones flick up against the end of the hull just ahead of where they left.
      const hull = { x: at.x - bx * 0.4, y, z: at.z - bz * 0.4, vx: hullV.x, vz: hullV.z };
      fx.pebbles(at.x, y, at.z, vx, vz, k, hull, (b) => D.FPAudio.clink(isMe ? null : b));
      D.FPAudio.gravel(k, heard);
    }
  }

  function unitView(u) {
    let v = units.get(u.id);
    const driven = !!u.pilot;
    if (v && v.driven === driven) return v;
    if (v) dropView(v);
    const obj = cmd ? D.CmdUnits.unit(u.type, u.owner) : D.FPModels.unit(u.type, u.owner, driven);
    obj.rotation.order = 'YXZ';
    const parts = D.FPModels.parts(obj);
    if (parts.gun) parts.gun.rotation.order = 'YXZ';
    let info = obj.userData;
    if (cmd) {
      // Distances measured on the enlarged models.
      const k = D.CmdUnits.scale({ obj, info });
      info = Object.assign({}, info, { radius: info.radius * k, height: info.height * k, len: info.len * k, half: (info.half || 0) * k, tread: (info.tread || 0) * k, treadW: (info.treadW || 0) * k, exhaust: info.exhaust && info.exhaust.map((c) => c * k), staff: info.staff });
    }
    const ring = new THREE.Mesh(els.ringGeo, els.ringMat);
    ring.scale.setScalar(info.radius + 0.8);
    ring.position.y = 0.25;
    ring.visible = false;
    obj.add(ring);
    v = { u, obj, parts, info, ring, driven, hull: u.facing || 0, aim: u.facing || 0, roll: 0, tilt: 0, walk: 0, kick: 0, shadow: true, dust: 0, gunZ: parts.gun ? parts.gun.position.z : 0 };
    if (!cmd) scene.add(obj);
    if (!cmd && parts.mounts) {
      v.marks = D.FPWW1.numberSpots(obj);
      if (D.FPLightKit && !st.flight) D.FPLightKit.fit(THREE, obj);
      if (D.FPTankKit && !st.flight && !driven) D.FPTankKit.fit(THREE, obj, u.id, true);
      D.FPWW1.vary(obj, u.id);
    }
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
    if (cmd) top = b.type === 'concrete' ? top - 0.2 : Math.min(top, D.CmdTerrain.SHELF + 0.4) - 0.2;
    obj.position.set(x, b.type === 'concrete' ? top - 0.1 : top - 0.3, z);
    terrain.clearStones(x, z, hx, hz);
    const parts = D.FPModels.parts(obj);
    v = { obj, parts, info: obj.userData, aim: 0, shadow: true, id: b.id };
    scene.add(obj);
    buildings.set(b.id, v);
    return v;
  }

  function setShadow(v, on) {
    if (v.shadow === on || (cmd && v.u)) return;
    v.shadow = on;
    v.obj.traverse((o) => {
      if (o.isMesh && o !== v.ring && o !== v.parts.contact && o.name !== 'soldierShade') o.castShadow = on;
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

  const rideOf = (u, v) => v.ride || (v.ride = D.FPRide.create({ type: u.type, len: v.info.len, top: (D.config.units[u.type].speed || 1) * F().TILE }));

  /** Carry the player's hull on its suspension. `pv` is where the last tick began. */
  function rideHull(u, v, x, y, z, dt, pv) {
    const T = F().TILE, tick = D.config.DT_SEC;
    const o = v.rideIn || (v.rideIn = {});
    o.x = x; o.z = z; o.heading = v.hull; o.look = st.look;
    o.speed = u.pilot.speed * T;
    o.accel = pv && pv.s != null ? ((u.pilot.speed - pv.s) * T) / tick : 0;
    o.yaw = pv ? F().angleDiff(pv.f, u.facing) / tick : 0;
    o.heightAt = terrain.heightAt;
    o.ground = v.rolled ? v.rolled.under[0] : groundKind(u);
    const r = D.FPRide.step(rideOf(u, v), dt, o);
    v.tilt = r.ground.pitch;
    v.roll = r.ground.roll;
    v.obj.position.y = y + r.hull.y;
    v.obj.rotation.x = v.tilt + r.hull.pitch;
    v.obj.rotation.z += r.hull.roll;
    if (D.FPCraterRide) D.FPCraterRide.hull(v, dt, x, z);
    if (D.FPJolt) D.FPJolt.frame(game, v, u, dt, st.look);
  }

  function drivable(x, z) {
    return D.Map.isWalkable(game.map, Math.floor(F().toMapX(x)), Math.floor(F().toMapY(z)));
  }

  /** What a vehicle's gun should point at, as drawn; null when it has no target in range. */
  function aimOf(u, v, dt) {
    const w = D.config.units[u.type].weapon;
    if (!w) return null;
    v.aimIn -= dt;
    if (v.aimIn <= 0) {
      v.aimIn = 0.2 + Math.random() * 0.1;
      v.aimAt = null;
      if (u.order && u.order.type === 'attack-ground') {
        if (u.order.x != null) v.aimAt = { x: u.order.x, y: u.order.y };
      } else {
        const e = D.Combat.resolveTarget(game, u);
        if (e) v.aimAt = e;
      }
    }
    const e = v.aimAt;
    if (!e || (e.hp != null && e.hp <= 0)) return null;
    const c = e.tileW != null ? D.Entities.buildingCenter(e) : e;
    if (!D.Combat.inWeaponRange(w, Math.hypot(c.x - u.x, c.y - u.y))) return null;
    const ev = e.id != null ? sourceView(e.id) : null;
    const tx = ev && ev.obj.visible ? ev.obj.position.x : F().toWorldX(c.x);
    const tz = ev && ev.obj.visible ? ev.obj.position.z : F().toWorldZ(c.y);
    return F().facingFromDir(tx - v.drive.x, tz - v.drive.z);
  }

  /** Drive a computer-controlled vehicle's hull after its simulated position. */
  function driveHull(u, v, def, x, z, dt, me, mp) {
    if (D.FPRollout && me && !cmd && (!v.drive || v.drive.transit)) { const out = D.FPRollout.drive(u, v, def, x, z, dt); if (out) return out; }
    if (!v.drive) {
      v.drive = D.FPDrive.create(x, z, v.hull);
      v.driveOpts = { type: u.type, top: (def.speed || 1) * F().TILE, free: drivable, avoid: null, face: null };
      v.aimIn = 0;
      v.aimAt = null;
    }
    const s = v.drive;
    v.driveOpts.top = D.Orders.speedOf(game, u) * F().TILE;
    const firm = !!(me && !cmd && st.firm && D.Crash.bind(game, me, u, s, v.driveOpts, st.firm));
    if (D.Combat.isImmobile(u) && s.transit !== 'air') {
      v.sx = F().toWorldX(u.x);
      v.sz = F().toWorldZ(u.y);
      if (D.FPDrive.halt(s, dt, x, z)) {
        const aim = aimOf(u, v, dt);
        if (v.parts.turret) v.aim = me && !cmd && D.FPRide.track ? D.FPRide.track(game, v, aim, dt, sourceView) : F().turnToward(v.aim, aim != null ? aim : v.hull, 4 * dt);
        return s;
      }
    }
    const leader = u.order && u.order.escort ? D.Pilot.escortLeader(game, u) : null;
    const o = D.FPDrive.route(v.driveOpts, u, leader && D.Pilot.slotOf(game, u, leader));
    const aim = aimOf(u, v, dt);
    const stuck = D.Combat.isImmobile(u);
    // Vehicles without a free turret turn their hull to aim or to fall in behind a leader.
    o.face = null;
    if (stuck) o.travel = false;
    else if (!v.parts.turret || v.parts.fixed) o.face = aim != null ? aim : u.order && u.order.type === 'follow' ? u.facing : null;
    if (stuck) o.cramped = false;
    o.avoid = me && !stuck ? { x: F().toWorldX(mp.x), z: F().toWorldZ(mp.y), r: (D.Pilot.bodyRadius(me) + D.Pilot.bodyRadius(u)) * F().TILE } : null;
    o.wrecks = game.wrecks && me && !cmd ? game.wrecks.forHull(u, s) : null;
    o.crowd = firm ? st.firm : me && !cmd && !stuck ? st.crowd : null;
    // The command view runs at the game's speed; the hulls keep pace with it.
    const pace = cmd ? cmd.pace() : 1;
    if (cmd && cmd.air && D.AirTraffic) D.AirTraffic.step(u, s, x, z, dt * pace, o);
    else if (me && !cmd && !st.flight && D.FPSteady) D.FPSteady.step(game, v, s, x, z, dt, o, aim, sourceView);
    else D.FPDrive.step(s, x, z, dt * pace, o);
    v.sx = F().toWorldX(u.x);
    v.sz = F().toWorldZ(u.y);
    v.hull = s.heading;
    v.aim = v.parts.turret ? (me && !cmd && D.FPRide.track ? D.FPRide.track(game, v, aim, dt, sourceView) : F().turnToward(v.aim, aim != null ? aim : v.hull, 4 * dt * pace)) : v.hull;
    return s;
  }

  /** Flag parked hulls that overlap a neighbor, so they shuffle apart. */
  function findCramped(dt, me, mp) {
    if (D.FPIdle) D.FPIdle.hulls = null;
    if (cmd && cmd.air && D.AirTraffic) D.AirTraffic.frame(game, units, remains);
    // On the ground, hulls keep out of one another.
    if (!cmd && !st.flight) {
      const list = [];
      for (const v of units.values()) if (v.drive && v.drive.transit !== true) list.push(v.drive);
      if (D.Crash && me && me.pilot) {
        st.firm = st.firm || D.Crash.crowd();
        D.Crash.frame(game, me, st.firm, F().toWorldX(mp.x), F().toWorldZ(mp.y), mp.f, list.slice());
        for (const e of D.Crash.take() || []) {
          const p = worldPoint(e.x, e.y, 1.2), k = Math.min(1, e.v / 12);
          if (D.FPJolt) D.FPJolt.crashed(D.FPJolt.of(unitView(me)), e, me);
          fx.sparks(p.x, p.y, p.z, Math.round(8 + 22 * k), 5 + 6 * k);
          fx.dust(p.x, p.y - 1.2, p.z, 0.4 + 0.6 * k);
          const far = Math.hypot(p.x - camera.position.x, p.z - camera.position.z);
          if (e.a !== me && e.b !== me && far < 80) D.FPAudio.bump((0.2 + 0.5 * k) * (1 - far / 80));
        }
      }
      (st.crowd || (st.crowd = D.FPDrive.crowd())).update(list);
      if (D.FPIdle) D.FPIdle.hulls = D.Crash && me && me.pilot ? st.firm : st.crowd;
    }
    st.crampedIn = (st.crampedIn || 0) - dt;
    if (st.crampedIn > 0) return;
    st.crampedIn = 0.3;
    const parked = [];
    for (const v of units.values()) {
      if (!v.drive) continue;
      v.driveOpts.cramped = false;
      if (!v.drive.mode) parked.push(v);
    }
    for (let i = 0; i < parked.length; i++) {
      const a = parked[i];
      for (let j = i + 1; j < parked.length; j++) {
        const b = parked[j];
        const r = (a.info.len + b.info.len) * (over() ? 0.25 : 0.36);
        if (Math.abs(a.drive.x - b.drive.x) < r && Math.hypot(a.drive.x - b.drive.x, a.drive.z - b.drive.z) < r) a.driveOpts.cramped = b.driveOpts.cramped = true;
      }
    }
  }

  function clearRemains() {
    if (D.FPCraterMen) D.FPCraterMen.undo();
    if (D.FPAftermath) D.FPAftermath.leave(game, remains);
    if (D.FPCraterRide && D.FPCraterRide.on) D.FPCraterRide.frame(false);
    for (const r of remains) scene.remove(r.v.obj);
    remains.length = 0;
    if (D.FPWrecks) D.FPWrecks.clear();
    if (D.FPRuins) D.FPRuins.clear();
    if (D.FPSite) D.FPSite.clear();
    if (D.Crash) D.Crash.clear();
    if (D.FPRollout) D.FPRollout.clear();
    if (D.FPWorm.clear) D.FPWorm.clear();
  }

  /** Leave behind what is left of a destroyed unit. */
  function leaveRemains(v) {
    const u = v.u;
    if (!v.obj.visible || v.driven || !u) return false;
    if (!cmd && D.FPWorm.busy && D.FPWorm.swallow(game, v, camera)) return true;
    const f = (game.fx || []).find((e) => e.kill && e.x === u.x && e.y === u.y);
    if (!f) return false;
    const man = !!v.info.infantry;
    const pos = v.obj.position;
    if (!cmd && Math.hypot(pos.x - camera.position.x, pos.z - camera.position.z) > (man ? 90 : 300)) return false;
    if (!man && !v.parts.mounts) return false;
    const same = remains.filter((r) => r.man === man && !r.out);
    const keep = cmd ? (man ? 14 : 16) : man ? 8 : 7;
    if (same.length >= keep) {
      if (remains.length > (cmd ? 40 : 20)) return false;
      retire(same[0], 1.5);
    }
    v.ring.visible = false;
    const r = { v, man, age: 0, left: man ? 25 : 50, y: pos.y, fall: 0, emit: 0, sink: 0, out: 0 };
    if (man) {
      if (cmd) D.CmdUnits.wreck(v);
      r.waiting = v.parts.soldiers.filter((s) => s.holder.visible);
      const t = groundTilt(pos.x, pos.z, v.hull, 2.5);
      v.obj.rotation.x = t.pitch;
      v.obj.rotation.z = t.roll;
      pos.y = r.y += 0.05;
    } else {
      if (cmd) D.CmdUnits.wreck(v);
      else { if (D.FPScorch) D.FPScorch.note(v.obj); D.FPWW1.wreck(v.obj); }
      v.obj.rotation.z += (Math.random() - 0.5) * 0.12;
      v.obj.rotation.x -= Math.random() * 0.05;
      r.y -= v.info.height * 0.12;
      pos.y = r.y;
      if (D.FPCraterRide) D.FPCraterRide.wreck(r);
      // Flames come out over the engine and along the deck.
      v.obj.updateMatrixWorld(true);
      const sc = v.obj.scale.x;
      r.spots = [[0, v.info.height * 0.72, v.info.len * 0.15], [v.info.half * 0.4, v.info.height * 0.6, -v.info.len * 0.15]].map((s) => new THREE.Vector3(...s).divideScalar(sc).applyMatrix4(v.obj.matrixWorld));
      r.bang = 1.5 + Math.random() * 4;
      if (!cmd && D.FPHulk) try { D.FPHulk.make(THREE, v.obj, r.craterRide && D.FPCraterRide && D.FPCraterRide.on ? D.FPCraterRide.ground : (x, z) => terrain.heightAt(x, z), u.id); } catch (e) { console.warn('wreck damage skipped', e); }
      if (!cmd && !st.flight && D.FPBurnGround) D.FPBurnGround.wreck(r);
    }
    remains.push(r);
    return true;
  }

  /** Start sinking remains out of sight over `secs` seconds. */
  function retire(r, secs) {
    if (!r.out || secs < r.out) r.out = secs;
  }

  function updateRemains(dt) {
    let near = null, nd = 60;
    for (let i = remains.length - 1; i >= 0; i--) {
      const r = remains[i];
      const v = r.v, pos = v.obj.position;
      r.age += dt;
      if ((r.left -= dt) < 2) retire(r, 2);
      if (r.out) r.sink += dt / r.out;
      if (r.sink >= 1) {
        scene.remove(v.obj);
        remains.splice(i, 1);
        continue;
      }
      const dist = cmd ? (cmd.inView(pos.x, pos.z, 20) ? 50 : 1000) : Math.hypot(pos.x - camera.position.x, pos.z - camera.position.z);
      pos.y = r.y - r.sink * (r.man ? (cmd ? 3 : 0.6) : v.info.height * 1.2);
      if (!cmd && !r.man && D.FPScorch) D.FPScorch.step(r, dist);
      if (cmd && cmd.air && !r.man) {
        // From the air, wrecks burn and bang by how far off they really are.
        const far = Math.hypot(pos.x - camera.position.x, pos.z - camera.position.z);
        if (far < 650 || dist < 100) D.CmdUnits.draw(v, dt);
        const heat = Math.max(0.25, 1 - r.age / 35);
        r.emit -= dt;
        if (r.emit <= 0 && !r.out && far < 500) {
          r.emit = (far < 160 ? 0.16 + (1 - heat) * 0.2 : 0.4) / (1 + Math.min(0.6, Math.hypot(breeze.x, breeze.z) / 20));
          const s = r.spots[Math.random() < 0.65 ? 0 : 1];
          fx.burn(s.x, s.y, s.z, heat, r);
        }
        if ((r.bang -= dt) <= 0 && r.age < 18 && far < 500) {
          r.bang = 3 + Math.random() * 6;
          fx.cookOff(r.spots[0].x, r.spots[0].y, r.spots[0].z);
          if (far < 100) snd.explode(r.spots[0], 0.3);
        }
        if (far < nd && heat > 0.3) (nd = far), (near = r);
        continue;
      }
      if (r.man && cmd) {
        if (dist < 100) D.CmdUnits.draw(v, dt);
        continue;
      }
      if (cmd && dist < 100) D.CmdUnits.draw(v, dt);
      if (r.man) {
        v.obj.visible = dist < 150 && (!!st.flight || dist > 1.5);
        if (r.waiting.length && r.age >= (r.next || 0)) {
          r.fall = Math.max(r.fall, r.age + D.FPSoldiers.die(r.waiting.shift()));
          r.next = r.age + 0.2 + Math.random() * 0.4;
        }
        if (r.age < r.fall) for (const s of v.parts.soldiers) if (!r.waiting.includes(s)) s.mixer.update(dt);
        continue;
      }
      v.obj.visible = dist < (st.flight ? 600 : VIEW_DIST);
      v.parts.contact.visible = dist < 160 && !r.out;
      if (!v.obj.visible) continue;
      setShadow(v, dist < SHADOW_DIST);
      // Burns hard at first, then dies down to smouldering.
      const heat = Math.max(0.25, 1 - r.age / 35);
      r.emit -= dt;
      if (r.emit <= 0 && !r.out) {
        r.emit = (dist < 120 ? 0.16 + (1 - heat) * 0.2 : 0.4) / (1 + Math.min(0.6, Math.hypot(breeze.x, breeze.z) / 20));
        const s = r.spots[Math.random() < 0.65 ? 0 : 1];
        fx.burn(s.x, s.y, s.z, heat, r);
      }
      if ((r.bang -= dt) <= 0 && r.age < 18) {
        r.bang = 3 + Math.random() * 6;
        fx.cookOff(r.spots[0].x, r.spots[0].y, r.spots[0].z);
        if (dist < 100) snd.explode(r.spots[0], 0.3);
      }
      if (dist < nd && heat > 0.3) (nd = dist), (near = r);
    }
    if (near) fx.firelight(near.spots[0].x, near.spots[0].y + 2, near.spots[0].z, 1 - near.age / 40);
  }

  /** World x and z of a point in a hull's own frame (x right, -z forward). */
  function onHull(x, z, d, lx, lz) {
    return { x: x - d.z * lx - d.x * lz, z: z + d.x * lx - d.z * lz };
  }

  /** Dust, fumes and track marks from one tank. */
  function tankTrail(v, x, y, z, mps, dirSign, speed01, dist, isMe, dt, ground) {
    const d = F().dir(v.hull);
    const dx = d.x * dirSign, dz = d.z * dirSign;
    const half = v.info.half * 0.75;
    if (cmd && cmd.air && D.AirDust) D.AirDust.feed(v, x, y, z, dx, dz, mps, speed01);
    if (cmd && cmd.air && D.AirExhaust) D.AirExhaust.feed(v, mps, dirSign, speed01);
    if (!cmd && !st.flight && fx.dustTrail) fx.dustTrail(v, x, y, z, dx, dz, mps, speed01, isMe);
    if (speed01 > 0.15 && dist < 160 && ground !== 'paved') {
      v.dust -= dt;
      if (v.dust <= 0) {
        v.dust = (0.09 + Math.random() * 0.08) * (dist > 80 ? 1.8 : 1) * (cmd ? 1.6 : 1);
        const k = (isMe ? 0.6 : 1) * (ground === 'sand' ? 1 : 0.35) * (0.4 + speed01 * 0.6);
        const under = cmd ? null : looseAt(x, z);
        fx.wake(x, y, z, dx, dz, v.info.len, half, mps, k, under === 'paved' ? null : under);
      }
    }
    const m = v.mark;
    if (!m) v.mark = { x, z, d, run: [null, null] };
    else {
      const step = Math.hypot(x - m.x, z - m.z);
      if (step > (cmd ? 3 : 1.2) || (!cmd && step > 0.5 && d.x * m.d.x + d.z * m.d.z < 0.995) || (!cmd && !st.flight && d.x * m.d.x + d.z * m.d.z < 0.985)) {
        if (step < (cmd ? 12 : 6) && groundKind({ x: F().toMapX(x), y: F().toMapY(z) }) === 'sand') fx.tracks(m, { x, z, d }, v.info.tread, v.info.treadW, m.run);
        else fx.endTracks(m.run);
        m.x = x;
        m.z = z;
        m.d = d;
      }
    }
    if (!isMe && dist < 90 && Math.random() < dt * (cmd ? speed01 * 1.5 : 1.5 + speed01 * 6)) {
      const e = v.info.exhaust;
      const at = onHull(x, z, d, e[0], e[2]);
      fx.exhaust(at.x, y + e[1], at.z, dx * mps, dz * mps, speed01);
    }
  }

  /** Turn the tracks by how far the hull has come. Each leaves dust behind its trailing end. */
  function runTracks(v, x, z, dt, isMe, topSpeed) {
    const was = v.rolled || (v.rolled = { x, z, hull: v.hull, run: [0, 0], under: ['sand', 'sand'] });
    const d = F().dir(v.hull);
    const travel = (x - was.x) * d.x + (z - was.z) * d.z, turn = F().angleDiff(was.hull, v.hull);
    was.x = x; was.z = z; was.hull = v.hull;
    if (dt <= 0 || Math.abs(travel) > 8) return;
    D.FPWW1.run(v.obj, travel, turn, dt);
    const { tread, treadW, grip } = v.info;
    const far = Math.hypot(x - camera.position.x, z - camera.position.z);
    if (isMe) {
      const pace = (Math.abs(travel) + Math.abs(turn) * tread) / dt;
      was.pace = (was.pace || 0) + (pace - (was.pace || 0)) * Math.min(1, dt * 8);
    }
    if (!isMe && far > 50) return;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, went = travel - side * turn * tread;
      if (!isMe && Math.abs(went) < 1e-3) continue;
      // Just past where the track lifts off the ground.
      const end = went >= 0 ? grip[1] + 0.7 : grip[0] - 0.7;
      was.run[i] += Math.abs(went);
      const gap = isMe ? 0.45 : far < 25 ? 0.8 : 1.4;
      if (isMe && (was.look || 0) <= 0) {
        const at = onHull(x, z, d, side * tread, 0);
        was.under[i] = underfoot(at.x, at.z);
      }
      if (was.run[i] < gap) continue;
      was.run[i] = Math.random() * gap * 0.5;
      const pace = Math.abs(went) / dt;
      if (pace < 0.7) continue;
      const go = Math.sign(went), k = Math.min(1, pace / Math.max(3, topSpeed));
      const at = onHull(x, z, d, side * tread + (Math.random() - 0.5) * treadW, end + go * Math.random() * 0.3);
      // Whatever flies off was picked up where the track still bears on the ground.
      const bears = onHull(x, z, d, side * tread, go > 0 ? grip[1] : grip[0]);
      const under = looseAt(bears.x, bears.z);
      if (under === 'paved') continue;
      const sandy = under === 'sand' || under === 'spice';
      const bx = -d.x * go, bz = -d.z * go;
      // right = (-d.z, d.x)
      const ox = -d.z * side, oz = d.x * side;
      const loose = sandy ? 1 : under === 'bedrock' ? 0.2 : 0.45;
      fx.tread(at.x, terrain.heightAt(at.x, at.z), at.z, bx, bz, ox, oz, pace, k * loose, treadW, under);
      // Stones fly only where both the track and the ground they land on are gravel.
      if (under === 'pebbles' && underfoot(at.x, at.z) !== 'pebbles') continue;
      if (k > 0.2 && Math.random() < (gap / Math.max(pace, 2)) * (isMe ? 1.3 : 0.8) * (sandy ? 1 : 0.8)) {
        kickUp(at, under, bx, bz, ox, oz, pace, k, { x: (d.x * travel) / dt, z: (d.z * travel) / dt }, isMe);
      }
    }
    if (isMe) {
      was.look = (was.look || 0) <= 0 ? 0.2 : was.look - dt;
      const share = (kind) => (was.under[0] === kind ? 0.5 : 0) + (was.under[1] === kind ? 0.5 : 0);
      D.FPAudio.ground(Math.min(1, was.pace / Math.max(3, topSpeed)), share('sand'), share('pebbles'));
    }
  }

  function syncUnits(dt, alpha, me) {
    const mp = me ? interp(me, alpha) : null;
    if (D.FPRollout && me && !cmd && !st.flight) D.FPRollout.frame(THREE, dt, { game, units, buildings, terrain, fx, eye: camera.position, me, free: drivable });
    findCramped(dt, me, mp);
    pennants.begin(dt, Math.min(1, Math.hypot(breeze.x, breeze.z) / 12));
    const live = new Set();
    wrecks.length = 0;
    const cx = camera.position.x;
    const cz = camera.position.z;
    const squadIds = new Set(st.squad);
    if (D.FPCraterMen) D.FPCraterMen.undo();
    if (D.FPCraterRide) D.FPCraterRide.frame(!!me && !cmd && !st.flight, game, dt, terrain, camera.position, remains);
    if (!cmd && !st.flight && D.FPWounds) D.FPWounds.watch(game, dt);
    if (!cmd && !st.flight && D.FPFarFolk) D.FPFarFolk.frame(THREE, camera, units, st.zoom, dt);
    for (const u of game.units) {
      live.add(u.id);
      const held = cmd && cmd.air && D.AirRollout && D.AirRollout.keeps(u, F().toWorldX(u.x), F().toWorldZ(u.y)) ? D.AirRollout.drawn(u) : null;
      if (cmd && !held && !cmd.inView(F().toWorldX(u.x), F().toWorldZ(u.y), 40)) {
        const o = units.get(u.id);
        if (o) (o.obj.visible = false), (o.drive = null), o.mark && fx.endTracks(o.mark.run), (o.mark = null), (o.still = false);
        continue;
      }
      const v = unitView(u);
      const p = interp(u, alpha);
      let x = F().toWorldX(p.x);
      let z = F().toWorldZ(p.y);
      let dist = held ? cmd.detail(held.x, held.z, false) : cmd ? (cmd.inView(x, z, 30) ? (cmd.air ? cmd.detail(x, z, v.info.infantry) : v.info.infantry ? 50 : 62) : 1e5) : Math.hypot(x - cx, z - cz);
      const air = !!st.flight;
      const limit = v.info.infantry ? (air ? 200 : 150) : air ? 600 : VIEW_DIST;
      const def = D.config.units[u.type];
      let drive = null;
      const drawn = dist < limit && D.Renderer.shouldDrawUnit(game, u);
      if (drawn && u !== me && !u.pilot && def.kind === 'vehicle') {
        drive = driveHull(u, v, def, x, z, dt, me, mp);
        x = drive.x;
        z = drive.z;
        if (!cmd) dist = Math.hypot(x - cx, z - cz);
      } else {
        v.drive = null;
      }
      // Units can overlap in the simulation; keep them from filling the camera.
      const tooClose = !air && u !== me && dist < v.info.radius * 0.8;
      const vis = drawn && !tooClose;
      v.obj.visible = vis;
      if (!vis) continue;
      setShadow(v, dist < (v.info.infantry ? 50 : SHADOW_DIST));

      const pv = prev.get(u.id);
      const mx = pv ? u.x - pv.x : 0;
      const my = pv ? u.y - pv.y : 0;
      const moved = Math.hypot(mx, my);
      const mps = drive ? Math.abs(drive.speed) : (moved / D.config.DT_SEC) * F().TILE;
      const topSpeed = drive ? v.driveOpts.top : (u === me ? D.Orders.speedOf(game, u) : def.speed || 1) * F().TILE;
      const speed01 = Math.min(1, mps / topSpeed);
      const isMe = u === me;

      if (isMe) {
        v.hull = p.f;
        v.aim = st.look;
      } else if (!drive) {
        const moving = moved > 1e-4;
        const hullTarget = moving ? Math.atan2(my, mx) : v.parts.turret ? v.hull : u.facing;
        const rate = v.info.infantry ? 8 : 3.2;
        v.hull = F().turnToward(v.hull, hullTarget, rate * dt);
        const aiming = !moving || Math.abs(F().angleDiff(Math.atan2(my, mx), u.facing)) > 0.2;
        v.aim = F().turnToward(v.aim, aiming ? u.facing : v.hull, 4 * dt);
      }

      const y = (v.apron || terrain.heightAt)(x, z);
      const step = mps * dt * (drive ? 1 : game.speedMult || 1);
      v.walk += step;
      let bob = 0;
      if (!v.info.infantry && !cmd && !isMe && speed01 > 0.05) bob = Math.sin(v.walk * 1.7) * 0.03 * speed01;
      v.obj.position.set(x, y + bob, z);
      v.obj.rotation.y = F().yaw(v.hull);
      if (drive && me && !cmd && D.FPRide.seatHull) { D.FPRide.seatHull(v, dt, x, z, v.apron || terrain.heightAt, D.Combat.isImmobile(u) ? (u.id % 2 ? 0.06 : -0.06) : 0); if (D.FPCraterRide) D.FPCraterRide.hull(v, dt, x, z); }
      else if (drive && cmd && cmd.air && D.AirRide && D.AirRide.pose(game, v, dt, x, z, terrain.heightAt, units, buildings, dist)) {}
      else if (!v.info.infantry && (dist < 160 || (cmd && cmd.air && dist < 1e5)) && !(cmd && v.still && speed01 < 0.01)) {
        const t = groundTilt(x, z, v.hull, v.info.len);
        const k = Math.min(1, dt * 8);
        v.tilt += (t.pitch - v.tilt) * k;
        v.roll += (t.roll - v.roll) * k;
        if (cmd) v.still = Math.abs(t.pitch - v.tilt) + Math.abs(t.roll - v.roll) < 0.004;
        v.obj.rotation.x = v.tilt;
        // A thrown track lets that side sag.
        v.obj.rotation.z = v.roll + (D.Combat.isImmobile(u) ? (u.id % 2 ? 0.06 : -0.06) : 0);
        if (isMe) rideHull(u, v, x, y, z, dt, pv);
        if (cmd) v.still = !D.Combat.isImmobile(u) && Math.abs(t.pitch - v.tilt) + Math.abs(t.roll - v.roll) < 0.004;
      } else if (cmd && speed01 >= 0.05) v.still = false;
      if (v.parts.mounts) {
        v.kick = Math.max(0, v.kick - dt * 2.5);
        const laidAir = !!(v.airRide && D.AirRide.laid(v));
        const m = laidAir ? null : D.FPWW1.aim(v.parts.mounts, F().angleDiff(F().yaw(v.hull), F().yaw(v.aim)), v.kick, isMe ? Math.max(-0.12, Math.min(0.3, st.pitch)) : null);
        if (m) v.parts.muzzle = m.muzzle;
        if (drive && me && !cmd && D.FPRide.layGuns) D.FPRide.layGuns(v, dt, m);
        else if (isMe && v.jolt) D.FPJolt.barrel(v, m);
        if (!laidAir) v.onTarget = !v.parts.fixed || !!m;
        v.parts.contact.visible = dist < 160;
      } else if (v.parts.turret) v.parts.turret.rotation.y = F().yaw(v.aim) - F().yaw(v.hull);
      if (v.parts.gun && !v.parts.mounts) {
        v.kick = Math.max(0, v.kick - dt * 3);
        v.parts.gun.position.z = v.gunZ + v.kick * 0.5;
        v.parts.gun.rotation.x = isMe ? Math.max(-0.15, Math.min(0.3, st.pitch)) : 0.03;
      }
      const dirSign = (isMe && u.pilot.speed < 0) || (drive && drive.speed < 0) ? -1 : 1;
      if (v.parts.soldiers.length) {
        const ss = v.parts.soldiers;
        const whole = !cmd && !st.flight && !!D.FPFarFolk && D.FPFarFolk.whole(ss, dist);
        for (let i = 1; i < ss.length; i++) ss[i].holder.visible = whole || dist < 60;
        if (D.FPIdle && D.FPIdle.steady) D.FPIdle.steady(ss, v.obj, dt);
        D.FPSoldiers.plant(ss, v.obj, terrain, dist);
      }
      if (v.parts.soldiers.length && (dist < 110 || v.parts.soldiers[0].farLife)) {
        v.animAcc = (v.animAcc || 0) + dt;
        // Distant soldiers animate at a lower rate.
        if (v.parts.soldiers[0].farLife ? D.FPFarFolk.due(v, dist) : dist < 40 || v.animAcc > 0.08 || (v.parts.soldiers[0].squadIdle && v.parts.soldiers[0].squadIdle.aside)) {
          const mps = (moved / D.config.DT_SEC) * F().TILE * (game.speedMult || 1);
          const aiming = !!(u.order && (u.order.type === 'attack' || u.order.type === 'attack-ground')) || v.kick > 0;
          if (D.FPIdle) D.FPIdle.update(v.parts.soldiers, v.animAcc, mps, aiming, u, game, v.obj, terrain, dist);
          else for (const s of v.parts.soldiers) D.FPSoldiers.update(s, v.animAcc, mps, aiming);
          v.kick = Math.max(0, v.kick - v.animAcc);
          v.animAcc = 0;
        }
      }
      if (!cmd && D.FPWorm.busy) D.FPWorm.carry(v, dt);
      v.ring.visible = squadIds.has(u.id) && (st.squad.length <= 12 || dist < 25);
      if (cmd && v.info.infantry) {
        const aiming = !!(u.order && (u.order.type === 'attack' || u.order.type === 'attack-ground')) || v.kick > 0;
        D.CmdUnits.animate(v, dt, mps * cmd.pace(), aiming);
        v.kick = Math.max(0, v.kick - dt);
      }

      if (v.parts.mounts) {
        if (dist < 160) {
          const ground = mps > 0.2 ? groundKind({ x: F().toMapX(x), y: F().toMapY(z) }) : 'sand';
          if (v.indoors) D.FPRollout.roll(v, x, z, dt);
          else tankTrail(v, x, y, z, mps, dirSign, speed01, dist, isMe, dt, ground);
          if (!cmd && dist < 80 && !v.indoors) runTracks(v, x, z, dt, isMe, topSpeed);
          if (!cmd && !st.flight && fx.engine) fx.engine(v, mps, dirSign, speed01, isMe, dt, inChase(), st.zoom);
          // Cloth streams with the air going past it.
          const d = F().dir(v.hull);
          const wx = breeze.x - d.x * dirSign * mps * 0.6, wz = breeze.z - d.z * dirSign * mps * 0.6;
          const to = F().facingFromDir(wx, wz);
          v.flag = v.flag != null ? F().turnToward(v.flag, to, 5 * dt) : to;
          if (!isMe && !cmd) pennants.add(v.obj, v.flag, (u.id * 1.7) % 6.28);
          if (!cmd && v.marks && dist < 60 && !(isMe && inCabin())) {
            v.obj.updateMatrixWorld(true);
            for (const s of v.marks) numbers.add(s.host ? v.parts.turret.matrixWorld : v.obj.matrixWorld, s, u.id, camera.position);
          }
        } else {
          if (v.mark) fx.endTracks(v.mark.run);
          v.mark = v.rolled = null;
          if (cmd && cmd.air && v.flag == null) v.flag = F().facingFromDir(breeze.x, breeze.z);
        }
        const hurt = 1 - u.hp / u.hpMax;
        if (u.critHits && !cmd && !air && D.FPWounds) D.FPWounds.sync(game, u, v, dt, dist, isMe, fx);
        if (u.critHits && dist < 260) {
          v.billow = (v.billow || 0) - dt;
          if (v.billow <= 0) {
            v.billow = cmd ? 0.3 : dist < 120 ? 0.13 : 0.35;
            const at = onHull(x, z, F().dir(v.hull), 0, v.info.len * 0.1);
            fx.billow(at.x, y + v.info.height * 0.75, at.z);
          }
        } else if (!cmd && !air && D.FPWounds && D.FPWounds.sync(game, u, v, dt, dist, isMe, fx)) {
          // Its smoke is drawn there.
        } else if (hurt > 0.6 && dist < 180 && Math.random() < dt * (cmd ? 2.5 : 7)) {
          const at = onHull(x, z, F().dir(v.hull), 0, v.info.len * (isMe ? 0.4 : 0.2));
          fx.burn(at.x, y + v.info.height * 0.8, at.z, isMe ? 0.2 : 0.2 + (hurt - 0.6) * 0.7, cmd && cmd.air && D.AirHurt ? D.AirHurt.tag() : undefined);
        }
      } else if (dist < 45 && moved > 1e-4 && Math.random() < dt * 8 && groundKind(u) === 'sand') {
        fx.footstep(x + (Math.random() - 0.5) * 1.5, y, z + (Math.random() - 0.5) * 1.5);
      }
      if (cmd) D.CmdUnits.draw(v, dt);
    }
    if (!cmd) pennants.end();
    if (!cmd && !st.flight && fx.spiceDust) fx.spiceDust(game, units, dt, me);
    if (!cmd && D.FPGather) D.FPGather.sync(THREE, game, units, dt, camera.position, !st.flight);
    if (D.FPLightKit) D.FPLightKit.sync(THREE, units, !cmd && !st.flight);
    if (D.FPTankKit) D.FPTankKit.sync(THREE, units, !cmd && !st.flight);
    if (D.FPUnload) D.FPUnload.sync(THREE, game, units, buildings, dt, camera.position, !cmd && !st.flight);
    for (const [id, v] of units) {
      if (!live.has(id)) {
        if (v.drive && v.drive.transit === true) D.FPRollout.gone(v);
        if (v.drive) wrecks.push(v);
        if (cmd && cmd.gone) cmd.gone(v);
        if (st.time - st.enteredAt < 0.1 || !leaveRemains(v)) dropView(v);
        units.delete(id);
      }
    }
    if (D.FPAftermath && me && !cmd && !st.flight) D.FPAftermath.frame(game, me, dt);
    if (D.FPCraterMen) D.FPCraterMen.seek(THREE, units, remains, camera, st.zoom, terrain);
    if (D.FPCraterRide) D.FPCraterRide.end(remains, dt);
    updateRemains(dt);
    if (D.FPCraterMen) D.FPCraterMen.pose(dt);
    if (D.FPWrecks) D.FPWrecks.sync(game, !cmd && st.active && !st.flight ? me : null, remains);
  }

  /** What a shot aimed at this spot in the simulation strikes. */
  function struck(mx, my) {
    if (D.FPIdle && D.FPIdle.hulls && D.FPIdle.shotAt(F().toWorldX(mx), F().toWorldZ(my), true)) return 'soft';
    if (cmd && cmd.air && D.AirBerth && D.AirBerth.squadAt(mx, my)) return 'soft';
    for (const v of units.values()) {
      if (Math.abs(v.u.x - mx) < 0.25 && Math.abs(v.u.y - my) < 0.25) return v.info.infantry ? 'soft' : 'armor';
    }
    for (const v of wrecks) if (Math.abs(v.u.x - mx) < 0.25 && Math.abs(v.u.y - my) < 0.25) return 'armor';
    for (const b of game.buildings) {
      if (b.type !== 'concrete' && mx > b.tileX && my > b.tileY && mx < b.tileX + b.tileW && my < b.tileY + b.tileH) return 'armor';
    }
    return 'ground';
  }

  /** The view of the standing building whose middle is at a map point. */
  function wallAt(mx, my) {
    if (!D.FPScars) return null;
    for (const b of game.buildings) {
      if (b.type === 'concrete' || Math.abs(b.tileX + b.tileW / 2 - mx) > 0.05 || Math.abs(b.tileY + b.tileH / 2 - my) > 0.05) continue;
      const v = buildings.get(b.id);
      return v && v.worn && v.obj.visible ? v : null;
    }
    return null;
  }

  function syncBuildings(dt) {
    const live = new Set();
    if (!cmd && !st.flight && D.FPBuildSite) D.FPBuildSite.begin(game, st, camera);
    for (const b of game.buildings) {
      live.add(b.id);
      const v = buildingView(b);
      const dist = cmd ? ((cmd.inViewBuilt || cmd.inView)(v.obj.position.x, v.obj.position.z, 50) ? 60 : 1e5) : Math.hypot(v.obj.position.x - camera.position.x, v.obj.position.z - camera.position.z);
      v.obj.visible = dist < (st.flight ? 800 : VIEW_DIST + 100) && D.Renderer.shouldDrawBuilding(game, b);
      if (!v.obj.visible) continue;
      setShadow(v, dist < SHADOW_DIST + 20);
      v.obj.scale.y = !cmd && !st.flight && D.FPSite && (v.site || b.buildProgress < 1) && D.FPSite.sync(THREE, b, v, dt, dist, fx) ? 1 : Math.max(0.08, b.buildProgress);
      if (!cmd && !st.flight && D.FPMachinery && v.parts.movers.length && D.FPMachinery.sync(game, b, v, dt, st.time, units)) { /* worked there */ }
      else if (b.buildProgress >= 1 && v.parts.movers.length && (!game.power[b.owner] || game.power[b.owner].ratio >= 0.5)) D.FPModels.animate(v.parts, st.time + b.id * 1.7);
      const close = b.buildProgress >= 1 && numbered(b) && (cmd ? D.CmdUnits.near(v.obj) : dist < D.FPNumbers.FAR + 25);
      if (close) v.marks = v.marks || D.FPModels.numbers(b.type, b.owner, b.tileW, b.tileH);
      if (D.FPScars && D.FPScars.sync(game, b, v, dt) && !cmd && dist < 220) D.FPScars.smoke(v, fx, dt);
      if (cmd) cmd.building(b, v, dt);
      if (v.parts.turret && D.FPTurrets) D.FPTurrets.sync(game, b, v, dt, terrain.heightAt, over(), game.replay || game.multiplayer ? 1 : Math.max(0.25, Math.min(3, Number(game.speedMult) || 1)));
      else if (v.parts.turret && b._aimFacing != null) {
        v.aim = F().turnToward(v.aim, b._aimFacing, 2.5 * dt);
        v.parts.turret.rotation.y = F().yaw(v.aim);
      }
      if (close && D.FPScars) D.FPScars.number(v, v.marks, b.id);
      if (!cmd && !st.flight && D.FPSpall) D.FPSpall.sync(THREE, b, v, dist);
      if (!cmd && !st.flight && D.FPDress) D.FPDress.sync(THREE, b, v, dist, game);
    }
    if (!cmd) numbers.end();
    if (!cmd && !st.flight && fx.stacks) fx.stacks(game, buildings, dt);
    if (!cmd && D.FPFooting) D.FPFooting.sync(THREE, game, terrain, buildings);
    if (!cmd && !st.flight && D.FPYard) D.FPYard.sync(THREE, game, terrain, buildings, dt, camera.position);
    for (const [id, v] of buildings) {
      if (!live.has(id)) {
        if (D.FPRollout) D.FPRollout.shut(id);
        if (!cmd && !st.flight && D.FPRuins && st.time - st.enteredAt >= 0.1 && D.FPRuins.fall(THREE, game, v, terrain, fx, camera.position, true)) {
          buildings.delete(id);
          continue;
        }
        if (cmd && cmd.fall && cmd.fall(v)) { buildings.delete(id); continue; }
        if (v.rubble) v.rubble.dispose();
        if (v.site) D.FPSite.drop(v);
        scene.remove(v.obj);
        buildings.delete(id);
      }
    }
    if (!cmd && D.FPRuins) D.FPRuins.update(dt);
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
      v.group.visible = dist < VIEW_DIST * 1.6;
      if (!v.group.visible) continue;
      D.FPWorm.update(THREE, v, w, dt, terrain, fx);
      if (dist < 80) st.shake = Math.max(st.shake, (1 - dist / 80) * (w.phase === 'surface' ? 0.5 : 0.25));
    }
    for (const [id, v] of worms) {
      if (!live.has(id)) {
        if (D.FPWorm.linger && D.FPWorm.linger(THREE, v, dt, terrain, fx)) continue;
        scene.remove(v.obj);
        D.FPWorm.dispose(v);
        worms.delete(id);
      }
    }
    if (D.FPWorm.busy) D.FPWorm.tend(dt);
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
    if (v && v.parts.fixed && !v.onTarget && v.obj.visible) {
      // Caught before the hull came round: fire leaves from a side port.
      const d = F().dir(v.aim);
      const r = v.info.radius * 0.7;
      return v.obj.position.clone().add(new THREE.Vector3(d.x * r, v.info.height * 0.55, d.z * r));
    }
    if (v && v.parts.muzzle && v.obj.visible) {
      v.obj.updateMatrixWorld(true);
      return v.parts.muzzle.getWorldPosition(new THREE.Vector3());
    }
    return worldPoint(mx, my, 1.8);
  }

  /** A world point for a spot in the simulation, moved onto the hull drawn for the unit there. */
  function hullPoint(mx, my, lift) {
    const x = F().toWorldX(mx);
    const z = F().toWorldZ(my);
    let best = null;
    let bd = 3;
    // A soldier who has stepped round a hull is struck where he is drawn.
    const man = (D.FPIdle && D.FPIdle.hulls && D.FPIdle.shotAt(x, z)) || (cmd && cmd.air && D.AirBerth && D.AirBerth.shotAt(mx, my));
    if (man) return new THREE.Vector3(x + man.x, terrain.heightAt(x + man.x, z + man.z) + (lift || 0), z + man.z);
    const near = (v) => {
      if (!v.drive) return;
      const d = Math.hypot(v.sx - x, v.sz - z);
      if (d < bd) {
        bd = d;
        best = v;
      }
    };
    for (const v of wrecks) near(v);
    if (!best) for (const v of units.values()) near(v);
    if (!best) return worldPoint(mx, my, lift);
    const hx = x + best.drive.x - best.sx;
    const hz = z + best.drive.z - best.sz;
    return new THREE.Vector3(hx, terrain.heightAt(hx, hz) + (lift || 0), hz);
  }

  /** Feedback for an aimed hit on tracks or crew. */
  function partHit(kind, p) {
    els.hit.textContent = HIT_LABEL[kind];
    els.hit.className = 'fp-hit show' + (kind === 'critical' || kind === 'wrecked' ? ' crit' : kind === 'stray' ? ' stray' : '');
    st.hitUntil = st.time + 1.8;
    if (kind === 'stray') return;
    const y = p.y + (p.y - terrain.heightAt(p.x, p.z) < 1 ? 1 : 0);
    fx.sparks(p.x, y, p.z, kind === 'track' ? 10 : 30, 12);
    if (kind === 'critical') { if (D.FPTankCookOff) D.FPTankCookOff.critical(); fx.cookOff(p.x, y + 0.5, p.z); }
  }

  function consumeFx() {
    const late = D.FPTurrets && D.FPTurrets.due;
    for (const f of late && late.length ? late.splice(0).concat(game.fx || []) : game.fx || []) {
      if (seenFx.has(f)) continue;
      seenFx.add(f);
      const mx = f.x != null ? f.x : f.x0;
      const my = f.y != null ? f.y : f.y0;
      if (mx == null) continue;
      const wx = F().toWorldX(mx);
      const wz = F().toWorldZ(my);
      const dist = over() ? 60 : Math.hypot(wx - camera.position.x, wz - camera.position.z);
      if (dist > (cmd ? 560 : 380)) continue;
      if (cmd && !cmd.sees(wx, wz, mx, my)) continue;
      if (f.type === 'muzzle') {
        const kind = f.wk || 'bullet';
        if (late && D.FPTurrets.hold(buildings.get(f.src), f)) continue;
        const p = muzzleOf(f.src, f.x, f.y);
        const v = sourceView(f.src);
        const d = F().dir(v ? v.aim : 0);
        if (v) v.kick = 1;
        if (dist < (cmd ? 400 : 250)) fx.muzzle(p, v && v.lay ? D.FPTurrets.bore(v) : { x: d.x, y: 0, z: d.z }, kind, !!(v && v.info.infantry));
        snd.shot(kind, p, f.src === st.unitId, D.FPRhythm && !cmd && !st.flight && v && v.info.infantry && f.src !== st.unitId ? D.FPRhythm.sound(f.src) : 0);
      } else if (f.type === 'tracer') {
        const kind = f.wk || 'bullet';
        const a = muzzleOf(f.src, f.x0, f.y0);
        if (kind === 'shell') continue;
        const hit = struck(f.x1, f.y1);
        if (f.partHit && !cmd) partHit(f.partHit, hullPoint(f.x1, f.y1, 1.2));
        const b = hullPoint(f.x1, f.y1, hit === 'ground' ? 0.2 : over() ? 2.5 : 1.2);
        const wall = hit === 'armor' && wallAt(f.x1, f.y1);
        const mark = wall && ((aimedWall && aimedWall.id === wall.id && aimedWall.h) || D.FPScars.strike(wall, a, false, 0.9));
        if (mark) {
          D.FPScars.hit(wall, mark, kind === 'rocket' ? 'rocket' : 'bullet');
          D.FPScars.world(wall, mark, 0.15, b);
        } else if (hit === 'armor') {
          // Strike the near side of the hull rather than its middle.
          const l = Math.hypot(a.x - b.x, a.z - b.z) || 1;
          b.x += ((a.x - b.x) / l) * (over() ? 2.5 : 1.4);
          b.z += ((a.z - b.z) / l) * (over() ? 2.5 : 1.4);
        }
        fx.tracer(a, b, kind, hit, kind === 'rocket' && hit === 'armor' && !wall && D.FPGunfire && !cmd && !st.flight ? D.FPGunfire.roundStrike(f.x1, f.y1, a, units, st.unitId) : kind === 'bullet' && D.FPSmallArms && !cmd && !st.flight ? D.FPSmallArms.aim(f, a, b, hit, mark, wall, units, wrecks, st.unitId) : null);
        if (kind === 'rocket') snd.explode(b, 0.3, D.FPRhythm && !cmd && !st.flight ? D.FPRhythm.boom() : 0);
      } else if (f.type === 'explode') {
        if (f.impact && f.wk !== 'shell') continue;
        const p = f.kill === 'vehicle' || f.impact ? hullPoint(f.x, f.y, 0.6) : worldPoint(f.x, f.y, 0.6);
        if (f.partHit && !cmd) partHit(f.partHit, p);
        if (f.color === '#c2a05a') {
          if (cmd) continue; // the command worm shows its own bites
          if (D.FPWorm.busy) continue; // the quicksand stirs its own dust
          for (let i = 0; i < 6; i++) fx.dust(p.x, p.y, p.z, 1.5);
          continue;
        }
        if (f.kill && dist < 90) D.FPVoice.say(f.owner === D.Game.me(game) ? 'lost' : 'kill');
        // A fallen soldier makes no blast.
        if (f.kill === 'infantry') continue;
        let s = f.heavy ? 1.4 : 0.9;
        if (f.kill === 'building') s = 3;
        else if (f.kill === 'vehicle') s = 1.8;
        else if (!f.impact) s = Math.min(2.5, (f.r || 0.5) * 2);
        const wall = f.impact && wallAt(f.x, f.y);
        let mark = null;
        if (wall) {
          for (const [id, s] of shellStart) {
            if (s.wall !== wall.id || (game.projectiles || []).some((q) => q.id === id)) continue;
            mark = s.mark;
            shellStart.delete(id);
            break;
          }
          mark = mark || D.FPScars.strike(wall, camera.position, !!f.heavy);
        }
        if (mark) {
          D.FPScars.hit(wall, mark, 'shell', !!f.heavy);
          D.FPScars.world(wall, mark, 0.6, p);
          fx.wallHit(p, { x: mark.n[0], y: mark.n[1], z: mark.n[2] }, !!f.heavy, mark.kind === 0);
        } else if (f.impact) fx.impact(p, 'shell', !!f.heavy, struck(f.x, f.y), D.FPGunfire && !cmd && !st.flight ? D.FPGunfire.shellStrike(f, shellStart, aimedShots, game.projectiles, units, wrecks, st.unitId) : null);
        else if (!(f.kill === 'building' && cmd && cmd.blast && cmd.blast(f))) fx.explode(p, f.kill === 'building' ? 2.6 : f.kill === 'vehicle' ? 1.4 : s);
        snd.explode(p, s);
        if (dist < 40 && !(D.FPJolt && !cmd && !st.flight)) st.shake = Math.max(st.shake, (1 - dist / 40) * 0.6 * s);
      } else if (f.type === 'worm_gulp' && !cmd && !D.FPWorm.busy) {
        const p = hullPoint(f.x, f.y, 0);
        fx.sandBurst(p.x, p.y, p.z, 0.8);
      }
    }
  }

  /** A shell seen from the tank: out of the muzzle with the flash, down with the burst. */
  function flyShell(s, start, alpha) {
    const R = D.FPRounds, tick = D.config.DT_SEC;
    if (game.replay || game.multiplayer) return false;
    if (start.seen !== s || start.sx !== s.x || start.sy !== s.y || start.sl !== s.life) {
      start.seen = s; start.sx = s.x; start.sy = s.y; start.sl = s.life;
      start.left = R.timeLeft(s, 0, tick);
    }
    if (start.left < 0) return false;
    const left = Math.max(0, start.left - alpha * tick);
    const pace = Math.max(0.25, Math.min(3, Number(game.speedMult) || 1));
    const tv = !s.ground && s.targetId != null ? units.get(s.targetId) : null;
    const spot = aimedShots.get(s.id);
    const end = worldPoint(s.tx, s.ty, s.ground ? 0.25 : 1.2);
    if (spot && tv) end.y = tv.obj.localToWorld(spot.clone()).y;
    const wall = start.mark && buildings.get(start.wall);
    if (wall) D.FPScars.world(wall, start.mark, 0.3, end);
    else if (tv && tv.drive) { end.x += tv.drive.x - tv.sx; end.z += tv.drive.z - tv.sz; }
    else if (tv && D.FPIdle && D.FPIdle.hulls) {
      const man = D.FPIdle.shellAt(s, tv.u);
      if (man) { end.x += man.x; end.z += man.z; }
    } else if (tv && cmd && cmd.air && D.AirBerth) {
      const man = D.AirBerth.shiftOf(tv);
      if (man) { end.x += man.x; end.z += man.z; }
    }
    const was = D.FPShotLine && !wall ? D.FPShotLine.shellEnd(game, s, start, tv, spot, end, terrain.heightAt) : null;
    let f = start.flight;
    if (!f) {
      f = start.flight = R.begin(start.m, end, s.heavy, terrain.heightAt);
      start.at = st.time - 1 / 120;
    }
    if (was) D.FPShotLine.shadow(start, was, s.heavy, terrain.heightAt, Math.max(0, st.time - start.at) * pace, left);
    f.end.x = end.x; f.end.y = end.y; f.end.z = end.z;
    R.advance(f, Math.max(0, st.time - start.at) * pace, left);
    start.at = st.time;
    const p = R.pointOn(f, f.k, end);
    if (p.distanceTo(camera.position) < 380) fx.shell(s.id, p, s.heavy, f);
    return true;
  }

  function syncShells(alpha) {
    const live = new Set();
    for (const s of game.projectiles || []) {
      live.add(s.id);
      if (over() && !cmd.sees(F().toWorldX(s.x), F().toWorldZ(s.y), s.x, s.y) && s.owner !== D.Game.me(game)) continue;
      let start = shellStart.get(s.id);
      if (!start) {
        if (s.fromTurret && D.FPTurrets && D.FPTurrets.waits(buildings.get(s.src), s)) continue;
        const m = muzzleOf(s.src, s.x, s.y);
        start = { m, x: s.x, y: s.y, len: Math.max(0.1, Math.hypot(s.tx - s.x, s.ty - s.y)) };
        const wall = !s.ground && s.targetId != null && buildings.get(s.targetId);
        if (wall && wall.worn) {
          start.wall = wall.id;
          start.mark = aimedWalls.get(s.id) || D.FPScars.strike(wall, m, !!s.heavy);
        }
        shellStart.set(s.id, start);
      }
      if (fx.closeRounds && !cmd && !st.flight && flyShell(s, start, alpha)) continue;
      const pv = prevShells.get(s.id) || s;
      const x = pv.x + (s.x - pv.x) * alpha;
      const y = pv.y + (s.y - pv.y) * alpha;
      const k = Math.min(1, Math.hypot(x - start.x, y - start.y) / start.len);
      const end = worldPoint(s.tx, s.ty, over() ? 2 : 1);
      const spot = aimedShots.get(s.id);
      const on = spot && units.get(s.targetId);
      if (on) end.y = on.obj.localToWorld(spot.clone()).y;
      const wall = start.mark && buildings.get(start.wall);
      if (wall) D.FPScars.world(wall, start.mark, 0.3, end);
      const p = worldPoint(x, y, 0);
      const tv = !s.ground && s.targetId != null ? units.get(s.targetId) : null;
      if (tv && tv.drive) {
        p.x += (tv.drive.x - tv.sx) * k;
        p.z += (tv.drive.z - tv.sz) * k;
      } else if (tv && D.FPIdle && D.FPIdle.hulls) {
        const man = D.FPIdle.shellAt(s, tv.u);
        if (man) { p.x += man.x * k; p.z += man.z * k; }
      } else if (tv && cmd && cmd.air && D.AirBerth) {
        const man = D.AirBerth.shiftOf(tv);
        if (man) { p.x += man.x * k; p.z += man.z * k; }
      }
      if (wall) {
        p.x += (end.x - F().toWorldX(s.tx)) * k;
        p.z += (end.z - F().toWorldZ(s.ty)) * k;
      }
      p.x += (start.m.x - F().toWorldX(start.x)) * (1 - k);
      p.z += (start.m.z - F().toWorldZ(start.y)) * (1 - k);
      p.y = start.m.y + (end.y - start.m.y) * k + Math.sin(k * Math.PI) * (s.heavy ? (over() ? 14 : 8) : over() ? 1.5 : 0.6);
      if (over() ? cmd.inView(p.x, p.z, 20) : p.distanceTo(camera.position) < (cmd ? 560 : 380)) fx.shell(s.id, p, s.heavy);
    }
    if (st.flight && st.flak) drawFlak();
    fx.endShells();
    for (const id of shellStart.keys()) if (!live.has(id)) shellStart.delete(id);
    for (const id of aimedShots.keys()) if (!live.has(id)) aimedShots.delete(id);
    for (const id of aimedWalls.keys()) if (!live.has(id)) aimedWalls.delete(id);
  }

  /** The buildings within `r` meters of (x, z), as boxes. */
  function wallsNear(x, z, r) {
    const T = F().TILE, out = [];
    for (const b of game.buildings) {
      const x0 = b.tileX * T, z0 = b.tileY * T, x1 = x0 + b.tileW * T, z1 = z0 + b.tileH * T;
      if (b.type === 'concrete' || x < x0 - r || x > x1 + r || z < z0 - r || z > z1 + r) continue;
      const bv = buildings.get(b.id);
      if (bv) out.push({ x0, z0, x1, z1, top: bv.obj.position.y + (bv.info.height || 8) });
    }
    return out;
  }

  function placeChase(v, dt) {
    const p = v.obj.position;
    st.chaseNow += (st.chaseK - st.chaseNow) * (1 - Math.exp(-dt * 10));
    const c = D.FPControls.chase(p.x, p.y, p.z, v.info.len || 6, v.info.height || 3, st.look, st.pitch, st.chaseNow);
    // Draw in rather than back through a wall.
    const clear = D.FPControls.room(c, wallsNear(c.px, c.pz, c.dist * 1.3));
    // Cutting back to this camera, start where there is room.
    st.chasePull = st.time - st.chaseAt <= dt * 1.5 ? D.FPControls.pull(st.chasePull, clear, dt) : clear;
    st.chaseAt = st.time;
    const k = st.chasePull, sh = st.shake * 0.08;
    const x = c.px + (c.x - c.px) * k, z = c.pz + (c.z - c.pz) * k;
    const y = Math.max(c.py + (c.y - c.py) * k, terrain.heightAt(x, z) + 1.2);
    camera.position.set(x + (Math.random() - 0.5) * sh, y + (Math.random() - 0.5) * sh, z);
    camera.rotation.set(st.pitch + st.recoil * 0.01, F().yaw(st.look), 0);
    camera.updateMatrixWorld();
    if (D.FPCraterRide) D.FPCraterRide.camera(v, camera, 'chase', st.zoom, st.look);
    if (v.jolt) D.FPJolt.camera(v, camera, 'chase', 1, st.look);
    st.rayFrom = c.dist * k * Math.cos(st.pitch);
  }

  function placeCamera(u, dt) {
    const v = units.get(u.id);
    if (v.jolt) D.FPJolt.hold(v, true);
    v.obj.updateMatrixWorld(true);
    stepZoom(dt);
    setFov(D.FPControls.fov(baseFov(), st.zoom));
    st.rayFrom = 0;
    if (inChase()) {
      st.recoil = Math.max(0, st.recoil - dt * 3);
      st.shake = Math.max(0, st.shake - dt * 1.8);
      return placeChase(v, dt);
    }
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
    let look = st.look, pitch = st.pitch;
    const inside = inCabin();
    const peek = inside || st.zoom > 1.05 ? null : v.info.peek;
    if (peek) {
      // These tracks are hidden from the seat, so looking well down draws the view out
      // over the nearer one.
      const rel = F().angleDiff(v.hull, st.look);
      const k = THREE.MathUtils.smoothstep(-st.pitch, 0.6, 1.05);
      if (k === 0) st.peekSide = rel < -0.05 ? -1 : 1;
      if (k > 0) {
        const side = st.peekSide || 1, c = Math.cos(rel);
        const out = 1 - 0.75 * Math.max(0, side * Math.sin(rel)); // gazing away from the hull
        // Turn in toward the hull, the other way round when facing astern.
        const yaw = st.look - side * 0.6 * c;
        const dip = -0.35 - (-st.pitch - 0.6) * 0.6;
        look = st.look + F().angleDiff(st.look, yaw) * k * out;
        pitch = st.pitch + (dip - st.pitch) * k * out;
        const at = v.obj.localToWorld(new THREE.Vector3(side * peek.at[0], peek.at[1], peek.at[2]));
        const back = new THREE.Vector3(0, 0, peek.dist).applyEuler(new THREE.Euler(pitch, F().yaw(look), 0, 'YXZ')).add(at);
        pos.lerp(back, k * out);
        pos.y = Math.max(pos.y, terrain.heightAt(pos.x, pos.z) + 1);
      }
    }
    const ride = rideOf(u, v);
    st.recoil = Math.max(0, st.recoil - dt * 3);
    st.shake = Math.max(0, st.shake - dt * 1.8);
    const sh = (st.shake * 0.12) / st.zoom;
    pos.y += ride.cam.y + (Math.random() - 0.5) * sh;
    pos.x += (Math.random() - 0.5) * sh;
    camera.position.copy(pos);
    camera.rotation.y = F().yaw(look);
    camera.rotation.x = pitch + (st.recoil * 0.025) / st.zoom + v.tilt * 0.25 * Math.cos(F().angleDiff(v.hull, st.look)) + ride.cam.pitch / st.zoom;
    camera.rotation.z = v.roll * 0.2 + ride.cam.roll;
    camera.updateMatrixWorld();
    const cr = D.FPCraterRide && D.FPCraterRide.on ? D.FPCraterRide.camera(v, camera, inside ? 'cabin' : 'seat', st.zoom, look) : null;
    const jolt = v.jolt ? D.FPJolt.camera(v, camera, inside ? 'cabin' : 'seat', st.zoom, look) : { pitch: 0, kick: 0, nod: 0, lean: 0 };
    if (inside) {
      // Daylight through the port lends the steel a little of its color.
      const c = mood.sun, grey = (c[0] + c[1] + c[2]) / 3, wx = D.Weather.forGame(game), dim = 1 - wx.storm * 0.25 - wx.rain * 0.3 + wx.flash * 0.4 - st.hurt * 0.3;
      cabin.update(camera, {
        hull: v.hull - st.steady, look, pitch: camera.rotation.x - (st.recoil * 0.025) / st.zoom - ride.cam.pitch / st.zoom - jolt.pitch - (cr ? cr.pitch : 0), roll: v.roll * 0.8 + ride.cam.roll,
        nod: ride.cab.pitch + jolt.nod + (cr ? cr.nod : 0), lean: ride.cab.roll + jolt.lean + (cr ? cr.lean : 0), kick: st.recoil + st.shake * 0.4 + jolt.kick,
        light: c.map((k) => (0.7 + 0.3 * (k / grey)) * dim), exposure: renderer.toneMappingExposure,
      }, dt);
    }
  }

  /** Odds of finding a weak spot, shown only when they are less than certain. */
  function odds(u, dist) {
    const c = D.Pilot.precision(u, dist);
    return c < 1 ? ' ' + Math.min(99, Math.round(c * 100)) + '%' : '';
  }

  function updateHud(u) {
    const w = D.Pilot.weaponOf(u);
    els.name.textContent = entityName(u);
    const r = Math.max(0, u.hp / u.hpMax);
    els.bar.style.width = (r * 100).toFixed(1) + '%';
    els.bar.style.background = r > 0.6 ? '#3ecf4a' : r > 0.3 ? '#e0c040' : '#e04040';
    els.hp.textContent = 'HP ' + Math.ceil(u.hp) + '/' + u.hpMax;
    const pl = u.pilot;
    els.speed.textContent = Math.round(Math.abs(pl.speed) * F().TILE * 3.6) + ' km/h' + (pl.boosting ? ' · boost' : st.cruise ? ' · cruise' : groundKind(u) === 'sand' ? ' · sand' : '');
    els.boostBar.style.width = ((pl.charge == null ? 1 : pl.charge) * 100).toFixed(0) + '%';
    els.boost.classList.toggle('spent', !!pl.spent);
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
    els.cross.classList.toggle('crew', inRange && a.part === 'crew');
    els.cross.classList.toggle('track', inRange && a.part === 'track');
    els.cross.classList.toggle('far', !!(a && a.entity && !inRange));
    if (a && a.entity) {
      const m = Math.round(a.dist * F().TILE);
      const e = a.entity;
      const state = (D.Combat.isImmobile(e) ? ' · disabled' : '') + (e.critHits ? ' · one hit from destruction' : '');
      els.target.textContent = entityName(e) + ' · ' + m + ' m' + state + (w && !inRange ? ' · out of range' : inRange && PART_LABEL[a.part] ? ' · ' + PART_LABEL[a.part] + odds(u, a.dist) : '');
    } else els.target.textContent = '';
    els.squad.innerHTML = st.squad.length
      ? '<b>' + st.squad.length + '</b> friendly units in command range'
      : 'No friendly units in command range';
  }

  /** Refresh the tactical map: a window of the 3D command view, or the classic map without it. */
  function refreshTactical(u, dt) {
    st.tacDt = (st.tacDt || 0) + dt;
    if (st.time < st.tacAt) return;
    const view = D.Renderer.viewSize();
    game.camera.x = u.x * D.config.TILE_SIZE - view.w / 2;
    game.camera.y = u.y * D.config.TILE_SIZE - view.h / 2;
    game.hoverTile = null;
    st.tac3d = !!D.Command && !!D.Command.inset && D.Command.inset(game, els.map.getContext('2d'), view.w, view.h, Math.min(0.25, st.tacDt));
    if (st.tac3d) {
      D.Command.within(() => drawTactical(u));
      // Twenty looks a second, or fifteen when frames run slow.
      st.tacSlow = (st.tacSlow || 0) * 0.8 + (dt > 1 / 45 ? 0.2 : 0);
      st.tacAt = st.time + (st.tacSlow > 0.4 ? 1 / 15 : 1 / 20) - 0.004;
    } else {
      D.Renderer.draw(game);
      drawTactical(u);
      st.tacAt = st.time + 1 / 15;
    }
    st.tacDt = 0;
  }

  function drawTactical(u) {
    const c = els.map;
    const g = c.getContext('2d');
    const live = st.tac3d;
    const spot = (o) => {
      const q = live ? D.Command.insetAt(o) : o;
      return D.Renderer.worldToScreen(game, q.x, q.y);
    };
    const s = spot(u);
    const T = D.config.TILE_SIZE;
    g.save();
    // One small dot on each unit in command, rimmed dark to read on sand, rock and green paint.
    g.strokeStyle = 'rgba(6,14,9,0.85)';
    g.fillStyle = '#62ff94';
    g.lineWidth = 2.5;
    g.beginPath();
    for (const id of st.squad) {
      const o = D.Entities.getById(game, id);
      if (!o) continue;
      const p = (live && D.Command.unitAt(game, o)) || spot(o);
      g.moveTo(p.x + 2.75, p.y);
      g.arc(p.x, p.y, 2.75, 0, Math.PI * 2);
    }
    g.stroke();
    g.fill();
    const half = ((camera.fov * Math.PI) / 180) * 0.5 * camera.aspect;
    const gun = D.Pilot.weaponOf(u);
    const tiles = st.flight ? D.FPFlight.RECON_RADIUS : gun ? gun.range : 3;
    g.fillStyle = 'rgba(255,240,180,0.18)';
    g.beginPath();
    g.moveTo(s.x, s.y);
    if (live) {
      // Lay the view cone on the ground in the projection of the 3D camera.
      const spread = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect), o = D.Command.insetAt(u);
      for (let i = 0; i <= 16; i++) {
        const d = F().dir(st.look - spread + (spread * i) / 8);
        const p = D.Renderer.worldToScreen(game, o.x + d.x * tiles, o.y + d.z * tiles);
        g.lineTo(p.x, p.y);
      }
    } else g.arc(s.x, s.y, tiles * T, st.look - half, st.look + half);
    g.closePath();
    g.fill();
    g.strokeStyle = '#ffe9a0';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(s.x, s.y, T * 0.65, 0, Math.PI * 2);
    g.stroke();
    if (st.mark) {
      const p = D.Renderer.worldToScreen(game, st.mark.x, st.mark.y);
      g.strokeStyle = '#7dffb0';
      g.beginPath();
      g.moveTo(p.x - 7, p.y - 7); g.lineTo(p.x + 7, p.y + 7);
      g.moveTo(p.x + 7, p.y - 7); g.lineTo(p.x - 7, p.y + 7);
      g.stroke();
    }
    if (st.aim && st.aim.entity) {
      const p = live ? spot(st.aim.entity) : D.Renderer.worldToScreen(game, st.aim.x, st.aim.y);
      g.strokeStyle = '#ff5040';
      g.beginPath();
      g.arc(p.x, p.y, T * 0.7, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();

    const mm = document.getElementById('minimap');
    const m = mm.getContext('2d');
    const ms = D.Renderer.minimapSize();
    const mx = (u.x / game.map.width) * ms.w;
    const my = (u.y / game.map.height) * ms.h;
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
    if (ok && !st.active && D.FPFlak) {
      const wait = D.FPFlak.wait(game), label = wait > 0 ? 'Ornithopter ' + D.FPFlak.clock(wait) : 'Ornithopter';
      if (els.fly.textContent !== label) {
        els.fly.textContent = label;
        els.fly.classList.toggle('waiting', wait > 0);
        els.fly.title = wait > 0 ? 'Your ornithopter was shot down. A replacement is on its way.' : 'Board the ornithopter for a reconnaissance flight (O)';
      }
    }
    const pick = ok && D.FPMood.selectable(game);
    els.mood.classList.toggle('hidden', !pick || st.active);
    els.moodIn.classList.toggle('hidden', !pick);
    const wx = ok && D.Weather.selectable(game);
    els.weather.classList.toggle('hidden', !wx || st.active);
    els.weatherIn.classList.toggle('hidden', !wx);
    if (wx) labelWeather();
    if (pick && !st.active) {
      const label = D.FPMood.get(D.FPMood.forGame(game)).label;
      if (els.mood.textContent !== label) {
        els.mood.textContent = label;
        els.moodIn.textContent = 'Sky: ' + label + ' (L)';
      }
    }
    if (!ok && st.armed) D.FP.setArmed(false);
  }

  /** Load assets and set up the scene. Returns a promise while loading or on failure. */
  function prepare(key, again, ownGround) {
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
    if (D.Command) D.Command.release();
    if (!(ownGround && ownGround())) ensureTerrain();
    applyMood();
    return null;
  }

  function openView(type) {
    D.FP.setArmed(false);
    st.active = true;
    mapGate.opened(performance.now());
    st.map = game.map;
    st.prevSpeed = game.speedMult || 1;
    st.recoil = st.shake = st.hurt = 0;
    st.lostLock = false;
    st.steady = st.rayFrom = 0;
    st.zoomShown = false;
    resetControls();
    syncResume();
    els.hit.classList.remove('show');
    // A focused menu button must not take keys meant for driving.
    if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) document.activeElement.blur();
    st.squadAt = st.hudAt = st.tacAt = 0;
    st.tacDt = st.tacSlow = 0;
    clearKeys();
    for (const v of units.values()) v.drive = null;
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
    prelink(cmd ? null : weather.group);
    const wx = D.Weather.forGame(game);
    st.weatherSeq = wx.seq;
    st.weatherKind = wx.kind;
    st.bolt = wx.bolt ? wx.bolt.id : 0;
    weather.rain.reset();
    D.FPVoice.start((who, text, lang) => {
      els.voice.firstChild.textContent = who;
      els.voice.lastChild.lang = lang;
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
    if (f.lost) {
      if (!f.crashed && D.FPFlak.fall(f, dt, terrain.heightAt, { w: game.map.width * T, h: game.map.height * T })) {
        f.crashed = true;
        f.lostFor = Math.max(f.lostFor, 1.6);
        fx.explode(new THREE.Vector3(f.x, f.y, f.z), 1.4);
        if (D.FPFlakFx) D.FPFlakFx.crash(f);
        D.FPAudio.explode({ x: f.x, y: f.y, z: f.z }, 1.8);
        st.shake = 1;
      }
    } else D.FPFlight.step(
      f,
      {
        throttle: (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0),
        turn: (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0),
        lift: (keys.Space ? 1 : 0) - (keys.KeyC ? 1 : 0),
        boost: !!(keys.ShiftLeft || keys.ShiftRight),
        strafe: (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0),
      },
      dt,
      terrain.heightAt,
      { w: game.map.width * T, h: game.map.height * T }
    );
    // Let go, the view swings back behind the craft.
    if (!st.free) {
      const back = Math.exp(-dt * 6);
      st.freeYaw = F().angleDiff(0, st.freeYaw) * back;
      st.freePitch *= back;
      if (Math.abs(st.freeYaw) + Math.abs(st.freePitch) < 0.002) st.freeYaw = st.freePitch = 0;
    }
    st.look = f.heading + st.freeYaw;
    st.rayFrom = 0;
    stepZoom(dt);
    craft.position.set(f.x, f.y, f.z);
    craft.rotation.set(f.pitch, F().yaw(f.heading), f.roll);
    // Carry the wing phase forward so that a change of pace never jumps it.
    st.beat = ((st.beat || 0) + dt * (craft.userData.beat || 1) * (16 + f.speed * 0.15)) % (Math.PI * 2);
    if (craft.animate) craft.animate(f, dt);
    else for (const w of craft.wings) {
      const { side, phase, swing, rest } = w.userData;
      const a = st.beat + phase, k = swing || 0.38;
      w.rotation.z = side * ((rest == null ? 0.12 : rest) + Math.sin(a) * k);
      w.rotation.x = Math.cos(a) * k * 0.65;
      if (w.userData.tip) w.userData.tip.rotation.z = side * -Math.cos(a) * k * 0.6;
    }
    // The sight looks out from the nose, clear of the craft.
    const nose = st.cockpit || zooming();
    craft.visible = !nose && !f.crashed;
    if (f.lost && D.FPFlakFx) D.FPFlakFx.pose(f, craft, dt);
    craft.updateMatrixWorld(true);

    if (nose) {
      const e = craft.userData.eye;
      camera.position.copy(craft.localToWorld(new THREE.Vector3(e[0], e[1], e[2])));
      const down = f.hover ? 0.3 : 0.18;
      st.dip = (st.dip == null ? down : st.dip) + (down - (st.dip == null ? down : st.dip)) * (1 - Math.exp(-dt * 3));
      camera.rotation.set(Math.max(-1.45, f.pitch - st.dip + st.freePitch), F().yaw(f.heading + st.freeYaw), (f.roll * 0.6) / st.zoom);
    } else {
      // The chase camera trails behind the craft. It is held in the craft's own frame and only
      // its swing is eased, so uneven frames cannot shake the craft on screen.
      st.dip = 0.18;
      st.hoverK = (st.hoverK || 0) + ((f.hover ? 1 : 0) - (st.hoverK || 0)) * (1 - Math.exp(-dt * 3));
      if (!f.hover && st.hoverK < 0.002) st.hoverK = 0;
      const tilt = f.pitch + (-0.5 - f.pitch) * st.hoverK;
      const slope = Math.sin(tilt) * 0.5 / Math.hypot(Math.cos(tilt), Math.sin(tilt) * 0.5);
      const lead = (f.speed / 10) * (1 - st.hoverK); // travel while easing in
      st.flyNow += (st.flyK - st.flyNow) * (1 - Math.exp(-dt * 8));
      const back = (15 + (f.speed / D.FPFlight.BOOST) * 3) * st.flyNow;
      const fresh = !st.camPos;
      if (fresh) {
        st.camPos = new THREE.Vector3();
        st.chase = { heading: f.heading, slope, lead, lift: 0 };
      }
      const c = st.chase, ease = 1 - Math.exp(-dt * 10);
      c.heading += F().angleDiff(c.heading, f.heading) * ease;
      c.slope += (slope - c.slope) * ease;
      c.lead += (lead - c.lead) * ease;
      const d = F().dir(c.heading + st.freeYaw), run = Math.sqrt(1 - c.slope * c.slope), dist = back + c.lead;
      let out = run * dist, up = -c.slope * back - Math.sin(tilt) * c.lead + 6.5 * st.flyNow;
      const arm = Math.hypot(out, up);
      if (st.freePitch) {
        // Looking down lifts the camera over the craft.
        const rise = Math.max(-0.6, Math.min(1.35, Math.atan2(up, out) - st.freePitch));
        out = Math.cos(rise) * arm;
        up = Math.sin(rise) * arm;
      }
      const x = f.x - d.x * out, z = f.z - d.z * out, y = f.y + up;
      const lift = Math.max(0, terrain.heightAt(x, z) + 2.5 - y);
      c.lift = fresh ? lift : c.lift + (lift - c.lift) * (1 - Math.exp(-dt * 8));
      st.camPos.set(x, y + c.lift, z);
      camera.position.copy(st.camPos);
      const ahead = F().dir(f.heading + st.freeYaw);
      const keep = Math.max(0, 1 - Math.abs(st.freeYaw) - Math.abs(st.freePitch) * 1.5);
      const along = 12 * Math.sqrt(1 - slope * slope) * keep;
      camera.up.set(0, 1, 0);
      // In a hover the crosshair rides clear above the craft.
      camera.lookAt(f.x + ahead.x * along, f.y + (slope * 12 - 4 + 5.5 * st.hoverK) * keep, f.z + ahead.z * along);
      camera.rotateZ(f.roll * 0.25 * keep);
      st.rayFrom = arm;
    }
    const fov = 70 + Math.max(0, f.speed - D.FPFlight.CRUISE) * 0.22;
    st.flyFov = (st.flyFov || 70) + (fov - (st.flyFov || 70)) * (1 - Math.exp(-dt * 3));
    const shown = D.FPControls.fov(st.flyFov, st.zoom);
    if (Math.abs(camera.fov - shown) > 0.05 || (st.zoom !== 1 && camera.fov !== shown)) setFov(shown);
    if (st.shake > 0.01) {
      const k = st.shake * st.shake * 0.025;
      camera.rotateX((Math.sin(st.time * 47) + Math.sin(st.time * 31)) * k * 0.5);
      camera.rotateY((Math.sin(st.time * 39 + 1) + Math.sin(st.time * 23)) * k * 0.5);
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

  /** Mark only the enemy under the crosshair; the rest of the army speaks for itself. */
  function updateMarkers() {
    if (!markers) {
      const g = new THREE.OctahedronGeometry(0.45, 0);
      markers = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.12, 0.08), transparent: true, opacity: 0.8, depthTest: false, fog: false }), 1);
      markers.frustumCulled = false;
      markers.renderOrder = 5;
      scene.add(markers);
    }
    const { o, d: dir } = sightRay();
    const e = airTarget(o, dir);
    const v = e && sourceView(e.id);
    if (v) {
      const p = v.obj.position;
      const d = camera.position.distanceTo(p);
      const k = d / 90 / (st.zoom || 1); // one size on screen at any range or zoom
      const m4 = new THREE.Matrix4().makeScale(k, k * 1.4, k).setPosition(p.x, p.y + (v.info.height || 3) + 3 * k, p.z);
      markers.setMatrixAt(0, m4);
      markers.instanceMatrix.needsUpdate = true;
    }
    markers.count = v ? 1 : 0;
    markers.visible = true;
  }

  /** Sounds of fire aimed at the craft, carried nearer so that they are heard over the wings. */
  function nearEar(p, k) {
    const c = camera.position;
    return { x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k, z: c.z + (p.z - c.z) * k };
  }

  function lostText(f) {
    return f.wait > 0 ? 'Ornithopter shot down. A replacement arrives in ' + Math.round(f.wait / 60) + ' minutes.' : 'Ornithopter shot down.';
  }

  function showThreat(level) {
    if (st.threat === level) return;
    st.threat = level;
    els.threat.textContent = ['', 'Warning fire · climb or turn away', 'Under fire · climb!', 'Ornithopter shot down'][level];
    els.threat.className = 'fp-threat' + (level ? ' show' : '') + (level === 2 ? ' hot' : level === 3 ? ' down' : '');
  }

  /** Ground fire at the ornithopter. Returns true when the wreck has been watched long enough. */
  function updateFlak(dt) {
    const f = st.flight, S = st.flak;
    if (!S || !D.FPFlak) return false;
    const h = D.FPFlak.hangar(game);
    if (f.lost) {
      f.lostFor += dt;
      if (!f.crashed) trailSmoke(f, 1, dt);
      return f.lostFor > 2.8;
    }
    const pace = Math.max(0.25, Math.min(3, Number(game.speedMult) || 1));
    for (const g of S.guns.values()) if (g.tower && g.e.hp > 0 && !(g.e.weapon.cooldownLeft > 0)) g.e._aimFacing = Math.atan2(f.z - g.z, f.x - g.x);
    const r = D.FPFlak.step(S, game, f, dt * pace, terrain.heightAt);
    for (const s of r.fired) {
      const v = sourceView(s.src), T = F().TILE;
      let m = muzzleOf(s.src, s.from.x / T, s.from.z / T);
      if (s.tower && v && !v.parts.muzzle) m = new THREE.Vector3(s.from.x, v.obj.position.y + Math.min(12, (v.info && v.info.height) || 6), s.from.z);
      s.from = { x: m.x, y: m.y, z: m.z };
      const dir = new THREE.Vector3(s.to.x - m.x, s.to.y - m.y, s.to.z - m.z).normalize();
      fx.muzzle(m, dir, s.kind, !!(v && v.info && v.info.infantry));
      if (D.FPFlakFx) D.FPFlakFx.fire(s, v);
      if (v && !s.tower) v.kick = 1;
      D.FPAudio.shot(s.kind, nearEar(m, 0.4), false);
    }
    for (const s of r.landed) {
      const p = s.to, shown = D.FPFlakFx && D.FPFlakFx.land(s);
      if (s.kind === 'bullet') { if (!shown && s.hit && fx.ping) fx.ping(p); }
      else if (fx.flak) {
        if (!shown) fx.flak(p, (s.kind === 'rocket' ? 0.6 : s.heavy ? 1.3 : 1) * (s.hit ? 0.6 : 1), s.hit);
        D.FPAudio.explode(nearEar(p, 0.5), s.kind === 'rocket' ? 0.3 : 0.6);
        if (!s.hit) st.shake = Math.max(st.shake, 0.3);
      }
      if (s.hit) {
        const big = s.kind !== 'bullet';
        st.hurt = Math.max(st.hurt, big ? 1 : 0.45);
        st.shake = Math.max(st.shake, big ? 0.9 : 0.35);
        if (big || st.time > (st.pingAt || 0)) { D.FPAudio.hit(); st.pingAt = st.time + 0.4; }
        st.hudAt = 0;
      }
    }
    if (r.down) {
      f.lost = true;
      f.lostFor = 0;
      f.wait = D.FPFlak.lose(game);
      S.rounds.length = 0;
      if (st.cockpit) st.camPos = null;
      st.cockpit = false; st.zoomOn = st.zoomHeld = false;
      if (!(D.FPFlakFx && D.FPFlakFx.down(f)) && fx.flak) fx.flak(f, 1.2, true);
      D.FPAudio.explode(nearEar(f, 0.3), 1.8);
      st.shake = 1;
      showThreat(3);
      return false;
    }
    if (r.damage > 0) D.FPVoice.say(h.hp < D.FPFlak.HP * 0.3 ? 'lowHp' : 'hit');
    // Hold a warning briefly so that it does not flicker at the edge of reach.
    if (S.threat >= (st.threat || 0) && S.threat > 0) { showThreat(S.threat); st.threatUntil = st.time + 1.2; }
    else if (st.threat && st.time > st.threatUntil) { showThreat(S.threat); st.threatUntil = st.time + 0.8; }
    const worn = 1 - h.hp / D.FPFlak.HP;
    if (worn > 0.4) trailSmoke(f, Math.min(0.65, (worn - 0.4) * 1.1) + (worn > 0.75 ? 0.3 : 0), dt);
    return false;
  }

  function trailSmoke(f, k, dt) {
    if (D.FPFlakFx && D.FPFlakFx.trail(k)) return;
    if (!fx.skyTrail || st.cockpit) return;
    const d = F().dir(f.heading);
    st.trail = (st.trail || 0) + dt * (14 + Math.min(30, f.speed));
    for (let n = 0; st.trail >= 1 && n < 4; n++, st.trail--) {
      const back = -0.5 + f.speed * dt * Math.random();
      fx.skyTrail(f.x - d.x * back, f.y + 0.8, f.z - d.z * back, k);
    }
    st.trail = Math.min(st.trail, 1);
  }

  const flakAt = { x: 0, y: 0, z: 0 };
  function drawFlak() {
    if (D.FPFlakFx && D.FPFlakFx.draws()) return;
    for (const s of st.flak.rounds) {
      D.FPFlak.at(s, flakAt);
      fx.shell(s.id, flakAt, s.heavy || s.kind === 'rocket');
    }
  }

  function updateFlightHud() {
    const f = st.flight;
    els.name.textContent = 'Ornithopter';
    const alt = 'ALT ' + Math.max(0, Math.round(f.alt || 0)) + ' m';
    if (D.FPFlak) {
      const max = D.FPFlak.HP, hp = f.lost ? 0 : D.FPFlak.hangar(game).hp, r = hp / max;
      els.bar.style.width = (r * 100).toFixed(1) + '%';
      els.bar.style.background = r > 0.6 ? '#3ecf4a' : r > 0.3 ? '#e0c040' : '#e04040';
      els.hp.textContent = 'HP ' + Math.ceil(hp) + '/' + max;
      els.ammo.textContent = alt;
    } else {
      els.bar.style.width = '100%';
      els.bar.style.background = '#8fdcff';
      els.hp.textContent = alt;
      els.ammo.textContent = 'Recon';
    }
    els.speed.textContent = Math.round(f.speed * 3.6) + ' km/h';
    els.ready.textContent = f.lost ? 'LOST' : f.hover ? 'HOVER' : f.speed > 70 ? 'BOOST' : f.pace < D.FPFlight.CRUISE ? 'SLOW' : 'CRUISE';
    els.ready.classList.add('ok');
    els.reload.style.width = ((f.speed / D.FPFlight.BOOST) * 100).toFixed(1) + '%';
    const a = f.lost ? null : airAim();
    els.cross.classList.toggle('lock', !!(a && a.entity));
    els.target.textContent = a && a.entity ? entityName(a.entity) + ' · click to attack' : '';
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
    if (cmd) cmd.placeSun();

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
    // From inside, the tank's own hull and barrel stay out of sight.
    // Through the sight from the chase view the gun would fill the picture.
    const own = (inCabin() || (st.chasing && !st.flight && zooming())) && units.get(st.unitId);
    const seen = own && own.obj.visible;
    if (own) own.obj.visible = false;
    backdrop.airPass(true);
    if (cmd || st.flight) composer.render(dt);
    else {
      if (D.FPScatter) D.FPScatter.show(THREE, scene, camera, sun, terrain, game);
      if (D.FPDrench) D.FPDrench.pass(weather.rain);
      if (D.FPFieldPaint) D.FPFieldPaint.begin();
      if (D.FPFarFolk) D.FPFarFolk.begin(camera);
      if (D.FPSight) D.FPSight.begin(THREE, camera, units, buildings, remains, terrain, st.zoom, dt, st.aim && st.aim.targetId);
      if (D.FPDetail) D.FPDetail.begin(THREE, renderer, camera, units, st.zoom, dt);
      nearShadows.render(composer, dt, terrain);
      if (D.FPSight) D.FPSight.end();
      if (D.FPFarFolk) D.FPFarFolk.end();
      if (D.FPDetail) D.FPDetail.end();
      if (D.FPFieldPaint) D.FPFieldPaint.end();
      if (D.FPDrench) D.FPDrench.pass(null);
      if (D.FPScatter) D.FPScatter.hide();
    }
    backdrop.airPass(false);
    if (own) own.obj.visible = seen;
    D.FPRecorder.frame();

    if (st.time >= st.hudAt) {
      hud();
      // The hints step aside once learned and return whenever the mouse is freed.
      els.hud.classList.toggle('quiet', st.time - st.enteredAt > 25 && !st.panel && (st.locked || st.noLock));
      syncRecord();
      st.hudAt = st.time + 0.1;
    }
    if (st.time > st.toastUntil) els.toast.classList.remove('show');
    if (st.time > (st.hitUntil || 0)) els.hit.classList.remove('show');
    if (st.time > (st.voiceUntil || 0)) els.voice.classList.remove('show');
    // Map north is -y, so a compass bearing is the map facing plus 90 degrees.
    const bearing = ((((st.look * 180) / Math.PI + 90) % 360) + 360) % 360;
    els.compass.style.transform = `translateX(${-bearing * 4}px)`;
    if (st.time >= st.voiceAt) {
      st.voiceAt = st.time + 1;
      callouts(u);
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
      if (D.FPTankAhead) D.FPTankAhead.enter(game);
      if (!D.Pilot.enter(game, u)) return Promise.resolve(false);
      st.cockpit = false;
      st.chasing = D.FPControls.prefs.chase;
      seat(u);
      openView(u.type);
      const v = unitView(u);
      v.hull = u.facing;
      v.aim = u.facing;
      v.ride = null;
      v.obj.position.copy(worldPoint(u.x, u.y, 0));
      v.obj.rotation.set(0, F().yaw(u.facing), 0);
      camera.position.copy(v.obj.position);
      if (v.info.nation) cabin.load(v.info.nation).catch(() => {});
      if (prelink.later) prelink.later(scene, { fx, game, ground: true, terrain, unit: v.obj, extra: els.targetRing, buildings, units, cabin });
      if (D.FPAftermath) D.FPAftermath.enter(game, u, D.FP.command.handles());
      toast('Driving ' + entityName(u));
      D.FPVoice.say('enter', true);
      return Promise.resolve(true);
    },

    /** Board the commander's ornithopter. */
    fly() {
      if (!D.Pilot.available(game) || game.phase !== 'playing') return Promise.resolve(false);
      const due = D.FPFlak ? D.FPFlak.wait(game) : 0;
      if (due > 0) {
        if (!(st.dueSaid > performance.now())) { st.dueSaid = performance.now() + 3000; D.Game.pushMessage(game, 'A replacement ornithopter is on its way.'); }
        return Promise.resolve(false);
      }
      const sky = D.Flyover && D.Flyover.usable() ? D.Flyover : null;
      if (sky && !sky.loaded()) {
        st.pendingEnter = 'ornithopter';
        els.hint.textContent = 'Loading 3D view…';
        els.hint.classList.remove('hidden');
        return sky.load().then(() => {
          els.hint.textContent = 'Click one of your vehicles to enter it · Esc to cancel';
          els.hint.classList.toggle('hidden', !st.armed);
          if (st.pendingEnter !== 'ornithopter') return false;
          st.pendingEnter = null;
          return new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(D.FP.fly()))));
        });
      }
      const wait = prepare('ornithopter', () => D.FP.fly(), sky && (() => !!sky.enter(game)));
      if (wait) return wait;
      st.flight = D.FPFlight.resume(game, terrain.heightAt);
      st.flak = D.FPFlak ? D.FPFlak.create() : null;
      st.trail = st.pingAt = 0;
      showThreat(0);
      st.cockpit = false;
      st.chasing = false;
      st.flyFov = 70 + Math.max(0, st.flight.speed - D.FPFlight.CRUISE) * 0.22;
      st.hoverK = st.flight.hover ? 1 : 0;
      st.dip = 0.18;
      els.cross.classList.remove('lock', 'crew', 'track', 'far');
      st.look = st.flight.heading;
      st.unitId = null;
      st.aim = null;
      st.squad = [];
      st.camPos = null;
      craft = D.FPCraft ? D.FPCraft.make(THREE, st.flight.owner) : D.FPModels.ornithopter(st.flight.owner);
      craft.rotation.order = 'YXZ';
      craft.wings = craft.children.filter((c) => c.name === 'wing');
      scene.add(craft);
      openView('ornithopter');
      if (D.FPFlakFx) D.FPFlakFx.begin(st.flak && { THREE, fx, camera, craft, st, ground: terrain.heightAt });
      if (sky && prelink.later) prelink.later(scene, { fx, game, air: true, buildings });
      els.hud.classList.add('flying');
      els.exit.textContent = 'Land';
      scene.fog.density = fogDensity();
      camera.position.set(st.flight.x, st.flight.y + 6, st.flight.z);
      toast(st.flight.resumed ? (st.flight.hover ? 'Back in the ornithopter · hovering' : 'Back in the ornithopter') : 'Ornithopter launched');
      if (!st.flight.resumed) D.FPVoice.say('takeoff', true);
      return Promise.resolve(true);
    },

    exit(reason) {
      st.pendingEnter = null;
      if (!st.active) return;
      if (!st.flight) {
        leaveCabin();
        game.recon = null;
      }
      resetControls();
      st.chasing = false;
      st.rayFrom = 0;
      setFov(70);
      if (els.markRing) els.markRing.visible = false;
      st.active = false;
      st.tac3d = false;
      if (D.Command && D.Command.endInset) D.Command.endInset();
      D.FPRecorder.stop();
      syncRecord();
      clearKeys();
      releasePointer();
      const flight = st.flight ? flightView() : null;
      if (flight) {
        if (craft) scene.remove(craft);
        craft = null;
        if (st.map === game.map && !st.flight.lost) D.FPFlight.park(game, st.flight);
        if (st.map === game.map && st.flight.lost && !reason) reason = lostText(st.flight);
        st.flak = null;
        if (D.FPFlakFx) D.FPFlakFx.end();
        showThreat(0);
        els.hurt.style.opacity = 0;
        if (markers) markers.visible = false;
        st.flight = null;
        st.recon = [];
        game.recon = null;
        if (cmd) D.Flyover.leave();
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
      clearRemains();
      for (const v of units.values()) v.mark = null;
      syncAvailability();
      if (D.UI) {
        D.UI.invalidateSelection();
        D.UI.refresh(game);
      }
    },

    /** A game speed picked while in the view outlasts it. */
    keepSpeed(v) {
      if (st.active) st.prevSpeed = v;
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
        if (st.flight.lost && !['Escape', 'Tab', 'KeyR'].includes(e.code)) { e.preventDefault(); return true; }
        if (!e.repeat) {
          if (e.code === 'KeyV') {
            st.cockpit = !st.cockpit;
            st.camPos = null;
          } else if (e.code === 'KeyH') toast(D.FPFlight.hover(st.flight) ? 'Hovering · W/S/Q/E drift · H to fly on' : 'Flying on');
          else if (e.code === 'KeyF') directTroops();
        }
        if (!['Escape', 'Tab', 'KeyM', 'KeyL', 'KeyK', 'KeyR', 'Slash', 'KeyT', 'KeyZ', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(e.code)) {
          e.preventDefault();
          return true;
        }
      }
      switch (e.code) {
        case 'Escape':
          // Some browsers also deliver the Esc that freed the mouse.
          if (!e.repeat && st.panel) showOptions(false);
          else if (!e.repeat && performance.now() - (st.lostAt || -1e3) > 400) D.FP.exit();
          break;
        case 'KeyC':
          if (!e.repeat) {
            st.zoomOn = false;
            setChase(!st.chasing || st.cockpit);
          }
          break;
        case 'KeyZ':
          if (!e.repeat) toggleZoom();
          break;
        case 'KeyT':
          if (!e.repeat) switchVehicle();
          break;
        case 'KeyE':
          if (!e.repeat) toast((st.cruise = !st.cruise) ? 'Cruise on · S or E to stop' : 'Cruise off');
          break;
        case 'KeyQ':
          st.align = true;
          break;
        case 'KeyS':
        case 'ArrowDown':
          st.cruise = false;
          break;
        case 'KeyB':
          if (!e.repeat) command('advance');
          break;
        case 'Equal':
        case 'NumpadAdd':
          stepGameSpeed(1);
          break;
        case 'Minus':
        case 'NumpadSubtract':
          stepGameSpeed(-1);
          break;
        case 'Tab':
          if (!e.repeat) st.locked ? releasePointer() : lockPointer();
          break;
        case 'Space':
          if (!e.repeat) tryFire(true);
          break;
        case 'KeyV':
          if (!e.repeat) toggleCabin();
          break;
        case 'KeyF':
          if (!e.repeat) command('fire');
          break;
        case 'KeyG':
          if (!e.repeat) command('follow');
          break;
        case 'KeyM':
          if (!e.repeat) cycleVoice();
          break;
        case 'KeyR':
          if (!e.repeat) toggleRecording();
          break;
        case 'KeyK':
          if (!e.repeat) cycleWeather();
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
      if (D.FPAftermath) D.FPAftermath.watch(game);
      if (!st.active && !cmd) return;
      const u = st.flight || cmd ? null : pilot();
      if (u) {
        const boost = !!(keys.ShiftLeft || keys.ShiftRight);
        let fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
        if (!fwd && (st.cruise || boost)) fwd = 1;
        const turn = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
        if (st.align && (turn || (!keys.KeyQ && Math.abs(F().angleDiff(u.facing, st.look)) < 0.02))) st.align = false;
        const align = !turn && (st.align || (D.FPControls.prefs.follow && fwd >= 0));
        st.steadying = align || (!turn && !!u.pilot.align);
        D.Pilot.setInput(u, fwd, turn, st.look, { boost, align });
      }
      prev.clear();
      for (const o of game.units) prev.set(o.id, { x: o.x, y: o.y, f: o.facing, s: o.pilot ? o.pilot.speed : null });
      prevShells.clear();
      for (const s of game.projectiles || []) prevShells.set(s.id, { x: s.x, y: s.y });
    },

    /** Returns true when the first-person view rendered this frame. */
    frame(dt, alpha) {
      if (game.ornithopter && !st.flight && game.phase === 'playing' && D.FPFlak && D.FPFlak.rest(game, Math.min(dt, 0.25))) D.Game.pushMessage(game, 'A new ornithopter is ready.');
      syncAvailability();
      if (D.FPAftermath) D.FPAftermath.watch(game, dt);
      if (!st.active) {
        if (D.Command) D.Command.tick(dt, alpha);
        return false;
      }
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
        // Before the units of this frame are gathered, whose batches the map borrows.
        if (D.FPCraterMen) D.FPCraterMen.undo();
        refreshTactical(flightView(), dt);
        const lent = !!(cmd && cmd.air);
        if (lent) {
          D.Flyover.begin(dt);
          D.Flyover.worms(dt);
        }
        syncUnits(dt, alpha, null);
        if (lent) {
          D.Flyover.end(dt);
          updateMarkers();
        }
        syncBuildings(dt);
        if (!lent) syncWorms(dt);
        st.shake = Math.max(0, st.shake - dt * 1.8);
        els.targetRing.visible = false;
        drawMark();
        consumeFx();
        if (updateFlak(dt)) {
          D.FP.exit();
          return false;
        }
        st.hurt = Math.max(0, st.hurt - dt * 2);
        els.hurt.style.opacity = st.hurt.toFixed(2);
        syncShells(alpha);
        if (D.FPFlakFx) D.FPFlakFx.update(dt, Math.max(0.25, Math.min(3, Number(game.speedMult) || 1)));
        updateWeather(dt);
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
      // A hull coming round to the aim leaves the view where it is.
      const swung = F().angleDiff(before, p.f);
      if (st.steadying) st.steady += swung;
      else st.look += swung;
      // The driver sees as far as the gun reaches, and a little beyond.
      game.recon = { owner: u.owner, x: u.x, y: u.y, r: D.Pilot.sightOf(u), linger: 2 };

      if (st.time >= st.squadAt) {
        st.squad = D.Pilot.squad(game, u).map((o) => o.id);
        st.squadAt = st.time + 0.25;
      }
      if (D.FPCraterMen) D.FPCraterMen.undo();
      refreshTactical(u, dt);
      syncUnits(dt, alpha, u);
      syncBuildings(dt);
      syncWorms(dt);
      placeCamera(u, dt);

      if (u.hp < st.lastHp) {
        const jolt = v.jolt && !v.jolt.bitten ? v.jolt : null;
        st.hurt = jolt ? Math.max(st.hurt, jolt.flash) : 1;
        if (!jolt) st.shake = Math.max(st.shake, 0.7);
        D.FPAudio.hit();
        D.FPVoice.say(u.hp < u.hpMax * 0.3 ? 'lowHp' : 'hit');
      }
      st.lastHp = u.hp;
      if (u.pilot.impact > 0.05) {
        if (!v.jolt) st.shake = Math.max(st.shake, Math.min(0.8, u.pilot.impact * 1.5));
        if (u.pilot.impact > 0.15) D.FPAudio.bump(u.pilot.impact);
      }
      u.pilot.impact = 0;
      st.hurt = Math.max(0, st.hurt - dt * 2);
      els.hurt.style.opacity = st.hurt.toFixed(2);

      consumeFx();
      syncShells(alpha);
      updateWeather(dt);
      fx.update(dt);

      if (st.fireHeld || keys.Space) tryFire(false);

      st.aim = computeAim(u);
      drawMark();
      els.hull.style.transform = `rotate(${F().angleDiff(st.look, v.hull).toFixed(3)}rad)`;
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

    /** Lend the scene to the command view. */
    command: {
      load: loadThree,
      init: initScene,
      /** What a window of the command view borrows while another view runs. */
      handles: () => lent || (lent = { THREE, scene, camera, renderer, sun, hemi, grade, fx, units, buildings, remains, breeze, state: st, shadow: setShadow, get terrain() { return terrain; } }),
      take(owner, ground) {
        initScene();
        clearEntities();
        ensureTerrainSwap();
        cmd = owner;
        terrain = ground;
        terrainMap = null;
        for (const f of game.fx || []) seenFx.add(f);
        st.enteredAt = st.time - 1;
        prelink();
        moodK = -1;
        applyMood();
        els.targetRing.visible = false;
        return { THREE, scene, camera, renderer, composer, ao, sun, hemi, grade, backdrop, weather, fx, units, buildings, breeze, state: st, canvas: els.canvas, pass: composer.passes[0] };
      },
      mood: () => ({ mood, sunDir, k: moodK }),
      ahead: () => (cmd && prelink.ahead ? { link: prelink.ahead, near: nearShadows.light, cabin, ring: els.targetRing, ringMat: els.ringMat, ringGeo: els.ringGeo } : null),
      later(S) {
        if (cmd && prelink.later) prelink.later(scene, Object.assign({ fx, game, weather: weather.group }, S));
      },
      drop() {
        if (!cmd) return;
        clearEntities();
        cmd = null;
        terrain = null;
        terrainMap = null;
        moodK = -1;
      },
      sync(dt, alpha) {
        st.time += dt;
        syncUnits(dt, alpha, null);
        syncBuildings(dt);
        consumeFx();
        syncShells(alpha);
        updateWeather(dt);
        fx.update(dt);
      },
    },

    /** Debug handle for inspection and control self-tests. */
    debug() {
      return { THREE, scene, camera, renderer, composer, ao, sunDir, sun, hemi, grade, backdrop, weather, fx, remains, mood: moodName, moodK, units, buildings, terrain, craft, cabin, state: st };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
