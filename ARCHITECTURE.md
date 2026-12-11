# GTA-style Swarm Project — Architecture & Contracts

Pure front-end, Three.js r128 (`lib/three.min.js`, global `THREE`), plain `<script>` tags (NO ES modules, must work from file://).
All art is procedural geometry. No external assets, no network.

## Files and owners (each agent edits ONLY its own files)
| Agent    | Files                    |
|----------|--------------------------|
| Orchestrator | `index.html`, `js/main.js`, `ARCHITECTURE.md` |
| World    | `js/world.js`            |
| Vehicle  | `js/vehicle.js`          |
| Player   | `js/player.js`           |
| AI       | `js/ai.js`               |
| UI       | `js/ui.js`, `style.css`  |
| Audio    | `js/audio.js`            |

## Module pattern
Each file is an IIFE that registers: `Game.modules.<name> = { init(game), update(dt, game) }` and also exposes its public API as `Game.<name>`
(e.g. `Game.world = {...}`). `main.js` calls `init` of every module in order: world, vehicle, player, ai, ui, audio, then each frame `update` in the same order (dt in seconds, clamped to 0.05).
A module must tolerate other modules being missing (use `if (Game.x)` guards) so it can be tested alone.

## Global `window.Game` (created by main.js BEFORE modules load; main.js loads LAST)
Because modules load before main.js, `index.html` defines first, in an inline script: `window.Game = { modules:{}, state:{}, events:{...} }`. main.js fills in `scene, camera, renderer, input`.
```
Game.scene, Game.camera (PerspectiveCamera), Game.renderer, Game.input
Game.input = { keys:{} /* by event.code e.g. 'KeyW' */, mouseDX, mouseDY (reset each frame), mouseDown:boolean, locked:boolean }
Game.on(evt, fn) / Game.emit(evt, data)
Game.state = {
  running:false,            // true after Start pressed
  time: 0,                  // seconds since start
  player: { pos:THREE.Vector3, yaw:0, hp:100, maxHp:100, money:0, wanted:0 /*0-5*/, vehicle:null /*vehicle obj or null*/, alive:true },
  vehicles: [],             // all vehicle objects (see Vehicle)
  peds: [],                 // pedestrian objects (see AI)
  cops: [],                 // police on foot (see AI)
  timeOfDay: 0.35           // 0..1 (World updates it, UI/Audio may read it)
}
Game.addMoney(n), Game.damagePlayer(n, source), Game.setWanted(level)   // provided by main.js
Game.start()  // called by UI start button; sets state.running, requests pointer lock, emits 'start'
```
## Events (Game.emit / Game.on)
`start`, `shoot {pos:Vector3, dir:Vector3}`, `hit {pos, target}`, `pedKilled {ped}`, `copKilled {cop}`, `crime {severity:1-3}`, `wantedChanged {level}`, `vehicleEntered {vehicle}`, `vehicleExited {vehicle}`, `vehicleCrash {vehicle, speed}`, `playerDied`, `playerRespawn`, `moneyChanged {money}`, `explosion {pos}`

## World API (`Game.world`)
- `size` = 600 (city spans x,z in [-300,300]); ground is flat at y=0, ocean beyond +x beach edge is cosmetic (x>260 is sand then water, impassable beyond x=290 via collider).
- `colliders`: array of axis-aligned boxes `{minX,maxX,minZ,maxZ,h}` (buildings, walls). Other modules use `Game.world.collide(x,z,r)` -> returns `{x,z,nx,nz,pen}` push-out info or null.
- `roads`: array of closed loops; each loop `[{x,z},...]` of waypoints (counter-clockwise, lane center) usable by AI traffic. `Game.world.randomRoadPoint()` -> `{x,z,yaw}`; `Game.world.randomSidewalkPoint()` -> `{x,z}`.
- `spawnPoints.player` = `{x,z,yaw}`.
- World updates sun light, sky color, fog and `Game.state.timeOfDay` (one full day = 240 s).
- Provides lights itself (hemisphere + directional) and adds everything to `Game.scene`.

## Vehicle API (`Game.vehicle`)
Vehicle object: `{ mesh:THREE.Group, pos:Vector3, yaw, speed, hp, maxHp, type, driver:null|'player'|'ai'|'cop', control:{throttle:-1..1, steer:-1..1, brake:0..1}, radius, isCop:boolean, dead:boolean }`
- `Game.vehicle.spawn(type, x, z, yaw, opts) -> vehicle` ; types: `'sedan','sports','suv','truck','police'`. Pushes into `Game.state.vehicles`.
- `Game.vehicle.update` integrates physics for ALL vehicles using each one's `control` (arcade physics: accel, drag, steering scaled with speed, handbrake, collisions with `Game.world.collide` and other vehicles, crashes emit `vehicleCrash` and reduce hp; hp<=0 -> burning/wreck, `dead=true`, emit `explosion`).
- Player driving: Vehicle module reads `Game.input.keys` (W/S/A/D, Space = handbrake) ONLY when `v.driver==='player'`, writing into `v.control`.
- `Game.vehicle.tryEnter()` — enters nearest non-dead vehicle within 4 m of player (sets `state.player.vehicle`, `driver='player'`, emits `vehicleEntered`; if car had AI driver, driver is thrown out). `Game.vehicle.exit()` — exits to the left side, emits `vehicleExited`.
- `Game.vehicle.damage(v, amount)`.
- Vehicles run over peds: Vehicle checks `Game.state.peds`/`cops` within `radius` when `|speed|>5` and calls `ped.takeHit(30+speed*3, 'vehicle')`.

## Player API (`Game.player`)
- Third-person capsule/box-limb character mesh, WASD move relative to camera, Shift sprint, Space jump, mouse look (pointer lock; if not locked, mouse drag), chase camera (also follows vehicle when `state.player.vehicle`, with speed-based distance).
- `F` calls `Game.vehicle.tryEnter()` / `Game.vehicle.exit()`.
- Left mouse fires a pistol/rifle (hitscan raycast against `state.peds`, `state.cops`, vehicles); crosshair aim zoom with right mouse. Emits `shoot`, calls `target.takeHit(dmg,'player')` on peds/cops, `Game.vehicle.damage` on vehicles. Reload with R (12 ammo clip, infinite reserve) — expose `Game.player.ammo={clip,max}`.
- Collision with `Game.world.collide`. On hp<=0: ragdoll/fall, emits `playerDied`, respawns after 3 s at spawn with `hp=maxHp`, loses 10% money, wanted=0, emits `playerRespawn`.
- Keeps `Game.state.player.pos/yaw` in sync every frame (position = feet).

## AI API (`Game.ai`)
- Pedestrians: object `{mesh,pos,yaw,hp,radius,alive,takeHit(dmg,source),state:'walk'|'flee'|'dead'}` walking sidewalk waypoints, fleeing from gunshots/vehicles. ~40 peds active near the player (spawn/despawn by distance).
- Traffic: ~15 AI cars via `Game.vehicle.spawn(...)` with `driver='ai'`, following `Game.world.roads` loops, stopping for obstacles ahead.
- Crimes: shooting near/killing ped => `crime` event => `Game.setWanted`. Wanted decays after 20 s with no crimes out of sight. Wanted 1-5 stars: cops on foot (`state.cops`, objects like peds, `takeHit`) and police cars (`type:'police'`, `driver:'cop'`, `isCop:true`) chase and ram/shoot player; more stars = more units. Cops shoot player (`Game.damagePlayer`). Killing a cop adds $ and increases wanted.
- Dead peds drop cash pickups ($10-$50) which player collects by walking over them (AI module owns pickups).

## UI (`ui.js`, `style.css`)
DOM overlay: start screen ("GTA-SWARM" title, controls list, Start button -> `Game.start()`), HUD: health bar, money, wanted stars (flashing when cops searching), ammo, speedometer when in vehicle, clock (from timeOfDay), minimap (canvas 180x180, rotates with player yaw, draws roads from `Game.world.roads`, buildings from colliders, peds/cops/vehicles dots, player arrow), crosshair, "Press F to enter vehicle" prompt, "WASTED" screen on `playerDied`, mission text banner (simple: "Reach the marker" -> cycle of 3 delivery waypoints with a glowing marker added to scene; reward $500; UI owns it), FPS counter toggle (F3).
Must not use external fonts/images.

## Audio (`audio.js`)
Web Audio synthesis only. AudioContext created/resumed on `start`. Engine loop (oscillators pitch by speed of player vehicle), tire squeal on handbrake/high steer, gunshot (noise burst) on `shoot`, impact on `vehicleCrash`, explosion, police siren when wanted>0 (two-tone), footsteps optional, ambient city noise, simple procedurally-generated radio music loop (bass + drums + arpeggio) with M key to toggle mute. Spatial: pan/volume by distance for other-source events.

## Controls
WASD move/drive, Shift sprint, Space jump / handbrake, mouse look, LMB fire, RMB aim, R reload, F enter/exit vehicle, M mute music, F3 stats.

---
# v2 ADDENDUM — "Polish pass" (all new contracts are ADDITIVE; v1 contracts above still hold)

## Shared additions (provided by main.js)
- `Game.settings = { shadows:true, quality:'high'|'low' }`. main.js enables `renderer.shadowMap` (PCFSoft). World owns the sun `DirectionalLight` and should set `castShadow`, a ~80 m ortho shadow camera that FOLLOWS the player each frame; meshes opt in via `castShadow/receiveShadow`. Respect `Game.settings.shadows` (toggle with F4, main.js emits `settingsChanged`).
- `Game.state.paused` (bool). main.js skips ALL module updates while paused except `ui`. `Game.pause(bool)` emits `pause {paused}`.
- `Game.state.weather = { rain: 0..1 }` owned by World (changes slowly over time; also `Game.world.setRain(x)`), read by Audio (rain noise) and Vehicle (grip).
- `Game.state.radio = { station:0..3, name:'' }` owned by Audio. `Game.audio.nextStation()` bound to key `KeyN` by Audio (M still mutes).

## Weapons (Player owns, API `Game.player.weapons`)
Keys 1-4 (or mouse wheel): 1 Fists (melee, F-less: left click punches), 2 Pistol, 3 SMG (auto fire), 4 Shotgun (spread, 6 pellets, pump delay). `Game.player.weapon = {id,name,clip,max,auto}`; emit `weaponChanged {weapon}`. Keep `Game.player.ammo = {clip,max}` updated for the current weapon (UI reads it). Event `shoot` gets extra `weapon` id string. Melee emits `hit` too.

## Events added
`pause`, `settingsChanged`, `weaponChanged`, `busted`, `missionComplete {reward}`, `killFeed {text}` (UI shows lines), `helicopterSpawned`, `rainChanged {rain}`.

## Wanted extras (AI)
4+ stars: police helicopter (flying object `Game.state.helis[]`, searchlight cone, circles player, shoots), 5 stars: roadblocks (2 police cars across the road ahead of the player) and tougher cops. "Busted": if player on foot is near ≥2 cops with wanted≤2 and hp>0 for 4 s -> emit `busted`, lose $200, wanted=0, respawn at spawn (Player handles respawn via `Game.player.respawn()`; AI just emits).
Traffic should obey nothing fancy but must brake smoothly, honk (`Game.emit('honk',{pos})` — Audio plays it), use turn-signal blink on vehicle meshes optional.

## Performance guard
Target 60 fps on an integrated GPU: <=250 draw calls, shadow map 2048 max, no per-frame allocations in hot loops. Offer `Game.settings.quality==='low'` fallbacks (fewer peds/traffic, no shadows).

---
# v3 ADDENDUM — merge ideas from the reference game "霓虹港區 (Neon Harbor)"
Reference file (read-only, do NOT copy wholesale, it uses ES modules + CDN three r160; we use r128 global): C:\Users\user\OneDrive\Desktop\index.html
- `Game.settings.startTime` handled by World: start at dusk (timeOfDay≈0.72) so the neon look is visible at once. Key `T` (main.js) fast-forwards time of day (+0.08 each press, emits `timeSkipped`).
- `Game.state.objective = { pos:Vector3, label:string, type } | null` is written by UI missions; UI draws the arrow; others may read it.

---
# v4 ADDENDUM — "Leonida" update: make it feel like GTA VI
Everything is ADDITIVE; all v1–v3 contracts still hold. Modules MUST read `Game.world.size` / zones instead of hard-coding 300/260/290.

## New module: Story (`js/story.js`, owner: Story agent) — load order: world, vehicle, player, ai, **story**, ui, audio
`Game.story` / `Game.modules.story`. Owns: story missions, shops & robberies, safehouses & saving, social-media posts.

## Map (World)
- `Game.world.size` may grow (up to 900). `Game.world.zones = [{id,name,nameZh,type:'city'|'beach'|'marina'|'swamp'|'industrial'|'suburb'|'highway', minX,maxX,minZ,maxZ}]`; `Game.world.zoneAt(x,z)`.
- Water: `Game.world.isWater(x,z)` -> bool, `Game.world.waterLevel` (y, ~ -0.3). Ocean, marina basin, swamp channels.
- `Game.world.shops = [{id,type:'convenience'|'gun'|'clothes'|'gas', name, nameZh, door:{x,z}, counter:{x,z,yaw}}]` (storefront + counter spot outside/at entrance; no full interiors required).
- `Game.world.safehouses = [{id,name,door:{x,z}, owner:'lucia'|'jason'|'both'}]`.
- `Game.world.groundHeight(x,z)` stays the ground query (bridges/ramps may use it).

## Characters (Player)
- Two protagonists: `Game.player.characters = [{id:'lucia',name:'Lucia'},{id:'jason',name:'Jason'}]`, `Game.player.current` (id). Key `KeyC` switches (only when wanted==0, not in a mission-locked state) with a camera swoop; emit `characterSwitched {id}`. Each keeps its own position/outfit; money stays shared (`state.player.money`).
- Swimming when `isWater` and not in a vehicle. Vault over low obstacles optional.
- Weapon wheel: HOLD `KeyQ` on foot -> `Game.state.weaponWheel = {open:true, hover:index}`; main.js slows time via `Game.state.timeScale` (0.25 while open). Release selects. (In a vehicle Q is still the turn signal.)
- Interact key: `KeyG` (shops, safehouses, robberies) — Story listens; Player must not use G.

## Vehicles
New types: `'motorbike'` (2 wheels, lean, rider visible), `'boat'` (water only: floats on `waterLevel`, bobbing, wake), `'convertible'`. A car driving into deep water sinks and is destroyed slowly; boats on land stop. AI traffic must not spawn boats on roads (Vehicle exposes `Game.vehicle.isBoat(type)`); Story/AI may spawn boats at the marina.

## Police search (AI)
When wanted>0 and no cop sees the player: `Game.state.search = {x,z,r}` (last known position circle, shrinks over time); null otherwise. UI draws it on the minimap.

## Social & phone
- `Game.emit('socialPost', {author, handle, text, likes, tag})` — Story (and AI for chaos: explosions, police chases, robberies) posts to a fake social network "Swarmgram"; NPC "filming" reactions optional.
- Phone UI (UI owns): `ArrowUp` toggles phone; apps: Map, Contacts (call -> `Game.story.startMission(id)`), Swarmgram feed, Bank, Settings. While phone open, mouse look is disabled (`Game.state.phoneOpen=true`).

## Missions / objective priority
If `Game.state.story.activeMission` is set, Story owns `Game.state.objective` and `Game.state.mission = {title, steps:[{label,done}], current, info}`; UI side jobs must pause and UI renders the mission panel from `Game.state.mission`. Otherwise UI side jobs run as before.

## Keys (summary)
WASD, Shift, Space, mouse, LMB/E fire, RMB aim, 1-4 / wheel / hold Q weapon wheel, R reload, F enter/exit, G interact, C switch character, ArrowUp phone, N radio, M mute, T skip time, Tab map, Esc/P pause, F3 stats, F4 quality, H horn, Q/Z signals (in vehicle).

## Performance
Target 60 fps on an integrated GPU: <= 300 draw calls total. Merge static meshes; share geometry/materials; LOD or cull far detail; `quality==='low'` reduces counts. Characters with more detail must MERGE body parts into few meshes (or use one shared geometry per part with InstancedMesh for crowds).

---
# v5 ADDENDUM — MULTIPLAYER ("same server, see and fight each other")
Everything is ADDITIVE; single-player must keep working untouched when not connected. Offline play of the single HTML file still works (multiplayer is optional).
Design: a tiny **zero-dependency Node.js relay server** (`server.js`, Node >= 18, only built-ins: http, crypto, fs, os) that (a) serves the game files over HTTP (`/` = index.html + js/lib/css, `/single` = GTA-SWARM-single.html) and (b) hosts a WebSocket endpoint at `/ws` on the same port (default 8080, env PORT). Players open `http://<server-ip>:8080`. Each player runs their OWN world/AI simulation locally (peds, traffic, cops are NOT synced — each client sees its own crowd). What IS shared: player avatars, the vehicles/boats/bikes players drive, gunfire, hits/kills, chat, scoreboard, time of day + rain.
Load order: world, vehicle, player, ai, story, **net**, ui, audio (index.html and main.js ORDER already wired; `js/net.js` currently a placeholder to be replaced).

## Wire protocol (JSON text frames over WebSocket, field names are exact)
Client -> Server
- `{t:'join', name:'<=16 chars', ch:'luna'|'jace', outfit:int, v:1}` first message. Server replies `welcome`.
- `{t:'s', p:[x,y,z], yaw, an, wp, hp, veh:null|{ty,c,y,sp,ln,st}, sw}` state, sent ~15 Hz by Net while running. `an` animation: 0 idle,1 walk,2 run,3 swim,4 aim,5 dead. `wp` weapon id string. `hp` 0-100. When driving, `p`/`yaw` are the VEHICLE pose; `veh` = {ty:type string, c:paint color int, y:vehicle yaw (same as yaw), sp:speed, ln:lean, st:steer -1..1}. `sw` bool swimming.
- `{t:'chat', text}` (<=120 chars)
- `{t:'shoot', p:[x,y,z], d:[dx,dy,dz], wp}` fired weapon (for remote sound/tracers)
- `{t:'hit', to:<id>, dmg, wp}` shooter-authoritative claim that I damaged player `to` (Net does ray-vs-capsule locally). Also used by vehicle ram: sender is the victim's own client for vehicle hits -> use `{t:'hit', to:<myOwnId>, dmg, wp:'vehicle', by:<driverId>}` (server treats `by` as killer, only accepts when to === sender).
- `{t:'died', by:<id|null>, wp}` I died.
- `{t:'ping', ts}` -> server answers `{t:'pong', ts}`.
Server -> Client
- `{t:'welcome', id, tick:15, max:8, players:[{id,name,ch,outfit,k,d}], env:{tod,rain}}`
- `{t:'join', player:{id,name,ch,outfit,k,d}}`, `{t:'leave', id}`
- `{t:'st', n:[ {id, ...same fields as client 's' except t} , ... ]}` batched snapshot ~15 Hz (only changed players, never echo a player to itself)
- `{t:'chat', id, name, text}` (also server system lines with id:0)
- `{t:'shoot', id, p, d, wp}` relayed to everyone except sender
- `{t:'hit', from, dmg, wp}` sent ONLY to the victim; victim's Net calls `Game.damagePlayer(dmg, 'net')`.
- `{t:'kill', killer, victim, kn, vn, wp}` broadcast; scores updated.
- `{t:'score', list:[{id,name,k,d,ping}]}` every 2 s and on change.
- `{t:'env', tod, rain}` every 3 s (server clock: tod advances 1/240 per second like the single-player day; rain as the server decides, 0..1 slowly changing). Clients ease toward it; T-skip is disabled while online (already done in main.js).
- `{t:'err', msg}` then close, e.g. server full / bad name.
Server rules: max 8 players; names trimmed/sanitized + made unique; ignore malformed JSON; rate limits (state <= 30/s, chat <= 1/0.7s, shoot <= 20/s, hit <= 12/s per player); plausibility: reject `hit` if dmg > 100, or sender/victim unknown/dead recently; `kill` is generated by server from `died`; ping/timeout (drop silent clients after 20 s); never crash on bad input; no player-supplied strings are ever interpreted as HTML (clients must use textContent).

## Client API (Net owns `js/net.js`; UI owns the lobby/chat/HUD)
`Game.net = { connect(urlOrHost, name), disconnect(), sendChat(text), players /*map id->{id,name,ch,pos:THREE.Vector3,yaw,hp,an,wp,veh,k,d,ping,dist}*/, id, connected(bool getter), getScores() /*sorted array*/, defaultUrl() }`
`Game.state.net = { status:'offline'|'connecting'|'online'|'error', url, id, name, ping, count /*players online incl. me*/, error:'' }`
Events: `netStatus {status,error}`, `netJoin {player}`, `netLeave {player}`, `netChat {id,name,text}` (system lines id 0), `netKill {killer,victim,kn,vn,wp}`, `netScore {list}`.
Remote shots are re-emitted locally as `Game.emit('shoot', {pos:Vector3, dir:Vector3, weapon, fromAI:true, fromNet:true})` so Audio plays them and AI ignores them (AI skips `fromAI`). Do not make remote players cause local wanted levels.
Default server URL: when the page is served over http(s) use `ws(s)://<location.host>/ws`; when opened from file:// default to `ws://localhost:8080/ws` and let the user edit it.

## Keys / UI additions (UI owns)
Enter = open chat when online (Enter sends, Esc cancels). While the chat input is focused, UI sets `Game.state.chatOpen = true`, clears `Game.input.keys` and `Game.input.mouseDown`, and the input's keydown/keyup/keypress handlers call `e.stopPropagation()` so game hotkeys do not fire. Hold B = scoreboard. Nametags (name + small hp bar, hidden beyond ~120 m or behind camera) as DOM overlay projected with Game.camera; remote players as colored dots (by id) with names on the minimap and Tab map; kill feed lines for `netKill`; chat log bottom-left (fades after 8 s). Start-screen menu gets a MULTIPLAYER entry: name field (remembered in localStorage `gtaswarm.name`), server address field (remembered `gtaswarm.server`), Connect/Cancel, status text, error text; connecting starts the game like New Game but online. A small ping/players badge while online. Update the controls list with Enter chat and B scores.

## Remote avatars & vehicles (Net owns rendering of remote players)
- On foot: build with `Game.ai.makeHuman(look)` (see ai.js: makeHuman/genLook/poseHuman; recolor shirt per player color) or a simple fallback capsule if unavailable; animate with `poseHuman`-style walk by speed; interpolate between snapshots with ~100 ms buffer, extrapolate briefly; smooth yaw. Dead players lie down/hide for 3 s. Remote players are never entries of `Game.state.peds` / `Game.state.vehicles` / `cops` (AI, Story and UI iterate those and must not see them).
- In a vehicle: show the vehicle visual only (no physics). Vehicle owner may ADD a small exported helper to js/vehicle.js: `Game.vehicle.createVisual(type, colorHex) -> {mesh, update(dt, pose)}` built from the existing buildModel (wheels spin/steer, lean for bikes, bobbing for boats). Ghost visuals are NOT in `Game.state.vehicles`.
- Hit detection (local, shooter-authoritative): on local `shoot` (fromAI not set, not fromNet) raycast vs remote players' capsule (radius 0.45, height 1.8; vehicle: sphere r 2); apply weapon damage table (fists 8, pistol 20, smg 12, shotgun 14 per pellet up to 45 total at point blank — read player.js for real values) and send `hit`. Vehicle ram: the VICTIM's client detects a ghost vehicle with speed > 8 within 2 m and sends the self-hit with `by`.
- Death/respawn: when local `playerDied` fires send `died`; respawn is the existing single-player respawn.
- Env: ease `Game.state.timeOfDay` and `Game.world.setRain`/`Game.state.weather.rain` toward server values.
Performance: remote-player work must stay < 1 ms/frame with 8 players; no per-frame allocations in update.

---
# v6 ADDENDUM — ROOMS (host opens a room, friends join with a room code) + FULL TRADITIONAL-CHINESE UI
Problem being fixed: v5 needed someone to run server.js; players who just opened the HTML got "cannot connect". New default: **no server to run**. The host's BROWSER is the server; guests connect to it directly with WebRTC data channels. A free public PeerJS-compatible signaling broker (`wss://0.peerjs.com/peerjs`, key `peerjs`, reachable, verified) is used ONLY to exchange connection info. The LAN `server.js` mode from v5 stays available as an "advanced" option and must keep working unchanged.

## Room code
5 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I), shown like `K7QX2`. Broker peer id = `'gtaswarm-v6-' + code`. Input is trimmed/uppercased; O->0 style confusion not needed.

