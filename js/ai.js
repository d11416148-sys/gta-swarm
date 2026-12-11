/* ai.js v4 "Solara" - skinned 1-draw-call pedestrians with zone outfits & faces, life behaviours
   (joggers, bench sitters, chat groups, couples, vendors, phone filmers + Swarmgram posts, fist fights,
   gangs), wildlife (alligators, flamingos, seagulls), traffic (motorbikes/convertibles, AI boats),
   police with GTA-style search area, helis, roadblocks, busted, cash pickups. */
(function () {
  'use strict';
  var Game = window.Game = window.Game || { modules: {}, state: {} };
  Game.modules = Game.modules || {};
  Game.state = Game.state || {};
  var S = Game.state;
  S.peds = S.peds || [];
  S.cops = S.cops || [];
  S.vehicles = S.vehicles || [];
  S.helis = S.helis || [];
  if (S.search === undefined) S.search = null;

  // ---------- tunables ----------
  var PED_SPAWN_MIN = 20, PED_SPAWN_MAX = 72, PED_DESPAWN = 108;
  var TRAFFIC_SPAWN_MIN = 38, TRAFFIC_SPAWN_MAX = 125, TRAFFIC_DESPAWN = 160;
  var HEAT_LEVELS = [1, 4, 8, 14, 22];
  var FOOT_COPS = [0, 2, 3, 4, 5, 6];
  var COP_CARS = [0, 1, 2, 3, 4, 5];            // v7 police tuning: cars per star level (hard cap COP_CAR_MAX total)
  var COP_CAR_MAX = 6, COP_SPAWN_GAP = 12, COP_SPEED_FRAC = 0.85;
  function lowQ() { return !!(Game.settings && Game.settings.quality === 'low'); }
  function shadowsOn() { return !!(Game.settings && Game.settings.shadows !== false && !lowQ()); }
  function pedTarget() { return lowQ() ? 18 : 44; }
  function trafficTarget() { return lowQ() ? 8 : 16; }
  function boatTarget() { return lowQ() ? 1 : 3; }
  function gatorTarget() { return lowQ() ? 1 : 3; }

  // ---------- helpers ----------
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function wrap(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
  function dist2(ax, az, bx, bz) { var dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }
  function wpick(list) { // [[val,weight],...]
    var t = 0, i; for (i = 0; i < list.length; i++) t += list[i][1];
    var r = Math.random() * t; for (i = 0; i < list.length; i++) { r -= list[i][1]; if (r <= 0) return list[i][0]; }
    return list[0][0];
  }
  var DUMMY_P = { pos: new THREE.Vector3(), alive: true, wanted: 0 };
  function plr() { return S.player || DUMMY_P; }
  function ppos() { return plr().pos || DUMMY_P.pos; }
  function worldOK() { return !!(Game.world); }
  function vehOK() { return !!(Game.vehicle && Game.vehicle.spawn); }
  function addToScene(o) { if (Game.scene && o) Game.scene.add(o); }
  function rmFromScene(o) { if (o && o.parent) o.parent.remove(o); else if (Game.scene && o) Game.scene.remove(o); }
  function emit(n, d) { if (Game.emit) Game.emit(n, d); }
  function feed(text) { emit('killFeed', { text: text }); }
  function hasType(t) { var ts = Game.vehicle && Game.vehicle.types; return !!(ts && ts.indexOf && ts.indexOf(t) >= 0); }
  function isBoatType(t) {
    var V = Game.vehicle;
    if (V && typeof V.isBoat === 'function') { try { return !!V.isBoat(t); } catch (e) {} }
    return t === 'boat';
  }
  function isBoatVeh(v) { return !!(v && (v.isBoat || isBoatType(v.type))); }
  var clock = 0;

  // ---------- world queries (all guarded) ----------
  function worldHalf() { var w = Game.world; return ((w && w.size) || 600) / 2; }
  function isWater(x, z) {
    var w = Game.world;
    if (!w || typeof w.isWater !== 'function') return false;
    try { return !!w.isWater(x, z); } catch (e) { return false; }
  }
  function waterY() { var w = Game.world; return (w && typeof w.waterLevel === 'number') ? w.waterLevel : -0.3; }
  function groundY(x, z) {
    var w = Game.world;
    if (w && w.groundHeight) { try { var h = w.groundHeight(x, z); return typeof h === 'number' && h === h ? h : 0; } catch (e) {} }
    return 0;
  }
  function zoneAt(x, z) {
    var w = Game.world;
    if (w && typeof w.zoneAt === 'function') { try { return w.zoneAt(x, z) || null; } catch (e) {} }
    return null;
  }
  function zoneType(x, z) {
    var zn = zoneAt(x, z);
    if (zn && zn.type) return zn.type;
    var w = Game.world, bx = (w && typeof w.beachX === 'number') ? w.beachX : worldHalf() * 0.87;
    if (!zn && x > bx) return 'beach';
    return 'city';
  }
  var ZONE_DEFAULT_NAME = { beach: '霓虹灣海灘', swamp: '鋸草濕地', marina: '霓虹灣遊艇碼頭', industrial: '哈爾登港', suburb: '棕櫚林住宅區', highway: '索拉拉堤道', city: '霓虹灣市中心' };
  function zoneName(x, z) {
    var zn = zoneAt(x, z);
    if (zn && (zn.nameZh || zn.name)) return zn.nameZh || zn.name;
    return ZONE_DEFAULT_NAME[zoneType(x, z)] || '霓虹灣';
  }
  function blocked(x, z, r) {
    var w = Game.world;
    if (!w || !w.collide) return false;
    try { return !!w.collide(x, z, r); } catch (e) { return false; }
  }
  function inWorld(x, z) { var h = worldHalf() - 6; return x > -h && x < h && z > -h && z < h; }
  function collide(pos, r) {
    var w = Game.world;
    if (!w || !w.collide) return false;
    var c = w.collide(pos.x, pos.z, r);
    if (c && typeof c.pen === 'number' && typeof c.nx === 'number') {
      pos.x += c.nx * c.pen; pos.z += c.nz * c.pen;
      return true;
    }
    return false;
  }
  function sidewalkPoint() {
    var w = Game.world;
    if (w && w.randomSidewalkPoint) { try { return w.randomSidewalkPoint(); } catch (e) {} }
    return null;
  }
  function pointNearPlayer(minD, maxD) {
    var pp = ppos(), i, p;
    for (i = 0; i < 14; i++) {
      p = sidewalkPoint();
      if (!p) break;
      var d2 = dist2(p.x, p.z, pp.x, pp.z);
      if (d2 > minD * minD && d2 < maxD * maxD && !isWater(p.x, p.z)) return { x: p.x, z: p.z };
    }
    for (i = 0; i < 10; i++) {
      var a = Math.random() * Math.PI * 2, d = rand(minD, maxD);
      var x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d;
      if (!isWater(x, z) && !blocked(x, z, 0.5)) return { x: x, z: z };
    }
    var a2 = Math.random() * Math.PI * 2, d3 = rand(minD, maxD);
    return { x: pp.x + Math.sin(a2) * d3, z: pp.z + Math.cos(a2) * d3 };
  }
  function findSpawnPoint(minD, maxD) {
    var pp = ppos(), i, p, x, z;
    for (i = 0; i < 12; i++) {
      if (i < 5) { p = sidewalkPoint(); if (!p) { i = 4; continue; } x = p.x; z = p.z; }
      else { var a = Math.random() * 6.283, d = rand(minD, maxD); x = pp.x + Math.sin(a) * d; z = pp.z + Math.cos(a) * d; }
      var d2 = dist2(x, z, pp.x, pp.z);
      if (d2 < minD * minD || d2 > maxD * maxD) continue;
      if (!inWorld(x, z) || isWater(x, z) || blocked(x, z, 0.6)) continue;
      return { x: x, z: z, zone: zoneType(x, z) };
    }
    return null;
  }

  // ---------- merged vertex-colour geometry builder ----------
  var FACES = [[0, 2, 6, 4], [1, 3, 7, 5], [0, 1, 5, 4], [2, 3, 7, 6], [0, 1, 3, 2], [4, 5, 7, 6]];
  var CX = new Float32Array(8), CY = new Float32Array(8), CZ = new Float32Array(8);
  var rsx = 0, rcx = 1, rsy = 0, rcy = 1, rsz = 0, rcz = 1, RX = 0, RY = 0, RZ = 0;
  function setRot(o) {
    var a = (o && o.rx) || 0, b = (o && o.ry) || 0, c = (o && o.rz) || 0;
    rsx = Math.sin(a); rcx = Math.cos(a); rsy = Math.sin(b); rcy = Math.cos(b); rsz = Math.sin(c); rcz = Math.cos(c);
  }
  function rot(x, y, z) { // X, then Z, then Y
    var y1 = y * rcx - z * rsx, z1 = y * rsx + z * rcx;
    var x2 = x * rcz - y1 * rsz, y2 = x * rsz + y1 * rcz;
    RX = x2 * rcy + z1 * rsy; RY = y2; RZ = -x2 * rsy + z1 * rcy;
  }
  function rgb(hex) { return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]; }
  function shade(hex, f) {
    var r = Math.min(255, Math.round(((hex >> 16) & 255) * f)), g = Math.min(255, Math.round(((hex >> 8) & 255) * f)), b = Math.min(255, Math.round((hex & 255) * f));
    return (r << 16) | (g << 8) | b;
  }
  function GB(skinned) { this.p = []; this.c = []; this.b = []; this.sk = !!skinned; }
  GB.prototype.v = function (x, y, z, col, bone) { this.p.push(x, y, z); this.c.push(col[0], col[1], col[2]); this.b.push(bone || 0); };
  GB.prototype.tri = function (ax, ay, az, bx, by, bz, cx, cy, cz, ox, oy, oz, col, bone) {
    var ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-16) return;
    var mx = (ax + bx + cx) / 3 - ox, my = (ay + by + cy) / 3 - oy, mz = (az + bz + cz) / 3 - oz;
    this.v(ax, ay, az, col, bone);
    if (nx * mx + ny * my + nz * mz >= 0) { this.v(bx, by, bz, col, bone); this.v(cx, cy, cz, col, bone); }
    else { this.v(cx, cy, cz, col, bone); this.v(bx, by, bz, col, bone); }
  };
  // tapered box: w,d at bottom; o.tw,o.td at top; o.rx/ry/rz rotate around centre
  GB.prototype.box = function (x, y, z, w, h, d, hex, bone, o) {
    var tw = (o && o.tw !== undefined) ? o.tw : w, td = (o && o.td !== undefined) ? o.td : d, col = rgb(hex), i;
    setRot(o);
    for (i = 0; i < 8; i++) {
      var yb = (i >> 1) & 1, ww = yb ? tw : w, dd = yb ? td : d;
      rot(((i & 1) ? 0.5 : -0.5) * ww, (yb ? 0.5 : -0.5) * h, (((i >> 2) & 1) ? 0.5 : -0.5) * dd);
      CX[i] = x + RX; CY[i] = y + RY; CZ[i] = z + RZ;
    }
    for (i = 0; i < 6; i++) {
      var f = FACES[i], a = f[0], b = f[1], c = f[2], e = f[3];
      this.tri(CX[a], CY[a], CZ[a], CX[b], CY[b], CZ[b], CX[c], CY[c], CZ[c], x, y, z, col, bone);
      this.tri(CX[a], CY[a], CZ[a], CX[c], CY[c], CZ[c], CX[e], CY[e], CZ[e], x, y, z, col, bone);
    }
    return this;
  };
  // prism / cylinder; hex may be an array (alternating segment colours)
  GB.prototype.cyl = function (x, y, z, rt, rb, h, seg, hex, bone, o) {
    var cols = [], i;
    if (Array.isArray(hex)) for (i = 0; i < hex.length; i++) cols.push(rgb(hex[i])); else cols.push(rgb(hex));
    setRot(o);
    var hh = h / 2;
    rot(0, hh, 0); var tcx = x + RX, tcy = y + RY, tcz = z + RZ;
    rot(0, -hh, 0); var bcx = x + RX, bcy = y + RY, bcz = z + RZ;
    for (i = 0; i < seg; i++) {
      var a0 = i / seg * 6.28318, a1 = (i + 1) / seg * 6.28318, col = cols[i % cols.length];
      var s0 = Math.sin(a0), c0 = Math.cos(a0), s1 = Math.sin(a1), c1 = Math.cos(a1);
      rot(s0 * rt, hh, c0 * rt); var t0x = x + RX, t0y = y + RY, t0z = z + RZ;
      rot(s1 * rt, hh, c1 * rt); var t1x = x + RX, t1y = y + RY, t1z = z + RZ;
      rot(s0 * rb, -hh, c0 * rb); var b0x = x + RX, b0y = y + RY, b0z = z + RZ;
      rot(s1 * rb, -hh, c1 * rb); var b1x = x + RX, b1y = y + RY, b1z = z + RZ;
      this.tri(t0x, t0y, t0z, b0x, b0y, b0z, b1x, b1y, b1z, x, y, z, col, bone);
      this.tri(t0x, t0y, t0z, b1x, b1y, b1z, t1x, t1y, t1z, x, y, z, col, bone);
      if (rt > 0) this.tri(tcx, tcy, tcz, t0x, t0y, t0z, t1x, t1y, t1z, x, y, z, col, bone);
      if (rb > 0) this.tri(bcx, bcy, bcz, b0x, b0y, b0z, b1x, b1y, b1z, x, y, z, col, bone);
    }
    return this;
  };
  GB.prototype.build = function () {
    var g = new THREE.BufferGeometry(), n = this.p.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.sk) {
      var si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (var i = 0; i < n; i++) { si[i * 4] = this.b[i]; sw[i * 4] = 1; }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    }
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  };

  var MATS = {};
  function skinMat() { return MATS.sk || (MATS.sk = new THREE.MeshLambertMaterial({ vertexColors: true, skinning: true })); }
  function vcMat(ds) {
    var k = ds ? 'vcd' : 'vc';
    return MATS[k] || (MATS[k] = new THREE.MeshLambertMaterial({ vertexColors: true, side: ds ? THREE.DoubleSide : THREE.FrontSide }));
  }
  function bone(parent, x, y, z) { var b = new THREE.Bone(); b.position.set(x, y, z); if (parent) parent.add(b); return b; }
  function makeSkinned(geo, bones) {
    var m = new THREE.SkinnedMesh(geo, skinMat());
    m.add(bones[0]);
    m.bind(new THREE.Skeleton(bones));
    m.rotation.order = 'YXZ';
    return m;
  }

  // ---------- people: palettes & looks ----------
  var SKIN = [0xffdfc4, 0xf6d2b4, 0xf1c8a0, 0xe8b88e, 0xe0ac80, 0xd9a577, 0xc68642, 0xb07a4a, 0xa86b3c, 0x8d5524, 0x75481f, 0x6b4226, 0x5c3a21];
  var HAIRC = [0x111111, 0x1e140c, 0x2b1a10, 0x3a2414, 0x5a3519, 0x8a5a2b, 0xc9a050, 0xe2cf8e, 0xa0301c, 0x111111, 0x2b1a10, 0x5a3519];
  var HAIRDYE = [0xff4fa3, 0x4fc3ff, 0x9b5de5, 0x34d399, 0xff7a2f];
  var EYES = [0x3b2314, 0x5a3a1a, 0x2e6fa8, 0x3f7f4f, 0x222222, 0x6b5a3a];
  var BRIGHT = [0xe63946, 0x2a9df4, 0x2ec4b6, 0xffbe0b, 0xfb5607, 0xff006e, 0x8338ec, 0x06d6a0, 0xef476f, 0x118ab2, 0xf4a261, 0x9b5de5];
  var CASUAL = [0x2c3e50, 0x7f8c8d, 0xc0392b, 0x2980b9, 0x27ae60, 0xf1c40f, 0x8e44ad, 0xecf0f1, 0xe67e22, 0x16a085, 0x34495e, 0xd35400, 0x95a5a6, 0x1abc9c];
  var PANTS = [0x2c3e50, 0x34495e, 0x1b1b1b, 0x6b4f2a, 0x4a6fa5, 0x555555, 0x7a6a4f, 0x3b5a3b, 0x3b5b8a, 0x23395d];
  var SHORTS = [0xc8b48a, 0x4a6fa5, 0x2c3e50, 0x8a7f5a, 0xe0d6c0, 0x556b2f, 0x1b1b1b, 0xd4a373];
  var PASTEL = [0xffc8dd, 0xbde0fe, 0xcaffbf, 0xfdffb6, 0xffd6a5, 0xa0c4ff, 0xf1f1f1, 0xffadad];
  var SUITS = [0x1c2430, 0x2b2b2b, 0x3a3f4a, 0x4a3a2a, 0x22303f, 0x5a5f66];
  var TIES = [0xa4161a, 0x1d3557, 0x6a040f, 0xe9c46a, 0x2a9d8f, 0x5e548e];
  var SWIM = [0xff4d6d, 0x00b4d8, 0xffd60a, 0x80ed99, 0xff9f1c, 0xb5179e, 0x3a86ff, 0xf72585, 0x111111];
  var CAMO = [[0x5b6236, 0x3d4226], [0x6b5b3e, 0x473a28], [0x4f5b3a, 0x2f3622]];
  var FLANNEL = [[0xa4161a, 0x3a0a0a], [0x1d3557, 0x0b1a2e], [0x2d6a4f, 0x14302a], [0x8a5a2b, 0x3a2a18]];
  var GANGS = {
    industrial: { name: '港口之王幫', col: 0xb01818 },
    swamp: { name: '鋸草濕地幫', col: 0x2e7d32 },
    def: { name: '霓虹毒蛇幫', col: 0x6a1b9a }
  };
  var ZONE_KINDS = {
    beach: [['swim', 45], ['beachwear', 28], ['jogger', 15], ['tourist', 12]],
    city: [['business', 28], ['tourist', 18], ['casual', 44], ['jogger', 5], ['elder', 5]],
    marina: [['sailor', 28], ['yacht', 28], ['tourist', 16], ['casual', 28]],
    swamp: [['hunter', 40], ['overalls', 35], ['casual', 25]],
    industrial: [['worker', 58], ['casual', 42]],
    suburb: [['casual', 55], ['jogger', 20], ['elder', 15], ['tourist', 10]],
    highway: [['casual', 80], ['worker', 20]]
  };
  var FEM_NAMES = ['布蘭妮', '小露', '瑪莉亞', '蒂娜', '蒂蒂', '艾咪', '凱拉', '羅莎', '潔西', '妮雅', '小蘇', '艾許莉', '葛蘿莉', '小薇'];
  var MALE_NAMES = ['里科', '蓋瑞', '漢克', '麥可', '薩爾', '肯尼', '法蘭克', '彼特', '雷', '伊恩', '巴巴', '里歐', '卡姆', '德韋恩', '查德'];
  var HANDLES = {
    beach: ['neonbeachbabe', 'sandytoes305', 'tanlines_tina', 'beachbum_rico', 'surfnturf_leo', 'sunburnt_steve'],
    swamp: ['gatorgary', 'bayou_bubba', 'grassriver_hank', 'airboat_amy', 'swampthing_95'],
    marina: ['yachtlife_vic', 'marina_mike', 'saltydog_sal', 'captain_kenny', 'boatbro_chad'],
    industrial: ['forklift_frank', 'portside_pete', 'nightshift_nia', 'dockworker_dwayne'],
    city: ['neonbay_now', 'solara_local', 'brunch_brittany', 'downtown_dee', 'oceandrive_daily', 'neon_nights_val'],
    suburb: ['soccer_mom_sue', 'hoa_harold', 'culdesac_cam', 'karen_from_kelly_st'],
    highway: ['roadrage_ray', 'i95_ian', 'tollbooth_tina']
  };

  function genLook(zone, kind) {
    var L = {}, fem = Math.random() < 0.5;
    if (kind === 'gang' || kind === 'worker' || kind === 'hunter') fem = Math.random() < 0.18;
    if (kind === 'cop' || kind === 'swat') fem = Math.random() < 0.2;
    L.sex = fem ? 'f' : 'm'; L.kind = kind; L.zone = zone;
    L.skin = pick(SKIN); L.eyeCol = pick(EYES);
    L.lip = fem ? pick([0xb5485a, 0xc06070, 0xa8404f, 0xd07a7a]) : shade(L.skin, 0.72);
    L.hairCol = pick(HAIRC);
    L.build = wpick([['slim', 25], ['avg', 45], ['heavy', 18], ['muscle', 12]]);
    L.bw = L.build === 'slim' ? 0.9 : (L.build === 'heavy' ? 1.12 : (L.build === 'muscle' ? 1.08 : 1));
    L.height = rand(0.94, 1.07) * (fem ? 0.96 : 1);
    L.elder = kind === 'elder' || (Math.random() < 0.06 && kind !== 'gang' && kind !== 'jogger' && kind !== 'cop' && kind !== 'swat');
    L.kid = !L.elder && (kind === 'casual' || kind === 'tourist' || kind === 'swim') && Math.random() < 0.07;
    if (L.elder) L.hairCol = pick([0xbbbbbb, 0xdddddd, 0x999999, 0xeeeeee]);
    L.hairStyle = fem ? pick(['long', 'long', 'wavy', 'pony', 'bun', 'bob', 'short', 'curly', 'afro', 'long', 'bob']) : pick(['short', 'sidepart', 'short', 'buzz', 'bald', 'curly', 'afro', 'sidepart', 'buzz', 'spiky', 'mohawk', 'short']);
    if (Math.random() < 0.05 && !L.elder) L.hairCol = pick(HAIRDYE);
    L.seed = (Math.random() * 4294967295) >>> 0;
    L.mouth = pick(['smile', 'smile', 'neutral', 'neutral', 'frown']); L.freckles = Math.random() < 0.08; L.eyeDroop = Math.random() * 0.6 - 0.2; L.browTilt = Math.random() * 0.18 - 0.09;
    L.limb = rand(0.94, 1.08); L.shw = rand(0.95, 1.06); L.hpw = rand(0.95, 1.06);
    if (Math.random() < 0.2) L.hairHi = shade(L.hairCol, 1.35);
    if (L.elder && !fem && Math.random() < 0.5) L.hairStyle = 'bald';
    L.beard = (!fem && !L.kid && Math.random() < 0.3) ? pick(['full', 'goatee', 'stubble']) : null;
    L.top = 'tee'; L.topCol = pick(CASUAL); L.topCol2 = pick(CASUAL); L.sleeves = 'short';
    L.bottom = 'pants'; L.botCol = pick(PANTS); L.shoeCol = pick([0x111111, 0xf0f0f0, 0x5a3a1a, 0x2c3e50, 0x8b0000]);
    L.botTex = Math.random() < 0.45 ? 'denim' : null; L.knit = Math.random() < 0.4; L.shoeType = pick(['sneaker', 'sneaker', 'sneaker', 'dress']);
    if (Math.random() < 0.18) L.watch = pick([0x222222, 0xd9b84a, 0xc0c0c0]); if (fem && Math.random() < 0.3) L.earring = pick([0xd9b84a, 0xe0e0e0, 0xff6f91]); if (Math.random() < 0.12) L.ring = true;
    L.hat = null; L.hatCol = pick(CASUAL); L.glasses = null; L.prop = 'phone';
    var r = Math.random();
    switch (kind) {
      case 'business':
        L.top = 'suit'; L.topCol = pick(SUITS); L.topCol2 = pick(TIES); L.sleeves = 'long';
        L.bottom = fem && Math.random() < 0.5 ? 'skirt' : 'pants'; L.botCol = L.topCol; L.shoeCol = 0x111111;
        if (Math.random() < 0.25) L.glasses = 'reg'; L.belt = 0x111111; L.pinstripe = Math.random() < 0.3; L.botTex = 'pin'; L.shoeType = fem && L.bottom === 'skirt' ? 'heel' : 'dress'; L.watch = pick([0xd9b84a, 0xc0c0c0, 0x222222]);
        if (L.hairStyle === 'afro' || L.hairStyle === 'curly') L.hairStyle = fem ? 'bun' : 'short';
        if (Math.random() < 0.3) L.sidebag = 0x3a2a1a;
        break;
      case 'tourist':
        L.top = 'hawaii'; L.topCol = pick(BRIGHT); L.topCol2 = pick([0xffffff, 0xfff3b0, 0xffb703, 0x8ecae6]);
        L.bottom = 'shorts'; L.botCol = pick(SHORTS); L.shoeCol = pick([0xf0f0f0, 0x5a3a1a, 0x2a9df4]);
        L.hat = pick(['sun', 'bucket', 'cap', null]); L.hatCol = pick([0xe9d8a6, 0xf4f1de, 0x2a9df4, 0xffffff]);
        if (Math.random() < 0.7) L.camera = true; if (Math.random() < 0.3) L.backpack = pick(BRIGHT);
        if (Math.random() < 0.5) L.glasses = 'sun';
        if (Math.random() < 0.3) L.skin = 0xf2a08a; // sunburnt
        break;
      case 'jogger':
        L.top = Math.random() < 0.5 ? 'tank' : 'tee'; L.sleeves = L.top === 'tank' ? 'none' : 'short';
        L.topCol = pick(BRIGHT); L.bottom = 'shorts'; L.botCol = pick([0x111111, 0x2c3e50, 0x555555]);
        L.shoeCol = pick(BRIGHT); L.hat = Math.random() < 0.4 ? 'cap' : (Math.random() < 0.5 ? 'band' : null); L.hatCol = pick(BRIGHT);
        if (Math.random() < 0.4) L.glasses = 'sun'; L.prop = 'phone';
        break;
      case 'swim':
        if (fem) { L.top = 'bikini'; L.bottom = 'bikini'; } else { L.top = 'none'; L.bottom = 'trunks'; }
        L.sleeves = 'none'; L.swimCol = pick(SWIM); L.botCol = L.swimCol; L.topCol = L.swimCol;
        L.barefoot = Math.random() < 0.5; L.shoeCol = pick(BRIGHT);
        if (Math.random() < 0.55) L.glasses = 'sun';
        if (Math.random() < 0.25) { L.hat = 'sun'; L.hatCol = pick([0xe9d8a6, 0xf4f1de, 0xffffff]); }
        break;
      case 'beachwear':
        L.top = 'tank'; L.sleeves = 'none'; L.topCol = pick(BRIGHT.concat(PASTEL)); L.bottom = fem && Math.random() < 0.4 ? 'skirt' : 'shorts';
        L.botCol = pick(SHORTS); L.shoeCol = pick(BRIGHT); if (Math.random() < 0.6) L.glasses = 'sun';
        L.hat = pick(['cap', 'sun', null, null]); L.hatCol = pick(BRIGHT); if (!fem && Math.random() < 0.3) L.chain = true;
        break;
      case 'sailor':
        if (Math.random() < 0.6) { L.top = 'stripe'; L.topCol = 0xf4f4f4; L.topCol2 = 0x1d3557; } else { L.top = 'polo'; L.topCol = 0xf4f4f4; L.topCol2 = 0x1d3557; }
        L.bottom = Math.random() < 0.5 ? 'pants' : 'shorts'; L.botCol = pick([0x1d3557, 0xf0f0f0, 0x23395d]); L.shoeCol = 0x6b4226;
        L.hat = Math.random() < 0.35 ? 'captain' : (Math.random() < 0.5 ? 'cap' : null); L.hatCol = 0x1d3557;
        if (!fem && Math.random() < 0.4) L.beard = 'full';
        break;
      case 'yacht':
        L.top = 'polo'; L.topCol = pick(PASTEL); L.topCol2 = 0xffffff; L.bottom = 'shorts'; L.botCol = pick([0xf0f0f0, 0xc8b48a, 0x1d3557]);
        L.shoeCol = 0x8a5a2b; L.glasses = 'sun'; if (Math.random() < 0.3) { L.hat = 'cap'; L.hatCol = 0xffffff; }
        break;
      case 'hunter':
        var cm = pick(CAMO); L.top = 'camo'; L.topCol = cm[0]; L.topCol2 = cm[1]; L.sleeves = 'long';
        L.bottom = 'pants'; L.botCol = Math.random() < 0.5 ? cm[0] : 0x4a3b28; L.shoeCol = 0x3a2a18; L.boots = true;
        L.hat = pick(['trucker', 'cap', 'bucket']); L.hatCol = Math.random() < 0.5 ? cm[1] : 0xff6f00; L.topCol3 = 0x4a3b28;
        if (!fem && Math.random() < 0.55) L.beard = 'full';
        break;
      case 'overalls':
        var fl = pick(FLANNEL); L.top = 'overalls'; L.topCol = fl[0]; L.topCol2 = fl[1]; L.sleeves = Math.random() < 0.5 ? 'long' : 'short';
        L.bottom = 'pants'; L.botCol = 0x3b5b8a; L.shoeCol = 0x3a2a18; L.boots = true;
        if (Math.random() < 0.6) { L.hat = 'trucker'; L.hatCol = pick([0x2e7d32, 0xb01818, 0x1d3557, 0xff6f00]); }
        if (!fem && Math.random() < 0.5) L.beard = pick(['full', 'stubble']);
        break;
      case 'worker':
        L.top = 'hivis'; L.topCol = pick([0x5a6b7a, 0x2c3e50, 0xe0e0e0, 0x3b5b8a]); L.vestCol = pick([0xff7b00, 0xd4ff00, 0xffd000]);
        L.sleeves = Math.random() < 0.5 ? 'long' : 'short'; L.bottom = 'pants'; L.botCol = pick([0x3a3a3a, 0x2c3e50, 0x3b5b8a, 0x4a3b28]);
        L.shoeCol = 0x3a2a18; L.boots = true; L.belt = 0x222222;
        if (Math.random() < 0.8) { L.hat = 'hard'; L.hatCol = pick([0xffd000, 0xf4f4f4, 0xff7b00, 0x2a9df4]); }
        if (Math.random() < 0.4) L.gloves = 0x8a6a3a;
        break;
      case 'elder':
        L.elder = true; L.top = Math.random() < 0.5 ? 'shirt' : 'polo'; L.topCol = pick(PASTEL.concat([0xc8b48a, 0x95a5a6]));
        L.topCol2 = 0xffffff; L.bottom = fem && Math.random() < 0.5 ? 'skirt' : 'pants'; L.botCol = pick([0xc8b48a, 0x7f8c8d, 0x34495e]);
        L.shoeCol = 0xf0f0f0; if (Math.random() < 0.5) L.glasses = 'reg'; if (Math.random() < 0.4) { L.hat = fem ? 'sun' : 'bucket'; L.hatCol = 0xe9d8a6; }
        break;
      case 'gang':
        var gg = GANGS[zone] || GANGS.def; L.gangCol = gg.col;
        L.top = Math.random() < 0.5 ? 'tank' : 'hoodie'; L.sleeves = L.top === 'tank' ? 'none' : 'long';
        L.topCol = Math.random() < 0.5 ? gg.col : pick([0xf4f4f4, 0x111111]); L.topCol2 = shade(gg.col, 0.6);
        L.bottom = 'pants'; L.botCol = pick([0x1b1b1b, 0x3b5b8a, 0x4a4a4a]); L.shoeCol = pick([0xf0f0f0, 0x111111]);
        L.hat = Math.random() < 0.6 ? 'bandana' : 'cap'; L.capBack = true; L.hatCol = gg.col;
        if (Math.random() < 0.6) L.chain = true; if (Math.random() < 0.5) L.glasses = 'sun'; L.prop = 'gun';
        if (L.hairStyle === 'long' || L.hairStyle === 'bun') L.hairStyle = 'pony';
        L.tattoo = Math.random() < 0.7; L.botTex = Math.random() < 0.6 ? 'denim' : null; L.earring = Math.random() < 0.4 ? 0xd9b84a : null;
        break;
      case 'vendor':
        L.top = 'tee'; L.topCol = pick([0xffffff, 0xe63946, 0x2a9df4, 0xffbe0b]); L.apron = true; L.hat = 'cap'; L.hatCol = pick([0xe63946, 0xffffff, 0x2a9df4]);
        L.bottom = 'pants'; L.botCol = pick(PANTS);
        break;
      case 'cop':
        L.top = 'police'; L.topCol = 0x1f3a7a; L.topCol2 = 0xd4af37; L.sleeves = 'short'; L.bottom = 'pants'; L.botCol = 0x14213d;
        L.shoeCol = 0x0a0a0a; L.belt = 0x0a0a0a; L.hat = 'police'; L.hatCol = 0x10151f; L.prop = 'gun'; L.kid = false; L.elder = false; L.duty = true; L.shoeType = 'dress'; L.hairStyle = L.hairStyle === 'afro' || L.hairStyle === 'mohawk' || L.hairStyle === 'spiky' ? 'short' : L.hairStyle; L.watch = 0x222222;
        if (Math.random() < 0.3) L.glasses = 'sun';
        break;
      case 'swat':
        L.top = 'swat'; L.topCol = 0x1d232b; L.sleeves = 'long'; L.bottom = 'pants'; L.botCol = 0x141414; L.shoeCol = 0x0a0a0a; L.boots = true;
        L.hat = 'helmet'; L.gloves = 0x111111; L.prop = 'gun'; L.belt = 0x0a0a0a; L.kid = false; L.elder = false; L.build = 'muscle'; L.bw = 1.1; L.duty = true; L.mask = true; L.knee = true; L.glasses = null; L.beard = null;
        break;
      default: // casual
        L.top = pick(['tee', 'tee', 'shirt', 'polo', 'hoodie', 'tank']); L.sleeves = L.top === 'tank' ? 'none' : (L.top === 'hoodie' ? 'long' : (Math.random() < 0.6 ? 'short' : 'long'));
        L.bottom = fem && Math.random() < 0.35 ? 'skirt' : (Math.random() < 0.35 ? 'shorts' : 'pants');
        L.botCol = L.bottom === 'shorts' ? pick(SHORTS) : pick(PANTS);
        if (r < 0.15) L.hat = 'cap'; else if (r < 0.22) L.hat = 'beanie';
        if (Math.random() < 0.15) L.glasses = Math.random() < 0.5 ? 'sun' : 'reg';
        var r2 = Math.random(); if (r2 < 0.14) L.backpack = pick(CASUAL); else if (r2 < 0.28) L.sidebag = pick(CASUAL);
        if (!fem && Math.random() < 0.12) L.chain = true;
        if (Math.random() < 0.25) L.print = pick(BRIGHT);
        if (Math.random() < 0.14) { L.top = 'jacket'; L.sleeves = 'long'; L.topCol2 = shade(pick([0x2c3e50, 0x5a3a1a, 0x7f8c8d, 0x1b1b1b, 0x6b4f2a, 0x3b5a3b]), 1); L.print = null; }
        else if (fem && Math.random() < 0.2) { L.top = 'dress'; L.sleeves = Math.random() < 0.5 ? 'short' : 'none'; L.topCol = pick(BRIGHT.concat(PASTEL)); L.bottom = 'skirt'; L.botCol = L.topCol; L.dots = Math.random() < 0.4; L.shoeType = pick(['sneaker', 'sandal', 'heel']); L.print = null; }
        else if (Math.random() < 0.15) L.plaid = true;
        if (fem && Math.random() < 0.05) { L.hat = 'scarf'; L.hatCol = pick(BRIGHT.concat(PASTEL)); }
        if (Math.random() < 0.08) L.scarf = pick(BRIGHT);
    }
    if (L.topCol === 0xffffff) L.topCol = 0xf2f2f2; // keep distinct from material white (story tintPed)
    L.shirt = L.topCol; L.pants = L.botCol; // v1 field names
    return L;
  }

  // ===================== v8 PEOPLE: smooth lofted bodies, atlas textures, LOD, richer animation =====================
  // One SkinnedMesh per person (1 draw call), 17 bones, indexed smooth-shaded geometry, shared canvas fabric atlas.
  // bones: 0 root, 1 hips, 2 thL, 3 shL, 4 thR, 5 shR, 6 spine, 7 head, 8 uaL, 9 faL, 10 uaR, 11 faR, 12 prop,
  //        13 handL, 14 handR, 15 tail (ponytail / scarf), 16 cig
  var TAU = 6.283185307;
  function mkRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function sgnpow(v, p) { return p === 1 ? v : (v < 0 ? -Math.pow(-v, p) : Math.pow(v, p)); }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  var RGBC = {};
  function rgbc(hex) { return RGBC[hex] || (RGBC[hex] = rgb(hex)); }
  function interp(tbl, y) { // tbl rows [y, v1, v2...] ascending in y -> interpolated row
    var n = tbl.length, i, r = [];
    if (y <= tbl[0][0]) return tbl[0].slice(1);
    if (y >= tbl[n - 1][0]) return tbl[n - 1].slice(1);
    for (i = 1; i < n; i++) if (y <= tbl[i][0]) break;
    var a = tbl[i - 1], b = tbl[i], t = (y - a[0]) / (b[0] - a[0]);
    for (var k = 1; k < a.length; k++) r.push(a[k] + (b[k] - a[k]) * t);
    return r;
  }

  // ---- texture atlas (4x4 cells of 128px, grayscale multiply patterns + a few fixed-colour cells) ----
  var CELL = { white: 0, denim: 1, plaid: 2, navy: 3, pin: 4, knit: 5, floral: 6, camo: 7, hair: 8, skin: 9, face: 10, police: 11, star: 12, dots: 13, leather: 14, tattoo: 15 };
  // head profile (y, rx, rz, cz): chin -> crown
  var HEAD = [[1.540, 0.030, 0.040, 0.062], [1.556, 0.058, 0.074, 0.050], [1.580, 0.080, 0.098, 0.030], [1.615, 0.092, 0.110, 0.008],
    [1.660, 0.097, 0.114, 0.000], [1.705, 0.097, 0.114, -0.004], [1.745, 0.090, 0.108, -0.010], [1.775, 0.074, 0.092, -0.014],
    [1.795, 0.048, 0.062, -0.014], [1.806, 0.020, 0.028, -0.014]];
  var HY0 = 1.536, HY1 = 1.812;
  function headAt(y) { return interp(HEAD, y); } // [rx, rz, cz]
  function headZ(x, y) { var h = headAt(y), q = clamp(x / h[0], -0.999, 0.999); return h[2] + h[1] * Math.sqrt(1 - q * q); }
  function headUV(x, y) { var h = headAt(y), a = Math.asin(clamp(x / h[0], -1, 1)); return [0.5 + a / Math.PI, (y - HY0) / (HY1 - HY0)]; }
  var atlasTex = null;
  function atlasTexture() {
    if (atlasTex !== null) return atlasTex;
    atlasTex = false;
    if (typeof document === 'undefined' || !document.createElement) return false;
    try {
      var cv = document.createElement('canvas'); cv.width = cv.height = 512;
      var c = cv.getContext('2d'); if (!c) return false;
      paintAtlas(c);
      var t = new THREE.CanvasTexture(cv);
      t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
      atlasTex = t;
    } catch (e) { atlasTex = false; }
    return atlasTex;
  }
  function paintAtlas(c) {
    var r = mkRng(91), i, k;
    function cell(idx, fn) { c.save(); c.translate((idx % 4) * 128, Math.floor(idx / 4) * 128); c.beginPath(); c.rect(0, 0, 128, 128); c.clip(); fn(); c.restore(); }
    function fill(col) { c.fillStyle = col; c.fillRect(0, 0, 128, 128); }
    function gray(v) { var n = Math.round(v * 255); return 'rgb(' + n + ',' + n + ',' + n + ')'; }
    cell(0, function () { fill('#fff'); });
    cell(1, function () { // denim twill
      fill('#e6e8ee'); c.lineWidth = 1.3;
      for (k = -128; k < 256; k += 3) { c.strokeStyle = 'rgba(40,50,80,0.10)'; c.beginPath(); c.moveTo(k, 0); c.lineTo(k + 128, 128); c.stroke(); }
      for (i = 0; i < 500; i++) { c.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,30,0.10)'; c.fillRect(r() * 128, r() * 128, 1, 2); }
      c.fillStyle = 'rgba(0,0,0,0.12)'; for (i = 0; i < 128; i += 8) c.fillRect(i, 0, 1, 128);
    });
    cell(2, function () { // plaid
      fill('#f3f3f3');
      for (k = 0; k < 128; k += 32) { c.fillStyle = 'rgba(0,0,0,0.26)'; c.fillRect(k, 0, 12, 128); c.fillRect(0, k, 128, 12); c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(k + 20, 0, 2, 128); c.fillRect(0, k + 20, 128, 2); }
    });
    cell(3, function () { fill('#f4f4f4'); c.fillStyle = '#1d3557'; for (k = 0; k < 128; k += 16) c.fillRect(0, k + 8, 128, 8); });
    cell(4, function () { fill('#cfcfcf'); c.fillStyle = '#fafafa'; for (k = 0; k < 128; k += 8) c.fillRect(k, 0, 1, 128); });
    cell(5, function () { fill('#f1f1f1'); for (k = 0; k < 128; k += 4) { c.fillStyle = 'rgba(0,0,0,0.13)'; c.fillRect(k, 0, 2, 128); } c.fillStyle = 'rgba(0,0,0,0.05)'; for (k = 0; k < 128; k += 3) c.fillRect(0, k, 128, 1); });
    cell(6, function () { // hawaiian floral
      fill('#fafafa');
      for (i = 0; i < 16; i++) {
        var fx = r() * 128, fy = r() * 128, rr = 7 + r() * 6;
        c.fillStyle = gray(0.62 + r() * 0.12);
        for (k = 0; k < 5; k++) { var an = k / 5 * TAU; c.beginPath(); c.arc(fx + Math.cos(an) * rr * 0.7, fy + Math.sin(an) * rr * 0.7, rr * 0.55, 0, TAU); c.fill(); }
        c.fillStyle = gray(0.92); c.beginPath(); c.arc(fx, fy, rr * 0.3, 0, TAU); c.fill();
        c.fillStyle = gray(0.78); c.beginPath(); c.ellipse(fx + rr * 1.6, fy + rr * 0.4, rr * 0.9, rr * 0.35, 0.6, 0, TAU); c.fill();
      }
    });
    cell(7, function () { fill('#e4e4e4'); var tones = [0.68, 0.48, 0.8]; for (i = 0; i < 38; i++) { c.fillStyle = gray(tones[i % 3]); c.beginPath(); c.ellipse(r() * 128, r() * 128, 8 + r() * 14, 5 + r() * 9, r() * 3, 0, TAU); c.fill(); } });
    cell(8, function () { fill('#e9e9e9'); for (i = 0; i < 160; i++) { c.strokeStyle = 'rgba(0,0,0,' + (0.06 + r() * 0.2) + ')'; c.lineWidth = 0.6 + r() * 1.4; var hx0 = r() * 128; c.beginPath(); c.moveTo(hx0, 0); c.lineTo(hx0 + (r() - 0.5) * 10, 128); c.stroke(); }
      c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(0, 40, 128, 8); });
    cell(9, function () { fill('#fff'); for (i = 0; i < 300; i++) { c.fillStyle = 'rgba(120,70,50,' + (r() * 0.05) + ')'; c.fillRect(r() * 128, r() * 128, 1, 1); } });
    cell(10, function () { // face shading, mapped by headUV (front hemisphere across the full cell)
      fill('#fff');
      function P(x, y) { var uv = headUV(x, y); return [uv[0] * 128, (1 - uv[1]) * 128]; }
      function blob(x, y, wx, hy, col) { var p = P(x, y), q = P(x + wx, y), w = Math.abs(q[0] - p[0]); c.fillStyle = col; c.beginPath(); c.ellipse(p[0], p[1], w, hy * 128 / (HY1 - HY0), 0, 0, TAU); c.fill(); }
      for (k = -1; k <= 1; k += 2) {
        blob(k * 0.045, 1.688, 0.034, 0.016, 'rgba(60,30,20,0.16)');   // eye socket
        blob(k * 0.045, 1.69, 0.016, 0.0065, 'rgba(30,15,10,0.55)');     // eye mark (visible at distance)
        blob(k * 0.07, 1.625, 0.03, 0.02, 'rgba(255,90,90,0.15)');       // cheek blush
        blob(k * 0.026, 1.612, 0.014, 0.009, 'rgba(60,30,20,0.12)');     // nasolabial
        blob(k * 0.014, 1.64, 0.008, 0.005, 'rgba(30,10,10,0.5)');       // nostril
      }
      var m0 = P(-0.026, 1.592), m1 = P(0.026, 1.592);
      c.strokeStyle = 'rgba(60,15,15,0.8)'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(m0[0], m0[1]); c.quadraticCurveTo(0.5 * 128, m0[1] + 2, m1[0], m1[1]); c.stroke();
      blob(0, 1.628, 0.02, 0.007, 'rgba(60,30,20,0.16)');             // under nose
      blob(0, 1.565, 0.02, 0.008, 'rgba(60,30,20,0.12)');             // chin
    });
    cell(11, function () { fill('#0b0b0b'); c.fillStyle = '#f2f2f2'; c.font = 'bold 34px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('POLICE', 64, 66); c.fillRect(8, 38, 112, 3); c.fillRect(8, 90, 112, 3); });
    cell(12, function () { fill('#fff'); c.fillStyle = '#9b9b9b'; c.beginPath(); for (i = 0; i < 10; i++) { var rr = i % 2 ? 20 : 46, an = -1.5708 + i / 10 * TAU; c.lineTo(64 + Math.cos(an) * rr, 64 + Math.sin(an) * rr); } c.closePath(); c.fill(); c.strokeStyle = '#bdbdbd'; c.lineWidth = 5; c.beginPath(); c.arc(64, 64, 58, 0, TAU); c.stroke(); });
    cell(13, function () { fill('#f6f6f6'); c.fillStyle = '#b8b8b8'; for (var yy = 0; yy < 128; yy += 24) for (var xx = 0; xx < 128; xx += 24) { c.beginPath(); c.arc(xx + ((yy / 24) % 2 ? 12 : 0), yy + 8, 5, 0, TAU); c.fill(); } });
    cell(14, function () { fill('#e8e8e8'); for (i = 0; i < 260; i++) { c.fillStyle = 'rgba(0,0,0,' + r() * 0.12 + ')'; c.fillRect(r() * 128, r() * 128, 2, 1); } c.strokeStyle = 'rgba(255,255,255,0.55)'; c.setLineDash([4, 3]); c.strokeRect(6, 6, 116, 116); });
    cell(15, function () { // tattoo sleeve (ink band across mid arm)
      fill('#fff'); c.strokeStyle = 'rgba(30,40,70,0.75)'; c.lineWidth = 2.2;
      for (k = 0; k < 7; k++) { c.beginPath(); for (var xx = 0; xx <= 128; xx += 8) { var yy = 30 + k * 10 + Math.sin(xx * 0.18 + k) * 5; if (xx === 0) c.moveTo(xx, yy); else c.lineTo(xx, yy); } c.stroke(); }
      c.fillStyle = 'rgba(30,40,70,0.7)'; for (k = 0; k < 8; k++) { c.beginPath(); c.moveTo(k * 16, 100); c.lineTo(k * 16 + 8, 124); c.lineTo(k * 16 + 16, 100); c.closePath(); c.fill(); }
    });
  }

  // ---- geometry builder ----
  function mkM(o) { // 3x3 column-major-ish rotation from {rx,ry,rz} (X, then Z, then Y)
    if (!o || (!o.rx && !o.ry && !o.rz)) return null;
    setRot(o);
    var m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    rot(1, 0, 0); m[0] = RX; m[3] = RY; m[6] = RZ;
    rot(0, 1, 0); m[1] = RX; m[4] = RY; m[7] = RZ;
    rot(0, 0, 1); m[2] = RX; m[5] = RY; m[8] = RZ;
    return m;
  }
  function HB(lod) { this.lod = lod; this.P = []; this.N = []; this.C = []; this.U = []; this.BI = []; this.BW = []; this.I = []; this.n = 0; }
  // ring: {y, rx, rz, cx, cz, col, cell, v, b, b2, w2, a0, a1}
  HB.prototype.loft = function (rings, o) {
    o = o || {};
    var ns = o.seg || 12, R = rings.length, Q = ns + 1, i, j, nv = R * Q;
    if (R < 2) return this;
    var m = o.m || null, tx = o.tx || 0, ty = o.ty || 0, tz = o.tz || 0, p = o.p || 1;
    var P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), C = new Float32Array(nv * 3), U = new Float32Array(nv * 2), BI = new Uint16Array(nv * 2), BW = new Float32Array(nv);
    for (i = 0; i < R; i++) {
      var r = rings[i], cell = r.cell !== undefined ? r.cell : (o.cell || 0), v = r.v !== undefined ? r.v : i / (R - 1);
      var b0 = r.b !== undefined ? r.b : (o.bone || 0), b1 = r.b2 !== undefined ? r.b2 : b0, w1 = r.b2 !== undefined ? r.w2 : 0;
      var cx = r.cx || 0, cz = r.cz || 0, rp = r.p || p;
      for (j = 0; j < Q; j++) {
        var t = j / ns, a = r.a0 !== undefined ? r.a0 + (r.a1 - r.a0) * t : (o.a0 || 0) + TAU * t;
        var x = cx + r.rx * sgnpow(Math.sin(a), rp), y = r.y, z = cz + r.rz * sgnpow(Math.cos(a), rp);
        if (m) { var x2 = m[0] * x + m[1] * y + m[2] * z, y2 = m[3] * x + m[4] * y + m[5] * z, z2 = m[6] * x + m[7] * y + m[8] * z; x = x2; y = y2; z = z2; }
        var vi = i * Q + j;
        P[vi * 3] = x + tx; P[vi * 3 + 1] = y + ty; P[vi * 3 + 2] = z + tz;
        var col = o.cf ? o.cf(i, j, t, r) : r.col;
        if (col === undefined) col = o.col;
        var cc = rgbc(col);
        C[vi * 3] = cc[0]; C[vi * 3 + 1] = cc[1]; C[vi * 3 + 2] = cc[2];
        var uu = t, vv = v;
        if (o.uvf) { var uv = o.uvf(i, j, a, r); uu = uv[0]; vv = uv[1]; }
        U[vi * 2] = (cell % 4) * 0.25 + 0.004 + clamp(uu, 0, 1) * 0.242;
        U[vi * 2 + 1] = 1 - (Math.floor(cell / 4) + 1) * 0.25 + 0.004 + clamp(vv, 0, 1) * 0.242;
        BI[vi * 2] = b0; BI[vi * 2 + 1] = b1; BW[vi] = w1;
      }
    }
    var a, b, c, d, ux, uy, uz, vx, vy, vz, nx, ny, nz;
    for (i = 0; i < R - 1; i++) for (j = 0; j < ns; j++) {
      a = i * Q + j; b = a + 1; c = a + Q; d = c + 1;
      for (var tr = 0; tr < 2; tr++) {
        var A = tr ? b : a, B = tr ? d : b, Cc = tr ? c : c;
        ux = P[B * 3] - P[A * 3]; uy = P[B * 3 + 1] - P[A * 3 + 1]; uz = P[B * 3 + 2] - P[A * 3 + 2];
        vx = P[Cc * 3] - P[A * 3]; vy = P[Cc * 3 + 1] - P[A * 3 + 1]; vz = P[Cc * 3 + 2] - P[A * 3 + 2];
        nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
        N[A * 3] += nx; N[A * 3 + 1] += ny; N[A * 3 + 2] += nz; N[B * 3] += nx; N[B * 3 + 1] += ny; N[B * 3 + 2] += nz; N[Cc * 3] += nx; N[Cc * 3 + 1] += ny; N[Cc * 3 + 2] += nz;
      }
    }
        for (i = 0; i < R; i++) { // wrap seam (closed rings) and pole averaging
      var s0 = i * Q, s1 = i * Q + ns, sx = 0, sy = 0, sz = 0, flat = rings[i].rx < 1e-5 && rings[i].rz < 1e-5;
      if (rings[i].a0 === undefined) {
        N[s0 * 3] = N[s1 * 3] = N[s0 * 3] + N[s1 * 3]; N[s0 * 3 + 1] = N[s1 * 3 + 1] = N[s0 * 3 + 1] + N[s1 * 3 + 1]; N[s0 * 3 + 2] = N[s1 * 3 + 2] = N[s0 * 3 + 2] + N[s1 * 3 + 2];
      }
      if (flat) { for (j = 0; j < Q; j++) { sx += N[(s0 + j) * 3]; sy += N[(s0 + j) * 3 + 1]; sz += N[(s0 + j) * 3 + 2]; } for (j = 0; j < Q; j++) { N[(s0 + j) * 3] = sx; N[(s0 + j) * 3 + 1] = sy; N[(s0 + j) * 3 + 2] = sz; } }
    }
    var base = this.n;
    for (i = 0; i < nv; i++) {
      var l = Math.sqrt(N[i * 3] * N[i * 3] + N[i * 3 + 1] * N[i * 3 + 1] + N[i * 3 + 2] * N[i * 3 + 2]) || 1;
      this.P.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); this.N.push(N[i * 3] / l, N[i * 3 + 1] / l, N[i * 3 + 2] / l);
      this.C.push(C[i * 3], C[i * 3 + 1], C[i * 3 + 2]); this.U.push(U[i * 2], U[i * 2 + 1]);
      this.BI.push(BI[i * 2], BI[i * 2 + 1], BW[i]);
    }
    this.n += nv;
    for (i = 0; i < R - 1; i++) for (j = 0; j < ns; j++) {
      a = base + i * Q + j; b = a + 1; c = a + Q; d = c + 1;
      if (rings[i].rx < 1e-5 && rings[i].rz < 1e-5 && rings[i + 1].rx < 1e-5) continue;
      if (o.flip) this.I.push(a, c, b, b, c, d); else this.I.push(a, b, c, b, d, c);
    }
    return this;
  };
  // ellipsoid / rounded box (o.p<1) / partial cap (o.t0,o.t1 polar range)
  HB.prototype.ell = function (cx, cy, cz, rx, ry, rz, col, bone, o) {
    o = o || {};
    var nr = o.rings || [8, 5, 4][this.lod], t0 = o.t0 || 0, t1 = o.t1 === undefined ? Math.PI : o.t1, p = o.p || 1, rings = [], i;
    for (i = 0; i <= nr; i++) {
      var th = t1 - (t1 - t0) * i / nr, s = Math.sin(th), cc = Math.cos(th);
      rings.push({ y: ry * sgnpow(cc, p), rx: rx * (s < 0 ? 0 : (p === 1 ? s : Math.pow(s, p))), rz: rz * (s < 0 ? 0 : (p === 1 ? s : Math.pow(s, p))), col: o.cf ? undefined : col, cell: o.cell, v: i / nr, b: bone, b2: o.b2, w2: o.w2 });
    }
    return this.loft(rings, { seg: o.seg || [10, 7, 5][this.lod], m: mkM(o), tx: cx, ty: cy, tz: cz, cf: o.cf, col: col, p: p, flip: o.flip, cell: o.cell, a0: o.a0 });
  };
  // tapered tube between two points (round caps)
  HB.prototype.tube = function (x0, y0, z0, x1, y1, z1, r0, r1, col, bone, o) {
    o = o || {};
    var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-4;
    dx /= len; dy /= len; dz /= len;
    // basis with local Y = axis
    var ax = Math.abs(dy) < 0.9 ? 0 : 1, ay = Math.abs(dy) < 0.9 ? 1 : 0;
    var px = ay * dz - 0 * dy, py = 0 * dx - ax * dz, pz = ax * dy - ay * dx; // axis x helper
    var pl = Math.sqrt(px * px + py * py + pz * pz) || 1; px /= pl; py /= pl; pz /= pl;
    var qx = py * dz - pz * dy, qy = pz * dx - px * dz, qz = px * dy - py * dx;
    var m = [px, dx, qx, py, dy, qy, pz, dz, qz];
    var rings = [], k, n = o.rings || 3;
    rings.push({ y: -r0 * 0.9, rx: r0 * 0.1, rz: r0 * 0.1, col: col, b: bone });
    rings.push({ y: -r0 * 0.55, rx: r0 * 0.7, rz: r0 * 0.7, col: col, b: bone });
    for (k = 0; k <= n; k++) { var t = k / n; rings.push({ y: len * t, rx: lerp(r0, r1, t), rz: lerp(r0, r1, t), col: col, b: bone, b2: o.b2, w2: o.b2 !== undefined ? (o.w2fn ? o.w2fn(t) : o.w2) : undefined }); }
    rings.push({ y: len + r1 * 0.55, rx: r1 * 0.7, rz: r1 * 0.7, col: col, b: bone });
    rings.push({ y: len + r1 * 0.9, rx: r1 * 0.1, rz: r1 * 0.1, col: col, b: bone });
    return this.loft(rings, { seg: o.seg || [7, 5, 4][this.lod], m: m, tx: x0, ty: y0, tz: z0, cell: o.cell });
  };
  // flat-shaded box (w,h,d; tw/td top size; rotation via o)
  HB.prototype.box = function (x, y, z, w, h, d, hex, bone, o) {
    o = o || {};
    var tw = o.tw !== undefined ? o.tw : w, td = o.td !== undefined ? o.td : d, m = mkM(o), col = rgbc(hex), cell = o.cell || 0, i;
    var cx = [], cy = [], cz = [];
    for (i = 0; i < 8; i++) {
      var yb = (i >> 1) & 1, ww = yb ? tw : w, dd = yb ? td : d;
      var lx = ((i & 1) ? 0.5 : -0.5) * ww, ly = (yb ? 0.5 : -0.5) * h, lz = (((i >> 2) & 1) ? 0.5 : -0.5) * dd;
      if (m) { var a = m[0] * lx + m[1] * ly + m[2] * lz, b = m[3] * lx + m[4] * ly + m[5] * lz, c = m[6] * lx + m[7] * ly + m[8] * lz; lx = a; ly = b; lz = c; }
      cx.push(x + lx); cy.push(y + ly); cz.push(z + lz);
    }
    var u0 = (cell % 4) * 0.25 + 0.004, v0 = 1 - (Math.floor(cell / 4) + 1) * 0.25 + 0.004, us = [0, 1, 1, 0], vs = [0, 0, 1, 1];
    for (i = 0; i < 6; i++) {
      var f = FACES[i], A = f[0], B = f[1], C2 = f[2], D = f[3];
      var ux = cx[B] - cx[A], uy = cy[B] - cy[A], uz = cz[B] - cz[A], vx = cx[C2] - cx[A], vy = cy[C2] - cy[A], vz = cz[C2] - cz[A];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      var mx = (cx[A] + cx[C2]) / 2 - x, my = (cy[A] + cy[C2]) / 2 - y, mz = (cz[A] + cz[C2]) / 2 - z;
      var fl = nx * mx + ny * my + nz * mz < 0, nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      if (fl) { nx = -nx; ny = -ny; nz = -nz; }
      var base = this.n, idx = [A, B, C2, D];
      for (var q = 0; q < 4; q++) {
        this.P.push(cx[idx[q]], cy[idx[q]], cz[idx[q]]); this.N.push(nx / nl, ny / nl, nz / nl);
        this.C.push(col[0], col[1], col[2]); this.U.push(u0 + us[q] * 0.242, v0 + vs[q] * 0.242); this.BI.push(bone, bone, 0);
      }
      this.n += 4;
      if (fl) this.I.push(base, base + 2, base + 1, base, base + 3, base + 2); else this.I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return this;
  };
  HB.prototype.build = function () {
    var g = new THREE.BufferGeometry(), n = this.n, i;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    var si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (i = 0; i < n; i++) { si[i * 4] = this.BI[i * 3]; si[i * 4 + 1] = this.BI[i * 3 + 1]; var w1 = this.BI[i * 3 + 2]; sw[i * 4] = 1 - w1; sw[i * 4 + 1] = w1; }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.setIndex(n > 65000 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    g.computeBoundingSphere();
    return g;
  };
  var HMAT = null;
  function humanMat() {
    if (HMAT) return HMAT;
    var tex = atlasTexture();
    HMAT = new THREE.MeshLambertMaterial({ vertexColors: true, skinning: true, side: THREE.DoubleSide, map: tex || null });
    return HMAT;
  }

  // ---- the person ----
  var LEGT = [[0.04, 0.034, 0.04], [0.09, 0.040, 0.046], [0.20, 0.046, 0.05], [0.30, 0.057, 0.06], [0.36, 0.062, 0.065], [0.44, 0.057, 0.06], [0.50, 0.059, 0.064],
    [0.58, 0.072, 0.077], [0.72, 0.085, 0.09], [0.86, 0.093, 0.097], [0.97, 0.097, 0.10]];
  var ARMT = [[0.84, 0.030], [0.88, 0.033], [0.96, 0.040], [1.04, 0.046], [1.10, 0.048], [1.16, 0.047], [1.24, 0.051], [1.34, 0.057], [1.42, 0.063], [1.46, 0.059], [1.49, 0.040], [1.505, 0.012]];
  function humanGeo(L, lod) {
    lod = lod || 0;
    var g = new HB(lod), rng = mkRng(L.seed || 1234567), fem = L.sex === 'f', sk = L.skin, bw = L.bw || 1, hair = L.hairCol, i, s, k;
    var D = lod === 0, M = lod <= 1;
    var SGL = [12, 8, 6][lod], SGT = [18, 11, 8][lod], SGH = [18, 11, 8][lod];
    var muscle = L.build === 'muscle', heavy = L.build === 'heavy', slim = L.build === 'slim';
    var shW = (fem ? 0.38 : 0.44) * bw * (muscle ? 1.1 : 1) * (L.shw || 1);
    var waistW = (fem ? 0.3 : 0.34) * bw * (heavy ? 1.16 : 1);
    var hipW = (fem ? 0.36 : 0.34) * bw * (heavy ? 1.1 : 1) * (L.hpw || 1);
    var sx = shW / 2 + 0.05, lx = Math.max(0.085, hipW * 0.29);
    var lt = (L.limb || 1) * (heavy ? 1.14 : (slim ? 0.9 : 1)) * (muscle ? 1.08 : 1);
    var bottom = L.bottom, swimB = bottom === 'trunks' || bottom === 'bikini', cloth = bottom === 'pants' || bottom === 'shorts' || bottom === 'trunks';
    var botTexCell = L.botTex === 'denim' ? CELL.denim : (L.botTex === 'pin' ? CELL.pin : (L.botTex === 'camo' ? CELL.camo : (L.botTex === 'knit' ? CELL.knit : 0)));
    var top = L.top, bare = top === 'none' || top === 'bikini';
    var topCell = { tee: (L.knit ? CELL.knit : 0), shirt: 0, polo: CELL.knit, hawaii: CELL.floral, camo: CELL.camo, stripe: CELL.navy, overalls: CELL.plaid, hoodie: CELL.knit, jacket: 0, suit: (L.pinstripe ? CELL.pin : 0), hivis: 0, police: 0, swat: 0, tank: CELL.knit, dress: (L.dots ? CELL.dots : 0) }[top] || 0;
    if (L.plaid && (top === 'shirt' || top === 'tee')) topCell = CELL.plaid;
    var sleeves = bare ? 'none' : L.sleeves;
    var cuffCol = shade(L.topCol, 0.82);

    // ---------------- legs ----------------
    function legRad(y) { var r = interp(LEGT, y); return [r[0] * lt * (fem && y > 0.55 ? 1.04 : 1), r[1] * lt]; }
    var legYs = D ? [0.075, 0.12, 0.2, 0.3, 0.38, 0.46, 0.5, 0.54, 0.62, 0.72, 0.82, 0.9, 0.96, 0.99] : (lod === 1 ? [0.075, 0.2, 0.36, 0.5, 0.62, 0.82, 0.99] : [0.075, 0.36, 0.5, 0.99]);
    var cutY = bottom === 'shorts' ? 0.6 : (bottom === 'trunks' ? 0.77 : null);
    if (cutY !== null) {
      legYs = legYs.filter(function (y) { return Math.abs(y - cutY) > 0.03; });
      legYs.push(cutY + 0.002, cutY - 0.002); legYs.sort(function (a, b) { return a - b; });
    }
    function legStyle(y) {
      if (bottom === 'pants') return { col: L.botCol, cell: botTexCell, inf: y < 0.1 ? 0.012 : 0.007 };
      if (cutY !== null && y > cutY) return { col: L.botCol, cell: botTexCell, inf: bottom === 'trunks' ? 0.008 : 0.016 };
      return { col: sk, cell: CELL.skin, inf: 0 };
    }
    for (s = -1; s <= 1; s += 2) {
      var x0 = s * lx, bt = s < 0 ? 2 : 4, bs = s < 0 ? 3 : 5, rs = [];
      for (i = 0; i < legYs.length; i++) {
        var y = legYs[i], rr = legRad(y), st = legStyle(y), b2, w2, b1;
        if (y > 0.6) { b1 = bt; b2 = 1; w2 = sstep(0.86, 1.0, y) * 0.85; }
        else if (y > 0.4) { b1 = bt; b2 = bs; w2 = 1 - sstep(0.4, 0.58, y); }
        else { b1 = bs; b2 = bs; w2 = 0; }
        rs.push({ y: y, rx: rr[0] + st.inf, rz: rr[1] + st.inf, cx: x0, col: st.col, cell: st.cell, b: b1, b2: b2, w2: w2 });
      }
      g.loft(rs, { seg: SGL });
      // feet / shoes
      var shoe = L.barefoot ? 'bare' : (L.boots ? 'boot' : (L.shoeType || 'sneaker'));
      var shc = L.shoeCol;
      if (shoe === 'bare') {
        g.ell(x0, 0.04, 0.045, 0.045, 0.038, 0.1, sk, bs, { p: 0.85 });
        if (D) for (k = -1; k <= 1; k++) g.ell(x0 + k * 0.02, 0.022, 0.14, 0.011, 0.012, 0.016, shade(sk, 0.95), bs, { rings: 3, seg: 5 });
      } else if (shoe === 'boot') {
        g.loft([{ y: 0.03, rx: 0.062, rz: 0.066, cx: x0, col: shc, cell: CELL.leather, b: bs }, { y: 0.12, rx: 0.064, rz: 0.068, cx: x0, col: shc, cell: CELL.leather, b: bs }, { y: 0.22, rx: 0.066, rz: 0.07, cx: x0, col: shc, cell: CELL.leather, b: bs }, { y: 0.265, rx: 0.07, rz: 0.074, cx: x0, col: shade(shc, 0.8), cell: CELL.leather, b: bs }, { y: 0.268, rx: 0.045, rz: 0.05, cx: x0, col: shade(shc, 0.4), b: bs }], { seg: SGL });
        g.ell(x0, 0.055, 0.06, 0.054, 0.05, 0.13, shc, bs, { p: 0.8, cell: CELL.leather });
        g.ell(x0, 0.014, 0.05, 0.058, 0.02, 0.14, 0x1a1a1a, bs, { p: 0.5 });
      } else if (shoe === 'dress') {
        g.ell(x0, 0.055, 0.045, 0.046, 0.042, 0.125, shc, bs, { p: 0.8, cell: CELL.leather });
        g.ell(x0, 0.014, 0.045, 0.05, 0.016, 0.13, 0x151515, bs, { p: 0.5 });
        if (D) g.ell(x0, 0.075, -0.03, 0.044, 0.014, 0.04, shade(shc, 0.7), bs, { rings: 4, seg: 6 });
      } else if (shoe === 'heel') {
        g.ell(x0, 0.075, 0.05, 0.04, 0.05, 0.11, shc, bs, { p: 0.8, rx: -0.25 });
        g.tube(x0, 0.045, -0.05, x0, 0.0, -0.05, 0.012, 0.01, shc, bs);
      } else if (shoe === 'sandal') {
        g.ell(x0, 0.03, 0.045, 0.047, 0.03, 0.108, sk, bs, { p: 0.85 });
        g.ell(x0, 0.01, 0.04, 0.05, 0.01, 0.115, shc, bs, { p: 0.5 });
        if (D) { g.box(x0, 0.045, 0.06, 0.09, 0.012, 0.025, shc, bs); }
      } else { // sneaker
        g.ell(x0, 0.062, 0.035, 0.05, 0.048, 0.118, shc, bs, { p: 0.8 });
        g.ell(x0, 0.016, 0.04, 0.054, 0.02, 0.126, L.soleCol || 0xf4f4f4, bs, { p: 0.5 });
        if (M) g.ell(x0, 0.04, 0.115, 0.043, 0.033, 0.04, shade(shc, 1.18), bs, { rings: 4, seg: 7 });
        if (D) {
          g.ell(x0, 0.098, 0.0, 0.034, 0.03, 0.04, shade(shc, 0.8), bs, { rings: 4, seg: 7 });
          for (k = 0; k < 3; k++) g.box(x0, 0.085 + k * 0.001, 0.045 + k * 0.025, 0.07, 0.006, 0.006, 0xeeeeee, bs, { rx: -0.6 });
          g.box(x0 + s * 0.052, 0.06, 0.02, 0.006, 0.03, 0.08, 0xdddddd, bs);
        }
      }
      if (L.knee && M) g.ell(x0, 0.46, 0.06, 0.06, 0.07, 0.045, 0x111111, bs, { rings: 4, seg: 7 }); // swat knee pad
    }

    // ---------------- pelvis & skirt ----------------
    var pelCol = (cloth || bottom === 'skirt' || bottom === 'bikini') ? L.botCol : sk;
    var pelCell = (bottom === 'pants' || bottom === 'shorts') ? botTexCell : (pelCol === sk ? CELL.skin : 0);
    var pw = hipW * 0.5, pzz = 0.108 + (heavy ? 0.02 : 0);
    g.loft([{ y: 0.80, rx: pw * 0.8, rz: pzz * 0.85, col: pelCol, cell: pelCell, b: 1 }, { y: 0.86, rx: pw * 1.02, rz: pzz, col: pelCol, cell: pelCell, b: 1 }, { y: 0.93, rx: pw * 1.04, rz: pzz + 0.006, col: pelCol, cell: pelCell, b: 1 },
      { y: 1.0, rx: waistW * 0.5 + 0.004, rz: pzz, col: pelCol, cell: pelCell, b: 1, b2: 6, w2: 0.6 }, { y: 1.04, rx: waistW * 0.5 - 0.004, rz: pzz - 0.01, col: pelCol, cell: pelCell, b: 6 }], { seg: SGT });
    if (bottom === 'skirt' || L.top === 'dress') {
      var skHem = L.top === 'dress' ? 0.55 : 0.64, flare = L.top === 'dress' ? 1.55 : 1.4;
      var skc = L.top === 'dress' ? L.topCol : L.botCol;
      g.loft([{ y: skHem, rx: pw * 1.1 * flare, rz: pzz * 1.9, col: skc, cell: L.top === 'dress' ? topCell : 0, b: 1 }, { y: skHem + 0.012, rx: pw * 1.08 * flare, rz: pzz * 1.86, col: shade(skc, 0.88), cell: 0, b: 1 },
        { y: (skHem + 1.0) / 2, rx: pw * (1 + 0.14 * flare), rz: pzz * 1.45, col: skc, cell: L.top === 'dress' ? topCell : 0, b: 1 }, { y: 0.97, rx: pw * 1.06 + 0.012, rz: pzz + 0.016, col: skc, cell: L.top === 'dress' ? topCell : 0, b: 1, b2: 6, w2: 0.5 }], { seg: SGT });
    }
    if (L.belt && M) {
      g.loft([{ y: 1.035, rx: waistW * 0.5 + 0.012, rz: pzz + 0.008, col: L.belt, cell: CELL.leather, b: 6 }, { y: 1.075, rx: waistW * 0.5 + 0.012, rz: pzz + 0.006, col: L.belt, cell: CELL.leather, b: 6 }], { seg: SGT });
      if (D) g.box(0, 1.055, pzz + 0.014, 0.045, 0.034, 0.008, 0xd9b84a, 6);
    }

    // ---------------- torso ----------------
    function torsoRad(y) {
      var t = interp([[0.90, hipW * 0.5 + 0.004, pzz], [1.00, waistW * 0.5, 0.104], [1.12, waistW * 0.5 * 1.03 + 0.004, 0.106], [1.24, shW * 0.44, 0.114], [1.34, shW * 0.485, 0.118], [1.42, shW * 0.5, 0.104],
        [1.46, shW * 0.40, 0.08], [1.49, shW * 0.19, 0.062], [1.51, 0.058, 0.054]], y);
      if (heavy && y < 1.25) { t[0] += 0.018 * (1 - Math.abs(y - 1.08) / 0.2 > 0 ? 1 : 0); t[1] += 0.032 * clamp(1 - Math.abs(y - 1.08) / 0.2, 0, 1) + 0.01; }
      if (fem && y > 1.2 && y < 1.4) t[1] += 0.004;
      return t;
    }
    var tys = D ? [0.9, 0.97, 1.04, 1.12, 1.2, 1.28, 1.35, 1.41, 1.455, 1.485, 1.505] : (lod === 1 ? [0.9, 1.04, 1.2, 1.35, 1.44, 1.5] : [0.9, 1.2, 1.44, 1.5]);
    var tankCut = top === 'tank' || top === 'bikini';
    var tr = [];
    for (i = 0; i < tys.length; i++) {
      y = tys[i];
      var trr = torsoRad(y), skinHere = bare || (tankCut && y > 1.395);
      var col = skinHere ? sk : (top === 'dress' || top === 'suit' && false ? L.topCol : L.topCol);
      tr.push({ y: y, rx: trr[0] + (skinHere ? 0.0 : 0.009), rz: trr[1] + (skinHere ? 0.0 : 0.009), col: col, cell: skinHere ? CELL.skin : topCell, b: 6, b2: 1, w2: 1 - sstep(0.96, 1.14, y) });
    }
    if (top === 'overalls' || top === 'hoodie') { /* shirt/body layer below */ }
    g.loft(tr, { seg: SGT });
    if (fem && M) {
      var bc = (top === 'bikini') ? L.swimCol : (bare ? sk : L.topCol);
      for (s = -1; s <= 1; s += 2) g.ell(s * 0.058, 1.322, 0.083, 0.062, 0.056, 0.058, bc, 6, { cell: bare ? CELL.skin : topCell, rx: -0.2 });
    }
    if (heavy && M && !bare) g.ell(0, 1.1, 0.075, waistW * 0.46, 0.15, 0.085, L.topCol, 6, { cell: topCell, b2: 1, w2: 0.5 });
    if (muscle && M && !bare && top !== 'tank') { for (s = -1; s <= 1; s += 2) g.ell(s * 0.065, 1.33, 0.09, 0.07, 0.055, 0.04, L.topCol, 6, { cell: topCell }); }
    // neck
    g.loft([{ y: 1.44, rx: 0.056, rz: 0.058, col: sk, cell: CELL.skin, b: 6 }, { y: 1.5, rx: 0.05, rz: 0.053, cz: 0.004, col: sk, cell: CELL.skin, b: 6, b2: 7, w2: 0.4 }, { y: 1.56, rx: 0.047, rz: 0.05, cz: 0.012, col: sk, cell: CELL.skin, b: 7 }, { y: 1.6, rx: 0.045, rz: 0.05, cz: 0.014, col: sk, cell: CELL.skin, b: 7 }], { seg: SGH });

    // upper-body garments / details
    var fz = 0.126;
    function shell(y0, y1, inf, col, cell, openCol, openFn, extra) {
      var ys = D ? [] : [], j, n = D ? 8 : 5, rr2 = [];
      for (j = 0; j <= n; j++) {
        var yy = y0 + (y1 - y0) * j / n, tt = torsoRad(yy);
        rr2.push({ y: yy, rx: tt[0] + inf, rz: tt[1] + inf, col: col, cell: cell, b: 6, b2: 1, w2: 1 - sstep(0.96, 1.14, yy) });
      }
      var cf = openCol !== undefined ? function (ii, jj, t, r) { var a = (t - 0.5) * TAU; // ring angle param: front at a=0 only if a0 = -PI
        var op = openFn(r.y); return Math.abs(a) < op ? openCol : r.col; } : null;
      return g.loft(rr2, { seg: SGT + 2, cf: cf, a0: -Math.PI });
    }
    switch (top) {
      case 'suit': {
        var jc = L.topCol, openC = 0xf4f4f4;
        shell(0.84, 1.485, 0.016, jc, L.pinstripe ? CELL.pin : 0, openC, function (yy) { return yy > 1.3 ? 0.32 + (yy - 1.3) * 1.4 : Math.max(0.07, 0.32 - (1.3 - yy) * 0.5); });
        if (M) {
          g.box(0, 1.33, fz + 0.012, 0.04, 0.27, 0.006, L.topCol2, 6, { tw: 0.058, rx: 0.0 }); // tie
          g.box(0, 1.465, fz - 0.02, 0.05, 0.03, 0.012, L.topCol2, 6);
          for (s = -1; s <= 1; s += 2) g.box(s * 0.065, 1.4, fz + 0.012, 0.05, 0.16, 0.01, shade(jc, 0.78), 6, { rz: -s * 0.4, tw: 0.04 });
          g.ell(0.095, 1.28, fz + 0.002, 0.026, 0.006, 0.006, 0xeeeeee, 6, { rings: 3, seg: 5 }); // pocket square
        }
        break;
      }
      case 'jacket': {
        shell(0.86, 1.485, 0.018, L.topCol2 || shade(L.topCol, 0.6), 0, L.topCol, function (yy) { return 0.14 + (yy > 1.3 ? (yy - 1.3) * 1.6 : 0); });
        break;
      }
      case 'hoodie': {
        shell(0.88, 1.49, 0.014, L.topCol, CELL.knit);
        if (M) {
          g.ell(0, 1.5, -0.1, 0.1, 0.06, 0.075, L.topCol, 6, { cell: CELL.knit, rx: 0.3 }); // hood bunched at back
          g.ell(0, 1.105, fz + 0.002, 0.11, 0.07, 0.03, shade(L.topCol, 0.85), 6, { p: 0.6, cell: CELL.knit }); // kangaroo pocket
          g.tube(-0.035, 1.46, fz + 0.01, -0.04, 1.28, fz + 0.016, 0.006, 0.006, 0xeeeeee, 6); g.tube(0.035, 1.46, fz + 0.01, 0.04, 1.28, fz + 0.016, 0.006, 0.006, 0xeeeeee, 6);
        }
        break;
      }
      case 'police': {
        if (M) {
          g.box(0, 1.33, fz + 0.012, 0.036, 0.26, 0.006, 0x0a0a0a, 6, { tw: 0.05 }); // tie
          for (s = -1; s <= 1; s += 2) { g.box(s * 0.13, 1.405, 0.0, 0.07, 0.014, 0.1, 0xd9b84a, 6, { rz: s * -0.15 }); g.ell(s * 0.205, 1.31, 0.0, 0.016, 0.038, 0.045, 0xd8d8d8, 6, { rings: 3, seg: 5 }); } // epaulettes / shoulder patch
          g.ell(-0.085, 1.345, fz + 0.012, 0.03, 0.036, 0.007, 0xd9b84a, 6, { p: 0.7, cell: CELL.star, rings: 5, seg: 8 }); // badge
          g.box(0.075, 1.35, fz + 0.01, 0.045, 0.012, 0.006, 0xf0d060, 6); // name tag
          g.box(0.0, 1.5, fz - 0.05, 0.14, 0.025, 0.13, L.topCol, 6, { tw: 0.17 }); // collar
          g.box(0.16, 1.4, 0.04, 0.05, 0.1, 0.05, 0x0a0a0a, 6, { rz: -0.1 }); // radio mic on shoulder
        }
        break;
      }
      case 'swat': {
        shell(0.92, 1.47, 0.028, 0x1c2128, CELL.knit);
        if (M) {
          g.box(0, 1.3, fz + 0.04, 0.3, 0.12, 0.016, 0x2a3038, 6, { tw: 0.27 }); // plate
          for (k = -1; k <= 1; k += 2) { g.box(k * 0.07, 1.11, fz + 0.03, 0.08, 0.11, 0.04, 0x15191e, 6); g.box(k * 0.17, 1.2, fz - 0.02, 0.06, 0.09, 0.05, 0x15191e, 6); }
          g.box(0, 1.28, -fz - 0.045, 0.24, 0.1, 0.012, 0x0b0b0b, 6, { cell: CELL.police }); // POLICE back patch
          g.box(0, 1.37, fz + 0.045, 0.14, 0.05, 0.012, 0x0b0b0b, 6, { cell: CELL.police });
        }
        break;
      }
      case 'hivis': {
        shell(0.9, 1.46, 0.022, L.vestCol, 0, undefined);
        if (M) { for (k = 0; k < 2; k++) { var by = 1.12 + k * 0.2, bt2 = torsoRad(by); g.loft([{ y: by - 0.022, rx: bt2[0] + 0.0235, rz: bt2[1] + 0.0235, col: 0xd9dde0, b: 6, b2: 1, w2: 1 - sstep(0.96, 1.14, by) }, { y: by + 0.022, rx: bt2[0] + 0.0235, rz: bt2[1] + 0.0235, col: 0xd9dde0, b: 6, b2: 1, w2: 1 - sstep(0.96, 1.14, by) }], { seg: SGT }); } }
        break;
      }
      case 'polo': case 'shirt':
        if (M) {
          g.ell(0, 1.485, 0.0, 0.082, 0.026, 0.078, L.top === 'polo' ? L.topCol2 : L.topCol, 6, { cell: top === 'polo' ? CELL.knit : 0, rx: 0 }); // collar
          if (D) { for (k = 0; k < 4; k++) g.ell(0, 1.43 - k * 0.07, fz + 0.002, 0.007, 0.007, 0.004, 0xeeeeee, 6, { rings: 3, seg: 5 }); g.box(0, 1.3, fz + 0.004, 0.026, 0.3, 0.004, shade(L.topCol, 0.82), 6); }
        }
        break;
      case 'hawaii':
        if (M) { g.box(0, 1.47, fz - 0.03, 0.2, 0.03, 0.06, L.topCol2, 6, { rx: 0.4 }); g.box(0, 1.3, fz + 0.004, 0.026, 0.3, 0.004, shade(L.topCol, 0.7), 6); }
        break;
      case 'overalls':
        if (M) {
          g.ell(0, 1.17, fz - 0.006, waistW * 0.4, 0.17, 0.02, L.botCol, 6, { p: 0.5, cell: CELL.denim });
          for (s = -1; s <= 1; s += 2) { g.tube(s * 0.075, 1.3, fz + 0.002, s * 0.075, 1.47, 0.03, 0.017, 0.017, L.botCol, 6, { cell: CELL.denim }); g.tube(s * 0.075, 1.47, 0.03, s * 0.075, 1.4, -0.11, 0.017, 0.017, L.botCol, 6, { cell: CELL.denim }); g.ell(s * 0.075, 1.3, fz + 0.012, 0.012, 0.012, 0.006, 0xd9b84a, 6, { rings: 3, seg: 5 }); }
          g.ell(0, 1.2, fz + 0.012, 0.045, 0.035, 0.008, shade(L.botCol, 0.85), 6, { p: 0.5, cell: CELL.denim });
        }
        break;
      case 'bikini':
        if (M) for (s = -1; s <= 1; s += 2) g.tube(s * 0.02, 1.4, 0.09, s * 0.07, 1.495, 0.0, 0.004, 0.004, L.swimCol, 6);
        break;
      case 'tank':
        if (M) for (s = -1; s <= 1; s += 2) g.tube(s * 0.075, 1.38, 0.09, s * 0.075, 1.49, 0.02, 0.022, 0.02, L.topCol, 6, { cell: CELL.knit });
        break;
      case 'tee':
        if (M) g.loft([{ y: 1.48, rx: 0.062, rz: 0.062, cz: 0.002, col: shade(L.topCol, 0.85), b: 6 }, { y: 1.505, rx: 0.056, rz: 0.058, cz: 0.004, col: shade(L.topCol, 0.85), b: 6 }], { seg: 10 });
        break;
    }
    if (L.print && M && !bare) { g.ell(0, 1.3, fz + 0.001 + (top === 'hoodie' ? 0.014 : 0), 0.06, 0.05, 0.004, L.print, 6, { p: 0.6, cell: L.printCell || CELL.star, rx: 0 }); }
    if (L.apron && M) {
      g.ell(0, 1.16, fz + 0.012, waistW * 0.42, 0.25, 0.012, 0xf4f4f4, 6, { p: 0.4, cell: CELL.knit });
      g.tube(-0.06, 1.38, fz + 0.016, -0.05, 1.5, 0.02, 0.008, 0.008, 0xf0f0f0, 6); g.tube(0.06, 1.38, fz + 0.016, 0.05, 1.5, 0.02, 0.008, 0.008, 0xf0f0f0, 6);
      g.ell(0, 1.0, fz + 0.022, 0.1, 0.05, 0.008, 0xe8e8e8, 6, { p: 0.4 });
    }
    if (L.chain && M) { g.tube(-0.06, 1.485, fz - 0.02, 0.0, 1.405, fz + 0.012, 0.005, 0.005, 0xd9b84a, 6); g.tube(0.06, 1.485, fz - 0.02, 0.0, 1.405, fz + 0.012, 0.005, 0.005, 0xd9b84a, 6); g.ell(0, 1.395, fz + 0.016, 0.014, 0.016, 0.006, 0xd9b84a, 6, { rings: 4, seg: 6 }); }
    if (L.camera && M) {
      g.tube(-0.08, 1.47, fz - 0.02, 0.0, 1.2, fz + 0.04, 0.007, 0.007, 0x151515, 6); g.tube(0.08, 1.47, fz - 0.02, 0.0, 1.2, fz + 0.04, 0.007, 0.007, 0x151515, 6);
      g.box(0, 1.19, fz + 0.06, 0.13, 0.08, 0.06, 0x1d1d1d, 6, { cell: CELL.leather }); g.tube(0, 1.19, fz + 0.09, 0, 1.19, fz + 0.14, 0.028, 0.032, 0x2a2a2a, 6); g.ell(0, 1.19, fz + 0.145, 0.026, 0.004, 0.026, 0x1a2a40, 6, { rx: 1.5708, rings: 4, seg: 8 });
    }
    if (L.backpack && M) {
      g.ell(0, 1.25, -0.185, 0.15, 0.2, 0.085, L.backpack, 6, { p: 0.45, cell: CELL.knit });
      g.ell(0, 1.17, -0.255, 0.1, 0.09, 0.025, shade(L.backpack, 0.8), 6, { p: 0.45 });
      for (s = -1; s <= 1; s += 2) g.tube(s * 0.1, 1.42, -0.1, s * 0.115, 1.2, fz + 0.002, 0.016, 0.016, shade(L.backpack, 0.62), 6);
    }
    if (L.sidebag && M) {
      g.ell(-(hipW / 2 + 0.07), 0.98, 0.02, 0.05, 0.11, 0.12, L.sidebag, 1, { p: 0.5, cell: CELL.leather });
      g.tube(0.12, 1.45, -0.02, -(hipW / 2 + 0.06), 1.06, 0.02, 0.012, 0.012, shade(L.sidebag, 0.75), 6);
    }
    if (L.scarf && M) { g.loft([{ y: 1.47, rx: 0.085, rz: 0.085, col: L.scarf, cell: CELL.knit, b: 6 }, { y: 1.52, rx: 0.075, rz: 0.075, cz: 0.01, col: L.scarf, cell: CELL.knit, b: 6, b2: 7, w2: 0.4 }], { seg: 10 }); g.tube(0.03, 1.46, fz, 0.06, 1.2, fz + 0.01, 0.025, 0.03, L.scarf, 6, { cell: CELL.knit }); }
    if (L.duty && M) { // police / swat belt, holster, pouches
      g.loft([{ y: 1.03, rx: waistW * 0.5 + 0.016, rz: pzz + 0.012, col: 0x0b0b0b, cell: CELL.leather, b: 6 }, { y: 1.085, rx: waistW * 0.5 + 0.016, rz: pzz + 0.01, col: 0x0b0b0b, cell: CELL.leather, b: 6 }], { seg: SGT });
      if (D) {
        g.box(0, 1.055, pzz + 0.02, 0.05, 0.036, 0.008, 0xd9b84a, 6);
        g.box(waistW / 2 + 0.035, 0.97, 0.02, 0.05, 0.17, 0.1, 0x0a0a0a, 1, { cell: CELL.leather });
        g.box(-0.1, 1.05, pzz + 0.03, 0.05, 0.07, 0.04, 0x0a0a0a, 6); g.box(0.0, 1.05, pzz + 0.036, 0.05, 0.07, 0.04, 0x0a0a0a, 6);
        g.box(-waistW / 2 - 0.035, 1.02, 0.0, 0.04, 0.12, 0.07, 0x111111, 1);
      }
    }
    if (L.vestPatch && M) { g.box(0, 1.29, -fz - 0.012, 0.22, 0.1, 0.01, 0x0b0b0b, 6, { cell: CELL.police }); }

    // ---------------- arms & hands ----------------
    var tcol = L.topCol, handCol = L.gloves || sk, handCell = L.gloves ? CELL.leather : CELL.skin;
    var cutA = sleeves === 'short' ? 1.255 : (sleeves === 'long' ? 0.875 : null);
    var armYs = D ? [0.842, 0.862, 0.89, 0.96, 1.04, 1.1, 1.16, 1.22, 1.26, 1.32, 1.38, 1.43, 1.465, 1.49, 1.505] : (lod === 1 ? [0.842, 0.89, 1.04, 1.16, 1.26, 1.38, 1.46, 1.505] : [0.842, 1.04, 1.26, 1.44, 1.505]);
    if (cutA !== null) { armYs = armYs.filter(function (yy) { return Math.abs(yy - cutA) > 0.02; }); armYs.push(cutA + 0.002, cutA - 0.002); armYs.sort(function (a, b) { return a - b; }); }
    var jacketArm = top === 'suit' || top === 'jacket' || top === 'swat' || top === 'hoodie' || top === 'hivis' && sleeves === 'long';
    var armCol = top === 'suit' ? L.topCol : (top === 'jacket' ? (L.topCol2 || shade(L.topCol, 0.6)) : (top === 'swat' ? 0x1c2128 : L.topCol));
    for (s = -1; s <= 1; s += 2) {
      var ax = s * sx, ua = s < 0 ? 8 : 10, fa = s < 0 ? 9 : 11, hb = s < 0 ? 13 : 14, ar = [];
      for (i = 0; i < armYs.length; i++) {
        y = armYs[i];
        var rr3 = interp(ARMT, y)[0] * lt * (muscle && y > 1.2 ? 1.12 : 1), clothed = cutA !== null && (sleeves === 'long' ? y > cutA : y > cutA), inf = clothed ? (jacketArm ? 0.012 : 0.008) : 0;
        if (sleeves === 'long' && y < 0.9 && y > cutA - 0.03) inf = 0.012; // cuff flare
        var bb1, bb2, ww2;
        if (y > 1.4) { bb1 = ua; bb2 = 6; ww2 = 0.4 * sstep(1.4, 1.49, y); }
        else if (y > 1.06) { bb1 = ua; bb2 = fa; ww2 = 1 - sstep(1.06, 1.22, y); }
        else if (y > 0.9) { bb1 = fa; bb2 = fa; ww2 = 0; }
        else { bb1 = fa; bb2 = hb; ww2 = 1 - sstep(0.84, 0.92, y); }
        var acol = clothed ? armCol : sk, acell = clothed ? (top === 'hawaii' ? CELL.floral : (top === 'camo' ? CELL.camo : (top === 'overalls' ? CELL.plaid : (top === 'stripe' ? CELL.navy : (jacketArm ? 0 : topCell))))) : (L.tattoo ? CELL.tattoo : CELL.skin);
        if (clothed && top === 'stripe') acol = 0xffffff;
        if (clothed && top === 'tee' && y > 1.43) acell = topCell;
        if (clothed && y < cutA + 0.06 && sleeves === 'short' && y > cutA) acol = shade(acol, 0.9); // hem shading
        ar.push({ y: y, rx: rr3 + inf, rz: rr3 * 0.98 + inf, cx: ax, col: acol, cell: acell, b: bb1, b2: bb2, w2: ww2 });
      }
      g.loft(ar, { seg: SGL });
      if (L.watch && s < 0 && D) { g.loft([{ y: 0.905, rx: 0.037, rz: 0.037, cx: ax, col: L.watch, b: fa }, { y: 0.935, rx: 0.037, rz: 0.037, cx: ax, col: L.watch, b: fa }], { seg: 10 }); g.ell(ax, 0.92, 0.0, 0.028, 0.02, 0.012, shade(L.watch, 0.6), fa, { p: 0.6, rx: 0, rings: 4, seg: 7, tz: 0 }); }
      // hand
      if (D) {
        g.ell(ax, 0.795, 0.004, 0.034, 0.05, 0.021, handCol, hb, { p: 0.85, cell: handCell, rings: 6, seg: 8 });
        var ix = -s; // thumb inner side
        g.tube(ax + ix * 0.026, 0.82, 0.01, ax + ix * 0.04, 0.755, 0.032, 0.011, 0.0085, handCol, hb, { rings: 2, seg: 5 });
        var fl = [0.066, 0.078, 0.074, 0.058];
        for (k = 0; k < 4; k++) {
          var fx = ax + ix * (0.0245 - k * 0.0165);
          g.tube(fx, 0.765, 0.006, fx, 0.765 - fl[k] * 0.92, 0.006 + fl[k] * 0.32, 0.0095, 0.0075, handCol, hb, { rings: 2, seg: 5 });
        }
      } else if (M) g.ell(ax, 0.77, 0.012, 0.034, 0.075, 0.026, handCol, hb, { p: 0.85, rings: 4, seg: 6 });
      else g.ell(ax, 0.77, 0.012, 0.034, 0.075, 0.026, handCol, hb, { rings: 3, seg: 5 });
      if (L.ring && s < 0 && D) g.loft([{ y: 0.745, rx: 0.011, rz: 0.011, cx: ax + 0.013, cz: 0.006, col: 0xd9b84a, b: hb }, { y: 0.752, rx: 0.011, rz: 0.011, cx: ax + 0.013, cz: 0.006, col: 0xd9b84a, b: hb }], { seg: 6 });
    }
    // held props (bone 12) and cigarette (bone 16)
    if (L.prop === 'gun') {
      g.box(sx, 0.79, 0.1, 0.042, 0.06, 0.2, 0x181818, 12); g.box(sx, 0.78, 0.2, 0.02, 0.025, 0.06, 0x101010, 12);
      g.box(sx, 0.735, 0.045, 0.04, 0.09, 0.046, 0x151515, 12, { rx: 0.2 });
    } else {
      g.box(sx, 0.83, 0.075, 0.07, 0.136, 0.014, 0x15181c, 12, { cell: CELL.leather });
      g.box(sx, 0.83, 0.083, 0.06, 0.118, 0.003, 0x6ec6ff, 12);
    }
    g.tube(sx - 0.012, 0.75, 0.03, sx - 0.012, 0.745, 0.085, 0.0042, 0.0042, 0xf4f4f4, 16, { rings: 1, seg: 5 });
    g.ell(sx - 0.012, 0.745, 0.092, 0.0045, 0.0045, 0.004, 0xff6a2a, 16, { rings: 3, seg: 5 });

    // ---------------- head & face ----------------
    var hr = [{ y: HY0, rx: 0, rz: 0, cz: 0.063, col: sk, cell: CELL.face, v: 0, b: 7 }];
    for (i = 0; i < HEAD.length; i++) { var hh = HEAD[i]; hr.push({ y: hh[0], rx: hh[1], rz: hh[2], cz: hh[3], col: sk, cell: CELL.face, v: (hh[0] - HY0) / (HY1 - HY0), b: 7 }); }
    hr.push({ y: HY1, rx: 0, rz: 0, cz: -0.014, col: sk, cell: CELL.face, v: 1, b: 7 });
    g.loft(hr, { seg: SGH, a0: -Math.PI, uvf: function (ii, jj, a, r) { return [clamp(0.5 + a / Math.PI, 0, 1), r.v]; } });
    var hs = L.hairStyle, covered = L.hat === 'helmet' || L.hat === 'beanie' || L.hat === 'hard' || L.hat === 'scarf';
    var browC = shade(L.elder ? 0x888888 : hair, 0.8);
    // ears
    var eh = headAt(1.665);
    if (M) for (s = -1; s <= 1; s += 2) g.ell(s * (eh[0] - 0.003), 1.664, eh[2] - 0.004, 0.009, 0.027, 0.017, sk, 7, { rz: -s * 0.15, rings: 5, seg: 6 });
    // eyes
    for (s = -1; s <= 1; s += 2) {
      var ex = s * 0.044, ey = 1.69, ez = headZ(ex, ey);
      if (M) {
        g.ell(ex, ey, ez - 0.004, 0.0165, 0.0125, 0.0115, 0xf3f1ee, 7, { rings: D ? 6 : 4, seg: D ? 9 : 6, ry: s * 0.3 });
        g.ell(ex, ey, ez + 0.0035, 0.0088, 0.0058, 0.0088, L.eyeCol, 7, { rings: D ? 5 : 3, seg: D ? 8 : 5, rx: 1.5708 });
        if (D) {
          g.ell(ex, ey, ez + 0.0068, 0.0042, 0.0028, 0.0042, 0x050505, 7, { rings: 3, seg: 6, rx: 1.5708 });
          g.ell(ex + 0.003, ey + 0.003, ez + 0.0085, 0.0018, 0.0012, 0.0018, 0xffffff, 7, { rings: 2, seg: 4, rx: 1.5708 });
          // upper lid (skin) + lower lid line
          g.ell(ex, ey + 0.0015, ez - 0.0035, 0.0182, 0.0135, 0.0128, shade(sk, 0.97), 7, { t0: 0, t1: 1.1, rx: 0.95 + (L.eyeDroop || 0) * 0.2, rings: 4, seg: 9 });
          g.ell(ex, ey - 0.0125, ez - 0.002, 0.0148, 0.0028, 0.0085, shade(sk, 0.9), 7, { rings: 3, seg: 7 });
          g.ell(s * 0.045, 1.722 + (L.brow || 0) * 0.002, headZ(s * 0.045, 1.722) + 0.001, fem ? 0.024 : 0.027, fem ? 0.0042 : 0.0062, 0.0072, browC, 7, { rz: s * (fem ? -0.2 : 0.07) + (L.browTilt || 0) * s, rings: 4, seg: 7 });
          if (fem) g.ell(ex, ey + 0.0105, ez + 0.0035, 0.0185, 0.0025, 0.006, 0x151515, 7, { rz: s * -0.14, rings: 3, seg: 7 });
        }
      }
    }
    if (M) { // nose
      g.ell(0, 1.672, headZ(0, 1.672) + 0.002, 0.0115, 0.03, 0.0125, sk, 7, { rx: 0.32, rings: D ? 5 : 3, seg: D ? 8 : 5 });
      g.ell(0, 1.647, headZ(0, 1.647) + 0.0105, 0.0138, 0.0125, 0.0145, shade(sk, 0.97), 7, { rings: D ? 5 : 3, seg: D ? 8 : 5 });
      if (D) for (s = -1; s <= 1; s += 2) g.ell(s * 0.0115, 1.644, headZ(0.0115, 1.644) + 0.006, 0.0085, 0.009, 0.009, shade(sk, 0.95), 7, { rings: 4, seg: 6 });
      // mouth
      var smile = L.mouth === 'smile' ? 0.0045 : (L.mouth === 'frown' ? -0.003 : 0);
      g.ell(0, 1.5975, headZ(0, 1.5975) + 0.0012, 0.0265, 0.0064, 0.0095, L.lip, 7, { rings: D ? 4 : 3, seg: D ? 9 : 6, rz: 0 });
      g.ell(0, 1.5825, headZ(0, 1.5825) + 0.0006, 0.0225, 0.0088, 0.0095, shade(L.lip, 1.04), 7, { rings: D ? 4 : 3, seg: D ? 9 : 6 });
      if (D && smile) for (s = -1; s <= 1; s += 2) g.ell(s * 0.027, 1.591 + smile, headZ(0.027, 1.591) + 0.002, 0.005, 0.004, 0.005, shade(sk, 0.93), 7, { rings: 3, seg: 5 });
      if (D && L.mouth === 'smile') g.box(0, 1.59, headZ(0, 1.59) + 0.0005, 0.036, 0.004, 0.003, 0xf4f4f4, 7); // hint of teeth
    }
    if (L.freckles && D) for (i = 0; i < 9; i++) { var fxx = rng() * 0.09 - 0.045, fyy = 1.636 + rng() * 0.03, sgn = rng() < 0.5 ? -1 : 1; g.ell(sgn * (0.035 + Math.abs(fxx)), fyy, headZ(0.04, fyy) + 0.001, 0.003, 0.003, 0.002, shade(sk, 0.78), 7, { rings: 2, seg: 4 }); }
    // facial hair
    if (L.beard && M) {
      var bth = L.beard === 'stubble' ? 0.0025 : 0.008, bcol = L.beard === 'stubble' ? shade(sk, 0.74) : hair, brw = [], by0 = 1.54, by1 = L.beard === 'goatee' ? 1.585 : 1.642;
      var bn = D ? 6 : 4, ex2 = L.beard === 'goatee' ? 0.7 : 2.0;
      for (i = 0; i <= bn; i++) {
        var byy = by0 + (by1 - by0) * i / bn, bh = headAt(byy), edge = L.beard === 'goatee' ? ex2 : (ex2 - (i / bn) * 0.25);
        brw.push({ y: byy, rx: bh[0] + bth + (i === 0 ? -0.02 : 0), rz: bh[1] + bth + (i === 0 ? -0.02 : 0), cz: bh[2] + (i === 0 ? 0.0 : 0), col: bcol, cell: L.beard === 'stubble' ? CELL.skin : CELL.hair, a0: -edge, a1: edge, b: 7 });
      }
      if (L.beard === 'goatee') brw.forEach(function (r) { r.a0 = -0.55; r.a1 = 0.55; });
      g.loft(brw, { seg: D ? 12 : 8 });
      if (L.beard !== 'stubble') g.ell(0, 1.612, headZ(0, 1.612) + 0.006, 0.033, 0.009, 0.012, hair, 7, { rings: 4, seg: 8, cell: CELL.hair });
    }
    // glasses
    if (L.glasses && M) {
      var gz = headZ(0.045, 1.692) + 0.004;
      if (L.glasses === 'sun') {
        for (s = -1; s <= 1; s += 2) g.ell(s * 0.046, 1.69, gz + 0.004, 0.027, 0.006, 0.02, 0x0c0c10, 7, { p: 0.7, rings: 4, seg: 9, rx: 1.5708 });
        g.box(0, 1.696, gz + 0.006, 0.026, 0.007, 0.006, 0x0c0c10, 7);
        if (D) for (s = -1; s <= 1; s += 2) g.box(s * 0.098, 1.697, gz - 0.06, 0.006, 0.008, 0.125, 0x0c0c10, 7);
      } else {
        for (s = -1; s <= 1; s += 2) {
          g.loft([{ y: -0.0015, rx: 0.026, rz: 0.0007, col: 0x222222, b: 7 }, { y: 0.0015, rx: 0.026, rz: 0.0007, col: 0x222222, b: 7 }], { seg: 12, rx: 1.5708, tx: s * 0.046, ty: 1.69, tz: gz + 0.006, m: mkM({ rx: 1.5708 }) });
          if (D) g.box(s * 0.098, 1.697, gz - 0.06, 0.005, 0.006, 0.125, 0x222222, 7);
        }
        g.box(0, 1.699, gz + 0.006, 0.022, 0.004, 0.004, 0x222222, 7);
      }
    }
    if (L.earring && D) for (s = -1; s <= 1; s += 2) g.ell(s * (eh[0] - 0.003), 1.634, eh[2] - 0.003, 0.0045, 0.0045, 0.0045, L.earring, 7, { rings: 3, seg: 5 });
    if (L.mask && M) { // balaclava / mask for swat
      var mr = [];
      for (i = 0; i < 6; i++) { var my = 1.538 + i * 0.028, mh = headAt(my); mr.push({ y: my, rx: mh[0] + 0.004, rz: mh[1] + 0.004, cz: mh[2], col: 0x0d0d0f, cell: CELL.knit, b: 7, a0: i < 5 ? undefined : undefined }); }
      g.loft(mr, { seg: SGH, a0: -Math.PI });
    }

    // ---------------- hair ----------------
    function hairShell(rows, th, col, cell, bone, fringe) {
      var rr = [], j;
      for (j = 0; j < rows.length; j++) {
        var yy = rows[j][0], ex3 = rows[j][1], hh2 = headAt(yy);
        var rg = { y: yy, rx: hh2[0] + th, rz: hh2[1] + th, cz: hh2[2], col: col, cell: cell, b: bone || 7 }; if (ex3 > 0) { rg.a0 = ex3; rg.a1 = TAU - ex3; } rr.push(rg);
      }
      rr.push({ y: HY1 + th * 0.8, rx: 0.0, rz: 0.0, cz: -0.014, col: col, cell: cell, b: bone || 7 });
      return g.loft(rr, { seg: SGH });
    }
    if (hs !== 'bald' && !covered && hs) {
      var ht = hs === 'buzz' ? 0.003 : 0.009;
      var rowsStd = [[1.628, 2.45], [1.655, 1.5], [1.69, 1.12], [1.725, 0.9], [1.752, 0.68], [1.775, 0.34], [1.795, 0.0], [1.806, 0.0]];
      if (hs === 'buzz') rowsStd = [[1.68, 1.6], [1.705, 1.2], [1.73, 0.95], [1.755, 0.7], [1.778, 0.35], [1.797, 0.0], [1.806, 0.0]];
      if (hs === 'long' || hs === 'bob' || hs === 'wavy') rowsStd = [[1.6, 2.7], [1.64, 1.7], [1.68, 1.15], [1.72, 0.92], [1.75, 0.7], [1.775, 0.38], [1.795, 0.0], [1.806, 0.0]];
      if (hs === 'afro') {
        g.ell(0, 1.755, -0.012, 0.165, 0.15, 0.17, hair, 7, { cell: CELL.knit, rings: D ? 8 : 5, seg: D ? 14 : 8, p: 0.95 });
      } else if (hs === 'curly' && D) {
        hairShell(rowsStd, 0.012, hair, CELL.knit);
        for (i = 0; i < 16; i++) { var ca = rng() * TAU, cr = 0.06 + rng() * 0.05, cy2 = 1.745 + rng() * 0.07; g.ell(Math.sin(ca) * cr * 0.9, cy2, -0.012 + Math.cos(ca) * cr * 1.1 - 0.02, 0.04, 0.04, 0.04, hair, 7, { cell: CELL.knit, rings: 4, seg: 7 }); }
      } else {
        hairShell(rowsStd, ht, hair, CELL.hair);
        if (!L.hat) {
          if (hs === 'short' || hs === 'sidepart') { g.ell(fem ? 0.03 : 0.02, 1.775, 0.082, 0.085, 0.03, 0.036, hair, 7, { rx: 0.3, rz: hs === 'sidepart' ? -0.18 : 0.06, cell: CELL.hair, rings: 4, seg: 8 }); }
          if (hs === 'spiky' && D) for (i = 0; i < 9; i++) { var sa = rng() * TAU, sr = 0.02 + rng() * 0.07; g.tube(Math.sin(sa) * sr, 1.8, -0.012 + Math.cos(sa) * sr, Math.sin(sa) * sr * 1.4, 1.86 + rng() * 0.03, -0.012 + Math.cos(sa) * sr * 1.4, 0.014, 0.002, hair, 7, { rings: 1, seg: 5 }); }
          if (hs === 'mohawk' && D) for (i = 0; i < 8; i++) g.tube(0, 1.79, 0.07 - i * 0.025, 0, 1.87 - Math.abs(i - 3.5) * 0.008, 0.06 - i * 0.025, 0.02, 0.004, hair, 7, { rings: 1, seg: 5 });
        }
        if (hs === 'long' || hs === 'wavy') {
          var lr = [{ y: 1.64, rx: 0.1, rz: 0.12, cz: -0.012, col: hair, cell: CELL.hair, a0: 1.55, a1: TAU - 1.55, b: 7 }, { y: 1.55, rx: 0.115, rz: 0.115, cz: -0.025, col: hair, cell: CELL.hair, a0: 1.35, a1: TAU - 1.35, b: 7 },
            { y: 1.44, rx: 0.13, rz: 0.1, cz: -0.04, col: hair, cell: CELL.hair, a0: 1.5, a1: TAU - 1.5, b: 7, b2: 6, w2: 0.5 }, { y: 1.32, rx: 0.128 + (hs === 'wavy' ? 0.02 : 0), rz: 0.075, cz: -0.055, col: hair, cell: CELL.hair, a0: 1.75, a1: TAU - 1.75, b: 6 }];
          if (D) lr.push({ y: 1.26, rx: 0.12 + (hs === 'wavy' ? 0.025 : 0), rz: 0.04, cz: -0.06, col: shade(hair, 0.9), cell: CELL.hair, a0: 1.9, a1: TAU - 1.9, b: 6 });
          g.loft(lr, { seg: SGH });
          for (s = -1; s <= 1; s += 2) g.tube(s * 0.1, 1.64, 0.0, s * 0.112, 1.4, 0.02, 0.016, 0.02, hair, 7, { cell: CELL.hair, b2: 6, w2: 0.5, rings: 2, seg: 6 });
        }
        if (hs === 'bob') {
          g.loft([{ y: 1.6, rx: 0.1, rz: 0.12, cz: -0.012, col: hair, cell: CELL.hair, a0: 1.6, a1: TAU - 1.6, b: 7 }, { y: 1.56, rx: 0.118, rz: 0.116, cz: -0.015, col: hair, cell: CELL.hair, a0: 1.3, a1: TAU - 1.3, b: 7 }, { y: 1.53, rx: 0.114, rz: 0.108, cz: -0.015, col: shade(hair, 0.9), cell: CELL.hair, a0: 1.4, a1: TAU - 1.4, b: 7 }], { seg: SGH });
        }
        if (hs === 'pony') {
          g.tube(0, 1.7, -0.115, 0, 1.69, -0.14, 0.032, 0.028, hair, 7, { rings: 1, seg: 7 });
          g.tube(0, 1.685, -0.14, 0, 1.43, -0.2, 0.03, 0.008, hair, 15, { cell: CELL.hair, rings: 4, seg: 8 });
          g.ell(0, 1.68, -0.135, 0.02, 0.02, 0.02, L.hatCol || 0xe63946, 7, { rings: 3, seg: 6 });
        }
        if (hs === 'bun') g.ell(0, 1.835, -0.065, 0.055, 0.05, 0.055, hair, 7, { cell: CELL.hair, rings: D ? 6 : 4, seg: D ? 10 : 6 });
      }
    } else if (L.elder && hs === 'bald' && !covered) hairShell([[1.62, 2.3], [1.66, 1.8], [1.7, 1.75]], 0.006, hair, CELL.hair);
    if (L.hairHi && D && hs !== 'bald' && !covered && hs !== 'buzz') g.ell(0.05, 1.79, 0.04, 0.03, 0.01, 0.06, L.hairHi, 7, { rz: -0.4, cell: CELL.hair, rings: 3, seg: 6 });

    // ---------------- hats ----------------
    var hc = L.hatCol;
    switch (L.hat) {
      case 'cap': case 'trucker': case 'police': {
        var pol = L.hat === 'police', back = !!L.capBack;
        g.ell(0, 1.742, -0.012, 0.108, pol ? 0.07 : 0.074, 0.128, hc, 7, { t0: 0, t1: 1.5, cell: pol ? 0 : CELL.knit, rx: back ? 0.12 : -0.08, rings: D ? 6 : 4, seg: D ? 14 : 9 });
        if (pol) { g.ell(0, 1.812, 0.0, 0.118, 0.014, 0.132, hc, 7, { p: 0.5, rx: -0.12 }); g.loft([{ y: 1.752, rx: 0.109, rz: 0.13, cz: -0.012, col: 0x0a0a0a, b: 7 }, { y: 1.774, rx: 0.109, rz: 0.13, cz: -0.012, col: 0x0a0a0a, b: 7 }], { seg: SGH }); }
        g.ell(0, 1.756, back ? -0.15 : 0.16, 0.08, 0.008, 0.075, pol ? 0x0a0a0a : shade(hc, 0.9), 7, { p: 0.7, rx: back ? 0.1 : -0.22, ry: back ? Math.PI : 0, rings: 4, seg: 9 });
        if (L.hat === 'trucker' && M) g.ell(0, 1.78, back ? -0.135 : 0.118, 0.07, 0.04, 0.012, 0xf0f0f0, 7, { rx: -0.2, rings: 3, seg: 8 });
        if (pol && M) g.ell(0, 1.78, 0.133, 0.016, 0.018, 0.004, 0xd9b84a, 7, { cell: CELL.star, rings: 3, seg: 6 });
        else if (D) g.ell(0, 1.818, -0.012, 0.01, 0.007, 0.01, shade(hc, 0.8), 7, { rings: 3, seg: 5 });
        break;
      }
      case 'sun': {
        g.loft([{ y: 1.775, rx: 0.11, rz: 0.125, cz: -0.01, col: hc, cell: CELL.knit, b: 7 }, { y: 1.768, rx: 0.2, rz: 0.21, cz: -0.01, col: hc, cell: CELL.knit, b: 7 }, { y: 1.752, rx: 0.3, rz: 0.31, cz: -0.01, col: shade(hc, 0.95), cell: CELL.knit, b: 7 }, { y: 1.745, rx: 0.31, rz: 0.32, cz: -0.01, col: shade(hc, 0.85), cell: CELL.knit, b: 7 }], { seg: D ? 16 : 10 });
        g.ell(0, 1.78, -0.01, 0.106, 0.07, 0.122, hc, 7, { t0: 0, t1: 1.9, p: 0.85, cell: CELL.knit });
        g.loft([{ y: 1.78, rx: 0.108, rz: 0.124, cz: -0.01, col: shade(hc, 0.4), b: 7 }, { y: 1.8, rx: 0.108, rz: 0.124, cz: -0.01, col: shade(hc, 0.4), b: 7 }], { seg: SGH });
        break;
      }
      case 'bucket': {
        g.loft([{ y: 1.735, rx: 0.17, rz: 0.18, cz: -0.01, col: shade(hc, 0.9), cell: CELL.knit, b: 7 }, { y: 1.762, rx: 0.14, rz: 0.15, cz: -0.01, col: hc, cell: CELL.knit, b: 7 }, { y: 1.77, rx: 0.108, rz: 0.125, cz: -0.01, col: hc, cell: CELL.knit, b: 7 }, { y: 1.83, rx: 0.096, rz: 0.112, cz: -0.01, col: hc, cell: CELL.knit, b: 7 }, { y: 1.842, rx: 0.07, rz: 0.08, cz: -0.01, col: hc, cell: CELL.knit, b: 7 }, { y: 1.845, rx: 0, rz: 0, cz: -0.01, col: hc, b: 7 }], { seg: D ? 14 : 9 });
        break;
      }
      case 'beanie': {
        g.ell(0, 1.74, -0.012, 0.108, 0.09, 0.126, hc, 7, { t0: 0, t1: 1.95, cell: CELL.knit, rings: D ? 7 : 4, seg: D ? 14 : 9 });
        g.loft([{ y: 1.7, rx: 0.1, rz: 0.118, cz: -0.012, col: shade(hc, 0.85), cell: CELL.knit, b: 7 }, { y: 1.74, rx: 0.112, rz: 0.13, cz: -0.012, col: shade(hc, 0.85), cell: CELL.knit, b: 7 }], { seg: D ? 14 : 9 });
        if (D) g.ell(0, 1.835, -0.012, 0.025, 0.025, 0.025, shade(hc, 1.15), 7, { cell: CELL.knit, rings: 4, seg: 7 });
        break;
      }
      case 'hard': {
        g.ell(0, 1.755, -0.01, 0.113, 0.078, 0.132, hc, 7, { t0: 0, t1: 1.65, rings: D ? 6 : 4, seg: D ? 14 : 9 });
        g.ell(0, 1.742, 0.07, 0.108, 0.01, 0.09, hc, 7, { p: 0.7, rx: -0.12, rings: 3, seg: 9 });
        g.box(0, 1.835, -0.01, 0.025, 0.012, 0.2, shade(hc, 0.82), 7);
        break;
      }
      case 'captain': {
        g.ell(0, 1.77, -0.01, 0.118, 0.06, 0.128, 0xf5f5f5, 7, { t0: 0, t1: 1.55, p: 0.8, cell: CELL.knit });
        g.ell(0, 1.815, -0.01, 0.128, 0.014, 0.14, 0xf5f5f5, 7, { p: 0.5, rx: -0.12 });
        g.loft([{ y: 1.745, rx: 0.112, rz: 0.13, cz: -0.012, col: 0x111111, b: 7 }, { y: 1.77, rx: 0.114, rz: 0.132, cz: -0.012, col: 0x111111, b: 7 }], { seg: SGH });
        g.ell(0, 1.75, 0.15, 0.09, 0.008, 0.07, 0x111111, 7, { p: 0.7, rx: -0.15, rings: 3, seg: 8 });
        if (M) g.ell(0, 1.785, 0.134, 0.02, 0.016, 0.005, 0xd9b84a, 7, { cell: CELL.star, rings: 3, seg: 6 });
        break;
      }
      case 'bandana': {
        g.loft([{ y: 1.725, rx: 0.1, rz: 0.118, cz: -0.012, col: hc, cell: CELL.dots, b: 7 }, { y: 1.765, rx: 0.104, rz: 0.122, cz: -0.012, col: hc, cell: CELL.dots, b: 7 }, { y: 1.795, rx: 0.07, rz: 0.088, cz: -0.014, col: hc, cell: CELL.dots, b: 7 }, { y: 1.809, rx: 0.0, rz: 0.0, cz: -0.014, col: hc, b: 7 }], { seg: SGH });
        if (M) { g.ell(0, 1.74, -0.14, 0.03, 0.025, 0.03, hc, 7, { rings: 3, seg: 6 }); g.tube(0.01, 1.73, -0.14, 0.03, 1.64, -0.17, 0.02, 0.012, hc, 15, { rings: 2, seg: 5 }); g.tube(-0.01, 1.73, -0.14, -0.04, 1.65, -0.16, 0.02, 0.012, hc, 15, { rings: 2, seg: 5 }); }
        break;
      }
      case 'band': g.loft([{ y: 1.738, rx: 0.1, rz: 0.118, cz: -0.012, col: hc, cell: CELL.knit, b: 7 }, { y: 1.765, rx: 0.104, rz: 0.122, cz: -0.012, col: hc, cell: CELL.knit, b: 7 }], { seg: SGH }); break;
      case 'helmet': {
        g.ell(0, 1.742, -0.01, 0.122, 0.1, 0.14, 0x151a20, 7, { t0: 0, t1: 2.1, p: 0.9, rings: D ? 7 : 4, seg: D ? 14 : 9 });
        g.ell(0, 1.69, 0.095, 0.1, 0.03, 0.04, 0x050608, 7, { p: 0.6, rx: 0.1, rings: 3, seg: 9 }); // visor
        if (M) { for (s = -1; s <= 1; s += 2) g.ell(s * 0.118, 1.66, -0.01, 0.025, 0.05, 0.075, 0x151a20, 7, { rings: 4, seg: 7 }); g.box(0, 1.842, -0.005, 0.03, 0.02, 0.16, 0x0f1318, 7); }
        break;
      }
      case 'scarf': {
        var sc = [[1.4, 1.95], [1.5, 1.45], [1.58, 1.1], [1.64, 0.92], [1.7, 0.8], [1.75, 0.66], [1.78, 0.4], [1.797, 0.0], [1.806, 0.0]], sr2 = [];
        for (i = 0; i < sc.length; i++) { var syy = sc[i][0], sh2 = headAt(syy), flar = syy < 1.58 ? (1.58 - syy) * 0.35 : 0; sr2.push({ y: syy, rx: sh2[0] + 0.018 + flar, rz: sh2[1] + 0.018 + flar * 0.9, cz: sh2[2] - (syy < 1.58 ? (1.58 - syy) * 0.15 : 0), col: hc, cell: L.scarfCell || CELL.dots, a0: sc[i][1], a1: TAU - sc[i][1], b: 7, b2: syy < 1.5 ? 6 : undefined, w2: syy < 1.5 ? 0.5 : undefined }); }
        sr2.push({ y: HY1 + 0.012, rx: 0, rz: 0, cz: -0.014, col: hc, a0: 0, a1: TAU, b: 7 });
        g.loft(sr2, { seg: SGH });
        break;
      }
    }
    return { geo: g.build(), sx: sx, lx: lx };
  }

  function makeHumanRig(lx, sx) {
    var root = bone(null, 0, 0, 0), hips = bone(root, 0, 0.92, 0);
    var thL = bone(hips, -lx, 0, 0), shL = bone(thL, 0, -0.44, 0), thR = bone(hips, lx, 0, 0), shR = bone(thR, 0, -0.44, 0);
    var spine = bone(hips, 0, 0.08, 0), head = bone(spine, 0, 0.52, 0);
    var uaL = bone(spine, -sx, 0.44, 0), faL = bone(uaL, 0, -0.3, 0), uaR = bone(spine, sx, 0.44, 0), faR = bone(uaR, 0, -0.3, 0);
    var prop = bone(faR, 0, -0.32, 0.04);
    var handL = bone(faL, 0, -0.3, 0), handR = bone(faR, 0, -0.3, 0), tail = bone(head, 0, 0.17, -0.11), cig = bone(faR, 0, -0.3, 0);
    return [root, hips, thL, shL, thR, shR, spine, head, uaL, faL, uaR, faR, prop, handL, handR, tail, cig];
  }

  var GEOCACHE_MAX = 40, geoCache = {}, geoCacheN = 0;
  function lookKey(L) { // looks are per-ped, but pooled/net avatars repeat; cache by seed + core fields
    return [L.seed, L.sex, L.skin, L.hairStyle, L.hairCol, L.top, L.topCol, L.bottom, L.botCol, L.hat, L.hatCol, L.shoeCol, L.glasses, L.beard, L.kind, L.bw].join('|');
  }
  function getGeo(L, lod, sxlx) {
    var key = lookKey(L) + '#' + lod, e = geoCache[key];
    if (e) { e.t = frameNo; return e.geo; }
    var hg = humanGeo(L, lod);
    if (geoCacheN >= GEOCACHE_MAX) { // drop oldest unused
      var oldK = null, oldT = 1e18, kk;
      for (kk in geoCache) if (geoCache[kk].t < oldT && !geoCache[kk].pin) { oldT = geoCache[kk].t; oldK = kk; }
      if (oldK) { var oe = geoCache[oldK]; if (oe.geo.dispose) oe.geo.dispose(); delete geoCache[oldK]; geoCacheN--; }
    }
    geoCache[key] = { geo: hg.geo, t: frameNo }; geoCacheN++;
    return hg.geo;
  }
  var frameNo = 0, buildBudget = 0;
  function bodyDims(L) {
    var fem = L.sex === 'f', bw = L.bw || 1, heavy = L.build === 'heavy', muscle = L.build === 'muscle';
    var shW = (fem ? 0.38 : 0.44) * bw * (muscle ? 1.1 : 1) * (L.shw || 1), hipW = (fem ? 0.36 : 0.34) * bw * (heavy ? 1.1 : 1) * (L.hpw || 1);
    return { sx: shW / 2 + 0.05, lx: Math.max(0.085, hipW * 0.29) };
  }
  function makeHuman(L, lod) {
    lod = lod || 0;
    if (!L.seed) L.seed = (Math.random() * 4294967295) >>> 0;
    var dm = bodyDims(L), arr = makeHumanRig(dm.lx, dm.sx);
    var geo = getGeo(L, lod);
    var m = new THREE.SkinnedMesh(geo, humanMat());
    m.add(arr[0]);
    m.bind(new THREE.Skeleton(arr));
    m.rotation.order = 'YXZ';
    var rig = { root: arr[0], hips: arr[1], thL: arr[2], shL: arr[3], thR: arr[4], shR: arr[5], spine: arr[6], head: arr[7], uaL: arr[8], faL: arr[9], uaR: arr[10], faR: arr[11], prop: arr[12], handL: arr[13], handR: arr[14], tail: arr[15], cig: arr[16] };
    rig.prop.scale.set(0.001, 0.001, 0.001); rig.cig.scale.set(0.001, 0.001, 0.001);
    m.userData.legL = rig.thL; m.userData.legR = rig.thR; m.userData.armL = rig.uaL; m.userData.armR = rig.uaR;
    m.userData.rig = rig; m.userData.lod = lod; m.userData.look = L; m.userData.recolors = [];
    var hs = L.height || 1, ws = L.kid ? 0.82 : 1;
    if (L.kid) hs *= 0.72;
    m.scale.set(hs * ws, hs, hs * ws);
    m.castShadow = false;
    return { mesh: m, rig: rig };
  }
  // swap level of detail (geometry only; same skeleton). Returns true when changed.
  function setLod(o, lod) {
    var m = o && o.mesh; if (!m || !m.userData || !m.userData.look || m.userData.lod === lod) return false;
    if (!geoCache[lookKey(m.userData.look) + '#' + lod] && buildBudget <= 0) return false;
    if (!geoCache[lookKey(m.userData.look) + '#' + lod]) buildBudget--;
    var geo = getGeo(m.userData.look, lod);
    m.geometry = geo; m.userData.lod = lod;
    var rc = m.userData.recolors;
    if (rc && rc.length) { var save = rc.slice(); rc.length = 0; for (var i = 0; i < save.length; i++) recolor(m, save[i][0], save[i][1]); }
    return true;
  }
  function wantedLod(d2) {
    var q = lowQ();
    if (d2 < (q ? 14 : 26) * (q ? 14 : 26)) return 0;
    if (d2 < (q ? 40 : 62) * (q ? 40 : 62)) return 1;
    return 2;
  }
  function disposeHumanMesh(mesh) { if (mesh && mesh.skeleton && mesh.skeleton.dispose) mesh.skeleton.dispose(); }

  // recolour vertices of one colour (used for story role tints); remembered so LOD swaps keep it
  function recolor(mesh, fromHex, toHex) {
    var col = mesh && mesh.geometry && mesh.geometry.getAttribute && mesh.geometry.getAttribute('color');
    if (!col) return;
    var a = rgb(fromHex), b = rgb(toHex), arr = col.array;
    // geometry may be a cached/shared one: clone attribute so other users keep their colours
    if (mesh.userData && mesh.userData.recolors) {
      if (!mesh.userData._ownColors || mesh.userData._ownColors !== mesh.geometry.uuid) {
        mesh.geometry = mesh.geometry.clone(); mesh.userData._ownColors = mesh.geometry.uuid; col = mesh.geometry.getAttribute('color'); arr = col.array;
      }
      mesh.userData.recolors.push([fromHex, toHex]);
    }
    for (var i = 0; i < arr.length; i += 3) {
      if (Math.abs(arr[i] - a[0]) < 0.003 && Math.abs(arr[i + 1] - a[1]) < 0.003 && Math.abs(arr[i + 2] - a[2]) < 0.003) { arr[i] = b[0]; arr[i + 1] = b[1]; arr[i + 2] = b[2]; }
    }
    col.needsUpdate = true;
  }

  // ---------- pose / animation (bones) ----------
  function startReact(o, type, dur) { o.react = type; o.reactD = dur || 2; o.reactT = dur || 2; }
  function fidgetPick(o) {
    var L = o.look || {}, w = [['look', 30], ['hips', 12], ['scratch', 10], ['watch', 12], ['stretch', 8], ['phone', 14], ['shrug', 6]];
    if (o.smoker === undefined) o.smoker = ((L.seed || 0) % 5 === 0) || L.kind === 'worker' && Math.random() < 0.5;
    if (o.smoker) w.push(['smoke', 24]);
    return wpick(w);
  }
  function poseHuman(o, dt, speed) {
    var B = o.rig; if (!B) return;
    dt = Math.min(dt, 0.12);
    var k = Math.min(1, dt * 12), id = o.id || 0, mode = o.mode, L = o.look || {};
    var T = o.pt = (o.pt || 0) + dt;
    var tL = 0, tR = 0, sL = 0, sR = 0, uaL = 0.06, uaR = 0.06, faL = -0.2, faR = -0.2, zL = -0.07, zR = 0.07, yL = 0, yR = 0;
    var spine = 0, spineY = 0, spineZ = 0, hx = 0, hy = 0, hz = 0, rootY = 0, rootX = 0, hipY = 0, hipZ = 0, prop = 0, cig = 0, hdL = 0, hdR = 0, tail = 0;
    var br = Math.sin(T * 1.6 + id) * 0.012;
    uaL += br; uaR += br; spine += br * 0.8;
    if (L.elder) spine += 0.12;
    var moving = speed > 0.15, calm = !moving && o.alive !== false;
    if (moving) {
      o.ph = (o.ph || 0) + dt * (3 + speed * 1.7);
      var amp = clamp(0.22 + speed * 0.13, 0.25, 0.95), s = Math.sin(o.ph), c = Math.cos(o.ph), run = speed > 3;
      tL = s * amp; tR = -s * amp;
      sL = Math.max(0, Math.sin(o.ph + 1.2)) * amp * 1.3; sR = Math.max(0, -Math.sin(o.ph + 1.2)) * amp * 1.3;
      uaL = -s * amp * 0.85; uaR = s * amp * 0.85;
      faL = run ? -1.3 : -0.25 - Math.max(0, -s) * 0.35; faR = run ? -1.3 : -0.25 - Math.max(0, s) * 0.35;
      spine += run ? 0.2 : 0.04;
      rootY = Math.abs(c) * (run ? 0.065 : 0.028) - (run ? 0.035 : 0.012);
      hipY = s * amp * 0.2; spineY = -s * amp * 0.26; spineZ = c * 0.025; hipZ = -c * 0.02; hy = s * amp * 0.1; hz = -c * 0.015;
      zL = run ? -0.12 : -0.05; zR = run ? 0.12 : 0.05;
      tail = -s * 0.18;
    } else {
      hipZ = Math.sin(T * 0.45 + id) * 0.025; spineZ = -hipZ * 0.6; hz = -hipZ * 0.5;
      tail = Math.sin(T * 1.1 + id) * 0.05;
    }
    var st = o.state, aggressive = o.isCop || st === 'hostile' || (o.role === 'gang' && o.alive);
    // ---- idle fidgets
    var fw = 0;
    if (calm && !o.isCop && (st === undefined || st === 'walk') && !o.handsUp && (mode === undefined || mode === 0 || mode === 'normal' || mode === 'jog' || mode === 'couple') && !(o.reactT > 0) && !(o.filmT > 0)) {
      if (o.fidT === undefined) o.fidT = 2 + (id % 5);
      if (!o.fid) { o.fidT -= dt; if (o.fidT <= 0) { o.fid = fidgetPick(o); o.fidL = o.fid === 'look' ? 3.6 : (o.fid === 'smoke' ? 6 : (o.fid === 'stretch' ? 2.6 : 3.2)); o.fidF = 0; } }
      if (o.fid) {
        o.fidF += dt; var fr = o.fidF / o.fidL;
        if (fr >= 1) { o.fid = null; o.fidT = 3 + Math.random() * 7; }
        else {
          fw = Math.min(sstep(0, 0.14, fr), sstep(1, 0.86, fr)); var f = o.fidF;
          switch (o.fid) {
            case 'look': hy += Math.sin(f * 1.7) * 0.95 * fw; spineY += Math.sin(f * 1.7) * 0.25 * fw; break;
            case 'stretch': uaL = lerp(uaL, -2.95, fw); uaR = lerp(uaR, -2.95, fw); faL = lerp(faL, -0.25, fw); faR = lerp(faR, -0.25, fw); spine = lerp(spine, -0.2, fw); hx = lerp(hx, -0.3, fw); zL = lerp(zL, -0.2, fw); zR = lerp(zR, 0.2, fw); break;
            case 'watch': uaL = lerp(uaL, -0.45, fw); faL = lerp(faL, -1.95, fw); zL = lerp(zL, 0.35, fw); hx = lerp(hx, 0.32, fw); hy = lerp(hy, 0.2, fw); break;
            case 'smoke': uaR = lerp(uaR, -0.55 - Math.max(0, Math.sin(f * 1.1)) * 0.2, fw); faR = lerp(faR, -2.1, fw); zR = lerp(zR, 0.12, fw); hx = lerp(hx, -0.08 - Math.max(0, Math.sin(f * 1.1)) * 0.2, fw); cig = 1; hdR = 0.3 * fw; break;
            case 'hips': zL = lerp(zL, -0.85, fw); zR = lerp(zR, 0.85, fw); faL = lerp(faL, -1.6, fw); faR = lerp(faR, -1.6, fw); uaL = lerp(uaL, 0.15, fw); uaR = lerp(uaR, 0.15, fw); hy += Math.sin(f * 1.2) * 0.4 * fw; break;
            case 'scratch': uaR = lerp(uaR, -2.5, fw); faR = lerp(faR, -1.95 + Math.sin(f * 13) * 0.22, fw); zR = lerp(zR, 0.2, fw); hz += 0.12 * fw; break;
            case 'phone': uaR = lerp(uaR, -0.45, fw); faR = lerp(faR, -1.4, fw); hx = lerp(hx, 0.38, fw); prop = fw > 0.2 ? 1 : 0; break;
            case 'shrug': uaL = lerp(uaL, -0.35, fw); uaR = lerp(uaR, -0.35, fw); zL = lerp(zL, -0.6, fw); zR = lerp(zR, 0.6, fw); faL = lerp(faL, -1.2, fw); faR = lerp(faR, -1.2, fw); hz += 0.15 * fw; hdL = hdR = -0.5 * fw; break;
          }
        }
      }
    } else if (o.fid) { o.fid = null; o.fidT = 2; }
    // ---- modes
    if (o.handsUp) { uaL = uaR = -2.9; faL = faR = -0.2; zL = -0.25; zR = 0.25; hdL = hdR = 0.2; hx = -0.1; spine = -0.05; }
    else if (aggressive) {
      if (o.aiming || st === 'hostile' || o.role === 'gang') { uaR = -1.5; faR = -0.05; zR = 0; uaL = -1.35; faL = -0.35; zL = 0.5; prop = 1; hx = 0.05; spine += 0.05; }
      if (o.crouch) { tL = tR = -1.25; sL = sR = 1.9; rootY = -0.36; spine = 0.25; }
    } else if (st === 'flee' && o.panic) {
      o.ph = (o.ph || 0) + dt * 4;
      uaL = -2.8 + Math.sin(o.ph * 1.7) * 0.35; uaR = -2.8 + Math.sin(o.ph * 1.7 + 1.5) * 0.35;
      zL = -0.35; zR = 0.35; faL = faR = -0.3; hx = 0.1; hy = Math.sin(o.ph * 0.9) * 0.4; hdL = hdR = 0.9;
    } else if (st === 'cower') {
      tL = tR = -1.25; sL = sR = 1.9; rootY = -0.42 + Math.sin(T * 22) * 0.006; spine = 0.55; uaL = uaR = -2.2; faL = faR = -2.1; zL = -0.35; zR = 0.35; hx = 0.5; hy = Math.sin(T * 1.3) * 0.4; hdL = hdR = 1;
    } else if (st === 'fight' || o.comFight) {
      uaL = -0.95; faL = -1.75; uaR = -0.95; faR = -1.75; zL = -0.1; zR = 0.1; spine = 0.14; hdL = hdR = 1;
      if (o.punchT > 0) { uaR = -1.55; faR = -0.1; spine = 0.25; spineY = 0.35; }
    } else if (st !== 'flee' && st !== 'dead') {
      if (mode === 'sit') {
        if ((o.seatY || 0) > 0.2) { tL = tR = -1.5708; sL = sR = 1.5708; rootY = o.seatY + 0.04 - 0.92; uaL = uaR = -0.35; faL = faR = -0.7; spine = 0.04; }
        else { tL = tR = -1.45; sL = sR = 0.25; rootY = -0.8; spine = -0.3; uaL = uaR = 0.55; faL = faR = 0; zL = -0.15; zR = 0.15; }
        hipZ = 0; hipY = 0; spineY = 0; hz = 0; hy += Math.sin(T * 0.6 + id) * 0.25;
      } else if (mode === 'phone') { uaR = -0.45; faR = -1.35; hx = 0.35; prop = 1; hdR = 0.4; hy += Math.sin(T * 0.4 + id) * 0.12; }
      else if (mode === 'chat') {
        o.talkT = (o.talkT || 0) + dt;
        var tt = o.talkT, ph1 = tt * 3.7 + id, ph2 = tt * 2.3 + id * 2, spk = Math.sin(tt * 0.5 + id) > -0.2;
        uaR = -0.55 + Math.sin(ph1) * 0.45; faR = -1.0 + Math.sin(tt * 2.9 + id) * 0.5; zR = 0.25 + Math.sin(ph1 * 0.5) * 0.2;
        uaL = -0.3 + Math.sin(ph2) * 0.3; faL = -0.9 + Math.sin(ph2 * 1.3) * 0.4; zL = -0.2;
        hy = Math.sin(tt * 0.7 + id) * 0.32; hx = (spk ? Math.sin(tt * 4.1) * 0.08 : 0.02); spineY = hy * 0.2; hdL = hdR = 0.6;
      } else if (mode === 'vendor') {
        if (o.waving > 0) { uaR = -2.75; faR = -0.4 + Math.sin(o.waving * 12) * 0.5; zR = 0.25; hdR = -0.5; }
        else { uaL = uaR = -0.5; faL = faR = -1.2; hdL = hdR = 0.4; }
      } else if (mode === 'couple') { zL = -0.3; uaL = Math.min(uaL, -0.15); }
      else if (mode === 'jog' && moving) { hdL = hdR = 1; }
      if (o.filmT > 0) { uaR = -1.2; faR = -1.05; zR = -0.15; uaL = -1.0; faL = -1.15; zL = 0.35; prop = 1; hx = -0.05; }
    }
    if (o.filmT > 0 || (mode === 'vendor' && o.waving > 0)) hy = clamp(wrap(Math.atan2(o.lookX - o.pos.x, o.lookZ - o.pos.z) - o.yaw), -1.1, 1.1);
    // ---- visible reactions
    if (o.reactT > 0 && o.alive !== false) {
      o.reactT -= dt; var rf = o.reactD - o.reactT, rw = Math.min(sstep(0, 0.18, rf), sstep(0, 0.22, o.reactT)), ty = o.react;
      if (ty === 'wave') { uaR = lerp(uaR, -2.75, rw); faR = lerp(faR, -0.45 + Math.sin(rf * 13) * 0.55, rw); zR = lerp(zR, 0.3, rw); hz += 0.1 * rw; hdR = 0; }
      else if (ty === 'laugh') { spine = lerp(spine, -0.18 + Math.sin(rf * 22) * 0.05, rw); hx = lerp(hx, -0.45 + Math.sin(rf * 22) * 0.1, rw); uaL = lerp(uaL, -0.4, rw); faL = lerp(faL, -1.5, rw); uaR = lerp(uaR, -0.3, rw); faR = lerp(faR, -1.3, rw); rootY += Math.abs(Math.sin(rf * 11)) * 0.015 * rw; }
      else if (ty === 'angry') { uaL = lerp(uaL, -1.0, rw); uaR = lerp(uaR, -1.0, rw); faL = lerp(faL, -1.95, rw); faR = lerp(faR, -1.95, rw); hy += Math.sin(rf * 17) * 0.28 * rw; spine = lerp(spine, 0.2, rw); hx = lerp(hx, 0.25, rw); rootY += Math.abs(Math.sin(rf * 9)) * 0.02 * rw; hdL = hdR = 1; }
      else if (ty === 'highfive') { uaR = lerp(uaR, -2.5, rw); faR = lerp(faR, -0.25, rw); zR = lerp(zR, 0.12, rw); hdR = -0.3; hy = lerp(hy, 0, rw); }
      else if (ty === 'cheer') { uaL = lerp(uaL, -3.0, rw); uaR = lerp(uaR, -3.0, rw); zL = lerp(zL, -0.4, rw); zR = lerp(zR, 0.4, rw); faL = lerp(faL, -0.2, rw); faR = lerp(faR, -0.2, rw); rootY += Math.abs(Math.sin(rf * 9)) * 0.1 * rw; hx = lerp(hx, -0.25, rw); }
      else if (ty === 'thanks') { spine = lerp(spine, 0.55, rw); hx = lerp(hx, 0.3, rw); uaL = lerp(uaL, 0.2, rw); uaR = lerp(uaR, 0.2, rw); faL = lerp(faL, -0.5, rw); faR = lerp(faR, -0.5, rw); }
      else if (ty === 'shrug') { uaL = lerp(uaL, -0.4, rw); uaR = lerp(uaR, -0.4, rw); zL = lerp(zL, -0.7, rw); zR = lerp(zR, 0.7, rw); faL = lerp(faL, -1.25, rw); faR = lerp(faR, -1.25, rw); hz += 0.18 * rw; hdL = hdR = -0.6; }
      else if (ty === 'point') { uaR = lerp(uaR, -1.5, rw); faR = lerp(faR, 0, rw); zR = lerp(zR, 0.05, rw); hy = lerp(hy, clamp(o.pointRel || 0, -1, 1), rw); spineY = lerp(spineY, clamp(o.pointRel || 0, -1, 1) * 0.4, rw); }
      else if (ty === 'beg') { uaL = lerp(uaL, -0.75, rw); uaR = lerp(uaR, -0.75, rw); faL = lerp(faL, -1.95, rw); faR = lerp(faR, -1.95, rw); zL = lerp(zL, -0.1, rw); zR = lerp(zR, 0.1, rw); hx = lerp(hx, 0.25, rw); spine = lerp(spine, 0.18, rw); hdL = hdR = -0.7; }
      else if (ty === 'photo') { uaR = lerp(uaR, -2.6, rw); faR = lerp(faR, -0.6, rw); zR = lerp(zR, 0.5, rw); uaL = lerp(uaL, -0.3, rw); zL = lerp(zL, -0.5, rw); hz += 0.2 * rw; hdR = 0.5; }
      else if (ty === 'drink') { uaR = lerp(uaR, -0.65, rw); faR = lerp(faR, -2.25, rw); hx = lerp(hx, -0.28 * (0.6 + 0.4 * Math.sin(rf * 3)), rw); cig = 0; }
      else if (ty === 'talk') { uaR = lerp(uaR, -0.7 + Math.sin(rf * 5) * 0.45, rw); faR = lerp(faR, -1.0 + Math.sin(rf * 4.3) * 0.5, rw); uaL = lerp(uaL, -0.4 + Math.sin(rf * 3.1) * 0.3, rw); faL = lerp(faL, -1.0, rw); hx = lerp(hx, Math.sin(rf * 5) * 0.08, rw); }
      else if (ty === 'scared') { uaL = lerp(uaL, -2.2, rw); uaR = lerp(uaR, -2.2, rw); faL = lerp(faL, -2.0, rw); faR = lerp(faR, -2.0, rw); spine = lerp(spine, -0.2, rw); hx = lerp(hx, -0.2, rw); rootY -= 0.04 * rw; }
      else if (ty === 'give') { uaR = lerp(uaR, -1.3, rw); faR = lerp(faR, -0.3, rw); zR = lerp(zR, 0.1, rw); spine = lerp(spine, 0.12, rw); }
      else if (ty === 'clap') { uaL = lerp(uaL, -1.2, rw); uaR = lerp(uaR, -1.2, rw); faL = lerp(faL, -1.6 + Math.sin(rf * 18) * 0.2, rw); faR = lerp(faR, -1.6 + Math.sin(rf * 18) * 0.2, rw); zL = lerp(zL, 0.35, rw); zR = lerp(zR, -0.35, rw); }
      else if (ty === 'flinch') { uaL = lerp(uaL, -1.4, rw); uaR = lerp(uaR, -0.7, rw); spine = lerp(spine, 0.35, rw); hx = lerp(hx, 0.3, rw); hz += 0.2 * rw; }
      if (o.reactT <= 0) o.react = null;
    }
    // ---- swimming
    if (mode === 'swim' && o.swimming && o.alive !== false) {
      o.ph = (o.ph || 0) + dt * 3.4; var sw = o.ph;
      rootX = 1.38; rootY = 0;
      uaL = -(sw % TAU); uaR = -((sw + Math.PI) % TAU); faL = -0.35; faR = -0.35; zL = -0.1; zR = 0.1;
      tL = Math.sin(sw * 2.4) * 0.35; tR = -Math.sin(sw * 2.4) * 0.35; sL = Math.max(0, tL) * 0.6; sR = Math.max(0, tR) * 0.6;
      hx = -0.9; hy = Math.sin(sw * 0.5) * 0.4; spine = 0; spineY = Math.sin(sw) * 0.14; hipZ = 0;
    }
    if (o.hitT > 0) { o.hitT -= dt; var hf = Math.min(1, o.hitT / 0.35); spine += 0.3 * hf; hx += 0.25 * hf; uaL = lerp(uaL, -1.3, hf); uaR = lerp(uaR, -0.8, hf); hz += 0.2 * hf; }
    // ---- apply (smoothed)
    var rp = k;
    B.thL.rotation.x += (tL - B.thL.rotation.x) * rp; B.thR.rotation.x += (tR - B.thR.rotation.x) * rp;
    B.shL.rotation.x += (sL - B.shL.rotation.x) * rp; B.shR.rotation.x += (sR - B.shR.rotation.x) * rp;
    B.uaL.rotation.x += (uaL - B.uaL.rotation.x) * rp; B.uaR.rotation.x += (uaR - B.uaR.rotation.x) * rp;
    B.uaL.rotation.z += (zL - B.uaL.rotation.z) * rp; B.uaR.rotation.z += (zR - B.uaR.rotation.z) * rp;
    B.faL.rotation.x += (faL - B.faL.rotation.x) * rp; B.faR.rotation.x += (faR - B.faR.rotation.x) * rp;
    B.spine.rotation.x += (spine - B.spine.rotation.x) * rp; B.spine.rotation.y += (spineY - B.spine.rotation.y) * rp; B.spine.rotation.z += (spineZ - B.spine.rotation.z) * rp;
    B.hips.rotation.y += (hipY - B.hips.rotation.y) * rp; B.hips.rotation.z += (hipZ - B.hips.rotation.z) * rp;
    B.head.rotation.x += (hx - B.head.rotation.x) * rp; B.head.rotation.y += (hy - B.head.rotation.y) * rp; B.head.rotation.z += (hz - B.head.rotation.z) * rp;
    B.root.position.y += (rootY - B.root.position.y) * rp; B.root.rotation.x += (rootX - B.root.rotation.x) * rp;
    B.handL.rotation.x += (hdL - B.handL.rotation.x) * rp; B.handR.rotation.x += (hdR - B.handR.rotation.x) * rp;
    B.tail.rotation.x += (tail - B.tail.rotation.x) * rp;
    var ps = prop ? 1 : 0.001;
    if (B.prop.scale.x !== ps) B.prop.scale.set(ps, ps, ps);
    var cs = cig ? 1 : 0.001;
    if (B.cig.scale.x !== cs) B.cig.scale.set(cs, cs, cs);
  }

  // ---------- crimes / wanted / search ----------
  var heat = 0, lastLevel = 0, crimeCool = 0, copHitCool = 0, radioT = 6, bustT = 0;
  var seen = true, knownT = 0, seenT = 0, lostT = 0, hideT = 0, lastKX = 0, lastKZ = 0, searchAge = 0;
  var searchObj = { x: 0, z: 0, r: 0 };

  var DISPATCH = [
    ['無線電：接獲騷動通報，各單位前往處理', '無線電：嫌犯徒步逃逸，附近單位注意', '無線電：接獲槍響通報，巡邏車趕往現場'],
    ['無線電：嫌犯持有武器，十分危險', '無線電：正在追捕嫌犯，請求支援', '無線電：封鎖所有路線，嫌犯正在逃逸'],
    ['無線電：警員倒下！所有單位集結', '無線電：特警出動，授權使用致命武力', '無線電：已鎖定嫌犯，請求空中支援']
  ];
  function dispatchLine(w) { feed(pick(DISPATCH[w <= 2 ? 0 : (w === 3 ? 1 : 2)])); }
  function levelFromHeat(h) {
    var l = 0;
    for (var i = 0; i < HEAT_LEVELS.length; i++) if (h >= HEAT_LEVELS[i]) l = i + 1;
    return l;
  }
  function heatFromLevel(l) { return l <= 0 ? 0 : HEAT_LEVELS[Math.min(l, 5) - 1]; }
  function applyWanted(level) {
    var p = plr();
    if (Game.setWanted) Game.setWanted(level);
    else { p.wanted = level; emit('wantedChanged', { level: level }); }
    lastLevel = level;
    if (level <= 0) S.search = null;
  }
  function spotted() {
    var pp = ppos();
    seen = true; knownT = 6; lostT = 0; hideT = 0; lastKX = pp.x; lastKZ = pp.z; S.search = null;
  }
  function onCrime(d) {
    var sev = (d && d.severity) || 1;
    var p = plr();
    if (p.alive === false) return;
    heat += sev;
    spotted();
    var l = levelFromHeat(heat);
    if (l > (p.wanted || 0)) applyWanted(l);
  }
  function crime(sev) {
    if (Game.emit) Game.emit('crime', { severity: sev });
    else onCrime({ severity: sev });
  }
  var lastLevelAnnounced = 0;
  function onWantedChanged(d) {
    var l = (d && d.level) || 0;
    if (l > 0) { dispatchLine(l); radioT = rand(7, 11); }
    if (l >= 4 && lastLevelAnnounced < 4) feed('無線電：請求直升機支援');
    if (l >= 3 && l > lastLevelAnnounced) chaos(l >= 5 ? 'wanted5' : 'chase', ppos().x, ppos().z);
    if (l > lastLevelAnnounced) spotted();
    if (l <= 0) S.search = null;
    lastLevelAnnounced = l;
  }
  function computeSeen() {
    var pp = ppos(), i, d2;
    for (i = 0; i < S.cops.length; i++) {
      var c = S.cops[i];
      if (!c.alive) continue;
      d2 = dist2(c.pos.x, c.pos.z, pp.x, pp.z);
      if (d2 < 10 * 10 || (d2 < 38 * 38 && lineClear(c.pos.x, c.pos.z, pp.x, pp.z))) return true;
    }
    for (i = 0; i < copCars.length; i++) {
      var v = copCars[i].v;
      if (!v || v.dead) continue;
      d2 = dist2(v.pos.x, v.pos.z, pp.x, pp.z);
      if (d2 < 12 * 12 || (d2 < 45 * 45 && lineClear(v.pos.x, v.pos.z, pp.x, pp.z))) return true;
    }
    for (i = 0; i < S.helis.length; i++) {
      var h = S.helis[i];
      if (!h.alive || h.leave) continue;
      if (dist2(h.aimX, h.aimZ, pp.x, pp.z) < 10 * 10 || dist2(h.pos.x, h.pos.z, pp.x, pp.z) < 20 * 20) return true;
    }
    return false;
  }
  function decayTime(w) { return 4 + 2 * w; }
  function updateWanted(dt) {
    var p = plr(), w = p.wanted || 0, pp = ppos();
    if (w !== lastLevel) { heat = heatFromLevel(w); lastLevel = w; }
    if (crimeCool > 0) crimeCool -= dt;
    if (copHitCool > 0) copHitCool -= dt;
    if (w > 0 && p.alive !== false) {
      seenT -= dt;
      if (knownT > 0) knownT -= dt;
      if (seenT <= 0) { seenT = 0.25; seen = knownT > 0 || computeSeen(); if (seen) { lastKX = pp.x; lastKZ = pp.z; } }
      if (seen) { lostT = 0; hideT = 0; if (S.search) S.search = null; }
      else {
        lostT += dt;
        if (!S.search && lostT >= 2) {
          searchObj.x = lastKX; searchObj.z = lastKZ; searchObj.r = 22 + 6 * w; searchAge = 0; hideT = 0;
          S.search = searchObj;
          feed('無線電：失去嫌犯目視，請搜索周邊');
        }
        if (S.search) {
          var s = S.search;
          searchAge += dt;
          var rMax = 40 + 12 * w, rMin = 18 + 5 * w;
          if (searchAge < 5) s.r = Math.min(rMax, s.r + dt * 3); else s.r = Math.max(rMin, s.r - dt * 1.5);
          if (dist2(pp.x, pp.z, s.x, s.z) < s.r * s.r) hideT = Math.max(0, hideT - dt * 0.2);
          else hideT += dt * 1.5;
          if (!p.vehicle || Math.abs(p.vehicle.speed || 0) < 3) hideT += dt * 0.5;
          if (hideT >= decayTime(w)) {
            heat = 0; hideT = 0; lostT = 0;
            feed('無線電：嫌犯已逃脫，恢復巡邏');
            applyWanted(0);
          }
        }
      }
      radioT -= dt;
      if (radioT <= 0) { radioT = rand(10, 16); dispatchLine(w); }
    } else {
      heat = 0; lostT = 0; hideT = 0; radioT = 6; seen = true;
      if (S.search) S.search = null;
    }
  }

  // busted: player on foot, <=2 stars, >=2 cops within 3 m for 4 s
  function updateBusted(dt) {
    var p = plr(), w = p.wanted || 0;
    if (w < 1 || w > 2 || p.vehicle || p.alive === false || (typeof p.hp === 'number' && p.hp <= 0)) { bustT = 0; return; }
    var pp = ppos(), n = 0, i, c;
    for (i = 0; i < S.cops.length; i++) {
      c = S.cops[i];
      if (c.alive && dist2(c.pos.x, c.pos.z, pp.x, pp.z) < 9) n++;
    }
    if (n >= 2) {
      bustT += dt;
      if (bustT >= 4) {
        bustT = 0;
        feed('被逮捕了！-$200');
        var m = typeof p.money === 'number' ? p.money : 200;
        if (Game.addMoney) Game.addMoney(-Math.min(200, Math.max(0, m)));
        heat = 0;
        chaos('busted', pp.x, pp.z);
        applyWanted(0);
        clearCops();
        emit('busted', {});
      }
    } else bustT = Math.max(0, bustT - dt * 2);
  }

  // ---------- cash pickups (3 draw calls each) ----------
  var pickups = [], pickupPool = [];
  var billGeo = null, sparkGeo = null, ringGeo = null, sparkMat = null, ringMat = null;
  function makePickupMesh() {
    if (!billGeo) {
      var g = new GB(false);
      g.box(0, 0, 0, 0.5, 0.03, 0.26, 0x2ecc40);
      g.box(0, 0.04, 0, 0.5, 0.03, 0.26, 0x27ae38, 0, { ry: 0.5 });
      g.box(0, 0.02, 0, 0.16, 0.05, 0.28, 0xd8f5d0);
      billGeo = g.build();
      var s = new GB(false);
      for (var i = 0; i < 3; i++) { var a = i * 2.094; s.box(Math.cos(a) * 0.42, i * 0.1 - 0.1, Math.sin(a) * 0.42, 0.09, 0.09, 0.09, 0xfff7a0, 0, { rx: 0.78, rz: 0.78 }); }
      sparkGeo = s.build();
      sparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
      ringGeo = new THREE.RingGeometry(0.4, 0.55, 16); ringGeo.rotateX(-Math.PI / 2);
      ringMat = new THREE.MeshBasicMaterial({ color: 0x66ff88, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    }
    var grp = new THREE.Group();
    grp.add(new THREE.Mesh(billGeo, vcMat(false)));
    var ring = new THREE.Mesh(ringGeo, ringMat); ring.position.y = -0.55; grp.add(ring);
    var sp = new THREE.Mesh(sparkGeo, sparkMat); grp.add(sp);
    grp.userData.sp = sp; grp.userData.ring = ring;
    return grp;
  }
  function dropCash(x, z, amount) {
    if (pickups.length >= 14) { var old = pickups.shift(); rmFromScene(old.mesh); old.mesh.visible = true; pickupPool.push(old.mesh); }
    var g = pickupPool.pop() || makePickupMesh();
    g.visible = true;
    g.position.set(x, 0.6 + (IN.id ? 0 : groundY(x, z)), z);
    addToScene(g);
    pickups.push({ ii: !!IN.id, mesh: g, x: x, z: z, amount: amount || Math.floor(rand(10, 51)), t: Math.random() * 6, life: 60 });
  }
  function updatePickups(dt) {
    var pp = ppos(), p = plr(), r = p.vehicle ? 3.0 : 1.7, i;
    for (i = pickups.length - 1; i >= 0; i--) {
      var k = pickups[i];
      if (!!IN.id !== !!k.ii) continue;
      k.t += dt; k.life -= dt;
      var dd = dist2(k.x, k.z, pp.x, pp.z), collected = false;
      if (dd < 80 * 80) {
        k.mesh.rotation.y += dt * 3;
        k.mesh.position.y = 0.6 + Math.sin(k.t * 3) * 0.12;
        var sp = k.mesh.userData.sp, sc = 0.7 + 0.5 * Math.abs(Math.sin(k.t * 5));
        sp.rotation.y = -k.t * 4; sp.scale.set(sc, sc, sc);
        var rs = 1 + 0.12 * Math.sin(k.t * 4); k.mesh.userData.ring.scale.set(rs, 1, rs);
      }
      if (p.alive !== false && dd < r * r) {
        if (Game.addMoney) Game.addMoney(k.amount); else p.money = (p.money || 0) + k.amount;
        collected = true;
      }
      if (collected || k.life <= 0) {
        rmFromScene(k.mesh); k.mesh.visible = true;
        if (pickupPool.length < 20) pickupPool.push(k.mesh);
        pickups.splice(i, 1);
      } else if (k.life < 5) k.mesh.visible = Math.floor(k.life * 6) % 2 === 0;
    }
  }

  // ---------- chaos, phone filming, Swarmgram posts ----------
  var chaosEv = { id: 0, x: 0, z: 0, t: -999, kind: '' };
  var postCool = 8, postedId = -1, activeFilmers = 0;
  var POSTS = {
    explosion: ['{zone}剛剛有東西爆炸了，我在發抖 #索拉拉', '有人在{zone}炸了一台車哈哈', '今晚{zone}放的煙火跟我想的不一樣', '我耳朵還在嗡嗡叫。{zone}太瘋了'],
    shooting: ['{zone}附近有槍聲？？我現在躲在椰子樹後面', '有個人在{zone}開始亂射。很平常的星期二 #索拉拉', '{zone}又在砰砰砰了。我要搬去花蓮', '流彈差一點點就打中我的冰咖啡'],
    crash: ['這個駕駛剛剛在{zone}直接衝進車陣哈哈哈', '{zone}的保險費要漲了', '到底是誰給這個人駕照的 #索拉拉', '{zone}發生車禍，我在幫保險公司錄影'],
    boatcrash: ['有人剛把船開進棕櫚樹裡哈哈 #索拉拉', '老兄把他的船停在海灘上', '只有在索拉拉，船才會在陸地上飆車', '船長，這裡不是水啊'],
    chase: ['警察正在{zone}追一個瘋子，我全程錄下來了', '{zone}到處都是警察，誰幹了什麼', '{zone}現場直播：整場飛車追逐 #索拉拉', '{zone}警笛響個不停。拜託安靜點，我在睡覺'],
    wanted5: ['整個警局都來{zone}了', '{zone}出動特警？？這是在拍電影嗎', '直升機、路障，全套服務。{zone}完蛋了'],
    gator: ['人類 vs 鱷魚第二回合，地點{zone} #佛州人', '那隻鱷魚跟那個人絕對有過節', '大自然正在療癒（牠在吃人）{zone}'],
    fight: ['{zone}有人打架，我賭穿夾腳拖的那個贏', '兩個大人在{zone}扭打哈哈', '這是WORLDSTAR... 我是說 SWARMGRAM。{zone}有人打架'],
    kill: ['欸有人剛剛在{zone}被幹掉了', '我不敢相信我在{zone}看到的東西', '為{zone}祈禱'],
    heli: ['警用直升機在{zone}上空盤旋... 大家待在室內', '直升機就在我{zone}的泳池正上方', '警方免費提供{zone}上空燈光秀'],
    busted: ['他們終於在{zone}抓到那個人了哈哈 #正義', '4K畫質逮捕現場。{zone}真有料', '{zone}有人被銬走了'],
    gang: ['{zone}有幫派駁火，大家趴下', '{zone}的幫派又在火拚了 #索拉拉'],
    generic: ['只有索拉拉才有這種事。{zone}從不讓人失望', '這根本編不出來。{zone}現在的狀況', '拍下來要傳給群組 #索拉拉']
  };
  function chaos(kind, x, z) {
    if (IN.id) return;
    var now = clock;
    if (chaosEv.kind === kind && now - chaosEv.t < 4 && dist2(x, z, chaosEv.x, chaosEv.z) < 40 * 40) { chaosEv.x = x; chaosEv.z = z; chaosEv.t = now; }
    else { chaosEv.id++; chaosEv.kind = kind; chaosEv.x = x; chaosEv.z = z; chaosEv.t = now; }
    var n = activeFilmers;
    for (var i = 0; i < S.peds.length && n < 4; i++) {
      var p = S.peds[i];
      if (!p._aiPed || !p.alive || p.role || p.gang || p.state !== 'walk' || p.filmT > 0 || p.mode === 'vendor') continue;
      var d2 = dist2(p.pos.x, p.pos.z, x, z);
      if (d2 < 10 * 10 || d2 > 55 * 55) continue;
      p.filmEvSeen = chaosEv.id;
      if (Math.random() < 0.3) { startFilm(p); n++; }
    }
  }
  function startFilm(p) {
    p.filmT = rand(6, 12); p.filmPost = rand(2, 3.5); p.filmEv = chaosEv.id; p.idle = 0;
    p.lookX = chaosEv.x; p.lookZ = chaosEv.z;
  }
  function filmCheck(p, prob) {
    if (p.filmEvSeen === chaosEv.id || clock - chaosEv.t > 15 || activeFilmers >= 4 || p.role || p.gang) return;
    if (dist2(p.pos.x, p.pos.z, chaosEv.x, chaosEv.z) > 60 * 60) return;
    p.filmEvSeen = chaosEv.id;
    if (Math.random() < (prob || 0.25)) startFilm(p);
  }
  function handleFor(p) {
    if (!p.handle) {
      var z = (p.look && p.look.zone) || 'city', list = HANDLES[z] || HANDLES.city, h = pick(list);
      if (Math.random() < 0.4) h += Math.floor(rand(2, 99));
      p.handle = '@' + h;
      p.author = pick(p.look && p.look.sex === 'f' ? FEM_NAMES : MALE_NAMES);
    }
  }
  function postFrom(p, kind, x, z) {
    handleFor(p);
    var zn = zoneName(x, z), arr = POSTS[kind] || POSTS.generic;
    var text = pick(arr).replace('{zone}', zn);
    emit('socialPost', { author: p.author, handle: p.handle, text: text, likes: Math.floor(rand(30, 30000)), tag: 'chaos', zone: zn, kind: kind });
  }
  function tryPost(p) {
    if (p.filmEv !== chaosEv.id || postedId === chaosEv.id || postCool > 0) return;
    postedId = chaosEv.id; postCool = rand(16, 28);
    postFrom(p, chaosEv.kind, chaosEv.x, chaosEv.z);
  }

  // ---------- pedestrians ----------
  var pedIdCounter = 0, pedPool = {}, pooled = 0;
  var vendors = [], benchOcc = [], benchCache = null, benchSrcLen = -1;

  function pickWanderTarget(p) {
    if (p.swimmer && Math.random() < 0.8 && swimTarget(p)) return;
    var i, t = null, local = p.mode === 'jog' || p.zone === 'beach' || p.zone === 'swamp' || p.zone === 'marina';
    if (!local) {
      for (i = 0; i < 8; i++) {
        var s = sidewalkPoint();
        if (!s) break;
        var d2 = dist2(s.x, s.z, p.pos.x, p.pos.z);
        if (d2 > 8 * 8 && d2 < 60 * 60 && !isWater(s.x, s.z)) { t = s; break; }
      }
    }
    if (!t) {
      var mn = p.mode === 'jog' ? 20 : 8, mx = p.mode === 'jog' ? 45 : 30;
      for (i = 0; i < 6; i++) {
        var a = Math.random() * 6.283, d = rand(mn, mx);
        var x = p.pos.x + Math.sin(a) * d, z = p.pos.z + Math.cos(a) * d;
        if (inWorld(x, z) && !isWater(x, z) && !blocked(x, z, 0.4)) { p.tx = x; p.tz = z; return; }
      }
      var b = p.yaw + Math.PI + rand(-0.8, 0.8);
      p.tx = p.pos.x + Math.sin(b) * 10; p.tz = p.pos.z + Math.cos(b) * 10;
      return;
    }
    p.tx = t.x; p.tz = t.z;
  }

  function killEntity(o, source, isCop) {
    o.alive = false; o.state = 'dead'; o.hp = 0;
    o.fall = 0; o.deadT = 0; o.panic = false; o.mode = 'dead'; o.filmT = 0;
    var dx = o.pos.x - ppos().x, dz = o.pos.z - ppos().z, l = Math.sqrt(dx * dx + dz * dz) || 1;
    o.vx = dx / l * 2.5; o.vz = dz / l * 2.5;
    o.rollZ = rand(-0.4, 0.4); o.faceDown = Math.random() < 0.42; o.sprawl = rand(-0.3, 0.3); o.handsUp = false; o.react = null; o.reactT = 0; o.swimming = false;
    if (o.comp) { o.comp = null; o.persist = false; }
    if (o.seat) freeSeat(o);
    if (o.isAnimal) {
      emit('animalKilled', { animal: o });
      if (source === 'player') feed(o.kind === 'gator' ? '鱷魚倒下了' : '動物倒下了');
      return;
    }
    if (isCop) {
      emit('copKilled', { cop: o });
      if (source === 'player') repChange(-8, 'killcop');
      if (source === 'player' || source === 'vehicle') {
        var bonus = o.swat ? 150 : 100;
        if (Game.addMoney) Game.addMoney(bonus);
        feed(o.swat ? '擊倒特警 +$150' : '擊倒警察 +$100');
        crime(3);
      }
      dropCash(o.pos.x, o.pos.z, Math.floor(rand(50, 101)));
    } else {
      emit('pedKilled', { ped: o });
      var byP = source === 'player' || (source === 'vehicle' && plr().vehicle && dist2(o.pos.x, o.pos.z, ppos().x, ppos().z) < 12 * 12);
      if (byP) repChange(o.gang && !o.role ? 1 : (o.role === 'clerk' ? -10 : -6), 'kill');
      if (o.gang && !o.role) {
        if (byP && copNear(o.pos.x, o.pos.z, 60)) crime(1);
        if (byP) feed('幫派分子倒下了');
        dropCash(o.pos.x, o.pos.z, Math.floor(rand(30, 121)));
        provokeGang(o, true);
      } else {
        if (source === 'player') { crime(2); feed('路人倒下了'); }
        else if (source === 'vehicle') { feed('路人倒下了'); if (byP) crime(1); }
        if (source === 'player' || source === 'vehicle' || Math.random() < 0.5) dropCash(o.pos.x, o.pos.z, Math.floor(rand(10, 51)));
      }
      if (byP) chaos('kill', o.pos.x, o.pos.z);
    }
  }
  function copNear(x, z, r) {
    for (var i = 0; i < S.cops.length; i++) if (S.cops[i].alive && dist2(S.cops[i].pos.x, S.cops[i].pos.z, x, z) < r * r) return true;
    return false;
  }
  function playerFists() { var P = Game.player; return !!(P && P.weapon && P.weapon.id === 'fists'); }

  function initPed(p, x, z, zone, kind) {
    var L = p.look;
    p.pos.set(x, groundY(x, z), z); p.yaw = Math.random() * 6.283;
    p.hp = (L.build === 'heavy' ? 50 : 40) + (p.brave ? 10 : 0); p.alive = true; p.state = 'walk';
    p.zone = zone; p.beach = zone === 'beach'; p.kind = kind;
    p.baseMode = kind === 'jogger' ? 'jog' : (Math.random() < 0.18 && kind !== 'gang' && kind !== 'vendor' ? 'phone' : 'normal');
    p.mode = p.baseMode;
    p.speed = p.mode === 'jog' ? rand(3.0, 3.8) : (L.elder ? rand(0.9, 1.2) : (p.mode === 'phone' ? rand(1.0, 1.4) : rand(1.3, 2.0)));
    p.tx = x; p.tz = z; p.idle = rand(0, 2); p.fleeT = 0; p.thx = 0; p.thz = 0; p.panic = false;
    p.ph = Math.random() * 6; p.scan = Math.random() * 0.2; p.vx = 0; p.vz = 0; p.deadT = 0; p.fall = 0; p.curSpeed = 0;
    p.talkT = Math.random() * 6; p.cx = 0; p.cz = 0; p.acc = 0; p.filmT = 0; p.filmPost = 0; p.filmEv = -1; p.filmEvSeen = -1;
    p.partner = null; p.isFollower = false; p.seat = null; p.seatY = 0; p.sitT = 0; p.fightT = 0; p.punchT = 0; p.atkCool = 0;
    p.hostileT = 0; p.cool = rand(0.8, 1.6); p.waving = 0; p.waveT = rand(1, 4); p.lookX = x; p.lookZ = z; p.cart = null;
    p.handsUp = false; p.persist = false; p.aiming = false; p.strafe = Math.random() < 0.5 ? -1 : 1;
    var m = p.mesh; m.rotation.set(0, p.yaw, 0); m.position.copy(p.pos); m.visible = true;
    var B = p.rig; B.root.position.y = 0; B.root.rotation.x = 0;
    initSocial(p); p.homeX = x; p.homeZ = z; p.swimmer = false; p.amphib = false; p.swimming = false; p.comFight = false; p.pt = 0; p.fidT = undefined;
    if (kind === 'swim' && zone === 'beach' && Math.random() < 0.4) { p.swimmer = true; p.amphib = true; p.speed = rand(0.9, 1.3); }
    pickWanderTarget(p);
  }

  function makePed(x, z, beach, opts) {
    opts = opts || {};
    var zone = typeof beach === 'string' ? beach : (beach ? 'beach' : (opts.zone || zoneType(x, z)));
    var kind = opts.kind || wpick(ZONE_KINDS[zone] || ZONE_KINDS.city);
    var ped = null;
    var pl = pedPool[zone];
    if (!opts.kind && !opts.look && pl && pl.length) { ped = pl.pop(); pooled--; kind = ped.look.kind; }
    if (!ped) {
      var look = opts.look || genLook(zone, kind);
      var hm = makeHuman(look, wantedLod(dist2(x, z, ppos().x, ppos().z)));
      ped = {
        id: ++pedIdCounter, look: look, mesh: hm.mesh, rig: hm.rig, pos: new THREE.Vector3(), yaw: 0, hp: 40, radius: 0.4,
        alive: true, state: 'walk', mode: 'normal', isCop: false, isPed: true, _aiPed: true
      };
      ped.gang = kind === 'gang';
      ped.brave = !look.kid && !look.elder && (ped.gang || Math.random() < ((kind === 'worker' || kind === 'hunter' || kind === 'overalls' || kind === 'sailor') ? 0.55 : 0.25));
      ped.takeHit = function (dmg, source) { pedHit(ped, dmg, source); };
    }
    initPed(ped, x, z, zone, kind);
    if (opts.persist) ped.persist = true;
    addToScene(ped.mesh);
    S.peds.push(ped);
    return ped;
  }

  function pedHit(p, dmg, source) {
    if (!p.alive) return;
    p.hp -= dmg;
    if (p.hp <= 0) { killEntity(p, source, false); return; }
    p.hitT = 0.35;
    if (p.inInterior) { intHit(p, source); return; }
    if (p.role) return; // story-driven peds react via story.js
    var pp = ppos();
    if (p.gang) { provokeGang(p, false); return; }
    if (source === 'player' && playerFists() && p.brave && !plr().vehicle) { startFight(p); return; }
    scare(p, pp.x, pp.z, rand(5, 9), true);
  }

  function freeSeat(p) {
    if (p.seat && p.seat.idx >= 0) benchOcc[p.seat.idx] = null;
    p.seat = null;
  }
  function standUp(p) {
    var s = p.seat;
    if (s) { p.pos.x += Math.sin(p.yaw) * 0.8; p.pos.z += Math.cos(p.yaw) * 0.8; }
    freeSeat(p); p.seatY = 0;
    p.mode = p.baseMode === 'phone' ? 'phone' : 'normal'; p.idle = 0; pickWanderTarget(p);
  }

  function scare(p, x, z, t, panic) {
    if (!p.alive || p.role || p.comp) return;
    if (p.state === 'hostile') return;
    if (p.gang && panic && dist2(p.pos.x, p.pos.z, ppos().x, ppos().z) < 30 * 30) { provokeGang(p, false); return; }
    if (p.state !== 'flee') p.ph = Math.random() * 6;
    if (p.mode === 'sit') { if (p.seat) standUp(p); else p.mode = 'normal'; }
    p.state = 'flee'; p.filmT = 0;
    if (p.fleeT < t) p.fleeT = t;
    p.thx = x; p.thz = z;
    if (panic) p.panic = true;
    if (p.mode === 'chat' || p.mode === 'phone' || p.mode === 'vendor') { p.mode = 'normal'; p.idle = 0; }
    var q = p.partner;
    if (q && q.alive && q.state !== 'flee' && q.partner === p) scare(q, x, z, t, panic);
  }

  function updateDead(o, dt) {
    o.deadT += dt;
    if (o.fall < 1) o.fall = Math.min(1, o.fall + dt * (o.faceDown ? 2.2 : 2.5));
    o.pos.x += o.vx * dt; o.pos.z += o.vz * dt;
    o.vx *= Math.max(0, 1 - dt * 5); o.vz *= Math.max(0, 1 - dt * 5);
    if (!o.amphib) collide(o.pos, o.radius);
    if (o.isAnimal) return;
    var wet = !o.inInterior && isWater(o.pos.x, o.pos.z), fl = o.fall, sg = o.faceDown ? 1 : -1;
    o.mesh.rotation.x = sg * fl * Math.PI / 2;
    o.mesh.rotation.z = o.rollZ * fl;
    var by = (o.pos.y || 0) + fl * 0.16;
    if (wet) by = waterY() - 0.12 + Math.sin(o.deadT * 1.3) * 0.025;
    o.mesh.position.set(o.pos.x, by, o.pos.z);
    var B = o.rig;
    if (B && (fl < 1.01 && o.deadT < 1.5 || wet)) {
      var sp = o.sprawl || 0, fd = o.faceDown;
      B.root.position.y = 0; B.root.rotation.x = 0;
      B.thL.rotation.x = (fd ? -0.25 + sp : 0.3 + sp) * fl; B.thR.rotation.x = (fd ? -0.1 - sp : -0.2 - sp) * fl; B.shL.rotation.x = (fd ? 0.9 : 0.2) * fl; B.shR.rotation.x = (fd ? 0.2 : 0.5) * fl;
      B.uaL.rotation.x = (fd ? -2.5 : -2.4) * fl; B.uaR.rotation.x = (fd ? -1.9 : -1.2) * fl; B.uaL.rotation.z = (fd ? -0.8 : 0) * fl; B.uaR.rotation.z = (fd ? 0.7 : 0) * fl;
      B.faL.rotation.x = fd ? -0.3 : 0; B.faR.rotation.x = fd ? -0.5 : -0.4; B.spine.rotation.x = fd ? -0.1 * fl : 0; B.head.rotation.set(fd ? -0.5 * fl : 0, 0.4 * fl * (sp > 0 ? 1 : -1), 0);
      B.hips.rotation.set(0, 0, 0); B.spine.rotation.y = 0; B.spine.rotation.z = 0;
      B.prop.scale.set(0.001, 0.001, 0.001); B.cig.scale.set(0.001, 0.001, 0.001);
    }
  }

  function moveHuman(o, dt, dx, dz, speed, turnRate) {
    var l = Math.sqrt(dx * dx + dz * dz);
    if (l > 0.001) {
      dx /= l; dz /= l;
      o.yaw += wrap(Math.atan2(dx, dz) - o.yaw) * Math.min(1, dt * (turnRate || 10));
      var ox = o.pos.x, oz = o.pos.z;
      o.pos.x += dx * speed * dt; o.pos.z += dz * speed * dt;
      var hit = collide(o.pos, o.radius);
      if (!o.amphib && !o.inInterior && isWater(o.pos.x, o.pos.z)) { o.pos.x = ox; o.pos.z = oz; hit = true; }
      o.curSpeed = speed;
      return hit;
    }
    o.curSpeed = 0;
    return false;
  }

  function vehicleScare(p) {
    var vs = S.vehicles;
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      if (!v || v.dead || !v.pos || Math.abs(v.speed || 0) < 4) continue;
      var d2 = dist2(p.pos.x, p.pos.z, v.pos.x, v.pos.z);
      if (d2 < 14 * 14) {
        if (p.state === 'fight' && v.driver !== 'player') continue;
        if (p.state !== 'flee' || p.fleeT < 2) scare(p, v.pos.x, v.pos.z, rand(3, 5), false);
        return;
      }
    }
  }

  function restMode(p) {
    if (p.isFollower && p.partner && p.partner.alive) return 'couple';
    return p.baseMode === 'jog' || p.baseMode === 'phone' ? p.baseMode : 'normal';
  }

  function updateFlee(p, dt) {
    p.fleeT -= dt;
    var ax = p.pos.x - p.thx, az = p.pos.z - p.thz;
    var jit = Math.sin(p.ph * 0.3) * 0.5, cs = Math.cos(jit), sn = Math.sin(jit);
    var rx = ax * cs - az * sn, rz = ax * sn + az * cs;
    if (moveHuman(p, dt, rx, rz, p.swimming ? 2.4 : (p.panic ? 6.0 : 5.4), 14)) { p.thx = p.pos.x - rz; p.thz = p.pos.z + rx; }
    if (p.fleeT <= 0) {
      p.state = 'walk'; p.panic = false; p.mode = restMode(p); pickWanderTarget(p); p.idle = rand(0.3, 1.5);
      filmCheck(p, 0.4);
    }
  }

  function startFight(p) {
    if (p.seat) standUp(p);
    p.state = 'fight'; p.fightT = rand(10, 16); p.mode = 'normal'; p.atkCool = 0.5; p.filmT = 0;
    if (Math.random() < 0.5) feed(pick(['「想怎樣啊？！」', '「來真的啊！」', '「你死定了，老兄！」', '「過來！」']));
    chaos('fight', p.pos.x, p.pos.z);
  }
  function updateFight(p, dt) {
    var pl = plr(), pp = ppos();
    var dx = pp.x - p.pos.x, dz = pp.z - p.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.01;
    p.fightT -= dt;
    if (pl.alive === false || pl.vehicle || d > 25 || p.fightT <= 0 || p.hp < 12) {
      p.state = 'walk'; p.mode = restMode(p); pickWanderTarget(p);
      if (p.hp < 12) scare(p, pp.x, pp.z, rand(4, 7), false);
      return;
    }
    if (d > 1.25) moveHuman(p, dt, dx, dz, 4.3, 12);
    else { p.curSpeed = 0; p.yaw += wrap(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 10); }
    p.atkCool -= dt;
    if (p.atkCool <= 0 && d < 1.6) {
      p.atkCool = rand(0.8, 1.25); p.punchT = 0.25;
      emit('shoot', { pos: p.pos, dir: null, weapon: 'fists', source: 'ped', fromAI: true });
      if (Math.random() < 0.6 && Game.damagePlayer) Game.damagePlayer(Math.round(rand(4, 8)), 'ped');
    }
  }

  // gangs
  function provokeGang(p, spread) {
    if (p.alive && !p.role) {
      if (p.state !== 'hostile') { p.state = 'hostile'; p.mode = 'normal'; p.cool = rand(0.4, 1.0); if (p.seat) freeSeat(p); }
      p.hostileT = 40; p.filmT = 0;
    }
    var n = 0;
    for (var i = 0; i < S.peds.length; i++) {
      var q = S.peds[i];
      if (q === p || !q.gang || !q.alive || q.role || q.state === 'hostile') continue;
      if (dist2(q.pos.x, q.pos.z, p.pos.x, p.pos.z) < 35 * 35) { q.state = 'hostile'; q.mode = 'normal'; q.hostileT = 40; q.cool = rand(0.6, 1.5); n++; }
    }
    if ((n || p.alive) && !p._shouted) { p._shouted = true; feed(pick(['幫派：「走錯地盤了，兄弟！」', '幫派：「給我開火！」', '幫派：「你惹錯幫派了！」'])); }
  }
  function gangWatch(p) {
    var pl = plr(), pp = ppos();
    if (pl.vehicle || pl.alive === false) return;
    var d2 = dist2(pp.x, pp.z, p.pos.x, p.pos.z);
    if (d2 > 15 * 15) return;
    var inp = Game.input;
    if (inp && inp.rightDown && Game.player && Game.player.weapon && Game.player.weapon.id !== 'fists') {
      var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0), d = Math.sqrt(d2) || 1;
      if (((p.pos.x - pp.x) * fx + (p.pos.z - pp.z) * fz) / d > 0.85) provokeGang(p, true);
    }
  }
  function updateHostile(p, dt) {
    var pl = plr(), pp = ppos();
    var dx = pp.x - p.pos.x, dz = pp.z - p.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.01;
    if (d < 40) p.hostileT = Math.max(p.hostileT, 15);
    p.hostileT -= dt;
    if (pl.alive === false || d > 90 || p.hostileT <= 0) { p.state = 'walk'; p.mode = 'normal'; p.aiming = false; pickWanderTarget(p); return; }
    p.aiming = true;
    if (d > 14) moveHuman(p, dt, dx, dz, 4.5, 12);
    else if (d < 6) moveHuman(p, dt, -dx, -dz, 3, 12);
    else {
      p.curSpeed = 0.6;
      p.pos.x += (dz / d) * p.strafe * 1.8 * dt; p.pos.z -= (dx / d) * p.strafe * 1.8 * dt;
      if (collide(p.pos, p.radius)) p.strafe = -p.strafe;
    }
    p.yaw += wrap(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 10);
    p.cool -= dt;
    if (p.cool <= 0 && d < 35) {
      p.cool = rand(0.7, 1.4);
      if (Math.random() < 0.1) p.strafe = -p.strafe;
      if (lineClear(p.pos.x, p.pos.z, pp.x, pp.z)) {
        emit('shoot', { pos: p.pos, dir: null, weapon: 'pistol', source: 'gang', fromAI: true });
        gunfireScare(p.pos.x, p.pos.z);
        var ch = clamp(0.5 - d * 0.012, 0.12, 0.55);
        if (pl.vehicle && Math.abs(pl.vehicle.speed || 0) > 12) ch *= 0.5;
        if (Math.random() < ch && Game.damagePlayer) Game.damagePlayer(Math.round(rand(4, 8)), 'gang');
      }
    }
  }
  function gunfireScare(x, z) {
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (!o._aiPed || !o.alive || o.gang || o.role || o.state === 'flee') continue;
      if (dist2(o.pos.x, o.pos.z, x, z) < 30 * 30) scare(o, x, z, rand(5, 8), true);
    }
    if (clock - chaosEv.t > 6) chaos('gang', x, z);
  }

  function followPartner(p, dt) {
    var L = p.partner;
    if (!L || !L.alive || L.state !== 'walk' || S.peds.indexOf(L) < 0) { p.mode = 'normal'; p.partner = null; p.isFollower = false; pickWanderTarget(p); return false; }
    var rx = Math.cos(L.yaw), rz = -Math.sin(L.yaw);
    var dx = L.pos.x + rx * 0.7 - p.pos.x, dz = L.pos.z + rz * 0.7 - p.pos.z;
    var vx = dx * 3, vz = dz * 3, sp = Math.sqrt(vx * vx + vz * vz);
    if (sp > 4) sp = 4;
    if (sp > 0.2) moveHuman(p, dt, vx, vz, sp, 8);
    else { p.curSpeed = 0; p.yaw += wrap(L.yaw - p.yaw) * Math.min(1, dt * 4); }
    return true;
  }

  function updateCalm(p, dt) {
    if (p.comp && updateCompanion(p, dt)) return;
    if (p.chatT > 0) { p.chatT -= dt; p.curSpeed = 0; if (p.mode !== 'sit') facePlayerSoft(p, dt); return; }
    if (p.filmT > 0) {
      p.filmT -= dt; p.curSpeed = 0;
      var pp = ppos(), fx = chaosEv.x, fz = chaosEv.z;
      if (dist2(pp.x, pp.z, p.pos.x, p.pos.z) < 80 * 80) { fx = pp.x; fz = pp.z; }
      if (p.mode !== 'sit') p.yaw += wrap(Math.atan2(fx - p.pos.x, fz - p.pos.z) - p.yaw) * Math.min(1, dt * 4);
      p.lookX = fx; p.lookZ = fz;
      if (p.filmPost > 0) { p.filmPost -= dt; if (p.filmPost <= 0) tryPost(p); }
      return;
    }
    var m = p.mode;
    if (m === 'sit') {
      p.curSpeed = 0; p.sitT -= dt;
      if (p.sitT <= 0) standUp(p);
      return;
    }
    if (m === 'vendor') {
      p.curSpeed = 0; p.waveT -= dt;
      var q = ppos(), d2 = dist2(q.x, q.z, p.pos.x, p.pos.z);
      if (d2 < 12 * 12) {
        p.yaw += wrap(Math.atan2(q.x - p.pos.x, q.z - p.pos.z) - p.yaw) * Math.min(1, dt * 3);
        if (p.waveT <= 0) { p.waveT = rand(4, 7); p.waving = 1.4; if (Math.random() < 0.3) feed(pick(['小販：「熱狗！快來買熱狗！」', '小販：「冰涼飲料，索拉拉最好喝！」', '小販：「新鮮貨，便宜賣啦！」'])); }
      } else p.yaw += wrap(p.homeYaw - p.yaw) * Math.min(1, dt * 2);
      p.lookX = q.x; p.lookZ = q.z;
      if (p.waving > 0) p.waving -= dt;
      return;
    }
    if (m === 'couple' && p.isFollower) { if (followPartner(p, dt)) return; }
    if (m === 'chat') {
      p.curSpeed = 0;
      p.yaw += wrap(Math.atan2(p.cx - p.pos.x, p.cz - p.pos.z) - p.yaw) * Math.min(1, dt * 3);
      return;
    }
    if (p.idle > 0) { p.idle -= dt; p.curSpeed = 0; return; }
    var tdx = p.tx - p.pos.x, tdz = p.tz - p.pos.z;
    if (tdx * tdx + tdz * tdz < 1.6 * 1.6) { p.idle = p.mode === 'jog' ? rand(0, 0.4) : rand(0.3, 3); pickWanderTarget(p); }
    else if (moveHuman(p, dt, tdx, tdz, p.speed, 8)) pickWanderTarget(p);
  }

  // peds owned by story.js (p.role) only get cosmetic updates
  function updateRolePed(p, dt, near) {
    if (!p._roleInit) {
      p._roleInit = true; p.filmT = 0;
      if (p.seat) freeSeat(p);
      if (p.role === 'gang') recolor(p.mesh, p.look.topCol, 0x2a8a3a);
      else if (p.role === 'crew') recolor(p.mesh, p.look.topCol, pick([0xffbe0b, 0x00b4d8, 0xff006e, 0x06d6a0]));
      p.mode = p.mode === 'sit' ? 'chat' : p.mode;
      if (p.rig) p.rig.root.position.y = 0;
    }
    if (!p.alive) { updateDead(p, dt); return; }
    var lx = p._lx === undefined ? p.pos.x : p._lx, lz = p._lz === undefined ? p.pos.z : p._lz;
    var mv = Math.sqrt(dist2(lx, lz, p.pos.x, p.pos.z)) / Math.max(dt, 1e-3);
    p._lx = p.pos.x; p._lz = p.pos.z;
    p.curSpeed = mv > 0.3 ? Math.min(mv, 5) : 0;
    if (typeof p.cx === 'number' && typeof p.cz === 'number' && (p.cx || p.cz)) {
      p.yaw += wrap(Math.atan2(p.cx - p.pos.x, p.cz - p.pos.z) - p.yaw) * Math.min(1, dt * 6);
    }
    p.mesh.position.set(p.pos.x, p.pos.y || 0, p.pos.z);
    p.mesh.rotation.y = p.yaw;
    if (near && !p.handsUpExternal) poseHuman(p, dt, p.curSpeed);
  }

  function updatePed(p, dt, near) {
    if (p.role) { updateRolePed(p, dt, near); return; }
    if (!p.alive) { updateDead(p, dt); return; }
    if (p.punchT > 0) p.punchT -= dt;
    p.scan -= dt;
    if (p.scan <= 0) {
      p.scan = near ? 0.15 : 0.5;
      if (p.state !== 'hostile' && p.mode !== 'vendor') vehicleScare(p);
      else if (p.mode === 'vendor') { var vs = S.vehicles; for (var i = 0; i < vs.length; i++) { var v = vs[i]; if (v && v.pos && !v.dead && Math.abs(v.speed || 0) > 6 && dist2(v.pos.x, v.pos.z, p.pos.x, p.pos.z) < 8 * 8) { scare(p, v.pos.x, v.pos.z, 4, true); break; } } }
      if (p.gang && p.state !== 'hostile') gangWatch(p);
      if (!p.gang && p.state !== 'hostile' && p.state !== 'fight' && p.mode !== 'vendor') aimWatch(p);
      if (S.player && S.player.rep < -60 && p.state === 'walk' && !p.gang && dist2(p.pos.x, p.pos.z, ppos().x, ppos().z) < 6 * 6 && Math.random() < 0.08) scare(p, ppos().x, ppos().z, rand(3, 5), false);
      if (p.state === 'walk' && p.filmT <= 0 && p.mode !== 'vendor') filmCheck(p, 0.25);
    }
    var st = p.state;
    if (st === 'flee') updateFlee(p, dt);
    else if (st === 'fight') updateFight(p, dt);
    else if (st === 'hostile') updateHostile(p, dt);
    else if (st === 'cower') updateCower(p, dt);
    else updateCalm(p, dt);
    if (p.swimmer) { var sw = isWater(p.pos.x, p.pos.z); if (sw !== p.swimming) { p.swimming = sw; p.mode = sw ? 'swim' : 'normal'; } }
    if (near || p.swimming) p.pos.y = p.swimming ? waterY() - 0.2 : groundY(p.pos.x, p.pos.z);
    p.mesh.position.set(p.pos.x, p.pos.y, p.pos.z);
    p.mesh.rotation.y = p.yaw;
    if (near) poseHuman(p, dt, p.curSpeed);
  }

  function removePed(p) {
    if (p.comp) { p.comp = null; p.persist = false; }
    rmFromScene(p.mesh);
    var i = S.peds.indexOf(p); if (i >= 0) S.peds.splice(i, 1);
    if (p.seat) freeSeat(p);
    if (p.cart) { rmFromScene(p.cart); p.cart = null; }
    var vi = vendors.indexOf(p); if (vi >= 0) vendors.splice(vi, 1);
    if (p.partner && p.partner.partner === p) p.partner.partner = null;
    p.partner = null;
    if (p.alive && p._aiPed && !p.role && !p.gang && p.zone && pooled < 20 && p.mode !== 'vendor' && p.look.kind !== 'vendor') {
      (pedPool[p.zone] || (pedPool[p.zone] = [])).push(p); pooled++;
    } else if (p.mesh && p.mesh.geometry) {
      p.mesh.geometry.dispose();
      disposeHumanMesh(p.mesh);
    }
  }

  // groups / special spawns
  function spawnGroup(q, zone, gang) {
    var n = gang ? (Math.random() < 0.5 ? 3 : 4) : (Math.random() < 0.6 ? 2 : 3), base = Math.random() * 6.283;
    for (var i = 0; i < n; i++) {
      var a = base + i / n * 6.283;
      var p = makePed(q.x + Math.sin(a) * 0.9, q.z + Math.cos(a) * 0.9, zone, gang ? { kind: 'gang' } : null);
      p.mode = 'chat'; p.baseMode = 'normal'; p.cx = q.x; p.cz = q.z; p.idle = 1e9; p.yaw = a + Math.PI;
    }
  }
  function spawnCouple(q, zone) {
    var a = makePed(q.x, q.z, zone), b = makePed(q.x + 0.7, q.z, zone);
    if (a.mode === 'jog') { a.mode = a.baseMode = 'normal'; a.speed = rand(1.2, 1.6); }
    a.speed = Math.min(a.speed, 1.6); a.partner = b; b.partner = a; b.isFollower = true; b.mode = b.baseMode = 'couple';
    b.yaw = a.yaw;
  }
  function benches() {
    var w = Game.world, src = (w && (w.benches || w.props)) || null;
    if (!src) return [];
    if (benchCache && benchSrcLen === src.length) return benchCache;
    benchCache = []; benchSrcLen = src.length; benchOcc.length = 0;
    for (var i = 0; i < src.length; i++) {
      var b = src[i];
      if (!b || (b.k && b.k !== 'bench') || typeof b.x !== 'number') continue;
      var fy = typeof b.yaw === 'number' ? b.yaw : Math.atan2(-(b.bx || 0), -(b.bz || 1));
      benchCache.push({ x: b.x, z: b.z, yaw: fy, h: b.h || 0.47 });
    }
    return benchCache;
  }
  function spawnSitter(zone) {
    var pp = ppos(), bl, i, n = 0, pickI = -1;
    if (zone === 'beach') {
      var q = findSpawnPoint(PED_SPAWN_MIN, PED_SPAWN_MAX * 0.8);
      if (!q || q.zone !== 'beach') return false;
      var p0 = makePed(q.x, q.z, 'beach', { kind: Math.random() < 0.7 ? 'swim' : 'beachwear' });
      p0.mode = 'sit'; p0.seatY = 0; p0.sitT = rand(30, 90);
      return true;
    }
    bl = benches();
    for (i = 0; i < bl.length; i++) {
      if (benchOcc[i]) continue;
      var d2 = dist2(bl[i].x, bl[i].z, pp.x, pp.z);
      if (d2 < PED_SPAWN_MIN * PED_SPAWN_MIN || d2 > 85 * 85) continue;
      n++; if (Math.random() < 1 / n) pickI = i;
    }
    if (pickI < 0) return false;
    var b = bl[pickI], fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
    var p = makePed(b.x + fx * 0.05, b.z + fz * 0.05, zoneType(b.x, b.z));
    p.pos.set(b.x + fx * 0.05, groundY(b.x, b.z), b.z + fz * 0.05);
    p.yaw = b.yaw; p.mode = 'sit'; p.seatY = b.h; p.sitT = rand(20, 70); p.seat = { idx: pickI }; benchOcc[pickI] = p;
    p.radius = 0.35;
    return true;
  }
  var cartGeos = {};
  function cartGeo(type) {
    if (cartGeos[type]) return cartGeos[type];
    var g = new GB(false);
    if (type === 'fruit') {
      g.box(0, 0.45, 0, 1.6, 0.9, 0.8, 0x8a5a2b);
      for (var i = 0; i < 6; i++) g.box(-0.6 + i * 0.24, 0.95, 0, 0.22, 0.12, 0.7, [0xe63946, 0xffbe0b, 0x80b918, 0xfb5607, 0x9b2226, 0xf4d35e][i]);
      g.box(-0.75, 1.5, -0.35, 0.05, 1.1, 0.05, 0x5a3a1a); g.box(0.75, 1.5, -0.35, 0.05, 1.1, 0.05, 0x5a3a1a);
      g.box(0, 2.05, 0, 1.8, 0.05, 1.0, 0x2a9d8f, 0, { rx: -0.15 });
    } else {
      var ice = type === 'icecream';
      g.box(0, 0.6, 0, 1.4, 0.75, 0.7, ice ? 0xffc8dd : 0xd8d8d8);
      g.box(0, 1.0, 0, 1.45, 0.06, 0.75, ice ? 0xffffff : 0x9a9a9a);
      g.box(0, 0.6, 0.355, 0.9, 0.3, 0.01, ice ? 0x8ecae6 : 0xe63946);
      g.cyl(-0.5, 0.2, 0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 }); g.cyl(0.5, 0.2, 0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 });
      g.cyl(-0.5, 0.2, -0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 }); g.cyl(0.5, 0.2, -0.36, 0.2, 0.2, 0.08, 8, 0x111111, 0, { rx: 1.5708 });
      g.box(0, 1.55, 0, 0.05, 1.1, 0.05, 0xcccccc);
      g.cyl(0, 2.15, 0, 0.05, 1.0, 0.3, 8, ice ? [0xffc8dd, 0xffffff] : [0xe63946, 0xffbe0b], 0);
      if (ice) { g.cyl(0.4, 1.2, 0, 0.09, 0.0, 0.28, 6, 0xd4a373, 0, { rx: Math.PI }); g.box(0.4, 1.38, 0, 0.16, 0.12, 0.16, 0xfff1e6); }
    }
    cartGeos[type] = g.build();
    return cartGeos[type];
  }
  function spawnVendor(q, zone) {
    var type = zone === 'beach' ? 'icecream' : (zone === 'marina' || zone === 'swamp' ? 'fruit' : 'hotdog');
    var p = makePed(q.x, q.z, zone, { kind: 'vendor' });
    p.mode = p.baseMode = 'vendor'; p.homeYaw = Math.random() * 6.283; p.yaw = p.homeYaw;
    var cart = new THREE.Mesh(cartGeo(type), vcMat(false));
    var fx = Math.sin(p.homeYaw), fz = Math.cos(p.homeYaw);
    cart.position.set(q.x + fx * 1.0, groundY(q.x, q.z), q.z + fz * 1.0); cart.rotation.y = p.homeYaw;
    cart.castShadow = shadowsOn();
    addToScene(cart); p.cart = cart; vendors.push(p);
  }
  var VENDOR_ZONES = { city: 1, beach: 1, marina: 1, suburb: 1, swamp: 1 };

  var pedSpawnT = 0, frame = 0, shadowT = 0;
  function managePeds(dt) {
    var pp = ppos(), i, alive = 0, target = pedTarget(), cull = null, cullD = 0, films = 0, gangs = 0;
    shadowT -= dt; var doShadow = shadowT <= 0; if (doShadow) shadowT = 0.5;
    var sh = shadowsOn();
    frameNo++; buildBudget = 1;
    for (i = S.peds.length - 1; i >= 0; i--) {
      var p = S.peds[i];
      if (!p || !p.pos || p.isAnimal || !p._aiPed) continue;
      var d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z), near = d2 < 60 * 60;
      if (p.alive && !near && !p.role && p.state !== 'hostile' && p.state !== 'fight') {
        p.acc += dt;
        if (((frame + p.id) & 3) === 0) { updatePed(p, p.acc, false); p.acc = 0; }
      } else { updatePed(p, dt + p.acc, near); p.acc = 0; }
      if (doShadow) { var cs = sh && d2 < 28 * 28; if (p.mesh.castShadow !== cs) p.mesh.castShadow = cs; }
      if (((frame + p.id) & 3) === 0) { var wl = wantedLod(d2); if (wl !== p.mesh.userData.lod) setLod(p, wl); var vis = d2 < 140 * 140; if (p.mesh.visible !== vis && !p.cartHide) p.mesh.visible = vis; }
      if (p.role) { if (!p.alive && p.deadT > 30) removePed(p); continue; }
      if (p.alive) {
        alive++;
        if (p.filmT > 0) films++;
        if (p.gang) gangs++;
        if (d2 > 45 * 45 && d2 > cullD && !p.persist) { cullD = d2; cull = p; }
      }
      if ((d2 > PED_DESPAWN * PED_DESPAWN && !p.persist) || (!p.alive && p.deadT > 30)) removePed(p);
    }
    activeFilmers = films;
    if (alive > target + 3 && cull) removePed(cull);
    pedSpawnT -= dt;
    if (alive < target && pedSpawnT <= 0) {
      pedSpawnT = 0.12;
      var q = findSpawnPoint(PED_SPAWN_MIN, PED_SPAWN_MAX);
      if (q) {
        var zt = q.zone, r = Math.random();
        if ((zt === 'industrial' || zt === 'swamp') && r < 0.16 && gangs < (lowQ() ? 3 : 6) && alive < target - 3) spawnGroup(q, zt, true);
        else if (r < 0.22 && alive < target - 3) spawnGroup(q, zt, false);
        else if (r < 0.32 && alive < target - 2) spawnCouple(q, zt);
        else if (r < 0.42 && spawnSitter(zt)) { /* spawned */ }
        else if (r < 0.47 && VENDOR_ZONES[zt] && vendors.length < (lowQ() ? 1 : 2)) spawnVendor(q, zt);
        else makePed(q.x, q.z, zt);
      }
    }
  }

  // ---------- wildlife: alligators (in S.peds so they can be shot / run over) ----------
  var gatorGeoC = null;
  function gatorGeo() {
    if (gatorGeoC) return gatorGeoC;
    var g = new GB(true), OL = 0x3d4a26, DK = 0x2a331a, BL = 0x9a9a6a, TH = 0xeeeedd, s, k;
    g.box(0, 0.22, 0, 0.62, 0.26, 1.6, OL, 1, { tw: 0.5, td: 1.5 });
    g.box(0, 0.11, 0, 0.56, 0.05, 1.5, BL, 1);
    for (k = -3; k <= 3; k++) { g.box(-0.12, 0.36, k * 0.2, 0.07, 0.05, 0.12, DK, 1); g.box(0.12, 0.36, k * 0.2, 0.07, 0.05, 0.12, DK, 1); }
    g.box(0, 0.2, -1.1, 0.42, 0.2, 0.72, OL, 2, { tw: 0.32 }); g.box(0, 0.31, -1.1, 0.06, 0.07, 0.6, DK, 2);
    g.box(0, 0.18, -1.85, 0.26, 0.14, 0.8, OL, 3, { tw: 0.18 }); g.box(0, 0.26, -1.85, 0.05, 0.06, 0.7, DK, 3);
    g.box(0, 0.17, -2.32, 0.1, 0.08, 0.25, OL, 3);
    g.box(0, 0.27, 0.98, 0.42, 0.18, 0.36, OL, 4);
    g.box(0, 0.24, 1.38, 0.24, 0.1, 0.5, OL, 4, { tw: 0.22 });
    for (s = -1; s <= 1; s += 2) {
      g.box(s * 0.12, 0.37, 0.98, 0.08, 0.07, 0.09, 0x3a4a1a, 4);
      g.box(s * 0.12, 0.39, 1.026, 0.05, 0.03, 0.01, 0xd8c020, 4);
      g.box(s * 0.04, 0.3, 1.6, 0.03, 0.02, 0.03, DK, 4);
    }
    g.box(0, 0.19, 1.35, 0.25, 0.03, 0.5, TH, 4);
    g.box(0, 0.13, 1.25, 0.34, 0.08, 0.75, BL, 5, { tw: 0.36 });
    g.box(0, 0.18, 1.3, 0.22, 0.025, 0.5, TH, 5);
    var legs = [[0.38, 0.5, 6], [-0.38, 0.5, 7], [0.38, -0.45, 8], [-0.38, -0.45, 9]];
    for (k = 0; k < 4; k++) {
      var L = legs[k];
      g.box(L[0], 0.12, L[1], 0.16, 0.18, 0.16, OL, L[2]);
      g.box(L[0] * 1.12, 0.03, L[1] + 0.06, 0.2, 0.05, 0.2, DK, L[2]);
    }
    gatorGeoC = g.build();
    return gatorGeoC;
  }
  function makeGatorRig() {
    var root = bone(null, 0, 0, 0), body = bone(root, 0, 0.22, 0);
    var t1 = bone(body, 0, 0, -0.75), t2 = bone(t1, 0, 0, -0.7), head = bone(body, 0, 0.02, 0.8), jaw = bone(head, 0, -0.06, 0);
    var fl = bone(body, 0.3, -0.05, 0.5), fr = bone(body, -0.3, -0.05, 0.5), bl = bone(body, 0.3, -0.05, -0.45), br = bone(body, -0.3, -0.05, -0.45);
    return [root, body, t1, t2, head, jaw, fl, fr, bl, br];
  }
  var gators = [], gatorSpawnT = 2;
  function spawnGator(x, z, inWater) {
    var arr = makeGatorRig(), mesh = makeSkinned(gatorGeo(), arr);
    var sc = rand(0.85, 1.25); mesh.scale.set(sc, sc, sc);
    var g = {
      id: ++pedIdCounter, isAnimal: true, kind: 'gator', mesh: mesh, rig: arr, pos: new THREE.Vector3(x, 0, z), yaw: Math.random() * 6.283,
      hp: 140, radius: 0.9 * sc, alive: true, state: inWater ? 'lurk' : 'bask', isCop: false, isPed: false, amphib: true,
      homeX: x, homeZ: z, tx: x, tz: z, t: 0, ph: Math.random() * 6, bite: 0, jaw: 0, deadT: 0, fall: 0, vx: 0, vz: 0, curSpeed: 0, aggroT: 0
    };
    g.takeHit = function (dmg, source) {
      if (!g.alive) return;
      g.hp -= dmg;
      if (g.hp <= 0) { killEntity(g, source, false); return; }
      if (g.hp < 50) g.state = 'retreat'; else { g.state = 'crawl'; g.aggroT = 12; }
    };
    addToScene(mesh);
    S.peds.push(g); gators.push(g);
    return g;
  }
  function removeGator(g) {
    rmFromScene(g.mesh);
    var i = S.peds.indexOf(g); if (i >= 0) S.peds.splice(i, 1);
    i = gators.indexOf(g); if (i >= 0) gators.splice(i, 1);
    if (g.mesh.skeleton && g.mesh.skeleton.dispose) g.mesh.skeleton.dispose();
  }
  function trySpawnGator() {
    var pp = ppos();
    if (!Game.world || typeof Game.world.zoneAt !== 'function') return;
    for (var i = 0; i < 10; i++) {
      var a = Math.random() * 6.283, d = rand(25, 70), x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d;
      if (!inWorld(x, z) || zoneType(x, z) !== 'swamp') continue;
      var w = isWater(x, z);
      if (w) { spawnGator(x, z, true); return; }
      if (!blocked(x, z, 1.0) && (isWater(x + 4, z) || isWater(x - 4, z) || isWater(x, z + 4) || isWater(x, z - 4) || typeof Game.world.isWater !== 'function')) { spawnGator(x, z, false); return; }
    }
  }
  function updateGator(g, dt, d2) {
    var B = g.rig, pl = plr(), pp = ppos(), inW = isWater(g.pos.x, g.pos.z);
    if (!g.alive) {
      updateDead(g, dt);
      g.fall = Math.min(1, g.fall + dt);
      g.mesh.rotation.z = g.fall * Math.PI;
      g.mesh.position.set(g.pos.x, (inW ? waterY() : groundY(g.pos.x, g.pos.z)) + g.fall * 0.45, g.pos.z);
      return;
    }
    g.t += dt; if (g.bite > 0) g.bite -= dt;
    var dx = pp.x - g.pos.x, dz = pp.z - g.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.01;
    var onFoot = !pl.vehicle && pl.alive !== false;
    var spd = 0, tx = g.tx, tz = g.tz;
    if (g.state === 'lurk' || g.state === 'bask') {
      if (onFoot && d < (g.state === 'bask' ? 9 : 14)) { g.state = 'crawl'; g.aggroT = 10; if (Math.random() < 0.5) feed('*嘶* 有鱷魚朝你爬過來了！'); }
      else if (g.state === 'lurk') {
        if (dist2(g.pos.x, g.pos.z, g.tx, g.tz) < 4) {
          var a = Math.random() * 6.283, nx = g.homeX + Math.sin(a) * rand(3, 12), nz = g.homeZ + Math.cos(a) * rand(3, 12);
          if (isWater(nx, nz) || typeof Game.world.isWater !== 'function') { g.tx = nx; g.tz = nz; }
        }
        tx = g.tx; tz = g.tz; spd = 0.7;
      } else { g.jaw = Math.max(0, Math.sin(g.t * 0.4)) > 0.95 ? 1 : g.jaw * 0.95; }
    } else if (g.state === 'crawl') {
      g.aggroT -= dt;
      if (!onFoot || d > 24 || g.aggroT <= 0) g.state = 'retreat';
      else {
        tx = pp.x; tz = pp.z; spd = inW ? 2.6 : 3.2;
        if (d < 3.5) spd = 6.5;
        if (d < 1.9 + g.radius * 0.5 && g.bite <= 0) {
          g.bite = 1.6; g.jaw = 1.2;
          if (Game.damagePlayer) Game.damagePlayer(Math.round(rand(12, 18)), 'gator');
          emit('shoot', { pos: g.pos, dir: null, weapon: 'fists', source: 'gator', fromAI: true });
          chaos('gator', g.pos.x, g.pos.z);
        }
        if (d < 1.6) spd = 0;
      }
    } else if (g.state === 'retreat') {
      tx = g.homeX; tz = g.homeZ; spd = inW ? 2.2 : 2.6;
      if (dist2(g.pos.x, g.pos.z, g.homeX, g.homeZ) < 4) { g.state = isWater(g.homeX, g.homeZ) ? 'lurk' : 'bask'; g.tx = g.homeX; g.tz = g.homeZ; }
    }
    if (spd > 0) {
      var mx = tx - g.pos.x, mz = tz - g.pos.z, ml = Math.sqrt(mx * mx + mz * mz);
      if (ml > 0.2) {
        g.yaw += wrap(Math.atan2(mx, mz) - g.yaw) * Math.min(1, dt * 3);
        g.pos.x += Math.sin(g.yaw) * spd * dt; g.pos.z += Math.cos(g.yaw) * spd * dt;
        collide(g.pos, g.radius * 0.7);
      } else spd = 0;
    }
    g.curSpeed = spd;
    if (g.jaw > 0 && g.bite < 1.3) g.jaw = Math.max(0, g.jaw - dt * 1.5);
    var y = inW ? waterY() - 0.2 : groundY(g.pos.x, g.pos.z);
    g.pos.y = y;
    g.mesh.position.set(g.pos.x, y, g.pos.z);
    g.mesh.rotation.y = g.yaw;
    if (d2 > 70 * 70) return;
    g.ph += dt * (spd > 0 ? 2 + spd * 1.6 : 0.6);
    var s = Math.sin(g.ph), amp = spd > 0 ? 0.55 : 0.05;
    if (inW && spd > 0) { B[6].rotation.z = B[7].rotation.z = 0; B[6].rotation.x = B[8].rotation.x = 0.9; B[7].rotation.x = B[9].rotation.x = 0.9; }
    else { B[6].rotation.x = s * amp; B[9].rotation.x = s * amp; B[7].rotation.x = -s * amp; B[8].rotation.x = -s * amp; }
    B[1].rotation.y = s * (spd > 0 ? 0.12 : 0.02);
    B[2].rotation.y = -Math.sin(g.ph - 0.6) * (inW ? 0.45 : 0.3);
    B[3].rotation.y = -Math.sin(g.ph - 1.4) * (inW ? 0.6 : 0.4);
    B[5].rotation.x = clamp(g.jaw, 0, 1) * 0.6;
    B[4].rotation.x = -clamp(g.jaw, 0, 1) * 0.2;
  }
  function manageGators(dt) {
    var pp = ppos(), i;
    for (i = gators.length - 1; i >= 0; i--) {
      var g = gators[i];
      if (S.peds.indexOf(g) < 0) { gators.splice(i, 1); continue; }
      var d2 = dist2(g.pos.x, g.pos.z, pp.x, pp.z);
      updateGator(g, dt, d2);
      if (d2 > 140 * 140 || (!g.alive && g.deadT > 30)) removeGator(g);
    }
    gatorSpawnT -= dt;
    if (gatorSpawnT <= 0) {
      gatorSpawnT = 4;
      var alive = 0; for (i = 0; i < gators.length; i++) if (gators[i].alive) alive++;
      if (alive < gatorTarget()) trySpawnGator();
    }
  }

  // ---------- wildlife: birds (instanced, 4 draw calls total) ----------
  var birds = [], birdIM = null, birdSpawnT = 1, _o3 = null, MAXG = 14, MAXF = 10;
  function birdGeos() {
    var gb = new GB(false), W = 0xf4f4f4;
    gb.box(0, 0.18, 0, 0.16, 0.14, 0.38, W); gb.box(0, 0.24, -0.02, 0.165, 0.04, 0.3, 0xa9b3bd);
    gb.box(0, 0.27, 0.2, 0.1, 0.1, 0.11, W); gb.box(0, 0.26, 0.29, 0.03, 0.03, 0.08, 0xf2c12e);
    gb.box(-0.045, 0.29, 0.23, 0.012, 0.02, 0.02, 0x111111); gb.box(0.045, 0.29, 0.23, 0.012, 0.02, 0.02, 0x111111);
    gb.box(0, 0.2, -0.24, 0.12, 0.03, 0.1, 0x9aa4ae);
    gb.box(-0.04, 0.06, 0, 0.02, 0.12, 0.02, 0xe8a33a); gb.box(0.04, 0.06, 0, 0.02, 0.12, 0.02, 0xe8a33a);
    var gw = new GB(false);
    gw.box(-0.27, 0.05, 0, 0.42, 0.015, 0.16, 0xc5ced6, 0, { rz: -0.22 }); gw.box(0.27, 0.05, 0, 0.42, 0.015, 0.16, 0xc5ced6, 0, { rz: 0.22 });
    gw.box(-0.52, 0.1, -0.02, 0.12, 0.016, 0.12, 0x222222, 0, { rz: -0.22 }); gw.box(0.52, 0.1, -0.02, 0.12, 0.016, 0.12, 0x222222, 0, { rz: 0.22 });
    var P = 0xf48fb1, fb = new GB(false);
    fb.box(0, 1.0, 0, 0.26, 0.24, 0.45, P); fb.box(0, 1.02, -0.26, 0.15, 0.08, 0.12, 0xe76b95);
    fb.box(-0.04, 0.5, 0, 0.025, 1.0, 0.025, 0xe57399); fb.box(0.04, 0.5, 0, 0.025, 1.0, 0.025, 0xe57399);
    fb.box(0, 1.25, 0.2, 0.05, 0.4, 0.05, P, 0, { rx: 0.3 }); fb.box(0, 1.5, 0.17, 0.05, 0.18, 0.05, P);
    fb.box(0, 1.6, 0.22, 0.08, 0.08, 0.12, P); fb.box(0, 1.57, 0.31, 0.035, 0.05, 0.09, 0x222222, 0, { rx: 0.6 });
    fb.box(0, 1.59, 0.285, 0.036, 0.04, 0.03, 0xf0e0d0);
    var fw = new GB(false);
    fw.box(-0.33, 0.05, 0, 0.46, 0.015, 0.22, 0xf06292, 0, { rz: -0.15 }); fw.box(0.33, 0.05, 0, 0.46, 0.015, 0.22, 0xf06292, 0, { rz: 0.15 });
    fw.box(-0.6, 0.09, -0.03, 0.14, 0.016, 0.18, 0x111111, 0, { rz: -0.15 }); fw.box(0.6, 0.09, -0.03, 0.14, 0.016, 0.18, 0x111111, 0, { rz: 0.15 });
    return [gb.build(), gw.build(), fb.build(), fw.build()];
  }
  function ensureBirdIM() {
    if (birdIM || !Game.scene) return !!birdIM;
    var gs = birdGeos();
    function im(g, m, n) { var x = new THREE.InstancedMesh(g, m, n); x.count = 0; x.frustumCulled = false; if (x.instanceMatrix.setUsage) x.instanceMatrix.setUsage(THREE.DynamicDrawUsage); addToScene(x); return x; }
    birdIM = { gb: im(gs[0], vcMat(false), MAXG), gw: im(gs[1], vcMat(true), MAXG), fb: im(gs[2], vcMat(false), MAXF), fw: im(gs[3], vcMat(true), MAXF) };
    _o3 = new THREE.Object3D(); _o3.rotation.order = 'YXZ';
    return true;
  }
  function spawnBirds(kind, x, z, n) {
    for (var i = 0; i < n; i++) {
      var bx = x + rand(-3, 3), bz = z + rand(-3, 3), w = isWater(bx, bz);
      if (kind === 'flamingo' && w && Math.random() < 0.5) continue;
      birds.push({ kind: kind, x: bx, y: w ? waterY() : groundY(bx, bz), z: bz, yaw: Math.random() * 6.283, state: 'ground', t: rand(0, 3),
        vx: 0, vy: 0, vz: 0, cx: bx, cz: bz, cr: rand(10, 20), ang: Math.random() * 6.283, ph: Math.random() * 6, peck: 0, alt: rand(10, 22), walkT: rand(1, 4), onWater: w });
    }
  }
  var birdScare = { x: 0, z: 0, t: -99 };
  function updateBirds(dt) {
    var pp = ppos(), pl = plr(), i, gN = 0, fN = 0;
    birdSpawnT -= dt;
    if (birdSpawnT <= 0) {
      birdSpawnT = 1.5;
      var cg = 0, cf = 0;
      for (i = 0; i < birds.length; i++) if (birds[i].kind === 'gull') cg++; else cf++;
      var a = Math.random() * 6.283, d = rand(25, 70), x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d, zt = zoneType(x, z);
      var gMax = lowQ() ? 6 : MAXG, fMax = lowQ() ? 4 : MAXF;
      if (inWorld(x, z) && !blocked(x, z, 0.5)) {
        if ((zt === 'beach' || zt === 'marina') && cg < gMax - 3 && Math.random() < 0.6) spawnBirds('gull', x, z, Math.floor(rand(2, 5)));
        else if ((zt === 'beach' || zt === 'swamp') && cf < fMax - 4 && Math.random() < 0.4 && !isWater(x, z)) spawnBirds('flamingo', x, z, Math.floor(rand(2, 6)));
      }
    }
    var running = pl.vehicle ? Math.abs(pl.vehicle.speed || 0) > 3 : !!(Game.input && Game.input.keys && (Game.input.keys.ShiftLeft || Game.input.keys.ShiftRight));
    var threatR = running ? 13 : 6;
    for (i = birds.length - 1; i >= 0; i--) {
      var b = birds[i], d2 = dist2(b.x, b.z, pp.x, pp.z);
      if (d2 > 140 * 140) { birds.splice(i, 1); continue; }
      b.t += dt;
      if (b.state === 'ground') {
        var shot = clock - birdScare.t < 1 && dist2(b.x, b.z, birdScare.x, birdScare.z) < 45 * 45;
        if (d2 < threatR * threatR || shot) {
          b.state = 'fly'; b.t = 0;
          var ax = b.x - pp.x, az = b.z - pp.z, al = Math.sqrt(ax * ax + az * az) || 1;
          var sp = b.kind === 'gull' ? 9 : 7;
          b.vx = ax / al * sp; b.vz = az / al * sp; b.vy = b.kind === 'gull' ? 4 : 3;
          b.yaw = Math.atan2(b.vx, b.vz);
        } else {
          b.walkT -= dt;
          if (b.walkT <= 0) { b.walkT = rand(1.5, 5); b.yaw += rand(-1.5, 1.5); b.peck = Math.random() < 0.4 ? 0.8 : 0; }
          if (b.peck > 0) b.peck -= dt;
          else if (b.walkT > 1) {
            var ws = b.kind === 'gull' ? 0.4 : 0.3, nx = b.x + Math.sin(b.yaw) * ws * dt, nz = b.z + Math.cos(b.yaw) * ws * dt;
            if (isWater(nx, nz) === b.onWater && !blocked(nx, nz, 0.3)) { b.x = nx; b.z = nz; } else b.yaw += 2;
          }
        }
      } else if (b.state === 'fly') {
        b.x += b.vx * dt; b.z += b.vz * dt;
        b.y += b.vy * dt; if (b.y > b.alt) b.vy = Math.max(0, b.vy - dt * 6);
        if (b.t > rand(5, 7)) {
          if (b.kind === 'gull') { b.state = 'circle'; b.cx = b.x - Math.sin(b.ang) * b.cr; b.cz = b.z - Math.cos(b.ang) * b.cr; b.t = 0; }
          else { b.state = 'land'; b.t = 0; }
        }
      } else if (b.state === 'circle') {
        b.ang += dt * 8 / b.cr;
        b.x = b.cx + Math.sin(b.ang) * b.cr; b.z = b.cz + Math.cos(b.ang) * b.cr;
        b.yaw = b.ang + Math.PI / 2; b.y += (b.alt - b.y) * Math.min(1, dt);
        if (b.t > rand(12, 20)) b.state = 'land';
      } else if (b.state === 'land') {
        if (b.kind === 'flamingo') { b.x += Math.sin(b.yaw) * 5 * dt; b.z += Math.cos(b.yaw) * 5 * dt; }
        else { b.ang += dt * 6 / b.cr; b.x = b.cx + Math.sin(b.ang) * b.cr; b.z = b.cz + Math.cos(b.ang) * b.cr; b.yaw = b.ang + Math.PI / 2; }
        b.onWater = isWater(b.x, b.z);
        var gyy = b.onWater ? waterY() : groundY(b.x, b.z);
        b.y -= dt * 3;
        if (b.y <= gyy) {
          if (b.kind === 'flamingo' && b.onWater) b.y = gyy + 0.5;
          else { b.y = gyy; b.state = 'ground'; b.t = 0; }
        }
      }
    }
    if (!ensureBirdIM()) return;
    var o = _o3;
    for (i = 0; i < birds.length; i++) {
      var q = birds[i], fl = q.state !== 'ground', isG = q.kind === 'gull';
      if (isG ? gN >= MAXG : fN >= MAXF) continue;
      var pitch = (!fl && q.peck > 0) ? 0.5 + Math.sin(q.t * 18) * 0.25 : (fl ? -0.1 : 0);
      o.position.set(q.x, q.y, q.z); o.rotation.set(pitch, q.yaw, q.state === 'circle' ? -0.35 : 0); o.scale.set(1, 1, 1);
      o.updateMatrix();
      if (isG) birdIM.gb.setMatrixAt(gN, o.matrix); else birdIM.fb.setMatrixAt(fN, o.matrix);
      if (fl) { q.ph += dt * (isG ? 14 : 9); o.scale.set(1, Math.sin(q.ph) * 2.2, 1); }
      else o.scale.set(0.3, 0.4, 0.8);
      o.position.y += isG ? 0.2 : 1.02;
      o.updateMatrix();
      if (isG) { birdIM.gw.setMatrixAt(gN, o.matrix); gN++; } else { birdIM.fw.setMatrixAt(fN, o.matrix); fN++; }
    }
    birdIM.gb.count = gN; birdIM.gw.count = gN; birdIM.fb.count = fN; birdIM.fw.count = fN;
    birdIM.gb.instanceMatrix.needsUpdate = true; birdIM.gw.instanceMatrix.needsUpdate = true;
    birdIM.fb.instanceMatrix.needsUpdate = true; birdIM.fw.instanceMatrix.needsUpdate = true;
  }

  // ---------- cops on foot ----------
  function lineClear(ax, az, bx, bz) {
    var w = Game.world;
    if (!w || !w.collide) return true;
    var dx = bx - ax, dz = bz - az, d = Math.sqrt(dx * dx + dz * dz), n = Math.min(14, Math.ceil(d / 2.5));
    for (var i = 1; i < n; i++) {
      var t = i / n;
      if (w.collide(ax + dx * t, az + dz * t, 0.15)) return false;
    }
    return true;
  }

  function makeCop(x, z, swat) {
    var look = genLook('city', swat ? 'swat' : 'cop');
    var hm = makeHuman(look, 1);
    var bs = swat ? 1.06 : 1;
    hm.mesh.scale.set(bs * (look.height || 1), bs * (look.height || 1), bs * (look.height || 1));
    var cop = {
      id: ++pedIdCounter, look: look, mesh: hm.mesh, rig: hm.rig, pos: new THREE.Vector3(x, groundY(x, z), z), yaw: 0, hp: swat ? 150 : 70, radius: 0.4, swat: !!swat, baseS: bs,
      alive: true, state: 'chase', isCop: true, cool: rand(0.5, 1.5), aiming: false, crouch: false,
      ph: 0, vx: 0, vz: 0, deadT: 0, fall: 0, curSpeed: 0, strafe: Math.random() * 6, tx: x, tz: z, idle: 0, speed: 1.6,
      mode: 0, modeT: 0, cx: x, cz: z, sdir: 1, mode2: 0, sx: x, sz: z, sT: 0
    };
    cop.takeHit = function (dmg, source) {
      if (!cop.alive) return;
      cop.hp -= dmg; cop.hitT = 0.3;
      if (source === 'player' && copHitCool <= 0) { copHitCool = 3; crime(2); }
      if (cop.hp <= 0) killEntity(cop, source, true);
    };
    initSocial(cop);
    hm.mesh.position.copy(cop.pos);
    hm.mesh.castShadow = shadowsOn();
    addToScene(hm.mesh);
    S.cops.push(cop);
    return cop;
  }

  function findCover(c, pp) {
    var cols = Game.world && Game.world.colliders;
    if (!cols) return false;
    var best = 1e9, found = false, i, b;
    for (i = 0; i < cols.length; i++) {
      b = cols[i];
      var hx = (b.maxX - b.minX) * 0.5, hz = (b.maxZ - b.minZ) * 0.5;
      if (hx > 14 || hz > 14) continue;
      if (typeof b.h === 'number' && b.h < 1.4) continue;
      var mx = (b.minX + b.maxX) * 0.5, mz = (b.minZ + b.maxZ) * 0.5;
      var d2 = dist2(mx, mz, c.pos.x, c.pos.z);
      if (d2 > 16 * 16 || d2 >= best) continue;
      var dx = mx - pp.x, dz = mz - pp.z, l = Math.sqrt(dx * dx + dz * dz) || 1;
      dx /= l; dz /= l;
      var ext = Math.abs(dx) * hx + Math.abs(dz) * hz + 1.0;
      var px = mx + dx * ext, pz = mz + dz * ext;
      if (dist2(px, pz, pp.x, pp.z) < 36) continue;
      best = d2; found = true; c.cx = px; c.cz = pz;
    }
    return found;
  }
  function searchPoint(o) {
    var s = S.search;
    if (!s) { o.sx = lastKX + rand(-6, 6); o.sz = lastKZ + rand(-6, 6); return; }
    for (var i = 0; i < 6; i++) {
      var a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * s.r, x = s.x + Math.sin(a) * r, z = s.z + Math.cos(a) * r;
      if (!isWater(x, z) && !blocked(x, z, 1)) { o.sx = x; o.sz = z; return; }
    }
    o.sx = s.x; o.sz = s.z;
  }

  function updateCop(c, dt, near) {
    if (!c.alive) { updateDead(c, dt); return; }
    var p = plr(), pp = ppos(), w = p.wanted || 0;
    if (w <= 0 || p.alive === false) {
      c.state = 'walk'; c.aiming = false; c.crouch = false;
      if (c.idle > 0) { c.idle -= dt; c.curSpeed = 0; }
      else {
        var dx0 = c.tx - c.pos.x, dz0 = c.tz - c.pos.z;
        if (dx0 * dx0 + dz0 * dz0 < 2.5 * 2.5) { pickWanderTarget(c); c.idle = rand(0.5, 3); }
        else if (moveHuman(c, dt, dx0, dz0, 1.6, 8)) pickWanderTarget(c);
      }
    } else if (!seen) {
      // search behaviour: sweep points in the search circle / last known position
      c.state = 'search'; c.aiming = false; c.crouch = false;
      c.sT -= dt;
      var sdx = c.sx - c.pos.x, sdz = c.sz - c.pos.z;
      if (c.sT <= 0 || sdx * sdx + sdz * sdz < 3 * 3) { searchPoint(c); c.sT = rand(5, 9); sdx = c.sx - c.pos.x; sdz = c.sz - c.pos.z; }
      if (moveHuman(c, dt, sdx, sdz, 3.0 + w * 0.2, 8)) c.sT = 0;
    } else {
      c.state = 'chase';
      var dx = pp.x - c.pos.x, dz = pp.z - c.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 0.001;
      var arrest = (w <= 2 && !p.vehicle);
      var stop = p.vehicle ? 8 : 11;
      var spd = 3.6 + w * 0.45 + (c.swat ? 0.5 : 0);
      c.aiming = d < 26 && !(arrest && d < 4);
      if (arrest) {
        c.crouch = false;
        if (d > 1.6) moveHuman(c, dt, dx, dz, spd, 12); else c.curSpeed = 0;
      } else if (d > stop + 1) {
        c.mode = 0; c.modeT = 0; c.crouch = false;
        moveHuman(c, dt, dx, dz, spd, 12);
      } else {
        c.modeT -= dt;
        if (c.modeT <= 0) {
          if (c.mode !== 1 && Math.random() < 0.6 && findCover(c, pp)) { c.mode = 1; c.modeT = rand(2, 3.5); }
          else { c.mode = 2; c.modeT = rand(2, 4); c.sdir = Math.random() < 0.5 ? -1 : 1; }
        }
        if (c.mode === 1) {
          var cdx = c.cx - c.pos.x, cdz = c.cz - c.pos.z;
          if (cdx * cdx + cdz * cdz > 0.6) { moveHuman(c, dt, cdx, cdz, spd, 12); c.crouch = false; }
          else { c.curSpeed = 0; c.crouch = true; }
        } else {
          c.crouch = false;
          c.curSpeed = 0.6;
          c.pos.x += (dz / d) * c.sdir * 1.8 * dt;
          c.pos.z -= (dx / d) * c.sdir * 1.8 * dt;
          collide(c.pos, c.radius);
        }
      }
      if (d < 26) c.yaw += wrap(Math.atan2(dx, dz) - c.yaw) * Math.min(1, dt * 10);
      c.cool -= dt;
      if (c.cool <= 0 && d < 26) {
        c.cool = rand(0.8, 1.5) * (c.swat ? 0.75 : 1);
        if (lineClear(c.pos.x, c.pos.z, pp.x, pp.z)) {
          var chance = clamp(0.55 - d * 0.012 + w * 0.04 + (c.swat ? 0.1 : 0), 0.12, 0.75);
          if (p.vehicle && Math.abs(p.vehicle.speed || 0) > 12) chance *= 0.5;
          if (arrest) chance *= d < 4 ? 0 : 0.5;
          if (chance > 0) emit('shoot', { pos: c.pos, dir: null, weapon: c.swat ? 'smg' : 'pistol', source: 'cop', fromAI: true });
          if (Math.random() < chance && Game.damagePlayer)
            Game.damagePlayer(Math.round((rand(3, 6) + w * 1.2) * (c.swat ? 1.4 : 1)), 'cop');
        }
      }
    }
    if (near) c.pos.y = groundY(c.pos.x, c.pos.z);
    c.mesh.position.set(c.pos.x, c.pos.y || 0, c.pos.z);
    c.mesh.rotation.y = c.yaw;
    if (near) poseHuman(c, dt, c.curSpeed);
    if (((frame + c.id) & 7) === 0) { var cl = dist2(c.pos.x, c.pos.z, pp.x, pp.z) < 30 * 30 ? 0 : 1; if (cl !== c.mesh.userData.lod) setLod(c, cl); }
  }

  function removeCop(c) {
    rmFromScene(c.mesh);
    var i = S.cops.indexOf(c); if (i >= 0) S.cops.splice(i, 1);
    if (c.mesh.geometry) c.mesh.geometry.dispose();
    if (c.mesh.skeleton && c.mesh.skeleton.dispose) c.mesh.skeleton.dispose();
  }

  // ---------- vehicle driving ----------
  var fwdSign = 1, steerSign = 1, calSteer = 0, calFwd = 0;
  function headingOf(v) { return fwdSign === 1 ? v.yaw : v.yaw + Math.PI; }
  function yawForHeading(h) { return fwdSign === 1 ? h : h - Math.PI; }
  function calibrate(v) {
    var a = v._ai;
    if (!a) return;
    var sp = v.speed || 0;
    if (a.lastYaw !== undefined && Math.abs(sp) > 3) {
      var sg = sp > 0 ? 1 : -1;
      calSteer += (a.sraw || 0) * wrap(v.yaw - a.lastYaw) * sg;
      var mx = v.pos.x - a.lastX, mz = v.pos.z - a.lastZ;
      calFwd += (mx * Math.sin(v.yaw) + mz * Math.cos(v.yaw)) * sg;
      if (Math.abs(calSteer) > 0.25) { if (calSteer < 0) steerSign = -steerSign; calSteer = 0; }
      if (Math.abs(calFwd) > 6) { if (calFwd < 0) fwdSign = -fwdSign; calFwd = 0; }
    }
    a.lastYaw = v.yaw; a.lastX = v.pos.x; a.lastZ = v.pos.z;
  }
  function steerTo(v, tx, tz) {
    var e = wrap(Math.atan2(tx - v.pos.x, tz - v.pos.z) - headingOf(v));
    var sraw = clamp(e * 1.8, -1, 1);
    v._ai = v._ai || {};
    v._ai.sraw = sraw;
    v.control.steer = sraw * steerSign;
    return e;
  }

  var sObs = 1e9, sSwerve = 0, sYield = false, sFoot = false;
  function awayFrom(L, mag) { return L > 0 ? -mag : mag; }
  function scanAhead(v) {
    var h = headingOf(v), fx = Math.sin(h), fz = Math.cos(h), sp = Math.max(0, v.speed);
    var look = 7 + sp * 0.9;
    sObs = 1e9; sSwerve = 0; sYield = false; sFoot = false;
    var px = v.pos.x, pz = v.pos.z, i, o, rx, rz, al, L, aL;
    var p = plr(), pp = ppos();
    if (!p.vehicle && p.alive !== false) {
      rx = pp.x - px; rz = pp.z - pz; al = rx * fx + rz * fz; L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      if (al > 1 && al < look + 8 && aL < 2.8) {
        sFoot = true; sSwerve = awayFrom(L, 2.3);
        if (aL < 1.8 && al < look && al < sObs) sObs = al;
      }
    }
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i]; if (!o.alive || !o.pos) continue;
      rx = o.pos.x - px; rz = o.pos.z - pz;
      if (rx > 30 || rx < -30 || rz > 30 || rz < -30) continue;
      al = rx * fx + rz * fz; if (al < 1 || al > look) continue;
      L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      if (aL < 1.5 && al < sObs) { sObs = al; if (sSwerve === 0) sSwerve = awayFrom(L, 1.4); }
    }
    for (i = 0; i < S.cops.length; i++) {
      o = S.cops[i]; if (!o.alive) continue;
      rx = o.pos.x - px; rz = o.pos.z - pz;
      if (rx > 30 || rx < -30 || rz > 30 || rz < -30) continue;
      al = rx * fx + rz * fz; if (al < 1 || al > look) continue;
      L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      if (aL < 1.5 && al < sObs) sObs = al;
    }
    for (i = 0; i < S.vehicles.length; i++) {
      o = S.vehicles[i];
      if (o === v || !o.pos) continue;
      rx = o.pos.x - px; rz = o.pos.z - pz;
      if (rx > 40 || rx < -40 || rz > 40 || rz < -40) continue;
      al = rx * fx + rz * fz;
      if (al < 1) continue;
      L = rx * fz - rz * fx; aL = L < 0 ? -L : L;
      var rad = 2.0 + (o.radius || 1.2) * 0.5;
      if (o.driver === 'player') {
        if (al < 30 && aL < 3.4 && Math.abs(o.speed || 0) > 5) { sSwerve = awayFrom(L, 2.4); }
        if (al < look && aL < rad && al < sObs) sObs = al;
        continue;
      }
      var ohx = Math.sin(o.yaw), ohz = Math.cos(o.yaw);
      if (fwdSign === -1) { ohx = -ohx; ohz = -ohz; }
      if ((o.speed || 0) < 0) { ohx = -ohx; ohz = -ohz; }
      var dot = ohx * fx + ohz * fz;
      if (dot > 0.5) { if (al < look && aL < rad && al < sObs) sObs = al; }
      else if (dot < -0.5) { if (al < look && aL < 1.4 && al < sObs) sObs = al; }
      else {
        if (al < look && aL < 2.2 && al < sObs) sObs = al;
        else if (al < 15 && aL < 8 && Math.abs(o.speed || 0) > 1.5 && o.driver !== 'cop') sYield = true;
      }
    }
  }

  function removeVehicle(v) {
    if (v.driver === 'player') return;
    var V = Game.vehicle;
    if (V && typeof V.remove === 'function') { try { V.remove(v); } catch (e) {} }
    rmFromScene(v.mesh);
    var i = S.vehicles.indexOf(v); if (i >= 0) S.vehicles.splice(i, 1);
    v._aiRemoved = true;
  }

  // ---------- AI traffic ----------
  var traffic = [];
  var CAR_TYPES = ['sedan', 'sedan', 'sports', 'suv', 'truck', 'pickup', 'pickup'];
  function pickCarType() {
    var r = Math.random(), t;
    if (r < 0.1 && hasType('motorbike')) t = 'motorbike';
    else if (r < 0.2 && hasType('convertible')) t = 'convertible';
    else if (r < 0.3 && hasType('muscle')) t = 'muscle';
    else if (r < 0.38 && hasType('van')) t = 'van';
    else if (r < 0.43 && hasType('taxi')) t = 'taxi';
    else if (r < 0.46 && hasType('bus')) t = 'bus';
    else if (r < 0.48 && hasType('limo')) t = 'limo';
    else if (r < 0.495 && hasType('ambulance')) t = 'ambulance';
    else if (r < 0.51 && hasType('supercar')) t = 'supercar';
    else if (r < 0.52 && hasType('icecream')) t = 'icecream';
    else if (r < 0.525 && hasType('monster')) t = 'monster';
    else t = pick(CAR_TYPES);
    if (isBoatType(t) || t === 'police') t = 'sedan';
    return t;
  }
  function nearestWP(loop, x, z) {
    var bi = 0, bd = 1e12;
    for (var i = 0; i < loop.length; i++) {
      var d = dist2(loop[i].x, loop[i].z, x, z);
      if (d < bd) { bd = d; bi = i; }
    }
    return bi;
  }
  function makeTrafficEntry(v, loop, idx, cruise) {
    return { v: v, loop: loop, idx: idx, blockT: 0, pushT: 0, cruise: cruise, stuckT: 0, lane: rand(-0.7, 0.7), swerve: 0,
      yieldT: 0, noYield: 0, honkT: 0, honkCool: rand(0, 3) };
  }
  var trafficSpawnT = 0;
  function spawnTrafficCar() {
    if (!vehOK() || !worldOK()) return null;
    var roads = Game.world.roads;
    if (!roads || !roads.length) return null;
    var pp = ppos(), mn = TRAFFIC_SPAWN_MIN * TRAFFIC_SPAWN_MIN, mx = TRAFFIC_SPAWN_MAX * TRAFFIC_SPAWN_MAX;
    // reservoir-sample a waypoint from ALL loops within the spawn ring
    var bl = null, bi = 0, cnt = 0, i, j;
    for (i = 0; i < roads.length; i++) {
      var lp = roads[i];
      if (!lp || lp.length < 3) continue;
      for (j = 0; j < lp.length; j++) {
        var d2 = dist2(lp[j].x, lp[j].z, pp.x, pp.z);
        if (d2 < mn || d2 > mx) continue;
        cnt++;
        if (Math.random() < 1 / cnt) { bl = lp; bi = j; }
      }
    }
    if (!bl) return null;
    var wp = bl[bi];
    if (isWater(wp.x, wp.z) && groundY(wp.x, wp.z) <= 0) return null;
    for (i = 0; i < S.vehicles.length; i++) {
      var o = S.vehicles[i];
      if (o.pos && dist2(o.pos.x, o.pos.z, wp.x, wp.z) < 49) return null;
    }
    var nx = bl[(bi + 1) % bl.length];
    var yaw = yawForHeading(Math.atan2(nx.x - wp.x, nx.z - wp.z));
    var v = Game.vehicle.spawn(pickCarType(), wp.x, wp.z, yaw, { ai: true });
    if (!v) return null;
    v.driver = 'ai';
    v.speed = 0;
    v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
    var t = makeTrafficEntry(v, bl, (bi + 1) % bl.length, (v.type === 'motorbike' ? rand(10, 15) : rand(8, 13)));
    traffic.push(t);
    return t;
  }

  function updateTrafficCar(t, dt) {
    var v = t.v, L = t.loop, n = L.length;
    calibrate(v);
    var wp = L[t.idx];
    var dd = dist2(wp.x, wp.z, v.pos.x, v.pos.z);
    if (dd > 35 * 35) { t.idx = (nearestWP(L, v.pos.x, v.pos.z) + 1) % n; wp = L[t.idx]; dd = dist2(wp.x, wp.z, v.pos.x, v.pos.z); }
    if (dd < 8 * 8) { t.idx = (t.idx + 1) % n; wp = L[t.idx]; dd = dist2(wp.x, wp.z, v.pos.x, v.pos.z); }
    var pv = L[(t.idx + n - 1) % n], nx = L[(t.idx + 1) % n];
    scanAhead(v);
    if (t.pushT > 0) { t.pushT -= dt; sObs = 1e9; sYield = false; }
    var sp = Math.max(0, v.speed), look = 7 + sp * 0.9;
    var sdx = wp.x - pv.x, sdz = wp.z - pv.z, sl = Math.sqrt(sdx * sdx + sdz * sdz) || 1;
    t.swerve += (sSwerve - t.swerve) * Math.min(1, dt * 2.5);
    var off = clamp(t.lane + t.swerve, -3.2, 3.2);
    var tx = wp.x + sdz / sl * off, tz = wp.z - sdx / sl * off;
    var d = Math.sqrt(dd);
    if (d < 16) { var b = (1 - d / 16) * 0.5; tx += (nx.x - wp.x) * b; tz += (nx.z - wp.z) * b; }
    var e = steerTo(v, tx, tz);
    var target = t.cruise, ae = Math.abs(e);
    if (ae > 0.35) target *= 0.55;
    if (ae > 0.9) target *= 0.6;
    if (d < 25) {
      var turn = Math.abs(wrap(Math.atan2(nx.x - wp.x, nx.z - wp.z) - Math.atan2(sdx, sdz)));
      target *= 1 - Math.min(0.5, turn * 0.6);
    }
    if (t.noYield > 0) t.noYield -= dt;
    var yielding = false;
    if (sYield && t.noYield <= 0) {
      t.yieldT += dt;
      if (t.yieldT > 3.5) { t.noYield = 5; t.yieldT = 0; } else yielding = true;
    } else t.yieldT = Math.max(0, t.yieldT - dt);
    var c = v.control, wantThr = 0, wantBrk = 0;
    if (sObs < 1e8) {
      t.blockT += dt;
      var stopD = 4 + sp * 0.6;
      wantBrk = sObs < stopD ? 1 : clamp((look - sObs) / look, 0.15, 0.8);
      if (t.blockT > 6) { t.blockT = 0; t.pushT = 3; }
    } else {
      t.blockT = Math.max(0, t.blockT - dt);
      if (yielding) { wantBrk = sp > 2 ? 0.6 : 1; }
      else if (v.speed < target) wantThr = 0.8;
      else wantBrk = v.speed > target + 3 ? 0.4 : 0;
    }
    c.throttle += (wantThr - (c.throttle || 0)) * Math.min(1, dt * 5);
    c.brake += (wantBrk - (c.brake || 0)) * Math.min(1, dt * 8);
    t.honkCool -= dt;
    if (sObs < 1e8 && Math.abs(v.speed) < 1.2) t.honkT += dt; else t.honkT = Math.max(0, t.honkT - dt);
    if (t.honkCool <= 0 && ((t.honkT > 1.8) || (sFoot && sObs < 12 && sp > 3))) {
      t.honkCool = rand(3, 6); t.honkT = 0;
      if (dist2(v.pos.x, v.pos.z, ppos().x, ppos().z) < 90 * 90) emit('honk', { pos: v.pos });
    }
    if (Math.abs(v.speed) < 0.4 && sObs > 1e8 && !yielding) t.stuckT += dt; else t.stuckT = 0;
    if (t.stuckT > 5) {
      c.throttle = -0.8; c.brake = 0; c.steer = -c.steer;
      if (t.stuckT > 7.5) { t.stuckT = 0; t.idx = (nearestWP(L, v.pos.x, v.pos.z) + 1) % n; }
    }
  }

  function manageTraffic(dt) {
    if (!vehOK()) return;
    var pp = ppos(), i, count = 0, target = trafficTarget();
    for (i = traffic.length - 1; i >= 0; i--) {
      var t = traffic[i], v = t.v;
      if (v._aiRemoved || S.vehicles.indexOf(v) < 0) { traffic.splice(i, 1); continue; }
      if (v.driver !== 'ai') { traffic.splice(i, 1); continue; }
      if (v.dead) {
        v.control.throttle = 0; v.control.brake = 1;
        v._wreckT = (v._wreckT || 0) + dt;
        if (v._wreckT > 20 && dist2(v.pos.x, v.pos.z, pp.x, pp.z) > 45 * 45) removeVehicle(v);
        else if (v._wreckT > 60) removeVehicle(v);
        if (v._aiRemoved || v._wreckT > 3) traffic.splice(i, 1);
        continue;
      }
      if (dist2(v.pos.x, v.pos.z, pp.x, pp.z) > TRAFFIC_DESPAWN * TRAFFIC_DESPAWN) { removeVehicle(v); traffic.splice(i, 1); continue; }
      updateTrafficCar(t, dt);
      count++;
    }
    trafficSpawnT -= dt;
    if (count < target && trafficSpawnT <= 0) { trafficSpawnT = 0.25; spawnTrafficCar(); }
  }

  // ---------- AI boats (water waypoint loops sampled from world.isWater) ----------
  var boatLoops = null, boatLoopKey = -1, boats = [], boatSpawnT = 2;
  function boatsEnabled() { return vehOK() && hasType('boat') && Game.world && typeof Game.world.isWater === 'function'; }
  function buildBoatLoops() {
    var half = worldHalf(), key = half;
    if (boatLoops && boatLoopKey === key) return boatLoops;
    boatLoops = []; boatLoopKey = key;
    var cells = [], step = 14, x, z, i, k;
    for (x = -half + 10; x < half - 10; x += step) for (z = -half + 10; z < half - 10; z += step) if (isWater(x, z)) cells.push(x, z);
    var nCells = cells.length / 2;
    for (var tries = 0; tries < 220 && boatLoops.length < 14 && nCells; tries++) {
      var ci = Math.floor(Math.random() * nCells), cx = cells[ci * 2], cz = cells[ci * 2 + 1];
      var far = true;
      for (k = 0; k < boatLoops.length; k++) if (dist2(cx, cz, boatLoops[k].cx, boatLoops[k].cz) < 55 * 55) { far = false; break; }
      if (!far) continue;
      var R = rand(16, 40), ry = rand(0.6, 1.0), rot0 = Math.random() * 6.283, pts = [], ok = true, N = 10;
      for (i = 0; i < N && ok; i++) {
        var a = i / N * 6.283, lx = Math.sin(a) * R, lz = Math.cos(a) * R * ry;
        var px = cx + lx * Math.cos(rot0) - lz * Math.sin(rot0), pz = cz + lx * Math.sin(rot0) + lz * Math.cos(rot0);
        if (!isWater(px, pz) || !isWater(px + 4, pz) || !isWater(px - 4, pz) || !isWater(px, pz + 4) || !isWater(px, pz - 4)) ok = false;
        pts.push({ x: px, z: pz });
      }
      if (!ok) continue;
      for (i = 0; i < N && ok; i++) { var A = pts[i], Bq = pts[(i + 1) % N]; if (!isWater((A.x + Bq.x) / 2, (A.z + Bq.z) / 2)) ok = false; }
      if (ok) boatLoops.push({ pts: pts, cx: cx, cz: cz });
    }
    return boatLoops;
  }
  function spawnBoat() {
    if (!boatsEnabled()) return null;
    var loops = buildBoatLoops(), pp = ppos(), bl = null, bi = 0, cnt = 0, i, j;
    for (i = 0; i < loops.length; i++) for (j = 0; j < loops[i].pts.length; j++) {
      var q = loops[i].pts[j], d2 = dist2(q.x, q.z, pp.x, pp.z);
      if (d2 < 40 * 40 || d2 > 180 * 180) continue;
      cnt++; if (Math.random() < 1 / cnt) { bl = loops[i]; bi = j; }
    }
    if (!bl) return null;
    var wp = bl.pts[bi], nx = bl.pts[(bi + 1) % bl.pts.length];
    for (i = 0; i < S.vehicles.length; i++) { var o = S.vehicles[i]; if (o.pos && dist2(o.pos.x, o.pos.z, wp.x, wp.z) < 100) return null; }
    var v = Game.vehicle.spawn('boat', wp.x, wp.z, yawForHeading(Math.atan2(nx.x - wp.x, nx.z - wp.z)), { ai: true });
    if (!v) return null;
    v.driver = 'ai'; v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
    var b = { v: v, loop: bl.pts, idx: (bi + 1) % bl.pts.length, cruise: rand(7, 12), stuckT: 0 };
    boats.push(b);
    return b;
  }
  function manageBoats(dt) {
    if (!boatsEnabled()) return;
    var pp = ppos(), i, n = 0;
    for (i = boats.length - 1; i >= 0; i--) {
      var b = boats[i], v = b.v;
      if (v._aiRemoved || S.vehicles.indexOf(v) < 0 || v.driver !== 'ai') { boats.splice(i, 1); continue; }
      if (v.dead) { v._wreckT = (v._wreckT || 0) + dt; if (v._wreckT > 20 && dist2(v.pos.x, v.pos.z, pp.x, pp.z) > 45 * 45) { removeVehicle(v); boats.splice(i, 1); } continue; }
      if (dist2(v.pos.x, v.pos.z, pp.x, pp.z) > 230 * 230) { removeVehicle(v); boats.splice(i, 1); continue; }
      calibrate(v);
      var L = b.loop, wp = L[b.idx];
      if (dist2(wp.x, wp.z, v.pos.x, v.pos.z) < 9 * 9) { b.idx = (b.idx + 1) % L.length; wp = L[b.idx]; }
      var e = steerTo(v, wp.x, wp.z);
      scanAhead(v);
      var c = v.control;
      if (sObs < 14) { c.throttle = 0; c.brake = 0.8; }
      else if (v.speed < b.cruise * (Math.abs(e) > 0.6 ? 0.6 : 1)) { c.throttle = 0.7; c.brake = 0; }
      else { c.throttle = 0; c.brake = 0.1; }
      if (Math.abs(v.speed) < 0.5 && sObs > 14) b.stuckT += dt; else b.stuckT = 0;
      if (b.stuckT > 6) { b.stuckT = 0; b.idx = (b.idx + 1) % L.length; }
      n++;
    }
    boatSpawnT -= dt;
    if (n < boatTarget() && boatSpawnT <= 0) { boatSpawnT = 2; spawnBoat(); }
  }

  // ---------- police cars & boats ----------
  var copCars = [];
  function copEnt(v) { return { v: v, mode: 'chase', rev: 0, stuckT: 0, cool: rand(1, 2), loop: null, idx: 0, sx: v.pos.x, sz: v.pos.z, sT: 0, boat: isBoatVeh(v) }; }

  function spawnCopCar() {
    if (!vehOK()) return null;
    var pp = ppos(), x, z, yaw = 0, found = false, i;
    var w = Game.world, s = S.search, cx = s ? s.x : (seen ? pp.x : lastKX), cz = s ? s.z : (seen ? pp.z : lastKZ);
    for (i = 0; i < 16 && w && w.randomRoadPoint; i++) {
      var r = w.randomRoadPoint();
      if (!r) continue;
      var d2 = dist2(r.x, r.z, pp.x, pp.z), dc = dist2(r.x, r.z, cx, cz);
      if (d2 > 110 * 110 && dc < 220 * 220 && !isWater(r.x, r.z) && (i > 10 || !lineClear(r.x, r.z, pp.x, pp.z))) { x = r.x; z = r.z; yaw = r.yaw || 0; found = true; break; }
    }
    if (!found && !seen) return null;
    if (!found) {
      for (i = 0; i < 8 && !found; i++) {
        var a = Math.random() * 6.283;
        x = pp.x + Math.sin(a) * 130; z = pp.z + Math.cos(a) * 130;
        if (!isWater(x, z) && !blocked(x, z, 2)) found = true;
      }
      yaw = yawForHeading(Math.atan2(pp.x - x, pp.z - z));
    }
    var v = Game.vehicle.spawn('police', x, z, yaw, { ai: true });
    if (!v) return null;
    v.driver = 'cop'; v.isCop = true;
    v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
    // v7: this car only (clone of the shared spec): ~85% top speed and lighter, so rams hurt the player less
    if (v.spec) { v.spec = Object.assign({}, v.spec); v.spec.maxSpeed = Math.round(v.spec.maxSpeed * COP_SPEED_FRAC); v.spec.mass = (v.spec.mass || 1) * 0.7; }
    var ent = copEnt(v);
    copCars.push(ent);
    return ent;
  }
  function spawnPoliceBoat() {
    if (!boatsEnabled()) return null;
    var pp = ppos();
    for (var i = 0; i < 14; i++) {
      var a = Math.random() * 6.283, d = rand(60, 120), x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d;
      if (!isWater(x, z) || !isWater(x + 4, z) || !isWater(x, z + 4)) continue;
      var v = Game.vehicle.spawn('boat', x, z, yawForHeading(Math.atan2(pp.x - x, pp.z - z)), { ai: true, police: true, driver: 'cop' });
      if (!v) return null;
      v.driver = 'cop'; v.isCop = true; v.control = v.control || { throttle: 0, steer: 0, brake: 0 };
      var ent = copEnt(v); ent.boat = true;
      copCars.push(ent);
      return ent;
    }
    return null;
  }

  function updateCopCar(ent, dt) {
    var v = ent.v, p = plr(), pp = ppos(), w = p.wanted || 0, c = v.control;
    calibrate(v);
    if (w <= 0 || p.alive === false) {
      if (ent.boat && w <= 0 && dist2(v.pos.x, v.pos.z, pp.x, pp.z) > 35 * 35) { removeVehicle(v); ent.mode = 'done'; return; }
      v.driver = 'ai';
      if (ent.boat) {
        var lps = boatsEnabled() ? buildBoatLoops() : [], best = null, bd = 1e12;
        for (var k = 0; k < lps.length; k++) { var dd = dist2(lps[k].cx, lps[k].cz, v.pos.x, v.pos.z); if (dd < bd) { bd = dd; best = lps[k]; } }
        if (best) boats.push({ v: v, loop: best.pts, idx: nearestWP(best.pts, v.pos.x, v.pos.z), cruise: 9, stuckT: 0 });
        else { c.throttle = 0; c.brake = 1; }
      } else {
        var roads = worldOK() && Game.world.roads, loop = roads && roads.length ? pick(roads) : null;
        if (loop && loop.length > 2) traffic.push(makeTrafficEntry(v, loop, (nearestWP(loop, v.pos.x, v.pos.z) + 1) % loop.length, 10));
        else { c.throttle = 0; c.brake = 1; }
      }
      ent.mode = 'done';
      return;
    }
    var tx, tz, pv = p.vehicle, dx, dz, d;
    if (seen) {
      tx = pp.x; tz = pp.z;
      if (pv && pv.pos) {
        var sg = fwdSign === 1 ? 1 : -1;
        tx += Math.sin(pv.yaw) * (pv.speed || 0) * 0.5 * sg;
        tz += Math.cos(pv.yaw) * (pv.speed || 0) * 0.5 * sg;
      }
    } else {
      ent.sT -= dt;
      if (ent.sT <= 0 || dist2(ent.sx, ent.sz, v.pos.x, v.pos.z) < 10 * 10) { searchPoint(ent); ent.sT = rand(8, 14); }
      tx = ent.sx; tz = ent.sz;
    }
    dx = pp.x - v.pos.x; dz = pp.z - v.pos.z; d = Math.sqrt(dx * dx + dz * dz);
    if (ent.rev > 0) {
      ent.rev -= dt;
      c.throttle = -1; c.brake = 0; c.steer = -(c.steer || 0);
    } else {
      if (ent.coolOff > 0 && pv && !ent.boat) {   // v7: after contact trail behind the player instead of ramming again
        ent.coolOff -= dt;
        var hb = headingOf(pv);
        tx = pp.x - Math.sin(hb) * 16; tz = pp.z - Math.cos(hb) * 16;
      }
      var e = steerTo(v, tx, tz);
      var maxSp = seen ? 16 + w * 3 : 10 + w * 2;
      if (pv && pv.spec && pv.spec.maxSpeed) maxSp = Math.min(maxSp, pv.spec.maxSpeed * COP_SPEED_FRAC);
      if (ent.boat) maxSp = Math.min(maxSp + 4, 22);
      if (pv && !ent.boat && d < 12) maxSp = Math.min(maxSp, Math.max(7, Math.abs(pv.speed || 0) * 0.9));
      if (pv && !ent.boat && d < 4.5 && !(ent.coolOff > 0)) { ent.coolOff = 3; ent.rev = 0.8; }
      if (seen && !pv && d < 14) maxSp = 5;
      // v7: never drive into water (land cars stop at the edge / pier end); boats turn away from shore
      var fh = headingOf(v), look = 9 + Math.abs(v.speed || 0) * 0.7, ax = v.pos.x + Math.sin(fh) * look, az = v.pos.z + Math.cos(fh) * look, wetAhead = isWater(ax, az);
      if (!ent.boat && wetAhead) { c.throttle = 0; c.brake = 1; c.steer = 0; ent.stuckT = 0; ent.rev = 0; return; }
      if (ent.boat && !wetAhead === false) { /* open water ahead */ }
      if (ent.boat && !wetAhead) {
        var lx = v.pos.x + Math.sin(fh + 0.8) * look, lz = v.pos.z + Math.cos(fh + 0.8) * look, rx = v.pos.x + Math.sin(fh - 0.8) * look, rz = v.pos.z + Math.cos(fh - 0.8) * look;
        var lw = isWater(lx, lz), rw = isWater(rx, rz);
        c.steer = (lw ? 1 : rw ? -1 : 1) * steerSign; c.throttle = 0.3; c.brake = 0.2; ent.stuckT = 0;
        return;
      }
      if (seen && !pv && d < 7) { c.throttle = 0; c.brake = 1; }
      else if (v.speed < maxSp) { c.throttle = Math.abs(e) > 1.8 ? 0.4 : 1; c.brake = 0; }
      else { c.throttle = 0; c.brake = 0.3; }
      if (Math.abs(e) > 0.7 && v.speed > 14) { c.throttle = 0.2; c.brake = 0.3; }
      if (ent.boat && !isWater(pp.x, pp.z) && d < 28) { c.throttle = 0; c.brake = 0.6; }
      if (Math.abs(v.speed) < 1 && d > 9) ent.stuckT += dt; else ent.stuckT = 0;
      if (ent.stuckT > 1.5) { ent.rev = 1.4; ent.stuckT = 0; if (!seen) ent.sT = 0; }
    }
    ent.cool -= dt;
    if (ent.cool <= 0 && d < 24 && seen) {
      ent.cool = rand(1.2, 2.2);
      if (lineClear(v.pos.x, v.pos.z, pp.x, pp.z) && w >= 2) {
        emit('shoot', { pos: v.pos, dir: null, weapon: 'pistol', source: 'cop', fromAI: true });
        if (Math.random() < 0.35 && Game.damagePlayer) Game.damagePlayer(Math.round(rand(3, 5)), 'cop');
      }
    }
  }

  var copCarSpawnT = 0, copSpawnT = 0, polBoatT = 3;
  function manageCopCars(dt) {
    var p = plr(), pp = ppos(), w = p.wanted || 0, i, active = 0, boatsN = 0;
    for (i = copCars.length - 1; i >= 0; i--) {
      var ent = copCars[i], v = ent.v;
      if (ent.mode === 'done' || v._aiRemoved || S.vehicles.indexOf(v) < 0) { copCars.splice(i, 1); continue; }
      if (v.dead) {
        v._wreckT = (v._wreckT || 0) + dt;
        if (v._wreckT > 20 && dist2(v.pos.x, v.pos.z, pp.x, pp.z) > 45 * 45) removeVehicle(v);
        if (v._wreckT > 3 || v._aiRemoved) copCars.splice(i, 1);
        continue;
      }
      if (v.driver === 'player') { copCars.splice(i, 1); continue; }
      if (dist2(v.pos.x, v.pos.z, pp.x, pp.z) > 220 * 220) { removeVehicle(v); copCars.splice(i, 1); continue; }
      updateCopCar(ent, dt);
      if (ent.boat) boatsN++; else active++;
    }
    if (w > 0 && p.alive !== false && vehOK()) {
      copCarSpawnT -= dt;
      if (active < Math.min(COP_CARS[w], COP_CAR_MAX) && copCarSpawnT <= 0) { copCarSpawnT = COP_SPAWN_GAP; spawnCopCar(); }
      var inWater = (p.vehicle && isBoatVeh(p.vehicle)) || (!p.vehicle && isWater(pp.x, pp.z));
      if (inWater && w >= 2) {
        polBoatT -= dt;
        if (boatsN < (w >= 4 ? 2 : 1) && polBoatT <= 0) { polBoatT = 8; spawnPoliceBoat(); }
      }
    }
  }

  function manageCops(dt) {
    var p = plr(), pp = ppos(), w = p.wanted || 0, i, alive = 0;
    for (i = S.cops.length - 1; i >= 0; i--) {
      var c = S.cops[i];
      var d2 = dist2(c.pos.x, c.pos.z, pp.x, pp.z);
      if (c.takeHit && c.rig) updateCop(c, dt, d2 < 70 * 70);
      if (c.alive) alive++;
      var gone = !c.alive && c.deadT > 30;
      if (w <= 0 && c.alive && d2 > 35 * 35) gone = true;
      if (d2 > 160 * 160) gone = true;
      if (gone) removeCop(c);
    }
    if (w > 0 && p.alive !== false) {
      copSpawnT -= dt;
      if (alive < FOOT_COPS[w] && copSpawnT <= 0) {
        copSpawnT = 0.9;
        var q = null, s = S.search;
        if (!seen) { // unseen: units arrive around the search area / last known position, never on top of the player
          var scx = s ? s.x : lastKX, scz = s ? s.z : lastKZ, sr = s ? s.r : 30;
          for (var k = 0; k < 8; k++) {
            var a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * sr, x = scx + Math.sin(a) * r, z = scz + Math.cos(a) * r;
            if (dist2(x, z, pp.x, pp.z) > 50 * 50 && !isWater(x, z) && !blocked(x, z, 0.6)) { q = { x: x, z: z }; break; }
          }
          if (!q) { copSpawnT = 2; return; }
        }
        if (!q) q = pointNearPlayer(45, 75);
        var swat = w >= 4 && Math.random() < (w >= 5 ? 0.7 : 0.4);
        var nc = makeCop(q.x, q.z, swat); searchPoint(nc);
      }
    }
  }

  // ---------- roadblocks (5 stars) ----------
  var roadblocks = [], rbT = 3;
  function spawnRoadblock() {
    if (!vehOK() || !worldOK()) return false;
    var roads = Game.world.roads;
    if (!roads || !roads.length) return false;
    var p = plr(), pp = ppos(), pv = p.vehicle, fx, fz, i, j;
    if (pv && Math.abs(pv.speed || 0) > 3) {
      var hh = headingOf(pv), sg = pv.speed >= 0 ? 1 : -1;
      fx = Math.sin(hh) * sg; fz = Math.cos(hh) * sg;
    } else { fx = Math.sin(p.yaw || 0); fz = Math.cos(p.yaw || 0); }
    var bl = null, bi = 0, cnt = 0;
    for (i = 0; i < roads.length; i++) {
      var loop = roads[i];
      for (j = 0; j < loop.length; j++) {
        var wp = loop[j], d2 = dist2(wp.x, wp.z, pp.x, pp.z);
        if (d2 < 70 * 70 || d2 > 130 * 130) continue;
        var dist = Math.sqrt(d2);
        if (((wp.x - pp.x) * fx + (wp.z - pp.z) * fz) / dist < 0.6) continue;
        cnt++;
        if (Math.random() < 1 / cnt) { bl = loop; bi = j; }
      }
    }
    if (!bl) return false;
    var a = bl[bi], b = bl[(bi + 1) % bl.length];
    var sx = b.x - a.x, sz = b.z - a.z, sl = Math.sqrt(sx * sx + sz * sz) || 1;
    sx /= sl; sz /= sl;
    var qx = sz, qz = -sx;
    var yaw = Math.atan2(qx, qz);
    var rb = { cars: [], x: a.x, z: a.z };
    for (i = -1; i <= 1; i += 2) {
      var v = Game.vehicle.spawn('police', a.x + qx * 2.5 * i, a.z + qz * 2.5 * i, yaw, { ai: true });
      if (!v) continue;
      v.driver = 'cop'; v.isCop = true; v.speed = 0;
      v.control = v.control || { throttle: 0, steer: 0, brake: 1 };
      rb.cars.push(v);
    }
    if (!rb.cars.length) return false;
    var side = ((pp.x - a.x) * sx + (pp.z - a.z) * sz) > 0 ? -1 : 1;
    for (i = -1; i <= 1; i += 2) makeCop(a.x + qx * 1.6 * i + sx * side * 3.2, a.z + qz * 1.6 * i + sz * side * 3.2, true);
    roadblocks.push(rb);
    feed('無線電：前方設置路障！');
    return true;
  }
  function releaseRoadblock(rb) {
    for (var i = 0; i < rb.cars.length; i++) {
      var v = rb.cars[i];
      if (v.dead || v._aiRemoved || S.vehicles.indexOf(v) < 0 || v.driver === 'player') continue;
      v.control.brake = 0;
      copCars.push(copEnt(v));
    }
  }
  function updateRoadblocks(dt) {
    var p = plr(), w = p.wanted || 0, pp = ppos(), i, j;
    for (i = roadblocks.length - 1; i >= 0; i--) {
      var rb = roadblocks[i], keep = w >= 5 && p.alive !== false && dist2(rb.x, rb.z, pp.x, pp.z) < 150 * 150;
      if (keep) {
        for (j = 0; j < rb.cars.length; j++) {
          var v = rb.cars[j];
          if (!v.dead && v.control && v.driver !== 'player') { v.control.throttle = 0; v.control.brake = 1; v.control.steer = 0; }
        }
      } else { releaseRoadblock(rb); roadblocks.splice(i, 1); }
    }
    if (w >= 5 && p.alive !== false) {
      rbT -= dt;
      if (roadblocks.length < 2 && rbT <= 0) { rbT = 18; spawnRoadblock(); }
    } else rbT = 3;
  }

  // ---------- police helicopter (4+ stars), merged meshes ----------
  var heliT = 5;
  var coneGeo = null, coneMat = null, heliGeos = null;
  function makeHeliGeos() {
    var g = new GB(false), N = 0x1d2a44, K = 0x222222;
    g.box(0, 0, 0, 2.2, 1.8, 4.6, N); g.box(0, 0.35, 2.1, 1.9, 1.0, 1.7, 0x7fd0ff);
    g.box(0, -0.2, 0, 2.22, 0.3, 4.0, 0xf0f0f0);
    g.box(0, 0.4, -4.4, 0.55, 0.55, 5.2, N); g.box(0, 1.0, -6.7, 0.15, 1.3, 0.9, N);
    g.box(-1.0, -1.3, 0, 0.12, 0.12, 4.2, K); g.box(1.0, -1.3, 0, 0.12, 0.12, 4.2, K);
    g.box(-1.0, -1.05, 1.3, 0.1, 0.5, 0.1, K); g.box(1.0, -1.05, 1.3, 0.1, 0.5, 0.1, K);
    g.box(-1.0, -1.05, -1.3, 0.1, 0.5, 0.1, K); g.box(1.0, -1.05, -1.3, 0.1, 0.5, 0.1, K);
    g.box(0.5, 0.95, 0.4, 0.3, 0.25, 0.4, 0xff2020); g.box(-0.5, 0.95, 0.4, 0.3, 0.25, 0.4, 0x2040ff);
    g.box(0, 1.2, 0, 0.25, 0.7, 0.25, 0x333333);
    var r = new GB(false); r.box(0, 0, 0, 10, 0.06, 0.45, 0x151515); r.box(0, 0, 0, 0.45, 0.06, 10, 0x151515);
    var t = new GB(false); t.box(0, 0, 0, 0.05, 2.0, 0.22, 0x151515);
    heliGeos = [g.build(), r.build(), t.build()];
  }
  function makeHeliMesh() {
    if (!heliGeos) makeHeliGeos();
    var grp = new THREE.Group();
    grp.rotation.order = 'YXZ';
    var body = new THREE.Mesh(heliGeos[0], vcMat(false)); grp.add(body);
    var rotor = new THREE.Mesh(heliGeos[1], vcMat(false)); rotor.position.y = 1.6; grp.add(rotor);
    var tail = new THREE.Mesh(heliGeos[2], vcMat(false)); tail.position.set(0.3, 1.0, -6.8); grp.add(tail);
    if (!coneGeo) {
      coneGeo = new THREE.ConeGeometry(1, 1, 18, 1, true);
      coneGeo.translate(0, -0.5, 0); coneGeo.rotateX(-Math.PI / 2);
      coneMat = new THREE.MeshBasicMaterial({ color: 0xfff5c0, transparent: true, opacity: 0.17, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    }
    var pivot = new THREE.Object3D(); pivot.position.set(0, -1.1, 1.0);
    var cone = new THREE.Mesh(coneGeo, coneMat); cone.frustumCulled = false;
    pivot.add(cone); grp.add(pivot);
    grp.userData.rotor = rotor; grp.userData.tail = tail; grp.userData.pivot = pivot; grp.userData.cone = cone;
    body.castShadow = shadowsOn();
    return grp;
  }
  function aliveHelis() {
    var n = 0;
    for (var i = 0; i < S.helis.length; i++) if (S.helis[i].alive && !S.helis[i].leave && !S.helis[i].isJet) n++;
    return n;
  }
  function spawnHeli() {
    var pp = ppos(), a = Math.random() * 6.283;
    var mesh = makeHeliMesh();
    var h = {
      mesh: mesh, pos: new THREE.Vector3(pp.x + Math.sin(a) * 170, 32, pp.z + Math.cos(a) * 170), yaw: a + Math.PI,
      hp: 300, maxHp: 300, radius: 3.2, alive: true, dead: false, isHeli: true, leave: false, leaveT: 0,
      vx: 0, vz: 0, ang: a, cool: 2, fallV: 0, deadT: 0, crashed: false,
      aimX: pp.x + 100, aimZ: pp.z + 100, burst: 0, burstT: 0, rotSpd: 35, sweep: Math.random() * 6
    };
    h.takeHit = function (dmg, source) {
      if (!h.alive) return;
      h.hp -= dmg;
      if (h.hp <= 0) {
        h.alive = false; h.dead = true;
        emit('explosion', { pos: h.pos });
        feed('警用直升機被擊落了！');
        heliT = 25;
        if (source === 'player') { if (Game.addMoney) Game.addMoney(250); crime(3); }
      }
    };
    mesh.position.copy(h.pos);
    addToScene(mesh);
    S.helis.push(h);
    emit('helicopterSpawned', { heli: h });
    feed('無線電：空中單位已抵達');
    chaos('heli', pp.x, pp.z);
    return h;
  }
  function removeHeli(h) {
    rmFromScene(h.mesh);
    if (h.vis && h.vis.dispose) { try { h.vis.dispose(); } catch (e) {} }
    var i = S.helis.indexOf(h); if (i >= 0) S.helis.splice(i, 1);
  }
  function updateHeli(h, dt) {
    if (h.isJet) { updateJet(h, dt); return; }
    var p = plr(), pp = ppos(), w = p.wanted || 0, u = h.mesh.userData;
    u.rotor.rotation.y += dt * h.rotSpd;
    u.tail.rotation.x += dt * h.rotSpd * 1.3;
    if (!h.alive) {
      h.rotSpd = Math.max(5, h.rotSpd - dt * 10);
      h.fallV += 22 * dt;
      h.pos.y -= h.fallV * dt;
      h.pos.x += h.vx * dt; h.pos.z += h.vz * dt;
      h.yaw += dt * 5;
      h.mesh.rotation.z = Math.min(0.6, h.mesh.rotation.z + dt * 0.5);
      u.cone.visible = false;
      if (h.pos.y <= 1.4) {
        h.pos.y = 1.4; h.vx = h.vz = 0;
        if (!h.crashed) { h.crashed = true; emit('explosion', { pos: h.pos }); }
        h.deadT += dt;
        if (h.deadT > 10) { removeHeli(h); return; }
      }
      h.mesh.position.copy(h.pos); h.mesh.rotation.y = h.yaw;
      return;
    }
    if (w < 4 || p.alive === false) h.leave = true;
    var tx, tz, ty = 28, atx = pp.x, atz = pp.z;
    if (h.leave) {
      h.leaveT += dt;
      var ox = h.pos.x - pp.x, oz = h.pos.z - pp.z, ol = Math.sqrt(ox * ox + oz * oz) || 1;
      tx = h.pos.x + ox / ol * 100; tz = h.pos.z + oz / ol * 100; ty = 45;
      u.cone.visible = false;
      if (h.leaveT > 14 || ol > 230) { removeHeli(h); return; }
    } else {
      var R, cx, cz, pv = p.vehicle;
      if (seen) {
        R = w >= 5 ? 24 : 32; cx = pp.x; cz = pp.z;
        if (pv) { var sgn = fwdSign === 1 ? 1 : -1; cx += Math.sin(pv.yaw) * (pv.speed || 0) * 1.2 * sgn; cz += Math.cos(pv.yaw) * (pv.speed || 0) * 1.2 * sgn; }
      } else {
        var s = S.search, sr = s ? s.r : 18;
        cx = s ? s.x : lastKX; cz = s ? s.z : lastKZ; R = Math.max(14, sr * 0.5);
        h.sweep += dt;
        atx = cx + Math.sin(h.sweep * 0.8) * sr * 0.75; atz = cz + Math.cos(h.sweep * 0.55) * sr * 0.75;
      }
      h.ang += dt * 0.35;
      tx = cx + Math.sin(h.ang) * R; tz = cz + Math.cos(h.ang) * R;
      u.cone.visible = true;
    }
    var dvx = clamp((tx - h.pos.x) * 0.8, -26, 26), dvz = clamp((tz - h.pos.z) * 0.8, -26, 26);
    var k = Math.min(1, dt * 1.6);
    h.vx += (dvx - h.vx) * k; h.vz += (dvz - h.vz) * k;
    h.pos.x += h.vx * dt; h.pos.z += h.vz * dt;
    h.pos.y += (ty - h.pos.y) * Math.min(1, dt * 0.8);
    var face = h.leave ? Math.atan2(h.vx, h.vz) : Math.atan2(atx - h.pos.x, atz - h.pos.z);
    h.yaw += wrap(face - h.yaw) * Math.min(1, dt * 1.5);
    var sp = Math.sqrt(h.vx * h.vx + h.vz * h.vz);
    h.mesh.position.copy(h.pos);
    h.mesh.rotation.y = h.yaw;
    h.mesh.rotation.x = Math.min(0.22, sp * 0.01);
    h.mesh.rotation.z = Math.sin(h.ang * 3) * 0.04;
    if (h.leave) return;
    var ak = Math.min(1, dt * 2.5);
    h.aimX += (atx - h.aimX) * ak; h.aimZ += (atz - h.aimZ) * ak;
    u.pivot.lookAt(h.aimX, 0.2, h.aimZ);
    var ldx = h.aimX - h.pos.x, ldy = -(h.pos.y - 1.1), ldz = h.aimZ - h.pos.z;
    u.cone.scale.set(4, 4, Math.sqrt(ldx * ldx + ldy * ldy + ldz * ldz));
    var hd2 = dist2(h.pos.x, h.pos.z, pp.x, pp.z);
    if (h.burst > 0) {
      h.burstT -= dt;
      if (h.burstT <= 0) {
        h.burstT = 0.12; h.burst--;
        var ch = (p.vehicle && Math.abs(p.vehicle.speed || 0) > 12) ? 0.18 : 0.35;
        if (Math.random() < ch && Game.damagePlayer) Game.damagePlayer(Math.round(rand(2, 5) + w * 0.5), 'cop');
      }
    } else {
      h.cool -= dt;
      if (h.cool <= 0 && hd2 < 75 * 75 && seen) {
        h.cool = rand(1.6, 2.8); h.burst = 4; h.burstT = 0;
        emit('shoot', { pos: h.pos, dir: u.pivot.position, source: 'cop', fromAI: true, weapon: 'heli' });
      }
    }
  }
  // ---------- v8.6 police jet: occasional strafing runs at 5 stars (or 4 stars while the player flies); lives in S.helis (isJet) so shootHelis / explosions / minimap / clearCops already apply ----------
  var jetT = 30;
  function aliveJets() {
    var n = 0;
    for (var i = 0; i < S.helis.length; i++) if (S.helis[i].isJet && S.helis[i].alive && !S.helis[i].leave) n++;
    return n;
  }
  function spawnJet() {
    if (!(Game.vehicle && Game.vehicle.createVisual) || !Game.vehicle.specs || !Game.vehicle.specs.jet) return null;
    var vis; try { vis = Game.vehicle.createVisual('jet', 0x1d2a44); } catch (e) { return null; }
    var pp = ppos(), a = Math.random() * 6.283, mesh = vis.mesh;
    mesh.rotation.order = 'YXZ';
    var h = {
      mesh: mesh, vis: vis, isJet: true, pos: new THREE.Vector3(pp.x + Math.sin(a) * 380, 90, pp.z + Math.cos(a) * 380), yaw: a + Math.PI,
      hp: 420, maxHp: 420, radius: 4.2, alive: true, dead: false, leave: false, leaveT: 0, spd: 78, pitch: 0, roll: 0, vyJ: 0,
      aimX: pp.x, aimZ: pp.z, burst: 0, burstT: 0, cool: 1.5, pullT: 0, deadT: 0, crashed: false, fallV: 0, spin: Math.random() < 0.5 ? 1 : -1
    };
    h.takeHit = function (dmg, source) {
      if (!h.alive) return;
      h.hp -= dmg;
      if (h.hp <= 0) {
        h.alive = false; h.dead = true;
        emit('explosion', { pos: h.pos });
        feed('警用噴射機被擊落了！');
        jetT = 70;
        if (source === 'player') { if (Game.addMoney) Game.addMoney(600); crime(4); }
      }
    };
    mesh.position.copy(h.pos); mesh.rotation.y = h.yaw;
    addToScene(mesh);
    S.helis.push(h);
    emit('jetSpawned', { jet: h });
    feed('無線電：請求空中支援——噴射機接近中');
    chaos('heli', pp.x, pp.z);
    return h;
  }
  function updateJet(h, dt) {
    var p = plr(), pp = ppos(), w = p.wanted || 0, pv = p.vehicle, fx, fz;
    if (!h.alive) { // shot down: spirals into the ground, explodes on impact, wreck removed after a few seconds
      h.fallV += 22 * dt; h.pos.y -= h.fallV * dt;
      fx = Math.sin(h.yaw); fz = Math.cos(h.yaw);
      h.pos.x += fx * h.spd * 0.45 * dt; h.pos.z += fz * h.spd * 0.45 * dt;
      h.yaw += dt * 1.4 * h.spin; h.roll += dt * 3.2 * h.spin; h.pitch = Math.min(0.9, h.pitch + dt * 0.7);
      if (h.pos.y <= 1.6) {
        h.pos.y = 1.6; h.spd = 0;
        if (!h.crashed) { h.crashed = true; emit('explosion', { pos: h.pos }); }
        h.deadT += dt;
        if (h.deadT > 6) { removeHeli(h); return; }
      }
      h.mesh.position.copy(h.pos); h.mesh.rotation.set(h.pitch, h.yaw, -h.roll);
      return;
    }
    if (w < 4 || p.alive === false) h.leave = true;
    var dx = pp.x - h.pos.x, dz = pp.z - h.pos.z, dist = Math.sqrt(dx * dx + dz * dz) || 1, face = Math.atan2(dx, dz), ty = 90;
    if (pv && pv.vel) { dx += pv.vel.x * Math.min(1.2, dist / h.spd); dz += pv.vel.z * Math.min(1.2, dist / h.spd); face = Math.atan2(dx, dz); }
    if (h.leave) {
      h.leaveT += dt; face = Math.atan2(-dx, -dz); ty = 130;
      if (h.leaveT > 14 || dist > 650) { removeHeli(h); return; }
    } else if (h.pullT > 0) { h.pullT -= dt; face = h.yaw; ty = 95; }          // after a pass: straight and climbing so the next run starts from far away
    else { ty = clamp(18 + dist * 0.35, 20, 95); if (dist < 30) h.pullT = 4.5; }
    var err = wrap(face - h.yaw), tr = 1.15 * dt;
    h.yaw += clamp(err, -tr, tr);
    h.roll += (clamp(err * 1.4, -0.9, 0.9) - h.roll) * Math.min(1, dt * 3);
    var vyT = clamp((ty - h.pos.y) * 0.9, -40, 30);
    h.vyJ += (vyT - h.vyJ) * Math.min(1, dt * 2.5);
    h.pos.y = Math.max(16, h.pos.y + h.vyJ * dt);
    fx = Math.sin(h.yaw); fz = Math.cos(h.yaw);
    h.pos.x += fx * h.spd * dt; h.pos.z += fz * h.spd * dt;
    h.pitch += (-Math.atan2(h.vyJ, h.spd) - h.pitch) * Math.min(1, dt * 4);
    h.mesh.position.copy(h.pos); h.mesh.rotation.set(h.pitch, h.yaw, -h.roll);
    h.aimX = pp.x; h.aimZ = pp.z;
    if (h.leave) return;
    // mid-air collision with a player-flown aircraft
    if (pv && pv.spec && pv.spec.air && pv.pos) {
      var cdx = pv.pos.x - h.pos.x, cdy = pv.pos.y - h.pos.y, cdz = pv.pos.z - h.pos.z;
      if (cdx * cdx + cdy * cdy + cdz * cdz < 7 * 7) { h.takeHit(9999, 'player'); if (Game.vehicle && Game.vehicle.explode) Game.vehicle.explode(pv); return; }
    }
    // strafing burst: only on a clean approach, never on the pull-out
    if (h.burst > 0) {
      h.burstT -= dt;
      if (h.burstT <= 0) {
        h.burstT = 0.07; h.burst--;
        var air = pv && pv.spec && pv.spec.air, ch = air ? 0.35 : ((pv && Math.abs(pv.speed || 0) > 12) ? 0.15 : 0.3);
        if (Math.random() < ch) {
          if (pv && Game.vehicle && Game.vehicle.damage) { Game.vehicle.damage(pv, 30, fx, fz, 'bullet'); if (Game.damagePlayer && Math.random() < 0.3) Game.damagePlayer(Math.round(rand(1, 3)), 'cop'); }
          else if (Game.damagePlayer) Game.damagePlayer(Math.round(rand(3, 6) + w * 0.5), 'cop');
        }
      }
    } else {
      h.cool -= dt;
      if (h.cool <= 0 && h.pullT <= 0 && dist < 170 && dist > 30 && Math.abs(err) < 0.1 && seen) {
        h.cool = rand(2.5, 4); h.burst = 10; h.burstT = 0;
        emit('shoot', { pos: h.pos, dir: { x: fx, y: -0.3, z: fz }, source: 'cop', fromAI: true, weapon: 'heli' });
      }
    }
  }
  function manageHelis(dt) {
    var p = plr(), w = p.wanted || 0, i;
    for (i = S.helis.length - 1; i >= 0; i--) updateHeli(S.helis[i], dt);
    if (w >= 4 && p.alive !== false) {
      heliT -= dt;
      if (heliT <= 0 && aliveHelis() < (w >= 5 ? 2 : 1)) { heliT = w >= 5 ? 12 : 20; spawnHeli(); }
    } else if (w < 4) heliT = Math.max(heliT, 5);
    var pv = p.vehicle, flying = !!(pv && pv.spec && (pv.spec.air || pv.spec.heli) && pv.pos && pv.pos.y - (pv.gY || 0) > 3);
    if (p.alive !== false && (w >= 5 || (w >= 4 && flying))) {
      jetT -= dt;
      if (jetT <= 0 && aliveJets() < 1 && S.helis.length < 4) { jetT = rand(60, 100); spawnJet(); }
    } else jetT = Math.max(jetT, flying ? 12 : 25);
  }
  var HELI_DMG = { pistol: 25, smg: 16, uzi: 11, shotgun: 45, rifle: 30, sniper: 90, glauncher: 60, rocket: 160, flamer: 4, fists: 0, fist: 0, bat: 0, machete: 0, crowbar: 0, grenade: 0, molotov: 0, smoke: 0, flash: 0, flashbang: 0, syringe: 0, medic: 0 };
  var SILENT_W = { fists: 1, fist: 1, bat: 1, machete: 1, crowbar: 1, smoke: 1, flash: 1, flashbang: 1, syringe: 1, medic: 1, medkit: 1 };
  var LOUD_W = { sniper: 1.5, rocket: 1.6, glauncher: 1.4, rifle: 1.3, shotgun: 1.2 };
  function shootHelis(d) {
    if (!d || !d.pos || !d.dir || !S.helis.length) return;
    var o = d.pos, dir = d.dir, dmg = HELI_DMG[d.weapon];
    if (dmg === undefined) dmg = 20;
    if (dmg <= 0) return;
    for (var i = 0; i < S.helis.length; i++) {
      var h = S.helis[i];
      if (!h.alive) continue;
      var rx = h.pos.x - o.x, ry = h.pos.y - o.y, rz = h.pos.z - o.z;
      var t = rx * dir.x + ry * dir.y + rz * dir.z;
      if (t < 0 || t > 160) continue;
      var p2 = rx * rx + ry * ry + rz * rz - t * t;
      if (p2 < h.radius * h.radius) { h.takeHit(dmg, 'player'); break; }
    }
  }

  // ---------- events ----------
  function onShoot(d) {
    if (IN.id) { intShoot(d); return; }
    if (d && (d.source === 'cop' || d.fromAI)) return;
    if (d && d.weapon && SILENT_W[d.weapon]) return;
    shootHelis(d);
    var pp = ppos();
    var sp = (d && d.pos) || pp;
    var witness = false, i, o, lw = (d && LOUD_W[d.weapon]) || 1;
    var quiet = !!(d && d.silenced);   // v8.5 消音器：只有很近的人才會察覺
    if (quiet) lw *= 0.3;
    birdScare.x = sp.x; birdScare.z = sp.z; birdScare.t = clock;
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i];
      if (!o.alive || o.isAnimal || o.role) continue;
      var d2 = dist2(o.pos.x, o.pos.z, sp.x, sp.z);
      if (o.gang && d2 < 30 * 30) { provokeGang(o, true); continue; }
      if (d2 < 35 * 35 * lw * lw) {
        scare(o, sp.x, sp.z, rand(5, 9), true);
        if (dist2(o.pos.x, o.pos.z, pp.x, pp.z) < (quiet ? 144 : 900)) witness = true;
      }
    }
    for (i = 0; i < S.cops.length; i++) {
      o = S.cops[i];
      if (o.alive && dist2(o.pos.x, o.pos.z, pp.x, pp.z) < (quiet ? 400 : 3600)) witness = true;
    }
    if (witness && crimeCool <= 0) { crimeCool = 2.5; crime(1); }
    chaos('shooting', sp.x, sp.z);
  }
  function onExplosion(d) {
    var pos = d && d.pos;
    if (!pos || IN.id) return;
    var i, o;
    birdScare.x = pos.x; birdScare.z = pos.z; birdScare.t = clock;
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i];
      if (o.alive && !o.isAnimal && !o.role && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 45 * 45) scare(o, pos.x, pos.z, rand(6, 10), true);
    }
    for (i = 0; i < S.helis.length; i++) {
      o = S.helis[i];
      if (o.alive && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 26 * 26) o.takeHit(90, 'explosion');
    }
    chaos('explosion', pos.x, pos.z);
  }
  function onHonk(d) {
    var pos = d && d.pos;
    if (!pos || IN.id) return;
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (o.alive && !o.isAnimal && !o.role && o.state === 'walk' && o.mode !== 'sit' && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 8 * 8 && Math.random() < 0.35)
        scare(o, pos.x, pos.z, 1.5, false);
    }
  }
  var lastCrashChaos = -99;
  function onCrash(d) {
    var v = d && d.vehicle;
    if (IN.id || !v || !v.pos || v.driver !== 'player' || (d.speed || 0) < 12) return;
    if (clock - lastCrashChaos < 6) return;
    lastCrashChaos = clock;
    chaos(isBoatVeh(v) ? 'boatcrash' : 'crash', v.pos.x, v.pos.z);
  }
  var boatLandT = 0;
  function checkBoatOnLand(dt) {
    boatLandT -= dt;
    if (boatLandT > 0) return;
    boatLandT = 0.5;
    var v = plr().vehicle;
    if (v && isBoatVeh(v) && v.pos && Math.abs(v.speed || 0) > 3 && Game.world && typeof Game.world.isWater === 'function' && !isWater(v.pos.x, v.pos.z)) {
      if (clock - lastCrashChaos > 20) { lastCrashChaos = clock; chaos('boatcrash', v.pos.x, v.pos.z); }
    }
  }
  function onSettings() {
    var on = shadowsOn(), i;
    for (i = 0; i < S.cops.length; i++) if (S.cops[i].mesh) S.cops[i].mesh.castShadow = on;
    for (i = 0; i < S.helis.length; i++) { var b = S.helis[i].mesh.children[0]; if (b) b.castShadow = on; }
    for (i = 0; i < vendors.length; i++) if (vendors[i].cart) vendors[i].cart.castShadow = on;
    shadowT = 0;
  }
  function clearCops() {
    var i;
    for (i = S.cops.length - 1; i >= 0; i--) removeCop(S.cops[i]);
    for (i = copCars.length - 1; i >= 0; i--) {
      var v = copCars[i].v;
      if (v && v.driver !== 'player') removeVehicle(v);
    }
    copCars.length = 0;
    for (i = roadblocks.length - 1; i >= 0; i--) {
      for (var j = 0; j < roadblocks[i].cars.length; j++) { var rv = roadblocks[i].cars[j]; if (rv.driver !== 'player') removeVehicle(rv); }
    }
    roadblocks.length = 0;
    for (i = 0; i < S.helis.length; i++) if (S.helis[i].alive) S.helis[i].leave = true;
    bustT = 0;
    S.search = null;
  }
  function onRespawn() {
    heat = 0; lostT = 0; hideT = 0; lastLevel = 0; lastLevelAnnounced = 0; S.search = null;
    clearCops();
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (o.alive && o._aiPed && !o.role && o.mode !== 'chat') { o.state = 'walk'; o.panic = false; o.fleeT = 0; }
      if (o.alive && o.state === 'hostile') { o.state = 'walk'; o.hostileT = 0; }
    }
  }

  // ---------- module ----------
  var inited = false;

  // ===================== v8 NPC social layer: names, moods, interaction menu, companions, reactions =====================
  var SURN = ['陳', '林', '黃', '張', '李', '王', '吳', '劉', '蔡', '楊', '許', '鄭', '謝', '郭', '洪', '邱', '曾', '廖', '賴', '徐'];
  var GIVEN_F = ['雅婷', '怡君', '欣怡', '佩珊', '淑芬', '詩涵', '宜庭', '筱涵', '雅雯', '惠如', '心怡', '佳穎', '宛庭', '語彤', '靜怡', '家瑜', '思妤', '乃文', '美玲', '小薰'];
  var GIVEN_M = ['建宏', '志豪', '俊傑', '家豪', '冠宇', '承恩', '柏翰', '宗翰', '彥廷', '哲宇', '明哲', '大偉', '文彬', '國強', '信宏', '子軒', '浩然', '宗憲', '育霖', '仲豪'];
  var NICK_GANG = ['阿虎', '黑狗', '大目', '刀疤', '小蛇', '阿鬼', '鐵牛', '瘋狗', '老蔡', '阿狼'];
  var JOBS = { casual: '路人', tourist: '遊客', jogger: '慢跑者', business: '上班族', swim: '泳客', beachwear: '遊客', sailor: '水手', yacht: '遊艇客', hunter: '獵人', overalls: '農夫', worker: '工人', elder: '長者', gang: '幫派分子', vendor: '小販', cop: '警察', swat: '特警' };
  var PERS = [['親切', 22], ['害羞', 14], ['暴躁', 12], ['愛聊天', 16], ['冷漠', 14], ['開朗', 14], ['愛搞笑', 8]];
  var PERS_MOOD = { '親切': 68, '害羞': 52, '暴躁': 28, '愛聊天': 62, '冷漠': 42, '開朗': 74, '愛搞笑': 66 };
  var CHAT_ANY = [
    '今天天氣真好，適合出來走走。', '最近物價漲得好兇，連滷肉飯都變貴了。', '聽說市區昨晚有人在飆車，吵到睡不著。', '這附近有間早餐店的蛋餅很好吃，你可以去試試。',
    '我剛下班，整個人累癱了。', '你是外地來的嗎？歡迎來到霓虹灣！', '我家的狗昨天跑出去，找了一整晚才找到。', '聽說海灘晚上有人辦派對，你要去嗎？',
    '最近好像常常聽到槍聲，你出門要小心喔。', '現在的年輕人都在滑手機，我們那時候都在打彈珠。', '我在想週末要不要去海邊走走。', '你有沒有覺得這城市晚上特別漂亮？',
    '昨天我在便利商店買到限量的零食，超開心。', '這條街的夜景是整個城最美的。', '唉，月底又要繳房租了。', '聽說警察最近在抓一個很囂張的傢伙，該不會是你吧？哈哈開玩笑的。',
    '我跟你說，這附近的咖啡真的不錯。', '塞車塞到快瘋掉，還是走路比較快。'
  ];
  var CHAT_BY = {
    '親切': ['需要幫忙的話儘管開口，我在這邊住很久了。', '你看起來人很好欸，交個朋友吧！', '天氣冷了要多穿一點喔。'],
    '害羞': ['呃……你、你好，我不太會跟陌生人說話……', '我只是出來散散步而已……', '抱歉，我有點內向，你不要介意。'],
    '暴躁': ['幹嘛？我很忙欸。', '這個城市真的是越來越亂了，煩死了！', '別擋路，我趕時間。'],
    '愛聊天': ['你知道嗎？我跟你說喔，上次我在這邊遇到一件超扯的事，講都講不完！', '欸欸你聽過那個傳聞嗎？據說港口那邊半夜會有奇怪的聲音。', '我跟你聊一下好不好，我一個人好無聊。'],
    '冷漠': ['嗯。', '喔，是喔。', '沒什麼好說的。'],
    '開朗': ['哈哈，你好啊！今天心情超好的！', '人生就是要開開心心的嘛！', '哇，你這身打扮不錯欸！'],
    '愛搞笑': ['你知道為什麼海鷗不會飛進酒吧嗎？因為牠怕被「灌」！哈哈哈！', '我昨天減肥成功，減掉了一整天的時間。', '我不是胖，只是比較「立體」而已。']
  };
  var CHAT_ZONE = {
    beach: ['海風吹起來真舒服，我每天都來這邊曬太陽。', '小心別被曬傷了，防曬乳要記得擦。'],
    city: ['市中心的人潮每天都這麼多，我都習慣了。', '下班時間千萬別開車進市區，會塞到天荒地老。'],
    marina: ['遊艇碼頭的人都很有錢，我只是來看船的。', '今天海面很平靜，很適合出海。'],
    swamp: ['這邊的鱷魚可不是開玩笑的，別靠水太近。', '濕地晚上蚊子超多，我都帶著防蚊液。'],
    industrial: ['港口這邊貨櫃堆得跟山一樣高。', '這一帶晚上不太安全，最好別久留。'],
    suburb: ['社區的鄰居都很好相處，就是狗有點吵。', '週末大家都會在後院烤肉。']
  };
  var GREET_LINES = { '親切': ['嗨！今天過得好嗎？', '你好你好！'], '害羞': ['啊……你好……', '嗨……'], '暴躁': ['哼，有事嗎？', '幹嘛？'], '愛聊天': ['嗨嗨！你也在這邊啊！', '哎呀你好！好久不見——才怪，我們第一次見面！'], '冷漠': ['……嗯。', '哦。'], '開朗': ['嗨！好天氣呢！', '哈囉～！'], '愛搞笑': ['嗨！我是今天的限定路人！', '喔喔，是名人嗎？我要簽名！'] };
  var PRAISE_LINES = ['哇，謝謝你！你人真好！', '真的嗎？我會害羞耶……', '哈哈，你眼光不錯嘛！', '被你這樣說，我整天心情都變好了。', '嘿嘿，謝啦！'];
  var DRINK_LINES = ['哇，謝謝請客！這杯我記住了！', '你人真好，下次換我請你。', '乾杯！這天氣就是要喝點冰的。'];
  var REFUSE_LINES = ['不要，別煩我。', '我沒興趣。', '你誰啊？走開啦。', '現在不方便，抱歉。'];
  var DIRS = ['東', '東南', '南', '西南', '西', '西北', '北', '東北'];

  function repChange(d, reason) {
    var pl = plr(); if (typeof pl.rep !== 'number') pl.rep = 0;
    var old = pl.rep; pl.rep = clamp(Math.round((pl.rep + d) * 10) / 10, -100, 100);
    if (pl.rep !== old) emit('repChanged', { rep: pl.rep, delta: pl.rep - old, reason: reason || '' });
  }
  function initSocial(p) {
    var L = p.look || {}, kind = L.kind || 'casual', fem = L.sex === 'f';
    if (kind === 'gang') p.name = pick(NICK_GANG);
    else p.name = pick(SURN) + pick(fem ? GIVEN_F : GIVEN_M);
    if (kind === 'cop') p.name = '警員' + pick(SURN); else if (kind === 'swat') p.name = '特警' + pick(SURN);
    p.job = JOBS[kind] || '路人';
    p.pers = kind === 'gang' ? pick(['暴躁', '冷漠', '愛搞笑']) : (kind === 'tourist' ? pick(['開朗', '愛聊天', '親切']) : (kind === 'vendor' ? pick(['親切', '愛聊天', '開朗']) : wpick(PERS)));
    if (L.elder && Math.random() < 0.5) p.pers = pick(['親切', '愛聊天', '暴躁']);
    p.mood = clamp(PERS_MOOD[p.pers] + rand(-16, 16), 5, 95);
    p.like = 0; p.chatT = 0; p.intCool = 0; p.comp = null; p.reactT = 0; p.react = null; p.cowerT = 0; p.hitT = 0; p.pickd = 0; p.fid = null;
  }
  function moodText(p) { return p.mood >= 75 ? '心情很好' : (p.mood >= 55 ? '心情不錯' : (p.mood >= 35 ? '普通' : (p.mood >= 18 ? '不太爽' : '很火大'))); }
  function lineFrom(p, text) { return p.name + '：「' + text + '」'; }
  function facePlayer(p) { var pp = ppos(); p.yaw = Math.atan2(pp.x - p.pos.x, pp.z - p.pos.z); }
  function playerArmed() { var P = Game.player; var w = P && P.weapon; return !!(w && w.id && w.id !== 'fists' && w.id !== 'fist'); }
  function playerMoney() { return plr().money || 0; }
  function spend(n) { if (playerMoney() < n) return false; if (Game.addMoney) Game.addMoney(-n); else plr().money -= n; return true; }
  function gain(n) { if (Game.addMoney) Game.addMoney(n); else plr().money = (plr().money || 0) + n; }
  function findPedById(id) {
    var i, o;
    for (i = 0; i < S.peds.length; i++) { o = S.peds[i]; if (o && o.id === id && !o.isAnimal) return o; }
    for (i = 0; i < S.cops.length; i++) { o = S.cops[i]; if (o && o.id === id) return o; }
    return null;
  }
  function shopTypeFor(p) { return p.role === 'clerk' ? (p.shop || 'convenience') : 'convenience'; }

  function actionsFor(p) {
    var A = [];
    if (p.inInterior && p.role === 'clerk') {
      var AC = [{ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'shop', label: '購物' }, { id: 'tip', label: '給小費', cost: 10 }];
      if (IN.kind === 'bank') AC.splice(2, 1);   // 銀行沒有商店面板
      if (!p.robbed) AC.push({ id: 'rob', label: '搶劫' });
      return AC;
    }
    if (p.isCop) return [{ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'askway', label: '問路' }, { id: 'photo', label: '拍照合影' }, { id: 'taunt', label: '挑釁' }];
    if (p.mode === 'vendor' || p.role === 'clerk') {
      return [{ id: 'greet', label: '打招呼' }, { id: 'shop', label: '買東西' }, { id: 'chat', label: '聊天' }, { id: 'askway', label: '問路' }, { id: 'tip', label: '給小費', cost: 10 }, { id: 'rob', label: '搶劫' }];
    }
    if (p.gang) return [{ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'drink', label: '請喝飲料', cost: 20 }, { id: 'taunt', label: '挑釁' }, { id: 'threaten', label: '恐嚇' }, { id: 'steal', label: '偷竊' }];
    A.push({ id: 'greet', label: '打招呼' }, { id: 'chat', label: '聊天' }, { id: 'praise', label: '稱讚' }, { id: 'highfive', label: '擊掌' }, { id: 'drink', label: '請喝飲料', cost: 20 }, { id: 'askway', label: '問路' }, { id: 'photo', label: '拍照合影' });
    A.push({ id: 'tip', label: '給小費', cost: 10 }, { id: 'beg', label: '乞討' });
    if (p.inInterior) { /* 室內顧客不能同行 */ } else if (p.comp) A.push({ id: 'dismiss', label: '結束同行' }); else A.push({ id: 'follow', label: '邀請同行' });
    A.push({ id: 'taunt', label: '挑釁' }, { id: 'steal', label: '偷竊' }, { id: 'threaten', label: '恐嚇' });
    return A;
  }
  function interactable(p, maxD) {
    if (!p || p.isAnimal || !p.alive || !p.pos) return false;
    if (p.role && p.role !== 'clerk') return false;
    if (p.inInterior && p.interiorId !== IN.id) return false;
    if (p.state === 'flee' || p.state === 'fight' || p.state === 'hostile' || p.state === 'dead' || p.state === 'cower') return false;
    if (p.swimming) return false;
    return true;
  }
  function nearestInteractable(maxDist) {
    var md = maxDist || 3.4, pp = ppos(), pl = plr(), best = null, bs = 1e9, i, o, d2;
    if (IN.id && md < 4.4) md = 4.4;
    if (pl.alive === false) return null;
    var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0);
    var lists = [S.peds, (pl.wanted || 0) <= 0 ? S.cops : []];
    for (var li = 0; li < lists.length; li++) for (i = 0; i < lists[li].length; i++) {
      o = lists[li][i];
      if (!!o.inInterior !== !!IN.id) continue;
      if (!interactable(o)) continue;
      if (o.isCop && o.state !== 'walk') continue;
      d2 = dist2(o.pos.x, o.pos.z, pp.x, pp.z);
      if (d2 > md * md) continue;
      var d = Math.sqrt(d2) || 0.01, face = ((o.pos.x - pp.x) * fx + (o.pos.z - pp.z) * fz) / d;
      var sc = d - face * 0.9;
      if (sc < bs) { bs = sc; best = o; }
    }
    if (!best) return null;
    return {
      id: best.id, kind: best.isCop ? 'cop' : ((best.mode === 'vendor' || best.role === 'clerk') ? 'shopkeeper' : 'ped'),
      name: best.name || '路人', job: best.job || '路人', mood: Math.round(best.mood || 50), moodText: moodText(best), personality: best.pers || '', like: best.like || 0,
      companion: !!best.comp, actions: actionsFor(best), pos: best.pos, interior: best.interiorId || null
    };
  }

  function endCompanion(p, thanks) {
    if (!p.comp) return;
    p.comp = null; p.persist = false; p.comFight = false; p.mode = 'normal'; p.baseMode = 'normal'; p.state = 'walk'; pickWanderTarget(p);
    if (thanks && p.alive) { startReact(p, 'wave', 2); feed(p.name + '：「今天謝謝你，下次再見！」'); }
  }
  function updateCompanion(p, dt) {
    var c = p.comp, pp = ppos(), pl = plr(), i, q;
    c.t -= dt;
    if (c.t <= 0 || pl.alive === false) { endCompanion(p, pl.alive !== false); return false; }
    var dxp = pp.x - p.pos.x, dzp = pp.z - p.pos.z, dp = Math.sqrt(dxp * dxp + dzp * dzp);
    if (dp > 60) { endCompanion(p, false); return false; }
    var en = null, bd = 16 * 16;
    for (i = 0; i < S.peds.length; i++) {
      q = S.peds[i];
      if (!q || q === p || !q.alive || q.comp || q.role || q.isAnimal) continue;
      if (q.state !== 'hostile' && q.state !== 'fight') continue;
      var d2 = dist2(q.pos.x, q.pos.z, p.pos.x, p.pos.z);
      if (d2 < bd) { bd = d2; en = q; }
    }
    p.comFight = false;
    if (en && dist2(en.pos.x, en.pos.z, pp.x, pp.z) < 22 * 22) {
      var ex = en.pos.x - p.pos.x, ez = en.pos.z - p.pos.z, ed = Math.sqrt(ex * ex + ez * ez) || 0.01;
      p.comFight = true;
      if (ed > 1.3) moveHuman(p, dt, ex, ez, 4.6, 12);
      else {
        p.curSpeed = 0; p.yaw += wrap(Math.atan2(ex, ez) - p.yaw) * Math.min(1, dt * 10);
        p.atkCool -= dt;
        if (p.atkCool <= 0) { p.atkCool = rand(0.7, 1.1); p.punchT = 0.25; pedHit(en, rand(5, 9), 'ally'); emit('shoot', { pos: p.pos, dir: null, weapon: 'fists', source: 'ped', fromAI: true }); }
      }
      return true;
    }
    var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0), tx = pp.x - fx * 1.7 + fz * 1.0, tz = pp.z - fz * 1.7 - fx * 1.0;
    var dx = tx - p.pos.x, dz = tz - p.pos.z, dd = Math.sqrt(dx * dx + dz * dz);
    if (dd > 0.5) moveHuman(p, dt, dx, dz, clamp(dd * 2.2, 1.0, pl.vehicle ? 6 : 5.6), 9);
    else { p.curSpeed = 0; p.yaw += wrap((pl.yaw || 0) - p.yaw) * Math.min(1, dt * 3); }
    return true;
  }
  function facePlayerSoft(p, dt) { var pp = ppos(); p.yaw += wrap(Math.atan2(pp.x - p.pos.x, pp.z - p.pos.z) - p.yaw) * Math.min(1, dt * 6); }
  function updateCower(p, dt) {
    p.curSpeed = 0; p.cowerT -= dt;
    var pp = ppos(), aimed = Game.player && Game.player.aiming && playerArmed() && dist2(p.pos.x, p.pos.z, pp.x, pp.z) < 24 * 24;
    p.yaw += wrap(Math.atan2(pp.x - p.pos.x, pp.z - p.pos.z) - p.yaw) * Math.min(1, dt * 5);
    if (aimed) p.cowerT = Math.max(p.cowerT, 1.2);
    if (p.cowerT <= 0) { p.state = 'walk'; p.mode = restMode(p); pickWanderTarget(p); p.idle = rand(0.5, 1.5); if (Math.random() < 0.6) scare(p, pp.x, pp.z, rand(3, 5), false); }
  }
  function aimWatch(p) {
    var pl = plr(); if (pl.vehicle || pl.alive === false || !Game.player || !Game.player.aiming || !playerArmed()) return;
    var pp = ppos(), d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z);
    if (d2 > 20 * 20) return;
    var fx = Math.sin(pl.yaw || 0), fz = Math.cos(pl.yaw || 0), d = Math.sqrt(d2) || 1;
    if (((p.pos.x - pp.x) * fx + (p.pos.z - pp.z) * fz) / d < 0.86) return;
    if (p.state === 'flee' || p.state === 'cower' || p.comp) return;
    if (p.brave && Math.random() < 0.4) { scare(p, pp.x, pp.z, rand(4, 6), true); return; }
    if (p.seat) standUp(p);
    p.state = 'cower'; p.cowerT = rand(3, 5); p.mode = 'normal'; p.filmT = 0; p.panic = false;
    if (Math.random() < 0.5) feed(pick(['路人：「別開槍！」', '路人：「求求你，不要傷害我！」', '路人：「我什麼都沒做！」']));
  }

  // swimmers
  function swimTarget(p) {
    for (var i = 0; i < 14; i++) {
      var a = Math.random() * 6.283, d = rand(6, 22), x = p.homeX + Math.sin(a) * d, z = p.homeZ + Math.cos(a) * d;
      if (isWater(x, z) && inWorld(x, z)) { p.tx = x; p.tz = z; return true; }
    }
    return false;
  }

  function interact(targetId, actionId) {
    var p = findPedById(targetId), pl = plr(), pp = ppos();
    var res = { ok: false, message: '對方不在附近了' };
    if (!p || !p.alive || pl.alive === false) { emit('npcInteract', { id: targetId, action: actionId, ok: false }); return res; }
    var d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z);
    if (d2 > 7 * 7) { res.message = '距離太遠了'; emit('npcInteract', { id: targetId, action: actionId, ok: false }); return res; }
    if (!p.pers) initSocial(p);
    var pers = p.pers, cold = pers === '冷漠', rude = pers === '暴躁', shy = pers === '害羞';
    var ok = true, msg = '', money = 0, friendly = p.mood >= 40 && !(rude && p.mood < 45);
    if (actionId !== 'steal' && p.state !== 'cower') facePlayer(p);
    p.chatT = Math.max(p.chatT, 0.1);
    function mood(d) { p.mood = clamp(p.mood + d, 0, 100); }
    switch (actionId) {
      case 'greet': {
        mood(2); p.like += 0.5; startReact(p, rude && p.mood < 40 ? 'shrug' : 'wave', 2.2); p.chatT = 2.2;
        msg = lineFrom(p, p.greetPool ? pick(p.greetPool) : pick(GREET_LINES[pers] || GREET_LINES['親切'])); if (Math.random() < 0.35) repChange(0.5, 'greet'); break;
      }
      case 'chat': {
        if (p.mood < 18 || (rude && p.mood < 30 && Math.random() < 0.6)) { ok = false; startReact(p, 'angry', 2); msg = lineFrom(p, pick(REFUSE_LINES)); mood(-2); break; }
        var pool = p.chatPool ? p.chatPool.concat(p.chatPool, CHAT_BY[pers] || []) : CHAT_ANY.concat(CHAT_BY[pers] || [], CHAT_BY[pers] || [], CHAT_ZONE[p.zone] || []);
        if (p.pers === '愛聊天') p.chatT = 7; else p.chatT = 4.5;
        startReact(p, 'talk', p.chatT); mood(3); p.like += 0.5;
        msg = lineFrom(p, pick(pool)); if (Math.random() < 0.3) repChange(0.5, 'chat'); break;
      }
      case 'praise': {
        if (rude && p.mood < 35) { ok = false; startReact(p, 'shrug', 2); msg = lineFrom(p, '少來這套。'); mood(-1); break; }
        mood(shy ? 12 : 8); p.like += 1; startReact(p, shy ? 'thanks' : 'laugh', 2.4); p.chatT = 2.4; msg = lineFrom(p, pick(PRAISE_LINES)); repChange(1, 'praise'); break;
      }
      case 'highfive': {
        if (cold || p.mood < 28 || (shy && Math.random() < 0.4)) { ok = false; startReact(p, 'shrug', 1.8); msg = lineFrom(p, cold ? '……幼稚。' : '呃，不用了吧。'); break; }
        mood(6); p.like += 1; startReact(p, 'highfive', 1.6); p.chatT = 1.8; msg = lineFrom(p, pick(['啪！太棒了！', '來！擊個掌！', 'Yeah！'])); repChange(1, 'highfive'); emit('playerEmote', { type: 'highfive' }); break;
      }
      case 'drink': {
        if (!spend(20)) { ok = false; msg = '你的錢不夠（需要 $20）'; break; }
        if (rude && p.mood < 25 && Math.random() < 0.5) { startReact(p, 'shrug', 1.8); msg = lineFrom(p, '不用你請，錢拿回去。'); gain(20); ok = false; break; }
        mood(14); p.like += 2; startReact(p, 'drink', 3); p.chatT = 3; msg = lineFrom(p, pick(DRINK_LINES)) + '（-$20）'; money = -20; repChange(2, 'drink'); break;
      }
      case 'askway': {
        var targets = [], bl = S.blips || [], i;
        for (i = 0; i < bl.length; i++) if (bl[i] && (bl[i].type === 'shop' || bl[i].type === 'safehouse') && typeof bl[i].x === 'number') targets.push(bl[i]);
        var tg = null, bestD = 1e9;
        for (i = 0; i < targets.length; i++) { var dd = dist2(targets[i].x, targets[i].z, pp.x, pp.z); if (dd > 25 * 25 && dd < bestD && Math.random() < 0.75) { bestD = dd; tg = targets[i]; } }
        if (!tg && targets.length) tg = pick(targets);
        if (!tg) { var q = pointNearPlayer(60, 140); tg = { x: q.x, z: q.z, name: '附近的商店', type: 'shop' }; }
        if (rude && p.mood < 30) { ok = false; startReact(p, 'shrug', 2); msg = lineFrom(p, '我不知道啦，自己看地圖。'); break; }
        var ddx = tg.x - pp.x, ddz = tg.z - pp.z, dist = Math.sqrt(ddx * ddx + ddz * ddz), ang = Math.atan2(ddx, ddz), di = ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
        var nm = tg.name || '那邊的店';
        msg = lineFrom(p, '往' + DIRS[di] + '邊走大約 ' + Math.round(dist / 10) * 10 + ' 公尺，就是「' + nm + '」了。');
        p.pointRel = clamp(wrap(ang - p.yaw), -1.2, 1.2); startReact(p, 'point', 3); p.chatT = 3; mood(2);
        S.npcWaypoint = { x: tg.x, z: tg.z, name: nm, by: p.name };
        emit('waypointRequest', { x: tg.x, z: tg.z, name: nm, id: p.id, source: 'npc' });
        repChange(0.5, 'askway'); break;
      }
      case 'photo': {
        if (cold || p.mood < 25) { ok = false; startReact(p, 'shrug', 1.8); msg = lineFrom(p, '不要，我不喜歡拍照。'); break; }
        mood(5); p.like += 1; startReact(p, 'photo', 3.5); p.chatT = 3.5; msg = lineFrom(p, pick(['好啊，比個 YA！', '來，笑一個！', '把我拍帥一點喔！'])); repChange(1, 'photo');
        emit('photoRequest', { id: p.id, name: p.name, pos: { x: p.pos.x, y: p.pos.y || 0, z: p.pos.z } }); break;
      }
      case 'tip': {
        if (!spend(10)) { ok = false; msg = '你的錢不夠（需要 $10）'; break; }
        mood(10); p.like += 1.5; startReact(p, 'thanks', 2.2); p.chatT = 2.2; msg = lineFrom(p, pick(['哇，謝謝你！', '太客氣了，謝謝！', '你真大方！'])) + '（-$10）'; money = -10; repChange(1.5, 'tip'); break;
      }
      case 'beg': {
        var gv = p.mood >= 52 && !cold && Math.random() < 0.6;
        if (gv) { var amt = Math.floor(rand(5, 26)); gain(amt); money = amt; mood(-3); startReact(p, 'give', 1.8); msg = lineFrom(p, pick(['唉，這點給你吧。', '拿去買點吃的。', '好啦好啦，別說我沒幫你。'])) + '（+$' + amt + '）'; repChange(-0.5, 'beg'); }
        else { ok = false; mood(-4); startReact(p, 'shrug', 1.8); msg = lineFrom(p, pick(['我也沒什麼錢啦。', '不好意思，沒有。', '自己去找份工作啦。'])); repChange(-1, 'beg'); }
        break;
      }
      case 'follow': {
        var willing = !rude && !cold && (p.mood >= 55 || p.like >= 2) && !p.gang && !p.role;
        if (!willing) { ok = false; startReact(p, 'shrug', 1.8); msg = lineFrom(p, pick(['我還有事要忙，下次吧。', '不了，謝謝。'])); mood(-1); break; }
        for (var ci = 0; ci < S.peds.length; ci++) if (S.peds[ci] && S.peds[ci].comp) endCompanion(S.peds[ci], false);
        if (p.seat) standUp(p);
        p.comp = { t: 90 }; p.persist = true; p.mode = 'normal'; p.state = 'walk'; p.filmT = 0; p.partner = null; p.isFollower = false; p.atkCool = 0.4;
        mood(6); p.like += 2; startReact(p, 'cheer', 1.8); msg = lineFrom(p, pick(['好啊，我陪你走一段！', '有伴也不錯，走吧！'])) + '（同行 90 秒）'; repChange(2, 'follow'); break;
      }
      case 'dismiss': { endCompanion(p, true); msg = lineFrom(p, '好，那我先走囉。'); break; }
      case 'taunt': {
        mood(-22); p.like -= 2; repChange(p.isCop ? -3 : -2, 'taunt');
        if (p.isCop) { startReact(p, 'angry', 2); msg = lineFrom(p, '別惹事，小心我開罰單。'); break; }
        if (p.gang) { startReact(p, 'angry', 1.2); msg = lineFrom(p, '你說什麼？！'); provokeGang(p, true); break; }
        if (p.brave || rude) { startReact(p, 'angry', 1.2); msg = lineFrom(p, pick(['你找死啊？！', '來啊！誰怕誰！'])); startFight(p); }
        else { startReact(p, 'scared', 1.5); msg = lineFrom(p, pick(['你、你想幹嘛……', '神經病！'])); scare(p, pp.x, pp.z, rand(3, 5), false); }
        break;
      }
      case 'steal': {
        var fwx = Math.sin(p.yaw), fwz = Math.cos(p.yaw), tdx = pp.x - p.pos.x, tdz = pp.z - p.pos.z, tdl = Math.sqrt(tdx * tdx + tdz * tdz) || 1;
        var see = (fwx * tdx + fwz * tdz) / tdl, ch = see < -0.3 ? 0.6 : (see < 0.35 ? 0.38 : 0.14);
        if (p.brave) ch -= 0.06; if (p.mode === 'phone' || p.mode === 'chat') ch += 0.12; if (p.gang) ch -= 0.08; if ((pl.wanted || 0) > 0) ch -= 0.1;
        if (Math.random() < ch) {
          var loot = Math.floor(rand(15, 90)); gain(loot); money = loot; msg = '你神不知鬼不覺地摸走了 $' + loot + '！'; repChange(-3, 'steal');
          if (Math.random() < 0.18) crime(1);
        } else {
          ok = false; msg = lineFrom(p, '你剛剛是不是摸我的口袋？！抓小偷啊！'); repChange(-6, 'steal');
          startReact(p, 'angry', 1.5); mood(-30); facePlayer(p);
          if (p.gang) provokeGang(p, true);
          else if (p.brave) startFight(p);
          else scare(p, pp.x, pp.z, rand(5, 8), true);
          crime(1); feed('路人大喊：「有人偷東西！」');
          gunfireScareLite(p);
        }
        break;
      }
      case 'threaten': {
        mood(-30); p.like -= 3; repChange(-4, 'threaten');
        var armed = playerArmed();
        if (p.gang) { startReact(p, 'angry', 1.2); msg = lineFrom(p, armed ? '你有種就開槍！' : '你嚇唬誰啊？！'); provokeGang(p, true); break; }
        if (!armed && p.brave && Math.random() < 0.6) { startReact(p, 'angry', 1.2); msg = lineFrom(p, '你想怎樣？來啊！'); startFight(p); break; }
        var drop = Math.floor(rand(10, 60)); dropCash(p.pos.x, p.pos.z, drop);
        msg = lineFrom(p, pick(['別、別傷害我！錢給你！', '拜託不要！我把錢都給你！'])); startReact(p, 'scared', 1.4);
        scare(p, pp.x, pp.z, rand(6, 9), true);
        if (copNear(p.pos.x, p.pos.z, 60) || Math.random() < 0.3) crime(1);
        break;
      }
      case 'shop': {
        var st = p.role === 'clerk' ? shopTypeFor(p) : 'snack';
        startReact(p, 'wave', 1.6); msg = lineFrom(p, pick(['歡迎光臨！想買點什麼？', '來看看吧，今天有特價！']));
        var pay = { type: st, id: p.id, shopId: p.shop || null, name: p.name, cart: p.cart ? 'cart' : null };
        if (p.inInterior) { pay.interior = p.interiorId; pay.kind = IN.kind; pay.shopId = p.interiorId; pay.shop = interiorShopObj(st); }
        emit('shopOpen', pay);
        break;
      }
      case 'rob': {
        if (p.role === 'clerk') {
          if (p.inInterior) { var rr = robClerk(p); ok = rr.ok; msg = rr.msg; if (rr.money) money = rr.money; break; }
          ok = false; msg = '舉槍瞄準店員就能搶劫（按住瞄準）。'; break;
        }
        if (!playerArmed()) { ok = false; msg = lineFrom(p, '你……你不是來搶劫的吧？（需要拿武器）'); startReact(p, 'scared', 1.5); break; }
        var cash = Math.floor(rand(40, 130)); gain(cash); money = cash; repChange(-8, 'rob'); crime(2);
        p.handsUp = true; startReact(p, 'scared', 2.5); setTimeout(function () { p.handsUp = false; if (p.alive) scare(p, pp.x, pp.z, 6, true); }, 1800);
        msg = lineFrom(p, '別開槍！錢都給你！') + '（+$' + cash + '）'; break;
      }
      default: ok = false; msg = '不明的動作';
    }
    p.intCool = 1.5;
    res = { ok: ok, message: msg };
    if (money) res.money = money;
    emit('npcInteract', { id: p.id, action: actionId, ok: ok });
    if (msg) feed(msg);
    return res;
  }
  function gunfireScareLite(src) {
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (!o._aiPed || !o.alive || o === src || o.gang || o.role || o.comp || o.state === 'flee') continue;
      if (dist2(o.pos.x, o.pos.z, src.pos.x, src.pos.z) < 14 * 14 && Math.random() < 0.6) scare(o, src.pos.x, src.pos.z, rand(3, 5), false);
    }
  }

  // ===================== v8.1 室內場景：暫停室外、店員與顧客 =====================
  var IN = { id: null, kind: null, rec: null, npcs: [], hidden: [], holdT: 0, robbed: false, sawState: false };
  var SHOP_TYPE = { convenience: 'convenience', gun: 'gun', clothes: 'clothes', cafe: 'snack', gas: 'gas', safehouse: 'convenience', bank: 'convenience' };
  var CLERK_JOB = { convenience: '超商店員', gun: '槍械行老闆', clothes: '服飾店店員', cafe: '咖啡師', gas: '加油站店員', safehouse: '管理員', bank: '銀行行員' };
  var CLERK_GREET = {
    convenience: ['歡迎光臨！', '需要什麼請說一聲，今天關東煮特價。', '歡迎光臨，要不要來杯熱咖啡？'],
    gun: ['歡迎，先說好，這裡只准看不准亂摸。', '想找什麼家伙？儘管問。', '證件帶了嗎？開玩笑的，歡迎光臨。'],
    clothes: ['歡迎光臨！新款剛到貨喔。', '想找什麼風格？我可以幫你搭。', '試穿請到試衣間，鏡子在那邊。'],
    cafe: ['歡迎光臨，要喝點什麼？', '今天的特調很不錯喔。', '早安，還是要來杯拿鐵嗎？'],
    gas: ['歡迎光臨，加油請先付款。', '需要什麼嗎？零食飲料都在架上。', '路上小心，油價又漲了。'],
    safehouse: ['你好。'],
    bank: ['歡迎光臨索拉拉銀行，請問要辦理什麼業務？', '存款、提款或貸款，請到櫃檯。', '您好，請先抽號碼牌。']
  };
  var CLERK_CHAT = {
    convenience: ['半夜最怕遇到醉鬼，還好你看起來正常。', '我們這間的御飯糰賣得最好。', '聽說隔壁街的店前陣子被搶了，我都不敢睡。'],
    gun: ['這行最重要的是安全，別在店裡玩槍。', '最近霰彈槍賣得特別好，不知道大家在怕什麼。', '想打靶的話，後面有靶紙。'],
    clothes: ['今年流行的是寬鬆剪裁，配上這件外套超搭。', '你的身形穿什麼都好看啦。', '試穿不用錢，滿意再買就好。'],
    cafe: ['手沖咖啡要慢慢等，好東西值得等。', '我們的豆子是自己烘的。', '下午客人最多，現在剛好比較閒。'],
    gas: ['這站半夜常有人飆車經過。', '加油站的熱狗放太久了，我不建議你買。', '最近油價漲得誇張，客人都在抱怨。'],
    safehouse: ['有什麼需要儘管說。'],
    bank: ['金庫的門有七噸重，沒有密碼誰也打不開。', '保全老王每天都在睡覺……我是說，每天都很警覺。', '最近利率又調了，客人都在抱怨。']
  };

  function findInterior(id) {
    var w = Game.world, L = w && w.interiors, i;
    if (!L || !L.length) return null;
    for (i = 0; i < L.length; i++) if (L[i] && L[i].id === id) return L[i];
    return null;
  }
  function okPt(o) { return !!o && typeof o.x === 'number' && typeof o.z === 'number' && o.x === o.x && o.z === o.z; }
  function interiorShopObj(st) {
    var w = Game.world, L = w && w.shops, i, rec = IN.rec;
    if (L) for (i = 0; i < L.length; i++) if (L[i] && L[i].id === IN.id) return L[i];
    return { id: IN.id, type: st, name: (rec && (rec.nameZh || rec.name)) || '商店', nameZh: (rec && (rec.nameZh || rec.name)) || '商店' };
  }

  // --- pause / resume the outdoors ---
  function hideObj(o) { if (o && o.visible === true) { IN.hidden.push(o); o.visible = false; } }
  function holdVehicles() {
    var i, v, lists = [traffic, copCars, boats];
    for (var li = 0; li < lists.length; li++) for (i = 0; i < lists[li].length; i++) {
      v = lists[li][i] && lists[li][i].v;
      if (v && v.driver !== 'player' && v.control) { v.control.throttle = 0; v.control.brake = 1; if (typeof v.control.steer === 'number') v.control.steer = 0; }
    }
  }
  function pauseOutside() {
    var i, o, k;
    IN.hidden.length = 0;
    for (i = 0; i < S.peds.length; i++) { o = S.peds[i]; if (o && !o.inInterior) { hideObj(o.mesh); hideObj(o.cart); } }
    for (i = 0; i < S.cops.length; i++) { o = S.cops[i]; if (o) hideObj(o.mesh); }
    for (i = 0; i < S.helis.length; i++) { o = S.helis[i]; if (o) hideObj(o.mesh); }
    for (i = 0; i < pickups.length; i++) if (!pickups[i].ii) hideObj(pickups[i].mesh);
    for (i = 0; i < S.vehicles.length; i++) { o = S.vehicles[i]; if (o) hideObj(o.mesh); }
    if (birdIM) { for (k in birdIM) hideObj(birdIM[k]); }
    holdVehicles();
  }
  function restoreOutside() {
    var i, o, pp = ppos(), pl = plr();
    for (i = 0; i < IN.hidden.length; i++) IN.hidden[i].visible = true;
    IN.hidden.length = 0;
    for (i = S.peds.length - 1; i >= 0; i--) {
      o = S.peds[i];
      if (!o || o.inInterior || !o.pos) continue;
      if (!isFinite(o.pos.x) || !isFinite(o.pos.z)) { if (o._aiPed) removePed(o); continue; }
      if (o.isAnimal || !o._aiPed) continue;
      var dd = dist2(o.pos.x, o.pos.z, pp.x, pp.z);
      if (dd < 1.4 * 1.4) { var a = Math.atan2(o.pos.x - pp.x, o.pos.z - pp.z) || Math.random() * 6.28; o.pos.x = pp.x + Math.sin(a) * 2.2; o.pos.z = pp.z + Math.cos(a) * 2.2; }
      collide(o.pos, o.radius || 0.4);
      if (o.mesh) o.mesh.position.set(o.pos.x, o.mesh.position.y, o.pos.z);
    }
    for (i = S.cops.length - 1; i >= 0; i--) {
      o = S.cops[i];
      if (!o || !o.pos || !isFinite(o.pos.x) || !isFinite(o.pos.z)) { if (o) removeCop(o); continue; }
      if (dist2(o.pos.x, o.pos.z, pp.x, pp.z) < 1.4 * 1.4) { o.pos.x = pp.x + 2.2; o.pos.z = pp.z; }
      collide(o.pos, o.radius || 0.4);
    }
    for (i = pickups.length - 1; i >= 0; i--) {
      if (pickups[i].ii) { var pk = pickups[i]; rmFromScene(pk.mesh); pk.mesh.visible = true; if (pickupPool.length < 20) pickupPool.push(pk.mesh); pickups.splice(i, 1); }
    }
    if ((pl.wanted || 0) > 0) { spotted(); lostT = 0; hideT = 0; seenT = 0; }
    bustT = 0;
  }

  // --- interior NPCs ---
  function blockedI(x, z, r) { return blocked(x, z, r); }
  function mkLookFor(kind, id) {
    var wantF = (kind === 'clothes' || kind === 'cafe') ? 0.62 : (kind === 'gun' ? 0.12 : 0.42), L, tries = 0, fem;
    fem = Math.random() < wantF;
    do { L = genLook('city', 'casual'); tries++; } while ((L.sex === 'f') !== fem && tries < 10);
    fem = L.sex === 'f';
    L.kid = false; L.elder = kind === 'gun' ? Math.random() < 0.3 : false;
    if (L.elder) L.hairCol = pick([0xbbbbbb, 0xdddddd, 0x999999]);
    L.hairStyle = fem ? pick(['long', 'wavy', 'pony', 'bun', 'bob', 'short', 'curly']) : pick(['short', 'sidepart', 'buzz', 'curly', 'spiky', 'short']);
    L.prop = null; L.sleeves = 'short'; L.bottom = 'pants'; L.botTex = null; L.watch = Math.random() < 0.3 ? 0xc0c0c0 : null; L.hat = null; L.glasses = null; L.camera = false; L.backpack = null; L.sidebag = null;
    switch (kind) {
      case 'gun':
        L.build = pick(['muscle', 'heavy', 'avg']); L.bw = L.build === 'heavy' ? 1.12 : (L.build === 'muscle' ? 1.08 : 1);
        L.top = 'shirt'; L.topCol = pick([0x2b2f2a, 0x4a5240, 0x3a3a3a, 0x5a4a32]); L.topCol2 = L.topCol; L.sleeves = Math.random() < 0.5 ? 'long' : 'short';
        L.botCol = pick([0x2a2a2a, 0x3b3f35]); L.shoeCol = 0x3a2a18; L.boots = true; L.belt = 0x111111;
        if (Math.random() < 0.6) { L.hat = 'trucker'; L.hatCol = pick([0x2e7d32, 0x222222, 0xb01818]); }
        if (!fem && Math.random() < 0.6) L.beard = pick(['full', 'goatee', 'stubble']);
        if (Math.random() < 0.3) L.glasses = 'sun';
        break;
      case 'clothes':
        L.top = pick(['stripe', 'shirt', 'tee']); L.topCol = pick([0xf4f4f4, 0x1d3557, 0xe07a9a, 0x2a9d8f, 0xffb703]); L.topCol2 = 0x1d3557;
        L.botCol = pick([0x111111, 0x23395d, 0xf0f0f0, 0x8a5a2b]); L.shoeCol = pick([0xf0f0f0, 0x111111, 0xc0392b]);
        if (fem && Math.random() < 0.4) { L.bottom = 'skirt'; L.shoeType = 'heel'; }
        if (Math.random() < 0.35) L.glasses = 'reg'; if (fem) L.earring = pick([0xd9b84a, 0xe0e0e0, 0xff6f91]);
        if (Math.random() < 0.15) L.hairCol = pick([0xff6fa5, 0x6fa8ff, 0xb06fff]);
        break;
      case 'cafe':
        L.top = pick(['shirt', 'tee', 'polo']); L.topCol = pick([0xf4f1de, 0x8a5a2b, 0x2a2a2a, 0xd9c7a0]); L.topCol2 = 0x4a2f1a;
        L.botCol = pick([0x2a2a2a, 0x3b2f24]); L.belt = 0x4a2f1a;
        if (Math.random() < 0.3) { L.hat = pick(['beanie', 'band']); L.hatCol = pick([0x4a2f1a, 0x2a2a2a, 0xd9c7a0]); }
        if (fem) L.hairStyle = pick(['bun', 'pony', 'bob']);
        break;
      case 'gas':
        L.top = 'hivis'; L.topCol = pick([0x2c3e50, 0x5a6b7a, 0x3b5b8a]); L.vestCol = pick([0xff7b00, 0xffd000, 0xd4ff00]);
        L.botCol = 0x2c3e50; L.boots = true; L.hat = Math.random() < 0.6 ? 'cap' : null; L.hatCol = pick([0xb01818, 0x1d3557, 0xffd000]);
        break;
      case 'bank':
        L.top = 'shirt'; L.topCol = 0xf4f4f4; L.topCol2 = 0xf4f4f4; L.botCol = pick([0x1f2430, 0x2a2e3a]); L.shoeCol = 0x111111; L.sleeves = 'long';
        if (Math.random() < 0.4) L.glasses = 'reg';
        break;
      case 'guard':
        L.build = pick(['muscle', 'avg']); L.bw = L.build === 'muscle' ? 1.08 : 1; L.top = 'shirt'; L.topCol = 0x1b2a49; L.topCol2 = 0x1b2a49; L.sleeves = 'short';
        L.botCol = 0x1b2a49; L.shoeCol = 0x111111; L.boots = true; L.belt = 0x111111; L.hat = 'cap'; L.hatCol = 0x1b2a49; L.glasses = 'sun';
        break;
      default: // convenience
        L.top = 'polo'; L.topCol = pick([0x2a9d8f, 0xd62828, 0x1d6fa5, 0x6a994e, 0xe07a1f]); L.topCol2 = 0xffffff;
        L.botCol = pick([0x1f2430, 0x2c3e50]); L.shoeCol = pick([0x111111, 0xf0f0f0]);
        if (Math.random() < 0.4) { L.hat = 'cap'; L.hatCol = L.topCol; }
        if (Math.random() < 0.2) L.glasses = 'reg';
    }
    L.seed = (Math.random() * 4294967295) >>> 0;
    return L;
  }
  function newIntNpc(look, x, z, yaw, id) {
    var hm = makeHuman(look, 0), p;
    p = {
      id: ++pedIdCounter, look: look, mesh: hm.mesh, rig: hm.rig, pos: new THREE.Vector3(x, 0, z), yaw: yaw, hp: 40, radius: 0.38,
      alive: true, state: 'walk', mode: 'normal', baseMode: 'normal', isCop: false, isPed: true, _aiPed: true,
      inInterior: true, interiorId: id, persist: true, brave: false, gang: false, zone: 'city', beach: false, kind: 'customer'
    };
    p.takeHit = function (dmg, source) { pedHit(p, dmg, source); };
    p.speed = 1.2; p.tx = x; p.tz = z; p.idle = 0; p.fleeT = 0; p.thx = 0; p.thz = 0; p.panic = false; p.ph = Math.random() * 6; p.scan = 0; p.vx = 0; p.vz = 0;
    p.deadT = 0; p.fall = 0; p.curSpeed = 0; p.talkT = Math.random() * 6; p.cx = 0; p.cz = 0; p.acc = 0; p.filmT = 0; p.filmPost = 0; p.filmEv = -1; p.filmEvSeen = -1;
    p.partner = null; p.isFollower = false; p.seat = null; p.seatY = 0; p.sitT = 0; p.fightT = 0; p.punchT = 0; p.atkCool = 0; p.hostileT = 0; p.cool = 1; p.waving = 0; p.waveT = 2;
    p.lookX = x; p.lookZ = z; p.cart = null; p.handsUp = false; p.aiming = false; p.strafe = 1; p.homeX = x; p.homeZ = z; p.swimmer = false; p.amphib = false; p.swimming = false;
    p.comFight = false; p.pt = 0; p.fidT = undefined; p.cs = null;
    initSocial(p);
    var m = p.mesh; m.rotation.y = yaw; m.position.set(x, 0, z); m.visible = true; m.castShadow = false;
    p.rig.root.position.y = 0; p.rig.root.rotation.x = 0;
    addToScene(m);
    S.peds.push(p); IN.npcs.push(p);
    return p;
  }
  function intPoint(rec, avoid) {
    var base = okPt(rec.spawn) ? rec.spawn : (okPt(rec.exit) ? rec.exit : null), c = okPt(rec.counter) ? rec.counter : (okPt(rec.wardrobe) ? rec.wardrobe : null), i;
    if (!base) return null;
    if (!c) c = { x: base.x, z: base.z + 4 };
    var ux = c.x - base.x, uz = c.z - base.z, ul = Math.sqrt(ux * ux + uz * uz) || 1; ux /= ul; uz /= ul;
    for (i = 0; i < 30; i++) {
      var t = Math.random() * 1.1, x = base.x + (c.x - base.x) * t + rand(-3.2, 3.2), z = base.z + (c.z - base.z) * t + rand(-3.2, 3.2);
      if (blockedI(x, z, 0.5)) continue;
      if (okPt(rec.counter) && ((x - rec.counter.x) * ux + (z - rec.counter.z) * uz) > 0.2) continue; // 不進櫃檯後方
      if (!lineClear(base.x, base.z, x, z)) continue;
      if (avoid && dist2(x, z, avoid.x, avoid.z) < 1.3 * 1.3) continue;
      return { x: x, z: z };
    }
    return null;
  }
  function clearInteriorNpcs() {
    for (var i = IN.npcs.length - 1; i >= 0; i--) {
      var p = IN.npcs[i];
      rmFromScene(p.mesh);
      var si = S.peds.indexOf(p); if (si >= 0) S.peds.splice(si, 1);
      disposeHumanMesh(p.mesh);
      p.mesh = null; p.rig = null;
    }
    IN.npcs.length = 0;
  }
  function spawnInteriorNpcs(id, interior) {
    try {
      interior = interior || findInterior(id);
      clearInteriorNpcs();
      if (!interior || !id) return [];
      var kind = interior.kind || IN.kind || 'convenience', c = interior.counter, i, p, sp, clerk = null;
      sp = okPt(interior.spawn) ? interior.spawn : (okPt(interior.exit) ? interior.exit : null);
      if (kind !== 'safehouse' && okPt(c) && sp) {
        var ux = c.x - sp.x, uz = c.z - sp.z, ul = Math.sqrt(ux * ux + uz * uz) || 1, offs = [0.9, 1.2, 1.5, 1.9, 2.4], cx = c.x + ux / ul * 1.2, cz = c.z + uz / ul * 1.2;
        ux /= ul; uz /= ul;
        for (i = 0; i < offs.length; i++) { var qx = c.x + ux * offs[i], qz = c.z + uz * offs[i]; if (!blockedI(qx, qz, 0.32)) { cx = qx; cz = qz; break; } }
        clerk = newIntNpc(mkLookFor(kind, id), cx, cz, Math.atan2(-ux, -uz), id);
        clerk.role = 'clerk'; clerk.kind = 'shopkeeper'; clerk.shop = SHOP_TYPE[kind] || 'convenience'; clerk.job = CLERK_JOB[kind] || '店員';
        clerk.homeYaw = clerk.yaw; clerk.homeX = cx; clerk.homeZ = cz; clerk.robbed = false;
        clerk.greetPool = CLERK_GREET[kind] || CLERK_GREET.convenience; clerk.chatPool = CLERK_CHAT[kind] || CLERK_CHAT.convenience;
        clerk.pers = pick(['親切', '開朗', '愛聊天', '冷漠', '愛搞笑']); clerk.mood = rand(50, 80);
      }
      var nc = (kind === 'cafe' || kind === 'clothes') ? Math.floor(Math.random() * 3) : (kind === 'bank' ? 2 + Math.floor(Math.random() * 2) : 0);
      for (i = 0; i < nc; i++) {
        var q = intPoint(interior, null);
        if (!q) break;
        p = newIntNpc(genLook('city', pick(['casual', 'casual', 'tourist', 'business'])), q.x, q.z, Math.random() * 6.283, id);
        p.cs = { mode: 'browse', t: rand(1, 4), face: p.yaw, stuck: 0, lx: q.x, lz: q.z };
      }
      if (kind === 'bank' && okPt(interior.guard)) {   // v8.6 銀行保全（由 story.js 的搶銀行流程控制開火）
        var gd = newIntNpc(mkLookFor('guard', id), interior.guard.x, interior.guard.z, interior.guard.yaw || 0, id);
        gd.role = 'guard'; gd.kind = 'guard'; gd.job = '銀行保全'; gd.name = '保全' + pick(SURN); gd.hp = 90; gd.maxHp = 90; gd.gAlert = 0; gd.cs = null;
      }
      return IN.npcs.slice();
    } catch (e) { return []; }
  }

  function intHit(p, source) {
    if (!p.alive) return;
    if (p.role === 'guard') { p.gAlert = 12; if (source === 'player') { repChange(-4, 'hit'); if (crimeCool <= 0) { crimeCool = 2.5; crime(1); } } return; }
    p.state = 'cower'; p.cowerT = rand(4, 6); p.handsUp = p.role === 'clerk'; p.panic = false;
    if (source === 'player') { repChange(-4, 'hit'); if (crimeCool <= 0) { crimeCool = 2.5; crime(1); } }
  }
  function intShoot(d) {
    if (d && (d.source === 'cop' || d.fromAI)) return;
    if (d && d.weapon && SILENT_W[d.weapon]) return;
    for (var i = 0; i < IN.npcs.length; i++) {
      var p = IN.npcs[i];
      if (p.alive && p.state === 'walk' && p.role !== 'guard') { p.state = 'cower'; p.cowerT = rand(4, 7); p.handsUp = p.role === 'clerk'; }
    }
    if (crimeCool <= 0) { crimeCool = 2.5; crime(1); }
  }
  function ensureWanted(l) {
    if ((plr().wanted || 0) >= l) return;
    heat = Math.max(heat, heatFromLevel(l)); applyWanted(l);
  }
  var ROB_CASH = { convenience: [120, 320], gas: [100, 260], cafe: [80, 200], clothes: [150, 420], gun: [250, 600] };
  function robClerk(p) {
    var r = { ok: false, msg: '', money: 0 }, kind = IN.kind || 'convenience', i, q;
    if (p.robbed) { r.msg = lineFrom(p, '收銀機已經空了，你還要怎樣……'); return r; }
    if (!playerArmed()) { startReact(p, 'angry', 1.8); r.msg = lineFrom(p, '你空手來搶劫？別鬧了，我要報警了！'); repChange(-1, 'rob'); return r; }
    if (kind === 'bank' && Game.story && Game.story.bankHeist) { var bh = Game.story.bankHeist.start(IN.id, 'rob'); r.ok = !!bh.ok; r.msg = lineFrom(p, bh.line || '……'); return r; }   // v8.6 銀行搶案由 story.js 處理
    p.state = 'cower'; p.cowerT = 9; p.handsUp = true;
    for (i = 0; i < IN.npcs.length; i++) { q = IN.npcs[i]; if (q !== p && q.alive) { q.state = 'cower'; q.cowerT = rand(6, 9); q.handsUp = false; } }
    repChange(-8, 'rob'); crime(2); ensureWanted(2);
    if (Math.random() < (kind === 'gun' ? 0.55 : 0.9)) {
      var rg = ROB_CASH[kind] || ROB_CASH.convenience, cash = Math.floor(rand(rg[0], rg[1]));
      gain(cash); p.robbed = true; IN.robbed = true; r.ok = true; r.money = cash;
      r.msg = lineFrom(p, '別開槍！錢都給你！') + '（+$' + cash + '，兩星通緝，離開店面後警察會出現）';
      emit('shopRobbed', { interior: IN.id, kind: kind, amount: cash, ok: true });
    } else {
      r.msg = lineFrom(p, '你完蛋了！我已經按下警鈴了！') + '（搶劫失敗，兩星通緝）';
      emit('shopRobbed', { interior: IN.id, kind: kind, amount: 0, ok: false });
    }
    feed('商店搶案！警方會在你離開後趕到');
    return r;
  }

  function updateIntNpc(p, dt) {
    if (!p.mesh) return;
    if (!p.alive) { updateDead(p, dt); return; }
    var pp = ppos(), clerk = p.role === 'clerk';
    if (p.state !== 'walk' && p.state !== 'cower' && p.role !== 'guard') { p.state = 'cower'; p.cowerT = Math.max(p.fleeT || 0, 3.5); p.handsUp = clerk; p.panic = false; }
    if (p.punchT > 0) p.punchT -= dt;
    if (p.role !== 'guard' && Game.player && Game.player.aiming && playerArmed() && !plr().vehicle && dist2(p.pos.x, p.pos.z, pp.x, pp.z) < 8 * 8) {
      var fx = Math.sin(plr().yaw || 0), fz = Math.cos(plr().yaw || 0), dd = Math.sqrt(dist2(p.pos.x, p.pos.z, pp.x, pp.z)) || 1;
      if (((p.pos.x - pp.x) * fx + (p.pos.z - pp.z) * fz) / dd > 0.82) { if (p.state !== 'cower') { p.state = 'cower'; p.handsUp = clerk; } p.cowerT = Math.max(p.cowerT || 0, 1.2); }
    }
    if (p.state === 'cower') {
      p.curSpeed = 0; p.cowerT -= dt; facePlayerSoft(p, dt);
      if (p.cowerT <= 0) { p.state = 'walk'; p.handsUp = false; p.fleeT = 0; p.panic = false; }
    } else if (clerk) {
      p.curSpeed = 0;
      var dp = dist2(p.pos.x, p.pos.z, pp.x, pp.z);
      if (dp < 7 * 7) facePlayerSoft(p, dt); else p.yaw += wrap(p.homeYaw - p.yaw) * Math.min(1, dt * 3);
      p.pos.x += (p.homeX - p.pos.x) * Math.min(1, dt * 2); p.pos.z += (p.homeZ - p.pos.z) * Math.min(1, dt * 2);
    } else if (p.cs) {
      var cs = p.cs;
      if (p.chatT > 0) { p.curSpeed = 0; p.chatT -= dt; facePlayerSoft(p, dt); }
      else if (cs.mode === 'browse') {
        p.curSpeed = 0; cs.t -= dt; p.yaw += wrap(cs.face - p.yaw) * Math.min(1, dt * 4);
        if (cs.t <= 0) {
          var q = intPoint(IN.rec || {}, { x: pp.x, z: pp.z });
          if (q) { cs.mode = 'walk'; p.tx = q.x; p.tz = q.z; cs.stuck = 0; cs.lx = p.pos.x; cs.lz = p.pos.z; cs.chk = 0; } else cs.t = rand(2, 4);
        }
      } else {
        var dx = p.tx - p.pos.x, dz = p.tz - p.pos.z, d = Math.sqrt(dx * dx + dz * dz);
        cs.chk = (cs.chk || 0) + dt;
        if (cs.chk > 1.5) { cs.chk = 0; if (dist2(p.pos.x, p.pos.z, cs.lx, cs.lz) < 0.2 * 0.2) cs.stuck++; else cs.stuck = 0; cs.lx = p.pos.x; cs.lz = p.pos.z; }
        if (d < 0.4 || cs.stuck >= 2) {
          p.curSpeed = 0; cs.mode = 'browse'; cs.t = rand(3, 8); cs.face = p.yaw;
          var a0 = Math.random() * 6.283;
          for (var k = 0; k < 8; k++) { var aa = a0 + k * 0.785; if (blockedI(p.pos.x + Math.sin(aa) * 0.9, p.pos.z + Math.cos(aa) * 0.9, 0.3)) { cs.face = aa; break; } }
        } else moveHuman(p, dt, dx, dz, p.speed, 8);
      }
    }
    p.pos.y = 0;
    p.mesh.position.set(p.pos.x, 0, p.pos.z);
    p.mesh.rotation.y = p.yaw;
    poseHuman(p, dt, p.curSpeed);
  }
  function updateInterior(dt) {
    IN.holdT -= dt; if (IN.holdT <= 0) { IN.holdT = 0.5; holdVehicles(); }
    if (crimeCool > 0) crimeCool -= dt;
    for (var i = IN.npcs.length - 1; i >= 0; i--) updateIntNpc(IN.npcs[i], dt);
    updatePickups(dt);
  }

  function onIntEnter(d) {
    try {
      var id = d && d.id; if (!id) return;
      if (IN.id) onIntExit();
      var rec = findInterior(id);
      IN.id = id; IN.rec = rec; IN.kind = (d && d.kind) || (rec && rec.kind) || 'convenience'; IN.robbed = false; IN.holdT = 0; IN.sawState = S.interior === id;
      pauseOutside();
      spawnInteriorNpcs(id, rec);
    } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[ai] interiorEnter', e); }
  }
  function onIntExit() {
    if (!IN.id) return;
    try { clearInteriorNpcs(); } catch (e) {}
    try { restoreOutside(); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[ai] interiorExit', e); }
    IN.id = null; IN.kind = null; IN.rec = null; IN.robbed = false; IN.sawState = false;
  }
  function pollInterior() {
    var cur = S.interior || null;
    if (cur && IN.id !== cur) onIntEnter({ id: cur });
    else if (IN.id && cur === IN.id) IN.sawState = true;
    else if (IN.id && !cur && IN.sawState) onIntExit();
  }

  function init(game) {
    if (inited) return;
    inited = true;
    if (typeof plr().rep !== 'number' && S.player) S.player.rep = 0;
    if (Game.on) {
      Game.on('crime', onCrime);
      Game.on('shoot', onShoot);
      Game.on('explosion', onExplosion);
      Game.on('honk', onHonk);
      Game.on('vehicleCrash', onCrash);
      Game.on('settingsChanged', onSettings);
      Game.on('wantedChanged', onWantedChanged);
      Game.on('playerRespawn', onRespawn);
      Game.on('interiorEnter', onIntEnter);
      Game.on('interiorExit', onIntExit);
      Game.on('playerDied', function () { heat = 0; lostT = 0; hideT = 0; bustT = 0; S.search = null; });
    }
  }

  function update(dt, game) {
    if (!inited) init(game);
    if (S.running === false) return;
    if (!plr().pos) return;
    frame++; clock += dt;
    pollInterior();
    if (IN.id) { updateInterior(dt); return; }
    if (postCool > 0) postCool -= dt;
    managePeds(dt);
    manageGators(dt);
    updateBirds(dt);
    updateWanted(dt);
    manageCops(dt);
    updateBusted(dt);
    manageCopCars(dt);
    updateRoadblocks(dt);
    manageHelis(dt);
    manageTraffic(dt);
    manageBoats(dt);
    checkBoatOnLand(dt);
    updatePickups(dt);
  }

  Game.ai = {
    get peds() { return S.peds; },
    get cops() { return S.cops; },
    get helis() { return S.helis; },
    get search() { return S.search; },
    get heat() { return heat; },
    get seen() { return seen; },
    traffic: traffic,
    copCars: copCars,
    roadblocks: roadblocks,
    pickups: pickups,
    boats: boats,
    gators: gators,
    birds: birds,
    vendors: vendors,
    reportCrime: crime,
    dropCash: dropCash,
    spawnPed: makePed,                 // (x, z, beach|zoneType, {kind, look, persist})
    spawnCop: makeCop,
    spawnHeli: spawnHeli,
    spawnJet: spawnJet,
    spawnRoadblock: spawnRoadblock,
    spawnTrafficCar: spawnTrafficCar,
    spawnCopCar: spawnCopCar,
    spawnBoat: spawnBoat,
    spawnGator: spawnGator,
    spawnBirds: spawnBirds,
    spawnGroup: function (x, z, zone, gang) { spawnGroup({ x: x, z: z }, zone || zoneType(x, z), !!gang); },
    clearCops: clearCops,
    levelFromHeat: levelFromHeat,
    chaos: chaos,                      // (kind, x, z) -> nearby NPCs film it + maybe a Swarmgram post
    makeHuman: makeHuman,              // (look) -> {mesh: SkinnedMesh, rig}
    genLook: genLook,
    recolor: recolor,
    poseHuman: poseHuman,
    nearestInteractable: nearestInteractable,
    interact: interact,
    spawnInteriorNpcs: function (id, interior) { return spawnInteriorNpcs(id, interior); },
    clearInteriorNpcs: clearInteriorNpcs,
    get interiorId() { return IN.id; },
    get interiorNpcs() { return IN.npcs; },
    react: function (id, type, dur) { var p = findPedById(id); if (p) startReact(p, type, dur || 2); return !!p; },
    changeRep: repChange,
    setLod: setLod
  };

  Game.modules.ai = { init: init, update: update };
})();
