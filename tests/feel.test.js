'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

describe('Ornithopter hover transitions', () => {
  const dt = 1 / 60, bounds = { w: 4000, h: 4000 };
  const craft = () => ({ x: 2000, y: 130, z: 2000, heading: 0.4, wantHeading: 0.4, pitch: 0, wantPitch: 0, roll: 0, speed: 38, pace: 38, takeoff: 0 });
  const fly = (f, input, n) => {
    let v;
    for (let i = 0; i < n; i++) {
      const { x, y, z } = f;
      D.FPFlight.step(f, input, dt, () => 0, bounds);
      v = [(f.x - x) / dt, (f.y - y) / dt, (f.z - z) / dt];
    }
    return v;
  };
  const jump = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('carries a dive or climb into the hover and settles', () => {
    for (const lift of [-1, 1]) {
      const f = craft();
      const before = fly(f, { lift }, 90);
      assert.ok(Math.abs(before[1]) > 10);
      D.FPFlight.hover(f, true);
      const j = jump(before, fly(f, {}, 1));
      assert.ok(j < 4, 'velocity jumped ' + j);
      assert.ok(Math.hypot(...fly(f, {}, 240)) < 0.05);
    }
  });

  it('carries hover drift back into flight and lets it die away', () => {
    for (const input of [{ strafe: 1 }, { strafe: -1 }, { lift: 1 }, { lift: -1 }, { throttle: -1 }]) {
      const f = craft();
      D.FPFlight.hover(f, true);
      const before = fly(f, input, 120);
      D.FPFlight.hover(f, false);
      const j = jump(before, fly(f, {}, 1));
      assert.ok(j < 3, JSON.stringify(input) + ' jumped ' + j);
      const v = fly(f, {}, 300);
      const d = D.FPFrame.dir(f.heading);
      assert.ok(Math.abs(v[2] * d.x - v[0] * d.z) < 0.05 && Math.abs(v[1]) < 0.05);
      assert.ok(v[0] * d.x + v[2] * d.z > 30);
    }
  });

  it('stays continuous when hover is toggled twice in quick succession', () => {
    const f = craft();
    D.FPFlight.hover(f, true);
    let v = fly(f, { strafe: 1, lift: 1 }, 120);
    for (let i = 0; i < 4; i++) {
      D.FPFlight.hover(f);
      const next = fly(f, {}, 1);
      assert.ok(jump(v, next) < 3, 'velocity jumped ' + jump(v, next));
      v = fly(f, {}, 5);
    }
  });

  it('does not dive into the ground when hovering out of a dive', () => {
    const f = craft();
    f.y = 40;
    fly(f, { lift: -1, boost: true }, 50);
    D.FPFlight.hover(f, true);
    for (let i = 0; i < 180; i++) {
      fly(f, {}, 1);
      assert.ok(f.y >= D.FPFlight.MIN_ALT * 0.6 - 1e-6);
    }
  });
});

describe('Chase camera near buildings', () => {
  const C = D.FPControls;
  const walls = [{ x0: 140, z0: 690, x1: 160, z1: 710, top: 14 }, { x0: 170, z0: 660, x1: 190, z1: 680, top: 9 }];
  const inside = (c, k) => {
    const x = c.px + (c.x - c.px) * k, y = c.py + (c.y - c.py) * k, z = c.pz + (c.z - c.pz) * k;
    return walls.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && y < b.top);
  };

  it('leaves the full boom in the open', () => {
    assert.equal(C.room(C.chase(400, 0, 400, 7, 3, 1, -0.1, 1), walls), 1);
    assert.equal(C.room(C.chase(168, 0, 700, 7, 3, Math.PI, -0.1, 1), walls), 1);
  });

  it('draws in smoothly while swinging past corners and never enters a wall', () => {
    for (const [x, z] of [[168, 700], [163, 713], [165, 685]]) {
      for (const pitch of [-0.1, -0.4]) {
        let k = null, least = 1;
        for (let i = 0; i < 240; i++) {
          const c = C.chase(x, 0, z, 7, 3, (i * 1.7) / 60, pitch, 1);
          const want = C.room(c, walls);
          const next = k == null ? want : C.pull(k, want, 1 / 60);
          if (k != null) assert.ok(Math.abs(next - k) * c.dist < 1, 'jumped ' + Math.abs(next - k) * c.dist);
          assert.ok(!inside(c, next));
          least = Math.min(least, (k = next));
        }
        assert.ok(least < 0.8);
      }
    }
  });

  it('draws in smoothly while driving past a building', () => {
    let k = null;
    for (let i = 0; i < 400; i++) {
      const c = C.chase(120 + i * 0.2, 0, 715, 7, 3, Math.PI / 2 - 0.3, -0.1, 1);
      const want = C.room(c, walls);
      if (k != null) assert.ok(Math.abs(want - k) * c.dist < 1, 'jumped ' + Math.abs(want - k) * c.dist);
      assert.ok(!inside(c, want));
      k = want;
    }
  });
});
