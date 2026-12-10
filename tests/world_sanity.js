// node tests/world_sanity.js  -- v4 data-level sanity (no THREE needed) + optional real-THREE build (lib/three.min.js)
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
global.window = { Game: { modules: {}, state: { timeOfDay: 0.35 } } };
require('../js/world.js');
const W = window.Game.world;

// --- basic shape ---
assert(W.size === 900 && W.colliders.length > 300, 'size/colliders');
assert(W.roads.length >= 42 + 5, 'roads: 42 block loops + ring x2 + 3 local');
const sp = W.spawnPoints.player;
assert(!W.collide(sp.x, sp.z, 0.6) && !W.isWater(sp.x, sp.z), 'spawn free');
assert(W.zoneAt(sp.x, sp.z).id === 'vice_beach', 'spawn in Vice Beach');

// --- roads: closed loops, small waypoint spacing, free of colliders and water ---
for (const loop of W.roads) {
  assert(loop.length >= 4);
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length], d = Math.hypot(b.x - a.x, b.z - a.z);
    assert(d <= 34, 'waypoint gap ' + d.toFixed(1) + ' at ' + JSON.stringify(a));
    for (let t = 0; t <= 1; t += 0.25) {
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      assert(!W.collide(x, z, 1.5), 'road blocked ' + x.toFixed(1) + ',' + z.toFixed(1));
      assert(!W.isWater(x, z), 'road in water ' + x + ',' + z);
      assert(Math.abs(x) < 445 && Math.abs(z) < 445, 'road outside walls');
    }
  }
}
for (let i = 0; i < 3000; i++) {
  const r = W.randomRoadPoint(); assert(!W.collide(r.x, r.z, 1.5) && !W.isWater(r.x, r.z), 'road point ' + JSON.stringify(r));
  const s = W.randomSidewalkPoint(); assert(!W.collide(s.x, s.z, 0.4) && !W.isWater(s.x, s.z), 'sidewalk ' + JSON.stringify(s));
}

// --- zones ---
const ids = W.zones.map(z => z.id), types = W.zones.map(z => z.type);
['city', 'beach', 'marina', 'swamp', 'industrial', 'suburb', 'highway'].forEach(t => assert(types.includes(t), 'zone type ' + t));
W.zones.forEach(z => assert(z.name && z.nameZh && z.minX < z.maxX && z.minZ < z.maxZ));
assert(W.zoneAt(0, 0).type === 'city' && W.zoneAt(-420, 0).type === 'swamp' && W.zoneAt(0, -400).type === 'industrial');
assert(W.zoneAt(0, 400).type === 'suburb' && W.zoneAt(340, -400).type === 'marina' && W.zoneAt(-100, -350).type === 'highway');
assert(W.zoneAt(2000, 0), 'zoneAt outside map returns nearest');

// --- water ---
assert(Math.abs(W.waterLevel + 0.3) < 1e-9);
assert(W.isWater(420, 0) && W.isWater(330, -400) && W.isWater(-100, -320) && W.isWater(-435, 0) && W.isWater(-377, -120) && W.isWater(0, -435));
assert(!W.isWater(0, 0) && !W.isWater(350, 0) && !W.isWater(-100, -350) && !W.isWater(-100, -405), 'bridges/land are not water');
assert(!W.isWater(400, -60), 'ocean pier is a deck'); assert(!W.isWater(318, -400), 'marina pier is a deck');
assert(W.groundHeight(400, -60) > 0.2, 'pier deck height');
(W.spawnPoints.marinaBoats.concat(W.spawnPoints.swampBoats)).forEach(b => assert(W.isWater(b.x, b.z) && !W.collide(b.x, b.z, 2.5), 'boat spawn ' + JSON.stringify(b)));

// --- shops & safehouses ---
const cnt = t => W.shops.filter(s => s.type === t).length;
assert(cnt('convenience') + cnt('gas') >= 6 && cnt('gun') >= 2 && cnt('clothes') >= 2 && cnt('gas') >= 2, 'shop counts');
assert(W.shops.filter(s => s.type === 'gun').every(s => s.name === 'Ammu-Swarm'));
for (const s of W.shops) {
  assert(s.id && s.name && s.nameZh && s.door && s.counter && typeof s.counter.yaw === 'number');
  assert(!W.collide(s.door.x, s.door.z, 0.5) && !W.isWater(s.door.x, s.door.z), 'shop door free ' + s.id);
  assert(!W.collide(s.counter.x, s.counter.z, 0.3), 'shop counter free ' + s.id);
}
assert(W.safehouses.length >= 2 && W.safehouses.length <= 3);
const owners = W.safehouses.map(h => h.owner);
assert(owners.includes('lucia') && owners.includes('jason'));
assert(W.zoneAt(W.safehouses[0].door.x, W.safehouses[0].door.z).type === 'beach');
assert(W.safehouses.some(h => W.zoneAt(h.door.x, h.door.z).type === 'suburb'));
for (const h of W.safehouses) assert(!W.collide(h.door.x, h.door.z, 0.5) && !W.isWater(h.door.x, h.door.z), 'safehouse door ' + h.id);

// --- walls ---
assert(W.collide(447, 0, 0.5) && W.collide(-447, 0, 0.5) && W.collide(0, 447, 0.5) && W.collide(0, -447, 0.5));
const b = W.colliders[0], h = W.collide((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2, 0.5);
assert(h && h.pen > 0 && 'nx' in h && 'nz' in h && 'x' in h && 'z' in h);

// --- module update (no scene) ---
window.Game.modules.world.init({}); window.Game.modules.world.update(1, {});
assert(Math.abs(window.Game.state.timeOfDay - (0.35 + 1 / 240)) < 1e-9 || window.Game.state.timeOfDay > 0.7);
console.log('world data sanity OK: colliders', W.colliders.length, 'roads', W.roads.length, 'shops', W.shops.length, 'safehouses', W.safehouses.length);

// --- real THREE build (counts draw calls / vertices) ---
const threePath = path.join(__dirname, '..', 'lib', 'three.min.js');
if (fs.existsSync(threePath)) {
  const ctx = { console, Math, Float32Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, Array, Object, JSON };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(threePath, 'utf8'), ctx);
  const THREE = ctx.THREE;
  ctx.Game = { modules: {}, state: { timeOfDay: 0.35, player: { pos: new THREE.Vector3(311, 0, 13) } }, settings: { quality: 'high', shadows: true } };
  ctx.Game.scene = new THREE.Scene(); ctx.Game.camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 1000);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'world.js'), 'utf8'), ctx);
  ctx.Game.modules.world.init(ctx.Game);
  for (let i = 0; i < 20; i++) ctx.Game.modules.world.update(0.5, ctx.Game);
  let draws = 0, verts = 0;
  ctx.Game.scene.traverse(o => { if ((o.isMesh || o.isPoints || o.isLine) && o.visible) { draws++; verts += o.geometry.attributes.position ? o.geometry.attributes.position.count : 0; } });
  console.log('real THREE build OK: world draw objects', draws, 'vertices', verts);
  assert(draws <= 150, 'draw calls');
}
