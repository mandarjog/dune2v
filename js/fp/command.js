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
    D.Command.lend(game.map);
    const ride = Object.assign({}, ground, { heightAt: ground.rideAt || ground.heightAt });
    S = D.FP.command.take(api, ride);
    THREE = S.THREE;
    if (!cam) own(build);
    D.CmdWorms.init(THREE, layer);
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
    if (D.CmdRuins) {
      ruinCtx = { game, parent: layer, ground: ground.heightAt, fx: S.fx, inView: api.inView, seen: (x, z, e) => e.owner === D.Game.me(game) || api.sees(x, z, x / T, z / T) };
      D.CmdRuins.resume(ruinCtx);
    }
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
  let ruinCtx = null;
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
    /** A building left the game. */
    fall: (v) => !!ruinCtx && D.CmdRuins.fall(THREE, ruinCtx, v),
    blast: (e) => !!ruinCtx && D.CmdRuins.blast(e),
    /** A unit left the game. */
    gone(v) {
      D.CmdWorms.swallow(game, v);
    },
    pace() {
      return game.replay ? 1 : Math.max(0.25, Math.min(3, Number(game.speedMult) || 1));
    },
    building(b, v, d) {
      if ((v.site || b.buildProgress < 1) && D.FPSite && D.FPSite.overhead(THREE, b, v, d, rig.zoom, S.fx)) v.obj.scale.y = 1;
      D.Command.smoke(game, S.fx, b, v, d);
      if (ruinCtx) D.CmdRuins.ready(THREE, b, v);
    },
    /** The mood's light, raised and steadied so the map stays readable from above. */
    light(s, d) {
      const { mood: m, k } = D.FP.command.mood();
      const L = (a, b) => a + (b - a) * k;
      const el = (L(30, 42) * Math.PI) / 180, az = (L(235, 160) * Math.PI) / 180;
      lightDir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
      const st = s.storm, smog = S.fx.smog;
      if (S.fx !== noFx) D.CmdUnits.setMurk(st || 0);
      sunC[0] = L(1, 0.9); sunC[1] = L(0.78, 0.92); sunC[2] = L(0.58, 0.97);
      S.sun.color.setRGB(sunC[0], sunC[1], sunC[2]);
      S.sun.intensity = L(3.3, 1.9) * (1 - st * 0.6) * (1 - smog * 0.1);
      S.hemi.color.setRGB(...m.hemiSky);
      S.hemi.intensity = L(0.75, 0.95) * (1 + st * 0.2);
      S.scene.environmentIntensity = L(0.8, 0.9) * (1 - st * 0.3);
      S.renderer.toneMappingExposure = L(1.05, 1.15);
      // Haze is measured from the eye, so scale it with the stand-off distance.
      D.FPRain.shade(s, S.lit || (S.lit = D.FPRain.lights(THREE, S.sun, S.hemi, S.scene)), 0.75, 0.8);
      const amt = 0.03 + s.wind * 0.06 + smog * 0.04 + st * 0.25 + (s.rain || 0) * 0.1;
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
      if (D.FPSite) D.FPSite.frame();
      D.CmdUnits.tend(D.FP.command.handles().remains, S.fx, d);
      D.FP.command.sync(d, game.phase === 'playing' ? alpha : 1);
      if (ruinCtx) D.CmdRuins.update(d);
      D.CmdUnits.end(d);
    });
    syncGhost();
    syncRings();
    placeSun();
    survey();
    S.grade.uniforms.time.value = 0;
    S.grade.uniforms.hurt.value = 0;
    if (D.FPTankAhead) D.FPTankAhead.prepareLookups(S, game);
    S.composer.render(d);
    frames++;
    const fly0 = frames > 2 && D.FPTankAhead ? performance.now() : 0;
    if (frames === 2 && D.Flyover) D.Flyover.warm(S, game);
    else if (frames > 2 && D.Flyover && D.Flyover.tend) D.Flyover.tend(S, game);
    if (fly0) D.FPTankAhead.tend(S, game, frames, performance.now() - fly0);
    if (frames === 3 && D.FP.command.later) D.FP.command.later({ over: ground, extra: rings });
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
  function overlay(ctx, bare) {
    if (!bare) ctx.clearRect(0, 0, vw, vh);
    const R = D.Renderer, me = D.Game.me(game);
    const playing = game.phase === 'playing' && !bare;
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
    gauges(ctx, me, bare);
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

  // ---------- unit gauges: health, with the magazine beneath ----------
  const inks = new Map();
  function ink(r) {
    const C = D.config.colors, fill = r > 0.6 ? C.hpOk : r > 0.3 ? C.hpMid : C.hpLow;
    let k = inks.get(fill);
    if (!k) inks.set(fill, (k = { fill, top: '#' + new THREE.Color(fill).lerp(new THREE.Color(1, 1, 1), 0.2).getHexString() }));
    return k;
  }
  const chosen = new Set();
  const gS = {}, later = [], GS = { dpr: 1, grow: 1, h: 3, mag: 2, rim: 1 };
  const snap = (a) => Math.round(a * GS.dpr) / GS.dpr;
  function gauges(ctx, me, bare) {
    const R = D.Renderer, mags = !!(D.config.features && D.config.features.recharge);
    chosen.clear();
    for (const id of game.selection.ids) chosen.add(id);
    GS.dpr = ctx.getTransform ? ctx.getTransform().a || 1 : 1;
    // The tactical window is shown small, so its gauges are drawn heavier.
    GS.grow = bare ? 1.6 : 1;
    GS.h = bare ? 5 : rig.zoom > 1.6 ? 4 : 3;
    GS.mag = bare ? 2.5 : rig.zoom > 1.6 ? 2 : 1.5;
    GS.rim = bare ? 1.5 : 1;
    // A handful of chosen units always show their state; a whole army only where it is hurt.
    const few = chosen.size <= 6;
    later.length = 0;
    for (const u of game.units) {
      const sel = u.selected || chosen.has(u.id), bar = u.hp < u.hpMax || (sel && few);
      const W = mags && u.weapon && u.weapon.ammoMax > 0 ? u.weapon : null;
      let ammoA = 0;
      if (W) {
        const left = (W.ammo || 0) / W.ammoMax;
        if (sel && few) ammoA = 1;
        else if (sel) ammoA = Math.max(0, Math.min(1, (W.ammoMax - W.ammo) * 1.5));
        // Unchosen: ours once a good part is spent, theirs only when nearly dry.
        else if (u.owner === me) ammoA = Math.max(0, Math.min(1, (0.75 - left) * 6)) * 0.8;
        else ammoA = Math.max(0, Math.min(1, (0.3 - left) * 8)) * 0.6;
      }
      const odd = u.stuck || u._repairing || (sel && u.order && u.order.type === 'attack-ground');
      if (!bar && ammoA <= 0 && !odd) continue;
      if (!unitScreen(u, gS) || gS.x < -64 || gS.y < -64 || gS.x > vw + 64 || gS.y > vh + 64) continue;
      if (!R.shouldDrawUnit(game, u)) continue;
      if (odd) R.drawUnit(game, u);
      if (!bar && ammoA <= 0) continue;
      const v = S.units.get(u.id);
      if (sel) { later.push(u, v, ammoA, bar); continue; }
      gauge(ctx, u, v, bar, ammoA, false);
    }
    // Chosen units' gauges sit on top of the rest.
    for (let i = 0; i < later.length; i += 4) gauge(ctx, later[i], later[i + 1], later[i + 3], later[i + 2], true);
    later.length = 0;
    ctx.globalAlpha = 1;
  }
  function gauge(ctx, u, v, bar, ammoA, sel) {
    const p = v.obj.position, s = v.shift, man = v.info.infantry;
    const x0 = p.x + (s ? s[0] : 0), y0 = p.y + (s ? s[1] : 0), z0 = p.z + (s ? s[2] : 0);
    const { grow, h, mag, rim } = GS;
    // Above the far top edge of the unit, whatever way it faces.
    if (man) proj(x0, y0 + 6.2, z0 - 3.4, gS);
    else proj(x0, y0 + v.info.height, z0 - v.info.len * 0.3, gS);
    const span = (man ? 6.5 : Math.max(6, v.info.len * 0.8)) * gS.k;
    const w = Math.round(Math.max(16 * grow, Math.min(40 * grow, span * (grow > 1 ? 1.3 : 1))) / 2) * 2;
    const total = (bar ? h : 0) + (ammoA > 0 ? mag + (bar ? rim : 0) : 0);
    const x = snap(gS.x - w / 2), y = snap(gS.y - total - grow);
    let row = y;
    if (bar) {
      const r = Math.max(0, Math.min(1, u.hp / u.hpMax)), k = ink(r), f = Math.max(rim * 2, snap(w * r));
      ctx.globalAlpha = sel || r < 0.5 ? 1 : 0.92;
      ctx.fillStyle = 'rgba(12,10,8,0.78)';
      ctx.fillRect(x - rim, y - rim, w + rim * 2, h + rim * 2);
      ctx.fillStyle = k.fill;
      ctx.fillRect(x, y, f, h);
      ctx.fillStyle = k.top;
      ctx.fillRect(x, y, f, rim);
      if (w >= 24) {
        ctx.fillStyle = 'rgba(12,10,8,0.4)';
        for (let i = 1; i < 4; i++) ctx.fillRect(snap(x + (w * i) / 4), y, rim, h);
      }
      row = y + h + rim;
    }
    if (ammoA > 0) {
      const W = u.weapon, n = Math.max(1, Math.min(8, W.ammoMax | 0)), am = Math.max(0, W.ammo || 0);
      ctx.globalAlpha = ammoA;
      ctx.fillStyle = bar ? 'rgba(12,10,8,0.7)' : 'rgba(12,10,8,0.5)';
      ctx.fillRect(x - rim, row - (bar ? 0 : rim), w + rim * 2, mag + (bar ? rim : rim * 2));
      ctx.fillStyle = '#dcc08a';
      const step = (w + rim) / n, full = Math.min(n, Math.floor(am));
      for (let i = 0; i < full; i++) {
        const a = snap(x + i * step), b = i === n - 1 ? x + w : snap(x + (i + 1) * step) - rim;
        ctx.fillRect(a, row, b - a, mag);
      }
      if (full < n && am > full) {
        const a = snap(x + full * step), b = full === n - 1 ? x + w : snap(x + (full + 1) * step) - rim;
        ctx.globalAlpha = ammoA * 0.45;
        ctx.fillRect(a, row, (b - a) * (am - full), mag);
      }
    }
    ctx.globalAlpha = 1;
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

  // ---------- a window onto this view while another view has the screen ----------
  let inset = null, insetting = false, insetOff = false;
  const quiet = { heave() {}, churn() {}, dustColor: null };

  function makeInset(H) {
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x000000, 0);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0.5);
    const sun = new THREE.DirectionalLight(0xffffff, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.35;
    sun.shadow.radius = H.sun.shadow.radius;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 1400;
    scene.add(hemi, sun, sun.target);
    // The same set of lamps as the main scene, so both share compiled shaders.
    const lamps = H.scene.children.filter((o) => o.isPointLight).map((src) => {
      const l = new THREE.PointLight(src.color, 0, 80, src.decay);
      scene.add(l);
      return [src, l];
    });
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    // Tone mapping, output encoding and the usual grade in one pass. three.js supplies toneMapping().
    const G = H.grade, U = { tDiffuse: { value: rt.texture }, time: { value: 0 }, hurt: { value: 0 }, texel: { value: new THREE.Vector2() }, sharpen: { value: 0.5 }, vignette: { value: 1 } };
    for (const k of ['shadowTint', 'lightTint', 'sat', 'contrast']) U[k] = G.uniforms[k];
    const head = `vec3 shown(vec2 q){
        vec3 c = clamp(toneMapping(texture2D(tDiffuse, q).rgb), 0.0, 1.0);
        return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      }
      void main(){`;
    const frag = G.material.fragmentShader.replace(/texture2D\(tDiffuse, (vUv[^;]*?)\)\.rgb/g, 'shown($1)').replace('void main(){', 'uniform float vignette;\n      ' + head).replace('float r = dot(c, c);', 'float r = dot(c, c) * vignette;');
    const post = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: U, vertexShader: G.material.vertexShader, fragmentShader: frag, depthTest: false, depthWrite: false, blending: THREE.NoBlending }));
    post.frustumCulled = false;
    const handles = {
      THREE, scene, sun, hemi, renderer: H.renderer, fx: H.fx, breeze: H.breeze,
      weather: { setLight() {}, overhead() {} }, units: new Map(), buildings: new Map(), src: H,
    };
    return { rt, post, lamps, S: handles, w: 0, h: 0, wrecks: new Map(), live: false };
  }

  function standIn(u) {
    const obj = D.CmdUnits.unit(u.type, u.owner);
    obj.rotation.order = 'YXZ';
    let info = obj.userData;
    const k = D.CmdUnits.scale({ obj, info });
    info = Object.assign({}, info, { radius: info.radius * k, height: info.height * k, len: info.len * k, half: (info.half || 0) * k });
    return { u, obj, info, parts: D.FPModels.parts(obj), x: null, z: null };
  }

  function fillUnits(d) {
    const F = D.FPFrame, M = S.units, src = S.src.units, seen = new Set();
    const at = ground.rideAt;
    rings.count = 0;
    rings.visible = false;
    for (const u of game.units) {
      seen.add(u.id);
      let v = M.get(u.id);
      let x = F.toWorldX(u.x), z = F.toWorldZ(u.y);
      if (!api.inView(x, z, 25) || !D.Renderer.shouldDrawUnit(game, u)) {
        if (v) (v.obj.visible = false), (v.x = null);
        continue;
      }
      if (!v) M.set(u.id, (v = standIn(u)));
      v.u = u;
      // Follow the hull as the other view moves it.
      const o = src.get(u.id), tracked = o && (o.obj.visible || o.drive);
      let hull = u.facing || 0, aim = hull;
      const gh = tracked && o.drive && D.AirRollout ? D.AirRollout.inset(u) : null;
      if (gh) { if (!gh.away) { x = gh.drive.x; z = gh.drive.z; hull = gh.hull; aim = gh.aim; } }
      else if (tracked) {
        x = o.drive ? o.drive.x : o.obj.position.x;
        z = o.drive ? o.drive.z : o.obj.position.z;
        hull = o.hull; aim = o.aim;
      }
      const ob = v.obj, dir = F.dir(hull);
      const mps = v.x == null || d <= 0 ? 0 : Math.hypot(x - v.x, z - v.z) / d;
      v.x = x; v.z = z;
      ob.visible = true;
      ob.position.set(x, at(x, z), z);
      ob.rotation.y = F.yaw(hull);
      if (v.info.infantry) {
        const fighting = !!(u.order && (u.order.type === 'attack' || u.order.type === 'attack-ground'));
        D.CmdUnits.animate(v, d, mps, fighting);
      } else {
        // Pitch and roll from the ground under the hull; right of travel is (-dir.z, dir.x).
        const l = v.info.len / 2, w = l / 2;
        ob.rotation.x = Math.atan2(at(x + dir.x * l, z + dir.z * l) - at(x - dir.x * l, z - dir.z * l), 2 * l);
        ob.rotation.z = Math.atan2(at(x - dir.z * w, z + dir.x * w) - at(x + dir.z * w, z - dir.x * w), 2 * w) + (D.Combat.isImmobile(u) ? (u.id % 2 ? 0.06 : -0.06) : 0);
        if (v.parts.mounts) D.FPWW1.aim(v.parts.mounts, F.angleDiff(ob.rotation.y, F.yaw(aim)), (o && o.kick) || 0, null);
        v.flag = gh && gh.flag != null ? gh.flag : o && o.flag != null ? o.flag : F.facingFromDir(S.breeze.x, S.breeze.z);
      }
      D.CmdUnits.draw(v, d);
    }
    for (const [id, v] of M) if (!seen.has(id)) {
      if (!S.shared) D.CmdWorms.swallow(game, v);
      M.delete(id);
    }
    const left = new Set();
    for (const r of D.AirRollout ? D.AirRollout.insetLeft(S.src.remains) : S.src.remains) {
      const gw = D.AirRollout ? D.AirRollout.insetWreck(r) : null, p = gw || r.v.obj.position;
      if (!r.v.u || !api.inView(p.x, p.z, 20)) continue;
      left.add(r);
      let v = inset.wrecks.get(r);
      if (!v) {
        v = standIn(r.v.u);
        v.u = null;
        D.CmdUnits.wreck(v);
        if (r.man) v.obj.crowd.dead = r.age;
        inset.wrecks.set(r, v);
      }
      v.obj.rotation.copy(r.v.obj.rotation);
      if (gw) v.obj.rotation.y = F.yaw(gw.hull);
      v.obj.position.set(p.x, at(p.x, p.z) - r.sink * (r.man ? 3 : v.info.height * 1.2) - (r.man ? 0 : v.info.height * 0.12), p.z);
      D.CmdUnits.follow(v, r);
      D.CmdUnits.draw(v, d);
    }
    for (const r of inset.wrecks.keys()) if (!left.has(r)) inset.wrecks.delete(r);
  }

  function seat(b) {
    const c = D.Entities.buildingCenter(b), x = c.x * T, z = c.y * T, hx = (b.tileW * T) / 2, hz = (b.tileH * T) / 2;
    let top = -Infinity;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) top = Math.max(top, ground.rideAt(x + (i / 2) * hx * 0.95, z + (j / 2) * hz * 0.95));
    ground.clearStones(x, z, hx, hz);
    return b.type === 'concrete' ? top - 0.3 : Math.min(top, D.CmdTerrain.SHELF + 0.4) - 0.5;
  }

  function drawInset(ctx, w, h, d) {
    survey();
    const H = S.src, r = H.renderer, I = inset;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    const size = r.getSize(I.size || (I.size = new THREE.Vector2())), mr = r.getPixelRatio();
    // The picture passes through a corner of the main canvas, so it can be no larger.
    const fit = Math.min(pr, (size.x * mr) / w, (size.y * mr) / h);
    const pw = Math.max(16, Math.floor(w * fit)), ph = Math.max(16, Math.floor(h * fit));
    if (I.w !== pw || I.h !== ph) {
      (I.w = pw), (I.h = ph);
      I.rt.setSize(pw, ph);
      I.post.material.uniforms.texel.value.set(1 / pw, 1 / ph);
    }
    vw = w; vh = h;
    D.Command.clamp(game);
    cam.aspect = w / h;
    place(game);
    cam.near = rig.dist * 0.255;
    cam.far = rig.dist * 1.9;
    cam.updateProjectionMatrix();
    cam.position.set(rig.px, rig.py, rig.pz);
    cam.updateMatrixWorld();
    bounds();
    const R = (rig.R = Math.ceil(Math.hypot((rig.x1 - rig.x0) / 2, (rig.z1 - rig.z0) / 2) / 20) * 20);
    const sc = S.sun.shadow.camera;
    if (sc.right !== R) (sc.left = sc.bottom = -R), (sc.right = sc.top = R), sc.updateProjectionMatrix();

    if ((spiceIn -= d) <= 0) (spiceIn = 3), ground.refreshSpice();
    const fog = D.Map.fogVisible(game) && game.fog && game.fog[D.Game.me(game)];
    fogIn -= d;
    if (fogKey !== fog || (fog && fogIn <= 0 && game._fogDrawDirty !== false)) {
      if (fog) D.Renderer.drawFog(game);
      ground.setFog(fog || null);
      fogKey = fog; fogIn = 0.2;
    }

    const scene = S.scene, moved = [], exposure = r.toneMappingExposure, target = r.getRenderTarget();
    const take = (o) => {
      moved.push([o, o.parent, o.visible]);
      scene.add(o);
      o.visible = true;
    };
    const built = [];
    let air = null, look = null;
    S.shared = !!(D.Flyover && D.Flyover.flying && D.Flyover.flying());
    try {
      scene.environment = H.scene.environment;
      scene.fog.color.copy(H.scene.fog.color);
      S.hemi.groundColor.copy(H.hemi.groundColor);
      const lift = S.shared ? 0 : ground.heightAt(rig.cx, rig.cz) - H.terrain.heightAt(rig.cx, rig.cz);
      air = S.shared ? D.Flyover.undress() : null;
      take(ground.group);
      api.light(D.Weather.forGame(game), 0);
      placeSun();
      look = H.fx.overheadLook(cam, scene.fog.density, lift, S.shared, ph, FOV);
      for (const [a, b] of I.lamps) (b.position.copy(a.position), (b.position.y += lift), (b.intensity = a.intensity * 2.5), b.color.copy(a.color));
      take(H.fx.group);
      H.fx.setLight(lightDir, sunC, S.sun.intensity, D.FP.command.mood().mood.hemiSky);
      look.ready();
      take(D.CmdUnits.group());
      S.buildings.clear();
      for (const b of game.buildings) {
        const o = H.buildings.get(b.id);
        if (!o) continue;
        const p = o.obj.position;
        if (!api.inView(p.x, p.z, 50) || !D.Renderer.shouldDrawBuilding(game, b)) continue;
        if (o.seatOn !== ground) (o.seat = seat(b)), (o.seatOn = ground);
        built.push([o, p.y, o.obj.scale.y, o.shadow]);
        p.y = o.seat;
        o.obj.scale.y = Math.max(0.08, b.buildProgress);
        if (!o.shadow) H.shadow(o, true);
        take(o.obj);
        if (o.site && b.buildProgress < 1) (D.FPSite.aloft(o), (o.obj.scale.y = 1));
        S.buildings.set(b.id, o);
      }
      own(() => D.CmdUnits.asCommand(() => {
        if (air) take(air.worms);
        else {
          if (ghost) ghost.o.visible = false;
          if (D.CmdRuins) D.CmdRuins.tend(game);
          take(layer);
          quiet.dustColor = H.fx.dustColor;
          D.CmdWorms.init(THREE, layer);
          D.CmdWorms.sync({ game, ground, fx: quiet, inView: api.inView, seen: wormSeen }, d);
        }
        fillUnits(d);
        D.CmdUnits.end(d);
        r.setRenderTarget(I.rt);
        r.render(scene, cam);
      }));
      // Carry the frame across through the main canvas, which is redrawn straight after.
      const vp = r.getViewport(I.vp || (I.vp = new THREE.Vector4()));
      r.setViewport(0, 0, pw / mr, ph / mr);
      r.setRenderTarget(null);
      r.render(I.post, I.flat || (I.flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)));
      r.setViewport(vp);
      ctx.drawImage(r.domElement, 0, r.domElement.height - ph, pw, ph, 0, 0, w, h);
      overlay(ctx, true);
      if ((mmIn -= d) <= 0) {
        mmIn = 0.1;
        drawMinimap();
      }
    } finally {
      r.toneMappingExposure = exposure;
      r.setRenderTarget(target);
      for (const [o, y, s, sh] of built) (o.obj.position.y = y), (o.obj.scale.y = s), sh || H.shadow(o, false);
      for (const [o, par, vis] of moved) (par ? par.add(o) : scene.remove(o)), (o.visible = vis);
      if (ghost) ghost.o.visible = true;
      if (look) look.done();
      if (air) air.done();
      D.CmdUnits.end(0);
    }
  }

  // ---------- the whole terrain from straight above, for the minimap ----------
  const ATLAS = 400, ATLAS_FADE = 800;
  let atlas = null, atlasOff = false;
  const noFx = { smog: 0, setLight() {} };

  function makeAtlas() {
    const sheet = () => {
      const c = document.createElement('canvas');
      c.width = c.height = ATLAS;
      return c;
    };
    const a = {
      S: Object.assign({}, inset.S, { fx: noFx }),
      rt: new THREE.WebGLRenderTarget(ATLAS, ATLAS, { type: THREE.HalfFloatType, samples: 4 }),
      cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 10, 1200),
      image: sheet(), prev: sheet(), ground: null, at: 0, next: 0,
      fade: () => (a.fading ? Math.min(1, (performance.now() - a.at) / ATLAS_FADE) : 1),
    };
    return a;
  }
  /** Has v moved far enough from was, or settled at either end? */
  const drifted = (was, v, step) => v !== was && (Math.abs(v - was) >= step || v === 0 || v === 1);

  /** Repaint the minimap's terrain when spice, sky or storm have changed. Call before the frame is drawn. */
  function survey() {
    if (atlasOff) return;
    const now = performance.now();
    const fresh = !atlas || atlas.ground !== ground;
    if (!fresh && now < atlas.next) return;
    const k = D.FP.command.mood().k, storm = D.Weather.forGame(game).storm;
    let spice = 0;
    for (let i = 0; i < game.map.spiceAmount.length; i++) spice += game.map.spiceAmount[i];
    if (!fresh) {
      const worn = now - atlas.at > 4000 && Math.abs(spice - atlas.spice) >= 600;
      if (!worn && !drifted(atlas.k, k, 0.08) && !drifted(atlas.storm, storm, 0.2)) {
        atlas.next = now + 250;
        return;
      }
    }
    try {
      own(() => {
        const H = D.FP.command.handles();
        if (!inset) inset = makeInset(H);
        if (!atlas) atlas = makeAtlas();
        atlas.fading = !fresh;
        if (!fresh) [atlas.prev, atlas.image] = [atlas.image, atlas.prev];
        ground.refreshSpice();
        drawAtlas(H, storm);
      });
      Object.assign(atlas, { ground, k, storm, spice, at: performance.now(), next: performance.now() + ATLAS_FADE });
      mmIn = 0;
    } catch (e) {
      console.error('3D minimap failed, using the 2D terrain', e);
      atlasOff = true;
      mmSlow = 0;
    }
  }

  function drawAtlas(H, storm) {
    const A = atlas, I = inset, r = H.renderer, F = D.FPFrame, keep = S, U = ground.U;
    const x0 = F.toWorldX(0), x1 = F.toWorldX(game.map.width), z0 = F.toWorldZ(0), z1 = F.toWorldZ(game.map.height);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, eye = A.cam;
    // Looking down from above with map north at the top: map x runs right, map y runs down.
    eye.left = x0 - cx; eye.right = x1 - cx; eye.top = cz - z0; eye.bottom = cz - z1;
    eye.updateProjectionMatrix();
    eye.position.set(cx, 600, cz);
    eye.up.set(0, 0, z0 - z1).normalize();
    eye.lookAt(cx, 0, cz);
    eye.updateMatrixWorld();

    S = A.S;
    const { scene, sun } = S, sc = sun.shadow.camera, post = I.post.material.uniforms;
    const was = {
      exposure: r.toneMappingExposure, target: r.getRenderTarget(), vp: r.getViewport(new THREE.Vector4()),
      fog: U.uFogOn.value, pits: U.uPits.value, sun: U.uSun.value.clone(), dir: lightDir.clone(), dist: rig.dist,
      parent: ground.group.parent, shown: ground.group.visible, far: sc.far, nb: sun.shadow.normalBias,
    };
    const air = D.Flyover && D.Flyover.undress ? D.Flyover.undress() : null;
    try {
      // Fog of war and worms are drawn over this picture.
      U.uFogOn.value = U.uPits.value = 0;
      scene.add(ground.group);
      ground.group.visible = true;
      scene.environment = H.scene.environment;
      scene.fog.color.copy(H.scene.fog.color);
      S.hemi.groundColor.copy(H.hemi.groundColor);
      for (const [, l] of I.lamps) l.intensity = 0;
      rig.dist = eye.position.y;
      api.light({ storm, wind: storm }, 0);
      // A storm shows here, but thin enough to read the map through.
      scene.fog.density *= 0.7;
      const R = Math.hypot(x1 - x0, z1 - z0) / 2 + 20;
      sc.left = sc.bottom = -R; sc.right = sc.top = R;
      sc.far = 2 * R + 400;
      sc.updateProjectionMatrix();
      sun.shadow.normalBias = Math.max(0.35, (2 * R) / sun.shadow.mapSize.x);
      sun.target.position.set(cx, 0, cz);
      sun.position.copy(sun.target.position).addScaledVector(lightDir, R + 200);
      r.setRenderTarget(A.rt);
      r.render(scene, eye);

      const n = Math.min(ATLAS, r.domElement.width, r.domElement.height), mr = r.getPixelRatio();
      post.tDiffuse.value = A.rt.texture;
      post.texel.value.set(1 / ATLAS, 1 / ATLAS);
      post.vignette.value = 0;
      r.setViewport(0, 0, n / mr, n / mr);
      r.setRenderTarget(null);
      r.render(I.post, I.flat || (I.flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)));
      A.image.getContext('2d').drawImage(r.domElement, 0, r.domElement.height - n, n, n, 0, 0, ATLAS, ATLAS);
    } finally {
      post.tDiffuse.value = I.rt.texture;
      post.texel.value.set(1 / (I.w || 1), 1 / (I.h || 1));
      post.vignette.value = 1;
      sc.far = was.far;
      sc.updateProjectionMatrix();
      sun.shadow.normalBias = was.nb;
      r.setViewport(was.vp);
      r.setRenderTarget(was.target);
      r.toneMappingExposure = was.exposure;
      was.parent ? was.parent.add(ground.group) : scene.remove(ground.group);
      ground.group.visible = was.shown;
      U.uFogOn.value = was.fog; U.uPits.value = was.pits;
      U.uSun.value.copy(was.sun);
      lightDir.copy(was.dir);
      rig.dist = was.dist;
      if (air) air.done();
      S = keep;
    }
  }

  function drawMinimap() {
    // Without a rendered terrain the minimap borrows the 2D picture; refresh that rarely.
    if (!D.Command.survey(game) && game.map.terrainDirty && (mmSlow -= 0.1) <= 0) (mmSlow = 15), D.Renderer.rebuildTerrain(game);
    D.Renderer.drawMinimap(game);
  }

  D.Command = {
    /**
     * Draw a window of this view, centred by game.camera, while the first-person view
     * runs. Must be called before that view fills its units or draws its frame.
     * Returns false when the classic map should be used instead.
     */
    inset(g, ctx, w, h, d) {
      if (insetOff || flag === '2d' || on || g.multiplayer || g.spectator) return false;
      if (state === 'idle') start();
      if (state !== 'loaded') return false;
      const keep = S, zoom = rig.zoom, H = D.FP.command.handles();
      try {
        game = g;
        D.Command.lend(g.map);
        if (!cam) {
          S = { scene: H.scene };
          own(build);
        }
        if (!inset) inset = own(() => makeInset(H));
        if (!inset.live) {
          inset.live = true;
          fogKey = undefined;
          mmIn = spiceIn = fogIn = 0;
        }
        inset.S.src = H;
        S = inset.S;
        rig.zoom = 1;
        insetting = true;
        drawInset(ctx, w, h, d);
        return true;
      } catch (e) {
        console.error('3D tactical map failed, using the 2D map', e);
        insetOff = true;
        S = keep;
        insetting = false;
        D.Command.endInset();
        return false;
      } finally {
        S = keep;
        rig.zoom = zoom;
        insetting = false;
      }
    },
    /** Where a unit is drawn in the window, in map tiles. */
    insetAt(u) {
      const v = inset && inset.S.units.get(u.id);
      return v && v.obj.visible ? { x: v.obj.position.x / T, y: v.obj.position.z / T } : u;
    },
    /** Run fn with the renderer's overlays and projections following the window. */
    within(fn) {
      const keep = S, zoom = rig.zoom;
      S = inset.S; rig.zoom = 1; insetting = true;
      try { fn(); } finally { S = keep; rig.zoom = zoom; insetting = false; }
    },
    endInset() {
      if (!inset || !inset.live) return;
      inset.live = false;
      inset.S.units.clear(); inset.S.buildings.clear(); inset.wrecks.clear();
      if (!inset.S.shared) {
        D.CmdWorms.clear(ground);
        D.CmdUnits.end(0);
      }
    },
    /** The one terrain built for this map, shared with the ornithopter's view. */
    lend(map) {
      if (groundMap !== map) {
        if (ground) ground.dispose();
        ground = D.CmdTerrain.build(THREE || (THREE = D.FP.debug().THREE), map);
        groundMap = map;
      }
      return ground;
    },
    reclaim() {
      if (layer) D.CmdWorms.init(THREE, layer);
    },
    smoke(game, fx, b, v, d) {
      if (b.buildProgress < 1 || b.type === 'concrete') return;
      v.emit = (v.emit == null ? Math.random() : v.emit) - d;
      if (v.emit > 0) return;
      const hurt = 1 - b.hp / b.hpMax, p = v.obj.position;
      if (hurt > 0.5) {
        v.emit = 0.35;
        const a = (b.id * 2.4) % 6.28;
        const at = D.FPScars && D.FPScars.vent(v, new THREE.Vector3());
        if (at) fx.burn(at.x, at.y, at.z, hurt > 0.7 ? 0.7 : 0.4);
        else fx.burn(p.x + Math.cos(a) * b.tileW * 2, p.y + (v.info.height || 5) * 0.6, p.z + Math.sin(a) * b.tileH * 2, hurt > 0.7 ? 0.7 : 0.4);
      } else if (v.info.smoke && v.info.smoke.length && (!game.power[b.owner] || game.power[b.owner].ratio >= 0.5)) {
        v.emit = b.type === 'barracks' ? 1.2 : 0.45;
        const s = v.info.smoke[0];
        fx.vent(p.x + s[0], p.y + s[1], p.z + s[2], b.type === 'barracks' ? 0.5 : 1);
      } else v.emit = 5;
    },
    /** The whole terrain seen from above for the minimap, when there is one. */
    survey: (g) => (!atlasOff && atlas && atlas.ground === ground && g.map === groundMap ? atlas : null),
    active: () => insetting || (on && !!game && game.map === groundMap && !D.FP.isActive()),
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
          drawMinimap();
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
      if (ruinCtx) (D.CmdRuins.park(), (ruinCtx = null));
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
      const y = v.obj.position.y, hgt = Math.min(8, v.info.height || 5) * (v.site ? D.FPSite.share(v) : v.obj.scale.y);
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
        const hgt = Math.min(7, (v.info.height || 5) * (v.site ? D.FPSite.share(v) : v.obj.scale.y));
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
    debug: () => ({ state, on, frames, loadMs, ground, rig, S, quality, cam, atlas }),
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
