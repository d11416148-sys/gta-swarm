(function () {
  'use strict';
  // v4 "Solara" Player: two protagonists (Luna / Jace), detailed merged-segment characters,
  // swimming, weapon wheel (hold Q), character switch (C) with sky swoop, vaulting, ragdoll-ish death.
  var G = window.Game;
  if (!G) { console.warn('player.js: Game missing'); return; }

  var PI = Math.PI, TAU = Math.PI * 2;
  var V3 = THREE.Vector3;
  var WALK = 5.0, SPRINT = 9.0, JUMP_V = 7.5, GRAV = 24, RADIUS = 0.4;
  var SWIM = 2.4, SWIM_FAST = 3.8;
  var SENS = 0.0022, RANGE = 140, PUNCH_T = 0.3, SWITCH_DUR = 1.5, VAULT_MAX_H = 1.35;

  // ---------- weapon definitions ----------
  var WDEFS = [
    { id: 'fists', name: '拳頭', melee: true, clip: 0, max: 0, auto: false, delay: 0.32, reload: 0, dmg: 18, vdmg: 0, pellets: 0, spread: 0, recoil: 0, shake: 0, mz: 0, tracer: 0 },
    { id: 'pistol', name: '手槍', clip: 12, max: 12, auto: false, delay: 0.2, reload: 1.2, dmg: 25, vdmg: 15, pellets: 1, spread: 0.004, recoil: 0.02, shake: 0.10, mz: -0.22, tracer: 0xffe080, flash: 0.9 },
    { id: 'smg', name: '衝鋒槍', clip: 30, max: 30, auto: true, delay: 0.075, reload: 1.7, dmg: 13, vdmg: 8, pellets: 1, spread: 0.02, recoil: 0.009, shake: 0.07, mz: -0.46, tracer: 0xffd070, flash: 0.75 },
    { id: 'shotgun', name: '霰彈槍', clip: 6, max: 6, auto: false, delay: 0.95, reload: 2.3, dmg: 14, vdmg: 10, pellets: 6, spread: 0.07, recoil: 0.07, shake: 0.32, mz: -0.72, tracer: 0xffb060, flash: 1.5 }
  ];
  var wIndex = 1;

  var P = {
    mesh: null,
    weapons: WDEFS,
    weapon: { id: 'pistol', name: '手槍', clip: 12, max: 12, auto: false },
    ammo: { clip: 12, max: 12 },
    camYaw: 0, pitch: -0.15,
    aiming: false, reloading: false, dead: false,
    characters: [{ id: 'lucia', name: '露娜' }, { id: 'jason', name: '傑斯' }],
    current: 'lucia',
    swimming: false, vaulting: false, switching: false
  };

  var vy = 0, onGround = true, wasAir = false, vyBefore = 0;
  var fireCd = 0, reloadT = 0, shotRecent = 0, kick = 0, flashT = 0, pumpT = 0;
  var punchT = 0, punchHitT = 0, punchArm = 0, punchCombo = 0, punchLast = -9, punchRecent = 0, punchDmg = 0;
  var deadT = 0;
  var lastMouseMove = 0, lastCombat = -99, lastHp = 100, regenAcc = 0, lastArmor = 0, deathPos = null;
  var prevKeyF = false, prevKeyR = false, prevKeyC = false, prevFire = false, wheelPending = 0;
  var prevDigit = [false, false, false, false];
  var overCanvas = true;
  var prevVeh = null, enterT = 0;
  var sprintAmt = 0, shake = 0;
  var camPos = new V3(), camInit = false, camFov = 70, camDist = 4.6, camShoulder = 0.25, lookAheadSm = 0;
  var camBase = new V3(), camWant = new V3(), camDir = new V3(), camLook = new V3(), camClipD = new V3();
  var muzzle = null, flashGroup = null, flashLight = null;
  var tracers = [], sparks = [], puffs = [];
  var sparkGeo = null, puffGeo = null;
  var v1 = new V3(), v2 = new V3();
  var aimDir = new V3(), camR = new V3(), camU = new V3(), org = new V3(), mp = new V3(), pdir = new V3(), endP = new V3();
  var enterFrom = new V3();
  var initialized = false;

  var CH = {}, CHL = [], act = null;
  var swimming = false, trav = null;
  var sw = { active: false, t: 0, dur: SWITCH_DUR, from: new V3(), fromLook: new V3(), H: 40 };
  var wheel = { open: false, x: 0, y: 0 };
  var WW = { open: false, hover: -1, slots: [], layout: 'clockwise-from-top' };
  var unlocked = { fists: true, pistol: true, smg: true, shotgun: true };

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
  //  GEOMETRY BUILDER: primitives merged per bone segment, vertex-colored by slot
  // =====================================================================
  var SK = 0, HR = 1, TP = 2, BT = 3, SH = 4, SO = 5, EW = 6, IR = 7, LP = 8, BR = 9, GD = 10, BL = 11, TA = 12, BA = 13, LL = 14, ST = 15, LC = 16, PT = 17, MT = 18, NSLOT = 19;
  var LOWQ = false, CHAR_MAT = null;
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
  Builder.prototype.lathe = function (slot, pts, x, y, z, sx, sz, n) {
    n = sg(n || 12);
    var arr = [];
    for (var i = 0; i < pts.length; i++) arr.push(new THREE.Vector2(pts[i][0], pts[i][1]));
    if (arr[0].y > arr[arr.length - 1].y) arr.reverse();
    var g = new THREE.LatheGeometry(arr, n);
    this.add(g, slot, MX(x, y, z, 0, 0, 0, sx || 1, 1, sz || 1));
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
  Builder.prototype.build = function () {
    var g = new THREE.BufferGeometry(), nV = this.p.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(nV * 3), 3));
    g.userData.slots = new Uint8Array(this.s);
    g.computeBoundingSphere();
    return g;
  };
  function paint(geo, pal) {
    var sl = geo.userData.slots, col = geo.attributes.color, a = col.array;
    for (var i = 0; i < sl.length; i++) { var c = pal[sl[i]] || pal[0]; a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    col.needsUpdate = true;
  }
  function palFromHex(list) { var p = []; for (var i = 0; i < list.length; i++) p.push(new THREE.Color(list[i])); return p; }

  // ---------- character definitions ----------
  var CDEF = {
    lucia: {
      id: 'lucia', name: '露娜', female: true,
      D: { hipY: 0.91, hipX: 0.092, thigh: 0.43, shin: 0.425, foot: 0.055, spineY: 0.08, shX: 0.175, shY: 0.415, neckY: 0.48, upArm: 0.27, foreArm: 0.245 },
      base: { skin: 0xc68c62, hair: 0x17100c, iris: 0x4a2c18, lips: 0x9c4a4a },
      outfits: [
        { name: '白背心配牛仔短褲', en: 'White tank & denim shorts', top: 0xf0efe9, bottom: 0x5277b0, legsCovered: false, shoe: 0xf5f5f5, sole: 0xd8d8d8, belt: 0x6a4a2a },
        { name: '黑背心配牛仔褲', en: 'Black tank & jeans', top: 0x1c1c21, bottom: 0x2c4672, legsCovered: true, shoe: 0x26262a, sole: 0xeeeeee, belt: 0x1a1a1a },
        { name: '粉紅背心配短褲', en: 'Pink tank & shorts', top: 0xe2689c, bottom: 0x6f94c8, legsCovered: false, shoe: 0xffffff, sole: 0xe6e6e6, belt: 0xf0f0f0 },
        { name: '橘色背心配牛仔褲', en: 'Orange tank & jeans', top: 0xe0782c, bottom: 0x23324f, legsCovered: true, shoe: 0xe8e2d0, sole: 0x8a6a4a, belt: 0x3a2a1a },
        { name: '藍綠背心配破褲短褲', en: 'Teal tank & cut-offs', top: 0x1f9a8e, bottom: 0x8aa6cf, legsCovered: false, shoe: 0x2a2a2a, sole: 0xf0f0f0, belt: 0x5a3a1a }
      ]
    },
    jason: {
      id: 'jason', name: '傑斯', female: false,
      D: { hipY: 0.96, hipX: 0.1, thigh: 0.45, shin: 0.45, foot: 0.06, spineY: 0.08, shX: 0.215, shY: 0.46, neckY: 0.53, upArm: 0.29, foreArm: 0.26 },
      base: { skin: 0xd6a47c, hair: 0x2e2218, iris: 0x3d5d70, lips: 0xa87363 },
      outfits: [
        { name: '島嶼印花襯衫配橄欖工作褲', en: 'Island print shirt & olive cargos', top: 0x2a7c88, pattern: 0xe8d9a0, bottom: 0x5f6044, shoe: 0x5a3a22, sole: 0x2a2a2a, belt: 0x2a1d14 },
        { name: '灰襯衫配深色工作褲', en: 'Grey shirt & dark cargos', top: 0x7a7e84, bottom: 0x3b4536, shoe: 0x2b2b2b, sole: 0x1e1e1e, belt: 0x1a1a1a },
        { name: '黑襯衫配卡其工作褲', en: 'Black shirt & khaki cargos', top: 0x1f2024, bottom: 0x8a7b58, shoe: 0x6b4a2a, sole: 0x2a2a2a, belt: 0x3a2a1a },
        { name: '紅格紋襯衫配灰工作褲', en: 'Red flannel & grey cargos', top: 0x8c2626, pattern: 0x2a1414, bottom: 0x55585a, shoe: 0x3a2a1e, sole: 0x1a1a1a, belt: 0x222222 },
        { name: '白亞麻襯衫配駝色工作褲', en: 'White linen & tan cargos', top: 0xe9e4d8, bottom: 0xa08860, shoe: 0x4a3020, sole: 0x2a2a2a, belt: 0x3a2414 }
      ]
    }
  };

  // ---------- segment builders (L side = +x = side +1, R side = -x = side -1; character faces +z) ----------
  function buildPelvis(F) {
    var b = new Builder();
    if (F) {
      b.lathe(BT, [[0.001, -0.13], [0.08, -0.135], [0.15, -0.09], [0.172, -0.02], [0.16, 0.05], [0.13, 0.1], [0.001, 0.105]], 0, 0, 0, 1, 0.72);
      b.ring(BL, 0.134, 0.012, 0, 0.075, 0, 1, 0.72);
      b.box(GD, 0.032, 0.026, 0.012, 0, 0.075, 0.098);
      b.box(BA, 0.06, 0.07, 0.012, 0.06, -0.02, -0.114, 0.12, 0, 0);
      b.box(BA, 0.06, 0.07, 0.012, -0.06, -0.02, -0.114, 0.12, 0, 0);
      b.box(BA, 0.006, 0.09, 0.01, 0, -0.05, 0.116);
    } else {
      b.lathe(BT, [[0.001, -0.14], [0.07, -0.142], [0.135, -0.1], [0.158, -0.03], [0.155, 0.05], [0.15, 0.11], [0.001, 0.115]], 0, 0, 0, 1.05, 0.66);
      b.ring(BL, 0.153, 0.02, 0, 0.085, 0, 1.05, 0.66);
      b.box(MT, 0.05, 0.036, 0.012, 0, 0.085, 0.106);
      b.box(BA, 0.075, 0.085, 0.012, 0.065, -0.02, -0.098, 0.1, 0, 0);
      b.box(BA, 0.075, 0.085, 0.012, -0.065, -0.02, -0.098, 0.1, 0, 0);
      b.box(BA, 0.006, 0.1, 0.01, 0, -0.05, 0.104);
    }
    return b;
  }
  function buildThigh(F, D, side) {
    var b = new Builder(), L = D.thigh;
    if (F) {
      var hem = -0.16;
      b.lathe(function (x, y) { return y > hem ? BT : LL; }, [[0.001, -0.44], [0.05, -0.435], [0.056, -0.38], [0.075, -0.24], [0.092, -0.08], [0.095, 0.02], [0.001, 0.06]]);
      b.ring(BT, 0.086, 0.011, 0, hem, 0);
      b.ring(BA, 0.091, 0.004, 0, hem + 0.04, 0);
      b.sph(LL, 0.05, 0, -L, 0.012);
    } else {
      b.lathe(BT, [[0.001, -0.46], [0.062, -0.455], [0.066, -0.4], [0.08, -0.25], [0.09, -0.08], [0.088, 0.03], [0.001, 0.06]]);
      b.box(BA, 0.034, 0.13, 0.11, side * 0.082, -0.22, 0);
      b.box(BA, 0.04, 0.022, 0.116, side * 0.086, -0.15, 0);
      b.ring(BA, 0.071, 0.006, 0, -0.36, 0);
      b.ring(BA, 0.068, 0.005, 0, -0.405, 0);
      b.sph(BT, 0.056, 0, -L, 0.01);
    }
    return b;
  }
  function buildShin(F, D) {
    var b = new Builder(), L = D.shin, sb = -(D.shin + D.foot);
    if (F) {
      b.lathe(LL, [[0.001, -L], [0.032, -L + 0.005], [0.036, -0.36], [0.05, -0.22], [0.058, -0.11], [0.05, 0.0], [0.001, 0.025]]);
      b.ring(LC, 0.036, 0.008, 0, -L + 0.025, 0);
      b.box(SH, 0.085, 0.06, 0.16, 0, sb + 0.045, 0.03);
      b.sph(SH, 0.045, 0, sb + 0.04, 0.105, 1, 0.75, 1.2);
      b.box(SH, 0.08, 0.075, 0.06, 0, sb + 0.06, -0.04);
      b.box(SO, 0.095, 0.022, 0.25, 0, sb + 0.011, 0.04);
      b.box(SO, 0.088, 0.012, 0.09, 0, sb + 0.05, 0.03);
      b.box(LC, 0.036, 0.008, 0.07, 0, sb + 0.078, 0.06, -0.3, 0, 0);
    } else {
      b.lathe(BT, [[0.001, -0.43], [0.06, -0.43], [0.063, -0.32], [0.068, -0.16], [0.066, -0.02], [0.062, 0.02], [0.001, 0.035]]);
      b.ring(BA, 0.064, 0.008, 0, -0.41, 0);
      b.ring(BA, 0.067, 0.007, 0, -0.37, 0);
      b.cyl(SH, 0.052, 0.058, 0.1, 0, -0.44, 0);
      b.box(SH, 0.1, 0.07, 0.17, 0, sb + 0.05, 0.035);
      b.sph(SH, 0.05, 0, sb + 0.045, 0.12, 1, 0.75, 1.15);
      b.box(SO, 0.112, 0.026, 0.28, 0, sb + 0.013, 0.045);
      b.box(LC, 0.03, 0.008, 0.09, 0, sb + 0.09, 0.07, -0.35, 0, 0);
    }
    return b;
  }
  function buildTorso(F, D) {
    var b = new Builder(), s;
    if (F) {
      var tank = function (x, y, z) {
        if (y < -0.005) return BT;
        if (y > 0.415) return SK;
        if (y > 0.345 && z > 0.02 && Math.abs(x) < 0.085) return SK;
        return TP;
      };
      b.lathe(tank, [[0.001, -0.03], [0.125, -0.03], [0.118, 0.05], [0.122, 0.13], [0.14, 0.22], [0.152, 0.3], [0.155, 0.36], [0.145, 0.41], [0.11, 0.455], [0.06, 0.47], [0.001, 0.475]], 0, 0, 0, 1, 0.66);
      for (s = -1; s <= 1; s += 2) {
        b.sph(TP, 0.062, s * 0.052, 0.29, 0.07, 1, 0.88, 0.85);
        b.box(TP, 0.026, 0.075, 0.2, s * 0.078, 0.44, 0);
        b.box(SK, 0.08, 0.01, 0.014, s * 0.05, 0.43, 0.078, 0, 0, -s * 0.12);
      }
      b.ring(TA, 0.122, 0.006, 0, 0.0, 0, 1, 0.66);
      b.ring(TA, 0.121, 0.004, 0, 0.09, 0, 1, 0.66);
      b.ring(TA, 0.132, 0.004, 0, 0.17, 0, 1, 0.66);
      b.cyl(SK, 0.04, 0.046, 0.13, 0, D.neckY - 0.035, 0.004);
      b.ring(GD, 0.05, 0.0025, 0, D.neckY - 0.06, 0.012, 1, 1, 0.35);
    } else {
      var shirt = function (x, y, z) { if (y > 0.5) return SK; return hash3(x, y, z) > 0.7 ? PT : TP; };
      b.lathe(shirt, [[0.001, -0.035], [0.152, -0.035], [0.15, 0.04], [0.155, 0.13], [0.172, 0.24], [0.19, 0.33], [0.195, 0.4], [0.185, 0.45], [0.14, 0.5], [0.07, 0.52], [0.001, 0.525]], 0, 0, 0, 1.08, 0.6);
      for (s = -1; s <= 1; s += 2) {
        b.sph(TP, 0.075, s * 0.075, 0.36, 0.06, 1.1, 0.75, 0.75);
        b.box(TA, 0.045, 0.01, 0.04, s * 0.03, 0.485, 0.085, 0.6, 0, s * 0.5);
      }
      b.ring(TA, 0.072, 0.016, 0, 0.5, 0.01, 1, 0.9);
      b.box(TA, 0.028, 0.44, 0.012, 0, 0.25, 0.106);
      for (var k = 0; k < 4; k++) b.sph(LC, 0.007, 0, 0.1 + k * 0.1, 0.113, 1, 1, 0.6, 0, 0, 0, 6, 4);
      b.box(TA, 0.075, 0.085, 0.012, 0.09, 0.35, 0.104);
      b.box(TA, 0.078, 0.018, 0.016, 0.09, 0.39, 0.106);
      b.ring(TA, 0.153, 0.011, 0, -0.025, 0, 1.08, 0.6);
      b.ring(TA, 0.153, 0.004, 0, 0.07, 0, 1.08, 0.6);
      b.ring(TA, 0.157, 0.004, 0, 0.15, 0, 1.08, 0.6);
      b.box(TA, 0.3, 0.008, 0.012, 0, 0.42, -0.105);
      b.cyl(SK, 0.05, 0.056, 0.13, 0, D.neckY - 0.035, 0.004);
      b.sph(SK, 0.012, 0, D.neckY - 0.05, 0.048);
    }
    return b;
  }
  function buildUpperArm(F, D) {
    var b = new Builder();
    if (F) {
      b.sph(SK, 0.05, 0, -0.01, 0, 1, 1.05, 1);
      b.lathe(SK, [[0.001, -0.27], [0.033, -0.265], [0.037, -0.22], [0.044, -0.12], [0.046, -0.04], [0.04, 0.02], [0.001, 0.03]]);
    } else {
      b.sph(TP, 0.066, 0, -0.01, 0, 1, 1.05, 1);
      b.lathe(function (x, y) { return y > -0.15 ? TP : SK; }, [[0.001, -0.29], [0.04, -0.285], [0.044, -0.24], [0.052, -0.12], [0.056, -0.04], [0.05, 0.02], [0.001, 0.03]]);
      b.cyl(TP, 0.066, 0.064, 0.15, 0, -0.08, 0, 0, 0, 0, 12, 1, true);
      b.ring(TA, 0.064, 0.008, 0, -0.155, 0);
      b.ring(TA, 0.067, 0.004, 0, -0.09, 0);
    }
    return b;
  }
  function buildForeArm(F, D, side) {
    var b = new Builder(), L = D.foreArm, inw = -side;
    if (F) {
      b.sph(SK, 0.034, 0, 0, 0);
      b.lathe(SK, [[0.001, -L], [0.025, -L + 0.007], [0.028, -L + 0.055], [0.037, -0.08], [0.036, -0.02], [0.001, 0.02]]);
      b.box(SK, 0.028, 0.078, 0.068, 0, -L - 0.042, 0.004);
      b.box(SK, 0.022, 0.07, 0.062, inw * 0.006, -L - 0.112, 0.006, 0, 0, inw * 0.28);
      b.box(SK, 0.02, 0.05, 0.02, inw * 0.01, -L - 0.05, 0.04, -0.45, 0, inw * 0.2);
      if (side < 0) b.ring(GD, 0.031, 0.004, 0, -L + 0.012, 0);
      else b.ring(BL, 0.03, 0.005, 0, -L + 0.015, 0);
    } else {
      b.sph(SK, 0.042, 0, 0, 0);
      b.lathe(SK, [[0.001, -L], [0.03, -L + 0.007], [0.034, -L + 0.06], [0.045, -0.08], [0.044, -0.02], [0.001, 0.02]]);
      b.box(SK, 0.033, 0.088, 0.078, 0, -L - 0.046, 0.004);
      b.box(SK, 0.027, 0.078, 0.072, inw * 0.007, -L - 0.12, 0.006, 0, 0, inw * 0.28);
      b.box(SK, 0.024, 0.056, 0.024, inw * 0.012, -L - 0.054, 0.046, -0.45, 0, inw * 0.2);
      if (side > 0) { b.ring(BL, 0.037, 0.008, 0, -L + 0.02, 0); b.box(MT, 0.01, 0.026, 0.024, side * 0.04, -L + 0.02, 0); }
    }
    return b;
  }
  function buildHead(F) {
    var b = new Builder(), s;
    if (!F) {
      b.sph(SK, 0.105, 0, 0.13, 0, 0.9, 1, 1, 0, 0, 0, 16, 12);
      b.sph(SK, 0.09, 0, 0.06, 0.018, 0.84, 0.62, 0.92, 0, 0, 0, 14, 10);
      b.sph(SK, 0.03, 0, 0.03, 0.07, 1.3, 0.9, 0.9);
      for (s = -1; s <= 1; s += 2) {
        b.sph(SK, 0.028, s * 0.048, 0.098, 0.07, 1, 0.8, 0.8);
        b.sph(EW, 0.016, s * 0.036, 0.13, 0.093, 1.15, 0.75, 0.6, 0, 0, 0, 10, 8);
        b.sph(IR, 0.0085, s * 0.036, 0.13, 0.1, 1, 1, 0.5, 0, 0, 0, 8, 6);
        b.box(SK, 0.036, 0.008, 0.012, s * 0.036, 0.143, 0.095);
        b.box(BR, 0.042, 0.011, 0.012, s * 0.037, 0.158, 0.096, 0, 0, -s * 0.1);
        b.sph(SK, 0.026, s * 0.094, 0.115, -0.005, 0.35, 0.75, 0.55);
        b.box(HR, 0.012, 0.045, 0.022, s * 0.092, 0.118, 0.03);
      }
      b.box(SK, 0.022, 0.052, 0.03, 0, 0.108, 0.098, -0.22, 0, 0);
      b.sph(SK, 0.015, 0, 0.086, 0.112, 1.15, 0.9, 1);
      b.sph(ST, 0.09, 0, 0.06, 0.018, 0.84 * 1.045, 0.62 * 1.045, 0.92 * 1.045, 0, 0, 0, 14, 10, PI * 0.42, PI * 0.58);
      b.box(ST, 0.042, 0.01, 0.01, 0, 0.079, 0.104);
      b.box(LP, 0.036, 0.009, 0.012, 0, 0.067, 0.104);
      b.sph(HR, 0.111, 0, 0.136, -0.006, 0.92, 1, 1.02, -0.28, 0, 0, 16, 8, 0, PI * 0.48);
    } else {
      b.sph(SK, 0.1, 0, 0.128, 0, 0.9, 1, 1, 0, 0, 0, 16, 12);
      b.sph(SK, 0.085, 0, 0.062, 0.016, 0.76, 0.6, 0.9, 0, 0, 0, 14, 10);
      b.sph(SK, 0.022, 0, 0.034, 0.064, 1.1, 0.9, 0.9);
      for (s = -1; s <= 1; s += 2) {
        b.sph(SK, 0.026, s * 0.045, 0.1, 0.066, 1, 0.8, 0.8);
        b.sph(EW, 0.0165, s * 0.034, 0.128, 0.088, 1.2, 0.8, 0.6, 0, 0, 0, 10, 8);
        b.sph(IR, 0.009, s * 0.034, 0.128, 0.095, 1, 1, 0.5, 0, 0, 0, 8, 6);
        b.box(BR, 0.036, 0.004, 0.008, s * 0.034, 0.139, 0.093, 0, 0, -s * 0.08);
        b.box(BR, 0.022, 0.006, 0.01, s * 0.026, 0.154, 0.092, 0, 0, s * 0.12);
        b.box(BR, 0.022, 0.005, 0.01, s * 0.046, 0.155, 0.086, 0, -s * 0.3, -s * 0.35);
        b.sph(SK, 0.024, s * 0.09, 0.115, -0.005, 0.35, 0.75, 0.55);
        b.torus(GD, 0.017, 0.0028, s * 0.094, 0.08, 0.0, 0, PI / 2, 0);
        b.box(HR, 0.014, 0.11, 0.03, s * 0.086, 0.1, 0.05, 0, 0, s * 0.05);
      }
      b.box(SK, 0.017, 0.045, 0.024, 0, 0.108, 0.093, -0.25, 0, 0);
      b.sph(SK, 0.012, 0, 0.088, 0.104, 1.15, 0.9, 1);
      b.box(LP, 0.034, 0.008, 0.012, 0, 0.073, 0.092);
      b.box(LP, 0.03, 0.01, 0.012, 0, 0.064, 0.091);
      b.sph(HR, 0.107, 0, 0.134, -0.006, 0.93, 1, 1.04, -0.32, 0, 0, 16, 8, 0, PI * 0.55);
      b.sph(HR, 0.097, 0, 0.118, -0.03, 0.95, 1.02, 0.85);
    }
    return b;
  }
  function buildPony() {
    var b = new Builder();
    b.ring(BL, 0.022, 0.008, 0, -0.012, 0);
    b.sph(HR, 0.03, 0, -0.03, 0, 1, 1.1, 0.9);
    b.lathe(HR, [[0.001, -0.36], [0.008, -0.34], [0.022, -0.27], [0.033, -0.16], [0.036, -0.07], [0.026, -0.01], [0.001, 0.01]], 0, 0, 0, 1, 0.8);
    return b;
  }

  // weapons & phone: shared geometries, static palettes
  var W_PAL = null, PH_PAL = null, WGEO = [], PHONE_GEO = null;
  function buildWeaponGeos() {
    W_PAL = palFromHex([0x1c1c1f, 0x3a2a20, 0x7a4b25, 0x4a4d52]);
    var M = 0, Gr = 1, Wd = 2, St = 3, b;
    WGEO[0] = null;
    b = new Builder();
    b.box(M, 0.045, 0.2, 0.05, 0, -0.1, 0.005); b.box(St, 0.02, 0.02, 0.02, 0, -0.205, 0.005);
    b.box(Gr, 0.04, 0.1, 0.05, 0, -0.03, -0.06, 0.25, 0, 0); b.box(M, 0.01, 0.04, 0.03, 0, -0.07, -0.035);
    b.box(M, 0.01, 0.015, 0.012, 0, -0.18, 0.035);
    WGEO[1] = b.build(); paint(WGEO[1], W_PAL);
    b = new Builder();
    b.box(M, 0.06, 0.34, 0.08, 0, -0.17, 0); b.box(M, 0.04, 0.14, 0.05, 0, -0.12, -0.1);
    b.box(St, 0.03, 0.12, 0.03, 0, -0.4, 0.01); b.box(Gr, 0.04, 0.1, 0.05, 0, -0.03, -0.06);
    b.box(M, 0.03, 0.16, 0.04, 0, 0.1, -0.01); b.box(St, 0.02, 0.2, 0.015, 0, -0.18, 0.045);
    WGEO[2] = b.build(); paint(WGEO[2], W_PAL);
    b = new Builder();
    b.cyl(M, 0.022, 0.022, 0.62, 0, -0.36, 0.01, 0, 0, 0, 8); b.cyl(St, 0.016, 0.016, 0.45, 0, -0.3, -0.03, 0, 0, 0, 8);
    b.box(Wd, 0.05, 0.16, 0.06, 0, -0.42, -0.025); b.box(Wd, 0.06, 0.24, 0.07, 0, 0.07, -0.01);
    b.box(Wd, 0.065, 0.05, 0.1, 0, 0.19, -0.03); b.box(Gr, 0.04, 0.08, 0.05, 0, -0.03, -0.05);
    b.box(M, 0.05, 0.14, 0.06, 0, -0.09, 0);
    WGEO[3] = b.build(); paint(WGEO[3], W_PAL);
    PH_PAL = palFromHex([0x15171c, 0x7cc4ff]);
    b = new Builder();
    b.box(0, 0.012, 0.11, 0.055, 0, -0.04, 0.02);
    b.box(1, 0.014, 0.095, 0.045, 0, -0.04, 0.02);
    PHONE_GEO = b.build(); paint(PHONE_GEO, PH_PAL);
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

  function buildCharacter(def) {
    var F = def.female, D = def.D;
    var ch = {
      id: def.id, name: def.name, female: F, D: D, base: def.base, outfits: def.outfits, outfit: 0, outfitSeed: 0,
      pos: new V3(), yaw: 0, camYaw: 0, wIndex: 1, C: newPose(), T: newPose(), meshes: [], geos: [], weapons: [], parts: {},
      phase: 0, lastStep: 0, idleKind: 0, idleT: 4 + Math.random() * 3, landT: 0, landDur: 0.25, prevYaw: 0, prevSpeed: 0,
      runAmt: 0, pony: { a: 0.3, v: 0, z: 0, vz: 0 }, turnPh: 0, rag: null, phoneKind: 0, phoneT: 3 + Math.random() * 4,
      seed: Math.random() * 10, grounded: true, moving: false, pal: []
    };
    for (var i = 0; i < NSLOT; i++) ch.pal.push(new THREE.Color());
    var root = new THREE.Group(); root.rotation.order = 'YXZ'; ch.root = root;
    function addMesh(parent, b) {
      var geo = b.build(), m = new THREE.Mesh(geo, CHAR_MAT);
      parent.add(m); ch.meshes.push(m); ch.geos.push(geo); return m;
    }
    var pr = ch.parts;
    pr.pelvis = pivot(root, 0, D.hipY, 0); addMesh(pr.pelvis, buildPelvis(F));
    pr.hipL = pivot(pr.pelvis, D.hipX, 0, 0); addMesh(pr.hipL, buildThigh(F, D, 1));
    pr.hipR = pivot(pr.pelvis, -D.hipX, 0, 0); addMesh(pr.hipR, buildThigh(F, D, -1));
    pr.kneeL = pivot(pr.hipL, 0, -D.thigh, 0); addMesh(pr.kneeL, buildShin(F, D));
    pr.kneeR = pivot(pr.hipR, 0, -D.thigh, 0); addMesh(pr.kneeR, buildShin(F, D));
    pr.spine = pivot(pr.pelvis, 0, D.spineY, 0); addMesh(pr.spine, buildTorso(F, D));
    pr.head = pivot(pr.spine, 0, D.neckY, 0); addMesh(pr.head, buildHead(F));
    if (F) { pr.pony = pivot(pr.head, 0, 0.19, -0.1); addMesh(pr.pony, buildPony()); }
    pr.shL = pivot(pr.spine, D.shX, D.shY, 0); addMesh(pr.shL, buildUpperArm(F, D));
    pr.shR = pivot(pr.spine, -D.shX, D.shY, 0); addMesh(pr.shR, buildUpperArm(F, D));
    pr.elL = pivot(pr.shL, 0, -D.upArm, 0); addMesh(pr.elL, buildForeArm(F, D, 1));
    pr.elR = pivot(pr.shR, 0, -D.upArm, 0); addMesh(pr.elR, buildForeArm(F, D, -1));
    pr.handL = pivot(pr.elL, 0, -D.foreArm - 0.06, 0.01);
    pr.handR = pivot(pr.elR, 0, -D.foreArm - 0.06, 0.01);
    for (i = 0; i < WDEFS.length; i++) {
      var wm = WGEO[i] ? new THREE.Mesh(WGEO[i], CHAR_MAT) : new THREE.Group();
      wm.visible = false; pr.handR.add(wm); ch.weapons.push(wm);
    }
    ch.phone = new THREE.Mesh(PHONE_GEO, CHAR_MAT); ch.phone.visible = false; pr.handR.add(ch.phone);
    ch.blob = new THREE.Mesh(new THREE.CircleGeometry(0.5, 14),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    ch.blob.rotation.x = -PI / 2; ch.blob.visible = false;
    paintCharacter(ch);
    return ch;
  }
  function paintCharacter(ch) {
    var o = ch.outfits[ch.outfit] || ch.outfits[0], b = ch.base, p = ch.pal;
    p[SK].setHex(b.skin); p[HR].setHex(b.hair); p[TP].setHex(o.top); p[BT].setHex(o.bottom);
    p[SH].setHex(o.shoe); p[SO].setHex(o.sole); p[EW].setHex(0xf1ede4); p[IR].setHex(b.iris); p[LP].setHex(b.lips);
    p[BR].setHex(b.hair).multiplyScalar(0.85); p[GD].setHex(0xd8b04a); p[BL].setHex(o.belt || 0x2a1d14);
    p[TA].setHex(o.top).multiplyScalar(0.72); p[BA].setHex(o.bottom).multiplyScalar(0.78);
    p[LL].setHex(o.legsCovered ? o.bottom : b.skin);
    p[ST].setHex(b.skin).lerp(new THREE.Color(b.hair), 0.42);
    p[LC].setHex(0xeeeeee); p[PT].setHex(o.pattern != null ? o.pattern : o.top); p[MT].setHex(0x9a9ca0);
    for (var i = 0; i < ch.geos.length; i++) paint(ch.geos[i], p);
  }

  function applyShadowSettings() {
    var on = shadowsOn();
    for (var c = 0; c < CHL.length; c++) {
      var ch = CHL[c], i;
      for (i = 0; i < ch.meshes.length; i++) { ch.meshes[i].castShadow = on; ch.meshes[i].receiveShadow = false; }
      for (i = 0; i < ch.weapons.length; i++) ch.weapons[i].castShadow = on;
      ch.phone.castShadow = on;
    }
  }

  // ---------- weapons ----------
  function syncWeapon() {
    var W = WDEFS[wIndex], w = P.weapon;
    w.id = W.id; w.name = W.name; w.clip = W.clip; w.max = W.max; w.auto = W.auto; w.melee = !!W.melee;
    P.ammo.clip = W.clip; P.ammo.max = W.max;
  }
  function setWeapon(i, silent) {
    if (typeof i === 'string') { for (var k = 0; k < WDEFS.length; k++) if (WDEFS[k].id === i) { i = k; break; } }
    if (typeof i !== 'number' || isNaN(i)) return;
    i = ((i % WDEFS.length) + WDEFS.length) % WDEFS.length;
    if (!unlocked[WDEFS[i].id]) return;
    if (i === wIndex && !silent) return;
    wIndex = i; if (act) act.wIndex = i;
    P.reloading = false; pumpT = 0;
    if (muzzle) muzzle.position.y = WDEFS[i].mz || -0.3;
    fireCd = Math.max(fireCd, 0.25);
    syncWeapon();
    if (!silent) emit('weaponChanged', { weapon: P.weapon });
  }
  P.selectWeapon = setWeapon;
  function startReload() {
    var W = WDEFS[wIndex];
    if (W.melee || P.reloading || W.clip >= W.max || P.dead) return;
    P.reloading = true; reloadT = W.reload;
  }
  P.reload = startReload;
  P.refillAmmo = function () {
    for (var i = 0; i < WDEFS.length; i++) WDEFS[i].clip = WDEFS[i].max;
    P.reloading = false; syncWeapon();
    emit('weaponChanged', { weapon: P.weapon });
  };
  P.unlockWeapon = function (id) { if (unlocked.hasOwnProperty(id)) unlocked[id] = true; };

  // ---------- fx ----------
  function addTracer(a, b, color) {
    var t = null;
    for (var i = 0; i < tracers.length; i++) if (tracers[i].life <= 0) { t = tracers[i]; break; }
    if (!t) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1), new THREE.MeshBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.9 }));
      m.frustumCulled = false; m.visible = false; G.scene.add(m);
      t = { mesh: m, life: 0 }; tracers.push(t);
    }
    var len = a.distanceTo(b);
    t.mesh.material.color.setHex(color || 0xffe080);
    t.mesh.position.copy(a).add(b).multiplyScalar(0.5);
    t.mesh.scale.set(1, 1, Math.max(0.01, len));
    t.mesh.lookAt(b);
    t.mesh.visible = true; t.life = 0.07;
  }
  function spawnSparks(p, n, color) {
    if (!sparkGeo) sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
    for (var i = 0; i < n; i++) {
      var s = null;
      for (var j = 0; j < sparks.length; j++) if (sparks[j].life <= 0) { s = sparks[j]; break; }
      if (!s) {
        if (sparks.length > 80) return;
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
    if (flashT > 0) { flashT -= dt; if (flashT <= 0) { flashGroup.visible = false; flashLight.intensity = 0; } }
  }

  // ---------- ray tests ----------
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
  var _t0 = 0, _t1 = 0;
  function slab(o, d, lo, hi) {
    if (d > -1e-9 && d < 1e-9) return o >= lo && o <= hi;
    var a = (lo - o) / d, b = (hi - o) / d;
    if (a > b) { var t = a; a = b; b = t; }
    if (a > _t0) _t0 = a;
    if (b < _t1) _t1 = b;
    return _t0 <= _t1;
  }
  function rayBox(o, d, c, maxT) {
    _t0 = 0; _t1 = maxT;
    if (!slab(o.x, d.x, c.minX, c.maxX)) return -1;
    if (!slab(o.y, d.y, 0, c.h || 20)) return -1;
    if (!slab(o.z, d.z, c.minZ, c.maxZ)) return -1;
    return _t0 > 0 ? _t0 : -1;
  }

  function killFeed(text) { emit('killFeed', { text: text }); }
  function targetName(kind) { return kind === 'cop' ? '警察' : '路人'; }
  var HIT_LISTS = ['peds', 'cops', 'vehicles'];
  var HIT_KINDS = ['ped', 'cop', 'veh'];

  function traceShot(W, dir) {
    var best = RANGE, hit = null, kind = null;
    for (var li = 0; li < 3; li++) {
      var arr = G.state[HIT_LISTS[li]]; if (!arr) continue;
      var isV = li === 2;
      for (var i = 0; i < arr.length; i++) {
        var o = arr[i];
        if (!o || !o.pos) continue;
        if (!isAlive(o)) continue;
        if (o.driver === 'player') continue;
        var r = isV ? (o.radius || 2) * 0.8 : Math.max(o.radius || 0.4, 0.4);
        var t = rayCyl(org, dir, o.pos.x, o.pos.z, r, o.pos.y, o.pos.y + (isV ? 2 : 1.9), best);
        if (t >= 0 && t < best) { best = t; hit = o; kind = HIT_KINDS[li]; }
      }
    }
    var w = G.world;
    if (w && w.colliders) {
      for (var k = 0; k < w.colliders.length; k++) {
        var tb = rayBox(org, dir, w.colliders[k], best);
        if (tb >= 0 && tb < best) { best = tb; hit = null; kind = 'wall'; }
      }
    }
    if (dir.y < -1e-4) {
      var tg = -org.y / dir.y;
      if (tg > 0 && tg < best) { best = tg; hit = null; kind = 'ground'; }
    }
    endP.copy(org).addScaledVector(dir, best);
    addTracer(mp, endP, W.tracer);
    if (kind === 'ped' || kind === 'cop') {
      var head = (endP.y - hit.pos.y) > 1.6;
      var dmg = W.dmg * (head ? 2 : 1);
      if (typeof hit.takeHit === 'function') hit.takeHit(dmg, 'player');
      spawnSparks(endP, 6, 0xaa1111);
      emit('hit', { pos: endP.clone(), target: hit });
      if (!isAlive(hit)) killFeed((head ? '爆頭！' : '') + '擊倒' + targetName(kind));
    } else if (kind === 'veh') {
      if (G.vehicle && G.vehicle.damage) G.vehicle.damage(hit, W.vdmg);
      spawnSparks(endP, 8, 0xffcc44);
      emit('hit', { pos: endP.clone(), target: hit });
      if (hit.dead) killFeed('載具被摧毀');
    } else if (kind) {
      spawnSparks(endP, 7, kind === 'ground' ? 0xb09060 : 0xffdd88);
      emit('hit', { pos: endP.clone(), target: null });
    }
  }

  function fireGun(W) {
    var st = S(), cam = G.camera;
    cam.updateMatrixWorld();
    cam.getWorldDirection(aimDir);
    var e = cam.matrixWorld.elements;
    camR.set(e[0], e[1], e[2]); camU.set(e[4], e[5], e[6]);
    v1.set(st.pos.x, st.pos.y + 1.5, st.pos.z);
    var t0 = clamp(v1.sub(cam.position).dot(aimDir), 0, 30);
    org.copy(cam.position).addScaledVector(aimDir, t0);
    P.mesh.updateMatrixWorld(true);
    muzzle.getWorldPosition(mp);
    for (var i = 0; i < W.pellets; i++) {
      pdir.copy(aimDir);
      if (W.spread > 0) {
        pdir.addScaledVector(camR, (Math.random() - 0.5) * 2 * W.spread)
          .addScaledVector(camU, (Math.random() - 0.5) * 2 * W.spread).normalize();
      }
      traceShot(W, pdir);
    }
    flashGroup.visible = true; flashGroup.scale.setScalar(W.flash || 1);
    flashGroup.rotation.y = Math.random() * 6.28;
    flashLight.intensity = 2.5; flashT = 0.05; flashLight.position.copy(mp);
    emit('shoot', { pos: mp.clone(), dir: aimDir.clone(), weapon: W.id });
    P.pitch = clamp(P.pitch + W.recoil, -1.2, 1.0);
    kick = 1; shotRecent = 1.5; lastCombat = G.state.time || 0;
    shake = Math.max(shake, W.shake);
  }

  function startPunch(now) {
    if (now - punchLast < 0.8) punchCombo = (punchCombo + 1) % 3; else punchCombo = 0;
    punchLast = now;
    punchArm = punchCombo === 1 ? 0 : 1; if (punchCombo === 2) punchArm = 0;
    punchT = PUNCH_T; punchHitT = 0.1; punchRecent = 2.5;
    punchDmg = WDEFS[0].dmg * (punchCombo === 2 ? 1.7 : 1);
    shotRecent = 0.8; lastCombat = now;
  }
  function meleeHit() {
    var st = S();
    var fx = Math.sin(st.yaw), fz = Math.cos(st.yaw);
    var best = 2.0, hit = null, kind = null;
    for (var li = 0; li < 2; li++) {
      var arr = G.state[HIT_LISTS[li]]; if (!arr) continue;
      for (var i = 0; i < arr.length; i++) {
        var o = arr[i];
        if (!o || !o.pos || !isAlive(o)) continue;
        var dx = o.pos.x - st.pos.x, dz = o.pos.z - st.pos.z;
        var d = Math.sqrt(dx * dx + dz * dz) - (o.radius || 0.4);
        if (d > best || d < -1) continue;
        var dd = Math.sqrt(dx * dx + dz * dz) || 1;
        if ((dx * fx + dz * fz) / dd < 0.35) continue;
        best = d; hit = o; kind = HIT_KINDS[li];
      }
    }
    if (!hit) return;
    if (typeof hit.takeHit === 'function') hit.takeHit(punchDmg, 'player');
    v1.set(hit.pos.x, st.pos.y + 1.3, hit.pos.z);
    spawnSparks(v1, 4, 0xaa1111);
    emit('hit', { pos: v1.clone(), target: hit, weapon: 'fists' });
    shake = Math.max(shake, 0.08);
    if (!isAlive(hit)) killFeed('打昏' + targetName(kind));
  }

  // ---------- weapon wheel ----------
  function refreshWheelSlots() {
    for (var i = 0; i < WDEFS.length; i++) {
      var W = WDEFS[i], s = WW.slots[i] || (WW.slots[i] = {});
      s.id = W.id; s.name = W.name; s.clip = W.clip; s.max = W.max; s.locked = !unlocked[W.id]; s.current = (i === wIndex);
    }
  }
  function openWheel() {
    wheel.open = true; wheel.x = 0; wheel.y = 0;
    WW.open = true; WW.hover = wIndex; refreshWheelSlots();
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
      var a = Math.atan2(wheel.x, -wheel.y); // 0 = up, clockwise positive
      var n = WDEFS.length, idx = ((Math.round(a / (TAU / n)) % n) + n) % n; // UI: slot i centred at -90deg + i*360/n
      if (unlocked[WDEFS[idx].id]) WW.hover = idx;
    }
    refreshWheelSlots();
  }

  // ---------- death / respawn ----------
  function die() {
    var st = S();
    P.dead = true; deadT = 3; st.alive = false; st.hp = 0; st.armor = 0; st.regen = false;
    deathPos = { x: st.pos.x, z: st.pos.z };
    P.reloading = false; punchT = 0; closeWheel(false);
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
    // v7: wake up at the nearest hospital / safehouse (offline, not after being busted)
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
    for (var i = 0; i < WDEFS.length; i++) WDEFS[i].clip = WDEFS[i].max;
    syncWeapon();
    P.reloading = false; lastHp = st.hp; regenAcc = 0;
    act.rag = null; zeroPose(act.C); zeroPose(act.T);
    act.pos.copy(st.pos); act.yaw = st.yaw;
    act.root.rotation.set(0, st.yaw, 0); act.root.scale.setScalar(1); act.root.visible = true; camInit = false;
    emit('playerRespawn', {});
  }
  P.respawn = respawn;

  // ---------- characters: placement, switching, outfits ----------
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
    return !P.dead && !st.vehicle && ((st.wanted | 0) === 0) && !lockedByStory() && !swimming && !trav && onGround && !sw.active && !wheel.open && st.alive !== false;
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
    if (G.camera) { sw.from.copy(G.camera.position); sw.fromLook.copy(camLook); }
    var dx = to.pos.x - from.pos.x, dz = to.pos.z - from.pos.z;
    sw.H = clamp(25 + Math.sqrt(dx * dx + dz * dz) * 0.6, 25, 160);
    act = to; P.current = id; P.mesh = to.root;
    swimming = false; P.swimming = false; trav = null;
    st.pos.copy(to.pos); st.yaw = to.yaw; P.camYaw = to.camYaw; P.pitch = -0.15;
    vy = 0; onGround = true; wasAir = false; P.aiming = false; P.reloading = false; punchT = 0; shotRecent = 0; punchRecent = 0;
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

  function setOutfit(seed, id) {
    var ch = CH[id || P.current] || act; if (!ch) return false;
    var n = ch.outfits.length, idx;
    if (typeof seed === 'string') { for (var i = 0; i < n; i++) if (ch.outfits[i].name === seed || ch.outfits[i].en === seed) idx = i; }
    if (idx == null) {
      seed = Math.abs(Math.floor(+seed || 0));
      idx = seed % n;
      if (idx === ch.outfit && seed !== ch.outfitSeed) idx = (idx + 1) % n; // a purchase always changes the look
    }
    ch.outfit = idx; ch.outfitSeed = typeof seed === 'number' ? seed : idx;
    paintCharacter(ch);
    emit('playerOutfit', { id: ch.id, outfit: idx, name: ch.outfits[idx].name });
    return true;
  }
  P.setOutfit = setOutfit;
  P.getOutfits = function () { var o = {}; for (var i = 0; i < CHL.length; i++) o[CHL[i].id] = CHL[i].outfitSeed; return o; };
  P.outfitNames = function (id) { var ch = CH[id || P.current]; return ch ? ch.outfits.map(function (o) { return o.name; }) : []; };
  P.getCharacter = function (id) {
    var ch = CH[id || P.current]; if (!ch) return null;
    var st = S(), isAct = ch === act;
    return { id: ch.id, name: ch.name, active: isAct, pos: (isAct && st) ? st.pos.clone() : ch.pos.clone(), yaw: isAct && st ? st.yaw : ch.yaw,
      weapon: WDEFS[isAct ? wIndex : ch.wIndex].id, outfit: ch.outfit, outfitName: ch.outfits[ch.outfit].name };
  };
  P.setCharacterPos = function (id, x, z, yaw) {
    var ch = CH[id]; if (!ch) return false;
    var st = S();
    ch.pos.set(x, groundAt(x, z), z); if (typeof yaw === 'number') { ch.yaw = yaw; ch.camYaw = yaw; }
    if (ch === act && st && !st.vehicle) { st.pos.copy(ch.pos); if (typeof yaw === 'number') { st.yaw = yaw; P.camYaw = yaw; } camInit = false; }
    return true;
  };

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

  function updateCamera(dt) {
    var st = S(), cam = G.camera; if (!cam) return;
    var veh = st.vehicle, now = G.state.time || 0;
    var tdist, tfov, tsh = 0, tlook = 0;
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
      camBase.set(st.pos.x, by, st.pos.z);
      tdist = P.aiming ? 2.2 : (swimming ? 4.2 : 4.6 + sprintAmt * 0.5);
      tfov = (P.aiming ? 50 : 70) + sprintAmt * 9;
      tsh = P.aiming ? 0.7 : 0.25;
      if (P.dead) tdist = 5 + (3 - Math.max(0, deadT)) * 0.8;
    }
    var ks = Math.min(1, dt * 8);
    camDist += (tdist - camDist) * ks;
    camShoulder += (tsh - camShoulder) * ks;
    lookAheadSm += (tlook - lookAheadSm) * Math.min(1, dt * 3);
    camFov += (tfov - camFov) * Math.min(1, dt * 5);

    var cp = Math.cos(P.pitch);
    camDir.set(Math.sin(P.camYaw) * cp, Math.sin(P.pitch), Math.cos(P.camYaw) * cp);
    var rx = -Math.cos(P.camYaw), rz = Math.sin(P.camYaw);
    camBase.x += rx * camShoulder; camBase.z += rz * camShoulder;
    camWant.copy(camBase).addScaledVector(camDir, -camDist);
    if (camWant.y < 0.4) camWant.y = 0.4;
    if (!camInit) { camPos.copy(camWant); camInit = true; camFov = tfov; camDist = tdist; }
    camPos.lerp(camWant, 1 - Math.exp(-dt * (veh ? 8 : (sw.active ? 30 : 16))));
    clipCam(camBase, camPos, veh ? 1.5 : 0.8);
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
      // GTA-V-style sky swoop: rise, travel, descend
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

  function poseActive(ch, dt, speed, airborne, st, now) {
    var T = ch.T, W = WDEFS[wIndex], gun = !W.melee;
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
    var aimed = (P.aiming || shotRecent > 0) && gun;
    var phone = !!G.state.phoneOpen && !aimed;
    ch.grounded = !airborne; ch.moving = moving;
    if (moving) walkCycle(ch, T, dt, speed, run, st);
    else if (!airborne) idlePose(ch, T, dt, now, yawRate, aimed || P.reloading || punchRecent > 0 || phone, gun);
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
    // head looks toward camera direction
    var look = angDiff(P.camYaw, st.yaw);
    if (!aimed && Math.abs(look) < 2.0 && ch.idleKind !== 1) T.headY = clamp(look, -1.1, 1.1) * 0.7 - T.twist;
    T.headX += -P.pitch * (aimed ? 0.5 : 0.3);

    if (phone) phonePose(T, false);
    else if (gun) {
      if (P.reloading) {
        T.armRx = -1.0; T.elbowR = -1.3; T.armRz = 0.15;
        T.armLx = -1.1 + Math.sin(reloadT * 10) * 0.2; T.elbowL = -1.4; T.armLz = -0.35;
        T.headX = 0.2; T.lean = Math.max(T.lean, 0.1);
      } else if (aimed) {
        var ap = -PI / 2 - P.pitch;
        T.armRx = ap + kick * 0.12; T.elbowR = -0.05; T.armRz = 0.1;
        T.armLx = ap + 0.1 + (pumpT > 0 ? Math.sin(pumpT * 14) * 0.25 : 0); T.elbowL = -0.3; T.armLz = -0.42;
        T.lean = 0.03; T.twist = 0.12; T.headX = -P.pitch * 0.5; T.headY = -0.1; T.bodyRz = 0;
        if (!moving) { T.legLx = -0.12; T.legRx = 0.1; T.hipYaw = 0.1; }
      } else if (!airborne) {
        T.armRx = moving ? T.armRx * 0.4 - 0.45 : -0.55; T.elbowR = -0.6; T.armRz = -0.12;
      }
    } else if (punchRecent > 0 || punchT > 0) {
      T.armLx = -0.9; T.elbowL = -1.5; T.armLz = -0.2; T.armRx = -0.9; T.elbowR = -1.5; T.armRz = 0.2;
      if (!moving) T.lean = 0.08;
      if (punchT > 0) {
        var a = Math.sin(PI * (1 - punchT / PUNCH_T));
        if (punchArm) { T.armRx = -0.9 - 0.65 * a; T.elbowR = -1.5 * (1 - a); T.armRz = 0.2 - 0.2 * a; T.twist = 0.5 * a; }
        else { T.armLx = -0.9 - 0.65 * a; T.elbowL = -1.5 * (1 - a); T.armLz = -0.2 + 0.2 * a; T.twist = -0.5 * a; }
        T.lean = 0.2 * a; T.headX = 0;
      }
    }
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
  //  MAIN UPDATE
  // =====================================================================
  function update(dt, game) {
    var st = S();
    if (!st || !G.state.running || !G.camera || !act) return;
    var inp = G.input || { keys: {}, mouseDX: 0, mouseDY: 0 };
    var keys = inp.keys || {};
    var now = G.state.time || 0;
    var rdt = (G.state.rawDt > 0) ? Math.min(G.state.rawDt, 0.05) : dt;
    var phoneOpen = !!G.state.phoneOpen;
    var i;

    // weapon wheel (hold Q on foot)
    var qWant = !!keys.KeyQ && !st.vehicle && !P.dead && !sw.active && !phoneOpen;
    if (qWant && !wheel.open) openWheel();
    else if (!qWant && wheel.open) closeWheel(!st.vehicle && !P.dead);

    // mouse look
    var dx = inp.mouseDX || 0, dy = inp.mouseDY || 0;
    if (!inp.locked && !inp.mouseDown) { dx = 0; dy = 0; }
    if (wheel.open) { wheelInput(dx, dy); dx = 0; dy = 0; }
    if (phoneOpen || sw.active) { dx = 0; dy = 0; }
    if (dx || dy) {
      var s = SENS * (P.aiming ? 0.6 : 1);
      P.camYaw -= dx * s;
      P.pitch = clamp(P.pitch - dy * s, -1.2, 1.0);
      lastMouseMove = now;
    }

    // damage tracking / regen
    if (st.hp < lastHp) lastCombat = now;
    if (st.armor != null) { if (st.armor < lastArmor - 0.01) lastCombat = now; lastArmor = st.armor; }
    // v7: slow regen, 3 hp/s after 6 s calm (shown as a 回復中 hint by the UI via state.player.regen)
    var calm = !P.dead && st.hp > 0 && st.hp < st.maxHp && now - lastCombat > 6;
    st.regen = calm;
    if (calm) {
      regenAcc += dt * 3.0;
      if (regenAcc >= 1) { var add = Math.floor(regenAcc); regenAcc -= add; st.hp = Math.min(st.maxHp, st.hp + add); }
    }
    lastHp = st.hp;

    // inactive protagonists idle where they were left
    for (i = 0; i < CHL.length; i++) if (CHL[i] !== act) updateInactive(CHL[i], dt, now, st);

    // character switch swoop timer (real time, unaffected by slow-mo)
    if (sw.active) {
      sw.t += rdt;
      if (G.state.charSwitch) G.state.charSwitch.t = clamp(sw.t / sw.dur, 0, 1);
      if (sw.t >= sw.dur) endSwitch();
    }

    if (!P.dead && st.hp <= 0) die();
    if (P.dead) {
      deadT -= dt;
      shotRecent = 0; P.aiming = false;
      updateRagdoll(act, dt);
      poseActive(act, dt, 0, false, st, now);
      applyPose(act, dt);
      placeRoot(act, st.pos.x, st.pos.y, st.pos.z, st.yaw);
      act.phone.visible = false;
      updateBlob(act, st.pos.x, st.pos.z, st.pos.y, true);
      updateCamera(dt); updateFx(dt);
      if (deadT <= 0) respawn();
      return;
    }

    // weapon select
    for (i = 0; i < 4; i++) {
      var dn = !!keys['Digit' + (i + 1)];
      if (dn && !prevDigit[i] && !sw.active) setWeapon(i);
      prevDigit[i] = dn;
    }
    if (wheelPending !== 0) {
      var ni = wIndex;
      for (var tries = 0; tries < 4; tries++) { ni = (ni + (wheelPending > 0 ? 1 : -1) + 4) % 4; if (unlocked[WDEFS[ni].id]) break; }
      setWeapon(ni); wheelPending = 0;
    }

    // switch character (C)
    var cDown = !!keys.KeyC;
    if (cDown && !prevKeyC) {
      if (!switchCharacter(null)) {
        if ((st.wanted | 0) > 0) killFeed('通緝中無法切換角色');
        else if (lockedByStory()) killFeed('現在無法切換角色');
      }
    }
    prevKeyC = cDown;

    // enter / exit
    var fDown = !!keys.KeyF;
    if (fDown && !prevKeyF && G.vehicle && !sw.active && !trav) {
      if (st.vehicle) { if (G.vehicle.exit) G.vehicle.exit(); }
      else if (G.vehicle.tryEnter) G.vehicle.tryEnter();
      if (!st.vehicle) { vy = 0; var g0 = groundUnder(st.pos.x, st.pos.z); if (st.pos.y < g0) st.pos.y = g0; }
      else { swimming = false; P.swimming = false; closeWheel(false); }
    }
    prevKeyF = fDown;

    P.aiming = !!(P.rmb || inp.rightDown) && !st.vehicle && !swimming && !trav && !sw.active && !phoneOpen && !wheel.open;
    shotRecent = Math.max(0, shotRecent - dt);
    punchRecent = Math.max(0, punchRecent - dt);
    pumpT = Math.max(0, pumpT - dt);
    kick = Math.max(0, kick - dt * 8);
    var airborne = false, speed = 0, sprinting = false;

    // vehicle transitions
    if (st.vehicle && !prevVeh) { enterT = 0.28; enterFrom.copy(act.root.position); }
    else if (!st.vehicle && prevVeh) { act.root.scale.setScalar(1); enterT = 0; }
    prevVeh = st.vehicle;

    if (st.vehicle && st.vehicle.pos) {
      var v = st.vehicle;
      st.pos.copy(v.pos); st.pos.y = Math.max(waterLevel() - 1, v.pos.y || 0);
      st.yaw = v.yaw || 0;
      P.reloading = false; P.aiming = false; punchT = 0;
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
      act.blob.visible = false; act.phone.visible = false;
    } else {
      act.root.visible = true;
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
        // ---- swimming ----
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
        // ---- on foot ----
        var sprint = shift && !P.aiming;
        var spd = (sprint ? SPRINT : WALK) * (P.aiming ? 0.6 : 1);
        if (ml > 0.01) {
          st.pos.x += mx * spd * dt; st.pos.z += mz * spd * dt;
          speed = spd; sprinting = sprint && onGround;
          if (!(P.aiming || shotRecent > 0)) st.yaw += angDiff(Math.atan2(mx, mz), st.yaw) * Math.min(1, dt * 12);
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
        // enter water
        if (!trav && waterAt(st.pos.x, st.pos.z) && st.pos.y <= wl + 0.4) {
          swimming = true; P.swimming = true; onGround = false; wasAir = false; airborne = false;
          if (vy > 0) vy = 0;
          P.reloading = false; closeWheel(false);
          for (i = 0; i < 3; i++) spawnPuff(st.pos.x, wl, st.pos.z, 0.45, 0xe8f4ff);
          emit('splash', { pos: st.pos.clone(), speed: Math.abs(vy) });
        }
      }

      // collisions (skipped mid-vault)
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
      // bump into the idle protagonist
      for (i = 0; i < CHL.length; i++) {
        var o = CHL[i]; if (o === act) continue;
        var ox = st.pos.x - o.pos.x, oz = st.pos.z - o.pos.z, od = Math.sqrt(ox * ox + oz * oz);
        if (od < 0.7 && od > 1e-4 && Math.abs(st.pos.y - o.pos.y) < 1.5) { st.pos.x = o.pos.x + ox / od * 0.7; st.pos.z = o.pos.z + oz / od * 0.7; }
      }
      sprintAmt += ((sprinting ? 1 : 0) - sprintAmt) * Math.min(1, dt * 5);

      // reload
      var W = WDEFS[wIndex];
      var rDown = !!keys.KeyR;
      if (rDown && !prevKeyR && !swimming) startReload();
      prevKeyR = rDown;
      if (P.reloading) {
        reloadT -= dt;
        if (reloadT <= 0) { P.reloading = false; W.clip = W.max; syncWeapon(); }
      }

      // firing (LMB when locked or hovering the canvas, or E); not while swimming / vaulting / wheel / switching / phone
      fireCd -= dt;
      var canFire = !swimming && !trav && !wheel.open && !sw.active && !phoneOpen;
      var fireHeld = ((inp.mouseDown && (inp.locked || overCanvas)) || !!keys.KeyE) && canFire;
      var press = fireHeld && !prevFire;
      prevFire = fireHeld;
      if (fireCd <= 0 && !P.reloading && (W.auto ? fireHeld : press)) {
        if (W.melee) { startPunch(now); fireCd = W.delay; }
        else if (W.clip <= 0) { startReload(); fireCd = 0.25; }
        else {
          W.clip--; fireCd = W.delay; fireGun(W);
          if (W.id === 'shotgun') pumpT = 0.6;
          syncWeapon();
          if (W.clip <= 0 && W.auto) startReload();
        }
      }
      if (punchT > 0) {
        punchT -= dt;
        if (punchHitT > 0) { punchHitT -= dt; if (punchHitT <= 0) meleeHit(); }
      }

      // animate
      poseActive(act, dt, speed, airborne, st, now);
      applyPose(act, dt);
      if (swimming && !trav) {
        var hzn = clamp(act.C.bodyRx / 1.3, 0, 1);
        var tgt = wl - 1.42 + 1.12 * hzn + Math.sin(now * 2.2) * 0.04 + (keys.Space ? 0.1 : 0);
        if (vy < 0 && st.pos.y > tgt) { vy -= GRAV * dt; st.pos.y = Math.max(tgt, st.pos.y + vy * dt); if (st.pos.y <= tgt) vy = 0; }
        else { vy = 0; st.pos.y += (tgt - st.pos.y) * Math.min(1, dt * 3); }
      }
      placeRoot(act, st.pos.x, st.pos.y, st.pos.z, st.yaw);
      var showGun = !swimming && !trav && !(phoneOpen && !P.aiming);
      for (i = 0; i < act.weapons.length; i++) act.weapons[i].visible = showGun && i === wIndex;
      act.phone.visible = phoneOpen && !swimming && !trav && !P.aiming;
      updateBlob(act, st.pos.x, st.pos.z, swimming ? wl : groundAt(st.pos.x, st.pos.z), !swimming);
      if (act.blob.visible) { var bs = 1 / (1 + Math.max(0, st.pos.y - groundAt(st.pos.x, st.pos.z)) * 0.4); act.blob.scale.set(bs, bs, bs); act.blob.material.opacity = 0.35 * bs; }
    }
    act.pos.copy(st.pos); act.yaw = st.yaw;
    if (wheel.open) refreshWheelSlots();

    updateCamera(dt);
    updateFx(dt);
  }

  function init(game) {
    if (initialized) return; initialized = true;
    var st = S();
    LOWQ = !!(G.settings && G.settings.quality === 'low');
    CHAR_MAT = new THREE.MeshLambertMaterial({ vertexColors: true });
    buildWeaponGeos();
    CH.lucia = buildCharacter(CDEF.lucia); CH.jason = buildCharacter(CDEF.jason);
    CHL = [CH.lucia, CH.jason];
    for (var i = 0; i < CHL.length; i++) { G.scene.add(CHL[i].root); G.scene.add(CHL[i].blob); }
    act = CH.lucia; P.mesh = act.root; P.current = 'lucia';
    muzzle = new THREE.Object3D(); muzzle.position.set(0, -0.3, 0); act.parts.handR.add(muzzle);
    flashGroup = new THREE.Group(); flashGroup.visible = false; muzzle.add(flashGroup);
    var fm = new THREE.MeshBasicMaterial({ color: 0xffd060, transparent: true, opacity: 0.95, depthWrite: false });
    flashGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), fm));
    var f2 = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.3, 0.02), fm); f2.position.y = -0.12; flashGroup.add(f2);
    flashGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.02), fm));
    flashGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.2), fm));
    flashLight = new THREE.PointLight(0xffaa44, 0, 10);
    G.scene.add(flashLight);
    CH.jason.wIndex = 1;
    setWeapon(1, true);
    applyShadowSettings();
    refreshWheelSlots();
    G.state.weaponWheel = WW;
    G.state.charSwitch = { active: false, from: null, to: 'lucia', t: 1 };
    placeCharacters();
    if (st) { st.character = 'lucia'; lastHp = st.hp; }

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
      // Vehicle may eject the player itself (bike crash, sinking car, boat exit): hand over to foot / swim mode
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
        // AI already deducts the fine before emitting 'busted'; do not charge twice
        respawn('busted');
      });
    }
  }

  G.player = P;
  G.modules = G.modules || {};
  G.modules.player = { init: init, update: update };
})();