## Files / ownership
- `js/room.js` (Room agent): signaling client + RTC transport + browser-side host relay. Pure-JS, NO libraries, NO downloads: implement the broker protocol natively with `WebSocket` and `RTCPeerConnection`.
- `js/net.js` (Room agent): add room API; everything in the v5 client API keeps working.
- `js/ui.js`, `style.css`, `index.html` (UI agent): menus + ALL visible text in Traditional Chinese.
- `js/story.js`, `js/ai.js`, `js/player.js`, `js/vehicle.js`, `js/world.js`, `js/audio.js`, `js/main.js` (Text agent): translate player-visible strings only.

## Broker protocol (what room.js speaks; messages are JSON text)
Get an id not needed: we choose our own id. Open `wss://0.peerjs.com/peerjs?key=peerjs&id=<peerId>&token=<random 10 chars>`; server sends `{type:'OPEN'}` (or `{type:'ID-TAKEN'}` / `{type:'INVALID-KEY'}` + close). Send `{type:'HEARTBEAT'}` every 5 s. Relay messages have the shape `{type:'OFFER'|'ANSWER'|'CANDIDATE'|'LEAVE', src:<id>, dst:<id>, payload:{...any JSON incl. sdp/candidate/connectionId}}`; the broker adds `src` for the receiver. When `dst` is not connected the broker replies `{type:'EXPIRE', src:<dst>}` => "room not found". Host registers `gtaswarm-v6-CODE`; a guest registers a random id `gtaswarm-v6-g-<8 random chars>` then sends OFFER to the host id. ICE servers: `stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302` (no TURN). Data channel: one reliable ordered channel named `game`... **but state snapshots should use a second unreliable channel** (`ordered:false, maxRetransmits:0`, label `fast`) for type 's'/'st' messages if open, falling back to the reliable one. Each channel message = ONE JSON string, same wire protocol as the v5 ADDENDUM (join/welcome/s/st/chat/shoot/hit/died/kill/score/env/leave/err/ping/pong). Timeouts: signaling 8 s, whole join 15 s.

