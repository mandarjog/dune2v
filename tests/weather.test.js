'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

describe('Weather', () => {
  it('alternates wind from south to north and west to east, with occasional sandstorms', () => {
    const game = D.Game.create();
    D.Game.startSkirmish(game, D.MAPS.skirmish_large);
    const s = D.Weather.forGame(game);
    assert.equal(s.kind, 'calm');
    const events = [];
    let maxStorm = 0;
    for (let i = 0; i < 4 * 60 * 20; i++) {
      const began = D.Weather.update(game, 0.25);
      if (began && began !== 'calm') events.push({ kind: began, x: s.dir.x, y: s.dir.y });
      assert.ok(s.wind >= 0 && s.wind <= 1 && s.storm >= 0 && s.storm <= 1);
      if (s.kind === 'wind') assert.equal(s.storm, 0);
      maxStorm = Math.max(maxStorm, s.storm);
    }
    const winds = events.filter((e) => e.kind === 'wind');
    const storms = events.filter((e) => e.kind === 'storm');
    assert.ok(winds.length > storms.length);
    assert.ok(storms.length >= 2);
    assert.equal(maxStorm, 1);
    assert.deepEqual([events[0].x, events[0].y], [0, -1], 'first blows south to north');
    assert.deepEqual([events[1].x, events[1].y], [1, 0], 'then west to east');
    assert.ok(s.travel.y < 0 && s.travel.x > 0);
  });

  it('holds a chosen weather and is selectable only in testing', () => {
    const game = D.Game.create();
    D.Game.startSkirmish(game, D.MAPS.skirmish_large);
    assert.equal(D.Weather.selectable(game), false);
    const s = D.Weather.hold(game, 'storm');
    for (let i = 0; i < 400; i++) D.Weather.update(game, 0.5);
    assert.equal(s.kind, 'storm');
    assert.equal(s.storm, 1);
    assert.equal(D.Weather.next(game).kind, 'calm');
    D.Scenario.startMassArmies(game, { perSide: 2, ai: false, sandworms: false });
    assert.equal(D.Weather.selectable(game), true);
  });
});
