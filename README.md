# Dune II — Browser Skirmish

Unofficial single-page HTML clone inspired by *Dune II: The Building of a Dynasty* (Westwood, 1992).

**Not affiliated** with the rights holders. Fan project for education/fun. Procedural art only — no original Westwood assets.

License: **MIT** (code).

## Play (dev)

Recommended — Node server (same stack as production, includes `/ws`):

```bash
cd /Users/mjog/dev/dune2
npm install
npm start
# → http://localhost:8080/
# → ws://localhost:8080/ws
```

Or a plain static server / `file://`:

```bash
python3 -m http.server 8080
# open index.html via file:// (multiplayer WS unavailable)
```

## Deploy (Fly.io)

Production host: **static game + WebSocket** on one Fly app (not Vercel).

```bash
# once: create app (name must be unique on Fly)
fly apps create dune2v   # skip if app already exists

# Bake git rev into the image (sidebar + /api/version + WS hello)
fly deploy --build-arg GIT_COMMIT="$(git rev-parse --short HEAD)"
# → https://dune2v.fly.dev/
# → wss://dune2v.fly.dev/ws
```

Health: `GET /health` → `{ "ok": true, "rev": "…" }`.  
Build stamp: `GET /api/version` (must match sidebar `rev …` after hard refresh).

### Multiplayer (shared room)

1. Open the game on Fly (or `npm start`).
2. Enter **your name**, then **Host room** → copy the link (`?room=ABC123`).
3. Friend opens the link → enters **their name** → **Join match** (Harkonnen / red if host is already in).
4. Match auto-starts when the second player connects. Names show in the lobby and sidebar.

**Server** runs the simulation (real-time, not turn-based) and holds full match state in memory. Both browsers only send orders and render snapshots. AI is off in MP.

**Reconnect:** if you drop mid-match, reopen the same room link within ~15 minutes with the same browser (stable `playerId` in localStorage) to reclaim your seat; the sim keeps running. Intentional **Cancel/Leave** frees the seat. Keep a single Fly machine so both players share the same room process.

**Chat:** in multiplayer, use the sidebar chat box (or press Enter) to message your opponent. Chat appears top-left on the map.

**Speed:** single-player `+` / `-` keys. Multiplayer: speed dropdown requests a change; opponent must Accept (server clock).

**Replays:** MP matches record a **command stream** (map once + cmds) on the Fly volume — typically **&lt;100–300 KB**, not multi‑MB state dumps. Replay re-sims from the log. Main menu → **Watch replays**.

**Help:** `?` or Help button (top-right / menu).

**Feedback:** top-right **Feedback** or main menu → posts to `POST /api/feedback` (logged on the server).

Config: [`fly.toml`](./fly.toml) — `min_machines_running = 1`, `auto_stop_machines = off` so multiplayer rooms are not cold-stopped mid-match. Tweak region/size there.

**VM size (vertical scale only — rooms are in-memory on one machine):**

```bash
# Multiplayer night: 1 dedicated vCPU + 2GB (restarts machine)
./tools/scale-mp.sh

# Cheap baseline: shared-cpu-1x + 512MB (restarts machine)
./tools/scale-idle.sh

fly scale show
```

Resize **restarts** the VM and wipes open matches. Prefer scaling before a session, not mid-game.

```bash
fly status
fly logs
fly apps open
```

### Query flags

| Flag | Effect |
|------|--------|
| `?debug=1` | Cheats: **F1** +credits, **F2** spawn enemy army, **F4** reveal map, F3 overlay |
| `?ai=0` | Disable enemy AI |
| `?fog=0` | Disable fog of war |

## Controls

Classic RTS keys where possible; trackpad alternatives in parentheses.

| Input | Action |
|-------|--------|
| LMB | Select / box select |
| Double-click unit | Select all of type |
| RMB | Move / attack enemy / harvest spice |
| **Ctrl/⌘+click** | Same as RMB — move (trackpad) |
| **Alt+click** or **Ctrl+Shift+click** | Attack-move (trackpad) |
| **A** | Attack-move (or attack enemy under cursor); no pan if units selected |
| **S** / **.** | Stop; no pan if units selected |
| **M** / **G** | Move to tile under cursor |
| **H** | Harvester → nearest spice |
| **E** | Deploy MCV |
| Ctrl+1–9 / 1–9 | Assign / recall control group |
| Arrows | Pan camera (always) |
| WASD | Pan when nothing selected |
| Minimap click | Jump camera |
| Esc | Pause (also saves) |

