'use strict';
// Run: node tests/net_client_test.js  -- (also covers hostRoom/joinRoom with room.js stubs) loads lib/three.min.js + js/net.js in a vm with a stubbed Game and fake WebSocket
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } }

let fakeNow = 1000;
class FakeWS {
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeWS.last = this; FakeWS.all.push(this); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; if (this.onclose) this.onclose({ code: 1000 }); }
  _open() { this.readyState = 1; this.onopen && this.onopen(); }
  _msg(o) { this.onmessage && this.onmessage({ data: JSON.stringify(o) }); }
}
FakeWS.all = [];

const handlers = {}, events = [];
const scene = { children: [], add(o) { this.children.push(o); o.parent = this; }, remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); o.parent = null; } };
const sandbox = { console, setTimeout, clearTimeout, setInterval, clearInterval, Math, JSON, Date, isFinite, parseInt, parseFloat, Float32Array, Float64Array, Object, Array, String, Number, Uint8Array, Uint16Array, Uint32Array, Int32Array, Int16Array, Int8Array, Uint8ClampedArray, ArrayBuffer, DataView, Map, Set, WeakMap, Promise, Error, RegExp, Symbol };
sandbox.window = sandbox; sandbox.self = sandbox;
sandbox.WebSocket = FakeWS; sandbox.RTCPeerConnection = function () {};
sandbox.performance = { now: () => fakeNow };
sandbox.document = { createElementNS: () => ({}), createElement: () => ({ getContext: () => null, style: {} }) };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'lib/three.min.js'), 'utf8'), sandbox);
const THREE = sandbox.THREE;

