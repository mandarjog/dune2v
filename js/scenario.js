/* global Dune2 */
/**
 * Pre-built skirmish setups for testing (pathing, FOW, late-game feel).
 * Once started, behaviour is identical to a normal SP game (AI, save, etc.).
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const ARMY_MIX = [
    'infantry',
    'infantry',
    'trooper',
    'trike',
    'quad',
    'combatTank',
    'combatTank',
  ];

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n | 0));
  }

  // Each house fields its own special unit in place of some of the common ones.
  const HOUSE_UNIT = {
    harkonnen: { type: 'siegeTank', replaces: 'combatTank', every: 10 },
    ordos: { type: 'saboteur', replaces: 'infantry', every: 20 },
  };

  /** The unit types of one army, with the house's special unit spread through it. */
  function armyFor(owner, count) {
    const list = [];
    for (let i = 0; i < count; i++) list.push(ARMY_MIX[i % ARMY_MIX.length]);
    const sp = D.Seats && HOUSE_UNIT[D.Seats.houseId(owner)];
    const def = sp && D.config.units[sp.type];
    if (!def || !D.Seats.allows(owner, def)) return list;
    const slots = [];
    list.forEach((t, i) => t === sp.replaces && slots.push(i));
    let n = Math.max(1, Math.round(count / sp.every));
    if (def.maxCount) n = Math.min(n, def.maxCount);
    n = Math.min(n, slots.length);
    for (let k = 0; k < n; k++) list[slots[Math.floor(((k + 0.5) * slots.length) / n)]] = sp.type;
    return list;
  }

  /** Tiles joined to the middle of the map, leaving out pockets walled in by buildings. */
  function openGround(map) {
    const W = map.width, H = map.height;
    const open = new Uint8Array(W * H);
    let start = -1;
    for (let r = 0; r < Math.max(W, H) && start < 0; r++) {
      for (let dy = -r; dy <= r && start < 0; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = (W >> 1) + dx, y = (H >> 1) + dy;
          if (x >= 0 && y >= 0 && x < W && y < H && D.Map.isWalkable(map, x, y)) { start = y * W + x; break; }
        }
      }
    }
    if (start < 0) return open.fill(1);
    const todo = [start];
    open[start] = 1;
    while (todo.length) {
      const i = todo.pop(), x = i % W, y = (i / W) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (!open[j] && D.Map.isWalkable(map, nx, ny)) { open[j] = 1; todo.push(j); }
      }
    }
    return open;
  }

  /** Nearest free tile to (ax, ay). */
  function findNear(map, ax, ay, maxR, free) {
    ax = Math.floor(ax);
    ay = Math.floor(ay);
    let best = null, bd = Infinity;
    for (let r = 0; r <= maxR && r <= bd; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const d = Math.hypot(dx, dy);
          if (d < bd && free(ax + dx, ay + dy)) { bd = d; best = { tx: ax + dx, ty: ay + dy }; }
        }
      }
    }
    return best;
  }

  /** Move units that buildings were put over, or walled in, out onto open ground. */
  function freeTrapped(game, open) {
    const W = game.map.width;
    const taken = new Set(game.units.map((u) => Math.floor(u.y) * W + Math.floor(u.x)));
    const free = (x, y) => x >= 0 && y >= 0 && x < W && y < game.map.height && open[y * W + x] && !taken.has(y * W + x);
    for (const u of game.units) {
      if (open[Math.floor(u.y) * W + Math.floor(u.x)]) continue;
      const at = findNear(game.map, u.x, u.y, 30, free);
      if (!at) continue;
      taken.add(at.ty * W + at.tx);
      u.x = at.tx + 0.5;
      u.y = at.ty + 0.5;
      u.path = [];
    }
  }

  /**
   * Ranks of units drawn up in front of the base, facing the middle of the map.
   * @returns {number} count actually placed
   */
  function spawnArmy(game, owner, count, open) {
    const map = game.map, W = map.width, H = map.height;
    const sp = D.Seats.spawnFor(map, owner) || map.spawns.player;
    const cx = map.width / 2 - sp.x, cy = map.height / 2 - sp.y;
    const len = Math.hypot(cx, cy) || 1;
    const fx = cx / len, fy = cy / len;
    const facing = (Math.atan2(fy, fx) + Math.PI * 2) % (Math.PI * 2);

    // Keep a tile clear around every building, and off units already there.
    const taken = new Uint8Array(W * H);
    const mark = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) taken[y * W + x] = 1; };
    let front = 8;
    for (const b of game.buildings || []) {
      if (b.type === 'concrete') continue;
      for (let y = b.tileY - 1; y <= b.tileY + b.tileH; y++) for (let x = b.tileX - 1; x <= b.tileX + b.tileW; x++) mark(x, y);
      if (b.owner !== owner) continue;
      const bx = b.tileX + b.tileW / 2 - sp.x, by = b.tileY + b.tileH / 2 - sp.y;
      if (Math.abs(by * fx - bx * fy) < 8) front = Math.max(front, bx * fx + by * fy + 3);
    }
    front = Math.min(front, 16);
    for (const u of game.units) mark(Math.floor(u.x), Math.floor(u.y));
    const free = (x, y) => x >= 1 && y >= 1 && x < W - 1 && y < H - 1 && open[y * W + x] && !taken[y * W + x];

    // Wider spacing for large armies so pathfinding isn't a traffic jam on one tile
    const spacing = count > 40 ? 1.5 : 1.3;
    const cols = Math.ceil(Math.sqrt(count * 1.35));
    const list = armyFor(owner, count);
    let placed = 0;
    for (let i = 0; i < count * 4 && placed < count; i++) {
      const side = ((i % cols) - (cols - 1) / 2) * spacing;
      const ahead = front + Math.floor(i / cols) * spacing;
      const at = findNear(map, sp.x + fx * ahead - fy * side, sp.y + fy * ahead + fx * side, 3, free);
      if (!at) continue;
      mark(at.tx, at.ty);
      try {
        const u = D.Entities.createUnit(game, list[placed], owner, at.tx + 0.5, at.ty + 0.5);
        if (u) u.facing = facing;
        placed++;
      } catch (e) {
        /* skip unknown types */
      }
    }
    return placed;
  }

  /** Place building near spawn; spiral if exact tile fails (rock / occupied). */
  function placeExtra(game, owner, type, dx, dy) {
    const map = game.map;
    const sp = map.spawns[owner] || map.spawns.player;
    const tx0 = Math.floor(sp.x + dx);
    const ty0 = Math.floor(sp.y + dy);
    if (D.Map.canPlace(game, type, tx0, ty0, owner, { skipProximity: true })) {
      D.Entities.createBuilding(game, type, owner, tx0, ty0, { complete: true });
      return true;
    }
    for (let r = 1; r <= 8; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx2 = -r; dx2 <= r; dx2++) {
          if (Math.abs(dx2) !== r && Math.abs(dy) !== r) continue;
          const tx = tx0 + dx2;
          const ty = ty0 + dy;
          if (
            D.Map.canPlace(game, type, tx, ty, owner, { skipProximity: true })
          ) {
            D.Entities.createBuilding(game, type, owner, tx, ty, {
              complete: true,
            });
            return true;
          }
        }
      }
    }
    return false;
  }

  /** Extra silos / factory so late-game eco isn't empty. */
  function boostBase(game, owner) {
    const extras = [
      { type: 'silo', dx: 4, dy: 0 },
      { type: 'silo', dx: 5, dy: 0 },
      { type: 'barracks', dx: 3, dy: -3 },
      { type: 'lightFactory', dx: 6, dy: -2 },
      { type: 'heavyFactory', dx: -2, dy: 3 },
    ];
    for (const e of extras) placeExtra(game, owner, e.type, e.dx, e.dy);
    D.Map.rebuildBlocked(game);
    D.Economy.tickPower(game);
    D.Economy.recalcSpiceCap(game);
    // Top up credits to silo capacity
    if (game.spiceCap[owner] != null) {
      game.credits[owner] = game.spiceCap[owner];
    }
  }

  /**
   * Scan a filled disk of rock around anchor; score by approach direction.
   * @returns {Array<{tx:number,ty:number}>}
   */
  function placeNearAnchor(game, owner, type, ax, ay, count, opts) {
    opts = opts || {};
    const preferDir = opts.preferDir || null;
    const minR = opts.minR != null ? opts.minR : 1;
    const maxR = opts.maxR != null ? opts.maxR : 14;
    const minSep = opts.minSep != null ? opts.minSep : 1; // tile gap between same type
    const placed = [];
    const candidates = [];
    const ax0 = Math.floor(ax);
    const ay0 = Math.floor(ay);
    for (let dy = -maxR; dy <= maxR; dy++) {
      for (let dx = -maxR; dx <= maxR; dx++) {
        const r = Math.hypot(dx, dy);
        if (r < minR || r > maxR) continue;
        const tx = ax0 + dx;
        const ty = ay0 + dy;
        if (!D.Map.canPlace(game, type, tx, ty, owner, { skipProximity: true })) {
          continue;
        }
        let score = -r;
        if (preferDir) {
          const len = r || 1;
          score += ((dx / len) * preferDir.x + (dy / len) * preferDir.y) * 12;
        }
        candidates.push({ tx, ty, score });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const c of candidates) {
      if (placed.length >= count) break;
      if (!D.Map.canPlace(game, type, c.tx, c.ty, owner, { skipProximity: true })) {
        continue;
      }
      // keep a little spacing so the ring is readable
      let near = false;
      for (const p of placed) {
        if (Math.hypot(p.x - c.tx, p.y - c.ty) < minSep) {
          near = true;
          break;
        }
      }
      if (near) continue;
      D.Entities.createBuilding(game, type, owner, c.tx, c.ty, { complete: true });
      placed.push({ x: c.tx, y: c.ty });
    }
    return placed;
  }

  /**
   * Enemy-only defense for mass-army stress (player stays open).
   * Runs *before* boostBase factories so rock next to the CY is free.
   * Turrets on the approach side + windtraps for power.
   */
  function boostEnemyDefense(game, owner, foe) {
    const map = game.map;
    const cy = game.buildings.find(
      (b) => b.owner === owner && b.type === 'constructionYard' && b.hp > 0
    );
    const sp = (map.spawns && map.spawns[owner]) || map.spawns.player;
    const ax = cy ? cy.tileX + cy.tileW / 2 : sp.x + 0.5;
    const ay = cy ? cy.tileY + cy.tileH / 2 : sp.y + 0.5;
    // Face player spawn (SW on skirmish_large)
    const pSp = map.spawns[foe] || { x: map.width / 2, y: map.height / 2 };
    let dx = pSp.x - ax;
    let dy = pSp.y - ay;
    const len = Math.hypot(dx, dy) || 1;
    const preferDir = { x: dx / len, y: dy / len };

    // Power first (behind base), then a clear turret screen on the approach
    placeNearAnchor(game, owner, 'windtrap', ax, ay, 3, {
      preferDir: { x: -preferDir.x, y: -preferDir.y },
      minR: 2,
      maxR: 12,
      minSep: 2,
    });
    const turrets = placeNearAnchor(game, owner, 'gunTurret', ax, ay, 8, {
      preferDir,
      minR: 2,
      maxR: 12,
      minSep: 1.4,
    });

    D.Map.rebuildBlocked(game);
    D.Economy.tickPower(game);
    D.Economy.recalcSpiceCap(game);
    if (game.spiceCap[owner] != null) {
      game.credits[owner] = game.spiceCap[owner];
    }
    return turrets;
  }

  D.Scenario = {
    /**
     * 1v1 SP stress: full bases + large armies, AI on enemy.
     * @param {object} game
     * @param {object} [opts]
     * @param {number} [opts.perSide=80] combat units per house (10–250)
     * @param {boolean} [opts.boostBase=true] extra factories/silos
     * @param {boolean} [opts.ai=true]
     * @param {string} [opts.house='atreides'] the house to play
     */
    startMassArmies(game, opts) {
      opts = opts || {};
      const perSide = clamp(opts.perSide != null ? opts.perSide : 80, 10, 250);
      const mapDef = D.MAPS.skirmish_large || D.MAPS.skirmish1;

      game.multiplayer = false;
      game.spectator = false;
      game.replay = false;
      game._serverSim = false;
      const pair = D.Seats.skirmishPair(opts.house);
      const me = pair.localOwner, foe = pair.aiOwner;
      game.localOwner = me;
      game.netRole = null;

      D.config.features.ai = opts.ai !== false;
      // Mass stress default: FOW off so you can see enemy turrets/base.
      // Override with ?fog=1 to play with fog.
      if (opts.fog === true) D.config.features.fog = true;
      else D.config.features.fog = false;
      // Worms: menu / opts.sandworms (default off for mass path stress unless checked)
      const wormsOn =
        opts.sandworms != null
          ? !!opts.sandworms
          : !!(D.config.features && D.config.features.sandworms);
      D.config.features.sandworms = wormsOn;
      if (D.config.worms) D.config.worms.enabled = wormsOn;
      // Cap must fit pre-spawned armies (default 35 would only block *new* trains,
      // but UI/telemetry looked like "stuck at 35" — lift for this scenario)
      if (!D.config.build) D.config.build = {};
      D.config.build.maxArmySize = Math.max(
        D.config.build.maxArmySize || 35,
        perSide + 40
      );
      // Give large SP groups more recovery A* budget
      if (D.config.path) {
        D.config.path.maxRepathsPerTick = Math.max(
          D.config.path.maxRepathsPerTick || 64,
          128
        );
      }

      D.Game.startSkirmish(game, mapDef, {
        owners: pair.owners,
        startMode: 'base',
        names: { [me]: 'Commander', [foe]: 'AI ' + D.Seats.houseName(foe) },
      });

      /** @type {Array<{x:number,y:number}>} */
      let turretSpots = [];
      if (opts.boostBase !== false) {
        // Defenses first (while rock around CY is free), then eco buildings
        turretSpots = boostEnemyDefense(game, foe, me);
        boostBase(game, me);
        boostBase(game, foe);
      }

      const open = openGround(game.map);
      freeTrapped(game, open);
      const pN = spawnArmy(game, me, perSide, open);
      const eN = spawnArmy(game, foe, perSide, open);
      // Open with both the base and the army in view.
      const home = D.Seats.spawnFor(game.map, me), mine = game.units.filter((u) => u.owner === me && u.type !== 'harvester');
      if (home && mine.length) {
        for (const k of ['x', 'y']) game.camera[k] += ((mine.reduce((t, u) => t + u[k], 0) / mine.length - home[k]) * 0.6) * D.config.TILE_SIZE;
      }

      // Fog maps still init (for toggling mid-game); vision full when fog off
      if (D.Map.initFog) D.Map.initFog(game);
      // Force flag again right before recompute (defends against anything that flipped it)
      if (opts.fog === true) D.config.features.fog = true;
      else D.config.features.fog = false;
      D.Map.recomputeFog(game, me);
      D.Map.recomputeFog(game, foe);
      game._fogDrawDirty = true;

      const nTur = turretSpots.length;
      const posHint =
        nTur > 0
          ? ' at ' +
            turretSpots
              .slice(0, 3)
              .map((p) => p.x + ',' + p.y)
              .join(' · ') +
            (nTur > 3 ? '…' : '')
          : '';
      D.Game.pushMessage(
        game,
        'Mass armies: ' +
          pN +
          ' vs ' +
          eN +
          '. Enemy gun turrets: ' +
          nTur +
          posHint +
          '. FOW ' +
          (D.config.features.fog ? 'ON' : 'OFF') +
          ' · army cap ' +
          (D.config.build && D.config.build.maxArmySize) +
          ' · worms ' +
          (D.config.features.sandworms ? 'ON' : 'OFF') +
          '. You = ' +
          D.Seats.houseName(me) +
          '.'
      );
      game.scenario = 'mass';
      if (game.stats) {
        game.stats.scenario = 'mass';
        game.stats.scenarioPerSide = perSide;
        game.stats.enemyTurrets = nTur;
      }
      return {
        player: pN,
        enemy: eN,
        perSide,
        enemyTurrets: nTur,
        turretSpots,
      };
    },

    /** Parse URL / menu options. */
    parseOpts(params) {
      params = params || new URLSearchParams(location.search);
      let perSide = 80;
      if (params.get('armies')) perSide = parseInt(params.get('armies'), 10) || 80;
      if (params.get('units')) perSide = parseInt(params.get('units'), 10) || perSide;
      // fog: default off for mass; ?fog=1 forces on; ?fog=0 forces off
      let fog;
      if (params.get('fog') === '1' || params.get('fog') === 'true') fog = true;
      else if (params.get('fog') === '0' || params.get('fog') === 'false') fog = false;
      else fog = false; // mass default
      let sandworms;
      const w = params.get('worms') || params.get('sandworms');
      if (w === '1' || w === 'true') sandworms = true;
      else if (w === '0' || w === 'false') sandworms = false;
      // else undefined → menu / config default
      return {
        perSide: clamp(perSide, 10, 250),
        fog,
        ai: params.get('ai') === '0' ? false : true,
        sandworms,
        house: (D.Seats && D.Seats.normalizeHouse(params.get('house') || params.get('side'))) || undefined,
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
