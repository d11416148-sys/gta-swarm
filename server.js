'use strict';
// GTA-SWARM multiplayer relay server. Zero dependencies (http, crypto, fs, os, path). Node >= 18.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = __dirname;
const PORT = process.env.PORT !== undefined && process.env.PORT !== '' ? parseInt(process.env.PORT, 10) : 8080;
const MAX_PLAYERS = Math.max(1, parseInt(process.env.MAX_PLAYERS, 10) || 8);
const MAX_MSG = 4096;
const IDLE_MS = 20000;
const TICK_HZ = 15;
const QUIET = process.env.QUIET === '1';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

process.on('uncaughtException', (e) => { console.error('[uncaught]', e && e.stack || e); });
process.on('unhandledRejection', (e) => { console.error('[unhandled]', e && e.stack || e); });
const log = (...a) => { if (!QUIET) console.log(new Date().toTimeString().slice(0, 8), ...a); };

// ---------------------------------------------------------------- static files
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8'
};
const TOP_FILES = new Set(['index.html', 'style.css', 'GTA-SWARM-single.html']);
const TOP_DIRS = new Set(['js', 'lib']);

function resolveStatic(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch (e) { return null; }
  if (p.indexOf('\0') >= 0 || p.indexOf('\\') >= 0) return null;
  if (p === '/') p = '/index.html';
  else if (p === '/single') p = '/GTA-SWARM-single.html';
  // reject any dot segment outright (traversal and dotfiles)
  const segs = p.split('/').filter((s) => s !== '');
  if (!segs.length) return null;
  for (const s of segs) if (s === '..' || s === '.' || s[0] === '.') return null;
  const ok = (segs.length === 1 && TOP_FILES.has(segs[0])) || (segs.length >= 2 && TOP_DIRS.has(segs[0]));
  if (!ok) return null;
  const full = path.resolve(ROOT, segs.join(path.sep));
  if (full.indexOf(ROOT + path.sep) !== 0) return null;
  return full;
}

function handleHttp(req, res) {
  try {
    const u = (req.url || '/').split('?')[0].split('#')[0];
    if (u === '/health') {
      const body = JSON.stringify({ ok: true, players: players.size });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
      return res.end(body);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end('Method Not Allowed'); }
    const full = resolveStatic(u);
    if (!full) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    fs.stat(full, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') return res.end();
      const rs = fs.createReadStream(full);
      rs.on('error', () => { try { res.destroy(); } catch (e) { } });
      rs.pipe(res);
    });
  } catch (e) {
    console.error('[http]', e);
    try { res.writeHead(500); res.end('error'); } catch (e2) { }
  }
}

// ---------------------------------------------------------------- websocket
function wsFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x80 | opcode;
  return Buffer.concat([head, payload]);
}

