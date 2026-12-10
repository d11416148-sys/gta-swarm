'use strict';
// Run: node tests/room_relay_test.js  -- RoomRelay (js/room.js) with fake transports and a fake clock. No browser, no network.
const { RoomRelay, normalizeCode, genCode } = require('../js/room.js');
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } }
const tick = () => new Promise((r) => setTimeout(r, 1));

let clock = 1000;
let env = { tod: 0.4, rain: 0.25 };
function mkRelay(max) { return new RoomRelay({ max: max || 8, now: () => clock, getEnv: () => env }); }
function mkClient(relay, name, opts) {
  const c = { msgs: [], closed: false };
  c.h = relay.addClient((s) => c.msgs.push(JSON.parse(s)), () => { c.closed = true; }, opts);
  c.send = (o) => c.h.receive(typeof o === 'string' ? o : JSON.stringify(o));
  c.of = (t) => c.msgs.filter((m) => m.t === t);
  c.clear = () => { c.msgs.length = 0; };
  if (name) c.send({ t: 'join', name, ch: 'jace', outfit: 3, v: 1 });
  return c;
}
const state = (x, z, extra) => Object.assign({ t: 's', p: [x, 0, z], yaw: 1, an: 1, wp: 'pistol', hp: 100, veh: null, sw: false }, extra || {});

console.log('codes');
ok(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(genCode()), 'genCode alphabet/length');
ok(normalizeCode(' k7qx2\n') === 'K7QX2' && normalizeCode('K7QX') === null && normalizeCode('K7QXO') === null && normalizeCode(null) === null, 'normalizeCode');

console.log('join / welcome');
let r = mkRelay();
const a = mkClient(r, 'Alice');
const w = a.of('welcome')[0];
ok(w && w.id === 1 && w.max === 8 && w.tick === 15 && w.players.length === 1 && w.players[0].name === 'Alice', 'first player gets id 1 + welcome');
ok(w.env.tod === 0.4 && w.env.rain === 0.25, 'welcome env comes from host getEnv()');
const b = mkClient(r, 'Alice');
ok(b.of('welcome')[0].id === 2 && b.of('welcome')[0].players.find((p) => p.id === 2).name === 'Alice2', 'duplicate name made unique');
ok(a.of('join').length === 1 && a.of('join')[0].player.id === 2, 'others get join');
ok(a.of('chat').some((m) => m.id === 0 && /Alice2/.test(m.text)), 'system join line');
const bad = mkClient(r); bad.send({ t: 'join', name: '<>/ ' });
ok(bad.of('err')[0] && bad.of('err')[0].msg === 'bad name' && bad.closed, 'bad name rejected + closed');
const pre = mkClient(r); pre.send({ t: 'chat', text: 'x' }); pre.send('garbage'); pre.send('{"t":1}');
ok(pre.msgs.length === 0 && !pre.closed, 'pre-join messages ignored');

console.log('state relay (15 Hz batched, changed only, never echo)');
a.clear(); b.clear();
a.send(state(10, 10)); b.send(state(20, 20));
clock += 70; r.step(clock);
ok(a.of('st').length === 1 && a.of('st')[0].n.length === 1 && a.of('st')[0].n[0].id === 2 && a.of('st')[0].n[0].p[0] === 20, 'A sees only B');
ok(b.of('st')[0].n.length === 1 && b.of('st')[0].n[0].id === 1, 'B sees only A');
a.clear(); b.clear();
clock += 70; r.step(clock);
ok(!a.of('st').length && !b.of('st').length, 'nothing resent when unchanged');
a.send(state(11, 10, { veh: { ty: 'sports', c: 0xff0000, y: 1, sp: 20, ln: 0, st: 0.5 } }));
clock += 70; r.step(clock);
const s1 = b.of('st')[0].n[0];
ok(s1.veh && s1.veh.ty === 'sports' && s1.veh.sp === 20 && s1.p[0] === 11, 'vehicle state relayed');
a.send(state(NaN, 0)); a.send({ t: 's', p: 'x' }); a.send({ t: 's', p: [1e9, 0, -1e9] });
clock += 70; r.step(clock);
ok(b.of('st').pop().n[0].p[0] === 20000, 'positions clamped, junk ignored');
// state rate limit: 30/s
r = mkRelay(); const c1 = mkClient(r, 'C1'), c2 = mkClient(r, 'C2');
for (let i = 0; i < 100; i++) c1.send(state(i, 0));
clock += 70; r.step(clock);
ok(c2.of('st')[0].n[0].p[0] === 29, 'state rate limited to 30/s (last accepted x=29)');

