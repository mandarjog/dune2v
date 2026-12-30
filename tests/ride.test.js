'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const R = D.FPRide;
const flat = () => 0;
const waves = (amp, len = 16) => (x) => amp * Math.sin((2 * Math.PI * x) / len);
const DEG = 180 / Math.PI;

/** A combat tank driven the way the pilot model drives it. */
function rig(o = {}) {
  const s = R.create({ type: 'combatTank', len: 7.4, top: 12 });
  const car = { x: 0, z: 0, heading: 0, speed: o.speed || 0, t: 0 };
  const inp = { heightAt: o.heightAt || flat, ground: o.ground || 'sand' };
  const dt = o.dt || 1 / 60;
  const rows = [];
  R.step(s, 0, Object.assign(inp, car));
  /** Drive for `secs` toward speed `to`, turning at `yaw` rad/s. */
  function drive(secs, to, yaw = 0) {
    const seen = [];
    const n = Math.round(secs / dt);
    for (let i = 0; i < n; i++) {
      const rate = (Math.abs(to) < Math.abs(car.speed) ? 28.8 : 16) * dt;
      const was = car.speed;
      car.speed = was < to ? Math.min(to, was + rate) : Math.max(to, was - rate);
      const mid = (was + car.speed) / 2, along = car.heading + (yaw * dt) / 2;
      car.heading += yaw * dt;
      car.x += Math.cos(along) * mid * dt;
      car.z += Math.sin(along) * mid * dt;
      car.t += dt;
      R.step(s, dt, Object.assign(inp, car, { accel: (car.speed - was) / dt, yaw }));
      const row = { t: car.t, y: s.hull.y, pitch: s.hull.pitch, roll: s.hull.roll, camY: s.cam.y, camPitch: s.cam.pitch, cabPitch: s.cab.pitch - s.cam.pitch, cabRoll: s.cab.roll, shake: s.shake };
      seen.push(row);
      rows.push(row);
    }
    return seen;
  }
  return { s, car, inp, rows, drive };
}

const peak = (rows, k) => Math.max(...rows.map((r) => Math.abs(r[k])));
const rms = (rows, k) => Math.sqrt(rows.reduce((a, r) => a + r[k] * r[k], 0) / rows.length);
const cruising = (o) => {
  const r = rig(o);
  r.drive(5, r.car.speed);
  return r;
};

