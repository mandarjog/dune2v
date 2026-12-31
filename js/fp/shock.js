/* global Dune2 */
/**
 * Soldiers caught by a big blast in the tank view.
 *
 * Close to an exploding tank, a heavy shell or a collapsing building a man is knocked
 * off his feet, onto his back or his face, whichever way the blast throws him. A little
 * further off he dives away or staggers; further still he throws an arm up across his
 * face and turns from it. Each man answers in his own time. After a tank goes up the
 * men beside it run clear of the burning wreck and keep off it for a while.
 *
 * He moves in the state js/fp/idle.js uses for going round hulls, so gait, muzzle flash
 * and incoming shots follow him, and his pose is laid over whatever idle.js drew. After
 * each reaction he is left alone for some seconds, longer the more often he has been
 * hit, so that a barrage does not pin him. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // Reach in metres beyond `core`, the half size of what blew up. `big` blasts override a short rest.
  const KINDS = {
    tank: { core: 2.5, R: 16, big: 2, p: 1 },
    boom: { core: 1, R: 15, big: 2, p: 1 },
    building: { core: 12, R: 20, big: 1.5, p: 1 },
    heavy: { core: 0, R: 12, big: 1, p: 1 },
    shell: { core: 0, R: 9, big: 0.6, p: 0.9 },
  };
  const BURN = 9; // seconds a fresh wreck is kept clear of
  const CLEAR = 4.2; // metres from its hull
  const MOST = 26, MOST_DOWN = 12; // men reacting at once, and of them off their feet

  const hyp = (a, b) => Math.sqrt(a * a + b * b);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
  const ramp = (u, a, b) => ease((u - a) / (b - a));
  const bell = (u, a, b, c, d) => ramp(u, a, b) * (1 - ramp(u, c, d));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const toward = (x, to, d) => (x < to ? Math.min(to, x + d) : Math.max(to, x - d));
  let seed = 192192;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rr = (a, b) => a + (b - a) * rnd();

  const stats = { knock: 0, dive: 0, stagger: 0, shield: 0, cover: 0, hug: 0, fled: 0, rested: 0, capped: 0, cramped: 0, stuck: 0 };
  const live = new Set(); // men reacting
  let kit = null, hulls = [], stones = [], folk = null, game = null;

  const along = (o, x, z) => (x - o.x) * o.c + (z - o.z) * o.n;
  const across = (o, x, z) => (z - o.z) * o.c - (x - o.x) * o.n;
  function gap(o, x, z) {
    const a = Math.abs(along(o, x, z)) - o.l, b = Math.abs(across(o, x, z)) - o.w;
    return a > 0 || b > 0 ? hyp(Math.max(a, 0), Math.max(b, 0)) : Math.max(a, b);
  }
  const wxOf = (q, x, z) => q.px + x * q.c + z * q.sn;
  const wzOf = (q, x, z) => q.pz - x * q.sn + z * q.c;
  /** World yaw (as root.rotation.y + m.yaw) that faces along (dx, dz). */
  const yawOf = (dx, dz) => Math.atan2(-dx, -dz);

  // ---------- listening ----------

  const ear = { game: null, seen: new WeakSet(), log: [], seq: 0, n: -1, tail: null, by: null, fires: [] };
  function listen(g, q) {
    if (ear.game !== g) { ear.game = g; ear.log.length = 0; ear.fires.length = 0; ear.n = -1; live.clear(); }
    const F = g.fx;
    if (!F) return;
    const tail = F[F.length - 1];
    if (F.length === ear.n && tail === ear.tail && ear.by !== q) return;
    ear.n = F.length; ear.tail = tail; ear.by = q;
    const now = performance.now(), L = ear.log;
    while (L.length && (now - L[0].at > 2500 || L.length > 32)) L.shift();
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      if (f.type !== 'explode' || ear.seen.has(f)) continue;
      ear.seen.add(f);
      if ((f.impact && f.wk !== 'shell') || f.color === '#c2a05a' || (f.kill && f.kill !== 'vehicle' && f.kill !== 'building')) continue;
      const kind = f.kill === 'vehicle' ? 'tank' : f.kill === 'building' ? 'building' : !f.impact ? 'boom' : f.heavy ? 'heavy' : 'shell';
      const x = f.x * 10, z = f.y * 10;
      // One charge leaves two marks.
      if (kind === 'boom' && L.some((e) => e.kind === 'boom' && e.x === x && e.z === z)) continue;
      const e = { seq: ++ear.seq, at: now, kind, K: KINDS[kind], x, z };
      // The shell that set a tank off is one event with it.
      if (kind === 'tank' || kind === 'building') for (const o of L) if (o.K.big <= 1 && now - o.at < 100 && hyp(o.x - x, o.z - z) < 4) o.spent = true;
      L.push(e);
    }
  }

  /** Whether wreck r still burns too fiercely to shelter behind. */
  const hot = (r) => api.on && !!r && r.age < BURN && !r.out;

  /** The fresh wreck nearest (x, z), as a hull of this squad's list. */
  function fireNear(x, z, r0) {
    const W = game && game.wrecks && game.wrecks.list;
    if (!W) return null;
    let best = null, bd = r0;
    for (let i = 0; i < W.length; i++) {
      const r = W[i].key;
      if (!hot(r) || !r.v) continue;
      const id = r.v.drive || r;
      for (let j = 0; j < hulls.length; j++) if (hulls[j].id === id) {
        const d = gap(hulls[j], x, z);
        if (d < bd) { bd = d; best = hulls[j]; best.fire = r; }
      }
    }
    return best;
  }

  // ---------- room ----------

  function menaced(x, z, r) {
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i], v = Math.abs(h.v);
      if (v < 1.5) continue;
      if (gap(h, x, z) < r) return true;
      const dir = h.v < 0 ? -1 : 1, a = along(h, x, z) * dir;
      if (a > -h.l && a < h.l + 1.5 + Math.min(v, 10) * 0.7 && Math.abs(across(h, x, z)) < h.w + 1.2) return true;
    }
    return false;
  }
  // A hull has come onto him, or he is so far from his squad that hulls about him go unseen.
  function rolledOn(x, z, q) {
    if (Math.max(Math.abs(x - q.px), Math.abs(z - q.pz)) > 10) return true;
    for (let i = 0; i < hulls.length; i++) {
      const h = hulls[i];
      if (h.id && h.id.unit && h.id.unit.hp > 0 && gap(h, x, z) < (Math.abs(h.v) > 0.3 ? 0.3 : -0.6)) return true;
    }
    return false;
  }
  function open(x, z, r) {
    for (let i = 0; i < hulls.length; i++) if (gap(hulls[i], x, z) < r) return false;
    return !(stones.length && D.FPDetour && D.FPDetour.room(stones, x, z, 1) < r * 0.7);
  }
  const apartOn = () => !!D.FPApart && !!D.FPIdle.hulls && !D.FPIdle.held && D.FPApart.on;
  function crowded(m, q, x, z, r) {
    if (apartOn() && (D.FPApart.dead > 0 && D.FPApart.onDead(x, z, 0.65))) return true;
    if (folk) for (const f of folk) {
      if (f.m === m || Math.abs(f.x - x) > r || Math.abs(f.z - z) > r || f.m.gone || q.seen - f.at > 800) continue;
      if (hyp(f.x - x, f.z - z) < r) return true;
    }
    for (const S of live) if (S.m !== m && S.go > 0 && hyp(S.ex - x, S.ez - z) < r + 0.3) return true;
    return false;
  }
  /** Whether a man can be carried `go` metres along (ux, uz) and lie there. */
  function roomFor(m, q, x, z, ux, uz, go, lie) {
    // A man who stood inside the box about a hull may leave it outward.
    let g0 = 9, h0 = null;
    for (const h of hulls) { const d = gap(h, x, z); if (d < g0) { g0 = d; h0 = h; } }
    const need = Math.min(0.45, Math.max(0.05, g0 - 0.05));
    const end = go + (lie ? 0.9 : 0.2);
    for (let s = 0.4; s < end + 0.39; s += 0.45) {
      const t = Math.min(s, end), px = x + ux * t, pz = z + uz * t;
      for (const h of hulls) if (gap(h, px, pz) < (h === h0 ? Math.min(0.5, need + t * 0.3) : 0.5)) return false;
      if (stones.length && D.FPDetour && D.FPDetour.room(stones, px, pz, 1) < 0.3) return false;
    }
    const ex = x + ux * go, ez = z + uz * go;
    if (Math.max(Math.abs(ex - q.px), Math.abs(ez - q.pz)) > 9.5) return false;
    if (menaced(ex, ez, 2.2)) return false;
    if (lie && crowded(m, q, ex, ez, 0.8)) return false;
    if (lie && q.ter && q.ter.heightAt) {
      const a = q.ter.heightAt(ex + ux * 0.8, ez + uz * 0.8), b = q.ter.heightAt(ex - ux * 0.8, ez - uz * 0.8);
      if (Math.abs(a - b) > 0.6) return false;
    }
    return true;
  }
  const TRIES = [0, 0.4, -0.4, 0.8, -0.8, 1.15, -1.15];
  function findWay(m, q, S, x, z, ux, uz, go, lie) {
    const a0 = Math.atan2(uz, ux), flip = rnd() < 0.5 ? 1 : -1;
    for (const k of lie ? [1, 0.6] : [1, 0.55]) for (const o of TRIES) {
      if (!lie && Math.abs(o) > 0.9) break;
      const a = a0 + o * flip, vx = Math.cos(a), vz = Math.sin(a);
      if (roomFor(m, q, x, z, vx, vz, go * k, lie)) { S.ux = vx; S.uz = vz; S.go = go * k; return true; }
    }
    return false;
  }

  // ---------- one man ----------

  function of(m) {
    if (m.shock) return m.shock;
    const h = (k) => { const v = Math.sin(m.ph * 9.17 + k * 41.3) * 43758.5453; return v - Math.floor(v); };
    return (m.shock = {
      m, on: false, held: false, kind: null, n: 0, t: 0, wait: 0, k: 0, big: 0, watch: 0, cool: 0, rest: 0, downCool: 0, worn: 0, phase: '',
      w: 0, u: 0, arm: 0, belly: 0, offL: 0, ux: 0, uz: 0, ax: 0, az: 0, go: 0, gone: 0, ex: 0, ez: 0, face: 0, back: false,
      fire: null, flee: false, tx: 0, tz: 0, hx: 0, hz: 0, stay: 0, look: h(1), side: 1, cut: false,
      nerve: h(2), lag: h(3), pace: 0.9 + h(4) * 0.25, v1: h(5), v2: h(6), feet: null, shaded: false,
    });
  }

  function count() {
    let down = 0;
    const now = performance.now();
    for (const S of live) {
      if (S.m.gone || now - S.at > 4000) { live.delete(S); continue; }
      if (S.kind === 'knock' || S.kind === 'dive') down++;
    }
    return down;
  }

  /** Man m feels blast e. */
  function feel(m, q, e, x, z) {
    const K = e.K;
    let dx = x - e.x, dz = z - e.z;
    const d = hyp(dx, dz), off = Math.max(0, d - K.core);
    if (off >= K.R) return;
    const F = m.fight, G = F && F.gnd, C = m.cover;
    if (m.hold || (F && F.pin) || (G && G.pin)) return;
    const S = of(m);
    const k = clamp(1 - off / K.R, 0, 1);
    if (S.on) {
      // A tank going up just after the shell that killed it takes over from that shell's answer.
      if (!(K.big > S.big + 0.4 && (S.wait > 0 || (S.t < 0.12 && S.kind !== 'knock' && S.kind !== 'dive')))) {
        if (e.kind === 'tank' && off < 9) { S.flee = true; S.watch = 7; }
        return;
      }
      end(m, S, true);
    }
    if (e.kind === 'tank' && off < 9) { S.flee = true; S.watch = 7; S.look = 0.2 + S.lag * 0.4; }
    // A far harder blow than the last breaks through the rest, until he is worn out by them.
    const over = S.worn < 2.2 && ((K.big >= 1.5 && K.big > S.big + 0.4) || (K.big >= 1 && k > 0.55 && (k > S.k + 0.2 || (S.worn < 1.2 && S.rest > 1.5))));
    if (S.cool > 0 && !over) { stats.rested++; return; }
    if (d < 0.3) { dx = q.sn; dz = q.c; } else { dx /= d; dz /= d; }
    const delay = 0.04 + off / 70 + S.lag * 0.16 + rr(0, 0.1) + (m.i ? 0.05 : 0);
    // Lying down already, he hugs the ground.
    if (G && G.u > 0.15) { G.hug = Math.max(G.hug, 0.8 + k); S.cool = 1.5; stats.hug++; return; }
    if (!api.force && rnd() > K.p * (0.75 + k * 0.8) * (1 - 0.25 * Math.max(0, Math.min(2, S.worn) - 0.5))) { S.cool = 0.6; return; }
    const down = count();
    if (live.size >= MOST && !(K.big >= 1.5 && k > 0.5 && live.size < MOST + 8)) { stats.capped++; return; }

    const g = m.dodge && m.dodge.on ? m.dodge : null;
    const sp = g ? (g.go ? g.sp : 0) : q.moving ? hyp(q.vx, q.vz) : 0;
    const runs = sp > 2.5;
    let want = k + (S.nerve - 0.5) * 0.16 + (K.big >= 1.5 ? 0.12 : K.big < 1 ? -0.08 : 0.04) - Math.min(0.25, S.worn * 0.1);
    let kind = want > 0.7 ? 'knock' : want > 0.4 ? (rnd() < (runs ? 0.6 : 0.5) ? 'dive' : 'stagger') : 'shield';
    // Mates seldom answer alike.
    for (const o of m.ss) { const O = o !== m.s && o.idle && o.idle.shock; if (O && O.on && O.kind === kind && kind !== 'knock' && kind !== 'shield') kind = kind === 'dive' ? 'stagger' : 'dive'; }
    if (api.force) kind = api.force;

    // Behind cover he gets down behind it, unless it is the cover itself that blew up or the blast found his open side.
    if (C && C.on && C.there && C.o && !api.force) {
      const own = e.kind === 'tank' && (hyp(C.o.x - e.x, C.o.z - e.z) < 6 || (C.o.kind === 'hull' && !(C.o.src.unit && C.o.src.unit.hp > 0)));
      const exposed = (e.x - x) * C.fx + (e.z - z) * C.fz < 0;
      if (!own && !(exposed && kind === 'knock')) {
        if (D.FPCover.brace) D.FPCover.brace(m, 0.9 + k * 0.9, delay);
        stats.cover++;
        kind = 'shield';
      }
    }
    if ((kind === 'knock' || kind === 'dive') && ((S.downCool > 0 && !over) || down >= MOST_DOWN || m.low > 0.3)) kind = 'stagger';
    if (kind === 'stagger' && !api.force && (runs || sp > 1.5 || (F && F.w > 0.5 && F.knee > 0.5) || m.low > 0.05)) {
      // A runner or a kneeling man does not stumble; he goes down or shields himself.
      kind = (S.downCool <= 0 || over) && down < MOST_DOWN && m.low <= 0.3 && want > 0.42 ? 'dive' : 'shield';
    }
    if (kind !== 'shield' && menaced(x, z, 1.8)) kind = 'shield';

    S.ux = dx; S.uz = dz; S.go = 0;
    if (kind === 'knock' || kind === 'dive') {
      let ux = dx, uz = dz, go = kind === 'knock' ? rr(1.0, 1.5) * (0.8 + 0.4 * k) : rr(0.9, 1.3);
      if (runs) {
        // Momentum bends the way he goes.
        const vx = g ? g.fx : q.vx, vz = g ? g.fz : q.vz, b = kind === 'dive' ? 0.9 : 0.5;
        ux += (vx / sp) * b; uz += (vz / sp) * b;
        const l = hyp(ux, uz) || 1; ux /= l; uz /= l;
        go += Math.min(1.4, sp * 0.2);
      }
      if (!findWay(m, q, S, x, z, ux, uz, go, true)) { stats.cramped++; kind = runs || sp > 1 || (F && F.knee > 0.5) ? 'shield' : 'stagger'; }
    }
    if (kind === 'stagger' && !findWay(m, q, S, x, z, dx, dz, 0.45 + 0.6 * k, false)) { kind = 'shield'; S.go = 0; }
    if (kind === 'shield') { S.ux = dx; S.uz = dz; S.go = 0; }

    S.on = true; S.kind = kind; S.n++; S.k = k; S.big = K.big; S.t = -1; S.offL = 0; S.w = 0; S.u = 0; S.gone = 0; S.cut = false; S.arm = 0; S.belly = 0;
    S.kept = S.held && S.fire ? S.fire : null; S.fresh = true; S.fire = null;
    S.ax = dx; S.az = dz; S.phase = 'act'; S.at = performance.now(); S.runs = runs; S.sp = sp; S.feet = null; S.up = 0;
    S.wait = kind === 'knock' ? 0.02 + off / 150 + S.lag * 0.05 : kind === 'stagger' ? delay * 0.6 : delay;
    S.ex = x + S.ux * S.go; S.ez = z + S.uz * S.go;
    const hurry = runs ? 0.55 : 1;
    if (kind === 'knock') { S.fall = 0.5 * S.pace; S.lie = rr(0.5, 1.1) * hurry * (S.flee ? 0.7 : 1); S.rise = 1.25 * S.pace * (runs ? 0.8 : 1); }
    else if (kind === 'dive') { S.fall = 0.55 * S.pace; S.lie = rr(0.6, 1.2) * hurry; S.rise = 1.15 * S.pace * (runs ? 0.8 : 1); }
    else if (kind === 'stagger') { S.fall = 0.55; S.lie = 0.15; S.rise = 0.6 * S.pace; }
    else { S.fall = 0.16 + S.lag * 0.08; S.lie = (0.35 + 0.6 * k) * rr(0.8, 1.3); S.rise = 0.5 * S.pace; }
    S.dur = S.fall + S.lie + S.rise;
    // Which way he goes over: onto his back when the blast is before him.
    const yaw = q.yaw + m.yaw, away = yawOf(S.ux, S.uz), rel = wrap(away - yaw);
    S.back = kind === 'knock' ? Math.abs(rel) > 1.5 : false;
    if (kind === 'dive' && Math.abs(rel) > 2.0) {
      // Caught facing the blast he throws himself aside rather than spin right round.
      const a = yaw + (rel < 0 ? -1 : 1) * 1.5, vx = -Math.sin(a), vz = -Math.cos(a);
      if (roomFor(m, q, x, z, vx, vz, S.go, true)) { S.ux = vx; S.uz = vz; S.ex = x + vx * S.go; S.ez = z + vz * S.go; }
      else S.back = true;
    }
    S.face = S.back ? yawOf(-S.ux, -S.uz) : yawOf(S.ux, S.uz);
    // Turn the face away from the blast.
    const c = Math.cos(yaw), s = Math.sin(yaw), lx = -(dx * c - dz * s);
    S.side = Math.abs(lx) > 0.25 ? Math.sign(lx) : S.v1 < 0.5 ? -1 : 1;
    if (G && G.want && kind !== 'shield') { G.want = G.keep = false; G.cool = Math.max(G.cool, 4); }
    stats[kind]++;
    live.add(S);
  }

  // ---------- moving ----------

  function place(m, q, g) {
    const X = g.x - q.px, Z = g.z - q.pz;
    m.x = m.tx = X * q.c - Z * q.sn; m.z = m.tz = X * q.sn + Z * q.c;
    m.sp = 0;
    m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
    if (m.ss[0].at) m.ss[0].at.x = null;
  }
  function take(m, q, S) {
    const g = kit.dodger(m);
    if (m.cover && (m.cover.on || m.cover.back)) { const k = m.cover.k; D.FPCover.reset(m); m.cover.k = k; m.cover.cool = 2.5; g.snug = 1.2; }
    m.plant = null;
    if (!g.on) {
      g.on = true; g.x = wxOf(q, m.x, m.z) - q.dx; g.z = wzOf(q, m.x, m.z) - q.dz;
      g.hull = g.turnHull = g.faceHull = null; g.side = 0;
    }
    g.rock = g.cut = g.pivot = g.go = false; g.far = 0;
    g.vx = g.vz = g.fx = g.fz = g.sp = 0; g.yaw = m.yaw; g.tx = g.x; g.tz = g.z;
    S.held = true; S.x0 = g.x; S.z0 = g.z;
    return g;
  }
  function letGo(m, q, S) {
    if (!S.held) return;
    S.held = false;
    const g = m.dodge;
    if (!g) return;
    g.vx = g.vz = g.fx = g.fz = g.sp = 0; g.go = false; g.turnHull = null;
    // Left a pace or two from his place in a fight, he holds the ground he landed on.
    if (q && q.cover && q.fight && D.FPCover && D.FPCover.on && D.FPCover.steady && !S.cut && hyp(wxOf(q, m.homeX, m.homeZ) - g.x, wzOf(q, m.homeX, m.homeZ) - g.z) < 2 && open(g.x, g.z, 0.6) && !(apartOn() && D.FPApart.crowded(m, g.x, g.z))) m.plant = { x: g.x, z: g.z };
  }

  /** A spot clear of burning hull h for a man at (x, z). */
  function refuge(m, q, S, h, x, z) {
    const a = along(h, x, z), b = across(h, x, z);
    let na = a - clamp(a, -h.l * 0.8, h.l * 0.8), nb = b - clamp(b, -h.w * 0.8, h.w * 0.8);
    const l = hyp(na, nb) || 1; na /= l; nb /= l;
    const a0 = Math.atan2(na * h.n + nb * h.c, na * h.c - nb * h.n), flip = m.i ? -1 : 1, want = CLEAR + 0.6 + S.v2 * 1.2;
    for (const loose of [0, 1]) for (const o of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4]) {
      const need = loose ? 3.3 : want;
      const an = a0 + o * flip, ux = Math.cos(an), uz = Math.sin(an);
      let t = 0.5;
      while (t < 8 && gap(h, x + ux * t, z + uz * t) < need) t += 0.4;
      if (t >= 8) continue;
      const tx = x + ux * t, tz = z + uz * t;
      if (Math.max(Math.abs(tx - q.px), Math.abs(tz - q.pz)) > 9.5) continue;
      if (!open(tx, tz, loose ? 0.6 : 0.8) || menaced(tx, tz, loose ? 1.5 : 2) || crowded(m, q, tx, tz, loose ? 0.6 : 1.1)) continue;
      let ok = true;
      for (let s = 0.8; s < t && ok; s += 0.8) for (const o2 of hulls) if (o2 !== h && gap(o2, x + ux * s, z + uz * s) < Math.min(0.45, gap(o2, x, z) - 0.05)) { ok = false; break; }
      if (ok && stones.length && D.FPDetour && !D.FPDetour.clear(stones, x, z, tx, tz, 0.3)) ok = false;
      if (!ok) continue;
      S.tx = tx; S.tz = tz;
      return true;
    }
    return false;
  }

  function flee(m, q, S) {
    S.flee = false;
    const x = S.held ? m.dodge.x : wxOf(q, m.x, m.z), z = S.held ? m.dodge.z : wzOf(q, m.x, m.z);
    const h = fireNear(x, z, CLEAR - 0.6);
    // He may come near it again while it still burns fiercely.
    if (!h) { S.flee = S.watch > 0; S.look = 0.7; return false; }
    if (m.hold || m.low > 0.3) return false;
    const F = m.fight, G = F && F.gnd;
    if ((F && F.pin) || (G && G.u > 0.1)) return false;
    // A squad running on carries him clear by itself.
    if (q.moving && hyp(q.cx, q.cz) > 3) { S.flee = true; S.look = 0.8; return false; }
    if (!refuge(m, q, S, h, x, z)) { stats.stuck++; return false; }
    if (!S.held) take(m, q, S);
    if (apartOn()) { const P = D.FPApart.refuge(m, m.dodge, S.tx, S.tz); if (open(P.x, P.z, 0.5) && !(D.FPApart.dead > 0 && D.FPApart.onDead(P.x, P.z, 0.6))) { S.tx = P.x; S.tz = P.z; } }
    if (S.shaded) { S.shaded = false; m.s.shade.scale.set(1, 1, 1); m.s.shade.position.z = -0.06; }
    S.fire = h.fire; S.phase = 'flee'; S.t = 0; S.ex = S.tx; S.ez = S.tz; S.stay = 0;
    S.hx = wxOf(q, m.homeX, m.homeZ); S.hz = wzOf(q, m.homeX, m.homeZ);
    // Keeping clear of the fire is no longer a reaction; another blast may catch him there.
    S.on = false; S.w = 0; S.u = 0; S.arm = 0; S.belly = 0; S.offL = 0; S.wait = 0; S.cut = false;
    live.delete(S);
    stats.fled++;
    return true;
  }

  function end(m, S, keep) {
    if (!keep) letGo(m, m.ss[0].squadIdle, S);
    else if (S.held) { S.cut = true; letGo(m, null, S); }
    S.on = false; S.phase = ''; S.w = 0; S.u = 0; S.arm = 0; S.belly = 0; S.offL = 0; S.fire = S.kept = null;
    live.delete(S);
    if (S.shaded) { S.shaded = false; m.s.shade.scale.set(1, 1, 1); m.s.shade.position.z = -0.06; }
  }

  function finish(m, q, S) {
    const down = S.kind === 'knock' || S.kind === 'dive';
    S.worn = Math.min(3, S.worn + (down ? 1.1 : 0.7));
    S.cool = (down ? rr(2, 3.5) : rr(1, 1.8)) * (0.6 + 0.5 * S.worn + 0.8 * S.worn * S.worn); S.rest = 0;
    if (down) S.downCool = rr(4, 6) * (0.7 + 0.6 * S.worn);
    if (S.flee && !S.cut && flee(m, q, S)) return;
    if (S.kept && hot(S.kept) && S.held && !S.cut) {
      if (S.shaded) { S.shaded = false; m.s.shade.scale.set(1, 1, 1); }
      S.fire = S.kept; S.kept = null; S.phase = 'stay'; S.t = 0; S.on = false; S.w = S.u = S.arm = S.belly = S.offL = 0; S.flee = false;
      live.delete(S);
      return;
    }
    if (S.cut) S.watch = 0;
    end(m, S);
  }

  /** Once per squad update, after hulls and stones have been gathered. */
  function squad(ss, q, u, g, H, L, F, dt, fresh, K, dist) {
    kit = K; hulls = H; stones = L; folk = F; game = g;
    if (!api.on || !D.FPIdle.hulls) { if (q.shockSeq !== undefined) { for (const s of ss) reset(s.idle); q.shockSeq = undefined; } return; }
    listen(g, q);
    if (fresh || q.shockSeq === undefined) { q.shockSeq = ear.seq; return; }
    if (q.shockSeq === ear.seq) return;
    const from = q.shockSeq;
    q.shockSeq = ear.seq;
    if (q.dist > 50 || dist > 90) return;
    // The biggest first.
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < ear.log.length; i++) {
      const e = ear.log[i];
      if (e.seq <= from || e.spent || (e.K.big >= 1.5) !== (pass === 0)) continue;
      const R = e.K.core + e.K.R + 8;
      if (Math.abs(e.x - q.px) > R || Math.abs(e.z - q.pz) > R) continue;
      for (let j = 0; j < ss.length; j++) {
        const s = ss[j], m = s.idle;
        if (s.holder.visible && m) feel(m, q, e, wxOf(q, m.x, m.z), wzOf(q, m.x, m.z));
      }
    }
  }

  /** Advance man m. True while this module holds where he is. */
  function move(m, q, dt) {
    const S = m.shock;
    if (S.watch > 0) S.watch -= dt;
    if (S.cool > 0) { S.cool -= dt; S.rest += dt; }
    if (S.downCool > 0) S.downCool -= dt;
    if (S.worn > 0) S.worn = Math.max(0, S.worn - dt / 16);
    if (!S.on && !S.held) {
      if (!S.flee) return false;
      // He felt the blast without answering it, or was lying down: get clear all the same.
      S.look -= dt;
      if (S.look > 0) return false;
      S.look = 0.4 + S.lag * 0.5;
      const G = m.fight && m.fight.gnd;
      if (G && G.u > 0.1) {
        if (!G.pin && fireNear(wxOf(q, m.x, m.z), wzOf(q, m.x, m.z), CLEAR - 0.6)) { G.want = G.keep = false; G.cool = 6; }
        else S.flee = S.watch > 0;
        return false;
      }
      if (!flee(m, q, S)) return false;
    }
    S.at = q.seen;
    if (S.held && m.cover && m.cover.k > 0) m.cover.k = toward(m.cover.k, 0, dt / 0.3);
    if (S.held && !(m.dodge && m.dodge.on)) { S.held = false; end(m, S); return false; }

    if (S.phase === 'act') {
      if (S.wait > 0) { S.wait -= dt; if (S.wait > 0) return false; S.t = 0; }
      const body = S.kind !== 'shield';
      if (body && (!S.held || S.fresh)) { S.fresh = false;
        const g = take(m, q, S);
        S.ex = g.x + S.ux * S.go; S.ez = g.z + S.uz * S.go;
        const F = m.fight;
        if (F) { if (F.act) F.cut = Math.min(F.cut, 0.999); F.next = null; }
      }
      const down = S.kind === 'knock' || S.kind === 'dive';
      let rate = 1;
      if (body) {
        const g = m.dodge;
        const lagBy = hyp(wxOf(q, m.homeX, m.homeZ) - g.x, wzOf(q, m.homeX, m.homeZ) - g.z);
        if (!S.cut && hulls.length && menaced(g.x, g.z, 1.6)) S.cut = true;
        // A hull rolling onto him: the usual avoidance takes him out of its way.
        if (rolledOn(g.x, g.z, q)) { S.cut = true; S.flee = false; S.kept = null; finish(m, q, S); return false; }
        // His squad has gone on, or a hull bears down: up at once.
        if (down && (S.cut || lagBy > 6)) {
          if (S.t > S.fall && S.t < S.fall + S.lie) S.t = S.fall + S.lie;
          else if (S.t <= S.fall) { S.lie = Math.min(S.lie, 0.05); S.dur = S.fall + S.lie + S.rise; }
          if (S.t >= S.fall) rate = 1.6;
        }
        S.t += dt * rate;
        const p = clamp(S.t / (S.fall * (down ? 1.25 : 1)), 0, 1);
        const e = S.kind === 'knock' ? 1 - (1 - p) * (1 - p) * (1 - 0.3 * p) : S.kind === 'dive' ? 1 - Math.pow(1 - p, 2.2) : ease(p);
        g.x = S.x0 + S.ux * S.go * e; g.z = S.z0 + S.uz * S.go * e;
        g.tx = g.x; g.tz = g.z;
        place(m, q, g);
        if (down) {
          // Come round to the way he falls while he is in the air.
          const goal = wrap(S.face - q.yaw), dy = wrap(goal - m.yaw), st = clamp(dy, -9 * dt, 9 * dt);
          m.yaw = m.tyaw = wrap(m.yaw + st); m.spin = 0;
          m.s.holder.rotation.y = m.yaw;
        } else { m.tyaw = m.yaw; m.spin = 0; }
      } else {
        S.t += dt;
        // Back on the sights before the next round leaves.
        if ((m.readyUp || (!m.i && q.fight && q.due > 0 && q.due < 0.3)) && S.t > S.fall + 0.15 && S.t < S.fall + S.lie) { S.lie = S.t - S.fall; S.dur = S.fall + S.lie + S.rise; }
      }
      if (S.t >= S.dur) { finish(m, q, S); return S.held; }
      return S.held;
    }

    // Getting clear of the fire, and keeping off it.
    const g = m.dodge;
    S.t += dt;
    const hx = wxOf(q, m.homeX, m.homeZ), hz = wzOf(q, m.homeX, m.homeZ);
    if ((hulls.length && (menaced(g.x, g.z, 1.5) || rolledOn(g.x, g.z, q))) || hyp(hx - S.hx, hz - S.hz) > 7 || S.t > 14) { S.cut = true; end(m, S); return false; }
    if (S.phase === 'flee') {
      const dx = S.tx - g.x, dz = S.tz - g.z, d = hyp(dx, dz);
      if (d < 0.08 || S.t > 4) { S.phase = 'stay'; S.t = 0; g.vx = g.vz = g.fx = g.fz = g.sp = 0; g.go = false; return true; }
      if (dt <= 0) return true;
      const yaw = Math.atan2(-(dx * q.c - dz * q.sn), -(dx * q.sn + dz * q.c)), miss = Math.abs(wrap(yaw - m.yaw));
      let v = Math.min(5.5 * S.pace, d * 3.5 + 0.8);
      if (g.sp < 1.5 && d > 0.3) v *= 1 - 0.85 * ease((miss - 0.5) / 1);
      let wx = (dx / d) * v, wz = (dz / d) * v;
      const apart = !!apartOn();
      if (apart) { const P = D.FPApart.steer(m, g.x, g.z, wx, wz, d, dt); wx = P.x; wz = P.z; }
      let ax = wx - g.vx, az = wz - g.vz;
      const a = hyp(ax, az), lim = 20 * dt;
      if (a > lim) { ax *= lim / a; az *= lim / a; }
      g.vx += ax; g.vz += az;
      const st = Math.min(d, hyp(g.vx, g.vz) * dt);
      if (apart && d > 0.4) {
        const l = hyp(g.vx, g.vz) || 1, P = D.FPApart.part(m, g.x, g.z, dt, null, null, g);
        g.x += (g.vx / l) * st + P.x; g.z += (g.vz / l) * st + P.z;
      } else { g.x += (dx / d) * st; g.z += (dz / d) * st; }
      g.fx = g.vx; g.fz = g.vz; g.sp = Math.max(0.7, hyp(g.vx, g.vz)); g.go = true; g.yaw = apart && d > 0.5 ? Math.atan2(-(g.vx * q.c - g.vz * q.sn), -(g.vx * q.sn + g.vz * q.c)) : yaw; g.tx = S.tx; g.tz = S.tz;
      place(m, q, g);
      return true;
    }
    if (!hot(S.fire) || S.fire.age > BURN - 2 + S.v1 * 2) { S.cut = true; end(m, S); return false; }
    if (apartOn() && D.FPApart.crowded(m, g.x, g.z) && D.FPApart.stand(m, g, dt)) place(m, q, g);
    const X = g.x - q.px, Z = g.z - q.pz;
    if (Math.abs(X * q.c - Z * q.sn - m.x) + Math.abs(X * q.sn + Z * q.c - m.z) > 1e-5) place(m, q, g);
    return true;
  }

  // ---------- posing ----------

  // Keys of the way down, in a frame where he faces +z. Each: hip, hipR, chestR, headR, foot0, foot1,
  // knee0, knee1, then grip, barrel and left hand.
  const A = 0.1;
  const FORE = [
    [0, [0, 0.84, 0, 0, 0.1, 0, -0.1, 0.2, 0, 0, 0.1, 0, 0.14, A, 0.15, -0.14, A, -0.15, 0.2, 0, 1, -0.2, 0, 1, -0.14, 1.08, 0.22, 0.3, 0.1, 1, 0.0, 1.12, 0.45]],
    [0.3, [0, 0.66, 0.08, 0, 0.55, 0, -0.1, 0.85, 0, 0, 0.5, 0, 0.16, A + 0.02, -0.05, -0.14, 0.2, -0.5, 0.3, 0, 1, -0.2, -0.6, 1, -0.3, 0.95, 0.5, 0.1, 0.35, 1, 0.25, 0.85, 0.75]],
    [0.62, [0.02, 0.42, 0.1, -0.1, 1.15, 0.05, -0.15, 1.35, 0.05, 0, 0.8, 0, 0.22, 0.3, -0.62, -0.14, 0.22, -0.68, 0.5, -0.8, 0.6, -0.3, -1, 0.3, -0.34, 0.5, 0.72, 0.15, 0.15, 1, 0.22, 0.3, 0.95]],
    [1, [0.06, 0.15, 0, -0.2, 1.56, 0.05, -0.2, 1.42, 0, 0.5, 1.25, 0, 0.42, 0.12, -0.76, -0.12, 0.12, -0.86, 1, -0.2, 0.2, -1, -0.3, 0.1, -0.36, 0.12, 0.5, 0.3, 0.05, 1, 0.02, 0.27, 0.78]],
  ];
  const BACK = [
    [0, [0, 0.84, 0, 0, 0.1, 0, -0.1, 0.2, 0, 0, 0.1, 0, 0.14, A, 0.15, -0.14, A, -0.15, 0.2, 0, 1, -0.2, 0, 1, -0.14, 1.08, 0.22, 0.3, 0.1, 1, 0.0, 1.12, 0.45]],
    [0.3, [0, 0.74, -0.15, 0.1, -0.35, 0.05, 0.15, -0.3, 0.05, 0.1, 0.1, 0, 0.18, 0.2, 0.3, -0.16, A, 0.05, 0.3, 0.3, 1, -0.3, 0.3, 1, -0.42, 1.15, 0.05, -0.2, 0.6, 0.8, 0.5, 1.25, 0.2]],
    [0.65, [0, 0.3, -0.25, 0.1, -0.6, 0.08, 0.15, -0.45, 0.08, 0.1, 0.15, 0, 0.22, 0.28, 0.45, -0.2, 0.14, 0.4, 0.4, 1, 0.3, -0.4, 1, 0.3, -0.45, 0.6, -0.2, -0.3, 0.35, 0.9, 0.42, 0.3, -0.7]],
    [1, [0, 0.16, -0.2, 0.1, -1.2, 0.1, 0.2, -1.0, 0.1, 0.3, -0.45, 0, 0.26, 0.12, 0.5, -0.24, A, 0.32, 0.5, 1, 0.2, -0.4, 1, 0.3, -0.42, 0.14, -0.3, -0.25, 0.08, 1, 0.36, 0.1, -0.78]],
  ];
  // Getting up passes over one knee, or through a crouch from the back.
  const FORE_UP = [
    FORE[0],
    [0.4, [0.02, 0.5, -0.2, -0.2, 0.3, 0, -0.3, 0.6, 0, 0, 0.2, 0, 0.17, A, 0.12, -0.12, 0.19, -0.62, 0.15, 0.7, 1, -0.2, -1, 0.4, -0.3, 0.62, 0.2, 0.1, 0.15, 1, 0.15, 0.6, 0.25]],
    [0.7, [0.04, 0.38, -0.12, -0.2, 1.1, 0.1, -0.25, 1.45, 0.1, 0, 0.9, 0, 0.26, A + 0.03, -0.12, -0.1, 0.18, -0.74, 0.8, 0.3, 0.7, -0.3, -1, 0.2, -0.34, 0.3, 0.4, 0.1, 0.12, 1, 0.22, 0.08, 0.52]],
    FORE[3],
  ];
  const BACK_UP = [
    BACK[0],
    [0.4, [0, 0.5, -0.1, 0, 0.35, 0, -0.1, 0.6, 0, 0, 0.2, 0, 0.18, A, 0.14, -0.18, A + 0.03, -0.08, 0.4, 0.3, 1, -0.4, 0.3, 1, -0.3, 0.6, 0.25, 0.2, 0.15, 1, 0.25, 0.4, 0.3]],
    [0.7, [0, 0.2, -0.2, 0.15, -0.1, 0.15, 0.2, 0.35, 0.15, 0.1, 0.2, 0, 0.2, A, 0.3, -0.2, A, 0.22, 0.4, 1, 0.4, -0.4, 1, 0.4, -0.36, 0.36, 0.1, -0.1, 0.2, 1, 0.36, 0.08, -0.25]],
    BACK[3],
  ];
  const NK = 33, key = new Float32Array(NK), key2 = new Float32Array(NK);
  function sample(T, u, out) {
    let i = 0;
    while (i < T.length - 2 && u > T[i + 1][0]) i++;
    const t0 = T[i][0], t1 = T[i + 1][0], a = T[i][1], b = T[i + 1][1], dt = t1 - t0;
    const P = i > 0 ? T[i - 1] : null, N = i + 2 < T.length ? T[i + 2] : null;
    const s = clamp((u - t0) / dt, 0, 1), s2 = s * s, s3 = s2 * s;
    const h0 = 2 * s3 - 3 * s2 + 1, h1 = (s3 - 2 * s2 + s) * dt, h2 = -2 * s3 + 3 * s2, h3 = (s3 - s2) * dt;
    for (let j = 0; j < NK; j++) {
      const ma = P ? (b[j] - P[1][j]) / (t1 - P[0]) : 0, mb = N ? (N[1][j] - a[j]) / (N[0] - t0) : 0;
      out[j] = h0 * a[j] + h1 * ma + h2 * b[j] + h3 * mb;
    }
    return out;
  }

  let V = null;
  function tools() {
    const T = kit.three(), K = kit.K();
    if (V && V.K === K) return V;
    const v = () => new T.Vector3(), qq = () => new T.Quaternion();
    V = { K, v: Array.from({ length: 12 }, v), q: Array.from({ length: 8 }, qq), Y: new T.Vector3(0, 1, 0), X: new T.Vector3(1, 0, 0), bq: K.Q.map(qq), bh: v() };
    return V;
  }

  /** Solve the body at `u` of the way down into K.P / K.Q. */
  function body(m, S, u) {
    const { K } = V, { P, Q } = K, [t, pole, dir, upv, g, hand] = V.v, [gq, hq] = V.q;
    const { rot, place: put, solve, gunFrame } = kit;
    const downT = S.back ? BACK : FORE, upT = S.back ? BACK_UP : FORE_UP;
    sample(downT, u, key);
    if (S.up > 0) { sample(upT, u, key2); for (let j = 0; j < NK; j++) key[j] = lerp(key[j], key2[j], S.up); }
    const L = ramp(u, 0.6, 1), air = Math.sin(Math.PI * clamp(u, 0, 1)) * (1 - S.up);
    const br = Math.sin(S.t * 5) * 0.02 * L;
    // Each man lies a little his own way.
    const own = (S.v1 - 0.5) * L, own2 = S.v2 * L;
    P[0].set(key[0], key[1] + (S.kind === 'knock' ? 0.12 * air * (0.6 + 0.4 * S.k) : 0.04 * air), key[2]);
    rot(Q[0], key[3] + own * 0.3, key[4], key[5] + own * 0.2);
    rot(Q[2], key[6] + own * 0.3, key[7] + br, key[8]);
    Q[1].slerpQuaternions(Q[0], Q[2], 0.5);
    const look = S.back ? key[9] * S.side : key[9] * S.side * 1.4;
    // Before getting up he lifts his head.
    const peek = S.up * L;
    rot(Q[4], look, key[10] - (S.back ? -0.2 : 0.5) * peek, key[11]);
    Q[3].slerpQuaternions(Q[2], Q[4], 0.5);
    for (let i = 1; i <= 4; i++) put(i);
    for (let f = 0; f < 2; f++) {
      const i = f ? 14 : 11, o = 12 + f * 3, sg = f ? -1 : 1;
      t.set(key[o] + sg * own2 * 0.08, Math.max(A, key[o + 1]) + air * 0.05, key[o + 2] + (f ? own2 * 0.15 : -own2 * 0.05) * (S.back ? -1 : 1));
      put(i);
      solve(i, t, pole.set(key[o + 6], key[o + 7], key[o + 8]));
      // Feet follow the shin once off the ground, and lie flat before.
      const free = S.back ? ramp(u, 0.1, 0.6) * (1 - ramp(S.up, 0, 1) * (1 - L)) : ramp(u, f ? 0.05 : 0.3, f ? 0.4 : 0.65);
      V.q[2].copy(Q[i + 1]).multiply(rot(V.q[3], 0, S.back ? 0.2 : 0.9, 0));
      rot(Q[i + 2], sg * 0.25, 0, 0).slerp(V.q[2], free);
    }
    // Rifle in the right hand.
    put(8); put(5);
    dir.set(key[27], key[28], key[29]).normalize();
    gunFrame(gq, dir, upv.set(-0.5 * L - 0.2, 1, 0));
    g.set(key[24], key[25] + air * 0.08, key[26]);
    const low = Math.min(g.y - dir.y * 0.32, g.y + dir.y * (m.s.heavy ? 1.15 : 0.85));
    if (low < 0.1) g.y += 0.1 - low;
    hq.copy(gq).multiply(K.handQ);
    t.copy(K.gunP).applyQuaternion(hq).negate().add(g);
    solve(8, t, pole.set(-1, -0.6 + (S.back ? 0.3 : 0.2) * L, -0.3));
    Q[10].copy(hq);
    hand.set(key[30], Math.max(0.08, key[31]), key[32]);
    // Thrown, the free arm flails out.
    if (S.kind === 'knock') { hand.x += 0.25 * air; hand.y += 0.2 * air; }
    solve(5, hand, pole.set(1, S.back ? -0.2 : -0.3, S.back ? -0.6 : 0.3));
  }

  function fit(m, q, S) {
    S.gx = S.gz = 0;
    const ter = q.ter;
    if (!ter || !ter.heightAt) return;
    const c = Math.cos(S.face), s = Math.sin(S.face);
    // Asset +x and +z on the ground.
    const at = (ax, az) => ter.heightAt(S.ex - ax * c - az * s, S.ez + ax * s - az * c);
    S.gz = clamp((at(0, 0.8) - at(0, -0.8)) / 1.6, -0.3, 0.3);
    S.gx = clamp((at(0.5, 0) - at(-0.5, 0)) / 1.0, -0.3, 0.3);
  }

  function poseDown(m, q, S) {
    const { K } = V, { P, Q } = K, B = m.bones, t = S.t;
    let u;
    if (t < S.fall) { const p = t / S.fall; u = S.kind === 'knock' ? 1 - Math.pow(1 - p, 1.5) : p * p * (2.2 - 1.2 * p); S.up = 0; }
    else if (t < S.fall + S.lie) { u = 1; S.up = ramp(t, S.fall + S.lie * 0.5, S.fall + S.lie); }
    else { S.up = 1; const p = clamp((t - S.fall - S.lie) / S.rise, 0, 1); u = 1 - (p * 0.6 + ease(p) * 0.4); }
    S.u = u;
    S.w = Math.min(ease(t / 0.16), ease((S.dur - t) / 0.35));
    S.belly = u;
    S.offL = S.w;
    if (S.fitted !== S.n) { S.fitted = S.n; fit(m, q, S); }
    const w = S.w;
    if (w <= 0.001) return;
    kit.keepPose(m);
    body(m, S, u);
    // A jolt on landing.
    const land = t - S.fall;
    if (land > 0 && land < 0.4) { const b = Math.sin((land / 0.4) * Math.PI) * (1 - land / 0.4) * 0.05; for (let i = 0; i < 17; i++) if (i < 11) P[i].y += b; }
    // Onto the slope, and round to the way he falls.
    const k = ramp(u, 0.2, 0.9), off = wrap(S.face - q.yaw - m.yaw);
    const R = V.q[4].setFromAxisAngle(V.Y, off).multiply(V.q[5].setFromUnitVectors(V.Y, V.v[0].set(-S.gx * k, 1, -S.gz * k).normalize()));
    for (let i = 0; i < 17; i++) { P[i].applyQuaternion(R); Q[i].premultiply(R); }
    const UP = kit.PARENT;
    for (let i = 0; i < 17; i++) {
      const lq = i ? V.q[6].copy(Q[UP[i]]).invert().multiply(Q[i]) : Q[0];
      if (w >= 1) B[i].quaternion.copy(lq); else B[i].quaternion.slerp(lq, w);
    }
    B[0].position.lerp(P[0], w);
    if (m.s.rifle) { m.s.rifle.position.lerp(K.gunP, w); m.s.rifle.quaternion.slerp(K.gunQ, w); }
    const L = ramp(u, 0.3, 1) * w;
    m.s.shade.scale.set(1 + L * 0.3, 1, 1 + L * 0.9); S.shaded = true;
  }

  /** Shielding and staggering, laid over the pose he is in. */
  function poseGuard(m, q, S, dt) {
    const { K } = V, { P, Q } = K, B = m.bones, t = S.t, UP = kit.PARENT;
    const { place: put, tip, reachTo, stride } = kit;
    const env = bell(t, 0, S.fall, S.fall + S.lie, S.dur);
    S.w = env;
    if (env <= 0.001) { S.offL = 0; return; }
    const stag = S.kind === 'stagger';
    const amp = stag ? 0.75 + 0.25 * S.k : 0.45 + 0.75 * S.k;
    const a = env * Math.min(1.1, amp);
    kit.keepPose(m);
    P[0].copy(B[0].position); Q[0].copy(B[0].quaternion);
    for (let i = 1; i < 17; i++) { put(i); Q[i].multiplyQuaternions(Q[UP[i]], B[i].quaternion); }
    const [f0, f1, t0, t1, pole, dir, gp, hd] = V.v, [R1, R2, R3, R4, F0, F1, R5] = V.q;
    f0.copy(P[13]); f1.copy(P[16]); F0.copy(Q[13]); F1.copy(Q[16]);
    // Away from the blast, in his own frame.
    const yaw = q.yaw + m.yaw, c = Math.cos(yaw), s = Math.sin(yaw);
    const dx = -(S.ax * c - S.az * s), dz = -(S.ax * s + S.az * c);
    const F = m.fight, kneel = F && F.w > 0 ? F.knee * F.k : 0;
    const moving = m.dodge && m.dodge.on ? m.dodge.go : q.moving;
    const tall = clamp((P[0].y - 0.5) / 0.35, 0, 1);

    // The first shove along the blast, then he folds down away from it.
    const shove = Math.sin(Math.PI * clamp(t / (stag ? 0.6 : 0.45), 0, 1)) * (stag ? 1 : 0.5) * Math.min(1, amp);
    const drop = (stag ? 0.16 : moving ? 0.1 : 0.24) * a * tall * (1 - kneel);
    P[0].y -= drop;
    if (stag) { P[0].x += dx * 0.08 * shove; P[0].z += dz * 0.08 * shove; }
    const lean = (moving ? 0.22 : 0.42) * a * (1 - 0.3 * kneel);
    const lx = dx * (0.4 * shove + 0.16 * a), lz = dz * 0.4 * shove * (stag ? 1.2 : 0.7) + lean * (stag ? 0.6 : 1);
    const turn = S.side * 0.45 * a;
    tip(R1, lx * 0.5, lz * 0.5, turn * 0.4); tip(R2, lx * 0.5, lz * 0.5, turn * 0.6);
    put(1); Q[1].premultiply(R1);
    put(2); Q[2].premultiply(R1).premultiply(R2);
    tip(R3, 0, 0.3 * a, S.side * 0.6 * a);
    put(3); Q[3].premultiply(R1).premultiply(R2).premultiply(R5.identity().slerp(R3, 0.5));
    put(4); Q[4].premultiply(R1).premultiply(R2).premultiply(R3);
    for (let i = 5; i < 11; i++) { put(i); Q[i].premultiply(R1).premultiply(R2); }

    // The rifle comes down and in, in the right hand.
    const gun = m.s.rifle;
    R4.multiplyQuaternions(Q[10], gun.quaternion);
    dir.set(0, 0, 1).applyQuaternion(R4);
    const dip = V.q[7].setFromAxisAngle(t0.crossVectors(dir, V.Y).normalize(), -0.18 * a);
    t1.copy(P[10]); t1.y -= 0.16 * a; t1.lerp(t0.set(-0.12, -0.15, 0.22).applyQuaternion(Q[2]).add(P[2]), 0.5 * a);
    if (stag) { t1.x -= 0.15 * shove; t1.y += 0.12 * shove; }
    reachTo(8, t1, pole.set(-0.8, -1, -0.3), env, R5.copy(Q[10]).premultiply(dip));

    // The left forearm goes up across the face, toward the blast.
    const arm = bell(t, 0.02, S.fall + 0.04, S.fall + S.lie, S.dur - 0.08) * clamp(0.5 + amp, 0, 1);
    S.arm = arm; S.offL = arm;
    // Frame of the head, kept mostly upright.
    hd.copy(P[4]);
    const bx = clamp(-dx, -0.6, 1), bz = clamp(-dz, -0.3, 1);
    // Square to the shoulders, so the forearm lies across the brow whichever way he is bladed.
    const fw = V.v[8].set(0, 0, 1).applyQuaternion(Q[2]).setY(0).normalize(), lf = V.v[9].set(fw.z, 0, -fw.x);
    const back = bz < 0 ? 1 : 0; // from behind: over the helmet
    gp.copy(hd).addScaledVector(lf, -0.13 + bx * 0.04).addScaledVector(fw, 0.2 - back * 0.08);
    gp.y += 0.07 + back * 0.1;
    t0.lerpVectors(P[7], gp, arm);
    t0.addScaledVector(lf, Math.sin(Math.PI * arm) * 0.08).addScaledVector(fw, Math.sin(Math.PI * arm) * 0.08);
    pole.copy(lf).addScaledVector(fw, 0.8); pole.y = 0.25;
    reachTo(5, t0, pole, arm, R5.copy(Q[7]));
    Q[7].slerp(Q[6], arm);

    // Legs.
    if (stag && S.held) stepFeet(m, q, S, f0, f1, env);
    if (drop > 1e-4 || stag) {
      put(11); put(12); put(13); stride(11, f0, F0);
      put(14); put(15); put(16); stride(14, f1, F1);
    }
    B[0].position.copy(P[0]);
    const last = drop > 1e-4 || stag ? 17 : 11;
    for (let i = 1; i < last; i++) B[i].quaternion.copy(Q[UP[i]]).invert().multiply(Q[i]);
  }

  /** Two catching steps: each foot stays put on the ground until its turn to follow. */
  function stepFeet(m, q, S, f0, f1, env) {
    const yaw = q.yaw + m.yaw, c = Math.cos(yaw), s = Math.sin(yaw), k = m.s.holder.scale.x;
    const g = m.dodge;
    if (!S.feet) {
      const W = (f) => [g.x + (-f.x * c - f.z * s) * k, g.z + (f.x * s - f.z * c) * k, f.y];
      const a = W(f0), b = W(f1);
      // The foot on the side he is thrown toward steps first.
      const first = (a[0] - b[0]) * S.ux + (a[1] - b[1]) * S.uz > 0 ? 0 : 1;
      S.feet = { a: [a, b], first };
    }
    const T = S.fall * 1.15;
    for (let f = 0; f < 2; f++) {
      const o = S.feet.a[f], lead = f === S.feet.first;
      // The leading foot goes in one long step, the other follows in one more.
      const p = lead ? ramp(S.t, 0.04, T * 0.55) : ramp(S.t, T * 0.45, T);
      const p2 = lead ? ramp(S.t, T * 0.8, T * 1.25) : 1;
      const share = lead ? 0.75 * p + 0.25 * p2 : p;
      const X = o[0] + S.ux * S.go * share - g.x, Z = o[1] + S.uz * S.go * share - g.z;
      const out = f ? f1 : f0;
      const lift = Math.sin(Math.PI * p) * 0.1 + (lead ? Math.sin(Math.PI * p2) * 0.05 : 0);
      const w = S.t > S.fall + S.lie ? env : 1;
      out.x = lerp(out.x, -(X * c - Z * s) / k, w); out.z = lerp(out.z, -(X * s + Z * c) / k, w);
      out.y = lerp(out.y, o[2] + lift, w);
    }
  }

  function pose(m, q, dt) {
    const S = m.shock;
    if (!S.on || S.phase !== 'act' || S.wait > 0) return;
    tools();
    if (S.kind === 'knock' || S.kind === 'dive') poseDown(m, q, S);
    else poseGuard(m, q, S, dt);
  }

  function reset(m) {
    const S = m && m.shock;
    if (!S) return;
    S.held = false; S.flee = false; S.watch = 0;
    end(m, S);
    S.cool = S.downCool = S.worn = 0;
  }

  /** How far down a man is, for a fall should he be killed now. */
  const belly = (s) => { const S = s.idle && s.idle.shock; return S && S.on && S.belly > 0.2 ? S.belly : 0; };
  const supine = (s) => belly(s) > 0 && s.idle.shock.back;

  /** Add the wrecks about (x, z) to a list of hulls a falling man keeps clear of. */
  function wrecksAbout(g, x, z, out) {
    const W = g && g.wrecks && g.wrecks.list;
    if (!W) return;
    for (let i = 0; i < W.length; i++) {
      const r = W[i].key, v = r && r.v;
      if (!v || !v.obj || !v.u || r.sink >= 0.35) continue;
      const p = v.obj.position, d = v.drive;
      if (Math.abs(p.x - x) > 12 || Math.abs(p.z - z) > 12 || (d && out.includes(d))) continue;
      const size = D.Crash ? D.Crash.size(v.u.type) : d && d.hl ? [d.hl, d.hw] : null;
      if (size && hyp(p.x - x, p.z - z) < size[0] + 6) out.push({ x: p.x, z: p.z, heading: v.hull || 0, hl: size[0], hw: size[1] });
    }
  }

  /** For inspection: set off a blast at world (x, z). */
  function blast(g, kind, x, z) {
    const f = { type: 'explode', x: x / 10, y: z / 10, life: 0.2, r: 0.4 };
    if (kind === 'tank') f.kill = 'vehicle'; else if (kind === 'building') f.kill = 'building';
    else if (kind !== 'boom') { f.impact = true; f.wk = 'shell'; f.heavy = kind === 'heavy'; }
    g.fx.push(f);
    return f;
  }

  /** Exchange what is heard and who reacts with another set, kept by js/fp/airshock.js while it records poses. */
  function swap(o) {
    const was = { seed, kit, hulls, stones, folk, game, live: Array.from(live), ear: Object.assign({}, ear), stats: Object.assign({}, stats) };
    seed = o.seed || 213; kit = o.kit || null; hulls = o.hulls || []; stones = o.stones || []; folk = o.folk || null; game = o.game || null;
    live.clear(); if (o.live) for (const S of o.live) live.add(S);
    Object.assign(ear, o.ear || { game: null, seen: new WeakSet(), log: [], seq: 0, n: -1, tail: null, by: null, fires: [] });
    if (o.stats) Object.assign(stats, o.stats);
    return was;
  }

  const api = (D.FPShock = { on: true, stats, KINDS, BURN, squad, move, pose, reset, hot, belly, supine, wrecksAbout, blast, force: null, swap, count: () => live.size });
})(typeof window !== 'undefined' ? window : globalThis);
