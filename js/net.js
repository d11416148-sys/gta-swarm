/* net.js v6 "Rooms" - multiplayer client: remote avatars, ghost vehicles, shooter-authoritative combat, chat, env sync.
   The wire protocol runs over any WebSocket-like transport: a real WebSocket (server mode, connect()), a WebRTC room
   channel (guest, joinRoom()) or an in-memory loopback into the host's RoomRelay (host, hostRoom()). js/room.js supplies
   the room transports. Registers Game.net + Game.modules.net. Costs ~nothing unless status === 'online'.
   See ARCHITECTURE.md v5 + v6 ADDENDUM. */
(function () {
  var G = window.Game;
  var V3 = THREE.Vector3;
  var PI = Math.PI, TAU = PI * 2;
  var abs = Math.abs, sin = Math.sin, cos = Math.cos, sqrt = Math.sqrt, min = Math.min, max = Math.max;

  var BUF = 8;                 // snapshot ring size
  var DELAY = 0.1;             // interpolation buffer (s)
  var SEND_DT = 1 / 15;
  var STALE_S = 15;            // hide avatar if no snapshot for this long (server only sends changed players)
  var DEAD_SHOW = 3;
  var COLORS = [0xe63946, 0x2a9df4, 0x2ec4b6, 0xffbe0b, 0xfb5607, 0xff006e, 0x8338ec, 0x06d6a0];
  var WDMG = { fists: { dmg: 18, pellets: 1, spread: 0 }, pistol: { dmg: 25, pellets: 1, spread: 0.004 }, smg: { dmg: 14, pellets: 1, spread: 0.02 }, shotgun: { dmg: 14, pellets: 6, spread: 0.07 },
    // v8 fallbacks (live values come from Game.player.weapons; this table is only used if that is missing)
    bat: { dmg: 48, pellets: 1, spread: 0 }, machete: { dmg: 62, pellets: 1, spread: 0 }, crowbar: { dmg: 52, pellets: 1, spread: 0 },
    uzi: { dmg: 11, pellets: 1, spread: 0.034 }, rifle: { dmg: 24, pellets: 1, spread: 0.011 }, sniper: { dmg: 100, pellets: 1, spread: 0 }, flamer: { dmg: 6, pellets: 1, spread: 0.07 } };

  var S = null;                // Game.state.net
  var ws = null, myId = 0, myName = '', wsGen = 0;
  var roomRole = '', roomCode = '', relay = null, roomHandle = null, joinCancel = null, pendingRoom = null, lastRx = 0;
  var players = {}, plist = [];  // map + array (no per-frame allocs)
  var me = { id: 0, name: '', k: 0, d: 0, ping: 0 };
  var scoreList = [];
  var pingTimer = null, connTimer = null;
  var sendT = 0, clock = 0;
  var envTod = null, envRain = null, rainT = 0, envSnap = false;
  var lastAtk = { id: 0, t: -99, wp: '' };
  var meleeCd = 0, prevSpeedX = 0, prevSpeedZ = 0, prevInit = false, locSpeed = 0;
  var ramCd = 0;
  var tracers = [], tracerGeo = null, tracerMat = null;
  var hooked = false;

  // scratch (no per-frame allocation)
  var tO = new V3(), tD = new V3(), tR = new V3(), tU = new V3(), tP = new V3();

  function nowS() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() / 1000 : Date.now() / 1000; }
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function wrap(a) { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; }
  function num(x, d) { x = +x; return isFinite(x) ? x : (d || 0); }
  function r2(x) { return Math.round(x * 100) / 100; }
  function emit(n, d) { if (G.emit) { try { G.emit(n, d); } catch (e) { console.error('[net] handler for ' + n, e); } } }

  // ---------- state ----------
  function setStatus(st, err) {
    S.status = st; S.connected = (st === 'online'); S.error = err || '';
    emit('netStatus', { status: st, error: S.error });
  }
  function setCount() { S.count = plist.length + 1; if (S.room) S.room.count = S.count; }
  function sendRaw(o) {
    if (!ws || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(o)); return true; } catch (e) { return false; }
  }
  function chId() {
    var c = (G.player && G.player.current) || 'luna';
    return (c === 'jason' || c === 'jace') ? 'jace' : 'luna';
  }
  function outfitSeed() {
    try {
      var o = G.player && G.player.getOutfits && G.player.getOutfits(), c = G.player && G.player.current;
      if (o) { var v = o[c]; if (v === undefined) v = o[chId()]; if (v === undefined) v = o[c === 'lucia' ? 'luna' : 'jace']; return (v | 0); }
    } catch (e) {}
    return 0;
  }
  function wsUrl(u) {
    u = String(u || '').trim();
    if (!u) return defaultUrl();
    if (!/^wss?:\/\//i.test(u)) {
      u = u.replace(/^https?:\/\//i, '');
      u = (typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss://' : 'ws://') + u;
    }
    if (!/^wss?:\/\/[^\/]+\/./.test(u)) u = u.replace(/\/+$/, '') + '/ws';
    return u;
  }
  function defaultUrl() {
    try {
      if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && location.host) return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    } catch (e) {}
    return 'ws://localhost:8080/ws';
  }

  // ---------- remote player records ----------
  function colorOf(id) { return COLORS[((id | 0) % COLORS.length + COLORS.length) % COLORS.length]; }
  function makePlayer(o) {
    var id = o.id | 0;
    var p = players[id];
    if (!p) {
      p = players[id] = {
        id: id, name: '', ch: 'luna', outfit: 0, k: 0, d: 0, ping: 0, color: colorOf(id),
        pos: new V3(), yaw: 0, hp: 100, an: 0, wp: 'pistol', veh: null, sw: false, dist: 9999,
        _n: 0, _head: 0, _T: new Float64Array(BUF), _X: new Float32Array(BUF), _Y: new Float32Array(BUF), _Z: new Float32Array(BUF), _W: new Float32Array(BUF),
        _spd: 0, _seen: 0, _av: null, _ghost: null, _ghostKey: '', _vsp: 0, _vst: 0, _vln: 0, _deadAt: 0, _aimT: 0, _ramCd: 0, _has: false, _hidden: false, _sh: false
      };
      plist.push(p);
    }
    if (o.name !== undefined) p.name = String(o.name).slice(0, 24);
    if (o.ch) p.ch = o.ch === 'jace' || o.ch === 'jason' ? 'jace' : 'luna';
    if (o.outfit !== undefined) p.outfit = o.outfit | 0;
    if (o.k !== undefined) p.k = o.k | 0;
    if (o.d !== undefined) p.d = o.d | 0;
    return p;
  }
  function pushSnap(p, x, y, z, yaw, t) {
    if (p._n > 0) {
      var li = (p._head - 1 + BUF) % BUF;
      var dx = x - p._X[li], dz = z - p._Z[li];
      if (dx * dx + dz * dz > 900 || t - p._T[li] > 3) p._n = 0;   // teleport / respawn / long gap: snap
    }
    var h = p._head;
    p._T[h] = t; p._X[h] = x; p._Y[h] = y; p._Z[h] = z; p._W[h] = yaw;
    p._head = (h + 1) % BUF; if (p._n < BUF) p._n++;
    p._seen = t; p._has = true;
  }
  function applyState(p, s, t) {
    if (s.p && s.p.length >= 3) {
      var x = num(s.p[0]), y = num(s.p[1]), z = num(s.p[2]);
      pushSnap(p, x, y, z, num(s.yaw, p.yaw), t);
      if (!p.pos.x && !p.pos.z && p._n === 1) p.pos.set(x, y, z);
    } else if (s.yaw !== undefined) p.yaw = num(s.yaw);
    if (s.an !== undefined) p.an = s.an | 0;
    if (s.wp !== undefined) p.wp = String(s.wp).slice(0, 12);
    if (s.hp !== undefined) p.hp = clamp(num(s.hp, 100), 0, 100);
    if (s.sw !== undefined) p.sw = !!s.sw;
    if (s.veh !== undefined) {
      if (s.veh && typeof s.veh === 'object') {
        var v = p.veh || (p.veh = { ty: 'sedan', c: 0xcc2222, y: 0, sp: 0, ln: 0, st: 0 });
        v.ty = String(s.veh.ty || 'sedan').slice(0, 16); v.c = (s.veh.c | 0); v.y = num(s.veh.y); v.sp = num(s.veh.sp); v.ln = num(s.veh.ln); v.st = num(s.veh.st);
        p._vsp = v.sp; p._vst = v.st; p._vln = v.ln;
      } else p.veh = null;
    }
  }

  // ---------- avatars ----------
  function seededRandom(seed) {
    var a = seed >>> 0;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function buildAvatar(p) {
    var av = null, ai = G.ai;
    if (ai && ai.makeHuman && ai.genLook) {
      var orig = Math.random, seed0 = (p.outfit * 7919 + (p.ch === 'jace' ? 104729 : 1299709)) | 0, look = null, hm = null;
      try {
        var want = p.ch === 'jace' ? 'm' : 'f';
        for (var tries = 0; tries < 14; tries++) {
          Math.random = seededRandom(seed0 + tries * 977);
          look = ai.genLook('city', 'casual');
          if (look.sex === want) break;
        }
        look.kid = false; look.elder = false; look.hat = null; look.topCol = p.color; look.top = 'tee'; look.sleeves = 'short';
        Math.random = seededRandom(seed0 + 5);
        hm = ai.makeHuman(look);
      } catch (e) { hm = null; console.warn('[net] makeHuman failed', e); }
      Math.random = orig;
      if (hm && hm.mesh) av = { mesh: hm.mesh, rig: hm.rig, look: look, ph: 0, state: 'walk', mode: 0, alive: true, isCop: false, fallback: false };
    }
    if (!av) {
      var g = new THREE.Group(), mat = new THREE.MeshLambertMaterial({ color: p.color });
      var body = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 1.35, 8), mat); body.position.y = 0.68; g.add(body);
      var head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), new THREE.MeshLambertMaterial({ color: 0xe0ac80 })); head.position.y = 1.55; g.add(head);
      av = { mesh: g, rig: null, look: null, ph: 0, state: 'walk', mode: 0, alive: true, isCop: false, fallback: true };
    }
    av.mesh.frustumCulled = false;
    if (G.scene) G.scene.add(av.mesh);
    return av;
  }
  function disposeObj(o) {
    if (!o) return;
    if (o.parent) o.parent.remove(o);
    if (o.geometry && o.geometry.dispose) { try { o.geometry.dispose(); } catch (e) {} }
    if (o.children) for (var i = 0; i < o.children.length; i++) disposeObj(o.children[i]);
  }
  function removeVisuals(p) {
    if (p._av) { disposeObj(p._av.mesh); p._av = null; }
    if (p._ghost) { try { p._ghost.dispose(); } catch (e) { disposeObj(p._ghost.mesh); } p._ghost = null; p._ghostKey = ''; }
  }
  function removePlayer(id) {
    var p = players[id]; if (!p) return null;
    removeVisuals(p); delete players[id];
    var i = plist.indexOf(p); if (i >= 0) plist.splice(i, 1);
    return p;
  }
  function clearAll() {
    for (var i = plist.length - 1; i >= 0; i--) removeVisuals(plist[i]);
    plist.length = 0;
    for (var k in players) if (players.hasOwnProperty(k)) delete players[k];
    for (var j = 0; j < tracers.length; j++) tracers[j].visible = false;
  }

  // ---------- interpolation ----------
  // writes p.pos / p.yaw for render time rt, returns instantaneous speed
  function sample(p, rt, dt) {
    var n = p._n; if (n === 0) return 0;
    var base = p._head - n + BUF, i0, i1, a, spd = 0, x, y, z, yaw;
    var oldest = base % BUF, newest = (base + n - 1) % BUF;
    if (n === 1 || rt <= p._T[oldest]) {
      x = p._X[oldest]; y = p._Y[oldest]; z = p._Z[oldest]; yaw = p._W[oldest];
    } else if (rt >= p._T[newest]) {
      var pv = (base + n - 2) % BUF, dtt = p._T[newest] - p._T[pv];
      x = p._X[newest]; y = p._Y[newest]; z = p._Z[newest]; yaw = p._W[newest];
      if (dtt > 1e-3) {
        var ex = min(rt - p._T[newest], 0.25), vx = (p._X[newest] - p._X[pv]) / dtt, vz = (p._Z[newest] - p._Z[pv]) / dtt, vy = (p._Y[newest] - p._Y[pv]) / dtt;
        var damp = 1 - ex * 2; if (damp < 0.3) damp = 0.3;
        x += vx * ex * damp; z += vz * ex * damp; y += vy * ex * damp * 0.5;
        spd = sqrt(vx * vx + vz * vz) * damp;
      }
    } else {
      i0 = oldest;
      for (var k = 0; k < n - 1; k++) {
        var ia = (base + k) % BUF, ib = (base + k + 1) % BUF;
        if (rt >= p._T[ia] && rt <= p._T[ib]) { i0 = ia; i1 = ib; break; }
      }
      if (i1 === undefined) i1 = newest;
      var span = p._T[i1] - p._T[i0];
      a = span > 1e-4 ? (rt - p._T[i0]) / span : 1;
      x = p._X[i0] + (p._X[i1] - p._X[i0]) * a; y = p._Y[i0] + (p._Y[i1] - p._Y[i0]) * a; z = p._Z[i0] + (p._Z[i1] - p._Z[i0]) * a;
      yaw = p._W[i0] + wrap(p._W[i1] - p._W[i0]) * a;
      if (span > 1e-4) { var sx = (p._X[i1] - p._X[i0]) / span, sz = (p._Z[i1] - p._Z[i0]) / span; spd = sqrt(sx * sx + sz * sz); }
    }
    if (p._pinit) { p.yaw += wrap(yaw - p.yaw) * min(1, dt * 18); } else { p.yaw = yaw; p._pinit = true; }
    p.pos.set(x, y, z);
    return spd;
  }

  // ---------- per-player update ----------
  function updatePlayer(p, dt, rt, now, lp, lowQ, shadowsOn) {
    var spd = sample(p, rt, dt);
    p._spd += (spd - p._spd) * min(1, dt * 10);
    var dx = p.pos.x - lp.x, dz = p.pos.z - lp.z, dy = p.pos.y - lp.y;
    p.dist = sqrt(dx * dx + dz * dz + dy * dy * 0.25);
    if (!p._has) return;
    var stale = (now - p._seen) > STALE_S;
    var dead = p.an === 5 || p.hp <= 0;
    if (dead) { if (!p._deadAt) p._deadAt = now; } else p._deadAt = 0;
    var showBody = !stale && !(dead && now - p._deadAt > DEAD_SHOW);
    var inVeh = !!p.veh && !dead;

    // ghost vehicle
    if (inVeh && showBody) {
      var vk = p.veh.ty + ':' + p.veh.c;
      if (!p._ghost || p._ghostKey !== vk) {
        if (p._ghost) { try { p._ghost.dispose(); } catch (e) {} p._ghost = null; }
        if (G.vehicle && G.vehicle.createVisual) {
          try { p._ghost = G.vehicle.createVisual(p.veh.ty, p.veh.c || p.color); } catch (e) { console.warn('[net] createVisual', e); p._ghost = null; }
        }
        if (!p._ghost) { // minimal box so the driver is still visible
          var bm = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4.2), new THREE.MeshLambertMaterial({ color: p.veh.c || p.color })); bm.position.y = 0.6;
          var bg = new THREE.Group(); bg.add(bm);
          p._ghost = { mesh: bg, update: function () {}, dispose: function () { disposeObj(bg); }, setShadows: function () {} };
        }
        p._ghostKey = vk; p._ghostAdded = false;
        p._sh = false;
      }
      var gh = p._ghost;
      if (!p._ghostAdded && G.scene) { G.scene.add(gh.mesh); p._ghostAdded = true; }
      gh.mesh.visible = true;
      gh.mesh.position.set(p.pos.x, p.pos.y, p.pos.z);
      gh.mesh.rotation.y = p.yaw;
      if (p.dist < 120) {
        gh.update(dt, { speed: p._vsp, steer: p._vst, lean: p._vln });
        var wantSh = shadowsOn && p.dist < 40;
        if (wantSh !== p._sh && gh.setShadows) { gh.setShadows(wantSh); p._sh = wantSh; }
      }
    } else if (p._ghost) {
      p._ghost.mesh.visible = false;
    }

    // human avatar
    var av = p._av;
    if (showBody && !inVeh) {
      if (!av) { av = p._av = buildAvatar(p); p._avSh = false; }
      var m = av.mesh;
      m.visible = true;
      m.position.set(p.pos.x, p.pos.y, p.pos.z);
      m.rotation.y = p.yaw;
      if (p.dist < 90) {
        if (dead) {
          m.rotation.x += (-1.5 - m.rotation.x) * min(1, dt * 8); m.position.y += 0.18;
          if (av.rig) av.rig.root.position.y += (0 - av.rig.root.position.y) * min(1, dt * 8);
        } else {
          p._aimT = max(0, p._aimT - dt);
          if (p.sw) {
            m.rotation.x += (1.15 - m.rotation.x) * min(1, dt * 8); m.position.y -= 0.55;
            av.state = 'walk'; if (av.rig) av.look && poseSwim(av, dt);
          } else {
            m.rotation.x += (0 - m.rotation.x) * min(1, dt * 10);
            av.state = (p.an === 4 || p._aimT > 0) ? 'hostile' : 'walk';
            if (G.ai && G.ai.poseHuman && av.rig) G.ai.poseHuman(av, dt, p._spd > 0.25 ? p._spd : (p.an >= 1 && p._spd > 0.05 ? p._spd : 0));
          }
        }
        var wsh = shadowsOn && p.dist < 40 && !lowQ;
        if (wsh !== p._avSh) { m.castShadow = wsh; p._avSh = wsh; }
      }
    } else if (av) {
      av.mesh.visible = false;
    }
  }
  function poseSwim(av, dt) {
    if (G.ai && G.ai.poseHuman) G.ai.poseHuman(av, dt, 1.8);
  }

  // ---------- tracers (remote gunfire) ----------
  function initTracers() {
    if (tracers.length || !G.scene) return;
    tracerGeo = new THREE.BufferGeometry();
    tracerGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    tracerMat = new THREE.LineBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.8 });
    for (var i = 0; i < 10; i++) {
      var ln = new THREE.Line(new THREE.BufferGeometry(), tracerMat);
      ln.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      ln.frustumCulled = false; ln.visible = false; ln._life = 0; ln.renderOrder = 5;
      G.scene.add(ln); tracers.push(ln);
    }
  }
  var tracerIx = 0;
  function addTracer(p, d, len) {
    if (!tracers.length) return;
    var ln = tracers[tracerIx++ % tracers.length], a = ln.geometry.attributes.position.array;
    a[0] = p[0]; a[1] = p[1]; a[2] = p[2];
    a[3] = p[0] + d[0] * len; a[4] = p[1] + d[1] * len; a[5] = p[2] + d[2] * len;
    ln.geometry.attributes.position.needsUpdate = true; ln.visible = true; ln._life = 0.07;
  }

  // ---------- combat ----------
  function rayWall(o, d, range) {
    var w = G.world, c = w && w.colliders; if (!c) return range;
    var best = range;
    for (var i = 0; i < c.length; i++) {
      var b = c[i];
      var t0 = 0, t1 = best, ok = true, lo, hi, tmp;
      // x slab
      if (abs(d.x) < 1e-8) { if (o.x < b.minX || o.x > b.maxX) continue; }
      else { lo = (b.minX - o.x) / d.x; hi = (b.maxX - o.x) / d.x; if (lo > hi) { tmp = lo; lo = hi; hi = tmp; } if (lo > t0) t0 = lo; if (hi < t1) t1 = hi; if (t0 > t1) continue; }
      if (abs(d.z) < 1e-8) { if (o.z < b.minZ || o.z > b.maxZ) continue; }
      else { lo = (b.minZ - o.z) / d.z; hi = (b.maxZ - o.z) / d.z; if (lo > hi) { tmp = lo; lo = hi; hi = tmp; } if (lo > t0) t0 = lo; if (hi < t1) t1 = hi; if (t0 > t1) continue; }
      var h = b.h === undefined ? 30 : b.h;
      if (abs(d.y) < 1e-8) { if (o.y < 0 || o.y > h) continue; }
      else { lo = (0 - o.y) / d.y; hi = (h - o.y) / d.y; if (lo > hi) { tmp = lo; lo = hi; hi = tmp; } if (lo > t0) t0 = lo; if (hi < t1) t1 = hi; if (t0 > t1) continue; }
      if (t0 > 0.05 && t0 < best) best = t0;
    }
    return best;
  }
  // ray (o, d unit, range) vs vertical capsule at feet (x,y,z): returns t or -1; sets hitY
  var hitY = 0;
  function rayCapsule(o, d, range, x, y, z, rad, h) {
    var wx = o.x - x, wy = o.y - y, wz = o.z - z;
    var b = d.y, dd = d.x * wx + d.y * wy + d.z * wz, e = wy;
    var den = 1 - b * b, sc, tc;
    if (den < 1e-6) { tc = clamp(e, 0, h); sc = 0; }
    else { sc = (b * e - dd) / den; tc = clamp(e + sc * b, 0, h); }
    for (var it = 0; it < 2; it++) { sc = clamp(b * tc - dd, 0, range); tc = clamp(e + sc * b, 0, h); }
    var qx = wx + d.x * sc, qy = wy + d.y * sc - tc, qz = wz + d.z * sc;
    if (qx * qx + qy * qy + qz * qz <= rad * rad) { hitY = y + tc; return sc; }
    return -1;
  }
  function raySphere(o, d, range, cx, cy, cz, rad) {
    var wx = cx - o.x, wy = cy - o.y, wz = cz - o.z, tc = wx * d.x + wy * d.y + wz * d.z;
    if (tc < 0 || tc > range + rad) return -1;
    var q = wx * wx + wy * wy + wz * wz - tc * tc;
    if (q > rad * rad) return -1;
    hitY = cy; return max(0, tc - sqrt(rad * rad - q));
  }
  function targetAlive(p) { return p._has && !p._hidden && p.an !== 5 && p.hp > 0 && (p._av ? p._av.mesh.visible : (p._ghost && p._ghost.mesh.visible)); }

  var dmgAcc = {};
  function resolveShot(ev) {
    var wid = ev.weapon || 'pistol';
    var def = WDMG[wid] || WDMG.pistol;
    if (G.player && G.player.weapons) {
      for (var i = 0; i < G.player.weapons.length; i++) { var w = G.player.weapons[i]; if (w.id === wid) { def = { dmg: w.dmg, pellets: w.pellets || 1, spread: w.spread || 0 }; break; } }
    }
    if (!ev.dir) return;
    tD.copy(ev.dir).normalize();
    var cam = G.camera, st = G.state.player;
    if (cam && st) {
      var t0 = clamp((st.pos.x - cam.position.x) * tD.x + (st.pos.y + 1.5 - cam.position.y) * tD.y + (st.pos.z - cam.position.z) * tD.z, 0, 30);
      tO.copy(cam.position).addScaledVector(tD, t0);
    } else tO.copy(ev.pos);
    var range = wid === 'shotgun' ? 60 : 160;
    var pellets = max(1, def.pellets | 0), cap = pellets > 1 ? 45 : 100; // 100 = relay's per-hit ceiling (room.js drops anything above)
    var bx = tD.x, by = tD.y, bz = tD.z;
    if (pellets > 1) { tR.set(bz, 0, -bx).normalize(); tU.set(by * tR.z - bz * tR.y, bz * tR.x - bx * tR.z, bx * tR.y - by * tR.x); }
    var any = false, key;
    for (key in dmgAcc) delete dmgAcc[key];
    for (var pi = 0; pi < pellets; pi++) {
      if (pellets > 1) {
        tD.set(bx, by, bz).addScaledVector(tR, (Math.random() - 0.5) * 2 * def.spread).addScaledVector(tU, (Math.random() - 0.5) * 2 * def.spread).normalize();
      }
      var wall = rayWall(tO, tD, range), bestT = wall, best = null, bestHead = false;
      for (var j = 0; j < plist.length; j++) {
        var p = plist[j]; if (!targetAlive(p)) continue;
        var t;
        if (p.veh) t = raySphere(tO, tD, bestT, p.pos.x, p.pos.y + 1, p.pos.z, 2);
        else t = rayCapsule(tO, tD, bestT, p.pos.x, p.pos.y, p.pos.z, 0.5, 1.8);
        if (t >= 0 && t < bestT) { bestT = t; best = p; bestHead = !p.veh && hitY - p.pos.y > 1.55; }
      }
      if (best) {
        var dm = def.dmg * (bestHead ? 2 : 1) * (best.veh ? 0.5 : 1);
        dmgAcc[best.id] = (dmgAcc[best.id] || 0) + dm; any = true;
      }
    }
    if (!any) return;
    for (key in dmgAcc) {
      var amt = Math.round(min(cap, dmgAcc[key]));
      if (amt > 0) sendRaw({ t: 'hit', to: key | 0, dmg: amt, wp: wid });
    }
  }
  function meleeCheck() {
    var st = G.state.player, fx = sin(st.yaw), fz = cos(st.yaw), sent = false;
    for (var j = 0; j < plist.length; j++) {
      var p = plist[j]; if (!targetAlive(p) || p.veh) continue;
      var dx = p.pos.x - st.pos.x, dz = p.pos.z - st.pos.z, d = sqrt(dx * dx + dz * dz);
      if (d > 2.3 || abs(p.pos.y - st.pos.y) > 1.6) continue;
      if (d > 0.5 && (dx * fx + dz * fz) / d < 0.35) continue;
      sendRaw({ t: 'hit', to: p.id, dmg: 18, wp: 'fists' }); sent = true;
    }
    return sent;
  }
  function ramCheck(dt, lp) {
    var st = G.state.player; if (!st.alive) return;
    for (var j = 0; j < plist.length; j++) {
      var p = plist[j];
      if (p._ramCd > 0) p._ramCd -= dt;
      if (!p.veh || !p._ghost || !p._ghost.mesh.visible || p.an === 5 || p._ramCd > 0) continue;
      var sp = abs(p.veh.sp); if (sp <= 8) continue;
      var dx = p.pos.x - lp.x, dz = p.pos.z - lp.z, dy = p.pos.y - lp.y;
      var rr = st.vehicle ? 2.8 : 2.0;
      if (dx * dx + dz * dz > rr * rr || abs(dy) > 2.5) continue;
      p._ramCd = 0.9;
      var dmg = clamp((sp - 6) * 3.5, 6, 90) * (st.vehicle ? 0.35 : 1);
      lastAtk.id = p.id; lastAtk.t = clock; lastAtk.wp = 'vehicle';
      sendRaw({ t: 'hit', to: myId, dmg: Math.round(dmg), wp: 'vehicle', by: p.id });
    }
  }

  // ---------- local state -> server ----------
  function buildState() {
    var st = G.state.player, P = G.player, v = st.vehicle, o;
    var dead = st.alive === false || (P && P.dead);
    var wp = (P && P.weapon && P.weapon.id) || 'pistol';
    if (v && v.pos) {
      var vsp = num(v.speed);
      o = {
        t: 's', p: [r2(v.pos.x), r2(v.pos.y || 0), r2(v.pos.z)], yaw: r2(num(v.yaw)), an: dead ? 5 : 0, wp: wp, hp: Math.round(clamp(num(st.hp, 100), 0, 100)),
        veh: { ty: v.type || 'sedan', c: (v.color | 0) || 0xcc2222, y: r2(num(v.yaw)), sp: r2(vsp), ln: r2(num(v.lean)), st: r2(clamp(num(v.steerSm !== undefined ? v.steerSm : (v.control && v.control.steer)), -1, 1)) },
        sw: false
      };
    } else {
      var an = 0;
      if (dead) an = 5;
      else if (P && P.swimming) an = 3;
      else if (P && P.aiming) an = 4;
      else if (locSpeed > 5) an = 2;
      else if (locSpeed > 0.4) an = 1;
      var np = st.netPos || null; // v8.1: while inside an interior, others see us standing at the door
      o = { t: 's', p: np ? [r2(np.x), r2(st.pos.y), r2(np.z)] : [r2(st.pos.x), r2(st.pos.y), r2(st.pos.z)], yaw: r2(np && np.yaw != null ? np.yaw : st.yaw), an: an, wp: wp, hp: Math.round(clamp(num(st.hp, 100), 0, 100)), veh: null, sw: !!(P && P.swimming) };
    }
    return o;
  }

  // ---------- socket handlers ----------
  function onMessage(ev) {
    var m; lastRx = Date.now();
    try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    try { handle(m); } catch (e) { console.error('[net] message error', e); }
  }
  function handle(m) {
    var t = nowS(), i, p;
    switch (m.t) {
      case 'welcome':
        myId = m.id | 0; S.id = myId; me.id = myId; me.name = myName; S.name = S.name || myName;
        if (m.players) for (i = 0; i < m.players.length; i++) { if ((m.players[i].id | 0) !== myId) makePlayer(m.players[i]); else { me.k = m.players[i].k | 0; me.d = m.players[i].d | 0; if (m.players[i].name) { S.name = m.players[i].name; me.name = S.name; } } }
        if (m.env) applyEnv(m.env, true);
        setCount();
        if (connTimer) { clearTimeout(connTimer); connTimer = null; }
        if (roomRole) S.room = { code: roomCode, role: roomRole, count: S.count };
        setStatus('online', '');
        startPing();
        if (roomRole) {
          emit('netRoom', { code: roomCode, role: roomRole });
          var pr = pendingRoom; pendingRoom = null;
          if (pr) pr.resolve({ code: roomCode, role: roomRole });
        }
        break;
      case 'join':
        if (m.player && (m.player.id | 0) !== myId) { p = makePlayer(m.player); setCount(); emit('netJoin', { player: p }); }
        break;
      case 'leave':
        p = removePlayer(m.id | 0); setCount();
        if (p) emit('netLeave', { player: p });
        break;
      case 'st':
        if (m.n) for (i = 0; i < m.n.length; i++) {
          var s = m.n[i]; if (!s || (s.id | 0) === myId) continue;
          p = players[s.id | 0] || makePlayer({ id: s.id | 0, name: 'P' + (s.id | 0) });
          applyState(p, s, t);
        }
        setCount();
        break;
      case 'chat':
        emit('netChat', { id: m.id | 0, name: String(m.name === undefined ? '' : m.name).slice(0, 24), text: String(m.text || '').slice(0, 200) });
        break;
      case 'shoot':
        if (m.p && m.d && (m.id | 0) !== myId) {
          var rp = players[m.id | 0];
          if (rp) rp._aimT = 1.2;
          var pp = [num(m.p[0]), num(m.p[1]), num(m.p[2])], dd = [num(m.d[0]), num(m.d[1]), num(m.d[2], 1)];
          initTracers(); addTracer(pp, dd, 60);
          emit('shoot', { pos: new V3(pp[0], pp[1], pp[2]), dir: new V3(dd[0], dd[1], dd[2]), weapon: String(m.wp || 'pistol'), fromAI: true, fromNet: true });
        }
        break;
      case 'hit':
        var dmg = clamp(num(m.dmg), 0, 100);
        if (dmg > 0 && G.state.running) {
          lastAtk.id = m.from | 0; lastAtk.t = clock; lastAtk.wp = String(m.wp || '');
          if (G.damagePlayer) G.damagePlayer(dmg, 'net');
        }
        break;
      case 'kill':
        emit('netKill', { killer: m.killer | 0, victim: m.victim | 0, kn: String(m.kn === undefined ? '' : m.kn), vn: String(m.vn === undefined ? '' : m.vn), wp: String(m.wp || '') });
        break;
      case 'score':
        if (m.list) {
          scoreList = m.list;
          for (i = 0; i < m.list.length; i++) {
            var e = m.list[i], id = e.id | 0;
            if (id === myId) { me.k = e.k | 0; me.d = e.d | 0; me.ping = e.ping | 0; me.name = e.name || me.name; }
            else if (players[id]) { players[id].k = e.k | 0; players[id].d = e.d | 0; players[id].ping = e.ping | 0; if (e.name) players[id].name = e.name; }
          }
          emit('netScore', { list: getScores() });
        }
        break;
      case 'env': applyEnv(m, false); break;
      case 'pong': { var pg = Date.now() - num(m.ts); if (pg >= 0 && pg < 60000) { S.ping = pg; me.ping = pg; } break; }
      case 'err': S.error = errZh(m.msg); S._srvErr = true; break;
    }
  }
  function applyEnv(e, snap) {
    if (roomRole === 'host') return;   // the host IS the clock; never ease toward our own (stale) echo
    if (e.tod !== undefined && isFinite(+e.tod)) { envTod = ((+e.tod % 1) + 1) % 1; if (snap) { G.state.timeOfDay = envTod; } }
    if (e.rain !== undefined && isFinite(+e.rain)) { envRain = clamp(+e.rain, 0, 1); if (snap) setRainNow(envRain); }
  }
  function setRainNow(x) {
    if (G.world && G.world.setRain) G.world.setRain(x);
    else if (G.state.weather) G.state.weather.rain = x;
  }
  function startPing() {
    if (pingTimer) clearInterval(pingTimer);
    lastRx = Date.now();
    pingTimer = setInterval(function () {
      sendRaw({ t: 'ping', ts: Date.now(), ms: S.ping | 0 });
      // dead-peer watchdog: the host/server sends env every 3 s, so 15 s of silence means the link is gone
      if (roomRole !== 'host' && ws && Date.now() - lastRx > 15000) { var dead = ws; try { dead.close(); } catch (e) {} }
    }, 3000);
    sendRaw({ t: 'ping', ts: Date.now(), ms: S.ping | 0 });
  }

  var Z = {
    notFound: '找不到這個房間，請確認房號', full: '房間已滿（最多 8 人）', broker: '無法連上配對服務，請檢查網路',
    timeout: '連線逾時，雙方網路可能無法直連（可改用同一個 Wi-Fi 或手機熱點）', hostClosed: '房主已關閉房間', lost: '與房主的連線中斷',
    unsupported: '這個瀏覽器不支援多人連線', badCode: '房號格式不正確'
  };
  function errZh(msg) {
    msg = String(msg === undefined || msg === null ? '' : msg);
    if (/full/i.test(msg)) return roomRole ? Z.full : '伺服器已滿（最多 8 人）';
    if (/bad name/i.test(msg)) return '名稱無效，請換一個名字';
    if (/room closed/i.test(msg)) return Z.hostClosed;
    return msg || '伺服器發生錯誤';
  }
  function mkErr(msg) { var e = new Error(msg); e.zh = msg; return e; }
  function rejectPending(msg) { var p = pendingRoom; pendingRoom = null; if (p) p.reject(mkErr(msg || '已取消')); }
  // host: tell guests the room is gone, stop the relay tick, close the broker registration (idempotent)
  function closeRoom() {
    var rh = roomHandle, rl = relay; roomHandle = null; relay = null;
    if (rh) { try { rh.close(); } catch (e) {} }
    else if (rl) { try { rl.shutdown('room closed'); } catch (e) {} }
    if (rl) { try { rl.stop(); } catch (e) {} }
  }

  function cleanup(status, err) {
    if (connTimer) { clearTimeout(connTimer); connTimer = null; }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (joinCancel) { var jc = joinCancel; joinCancel = null; try { jc(); } catch (e) {} }
    closeRoom();
    clearAll();
    myId = 0; envTod = null; envRain = null; scoreList = []; me.k = me.d = me.ping = 0; me.id = 0;
    lastAtk.id = 0; lastAtk.t = -99;
    S.id = 0; S.ping = 0; S.count = 0; S.connected = false; S.room = null;
    var hadRoom = roomRole; roomRole = ''; roomCode = '';
    setStatus(status, err);
    if (status !== 'online') rejectPending(err || (status === 'offline' ? '已取消' : (hadRoom ? Z.lost : '連線失敗')));
  }

  function resetConn() {
    if (ws) { var old = ws; ws = null; wsGen++; try { old.close(); } catch (e) {} }
    wsGen++;
  }
  function cleanName(name) { return String(name || '玩家').replace(/[\x00-\x1f<>]/g, '').trim().slice(0, 16) || '玩家'; }

  // wire a WebSocket-like transport (real WebSocket, room data channel or host loopback) into the client
  function attach(sock, gen, timeoutMs, timeoutMsg) {
    ws = sock; S._srvErr = false; lastRx = Date.now();
    connTimer = setTimeout(function () {
      if (gen !== wsGen || S.status !== 'connecting') return;
      var s = ws; ws = null; wsGen++;
      try { s.close(); } catch (e) {}
      cleanup('error', timeoutMsg);
    }, timeoutMs);
    function sendJoin() { sendRaw({ t: 'join', name: myName, ch: chId(), outfit: outfitSeed(), v: 1 }); }
    sock.onopen = function () { if (gen !== wsGen) return; sendJoin(); };
    sock.onmessage = function (ev) { if (gen === wsGen) onMessage(ev); };
    sock.onerror = function () { /* details arrive via onclose */ };
    sock.onclose = function () {
      if (gen !== wsGen) return;
      var was = S.status, srv = S._srvErr ? S.error : '';
      ws = null; wsGen++;
      if (roomRole) cleanup('error', srv || (roomRole === 'host' ? '房間已中斷' : Z.lost));
      else if (was === 'connecting') cleanup('error', srv ? ('伺服器拒絕：' + srv) : ('無法連線到伺服器（' + S.url + '）'));
      else if (was === 'online') cleanup('error', srv || '連線中斷');
      else cleanup(was === 'error' ? 'error' : 'offline', S.error);
    };
    if (sock.readyState === 1) sendJoin();
  }

  // ---------- public API ----------
  function connect(urlOrHost, name) {
    if (!S) return;
    resetConn();
    var gen = wsGen;
    var url = wsUrl(urlOrHost);
    myName = cleanName(name);
    cleanup('connecting', '');
    S.url = url; S.name = myName; S.error = '';
    var sock;
    try {
      var WS = (typeof WebSocket !== 'undefined') ? WebSocket : (window.WebSocket || null);
      if (!WS) throw new Error('no WebSocket');
      sock = new WS(url);
    } catch (e) {
      cleanup('error', '網址無效，或這個瀏覽器不支援 WebSocket');
      return;
    }
    attach(sock, gen, 9000, '連線逾時（' + url + '）');
  }

  // Host a room: this browser runs the RoomRelay; guests connect through WebRTC (js/room.js). -> Promise<{code}>
  function hostRoom(name) {
    return new Promise(function (resolve, reject) {
      if (!S) { reject(mkErr(Z.unsupported)); return; }
      resetConn();
      var gen = wsGen;
      myName = cleanName(name);
      cleanup('connecting', '');
      S.url = ''; S.name = myName; S.error = '';
      pendingRoom = { resolve: resolve, reject: reject };
      var R = G.room;
      if (!R || !R.host || !R.RoomRelay || !(R.supported ? R.supported() : false)) { cleanup('error', Z.unsupported); return; }
      roomRole = 'host';
      var rl = relay = new R.RoomRelay({
        max: 8,
        getEnv: function () { var st = G.state || {}; return { tod: st.timeOfDay, rain: (st.weather && st.weather.rain) || 0 }; }
      });
      R.host(rl).then(function (h) {
        if (gen !== wsGen) { try { h.close(); } catch (e) {} return; }
        roomHandle = h; roomCode = h.code;
        var tr = rl.loopback();      // host's own player: id 1, joined before any guest is accepted
        attach(tr, gen, 9000, '建立房間逾時');
        h.start();
        rl.start();
      }, function (e) {
        if (gen !== wsGen) return;
        cleanup('error', (e && (e.zh || e.message)) || Z.broker);
      });
    });
  }

  // Join a room by code. -> Promise<{code, role}>; rejects with a Chinese message (also in Game.state.net.error)
  function joinRoom(code, name) {
    return new Promise(function (resolve, reject) {
      if (!S) { reject(mkErr(Z.unsupported)); return; }
      resetConn();
      var gen = wsGen;
      myName = cleanName(name);
      cleanup('connecting', '');
      S.url = ''; S.name = myName; S.error = '';
      pendingRoom = { resolve: resolve, reject: reject };
      var R = G.room;
      if (!R || !R.join || !(R.supported ? R.supported() : false)) { cleanup('error', Z.unsupported); return; }
      var norm = R.normalizeCode(code);
      if (!norm) { cleanup('error', Z.badCode); return; }
      roomRole = 'guest'; roomCode = norm;
      var pr = R.join(norm);
      joinCancel = function () { if (pr.cancel) pr.cancel(); };
      pr.then(function (tr) {
        if (gen !== wsGen) { try { tr.close(); } catch (e) {} return; }
        joinCancel = null;
        attach(tr, gen, 9000, Z.timeout);
      }, function (e) {
        if (gen !== wsGen) return;
        joinCancel = null;
        cleanup('error', (e && (e.zh || e.message)) || Z.timeout);
      });
    });
  }

  function disconnect() {
    if (!S) return;
    closeRoom();                       // guests get '房主已關閉房間' before our own loopback goes away
    var s = ws; ws = null; wsGen++;
    if (s) { try { s.close(); } catch (e) {} }
    var was = S.status;
    cleanup('offline', '');
    return was;
  }
  function sendChat(text) {
    text = String(text || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 120);
    if (!text || !S || S.status !== 'online') return false;
    return sendRaw({ t: 'chat', text: text });
  }
  function getScores() {
    var out = [], i, seen = {};
    for (i = 0; i < scoreList.length; i++) { var e = scoreList[i]; seen[e.id | 0] = 1; out.push({ id: e.id | 0, name: e.name, k: e.k | 0, d: e.d | 0, ping: e.ping | 0, me: (e.id | 0) === myId }); }
    if (!seen[myId] && myId) out.push({ id: myId, name: me.name, k: me.k, d: me.d, ping: me.ping, me: true });
    for (i = 0; i < plist.length; i++) if (!seen[plist[i].id]) out.push({ id: plist[i].id, name: plist[i].name, k: plist[i].k, d: plist[i].d, ping: plist[i].ping, me: false });
    out.sort(function (a, b) { return (b.k - a.k) || (a.d - b.d) || (a.id - b.id); });
    return out;
  }

  var net = {
    connect: connect, disconnect: disconnect, hostRoom: hostRoom, joinRoom: joinRoom, leaveRoom: disconnect,
    roomCode: function () { return S && S.room ? S.room.code : ''; }, isHost: function () { return roomRole === 'host'; }, sendChat: sendChat, getScores: getScores, defaultUrl: defaultUrl, colorOf: colorOf,
    players: players
  };
  Object.defineProperty(net, 'id', { get: function () { return myId; }, enumerable: true });
  Object.defineProperty(net, 'connected', { get: function () { return !!S && S.status === 'online'; }, enumerable: true });
  Object.defineProperty(net, 'list', { get: function () { return plist; }, enumerable: true });
  G.net = net;
  G.state.net = G.state.net || {};
  S = G.state.net;
  S.status = 'offline'; S.url = ''; S.id = 0; S.name = ''; S.ping = 0; S.count = 0; S.error = ''; S.connected = false; S.room = null;

  function hookEvents() {
    if (hooked || !G.on) return; hooked = true;
    G.on('shoot', function (d) {
      if (!d || d.fromAI || d.fromNet || d.source || S.status !== 'online') return;
      if (d.pos && d.dir) {
        sendRaw({ t: 'shoot', p: [r2(d.pos.x), r2(d.pos.y), r2(d.pos.z)], d: [r2(d.dir.x), r2(d.dir.y), r2(d.dir.z)], wp: d.weapon || 'pistol' });
        try { resolveShot(d); } catch (e) { console.error('[net] resolveShot', e); }
      }
    });
    G.on('playerDied', function () {
      if (S.status !== 'online') return;
      var by = (clock - lastAtk.t < 6 && lastAtk.id) ? lastAtk.id : null;
      sendRaw({ t: 'died', by: by, wp: by ? lastAtk.wp : '' });
      lastAtk.id = 0; lastAtk.t = -99;
    });
  }

  function init(game) {
    G = game || G;
    hookEvents();
    window.addEventListener && window.addEventListener('beforeunload', function () { closeRoom(); if (ws) { try { ws.close(); } catch (e) {} } });
  }

  function update(dt, game) {
    if (!S || S.status !== 'online') return;
    var st = G.state, pst = st.player, rawDt = st.rawDt > 0 ? st.rawDt : dt;
    clock += rawDt;
    var now = nowS(), rt = now - DELAY;
    var lp = pst.vehicle && pst.vehicle.pos ? pst.vehicle.pos : pst.pos;

    // local speed (for 'an')
    if (!prevInit) { prevSpeedX = pst.pos.x; prevSpeedZ = pst.pos.z; prevInit = true; }
    if (rawDt > 0) {
      var mx = pst.pos.x - prevSpeedX, mz = pst.pos.z - prevSpeedZ, inst = sqrt(mx * mx + mz * mz) / rawDt;
      if (inst > 60) inst = 0;
      locSpeed += (inst - locSpeed) * min(1, rawDt * 8);
    }
    prevSpeedX = pst.pos.x; prevSpeedZ = pst.pos.z;

    // remote players
    var lowQ = G.settings && G.settings.quality === 'low', shOn = !G.settings || G.settings.shadows !== false;
    for (var i = 0; i < plist.length; i++) updatePlayer(plist[i], rawDt, rt, now, lp, lowQ, shOn);
    for (var j = 0; j < tracers.length; j++) { var tr = tracers[j]; if (tr.visible) { tr._life -= rawDt; if (tr._life <= 0) tr.visible = false; } }

    if (st.running) {
      // melee vs remote players
      if (meleeCd > 0) meleeCd -= rawDt;
      var P = G.player, inp = G.input;
      if (meleeCd <= 0 && P && P.weapon && P.weapon.id === 'fists' && inp && inp.mouseDown && pst.alive !== false && !pst.vehicle && !st.paused && !st.chatOpen && !P.swimming && plist.length) {
        meleeCd = 0.4; meleeCheck();
      }
      if (plist.length && pst.alive !== false) ramCheck(rawDt, lp);

      // state send
      sendT -= rawDt;
      if (sendT <= 0) {
        sendT = SEND_DT;
        sendRaw(buildState());
      }
    }

    // env easing
    if (envTod !== null) {
      var diff = envTod - st.timeOfDay; diff -= Math.round(diff);
      st.timeOfDay = (((st.timeOfDay + diff * min(1, rawDt * 1.2)) % 1) + 1) % 1;
    }
    if (envRain !== null) {
      rainT -= rawDt;
      if (rainT <= 0) {
        rainT = 0.5;
        var cur = (st.weather && st.weather.rain) || 0, dr = envRain - cur;
        if (abs(dr) > 0.004) setRainNow(abs(dr) < 0.03 ? envRain : cur + dr * 0.3);
      }
    }
  }

  G.modules.net = { init: init, update: update };
})();