class Conn {
  constructor(socket, onMessage, onClose) {
    this.socket = socket; this.onMessage = onMessage; this.onClose = onClose;
    this.buf = Buffer.alloc(0);
    this.frags = []; this.fragLen = 0; this.fragOp = 0;
    this.closed = false; this.closing = false;
    socket.on('data', (d) => this.onData(d));
    socket.on('error', () => this.finish());
    socket.on('close', () => this.finish());
    socket.on('end', () => { try { socket.end(); } catch (e) { } });
  }
  finish() {
    if (this.closed) return;
    this.closed = true;
    try { this.socket.destroy(); } catch (e) { }
    try { this.onClose(); } catch (e) { console.error('[onClose]', e); }
  }
  onData(d) {
    if (this.closed || this.closing) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    try { this.parse(); } catch (e) { console.error('[ws parse]', e && e.message); this.close(1002); }
    // guard: unparsed buffer cannot grow unbounded
    if (this.buf.length > MAX_MSG + 16 && !this.closing) this.close(1009);
  }
  parse() {
    for (;;) {
      const b = this.buf;
      if (b.length < 2 || this.closing) return;
      const fin = (b[0] & 0x80) !== 0, rsv = b[0] & 0x70, op = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, off = 2;
      if (rsv) return this.close(1002);
      if (!masked) return this.close(1002);
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(MAX_MSG)) return this.close(1009);
        len = Number(big); off = 10;
      }
      if (len > MAX_MSG) return this.close(1009);
      if (op >= 8 && (len > 125 || !fin)) return this.close(1002);
      if (b.length < off + 4 + len) return; // wait for more bytes
      const mask = b.subarray(off, off + 4);
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = b[off + 4 + i] ^ mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      if (op === 0x8) { // close
        this.close(1000, true); return;
      } else if (op === 0x9) { this.sendRaw(wsFrame(0xA, payload)); }
      else if (op === 0xA) { /* pong */ }
      else if (op === 0x1 || op === 0x2 || op === 0x0) {
        if (op === 0x0) {
          if (!this.frags.length) return this.close(1002);
        } else {
          if (this.frags.length) return this.close(1002);
          this.fragOp = op;
        }
        this.fragLen += len;
        if (this.fragLen > MAX_MSG) return this.close(1009);
        this.frags.push(payload);
        if (fin) {
          const msg = this.frags.length === 1 ? this.frags[0] : Buffer.concat(this.frags);
          const o = this.fragOp;
          this.frags = []; this.fragLen = 0; this.fragOp = 0;
          if (o === 0x1) {
            try { this.onMessage(msg.toString('utf8')); } catch (e) { console.error('[msg]', e && e.stack || e); }
          }
        }
      } else return this.close(1002);
    }
  }
  sendRaw(buf) {
    if (this.closed || this.closing && false) return;
    try { this.socket.write(buf); } catch (e) { }
  }
  send(str) {
    if (this.closed || this.closing) return;
    if (this.socket.writableLength > 1 << 20) return; // slow consumer: drop frame
    try { this.socket.write(wsFrame(0x1, Buffer.from(str, 'utf8'))); } catch (e) { }
  }
  close(code, echo) {
    if (this.closed || this.closing) return;
    this.closing = true;
    try {
      const p = Buffer.alloc(2); p.writeUInt16BE(code || 1000, 0);
      this.socket.write(wsFrame(0x8, p));
      this.socket.end();
    } catch (e) { }
    setTimeout(() => this.finish(), 300).unref();
  }
  ping() { if (!this.closed && !this.closing) { try { this.socket.write(wsFrame(0x9, Buffer.alloc(0))); } catch (e) { } } }
}

