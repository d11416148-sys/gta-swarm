/* room.js v6 "Rooms" - serverless multiplayer: the HOST's browser is the server.
   - RoomRelay: transport-agnostic port of server.js game logic (also usable from plain node: module.exports).
   - Broker signaling client (PeerJS-compatible wss broker, used ONLY to swap SDP/ICE) + RTCPeerConnection data channels.
   - Game.room = { supported, normalizeCode, genCode, host(relay), join(code), RoomRelay, makeTransport, ERR }.
   See ARCHITECTURE.md v6 ADDENDUM. No libraries, no downloads. */
(function () {
  'use strict';
  var inBrowser = typeof window !== 'undefined' && window.Game;

  var BROKER = 'wss://0.peerjs.com/peerjs';
  var KEY = 'peerjs';
  var PREFIX = 'gtaswarm-v6-';
  var CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
  var SIGNAL_TIMEOUT = 8000, JOIN_TIMEOUT = 15000, HOST_HANDSHAKE_TIMEOUT = 20000;
  var MAX_MSG = 4096, IDLE_MS = 20000, TICK_HZ = 15, JOIN_GRACE_MS = 5000;

  var ERR = {
    notFound: '找不到這個房間，請確認房號',
    full: '房間已滿（最多 8 人）',
    broker: '無法連上配對服務，請檢查網路',
    timeout: '連線逾時，雙方網路可能無法直連（可改用同一個 Wi-Fi 或手機熱點）',
    hostClosed: '房主已關閉房間',
    lost: '與房主的連線中斷',
    unsupported: '這個瀏覽器不支援多人連線',
    badCode: '房號格式不正確'
  };
  function mkErr(msg) { var e = new Error(msg); e.zh = msg; return e; }

  // ------------------------------------------------------------------ helpers
  function perfNow() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
  function rndStr(n, chars) {
    chars = chars || 'abcdefghijklmnopqrstuvwxyz0123456789';
    var out = '', i, buf = null;
    try {
      var c = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto : null;
      if (c) { buf = new Uint32Array(n); c.getRandomValues(buf); }
    } catch (e) { buf = null; }
    for (i = 0; i < n; i++) out += chars.charAt((buf ? buf[i] : Math.floor(Math.random() * 4294967296)) % chars.length);
    return out;
  }
  function genCode() { return rndStr(5, CODE_CHARS); }
  function normalizeCode(s) {
    s = String(s === undefined || s === null ? '' : s).trim().toUpperCase();
    return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(s) ? s : null;
  }
  function supported() {
    return typeof RTCPeerConnection !== 'undefined' && typeof WebSocket !== 'undefined';
  }
  var defer = (typeof queueMicrotask === 'function') ? queueMicrotask : function (f) { Promise.resolve().then(f); };

  // A timer that is not throttled in background tabs (Web Worker), falls back to setInterval.
  function makeTicker(ms, fn) {
    var w = null, iv = null, stopped = false, url = null;
    function fallback() { if (!iv && !stopped) iv = setInterval(function () { try { fn(); } catch (e) { console.error('[room] tick', e); } }, ms); }
    try {
      if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        url = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},' + Math.round(ms) + ')'], { type: 'text/javascript' }));
        w = new Worker(url);
        w.onmessage = function () { if (!stopped) { try { fn(); } catch (e) { console.error('[room] tick', e); } } };
        w.onerror = function () { try { w.terminate(); } catch (e) { } w = null; fallback(); };
      } else fallback();
    } catch (e) { w = null; fallback(); }
    return {
      stop: function () {
        stopped = true;
        if (iv) { clearInterval(iv); iv = null; }
        if (w) { try { w.terminate(); } catch (e) { } w = null; }
        if (url) { try { URL.revokeObjectURL(url); } catch (e) { } url = null; }
      }
    };
  }

  // WebSocket-like transport object used by Net (guest data channel, host loopback)
  function makeTransport(hooks) {
    hooks = hooks || {};
    var t = { readyState: 0, onopen: null, onerror: null, onclose: null, _om: null, _buf: [] };
    Object.defineProperty(t, 'onmessage', {
      get: function () { return t._om; },
      set: function (f) { t._om = f; if (f) while (t._buf.length) { var s = t._buf.shift(); try { f({ data: s }); } catch (e) { console.error('[room] onmessage', e); } } }
    });
    t._deliver = function (s) {
      if (t._om) { try { t._om({ data: s }); } catch (e) { console.error('[room] onmessage', e); } }
      else if (t._buf.length < 200) t._buf.push(s);
    };
    t._opened = function () { if (t.readyState !== 0) return; t.readyState = 1; if (t.onopen) { try { t.onopen({}); } catch (e) { console.error(e); } } };
    t._closed = function (code) {
      if (t.readyState === 3) return;
      t.readyState = 3;
      if (t.onclose) { try { t.onclose({ code: code || 1000 }); } catch (e) { console.error(e); } }
    };
    t.send = function (s) { if (t.readyState === 1 && hooks.send) hooks.send(s); };
    t.close = function () { if (t.readyState === 3) return; if (hooks.close) { try { hooks.close(); } catch (e) { } } t._closed(1000); };
    return t;
  }

  // ------------------------------------------------------------------ RoomRelay (port of server.js)
  var NAME_STRIP = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;
  function sanitizeName(raw) {
    if (typeof raw !== 'string') return '';
    var s = raw.normalize('NFKC').replace(NAME_STRIP, '').replace(/[<>&"'`\\\/]/g, '').replace(/\s+/g, ' ').trim();
    return Array.from(s).slice(0, 16).join('').trim();
  }
  function sanitizeText(raw) {
    if (typeof raw !== 'string') return '';
    var s = raw.replace(NAME_STRIP, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
    return Array.from(s).slice(0, 120).join('');
  }
  function num(v, lo, hi, d) { return (typeof v === 'number' && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : d; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function vec3(a, lim) {
    if (!Array.isArray(a) || a.length < 3) return null;
    var x = a[0], y = a[1], z = a[2];
    if (![x, y, z].every(function (n) { return typeof n === 'number' && isFinite(n); })) return null;
    return [r2(Math.min(lim, Math.max(-lim, x))), r2(Math.min(lim, Math.max(-lim, y))), r2(Math.min(lim, Math.max(-lim, z)))];
  }
  function wpStr(w) { return typeof w === 'string' ? w.replace(/[^\w\-]/g, '').slice(0, 16) : ''; }

  function RoomRelay(opts) {
    opts = opts || {};
    this.max = opts.max || 8;
    this.getEnv = opts.getEnv || function () { return { tod: 0.35, rain: 0 }; };
    this.now = opts.now || perfNow;
    this.log = opts.log || function () { };
    this.players = new Map();
    this.clients = new Set();
    this.nextId = 1;
    this.scoreDirty = false;
    var t = this.now();
    this.lastSnap = t; this.lastEnv = t; this.lastScore = t; this.lastScoreChk = t; this.lastIdle = t;
    this.ticker = null;
    this.closed = false;
  }
  RoomRelay.prototype = {
    constructor: RoomRelay,

    // sendFn(str): deliver to the peer. closeFn(): ask the transport to close. opts.local: no idle timeout.
    addClient: function (sendFn, closeFn, o) {
      var self = this, now = this.now();
      var p = {
        id: 0, name: '', ch: 'luna', outfit: 0, k: 0, d: 0, ping: 0, joined: false, state: null, dirty: false,
        dead: false, deadAt: 0, rl: {}, lastSeen: now, created: now, local: !!(o && o.local), dropped: false, closeFn: closeFn,
        send: null
      };
      p.send = function (s) { if (p.dropped) return; try { sendFn(s); } catch (e) { } };
      if (this.closed) { p.dropped = true; return { receive: function () { }, close: function () { }, get id() { return 0; } }; }
      this.clients.add(p);
      return {
        receive: function (str) { self._recv(p, str); },
        close: function () { self._drop(p); },
        get id() { return p.id; }
      };
    },

    // local player (host): in-memory transport, no RTC
    loopback: function () {
      var self = this, client = null;
      var t = makeTransport({
        send: function (s) { if (client) client.receive(s); },
        close: function () { if (client) client.close(); }
      });
      client = this.addClient(function (s) { defer(function () { if (t.readyState === 1) t._deliver(s); }); },
        function () { defer(function () { t._closed(1000); }); }, { local: true });
      t.readyState = 1;
      return t;
    },

    get size() { return this.players.size; },
    get count() { return this.players.size; },

    _bucket: function (p, name, max, windowMs) {
      var now = this.now();
      var b = p.rl[name];
      if (!b || now - b.t >= windowMs) b = p.rl[name] = { t: now, n: 0 };
      return ++b.n <= max;
    },
    _broadcast: function (obj, except) {
      var s = typeof obj === 'string' ? obj : JSON.stringify(obj);
      this.players.forEach(function (p) { if (p !== except && p.joined) p.send(s); });
    },
    _pub: function (p) { return { id: p.id, name: p.name, ch: p.ch, outfit: p.outfit, k: p.k, d: p.d }; },
    _scoreList: function () {
      return Array.from(this.players.values()).filter(function (p) { return p.joined; }).map(function (p) { return { id: p.id, name: p.name, k: p.k, d: p.d, ping: p.ping }; });
    },
    _uniqueName: function (base) {
      var taken = new Set(); this.players.forEach(function (p) { taken.add(p.name.toLowerCase()); });
      if (!taken.has(base.toLowerCase())) return base;
      for (var i = 2; i < 100; i++) {
        var suf = String(i), cand = Array.from(base).slice(0, 16 - suf.length).join('') + suf;
        if (!taken.has(cand.toLowerCase())) return cand;
      }
      return base.slice(0, 12) + (Math.random() * 9999 | 0);
    },
    _system: function (text) { this._broadcast({ t: 'chat', id: 0, name: '', text: text }); },

    _kick: function (p, errMsg) {
      if (errMsg) p.send(JSON.stringify({ t: 'err', msg: errMsg }));
      var f = p.closeFn;
      this._drop(p);
      if (f) { try { f(); } catch (e) { } }
    },
    _drop: function (p) {
      if (p.dropped) return;
      p.dropped = true;
      this.clients.delete(p);
      if (p.joined && this.players.get(p.id) === p) {
        this.players.delete(p.id);
        if (!this.closing) { this._broadcast({ t: 'leave', id: p.id }); this._system(p.name + ' 離開了房間'); }
        this.scoreDirty = true;
        this.log('- leave #' + p.id + ' ' + p.name);
      }
    },

    _recv: function (p, text) {
      if (p.dropped || typeof text !== 'string' || text.length > MAX_MSG) return;
      p.lastSeen = this.now();
      var m;
      try { m = JSON.parse(text); } catch (e) { return; }
      if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
      var self = this, players = this.players;

      if (!p.joined) {
        if (m.t !== 'join') return;
        if (players.size >= this.max) { this._kick(p, 'server full'); return; }
        var base = sanitizeName(m.name);
        if (!base) { this._kick(p, 'bad name'); return; }
        p.name = this._uniqueName(base);
        p.ch = m.ch === 'jace' ? 'jace' : 'luna';
        p.outfit = Math.floor(num(m.outfit, 0, 99, 0));
        p.id = this.nextId++;
        p.joined = true;
        players.set(p.id, p);
        var env = this.getEnv() || {};
        p.send(JSON.stringify({
          t: 'welcome', id: p.id, tick: TICK_HZ, max: this.max,
          players: Array.from(players.values()).filter(function (q) { return q.joined; }).map(this._pub),
          env: { tod: num(env.tod, 0, 1, 0.35), rain: num(env.rain, 0, 1, 0) }
        }));
        this._broadcast({ t: 'join', player: this._pub(p) }, p);
        this._system(p.name + ' 加入了房間');
        this.scoreDirty = true;
        this.log('+ join #' + p.id + ' ' + p.name + ' (' + players.size + '/' + this.max + ')');
        return;
      }

      switch (m.t) {
        case 's': {
          if (!this._bucket(p, 's', 30, 1000)) return;
          var pos = vec3(m.p, 20000); if (!pos) return;
          var s = {
            p: pos, yaw: r2(num(m.yaw, -1000, 1000, 0)), an: Math.floor(num(m.an, 0, 5, 0)),
            wp: wpStr(m.wp), hp: r2(num(m.hp, 0, 100, 100)), sw: !!m.sw, veh: null
          };
          var v = m.veh;
          if (v && typeof v === 'object') {
            s.veh = {
              ty: wpStr(v.ty) || 'car', c: Math.floor(num(v.c, 0, 0xffffff, 0)), y: r2(num(v.y, -1000, 1000, s.yaw)),
              sp: r2(num(v.sp, -500, 500, 0)), ln: r2(num(v.ln, -10, 10, 0)), st: r2(num(v.st, -1, 1, 0))
            };
          }
          p.state = s; p.dirty = true;
          if (p.dead && s.hp > 0 && s.an !== 5 && this.now() - p.deadAt > 500) p.dead = false;
          break;
        }
        case 'chat': {
          if (!this._bucket(p, 'chat', 1, 700)) return;
          var tx = sanitizeText(m.text); if (!tx) return;
          this._broadcast({ t: 'chat', id: p.id, name: p.name, text: tx });
          break;
        }
        case 'shoot': {
          if (!this._bucket(p, 'shoot', 20, 1000)) return;
          var sp = vec3(m.p, 20000), sd = vec3(m.d, 10); if (!sp || !sd) return;
          this._broadcast({ t: 'shoot', id: p.id, p: sp, d: sd, wp: wpStr(m.wp) }, p);
          break;
        }
        case 'hit': {
          if (!this._bucket(p, 'hit', 12, 1000)) return;
          var dmg = m.dmg;
          if (typeof dmg !== 'number' || !isFinite(dmg) || dmg <= 0 || dmg > 100) return;
          var victim = players.get(m.to);
          if (!victim || !victim.joined || victim.dead) return;
          var wp = wpStr(m.wp), from = p.id;
          if (wp === 'vehicle' && m.by !== undefined) {
            if (victim !== p) return;
            var by = players.get(m.by);
            if (!by || by === p || !by.joined) return;
            from = by.id;
          } else {
            if (victim === p || p.dead) return;
            if (p.state && victim.state) {
              var a = p.state.p, b = victim.state.p;
              if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 600) return;
            }
          }
          victim.send(JSON.stringify({ t: 'hit', from: from, dmg: r2(dmg), wp: wp }));
          break;
        }
        case 'died': {
          var now = this.now();
          if (p.dead && now - p.deadAt < 1500) return;
          p.dead = true; p.deadAt = now;
          var killer = null;
          if (m.by !== null && m.by !== undefined) { var k = players.get(m.by); if (k && k.joined && k !== p) killer = k; }
          p.d++;
          if (killer) killer.k++;
          this._broadcast({ t: 'kill', killer: killer ? killer.id : 0, victim: p.id, kn: killer ? killer.name : '', vn: p.name, wp: wpStr(m.wp) });
          this.scoreDirty = true;
          break;
        }
        case 'ping': {
          if (!this._bucket(p, 'ping', 10, 1000)) return;
          if (typeof m.ms === 'number' && isFinite(m.ms)) p.ping = Math.floor(num(m.ms, 0, 9999, 0));
          p.send(JSON.stringify({ t: 'pong', ts: typeof m.ts === 'number' ? m.ts : 0 }));
          break;
        }
        default: break;
      }
    },

    _snapshot: function () {
      var players = this.players;
      if (players.size < 2) { players.forEach(function (p) { p.dirty = false; }); return; }
      var dirty = [];
      players.forEach(function (p) {
        if (p.joined && p.dirty && p.state) { p.dirty = false; dirty.push({ p: p, js: JSON.stringify(Object.assign({ id: p.id }, p.state)) }); }
      });
      if (!dirty.length) return;
      players.forEach(function (q) {
        if (!q.joined) return;
        var parts = [];
        for (var i = 0; i < dirty.length; i++) if (dirty[i].p !== q) parts.push(dirty[i].js);
        if (parts.length) q.send('{"t":"st","n":[' + parts.join(',') + ']}');
      });
    },

    // Periodic work, driven by wall-clock deltas so a throttled timer (hidden tab) just produces one catch-up round.
    step: function (now) {
      if (this.closed) return;
      if (now === undefined) now = this.now();
      if (now - this.lastSnap >= 1000 / TICK_HZ - 12) { this.lastSnap = now; this._snapshot(); }
      if (now - this.lastEnv >= 3000) {
        this.lastEnv = now;
        var e = this.getEnv() || {};
        this._broadcast({ t: 'env', tod: Math.round(num(e.tod, 0, 1, 0.35) * 10000) / 10000, rain: Math.round(num(e.rain, 0, 1, 0) * 100) / 100 });
      }
      if (now - this.lastScoreChk >= 500) {
        this.lastScoreChk = now;
        if (this.scoreDirty || now - this.lastScore >= 2000) {
          this.scoreDirty = false; this.lastScore = now;
          if (this.players.size) this._broadcast({ t: 'score', list: this._scoreList() });
        }
      }
      if (now - this.lastIdle >= 5000) {
        this.lastIdle = now;
        var self = this, list = Array.from(this.clients);
        list.forEach(function (p) {
          if (p.local) return;
          if (!p.joined && now - p.created > JOIN_GRACE_MS) { self._kick(p); }
          else if (p.joined && now - p.lastSeen > IDLE_MS) { self.log('~ timeout #' + p.id + ' ' + p.name); self._kick(p); }
        });
      }
    },

    start: function () {
      if (this.ticker || this.closed) return;
      var self = this;
      this.ticker = makeTicker(1000 / TICK_HZ, function () { self.step(self.now()); });
    },
    stop: function () { if (this.ticker) { this.ticker.stop(); this.ticker = null; } },

    // tell everyone the room is gone, then close all
    shutdown: function (msg) {
      if (this.closed) return;
      this.stop();
      var self = this, list = Array.from(this.clients);
      this.closing = true;
      list.forEach(function (p) { self._kick(p, msg || 'room closed'); });
      this.closed = true;
    }
  };

  // ------------------------------------------------------------------ broker signaling client
  // cb: { open(), idTaken(), error(why), message(m), close() }
  function broker(peerId, cb) {
    var ws = null, hb = null, opened = false, ended = false, timer = null, token = rndStr(10);
    var self = { send: function (o) { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); } catch (e) { } }, close: close };
    function stopAll() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (hb) { hb.stop(); hb = null; }
    }
    function close() {
      ended = true; stopAll();
      if (ws) { var w = ws; ws = null; w.onmessage = w.onclose = w.onerror = null; try { w.close(); } catch (e) { } }
    }
    function fail(why) { if (ended) return; ended = true; stopAll(); var w = ws; ws = null; if (w) { w.onmessage = w.onclose = w.onerror = null; try { w.close(); } catch (e) { } } cb.error && cb.error(why); }
    try {
      ws = new WebSocket(BROKER + '?key=' + KEY + '&id=' + encodeURIComponent(peerId) + '&token=' + token);
    } catch (e) { defer(function () { fail('ctor'); }); return self; }
    timer = setTimeout(function () { fail('timeout'); }, SIGNAL_TIMEOUT);
    ws.onmessage = function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (!m || typeof m.type !== 'string') return;
      if (!opened) {
        if (m.type === 'OPEN') {
          opened = true; clearTimeout(timer); timer = null;
          hb = makeTicker(5000, function () { self.send({ type: 'HEARTBEAT' }); });
          cb.open && cb.open();
        } else if (m.type === 'ID-TAKEN') { ended = true; stopAll(); var w = ws; ws = null; if (w) { w.onmessage = w.onclose = w.onerror = null; try { w.close(); } catch (e) { } } cb.idTaken && cb.idTaken(); }
        else if (m.type === 'INVALID-KEY' || m.type === 'ERROR' || m.type === 'INVALID-PASSWORD') fail(m.type);
        return;
      }
      if (cb.message) { try { cb.message(m); } catch (e) { console.error('[room] broker msg', e); } }
    };
    ws.onerror = function () { };
    ws.onclose = function () { if (ended) return; ended = true; var wasOpen = opened; stopAll(); ws = null; if (wasOpen) cb.close && cb.close(); else cb.error && cb.error('closed'); };
    return self;
  }

  function candJSON(c) {
    if (!c) return null;
    return { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex };
  }
  function descJSON(d) { return { type: d.type, sdp: d.sdp }; }

  // ------------------------------------------------------------------ host side
  // host(relay) -> Promise<handle>. handle: { code, start(), close(), count() }
  // Offers that arrive before handle.start() are queued (so the host's own player can take id 1 first).
  function host(relay, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      if (!supported()) { reject(mkErr(ERR.unsupported)); return; }
      var tries = 0, closed = false, accepting = false, queue = [], peers = {}, br = null;
      var h = {
        code: '', peerId: '',
        start: function () { accepting = true; var q = queue; queue = []; q.forEach(handleSig); },
        close: function () {
          if (closed) return; closed = true;
          try { relay.shutdown('room closed'); } catch (e) { }
          if (br) { br.close(); br = null; }
          var keys = Object.keys(peers);
          setTimeout(function () { keys.forEach(function (k) { drop(peers[k]); }); }, 400);
        },
        count: function () { return Object.keys(peers).length; },
        brokerAlive: true
      };

      function sendSig(o) { if (br) br.send(o); }
      function drop(rec) {
        if (!rec || rec.dead) return;
        rec.dead = true;
        if (rec.timer) clearTimeout(rec.timer);
        if (rec.disc) clearTimeout(rec.disc);
        delete peers[rec.key];
        if (rec.client) { try { rec.client.close(); } catch (e) { } }
        try { rec.pc.close(); } catch (e) { }
      }
      function handleSig(m) {
        if (closed || !m || !m.type) return;
        var pl = m.payload || {};
        var key = String(m.src) + '|' + String(pl.connectionId || '');
        if (m.type === 'OFFER') {
          if (!pl.sdp || peers[key] || typeof m.src !== 'string') return;
          if (Object.keys(peers).length >= 24) return; // cheap flood guard
          var pc;
          try { pc = new RTCPeerConnection({ iceServers: ICE }); } catch (e) { return; }
          var rec = peers[key] = { key: key, pc: pc, src: m.src, cid: pl.connectionId, pend: [], remoteSet: false, client: null, game: null, fast: null, dead: false, timer: null, disc: null };
          rec.timer = setTimeout(function () { if (!rec.client) drop(rec); }, HOST_HANDSHAKE_TIMEOUT);
          pc.onicecandidate = function (e) {
            if (e.candidate) sendSig({ type: 'CANDIDATE', dst: rec.src, payload: { candidate: candJSON(e.candidate), type: 'data', connectionId: rec.cid } });
          };
          pc.onconnectionstatechange = function () {
            var st = pc.connectionState;
            if (st === 'failed' || st === 'closed') drop(rec);
            else if (st === 'disconnected') { if (!rec.disc) rec.disc = setTimeout(function () { rec.disc = null; if (pc.connectionState !== 'connected') drop(rec); }, 8000); }
            else if (st === 'connected' && rec.disc) { clearTimeout(rec.disc); rec.disc = null; }
          };
          var recv = function (ev) { if (rec.client && typeof ev.data === 'string') rec.client.receive(ev.data); };
          pc.ondatachannel = function (e) {
            var ch = e.channel;
            if (ch.label === 'fast') { rec.fast = ch; ch.onmessage = recv; }
            else if (ch.label === 'game') {
              rec.game = ch; ch.onmessage = recv;
              ch.onclose = function () { drop(rec); };
              var onOpen = function () {
                if (rec.client || rec.dead) return;
                if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
                rec.client = relay.addClient(function (s) {
                  var fastOk = rec.fast && rec.fast.readyState === 'open' && s.indexOf('{"t":"st"') === 0 && rec.fast.bufferedAmount < 262144;
                  if (fastOk) rec.fast.send(s);
                  else if (rec.game && rec.game.readyState === 'open') rec.game.send(s);
                }, function () {
                  setTimeout(function () { drop(rec); }, 300);
                });
              };
              if (ch.readyState === 'open') onOpen(); else ch.onopen = onOpen;
            }
          };
          pc.setRemoteDescription(pl.sdp).then(function () {
            rec.remoteSet = true;
            rec.pend.forEach(function (c) { pc.addIceCandidate(c).catch(function () { }); });
            rec.pend = [];
            return pc.createAnswer();
          }).then(function (ans) { return pc.setLocalDescription(ans); }).then(function () {
            sendSig({ type: 'ANSWER', dst: rec.src, payload: { sdp: descJSON(pc.localDescription), type: 'data', connectionId: rec.cid } });
          }).catch(function (e) { console.warn('[room] host handshake failed', e && e.message); drop(rec); });
        } else if (m.type === 'CANDIDATE') {
          var r = peers[key]; if (!r || !pl.candidate) return;
          var ic; try { ic = new RTCIceCandidate(pl.candidate); } catch (e) { return; }
          if (r.remoteSet) r.pc.addIceCandidate(ic).catch(function () { }); else r.pend.push(ic);
        } else if (m.type === 'LEAVE') {
          var rr = peers[key]; if (rr && !rr.client) drop(rr);
        }
      }

      function attempt() {
        if (closed) return;
        if (++tries > 8) { reject(mkErr(ERR.broker)); return; }
        var code = genCode(), id = PREFIX + code, settled = false;
        br = broker(id, {
          open: function () { settled = true; h.code = code; h.peerId = id; resolve(h); },
          idTaken: function () { settled = true; attempt(); },
          error: function () { if (settled) return; settled = true; br = null; reject(mkErr(ERR.broker)); },
          message: function (m) { if (m.type === 'OFFER' || m.type === 'CANDIDATE' || m.type === 'LEAVE') { if (accepting) handleSig(m); else queue.push(m); } },
          close: function () { h.brokerAlive = false; }
        });
      }
      attempt();
    });
  }

  // ------------------------------------------------------------------ guest side
  // join(code) -> Promise<transport> (open, WebSocket-like). promise.cancel() aborts.
  function join(codeRaw, opts) {
    var cancel = function () { };
    var p = new Promise(function (resolve, reject) {
      var code = normalizeCode(codeRaw);
      if (!supported()) { reject(mkErr(ERR.unsupported)); return; }
      if (!code) { reject(mkErr(ERR.badCode)); return; }
      var hostId = PREFIX + code, myId = PREFIX + 'g-' + rndStr(8), cid = 'c' + rndStr(10);
      var done = false, br = null, pc = null, game = null, fast = null, remoteSet = false, cands = [], offerSent = false, outCands = [], joinTimer = null, disc = null;
      var transport = makeTransport({
        send: function (s) {
          if (fast && fast.readyState === 'open' && s.indexOf('{"t":"s",') === 0) { try { fast.send(s); return; } catch (e) { } }
          if (game && game.readyState === 'open') { try { game.send(s); } catch (e) { } }
        },
        close: function () { teardown(); }
      });
      function teardown() {
        if (joinTimer) { clearTimeout(joinTimer); joinTimer = null; }
        if (disc) { clearTimeout(disc); disc = null; }
        if (br) { br.close(); br = null; }
        var c = pc; pc = null;
        if (c) { try { c.onconnectionstatechange = c.onicecandidate = null; c.close(); } catch (e) { } }
      }
      function fail(msg) {
        if (done) return; done = true;
        teardown();
        reject(mkErr(msg));
      }
      cancel = function () { if (done) { return; } done = true; teardown(); reject(mkErr('cancelled')); };
      joinTimer = setTimeout(function () { fail(ERR.timeout); }, JOIN_TIMEOUT);

      function sendOut(o) { if (br) br.send(o); }
      function startOffer() {
        try {
          pc = new RTCPeerConnection({ iceServers: ICE });
          game = pc.createDataChannel('game');
          fast = pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 });
        } catch (e) { fail(ERR.unsupported); return; }
        pc.onicecandidate = function (e) {
          if (!e.candidate) return;
          var msg = { type: 'CANDIDATE', dst: hostId, payload: { candidate: candJSON(e.candidate), type: 'data', connectionId: cid } };
          if (offerSent) sendOut(msg); else outCands.push(msg);
        };
        pc.onconnectionstatechange = function () {
          if (!pc) return;
          var st = pc.connectionState;
          if (st === 'failed') { if (!done) fail(ERR.timeout); else transport._closed(1006); }
          else if (st === 'closed') { if (done) transport._closed(1006); }
          else if (st === 'disconnected') { if (!disc) disc = setTimeout(function () { disc = null; if (pc && pc.connectionState !== 'connected') { if (!done) fail(ERR.timeout); else transport._closed(1006); } }, 10000); }
          else if (st === 'connected' && disc) { clearTimeout(disc); disc = null; }
        };
        var onmsg = function (ev) { if (typeof ev.data === 'string') transport._deliver(ev.data); };
        game.onmessage = onmsg; fast.onmessage = onmsg;
        game.onopen = function () {
          if (done) return;
          done = true;
          if (joinTimer) { clearTimeout(joinTimer); joinTimer = null; }
          if (br) { br.close(); br = null; }   // signaling no longer needed
          transport._opened();
          resolve(transport);
        };
        game.onclose = function () { transport._closed(1006); };
        pc.createOffer().then(function (o) { return pc.setLocalDescription(o); }).then(function () {
          sendOut({ type: 'OFFER', dst: hostId, payload: { sdp: descJSON(pc.localDescription), type: 'data', connectionId: cid, label: 'game', serialization: 'none', reliable: true, browser: 'chrome' } });
          offerSent = true;
          outCands.forEach(sendOut); outCands = [];
        }).catch(function () { fail(ERR.broker); });
      }
      function onSig(m) {
        if (done) return;
        if (m.type === 'EXPIRE') { if (m.src === hostId) fail(ERR.notFound); return; }
        if (m.src !== hostId) return;
        var pl = m.payload || {};
        if (pl.connectionId && pl.connectionId !== cid) return;
        if (m.type === 'ANSWER' && pl.sdp && pc) {
          pc.setRemoteDescription(pl.sdp).then(function () {
            remoteSet = true;
            cands.forEach(function (c) { pc.addIceCandidate(c).catch(function () { }); }); cands = [];
          }).catch(function () { fail(ERR.timeout); });
        } else if (m.type === 'CANDIDATE' && pl.candidate && pc) {
          var ic; try { ic = new RTCIceCandidate(pl.candidate); } catch (e) { return; }
          if (remoteSet) pc.addIceCandidate(ic).catch(function () { }); else cands.push(ic);
        } else if (m.type === 'LEAVE') { fail(ERR.notFound); }
      }
      br = broker(myId, {
        open: startOffer,
        idTaken: function () { fail(ERR.broker); },
        error: function () { fail(ERR.broker); },
        message: onSig,
        close: function () { if (!done) fail(ERR.broker); }
      });
    });
    p.cancel = function () { cancel(); };
    return p;
  }

  var api = {
    version: 6, BROKER: BROKER, PREFIX: PREFIX, ERR: ERR, supported: supported, genCode: genCode, normalizeCode: normalizeCode,
    host: host, join: join, RoomRelay: RoomRelay, makeTransport: makeTransport, makeTicker: makeTicker
  };
  if (inBrowser) { var R = window.Game.room = window.Game.room || {}; for (var k in api) R[k] = api[k]; }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