describe('FPRide', () => {
  it('rests still when parked', () => {
    const r = rig({ heightAt: waves(0.5) });
    for (const row of r.drive(2, 0)) assert.equal(row.y + row.pitch + row.roll + row.camY + row.cabPitch, 0);
  });

  it('rocks and shudders pulling away, then settles', () => {
    const r = rig();
    const away = r.drive(1.5, 7.2);
    assert.ok(Math.max(...away.map((q) => q.pitch)) * DEG > 1, 'nose lifts');
    assert.ok(Math.min(...away.map((q) => q.pitch)) < -0.002, 'and rocks back');
    assert.ok(peak(away, 'shake') > 0.6);
    assert.ok(peak(away, 'camY') > 0.015);
    assert.ok(peak(away, 'cabPitch') * DEG > 0.5);
    r.drive(3.5, 7.2);
    const steady = r.drive(4, 7.2);
    for (const k of ['y', 'pitch', 'roll', 'camY', 'camPitch', 'cabPitch', 'cabRoll', 'shake']) {
      assert.ok(peak(steady, k) < peak(away, k) * 0.08, k + ' settles');
    }
  });

  it('dips the nose under hard braking, less than pulling away lifts it', () => {
    const away = rig().drive(1.5, 7.2);
    const stop = cruising({ speed: 7.2 }).drive(2, 0);
    assert.ok(Math.min(...stop.map((q) => q.pitch)) * DEG < -0.5);
    assert.ok(peak(stop, 'pitch') < peak(away, 'pitch'));
    assert.ok(peak(stop, 'shake') < peak(away, 'shake'));
  });

  it('does not mistake the last tick of a stop for pulling away', () => {
    const r = cruising({ speed: 1 });
    for (let i = 0; i < 3; i++) R.step(r.s, 1 / 60, Object.assign(r.inp, { speed: 0, accel: -20 }));
    assert.equal(r.s.effort, 0);
    assert.ok(r.s.hull.pitch < 0);
  });

  it('leans out of a sharp turn, more than out of a gentle one', () => {
    const sharp = cruising({ speed: 7.2 }).drive(1, 7.2, 1.7);
    const gentle = cruising({ speed: 7.2 }).drive(1, 7.2, 0.4);
    const left = cruising({ speed: 7.2 }).drive(1, 7.2, -1.7);
    assert.ok(Math.max(...sharp.map((q) => q.roll)) * DEG > 0.5);
    assert.ok(Math.min(...left.map((q) => q.roll)) * DEG < -0.5);
    assert.ok(peak(gentle, 'roll') < peak(sharp, 'roll') * 0.5);
  });

  it('stays calm on a constant slope', () => {
    const r = cruising({ speed: 7.2, heightAt: (x) => x * 0.1 });
    const rows = r.drive(3, 7.2);
    assert.ok(Math.abs(r.s.ground.pitch - Math.atan(0.1)) < 1e-6);
    assert.ok(peak(rows, 'pitch') < 0.001 && peak(rows, 'y') < 0.002);
  });

  it('answers undulations in proportion to their size and the speed', () => {
    const feel = (amp, speed) => cruising({ speed, heightAt: waves(amp) }).drive(8, speed);
    const small = feel(0.15, 7), mid = feel(0.3, 7), big = feel(0.5, 7), slow = feel(0.5, 3.5);
    for (const k of ['y', 'pitch', 'camPitch', 'cabPitch']) {
      assert.ok(rms(small, k) < rms(mid, k) && rms(mid, k) < rms(big, k), k + ' grows with size');
      assert.ok(rms(slow, k) < rms(big, k) * 0.6, k + ' grows with speed');
    }
    assert.ok(peak(big, 'pitch') * DEG > 0.8);
  });

  it('keeps faster classes composed at their own cruise', () => {
    const s = R.create({ type: 'trike', len: 4.2, top: 22 });
    const o = { x: 0, z: 0, heading: 0, speed: 13.2, heightAt: waves(0.2) };
    const rows = [];
    for (let i = 0; i < 600; i++) {
      o.x += 13.2 / 60;
      R.step(s, 1 / 60, o);
      if (i > 120) rows.push({ pitch: s.hull.pitch });
    }
    assert.ok(peak(rows, 'pitch') * DEG > 0.1 && peak(rows, 'pitch') * DEG < 1.5);
  });

  it('is pressed down in a dip and lifted over a crest', () => {
    const hump = (a) => (x) => a * Math.exp(-((x - 60) ** 2) / 18);
    const at = (a) => {
      const r = cruising({ speed: 7, heightAt: hump(a) });
      r.drive(60 / 7 - 5, 7);
      return r.s.hull.y;
    };
    assert.ok(at(0.8) > 0.005);
    assert.ok(at(-0.8) < -0.005);
  });

  it('is a little livelier on rock than on sand', () => {
    const on = (ground) => cruising({ speed: 10, ground }).drive(6, 10);
    const sand = on('sand'), rock = on('pebbles');
    assert.ok(rms(rock, 'y') > rms(sand, 'y') * 4);
    assert.ok(peak(rock, 'y') < 0.03 && peak(rock, 'pitch') * DEG < 0.6);
  });

  it('keeps within its travel over extreme ground', () => {
    const r = cruising({ speed: 20, heightAt: (x, z) => 3 * Math.sin(x * 0.8) + 2 * Math.sin(z + x * 0.5) });
    const rows = r.drive(4, 20, 1.7);
    assert.ok(peak(rows, 'y') <= 0.09 && peak(rows, 'pitch') <= 0.05 && peak(rows, 'roll') <= 0.04);
  });

  it('behaves the same at any frame rate', () => {
    const run = (fps) => {
      const r = rig({ dt: 1 / fps, heightAt: waves(0.4) });
      const at = [];
      for (const [to, yaw] of [[7.2, 0], [7.2, 1.7], [0, 0]]) {
        for (let i = 0; i < 5; i++) at.push(r.drive(0.2, to, yaw).pop());
      }
      return { at, top: ['pitch', 'roll', 'y'].map((k) => peak(r.rows, k)) };
    };
    const ref = run(240);
    for (const fps of [30, 60, 120]) {
      const got = run(fps);
      got.top.forEach((v, j) => assert.ok(Math.abs(v - ref.top[j]) < ref.top[j] * 0.06, `${fps} fps peak ${j}: ${v} vs ${ref.top[j]}`));
      got.at.forEach((q, i) => {
        for (const k of ['pitch', 'roll', 'y']) assert.ok(Math.abs(q[k] - ref.at[i][k]) < 0.004, `${fps} fps ${k} at ${i}: ${q[k]} vs ${ref.at[i][k]}`);
      });
    }
  });

  it('works from speed and heading alone', () => {
    const s = R.create({ type: 'combatTank', len: 7.4, top: 12 });
    const o = { x: 0, z: 0, heading: 0, speed: 0, heightAt: flat };
    let top = 0;
    for (let i = 0; i < 60; i++) {
      if (i % 3 === 0) o.speed = Math.min(7.2, o.speed + 0.8);
      o.x += o.speed / 60;
      top = Math.max(top, R.step(s, 1 / 60, o).hull.pitch);
    }
    assert.ok(top * DEG > 1);
  });

  it('moves smoothly from frame to frame', () => {
    const r = rig({ heightAt: waves(0.5) });
    r.drive(4, 7.2);
    r.drive(1, 7.2, 1.7);
    r.drive(2, 0);
    for (let i = 1; i < r.rows.length; i++) {
      assert.ok(Math.abs(r.rows[i].pitch - r.rows[i - 1].pitch) < 0.006);
      assert.ok(Math.abs(r.rows[i].camY - r.rows[i - 1].camY) < 0.015);
    }
  });

  it('turns hull motion into the frame of the view', () => {
    const r = rig();
    r.drive(0.4, 7.2);
    const ahead = r.s.cam.pitch;
    R.step(r.s, 0, Object.assign(r.inp, { look: Math.PI }));
    assert.ok(Math.abs(r.s.cam.pitch + ahead) < 0.01);
    R.step(r.s, 0, Object.assign(r.inp, { look: Math.PI / 2 }));
    assert.ok(r.s.cam.roll < 0, 'looking right, a lifted nose raises the left of the view');
  });

  it('settles at once after a jump across the map', () => {
    const r = rig({ heightAt: (x) => (x > 100 ? x * 0.2 : 0) });
    r.drive(0.4, 7.2);
    R.step(r.s, 0, Object.assign(r.inp, { x: 200, accel: 0 }));
    assert.equal(r.s.hull.pitch, 0);
    assert.ok(Math.abs(r.s.ground.pitch - Math.atan(0.2)) < 1e-6);
  });
});