Vehicles move at full speed on rock and concrete and at 60% speed on sand, dunes and spice.

### 3D command view (single player)

Single-player games draw the map live in 3D from an angled overhead camera. Scroll the mouse wheel to zoom. Multiplayer, spectating and browsers without WebGL use the classic 2D map, which `?view=2d` also selects. While you drive or fly, the tactical map in the sidebar shows the stretch of this same view around you. The minimap shows the same terrain from straight above, under the usual unit dots.

### First-person vehicle view (single player)

In single player, click **Enter vehicle** and then one of your vehicles, or select a vehicle and press **V**. Game speed drops to 1× while you drive.

| Input | Action |
|-------|--------|
| W / S | Drive forward / reverse |
| A / D | Steer |
| Shift | Overdrive, 60% faster for up to six seconds |
| E | Cruise control (S or E stops) |
| Q | Turn the hull toward your aim |
| Mouse | Aim |
| LMB / Space | Fire |
| Hold RMB / Z | Zoom through the gun sight |
| Wheel | Change zoom or camera distance |
| C | Switch between the hatch and a chase camera behind the vehicle |
| F | Nearby units fire at your target |
| B | Nearby units advance to that spot, fighting on the way |
| G | Nearby units follow you |
| X | Nearby units hold position |
| T | Take over the vehicle under your crosshair, or the nearest one |
| Click / right-click a map | Send your squad there / fire there |
| + / - | Game speed |
| V | Switch between the view from the hatch and the cockpit inside the tank |
| Tab | Free the mouse |
| M | Switch voice callouts between English, Multilingual and Off |
| R | Start or stop recording a video |
| Esc | Free the mouse, then press again to exit |

The **Controls** button sets mouse sensitivity, inverts the mouse, makes the hull follow your aim, picks the chase view and hides the key hints. The game remembers these choices. The hints fade after 25 seconds and come back when you free the mouse.

From the driver's seat your gun reaches twice as far as usual (80 m for a combat tank) and you see a little beyond that. Friendly vehicles step out of your way, and the hull slides along walls and around corners it clips. Units within 100 m take your orders, and those you have commanded keep answering up to 240 m away.

The **Voice** button, or **M**, switches the callouts. **English**, the default, speaks English in British, French and German accents in turn. **Multilingual** cycles through English, Chinese, Marathi and Hindi, and only subtitles a line the browser has no voice for. The game remembers whichever of the two you last chose.

The **Record** button, or **R**, records the 3D view with its sound effects in a vehicle or the ornithopter. Stopping or leaving the view downloads the clip. Clips leave out the HUD and the spoken voice callouts.

While you drive, each tank has weak spots, and the target label names the one under your crosshair. Two hits on the **tracks** immobilize the tank, though it can still shoot. A hit in the **crew** compartment is critical: the first sets it belching smoke and the second destroys it. Hits elsewhere do normal damage.

An aimed shot always finds the weak spot within the vehicle's normal range (40 m for a combat tank). Beyond that the chance falls steadily to 20% at full reach, and the target label shows it. A shot that misses the weak spot still does normal damage.

**V** takes you inside the tank, into a crew compartment of that army's pattern. Its vision port swings round after your aim. Press **V** again to come back up.

Looking down from the driver's seat shows your own tracks running. Each track throws dust up behind it as it moves. On tanks whose hull hides the tracks, lowering the view further draws the camera out beside one of them.

Every tank and building has its object id painted on it in small figures that can be read up close: black on tanks, white low on the walls of buildings. The HUD shows the same number with the unit's name.

In 3D every army fields First World War tanks and infantry: Atreides are American, Harkonnen German and Ordos British. This changes only how they look.

