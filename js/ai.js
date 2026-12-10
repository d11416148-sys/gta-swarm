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
  var SKIN = [0xf6d2b4, 0xf1c8a0, 0xe0ac80, 0xd9a577, 0xc68642, 0xa86b3c, 0x8d5524, 0x6b4226, 0x5c3a21];
  var HAIRC = [0x111111, 0x1e140c, 0x2b1a10, 0x5a3519, 0x8a5a2b, 0xc9a050, 0xe2cf8e, 0xa0301c];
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
    L.hairStyle = fem ? pick(['long', 'long', 'pony', 'bun', 'short', 'curly', 'afro', 'long']) : pick(['short', 'short', 'buzz', 'bald', 'curly', 'afro', 'short', 'buzz']);
    if (L.elder && !fem && Math.random() < 0.5) L.hairStyle = 'bald';
    L.beard = (!fem && !L.kid && Math.random() < 0.3) ? pick(['full', 'goatee', 'stubble']) : null;
    L.top = 'tee'; L.topCol = pick(CASUAL); L.topCol2 = pick(CASUAL); L.sleeves = 'short';
    L.bottom = 'pants'; L.botCol = pick(PANTS); L.shoeCol = pick([0x111111, 0xf0f0f0, 0x5a3a1a, 0x2c3e50, 0x8b0000]);
    L.hat = null; L.hatCol = pick(CASUAL); L.glasses = null; L.prop = 'phone';
    var r = Math.random();
    switch (kind) {
      case 'business':
        L.top = 'suit'; L.topCol = pick(SUITS); L.topCol2 = pick(TIES); L.sleeves = 'long';
        L.bottom = fem && Math.random() < 0.5 ? 'skirt' : 'pants'; L.botCol = L.topCol; L.shoeCol = 0x111111;
        if (Math.random() < 0.25) L.glasses = 'reg'; L.belt = 0x111111;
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
        break;
      case 'vendor':
        L.top = 'tee'; L.topCol = pick([0xffffff, 0xe63946, 0x2a9df4, 0xffbe0b]); L.apron = true; L.hat = 'cap'; L.hatCol = pick([0xe63946, 0xffffff, 0x2a9df4]);
        L.bottom = 'pants'; L.botCol = pick(PANTS);
        break;
      case 'cop':
        L.top = 'police'; L.topCol = 0x1f3a7a; L.topCol2 = 0xd4af37; L.sleeves = 'short'; L.bottom = 'pants'; L.botCol = 0x14213d;
        L.shoeCol = 0x0a0a0a; L.belt = 0x0a0a0a; L.hat = 'police'; L.hatCol = 0x10151f; L.prop = 'gun'; L.kid = false; L.elder = false;
        if (Math.random() < 0.3) L.glasses = 'sun';
        break;
      case 'swat':
        L.top = 'swat'; L.topCol = 0x1d232b; L.sleeves = 'long'; L.bottom = 'pants'; L.botCol = 0x141414; L.shoeCol = 0x0a0a0a; L.boots = true;
        L.hat = 'helmet'; L.gloves = 0x111111; L.prop = 'gun'; L.belt = 0x0a0a0a; L.kid = false; L.elder = false; L.build = 'muscle'; L.bw = 1.1;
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
    }
    if (L.topCol === 0xffffff) L.topCol = 0xf2f2f2; // keep distinct from material white (story tintPed)
    L.shirt = L.topCol; L.pants = L.botCol; // v1 field names
    return L;
  }

  // ---------- human mesh: one SkinnedMesh, 13 bones ----------
  // bones: 0 root, 1 hips, 2 thL, 3 shL, 4 thR, 5 shR, 6 spine, 7 head, 8 uaL, 9 faL, 10 uaR, 11 faR, 12 prop
  function humanGeo(L) {
    var g = new GB(true), sk = L.skin, fem = L.sex === 'f', bw = L.bw || 1, hair = L.hairCol;
    var shW = (fem ? 0.38 : 0.44) * bw * (L.build === 'muscle' ? 1.1 : 1);
    var waistW = (fem ? 0.3 : 0.34) * bw * (L.build === 'heavy' ? 1.16 : 1);
    var hipW = (fem ? 0.36 : 0.34) * bw * (L.build === 'heavy' ? 1.1 : 1);
    var sx = shW / 2 + 0.05, lx = Math.max(0.085, hipW * 0.29), i, s;
    var swimB = L.bottom === 'trunks' || L.bottom === 'bikini';
    var longLegs = L.bottom === 'pants';
    var shorts = L.bottom === 'shorts' || L.bottom === 'trunks';
    // ---- legs
    for (s = -1; s <= 1; s += 2) {
      var x = s * lx, bt = s < 0 ? 2 : 4, bs = s < 0 ? 3 : 5;
      if (longLegs) g.box(x, 0.70, 0, 0.17, 0.44, 0.19, L.botCol, bt, { tw: 0.19, td: 0.2 });
      else if (shorts) {
        g.box(x, L.bottom === 'trunks' ? 0.83 : 0.79, 0, 0.185, L.bottom === 'trunks' ? 0.18 : 0.26, 0.2, L.botCol, bt, { tw: 0.195, td: 0.21 });
        g.box(x, 0.6, 0, 0.15, 0.25, 0.17, sk, bt, { tw: 0.17, td: 0.18 });
      } else g.box(x, 0.70, 0, 0.155, 0.44, 0.175, sk, bt, { tw: 0.18, td: 0.19 });
      g.box(x, 0.29, 0, 0.13, 0.38, 0.15, longLegs ? L.botCol : sk, bs, { tw: 0.15, td: 0.165 });
      if (L.boots) g.box(x, 0.15, 0.005, 0.155, 0.2, 0.175, L.shoeCol, bs);
      if (L.barefoot) g.box(x, 0.035, 0.03, 0.11, 0.07, 0.23, sk, bs);
      else {
        g.box(x, 0.055, 0.04, 0.145, 0.1, 0.27, L.shoeCol, bs);
        if (!L.boots && L.kind !== 'business') g.box(x, 0.012, 0.04, 0.15, 0.024, 0.275, 0xf4f4f4, bs);
      }
    }
    // ---- hips
    var hipCol = swimB ? L.botCol : (L.bottom === 'skirt' ? L.botCol : L.botCol);
    g.box(0, 0.975, 0, hipW, 0.19, 0.22, hipCol, 1, { tw: waistW, td: 0.215 });
    if (L.bottom === 'skirt') g.box(0, 0.8, 0, hipW * 1.35, 0.36, 0.3, L.botCol, 1, { tw: hipW * 1.02, td: 0.235 });
    if (L.belt) { g.box(0, 1.055, 0, waistW + 0.012, 0.04, 0.225, L.belt, 1); g.box(0, 1.055, 0.114, 0.05, 0.035, 0.01, 0xd4af37, 1); }
    // ---- torso (spine bone 6)
    var bare = L.top === 'none' || L.top === 'bikini';
    var tcol = bare ? sk : L.topCol;
    g.box(0, 1.25, 0, waistW, 0.5, 0.21, tcol, 6, { tw: shW, td: 0.23 });
    if (fem) g.box(0, 1.33, 0.1, shW * 0.72, 0.13, 0.07, L.top === 'bikini' ? L.swimCol : tcol, 6);
    if (L.build === 'heavy') g.box(0, 1.13, 0.09, waistW * 0.9, 0.24, 0.1, tcol, 6);
    g.box(0, 1.53, 0, 0.1, 0.09, 0.1, sk, 6);
    var fz = 0.113; // torso front surface (approx)
    switch (L.top) {
      case 'polo': case 'shirt':
        g.box(0, 1.49, 0.03, 0.2, 0.045, 0.2, L.top === 'polo' ? L.topCol2 : L.topCol, 6);
        g.box(0, 1.3, fz, 0.025, 0.3, 0.01, shade(L.topCol, 0.8), 6);
        break;
      case 'suit':
        g.box(0, 1.39, fz - 0.003, 0.1, 0.19, 0.012, 0xf2f2f2, 6, { tw: 0.17 });
        g.box(0, 1.31, fz + 0.004, 0.035, 0.3, 0.01, L.topCol2, 6, { tw: 0.05 });
        g.box(-0.07, 1.36, fz + 0.002, 0.05, 0.2, 0.01, shade(L.topCol, 0.75), 6, { rz: -0.35 });
        g.box(0.07, 1.36, fz + 0.002, 0.05, 0.2, 0.01, shade(L.topCol, 0.75), 6, { rz: 0.35 });
        break;
      case 'hawaii':
        for (i = 0; i < 7; i++) {
          var px = rand(-0.12, 0.12), py = rand(1.06, 1.44), side = i % 2 ? 1 : -1;
          g.box(px, py, side * fz, 0.06, 0.06, 0.012, i % 3 ? L.topCol2 : 0xffffff, 6);
        }
        g.box(0, 1.49, 0.03, 0.2, 0.04, 0.2, L.topCol, 6);
        break;
      case 'stripe':
        for (i = 0; i < 4; i++) {
          var sy = 1.08 + i * 0.11, f = (sy - 1.0) / 0.5, sw = waistW + (shW - waistW) * f + 0.012;
          g.box(0, sy, 0, sw, 0.035, 0.235, L.topCol2, 6);
        }
        break;
      case 'hivis':
        g.box(0, 1.25, 0, waistW + 0.02, 0.44, 0.235, L.vestCol, 6, { tw: shW * 0.86, td: 0.245 });
        g.box(0, 1.13, 0, waistW + 0.035, 0.035, 0.25, 0xd8d8d8, 6);
        g.box(0, 1.3, 0, waistW + (shW - waistW) * 0.6 + 0.035, 0.035, 0.25, 0xd8d8d8, 6);
        break;
      case 'overalls':
        g.box(0, 1.2, fz, waistW * 0.72, 0.3, 0.014, L.botCol, 6);
        g.box(-0.08, 1.4, fz, 0.04, 0.16, 0.012, L.botCol, 6); g.box(0.08, 1.4, fz, 0.04, 0.16, 0.012, L.botCol, 6);
        g.box(-0.08, 1.33, -fz, 0.04, 0.3, 0.012, L.botCol, 6); g.box(0.08, 1.33, -fz, 0.04, 0.3, 0.012, L.botCol, 6);
        g.box(0, 1.42, 0, shW * 0.9 + 0.01, 0.025, 0.235, L.topCol2, 6);
        g.box(0, 1.47, 0, shW * 0.95 + 0.01, 0.02, 0.237, L.topCol2, 6);
        break;
      case 'camo':
        for (i = 0; i < 9; i++) g.box(rand(-0.12, 0.12), rand(1.05, 1.45), (i % 2 ? 1 : -1) * fz, rand(0.05, 0.1), rand(0.04, 0.08), 0.012, i % 3 ? L.topCol2 : L.topCol3, 6);
        break;
      case 'hoodie':
        g.box(0, 1.5, -0.12, 0.26, 0.15, 0.09, L.topCol, 6);
        g.box(0, 1.12, fz, 0.22, 0.1, 0.014, shade(L.topCol, 0.8), 6);
        g.box(-0.04, 1.38, fz, 0.012, 0.12, 0.01, 0xeeeeee, 6); g.box(0.04, 1.38, fz, 0.012, 0.12, 0.01, 0xeeeeee, 6);
        break;
      case 'bikini':
        g.box(0, 1.33, 0.005, shW * 0.8, 0.1, 0.24, L.swimCol, 6);
        break;
      case 'police':
        g.box(-0.1, 1.36, fz, 0.05, 0.06, 0.012, 0xd4af37, 6);
        g.box(0.11, 1.38, fz, 0.05, 0.08, 0.02, 0x111111, 6);
        g.box(0, 1.49, 0.03, 0.2, 0.045, 0.2, L.topCol, 6);
        g.box(-0.07, 1.31, fz, 0.06, 0.018, 0.01, 0xd8d8d8, 6);
        g.box(waistW / 2 + 0.03, 0.98, 0.02, 0.06, 0.16, 0.1, 0x0a0a0a, 1); // holster
        break;
      case 'swat':
        g.box(0, 1.24, 0, waistW + 0.06, 0.48, 0.28, 0x0d0d0d, 6, { tw: shW + 0.02, td: 0.3 });
        g.box(-0.08, 1.12, 0.15, 0.08, 0.1, 0.04, 0x1a1a1a, 6); g.box(0.08, 1.12, 0.15, 0.08, 0.1, 0.04, 0x1a1a1a, 6);
        g.box(0, 1.3, -0.152, 0.22, 0.06, 0.01, 0xd8d8d8, 6);
        break;
      default:
        if (L.print) g.box(0, 1.32, fz, 0.13, 0.09, 0.01, L.print, 6);
    }
    if (L.apron) g.box(0, 1.08, fz + 0.005, waistW * 0.85, 0.46, 0.012, 0xf4f4f4, 6);
    if (L.chain) { g.box(0, 1.45, fz + 0.002, 0.14, 0.018, 0.01, 0xd4af37, 6); g.box(0, 1.41, fz + 0.004, 0.03, 0.04, 0.012, 0xd4af37, 6); }
    if (L.camera) {
      g.box(-0.07, 1.37, fz, 0.018, 0.22, 0.01, 0x111111, 6, { rz: 0.35 }); g.box(0.07, 1.37, fz, 0.018, 0.22, 0.01, 0x111111, 6, { rz: -0.35 });
      g.box(0, 1.22, 0.15, 0.14, 0.085, 0.06, 0x1a1a1a, 6); g.box(0, 1.215, 0.19, 0.06, 0.06, 0.04, 0x333333, 6);
    }
    if (L.backpack) {
      g.box(0, 1.25, -0.17, 0.28, 0.36, 0.13, L.backpack, 6);
      g.box(-0.1, 1.33, fz, 0.035, 0.24, 0.012, shade(L.backpack, 0.7), 6); g.box(0.1, 1.33, fz, 0.035, 0.24, 0.012, shade(L.backpack, 0.7), 6);
    }
    if (L.sidebag) {
      g.box(-(hipW / 2 + 0.05), 1.0, 0.02, 0.07, 0.2, 0.22, L.sidebag, 1);
      g.box(0, 1.27, fz + 0.003, 0.03, 0.55, 0.01, L.sidebag, 6, { rz: -0.6 });
    }
    // ---- arms
    var upCol = L.sleeves === 'none' ? sk : L.topCol, foreCol = L.sleeves === 'long' ? L.topCol : sk;
    if (L.top === 'hivis' && L.sleeves !== 'none') upCol = L.topCol;
    if (L.top === 'none' || L.top === 'bikini') { upCol = sk; foreCol = sk; }
    for (s = -1; s <= 1; s += 2) {
      var ax = s * sx, ua = s < 0 ? 8 : 10, fa = s < 0 ? 9 : 11;
      if (L.sleeves === 'short' && upCol !== sk) {
        g.box(ax, 1.37, 0, 0.14, 0.16, 0.15, upCol, ua);
        g.box(ax, 1.22, 0, 0.11, 0.17, 0.12, sk, ua, { tw: 0.12 });
      } else g.box(ax, 1.29, 0, 0.115, 0.31, 0.125, upCol, ua, { tw: 0.135, td: 0.14 });
      g.box(ax, 1.0, 0, 0.1, 0.27, 0.11, foreCol, fa, { tw: 0.112, td: 0.12 });
      g.box(ax, 0.82, 0.01, 0.085, 0.1, 0.1, L.gloves || sk, fa);
      if (s < 0 && (L.kind === 'business' || L.kind === 'yacht')) g.box(ax, 0.9, 0, 0.112, 0.03, 0.122, 0xd4af37, fa);
    }
    // ---- prop (bone 12, hidden by scaling bone to ~0 when unused)
    if (L.prop === 'gun') {
      g.box(sx, 0.8, 0.12, 0.045, 0.08, 0.22, 0x151515, 12);
      g.box(sx, 0.75, 0.05, 0.04, 0.1, 0.05, 0x151515, 12);
    } else {
      g.box(sx, 0.86, 0.07, 0.075, 0.14, 0.018, 0x1a1a1a, 12);
      g.box(sx, 0.86, 0.08, 0.06, 0.115, 0.004, 0x6ec6ff, 12);
    }
    // ---- head (bone 7) with face
    var hy = 1.665;
    g.box(0, hy, 0, 0.2, 0.27, 0.235, sk, 7, { tw: 0.235, td: 0.25 });
    g.box(-0.122, 1.66, 0, 0.03, 0.07, 0.05, sk, 7); g.box(0.122, 1.66, 0, 0.03, 0.07, 0.05, sk, 7);
    g.box(0, 1.645, 0.128, 0.045, 0.07, 0.04, shade(sk, 0.92), 7, { tw: 0.03 });
    for (s = -1; s <= 1; s += 2) {
      g.box(s * 0.052, 1.69, 0.121, 0.052, 0.03, 0.01, 0xf5f5f5, 7);
      g.box(s * 0.052, 1.69, 0.127, 0.025, 0.028, 0.006, L.eyeCol, 7);
      g.box(s * 0.055, 1.722, 0.124, 0.062, 0.016, 0.012, shade(L.elder ? 0x888888 : hair, 0.8), 7, { rz: s * (fem ? -0.12 : 0.05) });
      if (fem) g.box(s * 0.075, 1.7, 0.124, 0.012, 0.02, 0.008, 0x111111, 7);
    }
    var mz = 0.12;
    if (L.beard === 'full') {
      g.box(0, 1.585, 0.06, 0.215, 0.12, 0.15, hair, 7, { tw: 0.23 });
      g.box(0, 1.612, 0.128, 0.09, 0.022, 0.02, hair, 7);
      mz = 0.138;
    } else if (L.beard === 'goatee') { g.box(0, 1.565, 0.115, 0.06, 0.06, 0.03, hair, 7); g.box(0, 1.612, 0.124, 0.08, 0.018, 0.012, hair, 7); }
    else if (L.beard === 'stubble') g.box(0, 1.585, 0.05, 0.205, 0.08, 0.15, shade(sk, 0.78), 7);
    g.box(0, 1.592, mz, 0.075, 0.016, 0.012, L.lip, 7);
    if (L.glasses === 'sun') {
      g.box(0, 1.69, 0.133, 0.19, 0.045, 0.012, 0x0a0a0a, 7);
      g.box(-0.105, 1.7, 0.06, 0.008, 0.015, 0.14, 0x0a0a0a, 7); g.box(0.105, 1.7, 0.06, 0.008, 0.015, 0.14, 0x0a0a0a, 7);
    } else if (L.glasses === 'reg') {
      g.box(0, 1.708, 0.133, 0.19, 0.012, 0.01, 0x222222, 7);
      g.box(-0.052, 1.69, 0.132, 0.06, 0.04, 0.004, 0xbcd4e6, 7); g.box(0.052, 1.69, 0.132, 0.06, 0.04, 0.004, 0xbcd4e6, 7);
    }
    var covered = L.hat === 'helmet' || L.hat === 'beanie' || L.hat === 'hard';
    var hs = L.hairStyle;
    if (hs !== 'bald' && !covered) {
      if (hs === 'afro') g.box(0, 1.79, -0.015, 0.31, 0.2, 0.31, hair, 7, { tw: 0.27, td: 0.27 });
      else if (hs === 'buzz') { g.box(0, 1.795, -0.005, 0.24, 0.03, 0.255, hair, 7); g.box(0, 1.71, -0.12, 0.235, 0.15, 0.02, hair, 7); }
      else {
        g.box(0, 1.8, -0.01, 0.245, 0.06, 0.26, hair, 7);
        g.box(0, 1.71, -0.118, 0.24, 0.18, 0.03, hair, 7);
        g.box(-0.118, 1.75, -0.03, 0.015, 0.09, 0.19, hair, 7); g.box(0.118, 1.75, -0.03, 0.015, 0.09, 0.19, hair, 7);
        if (!L.hat) g.box(fem ? 0.03 : 0, 1.775, 0.12, fem ? 0.17 : 0.22, 0.03, 0.02, hair, 7);
        if (hs === 'long') {
          g.box(0, 1.57, -0.13, 0.25, 0.36, 0.05, hair, 7, { tw: 0.245 });
          g.box(-0.124, 1.64, -0.03, 0.02, 0.26, 0.18, hair, 7); g.box(0.124, 1.64, -0.03, 0.02, 0.26, 0.18, hair, 7);
        } else if (hs === 'pony') g.box(0, 1.64, -0.165, 0.07, 0.24, 0.07, hair, 7, { rx: 0.25 });
        else if (hs === 'bun') g.box(0, 1.845, -0.07, 0.11, 0.1, 0.11, hair, 7);
        else if (hs === 'curly') for (i = 0; i < 5; i++) g.box(rand(-0.09, 0.09), 1.83, rand(-0.1, 0.08), 0.08, 0.05, 0.08, hair, 7);
      }
    } else if (hs === 'bald' && L.elder && !covered) g.box(0, 1.69, -0.118, 0.24, 0.07, 0.03, hair, 7);
    // hats
    var hc = L.hatCol;
    switch (L.hat) {
      case 'cap': case 'trucker': case 'police':
        g.box(0, 1.815, -0.005, 0.255, 0.08, 0.27, hc, 7, { tw: 0.24, td: 0.25 });
        g.box(0, 1.785, L.capBack ? -0.19 : 0.19, 0.22, 0.02, 0.13, L.hat === 'police' ? 0x0a0a0a : hc, 7);
        if (L.hat === 'trucker') g.box(0, 1.82, 0.13, 0.2, 0.07, 0.01, 0xf0f0f0, 7);
        if (L.hat === 'police') g.box(0, 1.83, 0.132, 0.05, 0.04, 0.01, 0xd4af37, 7);
        break;
      case 'sun':
        g.cyl(0, 1.79, 0, 0.3, 0.3, 0.02, 10, hc, 7);
        g.cyl(0, 1.85, 0, 0.13, 0.14, 0.12, 10, hc, 7);
        g.cyl(0, 1.805, 0, 0.145, 0.145, 0.03, 10, shade(hc, 0.55), 7);
        break;
      case 'bucket':
        g.cyl(0, 1.84, 0, 0.14, 0.16, 0.12, 8, hc, 7);
        g.cyl(0, 1.77, 0, 0.17, 0.22, 0.05, 8, hc, 7);
        break;
      case 'beanie': g.box(0, 1.8, -0.01, 0.255, 0.15, 0.27, hc, 7, { tw: 0.22, td: 0.23 }); break;
      case 'hard':
        g.cyl(0, 1.835, 0, 0.12, 0.145, 0.11, 8, hc, 7);
        g.cyl(0, 1.785, 0.02, 0.175, 0.175, 0.02, 8, hc, 7);
        break;
      case 'captain':
        g.box(0, 1.835, 0, 0.27, 0.075, 0.28, 0xf5f5f5, 7, { tw: 0.29, td: 0.3 });
        g.box(0, 1.795, 0, 0.255, 0.03, 0.265, 0x111111, 7);
        g.box(0, 1.78, 0.17, 0.2, 0.015, 0.1, 0x111111, 7);
        g.box(0, 1.815, 0.142, 0.06, 0.03, 0.01, 0xd4af37, 7);
        break;
      case 'bandana':
        g.box(0, 1.785, -0.005, 0.252, 0.075, 0.267, hc, 7);
        g.box(0, 1.77, -0.15, 0.06, 0.05, 0.05, hc, 7);
        break;
      case 'band': g.box(0, 1.76, 0, 0.25, 0.04, 0.265, hc, 7); break;
      case 'helmet':
        g.box(0, 1.79, -0.01, 0.29, 0.17, 0.31, 0x151a20, 7, { tw: 0.26, td: 0.27 });
        g.box(0, 1.69, 0.135, 0.24, 0.07, 0.02, 0x050505, 7);
        break;
    }
    return { geo: g.build(), sx: sx, lx: lx };
  }

  function makeHumanRig(lx, sx) {
    var root = bone(null, 0, 0, 0), hips = bone(root, 0, 0.92, 0);
    var thL = bone(hips, -lx, 0, 0), shL = bone(thL, 0, -0.44, 0), thR = bone(hips, lx, 0, 0), shR = bone(thR, 0, -0.44, 0);
    var spine = bone(hips, 0, 0.08, 0), head = bone(spine, 0, 0.52, 0);
    var uaL = bone(spine, -sx, 0.44, 0), faL = bone(uaL, 0, -0.3, 0), uaR = bone(spine, sx, 0.44, 0), faR = bone(uaR, 0, -0.3, 0);
    var prop = bone(faR, 0, -0.32, 0.04);
    return [root, hips, thL, shL, thR, shR, spine, head, uaL, faL, uaR, faR, prop];
  }

  function makeHuman(L) {
    var hg = humanGeo(L), arr = makeHumanRig(hg.lx, hg.sx);
    var mesh = makeSkinned(hg.geo, arr);
    var rig = { root: arr[0], hips: arr[1], thL: arr[2], shL: arr[3], thR: arr[4], shR: arr[5], spine: arr[6], head: arr[7], uaL: arr[8], faL: arr[9], uaR: arr[10], faR: arr[11], prop: arr[12] };
    rig.prop.scale.set(0.001, 0.001, 0.001);
    // v1/v3 compat (story.js handsUp uses userData.armL/armR)
    mesh.userData.legL = rig.thL; mesh.userData.legR = rig.thR; mesh.userData.armL = rig.uaL; mesh.userData.armR = rig.uaR;
    mesh.userData.rig = rig;
    var hs = L.height || 1, ws = L.kid ? 0.82 : 1;
    if (L.kid) hs *= 0.72;
    mesh.scale.set(hs * ws, hs, hs * ws);
    mesh.castShadow = false;
    return { mesh: mesh, rig: rig };
  }

  // recolour vertices of one colour (used for story role tints)
  function recolor(mesh, fromHex, toHex) {
    var col = mesh && mesh.geometry && mesh.geometry.getAttribute && mesh.geometry.getAttribute('color');
    if (!col) return;
    var a = rgb(fromHex), b = rgb(toHex), arr = col.array;
    for (var i = 0; i < arr.length; i += 3) {
      if (Math.abs(arr[i] - a[0]) < 0.003 && Math.abs(arr[i + 1] - a[1]) < 0.003 && Math.abs(arr[i + 2] - a[2]) < 0.003) { arr[i] = b[0]; arr[i + 1] = b[1]; arr[i + 2] = b[2]; }
    }
    col.needsUpdate = true;
  }

  // ---------- pose / animation (bones) ----------
  function poseHuman(o, dt, speed) {
    var B = o.rig; if (!B) return;
    var k = Math.min(1, dt * 14);
    var tL = 0, tR = 0, sL = 0, sR = 0, uaL = 0.05, uaR = 0.05, faL = -0.15, faR = -0.15, zL = -0.06, zR = 0.06;
    var spine = 0, hx = 0, hy = 0, rootY = 0, prop = 0, mode = o.mode;
    if (o.look && o.look.elder) spine = 0.12;
    if (speed > 0.15) {
      o.ph = (o.ph || 0) + dt * (3 + speed * 1.7);
      var amp = Math.min(1.0, 0.3 + speed * 0.14), s = Math.sin(o.ph), run = speed > 3;
      tL = s * amp; tR = -s * amp;
      sL = Math.max(0, Math.sin(o.ph + 1.2)) * amp * 1.3;
      sR = Math.max(0, -Math.sin(o.ph + 1.2)) * amp * 1.3;
      uaL = -s * amp * 0.85; uaR = s * amp * 0.85;
      faL = faR = run ? -1.3 : -0.3;
      spine += run ? 0.18 : 0.04;
      rootY = Math.abs(Math.cos(o.ph)) * (run ? 0.06 : 0.025) - (run ? 0.03 : 0.01);
    }
    if (o.handsUp) { uaL = uaR = -2.9; faL = faR = -0.2; zL = -0.25; zR = 0.25; }
    else if (o.isCop || o.state === 'hostile' || (o.role === 'gang' && o.alive)) {
      if (o.aiming || o.state === 'hostile' || o.role === 'gang') { uaR = -1.5; faR = -0.05; zR = 0; uaL = -1.35; faL = -0.35; zL = 0.5; prop = 1; }
      if (o.crouch) { tL = tR = -1.25; sL = sR = 1.9; rootY = -0.36; spine = 0.25; }
    } else if (o.state === 'flee' && o.panic) {
      o.ph += dt * 4;
      uaL = -2.8 + Math.sin(o.ph * 1.7) * 0.35; uaR = -2.8 + Math.sin(o.ph * 1.7 + 1.5) * 0.35;
      zL = -0.35; zR = 0.35; faL = faR = -0.3;
    } else if (o.state === 'fight') {
      uaL = -0.95; faL = -1.75; uaR = -0.95; faR = -1.75; zL = -0.1; zR = 0.1; spine = 0.12;
      if (o.punchT > 0) { uaR = -1.55; faR = -0.1; spine = 0.22; }
    } else if (o.state !== 'flee') {
      if (mode === 'sit') {
        if ((o.seatY || 0) > 0.2) { tL = tR = -1.5708; sL = sR = 1.5708; rootY = o.seatY + 0.04 - 0.92; uaL = uaR = -0.35; faL = faR = -0.7; }
        else { tL = tR = -1.45; sL = sR = 0.25; rootY = -0.8; spine = -0.3; uaL = uaR = 0.55; faL = faR = 0; zL = -0.15; zR = 0.15; }
      } else if (mode === 'phone') { uaR = -0.45; faR = -1.35; hx = 0.35; prop = 1; }
      else if (mode === 'chat') {
        o.talkT = (o.talkT || 0) + dt;
        uaR = -0.5 + Math.sin(o.talkT * 3.7 + o.id) * 0.4; faR = -0.9 + Math.sin(o.talkT * 2.9 + o.id) * 0.4;
        uaL = -0.2 + Math.sin(o.talkT * 2.3 + o.id * 2) * 0.2; faL = -0.6;
        hy = Math.sin(o.talkT * 0.7 + o.id) * 0.3;
      } else if (mode === 'vendor') {
        if (o.waving > 0) { uaR = -2.75; faR = -0.4 + Math.sin(o.waving * 12) * 0.5; zR = 0.25; }
        else { uaL = uaR = -0.5; faL = faR = -1.2; }
      } else if (mode === 'couple') { zL = -0.3; uaL = Math.min(uaL, -0.15); }
      if (o.filmT > 0) { uaR = -1.2; faR = -1.05; zR = -0.15; uaL = -1.0; faL = -1.15; zL = 0.35; prop = 1; hx = -0.05; }
    }
    if (o.filmT > 0 || (mode === 'vendor' && o.waving > 0)) hy = clamp(wrap(Math.atan2(o.lookX - o.pos.x, o.lookZ - o.pos.z) - o.yaw), -1.1, 1.1);
    B.thL.rotation.x += (tL - B.thL.rotation.x) * k; B.thR.rotation.x += (tR - B.thR.rotation.x) * k;
    B.shL.rotation.x += (sL - B.shL.rotation.x) * k; B.shR.rotation.x += (sR - B.shR.rotation.x) * k;
    B.uaL.rotation.x += (uaL - B.uaL.rotation.x) * k; B.uaR.rotation.x += (uaR - B.uaR.rotation.x) * k;
    B.uaL.rotation.z += (zL - B.uaL.rotation.z) * k; B.uaR.rotation.z += (zR - B.uaR.rotation.z) * k;
    B.faL.rotation.x += (faL - B.faL.rotation.x) * k; B.faR.rotation.x += (faR - B.faR.rotation.x) * k;
    B.spine.rotation.x += (spine - B.spine.rotation.x) * k;
    B.head.rotation.x += (hx - B.head.rotation.x) * k; B.head.rotation.y += (hy - B.head.rotation.y) * k;
    B.root.position.y += (rootY - B.root.position.y) * k;
    var ps = prop ? 1 : 0.001;
    if (B.prop.scale.x !== ps) B.prop.scale.set(ps, ps, ps);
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
    g.position.set(x, 0.6 + groundY(x, z), z);
    addToScene(g);
    pickups.push({ mesh: g, x: x, z: z, amount: amount || Math.floor(rand(10, 51)), t: Math.random() * 6, life: 60 });
  }
  function updatePickups(dt) {
    var pp = ppos(), p = plr(), r = p.vehicle ? 3.0 : 1.7, i;
    for (i = pickups.length - 1; i >= 0; i--) {
      var k = pickups[i];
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
    o.rollZ = rand(-0.4, 0.4);
    if (o.seat) freeSeat(o);
    if (o.isAnimal) {
      emit('animalKilled', { animal: o });
      if (source === 'player') feed(o.kind === 'gator' ? '鱷魚倒下了' : '動物倒下了');
      return;
    }
    if (isCop) {
      emit('copKilled', { cop: o });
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
    var B = p.rig; B.root.position.y = 0;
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
      var hm = makeHuman(look);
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
    if (!p.alive || p.role) return;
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
    if (o.fall < 1) o.fall = Math.min(1, o.fall + dt * 2.5);
    o.pos.x += o.vx * dt; o.pos.z += o.vz * dt;
    o.vx *= Math.max(0, 1 - dt * 5); o.vz *= Math.max(0, 1 - dt * 5);
    collide(o.pos, o.radius);
    if (o.isAnimal) return;
    o.mesh.rotation.x = -o.fall * Math.PI / 2;
    o.mesh.rotation.z = o.rollZ * o.fall;
    o.mesh.position.set(o.pos.x, (o.pos.y || 0) + o.fall * 0.18, o.pos.z);
    var B = o.rig;
    if (B && o.fall < 1.01 && o.deadT < 1.5) {
      B.root.position.y = 0;
      B.thL.rotation.x = 0.3 * o.fall; B.thR.rotation.x = -0.2 * o.fall; B.shL.rotation.x = 0.2; B.shR.rotation.x = 0.5 * o.fall;
      B.uaL.rotation.x = -2.4 * o.fall; B.uaR.rotation.x = -1.2 * o.fall; B.uaL.rotation.z = 0; B.uaR.rotation.z = 0;
      B.faL.rotation.x = 0; B.faR.rotation.x = -0.4; B.spine.rotation.x = 0; B.head.rotation.set(0, 0.4 * o.fall, 0);
      B.prop.scale.set(0.001, 0.001, 0.001);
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
      if (!o.amphib && isWater(o.pos.x, o.pos.z)) { o.pos.x = ox; o.pos.z = oz; hit = true; }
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
    if (moveHuman(p, dt, rx, rz, p.panic ? 6.0 : 5.4, 14)) { p.thx = p.pos.x - rz; p.thz = p.pos.z + rx; }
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
      if (p.state === 'walk' && p.filmT <= 0 && p.mode !== 'vendor') filmCheck(p, 0.25);
    }
    var st = p.state;
    if (st === 'flee') updateFlee(p, dt);
    else if (st === 'fight') updateFight(p, dt);
    else if (st === 'hostile') updateHostile(p, dt);
    else updateCalm(p, dt);
    if (near) p.pos.y = groundY(p.pos.x, p.pos.z);
    p.mesh.position.set(p.pos.x, p.pos.y, p.pos.z);
    p.mesh.rotation.y = p.yaw;
    if (near) poseHuman(p, dt, p.curSpeed);
  }

  function removePed(p) {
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
      if (p.mesh.skeleton && p.mesh.skeleton.dispose) p.mesh.skeleton.dispose();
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
    for (i = S.peds.length - 1; i >= 0; i--) {
      var p = S.peds[i];
      if (!p || !p.pos || p.isAnimal || !p._aiPed) continue;
      var d2 = dist2(p.pos.x, p.pos.z, pp.x, pp.z), near = d2 < 60 * 60;
      if (p.alive && !near && !p.role && p.state !== 'hostile' && p.state !== 'fight') {
        p.acc += dt;
        if (((frame + p.id) & 3) === 0) { updatePed(p, p.acc, false); p.acc = 0; }
      } else { updatePed(p, dt + p.acc, near); p.acc = 0; }
      if (doShadow) { var cs = sh && d2 < 28 * 28; if (p.mesh.castShadow !== cs) p.mesh.castShadow = cs; }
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
    var hm = makeHuman(look);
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
      cop.hp -= dmg;
      if (source === 'player' && copHitCool <= 0) { copHitCool = 3; crime(2); }
      if (cop.hp <= 0) killEntity(cop, source, true);
    };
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
  var CAR_TYPES = ['sedan', 'sedan', 'sports', 'suv', 'truck'];
  function pickCarType() {
    var r = Math.random(), t;
    if (r < 0.1 && hasType('motorbike')) t = 'motorbike';
    else if (r < 0.2 && hasType('convertible')) t = 'convertible';
    else if (r < 0.3 && hasType('muscle')) t = 'muscle';
    else if (r < 0.38 && hasType('van')) t = 'van';
    else if (r < 0.43 && hasType('taxi')) t = 'taxi';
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
    for (var i = 0; i < S.helis.length; i++) if (S.helis[i].alive && !S.helis[i].leave) n++;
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
    var i = S.helis.indexOf(h); if (i >= 0) S.helis.splice(i, 1);
  }
  function updateHeli(h, dt) {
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
  function manageHelis(dt) {
    var p = plr(), w = p.wanted || 0, i;
    for (i = S.helis.length - 1; i >= 0; i--) updateHeli(S.helis[i], dt);
    if (w >= 4 && p.alive !== false) {
      heliT -= dt;
      if (heliT <= 0 && aliveHelis() < (w >= 5 ? 2 : 1)) { heliT = w >= 5 ? 12 : 20; spawnHeli(); }
    } else if (w < 4) heliT = Math.max(heliT, 5);
  }
  var HELI_DMG = { pistol: 25, smg: 16, shotgun: 45, rifle: 30, fists: 0 };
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
    if (d && (d.source === 'cop' || d.fromAI)) return;
    if (d && d.weapon === 'fists') return;
    shootHelis(d);
    var pp = ppos();
    var sp = (d && d.pos) || pp;
    var witness = false, i, o;
    birdScare.x = sp.x; birdScare.z = sp.z; birdScare.t = clock;
    for (i = 0; i < S.peds.length; i++) {
      o = S.peds[i];
      if (!o.alive || o.isAnimal || o.role) continue;
      var d2 = dist2(o.pos.x, o.pos.z, sp.x, sp.z);
      if (o.gang && d2 < 30 * 30) { provokeGang(o, true); continue; }
      if (d2 < 35 * 35) {
        scare(o, sp.x, sp.z, rand(5, 9), true);
        if (dist2(o.pos.x, o.pos.z, pp.x, pp.z) < 30 * 30) witness = true;
      }
    }
    for (i = 0; i < S.cops.length; i++) {
      o = S.cops[i];
      if (o.alive && dist2(o.pos.x, o.pos.z, pp.x, pp.z) < 60 * 60) witness = true;
    }
    if (witness && crimeCool <= 0) { crimeCool = 2.5; crime(1); }
    chaos('shooting', sp.x, sp.z);
  }
  function onExplosion(d) {
    var pos = d && d.pos;
    if (!pos) return;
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
    if (!pos) return;
    for (var i = 0; i < S.peds.length; i++) {
      var o = S.peds[i];
      if (o.alive && !o.isAnimal && !o.role && o.state === 'walk' && o.mode !== 'sit' && dist2(o.pos.x, o.pos.z, pos.x, pos.z) < 8 * 8 && Math.random() < 0.35)
        scare(o, pos.x, pos.z, 1.5, false);
    }
  }
  var lastCrashChaos = -99;
  function onCrash(d) {
    var v = d && d.vehicle;
    if (!v || !v.pos || v.driver !== 'player' || (d.speed || 0) < 12) return;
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
  function init(game) {
    if (inited) return;
    inited = true;
    if (Game.on) {
      Game.on('crime', onCrime);
      Game.on('shoot', onShoot);
      Game.on('explosion', onExplosion);
      Game.on('honk', onHonk);
      Game.on('vehicleCrash', onCrash);
      Game.on('settingsChanged', onSettings);
      Game.on('wantedChanged', onWantedChanged);
      Game.on('playerRespawn', onRespawn);
      Game.on('playerDied', function () { heat = 0; lostT = 0; hideT = 0; bustT = 0; S.search = null; });
    }
  }

  function update(dt, game) {
    if (!inited) init(game);
    if (S.running === false) return;
    if (!plr().pos) return;
    frame++; clock += dt;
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
    poseHuman: poseHuman
  };

  Game.modules.ai = { init: init, update: update };
})();