// ---------------------------------------------------------------- game state
const players = new Map(); // id -> player
let nextId = 1;
const env = { tod: 0.35, rain: 0, rainTarget: 0, rainHold: 60 };
let scoreDirty = false;

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[<>&"'`\\\/]/g, '').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, 16).join('').trim();
}
function uniqueName(base) {
  const taken = new Set(); players.forEach((p) => taken.add(p.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i++) {
    const suf = String(i);
    const cand = Array.from(base).slice(0, 16 - suf.length).join('') + suf;
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  return base.slice(0, 12) + (Math.random() * 9999 | 0);
}
function sanitizeText(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, 120).join('');
}
const num = (v, lo, hi, d) => (typeof v === 'number' && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : d;
const r2 = (v) => Math.round(v * 100) / 100;
function vec3(a, lim) {
  if (!Array.isArray(a) || a.length < 3) return null;
  const x = a[0], y = a[1], z = a[2];
  if (![x, y, z].every((n) => typeof n === 'number' && isFinite(n))) return null;
  return [r2(Math.min(lim, Math.max(-lim, x))), r2(Math.min(lim, Math.max(-lim, y))), r2(Math.min(lim, Math.max(-lim, z)))];
}
const wpStr = (w) => (typeof w === 'string' ? w.replace(/[^\w\-]/g, '').slice(0, 16) : '');

function bucket(p, name, max, windowMs) {
  const now = Date.now();
  let b = p.rl[name];
  if (!b || now - b.t >= windowMs) b = p.rl[name] = { t: now, n: 0 };
  return ++b.n <= max;
}
const broadcast = (obj, except) => {
  const s = JSON.stringify(obj);
  players.forEach((p) => { if (p !== except && p.joined) p.conn.send(s); });
};
const pub = (p) => ({ id: p.id, name: p.name, ch: p.ch, outfit: p.outfit, k: p.k, d: p.d });

function scoreList() {
  return Array.from(players.values()).filter((p) => p.joined).map((p) => ({ id: p.id, name: p.name, k: p.k, d: p.d, ping: p.ping }));
}

function handleMessage(p, text) {
  p.lastSeen = Date.now();
  let m;
  try { m = JSON.parse(text); } catch (e) { return; }
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;

  if (!p.joined) {
    if (m.t !== 'join') return;
    if (players.size >= MAX_PLAYERS) { p.conn.send(JSON.stringify({ t: 'err', msg: 'server full' })); p.conn.close(1008); return; }
    const base = sanitizeName(m.name);
    if (!base) { p.conn.send(JSON.stringify({ t: 'err', msg: 'bad name' })); p.conn.close(1008); return; }
    p.name = uniqueName(base);
    p.ch = m.ch === 'jace' ? 'jace' : 'luna';
    p.outfit = Math.floor(num(m.outfit, 0, 99, 0));
    p.id = nextId++;
    p.joined = true;
    players.set(p.id, p);
    p.conn.send(JSON.stringify({
      t: 'welcome', id: p.id, tick: TICK_HZ, max: MAX_PLAYERS,
      players: Array.from(players.values()).filter((q) => q.joined).map(pub),
      env: { tod: env.tod, rain: env.rain }
    }));
    broadcast({ t: 'join', player: pub(p) }, p);
    sendSystem(p.name + ' joined');
    scoreDirty = true;
    log('+ join #' + p.id + ' ' + p.name + ' (' + players.size + '/' + MAX_PLAYERS + ')');
    return;
  }

  switch (m.t) {
    case 's': {
      if (!bucket(p, 's', 30, 1000)) return;
      const pos = vec3(m.p, 20000); if (!pos) return;
      const s = {
        p: pos, yaw: r2(num(m.yaw, -1000, 1000, 0)), an: Math.floor(num(m.an, 0, 5, 0)),
        wp: wpStr(m.wp), hp: r2(num(m.hp, 0, 100, 100)), sw: !!m.sw, veh: null
      };
      const v = m.veh;
      if (v && typeof v === 'object') {
        s.veh = {
          ty: wpStr(v.ty) || 'car', c: Math.floor(num(v.c, 0, 0xffffff, 0)), y: r2(num(v.y, -1000, 1000, s.yaw)),
          sp: r2(num(v.sp, -500, 500, 0)), ln: r2(num(v.ln, -10, 10, 0)), st: r2(num(v.st, -1, 1, 0))
        };
      }
      p.state = s; p.dirty = true;
      if (p.dead && s.hp > 0 && s.an !== 5 && Date.now() - p.deadAt > 500) p.dead = false;
      break;
    }
    case 'chat': {
      if (!bucket(p, 'chat', 1, 700)) return;
      const t = sanitizeText(m.text); if (!t) return;
      broadcast({ t: 'chat', id: p.id, name: p.name, text: t });
      log('chat <' + p.name + '> ' + t);
      break;
    }
    case 'shoot': {
      if (!bucket(p, 'shoot', 20, 1000)) return;
      const pos = vec3(m.p, 20000), d = vec3(m.d, 10); if (!pos || !d) return;
      broadcast({ t: 'shoot', id: p.id, p: pos, d: d, wp: wpStr(m.wp) }, p);
      break;
    }
    case 'hit': {
      if (!bucket(p, 'hit', 12, 1000)) return;
      const dmg = m.dmg;
      if (typeof dmg !== 'number' || !isFinite(dmg) || dmg <= 0 || dmg > 100) return;
      const victim = players.get(m.to);
      if (!victim || !victim.joined || victim.dead) return;
      const wp = wpStr(m.wp);
      let from = p.id;
      if (wp === 'vehicle' && m.by !== undefined) {
        if (victim !== p) return; // vehicle hits are self-reported by the victim only
        const by = players.get(m.by);
        if (!by || by === p || !by.joined) return;
        from = by.id;
      } else {
        if (victim === p || p.dead) return;
        // plausibility: shooter and victim must be within a sane distance
        if (p.state && victim.state) {
          const a = p.state.p, b = victim.state.p;
          const dd = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
          if (dd > 600) return;
        }
      }
      victim.conn.send(JSON.stringify({ t: 'hit', from: from, dmg: r2(dmg), wp: wp }));
      break;
    }
    case 'died': {
      const now = Date.now();
      if (p.dead && now - p.deadAt < 1500) return;
      p.dead = true; p.deadAt = now;
      let killer = null;
      if (m.by !== null && m.by !== undefined) { const k = players.get(m.by); if (k && k.joined && k !== p) killer = k; }
      p.d++;
      if (killer) killer.k++;
      broadcast({ t: 'kill', killer: killer ? killer.id : 0, victim: p.id, kn: killer ? killer.name : '', vn: p.name, wp: wpStr(m.wp) });
      scoreDirty = true;
      break;
    }
    case 'ping': {
      if (!bucket(p, 'ping', 10, 1000)) return;
      if (typeof m.ms === 'number' && isFinite(m.ms)) p.ping = Math.floor(num(m.ms, 0, 9999, 0));
      p.conn.send(JSON.stringify({ t: 'pong', ts: typeof m.ts === 'number' ? m.ts : 0 }));
      break;
    }
    default: break;
  }
}

function sendSystem(text) { broadcast({ t: 'chat', id: 0, name: '', text: text }); }

function onSocketClose(p) {
  if (p.joined && players.get(p.id) === p) {
    players.delete(p.id);
    broadcast({ t: 'leave', id: p.id });
    sendSystem(p.name + ' left');
    scoreDirty = true;
    log('- leave #' + p.id + ' ' + p.name + ' (' + players.size + '/' + MAX_PLAYERS + ')');
  }
  clearTimeout(p.joinTimer);
}

// ---------------------------------------------------------------- timers
const timers = [];
function every(ms, fn) { const t = setInterval(() => { try { fn(); } catch (e) { console.error('[timer]', e); } }, ms); t.unref && 0; timers.push(t); return t; }

every(1000 / TICK_HZ, () => {
  if (players.size < 2) { players.forEach((p) => { p.dirty = false; }); return; }
  const dirty = [];
  players.forEach((p) => {
    if (p.joined && p.dirty && p.state) { p.dirty = false; dirty.push({ p, js: JSON.stringify(Object.assign({ id: p.id }, p.state)) }); }
  });
  if (!dirty.length) return;
  players.forEach((q) => {
    if (!q.joined) return;
    const parts = [];
    for (const d of dirty) if (d.p !== q) parts.push(d.js);
    if (parts.length) q.conn.send('{"t":"st","n":[' + parts.join(',') + ']}');
  });
});

let lastEnv = Date.now();
every(1000, () => {
  const now = Date.now(), dt = (now - lastEnv) / 1000; lastEnv = now;
  env.tod = (env.tod + dt / 240) % 1;
  env.rainHold -= dt;
  if (env.rainHold <= 0) {
    env.rainTarget = Math.random() < 0.6 ? 0 : Math.round(Math.random() * 100) / 100;
    env.rainHold = 60 + Math.random() * 180;
  }
  const dr = env.rainTarget - env.rain, step = 0.02 * dt;
  env.rain = Math.abs(dr) <= step ? env.rainTarget : env.rain + Math.sign(dr) * step;
});
every(3000, () => { broadcast({ t: 'env', tod: Math.round(env.tod * 10000) / 10000, rain: Math.round(env.rain * 100) / 100 }); });

every(500, () => {
  const now = Date.now();
  if (scoreDirty || now - lastScore >= 2000) { scoreDirty = false; lastScore = now; if (players.size) broadcast({ t: 'score', list: scoreList() }); }
});
let lastScore = 0;

every(5000, () => {
  const now = Date.now();
  players.forEach((p) => {
    if (now - p.lastSeen > IDLE_MS) { log('~ timeout #' + p.id + ' ' + p.name); p.conn.close(1001); }
    else p.conn.ping();
  });
});

// ---------------------------------------------------------------- server
const server = http.createServer(handleHttp);
server.on('upgrade', (req, socket) => {
  try {
    const u = (req.url || '').split('?')[0];
    const key = req.headers['sec-websocket-key'];
    if (u !== '/ws' || !key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.setNoDelay(true);
    socket.setTimeout(0);
    const p = { id: 0, name: '', ch: 'luna', outfit: 0, k: 0, d: 0, ping: 0, joined: false, state: null, dirty: false, dead: false, deadAt: 0, rl: {}, lastSeen: Date.now(), conn: null, joinTimer: null };
    p.conn = new Conn(socket, (t) => handleMessage(p, t), () => onSocketClose(p));
    p.joinTimer = setTimeout(() => { if (!p.joined) p.conn.close(1008); }, 5000);
    p.joinTimer.unref();
    // any bytes that arrived with the upgrade request
  } catch (e) { console.error('[upgrade]', e); try { socket.destroy(); } catch (e2) { } }
});
server.on('clientError', (e, socket) => { try { socket.destroy(); } catch (e2) { } });

function lanAddrs() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const n of Object.keys(ifs)) for (const a of ifs[n] || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push(a.address);
  return out;
}

server.listen(PORT, () => {
  const port = server.address().port;
  console.log('==============================================');
  console.log(' GTA-SWARM multiplayer server  (max ' + MAX_PLAYERS + ' players)');
  console.log('==============================================');
  console.log(' Local : http://localhost:' + port);
  for (const ip of lanAddrs()) console.log(' LAN   : http://' + ip + ':' + port);
  console.log(' Note  : if friends cannot connect, allow Node.js through Windows Firewall (Private networks).');
  console.log(' SERVER_READY port=' + port);
});
server.on('error', (e) => { console.error('Server error:', e.code === 'EADDRINUSE' ? 'port ' + PORT + ' is already in use (set PORT=xxxx)' : e.message); process.exit(1); });
