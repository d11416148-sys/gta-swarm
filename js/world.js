/* world.js - procedural Solara map, day/night cycle, shadows, weather, water. Registers Game.modules.world and Game.world.
 * Conventions: yaw -> forward vector = (sin(yaw), cos(yaw)) in (x,z), i.e. yaw 0 faces +z.
 * Data (colliders, roads, zones, water, shops, safehouses, spawn) is generated at script load (no THREE needed); meshes are built in init().
 * v2: real-time sun shadows, golden-hour palette, cloudy sky shader, glow sprites, traffic lights, rain weather.
 * v4 "Solara": 900 m map. Downtown grid + belt blocks, Solara Beltway ring road, Neon Beach (art-deco hotels, promenade,
 *     boardwalk, beach, pier), Neon Marina (basin, piers, moored boats), Port Halden (warehouses, containers, cranes, quay),
 *     Palm Grove suburb (houses, yards, pools), Sawgrass Wetlands swamp (channels, ponds, cypress/mangroves, stilt shacks, dirt road),
 *     Solara Causeway bridge over the port canal. Shader water + shore foam. Shops, gas stations, safehouses.
 */
(function () {
  'use strict';
  var root = (typeof window !== 'undefined') ? window : globalThis;
  var Game = root.Game = root.Game || { modules: {}, state: {} };

  // ---------- constants ----------
  var SIZE = 900, HW = 445;                                  // map spans [-450,450]; boundary walls at +-445
  var XL = [-350, -250, -150, -50, 50, 150, 250, 300];       // north-south road center x (300 = Ocean Drive)
  var ZL = [-350, -250, -150, -50, 50, 150, 250, 350];       // east-west road center z
  var LINES = ZL;
  var RH = 10;            // road half width
  var HALF = 40;          // block half extent (between road edges)
  var NS_Z0 = -360, NS_Z1 = 360, EW_X0 = -360, EW_X1 = 310;  // grid road extents
  var BEACH_X = 326;      // sand starts (east of promenade + boardwalk)
  var SHORE_X = 380;      // ocean starts
  var WALL_X = HW;
  var WATER_Y = -0.3;
  var DAY_LEN = 240;
  var PARK = { cx: -100, cz: 100 };
  var PIER_Z = -60;
  var CANAL = { x0: -112, x1: -88, z0: -425, z1: -292 };

  // ---------- seeded rng ----------
  function mkRng(s) {
    return function () {
      s |= 0; s = s + 0x6D2B79F5 | 0;
      var t = Math.imul(s ^ s >>> 15, 1 | s);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var rnd = mkRng(1337);      // data rng (colliders, lots, trees)
  var prnd = mkRng(90210);    // prop data rng
  var drnd = mkRng(4242);     // decor/visual rng (build time only)
  var srnd = mkRng(777);      // runtime sampling rng (random points)
  function rr(a, b) { return a + rnd() * (b - a); }
  function dr(a, b) { return a + drnd() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function smooth(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function hex(h) { return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]; }
  function mulc(c, f) { return [c[0] * f, c[1] * f, c[2] * f]; }

  // ---------- zones ----------
  var zones = [
    { id: 'causeway', name: 'Solara Causeway', nameZh: '索拉拉堤道', type: 'highway', minX: -126, maxX: -74, minZ: -362, maxZ: -332 },
    { id: 'marina', name: 'Neon Marina', nameZh: '霓虹灣遊艇碼頭', type: 'marina', minX: 260, maxX: 450, minZ: -450, maxZ: -360 },
    { id: 'vice_beach', name: 'Neon Beach', nameZh: '霓虹灣海灘', type: 'beach', minX: 260, maxX: 450, minZ: -360, maxZ: 450 },
    { id: 'port', name: 'Port Halden', nameZh: '哈爾登港', type: 'industrial', minX: -340, maxX: 260, minZ: -450, maxZ: -260 },
    { id: 'suburb', name: 'Palm Grove', nameZh: '棕櫚林住宅區', type: 'suburb', minX: -340, maxX: 260, minZ: 260, maxZ: 450 },
    { id: 'swamp', name: 'Sawgrass Wetlands', nameZh: '鋸草濕地', type: 'swamp', minX: -450, maxX: -340, minZ: -450, maxZ: 450 },
    { id: 'downtown', name: 'Downtown Neon Bay', nameZh: '霓虹灣市中心', type: 'city', minX: -340, maxX: 260, minZ: -260, maxZ: 260 }
  ];
  function zoneAt(x, z) {
    var i, Z, best = null, bd = 1e18;
    for (i = 0; i < zones.length; i++) {
      Z = zones[i];
      if (x >= Z.minX && x <= Z.maxX && z >= Z.minZ && z <= Z.maxZ) return Z;
    }
    for (i = 1; i < zones.length; i++) {   // outside the map: nearest zone
      Z = zones[i];
      var dx = x < Z.minX ? Z.minX - x : (x > Z.maxX ? x - Z.maxX : 0), dz = z < Z.minZ ? Z.minZ - z : (z > Z.maxZ ? z - Z.maxZ : 0);
      if (dx * dx + dz * dz < bd) { bd = dx * dx + dz * dz; best = Z; }
    }
    return best;
  }

  // ---------- water ----------
  var waterRects = [
    { x0: SHORE_X, x1: 1e5, z0: -1e5, z1: 1e5, k: 'ocean', w: 9 },
    { x0: 300, x1: SHORE_X, z0: -1e5, z1: -368, k: 'marina', w: 4 },
    { x0: -345, x1: 300, z0: -1e5, z1: -425, k: 'port', w: 4 },
    { x0: CANAL.x0, x1: CANAL.x1, z0: -425, z1: CANAL.z1, k: 'canal', w: 3 },
    { x0: -1e5, x1: -425, z0: -1e5, z1: 1e5, k: 'swamp', w: 4 },
    { x0: -428, x1: -410, z0: -306, z1: -294, k: 'swamp', w: 3 },
    { x0: -428, x1: -410, z0: 294, z1: 306, k: 'swamp', w: 3 },
    { x0: -428, x1: -400, z0: -416, z1: -404, k: 'swamp', w: 3 },
    { x0: -428, x1: -405, z0: 404, z1: 416, k: 'swamp', w: 3 }
  ];
  var waterCircles = [
    { x: -377, z: -120, r: 11 }, { x: -376, z: -40, r: 9 }, { x: -378, z: 60, r: 11.5 }, { x: -376, z: 140, r: 10 },
    { x: -398, z: -300, r: 24 }, { x: -400, z: 300, r: 24 }, { x: -392, z: -410, r: 18 }, { x: -395, z: 410, r: 18 }
  ];
  // walkable/driveable decks over water (bridges, piers)
  var decks = [
    { x0: CANAL.x0 - 2, x1: CANAL.x1 + 2, z0: -361, z1: -333, h: 0, k: 'bridge' },
    { x0: CANAL.x0 - 2, x1: CANAL.x1 + 2, z0: -411, z1: -399, h: 0, k: 'bridge' },
    { x0: 368, x1: 442, z0: PIER_Z - 3, z1: PIER_Z + 3, h: 0.3, k: 'pier' },
    { x0: 428, x1: 442, z0: PIER_Z - 7, z1: PIER_Z + 7, h: 0.3, k: 'pier' }
  ];
  var MPIERS = [318, 340, 362];
  for (var mp = 0; mp < MPIERS.length; mp++) decks.push({ x0: MPIERS[mp] - 1.5, x1: MPIERS[mp] + 1.5, z0: -432, z1: -366, h: 0.25, k: 'pier' });
  function inR(r, x, z) { return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1; }
  function deckAt(x, z) { for (var i = 0; i < decks.length; i++) if (inR(decks[i], x, z)) return decks[i]; return null; }
  function rawWater(x, z) {
    var i;
    for (i = 0; i < waterRects.length; i++) if (inR(waterRects[i], x, z)) return true;
    for (i = 0; i < waterCircles.length; i++) { var c = waterCircles[i], dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz < c.r * c.r) return true; }
    return false;
  }
  function isWater(x, z) { return !deckAt(x, z) && rawWater(x, z); }

  // ---------- generated data ----------
  var colliders = [], roads = [], blocks = [], lots = [], trees = [], palms = [], lamps = [], ramps = [], props = [];
  var hotels = [], houses = [], warehouses = [], stacks = [], cranes = [], shacks = [], shopLots = [], stations = [], mboats = [];
  var reserved = [], sidewalkSegs = [], shops = [], safehouses = [];

  function addCollider(minX, maxX, minZ, maxZ, h, kind) {
    var c = { minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ, h: h, kind: kind || 'building' };
    colliders.push(c); return c;
  }
  function isReserved(x, z, r) {
    for (var i = 0; i < reserved.length; i++) { var p = reserved[i], dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < r * r) return true; }
    return false;
  }

  // ---------- road loops ----------
  function densify(pts, step) {
    var out = [], n = pts.length;
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n], dx = b.x - a.x, dz = b.z - a.z, L = Math.sqrt(dx * dx + dz * dz), m = Math.max(1, Math.ceil(L / step));
      for (var k = 0; k < m; k++) out.push({ x: a.x + dx * k / m, z: a.z + dz * k / m });
    }
    return out;
  }
  // right-hand lane offset of a polyline (closed or open). right of heading (tx,tz) is (-tz,tx).
  function offsetLine(pl, d, closed) {
    var out = [], n = pl.length;
    function nrm(a, b) { var dx = b.x - a.x, dz = b.z - a.z, l = Math.sqrt(dx * dx + dz * dz) || 1; return [-dz / l, dx / l]; }
    for (var i = 0; i < n; i++) {
      var hasP = closed || i > 0, hasN = closed || i < n - 1, n1 = null, n2 = null;
      if (hasP) n1 = nrm(pl[(i - 1 + n) % n], pl[i]);
      if (hasN) n2 = nrm(pl[i], pl[(i + 1) % n]);
      var nx, nz, sc = 1;
      if (n1 && n2) { nx = n1[0] + n2[0]; nz = n1[1] + n2[1]; var l = Math.sqrt(nx * nx + nz * nz) || 1; nx /= l; nz /= l; sc = 1 / Math.max(0.3, nx * n1[0] + nz * n1[1]); }
      else { var q = n1 || n2; nx = q[0]; nz = q[1]; }
      out.push({ x: pl[i].x + nx * d * sc, z: pl[i].z + nz * d * sc });
    }
    return out;
  }
  function P(x, z) { return { x: x, z: z }; }
  // two-lane out-and-back loop along an open polyline (ends should sit on a wide road for the hairpin)
  function uLoop(pl, lane) {
    var back = pl.slice().reverse();
    return densify(offsetLine(pl, lane, false).concat(offsetLine(back, lane, false)), 22);
  }
  var RING = [P(-350, -350), P(300, -350), P(300, 350), P(-350, 350)];
  var localRoads = [   // {pl, hw (half width), lane, kind}
    { pl: [P(-350, -200), P(-398, -200), P(-398, 200), P(-350, 200)], hw: 4, lane: 2.2, kind: 'dirt' },
    { pl: [P(-300, 350), P(-300, 405), P(250, 405), P(250, 350)], hw: 5, lane: 2.5, kind: 'street' },
    { pl: [P(-250, -350), P(-250, -405), P(250, -405), P(250, -350)], hw: 6, lane: 3, kind: 'port' }
  ];

  // ---------- shops (quadrant storefronts / gas stations in city-grid blocks) ----------
  var SHOPDEF = [
    { id: 'mart_downtown', type: 'convenience', name: '24/7 Mart', nameZh: '24/7 超商', cx: -100, cz: 0, sx: 1, sz: 1, sign: 17 },
    { id: 'ammu_downtown', type: 'gun', name: 'Ammu-Swarm', nameZh: 'Ammu-Swarm 槍械行', cx: 100, cz: -100, sx: -1, sz: 1, sign: 16 },
    { id: 'threads_downtown', type: 'clothes', name: 'Threads & Co', nameZh: '潮流服飾', cx: 0, cz: 100, sx: 1, sz: -1, sign: 19 },
    { id: 'mart_west', type: 'convenience', name: '24/7 Mart', nameZh: '24/7 超商', cx: -300, cz: 0, sx: 1, sz: -1, sign: 17 },
    { id: 'ammu_port', type: 'gun', name: 'Ammu-Swarm', nameZh: 'Ammu-Swarm 槍械行', cx: 0, cz: -300, sx: -1, sz: 1, sign: 16 },
    { id: 'gas_palmgrove', type: 'gas', name: 'Gas-N-Go Palm Grove', nameZh: 'Gas-N-Go 加油站', cx: 100, cz: 300, sx: -1, sz: -1, sign: 18, gas: true },
    { id: 'gas_port', type: 'gas', name: 'Gas-N-Go Port', nameZh: 'Gas-N-Go 加油站', cx: -300, cz: -300, sx: 1, sz: 1, sign: 18, gas: true },
    { id: 'gas_sawgrass', type: 'gas', name: 'Gas-N-Go Sawgrass Wetlands', nameZh: 'Gas-N-Go 加油站', cx: -300, cz: 200, sx: -1, sz: -1, sign: 18, gas: true },
    { id: 'bank_downtown', type: 'bank', name: 'Swarm Bank', nameZh: '索拉拉銀行', cx: 0, cz: 0, sx: 1, sz: 1, sign: 0 }   // v8.6 可搶的銀行
  ];
  function quadRect(cx, cz, sx, sz) {
    return { x0: sx > 0 ? cx + 1 : cx - 34, x1: sx > 0 ? cx + 34 : cx - 1, z0: sz > 0 ? cz + 1 : cz - 34, z1: sz > 0 ? cz + 34 : cz - 1 };
  }
  function overlap(a, x0, x1, z0, z1) { return a && x0 < a.x1 && x1 > a.x0 && z0 < a.z1 && z1 > a.z0; }

  var BPAL = [0x8d8f94, 0xa39b8f, 0x7b6f66, 0xb5aea3, 0x6f7885, 0x9c7f6b, 0x8a9298, 0xc2b9a8, 0x5f6670, 0xa8624a, 0x7f8f9f, 0x4f6d8c];

  function genBlocks() {
    for (var i = 0; i < 6; i++) for (var j = 0; j < 7; j++) {
      var cx = -300 + 100 * i, cz = -300 + 100 * j;
      var B = { i: i, j: j, cx: cx, cz: cz, park: (cx === PARK.cx && cz === PARK.cz), type: cz === 300 ? 'suburb' : (cz === -300 ? 'industrial' : 'city'), reserve: null, shop: null };
      blocks.push(B);
      // road ring (lane centers, 5m inside the block side of each road)
      var o = 45, pts = [], s, k;
      var corners = [[cx - o, cz - o], [cx + o, cz - o], [cx + o, cz + o], [cx - o, cz + o]];
      for (k = 0; k < 4; k++) {
        var a = corners[k], b = corners[(k + 1) % 4];
        for (s = 0; s < 3; s++) pts.push({ x: a[0] + (b[0] - a[0]) * s / 3, z: a[1] + (b[1] - a[1]) * s / 3 });
      }
      roads.push(pts);
    }
    // Solara Beltway (both directions) + local roads
    roads.push(densify(offsetLine(RING, 5, true), 22));
    roads.push(densify(offsetLine(RING.slice().reverse(), 5, true), 22));
    for (var r = 0; r < localRoads.length; r++) roads.push(uLoop(localRoads[r].pl, localRoads[r].lane));
  }
  function blockAt(cx, cz) { for (var i = 0; i < blocks.length; i++) if (blocks[i].cx === cx && blocks[i].cz === cz) return blocks[i]; return null; }

  function genShops() {
    for (var n = 0; n < SHOPDEF.length; n++) {
      var D = SHOPDEF[n], B = blockAt(D.cx, D.cz); if (!B) continue;
      var Q = quadRect(D.cx, D.cz, D.sx, D.sz), sx = D.sx, zc = D.cz + D.sz * 17.5, yaw = sx > 0 ? Math.PI / 2 : -Math.PI / 2, door, counter;
      B.reserve = Q; B.shop = D;
      if (D.gas) {
        var kx0 = D.cx + sx * 3, kx1 = D.cx + sx * 11, kz0 = D.cz + D.sz * 6, kz1 = D.cz + D.sz * 20;
        var K = { x0: Math.min(kx0, kx1), x1: Math.max(kx0, kx1), z0: Math.min(kz0, kz1), z1: Math.max(kz0, kz1) };
        var kzc = D.cz + D.sz * 13;
        addCollider(K.x0, K.x1, K.z0, K.z1, 4.5, 'building');
        var ccx = D.cx + sx * 22, ccz = D.cz + D.sz * 17.5, st = { def: D, Q: Q, K: K, sx: sx, sz: D.sz, ccx: ccx, ccz: ccz, kzc: kzc };
        for (var px = -1; px <= 1; px += 2) for (var pz = -1; pz <= 1; pz += 2) addCollider(ccx + px * 6 - 0.25, ccx + px * 6 + 0.25, ccz + pz * 8 - 0.25, ccz + pz * 8 + 0.25, 5, 'prop');
        for (var pi = -1; pi <= 1; pi += 2) addCollider(ccx - 0.6, ccx + 0.6, ccz + pi * 4.5 - 1.6, ccz + pi * 4.5 + 1.6, 1.4, 'prop');
        st.pylon = { x: D.cx + sx * 31, z: D.cz + D.sz * 31 };
        addCollider(st.pylon.x - 0.3, st.pylon.x + 0.3, st.pylon.z - 0.3, st.pylon.z + 0.3, 7, 'prop');
        stations.push(st);
        door = { x: D.cx + sx * 13, z: kzc }; counter = { x: D.cx + sx * 11.9, z: kzc, yaw: yaw };
      } else {
        var h = 7 + Math.round(rnd() * 4);
        var SL = { x0: Q.x0, x1: Q.x1, z0: Q.z0, z1: Q.z1, h: h, def: D, sx: sx, zc: zc };
        shopLots.push(SL);
        addCollider(Q.x0, Q.x1, Q.z0, Q.z1, h, 'building');
        door = { x: D.cx + sx * 37, z: zc }; counter = { x: D.cx + sx * 35, z: zc, yaw: yaw };
      }
      shops.push({ id: D.id, type: D.type, name: D.name, nameZh: D.nameZh, door: door, counter: counter, zone: zoneAt(door.x, door.z).id });
      reserved.push(door); reserved.push({ x: counter.x, z: counter.z });
    }
  }

  function genLots(B) {
    var cx = B.cx, cz = B.cz;
    var dist = Math.max(Math.abs(cx), Math.abs(cz));
    var down = clamp(1 - dist / 220, 0, 1);
    var U = 34, p = rnd(), list = [];
    function lot(x0, x1, z0, z1, big) {
      var sh = rr(0, 3);
      x0 += sh * (rnd() < 0.5 ? 1 : 0); x1 -= sh * (rnd() < 0.5 ? 1 : 0);
      z0 += sh * (rnd() < 0.5 ? 1 : 0); z1 -= sh * (rnd() < 0.5 ? 1 : 0);
      var h = 8 + rnd() * 16 + down * down * rnd() * 75;
      if (big) h *= 1.15;
      if (cx === 200 || cx === -300) h = Math.min(h, 10 + rnd() * 14);
      h = Math.round(h * 2) / 2;
      var col = BPAL[Math.floor(rnd() * BPAL.length)];
      if (h > 50) col = [0x5f7a96, 0x6d8aa6, 0x4f6d8c, 0x8a9fb3][Math.floor(rnd() * 4)];
      if (overlap(B.reserve, x0, x1, z0, z1)) return;
      list.push({ x0: x0, x1: x1, z0: z0, z1: z1, h: h, col: col, cx: cx, cz: cz });
    }
    if (B.reserve) p = 0.9;   // force 4 quadrants so the shop quadrant is free
    if (p < 0.25) lot(cx - U, cx + U, cz - U, cz + U, true);
    else if (p < 0.5) { lot(cx - U, cx - 1, cz - U, cz + U); lot(cx + 1, cx + U, cz - U, cz + U); }
    else if (p < 0.75) { lot(cx - U, cx + U, cz - U, cz - 1); lot(cx - U, cx + U, cz + 1, cz + U); }
    else {
      var q = [[cx - U, cx - 1, cz - U, cz - 1], [cx + 1, cx + U, cz - U, cz - 1], [cx - U, cx - 1, cz + 1, cz + U], [cx + 1, cx + U, cz + 1, cz + U]];
      for (var k = 0; k < 4; k++) if (rnd() > 0.12 || B.reserve) lot(q[k][0], q[k][1], q[k][2], q[k][3]);
    }
    for (var m = 0; m < list.length; m++) {
      var L = list[m];
      lots.push(L);
      addCollider(L.x0, L.x1, L.z0, L.z1, L.h, 'building');
    }
  }

  var HOUSECOL = [0xf3e6cf, 0xe9c9a8, 0xcfe3e6, 0xf2d0d8, 0xe2e8c8, 0xffffff, 0xd8c8b0, 0xbfd8f0];
  var ROOFCOL = [0x9a4a32, 0x6a6e78, 0xb5653e, 0x4f5a66, 0x8a5a40];
  // house: body rect, front direction fz (+1/-1 along z), backyard rect
  function addHouse(xc, front, fz, yard) {
    var d = 9, hw = 6.5, z0 = fz > 0 ? front - d : front, z1 = fz > 0 ? front : front + d;
    var H = { x0: xc - hw, x1: xc + hw, z0: z0, z1: z1, h: 4 + Math.round(rnd() * 2) * 1.5, fz: fz, front: front, xc: xc,
      col: HOUSECOL[Math.floor(rnd() * HOUSECOL.length)], roof: ROOFCOL[Math.floor(rnd() * ROOFCOL.length)], yard: yard, pool: rnd() < 0.45, garage: rnd() < 0.6 ? (rnd() < 0.5 ? -1 : 1) : 0 };
    houses.push(H);
    addCollider(H.x0, H.x1, H.z0, H.z1, H.h + 2.5, 'building');
    if (yard && rnd() < 0.5) {
      var tx = xc + (rnd() < 0.5 ? -4.5 : 4.5), tz = (yard.z0 + yard.z1) / 2 + (rnd() - 0.5) * 4;
      if (!H.pool || Math.abs(tx - xc) > 4) { trees.push({ x: tx, z: tz, s: rr(0.7, 1.0), g: rr(0.8, 1.1), t: 0 }); addCollider(tx - 0.45, tx + 0.45, tz - 0.45, tz + 0.45, 4, 'tree'); }
    }
    if (rnd() < 0.5) { var px = xc + (rnd() < 0.5 ? -5 : 5), pz = front + fz * 2.2; palms.push({ x: px, z: pz, s: rr(0.55, 0.75), r: rnd() * 6.28 }); addCollider(px - 0.3, px + 0.3, pz - 0.3, pz + 0.3, 5, 'tree'); }
    return H;
  }
  function genSuburbBlock(B) {
    var cx = B.cx, cz = B.cz;
    for (var s = -1; s <= 1; s += 2) for (var k = -1; k <= 1; k++) {
      var xc = cx + k * 22, front = cz + s * 28;
      var z0 = s < 0 ? front : front - 9, z1 = s < 0 ? front + 9 : front;
      if (overlap(B.reserve, xc - 7, xc + 7, Math.min(z0, cz), Math.max(z1, cz))) continue;
      var yard = s < 0 ? { x0: xc - 9, x1: xc + 9, z0: front + 9, z1: cz - 3 } : { x0: xc - 9, x1: xc + 9, z0: cz + 3, z1: front - 9 };
      addHouse(xc, front, s, yard);
    }
  }
  function genSuburbStrip() {
    for (var k = 0; k <= 20; k++) {
      var xc = -285 + 26 * k;
      if (Math.abs(xc + 300) < 14 || Math.abs(xc - 250) < 14) continue;
      addHouse(xc, 393, 1, { x0: xc - 10, x1: xc + 10, z0: 364, z1: 384 });
      addHouse(xc, 417, -1, { x0: xc - 10, x1: xc + 10, z0: 426, z1: 442 });
    }
  }
  function canalCut(x0, x1) {   // split [x0,x1] around the canal band
    var a = CANAL.x0 - 6, b = CANAL.x1 + 6;
    if (x1 <= a || x0 >= b) return [[x0, x1]];
    var out = [];
    if (x0 < a - 8) out.push([x0, a]);
    if (x1 > b + 8) out.push([b, x1]);
    return out;
  }
  var WHCOL = [0x8c8f93, 0x6f7f8f, 0xa0603c, 0x7d8a70, 0xb0a890, 0x5a6878, 0x9a8c7a];
  var CONTCOL = [0xc0392b, 0x2e86c1, 0x27ae60, 0xe67e22, 0x8e44ad, 0x7f8c8d, 0xd4ac0d, 0x1abc9c, 0xa04000];
  function addWarehouse(x0, x1, z0, z1) {
    if (x1 - x0 < 8) return;
    var W = { x0: x0, x1: x1, z0: z0, z1: z1, h: 8 + Math.round(rnd() * 5), col: WHCOL[Math.floor(rnd() * WHCOL.length)] };
    warehouses.push(W);
    addCollider(x0, x1, z0, z1, W.h + 2, 'building');
  }
  function addStack(x0, z0, alongX) {
    var n = 1 + Math.floor(rnd() * 3), S0 = { x0: x0, z0: z0, x1: x0 + (alongX ? 12.2 : 2.5), z1: z0 + (alongX ? 2.5 : 12.2), n: n, cols: [] };
    for (var i = 0; i < n; i++) S0.cols.push(CONTCOL[Math.floor(rnd() * CONTCOL.length)]);
    stacks.push(S0);
    addCollider(S0.x0, S0.x1, S0.z0, S0.z1, n * 2.6, 'prop');
  }
  function genIndustrialBlock(B) {
    var cx = B.cx, cz = B.cz, halves = [[cz - 34, cz - 3], [cz + 3, cz + 34]];
    for (var h = 0; h < 2; h++) {
      var z0 = halves[h][0], z1 = halves[h][1], segs = canalCut(cx - 34, cx + 34);
      for (var s = 0; s < segs.length; s++) {
        var x0 = segs[s][0], x1 = segs[s][1];
        if (B.reserve && overlap(B.reserve, x0, x1, z0, z1)) {
          if (B.reserve.x0 > x0 + 10) x1 = Math.min(x1, B.reserve.x0 - 2); else x0 = Math.max(x0, B.reserve.x1 + 2);
        }
        if (x1 - x0 < 8) continue;
        if (rnd() < 0.3 && x1 - x0 > 30) {   // container yard
          for (var zz = z0 + 1; zz + 2.5 < z1 - 1; zz += 4.5) for (var xx = x0 + 1; xx + 12.2 < x1 - 1; xx += 14) if (rnd() < 0.75) addStack(xx, zz, true);
        } else addWarehouse(x0, x1, z0, z1);
      }
    }
  }
  function genPort() {
    var spans = [[-336, -259], [-241, 241]], i, k, s;
    for (i = 0; i < spans.length; i++) {
      var parts = canalCut(spans[i][0], spans[i][1]);
      for (k = 0; k < parts.length; k++) {
        var a = parts[k][0], b = parts[k][1], n = Math.max(1, Math.round((b - a) / 50)), w = (b - a) / n;
        for (s = 0; s < n; s++) addWarehouse(a + s * w + 2.5, a + (s + 1) * w - 2.5, -396, -366);
      }
    }
    var CR = [-290, -180, -30, 60, 170];
    for (i = 0; i < CR.length; i++) {
      var xc = CR[i];
      cranes.push({ x: xc });
      for (k = -1; k <= 1; k += 2) {
        addCollider(xc + k * 6 - 0.5, xc + k * 6 + 0.5, -424, -423, 30, 'prop');
        addCollider(xc + k * 6 - 0.5, xc + k * 6 + 0.5, -412, -411, 30, 'prop');
      }
    }
    // quay container stacks
    for (var x = -335; x < 250; x += 14) {
      if (x + 12.2 > CANAL.x0 - 4 && x < CANAL.x1 + 4) continue;
      var nearCrane = false;
      for (i = 0; i < CR.length; i++) if (Math.abs(x + 6 - CR[i]) < 9) nearCrane = true;
      if (!nearCrane && rnd() < 0.7) addStack(x, -420.5, true);
    }
  }
  function genHotels() {
    var segs = [[-340, -260], [-240, -160], [-140, -60], [-40, 40], [60, 140], [160, 240], [260, 340]];
    var NAMES = [20, 21, 22, 3, 12];
    var PAST = [0xa8e6cf, 0xffb3c6, 0xffd3a5, 0xd5b8ff, 0x9ee6f0, 0xfff1a8, 0xf4efe6, 0xffc9de];
    var NEONC = [0xff3fa4, 0x00e5ff, 0xb48aff, 0x5dff9a, 0xffe14a, 0xff7a3c];
    for (var i = 0; i < segs.length; i++) {
      var mid = (segs[i][0] + segs[i][1]) / 2;
      var parts = [[segs[i][0] + 4, mid - 1.5], [mid + 1.5, segs[i][1] - 4]];
      for (var k = 0; k < 2; k++) {
        var z0 = parts[k][0], z1 = parts[k][1];
        var H = { x0: 263, x1: 286, z0: z0, z1: z1, h: 12 + Math.round(rnd() * 5) * 3, col: PAST[Math.floor(rnd() * PAST.length)],
          neon: NEONC[Math.floor(rnd() * NEONC.length)], sign: NAMES[Math.floor(rnd() * NAMES.length)], zc: (z0 + z1) / 2, face: 1 };
        hotels.push(H);
        addCollider(H.x0, H.x1, H.z0, H.z1, H.h, 'building');
      }
    }
    // north beach resorts
    var R = [[264, 300, 372, 398], [264, 300, 410, 438]];
    for (var r = 0; r < R.length; r++) {
      var Hr = { x0: R[r][0], x1: R[r][1], z0: R[r][2], z1: R[r][3], h: 24 + r * 9, col: PAST[(r * 3) % PAST.length], neon: NEONC[r + 1], sign: 22 - r, zc: (R[r][2] + R[r][3]) / 2, face: -1 };
      hotels.push(Hr);
      addCollider(Hr.x0, Hr.x1, Hr.z0, Hr.z1, Hr.h, 'building');
    }
  }
  function hotelShop(hi, def) {
    var H = hotels[hi]; H.shop = def; H.h = Math.max(H.h, 15);
    var door = { x: 288.6, z: H.zc }, counter = { x: 286.9, z: H.zc, yaw: Math.PI / 2 };
    shops.push({ id: def.id, type: def.type, name: def.name, nameZh: def.nameZh, door: door, counter: counter, zone: 'vice_beach' });
    reserved.push(door);
  }
  function genMarina() {
    // clubhouse
    addCollider(266, 292, -418, -392, 8, 'building');
    var spots = [[318, -386, 1], [318, -410, -1], [340, -392, 1], [340, -418, 1], [362, -386, -1], [362, -404, 1], [362, -424, -1], [340, -404, -1], [318, -424, 1]];
    for (var i = 0; i < spots.length; i++) {
      var bx = spots[i][0] + spots[i][2] * 5.2, bz = spots[i][1], s = 0.9 + rnd() * 0.5;
      mboats.push({ x: bx, z: bz, yaw: rnd() < 0.5 ? 0 : Math.PI, s: s, ph: rnd() * 6.28 });
      addCollider(bx - 1.4 * s, bx + 1.4 * s, bz - 4.2 * s, bz + 4.2 * s, 2.5, 'boat');
    }
  }
  function genSwamp() {
    var SZ = [-160, -80, 0, 80, 160], i;
    for (i = 0; i < SZ.length; i++) {
      var zc = SZ[i];
      shacks.push({ x0: -418, x1: -411, z0: zc - 3, z1: zc + 3, zc: zc, col: [0x7a5a3a, 0x8a7050, 0x5f6a58, 0x9a6a48, 0x6a7a80][i] });
      addCollider(-418.5, -410.5, zc - 3.5, zc + 3.5, 5, 'building');
    }
    var tries = 0, n = 0;
    while (n < 150 && tries++ < 3000) {
      var x = rr(-446, -362), z = rr(-440, 440);
      if (x < -424) continue;                                             // keep the river open for boats
      if (Math.abs(x + 398) < 8 && Math.abs(z) < 208) continue;           // dirt road
      if (Math.abs(Math.abs(z) - 200) < 8 && x > -406) continue;         // dirt road connectors
      if (x > -421 && x < -404 && Math.abs(z) < 172 && Math.abs(((z + 200) % 80 + 80) % 80 - 40) < 9) continue; // shacks
      var ok = true;
      for (var k = 0; k < trees.length; k++) { var dx = trees[k].x - x, dz = trees[k].z - z; if (dx * dx + dz * dz < 30) { ok = false; break; } }
      if (!ok) continue;
      var t = rnd() < 0.6 ? 1 : 2;   // 1 cypress, 2 mangrove
      trees.push({ x: x, z: z, s: rr(0.8, 1.3), g: rr(0.75, 1.1), t: t });
      addCollider(x - 0.5, x + 0.5, z - 0.5, z + 0.5, 6, 'tree');
      n++;
    }
  }
  function genSafehouses() {
    // Luna: Neon Beach apartment (hotel segment [-40,40], north half)
    var H = hotels[7]; H.apartment = true;
    safehouses.push({ id: 'lucia_apartment', name: "Luna's Ocean Drive Apartment", nameZh: '露娜的海灘公寓', door: { x: 288.6, z: H.zc }, owner: 'lucia', zone: 'vice_beach' });
    // Jace: Palm Grove house (strip south row, x = -25)
    var J = null;
    for (var i = 0; i < houses.length; i++) if (houses[i].xc === -25 && houses[i].front === 393) J = houses[i];
    if (J) { J.safe = true; safehouses.push({ id: 'jason_house', name: "Jace's Palm Grove House", nameZh: '傑斯的棕櫚林住宅', door: { x: -25, z: 395.6 }, owner: 'jason', zone: 'suburb' }); }
    // Both: Sawgrass Wetlands stilt house
    shacks[2].safe = true;
    safehouses.push({ id: 'sawgrass_stilt', name: 'Sawgrass Wetlands Stilt House', nameZh: '草河高脚屋', door: { x: -407.5, z: 0 }, owner: 'both', zone: 'swamp' });
    for (var s = 0; s < safehouses.length; s++) reserved.push(safehouses[s].door);
  }

  function genPark() {
    var cx = PARK.cx, cz = PARK.cz, tries = 0, n0 = trees.length;
    while (trees.length - n0 < 46 && tries++ < 600) {
      var x = cx + rr(-36, 36), z = cz + rr(-36, 36);
      if (Math.abs(x - cx) < 4 || Math.abs(z - cz) < 4) continue;
      var ok = true;
      for (var k = n0; k < trees.length; k++) {
        var dx = trees[k].x - x, dz = trees[k].z - z;
        if (dx * dx + dz * dz < 36) { ok = false; break; }
      }
      if (!ok) continue;
      trees.push({ x: x, z: z, s: rr(0.8, 1.35), g: rr(0.75, 1.15), t: 0 });
      addCollider(x - 0.5, x + 0.5, z - 0.5, z + 0.5, 4, 'tree');
    }
  }

  function genPalms() {
    // Ocean Drive promenade palms (x=314) + beach clusters
    for (var z = -334; z < 442; z += 11) {
      palms.push({ x: 314, z: z, s: rr(0.95, 1.3), r: rnd() * 6.28 });
      addCollider(313.6, 314.4, z - 0.4, z + 0.4, 7, 'tree');
    }
    for (var k = 0; k < 34; k++) {
      var px = rr(330, 368), pz = rr(-335, 440);
      if (Math.abs(pz - PIER_Z) < 9) continue;
      if (px > 342 && px < 380 && pz > -126 && pz < 70) px = 331 + (px - 342) * 0.1; // v8.6: keep the airfield clear (same rnd draws)
      palms.push({ x: px, z: pz, s: rr(0.85, 1.35), r: rnd() * 6.28 });
      addCollider(px - 0.4, px + 0.4, pz - 0.4, pz + 0.4, 7, 'tree');
    }
    // beach park north of Ocean Drive + marina
    for (k = 0; k < 10; k++) { var bx = rr(268, 306), bz = rr(362, 368) + (k % 2) * 36; palms.push({ x: bx, z: bz, s: rr(0.8, 1.1), r: rnd() * 6.28 }); addCollider(bx - 0.4, bx + 0.4, bz - 0.4, bz + 0.4, 7, 'tree'); }
    for (k = 0; k < 6; k++) { var mx = 302 + k * 13; palms.push({ x: mx, z: -362.5, s: rr(0.8, 1.0), r: rnd() * 6.28 }); addCollider(mx - 0.4, mx + 0.4, -362.9, -362.1, 7, 'tree'); }
    // street palms on city sidewalks (curb side, clear of lamps / signal poles)
    for (var b = 0; b < blocks.length; b++) {
      var B = blocks[b]; if (B.park || B.type === 'industrial') continue;
      for (var q = 0; q < 2; q++) {
        var sd = Math.floor(rnd() * 4), u = (rnd() < 0.5 ? -1 : 1) * (8 + rnd() * 8), qx, qz;
        if (sd === 0) { qx = B.cx + u; qz = B.cz - 39.2; } else if (sd === 1) { qx = B.cx + u; qz = B.cz + 39.2; }
        else if (sd === 2) { qx = B.cx - 39.2; qz = B.cz + u; } else { qx = B.cx + 39.2; qz = B.cz + u; }
        if (isReserved(qx, qz, 4) || isWater(qx, qz)) continue;
        palms.push({ x: qx, z: qz, s: 0.6 + rnd() * 0.2, r: rnd() * 6.28 });
        addCollider(qx - 0.3, qx + 0.3, qz - 0.3, qz + 0.3, 5, 'tree');
      }
    }
  }

  function genLamps() {
    for (var b = 0; b < blocks.length; b++) {
      var B = blocks[b], e = HALF - 2, o = 25;
      var pts = [[B.cx - o, B.cz - e], [B.cx + o, B.cz - e], [B.cx - o, B.cz + e], [B.cx + o, B.cz + e],
        [B.cx - e, B.cz - o], [B.cx - e, B.cz + o], [B.cx + e, B.cz - o], [B.cx + e, B.cz + o]];
      for (var k = 0; k < pts.length; k++) if (!isWater(pts[k][0], pts[k][1])) lamps.push({ x: pts[k][0], z: pts[k][1] });
    }
    for (var z = -328; z < 440; z += 22) lamps.push({ x: 317.5, z: z });          // promenade
    for (var x = -290; x < 250; x += 30) { lamps.push({ x: x, z: 399.4 }); }     // suburb street
    for (x = -240; x < 245; x += 32) if (x < CANAL.x0 - 4 || x > CANAL.x1 + 4) lamps.push({ x: x, z: -398 });   // port road
    for (var zz = -190; zz <= 190; zz += 38) lamps.push({ x: -403.2, z: zz });   // swamp dirt road
  }

  function genRamps() {
    var d = [[-45, -100, 0], [55, 100, Math.PI], [-100, 155, Math.PI / 2], [100, -145, -Math.PI / 2]];
    for (var k = 0; k < d.length; k++) ramps.push({ x: d[k][0], z: d[k][1], yaw: d[k][2], w: 8, l: 12, h: 1.6 });
  }

  function genWalls() {
    addCollider(WALL_X, WALL_X + 60, -HW - 60, HW + 60, 10, 'wall');
    addCollider(-HW - 60, -HW, -HW - 60, HW + 60, 10, 'wall');
    addCollider(-HW - 60, HW + 60, -HW - 60, -HW, 10, 'wall');
    addCollider(-HW - 60, HW + 60, HW, HW + 60, 10, 'wall');
    // causeway + port-road bridge railings, pier railings, lifeguard towers, pier hut
    var cx0 = CANAL.x0 - 2, cx1 = CANAL.x1 + 2;
    addCollider(cx0, cx1, -361.2, -360.6, 1.2, 'rail'); addCollider(cx0, cx1, -333.6, -333, 1.2, 'rail');
    addCollider(cx0, cx1, -411.4, -410.8, 1.2, 'rail'); addCollider(cx0, cx1, -399.2, -398.6, 1.2, 'rail');
    addCollider(380, 428, PIER_Z - 3.1, PIER_Z - 2.8, 1.2, 'rail'); addCollider(380, 428, PIER_Z + 2.8, PIER_Z + 3.1, 1.2, 'rail');
    addCollider(428, 442, PIER_Z - 7.1, PIER_Z - 6.8, 1.2, 'rail'); addCollider(428, 442, PIER_Z + 6.8, PIER_Z + 7.1, 1.2, 'rail');
    addCollider(441.8, 442.1, PIER_Z - 7, PIER_Z + 7, 1.2, 'rail');
    addCollider(431, 437, PIER_Z - 3, PIER_Z + 3, 4, 'building');
    var LG = [-290, -190, -110, 20, 120, 220, 320, 420];
    for (var i = 0; i < LG.length; i++) addCollider(351, 354.4, LG[i] - 1.2, LG[i] + 1.2, 3.5, 'prop');
    world_lifeguards = LG;
  }
  var world_lifeguards = [];

  // sidewalk furniture (hydrants, bins, benches, dumpsters, mailboxes) with small colliders
  function genProps() {
    function add(kind, x, z, bx, bz, hx, hz) {
      if (isReserved(x, z, 5) || isWater(x, z)) return;
      props.push({ k: kind, x: x, z: z, bx: bx, bz: bz });
      addCollider(x - hx, x + hx, z - hz, z + hz, 1, 'prop');
    }
    function put(kind, x, z, bx, bz) {
      // bx,bz = unit direction of the "back" (toward the building)
      var along = Math.abs(bx) > 0 ? 'z' : 'x';
      if (kind === 'hydrant') add(kind, x, z, bx, bz, 0.3, 0.3);
      else if (kind === 'bin') add(kind, x, z, bx, bz, 0.35, 0.35);
      else if (kind === 'mailbox') add(kind, x, z, bx, bz, 0.3, 0.3);
      else if (kind === 'bench') add(kind, x, z, bx, bz, along === 'x' ? 0.9 : 0.4, along === 'x' ? 0.4 : 0.9);
      else add(kind, x, z, bx, bz, along === 'x' ? 1.1 : 0.7, along === 'x' ? 0.7 : 1.1);   // dumpster
    }
    for (var b = 0; b < blocks.length; b++) {
      var B = blocks[b], n, tries = 0, cnt = 0;
      if (B.park) {
        for (n = 0; n < 12 && tries < 80; tries++) {
          var side = Math.floor(prnd() * 4), u = (prnd() < 0.5 ? -1 : 1) * (6 + prnd() * 26), px, pz, bx, bz, ok = true;
          if (side === 0) { px = B.cx + 3.8; pz = B.cz + u; bx = 1; bz = 0; }
          else if (side === 1) { px = B.cx - 3.8; pz = B.cz + u; bx = -1; bz = 0; }
          else if (side === 2) { px = B.cx + u; pz = B.cz + 3.8; bx = 0; bz = 1; }
          else { px = B.cx + u; pz = B.cz - 3.8; bx = 0; bz = -1; }
          for (var t = 0; t < trees.length; t++) { var ddx = trees[t].x - px, ddz = trees[t].z - pz; if (ddx * ddx + ddz * ddz < 9) { ok = false; break; } }
          if (!ok) continue;
          put('bench', px, pz, bx, bz); n++;
        }
        continue;
      }
      while (cnt < (B.type === 'city' ? 7 : 4) && tries++ < 60) {
        var sd = Math.floor(prnd() * 4), uu = (prnd() - 0.5) * 60;
        if (Math.abs(Math.abs(uu) - 25) < 2.6 || Math.abs(uu) > 31) continue;
        var rk = prnd(), kind = rk < 0.2 ? 'hydrant' : rk < 0.5 ? 'bin' : rk < 0.72 ? 'bench' : rk < 0.86 ? 'dumpster' : 'mailbox';
        var off = 36;
        if (sd === 0) put(kind, B.cx + uu, B.cz - off, 0, 1);
        else if (sd === 1) put(kind, B.cx + uu, B.cz + off, 0, -1);
        else if (sd === 2) put(kind, B.cx - off, B.cz + uu, 1, 0);
        else put(kind, B.cx + off, B.cz + uu, -1, 0);
        cnt++;
      }
    }
    // promenade benches (beach side of the palms)
    for (var z = -320; z < 430; z += 33) put('bench', 316.6, z + 5.5, -1, 0);
  }

  function genSidewalkSegs() {
    sidewalkSegs.push({ x0: 311.5, z0: -335, x1: 311.5, z1: 440 });   // Ocean Drive promenade
    sidewalkSegs.push({ x0: 288.4, z0: -336, x1: 288.4, z1: 336 });   // hotel side of Ocean Drive
    sidewalkSegs.push({ x0: 322, z0: -330, x1: 322, z1: 440 });       // boardwalk
    sidewalkSegs.push({ x0: -298, z0: 398.6, x1: 248, z1: 398.6 });   // Palm Grove street
    sidewalkSegs.push({ x0: -298, z0: 411.4, x1: 248, z1: 411.4 });
    sidewalkSegs.push({ x0: -246, z0: -397.6, x1: 246, z1: -397.6 }); // port road
    sidewalkSegs.push({ x0: 303, z0: -365, x1: 378, z1: -365 });      // marina quay
    sidewalkSegs.push({ x0: -405.2, z0: -195, x1: -405.2, z1: 195 }); // swamp road shoulder
    var tot = 0;
    for (var i = 0; i < sidewalkSegs.length; i++) { var s = sidewalkSegs[i]; s.len = Math.abs(s.x1 - s.x0) + Math.abs(s.z1 - s.z0); tot += s.len; s.acc = tot; }
    sidewalkSegs.total = tot;
  }

  genBlocks();
  genShops();
  genHotels();
  hotelShop(9, { id: 'mart_beach', type: 'convenience', name: '24/7 Mart Ocean Dr', nameZh: '24/7 超商 海濱大道', sign: 17 });
  hotelShop(5, { id: 'threads_beach', type: 'clothes', name: 'Threads Neon Beach', nameZh: '霓虹灣海灘服飾', sign: 19 });
  hotelShop(11, { id: 'cafe_beach', type: 'cafe', name: 'Neon Cafe', nameZh: '霓虹咖啡館', sign: 24 });
  for (var bq = 0; bq < blocks.length; bq++) {
    var BB = blocks[bq];
    if (BB.park) continue;
    if (BB.type === 'suburb') genSuburbBlock(BB);
    else if (BB.type === 'industrial') genIndustrialBlock(BB);
    else genLots(BB);
  }
  genSuburbStrip(); genPort(); genMarina(); genSwamp(); genSafehouses();
  var SPAWN = { x: 311.6, z: 13, yaw: -Math.PI / 2 };   // Ocean Drive promenade, facing the neon hotels
  reserved.push(SPAWN);
  genPark(); genPalms(); genLamps(); genRamps(); genWalls(); genProps(); genSidewalkSegs();
  // ---------- v8 street dressing data (street trees, parked cars, bus stops, news stands, utility poles) ----------
  var parked = [], upoles = [], poleLines = [], busStops = [], newsStands = [], meters = [];
  function hitsCol(x0, x1, z0, z1) {
    for (var i = 0; i < colliders.length; i++) { var c = colliders[i]; if (x0 < c.maxX && x1 > c.minX && z0 < c.maxZ && z1 > c.minZ) return true; }
    return false;
  }
  function genStreet8() {
    var sg = mkRng(8080), b, sd, k, u, n;
    function sideXY(B, sd, u, off) {   // off = distance from block centre; returns x,z + direction toward the block (bx,bz) + along-axis flag
      if (sd === 0) return { x: B.cx + u, z: B.cz - off, bx: 0, bz: 1, ax: true };
      if (sd === 1) return { x: B.cx + u, z: B.cz + off, bx: 0, bz: -1, ax: true };
      if (sd === 2) return { x: B.cx - off, z: B.cz + u, bx: 1, bz: 0, ax: false };
      return { x: B.cx + off, z: B.cz + u, bx: -1, bz: 0, ax: false };
    }
    for (b = 0; b < blocks.length; b++) {
      var B = blocks[b]; if (B.park || B.type === 'industrial') continue;
      var suburb = B.type === 'suburb', cnt = 0;
      for (sd = 0; sd < 4; sd++) {
        // street trees along the curb
        var us = [-32, -19, -7, 7, 19, 32];
        for (k = 0; k < us.length; k++) {
          if (sg() < (suburb ? 0.8 : 0.72)) continue;
          var q = sideXY(B, sd, us[k] + (sg() - 0.5) * 3, 38.7);
          if (isWater(q.x, q.z) || isReserved(q.x, q.z, 4) || hitsCol(q.x - 0.9, q.x + 0.9, q.z - 0.9, q.z + 0.9)) continue;
          if (q.x > 262 || q.x < -345) continue;
          trees.push({ x: q.x, z: q.z, s: 0.78 + sg() * 0.3, g: 0.8 + sg() * 0.35, t: 0, street: 1 });
          addCollider(q.x - 0.35, q.x + 0.35, q.z - 0.35, q.z + 0.35, 4, 'tree');
        }
        // parked cars along the curb lane (some sides are busy, most nearly empty)
        var busy = sg() < (suburb ? 0.15 : 0.25);
        for (u = -30; u <= 30; u += 6.6) {
          if (sg() > (busy ? 0.5 : 0.02)) continue;
          var p = sideXY(B, sd, u + (sg() - 0.5) * 1.2, 41.5), yaw = (p.ax ? Math.PI / 2 : 0) + (sg() < 0.5 ? 0 : Math.PI);
          var hx = p.ax ? 2.5 : 1.15, hz = p.ax ? 1.15 : 2.5;
          if (isWater(p.x, p.z) || isReserved(p.x, p.z, 5) || hitsCol(p.x - hx, p.x + hx, p.z - hz, p.z + hz)) continue;
          var nearRamp = false; for (var rq = 0; rq < ramps.length; rq++) if (Math.abs(ramps[rq].x - p.x) < 10 && Math.abs(ramps[rq].z - p.z) < 10) nearRamp = true;
          if (nearRamp) continue;
          var typ = sg(); parked.push({ x: p.x, z: p.z, yaw: yaw, c: Math.floor(sg() * 10), sx: typ < 0.2 ? 1.06 : 1, sy: typ < 0.25 ? 1.14 : 1, sz: typ < 0.12 ? 1.2 : (0.94 + sg() * 0.14) });
          addCollider(p.x - hx, p.x + hx, p.z - hz, p.z + hz, 1.5, 'prop');
          if (sg() < 0.45) { var m = sideXY(B, sd, u + 3.3, 39.2); if (!hitsCol(m.x - 0.2, m.x + 0.2, m.z - 0.2, m.z + 0.2)) meters.push({ x: m.x, z: m.z }); }
        }
      }
      // one bus stop and one news stand on a subset of city blocks
      if (!suburb && ((B.i * 7 + B.j) % 3 === 0)) {
        sd = (B.i + B.j) % 4; var bs = sideXY(B, sd, 12, 38.3), bw = bs.ax ? 1.9 : 0.9, bd2 = bs.ax ? 0.9 : 1.9;
        if (!isReserved(bs.x, bs.z, 5) && !hitsCol(bs.x - bw, bs.x + bw, bs.z - bd2, bs.z + bd2)) { busStops.push({ x: bs.x, z: bs.z, bx: bs.bx, bz: bs.bz, ax: bs.ax }); addCollider(bs.x - bw, bs.x + bw, bs.z - bd2, bs.z + bd2, 2.5, 'prop'); }
      }
      if (!suburb && ((B.i * 5 + B.j * 3) % 4 === 1)) {
        sd = (B.i * 3 + B.j + 1) % 4; var ns = sideXY(B, sd, -13, 36.6);
        if (!isReserved(ns.x, ns.z, 5) && !hitsCol(ns.x - 0.9, ns.x + 0.9, ns.z - 0.9, ns.z + 0.9)) { newsStands.push({ x: ns.x, z: ns.z, bx: ns.bx, bz: ns.bz, ax: ns.ax }); addCollider(ns.x - 0.8, ns.x + 0.8, ns.z - 0.8, ns.z + 0.8, 2.3, 'prop'); }
      }
    }
    // utility poles with sagging wires (swamp road, port quay, suburb street)
    function line(pts) {
      var ids = [];
      for (var i = 0; i < pts.length; i++) {
        var P0 = pts[i]; if (isWater(P0[0], P0[1]) || hitsCol(P0[0] - 0.3, P0[0] + 0.3, P0[1] - 0.3, P0[1] + 0.3)) { ids.push(-1); continue; }
        upoles.push({ x: P0[0], z: P0[1], yaw: P0[2] }); addCollider(P0[0] - 0.18, P0[0] + 0.18, P0[1] - 0.18, P0[1] + 0.18, 9, 'prop'); ids.push(upoles.length - 1);
      }
      for (i = 0; i < ids.length - 1; i++) if (ids[i] >= 0 && ids[i + 1] >= 0) poleLines.push([ids[i], ids[i + 1]]);
    }
    var pl = []; for (n = -190; n <= 190; n += 38) pl.push([-391.8, n, 0]); line(pl);
    pl = []; for (n = -240; n <= 245; n += 30) pl.push([n, -413.6, Math.PI / 2]); line(pl);
    pl = []; for (n = -280; n <= 245; n += 28) pl.push([n, 414.3, Math.PI / 2]); line(pl);
    pl = []; for (n = -280; n <= 245; n += 28) pl.push([n, 389.6, Math.PI / 2]); line(pl);
  }
  genStreet8();

  // ---------- spatial grid ----------
  var CELL = 20, GORG = -520, GN = 52, grid = {};
  function gi(v) { return clamp(Math.floor((v - GORG) / CELL), 0, GN - 1); }
  (function buildGrid() {
    for (var n = 0; n < colliders.length; n++) {
      var c = colliders[n];
      for (var gx = gi(c.minX); gx <= gi(c.maxX); gx++) for (var gz = gi(c.minZ); gz <= gi(c.maxZ); gz++) {
        var key = gx * 100 + gz;
        (grid[key] || (grid[key] = [])).push(c);
      }
    }
  })();

  function collide(x, z, r) {
    var best = null, bp = 0;
    r = r || 0.5;
    for (var gx = gi(x - r); gx <= gi(x + r); gx++) for (var gz = gi(z - r); gz <= gi(z + r); gz++) {
      var cell = grid[gx * 100 + gz];
      if (!cell) continue;
      for (var n = 0; n < cell.length; n++) {
        var c = cell[n];
        var px = x < c.minX ? c.minX : (x > c.maxX ? c.maxX : x);
        var pz = z < c.minZ ? c.minZ : (z > c.maxZ ? c.maxZ : z);
        var dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz, nx, nz, pen;
        if (d2 >= r * r) continue;
        if (d2 > 1e-8) { var d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = r - d; }
        else { // center inside box: exit through nearest face
          var l = x - c.minX, rt = c.maxX - x, t = z - c.minZ, bt = c.maxZ - z, m = Math.min(l, rt, t, bt);
          nx = 0; nz = 0;
          if (m === l) { nx = -1; pen = l + r; } else if (m === rt) { nx = 1; pen = rt + r; }
          else if (m === t) { nz = -1; pen = t + r; } else { nz = 1; pen = bt + r; }
        }
        if (pen > bp) { bp = pen; best = { x: x + nx * pen, z: z + nz * pen, nx: nx, nz: nz, pen: pen }; }
      }
    }
    return best;
  }

  function randomRoadPoint() {
    var loop = roads[Math.floor(srnd() * roads.length)];
    var i = Math.floor(srnd() * loop.length), a = loop[i], b = loop[(i + 1) % loop.length], t = srnd();
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
  }
  function blockSidewalkPoint() {
    var B = blocks[Math.floor(srnd() * blocks.length)], side = Math.floor(srnd() * 4), e = HALF - 2, u = -36 + srnd() * 72;
    if (side === 0) return { x: B.cx + u, z: B.cz - e };
    if (side === 1) return { x: B.cx + u, z: B.cz + e };
    if (side === 2) return { x: B.cx - e, z: B.cz + u };
    return { x: B.cx + e, z: B.cz + u };
  }
  function segSidewalkPoint() {
    var t = srnd() * sidewalkSegs.total, s = sidewalkSegs[0];
    for (var i = 0; i < sidewalkSegs.length; i++) if (t <= sidewalkSegs[i].acc) { s = sidewalkSegs[i]; break; }
    var f = srnd();
    return { x: s.x0 + (s.x1 - s.x0) * f, z: s.z0 + (s.z1 - s.z0) * f };
  }
  function randomSidewalkPoint() {
    var p;
    for (var k = 0; k < 12; k++) {
      p = srnd() < 0.3 ? segSidewalkPoint() : blockSidewalkPoint();
      if (!isWater(p.x, p.z) && !collide(p.x, p.z, 0.45)) return p;
    }
    return { x: SPAWN.x, z: SPAWN.z };
  }
  function groundHeight(x, z) {
    for (var k = 0; k < ramps.length; k++) {
      var R = ramps[k], dx = x - R.x, dz = z - R.z, s = Math.sin(R.yaw), c = Math.cos(R.yaw);
      var lx = dx * c - dz * s, lz = dx * s + dz * c; // local: forward = +lz
      if (Math.abs(lx) <= R.w / 2 && lz >= -R.l / 2 && lz <= R.l / 2) return (lz + R.l / 2) / R.l * R.h;
    }
    if (x > 300) { var D = deckAt(x, z); if (D) return D.h; }
    return 0;
  }

  // ---------- traffic light logic (visual only) ----------
  var TL_CYC = 17;
  var tlOut = { ns: 2, ew: 2 };
  // states: 0 green, 1 yellow, 2 red
  function tlStates(t, off) {
    var c = (t + off) % TL_CYC;
    if (c < 6) { tlOut.ns = 0; tlOut.ew = 2; }
    else if (c < 7.5) { tlOut.ns = 1; tlOut.ew = 2; }
    else if (c < 8.5) { tlOut.ns = 2; tlOut.ew = 2; }
    else if (c < 14.5) { tlOut.ns = 2; tlOut.ew = 0; }
    else if (c < 16) { tlOut.ns = 2; tlOut.ew = 1; }
    else { tlOut.ns = 2; tlOut.ew = 2; }
    return tlOut;
  }
  function tlOffset(i, k) { return (i * 2.3 + k * 3.7) % TL_CYC; }
  function nearestIdx(arr, v) { var b = 0, bd = 1e9; for (var i = 0; i < arr.length; i++) { var d = Math.abs(arr[i] - v); if (d < bd) { bd = d; b = i; } } return b; }
  var worldTime = 0;
  function trafficState(x, z) {
    // ns = state for traffic moving along z (north/south), ew = along x
    return tlStates(worldTime, tlOffset(nearestIdx(XL, x), nearestIdx(ZL, z)));
  }

  // v8: footstep surface for audio.js: 'road'|'sidewalk'|'grass'|'sand'|'indoor' (cheap analytic lookup, no allocation)
  function surfaceAt(x, z) {
    if (deckAt(x, z)) return 'sidewalk';
    if (Game.world && Game.world.indoorAt && Game.world.indoorAt(x, z)) return 'indoor';
    if (x >= BEACH_X + 14 && x <= SHORE_X + 8) return 'sand';
    var gk = (typeof grassKind === 'function') ? grassKind(x, z) : 0;
    if (gk === 4) return 'sand';
    if (gk > 0) return 'grass';
    if (x >= -350 && x <= 250 && z >= -350 && z <= 350) {
      var dx = ((x + 350) % 100 + 100) % 100, dz = ((z + 350) % 100 + 100) % 100;
      dx = Math.min(dx, 100 - dx); dz = Math.min(dz, 100 - dz);
      var d = Math.min(dx, dz);
      if (d < RH) return 'road';
      return 'sidewalk';
    }
    var rp = zoneAt(x, z);
    if (rp && (rp.type === 'highway' || rp.type === 'industrial' && Math.abs(z) > 350)) return 'road';
    return 'sidewalk';
  }
  var world = {
    surfaceAt: surfaceAt,
    setQuality: function (l) { return setQualityLevel(l); },
    getQuality: function () { return qLevel(); },
    size: SIZE,
    bounds: { minX: -HW, maxX: HW, minZ: -HW, maxZ: HW },
    colliders: colliders,
    roads: roads,
    blocks: blocks,
    ramps: ramps,
    props: props,
    zones: zones,
    zoneAt: zoneAt,
    isWater: isWater,
    waterLevel: WATER_Y,
    waterRects: waterRects,
    waterCircles: waterCircles,
    decks: decks,
    shops: shops,
    safehouses: safehouses,
    sidewalkSegs: sidewalkSegs,
    spawnPoints: {
      player: { x: SPAWN.x, z: SPAWN.z, yaw: SPAWN.yaw },
      marinaBoats: [{ x: 330, z: -440 + 10, yaw: Math.PI }, { x: 352, z: -438, yaw: Math.PI }, { x: 400, z: -380, yaw: Math.PI / 2 }],
      swampBoats: [{ x: -435, z: -60, yaw: 0 }, { x: -435, z: 120, yaw: Math.PI }]
    },
    collide: collide,
    randomRoadPoint: randomRoadPoint,
    randomSidewalkPoint: randomSidewalkPoint,
    groundHeight: groundHeight,
    trafficState: trafficState,
    nightFactor: 0,
    sunDir: { x: 0, y: 1, z: 0 },
    beachX: BEACH_X,
    shoreX: SHORE_X
  };
  Game.world = world;
  if (Game.state && !Game.state.weather) Game.state.weather = { rain: 0 };

  // ---------- weather ----------
  var rainTarget = 0, rainTimer = 45 + Math.random() * 60, rainHold = 0, lastRainEmit = 0;
  function emitRain() {
    var w = Game.state.weather;
    lastRainEmit = w.rain;
    if (Game.emit) Game.emit('rainChanged', { rain: w.rain });
  }
  function setRain(x) {
    if (!Game.state) return;
    var w = Game.state.weather || (Game.state.weather = { rain: 0 });
    x = clamp(+x || 0, 0, 1);
    w.rain = x; rainTarget = x; rainHold = 90;
    emitRain();
  }
  world.setRain = setRain;
  function updateWeather(dt) {
    var w = Game.state.weather;
    if (!w) w = Game.state.weather = { rain: 0 };
    if (rainHold > 0) rainHold -= dt;
    else {
      rainTimer -= dt;
      if (rainTimer <= 0) {
        rainTimer = 50 + Math.random() * 90;
        rainTarget = Math.random() < 0.4 ? 0.25 + Math.random() * 0.75 : 0;
      }
    }
    var diff = rainTarget - w.rain, step = dt * 0.02;
    if (Math.abs(diff) <= step) w.rain = rainTarget; else w.rain += diff > 0 ? step : -step;
    if (Math.abs(w.rain - lastRainEmit) >= 0.04 || (w.rain === 0 && lastRainEmit !== 0) || (w.rain === 1 && lastRainEmit !== 1)) emitRain();
  }

  // ---------- geometry builder ----------
  function Builder() { this.p = []; this.n = []; this.u = []; this.c = []; this.ix = []; this.nv = 0; this.du = 0; this.dv = 0; }
  Builder.prototype.quad = function (a, b, c, d, nrm, uv, col) {
    var idx = [a, b, c, d], pv = col.length === 4 && col[0].length === 3, nb = this.nv;
    for (var k = 0; k < 4; k++) {   // v8 perf: indexed quads (4 vertices instead of 6)
      var v = idx[k], cv = pv ? col[k] : col;
      this.p.push(v[0], v[1], v[2]); this.n.push(nrm[0], nrm[1], nrm[2]);
      this.c.push(cv[0], cv[1], cv[2]);
      if (uv) { var t = uv[k]; this.u.push(t[0], t[1]); } else if (this.wuv) this.u.push(v[0] * 0.125, v[2] * 0.125); else this.u.push(this.du, this.dv);
    }
    this.ix.push(nb, nb + 1, nb + 2, nb, nb + 2, nb + 3); this.nv = nb + 4;
  };
  Builder.prototype.tri = function (a, b, c, nrm, col) {
    var v = [a, b, c];
    for (var k = 0; k < 3; k++) {
      this.p.push(v[k][0], v[k][1], v[k][2]); this.n.push(nrm[0], nrm[1], nrm[2]);
      this.c.push(col[0], col[1], col[2]); this.u.push(this.du, this.dv);
    }
    this.ix.push(this.nv, this.nv + 1, this.nv + 2); this.nv += 3;
  };
  Builder.prototype.flat = function (x0, z0, x1, z1, y, col) {
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], null, col);
  };
  Builder.prototype.flatRot = function (cx, cz, hw, hl, yaw, y, col) {
    var s = Math.sin(yaw), c = Math.cos(yaw);
    function pt(lx, lz) { return [cx + lx * c + lz * s, y, cz - lx * s + lz * c]; }
    this.quad(pt(-hw, hl), pt(hw, hl), pt(hw, -hl), pt(-hw, -hl), [0, 1, 0], null, col);
  };
  Builder.prototype.box = function (x0, y0, z0, x1, y1, z1, col, win) {
    var ou = 0, ov = 0, SC = (typeof win === 'number') ? win : 28;
    if (win) { ou = Math.floor(drnd() * 8) / 8; ov = Math.floor(drnd() * 8) / 8; }
    function uvs(len, h) {
      if (!win) return null;
      var a = len / SC + ou, b = h / SC + ov;
      return [[ou, ov], [a, ov], [a, b], [ou, b]];
    }
    var h = y1 - y0, lx = x1 - x0, lz = z1 - z0, cl = col;
    if (win && h > 8) {   // v7: baked ambient-occlusion style gradient (dark at street level, brighter toward the sky)
      var lo = mulc(col, 0.66), hi = mulc(col, 1.06), tw = 0.97 + drnd() * 0.06;
      lo = mulc(lo, tw);
      cl = [lo, lo, hi, hi];
    }
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], uvs(lx, h), cl);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], uvs(lx, h), cl);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], uvs(lz, h), cl);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], uvs(lz, h), cl);
    var rc = [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8], rt = win ? [[0.004, 0.004], [0.004, 0.004], [0.004, 0.004], [0.004, 0.004]] : null;
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], rt, rc);
  };
  // vertical prism / cone (r2 = top radius, 0 -> cone)
  Builder.prototype.cyl = function (cx, y0, cz, r, h, seg, col, r2) {
    if (r2 === undefined) r2 = r;
    var k, a0, a1, m, nx, nz, ny = (r - r2) / h;
    for (k = 0; k < seg; k++) {
      a0 = k / seg * 6.28319; a1 = (k + 1) / seg * 6.28319; m = (a0 + a1) / 2;
      var nl = Math.sqrt(1 + ny * ny); nx = Math.cos(m) / nl; nz = Math.sin(m) / nl;
      this.quad([cx + r * Math.cos(a1), y0, cz + r * Math.sin(a1)], [cx + r * Math.cos(a0), y0, cz + r * Math.sin(a0)],
        [cx + r2 * Math.cos(a0), y0 + h, cz + r2 * Math.sin(a0)], [cx + r2 * Math.cos(a1), y0 + h, cz + r2 * Math.sin(a1)],
        [nx, ny / nl, nz], null, col);
      if (r2 > 0.001) this.tri([cx, y0 + h, cz], [cx + r2 * Math.cos(a1), y0 + h, cz + r2 * Math.sin(a1)], [cx + r2 * Math.cos(a0), y0 + h, cz + r2 * Math.sin(a0)], [0, 1, 0], mulc(col, 1.1));
    }
  };
  function mkGeo(p, n, u, c, ix, nv) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(u), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c), 3));
    g.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(ix) : new Uint16Array(ix), 1));
    g.computeBoundingSphere();
    return g;
  }
  Builder.prototype.build = function () { return mkGeo(this.p, this.n, this.u, this.c, this.ix, this.nv); };
  // v8 perf: split into a tx*tz grid of spatial tiles (by triangle centroid) so the GPU only sees what is near/in view
  Builder.prototype.chunks = function (T, nT) {
    var self = this, ix = this.ix, nTri = ix.length / 3, buckets = {}, keys = [], t, k, a, b, c, p = this.p, lim = nT - 1;
    for (t = 0; t < nTri; t++) {
      a = ix[t * 3]; b = ix[t * 3 + 1]; c = ix[t * 3 + 2];
      var cx = (p[a * 3] + p[b * 3] + p[c * 3]) / 3, cz = (p[a * 3 + 2] + p[b * 3 + 2] + p[c * 3 + 2]) / 3;
      var tx = clamp(Math.floor((cx + 450) / T), 0, lim), tz = clamp(Math.floor((cz + 450) / T), 0, lim), key = tx * nT + tz;
      if (!buckets[key]) { buckets[key] = []; keys.push(key); }
      buckets[key].push(t);
    }
    var remap = new Int32Array(this.nv).fill(-1), out = [];
    keys.sort(function (x, y) { return x - y; });
    for (k = 0; k < keys.length; k++) {
      var tl = buckets[keys[k]], P = [], N = [], U = [], C = [], I = [], used = [], nv = 0, i, j, v, old;
      for (i = 0; i < tl.length; i++) {
        for (j = 0; j < 3; j++) {
          old = ix[tl[i] * 3 + j]; v = remap[old];
          if (v < 0) {
            v = remap[old] = nv++; used.push(old);
            P.push(self.p[old * 3], self.p[old * 3 + 1], self.p[old * 3 + 2]); N.push(self.n[old * 3], self.n[old * 3 + 1], self.n[old * 3 + 2]);
            U.push(self.u[old * 2], self.u[old * 2 + 1]); C.push(self.c[old * 3], self.c[old * 3 + 1], self.c[old * 3 + 2]);
          }
          I.push(v);
        }
      }
      for (i = 0; i < used.length; i++) remap[used[i]] = -1;
      out.push(mkGeo(P, N, U, C, I, nv));
    }
    return out;
  };
  // one material, many tile meshes (shared material => state changes are cheap); returns the mesh list
  function addTiled(scene, B, mat, o) {
    o = o || {};
    var gs = B.chunks(o.T || 300, Math.ceil(900 / (o.T || 300))), ms = [], i, m;
    for (i = 0; i < gs.length; i++) {
      m = new THREE.Mesh(gs[i], mat);
      m.castShadow = !!o.cast; m.receiveShadow = o.recv !== false;
      if (o.order) m.renderOrder = o.order; m.name = o.name || '';
      scene.add(m); ms.push(m);
      if (o.optional) S.optional.push(m);
      if (o.far) { var bs = gs[i].boundingSphere; (S.lod = S.lod || []).push({ m: m, far: o.far, cx: bs.center.x, cy: bs.center.y, cz: bs.center.z, r: bs.radius }); }
    }
    return ms;
  }

  // ---------- textures ----------
  // ---------- v8 textures ----------
  function cvs(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function mkTex(c, rep, aniso) {
    var t = new THREE.CanvasTexture(c);
    if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso || 4; return t;
  }
  function addGrain(g, W, H, amp) {
    var im = g.getImageData(0, 0, W, H), p = im.data, i, nz;
    for (i = 0; i < p.length; i += 4) { nz = 1 - amp * drnd(); p[i] *= nz; p[i + 1] *= nz; p[i + 2] *= nz; }
    g.putImageData(im, 0, 0);
  }
  // masonry / residential facade windows: recessed frames, sills, lintels, glass reflection, interiors (emissive map)
  function makeWindowTextures() {
    if (typeof document === 'undefined') return {};
    var S = 512, N = 8, cs = S / N, i, j, k;
    var cd = cvs(S, S), ce = cvs(S, S), d = cd.getContext('2d'), e = ce.getContext('2d');
    d.fillStyle = '#ffffff'; d.fillRect(0, 0, S, S);
    e.fillStyle = '#000000'; e.fillRect(0, 0, S, S);
    var warm = ['#ffd98a', '#ffe9b0', '#ffc86a', '#ffb454', '#fff3d0', '#ffcf9a'];
    var cool = ['#bfe3ff', '#d8f0ff', '#a8d8ff', '#e6f6ff'];
    var odd = ['#ff9fd0', '#9fffd0', '#c0a0ff', '#8fb8ff'];
    for (j = 0; j < N; j++) {
      var office = drnd() < 0.3, rowBias = drnd();
      for (i = 0; i < N; i++) {
        var on = office ? drnd() < 0.62 : drnd() < (0.3 + rowBias * 0.4);
        var x = i * cs + 14, y = j * cs + 12, w = cs - 28, h = cs - 24, g2;
        // recessed reveal (dark rim) + frame
        d.fillStyle = 'rgba(30,26,22,0.55)'; d.fillRect(x - 5, y - 5, w + 10, h + 9);
        d.fillStyle = '#d9d6cc'; d.fillRect(x - 3, y - 3, w + 6, h + 6);          // pale frame
        d.fillStyle = 'rgba(255,255,255,0.55)'; d.fillRect(x - 3, y - 3, w + 6, 1); d.fillRect(x - 3, y - 3, 1, h + 6);
        d.fillStyle = 'rgba(0,0,0,0.3)'; d.fillRect(x + w + 2, y - 3, 1, h + 6); d.fillRect(x - 3, y + h + 2, w + 6, 1);
        // glass: sky gradient + diagonal reflection streak
        g2 = d.createLinearGradient(x, y, x + w * 0.4, y + h);
        if (on) { g2.addColorStop(0, '#9c8f6e'); g2.addColorStop(1, '#6e6650'); }
        else if (drnd() < 0.5) { g2.addColorStop(0, '#5d86ad'); g2.addColorStop(0.5, '#2c4562'); g2.addColorStop(1, '#17243a'); }
        else { g2.addColorStop(0, '#6c8fa6'); g2.addColorStop(0.5, '#334c5e'); g2.addColorStop(1, '#1d2a38'); }
        d.fillStyle = g2; d.fillRect(x, y, w, h);
        d.fillStyle = on ? 'rgba(255,255,255,0.10)' : 'rgba(210,235,255,0.22)';
        d.beginPath(); d.moveTo(x, y + h * 0.55); d.lineTo(x + w * 0.55, y); d.lineTo(x + w * 0.8, y); d.lineTo(x, y + h * 0.85); d.closePath(); d.fill();
        d.fillStyle = 'rgba(255,255,255,0.08)'; d.beginPath(); d.moveTo(x + w * 0.5, y + h); d.lineTo(x + w, y + h * 0.35); d.lineTo(x + w, y + h * 0.6); d.lineTo(x + w * 0.75, y + h); d.closePath(); d.fill();
        // inner shadow (reveal depth)
        d.fillStyle = 'rgba(0,0,0,0.38)'; d.fillRect(x, y, w, 4); d.fillStyle = 'rgba(0,0,0,0.22)'; d.fillRect(x, y + 4, 3, h - 4);
        if (on) {
          var r = drnd(), c = office ? cool[Math.floor(drnd() * cool.length)] : (r < 0.08 ? odd[Math.floor(drnd() * odd.length)] : (r < 0.2 ? cool[Math.floor(drnd() * cool.length)] : warm[Math.floor(drnd() * warm.length)]));
          e.fillStyle = c; e.fillRect(x, y, w, h);
          var m = drnd();
          if (m < 0.3) { e.fillStyle = 'rgba(0,0,0,0.55)'; e.fillRect(x, y, w * (0.25 + drnd() * 0.4), h); d.fillStyle = 'rgba(140,60,50,0.55)'; d.fillRect(x, y, w * 0.35, h); }
          else if (m < 0.42) { e.fillStyle = 'rgba(0,0,0,0.4)'; d.fillStyle = 'rgba(40,36,30,0.5)'; for (k = 0; k < h; k += 8) { e.fillRect(x, y + k, w, 3); d.fillRect(x, y + k, w, 3); } }
          else if (m < 0.5) { e.fillStyle = 'rgba(0,0,0,0.6)'; e.fillRect(x + w * 0.3, y + h * 0.35, w * 0.25, h * 0.65); }
          else if (m < 0.58) { e.fillStyle = 'rgba(0,0,0,0.5)'; e.beginPath(); e.arc(x + w * 0.65, y + h * 0.55, 5, 0, 6.3); e.fill(); e.fillRect(x + w * 0.65 - 3, y + h * 0.55, 6, h * 0.45); }   // person silhouette
          else if (m < 0.66) { e.fillStyle = 'rgba(0,0,0,0.4)'; e.fillRect(x + 2, y + 6, w * 0.35, 3); e.fillRect(x + 2, y + 14, w * 0.35, 3); }          // shelf
        }
        // mullions
        d.fillStyle = '#c9c6bc'; d.fillRect(x + w / 2 - 1.5, y, 3, h);
        d.fillRect(x, y + h * 0.32, w, 2);
        e.fillStyle = '#000'; e.fillRect(x + w / 2 - 1.5, y, 3, h); e.fillRect(x, y + h * 0.32, w, 2);
        // sill (lit) + lintel
        d.fillStyle = '#f0ede4'; d.fillRect(x - 6, y + h + 3, w + 12, 4);
        d.fillStyle = 'rgba(0,0,0,0.38)'; d.fillRect(x - 6, y + h + 7, w + 12, 3);
        d.fillStyle = 'rgba(70,64,56,0.6)'; d.fillRect(x - 5, y - 8, w + 10, 3);
        // floor slab band
        d.fillStyle = 'rgba(255,255,255,0.14)'; d.fillRect(i * cs, j * cs + cs - 6, cs, 2);
        d.fillStyle = 'rgba(0,0,0,0.22)'; d.fillRect(i * cs, j * cs + cs - 4, cs, 4);
        var dx = drnd();
        if (dx < 0.12) {          // Juliet railing
          d.fillStyle = 'rgba(25,28,32,0.85)'; for (k = 0; k < w + 4; k += 5) d.fillRect(x - 2 + k, y + h * 0.58, 1.5, h * 0.42 + 2);
          d.fillRect(x - 2, y + h * 0.58, w + 4, 2);
        } else if (dx < 0.24) {   // window AC unit
          d.fillStyle = '#d6d6d2'; d.fillRect(x + w - 24, y + h - 18, 22, 16);
          d.fillStyle = '#6c7076'; d.fillRect(x + w - 22, y + h - 14, 18, 8);
          d.fillStyle = 'rgba(0,0,0,0.25)'; d.fillRect(x + w - 24, y + h - 2, 22, 3);
        }
        if (drnd() < 0.3) { var gg = d.createLinearGradient(0, y + h, 0, y + h + 40); gg.addColorStop(0, 'rgba(20,18,14,0.3)'); gg.addColorStop(1, 'rgba(20,18,14,0)'); d.fillStyle = gg; d.fillRect(x + drnd() * w, y + h + 7, 4, 38); }
      }
    }
    addGrain(d, S, S, 0.08);
    return { map: mkTex(cd, true), emissive: mkTex(ce, true) };
  }
  // glass curtain-wall tower: tinted panes, bright mullions, sky gradient, random lit floors
  function makeGlassTextures() {
    if (typeof document === 'undefined') return {};
    var S = 512, N = 8, cs = S / N, i, j;
    var cd = cvs(S, S), ce = cvs(S, S), d = cd.getContext('2d'), e = ce.getContext('2d');
    d.fillStyle = '#b8c4d0'; d.fillRect(0, 0, S, S); e.fillStyle = '#000'; e.fillRect(0, 0, S, S);
    var tints = [['#78b4d6', '#2c5f86'], ['#6aa6c4', '#27536f'], ['#8cc0d8', '#3a6f8c'], ['#5e98b8', '#1f4560']];
    for (j = 0; j < N; j++) {
      var rowOn = drnd();
      for (i = 0; i < N; i++) {
        var t = tints[Math.floor(drnd() * tints.length)], g2 = d.createLinearGradient(0, j * cs, cs * 0.6, (j + 1) * cs);
        g2.addColorStop(0, t[0]); g2.addColorStop(1, t[1]);
        d.fillStyle = g2; d.fillRect(i * cs + 2, j * cs + 2, cs - 4, cs - 4);
        d.fillStyle = 'rgba(255,255,255,' + (0.05 + drnd() * 0.12) + ')';
        d.beginPath(); d.moveTo(i * cs + 2, j * cs + cs * 0.7); d.lineTo(i * cs + cs * 0.6, j * cs + 2); d.lineTo(i * cs + cs - 2, j * cs + 2); d.lineTo(i * cs + 2, j * cs + cs - 2); d.closePath(); d.fill();
        if (drnd() < 0.2 + rowOn * 0.35) { e.fillStyle = drnd() < 0.8 ? '#e8f1ff' : '#ffe2a8'; e.fillRect(i * cs + 4, j * cs + 4, cs - 8, cs - 8); d.fillStyle = 'rgba(255,240,200,0.35)'; d.fillRect(i * cs + 4, j * cs + 4, cs - 8, cs - 8); }
        d.fillStyle = 'rgba(0,0,0,0.25)'; d.fillRect(i * cs, j * cs, cs, 2); d.fillRect(i * cs, j * cs, 2, cs);
      }
      d.fillStyle = '#e6edf4'; d.fillRect(0, j * cs - 1, S, 3);   // spandrel
    }
    for (i = 0; i < N; i++) { d.fillStyle = (i % 4 === 0) ? '#f2f6fa' : 'rgba(230,240,248,0.8)'; d.fillRect(i * cs - 1, 0, (i % 4 === 0) ? 4 : 2, S); }
    addGrain(d, S, S, 0.05);
    return { map: mkTex(cd, true), emissive: mkTex(ce, true) };
  }
  // sidewalk pavers (0.5 m) with expansion joints, stains, gum, cracks; tile = 8 m
  function makePaveTexture() {
    if (typeof document === 'undefined') return null;
    var W = 512, c = cvs(W, W), g = c.getContext('2d'), n = 16, s = W / n, i, j, k;
    for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
      var v = 218 + drnd() * 34 | 0; g.fillStyle = 'rgb(' + v + ',' + (v - 1) + ',' + (v - 4) + ')'; g.fillRect(i * s, j * s, s, s);
      if (drnd() < 0.12) { g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(i * s, j * s, s, s); }
    }
    g.fillStyle = 'rgba(40,38,34,0.42)';
    for (i = 0; i <= n; i++) { g.fillRect(i * s - 0.7, 0, 1.4, W); g.fillRect(0, i * s - 0.7, W, 1.4); }
    g.fillStyle = 'rgba(20,18,16,0.5)';
    for (i = 0; i < n; i += 4) { g.fillRect(i * s - 1.5, 0, 3, W); g.fillRect(0, i * s - 1.5, W, 3); }
    for (k = 0; k < 22; k++) { var gr = g.createRadialGradient(drnd() * W, drnd() * W, 0, 0, 0, 1); var px = drnd() * W, py = drnd() * W, pr = 10 + drnd() * 26; gr = g.createRadialGradient(px, py, 0, px, py, pr); gr.addColorStop(0, 'rgba(60,52,40,0.13)'); gr.addColorStop(1, 'rgba(60,52,40,0)'); g.fillStyle = gr; g.fillRect(px - pr, py - pr, pr * 2, pr * 2); }
    for (k = 0; k < 40; k++) { g.fillStyle = 'rgba(70,64,60,0.55)'; g.beginPath(); g.arc(drnd() * W, drnd() * W, 1 + drnd() * 1.6, 0, 6.3); g.fill(); }
    g.strokeStyle = 'rgba(30,28,24,0.45)'; g.lineWidth = 1;
    for (k = 0; k < 6; k++) { var x = drnd() * W, y = drnd() * W; g.beginPath(); g.moveTo(x, y); for (var q = 0; q < 5; q++) { x += (drnd() - 0.4) * 22; y += (drnd() - 0.5) * 22; g.lineTo(x, y); } g.stroke(); }
    return mkTex(c, true);
  }
  function makeLeafTexture() {
    if (typeof document === 'undefined') return null;
    var W = 128, c = cvs(W, W), g = c.getContext('2d'), k;
    g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, W, W);
    for (k = 0; k < 260; k++) {
      var v = 90 + drnd() * 165 | 0; g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
      g.beginPath(); g.ellipse(drnd() * W, drnd() * W, 2 + drnd() * 5, 1.5 + drnd() * 3, drnd() * 3.14, 0, 6.3); g.fill();
    }
    for (k = 0; k < 40; k++) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.beginPath(); g.arc(drnd() * W, drnd() * W, 1 + drnd() * 2, 0, 6.3); g.fill(); }
    return mkTex(c, true, 2);
  }
  var SHOPNAMES = [
    ['\u963f\u5f6c\u5c0f\u5403 A-BIN EATS', '#ffe9c0', '#9c2a1c'], ['\u91d1\u83ef\u85e5\u5c40 PHARMACY', '#e9fff0', '#0f6b3a'], ['\u9713\u8679\u7406\u9aee BARBER', '#ffffff', '#1d3f8f'], ['\u8001\u738b\u725b\u8089\u9eb5', '#fff2c8', '#7a1f12'],
    ['BLUE MOON \u5496\u5561', '#d8ecff', '#14304f'], ['\u6d77\u7063\u66f8\u5e97 BOOKS', '#fff4dc', '#3a2a1a'], ['\u82b1\u6a23\u5e74\u83ef \u7cbe\u54c1', '#ffe0f0', '#6a1a4a'], ['\u96fb\u5668\u738b ELECTRONICS', '#fff8c0', '#141a3a'],
    ['\u624b\u6a5f\u7dad\u4fee PHONE FIX', '#c8f4ff', '#0b2a3a'], ['\u9ea5\u9999\u9eb5\u5305\u574a BAKERY', '#fff0d0', '#8a4a18'], ['\u6c34\u679c\u884c FRUIT', '#f0ffd0', '#2c6a14'], ['\u6d17\u8863\u5e97 LAUNDRY', '#e8f4ff', '#1c4a8a'],
    ['\u7db2\u5496 NET CAFE', '#d8c8ff', '#1a0f3a'], ['\u7576\u92ea PAWN', '#ffe8a0', '#3a2a08'], ['\u523a\u9752 TATTOO', '#ff9aa8', '#1a0a0a'], ['\u73e0\u5bf6 JEWELRY', '#ffe9a8', '#2a1a40'],
    ['\u9ebb\u8fa3\u71d9 HOT POT', '#ffd0b0', '#9a1408'], ['\u73cd\u73e0\u5976\u8336 BOBA TEA', '#ffe8f4', '#7a2a5a'], ['\u5531\u7247\u884c RECORDS', '#fff', '#1a1a22'], ['\u5bf5\u7269\u5e97 PETS', '#f4ffd8', '#2a5a2a'],
    ['\u5065\u8eab\u623f GYM', '#ffd8a0', '#1a1a1a'], ['\u4e94\u91d1\u884c HARDWARE', '#ffe0a0', '#5a2a0a'], ['\u6676\u6676\u82b1\u5e97 FLOWERS', '#ffe0ec', '#5a2a6a'], ['\u85e5\u71c9\u5c0f\u9928 SUSHI', '#f8f0e0', '#1a2a3a']
  ];
  function makeShopAtlas() {
    if (typeof document === 'undefined') return null;
    var rows = SHOPNAMES.length / 2, c = cvs(1024, rows * 128), g = c.getContext('2d'), n, s, cx, cy;
    for (n = 0; n < SHOPNAMES.length; n++) {
      s = SHOPNAMES[n]; cx = (n % 2) * 512; cy = Math.floor(n / 2) * 128;
      var bg = g.createLinearGradient(0, cy, 0, cy + 128); bg.addColorStop(0, s[2]); bg.addColorStop(1, 'rgba(0,0,0,0.6)');
      g.fillStyle = s[2]; g.fillRect(cx, cy, 512, 128); g.fillStyle = bg; g.fillRect(cx, cy, 512, 128);
      g.strokeStyle = s[1]; g.lineWidth = 3; g.globalAlpha = 0.85; g.strokeRect(cx + 7, cy + 7, 498, 114); g.globalAlpha = 1;
      g.strokeStyle = 'rgba(255,255,255,0.18)'; g.strokeRect(cx + 12, cy + 12, 488, 104);
      var parts = s[0].split(' '), zh = parts.shift(), en = parts.join(' ');
      if (!/[\u4e00-\u9fff]/.test(zh)) { en = s[0]; zh = ''; }
      g.fillStyle = s[1]; g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 4;
      var fs = zh ? 62 : 70;
      if (zh) { g.font = 'bold ' + fs + 'px' + SIGN_FONT; while (g.measureText(zh).width > 440 && fs > 24) { fs -= 4; g.font = 'bold ' + fs + 'px' + SIGN_FONT; } g.fillText(zh, cx + 256, cy + (en ? 50 : 66)); }
      if (en) { var f2 = zh ? 30 : 64; g.font = 'bold ' + f2 + 'px' + SIGN_FONT; while (g.measureText(en).width > 440 && f2 > 18) { f2 -= 3; g.font = 'bold ' + f2 + 'px' + SIGN_FONT; } g.fillText(en, cx + 256, cy + (zh ? 98 : 66)); }
      g.shadowBlur = 0;
    }
    return mkTex(c, false);
  }
  function shopCell(n) {
    var cc = n % 2, r = Math.floor(n / 2), rows = SHOPNAMES.length / 2, u0 = cc * 0.5 + 0.004, u1 = cc * 0.5 + 0.496;
    var v1 = 1 - (r * 128 + 3) / (rows * 128), v0 = 1 - ((r + 1) * 128 - 3) / (rows * 128);
    return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  }
  // 4 fake shop interiors (cafe, convenience, boutique, bar) in a 4x1 atlas, each 256x256
  function makeInteriorAtlas() {
    if (typeof document === 'undefined') return null;
    var c = cvs(1024, 256), g = c.getContext('2d'), n, k, ox, gr;
    for (n = 0; n < 4; n++) {
      ox = n * 256;
      var wallA = ['#e8c690', '#e8efe9', '#f2e4ea', '#3a2250'][n], wallB = ['#a8743a', '#b8c8c0', '#c8a8b8', '#14081e'][n];
      gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, wallB); gr.addColorStop(0.35, wallA); gr.addColorStop(0.62, wallA);
      g.fillStyle = gr; g.fillRect(ox, 0, 256, 256);
      // floor
      var fl = g.createLinearGradient(0, 168, 0, 256); fl.addColorStop(0, ['#6a4a2a', '#9aa0a4', '#8a7060', '#241632'][n]); fl.addColorStop(1, ['#3a2814', '#6a7074', '#503a30', '#0e0818'][n]);
      g.fillStyle = fl; g.fillRect(ox, 168, 256, 88);
      g.fillStyle = 'rgba(255,255,255,0.12)'; for (k = 0; k < 6; k++) g.fillRect(ox, 172 + k * 15, 256, 1);
      // ceiling lights
      for (k = 0; k < 3; k++) { var lg = g.createRadialGradient(ox + 50 + k * 78, 8, 0, ox + 50 + k * 78, 8, 46); lg.addColorStop(0, 'rgba(255,246,210,0.85)'); lg.addColorStop(1, 'rgba(255,246,210,0)'); g.fillStyle = lg; g.fillRect(ox + k * 78, 0, 100, 60); }
      if (n === 0) {   // cafe: counter, pendant lamps, tables, people
        g.fillStyle = '#5a3418'; g.fillRect(ox + 20, 138, 130, 40); g.fillStyle = '#8a5a30'; g.fillRect(ox + 20, 134, 130, 6);
        g.fillStyle = '#2a1a0e'; for (k = 0; k < 5; k++) g.fillRect(ox + 30 + k * 24, 82, 14, 36);
        g.fillStyle = '#f4c870'; for (k = 0; k < 5; k++) g.fillRect(ox + 28 + k * 24, 62 + (k % 2) * 6, 16, 4);
        g.fillStyle = '#ffd890'; for (k = 0; k < 3; k++) { g.fillRect(ox + 40 + k * 70, 30, 2, 24); g.beginPath(); g.arc(ox + 41 + k * 70, 58, 9, 0, 3.14); g.fill(); }
        g.fillStyle = '#6a4222'; g.fillRect(ox + 170, 190, 46, 6); g.fillRect(ox + 190, 196, 5, 40); g.fillRect(ox + 40, 205, 50, 6); g.fillRect(ox + 62, 211, 5, 36);
        g.fillStyle = '#20202a'; g.beginPath(); g.arc(ox + 190, 150, 9, 0, 6.3); g.fill(); g.fillRect(ox + 180, 158, 20, 46);
        g.fillStyle = '#7a3a46'; g.beginPath(); g.arc(ox + 95, 118, 8, 0, 6.3); g.fill(); g.fillRect(ox + 86, 126, 18, 34);
      } else if (n === 1) {   // convenience: shelves + fridge
        for (var sr = 0; sr < 3; sr++) { var sy = 70 + sr * 36; g.fillStyle = '#b4bcc4'; g.fillRect(ox + 14, sy + 24, 150, 4);
          for (k = 0; k < 16; k++) { g.fillStyle = ['#e04a3a', '#f2c230', '#3a8ae0', '#4ac27a', '#f2f2f2', '#e07ac0'][Math.floor(drnd() * 6)]; g.fillRect(ox + 16 + k * 9, sy + 6 + (k % 3), 7, 18 - (k % 3)); } }
        g.fillStyle = '#c8f2ff'; g.fillRect(ox + 176, 60, 64, 120); g.fillStyle = '#2a4a5a'; g.fillRect(ox + 176, 60, 64, 4); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(ox + 180, 66, 24, 110);
        for (k = 0; k < 5; k++) { g.fillStyle = ['#e04a3a', '#3a8ae0', '#f2c230'][k % 3]; g.fillRect(ox + 184, 72 + k * 22, 48, 8); }
        g.fillStyle = '#5a4a3a'; g.fillRect(ox + 20, 190, 100, 14); g.fillStyle = '#23252c'; g.beginPath(); g.arc(ox + 70, 160, 9, 0, 6.3); g.fill(); g.fillRect(ox + 60, 168, 20, 30);
      } else if (n === 2) {   // boutique: clothes racks + mannequins
        g.fillStyle = '#5a5a62'; g.fillRect(ox + 12, 92, 120, 3); g.fillRect(ox + 12, 92, 3, 100); g.fillRect(ox + 130, 92, 3, 100);
        for (k = 0; k < 11; k++) { g.fillStyle = ['#e05a8a', '#2a4a8a', '#f2e8d8', '#2a2a30', '#d8a82a', '#4a9a7a'][k % 6]; g.fillRect(ox + 16 + k * 10, 96, 7, 46); }
        for (k = 0; k < 2; k++) { var mx = ox + 170 + k * 44; g.fillStyle = '#d8d0cc'; g.beginPath(); g.arc(mx, 100, 7, 0, 6.3); g.fill(); g.fillStyle = ['#e04a7a', '#3a6ae0'][k]; g.fillRect(mx - 11, 108, 22, 52); g.fillStyle = '#d8d0cc'; g.fillRect(mx - 2, 160, 4, 32); g.fillRect(mx - 12, 190, 24, 4); }
      } else {   // bar: neon bottles
        g.fillStyle = '#ff3fa4'; g.fillRect(ox + 20, 40, 100, 3); g.fillStyle = '#00e5ff'; g.fillRect(ox + 140, 56, 90, 3);
        for (k = 0; k < 14; k++) { g.fillStyle = ['#ffb43a', '#3affc8', '#ff4a7a', '#b48aff'][k % 4]; g.fillRect(ox + 20 + k * 15, 74, 7, 24); g.fillRect(ox + 22 + k * 15, 68, 3, 8); }
        g.fillStyle = '#2a1a3a'; g.fillRect(ox + 10, 128, 236, 40); g.fillStyle = '#ff3fa4'; g.fillRect(ox + 10, 126, 236, 3);
        for (k = 0; k < 5; k++) { g.fillStyle = '#18101e'; g.fillRect(ox + 28 + k * 46, 182, 5, 40); g.beginPath(); g.arc(ox + 30 + k * 46, 180, 10, 0, 6.3); g.fill(); }
        g.fillStyle = '#9a3ad0'; g.globalAlpha = 0.3; g.fillRect(ox, 0, 256, 256); g.globalAlpha = 1;
      }
      // recess: dark inner edges
      var ig = g.createLinearGradient(0, 0, 0, 34); ig.addColorStop(0, 'rgba(0,0,0,0.6)'); ig.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = ig; g.fillRect(ox, 0, 256, 34);
      var il = g.createLinearGradient(ox, 0, ox + 22, 0); il.addColorStop(0, 'rgba(0,0,0,0.5)'); il.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = il; g.fillRect(ox, 0, 22, 256);
      var ir = g.createLinearGradient(ox + 256, 0, ox + 234, 0); ir.addColorStop(0, 'rgba(0,0,0,0.4)'); ir.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = ir; g.fillRect(ox + 234, 0, 22, 256);
    }
    return mkTex(c, false);
  }
  function intCell(n) { var u0 = n * 0.25 + 0.003, u1 = n * 0.25 + 0.247; return [[u0, 0.02], [u1, 0.02], [u1, 0.98], [u0, 0.98]]; }
  function makeStreakTexture() {   // glass reflection overlay
    if (typeof document === 'undefined') return null;
    var c = cvs(64, 128), g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 64, 128);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.28, 'rgba(255,255,255,0.05)'); gr.addColorStop(0.36, 'rgba(255,255,255,0.32)');
    gr.addColorStop(0.44, 'rgba(255,255,255,0.0)'); gr.addColorStop(0.7, 'rgba(200,225,255,0.14)'); gr.addColorStop(1, 'rgba(200,225,255,0.04)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 128);
    return mkTex(c, false, 1);
  }
  function makeAOTexture() {
    if (typeof document === 'undefined') return null;
    var c = cvs(8, 64), g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(0.35, 'rgba(0,0,0,0.2)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 8, 64);
    var t = mkTex(c, false, 1); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
  }
  function makeCloudTexture() {
    if (typeof document === 'undefined') return null;
    var W = 128, c = cvs(W, W), g = c.getContext('2d'), k;
    for (k = 0; k < 9; k++) {
      var px = 64 + (drnd() - 0.5) * 56, py = 64 + (drnd() - 0.4) * 22, pr = 22 + drnd() * 22;
      var gr = g.createRadialGradient(px, py, 0, px, py, pr); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, W, W);
    }
    g.globalCompositeOperation = 'source-atop';
    var sh = g.createLinearGradient(0, 30, 0, 100); sh.addColorStop(0, 'rgba(255,255,255,1)'); sh.addColorStop(1, 'rgba(120,132,160,1)');
    g.fillStyle = sh; g.fillRect(0, 0, W, W);
    var t = mkTex(c, false, 1); return t;
  }
  function makeRayTexture() {
    if (typeof document === 'undefined') return null;
    var W = 512, c = cvs(W, W), g = c.getContext('2d'), k;
    g.translate(W / 2, W / 2); g.globalCompositeOperation = 'lighter';
    for (k = 0; k < 46; k++) {
      var a = drnd() * 6.2832, wd = 0.012 + drnd() * 0.05, L = W * (0.3 + drnd() * 0.2), al = 0.05 + drnd() * 0.16;
      g.fillStyle = 'rgba(255,240,210,' + al + ')'; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a - wd) * L, Math.sin(a - wd) * L); g.lineTo(Math.cos(a + wd) * L, Math.sin(a + wd) * L); g.closePath(); g.fill();
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'destination-in';
    var m = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2); m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.5, 'rgba(0,0,0,0.55)'); m.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = m; g.fillRect(0, 0, W, W);
    return mkTex(c, false, 1);
  }
  function makeMoonTexture() {
    if (typeof document === 'undefined') return null;
    var W = 128, c = cvs(W, W), g = c.getContext('2d'), k;
    var gr = g.createRadialGradient(54, 54, 4, 64, 64, 56); gr.addColorStop(0, '#fbfdff'); gr.addColorStop(1, '#c4cfe4');
    g.fillStyle = gr; g.beginPath(); g.arc(64, 64, 52, 0, 6.3); g.fill();
    g.save(); g.clip();
    for (k = 0; k < 14; k++) { g.fillStyle = 'rgba(120,135,165,' + (0.12 + drnd() * 0.18) + ')'; g.beginPath(); g.arc(30 + drnd() * 70, 30 + drnd() * 70, 3 + drnd() * 11, 0, 6.3); g.fill(); }
    g.restore();
    var sh = g.createRadialGradient(80, 80, 30, 80, 80, 70); sh.addColorStop(0, 'rgba(20,30,60,0)'); sh.addColorStop(1, 'rgba(20,30,60,0.35)');
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = sh; g.fillRect(0, 0, W, W);
    return mkTex(c, false, 1);
  }
  function makeMistTexture() {
    if (typeof document === 'undefined') return null;
    var W = 128, c = cvs(W, 64), g = c.getContext('2d'), k;
    for (k = 0; k < 7; k++) { var px = 20 + drnd() * 88, py = 20 + drnd() * 24, pr = 18 + drnd() * 22, gr = g.createRadialGradient(px, py, 0, px, py, pr); gr.addColorStop(0, 'rgba(220,235,225,0.5)'); gr.addColorStop(1, 'rgba(220,235,225,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, 64); }
    return mkTex(c, false, 1);
  }
  // road wear: tire tracks, oil stains, cracks, patches. u across road (20m), v along (40m)
  // v7: tileable concrete/asphalt grain (8 m tile) with faint pits, used by roads and sidewalks
  function makeGrainTexture() {
    if (typeof document === 'undefined') return null;
    var W = 256, c = document.createElement('canvas'); c.width = c.height = W;
    var g = c.getContext('2d'), im = g.createImageData(W, W), d = im.data, i, k;
    for (i = 0; i < d.length; i += 4) { var v = 232 + drnd() * 23; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    g.putImageData(im, 0, 0);
    for (k = 0; k < 160; k++) { g.fillStyle = 'rgba(0,0,0,' + (0.05 + drnd() * 0.08) + ')'; var px = drnd() * W, py = drnd() * W, pr = 1 + drnd() * 2.5; g.fillRect(px, py, pr, pr); g.fillRect(px - W * (px + pr > W ? 1 : 0), py, 0, 0); }
    for (k = 0; k < 30; k++) { var gr = g.createRadialGradient(px = drnd() * W, py = drnd() * W, 0, px, py, 14 + drnd() * 22); gr.addColorStop(0, 'rgba(0,0,0,0.06)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(px - 40, py - 40, 80, 80); }
    var t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
  }
  function makeWearTexture() {
    if (typeof document === 'undefined') return null;
    var W = 128, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d'), k, x, y;
    g.clearRect(0, 0, W, H);
    for (var lane = 0; lane < 2; lane++) {
      var lx = W * (lane ? 0.75 : 0.25);
      for (var tr = -1; tr <= 1; tr += 2) {
        for (k = 0; k < 40; k++) {
          g.fillStyle = 'rgba(0,0,0,' + (0.04 + drnd() * 0.07) + ')';
          g.fillRect(lx + tr * 9 - 3 + (drnd() - 0.5) * 3, drnd() * H, 5 + drnd() * 3, 30 + drnd() * 60);
        }
      }
    }
    for (k = 0; k < 7; k++) {
      x = drnd() * W; y = drnd() * H;
      var gr = g.createRadialGradient(x, y, 0, x, y, 7 + drnd() * 9);
      gr.addColorStop(0, 'rgba(10,8,14,0.5)'); gr.addColorStop(1, 'rgba(10,8,14,0)');
      g.fillStyle = gr; g.fillRect(x - 20, y - 20, 40, 40);
    }
    g.strokeStyle = 'rgba(0,0,0,0.38)'; g.lineWidth = 1;
    for (k = 0; k < 9; k++) {
      x = drnd() * W; y = drnd() * H; g.beginPath(); g.moveTo(x, y);
      for (var s = 0; s < 6; s++) { x += (drnd() - 0.5) * 16; y += 4 + drnd() * 12; g.lineTo(x, y); }
      g.stroke();
    }
    for (k = 0; k < 5; k++) {   // v8: repair patches with seam lines + drain strips + faint skid marks
      var pw = 14 + drnd() * 22, ph = 18 + drnd() * 38, pxx = drnd() * (W - pw), pyy = drnd() * (H - ph);
      g.fillStyle = drnd() < 0.5 ? 'rgba(0,0,0,0.22)' : 'rgba(70,70,80,0.2)'; g.fillRect(pxx, pyy, pw, ph);
      g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 1.2; g.strokeRect(pxx, pyy, pw, ph);
      g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(pxx + 1, pyy + 1, pw - 2, 2);
    }
    for (k = 0; k < 3; k++) { g.strokeStyle = 'rgba(0,0,0,0.16)'; g.lineWidth = 2 + drnd() * 2; g.beginPath(); var sx0 = drnd() * W, sy0 = drnd() * H; g.moveTo(sx0, sy0); g.quadraticCurveTo(sx0 + (drnd() - 0.5) * 40, sy0 + 30, sx0 + (drnd() - 0.5) * 30, sy0 + 70); g.stroke(); }
    for (k = 0; k < 4; k++) { g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(drnd() * (W - 30), drnd() * (H - 40), 14 + drnd() * 16, 18 + drnd() * 22); }
    var t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }
  function makeGlowTexture() {
    if (typeof document === 'undefined') return null;
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  // sign atlas: 2 cols x 4 rows of 512x128 + white strip at the bottom
  var SIGNS = [
    ['SWARM BANK', '#00e5ff', '#041a22', 0x00e5ff], ['CLUB PALM', '#ff3fa4', '#24041a', 0xff3fa4],
    ['24H', '#ffe14a', '#2b2205', 0xffe14a], ['PALM HOTEL', '#ff9a3d', '#2a1204', 0xff9a3d],
    ['DINER', '#5dff9a', '#06240f', 0x5dff9a], ['TACO LOCO', '#ff5a5a', '#2a0808', 0xff5a5a],
    ['SWARM COLA', '#ffffff', '#c4122f', 0xff4060], ['ARCADE', '#b48aff', '#150a2a', 0xb48aff],
    ['\u6708\u5149\u9152\u5427', '#ff4fd8', '#220620', 0xff4fd8], ['24H \u8d85\u5546', '#4dff8a', '#04220f', 0x4dff8a],
    ['\u62c9\u9eb5 RAMEN', '#ff7a3c', '#2a1006', 0xff7a3c], ['KTV \u6b61\u5531', '#00e5ff', '#031a22', 0x00e5ff],
    ['\u65c5\u9928 HOTEL', '#ffd24a', '#2a2004', 0xffd24a], ['\u591c\u5e02 NIGHT MARKET', '#ff5a5a', '#2a0808', 0xff5a5a],
    ['\u85e5\u5c40 PHARMACY', '#7dffb0', '#06241a', 0x7dffb0], ['\u9713\u8679\u6e2f\u5340', '#9aa8ff', '#0a0e2a', 0x9aa8ff],
    // v4: shop / Neon Beach signs (16+) - not used for random facade signs
    ['AMMU-SWARM', '#ffffff', '#b0121f', 0xff3040], ['24/7 MART', '#ffe14a', '#0b3d1f', 0x5dff9a],
    ['GAS-N-GO', '#ffb347', '#14204a', 0xffb347], ['THREADS & CO', '#ff8ad8', '#1c0a24', 0xff8ad8],
    ['FLAMINGO', '#ff5fa0', '#0a2026', 0xff5fa0], ['SUNSET DECO', '#7df9ff', '#2a0c26', 0x7df9ff],
    ['OCEAN NEON', '#b48aff', '#06122a', 0xb48aff], ['MARINA CLUB', '#ffffff', '#0d3d6b', 0x6fd0ff],
    // v8.3: cafe shop sign (24) + spare so the atlas keeps an even row count
    ['\u9713\u8679\u5496\u5561 CAFE', '#ffd9a0', '#2a1608', 0xffb347], ['\u624b\u6416\u8336 BOBA', '#9affd6', '#06241c', 0x5dffc0]
  ];
  var RAND_SIGNS = 16;
  var SIGN_ROWS = SIGNS.length / 2, ATLAS_H = SIGN_ROWS * 128 + 32;
  var SIGN_FONT = ', "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", "Microsoft YaHei", "Arial Black", Impact, Arial, sans-serif';
  function makeSignAtlas() {
    if (typeof document === 'undefined') return null;
    var c = document.createElement('canvas'); c.width = 1024; c.height = ATLAS_H;
    var g = c.getContext('2d'), n, s, cx, cy;
    g.fillStyle = '#ffffff'; g.fillRect(0, SIGN_ROWS * 128, 1024, 32);
    for (n = 0; n < SIGNS.length; n++) {
      s = SIGNS[n]; cx = (n % 2) * 512; cy = Math.floor(n / 2) * 128;
      g.fillStyle = s[2]; g.fillRect(cx, cy, 512, 128);
      g.strokeStyle = s[1]; g.lineWidth = 5; g.shadowColor = s[1]; g.shadowBlur = 10;
      g.strokeRect(cx + 8, cy + 8, 496, 112);
      g.fillStyle = s[1]; g.font = 'bold 74px' + SIGN_FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowBlur = 16;
      var fs = 74; while (g.measureText(s[0]).width > 440 && fs > 24) { fs -= 4; g.font = 'bold ' + fs + 'px' + SIGN_FONT; }
      g.fillText(s[0], cx + 256, cy + 68);
      g.shadowBlur = 0;
    }
    var t = new THREE.CanvasTexture(c); t.anisotropy = 4;
    return t;
  }
  function cellUV(n) {
    var cc = n % 2, r = Math.floor(n / 2), u0 = cc * 0.5 + 0.004, u1 = cc * 0.5 + 0.496;
    var v1 = 1 - (r * 128 + 4) / ATLAS_H, v0 = 1 - ((r + 1) * 128 - 4) / ATLAS_H;
    return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  }
  function signQuad(b, cx, cy, cz, w, h, nx, nz, uv, col) {
    var hw = w / 2, hh = h / 2, a, p, c, d;
    if (nz > 0) { a = [cx - hw, cy - hh, cz]; p = [cx + hw, cy - hh, cz]; c = [cx + hw, cy + hh, cz]; d = [cx - hw, cy + hh, cz]; }
    else if (nz < 0) { a = [cx + hw, cy - hh, cz]; p = [cx - hw, cy - hh, cz]; c = [cx - hw, cy + hh, cz]; d = [cx + hw, cy + hh, cz]; }
    else if (nx > 0) { a = [cx, cy - hh, cz + hw]; p = [cx, cy - hh, cz - hw]; c = [cx, cy + hh, cz - hw]; d = [cx, cy + hh, cz + hw]; }
    else { a = [cx, cy - hh, cz - hw]; p = [cx, cy - hh, cz + hw]; c = [cx, cy + hh, cz + hw]; d = [cx, cy + hh, cz - hw]; }
    b.quad(a, p, c, d, [nx, 0, nz], uv, col);
  }

  // ---------- scene objects / state ----------
  var S = { time: 0, tlN: [], tlE: [] };
  var cDayTop, cDayHor, cNightTop, cNightHor, cDuskTop, cDuskHor, cTop, cHor, cTmp, cAway, cPink, cSunCol, cCloud, cGrey, cWater, cTmp2;
  var TL_COL = [0x30ff70, 0xffc428, 0xff2a1a], TL_RGB = [hex(0x30ff70), hex(0xffc428), hex(0xff2a1a)];

  function glowPoints(scene, pos, col, size, order) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    var m = new THREE.ShaderMaterial({
      uniforms: { map: { value: S.glowTex || null }, size: { value: size }, scale: { value: 400 }, opacity: { value: 0 } },
      vertexShader: 'attribute vec3 color; varying vec3 vC; uniform float size; uniform float scale;' +
        'void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv;' +
        'gl_PointSize = clamp(size * scale / max(-mv.z, 0.1), 1.0, 72.0); }',
      fragmentShader: 'uniform sampler2D map; uniform float opacity; varying vec3 vC;' +
        'void main(){ float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(vC, a * opacity); }',
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    });
    var p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = order || 3;
    scene.add(p);
    S.glowMats.push(m);
    return p;
  }

  // ---------- v8 procedural meshes: layered trees, palms, cypress/mangrove, parked car, street furniture ----------
  function GAcc() { this.p = []; this.n = []; this.u = []; this.c = []; }
  GAcc.prototype.build = function () {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.u), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    g.computeBoundingSphere();
    return g;
  };
  GAcc.prototype.tri = function (a, b, c, col) {   // flat triangle with computed normal (colours per vertex: col = [ca, cb, cc])
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= l; ny /= l; nz /= l;
    var P = [a, b, c], k;
    for (k = 0; k < 3; k++) { this.p.push(P[k][0], P[k][1], P[k][2]); this.n.push(nx, ny, nz); this.u.push(P[k][0] * 0.3, P[k][2] * 0.3); var cl = col[k] || col[0]; this.c.push(cl[0], cl[1], cl[2]); }
  };
  var _ico1 = null, _ico0 = null;
  function icoArr(detail) {
    if (detail === 0) { if (!_ico0) _ico0 = new THREE.IcosahedronGeometry(1, 0).attributes.position.array; return _ico0; }
    if (!_ico1) _ico1 = new THREE.IcosahedronGeometry(1, 1).attributes.position.array; return _ico1;
  }
  function addBlob(A, cx, cy, cz, rx, ry, rz, seed, lumpy, tint, detail, lowShade) {
    var v = icoArr(detail === undefined ? 1 : detail), n = v.length, i, x, y, z, l, w, sh;
    for (i = 0; i < n; i += 3) {
      x = v[i]; y = v[i + 1]; z = v[i + 2]; l = Math.sqrt(x * x + y * y + z * z) || 1; x /= l; y /= l; z /= l;
      w = 1 + lumpy * (Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 + seed * 1.3) + Math.sin(z * 4.3 - seed) * 0.7);
      A.p.push(cx + x * rx * w, cy + y * ry * w, cz + z * rz * w);
      var ny = y + 0.35, nl = Math.sqrt(x * x + ny * ny + z * z) || 1; A.n.push(x / nl, ny / nl, z / nl);
      A.u.push(Math.atan2(z, x) * 0.64 + seed, y * 0.8 + seed * 0.37);
      sh = (lowShade === undefined ? 0.55 : lowShade) + (1 - (lowShade === undefined ? 0.55 : lowShade)) * (y * 0.5 + 0.5);
      A.c.push(tint[0] * sh, tint[1] * sh, tint[2] * sh);
    }
  }
  function addTube(A, x0, y0, z0, x1, y1, z1, r0, r1, seg, c0, c1) {
    var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, ax = dx / L, ay = dy / L, az = dz / L;
    var tx, ty, tz;
    if (Math.abs(ay) < 0.9) { tx = 0; ty = 1; tz = 0; } else { tx = 1; ty = 0; tz = 0; }
    var ux = ay * tz - az * ty, uy = az * tx - ax * tz, uz = ax * ty - ay * tx, ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    var vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux, k, a0, a1, c, s, d, e, ca, sa, cb, sb;
    function ring(a, r, ox, oy, oz) { return [ox + (ux * Math.cos(a) + vx * Math.sin(a)) * r, oy + (uy * Math.cos(a) + vy * Math.sin(a)) * r, oz + (uz * Math.cos(a) + vz * Math.sin(a)) * r]; }
    for (k = 0; k < seg; k++) {
      a0 = k / seg * 6.2832; a1 = (k + 1) / seg * 6.2832;
      var p00 = ring(a0, r0, x0, y0, z0), p10 = ring(a1, r0, x0, y0, z0), p01 = ring(a0, r1, x1, y1, z1), p11 = ring(a1, r1, x1, y1, z1);
      var n0 = [ux * Math.cos(a0) + vx * Math.sin(a0), uy * Math.cos(a0) + vy * Math.sin(a0), uz * Math.cos(a0) + vz * Math.sin(a0)], n1 = [ux * Math.cos(a1) + vx * Math.sin(a1), uy * Math.cos(a1) + vy * Math.sin(a1), uz * Math.cos(a1) + vz * Math.sin(a1)];
      var vs = [[p00, n0, c0, 0, 0], [p10, n1, c0, 1, 0], [p11, n1, c1, 1, 1], [p00, n0, c0, 0, 0], [p11, n1, c1, 1, 1], [p01, n0, c1, 0, 1]], q;
      for (q = 0; q < 6; q++) { A.p.push(vs[q][0][0], vs[q][0][1], vs[q][0][2]); A.n.push(vs[q][1][0], vs[q][1][1], vs[q][1][2]); A.u.push(vs[q][3] * 0.5, vs[q][4]); A.c.push(vs[q][2][0], vs[q][2][1], vs[q][2][2]); }
    }
  }
  function treeGeos() {
    var out = {}, A, i, k, tint = [1, 1, 1];
    // broadleaf: trunk + branches (brown) and a crown built from 9 lumpy leaf clusters
    A = new GAcc(); var bark = [0.42, 0.3, 0.2], bark2 = [0.3, 0.21, 0.14];
    addTube(A, 0, -0.05, 0, 0.04, 2.0, 0, 0.36, 0.24, 7, bark, bark2); addTube(A, 0.04, 2.0, 0, 0.1, 3.3, 0.05, 0.24, 0.16, 6, bark2, bark2);
    addTube(A, 0.05, 2.4, 0, 1.1, 3.7, 0.4, 0.13, 0.07, 5, bark2, bark2); addTube(A, 0.05, 2.5, 0, -1.0, 3.6, -0.5, 0.13, 0.07, 5, bark2, bark2); addTube(A, 0.1, 2.7, 0, 0.1, 3.9, 1.1, 0.12, 0.07, 5, bark2, bark2);
    out.trunk = A.build();
    A = new GAcc();
    var blobs = [[0.1, 4.3, 0, 1.75, 1.45, 1.7, 1], [1.35, 3.8, 0.5, 1.2, 1.0, 1.15, 2], [-1.3, 3.7, -0.4, 1.25, 1.05, 1.2, 3], [0.2, 3.7, 1.35, 1.15, 0.95, 1.1, 4], [-0.2, 3.9, -1.4, 1.2, 1.0, 1.15, 5],
      [0.35, 5.55, 0.05, 1.15, 0.95, 1.1, 6], [1.1, 4.9, -0.9, 0.9, 0.8, 0.85, 7], [-1.05, 4.8, 0.95, 0.95, 0.8, 0.9, 8], [0.1, 3.05, -0.1, 1.2, 0.7, 1.2, 9]];
    for (i = 0; i < blobs.length; i++) { var b = blobs[i], vv = 0.88 + (i % 3) * 0.08; addBlob(A, b[0], b[1], b[2], b[3], b[4], b[5], b[6], 0.2, [vv, vv + (i % 2) * 0.05, vv * 0.9], i > 5 ? 0 : 1, 0.5); }
    out.crown = A.build();
    A = new GAcc();
    var sb2 = [[0.1, 4.2, 0, 1.8, 1.5, 1.7, 1, 1], [1.2, 3.8, 0.6, 1.2, 1.0, 1.1, 2, 0], [-1.2, 3.7, -0.4, 1.2, 1.0, 1.15, 3, 0], [0.3, 5.3, 0.05, 1.1, 0.9, 1.05, 6, 0], [0, 3.1, 0, 1.3, 0.7, 1.3, 9, 0]];
    for (i = 0; i < sb2.length; i++) { var b3 = sb2[i]; addBlob(A, b3[0], b3[1], b3[2], b3[3], b3[4], b3[5], b3[6], 0.2, [0.9, 0.95, 0.85], b3[7], 0.5); }
    out.crownS = A.build();
    // cypress: buttressed trunk (flared), flat layered pads + hanging moss
    A = new GAcc();
    addTube(A, 0, -0.3, 0, 0, 3.0, 0, 0.9, 0.42, 8, bark2, bark2); addTube(A, 0, 3.0, 0, 0.1, 7.4, 0, 0.42, 0.22, 7, bark2, [0.36, 0.28, 0.2]);
    for (k = 0; k < 6; k++) { var an = k * 1.047 + 0.3; addTube(A, Math.cos(an) * 0.3, 1.1, Math.sin(an) * 0.3, Math.cos(an) * 1.3, -0.3, Math.sin(an) * 1.3, 0.2, 0.34, 4, bark2, bark2); }
    for (k = 0; k < 5; k++) { var an2 = k * 1.256 + 0.7, rd = 1.7 + (k % 2) * 0.5; addTube(A, Math.cos(an2) * rd, -0.3, Math.sin(an2) * rd, Math.cos(an2) * rd, 0.35 + (k % 3) * 0.12, Math.sin(an2) * rd, 0.13, 0.03, 4, bark, bark2); }   // cypress knees
    out.cTrunk = A.build();
    A = new GAcc();
    var pads = [[0, 7.5, 0, 2.7, 0.75, 2.7, 11], [1.5, 6.8, 0.9, 2.0, 0.6, 2.0, 12], [-1.6, 6.9, -0.8, 2.1, 0.6, 2.0, 13], [0.3, 8.2, -0.2, 1.6, 0.55, 1.6, 14]];
    for (i = 0; i < pads.length; i++) { var pd = pads[i]; addBlob(A, pd[0], pd[1], pd[2], pd[3], pd[4], pd[5], pd[6], 0.22, [0.85, 0.95, 0.8], 1, 0.5); }
    for (k = 0; k < 18; k++) {   // spanish-moss strands
      var am = k * 0.349 + (k % 3) * 0.1, rm = 1.9 + (k % 4) * 0.45, mx2 = Math.cos(am) * rm, mz2 = Math.sin(am) * rm, ml = 1.3 + (k % 5) * 0.4, mw = 0.12;
      var mc = [[0.7, 0.75, 0.65], [0.7, 0.75, 0.65], [0.45, 0.5, 0.42]];
      A.tri([mx2 - mw, 7.0 - (rm - 1.9) * 0.2, mz2], [mx2 + mw, 7.0 - (rm - 1.9) * 0.2, mz2], [mx2 + 0.05, 7.0 - ml, mz2 + 0.1], mc);
      A.tri([mx2, 7.0 - (rm - 1.9) * 0.2, mz2 - mw], [mx2, 7.0 - (rm - 1.9) * 0.2, mz2 + mw], [mx2 + 0.1, 7.0 - ml * 0.9, mz2 + 0.05], mc);
    }
    out.cCrown = A.build();
    // mangrove: arching prop roots + wide dark crown
    A = new GAcc();
    addTube(A, 0, 1.4, 0, 0, 2.4, 0, 0.4, 0.3, 6, bark2, bark2);
    for (k = 0; k < 7; k++) { var ar = k * 0.897 + 0.2, r1 = 1.5 + (k % 3) * 0.4; addTube(A, Math.cos(ar) * 0.2, 2.3, Math.sin(ar) * 0.2, Math.cos(ar) * r1 * 0.55, 2.6, Math.sin(ar) * r1 * 0.55, 0.15, 0.1, 4, bark2, bark2); addTube(A, Math.cos(ar) * r1 * 0.55, 2.6, Math.sin(ar) * r1 * 0.55, Math.cos(ar) * r1, -0.3, Math.sin(ar) * r1, 0.1, 0.07, 4, bark2, bark); }
    out.mTrunk = A.build();
    A = new GAcc();
    addBlob(A, 0, 3.4, 0, 2.6, 1.3, 2.5, 21, 0.2, [0.8, 0.92, 0.8], 1, 0.5); addBlob(A, 1.7, 3.0, 0.8, 1.6, 0.95, 1.5, 22, 0.2, [0.85, 0.95, 0.85], 0, 0.5); addBlob(A, -1.5, 3.1, -1.0, 1.7, 1.0, 1.5, 23, 0.2, [0.75, 0.9, 0.78], 0, 0.5); addBlob(A, 0.2, 4.2, -0.2, 1.5, 0.9, 1.4, 24, 0.2, [0.9, 1, 0.9], 0, 0.5);
    out.mCrown = A.build();
    return out;
  }
  function palmGeos() {
    var A = new GAcc(), i, k, brown = [0.55, 0.42, 0.3], br2 = [0.42, 0.32, 0.22], LEAN = 1.0;
    function pt(t) { return [LEAN * t * t, 7.0 * t, 0]; }
    var prev = pt(0), seg = 7;
    for (i = 1; i <= seg; i++) {
      var t = i / seg, p = pt(t), r0 = 0.36 - 0.17 * ((i - 1) / seg) + (i === 1 ? 0.12 : 0), r1 = 0.36 - 0.17 * t, cc = (i & 1) ? brown : br2;
      addTube(A, prev[0], prev[1], prev[2], p[0], p[1], p[2], r0, r1, 6, cc, (i & 1) ? br2 : brown);
      prev = p;
    }
    var top = pt(1);
    addBlob(A, top[0], top[1] + 0.05, top[2], 0.38, 0.3, 0.38, 31, 0.1, [0.45, 0.35, 0.25], 0, 0.7);
    for (k = 0; k < 3; k++) { var ca = k * 2.1 + 0.4; addBlob(A, top[0] + Math.cos(ca) * 0.3, top[1] - 0.2, top[2] + Math.sin(ca) * 0.3, 0.17, 0.17, 0.17, 32 + k, 0.1, [0.32, 0.24, 0.14], 0, 0.7); }
    var trunk = A.build();
    // frond: arched rib along +z, leaflets drooping on both sides
    var F = new GAcc(), NS = 8, L = 4.6, rib = [], s;
    for (s = 0; s <= NS; s++) { var tt = s / NS; rib.push([0, 0.35 * Math.sin(tt * 2.1) * 2.0 - 2.0 * tt * tt * tt * 1.1 + 0.1, L * tt * (1 - 0.1 * tt)]); }
    var cb = [0.55, 0.7, 0.3], ct = [1, 1, 1], cm = [0.8, 0.9, 0.5];
    for (s = 0; s < NS; s++) {
      var a = rib[s], b2 = rib[s + 1], tp = s / NS, len = 1.5 * Math.sin(Math.min(1, (tp + 0.12)) * 3.0) + 0.25, len2 = len * (s & 1 ? 1 : 0.8);
      for (k = -1; k <= 1; k += 2) {
        var lt = [a[0] + k * len2, a[1] - 0.55 * len2 - tp * 0.2, a[2] + 0.45 * len2 + 0.3], lt2 = [b2[0] + k * len2 * 0.85, b2[1] - 0.55 * len2 * 0.85 - (tp + 0.09) * 0.2, b2[2] + 0.4 * len2 + 0.2];
        F.tri(a, b2, lt, [cb, cb, ct]); if (!(s & 1)) F.tri(b2, lt2, lt, [cb, ct, ct]);
      }
      F.tri([a[0] - 0.05, a[1] + 0.02, a[2]], [a[0] + 0.05, a[1] + 0.02, a[2]], [b2[0], b2[1] + 0.02, b2[2]], [[0.45, 0.5, 0.2], [0.45, 0.5, 0.2], [0.5, 0.55, 0.25]]);
    }
    return { trunk: trunk, frond: F.build(), lean: LEAN };
  }
  // static parked car: body (tinted by instance colour) + parts (glass, wheels, lights, trim: fixed colours)
  function carGeos() {
    var B = new GAcc(), Pp = new GAcc(), W = [1, 1, 1];
    function box(A, x0, y0, z0, x1, y1, z1, c) {
      function q(a, b, c2, d, nrm) { A.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c2[0], c2[1], c2[2], a[0], a[1], a[2], c2[0], c2[1], c2[2], d[0], d[1], d[2]); for (var i = 0; i < 6; i++) { A.n.push(nrm[0], nrm[1], nrm[2]); A.c.push(c[0], c[1], c[2]); A.u.push(0, 0); } }
      q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]); q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
      q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]); q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
      q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
    }
    function quad(A, a, b, c2, d, c) {   // quad with computed normal
      var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c2[0] - a[0], vy = c2[1] - a[1], vz = c2[2] - a[2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      var pts = [a, b, c2, a, c2, d];
      for (var i = 0; i < 6; i++) { A.p.push(pts[i][0], pts[i][1], pts[i][2]); A.n.push(nx / l, ny / l, nz / l); A.c.push(c[0], c[1], c[2]); A.u.push(0, 0); }
    }
    var gl = [0.1, 0.14, 0.18], dk = [0.08, 0.08, 0.09];
    // lower body + hood + trunk (tapered at the ends)
    box(B, -0.92, 0.32, -2.2, 0.92, 0.9, 2.2, W);
    box(B, -0.88, 0.9, 0.8, 0.88, 0.98, 2.15, W); box(B, -0.88, 0.9, -2.15, 0.88, 1.0, -1.15, W);
    box(B, -0.96, 0.4, -1.6, -0.92, 0.82, 1.6, [0.85, 0.85, 0.85]); box(B, 0.92, 0.4, -1.6, 0.96, 0.82, 1.6, [0.85, 0.85, 0.85]);
    // cabin: tapered greenhouse
    var zb0 = -1.25, zb1 = 0.95, zt0 = -0.85, zt1 = 0.5, yb = 0.98, yt = 1.5, wb = 0.84, wt = 0.7;
    quad(B, [-wt, yt, zt0], [wt, yt, zt0], [wt, yt, zt1], [-wt, yt, zt1], W);                       // roof
    quad(Pp, [-wb, yb, zb1], [wb, yb, zb1], [wt, yt - 0.02, zt1], [-wt, yt - 0.02, zt1], gl);         // windshield
    quad(Pp, [wb, yb, zb0], [-wb, yb, zb0], [-wt, yt - 0.02, zt0], [wt, yt - 0.02, zt0], gl);         // rear glass
    quad(Pp, [wb, yb, zb1], [wb, yb, zb0], [wt, yt - 0.02, zt0], [wt, yt - 0.02, zt1], gl);           // side glass +x
    quad(Pp, [-wb, yb, zb0], [-wb, yb, zb1], [-wt, yt - 0.02, zt1], [-wt, yt - 0.02, zt0], gl);       // side glass -x
    box(B, wb - 0.02, yb, -0.2, wb + 0.02, yt - 0.06, -0.12, W); box(B, -wb - 0.02, yb, -0.2, -wb + 0.02, yt - 0.06, -0.12, W);   // B pillar
    // bumpers, grille, lights, plates, skirts
    box(Pp, -0.95, 0.3, 2.14, 0.95, 0.62, 2.26, dk); box(Pp, -0.95, 0.3, -2.26, 0.95, 0.62, -2.14, dk);
    box(Pp, -0.5, 0.62, 2.18, 0.5, 0.82, 2.24, [0.15, 0.15, 0.17]);
    box(Pp, -0.88, 0.7, 2.14, -0.5, 0.82, 2.22, [1, 0.94, 0.7]); box(Pp, 0.5, 0.7, 2.14, 0.88, 0.82, 2.22, [1, 0.94, 0.7]);
    box(Pp, -0.9, 0.78, -2.2, -0.45, 0.9, -2.14, [0.75, 0.08, 0.08]); box(Pp, 0.45, 0.78, -2.2, 0.9, 0.9, -2.14, [0.75, 0.08, 0.08]);
    box(Pp, -0.9, 0.24, -2.1, 0.9, 0.34, 2.1, [0.1, 0.1, 0.11]);
    // wheels (horizontal cylinders) + hubcaps
    var wp = [[0.9, 1.35], [-0.9, 1.35], [0.9, -1.35], [-0.9, -1.35]], wi, sg;
    for (wi = 0; wi < 4; wi++) {
      var wx = wp[wi][0], wz = wp[wi][1], sx = wx > 0 ? 1 : -1, r = 0.36;
      for (sg = 0; sg < 8; sg++) {
        var a0 = sg / 8 * 6.2832, a1 = (sg + 1) / 8 * 6.2832, y0 = 0.36 + Math.sin(a0) * r, z0 = wz + Math.cos(a0) * r, y1 = 0.36 + Math.sin(a1) * r, z1 = wz + Math.cos(a1) * r;
        quad(Pp, [wx - 0.14 * sx + 0.0, y0, z0], [wx + 0.14 * sx, y0, z0], [wx + 0.14 * sx, y1, z1], [wx - 0.14 * sx, y1, z1], [0.07, 0.07, 0.08]);
        Pp.tri([wx + 0.14 * sx, 0.36, wz], [wx + 0.14 * sx, y0, z0], [wx + 0.14 * sx, y1, z1], [sx > 0 ? [0.62, 0.64, 0.68] : [0.62, 0.64, 0.68]]);
      }
    }
    return { body: B.build(), parts: Pp.build() };
  }

  function lampGeo() {
    var A = new GAcc(), met = [0.2, 0.22, 0.25], met2 = [0.3, 0.32, 0.36];
    addTube(A, 0, 0, 0, 0, 0.55, 0, 0.2, 0.17, 6, met2, met2); addTube(A, 0, 0.55, 0, 0, 0.7, 0, 0.17, 0.12, 8, met2, met);
    addTube(A, 0, 0.7, 0, 0, 5.8, 0, 0.115, 0.065, 8, met, met);
    addTube(A, 0, 5.8, 0, 0.55, 6.25, 0, 0.06, 0.05, 5, met, met); addTube(A, 0.55, 6.25, 0, 1.15, 6.2, 0, 0.05, 0.05, 5, met, met);
    addBlob(A, 1.15, 6.12, 0, 0.5, 0.16, 0.26, 41, 0.05, [0.35, 0.36, 0.4], 0, 0.6);
    addTube(A, 0, 3.0, 0, 0.0, 3.35, 0, 0.14, 0.14, 8, met2, met2);   // pole collar
    return A.build();
  }
  function build(scene, camera) {
    var tex = makeWindowTextures(), i, k, B, n;
    S.glowMats = []; S.optional = [];
    cDayTop = new THREE.Color(0x2c74cf); cDayHor = new THREE.Color(0xc4def0);   // v4: humid, hazy Solara horizon
    cNightTop = new THREE.Color(0x03040c); cNightHor = new THREE.Color(0x0b1226);
    cDuskTop = new THREE.Color(0x4a3a8c); cDuskHor = new THREE.Color(0xff7838);
    cPink = new THREE.Color(0xff5aa0); cGrey = new THREE.Color(0x6f7782);
    cTop = new THREE.Color(); cHor = new THREE.Color(); cTmp = new THREE.Color(); cTmp2 = new THREE.Color();
    cAway = new THREE.Color(); cSunCol = new THREE.Color(); cCloud = new THREE.Color(); cWater = new THREE.Color();

    if (camera && camera.far < 1400) { camera.far = 1400; camera.updateProjectionMatrix(); }
    S.far = camera ? camera.far : 1200;
    S.camera = camera;
    S.glowTex = makeGlowTexture();
    S.v2 = new THREE.Vector2();
    S.camPos = new THREE.Vector3();

    scene.fog = new THREE.Fog(0xb4dcf4, 60, 520);
    scene.background = new THREE.Color(0xb4dcf4);

    // lights
    S.hemi = new THREE.HemisphereLight(0xbcd8ff, 0x5a5a48, 0.9); scene.add(S.hemi);
    S.sun = new THREE.DirectionalLight(0xfff4e0, 0.9); S.sun.position.set(100, 100, 30);
    S.sun.castShadow = true;
    S.sun.shadow.mapSize.set(2048, 2048);
    var sc0 = S.sun.shadow.camera;
    sc0.left = -40; sc0.right = 40; sc0.top = 40; sc0.bottom = -40; sc0.near = 1; sc0.far = 420;
    S.sun.shadow.bias = -0.0005;
    if ('normalBias' in S.sun.shadow) S.sun.shadow.normalBias = 0.03;
    sc0.updateProjectionMatrix();
    scene.add(S.sun); scene.add(S.sun.target);
    S.ldx = 0.3; S.ldy = 0.9; S.ldz = 0.3;

    // sky dome with gradient, sun disc/glow and drifting cloud layer
    S.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, away: { value: new THREE.Color() },
        sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, glow: { value: 1 },
        cloudCol: { value: new THREE.Color() }, cover: { value: 0.3 }, time: { value: 0 }
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vDir; uniform vec3 top; uniform vec3 hor; uniform vec3 away; uniform vec3 sunDir; uniform vec3 sunCol;' +
        'uniform float glow; uniform vec3 cloudCol; uniform float cover; uniform float time;' +
        'float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }' +
        'float noise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);' +
        ' return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }' +
        'float fbm(vec2 p){ float v = 0.0; float a = 0.5; for(int i=0;i<4;i++){ v += a*noise(p); p = p*2.03+17.1; a *= 0.5; } return v; }' +
        'void main(){ vec3 d = normalize(vDir); float h = clamp(d.y,0.0,1.0);' +
        ' vec3 sd = normalize(sunDir); float s = max(dot(d, sd),0.0);' +
        ' float az = pow(max(dot(normalize(d.xz+1e-4), normalize(sd.xz+1e-4)),0.0), 1.5);' +
        ' vec3 hh = mix(away, hor, az);' +
        ' vec3 col = mix(hh, top, pow(h,0.5));' +
        ' col += sunCol*(pow(s,6.0)*0.28 + pow(s,40.0)*0.35 + smoothstep(0.9990,0.9996,s)*2.0)*glow;' +
        ' if (d.y > 0.0) {' +
        '  vec2 uv = d.xz/(d.y+0.2)*0.8 + vec2(time*0.006, time*0.002);' +
        '  float n = fbm(uv);' +
        '  float dens = smoothstep(0.5 - cover*0.28, 0.9 - cover*0.2, n) * smoothstep(0.0,0.16,d.y);' +
        '  float n2 = fbm(uv + normalize(sd.xz+1e-4)*0.12);' +
        '  float lit = clamp(0.5 + (n - n2)*3.5, 0.0, 1.0);' +
        '  vec3 cc = mix(cloudCol*0.6, cloudCol*1.08 + sunCol*0.3*pow(s,2.0), lit);' +
        '  col = mix(col, cc, dens*0.93);' +
        ' }' +
        ' gl_FragColor = vec4(col,1.0); }',
      side: THREE.BackSide, depthWrite: false, fog: false
    });
    var R = Math.min(S.far * 0.9, 1000);
    S.skyR = R;
    S.sky = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 16), S.skyMat);
    S.sky.renderOrder = -1000; S.sky.frustumCulled = false; scene.add(S.sky);

    // moon
    S.moon = new THREE.Mesh(new THREE.SphereGeometry(R * 0.03, 12, 8), new THREE.MeshBasicMaterial({ color: 0xe8eeff, fog: false, depthWrite: false }));
    S.moon.renderOrder = -999; S.moon.frustumCulled = false; scene.add(S.moon);

    // stars
    var sp = new Float32Array(700 * 3);
    for (i = 0; i < 700; i++) {
      var th = drnd() * 6.2832, ph = Math.acos(drnd() * 0.95 + 0.05), rs = R * 0.95;
      sp[i * 3] = rs * Math.sin(ph) * Math.cos(th); sp[i * 3 + 1] = rs * Math.cos(ph); sp[i * 3 + 2] = rs * Math.sin(ph) * Math.sin(th);
    }
    var sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    S.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    S.stars = new THREE.Points(sg, S.starMat); S.stars.renderOrder = -998; S.stars.frustumCulled = false; scene.add(S.stars);

    // ---------- ground: run-length rows with holes for water + quay/mud banks, far land ----------
    var gnd = new Builder();
    var GC = { grass: hex(0x5d6b48), lawn: hex(0x5f8a3e), marsh: hex(0x4b5a2c), mud: hex(0x5a4c32), conc: hex(0x7a7870), sand: hex(0xe6d29c), wet: hex(0xc2a874), park: hex(0x5c8c42) };
    function nearWater(x, z) { return rawWater(x + 4, z) || rawWater(x - 4, z) || rawWater(x, z + 4) || rawWater(x, z - 4); }
    function gcol(x, z) {
      if (x < -340) return nearWater(x, z) ? GC.mud : GC.marsh;
      if (z < -360) return GC.conc;
      if (x >= BEACH_X) return GC.sand;
      if (x > 310) return GC.sand;
      if (z > 360) return x > 258 ? GC.park : GC.lawn;
      return GC.grass;
    }
    // v7: vertex-colour variation (patchy grass, dry/lush areas, sand ripples) - runs are split into 10 m pieces
    function gnz(x, z) { return 0.5 + 0.28 * Math.sin(x * 0.045 + Math.sin(z * 0.03) * 2) * Math.cos(z * 0.052 - x * 0.011) + 0.22 * Math.sin(x * 0.19 + z * 0.13) * Math.sin(z * 0.17 - x * 0.07); }
    function gvc(x, z, c) {
      var n = gnz(x, z), f = 0.84 + n * 0.34;
      if (c === GC.sand || c === GC.wet) {   // v8: dry dune sand -> damp -> dark wet sand toward the surf
        var tw = smooth(344, 376, x), rp = 0.025 * Math.sin(z * 0.8 + Math.sin(x * 0.3) * 2), sdn = [0.9 + rp, 0.8 + rp, 0.58 + rp], wt = [0.5, 0.42, 0.3];
        var dry = x < 340 ? 1 + 0.06 * Math.sin(z * 0.37) : 1;
        return [(sdn[0] + (wt[0] - sdn[0]) * tw) * dry * (0.96 + n * 0.08), (sdn[1] + (wt[1] - sdn[1]) * tw) * dry * (0.96 + n * 0.08), (sdn[2] + (wt[2] - sdn[2]) * tw) * (0.95 + n * 0.1)];
      }
      if (c === GC.conc) return [c[0] * (0.92 + n * 0.14), c[1] * (0.92 + n * 0.14), c[2] * (0.92 + n * 0.14)];
      return [c[0] * f * (1.04 - n * 0.08), c[1] * f, c[2] * f * (0.94 + n * 0.1)];
    }
    function gflat(x0, z0, x1, z1, c) {
      var xs = x0, xe, a, b, d, e;
      while (xs < x1 - 1e-6) {
        xe = Math.min(xs + 10, x1);
        a = gvc(xs, z1, c); b = gvc(xe, z1, c); d = gvc(xe, z0, c); e = gvc(xs, z0, c);
        gnd.quad([xs, 0, z1], [xe, 0, z1], [xe, 0, z0], [xs, 0, z0], [0, 1, 0], null, [a, b, d, e]);
        xs = xe;
      }
    }
    var GS = 2.5, GW = 450, NCx = Math.round(2 * GW / GS), prevRow = new Uint8Array(NCx), curRow = new Uint8Array(NCx), gi2, gr;
    // v8 perf: identical runs on consecutive 2.5 m rows are fused into taller quads (<= 15 m) - same look, far fewer triangles
    var openRuns = [], rowRuns = [];
    function flushRuns(all) {
      var i, k, r, nxt = [], used;
      if (all) { for (i = 0; i < openRuns.length; i++) { r = openRuns[i]; gflat(r.xs, r.z0, r.xe, r.z1, r.c); } openRuns = []; return; }
      for (i = 0; i < rowRuns.length; i++) {
        r = rowRuns[i]; used = null;
        for (k = 0; k < openRuns.length; k++) {
          var o = openRuns[k];
          if (o && o.xs === r.xs && o.xe === r.xe && o.c === r.c && r.z1 - o.z0 <= 15.01) { used = o; openRuns[k] = null; break; }
        }
        if (used) { used.z1 = r.z1; nxt.push(used); } else nxt.push({ xs: r.xs, xe: r.xe, c: r.c, z0: r.z0, z1: r.z1 });
      }
      for (k = 0; k < openRuns.length; k++) if (openRuns[k]) gflat(openRuns[k].xs, openRuns[k].z0, openRuns[k].xe, openRuns[k].z1, openRuns[k].c);
      openRuns = nxt; rowRuns = [];
    }
    function queueRun(xs, xe, c, z0, z1) { rowRuns.push({ xs: xs, xe: xe, c: c, z0: z0, z1: z1 }); }
    function bankCol(x, z) { return (x < -340) ? GC.mud : hex(0x6a6860); }
    for (gr = 0; gr < NCx; gr++) {
      var z0g = -GW + gr * GS, z1g = z0g + GS, zm = z0g + GS / 2, runX = null, runC = null;
      for (gi2 = 0; gi2 < NCx; gi2++) {
        var x0g = -GW + gi2 * GS, xm = x0g + GS / 2, wtr = rawWater(xm, zm), cg = wtr ? null : gcol(xm, zm);
        curRow[gi2] = wtr ? 1 : 0;
        if (runX !== null && (wtr || cg !== runC)) { queueRun(runX, x0g, runC, z0g, z1g); runX = null; }
        if (!wtr && runX === null) { runX = x0g; runC = cg; }
        // banks (vertical faces where land meets water)
        if (gr > 0 && curRow[gi2] !== prevRow[gi2]) {
          var nzb = curRow[gi2] ? 1 : -1, bc = bankCol(xm, zm);   // water on +z side -> face +z
          if (nzb > 0) gnd.quad([x0g + GS, 0, z0g], [x0g, 0, z0g], [x0g, -1.2, z0g], [x0g + GS, -1.2, z0g], [0, 0, 1], null, bc);
          else gnd.quad([x0g, 0, z0g], [x0g + GS, 0, z0g], [x0g + GS, -1.2, z0g], [x0g, -1.2, z0g], [0, 0, -1], null, bc);
        }
        if (gi2 > 0 && curRow[gi2] !== curRow[gi2 - 1]) {
          var bc2 = bankCol(xm, zm);
          if (curRow[gi2]) gnd.quad([x0g, 0, z1g], [x0g, 0, z0g], [x0g, -1.2, z0g], [x0g, -1.2, z1g], [1, 0, 0], null, bc2);
          else gnd.quad([x0g, 0, z0g], [x0g, 0, z1g], [x0g, -1.2, z1g], [x0g, -1.2, z0g], [-1, 0, 0], null, bc2);
        }
      }
      if (runX !== null) queueRun(runX, GW, runC, z0g, z1g);
      flushRuns(false);
      var tmpRow = prevRow; prevRow = curRow; curRow = tmpRow;
    }
    flushRuns(true);
    // far land beyond the map (the ocean, port sea and the swamp river stay open)
    gnd.flat(-3000, -3000, -GW, 3000, -0.08, GC.marsh);
    gnd.flat(-GW, GW, SHORE_X, 3000, -0.08, GC.grass);
    gnd.flat(-GW, -3000, -345, -GW, -0.08, GC.grass);
    S.groundMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    addTiled(scene, gnd, S.groundMat, { recv: true, name: "ground" });

    // ---------- water: one shader plane (waves, fresnel sky reflection, sun glint) + shore foam ribbons ----------
    var fogU = (THREE.UniformsLib && THREE.UniformsLib.fog) ? THREE.UniformsLib.fog : {};
    S.waterMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([fogU, {
        time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0xffffff) },
        skyTop: { value: new THREE.Color(0x2c74cf) }, skyHor: { value: new THREE.Color(0xb4dcf4) }, deep: { value: new THREE.Color(0x0e5d86) },
        night: { value: 0 }, rain: { value: 0 }, neon: { value: new THREE.Color(0x000000) }
      }]),
      vertexShader: 'varying vec3 vW;\n#include <fog_pars_vertex>\nvoid main(){ vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz;' +
        ' vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
      fragmentShader: 'uniform float time; uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 skyTop; uniform vec3 skyHor; uniform vec3 deep;' +
        'uniform float night; uniform float rain; uniform vec3 neon; varying vec3 vW;\n#include <fog_pars_fragment>\n' +
        'vec2 wv(vec2 p, vec2 d, float f, float s, float a){ float ph = dot(p,d)*f + time*s; return d*(cos(ph)*a*f); }' +
        'void main(){ vec2 p = vW.xz; float dist = length(cameraPosition.xz - p); float fade = 1.0/(1.0 + dist*0.012);' +
        ' vec2 g = wv(p, vec2(0.8,0.6), 0.21, 1.3, 0.38) + wv(p, vec2(-0.5,0.866), 0.37, 1.9, 0.2) + wv(p, vec2(0.95,-0.31), 0.73, 2.6, 0.09)' +
        '  + wv(p, vec2(-0.2,-0.98), 1.31, 3.4, 0.045) + wv(p, vec2(0.6,-0.8), 2.3, 4.6, 0.02);' +
        ' g *= fade * (1.0 + rain*0.9);' +
        ' vec3 n = normalize(vec3(-g.x, 1.0, -g.y)); vec3 v = normalize(cameraPosition - vW);' +
        ' float fr = 0.04 + 0.96*pow(1.0 - max(dot(n,v),0.0), 5.0);' +
        ' vec3 r = reflect(-v, n); vec3 sky = mix(skyHor, skyTop, clamp(r.y*1.6,0.0,1.0));' +
        ' vec3 sd = normalize(sunDir); float rs = max(dot(r, sd), 0.0);' +
        ' float sp = pow(rs, 260.0)*7.0 + pow(rs, 24.0)*0.35;' +
        ' vec3 base = deep * (0.5 + 0.5*max(dot(n, sd),0.0));' +
        ' float lum = dot(skyHor, vec3(0.33)); float shl = (vW.x > 300.0) ? (1.0 - smoothstep(380.0, 480.0, vW.x)) : 0.0; float swm = step(vW.x, -340.0);' +
        ' base = mix(base, vec3(0.1,0.66,0.62)*(0.35+0.65*lum)*(0.6+0.4*max(dot(n,sd),0.0)), shl*0.8);' +
        ' base = mix(base, vec3(0.1,0.2,0.1)*(0.25+0.9*lum), swm*0.85);' +
        ' vec3 col = mix(base, sky, fr*0.9*(1.0 - swm*0.55)) + sunCol*sp*(1.0 - rain*0.85);' +
        ' float cau = sin(p.x*1.7 + time*0.9 + sin(p.y*1.3)) * sin(p.y*1.9 - time*0.7 + sin(p.x*1.1)); col += vec3(1.0,1.0,0.9) * pow(max(cau,0.0), 3.0) * shl * 0.22 * lum;' +
        ' float dw = smoothstep(0.35, 0.7, sin(p.x*0.9 + sin(p.y*0.7)*2.0)*sin(p.y*0.8 - sin(p.x*0.5)*2.0)); col = mix(col, vec3(0.22,0.4,0.12)*(0.3+0.7*lum), dw*swm*0.7);' +
        ' float sh = sin(p.x*0.11 + time*0.6)*sin(p.y*0.13 - time*0.5); col += neon * night * fr * (0.6 + 0.4*sh);' +
        ' gl_FragColor = vec4(col, 1.0);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n#include <fog_fragment>\n}',
      fog: true
    });
    var wpl = new THREE.PlaneGeometry(7000, 7000); wpl.rotateX(-Math.PI / 2);
    var water = new THREE.Mesh(wpl, S.waterMat); water.position.y = WATER_Y; water.frustumCulled = false; water.renderOrder = -10; scene.add(water);

    var fp = [], fe = [], FY = WATER_Y + 0.03;
    function foamQ(ax, az, bx, bz, cx, cz, dx, dz) {   // a,b on the shore line (e=0); c,d inside the water (e=1)
      fp.push(ax, FY, az, bx, FY, bz, cx, FY, cz, ax, FY, az, cx, FY, cz, dx, FY, dz); fe.push(0, 0, 1, 0, 1, 1);
    }
    var wr, Rw, xa, xb, za, zb, st2;
    for (wr = 0; wr < waterRects.length; wr++) {
      Rw = waterRects[wr]; xa = Math.max(Rw.x0, -GW); xb = Math.min(Rw.x1, GW); za = Math.max(Rw.z0, -GW); zb = Math.min(Rw.z1, GW);
      var Wd = Rw.w || 4;
      for (st2 = za; st2 < zb - 0.01; st2 += GS) {
        var zq = Math.min(st2 + GS, zb), zmq = (st2 + zq) / 2;
        if (Rw.x0 > -GW && !rawWater(xa - 1, zmq)) foamQ(xa, st2, xa, zq, xa + Wd, zq, xa + Wd, st2);
        if (Rw.x1 < GW && !rawWater(xb + 1, zmq)) foamQ(xb, zq, xb, st2, xb - Wd, st2, xb - Wd, zq);
      }
      for (st2 = xa; st2 < xb - 0.01; st2 += GS) {
        var xq = Math.min(st2 + GS, xb), xmq = (st2 + xq) / 2;
        if (Rw.z0 > -GW && !rawWater(xmq, za - 1)) foamQ(xq, za, st2, za, st2, za + Wd, xq, za + Wd);
        if (Rw.z1 < GW && !rawWater(xmq, zb + 1)) foamQ(st2, zb, xq, zb, xq, zb - Wd, st2, zb - Wd);
      }
    }
    for (wr = 0; wr < waterCircles.length; wr++) {
      var Cw = waterCircles[wr], NSg = 28;
      for (st2 = 0; st2 < NSg; st2++) {
        var a0 = st2 / NSg * 6.28319, a1 = (st2 + 1) / NSg * 6.28319, am = (a0 + a1) / 2;
        if (rawWater(Cw.x + Math.cos(am) * (Cw.r + 1.5), Cw.z + Math.sin(am) * (Cw.r + 1.5))) continue;
        var ri = Math.max(1, Cw.r - 3);
        foamQ(Cw.x + Math.cos(a0) * Cw.r, Cw.z + Math.sin(a0) * Cw.r, Cw.x + Math.cos(a1) * Cw.r, Cw.z + Math.sin(a1) * Cw.r,
          Cw.x + Math.cos(a1) * ri, Cw.z + Math.sin(a1) * ri, Cw.x + Math.cos(a0) * ri, Cw.z + Math.sin(a0) * ri);
      }
    }
    var fgm = new THREE.BufferGeometry();
    fgm.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fp), 3));
    fgm.setAttribute('edge', new THREE.BufferAttribute(new Float32Array(fe), 1));
    S.foamMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([fogU, { time: { value: 0 }, lum: { value: 1 }, shallow: { value: new THREE.Color(0x40d0c8) } }]),
      vertexShader: 'attribute float edge; varying float vE; varying vec2 vP;\n#include <fog_pars_vertex>\nvoid main(){ vE = edge; vec4 wp = modelMatrix*vec4(position,1.0); vP = wp.xz;' +
        ' vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
      fragmentShader: 'uniform float time; uniform float lum; uniform vec3 shallow; varying float vE; varying vec2 vP;\n#include <fog_pars_fragment>\n' +
        'void main(){ float n = sin(vP.x*0.35 + vP.y*0.27 + time*0.7)*0.5 + 0.5; float n2 = sin(vP.x*1.7 - vP.y*1.3 + time*1.1)*0.5+0.5;' +
        ' float band = smoothstep(0.72, 1.0, sin(vE*9.0 - time*1.6 + n*2.5)*0.5 + 0.5) * (1.0 - vE) * (0.6 + 0.4*n2);' +
        ' float edge = 1.0 - smoothstep(0.0, 0.2, vE + (n - 0.5)*0.12);' +
        ' float foam = clamp(band*0.85 + edge, 0.0, 1.0);' +
        ' vec3 col = mix(shallow, vec3(1.0), foam) * lum; float a = (1.0 - vE)*0.42 + foam*0.55;' +
        ' gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n#include <fog_fragment>\n}',
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide
    });
    S.foam = new THREE.Mesh(fgm, S.foamMat); S.foam.renderOrder = 1; S.foam.frustumCulled = false; scene.add(S.foam);

    // ---------- base (roads, sidewalk slabs, park, promenade, boardwalk) and markings ----------
    var base = new Builder(), mark = new Builder(); base.wuv = true;
    var cRoad = hex(0x2b2b2f), cSw = hex(0x9b9b98), cPark = hex(0x3f7d3a);
    var cY = hex(0xe6c229), cW = hex(0xe8e8e8), cPath = hex(0xc9b98a);
    var cDirt = hex(0x7a6246), cProm = hex(0xe4b9a8), cBoard = hex(0x9a7550), cQuay = hex(0x8d8a82);
    function wBox(x0, z0, x1, z1) {
      var i2, R2;
      for (i2 = 0; i2 < waterRects.length; i2++) { R2 = waterRects[i2]; if (x0 < R2.x1 && x1 > R2.x0 && z0 < R2.z1 && z1 > R2.z0) return true; }
      for (i2 = 0; i2 < waterCircles.length; i2++) { R2 = waterCircles[i2]; if (x0 < R2.x + R2.r && x1 > R2.x - R2.r && z0 < R2.z + R2.r && z1 > R2.z - R2.r) return true; }
      return false;
    }
    function flatW(b, x0, z0, x1, z1, y, col) {   // flat with water cut out (bridges/decks stay)
      if (!wBox(x0, z0, x1, z1)) { b.flat(x0, z0, x1, z1, y, col); return; }
      for (var zz0 = z0; zz0 < z1 - 1e-6; zz0 += 2) {
        var zz1 = Math.min(zz0 + 2, z1), zmm = (zz0 + zz1) / 2, run = null, xx0;
        for (xx0 = x0; xx0 < x1 - 1e-6; xx0 += 2) {
          var xx1 = Math.min(xx0 + 2, x1);
          if (!isWater((xx0 + xx1) / 2, zmm)) { if (run === null) run = xx0; }
          else if (run !== null) { b.flat(run, zz0, xx0, zz1, y, col); run = null; }
        }
        if (run !== null) b.flat(run, zz0, x1, zz1, y, col);
      }
    }
    for (i = 0; i < XL.length; i++) flatW(base, XL[i] - RH, NS_Z0, XL[i] + RH, NS_Z1, 0.05, cRoad);   // north-south roads
    for (i = 0; i < ZL.length; i++) flatW(base, EW_X0, ZL[i] - RH, EW_X1, ZL[i] + RH, 0.05, cRoad);   // east-west roads
    // local roads (swamp dirt road, Palm Grove street, port road)
    for (i = 0; i < localRoads.length; i++) {
      var LR = localRoads[i], hw2 = LR.hw, lcol = LR.kind === 'dirt' ? cDirt : cRoad;
      for (k = 0; k < LR.pl.length - 1; k++) {
        var pa = LR.pl[k], pb = LR.pl[k + 1];
        flatW(base, Math.min(pa.x, pb.x) - hw2, Math.min(pa.z, pb.z) - hw2, Math.max(pa.x, pb.x) + hw2, Math.max(pa.z, pb.z) + hw2, 0.045, lcol);
        if (LR.kind !== 'dirt') {   // center dashes
          var sl2 = Math.abs(pb.x - pa.x) + Math.abs(pb.z - pa.z), dxs = (pb.x - pa.x) / sl2, dzs = (pb.z - pa.z) / sl2;
          for (var dd = 14; dd < sl2 - 14; dd += 9) {
            var mx2 = pa.x + dxs * dd, mz2 = pa.z + dzs * dd;
            if (isWater(mx2, mz2) && !deckAt(mx2, mz2)) continue;
            mark.flat(mx2 - (dzs ? 0.12 : 2), mz2 - (dzs ? 2 : 0.12), mx2 + (dzs ? 0.12 : 2), mz2 + (dzs ? 2 : 0.12), 0.1, LR.kind === 'port' ? cY : cW);
          }
        }
      }
    }
    var swb = new Builder(), lawnB = new Builder(), cLawn = hex(0x5f8f3e); swb.wuv = true; lawnB.wuv = true;
    for (i = 0; i < blocks.length; i++) {
      B = blocks[i];
      flatW(B.park ? base : swb, B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF, 0.06, B.park ? cPark : cSw);
      if (B.type === 'suburb' && !B.park && !wBox(B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF)) flatW(lawnB, B.cx - 33.5, B.cz - 33.5, B.cx + 33.5, B.cz + 33.5, 0.064, cLawn);
      if (B.park) {
        mark.flat(B.cx - 2.5, B.cz - HALF, B.cx + 2.5, B.cz + HALF, 0.09, cPath);
        mark.flat(B.cx - HALF, B.cz - 2.5, B.cx + HALF, B.cz + 2.5, 0.09, cPath);
      }
    }
    var cGrout = hex(0x7e7e7b), tt;
    for (i = 0; i < blocks.length; i++) {
      B = blocks[i]; if (B.park || wBox(B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF)) continue;
      for (tt = -HALF + 1; tt < HALF; tt += 3) {
        mark.flat(B.cx + tt - 0.03, B.cz - HALF, B.cx + tt + 0.03, B.cz - HALF + 6, 0.075, cGrout);
        mark.flat(B.cx + tt - 0.03, B.cz + HALF - 6, B.cx + tt + 0.03, B.cz + HALF, 0.075, cGrout);
        mark.flat(B.cx - HALF, B.cz + tt - 0.03, B.cx - HALF + 6, B.cz + tt + 0.03, 0.075, cGrout);
        mark.flat(B.cx + HALF - 6, B.cz + tt - 0.03, B.cx + HALF, B.cz + tt + 0.03, 0.075, cGrout);
      }
    }
    // Neon Beach: hotel-side sidewalk segments, pink promenade, wooden boardwalk, quays
    var VSEG = [[-340, -260], [-240, -160], [-140, -60], [-40, 40], [60, 140], [160, 240], [260, 340]];
    for (i = 0; i < VSEG.length; i++) base.flat(260, VSEG[i][0], 290, VSEG[i][1], 0.06, cSw);
    base.flat(310, -360, 318, 445, 0.06, cProm);
    for (tt = -360; tt < 445; tt += 2.4) mark.flat(310, tt, 318, tt + 0.08, 0.075, hex(0xc99a8a));
    base.flat(318, -360, 326, 445, 0.09, cBoard);
    for (tt = -360; tt < 445; tt += 0.9) mark.flat(318, tt, 326, tt + 0.06, 0.1, hex(0x6a4a30));
    // v8.6 airfield on the quiet sand strip: runway x 360..376 (z -122..66, collider-free), apron + 2 parking stalls; vehicle.js parks the planes at world.airport.spots
    (function () {
      var cA = hex(0x3b3b40), cAp = hex(0x4a4a4e), ax0 = 360, ax1 = 376, az0 = -122, az1 = 66, kk, zz;
      mark.flat(ax0, az0, ax1, az1, 0.112, cA); mark.flat(347, -96, ax0, -56, 0.108, cAp);
      mark.flat(ax0 + 0.5, az0, ax0 + 0.9, az1, 0.116, cW); mark.flat(ax1 - 0.9, az0, ax1 - 0.5, az1, 0.116, cW);
      for (zz = az0 + 14; zz < az1 - 20; zz += 14) mark.flat(367.75, zz, 368.25, zz + 7, 0.116, cW);
      for (kk = 0; kk < 7; kk++) { mark.flat(ax0 + 1.2 + kk * 2.1, az0 + 2, ax0 + 2 + kk * 2.1, az0 + 10, 0.116, cW); mark.flat(ax0 + 1.2 + kk * 2.1, az1 - 10, ax0 + 2 + kk * 2.1, az1 - 2, 0.116, cW); }
      for (kk = 0; kk < 4; kk++) { mark.flat(349, -96 + kk * 13 - 0.1, ax0, -96 + kk * 13 + 0.1, 0.115, cY); }
      mark.flat(349, -90.1, ax0 + 8, -89.9, 0.115, cY); mark.flat(349, -77.1, ax0 + 8, -76.9, 0.115, cY); mark.flat(349, -63.1, ax0 + 8, -62.9, 0.115, cY);
      world.airport = { runway: { x0: ax0, x1: ax1, z0: az0, z1: az1, cx: (ax0 + ax1) / 2, cz: (az0 + az1) / 2, yaw: 0 }, spots: [{ x: 354, z: -90, yaw: Math.PI / 2 }, { x: 354, z: -77, yaw: Math.PI / 2 }], jetSpot: { x: 353, z: -63, yaw: Math.PI / 2 } };
    })();
    base.flat(260, 360, 310, 368, 0.06, cSw);
    base.flat(300, -368, SHORE_X, -360, 0.06, cQuay);
    flatW(base, -345, -425, 300, -411, 0.06, cQuay);
    flatW(base, 255, -425, 300, -360, 0.055, cQuay);
    // gas station forecourts
    for (i = 0; i < stations.length; i++) { var Qs = stations[i].Q; mark.flat(Qs.x0, Qs.z0, Qs.x1, Qs.z1, 0.068, hex(0xa3a39d)); }

    // lane markings
    var a, b, c;
    function nearAny(arr, v, d) { for (var q = 0; q < arr.length; q++) if (Math.abs(v - arr[q]) < d) return true; return false; }
    for (i = 0; i < XL.length; i++) {
      for (a = NS_Z0 + 2; a < NS_Z1 - 6; a += 10) if (!nearAny(ZL, a, 13) && !nearAny(ZL, a + 4, 13)) mark.flat(XL[i] - 0.15, a, XL[i] + 0.15, a + 4, 0.1, cY);
      for (b = -1; b <= 1; b += 2) mark.flat(XL[i] + b * (RH - 0.6) - 0.08, NS_Z0, XL[i] + b * (RH - 0.6) + 0.08, NS_Z1, 0.095, cW);
    }
    for (i = 0; i < ZL.length; i++) {
      for (a = EW_X0 + 2; a < EW_X1 - 6; a += 10) if (!nearAny(XL, a, 13) && !nearAny(XL, a + 4, 13)) mark.flat(a, ZL[i] - 0.15, a + 4, ZL[i] + 0.15, 0.1, cY);
      for (b = -1; b <= 1; b += 2) mark.flat(EW_X0, ZL[i] + b * (RH - 0.6) - 0.08, EW_X1, ZL[i] + b * (RH - 0.6) + 0.08, 0.095, cW);
    }
    // crosswalks + stop lines at intersections
    for (i = 0; i < XL.length; i++) for (k = 0; k < ZL.length; k++) {
      var ix = XL[i], iz = ZL[k];
      for (c = -RH + 1.2; c <= RH - 1; c += 1.8) {
        if (k > 0) mark.flat(ix + c - 0.45, iz - RH - 4.5, ix + c + 0.45, iz - RH - 1.5, 0.11, cW);
        if (k < ZL.length - 1) mark.flat(ix + c - 0.45, iz + RH + 1.5, ix + c + 0.45, iz + RH + 4.5, 0.11, cW);
        if (i < XL.length - 1) mark.flat(ix + RH + 1.5, iz + c - 0.45, ix + RH + 4.5, iz + c + 0.45, 0.11, cW);
        if (i > 0) mark.flat(ix - RH - 4.5, iz + c - 0.45, ix - RH - 1.5, iz + c + 0.45, 0.11, cW);
      }
      if (k > 0) mark.flat(ix + 0.5, iz - RH - 6.2, ix + RH - 0.6, iz - RH - 5.6, 0.11, cW);
      if (k < ZL.length - 1) mark.flat(ix - RH + 0.6, iz + RH + 5.6, ix - 0.5, iz + RH + 6.2, 0.11, cW);
    }
    // v8: gutters, painted lane arrows, drains, tree pits
    function upQuad(b, p0, p1, p2, p3, y, col) {   // flat quad with guaranteed upward winding
      var cr = (p1[1] - p0[1]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[1] - p0[1]);
      if (cr > 0) b.quad([p0[0], y, p0[1]], [p1[0], y, p1[1]], [p2[0], y, p2[1]], [p3[0], y, p3[1]], [0, 1, 0], null, col);
      else b.quad([p3[0], y, p3[1]], [p2[0], y, p2[1]], [p1[0], y, p1[1]], [p0[0], y, p0[1]], [0, 1, 0], null, col);
    }
    function arrow(x, z, dx, dz) {   // straight-ahead lane arrow pointing along (dx,dz)
      var px = -dz, pz = dx, y = 0.112;
      function P2(a, w) { return [x + dx * a + px * w, z + dz * a + pz * w]; }
      upQuad(mark, P2(-1.8, -0.17), P2(0.7, -0.17), P2(0.7, 0.17), P2(-1.8, 0.17), y, cW);
      var h0 = P2(0.7, -0.62), h1 = P2(0.7, 0.62), h2 = P2(1.9, 0);
      var cr = (h1[1] - h0[1]) * (h2[0] - h0[0]) - (h1[0] - h0[0]) * (h2[1] - h0[1]);
      if (cr > 0) mark.tri([h0[0], y, h0[1]], [h1[0], y, h1[1]], [h2[0], y, h2[1]], [0, 1, 0], cW); else mark.tri([h2[0], y, h2[1]], [h1[0], y, h1[1]], [h0[0], y, h0[1]], [0, 1, 0], cW);
    }
    var cGut = [0.15, 0.15, 0.16], cDrain = [0.06, 0.06, 0.07];
    for (i = 0; i < XL.length; i++) for (k = 0; k < ZL.length; k++) {
      var ax = XL[i], az = ZL[k];
      if (k > 0) arrow(ax - 5, az - RH - 12, 0, 1);                      // heading +z on the west half
      if (k < ZL.length - 1) arrow(ax + 5, az + RH + 12, 0, -1);        // heading -z on the east half
      if (i > 0) arrow(ax - RH - 12, az + 5, 1, 0);                      // heading +x on the north half
      if (i < XL.length - 1 && ax < 290) arrow(ax + RH + 12, az - 5, -1, 0);
    }
    for (i = 0; i < blocks.length; i++) {
      B = blocks[i]; if (B.park || wBox(B.cx - HALF, B.cz - HALF, B.cx + HALF, B.cz + HALF)) continue;
      mark.flat(B.cx - HALF, B.cz - HALF - 0.6, B.cx + HALF, B.cz - HALF, 0.082, cGut); mark.flat(B.cx - HALF, B.cz + HALF, B.cx + HALF, B.cz + HALF + 0.6, 0.082, cGut);
      mark.flat(B.cx - HALF - 0.6, B.cz - HALF, B.cx - HALF, B.cz + HALF, 0.082, cGut); mark.flat(B.cx + HALF, B.cz - HALF, B.cx + HALF + 0.6, B.cz + HALF, 0.082, cGut);
      for (tt = -28; tt <= 28; tt += 28) {   // storm drains
        mark.flat(B.cx + tt - 0.5, B.cz - HALF - 0.55, B.cx + tt + 0.5, B.cz - HALF - 0.05, 0.088, cDrain); mark.flat(B.cx + tt - 0.5, B.cz + HALF + 0.05, B.cx + tt + 0.5, B.cz + HALF + 0.55, 0.088, cDrain);
      }
    }
    for (i = 0; i < trees.length; i++) { if (!trees[i].street) continue; var Tp = trees[i]; mark.flat(Tp.x - 0.75, Tp.z - 0.75, Tp.x + 0.75, Tp.z + 0.75, 0.079, hex(0x3a2c20)); }
    S.baseMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, map: makeGrainTexture() });
    addTiled(scene, base, S.baseMat, { recv: true, name: "base" });
    S.swMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, map: makePaveTexture(), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    addTiled(scene, swb, S.swMat, { recv: true, name: "sidewalk" });
    S.lawnMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, map: S.baseMat.map, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    addTiled(scene, lawnB, S.lawnMat, { recv: true, name: "lawn" });
    var markMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    addTiled(scene, mark, markMat, { recv: true, name: "marks", far: 400 });

    // road wear overlay (tire tracks, stains, cracks)
    var wearTex = makeWearTexture();
    var nsL = NS_Z1 - NS_Z0, ewL = EW_X1 - EW_X0;
    if (wearTex) {
      var wb = new Builder(), wy = 0.072;
      for (i = 0; i < XL.length; i++) wb.quad([XL[i] - RH, wy, NS_Z1], [XL[i] + RH, wy, NS_Z1], [XL[i] + RH, wy, NS_Z0], [XL[i] - RH, wy, NS_Z0], [0, 1, 0],
        [[0, nsL / 40], [1, nsL / 40], [1, 0], [0, 0]], [1, 1, 1]);
      for (i = 0; i < ZL.length; i++) wb.quad([EW_X0, wy, ZL[i] + RH], [EW_X1, wy, ZL[i] + RH], [EW_X1, wy, ZL[i] - RH], [EW_X0, wy, ZL[i] - RH], [0, 1, 0],
        [[0, 0], [0, ewL / 40], [1, ewL / 40], [1, 0]], [1, 1, 1]);
      var wearMesh = new THREE.Mesh(wb.build(), new THREE.MeshLambertMaterial({ map: wearTex, vertexColors: THREE.VertexColors, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      wearMesh.receiveShadow = true; wearMesh.renderOrder = 1; scene.add(wearMesh); S.optional.push(wearMesh); wearMesh.userData.hiOnly = true;
    }
    // faked wet/glossy asphalt: black additive Phong layer so only the specular highlight shows
    (function () {
      var gb = new Builder(), gy = 0.074;
      for (i = 0; i < XL.length; i++) gb.quad([XL[i] - RH, gy, NS_Z1], [XL[i] + RH, gy, NS_Z1], [XL[i] + RH, gy, NS_Z0], [XL[i] - RH, gy, NS_Z0], [0, 1, 0], null, [0, 0, 0]);
      for (i = 0; i < ZL.length; i++) gb.quad([EW_X0, gy, ZL[i] + RH], [EW_X1, gy, ZL[i] + RH], [EW_X1, gy, ZL[i] - RH], [EW_X0, gy, ZL[i] - RH], [0, 1, 0], null, [0, 0, 0]);
      S.glossMat = new THREE.MeshPhongMaterial({ color: 0x000000, specular: 0x222222, shininess: 38, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      var gm = new THREE.Mesh(gb.build(), S.glossMat); gm.renderOrder = 2; scene.add(gm); S.optional.push(gm); gm.userData.hiOnly = true;
    })();

    // ---------- buildings: facades, shops, awnings, rooftops (one merged mesh) ----------
    var bb = new Builder(), sb = new Builder(), shb = new Builder(), signCount = 0;
    var GLASS = [[1, 0.78, 0.45], [1, 0.62, 0.8], [0.6, 0.9, 1], [0.8, 1, 0.65], [1, 0.9, 0.7]];
    sb.du = 0.5; sb.dv = 0.02;
    var glowP = [], glowC = [], airP = [], airC = [];
    function glowAt(x, y, z, hexc, f) { var cc = hex(hexc); glowP.push(x, y, z); glowC.push(cc[0] * f, cc[1] * f, cc[2] * f); }
    var PASTEL = [0xe9b8a6, 0xf2d6b0, 0xa8d0d4, 0xe6a1b0, 0xcfe0c0, 0xd9c2e6];
    var AWN = [0xd9304f, 0x1f8a70, 0xe8a33d, 0x2a6fba, 0xf0e8d8, 0xe0559a];
    var SHOP = [0x3a3530, 0x4a4038, 0x2c3846, 0x5a2f35, 0x30403a];
    var NEON = [0xff3fa4, 0x00e5ff, 0xffe14a, 0x5dff9a, 0xff7a3c];
    var cStripeN = [];
    for (i = 0; i < NEON.length; i++) cStripeN.push(hex(NEON[i]));
    // v8: face-local helpers (a = world coordinate along the face axis, d = distance out of the wall plane)
    var ib = new Builder(), rfb = new Builder(), nmb = new Builder(), gtb = new Builder(), aob = new Builder(), zb = new Builder(), det = new Builder(), cafes = [];
    function fxz(fc, L, a, d) { if (fc === 0) return [a, L.z1 + d]; if (fc === 1) return [a, L.z0 - d]; if (fc === 2) return [L.x1 + d, a]; return [L.x0 - d, a]; }
    function fbox(B, fc, L, a0, a1, y0, y1, d0, d1, c) {
      var p = fxz(fc, L, a0, d0), q = fxz(fc, L, a1, d1);
      B.box(Math.min(p[0], q[0]), y0, Math.min(p[1], q[1]), Math.max(p[0], q[0]), y1, Math.max(p[1], q[1]), c, false);
    }
    function fquad(B, fc, L, a0, a1, y0, y1, d, uv, c) {
      var p = fxz(fc, L, (a0 + a1) / 2, d);
      signQuad(B, p[0], (y0 + y1) / 2, p[1], Math.abs(a1 - a0), y1 - y0, fc === 2 ? 1 : (fc === 3 ? -1 : 0), fc === 0 ? 1 : (fc === 1 ? -1 : 0), uv, c);
    }
    function fawn(fc, L, a0, a1, y0, y1, d0, d1, c) {   // sloped awning panel (double sided material)
      var p0 = fxz(fc, L, a0, d0), p1 = fxz(fc, L, a1, d0), p2 = fxz(fc, L, a1, d1), p3 = fxz(fc, L, a0, d1), nx = fc === 2 ? 0.45 : (fc === 3 ? -0.45 : 0), nz = fc === 0 ? 0.45 : (fc === 1 ? -0.45 : 0);
      zb.quad([p0[0], y1, p0[1]], [p1[0], y1, p1[1]], [p2[0], y0, p2[1]], [p3[0], y0, p3[1]], [nx, 0.89, nz], null, c);
    }
    var STONEC = [0xb5714f, 0xc9a97a, 0xa3866a, 0x9a5a44, 0xd4c3a0, 0x8c7b6a, 0xb08060], MODC = [0xd8d8d4, 0xc4ccd2, 0xe2dccd, 0xa8b4be, 0xcfd6cf], BASEC = [0xcfc6b4, 0x8a4a3a, 0x394a5a, 0x2f3b36, 0xd8c8a8, 0x6a5a4a, 0x4a4038, 0xb89a7a];
    var NSHOP = SHOPNAMES.length;
    for (i = 0; i < lots.length; i++) {
      var Lt = lots[i], col = hex(Lt.col), cc, style, tower = Lt.h > 50, sr = drnd();
      style = tower ? 'tower' : (Lt.h <= 32 && sr < 0.38 ? 'deco' : (sr < 0.66 ? 'stone' : 'modern'));
      if (style === 'deco') col = hex(PASTEL[Math.floor(drnd() * PASTEL.length)]);
      else if (style === 'stone') col = hex(STONEC[Math.floor(drnd() * STONEC.length)]);
      else if (style === 'modern') col = hex(MODC[Math.floor(drnd() * MODC.length)]);
      var f1 = dr(0.92, 1.06);
      cc = [col[0] * f1, col[1] * dr(0.95, 1.05), col[2] * dr(0.95, 1.05)];
      var wx = Lt.x1 - Lt.x0, wz = Lt.z1 - Lt.z0, mx = (Lt.x0 + Lt.x1) / 2, mz = (Lt.z0 + Lt.z1) / 2;
      (tower ? gtb : bb).box(Lt.x0, 0, Lt.z0, Lt.x1, Lt.h, Lt.z1, tower ? [col[0] * 0.95, col[1] * 1.0, col[2] * 1.05] : cc, tower ? 16 : 28);
      // shopfront band (stone / brick / dark panel) + cornice + parapet
      var shop = hex(BASEC[Math.floor(drnd() * BASEC.length)]);
      bb.box(Lt.x0 - 0.1, 0, Lt.z0 - 0.1, Lt.x1 + 0.1, 3.4, Lt.z1 + 0.1, shop, false);
      var dark = mulc(cc, 0.68), lite = [Math.min(1, cc[0] * 1.18 + 0.05), Math.min(1, cc[1] * 1.18 + 0.05), Math.min(1, cc[2] * 1.18 + 0.05)];
      var cro = style === 'stone' ? 0.55 : (style === 'deco' ? 0.4 : 0.28);
      bb.box(Lt.x0 - 0.12, Lt.h - 0.95, Lt.z0 - 0.12, Lt.x1 + 0.12, Lt.h - 0.6, Lt.z1 + 0.12, lite, false);
      bb.box(Lt.x0 - cro * 0.6, Lt.h - 0.6, Lt.z0 - cro * 0.6, Lt.x1 + cro * 0.6, Lt.h - 0.15, Lt.z1 + cro * 0.6, dark, false);
      bb.box(Lt.x0 - cro, Lt.h - 0.15, Lt.z0 - cro, Lt.x1 + cro, Lt.h + 0.1, Lt.z1 + cro, lite, false);
      bb.box(Lt.x0 - 0.1, 3.4, Lt.z0 - 0.1, Lt.x1 + 0.1, 3.52, Lt.z1 + 0.1, lite, false);             // string course above the shopfront
      bb.box(Lt.x0 - 0.18, 3.52, Lt.z0 - 0.18, Lt.x1 + 0.18, 3.62, Lt.z1 + 0.18, dark, false);
      var pw = 0.35, ph = 0.9;
      bb.box(Lt.x0, Lt.h + 0.1, Lt.z0, Lt.x1, Lt.h + ph, Lt.z0 + pw, dark, false);
      bb.box(Lt.x0, Lt.h + 0.1, Lt.z1 - pw, Lt.x1, Lt.h + ph, Lt.z1, dark, false);
      bb.box(Lt.x0, Lt.h + 0.1, Lt.z0 + pw, Lt.x0 + pw, Lt.h + ph, Lt.z1 - pw, dark, false);
      bb.box(Lt.x1 - pw, Lt.h + 0.1, Lt.z0 + pw, Lt.x1, Lt.h + ph, Lt.z1 - pw, dark, false);
      bb.box(Lt.x0 - 0.1, Lt.h + ph, Lt.z0 - 0.1, Lt.x1 + 0.1, Lt.h + ph + 0.12, Lt.z1 + 0.1, lite, false);   // parapet coping
      // outward faces
      var faces = [];
      if (Lt.z1 >= Lt.cz + 30) faces.push(0);     // +z
      if (Lt.z0 <= Lt.cz - 30) faces.push(1);     // -z
      if (Lt.x1 >= Lt.cx + 30) faces.push(2);     // +x
      if (Lt.x0 <= Lt.cx - 30) faces.push(3);     // -x
      var fi, fc, nAw, aw, ac, alen, ctr, aA, aB, nbay, kk, kf, nfl = Math.floor((Lt.h - 1) / 3.5);
      for (fi = 0; fi < faces.length; fi++) {
        fc = faces[fi];
        alen = (fc < 2) ? wx : wz; ctr = (fc < 2) ? mx : mz;
        aA = ctr - alen / 2; aB = ctr + alen / 2;
        nbay = Math.floor(alen / 3.5);
        var bayStart = (fc === 0) ? Lt.x0 : (fc === 1) ? Lt.x1 : (fc === 2) ? Lt.z1 : Lt.z0, bsg = (fc === 0 || fc === 3) ? 1 : -1;
        // ground-contact shadow on the pavement
        var ap0 = fxz(fc, Lt, aA, 0), ap1 = fxz(fc, Lt, aB, 0), ap2 = fxz(fc, Lt, aB, 2.2), ap3 = fxz(fc, Lt, aA, 2.2);
        aob.quad([ap0[0], 0.078, ap0[1]], [ap1[0], 0.078, ap1[1]], [ap2[0], 0.078, ap2[1]], [ap3[0], 0.078, ap3[1]], [0, 1, 0], [[0, 1], [1, 1], [1, 0], [0, 0]], [1, 1, 1]);
        if (!tower) {
          // sill bands (aligned with the window texture), pilasters, lintels
          for (kf = 1; kf < nfl; kf++) {
            fbox(bb, fc, Lt, aA, aB, kf * 3.5 + 0.3, kf * 3.5 + 0.47, 0, 0.13, lite);
            if (style === 'stone') fbox(bb, fc, Lt, aA, aB, kf * 3.5 + 2.9, kf * 3.5 + 3.04, 0, 0.1, dark);
          }
          var pStep = style === 'stone' ? 4 : (style === 'deco' ? 2 : 6);
          for (kk = 0; kk <= nbay; kk += pStep) {
            var pa = bayStart + bsg * kk * 3.5;
            if (pa < aA - 0.01 || pa > aB + 0.01) continue;
            var pa0 = Math.max(aA, pa - 0.22), pa1 = Math.min(aB, pa + 0.22);
            fbox(bb, fc, Lt, pa0, pa1, 3.52, Lt.h - 0.15, 0, style === 'modern' ? 0.1 : 0.2, lite);
          }
          // balconies (aligned to bays) on mid-rise residential-looking floors
          if (Lt.h < 44 && style !== 'deco' || (style === 'deco' && drnd() < 0.5)) for (kf = 1; kf < Math.min(nfl, 7); kf++) for (kk = 1; kk < nbay - 1; kk++) {
            if (drnd() > 0.045) continue;
            var bc = bayStart + bsg * (kk + 0.5) * 3.5, y0b = kf * 3.5 + 0.12, rc = mulc(cc, 0.55);
            fbox(bb, fc, Lt, bc - 1.4, bc + 1.4, y0b, y0b + 0.17, 0, 1.15, lite);
            fbox(bb, fc, Lt, bc - 1.4, bc + 1.4, y0b + 1.05, y0b + 1.12, 1.07, 1.15, rc);
            fbox(bb, fc, Lt, bc - 1.4, bc - 1.33, y0b + 0.17, y0b + 1.05, 1.07, 1.15, rc);
            fbox(bb, fc, Lt, bc + 1.33, bc + 1.4, y0b + 0.17, y0b + 1.05, 1.07, 1.15, rc);
            fbox(bb, fc, Lt, bc - 0.45, bc - 0.38, y0b + 0.17, y0b + 1.05, 1.07, 1.15, rc);
            fbox(bb, fc, Lt, bc + 0.38, bc + 0.45, y0b + 0.17, y0b + 1.05, 1.07, 1.15, rc);
            fbox(bb, fc, Lt, bc - 1.4, bc - 1.33, y0b + 0.17, y0b + 1.05, 0, 1.15, rc);
            fbox(bb, fc, Lt, bc + 1.33, bc + 1.4, y0b + 0.17, y0b + 1.05, 0, 1.15, rc);
            if (drnd() < 0.5) { var pcol = drnd() < 0.5 ? [0.2, 0.5, 0.2] : [0.9, 0.4, 0.5]; fbox(det, fc, Lt, bc - 1.2, bc - 0.3, y0b + 0.17, y0b + 0.5, 0.15, 0.55, pcol); }
          }
        } else {
          for (kf = 1; kf < 4; kf++) fbox(bb, fc, Lt, aA, aB, kf * 4.2 + 0.3, kf * 4.2 + 0.36, 0, 0.1, [0.85, 0.88, 0.92]);
        }
        // shop spans: striped awning, framed windows over fake interiors, door, shop-name sign
        nAw = Math.max(1, Math.floor(alen / 7));
        for (aw = 0; aw < nAw; aw++) {
          ac = hex(AWN[Math.floor(drnd() * AWN.length)]);
          var seg = alen / nAw, sa0 = aA + aw * seg + 0.6, sa1 = sa0 + seg - 1.2, sw = sa1 - sa0, gcol = mulc(GLASS[Math.floor(drnd() * GLASS.length)], 0.62 + drnd() * 0.3);
          var wallD = 0.1;
          if (drnd() < 0.5) { var gp = fxz(fc, Lt, (sa0 + sa1) / 2, 0.9); glowP.push(gp[0], 1.6, gp[1]); glowC.push(gcol[0] * 0.3, gcol[1] * 0.3, gcol[2] * 0.3); }
          // striped awning
          var ast = 0.95, sx0, awc;
          for (sx0 = sa0, kk = 0; sx0 < sa1 - 0.01; sx0 += ast, kk++) {
            awc = (kk & 1) ? [Math.min(1, ac[0] * 0.35 + 0.6), Math.min(1, ac[1] * 0.35 + 0.6), Math.min(1, ac[2] * 0.35 + 0.6)] : ac;
            fawn(fc, Lt, sx0, Math.min(sa1, sx0 + ast), 2.85, 3.45, wallD, wallD + 1.3, awc);
          }
          fquad(zb, fc, Lt, sa0, sa1, 2.78, 2.9, wallD + 1.31, null, mulc(ac, 0.75));   // valance
          if (aw === 0 && !tower && drnd() < 0.3) { var cp0 = fxz(fc, Lt, sa0 + sw * 0.5, 3.4); cafes.push({ x: cp0[0], z: cp0[1], c: Math.floor(drnd() * 6) }); }
          // door on the first span, windows otherwise
          var w0 = sa0 + 0.25, w1 = sa1 - 0.25;
          if (aw === 0 || (nAw > 2 && aw === nAw - 1 && drnd() < 0.5)) {
            var dc = (aw === 0 ? w0 + 0.75 : w1 - 0.75), dcol = hex([0x2a2a2e, 0x6a3e26, 0x24404a, 0x4a2430][Math.floor(drnd() * 4)]);
            fquad(bb, fc, Lt, dc - 0.7, dc + 0.7, 0, 2.55, wallD + 0.05, null, mulc(shop, 0.55));           // door frame
            fquad(bb, fc, Lt, dc - 0.58, dc + 0.58, 0.08, 2.47, wallD + 0.1, null, dcol);             // leaf
            fquad(shb, fc, Lt, dc - 0.46, dc + 0.46, 0.7, 2.35, wallD + 0.12, null, [gcol[0] * 0.7, gcol[1] * 0.7, gcol[2] * 0.7]);   // lit door glass
            fquad(bb, fc, Lt, dc + 0.34, dc + 0.46, 0.95, 1.25, wallD + 0.13, null, [0.85, 0.85, 0.8]);   // handle bar
            fbox(bb, fc, Lt, dc - 0.85, dc + 0.85, 0, 0.1, wallD, wallD + 0.65, [0.62, 0.6, 0.57]);          // step
            if (aw === 0) w0 = dc + 0.95; else w1 = dc - 0.95;
          }
          if (w1 - w0 > 1.0) {
            var np = Math.max(1, Math.round((w1 - w0) / 1.9)), pwid = (w1 - w0) / np, icell = Math.floor(drnd() * 4);
            fquad(bb, fc, Lt, w0 - 0.18, w1 + 0.18, 0, 0.55, wallD + 0.07, null, mulc(shop, 0.8));          // stall-riser
            fbox(bb, fc, Lt, w0 - 0.18, w1 + 0.18, 0.55, 0.64, wallD, wallD + 0.26, lite);                   // window sill
            fquad(bb, fc, Lt, w0 - 0.18, w1 + 0.18, 2.62, 2.88, wallD + 0.09, null, mulc(shop, 0.7));          // transom beam
            for (kk = 0; kk <= np; kk++) {
              var mxa = w0 + kk * pwid, mw = (kk === 0 || kk === np) ? 0.16 : 0.05;
              fquad(bb, fc, Lt, mxa - mw, mxa + mw, 0.64, 2.62, wallD + 0.08, null, [0.17, 0.18, 0.2]);
            }
            for (kk = 0; kk < np; kk++) {
              var pa0b = w0 + kk * pwid + 0.04, pa1b = w0 + (kk + 1) * pwid - 0.04;
              fquad(ib, fc, Lt, pa0b, pa1b, 0.64, 2.62, wallD + 0.03, intCell((icell + kk) & 3), [1, 1, 1]);
              fquad(rfb, fc, Lt, pa0b, pa1b, 0.64, 2.62, wallD + 0.13, [[0, 0.1 * (kk & 1)], [1, 0.1 * (kk & 1)], [1, 0.9 + 0.1 * (kk & 1)], [0, 0.9 + 0.1 * (kk & 1)]], [1, 1, 1]);
            }
          }
          // shop name sign above the awning
          if (sw > 2.2 && drnd() < 0.92) {
            var sn2 = Math.floor(drnd() * NSHOP), sgw = Math.min(5.8, sw * 0.92);
            fquad(nmb, fc, Lt, (sa0 + sa1) / 2 - sgw / 2, (sa0 + sa1) / 2 + sgw / 2, 3.68, 3.68 + sgw / 4 + 0.05, wallD + 0.12, shopCell(sn2), [1, 1, 1]);
            fquad(bb, fc, Lt, (sa0 + sa1) / 2 - sgw / 2 - 0.08, (sa0 + sa1) / 2 + sgw / 2 + 0.08, 3.62, 3.68 + sgw / 4 + 0.11, wallD + 0.08, null, [0.14, 0.14, 0.16]);
            if (drnd() < 0.6) { var gp2 = fxz(fc, Lt, (sa0 + sa1) / 2, 1.0); glowP.push(gp2[0], 4.1, gp2[1]); glowC.push(0.5, 0.42, 0.3); }
          }
        }
      }
      // facade sign panel (neon atlas), above the shop-name band
      for (var sn = 0; sn < 2; sn++) if (faces.length && drnd() < (sn ? 0.35 : 0.7) && signCount < 120) {
        fc = faces[Math.floor(drnd() * faces.length)];
        var cell = Math.floor(drnd() * RAND_SIGNS), sw2 = Math.min(7, ((fc < 2) ? wx : wz) * 0.7), sy = Math.min(Lt.h - 1.8, sn ? 8.2 : 6.2);
        if (sy < 5.4) continue;
        if (sn) sw2 *= 0.6;
        var sxn = 0, szn = 0, spx = mx, spz = mz;
        if (fc === 0) { szn = 1; spz = Lt.z1 + 0.22; } else if (fc === 1) { szn = -1; spz = Lt.z0 - 0.22; }
        else if (fc === 2) { sxn = 1; spx = Lt.x1 + 0.22; } else { sxn = -1; spx = Lt.x0 - 0.22; }
        signQuad(sb, spx, sy, spz, sw2, 1.9, sxn, szn, cellUV(cell), [1, 1, 1]);
        glowAt(spx + sxn * 0.7, sy, spz + szn * 0.7, SIGNS[cell][3], 0.8);
        signCount++;
      }
      // roof billboard
      if (faces.length && Lt.h < 42 && Lt.h > 10 && drnd() < 0.3) {
        fc = faces[Math.floor(drnd() * faces.length)];
        var bc2 = Math.floor(drnd() * RAND_SIGNS), bw = Math.min(11, ((fc < 2) ? wx : wz) * 0.7), by = Lt.h + ph + 3.6;
        var bnx = 0, bnz = 0, bpx = mx, bpz = mz, off = 0.9;
        if (fc === 0) { bnz = 1; bpz = Lt.z1 - off; } else if (fc === 1) { bnz = -1; bpz = Lt.z0 + off; }
        else if (fc === 2) { bnx = 1; bpx = Lt.x1 - off; } else { bnx = -1; bpx = Lt.x0 + off; }
        signQuad(sb, bpx, by, bpz, bw, 4.2, bnx, bnz, cellUV(bc2), [1, 1, 1]);
        signQuad(sb, bpx - bnx * 0.12, by, bpz - bnz * 0.12, bw, 4.2, -bnx, -bnz, cellUV(bc2), [0.18, 0.18, 0.2]);
        var pdx = bnz !== 0 ? bw * 0.35 : 0, pdz = bnx !== 0 ? bw * 0.35 : 0;
        bb.box(bpx - pdx - 0.15, Lt.h + ph, bpz - pdz - 0.15, bpx - pdx + 0.15, by - 1.6, bpz - pdz + 0.15, hex(0x40444a), false);
        bb.box(bpx + pdx - 0.15, Lt.h + ph, bpz + pdz - 0.15, bpx + pdx + 0.15, by - 1.6, bpz + pdz + 0.15, hex(0x40444a), false);
        glowAt(bpx + bnx * 1.2, by, bpz + bnz * 1.2, SIGNS[bc2][3], 1.0);
      }
      // art-deco neon stripe near the top
      if (style === 'deco' || drnd() < 0.2) {
        var nc0 = cStripeN[Math.floor(drnd() * cStripeN.length)], sy2 = Lt.h - 1.4;
        sb.box(Lt.x0 - 0.18, sy2, Lt.z0 - 0.18, Lt.x1 + 0.18, sy2 + 0.22, Lt.z1 + 0.18, nc0, false);
        glowAt(mx, sy2, Lt.z1 + 1.2, NEON[cStripeN.indexOf(nc0)], 0.5);
      }
      // setbacks + rooftop gear
      if (Lt.h > 45) {
        var hx = wx * 0.3, hz = wz * 0.3, th = Lt.h * 0.22;
        (tower ? gtb : bb).box(mx - hx - 3, Lt.h, mz - hz - 3, mx + hx + 3, Lt.h + th * 0.45, mz + hz + 3, [col[0] * 0.95, col[1], col[2] * 1.05], 16);
        (tower ? gtb : bb).box(mx - hx, Lt.h + th * 0.45, mz - hz, mx + hx, Lt.h + th, mz + hz, [col[0] * 0.95, col[1], col[2] * 1.05], 16);
        bb.box(mx - hx - 3.2, Lt.h + th * 0.45 - 0.2, mz - hz - 3.2, mx + hx + 3.2, Lt.h + th * 0.45, mz + hz + 3.2, lite, false);
        bb.box(mx - hx - 0.2, Lt.h + th, mz - hz - 0.2, mx + hx + 0.2, Lt.h + th + 0.4, mz + hz + 0.2, lite, false);
        bb.box(mx - 0.3, Lt.h + th, mz - 0.3, mx + 0.3, Lt.h + th + 8, mz + 0.3, hex(0x888888), false);
        bb.box(mx - 0.9, Lt.h + th + 0.4, mz - 0.9, mx + 0.9, Lt.h + th + 2.2, mz + 0.9, hex(0x70747a), false);
        var ledc = NEON[Math.floor(drnd() * NEON.length)];
        sb.box(mx - hx - 0.1, Lt.h + th - 0.5, mz - hz - 0.1, mx + hx + 0.1, Lt.h + th - 0.32, mz + hz + 0.1, hex(ledc), false);
        airP.push(mx, Lt.h + th + 8.4, mz); airC.push(1, 0.1, 0.08);
      } else {
        if (Lt.h > 26 && drnd() < 0.55) {
          var tw = 5 + drnd() * 3;
          bb.box(Lt.x0 + 5, Lt.h, Lt.z0 + 5, Lt.x1 - 5, Lt.h + tw, Lt.z1 - 5, mulc(cc, 0.95), 28);
        }
        if (Lt.h > 14) {
          bb.box(Lt.x0 + 2, Lt.h, Lt.z0 + 2, Lt.x0 + 4.2, Lt.h + 1.6, Lt.z0 + 4.8, hex(0x6c7076), false);                   // AC unit
          bb.box(Lt.x0 + 2.1, Lt.h + 1.6, Lt.z0 + 2.1, Lt.x0 + 4.1, Lt.h + 1.7, Lt.z0 + 4.7, hex(0x4a4d52), false);
          bb.box(Lt.x0 + 3, Lt.h, Lt.z1 - 6.5, Lt.x0 + 5.8, Lt.h + 2.3, Lt.z1 - 4, hex(0x8a8c90), false);      // stair hatch
          bb.box(Lt.x0 + 2.9, Lt.h + 2.3, Lt.z1 - 6.6, Lt.x0 + 5.9, Lt.h + 2.45, Lt.z1 - 3.9, hex(0x55585e), false);
          bb.cyl(Lt.x0 + 9, Lt.h, Lt.z1 - 3, 0.4, 1.1, 8, hex(0x9a9ca0)); bb.cyl(Lt.x0 + 11, Lt.h, Lt.z1 - 3, 0.3, 0.8, 8, hex(0x8a8c90));
          bb.cyl(Lt.x0 + 9, Lt.h + 1.1, Lt.z1 - 3, 0.42, 0.12, 8, hex(0x6a6c70));
          if (drnd() < 0.6) { bb.box(Lt.x0 + 5, Lt.h, Lt.z0 + 2, Lt.x0 + 7, Lt.h + 1.3, Lt.z0 + 4, hex(0x7b7f86), false); bb.cyl(Lt.x0 + 6, Lt.h + 1.3, Lt.z0 + 3, 0.7, 0.2, 8, hex(0x5a5d62)); }
          if (drnd() < 0.5) {   // water tank on legs
            var tx = Lt.x1 - 3.5, tz = Lt.z1 - 3.5;
            bb.box(tx - 1.2, Lt.h, tz - 1.2, tx - 0.9, Lt.h + 1.4, tz - 0.9, hex(0x4a3a2a), false);
            bb.box(tx + 0.9, Lt.h, tz - 1.2, tx + 1.2, Lt.h + 1.4, tz - 0.9, hex(0x4a3a2a), false);
            bb.box(tx - 1.2, Lt.h, tz + 0.9, tx - 0.9, Lt.h + 1.4, tz + 1.2, hex(0x4a3a2a), false);
            bb.box(tx + 0.9, Lt.h, tz + 0.9, tx + 1.2, Lt.h + 1.4, tz + 1.2, hex(0x4a3a2a), false);
            bb.cyl(tx, Lt.h + 1.4, tz, 1.4, 2.2, 10, hex(0x8a6a4a));
            bb.cyl(tx, Lt.h + 3.6, tz, 1.5, 0.8, 10, hex(0x5a4a3a), 0);
          }
          if (drnd() < 0.5) {   // antenna
            var ax = Lt.x1 - 3, az = Lt.z0 + 3;
            bb.box(ax - 0.08, Lt.h, az - 0.08, ax + 0.08, Lt.h + 7, az + 0.08, hex(0x9a9a9a), false);
            bb.box(ax - 0.9, Lt.h + 5.5, az - 0.05, ax + 0.9, Lt.h + 5.65, az + 0.05, hex(0x9a9a9a), false);
          }
        }
      }
    }
    // ---------- v4 zone architecture (merged into bb / sb / shb + neon, zone-decor, detail and pool builders) ----------
    var nb = new Builder(), poolB = new Builder();
    var cWhite = hex(0xf4f1ea), cDarkG = hex(0x3a3d42), cWoodZ = hex(0x8a6440);
    var zi, H, nc, hc;
    function awningX(fx, sx, za, zb2, col) {   // sloped awning on a facade facing +-x
      var ao = 1.4, y0 = 2.85, y1 = 3.45;
      if (sx > 0) { zb.quad([fx + ao, y0, zb2], [fx + ao, y0, za], [fx, y1, za], [fx, y1, zb2], [0.87, 0.5, 0], null, col); }
      else { zb.quad([fx - ao, y0, za], [fx - ao, y0, zb2], [fx, y1, zb2], [fx, y1, za], [-0.87, 0.5, 0], null, col); }
    }
    function gableRoof(x0, x1, z0, z1, h, rise, col) {   // ridge along x
      var rz = (z0 + z1) / 2, ry = h + rise, ox0 = x0 - 0.5, ox1 = x1 + 0.5, oz0 = z0 - 0.6, oz1 = z1 + 0.6, yl = h - 0.25;
      bb.quad([ox0, yl, oz1], [ox1, yl, oz1], [ox1, ry, rz], [ox0, ry, rz], [0, 0.8, 0.6], null, col);
      bb.quad([ox1, yl, oz0], [ox0, yl, oz0], [ox0, ry, rz], [ox1, ry, rz], [0, 0.8, -0.6], null, col);
      bb.quad([ox0, ry, rz], [ox1, ry, rz], [ox1, yl, oz1], [ox0, yl, oz1], [0, -1, 0], null, mulc(col, 0.5));
      bb.quad([ox1, ry, rz], [ox0, ry, rz], [ox0, yl, oz0], [ox1, yl, oz0], [0, -1, 0], null, mulc(col, 0.5));
      var wc = mulc(col, 0.9);
      bb.tri([x1, h, z1], [x1, h, z0], [x1, ry - 0.1, rz], [1, 0, 0], wc);
      bb.tri([x0, h, z0], [x0, h, z1], [x0, ry - 0.1, rz], [-1, 0, 0], wc);
    }

    function gableRoofZ(x0, x1, z0, z1, h, rise, col) {   // ridge along z
      var rx = (x0 + x1) / 2, ry = h + rise, ox0 = x0 - 0.5, ox1 = x1 + 0.5, oz0 = z0 - 0.5, oz1 = z1 + 0.5, yl = h - 0.2;
      bb.quad([ox1, yl, oz1], [ox1, yl, oz0], [rx, ry, oz0], [rx, ry, oz1], [0.8, 0.6, 0], null, col);
      bb.quad([ox0, yl, oz0], [ox0, yl, oz1], [rx, ry, oz1], [rx, ry, oz0], [-0.8, 0.6, 0], null, col);
      bb.tri([x0, h, z1], [x1, h, z1], [rx, ry - 0.1, z1], [0, 0, 1], mulc(col, 0.9));
      bb.tri([x1, h, z0], [x0, h, z0], [rx, ry - 0.1, z0], [0, 0, -1], mulc(col, 0.9));
    }

    // Neon Beach art-deco hotels: pastel bodies, rounded corner towers, eyebrow ledges, neon trim, name signs
    for (zi = 0; zi < hotels.length; zi++) {
      H = hotels[zi]; hc = hex(H.col); nc = hex(H.neon);
      var hx0 = H.x0, hx1 = H.x1, hz0 = H.z0, hz1 = H.z1, hh = H.h, RR = 3, zc = H.zc;
      if (H.face > 0) {
        bb.box(hx0, 0, hz0, hx1 - RR, hh, hz1, hc, 18);
        bb.box(hx1 - RR, 0, hz0 + RR, hx1, hh, hz1 - RR, hc, 18);
        bb.cyl(hx1 - RR, 0, hz0 + RR, RR, hh + 1.6, 12, mulc(hc, 1.03));
        bb.cyl(hx1 - RR, 0, hz1 - RR, RR, hh + 1.6, 12, mulc(hc, 1.03));
        bb.box(hx0 - 0.2, hh - 0.5, hz0 - 0.2, hx1 - RR, hh + 0.4, hz1 + 0.2, cWhite, false);
        for (var fy = 3.6; fy < hh - 1.5; fy += 3.3) bb.box(hx1, fy, hz0 + RR, hx1 + 0.55, fy + 0.14, hz1 - RR, cWhite, false);
        // neon trim: top band, ground-floor band, corner rings, vertical fin edge
        nb.box(hx1 + 0.02, hh - 0.9, hz0 + RR, hx1 + 0.14, hh - 0.7, hz1 - RR, nc, false);
        nb.box(hx1 + 0.02, 3.35, hz0 + RR, hx1 + 0.14, 3.5, hz1 - RR, nc, false);
        nb.cyl(hx1 - RR, hh - 0.9, hz0 + RR, RR + 0.06, 0.2, 12, nc, RR + 0.06);
        nb.cyl(hx1 - RR, hh - 0.9, hz1 - RR, RR + 0.06, 0.2, 12, nc, RR + 0.06);
        nb.cyl(hx1 - RR, hh + 1.45, hz0 + RR, RR + 0.04, 0.15, 12, nc, RR + 0.04);
        nb.cyl(hx1 - RR, hh + 1.45, hz1 - RR, RR + 0.04, 0.15, 12, nc, RR + 0.04);
        var finZ = hz0 + RR + 2;
        bb.box(hx1, 4, finZ - 0.3, hx1 + 1.6, hh + 3.5, finZ + 0.3, cWhite, false);
        nb.box(hx1 + 1.6, 4, finZ - 0.1, hx1 + 1.72, hh + 3.5, finZ + 0.1, nc, false);
        // parapet sign with the hotel name
        bb.box(hx1 - 1.1, hh, zc - 6.5, hx1 - 0.6, hh + 3, zc + 6.5, cWhite, false);
        signQuad(sb, hx1 - 0.45, hh + 1.5, zc, 12, 2.6, 1, 0, cellUV(H.sign), [1, 1, 1]);
        glowAt(hx1 + 1.4, hh + 1.5, zc, SIGNS[H.sign][3], 1.1);
        glowAt(hx1 + 1.2, hh - 0.8, zc - 6, H.neon, 0.7); glowAt(hx1 + 1.2, hh - 0.8, zc + 6, H.neon, 0.7);
        glowAt(hx1 + 2.2, hh * 0.6, finZ, H.neon, 0.8);
        // lobby glass + awning
        var gcH = GLASS[Math.floor(drnd() * GLASS.length)];
        signQuad(shb, hx1 + 0.16, 1.6, zc, Math.min(14, hz1 - hz0 - 2 * RR - 2), 2.3, 1, 0, null, gcH);
        glowP.push(hx1 + 1, 1.6, zc); glowC.push(gcH[0] * 0.35, gcH[1] * 0.35, gcH[2] * 0.35);
        awningX(hx1 + 0.1, 1, zc - 5, zc + 5, hex(AWN[Math.floor(drnd() * AWN.length)]));
        if (H.shop) {
          signQuad(sb, hx1 + 0.24, 4.4, zc, 8, 1.8, 1, 0, cellUV(H.shop.sign), [1, 1, 1]);
          glowAt(hx1 + 1.0, 4.4, zc, SIGNS[H.shop.sign][3], 0.9);
        }
        if (H.apartment) {   // Luna's apartment door: canopy + warm lamps
          zb.box(hx1, 3.0, zc - 2, hx1 + 2.6, 3.2, zc + 2, hex(0x2a6fba), false);
          zb.box(hx1 + 2.45, 0, zc - 1.9, hx1 + 2.6, 3.0, zc - 1.75, cWhite, false); zb.box(hx1 + 2.45, 0, zc + 1.75, hx1 + 2.6, 3.0, zc + 1.9, cWhite, false);
          glowAt(hx1 + 2.3, 2.8, zc - 1.8, 0xffd890, 0.9); glowAt(hx1 + 2.3, 2.8, zc + 1.8, 0xffd890, 0.9);
        }
      } else {   // north resorts, front faces -z
        bb.box(hx0, 0, hz0 + RR, hx1, hh, hz1, hc, 18);
        bb.box(hx0 + RR, 0, hz0, hx1 - RR, hh, hz0 + RR, hc, 18);
        bb.cyl(hx0 + RR, 0, hz0 + RR, RR, hh + 2, 12, mulc(hc, 1.03));
        bb.cyl(hx1 - RR, 0, hz0 + RR, RR, hh + 2, 12, mulc(hc, 1.03));
        for (var fy2 = 3.6; fy2 < hh - 1.5; fy2 += 3.3) bb.box(hx0 + RR, fy2, hz0 - 0.55, hx1 - RR, fy2 + 0.14, hz0, cWhite, false);
        nb.box(hx0 + RR, hh - 0.9, hz0 - 0.14, hx1 - RR, hh - 0.7, hz0 - 0.02, nc, false);
        nb.box(hx0 + RR, 3.35, hz0 - 0.14, hx1 - RR, 3.5, hz0 - 0.02, nc, false);
        nb.cyl(hx0 + RR, hh + 1.8, hz0 + RR, RR + 0.04, 0.2, 12, nc, RR + 0.04);
        nb.cyl(hx1 - RR, hh + 1.8, hz0 + RR, RR + 0.04, 0.2, 12, nc, RR + 0.04);
        var xcR = (hx0 + hx1) / 2;
        bb.box(xcR - 8, hh, hz0 + 0.6, xcR + 8, hh + 3.4, hz0 + 1.1, cWhite, false);
        signQuad(sb, xcR, hh + 1.7, hz0 + 0.45, 14, 3, 0, -1, cellUV(H.sign), [1, 1, 1]);
        glowAt(xcR, hh + 1.7, hz0 - 1.2, SIGNS[H.sign][3], 1.2);
        signQuad(shb, xcR, 1.6, hz0 - 0.16, 16, 2.3, 0, -1, null, GLASS[0]);
      }
    }

    // quadrant storefronts (24/7, Ammu-Swarm, Threads)
    for (zi = 0; zi < shopLots.length; zi++) {
      var SL = shopLots[zi], D = SL.def, sxs = SL.sx, fxs = sxs > 0 ? SL.x1 : SL.x0, scol = D.type === 'gun' ? hex(0x4a4f55) : (D.type === 'clothes' ? hex(0xe8d0e0) : hex(0xe6e2d6));
      bb.box(SL.x0, 0, SL.z0, SL.x1, SL.h, SL.z1, scol, 22);
      bb.box(SL.x0 - 0.25, SL.h - 0.6, SL.z0 - 0.25, SL.x1 + 0.25, SL.h, SL.z1 + 0.25, mulc(scol, 0.6), false);
      bb.box(Math.min(fxs, fxs - sxs * 0.3), 0, SL.z0, Math.max(fxs, fxs - sxs * 0.3) + 0.02, 3.6, SL.z1, D.type === 'gun' ? hex(0x2a2a2e) : hex(0x30343a), false);
      var gcs = D.type === 'gun' ? [1, 0.55, 0.45] : GLASS[zi % GLASS.length];
      signQuad(shb, fxs + sxs * 0.16, 1.6, SL.zc, 16, 2.4, sxs, 0, null, gcs);
      signQuad(sb, fxs + sxs * 0.24, 4.5, SL.zc, 11, 2.2, sxs, 0, cellUV(D.sign), [1, 1, 1]);
      glowAt(fxs + sxs * 1.2, 4.5, SL.zc, SIGNS[D.sign][3], 1.0);
      glowP.push(fxs + sxs * 1.2, 1.6, SL.zc); glowC.push(gcs[0] * 0.4, gcs[1] * 0.4, gcs[2] * 0.4);
      awningX(fxs + sxs * 0.1, sxs, SL.zc - 9, SL.zc - 1.5, hex(AWN[zi % AWN.length]));
      awningX(fxs + sxs * 0.1, sxs, SL.zc + 1.5, SL.zc + 9, hex(AWN[zi % AWN.length]));
      zb.box(Math.min(fxs, fxs + sxs * 0.08), 0, SL.zc - 0.9, Math.max(fxs, fxs + sxs * 0.08), 2.4, SL.zc + 0.9, hex(0x1a1a1e), false);   // door
    }

    // gas stations: kiosk, canopy with lit underside, pumps, price pylon
    for (zi = 0; zi < stations.length; zi++) {
      var ST = stations[zi], K = ST.K, gsx = ST.sx, kfx = gsx > 0 ? K.x1 : K.x0;
      bb.box(K.x0, 0, K.z0, K.x1, 4.2, K.z1, hex(0xeeeeee), false);
      bb.box(K.x0 - 0.2, 3.6, K.z0 - 0.2, K.x1 + 0.2, 4.4, K.z1 + 0.2, hex(0x1f4aa0), false);
      signQuad(shb, kfx + gsx * 0.14, 1.5, ST.kzc, Math.abs(K.z1 - K.z0) - 2, 2.2, gsx, 0, null, [0.85, 1, 0.9]);
      signQuad(sb, kfx + gsx * 0.24, 3.95, ST.kzc, 6, 0.7, gsx, 0, cellUV(ST.def.sign), [1, 1, 1]);
      var cx0c = ST.ccx - 7.5, cx1c = ST.ccx + 7.5, cz0c = ST.ccz - 9.5, cz1c = ST.ccz + 9.5;
      zb.box(cx0c, 5, cz0c, cx1c, 5.7, cz1c, hex(0xf2f2f2), false);
      nb.box(cx0c - 0.05, 5.2, cz0c - 0.05, cx1c + 0.05, 5.5, cz1c + 0.05, hex(0xff4a3a), false);
      shb.quad([cx0c + 0.5, 4.97, cz0c + 0.5], [cx1c - 0.5, 4.97, cz0c + 0.5], [cx1c - 0.5, 4.97, cz1c - 0.5], [cx0c + 0.5, 4.97, cz1c - 0.5], [0, -1, 0], null, [1, 0.97, 0.9]);
      for (var ppx = -1; ppx <= 1; ppx += 2) for (var ppz = -1; ppz <= 1; ppz += 2) zb.box(ST.ccx + ppx * 6 - 0.25, 0, ST.ccz + ppz * 8 - 0.25, ST.ccx + ppx * 6 + 0.25, 5, ST.ccz + ppz * 8 + 0.25, hex(0xd8d8d8), false);
      for (var pmi = -1; pmi <= 1; pmi += 2) {
        var pzc = ST.ccz + pmi * 4.5;
        zb.box(ST.ccx - 0.9, 0, pzc - 2, ST.ccx + 0.9, 0.2, pzc + 2, hex(0xb0b0aa), false);
        zb.box(ST.ccx - 0.5, 0.2, pzc - 1.3, ST.ccx + 0.5, 1.6, pzc + 1.3, hex(0xd03a2a), false);
        nb.box(ST.ccx - 0.52, 1.0, pzc - 0.5, ST.ccx + 0.52, 1.4, pzc + 0.5, hex(0x7df9ff), false);
        glowAt(ST.ccx, 4.6, pzc, 0xfff4e0, 1.0);
      }
      glowAt(ST.ccx - 5, 4.6, ST.ccz, 0xfff4e0, 0.8); glowAt(ST.ccx + 5, 4.6, ST.ccz, 0xfff4e0, 0.8);
      var pyx = ST.pylon.x, pyz = ST.pylon.z;
      zb.box(pyx - 0.3, 0, pyz - 0.3, pyx + 0.3, 5, pyz + 0.3, hex(0x55585e), false);
      zb.box(pyx - 0.25, 5, pyz - 1.7, pyx + 0.25, 7.2, pyz + 1.7, hex(0x14204a), false);
      signQuad(sb, pyx + 0.27, 6.1, pyz, 3.3, 1.0, 1, 0, cellUV(ST.def.sign), [1, 1, 1]);
      signQuad(sb, pyx - 0.27, 6.1, pyz, 3.3, 1.0, -1, 0, cellUV(ST.def.sign), [1, 1, 1]);
      glowAt(pyx, 6.1, pyz, 0xffb347, 0.9);
    }

    // Palm Grove houses: gable roofs, garages, fenced backyards, pools
    for (zi = 0; zi < houses.length; zi++) {
      var Hs = houses[zi], hcol = hex(Hs.col), fz = Hs.fz, frt = Hs.front;
      bb.box(Hs.x0, 0, Hs.z0, Hs.x1, Hs.h, Hs.z1, hcol, 14);
      gableRoof(Hs.x0, Hs.x1, Hs.z0, Hs.z1, Hs.h, 2.4, hex(Hs.roof));
      var dz0 = Math.min(frt, frt + fz * 0.1), dz1 = Math.max(frt, frt + fz * 0.1);
      zb.box(Hs.xc - 0.6, 0, dz0, Hs.xc + 0.6, 2.3, dz1, hex(0x6a3e26), false);   // front door
      zb.box(Hs.xc - 1.4, 2.5, Math.min(frt, frt + fz * 1.4), Hs.xc + 1.4, 2.65, Math.max(frt, frt + fz * 1.4), cWhite, false);   // porch roof
      zb.flat(Hs.xc - 0.8, Math.min(frt, frt + fz * 5), Hs.xc + 0.8, Math.max(frt, frt + fz * 5), 0.03, hex(0xb8b2a4));   // path
      if (Hs.garage) {
        var gx = Hs.xc + Hs.garage * 3.6;
        zb.box(gx - 1.7, 0, dz0, gx + 1.7, 2.4, dz1, hex(0xdedad0), false);
        zb.flat(gx - 1.7, Math.min(frt, frt + fz * 6), gx + 1.7, Math.max(frt, frt + fz * 6), 0.035, hex(0x9a968c));
      }
      if (Hs.safe) glowAt(Hs.xc, 2.4, frt + fz * 0.8, 0xffd890, 1.0);
      var Y = Hs.yard;
      if (Y) {
        var fcol = hex(drnd() < 0.5 ? 0xf2efe6 : 0x9a7a5a), yb = fz > 0 ? Y.z0 : Y.z1;
        det.box(Y.x0, 0, Math.min(yb, yb + 0.08), Y.x1, 1.1, Math.max(yb, yb + 0.08), fcol, false);
        det.box(Y.x0, 0, Y.z0, Y.x0 + 0.08, 1.1, Y.z1, fcol, false);
        det.box(Y.x1 - 0.08, 0, Y.z0, Y.x1, 1.1, Y.z1, fcol, false);
        if (Hs.pool) {
          var pcx = (Y.x0 + Y.x1) / 2, pcz = (Y.z0 + Y.z1) / 2;
          poolB.flat(pcx - 3.5, pcz - 2, pcx + 3.5, pcz + 2, 0.05, [1, 1, 1]);
          zb.box(pcx - 4, 0, pcz - 2.5, pcx + 4, 0.1, pcz - 2, cWhite, false); zb.box(pcx - 4, 0, pcz + 2, pcx + 4, 0.1, pcz + 2.5, cWhite, false);
          zb.box(pcx - 4, 0, pcz - 2, pcx - 3.5, 0.1, pcz + 2, cWhite, false); zb.box(pcx + 3.5, 0, pcz - 2, pcx + 4, 0.1, pcz + 2, cWhite, false);
          glowP.push(pcx, 0.4, pcz); glowC.push(0.05, 0.25, 0.3);
        }
      }
    }

    // warehouses (corrugated walls, roll-up doors), container stacks, gantry cranes
    for (zi = 0; zi < warehouses.length; zi++) {
      var Wh = warehouses[zi], wcol = hex(Wh.col);
      bb.box(Wh.x0, 0, Wh.z0, Wh.x1, Wh.h, Wh.z1, wcol, false);
      gableRoof(Wh.x0 + 0.5, Wh.x1 - 0.5, Wh.z0 + 0.6, Wh.z1 - 0.6, Wh.h, 1.6, mulc(wcol, 0.75));
      var rib = mulc(wcol, 0.78);
      for (var rx2 = Wh.x0 + 1.5; rx2 < Wh.x1 - 1; rx2 += 3) {
        det.box(rx2, 0, Wh.z0 - 0.08, rx2 + 0.25, Wh.h, Wh.z0, rib, false);
        det.box(rx2, 0, Wh.z1, rx2 + 0.25, Wh.h, Wh.z1 + 0.08, rib, false);
      }
      for (var dxw = Wh.x0 + 6; dxw < Wh.x1 - 6; dxw += 14) {
        zb.box(dxw, 0, Wh.z0 - 0.12, dxw + 5, 4.5, Wh.z0, hex(0x8a8e94), false);
        zb.box(dxw, 0, Wh.z1, dxw + 5, 4.5, Wh.z1 + 0.12, hex(0x8a8e94), false);
        glowAt(dxw + 2.5, 5.2, Wh.z0 - 0.6, 0xffc070, 0.6);
      }
    }
    for (zi = 0; zi < stacks.length; zi++) {
      var Sk = stacks[zi];
      for (var lv = 0; lv < Sk.n; lv++) {
        var ccol = hex(Sk.cols[lv]);
        zb.box(Sk.x0, lv * 2.6, Sk.z0, Sk.x1, lv * 2.6 + 2.55, Sk.z1, ccol, false);
        zb.box(Sk.x0 - 0.03, lv * 2.6 + 2.2, Sk.z0 - 0.03, Sk.x1 + 0.03, lv * 2.6 + 2.55, Sk.z1 + 0.03, mulc(ccol, 0.7), false);
      }
    }
    var cCrane = hex(0xe0a020), cCrane2 = hex(0xc0392b);
    for (zi = 0; zi < cranes.length; zi++) {
      var crx = cranes[zi].x;
      for (var lg = -1; lg <= 1; lg += 2) {
        zb.box(crx + lg * 6 - 0.5, 0, -424, crx + lg * 6 + 0.5, 26, -423, cCrane, false);
        zb.box(crx + lg * 6 - 0.5, 0, -412, crx + lg * 6 + 0.5, 26, -411, cCrane, false);
        zb.box(crx + lg * 6 - 0.45, 24, -424, crx + lg * 6 + 0.45, 25.2, -411, cCrane, false);
        zb.box(crx + lg * 6 - 0.4, 7, -424, crx + lg * 6 + 0.4, 7.8, -411, cCrane, false);
      }
      zb.box(crx - 6.5, 25.2, -424.2, crx + 6.5, 26.6, -422.8, cCrane, false);
      zb.box(crx - 6.5, 25.2, -412.2, crx + 6.5, 26.6, -410.8, cCrane, false);
      zb.box(crx - 1.3, 26.6, -455, crx + 1.3, 28.2, -402, cCrane2, false);   // boom over the water
      zb.box(crx - 2, 28.2, -408, crx + 2, 33, -403, cCrane, false);
      zb.box(crx - 1.6, 23, -430, crx + 1.6, 26.6, -426, hex(0x30343a), false);   // cabin
      zb.box(crx - 2.2, 26.6, -404, crx + 2.2, 29, -400, hex(0x6a6e74), false);   // counterweight
      airP.push(crx, 33.4, -405.5, crx, 28.6, -454.5); airC.push(1, 0.1, 0.08, 1, 0.1, 0.08);
    }

    // Solara Causeway: concrete barriers, fascia, bow-string arches with hangers; port-road bridge barriers
    var bx0 = CANAL.x0 - 2, bx1 = CANAL.x1 + 2, cCon = hex(0xc8c4bb), cSteel = hex(0x2f6fa8);
    zb.box(bx0, 0, -361.2, bx1, 1.1, -360.6, cCon, false); zb.box(bx0, 0, -333.6, bx1, 1.1, -333, cCon, false);
    zb.box(bx0, -1.4, -361.3, bx1, 0.05, -360.9, hex(0x9a968e), false); zb.box(bx0, -1.4, -333.1, bx1, 0.05, -332.7, hex(0x9a968e), false);
    zb.box(bx0, 0, -411.4, bx1, 1.1, -410.8, cCon, false); zb.box(bx0, 0, -399.2, bx1, 1.1, -398.6, cCon, false);
    var arcZ = [-361.0, -333.2], AS = 16, ax0b = bx0 + 1, ax1b = bx1 - 1, apk = 10;
    for (var az2 = 0; az2 < 2; az2++) {
      var zA = arcZ[az2];
      for (var s2 = 0; s2 < AS; s2++) {
        var t0 = s2 / AS, t1 = (s2 + 1) / AS, xa0 = ax0b + (ax1b - ax0b) * t0, xa1 = ax0b + (ax1b - ax0b) * t1;
        var ya0 = 1.1 + apk * 4 * t0 * (1 - t0), ya1 = 1.1 + apk * 4 * t1 * (1 - t1);
        zb.quad([xa0, ya0, zA], [xa1, ya1, zA], [xa1, ya1 + 0.8, zA], [xa0, ya0 + 0.8, zA], [0, 0, 1], null, cSteel);
        zb.quad([xa0, ya0 + 0.8, zA], [xa1, ya1 + 0.8, zA], [xa1, ya1 + 0.8, zA + 0.01], [xa0, ya0 + 0.8, zA + 0.01], [0, 1, 0], null, cSteel);
        if (s2 > 0) zb.box(xa0 - 0.06, 1.1, zA - 0.06, xa0 + 0.06, ya0, zA + 0.06, hex(0xd8d8d8), false);
      }
      glowAt((ax0b + ax1b) / 2, 1.1 + apk + 1, zA, 0x6fd0ff, 0.8);
      nb.box(ax0b, 1.05, zA - 0.05, ax1b, 1.15, zA + 0.05, hex(0x6fd0ff), false);
    }

    // Neon Marina: clubhouse, piers with posts, quay bollards
    bb.box(266, 0, -418, 292, 7, -392, hex(0xf6f4ee), 20);
    bb.box(265.5, 6.4, -418.5, 292.5, 7.4, -391.5, hex(0x1f5fa0), false);
    nb.box(266, 3.3, -391.92, 292, 3.45, -391.8, hex(0x6fd0ff), false);
    bb.box(270, 7.4, -414, 288, 9.2, -396, hex(0xf6f4ee), 20);
    signQuad(sb, 279, 5.2, -391.7, 11, 2.2, 0, 1, cellUV(23), [1, 1, 1]);
    glowAt(279, 5.2, -390.5, 0x6fd0ff, 1.0);
    signQuad(shb, 279, 1.6, -391.84, 16, 2.4, 0, 1, null, GLASS[2]);
    for (zi = 0; zi < MPIERS.length; zi++) {
      var mpx = MPIERS[zi];
      zb.box(mpx - 1.5, -0.1, -432, mpx + 1.5, 0.25, -366, cWoodZ, false);
      for (var pz3 = -430; pz3 <= -370; pz3 += 8) {
        zb.cyl(mpx - 1.6, -1.5, pz3, 0.14, 2.3, 6, hex(0x4a3a2a)); zb.cyl(mpx + 1.6, -1.5, pz3, 0.14, 2.3, 6, hex(0x4a3a2a));
      }
      glowAt(mpx, 1.6, -431, 0xfff0c0, 0.7);
    }
    for (var bq2 = 304; bq2 < SHORE_X; bq2 += 6) zb.cyl(bq2, 0, -367.6, 0.22, 0.7, 6, hex(0x30343a));

    // Neon Beach: ocean pier, lifeguard towers, umbrellas, towels
    var cDeck = hex(0x7a5a3c), cPile = hex(0x3a2a1c), cRail = hex(0xcfc6b4);
    zb.box(368, 0.1, PIER_Z - 3, 442, 0.3, PIER_Z + 3, cDeck, false);
    zb.box(428, 0.1, PIER_Z - 7, 442, 0.3, PIER_Z + 7, cDeck, false);
    for (var pxn = 384; pxn <= 440; pxn += 6) { zb.cyl(pxn, -3, PIER_Z - 2.6, 0.22, 3.15, 6, cPile); zb.cyl(pxn, -3, PIER_Z + 2.6, 0.22, 3.15, 6, cPile); }
    zb.box(380, 0.3, PIER_Z - 3.1, 428, 1.2, PIER_Z - 2.9, cRail, false); zb.box(380, 0.3, PIER_Z + 2.9, 428, 1.2, PIER_Z + 3.1, cRail, false);
    zb.box(428, 0.3, PIER_Z - 7.1, 442, 1.2, PIER_Z - 6.9, cRail, false); zb.box(428, 0.3, PIER_Z + 6.9, 442, 1.2, PIER_Z + 7.1, cRail, false);
    zb.box(441.9, 0.3, PIER_Z - 7, 442.1, 1.2, PIER_Z + 7, cRail, false);
    for (var plx = 386; plx <= 426; plx += 10) for (var ps = -1; ps <= 1; ps += 2) {
      zb.cyl(plx, 0.3, PIER_Z + ps * 2.9, 0.07, 3.6, 5, hex(0x2f3338));
      zb.cyl(plx, 3.9, PIER_Z + ps * 2.9, 0.22, 0.28, 6, hex(0xfff0c0));
      glowAt(plx, 4.05, PIER_Z + ps * 2.9, 0xffe0a0, 1.0);
    }
    zb.box(431, 0.3, PIER_Z - 3, 437, 3.4, PIER_Z + 3, hex(0xe6d8c0), false);
    zb.cyl(434, 3.4, PIER_Z, 4.5, 1.2, 4, hex(0x2a6fba), 0.3);
    nb.box(430.9, 2.6, PIER_Z - 3.05, 437.1, 2.75, PIER_Z + 3.05, hex(0xff3fa4), false);
    var LGC = [0xff8fb1, 0x7fdcd0, 0xffd36e, 0xb59cff];
    for (zi = 0; zi < world_lifeguards.length; zi++) {
      var lz = world_lifeguards[zi], lgc = hex(LGC[zi % LGC.length]);
      for (var lx2 = 351.2; lx2 <= 354.2; lx2 += 3) for (var lz2 = -1; lz2 <= 1; lz2 += 2) zb.box(lx2, 0, lz + lz2 * 1.05 - 0.1, lx2 + 0.2, 1.7, lz + lz2 * 1.05 + 0.1, cWhite, false);
      zb.box(351, 1.7, lz - 1.3, 354.4, 1.85, lz + 1.3, cWhite, false);
      zb.box(351.3, 1.85, lz - 1.1, 354.1, 3.3, lz + 1.1, lgc, false);
      zb.cyl(352.7, 3.3, lz, 2.2, 0.7, 4, hex(0xd0462f), 0.1);
      zb.box(354.1, 0, lz - 0.5, 356.4, 0.12, lz + 0.5, cWhite, false);   // ramp foot
      nb.box(354.12, 2.3, lz - 1.1, 354.2, 2.45, lz + 1.1, hex(LGC[(zi + 1) % LGC.length]), false);
    }
    var UMB = [0xff4d6d, 0xffd23f, 0x2ec4b6, 0xff8a3d, 0x4d9de0, 0xf2f2f2, 0xff7ad9];
    for (zi = 0; zi < 70; zi++) {
      var ux = dr(330, 372), uz = dr(-330, 440);
      if (Math.abs(uz - PIER_Z) < 10 || collide(ux, uz, 1.6) || (ux > 343 && uz > -126 && uz < 70)) continue;
      var uc = hex(UMB[Math.floor(drnd() * UMB.length)]);
      zb.cyl(ux, 0.0, uz, 0.05, 2.3, 5, hex(0xe8e8e8));
      zb.cyl(ux, 2.0, uz, 1.5, 0.5, 8, uc, 0.05);
      zb.cyl(ux, 2.0, uz, 1.51, 0.12, 8, mulc(uc, 0.7), 1.48);
      zb.flatRot(ux + dr(-1.5, 1.5), uz + dr(1, 2.5), 0.45, 1.0, dr(0, 6.28), 0.03, hex(UMB[Math.floor(drnd() * UMB.length)]));
      if (drnd() < 0.6) zb.flatRot(ux + dr(-2, 2), uz - dr(1, 2.5), 0.45, 1.0, dr(0, 6.28), 0.03, hex(UMB[Math.floor(drnd() * UMB.length)]));
    }

    // Sawgrass Wetlands: stilt shacks with porches/stairs, reeds
    for (zi = 0; zi < shacks.length; zi++) {
      var Sh = shacks[zi], shc = hex(Sh.col), sx0 = Sh.x0, sx1 = Sh.x1, sz0 = Sh.z0, sz1 = Sh.z1, szc = Sh.zc;
      for (var sxx = 0; sxx < 3; sxx++) for (var szz = 0; szz < 2; szz++) {
        var stx = sx0 - 0.4 + sxx * (sx1 - sx0 + 2.4) / 2, stz = szz ? sz1 + 0.3 : sz0 - 0.3;
        zb.box(stx - 0.15, -1, stz - 0.15, stx + 0.15, 1.7, stz + 0.15, hex(0x4a3a2a), false);
      }
      zb.box(sx0 - 0.6, 1.6, sz0 - 0.6, sx1 + 2.0, 1.8, sz1 + 0.6, cWoodZ, false);
      bb.box(sx0, 1.8, sz0, sx1, 4.4, sz1, shc, false);
      gableRoofZ(sx0, sx1, sz0, sz1, 4.4, 1.4, hex(0x8a7a6a));
      zb.box(sx1, 1.8, szc - 0.6, sx1 + 0.06, 3.9, szc + 0.6, hex(0x3a2a1a), false);
      signQuad(shb, sx1 + 0.08, 3.1, szc + 2, 1.2, 0.9, 1, 0, null, [1, 0.8, 0.5]);
      for (var stp = 0; stp < 4; stp++) zb.box(sx1 + 2 + stp * 0.45, 0, szc - 0.7, sx1 + 2.45 + stp * 0.45, 1.6 - stp * 0.4, szc + 0.7, cWoodZ, false);
      glowAt(sx1 + 1.2, 3.6, szc, 0xffc070, Sh.safe ? 1.1 : 0.6);
    }
    var reedCol = [hex(0x6a7a3a), hex(0x7f8a44), hex(0x5a6a30)];
    for (zi = 0; zi < 520; zi++) {
      var rx3 = dr(-446, -362), rz3 = dr(-440, 440);
      if (Math.abs(rx3 + 398) < 6 && Math.abs(rz3) < 206) continue;
      if (rawWater(rx3, rz3) && !nearWater(rx3 + 6, rz3)) continue;   // only shallow edges in water
      var rh = dr(0.8, 1.9), rcol = reedCol[zi % 3];
      for (var rb = 0; rb < 3; rb++) {
        var ra = rb * 1.047 + drnd(), rs = Math.cos(ra) * 0.5, rc = Math.sin(ra) * 0.5;
        det.tri([rx3 - rs, -0.3, rz3 - rc], [rx3 + rs, -0.3, rz3 + rc], [rx3 + dr(-0.3, 0.3), rh, rz3 + dr(-0.3, 0.3)], [rc, 0, -rs], rcol);
      }
    }
    // lily pads on the ponds
    for (zi = 0; zi < waterCircles.length; zi++) {
      var Wc = waterCircles[zi];
      for (var lp = 0; lp < 10; lp++) {
        var la = drnd() * 6.28, lrr = drnd() * Wc.r * 0.8;
        det.flatRot(Wc.x + Math.cos(la) * lrr, Wc.z + Math.sin(la) * lrr, dr(0.4, 0.9), dr(0.4, 0.9), dr(0, 6.28), WATER_Y + 0.05, hex(0x3d6b2a));
      }
    }

    // ---------- v7 nature dressing (merged into the detail mesh): reeds, shrubs, rocks, dune grass, hedges + flowers ----------
    function vary(c, f) { var q = 1 + (drnd() - 0.5) * f; return [c[0] * q, c[1] * (1 + (drnd() - 0.5) * f * 0.6), c[2] * q]; }
    function bush(x, z, r, c) {
      det.cyl(x, 0, z, r, r * 0.9, 7, vary(c, 0.3), r * 0.55); det.cyl(x + r * 0.5, 0, z + r * 0.2, r * 0.7, r * 0.7, 6, vary(c, 0.35), r * 0.3);
    }
    function rock(x, z, r, y0) { var g = 0.42 + drnd() * 0.2; det.cyl(x, y0 || 0, z, r, r * 0.65, 6, [g, g * 0.97, g * 0.92], r * 0.55); }
    function tuft(x, z, h, c) {
      for (var b2 = 0; b2 < 4; b2++) { var a2 = b2 * 1.57 + drnd(), s2 = Math.cos(a2) * 0.22, c2 = Math.sin(a2) * 0.22; det.tri([x - s2, 0, z - c2], [x + s2, 0, z + c2], [x + dr(-0.2, 0.2), h, z + dr(-0.2, 0.2)], [c2, 0, -s2], vary(c, 0.3)); }
    }
    var okSpot = function (x, z, r) { return !isWater(x, z) && !isReserved(x, z, r + 1); };
    // swamp: many more reeds with cattail heads, mud rocks, low shrubs
    for (zi = 0; zi < 1100; zi++) {
      var sx = dr(-446, -362), sz = dr(-440, 440);
      if (Math.abs(sx + 398) < 6.5 && Math.abs(sz) < 208) continue;
      if (rawWater(sx, sz) && !nearWater(sx + 6, sz)) continue;
      var sh = dr(0.7, 2.1), sc2 = reedCol[zi % 3];
      for (var sb2 = 0; sb2 < 3; sb2++) {
        var sa = sb2 * 2.09 + drnd(), ss = Math.cos(sa) * 0.35, scc = Math.sin(sa) * 0.35, tx2 = dr(-0.3, 0.3), tz2 = dr(-0.3, 0.3);
        det.tri([sx - ss, -0.3, sz - scc], [sx + ss, -0.3, sz + scc], [sx + tx2, sh, sz + tz2], [scc, 0, -ss], sc2);
        if (zi % 5 === 0 && sb2 === 0) det.cyl(sx + tx2, sh - 0.5, sz + tz2, 0.07, 0.5, 5, [0.35, 0.22, 0.12]);
      }
    }
    for (zi = 0; zi < 70; zi++) { var rxx = dr(-446, -362), rzz = dr(-440, 440); if (okSpot(rxx, rzz, 2) && Math.abs(rxx + 398) > 7) rock(rxx, rzz, dr(0.4, 1.3), 0); }
    for (zi = 0; zi < 110; zi++) { var bxx = dr(-446, -362), bzz = dr(-440, 440); if (okSpot(bxx, bzz, 2) && Math.abs(bxx + 398) > 7) bush(bxx, bzz, dr(0.6, 1.4), [0.26, 0.38, 0.17]); }
    // beach: dune grass, driftwood-ish rocks, sea-grape shrubs along the back of the sand
    for (zi = 0; zi < 260; zi++) {
      var dxx = dr(316, 342), dzz = dr(-335, 440);
      if (Math.abs(dzz - PIER_Z) < 10 || !okSpot(dxx, dzz, 1.5)) continue;
      tuft(dxx, dzz, dr(0.5, 1.1), [0.62, 0.66, 0.3]);
    }
    for (zi = 0; zi < 26; zi++) { var dx2 = dr(318, 336), dz2 = dr(-330, 436); if (Math.abs(dz2 - PIER_Z) > 10 && okSpot(dx2, dz2, 2)) bush(dx2, dz2, dr(0.6, 1.0), [0.3, 0.45, 0.2]); }
    for (zi = 0; zi < 16; zi++) { var dx3 = dr(340, SHORE_X - 8), dz3 = dr(-330, 436); if (okSpot(dx3, dz3, 2) && !(dx3 > 343 && dz3 > -126 && dz3 < 70)) rock(dx3, dz3, dr(0.3, 0.8), 0); }
    // park + lawn areas to the north: shrubs and flower patches
    for (zi = 0; zi < 70; zi++) {
      var fx = dr(-300, 300), fz = dr(362, 440);
      if (!okSpot(fx, fz, 3) || fz < 366) continue;
      if (zi % 3 === 0) bush(fx, fz, dr(0.7, 1.5), [0.2, 0.42, 0.18]);
      else { var fc2 = [[0.95, 0.3, 0.4], [0.98, 0.85, 0.3], [0.85, 0.5, 0.95], [1, 1, 1]][zi % 4]; for (var fk = 0; fk < 6; fk++) det.cyl(fx + dr(-1, 1), 0, fz + dr(-1, 1), 0.14, 0.32, 4, fc2, 0.1); tuft(fx, fz, 0.5, [0.3, 0.5, 0.2]); }
    }
    // city sidewalks: hedge planters on the curb side with a few flowers
    for (var hb = 0; hb < blocks.length; hb++) {
      var HB = blocks[hb]; if (HB.park || HB.type === 'industrial') continue;
      for (var hq = 0; hq < 3; hq++) {
        var hs = Math.floor(drnd() * 4), hu = (drnd() < 0.5 ? -1 : 1) * (14 + drnd() * 12), hx, hz, alongX;
        if (hs === 0) { hx = HB.cx + hu; hz = HB.cz - 39.4; alongX = true; } else if (hs === 1) { hx = HB.cx + hu; hz = HB.cz + 39.4; alongX = true; }
        else if (hs === 2) { hx = HB.cx - 39.4; hz = HB.cz + hu; alongX = false; } else { hx = HB.cx + 39.4; hz = HB.cz + hu; alongX = false; }
        if (isReserved(hx, hz, 4) || isWater(hx, hz) || hx < -330 || hx > 300) continue;
        var hl = 2.4, hw = 0.55, hc = [0.2, 0.42, 0.2];
        if (alongX) det.box(hx - hl, 0, hz - hw, hx + hl, 1.0, hz + hw, hc, false); else det.box(hx - hw, 0, hz - hl, hx + hw, 1.0, hz + hl, hc, false);
        for (var hf = 0; hf < 5; hf++) { var fo = dr(-hl, hl); det.cyl(alongX ? hx + fo : hx, 1.0, alongX ? hz : hz + fo, 0.12, 0.12, 4, [[0.95, 0.35, 0.5], [1, 0.8, 0.3], [0.9, 0.9, 1]][hf % 3], 0.05); }
      }
    }

    // ---------- v8 street furniture (merged into the zone mesh): bus stops, news stands, parking meters, utility poles, cafe sets, beach loungers ----------
    var cWoodP = hex(0x5a4430), cSteelP = hex(0x30343a), cGlassP = hex(0x9fc8d8);
    function sbox(O, u0, u1, y0, y1, d0, d1, c) {   // box in a local frame {x,z,bx,bz,ax}: u along the side, d toward the block
      var a, b;
      if (O.ax) { a = [O.x + u0, O.z + d0 * O.bz]; b = [O.x + u1, O.z + d1 * O.bz]; } else { a = [O.x + d0 * O.bx, O.z + u0]; b = [O.x + d1 * O.bx, O.z + u1]; }
      zb.box(Math.min(a[0], b[0]), y0, Math.min(a[1], b[1]), Math.max(a[0], b[0]), y1, Math.max(a[1], b[1]), c, false);
    }
    for (i = 0; i < busStops.length; i++) {
      var BS = busStops[i];
      sbox(BS, -1.9, 1.9, 2.5, 2.62, -0.85, 0.85, [0.22, 0.27, 0.33]);
      sbox(BS, -1.9, 1.9, 2.62, 2.7, -0.7, 0.7, [0.85, 0.88, 0.92]);
      for (k = -1; k <= 1; k += 2) { sbox(BS, k * 1.82 - 0.04, k * 1.82 + 0.04, 0, 2.5, 0.7, 0.78, [0.2, 0.22, 0.25]); sbox(BS, k * 1.82 - 0.04, k * 1.82 + 0.04, 0, 2.5, -0.78, -0.7, [0.2, 0.22, 0.25]); }
      sbox(BS, -1.8, 1.8, 0.35, 2.5, 0.78, 0.82, cGlassP);
      sbox(BS, -1.86, -1.82, 0.35, 2.5, -0.7, 0.8, cGlassP);
      sbox(BS, -0.9, 0.2, 0.8, 2.0, 0.7, 0.78, [0.95, 0.88, 0.5]);   // lit ad panel
      sbox(BS, -1.3, 1.1, 0.45, 0.52, 0.3, 0.74, cWoodP); sbox(BS, -1.3, 1.1, 0.0, 0.45, 0.62, 0.66, [0.2, 0.22, 0.25]); sbox(BS, 1.0, 1.1, 0, 0.45, 0.3, 0.74, [0.2, 0.22, 0.25]); sbox(BS, -1.3, -1.2, 0, 0.45, 0.3, 0.74, [0.2, 0.22, 0.25]);
      sbox(BS, 2.15, 2.25, 0, 3.1, -0.1, 0.0, [0.5, 0.52, 0.56]); sbox(BS, 1.9, 2.5, 2.7, 3.35, -0.14, -0.06, [0.1, 0.35, 0.8]); sbox(BS, 2.0, 2.4, 2.95, 3.08, -0.16, -0.14, [1, 1, 1]);
    }
    for (i = 0; i < newsStands.length; i++) {
      var NS = newsStands[i], nsc = [[0.2, 0.42, 0.3], [0.7, 0.3, 0.2], [0.2, 0.3, 0.5]][i % 3];
      sbox(NS, -0.7, 0.7, 0.0, 2.0, -0.5, 0.5, nsc); sbox(NS, -0.85, 0.85, 2.0, 2.12, -0.8, 0.6, mulc(nsc, 0.7)); sbox(NS, -0.7, 0.7, 0.0, 0.14, -0.55, 0.55, [0.2, 0.2, 0.22]);
      for (k = 0; k < 10; k++) sbox(NS, -0.62 + (k % 5) * 0.25, -0.42 + (k % 5) * 0.25, 1.0 + Math.floor(k / 5) * 0.4, 1.34 + Math.floor(k / 5) * 0.4, -0.58, -0.52, [[0.9, 0.3, 0.3], [0.3, 0.6, 0.9], [0.95, 0.85, 0.3], [0.4, 0.8, 0.5], [0.9, 0.9, 0.9]][(k * 7 + i) % 5]);
      sbox(NS, -0.6, 0.6, 1.9, 2.0, -0.62, -0.5, [0.95, 0.9, 0.7]);
    }
    for (i = 0; i < meters.length; i++) { var Mt = meters[i]; zb.cyl(Mt.x, 0.06, Mt.z, 0.04, 1.1, 5, cSteelP); zb.box(Mt.x - 0.1, 1.1, Mt.z - 0.07, Mt.x + 0.1, 1.38, Mt.z + 0.07, [0.18, 0.2, 0.24], false); zb.box(Mt.x - 0.08, 1.38, Mt.z - 0.06, Mt.x + 0.08, 1.42, Mt.z + 0.06, [0.15, 0.4, 0.8], false); }
    for (i = 0; i < upoles.length; i++) {
      var Pl = upoles[i], pcx = Math.cos(Pl.yaw), pcz = Math.sin(Pl.yaw);
      zb.cyl(Pl.x, 0, Pl.z, 0.2, 9.4, 6, cWoodP, 0.13);
      zb.box(Pl.x - Math.abs(pcx) * 1.2 - 0.07, 8.3, Pl.z - Math.abs(pcz) * 1.2 - 0.07, Pl.x + Math.abs(pcx) * 1.2 + 0.07, 8.45, Pl.z + Math.abs(pcz) * 1.2 + 0.07, [0.3, 0.24, 0.18], false);
      for (k = -1; k <= 1; k++) zb.cyl(Pl.x + pcx * k * 0.9, 8.45, Pl.z + pcz * k * 0.9, 0.06, 0.2, 5, [0.75, 0.78, 0.8]);
      zb.box(Pl.x - 0.25, 6.5, Pl.z - 0.25, Pl.x + 0.25, 7.5, Pl.z + 0.25, [0.45, 0.47, 0.5], false);   // transformer-ish box
    }
    for (i = 0; i < cafes.length; i++) {
      var Cf = cafes[i], ucol = hex(AWN[Cf.c % AWN.length]);
      zb.cyl(Cf.x, 0, Cf.z, 0.05, 2.3, 5, [0.85, 0.85, 0.85]); zb.cyl(Cf.x, 2.0, Cf.z, 1.5, 0.45, 8, ucol, 0.06); zb.cyl(Cf.x, 2.0, Cf.z, 1.52, 0.1, 8, mulc(ucol, 0.7), 1.5);
      zb.cyl(Cf.x, 0, Cf.z, 0.05, 0.72, 5, [0.2, 0.2, 0.22]); zb.cyl(Cf.x, 0.7, Cf.z, 0.45, 0.05, 10, [0.9, 0.88, 0.82]);
      for (k = -1; k <= 1; k += 2) { zb.box(Cf.x + k * 0.78 - 0.2, 0.22, Cf.z - 0.2, Cf.x + k * 0.78 + 0.2, 0.46, Cf.z + 0.2, [0.25, 0.25, 0.28], false); zb.box(Cf.x + k * 0.98 - 0.03, 0.46, Cf.z - 0.2, Cf.x + k * 0.98 + 0.03, 0.9, Cf.z + 0.2, [0.25, 0.25, 0.28], false); zb.box(Cf.x + k * 0.78 - 0.04, 0, Cf.z - 0.18, Cf.x + k * 0.78 + 0.04, 0.22, Cf.z + 0.18, [0.2, 0.2, 0.22], false); }
    }
    var LCOL = [0xff6a8a, 0x4ac8e8, 0xffd23f, 0x7ae0a0, 0xffffff];
    for (i = 0; i < 34; i++) {   // beach loungers
      var lxx = dr(331, 366), lzz = dr(-330, 436);
      if (Math.abs(lzz - PIER_Z) < 10 || collide(lxx, lzz, 1.6) || isReserved(lxx, lzz, 3) || (lxx > 343 && lzz > -126 && lzz < 70)) continue;
      var lcl = hex(LCOL[i % LCOL.length]), lyw = dr(-0.2, 0.2), lc = Math.cos(lyw), ls = Math.sin(lyw);
      function lp(a2, b2) { return [lxx + a2 * lc - b2 * ls, lzz + a2 * ls + b2 * lc]; }
      var q0 = lp(-0.35, -1.0), q1 = lp(0.35, -1.0), q2 = lp(0.35, 0.5), q3 = lp(-0.35, 0.5), q4 = lp(-0.35, 1.0), q5 = lp(0.35, 1.0);
      zb.quad([q0[0], 0.28, q0[1]], [q1[0], 0.28, q1[1]], [q2[0], 0.28, q2[1]], [q3[0], 0.28, q3[1]], [0, 1, 0], null, lcl);
      zb.quad([q3[0], 0.28, q3[1]], [q2[0], 0.28, q2[1]], [q5[0], 0.75, q5[1]], [q4[0], 0.75, q4[1]], [0, 0.7, -0.7], null, mulc(lcl, 0.9));
      for (k = 0; k < 4; k++) { var lq = lp(k & 1 ? 0.35 : -0.35, k < 2 ? -0.95 : 0.45); zb.box(lq[0] - 0.03, 0, lq[1] - 0.03, lq[0] + 0.03, 0.28, lq[1] + 0.03, [0.9, 0.9, 0.9], false); }
    }
    S.neonMat = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors });
    var neonMesh = new THREE.Mesh(nb.build(), S.neonMat); scene.add(neonMesh);
    addTiled(scene, zb, new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide }), { cast: true, recv: true, name: "zones", far: 'fog' });
    addTiled(scene, det, new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide }), { recv: true, optional: true, name: "detail", far: 300 });
    S.swimMat = new THREE.MeshPhongMaterial({ color: 0x2fc4e0, emissive: 0x062a36, specular: 0xffffff, shininess: 120, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    scene.add(new THREE.Mesh(poolB.build(), S.swimMat));

    S.bMat = new THREE.MeshLambertMaterial({
      vertexColors: THREE.VertexColors, map: tex.map || null, emissiveMap: tex.emissive || null,
      emissive: new THREE.Color(0xffffff), emissiveIntensity: 0
    });
    addTiled(scene, bb, S.bMat, { cast: true, recv: true, name: "buildings", far: 'fog' });
    // v8: glass towers, fake shop interiors, glass reflections, shop-name signs, contact shadows
    var glassTex = makeGlassTextures();
    S.gMat = new THREE.MeshPhongMaterial({ vertexColors: THREE.VertexColors, map: glassTex.map || null, emissiveMap: glassTex.emissive || null, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0, specular: new THREE.Color(0x9ab4c8), shininess: 80 });
    var gMesh = new THREE.Mesh(gtb.build(), S.gMat); gMesh.castShadow = true; gMesh.receiveShadow = true; scene.add(gMesh);
    S.intMat = new THREE.MeshBasicMaterial({ map: makeInteriorAtlas() });
    scene.add(new THREE.Mesh(ib.build(), S.intMat));
    S.reflMat = new THREE.MeshBasicMaterial({ map: makeStreakTexture(), color: 0xcfe6ff, transparent: true, depthWrite: false, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    var reflMesh = new THREE.Mesh(rfb.build(), S.reflMat); reflMesh.renderOrder = 2; scene.add(reflMesh); S.optional.push(reflMesh); reflMesh.userData.hiOnly = true;
    S.nameMat = new THREE.MeshBasicMaterial({ map: makeShopAtlas() });
    scene.add(new THREE.Mesh(nmb.build(), S.nameMat));
    var aoMesh = new THREE.Mesh(aob.build(), new THREE.MeshBasicMaterial({ color: 0x000000, map: makeAOTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    aoMesh.renderOrder = 1; scene.add(aoMesh); S.optional.push(aoMesh); aoMesh.userData.hiOnly = true;

    // neon signs / billboards (unlit atlas)
    S.atlas = makeSignAtlas();
    S.signMat = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors, map: S.atlas || null });
    var signMesh = new THREE.Mesh(sb.build(), S.signMat); scene.add(signMesh);
    S.shopMat = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors });
    scene.add(new THREE.Mesh(shb.build(), S.shopMat));

    // ---------- static decor: curbs, props, beach, pier ----------
    var dec = new Builder();
    var cCurb = hex(0xb5b3ac);
    for (i = 0; i < blocks.length; i++) {
      B = blocks[i];
      dec.box(B.cx - HALF, 0, B.cz - HALF, B.cx + HALF, 0.2, B.cz - HALF + 0.35, cCurb, false);
      dec.box(B.cx - HALF, 0, B.cz + HALF - 0.35, B.cx + HALF, 0.2, B.cz + HALF, cCurb, false);
      dec.box(B.cx - HALF, 0, B.cz - HALF + 0.35, B.cx - HALF + 0.35, 0.2, B.cz + HALF - 0.35, cCurb, false);
      dec.box(B.cx + HALF - 0.35, 0, B.cz - HALF + 0.35, B.cx + HALF, 0.2, B.cz + HALF - 0.35, cCurb, false);
    }
    // props
    var cWood = hex(0x8a5a2b), cMetal = hex(0x30343a);
    for (i = 0; i < props.length; i++) {
      var Pr = props[i], px0 = Pr.x, pz0 = Pr.z, alongX = Math.abs(Pr.bz) > 0;
      if (Pr.k === 'hydrant') {
        dec.cyl(px0, 0.06, pz0, 0.16, 0.62, 8, hex(0xc0392b));
        dec.cyl(px0, 0.68, pz0, 0.2, 0.08, 8, hex(0xa02d22));
        dec.cyl(px0, 0.76, pz0, 0.12, 0.1, 8, hex(0xc0392b));
        dec.box(px0 - 0.26, 0.42, pz0 - 0.07, px0 + 0.26, 0.56, pz0 + 0.07, hex(0xa02d22), false);
      } else if (Pr.k === 'bin') {
        dec.cyl(px0, 0.06, pz0, 0.28, 0.82, 8, hex(0x3d5a4a));
        dec.cyl(px0, 0.88, pz0, 0.32, 0.08, 8, hex(0x2a3d33));
      } else if (Pr.k === 'mailbox') {
        dec.box(px0 - 0.22, 0.06, pz0 - 0.2, px0 + 0.22, 1.05, pz0 + 0.2, hex(0x2a5fb0), false);
        dec.box(px0 - 0.24, 1.05, pz0 - 0.22, px0 + 0.24, 1.14, pz0 + 0.22, hex(0x1d4580), false);
      } else if (Pr.k === 'bench') {
        var lx = alongX ? 0.9 : 0.35, lz = alongX ? 0.35 : 0.9;
        dec.box(px0 - lx, 0.42, pz0 - lz, px0 + lx, 0.5, pz0 + lz, cWood, false);
        var bx0 = px0 + Pr.bx * 0.3 - (alongX ? lx : 0.05), bx1 = px0 + Pr.bx * 0.3 + (alongX ? lx : 0.05);
        var bz0 = pz0 + Pr.bz * 0.3 - (alongX ? 0.05 : lz), bz1 = pz0 + Pr.bz * 0.3 + (alongX ? 0.05 : lz);
        dec.box(bx0, 0.5, bz0, bx1, 0.95, bz1, cWood, false);
        dec.box(px0 - lx, 0.06, pz0 - lz, px0 - lx + (alongX ? 0.1 : 2 * lx), 0.42, pz0 - lz + (alongX ? 2 * lz : 0.1), cMetal, false);
        dec.box(px0 + lx - (alongX ? 0.1 : 2 * lx), 0.06, pz0 + lz - (alongX ? 2 * lz : 0.1), px0 + lx, 0.42, pz0 + lz, cMetal, false);
      } else { // dumpster
        var dx = alongX ? 1.1 : 0.7, dz = alongX ? 0.7 : 1.1;
        dec.box(px0 - dx, 0.1, pz0 - dz, px0 + dx, 1.25, pz0 + dz, hex(0x2f5d44), false);
        dec.box(px0 - dx - 0.05, 1.25, pz0 - dz - 0.05, px0 + dx + 0.05, 1.35, pz0 + dz + 0.05, hex(0x1f3d2e), false);
      }
    }
    // traffic light poles + housings (every grid intersection; n = i * ZL.length + k)
    var tlPos = [];
    for (i = 0; i < XL.length; i++) for (k = 0; k < ZL.length; k++) {
      for (var cn = 0; cn < 4; cn++) {
        var sxg = (cn & 1) ? 1 : -1, szg = (cn & 2) ? 1 : -1, tpx = XL[i] + sxg * 11.5, tpz = ZL[k] + szg * 11.5;
        dec.cyl(tpx, 0.06, tpz, 0.09, 4.4, 6, hex(0x2f3338));
        dec.box(tpx - 0.26, 4.3, tpz - 0.26, tpx + 0.26, 5.2, tpz + 0.26, hex(0x1c1f23), false);
        tlPos.push({ x: tpx, z: tpz, sx: sxg, sz: szg, n: i * ZL.length + k });
      }
    }
    addTiled(scene, dec, new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide }), { cast: true, recv: true, name: "decor", far: 'fog' });

    // ---------- instanced helpers ----------
    var dummy = new THREE.Object3D(), colr = new THREE.Color();
    dummy.rotation.order = 'YXZ';
    S.dummy = dummy;
    function inst(geo, mat, cnt, shadow) {
      var m = new THREE.InstancedMesh(geo, mat, cnt); m.frustumCulled = false;
      if (shadow) { m.castShadow = true; m.receiveShadow = true; }
      scene.add(m); return m;
    }
    function put(m, idx, x, y, z, sx, sy, sz, ry, rx) {
      dummy.position.set(x, y, z); dummy.scale.set(sx, sy, sz); dummy.rotation.set(rx || 0, ry || 0, 0); dummy.updateMatrix(); m.setMatrixAt(idx, dummy.matrix);
    }
    S.put = put;

    // v8 trees: layered lumpy foliage clusters (broadleaf), buttressed cypress with moss + knees, mangrove with prop roots
    var TG = treeGeos();
    S.leafMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, map: makeLeafTexture(), side: THREE.DoubleSide });
    S.barkMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors });
    var tcount = [0, 0, 0, 0], tIdx = [0, 0, 0, 0];
    for (i = 0; i < trees.length; i++) tcount[trees[i].street ? 3 : (trees[i].t | 0)]++;
    var tTr = [inst(TG.trunk, S.barkMat, tcount[0], true), inst(TG.cTrunk, S.barkMat, tcount[1], true), inst(TG.mTrunk, S.barkMat, tcount[2], true), inst(TG.trunk, S.barkMat, tcount[3], true)];
    var tCr = [inst(TG.crown, S.leafMat, tcount[0], true), inst(TG.cCrown, S.leafMat.clone(), tcount[1], true), inst(TG.mCrown, S.leafMat.clone(), tcount[2], true), inst(TG.crownS, S.leafMat.clone(), tcount[3], true)];
    S.treeMeshes = tCr;
    for (i = 0; i < trees.length; i++) {
      var T = trees[i], tk = T.street ? 3 : (T.t | 0), tt0 = tk, tid = tIdx[tt0]++, ts = T.s * (tt0 === 0 && !T.street ? 1.0 : 1.0), tyaw = T.s * 37;
      put(tTr[tt0], tid, T.x, (tt0 === 0 || tt0 === 3) ? 0 : -0.1, T.z, ts, ts, ts, tyaw);
      put(tCr[tt0], tid, T.x, (tt0 === 0 || tt0 === 3) ? 0 : -0.1, T.z, ts, ts, ts, tyaw);
      if (tCr[tt0].setColorAt) {
        var vr = drnd();
        if (tt0 === 0 || tt0 === 3) colr.setRGB((0.34 + vr * 0.2) * T.g, (0.8 - vr * 0.1) * T.g, 0.26 * T.g);
        else if (tt0 === 1) colr.setRGB(0.4 * T.g, 0.58 * T.g, 0.34 * T.g);
        else colr.setRGB(0.26 * T.g, 0.66 * T.g, 0.3 * T.g);
        tCr[tt0].setColorAt(tid, colr);
      }
    }

    // palms: curved ringed trunk with coconuts, 8 drooping leaflet fronds each (fronds sway in update)
    var NF = 8, PG = palmGeos();
    var ptr = inst(PG.trunk, S.barkMat, palms.length, true);
    var pfr = inst(PG.frond, new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide }), palms.length * NF, true);
    S.palmFronds = pfr; S.NF = NF;
    for (i = 0; i < palms.length; i++) {
      var P = palms[i];
      P.fx = P.x + PG.lean * P.s * Math.cos(P.r); P.fz = P.z - PG.lean * P.s * Math.sin(P.r);
      put(ptr, i, P.x, 0, P.z, P.s, P.s, P.s, P.r);
      for (k = 0; k < NF; k++) {
        put(pfr, i * NF + k, P.fx, 7.0 * P.s, P.fz, P.s, P.s, P.s, P.r + k * 0.7854);
        if (pfr.setColorAt) { var gsh = 0.8 + drnd() * 0.45; colr.setRGB(0.22 * gsh, 0.62 * gsh * (0.9 + 0.2 * (k & 1)), 0.22 * gsh); pfr.setColorAt(i * NF + k, colr); }
      }
    }

    // street lamps: tapered pole, plinth, curved arm over the road, lantern housing (+ emissive lens)
    var lampG = lampGeo();
    var poles = inst(lampG, new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors }), lamps.length, true);
    var lhG = new THREE.SphereGeometry(0.27, 6, 4);
    var plG = new THREE.CircleGeometry(7, 16); plG.rotateX(-Math.PI / 2);
    S.lampMat = new THREE.MeshBasicMaterial({ color: 0x555555 });
    var heads = inst(lhG, S.lampMat, lamps.length);
    S.poolMat = new THREE.MeshBasicMaterial({ color: 0xffd78a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    var pools = inst(plG, S.poolMat, lamps.length);
    for (i = 0; i < lamps.length; i++) {
      var Lp = lamps[i], dxr = Lp.x - XL[nearestIdx(XL, Lp.x)], dzr = Lp.z - ZL[nearestIdx(ZL, Lp.z)], ux = 0, uz = 0;
      if (Math.abs(dxr) < Math.abs(dzr)) ux = dxr > 0 ? -1 : 1; else uz = dzr > 0 ? -1 : 1;
      if (Lp.x > 312) { ux = -1; uz = 0; }
      var lry = Math.atan2(-uz, ux);
      put(poles, i, Lp.x, 0, Lp.z, 1, 1, 1, lry);
      put(heads, i, Lp.x + ux * 1.15, 5.92, Lp.z + uz * 1.15, 1, 0.7, 1, 0);
      put(pools, i, Lp.x + ux * 1.15, 0.13, Lp.z + uz * 1.15, 1, 1, 1, 0);
      glowAt(Lp.x + ux * 1.15, 5.95, Lp.z + uz * 1.15, 0xffd890, 1.0);
    }
    pools.renderOrder = 2;

    // traffic light lenses (instance colour = current state) + glow
    var lensG = new THREE.BoxGeometry(0.34, 0.34, 0.1);
    var lens = inst(lensG, new THREE.MeshBasicMaterial({ color: 0xffffff }), tlPos.length * 2);
    S.lens = lens;
    var tlGP = [], tlGC = [];
    for (i = 0; i < tlPos.length; i++) {
      var tp = tlPos[i];
      put(lens, i * 2, tp.x, 4.75, tp.z + tp.sz * 0.3, 1, 1, 1, 0);              // faces along z (N/S traffic)
      put(lens, i * 2 + 1, tp.x + tp.sx * 0.3, 4.75, tp.z, 1, 1, 1, Math.PI / 2);  // faces along x (E/W traffic)
      tlGP.push(tp.x, 4.75, tp.z + tp.sz * 0.45, tp.x + tp.sx * 0.45, 4.75, tp.z);
      tlGC.push(1, 0, 0, 1, 0, 0);
      S.tlN[tp.n] = -1;
    }
    S.tlPos = tlPos;
    S.tlGlow = glowPoints(scene, tlGP, tlGC, 1.4, 4);
    S.tlGlowMat = S.glowMats[S.glowMats.length - 1]; S.tlGlowMat.uniforms.opacity.value = 0.7;
    S.tlGlowCol = S.tlGlow.geometry.attributes.color;
    S.optional.push(S.tlGlow);
    S.tlLast = [];
    for (i = 0; i < XL.length * ZL.length; i++) S.tlLast.push(-1);
    updateTraffic(true);

    // manholes + puddles on the roads
    var mhG = new THREE.CircleGeometry(0.55, 10); mhG.rotateX(-Math.PI / 2);
    var mh = inst(mhG, new THREE.MeshLambertMaterial({ color: 0x3a3a40, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 46);
    var pdG = new THREE.CircleGeometry(1, 14); pdG.rotateX(-Math.PI / 2);
    S.puddleMat = new THREE.MeshPhongMaterial({ color: 0x141b27, specular: 0xffffff, shininess: 140, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    var NP = 70, pd = inst(pdG, S.puddleMat, NP);
    function roadPoint(out) {
      var ns = drnd() < 0.5, LA = ns ? XL : ZL, LB = ns ? ZL : XL, ln = LA[Math.floor(drnd() * LA.length)];
      var along = ns ? dr(-340, 320) : dr(-340, 270), lane = (drnd() < 0.5 ? -1 : 1) * dr(1.5, 7), onI = false, q;
      for (q = 0; q < LB.length; q++) if (Math.abs(along - LB[q]) < 14) onI = true;
      if (onI) along += 28;
      if (ns) { out.x = ln + lane; out.z = along; } else { out.x = Math.min(along, 296); out.z = ln + lane; }
    }
    var rp = { x: 0, z: 0 };
    for (i = 0; i < 46; i++) { roadPoint(rp); put(mh, i, rp.x, 0.08, rp.z, 1, 1, 1, 0); }
    for (i = 0; i < NP; i++) { roadPoint(rp); var pr = dr(1.2, 3.2); put(pd, i, rp.x, 0.085, rp.z, pr, 1, pr * dr(0.5, 1.1), dr(0, 3.14)); }
    pd.renderOrder = 2; S.puddles = pd; S.optional.push(mh); S.optional.push(pd);

    // glow sprites (lamps, neon, pier) + blinking aircraft lights
    S.glowLamps = glowPoints(scene, glowP, glowC, 5.5, 3);
    S.glowLampMat = S.glowMats[S.glowMats.length - 1];
    S.optional.push(S.glowLamps);
    if (airP.length) {
      var airMesh = glowPoints(scene, airP, airC, 3, 3);
      S.airMat = S.glowMats[S.glowMats.length - 1];
      S.optional.push(airMesh);
    }

    // boats (instanced, bobbing)
    var bt = new Builder(), cHull = hex(0xf2f2f2), cHull2 = hex(0x2a4d8f);
    bt.box(-1.2, 0, -3.2, 1.2, 0.7, 2.6, cHull2, false);
    bt.box(-1.25, 0.7, -3.0, 1.25, 1.1, 2.6, cHull, false);
    bt.tri([-1.25, 0.7, 2.6], [1.25, 0.7, 2.6], [0, 0.8, 4.6], [0, 1, 0], cHull);
    bt.tri([-1.25, 1.1, 2.6], [1.25, 1.1, 2.6], [0, 1.1, 4.6], [0, 1, 0], cHull);
    bt.box(-0.8, 1.1, -1.8, 0.8, 2.3, 0.4, hex(0xe8e0d0), false);
    bt.box(-0.85, 2.3, -1.9, 0.85, 2.42, 0.5, hex(0xd0462f), false);
    bt.box(-0.06, 1.1, 1.0, 0.06, 5.2, 1.12, hex(0xc9c4b8), false);
    bt.quad([0, 1.6, 1.1], [0, 1.6, -1.2], [0, 5.0, 1.1], [0, 5.0, 1.1], [1, 0, 0], null, hex(0xf6f1e6));
    bt.quad([0, 1.6, -1.2], [0, 1.6, 1.1], [0, 5.0, 1.1], [0, 5.0, 1.1], [-1, 0, 0], null, hex(0xf6f1e6));
    var boatMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide });
    S.boatN = 8 + mboats.length;
    S.boats = inst(bt.build(), boatMat, S.boatN, true);
    S.boatData = [];
    for (i = 0; i < 8; i++) S.boatData.push({ x: dr(480, 760), z: -380 + i * 100 + dr(-25, 25), yaw: dr(0, 6.28), s: dr(0.8, 1.6), ph: dr(0, 6.28), d: 3 });
    for (i = 0; i < mboats.length; i++) S.boatData.push({ x: mboats[i].x, z: mboats[i].z - 0.6, yaw: mboats[i].yaw, s: mboats[i].s, ph: mboats[i].ph, d: 0.15 });
    S.optional.push(S.boats);
    updateBoats(0);

    // ramps
    var rv = [];
    function tri(a1, b1, c1) { rv.push(a1[0], a1[1], a1[2], b1[0], b1[1], b1[2], c1[0], c1[1], c1[2]); }
    var rW = 4, rL = 6, rH = 1.6;
    var p0 = [-rW, 0.05, -rL], p1 = [rW, 0.05, -rL], p2 = [rW, 0.05, rL], p3 = [-rW, 0.05, rL];
    var q2 = [rW, rH, rL], q3 = [-rW, rH, rL];
    tri(p0, p1, q2); tri(p0, q2, q3); tri(p0, p3, q3); tri(p1, q2, p2); tri(p3, p2, q2); tri(p3, q2, q3);
    var rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rv), 3)); rg.computeVertexNormals();
    var rmat = new THREE.MeshLambertMaterial({ color: 0x8a8d94, side: THREE.DoubleSide });
    for (i = 0; i < ramps.length; i++) {
      var Rp = ramps[i], rm = new THREE.Mesh(rg, rmat);
      rm.position.set(Rp.x, 0, Rp.z); rm.rotation.y = Rp.yaw; rm.castShadow = true; rm.receiveShadow = true; scene.add(rm);
    }

    // ---------- v8 instanced dressing: parked cars, sagging wires, volleyball nets, grass, swamp mist, volumetric clouds, sun rays ----------
    var CG = carGeos(), CARC = [0xc0392b, 0x2e5aa8, 0xe8e8ea, 0x1a1a1e, 0xb8bcc2, 0x2a7a4a, 0xd8a62a, 0x8a2a6a, 0x6a7a8a, 0xe86a1c];
    var carMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide });
    var pcBody = inst(CG.body, carMat, parked.length, true), pcParts = inst(CG.parts, carMat.clone(), parked.length, true);
    for (i = 0; i < parked.length; i++) {
      var Pc = parked[i];
      put(pcBody, i, Pc.x, 0.0, Pc.z, Pc.sx, Pc.sy, Pc.sz, Pc.yaw); put(pcParts, i, Pc.x, 0.0, Pc.z, Pc.sx, Pc.sy, Pc.sz, Pc.yaw);
      if (pcBody.setColorAt) { colr.setHex(CARC[Pc.c % CARC.length]); pcBody.setColorAt(i, colr); }
    }
    S.optional.push(pcParts);
    // utility wires (3 per span, catenary sag)
    var wpos = [];
    for (i = 0; i < poleLines.length; i++) {
      var Pa = upoles[poleLines[i][0]], Pb = upoles[poleLines[i][1]], wc = Math.cos(Pa.yaw), wsn = Math.sin(Pa.yaw), wl = Math.sqrt((Pb.x - Pa.x) * (Pb.x - Pa.x) + (Pb.z - Pa.z) * (Pb.z - Pa.z)), sag = wl * 0.035;
      for (k = -1; k <= 1; k++) {
        var ox = wc * k * 0.9, oz = wsn * k * 0.9, sp, t0, t1;
        for (sp = 0; sp < 8; sp++) {
          t0 = sp / 8; t1 = (sp + 1) / 8;
          wpos.push(Pa.x + (Pb.x - Pa.x) * t0 + ox, 8.65 - 4 * sag * t0 * (1 - t0), Pa.z + (Pb.z - Pa.z) * t0 + oz, Pa.x + (Pb.x - Pa.x) * t1 + ox, 8.65 - 4 * sag * t1 * (1 - t1), Pa.z + (Pb.z - Pa.z) * t1 + oz);
        }
      }
    }
    if (wpos.length) {
      var wgeo = new THREE.BufferGeometry(); wgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wpos), 3));
      var wireMesh = new THREE.LineSegments(wgeo, new THREE.LineBasicMaterial({ color: 0x1a1c20 })); wireMesh.frustumCulled = false; scene.add(wireMesh);
    }
    // volleyball nets on the beach
    var vpos = [], VB = [[340, -200], [341, 70], [338, 240]];
    for (i = 0; i < VB.length; i++) {
      var vx0 = VB[i][0], vz0 = VB[i][1];
      for (k = 0; k <= 16; k++) vpos.push(vx0, 1.0, vz0 - 4.5 + k * 0.5625, vx0, 2.3, vz0 - 4.5 + k * 0.5625);
      for (k = 0; k <= 4; k++) vpos.push(vx0, 1.0 + k * 0.325, vz0 - 4.5, vx0, 1.0 + k * 0.325, vz0 + 4.5);
      det.box(vx0 - 0.06, 0, vz0 - 4.6, vx0 + 0.06, 2.45, vz0 - 4.45, [0.8, 0.8, 0.82], false); det.box(vx0 - 0.06, 0, vz0 + 4.45, vx0 + 0.06, 2.45, vz0 + 4.6, [0.8, 0.8, 0.82], false);
      det.box(vx0 - 0.04, 2.25, vz0 - 4.5, vx0 + 0.04, 2.35, vz0 + 4.5, [1, 1, 1], false);
      var cl = [1, 1, 0.95];   // court lines
      det.box(vx0 - 8.5, 0, vz0 - 5, vx0 + 8.5, 0.02, vz0 - 4.9, cl, false); det.box(vx0 - 8.5, 0, vz0 + 4.9, vx0 + 8.5, 0.02, vz0 + 5, cl, false);
      det.box(vx0 - 8.5, 0, vz0 - 5, vx0 - 8.4, 0.02, vz0 + 5, cl, false); det.box(vx0 + 8.4, 0, vz0 - 5, vx0 + 8.5, 0.02, vz0 + 5, cl, false);
    }
    var vgeo = new THREE.BufferGeometry(); vgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vpos), 3));
    var netMesh = new THREE.LineSegments(vgeo, new THREE.LineBasicMaterial({ color: 0xf4f4f0, transparent: true, opacity: 0.8 })); netMesh.frustumCulled = false; scene.add(netMesh);

    // grass blades around the camera (ring buffer of 52 x 52 one-metre cells, only changed cells are rewritten)
    (function () {
      var bl = new GAcc(), q, base = [0.2, 0.3, 0.1], tip = [0.62, 0.8, 0.32];
      for (q = 0; q < 4; q++) {
        var ang = q * 0.785 + 0.2, bx = Math.cos(ang) * 0.12, bz = Math.sin(ang) * 0.12, px = -Math.sin(ang) * 0.05, pz = Math.cos(ang) * 0.05, bend = 0.12;
        var a0 = [bx - px, 0, bz - pz], a1 = [bx + px, 0, bz + pz], m0 = [bx * 1.1 - px * 0.6, 0.28, bz * 1.1 - pz * 0.6], m1 = [bx * 1.1 + px * 0.6, 0.28, bz * 1.1 + pz * 0.6], tp = [bx * 1.5 + bend * Math.cos(ang), 0.62, bz * 1.5 + bend * Math.sin(ang)];
        var cm = [0.38, 0.55, 0.2];
        bl.tri(a0, a1, m1, [base, base, cm]); bl.tri(a0, m1, m0, [base, cm, cm]); bl.tri(m0, m1, tp, [cm, cm, tip]);
      }
      var gGeo = bl.build();
      S.grassMat = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide });
      S.GW = 44; S.grass = inst(gGeo, S.grassMat, S.GW * S.GW, false);
      S.grassCell = new Int32Array(S.GW * S.GW * 2).fill(-99999);
      S.optional.push(S.grass);
    })();

    // swamp mist banks (soft sprites on vertical planes, slowly drifting)
    (function () {
      var mb = new Builder(), q, mt = makeMistTexture();
      for (q = 0; q < 46; q++) {
        var mxp = dr(-446, -352), mzp = dr(-420, 420), myw = dr(0, 3.14), mw2 = dr(10, 22), my0 = dr(-0.2, 0.8), mhh = dr(2.2, 4.2);
        var cs2 = Math.cos(myw) * mw2 / 2, sn2 = Math.sin(myw) * mw2 / 2;
        mb.quad([mxp - cs2, my0, mzp - sn2], [mxp + cs2, my0, mzp + sn2], [mxp + cs2, my0 + mhh, mzp + sn2], [mxp - cs2, my0 + mhh, mzp - sn2], [0, 0, 1], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]);
      }
      S.mistMat = new THREE.MeshBasicMaterial({ map: mt, color: 0xdfeee4, transparent: true, depthWrite: false, opacity: 0.0, side: THREE.DoubleSide });
      S.mist = new THREE.Mesh(mb.build(), S.mistMat); S.mist.renderOrder = 3; S.mist.frustumCulled = false; scene.add(S.mist); S.optional.push(S.mist); S.mist.userData.hiOnly = true;
    })();

    // volumetric-looking clouds: instanced soft billboards (one draw call), shaded top-lit / bottom-dark, tinted by the sky colour
    (function () {
      var CN = 84, cgeo = new THREE.InstancedBufferGeometry(), offs = new Float32Array(CN * 3), scl = new Float32Array(CN * 3), c, p, n = 0;
      cgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
      cgeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
      for (c = 0; c < 15 && n < CN; c++) {
        var ca = drnd() * 6.2832, cr = 260 + drnd() * 520, cx0 = Math.cos(ca) * cr, cz0 = Math.sin(ca) * cr, cy0 = 150 + drnd() * 150, big = 0.6 + drnd() * 0.8, th = 0.2 + c / 15 * 0.8;
        for (p = 0; p < 6 && n < CN; p++, n++) {
          offs[n * 3] = cx0 + (drnd() - 0.5) * 220 * big; offs[n * 3 + 1] = cy0 + (drnd() - 0.4) * 36; offs[n * 3 + 2] = cz0 + (drnd() - 0.5) * 120 * big;
          scl[n * 3] = (70 + drnd() * 90) * big; scl[n * 3 + 1] = (26 + drnd() * 28) * big; scl[n * 3 + 2] = th;
        }
      }
      cgeo.setAttribute('off', new THREE.InstancedBufferAttribute(offs, 3)); cgeo.setAttribute('scl', new THREE.InstancedBufferAttribute(scl, 3));
      cgeo.instanceCount = n;
      S.cloudMat = new THREE.ShaderMaterial({
        uniforms: { map: { value: makeCloudTexture() }, cam: { value: new THREE.Vector3() }, time: { value: 0 }, col: { value: new THREE.Color(0xffffff) }, cover: { value: 0.5 }, op: { value: 1 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0xffffff) } },
        vertexShader: 'attribute vec3 off; attribute vec3 scl; uniform vec3 cam; uniform float time; varying vec2 vUv; varying float vT; varying float vD; varying vec3 vDir;' +
          'void main(){ vUv = uv; vT = scl.z; vec3 w = off; w.x = cam.x + mod(off.x - cam.x + time*2.2 + 1000.0, 2000.0) - 1000.0; w.z = cam.z + mod(off.z - cam.z + time*0.7 + 1000.0, 2000.0) - 1000.0;' +
          ' vDir = normalize(w - vec3(cam.x, 0.0, cam.z)); vD = length(w.xz - cam.xz);' +
          ' vec4 mv = viewMatrix * vec4(w, 1.0); mv.xy += position.xy * scl.xy; gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform sampler2D map; uniform vec3 col; uniform float cover; uniform float op; uniform vec3 sunDir; uniform vec3 sunCol; varying vec2 vUv; varying float vT; varying float vD; varying vec3 vDir;' +
          'void main(){ if (vT > cover) discard; vec4 t = texture2D(map, vUv); float s = max(dot(normalize(vDir + vec3(0.0,0.35,0.0)), normalize(sunDir)), 0.0);' +
          ' vec3 c = t.rgb * col + sunCol * pow(s, 4.0) * 0.45 * t.a;' +
          ' float fade = 1.0 - smoothstep(620.0, 940.0, vD);' +
          ' gl_FragColor = vec4(c, t.a * 0.85 * op * fade * smoothstep(0.0, 0.12, (cover - vT) + 0.12)); }',
        transparent: true, depthWrite: false, fog: false
      });
      var cm = new THREE.Mesh(cgeo, S.cloudMat); cm.frustumCulled = false; cm.renderOrder = -500; scene.add(cm); S.clouds = cm; S.optional.push(cm);
    })();

    // sun halo + crepuscular rays, moon disc + halo (billboards placed on the sky sphere in followCamera)
    (function () {
      var gt = S.glowTex, pl = new THREE.PlaneGeometry(1, 1);
      function bb2(map, color, add) { var m = new THREE.MeshBasicMaterial({ map: map, color: color, transparent: true, depthWrite: false, fog: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, opacity: 0 }); return m; }
      S.sunHaloMat = bb2(gt, 0xffe6b0, true); S.sunHalo = new THREE.Mesh(pl, S.sunHaloMat); S.sunHalo.renderOrder = -900; S.sunHalo.frustumCulled = false; scene.add(S.sunHalo);
      S.rayMat = bb2(makeRayTexture(), 0xffe9c0, true); S.rays = new THREE.Mesh(pl, S.rayMat); S.rays.renderOrder = -899; S.rays.frustumCulled = false; scene.add(S.rays);
      S.moonHaloMat = bb2(gt, 0x9ab8ff, true); S.moonHalo = new THREE.Mesh(pl, S.moonHaloMat); S.moonHalo.renderOrder = -990; S.moonHalo.frustumCulled = false; scene.add(S.moonHalo);
      S.moonDiscMat = bb2(makeMoonTexture(), 0xffffff, false); S.moonDisc = new THREE.Mesh(pl, S.moonDiscMat); S.moonDisc.renderOrder = -989; S.moonDisc.frustumCulled = false; scene.add(S.moonDisc);
      if (S.moon) S.moon.visible = false;
    })();

    // rain streaks (GPU animated, follows camera)
    var NR = 2400, rp0 = new Float32Array(NR * 2 * 3), re = new Float32Array(NR * 2);
    for (i = 0; i < NR; i++) {
      var rx = drnd() * 50, ry = drnd() * 28, rz = drnd() * 50;
      for (k = 0; k < 2; k++) { rp0[(i * 2 + k) * 3] = rx; rp0[(i * 2 + k) * 3 + 1] = ry; rp0[(i * 2 + k) * 3 + 2] = rz; re[i * 2 + k] = k; }
    }
    var rgm = new THREE.BufferGeometry();
    rgm.setAttribute('position', new THREE.BufferAttribute(rp0, 3));
    rgm.setAttribute('endp', new THREE.BufferAttribute(re, 1));
    S.rainN = NR;
    S.rainMat = new THREE.ShaderMaterial({
      uniforms: { cam: { value: new THREE.Vector3() }, time: { value: 0 }, alpha: { value: 0 }, tint: { value: new THREE.Color(0xbfd0e8) } },
      vertexShader: 'attribute float endp; uniform vec3 cam; uniform float time; varying float vA;' +
        'void main(){ vec3 p = position; p.y = mod(p.y - time*24.0, 28.0);' +
        ' vec3 w; w.x = cam.x + mod(p.x - cam.x, 50.0) - 25.0; w.z = cam.z + mod(p.z - cam.z, 50.0) - 25.0; w.y = p.y;' +
        ' float fade = 1.0 - smoothstep(8.0, 25.0, length(vec2(w.x-cam.x, w.z-cam.z)));' +
        ' w.y += endp*0.9; w.x += endp*0.12; vA = mix(0.75, 0.1, endp) * fade;' +
        ' gl_Position = projectionMatrix * viewMatrix * vec4(w,1.0); }',
      fragmentShader: 'uniform float alpha; uniform vec3 tint; varying float vA; void main(){ gl_FragColor = vec4(tint, vA*alpha); }',
      transparent: true, depthWrite: false
    });
    S.rain = new THREE.LineSegments(rgm, S.rainMat); S.rain.frustumCulled = false; S.rain.renderOrder = 5; S.rain.visible = false;
    scene.add(S.rain);
  }

  function updateTraffic(force) {
    if (!S.lens) return;
    var n, c = S.tmpC || (S.tmpC = new THREE.Color()), arr = S.tlGlowCol.array, dirty = false, st, code, cn, i, cc;
    var NZ = ZL.length, NT = XL.length * NZ;
    for (n = 0; n < NT; n++) {
      st = tlStates(worldTime, tlOffset(Math.floor(n / NZ), n % NZ));
      code = st.ns * 3 + st.ew;
      if (!force && S.tlLast[n] === code) continue;
      S.tlLast[n] = code;
      for (cn = 0; cn < 4; cn++) {
        i = n * 4 + cn;
        c.setHex(TL_COL[st.ns]); S.lens.setColorAt(i * 2, c);
        c.setHex(TL_COL[st.ew]); S.lens.setColorAt(i * 2 + 1, c);
        cc = TL_RGB[st.ns]; arr[i * 6] = cc[0]; arr[i * 6 + 1] = cc[1]; arr[i * 6 + 2] = cc[2];
        cc = TL_RGB[st.ew]; arr[i * 6 + 3] = cc[0]; arr[i * 6 + 4] = cc[1]; arr[i * 6 + 5] = cc[2];
      }
      dirty = true;
    }
    if (dirty) { if (S.lens.instanceColor) S.lens.instanceColor.needsUpdate = true; S.tlGlowCol.needsUpdate = true; }
  }

  function updateBoats(t) {
    if (!S.boats) return;
    var i, b, d = S.dummy;
    for (i = 0; i < S.boatN; i++) {
      b = S.boatData[i];
      d.position.set(b.x + Math.sin(t * 0.07 + b.ph) * b.d, -0.35 + Math.sin(t * 0.9 + b.ph) * 0.12, b.z);
      d.scale.set(b.s, b.s, b.s);
      d.rotation.set(Math.sin(t * 0.7 + b.ph) * 0.03, b.yaw + Math.sin(t * 0.05 + b.ph) * 0.1, Math.sin(t * 0.8 + b.ph * 2) * 0.05);
      d.updateMatrix(); S.boats.setMatrixAt(i, d.matrix);
    }
    S.boats.instanceMatrix.needsUpdate = true;
  }

  function updatePalms(t, rain) {
    var pf = S.palmFronds; if (!pf) return;
    var NF = S.NF, i, k, P, d = S.dummy, gust = 1 + rain * 1.8, ph;
    var cam = S.camera || Game.camera, cx = cam ? cam.position.x : 0, cz = cam ? cam.position.z : 0, full = !S.palmInit;
    S.palmInit = true;
    for (i = 0; i < palms.length; i++) {
      P = palms[i];
      if (!full) { var ddx = P.x - cx, ddz = P.z - cz; if (ddx * ddx + ddz * ddz > 170 * 170) continue; }   // far palms keep their pose
      ph = t * 1.3 + P.x * 0.05 + P.z * 0.03;
      for (k = 0; k < NF; k++) {
        d.position.set(P.fx, 7.0 * P.s, P.fz); d.scale.set(P.s, P.s, P.s);
        d.rotation.set(-0.12 + Math.sin(ph + k * 0.9) * 0.07 * gust + Math.sin(t * 0.5 + P.r) * 0.03, P.r + k * 0.7854 + Math.sin(ph * 0.7) * 0.05 * gust, 0);
        d.updateMatrix(); pf.setMatrixAt(i * NF + k, d.matrix);
      }
    }
    pf.instanceMatrix.needsUpdate = true;
  }

  // ---------- day/night ----------
  function applyTime(t) {
    var a = (t - 0.25) * Math.PI * 2;
    var sx = Math.cos(a), sy = Math.sin(a), sz = 0.35, l = Math.sqrt(sx * sx + sy * sy + sz * sz);
    sx /= l; sy /= l; sz /= l;
    world.sunDir.x = sx; world.sunDir.y = sy; world.sunDir.z = sz;
    var e = sy;
    var day = smooth(-0.08, 0.3, e);
    var dusk = clamp(1 - Math.abs(e) / 0.3, 0, 1);
    var gold = e > 0 ? clamp(1 - e / 0.7, 0, 1) : 0;     // warm golden-hour weighting
    var night = clamp((0.05 - e) / 0.2, 0, 1);
    var rain = (Game.state && Game.state.weather) ? Game.state.weather.rain : 0;
    world.nightFactor = night;
    if (!S.hemi) return;
    var warm = clamp(dusk * 0.85 + gold * 0.5, 0, 1);

    cTop.copy(cNightTop).lerp(cDayTop, day).lerp(cDuskTop, clamp(dusk * 0.6 + gold * 0.3, 0, 1));
    cHor.copy(cNightHor).lerp(cDayHor, day).lerp(cDuskHor, warm);
    cAway.copy(cHor).lerp(cPink, clamp(dusk * 0.8 + gold * 0.35, 0, 1) * (1 - night)).lerp(cNightHor, night * 0.8);
    cSunCol.setHex(0xffe2b0).lerp(cTmp.setHex(0xff6a30), clamp(dusk + gold * 0.6, 0, 1));
    // rain greys the sky
    var lum = 0.25 + 0.75 * clamp(day + dusk * 0.6, 0, 1);
    if (rain > 0) {
      cTmp2.copy(cGrey).multiplyScalar(lum * 0.8);
      cTop.lerp(cTmp2, rain * 0.75); cHor.lerp(cTmp2, rain * 0.7); cAway.lerp(cTmp2, rain * 0.7);
    }
    cCloud.setHex(0xffffff).lerp(cTmp.setHex(0xffb080), clamp(dusk + gold * 0.45, 0, 1));
    cCloud.multiplyScalar(0.1 + 0.9 * lum * (1 - night * 0.8));
    if (rain > 0) { cTmp2.setHex(0x5a606a).multiplyScalar(lum); cCloud.lerp(cTmp2, rain * 0.75); }
    var U = S.skyMat.uniforms;
    U.top.value.copy(cTop); U.hor.value.copy(cHor); U.away.value.copy(cAway); U.cloudCol.value.copy(cCloud); U.sunCol.value.copy(cSunCol);
    U.sunDir.value.set(sx, sy, sz);
    U.glow.value = clamp(e + 0.25, 0, 1) * (1 - rain * 0.85);
    U.cover.value = 0.32 + rain * 0.65;
    var sc = Game.scene;
    if (sc) {
      cTmp.copy(cHor).lerp(cAway, 0.25).lerp(cTmp2.setHex(0xf2dcc2), 0.16 * day * (1 - rain));   // warm humid haze
      sc.background.copy(cTmp);
      sc.fog.color.copy(cTmp);
      sc.fog.near = (32 + 26 * day) * (1 - rain * 0.55); sc.fog.far = (380 + 250 * day) * (1 - rain * 0.5);
    }
    // hemisphere (warmer at golden hour, greyer in rain)
    // v3 tuning: brighter, bluer night (like the Neon Harbor reference) so dusk/night stays playable
    S.hemi.color.setHex(0x4a5a9c).lerp(cTmp.setHex(0xbcd8ff), day).lerp(cTmp.setHex(0xffcfa0), gold * 0.5 * day);
    S.hemi.groundColor.setHex(0x2a2a48).lerp(cTmp.setHex(0x5a5a48), day);
    S.hemi.intensity = (0.85 + 0.2 * day) * (1 - rain * 0.15);
    // directional: sun by day, moon by night
    var ldx, ldy, ldz;
    if (e > 0) {
      S.sun.color.setHex(0xff9a58).lerp(cTmp.setHex(0xfff0d6), smooth(0, 0.6, e));
      S.sun.intensity = 0.95 * smooth(-0.02, 0.3, e) * (1 - rain * 0.65);
      ldx = sx; ldy = sy; ldz = sz;
    } else {
      S.sun.color.setHex(0x8fa8ff);
      S.sun.intensity = 0.45 * smooth(0.0, 0.3, -e);
      ldx = -sx; ldy = -sy; ldz = -sz;
    }
    S.ldx = ldx; S.ldy = ldy; S.ldz = ldz;
    // night glow
    var winLit = smooth(0.4, 0.0, e);
    S.bMat.emissiveIntensity = winLit * 1.25;
    if (S.shopMat) { var shl = 0.2 + 0.8 * winLit; S.shopMat.color.setRGB(shl, shl, shl); }
    if (S.glossMat) {
      var gl = clamp(0.05 + dusk * 0.3 + night * 0.55 + rain * 0.6, 0, 1);
      S.glossMat.specular.setRGB(gl * 0.95, gl * 0.95, gl);
      S.glossMat.shininess = 38 + rain * 40;
    }
    var rdr2 = Game.renderer;
    if (rdr2) rdr2.toneMappingExposure = 1.12 + 0.3 * night + 0.1 * dusk - rain * 0.08;
    S.lampMat.color.setHex(0x555555).lerp(cTmp.setHex(0xffe6a0), night);
    S.poolMat.opacity = night * 0.4 * (1 + rain * 0.4);
    S.starMat.opacity = clamp((night - 0.35) / 0.65, 0, 1) * (1 - rain);
    S.moon.visible = false;
    if (S.signMat) { var sl = 0.72 + 0.28 * clamp(night + dusk * 1.4, 0, 1); S.signMat.color.setRGB(sl, sl, sl); }
    if (S.glowLampMat) S.glowLampMat.uniforms.opacity.value = clamp(night + dusk * 0.5 + rain * 0.2 * (1 - day), 0, 1) * 0.9;
    // wetness
    var wet = 1 - rain * 0.28;
    S.baseMat.color.setRGB(wet, wet, wet + rain * 0.03);
    var gw = 1 - rain * 0.22; S.groundMat.color.setRGB(gw, gw, gw);
    S.bMat.color.setRGB(1 - rain * 0.2, 1 - rain * 0.2, 1 - rain * 0.17);
    if (S.puddleMat) S.puddleMat.opacity = clamp(rain * 1.4 - 0.15, 0, 0.8);
    if (S.puddles) S.puddles.visible = rain > 0.12 && !S.low;
    // ocean tint
    cWater.setHex(0x07142a).lerp(cTmp.setHex(0x138fa6), day).lerp(cTmp.setHex(0x2d5f9f), clamp(dusk * 0.6 + gold * 0.2, 0, 1));
    if (rain > 0) cWater.lerp(cTmp.setHex(0x3a4a5a), rain * 0.5);
    var WU = S.waterMat.uniforms;
    WU.deep.value.copy(cWater);
    WU.skyTop.value.copy(cTop); WU.skyHor.value.copy(cHor).lerp(cAway, 0.3);
    WU.sunDir.value.set(ldx, Math.max(ldy, 0.05), ldz);
    if (e > 0) WU.sunCol.value.copy(cSunCol).multiplyScalar(clamp(e * 4, 0, 1) * (1 - rain * 0.7));
    else WU.sunCol.value.setHex(0x8fa8ff).multiplyScalar(0.35 * smooth(0.0, 0.3, -e) * (1 - rain));
    WU.night.value = clamp(night + dusk * 0.4, 0, 1); WU.rain.value = rain;
    WU.neon.value.setRGB(0.22, 0.06, 0.2);
    S.foamMat.uniforms.lum.value = 0.25 + 0.75 * clamp(day + dusk * 0.5, 0, 1);
    S.foamMat.uniforms.shallow.value.setHex(0x3fd6c6).multiplyScalar(0.3 + 0.7 * day);
    if (S.gMat) { S.gMat.emissiveIntensity = winLit * 1.3; var gw2 = 1 - rain * 0.15; S.gMat.color.setRGB(gw2, gw2, gw2); }
    if (S.intMat) { var il = 0.4 + 0.6 * winLit; S.intMat.color.setRGB(il, il * 0.98, il * 0.94); }
    if (S.nameMat) { var nl2 = 0.68 + 0.32 * clamp(night + dusk * 1.4, 0, 1); S.nameMat.color.setRGB(nl2, nl2, nl2); }
    if (S.reflMat) { S.reflMat.opacity = (0.12 + 0.5 * day) * (1 - night * 0.8); S.reflMat.color.copy(cHor).lerp(cTmp.setHex(0xffffff), 0.45); }
    if (S.swMat) S.swMat.color.setRGB(wet, wet, wet + rain * 0.03);
    if (S.lawnMat) { S.lawnMat.color.setRGB(gw, gw, gw); }
    if (S.leafMat) { var lw = 1 - rain * 0.18; S.leafMat.color.setRGB(lw, lw, lw); }
    if (S.grassMat) { var lw2 = 1 - rain * 0.2; S.grassMat.color.setRGB(lw2, lw2, lw2); }
    if (S.cloudMat) { var CU = S.cloudMat.uniforms; CU.col.value.copy(cCloud).multiplyScalar(1.1); CU.cover.value = 0.25 + rain * 0.7 + (1 - day) * 0.1; CU.sunDir.value.set(sx, sy, sz); CU.sunCol.value.copy(cSunCol).multiplyScalar(0.8 * (1 - night)); }
    if (S.mistMat) { S.mistMat.opacity = (0.16 + 0.2 * night + 0.12 * rain) * (0.5 + 0.5 * (1 - day * 0.6)); S.mistMat.color.copy(cHor).lerp(cTmp.setHex(0xe8f4ea), 0.5).multiplyScalar(0.55 + 0.45 * day); }
    if (S.sunHaloMat) {
      var sgl = clamp(e * 4 + 0.35, 0, 1) * (1 - rain * 0.85);
      S.sunHaloMat.opacity = 0.5 * sgl; S.sunHaloMat.color.copy(cSunCol);
      S.rayMat.opacity = (0.1 + 0.34 * clamp(1 - e * 1.6, 0, 1)) * sgl; S.rayMat.color.copy(cSunCol);
      var mv = clamp((-e - 0.02) * 6, 0, 1) * (1 - rain * 0.85);
      S.moonDiscMat.opacity = mv; S.moonHaloMat.opacity = 0.45 * mv;
    }
    if (S.neonMat) { var nl = 0.55 + 0.75 * clamp(night + dusk * 1.2, 0, 1); S.neonMat.color.setRGB(nl, nl, nl); }
    if (S.swimMat) S.swimMat.emissive.setHex(0x062a36).lerp(cTmp.setHex(0x1aa8d0), night * 0.8);
  }

  // shadow camera follows the player; target snapped to shadow texels to avoid shimmering
  function updateShadow() {
    var sun = S.sun; if (!sun) return;
    var pl = Game.state && Game.state.player && Game.state.player.pos;
    var tx = pl ? pl.x : 0, ty = 0, tz = pl ? pl.z : 0;
    var dx = S.ldx, dy = S.ldy, dz = S.ldz;
    var rl = Math.sqrt(dx * dx + dz * dz), rx, rz;
    if (rl < 1e-3) { rx = 1; rz = 0; } else { rx = dz / rl; rz = -dx / rl; }
    var ux = dy * rz, uy = dz * rx - dx * rz, uz = -dy * rx;
    var TEX = 80 / 2048;
    var tr = tx * rx + tz * rz, tu = tx * ux + ty * uy + tz * uz;
    var sr = Math.round(tr / TEX) * TEX - tr, su = Math.round(tu / TEX) * TEX - tu;
    tx += rx * sr + ux * su; ty += uy * su; tz += rz * sr + uz * su;
    sun.target.position.set(tx, ty, tz);
    sun.position.set(tx + dx * 150, ty + dy * 150, tz + dz * 150);
  }

  // v8: quality 'low' | 'mid' | 'high' (Game.settings.quality). low: no grass/detail/clouds/gloss, no shadows; mid: shadows + grass, no gloss/wear/reflections/mist, shorter detail range
  function qLevel() { var q = (Game.settings || {}).quality; return q === 'low' ? 'low' : (q === 'mid' || q === 'medium' ? 'mid' : 'high'); }
  function applySettings() {
    var st = Game.settings || {}, lv = qLevel(), low = lv === 'low';
    var sh = st.shadows !== false && !low;
    if (S.shOn !== sh) { S.shOn = sh; S.sun.castShadow = sh; }
    if (S.qlv !== lv) {
      S.qlv = lv; S.low = low; S.lodK = lv === 'high' ? 1 : (lv === 'mid' ? 0.7 : 0.5);
      for (var i = 0; i < S.optional.length; i++) {
        var o = S.optional[i]; if (!o) continue;
        o.userData.qvis = lv === 'high' || (lv === 'mid' && !o.userData.hiOnly);
        o.visible = o.userData.qvis;
      }
      if (S.puddles) S.puddles.visible = !low && Game.state.weather && Game.state.weather.rain > 0.12;
      S.lodT = 0;
    }
  }
  function updateLod(dt) {
    var l = S.lod, cam = S.camera || Game.camera, sc = Game.scene;
    if (!l || !cam) return;
    S.lodT = (S.lodT || 0) - dt; if (S.lodT > 0) return; S.lodT = 0.25;
    var p = cam.position, k = S.lodK || 1, fg = (sc && sc.fog) ? sc.fog.far + 15 : 600, i, e, dx, dy, dz, d, far, near, qv;
    for (i = 0; i < l.length; i++) {
      e = l[i]; dx = p.x - e.cx; dy = p.y - e.cy; dz = p.z - e.cz;
      d = Math.sqrt(dx * dx + dy * dy + dz * dz) - e.r;
      far = e.far === 'fog' ? fg : e.far * k;
      near = d < far;
      qv = e.m.userData.qvis; if (qv === undefined) qv = true;
      e.m.visible = near && qv;
    }
  }
  // public: Game.world.setQuality('low'|'mid'|'high') - also callable by main.js; settings object stays the single source of truth
  function setQualityLevel(level) {
    if (level !== 'low' && level !== 'mid' && level !== 'high') level = 'high';
    var st = Game.settings || (Game.settings = {});
    st.quality = level; st.shadows = level !== 'low';
    if (S.sun && !INT.cur) { applySettings(); updateLod(9); }
    return level;
  }

  function updateRain() {
    var w = Game.state.weather, r = w ? w.rain : 0;
    if (!S.rain) return;
    var vis = r > 0.03;
    S.rain.visible = vis;
    if (!vis) return;
    var n = Math.floor(S.rainN * r * (S.low ? 0.35 : 1));
    S.rain.geometry.setDrawRange(0, n * 2);
    var cam = S.camera || Game.camera;
    if (cam) S.rainMat.uniforms.cam.value.copy(cam.position);
    S.rainMat.uniforms.time.value = S.time % 1000;
    S.rainMat.uniforms.alpha.value = 0.55 + 0.3 * r;
  }

  // ---------- v8 runtime: grass ring buffer, clouds, sun/moon billboards ----------
  function h2d(a, b, s) { var n = Math.sin(a * 127.1 + b * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); }
  function grassKind(x, z) {   // 0 none, 1 lawn, 2 park, 3 swamp, 4 dune
    if (x < -346) { if (x < -421 || Math.abs(x + 398) < 8 || isWater(x, z)) return 0; return 3; }
    if (x > 316) return (x > 328 && x < 349) ? 4 : 0;
    if (z > 364 && z < 446) { if (Math.abs(z - 405) < 8 || x > 258) return 0; return 1; }
    if (x >= -340 && x <= 260 && z >= -340 && z <= 340) {
      var bi = Math.round((x + 300) / 100), bj = Math.round((z + 300) / 100);
      if (bi < 0 || bi > 5 || bj < 0 || bj > 6) return 0;
      var B = blocks[bi * 7 + bj]; if (!B) return 0;
      var dx = Math.abs(x - B.cx), dz = Math.abs(z - B.cz);
      if (B.park) return (dx <= 39 && dz <= 39 && dx > 3.5 && dz > 3.5) ? 2 : 0;
      if (B.type === 'suburb') return (dx <= 33 && dz <= 33) ? 1 : 0;
    }
    return 0;
  }
  function updateGrass() {
    var g = S.grass; if (!g) return;
    var cam = S.camera || Game.camera; if (!cam) return;
    var ci = Math.floor(cam.position.x), cj = Math.floor(cam.position.z);
    if (S.gci === ci && S.gcj === cj) return;
    S.gci = ci; S.gcj = cj;
    var W = S.GW, i0 = ci - W / 2, j0 = cj - W / 2, si, sj, cx, cz, idx, wx, wz, kind, d = S.dummy, c = S.grassCol || (S.grassCol = new THREE.Color()), sc, vv;
    for (si = 0; si < W; si++) {
      cx = i0 + (((si - i0) % W) + W) % W;
      for (sj = 0; sj < W; sj++) {
        cz = j0 + (((sj - j0) % W) + W) % W; idx = si * W + sj;
        if (S.grassCell[idx * 2] === cx && S.grassCell[idx * 2 + 1] === cz) continue;
        S.grassCell[idx * 2] = cx; S.grassCell[idx * 2 + 1] = cz;
        wx = cx + 0.1 + h2d(cx, cz, 1) * 0.8; wz = cz + 0.1 + h2d(cx, cz, 2) * 0.8;
        kind = grassKind(wx, wz);
        if (kind === 4 && h2d(cx, cz, 3) > 0.3) kind = 0;
        if (kind === 3 && h2d(cx, cz, 3) > 0.75) kind = 0;
        if (kind && collide(wx, wz, 0.35)) kind = 0;
        if (!kind) { d.position.set(0, -50, 0); d.scale.set(0.001, 0.001, 0.001); d.rotation.set(0, 0, 0); }
        else {
          vv = h2d(cx, cz, 4); sc = kind === 3 ? 1.1 + vv * 1.3 : (kind === 2 ? 0.8 + vv * 0.7 : (kind === 4 ? 0.7 + vv * 0.5 : 0.55 + vv * 0.6));
          d.position.set(wx, 0.06, wz); d.scale.set(sc * 1.1, sc, sc * 1.1); d.rotation.set(0, h2d(cx, cz, 5) * 6.28, 0);
          if (kind === 3) c.setRGB(0.55 + vv * 0.3, 0.7 + vv * 0.2, 0.45); else if (kind === 4) c.setRGB(1.1, 1.0 + vv * 0.15, 0.62); else if (kind === 2) c.setRGB(0.8 + vv * 0.3, 1.0 + vv * 0.2, 0.7); else c.setRGB(0.85 + vv * 0.3, 1.0 + vv * 0.15, 0.72);
          if (g.setColorAt) g.setColorAt(idx, c);
        }
        d.updateMatrix(); g.setMatrixAt(idx, d.matrix);
      }
    }
    g.instanceMatrix.needsUpdate = true; if (g.instanceColor) g.instanceColor.needsUpdate = true;
  }

  function followCamera() {
    var cam = S.camera || Game.camera;
    if (!cam || !S.sky) return;
    var p = cam.position, R = S.skyR;
    S.sky.position.copy(p); S.stars.position.copy(p);
    S.moon.position.set(p.x - world.sunDir.x * R * 0.85, p.y - world.sunDir.y * R * 0.85, p.z - world.sunDir.z * R * 0.85);
    if (S.sunHalo) {
      var sd = world.sunDir, k = R * 0.88;
      S.sunHalo.position.set(p.x + sd.x * k, p.y + sd.y * k, p.z + sd.z * k); S.sunHalo.lookAt(p); S.sunHalo.scale.set(R * 0.62, R * 0.62, 1);
      S.rays.position.copy(S.sunHalo.position); S.rays.lookAt(p); S.rays.rotateZ(S.time * 0.02); S.rays.scale.set(R * 1.5, R * 1.5, 1);
      S.moonDisc.position.set(p.x - sd.x * R * 0.85, p.y - sd.y * R * 0.85, p.z - sd.z * R * 0.85); S.moonDisc.lookAt(p); S.moonDisc.scale.set(R * 0.075, R * 0.075, 1);
      S.moonHalo.position.copy(S.moonDisc.position); S.moonHalo.lookAt(p); S.moonHalo.scale.set(R * 0.4, R * 0.4, 1);
    }
  }

  // =====================================================================
  //  v8.1 可進入的室內場景（口袋室內：地圖外 z=3000 一排，進入時隱藏城市、離開時完整還原）
  // =====================================================================
  var IZ = 3000, IX0 = -300, IDX = 50;
  var IKD = {
    convenience: { W: 14, D: 10, H: 3.4 }, gas: { W: 12, D: 9, H: 3.4 }, gun: { W: 12, D: 9, H: 3.6 },
    clothes: { W: 14, D: 10, H: 3.6 }, cafe: { W: 12, D: 9, H: 3.5 }, safehouse: { W: 14, D: 10, H: 3.0 }, bank: { W: 16, D: 11, H: 3.8 }
  };
  var INT = { list: [], byId: {}, cur: null, root: null, hid: [], cols: [], q: [], t: 0, M: null, pm: null, tv: null, lights: [], flick: [] };
  (function genInteriors() {
    function mk(id, kind, nameZh, name, door, yaw, owner, theme) {
      var d = IKD[kind], idx = INT.list.length, cx = IX0 + idx * IDX, cz = IZ, hw = d.W / 2, hd = d.D / 2;
      function L(x, z, yw) { return { x: cx + x, z: cz + z, yaw: yw }; }
      var r = {
        id: id, kind: kind, nameZh: nameZh, name: name, owner: owner || null, theme: theme || kind, idx: idx,
        doorOutside: { x: door.x, z: door.z, yaw: yaw },
        spawn: L(0, hd - 2.4, Math.PI), exit: { x: cx, z: cz + hd - 0.9 },
        counter: null, clerk: null, wardrobe: null, bed: null,
        center: { x: cx, z: cz }, size: { w: d.W, d: d.D, h: d.H },
        bounds: { minX: cx - hw, maxX: cx + hw, minZ: cz - hd, maxZ: cz + hd }, customers: []
      };
      if (kind === 'convenience') { r.counter = L(0, -1.9, Math.PI); r.clerk = L(0, -4.1, 0); r.customers = [L(-1.6, 1.0, 0), L(1.6, 0.5, 0), L(5.8, 1.5, 0)]; }
      else if (kind === 'gas') { r.counter = L(0, -1.4, Math.PI); r.clerk = L(0, -3.6, 0); r.customers = [L(-1.6, 1.0, 0), L(1.6, 0.5, 0)]; }
      else if (kind === 'gun') { r.counter = L(0, -1.4, Math.PI); r.clerk = L(0, -3.5, 0); r.customers = [L(-3.5, 1.0, 0), L(3.5, 1.0, 0)]; }
      else if (kind === 'clothes') { r.counter = L(4.0, 1.4, Math.PI / 2); r.clerk = L(6.05, 1.4, -Math.PI / 2); r.wardrobe = L(2.0, -3.4, Math.PI); r.customers = [L(-3, 2.5, 0), L(-0.5, -1.8, 0), L(3, -0.5, 0)]; }
      else if (kind === 'cafe') { r.counter = L(0, -1.8, Math.PI); r.clerk = L(0, -3.8, 0); r.customers = [L(-4.2, 1.6, 0), L(4.2, 1.6, 0)]; }
      else if (kind === 'bank') { r.counter = L(0, -1.5, Math.PI); r.clerk = L(0, -3.0, 0); r.vault = L(5.2, -3.7, 0); r.guard = L(-5.8, 2.4, Math.PI / 2); r.customers = [L(-2.5, 1.2, 0), L(2.5, 0.6, 0), L(-4.5, 0.4, 0)]; }
      else { r.bed = L(3.6, -3.2, Math.PI / 2); r.wardrobe = L(-5.2, -3.8, -Math.PI / 2); }
      INT.list.push(r); INT.byId[id] = r;
    }
    for (var i = 0; i < shops.length; i++) {
      var s = shops[i];
      mk(s.id, s.type === 'cafe' ? 'cafe' : s.type, s.nameZh, s.name, s.door, s.counter && typeof s.counter.yaw === 'number' ? s.counter.yaw : 0, null, s.type);
    }
    var SY = { lucia_apartment: Math.PI / 2, jason_house: 0, sawgrass_stilt: Math.PI / 2 }, TH = { lucia_apartment: 'lucia', jason_house: 'jason', sawgrass_stilt: 'stilt' };
    for (var k = 0; k < safehouses.length; k++) {
      var h = safehouses[k];
      mk(h.id, 'safehouse', h.nameZh, h.name, h.door, SY[h.id] || 0, h.owner, TH[h.id] || 'lucia');
    }
  })();

  // ---------- builders / helpers (no THREE at load) ----------
  var IB = { M: null, E: null, D: null, G: null, cols: [], cx: 0, cz: 0, rg: null, lights: [], dec: null, rec: null, night: false, tvRect: null };
  function cellRect(i) { var cx = i % 4, cy = (i / 4) | 0, e = 0.004; return [cx / 4 + e, 1 - (cy + 1) / 4 + e, (cx + 1) / 4 - e, 1 - cy / 4 - e]; }
  function uvR(R) { return [[R[0], R[1]], [R[2], R[1]], [R[2], R[3]], [R[0], R[3]]]; }
  function facePts(axis, sg, f, a0, a1, b0, b1) {
    if (axis === 'x') return sg > 0 ? [[f, b0, a1], [f, b0, a0], [f, b1, a0], [f, b1, a1]] : [[f, b0, a0], [f, b0, a1], [f, b1, a1], [f, b1, a0]];
    if (axis === 'z') return sg > 0 ? [[a0, b0, f], [a1, b0, f], [a1, b1, f], [a0, b1, f]] : [[a1, b0, f], [a0, b0, f], [a0, b1, f], [a1, b1, f]];
    return sg > 0 ? [[a0, f, b1], [a1, f, b1], [a1, f, b0], [a0, f, b0]] : [[a0, f, b0], [a1, f, b0], [a1, f, b1], [a0, f, b1]];
  }
  // tiled textured/plain rectangle on an axis-aligned plane (axis 'x'|'y'|'z', sg = normal sign)
  function plane(B, axis, sg, f, a0, a1, b0, b1, cell, col, tw, th, shade) {
    var plain = !cell, na = 1, nb = 1;
    if (!plain) { na = Math.max(1, Math.round(Math.abs(a1 - a0) / (tw || 1))); nb = Math.max(1, Math.round(Math.abs(b1 - b0) / (th || tw || 1))); }
    var R = cellRect(plain ? 0 : cell), uv = uvR(R), nrm = axis === 'x' ? [sg, 0, 0] : (axis === 'y' ? [0, sg, 0] : [0, 0, sg]);
    for (var i = 0; i < na; i++) for (var j = 0; j < nb; j++) {
      var pts = facePts(axis, sg, f, a0 + (a1 - a0) * i / na, a0 + (a1 - a0) * (i + 1) / na, b0 + (b1 - b0) * j / nb, b0 + (b1 - b0) * (j + 1) / nb), c;
      if (shade) { c = []; for (var k = 0; k < 4; k++) c.push(mulc(col, shade(pts[k][0], pts[k][1], pts[k][2]))); } else c = col;
      B.quad(pts[0], pts[1], pts[2], pts[3], nrm, uv, c);
    }
  }
  function floorShade(x, y, z) { return 0.72 + 0.28 * Math.min(1, y / 0.9); }
  // closed box (5 faces). mask letters: N(-z) S(+z) E(+x) W(-x) T(top). cell 0/undefined = plain colour.
  function bx(B, x0, y0, z0, x1, y1, z1, col, cell, tile, mask, colTop) {
    mask = mask || 'NSEWT'; tile = tile || 1;
    var sh = (y0 < 0.2 && y1 - y0 > 0.35) ? floorShade : null, T = colTop || col;
    if (mask.indexOf('S') >= 0) plane(B, 'z', 1, z1, x0, x1, y0, y1, cell, col, tile, tile, sh);
    if (mask.indexOf('N') >= 0) plane(B, 'z', -1, z0, x0, x1, y0, y1, cell, col, tile, tile, sh);
    if (mask.indexOf('E') >= 0) plane(B, 'x', 1, x1, z0, z1, y0, y1, cell, col, tile, tile, sh);
    if (mask.indexOf('W') >= 0) plane(B, 'x', -1, x0, z0, z1, y0, y1, cell, col, tile, tile, sh);
    if (mask.indexOf('T') >= 0) plane(B, 'y', 1, y1, x0, x1, z0, z1, cell, T, tile, tile, null);
  }
  function rv(B, x, y, z, nx, ny, nz, c) { B.p.push(x, y, z); B.n.push(nx, ny, nz); B.c.push(c[0], c[1], c[2]); B.u.push(B.du, B.dv); return B.nv++; }
  // tapered tube between two points (smooth normals); r0 at p0, r1 at p1
  function tube(B, x0, y0, z0, x1, y1, z1, r0, r1, seg, col, cap0, cap1) {
    var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-4; dx /= L; dy /= L; dz /= L;
    var ux, uy, uz; if (Math.abs(dy) < 0.9) { ux = -dz; uy = 0; uz = dx; } else { ux = 0; uy = dz; uz = -dy; }
    var ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    var vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux, base = B.nv, i, a, ca, sa, nx, ny, nz;
    for (i = 0; i <= seg; i++) {
      a = i / seg * 6.28319; ca = Math.cos(a); sa = Math.sin(a);
      nx = ux * ca + vx * sa; ny = uy * ca + vy * sa; nz = uz * ca + vz * sa;
      rv(B, x0 + nx * r0, y0 + ny * r0, z0 + nz * r0, nx, ny, nz, col);
      rv(B, x1 + nx * r1, y1 + ny * r1, z1 + nz * r1, nx, ny, nz, col);
    }
    for (i = 0; i < seg; i++) { var q = base + i * 2; B.ix.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
    function cap(px, py, pz, r, sgn) {
      var c0 = rv(B, px, py, pz, dx * sgn, dy * sgn, dz * sgn, mulc(col, 1.08)), b0 = B.nv, k;
      for (k = 0; k <= seg; k++) { var aa = k / seg * 6.28319, c1 = Math.cos(aa), s1 = Math.sin(aa); rv(B, px + (ux * c1 + vx * s1) * r, py + (uy * c1 + vy * s1) * r, pz + (uz * c1 + vz * s1) * r, dx * sgn, dy * sgn, dz * sgn, col); }
      for (k = 0; k < seg; k++) { if (sgn > 0) B.ix.push(c0, b0 + k, b0 + k + 1); else B.ix.push(c0, b0 + k + 1, b0 + k); }
    }
    if (cap0 !== false && r0 > 0.001) cap(x0, y0, z0, r0, -1);
    if (cap1 !== false && r1 > 0.001) cap(x1, y1, z1, r1, 1);
  }
  function vtube(B, x, y0, z, r0, r1, h, seg, col) { tube(B, x, y0, z, x, y0 + h, z, r0, r1, seg || 10, col, true, true); }
  function sphere(B, cx, cy, cz, rx, ry, rz, col, sg, rg) {
    sg = sg || 10; rg = rg || 6; var base = B.nv, i, j;
    for (i = 0; i <= rg; i++) {
      var la = -1.5708 + i / rg * 3.14159, cl = Math.cos(la), sl = Math.sin(la);
      for (j = 0; j <= sg; j++) { var lo = j / sg * 6.28319, nx = cl * Math.cos(lo), nz = cl * Math.sin(lo); rv(B, cx + nx * rx, cy + sl * ry, cz + nz * rz, nx, sl, nz, col); }
    }
    for (i = 0; i < rg; i++) for (j = 0; j < sg; j++) { var a = base + i * (sg + 1) + j, b = a + sg + 1; B.ix.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  // pleated drape (curtain) in the x-y plane at depth z, folds along x. face +z
  function drape(B, x0, x1, y0, y1, z, amp, folds, col) {
    var n = Math.max(8, Math.round(folds * 6)), base = B.nv, i;
    for (i = 0; i <= n; i++) {
      var t = i / n, ph = t * folds * 6.28319, x = x0 + (x1 - x0) * t, zz = z + Math.sin(ph) * amp, sl = Math.cos(ph) * amp * folds * 6.28319 / (x1 - x0);
      var nl = Math.sqrt(1 + sl * sl), sh = 0.78 + 0.22 * Math.cos(ph), c = mulc(col, sh);
      rv(B, x, y0, zz, -sl / nl, 0, 1 / nl, mulc(c, 0.85)); rv(B, x, y1, zz, -sl / nl, 0, 1 / nl, c);
    }
    for (i = 0; i < n; i++) { var q = base + i * 2; B.ix.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
    var b2 = B.nv;
    for (i = 0; i <= n; i++) {
      var t2 = i / n, ph2 = t2 * folds * 6.28319, x2 = x0 + (x1 - x0) * t2, z2 = z + Math.sin(ph2) * amp, sl2 = Math.cos(ph2) * amp * folds * 6.28319 / (x1 - x0), nl2 = Math.sqrt(1 + sl2 * sl2), c2 = mulc(col, 0.7 + 0.2 * Math.cos(ph2));
      rv(B, x2, y0, z2, sl2 / nl2, 0, -1 / nl2, c2); rv(B, x2, y1, z2, sl2 / nl2, 0, -1 / nl2, c2);
    }
    for (i = 0; i < n; i++) { var q2 = b2 + i * 2; B.ix.push(q2, q2 + 1, q2 + 2, q2 + 1, q2 + 3, q2 + 2); }
  }
  function colB(x0, z0, x1, z1, h, kind) {   // local rect -> world collider
    var c = { minX: IB.cx + Math.min(x0, x1), maxX: IB.cx + Math.max(x0, x1), minZ: IB.cz + Math.min(z0, z1), maxZ: IB.cz + Math.max(z0, z1), h: h || 2, kind: kind || 'prop', interior: IB.rec.id };
    IB.cols.push(c); return c;
  }
  function addLight(x, y, z, col, inten, dist) { IB.lights.push({ x: x, y: y, z: z, col: col, i: inten, d: dist || 16 }); }
  function ir() { return IB.rg(); }
  function irr(a, b) { return a + IB.rg() * (b - a); }
  function pick(arr) { return arr[Math.floor(IB.rg() * arr.length) % arr.length]; }

  // ---------- decal atlas (per interior, painted with canvas) ----------
  function Decals() { this.cv = cvs(1024, 512); this.g = this.cv.getContext('2d'); this.x = 0; this.y = 0; this.rowH = 0; }
  Decals.prototype.add = function (w, h, fn) {
    if (this.x + w > 1024) { this.x = 0; this.y += this.rowH + 2; this.rowH = 0; }
    if (this.y + h > 512) { this.over = true; return null; }
    var r = { x: this.x, y: this.y, w: w, h: h }, g = this.g;
    g.save(); g.translate(r.x, r.y); g.beginPath(); g.rect(0, 0, w, h); g.clip(); fn(g, w, h); g.restore();
    this.x += w + 2; this.rowH = Math.max(this.rowH, h);
    r.uv = [(r.x + 1) / 1024, 1 - (r.y + h - 1) / 512, (r.x + w - 1) / 1024, 1 - (r.y + 1) / 512];
    return r;
  };
  // place a decal rect on a plane: centre (a,b), size (wM,hM); small offset along the normal
  function dec(rect, axis, sg, f, a, b, wM, hM, bright) {
    if (!rect) return;
    var o = f + sg * 0.012, pts = facePts(axis, sg, o, a - wM / 2, a + wM / 2, b - hM / 2, b + hM / 2), v = bright === undefined ? 1 : bright;
    IB.D.quad(pts[0], pts[1], pts[2], pts[3], axis === 'x' ? [sg, 0, 0] : (axis === 'y' ? [0, sg, 0] : [0, 0, sg]), uvR(rect.uv), [v, v, v]);
  }
  var FONT = '"Microsoft JhengHei","PingFang TC","Noto Sans TC","Heiti TC",sans-serif';
  function css(c) { return '#' + ('000000' + c.toString(16)).slice(-6); }
  function glowText(g, s, x, y, size, color, glow, weight) {
    g.font = (weight || 'bold') + ' ' + size + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = glow || color; g.shadowBlur = size * 0.45; g.fillStyle = color; g.fillText(s, x, y);
    g.shadowBlur = size * 0.15; g.fillStyle = '#ffffff'; g.globalAlpha = 0.55; g.fillText(s, x, y); g.globalAlpha = 1; g.shadowBlur = 0;
  }
  function plainText(g, s, x, y, size, color, align, weight) { g.font = (weight || 'bold') + ' ' + size + 'px ' + FONT; g.textAlign = align || 'center'; g.textBaseline = 'middle'; g.fillStyle = color; g.fillText(s, x, y); }
  function rrect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r); g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h); g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath(); }
  function paintNeonSign(g, w, h, text, col, sub) {
    g.fillStyle = 'rgba(8,8,14,0.92)'; rrect(g, 3, 3, w - 6, h - 6, 12); g.fill();
    g.strokeStyle = col; g.lineWidth = 4; g.shadowColor = col; g.shadowBlur = 14; rrect(g, 9, 9, w - 18, h - 18, 10); g.stroke(); g.shadowBlur = 0;
    glowText(g, text, w / 2, sub ? h * 0.42 : h * 0.5, Math.min(h * 0.5, w / Math.max(3, text.length) * 1.5), col);
    if (sub) plainText(g, sub, w / 2, h * 0.8, h * 0.17, '#e8e8e8', 'center', 'bold');
  }
  function paintPoster(g, w, h, a, b, head, sub) {
    var gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(w * 0.75, h * 0.35, w * 0.3, 0, 6.3); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, h * 0.68, w, h * 0.32);
    plainText(g, head, w / 2, h * 0.3, w * 0.2, '#ffffff'); plainText(g, sub, w / 2, h * 0.82, w * 0.12, '#ffe9a8');
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 3; g.strokeRect(3, 3, w - 6, h - 6);
  }
  function paintBackdrop(g, w, h, kind, night) {
    var sky = g.createLinearGradient(0, 0, 0, h);
    if (night) { sky.addColorStop(0, '#0a1230'); sky.addColorStop(0.7, '#2a2358'); sky.addColorStop(1, '#6a3a6a'); }
    else { sky.addColorStop(0, '#6aaee8'); sky.addColorStop(0.75, '#cfe6f4'); sky.addColorStop(1, '#f0e8d0'); }
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    var i, rg = mkRng(kind === 'swamp' ? 5 : (kind === 'suburb' ? 9 : 3));
    if (night) { for (i = 0; i < 60; i++) { g.fillStyle = 'rgba(255,255,255,' + (0.3 + rg() * 0.6) + ')'; g.fillRect(rg() * w, rg() * h * 0.5, 1.5, 1.5); } g.fillStyle = '#f2f2e0'; g.beginPath(); g.arc(w * 0.82, h * 0.2, h * 0.07, 0, 6.3); g.fill(); }
    else { g.fillStyle = 'rgba(255,255,255,0.7)'; for (i = 0; i < 5; i++) { g.beginPath(); g.ellipse(rg() * w, h * (0.1 + rg() * 0.3), 40 + rg() * 40, 10 + rg() * 8, 0, 0, 6.3); g.fill(); } }
    if (kind === 'swamp') {
      g.fillStyle = night ? '#0d2a22' : '#3d6a3a'; g.fillRect(0, h * 0.72, w, h * 0.28);
      for (i = 0; i < 16; i++) { var tx = rg() * w, th = h * (0.25 + rg() * 0.3); g.fillStyle = night ? '#071a14' : '#2d5a2c'; g.fillRect(tx - 3, h * 0.78 - th, 6, th); g.beginPath(); g.ellipse(tx, h * 0.78 - th, 30 + rg() * 20, 14, 0, 0, 6.3); g.fill(); }
      g.fillStyle = night ? 'rgba(80,140,180,0.5)' : 'rgba(110,170,200,0.6)'; g.fillRect(0, h * 0.86, w, h * 0.14);
    } else if (kind === 'suburb') {
      g.fillStyle = night ? '#16301c' : '#79b05a'; g.fillRect(0, h * 0.8, w, h * 0.2);
      for (i = 0; i < 6; i++) { var hx = i * w / 6 + 10, hh = 50 + rg() * 40; g.fillStyle = night ? '#1b1a2a' : pick2(rg, ['#d8c8a8', '#c8d4dc', '#e0b8a0']); g.fillRect(hx, h * 0.8 - hh, w / 6 - 24, hh); g.fillStyle = night ? '#6a2a2a' : '#8a4a3a'; g.beginPath(); g.moveTo(hx - 6, h * 0.8 - hh); g.lineTo(hx + (w / 6 - 24) / 2, h * 0.8 - hh - 34); g.lineTo(hx + w / 6 - 18, h * 0.8 - hh); g.fill(); if (night) { g.fillStyle = '#ffd77a'; g.fillRect(hx + 12, h * 0.8 - hh + 14, 14, 12); } }
      g.fillStyle = night ? '#101018' : '#9a9aa0'; g.fillRect(0, h * 0.9, w, h * 0.1);
    } else {
      g.fillStyle = night ? '#1a1030' : '#aab8c8';
      for (i = 0; i < 14; i++) {
        var bw = 30 + rg() * 40, bh = h * (0.25 + rg() * 0.5), bxx = i * (w / 13) - 10; g.fillStyle = night ? 'rgb(' + (16 + rg() * 20 | 0) + ',' + (14 + rg() * 20 | 0) + ',' + (40 + rg() * 30 | 0) + ')' : 'rgb(' + (150 + rg() * 40 | 0) + ',' + (165 + rg() * 40 | 0) + ',' + (185 + rg() * 40 | 0) + ')'; g.fillRect(bxx, h * 0.85 - bh, bw, bh);
        for (var wy = h * 0.85 - bh + 8; wy < h * 0.85 - 8; wy += 12) for (var wx = bxx + 5; wx < bxx + bw - 6; wx += 9) if (rg() < (night ? 0.5 : 0.25)) { g.fillStyle = night ? (rg() < 0.7 ? '#ffd66a' : '#6ad8ff') : '#e8f4ff'; g.fillRect(wx, wy, 4, 6); }
      }
      g.fillStyle = night ? '#101018' : '#8a8f98'; g.fillRect(0, h * 0.85, w, h * 0.15);
      if (night) { g.fillStyle = 'rgba(255,60,200,0.35)'; g.fillRect(0, h * 0.85, w, 3); }
    }
  }
  function pick2(rg, a) { return a[Math.floor(rg() * a.length) % a.length]; }
  function paintMirror(g, w, h, tint) {
    var gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#e6eef4'); gr.addColorStop(0.5, '#a9bccb'); gr.addColorStop(1, '#d4e0ea'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = tint; g.globalAlpha = 0.22; g.fillRect(0, 0, w, h); g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.moveTo(w * 0.1, 0); g.lineTo(w * 0.32, 0); g.lineTo(w * 0.06, h); g.lineTo(-w * 0.1, h); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(w * 0.5, 0); g.lineTo(w * 0.56, 0); g.lineTo(w * 0.3, h); g.lineTo(w * 0.24, h); g.closePath(); g.fill();
    g.fillStyle = 'rgba(40,50,70,0.18)'; g.beginPath(); g.ellipse(w * 0.62, h * 0.55, w * 0.1, h * 0.38, 0, 0, 6.3); g.fill(); g.beginPath(); g.arc(w * 0.62, h * 0.2, w * 0.07, 0, 6.3); g.fill();
  }

  // ---------- atlas texture (shared, built once) ----------
  function makeRoomAtlas() {
    var c = cvs(512, 512), g = c.getContext('2d'), r = mkRng(777), i, k;
    function cell(n, fn) { g.save(); g.translate((n % 4) * 128, ((n / 4) | 0) * 128); g.beginPath(); g.rect(0, 0, 128, 128); g.clip(); fn(g); g.restore(); }
    function speck(g, n, a, light) { for (var q = 0; q < n; q++) { g.fillStyle = (light ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + (a * r()) + ')'; g.fillRect(r() * 128, r() * 128, 1 + r() * 2, 1 + r() * 2); } }
    cell(0, function (g) { g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128); });
    cell(1, function (g) {   // checker tile (2x2) with grout
      for (var a = 0; a < 2; a++) for (var b = 0; b < 2; b++) { g.fillStyle = (a + b) % 2 ? '#d2d4d8' : '#f4f4f6'; g.fillRect(a * 64, b * 64, 64, 64); }
      g.strokeStyle = '#8c8f96'; g.lineWidth = 2; g.strokeRect(1, 1, 126, 126); g.beginPath(); g.moveTo(64, 0); g.lineTo(64, 128); g.moveTo(0, 64); g.lineTo(128, 64); g.stroke();
      var gr = g.createLinearGradient(0, 0, 128, 128); gr.addColorStop(0, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(0,0,0,0.08)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); speck(g, 120, 0.1);
    });
    cell(2, function (g) {   // wood planks
      for (var p = 0; p < 4; p++) {
        var sh = 205 + (r() * 40 | 0); g.fillStyle = 'rgb(' + sh + ',' + (sh - 8) + ',' + (sh - 20) + ')'; g.fillRect(0, p * 32, 128, 32);
        for (var l = 0; l < 7; l++) { g.strokeStyle = 'rgba(90,60,30,' + (0.08 + r() * 0.12) + ')'; g.beginPath(); g.moveTo(0, p * 32 + r() * 32); g.bezierCurveTo(40, p * 32 + r() * 32, 80, p * 32 + r() * 32, 128, p * 32 + r() * 32); g.stroke(); }
        g.fillStyle = 'rgba(40,24,10,0.55)'; g.fillRect(0, p * 32, 128, 1.5); g.fillRect(((p * 53) % 100) + 10, p * 32, 1.5, 32);
      }
    });
    cell(3, function (g) { g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, 128, 128); speck(g, 900, 0.22); speck(g, 500, 0.3, true); });
    cell(4, function (g) { g.fillStyle = '#f0f0f0'; g.fillRect(0, 0, 128, 128); for (var x = 0; x < 128; x += 16) { g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(x, 0, 8, 128); g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(x + 8, 0, 1.5, 128); } });
    cell(5, function (g) { g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, 128, 128); for (var q = 0; q < 14; q++) { var gr = g.createRadialGradient(r() * 128, r() * 128, 0, r() * 128, r() * 128, 50); gr.addColorStop(0, 'rgba(0,0,0,0.05)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); } speck(g, 260, 0.05); });
    cell(6, function (g) { g.fillStyle = '#f6f6f4'; g.fillRect(0, 0, 128, 128); g.strokeStyle = 'rgba(80,80,90,0.55)'; g.lineWidth = 2; g.strokeRect(1, 1, 126, 126); g.beginPath(); g.moveTo(64, 0); g.lineTo(64, 128); g.moveTo(0, 64); g.lineTo(128, 64); g.stroke(); speck(g, 260, 0.16); });
    cell(7, function (g) {   // brick
      g.fillStyle = '#9a8e86'; g.fillRect(0, 0, 128, 128);
      for (var row = 0; row < 8; row++) for (var col = 0; col < 4; col++) {
        var off = (row % 2) * 16, v = 200 + (r() * 55 | 0); g.fillStyle = 'rgb(' + v + ',' + (v - 25) + ',' + (v - 35) + ')'; g.fillRect(col * 32 + off - 32 + 1.5, row * 16 + 1.5, 29, 13);
        g.fillRect(col * 32 + off + 1.5, row * 16 + 1.5, 29, 13);
      }
      speck(g, 200, 0.18);
    });
    cell(8, function (g) { g.fillStyle = '#c4c6ca'; g.fillRect(0, 0, 128, 128); for (var q = 0; q < 24; q++) { var gr = g.createRadialGradient(r() * 128, r() * 128, 0, r() * 128, r() * 128, 40); gr.addColorStop(0, 'rgba(0,0,0,0.08)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); } speck(g, 500, 0.16); g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, 127, 127); g.beginPath(); g.moveTo(10, 90); g.lineTo(40, 70); g.lineTo(55, 80); g.stroke(); });
    cell(9, function (g) {   // grocery front: tall narrow product boxes
      g.fillStyle = '#2a2a2e'; g.fillRect(0, 0, 128, 128);
      var cols = ['#e63946', '#f4a261', '#2a9d8f', '#e9c46a', '#457b9d', '#8ac926', '#ff7aa2', '#6a4c93', '#ffffff', '#1d8fe1', '#f77f00', '#52b788'];
      for (var x = 0; x < 128; x += 16) {
        var cc = cols[(r() * cols.length) | 0], hh = 96 + (r() * 30 | 0);
        g.fillStyle = cc; g.fillRect(x + 1, 128 - hh, 14, hh); g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(x + 2, 128 - hh + hh * 0.38, 12, hh * 0.28);
        g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x + 2, 128 - hh + hh * 0.46, 10, 6); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x + 2, 128 - hh, 3, hh);
      }
    });
    cell(10, function (g) {  // folded clothes / pastry stacks
      var cols = ['#d94f4f', '#4f7fd9', '#e9d36a', '#58b88a', '#c76bd6', '#f2f2f2', '#2f3a4a', '#f0974a'];
      for (var y = 0; y < 128; y += 16) { var cc = cols[(r() * cols.length) | 0]; for (var x = 0; x < 128; x += 32) { g.fillStyle = cols[(r() * cols.length) | 0]; g.fillRect(x, y, 32, 16); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, y + 14, 32, 2); g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(x, y, 32, 3); } }
    });
    cell(11, function (g) { g.fillStyle = '#e4e4e4'; g.fillRect(0, 0, 128, 128); for (var y = 0; y < 128; y += 16) { g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(0, y, 128, 2); for (var x = 8; x < 128; x += 16) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.beginPath(); g.arc(x, y + 8, 2.2, 0, 6.3); g.fill(); } } });
    cell(12, function (g) { g.fillStyle = '#c9ccd0'; g.fillRect(0, 0, 128, 128); for (var x = 0; x < 128; x += 2) { g.fillStyle = 'rgba(' + (r() < 0.5 ? '255,255,255,' : '0,0,0,') + (0.05 + r() * 0.1) + ')'; g.fillRect(x, 0, 1, 128); } var gr = g.createLinearGradient(0, 0, 128, 0); gr.addColorStop(0.3, 'rgba(255,255,255,0.3)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
    cell(13, function (g) { g.fillStyle = '#d4d4d4'; g.fillRect(0, 0, 128, 128); g.strokeStyle = 'rgba(0,0,0,0.14)'; g.lineWidth = 1; for (var x = 0; x < 128; x += 4) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 128); g.stroke(); g.beginPath(); g.moveTo(0, x); g.lineTo(128, x); g.stroke(); } speck(g, 300, 0.1); });
    cell(14, function (g) { g.fillStyle = '#e8e8e8'; g.fillRect(0, 0, 128, 128); speck(g, 700, 0.28); speck(g, 400, 0.4, true); for (var q = 0; q < 6; q++) { g.strokeStyle = 'rgba(0,0,0,0.08)'; g.beginPath(); g.moveTo(r() * 128, r() * 128); g.lineTo(r() * 128, r() * 128); g.stroke(); } });
    cell(15, function (g) {  // cooler door: shelves of bottles and cans
      g.fillStyle = '#1b2230'; g.fillRect(0, 0, 128, 128);
      var cols = ['#e63946', '#2a9d8f', '#f4a261', '#4cc9f0', '#ffd23f', '#80ed99', '#b5179e', '#ffffff', '#3a86ff'];
      for (var row = 0; row < 5; row++) {
        var y0 = row * 25 + 3; g.fillStyle = 'rgba(200,220,240,0.6)'; g.fillRect(0, y0 + 21, 128, 2);
        for (var x = 3; x < 124; x += 11) {
          var cc = cols[(r() * cols.length) | 0], bottle = r() < 0.55;
          g.fillStyle = cc; if (bottle) { g.fillRect(x + 2, y0 + 7, 6, 14); g.fillRect(x + 3.5, y0 + 2, 3, 6); g.fillStyle = '#fff'; g.fillRect(x + 2, y0 + 12, 6, 4); } else { g.fillRect(x + 1, y0 + 6, 8, 15); g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(x + 1, y0 + 11, 8, 3); }
        }
      }
    });
    var t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
  }
  var INTM = null;   // shared materials, created once
  function intMats() {
    if (INTM) return INTM;
    var dummy = cvs(4, 4); dummy.getContext('2d').fillRect(0, 0, 4, 4);
    INTM = {
      atlas: makeRoomAtlas(),
      dummy: new THREE.CanvasTexture(dummy)
    };
    INTM.main = new THREE.MeshLambertMaterial({ map: INTM.atlas, vertexColors: THREE.VertexColors });
    INTM.emi = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors, fog: false });
    INTM.decal = new THREE.MeshBasicMaterial({ map: INTM.dummy, vertexColors: THREE.VertexColors, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false });
    INTM.glass = new THREE.MeshBasicMaterial({ color: 0xbfe0f4, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, fog: false });
    INTM.tv = new THREE.MeshBasicMaterial({ map: INTM.dummy, fog: false });
    return INTM;
  }

  // ---------- shell: floor, ceiling, walls with holes (door / windows), trim ----------
  function frameHole(axis, f, a0, a1, y0, y1, col, sill) {
    var M = IB.M, t = 0.09, d = 0.08;
    if (axis === 'z') {
      bx(M, a0 - t, y0, f - d, a0, y1 + t, f + d, col); bx(M, a1, y0, f - d, a1 + t, y1 + t, f + d, col); bx(M, a0 - t, y1, f - d, a1 + t, y1 + t, f + d, col);
      if (sill) bx(M, a0 - t, y0 - 0.05, f - d - 0.05, a1 + t, y0, f + d, col);
    } else {
      bx(M, f - d, y0, a0 - t, f + d, y1 + t, a0, col); bx(M, f - d, y0, a1, f + d, y1 + t, a1 + t, col); bx(M, f - d, y1, a0 - t, f + d, y1 + t, a1 + t, col);
      if (sill) bx(M, f - d - 0.05, y0 - 0.05, a0 - t, f + d, y0, a1 + t, col);
    }
  }
  function wallRun(axis, sg, f, a0, a1, holes, st) {
    var H = IB.H, M = IB.M, pts = [a0, a1], i, h;
    holes = (holes || []).slice().sort(function (p, q) { return p.a0 - q.a0; });
    function band(s, e, y0, y1) {
      if (e - s < 0.01 || y1 - y0 < 0.01) return;
      var lo = Math.min(y1, Math.max(y0, st.lowH || 0)), shade = function (x, y, z) { return (0.74 + 0.26 * Math.min(1, y / 1.1)) * (1 - 0.1 * Math.max(0, (y - (H - 0.6)) / 0.6)); };
      if (lo > y0) plane(M, axis, sg, f, s, e, y0, lo, st.lowCell, st.lowCol, st.tile || 1.5, st.tile || 1.5, shade);
      if (y1 > lo) plane(M, axis, sg, f, s, e, lo, y1, st.upCell, st.upCol, st.tile || 1.5, st.tile || 1.5, shade);
    }
    var cur = a0;
    for (i = 0; i < holes.length; i++) {
      h = holes[i]; band(cur, h.a0, 0, H); band(h.a0, h.a1, 0, h.y0); band(h.a0, h.a1, h.y1, H); cur = h.a1;
    }
    band(cur, a1, 0, H);
    if (st.lowH) {   // chair rail along the wall
      var rail = st.rail || mulc(st.lowCol, 0.82), s0 = Math.min(f, f + sg * 0.04), s1 = Math.max(f, f + sg * 0.04);
      for (i = 0, cur = a0; i <= holes.length; i++) {
        var e = i < holes.length ? holes[i].a0 : a1;
        if (e - cur > 0.05) { if (axis === 'z') bx(M, cur, st.lowH - 0.03, s0, e, st.lowH + 0.03, s1, rail); else bx(M, s0, st.lowH - 0.03, cur, s1, st.lowH + 0.03, e, rail); }
        if (i < holes.length) cur = holes[i].a1;
      }
    }
  }
  function shell(c) {
    var M = IB.M, W = IB.W, D = IB.Dp, H = IB.H, hw = W / 2, hd = D / 2, i, st = c.wall;
    plane(M, 'y', 1, 0, -hw, hw, -hd, hd, c.floorCell, c.floorCol, c.floorTile || 1, c.floorTile || 1, function (x, y, z) { var d = Math.min(hw - Math.abs(x), hd - Math.abs(z)); return 0.66 + 0.34 * Math.min(1, d / 1.6); });
    plane(M, 'y', -1, H, -hw, hw, -hd, hd, c.ceilCell === undefined ? 6 : c.ceilCell, c.ceilCol, 1, 1, null);
    var holesS = c.south || [], holesW = c.west || [], holesE = c.east || [], holesN = c.north || [];
    wallRun('z', -1, hd, -hw, hw, holesS, st);
    wallRun('z', 1, -hd, -hw, hw, holesN, c.northWall || st);
    wallRun('x', 1, -hw, -hd, hd, holesW, st);
    wallRun('x', -1, hw, -hd, hd, holesE, st);
    // baseboards + crown
    var bb = c.base || [0.25, 0.22, 0.2], cr = c.crown || mulc(bb, 1.5);
    bx(M, -hw, 0, -hd, hw, 0.14, -hd + 0.03, bb); bx(M, -hw, 0, -hd, -hw + 0.03, 0.14, hd, bb); bx(M, hw - 0.03, 0, -hd, hw, 0.14, hd, bb);
    bx(M, -hw, 0, hd - 0.03, -0.92, 0.14, hd, bb); bx(M, 0.92, 0, hd - 0.03, hw, 0.14, hd, bb);
    bx(M, -hw, H - 0.12, -hd, hw, H, -hd + 0.06, cr); bx(M, -hw, H - 0.12, hd - 0.06, hw, H, hd, cr); bx(M, -hw, H - 0.12, -hd, -hw + 0.06, H, hd, cr); bx(M, hw - 0.06, H - 0.12, -hd, hw, H, hd, cr);
    // walls colliders (thick slabs outside the room)
    colB(-hw - 3, -hd - 3, hw + 3, -hd, 6, 'building'); colB(-hw - 3, hd, hw + 3, hd + 3, 6, 'building');
    colB(-hw - 3, -hd, -hw, hd, 6, 'building'); colB(hw, -hd, hw + 3, hd, 6, 'building');
    // window glass, frames and fake backdrop behind them
    var bdKind = c.backdrop || 'city', all = [['z', -1, hd, holesS, 0.35], ['z', 1, -hd, holesN, 0.35], ['x', 1, -hw, holesW, 0.35], ['x', -1, hw, holesE, 0.35]];
    for (i = 0; i < all.length; i++) {
      var ax = all[i][0], sg = all[i][1], f = all[i][2], hs = all[i][3];
      for (var k = 0; k < hs.length; k++) {
        var h = hs[k], isDoor = h.y0 < 0.05;
        frameHole(ax, f, h.a0, h.a1, h.y0, h.y1, c.frame || [0.16, 0.16, 0.18], !isDoor);
        if (!IB.bd) IB.bd = IB.dec.add(512, 200, function (g, w, hh) { paintBackdrop(g, w, hh, bdKind, IB.night); });
        dec(IB.bd, ax, sg, f - sg * 0.35, (h.a0 + h.a1) / 2, (h.y0 + h.y1) / 2, h.a1 - h.a0 + 0.8, h.y1 - h.y0 + 0.8, isDoor ? 1.0 : 0.95);
        plane(IB.G, ax, sg, f, h.a0, h.a1, h.y0, h.y1, 0, [1, 1, 1], 1, 1);
        if (h.a1 - h.a0 > 2.2 && !isDoor) {   // mullions
          var n2 = Math.round((h.a1 - h.a0) / 1.3), q, mc = c.frame || [0.16, 0.16, 0.18];
          for (q = 1; q < n2; q++) { var pa = h.a0 + (h.a1 - h.a0) * q / n2; if (ax === 'z') bx(M, pa - 0.025, h.y0, f - 0.04, pa + 0.025, h.y1, f + 0.04, mc); else bx(M, f - 0.04, h.y0, pa - 0.025, f + 0.04, h.y1, pa + 0.025, mc); }
        }
      }
    }
  }
  function ceilLight(x, z, len, wid, col) {   // fluorescent / panel fixture
    var H = IB.H; bx(IB.M, x - len / 2 - 0.05, H - 0.07, z - wid / 2 - 0.05, x + len / 2 + 0.05, H, z + wid / 2 + 0.05, [0.82, 0.82, 0.8], 0, 0, 'NSEW');
    bx(IB.E, x - len / 2, H - 0.075, z - wid / 2, x + len / 2, H - 0.07, z + wid / 2, col || [1, 0.97, 0.88], 0, 0, 'T');
    plane(IB.E, 'y', -1, H - 0.075, x - len / 2, x + len / 2, z - wid / 2, z + wid / 2, 0, col || [1, 0.97, 0.88], 1, 1);
  }
  function pendant(x, z, y, r, col, bulb) {
    var M = IB.M, H = IB.H;
    tube(M, x, y + 0.34, z, x, H, z, 0.012, 0.012, 5, [0.1, 0.1, 0.1], false, false);
    tube(M, x, y, z, x, y + 0.34, z, r, 0.05, 12, col, false, true); tube(M, x, y + 0.001, z, x, y + 0.0011, z, 0.001, r * 0.98, 12, mulc(col, 0.5), false, false);
    sphere(IB.E, x, y + 0.04, z, 0.065, 0.075, 0.065, bulb || [1, 0.9, 0.6], 8, 5);
  }
  function plant(x, z, s, potCol) {
    var M = IB.M; s = s || 1;
    tube(M, x, 0, z, x, 0.42 * s, z, 0.17 * s, 0.24 * s, 10, potCol || [0.62, 0.36, 0.24], true, false);
    plane(M, 'y', 1, 0.4 * s, x - 0.2 * s, x + 0.2 * s, z - 0.2 * s, z + 0.2 * s, 0, [0.2, 0.13, 0.08], 1, 1);
    var gs = [[0.28, 0.5, 0.2], [0.18, 0.6, 0.28], [0.3, 0.62, 0.22], [0.22, 0.45, 0.18]];
    for (var i = 0; i < 7; i++) { var a = i * 0.9 + x, rd = 0.12 * s, ly = (0.62 + (i % 4) * 0.2) * s; sphere(M, x + Math.cos(a) * rd, ly, z + Math.sin(a) * rd, 0.2 * s, 0.17 * s, 0.2 * s, gs[i % 4], 7, 4); }
    colB(x - 0.22 * s, z - 0.22 * s, x + 0.22 * s, z + 0.22 * s, 1.6, 'prop');
  }
  function chair(x, z, yaw, col, seatCol) {
    var M = IB.M, c = Math.cos(yaw), s = Math.sin(yaw);
    function P(lx, lz) { return [x + lx * c + lz * s, z - lx * s + lz * c]; }
    var legs = [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]], i, p;
    for (i = 0; i < 4; i++) { p = P(legs[i][0], legs[i][1]); tube(M, p[0], 0, p[1], p[0], 0.44, p[1], 0.02, 0.02, 5, col, false, false); }
    bx(M, x - 0.2, 0.44, z - 0.2, x + 0.2, 0.5, z + 0.2, seatCol || col);
    p = P(0, -0.2); bx(M, p[0] - 0.2, 0.5, p[1] - 0.025, p[0] + 0.2, 0.92, p[1] + 0.025, col, 0, 0, 'NSEWT');
    colB(x - 0.22, z - 0.22, x + 0.22, z + 0.22, 1.0, 'prop');
  }
  function roundTable(x, z, r, topCol) {
    var M = IB.M;
    vtube(M, x, 0, z, 0.22, 0.22, 0.03, 12, [0.15, 0.15, 0.17]); vtube(M, x, 0.03, z, 0.04, 0.04, 0.68, 8, [0.6, 0.6, 0.64]);
    tube(M, x, 0.7, z, x, 0.75, z, r, r, 18, topCol, true, true);
    colB(x - r, z - r, x + r, z + r, 1.4, 'prop');
  }
  function rug(x, z, w, d, a, b, bright) {
    var rect = IB.dec.add(256, Math.max(64, Math.round(256 * d / w)), function (g, ww, hh) {
      g.fillStyle = a; g.fillRect(0, 0, ww, hh); g.strokeStyle = b; g.lineWidth = 6; g.strokeRect(10, 10, ww - 20, hh - 20); g.lineWidth = 2; g.strokeRect(22, 22, ww - 44, hh - 44);
      g.fillStyle = b; for (var i = 0; i < 6; i++) { g.save(); g.translate(ww / 2, hh / 2); g.rotate(i * 0.52); g.fillRect(-ww * 0.35, -3, ww * 0.7, 6); g.restore(); }
      g.beginPath(); g.arc(ww / 2, hh / 2, hh * 0.18, 0, 6.3); g.stroke();
    });
    dec(rect, 'y', 1, 0.004, x, z, w, d, bright || 0.85);
  }

  // shelves with product fronts
  function gondola(x, z, len, dir, h, tint, single, gcell) {
    var M = IB.M, E = IB.E, w = 0.28, X0, X1, Z0, Z1, tiers = Math.max(2, Math.round((h - 0.2) / 0.4)), t, th, yb, step = (h - 0.28) / tiers;
    gcell = gcell || 9;
    if (dir === 'z') { X0 = x - w; X1 = x + w; Z0 = z - len / 2; Z1 = z + len / 2; } else { X0 = x - len / 2; X1 = x + len / 2; Z0 = z - w; Z1 = z + w; }
    bx(M, X0, 0, Z0, X1, 0.16, Z1, [0.2, 0.21, 0.24]);
    if (dir === 'z') bx(M, x - 0.02, 0.16, Z0, x + 0.02, h, Z1, [0.7, 0.72, 0.76], 12, 1, 'NSEW'); else bx(M, X0, 0.16, z - 0.02, X1, h, z + 0.02, [0.7, 0.72, 0.76], 12, 1, 'NSEW');
    bx(M, X0 - 0.02, h, Z0 - 0.02, X1 + 0.02, h + 0.1, Z1 + 0.02, [0.85, 0.2, 0.18]);
    for (t = 0; t < tiers; t++) {
      yb = 0.2 + t * step; th = step - 0.07;
      if (dir === 'z') {
        bx(M, X0, yb - 0.03, Z0, X1, yb, Z1, [0.78, 0.8, 0.84], 0, 0, 'NSEWT');
        plane(M, 'x', -1, X0 + 0.04, Z0 + 0.03, Z1 - 0.03, yb, yb + th, gcell, tint || [1, 1, 1], 1, th, null); bx(M, X0 + 0.04, yb, Z0 + 0.03, x - 0.02, yb + th, Z1 - 0.03, [0.3, 0.3, 0.32], 0, 0, 'T');
        bx(E, X0 + 0.04, yb - 0.045, Z0 + 0.03, X0 + 0.07, yb - 0.025, Z1 - 0.03, [1, 0.85, 0.2], 0, 0, 'W');
        if (!single) { plane(M, 'x', 1, X1 - 0.04, Z0 + 0.03, Z1 - 0.03, yb, yb + th, gcell, tint || [1, 1, 1], 1, th, null); bx(M, x + 0.02, yb, Z0 + 0.03, X1 - 0.04, yb + th, Z1 - 0.03, [0.3, 0.3, 0.32], 0, 0, 'T'); bx(E, X1 - 0.07, yb - 0.045, Z0 + 0.03, X1 - 0.04, yb - 0.025, Z1 - 0.03, [1, 0.85, 0.2], 0, 0, 'E'); }
      } else {
        bx(M, X0, yb - 0.03, Z0, X1, yb, Z1, [0.78, 0.8, 0.84], 0, 0, 'NSEWT');
        plane(M, 'z', -1, Z0 + 0.04, X0 + 0.03, X1 - 0.03, yb, yb + th, gcell, tint || [1, 1, 1], 1, th, null); bx(M, X0 + 0.03, yb, Z0 + 0.04, X1 - 0.03, yb + th, z - 0.02, [0.3, 0.3, 0.32], 0, 0, 'T');
        bx(E, X0 + 0.03, yb - 0.045, Z0 + 0.04, X1 - 0.03, yb - 0.025, Z0 + 0.07, [1, 0.85, 0.2], 0, 0, 'N');
        if (!single) { plane(M, 'z', 1, Z1 - 0.04, X0 + 0.03, X1 - 0.03, yb, yb + th, gcell, tint || [1, 1, 1], 1, th, null); bx(M, X0 + 0.03, yb, z + 0.02, X1 - 0.03, yb + th, Z1 - 0.04, [0.3, 0.3, 0.32], 0, 0, 'T'); bx(E, X0 + 0.03, yb - 0.045, Z1 - 0.07, X1 - 0.03, yb - 0.025, Z1 - 0.04, [1, 0.85, 0.2], 0, 0, 'S'); }
      }
    }
    colB(X0, Z0, X1, Z1, h, 'prop');
  }
  function counterBox(x0, z0, x1, z1, h, bodyCol, topCol, bodyCell) {
    var M = IB.M;
    bx(M, x0, 0, z0, x1, h - 0.06, z1, bodyCol, bodyCell || 5, 1, 'NSEW');
    bx(M, x0 - 0.06, h - 0.06, z0 - 0.06, x1 + 0.06, h, z1 + 0.06, topCol, 14, 1, 'NSEWT');
    bx(M, x0, 0, z0, x1, 0.1, z1, [0.1, 0.1, 0.12], 0, 0, 'NSEW');
    colB(x0 - 0.06, z0 - 0.06, x1 + 0.06, z1 + 0.06, 1.45, 'prop');
  }
  function register(x, y, z, yaw) {   // yaw: 0 = faces +z
    var M = IB.M, E = IB.E, c = Math.cos(yaw), s = Math.sin(yaw), f = function (lx, lz) { return [x + lx * c + lz * s, z - lx * s + lz * c]; }, p, q;
    p = f(-0.22, -0.2); q = f(0.22, 0.2); bx(M, Math.min(p[0], q[0]), y, Math.min(p[1], q[1]), Math.max(p[0], q[0]), y + 0.14, Math.max(p[1], q[1]), [0.18, 0.18, 0.2]);
    p = f(-0.18, 0.02); q = f(0.18, 0.1); bx(E, Math.min(p[0], q[0]), y + 0.14, Math.min(p[1], q[1]), Math.max(p[0], q[0]), y + 0.3, Math.max(p[1], q[1]), [0.4, 0.95, 0.7]);
    p = f(0, -0.1); sphere(M, p[0], y + 0.16, p[1], 0.03, 0.03, 0.03, [0.9, 0.2, 0.2], 6, 4);
  }
  function mannequin(x, z, col, skin) {
    var M = IB.M, sk = skin || [0.9, 0.86, 0.8];
    vtube(M, x, 0, z, 0.26, 0.24, 0.05, 14, [0.12, 0.12, 0.14]); vtube(M, x, 0.05, z, 0.02, 0.02, 0.82, 6, [0.5, 0.5, 0.54]);
    tube(M, x - 0.07, 0.3, z, x - 0.07, 0.85, z, 0.045, 0.06, 7, sk, false, false); tube(M, x + 0.07, 0.3, z, x + 0.07, 0.85, z, 0.045, 0.06, 7, sk, false, false);
    sphere(M, x, 1.2, z, 0.17, 0.3, 0.1, col, 10, 7);
    tube(M, x - 0.21, 1.4, z, x - 0.27, 0.95, z + 0.04, 0.04, 0.032, 6, sk, true, true); tube(M, x + 0.21, 1.4, z, x + 0.27, 0.95, z + 0.04, 0.04, 0.032, 6, sk, true, true);
    tube(M, x, 1.42, z, x, 1.52, z, 0.04, 0.035, 6, sk, false, false); sphere(M, x, 1.62, z, 0.095, 0.12, 0.1, sk, 9, 6);
    colB(x - 0.28, z - 0.28, x + 0.28, z + 0.28, 1.8, 'prop');
  }

  // ---------- convenience store / gas station shop ----------
  function buildMart(rec) {
    var M = IB.M, E = IB.E, gas = rec.kind === 'gas', W = IB.W, D = IB.Dp, hw = W / 2, hd = D / 2, H = IB.H, zB = -hd, i, k;
    var P = gas ? { low: [0.95, 0.76, 0.2], up: [0.97, 0.95, 0.9], acc: [0.85, 0.15, 0.12], neon: '#ffb400', fl: [0.93, 0.93, 0.92] } : { low: [0.18, 0.62, 0.55], up: [0.96, 0.94, 0.9], acc: [0.95, 0.5, 0.15], neon: '#35f0c8', fl: [0.95, 0.96, 0.98] };
    shell({
      floorCell: 1, floorCol: P.fl, floorTile: 1, ceilCol: [0.96, 0.96, 0.94], backdrop: 'city',
      wall: { lowH: 1.1, lowCell: 5, lowCol: P.low, upCell: 5, upCol: P.up, tile: 1.5 }, base: [0.2, 0.2, 0.22],
      south: [{ a0: -0.9, a1: 0.9, y0: 0, y1: 2.4 }, { a0: -hw + 1.0, a1: -1.9, y0: 0.9, y1: 2.6 }, { a0: 1.9, a1: hw - 1.0, y0: 0.9, y1: 2.6 }]
    });
    // lights
    for (i = -1; i <= 1; i += 1) for (k = -1; k <= 1; k += 2) ceilLight(i * (hw - 2.5) * 0.8, k * hd * 0.45, 1.3, 0.22);
    addLight(-2.5, 2.9, 0.8, 0xfff2dc, 1.0, 15); addLight(2.5, 2.9, -1.0, 0xfff2dc, 0.9, 15);
    // cooler wall (west)
    var cz0 = zB + 0.5, cz1 = hd - 1.2, nd = Math.floor((cz1 - cz0) / 0.95), dw = (cz1 - cz0) / nd;
    bx(M, -hw, 0, cz0 - 0.05, -hw + 0.8, 2.3, cz1 + 0.05, [0.2, 0.22, 0.26], 12, 1, 'NSET');
    bx(E, -hw + 0.04, 2.3, cz0, -hw + 0.8, 2.42, cz1, [0.9, 0.97, 1], 0, 0, 'ET');
    for (i = 0; i < nd; i++) {
      var za = cz0 + i * dw + 0.03, zb = cz0 + (i + 1) * dw - 0.03;
      plane(M, 'x', 1, -hw + 0.8, za, zb, 0.18, 2.2, 15, [1, 1, 1], 0.9, 2, null);
      plane(IB.G, 'x', 1, -hw + 0.82, za, zb, 0.18, 2.2, 0, [1, 1, 1], 1, 1);
      bx(M, -hw + 0.8, 0.18, zb - 0.015, -hw + 0.86, 2.2, zb + 0.05, [0.12, 0.12, 0.14], 0, 0, 'E');
      tube(M, -hw + 0.9, 0.9, zb - 0.03, -hw + 0.9, 1.5, zb - 0.03, 0.012, 0.012, 5, [0.85, 0.85, 0.9], true, true);
    }
    colB(-hw, cz0 - 0.05, -hw + 0.85, cz1 + 0.05, 2.3, 'prop');
    var rF = IB.dec.add(256, 64, function (g, w, h) { g.fillStyle = '#0b2a44'; g.fillRect(0, 0, w, h); glowText(g, gas ? '冷飲 • 零食' : '冷飲 COLD DRINKS', w / 2, h / 2, 30, '#8fe6ff'); });
    dec(rF, 'x', 1, -hw + 0.04, (cz0 + cz1) / 2, 2.75, 2.8, 0.7, 1);
    // gondolas
    var gz0 = zB + 3.4, gz1 = hd - 2.1, gl = gz1 - gz0, gmid = (gz0 + gz1) / 2, gx = gas ? 2.9 : 3.4;
    gondola(-gx + 0.2, gmid, gl, 'z', 1.75, null, false, 9); gondola(gx, gmid, gl, 'z', 1.75, null, false, 9);
    if (gas) { /* oil + car care at east wall */ }
    // east wall shelving
    gondola(hw - 0.3, -0.4, 2 * hd - 2.8, 'z', 2.1, [1, 0.92, 0.82], true, 9);
    // chest freezer (ice cream)
    var fx0 = -1.0, fx1 = 1.0, fz0 = 0.0, fz1 = 0.85;
    bx(M, fx0, 0, fz0, fx1, 0.86, fz1, [0.9, 0.92, 0.95], 12, 1, 'NSEW'); bx(IB.G, fx0 + 0.03, 0.86, fz0 + 0.03, fx1 - 0.03, 0.88, fz1 - 0.03, [1, 1, 1], 0, 0, 'T');
    plane(M, 'y', 1, 0.84, fx0 + 0.04, fx1 - 0.04, fz0 + 0.04, fz1 - 0.04, 10, [1, 1, 1], 0.7, 0.7);
    bx(M, fx0 - 0.03, 0.86, fz0 - 0.03, fx1 + 0.03, 0.92, fz0 + 0.02, [0.2, 0.3, 0.6], 0, 0, 'NSEWT'); bx(M, fx0 - 0.03, 0.86, fz1 - 0.02, fx1 + 0.03, 0.92, fz1 + 0.03, [0.2, 0.3, 0.6], 0, 0, 'NSEWT');
    colB(fx0, fz0, fx1, fz1, 1.45, 'prop');
    // counter + back display
    var cb = zB + 1.7;
    counterBox(-2.6, cb, 2.6, cb + 0.9, 1.05, P.low, [0.9, 0.9, 0.92], 5);
    bx(M, -2.6, 1.05, cb + 0.7, 2.6, 1.12, cb + 0.9, [0.1, 0.1, 0.12], 0, 0, 'NSEWT');
    register(-1.2, 1.05, cb + 0.5, Math.PI); register(1.2, 1.05, cb + 0.5, Math.PI);
    // candy rack, hot dog roller, tip jar
    bx(M, 1.9, 1.05, cb + 0.55, 2.4, 1.38, cb + 0.85, [0.9, 0.9, 0.9], 9, 1, 'S'); bx(M, 1.9, 1.05, cb + 0.55, 2.4, 1.38, cb + 0.85, [0.3, 0.3, 0.3], 0, 0, 'T');
    for (i = 0; i < 4; i++) tube(M, 0.5 + i * 0.12, 1.12, cb + 0.28, 0.5 + i * 0.12 + 0.0, 1.12, cb + 0.1, 0.035, 0.035, 8, [0.85, 0.4, 0.28], true, true);
    tube(M, 0.2, 1.05, cb + 0.1, 0.2, 1.2, cb + 0.1, 0.07, 0.065, 10, [0.85, 0.9, 0.95], true, false);
    // tobacco / lottery wall behind clerk
    bx(M, -3.2, 0, zB, 3.2, 2.35, zB + 0.45, [0.22, 0.22, 0.26], 12, 1, 'S');
    for (i = 0; i < 3; i++) plane(M, 'z', 1, zB + 0.451, -3.1 + i * 2.1, -3.1 + i * 2.1 + 2.0, 0.9, 2.2, 9, [1, 0.95, 0.9], 1, 1.3);
    bx(M, -3.2, 2.35, zB, 3.2, 2.45, zB + 0.5, [0.15, 0.15, 0.17]);
    colB(-3.2, zB, 3.2, zB + 0.45, 2.4, 'prop');
    // neon sign (shop name) above clerk
    var nm = rec.nameZh.replace(/\s*海濱大道/, ''), sg = IB.dec.add(512, 128, function (g, w, h) { paintNeonSign(g, w, h, nm.length > 8 ? nm.slice(0, 8) : nm, P.neon, gas ? 'GAS • SNACKS • 24H' : 'OPEN 24 HOURS'); });
    dec(sg, 'z', 1, zB + 0.05, 0, 2.95, 3.8, 0.95, 1);
    // coffee station
    var cx0 = hw - 3.2, cx1 = hw - 0.5;
    bx(M, cx0, 0, zB, cx1, 0.95, zB + 0.55, [0.3, 0.3, 0.33], 8, 1, 'SWE'); bx(M, cx0 - 0.04, 0.95, zB, cx1 + 0.04, 1.0, zB + 0.6, [0.15, 0.15, 0.17], 14, 1, 'SWET');
    bx(M, cx0 + 0.2, 1.0, zB + 0.05, cx0 + 0.8, 1.55, zB + 0.5, [0.15, 0.15, 0.2], 12, 1, 'SWET'); bx(E, cx0 + 0.3, 1.2, zB + 0.5, cx0 + 0.45, 1.3, zB + 0.505, [0.3, 1, 0.5], 0, 0, 'S');
    bx(M, cx0 + 1.0, 1.0, zB + 0.05, cx0 + 1.5, 1.45, zB + 0.45, [0.85, 0.85, 0.88], 12, 1, 'SWET');
    for (i = 0; i < 4; i++) tube(M, cx0 + 1.7 + i * 0.13, 1.0, zB + 0.35, cx0 + 1.7 + i * 0.13, 1.14, zB + 0.35, 0.04, 0.05, 8, [0.95, 0.95, 0.95], true, true);
    colB(cx0, zB, cx1, zB + 0.6, 1.5, 'prop');
    // ATM + magazine rack near the door, trash, plant, mat
    bx(M, hw - 0.7, 0, hd - 1.7, hw - 0.05, 1.5, hd - 0.9, [0.22, 0.25, 0.3], 12, 1, 'NSEWT'); plane(E, 'x', -1, hw - 0.71, hd - 1.55, hd - 1.05, 0.95, 1.35, 0, [0.3, 0.8, 1], 1, 1);
    colB(hw - 0.7, hd - 1.7, hw - 0.05, hd - 0.9, 1.5, 'prop');
    tube(M, -hw + 1.9, 0, hd - 0.7, -hw + 1.9, 0.8, hd - 0.7, 0.2, 0.22, 12, [0.25, 0.28, 0.3], true, false); colB(-hw + 1.7, hd - 0.9, -hw + 2.1, hd - 0.5, 1.0, 'prop');
    plant(-hw + 0.7, hd - 0.7, 1.2);
    rug(0, hd - 0.7, 1.6, 0.9, '#2a2c34', '#35f0c8', 1);
    // posters + signs
    var pal = [['#ff6b6b', '#ffb36b', '冰涼特價', '買二送一'], ['#4d79ff', '#4dd0ff', '新品上市', '限時優惠'], ['#7bd88f', '#2a9d8f', '鮮食便當', '現做現賣']];
    for (i = 0; i < 3; i++) { var pp = pal[i], pr = IB.dec.add(128, 192, (function (a, bb2, h, s) { return function (g, w, hh) { paintPoster(g, w, hh, a, bb2, h, s); }; })(pp[0], pp[1], pp[2], pp[3])); dec(pr, 'x', -1, hw, -2.2 + i * 1.6, 2.75, 0.6, 0.85, 0.95); }
    var op = IB.dec.add(192, 64, function (g, w, h) { paintNeonSign(g, w, h, '營業中', '#ff4d6d'); }); dec(op, 'z', -1, hd, 0, 2.7, 1.0, 0.33, 1);
    var ex = IB.dec.add(128, 40, function (g, w, h) { g.fillStyle = '#0a5a2a'; g.fillRect(0, 0, w, h); plainText(g, '出口 EXIT', w / 2, h / 2, 22, '#e8ffe8'); }); dec(ex, 'z', -1, hd, 0, 2.6, 0.7, 0.22, 1);
  }

  // ---------- bank (v8.6) ----------
  function buildBank(rec) {
    var M = IB.M, E = IB.E, W = IB.W, D = IB.Dp, hw = W / 2, hd = D / 2, H = IB.H, zB = -hd, i, x;
    shell({
      floorCell: 1, floorCol: [0.88, 0.86, 0.82], floorTile: 2, ceilCol: [0.95, 0.94, 0.9], backdrop: 'city',
      wall: { lowH: 1.2, lowCell: 5, lowCol: [0.2, 0.3, 0.44], upCell: 5, upCol: [0.93, 0.92, 0.88], tile: 1.5 }, base: [0.13, 0.17, 0.24],
      south: [{ a0: -0.9, a1: 0.9, y0: 0, y1: 2.4 }, { a0: -hw + 1.2, a1: -2.2, y0: 0.9, y1: 2.7 }, { a0: 2.2, a1: hw - 1.2, y0: 0.9, y1: 2.7 }]
    });
    for (i = -1; i <= 1; i++) { ceilLight(i * 4.6, -1.2, 1.4, 0.24); ceilLight(i * 4.6, 2.6, 1.4, 0.24); }
    addLight(-3.5, 3.2, 1.0, 0xfff2dc, 1.0, 16); addLight(3.5, 3.2, -1.0, 0xfff2dc, 0.9, 16); addLight(5.2, 2.6, -3.5, 0xdfe8ff, 0.7, 9);
    // teller counter: long marble desk, glass partitions with three teller windows; west end closed, east end is the walkway to the vault
    counterBox(-hw + 0.06, zB + 3.0, 4.6, zB + 3.6, 1.1, [0.16, 0.24, 0.36], [0.86, 0.86, 0.9], 5);
    for (i = 0; i < 3; i++) {
      var tx = -3.2 + i * 3.2, a0 = tx - 1.35, a1 = tx + 1.35;
      plane(IB.G, 'z', 1, zB + 3.0, a0, a1, 1.1, 2.1, 0, [1, 1, 1], 1, 1); plane(IB.G, 'z', -1, zB + 3.0, a0, a1, 1.1, 2.1, 0, [1, 1, 1], 1, 1);
      bx(M, a0 - 0.03, 1.1, zB + 2.96, a0 + 0.03, 2.15, zB + 3.04, [0.6, 0.62, 0.66]); bx(M, a1 - 0.03, 1.1, zB + 2.96, a1 + 0.03, 2.15, zB + 3.04, [0.6, 0.62, 0.66]);
      bx(M, a0, 2.1, zB + 2.96, a1, 2.18, zB + 3.04, [0.6, 0.62, 0.66]);
      register(tx, 1.1, zB + 3.3, Math.PI);
      bx(E, tx - 0.4, 2.3, zB + 3.0, tx + 0.4, 2.42, zB + 3.04, [0.3, 0.85, 1], 0, 0, 'S');   // "window open" lamp
    }
    // back wall: bank sign + deposit lockers
    var sg = IB.dec.add(512, 128, function (g, w, h) { paintNeonSign(g, w, h, '索拉拉銀行', '#5ad1ff', 'SWARM BANK  •  ESTABLISHED 1974'); });
    dec(sg, 'z', 1, zB + 0.05, -2.4, 3.0, 4.6, 1.15, 1);
    for (i = 0; i < 6; i++) bx(M, -7.5 + i * 0.7, 0, zB + 0.02, -7.5 + i * 0.7 + 0.64, 2.0, zB + 0.42, [0.5, 0.52, 0.56], 12, 1, 'SEWT');
    colB(-7.5, zB, -3.3, zB + 0.45, 2.0, 'prop');
    // vault: steel casing, big round door with wheel, red/green lamp
    var vx = 5.2, vy = 1.45, vz = zB;
    bx(M, vx - 1.9, 0, vz, vx + 1.9, 3.1, vz + 0.55, [0.34, 0.36, 0.4], 12, 1, 'SWET');
    tube(M, vx, vy, vz + 0.55, vx, vy, vz + 0.8, 1.45, 1.45, 28, [0.5, 0.53, 0.58], true, true);
    tube(M, vx, vy, vz + 0.8, vx, vy, vz + 0.86, 1.15, 1.15, 28, [0.36, 0.38, 0.42], true, true);
    tube(M, vx, vy, vz + 0.86, vx, vy, vz + 1.06, 0.3, 0.3, 14, [0.85, 0.7, 0.25], true, true);
    bx(M, vx - 0.8, vy - 0.05, vz + 0.9, vx + 0.8, vy + 0.05, vz + 0.98, [0.85, 0.7, 0.25]); bx(M, vx - 0.05, vy - 0.8, vz + 0.9, vx + 0.05, vy + 0.8, vz + 0.98, [0.85, 0.7, 0.25]);
    for (i = 0; i < 10; i++) { var va = i / 10 * 6.2832; sphere(M, vx + Math.cos(va) * 1.3, vy + Math.sin(va) * 1.3, vz + 0.88, 0.07, 0.07, 0.07, [0.7, 0.72, 0.78], 6, 4); }
    bx(E, vx - 0.35, 3.2, vz + 0.02, vx + 0.35, 3.34, vz + 0.1, [1, 0.2, 0.15], 0, 0, 'S');
    var vs = IB.dec.add(256, 64, function (g, w, h) { g.fillStyle = '#10161f'; g.fillRect(0, 0, w, h); glowText(g, '金庫 VAULT', w / 2, h / 2, 30, '#ffd24a'); });
    dec(vs, 'z', 1, vz + 0.56, vx, 2.95, 1.7, 0.42, 1);
    colB(vx - 1.9, vz, vx + 1.9, vz + 1.05, 3.1, 'prop');
    // lobby: pillars, benches, writing desk, ATMs, plants, rope line, rug
    for (i = 0; i < 2; i++) { x = -2.8 - i * 3.4; vtube(M, x, 0, 0.3, 0.34, 0.3, 0.14, 16, [0.5, 0.5, 0.54]); vtube(M, x, 0.14, 0.3, 0.26, 0.24, H - 0.34, 20, [0.9, 0.88, 0.84]); vtube(M, x, H - 0.2, 0.3, 0.34, 0.34, 0.2, 16, [0.5, 0.5, 0.54]); colB(x - 0.34, -0.04, x + 0.34, 0.64, H, 'prop'); }
    rug(-1.5, 2.2, 5.2, 2.6, '#1e2c44', '#c8a24a', 0.9);
    bx(M, -7.4, 0, 1.6, -6.6, 0.46, 3.4, [0.3, 0.2, 0.14], 14, 1, 'NSEWT'); colB(-7.4, 1.6, -6.6, 3.4, 0.9, 'prop');   // bench
    bx(M, -3.9, 0.78, 2.8, -2.7, 0.84, 3.7, [0.45, 0.3, 0.2], 14, 1, 'NSEWT'); for (i = 0; i < 4; i++) bx(M, -3.9 + (i % 2) * 1.12, 0, 2.8 + (i >> 1) * 0.84, -3.82 + (i % 2) * 1.12, 0.78, 2.88 + (i >> 1) * 0.84, [0.3, 0.2, 0.14]);
    colB(-3.9, 2.8, -2.7, 3.7, 1.2, 'prop');
    for (i = 0; i < 2; i++) { var az = 1.2 + i * 1.2; bx(M, hw - 0.7, 0, az, hw - 0.05, 1.5, az + 0.8, [0.2, 0.24, 0.3], 12, 1, 'NSEWT'); plane(E, 'x', -1, hw - 0.71, az + 0.15, az + 0.65, 0.95, 1.35, 0, [0.3, 0.8, 1], 1, 1); colB(hw - 0.7, az, hw - 0.05, az + 0.8, 1.5, 'prop'); }
    plant(-hw + 0.7, hd - 0.8, 1.3); plant(hw - 0.8, -1.2, 1.2); plant(-hw + 0.7, 0.6, 1.1);
    for (i = 0; i < 3; i++) { var rx = 2.0 + i * 1.2; vtube(M, rx, 0, 2.2, 0.05, 0.04, 0.9, 8, [0.85, 0.7, 0.25]); if (i) tube(M, rx - 1.2, 0.82, 2.2, rx, 0.82, 2.2, 0.018, 0.018, 6, [0.7, 0.1, 0.12], true, true); }
    var pal = [['#4d79ff', '#4dd0ff', '存款優惠', '年利率 1.8%'], ['#7bd88f', '#2a9d8f', '房屋貸款', '最低 2.1% 起']];
    for (i = 0; i < 2; i++) { var pp = pal[i], pr = IB.dec.add(128, 192, (function (a, bb2, h, s) { return function (g, w, hh) { paintPoster(g, w, hh, a, bb2, h, s); }; })(pp[0], pp[1], pp[2], pp[3])); dec(pr, 'x', -1, hw, 0.3 + i * 1.6, 2.2, 0.6, 0.85, 0.95); }
    var cam = IB.dec.add(192, 64, function (g, w, h) { paintNeonSign(g, w, h, '24H 監視中', '#ff4d6d'); }); dec(cam, 'z', -1, hd, 0, 2.7, 1.0, 0.33, 1);
    var ex = IB.dec.add(128, 40, function (g, w, h) { g.fillStyle = '#0a5a2a'; g.fillRect(0, 0, w, h); plainText(g, '出口 EXIT', w / 2, h / 2, 22, '#e8ffe8'); }); dec(ex, 'z', -1, hd, 0, 2.6, 0.7, 0.22, 1);
  }

  // ---------- gun shop ----------
  function rifle(x, y, z, col, wood, len) {
    var M = IB.M; len = len || 1;
    bx(M, x - 0.42 * len, y - 0.035, z, x - 0.12 * len, y + 0.05, z + 0.05, wood, 2, 1, 'NSET');   // stock
    bx(M, x - 0.14 * len, y - 0.04, z, x + 0.2 * len, y + 0.05, z + 0.055, col);                    // receiver
    tube(M, x + 0.2 * len, y + 0.012, z + 0.027, x + 0.62 * len, y + 0.012, z + 0.027, 0.014, 0.011, 7, [0.1, 0.1, 0.12], true, true);
    bx(M, x + 0.2 * len, y - 0.04, z, x + 0.5 * len, y + 0.0, z + 0.05, wood, 2, 1, 'NSET');       // handguard
    bx(M, x + 0.0, y - 0.15, z + 0.005, x + 0.07, y - 0.04, z + 0.05, [0.12, 0.12, 0.13]);           // magazine
    tube(M, x - 0.05, y + 0.07, z + 0.027, x + 0.17, y + 0.07, z + 0.027, 0.02, 0.02, 8, [0.08, 0.08, 0.1], true, true);   // scope
  }
  function pistol(x, y, z, col) {
    var M = IB.M; bx(M, x, y, z, x + 0.2, y + 0.045, z + 0.03, col); bx(M, x, y - 0.12, z, x + 0.05, y, z + 0.03, [0.12, 0.12, 0.14]);
    bx(M, x + 0.2, y + 0.005, z + 0.008, x + 0.24, y + 0.03, z + 0.022, [0.08, 0.08, 0.1]);
  }
  function buildGun(rec) {
    var M = IB.M, E = IB.E, W = IB.W, D = IB.Dp, hw = W / 2, hd = D / 2, H = IB.H, zB = -hd, i, k;
    shell({
      floorCell: 8, floorCol: [0.5, 0.52, 0.56], floorTile: 2, ceilCell: 6, ceilCol: [0.3, 0.31, 0.34], backdrop: 'city',
      wall: { lowH: 0, upCell: 11, upCol: [0.42, 0.44, 0.5], tile: 1.2 }, base: [0.12, 0.12, 0.14], crown: [0.1, 0.1, 0.12], frame: [0.1, 0.1, 0.12],
      south: [{ a0: -0.9, a1: 0.9, y0: 0, y1: 2.4 }, { a0: -hw + 1.0, a1: -1.9, y0: 1.0, y1: 2.6 }, { a0: 1.9, a1: hw - 1.0, y0: 1.0, y1: 2.6 }]
    });
    // track lights + cameras
    for (i = -2; i <= 2; i++) { bx(M, i * 2.2 - 0.08, H - 0.2, -hd + 0.5, i * 2.2 + 0.08, H, -hd + 0.7, [0.1, 0.1, 0.12]); sphere(E, i * 2.2, H - 0.22, -hd + 0.6, 0.07, 0.05, 0.07, [1, 0.9, 0.7], 6, 4); }
    bx(M, -hw, H - 0.07, -hd + 0.4, hw, H, -hd + 0.5, [0.12, 0.12, 0.14], 0, 0, 'NSEW');
    for (i = -1; i <= 1; i += 2) { sphere(M, i * 4.5, H - 0.1, 0, 0.16, 0.12, 0.16, [0.12, 0.12, 0.14], 8, 4); sphere(E, i * 4.5, H - 0.2, 0.0, 0.03, 0.02, 0.03, [1, 0.1, 0.1], 5, 3); }
    addLight(-3, 3.0, -1.5, 0xffe0b0, 1.0, 15); addLight(3, 3.0, 0.5, 0xffd0a0, 0.9, 15);
    // back wall display: rows of rifles and shotguns on the slat wall
    for (k = 0; k < 2; k++) {
      var rowY = 2.35 - k * 0.7;
      bx(E, -hw + 0.6, rowY + 0.28, zB + 0.04, hw - 0.6, rowY + 0.31, zB + 0.1, [1, 0.85, 0.6], 0, 0, 'S');
      for (i = 0; i < 5; i++) rifle(-hw + 2.0 + i * 2.0 - 0.1, rowY, zB + 0.1, k ? [0.12, 0.12, 0.14] : [0.16, 0.17, 0.19], k ? [0.38, 0.22, 0.12] : [0.13, 0.13, 0.15], 1.1);
    }
    bx(M, -hw + 0.4, 0, zB, hw - 0.4, 1.0, zB + 0.55, [0.2, 0.15, 0.12], 2, 1, 'SEWT');
    for (i = 0; i < 8; i++) bx(M, -hw + 1.0 + i * 1.3, 1.0, zB + 0.1, -hw + 1.0 + i * 1.3 + 0.36, 1.2, zB + 0.4, [0.2 + (i % 3) * 0.2, 0.35, 0.2], 9, 0.4, 'S');
    colB(-hw + 0.4, zB, hw - 0.4, zB + 0.55, 2, 'prop');
    // neon sign
    var sg = IB.dec.add(512, 128, function (g, w, h) { paintNeonSign(g, w, h, 'AMMU-SWARM', '#ff3b3b', '槍械 • 彈藥 • 配件'); });
    dec(sg, 'z', 1, zB + 0.06, 0, 3.05, 4.2, 1.05, 1);
    // glass counter
    var cz0 = zB + 1.5, cz1 = cz0 + 0.9, cx0 = -4.2, cx1 = 4.2;
    bx(M, cx0, 0, cz0, cx1, 0.55, cz1, [0.18, 0.12, 0.1], 2, 1, 'NSEW'); bx(M, cx0, 0, cz0, cx1, 0.1, cz1, [0.07, 0.07, 0.08], 0, 0, 'NSEW');
    plane(M, 'y', 1, 0.55, cx0, cx1, cz0, cz1, 13, [0.55, 0.1, 0.14], 0.6, 0.6, null);
    for (i = 0; i < 6; i++) { pistol(cx0 + 0.5 + i * 1.3, 0.58, cz0 + 0.3, i % 2 ? [0.1, 0.1, 0.12] : [0.55, 0.56, 0.6]); pistol(cx0 + 0.6 + i * 1.3, 0.58, cz0 + 0.62, [0.14, 0.14, 0.16]); }
    plane(IB.G, 'z', 1, cz1, cx0, cx1, 0.55, 1.1, 0, [1, 1, 1], 1, 1); plane(IB.G, 'y', 1, 1.1, cx0, cx1, cz0, cz1, 0, [1, 1, 1], 1, 1);
    plane(IB.G, 'x', -1, cx0, cz0, cz1, 0.55, 1.1, 0, [1, 1, 1], 1, 1); plane(IB.G, 'x', 1, cx1, cz0, cz1, 0.55, 1.1, 0, [1, 1, 1], 1, 1);
    bx(M, cx0 - 0.03, 1.1, cz0 - 0.03, cx1 + 0.03, 1.15, cz0 + 0.04, [0.1, 0.1, 0.12]); bx(M, cx0 - 0.03, 1.1, cz1 - 0.04, cx1 + 0.03, 1.15, cz1 + 0.03, [0.1, 0.1, 0.12]);
    bx(M, cx0 - 0.03, 0.55, cz1 - 0.01, cx1 + 0.03, 0.6, cz1 + 0.03, [0.1, 0.1, 0.12]);
    bx(E, cx0 + 0.1, 1.07, cz0 + 0.1, cx1 - 0.1, 1.09, cz1 - 0.1, [1, 0.95, 0.85], 0, 0, 'T');
    colB(cx0 - 0.04, cz0 - 0.04, cx1 + 0.04, cz1 + 0.04, 1.45, 'prop');
    register(-3.4, 1.15, cz0 + 0.25, Math.PI); register(3.4, 1.15, cz0 + 0.25, Math.PI);
    // ammo shelving east wall and gear wall west
    gondola(hw - 0.3, 0.2, hd * 2 - 4.2, 'z', 2.0, [1, 0.85, 0.6], true, 9);
    gondola(-hw + 0.3, 0.6, hd * 2 - 5, 'z', 1.9, [0.8, 0.95, 0.8], true, 9);
    // targets on the west wall (decals)
    var tg = IB.dec.add(128, 160, function (g, w, h) {
      g.fillStyle = '#e9e2cf'; g.fillRect(0, 0, w, h); g.translate(w / 2, h * 0.55);
      for (var r = 5; r >= 1; r--) { g.fillStyle = r % 2 ? '#1a1a1a' : '#e9e2cf'; g.beginPath(); g.arc(0, 0, r * 11, 0, 6.3); g.fill(); g.strokeStyle = '#999'; g.stroke(); }
      g.fillStyle = '#d22'; g.beginPath(); g.arc(0, 0, 5, 0, 6.3); g.fill(); g.fillStyle = '#111'; for (var q = 0; q < 6; q++) { g.beginPath(); g.arc((q * 7 % 29) - 14, (q * 11 % 31) - 15, 2, 0, 6.3); g.fill(); }
    });
    for (i = 0; i < 3; i++) dec(tg, 'x', 1, -hw, -2.4 + i * 2.4, 2.55, 0.7, 0.9, 1);
    // wall notices
    var nt = IB.dec.add(192, 128, function (g, w, h) { g.fillStyle = '#f4efe0'; g.fillRect(0, 0, w, h); g.fillStyle = '#b22'; g.fillRect(0, 0, w, 30); plainText(g, '店內規定', w / 2, 15, 22, '#fff'); plainText(g, '槍枝禁止裝彈', w / 2, 58, 18, '#222'); plainText(g, '購買需成年', w / 2, 84, 18, '#222'); plainText(g, '禁止外借', w / 2, 108, 18, '#222'); });
    dec(nt, 'x', -1, hw, -1, 2.6, 0.9, 0.6, 1);
    // vest mannequins + display stand + safe
    for (i = -1; i <= 1; i += 2) { mannequin(i * 3.7, 0.6, [0.35, 0.38, 0.28]); bx(M, i * 3.7 - 0.2, 1.0, 0.6 - 0.12, i * 3.7 + 0.2, 1.42, 0.6 + 0.12, [0.22, 0.25, 0.18], 13, 0.4, 'NSEWT'); }
    bx(M, -hw + 0.3, 0, hd - 2.5, -hw + 1.3, 1.1, hd - 1.2, [0.2, 0.22, 0.24], 12, 1, 'NSEWT'); tube(M, -hw + 1.32, 0.6, hd - 1.85, -hw + 1.38, 0.6, hd - 1.85, 0.12, 0.12, 12, [0.7, 0.7, 0.72], true, true);
    colB(-hw + 0.3, hd - 2.5, -hw + 1.3, hd - 1.2, 1.2, 'prop');
    rug(0, hd - 0.7, 1.6, 0.9, '#1c1d22', '#ff3b3b', 1);
    var op = IB.dec.add(192, 64, function (g, w, h) { paintNeonSign(g, w, h, '營業中', '#ff9a3b'); }); dec(op, 'z', -1, hd, 0, 2.7, 1.0, 0.33, 1);
    var ex = IB.dec.add(128, 40, function (g, w, h) { g.fillStyle = '#0a5a2a'; g.fillRect(0, 0, w, h); plainText(g, '出口 EXIT', w / 2, h / 2, 22, '#e8ffe8'); }); dec(ex, 'z', -1, hd, 0, 2.6, 0.7, 0.22, 1);
  }

  // ---------- wall shelf with shoes / caps / bags ----------
  function wallShelf(axis, f, sg, a0, a1, h, depth, tiers) {
    var M = IB.M, t, n, a, yb, step = (h - 0.2) / tiers, d2 = depth / 2, cols = [[0.85, 0.2, 0.2], [0.2, 0.4, 0.85], [0.95, 0.85, 0.3], [0.2, 0.7, 0.45], [0.9, 0.9, 0.92], [0.12, 0.12, 0.14], [0.8, 0.45, 0.2]];
    function B(x0, y0, z0, x1, y1, z1, c, m) { bx(M, x0, y0, z0, x1, y1, z1, c, 0, 0, m); }
    if (axis === 'x') { B(Math.min(f, f + sg * 0.03), 0, a0, Math.max(f, f + sg * 0.03), h, a1, [0.88, 0.86, 0.82]); } else { B(a0, 0, Math.min(f, f + sg * 0.03), a1, h, Math.max(f, f + sg * 0.03), [0.88, 0.86, 0.82]); }
    for (t = 0; t < tiers; t++) {
      yb = 0.25 + t * step;
      var q0 = f + sg * 0.03, q1 = f + sg * depth;
      if (axis === 'x') B(Math.min(q0, q1), yb - 0.03, a0, Math.max(q0, q1), yb, a1, [0.95, 0.95, 0.96]); else B(a0, yb - 0.03, Math.min(q0, q1), a1, yb, Math.max(q0, q1), [0.95, 0.95, 0.96]);
      for (a = a0 + 0.3; a < a1 - 0.25; a += 0.42) {
        var c = cols[Math.floor(IB.rg() * cols.length)], kind = (t + Math.round(a * 3)) % 3, px = axis === 'x' ? f + sg * d2 : a, pz = axis === 'x' ? a : f + sg * d2;
        if (kind === 0) { bx(M, px - 0.1, yb, pz - 0.1, px + 0.1, yb + 0.05, pz + 0.1, [0.95, 0.95, 0.95]); bx(M, px - 0.09, yb + 0.05, pz - 0.09, px + 0.09, yb + 0.15, pz + 0.04, c); }
        else if (kind === 1) { sphere(M, px, yb + 0.03, pz, 0.11, 0.1, 0.11, c, 8, 4); bx(M, px - 0.07, yb, pz + (axis === 'x' ? -sg * 0.05 : sg * 0.05) - 0.07, px + 0.07, yb + 0.02, pz + 0.07, mulc(c, 0.7)); }
        else { bx(M, px - 0.12, yb, pz - 0.08, px + 0.12, yb + 0.2, pz + 0.08, c); tube(M, px - 0.05, yb + 0.2, pz, px + 0.05, yb + 0.2, pz, 0.03, 0.03, 6, [0.15, 0.15, 0.15], true, true); }
      }
    }
    if (axis === 'x') colB(Math.min(f, f + sg * depth), a0, Math.max(f, f + sg * depth), a1, h, 'prop'); else colB(a0, Math.min(f, f + sg * depth), a1, Math.max(f, f + sg * depth), h, 'prop');
  }
  function roundRack(x, z, palette) {
    var M = IB.M, i;
    vtube(M, x, 0, z, 0.25, 0.25, 0.04, 14, [0.12, 0.12, 0.14]); vtube(M, x, 0.04, z, 0.025, 0.025, 1.6, 7, [0.75, 0.76, 0.8]);
    vtube(M, x, 1.6, z, 0.58, 0.58, 0.03, 18, [0.78, 0.8, 0.84]);
    for (i = 0; i < 12; i++) { var a = i / 12 * 6.28319, c = palette[i % palette.length]; tube(M, x + Math.cos(a) * 0.5, 0.62, z + Math.sin(a) * 0.5, x + Math.cos(a) * 0.5, 1.54, z + Math.sin(a) * 0.5, 0.17, 0.05, 8, c, false, true); }
    colB(x - 0.65, z - 0.65, x + 0.65, z + 0.65, 1.8, 'prop');
  }

  // ---------- clothes shop ----------
  function buildClothes(rec) {
    var M = IB.M, E = IB.E, W = IB.W, D = IB.Dp, hw = W / 2, hd = D / 2, H = IB.H, zB = -hd, i, k, pal = [[0.85, 0.2, 0.3], [0.2, 0.45, 0.85], [0.95, 0.8, 0.25], [0.25, 0.7, 0.5], [0.9, 0.9, 0.92], [0.15, 0.17, 0.22], [0.75, 0.35, 0.75], [0.95, 0.55, 0.2]];
    shell({
      floorCell: 2, floorCol: [0.84, 0.66, 0.46], floorTile: 2, ceilCell: 5, ceilCol: [0.96, 0.95, 0.95], backdrop: 'city',
      wall: { lowH: 0, upCell: 5, upCol: [0.96, 0.93, 0.95], tile: 2 }, northWall: { lowH: 0, upCell: 5, upCol: [0.93, 0.62, 0.72], tile: 2 }, base: [0.35, 0.28, 0.3], crown: [0.9, 0.88, 0.9], frame: [0.15, 0.13, 0.15],
      south: [{ a0: -0.9, a1: 0.9, y0: 0, y1: 2.4 }, { a0: -hw + 1.0, a1: -1.9, y0: 0.5, y1: 2.8 }, { a0: 1.9, a1: hw - 1.0, y0: 0.5, y1: 2.8 }]
    });
    for (i = -2; i <= 2; i++) { bx(M, i * 2.6 - 0.06, H - 0.2, -1.5, i * 2.6 + 0.06, H, 2.5, [0.12, 0.12, 0.14]); }
    for (i = -2; i <= 2; i++) for (k = 0; k < 3; k++) { var tz = -1 + k * 1.5; tube(M, i * 2.6, H - 0.2, tz, i * 2.6, H - 0.38, tz, 0.07, 0.09, 8, [0.12, 0.12, 0.14], false, true); sphere(E, i * 2.6, H - 0.4, tz, 0.06, 0.04, 0.06, [1, 0.92, 0.75], 6, 3); }
    addLight(-3, 3.0, 1.5, 0xfff0e0, 1.0, 16); addLight(3, 3.0, -1.5, 0xffe8e8, 0.9, 16); addLight(2.0, 2.8, -3.8, 0xfff4e8, 0.7, 10);
    // fitting rooms (3 stalls) on the north wall west part
    var sx = [-6.6, -4.87, -3.13, -1.4], cc = [[0.82, 0.28, 0.45], [0.3, 0.5, 0.82], [0.9, 0.72, 0.3]], mr = IB.dec.add(128, 256, function (g, w, h) { paintMirror(g, w, h, '#f5b5c8'); });
    for (i = 0; i < 4; i++) { bx(M, sx[i] - 0.03, 0, zB, sx[i] + 0.03, 2.65, zB + 1.9, [0.97, 0.95, 0.92], 5, 2); colB(sx[i] - 0.03, zB, sx[i] + 0.03, zB + 1.9, 2.7, 'prop'); }
    bx(M, sx[0], 2.65, zB, sx[3], 2.72, zB + 1.9, [0.9, 0.9, 0.92], 0, 0, 'NSEWT');
    tube(M, sx[0], 2.55, zB + 1.85, sx[3], 2.55, zB + 1.85, 0.02, 0.02, 6, [0.8, 0.8, 0.84], true, true);
    for (i = 0; i < 3; i++) {
      var x0 = sx[i] + 0.06, x1 = sx[i + 1] - 0.06, zc = zB + 1.85;
      if (i === 1) drape(M, x0, x0 + 0.55, 0.25, 2.55, zc, 0.05, 2, cc[i]); else drape(M, x0, x1, 0.25, 2.55, zc, 0.06, 3, cc[i]);
      if (i === 1) drape(M, x1 - 0.5, x1, 0.25, 2.55, zc, 0.05, 2, cc[i]);
      dec(mr, 'z', 1, zB, (sx[i] + sx[i + 1]) / 2, 1.5, 0.9, 1.8, 0.9);
      bx(M, (sx[i] + sx[i + 1]) / 2 - 0.4, 0, zB + 0.1, (sx[i] + sx[i + 1]) / 2 + 0.4, 0.45, zB + 0.55, [0.55, 0.38, 0.25], 2, 1);
      bx(E, (sx[i] + sx[i + 1]) / 2 - 0.3, 2.62, zB + 0.2, (sx[i] + sx[i + 1]) / 2 + 0.3, 2.64, zB + 0.8, [1, 0.96, 0.85], 0, 0, 'T');
    }
    var fs = IB.dec.add(256, 64, function (g, w, h) { paintNeonSign(g, w, h, '試衣間', '#ff7ac8', 'FITTING ROOMS'); }); dec(fs, 'z', 1, zB, -4.0, 3.0, 2.2, 0.55, 1);
    // big mirror + wardrobe spot
    var mb = IB.dec.add(256, 192, function (g, w, h) { paintMirror(g, w, h, '#fbd6a8'); });
    dec(mb, 'z', 1, zB, 2.0, 1.5, 3.4, 2.5, 0.95);
    var gold = [0.86, 0.68, 0.3];
    bx(M, 0.2, 0.1, zB, 3.8, 0.28, zB + 0.1, gold); bx(M, 0.2, 2.72, zB, 3.8, 2.82, zB + 0.1, gold); bx(M, 0.12, 0.1, zB, 0.3, 2.82, zB + 0.1, gold); bx(M, 3.7, 0.1, zB, 3.88, 2.82, zB + 0.1, gold);
    bx(E, 0.3, 2.9, zB, 3.7, 2.96, zB + 0.28, [1, 0.95, 0.8], 0, 0, 'SB'); plane(E, 'y', -1, 2.9, 0.3, 3.7, zB, zB + 0.28, 0, [1, 0.95, 0.8], 1, 1);
    rug(2.0, -3.0, 2.6, 1.8, '#c46a8a', '#f6e1c6', 0.9);
    var ms = IB.dec.add(256, 64, function (g, w, h) { paintNeonSign(g, w, h, rec.nameZh.slice(0, 6), '#ffd23f'); }); dec(ms, 'z', 1, zB, 5.2, 2.7, 2.0, 0.5, 1);
    // counter (east) + shelves behind
    counterBox(4.6, -0.2, 5.4, 3.0, 1.05, [0.88, 0.5, 0.62], [0.93, 0.93, 0.95], 5);
    register(5.0, 1.11, 1.4, Math.PI / 2);
    for (i = 0; i < 3; i++) bx(M, 4.7, 1.05, 2.4 - i * 0.55, 5.1, 1.35, 2.7 - i * 0.55, pal[i * 2], 10, 0.3, 'NSEWT');
    wallShelf('x', hw, -1, -0.4, 3.4, 2.5, 0.35, 5);
    // north wall east: hats and shoes
    wallShelf('z', zB, 1, 4.2, 6.9, 2.4, 0.4, 5);
    // west wall: folded stacks + hanging rail with garments
    gondola(-hw + 0.3, 0.6, 5.6, 'z', 2.2, null, true, 10);
    tube(M, -hw + 1.15, 1.7, -2.2, -hw + 1.15, 1.7, 3.3, 0.018, 0.018, 6, [0.8, 0.82, 0.86], true, true);
    for (i = 0; i < 22; i++) { var gz = -2.1 + i * 0.25, gc = pal[(i * 3) % pal.length]; tube(M, -hw + 1.15, 1.7, gz, -hw + 1.15, 1.62, gz, 0.006, 0.006, 3, [0.7, 0.7, 0.7], false, false); bx(M, -hw + 0.95, 0.85, gz - 0.035, -hw + 1.35, 1.62, gz + 0.035, gc, 13, 0.5, 'NSEWT'); }
    colB(-hw + 0.85, -2.3, -hw + 1.45, 3.4, 1.9, 'prop');
    // center: round racks, folded table
    roundRack(-3.3, 0.6, pal); roundRack(3.2, -1.2, [pal[2], pal[5], pal[1], pal[0], pal[6]]);
    bx(M, -1.6, 0, -1.7, 0.6, 0.78, -0.6, [0.62, 0.45, 0.3], 2, 1, 'NSEW'); bx(M, -1.65, 0.78, -1.75, 0.65, 0.84, -0.55, [0.7, 0.52, 0.34], 2, 1, 'NSEWT');
    for (i = 0; i < 4; i++) bx(M, -1.5 + i * 0.5, 0.84, -1.6, -1.15 + i * 0.5, 1.12, -1.2, pal[(i * 2 + 1) % pal.length], 10, 0.35, 'NSEWT');
    for (i = 0; i < 3; i++) bx(M, -1.4 + i * 0.6, 0.84, -1.05, -1.0 + i * 0.6, 1.04, -0.7, pal[(i * 3 + 2) % pal.length], 10, 0.35, 'NSEWT');
    colB(-1.65, -1.75, 0.65, -0.55, 1.45, 'prop');
    // mannequins in the front windows
    mannequin(-4.4, 3.9, pal[0]); mannequin(-2.9, 3.9, pal[1]); mannequin(4.4, 3.9, pal[5], [0.85, 0.7, 0.58]);
    plant(-hw + 0.7, hd - 0.8, 1.1); plant(hw - 0.7, hd - 0.8, 1.2);
    rug(0, hd - 0.7, 1.6, 0.9, '#3a2a30', '#ffd23f', 1);
    var op = IB.dec.add(192, 64, function (g, w, h) { paintNeonSign(g, w, h, '營業中', '#ff7ac8'); }); dec(op, 'z', -1, hd, 0, 2.7, 1.0, 0.33, 1);
    var ex = IB.dec.add(128, 40, function (g, w, h) { g.fillStyle = '#0a5a2a'; g.fillRect(0, 0, w, h); plainText(g, '出口 EXIT', w / 2, h / 2, 22, '#e8ffe8'); }); dec(ex, 'z', -1, hd, 0, 2.6, 0.7, 0.22, 1);
    var sale = IB.dec.add(128, 192, function (g, w, h) { paintPoster(g, w, h, '#ff4d8d', '#ffb347', 'SALE', '新品上架'); }); dec(sale, 'x', 1, -hw, -3.6, 2.2, 0.8, 1.15, 0.95);
  }

  // ---------- cafe ----------
  function buildCafe(rec) {
    var M = IB.M, E = IB.E, W = IB.W, D = IB.Dp, hw = W / 2, hd = D / 2, H = IB.H, zB = -hd, i, wood = [0.45, 0.28, 0.16];
    shell({
      floorCell: 2, floorCol: [0.6, 0.4, 0.26], floorTile: 2, ceilCell: 2, ceilCol: [0.4, 0.28, 0.2], backdrop: 'city',
      wall: { lowH: 1.1, lowCell: 2, lowCol: [0.45, 0.3, 0.2], upCell: 7, upCol: [0.86, 0.52, 0.4], tile: 1.5, rail: [0.3, 0.2, 0.12] }, base: [0.22, 0.15, 0.1], crown: [0.3, 0.2, 0.13], frame: [0.2, 0.14, 0.1],
      south: [{ a0: -0.9, a1: 0.9, y0: 0, y1: 2.4 }, { a0: -hw + 0.8, a1: -1.9, y0: 0.7, y1: 2.7 }, { a0: 1.9, a1: hw - 0.8, y0: 0.7, y1: 2.7 }],
      east: [{ a0: -1.4, a1: 2.2, y0: 0.9, y1: 2.5 }]
    });
    for (i = -1; i <= 1; i += 2) { pendant(i * 3.6, 0.5, 1.7, 0.28, [0.85, 0.5, 0.2]); pendant(i * 3.6, 3.0, 1.7, 0.28, [0.85, 0.5, 0.2]); }
    for (i = -2; i <= 2; i++) pendant(i * 1.6, -2.7, 2.0, 0.2, [0.2, 0.2, 0.22]);
    addLight(-3.5, 2.6, 1.2, 0xffc890, 1.1, 14); addLight(3.5, 2.6, 1.2, 0xffc890, 1.0, 14); addLight(0, 2.6, -3.0, 0xffe0b0, 0.8, 10);
    // bar
    counterBox(-4.2, -3.2, 4.2, -2.3, 1.1, wood, [0.22, 0.22, 0.25], 2);
    for (i = 0; i < 6; i++) { var sx = [-3.9, -2.7, -1.5, 1.5, 2.7, 3.9][i]; vtube(IB.M, sx, 0, -1.65, 0.2, 0.22, 0.04, 12, [0.15, 0.15, 0.17]); vtube(M, sx, 0.04, -1.65, 0.03, 0.03, 0.62, 6, [0.7, 0.7, 0.74]); vtube(M, sx, 0.66, -1.65, 0.19, 0.19, 0.08, 14, [0.7, 0.2, 0.18]); colB(sx - 0.2, -1.85, sx + 0.2, -1.45, 0.8, 'prop'); }
    bx(M, -5.5, 0, zB, 5.5, 0.95, zB + 0.5, wood, 2, 1, 'SEWT'); bx(M, -5.55, 0.95, zB, 5.55, 1.0, zB + 0.55, [0.2, 0.2, 0.22], 14, 1, 'NSEWT');
    for (i = 0; i < 2; i++) { bx(M, -5.4, 1.5 + i * 0.5, zB, 5.4, 1.54 + i * 0.5, zB + 0.28, [0.4, 0.26, 0.15], 2, 1, 'SEWT'); }
    var jc = [[0.85, 0.3, 0.2], [0.95, 0.85, 0.5], [0.3, 0.6, 0.4], [0.9, 0.9, 0.9], [0.55, 0.3, 0.2]];
    for (i = 0; i < 22; i++) { var jx = -5.2 + i * 0.48, jy = 1.54 + (i % 2) * 0.5; if (i % 3 === 0) tube(M, jx, jy, zB + 0.14, jx, jy + 0.2, zB + 0.14, 0.07, 0.07, 8, [0.85, 0.9, 0.95], true, true); else tube(M, jx, jy, zB + 0.14, jx, jy + 0.12, zB + 0.14, 0.05, 0.04, 8, jc[i % 5], true, true); }
    colB(-5.5, zB, 5.5, zB + 0.55, 2, 'prop');
    // espresso machine, grinder, pastry case
    bx(M, -2.5, 1.0, zB + 0.05, -1.2, 1.5, zB + 0.45, [0.78, 0.8, 0.84], 12, 1, 'NSEWT'); bx(M, -2.5, 1.5, zB + 0.05, -1.2, 1.55, zB + 0.45, [0.2, 0.2, 0.22], 0, 0, 'NSEWT');
    for (i = 0; i < 3; i++) { tube(M, -2.3 + i * 0.4, 1.12, zB + 0.45, -2.3 + i * 0.4, 1.12, zB + 0.62, 0.04, 0.04, 8, [0.15, 0.15, 0.17], true, true); }
    tube(M, -0.7, 1.0, zB + 0.25, -0.7, 1.45, zB + 0.25, 0.1, 0.07, 10, [0.15, 0.15, 0.17], true, true); tube(M, -0.7, 1.45, zB + 0.25, -0.7, 1.62, zB + 0.25, 0.07, 0.12, 10, [0.8, 0.8, 0.84], true, true);
    bx(M, 1.8, 1.1, -3.1, 3.5, 1.2, -2.4, [0.3, 0.2, 0.14], 2, 1, 'NSEWT'); plane(M, 'z', 1, -2.4, 1.8, 3.5, 1.2, 1.6, 10, [1, 0.95, 0.9], 0.6, 0.4); bx(M, 1.8, 1.2, -3.1, 3.5, 1.6, -3.05, [1, 1, 1], 0, 0, 'S');
    plane(IB.G, 'z', 1, -2.38, 1.8, 3.5, 1.2, 1.6, 0, [1, 1, 1], 1, 1); plane(IB.G, 'y', 1, 1.6, 1.8, 3.5, -3.1, -2.38, 0, [1, 1, 1], 1, 1);
        register(-3.6, 1.1, -2.7, Math.PI);
    var mn = IB.dec.add(512, 200, function (g, w, h) {
      g.fillStyle = '#1f2d26'; g.fillRect(0, 0, w, h); g.strokeStyle = '#6b4a2a'; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10);
      plainText(g, '今日咖啡菜單', w / 2, 30, 32, '#fff3c8'); var it = [['美式', '$60'], ['拿鐵', '$85'], ['卡布奇諾', '$85'], ['焦糖瑪奇朵', '$95'], ['可頌 / 鬆餅', '$55']];
      for (var q = 0; q < it.length; q++) { plainText(g, it[q][0], 80, 70 + q * 26, 22, '#e8e8e8', 'left', 'normal'); plainText(g, it[q][1], w - 80, 70 + q * 26, 22, '#ffd27a', 'right', 'normal'); g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(220, 76 + q * 26, w - 380, 1); }
    });
    dec(mn, 'z', 1, zB, 0, 2.75, 4.4, 1.2, 0.95);
    var sg = IB.dec.add(256, 96, function (g, w, h) { paintNeonSign(g, w, h, '咖啡 CAFE', '#ffb86b'); }); dec(sg, 'x', 1, -hw, -0.6, 2.35, 2.2, 0.8, 1);
    // tables and chairs
    var tp = [[-4.2, 0.4], [-4.2, 2.9], [4.2, 0.4], [4.2, 2.9]];
    for (i = 0; i < 4; i++) { var t = tp[i]; roundTable(t[0], t[1], 0.48, [0.85, 0.7, 0.5]); chair(t[0] - 0.8, t[1], Math.PI / 2, [0.25, 0.17, 0.12], [0.75, 0.3, 0.25]); chair(t[0] + 0.8, t[1], -Math.PI / 2, [0.25, 0.17, 0.12], [0.75, 0.3, 0.25]); tube(M, t[0], 0.75, t[1], t[0], 0.86, t[1], 0.04, 0.035, 8, [0.95, 0.95, 0.95], true, true); }
    plant(-hw + 0.6, -1.4, 1.3); plant(hw - 0.6, 3.6, 1.2); plant(hw - 0.6, -2.0, 1.0);
    for (i = 0; i < 14; i++) sphere(E, -5.6 + i * 0.8, 3.15 - Math.sin(i / 13 * 3.14159) * 0.3, zB + 0.25, 0.045, 0.045, 0.045, [1, 0.85, 0.5], 5, 3);
    rug(0, hd - 0.7, 1.6, 0.9, '#3a2418', '#ffb86b', 1);
    var op = IB.dec.add(192, 64, function (g, w, h) { paintNeonSign(g, w, h, '營業中', '#ff9a3b'); }); dec(op, 'z', -1, hd, 0, 2.7, 1.0, 0.33, 1);
    var ex = IB.dec.add(128, 40, function (g, w, h) { g.fillStyle = '#0a5a2a'; g.fillRect(0, 0, w, h); plainText(g, '出口 EXIT', w / 2, h / 2, 22, '#e8ffe8'); }); dec(ex, 'z', -1, hd, 0, 2.6, 0.7, 0.22, 1);
  }

  // ---------- safehouse apartment / house / stilt cabin ----------
  function buildHome(rec) {
    var M = IB.M, E = IB.E, W = IB.W, D = IB.Dp, hw = W / 2, hd = D / 2, H = IB.H, zB = -hd, i, th = rec.theme, rustic = th === 'stilt';
    var T = th === 'jason' ? { fl: [0.5, 0.33, 0.22], wl: [0.84, 0.8, 0.72], ac: [0.24, 0.32, 0.48], sofa: [0.45, 0.28, 0.2], bed: [0.22, 0.3, 0.5], bd: 'suburb', cab: [0.35, 0.25, 0.2] } :
      (rustic ? { fl: [0.42, 0.3, 0.2], wl: [0.6, 0.42, 0.27], ac: [0.52, 0.36, 0.24], sofa: [0.3, 0.45, 0.36], bed: [0.55, 0.35, 0.3], bd: 'swamp', cab: [0.45, 0.32, 0.2] } :
        { fl: [0.86, 0.68, 0.48], wl: [0.97, 0.92, 0.87], ac: [0.36, 0.66, 0.63], sofa: [0.8, 0.46, 0.56], bed: [0.92, 0.52, 0.46], bd: 'city', cab: [0.9, 0.9, 0.92] } );
    shell({
      floorCell: 2, floorCol: T.fl, floorTile: 2, ceilCell: rustic ? 2 : 5, ceilCol: rustic ? [0.38, 0.27, 0.18] : [0.97, 0.96, 0.94], backdrop: T.bd,
      wall: { lowH: rustic ? 0 : 0.0, upCell: rustic ? 2 : 5, upCol: T.wl, tile: 2 }, northWall: { lowH: 0, upCell: rustic ? 2 : 5, upCol: T.ac, tile: 2 }, base: [0.3, 0.24, 0.2], crown: rustic ? [0.3, 0.2, 0.12] : [0.95, 0.94, 0.92], frame: [0.28, 0.22, 0.18],
      south: [{ a0: -0.9, a1: 0.9, y0: 0, y1: 2.2 }, { a0: -5.0, a1: -2.6, y0: 0.9, y1: 2.2 }, { a0: 2.6, a1: 5.0, y0: 0.9, y1: 2.2 }],
      east: [{ a0: -0.2, a1: 3.4, y0: 0.7, y1: 2.3 }]
    });
    if (rustic) for (i = -3; i <= 3; i++) bx(M, i * 2.0 - 0.12, H - 0.25, -hd, i * 2.0 + 0.12, H, hd, [0.3, 0.2, 0.12], 2, 1, 'NSEW');
    else { ceilLight(-3.5, -1, 1.0, 1.0, [1, 0.96, 0.86]); ceilLight(3.5, 0, 1.0, 1.0, [1, 0.96, 0.86]); ceilLight(-4.5, 2.5, 1.0, 1.0, [1, 0.96, 0.86]); }
    addLight(0.5, 2.6, -0.6, 0xffe8c8, 1.0, 14); addLight(-4.5, 2.6, 2.2, 0xfff0d8, 0.8, 11);
    // kitchen west wall
    counterBox(-hw, 0.6, -hw + 0.7, 3.3, 0.92, T.cab, rustic ? [0.35, 0.28, 0.2] : [0.85, 0.85, 0.88], rustic ? 2 : 5);
    bx(M, -hw + 0.16, 0.93, 1.1, -hw + 0.58, 0.95, 1.8, [0.2, 0.22, 0.25], 12, 1, 'T'); tube(M, -hw + 0.12, 0.95, 1.45, -hw + 0.12, 1.25, 1.45, 0.012, 0.012, 5, [0.85, 0.86, 0.9], true, true); tube(M, -hw + 0.12, 1.25, 1.45, -hw + 0.3, 1.25, 1.45, 0.012, 0.012, 5, [0.85, 0.86, 0.9], true, true);
    bx(M, -hw + 0.05, 0.93, 2.1, -hw + 0.65, 0.98, 2.9, [0.12, 0.12, 0.14], 0, 0, 'NSEWT');
    for (i = 0; i < 4; i++) { var bxp = -hw + 0.22 + (i % 2) * 0.28, bzp = 2.28 + ((i / 2) | 0) * 0.4; tube(M, bxp, 0.98, bzp, bxp, 1.0, bzp, 0.08, 0.08, 10, [0.35, 0.35, 0.38], true, true); }
    bx(M, -hw, 1.55, 0.6, -hw + 0.4, 2.45, 3.3, T.cab, rustic ? 2 : 5, 1, 'SEWTN');
    for (i = 0; i < 4; i++) { tube(M, -hw + 0.42, 1.7, 0.95 + i * 0.7, -hw + 0.42, 1.95, 0.95 + i * 0.7, 0.012, 0.012, 5, [0.8, 0.8, 0.84], true, true); }
    bx(M, -hw, 0, 3.4, -hw + 0.78, 1.9, 4.45, [0.85, 0.87, 0.9], 12, 1, 'NSET'); bx(M, -hw + 0.77, 0.0, 3.4, -hw + 0.79, 1.9, 4.45, [0.85, 0.87, 0.9], 12, 1, 'E');
    tube(M, -hw + 0.83, 1.0, 3.5, -hw + 0.83, 1.5, 3.5, 0.014, 0.014, 5, [0.3, 0.3, 0.34], true, true); colB(-hw, 3.4, -hw + 0.8, 4.45, 1.9, 'prop');
    counterBox(-4.4, 1.0, -3.4, 3.0, 0.95, T.cab, [0.9, 0.9, 0.92], rustic ? 2 : 5);
    for (i = 0; i < 2; i++) { vtube(M, -2.9, 0, 1.5 + i, 0.19, 0.19, 0.05, 12, [0.15, 0.15, 0.17]); vtube(M, -2.9, 0.05, 1.5 + i, 0.025, 0.025, 0.58, 6, [0.7, 0.7, 0.74]); vtube(M, -2.9, 0.63, 1.5 + i, 0.18, 0.18, 0.08, 14, T.sofa); colB(-3.1, 1.3 + i, -2.7, 1.7 + i, 0.8, 'prop'); }
    // wardrobe (west wall, north)
    bx(M, -hw, 0, -4.7, -hw + 0.65, 2.3, -2.8, [0.5, 0.36, 0.24], 2, 1.2, 'NSET');
    bx(M, -hw + 0.64, 0, -4.7, -hw + 0.66, 2.3, -2.8, [0.55, 0.4, 0.27], 2, 1.2, 'E');
    var wm = IB.dec.add(96, 224, function (g, w, h) { paintMirror(g, w, h, '#ffd9b0'); });
    dec(wm, 'x', 1, -hw + 0.66, -3.3, 1.2, 0.85, 1.9, 0.95);
    tube(M, -hw + 0.7, 1.0, -3.76, -hw + 0.7, 1.4, -3.76, 0.014, 0.014, 5, [0.9, 0.8, 0.5], true, true); tube(M, -hw + 0.7, 1.0, -3.84, -hw + 0.7, 1.4, -3.84, 0.014, 0.014, 5, [0.9, 0.8, 0.5], true, true);
    bx(M, -hw + 0.65, 0, -3.81, -hw + 0.67, 2.3, -3.79, [0.2, 0.15, 0.1], 0, 0, 'E');
    colB(-hw, -4.7, -hw + 0.65, -2.8, 2.3, 'prop');
    // desk + laptop
    bx(M, -hw, 0.72, -2.0, -hw + 0.75, 0.78, -0.3, [0.55, 0.4, 0.28], 2, 1, 'NSEWT');
    bx(M, -hw + 0.02, 0, -2.0, -hw + 0.08, 0.72, -1.94, [0.2, 0.2, 0.22]); bx(M, -hw + 0.67, 0, -2.0, -hw + 0.73, 0.72, -1.94, [0.2, 0.2, 0.22]); bx(M, -hw + 0.02, 0, -0.36, -hw + 0.08, 0.72, -0.3, [0.2, 0.2, 0.22]); bx(M, -hw + 0.67, 0, -0.36, -hw + 0.73, 0.72, -0.3, [0.2, 0.2, 0.22]);
    bx(M, -hw + 0.25, 0.78, -1.35, -hw + 0.55, 0.8, -0.95, [0.7, 0.72, 0.76], 12); bx(M, -hw + 0.22, 0.8, -1.35, -hw + 0.26, 1.08, -0.95, [0.1, 0.1, 0.12]); bx(E, -hw + 0.265, 0.82, -1.32, -hw + 0.27, 1.06, -0.98, [0.35, 0.7, 1.0], 0, 0, 'E');
    tube(M, -hw + 0.55, 0.78, -1.9, -hw + 0.55, 1.05, -1.9, 0.02, 0.02, 6, [0.2, 0.2, 0.22], true, false); tube(M, -hw + 0.55, 1.05, -1.9, -hw + 0.5, 1.2, -1.82, 0.13, 0.07, 10, [0.9, 0.8, 0.4], false, true);
    chair(-hw + 1.4, -1.15, -Math.PI / 2, [0.2, 0.2, 0.24], [0.28, 0.28, 0.34]);
    colB(-hw, -2.0, -hw + 0.75, -0.3, 1.0, 'prop');
    // bed (north-east corner) + bedside table
    var bc = T.bed;
    bx(M, 4.5, 0, -4.9, 6.7, 0.32, -2.6, [0.45, 0.3, 0.2], 2, 1, 'SWE'); bx(M, 4.55, 0.32, -4.88, 6.65, 0.58, -2.62, [0.97, 0.96, 0.94], 4, 1.5, 'NSEWT');
    bx(M, 4.5, 0.32, -3.95, 6.7, 0.66, -2.55, bc, 4, 0.6, 'NSEWT'); bx(M, 4.5, 0.62, -3.95, 6.7, 0.7, -3.85, mulc(bc, 1.2), 0, 0, 'NSEWT');
    bx(M, 4.45, 0, -4.95, 6.75, 1.25, -4.85, [0.42, 0.28, 0.18], 2, 1, 'NSEWT');
    sphere(M, 5.15, 0.68, -4.4, 0.4, 0.1, 0.24, [0.98, 0.97, 0.96], 10, 5); sphere(M, 6.05, 0.68, -4.4, 0.4, 0.1, 0.24, [0.98, 0.97, 0.96], 10, 5);
    colB(4.45, -4.95, 6.75, -2.55, 0.7, 'prop');
    bx(M, 3.7, 0, -4.9, 4.38, 0.55, -4.3, [0.5, 0.35, 0.22], 2, 1, 'NSEWT'); tube(M, 4.04, 0.55, -4.6, 4.04, 0.7, -4.6, 0.04, 0.05, 8, [0.8, 0.7, 0.4], true, true); tube(M, 4.04, 0.7, -4.6, 4.04, 0.95, -4.6, 0.09, 0.15, 12, [1, 0.85, 0.55], false, false); bx(E, 3.94, 0.78, -4.7, 4.14, 0.9, -4.5, [1, 0.85, 0.55], 0, 0, 'NSEWT');
    colB(3.7, -4.9, 4.38, -4.3, 0.8, 'prop'); addLight(4.04, 1.1, -4.4, 0xffc890, 0.9, 7);
    // TV wall: console + TV (animated screen added separately)
    bx(M, -1.3, 0, -4.9, 2.3, 0.5, -4.4, [0.4, 0.3, 0.22], 2, 1, 'SEWT'); bx(M, -1.3, 0.5, -4.9, 2.3, 0.53, -4.4, [0.15, 0.15, 0.17], 0, 0, 'NSEWT');
    bx(M, -0.45, 0.95, -4.95, 1.45, 1.95, -4.88, [0.06, 0.06, 0.07], 0, 0, 'SEWT'); bx(M, 0.45, 0.53, -4.7, 0.55, 0.95, -4.65, [0.1, 0.1, 0.12]);
    colB(-1.3, -4.9, 2.3, -4.4, 0.9, 'prop');
    IB.tvQuad = { x0: -0.4, x1: 1.4, y0: 1.0, y1: 1.9, z: -4.87 };
    // sofa + coffee table + rug
    var sc = T.sofa;
    bx(M, -1.6, 0, -0.2, 2.4, 0.42, 0.7, mulc(sc, 0.8), 13, 1, 'NSEW'); bx(M, -1.5, 0.42, -0.1, 2.3, 0.6, 0.45, sc, 13, 1, 'NSEWT'); bx(M, -1.6, 0.42, 0.45, 2.4, 1.0, 0.75, sc, 13, 1, 'NSEWT');
    bx(M, -1.65, 0.0, -0.2, -1.4, 0.72, 0.75, mulc(sc, 0.9), 13, 1, 'NSEWT'); bx(M, 2.15, 0.0, -0.2, 2.45, 0.72, 0.75, mulc(sc, 0.9), 13, 1, 'NSEWT');
    for (i = 0; i < 3; i++) sphere(M, -0.8 + i * 1.3, 0.72, 0.35, 0.28, 0.08 + (i % 2) * 0.03, 0.2, [0.95 - i * 0.2, 0.85, 0.55 + i * 0.15], 8, 4);
    colB(-1.65, -0.2, 2.45, 0.75, 1.0, 'prop');
    bx(M, -0.5, 0.36, -2.6, 1.3, 0.42, -1.6, [0.35, 0.25, 0.18], 2, 1, 'NSEWT'); for (i = 0; i < 4; i++) bx(M, -0.45 + (i % 2) * 1.7, 0, -2.55 + ((i / 2) | 0) * 0.9, -0.35 + (i % 2) * 1.7, 0.36, -2.45 + ((i / 2) | 0) * 0.9, [0.2, 0.15, 0.1]);
    tube(M, 0.2, 0.42, -2.1, 0.2, 0.52, -2.1, 0.07, 0.05, 8, [0.95, 0.95, 0.95], true, true); bx(M, 0.6, 0.42, -2.3, 1.1, 0.45, -1.9, [0.8, 0.3, 0.3], 0, 0, 'NSEWT');
    colB(-0.5, -2.6, 1.3, -1.6, 0.5, 'prop');
    rug(0.4, -1.5, 4.2, 2.8, rustic ? '#6a4a30' : (th === 'jason' ? '#3a4a6a' : '#e8c9b0'), rustic ? '#d8b878' : (th === 'jason' ? '#c8b070' : '#4aa6a0'), 0.9);
    // shelves, plants, curtains, posters
    gondola(hw - 0.3, 4.15, 1.5, 'z', 2.0, [0.55, 0.45, 0.4], true, 9);
    plant(hw - 0.7, -1.2, 1.4); plant(-hw + 0.8, hd - 0.7, 1.0);
    if (!rustic) { drape(M, -5.2, -4.6, 0.3, 2.45, hd - 0.16, 0.05, 2, T.ac); drape(M, -3.0, -2.4, 0.3, 2.45, hd - 0.16, 0.05, 2, T.ac); drape(M, 2.4, 3.0, 0.3, 2.45, hd - 0.16, 0.05, 2, T.ac); drape(M, 4.6, 5.2, 0.3, 2.45, hd - 0.16, 0.05, 2, T.ac); }
    else { tube(M, -4.9, 2.1, hd - 0.2, -3.0, 2.1, hd - 0.2, 0.012, 0.012, 5, [0.2, 0.15, 0.1], true, true); }
    var pa = IB.dec.add(128, 160, function (g, w, h) { paintPoster(g, w, h, rustic ? '#6a8a5a' : '#ff8fa3', rustic ? '#3a5a4a' : '#6a5acd', rustic ? '釣魚' : 'NEON', rustic ? '草河' : '霓虹灣'); }); dec(pa, 'z', 1, zB, -3.2, 1.7, 0.8, 1.0, 0.95);
    var clk = IB.dec.add(96, 96, function (g, w, h) { g.fillStyle = '#f5f2ea'; g.beginPath(); g.arc(48, 48, 44, 0, 6.3); g.fill(); g.strokeStyle = '#3a3a3a'; g.lineWidth = 5; g.stroke(); g.lineWidth = 4; g.beginPath(); g.moveTo(48, 48); g.lineTo(48, 18); g.moveTo(48, 48); g.lineTo(68, 56); g.stroke(); });
    dec(clk, 'x', -1, hw, -2.5, 2.2, 0.5, 0.5, 1);
    var ds = IB.dec.add(256, 64, function (g, w, h) { g.fillStyle = 'rgba(20,20,24,0.9)'; g.fillRect(0, 0, w, h); plainText(g, '床鋪：按 Y 休息 • 衣櫃：按 Y 換裝', w / 2, h / 2, 18, '#ffe9a8'); });
    var mat = IB.dec.add(192, 64, function (g, w, h) { g.fillStyle = '#5a3a28'; g.fillRect(0, 0, w, h); g.strokeStyle = '#e8c890'; g.lineWidth = 3; g.strokeRect(4, 4, w - 8, h - 8); plainText(g, 'HOME 歡迎回家', w / 2, h / 2, 20, '#f6e3c4'); });
    dec(mat, 'y', 1, 0.004, 0, hd - 0.7, 1.6, 0.55, 1);
    var ex = IB.dec.add(128, 40, function (g, w, h) { g.fillStyle = '#0a5a2a'; g.fillRect(0, 0, w, h); plainText(g, '出口 EXIT', w / 2, h / 2, 22, '#e8ffe8'); }); dec(ex, 'z', -1, hd, 0, 2.38, 0.7, 0.2, 1);
    // stilt cabin extras: fishing rods + lanterns
    if (rustic) {
      for (i = 0; i < 3; i++) tube(M, hw - 0.1, 0.4, -4.5 + i * 0.3, hw - 0.25, 2.5, -4.5 + i * 0.3, 0.012, 0.006, 5, [0.2, 0.15, 0.1], true, true);
      tube(M, 0.2, 2.5, -1.0, 0.2, H, -1.0, 0.01, 0.01, 4, [0.1, 0.1, 0.1], false, false); tube(M, 0.2, 2.2, -1.0, 0.2, 2.5, -1.0, 0.1, 0.1, 10, [1, 0.8, 0.4], true, true); sphere(E, 0.2, 2.36, -1.0, 0.07, 0.1, 0.07, [1, 0.8, 0.4], 8, 5);
      tube(M, -3.0, 2.5, 2.0, -3.0, H, 2.0, 0.01, 0.01, 4, [0.1, 0.1, 0.1], false, false); tube(M, -3.0, 2.2, 2.0, -3.0, 2.5, 2.0, 0.1, 0.1, 10, [1, 0.8, 0.4], true, true); sphere(E, -3.0, 2.36, 2.0, 0.07, 0.1, 0.07, [1, 0.8, 0.4], 8, 5);
    }
  }

  // ---------- runtime: build / enter / exit ----------
  function paintTV(g, w, h, t) {
    var gr = g.createLinearGradient(0, 0, w, h), hue = (t * 30) % 360;
    gr.addColorStop(0, 'hsl(' + hue + ',70%,28%)'); gr.addColorStop(1, 'hsl(' + ((hue + 80) % 360) + ',70%,18%)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(w * (0.5 + 0.35 * Math.sin(t * 1.3)), h * (0.45 + 0.2 * Math.cos(t * 0.9)), 18, 0, 6.3); g.fill();
    g.fillStyle = 'rgba(255,200,60,0.5)'; g.fillRect(((t * 40) % (w + 40)) - 40, h * 0.3, 40, 8);
    g.fillStyle = '#c1121f'; g.fillRect(0, h * 0.78, w, h * 0.22); g.fillStyle = '#fff'; g.font = 'bold 12px ' + FONT; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText('霓虹新聞　天氣晴朗，今晚海灘有煙火　　　　　　　　　　', w - ((t * 38) % 420), h * 0.89);
    g.fillStyle = 'rgba(0,0,0,0.12)'; for (var y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
  }
  function buildInterior(rec) {
    var m = intMats(), kd = rec.size, st = Game.state;
    IB.rec = rec; IB.cx = rec.center.x; IB.cz = rec.center.z; IB.W = kd.w; IB.Dp = kd.d; IB.H = kd.h;
    IB.rg = mkRng(1000 + rec.idx * 31); IB.cols = []; IB.lights = []; IB.tvQuad = null;
    var tod = st.timeOfDay || 0.5; IB.night = Math.sin((tod - 0.25) * 6.28319) < 0.12;
    function nb() { var b = new Builder(); b.du = 0.125; b.dv = 0.875; return b; }
    IB.M = nb(); IB.E = nb(); IB.D = nb(); IB.G = nb(); IB.dec = new Decals();
    switch (rec.kind) {
      case 'gun': buildGun(rec); break;
      case 'clothes': buildClothes(rec); break;
      case 'cafe': buildCafe(rec); break;
      case 'safehouse': buildHome(rec); break;
      case 'bank': buildBank(rec); break;
      default: buildMart(rec);
    }
    var root = new THREE.Group(); root.position.set(IB.cx, 0, IB.cz); root.name = 'interior_' + rec.id;
    var geos = [], texs = [], stats = { verts: 0, calls: 0 };
    function add(B, mat, order) {
      if (!B.nv) return null;
      var g = B.build(), mesh = new THREE.Mesh(g, mat); mesh.renderOrder = order || 0; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      root.add(mesh); geos.push(g); stats.verts += B.nv; stats.calls++; return mesh;
    }
    add(IB.M, m.main, 0); add(IB.E, m.emi, 1);
    var dtex = new THREE.CanvasTexture(IB.dec.cv); dtex.anisotropy = 4; texs.push(dtex);
    add(IB.D, m.decal, 2); add(IB.G, m.glass, 3);
    var tvMesh = null, tv = null;
    if (IB.tvQuad) {
      var q = IB.tvQuad, tc = cvs(192, 108), tg = tc.getContext('2d'), tt = new THREE.CanvasTexture(tc); texs.push(tt); paintTV(tg, 192, 108, 0); tt.needsUpdate = true;
      var pg = new THREE.PlaneGeometry(q.x1 - q.x0, q.y1 - q.y0); geos.push(pg);
      tvMesh = new THREE.Mesh(pg, m.tv); tvMesh.position.set((q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2, q.z); tvMesh.renderOrder = 2; root.add(tvMesh); stats.calls++; stats.verts += 4;
      tv = { g: tg, tex: tt, t: 0, acc: 0 };
    }
    INT.root = root; INT.geos = geos; INT.texs = texs; INT.cols = IB.cols; INT.lightDefs = IB.lights; INT.tv = tv; INT.dtex = dtex; INT.stats = stats; INT.ownTex = tv ? tv.tex : null;
    m.decal.map = dtex; m.decal.needsUpdate = false; if (tv) m.tv.map = tv.tex;
    rec.stats = stats;
    return root;
  }
  function teardownInterior() {
    var m = INTM;
    if (INT.root && INT.root.parent) INT.root.parent.remove(INT.root);
    var i;
    for (i = 0; INT.geos && i < INT.geos.length; i++) INT.geos[i].dispose();
    for (i = 0; INT.texs && i < INT.texs.length; i++) INT.texs[i].dispose();
    if (m) { m.decal.map = m.dummy; m.tv.map = m.dummy; m.decal.color.setScalar(1); }
    INT.root = null; INT.geos = null; INT.texs = null; INT.tv = null; INT.cols = []; INT.lightDefs = null;
  }
  function hideCity() {
    var sc = Game.scene, ch = sc.children, pm = Game.player && Game.player.mesh, i, o;
    INT.hid = [];
    for (i = 0; i < ch.length; i++) {
      o = ch[i]; if (o === INT.root || o === pm || o.isLight || o.isCamera) continue;
      if (o.visible) { o.visible = false; INT.hid.push(o); }
    }
    INT.pm = pm;
  }
  function showCity() {
    var i, o; for (i = 0; i < INT.hid.length; i++) { o = INT.hid[i]; o.visible = true; }
    INT.hid = [];
  }
  function ensureLights() {
    if (INT.pl) return;
    INT.pl = [];
    for (var i = 0; i < 3; i++) { var l = new THREE.PointLight(0xffffff, 1, 16, 2); l.visible = false; Game.scene.add(l); INT.pl.push(l); }
  }
  var ILOOK = {
    convenience: [0xf4f0e8, 0x8a8478, 1.15], gas: [0xf4f0e8, 0x8a8478, 1.15], gun: [0xdfe2ea, 0x6a6a72, 1.0],
    clothes: [0xfff0e6, 0x8a7a70, 1.15], cafe: [0xffe0c0, 0x7a6048, 1.05], safehouse: [0xfff0e0, 0x7a6e64, 1.2], bank: [0xf4f2ea, 0x7a7870, 1.15]
  };
  function applyInteriorLook() {
    var sc = Game.scene, lk = ILOOK[INT.rec.kind] || ILOOK.convenience;
    if (sc.background && sc.background.setHex) sc.background.setHex(0x101018);
    if (sc.fog) { sc.fog.color.setHex(0x101018); sc.fog.near = 60; sc.fog.far = 400; }
    S.hemi.color.setHex(lk[0]); S.hemi.groundColor.setHex(lk[1]); S.hemi.intensity = lk[2];
    S.sun.visible = false;
    var rdr = Game.renderer; if (rdr) rdr.toneMappingExposure = 1.0;
  }
  function sunOnly(t) {
    var a = (t - 0.25) * Math.PI * 2, sx = Math.cos(a), sy = Math.sin(a), sz = 0.35, l = Math.sqrt(sx * sx + sy * sy + sz * sz);
    world.sunDir.x = sx / l; world.sunDir.y = sy / l; world.sunDir.z = sz / l; world.nightFactor = clamp((0.05 - sy / l) / 0.2, 0, 1);
  }
  function queueEmit(name, payload) {
    var e = { name: name, payload: payload, f: 2, done: false };
    e.fire = function () { if (e.done) return; e.done = true; if (Game.emit) { try { Game.emit(name, payload); } catch (er) { console.error('[world] emit ' + name, er); } } };
    INT.q.push(e); setTimeout(e.fire, 120);
  }
  function flushEvents() {
    if (!INT.q.length) return;
    for (var i = 0; i < INT.q.length; i++) { var e = INT.q[i]; if (--e.f <= 0) e.fire(); }
    INT.q = INT.q.filter(function (e) { return !e.done; });
  }
  function teleportPlayer(x, z, yaw) {
    var p = Game.state.player, P = Game.player;
    if (P && P.setCharacterPos && P.current) { try { P.setCharacterPos(P.current, x, z, yaw); } catch (e) {} }
    p.pos.x = x; p.pos.y = 0; p.pos.z = z; p.yaw = yaw;
    if (p.vel && p.vel.set) p.vel.set(0, 0, 0); p.speed = 0; p.vy = 0;
    if (P) { if (typeof P.camYaw === 'number') P.camYaw = yaw; if (P.vel && P.vel.set) P.vel.set(0, 0, 0); }
  }
  function enterInterior(id) {
    var rec = INT.byId[id];
    if (!rec || typeof THREE === 'undefined' || !Game.scene || !S.hemi) return false;
    var st = Game.state, p = st && st.player; if (!p || p.vehicle) return false;
    if (INT.cur) { if (INT.cur === id) return true; exitInterior(true); }
    try { buildInterior(rec); } catch (e) { console.error('[world] interior build failed', id, e); teardownInterior(); return false; }
    INT.rec = rec; INT.cur = id;
    hideCity(); Game.scene.add(INT.root);
    ensureLights();
    var defs = INT.lightDefs, i;
    for (i = 0; i < INT.pl.length; i++) {
      var l = INT.pl[i], d = defs[i];
      if (d) { l.position.set(rec.center.x + d.x, d.y, rec.center.z + d.z); l.color.setHex(d.col); l.intensity = d.i; l.distance = d.d; l.userData.base = d.i; l.visible = true; } else l.visible = false;
    }
    applyInteriorLook();
    for (i = 0; i < INT.cols.length; i++) world.colliders.push(INT.cols[i]);
    st.interior = id;
    teleportPlayer(rec.spawn.x, rec.spawn.z, rec.spawn.yaw);
    queueEmit('interiorEnter', { id: id, kind: rec.kind });
    return true;
  }
  function exitInterior(silent) {
    if (!INT.cur) return false;
    var rec = INT.rec, id = INT.cur, st = Game.state, i;
    for (i = world.colliders.length - 1; i >= 0; i--) if (world.colliders[i].interior === id) world.colliders.splice(i, 1);
    if (INT.pl) for (i = 0; i < INT.pl.length; i++) INT.pl[i].visible = false;
    teardownInterior(); showCity();
    INT.cur = null; INT.rec = null; st.interior = null;
    if (S.sun) S.sun.visible = true;
    applyTime(st.timeOfDay); applySettings(); updateShadow(); followCamera(); S.lodT = 0; updateLod(9);
    if (!silent) {
      var d = rec.doorOutside, fx = Math.sin(d.yaw), fz = Math.cos(d.yaw), x = d.x + fx * 1.0, z = d.z + fz * 1.0;
      if (collide(x, z, 0.5) || isWater(x, z)) { x = d.x; z = d.z; }
      teleportPlayer(x, z, d.yaw);
      queueEmit('interiorExit', { id: id });
    }
    return true;
  }
  function collideInt(x, z, r) {
    var cols = INT.cols, best = null, bp = 0, n, c, px, pz, dx, dz, d2, nx, nz, pen;
    r = r || 0.5;
    for (n = 0; n < cols.length; n++) {
      c = cols[n];
      if (x < c.minX - r || x > c.maxX + r || z < c.minZ - r || z > c.maxZ + r) continue;
      px = x < c.minX ? c.minX : (x > c.maxX ? c.maxX : x); pz = z < c.minZ ? c.minZ : (z > c.maxZ ? c.maxZ : z);
      dx = x - px; dz = z - pz; d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) { var d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = r - d; }
      else { var l = x - c.minX, rt = c.maxX - x, t = z - c.minZ, bt = c.maxZ - z, m = Math.min(l, rt, t, bt); nx = 0; nz = 0; if (m === l) { nx = -1; pen = l + r; } else if (m === rt) { nx = 1; pen = rt + r; } else if (m === t) { nz = -1; pen = t + r; } else { nz = 1; pen = bt + r; } }
      if (pen > bp) { bp = pen; best = { x: x + nx * pen, z: z + nz * pen, nx: nx, nz: nz, pen: pen }; }
    }
    return best;
  }
  function updateInterior(dt) {
    INT.t += dt;
    applyInteriorLook();
    var pm = Game.player && Game.player.mesh;
    if (pm && pm !== INT.pm) { INT.pm = pm; var k = INT.hid.indexOf(pm); if (k >= 0) { pm.visible = true; INT.hid.splice(k, 1); } }
    if (INTM) {
      var t = INT.t, fl = Math.sin(t * 2.3) > 0.985 ? 0.8 : 1; INTM.decal.color.setScalar(fl * (0.96 + 0.04 * Math.sin(t * 7)));
    }
    if (INT.pl && INT.pl[0] && INT.pl[0].visible) { var l0 = INT.pl[0]; l0.intensity = (l0.userData.base || 1) * (0.97 + 0.03 * Math.sin(INT.t * 11)); }
    var tv = INT.tv;
    if (tv) { tv.acc += dt; if (tv.acc > 0.12) { tv.acc = 0; tv.t += 0.12; paintTV(tv.g, 192, 108, tv.t); tv.tex.needsUpdate = true; } }
  }
  var _isWater0 = world.isWater, _gh0 = world.groundHeight, _collide0 = world.collide;
  world.interiors = INT.list;
  world.enterInterior = enterInterior;
  world.exitInterior = function () { return exitInterior(false); };
  world.currentInterior = function () { return INT.cur; };
  world.indoorAt = function (x, z) { return z > 2500; };
  world.collide = function (x, z, r) { if (z > 2500) return INT.cols.length ? collideInt(x, z, r) : null; return _collide0(x, z, r); };
  world.isWater = function (x, z) { if (z > 2500) return false; return _isWater0(x, z); };
  world.groundHeight = function (x, z) { if (z > 2500) return 0; return _gh0(x, z); };
  world.addColliders = function (list) { var out = []; for (var i = 0; i < (list || []).length; i++) { var c = list[i]; c.interior = c.interior || INT.cur || 'custom'; INT.cols.push(c); world.colliders.push(c); out.push(c); } return out; };
  world.removeColliders = function (list) {
    for (var i = 0; i < (list || []).length; i++) { var c = list[i], k = world.colliders.indexOf(c); if (k >= 0) world.colliders.splice(k, 1); k = INT.cols.indexOf(c); if (k >= 0) INT.cols.splice(k, 1); }
  };
  world.interiorStats = function () { return INT.stats || null; };


  var mod = {
    init: function (game) {
      var g = game || Game;
      var scene = g.scene || Game.scene;
      if (Game.state && typeof Game.state.timeOfDay !== 'number') Game.state.timeOfDay = 0.35;
      if (Game.state) {
        var stt = Game.settings && Game.settings.startTime;
        if (typeof stt === 'number') Game.state.timeOfDay = stt;
        else if (Game.state.timeOfDay === 0.35) Game.state.timeOfDay = 0.72;   // dusk start
      }
      var rdr = g.renderer || Game.renderer;
      if (rdr) { if (THREE.ACESFilmicToneMapping !== undefined) rdr.toneMapping = THREE.ACESFilmicToneMapping; rdr.toneMappingExposure = 1.15; }
      if (Game.state && !Game.state.weather) Game.state.weather = { rain: 0 };
      if (Game.state && Game.state.interior === undefined) Game.state.interior = null;
      if (!scene || typeof THREE === 'undefined') return;
      build(scene, g.camera || Game.camera);
      applyTime(Game.state.timeOfDay);
      applySettings();
      updateShadow();
      followCamera();
      updatePalms(0, 0);
      if (Game.on) Game.on('settingsChanged', function () { if (S.sun) applySettings(); });
      if (Game.on) Game.on('timeSkipped', function (d) {
        if (d && typeof d.timeOfDay === 'number') Game.state.timeOfDay = d.timeOfDay;
        if (S.sun) { applyTime(Game.state.timeOfDay); updateShadow(); followCamera(); }
      });
    },
    update: function (dt, game) {
      var st = Game.state;
      if (!st) return;
      worldTime += dt; S.time += dt;
      st.timeOfDay = (st.timeOfDay + dt / DAY_LEN) % 1;
      updateWeather(dt);
      flushEvents();
      if (INT.cur) { sunOnly(st.timeOfDay); updateInterior(dt); return; }
      applyTime(st.timeOfDay);
      if (!S.sky) return;
      applySettings();
      updateShadow();
      followCamera();
      var t = S.time, rain = st.weather ? st.weather.rain : 0;
      S.skyMat.uniforms.time.value = t % 5000;
      S.waterMat.uniforms.time.value = t % 3600;
      S.foamMat.uniforms.time.value = t % 3600;
      updateTraffic(false);
      updateGrass();
      updateLod(dt);
      if (S.cloudMat) { var cu = S.cloudMat.uniforms, cp = (S.camera || Game.camera); if (cp) cu.cam.value.copy(cp.position); cu.time.value = t % 4000; }
      if (S.mist) S.mist.position.x = Math.sin(t * 0.04) * 5;
      updatePalms(t, rain);
      updateBoats(t);
      updateRain();
      // glow sprite pixel scale
      var rd = Game.renderer;
      if (rd && rd.getDrawingBufferSize) {
        rd.getDrawingBufferSize(S.v2);
        var sc = S.v2.y * 0.5, i;
        for (i = 0; i < S.glowMats.length; i++) S.glowMats[i].uniforms.scale.value = sc;
      }
      if (S.airMat) S.airMat.uniforms.opacity.value = (Math.sin(t * 3.2) > 0.2 ? 1 : 0.1) * (0.3 + 0.7 * clamp(world.nightFactor + 0.3, 0, 1));
    }
  };
  world.init = mod.init; world.update = mod.update;
  Game.modules = Game.modules || {};
  Game.modules.world = mod;
})();
