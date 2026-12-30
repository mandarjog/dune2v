'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
const hullOf = (o) => o.children[0].levels[0].object;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
});

describe('commander roof gun', () => {
  for (const type of ['siegeTank', 'combatTank']) {
    it(`the Harkonnen ${type} barrel swings clear of its own hull`, () => {
      const o = D.FPWW1.build(type, 'enemy', true);
      o.updateMatrixWorld(true);
      const hull = hullOf(o), t = o.getObjectByName('turret');
      const len = -t.getObjectByName('muzzle').position.z;
      const rc = new THREE.Raycaster();
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2, dx = Math.sin(a), dz = -Math.cos(a);
        for (const dy of [0.3, 0.38, 0.46]) {
          rc.set(new THREE.Vector3(t.position.x, t.position.y + dy, t.position.z), new THREE.Vector3(dx, 0, dz));
          rc.far = len + 0.3;
          assert.equal(rc.intersectObject(hull, false).length, 0, `barrel hits the hull at ${i * 10} degrees`);
        }
      }
    });
  }
});

/** Whether the segment from a to b crosses any triangle of the flat position list P. */
function crosses(P, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  for (let i = 0; i < P.length; i += 9) {
    const ax = P[i], ay = P[i + 1], az = P[i + 2], bx = P[i + 3], by = P[i + 4], bz = P[i + 5], cx = P[i + 6], cy = P[i + 7], cz = P[i + 8];
    if ((ax < x0 && bx < x0 && cx < x0) || (ax > x1 && bx > x1 && cx > x1) || (ay < y0 && by < y0 && cy < y0) || (ay > y1 && by > y1 && cy > y1) || (az < z0 && bz < z0 && cz < z0) || (az > z1 && bz > z1 && cz > z1)) continue;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
    const det = ux * px + uy * py + uz * pz;
    if (Math.abs(det) < 1e-12) continue;
    const tx = a.x - ax, ty = a.y - ay, tz = a.z - az;
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (t >= 0 && t <= 1) return true;
  }
  return false;
}
/** Hull triangles that reach into the box around c. */
function hullNear(o, c, r, y0, y1) {
  const P = hullOf(o).geometry.attributes.position.array, out = [];
  for (let i = 0; i < P.length; i += 9) {
    const lo = (k) => Math.min(P[i + k], P[i + 3 + k], P[i + 6 + k]), hi = (k) => Math.max(P[i + k], P[i + 3 + k], P[i + 6 + k]);
    if (hi(1) < y0 || lo(1) > y1 || hi(0) < c.x - r || lo(0) > c.x + r || hi(2) < c.z - r || lo(2) > c.z + r) continue;
    for (let k = 0; k < 9; k++) out.push(P[i + k]);
  }
  return out;
}
const built = new Map();
function commander(seat, type) {
  const key = seat + type;
  if (!built.has(key)) {
    const o = D.FPWW1.build(type, seat, true);
    o.updateMatrixWorld(true);
    built.set(key, o);
  }
  return built.get(key);
}

describe('commander roof guns of every house', () => {
  const houses = { player: 'Atreides', enemy: 'Harkonnen', p2: 'Ordos' };
  for (const seat in houses) for (const type of ['trike', 'quad', 'combatTank', 'siegeTank']) {
    it(`the ${houses[seat]} ${type} roof gun sits on its hull and swings clear through its pitch range`, () => {
      const o = commander(seat, type);
      if (!o.userData.roof) return; // these keep their own turret
      const m = D.FPWW1.mounts(o)[0], c = m.t.position, len = -m.muzzle.position.z - 0.1;
      const V = (x, y, z) => new THREE.Vector3(x, y, z);
      const P = hullNear(o, c, len + 0.6, c.y - 0.3, c.y + 1.6);
      for (const [x, z] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
        assert.ok(crosses(P, V(c.x + x, c.y + 0.05, c.z + z), V(c.x + x, c.y - 0.03, c.z + z)), 'the turntable floats above the hull');
      }
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        for (const [h, r] of [[0.06, 0.45], [0.25, 0.65]]) {
          assert.ok(!crosses(P, V(c.x, c.y + h, c.z), V(c.x + Math.sin(a) * r, c.y + h, c.z + Math.cos(a) * r)), 'the mount stands inside the hull');
        }
      }
      // Segments along the barrel, in the gun's frame: [x, y, from, to].
      const heavy = D.config.units[type].weapon.kind === 'shell';
      const lines = heavy
        ? [[0, 0, 0.2, len], [0, -0.08, 0.2, len], [0.08, 0, 0.2, len], [-0.08, 0, 0.2, len], [0, -0.2, 0.2, len * 0.46]]
        : [[0.14, 0, 0.2, len], [-0.14, 0, 0.2, len], [0.14, -0.04, 0.2, len * 0.75], [-0.14, -0.04, 0.2, len * 0.75]];
      for (const pitch of [-0.12, -0.06, 0, 0.15, 0.3]) for (let i = 0; i < 72; i++) {
        const yaw = (i / 72) * Math.PI * 2;
        assert.equal(D.FPWW1.aim([m], yaw, 0, pitch), m, 'the gun can bear all round');
        m.t.updateMatrixWorld(true);
        for (const [x, y, f0, f1] of lines) {
          const a = V(x, y, -f0).applyMatrix4(m.gun.matrixWorld), b = V(x, y, -f1).applyMatrix4(m.gun.matrixWorld);
          assert.ok(!crosses(P, a, b), `barrel hits the hull at ${i * 5} degrees, pitch ${pitch}`);
        }
      }
    });
  }

  it('stowed hull guns rest inside their own arc, clear of the hull', () => {
    const o = commander('p2', 'quad');
    const stowed = o.children.filter((c) => c.name === 'stowed');
    assert.ok(stowed.length >= 3);
    for (const t of stowed) {
      const [c, w] = t.userData.arc, g = t.getObjectByName('gun');
      assert.ok(Math.abs(t.rotation.y - c) <= w + 1e-6, 'stowed gun points outside its arc');
      const P = hullNear(o, t.position, 1.2, t.position.y - 0.2, t.position.y + 0.2);
      for (const x of [-0.04, 0, 0.04]) {
        const a = new THREE.Vector3(x, 0, -0.15).applyMatrix4(g.matrixWorld), b = new THREE.Vector3(x, 0, -0.8).applyMatrix4(g.matrixWorld);
        assert.ok(!crosses(P, a, b), 'stowed gun runs into the hull');
      }
    }
  });
});

describe('hull support', () => {
  it('the Holt harvester has a chassis joining its hull to its tracks', () => {
    const o = D.FPWW1.build('harvester', 'player');
    const P = hullNear(o, { x: 0, z: 0 }, 1.3, 0.3, 1.1);
    for (const s of [-1, 1]) assert.ok(crosses(P, new THREE.Vector3(s * 0.5, 0.1, 0.013), new THREE.Vector3(s * 0.5, 0.8, 0.013)));
  });
});
