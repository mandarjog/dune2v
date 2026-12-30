'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'ejecta.js'));
const E = D.FPEjecta;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
const eye = { x: 0, y: 3, z: -25 };
const G = { dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3], grain: [0.66, 0.44, 0.27] };

function system(budget = 1) {
  const U = (value) => ({ value });
  const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), sunDir: U(new THREE.Vector3(0, 1, 0)), blast: U(null) };
  const group = new THREE.Group();
  const host = { puffs: [], on: true, budget: () => budget, wind: { x: 2, z: 0 }, shown: () => host.on,
    cloud(x, y, z, o) { const p = Object.assign({ x, y, z }, o); host.puffs.push(p); return p; } };
  const S = E.create(THREE, group, shared, host);
  E.reseed(5);
  const run = (secs) => { for (let i = 0; i < Math.round(secs * 60); i++) S.update(1 / 60, eye); };
  const of = (k) => S.list.filter((p) => p.kind === k);
  return { S, host, group, run, of };
}

describe('earth thrown by shell bursts in the tank view', () => {
  it('loads before the effects and is used only in the tank view', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/ejecta.js');
    assert.ok(at > 0 && at < html.indexOf('js/fp/effects.js'));
    const src = read('js/fp/effects.js');
    assert.match(src, /ejecta && !lane && live && !D\.FPEjecta\.off && breachOn\(\)/);
    assert.match(src, /shown: \(\) => !K\.on && !K\.air/);
    assert.match(src, /if \(ejecta\) ejecta\.clear\(\);/);
  });

  it('flies as a thrown grain braked by the air', () => {
    const o = {};
    E.flight(10, 20, 0, 2, 0, o);
    assert.deepEqual([o.x, o.y, o.z], [0, 0, 0]);
    assert.ok(Math.abs(E.flight(10, 0, 0, 2, 20, o).x - 5) < 1e-6, 'reach is speed over drag');
    assert.ok(E.flight(0, 20, 0, 2, 0.5, o).y > 3);
    const heavy = E.flight(0, 20, 0, 2, 2, {}).y, light = E.flight(0, 20, 0, 2, 2, {}, 0.25).y;
    assert.ok(light > heavy, 'fine dust hangs longer');
  });

  it('keeps the body of each throw joined to the crater', () => {
    const { S, host } = system();
    assert.equal(S.burst(0, 0, 0, 0.95, 'sand', G, eye), 2);
    const body = host.puffs.filter((p) => p.solid);
    assert.ok(body.length >= 6);
    // Where each billow comes to rest, and that neighbours along a throw overlap.
    const end = body.map((p) => ({ x: p.x + p.vx / p.drag, y: p.y + p.vy / p.drag, z: p.z + p.vz / p.drag, r: p.s1 * 0.5 }));
    for (let i = 0; i < end.length; i += E.T.links) {
      const chain = end.slice(i, i + E.T.links).concat([{ x: 0, y: 0.5, z: 0, r: 1.5 }]);
      for (let j = 1; j < chain.length; j++) {
        const a = chain[j - 1], b = chain[j], gap = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        assert.ok(gap < (a.r + b.r) * 1.1, `gap ${gap.toFixed(2)}`);
      }
      assert.ok(chain[0].y < 10, 'no tall column');
    }
  });

  it('answers each ground in its own way', () => {
    const count = (k) => { const w = system(); const took = w.S.burst(0, 0, 0, 0.95, k, G, eye); return { took, jets: w.of(E.FINGER).length, clods: w.of(E.CLOD).length, puffs: w.host.puffs.length }; };
    const sand = count('sand'), soil = count('soil'), gravel = count('pebbles'), rock = count('bedrock');
    assert.ok(sand.jets >= 8 && sand.clods === 0);
    assert.ok(soil.clods > 0 && gravel.clods > soil.clods);
    assert.deepEqual([rock.took, rock.jets, rock.puffs], [1, 0, 0]);
    assert.ok(rock.clods > 10);
    assert.equal(count('paved').took, 1);
    assert.equal(system().S.burst(0, 0, 80, 1, 'bedrock', G, eye), 0, 'far rock keeps its plain grit');
    assert.equal(count('spice').took, 2);
  });

  it('replaces the dotted grain cards and loose billows only', () => {
    assert.ok(E.replaces({ spray: 0.14, grav: 12 }, 1));
    assert.ok(E.replaces({ grav: 13, o: null }, 1));
    const thrown = { earth: [0.4, 0.8, 0.7, 0], back: 0.3 }, surge = { earth: [0.4, 1, 1.0, 0], back: 1 }, left = { earth: [0.3, 0.9, 0.8, 0], back: 1 };
    assert.ok(E.replaces(thrown, 2));
    assert.ok(!E.replaces(thrown, 1));
    assert.ok(!E.replaces(surge, 2) && !E.replaces(left, 2) && !E.replaces({ heat: 1, o: [0, 0, 0] }, 2));
  });

  it('fades in and out smoothly and is gone within three seconds', () => {
    const { S, run, of } = system();
    S.burst(0, 0, 0, 0.95, 'pebbles', G, eye);
    const iC = S.mesh.geometry.attributes.iC.array, iA = S.mesh.geometry.attributes.iA.array;
    let prev = new Map();
    for (let f = 0; f < 180; f++) {
      S.update(1 / 60, eye);
      const now = new Map();
      for (let i = 0; i < S.drawn; i++) {
        for (let k = 0; k < 4; k++) assert.ok(Number.isFinite(iA[i * 4 + k]) && Number.isFinite(iC[i * 4 + k]));
        if (iC[i * 4] === E.FINGER) now.set(iC[i * 4 + 1], iC[i * 4 + 3]);
      }
      for (const [k, a] of now) assert.ok(Math.abs(a - (prev.get(k) || 0)) < 0.4);
      for (const [k, a] of prev) if (!now.has(k)) assert.ok(a < 0.05, 'vanished at ' + a);
      prev = now;
    }
    run(0.1);
    assert.equal(S.list.length, 0);
    assert.equal(of(E.CLOD).length, 0);
  });

  it('warms its shader, hides from the inset and keeps to its budget', () => {
    const { S, host, group, run } = system();
    assert.equal(S.mesh.parent, group);
    S.update(0.016, eye);
    assert.equal(S.drawn, 1, 'an empty instance on the first frames');
    for (let i = 0; i < 4; i++) { S.mesh.onBeforeRender(); S.update(0.016, eye); }
    assert.equal(S.drawn, 0);
    assert.equal(S.burst(0, 0, 400, 1, 'sand', G, eye), 0, 'far bursts stay plain');
    for (let i = 0; i < 60; i++) S.burst(i, 0, 0, 1.4, 'pebbles', G, eye);
    assert.ok(S.list.length <= E.MAX);
    run(0.3);
    host.on = false; S.mesh.onBeforeRender();
    assert.equal(S.mesh.geometry.instanceCount, 0);
    host.on = true; S.mesh.onBeforeRender();
    assert.ok(S.mesh.geometry.instanceCount > 0);
    const old = { only: 0 }; S.hide(old); assert.equal(old.only, 3);
    S.drop();
    assert.equal(old.only, 0, 'leaving the tank view gives the plain puffs back');
    assert.ok(host.puffs.every((p) => p.age === p.life));
    S.clear();
    assert.equal(S.mesh.geometry.instanceCount, 0);
    const few = system(0.2), many = system(1);
    few.S.burst(0, 0, 0, 1, 'soil', G, eye); many.S.burst(0, 0, 0, 1, 'soil', G, eye);
    assert.ok(few.S.list.length < many.S.list.length && few.host.puffs.length < many.host.puffs.length);
  });
});