| Unit | Atreides (USA) | Harkonnen (Germany) | Ordos (UK) |
|------|----------------|---------------------|------------|
| Trike | Ford 3-Ton M1918 | LK I | Medium Mark D |
| Quad | M1917 | LK II | Whippet |
| Combat tank | Steam Tank | A7V | Mark V |
| Siege tank | Mark VIII Liberty | K-Wagen | Mark I |
| Harvester | Holt Gas-Electric | A7V Überlandwagen | Mark IX |
| MCV | Christie M1919 | A7V/U | Gun Carrier Mark I |

While you drive, vehicles around you have solid hulls. Ramming one stops you and damages both, more so the faster the hit and the lighter the hull. Other drivers brake and steer around one another, and parked friends pull out of your way when they have room.

Destroyed tanks stay on the field as burning wrecks, and fallen soldiers lie where they dropped. Tanks throw up dust, puff exhaust and leave ruts in the sand that slowly fill back in, and long fights thicken the haze.

The sky drifts between **Sunset** and **Overcast**. Each change takes three minutes, and the sky holds at each extreme for one minute. Each game starts at one of them at random. In **Mass armies (test)**, or with `?debug=1`, the **Sky** button and the **L** key jump to the other one. `?mood=sunset` or `?mood=overcast` starts with that sky and also enables the switch.

Wind gusts blow dust across the map from time to time, alternating between south to north and west to east, and every few minutes a sandstorm or, in turn, a thunderstorm with rain and lightning rolls in. Flying the ornithopter through either one leaves sand or raindrops on the windshield. In testing, the **Weather** button and the **K** key trigger them, and `?weather=wind`, `?weather=storm` or `?weather=rain` holds that weather.

### Ornithopter reconnaissance (single player)

Click **Ornithopter** or press **O** to take off from your base. Steer with the mouse, **S** slows the craft down to about 11 km/h and it keeps that pace, **W** speeds it up again, **Shift** boosts, **A/D** bank, **Space/C** climb and descend, **V** switches to the cockpit, and pressing **Esc** twice lands. Boarding again in the same game picks up where you left off, with the same heading and speed, still hovering if you were.

**H** hovers in place. While hovering, **W/S** and **Q/E** drift forward, back and sideways. Hold the right mouse button to look around, **Z** zooms and the wheel moves the camera. Click or press **F** to send your twelve nearest troops against the enemy or to the ground under the crosshair, or click a map to send them there. **T** drops you into the vehicle under the crosshair, or the nearest one below.

Enemy units, Construction Yards and towers shoot at the ornithopter within their normal weapon range, measured through the air. Climbing higher than that range keeps you safe. Guns start firing about 10 m before you come into reach, and those warning shots fall short. Flying fast makes you harder to hit. Damage carries over between flights and is repaired slowly while the craft is on the ground. In a skirmish a shot-down ornithopter is replaced after 3 minutes of play; in Mass armies another is ready at once.

### Save / refresh

The game **autosaves** while you play (~15s), on pause, and when the tab closes. After a refresh, use **Continue** on the main menu (not “New Skirmish”).

Credits are capped by spice storage (`500` base + `1000` per Silo). Skirmish starts with CY + Windtrap + Refinery + harvester (or MCV-only). A Combat Tank is `600¢`, Harvester `800¢`, MCV `2000¢` — build **Silos** before expensive units.

## Release pack (single file)

```bash
chmod +x tools/pack.sh
./tools/pack.sh
# → dist/index.html  (open via file:// offline)
```

## Architecture

See [DESIGN.md](./DESIGN.md). Vanilla JS + Canvas 2D map + DOM sidebar. Fixed **20 Hz** simulation (`dt = 0.05s`), rAF render.

```
js/     simulation + presentation modules (Dune2.* namespaces)
maps/   embedded skirmish map
css/    sidebar chrome
tools/  pack.sh → dist/index.html
tests/  node --test pure-sim tests
```

## Tests

```bash
node --test tests/*.test.js
```

## MVP goal

1v1 skirmish: harvest spice → build base → army → destroy enemy CY (and MCV).  
Sandworms default **off**. Full campaign / house uniques are post-MVP.
