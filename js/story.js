/* story.js v4 "Solara" - story campaign (Luna & Jace), shops & robberies, safehouses & saving,
   stats, Swarmgram social posts, interaction prompts. Owner: Story agent. See ARCHITECTURE.md (v4). */
(function () {
  'use strict';
  var G = window.Game;
  var SAVE_KEY = 'gtaswarm.save';
  var ROB_AIM_TIME = 3, ROB_BAG_TIME = 4, ROB_COOLDOWN = 180; // seconds (3 min real time ~ the shop restocks)
  var CONTACT_R = 2.6, DOOR_R = 3.2;

  function S() { return G.state; }
  function P() { return G.state.player; }
  function emit(n, d) { if (G.emit) G.emit(n, d); }
  function feed(t) { emit('killFeed', { text: t }); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(a) { return a[(Math.random() * a.length) | 0]; }
  function d2(ax, az, bx, bz) { var x = ax - bx, z = az - bz; return x * x + z * z; }
  function now() { return S().time || 0; }
  function onFoot() { var p = P(); return p && !p.vehicle && p.alive !== false; }
  function wanted() { return (P() && P().wanted) || 0; }
  function setWanted(l) { if (G.setWanted) G.setWanted(l); else P().wanted = l; }
  function addMoney(n) { if (G.addMoney) G.addMoney(n); else P().money = Math.max(0, (P().money || 0) + n); }
  function curChar() {
    var pl = G.player;
    return (pl && pl.current) || (P() && P().character) || story.lastChar || 'lucia';
  }
  function charName(id) { return id === 'jason' || id === 'jace' ? '傑斯' : id === 'lucia' || id === 'luna' ? '露娜' : (id || '露娜'); }
  var SPEAKER_ZH = { Luna: '露娜', Jace: '傑斯', Marisol: '瑪莉索', 'Big Teo': '大提歐', 'Gator Boy': '鱷魚幫小弟', Nadia: '娜迪雅', Clerk: '店員' };
  function speakerZh(sp) { return SPEAKER_ZH[sp] || sp || ''; }
  function shopName(s) { return (s && (s.nameZh || s.name)) || ''; }
  function houseName(h) { return (h && (h.nameZh || h.name)) || '安全屋'; }
  function worldSize() { return (G.world && G.world.size) || 600; }

  /* ------------------------------------------------------------------ state */
  var story = {
    completed: [], activeMission: null, lockSwitch: false, failed: null, lastChar: 'lucia',
    outfits: { lucia: 1, jason: 1 }, storyComplete: false
  };
  var stats = { missionsDone: 0, robberies: 0, kills: 0, distanceDriven: 0, timePlayed: 0, wantedMax: 0 };

  /* ------------------------------------------------------------------ world helpers */
  function roadPointNear(x, z, minD) {
    var w = G.world, best = null, bd = Infinity, md = (minD || 0) * (minD || 0);
    if (w && w.roads) {
      for (var i = 0; i < w.roads.length; i++) {
        var loop = w.roads[i];
        for (var j = 0; j < loop.length; j++) {
          var q = loop[j], dd = d2(q.x, q.z, x, z);
          if (dd < bd && dd >= md && !(w.isWater && safe(w.isWater, w, q.x, q.z))) { bd = dd; best = q; }
        }
      }
    }
    return best ? { x: best.x, z: best.z } : { x: x, z: z };
  }
  function safe(fn, ctx, a, b) { try { return fn.call(ctx, a, b); } catch (e) { return false; } }
  function zone(type) {
    var zs = G.world && G.world.zones; if (!zs) return null;
    for (var i = 0; i < zs.length; i++) if (zs[i].type === type) return zs[i];
    return null;
  }
  function zoneCenter(z) { return { x: (z.minX + z.maxX) / 2, z: (z.minZ + z.maxZ) / 2 }; }
  function spawnPt() {
    var sp = G.world && G.world.spawnPoints && G.world.spawnPoints.player;
    return sp ? { x: sp.x, z: sp.z } : { x: 0, z: 0 };
  }
  function landIn(type, fbx, fbz) {
    var z = zone(type);
    if (z) { var c = zoneCenter(z); return roadPointNear(c.x, c.z); }
    return roadPointNear(fbx, fbz);
  }
  function isWater(x, z) { var w = G.world; return !!(w && w.isWater && safe(w.isWater, w, x, z)); }
  // water cell close to shore inside a zone (boat spawn / delivery); null if world has no water
  function waterIn(type, nearX, nearZ) {
    var w = G.world; if (!w || !w.isWater) return null;
    var z = zone(type), half = worldSize() / 2;
    var minX = z ? z.minX : -half, maxX = z ? z.maxX : half, minZ = z ? z.minZ : -half, maxZ = z ? z.maxZ : half;
    var step = Math.max(3, Math.min(10, (maxX - minX) / 40));
    var c = z ? zoneCenter(z) : { x: nearX || 0, z: nearZ || 0 };
    if (nearX != null) c = { x: nearX, z: nearZ };
    var best = null, bd = Infinity;
    for (var x = minX; x <= maxX; x += step) {
      for (var zz = minZ; zz <= maxZ; zz += step) {
        if (!isWater(x, zz)) continue;
        if (!isWater(x + 4, zz) || !isWater(x - 4, zz) || !isWater(x, zz + 4) || !isWater(x, zz - 4)) continue; // open enough
        var shore = !isWater(x + 10, zz) || !isWater(x - 10, zz) || !isWater(x, zz + 10) || !isWater(x, zz - 10);
        if (!shore) continue;
        var dd = d2(x, zz, c.x, c.z);
        if (dd < bd) { bd = dd; best = { x: x, z: zz }; }
      }
    }
    return best;
  }
  function openWaterFar(fromX, fromZ, minDist) {
    var w = G.world; if (!w || !w.isWater) return null;
    var half = worldSize() / 2, best = null, bd = -Infinity, step = worldSize() / 45;
    for (var x = -half; x <= half; x += step) for (var z = -half; z <= half; z += step) {
      if (!isWater(x, z) || !isWater(x + 6, z) || !isWater(x - 6, z) || !isWater(x, z + 6) || !isWater(x, z - 6)) continue;
      var dd = d2(x, z, fromX, fromZ);
      if (dd < minDist * minDist) continue;
      var score = -Math.abs(Math.sqrt(dd) - minDist * 1.4);
      if (score > bd) { bd = score; best = { x: x, z: z }; }
    }
    return best;
  }

  /* ------------------------------------------------------------------ shops & safehouses */
  var shops = [], houses = [], fallbackMade = false, worldShopsRef = null, worldHousesRef = null;
  var SHOP_INFO = {
    convenience: { label: 'S', color: '#4be3a0', buy: '買零食 $10', rob: true },
    gas: { label: 'S', color: '#ffb347', buy: '買零食 $10', rob: true },
    gun: { label: 'A', color: '#ff5a5a', buy: '補滿彈藥 $200', rob: false },
    clothes: { label: 'C', color: '#c77dff', buy: '換新衣服 $100', rob: true },
    bank: { label: '$', color: '#5ad1ff', buy: '', rob: false }
  };
  function buildShops() {
    var ws = G.world && G.world.shops;
    if (ws && ws.length) {
      if (ws === worldShopsRef && shops.length === ws.length) return;
      clearClerks(); worldShopsRef = ws; shops = [];
      for (var i = 0; i < ws.length; i++) shops.push(mkShop(ws[i]));
    } else if (!fallbackMade) {
      fallbackMade = true; clearClerks(); shops = [];
      var sp = spawnPt(), types = ['convenience', 'gun', 'clothes', 'gas'];
      for (var k = 0; k < types.length; k++) {
        var a = k * 1.7 + 0.6, r = 45 + k * 25, q = roadPointNear(sp.x + Math.sin(a) * r, sp.z + Math.cos(a) * r);
        var door = { x: q.x + 6, z: q.z };
        shops.push(mkShop({ id: 'fb_' + types[k], type: types[k], name: ['24/7 Mart', 'Ammu-Swarm', 'Threads & Co', 'Gas-N-Go'][k],
          nameZh: ['24H 超商', '槍械行', '服飾店', '加油站'][k], door: door, counter: { x: door.x + 1.5, z: door.z, yaw: -Math.PI / 2 } }));
      }
    }
  }
  function mkShop(s) {
    var c = s.counter || { x: s.door.x, z: s.door.z, yaw: 0 };
    return { def: s, type: s.type, name: s.name || s.type, nameZh: s.nameZh || '', door: s.door, counter: c,
      clerk: null, clerkDeadAt: 0, cooldownUntil: 0, handsT: 0 };
  }
  function buildHouses() {
    var wh = G.world && G.world.safehouses;
    if (wh && wh.length) {
      if (wh === worldHousesRef && houses.length === wh.length) return;
      worldHousesRef = wh; houses = wh.map(function (h) { return { def: h, id: h.id, name: h.name || 'Safehouse', nameZh: h.nameZh || '', door: h.door, owner: h.owner || 'both' }; });
    } else if (!houses.length) {
      var sp = spawnPt(), q = roadPointNear(sp.x + 25, sp.z + 20), q2 = roadPointNear(sp.x - 60, sp.z - 40);
      houses = [{ id: 'fb_lucia', name: "Luna's Apartment", nameZh: '露娜的公寓', door: { x: q.x + 5, z: q.z }, owner: 'lucia' },
        { id: 'fb_jason', name: "Jace's Trailer", nameZh: '傑斯的拖車屋', door: { x: q2.x + 5, z: q2.z }, owner: 'jason' }];
    }
  }
  function houseFor(who) {
    for (var i = 0; i < houses.length; i++) if (houses[i].owner === who) return houses[i];
    for (i = 0; i < houses.length; i++) if (houses[i].owner === 'both') return houses[i];
    return houses[0] || { door: spawnPt(), name: 'Safehouse', nameZh: '安全屋', owner: 'both' };
  }
  function shopOfType(t) {
    for (var i = 0; i < shops.length; i++) if (shops[i].type === t) return shops[i];
    return shops[0] || null;
  }

  /* ------------------------------------------------------------------ peds (clerks, gang, crew) */
  function removePed(p) {
    if (!p) return;
    if (G.scene && p.mesh) G.scene.remove(p.mesh);
    var arr = S().peds || [], i = arr.indexOf(p); if (i >= 0) arr.splice(i, 1);
  }
  function pedPresent(p) { return p && (S().peds || []).indexOf(p) >= 0; }
  function spawnPed(x, z) {
    if (!G.ai || !G.ai.spawnPed) return null;
    try { return G.ai.spawnPed(x, z, false); } catch (e) { return null; }
  }
  function clearClerks() { for (var i = 0; i < shops.length; i++) { if (shops[i].clerk && shops[i].clerk.alive) removePed(shops[i].clerk); shops[i].clerk = null; } }
  function pinPed(p, x, z, faceX, faceZ) {
    p.pos.x = x; p.pos.z = z; p.state = 'walk'; p.fleeT = 0; p.panic = false; p.mode = 'chat'; p.idle = 1e9;
    p.cx = faceX; p.cz = faceZ; if (p.look) p.look.phone = false;
    if (p.mesh) p.mesh.position.set(x, 0, z);
  }
  function handsUp(p) {
    var u = p && p.mesh && p.mesh.userData; if (!u || !u.armL) return;
    u.armL.rotation.x = -2.9; u.armR.rotation.x = -2.9; u.armL.rotation.z = 0.25; u.armR.rotation.z = -0.25;
  }
  function updateClerks(dt) {
    var pp = P().pos;
    for (var i = 0; i < shops.length; i++) {
      var s = shops[i], c = s.counter, near = d2(pp.x, pp.z, c.x, c.z) < 80 * 80;
      var fx = c.x + Math.sin(c.yaw || 0) * 3, fz = c.z + Math.cos(c.yaw || 0) * 3;
      if (s.clerk && !pedPresent(s.clerk)) s.clerk = null;
      if (s.clerk && !s.clerk.alive) {
        if (!s.clerkDeadAt) s.clerkDeadAt = now();
        if (now() - s.clerkDeadAt > 20 && now() > s.cooldownUntil - ROB_COOLDOWN + 25) { s.clerk = null; }
      }
      if (!s.clerk && near && d2(pp.x, pp.z, c.x, c.z) > 9) { // don't pop in right in front of the player
        var p = spawnPed(c.x, c.z);
        if (p) { p.role = 'clerk'; p.shop = s.def && s.def.id; s.clerk = p; s.clerkDeadAt = 0; pinPed(p, c.x, c.z, fx, fz); }
      }
      if (s.clerk && s.clerk.alive) {
        pinPed(s.clerk, c.x, c.z, fx, fz);
        if (s.handsT > 0) { s.handsT -= dt; s.clerk.cx = pp.x; s.clerk.cz = pp.z; handsUp(s.clerk); }
      }
    }
  }

  var gang = [], crew = [];
  function spawnGang(n, cx, cz, r) {
    for (var i = 0; i < n; i++) {
      var a = i / n * 6.283 + rand(-0.3, 0.3), rr = r * rand(0.7, 1.2);
      var x = cx + Math.sin(a) * rr, z = cz + Math.cos(a) * rr;
      if (isWater(x, z)) { x = cx + Math.sin(a) * 3; z = cz + Math.cos(a) * 3; }
      var p = spawnPed(x, z); if (!p) continue;
      p.role = 'gang'; p.hp = 60; p.shootT = rand(1.5, 3); p.isGang = true;
      tintPed(p, 0x2a8a3a);
      (function (ped) {
        var orig = ped.takeHit;
        ped.takeHit = function (dmg, src) {
          var w0 = wanted();
          orig.call(ped, dmg, src);
          if (!ped.alive) { setWanted(w0); feed('幫派分子倒下了'); }
          else { ped.state = 'walk'; ped.fleeT = 0; }
        };
      })(p);
      gang.push(p);
    }
  }
  function tintPed(p, hex) {
    // swap shirt-ish material on this ped only (clone so shared materials are untouched)
    if (!p.mesh || !p.mesh.traverse || !p.look || p.look.shirt == null) return;
    p.mesh.traverse(function (o) {
      if (!o.isMesh || !o.material || Array.isArray(o.material) || !o.material.color) return;
      if (o.material.color.getHex() === p.look.shirt) { o.material = o.material.clone(); o.material.color.setHex(hex); }
    });
  }
  var tracer = null, tracerT = 0;
  function showTracer(a, b) {
    if (!window.THREE || !G.scene) return;
    if (!tracer) {
      var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
      tracer = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, fog: false }));
      tracer.frustumCulled = false; G.scene.add(tracer);
    }
    var at = tracer.geometry.attributes.position;
    at.setXYZ(0, a.x, 1.4, a.z); at.setXYZ(1, b.x + rand(-0.6, 0.6), 1.2, b.z + rand(-0.6, 0.6)); at.needsUpdate = true;
    tracer.visible = true; tracerT = 0.06;
  }
  function updateGang(dt) {
    if (tracer) { tracerT -= dt; if (tracerT <= 0) tracer.visible = false; }
    var pp = P().pos, alive = P().alive !== false;
    for (var i = gang.length - 1; i >= 0; i--) {
      var g = gang[i];
      if (!pedPresent(g)) { gang.splice(i, 1); continue; }
      if (!g.alive) continue;
      var dx = pp.x - g.pos.x, dz = pp.z - g.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 1;
      g.state = 'walk'; g.fleeT = 0; g.panic = false; g.mode = 'chat'; g.idle = 1e9; g.cx = pp.x; g.cz = pp.z;
      if (d > 10 && d < 90) {
        var sp = 3.2 * dt;
        g.pos.x += dx / d * sp; g.pos.z += dz / d * sp;
        if (G.world && G.world.collide) {
          var h = null; try { h = G.world.collide(g.pos.x, g.pos.z, 0.4); } catch (e) {}
          if (h && typeof h.pen === 'number') { g.pos.x += h.nx * h.pen; g.pos.z += h.nz * h.pen; }
        }
        g.mesh.position.set(g.pos.x, 0, g.pos.z);
      }
      g.shootT -= dt;
      if (g.shootT <= 0 && alive && d < 38) {
        g.shootT = rand(1.1, 2.3);
        showTracer(g.pos, pp);
        emit('npcShot', { pos: g.pos, target: 'player' });
        var chance = 0.18 + 0.4 * (1 - d / 40) * (P().vehicle ? 0.6 : 1);
        if (Math.random() < chance && G.damagePlayer) G.damagePlayer(Math.round(rand(5, 9)), 'gang');
      }
    }
  }
  function gangAlive() { var n = 0; for (var i = 0; i < gang.length; i++) if (gang[i].alive && pedPresent(gang[i])) n++; return n; }
  function clearGang() { for (var i = 0; i < gang.length; i++) if (gang[i].alive) removePed(gang[i]); gang.length = 0; }
  function spawnCrew(x, z) {
    var cols = [0xd94f70, 0x3a6fd9];
    for (var i = 0; i < 2; i++) {
      var p = spawnPed(x + (i ? 1.2 : -1.2), z + 1); if (!p) continue;
      p.role = 'crew'; tintPed(p, cols[i]); pinPed(p, p.pos.x, p.pos.z, x, z); crew.push(p);
    }
  }
  function updateCrew() {
    for (var i = crew.length - 1; i >= 0; i--) {
      var c = crew[i]; if (!pedPresent(c) || !c.alive) { crew.splice(i, 1); continue; }
      pinPed(c, c.pos.x, c.pos.z, P().pos.x, P().pos.z);
    }
  }
  function clearCrew() { for (var i = 0; i < crew.length; i++) if (crew[i].alive) removePed(crew[i]); crew.length = 0; }

  /* ------------------------------------------------------------------ vehicles */
  function hasType(t) {
    if (t === 'boat') return !!(G.vehicle && G.vehicle.isBoat);
    return true;
  }
  function spawnVeh(type, x, z, yaw, fallback) {
    if (!G.vehicle || !G.vehicle.spawn) return null;
    if (!hasType(type)) type = fallback || 'sports';
    try { var v = G.vehicle.spawn(type, x, z, yaw || 0, {}); if (v) v.storyOwned = true; return v; } catch (e) { return null; }
  }
  function removeVeh(v) {
    if (!v || v.driver === 'player') return;
    if (G.scene && v.mesh) G.scene.remove(v.mesh);
    var arr = S().vehicles || [], i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1);
    v._aiRemoved = true; v.dead = true;
  }
  function inVeh(v) { return v && P().vehicle === v; }
  function isBoatVeh(v) {
    if (!v) return false;
    if (G.vehicle && G.vehicle.isBoat) { try { return !!G.vehicle.isBoat(v.type); } catch (e) {} }
    return v.type === 'boat';
  }

  /* ------------------------------------------------------------------ markers (beams) */
  var beams = {};
  function makeBeam(color) {
    if (!window.THREE || !G.scene) return null;
    var T = THREE, g = new T.Group();
    var mat = new T.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.32, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
    var beam = new T.Mesh(new T.CylinderGeometry(1.6, 1.6, 80, 18, 1, true), mat); beam.position.y = 40;
    var core = new T.Mesh(new T.CylinderGeometry(0.35, 0.35, 80, 8, 1, true),
      new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
    core.position.y = 40;
    var rmat = new T.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.65, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
    var ring = new T.Mesh(new T.RingGeometry(2.2, 3, 36), rmat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.15;
    g.add(beam); g.add(core); g.add(ring);
    g.userData = { beam: beam, ring: ring, mats: [mat, rmat] };
    g.visible = false; G.scene.add(g);
    return g;
  }
  function setBeam(name, pos, color, scale) {
    var b = beams[name];
    if (!pos) { if (b) b.visible = false; return; }
    if (!b) b = beams[name] = makeBeam(color);
    if (!b) return;
    b.visible = true; b.position.set(pos.x, (G.world && G.world.groundHeight ? (safe(G.world.groundHeight, G.world, pos.x, pos.z) || 0) : 0), pos.z);
    var m = b.userData.mats; if (m[0].color.getHex() !== color) { m[0].color.setHex(color); m[1].color.setHex(color); }
    var sc = (scale || 1) * (1 + Math.sin(now() * 4) * 0.08); b.userData.ring.scale.set(sc, sc, sc);
    b.rotation.y += 0.02;
  }

  /* ------------------------------------------------------------------ social */
  var HANDLES = {
    lucia: ['露娜', '@lucia.unbothered'], jason: ['傑斯', '@jaybird_solara'], news: ['索拉拉即時新聞', '@solaralive'],
    cops: ['警局快訊', '@solara_pd'], local: ['沼澤史蒂夫', '@gatorsteve99'], influ: ['凱拉Vibes', '@kaylavibezzz'],
    marina: ['瑪莉索', '@dockqueen_mari'], teo: ['大提歐', '@teo_bayou'], nadia: ['娜迪雅', '@nadia.numbers']
  };
  function post(who, text, tag) {
    var h = HANDLES[who] || [who, '@' + String(who).toLowerCase()];
    var p = { author: h[0], handle: h[1], text: text, likes: Math.floor(rand(40, 9000)), tag: tag || 'story', time: now() };
    emit('socialPost', p);
    return p;
  }
  var ROB_CAPTIONS = [
    ['local', '剛看到有人面不改色搶了{s}。店員還問他要不要收據'],
    ['influ', '我去{s}買燕麥拿鐵結果變成犯罪紀錄片。記得按讚訂閱看第二集'],
    ['news', '快訊：{s}發生持槍搶案，嫌犯攜走約 ${a} 逃逸。警方呼籲民眾別拍了，趕快報案'],
    ['local', '{s}又被搶了哈哈。現在那台冰沙機的刺激程度都比我的人生高']
  ];
  var DRAMA = [
    ['lucia', '有人吃掉我剩下的餡餅。有鑰匙的只有兩個人。#信任危機'],
    ['jason', '提醒一下：沼澤不是什麼「氛圍」，是會咬人的地方'],
    ['lucia', '新指甲，一樣的計畫。敬請期待'],
    ['jason', '有人說我的卡車「聞起來像釣具店」。沒錯，它本來就是釣具店'],
    ['influ', '凌晨三點在加油站看到一對情侶為了地圖吵架。索拉拉真是不夜城'],
    ['local', '我家泳池又有鱷魚了。我叫牠凱文。凱文都不付房租'],
    ['cops', '提醒：高速快艇追逐不但違法，還會傷害海牛。'],
    ['lucia', '傑斯說他什麼都有「門路」。那個門路永遠叫瑞克'],
    ['jason', '露娜側邊停贓車停得比我停自己的車還好。真替我們感到驕傲']
  ];

  /* ------------------------------------------------------------------ dialogue */
  var dlgQueue = [], dlgT = 0;
  function say(lines) {
    for (var i = 0; i < lines.length; i++) dlgQueue.push({ speaker: lines[i][0], speakerName: speakerZh(lines[i][0]), text: lines[i][1], dur: Math.max(2.6, Math.min(6, lines[i][1].length / 15)) });
  }
  function updateDialogue(dt) {
    var st = S();
    if (st.storyDialogue && dlgT > 0) { dlgT -= dt; if (dlgT > 0) return; }
    if (dlgQueue.length) {
      var l = dlgQueue.shift(); dlgT = l.dur;
      st.storyDialogue = { speaker: l.speaker, speakerName: l.speakerName, text: l.text, until: now() + l.dur };
      emit('storyDialogue', { speaker: l.speaker, speakerName: l.speakerName, text: l.text, duration: l.dur });
    } else if (st.storyDialogue) { st.storyDialogue = null; emit('storyDialogue', { speaker: '', speakerName: '', text: '', clear: true }); }
  }
  function banner(title, text, color) {
    S().storyBanner = { title: title, text: text || '', color: color || '#ffd23c', until: now() + 3.5 };
    emit('storyBanner', { title: title, text: text || '', color: color || '#ffd23c' });
    feed(title + (text ? ' - ' + text : ''));
  }

  /* ------------------------------------------------------------------ missions */
  // Each step: {label, type, pos(ctx)->{x,z}|null, r, enter(ctx), check(ctx,dt)->bool, info(ctx)->string, fail(ctx)->reason|null}
  function reach(r, needFoot) { return function (c) { var t = c.target; if (!t) return true; return (!needFoot || onFoot()) && d2(P().pos.x, P().pos.z, t.x, t.z) < r * r; }; }
  function distInfo(c) { var t = c.target; return t ? Math.round(Math.sqrt(d2(P().pos.x, P().pos.z, t.x, t.z))) + ' m' : ''; }
  function vehDead(c) { var v = c.data.mv; return v && (v.dead || v.hp <= 0) ? (c.data.mvName || '載具') + '被毀了' : null; }
  function holdStep(label, secs, r, posFn, extra) {
    return {
      label: label, type: 'hold', r: r, pos: posFn,
      enter: function (c) { c.data.hold = 0; },
      check: function (c, dt) {
        var t = c.target, inside = t && onFoot() && d2(P().pos.x, P().pos.z, t.x, t.z) < r * r;
        c.data.hold = inside ? c.data.hold + dt : Math.max(0, c.data.hold - dt * 2);
        if (extra) extra(c, inside);
        return c.data.hold >= secs;
      },
      info: function (c) { return c.data.hold > 0 ? Math.round(c.data.hold / secs * 100) + '%' : distInfo(c); }
    };
  }
  function bankPos() {
    var w = G.world;
    if (w && w.bank && w.bank.x != null) return { x: w.bank.x, z: w.bank.z };
    if (w && w.bank && w.bank.door) return { x: w.bank.door.x, z: w.bank.door.z };
    var b = shopOfType('bank'); if (b && b.type === 'bank') return { x: b.door.x, z: b.door.z };
    var z = zone('city'); if (z) { var c = zoneCenter(z); var q = roadPointNear(c.x + 20, c.z + 20); return { x: q.x + 4, z: q.z }; }
    var sp = spawnPt(), r = roadPointNear(sp.x + 110, sp.z - 60); return { x: r.x + 4, z: r.z };
  }

  var MISSIONS = [
    { id: 'fresh_start', title: '全新開始', contact: 'lucia', reward: 300,
      intro: [['Luna', '關了六個月，我出來第一件想要的事，是冷氣。'], ['Jace', '我幫妳找了台車跟一張沙發。沙發可以討價還價。'], ['Luna', '送我回家就好，傑斯。']],
      outro: [['Jace', '歡迎來到蜂群之家。小心那隻鸚鵡，牠會咬人。'], ['Luna', '當然會。']],
      steps: [
        { label: '上傑斯留給妳的車', type: 'vehicle',
          enter: function (c) {
            var pp = P().pos, q = roadPointNear(pp.x + 6, pp.z + 6);
            c.data.mv = spawnVeh('convertible', q.x, q.z, 0, 'sedan'); c.data.mvName = '車';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : null; },
          check: function (c) { return !c.data.mv || inVeh(c.data.mv) || !!P().vehicle; }, fail: vehDead },
        { label: '開去安全屋', type: 'goto', r: 7, pos: function () { return houseFor('lucia').door; }, check: reach(7), info: distInfo,
          enter: function () { say([['Jace', '那地方在水邊。別撞到會呼吸的東西。']]); } },
        { label: '走到前門', type: 'goto', r: 2.6, pos: function () { return houseFor('lucia').door; }, check: reach(2.6, true), info: distInfo }
      ] },
    { id: 'corner_store', title: '街角商店', contact: 'jason', reward: 400,
      intro: [['Jace', '房租到期了，房東不收好心情。'], ['Luna', '所以我們得動點腦筋。'], ['Jace', '街角那間店。瞄準、保持冷靜，沒人會受傷。']],
      outro: [['Luna', '那店員還說「祝你有美好的一天」。我覺得我會的。'], ['Jace', '房租：搞定。尊嚴：待處理。']],
      steps: [
        { label: '前往便利商店', type: 'goto', r: 6, pos: function () { var s = shopOfType('convenience'); return s ? s.door : null; }, check: reach(6), info: distInfo },
        { label: '搶劫店員：瞄準他們（按住右鍵）', type: 'rob',
          pos: function () { var s = shopOfType('convenience'); return s ? s.counter : null; },
          enter: function (c) { c.data.robbed = false; c.data.shop = shopOfType('convenience'); if (c.data.shop) c.data.shop.cooldownUntil = 0; },
          check: function (c) { return c.data.robbed; },
          info: function () { var r = S().robbery; return r ? (r.phase === 'bag' ? '裝錢中 ' + Math.round(r.progress * 100) + '%' : '威嚇中 ' + Math.round(r.aim * 100) + '%') : '瞄準店員'; } },
        { label: '甩掉警察', type: 'escape', pos: function () { return null; }, check: function () { return wanted() === 0; },
          enter: function () { say([['Luna', '警笛聲。開車別手軟。']]); } }
      ] },
    { id: 'marina_run', title: '碼頭飛車', contact: 'lucia', reward: 800,
      intro: [['Marisol', '有個富家少爺又把快艇沒鎖就丟在我的碼頭了。'], ['Luna', '所以妳想讓它消失。'], ['Marisol', '我要它出現在買家的碼頭。消失只是附贈。']],
      outro: [['Marisol', '交貨乾淨俐落。我喜歡妳，露娜。'], ['Luna', '大家最後都會喜歡我。']],
      steps: [
        { label: '前往遊艇碼頭', type: 'goto', r: 22,
          enter: function (c) {
            var mz = zone('marina'), w = mz ? waterIn('marina') : null, sp;
            if (!w) { var lc = landIn('marina', spawnPt().x + 150, spawnPt().z + 80); w = { x: lc.x, z: lc.z }; c.data.boatType = 'sports'; }
            else c.data.boatType = 'boat';
            c.data.boatAt = w;
            sp = spawnVeh(c.data.boatType, w.x, w.z, rand(0, 6.28), 'sports'); c.data.mv = sp; c.data.mvName = c.data.boatType === 'boat' ? '船' : '車';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : c.data.boatAt; }, check: reach(22), info: distInfo, fail: vehDead },
        { label: '偷走那艘快艇', type: 'vehicle', pos: function (c) { return c.data.mv ? c.data.mv.pos : null; },
          check: function (c) { return inVeh(c.data.mv); }, fail: vehDead,
          enter: function () { say([['Marisol', '鑰匙還插著。有錢人啊，真是的。']]); } },
        { label: '把它送到買家的碼頭', type: 'deliver', r: 12,
          enter: function (c) {
            var from = c.data.mv ? c.data.mv.pos : P().pos, dst = null;
            if (isBoatVeh(c.data.mv)) dst = waterIn('swamp') || waterIn('beach') || openWaterFar(from.x, from.z, 140);
            if (!dst) { var q = roadPointNear(from.x - 160, from.z + 60, 0); dst = { x: q.x, z: q.z }; }
            c.data.dst = dst;
          },
          pos: function (c) { return c.data.dst; },
          check: function (c) { var t = c.data.dst; return inVeh(c.data.mv) && d2(P().pos.x, P().pos.z, t.x, t.z) < 144; },
          info: function (c) { return inVeh(c.data.mv) ? distInfo(c) : '回到船上！'; }, fail: vehDead }
      ] },
    { id: 'swamp_deal', title: '沼澤交易', contact: 'jason', reward: 1000,
      intro: [['Big Teo', '把錢帶到我的小屋來。一個人來。順便帶點零食。'], ['Jace', '提歐，為什麼我覺得這是個圈套？'], ['Big Teo', '因為你疑心病太重啦，老兄。']],
      outro: [['Jace', '提歐把我們賣給鱷魚幫了。真可愛。'], ['Luna', '那他就欠我們。還要加利息。']],
      steps: [
        { label: '開車前往沼澤小屋', type: 'goto', r: 10,
          enter: function (c) { var sp = spawnPt(); c.data.shack = landIn('swamp', sp.x - 170, sp.z + 150); },
          pos: function (c) { return c.data.shack; }, check: reach(10), info: distInfo },
        { label: '撐過埋伏：幹掉鱷魚幫', type: 'kill',
          enter: function (c) {
            say([['Gator Boy', '提歐說嗨！'], ['Jace', '他當然會。趴下！']]);
            spawnGang(5, c.data.shack.x, c.data.shack.z, 24);
            c.data.started = now();
          },
          pos: function () { for (var i = 0; i < gang.length; i++) if (gang[i].alive) return gang[i].pos; return null; },
          check: function (c) { return now() - c.data.started > 1 && gangAlive() === 0; },
          info: function () { return '剩 ' + gangAlive() + ' 人'; } },
        { label: '離開沼澤', type: 'escape', r: 1,
          pos: function () { return null; },
          check: function (c) { return d2(P().pos.x, P().pos.z, c.data.shack.x, c.data.shack.z) > 110 * 110; },
          info: function (c) { return '還要 ' + Math.max(0, Math.round(110 - Math.sqrt(d2(P().pos.x, P().pos.z, c.data.shack.x, c.data.shack.z)))) + ' 公尺'; } }
      ] },
    { id: 'get_the_bike', title: '搞台重機', contact: 'lucia', reward: 900,
      intro: [['Luna', '我們需要又快又小的東西。能在車縫間鑽的那種。'], ['Jace', '汽車旅館外面有台重機。車主欠大家錢。'], ['Luna', '那他不會想念它的。']],
      outro: [['Jace', '妳騎得像這條路欠妳錢一樣。'], ['Luna', '它本來就欠。']],
      steps: [
        { label: '偷走那台重機', type: 'vehicle',
          enter: function (c) {
            var pp = P().pos, a = rand(0, 6.28), q = roadPointNear(pp.x + Math.sin(a) * 140, pp.z + Math.cos(a) * 140, 60);
            c.data.mv = spawnVeh('motorbike', q.x, q.z, rand(0, 6.28), 'sports'); c.data.mvName = '重機';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : null; }, check: function (c) { return !c.data.mv || inVeh(c.data.mv); }, info: distInfo, fail: vehDead },
        { label: '甩掉警察', type: 'escape',
          enter: function () { setWanted(Math.max(wanted(), 2)); say([['Luna', '警報響了！誰會在重機上裝警報啊？！']]); },
          pos: function () { return null; }, check: function () { return wanted() === 0; }, fail: vehDead },
        { label: '把重機騎回安全屋', type: 'deliver', r: 8, pos: function () { return houseFor('lucia').door; },
          check: function (c) { var t = c.target; return (!c.data.mv || inVeh(c.data.mv)) && d2(P().pos.x, P().pos.z, t.x, t.z) < 64; },
          info: function (c) { return c.data.mv && !inVeh(c.data.mv) ? '回到重機上！' : distInfo(c); }, fail: vehDead }
      ] },
    { id: 'inside_job', title: '內應', contact: 'jason', reward: 700,
      intro: [['Nadia', '索拉拉聯邦銀行。金庫三週後升級。機會就是現在。'], ['Jace', '妳需要什麼？'], ['Nadia', '大廳的照片。裝得像觀光客，別裝得像你自己。']],
      outro: [['Nadia', '監視器、警衛、比我還老的金庫門。這案子能做。'], ['Luna', '那就幹票大的。']],
      steps: [
        { label: '前往銀行', type: 'goto', r: 12, pos: function (c) { return c.data.bank || (c.data.bank = bankPos()); }, check: reach(12), info: distInfo },
        holdStep('拍照：站在標記內用手機拍攝（5 秒）', 5, 2.6,
          function (c) { var b = c.data.bank || (c.data.bank = bankPos()); return { x: b.x + 3, z: b.z + 2 }; },
          function (c, inside) { if (inside && !c.data.snap && c.data.hold > 4.5) { c.data.snap = true; emit('photoTaken', { pos: P().pos }); } }),
        { label: '把照片帶給露娜', type: 'goto', r: 3, pos: function () { return houseFor('lucia').door; }, check: reach(3, true), info: distInfo,
          enter: function () { say([['Jace', '拍到了。沒人多看我一眼。']]); } }
      ],
      fail: function (c) { return c.step <= 1 && wanted() > 0 ? '你引起了銀行的注意' : null; } },
    { id: 'big_score', title: '大案子', contact: 'lucia', reward: 5000, switchMission: true,
      intro: [['Luna', '人馬在倉庫集合。傑斯開車，我負責講話。'], ['Jace', '妳總是在講話。'], ['Luna', '而且每次都有用。']],
      outro: [['Jace', '我們辦到了。我們真的辦到了。'], ['Luna', '別大聲說出來。永遠別。']],
      steps: [
        { label: '到倉庫與夥伴會合', type: 'goto', r: 8,
          enter: function (c) { var sp = spawnPt(); c.data.ware = landIn('industrial', sp.x + 90, sp.z - 140); spawnCrew(c.data.ware.x + 3, c.data.ware.z + 3); },
          pos: function (c) { return c.data.ware; }, check: reach(8), info: distInfo },
        { label: '切換到另一位角色（按 C）', type: 'switch',
          enter: function (c) {
            c.data.from = curChar(); story.lockSwitch = false; story.allowSwitch = true;
            say([['Luna', '換你了，傑斯。把廂型車開過來，去搞定金庫。'], ['Jace', '換我上場。']]);
          },
          pos: function () { return null; }, check: function (c) { return c.data.switched; },
          info: function (c) { return '按 C 切換成' + charName(c.data.from === 'jason' ? 'lucia' : 'jason'); },
          leave: function () { story.lockSwitch = true; story.allowSwitch = false; } },
        holdStep('搬空金庫的現金（停留 3 秒）', 3, 3, function (c) { return c.data.bank || (c.data.bank = bankPos()); }),
        { label: '逃亡：甩掉四星通緝', type: 'escape',
          enter: function (c) { clearCrew(); setWanted(4); c.data.bagged = true; post('news', '現場直擊：索拉拉聯邦銀行光天化日遭搶。直升機盤旋市中心上空，請民眾待在室內。', 'heist'); say([['Jace', '袋子好重。條子更重。抓穩了！']]); },
          pos: function () { return null; }, check: function () { return wanted() === 0; } },
        { label: '把現金藏進安全屋', type: 'goto', r: 4, pos: function () { return houseFor(curChar()).door; }, check: reach(4), info: distInfo }
      ] },
    { id: 'finale', title: '索拉拉日出', contact: 'jason', reward: 10000,
      intro: [['Big Teo', '聽說你們兩個發財了。鱷魚幫要分一杯羹。'], ['Jace', '又是提歐。海灘見，我們了結這件事。'], ['Luna', '然後我們就走。這次是真的。']],
      outro: [['Luna', '太陽要升起來了。沒人在追我們。'], ['Jace', '感覺好怪。'], ['Luna', '習慣吧。歡迎來到我們的下半輩子。']],
      steps: [
        { label: '開車前往海灘決戰', type: 'goto', r: 12,
          enter: function (c) { var sp = spawnPt(); c.data.beach = landIn('beach', sp.x + worldSize() * 0.4, sp.z); }, pos: function (c) { return c.data.beach; }, check: reach(12), info: distInfo },
        { label: '解決提歐的人馬', type: 'kill',
          enter: function (c) { say([['Big Teo', '沒什麼個人恩怨啦，老兄！'], ['Luna', '全都是個人恩怨。']]); spawnGang(7, c.data.beach.x, c.data.beach.z, 26); c.data.started = now(); },
          pos: function () { for (var i = 0; i < gang.length; i++) if (gang[i].alive) return gang[i].pos; return null; },
          check: function (c) { return now() - c.data.started > 1 && gangAlive() === 0; }, info: function () { return '剩 ' + gangAlive() + ' 人'; } },
        { label: '上逃亡用的船', type: 'vehicle',
          enter: function (c) {
            if (wanted() < 2) setWanted(2);
            var b = c.data.beach, w = waterIn('beach', b.x, b.z) || waterIn('marina', b.x, b.z);
            if (w) c.data.mv = spawnVeh('boat', w.x, w.z, 0, 'sports');
            if (!w || !c.data.mv) { var q = roadPointNear(b.x + 10, b.z + 10); c.data.mv = spawnVeh('sports', q.x, q.z, 0); }
            c.data.mvName = '逃脫載具';
          },
          pos: function (c) { return c.data.mv ? c.data.mv.pos : null; }, check: function (c) { return !c.data.mv || inVeh(c.data.mv); }, info: distInfo, fail: vehDead },
        { label: '駛向日出', type: 'deliver', r: 15,
          enter: function (c) {
            var f = c.data.mv ? c.data.mv.pos : P().pos, dst = isBoatVeh(c.data.mv) ? openWaterFar(f.x, f.z, 120) : null;
            if (!dst) { var q = roadPointNear(f.x + 150, f.z - 120, 100); dst = q; }
            c.data.dst = dst;
          },
          pos: function (c) { return c.data.dst; }, check: function (c) { var t = c.data.dst; return wanted() <= 2 && d2(P().pos.x, P().pos.z, t.x, t.z) < 225; },
          info: function (c) { return wanted() > 2 ? '先降低通緝等級' : distInfo(c); }, fail: vehDead }
      ] }
  ];
  var BY_ID = {}; MISSIONS.forEach(function (m, i) { m.index = i; BY_ID[m.id] = m; });

  var run = null; // {def, step, data, target, t}
  var objV = null, pendingFail = null, retryUntil = 0, markerCooldown = 0;
  function getObjVec() { if (!objV) objV = window.THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0, set: function (a, b, c) { this.x = a; this.y = b; this.z = c; return this; } }; return objV; }

  function resolveMission(id) {
    if (typeof id === 'number') return MISSIONS[id - 1] || MISSIONS[id] || null;
    return BY_ID[id] || null;
  }
  function nextMission() { for (var i = 0; i < MISSIONS.length; i++) if (story.completed.indexOf(MISSIONS[i].id) < 0) return MISSIONS[i]; return null; }
  function isAvailable(m) { return m && (story.completed.indexOf(m.id) >= 0 || nextMission() === m); }

  function switchTo(id) {
    var pl = G.player; if (!pl) return false;
    var fns = ['switchCharacter', 'switchTo', 'setCharacter'];
    for (var i = 0; i < fns.length; i++) if (typeof pl[fns[i]] === 'function') { try { pl[fns[i]](id, { force: true }); return true; } catch (e) {} }
    return false;
  }

  function startMission(id) {
    var m = resolveMission(id);
    if (!m) { feed('未知任務'); return false; }
    if (run) { feed('請先完成「' + run.def.title + '」'); return false; }
    if (ACT) { feed('請先結束「' + ACT.title + '」'); return false; }
    if (!isAvailable(m)) { feed('「' + m.title + '」尚未解鎖'); return false; }
    if (wanted() > 0) { feed('先甩掉警察才能接任務'); return false; }
    if (P().alive === false) return false;
    if (m.contact && curChar() !== m.contact && G.player && G.player.characters) switchTo(m.contact);
    pendingFail = null; story.failed = null; retryUntil = 0;
    run = { def: m, step: -1, data: {}, target: null, t: 0, started: now() };
    story.activeMission = m.id; story.lockSwitch = true; story.allowSwitch = false;
    S().mission = { id: m.id, title: m.title, steps: m.steps.map(function (s) { return { label: s.label, done: false }; }), current: 0, info: '' };
    banner(m.title, '任務開始', '#ff4fa3');
    dlgQueue.length = 0; dlgT = 0;
    say(m.intro || []);
    emit('missionStarted', { id: m.id, title: m.title });
    advance();
    return true;
  }
  function advance() {
    if (!run) return;
    var prev = run.def.steps[run.step];
    if (prev) { if (prev.leave) prev.leave(run); S().mission.steps[run.step].done = true; }
    run.step++; run.t = 0;
    if (run.step >= run.def.steps.length) { passMission(); return; }
    var st = run.def.steps[run.step];
    S().mission.current = run.step;
    if (st.enter) st.enter(run);
    run.target = st.pos ? st.pos(run) : null;
    if (run.step > 0) emit('missionStep', { id: run.def.id, step: run.step, label: st.label });
  }
  function cleanupRun(passed) {
    clearGang(); clearCrew();
    if (run && run.data.mv && !passed) removeVeh(run.data.mv);
    if (run) { var st = run.def.steps[run.step]; if (st && st.leave) st.leave(run); }
    run = null; story.activeMission = null; story.lockSwitch = false; story.allowSwitch = false;
    S().mission = null; S().objective = null; setBeam('obj', null);
  }
  function passMission() {
    var m = run.def, reward = m.reward;
    cleanupRun(true);
    if (story.completed.indexOf(m.id) < 0) story.completed.push(m.id);
    stats.missionsDone++;
    addMoney(reward);
    say(m.outro || []);
    banner('任務完成', m.title + '  +$' + reward, '#ffd23c');
    emit('missionComplete', { reward: reward, id: m.id, title: m.title, story: true });
    var who = m.contact === 'jason' ? 'jason' : 'lucia';
    post(who, pick(['又是平凡的一天，又搞定一件「' + m.title + '」。#索拉拉生活', '今天的事不能說。但我可以確認進行得非常順利。#' + m.id.replace(/_/g, ''),
      '顯化。執行。「' + m.title + '」完成。#蜂群']), 'mission');
    if (m.id === 'finale' && !story.storyComplete) {
      story.storyComplete = true;
      emit('storyComplete', {});
      post('news', '有人目擊兩名神秘人物在日出時乘船離去。警方本週第九次表示「無可奉告」。', 'finale');
      banner('索拉拉蜂群', '故事完結 - 感謝遊玩', '#ff4fa3');
    }
    save(true);
  }
  function failMission(reason) {
    if (!run) return;
    var id = run.def.id, title = run.def.title;
    cleanupRun(false);
    story.failed = { id: id, reason: reason }; retryUntil = now() + 15; markerCooldown = now() + 4;
    banner('任務失敗', reason, '#ff4455');
    emit('missionFailed', { reason: reason, id: id, title: title });
  }
  function retry() {
    var f = story.failed; if (!f) return false;
    if (P().alive === false) return false;
    return startMission(f.id);
  }
  function abortMission() { if (run) failMission('任務已放棄'); }

  function updateMission(dt) {
    if (!run) return;
    if (pendingFail) { var r = pendingFail; pendingFail = null; failMission(r); return; }
    var st = run.def.steps[run.step]; if (!st) return;
    run.t += dt;
    var f = (st.fail && st.fail(run)) || (run.def.fail && run.def.fail(run));
    if (f) { failMission(f); return; }
    run.target = st.pos ? st.pos(run) : null;
    if (st.check(run, dt)) { advance(); if (!run) return; st = run.def.steps[run.step]; run.target = st.pos ? st.pos(run) : null; }
    var ms = S().mission; if (ms) ms.info = st.info ? st.info(run) : '';
    var t = run.target;
    if (t) {
      var v = getObjVec(); v.set(t.x, 0, t.z);
      S().objective = { pos: v, label: st.label, type: st.type || 'goto', mission: run.def.id };
      var col = st.type === 'kill' ? 0xff4455 : st.type === 'vehicle' ? 0x4fc3ff : st.type === 'rob' ? 0x4be3a0 : 0xffd23c;
      if (st.type === 'kill' || st.type === 'vehicle') setBeam('obj', null); else setBeam('obj', t, col, st.r && st.r > 6 ? 2 : 1);
    } else { S().objective = null; setBeam('obj', null); }
  }

  /* ------------------------------------------------------------------ robbery */
  var rob = null; // {shop, aim, bag, phase}
  function aimingNow() {
    var pl = G.player;
    return !!((pl && pl.aiming) || (G.input && G.input.rightDown));
  }
  function armed() { var w = G.player && G.player.weapon; return !w || (w.id !== 'fists' && !w.melee); }
  function updateRobbery(dt) {
    var pp = P().pos, st = S();
    if (rob) {
      var s = rob.shop, c = s.clerk, dd = d2(pp.x, pp.z, s.counter.x, s.counter.z);
      if (!c || !c.alive || !onFoot() || dd > 12 * 12) {
        if (rob.phase === 'bag') { if (G.ai && G.ai.reportCrime) G.ai.reportCrime(1); feed('放棄搶劫'); }
        rob = null; st.robbery = null; return;
      }
      if (rob.phase === 'intimidate') {
        if (aimingNow() && armed() && dd < 36) rob.aim += dt / ROB_AIM_TIME; else rob.aim -= dt / ROB_AIM_TIME;
        if (rob.aim <= 0) { rob = null; st.robbery = null; return; }
        if (rob.aim >= 1) {
          rob.aim = 1; rob.phase = 'bag'; s.handsT = 8;
          emit('robberyStarted', { shop: s.def });
          var pr = ['好好好！通通給你！', '拜託，收銀機都是你的！', '我一小時才賺這點錢，不值得啊！'];
          st.storyDialogue = { speaker: 'Clerk', speakerName: '店員', text: pick(pr), until: now() + 2.5 }; emit('storyDialogue', { speaker: 'Clerk', speakerName: '店員', text: st.storyDialogue.text, duration: 2.5 });
          dlgT = 2.5;
        }
      } else {
        s.handsT = Math.max(s.handsT, 1);
        if (dd < 8 * 8) rob.bag += dt / ROB_BAG_TIME;
        if (rob.bag >= 1) {
          var amt = Math.round(rand(300, 900) / 10) * 10;
          addMoney(amt); stats.robberies++;
          s.cooldownUntil = now() + ROB_COOLDOWN; s.handsT = 4;
          emit('cash', { amount: amt, shop: s.def, source: 'robbery' });
          emit('robberyComplete', { shop: s.def, amount: amt });
          feed('搶劫了' + shopName(s) + ' +$' + amt);
          if (G.ai && G.ai.reportCrime) G.ai.reportCrime(2);
          if (wanted() < 2) setWanted(2);
          var cap = pick(ROB_CAPTIONS); post(cap[0], cap[1].replace('{s}', shopName(s)).replace('{a}', amt), 'robbery');
          if (run && run.data.shop === s) run.data.robbed = true;
          rob = null; st.robbery = null; return;
        }
      }
      st.robbery = { progress: rob.phase === 'bag' ? rob.bag : 0, aim: rob.aim, phase: rob.phase, shop: shopName(s), shopId: s.def && s.def.id };
      return;
    }
    if (!onFoot() || !aimingNow() || !armed()) return;
    var yaw = P().yaw || 0, fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (var i = 0; i < shops.length; i++) {
      var sh = shops[i]; if (!SHOP_INFO[sh.type] || !SHOP_INFO[sh.type].rob) continue;
      var cl = sh.clerk; if (!cl || !cl.alive) continue;
      var dx = cl.pos.x - pp.x, dz = cl.pos.z - pp.z, dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > 6) continue;
      if (dist > 1 && (dx * fx + dz * fz) / dist < 0.75) continue;
      if (now() < sh.cooldownUntil) { if (!sh._cdMsg || now() - sh._cdMsg > 4) { sh._cdMsg = now(); feed('收銀機是空的，晚點再來'); } continue; }
      rob = { shop: sh, aim: 0, bag: 0, phase: 'intimidate' };
      break;
    }
  }

  /* ------------------------------------------------------------------ interaction (G) */
  function nearestDoor() {
    var pp = P().pos, best = null, bd = DOOR_R * DOOR_R;
    for (var i = 0; i < shops.length; i++) { var s = shops[i], dd = d2(pp.x, pp.z, s.door.x, s.door.z); if (dd < bd) { bd = dd; best = { kind: 'shop', o: s }; } }
    for (i = 0; i < houses.length; i++) { var h = houses[i]; dd = d2(pp.x, pp.z, h.door.x, h.door.z); if (dd < bd) { bd = dd; best = { kind: 'house', o: h }; } }
    for (i = 0; i < V7.clinics.length; i++) { var cl = V7.clinics[i]; dd = d2(pp.x, pp.z, cl.door.x, cl.door.z); if (dd < 4.2 * 4.2 && dd < bd + 8) { bd = dd; best = { kind: 'clinic', o: cl }; } }
    return best;
  }
  function shopLabel(s) { return shopName(s); }
  function computePrompt() {
    var st = S();
    if (!st.running && st.running !== undefined) return null;
    if (P().alive === false) return null;
    if (rob) return rob.phase === 'bag' ? '待在附近，正在裝錢' : '持續瞄準店員';
    if (story.failed && !run && now() < retryUntil) return 'G  重試任務：' + (BY_ID[story.failed.id] || {}).title;
    if (!onFoot()) return null;
    var n = nearestDoor(); if (!n) return null;
    if (n.kind === 'clinic') return 'G  醫療包 $' + MEDKIT_COST + '（回滿血） - ' + n.o.name + '  |  V  防彈衣 $' + ARMOR_COST;
    if (n.kind === 'house') return (wanted() > 0 ? '先甩掉警察才能使用安全屋' : 'G  存檔 / 睡覺 - ' + houseName(n.o)) + '  |  ' + HEAL_LINE;
    var s = n.o, info = SHOP_INFO[s.type] || {};
    if (s.type === 'bank') return null;
    return 'G  ' + (info.buy || '購物') + ' - ' + shopLabel(s) + (info.rob ? '  |  右鍵瞄準店員可搶劫' : '') + '  |  ' + HEAL_LINE;
  }
  function interact() {
    if (P().alive === false) return false;
    if (story.failed && !run && now() < retryUntil && !(onFoot() && nearestDoor())) return retry();
    if (!onFoot()) return false;
    var n = nearestDoor();
    if (!n) { if (story.failed && !run && now() < retryUntil) return retry(); return false; }
    if (n.kind === 'clinic') return buyMedkit();
    if (n.kind === 'house') return useSafehouse(n.o);
    return buyAt(n.o);
  }
  function pay(n) { if ((P().money || 0) < n) { feed('錢不夠（需要 $' + n + '）'); return false; } addMoney(-n); return true; }
  function buyAt(s) {
    var p = P();
    if (s.type === 'convenience' || s.type === 'gas') {
      if (p.hp >= p.maxHp) { feed('你不餓'); return false; }
      if (!pay(10)) return false;
      p.hp = Math.min(p.maxHp || 100, p.hp + 25); feed('零食 +25 生命  -$10'); emit('shopPurchase', { shop: s.def, item: 'snacks', cost: 10 }); return true;
    }
    if (s.type === 'gun') {
      if (!pay(200)) return false;
      var pl = G.player;
      if (pl) {
        if (typeof pl.refillAmmo === 'function') { try { pl.refillAmmo(); } catch (e) {} }
        if (typeof pl.unlockWeapon === 'function') { try { pl.unlockWeapon('smg'); pl.unlockWeapon('shotgun'); } catch (e) {} }
        var ws = pl.weapons;
        if (ws && ws.length) for (var i = 0; i < ws.length; i++) if (ws[i] && ws[i].max != null) ws[i].clip = ws[i].max;
        if (pl.weapon && pl.weapon.max != null) pl.weapon.clip = pl.weapon.max;
        if (pl.ammo && pl.ammo.max != null) pl.ammo.clip = pl.ammo.max;
      }
      feed('彈藥已補滿  -$200'); emit('shopPurchase', { shop: s.def, item: 'ammo', cost: 200 }); emit('ammoRefill', {}); return true;
    }
    if (s.type === 'clothes') {
      if (!pay(100)) return false;
      var ch = curChar(), seed = (story.outfits[ch] || 1) + 1 + ((Math.random() * 1000) | 0);
      story.outfits[ch] = seed;
      applyOutfit(ch, seed);
      emit('outfitChanged', { character: ch, seed: seed });
      emit('shopPurchase', { shop: s.def, item: 'outfit', cost: 100 });
      feed(charName(ch) + '換了新衣服  -$100');
      if (Math.random() < 0.6) post(ch, pick(['新造型，請問哪位？', '購物療法 > 真正的心理治療', '如果你看到我這麼好看，不，你什麼都沒看到']), 'drama');
      return true;
    }
    feed(shopName(s) + '已打烊'); return false;
  }
  function applyOutfit(ch, seed) {
    var pl = G.player; if (!pl) return;
    if (typeof pl.setOutfit === 'function') { try { pl.setOutfit(seed, ch); } catch (e) {} }
  }
  function useSafehouse(h) {
    if (wanted() > 0) { feed('先甩掉警察'); return false; }
    var st = S(), night = st.timeOfDay > 0.78 || st.timeOfDay < 0.22;
    if (night && !run) {
      st.timeOfDay = 0.3; emit('timeSkipped', { timeOfDay: 0.3, sleep: true });
      P().hp = P().maxHp || 100;
      banner('早安', '你一覺睡到天亮', '#ffd23c');
    }
    var ok = save();
    banner('已存檔', houseName(h), '#4be3a0');
    return ok;
  }

  /* ------------------------------------------------------------------ save / load */
  function storage() { try { return window.localStorage || null; } catch (e) { return null; } }
  function outfitsSnapshot() {
    var pl = G.player, o = {};
    for (var k in story.outfits) o[k] = story.outfits[k];
    if (pl && typeof pl.getOutfits === 'function') { try { var po = pl.getOutfits(); for (var j in po) o[j] = po[j]; } catch (e) {} }
    return o;
  }
  function save(silent) {
    var ls = storage(); if (!ls) return false;
    var data = {
      v: 1, savedAt: Date.now(), money: P().money || 0, completed: story.completed.slice(), storyComplete: story.storyComplete,
      current: curChar(), outfits: outfitsSnapshot(), stats: JSON.parse(JSON.stringify(stats)), timeOfDay: S().timeOfDay,
      v7: { shards: Object.keys(V7.shards).filter(function (k) { return V7.shards[k]; }), bounty: V7.bounty, armor: P().armor || 0 }
    };
    try { ls.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { return false; }
    emit('gameSaved', { data: data, silent: !!silent });
    return true;
  }
  var loaded = null;
  function load() {
    var ls = storage(); if (!ls) return false;
    var raw; try { raw = ls.getItem(SAVE_KEY); } catch (e) { return false; }
    if (!raw) return false;
    var d; try { d = JSON.parse(raw); } catch (e) { return false; }
    if (!d || typeof d !== 'object') return false;
    P().money = Math.max(0, d.money | 0); emit('moneyChanged', { money: P().money });
    story.completed = (d.completed || []).filter(function (id) { return !!BY_ID[id]; });
    story.storyComplete = !!d.storyComplete;
    if (d.outfits) for (var k in d.outfits) story.outfits[k] = d.outfits[k];
    if (d.stats) for (var s in stats) if (typeof d.stats[s] === 'number') stats[s] = d.stats[s];
    if (d.current) story.lastChar = d.current;
    if (d.v7) {
      V7.shards = {}; (d.v7.shards || []).forEach(function (k) { V7.shards[k] = true; });
      stats.shards = shardCount();
      if (d.v7.bounty && d.v7.bounty.items) V7.bounty = d.v7.bounty;
      if (typeof d.v7.armor === 'number') { P().armor = Math.max(0, Math.min(MAX_ARMOR, d.v7.armor)); }
    }
    loaded = d;
    emit('gameLoaded', { data: d });
    return true;
  }
  function applyLoadedToPlayer() {
    if (!loaded) return;
    if (loaded.current && G.player && G.player.characters && curChar() !== loaded.current) switchTo(loaded.current);
    for (var k in story.outfits) applyOutfit(k, story.outfits[k]);
    feed('已讀取存檔 - 主線任務 ' + story.completed.length + '/' + MISSIONS.length);
  }
  function reset() {
    var ls = storage(); if (ls) try { ls.removeItem(SAVE_KEY); } catch (e) {}
    if (run) cleanupRun(false);
    story.completed = []; story.storyComplete = false; story.failed = null; loaded = null;
    story.outfits = { lucia: 1, jason: 1 };
    for (var s in stats) stats[s] = 0;
    V7.shards = {}; V7.bounty = null; genBounty();
    emit('gameReset', {});
    return true;
  }

  /* ------------------------------------------------------------------ contacts / story markers / blips */
  function contactMarker() {
    if (run) return null;
    var m = nextMission(); if (!m) return null;
    var h = houseFor(m.contact), d = h.door;
    return { m: m, x: d.x + 4, z: d.z + 4 };
  }
  function getContacts() {
    var nm = nextMission();
    var list = [
      { id: 'lucia', name: '露娜', desc: '搭檔・嘴砲擔當', handle: HANDLES.lucia[1] }, { id: 'jason', name: '傑斯', desc: '搭檔・隨性司機', handle: HANDLES.jason[1] },
      { id: 'marisol', name: '瑪莉索', desc: '碼頭女王', handle: HANDLES.marina[1] }, { id: 'teo', name: '大提歐', desc: '沼澤掮客', handle: HANDLES.teo[1] }, { id: 'nadia', name: '娜迪雅', desc: '數字女王', handle: HANDLES.nadia[1] }
    ];
    list.forEach(function (c) {
      c.missionId = null; c.missionTitle = null; c.available = false;
      if (nm && nm.contact === c.id) { c.missionId = nm.id; c.missionTitle = nm.title; c.available = !run && wanted() === 0; }
    });
    return list;
  }
  function missionList() {
    var nm = nextMission();
    return MISSIONS.map(function (m, i) {
      return { id: m.id, n: i + 1, title: m.title, contact: m.contact, reward: m.reward, done: story.completed.indexOf(m.id) >= 0, available: isAvailable(m), next: m === nm, active: !!(run && run.def === m) };
    });
  }
  var blipT = 0;
  function rebuildBlips() {
    var b = [];
    for (var i = 0; i < shops.length; i++) {
      var s = shops[i], inf = SHOP_INFO[s.type] || { label: '?', color: '#ffffff' };
      b.push({ x: s.door.x, z: s.door.z, type: 'shop', sub: s.type, color: now() < s.cooldownUntil ? '#777777' : inf.color, label: inf.label, name: shopLabel(s) });
    }
    for (i = 0; i < houses.length; i++) b.push({ x: houses[i].door.x, z: houses[i].door.z, type: 'safehouse', color: '#ffffff', label: 'H', name: houseName(houses[i]) });
    var cm = contactMarker();
    if (cm) b.push({ x: cm.x, z: cm.z, type: 'story', color: cm.m.contact === 'jason' ? '#4fa3ff' : '#ff4fa3', label: cm.m.contact === 'jason' ? 'J' : 'L', name: cm.m.title, missionId: cm.m.id });
    if (run && run.target) b.push({ x: run.target.x, z: run.target.z, type: 'objective', color: '#ffd23c', label: '', name: S().mission ? S().mission.steps[S().mission.current].label : '' });
    for (i = 0; i < gang.length; i++) if (gang[i].alive) b.push({ x: gang[i].pos.x, z: gang[i].pos.z, type: 'enemy', color: '#ff3344', label: '' });
    b = b.concat(v7Blips());
    S().blips = b;
  }

  /* ------------------------------------------------------------------ stats & events */
  var lastVehPos = null, dramaT = 120, prevG = false, wasRunning = false;
  function hookEvents() {
    if (!G.on) return;
    G.on('pedKilled', function (d) { var p = d && d.ped; if (p && p.role === 'clerk') feed('店員死了。幹得真好。'); stats.kills++; });
    G.on('copKilled', function () { stats.kills++; });
    G.on('wantedChanged', function (d) { var l = (d && d.level) || 0; if (l > stats.wantedMax) stats.wantedMax = l; if (l >= 4 && !run && Math.random() < 0.5) post('cops', '各單位前往處理 ' + l + ' 星通緝事件。請別再問我們是不是「蜂群」幹的。', 'chaos'); });
    G.on('playerDied', function () { if (run) pendingFail = '你死了'; rob = null; S().robbery = null; });
    G.on('busted', function () { if (run) pendingFail = '你被逮捕了'; rob = null; S().robbery = null; });
    G.on('characterSwitched', function (d) {
      if (d && d.id) story.lastChar = d.id;
      if (run && run.def.steps[run.step] && run.def.steps[run.step].type === 'switch') run.data.switched = true;
      if (!run && Math.random() < 0.35) { var dr = pick(DRAMA); post(dr[0], dr[1], 'drama'); }
    });
    G.on('start', function () { applyLoadedToPlayer(); });
  }
  function updateStats(dt) {
    var st = S(); if (st.running === false) return;
    stats.timePlayed += dt;
    var v = P().vehicle;
    if (v && v.pos) {
      if (lastVehPos && lastVehPos.v === v) { var dd = Math.sqrt(d2(v.pos.x, v.pos.z, lastVehPos.x, lastVehPos.z)); if (dd < 20) stats.distanceDriven += dd; }
      lastVehPos = { v: v, x: v.pos.x, z: v.pos.z };
    } else lastVehPos = null;
    if (wanted() > stats.wantedMax) stats.wantedMax = wanted();
  }

  /* ================================================================== v7: healing, armor, pickups, activities */
  var MAX_ARMOR = 100, MEDKIT_COST = 50, ARMOR_COST = 150;
  var V7 = { shards: {}, bounty: null, style: { pts: 0, n: 0, t: 0 }, air: null, pickups: [], clinics: [], shardList: [], hintT: 30, A: null, built: false, prevX: false, prevV: false, clinicT: 0 };
  stats.stunts = 0; stats.shards = 0; stats.jobsDone = 0; stats.racesWon = 0; stats.hijacks = 0; stats.styleEarned = 0; stats.bountiesDone = 0;
  function pPos() { var v = P().vehicle; return v && v.pos ? v.pos : P().pos; }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function gh(x, z) { var w = G.world; return (w && w.groundHeight) ? (safe(w.groundHeight, w, x, z) || 0) : 0; }
  function blocked(x, z, r) { var w = G.world; if (!w) return false; if (isWater(x, z)) return true; if (!w.collide) return false; try { return !!w.collide(x, z, r || 0.8); } catch (e) { return false; } }
  function openSpot(x, z, minR) {
    for (var r = minR || 0; r <= 9; r += 1.5) for (var a = 0; a < 8; a++) {
      var ang = a * 0.785 + r, px = x + Math.sin(ang) * r, pz = z + Math.cos(ang) * r;
      if (!blocked(px, pz, 0.9)) return { x: px, z: pz };
    }
    return { x: x, z: z };
  }

  /* ---- armor / healing ---- */
  function absorbDamage(n) {
    var p = P(); n = +n || 0; if (!p || n <= 0) return n;
    var a = p.armor || 0; if (a <= 0) return n;
    var ab = Math.min(a, n * 0.7); p.armor = a - ab; if (p.armor < 0.01) p.armor = 0;
    return n - ab;
  }
  G.absorbDamage = absorbDamage;
  function patchDamage() {
    var f = G.damagePlayer; if (!f || f._v7) return;
    if (String(f).indexOf('absorbDamage') >= 0) return; // main.js already routes through absorbDamage
    var w = function (n, src) { return f.call(G, G.absorbDamage ? G.absorbDamage(n) : n, src); };
    w._v7 = true; G.damagePlayer = w;
  }
  function healPlayer(n) { var p = P(), b = p.hp; p.hp = Math.min(p.maxHp || 100, p.hp + n); return p.hp - b; }
  function addArmor(n) { var p = P(), b = p.armor || 0; p.armor = Math.min(MAX_ARMOR, b + n); p.maxArmor = MAX_ARMOR; return p.armor - b; }
  function buyMedkit() {
    var p = P(); if (p.alive === false) return false;
    if (p.hp >= (p.maxHp || 100)) { feed('生命值已經是滿的'); return false; }
    if (!pay(MEDKIT_COST)) return false;
    p.hp = p.maxHp || 100; feed('醫療包 生命回滿  -$' + MEDKIT_COST);
    emit('shopPurchase', { item: 'medkit', cost: MEDKIT_COST }); emit('pickup', { kind: 'health', amount: 100, bought: true }); return true;
  }
  function buyArmor() {
    var p = P(); if (p.alive === false) return false;
    if ((p.armor || 0) >= MAX_ARMOR) { feed('防彈衣已經是滿的'); return false; }
    if (!pay(ARMOR_COST)) return false;
    p.armor = MAX_ARMOR; p.maxArmor = MAX_ARMOR; feed('穿上防彈衣  -$' + ARMOR_COST);
    emit('shopPurchase', { item: 'armor', cost: ARMOR_COST }); emit('pickup', { kind: 'armor', amount: MAX_ARMOR, bought: true }); return true;
  }
  var HEAL_LINE = 'X  醫療包 $' + MEDKIT_COST + '（回滿血）  |  V  防彈衣 $' + ARMOR_COST;

  /* ---- shared 3D assets (few draw calls, never disposed per pickup) ---- */
  function mergeGeo(list) {
    var pos = [], nor = [], idx = [], off = 0;
    list.forEach(function (g) {
      var p = g.attributes.position.array, n = g.attributes.normal.array, ix = g.index.array, i;
      for (i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
      for (i = 0; i < ix.length; i++) idx.push(ix[i] + off);
      off += p.length / 3;
    });
    var m = new THREE.BufferGeometry();
    m.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); m.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); m.setIndex(idx);
    return m;
  }
  function assets() {
    if (V7.A) return V7.A; if (!window.THREE) return null;
    var T = THREE, A = { geo: {}, mat: {}, ringMat: {} };
    A.geo.health = mergeGeo([new T.BoxGeometry(0.95, 0.3, 0.3), new T.BoxGeometry(0.3, 0.95, 0.3), new T.BoxGeometry(0.3, 0.3, 0.45)]);
    var sh = new T.OctahedronGeometry(0.55); sh.scale(1, 1.35, 0.6); A.geo.armor = sh;
    var coin = new T.CylinderGeometry(0.42, 0.42, 0.1, 16); coin.rotateX(Math.PI / 2); A.geo.cash = coin;
    A.geo.shard = new T.OctahedronGeometry(0.5);
    A.ring = new T.RingGeometry(0.75, 1.0, 24);
    var cols = { health: 0x39ff7a, armor: 0x4aa3ff, cash: 0xffd23c, shard: 0x35f4ff };
    for (var k in cols) {
      A.mat[k] = new T.MeshBasicMaterial({ color: cols[k], fog: false });
      A.ringMat[k] = new T.MeshBasicMaterial({ color: k === 'shard' ? 0xff4fd8 : cols[k], transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
    }
    A.pole = new T.CylinderGeometry(0.12, 0.12, 4, 6); A.poleMat = new T.MeshBasicMaterial({ color: 0xffffff });
    V7.A = A; return A;
  }
  function mkOrb(kind) {
    var A = assets(); if (!A || !G.scene) return null;
    var g = new THREE.Group(), ring = new THREE.Mesh(A.ring, A.ringMat[kind]); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.1;
    var body = new THREE.Mesh(A.geo[kind], A.mat[kind]); body.position.y = 1;
    g.add(ring); g.add(body); g.userData.body = body; g.visible = false; G.scene.add(g); return g;
  }
  function addPickup(kind, x, z, o) {
    o = o || {};
    var mesh = mkOrb(kind), y = gh(x, z);
    var k = { kind: kind, x: x, z: z, y: y, amount: o.amount || 25, life: o.life != null ? o.life : null, fixed: !!o.fixed, mesh: mesh, ph: Math.random() * 6, hidden: false, respawnT: 0, id: o.id };
    if (mesh) mesh.position.set(x, y, z);
    V7.pickups.push(k); return k;
  }
  function removePickup(i) {
    var k = V7.pickups[i]; if (k && k.mesh && G.scene) G.scene.remove(k.mesh);
    V7.pickups.splice(i, 1);
  }
  function dropOrb(pos) {
    if (!pos || Math.random() > 0.25) return;
    var n = 0, i; for (i = 0; i < V7.pickups.length; i++) if (!V7.pickups[i].fixed) n++;
    if (n >= 14) for (i = 0; i < V7.pickups.length; i++) if (!V7.pickups[i].fixed) { removePickup(i); break; }
    var r = Math.random(), kind = r < 0.45 ? 'health' : r < 0.7 ? 'armor' : 'cash';
    addPickup(kind, pos.x, pos.z, { amount: kind === 'cash' ? Math.floor(rand(40, 121)) : 25, life: 60 });
  }
  function collect(k) {
    var p = P();
    if (k.kind === 'health') {
      if (p.hp >= (p.maxHp || 100)) return false;
      healPlayer(k.amount); feed('醫療包 +' + k.amount + ' 生命');
    } else if (k.kind === 'armor') {
      if ((p.armor || 0) >= MAX_ARMOR) return false;
      addArmor(k.amount); feed('防彈衣碎片 +' + k.amount + ' 護甲');
    } else if (k.kind === 'cash') { addMoney(k.amount); feed('撿到現金 +$' + k.amount); }
    else return false;
    emit('pickup', { kind: k.kind, amount: k.amount, x: k.x, z: k.z });
    return true;
  }
  function updatePickups(dt) {
    var pp = pPos(), t = now(), rr = P().vehicle ? 3.0 : 1.9, alive = P().alive !== false, vis;
    for (var i = V7.pickups.length - 1; i >= 0; i--) {
      var k = V7.pickups[i];
      if (k.hidden) { k.respawnT -= dt; if (k.respawnT <= 0) k.hidden = false; else continue; }
      if (k.life != null) { k.life -= dt; if (k.life <= 0) { removePickup(i); continue; } }
      var dd = d2(pp.x, pp.z, k.x, k.z), near = dd < 110 * 110;
      if (k.mesh) {
        vis = near && !(k.life != null && k.life < 10 && ((t * 5) | 0) % 2);
        if (k.mesh.visible !== vis) k.mesh.visible = vis;
        if (near) { var b = k.mesh.userData.body; b.position.y = 0.95 + Math.sin(t * 2.4 + k.ph) * 0.15; b.rotation.y += dt * 2.2; }
      }
      if (alive && dd < rr * rr && collect(k)) {
        if (k.fixed) { k.hidden = true; k.respawnT = 90; if (k.mesh) k.mesh.visible = false; } else removePickup(i);
      }
    }
  }
  function buildFixedPickups() {
    if (V7.built) return; V7.built = true;
    var i, s, q;
    for (i = 0; i < houses.length; i++) {
      q = openSpot(houses[i].door.x + 2.5, houses[i].door.z + 2.5, 1);
      addPickup('health', q.x, q.z, { fixed: true, amount: 50 });
      if (i % 2 === 0) { q = openSpot(houses[i].door.x - 2.5, houses[i].door.z + 3.5, 1); addPickup('armor', q.x, q.z, { fixed: true, amount: 50 }); }
    }
    for (i = 0; i < shops.length; i++) {
      s = shops[i];
      if (s.type === 'gun') { q = openSpot(s.door.x + 3, s.door.z + 1, 1.5); addPickup('armor', q.x, q.z, { fixed: true, amount: 50 }); }
      else if (s.type === 'convenience' && i % 2 === 0) { q = openSpot(s.door.x - 3, s.door.z - 1, 1.5); addPickup('health', q.x, q.z, { fixed: true, amount: 40 }); }
    }
    var bz = zone('beach'), bc = bz ? zoneCenter(bz) : { x: 280, z: 0 };
    [-150, 0, 150].forEach(function (dz) { var b = openSpot(bc.x - 70, bc.z + dz, 0); if (!isWater(b.x, b.z)) addPickup('health', b.x, b.z, { fixed: true, amount: 50 }); });
    var w = G.world;
    for (i = 0; i < 6 && w && w.randomSidewalkPoint; i++) {
      var sp = w.randomSidewalkPoint(); if (!sp || blocked(sp.x, sp.z, 0.8)) continue;
      addPickup(i % 2 ? 'armor' : 'health', sp.x, sp.z, { fixed: true, amount: 50 });
    }
  }

  /* ---- clinics / hospitals ---- */
  var CLINIC_DEFS = [
    { type: 'city', name: '索拉拉市立醫院', fb: [0, 0] }, { type: 'beach', name: '霓虹灣海濱診所', fb: [330, 120] }, { type: 'suburb', name: '棕櫚林社區診所', fb: [60, 330] }
  ];
  function buildClinics() {
    if (V7.clinics.length || !window.THREE || !G.scene) return;
    var A = assets();
    CLINIC_DEFS.forEach(function (d, i) {
      var z = zone(d.type), c = z ? zoneCenter(z) : { x: d.fb[0], z: d.fb[1] };
      var rp = roadPointNear(c.x, c.z), sp = openSpot(rp.x + 9, rp.z + 6, 1);
      var g = new THREE.Group(); g.position.set(sp.x, gh(sp.x, sp.z), sp.z);
      var pole = new THREE.Mesh(A.pole, A.poleMat); pole.position.y = 2; g.add(pole);
      var sign = new THREE.Mesh(A.geo.health, A.mat.health); sign.scale.setScalar(2.4); sign.position.y = 5.4; g.add(sign);
      g.visible = false; G.scene.add(g);
      V7.clinics.push({ id: 'clinic' + i, name: d.name, nameZh: d.name, door: { x: sp.x, z: sp.z }, mesh: g, sign: sign });
    });
  }
  function updateClinics(dt) {
    var pp = pPos();
    for (var i = 0; i < V7.clinics.length; i++) {
      var c = V7.clinics[i], near = d2(pp.x, pp.z, c.door.x, c.door.z) < 170 * 170;
      if (c.mesh.visible !== near) c.mesh.visible = near;
      if (near) { c.sign.rotation.y += dt * 1.4; setBeam(c.id, c.door, 0x39ff7a, 0.9); } else setBeam(c.id, null);
    }
  }
  function respawnPoint(x, z) {
    var best = null, bd = Infinity, i, dd;
    for (i = 0; i < V7.clinics.length; i++) { dd = d2(x, z, V7.clinics[i].door.x, V7.clinics[i].door.z); if (dd < bd) { bd = dd; best = { x: V7.clinics[i].door.x + 1.5, z: V7.clinics[i].door.z + 1.5, yaw: 0, name: V7.clinics[i].name }; } }
    for (i = 0; i < houses.length; i++) { dd = d2(x, z, houses[i].door.x, houses[i].door.z); if (dd < bd) { bd = dd; best = { x: houses[i].door.x, z: houses[i].door.z, yaw: 0, name: houseName(houses[i]) }; } }
    return best;
  }

  /* ---- 霓虹碎片 collectibles (20, deterministic positions) ---- */
  function genShards() {
    if (V7.shardList.length) return;
    var seed = 20260101; function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    var b = (G.world && G.world.bounds) || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
    var cols = 5, rows = 4, list = [];
    for (var i = 0; i < 20; i++) {
      var cx = i % cols, cz = (i / cols) | 0, w = (b.maxX - b.minX - 40) / cols, h = (b.maxZ - b.minZ - 40) / rows, pt = null;
      for (var t = 0; t < 40 && !pt; t++) {
        var x = b.minX + 20 + (cx + rnd()) * w, z = b.minZ + 20 + (cz + rnd()) * h;
        if (!blocked(x, z, 1.3)) pt = { x: x, z: z };
      }
      if (!pt) pt = { x: b.minX + 20 + (cx + 0.5) * w, z: b.minZ + 20 + (cz + 0.5) * h };
      list.push({ id: i, x: pt.x, z: pt.z, y: 0, mesh: null, ph: rnd() * 6 });
    }
    V7.shardList = list;
  }
  function shardCount() { var n = 0; for (var k in V7.shards) if (V7.shards[k]) n++; return n; }
  function updateShards(dt) {
    if (!V7.shardList.length) genShards();
    var pp = pPos(), t = now(), rr = P().vehicle ? 3.4 : 2.4, alive = P().alive !== false;
    for (var i = 0; i < V7.shardList.length; i++) {
      var s = V7.shardList[i]; if (V7.shards[s.id]) { if (s.mesh) { G.scene.remove(s.mesh); s.mesh = null; } continue; }
      var dd = d2(pp.x, pp.z, s.x, s.z), near = dd < 120 * 120;
      if (near && !s.mesh) { s.mesh = mkOrb('shard'); if (s.mesh) { s.y = gh(s.x, s.z); s.mesh.position.set(s.x, s.y, s.z); } }
      if (s.mesh) {
        if (s.mesh.visible !== near) s.mesh.visible = near;
        if (near) { var b = s.mesh.userData.body; b.position.y = 1.1 + Math.sin(t * 2 + s.ph) * 0.25; b.rotation.y += dt * 2.6; b.rotation.x = Math.sin(t + s.ph) * 0.3; }
      }
      if (alive && dd < rr * rr) {
        V7.shards[s.id] = true; stats.shards = shardCount();
        if (s.mesh) { G.scene.remove(s.mesh); s.mesh = null; }
        addMoney(250); feed('霓虹碎片 ' + stats.shards + '/20  +$250');
        emit('pickup', { kind: 'shard', amount: 250 }); emit('stylePopup', { text: '霓虹碎片 ' + stats.shards + '/20', amount: 250, final: true });
        if (stats.shards >= 20) { addMoney(5000); banner('收集完成', '集滿 20 片霓虹碎片 +$5000', '#35f4ff'); post('news', '有位玩家集滿了全部霓虹碎片，聽說他整座城市都跑遍了。', 'neon'); }
      }
    }
  }

  /* ---- style points: near misses, drive-by kills, hijacks, airtime ---- */
  function styleAdd(label, pts) {
    var s = V7.style; s.pts += pts; s.n++; s.t = 4;
    emit('stylePopup', { text: label, amount: pts, combo: s.n, total: s.pts });
  }
  function updateStyle(dt) {
    var s = V7.style, v = P().vehicle, t = now(), i;
    if (s.t > 0) {
      s.t -= dt;
      if (s.t <= 0 && s.pts > 0) {
        var pay2 = Math.round(s.pts * (1 + 0.25 * (s.n - 1)) / 5) * 5;
        emit('activityPayout', { id: 'style', title: '特技連擊', amount: pay2 });
        addMoney(pay2); stats.styleEarned += pay2;
        emit('stylePopup', { text: s.n > 1 ? '連擊 x' + s.n : '花式駕駛', amount: pay2, final: true });
        s.pts = 0; s.n = 0;
      }
    }
    if (v && v.driver === 'player' && !isBoatVeh(v) && Math.abs(v.speed || 0) > 18 && P().alive !== false) {
      var vs = S().vehicles || [];
      for (i = 0; i < vs.length; i++) {
        var o = vs[i]; if (o === v || o.dead || !o.pos) continue;
        var dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z; if (dx * dx + dz * dz > 49) continue;
        var gap = Math.sqrt(dx * dx + dz * dz) - (v.radius || 1.2) - (o.radius || 1.2);
        if (gap > 0.1 && gap < 1.3 && t - (o._nm || -99) > 5) { o._nm = t; styleAdd('險些擦撞', 40); }
      }
    }
    // airtime
    if (v && v.driver === 'player' && !isBoatVeh(v)) {
      var h = v.pos.y - (v.gY || 0);
      if (h > 0.45) {
        if (!V7.air) V7.air = { t: 0, x: v.pos.x, z: v.pos.z, mh: 0 };
        V7.air.t += dt; if (h > V7.air.mh) V7.air.mh = h;
      } else if (V7.air) {
        var a = V7.air; V7.air = null;
        var dist = Math.sqrt(d2(a.x, a.z, v.pos.x, v.pos.z));
        if (a.t >= 2 && dist > 10) {
          var amt = Math.round((150 + a.t * 100 + dist * 8) / 10) * 10;
          emit('activityPayout', { id: 'stunt', title: '特技跳躍', amount: amt });
          addMoney(amt); stats.stunts++; stats.styleEarned += amt;
          emit('stunt', { time: a.t, dist: dist, amount: amt });
          emit('stylePopup', { text: '特技跳躍！滯空 ' + a.t.toFixed(1) + ' 秒 · ' + Math.round(dist) + ' 公尺', amount: amt, final: true });
          feed('特技跳躍 +$' + amt);
        }
      }
    } else V7.air = null;
    // remember who drove nearby cars (hijack bonus)
    var pp = P().pos, vs2 = S().vehicles || [];
    for (i = 0; i < vs2.length; i++) { var q = vs2[i]; if (q.pos && q.driver !== 'player' && Math.abs(q.pos.x - pp.x) < 12 && Math.abs(q.pos.z - pp.z) < 12) q._d7 = q.driver; }
  }
  function hookV7() {
    if (!G.on) return;
    G.on('vehicleEntered', function (d) {
      var v = d && d.vehicle; if (!v) return;
      var prev = v._d7; v._d7 = null;
      if (prev === 'ai' || prev === 'cop') {
        var amt = prev === 'cop' ? 200 : 100; stats.hijacks++;
        emit('activityPayout', { id: 'hijack', title: '劫車', amount: amt });
        addMoney(amt); emit('stylePopup', { text: prev === 'cop' ? '搶走警車' : '劫車', amount: amt, final: true });
      }
    });
    G.on('pedKilled', function (d) {
      var p = d && d.ped; if (!p) return;
      dropOrb(p.pos);
      var v = P().vehicle; if (v && Math.abs(v.speed || 0) > 6 && p.role !== 'clerk') styleAdd('飛車擊殺', 60);
    });
    G.on('copKilled', function (d) {
      var p = d && d.cop; if (!p) return;
      dropOrb(p.pos);
      var v = P().vehicle; if (v && Math.abs(v.speed || 0) > 6) styleAdd('飛車擊殺警察', 90);
    });
    G.on('playerDied', function () { if (ACT) endAct(false, '你倒下了'); V7.style.pts = 0; V7.style.n = 0; V7.style.t = 0; });
    G.on('busted', function () { if (ACT) endAct(false, '你被逮捕了'); });
    G.on('start', function () { V7.hintT = 25; });
  }

  /* ---- daily bounty board ---- */
  var BOUNTY_T = [
    { k: 'kills', text: '擊倒 {n} 名目標', n: [6, 10, 15], r: [400, 700, 1100] },
    { k: 'distanceDriven', text: '駕駛 {n} 公尺', n: [1500, 3000, 5000], r: [350, 650, 1000] },
    { k: 'stunts', text: '完成 {n} 次特技跳躍', n: [1, 2, 4], r: [500, 900, 1500] },
    { k: 'shards', text: '收集 {n} 片霓虹碎片', n: [1, 2, 3], r: [400, 700, 1000] },
    { k: 'jobsDone', text: '完成 {n} 項載客/外送/賽車活動', n: [1, 2, 3], r: [450, 800, 1200] },
    { k: 'hijacks', text: '劫走 {n} 輛行駛中的車', n: [2, 3, 5], r: [350, 600, 900] }
  ];
  function dayKey() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function genBounty() {
    var key = dayKey(), h = 7; for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    var pool = BOUNTY_T.slice(), items = [];
    for (var n = 0; n < 3; n++) {
      var ix = h % pool.length, T = pool.splice(ix, 1)[0], tier = (h >> 3) % 3; h = (h * 1103515245 + 12345) >>> 0;
      items.push({ k: T.k, text: T.text.replace('{n}', T.n[tier]), target: T.n[tier], reward: T.r[tier], base: stats[T.k] || 0, claimed: false });
    }
    V7.bounty = { day: key, items: items };
  }
  function updateBounty() {
    if (!V7.bounty || V7.bounty.day !== dayKey()) genBounty();
    V7.bounty.items.forEach(function (it) {
      if (it.claimed) return;
      if ((stats[it.k] || 0) - it.base >= it.target) {
        it.claimed = true; stats.bountiesDone++;
        emit('activityPayout', { id: 'bounty', title: '每日懸賞', amount: it.reward });
        addMoney(it.reward); banner('懸賞完成', it.text + ' +$' + it.reward, '#ffb347');
      }
    });
  }
  function bountyList() {
    if (!V7.bounty) genBounty();
    return V7.bounty.items.map(function (it) {
      return { text: it.text, progress: Math.min(it.target, Math.max(0, Math.floor((stats[it.k] || 0) - it.base))), target: it.target, reward: it.reward, done: it.claimed };
    });
  }

  /* ---- activities ---- */
  var ACT = null, actObj = null;
  var ACT_DEFS = [
    { id: 'race', title: '街頭賽車', desc: '駕車與 2 台對手競速，跑完 8 個檢查點', reward: '最高 $1500', veh: true },
    { id: 'trial', title: '計時賽', desc: '獨自挑戰檢查點，在時限內完賽賺獎金', reward: '最高 $900', veh: true },
    { id: 'taxi', title: '計程車載客', desc: '接乘客並準時送達，越快小費越多', reward: '$150 起', veh: true },
    { id: 'delivery', title: '快遞外送', desc: '取件後限時送到目的地', reward: '$200 起', veh: true },
    { id: 'ambulance', title: '救護任務', desc: '接傷患並火速送往最近的診所', reward: '$300 起', veh: true },
    { id: 'vigilante', title: '義警行動', desc: '限時擊倒 6 名街頭歹徒', reward: '$1800', veh: false },
    { id: 'arena', title: '生存競技場', desc: '撐過 3 波敵人的圍攻', reward: '最高 $4000', veh: false }
  ];
  function defOf(id) { for (var i = 0; i < ACT_DEFS.length; i++) if (ACT_DEFS[i].id === id) return ACT_DEFS[i]; return null; }
  function whyNot(def) {
    var st = S(); if (!st.running) return '遊戲尚未開始';
    if (P().alive === false) return '現在無法進行';
    if (run) return '主線任務進行中';
    if (ACT && ACT.id !== def.id) return '已有進行中的活動';
    if (wanted() > 0) return '先甩掉警察';
    if (def.veh) { var v = P().vehicle; if (!v || v.dead || isBoatVeh(v)) return '請先駕駛一輛車'; }
    return null;
  }
  function getActivities() {
    var list = ACT_DEFS.map(function (d) {
      var active = !!(ACT && ACT.id === d.id), why = active ? null : whyNot(d);
      return { id: d.id, title: d.title, desc: d.desc, reward: d.reward, active: active, available: !why, why: why || '' };
    });
    return { activities: list, bounties: bountyList(), shards: { got: shardCount(), total: 20 }, current: ACT ? { id: ACT.id, title: ACT.title } : null,
      stats: { stunts: stats.stunts, racesWon: stats.racesWon, jobsDone: stats.jobsDone, hijacks: stats.hijacks } };
  }
  function actBanner(t, txt, col) {
    var c = col || '#ffd23c'; S().storyBanner = { title: t, text: txt || '', color: c, until: now() + 2.2 };
    emit('storyBanner', { title: t, text: txt || '', color: c });
  }
  function setActObj(x, z, label) {
    if (x == null) { if (actObj && S().objective === actObj) S().objective = null; actObj = null; return; }
    if (!actObj || S().objective !== actObj) {
      actObj = { pos: window.THREE ? new THREE.Vector3(x, 0, z) : { x: x, y: 0, z: z }, label: label || '', type: 'activity' };
      S().objective = actObj;
    }
    actObj.pos.x = x; actObj.pos.z = z; actObj.label = label || '';
  }
  function beginAct(def, o) {
    o.id = def.id; o.title = def.title; o.t = 0; ACT = o;
    o.pub = S().activity = { id: def.id, title: def.title, text: '', timer: null, timerMode: '', progress: '' };
    emit('activityStart', { id: def.id, title: def.title });
    return true;
  }
  function endAct(ok, msg, pay2) {
    var o = ACT; if (!o) return;
    ACT = null;
    if (o.cleanup) try { o.cleanup(); } catch (e) {}
    setBeam('act', null); setBeam('act2', null); setActObj(null);
    S().activity = null;
    if (ok && pay2 > 0) { emit('activityPayout', { id: o.id, title: o.title, amount: pay2 }); addMoney(pay2); }
    if (ok) { stats.jobsDone++; }
    actBanner(ok ? o.title + '完成' : o.title + '失敗', (msg || '') + (ok && pay2 > 0 ? ' +$' + pay2 : ''), ok ? '#4be3a0' : '#ff5a5a');
    feed(o.title + (ok ? '完成' : '失敗') + (msg ? '：' + msg : '') + (ok && pay2 > 0 ? ' +$' + pay2 : ''));
    emit('activityEnd', { id: o.id, title: o.title, success: !!ok, payout: ok ? pay2 || 0 : 0 });
  }
  function abortActivity() { if (ACT) endAct(false, '已放棄'); return true; }
  function startActivity(id) {
    var def = defOf(id); if (!def) return false;
    if (ACT && ACT.id === id) return abortActivity();
    var why = whyNot(def); if (why) { feed(why); return false; }
    var ok = false;
    try {
      if (id === 'race') ok = startRace(def, true);
      else if (id === 'trial') ok = startRace(def, false);
      else if (id === 'taxi' || id === 'delivery' || id === 'ambulance') ok = startJob(def);
      else if (id === 'vigilante' || id === 'arena') ok = startFight(def);
    } catch (e) { if (window.console) console.error('[story] activity', e); ok = false; if (ACT) endAct(false, '發生錯誤'); }
    return !!(ok && ACT);
  }
  function pRand() { return G.world && G.world.randomRoadPoint ? G.world.randomRoadPoint() : roadPointNear(rand(-200, 200), rand(-200, 200)); }
  function findRoadAt(minD, maxD, from) {
    var best = null, bdv = Infinity, mid = (minD + maxD) / 2;
    for (var i = 0; i < 60; i++) {
      var q = pRand(); if (!q || isWater(q.x, q.z)) continue;
      var d = Math.sqrt(d2(q.x, q.z, from.x, from.z)); if (d >= minD && d <= maxD) return { x: q.x, z: q.z };
      if (Math.abs(d - mid) < bdv) { bdv = Math.abs(d - mid); best = { x: q.x, z: q.z }; }
    }
    return best;
  }
  function wrapA(a) { while (a > Math.PI) a -= 6.2832; while (a < -Math.PI) a += 6.2832; return a; }

  /* race */
  function buildPath(len) {
    var w = G.world; if (!w || !w.roads || !w.roads.length) return null;
    var pp = pPos(), bl = -1, bi = 0, bd = Infinity, j, k;
    for (j = 0; j < w.roads.length; j++) { var lp = w.roads[j]; for (k = 0; k < lp.length; k++) { var dd = d2(lp[k].x, lp[k].z, pp.x, pp.z); if (dd < bd) { bd = dd; bl = j; bi = k; } } }
    if (bl < 0) return null;
    var loop = w.roads[bl], n = loop.length, path = [{ x: loop[bi].x, z: loop[bi].z }], cum = [0], total = 0, i = bi, guard = 0;
    while (total < len && guard++ < 4000) {
      i = (i + 1) % n; var q = loop[i], pr = path[path.length - 1], d = Math.sqrt(d2(q.x, q.z, pr.x, pr.z));
      if (d < 1) continue; total += d; path.push({ x: q.x, z: q.z }); cum.push(total);
    }
    var back = [];
    for (k = 0; k < 2; k++) { var a0 = loop[(bi - 1 - k + n * 4) % n], a1 = loop[(bi - k + n * 4) % n]; back.push({ x: a0.x, z: a0.z, yaw: Math.atan2(a1.x - a0.x, a1.z - a0.z) }); }
    return { path: path, cum: cum, total: total, back: back };
  }
  function startRace(def, withRivals) {
    var pth = buildPath(withRivals ? 620 : 520); if (!pth || pth.path.length < 8) { feed('附近找不到適合的賽道'); return false; }
    var N = 8, cps = [], cpCum = [], target = pth.total / N, nx = target;
    for (var i = 1; i < pth.path.length && cps.length < N; i++) {
      if (pth.cum[i] >= nx - 0.01 || i === pth.path.length - 1) { cps.push(pth.path[i]); cpCum.push(pth.cum[i]); nx += target; }
    }
    var o = { kind: 'race', rivals: withRivals, path: pth.path, cum: pth.cum, total: pth.total, cps: cps, cpCum: cpCum, cpi: 0, riv: [], countdown: 3.4, lastCn: 99, running: false, elapsed: 0,
      limit: pth.total / 11 + 45, exitT: 0, cleanup: function () { for (var r = 0; r < o.riv.length; r++) removeVeh(o.riv[r].v); o.riv.length = 0; } };
    beginAct(def, o);
    if (withRivals) {
      var types = ['sports', 'muscle'];
      for (var r = 0; r < 2; r++) {
        var b = pth.back[r], v = spawnVeh(types[r], b.x, b.z, b.yaw, 'sedan');
        if (v) { v.driver = 'race'; v.hp = v.maxHp = 3000; v.rival = true; o.riv.push({ v: v, i: 1, fin: null, skill: 0.35 + r * 0.3, stuckT: 0 }); }
      }
    }
    actBanner(def.title, '前往檢查點，第一名獨拿大獎', '#ff4fa3');
    return true;
  }
  function raceProgress(o) {
    var pp = pPos(), ix = Math.min(o.cpi, o.cps.length - 1), c = o.cps[ix];
    return o.cpCum[ix] - Math.sqrt(d2(pp.x, pp.z, c.x, c.z));
  }
  function updateRace(dt) {
    var o = ACT, a = o.pub, v = P().vehicle, pp = pPos(), r, c, i;
    var cur = o.cps[Math.min(o.cpi, o.cps.length - 1)], nxt = o.cps[o.cpi + 1];
    setBeam('act', cur, 0xff4fa3, 1.3); setBeam('act2', nxt || null, 0x4fd8ff, 0.7); setActObj(cur.x, cur.z, '檢查點 ' + (o.cpi + 1) + '/' + o.cps.length);
    if (!o.running) {
      o.countdown -= dt; var cn = Math.ceil(o.countdown);
      if (cn !== o.lastCn) { o.lastCn = cn; if (cn > 0 && cn <= 3) actBanner(String(cn), '準備起跑', '#ffd23c'); else if (cn <= 0) actBanner('出發！', '', '#4be3a0'); }
      a.text = '起跑倒數 ' + Math.max(0, cn); a.timer = null; a.progress = '';
      for (i = 0; i < o.riv.length; i++) { c = o.riv[i].v.control; c.throttle = 0; c.brake = 1; c.steer = 0; }
      if (o.countdown <= 0) o.running = true;
      return;
    }
    o.elapsed += dt;
    if (!v || v.dead) { o.exitT += dt; if (o.exitT > 12) { endAct(false, '你離開了賽車'); return; } } else o.exitT = 0;
    if (o.elapsed > o.limit) { endAct(false, '超過時限'); return; }
    var myProg = raceProgress(o), ahead = 0;
    for (i = 0; i < o.riv.length; i++) {
      r = o.riv[i]; var rv = r.v, ctl = rv.control;
      if (!rv || rv.dead || rv._aiRemoved) continue;
      if (r.fin != null) { ctl.throttle = 0; ctl.brake = 1; ctl.steer = 0; continue; }
      var tw = o.path[Math.min(r.i, o.path.length - 1)], dx = tw.x - rv.pos.x, dz = tw.z - rv.pos.z, dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 10) { r.i++; if (r.i >= o.path.length) { r.fin = o.elapsed; continue; } }
      var diff = wrapA(Math.atan2(dx, dz) - rv.yaw), prog = o.cum[Math.min(r.i, o.cum.length - 1)] - dist;
      var want = (22 + r.skill * 7) * (1 - 0.45 * Math.min(1, Math.abs(diff) / 1.2));
      if (prog > myProg + 50) want *= 0.8; else if (prog < myProg - 40) want *= 1.15;
      var spd = rv.speed || 0;
      ctl.steer = Math.max(-1, Math.min(1, diff * 2)); ctl.throttle = spd < want ? 1 : 0; ctl.brake = spd > want + 4 ? 0.5 : 0; ctl.handbrake = false;
      if (Math.abs(spd) < 1.5) {
        r.stuckT += dt;
        if (r.stuckT > 2.5) { r.stuckT = 0; var pw = o.path[Math.max(0, r.i - 1)]; rv.pos.set(pw.x, 0, pw.z); rv.yaw = Math.atan2(tw.x - pw.x, tw.z - pw.z); rv.speed = 0; if (rv.vel) { rv.vel.x = 0; rv.vel.z = 0; } }
      } else r.stuckT = 0;
      if (prog > myProg) ahead++;
    }
    if (d2(pp.x, pp.z, cur.x, cur.z) < 14 * 14) {
      o.cpi++; emit('checkpoint', { index: o.cpi });
      if (o.cpi >= o.cps.length) {
        var rank = 1; for (i = 0; i < o.riv.length; i++) if (o.riv[i].fin != null) rank++;
        var pay2, msg;
        if (o.rivals) { pay2 = rank === 1 ? 1500 : rank === 2 ? 800 : 300; msg = '第 ' + rank + ' 名（' + o.elapsed.toFixed(1) + ' 秒）'; if (rank === 1) stats.racesWon++; }
        else { var par = o.total / 22; pay2 = o.elapsed <= par ? 900 : o.elapsed <= par * 1.3 ? 600 : 300; msg = '用時 ' + o.elapsed.toFixed(1) + ' 秒'; stats.racesWon++; }
        endAct(true, msg, pay2); return;
      }
      feed('檢查點 ' + o.cpi + '/' + o.cps.length);
    }
    a.text = o.rivals ? '依序通過檢查點，名次 ' + (1 + ahead) + '/' + (o.riv.length + 1) : '依序通過檢查點，盡快完賽';
    a.progress = '檢查點 ' + o.cpi + '/' + o.cps.length; a.timer = o.limit - o.elapsed; a.timerMode = 'left';
  }

  /* taxi / delivery / ambulance */
  function startJob(def) {
    var id = def.id, from = pPos(), pick = findRoadAt(110, 230, from); if (!pick) { feed('附近沒有可用的地點'); return false; }
    var o = { kind: 'job', stage: 'pickup', pick: pick, dest: null, ped: null, limit: 0, left: 0, base: 0, offFoot: 0, pickT: 120,
      cleanup: function () { if (o.ped && o.ped.alive) removePed(o.ped); o.ped = null; } };
    if (id === 'taxi' || id === 'ambulance') {
      var ped = spawnPed(pick.x + 2.5, pick.z + 2.5);
      if (ped) { ped.role = 'fare'; o.ped = ped; }
    }
    beginAct(def, o);
    actBanner(def.title, id === 'delivery' ? '前往取件點拿包裹' : id === 'ambulance' ? '前往現場接送傷患' : '前往接乘客', '#ffd23c');
    return true;
  }
  function updateJob(dt) {
    var o = ACT, a = o.pub, id = o.id, pp = pPos(), v = P().vehicle, who = id === 'delivery' ? '包裹' : id === 'ambulance' ? '傷患' : '乘客';
    if (o.stage === 'pickup') {
      o.pickT -= dt; a.timer = o.pickT; a.timerMode = 'left';
      setBeam('act', o.pick, 0xffd23c, 1); setActObj(o.pick.x, o.pick.z, '接' + who);
      if (o.ped) { if (!o.ped.alive) { endAct(false, who + '出事了'); return; } pinPed(o.ped, o.pick.x + 2.5, o.pick.z + 2.5, pp.x, pp.z); }
      a.text = '前往' + (id === 'delivery' ? '取件點' : '接' + who + '的地點'); a.progress = '';
      var dd = d2(pp.x, pp.z, o.pick.x, o.pick.z), slow = !v || Math.abs(v.speed || 0) < 9;
      if (o.pickT <= 0) { endAct(false, '來不及趕到'); return; }
      if (dd < (v ? 8 * 8 : 4 * 4) && slow) {
        if (o.ped) { removePed(o.ped); o.ped = null; }
        o.stage = 'drop';
        if (id === 'ambulance') {
          var best = null, bd = Infinity, far = null, fd = -1;
          for (var i = 0; i < V7.clinics.length; i++) { var cd = Math.sqrt(d2(V7.clinics[i].door.x, V7.clinics[i].door.z, pp.x, pp.z)); if (cd >= 120 && cd < bd) { bd = cd; best = V7.clinics[i].door; } if (cd > fd) { fd = cd; far = V7.clinics[i].door; } }
          o.dest = best || far || findRoadAt(250, 500, pp);
        } else o.dest = findRoadAt(260, 520, pp);
        if (!o.dest) { endAct(false, '找不到目的地'); return; }
        var dist = Math.sqrt(d2(o.dest.x, o.dest.z, pp.x, pp.z));
        o.limit = o.left = dist * 1.35 / 16 + 20;
        o.base = id === 'delivery' ? 150 + dist * 0.8 : id === 'ambulance' ? 250 + dist * 1.0 : 120 + dist * 0.6;
        actBanner('已' + (id === 'delivery' ? '取得包裹' : '接到' + who), '送往目的地：' + Math.round(dist) + ' 公尺', '#4be3a0');
      }
      return;
    }
    o.left -= dt; a.timer = o.left; a.timerMode = 'left';
    setBeam('act', o.dest, 0x4be3a0, 1.2); setActObj(o.dest.x, o.dest.z, id === 'ambulance' ? '送往診所' : '送達目的地');
    a.text = (id === 'delivery' ? '把包裹送到目的地' : id === 'ambulance' ? '把傷患送到診所' : '載乘客到目的地') + (v ? '' : '（請回到車上）');
    a.progress = '';
    if (!v) { o.offFoot += dt; if (o.offFoot > 25) { endAct(false, '你把' + who + '丟下了'); return; } } else o.offFoot = 0;
    if (v && v.dead) { endAct(false, '載具毀損'); return; }
    if (o.left <= 0) { endAct(false, '超過時限'); return; }
    if (d2(pp.x, pp.z, o.dest.x, o.dest.z) < 9 * 9) {
      var frac = clamp01(o.left / o.limit), tip = Math.round(o.base * 0.6 * frac / 5) * 5, tot = Math.round(o.base / 5) * 5 + tip;
      endAct(true, '小費 $' + tip, tot);
    }
  }

  /* vigilante / arena */
  function startFight(def) {
    var o, pp = pPos();
    if (def.id === 'vigilante') {
      var c = G.world && G.world.randomSidewalkPoint ? G.world.randomSidewalkPoint() : null, tries = 0;
      while (G.world && G.world.randomSidewalkPoint && (!c || Math.sqrt(d2(c.x, c.z, pp.x, pp.z)) < 60 || Math.sqrt(d2(c.x, c.z, pp.x, pp.z)) > 140) && tries++ < 40) c = G.world.randomSidewalkPoint();
      if (!c) c = { x: pp.x + 80, z: pp.z };
      o = { kind: 'fight', center: c, total: 0, left: 150, cleanup: function () { clearGang(); } };
      beginAct(def, o); spawnGang(6, c.x, c.z, 6); o.total = gang.length;
      if (!o.total) { endAct(false, '無法生成目標'); return false; }
      actBanner(def.title, '擊倒街頭歹徒 ×' + o.total, '#ff5a5a');
    } else {
      o = { kind: 'fight', center: { x: pp.x, z: pp.z }, wave: 0, waves: [4, 6, 8], pause: 2.5, total: 0, cleanup: function () { clearGang(); } };
      beginAct(def, o);
      actBanner(def.title, '撐過 3 波敵人', '#ff5a5a');
    }
    return true;
  }
  function updateFight(dt) {
    var o = ACT, a = o.pub, id = o.id, pp = pPos(), alive = gangAlive(), i, best = null, bd = Infinity;
    for (i = 0; i < gang.length; i++) if (gang[i].alive && pedPresent(gang[i])) { var dd = d2(pp.x, pp.z, gang[i].pos.x, gang[i].pos.z); if (dd < bd) { bd = dd; best = gang[i]; } }
    if (best) { setBeam('act', best.pos, 0xff4040, 0.8); setActObj(best.pos.x, best.pos.z, '目標'); } else { setBeam('act', null); setActObj(null); }
    if (id === 'vigilante') {
      o.left -= dt; a.timer = o.left; a.timerMode = 'left';
      var down = o.total - alive; a.progress = '擊倒 ' + down + '/' + o.total; a.text = '擊倒所有街頭歹徒';
      if (alive === 0) { endAct(true, '全部歹徒已被制伏', 1800 + Math.round(o.left) * 5); return; }
      if (o.left <= 0) endAct(false, '時間到');
    } else {
      a.timer = null;
      if (alive === 0) {
        if (o.wave >= o.waves.length) { endAct(true, '全數撐過', 4000); return; }
        o.pause -= dt;
        a.text = '第 ' + (o.wave + 1) + ' 波即將開始…'; a.progress = '第 ' + o.wave + '/' + o.waves.length + ' 波';
        if (o.pause <= 0) {
          if (o.wave > 0) { addMoney(400); feed('第 ' + o.wave + ' 波完成 +$400'); }
          var n = o.waves[o.wave]; o.wave++; o.pause = 3.5; clearGang();
          spawnGang(n, o.center.x, o.center.z, 24); o.total = gang.length;
          if (!o.total) { endAct(false, '無法生成敵人'); return; }
          actBanner('第 ' + o.wave + ' 波', '敵人 ×' + o.total, '#ff5a5a');
        }
      } else { a.text = '擊倒所有敵人'; a.progress = '第 ' + o.wave + '/' + o.waves.length + ' 波 · 剩餘 ' + alive; o.pause = 3.5; }
    }
  }
  function updateActivity(dt) {
    if (!ACT) { return; }
    if (run) { endAct(false, '主線任務開始'); return; }
    if (P().alive === false) return;
    if (ACT.kind === 'race') updateRace(dt); else if (ACT.kind === 'job') updateJob(dt); else if (ACT.kind === 'fight') updateFight(dt);
  }

  function v7Blips() {
    var b = [], i, pp = P().pos;
    for (i = 0; i < V7.clinics.length; i++) b.push({ x: V7.clinics[i].door.x, z: V7.clinics[i].door.z, type: 'shop', sub: 'clinic', color: '#39ff7a', label: '+', name: V7.clinics[i].name });
    for (i = 0; i < V7.shardList.length; i++) { var s = V7.shardList[i]; if (!V7.shards[s.id] && d2(pp.x, pp.z, s.x, s.z) < 90 * 90) b.push({ x: s.x, z: s.z, type: 'shard', color: '#35f4ff', label: '', name: '霓虹碎片' }); }
    return b;
  }
  function v7Init() {
    var p = P(); if (p.armor == null) p.armor = 0; p.maxArmor = MAX_ARMOR;
    patchDamage(); hookV7(); genShards(); stats.shards = shardCount();
    if (!V7.bounty || V7.bounty.day !== dayKey()) genBounty();
  }
  function v7Update(dt) {
    var p = P(); if (p.armor == null) p.armor = 0; p.maxArmor = MAX_ARMOR;
    if (!window.THREE || !G.scene) return;
    if (!V7.built) buildFixedPickups();
    buildClinics();
    updatePickups(dt); updateClinics(dt); updateShards(dt); updateStyle(dt); updateActivity(dt);
    V7.clinicT -= dt; if (V7.clinicT <= 0) { V7.clinicT = 1; updateBounty(); patchDamage(); }
    V7.hintT -= dt; if (V7.hintT <= 0) { V7.hintT = 1e9; feed('提示：按 ↑ 開手機，「活動」可開始賽車、載客、外送等玩法'); }
    var keys = (G.input && G.input.keys) || {}, st = S();
    var kx = !!keys.KeyX, kv = !!keys.KeyV;
    if (((kx && !V7.prevX) || (kv && !V7.prevV)) && !st.phoneOpen && !st.paused && !st.chatOpen && onFoot() && nearestDoor()) { if (kx && !V7.prevX) buyMedkit(); else buyArmor(); }
    V7.prevX = kx; V7.prevV = kv;
  }

  /* ------------------------------------------------------------------ module */
  var keyCPrev = false, worldCheckT = 0;
  function init() {
    var st = S();
    st.story = st.story || {};
    // share the same object so others can read Game.state.story.activeMission/lockSwitch
    for (var k in st.story) if (!(k in story)) story[k] = st.story[k];
    st.story = story; story.activeMission = null;
    st.stats = stats; st.blips = st.blips || []; st.interactPrompt = null; st.robbery = null; st.storyDialogue = null;
    buildShops(); buildHouses();
    hookEvents();
    load();
    v7Init();
  }
  function update(dt) {
    var st = S();
    if (st.story !== story) st.story = story;
    if (st.stats !== stats) st.stats = stats;
    worldCheckT -= dt;
    if (worldCheckT <= 0) { worldCheckT = 2; buildShops(); buildHouses(); }
    if (st.running === false) { st.interactPrompt = null; return; }
    if (!P() || !P().pos) return;
    updateStats(dt);
    updateClerks(dt);
    updateGang(dt);
    updateCrew();
    updateRobbery(dt);
    updateMission(dt);
    updateDialogue(dt);
    v7Update(dt);

    // story contact marker
    var cm = contactMarker();
    if (cm) {
      setBeam('contact', cm, cm.m.contact === 'jason' ? 0x4fa3ff : 0xff4fa3, 0.7);
      if (!ACT && onFoot() && now() > markerCooldown && d2(P().pos.x, P().pos.z, cm.x, cm.z) < CONTACT_R * CONTACT_R) {
        markerCooldown = now() + 3;
        if (!startMission(cm.m.id) && wanted() > 0) feed('先甩掉警察');
      }
    } else setBeam('contact', null);

    // fallback character switch detection for missions when Player has no characters yet
    var kc = !!(G.input && G.input.keys && G.input.keys.KeyC);
    if (kc && !keyCPrev && run && run.def.steps[run.step] && run.def.steps[run.step].type === 'switch' && !(G.player && G.player.characters)) run.data.switched = true;
    keyCPrev = kc;

    // interact key
    var g = !!(G.input && G.input.keys && G.input.keys.KeyG);
    if (g && !prevG && !st.phoneOpen && !st.paused) interact();
    prevG = g;
    st.interactPrompt = computePrompt();

    // ambient drama
    dramaT -= dt;
    if (dramaT <= 0) { dramaT = rand(90, 160); if (!run) { var dr = pick(DRAMA); post(dr[0], dr[1], 'drama'); } }
    if (st.storyBanner && now() > st.storyBanner.until) st.storyBanner = null;

    blipT -= dt; if (blipT <= 0) { blipT = 0.25; rebuildBlips(); }
  }

  G.story = {
    missions: MISSIONS, startMission: startMission, abortMission: abortMission, retry: retry,
    save: save, load: load, reset: reset, interact: interact, post: post,
    getContacts: getContacts, missionList: missionList,
    getActivities: getActivities, startActivity: startActivity, abortActivity: abortActivity, respawnPoint: respawnPoint,
    buyMedkit: buyMedkit, buyArmor: buyArmor, addArmor: addArmor, healPlayer: healPlayer,
    get clinics() { return V7.clinics; }, get pickups() { return V7.pickups; }, get shards() { return V7.shardList; },
    activity: function () { return ACT; },
    isActive: function () { return !!run; },
    get shops() { return shops; }, get safehouses() { return houses; }, get stats() { return stats; }, get progress() { return story; },
    get gang() { return gang; }
  };
  G.modules.story = { init: init, update: update };
})();