## Host relay (inside the host's browser)
Port the game logic of `server.js` (players map, ids, names sanitized/unique, max 8 (`MAX_PLAYERS`), 15 Hz batched `st` snapshots of changed players only, chat with rate limit, shoot relay, hit plausibility + rate limits, died->kill with scoreboard, `score` every 2 s, `env` every 3 s using the HOST's `Game.state.timeOfDay`/rain, `err` on full, 20 s idle drop, join system lines) as a transport-agnostic class `RoomRelay` with `addClient(sendFn, closeFn) -> {receive(str), close()}`. The host's own player joins through an in-memory loopback client (no RTC). Guest disconnect => `leave` broadcast + system chat line. Host leaving/closing the tab => guests get a clear error. Keep `server.js` untouched.

## Client API additions (Net, `Game.net`)
- `hostRoom(name) -> Promise<{code}>`: registers with the broker, starts the relay, joins the host as player, sets status 'online'. Rejects with a Chinese message.
- `joinRoom(code, name) -> Promise`: connects, sends `join`, resolves when `welcome` arrives. Rejects with one of the Chinese messages below.
- `roomCode()`, `isHost()`, `leaveRoom()` (= `disconnect()`; host leaving closes the room).
- `Game.state.net.room = null | {code, role:'host'|'guest', count}`; `Game.state.net.status` as before ('offline'|'connecting'|'online'|'error'); `Game.state.net.error` = a Chinese message. Events as before plus `netRoom {code, role}`.
- Error messages (Chinese, exact intent): 找不到這個房間，請確認房號 / 房間已滿（最多 8 人） / 無法連上配對服務，請檢查網路 / 連線逾時，雙方網路可能無法直連（可改用同一個 Wi-Fi 或手機熱點） / 房主已關閉房間 / 與房主的連線中斷 / 這個瀏覽器不支援多人連線 (no RTCPeerConnection) / 房號格式不正確.
- `Game.net.connect(urlOrHost, name)` (server mode) keeps working; its errors are also Chinese.

## UI (UI agent)
Start-screen "多人連線" panel: name field; big buttons **建立房間** and **加入房間**; join shows a 5-char code input (auto-uppercase, paste friendly, Enter joins); after hosting show the room code HUGE with a **複製房號** button (navigator.clipboard with fallback) and the note "請把房號傳給朋友；房主請讓這個分頁保持在前景（不要縮小或切到別的分頁）"; live Chinese status; errors in red with the reason; a collapsed "進階：連到伺服器" section keeps the old server address field. In game: badge shows "房號 K7QX2 · 3 人 · 25ms" (click copies), pause menu shows the room code and "離開房間". Host sees a "房主" tag in the scoreboard (`Game.net.isHost()` for self; the host id is 1 by convention: `id===1`).

## FULL Chinese (Traditional, 繁體中文, Taiwan wording)
ALL player-visible text must be Traditional Chinese: menus, HUD, prompts, phone apps, mission titles/steps/dialogue/banners, side jobs, kill feed, social posts, shop/zone names, vehicle & weapon names, errors, controls. Keep short keycap labels (WASD, Shift, Tab, Esc, F...) as they are. Do NOT change code identifiers, event names, JSON field names, storage keys, ids (`'luna'`,`'jace'`, weapon ids, vehicle `type` strings, zone ids). Names: Luna=露娜, Jace=傑斯, Solara=索拉拉州, Neon Bay=霓虹灣. Weapons: 拳頭/手槍/衝鋒槍/霰彈槍. Vehicles: 轎車/跑車/休旅車/卡車/警車/肌肉車/廂型車/重機/快艇/敞篷車. Colors: 白/黑/紅/藍/綠/黃/銀/橘/紫/粉紅 etc.
Display-vs-logic split: where code compares or maps by a visible string, add a separate display field instead of translating the key. New additive fields: `storyDialogue {speaker (unchanged English id), speakerName (Chinese display), text, duration}`; `zones[i].nameZh`, `shops[i].nameZh`, `safehouses[i].nameZh` must all exist (UI shows nameZh, falling back to name); street names shown in the district banner come from world.js and must be Chinese there. Audio must recognise speaker ids as before AND the Chinese names.

---
# v7 ADDENDUM — 畫面精緻化、玩法多元、回血、載具耐久（3 個代理）
Ownership: **Vehicle** = js/vehicle.js, js/audio.js. **Gameplay** = js/story.js, js/player.js, js/ai.js, js/ui.js. **Graphics** = js/world.js, js/main.js, style.css, index.html. Nobody edits another's files; need a change elsewhere → add a documented event/field and tell the lead in your report.
Rules: no downloads/external assets (all procedural); all player-visible text Traditional Chinese (Taiwan wording); do not rename ids/events/fields/storage keys; multiplayer protocol (v5/v6 addenda) unchanged — new pickups/activities are local-only, but vehicles/avatars still sync as before; save-file compatible (only add fields); keep `node --check` and tests/*.js passing; perf budget ≤300 draw calls (currently 50–100), keep software-WebGL smoke test error-free.
Shared contracts added in v7:
- `Game.state.player.armor` (0..maxArmor=100), absorbs 70% of damage before hp (Gameplay owns; main.js `Game.damagePlayer` is Graphics-owned and must call `Game.absorbDamage(n)` if defined: returns the hp part).
- `Game.vehicle.repair(v, amount)`; vehicle fields `v.burning` (bool), `v.burnT` (seconds until explosion once burning, ~6–9 s, extinguished by repair or water), event `vehicleBurning {vehicle}`; `Game.vehicle.damage(v, amount, dx, dz)` keeps its signature.
- New events (Gameplay): `pickup {kind:'health'|'armor'|'cash'|'ammo', amount}`, `activityStart/activityEnd {id,title}`.

---
# v8 ADDENDUM — 人物/場景大幅細緻化、更多武器/手機App/互動、衣服試穿（4 個代理）
User feedback: "人和場景感覺連麥塊都比不上" → raise detail a lot; more weapons, more phone apps, more ways to interact with characters/items, more varied/fun gameplay; and: clothing shop currently charges $100 on a single press and randomly changes outfit — it must be a TRY-ON flow: preview outfits freely (free), pay only on 確定購買.
Ownership (nobody edits another's files; need something elsewhere → expose an API/event and report): 
- **Chars** = js/ai.js (all NPC/ped/cop/gang models, animation, clothing/hair/face variety, plus NPC interaction logic).
- **World** = js/world.js, js/main.js, style.css, index.html (scene detail, props, textures, lighting; also owns the shared style.css — others inject CSS from JS).
- **Arms** = js/player.js, js/vehicle.js, js/audio.js (player character model detail incl. outfit rendering API, new weapons + weapon models + ammo/pickups, melee, throwables, vehicle extras/weapons-from-car if any, sounds).
- **Systems** = js/story.js, js/ui.js (clothing try-on UI + shop flows, phone apps, NPC interaction menu, inventory/items, new activities/missions, HUD for new weapons).
Contracts (all additive; keep v5–v7 ones; multiplayer protocol unchanged; saves only gain fields; all visible text Traditional Chinese; no external assets/downloads; ≤300 draw calls typical, mind perf with many peds — use shared geometries/materials, merge static parts, LOD/hide beyond distance):
- Outfits (Arms implements, Systems drives): `Game.player.outfitCatalog(charId)` → `[{id, name(中文), price, tags}]` ≥ 12 outfits per character (distinct top/bottom/jacket/hat/shoe colours+styles, built from procedural parts/canvas textures); `Game.player.previewOutfit(charId, outfitId|null)` shows an outfit WITHOUT saving (null = revert to owned); `Game.player.setOutfit(outfitId, charId)` (existing, now accepts ids and old numeric seeds) commits; `Game.player.getOutfits()` unchanged shape + `owned` list via `Game.player.ownedOutfits(charId)`.
- NPC interaction (Chars implements, Systems shows menu): `Game.ai.nearestInteractable(maxDist)` → `{id, kind:'ped'|'shopkeeper'|…, name, actions:[{id,label(中文),cost?}]}` or null; `Game.ai.interact(targetId, actionId)` → `{ok, message(中文), money?}`; actions include 打招呼, 聊天（隨機對話）, 稱讚, 擊掌, 請喝飲料($), 問路（在地圖標記）, 拍照合影, 乞討/給小費, 挑釁, 偷竊（風險）, 恐嚇, 邀請同行(小幫手跟隨一段時間). Reactions animate the ped (wave, laugh, angry, flee) and may raise/lower `Game.state.player.rep` (聲望 -100..100, Systems shows it).
- Weapons (Arms): add ≥ 8 new weapons with distinct models, sounds, stats: e.g. 棒球棒, 開山刀, 撬棍(melee); 烏茲衝鋒槍, 突擊步槍, 狙擊槍(zoom), 榴彈發射器, 火箭筒(destroys cars), 火焰噴射器; throwables 手榴彈, 煙霧彈, 閃光彈, 燃燒瓶; gadgets 醫療針. API: `Game.player.weaponList()` → `[{id,name(中文),type,slot,ammoKey,owned,ammo,mag,price}]`, `Game.player.giveWeapon(id, ammo)`, `Game.player.setWeapon(id)`; keep existing weapon ids ('fist','pistol','smg','shotgun'). Weapon wheel (ui.js, Systems) must list all owned weapons grouped by slot; gun shop sells them.
- Phone (Systems): ≥ 6 new apps (e.g. 相機/相簿(截圖存 localStorage), 音樂/電台點播, 天氣, 計算機, 備忘錄/任務紀錄, 外送/叫車(呼叫計程車或叫載具到自己位置), 股票/加密幣小遊戲(模擬、純虛構), 小遊戲(貪食蛇/記憶)、銀行轉帳(模擬)、通訊錄打電話給 NPC 觸發劇情/買武器快遞).
- Systems also adds: inventory of items (飲料/零食/工具/鑰匙卡/開鎖器等 with use), shop browsing (gun shop catalog UI with preview + 確定購買, snack shop menu), more activities/mini-games (e.g. 搶劫小店、飛車追逐、釣魚、跳傘? 保鑣護送、賭場小遊戲(純虛構籌碼)、運動(慢跑/拳擊擂台)), rep system, and clearly fun side content; all with Chinese text and persistence.
- World/Chars visual bar: "better than Minecraft" = clearly more refined than blocky: smooth/bevelled shapes, many sub-parts, canvas textures with detail/normal-ish shading, faces/eyes/hair styles/clothes layers/accessories for people (heads not boxes; hands with fingers/gloves; shoes; cloth folds via geometry; skin tones; body type variety; ped idle/gesture animations), richer vehicles shared with Arms only for audio/weapons; world: facade materials with trim/cornices/windows with frames and reflections, interiors visible through shop windows (cheap fake interior planes), roads with cracks/patches/manholes, props (cars parked, trash, plants, signs, fences), trees with real foliage clusters, grass blades near player, water, sky.

# v8.1 ADDENDUM — 可進入的室內場景（World / Chars / Systems 三個代理）
目標：商店、槍店、服飾店、咖啡廳、安全屋都能「走進去」，內有細緻擺設，像 GTA。做法＝「口袋室內」：每個室內蓋在地圖外的遠處（例如 x = 3000 + i*100, z = 3000，地板 y=0），同一個 scene，進入時把玩家傳送過去、隱藏外面城市以省效能，離開時傳回門口。全部繁體中文、程序化資產、保留既有 API 與存檔相容、多人協定不變（在室內時對其他玩家視為隱藏或留在門口，見下）。
Ownership：World = js/world.js（+ main.js 如需）；Chars = js/ai.js；Systems = js/story.js、js/ui.js。互不改對方檔案。
**World API（World 實作）**
- `Game.world.interiors` → `[{id, kind:'convenience'|'gun'|'clothes'|'cafe'|'gas'|'safehouse', nameZh, doorOutside:{x,z,yaw}, spawn:{x,z,yaw} (室內入口內側), exit:{x,z} (室內門口觸發點), counter:{x,z}|null, wardrobe:{x,z}|null (服飾店試衣間/鏡子), bed:{x,z}|null, owner?}]`，涵蓋現有 `Game.world.shops` 與 `Game.world.safehouses` 的每一個 id（id 相同，shop/safehouse 的 id 即 interior id）。
- `Game.world.enterInterior(id)` → boolean：傳送玩家（改 `Game.state.player.pos`／yaw，速度歸零）、隱藏外部城市群組（建築/路面/樹/草/天空雲等，保留天空與光源）、顯示該室內、設定室內光照（暖色點光源 1–3 盞，不得增加過多繪製呼叫）、設 `Game.state.interior = id`、`emit('interiorEnter',{id,kind})`。`Game.world.exitInterior()` → 反向，傳回 `doorOutside`、還原可見性、`Game.state.interior = null`、`emit('interiorExit',{id})`。`Game.world.currentInterior()` → id|null。進入／離開時 emit 前後各至少延遲 1 幀確保 UI 淡入淡出。
- 室內碰撞：牆、櫃檯、貨架、家具要有 collider（與城市同一套 collider 機制，必要時提供 `Game.world.addColliders/removeColliders`）；室內地板 y=0、天花板、可見的門框；室內不得有車輛、雨、風。
- 各類擺設（程序化、共用幾何與材質、靜態網格合併，每個室內 ≤ 25 個繪製呼叫、≤ 6 萬頂點，同時只建立／顯示目前進入的那一間，其餘延遲建置或隱藏）：便利商店（貨架＋商品色塊、冷藏櫃、櫃檯＋收銀機、雜誌架、燈管）；槍店（牆面武器陳列、玻璃櫃台、靶紙、霓虹招牌）；服飾店（衣架、模特兒、試衣間布簾、整面鏡子［可用 Reflector 或簡單鏡面材質，效能優先］）；咖啡廳（吧台、咖啡機、桌椅、菜單板）；加油站商店；安全屋公寓（床、沙發、電視［動態畫面用 canvas 小動畫］、書桌、衣櫃、窗外夜景、廚房）。
- 室內與室外「重疊」問題：室外門口維持現狀（假內裝窗），門前要有可辨識的進入點（地面標記與 `Game.world.interiors[i].doorOutside`）。
**State / events（共用）**：`Game.state.interior`（id|null）；事件 `interiorEnter`、`interiorExit`。
**Chars API（Chars 實作，ai.js）**
- 監聽 `interiorEnter/Exit`：進入時暫停並隱藏所有室外路人／警察／幫派／交通／動物（不銷毀，保留狀態），離開時恢復；通緝中的警察在玩家進入室內時停止追擊計時（且 Systems 會在通緝>0 時禁止進入，雙重保險）。
- 室內店員／顧客 NPC：`Game.ai.spawnInteriorNpcs(id, interior)`（由 ai.js 自行監聽 interiorEnter 呼叫即可）在櫃檯後放 1 位店員（kind:'shopkeeper'，沿用既有模型、制服變化），咖啡廳/服飾店另放 0–2 位顧客（會走動／看貨架）；`nearestInteractable` 要能回傳店員（actions：打招呼、聊天、購物（emit `shopOpen` 事件，payload 含 interior id）、搶劫（沿用既有搶劫邏輯，成功/失敗都要合理，室內搶劫可獲現金但會產生 2 星通緝並強制把玩家留在室內，需 exitInterior 後才有警察出現）。離開時移除。
**Systems（story.js、ui.js）**
- 進入：玩家站在 `doorOutside` 範圍內，且通緝=0、不在載具/船上時，顯示提示「按 F 進入：<店名>」（若通緝>0 顯示「先甩掉警察」）；按 F → 黑幕淡出 → `world.enterInterior` → 淡入；室內顯示店名橫幅（類似區域名稱）。離開：站在 `exit` 範圍按 F。ESC/暫停選單在室內仍可用；手機照常可用。
- 室內購物：走到 `counter` 附近按 Y（或與店員互動選「購物」）開對應店面板（既有 openShopUI／槍店目錄／試衣間 UI；服飾店在 `wardrobe` 鏡子前按 Y 開試衣間，試穿預覽照舊）；既有「在門口直接開店」的流程改為：商店類型必須先進入室內才能購物（為相容保留 fallback：若 `Game.world.enterInterior` 不存在就沿用舊行為）。
- 安全屋：在 `bed` 按 Y 可睡覺（快轉時間並存檔，既有存檔邏輯）；衣櫃（若有 wardrobe）可換已購買的衣服。
- 存檔：不得把「在室內」存進存檔；讀檔一律從門口外開始（`Game.state.interior=null`）。多人：進入室內時對 net 的位置廣播維持門口外座標（呼叫 `Game.net`既有 API 或直接把 Game.state.player.pos 暫存門口——請 Systems 於進入時把 `Game.state.player.netPos` 設為門口座標並回報給總指揮，net.js 不由三人修改）。
- 地圖／小地圖：室內時小地圖顯示「室內」字樣並隱藏城市（或顯示簡單室內平面圖）。
驗證：每個代理自己用無頭 Chrome／本機伺服器（PORT 分別用 8121/8122/8123，用完自己停）；`node --check js/*.js`；`tests/*.js` 全過；進出 ≥ 20 次無洩漏（draw calls、geometry、記憶體穩定）、室內繪製呼叫 ≤ 80 總計、室外繪製呼叫回復到進入前。

# v8.2 ADDENDUM — 劇情過場動畫（Cinema / Story 兩個代理）
目標：像 GTA 的任務開場／結尾過場：黑邊（letterbox）電影運鏡、角色近景、字幕對白（說話者中文名＋台詞）、淡入淡出，可跳過。純程序化，無外部資源，全繁體中文。只在單人模式播放（連線中直接略過）。
Ownership：**Cinema** = 新檔 `js/cutscene.js`（另可改 `index.html` 加一行 `<script src="js/cutscene.js"></script>`（放在 story.js 之後、room.js 之前）、`js/main.js` 的更新順序與暫停邏輯）；**Story** = `js/story.js`（必要時 `js/ui.js` 隱藏重複字幕）。不得改其他檔案。
**Cutscene API（Cinema 實作，`Game.cutscene`）**
- `play(script, opts)` → Promise（結束時 resolve `{skipped}`）；`isPlaying()`；`skip()`（空白鍵／Enter／點擊「跳過」按鈕，需按住或二次確認避免誤觸，顯示「按 空白鍵 跳過」提示）；`forMission(id, phase)` → 該任務 `phase`（'intro'|'outro'）的預設腳本或 null（Cinema 內含 8 個主線任務各自的開場與結尾、新遊戲開場、全劇終結尾腳本；任務 id 與台詞見 story.js 的 MISSIONS／各 `intro`、`outro`；Cinema 可讀 `Game.story` 取任務資料，但台詞以 story.js 為準，不得在 cutscene.js 另寫會和任務台詞衝突的對白，請用 `lines` 參數傳入）；`forMission(id, phase, lines)` 的 lines 為 `[['Luna','台詞'],...]`，說話者顯示名用既有中文名（露娜／傑斯，見 `speakerName` 規則）。
- script 格式：`{ id, skippable:true, shots:[ { dur:秒, cam:{ from:{pos:[x,y,z]|ref, look:[x,y,z]|ref, fov}, to:{...}, ease:'inout' } | { orbit:{ target:ref, radius, height, startAngle, speed, fov } }, lines:[[speaker,text,秒?]], fade:'in'|'out'|'none', focus:'lucia'|'jason'|null } ] }`；ref 可為 `'player'|'contact'|'vehicle'|{x,z}|[x,y,z]|'house:<id>'|'zone:<id>'`（Cinema 解析，找不到則退回玩家）。
- 事件：`cutsceneStart {id}`、`cutsceneEnd {id, skipped}`；狀態 `Game.state.cutscene = true/false`。
- 播放期間凍結玩法：玩家輸入忽略、AI／交通／警察／計時器／通緝／任務計時暫停（建議由 main.js 在 `Game.state.cutscene` 為真時只更新 world、cutscene、ui、audio；玩家模型照常渲染並可播放簡單姿勢），玩家無敵；結束時鏡頭平滑回到遊戲鏡頭（0.5 秒內補間），還原輸入。畫面：上下黑邊淡入、HUD 隱藏、字幕置於下黑邊上方；說話角色名稱以色彩區分。需處理：暫停選單／手機在過場中不可開；室內場景中不播（略過）；玩家死亡／逮捕時中止。
**Story 整合（Story 實作，story.js）**
- 新遊戲開始：播 `Game.cutscene.forMission('opening','intro')`（開場運鏡＋標題字卡「索拉拉」），結束後再給玩家控制。
- 每個主線任務：開始時以 `Game.cutscene.forMission(id,'intro', m.intro)` 播放開場，過場結束後才開始任務計時與第一步；任務完成時以 `forMission(id,'outro', m.outro)` 播放結尾，播完才結算獎勵橫幅。支線／活動不播。全劇終播 `forMission('finale','outro')`。
- `Game.cutscene` 不存在、連線中、在室內、或使用者在設定關閉（`Game.settings.cutscenes === false`）→ 完全沿用舊的字幕流程，不得壞。過場期間不要再把同一批台詞送進 `storyDialogue`（避免重複字幕），跳過時直接進入任務。存檔：新增 `seenCutscenes`（id 陣列）；已看過的任務再重玩（重新開始／再挑戰）預設仍播但可立即跳過；讀檔不重播。ui.js 暫停選單加「過場動畫：開／關」切換（Systems 檔案，由 Story 代理處理）。
驗證：兩代理都要在本機伺服器＋瀏覽器窗格實測（Cinema 用 PORT 8141、Story 用 PORT 8142，用完自己停；窗格背景時 rAF 被節流，請手動呼叫各模組 update 與 renderer.render 驅動，勿在 renderer.render 外包 wrapper 讀 info）：`node --check js/*.js`、`tests/*.js` 全過、播放→跳過→播放 20 次無洩漏、結束後繪製呼叫回復、各主線過場至少截圖一張。