console.log('chat');
r = mkRelay(); const x = mkClient(r, 'X'), y = mkClient(r, 'Y'); x.clear(); y.clear();
x.send({ t: 'chat', text: '  hello <b>world</b>  ' });
ok(y.of('chat')[0].text === 'hello bworld/b' && y.of('chat')[0].name === 'X' && y.of('chat')[0].id === 1 && x.of('chat').length === 1, 'chat sanitized, broadcast incl. sender');
x.send({ t: 'chat', text: 'again' });
ok(y.of('chat').length === 1, 'chat rate limited (1 / 0.7 s)');
clock += 800; x.send({ t: 'chat', text: 'later' });
ok(y.of('chat').length === 2, 'chat allowed after the window');
clock += 800; x.send({ t: 'chat', text: 'z'.repeat(500) });
ok(y.of('chat').pop().text.length === 120, 'chat truncated to 120');
clock += 800; x.send({ t: 'chat', text: '   ' }); ok(y.of('chat').length === 3, 'empty chat dropped');

console.log('shoot relay');
x.clear(); y.clear();
x.send({ t: 'shoot', p: [1, 2, 3], d: [0, 0, 1], wp: 'smg' });
ok(y.of('shoot')[0] && y.of('shoot')[0].id === 1 && y.of('shoot')[0].wp === 'smg' && !x.of('shoot').length, 'shoot relayed to others only');
x.send({ t: 'shoot', p: [1, 2], d: [0, 0, 1] }); x.send({ t: 'shoot', p: [1, 2, 3], d: [0, 0, 99] });
ok(y.of('shoot').length === 2 && y.of('shoot')[1].d[2] === 10, 'malformed shoot dropped, dir clamped');

console.log('hit / died / kill / score');
r = mkRelay(); const p1 = mkClient(r, 'P1'), p2 = mkClient(r, 'P2'), p3 = mkClient(r, 'P3');
p1.send(state(0, 0)); p2.send(state(5, 0)); p3.send(state(2000, 0));
[p1, p2, p3].forEach((c) => c.clear());
p1.send({ t: 'hit', to: 2, dmg: 25, wp: 'pistol' });
ok(p2.of('hit').length === 1 && p2.of('hit')[0].from === 1 && p2.of('hit')[0].dmg === 25 && !p1.of('hit').length && !p3.of('hit').length, 'hit goes only to victim');
p1.send({ t: 'hit', to: 2, dmg: 500, wp: 'pistol' }); p1.send({ t: 'hit', to: 9, dmg: 5 }); p1.send({ t: 'hit', to: 1, dmg: 5 }); p1.send({ t: 'hit', to: 2, dmg: -5 });
ok(p2.of('hit').length === 1, 'implausible hits rejected (dmg>100, unknown, self, negative)');
p1.send({ t: 'hit', to: 3, dmg: 10, wp: 'pistol' });
ok(!p3.of('hit').length, 'hit rejected when shooter/victim > 600 m apart');
// vehicle ram: self-report with by
p2.send({ t: 'hit', to: 2, dmg: 30, wp: 'vehicle', by: 1 });
ok(p2.of('hit').length === 2 && p2.of('hit')[1].from === 1 && p2.of('hit')[1].wp === 'vehicle', 'vehicle self-hit uses by as attacker');
p1.send({ t: 'hit', to: 2, dmg: 30, wp: 'vehicle', by: 3 });
ok(p2.of('hit').length === 2, 'vehicle hit reported by a non-victim rejected');
// hit rate limit
clock += 2000; let before = p2.of('hit').length;
for (let i = 0; i < 30; i++) p1.send({ t: 'hit', to: 2, dmg: 1, wp: 'pistol' });
ok(p2.of('hit').length - before === 12, 'hit rate limited to 12/s');
p1.clear(); p2.clear(); p3.clear();
p2.send({ t: 'died', by: 1, wp: 'pistol' });
const k = p3.of('kill')[0];
ok(k && k.killer === 1 && k.victim === 2 && k.kn === 'P1' && k.vn === 'P2' && k.wp === 'pistol' && p1.of('kill').length === 1 && p2.of('kill').length === 1, 'died -> kill broadcast');
p2.send({ t: 'died', by: 1, wp: 'pistol' });
ok(p3.of('kill').length === 1, 'duplicate died within 1.5 s ignored');
p1.send({ t: 'hit', to: 2, dmg: 10, wp: 'pistol' });
ok(!p2.of('hit').length, 'dead players cannot be hit');
clock += 600; r.step(clock);
const sc = p3.of('score').pop();
ok(sc && sc.list.find((e) => e.id === 1).k === 1 && sc.list.find((e) => e.id === 2).d === 1, 'score list sent after a kill');
p3.send({ t: 'died', by: null, wp: '' });
ok(p1.of('kill').pop().killer === 0, 'suicide/no killer -> killer 0');
// periodic score + env
p1.clear(); clock += 2100; r.step(clock);
ok(p1.of('score').length === 1, 'score every 2 s');
p1.clear(); clock += 3100; r.step(clock);
env = { tod: 0.9, rain: 1 };
clock += 3100; r.step(clock);
const e1 = p1.of('env').pop();
ok(e1 && e1.tod === 0.9 && e1.rain === 1, 'env every 3 s from getEnv()');
// ping
p1.clear(); p1.send({ t: 'ping', ts: 12345, ms: 40 });
ok(p1.of('pong')[0] && p1.of('pong')[0].ts === 12345, 'ping -> pong');
clock += 2100; r.step(clock);
ok(p1.of('score').pop().list.find((e) => e.id === 1).ping === 40, 'ping reported in score');