describe('other vehicles over uneven ground', () => {
  const long = { len: 8.4, grip: [-3.6, 3.6], tread: 1.3 };
  const short = { len: 4.2, grip: [-1.3, 1.8], tread: 0.85 };
  /** Swells on the 2.5 m grid the terrain uses, read back linearly. */
  const knot = (i) => 0.35 * Math.sin(i * 2.5 * 0.35) + 0.06 * Math.sin(i * 2.5 * 0.8 + 1);
  const swells = (x) => { const f = x / 2.5, i = Math.floor(f); return knot(i) + (knot(i + 1) - knot(i)) * (f - i); };
  const run = (info, speed, fps, secs, ground = swells) => {
    const s = R.seat(info), dt = 1 / fps, out = [];
    R.carry(s, dt, 0, 0, 0, ground);
    for (let i = 1; i <= Math.round(secs * fps); i++) {
      const x = i * dt * speed;
      R.carry(s, dt, x, 0, 0, ground);
      out.push({ x, y: s.y, pitch: s.pitch });
    }
    return { s, out };
  };

  it('sits on a slope from the first frame', () => {
    const s = R.carry(R.seat(short), 1 / 60, 10, 5, 0, (x, z) => 0.1 * x + 0.05 * z);
    assert.ok(Math.abs(s.y - 1.25) < 1e-6);
    assert.ok(Math.abs(s.pitch - Math.atan(0.1)) < 1e-6);
    assert.ok(s.roll > 0.04 && s.roll < 0.06);
  });

  it('keeps up with the ground at speed, forwards and in reverse', () => {
    for (const [info, v] of [[long, 12], [short, 22], [long, -6]]) {
      const { out } = run(info, v, 60, 6);
      for (const o of out.slice(120)) {
        const ideal = R.carry(R.seat(info), 0, o.x, 0, 0, swells);
        assert.ok(Math.abs(o.pitch - ideal.pitch) < 0.035, 'pitch lags');
        assert.ok(Math.abs(o.y - ideal.y) < 0.06, 'height lags');
      }
    }
  });

  it('rounds off the kinks of the height grid', () => {
    const dt = 1 / 60, { out } = run(long, 12, 60, 6);
    let raw = 0, now = 0;
    for (let i = 120; i < out.length - 1; i++) {
      const acc = (f) => Math.abs(f(out[i + 1]) - 2 * f(out[i]) + f(out[i - 1])) / dt / dt;
      raw = Math.max(raw, acc((o) => swells(o.x)));
      now = Math.max(now, acc((o) => o.y));
    }
    assert.ok(now < raw / 4, `${now} vs ${raw}`);
  });

  it('comes to rest without rocking after a sudden stop', () => {
    const { s, out } = run(long, 12, 60, 2.3), x = out[out.length - 1].x;
    const end = R.carry(R.seat(long), 0, x, 0, 0, swells).pitch;
    let over = 0;
    const side = Math.sign(s.pitch - end);
    for (let i = 0; i < 180; i++) over = Math.max(over, -side * (R.carry(s, 1 / 60, x, 0, 0, swells).pitch - end));
    assert.ok(over < 0.01, `overshoot ${over}`);
    assert.ok(s.rest && Math.abs(s.pitch - end) < 1e-3);
    let reads = 0;
    R.carry(s, 1 / 60, x, 0, 0, (a) => (reads++, swells(a)));
    assert.equal(reads, 0);
  });

  it('rides alike at 30 and 120 frames a second', () => {
    const a = run(long, 12, 30, 4).s, b = run(long, 12, 120, 4).s;
    assert.ok(Math.abs(a.y - b.y) < 0.01 && Math.abs(a.pitch - b.pitch) < 0.005);
  });
});
