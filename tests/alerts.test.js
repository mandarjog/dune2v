'use strict';
const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');

// A minimal DOM and a hand-cranked clock for the chat HUD and the message log.
let now = 0;
let timers = [];
let added = 0;
function advance(ms) {
  now += ms;
  const due = timers.filter((t) => t.at <= now);
  timers = timers.filter((t) => t.at > now);
  for (const t of due) t.fn();
}

function element() {
  const cls = new Set();
  const attrs = {};
  const el = {
    children: [],
    parentNode: null,
    className: '',
    textContent: '',
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle() {}, contains: (c) => cls.has(c) },
    setAttribute: (k, v) => (attrs[k] = v),
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    get firstChild() { return el.children[0] || null; },
    get lastChild() { return el.children[el.children.length - 1] || null; },
    set innerHTML(v) { for (const c of el.children) c.parentNode = null; el.children = []; },
    appendChild(c) { return el.insertBefore(c, null); },
    insertBefore(c, ref) {
      if (c.parentNode) c.parentNode.removeChild(c);
      el.children.splice(ref ? el.children.indexOf(ref) : el.children.length, 0, c);
      c.parentNode = el;
      if (el === hud) added++;
      return c;
    },
    removeChild(c) {
      el.children.splice(el.children.indexOf(c), 1);
      c.parentNode = null;
    },
  };
  return el;
}
const hud = element();
const log = element();
const byId = { 'chat-hud-log': hud, messages: log };
const document = { getElementById: (id) => byId[id] || null, createElement: element };

const ctx = {
  Dune2: D,
  document,
  setTimeout: (fn, ms) => timers.push({ fn, at: now + ms }),
  clearTimeout() {},
  Date: { now: () => now },
};
ctx.window = ctx;
for (const f of ['ui.js', 'loop.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'), ctx, { filename: f });
}
D.UI.refresh = D.UI.updateDebug = () => {};
D.FPMood = null;
globalThis.document = document;
after(() => delete globalThis.document);

const ATTACK = 'We are under attack!';
const STORM = 'A sandstorm is rolling in.';
const rows = () => log.children.map((c) => c.textContent);
const chat = () => hud.children.map((c) => c.children[1].textContent.trim());

describe('repeated alerts', () => {
  let game, mine, foe;
  const hit = () => {
    mine.hp = 1000;
    foe.weapon.cooldownLeft = 0;
    foe.weapon.ammo = 5;
    assert.ok(D.Combat.fireManual(game, foe, mine, mine.x, mine.y).ok);
  };
  const wait = (sec) => {
    game.tick += Math.round(sec * 20);
    advance(sec * 1000);
  };
  const fight = (sec) => {
    for (let i = 0; i < sec; i++) {
      hit();
      wait(1);
    }
  };

  beforeEach(() => {
    game = D.Game.create();
    D.Game.startSkirmish(game, D.MAPS.skirmish_large, { owners: ['player', 'enemy'], startMode: 'base' });
    D.config.features.fog = false;
    mine = D.Entities.createUnit(game, 'combatTank', 'player', 40, 40);
    foe = D.Entities.createUnit(game, 'infantry', 'enemy', 41, 40);
    game.tick = 100;
    D.Loop.game = game;
    D.UI.resetMatchHud(game);
    log.innerHTML = '';
    game.messages = [];
    timers = [];
    added = 0;
  });

  it('shows one under-attack line for a whole fight', () => {
    hit();
    assert.deepEqual(chat(), [ATTACK]);
    fight(50);
    assert.equal(added, 1);
    assert.deepEqual(rows(), [ATTACK]);
    assert.equal(log.firstChild.getAttribute('data-count'), null);
    // The simulation still records every alert.
    assert.ok(game.messages.length >= 15);
    assert.equal(game.alerts.length, 12);
  });

  it('reminds once a minute in a long fight', () => {
    fight(130);
    assert.equal(added, 3);
    assert.ok(hud.children.length <= 1);
  });

  it('announces a new attack at once after a lull', () => {
    fight(20);
    wait(15);
    assert.deepEqual(chat(), []);
    hit();
    assert.deepEqual(chat(), [ATTACK]);
    assert.equal(added, 2);
  });

  it('replaces a line still showing when a new attack starts', () => {
    hit();
    game.tick += 400; // game time outruns the fade timer
    hit();
    assert.equal(added, 2);
    assert.deepEqual(chat(), [ATTACK]);
  });

  it('lets other alerts through during a fight and leaves player chat alone', () => {
    fight(5);
    D.UI.consumeNetAlerts(game, [{ id: 900, seat: 'player', kind: 'wormsign', text: 'Wormsign!', t: game.tick }]);
    D.UI.appendChat({ seat: 'enemy', name: 'Foe', text: 'gg' });
    D.UI.appendChat({ seat: 'enemy', name: 'Foe', text: 'gg' });
    assert.deepEqual(chat(), [ATTACK, 'Wormsign!', ': gg', ': gg']);
  });

  it('folds multiplayer alerts the same way and tallies losses', () => {
    let id = 0;
    const send = (kind, text) => D.UI.consumeNetAlerts(game, [{ id: ++id, seat: 'player', kind, text, t: game.tick }]);
    for (let i = 0; i < 10; i++) {
      send('under_attack', ATTACK);
      wait(3);
    }
    assert.equal(added, 1);
    send('worm_eat', 'A sandworm swallowed your Tank!');
    send('worm_eat', 'A sandworm swallowed your Tank!');
    assert.deepEqual(chat(), ['A sandworm swallowed your Tank! ×2']);
  });

  it('forgets the last fight when a new match starts', () => {
    hit();
    D.UI.resetMatchHud(game);
    wait(3);
    hit();
    assert.deepEqual(chat(), [ATTACK]);
  });

  it('brings a repeated message back to the top instead of copying it', () => {
    D.Game.pushMessage(game, 'Turret destroyed.');
    D.Game.pushMessage(game, 'Game saved.');
    D.Game.pushMessage(game, 'Turret destroyed.');
    assert.deepEqual(rows(), ['Turret destroyed.', 'Game saved.']);
    assert.equal(log.firstChild.getAttribute('data-count'), '2');
    assert.equal(game.messages.length, 3);
    for (let i = 0; i < 25; i++) D.Game.pushMessage(game, 'Line ' + i);
    assert.equal(log.children.length, 20);
    assert.equal(rows()[0], 'Line 24');
  });

  it('keeps one row per weather notice over several storms', () => {
    const tick = D.Game.tick;
    D.Game.tick = () => {};
    try {
      const w = D.Weather.forGame(game);
      let t = (D.Loop._lastMs = 0);
      const frame = () => D.Loop.tickFrame((t += 100));
      for (let i = 0; i < 3; i++) {
        Object.assign(w, { kind: 'calm', t: 0, stormIn: 0, nextBig: 'storm' });
        frame();
        assert.equal(rows()[0], STORM);
        w.t = w.dur;
        frame();
        assert.equal(rows()[0], 'The sandstorm has passed.');
      }
    } finally {
      D.Game.tick = tick;
    }
    assert.deepEqual(rows(), ['The sandstorm has passed.', STORM]);
    assert.equal(game.messages.length, 6);
  });
});
