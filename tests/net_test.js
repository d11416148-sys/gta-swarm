'use strict';
// Run: node tests/net_test.js   (Node 22+, uses global WebSocket)
const { spawn } = require('child_process');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const path = require('path');

let pass = 0, fail = 0;
function ok(c, msg) { if (c) { pass++; console.log('  ok   ' + msg); } else { fail++; console.log('  FAIL ' + msg); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(env) {
  return new Promise((resolve, reject) => {
    const cp = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: '0', QUIET: '1' }, env || {}) });
    let out = '';
    const t = setTimeout(() => reject(new Error('server start timeout')), 5000);
    cp.stdout.on('data', (d) => { out += d; const m = /SERVER_READY port=(\d+)/.exec(out); if (m) { clearTimeout(t); resolve({ cp, port: +m[1], out: () => out }); } });
    cp.stderr.on('data', (d) => { process.stderr.write('[srv] ' + d); });
    cp.on('exit', (c) => { if (c) reject(new Error('server exited ' + c)); });
  });
}
function get(port, p) {
  return new Promise((resolve) => {
    // raw request so '..' is not normalized by a client
    const s = net.connect(port, '127.0.0.1', () => s.write('GET ' + p + ' HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
    let b = ''; s.on('data', (d) => b += d); s.on('close', () => { const m = /^HTTP\/1.1 (\d+)/.exec(b); resolve({ status: m ? +m[1] : 0, body: b.split('\r\n\r\n').slice(1).join('\r\n\r\n'), head: b.split('\r\n\r\n')[0] }); });
    s.on('error', () => resolve({ status: 0, body: '', head: '' }));
  });
}
class Client {
  constructor(port, name) {
    this.msgs = []; this.waiters = []; this.closed = false; this.name = name;
    this.ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
    this.opened = new Promise((r) => { this.ws.onopen = r; });
    this.ws.onmessage = (e) => { const m = JSON.parse(e.data); this.msgs.push(m); this.waiters = this.waiters.filter((w) => !w(m)); };
    this.ws.onclose = (e) => { this.closed = true; this.closeCode = e.code; this.waiters.forEach((w) => w(null)); };
  }
  send(o) { this.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); }
  wait(pred, ms) {
    ms = ms || 2000;
    const f = this.msgs.find(pred); if (f) return Promise.resolve(f);
    return new Promise((res) => {
      const to = setTimeout(() => res(null), ms);
      this.waiters.push((m) => { if (m && pred(m)) { clearTimeout(to); res(m); return true; } return false; });
    });
  }
  count(pred) { return this.msgs.filter(pred).length; }
  async join(name, ch) { await this.opened; this.send({ t: 'join', name, ch: ch || 'luna', outfit: 2, v: 1 }); return this.wait((m) => m.t === 'welcome' || m.t === 'err'); }
}

// ---- raw websocket helpers
function rawFrame(op, payload, fin, mask) {
  const len = payload.length; let head;
  if (len < 126) head = Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = (fin ? 0x80 : 0) | op; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = (fin ? 0x80 : 0) | op; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
  const mk = crypto.randomBytes(4); const p = Buffer.from(payload);
  for (let i = 0; i < p.length; i++) p[i] ^= mk[i & 3];
  return Buffer.concat([head, mk, p]);
}
function rawConnect(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1'); const key = crypto.randomBytes(16).toString('base64');
    let buf = Buffer.alloc(0), hs = false; const r = { s, frames: [], hdr: '', key, closed: false };
    s.on('connect', () => { s.setNoDelay(true); s.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\nOrigin: null\r\n\r\n'); });
    s.on('close', () => { r.closed = true; });
    s.on('error', () => { });
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!hs) { const i = buf.indexOf('\r\n\r\n'); if (i < 0) return; r.hdr = buf.subarray(0, i).toString(); buf = buf.subarray(i + 4); hs = true; resolve(r); }
      while (buf.length >= 2) { // unmasked server frames
        let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) break;
        r.frames.push({ op: buf[0] & 15, data: buf.subarray(off, off + len).toString() }); buf = buf.subarray(off + len);
      }
    });
  });
}

