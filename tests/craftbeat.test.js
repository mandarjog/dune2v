'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'craft.js'));

const C = D.FPCraft;
const dt = 1 / 60, bounds = { w: 20000, h: 20000 }, ground = () => 0;
const craft = (o) => Object.assign({ x: 10000, y: 130, z: 10000, heading: 0.4, wantHeading: 0.4, pitch: 0, wantPitch: 0, roll: 0, speed: 38, pace: 38, takeoff: 0, climb: 0 }, o);

/** Fly with the real model and report the settled beat and the stroke of each fore wing. */
function fly(f, input, pitch) {
  const S = C.beatState();
  const run = (n, each) => {
    for (let i = 0; i < n; i++) {
      if (pitch != null) f.wantPitch = pitch;
      D.FPFlight.step(f, input, dt, ground, bounds);
      f.y = 130;
      C.beat(S, f, dt);
      if (each) each();
    }
  };
  run(240);
  const L = [9, -9], R = [9, -9];
  run(120, () => {
    for (const [side, r] of [[-1, L], [1, R]]) { const a = C.pose(S, side, false).lift; r[0] = Math.min(r[0], a); r[1] = Math.max(r[1], a); }
  });
  return { S, hz: S.rate, left: L[1] - L[0], right: R[1] - R[0] };
}

describe('Ornithopter wingbeat', () => {
  const cruise = fly(craft(), {});

  it('beats harder and faster in a hover and in a climb', () => {
    const hover = fly(craft({ hover: true, speed: 0 }), {});
    const climb = fly(craft(), {}, 0.5);
    for (const r of [hover, climb]) {
      assert.ok(r.hz > cruise.hz * 1.15, `rate ${r.hz}`);
      assert.ok(r.left > cruise.left * 1.25, `stroke ${r.left}`);
    }
  });

  it('glides in a descent', () => {
    const dive = fly(craft(), {}, -0.4);
    assert.ok(dive.left < cruise.left * 0.5, `stroke ${dive.left}`);
  });

  it('sweeps the wings back and quickens under boost', () => {
    const boost = fly(craft({ speed: 90 }), { boost: true });
    assert.ok(boost.hz > cruise.hz * 1.2);
    assert.ok(C.pose(boost.S, 1, false).sweep < C.pose(cruise.S, 1, false).sweep - 0.15);
  });

  it('works the outer wing harder in a turn', () => {
    const right = fly(craft(), { turn: 1 }), left = fly(craft(), { turn: -1 });
    assert.ok(right.left > right.right * 1.3);
    assert.ok(left.right > left.left * 1.3);
  });

  it('bends the tips against the stroke', () => {
    const S = Object.assign({}, cruise.S);
    S.phase = Math.PI / 2; // mid downstroke
    const down = C.pose(S, 1, false);
    S.phase = Math.PI * 1.5;
    const up = C.pose(S, 1, false);
    assert.ok(down.bend > 0.3 && up.bend < -0.1);
    assert.ok(down.twist > 0 && up.twist < 0);
  });

  it('never jumps across abrupt changes of flight', () => {
    const f = craft(), S = C.beatState();
    let last = null, worst = 0;
    const plan = [[{ boost: true }, 0.6], [{ throttle: -1 }, -0.7], [{ turn: 1 }, 0], [{ lift: 1 }, 0], [{ boost: true }, 0]];
    plan.forEach(([input, pitch], k) => {
      if (k === 3) D.FPFlight.hover(f, true);
      for (let i = 0; i < 90; i++) {
        f.wantPitch = pitch;
        D.FPFlight.step(f, input, dt, ground, bounds);
        const before = JSON.stringify(f);
        C.beat(S, f, dt);
        assert.equal(JSON.stringify(f), before);
        const now = [C.pose(S, -1, false), C.pose(S, 1, true)];
        if (last) now.forEach((p, j) => { worst = Math.max(worst, Math.abs(p.lift - last[j].lift)); });
        last = now;
      }
    });
    assert.ok(worst < 0.16, `step ${worst}`);
  });

  it('keeps enough frames in each beat at low frame rates', () => {
    for (const fps of [60, 30, 20, 15]) {
      const S = C.beatState(), f = craft({ hover: true, speed: 0, climb: 14 });
      for (let i = 0; i < fps * 3; i++) C.beat(S, f, 1 / fps);
      assert.ok(S.rate <= C.MAX_HZ);
      assert.ok(fps / S.rate >= 9.99, `${fps} fps: ${fps / S.rate} frames`);
    }
  });
});