console.log('full room');
r = mkRelay(8);
const crowd = []; for (let i = 0; i < 8; i++) crowd.push(mkClient(r, 'N' + i));
ok(r.size === 8 && crowd.every((c) => c.of('welcome').length === 1), '8 players fit');
const ninth = mkClient(r, 'N9');
ok(ninth.of('err')[0] && ninth.of('err')[0].msg === 'server full' && ninth.closed && r.size === 8 && !ninth.of('welcome').length, 'ninth player refused with err + close');
crowd[3].h.close();
ok(r.size === 7, 'slot frees on leave');
const tenth = mkClient(r, 'N10'); ok(tenth.of('welcome').length === 1, 'new player fits after a leave');

console.log('leave');
r = mkRelay(); const l1 = mkClient(r, 'L1'), l2 = mkClient(r, 'L2'); l1.clear();
l2.h.close();
ok(l1.of('leave')[0] && l1.of('leave')[0].id === 2 && l1.of('chat').some((m) => m.id === 0 && /L2/.test(m.text)), 'leave + system line broadcast');
l2.send({ t: 'chat', text: 'ghost' });
ok(!l1.of('chat').some((m) => m.text === 'ghost') && r.size === 1, 'dropped client cannot talk');
l2.h.close(); ok(l1.of('leave').length === 1, 'double close is harmless');

console.log('idle drop + join grace');
r = mkRelay(); const hostLocal = mkClient(r, 'Host', { local: true }), idle = mkClient(r, 'Idle'), alive = mkClient(r, 'Alive');
const ghost = mkClient(r); // never joins
clock += 4000; r.step(clock);
alive.send({ t: 'ping', ts: 1 });
clock += 2000; r.step(clock);
ok(ghost.closed, 'unjoined connection closed after 5 s');
alive.send({ t: 'ping', ts: 2 });
clock += 5000; alive.send({ t: 'ping', ts: 3 }); r.step(clock);
clock += 5000; alive.send({ t: 'ping', ts: 4 }); r.step(clock);
clock += 5000; alive.send({ t: 'ping', ts: 5 }); r.step(clock);
ok(idle.closed && !alive.closed && !hostLocal.closed, 'silent client dropped after 20 s; local host and pinging client stay');
ok(r.size === 2 && hostLocal.of('leave').some((m) => m.id === 2), 'idle drop broadcasts leave');

console.log('throttled timer catch-up');
r = mkRelay(); const t1 = mkClient(r, 'T1'), t2 = mkClient(r, 'T2'); t1.clear(); t2.clear();
t1.send(state(1, 1)); clock += 100; t1.send(state(2, 2)); clock += 100; t1.send(state(3, 3));
clock += 1000; r.step(clock);     // a hidden tab wakes up once per second
ok(t2.of('st').length === 1 && t2.of('st')[0].n[0].p[0] === 3, 'one catch-up snapshot with the latest state');
t2.clear(); clock += 3500; r.step(clock);
ok(t2.of('env').length === 1 && t2.of('score').length >= 1, 'env/score fire once after a long gap');

console.log('host loopback + shutdown');
r = mkRelay(); const lb = r.loopback(); const lbMsgs = [];
lb.onmessage = (e) => lbMsgs.push(JSON.parse(e.data));
lb.send(JSON.stringify({ t: 'join', name: 'HostGuy', ch: 'luna', outfit: 0, v: 1 }));
const gst = mkClient(r, 'Guest');
(async () => {
  await tick();
  ok(lbMsgs[0] && lbMsgs[0].t === 'welcome' && lbMsgs[0].id === 1, 'loopback host gets welcome, id 1');
  ok(lbMsgs.some((m) => m.t === 'join' && m.player.name === 'Guest'), 'loopback host sees guests join');
  gst.send({ t: 'chat', text: 'yo' }); await tick();
  ok(lbMsgs.some((m) => m.t === 'chat' && m.text === 'yo'), 'loopback host receives chat');
  let lbClosed = false; lb.onclose = () => { lbClosed = true; };
  gst.clear();
  r.shutdown('room closed'); await tick();
  ok(gst.of('err')[0] && gst.of('err')[0].msg === 'room closed' && gst.closed, 'shutdown tells guests + closes them');
  ok(lbClosed && lb.readyState === 3 && r.size === 0, 'shutdown closes the host loopback');
  ok(!gst.of('leave').length, 'no leave spam during shutdown');
  const late = mkClient(r, 'Late'); ok(!late.of('welcome').length, 'closed relay accepts nobody');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