(async () => {
  const srv = await startServer({ MAX_PLAYERS: '3' });
  const port = srv.port;
  console.log('server on port ' + port);
  try {
    console.log('# static / health');
    let r = await get(port, '/');
    ok(r.status === 200 && /text\/html/.test(r.head) && /<html|<!doctype/i.test(r.body), '/ serves index.html');
    r = await get(port, '/style.css'); ok(r.status === 200 && /text\/css/.test(r.head), 'style.css css mime');
    r = await get(port, '/js/net.js'); ok(r.status === 200 && /javascript/.test(r.head), 'js/net.js js mime');
    r = await get(port, '/lib/three.min.js'); ok(r.status === 200, 'lib/three.min.js');
    r = await get(port, '/single'); ok(r.status === 200 && /text\/html/.test(r.head), '/single');
    r = await get(port, '/../server.js'); ok(r.status === 404 || r.status === 403, '/../server.js blocked (' + r.status + ')');
    r = await get(port, '/js/../server.js'); ok(r.status === 404 || r.status === 403, '/js/../server.js blocked (' + r.status + ')');
    r = await get(port, '/js/%2e%2e/server.js'); ok(r.status === 404 || r.status === 403, 'encoded traversal blocked');
    r = await get(port, '/server.js'); ok(r.status === 404, '/server.js 404');
    r = await get(port, '/tests/net_test.js'); ok(r.status === 404, '/tests 404');
    r = await get(port, '/ARCHITECTURE.md'); ok(r.status === 404, '*.md 404');
    r = await get(port, '/js/..%5Cserver.js'); ok(r.status === 404 || r.status === 403, 'backslash traversal blocked');
    r = await get(port, '/health'); let hj = {}; try { hj = JSON.parse(r.body); } catch (e) { }
    ok(r.status === 200 && hj.ok === true && hj.players === 0, '/health json ' + r.body.trim());

    console.log('# join / welcome');
    const A = new Client(port), B = new Client(port), C = new Client(port), D = new Client(port);
    const wa = await A.join('Alice'); ok(wa && wa.t === 'welcome' && wa.id >= 1 && wa.max === 3 && wa.tick === 15 && wa.players.length === 1 && wa.env && typeof wa.env.tod === 'number', 'A welcome');
    const wb = await B.join('<b>Bob</b>'); ok(wb && wb.t === 'welcome' && wb.id !== wa.id && wb.players.length === 2, 'B welcome w/ 2 players');
    ok(wb.players.find((p) => p.id === wb.id).name === 'bBob/b' || !/[<>\/]/.test(wb.players.find((p) => p.id === wb.id).name), 'name sanitized: ' + wb.players.find((p) => p.id === wb.id).name);
    const ja = await A.wait((m) => m.t === 'join'); ok(ja && ja.player.id === wb.id, 'A got join broadcast for B');
    const wc = await C.join('Alice'); ok(wc && wc.t === 'welcome' && wc.players.find((p) => p.id === wc.id).name !== 'Alice', 'duplicate name made unique: ' + (wc && wc.players.find((p) => p.id === wc.id).name));
    const wd = await D.join('Dan'); ok(wd && wd.t === 'err' && /full/.test(wd.msg), 'server full -> err');
    await sleep(400); ok(D.closed, 'full client closed');
    const E = new Client(port); const we = await E.join('   '); ok(we && we.t === 'err', 'bad name -> err'); 

    console.log('# state relay');
    A.send({ t: 's', p: [1, 2, 3], yaw: 1.5, an: 2, wp: 'pistol', hp: 80, veh: null, sw: false });
    const sB = await B.wait((m) => m.t === 'st' && m.n.some((x) => x.id === wa.id));
    ok(sB && sB.n.find((x) => x.id === wa.id).p[0] === 1 && sB.n.find((x) => x.id === wa.id).wp === 'pistol', 'B receives A state');
    await sleep(200);
    ok(!A.msgs.some((m) => m.t === 'st' && m.n.some((x) => x.id === wa.id)), 'A not echoed own state');
    B.send({ t: 's', p: [5, 0, 5], yaw: 0, an: 0, wp: 'fists', hp: 100, veh: { ty: 'car', c: 255, y: 0, sp: 3, ln: 0, st: 0.5 }, sw: false });
    const sA = await A.wait((m) => m.t === 'st' && m.n.some((x) => x.id === wb.id)); ok(sA && sA.n.find((x) => x.id === wb.id).veh.ty === 'car', 'A receives B vehicle state');

    console.log('# chat');
    A.send({ t: 'chat', text: 'hello <script>alert(1)</script>' });
    const cB = await B.wait((m) => m.t === 'chat' && m.id === wa.id); ok(cB && !/[<>]/.test(cB.text) && cB.name === 'Alice', 'chat relayed + sanitized: ' + (cB && cB.text));
    await sleep(750); A.send({ t: 'chat', text: 'x'.repeat(300) });
    const cB2 = await B.wait((m) => m.t === 'chat' && m.id === wa.id && m.text[0] === 'x'); ok(cB2 && cB2.text.length === 120, 'chat truncated to 120');
    A.send({ t: 'chat', text: 'spam1' }); A.send({ t: 'chat', text: 'spam2' });
    await sleep(300); ok(B.count((m) => m.t === 'chat' && /^spam/.test(m.text)) <= 1, 'chat rate limited');

    console.log('# shoot');
    A.send({ t: 's', p: [1, 2, 3], yaw: 0, an: 4, wp: 'pistol', hp: 100, veh: null, sw: false });
    B.send({ t: 's', p: [3, 2, 3], yaw: 0, an: 0, wp: 'fists', hp: 100, veh: null, sw: false });
    await sleep(100);
    A.send({ t: 'shoot', p: [1, 2, 3], d: [0, 0, 1], wp: 'pistol' });
    const shB = await B.wait((m) => m.t === 'shoot'); ok(shB && shB.id === wa.id && shB.wp === 'pistol' && shB.d[2] === 1, 'shoot relayed to B');
    await sleep(150); ok(!A.msgs.some((m) => m.t === 'shoot'), 'shoot not echoed');

    console.log('# hit');
    A.send({ t: 'hit', to: wb.id, dmg: 20, wp: 'pistol' });
    const hB = await B.wait((m) => m.t === 'hit'); ok(hB && hB.from === wa.id && hB.dmg === 20, 'hit to victim only');
    await sleep(150); ok(!A.msgs.some((m) => m.t === 'hit') && !C.msgs.some((m) => m.t === 'hit'), 'others did not get hit');
    A.send({ t: 'hit', to: wb.id, dmg: 500, wp: 'pistol' }); A.send({ t: 'hit', to: 9999, dmg: 5, wp: 'pistol' });
    await sleep(200); ok(B.count((m) => m.t === 'hit') === 1, 'dmg>100 / unknown victim rejected');
    for (let i = 0; i < 30; i++) A.send({ t: 'hit', to: wb.id, dmg: 1, wp: 'pistol' });
    await sleep(300); ok(B.count((m) => m.t === 'hit') <= 14, 'hit rate-limited (' + B.count((m) => m.t === 'hit') + ')');
    await sleep(1000);
    B.send({ t: 'hit', to: wb.id, dmg: 30, wp: 'vehicle', by: wa.id });
    await sleep(200); const hv = B.msgs.filter((m) => m.t === 'hit').pop(); ok(hv && hv.from === wa.id && hv.dmg === 30, 'vehicle self-hit credits driver');
    A.send({ t: 'hit', to: wb.id, dmg: 30, wp: 'vehicle', by: wa.id }); await sleep(150);
    ok(B.msgs.filter((m) => m.t === 'hit').pop() === hv, 'vehicle hit from non-victim rejected');

    console.log('# died / kill / score');
    B.send({ t: 'died', by: wa.id, wp: 'pistol' });
    const kA = await A.wait((m) => m.t === 'kill'); ok(kA && kA.killer === wa.id && kA.victim === wb.id && kA.kn === 'Alice' && kA.vn === wb.players.find((p) => p.id === wb.id).name, 'kill broadcast');
    ok(!!(await C.wait((m) => m.t === 'kill')), 'C got kill');
    const scA = await A.wait((m) => m.t === 'score' && m.list.find((x) => x.id === wa.id).k === 1);
    ok(scA && scA.list.find((x) => x.id === wb.id).d === 1, 'score k/d updated');
    ok(!!(await A.wait((m) => m.t === 'env', 3500)), 'env broadcast');

    console.log('# ping');
    C.send({ t: 'ping', ts: 12345 }); ok(!!(await C.wait((m) => m.t === 'pong' && m.ts === 12345)), 'pong');

    console.log('# robustness');
    A.send('this is not json'); A.send('{"t":'); A.send('[1,2]'); A.send('null'); A.send({ t: 's', p: 'bad' }); A.send({ t: 'hit', to: {} , dmg: 'x'});
    await sleep(200);
    r = await get(port, '/health'); ok(r.status === 200, 'server alive after bad JSON'); 
    ok(!A.closed, 'client still connected after bad JSON');
    const big = new Client(port); await big.join('Big').catch(() => { });
    await C.opened;
    C.send('y'.repeat(5000)); await sleep(300); ok(C.closed, 'oversized message closes connection (code ' + C.closeCode + ')');
    const lv = await A.wait((m) => m.t === 'leave' && m.id === wc.id); ok(lv, 'leave broadcast');
    B.ws.close(); await sleep(300); ok(!!A.msgs.find((m) => m.t === 'leave' && m.id === wb.id), 'leave on close');

    console.log('# raw sockets (fragmentation / split chunks)');
    A.ws.close(); big.ws.close(); E.ws.close(); await sleep(300);
    const R = await rawConnect(port);
    const accept = crypto.createHash('sha1').update(R.key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    ok(R.hdr.includes('101') && R.hdr.includes('Sec-WebSocket-Accept: ' + accept), 'handshake accept key');
    const joinStr = JSON.stringify({ t: 'join', name: 'Raw', ch: 'jace', outfit: 1, v: 1 });
    const f1 = rawFrame(1, joinStr.slice(0, 10), false), f2 = rawFrame(0, joinStr.slice(10, 20), false), f3 = rawFrame(0, joinStr.slice(20), true);
    const all = Buffer.concat([rawFrame(9, 'hi', true), f1, rawFrame(9, 'p2', true), f2, f3]);
    for (let i = 0; i < all.length; i++) { R.s.write(all.subarray(i, i + 1)); if (i % 7 === 0) await sleep(1); }
    await sleep(300);
    ok(R.frames.some((f) => f.op === 10 && f.data === 'hi') && R.frames.some((f) => f.op === 10 && f.data === 'p2'), 'ping->pong (also mid-fragment)');
    const wr = R.frames.find((f) => f.op === 1 && /welcome/.test(f.data)); ok(!!wr, 'fragmented + 1-byte-chunk join -> welcome');
    // 16-bit length: chat padded via extra field
    const big16 = JSON.stringify({ t: 'chat', text: 'long frame', pad: 'z'.repeat(300) });
    R.s.write(rawFrame(1, big16, true)); await sleep(200);
    ok(R.frames.some((f) => /long frame/.test(f.data)), '16-bit length frame');
    // 64-bit length encoding of a small payload
    const small = Buffer.from(JSON.stringify({ t: 'ping', ts: 7 })); const mk = Buffer.from([1, 2, 3, 4]); const h = Buffer.alloc(10); h[0] = 0x81; h[1] = 0x80 | 127; h.writeBigUInt64BE(BigInt(small.length), 2);
    const sm = Buffer.from(small); for (let i = 0; i < sm.length; i++) sm[i] ^= mk[i & 3];
    R.s.write(Buffer.concat([h, mk, sm])); await sleep(200);
    ok(R.frames.some((f) => /"pong"/.test(f.data) && /"ts":7/.test(f.data)), '64-bit length frame');
    // unmasked client frame -> close
    R.s.write(Buffer.from([0x81, 0x02, 0x68, 0x69])); await sleep(300); ok(R.frames.some((f) => f.op === 8) || R.closed, 'unmasked frame closes');
    // client close frame
    const R2 = await rawConnect(port); R2.s.write(rawFrame(8, Buffer.from([0x03, 0xe8]), true)); await sleep(300);
    ok(R2.frames.some((f) => f.op === 8) && true, 'close frame answered');
    r = await get(port, '/health'); ok(r.status === 200, 'server alive at end');
  } catch (e) { fail++; console.log('EXCEPTION', e); }
  srv.cp.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
