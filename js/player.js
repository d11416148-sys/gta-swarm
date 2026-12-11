(function () {
  'use strict';
  // v8 "Arms" Player: two protagonists (Luna / Jace) with layered, textured, outfit-driven bodies,
  // 14 new weapons (melee / guns / launchers / flamer / throwables), try-on outfit API, swimming, weapon wheel,
  // character switch (C) with sky swoop, vaulting, ragdoll-ish death.
  var G = window.Game;
  if (!G) { console.warn('player.js: Game missing'); return; }

  var PI = Math.PI, TAU = Math.PI * 2;
  var V3 = THREE.Vector3;
  var WALK = 5.0, SPRINT = 9.0, JUMP_V = 7.5, GRAV = 24, RADIUS = 0.4;
  var SWIM = 2.4, SWIM_FAST = 3.8;
  var SENS = 0.0022, RANGE = 140, SWITCH_DUR = 1.5, VAULT_MAX_H = 1.35;

  // ---------- weapon definitions ----------
  // slots: 1 近戰, 2 手槍, 3 衝鋒槍, 4 步槍/長槍, 5 重武器, 6 投擲物/道具
  var SLOT_NAMES = ['', '近戰', '手槍', '衝鋒槍', '步槍', '重武器', '投擲物'];
  // ammo pools (reserve rounds outside the magazine). start = initial, cap = max carried, pack = rounds per shop pack
  var AMMO = {
    pistol: { start: 120, cap: 300, pack: 36 }, smg: { start: 210, cap: 480, pack: 60 }, shell: { start: 36, cap: 80, pack: 16 },
    rifle: { start: 0, cap: 360, pack: 60 }, sniper: { start: 0, cap: 50, pack: 10 }, gren: { start: 0, cap: 16, pack: 4 },
    rocket: { start: 0, cap: 8, pack: 2 }, fuel: { start: 0, cap: 400, pack: 100 },
    grenade: { start: 3, cap: 12, pack: 3 }, smoke: { start: 0, cap: 10, pack: 3 }, flash: { start: 0, cap: 10, pack: 3 },
    molotov: { start: 0, cap: 10, pack: 3 }, syringe: { start: 0, cap: 6, pack: 2 }
  };
  var WDEFS = [];
  function wdef(o) {
    var d = { melee: false, kind: 'gun', type: 'pistol', slot: 2, ammoKey: '', clip: 0, max: 0, auto: false, delay: 0.2, reload: 1.2, dmg: 10, vdmg: 10,
      pellets: 1, spread: 0, recoil: 0, shake: 0, mz: -0.3, tracer: 0xffe080, flash: 1, range: 140, price: 0, ammoPrice: 0, reach: 0, arc: 0, swing: 0,
      owned: false, zoom: 0, cls: 'pistol', hp: 0 };
    for (var k in o) d[k] = o[k];
    d.index = WDEFS.length; WDEFS.push(d); return d;
  }
  // original four (ids/behaviour kept)
  wdef({ id: 'fists', name: '拳頭', melee: true, kind: 'melee', type: 'melee', slot: 1, cls: 'fist', owned: true, delay: 0.32, dmg: 18, vdmg: 0, reach: 1.9, arc: 0.9, swing: 0.3 });
  wdef({ id: 'pistol', name: '手槍', type: 'pistol', slot: 2, cls: 'pistol', owned: true, ammoKey: 'pistol', clip: 12, max: 12, delay: 0.2, reload: 1.2, dmg: 25, vdmg: 15, spread: 0.004, recoil: 0.02, shake: 0.10, mz: -0.22, tracer: 0xffe080, flash: 0.9, price: 250, ammoPrice: 60 });
  wdef({ id: 'smg', name: '衝鋒槍', type: 'smg', slot: 3, cls: 'smg', owned: true, ammoKey: 'smg', clip: 30, max: 30, auto: true, delay: 0.075, reload: 1.7, dmg: 14, vdmg: 9, spread: 0.02, recoil: 0.009, shake: 0.07, mz: -0.46, tracer: 0xffd070, flash: 0.75, price: 600, ammoPrice: 120 });
  wdef({ id: 'shotgun', name: '霰彈槍', type: 'shotgun', slot: 4, cls: 'shotgun', owned: true, ammoKey: 'shell', clip: 6, max: 6, delay: 0.95, reload: 2.3, dmg: 14, vdmg: 10, pellets: 6, spread: 0.07, recoil: 0.07, shake: 0.32, mz: -0.72, tracer: 0xffb060, flash: 1.5, range: 70, price: 700, ammoPrice: 100 });
  // v8 melee
  wdef({ id: 'bat', name: '棒球棒', kind: 'melee', melee: true, type: 'melee', slot: 1, cls: 'bat', owned: true, delay: 0.62, dmg: 48, vdmg: 30, reach: 2.5, arc: 1.0, swing: 0.46, price: 120, shake: 0.12 });
  wdef({ id: 'machete', name: '開山刀', kind: 'melee', melee: true, type: 'melee', slot: 1, cls: 'machete', delay: 0.42, dmg: 62, vdmg: 22, reach: 2.2, arc: 1.1, swing: 0.34, price: 180, shake: 0.1 });
  wdef({ id: 'crowbar', name: '撬棍', kind: 'melee', melee: true, type: 'melee', slot: 1, cls: 'crowbar', delay: 0.54, dmg: 52, vdmg: 40, reach: 2.3, arc: 0.8, swing: 0.4, price: 100, shake: 0.12 });
  // v8 guns
  wdef({ id: 'uzi', name: '烏茲衝鋒槍', type: 'smg', slot: 3, cls: 'uzi', ammoKey: 'smg', clip: 32, max: 32, auto: true, delay: 0.052, reload: 1.5, dmg: 11, vdmg: 7, spread: 0.034, recoil: 0.007, shake: 0.06, mz: -0.3, tracer: 0xffd070, flash: 0.7, range: 90, price: 520, ammoPrice: 120 });
  wdef({ id: 'rifle', name: '突擊步槍', type: 'rifle', slot: 4, cls: 'rifle', ammoKey: 'rifle', clip: 30, max: 30, auto: true, delay: 0.088, reload: 2.1, dmg: 24, vdmg: 13, spread: 0.011, recoil: 0.011, shake: 0.1, mz: -0.8, tracer: 0xfff0a0, flash: 1.0, range: 200, price: 1500, ammoPrice: 220 });
  wdef({ id: 'sniper', name: '狙擊槍', type: 'rifle', slot: 4, cls: 'sniper', ammoKey: 'sniper', clip: 5, max: 5, delay: 1.25, reload: 2.8, dmg: 150, vdmg: 70, spread: 0.0, recoil: 0.05, shake: 0.35, mz: -1.0, tracer: 0xffffff, flash: 1.3, range: 420, zoom: 4.2, price: 2800, ammoPrice: 260 });
  // heavy
  wdef({ id: 'glauncher', name: '榴彈發射器', kind: 'launcher', type: 'heavy', slot: 5, cls: 'glauncher', ammoKey: 'gren', clip: 4, max: 4, delay: 0.8, reload: 2.8, dmg: 170, vdmg: 300, spread: 0.0, recoil: 0.05, shake: 0.3, mz: -0.5, flash: 1.2, range: 120, price: 3200, ammoPrice: 400, speed: 30, grav: 9, fuse: 2.6, R: 9 });
  wdef({ id: 'rocket', name: '火箭筒', kind: 'launcher', type: 'heavy', slot: 5, cls: 'rocket', ammoKey: 'rocket', clip: 1, max: 1, delay: 1.0, reload: 2.6, dmg: 260, vdmg: 700, spread: 0.0, recoil: 0.07, shake: 0.5, mz: -0.55, flash: 1.6, range: 220, price: 4500, ammoPrice: 800, speed: 48, grav: 0, fuse: 5, R: 13 });
  wdef({ id: 'flamer', name: '火焰噴射器', kind: 'flame', type: 'heavy', slot: 5, cls: 'flamer', ammoKey: 'fuel', clip: 100, max: 100, auto: true, delay: 0.045, reload: 3.0, dmg: 6, vdmg: 14, spread: 0.07, recoil: 0.0, shake: 0.05, mz: -0.5, flash: 0, range: 11, price: 2600, ammoPrice: 300 });
  // throwables / gadget
  wdef({ id: 'grenade', name: '手榴彈', kind: 'throw', type: 'throw', slot: 6, cls: 'grenade', owned: true, ammoKey: 'grenade', clip: 1, max: 1, delay: 0.9, reload: 0.5, dmg: 170, vdmg: 320, shake: 0.1, price: 80, ammoPrice: 240, fuse: 3.0, R: 8.5 });
  wdef({ id: 'smoke', name: '煙霧彈', kind: 'throw', type: 'throw', slot: 6, cls: 'smoke', ammoKey: 'smoke', clip: 1, max: 1, delay: 0.9, reload: 0.5, dmg: 0, vdmg: 0, shake: 0, price: 40, ammoPrice: 120, fuse: 1.4, R: 7 });
  wdef({ id: 'flashbang', name: '閃光彈', kind: 'throw', type: 'throw', slot: 6, cls: 'flash', ammoKey: 'flash', clip: 1, max: 1, delay: 0.9, reload: 0.5, dmg: 0, vdmg: 0, shake: 0, price: 60, ammoPrice: 180, fuse: 1.6, R: 16 });
  wdef({ id: 'molotov', name: '燃燒瓶', kind: 'throw', type: 'throw', slot: 6, cls: 'molotov', ammoKey: 'molotov', clip: 1, max: 1, delay: 0.9, reload: 0.5, dmg: 0, vdmg: 0, shake: 0, price: 50, ammoPrice: 150, fuse: 6, R: 3.6 });
  wdef({ id: 'syringe', name: '醫療針', kind: 'heal', type: 'gadget', slot: 6, cls: 'syringe', ammoKey: 'syringe', clip: 1, max: 1, delay: 1.4, reload: 0.4, dmg: 0, vdmg: 0, shake: 0, price: 120, ammoPrice: 240, heal: 45 });
  var wIndex = 1;
  var pool = {};      // ammo reserve per ammoKey
  for (var ak in AMMO) pool[ak] = AMMO[ak].start;

  var P = {
    mesh: null,
    weapons: WDEFS,
    weapon: { id: 'pistol', name: '手槍', clip: 12, max: 12, auto: false, reserve: 120, slot: 2, type: 'pistol' },
    ammo: { clip: 12, max: 12, reserve: 120 },
    camYaw: 0, pitch: -0.15,
    aiming: false, reloading: false, dead: false,
    characters: [{ id: 'lucia', name: '露娜' }, { id: 'jason', name: '傑斯' }],
    current: 'lucia',
    swimming: false, vaulting: false, switching: false, scoped: false,
    slotNames: SLOT_NAMES
  };

  var vy = 0, onGround = true, wasAir = false, vyBefore = 0;
  var fireCd = 0, reloadT = 0, shotRecent = 0, kick = 0, flashT = 0, pumpT = 0;
  var punchT = 0, punchHitT = 0, punchArm = 0, punchCombo = 0, punchLast = -9, punchRecent = 0, punchDmg = 0;
  var deadT = 0;
  var lastMouseMove = 0, lastCombat = -99, lastHp = 100, regenAcc = 0, lastArmor = 0, deathPos = null;
  var prevKeyF = false, prevKeyR = false, prevKeyC = false, prevFire = false, wheelPending = 0;
  var prevDigit = [false, false, false, false, false, false, false], prevBr = [false, false];
  var overCanvas = true;
  var prevVeh = null, enterT = 0;
  var sprintAmt = 0, shake = 0;
  var camPos = new V3(), camInit = false, camFov = 70, camDist = 4.6, camShoulder = 0.25, lookAheadSm = 0;
  var camBase = new V3(), camWant = new V3(), camDir = new V3(), camLook = new V3(), camClipD = new V3();
  var muzzle = null, flashGroup = null, flashLight = null;
  var tracers = [], sparks = [], puffs = [];
  var sparkGeo = null, puffGeo = null;
  var v1 = new V3(), v2 = new V3(), v3 = new V3();
  var aimDir = new V3(), camR = new V3(), camU = new V3(), org = new V3(), mp = new V3(), pdir = new V3(), endP = new V3();
  var enterFrom = new V3();
  var initialized = false;
  var slotMem = [0, 0, 2, 5, 3, 0, 0];  // last weapon index used per slot (keys 1-6)
  // v8 combat state
  var meleeT = 0, meleeDur = 0.4, meleeHitDone = true, meleeStyle = 0, meleeCombo = 0, meleeLast = -9, meleeW = null;
  var throwT = 0, throwCharge = 0, throwHeld = false, throwW = null, throwReleased = true;
  var useT = 0, useW = null;
  var flaming = false, flameAcc = 0, flameSnd = 0, boltT = 0, scopeAmt = 0, flashBlind = 0, sniperHide = false;
  var reloadPhase = 0, reloadEvt = 0;
  var saveDirty = false, saveT = 0;

  var CH = {}, CHL = [], act = null;
  var swimming = false, trav = null;
  var sw = { active: false, t: 0, dur: SWITCH_DUR, from: new V3(), fromLook: new V3(), H: 40 };
  var wheel = { open: false, x: 0, y: 0 };
  var WW = { open: false, hover: -1, slots: [], n: 0, layout: 'clockwise-from-top' };
  var unlocked = {};   // legacy alias: id -> owned (kept in sync with WDEFS[i].owned)
  function syncUnlocked() { for (var i = 0; i < WDEFS.length; i++) unlocked[WDEFS[i].id] = !!WDEFS[i].owned; }
  syncUnlocked();

  function S() { return G.state && G.state.player; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function smooth(u) { return u * u * (3 - 2 * u); }
  function angDiff(a, b) { var d = (a - b) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; }
  function shadowsOn() { return !G.settings || G.settings.shadows !== false; }
  function isAlive(o) { return !(o.alive === false || o.dead || o.state === 'dead' || (typeof o.hp === 'number' && o.hp <= 0)); }
  function emit(e, d) { if (G.emit) G.emit(e, d); }
  function hash3(x, y, z) { var h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); }

  // ---------- world queries (guarded) ----------
  var _wq = { x: 0, y: 0, z: 0 };
  function waterAt(x, z) {
    var w = G.world; if (!w || typeof w.isWater !== 'function') return false;
    try {
      if (w.isWater.length === 1) { _wq.x = x; _wq.z = z; return !!w.isWater(_wq); }
      return !!w.isWater(x, z);
    } catch (e) { return false; }
  }
  function waterLevel() { var w = G.world; return (w && typeof w.waterLevel === 'number') ? w.waterLevel : -0.3; }
  function groundAt(x, z) {
    var w = G.world, h = 0;
    if (w && typeof w.groundHeight === 'function') { try { h = +w.groundHeight(x, z) || 0; } catch (e) { h = 0; } }
    return h;
  }
  function groundUnder(x, z) { return waterAt(x, z) ? waterLevel() - 3 : groundAt(x, z); }


  // =====================================================================
  //  GEOMETRY BUILDER: primitives merged per bone segment, vertex-coloured by slot, planar-UV'd into a per-character fabric atlas
  // =====================================================================
  var SK = 0, HR = 1, TP = 2, BT = 3, SH = 4, SO = 5, EW = 6, IR = 7, LP = 8, BR = 9, GD = 10, BL = 11, TA = 12, BA = 13, LL = 14, ST = 15, LC = 16, PT = 17, MT = 18,
    JK = 19, JT = 20, HT = 21, HU = 22, GL = 23, GF = 24, AC = 25, GV = 26, TX = 27, NSLOT = 28;
  var LOWQ = false, CHAR_MAT = null, WEAP_MAT = null;
  var _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _eu = new THREE.Euler(), _vp = new V3(), _vs = new V3();
  function MX(x, y, z, rx, ry, rz, sx, sy, sz) {
    _eu.set(rx || 0, ry || 0, rz || 0); _q.setFromEuler(_eu);
    _vp.set(x || 0, y || 0, z || 0); _vs.set(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz);
    return _m4.compose(_vp, _q, _vs);
  }
  var TPL = {};
  function tpl(key, make) { return TPL[key] || (TPL[key] = make()); }
  function sg(n) { return LOWQ ? Math.max(4, Math.round(n * 0.6)) : n; }

  function Builder() { this.p = []; this.n = []; this.s = []; }
  Builder.prototype.add = function (geo, slot, m) {
    var g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m) g.applyMatrix4(m);
    var pa = g.attributes.position.array, na = g.attributes.normal.array, fn = typeof slot === 'function';
    for (var i = 0; i < pa.length; i += 3) {
      this.p.push(pa[i], pa[i + 1], pa[i + 2]); this.n.push(na[i], na[i + 1], na[i + 2]);
      this.s.push(fn ? slot(pa[i], pa[i + 1], pa[i + 2]) : slot);
    }
    g.dispose(); return this;
  };
  // sphere radius r scaled (sx,sy,sz), optional theta range for caps
  Builder.prototype.sph = function (slot, r, x, y, z, sx, sy, sz, rx, ry, rz, ws, hs, t0, tl) {
    ws = sg(ws || 12); hs = sg(hs || 9); t0 = t0 || 0; tl = tl || PI;
    var g = tpl('s' + ws + '_' + hs + '_' + t0.toFixed(3) + '_' + tl.toFixed(3), function () { return new THREE.SphereGeometry(1, ws, hs, 0, TAU, t0, tl); });
    return this.add(g, slot, MX(x, y, z, rx, ry, rz, r * (sx || 1), r * (sy || 1), r * (sz || 1)));
  };
  Builder.prototype.box = function (slot, w, h, d, x, y, z, rx, ry, rz) {
    var g = tpl('box', function () { return new THREE.BoxGeometry(1, 1, 1); });
    return this.add(g, slot, MX(x, y, z, rx, ry, rz, w, h, d));
  };
  Builder.prototype.cyl = function (slot, rt, rb, h, x, y, z, rx, ry, rz, n, zs, open) {
    n = sg(n || 10); var k = rt / rb;
    var g = tpl('c' + n + '_' + k.toFixed(3) + (open ? 'o' : ''), function () { return new THREE.CylinderGeometry(k, 1, 1, n, 1, !!open); });
    return this.add(g, slot, MX(x, y, z, rx, ry, rz, rb, h, rb * (zs || 1)));
  };
  // cylinder between two points (rt at b, rb at a)
  var _bq = new THREE.Quaternion(), _bd = new V3(), _by = new V3(0, 1, 0), _bm = new THREE.Matrix4(), _bs = new V3(), _bp = new V3();
  Builder.prototype.beam = function (slot, ax, ay, az, bx, by, bz, ra, rb, n, open) {
    n = sg(n || 7); rb = rb == null ? ra : rb;
    _bd.set(bx - ax, by - ay, bz - az); var L = _bd.length(); if (L < 1e-5) return this;
    _bd.multiplyScalar(1 / L); _bq.setFromUnitVectors(_by, _bd);
    _bp.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2); _bs.set(ra, L, ra);
    var k = rb / ra;
    var g = tpl('c' + n + '_' + k.toFixed(3) + (open ? 'o' : ''), function () { return new THREE.CylinderGeometry(k, 1, 1, n, 1, !!open); });
    return this.add(g, slot, _bm.compose(_bp, _bq, _bs));
  };
  Builder.prototype.lathe = function (slot, pts, x, y, z, sx, sz, n, ry) {
    n = sg(n || 12);
    var arr = [];
    for (var i = 0; i < pts.length; i++) arr.push(new THREE.Vector2(pts[i][0], pts[i][1]));
    if (arr[0].y > arr[arr.length - 1].y) arr.reverse();
    var g = new THREE.LatheGeometry(arr, n);
    this.add(g, slot, MX(x, y, z, 0, ry || 0, 0, sx || 1, 1, sz || 1));
    g.dispose(); return this;
  };
  // horizontal ring (torus around the Y axis), elliptical via sx/sz
  Builder.prototype.ring = function (slot, R, r, x, y, z, sx, sz, tilt) {
    var rs = sg(4), ts = sg(16), k = (r / R).toFixed(3);
    var g = tpl('r' + k + '_' + rs + '_' + ts, function () { return new THREE.TorusGeometry(1, parseFloat(k), rs, ts); });
    return this.add(g, slot, MX(x, y, z, PI / 2 + (tilt || 0), 0, 0, R * (sx || 1), R * (sz || 1), R));
  };
  Builder.prototype.torus = function (slot, R, r, x, y, z, rx, ry, rz) {
    var rs = sg(4), ts = sg(14), k = (r / R).toFixed(3);
    var g = tpl('r' + k + '_' + rs + '_' + ts, function () { return new THREE.TorusGeometry(1, parseFloat(k), rs, ts); });
    return this.add(g, slot, MX(x, y, z, rx, ry, rz, R, R, R));
  };
  Builder.prototype.build = function (opt) {
    var g = new THREE.BufferGeometry(), nV = this.p.length / 3, P_ = this.p, i;
    g.setAttribute('position', new THREE.Float32BufferAttribute(P_, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(nV * 3), 3));
    g.userData.slots = new Uint8Array(this.s);
    g.computeBoundingSphere();
    if (opt && opt.uv) {
      // planar projection per triangle (dominant axis of the face normal), centred on the part's bbox
      var mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
      for (i = 0; i < nV; i++) {
        var x = P_[i * 3], y = P_[i * 3 + 1], z = P_[i * 3 + 2];
        if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (y < mny) mny = y; if (y > mxy) mxy = y; if (z < mnz) mnz = z; if (z > mxz) mxz = z;
      }
      var cx = (mnx + mxx) / 2, cy = (mny + mxy) / 2, cz = (mnz + mxz) / 2;
      var uvl = new Float32Array(nV * 2);
      for (i = 0; i + 2 < nV; i += 3) {
        var ax = P_[i * 3], ay = P_[i * 3 + 1], az = P_[i * 3 + 2], bx = P_[i * 3 + 3], by = P_[i * 3 + 4], bz = P_[i * 3 + 5], cx2 = P_[i * 3 + 6], cy2 = P_[i * 3 + 7], cz2 = P_[i * 3 + 8];
        var ex = bx - ax, ey = by - ay, ez = bz - az, fx = cx2 - ax, fy = cy2 - ay, fz = cz2 - az;
        var nx = Math.abs(ey * fz - ez * fy), ny = Math.abs(ez * fx - ex * fz), nz = Math.abs(ex * fy - ey * fx);
        for (var k = 0; k < 3; k++) {
          var px = P_[(i + k) * 3] - cx, py = P_[(i + k) * 3 + 1] - cy, pz = P_[(i + k) * 3 + 2] - cz, a, b;
          if (nz >= nx && nz >= ny) { a = px; b = py; } else if (nx >= ny) { a = pz; b = py; } else { a = px; b = pz; }
          uvl[(i + k) * 2] = a; uvl[(i + k) * 2 + 1] = b;
        }
      }
      g.userData.uvl = uvl;
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(nV * 2), 2));
      g.userData.face = !!opt.face;
    }
    return g;
  };
  function paint(geo, pal, atlas) {
    var sl = geo.userData.slots, col = geo.attributes.color, a = col.array, i;
    for (i = 0; i < sl.length; i++) { var c = pal[sl[i]] || pal[0]; a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    col.needsUpdate = true;
    var uvl = geo.userData.uvl;
    if (uvl && atlas) {
      var uv = geo.attributes.uv.array, pos = geo.attributes.position.array, nor = geo.attributes.normal.array, face = geo.userData.face;
      for (i = 0; i < sl.length; i++) {
        var s = sl[i], r = atlas.cellOf[s], u, v;
        if (face && s === SK && nor[i * 3 + 2] > 0.1 && pos[i * 3 + 2] > 0.02) {
          u = (pos[i * 3] - FACE.x0) / (FACE.x1 - FACE.x0); v = (FACE.y1 - pos[i * 3 + 1]) / (FACE.y1 - FACE.y0);
          u = clamp(u, 0.01, 0.99); v = clamp(v, 0.01, 0.99);
          uv[i * 2] = atlas.face[0] + u * atlas.face[2]; uv[i * 2 + 1] = 1 - (atlas.face[1] + v * atlas.face[3]);
          a[i * 3] = a[i * 3 + 1] = a[i * 3 + 2] = 1;
        } else {
          var rr = r || atlas.white;
          u = clamp(uvl[i * 2] / 0.45 + 0.5, 0.03, 0.97); v = clamp(0.5 - uvl[i * 2 + 1] / 0.45, 0.03, 0.97);
          uv[i * 2] = rr[0] + u * rr[2]; uv[i * 2 + 1] = 1 - (rr[1] + v * rr[3]);
        }
      }
      geo.attributes.uv.needsUpdate = true;
    }
  }
  function palFromHex(list) { var p = []; for (var i = 0; i < list.length; i++) p.push(new THREE.Color(list[i])); return p; }
  // radius profile helpers (profile = [[r,y],...]); returns lathe points between y0..y1 grown by g
  function profR(Pf, y) {
    var a = Pf, n = a.length, i;
    if (a[0][1] <= a[n - 1][1]) { // ascending
      if (y <= a[0][1]) return a[0][0]; if (y >= a[n - 1][1]) return a[n - 1][0];
      for (i = 0; i < n - 1; i++) if (y >= a[i][1] && y <= a[i + 1][1]) { var t = (y - a[i][1]) / (a[i + 1][1] - a[i][1] || 1); return a[i][0] + (a[i + 1][0] - a[i][0]) * t; }
    } else {
      if (y >= a[0][1]) return a[0][0]; if (y <= a[n - 1][1]) return a[n - 1][0];
      for (i = 0; i < n - 1; i++) if (y <= a[i][1] && y >= a[i + 1][1]) { var t2 = (y - a[i][1]) / (a[i + 1][1] - a[i][1] || 1); return a[i][0] + (a[i + 1][0] - a[i][0]) * t2; }
    }
    return a[0][0];
  }
  function slicePts(Pf, y0, y1, grow, extra) {
    var asc = Pf.slice().sort(function (p, q) { return p[1] - q[1]; }), out = [], i;
    out.push([Math.max(0.002, profR(asc, y0) + grow + (extra ? extra(y0) : 0)), y0]);
    for (i = 0; i < asc.length; i++) if (asc[i][1] > y0 + 1e-4 && asc[i][1] < y1 - 1e-4) out.push([Math.max(0.002, asc[i][0] + grow + (extra ? extra(asc[i][1]) : 0)), asc[i][1]]);
    out.push([Math.max(0.002, profR(asc, y1) + grow + (extra ? extra(y1) : 0)), y1]);
    return out;
  }

  // =====================================================================
  //  CANVAS ATLAS: fabric cells (tinted by vertex colour), painted face, hair strands. One per protagonist.
  // =====================================================================
  var FACE = { x0: -0.1, x1: 0.1, y0: 0.012, y1: 0.252 };
  var FAB = { plain: 0, cot: 1, denim: 2, knit: 3, plaid: 4, stripe: 5, leather: 6, camo: 7, floral: 8, satin: 9, pin: 10, wool: 11, mesh: 12, nylon: 13, hound: 14, waves: 15 };
  var ATS = 1024, CELL = 128;
  var _seed = 1234567;
  function rnd() { _seed = (_seed * 1664525 + 1013904223) >>> 0; return _seed / 4294967296; }
  function hasCanvas() { return typeof document !== 'undefined' && typeof document.createElement === 'function'; }
  function cssHex(h) { var s = (h >>> 0).toString(16); while (s.length < 6) s = '0' + s; return '#' + s; }
  function shade(h, k) { var r = ((h >> 16) & 255) * k, g = ((h >> 8) & 255) * k, b = (h & 255) * k; r = clamp(r, 0, 255) | 0; g = clamp(g, 0, 255) | 0; b = clamp(b, 0, 255) | 0; return (r << 16) | (g << 8) | b; }
  function gray(v) { v = clamp(v, 0, 255) | 0; return 'rgb(' + v + ',' + v + ',' + v + ')'; }

  function drawFabric(g, kind, x0, y0) {
    var S = CELL, i, j, x, y;
    g.save(); g.beginPath(); g.rect(x0, y0, S, S); g.clip(); g.translate(x0, y0);
    g.fillStyle = gray(240); g.fillRect(0, 0, S, S);
    switch (kind) {
      case FAB.plain:
        g.fillStyle = gray(246); g.fillRect(0, 0, S, S); break;
      case FAB.cot:
        for (i = 0; i < S; i += 2) { g.fillStyle = 'rgba(0,0,0,' + (0.03 + rnd() * 0.04) + ')'; g.fillRect(0, i, S, 1); g.fillRect(i, 0, 1, S); } break;
      case FAB.denim:
        g.fillStyle = gray(222); g.fillRect(0, 0, S, S);
        for (i = -S; i < S * 2; i += 3) { g.strokeStyle = 'rgba(' + (i % 2 ? '255,255,255,.25' : '0,0,0,.16') + ')'; g.lineWidth = 1; g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.stroke(); }
        for (i = 0; i < 260; i++) { g.fillStyle = 'rgba(' + (rnd() < 0.5 ? '255,255,255' : '0,0,0') + ',.12)'; g.fillRect(rnd() * S, rnd() * S, 1, 2 + rnd() * 3); } break;
      case FAB.knit:
        for (y = 0; y < S; y += 6) for (x = 0; x < S; x += 6) {
          g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 3, y + 5); g.lineTo(x + 6, y); g.stroke();
          g.strokeStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.moveTo(x, y + 1); g.lineTo(x + 3, y + 6); g.lineTo(x + 6, y + 1); g.stroke();
        } break;
      case FAB.plaid:
        g.fillStyle = gray(236); g.fillRect(0, 0, S, S);
        for (i = 0; i < S; i += 32) { g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(i, 0, 14, S); g.fillRect(0, i, S, 14); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(i + 20, 0, 3, S); g.fillRect(0, i + 20, S, 3); }
        for (i = 0; i < S; i += 2) { g.fillStyle = 'rgba(0,0,0,.04)'; g.fillRect(0, i, S, 1); } break;
      case FAB.stripe:
        for (i = 0; i < S; i += 24) { g.fillStyle = gray(i % 48 ? 168 : 250); g.fillRect(0, i, S, 24); } break;
      case FAB.leather:
        g.fillStyle = gray(205); g.fillRect(0, 0, S, S);
        for (i = 0; i < 700; i++) { g.fillStyle = 'rgba(' + (rnd() < 0.5 ? '0,0,0' : '255,255,255') + ',' + (0.04 + rnd() * 0.08) + ')'; g.beginPath(); g.arc(rnd() * S, rnd() * S, 0.5 + rnd() * 2, 0, TAU); g.fill(); }
        for (i = 0; i < 14; i++) { g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 1; g.beginPath(); var sx0 = rnd() * S, sy0 = rnd() * S; g.moveTo(sx0, sy0); g.lineTo(sx0 + rnd() * 30 - 15, sy0 + rnd() * 30 - 15); g.stroke(); }
        var lg = g.createLinearGradient(0, 0, S, 0); lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.5, 'rgba(255,255,255,.18)'); lg.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = lg; g.fillRect(0, 0, S, S); break;
      case FAB.camo:
        g.fillStyle = gray(190); g.fillRect(0, 0, S, S);
        var lv = [255, 140, 90, 50];
        for (j = 0; j < lv.length; j++) for (i = 0; i < 18; i++) { g.fillStyle = gray(lv[j]); g.beginPath(); g.ellipse(rnd() * S, rnd() * S, 8 + rnd() * 22, 5 + rnd() * 12, rnd() * 3, 0, TAU); g.fill(); } break;
      case FAB.floral:
        g.fillStyle = gray(250); g.fillRect(0, 0, S, S);
        for (y = 14; y < S; y += 32) for (x = 14 + ((y / 32) % 2) * 16; x < S; x += 32) {
          for (j = 0; j < 5; j++) { g.fillStyle = gray(170); g.beginPath(); g.ellipse(x + Math.cos(j * 1.2566) * 6, y + Math.sin(j * 1.2566) * 6, 5, 3, j * 1.2566, 0, TAU); g.fill(); }
          g.fillStyle = gray(110); g.beginPath(); g.arc(x, y, 2.6, 0, TAU); g.fill();
          g.fillStyle = gray(205); g.beginPath(); g.ellipse(x + 15, y + 15, 6, 2.5, 0.8, 0, TAU); g.fill();
        } break;
      case FAB.satin:
        var sgd = g.createLinearGradient(0, 0, S, S * 0.4);
        sgd.addColorStop(0, gray(190)); sgd.addColorStop(0.25, gray(255)); sgd.addColorStop(0.5, gray(200)); sgd.addColorStop(0.75, gray(250)); sgd.addColorStop(1, gray(185));
        g.fillStyle = sgd; g.fillRect(0, 0, S, S); break;
      case FAB.pin:
        g.fillStyle = gray(205); g.fillRect(0, 0, S, S);
        for (i = 4; i < S; i += 10) { g.fillStyle = gray(250); g.fillRect(i, 0, 1.6, S); }
        for (i = 0; i < 160; i++) { g.fillStyle = 'rgba(0,0,0,.06)'; g.fillRect(rnd() * S, rnd() * S, 2, 1); } break;
      case FAB.wool:
        g.fillStyle = gray(225); g.fillRect(0, 0, S, S);
        for (i = 0; i < 900; i++) { g.fillStyle = 'rgba(' + (rnd() < 0.5 ? '0,0,0' : '255,255,255') + ',.14)'; g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 2); } break;
      case FAB.mesh:
        g.fillStyle = gray(235); g.fillRect(0, 0, S, S);
        for (y = 0; y < S; y += 6) for (x = 0; x < S; x += 6) { g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.arc(x + ((y / 6) % 2) * 3, y, 1.6, 0, TAU); g.fill(); } break;
      case FAB.nylon:
        g.fillStyle = gray(238); g.fillRect(0, 0, S, S);
        for (i = -S; i < S * 2; i += 22) { g.strokeStyle = 'rgba(0,0,0,.13)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.stroke(); g.beginPath(); g.moveTo(i + S, 0); g.lineTo(i, S); g.stroke(); }
        var ng = g.createLinearGradient(0, 0, S, 0); ng.addColorStop(0, 'rgba(255,255,255,0)'); ng.addColorStop(0.4, 'rgba(255,255,255,.3)'); ng.addColorStop(1, 'rgba(0,0,0,.08)'); g.fillStyle = ng; g.fillRect(0, 0, S, S); break;
      case FAB.hound:
        g.fillStyle = gray(250); g.fillRect(0, 0, S, S);
        for (y = 0; y < S; y += 16) for (x = 0; x < S; x += 16) {
          g.fillStyle = gray(90); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 8, y); g.lineTo(x + 16, y + 8); g.lineTo(x + 8, y + 8); g.lineTo(x + 8, y + 16); g.lineTo(x, y + 8); g.closePath(); g.fill();
        } break;
      case FAB.waves:
        g.fillStyle = gray(246); g.fillRect(0, 0, S, S);
        for (y = 0; y < S + 20; y += 14) for (x = -10 + ((y / 14) % 2) * 14; x < S + 10; x += 28) {
          for (j = 3; j >= 1; j--) { g.strokeStyle = gray(150 + j * 25); g.lineWidth = 1.6; g.beginPath(); g.arc(x, y, j * 5.5, PI, TAU); g.stroke(); }
        } break;
    }
    g.restore();
  }

  function drawHairCell(g, x0, y0) {
    var S = CELL, i;
    g.save(); g.beginPath(); g.rect(x0, y0, S, S); g.clip(); g.translate(x0, y0);
    g.fillStyle = gray(196); g.fillRect(0, 0, S, S);
    for (i = 0; i < 420; i++) {
      var x = rnd() * S, y = rnd() * S, l = 30 + rnd() * 90, c = 70 + rnd() * 185;
      g.strokeStyle = 'rgba(' + (c | 0) + ',' + (c | 0) + ',' + (c | 0) + ',' + (0.25 + rnd() * 0.4) + ')'; g.lineWidth = 0.8 + rnd() * 1.4;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (rnd() - 0.5) * 14, y + l * 0.5, x + (rnd() - 0.5) * 10, y + l); g.stroke();
    }
    var hg = g.createLinearGradient(0, 0, S, 0); hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(0.35, 'rgba(255,255,255,.35)'); hg.addColorStop(0.7, 'rgba(255,255,255,0)'); g.fillStyle = hg; g.fillRect(0, 0, S, S);
    g.restore();
  }

  // painted face (256x256 over FACE.x0..x1 / y1..y0). look: {lip, shadow, stubble, blush}
  function drawFace(g, x0, y0, F, base, look) {
    var S = 256, FX = function (x) { return (x - FACE.x0) / (FACE.x1 - FACE.x0) * S; }, FY = function (y) { return (FACE.y1 - y) / (FACE.y1 - FACE.y0) * S; };
    var skin = cssHex(base.skin), i;
    g.save(); g.beginPath(); g.rect(x0, y0, S, S); g.clip(); g.translate(x0, y0);
    // skin base + soft shading (white-ish multiply lives in vertex colour, so paint the *actual* skin tone here and keep vertex colour white-ish for the face)
    g.fillStyle = skin; g.fillRect(0, 0, S, S);
    var rg = g.createRadialGradient(S * 0.5, S * 0.52, 30, S * 0.5, S * 0.5, S * 0.68);
    rg.addColorStop(0, 'rgba(255,255,255,0.10)'); rg.addColorStop(0.75, 'rgba(0,0,0,0)'); rg.addColorStop(1, 'rgba(0,0,0,0.14)');
    g.fillStyle = rg; g.fillRect(0, 0, S, S);
    // cheeks / nose / forehead warmth
    var blush = look.blush != null ? look.blush : (F ? 0.28 : 0.1);
    [-1, 1].forEach(function (s) {
      var cg = g.createRadialGradient(FX(s * 0.05), FY(0.088), 2, FX(s * 0.05), FY(0.088), 26);
      cg.addColorStop(0, 'rgba(235,110,110,' + blush + ')'); cg.addColorStop(1, 'rgba(235,110,110,0)'); g.fillStyle = cg; g.fillRect(0, 0, S, S);
    });
    // eye sockets & lids
    var ey = 0.129, ex = F ? 0.0355 : 0.034, ew = F ? 0.0215 : 0.0205, eh = F ? 0.0125 : 0.0105;
    [-1, 1].forEach(function (s) {
      var cx = FX(s * ex), cy = FY(ey), w = ew / 0.2 * S, h = eh / 0.24 * S;
      var sh = g.createRadialGradient(cx, cy, 2, cx, cy + 2, w * 1.9);
      sh.addColorStop(0, 'rgba(' + (look.shadow || '120,80,70') + ',' + (F ? 0.3 : 0.2) + ')'); sh.addColorStop(1, 'rgba(120,80,70,0)'); g.fillStyle = sh; g.fillRect(cx - w * 2, cy - w * 2, w * 4, w * 4);
      // eye white (almond)
      g.fillStyle = '#fbf8f4'; g.beginPath(); g.moveTo(cx - w, cy + 1); g.quadraticCurveTo(cx, cy - h * 2.1, cx + w, cy + 1); g.quadraticCurveTo(cx, cy + h * 1.7, cx - w, cy + 1); g.fill();
      // iris
      var ir = h * 1.55, icx = cx + s * -0.5, icy = cy - 0.5;
      g.save(); g.beginPath(); g.moveTo(cx - w, cy + 1); g.quadraticCurveTo(cx, cy - h * 2.1, cx + w, cy + 1); g.quadraticCurveTo(cx, cy + h * 1.7, cx - w, cy + 1); g.clip();
      var ig = g.createRadialGradient(icx, icy, 1, icx, icy, ir);
      ig.addColorStop(0, cssHex(shade(base.iris, 1.5))); ig.addColorStop(0.6, cssHex(base.iris)); ig.addColorStop(1, cssHex(shade(base.iris, 0.35)));
      g.fillStyle = ig; g.beginPath(); g.arc(icx, icy, ir, 0, TAU); g.fill();
      g.fillStyle = '#0b0807'; g.beginPath(); g.arc(icx, icy, ir * 0.46, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(icx - ir * 0.35, icy - ir * 0.4, ir * 0.24, 0, TAU); g.fill(); g.beginPath(); g.arc(icx + ir * 0.3, icy + ir * 0.35, ir * 0.1, 0, TAU); g.fill();
      // top lid shadow
      var lg = g.createLinearGradient(0, cy - h * 2, 0, cy); lg.addColorStop(0, 'rgba(60,35,30,.55)'); lg.addColorStop(0.6, 'rgba(60,35,30,0)'); g.fillStyle = lg; g.fillRect(cx - w, cy - h * 2.2, w * 2, h * 2.2);
      g.restore();
      // lash line
      g.strokeStyle = F ? '#120a08' : '#1d130e'; g.lineWidth = F ? 2.6 : 2.0; g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx - w, cy + 1); g.quadraticCurveTo(cx, cy - h * 2.2, cx + w, cy + 1); g.stroke();
      if (F) { g.lineWidth = 1.8; g.beginPath(); g.moveTo(cx + s * w, cy + 1); g.lineTo(cx + s * (w + 7), cy - 4); g.stroke(); g.lineWidth = 1; for (i = 0; i < 5; i++) { g.beginPath(); g.moveTo(cx - w * 0.6 + i * w * 0.35, cy - h * 1.6); g.lineTo(cx - w * 0.7 + i * w * 0.38, cy - h * 2.5); g.stroke(); } }
      g.strokeStyle = 'rgba(80,50,45,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx - w * 0.8, cy + 2); g.quadraticCurveTo(cx, cy + h * 1.9, cx + w * 0.8, cy + 2); g.stroke();
      // crease
      g.strokeStyle = 'rgba(90,55,48,.35)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(cx - w * 0.9, cy - h * 1.3); g.quadraticCurveTo(cx, cy - h * 3.4, cx + w * 0.9, cy - h * 1.3); g.stroke();
      // brows
      var by = FY(F ? 0.157 : 0.152), bx0 = FX(s * (ex - 0.02)), bx1 = FX(s * (ex + 0.026));
      g.strokeStyle = cssHex(shade(base.hair, F ? 0.9 : 1.0)); g.lineCap = 'round';
      for (i = 0; i < 18; i++) {
        var t = i / 17, bxx = bx0 + (bx1 - bx0) * t, byy = by - Math.sin(t * PI) * (F ? 5 : 3) + (s > 0 ? t : t) * 1.5 * (F ? 0 : 0);
        g.lineWidth = (F ? 1.9 : 3.0) * (1 - Math.abs(t - 0.4) * 0.8); g.globalAlpha = 0.7;
        g.beginPath(); g.moveTo(bxx, byy + 2); g.lineTo(bxx + s * 2.4, byy - 3); g.stroke();
      }
      g.globalAlpha = 1;
    });
    // nose
    g.fillStyle = 'rgba(110,70,60,.28)'; [-1, 1].forEach(function (s) { g.beginPath(); g.ellipse(FX(s * 0.0125), FY(0.088), 3.4, 2.2, s * 0.4, 0, TAU); g.fill(); });
    var ng = g.createLinearGradient(FX(-0.012), 0, FX(0.012), 0); ng.addColorStop(0, 'rgba(120,80,70,.14)'); ng.addColorStop(0.5, 'rgba(255,255,255,.25)'); ng.addColorStop(1, 'rgba(120,80,70,.14)'); g.fillStyle = ng; g.fillRect(FX(-0.012), FY(0.122), FX(0.012) - FX(-0.012), FY(0.088) - FY(0.122));
    // mouth
    var my = FY(F ? 0.0685 : 0.0665), mw = (F ? 0.0215 : 0.0225) / 0.2 * S, lipC = look.lip || (F ? cssHex(base.lips) : cssHex(shade(base.lips, 0.85)));
    g.fillStyle = lipC; g.beginPath(); g.moveTo(FX(0) - mw, my);
    g.quadraticCurveTo(FX(0) - mw * 0.45, my - (F ? 8 : 5), FX(0), my - (F ? 4.5 : 3)); g.quadraticCurveTo(FX(0) + mw * 0.45, my - (F ? 8 : 5), FX(0) + mw, my);
    g.quadraticCurveTo(FX(0), my + (F ? 11 : 6.5), FX(0) - mw, my); g.fill();
    g.strokeStyle = 'rgba(60,20,20,.55)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(FX(0) - mw, my); g.quadraticCurveTo(FX(0), my + 1.5, FX(0) + mw, my); g.stroke();
    if (F) { g.fillStyle = 'rgba(255,255,255,.45)'; g.beginPath(); g.ellipse(FX(0), my + 4.2, 6, 1.6, 0, 0, TAU); g.fill(); }
    // stubble / jaw shadow
    if (look.stubble !== false && !F) {
      var jg = g.createLinearGradient(0, FY(0.1), 0, FY(0.02)); jg.addColorStop(0, 'rgba(40,28,22,0)'); jg.addColorStop(1, 'rgba(40,28,22,.35)'); g.fillStyle = jg; g.fillRect(0, FY(0.1), S, FY(0.02) - FY(0.1));
      for (i = 0; i < 420; i++) { var sx = rnd() * S, sy = FY(0.095) + rnd() * (FY(0.02) - FY(0.095)); g.fillStyle = 'rgba(30,22,18,' + (0.15 + rnd() * 0.3) + ')'; g.fillRect(sx, sy, 1.2, 1.2); }
    }
    // freckles on Luna
    if (F && look.freckles) { for (i = 0; i < 26; i++) { g.fillStyle = 'rgba(150,90,60,.35)'; g.beginPath(); g.arc(FX((rnd() < 0.5 ? -1 : 1) * (0.02 + rnd() * 0.04)), FY(0.1 + rnd() * 0.012), 1.1, 0, TAU); g.fill(); } }
    // fade edges to a flat skin value so side/back verts blend
    g.restore();
  }

  function makeAtlas(ch) {
    if (!hasCanvas()) return null;
    var cv = document.createElement('canvas'); cv.width = cv.height = ATS;
    var g = cv.getContext('2d'); if (!g) return null;
    var at = { canvas: cv, g: g, tex: null, fab: [], cellOf: [], face: [0, 256 / ATS, 256 / ATS, 256 / ATS], faceXY: [0, 256], hair: null, white: null };
    _seed = ch.female ? 4242 : 9191;
    g.fillStyle = '#fff'; g.fillRect(0, 0, ATS, ATS);
    var i, f = CELL / ATS;
    for (i = 0; i < 16; i++) { var cx = (i % 8) * CELL, cy = Math.floor(i / 8) * CELL; drawFabric(g, i, cx, cy); at.fab[i] = [cx / ATS, cy / ATS, f, f]; }
    drawHairCell(g, 256, 256); at.hair = [256 / ATS, 256 / ATS, f, f];
    g.fillStyle = '#fff'; g.fillRect(448, 256, 32, 32); at.white = [450 / ATS, 258 / ATS, 28 / ATS, 28 / ATS];
    at.face = [0, 256 / ATS, 256 / ATS, 256 / ATS];
    var tex = new THREE.CanvasTexture(cv);
    tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    at.tex = tex;
    return at;
  }
  // choose cell per slot for an outfit
  function setAtlasCells(at, O) {
    var c = at.cellOf; c.length = 0;
    function F_(k) { return at.fab[FAB[k] != null ? FAB[k] : 0]; }
    c[TP] = c[TA] = c[PT] = F_(O.top.f || 'cot');
    c[BT] = c[BA] = c[LL] = F_(O.bottom.f || 'cot');
    if (O.jacket && O.jacket.k !== 'none') c[JK] = c[JT] = F_(O.jacket.f || 'leather'); else c[JK] = c[JT] = at.white;
    c[HT] = c[HU] = F_((O.hat && O.hat.f) || 'cot');
    c[SH] = F_((O.shoe && O.shoe.f) || 'leather');
    c[HR] = at.hair;
    c[AC] = F_('cot'); c[TX] = F_((O.tie && O.tie.f) || 'satin'); c[GV] = F_('leather');
    c[BL] = F_('leather');
    for (var i = 0; i < NSLOT; i++) if (!c[i]) c[i] = null;
  }

  // =====================================================================
  //  OUTFIT CATALOGUES (13 per protagonist). Built from parts: top / jacket / bottom / shoe / hat / glasses / accessories / hair.
  // =====================================================================
  var CDEF = {
    lucia: {
      id: 'lucia', name: '露娜', female: true,
      D: { hipY: 0.91, hipX: 0.092, thigh: 0.43, shin: 0.425, foot: 0.055, spineY: 0.08, shX: 0.175, shY: 0.415, neckY: 0.48, upArm: 0.27, foreArm: 0.245 },
      base: { skin: 0xc68c62, hair: 0x17100c, iris: 0x4a2c18, lips: 0xa4504f, freckles: false },
      outfits: []
    },
    jason: {
      id: 'jason', name: '傑斯', female: false,
      D: { hipY: 0.96, hipX: 0.1, thigh: 0.45, shin: 0.45, foot: 0.06, spineY: 0.08, shX: 0.215, shY: 0.46, neckY: 0.53, upArm: 0.29, foreArm: 0.26 },
      base: { skin: 0xd6a47c, hair: 0x2e2218, iris: 0x3d5d70, lips: 0xa87363 },
      outfits: []
    }
  };
  function OF(list, id, name, price, tags, o) {
    o.id = id; o.name = name; o.price = price; o.tags = tags;
    o.top = o.top || { k: 'tee', c: 0xffffff, f: 'cot', sl: 'short' };
    o.bottom = o.bottom || { k: 'jeans', c: 0x3b5b8f, f: 'denim' };
    o.shoe = o.shoe || { k: 'sneaker', c: 0xf2f2f2, s: 0xd9d9d9, f: 'leather' };
    o.jacket = o.jacket || { k: 'none' };
    o.hat = o.hat || { k: 'none' }; o.gl = o.gl || 'none'; o.acc = o.acc || [];
    list.push(o);
  }
  (function () {
    var L = CDEF.lucia.outfits, J = CDEF.jason.outfits;
    // ---------------- Luna ----------------
    OF(L, 'casual', '日常休閒', 0, ['休閒', '預設'], { top: { k: 'tank', c: 0xf0efe9, f: 'cot', sl: 'none' }, bottom: { k: 'shorts', c: 0x5277b0, f: 'denim', len: 0.17 }, shoe: { k: 'sneaker', c: 0xf5f5f5, s: 0xd8d8d8, f: 'leather' }, acc: ['belt'], hair: 'pony' });
    OF(L, 'street', '街頭潮服', 260, ['街頭', '潮流'], { top: { k: 'crop', c: 0xe6dfcf, f: 'cot', sl: 'short' }, jacket: { k: 'bomber', c: 0x25303f, f: 'nylon', tc: 0xd8452f }, bottom: { k: 'cargo', c: 0x4b4f3e, f: 'cot' }, shoe: { k: 'sneaker', c: 0xf2f2f2, s: 0xe0603a, f: 'leather', chunky: true }, hat: { k: 'cap', c: 0xd8452f, f: 'cot' }, acc: ['necklace', 'belt'], hair: 'pony' });
    OF(L, 'suit', '西裝', 520, ['正式', '商務'], { top: { k: 'shirt', c: 0xf4f4f6, f: 'cot', sl: 'long' }, jacket: { k: 'blazer', c: 0x2b2f3b, f: 'pin', tc: 0x1a1d25 }, bottom: { k: 'slacks', c: 0x2b2f3b, f: 'pin' }, shoe: { k: 'heel', c: 0x151518, s: 0x0c0c0e, f: 'leather' }, acc: ['tie', 'watch', 'belt'], tie: { c: 0xa3283a, f: 'satin' }, hair: 'bun', gl: 'square', glc: 0x1a1a1a });
    OF(L, 'beach', '沙灘裝', 180, ['夏日', '度假'], { top: { k: 'crop', c: 0xf7a8c4, f: 'floral', sl: 'none' }, bottom: { k: 'shorts', c: 0xf4efe0, f: 'cot', len: 0.13 }, shoe: { k: 'sandal', c: 0xd7a76a, s: 0xb98a52, f: 'leather' }, hat: { k: 'bucket', c: 0xf3e0a8, f: 'cot' }, gl: 'shades', glc: 0xf2c14e, acc: ['necklace', 'anklet'], hair: 'long' });
    OF(L, 'sport', '運動服', 150, ['運動', '機能'], { top: { k: 'sport', c: 0x1f9a8e, f: 'mesh', sl: 'short', pc: 0xf4f4f4 }, bottom: { k: 'leggings', c: 0x20242b, f: 'nylon', tc: 0x1f9a8e }, shoe: { k: 'sneaker', c: 0xeaf6f5, s: 0x1f9a8e, f: 'mesh' }, hat: { k: 'headband', c: 0xf4f4f4, f: 'cot' }, acc: ['watch'], hair: 'pony' });
    OF(L, 'rider', '皮衣騎士', 480, ['皮革', '騎士'], { top: { k: 'tank', c: 0x16161a, f: 'cot', sl: 'none' }, jacket: { k: 'leather', c: 0x17171b, f: 'leather', tc: 0x9a9ca2 }, bottom: { k: 'jeans', c: 0x1c1f26, f: 'denim' }, shoe: { k: 'boot', c: 0x1b1713, s: 0x0d0d0d, f: 'leather' }, gl: 'shades', glc: 0x111111, acc: ['necklace', 'gloves'], glove: 0x15151a, hair: 'long' });
    OF(L, 'club', '夜店裝', 560, ['夜店', '派對'], { top: { k: 'dress', c: 0x7a1f5c, f: 'satin', sl: 'none', len: 0.3 }, bottom: { k: 'none', c: 0x7a1f5c, f: 'satin' }, shoe: { k: 'heel', c: 0xe9c46a, s: 0x7a5a1a, f: 'leather' }, acc: ['earrings', 'necklace', 'bracelet'], hair: 'long', lip: '#b01848' });
    OF(L, 'work', '工裝', 130, ['工作', '安全'], { top: { k: 'tee', c: 0xd9d6cc, f: 'cot', sl: 'short' }, jacket: { k: 'vest', c: 0xff7a1a, f: 'cot', tc: 0xe9e9e9, hiv: true }, bottom: { k: 'cargo', c: 0x7a6a4a, f: 'cot' }, shoe: { k: 'boot', c: 0x6b4a2a, s: 0x222222, f: 'leather' }, hat: { k: 'hardhat', c: 0xf5c518, f: 'plain' }, acc: ['belt', 'gloves'], glove: 0xe0c070, hair: 'pony' });
    OF(L, 'guard', '警衛風', 220, ['制服', '警衛'], { top: { k: 'shirt', c: 0x7f93b3, f: 'cot', sl: 'short' }, bottom: { k: 'slacks', c: 0x1b2230, f: 'cot' }, shoe: { k: 'dress', c: 0x111111, s: 0x0a0a0a, f: 'leather' }, hat: { k: 'cap', c: 0x1b2230, f: 'cot', flat: true }, acc: ['tie', 'belt', 'badge'], tie: { c: 0x1b2230, f: 'cot' }, hair: 'pony' });
    OF(L, 'campus', '學院風', 240, ['學院', '可愛'], { top: { k: 'shirt', c: 0xf6f3ea, f: 'cot', sl: 'long' }, jacket: { k: 'vest', c: 0x4a2c5e, f: 'knit', tc: 0xe7d8a0, knit: true }, bottom: { k: 'skirt', c: 0x2f5a3f, f: 'plaid', len: 0.3 }, shoe: { k: 'dress', c: 0x3a2518, s: 0x1a1a1a, f: 'leather', socks: 0xf4f4f4 }, acc: ['tie'], tie: { c: 0xb6283a, f: 'stripe' }, hair: 'braid' });
    OF(L, 'kimono', '和服風', 600, ['和風', '節慶'], { top: { k: 'kimono', c: 0x2d4c8c, f: 'waves', sl: 'wide', pc: 0xf1c0d0 }, bottom: { k: 'none', c: 0x2d4c8c, f: 'waves' }, shoe: { k: 'geta', c: 0xc8372d, s: 0x8a5a2a, f: 'leather' }, acc: ['obi', 'kanzashi'], tie: { c: 0xe5b83a, f: 'satin' }, hair: 'bun' });
    OF(L, 'camo', '迷彩', 200, ['軍事', '迷彩'], { top: { k: 'tank', c: 0x6e7a4a, f: 'cot', sl: 'none' }, jacket: { k: 'jacket', c: 0x7a8456, f: 'camo', tc: 0x4a5236, camo: true }, bottom: { k: 'cargo', c: 0x7a8456, f: 'camo' }, shoe: { k: 'boot', c: 0x3b3a2a, s: 0x151515, f: 'leather' }, hat: { k: 'bandana', c: 0xb2402e, f: 'cot' }, acc: ['belt', 'dogtag'], hair: 'pony' });
    OF(L, 'retro', '復古', 190, ['復古', '70年代'], { top: { k: 'tee', c: 0xe9d6a8, f: 'stripe', sl: 'short', pc: 0xc6623a }, bottom: { k: 'flare', c: 0x6a4a30, f: 'cot' }, shoe: { k: 'boot', c: 0xb8793c, s: 0x4a2c14, f: 'leather', platform: true }, gl: 'round', glc: 0x6a4a30, hat: { k: 'headband', c: 0xc6623a, f: 'cot' }, acc: ['necklace', 'belt'], hair: 'long' });
    OF(L, 'winter', '冬日大衣', 420, ['冬季', '大衣'], { top: { k: 'turtle', c: 0xe8dfd0, f: 'knit', sl: 'long' }, jacket: { k: 'coat', c: 0x8b6b4e, f: 'wool', tc: 0x5a4330 }, bottom: { k: 'slacks', c: 0x2b2b30, f: 'wool' }, shoe: { k: 'boot', c: 0x2a1d14, s: 0x111111, f: 'leather' }, hat: { k: 'beanie', c: 0xb6283a, f: 'knit' }, acc: ['scarf'], tie: { c: 0xb6283a, f: 'knit' }, hair: 'long' });

    // ---------------- Jace ----------------
    OF(J, 'casual', '日常休閒', 0, ['休閒', '預設'], { top: { k: 'shirt', c: 0x2a7c88, f: 'floral', sl: 'short', pc: 0xe8d9a0, open: true }, bottom: { k: 'cargo', c: 0x5f6044, f: 'cot' }, shoe: { k: 'sneaker', c: 0x5a3a22, s: 0x2a2a2a, f: 'leather' }, acc: ['belt'], hair: 'short' });
    OF(J, 'street', '街頭潮服', 260, ['街頭', '潮流'], { top: { k: 'hoodie', c: 0x2e3440, f: 'cot', sl: 'long', tc: 0x1a1d24 }, bottom: { k: 'sweat', c: 0x8a8d92, f: 'cot' }, shoe: { k: 'sneaker', c: 0xf2f2f2, s: 0x1f1f1f, f: 'leather', chunky: true }, hat: { k: 'cap', c: 0xe0a82e, f: 'cot' }, acc: ['necklace'], hair: 'curly' });
    OF(J, 'suit', '西裝', 560, ['正式', '商務'], { top: { k: 'shirt', c: 0xe9eef7, f: 'cot', sl: 'long' }, jacket: { k: 'blazer', c: 0x1f2a44, f: 'pin', tc: 0x141b2e }, bottom: { k: 'slacks', c: 0x1f2a44, f: 'pin' }, shoe: { k: 'dress', c: 0x1b1410, s: 0x0c0c0c, f: 'leather' }, acc: ['tie', 'watch', 'belt'], tie: { c: 0xb21f2d, f: 'satin' }, hair: 'slick' });
    OF(J, 'beach', '沙灘裝', 160, ['夏日', '度假'], { top: { k: 'shirt', c: 0xff8c5a, f: 'floral', sl: 'short', open: true }, bottom: { k: 'shorts', c: 0x2e8fc0, f: 'cot', len: 0.28 }, shoe: { k: 'sandal', c: 0x3a2a1a, s: 0x2a2a2a, f: 'leather' }, gl: 'shades', glc: 0x111111, hat: { k: 'bucket', c: 0xf3e0a8, f: 'cot' }, acc: ['necklace'], hair: 'short' });
    OF(J, 'sport', '運動服', 150, ['運動', '機能'], { top: { k: 'sport', c: 0xc7382b, f: 'mesh', sl: 'none', pc: 0xf4f4f4 }, bottom: { k: 'shorts', c: 0x1c1f26, f: 'nylon', len: 0.22, tc: 0xc7382b }, shoe: { k: 'sneaker', c: 0xf0f0f0, s: 0xc7382b, f: 'mesh' }, hat: { k: 'headband', c: 0xc7382b, f: 'cot' }, acc: ['watch'], hair: 'buzz' });
    OF(J, 'rider', '皮衣騎士', 500, ['皮革', '騎士'], { top: { k: 'tee', c: 0xe0e0e0, f: 'cot', sl: 'short' }, jacket: { k: 'leather', c: 0x151518, f: 'leather', tc: 0xa0a2a8 }, bottom: { k: 'jeans', c: 0x1e232c, f: 'denim' }, shoe: { k: 'boot', c: 0x1b1713, s: 0x0d0d0d, f: 'leather' }, gl: 'aviator', glc: 0xb8b8c0, acc: ['gloves', 'belt'], glove: 0x15151a, hair: 'slick' });
    OF(J, 'club', '夜店裝', 540, ['夜店', '派對'], { top: { k: 'shirt', c: 0x15151a, f: 'satin', sl: 'long', open: true }, jacket: { k: 'blazer', c: 0x5a1d34, f: 'satin', tc: 0x2a0d19 }, bottom: { k: 'slacks', c: 0x15151a, f: 'cot' }, shoe: { k: 'dress', c: 0x0e0e10, s: 0x050505, f: 'leather' }, acc: ['necklace', 'watch'], hair: 'slick', gl: 'shades', glc: 0x111111 });
    OF(J, 'work', '工裝', 130, ['工作', '安全'], { top: { k: 'shirt', c: 0x9a8760, f: 'cot', sl: 'long' }, jacket: { k: 'vest', c: 0xff7a1a, f: 'cot', tc: 0xe9e9e9, hiv: true }, bottom: { k: 'cargo', c: 0x3f5368, f: 'cot' }, shoe: { k: 'boot', c: 0x6b4a2a, s: 0x222222, f: 'leather' }, hat: { k: 'hardhat', c: 0xf5c518, f: 'plain' }, acc: ['belt', 'gloves'], glove: 0xe0c070, hair: 'short' });
    OF(J, 'guard', '警衛風', 220, ['制服', '警衛'], { top: { k: 'shirt', c: 0x7f93b3, f: 'cot', sl: 'short' }, bottom: { k: 'slacks', c: 0x1b2230, f: 'cot' }, shoe: { k: 'dress', c: 0x111111, s: 0x0a0a0a, f: 'leather' }, hat: { k: 'cap', c: 0x1b2230, f: 'cot', flat: true }, acc: ['tie', 'belt', 'badge'], tie: { c: 0x1b2230, f: 'cot' }, hair: 'short' });
    OF(J, 'campus', '學院風', 250, ['學院', '運動'], { top: { k: 'tee', c: 0xf4f4f4, f: 'cot', sl: 'short' }, jacket: { k: 'varsity', c: 0x1f4a8a, f: 'wool', tc: 0xf4f4f4, sleeve: 0xf0ece0 }, bottom: { k: 'jeans', c: 0xc8b48a, f: 'cot' }, shoe: { k: 'sneaker', c: 0xf2f2f2, s: 0xd9d9d9, f: 'leather' }, acc: [], hair: 'undercut' });
    OF(J, 'kimono', '和服風', 580, ['和風', '節慶'], { top: { k: 'kimono', c: 0x1d2a44, f: 'waves', sl: 'wide', pc: 0xbdc7d8 }, bottom: { k: 'none', c: 0x1d2a44, f: 'waves' }, shoe: { k: 'geta', c: 0x222222, s: 0x8a5a2a, f: 'leather' }, acc: ['obi'], tie: { c: 0x7a1f2b, f: 'cot' }, hair: 'manbun' });
    OF(J, 'camo', '迷彩', 200, ['軍事', '迷彩'], { top: { k: 'tee', c: 0x6e7a4a, f: 'cot', sl: 'short' }, jacket: { k: 'jacket', c: 0x7a8456, f: 'camo', tc: 0x4a5236, camo: true }, bottom: { k: 'cargo', c: 0x7a8456, f: 'camo' }, shoe: { k: 'boot', c: 0x3b3a2a, s: 0x151515, f: 'leather' }, hat: { k: 'bucket', c: 0x6c7448, f: 'camo' }, acc: ['belt', 'dogtag'], hair: 'buzz' });
    OF(J, 'retro', '復古', 190, ['復古', '70年代'], { top: { k: 'turtle', c: 0xd8a24a, f: 'knit', sl: 'long' }, jacket: { k: 'blazer', c: 0x7a4e2c, f: 'wool', tc: 0x5a381d }, bottom: { k: 'flare', c: 0x5a3b26, f: 'cot' }, shoe: { k: 'boot', c: 0x9a5a2a, s: 0x3a2a1a, f: 'leather', platform: true }, gl: 'aviator', glc: 0xc9a14a, hair: 'curly' });
    OF(J, 'winter', '冬日大衣', 440, ['冬季', '大衣'], { top: { k: 'turtle', c: 0xdad4c6, f: 'knit', sl: 'long' }, jacket: { k: 'coat', c: 0x38404e, f: 'wool', tc: 0x222833 }, bottom: { k: 'slacks', c: 0x2b2b30, f: 'wool' }, shoe: { k: 'boot', c: 0x2a1d14, s: 0x111111, f: 'leather' }, hat: { k: 'beanie', c: 0x3a4a5a, f: 'knit' }, acc: ['scarf'], tie: { c: 0xb6283a, f: 'knit' }, hair: 'short' });
  })();

  // =====================================================================
  //  BODY PART BUILDERS (L side = +x = side +1, R side = -x = side -1; character faces +z). Rebuilt per outfit.
  // =====================================================================
  var PRF = {
    F: {
      pel: [[0.001, -0.13], [0.08, -0.135], [0.15, -0.09], [0.172, -0.02], [0.16, 0.05], [0.13, 0.1], [0.001, 0.105]], psx: 1, psz: 0.72,
      thigh: [[0.001, -0.44], [0.05, -0.435], [0.056, -0.38], [0.075, -0.24], [0.092, -0.08], [0.095, 0.02], [0.001, 0.06]],
      tor: [[0.001, -0.03], [0.125, -0.03], [0.118, 0.05], [0.122, 0.13], [0.14, 0.22], [0.152, 0.3], [0.155, 0.36], [0.145, 0.41], [0.11, 0.455], [0.06, 0.47], [0.001, 0.475]], tsx: 1, tsz: 0.66,
      arm: [[0.001, -0.27], [0.033, -0.265], [0.037, -0.22], [0.044, -0.12], [0.046, -0.04], [0.04, 0.02], [0.001, 0.03]]
    },
    M: {
      pel: [[0.001, -0.14], [0.07, -0.142], [0.135, -0.1], [0.158, -0.03], [0.155, 0.05], [0.15, 0.11], [0.001, 0.115]], psx: 1.05, psz: 0.66,
      thigh: [[0.001, -0.46], [0.062, -0.455], [0.066, -0.4], [0.08, -0.25], [0.09, -0.08], [0.088, 0.03], [0.001, 0.06]],
      tor: [[0.001, -0.035], [0.152, -0.035], [0.15, 0.04], [0.155, 0.13], [0.172, 0.24], [0.19, 0.33], [0.195, 0.4], [0.185, 0.45], [0.14, 0.5], [0.07, 0.52], [0.001, 0.525]], tsx: 1.08, tsz: 0.6,
      arm: [[0.001, -0.29], [0.04, -0.285], [0.044, -0.24], [0.052, -0.12], [0.056, -0.04], [0.05, 0.02], [0.001, 0.03]]
    }
  };
  function shinProf(F, D) { var L = D.shin; return F ? [[0.001, -L], [0.032, -L + 0.005], [0.036, -0.36], [0.05, -0.22], [0.058, -0.11], [0.05, 0.0], [0.001, 0.025]] : [[0.001, -0.43], [0.06, -0.43], [0.063, -0.32], [0.068, -0.16], [0.066, -0.02], [0.062, 0.02], [0.001, 0.035]]; }
  function foreProf(F, D) { var L = D.foreArm; return F ? [[0.001, -L], [0.025, -L + 0.007], [0.028, -L + 0.055], [0.037, -0.08], [0.036, -0.02], [0.001, 0.02]] : [[0.001, -L], [0.03, -L + 0.007], [0.034, -L + 0.06], [0.045, -0.08], [0.044, -0.02], [0.001, 0.02]]; }
  var SLEEVED = { leather: 1, bomber: 1, blazer: 1, coat: 1, varsity: 1, jacket: 1 };

  function shellT(b, slot, Pf, y0, y1, grow, sx, sz, extra) { return b.lathe(slot, slicePts(Pf, y0, y1, grow, extra), 0, 0, 0, sx, sz); }
  function hasAcc(O, k) { return O.acc && O.acc.indexOf(k) >= 0; }
  function jacketK(O) { return O.jacket && O.jacket.k !== 'none' ? O.jacket.k : ''; }

  // ---------- pelvis ----------
  function buildPelvis(C, O) {
    var F = C.female, R = F ? PRF.F : PRF.M, b = new Builder(), bt = O.bottom, k = bt.k, T = O.top, jk = jacketK(O);
    b.lathe(SK, R.pel, 0, 0, 0, R.psx, R.psz);
    var pslot = (k === 'none') ? TP : BT, i, s;
    if (k === 'skirt') {
      var len = bt.len || 0.3, hw = 0.14;
      b.lathe(BT, [[0.135, 0.095], [0.15, 0.04], [0.19, -0.08], [0.2 + len * 0.28, -len]], 0, 0, 0, 1.04, 0.9, 22);
      for (i = 0; i < 8; i++) { var a = i * TAU / 8; b.box(BA, 0.004, len * 0.78, 0.012, Math.sin(a) * (0.17 + len * 0.1) * 1.04, 0.0 - len * 0.45, Math.cos(a) * (0.17 + len * 0.1) * 0.9, 0, a, 0); }
      b.ring(BA, 0.138, 0.01, 0, 0.09, 0, 1.04, 0.74);
    } else if (T.k === 'dress') {
      var dl = T.len || 0.3;
      b.lathe(TP, [[0.128, 0.1], [0.155, 0.02], [0.19, -0.08], [0.215 + dl * 0.2, -dl]], 0, 0, 0, 1.04, 0.86, 22);
      b.ring(TA, 0.12, 0.007, 0, 0.1, 0, 1.02, 0.74);
    } else if (T.k === 'kimono') {
      b.lathe(TP, [[0.128, 0.1], [0.16, 0.0], [0.19, -0.2], [0.2, -0.42], [0.2, -0.52]], 0, 0, 0, 1.0, 0.88, 22);
      b.lathe(PT, [[0.2, -0.5], [0.205, -0.54]], 0, 0, 0, 1.0, 0.88, 22);
      b.box(PT, 0.05, 0.5, 0.012, 0.03, -0.24, 0.17, 0, 0, 0.02);
    } else if (k !== 'none') {
      var grow = (k === 'leggings') ? 0.003 : (k === 'sweat' || k === 'cargo' ? 0.011 : 0.008);
      shellT(b, pslot, R.pel, -0.126, 0.1, grow, R.psx, R.psz);
      if (k !== 'leggings' && k !== 'sweat') { // fly seam + pockets
        b.box(BA, 0.004, 0.09, 0.006, 0, -0.03, (profR(R.pel, -0.03) + grow) * R.psz + 0.002);
        for (s = -1; s <= 1; s += 2) { b.box(BA, 0.05, 0.004, 0.006, s * 0.06, 0.04, (profR(R.pel, 0.04) + grow) * R.psz * 0.92 + 0.004, 0, 0, s * 0.6); b.box(BA, F ? 0.06 : 0.075, 0.07, 0.008, s * 0.065, -0.02, -(profR(R.pel, -0.02) + grow) * R.psz - 0.003, F ? 0.12 : 0.1, 0, 0); }
      }
    }
    // jacket skirt (blazer / coat / jacket) continues below the torso
    if (jk === 'blazer' || jk === 'jacket') shellT(b, JK, R.pel, -0.085, 0.1, 0.022, R.psx, R.psz);
    else if (jk === 'coat') {
      shellT(b, JK, R.pel, -0.12, 0.1, 0.028, R.psx, R.psz);
      b.lathe(JK, [[profR(R.pel, -0.12) + 0.028, -0.12], [0.2, -0.26], [0.235, -0.44]], 0, 0, 0, R.psx, R.psz * 1.05, 22);
      b.ring(JT, 0.232, 0.009, 0, -0.44, 0, R.psx, R.psz * 1.05);
    } else if (jk === 'leather' || jk === 'bomber' || jk === 'varsity') shellT(b, JK, R.pel, 0.0, 0.1, 0.022, R.psx, R.psz);
    if (hasAcc(O, 'belt') || k === 'slacks' || k === 'cargo') {
      var Rb = profR(R.pel, 0.073) + 0.012 + (jk ? 0.02 : 0);
      if (!jk || jk === 'vest') {
        b.ring(BL, Rb, F ? 0.011 : 0.016, 0, 0.073, 0, R.psx, R.psz);
        b.box(GD, F ? 0.034 : 0.046, F ? 0.026 : 0.034, 0.012, 0, 0.073, Rb * R.psz + 0.006);
      }
    }
    if (hasAcc(O, 'badge')) b.box(GD, 0.03, 0.036, 0.006, 0.07, 0.07, (profR(R.pel, 0.07) + 0.02) * R.psz + 0.004);
    return b;
  }

  // ---------- legs ----------
  function buildThigh(C, O, side) {
    var F = C.female, D = C.D, R = F ? PRF.F : PRF.M, b = new Builder(), L = D.thigh, bt = O.bottom, k = bt.k, s = side;
    b.lathe(SK, R.thigh, 0, 0, 0);
    b.sph(SK, F ? 0.05 : 0.056, 0, -L, 0.012);
    if (k !== 'none' && k !== 'skirt' && O.top.k !== 'dress' && O.top.k !== 'kimono') {
      var hem = (k === 'shorts') ? -(bt.len || 0.2) : -L;
      var grow = (k === 'leggings') ? 0.003 : (k === 'sweat' || k === 'cargo' ? 0.011 : (k === 'flare' ? 0.007 : 0.008));
      shellT(b, BT, R.thigh, hem, 0.045, grow, 1, 1);
      if (k === 'shorts') { b.ring(BA, profR(R.thigh, hem) + grow + 0.002, 0.006, 0, hem, 0); if (bt.tc != null) b.box(BA, 0.004, 0.18, 0.012, s * (profR(R.thigh, -0.1) + grow + 0.002), -0.1, 0); }
      else b.sph(BT, profR(R.thigh, -L) + grow + 0.004, 0, -L, 0.012);
      if (k === 'cargo') { b.box(BA, 0.034, 0.13, 0.11, s * (profR(R.thigh, -0.22) + grow + 0.012), -0.22, 0); b.box(BA, 0.04, 0.022, 0.116, s * (profR(R.thigh, -0.15) + grow + 0.012), -0.15, 0); }
      if (k === 'jeans' || k === 'cargo' || k === 'slacks') b.box(BA, 0.003, 0.34, 0.012, s * (profR(R.thigh, -0.2) + grow + 0.001), -0.24, 0); // outseam stitch
      if (k === 'leggings' && bt.tc != null) b.box(BA, 0.004, 0.4, 0.014, s * (profR(R.thigh, -0.2) + grow + 0.002), -0.22, 0);
      if (k === 'sweat') b.box(BA, 0.004, 0.4, 0.016, s * (profR(R.thigh, -0.2) + grow + 0.002), -0.22, 0);
    } else if (k === 'skirt' && bt.tights) { shellT(b, BT, R.thigh, -L, 0.04, 0.003, 1, 1); }
    return b;
  }
  function shoeBuild(b, S, F, D) {
    var sb = -(D.shin + D.foot), k = S.k, w = F ? 0.082 : 0.098, len = F ? 0.24 : 0.27, sh = S.chunky ? 0.016 : 0, pl = S.platform ? 0.03 : 0, i;
    var zc = 0.04, ty = sb + pl;
    if (k === 'sneaker') {
      b.box(SO, w * 1.12, 0.026 + sh, len, 0, ty + 0.013 + sh / 2, zc + 0.005);
      b.box(SH, w, 0.062, len * 0.62, 0, ty + 0.05 + sh, zc - 0.01);
      b.sph(SH, w * 0.52, 0, ty + 0.045 + sh, zc + len * 0.3, 1, 0.75, 1.25);
      b.sph(SH, w * 0.5, 0, ty + 0.08 + sh, zc - 0.075, 1, 0.9, 0.8);
      b.box(SH, w * 0.86, 0.045, 0.06, 0, ty + 0.085 + sh, zc - 0.095, 0.12, 0, 0);
      b.box(LC, 0.036, 0.008, 0.1, 0, ty + 0.086 + sh, zc + 0.045, -0.32, 0, 0);
      for (i = 0; i < 3; i++) b.box(LC, 0.05, 0.004, 0.006, 0, ty + 0.083 + sh + i * 0.004, zc + 0.02 + i * 0.03, -0.32, 0, 0);
      b.box(TA, 0.004, 0.026, 0.1, w * 0.5 + 0.002, ty + 0.06 + sh, zc, 0, 0, 0); b.box(TA, 0.004, 0.026, 0.1, -w * 0.5 - 0.002, ty + 0.06 + sh, zc, 0, 0, 0);
    } else if (k === 'boot') {
      b.box(SO, w * 1.14, 0.034 + sh, len * 1.02, 0, ty + 0.017, zc + 0.005);
      b.box(SO, w * 1.0, 0.03, 0.05, 0, ty + 0.012, zc - 0.095);
      b.box(SH, w, 0.06, len * 0.64, 0, ty + 0.062, zc - 0.005);
      b.sph(SH, w * 0.53, 0, ty + 0.058, zc + len * 0.3, 1, 0.8, 1.25);
      b.cyl(SH, F ? 0.047 : 0.056, F ? 0.05 : 0.06, 0.16, 0, ty + 0.145 + (S.platform ? 0 : 0), -0.002, 0, 0, 0, 12);
      b.ring(TA, F ? 0.049 : 0.058, 0.007, 0, ty + 0.225, 0);
      b.box(LC, 0.028, 0.16, 0.006, 0, ty + 0.14, (F ? 0.05 : 0.059) + 0.002, -0.06, 0, 0);
      for (i = 0; i < 4; i++) b.box(LC, 0.05, 0.004, 0.006, 0, ty + 0.09 + i * 0.036, (F ? 0.05 : 0.059) + 0.004);
    } else if (k === 'dress') {
      b.box(SO, w * 1.0, 0.018, len * 0.98, 0, ty + 0.009, zc + 0.01);
      b.box(SO, w * 0.8, 0.026, 0.05, 0, ty + 0.013, zc - 0.07);
      b.box(SH, w * 0.92, 0.05, len * 0.56, 0, ty + 0.042, zc - 0.015);
      b.sph(SH, w * 0.46, 0, ty + 0.034, zc + len * 0.33, 1, 0.62, 1.8);
      b.sph(SH, w * 0.45, 0, ty + 0.07, zc - 0.07, 1, 0.9, 0.75);
      b.box(GD, 0.03, 0.006, 0.02, 0, ty + 0.075, zc + 0.065);
    } else if (k === 'heel') {
      b.box(SH, w * 0.86, 0.034, len * 0.6, 0, ty + 0.095, zc - 0.005, 0.3, 0, 0);
      b.sph(SH, w * 0.44, 0, ty + 0.045, zc + len * 0.35, 1, 0.5, 1.7, 0.3, 0, 0);
      b.sph(SH, w * 0.42, 0, ty + 0.115, zc - 0.075, 1, 0.9, 0.75);
      b.beam(SO, 0, ty + 0.11, zc - 0.075, 0, ty + 0.002, zc - 0.082, 0.014, 0.008, 6);
      b.box(SO, 0.05, 0.01, 0.07, 0, ty + 0.002, zc + len * 0.15);
    } else if (k === 'sandal') {
      b.box(SO, w * 1.05, 0.014, len * 0.98, 0, ty + 0.007, zc + 0.01);
      b.box(SK, w * 0.84, 0.03, len * 0.6, 0, ty + 0.03, zc + 0.01);
      for (i = 0; i < 5; i++) b.sph(SK, 0.0125, (i - 2) * 0.0165, ty + 0.03, zc + len * 0.35 + 0.012 - Math.abs(i - 1.5) * 0.002, 1, 0.8, 1.2);
      b.box(SH, w * 0.98, 0.012, 0.03, 0, ty + 0.047, zc + 0.03); b.box(SH, w * 0.98, 0.012, 0.025, 0, ty + 0.047, zc - 0.05);
      b.beam(SH, 0, ty + 0.02, zc + 0.12, 0.03, ty + 0.05, zc + 0.04, 0.007, 0.007, 5);
    } else if (k === 'geta') {
      b.box(SO, w * 1.05, 0.02, len * 0.84, 0, ty + 0.058, zc + 0.02);
      b.box(SO, w * 1.05, 0.045, 0.03, 0, ty + 0.022, zc - 0.05); b.box(SO, w * 1.05, 0.045, 0.03, 0, ty + 0.022, zc + 0.12);
      b.box(LC, w * 0.86, 0.04, len * 0.56, 0, ty + 0.088, zc + 0.02);
      for (i = 0; i < 5; i++) b.sph(LC, 0.012, (i - 2) * 0.0155, ty + 0.088, zc + len * 0.32, 1, 0.8, 1.2);
      b.beam(SH, 0, ty + 0.072, zc + 0.085, 0.04, ty + 0.11, zc - 0.01, 0.007, 0.007, 5); b.beam(SH, 0, ty + 0.072, zc + 0.085, -0.04, ty + 0.11, zc - 0.01, 0.007, 0.007, 5);
      b.cyl(SK, 0.04, 0.043, 0.07, 0, ty + 0.12, -0.002);
    }
  }
  function buildShin(C, O) {
    var F = C.female, D = C.D, R = F ? PRF.F : PRF.M, b = new Builder(), L = D.shin, bt = O.bottom, k = bt.k, sp = shinProf(F, D), S = O.shoe;
    b.lathe(SK, sp, 0, 0, 0);
    if (k !== 'none' && k !== 'skirt' && k !== 'shorts' && O.top.k !== 'dress' && O.top.k !== 'kimono') {
      var grow = (k === 'leggings') ? 0.003 : (k === 'sweat' || k === 'cargo' ? 0.011 : 0.008), hemY = -L + (S.k === 'boot' ? 0.2 : 0.045);
      if (k === 'cargo' && S.k === 'boot') hemY = -L + 0.13;
      var ext = (k === 'flare') ? function (y) { return 0.055 * Math.pow(clamp((0.03 - y) / L, 0, 1), 1.4); } : null;
      shellT(b, BT, sp, hemY, 0.04, grow, 1, 1, ext);
      var hr = profR(sp, hemY) + grow + (ext ? ext(hemY) : 0);
      b.ring(BA, hr + 0.002, 0.008, 0, hemY, 0);
      if (k === 'sweat' || (k === 'cargo' && S.k === 'boot')) b.ring(BA, hr + 0.004, 0.012, 0, hemY + 0.01, 0);
    }
    if (S.socks != null) { b.lathe(LC, slicePts(sp, -L + 0.01, -L * 0.62, 0.006), 0, 0, 0); b.ring(TA, profR(sp, -L * 0.62) + 0.008, 0.006, 0, -L * 0.62, 0); }
    else if (S.k === 'sneaker' || S.k === 'dress' || S.k === 'sandal') { /* ankle socks */ if (S.k !== 'sandal') b.lathe(LC, slicePts(sp, -L + 0.0, -L + 0.07, 0.005), 0, 0, 0); }
    shoeBuild(b, S, F, D);
    return b;
  }

  // ---------- torso ----------
  function frontZ(R, y, grow) { return (profR(R.tor, y) + grow) * R.tsz; }
  function stripFront(b, R, slot, w, y0, y1, off, grow, hi) {
    var n = 7, i;
    for (i = 0; i < n; i++) {
      var ya = y0 + (y1 - y0) * i / n, yb = y0 + (y1 - y0) * (i + 1) / n, za = frontZ(R, ya, grow) + off, zb = frontZ(R, yb, grow) + off;
      var dy = yb - ya, dz = zb - za, len = Math.sqrt(dy * dy + dz * dz);
      b.box(slot, w, len * 1.04, 0.006, 0, (ya + yb) / 2, (za + zb) / 2, -Math.atan2(dz, dy) * -1, 0, 0);
    }
  }
  function buildTorso(C, O) {
    var F = C.female, D = C.D, R = F ? PRF.F : PRF.M, b = new Builder(), T = O.top, tk = T.k, jk = jacketK(O), s, i;
    var ny = D.neckY;
    b.lathe(SK, R.tor, 0, 0, 0, R.tsx, R.tsz);
    b.cyl(SK, F ? 0.04 : 0.05, F ? 0.046 : 0.056, 0.13, 0, ny - 0.035, 0.004);
    if (!F) b.sph(SK, 0.012, 0, ny - 0.05, 0.048);
    var tg = 0.008, y0 = -0.03, y1 = 0.45;
    if (F && tk === 'tank') { y1 = 0.405; } else if (tk === 'dress') y1 = 0.405; else if (tk === 'crop') { y0 = 0.15; } else if (tk === 'sport' && T.sl === 'none') y1 = 0.41;
    if (tk === 'hoodie') tg = 0.017;
    if (!F && tk === 'tank') y1 = 0.42;
    var topCol = TP;
    if (tk === 'kimono') tg = 0.012;
    // main top shell
    shellT(b, topCol, R.tor, y0, y1, tg, R.tsx, R.tsz);
    if (tk === 'tank' || tk === 'dress' || (tk === 'sport' && T.sl === 'none')) {
      for (s = -1; s <= 1; s += 2) { b.box(TP, 0.028, 0.08, F ? 0.2 : 0.22, s * (F ? 0.078 : 0.1), 0.44, 0); b.box(TP, 0.03, 0.02, 0.02, s * 0.09, 0.42, 0.06); }
      if (F) b.ring(TA, 0.124, 0.005, 0, y0 + 0.001, 0, R.tsx, R.tsz);
    }
    // hems / collars
    if (tk !== 'tank' && tk !== 'dress') b.ring(TA, profR(R.tor, y0) + tg + 0.002, 0.007, 0, y0 + 0.004, 0, R.tsx, R.tsz);
    var neckR = F ? 0.052 : 0.06;
    if (tk === 'tee' || tk === 'crop' || tk === 'sport') b.ring(TA, neckR, 0.0085, 0, ny - 0.058, 0.004);
    if (tk === 'shirt' || tk === 'polo') {
      b.ring(TA, neckR + 0.002, 0.009, 0, ny - 0.056, 0.004);
      for (s = -1; s <= 1; s += 2) b.box(TA, 0.05, 0.008, 0.045, s * 0.03, ny - 0.06, 0.047, -0.5, s * 0.5, s * 0.3);
      stripFront(b, R, TA, 0.026, 0.02, y1 - 0.045, 0.002, tg, true);
      for (i = 0; i < 5; i++) { var by = 0.06 + i * 0.075; if (by < y1 - 0.06) b.sph(LC, 0.0065, 0, by, frontZ(R, by, tg) + 0.006, 1, 1, 0.6, 0, 0, 0, 6, 4); }
      if (!F && tk === 'shirt') { b.box(PT, 0.07, 0.07, 0.008, 0.075, 0.34, frontZ(R, 0.34, tg) * 0.97 + 0.004); }
    }
    if (tk === 'turtle') b.cyl(TP, F ? 0.05 : 0.06, F ? 0.054 : 0.064, 0.1, 0, ny - 0.02, 0.004, 0, 0, 0, 12);
    if (tk === 'hoodie') {
      b.sph(TP, 0.105, 0, ny - 0.005, -0.075, 1.1, 0.85, 0.85);
      b.ring(TA, 0.075, 0.016, 0, ny - 0.06, 0.0, 1, 0.95);
      b.beam(LC, 0.02, ny - 0.07, 0.07, 0.025, ny - 0.2, 0.09, 0.004, 0.004, 4); b.beam(LC, -0.02, ny - 0.07, 0.07, -0.025, ny - 0.2, 0.09, 0.004, 0.004, 4);
      b.box(TA, F ? 0.2 : 0.26, 0.11, 0.05, 0, 0.1, frontZ(R, 0.1, tg) - 0.012, -0.12, 0, 0);
    }
    if (tk === 'sport') { for (s = -1; s <= 1; s += 2) b.box(PT, 0.016, y1 - y0 - 0.05, 0.1, s * (profR(R.tor, 0.2) * R.tsx + tg + 0.004), (y0 + y1) / 2, 0); stripFront(b, R, PT, 0.016, 0.02, y1 - 0.03, 0.002, tg); }
    if (tk === 'kimono') {
      b.box(PT, 0.05, 0.4, 0.012, -0.06, 0.24, frontZ(R, 0.24, tg) + 0.003, 0, 0, 0.62);
      b.box(PT, 0.05, 0.4, 0.012, 0.06, 0.24, frontZ(R, 0.24, tg) + 0.006, 0, 0, -0.62);
      b.ring(PT, neckR + 0.01, 0.012, 0, ny - 0.056, 0.004);
      b.lathe(TX, slicePts(R.tor, 0.0, 0.17, 0.02), 0, 0, 0, R.tsx, R.tsz);
      b.box(TX, 0.22, 0.17, 0.05, 0, 0.09, -frontZ(R, 0.09, 0.02) - 0.02);
      b.box(TX, 0.06, 0.26, 0.02, 0.07, -0.05, -frontZ(R, 0.0, 0.02) - 0.04, 0.1, 0, 0.2); b.box(TX, 0.06, 0.26, 0.02, -0.07, -0.05, -frontZ(R, 0.0, 0.02) - 0.04, 0.1, 0, -0.2);
    }
    if (tk === 'dress') { b.ring(GD, 0.125, 0.004, 0, 0.0, 0, R.tsx, R.tsz); }
    // overalls / vest style top accents
    // ----- jacket layer -----
    if (jk) {
      var J = O.jacket, jg = 0.022, jy0 = -0.03, jy1 = 0.45;
      if (jk === 'leather' || jk === 'bomber' || jk === 'varsity') { jy0 = -0.03; jy1 = 0.44; }
      if (jk === 'vest') { jg = 0.018; jy0 = -0.02; jy1 = 0.43; }
      if (jk === 'coat') { jg = 0.03; jy0 = -0.03; jy1 = 0.45; }
      var jslot = JK;
      shellT(b, jslot, R.tor, jy0, jy1, jg, R.tsx, R.tsz);
      // front opening: shirt strip + dark piping
      var open = (jk !== 'coat' && jk !== 'vest') || J.open;
      if (jk === 'vest') { for (s = -1; s <= 1; s += 2) b.box(JK, 0.032, 0.09, 0.2, s * (F ? 0.086 : 0.105), 0.45, 0); }
      if (open) {
        stripFront(b, R, TP, jk === 'leather' ? 0.06 : 0.08, 0.0, 0.4, 0.001, jg, true);
        // piping offset by side
        for (s = -1; s <= 1; s += 2) { for (i = 0; i < 7; i++) { var ya = 0.0 + 0.4 * i / 7, yb = 0.4 * (i + 1) / 7, za = frontZ(R, ya, jg) + 0.004, zb = frontZ(R, yb, jg) + 0.004, wx = (jk === 'leather' ? 0.032 : 0.042) + (i * 0.004); b.box(JT, 0.012, Math.sqrt((yb - ya) * (yb - ya) + (zb - za) * (zb - za)) * 1.05, 0.008, s * wx, (ya + yb) / 2, (za + zb) / 2, Math.atan2(zb - za, yb - ya) * -1 * -1, 0, 0); } }
      } else stripFront(b, R, JT, 0.014, 0.0, jy1 - 0.04, 0.004, jg);
      b.ring(JT, profR(R.tor, jy0) + jg + 0.003, 0.011, 0, jy0 + 0.006, 0, R.tsx, R.tsz);
      if (jk === 'leather') {
        for (s = -1; s <= 1; s += 2) { b.box(JK, 0.06, 0.012, 0.075, s * 0.05, ny - 0.045, 0.058, -0.5, s * 0.35, s * 0.4); b.box(JT, 0.04, 0.008, 0.07, s * (F ? 0.08 : 0.1), 0.44, 0.0, 0, 0, s * -0.3); }
        b.beam(JT, 0.08 * (F ? 1 : 1.1), 0.02, frontZ(R, 0.02, jg) + 0.004, 0.02, 0.36, frontZ(R, 0.36, jg) + 0.004, 0.006, 0.006, 4);
        b.cyl(JK, neckR + 0.006, neckR + 0.012, 0.04, 0, ny - 0.07, 0.004, 0, 0, 0, 12, 1, true);
      }
      if (jk === 'bomber' || jk === 'varsity') {
        b.ring(JT, 0.07 + (F ? 0 : 0.01), 0.015, 0, ny - 0.07, 0.0, 1.1, 1.05);
        stripFront(b, R, JT, 0.01, 0.0, 0.4, 0.007, jg);
        if (jk === 'varsity') { b.sph(LC, 0.03, -0.075, 0.33, frontZ(R, 0.33, jg) + 0.003, 1, 1, 0.12, 0, 0, 0, 8, 6); }
      }
      if (jk === 'blazer' || jk === 'coat') {
        for (s = -1; s <= 1; s += 2) { b.box(JT, 0.055, 0.34, 0.012, s * 0.065, 0.24, frontZ(R, 0.26, jg) + 0.006, 0, 0, s * 0.38); b.box(JK, 0.07, 0.012, 0.07, s * 0.07, ny - 0.052, 0.056, -0.45, s * 0.4, s * 0.35); }
        for (i = 0; i < 2; i++) b.sph(LC, 0.008, 0.0, 0.07 + i * 0.075, frontZ(R, 0.07 + i * 0.075, jg) + 0.006, 1, 1, 0.5, 0, 0, 0, 6, 4);
        b.box(JT, 0.07, 0.014, 0.01, F ? -0.07 : 0.075, 0.1, frontZ(R, 0.1, jg) + 0.003, 0, 0, 0.1);
        b.box(JT, 0.016, 0.044, 0.004, -0.075, 0.33, frontZ(R, 0.33, jg) * 0.96 + 0.003, 0, 0, 0.3);
      }
      if (jk === 'coat') { b.box(JT, 0.12, 0.02, 0.2, 0, 0.06, 0.0); b.cyl(JK, neckR + 0.02, neckR + 0.03, 0.06, 0, ny - 0.045, 0.0, 0, 0, 0, 12, 1, true); }
      if (jk === 'jacket') { for (s = -1; s <= 1; s += 2) { b.box(JT, 0.06, 0.07, 0.012, s * 0.075, 0.33, frontZ(R, 0.33, jg) * 0.97 + 0.003); b.box(JT, 0.07, 0.07, 0.014, s * 0.07, 0.11, frontZ(R, 0.11, jg) * 0.97 + 0.003); } b.cyl(JK, neckR + 0.008, neckR + 0.014, 0.04, 0, ny - 0.07, 0.004, 0, 0, 0, 12, 1, true); }
      if (jk === 'vest') {
        if (J.hiv) { for (i = 0; i < 2; i++) { shellT(b, JT, R.tor, 0.07 + i * 0.17, 0.115 + i * 0.17, jg + 0.003, R.tsx, R.tsz); } for (s = -1; s <= 1; s += 2) b.box(JT, 0.03, 0.3, 0.2, s * (F ? 0.08 : 0.1), 0.39, 0.0); }
        else { for (s = -1; s <= 1; s += 2) b.box(JT, 0.06, 0.07, 0.016, s * 0.07, 0.3, frontZ(R, 0.3, jg) + 0.006); }
      }
    }
    // ----- accessories -----
    if (hasAcc(O, 'tie')) {
      var tz = frontZ(R, 0.3, jk ? 0.03 : 0.012);
      b.box(TX, 0.04, 0.03, 0.02, 0, 0.4, frontZ(R, 0.4, 0.012) + 0.008);
      stripFront(b, R, TX, 0.034, 0.03, 0.385, jk ? 0.012 : 0.006, 0.012);
      b.box(TX, 0.038, 0.012, 0.012, 0, 0.03, frontZ(R, 0.03, 0.012) + 0.008);
    }
    if (hasAcc(O, 'scarf')) {
      b.torus(TX, 0.075, 0.024, 0, ny - 0.06, 0.0, PI / 2, 0, 0);
      b.box(TX, 0.07, 0.3, 0.025, 0.05, 0.28, frontZ(R, 0.3, 0.035) + 0.012, 0, 0, 0.06);
      b.box(TX, 0.07, 0.04, 0.026, 0.05, 0.13, frontZ(R, 0.13, 0.035) + 0.012);
    }
    if (hasAcc(O, 'necklace')) {
      b.torus(GD, 0.056, 0.003, 0, ny - 0.07, 0.014, PI / 2.6, 0, 0);
      b.sph(GD, 0.011, 0, ny - 0.127, frontZ(R, ny - 0.127, 0.0) + 0.006, 1, 1.2, 0.6);
    }
    if (hasAcc(O, 'dogtag')) { b.torus(MT, 0.056, 0.002, 0, ny - 0.07, 0.014, PI / 2.5, 0, 0); b.box(MT, 0.022, 0.034, 0.003, 0, ny - 0.15, frontZ(R, ny - 0.15, 0.01) + 0.006); }
    if (hasAcc(O, 'obi') && tk !== 'kimono') b.lathe(TX, slicePts(R.tor, 0.0, 0.12, 0.016), 0, 0, 0, R.tsx, R.tsz);
    return b;
  }

  // ---------- arms ----------
  function sleeveInfo(O) {
    var jk = jacketK(O), T = O.top;
    if (jk && SLEEVED[jk]) return { slot: (jk === 'varsity') ? JT : JK, len: 'long', grow: 0.018, cuff: (jk === 'bomber' || jk === 'varsity') };
    if (T.k === 'kimono') return { slot: TP, len: 'wide', grow: 0.01 };
    if (T.sl === 'long') return { slot: TP, len: 'long', grow: T.k === 'hoodie' ? 0.016 : 0.009, cuff: T.k === 'hoodie' || T.k === 'turtle' };
    if (T.sl === 'short') return { slot: TP, len: 'short', grow: 0.009 };
    return null;
  }
  function buildUpperArm(C, O, side) {
    var F = C.female, D = C.D, R = F ? PRF.F : PRF.M, b = new Builder(), sl = sleeveInfo(O);
    b.sph(SK, F ? 0.05 : 0.062, 0, -0.01, 0, 1, 1.05, 1);
    b.lathe(SK, R.arm, 0, 0, 0);
    if (sl) {
      var y1 = sl.len === 'short' ? -0.115 : -D.upArm + 0.002;
      b.sph(sl.slot, (F ? 0.05 : 0.062) + sl.grow, 0, -0.01, 0, 1, 1.05, 1);
      shellT(b, sl.slot, R.arm, y1, 0.035, sl.grow, 1, 1);
      b.ring(TA, profR(R.arm, y1) + sl.grow + 0.002, 0.006, 0, y1, 0);
      if (sl.len === 'wide') { b.box(TP, 0.1, 0.3, 0.2, side * 0.012, -0.2, 0.0, 0, 0, side * 0.04); b.box(PT, 0.1, 0.02, 0.2, side * 0.012, -0.355, 0.0, 0, 0, side * 0.04); }
    }
    return b;
  }
  function buildHand(b, F, L, side, glove) {
    var inw = -side, sc = F ? 0.92 : 1, hs = glove ? GV : SK, y0 = -L, i;
    b.box(hs, 0.026 * sc, 0.07 * sc, 0.066 * sc, 0, y0 - 0.044 * sc, 0.004);
    if (glove) b.cyl(GV, 0.034 * sc, 0.038 * sc, 0.05, 0, y0 - 0.002, 0, 0, 0, 0, 10);
    var lens = [[0.032, 0.026], [0.036, 0.03], [0.033, 0.027], [0.027, 0.022]], zs = [0.026, 0.009, -0.009, -0.026];
    for (i = 0; i < 4; i++) {
      var z = zs[i] * sc, l1 = lens[i][0] * sc, l2 = lens[i][1] * sc, fy = y0 - 0.082 * sc;
      b.box(hs, 0.016 * sc, l1, 0.0155 * sc, inw * 0.004, fy - l1 / 2, z, 0, 0, inw * 0.22);
      b.box(hs, 0.015 * sc, l2, 0.0145 * sc, inw * (0.012 + l1 * 0.2), fy - l1 - l2 / 2 + 0.004, z, 0, 0, inw * 0.75);
    }
    b.box(hs, 0.018 * sc, 0.036 * sc, 0.019 * sc, inw * 0.014, y0 - 0.05 * sc, 0.045 * sc, -0.55, 0, inw * 0.3);
    b.box(hs, 0.016 * sc, 0.03 * sc, 0.017 * sc, inw * 0.02, y0 - 0.07 * sc, 0.066 * sc, -0.9, 0, inw * 0.4);
  }
  function buildForeArm(C, O, side) {
    var F = C.female, D = C.D, b = new Builder(), L = D.foreArm, fp = foreProf(F, D), sl = sleeveInfo(O), glove = hasAcc(O, 'gloves');
    b.sph(SK, F ? 0.034 : 0.042, 0, 0, 0);
    b.lathe(SK, fp, 0, 0, 0);
    if (sl && sl.len !== 'short') {
      var y1 = sl.len === 'wide' ? -L * 0.9 : -L + 0.03;
      b.sph(sl.slot, (F ? 0.034 : 0.042) + sl.grow, 0, 0, 0);
      shellT(b, sl.slot, fp, y1, 0.02, sl.grow, 1, 1);
      if (sl.len === 'wide') b.box(TP, 0.11, 0.22, 0.17, side * 0.012, -L * 0.8, 0, 0, 0, side * 0.05);
      if (sl.cuff) { b.ring(JT, profR(fp, y1) + sl.grow + 0.002, 0.012, 0, y1 + 0.006, 0); if (O.top.k === 'hoodie' || O.top.k === 'turtle') b.ring(TA, profR(fp, y1) + sl.grow + 0.002, 0.012, 0, y1 + 0.006, 0); }
      else b.ring(TA, profR(fp, y1) + sl.grow + 0.002, 0.007, 0, y1 + 0.004, 0);
    }
    buildHand(b, F, L, side, glove);
    if (side > 0 && hasAcc(O, 'watch')) { b.ring(GD, profR(fp, -L + 0.045) + 0.012, 0.007, 0, -L + 0.045, 0); b.box(MT, 0.008, 0.034, 0.034, side * (profR(fp, -L + 0.045) + 0.018), -L + 0.045, 0); }
    if (side > 0 && hasAcc(O, 'bracelet')) { b.ring(GD, profR(fp, -L + 0.06) + 0.008, 0.004, 0, -L + 0.06, 0); b.ring(GD, profR(fp, -L + 0.075) + 0.008, 0.004, 0, -L + 0.075, 0); }
    return b;
  }

  // ---------- hair, hats, glasses, head ----------
  function hairBuild(b, C, O, style) {
    var F = C.female, hs = HR, s, i;
    if (style === 'buzz') hs = ST;
    if (F) {
      b.sph(hs, 0.111, 0, 0.136, -0.006, 0.92, 1, 1.02, -0.28, 0, 0, 16, 8, 0, PI * 0.48);
      b.sph(hs, 0.1, 0, 0.13, -0.035, 0.92, 1.0, 0.85);
      for (s = -1; s <= 1; s += 2) { b.sph(hs, 0.05, s * 0.088, 0.14, 0.02, 0.6, 1.0, 1.0); }
      b.sph(hs, 0.07, 0.025, 0.2, 0.065, 1.5, 0.45, 0.8, 0.4, 0, -0.35); // side-swept fringe
    } else {
      if (style === 'buzz') { b.sph(hs, 0.104, 0, 0.134, -0.006, 0.93, 1, 1.04, -0.32, 0, 0, 16, 8, 0, PI * 0.55); b.sph(hs, 0.099, 0, 0.12, -0.03, 0.95, 1.02, 0.88); return; }
      b.sph(hs, 0.107, 0, 0.134, -0.006, 0.93, 1, 1.04, -0.32, 0, 0, 16, 8, 0, PI * 0.55);
      b.sph(hs, 0.097, 0, 0.118, -0.03, 0.95, 1.02, 0.85);
    }
    if (style === 'long' && F) {
      b.sph(HR, 0.1, 0, 0.0, -0.075, 1.0, 2.2, 0.6);
      for (s = -1; s <= 1; s += 2) { b.sph(HR, 0.055, s * 0.098, 0.04, -0.005, 0.6, 2.4, 1.0); b.sph(HR, 0.03, s * 0.09, -0.12, 0.04, 0.8, 2.6, 0.8); }
    } else if (style === 'bob') {
      b.sph(HR, 0.115, 0, 0.065, -0.04, 1.0, 1.0, 0.92);
      for (s = -1; s <= 1; s += 2) b.sph(HR, 0.055, s * 0.1, 0.06, 0.0, 0.6, 1.6, 1.0);
    } else if (style === 'bun') {
      b.sph(HR, 0.052, 0, 0.262, -0.04, 1, 0.85, 1); b.torus(BL, 0.04, 0.005, 0, 0.255, -0.04, PI / 2, 0, 0);
      if (hasAcc(O, 'kanzashi')) { b.beam(GD, -0.03, 0.28, -0.03, 0.06, 0.2, -0.045, 0.004, 0.003, 5); b.sph(AC, 0.014, -0.03, 0.285, -0.03); }
    } else if (style === 'manbun') {
      b.sph(HR, 0.048, 0, 0.225, -0.095, 1, 0.9, 1); b.torus(BL, 0.038, 0.005, 0, 0.222, -0.095, PI / 2, 0, 0);
    } else if (style === 'slick') {
      b.sph(HR, 0.098, 0, 0.158, -0.022, 0.96, 0.8, 1.1, -0.45, 0, 0);
      for (i = 0; i < 4; i++) b.box(HR, 0.012, 0.004, 0.14, (i - 1.5) * 0.04, 0.226 - Math.abs(i - 1.5) * 0.012, 0.0, -0.1, 0, (i - 1.5) * 0.12);
    } else if (style === 'curly') {
      var cr = [[0, 0.24, 0.0], [0.05, 0.23, 0.04], [-0.05, 0.23, 0.04], [0.07, 0.215, -0.02], [-0.07, 0.215, -0.02], [0, 0.235, -0.05], [0.04, 0.22, -0.07], [-0.04, 0.22, -0.07], [0.0, 0.245, 0.05], [0.085, 0.18, 0.0], [-0.085, 0.18, 0.0], [0, 0.2, -0.09]];
      for (i = 0; i < cr.length; i++) b.sph(HR, 0.034, cr[i][0], cr[i][1], cr[i][2], 1, 0.9, 1, 0, 0, 0, 8, 6);
    } else if (style === 'undercut') {
      b.sph(HR, 0.085, 0.0, 0.2, 0.03, 0.95, 0.68, 1.3, -0.25, 0, 0);
      b.sph(HR, 0.07, 0.0, 0.225, 0.075, 0.9, 0.55, 0.9, -0.55, 0, 0);
    }
    if (style === 'slick' || style === 'manbun' || style === 'undercut') { /* ears free */ }
  }
  function buildTail(C, O) {
    var b = new Builder(), st = O.hair || 'pony', F = C.female;
    if (st === 'pony') {
      b.ring(BL, 0.022, 0.008, 0, -0.012, 0); b.sph(HR, 0.03, 0, -0.03, 0, 1, 1.1, 0.9);
      b.lathe(HR, [[0.001, -0.36], [0.008, -0.34], [0.022, -0.27], [0.033, -0.16], [0.036, -0.07], [0.026, -0.01], [0.001, 0.01]], 0, 0, 0, 1, 0.8);
      return b;
    }
    if (st === 'braid') {
      b.ring(BL, 0.02, 0.007, 0, -0.012, 0);
      for (var i = 0; i < 9; i++) { var y = -0.04 - i * 0.034, r = 0.03 - i * 0.002; b.sph(HR, r, (i % 2 ? 0.008 : -0.008), y, 0, 1, 1.1, 0.95, 0, 0, 0, 8, 6); }
      b.ring(BL, 0.014, 0.005, 0, -0.34, 0);
      return b;
    }
    return null;
  }
  function hatBuild(b, H, C) {
    var k = H.k, F = C.female, s;
    if (k === 'none') return;
    if (k === 'cap') {
      if (H.flat) { // peaked guard cap
        b.cyl(HT, 0.108, 0.118, 0.07, 0, 0.19, -0.005, 0, 0, 0, 16); b.cyl(HT, 0.118, 0.118, 0.012, 0, 0.158, -0.005, 0, 0, 0, 16);
        b.cyl(HT, 0.125, 0.108, 0.01, 0, 0.228, -0.002, 0.08, 0, 0, 16); b.box(HU, 0.12, 0.01, 0.075, 0, 0.152, 0.115, 0.14, 0, 0); b.box(GD, 0.03, 0.03, 0.006, 0, 0.19, 0.118);
      } else {
        b.sph(HT, 0.116, 0, 0.145, -0.006, 0.95, 0.9, 1.05, -0.1, 0, 0, 16, 8, 0, PI * 0.54);
        b.box(HU, 0.12, 0.008, 0.095, 0, 0.152, 0.12, 0.12, 0, 0); b.sph(HU, 0.01, 0, 0.255, -0.004);
      }
    } else if (k === 'beanie') {
      b.sph(HT, 0.118, 0, 0.14, -0.004, 0.94, 1.0, 1.03, 0, 0, 0, 16, 9, 0, PI * 0.6); b.ring(HU, 0.108, 0.016, 0, 0.152, -0.005, 0.95, 1.0); b.sph(HU, 0.026, 0, 0.255, -0.004);
    } else if (k === 'bucket') {
      b.lathe(HT, [[0.098, 0.155], [0.095, 0.2], [0.07, 0.236], [0.001, 0.24]], 0, 0, -0.004, 1, 1, 16);
      b.lathe(HT, [[0.098, 0.155], [0.15, 0.143], [0.168, 0.128]], 0, 0, -0.004, 1, 1, 16);
      b.ring(HU, 0.097, 0.007, 0, 0.178, -0.004);
    } else if (k === 'hardhat') {
      b.sph(HT, 0.123, 0, 0.145, -0.004, 0.94, 0.92, 1.04, -0.08, 0, 0, 16, 8, 0, PI * 0.54);
      b.box(HT, 0.04, 0.018, 0.22, 0, 0.268, 0); b.box(HU, 0.125, 0.012, 0.075, 0, 0.152, 0.118, 0.1, 0, 0); b.ring(HU, 0.113, 0.006, 0, 0.158, -0.004);
    } else if (k === 'headband') {
      b.ring(HT, 0.106, 0.011, 0, 0.176, -0.005, 0.95, 1.02, -0.18);
    } else if (k === 'bandana') {
      b.ring(HT, 0.108, 0.016, 0, 0.17, -0.005, 0.95, 1.02, -0.1);
      b.sph(HT, 0.1, 0, 0.18, -0.01, 0.94, 0.7, 1.02, -0.2, 0, 0, 14, 6, 0, PI * 0.35);
      b.box(HU, 0.03, 0.09, 0.012, 0.025, 0.115, -0.115, 0.2, 0, 0.15); b.box(HU, 0.03, 0.08, 0.012, -0.02, 0.12, -0.115, 0.2, 0, -0.2);
    }
  }
  function glassesBuild(b, O) {
    var g = O.gl; if (!g || g === 'none') return; var y = 0.131, z = 0.1, i, s;
    if (g === 'round') {
      for (s = -1; s <= 1; s += 2) { b.torus(GF, 0.0215, 0.0025, s * 0.036, y, z, 0, 0, 0); b.sph(GL, 0.02, s * 0.036, y, z - 0.002, 1, 1, 0.06, 0, 0, 0, 10, 6); b.beam(GF, s * 0.057, y, z - 0.004, s * 0.098, y + 0.004, 0.0, 0.0022, 0.0022, 4); }
      b.beam(GF, -0.015, y + 0.004, z, 0.015, y + 0.004, z, 0.0022, 0.0022, 4);
    } else if (g === 'shades' || g === 'square') {
      for (s = -1; s <= 1; s += 2) { b.box(GL, 0.046, g === 'square' ? 0.032 : 0.036, 0.008, s * 0.038, y, z - 0.003); b.box(GF, 0.05, 0.004, 0.01, s * 0.038, y + (g === 'square' ? 0.018 : 0.02), z - 0.002); b.beam(GF, s * 0.06, y + 0.004, z - 0.004, s * 0.099, y + 0.006, 0.0, 0.0028, 0.0028, 4); if (g === 'square') b.box(GF, 0.05, 0.003, 0.01, s * 0.038, y - 0.017, z - 0.002); }
      b.box(GF, 0.02, 0.006, 0.008, 0, y + 0.01, z - 0.003);
    } else if (g === 'aviator') {
      for (s = -1; s <= 1; s += 2) { b.sph(GL, 0.026, s * 0.037, y - 0.004, z - 0.003, 1.0, 1.05, 0.12, 0, 0, 0, 10, 8); b.torus(GF, 0.026, 0.0022, s * 0.037, y - 0.004, z - 0.002, 0, 0, 0); b.beam(GF, s * 0.062, y + 0.006, z - 0.004, s * 0.099, y + 0.008, 0.0, 0.0022, 0.0022, 4); }
      b.beam(GF, -0.012, y + 0.014, z - 0.002, 0.012, y + 0.014, z - 0.002, 0.0022, 0.0022, 4);
    }
  }
  function buildHead(C, O) {
    var F = C.female, b = new Builder(), s;
    if (!F) {
      b.sph(SK, 0.105, 0, 0.13, 0, 0.9, 1, 1, 0, 0, 0, 16, 12);
      b.sph(SK, 0.09, 0, 0.06, 0.018, 0.84, 0.62, 0.92, 0, 0, 0, 14, 10);
      b.sph(SK, 0.03, 0, 0.03, 0.07, 1.3, 0.9, 0.9);
      for (s = -1; s <= 1; s += 2) {
        b.sph(SK, 0.028, s * 0.048, 0.098, 0.07, 1, 0.8, 0.8);
        b.sph(SK, 0.026, s * 0.094, 0.115, -0.005, 0.35, 0.75, 0.55);
        b.box(SK, 0.036, 0.007, 0.012, s * 0.036, 0.152, 0.093, 0, 0, -s * 0.1);
      }
      b.box(SK, 0.022, 0.052, 0.03, 0, 0.108, 0.098, -0.22, 0, 0);
      b.sph(SK, 0.015, 0, 0.086, 0.112, 1.15, 0.9, 1);
    } else {
      b.sph(SK, 0.1, 0, 0.128, 0, 0.9, 1, 1, 0, 0, 0, 16, 12);
      b.sph(SK, 0.085, 0, 0.062, 0.016, 0.76, 0.6, 0.9, 0, 0, 0, 14, 10);
      b.sph(SK, 0.022, 0, 0.034, 0.064, 1.1, 0.9, 0.9);
      for (s = -1; s <= 1; s += 2) {
        b.sph(SK, 0.026, s * 0.045, 0.1, 0.066, 1, 0.8, 0.8);
        b.sph(SK, 0.024, s * 0.09, 0.115, -0.005, 0.35, 0.75, 0.55);
        if (hasAcc(O, 'earrings')) { b.sph(GD, 0.008, s * 0.095, 0.092, 0.0); b.beam(GD, s * 0.095, 0.09, 0.0, s * 0.095, 0.062, 0.0, 0.0025, 0.0025, 4); b.sph(GD, 0.01, s * 0.095, 0.058, 0.0); }
      }
      b.box(SK, 0.017, 0.045, 0.024, 0, 0.108, 0.093, -0.25, 0, 0);
      b.sph(SK, 0.012, 0, 0.088, 0.104, 1.15, 0.9, 1);
    }
    if (!F) for (s = -1; s <= 1; s += 2) { if (hasAcc(O, 'earring')) b.torus(GD, 0.017, 0.0028, s * 0.094, 0.08, 0.0, 0, PI / 2, 0); }
    hairBuild(b, C, O, O.hair || (F ? 'pony' : 'short'));
    hatBuild(b, O.hat || { k: 'none' }, C);
    glassesBuild(b, O);
    return b;
  }
  // ---------- pose keys ----------
  var KEYS = ['legLx', 'legRx', 'legLz', 'legRz', 'kneeL', 'kneeR', 'armLx', 'armLz', 'elbowL', 'armRx', 'armRz', 'elbowR',
    'lean', 'twist', 'sideLean', 'headX', 'headY', 'headZ', 'bodyY', 'bodyRx', 'bodyRz', 'hipSway', 'hipYaw', 'hipShift'];
  var RATEMAP = { lean: 10, headX: 9, headY: 7, headZ: 7, bodyRx: 7, bodyRz: 6, hipSway: 10, hipYaw: 12, hipShift: 10, sideLean: 8, bodyY: 16,
    armLx: 18, armLz: 18, elbowL: 18, armRx: 18, armRz: 18, elbowR: 18, twist: 16 };
  var RATES = KEYS.map(function (k) { return RATEMAP[k] || 14; });
  function newPose() { var o = {}; for (var i = 0; i < KEYS.length; i++) o[KEYS[i]] = 0; return o; }
  function zeroPose(o) { for (var i = 0; i < KEYS.length; i++) o[KEYS[i]] = 0; }
  function copyPose(dst, src) { for (var i = 0; i < KEYS.length; i++) dst[KEYS[i]] = src[KEYS[i]]; }

  function pivot(parent, x, y, z) { var g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; }

  // =====================================================================
  //  CHARACTER ASSEMBLY / OUTFIT LOOK
  // =====================================================================
  var PARTS = ['pelvis', 'hipL', 'hipR', 'kneeL', 'kneeR', 'spine', 'head', 'shL', 'shR', 'elL', 'elR'];
  function C3(h) { return new THREE.Color(h); }
  function palFor(ch, O) {
    var b = ch.base, p = [], i, k = 1.07;
    for (i = 0; i < NSLOT; i++) p.push(new THREE.Color(0xffffff));
    var T = O.top, B = O.bottom, S = O.shoe, J = O.jacket || { k: 'none' }, H = O.hat || { k: 'none' };
    p[SK].setHex(b.skin); p[HR].setHex(O.hc != null ? O.hc : b.hair); p[ST].setHex(b.skin).lerp(C3(b.hair), 0.42);
    p[TP].setHex(T.c).multiplyScalar(k); p[TA].setHex(T.tc != null ? T.tc : shade(T.c, 0.7)); p[PT].setHex(T.pc != null ? T.pc : shade(T.c, 0.82)).multiplyScalar(k);
    p[BT].setHex(B.c).multiplyScalar(k); p[BA].setHex(B.tc != null ? B.tc : shade(B.c, 0.7)); p[LL].setHex(b.skin);
    p[SH].setHex(S.c).multiplyScalar(k); p[SO].setHex(S.s != null ? S.s : 0x222222);
    p[LC].setHex(S.socks != null ? S.socks : 0xf1f1f1);
    p[EW].setHex(0xf1ede4); p[IR].setHex(b.iris); p[LP].setHex(b.lips); p[BR].setHex(b.hair).multiplyScalar(0.85);
    p[GD].setHex(0xd8b04a); p[BL].setHex(O.beltC != null ? O.beltC : 0x2a1d14); p[MT].setHex(0x9a9ca0);
    p[JK].setHex(J.c != null ? J.c : 0x333333).multiplyScalar(k); p[JT].setHex(J.tc != null ? J.tc : shade(J.c != null ? J.c : 0x333333, 0.6));
    p[HT].setHex(H.c != null ? H.c : 0x333333).multiplyScalar(k); p[HU].setHex(H.tc != null ? H.tc : shade(H.c != null ? H.c : 0x333333, 0.68));
    var lens = O.gl === 'shades' ? 0x14171c : (O.gl === 'aviator' ? 0x5a4524 : 0x8ec4e6);
    p[GL].setHex(lens); p[GF].setHex(O.glc != null ? O.glc : 0x222222);
    p[AC].setHex(O.ac != null ? O.ac : 0xd8b04a); p[GV].setHex(O.glove != null ? O.glove : 0x222222);
    p[TX].setHex(O.tie ? O.tie.c : 0xaa2233).multiplyScalar(k);
    return p;
  }
  function buildAllParts(ch, O) {
    var at = ch.atlas, e = {}, pal = palFor(ch, O), uv = { uv: !!at }, tb;
    if (at) setAtlasCells(at, O);
    e.pelvis = buildPelvis(ch, O).build(uv);
    e.hipL = buildThigh(ch, O, 1).build(uv); e.hipR = buildThigh(ch, O, -1).build(uv);
    e.kneeL = buildShin(ch, O).build(uv); e.kneeR = e.kneeL;
    e.spine = buildTorso(ch, O).build(uv);
    e.head = buildHead(ch, O).build({ uv: !!at, face: true });
    e.shL = buildUpperArm(ch, O, 1).build(uv); e.shR = buildUpperArm(ch, O, -1).build(uv);
    e.elL = buildForeArm(ch, O, 1).build(uv); e.elR = buildForeArm(ch, O, -1).build(uv);
    tb = buildTail(ch, O); e.tail = tb ? tb.build(uv) : null;
    for (var k in e) if (e[k]) paint(e[k], pal, at);
    e.O = O;
    return e;
  }
  function disposeEntry(e, keep) {
    if (!e) return; var done = [];
    for (var k in e) { var g = e[k]; if (g && g.dispose && done.indexOf(g) < 0 && g !== keep) { done.push(g); g.dispose(); } }
  }
  function lookIdx(ch) { return ch.preview != null ? ch.preview : ch.outfit; }
  function refreshFace(ch, O) {
    var at = ch.atlas; if (!at) return;
    _seed = ch.female ? 777 : 888;
    drawFace(at.g, 0, 256, ch.female, ch.base, { lip: O.lip, stubble: O.stubble, freckles: ch.base.freckles });
    at.tex.needsUpdate = true;
  }
  function applyLook(ch) {
    var idx = lookIdx(ch); if (ch.shown === idx) return;
    var O = ch.outfits[idx]; if (!O) return;
    var e = ch.cache[idx];
    if (!e) {
      e = buildAllParts(ch, O); ch.cache[idx] = e; ch.cacheOrder.push(idx);
      while (ch.cacheOrder.length > 4) {
        var old = ch.cacheOrder.shift();
        if (old !== idx && old !== ch.shown && ch.cache[old]) { disposeEntry(ch.cache[old]); delete ch.cache[old]; } else ch.cacheOrder.push(old);
        if (ch.cacheOrder.length > 6) break;
      }
    }
    refreshFace(ch, O);
    var m = ch.mesh, i;
    for (i = 0; i < PARTS.length; i++) m[PARTS[i]].geometry = e[PARTS[i]];
    m.kneeR.geometry = e.kneeL;
    ch.geos = [];
    for (i = 0; i < PARTS.length; i++) if (ch.geos.indexOf(e[PARTS[i]]) < 0) ch.geos.push(e[PARTS[i]]);
    if (ch.parts.pony) { ch.parts.pony.visible = !!e.tail; if (e.tail) ch.mesh.pony.geometry = e.tail; }
    ch.shown = idx; ch.curO = O;
  }
  function paintCharacter(ch) { ch.shown = -1; applyLook(ch); }

  function buildCharacter(def) {
    var F = def.female, D = def.D;
    var ch = {
      id: def.id, name: def.name, female: F, D: D, base: def.base, outfits: def.outfits, outfit: 0, outfitSeed: 0, preview: null, shown: -1, curO: null,
      cache: {}, cacheOrder: [], owned: [def.outfits[0].id],
      pos: new V3(), yaw: 0, camYaw: 0, wIndex: 1, C: newPose(), T: newPose(), meshes: [], geos: [], weapons: [], wobj: [], parts: {}, mesh: {},
      phase: 0, lastStep: 0, idleKind: 0, idleT: 4 + Math.random() * 3, landT: 0, landDur: 0.25, prevYaw: 0, prevSpeed: 0,
      runAmt: 0, pony: { a: 0.3, v: 0, z: 0, vz: 0 }, turnPh: 0, rag: null, phoneKind: 0, phoneT: 3 + Math.random() * 4,
      seed: Math.random() * 10, grounded: true, moving: false, ikL: new V3(), ikOn: false, ikW: 0, wk: 0
    };
    ch.atlas = makeAtlas(ch);
    ch.mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (ch.atlas) ch.mat.map = ch.atlas.tex;
    var root = new THREE.Group(); root.rotation.order = 'YXZ'; ch.root = root;
    function addMesh(name, parent) {
      var m = new THREE.Mesh(new THREE.BufferGeometry(), ch.mat);
      parent.add(m); ch.meshes.push(m); ch.mesh[name] = m; return m;
    }
    var pr = ch.parts;
    pr.pelvis = pivot(root, 0, D.hipY, 0); addMesh('pelvis', pr.pelvis);
    pr.hipL = pivot(pr.pelvis, D.hipX, 0, 0); addMesh('hipL', pr.hipL);
    pr.hipR = pivot(pr.pelvis, -D.hipX, 0, 0); addMesh('hipR', pr.hipR);
    pr.kneeL = pivot(pr.hipL, 0, -D.thigh, 0); addMesh('kneeL', pr.kneeL);
    pr.kneeR = pivot(pr.hipR, 0, -D.thigh, 0); addMesh('kneeR', pr.kneeR);
    pr.spine = pivot(pr.pelvis, 0, D.spineY, 0); addMesh('spine', pr.spine);
    pr.head = pivot(pr.spine, 0, D.neckY, 0); addMesh('head', pr.head);
    pr.pony = pivot(pr.head, 0, 0.19, -0.1); addMesh('pony', pr.pony);
    pr.shL = pivot(pr.spine, D.shX, D.shY, 0); addMesh('shL', pr.shL);
    pr.shR = pivot(pr.spine, -D.shX, D.shY, 0); addMesh('shR', pr.shR);
    pr.elL = pivot(pr.shL, 0, -D.upArm, 0); addMesh('elL', pr.elL);
    pr.elR = pivot(pr.shR, 0, -D.upArm, 0); addMesh('elR', pr.elR);
    pr.handL = pivot(pr.elL, 0, -D.foreArm - 0.06, 0.01);
    pr.handR = pivot(pr.elR, 0, -D.foreArm - 0.06, 0.01);
    for (var i = 0; i < WDEFS.length; i++) {
      var wo = makeWeaponObj(WDEFS[i]);
      wo.obj.visible = false; pr.handR.add(wo.obj); ch.weapons.push(wo.obj); ch.wobj.push(wo);
    }
    ch.tank = makeFlameTank(); ch.tank.visible = false; pr.spine.add(ch.tank);
    ch.phone = new THREE.Mesh(PHONE_GEO, WEAP_MAT); ch.phone.visible = false; pr.handR.add(ch.phone);
    ch.blob = new THREE.Mesh(new THREE.CircleGeometry(0.5, 14),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    ch.blob.rotation.x = -PI / 2; ch.blob.visible = false;
    applyLook(ch);
    return ch;
  }

  function applyShadowSettings() {
    var on = shadowsOn();
    for (var c = 0; c < CHL.length; c++) {
      var ch = CHL[c], i;
      for (i = 0; i < ch.meshes.length; i++) { ch.meshes[i].castShadow = on; ch.meshes[i].receiveShadow = false; }
      for (i = 0; i < ch.weapons.length; i++) ch.weapons[i].traverse(function (o) { if (o.isMesh) o.castShadow = on; });
      ch.phone.castShadow = on;
    }
  }

  // ---------- outfit API ----------
  function outfitIndex(ch, key) {
    var n = ch.outfits.length, i;
    if (key == null) return -1;
    if (typeof key === 'string') {
      for (i = 0; i < n; i++) if (ch.outfits[i].id === key || ch.outfits[i].name === key) return i;
      if (/^\d+$/.test(key)) key = parseInt(key, 10); else return -1;
    }
    if (typeof key === 'number' && isFinite(key)) return Math.abs(Math.floor(key)) % n; // legacy numeric seed -> catalog index
    return -1;
  }
  function charOf(id) { return CH[id] || (id === 'luna' ? CH.lucia : (id === 'jace' ? CH.jason : null)) || act; }
  function setOutfit(seed, id) {
    var ch = charOf(id); if (!ch) return false;
    var idx = outfitIndex(ch, seed); if (idx < 0) return false;
    ch.outfit = idx; ch.outfitSeed = idx; ch.preview = null;
    var oid = ch.outfits[idx].id; if (ch.owned.indexOf(oid) < 0) ch.owned.push(oid);
    applyLook(ch); saveDirty = true;
    emit('playerOutfit', { id: ch.id, outfit: idx, outfitId: oid, name: ch.outfits[idx].name });
    return true;
  }
  P.setOutfit = setOutfit;
  P.previewOutfit = function (id, outfitId) {
    var ch = charOf(id); if (!ch) return false;
    if (outfitId == null) { ch.preview = null; applyLook(ch); emit('outfitPreview', { id: ch.id, outfitId: null }); return true; }
    var idx = outfitIndex(ch, outfitId); if (idx < 0) return false;
    ch.preview = (idx === ch.outfit) ? null : idx; applyLook(ch);
    emit('outfitPreview', { id: ch.id, outfitId: ch.outfits[idx].id });
    return true;
  };
  P.outfitCatalog = function (id) {
    var ch = charOf(id); if (!ch) return [];
    return ch.outfits.map(function (o, i) { return { id: o.id, name: o.name, price: o.price, tags: o.tags.slice(), owned: ch.owned.indexOf(o.id) >= 0, current: i === ch.outfit, previewing: ch.preview === i, index: i }; });
  };
  P.ownedOutfits = function (id) { var ch = charOf(id); return ch ? ch.owned.slice() : []; };
  P.currentOutfit = function (id) { var ch = charOf(id); return ch ? ch.outfits[ch.outfit].id : null; };
  P.getOutfits = function () { var o = {}; for (var i = 0; i < CHL.length; i++) o[CHL[i].id] = CHL[i].outfitSeed; return o; };
  P.outfitNames = function (id) { var ch = charOf(id); return ch ? ch.outfits.map(function (o) { return o.name; }) : []; };
  // colours of what the character currently wears (vehicle driver silhouettes, UI portraits)
  P.getLook = function (id) {
    var ch = charOf(id); if (!ch) return null; var O = ch.curO || ch.outfits[ch.outfit], J = O.jacket || { k: 'none' };
    return { skin: ch.base.skin, hair: O.hc != null ? O.hc : ch.base.hair, top: J.k !== 'none' && J.c != null ? J.c : O.top.c, bottom: O.bottom.c, shoe: O.shoe.c, hat: O.hat && O.hat.k !== 'none' ? O.hat.c : null };
  };
  P.getCharacter = function (id) {
    var ch = charOf(id); if (!ch) return null;
    var st = S(), isAct = ch === act;
    return { id: ch.id, name: ch.name, active: isAct, pos: (isAct && st) ? st.pos.clone() : ch.pos.clone(), yaw: isAct && st ? st.yaw : ch.yaw,
      weapon: WDEFS[isAct ? wIndex : ch.wIndex].id, outfit: ch.outfit, outfitId: ch.outfits[ch.outfit].id, outfitName: ch.outfits[ch.outfit].name };
  };
  P.setCharacterPos = function (id, x, z, yaw) {
    var ch = CH[id]; if (!ch) return false;
    var st = S();
    ch.pos.set(x, groundAt(x, z), z); if (typeof yaw === 'number') { ch.yaw = yaw; ch.camYaw = yaw; }
    if (ch === act && st && !st.vehicle) { st.pos.copy(ch.pos); if (typeof yaw === 'number') { st.yaw = yaw; P.camYaw = yaw; } camInit = false; }
    return true;
  };

  // ---------- persistence (own key; story's save still stores outfit seeds via getOutfits) ----------
  var SAVE_KEY = 'gtaswarm_arms_v8';
  function ls() { try { return window.localStorage || null; } catch (e) { return null; } }
  function saveArms() {
    var s = ls(); if (!s) return;
    try {
      var o = { v: 1, owned: {}, pool: pool, outfits: {}, cur: {}, att: attOwned }, i;
      for (i = 0; i < WDEFS.length; i++) if (WDEFS[i].owned) o.owned[WDEFS[i].id] = 1;
      for (i = 0; i < CHL.length; i++) { o.outfits[CHL[i].id] = CHL[i].owned; o.cur[CHL[i].id] = CHL[i].outfits[CHL[i].outfit].id; }
      s.setItem(SAVE_KEY, JSON.stringify(o));
    } catch (e) {}
  }
  function loadArms() {
    var s = ls(); if (!s) return;
    try {
      var raw = s.getItem(SAVE_KEY); if (!raw) return;
      var o = JSON.parse(raw), i, k;
      if (o.owned) for (i = 0; i < WDEFS.length; i++) if (o.owned[WDEFS[i].id]) WDEFS[i].owned = true;
      if (o.pool) for (k in o.pool) if (pool.hasOwnProperty(k) && typeof o.pool[k] === 'number') pool[k] = clamp(o.pool[k] | 0, 0, AMMO[k].cap);
      syncUnlocked();
      if (o.att && typeof o.att === 'object') for (k in o.att) { var av = o.att[k]; if (ATT_WEAPONS.indexOf(k) < 0 || !av || typeof av !== 'object') continue; for (var ti = 0; ti < ATT_TYPES.length; ti++) if (av[ATT_TYPES[ti]]) (attOwned[k] = attOwned[k] || {})[ATT_TYPES[ti]] = 1; }
      for (i = 0; i < WDEFS.length; i++) applyAttach(WDEFS[i]);
      for (i = 0; i < CHL.length; i++) {
        var ch = CHL[i], list = o.outfits && o.outfits[ch.id];
        if (list && list.length) for (var j = 0; j < list.length; j++) if (outfitIndex(ch, list[j]) >= 0 && typeof list[j] === 'string' && ch.owned.indexOf(list[j]) < 0) ch.owned.push(list[j]);
        var cur = o.cur && o.cur[ch.id]; if (cur) { var ix = outfitIndex(ch, cur); if (ix >= 0) { ch.outfit = ix; ch.outfitSeed = ix; if (ch.owned.indexOf(cur) < 0) ch.owned.push(cur); } }
        applyLook(ch);
      }
    } catch (e) {}
  }

  // =====================================================================
  //  WEAPON MODELS (aim frame: barrel along -y, sights up = +z, hand at origin)
  // =====================================================================
  var W_PAL = null, PHONE_GEO = null, WGEO = {};
  // palette: 0 blued steel, 1 black polymer, 2 wood, 3 steel, 4 olive, 5 red, 6 brass, 7 light wood/tan, 8 lens blue, 9 orange, 10 white, 11 green glass, 12 rag, 13 yellow, 14 dark wood, 15 gunmetal
  var WANCH = { // ejection port (weapon-local) and support-hand grip (handR-local)
    pistol: { eject: [0.02, -0.06, 0.03], lh: [-0.012, -0.035, -0.085] },
    smg: { eject: [0.03, -0.04, 0.03], lh: [0, -0.2, -0.06] },
    uzi: { eject: [0.03, -0.06, 0.03], lh: [0, -0.15, -0.075] },
    shotgun: { eject: [0.03, -0.05, 0.03], lh: [0, -0.3, -0.05] },
    rifle: { eject: [0.03, -0.1, 0.03], lh: [0, -0.32, -0.04] },
    sniper: { eject: [0.035, -0.02, 0.025], lh: [0, -0.3, -0.04] },
    glauncher: { lh: [0, -0.26, -0.075] },
    rocket: { lh: [0, -0.12, -0.085] },
    flamer: { lh: [0, -0.25, -0.06] }
  };
  function bSmg(b) {
    b.box(0, 0.06, 0.34, 0.08, 0, -0.17, 0); b.box(0, 0.04, 0.14, 0.05, 0, -0.12, -0.1);
    b.box(3, 0.03, 0.12, 0.03, 0, -0.4, 0.01); b.box(1, 0.04, 0.1, 0.05, 0, -0.03, -0.06);
    b.box(0, 0.03, 0.16, 0.04, 0, 0.1, -0.01); b.box(3, 0.02, 0.2, 0.015, 0, -0.18, 0.045);
    b.box(3, 0.012, 0.03, 0.025, 0, -0.35, 0.05); b.box(1, 0.04, 0.05, 0.09, 0, -0.1, -0.06);
    b.cyl(3, 0.012, 0.012, 0.1, 0, -0.35, 0.012, 0, 0, 0, 8);
  }
  function geoFor(cls) {
    if (WGEO[cls] !== undefined) return WGEO[cls];
    var b = new Builder(), g;
    switch (cls) {
      case 'fist': WGEO[cls] = null; return null;
      case 'pistol':
        b.box(1, 0.04, 0.15, 0.036, 0, -0.08, -0.008); b.box(0, 0.043, 0.21, 0.032, 0, -0.105, 0.024);
        b.cyl(3, 0.011, 0.011, 0.03, 0, -0.215, 0.02, 0, 0, 0, 8); b.box(3, 0.006, 0.01, 0.01, 0, -0.2, 0.046); b.box(3, 0.02, 0.01, 0.01, 0, 0.0, 0.046);
        b.box(1, 0.038, 0.1, 0.05, 0, -0.025, -0.075, 0.25, 0, 0); b.box(3, 0.036, 0.014, 0.05, 0, 0.0, -0.118, 0.25, 0, 0);
        b.box(1, 0.008, 0.05, 0.028, 0, -0.085, -0.04); b.box(3, 0.01, 0.015, 0.012, 0, -0.09, -0.034);
        for (var si = 0; si < 4; si++) b.box(3, 0.045, 0.003, 0.034, 0, -0.02 - si * 0.008, 0.024);
        break;
      case 'smg': bSmg(b); break;
      case 'shotgun':
        b.cyl(0, 0.022, 0.022, 0.62, 0, -0.36, 0.01, 0, 0, 0, 8); b.cyl(3, 0.016, 0.016, 0.45, 0, -0.3, -0.03, 0, 0, 0, 8);
        b.box(2, 0.05, 0.16, 0.06, 0, -0.42, -0.025); b.box(2, 0.06, 0.24, 0.07, 0, 0.07, -0.01);
        b.box(2, 0.065, 0.05, 0.1, 0, 0.19, -0.03); b.box(1, 0.04, 0.08, 0.05, 0, -0.03, -0.05);
        b.box(0, 0.05, 0.14, 0.06, 0, -0.09, 0); b.sph(3, 0.008, 0, -0.66, 0.036, 1, 1, 1, 0, 0, 0, 6, 4);
        break;
      case 'bat':
        b.cyl(1, 0.014, 0.014, 0.2, 0, -0.06, 0, 0, 0, 0, 8); b.cyl(7, 0.013, 0.036, 0.26, 0, -0.28, 0, 0, 0, 0, 10);
        b.cyl(7, 0.036, 0.038, 0.26, 0, -0.52, 0, 0, 0, 0, 12); b.sph(7, 0.038, 0, -0.65, 0, 1, 0.35, 1, 0, 0, 0, 10, 6);
        b.cyl(7, 0.02, 0.014, 0.03, 0, 0.05, 0, 0, 0, 0, 8); b.cyl(5, 0.0375, 0.0375, 0.012, 0, -0.45, 0, 0, 0, 0, 12); b.cyl(5, 0.0375, 0.0375, 0.012, 0, -0.5, 0, 0, 0, 0, 12);
        break;
      case 'machete':
        b.cyl(1, 0.015, 0.017, 0.11, 0, -0.01, 0, 0, 0, 0, 8); b.box(3, 0.042, 0.012, 0.018, 0, -0.068, 0);
        b.box(3, 0.006, 0.34, 0.07, 0, -0.25, 0.004); b.box(0, 0.011, 0.34, 0.012, 0, -0.25, 0.04);
        b.box(3, 0.006, 0.1, 0.07, 0, -0.5, 0.006, 0, 0, 0); b.box(3, 0.005, 0.07, 0.05, 0, -0.57, 0.012, 0.0, 0, 0); b.box(10, 0.002, 0.34, 0.006, 0.004, -0.25, -0.03);
        for (var mi = 0; mi < 3; mi++) b.sph(3, 0.006, 0.014, -0.03 + mi * 0.03, 0, 1, 1, 1, 0, 0, 0, 5, 4);
        break;
      case 'crowbar':
        b.cyl(15, 0.012, 0.012, 0.62, 0, -0.28, 0, 0, 0, 0, 8); b.cyl(5, 0.0135, 0.0135, 0.14, 0, -0.04, 0, 0, 0, 0, 8);
        b.beam(15, 0, -0.585, 0, 0, -0.66, 0.036, 0.012, 0.012, 6); b.beam(15, 0, -0.66, 0.036, 0, -0.69, 0.076, 0.012, 0.011, 6);
        b.box(15, 0.02, 0.05, 0.012, 0, -0.715, 0.092, 0.9, 0, 0); b.box(3, 0.004, 0.04, 0.006, 0, -0.738, 0.1, 0.9, 0, 0);
        b.beam(15, 0, 0.03, 0, 0, 0.06, -0.03, 0.012, 0.011, 6); b.box(15, 0.024, 0.04, 0.008, 0, 0.085, -0.05, -0.5, 0, 0);
        break;
      case 'uzi':
        b.box(0, 0.05, 0.2, 0.075, 0, -0.08, 0.008); b.box(15, 0.046, 0.18, 0.012, 0, -0.08, 0.05);
        b.cyl(0, 0.011, 0.011, 0.13, 0, -0.22, 0.026, 0, 0, 0, 8); b.cyl(3, 0.018, 0.018, 0.05, 0, -0.19, 0.026, 0, 0, 0, 8);
        b.box(1, 0.04, 0.05, 0.1, 0, -0.025, -0.075, 0.1, 0, 0); b.box(0, 0.032, 0.045, 0.22, 0, -0.03, -0.17, 0.06, 0, 0);
        b.beam(3, 0.02, 0.06, 0.005, 0.02, 0.23, -0.02, 0.004, 0.004, 4); b.beam(3, -0.02, 0.06, 0.005, -0.02, 0.23, -0.02, 0.004, 0.004, 4); b.box(1, 0.04, 0.014, 0.07, 0, 0.24, -0.02);
        b.box(3, 0.006, 0.012, 0.02, 0, -0.22, 0.056); b.box(3, 0.016, 0.01, 0.02, 0, 0.0, 0.054); b.box(0, 0.03, 0.05, 0.012, 0, -0.1, -0.015);
        break;
      case 'rifle':
        b.box(0, 0.045, 0.26, 0.062, 0, -0.03, 0.0); b.box(4, 0.046, 0.26, 0.052, 0, -0.29, 0.004); b.box(4, 0.04, 0.2, 0.03, 0, -0.05, 0.045);
        b.cyl(0, 0.011, 0.011, 0.3, 0, -0.63, 0.012, 0, 0, 0, 8); b.cyl(15, 0.007, 0.007, 0.22, 0, -0.4, 0.038, 0, 0, 0, 6);
        b.cyl(1, 0.017, 0.013, 0.07, 0, -0.78, 0.012, 0, 0, 0, 8); b.box(3, 0.007, 0.012, 0.045, 0, -0.7, 0.04);
        b.box(3, 0.034, 0.1, 0.012, 0, -0.02, 0.058); b.box(3, 0.016, 0.01, 0.02, 0, 0.07, 0.066); b.box(3, 0.026, 0.1, 0.012, 0, -0.17, 0.058);
        b.box(1, 0.032, 0.06, 0.13, 0, -0.06, -0.1, 0.18, 0, 0); b.box(1, 0.032, 0.06, 0.12, 0, -0.11, -0.2, 0.5, 0, 0);
        b.box(1, 0.035, 0.06, 0.09, 0, 0.04, -0.075, -0.35, 0, 0); b.box(1, 0.04, 0.2, 0.06, 0, 0.19, -0.015); b.box(0, 0.044, 0.02, 0.1, 0, 0.3, -0.015);
        b.box(3, 0.01, 0.04, 0.014, 0.027, -0.01, 0.0);
        break;
      case 'sniper':
        b.box(14, 0.05, 0.34, 0.07, 0, 0.12, -0.012); b.box(14, 0.045, 0.34, 0.045, 0, -0.2, -0.016); b.box(14, 0.044, 0.1, 0.02, 0, 0.12, 0.04);
        b.box(0, 0.042, 0.15, 0.05, 0, -0.025, 0.012); b.cyl(0, 0.012, 0.014, 0.62, 0, -0.52, 0.014, 0, 0, 0, 8); b.cyl(0, 0.02, 0.02, 0.06, 0, -0.86, 0.014, 0, 0, 0, 8);
        b.cyl(0, 0.022, 0.022, 0.22, 0, -0.03, 0.08, 0, 0, 0, 10); b.cyl(0, 0.032, 0.026, 0.06, 0, -0.17, 0.08, 0, 0, 0, 10); b.cyl(0, 0.027, 0.023, 0.04, 0, 0.1, 0.08, 0, 0, 0, 10);
        b.cyl(8, 0.029, 0.029, 0.004, 0, -0.2, 0.08, 0, 0, 0, 10); b.box(3, 0.016, 0.02, 0.03, 0, -0.1, 0.05); b.box(3, 0.016, 0.02, 0.03, 0, 0.04, 0.05);
        b.beam(3, 0.02, 0.0, 0.02, 0.06, 0.0, 0.0, 0.0045, 0.0045, 5); b.sph(3, 0.011, 0.065, 0.0, 0.0, 1, 1, 1, 0, 0, 0, 6, 5);
        b.box(1, 0.03, 0.08, 0.05, 0, -0.04, -0.05); b.beam(3, 0.018, -0.3, -0.02, 0.026, -0.46, -0.05, 0.004, 0.004, 4); b.beam(3, -0.018, -0.3, -0.02, -0.026, -0.46, -0.05, 0.004, 0.004, 4);
        b.box(1, 0.05, 0.022, 0.09, 0, 0.3, -0.014);
        break;
      case 'glauncher':
        b.cyl(4, 0.032, 0.034, 0.4, 0, -0.32, 0.01, 0, 0, 0, 12); b.cyl(0, 0.04, 0.04, 0.03, 0, -0.52, 0.01, 0, 0, 0, 12);
        b.cyl(0, 0.06, 0.06, 0.11, 0, -0.07, 0.01, 0, 0, 0, 12);
        for (var gi = 0; gi < 6; gi++) { var ga = gi * TAU / 6; b.sph(1, 0.011, Math.sin(ga) * 0.05, 0.03, 0.01 + Math.cos(ga) * 0.05, 1, 0.4, 1, 0, 0, 0, 6, 4); }
        b.box(4, 0.054, 0.15, 0.075, 0, 0.07, 0.01); b.box(1, 0.04, 0.09, 0.05, 0, 0.06, -0.07, 0.15, 0, 0); b.box(1, 0.036, 0.045, 0.1, 0, -0.26, -0.065); b.beam(15, 0, -0.26, -0.015, 0, -0.26, -0.05, 0.006, 0.006, 4);
        b.box(1, 0.04, 0.22, 0.055, 0, 0.23, -0.015); b.box(3, 0.012, 0.04, 0.05, 0, -0.06, 0.07); b.box(3, 0.006, 0.01, 0.04, 0, -0.5, 0.045);
        b.box(9, 0.057, 0.014, 0.075, 0, -0.07, 0.0);
        break;
      case 'rocket':
        b.cyl(4, 0.05, 0.05, 0.9, 0, -0.08, 0.03, 0, 0, 0, 14); b.cyl(3, 0.075, 0.052, 0.12, 0, 0.42, 0.03, 0, 0, 0, 14); b.cyl(3, 0.052, 0.066, 0.06, 0, -0.56, 0.03, 0, 0, 0, 14);
        b.cyl(15, 0.053, 0.053, 0.02, 0, -0.2, 0.03, 0, 0, 0, 14); b.cyl(13, 0.053, 0.053, 0.02, 0, 0.12, 0.03, 0, 0, 0, 14); b.cyl(13, 0.053, 0.053, 0.02, 0, 0.14, 0.03, 0, 0, 0, 14);
        b.box(3, 0.02, 0.1, 0.04, 0, -0.15, 0.095); b.box(0, 0.032, 0.15, 0.035, 0, -0.02, 0.1); b.cyl(8, 0.014, 0.014, 0.004, 0, -0.1, 0.1, PI / 2, 0, 0, 8);
        b.box(1, 0.036, 0.04, 0.1, 0, -0.1, -0.05); b.box(1, 0.036, 0.05, 0.1, 0, 0.1, -0.06); b.box(1, 0.062, 0.12, 0.045, 0, 0.26, -0.01);
        break;
      case 'flamer':
        b.cyl(0, 0.028, 0.03, 0.4, 0, -0.2, 0.018, 0, 0, 0, 10); b.cyl(3, 0.018, 0.03, 0.1, 0, -0.45, 0.018, 0, 0, 0, 10); b.cyl(15, 0.022, 0.022, 0.03, 0, -0.51, 0.018, 0, 0, 0, 10);
        b.box(1, 0.036, 0.1, 0.05, 0, 0.0, -0.065, 0.2, 0, 0); b.box(1, 0.034, 0.04, 0.09, 0, -0.25, -0.05); b.sph(5, 0.022, 0, -0.08, 0.05, 1, 1, 0.8, 0, 0, 0, 8, 6);
        b.box(9, 0.012, 0.04, 0.012, 0, -0.48, 0.05); b.beam(1, 0, 0.06, -0.05, 0.0, 0.22, -0.2, 0.012, 0.012, 6); b.ring(3, 0.032, 0.006, 0, -0.3, 0.018, 1, 1, 0);
        b.box(1, 0.04, 0.12, 0.04, 0, 0.12, -0.0);
        break;
      case 'grenade':
        b.sph(4, 0.04, 0, -0.045, 0.01, 1, 1.15, 1, 0, 0, 0, 10, 8); b.cyl(3, 0.014, 0.016, 0.03, 0, -0.045, 0.058, PI / 2, 0, 0, 8);
        b.box(3, 0.012, 0.075, 0.006, 0.014, -0.045, 0.05, 0, 0, 0); b.torus(3, 0.014, 0.0028, 0.024, -0.045, 0.07, 0, PI / 2, 0);
        for (var ri = 0; ri < 3; ri++) b.ring(0, 0.0405, 0.0035, 0, -0.045 + (ri - 1) * 0.026, 0.01, 1, 1, PI / 2);
        break;
      case 'smoke':
        b.cyl(15, 0.034, 0.034, 0.14, 0, -0.045, 0.012, PI / 2, 0, 0, 12); b.cyl(13, 0.0345, 0.0345, 0.025, 0, -0.045, 0.012, PI / 2, 0, 0, 12);
        b.cyl(3, 0.02, 0.03, 0.02, 0, -0.045, 0.092, PI / 2, 0, 0, 10); b.box(3, 0.012, 0.06, 0.006, 0.014, -0.045, 0.1); b.torus(3, 0.013, 0.0026, 0.024, -0.045, 0.112, 0, PI / 2, 0);
        b.box(10, 0.06, 0.04, 0.002, 0, -0.045, 0.012);
        break;
      case 'flash':
        b.cyl(10, 0.032, 0.032, 0.13, 0, -0.045, 0.012, PI / 2, 0, 0, 12); b.cyl(8, 0.0325, 0.0325, 0.022, 0, -0.045, 0.045, PI / 2, 0, 0, 12);
        for (var fi = 0; fi < 8; fi++) { var fa = fi * TAU / 8; b.sph(15, 0.006, Math.sin(fa) * 0.032, -0.045, 0.012 + Math.cos(fa) * 0.032, 1, 1, 1, 0, 0, 0, 5, 4); }
        b.cyl(3, 0.02, 0.03, 0.02, 0, -0.045, 0.084, PI / 2, 0, 0, 10); b.box(3, 0.012, 0.06, 0.006, 0.014, -0.045, 0.094); b.torus(3, 0.013, 0.0026, 0.024, -0.045, 0.104, 0, PI / 2, 0);
        break;
      case 'molotov':
        b.cyl(11, 0.036, 0.036, 0.17, 0, -0.045, 0.0, PI / 2, 0, 0, 12); b.sph(11, 0.036, 0, -0.045, 0.085, 1, 1, 0.7, 0, 0, 0, 10, 6, 0, PI / 2);
        b.cyl(11, 0.012, 0.016, 0.075, 0, -0.045, 0.135, PI / 2, 0, 0, 8); b.cyl(11, 0.016, 0.016, 0.01, 0, -0.045, 0.176, PI / 2, 0, 0, 8);
        b.box(12, 0.02, 0.008, 0.05, 0, -0.045, 0.19); b.box(12, 0.012, 0.008, 0.03, 0.006, -0.045, 0.2); b.box(12, 0.075, 0.003, 0.05, 0, -0.045, 0.0);
        b.box(5, 0.02, 0.0035, 0.03, 0, -0.082, 0.002);
        break;
      case 'syringe':
        b.cyl(8, 0.011, 0.011, 0.1, 0, -0.05, 0, 0, 0, 0, 8); b.cyl(5, 0.0095, 0.0095, 0.07, 0, -0.065, 0, 0, 0, 0, 8); b.cyl(3, 0.004, 0.004, 0.06, 0, 0.03, 0, 0, 0, 0, 6);
        b.cyl(3, 0.014, 0.014, 0.006, 0, 0.065, 0, 0, 0, 0, 8); b.box(10, 0.04, 0.006, 0.012, 0, -0.0, 0); b.cyl(3, 0.0022, 0.0022, 0.05, 0, -0.125, 0, 0, 0, 0, 5);
        b.cyl(10, 0.006, 0.01, 0.02, 0, -0.11, 0, 0, 0, 0, 6);
        break;
      default:
        WGEO[cls] = null; return null;
    }
    g = b.build(); paint(g, W_PAL, null);
    WGEO[cls] = g; return g;
  }
  var FLAME_GEO = null;
  function makeWeaponObj(W) {
    var grp = new THREE.Group(), wo = { obj: grp, parts: {}, W: W };
    var g = geoFor(W.cls);
    if (g) { var m = new THREE.Mesh(g, WEAP_MAT); grp.add(m); wo.mesh = m; }
    if (W.cls === 'flamer' || W.cls === 'molotov') {
      if (!FLAME_GEO) { FLAME_GEO = new THREE.ConeGeometry(0.5, 1, 6); FLAME_GEO.translate(0, 0.5, 0); FLAME_GEO.rotateX(PI / 2); }
      var fm = new THREE.Mesh(FLAME_GEO, new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.9, depthWrite: false }));
      if (W.cls === 'flamer') { fm.position.set(0, -0.505, 0.05); fm.scale.set(0.03, 0.03, 0.07); fm.rotation.set(0, 0, 0); }
      else { fm.position.set(0, -0.045, 0.21); fm.scale.set(0.045, 0.045, 0.1); }
      fm.rotation.x = 0; fm.rotation.set(-PI / 2 * 0, 0, 0);
      fm.rotation.set(0, 0, 0); fm.geometry = FLAME_GEO; grp.add(fm); wo.parts.flame = fm;
    }
    if (W.cls === 'rocket') {
      var rg = new THREE.Group(); var rb = new Builder();
      rb.cyl(10, 0.042, 0.042, 0.3, 0, 0, 0, 0, 0, 0, 12); rb.cyl(5, 0.001, 0.042, 0.1, 0, -0.2, 0, 0, 0, 0, 12); rb.cyl(15, 0.044, 0.044, 0.02, 0, 0.05, 0, 0, 0, 0, 12);
      for (var q = 0; q < 4; q++) rb.box(3, 0.004, 0.07, 0.05, Math.sin(q * PI / 2) * 0.05, 0.14, Math.cos(q * PI / 2) * 0.05, 0, q * PI / 2, 0);
      var rgeo = rb.build(); paint(rgeo, W_PAL, null);
      var rm = new THREE.Mesh(rgeo, WEAP_MAT); rm.position.set(0, -0.62, 0.03); rg.add(rm); grp.add(rg); wo.parts.proj = rg;
    }
    if (W.cls === 'glauncher') {
      var gb = new Builder(); gb.sph(4, 0.027, 0, 0, 0, 1, 1.5, 1, 0, 0, 0, 8, 6); gb.cyl(6, 0.02, 0.02, 0.02, 0, 0.04, 0, 0, 0, 0, 8);
      var ggeo = gb.build(); paint(ggeo, W_PAL, null);
      var gm = new THREE.Mesh(ggeo, WEAP_MAT); gm.position.set(0, -0.54, 0.01); grp.add(gm); wo.parts.proj = gm;
    }
    var an = WANCH[W.cls]; wo.eject = an && an.eject; wo.lh = an && an.lh;
    return wo;
  }
  var _tankGeo = null;
  function makeFlameTank() {
    if (!_tankGeo) {
      var b = new Builder();
      b.cyl(3, 0.085, 0.085, 0.42, 0.095, 0.3, -0.24, 0, 0, 0, 12); b.sph(3, 0.085, 0.095, 0.51, -0.24, 1, 0.5, 1, 0, 0, 0, 12, 6, 0, PI / 2); b.sph(3, 0.085, 0.095, 0.09, -0.24, 1, 0.5, 1, 0, 0, 0, 12, 6, PI / 2, PI / 2);
      b.cyl(5, 0.085, 0.085, 0.42, -0.095, 0.3, -0.24, 0, 0, 0, 12); b.sph(5, 0.085, -0.095, 0.51, -0.24, 1, 0.5, 1, 0, 0, 0, 12, 6, 0, PI / 2); b.sph(5, 0.085, -0.095, 0.09, -0.24, 1, 0.5, 1, 0, 0, 0, 12, 6, PI / 2, PI / 2);
      b.cyl(13, 0.088, 0.088, 0.03, 0.095, 0.4, -0.24, 0, 0, 0, 12); b.cyl(13, 0.088, 0.088, 0.03, -0.095, 0.4, -0.24, 0, 0, 0, 12);
      b.box(1, 0.3, 0.03, 0.04, 0, 0.42, -0.2); b.box(1, 0.3, 0.03, 0.04, 0, 0.18, -0.2); b.cyl(15, 0.016, 0.016, 0.05, 0, 0.5, -0.24, 0, 0, 0, 6); b.sph(5, 0.02, 0, 0.53, -0.24);
      b.beam(1, -0.12, 0.2, -0.04, -0.12, 0.45, -0.08, 0.016, 0.016, 5); b.beam(1, 0.12, 0.2, -0.04, 0.12, 0.45, -0.08, 0.016, 0.016, 5);
      _tankGeo = b.build(); paint(_tankGeo, W_PAL, null);
    }
    return new THREE.Mesh(_tankGeo, WEAP_MAT);
  }
  function buildWeaponGeos() {
    W_PAL = palFromHex([0x1c1c1f, 0x2b2b30, 0x7a4b25, 0x8a8d92, 0x4a5538, 0xb02a22, 0xc9a14a, 0xb89a64, 0x4aa3e0, 0xe07a1e, 0xe8e8e8, 0x3f7a4a, 0xd8d0b8, 0xd9b82a, 0x3a2216, 0x3a3d42]);
    WEAP_MAT = new THREE.MeshLambertMaterial({ vertexColors: true });
    var PH_PAL = palFromHex([0x15171c, 0x7cc4ff]), b = new Builder();
    b.box(0, 0.012, 0.11, 0.055, 0, -0.04, 0.02);
    b.box(1, 0.014, 0.095, 0.045, 0, -0.04, 0.02);
    PHONE_GEO = b.build(); paint(PHONE_GEO, PH_PAL, null);
  }

  // =====================================================================
  //  FX: tracers, sparks, puffs, shells, additive fire / smoke sprites, scorch decals, shockwave, melee trail
  // =====================================================================
  var glowTex = null, smokeTex = null, fxP = [], shellP = [], decals = [], rings = [], boomLight = null, boomT = 0, trail = null;
  var fireGeo = null;
  function softTex(kind) {
    if (!hasCanvas()) return null;
    var c = document.createElement('canvas'); c.width = c.height = 64; var g = c.getContext('2d'); if (!g) return null;
    var gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    if (kind === 'smoke') { gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); }
    else { gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); }
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  function addTracer(a, b, color, thick) {
    var t = null;
    for (var i = 0; i < tracers.length; i++) if (tracers[i].life <= 0) { t = tracers[i]; break; }
    if (!t) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1), new THREE.MeshBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.9 }));
      m.frustumCulled = false; m.visible = false; G.scene.add(m);
      t = { mesh: m, life: 0 }; tracers.push(t);
    }
    var len = a.distanceTo(b), th = thick || 1;
    t.mesh.material.color.setHex(color || 0xffe080);
    t.mesh.position.copy(a).add(b).multiplyScalar(0.5);
    t.mesh.scale.set(th, th, Math.max(0.01, len));
    t.mesh.lookAt(b);
    t.mesh.visible = true; t.life = 0.07;
  }
  function spawnSparks(p, n, color) {
    if (!sparkGeo) sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
    for (var i = 0; i < n; i++) {
      var s = null;
      for (var j = 0; j < sparks.length; j++) if (sparks[j].life <= 0) { s = sparks[j]; break; }
      if (!s) {
        if (sparks.length > 100) return;
        var m = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color: color }));
        m.visible = false; G.scene.add(m);
        s = { mesh: m, vel: new V3(), life: 0 }; sparks.push(s);
      }
      s.mesh.material.color.setHex(color);
      s.mesh.position.copy(p);
      s.vel.set((Math.random() - 0.5) * 6, Math.random() * 4 + 1, (Math.random() - 0.5) * 6);
      s.life = 0.3 + Math.random() * 0.3; s.mesh.visible = true;
    }
  }
  function spawnPuff(x, y, z, size, color) {
    if (!puffGeo) puffGeo = new THREE.SphereGeometry(0.5, 6, 5);
    var p = null;
    for (var i = 0; i < puffs.length; i++) if (puffs[i].life <= 0) { p = puffs[i]; break; }
    if (!p) {
      if (puffs.length >= 24) return;
      var m = new THREE.Mesh(puffGeo, new THREE.MeshBasicMaterial({ color: 0xc9b99a, transparent: true, opacity: 0.4, depthWrite: false }));
      m.visible = false; G.scene.add(m);
      p = { mesh: m, life: 0, max: 0.5, size: 0.3 }; puffs.push(p);
    }
    p.mesh.material.color.setHex(color || 0xc9b99a);
    p.mesh.position.set(x + (Math.random() - 0.5) * 0.2, y + 0.08, z + (Math.random() - 0.5) * 0.2);
    p.size = size; p.max = 0.45 + Math.random() * 0.2; p.life = p.max;
    p.mesh.scale.setScalar(size); p.mesh.visible = true;
  }
  // soft billboard particle (additive = fire, normal = smoke)
  function fxSpawn(add, x, y, z, vx, vy, vz, life, s0, s1, c0, c1, op, grav, drag) {
    var p = null, i;
    for (i = 0; i < fxP.length; i++) if (fxP[i].life <= 0 && fxP[i].add === add) { p = fxP[i]; break; }
    if (!p) {
      if (fxP.length >= 130) { for (i = 0; i < fxP.length; i++) if (fxP[i].life <= 0) { p = fxP[i]; break; } if (!p) return null; }
      else {
        if (!glowTex) { glowTex = softTex('glow'); smokeTex = softTex('smoke'); }
        var mat = new THREE.SpriteMaterial({ map: add ? glowTex : smokeTex, color: 0xffffff, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, fog: true });
        var sp = new THREE.Sprite(mat); sp.visible = false; sp.frustumCulled = false; G.scene.add(sp);
        p = { sp: sp, add: add, life: 0, max: 1, vel: new V3(), c0: new THREE.Color(), c1: new THREE.Color(), s0: 1, s1: 1, op: 1, grav: 0, drag: 0 }; fxP.push(p);
      }
    }
    if (p.add !== add) { p.sp.material.blending = add ? THREE.AdditiveBlending : THREE.NormalBlending; p.sp.material.map = add ? glowTex : smokeTex; p.sp.material.needsUpdate = true; p.add = add; }
    p.sp.position.set(x, y, z); p.vel.set(vx, vy, vz); p.max = p.life = life; p.s0 = s0; p.s1 = s1; p.c0.setHex(c0); p.c1.setHex(c1); p.op = op == null ? 1 : op;
    p.grav = grav || 0; p.drag = drag || 0; p.sp.visible = true; p.sp.scale.set(s0, s0, 1); p.sp.material.color.copy(p.c0); p.sp.material.opacity = p.op; p.sp.material.rotation = Math.random() * 6.28;
    return p;
  }
  function spawnShell(pos, dir, color) {
    var s = null, i;
    for (i = 0; i < shellP.length; i++) if (shellP[i].life <= 0) { s = shellP[i]; break; }
    if (!s) {
      if (shellP.length >= 26) return;
      var m = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.03, 6), new THREE.MeshBasicMaterial({ color: 0xc9a14a }));
      m.visible = false; G.scene.add(m); s = { mesh: m, vel: new V3(), life: 0, rot: new V3() }; shellP.push(s);
    }
    s.mesh.material.color.setHex(color || 0xc9a14a);
    s.mesh.position.copy(pos); s.vel.copy(dir).multiplyScalar(2.2 + Math.random() * 1.5); s.vel.y += 1.8 + Math.random() * 1.2;
    s.rot.set(Math.random() * 20 - 10, 0, Math.random() * 20 - 10); s.life = 1.8; s.mesh.visible = true;
    if (color === 0xc62828) s.mesh.scale.set(1.5, 1.8, 1.5); else s.mesh.scale.set(1, 1, 1);
  }
  function spawnDecal(x, z, r, life) {
    var d = null, i;
    for (i = 0; i < decals.length; i++) if (decals[i].life <= 0) { d = decals[i]; break; }
    if (!d) {
      if (decals.length >= 8) { d = decals[0]; for (i = 1; i < decals.length; i++) if (decals[i].life < d.life) d = decals[i]; }
      else {
        var m = new THREE.Mesh(new THREE.CircleGeometry(1, 16), new THREE.MeshBasicMaterial({ color: 0x0a0907, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
        m.rotation.x = -PI / 2; m.visible = false; G.scene.add(m); d = { mesh: m, life: 0, max: 1 }; decals.push(d);
      }
    }
    d.mesh.position.set(x, groundAt(x, z) + 0.05, z); d.mesh.scale.setScalar(r); d.life = d.max = life; d.mesh.visible = true; d.mesh.material.opacity = 0.62;
  }
  function spawnRing(x, y, z, R) {
    var r = null, i;
    for (i = 0; i < rings.length; i++) if (rings[i].life <= 0) { r = rings[i]; break; }
    if (!r) {
      if (rings.length >= 4) return;
      var m = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 28), new THREE.MeshBasicMaterial({ color: 0xffe0b0, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      m.rotation.x = -PI / 2; m.visible = false; G.scene.add(m); r = { mesh: m, life: 0, R: 1 }; rings.push(r);
    }
    r.mesh.position.set(x, y + 0.3, z); r.R = R; r.life = 0.5; r.mesh.visible = true; r.mesh.scale.setScalar(0.5);
  }
  function updateFx(dt) {
    var i, t, s, p;
    for (i = 0; i < tracers.length; i++) { t = tracers[i]; if (t.life > 0) { t.life -= dt; if (t.life <= 0) t.mesh.visible = false; } }
    for (i = 0; i < sparks.length; i++) {
      s = sparks[i];
      if (s.life > 0) {
        s.life -= dt; s.vel.y -= 14 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        if (s.mesh.position.y < 0.02) { s.mesh.position.y = 0.02; s.vel.set(0, 0, 0); }
        if (s.life <= 0) s.mesh.visible = false;
      }
    }
    for (i = 0; i < puffs.length; i++) {
      p = puffs[i];
      if (p.life > 0) {
        p.life -= dt;
        if (p.life <= 0) { p.mesh.visible = false; continue; }
        var f = p.life / p.max;
        p.mesh.scale.setScalar(p.size * (1 + (1 - f) * 1.8));
        p.mesh.material.opacity = 0.4 * f;
        p.mesh.position.y += dt * 0.5;
      }
    }
    for (i = 0; i < fxP.length; i++) {
      p = fxP[i];
      if (p.life > 0) {
        p.life -= dt;
        if (p.life <= 0) { p.sp.visible = false; continue; }
        var u = 1 - p.life / p.max;
        p.vel.y += p.grav * dt; if (p.drag) { var dk = Math.max(0, 1 - p.drag * dt); p.vel.x *= dk; p.vel.z *= dk; p.vel.y *= (p.add ? 1 : dk); }
        p.sp.position.addScaledVector(p.vel, dt);
        var sz = p.s0 + (p.s1 - p.s0) * u; p.sp.scale.set(sz, sz, 1);
        p.sp.material.color.copy(p.c0).lerp(p.c1, Math.min(1, u * 1.4));
        p.sp.material.opacity = p.op * (p.add ? (1 - u * u) : Math.min(1, (1 - u) * 1.6) * Math.min(1, u * 8 + 0.3));
      }
    }
    for (i = 0; i < shellP.length; i++) {
      s = shellP[i];
      if (s.life > 0) {
        s.life -= dt; s.vel.y -= 14 * dt; s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.rot.x * dt; s.mesh.rotation.z += s.rot.z * dt;
        var gyy = groundAt(s.mesh.position.x, s.mesh.position.z) + 0.01;
        if (s.mesh.position.y < gyy) { s.mesh.position.y = gyy; s.vel.y = Math.abs(s.vel.y) * 0.35; s.vel.x *= 0.5; s.vel.z *= 0.5; s.rot.multiplyScalar(0.4); if (s.vel.y < 0.4) s.vel.y = 0; }
        if (s.life <= 0) s.mesh.visible = false;
      }
    }
    for (i = 0; i < decals.length; i++) { s = decals[i]; if (s.life > 0) { s.life -= dt; if (s.life <= 0) s.mesh.visible = false; else s.mesh.material.opacity = 0.62 * Math.min(1, s.life / 6); } }
    for (i = 0; i < rings.length; i++) { s = rings[i]; if (s.life > 0) { s.life -= dt; if (s.life <= 0) { s.mesh.visible = false; continue; } var ru = 1 - s.life / 0.5; s.mesh.scale.setScalar(0.5 + ru * s.R); s.mesh.material.opacity = 0.7 * (1 - ru); } }
    if (boomT > 0) { boomT -= dt; boomLight.intensity = Math.max(0, boomT * 18); }
    if (flashT > 0) { flashT -= dt; if (flashT <= 0) { flashGroup.visible = false; flashLight.intensity = 0; } }
  }

  // =====================================================================
  //  RAY TESTS
  // =====================================================================
  function rayCyl(o, d, cx, cz, r, y0, y1, maxT) {
    var ox = o.x - cx, oz = o.z - cz;
    var a = d.x * d.x + d.z * d.z;
    if (a < 1e-8) return -1;
    var b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - r * r;
    var disc = b * b - 4 * a * c;
    if (disc < 0) return -1;
    var t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t < 0 || t > maxT) return -1;
    var y = o.y + d.y * t;
    return (y >= y0 && y <= y1) ? t : -1;
  }
  var _t0 = 0, _t1 = 0, _ax = 0;
  function slab(o, d, lo, hi, ax) {
    if (d > -1e-9 && d < 1e-9) return o >= lo && o <= hi;
    var a = (lo - o) / d, b = (hi - o) / d;
    if (a > b) { var t = a; a = b; b = t; }
    if (a > _t0) { _t0 = a; _ax = ax; }
    if (b < _t1) _t1 = b;
    return _t0 <= _t1;
  }
  function rayBox(o, d, c, maxT) {
    _t0 = 0; _t1 = maxT; _ax = 0;
    if (!slab(o.x, d.x, c.minX, c.maxX, 0)) return -1;
    if (!slab(o.y, d.y, 0, c.h || 20, 1)) return -1;
    if (!slab(o.z, d.z, c.minZ, c.maxZ, 2)) return -1;
    return _t0 > 0 ? _t0 : -1;
  }
  function killFeed(text) { emit('killFeed', { text: text }); }
  function targetName(kind) { return kind === 'cop' ? '警察' : '路人'; }
  var HIT_LISTS = ['peds', 'cops', 'vehicles'];
  var HIT_KINDS = ['ped', 'cop', 'veh'];
  var _h = { t: 0, obj: null, kind: null, ax: 0 };
  function castRay(o, dir, maxT, noGround) {
    var best = maxT, hit = null, kind = null, ax = 0;
    for (var li = 0; li < 3; li++) {
      var arr = G.state[HIT_LISTS[li]]; if (!arr) continue;
      var isV = li === 2;
      for (var i = 0; i < arr.length; i++) {
        var ob = arr[i];
        if (!ob || !ob.pos) continue;
        if (!isAlive(ob)) continue;
        if (ob.driver === 'player') continue;
        var r = isV ? (ob.radius || 2) * 0.8 : Math.max(ob.radius || 0.4, 0.4);
        var t = rayCyl(o, dir, ob.pos.x, ob.pos.z, r, ob.pos.y, ob.pos.y + (isV ? 2 : 1.9), best);
        if (t >= 0 && t < best) { best = t; hit = ob; kind = HIT_KINDS[li]; }
      }
    }
    var w = G.world;
    if (w && w.colliders) {
      for (var k = 0; k < w.colliders.length; k++) {
        var tb = rayBox(o, dir, w.colliders[k], best);
        if (tb >= 0 && tb < best) { best = tb; hit = null; kind = 'wall'; ax = _ax; }
      }
    }
    if (!noGround && dir.y < -1e-4) {
      var tg = -o.y / dir.y;
      if (tg > 0 && tg < best) { best = tg; hit = null; kind = 'ground'; ax = 1; }
    }
    _h.t = best; _h.obj = hit; _h.kind = kind; _h.ax = ax;
    return _h;
  }
  function wallBetween(ax, ay, az, bx, by, bz) {
    var w = G.world; if (!w || !w.colliders) return false;
    v3.set(bx - ax, by - ay, bz - az); var L = v3.length(); if (L < 0.01) return false; v3.multiplyScalar(1 / L);
    v2.set(ax, ay, az);
    for (var k = 0; k < w.colliders.length; k++) { var t = rayBox(v2, v3, w.colliders[k], L - 0.3); if (t >= 0 && t < L - 0.3) return true; }
    return false;
  }

  // =====================================================================
  //  WEAPON LOGIC
  // =====================================================================
  var PUNCH_T = 0.32;
  function curW() { return WDEFS[wIndex]; }
  function poolOf(W) { return W.ammoKey ? (pool[W.ammoKey] || 0) : 0; }
  function isCountWeapon(W) { return W.kind === 'throw' || W.kind === 'heal'; }
  function syncWeapon() {
    var W = WDEFS[wIndex], w = P.weapon, res = poolOf(W);
    w.id = W.id; w.name = W.name; w.clip = W.clip; w.max = W.max; w.auto = W.auto; w.melee = !!W.melee; w.slot = W.slot; w.type = W.type; w.kind = W.kind; w.reserve = res;
    if (isCountWeapon(W)) { w.clip = res; w.max = Math.max(res, 1); w.reserve = 0; }
    P.ammo.clip = w.clip; P.ammo.max = w.max; P.ammo.reserve = w.reserve;
  }
  function weaponIndex(i) {
    if (typeof i === 'string') { if (i === 'fist') i = 'fists'; for (var k = 0; k < WDEFS.length; k++) if (WDEFS[k].id === i) return k; return -1; }
    if (typeof i !== 'number' || isNaN(i)) return -1;
    return ((Math.floor(i) % WDEFS.length) + WDEFS.length) % WDEFS.length;
  }
  function ownedOrder() {
    var l = [], i; for (i = 0; i < WDEFS.length; i++) if (WDEFS[i].owned) l.push(WDEFS[i]);
    l.sort(function (a, b) { return a.slot - b.slot || a.index - b.index; });
    return l;
  }
  function cancelActions() {
    if (flaming) emit('weaponSfx', { kind: 'flame', id: 'flamer', on: false });
    P.reloading = false; pumpT = 0; meleeT = 0; throwT = 0; useT = 0; flaming = false; boltT = 0; P.scoped = false;
    if (trail) trail.vis = 0;
  }
  function setWeapon(i, silent) {
    i = weaponIndex(i); if (i < 0) return false;
    var W = WDEFS[i]; if (!W.owned) return false;
    if (i === wIndex && !silent) return true;
    wIndex = i; if (act) act.wIndex = i;
    cancelActions(); slotMem[W.slot] = i;
    if (muzzle) muzzle.position.set(0, W.mz || -0.3, 0.02);
    fireCd = Math.max(fireCd, 0.25);
    syncWeapon();
    if (!silent) { emit('weaponChanged', { weapon: P.weapon }); emit('weaponSfx', { kind: 'draw', id: W.id }); }
    return true;
  }
  P.selectWeapon = setWeapon;
  P.setWeapon = setWeapon;
  function cycleWeapon(dir) {
    var l = ownedOrder(); if (l.length < 2) return;
    var cur = 0, i; for (i = 0; i < l.length; i++) if (l[i].index === wIndex) cur = i;
    setWeapon(l[(cur + dir + l.length) % l.length].index);
  }
  function selectSlot(d) {
    var l = [], i; for (i = 0; i < WDEFS.length; i++) if (WDEFS[i].owned && WDEFS[i].slot === d) l.push(WDEFS[i]);
    if (!l.length) return;
    if (WDEFS[wIndex].slot === d) { var cur = 0; for (i = 0; i < l.length; i++) if (l[i].index === wIndex) cur = i; if (l.length > 1) setWeapon(l[(cur + 1) % l.length].index); return; }
    var mem = WDEFS[slotMem[d]]; setWeapon(mem && mem.owned && mem.slot === d ? mem.index : l[0].index);
  }
  function startReload() {
    var W = WDEFS[wIndex];
    if (W.kind === 'melee' || isCountWeapon(W) || P.reloading || W.clip >= W.max || P.dead || meleeT > 0 || throwT > 0) return;
    if (poolOf(W) <= 0) { if (W.clip <= 0) emit('weaponSfx', { kind: 'dry', id: W.id }); return; }
    P.reloading = true; reloadT = reloadDur = W.reload; reloadEvt = 0; P.scoped = false; flaming = false;
    emit('weaponSfx', { kind: 'reload', id: W.id });
  }
  var reloadDur = 1;
  P.reload = startReload;
  function finishReload() {
    var W = WDEFS[wIndex], take = Math.min(W.max - W.clip, poolOf(W));
    W.clip += take; if (W.ammoKey) pool[W.ammoKey] -= take;
    P.reloading = false; syncWeapon(); saveDirty = true;
    emit('weaponSfx', { kind: 'reload3', id: W.id });
  }
  P.refillAmmo = function () {
    for (var i = 0; i < WDEFS.length; i++) { var W = WDEFS[i]; W.clip = W.max; if (W.ammoKey && W.owned) pool[W.ammoKey] = Math.max(pool[W.ammoKey], Math.min(AMMO[W.ammoKey].cap, Math.max(AMMO[W.ammoKey].start, AMMO[W.ammoKey].pack * 2))); }
    P.reloading = false; syncWeapon(); saveDirty = true;
    emit('weaponChanged', { weapon: P.weapon });
  };
  P.unlockWeapon = function (id) { var i = weaponIndex(id); if (i < 0) return false; WDEFS[i].owned = true; syncUnlocked(); saveDirty = true; return true; };
  function addAmmoKey(key, n) {
    if (!AMMO[key]) return 0;
    var before = pool[key]; pool[key] = clamp(pool[key] + (n | 0), 0, AMMO[key].cap); saveDirty = true;
    return pool[key] - before;
  }
  P.addAmmo = function (idOrKey, n) {
    var i = weaponIndex(idOrKey), key = i >= 0 ? WDEFS[i].ammoKey : idOrKey;
    var r = addAmmoKey(key, n == null ? (AMMO[key] ? AMMO[key].pack : 0) : n); syncWeapon(); return r;
  };
  P.giveWeapon = function (id, ammo) {
    var i = weaponIndex(id); if (i < 0) return false;
    var W = WDEFS[i], was = W.owned; W.owned = true; syncUnlocked();
    if (W.ammoKey) {
      var add = (ammo == null) ? (was ? AMMO[W.ammoKey].pack : Math.max(AMMO[W.ammoKey].pack, W.max)) : ammo;
      addAmmoKey(W.ammoKey, add);
      if (W.kind !== 'melee' && !isCountWeapon(W) && W.clip < W.max) { var t = Math.min(W.max - W.clip, pool[W.ammoKey]); W.clip += t; pool[W.ammoKey] -= t; }
    }
    syncWeapon(); saveDirty = true;
    emit('weaponChanged', { weapon: P.weapon, given: W.id });
    return true;
  };
  P.weaponList = function () {
    var l = WDEFS.slice().sort(function (a, b) { return a.slot - b.slot || a.index - b.index; });
    return l.map(function (W) {
      var res = poolOf(W);
      return { id: W.id, alias: W.id === 'fists' ? 'fist' : undefined, name: W.name, type: W.type, slot: W.slot, slotName: SLOT_NAMES[W.slot], ammoKey: W.ammoKey, owned: !!W.owned, ammo: res, mag: W.max, clip: isCountWeapon(W) ? res : W.clip,
        reserve: isCountWeapon(W) ? 0 : res, price: W.price, ammoPrice: W.ammoPrice, pack: W.ammoKey ? AMMO[W.ammoKey].pack : 0, kind: W.kind, melee: !!W.melee, current: W.index === wIndex, index: W.index,
        att: { sup: P.hasAttachment(W.id, 'sup'), mag: P.hasAttachment(W.id, 'mag'), sight: P.hasAttachment(W.id, 'sight'), grip: P.hasAttachment(W.id, 'grip') }, attTxt: P.attachmentText(W.id), canAttach: ATT_WEAPONS.indexOf(W.id) >= 0 };
    });
  };
  P.ammoPools = function () { var o = {}; for (var k in pool) o[k] = pool[k]; return o; };
  P.buyAmmoPack = function (id) { var i = weaponIndex(id); if (i < 0 || !WDEFS[i].ammoKey) return 0; var r = addAmmoKey(WDEFS[i].ammoKey, AMMO[WDEFS[i].ammoKey].pack); syncWeapon(); return r; };

  // =====================================================================
  //  v8.5 ATTACHMENTS (消音器 / 擴充彈匣 / 紅點瞄準鏡 / 握把) — local only, never sent over the net
  // =====================================================================
  var ATT_WEAPONS = ['pistol', 'smg', 'uzi', 'shotgun', 'rifle', 'sniper'];
  var ATT_TYPES = ['sup', 'mag', 'sight', 'grip'];
  var ATT_INFO = {
    sup: { name: '消音器', short: '消', desc: '槍聲小、NPC 警覺降低；傷害 -8%' },
    mag: { name: '擴充彈匣', short: '彈', desc: '彈匣容量 +50%' },
    sight: { name: '紅點瞄準鏡', short: '瞄', desc: '瞄準時視野更窄、散佈 -40%' },
    grip: { name: '戰術握把', short: '握', desc: '後座力 -30%' }
  };
  var ATT_PRICE = {
    pistol: { sup: 300, mag: 150, sight: 200, grip: 150 }, uzi: { sup: 400, mag: 250, sight: 280, grip: 220 },
    smg: { sup: 400, mag: 250, sight: 280, grip: 220 }, shotgun: { sup: 450, mag: 300, sight: 300, grip: 300 },
    rifle: { sup: 550, mag: 450, sight: 500, grip: 400 }, sniper: { sup: 600, mag: 500, sight: 450, grip: 350 }
  };
  var attOwned = {};
  function attValid(id, type) { return ATT_WEAPONS.indexOf(id) >= 0 && ATT_TYPES.indexOf(type) >= 0; }
  function attOf(W) { return (W && attOwned[W.id]) || ATT_NONE; }
  var ATT_NONE = {};
  function applyAttach(W) {
    if (!W || ATT_WEAPONS.indexOf(W.id) < 0) return;
    var a = attOwned[W.id] || ATT_NONE, b = W._b || (W._b = { max: W.max, dmg: W.dmg, vdmg: W.vdmg, recoil: W.recoil });
    W.max = a.mag ? Math.round(b.max * 1.5) : b.max;
    W.dmg = b.dmg * (a.sup ? 0.92 : 1); W.vdmg = b.vdmg * (a.sup ? 0.92 : 1);
    W.recoil = b.recoil * (a.grip ? 0.7 : 1);
    if (W.clip > W.max) W.clip = W.max;
  }
  P.attachmentTypes = function () { return ATT_TYPES.slice(); };
  P.canAttach = function (id) { return ATT_WEAPONS.indexOf(id === 'fist' ? 'fists' : id) >= 0; };
  P.hasAttachment = function (id, type) { return !!(attOwned[id] && attOwned[id][type]); };
  P.attachmentPrice = function (id, type) { return attValid(id, type) ? ATT_PRICE[id][type] : 0; };
  P.attachmentInfo = function (type) { return ATT_INFO[type] || null; };
  P.attachmentText = function (id) {
    var a = attOwned[id], s = '', i; if (!a) return '';
    for (i = 0; i < ATT_TYPES.length; i++) if (a[ATT_TYPES[i]]) s += ATT_INFO[ATT_TYPES[i]].short;
    return s;
  };
  P.attachmentList = function (id) {
    if (ATT_WEAPONS.indexOf(id) < 0) return [];
    return ATT_TYPES.map(function (t) { return { type: t, name: ATT_INFO[t].name, desc: ATT_INFO[t].desc, price: ATT_PRICE[id][t], owned: P.hasAttachment(id, t) }; });
  };
  // Permanently fit an attachment (no charge here: ui.js spends the money first, like giveWeapon). Returns false if invalid / not owned weapon / already fitted.
  P.giveAttachment = function (id, type) {
    if (!attValid(id, type)) return false;
    var i = weaponIndex(id); if (i < 0 || !WDEFS[i].owned) return false;
    if (P.hasAttachment(id, type)) return false;
    (attOwned[id] = attOwned[id] || {})[type] = 1;
    applyAttach(WDEFS[i]); syncWeapon(); saveDirty = true;
    emit('attachmentChanged', { id: id, type: type });
    emit('weaponChanged', { weapon: P.weapon, attached: type });
    return true;
  };

  // =====================================================================
  //  v8.5 COVER (key Z — C is already the character switch)
  // =====================================================================
  var cover = { on: false, amt: 0, peek: 0, nx: 0, nz: 0, kind: '', ref: null, t: 0, sx: 0, sz: 0 };
  var prevKeyZ = false;
  P.cover = cover; P.inCover = false; P.coverKey = 'Z';
  function coverFind(st) {
    var w = G.world, cs = w && w.colliders, best = null, bm = 1e9, px = st.pos.x, pz = st.pos.z, py = st.pos.y, i, d, dx, dz;
    if (cs) for (i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (px < c.minX - 1.5 || px > c.maxX + 1.5 || pz < c.minZ - 1.5 || pz > c.maxZ + 1.5) continue;
      if (c.kind === 'tree' || c.kind === 'boat') continue;
      var hh = (typeof c.h === 'number' ? c.h : 99) - py; if (hh < 0.7 || hh > 1.9) continue;
      if (Math.max(c.maxX - c.minX, c.maxZ - c.minZ) < 1.2) continue;
      var cx = clamp(px, c.minX, c.maxX), cz = clamp(pz, c.minZ, c.maxZ);
      dx = px - cx; dz = pz - cz; d = Math.sqrt(dx * dx + dz * dz);
      if (d < 0.001 || d > RADIUS + 0.9) continue;
      if (d - RADIUS < bm) { bm = d - RADIUS; best = { kind: 'box', ref: c, nx: dx / d, nz: dz / d, sx: cx + dx / d * (RADIUS + 0.12), sz: cz + dz / d * (RADIUS + 0.12) }; }
    }
    var vs = G.state.vehicles || [];
    for (i = 0; i < vs.length; i++) {
      var v = vs[i]; if (!v || !v.pos || v === st.vehicle) continue;
      if (/bike|boat|heli|plane|bicycle|jet|ski|scooter/.test(String(v.type || ''))) continue;
      dx = px - v.pos.x; dz = pz - v.pos.z; d = Math.sqrt(dx * dx + dz * dz);
      var r = v.radius || 2;
      if (d < 0.2 || d > r + 0.9) continue;
      if (d - r < bm) { bm = d - r; best = { kind: 'veh', ref: v, nx: dx / d, nz: dz / d, sx: px, sz: pz }; }
    }
    return best;
  }
  function coverExit() { cover.on = false; cover.ref = null; P.inCover = false; var s = S(); if (s) s.inCover = false; emit('coverChanged', { on: false }); }
  function coverUpdate(dt, st, keys, can) {
    var zDown = !!keys.KeyZ;
    if (zDown && !prevKeyZ && !st.chatOpen && !G.state.paused) {
      if (cover.on) coverExit();
      else if (can) {
        var f = coverFind(st);
        if (f) {
          cover.on = true; cover.t = 0; cover.kind = f.kind; cover.ref = f.ref; cover.nx = f.nx; cover.nz = f.nz; cover.sx = f.sx; cover.sz = f.sz;
          P.inCover = true; st.inCover = true; emit('coverChanged', { on: true, kind: f.kind });
        }
      }
    }
    prevKeyZ = zDown;
    if (cover.on) {
      cover.t += dt;
      var mv = keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD || keys.ShiftLeft || keys.ShiftRight || keys.Space;
      if (!can || (mv && cover.t > 0.2)) coverExit();
      else if (cover.kind === 'veh') {
        var v = cover.ref, dx = st.pos.x - v.pos.x, dz = st.pos.z - v.pos.z, d = Math.sqrt(dx * dx + dz * dz);
        if (!v.pos || d > (v.radius || 2) + 1.6 || d < 0.1) coverExit(); else { cover.nx = dx / d; cover.nz = dz / d; }
      } else if (cover.t < 0.4) {
        var k = Math.min(1, dt * 12); st.pos.x += (cover.sx - st.pos.x) * k; st.pos.z += (cover.sz - st.pos.z) * k;
      }
      if (cover.on) st.yaw += angDiff(Math.atan2(cover.nx, cover.nz), st.yaw) * Math.min(1, dt * 10);
    }
    cover.amt += ((cover.on ? 1 : 0) - cover.amt) * Math.min(1, dt * 7);
    if (!cover.on && cover.amt < 0.01) cover.amt = 0;
  }
  function coverPost(dt) {   // after P.aiming is known: peek out only while aiming a gun
    var W = WDEFS[wIndex];
    var want = cover.on && P.aiming && W.kind === 'gun' ? 1 : 0;
    cover.peek += (want - cover.peek) * Math.min(1, dt * 9);
  }
  function coverPose(ch) {
    var T = ch.T, a = cover.amt * (1 - 0.5 * cover.peek), b = 1 - a;
    ch.grounded = true; ch.moving = false;
    T.legLx = T.legLx * b - 1.25 * a; T.legRx = T.legRx * b - 1.0 * a;
    T.kneeL = T.kneeL * b + 2.3 * a; T.kneeR = T.kneeR * b + 2.0 * a;
    T.lean += 0.22 * a; T.headX += 0.1 * a; T.hipSway *= b; T.hipShift *= b; T.hipYaw *= b;
  }
  var ATTACK_RE = { cop: 1, gang: 1, ped: 1, net: 1 };
  function coverAttacker(src, px, pz) {
    var st = G.state, best = null, bd = 1e9, i, o, d2, lim = 70 * 70;
    function scan(arr, f) {
      if (!arr) return;
      for (var j = 0; j < arr.length; j++) {
        var q = arr[j]; if (!q || !q.pos || q.alive === false || (f && !f(q))) continue;
        var dx = q.pos.x - px, dz = q.pos.z - pz, d = dx * dx + dz * dz;
        if (d < bd && d < lim) { bd = d; best = q.pos; }
      }
    }
    if (src === 'cop') { scan(st.cops); scan(st.vehicles, function (q) { return q.isCop || q.driver === 'cop'; }); scan(st.helis); }
    else if (src === 'net') { var np = G.net && G.net.players; if (np) for (var k in np) scan([np[k]], function (q) { return !q._hidden && !q.dead; }); }
    else scan(st.peds, function (q) { return q.gang || q.hostile || q.state === 'attack'; });
    return best;
  }
  function coverReduce(n, src) {
    if (!cover.on || cover.amt < 0.6 || cover.peek > 0.5 || !(n > 0) || !ATTACK_RE[src]) return n;
    var st = S(); if (!st) return n;
    var a = coverAttacker(src, st.pos.x, st.pos.z); if (!a) return n;
    var dx = a.x - st.pos.x, dz = a.z - st.pos.z, d = Math.sqrt(dx * dx + dz * dz);
    if (d < 2.5 || Math.abs((a.y || 0) - st.pos.y) > 8) return n;
    if ((dx * -cover.nx + dz * -cover.nz) / d < 0.342) return n;   // within ±70° of the cover's front
    P.coverBlocked = (P.coverBlocked | 0) + 1;
    return n * 0.5;
  }

  // ---------- shooting ----------
  function aimSetup() {
    var st = S(), cam = G.camera;
    cam.updateMatrixWorld(); cam.getWorldDirection(aimDir);
    var e = cam.matrixWorld.elements;
    camR.set(e[0], e[1], e[2]); camU.set(e[4], e[5], e[6]);
    v1.set(st.pos.x, st.pos.y + 1.5, st.pos.z);
    var t0 = clamp(v1.sub(cam.position).dot(aimDir), 0, 30);
    org.copy(cam.position).addScaledVector(aimDir, t0);
    P.mesh.updateMatrixWorld(true);
    muzzle.getWorldPosition(mp);
  }
  function headshotOf(hit, y) { return (y - hit.pos.y) > 1.6; }
  function traceShot(W, dir) {
    var h = castRay(org, dir, W.range || RANGE), hit = h.obj, kind = h.kind;
    endP.copy(org).addScaledVector(dir, h.t);
    addTracer(mp, endP, W.tracer, W.cls === 'sniper' ? 2.2 : 1);
    if (kind === 'ped' || kind === 'cop') {
      var head = headshotOf(hit, endP.y), dmg = W.dmg * (head ? 2 : 1);
      if (typeof hit.takeHit === 'function') hit.takeHit(dmg, 'player');
      spawnSparks(endP, 6, 0xaa1111);
      emit('hit', { pos: endP.clone(), target: hit, weapon: W.id });
      if (!isAlive(hit)) killFeed((head ? '爆頭！' : '') + '擊倒' + targetName(kind));
    } else if (kind === 'veh') {
      if (G.vehicle && G.vehicle.damage) G.vehicle.damage(hit, W.vdmg, dir.x, dir.z, 'bullet');
      spawnSparks(endP, 8, 0xffcc44);
      emit('hit', { pos: endP.clone(), target: hit, weapon: W.id });
      if (hit.dead) killFeed('載具被摧毀');
    } else if (kind) {
      spawnSparks(endP, 7, kind === 'ground' ? 0xb09060 : 0xffdd88);
      if (kind === 'ground') spawnPuff(endP.x, endP.y, endP.z, 0.3, 0xb09878);
      emit('hit', { pos: endP.clone(), target: null, weapon: W.id });
    }
  }
  function muzzleFlash(W, sil) {
    flashGroup.visible = true; flashGroup.scale.setScalar((W.flash || 1) * (sil ? 0.4 : 1));
    flashGroup.rotation.y = Math.random() * 6.28;
    flashLight.intensity = 2.5 * Math.min(2, W.flash || 1) * (sil ? 0.35 : 1); flashT = 0.05; flashLight.position.copy(mp);
  }
  var ejectT = 0, ejectCol = 0xc9a14a;
  function doEject() {
    var wo = act.wobj[wIndex]; if (!wo || !wo.eject) return;
    v1.set(wo.eject[0], wo.eject[1], wo.eject[2]); act.parts.handR.localToWorld(v1);
    v2.copy(camR).addScaledVector(camU, 0.5).normalize();
    spawnShell(v1, v2, ejectCol);
  }
  function fireGun(W) {
    aimSetup();
    var scopedNow = P.scoped && scopeAmt > 0.8, spread = W.spread;
    if (W.cls === 'sniper' && !scopedNow) spread = 0.05;
    if (!P.aiming && W.kind === 'gun') spread *= 1.5;
    var att = attOf(W), sil = !!att.sup;
    if (att.sight && P.aiming) spread *= 0.6;
    for (var i = 0; i < W.pellets; i++) {
      pdir.copy(aimDir);
      if (spread > 0) pdir.addScaledVector(camR, (Math.random() - 0.5) * 2 * spread).addScaledVector(camU, (Math.random() - 0.5) * 2 * spread).normalize();
      traceShot(W, pdir);
    }
    muzzleFlash(W, sil);
    for (var q = 0; q < (sil ? 0 : (W.cls === 'rifle' || W.cls === 'sniper' ? 2 : 1)); q++) spawnPuff(mp.x, mp.y, mp.z, 0.12, 0xd8d8d8);
    emit('shoot', { pos: mp.clone(), dir: aimDir.clone(), weapon: W.id, silenced: sil });
    P.pitch = clamp(P.pitch + W.recoil * (scopedNow ? 0.5 : 1), -1.2, 1.0);
    P.camYaw += (Math.random() - 0.5) * W.recoil * 0.8;
    kick = 1; shotRecent = 1.5; lastCombat = G.state.time || 0;
    shake = Math.max(shake, W.shake);
    ejectCol = W.cls === 'shotgun' ? 0xc62828 : 0xc9a14a;
    if (W.cls === 'shotgun') ejectT = 0.45; else if (W.cls === 'sniper') ejectT = 0.7; else if (W.eject !== false) { ejectT = 0.001; }
    if (W.cls === 'sniper') { boltT = 0.8; emit('weaponSfx', { kind: 'bolt', id: W.id }); }
  }

  // ---------- explosions ----------
  function pedPosOf(o) { return o.pos; }
  function blast(p, R, dmg, vdmg, tag) {
    var st = G.state, i, li, dx, dz, d, fall, nx, nz;
    // visuals
    for (i = 0; i < 26; i++) {
      var an = Math.random() * 6.28, sp = 1 + Math.random() * 7 * (R / 8), up = 1 + Math.random() * 6;
      var hot = i % 3;
      fxSpawn(true, p.x + Math.cos(an) * 0.4, p.y + 0.4, p.z + Math.sin(an) * 0.4, Math.cos(an) * sp, up, Math.sin(an) * sp, 0.5 + Math.random() * 0.5, 1.4 + Math.random() * 1.2, (3.2 + Math.random() * 3) * (R / 8), hot === 0 ? 0xfff2a0 : (hot === 1 ? 0xffa030 : 0xff5a14), 0x501408, 0.95, 1.5, 1.2);
    }
    for (i = 0; i < 14; i++) {
      var a2 = Math.random() * 6.28, s2 = 0.5 + Math.random() * 3;
      fxSpawn(false, p.x + Math.cos(a2) * 0.8, p.y + 1 + Math.random(), p.z + Math.sin(a2) * 0.8, Math.cos(a2) * s2, 2 + Math.random() * 4, Math.sin(a2) * s2, 2.2 + Math.random() * 1.8, 1.8, 6 * (R / 8) + Math.random() * 3, 0x3a3532, 0x8a8782, 0.7, 1.2, 0.6);
    }
    spawnSparks(v3.set(p.x, p.y + 0.5, p.z), 22, 0xffd070);
    spawnRing(p.x, p.y, p.z, R * 1.6);
    spawnDecal(p.x, p.z, R * 0.55, 30);
    if (boomLight) { boomLight.position.set(p.x, p.y + 2, p.z); boomT = 0.7; boomLight.intensity = 14; boomLight.distance = Math.max(40, R * 9); }
    emit('explosion', { pos: new V3(p.x, p.y, p.z), radius: R, source: tag || 'player' });
    // damage
    var vs = st.vehicles || [], pl = st.player;
    for (i = 0; i < vs.length; i++) {
      var v = vs[i]; if (!v || !v.pos || v.dead) continue;
      dx = v.pos.x - p.x; dz = v.pos.z - p.z; d = Math.sqrt(dx * dx + dz * dz) - (v.radius || 2) * 0.6;
      if (d > R) continue;
      fall = 1 - clamp(d, 0, R) / R; nx = dx / (Math.sqrt(dx * dx + dz * dz) || 1); nz = dz / (Math.sqrt(dx * dx + dz * dz) || 1);
      if (G.vehicle && G.vehicle.damage) G.vehicle.damage(v, vdmg * (0.35 + 0.65 * fall), -nx, -nz, 'explosion');
      if (v.vel && !v.dead) { v.vel.x += nx * 8 * fall; v.vel.z += nz * 8 * fall; }
      if (v.dead) killFeed('載具被摧毀');
    }
    for (li = 0; li < 2; li++) {
      var arr = st[HIT_LISTS[li]]; if (!arr) continue;
      for (i = 0; i < arr.length; i++) {
        var o = arr[i]; if (!o || !o.pos || !isAlive(o)) continue;
        dx = o.pos.x - p.x; dz = o.pos.z - p.z; d = Math.sqrt(dx * dx + dz * dz);
        if (d > R) continue;
        if (wallBetween(p.x, p.y + 0.6, p.z, o.pos.x, o.pos.y + 1.0, o.pos.z)) continue;
        fall = 1 - d / R;
        if (typeof o.takeHit === 'function') o.takeHit(Math.max(8, dmg * fall), 'player');
        if (!isAlive(o)) { var dd = d || 1; if (typeof o.vx === 'number') { o.vx = dx / dd * 9 * fall; o.vz = dz / dd * 9 * fall; } killFeed('炸飛' + targetName(HIT_KINDS[li])); }
      }
    }
    if (pl && pl.pos && !pl.vehicle && pl.alive !== false) {
      dx = pl.pos.x - p.x; dz = pl.pos.z - p.z; d = Math.sqrt(dx * dx + dz * dz);
      if (d < R * 0.9 && !wallBetween(p.x, p.y + 0.6, p.z, pl.pos.x, pl.pos.y + 1, pl.pos.z) && G.damagePlayer) G.damagePlayer(Math.max(4, dmg * 0.3 * (1 - d / (R * 0.9))), 'explosion');
    }
    if (G.ai && G.ai.reportCrime) G.ai.reportCrime(3);
    shake = Math.max(shake, clamp(1.2 - Math.sqrt(Math.pow(p.x - (pl ? pl.pos.x : 0), 2) + Math.pow(p.z - (pl ? pl.pos.z : 0), 2)) / 60, 0, 1));
  }

  // ---------- projectiles / throwables ----------
  var projs = [], burners = [], patches = [], clouds = [];
  var projAssets = null;
  function projMesh(kind) {
    var cls = kind === 'rocket' ? 'rocketproj' : (kind === 'gren' ? 'grenproj' : (kind === 'flashbang' ? 'flash' : kind));
    var g = WGEO[cls] || geoFor(cls);
    var m = new THREE.Mesh(g || new THREE.SphereGeometry(0.05, 6, 5), WEAP_MAT);
    m.visible = false; G.scene.add(m); return m;
  }
  function spawnProj(kind, pos, vel, W) {
    var p = null, i;
    for (i = 0; i < projs.length; i++) if (!projs[i].on && projs[i].kind === kind) { p = projs[i]; break; }
    if (!p) { p = { kind: kind, mesh: projMesh(kind), pos: new V3(), vel: new V3(), on: false, t: 0, fuse: 0, W: W, spin: new V3(), trailT: 0 }; projs.push(p); }
    p.on = true; p.pos.copy(pos); p.vel.copy(vel); p.t = 0; p.W = W; p.trailT = 0;
    p.fuse = kind === 'rocket' ? 5 : (kind === 'gren' ? 3.2 : (kind === 'molotov' ? 9 : ((W && W.fuse) || 2.6)));
    p.spin.set((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 12);
    p.mesh.visible = true; p.mesh.position.copy(pos); p.rest = false; p.bounces = 0;
    if (kind === 'rocket') p.mesh.lookAt(v1.copy(pos).add(vel)); else p.mesh.rotation.set(0, 0, 0);
    return p;
  }
  function killProj(p) { p.on = false; p.mesh.visible = false; }
  function detonate(p) {
    var W = p.W, k = p.kind;
    killProj(p);
    if (k === 'rocket' || k === 'gren') blast(p.pos, W.R || (k === 'rocket' ? 9 : 6.5), W.dmg, W.vdmg);
    else if (k === 'grenade') blast(p.pos, W.R || 7, W.dmg, W.vdmg);
    else if (k === 'smoke') makeSmoke(p.pos);
    else if (k === 'flashbang') makeFlash(p.pos);
    else if (k === 'molotov') makeFire(p.pos);
  }
  function makeSmoke(p) {
    clouds.push({ x: p.x, z: p.z, r: 1, t: 0, life: 14, acc: 0, y: Math.max(p.y, groundAt(p.x, p.z)) });
    emit('weaponSfx', { kind: 'smoke', pos: p.clone() });
    publishSmoke();
  }
  function publishSmoke() {
    var s = G.state; s.smoke = clouds.map(function (c) { return { x: c.x, z: c.z, r: c.r, t: c.t, life: c.life }; });
  }
  var flashEl = null;
  function flashOverlay(a) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function' || !document.body) return;
    if (!flashEl) {
      flashEl = document.createElement('div');
      flashEl.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;background:#fff;pointer-events:none;z-index:9;opacity:0;';
      document.body.appendChild(flashEl);
    }
    flashEl.style.opacity = String(clamp(a, 0, 1));
  }
  function makeFlash(p) {
    emit('weaponSfx', { kind: 'flash', pos: p.clone() });
    spawnSparks(v3.set(p.x, p.y + 0.2, p.z), 10, 0xffffff);
    fxSpawn(true, p.x, p.y + 0.3, p.z, 0, 0, 0, 0.35, 2, 14, 0xffffff, 0xffffff, 1, 0, 0);
    if (boomLight) { boomLight.position.set(p.x, p.y + 1.5, p.z); boomT = 0.25; boomLight.intensity = 14; boomLight.color.setHex(0xffffff); }
    var st = S(), cam = G.camera;
    if (st && cam) {
      var dx = p.x - cam.position.x, dy = p.y - cam.position.y, dz = p.z - cam.position.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 28 && !wallBetween(cam.position.x, cam.position.y, cam.position.z, p.x, p.y + 0.3, p.z)) {
        cam.getWorldDirection(v1); var facing = (v1.x * dx + v1.y * dy + v1.z * dz) / (d || 1);
        flashBlind = Math.max(flashBlind, (d < 4 ? 4.2 : 3.4) * (1 - d / 32) * (facing > 0 ? 0.5 + 0.5 * facing : 0.22));
      }
    }
    var lists = [G.state.peds, G.state.cops], li, i;
    for (li = 0; li < 2; li++) { var arr = lists[li]; if (!arr) continue; for (i = 0; i < arr.length; i++) { var o = arr[i]; if (o && o.pos && isAlive(o) && Math.abs(o.pos.x - p.x) < 12 && Math.abs(o.pos.z - p.z) < 12) { o.stunT = 4; o.blindT = 4; if (typeof o.scare === 'function') { try { o.scare(p, 5); } catch (e) {} } } } }
  }
  function makeFire(p) {
    emit('weaponSfx', { kind: 'bottle', pos: p.clone() });
    patches.push({ x: p.x, z: p.z, r: 3.4, t: 0, life: 9, acc: 0, y: groundAt(p.x, p.z) });
    spawnSparks(v3.set(p.x, p.y + 0.2, p.z), 10, 0xffaa30);
    emit('weaponSfx', { kind: 'ignite', pos: p.clone() });
    if (G.ai && G.ai.reportCrime) G.ai.reportCrime(2);
  }
  function burnTarget(o, kind, secs) {
    for (var i = 0; i < burners.length; i++) if (burners[i].o === o) { burners[i].t = Math.max(burners[i].t, secs); return; }
    burners.push({ o: o, kind: kind, t: secs, acc: 0 });
    if (kind !== 'veh' && typeof o.takeHit === 'function') o.takeHit(3, 'player');
  }
  function igniteVeh(v) { if (G.vehicle && typeof G.vehicle.ignite === 'function') G.vehicle.ignite(v); else if (G.vehicle && G.vehicle.damage) G.vehicle.damage(v, 30, 0, 0, 'bullet'); }
  function updateBurners(dt) {
    var i, b, o;
    for (i = burners.length - 1; i >= 0; i--) {
      b = burners[i]; o = b.o;
      if (!o || !o.pos || b.t <= 0 || (b.kind !== 'veh' && !isAlive(o))) { if (o && o.pos && b.kind !== 'veh' && !isAlive(o)) { /* keep burning corpse briefly */ } burners.splice(i, 1); continue; }
      b.t -= dt; b.acc += dt;
      if (b.kind === 'veh') { if (o.dead) { burners.splice(i, 1); continue; } continue; }
      if (Math.random() < dt * 22) fxSpawn(true, o.pos.x + (Math.random() - 0.5) * 0.4, o.pos.y + 0.5 + Math.random() * 1.2, o.pos.z + (Math.random() - 0.5) * 0.4, 0, 1.6, 0, 0.5, 0.5, 0.9, 0xffc040, 0xff4010, 0.9, 0, 0);
      if (b.acc >= 0.5) { b.acc = 0; if (typeof o.takeHit === 'function') o.takeHit(5, 'player'); if (!isAlive(o)) killFeed('燒死' + targetName(b.kind)); }
    }
    for (i = patches.length - 1; i >= 0; i--) {
      var pt = patches[i]; pt.t += dt; pt.acc += dt;
      if (pt.t > pt.life) { patches.splice(i, 1); continue; }
      var fade = 1 - pt.t / pt.life;
      var n = Math.floor(pt.r * 4 * dt * 10 + Math.random());
      for (var q = 0; q < n; q++) {
        var a = Math.random() * 6.28, rr = Math.sqrt(Math.random()) * pt.r;
        fxSpawn(true, pt.x + Math.cos(a) * rr, pt.y + 0.2, pt.z + Math.sin(a) * rr, 0, 1.6 + Math.random() * 1.8, 0, 0.55 + Math.random() * 0.4, 0.9 * fade + 0.4, 0.3, Math.random() < 0.5 ? 0xffc040 : 0xff7a1a, 0xcc2200, 0.85, 0, 0);
      }
      if (Math.random() < dt * 4) fxSpawn(false, pt.x + (Math.random() - 0.5) * pt.r, pt.y + 1, pt.z + (Math.random() - 0.5) * pt.r, 0, 1.8, 0, 2, 0.8, 3, 0x2b2927, 0x7a7773, 0.5, 0.5, 0.3);
      if (pt.acc >= 0.4) {
        pt.acc = 0;
        var lists = [G.state.peds, G.state.cops, G.state.vehicles], li, ii;
        for (li = 0; li < 3; li++) {
          var arr = lists[li]; if (!arr) continue;
          for (ii = 0; ii < arr.length; ii++) {
            var o2 = arr[ii]; if (!o2 || !o2.pos) continue;
            if (li < 2 && !isAlive(o2)) continue; if (li === 2 && o2.dead) continue;
            var dx = o2.pos.x - pt.x, dz = o2.pos.z - pt.z;
            if (dx * dx + dz * dz < Math.pow(pt.r + (li === 2 ? (o2.radius || 2) * 0.5 : 0.3), 2)) { if (li === 2) igniteVeh(o2); else burnTarget(o2, HIT_KINDS[li], 3.5); }
          }
        }
        var sp = S();
        if (sp && sp.pos && !sp.vehicle) { var px = sp.pos.x - pt.x, pz = sp.pos.z - pt.z; if (px * px + pz * pz < pt.r * pt.r && G.damagePlayer && sp.pos.y - pt.y < 1.2) G.damagePlayer(4, 'fire'); }
      }
    }
    for (i = clouds.length - 1; i >= 0; i--) {
      var c = clouds[i]; c.t += dt;
      if (c.t > c.life) { clouds.splice(i, 1); publishSmoke(); continue; }
      c.r = Math.min(7, 1 + c.t * 4);
      c.acc += dt;
      var want = (c.t < c.life - 4) ? 28 : 6;
      var cnt = Math.floor(c.acc * want); if (cnt > 0) c.acc = 0;
      for (var k = 0; k < cnt; k++) {
        var a3 = Math.random() * 6.28, r3 = Math.sqrt(Math.random()) * c.r * 0.8;
        fxSpawn(false, c.x + Math.cos(a3) * r3, c.y + 0.4 + Math.random() * 1.2, c.z + Math.sin(a3) * r3, (Math.random() - 0.5) * 0.8, 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 0.8, 4.5 + Math.random() * 2.5, 2.2, 6.5 + Math.random() * 2, 0xe9e9ea, 0xb8bbc0, 0.85, 0, 0.2);
      }
      if (G.state.smoke && G.state.smoke[i]) { G.state.smoke[i].r = c.r; G.state.smoke[i].t = c.t; }
    }
  }
  function updateProjs(dt) {
    var st = S();
    for (var i = 0; i < projs.length; i++) {
      var p = projs[i]; if (!p.on) continue;
      p.t += dt;
      var k = p.kind, g = (k === 'rocket' || k === 'gren') ? 0 : 0;
      if (k === 'rocket') {
        p.trailT += dt;
        while (p.trailT > 0.02) { p.trailT -= 0.02; fxSpawn(true, p.pos.x, p.pos.y, p.pos.z, 0, 0, 0, 0.22, 0.45, 0.15, 0xffd060, 0xff5010, 0.95, 0, 0); if (Math.random() < 0.7) fxSpawn(false, p.pos.x, p.pos.y, p.pos.z, (Math.random() - 0.5) * 0.6, 0.4, (Math.random() - 0.5) * 0.6, 1.4, 0.4, 1.7, 0xb0aeaa, 0xeeeeee, 0.55, 0, 0.5); }
        if (p.t > 0.12) p.vel.multiplyScalar(1 + dt * 1.6 * (p.vel.length() < 62 ? 1 : 0));
      } else if (k === 'gren') p.vel.y -= 22 * dt; else p.vel.y -= 20 * dt;
      var step = p.vel.length() * dt;
      if (step > 1e-4) {
        v2.copy(p.vel).multiplyScalar(1 / (step / dt));
        var h = castRay(p.pos, v2, step + 0.05, false);
        if (h.kind && h.t <= step + 0.02) {
          p.pos.addScaledVector(v2, Math.max(0, h.t - 0.02));
          if (k === 'rocket' || k === 'gren') { detonate(p); continue; }
          if (k === 'molotov') { detonate(p); continue; }
          // bounce
          var ax = h.ax; var vx = p.vel.x, vy2 = p.vel.y, vz = p.vel.z;
          if (h.kind === 'ped' || h.kind === 'cop' || h.kind === 'veh') { p.vel.multiplyScalar(-0.25); }
          else { if (ax === 0) p.vel.x = -vx * 0.45; else if (ax === 1) p.vel.y = -vy2 * 0.4; else p.vel.z = -vz * 0.45; if (ax !== 1) { p.vel.y *= 0.8; } else { p.vel.x *= 0.78; p.vel.z *= 0.78; } }
          p.bounces++; if (p.bounces < 5) emit('weaponSfx', { kind: 'bounce', pos: p.pos.clone() });
          if (ax === 1 && Math.abs(p.vel.y) < 1.6) { p.vel.y = 0; p.vel.x *= 0.6; p.vel.z *= 0.6; p.pos.y = Math.max(p.pos.y, groundAt(p.pos.x, p.pos.z) + 0.05); }
          p.spin.multiplyScalar(0.7);
        } else p.pos.addScaledVector(v2, step);
      }
      var gy = groundAt(p.pos.x, p.pos.z);
      if (p.pos.y < gy + 0.04) {
        p.pos.y = gy + 0.04;
        if (k === 'rocket' || k === 'gren' || k === 'molotov') { detonate(p); continue; }
        if (p.vel.y < 0) { p.vel.y = -p.vel.y * 0.35; p.vel.x *= 0.7; p.vel.z *= 0.7; if (p.vel.y < 1.2) p.vel.y = 0; p.bounces++; if (p.bounces < 5) emit('weaponSfx', { kind: 'bounce', pos: p.pos.clone() }); }
      }
      if (waterAt(p.pos.x, p.pos.z) && p.pos.y < waterLevel() && (k === 'rocket' || k === 'gren' || k === 'molotov')) { detonate(p); continue; }
      p.mesh.position.copy(p.pos);
      if (k === 'rocket') p.mesh.lookAt(v1.copy(p.pos).add(p.vel));
      else if (p.vel.lengthSq() > 0.5) { p.mesh.rotation.x += p.spin.x * dt; p.mesh.rotation.z += p.spin.z * dt; }
      if (k === 'gren') p.mesh.rotation.x += 6 * dt;
      p.fuse -= dt;
      if (k === 'grenade' || k === 'smoke' || k === 'flashbang') { if (p.fuse <= 0) { detonate(p); continue; } }
      else if (p.fuse <= 0) { detonate(p); continue; }
    }
  }

  function throwOrigin(out) { act.parts.handR.getWorldPosition(out); out.y += 0.1; return out; }
  function releaseThrow(W) {
    aimSetup();
    throwOrigin(v1);
    var tgt = org.clone().addScaledVector(aimDir, 22);
    var dir = v2.copy(tgt).sub(v1).normalize();
    var sp = 17 + (W.kind === 'throw' ? 3 : 0);
    var vel = new V3(dir.x * sp, dir.y * sp + 3.6, dir.z * sp);
    var kind = W.id === 'grenade' ? 'grenade' : W.id;
    spawnProj(kind, v1, vel, W);
    if (W.ammoKey) pool[W.ammoKey] = Math.max(0, pool[W.ammoKey] - 1);
    emit('weaponSfx', { kind: W.id === 'molotov' ? 'light' : 'pin', id: W.id });
    shotRecent = 1; lastCombat = G.state.time || 0; saveDirty = true;
    if (W.id === 'grenade' || W.id === 'molotov') { if (G.ai && G.ai.reportCrime) G.ai.reportCrime(1); }
    syncWeapon();
  }
  function fireLauncher(W) {
    aimSetup();
    var tgt = org.clone().addScaledVector(aimDir, 60);
    var dir = v2.copy(tgt).sub(mp).normalize();
    var isRocket = W.cls === 'rocket', sp = isRocket ? 34 : 30;
    var vel = new V3(dir.x * sp, dir.y * sp + (isRocket ? 0 : 3.2), dir.z * sp);
    spawnProj(isRocket ? 'rocket' : 'gren', mp, vel, W);
    muzzleFlash(W);
    for (var i = 0; i < 8; i++) fxSpawn(false, mp.x, mp.y, mp.z, aimDir.x * (2 + Math.random() * 3) + (Math.random() - 0.5), aimDir.y * 2 + Math.random(), aimDir.z * (2 + Math.random() * 3) + (Math.random() - 0.5), 1.2, 0.3, 1.4, 0xc8c6c2, 0xeeeeee, 0.6, 0, 1);
    if (isRocket) { // back-blast
      for (i = 0; i < 6; i++) fxSpawn(true, mp.x - aimDir.x * 1.4, mp.y - aimDir.y * 1.4, mp.z - aimDir.z * 1.4, -aimDir.x * (3 + Math.random() * 5) + (Math.random() - 0.5) * 2, Math.random() * 1.5, -aimDir.z * (3 + Math.random() * 5) + (Math.random() - 0.5) * 2, 0.4, 0.6, 1.5, 0xffd070, 0xff4010, 0.8, 0, 1);
    }
    emit('shoot', { pos: mp.clone(), dir: aimDir.clone(), weapon: W.id });
    P.pitch = clamp(P.pitch + W.recoil, -1.2, 1.0);
    kick = 1.4; shotRecent = 1.8; lastCombat = G.state.time || 0; shake = Math.max(shake, W.shake);
    if (G.ai && G.ai.reportCrime) G.ai.reportCrime(2);
  }
  var flameVis = 0;
  function flameTick(W, dt) {
    aimSetup();
    var n = 3, i;
    for (i = 0; i < n; i++) {
      var sp = 13 + Math.random() * 5, sx = (Math.random() - 0.5) * 0.12, sy = (Math.random() - 0.5) * 0.12;
      fxSpawn(true, mp.x, mp.y, mp.z, (aimDir.x + camR.x * sx + camU.x * sy) * sp, (aimDir.y + camR.y * sx + camU.y * sy) * sp + 0.8, (aimDir.z + camR.z * sx + camU.z * sy) * sp, 0.42 + Math.random() * 0.22, 0.35, 2.2 + Math.random() * 0.8, i === 0 ? 0xfff0a0 : 0xffa830, 0xd02a08, 0.9, 1.5, 0.8);
    }
    if (Math.random() < 0.45) fxSpawn(false, mp.x + aimDir.x * 5, mp.y + aimDir.y * 5, mp.z + aimDir.z * 5, aimDir.x * 3, 1.5, aimDir.z * 3, 1.5, 0.8, 2.2, 0x35302d, 0x777470, 0.4, 1, 0.5);
    muzzle.getWorldPosition(mp);
    flashLight.position.copy(mp); flashLight.intensity = 2.2; flashT = 0.08; flashLight.color.setHex(0xff8a30);
    // damage cone
    var range = 9.5, lists = [G.state.peds, G.state.cops, G.state.vehicles], li, j;
    var wall = castRay(mp, aimDir, range, true); if (wall.kind === 'wall') range = Math.min(range, wall.t);
    var gnd = aimDir.y < -0.05 ? -mp.y / aimDir.y : 999; if (gnd < range) { range = gnd; fxSpawn(true, mp.x + aimDir.x * gnd, mp.y + aimDir.y * gnd + 0.1, mp.z + aimDir.z * gnd, 0, 0.8, 0, 0.5, 1, 1.6, 0xffb040, 0xc01a00, 0.7, 0, 0); }
    for (li = 0; li < 3; li++) {
      var arr = lists[li]; if (!arr) continue;
      for (j = 0; j < arr.length; j++) {
        var o = arr[j]; if (!o || !o.pos) continue;
        if (li < 2 ? !isAlive(o) : o.dead) continue;
        if (o.driver === 'player') continue;
        var dx = o.pos.x - mp.x, dy = o.pos.y + (li === 2 ? 0.8 : 1.0) - mp.y, dz = o.pos.z - mp.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        var rr = li === 2 ? (o.radius || 2) * 0.8 : 0.5;
        if (d - rr > range || d < 0.01) continue;
        var cosA = (dx * aimDir.x + dy * aimDir.y + dz * aimDir.z) / d;
        if (cosA < 0.9 - rr * 0.05) continue;
        if (li === 2) { o._flame = (o._flame || 0) + 1; if (o._flame > 4) { igniteVeh(o); o._flame = 0; } }
        else {
          if (typeof o.takeHit === 'function') o.takeHit(W.dmg, 'player');
          burnTarget(o, HIT_KINDS[li], 4);
          emit('hit', { pos: new V3(o.pos.x, o.pos.y + 1, o.pos.z), target: o, weapon: W.id });
          if (!isAlive(o)) killFeed('燒死' + targetName(HIT_KINDS[li]));
        }
      }
    }
    kick = Math.max(kick, 0.3); shotRecent = 1.2; lastCombat = G.state.time || 0; shake = Math.max(shake, 0.05);
    if (G.ai && G.ai.reportCrime && Math.random() < 0.05) G.ai.reportCrime(2);
  }

  // ---------- melee ----------
  var TIPS = { bat: [-0.68, -0.3], machete: [-0.58, -0.22], crowbar: [-0.74, -0.35] };
  function startPunch(now) {
    if (now - punchLast < 0.8) punchCombo = (punchCombo + 1) % 3; else punchCombo = 0;
    punchLast = now;
    punchArm = punchCombo === 1 ? 0 : 1; if (punchCombo === 2) punchArm = 0;
    punchT = PUNCH_T; punchHitT = 0.1; punchRecent = 2.5;
    punchDmg = WDEFS[0].dmg * (punchCombo === 2 ? 1.7 : 1);
    shotRecent = 0.8; lastCombat = now;
    emit('weaponSfx', { kind: 'swing', id: 'fists' });
  }
  function startMelee(W, now) {
    if (W.id === 'fists') { startPunch(now); return; }
    meleeW = W; meleeT = meleeDur = W.swing; meleeHitDone = false;
    meleeStyle = (now - meleeLast < 1.2) ? (meleeStyle + 1) % 2 : 0; meleeLast = now;
    if (W.cls === 'crowbar' && meleeStyle === 0) meleeStyle = 1;
    shotRecent = 0.9; lastCombat = now; punchRecent = 2.5;
    emit('weaponSfx', { kind: 'swing', id: W.id });
  }
  function meleeHit(dmg, reach, arcCos, maxTargets, id, vdmg) {
    var st = S(), fx = Math.sin(st.yaw), fz = Math.cos(st.yaw), n = 0, any = false, i, li;
    var cand = [];
    for (li = 0; li < 3; li++) {
      var arr = G.state[HIT_LISTS[li]]; if (!arr) continue;
      for (i = 0; i < arr.length; i++) {
        var o = arr[i]; if (!o || !o.pos || !isAlive(o)) continue;
        if (li === 2 && (o.dead || o.driver === 'player')) continue;
        var dx = o.pos.x - st.pos.x, dz = o.pos.z - st.pos.z, dd = Math.sqrt(dx * dx + dz * dz) || 1;
        var rad = li === 2 ? (o.radius || 2) * 0.75 : (o.radius || 0.4);
        var d = dd - rad;
        if (d > reach || d < -1.5) continue;
        if ((dx * fx + dz * fz) / dd < arcCos) continue;
        cand.push({ o: o, d: d, li: li, dx: dx / dd, dz: dz / dd });
      }
    }
    cand.sort(function (a, b) { return a.d - b.d; });
    for (i = 0; i < cand.length && n < maxTargets; i++) {
      var c = cand[i], o2 = c.o;
      v1.set(o2.pos.x, st.pos.y + 1.2, o2.pos.z);
      if (c.li === 2) {
        if (n > 0) continue;
        if (G.vehicle && G.vehicle.damage) G.vehicle.damage(o2, vdmg || 20, c.dx, c.dz, 'crash');
        spawnSparks(v1, 10, 0xffcc44); emit('weaponSfx', { kind: 'hitveh', pos: v1.clone(), id: id });
        emit('hit', { pos: v1.clone(), target: o2, weapon: id });
        if (o2.dead) killFeed('載具被摧毀');
        shake = Math.max(shake, 0.16); n++; any = true;
      } else {
        if (typeof o2.takeHit === 'function') o2.takeHit(dmg, 'player');
        spawnSparks(v1, 5, 0xaa1111); emit('weaponSfx', { kind: id === 'fists' ? 'punch' : 'hitflesh', pos: v1.clone(), id: id });
        emit('hit', { pos: v1.clone(), target: o2, weapon: id });
        if (!isAlive(o2)) { killFeed((id === 'fists' ? '打昏' : '擊倒') + targetName(HIT_KINDS[c.li])); if (typeof o2.vx === 'number') { o2.vx = c.dx * 5; o2.vz = c.dz * 5; } }
        shake = Math.max(shake, id === 'fists' ? 0.08 : 0.13); n++; any = true;
      }
    }
    if (!any && id !== 'fists') {
      // wall / ground clang
      v1.set(st.pos.x + fx * reach, st.pos.y + 1.1, st.pos.z + fz * reach); v2.set(fx, -0.1, fz);
      var wc = castRay(v3.set(st.pos.x, st.pos.y + 1.1, st.pos.z), v2.set(fx, -0.12, fz).normalize(), reach, false);
      if (wc.kind === 'wall' || wc.kind === 'ground') { endP.copy(v3).addScaledVector(v2, wc.t); spawnSparks(endP, 6, 0xffdd88); emit('weaponSfx', { kind: 'clang', pos: endP.clone(), id: id }); shake = Math.max(shake, 0.06); }
    }
    if (any) { if (G.ai && G.ai.reportCrime) G.ai.reportCrime(1); }
  }
  function meleeHitPunch() { meleeHit(punchDmg, 2.0, 0.35, 1, 'fists', 0); }
  function updateTrail(dt, W) {
    if (!trail) {
      var N = 14, geo = new THREE.BufferGeometry(), pos = new Float32Array(N * 2 * 3), idx = [], i;
      for (i = 0; i < N - 1; i++) { var a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx);
      var m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }));
      m.frustumCulled = false; m.visible = false; G.scene.add(m);
      trail = { mesh: m, N: N, pts: [], vis: 0 };
    }
    var t = trail, active = meleeT > 0 && meleeW && TIPS[meleeW.cls] && !P.dead;
    if (active) {
      var u = 1 - meleeT / meleeDur;
      if (u > 0.3 && u < 0.75) {
        var tp = TIPS[meleeW.cls]; v1.set(0, tp[0], 0); act.parts.handR.localToWorld(v1); v2.set(0, tp[1], 0); act.parts.handR.localToWorld(v2);
        t.pts.unshift([v1.x, v1.y, v1.z, v2.x, v2.y, v2.z]); if (t.pts.length > t.N) t.pts.pop();
      } else if (t.pts.length) t.pts.pop();
    } else if (t.pts.length) { t.pts.pop(); if (t.pts.length) t.pts.pop(); }
    var posA = t.mesh.geometry.attributes.position, arr = posA.array, n = t.pts.length, i2;
    t.mesh.visible = n > 2;
    if (n > 2) {
      for (i2 = 0; i2 < t.N; i2++) { var p = t.pts[Math.min(i2, n - 1)]; arr[i2 * 6] = p[0]; arr[i2 * 6 + 1] = p[1]; arr[i2 * 6 + 2] = p[2]; arr[i2 * 6 + 3] = p[3]; arr[i2 * 6 + 4] = p[4]; arr[i2 * 6 + 5] = p[5]; }
      posA.needsUpdate = true;
    }
  }

  // ---------- weapon wheel ----------
  function refreshWheelSlots() {
    var l = ownedOrder(), i;
    WW.n = l.length; WW.slots.length = 0;
    for (i = 0; i < l.length; i++) {
      var W = l[i], res = poolOf(W);
      WW.slots.push({ id: W.id, name: W.name, clip: isCountWeapon(W) ? res : W.clip, max: isCountWeapon(W) ? Math.max(res, 1) : W.max, reserve: isCountWeapon(W) ? 0 : res, locked: false, current: W.index === wIndex, index: W.index, slot: W.slot, type: W.type });
    }
  }
  function openWheel() {
    wheel.open = true; wheel.x = 0; wheel.y = 0;
    WW.open = true; WW.hover = wIndex; WW.hoverId = WDEFS[wIndex].id; refreshWheelSlots();
    G.state.weaponWheel = WW; G.state.timeScale = 0.25;
    emit('weaponWheel', { open: true });
  }
  function closeWheel(select) {
    if (!wheel.open) return;
    wheel.open = false; WW.open = false; G.state.timeScale = 1;
    if (select && WW.hover >= 0 && WW.hover !== wIndex) setWeapon(WW.hover);
    emit('weaponWheel', { open: false, selected: WW.hover });
  }
  function wheelInput(dx, dy) {
    wheel.x += dx; wheel.y += dy;
    var len = Math.sqrt(wheel.x * wheel.x + wheel.y * wheel.y);
    if (len > 150) { wheel.x *= 150 / len; wheel.y *= 150 / len; len = 150; }
    if (len > 18) {
      var a = Math.atan2(wheel.x, -wheel.y), l = ownedOrder(), n = l.length;
      if (n) { var idx = ((Math.round(a / (TAU / n)) % n) + n) % n; WW.hover = l[idx].index; WW.hoverId = l[idx].id; }
    }
    refreshWheelSlots();
  }

  // ---------- death / respawn ----------
  function die() {
    var st = S();
    if (cover.on) coverExit();
    P.dead = true; deadT = 3; st.alive = false; st.hp = 0; st.armor = 0; st.regen = false;
    deathPos = { x: st.pos.x, z: st.pos.z };
    cancelActions(); punchT = 0; closeWheel(false); flashBlind = 0; flashOverlay(0);
    if (st.vehicle && G.vehicle && G.vehicle.exit) G.vehicle.exit();
    st.vehicle = null; prevVeh = null; enterT = 0;
    trav = null; P.vaulting = false;
    act.root.visible = true; act.root.scale.setScalar(1);
    act.rag = { ang: 0, vel: 0, t: 0, dir: Math.random() < 0.6 ? -1 : 1, side: (Math.random() - 0.5) * 0.7,
      aL: -0.4 - Math.random() * 1.2, aR: -0.3 - Math.random() * 1.4, bL: Math.random() * 0.6, bR: Math.random() * 0.6, k: Math.random() * 0.5 };
    shake = Math.max(shake, 0.4);
    emit('playerDied', {});
  }
  function respawn(reason) {
    var st = S(); if (!st) return;
    if (st.vehicle && G.vehicle && G.vehicle.exit) G.vehicle.exit();
    closeWheel(false); endSwitch();
    var sp = spawnPt();
    if (reason !== 'busted' && deathPos && G.story && G.story.respawnPoint && !(G.state.net && G.state.net.status === 'online')) {
      try { var rp = G.story.respawnPoint(deathPos.x, deathPos.z); if (rp) { sp = rp; emit('killFeed', { text: '你在' + (rp.name || '醫院') + '醒來' }); } } catch (e) {}
    }
    deathPos = null;
    st.pos.set(sp.x, groundAt(sp.x, sp.z), sp.z); st.yaw = sp.yaw || 0; P.camYaw = st.yaw;
    st.hp = st.maxHp; st.armor = 0; st.regen = false; lastArmor = 0; st.alive = true; st.vehicle = null;
    if (reason !== 'busted') {
      st.money = Math.floor((st.money || 0) * 0.9);
      emit('moneyChanged', { money: st.money });
    }
    if (G.setWanted) G.setWanted(0); else st.wanted = 0;
    P.dead = false; vy = 0; onGround = true; prevVeh = null; enterT = 0; punchT = 0;
    swimming = false; P.swimming = false; trav = null; P.vaulting = false;
    cancelActions();
    for (var i = 0; i < WDEFS.length; i++) { var W = WDEFS[i]; W.clip = W.max; if (W.ammoKey && W.owned && W.kind !== 'melee') pool[W.ammoKey] = Math.max(pool[W.ammoKey], Math.min(AMMO[W.ammoKey].cap, AMMO[W.ammoKey].start || AMMO[W.ammoKey].pack)); }
    syncWeapon();
    lastHp = st.hp; regenAcc = 0; burners.length = 0;
    act.rag = null; zeroPose(act.C); zeroPose(act.T);
    act.pos.copy(st.pos); act.yaw = st.yaw;
    act.root.rotation.set(0, st.yaw, 0); act.root.scale.setScalar(1); act.root.visible = true; camInit = false;
    emit('playerRespawn', {});
  }
  P.respawn = respawn;

  // ---------- characters: placement, switching ----------
  function spawnPt() { return (G.world && G.world.spawnPoints && G.world.spawnPoints.player) || { x: 0, z: 0, yaw: 0 }; }
  function pushOut(p) {
    if (!G.world || !G.world.collide) return;
    for (var it = 0; it < 4; it++) {
      var c = G.world.collide(p.x, p.z, RADIUS); if (!c) break;
      p.x += (c.nx || 0) * (c.pen || 0); p.z += (c.nz || 0) * (c.pen || 0);
    }
  }
  function placeCharacters() {
    var st = S(), sp = spawnPt();
    var L = CH.lucia, J = CH.jason, home = null, hs = G.world && G.world.safehouses;
    L.pos.set(sp.x, 0, sp.z); L.yaw = sp.yaw || 0; L.camYaw = L.yaw;
    if (hs && hs.length) for (var i = 0; i < hs.length; i++) if (hs[i] && hs[i].door && hs[i].owner === 'jason') { home = hs[i]; break; }
    if (home) J.pos.set(home.door.x + 1.5, 0, home.door.z + 1.5);
    else {
      var y = sp.yaw || 0;
      J.pos.set(sp.x + Math.cos(y) * 3 + Math.sin(y) * 2, 0, sp.z - Math.sin(y) * 3 + Math.cos(y) * 2);
    }
    pushOut(J.pos); J.yaw = (sp.yaw || 0) + 0.6; J.camYaw = J.yaw;
    L.pos.y = groundAt(L.pos.x, L.pos.z); J.pos.y = groundAt(J.pos.x, J.pos.z);
    if (st) { st.pos.copy(act.pos); st.yaw = act.yaw; P.camYaw = act.camYaw; }
  }
  function lockedByStory() { var s = G.state.story; return !!(s && s.lockSwitch); }
  function canSwitch(st) {
    return !P.dead && !st.vehicle && !st.interior && ((st.wanted | 0) === 0) && !lockedByStory() && !swimming && !trav && onGround && !sw.active && !wheel.open && st.alive !== false;
  }
  function endSwitch() {
    if (!sw.active) return;
    sw.active = false; P.switching = false;
    if (G.state.charSwitch) { G.state.charSwitch.active = false; G.state.charSwitch.t = 1; }
    emit('characterSwitchDone', { id: P.current });
  }
  function switchCharacter(id, opts) {
    var st = S(); opts = opts || {};
    if (!st || !act) return false;
    if (id === 'luna') id = 'lucia'; else if (id === 'jace') id = 'jason';
    if (id == null) id = act.id === 'lucia' ? 'jason' : 'lucia';
    var to = CH[id];
    if (!to || to === act) return false;
    if (!opts.force && !canSwitch(st)) return false;
    if (opts.force && (st.vehicle || P.dead || sw.active)) {
      if (st.vehicle && G.vehicle && G.vehicle.exit) G.vehicle.exit();
      if (st.vehicle || P.dead) return false;
      endSwitch();
    }
    var from = act;
    from.pos.copy(st.pos); from.yaw = st.yaw; from.wIndex = wIndex; from.camYaw = P.camYaw;
    from.idleKind = 0; from.phoneKind = 0; from.phoneT = 5 + Math.random() * 4; from.rag = null;
    for (var i = 0; i < from.weapons.length; i++) from.weapons[i].visible = false;
    from.tank.visible = false;
    if (G.camera) { sw.from.copy(G.camera.position); sw.fromLook.copy(camLook); }
    var dx = to.pos.x - from.pos.x, dz = to.pos.z - from.pos.z;
    sw.H = clamp(25 + Math.sqrt(dx * dx + dz * dz) * 0.6, 25, 160);
    act = to; P.current = id; P.mesh = to.root;
    swimming = false; P.swimming = false; trav = null;
    st.pos.copy(to.pos); st.yaw = to.yaw; P.camYaw = to.camYaw; P.pitch = -0.15;
    vy = 0; onGround = true; wasAir = false; P.aiming = false; cancelActions(); punchT = 0; shotRecent = 0; punchRecent = 0;
    to.prevYaw = to.yaw;
    to.parts.handR.add(muzzle);
    setWeapon(to.wIndex, true);
    st.character = id;
    var instant = !!opts.instant || !G.camera;
    G.state.charSwitch = { active: !instant, from: from.id, to: id, t: 0 };
    if (instant) { sw.active = false; P.switching = false; camInit = false; }
    else { sw.active = true; sw.t = 0; sw.dur = SWITCH_DUR; P.switching = true; }
    emit('weaponChanged', { weapon: P.weapon });
    emit('characterSwitched', { id: id, from: from.id });
    return true;
  }
  P.switchCharacter = switchCharacter;
  P.switchTo = switchCharacter;
  P.setCharacter = switchCharacter;
  P.canSwitch = function () { var st = S(); return !!st && canSwitch(st); };
  // ---------- vault / climb traversal ----------
  function startTrav(type, st, tx, ty, tz, peak, dur) {
    trav = { type: type, t: 0, dur: dur, fx: st.pos.x, fy: st.pos.y, fz: st.pos.z, tx: tx, ty: ty, tz: tz, peak: peak };
    P.vaulting = true;
    emit('playerVault', { type: type });
  }
  function tryVault(st, fx, fz) {
    var w = G.world; if (!w || !w.colliders || trav) return false;
    var cs = w.colliders, px = st.pos.x + fx * (RADIUS + 0.35), pz = st.pos.z + fz * (RADIUS + 0.35), c = null;
    for (var i = 0; i < cs.length; i++) {
      var k = cs[i];
      if (px < k.minX - 0.05 || px > k.maxX + 0.05 || pz < k.minZ - 0.05 || pz > k.maxZ + 0.05) continue;
      var h = (typeof k.h === 'number') ? k.h : 99;
      if (h - st.pos.y > VAULT_MAX_H || h <= st.pos.y + 0.05) continue;
      c = k; break;
    }
    if (!c) return false;
    for (var d = 0.6; d <= 3.4; d += 0.2) {
      var tx = st.pos.x + fx * d, tz = st.pos.z + fz * d;
      if (tx > c.minX - RADIUS && tx < c.maxX + RADIUS && tz > c.minZ - RADIUS && tz < c.maxZ + RADIUS) continue;
      if (w.collide && w.collide(tx, tz, RADIUS)) continue;
      startTrav('vault', st, tx, groundAt(tx, tz), tz, c.h + 0.25, 0.3 + d * 0.08);
      return true;
    }
    return false;
  }
  function updateTrav(dt, st) {
    trav.t += dt;
    var u = clamp(trav.t / trav.dur, 0, 1), e = smooth(u);
    st.pos.x = trav.fx + (trav.tx - trav.fx) * e; st.pos.z = trav.fz + (trav.tz - trav.fz) * e;
    var base = trav.fy + (trav.ty - trav.fy) * u;
    var lift = Math.max(0, trav.peak - Math.max(trav.fy, trav.ty));
    st.pos.y = base + lift * Math.sin(PI * u);
    if (u >= 1) {
      st.pos.y = trav.ty;
      if (trav.type === 'climb') { swimming = false; P.swimming = false; }
      trav = null; P.vaulting = false; onGround = true; wasAir = false; vy = 0;
      act.landT = act.landDur = 0.18;
    }
  }

  // ---------- camera ----------
  function clipCam(base, pos, minLen) {
    var dx = pos.x - base.x, dy = pos.y - base.y, dz = pos.z - base.z;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 0.01) return;
    camClipD.set(dx / len, dy / len, dz / len);
    var best = len, w = G.world;
    if (!w || !w.colliders) return;
    var loX = Math.min(base.x, pos.x) - 0.5, hiX = Math.max(base.x, pos.x) + 0.5;
    var loZ = Math.min(base.z, pos.z) - 0.5, hiZ = Math.max(base.z, pos.z) + 0.5;
    var cs = w.colliders;
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (c.maxX < loX || c.minX > hiX || c.maxZ < loZ || c.minZ > hiZ) continue;
      var t = rayBox(base, camClipD, c, best);
      if (t >= 0 && t < best) best = t;
    }
    if (best < len) pos.copy(base).addScaledVector(camClipD, Math.max(minLen, best - 0.35));
  }
  // =====================================================================
  //  ANIMATION
  // =====================================================================
  function restPose(ch, T, t) {
    var F = ch.female, br = Math.sin(t * 1.9 + ch.seed);
    T.lean = 0.02 + br * 0.012; T.armLx = br * 0.03; T.armRx = -br * 0.03;
    T.armLz = F ? 0.1 : 0.13; T.armRz = -T.armLz;
    T.elbowL = T.elbowR = -0.15; T.headX = br * 0.015;
    T.legLz = F ? -0.012 : 0.035; T.legRz = -T.legLz;
  }
  function walkCycle(ch, T, dt, speed, run, st) {
    var F = ch.female;
    ch.phase += speed * dt * (F ? 1.45 : 1.32);
    var ph = ch.phase, s = Math.sin(ph), c = Math.cos(ph);
    var amp = (F ? 0.36 : 0.32) + run * 0.45;
    T.legLx = s * amp; T.legRx = -s * amp;
    T.kneeL = Math.max(0, -c) * (0.35 + run * 1.0) + 0.05; T.kneeR = Math.max(0, c) * (0.35 + run * 1.0) + 0.05;
    var armAmp = (F ? 0.45 : 0.6) * (0.5 + run * 0.9);
    T.armLx = -s * armAmp; T.armRx = s * armAmp;
    T.elbowL = -0.25 - run * 0.95 - Math.max(0, -s) * 0.15; T.elbowR = -0.25 - run * 0.95 - Math.max(0, s) * 0.15;
    T.armLz = (F ? 0.12 : 0.1) + run * 0.05; T.armRz = -T.armLz;
    var sway = (F ? 0.11 : 0.045) * (1 - run * 0.55);
    T.hipSway = c * sway; T.hipShift = c * (F ? 0.025 : 0.01) * (1 - run * 0.5);
    T.hipYaw = s * (F ? 0.16 : 0.1) * (0.6 + run * 0.4);
    T.twist = -s * (F ? 0.1 : 0.14) * (0.5 + run);
    T.lean = 0.04 + run * 0.26;
    T.headX = -T.lean * 0.55; T.headZ = -c * sway * 0.3;
    var si = Math.floor(ph / PI);
    if (si !== ch.lastStep) {
      ch.lastStep = si;
      if (speed > 6 && onGround) spawnPuff(st.pos.x, st.pos.y, st.pos.z, 0.22 + run * 0.12);
      emit('footstep', { pos: st.pos, run: run, id: ch.id });
    }
  }
  function idlePose(ch, T, dt, t, yawRate, busy, gun) {
    ch.idleT -= dt;
    if (ch.idleT <= 0) {
      if (ch.idleKind === 0) { ch.idleKind = 1 + Math.floor(Math.random() * 4); ch.idleT = 2.5 + Math.random() * 2.5; }
      else { ch.idleKind = 0; ch.idleT = 4 + Math.random() * 5; }
    }
    if (busy) { ch.idleKind = 0; ch.idleT = Math.max(ch.idleT, 3); }
    var k = ch.idleKind;
    if (k === 1) { T.headY = Math.sin(t * 0.9) * 0.75; T.headX += 0.05; }
    else if (k === 2) { T.hipSway = 0.07; T.hipShift = 0.03; T.kneeR = 0.22; T.legRx = -0.06; T.legRz -= 0.05; T.sideLean = -0.04; }
    else if (k === 3) {
      if (ch.female) { T.armLz = 0.75; T.armLx = 0.3; T.elbowL = -1.5; T.hipSway = 0.06; T.hipShift = 0.025; }
      else if (!gun) { T.armLx = -0.55; T.armRx = -0.5; T.armLz = -0.3; T.armRz = 0.3; T.elbowL = T.elbowR = -1.75; }
      else { T.headZ = 0.15; }
    } else if (k === 4) { T.headZ = Math.sin(t * 1.6) * 0.25; T.armLz += 0.05; T.armRz -= 0.05; }
    if (Math.abs(yawRate) > 1.2) { // turn in place: small stepping
      ch.turnPh += dt * 10;
      var tp = Math.sin(ch.turnPh);
      T.legLx = tp * 0.25; T.legRx = -tp * 0.25;
      T.kneeL = Math.max(0, -Math.cos(ch.turnPh)) * 0.5; T.kneeR = Math.max(0, Math.cos(ch.turnPh)) * 0.5;
      ch.idleKind = 0;
    }
  }
  function airPose(T, rising, gunUp) {
    if (rising) {
      T.legLx = -0.6; T.kneeL = 0.8; T.legRx = 0.25; T.kneeR = 0.35;
      if (!gunUp) { T.armLx = -1.9; T.armRx = -1.9; T.armLz = 0.35; T.armRz = -0.35; T.elbowL = T.elbowR = -0.3; }
    } else {
      T.legLx = -0.35; T.legRx = 0.15; T.kneeL = 0.4; T.kneeR = 0.5;
      if (!gunUp) { T.armLx = -0.3; T.armRx = -0.3; T.armLz = 1.1; T.armRz = -1.1; }
      T.lean = 0.05;
    }
    T.hipSway = 0; T.hipYaw = 0;
  }
  function swimPose(ch, T, dt, speed, t) {
    var moving = speed > 0.3;
    ch.phase += dt * (moving ? (speed > 3 ? 6.5 : 5) : 2.4);
    var ph = ch.phase;
    if (moving) {
      T.bodyRx = 1.3; T.headX = -0.95;
      T.armRx = -1.7 + Math.sin(ph) * 1.45; T.armLx = -1.7 + Math.sin(ph + PI) * 1.45;
      T.armRz = -0.25 - Math.max(0, Math.cos(ph)) * 0.35; T.armLz = 0.25 + Math.max(0, Math.cos(ph + PI)) * 0.35;
      T.elbowR = -0.2 - Math.max(0, -Math.cos(ph)) * 0.9; T.elbowL = -0.2 - Math.max(0, -Math.cos(ph + PI)) * 0.9;
      var k2 = Math.sin(ph * 2);
      T.legLx = k2 * 0.32; T.legRx = -k2 * 0.32; T.kneeL = 0.15 + Math.max(0, k2) * 0.35; T.kneeR = 0.15 + Math.max(0, -k2) * 0.35;
      T.twist = Math.sin(ph) * 0.25; T.hipYaw = Math.sin(ph) * 0.15; T.bodyRz = Math.sin(ph) * 0.22;
    } else {
      T.bodyRx = 0.22;
      var sc = Math.sin(ph * 2);
      T.armLz = 0.95 + sc * 0.3; T.armRz = -0.95 - sc * 0.3; T.armLx = T.armRx = -0.5 + Math.cos(ph * 2) * 0.25; T.elbowL = T.elbowR = -0.6;
      var kk = Math.sin(ph * 1.5);
      T.legLx = kk * 0.45; T.legRx = -kk * 0.45; T.kneeL = 0.5 + kk * 0.3; T.kneeR = 0.5 - kk * 0.3;
      T.headX = -0.15;
    }
  }
  function travPose(T) {
    var u = trav.t / trav.dur;
    if (trav.type === 'vault') {
      T.legLx = -1.2; T.legRx = -0.9; T.kneeL = 1.5; T.kneeR = 1.2; T.lean = 0.45;
      T.armRx = -0.9 + u * 0.8; T.armRz = 0.25; T.elbowR = -0.1; T.armLx = -1.6; T.armLz = 0.6; T.elbowL = -0.4;
      T.bodyRz = 0.18; T.headX = -0.3;
    } else if (u < 0.45) {
      T.armLx = T.armRx = -2.7; T.elbowL = T.elbowR = -0.3; T.legLx = 0.2; T.legRx = 0.1; T.lean = 0.3;
    } else {
      T.armLx = T.armRx = -0.6; T.elbowL = T.elbowR = -1.4; T.legLx = -1.4; T.kneeL = 1.8; T.legRx = -0.4; T.kneeR = 0.9; T.lean = 0.5;
    }
  }
  function deathPose(ch, T) {
    var r = ch.rag;
    if (r.t < 0.22) {
      T.kneeL = T.kneeR = 1.3; T.legLx = T.legRx = -0.7; T.bodyY = -0.3; T.lean = 0.4;
      T.armLx = -1.0; T.armRx = -1.2; T.armLz = 0.5; T.armRz = -0.5; T.headX = 0.3;
      return;
    }
    T.armLx = r.aL; T.armLz = 0.9 + r.bL; T.armRx = r.aR; T.armRz = -0.9 - r.bR; T.elbowL = -0.5; T.elbowR = -0.7;
    T.legLx = -0.2 - r.k; T.legRx = 0.1; T.legLz = 0.15; T.legRz = -0.2; T.kneeL = 0.3 + r.k; T.kneeR = 0.2;
    T.headX = r.dir > 0 ? -0.5 : 0.3; T.headY = r.side * 1.2;
  }
  function phonePose(T, call) {
    if (call) { T.armRx = -0.25; T.armRz = -0.55; T.elbowR = -2.5; T.headZ = 0.15; }
    else { T.armRx = -0.45; T.armRz = 0.2; T.elbowR = -1.6; T.armLx = -0.4; T.armLz = -0.25; T.elbowL = -1.45; T.headX = 0.4; }
  }
  function poseInactive(ch, dt, now, st) {
    var T = ch.T;
    zeroPose(T); restPose(ch, T, now);
    ch.grounded = true; ch.moving = false; ch.runAmt *= 0.9;
    ch.phoneT -= dt;
    if (ch.phoneT <= 0) { ch.phoneKind = (ch.phoneKind + 1) % 3; ch.phoneT = 6 + Math.random() * 6; }
    if (ch.phoneKind < 2) phonePose(T, ch.phoneKind === 1);
    else { T.hipSway = 0.06; T.hipShift = 0.025; T.kneeR = 0.2; if (ch.female) { T.armLz = 0.75; T.armLx = 0.3; T.elbowL = -1.5; } }
    if (ch.phoneKind === 1 && ch.female) { T.armLz = 0.7; T.armLx = 0.3; T.elbowL = -1.5; }
    // glance at the active protagonist when close
    var dx = st.pos.x - ch.pos.x, dz = st.pos.z - ch.pos.z, d2 = dx * dx + dz * dz;
    if (d2 < 100 && !st.vehicle) {
      var la = angDiff(Math.atan2(dx, dz), ch.yaw);
      if (Math.abs(la) < 1.8) { T.headY = clamp(la, -1.0, 1.0) * 0.8; T.headX = Math.min(T.headX, 0.1); }
    }
  }

  function applyPose(ch, dt) {
    var C = ch.C, T = ch.T, pr = ch.parts, D = ch.D, i, k;
    for (i = 0; i < KEYS.length; i++) { k = KEYS[i]; C[k] += (T[k] - C[k]) * (1 - Math.exp(-dt * RATES[i])); }
    var drop = 0;
    if (ch.grounded) {
      var tl = D.thigh, sl = D.shin + D.foot;
      var hl = tl * Math.cos(C.legLx) + sl * Math.cos(C.legLx + C.kneeL);
      var hr = tl * Math.cos(C.legRx) + sl * Math.cos(C.legRx + C.kneeR);
      drop = (Math.max(hl, hr) - (tl + sl)) * (ch.moving ? 0.45 : 1);
    }
    pr.hipL.rotation.set(C.legLx, 0, C.legLz - C.hipSway);
    pr.hipR.rotation.set(C.legRx, 0, C.legRz - C.hipSway);
    pr.kneeL.rotation.x = C.kneeL; pr.kneeR.rotation.x = C.kneeR;
    pr.pelvis.position.set(C.hipShift, D.hipY + C.bodyY + drop, 0);
    pr.pelvis.rotation.set(0, C.hipYaw, C.hipSway);
    pr.spine.rotation.set(C.lean, C.twist - C.hipYaw, C.sideLean - C.hipSway * 0.7);
    pr.head.rotation.set(C.headX, C.headY, C.headZ);
    pr.shL.rotation.set(C.armLx, 0, C.armLz); pr.shR.rotation.set(C.armRx, 0, C.armRz);
    pr.elL.rotation.x = C.elbowL; pr.elR.rotation.x = C.elbowR;
    var r = ch.rag;
    if (r) {
      ch.root.rotation.x = r.dir * r.ang;
      ch.root.rotation.z = r.side * (r.ang / (PI / 2));
    } else { ch.root.rotation.x = C.bodyRx; ch.root.rotation.z = C.bodyRz; }
    if (pr.pony) {
      var p = ch.pony, sdt = Math.min(dt, 0.033);
      var parentPitch = ch.root.rotation.x + C.lean + C.headX;
      var tgt = Math.max(0.12, 0.22 + ch.runAmt * 0.55 - parentPitch) + Math.sin(ch.phase * 2) * 0.1 * ch.runAmt;
      p.v += ((tgt - p.a) * 60 - p.v * 7) * sdt; p.a += p.v * sdt;
      var tz = -C.hipSway * 1.5 - ch.root.rotation.z - C.headZ;
      p.vz += ((tz - p.z) * 50 - p.vz * 6) * sdt; p.z += p.vz * sdt;
      pr.pony.rotation.set(p.a, 0, p.z);
    }
  }
  function updateRagdoll(ch, dt) {
    var r = ch.rag; if (!r) return;
    r.t += dt;
    if (r.t < 0.22) return;
    if (r.ang < PI / 2 || r.vel < 0) {
      r.vel += (5 + 16 * Math.sin(Math.max(r.ang, 0.05))) * dt;
      r.ang += r.vel * dt;
      if (r.ang >= PI / 2) {
        r.ang = PI / 2;
        if (r.vel > 1.5) { r.vel = -r.vel * 0.28; shake = Math.max(shake, 0.15); } else r.vel = 0;
      }
      if (r.ang < 0) { r.ang = 0; r.vel = 0; }
    }
  }
  function placeRoot(ch, x, y, z, yaw) {
    var lift = ch.rag ? 0.12 * (ch.rag.ang / (PI / 2)) : 0;
    ch.root.position.set(x, y + lift, z); ch.root.rotation.y = yaw;
  }
  function updateBlob(ch, x, z, gy, visible) {
    var b = ch.blob;
    b.visible = visible && !shadowsOn();
    if (!b.visible) return;
    b.position.set(x, gy + 0.04, z);
  }

  function updateInactive(ch, dt, now, st) {
    ch.pos.y = groundAt(ch.pos.x, ch.pos.z);
    poseInactive(ch, dt, now, st);
    applyPose(ch, dt);
    placeRoot(ch, ch.pos.x, ch.pos.y, ch.pos.z, ch.yaw);
    ch.root.visible = true; ch.root.scale.setScalar(1);
    ch.phone.visible = ch.phoneKind < 2;
    for (var i = 0; i < ch.weapons.length; i++) ch.weapons[i].visible = false;
    updateBlob(ch, ch.pos.x, ch.pos.z, ch.pos.y, true);
  }

  // =====================================================================
  //  CAMERA (with sniper scope zoom)
  // =====================================================================
  function updateCamera(dt) {
    var st = S(), cam = G.camera; if (!cam) return;
    var veh = st.vehicle, now = G.state.time || 0;
    var tdist, tfov, tsh = 0, tlook = 0, W = WDEFS[wIndex];
    if (veh && veh.pos) {
      camBase.set(veh.pos.x, (veh.pos.y || 0) + 1.6, veh.pos.z);
      var sp = Math.abs(veh.speed || 0);
      tdist = 7 + Math.min(sp, 45) * 0.12;
      tfov = 65 + Math.min(sp, 50) * 0.6;
      tlook = clamp((veh.speed || 0) * 0.14, -6, 8);
      if (now - lastMouseMove > 1.2 && sp > 2) {
        var target = veh.yaw + ((veh.speed || 0) < -3 ? PI : 0);
        P.camYaw += angDiff(target, P.camYaw) * Math.min(1, dt * 2.5);
      }
      if (now - lastMouseMove > 1.2) P.pitch += (-0.2 - P.pitch) * Math.min(1, dt * 1.5);
    } else {
      var by = st.pos.y + 1.55;
      if (swimming) by = Math.max(by, waterLevel() + 0.85);
      if (cover.amt > 0.001) by -= 0.5 * cover.amt * (1 - 0.7 * cover.peek);
      camBase.set(st.pos.x, by, st.pos.z);
      tdist = P.aiming ? 2.2 : (swimming ? 4.2 : 4.6 + sprintAmt * 0.5);
      tfov = (P.aiming ? 50 : 70) + sprintAmt * 9;
      tsh = P.aiming ? 0.7 : 0.25;
      if (cover.amt > 0.001) tsh += (0.45 + 0.35 * cover.peek) * cover.amt;
      if (P.aiming && attOf(W).sight && W.kind === 'gun') tfov *= 0.8;
      if (P.dead) tdist = 5 + (3 - Math.max(0, deadT)) * 0.8;
      if (scopeAmt > 0.01) {
        tdist = tdist * (1 - scopeAmt) + 0.04 * scopeAmt; tsh *= (1 - scopeAmt);
        tfov = tfov * (1 - scopeAmt) + (70 / ((W.zoom || 4) * (attOf(W).sight ? 1.3 : 1))) * scopeAmt;
      }
    }
    var ks = Math.min(1, dt * 8);
    camDist += (tdist - camDist) * ks;
    camShoulder += (tsh - camShoulder) * ks;
    lookAheadSm += (tlook - lookAheadSm) * Math.min(1, dt * 3);
    camFov += (tfov - camFov) * Math.min(1, dt * (scopeAmt > 0.01 || P.scoped ? 12 : 5));

    var cp = Math.cos(P.pitch);
    camDir.set(Math.sin(P.camYaw) * cp, Math.sin(P.pitch), Math.cos(P.camYaw) * cp);
    var rx = -Math.cos(P.camYaw), rz = Math.sin(P.camYaw);
    camBase.x += rx * camShoulder; camBase.z += rz * camShoulder;
    camWant.copy(camBase).addScaledVector(camDir, -camDist);
    if (camWant.y < 0.4) camWant.y = 0.4;
    if (!camInit) { camPos.copy(camWant); camInit = true; camFov = tfov; camDist = tdist; }
    camPos.lerp(camWant, 1 - Math.exp(-dt * (veh ? 8 : (sw.active ? 30 : (scopeAmt > 0.01 ? 40 : 16)))));
    if (scopeAmt < 0.5) clipCam(camBase, camPos, veh ? 1.5 : 0.8);
    if (camPos.y < 0.4) camPos.y = 0.4;

    cam.position.copy(camPos);
    if (shake > 0.001) {
      var amp = shake * shake * 0.45;
      cam.position.x += (Math.sin(now * 53) + Math.sin(now * 37 + 1)) * 0.5 * amp;
      cam.position.y += (Math.sin(now * 47 + 2) + Math.sin(now * 29)) * 0.5 * amp;
      cam.position.z += (Math.sin(now * 41 + 4) + Math.sin(now * 61)) * 0.5 * amp;
      shake = Math.max(0, shake - dt * 1.8);
    }
    if (veh) camLook.set(camBase.x + Math.sin(veh.yaw || 0) * lookAheadSm, camBase.y, camBase.z + Math.cos(veh.yaw || 0) * lookAheadSm);
    else camLook.copy(camBase).addScaledVector(camDir, P.aiming ? 12 : 6);

    if (sw.active) {
      var u = clamp(sw.t / sw.dur, 0, 1);
      var hz = smooth(clamp((u - 0.15) / 0.7, 0, 1));
      var up = smooth(clamp(u / 0.3, 0, 1)) * (1 - smooth(clamp((u - 0.7) / 0.3, 0, 1)));
      v1.copy(sw.from).lerp(camPos, hz); v1.y += sw.H * up;
      v2.copy(sw.fromLook).lerp(camLook, hz);
      cam.position.copy(v1); cam.lookAt(v2);
      camFov += (70 + up * 8 - camFov) * Math.min(1, dt * 6);
    } else cam.lookAt(camLook);
    if (Math.abs(cam.fov - camFov) > 0.05) { cam.fov = camFov; cam.updateProjectionMatrix(); }
  }

  // =====================================================================
  //  ACTIVE POSE (weapons-aware)
  // =====================================================================
  function mixA(a, b, t) { var o = [], i; for (i = 0; i < a.length; i++) o.push(a[i] + (b[i] - a[i]) * t); return o; }
  // keys: [armRx, armRz, elbowR, twist, lean, armLx, armLz, elbowL, headX]
  var MK = {
    h: { rest: [-0.45, -0.16, -0.75, 0, 0.06, -0.4, 0.2, -0.9, 0], wind: [-1.25, -1.55, -0.45, 0.95, 0.12, -0.75, 0.15, -1.2, 0.05], fol: [-1.4, 0.75, -0.08, -1.05, 0.26, -1.0, -0.2, -0.9, 0.12] },
    o: { rest: [-0.45, -0.16, -0.75, 0, 0.06, -0.4, 0.2, -0.9, 0], wind: [-3.0, -0.25, -0.35, 0.25, -0.08, -2.4, 0.25, -0.5, -0.2], fol: [-0.55, -0.1, -0.05, -0.1, 0.38, -0.6, 0.1, -0.9, 0.25] }
  };
  function meleePose(T, u, style) {
    var K = MK[style ? 'o' : 'h'], a;
    if (u < 0.3) a = mixA(K.rest, K.wind, smooth(u / 0.3));
    else if (u < 0.62) a = mixA(K.wind, K.fol, smooth((u - 0.3) / 0.32));
    else a = mixA(K.fol, K.rest, smooth((u - 0.62) / 0.38));
    T.armRx = a[0]; T.armRz = a[1]; T.elbowR = a[2]; T.twist = a[3]; T.lean = a[4]; T.armLx = a[5]; T.armLz = a[6]; T.elbowL = a[7]; T.headX = a[8];
  }
  function poseActive(ch, dt, speed, airborne, st, now) {
    var T = ch.T, W = WDEFS[wIndex], gunLike = W.kind === 'gun' || W.kind === 'launcher' || W.kind === 'flame';
    var run = clamp(speed / SPRINT, 0, 1);
    var dts = Math.max(dt, 1e-4);
    var yawRate = angDiff(st.yaw, ch.prevYaw) / dts; ch.prevYaw = st.yaw;
    var accel = (speed - ch.prevSpeed) / dts; ch.prevSpeed = speed;
    ch.runAmt += (run - ch.runAmt) * Math.min(1, dt * 5);
    ch.landT = Math.max(0, ch.landT - dt);
    zeroPose(T); restPose(ch, T, now);
    ch.grounded = false; ch.moving = false;
    if (P.dead && ch.rag) { deathPose(ch, T); return; }
    if (enterT > 0) {
      T.lean = 0.5; T.legLx = -0.9; T.legRx = -0.9; T.kneeL = 0.9; T.kneeR = 0.9;
      T.armLx = -0.8; T.armRx = -0.8; T.elbowL = -0.6; T.elbowR = -0.6;
      return;
    }
    if (trav) { travPose(T); return; }
    if (swimming) { swimPose(ch, T, dt, speed, now); return; }
    var moving = speed > 0.3 && !airborne;
    var aimed = (P.aiming || shotRecent > 0) && gunLike;
    var phone = !!G.state.phoneOpen && !aimed;
    var meleeOn = meleeT > 0 || punchT > 0 || (punchRecent > 0 && !gunLike && !isCountWeapon(W));
    ch.grounded = !airborne; ch.moving = moving;
    if (moving) walkCycle(ch, T, dt, speed, run, st);
    else if (!airborne) idlePose(ch, T, dt, now, yawRate, aimed || P.reloading || meleeOn || throwT > 0 || useT > 0 || phone, gunLike);
    if (airborne) airPose(T, vy > 0.5, aimed);
    if (ch.landT > 0 && !airborne) {
      var f = ch.landT / ch.landDur;
      T.kneeL += 0.9 * f; T.kneeR += 0.9 * f; T.legLx -= 0.45 * f; T.legRx -= 0.45 * f; T.lean += 0.25 * f;
      T.armLz += 0.2 * f; T.armRz -= 0.2 * f;
    }
    if (moving) {
      T.lean += clamp(accel * 0.012, -0.12, 0.18);
      T.bodyRz = clamp(-yawRate * 0.035 * (0.3 + run), -0.22, 0.22);
    }
    var look = angDiff(P.camYaw, st.yaw);
    if (!aimed && Math.abs(look) < 2.0 && ch.idleKind !== 1) T.headY = clamp(look, -1.1, 1.1) * 0.7 - T.twist;
    T.headX += -P.pitch * (aimed ? 0.5 : 0.3);

    if (phone) { phonePose(T, false); return; }
    var u;
    if (throwT > 0) {
      u = 1 - throwT / throwDur;
      var ax = u < 0.4 ? -0.5 + 1.3 * smooth(u / 0.4) : (u < 0.65 ? 0.8 - 3.0 * smooth((u - 0.4) / 0.25) : -2.2 + 1.2 * smooth((u - 0.65) / 0.35));
      T.armRx = ax; T.elbowR = u < 0.4 ? -1.5 : -1.5 * (1 - smooth(clamp((u - 0.4) / 0.25, 0, 1))) - 0.1; T.armRz = -0.2;
      T.twist = u < 0.4 ? -0.5 * smooth(u / 0.4) : -0.5 + 1.2 * smooth(clamp((u - 0.4) / 0.3, 0, 1)); T.lean = 0.1 + 0.2 * smooth(clamp((u - 0.4) / 0.3, 0, 1));
      T.armLx = -0.9; T.elbowL = -1.0; T.armLz = 0.1; T.headX = 0.05;
      return;
    }
    if (useT > 0) {
      u = 1 - useT / useDur;
      var jab = u > 0.45 && u < 0.7 ? Math.sin((u - 0.45) / 0.25 * PI) : 0;
      T.armLx = -0.5; T.armLz = -0.45; T.elbowL = -0.5; T.armRx = -0.85 - jab * 0.25; T.armRz = 0.55 - jab * 0.2; T.elbowR = -1.95 + jab * 0.25;
      T.headX = 0.25; T.headY = -0.3; T.lean = 0.12;
      return;
    }
    if (meleeT > 0 && meleeW) { meleePose(T, 1 - meleeT / meleeDur, meleeStyle); return; }
    if (gunLike) {
      if (P.reloading) {
        var ru = 1 - reloadT / reloadDur, big = W.kind === 'launcher';
        T.armRx = -0.95; T.elbowR = -1.25; T.armRz = 0.15;
        if (ru < 0.3) { T.armLx = -0.35 - ru * 2.6; T.elbowL = -0.9 - ru * 2.0; T.armLz = -0.15; }
        else if (ru < 0.8) { T.armLx = -1.15 + Math.sin((ru - 0.3) * 14) * 0.14; T.elbowL = -1.45; T.armLz = -0.38; }
        else { T.armLx = -1.1 + (ru - 0.8) * 1.2; T.elbowL = -1.4 + (ru - 0.8) * 1.0; T.armLz = -0.3; }
        T.headX = 0.2; T.lean = Math.max(T.lean, big ? 0.16 : 0.1);
      } else if (aimed) {
        var ap = -PI / 2 - P.pitch;
        T.armRx = ap + kick * 0.12 * (W.cls === 'rocket' ? 0.4 : 1); T.elbowR = -0.05; T.armRz = 0.1;
        T.armLx = ap + 0.1 + (pumpT > 0 ? Math.sin(pumpT * 14) * 0.25 : 0); T.elbowL = -0.3; T.armLz = -0.42;
        T.lean = 0.03; T.twist = 0.12; T.headX = -P.pitch * 0.5; T.headY = -0.1; T.bodyRz = 0;
        if (W.cls === 'sniper' || W.cls === 'rifle' || W.cls === 'rocket') T.twist = 0.2;
        if (!moving) { T.legLx = -0.12; T.legRx = 0.1; T.hipYaw = 0.1; }
      } else if (!airborne) {
        T.armRx = moving ? T.armRx * 0.4 - 0.45 : -0.55; T.elbowR = -0.6; T.armRz = -0.12;
        if (W.kind !== 'gun' || W.cls === 'rifle' || W.cls === 'shotgun' || W.cls === 'sniper') { T.armLx = -0.55; T.elbowL = -0.9; T.armLz = -0.25; }
      }
    } else if (W.kind === 'melee') {
      if (W.id === 'fists') {
        if (punchRecent > 0 || punchT > 0) {
          T.armLx = -0.9; T.elbowL = -1.5; T.armLz = -0.2; T.armRx = -0.9; T.elbowR = -1.5; T.armRz = 0.2;
          if (!moving) T.lean = 0.08;
          if (punchT > 0) {
            var a = Math.sin(PI * (1 - punchT / PUNCH_T));
            if (punchArm) { T.armRx = -0.9 - 0.65 * a; T.elbowR = -1.5 * (1 - a); T.armRz = 0.2 - 0.2 * a; T.twist = 0.5 * a; }
            else { T.armLx = -0.9 - 0.65 * a; T.elbowL = -1.5 * (1 - a); T.armLz = -0.2 + 0.2 * a; T.twist = -0.5 * a; }
            T.lean = 0.2 * a; T.headX = 0;
          }
        }
      } else if (!airborne) {
        if (punchRecent > 0) { var Kr = MK.h.rest; T.armRx = Kr[0]; T.armRz = Kr[1]; T.elbowR = Kr[2]; T.armLx = Kr[5]; T.armLz = Kr[6]; T.elbowL = Kr[7]; }
        else { T.armRx = moving ? T.armRx * 0.4 - 0.3 : -0.3; T.elbowR = -0.35; T.armRz = -0.12; }
      }
    } else if (!airborne) {
      T.armRx = moving ? T.armRx * 0.4 - 0.45 : -0.55; T.elbowR = -0.65; T.armRz = -0.12;
    }
  }

  // ---------- two-handed grips: analytic 2-bone IK on the left arm ----------
  var ikT = new V3(), ikS = new V3(), ikV = new V3(), ikP = new V3(), ikU = new V3(), ikAx = new V3(), ikZ = new V3(), ikZt = new V3(), ikDown = new V3(0, -1, 0), ikBack = new V3(0, 0, 1);
  var ikQ = new THREE.Quaternion(), ikQ2 = new THREE.Quaternion();
  function applyIK(ch, dt, want) {
    ch.ikW += ((want ? 1 : 0) - ch.ikW) * Math.min(1, dt * 14);
    if (ch.ikW < 0.03) return;
    var wo = ch.wobj[wIndex]; if (!wo || !wo.lh) return;
    var pr = ch.parts, D = ch.D;
    ch.root.updateMatrixWorld(true);
    ikT.set(wo.lh[0], wo.lh[1], wo.lh[2]); pr.handR.localToWorld(ikT); pr.spine.worldToLocal(ikT);
    ikS.copy(pr.shL.position);
    ikV.copy(ikT).sub(ikS);
    var a = D.upArm, b = Math.sqrt(Math.pow(D.foreArm + 0.06, 2) + 0.0001), d = ikV.length();
    d = clamp(d, Math.abs(a - b) + 0.02, (a + b) * 0.998);
    ikV.normalize();
    var cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), A = Math.acos(cosA), sinA = Math.sin(A);
    ikP.set(0.45, -1, -0.35).normalize();
    ikAx.crossVectors(ikV, ikP); if (ikAx.lengthSq() < 1e-6) ikAx.set(1, 0, 0); ikAx.normalize();
    ikU.crossVectors(ikAx, ikV).multiplyScalar(sinA).addScaledVector(ikV, cosA).normalize();
    var cosE = clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1), bend = PI - Math.acos(cosE);
    ikQ.setFromUnitVectors(ikDown, ikU);
    ikZ.copy(ikBack).applyQuaternion(ikQ);
    ikZt.copy(ikP).addScaledVector(ikU, -ikP.dot(ikU)).multiplyScalar(-1);
    if (ikZt.lengthSq() > 1e-6) {
      ikZt.normalize();
      var phi = Math.atan2(ikU.dot(ikAx.crossVectors(ikZ, ikZt)), ikZ.dot(ikZt));
      ikQ2.setFromAxisAngle(ikU, phi); ikQ.premultiply(ikQ2);
    }
    pr.shL.quaternion.slerp(ikQ, ch.ikW);
    pr.elL.rotation.x += (-bend - pr.elL.rotation.x) * ch.ikW;
  }

  // =====================================================================
  //  MAIN UPDATE
  // =====================================================================
  var useDur = 1.3, throwDur = 0.6, useDone = true;
  function updateWeaponVis(show, dt, now) {
    var W = WDEFS[wIndex], i, hide = throwT > 0 && throwReleased;
    for (i = 0; i < act.weapons.length; i++) act.weapons[i].visible = show && i === wIndex && !hide && !(W.kind === 'heal' && useT <= 0 && false);
    act.tank.visible = show && W.cls === 'flamer';
    var wo = act.wobj[wIndex];
    if (wo && wo.parts) {
      if (wo.parts.flame) {
        var on = W.cls === 'flamer' ? flaming : (throwT > 0 && !throwReleased);
        wo.parts.flame.visible = on;
        if (on) { var fl = 0.8 + Math.random() * 0.5; if (W.cls === 'flamer') wo.parts.flame.scale.set(0.03 * fl, 0.03 * fl, 0.09 * fl); else wo.parts.flame.scale.set(0.05 * fl, 0.05 * fl, 0.12 * fl); }
      }
      if (wo.parts.proj) wo.parts.proj.visible = W.clip > 0;
    }
    act.phone.visible = act.phone.visible && !show;
  }
  function update(dt, game) {
    var st = S();
    if (!st || !G.state.running || !G.camera || !act) return;
    var inp = G.input || { keys: {}, mouseDX: 0, mouseDY: 0 };
    var keys = inp.keys || {};
    var now = G.state.time || 0;
    var rdt = (G.state.rawDt > 0) ? Math.min(G.state.rawDt, 0.05) : dt;
    var phoneOpen = !!G.state.phoneOpen;
    var i;

    var qWant = !!keys.KeyQ && !st.vehicle && !P.dead && !sw.active && !phoneOpen;
    if (qWant && !wheel.open) openWheel();
    else if (!qWant && wheel.open) closeWheel(!st.vehicle && !P.dead);

    var dx = inp.mouseDX || 0, dy = inp.mouseDY || 0;
    if (!inp.locked && !inp.mouseDown) { dx = 0; dy = 0; }
    if (wheel.open) { wheelInput(dx, dy); dx = 0; dy = 0; }
    if (phoneOpen || sw.active) { dx = 0; dy = 0; }
    if (dx || dy) {
      var s = SENS * (P.aiming ? 0.6 : 1) * (scopeAmt > 0.5 ? 0.3 : 1);
      P.camYaw -= dx * s;
      P.pitch = clamp(P.pitch - dy * s, -1.2, 1.0);
      lastMouseMove = now;
    }

    if (st.hp < lastHp) lastCombat = now;
    if (st.armor != null) { if (st.armor < lastArmor - 0.01) lastCombat = now; lastArmor = st.armor; }
    var calm = !P.dead && st.hp > 0 && st.hp < st.maxHp && now - lastCombat > 6;
    st.regen = calm;
    if (calm) {
      regenAcc += dt * 3.0;
      if (regenAcc >= 1) { var add = Math.floor(regenAcc); regenAcc -= add; st.hp = Math.min(st.maxHp, st.hp + add); }
    }
    lastHp = st.hp;

    for (i = 0; i < CHL.length; i++) if (CHL[i] !== act) updateInactive(CHL[i], dt, now, st);

    if (sw.active) {
      sw.t += rdt;
      if (G.state.charSwitch) G.state.charSwitch.t = clamp(sw.t / sw.dur, 0, 1);
      if (sw.t >= sw.dur) endSwitch();
    }
    // blind flash overlay
    if (flashBlind > 0) { flashBlind = Math.max(0, flashBlind - rdt * 0.9); flashOverlay(Math.min(1, flashBlind * 1.2)); if (flashBlind <= 0) flashOverlay(0); }

    if (!P.dead && st.hp <= 0) die();
    if (P.dead) {
      deadT -= dt;
      shotRecent = 0; P.aiming = false; P.scoped = false; st.scoped = false; scopeAmt = 0;
      updateRagdoll(act, dt);
      poseActive(act, dt, 0, false, st, now);
      applyPose(act, dt);
      placeRoot(act, st.pos.x, st.pos.y, st.pos.z, st.yaw);
      act.phone.visible = false; act.tank.visible = false;
      updateBlob(act, st.pos.x, st.pos.z, st.pos.y, true);
      updateCamera(dt); updateFx(dt); updateProjs(dt); updateBurners(dt); updateTrail(dt, null);
      if (deadT <= 0) respawn();
      return;
    }

    // weapon select: 1-6 slots, [ ] and scroll cycle owned weapons
    for (i = 1; i <= 6; i++) {
      var dn = !!keys['Digit' + i];
      if (dn && !prevDigit[i] && !sw.active) selectSlot(i);
      prevDigit[i] = dn;
    }
    var bl = !!keys.BracketLeft, br = !!keys.BracketRight;
    if (bl && !prevBr[0] && !sw.active) cycleWeapon(-1);
    if (br && !prevBr[1] && !sw.active) cycleWeapon(1);
    prevBr[0] = bl; prevBr[1] = br;
    if (wheelPending !== 0) { if (!sw.active && !wheel.open) cycleWeapon(wheelPending > 0 ? 1 : -1); wheelPending = 0; }

    var cDown = !!keys.KeyC;
    if (cDown && !prevKeyC) {
      if (!switchCharacter(null)) {
        if ((st.wanted | 0) > 0) killFeed('通緝中無法切換角色');
        else if (lockedByStory()) killFeed('現在無法切換角色');
      }
    }
    prevKeyC = cDown;
    coverUpdate(dt, st, keys, !st.vehicle && !swimming && !trav && !P.dead && !sw.active && !phoneOpen && !wheel.open && onGround && st.alive !== false);

    var fDown = !!keys.KeyF;
    if (fDown && !prevKeyF && G.vehicle && !sw.active && !trav) {
      if (st.vehicle) { if (G.vehicle.exit) G.vehicle.exit(); }
      else if (G.vehicle.tryEnter) G.vehicle.tryEnter();
      if (!st.vehicle) { vy = 0; var g0 = groundUnder(st.pos.x, st.pos.z); if (st.pos.y < g0) st.pos.y = g0; }
      else { swimming = false; P.swimming = false; closeWheel(false); cancelActions(); }
    }
    prevKeyF = fDown;

    P.aiming = !!(P.rmb || inp.rightDown) && !st.vehicle && !swimming && !trav && !sw.active && !phoneOpen && !wheel.open;
    var W = WDEFS[wIndex];
    coverPost(dt);
    P.scoped = W.cls === 'sniper' && P.aiming && !P.reloading && boltT < 0.45 && !st.vehicle;
    st.scoped = P.scoped;
    scopeAmt += ((P.scoped ? 1 : 0) - scopeAmt) * Math.min(1, dt * 10);
    shotRecent = Math.max(0, shotRecent - dt);
    punchRecent = Math.max(0, punchRecent - dt);
    pumpT = Math.max(0, pumpT - dt);
    boltT = Math.max(0, boltT - dt);
    kick = Math.max(0, kick - dt * 8);
    if (ejectT > 0) { ejectT -= dt; if (ejectT <= 0) { if (act.wobj[wIndex] && act.wobj[wIndex].eject) { aimSetup(); doEject(); } } }
    var airborne = false, speed = 0, sprinting = false;

    if (st.vehicle && !prevVeh) { enterT = 0.28; enterFrom.copy(act.root.position); }
    else if (!st.vehicle && prevVeh) { act.root.scale.setScalar(1); enterT = 0; }
    prevVeh = st.vehicle;

    if (st.vehicle && st.vehicle.pos) {
      var v = st.vehicle;
      st.pos.copy(v.pos); st.pos.y = Math.max(waterLevel() - 1, v.pos.y || 0);
      st.yaw = v.yaw || 0;
      P.reloading = false; P.aiming = false; punchT = 0; if (flaming) emit('weaponSfx', { kind: 'flame', id: 'flamer', on: false }); flaming = false; meleeT = 0;
      if (enterT > 0) {
        enterT -= dt;
        var f = 1 - clamp(enterT / 0.28, 0, 1);
        act.root.visible = true;
        poseActive(act, dt, 0, false, st, now);
        applyPose(act, dt);
        placeRoot(act, enterFrom.x + (st.pos.x - enterFrom.x) * f, st.pos.y + (1 - f) * 0.2, enterFrom.z + (st.pos.z - enterFrom.z) * f, st.yaw);
        act.root.scale.setScalar(Math.max(0.05, 1 - f));
        if (enterT <= 0) { act.root.visible = false; act.root.scale.setScalar(1); }
      } else act.root.visible = false;
      sprintAmt += (0 - sprintAmt) * Math.min(1, dt * 6);
      act.blob.visible = false; act.phone.visible = false; act.tank.visible = false;
      for (i = 0; i < act.weapons.length; i++) act.weapons[i].visible = false;
    } else {
      act.root.visible = scopeAmt < 0.6;
      var locked = sw.active;
      var fw = locked ? 0 : (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
      var rt = locked ? 0 : (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
      var sy = Math.sin(P.camYaw), cy = Math.cos(P.camYaw);
      var mx = sy * fw - cy * rt, mz = cy * fw + sy * rt;
      var ml = Math.sqrt(mx * mx + mz * mz);
      if (ml > 0.01) { mx /= ml; mz /= ml; }
      var shift = !!(keys.ShiftLeft || keys.ShiftRight);
      var wl = waterLevel(), blocked = false, gy;

      if (trav) {
        updateTrav(dt, st);
      } else if (swimming) {
        var sspd = shift ? SWIM_FAST : SWIM;
        if (ml > 0.01) {
          var nx = st.pos.x + mx * sspd * dt, nz = st.pos.z + mz * sspd * dt;
          if (!waterAt(nx, nz)) {
            var lx = nx + mx * 0.5, lz = nz + mz * 0.5;
            if (!(G.world && G.world.collide && G.world.collide(lx, lz, RADIUS))) startTrav('climb', st, lx, groundAt(lx, lz), lz, groundAt(lx, lz) + 0.3, 0.6);
          } else { st.pos.x = nx; st.pos.z = nz; }
          speed = sspd;
          st.yaw += angDiff(Math.atan2(mx, mz), st.yaw) * Math.min(1, dt * 6);
        }
        if (!trav && !waterAt(st.pos.x, st.pos.z)) { swimming = false; P.swimming = false; onGround = false; vy = 0; }
      } else {
        var sprint = shift && !P.aiming && !flaming;
        var spd = (sprint ? SPRINT : WALK) * (P.aiming ? 0.6 : 1) * (flaming ? 0.7 : 1) * (W.cls === 'rocket' && P.aiming ? 0.85 : 1);
        if (ml > 0.01) {
          st.pos.x += mx * spd * dt; st.pos.z += mz * spd * dt;
          speed = spd; sprinting = sprint && onGround;
          if (!(P.aiming || shotRecent > 0 || flaming)) st.yaw += angDiff(Math.atan2(mx, mz), st.yaw) * Math.min(1, dt * 12);
        }
        if (P.aiming || shotRecent > 0) st.yaw += angDiff(P.camYaw, st.yaw) * Math.min(1, dt * 16);

        if (onGround && keys.Space && !locked) {
          if (!(ml > 0.01 && tryVault(st, mx, mz))) { vy = JUMP_V; onGround = false; }
        }
        gy = groundUnder(st.pos.x, st.pos.z);
        vyBefore = vy;
        if (onGround && !trav) {
          if (st.pos.y - gy > 0.35) onGround = false;
          else st.pos.y = gy;
        }
        if (!onGround && !trav) {
          vy -= GRAV * dt; st.pos.y += vy * dt;
          if (st.pos.y <= gy && vy <= 0) { st.pos.y = gy; vy = 0; onGround = true; }
        }
        airborne = !onGround && !trav;
        if (wasAir && onGround) {
          var hard = vyBefore < -8;
          for (i = 0; i < (hard ? 4 : 2); i++) spawnPuff(st.pos.x, st.pos.y, st.pos.z, hard ? 0.4 : 0.28);
          if (hard) shake = Math.max(shake, 0.12);
          act.landDur = hard ? 0.35 : 0.22; act.landT = act.landDur;
        }
        wasAir = airborne;
        if (!trav && waterAt(st.pos.x, st.pos.z) && st.pos.y <= wl + 0.4) {
          swimming = true; P.swimming = true; onGround = false; wasAir = false; airborne = false;
          if (vy > 0) vy = 0;
          cancelActions(); closeWheel(false);
          for (i = 0; i < 3; i++) spawnPuff(st.pos.x, wl, st.pos.z, 0.45, 0xe8f4ff);
          emit('splash', { pos: st.pos.clone(), speed: Math.abs(vy) });
        }
      }

      if (!trav && G.world && G.world.collide) {
        for (var it = 0; it < 3; it++) {
          var c = G.world.collide(st.pos.x, st.pos.z, RADIUS);
          if (!c) break;
          var pen = c.pen || 0;
          if (pen > 0.001) blocked = true;
          st.pos.x += (c.nx || 0) * pen; st.pos.z += (c.nz || 0) * pen;
        }
        if (blocked && sprinting && ml > 0.01 && onGround && !swimming) tryVault(st, mx, mz);
      }
      for (i = 0; i < CHL.length; i++) {
        var o = CHL[i]; if (o === act) continue;
        var ox = st.pos.x - o.pos.x, oz = st.pos.z - o.pos.z, od = Math.sqrt(ox * ox + oz * oz);
        if (od < 0.7 && od > 1e-4 && Math.abs(st.pos.y - o.pos.y) < 1.5) { st.pos.x = o.pos.x + ox / od * 0.7; st.pos.z = o.pos.z + oz / od * 0.7; }
      }
      sprintAmt += ((sprinting ? 1 : 0) - sprintAmt) * Math.min(1, dt * 5);

      // reload
      var rDown = !!keys.KeyR;
      if (rDown && !prevKeyR && !swimming && !trav) startReload();
      prevKeyR = rDown;
      if (P.reloading) {
        reloadT -= dt;
        var ru2 = 1 - reloadT / reloadDur;
        if (!reloadEvt && ru2 > 0.5) { reloadEvt = 1; emit('weaponSfx', { kind: 'reload2', id: W.id }); }
        if (reloadT <= 0) finishReload();
      }

      // firing
      fireCd -= dt;
      var canFire = !swimming && !trav && !wheel.open && !sw.active && !phoneOpen;
      var fireHeld = ((inp.mouseDown && (inp.locked || overCanvas)) || !!keys.KeyE) && canFire;
      var press = fireHeld && !prevFire;
      prevFire = fireHeld;
      var busy = meleeT > 0 || throwT > 0 || useT > 0 || punchT > 0;
      if (W.kind === 'flame') {
        var want = fireHeld && W.clip > 0 && !P.reloading && canFire;
        if (want && !flaming) { flaming = true; flameAcc = 0; emit('weaponSfx', { kind: 'flame', id: W.id, on: true }); }
        if (!want && flaming) { flaming = false; emit('weaponSfx', { kind: 'flame', id: W.id, on: false }); }
        if (flaming) {
          flameAcc += dt;
          while (flameAcc >= W.delay && W.clip > 0) { flameAcc -= W.delay; W.clip--; flameTick(W, dt); }
          syncWeapon();
          if (W.clip <= 0) { flaming = false; emit('weaponSfx', { kind: 'flame', id: W.id, on: false }); startReload(); }
        }
        if (fireHeld && W.clip <= 0 && !P.reloading && fireCd <= 0) { fireCd = 0.3; if (poolOf(W) > 0) startReload(); else emit('weaponSfx', { kind: 'dry', id: W.id }); }
      } else if (fireCd <= 0 && !P.reloading && !busy && canFire) {
        var trig = W.auto ? fireHeld : press;
        if (trig) {
          if (W.kind === 'melee') { startMelee(W, now); fireCd = W.delay; }
          else if (W.kind === 'throw') {
            if (poolOf(W) > 0) { throwT = throwDur = 0.6; throwW = W; throwReleased = false; fireCd = W.delay; emit('weaponSfx', { kind: 'throwwind', id: W.id }); }
            else { fireCd = 0.3; emit('weaponSfx', { kind: 'dry', id: W.id }); }
          } else if (W.kind === 'heal') {
            if (poolOf(W) > 0 && st.hp < st.maxHp) { useT = useDur = 1.3; useW = W; useDone = false; fireCd = W.delay; emit('weaponSfx', { kind: 'syringe', id: W.id }); }
            else fireCd = 0.3;
          } else if (W.clip <= 0) {
            if (poolOf(W) > 0) startReload(); else emit('weaponSfx', { kind: 'dry', id: W.id });
            fireCd = 0.28;
          } else {
            W.clip--; fireCd = W.delay;
            if (W.kind === 'launcher') fireLauncher(W); else fireGun(W);
            if (W.cls === 'shotgun') pumpT = 0.6;
            syncWeapon();
            if (W.clip <= 0 && poolOf(W) > 0 && (W.auto || W.kind === 'launcher')) startReload();
          }
        }
      }
      if (punchT > 0) {
        punchT -= dt;
        if (punchHitT > 0) { punchHitT -= dt; if (punchHitT <= 0) meleeHitPunch(); }
      }
      if (meleeT > 0) {
        meleeT -= dt;
        var mu = 1 - meleeT / meleeDur;
        if (!meleeHitDone && mu >= 0.45) {
          meleeHitDone = true;
          meleeHit(meleeW.dmg, meleeW.reach, Math.cos(meleeW.arc), meleeW.cls === 'crowbar' ? 1 : 3, meleeW.id, meleeW.vdmg);
        }
      }
      if (throwT > 0) {
        throwT -= dt;
        var tu = 1 - throwT / throwDur;
        if (!throwReleased && tu >= 0.45) { throwReleased = true; releaseThrow(throwW); }
        if (throwT <= 0 && throwW && poolOf(throwW) <= 0 && wIndex === throwW.index) {
          var fb = WDEFS[slotMem[2]] && WDEFS[slotMem[2]].owned ? slotMem[2] : 0; setWeapon(fb);
        }
      }
      if (useT > 0) {
        useT -= dt;
        if (!useDone && 1 - useT / useDur >= 0.6) {
          useDone = true; var hv = useW.heal || 60;
          st.hp = Math.min(st.maxHp, st.hp + hv); if (useW.ammoKey) pool[useW.ammoKey] = Math.max(0, pool[useW.ammoKey] - 1);
          emit('heal', { amount: hv }); emit('weaponSfx', { kind: 'inject', id: useW.id }); saveDirty = true; syncWeapon(); killFeed('注射醫療針 +' + hv);
        }
        if (useT <= 0 && useW && poolOf(useW) <= 0 && wIndex === useW.index) { var fb2 = WDEFS[slotMem[2]] && WDEFS[slotMem[2]].owned ? slotMem[2] : 0; setWeapon(fb2); }
      }

      // animate
      poseActive(act, dt, speed, airborne, st, now);
      if (cover.amt > 0.01 && !airborne && !swimming && !trav) coverPose(act);
      applyPose(act, dt);
      if (swimming && !trav) {
        var hzn = clamp(act.C.bodyRx / 1.3, 0, 1);
        var tgt = wl - 1.42 + 1.12 * hzn + Math.sin(now * 2.2) * 0.04 + (keys.Space ? 0.1 : 0);
        if (vy < 0 && st.pos.y > tgt) { vy -= GRAV * dt; st.pos.y = Math.max(tgt, st.pos.y + vy * dt); if (st.pos.y <= tgt) vy = 0; }
        else { vy = 0; st.pos.y += (tgt - st.pos.y) * Math.min(1, dt * 3); }
      }
      placeRoot(act, st.pos.x, st.pos.y, st.pos.z, st.yaw);
      var showGun = !swimming && !trav && !(phoneOpen && !P.aiming);
      var ikWant = showGun && (W.kind === 'gun' || W.kind === 'launcher' || W.kind === 'flame') && (P.aiming || shotRecent > 0) && !P.reloading && !P.dead;
      applyIK(act, dt, ikWant);
      updateWeaponVis(showGun, dt, now);
      act.phone.visible = phoneOpen && !swimming && !trav && !P.aiming;
      updateBlob(act, st.pos.x, st.pos.z, swimming ? wl : groundAt(st.pos.x, st.pos.z), !swimming);
      if (act.blob.visible) { var bs = 1 / (1 + Math.max(0, st.pos.y - groundAt(st.pos.x, st.pos.z)) * 0.4); act.blob.scale.set(bs, bs, bs); act.blob.material.opacity = 0.35 * bs; }
    }
    act.pos.copy(st.pos); act.yaw = st.yaw;
    if (wheel.open) refreshWheelSlots();
    if (saveDirty) { saveT -= dt; if (saveT <= 0) { saveT = 2.5; saveDirty = false; saveArms(); } }

    updateCamera(dt);
    updateFx(dt);
    updateProjs(dt); updateBurners(dt); updateTrail(dt, W);
  }

  function init(game) {
    if (initialized) return; initialized = true;
    var st = S();
    LOWQ = !!(G.settings && G.settings.quality === 'low');
    buildWeaponGeos();
    CH.lucia = buildCharacter(CDEF.lucia); CH.jason = buildCharacter(CDEF.jason);
    CHL = [CH.lucia, CH.jason];
    for (var i = 0; i < CHL.length; i++) { G.scene.add(CHL[i].root); G.scene.add(CHL[i].blob); }
    act = CH.lucia; P.mesh = act.root; P.current = 'lucia';
    muzzle = new THREE.Object3D(); muzzle.position.set(0, -0.3, 0.02); act.parts.handR.add(muzzle);
    flashGroup = new THREE.Group(); flashGroup.visible = false; muzzle.add(flashGroup);
    var fm = new THREE.MeshBasicMaterial({ color: 0xffd060, transparent: true, opacity: 0.95, depthWrite: false });
    flashGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), fm));
    var f2 = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.3, 0.02), fm); f2.position.y = -0.12; flashGroup.add(f2);
    flashGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.02), fm));
    flashGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.2), fm));
    flashLight = new THREE.PointLight(0xffaa44, 0, 10);
    G.scene.add(flashLight);
    boomLight = new THREE.PointLight(0xffaa44, 0, 60); G.scene.add(boomLight);
    CH.jason.wIndex = 1;
    loadArms();
    for (var ai = 0; ai < WDEFS.length; ai++) applyAttach(WDEFS[ai]);
    var dmgOrig = G.damagePlayer;
    if (dmgOrig && !dmgOrig._cover) {
      var dmgWrap = function (n, src) { /* absorbDamage is applied by the wrapped function */ return dmgOrig.call(G, coverReduce(n, src), src); };
      dmgWrap._cover = true; dmgWrap._v7 = true; G.damagePlayer = dmgWrap;
    }
    setWeapon(1, true);
    applyShadowSettings();
    refreshWheelSlots();
    G.state.weaponWheel = WW;
    G.state.charSwitch = { active: false, from: null, to: 'lucia', t: 1 };
    G.state.smoke = [];
    placeCharacters();
    if (st) { st.character = 'lucia'; lastHp = st.hp; st.scoped = false; }

    document.addEventListener('mousedown', function (e) {
      if (e.button === 2) P.rmb = true;
      else if (e.button === 0 && G.state.running && G.input && !G.input.locked) {
        try { var el = G.renderer && G.renderer.domElement; if (el && el.requestPointerLock) el.requestPointerLock(); } catch (er) {}
      }
    });
    document.addEventListener('mouseup', function (e) { if (e.button === 2) P.rmb = false; });
    document.addEventListener('mousemove', function (e) {
      var tg = e.target, tn = tg && tg.tagName;
      overCanvas = !(tn === 'BUTTON' || tn === 'INPUT' || tn === 'SELECT' || tn === 'A' || tn === 'TEXTAREA');
    });
    document.addEventListener('contextmenu', function (e) { if (G.state.running) e.preventDefault(); });
    document.addEventListener('wheel', function (e) {
      if (G.state.running && !G.state.paused && e.deltaY && !G.state.phoneOpen) wheelPending = e.deltaY > 0 ? 1 : -1;
    }, { passive: true });
    window.addEventListener('blur', function () { P.rmb = false; });
    window.addEventListener('beforeunload', function () { saveArms(); });

    if (G.on) {
      G.on('start', function () {
        var s = S();
        if (s && !s.vehicle) { placeCharacters(); camInit = false; }
        lastHp = s ? s.hp : 100;
      });
      G.on('settingsChanged', applyShadowSettings);
      G.on('pause', function (d) { if (d && d.paused && wheel.open) closeWheel(false); });
      G.on('explosion', function (d) {
        var s = S(); if (!s || !d || !d.pos) return;
        var dist = Math.sqrt(Math.pow(d.pos.x - s.pos.x, 2) + Math.pow(d.pos.z - s.pos.z, 2));
        shake = Math.max(shake, clamp(1.1 - dist / 70, 0, 1));
      });
      G.on('pickup', function (d) {
        if (!d || d.kind !== 'ammo') return;
        var W = WDEFS[wIndex], amt = d.amount || 30;
        var key = (W.ammoKey && W.kind !== 'melee' && !isCountWeapon(W)) ? W.ammoKey : 'pistol';
        addAmmoKey(key, key === 'smg' || key === 'pistol' ? amt : Math.max(2, Math.round(amt / 6)));
        if (key !== 'pistol') addAmmoKey('pistol', Math.round(amt * 0.4));
        syncWeapon();
      });
      G.on('vehicleCrash', function (d) {
        var s = S(); if (!s || !d) return;
        var mine = d.vehicle && d.vehicle === s.vehicle;
        var amt = clamp((d.speed || 0) / 30, 0, 1);
        if (mine) shake = Math.max(shake, 0.25 + amt * 0.6);
        else if (d.vehicle && d.vehicle.pos) {
          var dist = Math.sqrt(Math.pow(d.vehicle.pos.x - s.pos.x, 2) + Math.pow(d.vehicle.pos.z - s.pos.z, 2));
          shake = Math.max(shake, clamp(amt * (1 - dist / 40), 0, 0.5));
        }
      });
      G.on('vehicleExited', function (d) {
        var s = S(); if (!s || s.vehicle) return;
        vy = 0; trav = null; P.vaulting = false; enterT = 0;
        if (act) { act.root.visible = true; act.root.scale.setScalar(1); }
        if (waterAt(s.pos.x, s.pos.z) && s.pos.y <= waterLevel() + 0.4) {
          swimming = true; P.swimming = true; onGround = false; wasAir = false;
          emit('splash', { pos: s.pos.clone(), speed: 0 });
        } else { onGround = s.pos.y - groundAt(s.pos.x, s.pos.z) < 0.35; wasAir = !onGround; }
      });
      G.on('bikeFall', function () {
        shake = Math.max(shake, 0.35);
        if (act) { act.landDur = 0.5; act.landT = 0.5; }
      });
      G.on('busted', function () {
        var s = S(); if (!s || P.dead) return;
        respawn('busted');
      });
    }
  }

  G.player = P;
  G.modules = G.modules || {};
  G.modules.player = { init: init, update: update };
})();