const dmgCalls = [];
const Game = sandbox.Game = {
  modules: {}, scene, camera: new THREE.PerspectiveCamera(),
  settings: { shadows: true, quality: 'high' },
  input: { keys: {}, mouseDown: false },
  state: { running: true, paused: false, timeOfDay: 0.9, rawDt: 0.016, weather: { rain: 0 }, vehicles: [], peds: [], cops: [], player: { pos: new THREE.Vector3(0, 0, 0), yaw: 0, hp: 100, alive: true, vehicle: null } },
  on(n, f) { (handlers[n] = handlers[n] || []).push(f); },
  emit(n, d) { events.push([n, d]); (handlers[n] || []).forEach(f => f(d)); },
  damagePlayer(n, s) { dmgCalls.push([n, s]); },
  player: { current: 'jason', weapon: { id: 'pistol' }, weapons: [{ id: 'pistol', dmg: 25, pellets: 1, spread: 0 }, { id: 'shotgun', dmg: 14, pellets: 6, spread: 0.07 }], getOutfits: () => ({ lucia: 1, jason: 3 }) },
  world: { colliders: [], setRain(x) { Game.state.weather.rain = x; } },
  ai: null,
  vehicle: { createVisual(type, c) { const g = new THREE.Group(); return { mesh: g, update() { this.n = (this.n || 0) + 1; }, dispose() { if (g.parent) g.parent.remove(g); this.disposed = true; } }; } }
};
Game.camera.position.set(0, 1.6, -5); 
vm.runInContext(fs.readFileSync(path.join(root, 'js/room.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'js/net.js'), 'utf8'), sandbox);
Game.modules.net.init(Game);
const net = Game.net, S = Game.state.net;
function frames(n, dt) { dt = dt || 0.016; for (let i = 0; i < n; i++) { fakeNow += dt * 1000; Game.modules.net.update(dt, Game); } }
function ev(n) { return events.filter(e => e[0] === n).map(e => e[1]); }
function hasNaN(o) { return JSON.stringify(o, (k, v) => (typeof v === 'number' && !isFinite(v)) ? 'NaN' : v).includes('"NaN"'); }

console.log('offline cost');
frames(5);
ok(S.status === 'offline' && !net.connected, 'offline by default');
ok(net.defaultUrl() === 'ws://localhost:8080/ws', 'default url from file://-like env');

console.log('connect + welcome');
net.connect('127.0.0.1:8080', 'Tester<script>');
ok(S.status === 'connecting', 'status connecting');
const ws = FakeWS.last;
ok(ws.url === 'ws://127.0.0.1:8080/ws', 'url normalized: ' + ws.url);
ws._open();
const j = ws.sent[0];
ok(j && j.t === 'join' && j.ch === 'jace' && j.outfit === 3 && j.v === 1 && j.name.length <= 16 && !/[<>]/.test(j.name), 'join message ok ' + JSON.stringify(j));
ws._msg({ t: 'welcome', id: 5, tick: 15, max: 8, players: [{ id: 5, name: 'Tester', ch: 'jace', outfit: 3, k: 0, d: 0 }, { id: 2, name: 'Bob', ch: 'luna', outfit: 1, k: 1, d: 0 }], env: { tod: 0.2, rain: 0.5 } });
ok(S.status === 'online' && net.connected && net.id === 5 && S.count === 2, 'online, id, count');
ok(net.players[2] && !net.players[5], 'players map excludes me');
ok(Math.abs(Game.state.timeOfDay - 0.2) < 1e-6 && Game.state.weather.rain === 0.5, 'env snapped on welcome');
ok(ev('netStatus').some(e => e.status === 'online'), 'netStatus online emitted');

console.log('snapshots / interpolation');
const t0 = fakeNow;
function st(id, x, z, extra) { return Object.assign({ id, p: [x, 0, z], yaw: 1.0, an: 1, wp: 'pistol', hp: 100, veh: null, sw: false }, extra || {}); }
ws._msg({ t: 'st', n: [st(2, 10, 10)] });
frames(4, 0.0167);
ws._msg({ t: 'st', n: [st(2, 11, 10)] });
frames(4, 0.0167);
ws._msg({ t: 'st', n: [st(2, 12, 10)] });
frames(3, 0.0167);
const b = net.players[2];
ok(b._av && b._av.mesh.parent === scene, 'avatar created and in scene');
ok(b.pos.x > 10 && b.pos.x < 12.2, 'interpolated x between snapshots: ' + b.pos.x.toFixed(3));
ok(!Game.state.peds.length && !Game.state.vehicles.length && !Game.state.cops.length, 'no pollution of peds/vehicles/cops');
ok(Math.abs(b.dist - Math.hypot(b.pos.x, b.pos.z)) < 0.2, 'dist exposed: ' + b.dist.toFixed(2));
frames(60);
ok(isFinite(b.pos.x) && Math.abs(b.pos.x - 12) < 2.6, 'extrapolation bounded: ' + b.pos.x.toFixed(2));

console.log('state send');
ws.sent.length = 0;
Game.state.player.pos.set(3, 0, 4); Game.state.player.yaw = 0.5;
frames(30, 0.0167);
const ss = ws.sent.filter(m => m.t === 's');
ok(ss.length >= 6 && ss.length <= 10, 'state rate ~15Hz over 0.5s: ' + ss.length);
ok(ss.length && ss[ss.length - 1].p[0] === 3 && ss[ss.length - 1].veh === null && ss[ss.length - 1].an >= 0, 'state fields');
Game.state.player.vehicle = { type: 'sports', color: 0x112233, pos: new THREE.Vector3(7, 0, 8), yaw: 2, speed: 20, lean: 0, steerSm: 0.3, control: {} };
ws.sent.length = 0; frames(10, 0.0167);
const sv = ws.sent.filter(m => m.t === 's').pop();
ok(sv && sv.veh && sv.veh.ty === 'sports' && sv.veh.c === 0x112233 && sv.veh.sp === 20 && sv.p[0] === 7, 'vehicle state ' + JSON.stringify(sv && sv.veh));
Game.state.player.vehicle = null;

console.log('ghost vehicle');
ws._msg({ t: 'st', n: [st(2, 12, 10, { veh: { ty: 'sedan', c: 0xff0000, y: 1, sp: 12, ln: 0, st: 0.2 } })] });
frames(10);
ok(b._ghost && b._ghost.mesh.parent === scene && b._ghost.mesh.visible && !b._av.mesh.visible, 'ghost visible, human hidden');
ok(Math.abs(b.pos.x - 12) < 1 && b._ghost.mesh.position.x === b.pos.x, 'ghost follows pos');

console.log('ram detection (victim side)');
Game.state.player.pos.set(b.pos.x + 0.5, 0, b.pos.z);
ws.sent.length = 0; frames(3);
const ram = ws.sent.find(m => m.t === 'hit' && m.wp === 'vehicle');
ok(ram && ram.to === 5 && ram.by === 2 && ram.dmg > 0 && ram.dmg <= 100, 'ram self-hit ' + JSON.stringify(ram));
ws.sent.length = 0; frames(3);
ok(!ws.sent.find(m => m.t === 'hit'), 'ram cooldown');
Game.state.player.pos.set(3, 0, 4);

console.log('gun hit detection');
ws._msg({ t: 'st', n: [st(2, 20, 0, { veh: null })] });
ws._msg({ t: 'st', n: [st(2, 20, 0, { veh: null })] });
frames(30);
Game.state.player.pos.set(0, 0, 0); Game.camera.position.set(0, 1.6, -3);
ws.sent.length = 0;
Game.emit('shoot', { pos: new THREE.Vector3(0, 1.4, 0), dir: new THREE.Vector3(20, 0.9 - 0.0, 0).normalize().setY(0).normalize().add(new THREE.Vector3(0, 0, 0)), weapon: 'pistol' });
// aim from camera at target's chest: compute dir to (20,0.9,0) from camera ray origin
ws.sent.length = 0;
{
  const cam = Game.camera.position, tgt = new THREE.Vector3(20, 0.9, 0), d = tgt.clone().sub(cam).normalize();
  Game.emit('shoot', { pos: new THREE.Vector3(0, 1.4, 0), dir: d, weapon: 'pistol' });
  const sh = ws.sent.filter(m => m.t === 'shoot'), hit = ws.sent.filter(m => m.t === 'hit');
  ok(sh.length === 1 && sh[0].wp === 'pistol', 'shoot sent');
  ok(hit.length === 1 && hit[0].to === 2 && hit[0].dmg === 25 && hit[0].wp === 'pistol', 'hit claim sent ' + JSON.stringify(hit));
  ws.sent.length = 0;
  const miss = new THREE.Vector3(20, 0.9, 8).sub(cam).normalize();
  Game.emit('shoot', { pos: new THREE.Vector3(0, 1.4, 0), dir: miss, weapon: 'pistol' });
  ok(!ws.sent.find(m => m.t === 'hit'), 'miss sends no hit');
  ws.sent.length = 0;
  Game.world.colliders.push({ minX: 5, maxX: 7, minZ: -5, maxZ: 5, h: 20 });
  Game.emit('shoot', { pos: new THREE.Vector3(0, 1.4, 0), dir: d, weapon: 'pistol' });
  ok(!ws.sent.find(m => m.t === 'hit'), 'wall blocks hit');
  Game.world.colliders.length = 0;
  ws.sent.length = 0;
  Game.emit('shoot', { pos: new THREE.Vector3(), dir: d, weapon: 'pistol', fromAI: true });
  Game.emit('shoot', { pos: new THREE.Vector3(), dir: d, weapon: 'pistol', fromNet: true, fromAI: true });
  ok(ws.sent.length === 0, 'fromAI/fromNet shots ignored');
  Game.emit('shoot', { pos: new THREE.Vector3(0, 1.4, 0), dir: d, weapon: 'shotgun' });
  const sg = ws.sent.find(m => m.t === 'hit');
  ok(!sg || sg.dmg <= 45, 'shotgun capped: ' + (sg ? sg.dmg : 'no pellet hit'));
}

console.log('incoming hit / shoot / chat / kill / score');
ws._msg({ t: 'hit', from: 2, dmg: 25, wp: 'pistol' });
ok(dmgCalls.length === 1 && dmgCalls[0][0] === 25 && dmgCalls[0][1] === 'net', 'damagePlayer called');
events.length = 0;
ws._msg({ t: 'shoot', id: 2, p: [1, 1, 1], d: [0, 0, 1], wp: 'smg' });
const se = ev('shoot')[0];
ok(se && se.fromAI && se.fromNet && se.weapon === 'smg' && se.pos instanceof THREE.Vector3 && se.dir instanceof THREE.Vector3, 'remote shoot re-emitted');
ws._msg({ t: 'chat', id: 2, name: 'Bob', text: '<b>hi</b>' });
ws._msg({ t: 'chat', id: 0, name: '', text: 'sys' });
ok(ev('netChat').length === 2 && ev('netChat')[0].text === '<b>hi</b>' && ev('netChat')[1].id === 0, 'netChat');
ws._msg({ t: 'kill', killer: 2, victim: 5, kn: 'Bob', vn: 'Tester', wp: 'pistol' });
ok(ev('netKill').length === 1 && ev('netKill')[0].killer === 2, 'netKill');
ws._msg({ t: 'score', list: [{ id: 5, name: 'Tester', k: 0, d: 1, ping: 20 }, { id: 2, name: 'Bob', k: 2, d: 0, ping: 30 }] });
const sc = net.getScores();
ok(sc.length === 2 && sc[0].id === 2 && sc[1].me === true && ev('netScore').length === 1, 'scores sorted');
ok(net.players[2].k === 2, 'player k updated');
// died
ws.sent.length = 0;
Game.emit('playerDied', {});
const dd = ws.sent.find(m => m.t === 'died');
ok(dd && dd.by === 2, 'died sent with last attacker: ' + JSON.stringify(dd));
net.sendChat('  hello  ');
ok(ws.sent.some(m => m.t === 'chat' && m.text === 'hello'), 'sendChat');
// env easing
ws._msg({ t: 'env', tod: 0.05, rain: 0 });
Game.state.timeOfDay = 0.95;
frames(120, 0.016);
ok(Game.state.timeOfDay > 0.99 || Game.state.timeOfDay < 0.12, 'tod eases through wrap: ' + Game.state.timeOfDay.toFixed(3));
frames(200, 0.016);
ok(Game.state.weather.rain < 0.2, 'rain eases: ' + Game.state.weather.rain.toFixed(3));

console.log('join/leave, dead pose, stale');
ws._msg({ t: 'join', player: { id: 3, name: 'Cy', ch: 'luna', outfit: 0, k: 0, d: 0 } });
ok(net.players[3] && ev('netJoin').length === 1 && S.count === 3, 'join');
ws._msg({ t: 'st', n: [st(3, 5, 5, { an: 5, hp: 0 }), st(5, 1, 1)] });
frames(10);
ok(net.players[3]._av && net.players[3]._av.mesh.visible && !net.players[5], 'dead avatar shown, self snapshot ignored');
frames(250, 0.016);
ok(!net.players[3]._av.mesh.visible, 'dead avatar hidden after 3s');
ws._msg({ t: 'leave', id: 2 });
ok(!net.players[2] && ev('netLeave').length === 1 && !scene.children.includes(b._av) && b._ghost === null, 'leave removes avatar + ghost');
ws._msg('garbage'); ws.onmessage({ data: '{bad' }); ws._msg({ t: 'st', n: [null, {}, { id: 9 }] }); ws._msg({ t: 'st' });
frames(5);
ok(true, 'malformed input survives');
ok(!hasNaN(Object.keys(net.players).map(k => [net.players[k].pos, net.players[k].yaw, net.players[k].dist])), 'no NaN');

console.log('perf with 8 players');
for (let i = 10; i < 17; i++) ws._msg({ t: 'join', player: { id: i, name: 'P' + i, ch: i % 2 ? 'luna' : 'jace', outfit: i, k: 0, d: 0 } });
for (let k = 0; k < 20; k++) { const n = []; for (let i = 10; i < 17; i++) n.push(st(i, i + k * 0.3, i * 0.5 + k * 0.2)); ws._msg({ t: 'st', n }); frames(1, 0.0167); }
const realNow = process.hrtime.bigint();
for (let i = 0; i < 500; i++) Game.modules.net.update(0.016, Game);
const per = Number(process.hrtime.bigint() - realNow) / 1e6 / 500;
ok(per < 1, 'update ' + per.toFixed(3) + ' ms/frame with 8 players');

console.log('disconnect');
net.disconnect();
ok(S.status === 'offline' && !net.connected && Object.keys(net.players).length === 0 && S.count === 0, 'offline restored');
ok(!scene.children.some(o => o.type === 'Group' || o.isSkinnedMesh), 'scene clean of avatars');
frames(3);

console.log('errors');
net.connect('bad host', 'x');
FakeWS.last.close();
ok(S.status === 'error' && /Cannot reach|無法/.test(S.error), 'close while connecting -> error: ' + S.error);
net.connect('h:1', 'x');
FakeWS.last._open(); FakeWS.last._msg({ t: 'err', msg: 'server full' }); FakeWS.last.close();
ok(S.status === 'error' && /已滿/.test(S.error), 'server err surfaced (Chinese): ' + S.error);
const nBefore = FakeWS.all.length;
net.connect('h:2', 'x'); net.disconnect(); frames(3);
ok(S.status === 'offline' && FakeWS.all.length === nBefore + 1, 'disconnect during connecting, no retry storm');
sandbox.WebSocket = function () { throw new Error('bad'); };
net.connect('x', 'y');
ok(S.status === 'error', 'constructor throw handled');

(async () => {
  const R = Game.room, tick = () => new Promise((r) => setTimeout(r, 5));
  console.log('rooms: host (relay + loopback, stubbed broker)');
  ok(R && R.RoomRelay && R.normalizeCode('k7qx2') === 'K7QX2' && R.normalizeCode('K7QX0') === null, 'room.js loaded into Game.room');
  let relay = null, handleClosed = false, started = false;
  R.host = (rl) => { relay = rl; return Promise.resolve({ code: 'ABCDE', start() { started = true; }, close() { handleClosed = true; rl.shutdown('room closed'); } }); };
  events.length = 0;
  Game.state.timeOfDay = 0.6;
  const hp = net.hostRoom('Hosty');
  ok(S.status === 'connecting', 'hostRoom -> connecting');
  const hr = await hp;
  ok(hr.code === 'ABCDE' && started, 'hostRoom resolves {code}');
  ok(S.status === 'online' && S.room && S.room.code === 'ABCDE' && S.room.role === 'host' && S.room.count === 1 && net.id === 1, 'host online, id 1, S.room set');
  ok(net.isHost() && net.roomCode() === 'ABCDE', 'isHost()/roomCode()');
  ok(ev('netRoom').length === 1 && ev('netRoom')[0].code === 'ABCDE' && ev('netRoom')[0].role === 'host', 'netRoom event');
  ok(Math.abs(Game.state.timeOfDay - 0.6) < 1e-9, 'host does not ease toward own env echo');
  const gmsgs = []; let gclosed = false;
  const g = relay.addClient((str) => gmsgs.push(JSON.parse(str)), () => { gclosed = true; });
  g.receive(JSON.stringify({ t: 'join', name: 'Guesty', ch: 'luna', outfit: 1, v: 1 }));
  await tick();
  ok(S.count === 2 && S.room.count === 2 && ev('netJoin').length === 1 && net.players[g.id], 'host sees guest join (count 2)');
  const wel = gmsgs.find((m) => m.t === 'welcome');
  ok(wel && wel.id === 2 && wel.players.length === 2 && wel.env && Math.abs(wel.env.tod - 0.6) < 1e-6, 'guest welcome uses host env');
  events.length = 0;
  g.receive(JSON.stringify({ t: 'chat', text: 'hi host' }));
  await tick();
  ok(ev('netChat').some((e) => e.name === 'Guesty' && e.text === 'hi host'), 'host receives guest chat');
  net.sendChat('hi guest'); await tick();
  ok(gmsgs.some((m) => m.t === 'chat' && m.text === 'hi guest' && m.name === 'Hosty'), 'guest receives host chat');
  g.receive(JSON.stringify({ t: 's', p: [5, 0, 6], yaw: 1, an: 1, wp: 'pistol', hp: 100, veh: null, sw: false }));
  relay.step(relay.now() + 100); await tick();
  frames(2);
  ok(net.players[2] && net.players[2]._has && Math.abs(net.players[2]._X[0] - 5) < 1e-6, 'host gets guest snapshot via relay');
  net.leaveRoom(); await tick();
  ok(S.status === 'offline' && S.room === null && !net.isHost() && net.roomCode() === '' && handleClosed, 'leaveRoom closes the room');
  ok(gmsgs.some((m) => m.t === 'err' && m.msg === 'room closed') && gclosed, 'guests are told the room closed');

  console.log('rooms: guest (stubbed transport)');
  let fake = null, sentToHost = [];
  R.join = (code) => { fake = R.makeTransport({ send: (str) => sentToHost.push(JSON.parse(str)), close: () => { } }); fake._opened(); const p = Promise.resolve(fake); p.cancel = () => { }; return p; };
  events.length = 0;
  const jp = net.joinRoom(' abcde ', 'Gus');
  await tick();
  ok(sentToHost[0] && sentToHost[0].t === 'join' && sentToHost[0].name === 'Gus', 'guest sends join over room transport');
  fake._deliver(JSON.stringify({ t: 'welcome', id: 4, tick: 15, max: 8, players: [{ id: 1, name: 'Hosty', ch: 'luna', outfit: 0, k: 0, d: 0 }, { id: 4, name: 'Gus', ch: 'luna', outfit: 0, k: 0, d: 0 }], env: { tod: 0.3, rain: 0 } }));
  const jr = await jp;
  ok(jr.code === 'ABCDE' && jr.role === 'guest' && S.room.role === 'guest' && S.room.count === 2 && !net.isHost() && net.roomCode() === 'ABCDE' && S.status === 'online', 'joinRoom resolves; S.room guest');
  ok(Math.abs(Game.state.timeOfDay - 0.3) < 1e-6, 'guest snaps to host env');
  fake._deliver(JSON.stringify({ t: 'err', msg: 'room closed' }));
  fake._closed(1006);
  ok(S.status === 'error' && S.error === '房主已關閉房間' && S.room === null, 'host closed -> ' + S.error);
  // unexpected drop
  const jp2 = net.joinRoom('ABCDE', 'Gus'); await tick();
  fake._deliver(JSON.stringify({ t: 'welcome', id: 5, tick: 15, max: 8, players: [], env: { tod: 0.3, rain: 0 } })); await jp2;
  fake._closed(1006);
  ok(S.status === 'error' && S.error === '與房主的連線中斷', 'link drop -> ' + S.error);
  // errors
  R.join = () => { const p = Promise.reject(Object.assign(new Error('找不到這個房間，請確認房號'), { zh: '找不到這個房間，請確認房號' })); p.cancel = () => { }; return p; };
  let rej = ''; await net.joinRoom('ZZZZZ', 'x').catch((e) => { rej = e.message; });
  ok(rej === '找不到這個房間，請確認房號' && S.status === 'error' && S.error === rej, 'unknown room -> ' + rej);
  rej = ''; await net.joinRoom('abc', 'x').catch((e) => { rej = e.message; });
  ok(rej === '房號格式不正確' && S.status === 'error', 'bad code -> ' + rej);
  R.join = () => { fake = R.makeTransport({ send: (str) => sentToHost.push(JSON.parse(str)), close: () => { } }); fake._opened(); const p = Promise.resolve(fake); p.cancel = () => { }; return p; };
  const jp3 = net.joinRoom('ABCDE', 'x'); await tick();
  fake._deliver(JSON.stringify({ t: 'err', msg: 'server full' })); fake._closed(1000);
  rej = ''; await jp3.catch((e) => { rej = e.message; });
  ok(rej === '房間已滿（最多 8 人）', 'full -> ' + rej);
  const keep = R.supported; R.supported = () => false;
  rej = ''; await net.joinRoom('ABCDE', 'x').catch((e) => { rej = e.message; });
  ok(rej === '這個瀏覽器不支援多人連線', 'no WebRTC -> ' + rej);
  rej = ''; await net.hostRoom('x').catch((e) => { rej = e.message; });
  ok(rej === '這個瀏覽器不支援多人連線', 'host no WebRTC -> ' + rej);
  R.supported = keep;
  R.host = () => Promise.reject(Object.assign(new Error('無法連上配對服務，請檢查網路'), { zh: '無法連上配對服務，請檢查網路' }));
  rej = ''; await net.hostRoom('x').catch((e) => { rej = e.message; });
  ok(rej === '無法連上配對服務，請檢查網路' && S.status === 'error', 'host broker down -> ' + rej);
  // cancel while joining
  let cancelled = false;
  R.join = () => { const p = new Promise(() => { }); p.cancel = () => { cancelled = true; }; return p; };
  const jp4 = net.joinRoom('ABCDE', 'x'); let r4 = ''; jp4.catch((e) => { r4 = e.message; });
  net.disconnect(); await tick();
  ok(cancelled && S.status === 'offline' && r4 === '已取消', 'disconnect cancels pending join');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
