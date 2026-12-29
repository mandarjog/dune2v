'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const DT = 1 / 60;
const tank = (extra) => Object.assign({ type: 'combatTank', top: 12, travel: false }, extra);

/** Step the hull, asserting on every frame that it moves only along its own axis. */
function run(s, secs, target, o, seen) {
  for (let t = 0; t < secs; t += DT) {
    const p = typeof target === 'function' ? target(t) : target;
    const x = s.x;
    const z = s.z;
    const h = s.heading;
    D.FPDrive.step(s, p.x, p.z, DT, typeof o === 'function' ? o(t) : o);
    const dx = s.x - x;
    const dz = s.z - z;
    const m = Math.hypot(dx, dz);
    const side = -Math.sin(s.heading) * dx + Math.cos(s.heading) * dz;
    const along = Math.cos(s.heading) * dx + Math.sin(s.heading) * dz;
    assert.ok(Math.abs(side) < 1e-6, 'hull slid sideways');
    if (m > 1e-6) assert.equal(Math.sign(along), Math.sign(s.speed));
    assert.ok(Math.abs(D.FPFrame.angleDiff(h, s.heading)) <= 3 * DT, 'hull snapped around');
    if (seen) seen(s);
  }
  return s;
}

describe('FPDrive', () => {
  it('drives forward along its heading and stops on the mark', () => {
    const s = D.FPDrive.create(0, 0, 0);
    run(s, 5, (t) => ({ x: t * 12, z: 0 }), (t) => tank({ travel: true, ahead: { x: t * 12 + 10, z: 0 }, left: 100 }));
    assert.ok(Math.abs(s.x - 60) < 3, 'keeps up: ' + s.x);
    assert.ok(s.speed > 10);
    run(s, 3, { x: 60, z: 0 }, tank());
    assert.ok(Math.abs(s.x - 60) < 1.5);
    assert.equal(s.speed, 0);
  });

  it('turns around before driving the other way', () => {
    const s = D.FPDrive.create(0, 0, 0);
    run(s, 10, (t) => ({ x: 0, z: Math.min(80, t * 12) }), tank({ travel: true, ahead: { x: 0, z: 80 }, left: 60 }));
    assert.ok(Math.hypot(s.x, s.z - 80) < 3);
    assert.ok(Math.sin(s.heading) > 0.95, 'faces +z');
  });

  it('ignores small back-and-forth shoves', () => {
    const s = D.FPDrive.create(0, 0, 0);
    run(s, 10, (t) => {
      const k = Math.floor(t * 4) % 2 ? 1 : -1;
      return { x: 1.5 * k, z: 2 * k };
    }, tank());
    assert.deepEqual([s.x, s.z, s.heading], [0, 0, 0]);
  });

  it('backs up for a short hop behind and drives to a larger sideways offset', () => {
    const s = D.FPDrive.create(0, 0, 0);
    let reversed = false;
    run(s, 5, { x: -5, z: 0.5 }, tank(), (q) => (reversed = reversed || q.speed < 0));
    assert.ok(reversed);
    assert.ok(Math.abs(s.x + 5) < 1.5);
    assert.equal(s.heading, 0);
    run(s, 8, { x: -5, z: -8 }, tank());
    assert.ok(Math.hypot(s.x + 5, s.z + 8) < 2);
    assert.equal(s.speed, 0);
  });

  it('does not shuffle back and forth in a jostling crowd', () => {
    const s = D.FPDrive.create(0, 0, 0);
    let flips = 0;
    let last = 0;
    run(s, 20, (t) => ({ x: (Math.floor(t) % 2 ? 3 : -3) + (t > 6 ? 5 : 0), z: 0 }), tank(), (q) => {
      if (Math.abs(q.speed) > 0.5) {
        if (last && Math.sign(q.speed) !== last) flips++;
        last = Math.sign(q.speed);
      }
    });
    assert.equal(flips, 0);
  });

  it('settles on a wanted heading and gets out of the way of another vehicle', () => {
    const s = D.FPDrive.create(0, 0, 0);
    run(s, 3, { x: 0, z: 0 }, tank({ face: 1.2 }));
    assert.ok(Math.abs(s.heading - 1.2) < 0.05);
    const avoid = { x: -1, z: -2, r: 6.4 };
    run(s, 5, { x: 0, z: 0 }, tank({ avoid }));
    assert.ok(Math.hypot(s.x - avoid.x, s.z - avoid.z) > 5);
  });

  it('follows the simulated route around a wall', () => {
    const free = (x, z) => !(x > 20 && x < 30 && z < 30);
    const at = (t) => {
      let d = t * 12;
      const pts = [[10, 0], [10, 36], [40, 36], [40, 0]];
      for (let i = 1; i < pts.length; i++) {
        const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (d <= seg) return { x: pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * d) / seg, z: pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * d) / seg };
        d -= seg;
      }
      return { x: 40, z: 0 };
    };
    const s = D.FPDrive.create(10, 0, 0);
    run(s, 9, at, tank({ travel: true, free }), (q) => assert.ok(free(q.x, q.z)));
    assert.ok(Math.hypot(s.x - 40, s.z) < 4);
  });

  it('reads a lookahead point from a map path', () => {
    const o = D.FPDrive.route(tank(), { x: 1, y: 2, path: [{ x: 2, y: 2 }, { x: 2, y: 4 }] });
    assert.equal(o.travel, true);
    assert.equal(o.left, 30);
    assert.ok(Math.abs(o.ahead.x - 20) < 1e-9 && o.ahead.z > 20);
    assert.equal(D.FPDrive.route(o, { x: 1, y: 2, path: [] }).travel, false);
  });

  describe('in a crowd', () => {
    /** Step several hulls together; each entry is { s, at(t), o(t) }. */
    function together(hulls, secs, seen) {
      const crowd = D.FPDrive.crowd();
      for (let t = 0; t < secs; t += DT) {
        crowd.update(hulls.map((q) => q.s));
        for (const q of hulls) {
          const p = q.at(t);
          const x = q.s.x;
          const z = q.s.z;
          D.FPDrive.step(q.s, p.x, p.z, DT, Object.assign(tank({ crowd }), q.o ? q.o(t) : null));
          const side = -Math.sin(q.s.heading) * (q.s.x - x) + Math.cos(q.s.heading) * (q.s.z - z);
          assert.ok(Math.abs(side) < 1e-6, 'hull slid sideways');
        }
        if (seen) seen(t);
      }
    }
    const still = (x, z) => () => ({ x, z });
    // Two parallel combat tanks are clear of each other once apart by a hull length or width.
    const clear = (a, b) => Math.abs(a.x - b.x) > 6.3 || Math.abs(a.z - b.z) > 3.2;

    it('rolls overlapping parked hulls apart and leaves them there', () => {
      const a = D.FPDrive.create(0, 0, 0);
      const b = D.FPDrive.create(4, 0.5, 0);
      const hulls = [{ s: a, at: still(0, 0) }, { s: b, at: still(4, 0.5) }];
      together(hulls, 6);
      assert.ok(clear(a, b), `still overlapping: ${a.x},${a.z} and ${b.x},${b.z}`);
      assert.ok(Math.hypot(a.x, a.z) < 8 && Math.hypot(b.x - 4, b.z - 0.5) < 8, 'stays near its unit');
      const rest = [a.x, a.z, b.x, b.z];
      together(hulls, 8);
      assert.deepEqual([a.x, a.z, b.x, b.z], rest);
    });

    it('leaves well spaced hulls alone', () => {
      const a = D.FPDrive.create(0, 0, 0);
      const b = D.FPDrive.create(0, 8, 0);
      together([{ s: a, at: still(0, 0) }, { s: b, at: still(0, 8) }], 5);
      assert.deepEqual([a.x, a.z, b.x, b.z], [0, 0, 0, 8]);
    });

    it('does not drive back onto a mark another hull occupies', () => {
      const a = D.FPDrive.create(0, 0, 0);
      const b = D.FPDrive.create(-7.5, 0, 0);
      together([{ s: a, at: still(0, 0) }, { s: b, at: still(-3.5, 0) }], 6);
      assert.ok(clear(a, b));
    });

    it('bears aside from a hull parked on the edge of its route', () => {
      const cross = (withCrowd) => {
        const a = D.FPDrive.create(40, 1.5, 0);
        const b = D.FPDrive.create(0, 0, 0);
        const at = (t) => ({ x: Math.min(80, t * 12), z: 0 });
        const o = (t) => (t * 12 < 80 ? { travel: true, ahead: { x: Math.min(80, t * 12 + 13), z: 0 }, left: 80 - t * 12 } : {});
        let inside = 0;
        // Depth of overlap, summed over time.
        const count = () => (inside += Math.abs(a.x - b.x) < 6.3 ? Math.max(0, 3.2 - Math.abs(a.z - b.z)) * DT : 0);
        if (withCrowd) together([{ s: a, at: still(40, 1.5) }, { s: b, at, o }], 11, count);
        else run(b, 11, at, (t) => tank(o(t)), count);
        assert.ok(Math.hypot(b.x - 80, b.z) < 3, 'arrives: ' + b.x);
        return inside;
      };
      const alone = cross(false);
      const wary = cross(true);
      assert.ok(alone > 0.5);
      assert.ok(wary < alone * 0.5, `overlap ${wary} vs ${alone}`);
    });
  });

  it('rejoins a unit that was teleported', () => {
    const s = D.FPDrive.create(0, 0, 0);
    D.FPDrive.step(s, 200, 0, DT, tank());
    assert.equal(s.x, 200);
  });
});
