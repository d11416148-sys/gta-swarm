/* cutscene.js - v8.2 Cinema: 劇情過場引擎（letterbox、運鏡、字幕、淡入淡出、跳過）＋預設腳本。
 * 全程序化、無外部資源。API 見 ARCHITECTURE.md「v8.2 ADDENDUM」。
 * 額外（相容擴充）：
 *  - ref 可為 {rel:ref, d, a, h}（以 ref 為中心的極座標，a 為相對玩家面向的弧度）或 {ref:ref, off:[x,y,z]}。
 *  - 'shop:<type|id>' 也是合法 ref。
 *  - shot.card={text,sub,t0,dur,kind:'title'|'cap'}：字卡；shot.shake：手持晃動量。
 *  - play(script, {id, phase, seen, instantSkip})：seen／instantSkip 為真時，按一次空白鍵／Enter 就跳過。
 *  - 拒絕播放（室內、死亡、連線中、設定關閉…）時 Promise 以 {refused:true, skipped:true, reason} resolve。
 */
(function () {
  'use strict';
  var G = window.Game;
  var V3 = null, Q4 = null;

  /* ------------------------------------------------------------------ 基本工具 */
  function S() { return G.state; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function easeFn(name, t) {
    t = clamp(t, 0, 1);
    if (name === 'linear') return t;
    if (name === 'in') return t * t * t;
    if (name === 'out') { var u = 1 - t; return 1 - u * u * u; }
    return t * t * t * (t * (t * 6 - 15) + 10); // inout (smootherstep)
  }
  function netOnline() { var n = G.state.net; return !!(n && n.status === 'online'); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  var SPEAKER_ZH = { Luna: '露娜', Jace: '傑斯', lucia: '露娜', jason: '傑斯', luna: '露娜', jace: '傑斯', Marisol: '瑪莉索', 'Big Teo': '大提歐', 'Gator Boy': '鱷魚幫小弟', Nadia: '娜迪雅', Clerk: '店員' };
  var SPEAKER_COL = { '露娜': '#ff77bd', '傑斯': '#62b0ff', '瑪莉索': '#3fe3c8', '大提歐': '#ffb04a', '鱷魚幫小弟': '#ff6a5a', '娜迪雅': '#c996ff', '店員': '#cfd8dc' };
  function zhName(sp) { return SPEAKER_ZH[sp] || sp || ''; }
  function charKey(sp) { var s = String(sp || '').toLowerCase(); if (s === 'luna' || s === 'lucia') return 'lucia'; if (s === 'jace' || s === 'jason') return 'jason'; return null; }
  function curChar() { var pl = G.player; return (pl && pl.current) || (S().player && S().player.character) || 'lucia'; }

  /* ------------------------------------------------------------------ DOM（只建一次，之後重複使用） */
  var D = null;
  var CSS = '' +
    '#cs-root{position:fixed;inset:0;z-index:20;pointer-events:none;display:none;overflow:hidden;font-family:"Microsoft JhengHei","PingFang TC","Noto Sans TC",Arial,sans-serif}' +
    '#cs-root.on{display:block}' +
    '#cs-root .bar{position:absolute;left:0;right:0;background:#000;height:max(9vh,calc((100vh - 100vw / 2.39) / 2));transition:none;will-change:transform}' +
    '#cs-top{top:0;transform:translateY(-100%)}#cs-bot{bottom:0;transform:translateY(100%)}' +
    '#cs-fade{position:absolute;inset:0;background:#000;opacity:0}' +
    '#cs-sub{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(max(9vh,(100vh - 100vw / 2.39) / 2) + 22px);max-width:min(78vw,980px);text-align:center;font-size:clamp(17px,2.3vw,28px);line-height:1.5;color:#fff;font-weight:600;text-shadow:0 2px 4px #000,0 0 12px rgba(0,0,0,.9);opacity:0;transition:opacity .2s;padding:6px 18px;border-radius:8px;background:rgba(0,0,0,.28)}' +
    '#cs-sub.on{opacity:1}#cs-sub b{margin-right:.5em;letter-spacing:.08em}' +
    '#cs-card{position:absolute;left:0;right:0;top:40%;text-align:center;color:#fff;opacity:0;transform:translateY(8px);transition:opacity .7s,transform 1.2s}' +
    '#cs-card.on{opacity:1;transform:none}' +
    '#cs-card .t{font-size:clamp(40px,9vw,120px);font-weight:900;letter-spacing:.35em;padding-left:.35em;text-shadow:0 0 30px rgba(255,79,163,.8),0 4px 0 #6b1b4f;color:#fff3d6}' +
    '#cs-card .s{margin-top:10px;font-size:clamp(14px,2vw,26px);letter-spacing:.5em;padding-left:.5em;color:#ffd27a;text-shadow:0 2px 6px #000}' +
    '#cs-card.cap{top:auto;bottom:calc(max(9vh,(100vh - 100vw / 2.39) / 2) + 90px);left:6vw;right:auto;text-align:left}' +
    '#cs-card.cap .t{font-size:clamp(20px,3vw,38px);letter-spacing:.2em;padding-left:0;text-shadow:0 2px 6px #000;color:#fff}' +
    '#cs-card.cap .s{font-size:clamp(12px,1.5vw,18px);letter-spacing:.25em;padding-left:0;margin-top:4px}' +
    '#cs-skip{position:absolute;right:2vw;bottom:calc(max(9vh,(100vh - 100vw / 2.39) / 2) / 2 - 14px);pointer-events:auto;cursor:pointer;color:#e8e8e8;font-size:clamp(12px,1.3vw,16px);letter-spacing:.1em;opacity:0;transition:opacity .4s;padding:6px 12px;border:1px solid rgba(255,255,255,.35);border-radius:6px;background:rgba(0,0,0,.35);user-select:none;-webkit-user-select:none;overflow:hidden}' +
    '#cs-skip.on{opacity:.75}#cs-skip.armed{opacity:1;border-color:#ffd23c;color:#ffd23c}' +
    '#cs-skip i{position:absolute;left:0;bottom:0;height:3px;width:0;background:#ffd23c}';

  function buildDom() {
    if (D) return;
    var st = document.createElement('style'); st.id = 'cs-style'; st.textContent = CSS; document.head.appendChild(st);
    var root = document.createElement('div'); root.id = 'cs-root';
    root.innerHTML = '<div id="cs-top" class="bar"></div><div id="cs-bot" class="bar"></div><div id="cs-fade"></div>' +
      '<div id="cs-sub"></div><div id="cs-card"><div class="t"></div><div class="s"></div></div>' +
      '<div id="cs-skip"><span></span><i></i></div>';
    document.body.appendChild(root);
    D = { root: root, top: root.querySelector('#cs-top'), bot: root.querySelector('#cs-bot'), fade: root.querySelector('#cs-fade'),
      sub: root.querySelector('#cs-sub'), card: root.querySelector('#cs-card'), ct: root.querySelector('#cs-card .t'), cs: root.querySelector('#cs-card .s'),
      skip: root.querySelector('#cs-skip'), skipTx: root.querySelector('#cs-skip span'), skipBar: root.querySelector('#cs-skip i') };
    var hh = document.createElement('style'); hh.id = 'cs-hide';
    hh.textContent = 'body.cs-on #ui-root{visibility:hidden!important}body.cs-on #game-canvas{cursor:none}';
    document.head.appendChild(hh);
    D.skip.addEventListener('click', function (e) { e.stopPropagation(); pressSkip(true); });
    D.skip.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  }

  /* ------------------------------------------------------------------ 狀態 */
  var cs = {
    playing: false, id: '', script: null, shots: null, si: 0, t: 0, phase: 'idle', phaseT: 0,
    resolve: null, instant: false, phi: 0, lineIdx: -1, lineT: 0, lineChars: 0, lineLen: 0, lineShown: -1,
    cardOn: false, cardUntil: 0, total: 0, armedUntil: 0, holdKey: null, holdT: 0, ctx: { contact: null },
    bars: 0, barsTo: 0, fadeA: 0, fadeTo: 0, fadeRate: 1, faceYaw: null, reason: ''
  };
  var blend = { on: false, t: 0, dur: 0.5, pos: null, quat: null, fov: 65, tp: null, tq: null };
  var T = {};              // 暫存向量
  var actors = [];         // 替身角色
  var heldSwallow = {};    // 跳過鍵按住時，過場結束後不要洩漏給遊戲

  /* ------------------------------------------------------------------ ref 解析 */
  function houseOf(a) {
    var hs = (G.world && G.world.safehouses) || [], i;
    for (i = 0; i < hs.length; i++) if (hs[i].id === a) return hs[i];
    for (i = 0; i < hs.length; i++) if (hs[i].owner === a) return hs[i];
    return null;
  }
  function nearestHouse() {
    var hs = (G.world && G.world.safehouses) || [], p = S().player.pos, best = null, bd = 1e12;
    for (var i = 0; i < hs.length; i++) { var dx = hs[i].door.x - p.x, dz = hs[i].door.z - p.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = hs[i]; } }
    return best;
  }
  function gY(x, z) { var w = G.world; return (w && w.groundHeight) ? (w.groundHeight(x, z) || 0) : 0; }
  function playerYaw() { var p = S().player; return p.vehicle ? (p.vehicle.yaw || 0) : (p.yaw || 0); }
  function refIsPlayerish(r) { return r == null || r === 'player' || r === 'vehicle' || r === 'contact'; }
  // 解析 ref 為 out(Vector3)。raw=true：地面高度（不加視線高度）。
  function resolveRef(ref, out, raw, depth) {
    var st = S(), p = st.player, w = G.world, i, k, a;
    depth = depth || 0;
    if (ref == null) ref = 'player';
    if (typeof ref === 'string') {
      i = ref.indexOf(':'); k = i < 0 ? ref : ref.slice(0, i); a = i < 0 ? '' : ref.slice(i + 1);
      var found = null, y = 0;
      if (k === 'contact') {
        var h = (cs.ctx.contact && houseOf(cs.ctx.contact)) || nearestHouse();
        if (h) { found = h.door; y = 1.4; }
      } else if (k === 'vehicle') {
        var v = p.vehicle;
        if (!v) { var vs = st.vehicles || [], bd = 6400; for (var q = 0; q < vs.length; q++) { var vv = vs[q]; if (!vv || !vv.pos || vv.dead) continue; var dx = vv.pos.x - p.pos.x, dz = vv.pos.z - p.pos.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; v = vv; } } }
        if (v && v.pos) { found = v.pos; y = 1.0; }
      } else if (k === 'house') {
        var hh = houseOf(a); if (hh) { found = hh.door; y = 2.5; }
      } else if (k === 'zone') {
        var zs = (w && w.zones) || [];
        for (i = 0; i < zs.length; i++) if (zs[i].id === a || zs[i].type === a) { found = { x: (zs[i].minX + zs[i].maxX) / 2, z: (zs[i].minZ + zs[i].maxZ) / 2 }; y = 3; break; }
      } else if (k === 'shop') {
        var ss = (w && w.shops) || [];
        for (i = 0; i < ss.length; i++) if (ss[i].id === a || ss[i].type === a) { found = ss[i].door; y = 2.2; break; }
      }
      if (found) { out.set(found.x, (found.y != null ? found.y : gY(found.x, found.z)) + (raw ? 0 : y), found.z); return out; }
      out.copy(p.pos); if (!raw) out.y += p.vehicle ? 0.9 : 1.45; return out;
    }
    if (Array.isArray(ref)) { out.set(ref[0] || 0, ref[1] || 0, ref[2] || 0); return out; }
    if (typeof ref === 'object') {
      if (ref.rel !== undefined && depth < 3) {
        resolveRef(ref.rel, out, true, depth + 1);
        var yaw = (refIsPlayerish(ref.rel) ? playerYaw() : 0) + (ref.a || 0) + cs.phi;
        var d2 = ref.d || 3;
        out.x += Math.sin(yaw) * d2; out.z += Math.cos(yaw) * d2; out.y += (ref.h != null ? ref.h : 1.6);
        return out;
      }
      if (ref.ref !== undefined && depth < 3) {
        resolveRef(ref.ref, out, raw, depth + 1);
        if (ref.off) { out.x += ref.off[0] || 0; out.y += ref.off[1] || 0; out.z += ref.off[2] || 0; }
        return out;
      }
      if (typeof ref.x === 'number') { out.set(ref.x, ref.y != null ? ref.y : gY(ref.x, ref.z) + (raw ? 0 : 3), ref.z || 0); return out; }
    }
    out.copy(p.pos); if (!raw) out.y += 1.45; return out;
  }

  /* ------------------------------------------------------------------ 鏡頭防穿牆 */
  // 回傳線段 (a→b) 被碰撞盒擋住前的長度比例 0..1
  function clearFrac(a, b) {
    var w = G.world, cs_ = w && w.colliders; if (!cs_) return 1;
    var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, best = 1;
    var loX = Math.min(a.x, b.x), hiX = Math.max(a.x, b.x), loZ = Math.min(a.z, b.z), hiZ = Math.max(a.z, b.z);
    for (var i = 0; i < cs_.length; i++) {
      var c = cs_[i];
      if (c.maxX < loX || c.minX > hiX || c.maxZ < loZ || c.minZ > hiZ) continue;
      var h = (typeof c.h === 'number') ? c.h : 99;
      var t0 = 0, t1 = best;
      // x
      if (Math.abs(dx) < 1e-9) { if (a.x < c.minX || a.x > c.maxX) continue; }
      else { var ta = (c.minX - a.x) / dx, tb = (c.maxX - a.x) / dx; if (ta > tb) { var tmp = ta; ta = tb; tb = tmp; } if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) continue; }
      if (Math.abs(dz) < 1e-9) { if (a.z < c.minZ || a.z > c.maxZ) continue; }
      else { var tc = (c.minZ - a.z) / dz, td = (c.maxZ - a.z) / dz; if (tc > td) { var t2 = tc; tc = td; td = t2; } if (tc > t0) t0 = tc; if (td < t1) t1 = td; if (t0 > t1) continue; }
      if (Math.abs(dy) < 1e-9) { if (a.y < 0 || a.y > h) continue; }
      else { var te = (0 - a.y) / dy, tf = (h - a.y) / dy; if (te > tf) { var t3 = te; te = tf; tf = t3; } if (te > t0) t0 = te; if (tf < t1) t1 = tf; if (t0 > t1) continue; }
      if (t0 < best && t0 >= 0) best = t0;
      else if (t0 < 0 && t1 > 0) best = 0; // 起點在盒內
    }
    return best;
  }
  function clipPos(look, pos) {
    var dx = pos.x - look.x, dy = pos.y - look.y, dz = pos.z - look.z, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 0.5 || len > 80) return;
    var f = clearFrac(look, pos);
    if (f < 1) { var nl = Math.max(0.9, len * f - 0.35), s = nl / len; pos.set(look.x + dx * s, look.y + dy * s, look.z + dz * s); }
  }

  /* ------------------------------------------------------------------ 鏡頭計算 */
  function playerLike(r) { return refIsPlayerish(r); }
  function computeCam(sh, tt, pos, look, o) {
    var c = sh.cam || {}, u = clamp(tt / sh.dur, 0, 1);
    if (c.orbit) {
      var ob = c.orbit;
      resolveRef(ob.target, T.a, true); resolveRef(ob.target, look, false);
      var ang = (ob.startAngle || 0) + (ob.speed || 0) * tt + (playerLike(ob.target) ? playerYaw() : 0) + cs.phi;
      var r = ob.radius || 3;
      pos.set(T.a.x + Math.sin(ang) * r, T.a.y + (ob.height != null ? ob.height : 2), T.a.z + Math.cos(ang) * r);
      if (ob.lookY) look.y += ob.lookY;
      if (actors.length && ob.twoShot && playerLike(ob.target)) { var ax = 0, az = 0; for (var q = 0; q < actors.length; q++) { ax += actors[q].position.x; az += actors[q].position.z; } look.x = (look.x * 1 + ax / actors.length) / 2; look.z = (look.z + az / actors.length) / 2; }
      o.fov = ob.fov || 50;
    } else {
      var f = c.from || { pos: 'player', look: 'player' }, t = c.to || f, e = easeFn(c.ease || 'inout', u);
      resolveRef(f.pos, T.a, false); resolveRef(t.pos, T.b, false);
      pos.set(lerp(T.a.x, T.b.x, e), lerp(T.a.y, T.b.y, e), lerp(T.a.z, T.b.z, e));
      resolveRef(f.look !== undefined ? f.look : 'player', T.a, false); resolveRef(t.look !== undefined ? t.look : (f.look !== undefined ? f.look : 'player'), T.b, false);
      look.set(lerp(T.a.x, T.b.x, e), lerp(T.a.y, T.b.y, e), lerp(T.a.z, T.b.z, e));
      o.fov = lerp(f.fov || 50, (t.fov || f.fov || 50), e);
    }
  }
  // 為鏡頭挑一個不被牆擋住的環繞偏角 phi
  var PHIS = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65, 2.3, -2.3, Math.PI];
  function pickPhi(sh) {
    var best = 0, bs = -1, o = { fov: 50 }, k, s, samples = [0, 0.5, 1];
    for (k = 0; k < PHIS.length; k++) {
      cs.phi = PHIS[k];
      var worst = 1;
      for (s = 0; s < samples.length; s++) { computeCam(sh, samples[s] * sh.dur, T.p, T.l, o); var f = clearFrac(T.l, T.p); if (f < worst) worst = f; }
      var score = worst - Math.abs(PHIS[k]) * 0.02;
      if (worst >= 0.98) { best = PHIS[k]; bs = 1; break; }
      if (score > bs) { bs = score; best = PHIS[k]; }
    }
    cs.phi = best;
  }

  /* ------------------------------------------------------------------ 替身角色（程序化小人，只在過場存在） */
  var AG = null, AM = {};
  function amat(c) { return AM[c] || (AM[c] = new THREE.MeshLambertMaterial({ color: c })); }
  function agm() {
    if (AG) return AG;
    AG = { head: new THREE.SphereGeometry(0.115, 10, 8), hair: new THREE.SphereGeometry(0.125, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), torso: new THREE.BoxGeometry(0.42, 0.6, 0.24),
      arm: new THREE.BoxGeometry(0.11, 0.58, 0.11), leg: new THREE.BoxGeometry(0.17, 0.82, 0.17), shoe: new THREE.BoxGeometry(0.18, 0.09, 0.28) };
    return AG;
  }
  var NPC_LOOK = { 'Marisol': { skin: 0xc58c6a, hair: 0x1a1a22, top: 0x16a89a, bottom: 0x222a35, shoe: 0xf2f2f2 }, 'Big Teo': { skin: 0xb98a6a, hair: 0x2a1f16, top: 0xd9892b, bottom: 0x3a4a3a, shoe: 0x333333 },
    'Nadia': { skin: 0xe0b896, hair: 0x6a2a8a, top: 0x8a52c8, bottom: 0x20202a, shoe: 0x111111 }, 'Gator Boy': { skin: 0xc79a78, hair: 0x111111, top: 0xb23a30, bottom: 0x2b2b2b, shoe: 0x222222 } };
  function buildActor(sp) {
    var L = null, ck = charKey(sp);
    if (ck && G.player && G.player.getLook) { try { L = G.player.getLook(ck); } catch (e) { L = null; } }
    if (!L) L = NPC_LOOK[sp] || { skin: 0xd9a98a, hair: 0x333333, top: 0x777777, bottom: 0x333344, shoe: 0x222222 };
    var g = agm(), root = new THREE.Group(), m;
    function add(geo, col, x, y, z) { m = new THREE.Mesh(geo, amat(col)); m.position.set(x, y, z); root.add(m); return m; }
    add(g.leg, L.bottom, -0.1, 0.45, 0); add(g.leg, L.bottom, 0.1, 0.45, 0);
    add(g.shoe, L.shoe, -0.1, 0.045, 0.04); add(g.shoe, L.shoe, 0.1, 0.045, 0.04);
    add(g.torso, L.top, 0, 1.12, 0);
    add(g.arm, L.top, -0.27, 1.12, 0); add(g.arm, L.skin, 0.27, 1.12, 0).rotation.z = 0;
    add(g.head, L.skin, 0, 1.58, 0); add(g.hair, L.hair, 0, 1.6, -0.005);
    root.userData.sp = sp; root.userData.ph = Math.random() * 6;
    return root;
  }
  function clearActors() {
    for (var i = 0; i < actors.length; i++) { if (actors[i].parent) actors[i].parent.remove(actors[i]); }
    actors.length = 0;
  }
  function spawnActors(speakers) {
    clearActors();
    var p = S().player; if (!p || p.vehicle || !G.scene) return;
    var cur = curChar(), list = [], i, n = 0;
    for (i = 0; i < speakers.length; i++) { var sp = speakers[i]; if (charKey(sp) === cur || list.indexOf(sp) >= 0 || sp === 'Clerk') continue; list.push(sp); }
    var base = [1.2, -1.2, 2.6];
    for (i = 0; i < list.length && n < 3; i++) {
      var placed = false;
      for (var j = 0; j < 6 && !placed; j++) {
        var ang = playerYaw() + base[n] + (j % 2 ? 1 : -1) * Math.floor((j + 1) / 2) * 0.5, x = p.pos.x + Math.sin(ang) * 1.6, z = p.pos.z + Math.cos(ang) * 1.6;
        if (G.world && G.world.collide && G.world.collide(x, z, 0.4)) continue;
        if (G.world && G.world.isWater && G.world.isWater(x, z)) continue;
        var a = buildActor(list[i]); a.position.set(x, gY(x, z), z); a.rotation.y = Math.atan2(p.pos.x - x, p.pos.z - z);
        G.scene.add(a); actors.push(a); placed = true; n++;
      }
    }
  }

  /* ------------------------------------------------------------------ 腳本正規化 */
  function lineDur(l) { if (l[2] > 0) return l[2]; return Math.max(2.4, 1.1 + String(l[1] || '').length * 0.11); }
  function prepare(script) {
    var shots = [], total = 0, speakers = [];
    var src = script.shots || [];
    for (var i = 0; i < src.length; i++) {
      var s = src[i], sh = { cam: s.cam || {}, lines: [], fade: s.fade || 'none', focus: s.focus || null, card: s.card || null, shake: s.shake, dur: s.dur || 3 };
      var lt = 0, ls = s.lines || [];
      for (var j = 0; j < ls.length; j++) {
        if (!ls[j]) continue;
        var ld = lineDur(ls[j]);
        sh.lines.push({ sp: ls[j][0], name: zhName(ls[j][0]), tx: String(ls[j][1] == null ? '' : ls[j][1]), t0: lt, dur: ld });
        lt += ld; if (speakers.indexOf(ls[j][0]) < 0) speakers.push(ls[j][0]);
      }
      sh.dur = Math.max(sh.dur, lt + (lt > 0 ? 0.3 : 0));
      shots.push(sh); total += sh.dur;
    }
    return { shots: shots, total: total, speakers: speakers };
  }

  /* ------------------------------------------------------------------ 播放控制 */
  function refuseReason() {
    var st = S();
    if (!G.camera || !D) return 'nocam';
    if (!st.running) return 'notrunning';
    if (st.paused) return 'paused';
    if (st.interior) return 'interior';
    if (netOnline()) return 'online';
    if (G.settings && G.settings.cutscenes === false) return 'disabled';
    if (st.player.alive === false) return 'dead';
    if (st.phoneOpen) return 'phone';
    if (cs.playing) return 'busy';
    return null;
  }
  function play(script, opts) {
    opts = opts || {};
    var why = (!script || !script.shots || !script.shots.length) ? 'noscript' : refuseReason();
    if (why) return Promise.resolve({ refused: true, skipped: true, reason: why, id: (script && script.id) || opts.id });
    var pr = new Promise(function (res) { cs.resolve = res; });
    var pre = prepare(script);
    cs.script = script; cs.shots = pre.shots; cs.total = pre.total; cs.id = script.id || opts.id || 'cutscene';
    cs.contact = script.contact || null; cs.ctx.contact = script.contact || null;
    cs.instant = !!(opts.seen || opts.instantSkip);
    cs.skippable = script.skippable !== false;
    cs.si = -1; cs.t = 0; cs.phase = 'in'; cs.phaseT = 0; cs.playing = true; cs.phi = 0; cs.faceYaw = null; cs.armedUntil = 0; cs.holdKey = null; cs.holdT = 0; cs.reason = '';
    cs.barsTo = 1; cs.fadeA = 0; cs.fadeTo = 1; cs.fadeRate = 1 / 0.4; cs.cardOn = false;
    blend.on = false;
    var st = S();
    st.cutscene = true; st.cutsceneId = cs.id; st.timeScale = 1;
    if (G.input) { G.input.keys = {}; G.input.mouseDown = false; G.input.rightDown = false; G.input.mouseDX = 0; G.input.mouseDY = 0; }
    document.body.classList.add('cs-on'); D.root.classList.add('on');
    D.skip.classList.remove('armed'); D.skip.classList.remove('on'); D.skipBar.style.width = '0';
    D.skipTx.textContent = cs.skippable ? (cs.instant ? '按 空白鍵 跳過' : '按兩次 空白鍵 跳過') : '';
    D.sub.classList.remove('on'); D.card.classList.remove('on');
    spawnActors(pre.speakers);
    if (G.emit) G.emit('cutsceneStart', { id: cs.id });
    return pr;
  }
  function startShot(i) {
    cs.si = i; cs.t = 0; cs.lineIdx = -1; cs.lineShown = -1; cs.cardOn = false;
    var sh = cs.shots[i];
    cs.phi = 0; pickPhi(sh);
    if (i === 0 ? sh.fade !== 'none' || true : sh.fade === 'in') {
      if (i === 0 || sh.fade === 'in') { cs.fadeA = 1; cs.fadeTo = 0; cs.fadeRate = 1 / 0.7; }
    }
    if (sh.fade === 'none' && i > 0) { /* 硬切 */ }
    D.sub.classList.remove('on');
    D.card.classList.remove('on');
  }
  function finish(skipped, reason) {
    if (!cs.playing) return;
    var cam = G.camera, st = S();
    cs.playing = false; cs.phase = 'closing'; cs.phaseT = 0;
    st.cutscene = false; st.cutsceneId = null;
    if (cam) { blend.pos.copy(cam.position); blend.quat.copy(cam.quaternion); blend.fov = cam.fov; blend.t = 0; blend.on = true; }
    cs.barsTo = 0; cs.fadeTo = 0; cs.fadeRate = 1 / 0.5;
    document.body.classList.remove('cs-on');
    D.sub.classList.remove('on'); D.card.classList.remove('on'); D.skip.classList.remove('on'); D.skip.classList.remove('armed');
    clearActors();
    var pm = G.player && G.player.mesh; if (pm && pm.rotation && !st.player.vehicle) pm.rotation.y = st.player.yaw || 0;
    var res = cs.resolve, id = cs.id; cs.resolve = null; cs.script = null; cs.shots = null;
    if (G.emit) G.emit('cutsceneEnd', { id: id, skipped: !!skipped });
    if (res) res({ skipped: !!skipped, aborted: reason === 'aborted', id: id });
  }
  function skip() { if (cs.playing) finish(true); return cs.playing; }
  // 玩家按鍵／點擊跳過鈕：直接跳過（instant）或需二次確認
  function pressSkip(isClick) {
    if (!cs.playing || !cs.skippable) return;
    var now = performance.now();
    if (cs.instant || now < cs.armedUntil) { finish(true); return; }
    cs.armedUntil = now + 2500;
    D.skip.classList.add('armed');
    D.skipTx.textContent = isClick ? '再點一次 確認跳過' : '再按一次 或按住 跳過';
  }

  /* ------------------------------------------------------------------ 每格更新 */
  function setBars(dt) {
    cs.bars += (cs.barsTo - cs.bars) * Math.min(1, dt * 6);
    if (Math.abs(cs.barsTo - cs.bars) < 0.002) cs.bars = cs.barsTo;
    var y = (1 - cs.bars) * 100;
    D.top.style.transform = 'translateY(' + (-y).toFixed(2) + '%)'; D.bot.style.transform = 'translateY(' + y.toFixed(2) + '%)';
  }
  function setFade(dt) {
    if (cs.fadeA < cs.fadeTo) cs.fadeA = Math.min(cs.fadeTo, cs.fadeA + dt * cs.fadeRate);
    else if (cs.fadeA > cs.fadeTo) cs.fadeA = Math.max(cs.fadeTo, cs.fadeA - dt * cs.fadeRate);
    D.fade.style.opacity = cs.fadeA.toFixed(3);
  }
  function applyCam(sh, tt, dt) {
    var cam = G.camera, o = { fov: 50 };
    computeCam(sh, tt, T.p, T.l, o);
    clipPos(T.l, T.p);
    var gy = gY(T.p.x, T.p.z) + 0.45; if (T.p.y < gy) T.p.y = gy;
    var sk = sh.shake != null ? sh.shake : (sh.cam && sh.cam.orbit ? 0.012 : 0.006);
    if (sk) { T.p.x += (Math.sin(tt * 1.7) + Math.sin(tt * 2.9 + 1)) * sk; T.p.y += Math.sin(tt * 2.3 + 2) * sk; T.p.z += (Math.sin(tt * 1.3 + 4) + Math.sin(tt * 3.1)) * sk; }
    cam.position.copy(T.p); cam.lookAt(T.l);
    if (Math.abs(cam.fov - o.fov) > 0.01) { cam.fov = o.fov; cam.updateProjectionMatrix(); }
  }
  function facePlayer(sh, dt) {
    var pm = G.player && G.player.mesh, p = S().player;
    if (!pm || !pm.rotation || p.vehicle) return;
    var f = charKey(sh.focus);
    if (!f || f !== curChar()) return;
    var cam = G.camera, want = Math.atan2(cam.position.x - p.pos.x, cam.position.z - p.pos.z);
    if (cs.faceYaw == null) cs.faceYaw = pm.rotation.y;
    var d = want - cs.faceYaw; while (d > Math.PI) d -= 6.2832; while (d < -Math.PI) d += 6.2832;
    cs.faceYaw += d * Math.min(1, dt * 2.2); pm.rotation.y = cs.faceYaw;
  }
  function updateLines(sh) {
    var li = -1, i;
    for (i = 0; i < sh.lines.length; i++) if (cs.t >= sh.lines[i].t0 && cs.t < sh.lines[i].t0 + sh.lines[i].dur) { li = i; break; }
    if (li < 0) { if (cs.lineShown !== -2) { cs.lineShown = -2; D.sub.classList.remove('on'); } return; }
    var l = sh.lines[li], local = cs.t - l.t0, n = Math.min(l.tx.length, Math.floor(local / Math.min(1.4, Math.max(0.3, l.tx.length * 0.035)) * l.tx.length + 1));
    var key = li * 1000 + n;
    if (key === cs.lineShown) return;
    cs.lineShown = key;
    var col = SPEAKER_COL[l.name] || '#ffd14f';
    D.sub.innerHTML = (l.name ? '<b style="color:' + col + '">' + esc(l.name) + '</b>' : '') + esc(l.tx.slice(0, n));
    D.sub.classList.add('on');
  }
  function updateCard(sh) {
    var c = sh.card; if (!c) return;
    var t0 = c.t0 || 0.4, dur = c.dur || Math.max(2, sh.dur - t0 - 0.4), on = cs.t >= t0 && cs.t < t0 + dur;
    if (on && !cs.cardOn) {
      D.ct.textContent = c.text || ''; D.cs.textContent = c.sub || ''; D.card.className = (c.kind === 'cap' ? 'cap ' : '') + 'on'; cs.cardOn = true;
    } else if (!on && cs.cardOn) { D.card.classList.remove('on'); cs.cardOn = false; }
  }
  function update(dt, g) {
    if (!D) return;
    var rdt = Math.min(0.05, dt);
    setBars(rdt); setFade(rdt);
    if (!cs.playing) { if (cs.phase === 'closing') { cs.phaseT += rdt; if (cs.phaseT > 0.6 && cs.bars === 0 && cs.fadeA === 0) { cs.phase = 'idle'; D.root.classList.remove('on'); } } return; }
    var st = S(), p = st.player;
    // 中止條件
    if (p.alive === false || netOnline() || st.interior) { finish(true, 'aborted'); return; }
    // 按住跳過
    if (cs.holdKey && cs.skippable) {
      cs.holdT += rdt; D.skipBar.style.width = Math.min(100, cs.holdT / 0.9 * 100).toFixed(0) + '%';
      if (cs.holdT >= 0.9) { finish(true); return; }
    } else if (cs.holdT > 0) { cs.holdT = 0; D.skipBar.style.width = '0'; }
    if (cs.armedUntil && performance.now() > cs.armedUntil) { cs.armedUntil = 0; D.skip.classList.remove('armed'); D.skipTx.textContent = cs.instant ? '按 空白鍵 跳過' : '按兩次 空白鍵 跳過'; }
    cs.phaseT += rdt;
    if (cs.phase === 'in') {
      if (cs.fadeA >= 0.999 || cs.phaseT > 0.6) { cs.phase = 'shot'; startShot(0); }
      return;
    }
    var sh = cs.shots[cs.si];
    cs.t += rdt;
    if (cs.phaseT > 0.9 && cs.skippable) D.skip.classList.add('on');
    applyCam(sh, cs.t, rdt);
    facePlayer(sh, rdt);
    updateLines(sh); updateCard(sh);
    for (var i = 0; i < actors.length; i++) { var a = actors[i]; a.position.y = gY(a.position.x, a.position.z) + Math.sin(cs.t * 1.8 + a.userData.ph) * 0.006; }
    // 淡出
    var last = cs.si === cs.shots.length - 1;
    if (sh.fade === 'out' || (last && sh.fade !== 'none')) { if (cs.t > sh.dur - 0.8) { cs.fadeTo = 1; cs.fadeRate = 1 / 0.7; } }
    if (cs.t >= sh.dur) {
      if (last) finish(false); else startShot(cs.si + 1);
    }
  }
  // main.js 在所有模組更新之後呼叫：結束後把鏡頭平滑補間回遊戲鏡頭
  function late(dt) {
    if (!blend.on || !G.camera) return;
    var cam = G.camera;
    blend.t += Math.min(0.05, dt || 0.016);
    var e = easeFn('inout', blend.t / blend.dur);
    blend.tp.copy(cam.position); blend.tq.copy(cam.quaternion);
    var gf = cam.fov;
    cam.position.lerpVectors(blend.pos, blend.tp, e);
    cam.quaternion.copy(blend.quat).slerp(blend.tq, e);
    cam.fov = lerp(blend.fov, gf, e); cam.updateProjectionMatrix();
    if (blend.t >= blend.dur) { blend.on = false; cam.fov = gf; cam.updateProjectionMatrix(); }
  }

  /* ------------------------------------------------------------------ 按鍵攔截（在 window 擷取階段，早於 ui.js / main.js） */
  window.addEventListener('keydown', function (e) {
    var code = e.code, isSkipKey = code === 'Space' || code === 'Enter' || code === 'NumpadEnter';
    if (cs.playing || (S().cutscene)) {
      if (isSkipKey) {
        e.preventDefault(); heldSwallow[code] = true;
        if (!e.repeat) { cs.holdKey = code; pressSkip(false); }
      } else if (/^F\d+$/.test(code) || e.ctrlKey || e.metaKey || e.altKey) { return; }
      e.stopImmediatePropagation();
      if (code === 'Escape' || code === 'KeyP' || code === 'Tab') e.preventDefault();
      return;
    }
    if (heldSwallow[code] && e.repeat) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  window.addEventListener('keyup', function (e) {
    if (heldSwallow[e.code]) { heldSwallow[e.code] = false; }
    if (cs.holdKey === e.code) cs.holdKey = null;
  }, true);
  // 過場中禁止點擊遊戲畫面（避免觸發射擊／手機等）；跳過鈕自己處理
  window.addEventListener('mousedown', function (e) {
    if (!cs.playing) return;
    if (e.target && e.target.closest && e.target.closest('#cs-skip')) return;
    e.stopImmediatePropagation();
  }, true);

  /* ------------------------------------------------------------------ 預設腳本 */
  var MZONE = { fresh_start: ['house:lucia_apartment', 45, 28], corner_store: ['shop:convenience', 45, 28], marina_run: ['zone:marina', 140, 80], swamp_deal: ['zone:swamp', 130, 75],
    get_the_bike: ['zone:downtown', 160, 95], inside_job: ['zone:downtown', 120, 85], big_score: ['zone:port', 140, 80], finale: ['zone:vice_beach', 140, 80] };
  function missionLines(id, phase) {
    var ms = G.story && G.story.missions; if (!ms) return null;
    for (var i = 0; i < ms.length; i++) if (ms[i].id === id) return ms[i][phase] || null;
    return null;
  }
  function missionDef(id) { var ms = G.story && G.story.missions; if (!ms) return null; for (var i = 0; i < ms.length; i++) if (ms[i].id === id) return ms[i]; return null; }
  function distribute(lines, n) {
    var out = []; for (var i = 0; i < n; i++) out.push([]);
    if (!lines) return out;
    for (var j = 0; j < lines.length; j++) out[Math.min(j, n - 1)].push(lines[j]);
    return out;
  }
  function inVeh() { return !!(S().player && S().player.vehicle); }

  function introScript(id, lines, contact) {
    var z = MZONE[id] || ['zone:downtown', 150, 90], veh = inVeh(), far = veh ? 1.5 : 1, L = distribute(lines, 3);
    var around = id === 'marina_run' ? 0.5 : 0.9;
    return { id: id + ':intro', skippable: true, contact: contact, shots: [
      { dur: 4, fade: 'in', focus: null, lines: L[0], cam: { from: { pos: { rel: z[0], d: z[1], a: around, h: z[2] }, look: z[0], fov: 55 }, to: { pos: { rel: z[0], d: z[1] * 0.62, a: around + 0.6, h: z[2] * 0.6 }, look: z[0], fov: 48 }, ease: 'inout' } },
      { dur: 3.4, focus: curChar(), lines: L[1], cam: { orbit: { target: 'player', radius: veh ? 7 : 3.6, height: veh ? 2.2 : 1.5, startAngle: -0.1, speed: 0.06, fov: veh ? 46 : 40, lookY: -0.05, twoShot: true } } },
      { dur: 3.4, focus: null, lines: L[2], cam: { from: { pos: { rel: 'player', d: 3.2 * far, a: 0.7, h: 1.5 }, look: 'player', fov: 46 }, to: { pos: { rel: 'player', d: 12 * far, a: 1.0, h: 9 * far }, look: 'player', fov: 52 }, ease: 'inout' } }
    ] };
  }
  function outroScript(id, lines, contact) {
    var veh = inVeh(), far = veh ? 1.6 : 1, L = distribute(lines, 2);
    var fin = id === 'finale';
    var shots = [
      { dur: 3.4, fade: 'in', focus: curChar(), lines: L[0], cam: { orbit: { target: 'player', radius: veh ? 8 : 3, height: veh ? 2.4 : 1.5, startAngle: -0.3, speed: -0.12, fov: veh ? 46 : 40, lookY: -0.05 } } },
      { dur: 4, focus: null, lines: L[1], cam: { from: { pos: { rel: 'player', d: 5 * far, a: -0.7, h: 2.2 }, look: 'player', fov: 50 }, to: { pos: { rel: 'player', d: 26 * far, a: -1.1, h: 24 * far }, look: 'player', fov: 56 }, ease: 'inout' } }
    ];
    if (fin) {
      shots[1].dur = 5;
      shots.push({ dur: 6, fade: 'out', focus: null, lines: [], card: { text: '索拉拉日出', sub: '— 全 劇 終 —', t0: 1.0, dur: 4.2, kind: 'title' },
        cam: { from: { pos: { rel: 'player', d: 60, a: -1.1, h: 55 }, look: 'player', fov: 56 }, to: { pos: { rel: 'player', d: 130, a: -1.6, h: 110 }, look: 'player', fov: 50 }, ease: 'inout' } });
    } else shots[1].fade = 'out';
    return { id: id + ':outro', skippable: true, contact: contact, shots: shots };
  }
  function openingScript() {
    return { id: 'opening:intro', skippable: true, contact: 'lucia', shots: [
      { dur: 5.5, fade: 'in', focus: null, card: { text: '索拉拉', sub: 'SOLARA', t0: 1.2, dur: 4, kind: 'title' },
        cam: { from: { pos: [470, 120, -150], look: [250, 30, 20], fov: 60 }, to: { pos: [400, 70, -60], look: [260, 30, 20], fov: 50 }, ease: 'inout' } },
      { dur: 4.2, focus: null, card: { text: '六個月後', sub: '霓虹灣 · 海灘大道', t0: 0.5, dur: 3, kind: 'cap' },
        cam: { orbit: { target: 'zone:vice_beach', radius: 120, height: 55, startAngle: 2.2, speed: 0.1, fov: 55, lookY: -4 } } },
      { dur: 3.2, focus: null, cam: { from: { pos: { rel: 'player', d: 14, a: 2.4, h: 11 }, look: 'player', fov: 55 }, to: { pos: { rel: 'player', d: 5, a: 0.9, h: 2.0 }, look: 'player', fov: 44 }, ease: 'inout' } },
      { dur: 3.4, focus: 'lucia', cam: { orbit: { target: 'player', radius: 2.6, height: 1.55, startAngle: 0.1, speed: -0.1, fov: 36, lookY: -0.05 } } }
    ] };
  }
  function finaleScript(lines) { return outroScript('finale', lines, 'jason'); }

  function forMission(id, phase, lines) {
    phase = phase || 'intro';
    if (id === 'opening') return phase === 'intro' ? openingScript() : null;
    var m = missionDef(id);
    if (!m && !MZONE[id]) return null;
    if (!(lines && lines.length)) lines = missionLines(id, phase) || [];
    var contact = (m && m.contact) || 'lucia';
    if (phase === 'intro') return introScript(id, lines, contact);
    if (phase === 'outro') return id === 'finale' ? finaleScript(lines) : outroScript(id, lines, contact);
    return null;
  }

  /* ------------------------------------------------------------------ 註冊 */
  G.cutscene = {
    play: play, isPlaying: function () { return cs.playing; }, skip: skip, forMission: forMission, late: late,
    debug: function () { return { si: cs.si, t: cs.t, phase: cs.phase, shots: cs.shots && cs.shots.map(function (x) { return x.dur; }) }; },
    resolveRef: function (r) { return resolveRef(r, new THREE.Vector3(), false); }
  };
  G.modules.cutscene = {
    init: function () {
      V3 = THREE.Vector3; Q4 = THREE.Quaternion;
      T.a = new V3(); T.b = new V3(); T.p = new V3(); T.l = new V3();
      blend.pos = new V3(); blend.tp = new V3(); blend.quat = new Q4(); blend.tq = new Q4();
      buildDom();
      if (G.state.cutscene === undefined) G.state.cutscene = false;
      G.on('playerDied', function () { if (cs.playing) finish(true, 'aborted'); });
      G.on('busted', function () { if (cs.playing) finish(true, 'aborted'); });
    },
    update: update
  };
  if (G.state.cutscene === undefined) G.state.cutscene = false;
})();
