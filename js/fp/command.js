/* global Dune2 */
/**
 * Live 3D command view: the first-person scene seen through an angled, north-up
 * RTS camera. #game-canvas stays on top as a transparent layer for input and overlays.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const T = 10; // meters per tile
  const PITCH = (56 * Math.PI) / 180;
  const FOV = 22;
  const MAX_PIXELS = 4.6e6;

  let state = 'idle'; // idle, loading, loaded, off
  let S = null; // borrowed scene handles
  let THREE = null;
  let ground = null, groundMap = null;
  let on = false;
  let cam = null, layer = null;
  let game = null;
  let vw = 0, vh = 0;
  let dt = 0, alpha = 1;
  let frames = 0, started = 0, loadMs = 0;
  let spiceIn = 0, mmIn = 0, fogIn = 0, fogKey = null;
  let quality = 1, slow = 0, mmSlow = 0;
  const flag = (new URLSearchParams(location.search).get('view') || '').toLowerCase();

  // Camera rig.
  const rig = { cx: 0, cz: 0, dist: 500, zoom: 1, f: 1, sp: Math.sin(PITCH), cp: Math.cos(PITCH), px: 0, py: 0, pz: 0, x0: 0, x1: 0, z0: 0, z1: 0 };

  // Keep presentation randomness out of the game's stream.
  let seed = 0x1234567;
  const prand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = prand;
    try { return fn(); } finally { Math.random = r; }
  }

  function allowed(g) {
    return state !== 'off' && flag !== '2d' && !!g && !!g.map && !g.multiplayer && !g.spectator && !g._serverSim && g.phase !== 'menu' && !!D.FP && !D.FP.isActive();
  }
  function hasGL() {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return false;
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
      return true;
    } catch (e) { return false; }
  }
  function fail(e) {
    console.warn('3D command view unavailable, using the 2D map', e);
    try { D.Command.release(); } catch (err) { on = false; }
    state = 'off';
  }
  function start() {
    if (!hasGL()) { state = 'off'; return; }
    state = 'loading';
    started = performance.now();
    Promise.all([D.FP.command.load(), D.CmdTerrain.preload()]).then(() => { if (state === 'loading') state = 'loaded'; }, fail);
  }

  // ---------- projection ----------
  function place(g) {
    const ts = D.config.TILE_SIZE;
    // One tile spans the usual 32 pixels at the centre of the view.
    rig.f = vh / 2 / Math.tan((FOV * Math.PI) / 360);
    rig.dist = (rig.f * T) / (ts * rig.zoom);
    rig.cx = ((g.camera.x + vw / 2) / ts) * T;
    rig.cz = ((g.camera.y + vh / 2) / ts) * T;
    rig.px = rig.cx;
    rig.py = rig.dist * rig.sp;
    rig.pz = rig.cz + rig.dist * rig.cp;
  }
  function proj(x, y, z, out) {
    const dx = x - rig.px, dy = y - rig.py, dz = z - rig.pz;
    // Camera looks along (0, -sp, -cp); its up is (0, cp, -sp).
    const depth = -dy * rig.sp - dz * rig.cp;
    const up = dy * rig.cp - dz * rig.sp;
    const k = rig.f / depth;
    out = out || {};
    out.x = vw / 2 + dx * k;
    out.y = vh / 2 - up * k;
    out.k = k;
    return out;
  }
  /** Point where the ray through a pixel crosses height y. */
  function unproj(sx, sy, y) {
    const a = (sx - vw / 2) / rig.f, b = (vh / 2 - sy) / rig.f;
    const dy = -rig.sp + b * rig.cp, dz = -rig.cp - b * rig.sp;
    const t = (y - rig.py) / dy;
    return { x: rig.px + a * t, z: rig.pz + dz * t };
  }
  function pickGround(sx, sy) {
    let y = 0, p = unproj(sx, sy, y);
    for (let i = 0; i < 6; i++) {
      y = Math.min(8, ground.heightAt(p.x, p.z));
      p = unproj(sx, sy, y);
    }
    return p;
  }
  function bounds() {
    const a = unproj(0, 0, 0), b = unproj(vw, 0, 0), c = unproj(0, vh, 0);
    rig.x0 = a.x; rig.x1 = b.x; rig.z0 = a.z; rig.z1 = c.z;
  }

  // ---------- scene extras ----------
  let rings, ghost = null, ghostKey = '', lightDir;

  function build() {
    cam = new THREE.PerspectiveCamera(FOV, 1, 50, 3000);
    cam.rotation.order = 'YXZ';
    cam.rotation.x = -PITCH;
    layer = new THREE.Group();
    layer.name = 'cmd-layer';
    lightDir = new THREE.Vector3();
    // Selection rings lie on the ground under the chosen units.
    const g = new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false });
    // Pulled toward the eye so dunes never clip the ring, while the hull still covers its far side.
    m.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nmvPosition.z += 4.0; gl_Position = projectionMatrix * mvPosition;'); };
    m.customProgramCacheKey = () => 'cmd-ring';
    rings = new THREE.InstancedMesh(g, m, 800);
    rings.frustumCulled = false;
    rings.renderOrder = 4;
    rings.setColorAt(0, new THREE.Color(1, 1, 1));
    rings.count = 0;
    layer.add(rings);
    D.CmdUnits.init(THREE, S.scene);
    D.CmdWorms.init(THREE, layer);
  }

  function syncGhost() {
    const p = game.placement && game.phase === 'playing' ? game.placement : null;
    const def = p && D.config.buildings[p.type];
    const key = def ? p.type : '';
    if (key !== ghostKey) {
      if (ghost) layer.remove(ghost.o);
      ghost = null;
      ghostKey = key;
      if (def) {
        const o = D.FPModels.building(p.type, D.Game.me(game), def.tileW, def.tileH);
        const mat = new THREE.MeshBasicMaterial({ color: 0x66aaff, transparent: true, opacity: 0.22, depthWrite: false });
        o.traverse((c) => { if (c.isMesh) (c.material = mat), (c.castShadow = false), (c.renderOrder = 5); });
        layer.add(o);
        ghost = { o, mat };
      }
    }
    if (!ghost) return;
    const ok = D.Map.canPlace(game, p.type, p.tileX, p.tileY, D.Game.me(game));
    const x = (p.tileX + def.tileW / 2) * T, z = (p.tileY + def.tileH / 2) * T;
    ghost.o.position.set(x, ground.heightAt(x, z) + 0.2, z);
    ghost.mat.color.set(ok ? 0x4f9dff : 0xff4030);
  }

  let m4, mcol;
  function syncRings() {
    m4 = m4 || new THREE.Matrix4();
    mcol = mcol || new THREE.Color();
    const me = D.Game.me(game);
    let n = 0;
    for (const u of game.units) {
      if (n >= 800) break;
      if (!(u.selected || game.selection.ids.includes(u.id))) continue;
      const v = S.units.get(u.id);
      if (!v || !v.obj.visible) continue;
      const r = radiusOf(v) * 1.08, p = v.obj.position;
      const s = v.shift || [0, 0, 0];
      rings.setMatrixAt(n, m4.makeScale(r, 1, r).setPosition(p.x + s[0], p.y + s[1] + 0.3, p.z + s[2]));
      rings.setColorAt(n++, mcol.set(u.owner === me ? 0x9dffa8 : 0xff6050));
    }
    rings.count = n;
    rings.visible = n > 0;
    if (n) rings.instanceMatrix.needsUpdate = rings.instanceColor.needsUpdate = true;
  }
  const radiusOf = (v) => (v.info.infantry ? 5.2 : Math.max(4.8, v.info.len * 0.58));

  // ---------- hand-over ----------
  let saved = null;
  function take() {
    if (groundMap !== game.map) {
      if (ground) ground.dispose();
      ground = D.CmdTerrain.build(THREE || (THREE = D.FP.debug().THREE), game.map);
      groundMap = game.map;
    }
    const ride = Object.assign({}, ground, { heightAt: ground.rideAt || ground.heightAt });
    S = D.FP.command.take(api, ride);
    THREE = S.THREE;
    if (!cam) own(build);
    const sc = S.sun.shadow.camera;
    saved = { ao: S.ao.enabled, pr: S.renderer.getPixelRatio(), bias: S.sun.shadow.bias, nb: S.sun.shadow.normalBias, sharp: S.grade.uniforms.sharpen.value };
    D.CmdUnits.group().visible = true;
    S.scene.add(ground.group, layer);
    S.pass.camera = cam;
    S.ao.enabled = false;
    S.backdrop.sky.visible = S.backdrop.horizon.visible = false;
    S.fx.setView(cam, ground.heightAt);
    S.fx.setOverhead(true);
    sc.near = 10; sc.far = 1400;
    S.sun.shadow.bias = -0.0004;
    S.sun.shadow.normalBias = 0.35;
    if (S.sun.shadow.mapSize.x !== 4096) setShadowSize(4096);
    const c = S.canvas;
    c.classList.add('cmd-canvas');
    document.getElementById('game-wrap').prepend(c);
    document.getElementById('game-wrap').classList.add('cmd-live');
    c.addEventListener('webglcontextlost', lost, { once: true });
    on = true;
    vw = vh = 0;
    frames = 0; slow = 0; fogKey = null; mmIn = 0; spiceIn = 0;
  }
  function lost() { fail('WebGL context lost'); }
  function setShadowSize(n) {
    S.sun.shadow.mapSize.set(n, n);
    if (S.sun.shadow.map) (S.sun.shadow.map.dispose(), (S.sun.shadow.map = null));
  }

  function resize(w, h) {
    vw = w; vh = h;
    const pr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (w * h))) * quality;
    const r = S.renderer;
    r.setPixelRatio(pr);
    r.setSize(w, h, false);
    S.composer.setPixelRatio(pr);
    S.composer.setSize(w, h);
    S.grade.uniforms.texel.value = new THREE.Vector2(1 / (w * pr), 1 / (h * pr));
    S.grade.uniforms.sharpen.value = 0.5;
    lens();
  }
  function lens() {
    cam.aspect = vw / vh;
    place(game);
    cam.near = rig.dist * 0.255;
    cam.far = rig.dist * 1.9;
    cam.updateProjectionMatrix();
    S.fx.resize(vh * S.renderer.getPixelRatio(), FOV);
    bounds();
    // Fit the shadow frustum to the visible ground.
    const R = Math.ceil(Math.hypot((rig.x1 - rig.x0) / 2, (rig.z1 - rig.z0) / 2) / 20) * 20;
    rig.R = R;
    const sc = S.sun.shadow.camera;
    sc.left = sc.bottom = -R; sc.right = sc.top = R;
    sc.updateProjectionMatrix();
  }

  const sunC = [0, 0, 0];
  const api = {
    inView(x, z, m) {
      return x > rig.x0 - m && x < rig.x1 + m && z > rig.z0 - m && z < rig.z1 + m;
    },
    sees(x, z, mx, my) {
      if (!api.inView(x, z, 30)) return false;
      if (!D.Map.fogVisible(game)) return true;
      const o = D.Game.me(game), tx = Math.floor(mx), ty = Math.floor(my);
      return D.Map.isVisible(game, o, tx, ty);
    },
    /** A unit left the game. */
    gone(v) {
      D.CmdWorms.swallow(game, v);
    },
    pace() {
      return game.replay ? 1 : Math.max(0.25, Math.min(3, Number(game.speedMult) || 1));
    },
    building(b, v, d) {
      if (b.buildProgress < 1 || b.type === 'concrete') return;
      v.emit = (v.emit == null ? Math.random() : v.emit) - d;
      if (v.emit > 0) return;
      const hurt = 1 - b.hp / b.hpMax, p = v.obj.position;
      if (hurt > 0.5) {
        v.emit = 0.35;
        const a = (b.id * 2.4) % 6.28;
        S.fx.burn(p.x + Math.cos(a) * b.tileW * 2, p.y + (v.info.height || 5) * 0.6, p.z + Math.sin(a) * b.tileH * 2, hurt > 0.7 ? 0.7 : 0.4);
      } else if (v.info.smoke && v.info.smoke.length && (!game.power[b.owner] || game.power[b.owner].ratio >= 0.5)) {
        v.emit = b.type === 'barracks' ? 1.2 : 0.45;
        const s = v.info.smoke[0];
        S.fx.vent(p.x + s[0], p.y + s[1], p.z + s[2], b.type === 'barracks' ? 0.5 : 1);
      } else v.emit = 5;
    },
    /** The mood's light, raised and steadied so the map stays readable from above. */
    light(s, d) {
      const { mood: m, k } = D.FP.command.mood();
      const L = (a, b) => a + (b - a) * k;
      const el = (L(30, 42) * Math.PI) / 180, az = (L(235, 160) * Math.PI) / 180;
      lightDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
      const st = s.storm, smog = S.fx.smog;
      sunC[0] = L(1, 0.9); sunC[1] = L(0.78, 0.92); sunC[2] = L(0.58, 0.97);
      S.sun.color.setRGB(sunC[0], sunC[1], sunC[2]);
      S.sun.intensity = L(3.3, 1.9) * (1 - st * 0.6) * (1 - smog * 0.1);
      S.hemi.color.setRGB(...m.hemiSky);
      S.hemi.intensity = L(0.75, 0.95) * (1 + st * 0.2);
      S.scene.environmentIntensity = L(0.8, 0.9) * (1 - st * 0.3);
      S.renderer.toneMappingExposure = L(1.05, 1.15);
      // Haze is measured from the eye, so scale it with the stand-off distance.
      const amt = 0.03 + s.wind * 0.06 + smog * 0.04 + st * 0.25;
      S.scene.fog.density = Math.sqrt(-Math.log(1 - Math.min(0.8, amt))) / rig.dist;
      S.fx.setLight(lightDir, sunC, S.sun.intensity, m.hemiSky);
      S.weather.setLight(lightDir, 0, S.sun.color);
      ground.U.uSun.value.copy(lightDir);
      S.weather.overhead(s, { x: rig.cx, z: (rig.z0 + rig.z1) / 2 }, ground, (rig.x1 - rig.x0) / 2, d, fogKey ? veil : null);
    },
  };

  // Worms show wherever the map is known, as on the 2D map.
  const wormSeen = (x, z) => {
    if (!D.Map.fogVisible(game)) return true;
    const o = D.Game.me(game), tx = Math.floor(x / T), ty = Math.floor(z / T);
    return D.Map.isVisible(game, o, tx, ty) || D.Map.isExplored(game, o, tx, ty);
  };

  const veil = (x, z) => (D.Map.isVisible(game, D.Game.me(game), Math.floor(x / T), Math.floor(z / T)) ? 1 : 0);

  let sv, sq, sr, su;
  function placeSun() {
    // Snap to shadow texels in the light's own frame so shadows hold still while panning.
    if (!sv) (sv = new THREE.Vector3()), (sr = new THREE.Vector3()), (su = new THREE.Vector3()), (sq = new THREE.Vector3(0, 1, 0));
    const texel = (rig.R * 2) / S.sun.shadow.mapSize.x;
    sr.crossVectors(sq, lightDir).normalize();
    su.crossVectors(lightDir, sr);
    sv.set(rig.cx, 0, (rig.z0 + rig.z1) / 2);
    const a = sv.dot(sr), b = sv.dot(su);
    sv.addScaledVector(sr, Math.round(a / texel) * texel - a).addScaledVector(su, Math.round(b / texel) * texel - b);
    S.sun.target.position.copy(sv);
    S.sun.position.copy(sv).addScaledVector(lightDir, 700);
  }

  function render() {
    place(game);
    bounds();
    cam.position.set(rig.px, rig.py, rig.pz);
    cam.updateMatrixWorld();
    const d = game.phase === 'playing' || game.replay ? dt : 0;
    if ((spiceIn -= dt) <= 0) (spiceIn = 2), ground.refreshSpice();
    // Fog of war.
    const fog = D.Map.fogVisible(game) && game.fog && game.fog[D.Game.me(game)];
    fogIn -= dt;
    if (fogKey !== fog || (fog && fogIn <= 0 && game._fogDrawDirty !== false)) {
      if (fog) D.Renderer.drawFog(game);
      ground.setFog(fog || null);
      fogKey = fog; fogIn = 0.2;
    }
    own(() => {
      D.CmdWorms.sync({ game, ground, fx: S.fx, inView: api.inView, seen: wormSeen }, d); // real time, like the dust it raises
      D.FP.command.sync(d, game.phase === 'playing' ? alpha : 1);
      D.CmdUnits.end(d);
    });
    syncGhost();
    syncRings();
    placeSun();
    S.grade.uniforms.time.value = 0;
    S.grade.uniforms.hurt.value = 0;
    S.composer.render(d);
    frames++;
    if (!loadMs) loadMs = performance.now() - started;
    // Trade resolution for frame rate if the machine struggles.
    if (frames > 120 && quality > 0.7) {
      slow = dt > 1 / 32 ? slow + dt : Math.max(0, slow - dt * 0.5);
      if (slow > 4) (quality -= 0.15), (slow = 0), resize(vw, vh), (frames = 1);
    }
  }

  // ---------- overlay ----------
  function quad(ctx, x0, z0, x1, z1, y) {
    const P = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => proj(x, y == null ? ground.heightAt(x, z) : y, z));
    ctx.beginPath();
    P.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  }
  function overlay(ctx) {
    ctx.clearRect(0, 0, vw, vh);
    const R = D.Renderer, me = D.Game.me(game);
    const playing = game.phase === 'playing';
    if (game.placement && playing && D.config.buildings[game.placement.type]) {
      const p = game.placement, def = D.config.buildings[p.type];
      const ok = D.Map.canPlace(game, p.type, p.tileX, p.tileY, me);
      ctx.lineWidth = 1;
      for (let j = 0; j < def.tileH; j++) for (let i = 0; i < def.tileW; i++) {
        const tx = p.tileX + i, ty = p.tileY + j;
        const good = D.Map.isBuildableTerrain(game.map, tx, ty) && (p.type === 'concrete' || D.Map.isWalkable(game.map, tx, ty));
        quad(ctx, tx * T, ty * T, tx * T + T, ty * T + T, ghost ? ghost.o.position.y : null);
        ctx.fillStyle = good ? 'rgba(90,200,120,0.22)' : 'rgba(230,50,40,0.35)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.stroke();
      }
      quad(ctx, p.tileX * T, p.tileY * T, (p.tileX + def.tileW) * T, (p.tileY + def.tileH) * T, ghost ? ghost.o.position.y : null);
      ctx.strokeStyle = ok ? '#5aa8ff' : '#ff5040';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (game.hoverTile && playing) {
      const { tx, ty } = game.hoverTile;
      quad(ctx, tx * T, ty * T, tx * T + T, ty * T + T);
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    for (const b of game.buildings) {
      if (b.type === 'concrete') continue;
      const sel = game.selection.ids.includes(b.id);
      if (sel && R.shouldDrawBuilding(game, b)) {
        const v = S.buildings.get(b.id);
        const y = v ? v.obj.position.y + 0.8 : null;
        quad(ctx, b.tileX * T, b.tileY * T, (b.tileX + b.tileW) * T, (b.tileY + b.tileH) * T, y);
        ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 4; ctx.stroke();
        ctx.strokeStyle = '#9dffa8'; ctx.lineWidth = 2; ctx.stroke();
      }
      R.drawBuilding(game, b);
    }
    for (const u of game.units) if (R.shouldDrawUnit(game, u)) R.drawUnit(game, u);
    if (game.selection.box) {
      const b = game.selection.box;
      ctx.fillStyle = 'rgba(160,255,170,0.08)';
      ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(b.x0 + 0.5, b.y0 + 0.5, b.x1 - b.x0, b.y1 - b.y0);
      ctx.setLineDash([]);
    }
  }

  const tmpS = {};
  function unitScreen(u, out) {
    const v = S.units.get(u.id);
    if (!v || !v.obj.visible) return null;
    const p = v.obj.position;
    const lift = v.info.infantry ? 3.5 : v.info.height * 0.5;
    const s = v.shift || [0, 0, 0];
    proj(p.x + s[0], p.y + s[1] + lift, p.z + s[2], out);
    out.r = radiusOf(v) * out.k;
    return out;
  }

  D.Command = {
    active: () => on && !!game && game.map === groundMap && !D.FP.isActive(),
    tick(d, a) { dt = d; alpha = a; },

    /** Draw the frame. False hands it to the 2D renderer. */
    present(g, ctx, w, h) {
      if (!allowed(g)) {
        if (on) D.Command.release();
        return false;
      }
      game = g;
      if (state === 'idle') start();
      if (state === 'off') return false;
      if (state === 'loading') {
        ctx.fillStyle = '#0d0a07';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#c9a86a';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Surveying the desert…', w / 2, h / 2);
        ctx.textAlign = 'start';
        return true;
      }
      try {
        if (on && groundMap !== g.map) D.Command.release();
        if (!on) { vw = w; vh = h; take(); }
        if (vw !== w || vh !== h) resize(w, h);
        D.Command.clamp(g);
        render();
        overlay(ctx);
        if ((mmIn -= dt) <= 0 || g.selection.box) {
          mmIn = 0.1;
          // The minimap borrows the 2D terrain picture; refresh it rarely.
          if (g.map.terrainDirty && (mmSlow -= 0.1) <= 0) (mmSlow = 15), D.Renderer.rebuildTerrain(g);
          D.Renderer.drawMinimap(g);
        }
      } catch (e) {
        console.error(e);
        fail(e);
        return false;
      }
      return true;
    },

    /** Give the scene back to the first-person view. */
    release() {
      if (!on) return;
      on = false;
      S.scene.remove(ground.group, layer);
      D.CmdUnits.group().visible = false;
      D.CmdWorms.clear(ground);
      D.FP.command.drop();
      S.fx.setOverhead(false);
      S.pass.camera = S.camera;
      S.ao.enabled = saved.ao;
      S.backdrop.sky.visible = S.backdrop.horizon.visible = true;
      const sc = S.sun.shadow.camera;
      sc.left = sc.bottom = -80; sc.right = sc.top = 80; sc.near = 10; sc.far = 500;
      sc.updateProjectionMatrix();
      S.sun.shadow.bias = saved.bias;
      S.sun.shadow.normalBias = saved.nb;
      setShadowSize(2048);
      S.grade.uniforms.sharpen.value = saved.sharp;
      S.renderer.setPixelRatio(saved.pr);
      S.canvas.removeEventListener('webglcontextlost', lost);
      S.canvas.classList.remove('cmd-canvas');
      document.getElementById('fp-view').prepend(S.canvas);
      document.getElementById('game-wrap').classList.remove('cmd-live');
    },

    toScreen(g, x, y) {
      place(g);
      const p = proj(x * T, ground.heightAt(x * T, y * T), y * T);
      return { x: p.x, y: p.y };
    },
    toWorld(g, sx, sy) {
      place(g);
      const p = pickGround(sx, sy);
      return { x: p.x / T, y: p.z / T };
    },
    footprint(g) {
      place(g);
      return [[0, 0], [vw, 0], [vw, vh], [0, vh]].map(([x, y]) => { const p = unproj(x, y, 0); return { x: p.x / T, y: p.z / T }; });
    },
    /** Keep the visible ground over the map; game.camera keeps its usual meaning. */
    clamp(g) {
      const ts = D.config.TILE_SIZE;
      place(g);
      const top = rig.cz - unproj(vw / 2, 0, 0).z, bot = unproj(vw / 2, vh, 0).z - rig.cz, side = unproj(vw, vh, 0).x - rig.cx;
      const f = ts / T, W = g.map.width * ts, H = g.map.height * ts;
      const fit = (c, lo, hi, size) => (lo > hi ? size / 2 : Math.max(lo, Math.min(hi, c)));
      const slack = 3 * ts * Math.max(0, 1 - rig.zoom);
      g.camera.x = fit(g.camera.x + vw / 2, side * f - slack, W - side * f + slack, W) - vw / 2;
      g.camera.y = fit(g.camera.y + vh / 2, top * f - slack * 2, H - bot * f + slack, H) - vh / 2;
    },

    unitAt(g, u) {
      if (!unitScreen(u, tmpS)) return null;
      const man = S.units.get(u.id).info.infantry;
      return { x: tmpS.x, y: tmpS.y, size: man ? Math.max(26, tmpS.r * 2.3) : Math.max(18, Math.min(34, tmpS.r * 1.5)) };
    },
    shown(u) {
      const v = on && S.units.get(u.id);
      return v && v.obj.visible ? { x: v.obj.position.x / T, y: v.obj.position.z / T } : u;
    },
    buildingBox(g, b) {
      const v = S.buildings.get(b.id);
      if (!v || !v.obj.visible) return null;
      const y = v.obj.position.y, hgt = Math.min(8, v.info.height || 5) * v.obj.scale.y;
      const a = proj((b.tileX + 0.2) * T, y + hgt, (b.tileY + 0.3) * T), c = proj((b.tileX + b.tileW - 0.2) * T, y, (b.tileY + b.tileH) * T);
      return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
    },
    inBox(g, u, box) {
      if (!unitScreen(u, tmpS)) return false;
      return tmpS.x >= box.x0 && tmpS.x <= box.x1 && tmpS.y >= box.y0 && tmpS.y <= box.y1;
    },
    pick(g, sx, sy) {
      place(g);
      let best = null, bd = 1;
      for (const u of g.units) {
        if (!unitScreen(u, tmpS) || !D.Renderer.shouldDrawUnit(g, u)) continue;
        const p = S.units.get(u.id).obj.position, r = Math.max(14, tmpS.r + 2);
        const d1 = Math.hypot(tmpS.x - sx, tmpS.y - sy);
        proj(p.x, p.y, p.z, tmpS);
        const d = Math.min(d1, Math.hypot(tmpS.x - sx, tmpS.y - sy)) / r;
        if (d < bd) (bd = d), (best = u);
      }
      if (best) return { kind: 'unit', entity: best };
      // Buildings: test the footprint, then the body standing on it, nearest first.
      let front = -1;
      for (const b of g.buildings) {
        if (b.type === 'concrete' || !D.Renderer.shouldDrawBuilding(g, b)) continue;
        const v = S.buildings.get(b.id);
        if (!v) continue;
        const hgt = Math.min(7, (v.info.height || 5) * v.obj.scale.y);
        for (let i = 0; i <= 3; i++) {
          const p = unproj(sx, sy, v.obj.position.y + (hgt * i) / 3), inset = i ? 0.15 : 0;
          const x = p.x / T, y = p.z / T, mx = b.tileW * inset, my = b.tileH * inset;
          if (x >= b.tileX + mx && y >= b.tileY + my && x < b.tileX + b.tileW - mx && y < b.tileY + b.tileH - my) {
            if (b.tileY + b.tileH > front) (front = b.tileY + b.tileH), (best = b);
            break;
          }
        }
      }
      return best ? { kind: 'building', entity: best } : null;
    },
    zoom(z) {
      rig.zoom = Math.max(0.75, Math.min(2.2, z));
      if (on) lens();
      return rig.zoom;
    },
    debug: () => ({ state, on, frames, loadMs, ground, rig, S, quality, cam }),
  };

  // Wheel zoom, anchored at the centre.
  let want = 1;
  window.addEventListener('wheel', (e) => {
    if (!on || !e.target || e.target.id !== 'game-canvas') return;
    e.preventDefault();
    want = D.Command.zoom(want * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  D.Renderer.proposalReady = (g) => !allowed(g) || (state === 'loaded' && on && frames > 2);
})(typeof window !== 'undefined' ? window : globalThis);
