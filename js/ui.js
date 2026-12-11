(function () {
  'use strict';
  var Game = window.Game;
  if (!Game) { window.Game = Game = { modules: {}, state: {} }; }

  var MAP = 180, MAP_R = 90, MS = 0.9; // MS: minimap px per metre (animated zoom)
  var root, el = {}, mapCtx, G;
  var fpsOn = false, fpsAcc = 0, fpsFrames = 0, fpsVal = 0;
  var lastMoney = null, bannerT = 0, inited = false;
  var started = false, loadDone = false, pendingStart = false, loadT = 0;
  var best = 0, bestDirty = false, bestSaveT = 0;
  var lastHp = null, hurtAt = 0, lastRadio = null, lastDistrict = '', lastWeaponId = null, ringKey = '';
  var mapHeld = false, FM = 900, clockStr = '08:00';
  var H = { fx: 0, fz: -1, theta: 0, bearing: 0 };
  var mission = { idx: 0, pos: null, beam: null, active: false, done: 0, t: 0, n: 0, type: 'delivery', stage: 0,
    state: 'wait', wait: 1.5, markers: [], targets: [], veh: null, vcol: '', acc: 0, tries: 0 };
  var TYPES = ['delivery', 'steal', 'elim', 'getaway'];
  var BASE = { delivery: 400, steal: 600, elim: 700, getaway: 900 };
  var FALLBACK_WP = [{ x: 120, z: 40 }, { x: -140, z: 150 }, { x: 60, z: -170 }, { x: -180, z: -90 }];
  // v4 key summary (ARCHITECTURE.md)
  var KEYS = [['W A S D', '移動 / 開車'], ['SHIFT', '奔跑'], ['空白鍵', '跳躍 / 手煞車'], ['滑鼠', '轉動視角'],
    ['左鍵 / E', '開槍'], ['右鍵', '瞄準'], ['1-4 / 滾輪', '切換武器'], ['按住 Q', '武器輪盤（慢動作）'], ['R', '換彈'],
    ['F', '上車 / 下車'], ['G', '互動（商店、安全屋存檔、搶劫）'], ['C', '切換角色'], ['Z', '進出掩體（靠近矮牆／車輛）'], ['↑', '手機'],
    ['N', '切換電台'], ['M', '音樂靜音'], ['T', '快轉時間（單人）'], ['TAB', '按住：看地圖'], ['ESC / P', '暫停'],
    ['F3', '效能數據'], ['F4', '畫質切換'], ['H', '按喇叭'], ['Q / Z', '方向燈（駕駛時）'],
    ['Y', '互動（路人、販賣機、提款機）'], ['I', '背包'], ['ENTER', '聊天（連線時）'], ['B', '按住：計分板（連線時）']];
  var V4 = { storyOn: false, suspended: false, selfEmit: false };
  var FF = ',"Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif';
  var WPN_ZH = { fists: '拳頭', fist: '拳頭', pistol: '手槍', smg: '衝鋒槍', shotgun: '霰彈槍', vehicle: '撞擊', explosion: '爆炸' };
  var VEH_ZH = { sedan: '轎車', sports: '跑車', suv: '休旅車', truck: '卡車', police: '警車', muscle: '肌肉車', van: '廂型車', bike: '重機', motorcycle: '重機', boat: '快艇', convertible: '敞篷車', taxi: '計程車', bus: '巴士', pickup: '皮卡', limo: '加長禮車', ambulance: '救護車', supercar: '超跑', monster: '怪獸卡車', atv: '沙灘車', jetski: '水上摩托車', icecream: '冰淇淋車', helicopter: '直升機' };
  function wpnZh(w) { if (!w) return ''; var id = String(w.id || '').toLowerCase(); return WPN_ZH[id] || w.name || w.id || ''; }
  function zoneZh(z) { return (z && (z.nameZh || z.name || z.id)) || ''; }
  function hasCJK(t) { return /[\u3400-\u9fff]/.test(String(t || '')); }

  function $(tag, id, cls, parent, html) {
    var e = document.createElement(tag);
    if (id) e.id = id;
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  function S() { return Game.state || {}; }
  function P() { return S().player || null; }
  function replay(e, cls) { e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); }
  function fmt(n) { return Math.floor(n || 0).toLocaleString('en-US'); }
  function nowMs() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function hexCol(c, def) {
    if (typeof c === 'number') return '#' + ('000000' + c.toString(16)).slice(-6);
    return (typeof c === 'string' && c) ? c : def;
  }
  function hashStr(s) { s = String(s || ''); var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  function initials(n) { var p = String(n || '?').replace(/[^A-Za-z0-9一-鿿 ]/g, '').trim().split(/\s+/); return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase(); }
  function avatarCol(n) { return 'hsl(' + (hashStr(n) % 360) + ',72%,52%)'; }
  function storyActive() { var s = S(); return !!(s.story && s.story.activeMission); }

  /* ---------------- districts / zones ---------------- */
  var DIST = [
    { n: 'Sunset Beach', x: 240, z: 0 }, { n: 'Dockside Industrial', x: 0, z: -220 }, { n: 'Highland Park', x: 0, z: 220 },
    { n: 'Old Town', x: -220, z: 0 }, { n: 'Downtown', x: 0, z: 0 }, { n: 'Eastside Heights', x: 150, z: 0 }, { n: 'Riverside', x: -130, z: 0 }
  ];
  var DIST_CN = { 'Sunset Beach': '日落海灘', 'Dockside Industrial': '碼頭工業區', 'Highland Park': '高地公園', 'Old Town': '舊城區',
    'Downtown': '市中心', 'Eastside Heights': '東城高地', 'Riverside': '河畔區' };
  var FALLZ = {};
  DIST.forEach(function (d) { FALLZ[d.n] = { name: d.n, nameZh: DIST_CN[d.n] }; });
  var Z_WATER = { name: 'Open Water', nameZh: '開放水域' }, Z_NONE = { name: 'Solara', nameZh: '索拉拉州' };
  function worldHalf() { var w = G && G.world; return ((w && w.size) || 600) / 2; }
  function districtAt(x, z) {
    var h = worldHalf(), k = h / 300; // legacy layout scaled to the world size
    if (x >= 215 * k) return DIST[0].n;
    if (z <= -130 * k) return DIST[1].n;
    if (z >= 130 * k) return DIST[2].n;
    if (x <= -130 * k) return DIST[3].n;
    if (Math.abs(x) < 80 * k && Math.abs(z) < 80 * k) return DIST[4].n;
    return x > 0 ? DIST[5].n : DIST[6].n;
  }
  function findZoneById(id) {
    var zs = G.world && G.world.zones; if (!zs) return null;
    for (var i = 0; i < zs.length; i++) if (zs[i] && (zs[i].id === id || zs[i].name === id)) return zs[i];
    return null;
  }
  function rawZone(x, z) {
    var w = G.world, zn = null; if (!w) return null;
    if (typeof w.zoneAt === 'function') { try { zn = w.zoneAt(x, z); } catch (e) { zn = null; } }
    if (typeof zn === 'string') zn = findZoneById(zn);
    if (!zn && w.zones && w.zones.length && typeof w.zoneAt !== 'function') {
      for (var i = 0; i < w.zones.length; i++) {
        var q = w.zones[i];
        if (q && x >= q.minX && x <= q.maxX && z >= q.minZ && z <= q.maxZ) { zn = q; break; }
      }
    }
    return zn || null;
  }
  function isWaterAt(x, z) {
    var w = G.world;
    if (w && typeof w.isWater === 'function') { try { return !!w.isWater(x, z); } catch (e) { return false; } }
    return x > worldHalf() * 0.967;
  }
  function zoneInfo(x, z) {
    var w = G.world, zn = rawZone(x, z);
    if (zn && (zn.name || zn.id)) return zn;
    if (w && w.zones && w.zones.length) return isWaterAt(x, z) ? Z_WATER : Z_NONE;
    return FALLZ[districtAt(x, z)];
  }
  var AVE = ['棕櫚', '海洋', '日落', '寬廣', '中央', '宏偉', '港灣', '榆樹', '雪松', '公園'];
  var STR = ['藤蔓', '林肯', '墨瑟', '碼頭', '中心', '聯合', '海灣', '山丘', '果園', '磨坊'];
  function streetAt(x, z) {
    var gx = Math.round(x / 75), gz = Math.round(z / 75);
    var dx = Math.abs(x - gx * 75), dz = Math.abs(z - gz * 75);
    if (dx < dz) return AVE[((gx % 10) + 10) % 10] + '大道';
    return STR[((gz % 10) + 10) % 10] + '街';
  }

  /* ---------------- persistence ---------------- */
  function loadBest() { try { best = parseInt(localStorage.getItem('gtaswarm.best'), 10) || 0; } catch (e) { best = 0; } }
  function saveBest() { try { localStorage.setItem('gtaswarm.best', String(best)); } catch (e) { } bestDirty = false; }
  function hasSave() {
    var st = G && G.story;
    if (st && typeof st.hasSave === 'function') { try { return !!st.hasSave(); } catch (e) { } }
    try { return !!localStorage.getItem('gtaswarm.save'); } catch (e) { return false; }
  }

  /* ---------------- start-screen art ---------------- */
  function drawSky(cv, seed, color, win, minH, maxH) {
    var W = 1600, Hh = 300; cv.width = W * 2; cv.height = Hh;
    var c = cv.getContext('2d'), r = seed;
    function rnd() { r = (r * 16807) % 2147483647; return r / 2147483647; }
    var x = 0, blds = [];
    while (x < W) { var w = 40 + rnd() * 80, h = minH + rnd() * (maxH - minH); blds.push([x, w, h, rnd() < 0.3]); x += w + 2 + rnd() * 6; }
    for (var rep = 0; rep < 2; rep++) {
      var ox = rep * W;
      for (var i = 0; i < blds.length; i++) {
        var b = blds[i], bx = ox + b[0], by = Hh - b[2];
        c.fillStyle = color; c.fillRect(bx, by, b[1], b[2]);
        if (b[3]) { c.fillRect(bx + b[1] / 2 - 1, by - 24, 2, 24); }
        if (win) {
          c.fillStyle = win;
          for (var wy = by + 8; wy < Hh - 6; wy += 11) for (var wx = bx + 6; wx < bx + b[1] - 6; wx += 9) {
            var q = ((wx * 31 + wy * 17 + seed) % 7); if (q < 2) c.fillRect(wx, wy, 4, 5);
          }
        }
      }
    }
  }
  // palm tree silhouette as SVG path data (base bx,by; height h; lean dx)
  function palmPath(bx, by, h, lean, fr) {
    var tx = bx + lean, ty = by - h, cx = bx + lean * 0.15, cy = by - h * 0.55, d = '', i, N = 12, L = [], R = [];
    for (i = 0; i <= N; i++) {
      var t = i / N, it = 1 - t;
      var x = it * it * bx + 2 * it * t * cx + t * t * tx, y = it * it * by + 2 * it * t * cy + t * t * ty;
      var wdt = (h * 0.035) * (1 - t * 0.55);
      L.push((x - wdt).toFixed(1) + ' ' + y.toFixed(1)); R.unshift((x + wdt).toFixed(1) + ' ' + y.toFixed(1));
    }
    d += 'M' + L.join(' L') + ' L' + R.join(' L') + 'Z';
    var n = fr || 9;
    for (i = 0; i < n; i++) {
      var a = -Math.PI + (i / (n - 1)) * Math.PI + (i % 2 ? 0.12 : -0.08), len = h * (0.33 + ((i * 37) % 10) / 70);
      var ex = tx + Math.cos(a) * len, ey = ty + Math.sin(a) * len * 0.45 + len * 0.42;
      var c1x = tx + Math.cos(a) * len * 0.55, c1y = ty + Math.sin(a) * len * 0.55 - len * 0.12;
      var c2x = tx + Math.cos(a) * len * 0.5, c2y = ty + Math.sin(a) * len * 0.5 + len * 0.06;
      d += 'M' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ' Q' + c1x.toFixed(1) + ' ' + c1y.toFixed(1) + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1) +
        ' Q' + c2x.toFixed(1) + ' ' + c2y.toFixed(1) + ' ' + tx.toFixed(1) + ' ' + ty.toFixed(1) + 'Z';
    }
    return d;
  }
  function palmsSVG() {
    var d = palmPath(70, 620, 520, 70) + palmPath(215, 620, 380, -40, 8) + palmPath(1420, 620, 470, -60) + palmPath(1545, 620, 560, 30) + palmPath(1300, 620, 300, 25, 8);
    return '<svg viewBox="0 0 1600 600" preserveAspectRatio="xMidYMax slice"><path d="M0 560 Q400 535 800 552 T1600 548 L1600 600 L0 600Z" fill="#0b0313"/>' +
      '<path d="' + d + '" fill="#0d0316"/></svg>';
  }
  function duoSVG() {
    return '<svg viewBox="0 0 400 600" preserveAspectRatio="xMidYMax meet">' +
      '<defs><linearGradient id="uiDuoG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a0c3c"/><stop offset="1" stop-color="#07020c"/></linearGradient></defs>' +
      // Jace
      '<g class="j" fill="url(#uiDuoG)" stroke="#19d3c5" stroke-width="2.2" stroke-linejoin="round">' +
      '<path d="M222 338 L212 598 L246 598 L254 382 L258 382 L266 598 L300 598 L290 338 Z"/>' +
      '<path d="M195 168 Q173 232 178 332 L198 334 Q200 252 212 202 Z"/><path d="M315 168 Q340 236 332 332 L312 334 Q310 252 298 202 Z"/>' +
      '<path d="M193 166 Q255 148 317 166 L322 300 Q302 330 292 342 L220 342 Q206 330 188 300 Z"/>' +
      '<rect x="243" y="138" width="24" height="26"/><circle cx="255" cy="116" r="28"/>' +
      '<path d="M226 108 Q228 84 255 84 Q284 84 285 108 Q270 96 255 98 Q238 98 226 108Z" fill="#05010a"/></g>' +
      // Luna
      '<g class="l" fill="url(#uiDuoG)" stroke="#ff4fa3" stroke-width="2.2" stroke-linejoin="round">' +
      '<path d="M116 126 Q112 92 150 90 Q188 92 184 126 Q194 178 180 210 L120 210 Q106 178 116 126 Z" fill="#05010a"/>' +
      '<path d="M118 343 L122 598 L148 598 L150 397 L152 397 L156 598 L182 598 L184 343 Z"/>' +
      '<path d="M108 178 Q86 230 100 268 Q115 292 130 282 L124 268 Q110 254 120 214 Z"/><path d="M192 178 Q208 246 202 322 L188 324 Q188 252 180 210 Z"/>' +
      '<path d="M108 175 Q150 164 192 175 L186 255 Q178 275 172 285 Q190 320 186 347 L114 347 Q110 320 128 285 Q122 275 114 255 Z"/>' +
      '<rect x="141" y="148" width="18" height="20"/><circle cx="150" cy="130" r="24"/></g></svg>';
  }

  /* ---------------- DOM ---------------- */
  var menuSel = 0;
  function buildDOM() {
    root = document.getElementById('ui-root');
    if (!root) { root = $('div', 'ui-root', '', document.body); }

    // start screen — SOLARA / GTA-SWARM VI
    var st = $('div', 'ui-start', '', root);
    $('div', null, 'stars', st);
    $('div', null, 'sun', st);
    var l1 = $('canvas', null, 'ui-sky l1', st);
    drawSky(l1, 1234, '#2a0d3e', 'rgba(255,140,210,.55)', 30, 150);
    $('div', null, 'sea', st);
    $('div', null, 'ui-palms', st, palmsSVG());
    $('div', null, 'ui-duo', st, duoSVG() + '<div class="nm l">露娜</div><div class="nm j">傑斯</div>');
    var col = $('div', null, 'ui-scol', st);
    var logo = $('div', 'ui-logo', '', col);
    $('div', null, 't1', logo, 'GTA&middot;SWARM');
    $('div', null, 'vi', logo, 'VI');
    $('h1', 'ui-title', '', logo, 'SOLARA');
    $('div', 'ui-sub', '', col, '歡迎來到索拉拉');
    var menu = $('div', 'ui-menu', 'wait', col);
    el.menu = menu;
    el.contBtn = $('button', null, 'ui-mbtn', menu, '繼續遊戲');
    el.newBtn = $('button', null, 'ui-mbtn', menu, '新遊戲');
    el.mpBtn = $('button', null, 'ui-mbtn', menu, '多人連線');
    el.ctlBtn = $('button', null, 'ui-mbtn ghost', menu, '操作說明');
    el.menuBtns = [el.contBtn, el.newBtn, el.mpBtn, el.ctlBtn];
    el.best = $('div', 'ui-best', '', col, '');
    var ld = $('div', 'ui-load', '', col);
    el.loadFill = $('div', 'ui-loadfill', '', ld);
    el.loadTxt = $('div', 'ui-loadtxt', '', col, '載入索拉拉中…');
    el.enter = $('div', 'ui-enter', '', col, '按 Enter 開始');
    var c = $('div', 'ui-controls', '', st);
    $('div', null, 'cap', c, '操作說明 <small>（點一下關閉）</small>');
    KEYS.forEach(function (r) { $('div', null, '', c, '<b>' + r[0] + '</b>' + r[1]); });
    c.addEventListener('click', function () { c.classList.remove('on'); });
    el.ctl = c;
    el.start = st;
    el.contBtn.addEventListener('click', function () { menuAct(0); });
    el.newBtn.addEventListener('click', function () { menuAct(1); });
    el.mpBtn.addEventListener('click', function () { menuAct(2); });
    el.ctlBtn.addEventListener('click', function () { menuAct(3); });
    buildMpPanel(col);
    el.menuBtns.forEach(function (b, i) { b.addEventListener('mouseenter', function () { menuSel = i; syncMenu(); }); });
    refreshMenu();
    refreshBest();

    // HUD
    var hud = $('div', 'ui-hud', '', root);
    el.hud = hud;
    el.vig = $('div', 'ui-vignette', '', hud);
    // top-left: money + mission panel
    var tl = $('div', 'ui-tl', 'ui-panel', hud);
    el.money = $('div', 'ui-money', '', tl, '$0');
    el.done = $('div', 'ui-done', '', tl, '已完成支線 0');
    el.deltas = $('div', 'ui-deltas', 'ui-shadow', hud);
    var m = $('div', 'ui-mission', '', tl);
    el.mTitle = $('div', 'ui-mission-title', '', m, '支線任務');
    el.steps = $('div', 'ui-steps', '', m);
    el.mText = $('div', 'ui-mission-text', '', m, '準備任務中…');
    el.mDist = $('div', 'ui-mission-dist', '', m, '');
    el.mTime = $('div', 'ui-mission-time', '', m, '');
    el.mPanel = m;

    // top-right: minimap panel + wanted stars
    var tr = $('div', 'ui-tr', 'ui-panel', hud);
    var wrap = $('div', 'ui-minimap-wrap', '', tr);
    el.map = $('canvas', 'ui-minimap', '', wrap);
    el.map.width = MAP; el.map.height = MAP;
    mapCtx = el.map.getContext('2d');
    el.north = $('div', 'ui-north', '', wrap, '北');
    el.north.style.transformOrigin = '8px 92px';
    el.stars = $('div', 'ui-stars', '', tr);
    el.starEls = [];
    for (var i = 0; i < 5; i++) el.starEls.push($('span', null, '', el.stars, '★'));
    var cues = $('div', 'ui-cues', '', tr);
    el.cueHeli = $('span', null, '', cues, '直升機');
    el.cueRoad = $('span', null, '', cues, '路障');
    el.clock = $('div', 'ui-clock', '', tr, '08:00');
    el.chars = $('div', 'ui-chars', '', hud);

    el.ring = $('canvas', 'ui-ring', '', hud); el.ring.width = 78; el.ring.height = 78;
    buildV7Hud(hud);
    el.district = $('div', 'ui-district', 'ui-shadow', hud, '');
    el.dtoast = $('div', 'ui-dtoast', '', hud, '');
    el.compass = $('canvas', 'ui-compass', '', hud); el.compass.width = 300; el.compass.height = 28;

    // bottom-left controls hint (v4 keys)
    el.hint = $('div', 'ui-hint', 'ui-panel', hud,
      '<div><kbd>WASD</kbd> 移動/開車 &middot; <kbd>Shift</kbd> 奔跑 &middot; <kbd>空白</kbd> 跳/煞車</div>' +
      '<div><kbd>F</kbd> 上/下車 &middot; <kbd>左鍵</kbd>/<kbd>E</kbd> 開槍 &middot; <kbd>右鍵</kbd> 瞄準 &middot; <kbd>R</kbd> 換彈</div>' +
      '<div><kbd>1-4</kbd> 武器 &middot; <kbd>按住Q</kbd> 輪盤 &middot; <kbd>G</kbd> 互動</div>' +
      '<div><kbd>C</kbd> 換角色 &middot; <kbd>&uarr;</kbd> 手機 &middot; <kbd>N</kbd> 電台 &middot; <kbd>M</kbd> 靜音</div>' +
      '<div><kbd>Tab</kbd> 地圖 &middot; <span id="ui-hintT"><kbd>T</kbd> 快轉 &middot; </span><kbd>H</kbd> 喇叭 &middot; <kbd>Esc</kbd> 暫停</div>' +
      '<div class="ui-hintnet"><kbd>Enter</kbd> 聊天 &middot; <kbd>B</kbd> 計分板</div>');
    el.hintT = el.hint.querySelector('#ui-hintT');
    buildNetHud(hud);

    // bottom-right: weapon panel / speedometer panel (exclusive)
    var br = $('div', 'ui-weapon', 'ui-panel ui-shadow', hud);
    el.wpanel = br;
    el.wicon = $('canvas', 'ui-wicon', '', br); el.wicon.width = 120; el.wicon.height = 56;
    el.wname = $('div', 'ui-wname', '', br, '手槍');
    el.ammo = $('div', 'ui-ammo', '', br, '12<small> / 12</small>');
    var sp = $('div', 'ui-speedp', 'ui-panel ui-shadow', hud);
    el.spanel = sp;
    el.speed = $('div', 'ui-speed', '', sp, '0<small>km/h</small>');

    // objective arrow (golden, bottom-centre)
    el.arrow = $('div', 'ui-arrow', '', hud,
      '<svg viewBox="0 0 44 44"><path d="M22 3 L38 38 L22 30 L6 38 Z" fill="#ffd14f" stroke="#fff3c0" stroke-width="2" stroke-linejoin="round"/></svg>');
    el.adist = $('div', 'ui-adist', '', hud, '');

    el.cross = $('div', 'ui-cross', '', hud);
    el.hit = $('div', 'ui-hit', '', hud);
    el.prompt = $('div', 'ui-prompt', '', hud, '按 <b>F</b> 上車');
    el.iprompt = $('div', 'ui-iprompt', '', hud, '');
    var rob = $('div', 'ui-rob', '', hud);
    el.robLbl = $('div', null, 'lbl', rob, '搶劫');
    var rb = $('div', null, 'bar', rob);
    el.robFill = $('div', null, 'fill', rb);
    el.rob = rob;
    el.subs = $('div', 'ui-subs', '', hud, '');

    el.banner = $('div', 'ui-banner', '', hud);
    el.radio = $('div', 'ui-radio', '', hud, '');
    el.feed = $('div', 'ui-feed', '', hud);
    el.toasts = $('div', 'ui-toasts', '', hud);
    el.fps = $('div', 'ui-fps', '', hud);

    // weapon wheel
    var wh = $('div', 'ui-wheel', '', hud);
    $('div', null, 'slo', wh, '子彈時間');
    el.wheelCv = $('canvas', null, '', wh); el.wheelCv.width = 460; el.wheelCv.height = 460;
    $('div', null, 'tip', wh, '移動滑鼠選擇 &middot; 放開 Q 確定');
    el.wheel = wh;

    el.wasted = $('div', 'ui-wasted', '', root, '<span>陣亡</span>');
    el.busted = $('div', 'ui-busted', '', root, '<span>被逮捕</span>');
    el.mfail = $('div', 'ui-mfail', '', root, '<div class="t">任務失敗</div><div class="r"></div>');
    el.mfailR = el.mfail.querySelector('.r');
    var wipe = $('div', 'ui-wipe', '', root, '<div class="bar b1"></div><div class="bar b2"></div><div class="bar b3"></div>');
    el.wipeName = $('div', null, 'nm', wipe, '');
    el.wipeSub = $('div', null, 'sb', wipe, '');
    el.wipe = wipe;

    // fullscreen map
    var fm = $('div', 'ui-fullmap', '', root);
    el.fmCv = $('canvas', 'ui-fullmapcv', '', fm); el.fmCv.width = FM; el.fmCv.height = FM;
    $('div', null, 'cap', fm, '索拉拉州 &nbsp;·&nbsp; 放開 TAB 關閉');
    $('div', null, 'ui-legend', fm,
      '<h4>圖例</h4>' +
      '<div><i class="pl"></i>你的位置</div>' +
      '<div><i style="background:#ffd23c"></i>目標</div>' +
      '<div><b style="background:#ff4fa3">L</b>露娜的任務</div>' +
      '<div><b style="background:#4fa3ff">J</b>傑斯的任務</div>' +
      '<div><b style="background:#4be3a0">S</b>商店</div>' +
      '<div><b style="background:#ff5a5a">A</b>槍械行</div>' +
      '<div><b style="background:#c77dff">C</b>服飾店</div>' +
      '<div><b style="background:#fff">H</b>安全屋</div>' +
      '<div><i style="background:#ff2a2a"></i>警察</div>' +
      '<div><i class="srch"></i>警方搜索區</div>');
    el.fm = fm;

    // pause menu
    var pm = $('div', 'ui-pause', '', root);
    var box = $('div', null, 'ui-pbox', pm);
    $('h2', null, '', box, '暫停');
    var bRes = $('button', null, 'ui-pbtn', box, '繼續遊戲');
    el.gfxBtn = $('button', null, 'ui-pbtn alt', box, '畫質：高');
    el.cutBtn = $('button', null, 'ui-pbtn alt', box, '過場動畫：開');
    el.cutBtn.addEventListener('click', function () { toggleCutscenes(); });
    loadCutscenePref(); syncCut();
    el.pnote = $('div', null, 'ui-pnote', box, '暫停只影響你自己（連線中）');
    el.pRoom = $('div', 'ui-proom', 'ui-proom', box);
    $('span', null, 'pr-l', el.pRoom, '房號');
    el.pRoomCode = $('b', 'ui-proom-code', 'pr-c', el.pRoom, '');
    el.pCopy = $('button', null, 'pr-b', el.pRoom, '複製房號');
    el.pRoomNote = $('div', null, 'pr-n', el.pRoom, '');
    el.discBtn = $('button', null, 'ui-pbtn alt', box, '中斷連線');
    var bRes2 = $('button', null, 'ui-pbtn red', box, '重新開始');
    $('div', null, 'ui-phead', box, '操作說明');
    var kl = $('div', null, 'ui-keylist', box);
    KEYS.forEach(function (r) { $('div', null, '', kl, '<b>' + r[0] + '</b>' + r[1]); });
    bRes.addEventListener('click', function () { resume(); });
    el.gfxBtn.addEventListener('click', function () { toggleQuality(); });
    bRes2.addEventListener('click', function () { location.reload(); });
    el.discBtn.addEventListener('click', function () { netDisconnect(); resume(); });
    el.pCopy.addEventListener('click', function () { copyRoomCode(el.pCopy, '複製房號'); });
    el.pause = pm;

    buildPhone();
  }

  function toggleQuality() {
    if (G.cycleQuality) G.cycleQuality();
    else { var q = (G.settings && G.settings.quality === 'high') ? 'low' : 'high'; if (G.setQuality) G.setQuality(q); else if (G.settings) G.settings.quality = q; }
    syncGfx();
  }
  function syncGfx() {
    var q = (G.settings && G.settings.quality) || 'high';
    if (el.gfxBtn) el.gfxBtn.textContent = '畫質：' + ((G.qualityNames && G.qualityNames[q]) || (q === 'high' ? '高' : '低'));
  }
  // v8.2: 過場動畫開關（Game.settings.cutscenes；false 代表關閉，存 localStorage）
  var CUT_KEY = 'gta_swarm_cutscenes';
  function cutsceneOn() { return !(G.settings && G.settings.cutscenes === false); }
  function loadCutscenePref() {
    try { if (G.settings && window.localStorage && window.localStorage.getItem(CUT_KEY) === '0') G.settings.cutscenes = false; } catch (e) { }
  }
  function toggleCutscenes() {
    if (!G.settings) return;
    G.settings.cutscenes = !cutsceneOn();
    try { window.localStorage.setItem(CUT_KEY, G.settings.cutscenes ? '1' : '0'); } catch (e) { }
    syncCut();
    if (G.emit) G.emit('settingsChanged', G.settings);
  }
  function syncCut() { if (el.cutBtn) el.cutBtn.textContent = '過場動畫：' + (cutsceneOn() ? '開' : '關'); }
  function lockPointer() { try { var c = G.renderer && G.renderer.domElement; if (c && c.requestPointerLock) c.requestPointerLock(); } catch (e) { } }
  function resume() { if (G.pause) G.pause(false); lockPointer(); }
  function showPause(on) { if (el.pause) el.pause.classList.toggle('on', !!on); if (on) { syncGfx(); syncCut(); syncNetPause(); } }

  function refreshBest() { if (el.best) el.best.textContent = best > 0 ? '最高現金：$' + fmt(best) : '尚無紀錄，快來創一個吧！'; }
  function refreshMenu() {
    var sv = hasSave();
    el.contBtn.classList.toggle('hide', !sv);
    if (!sv && menuSel === 0) menuSel = 1;
    syncMenu();
  }
  function syncMenu() { for (var i = 0; i < el.menuBtns.length; i++) el.menuBtns[i].classList.toggle('sel', i === menuSel); }
  function menuAct(i) {
    if (started) return;
    if (i === 3) { el.ctl.classList.toggle('on'); return; }
    if (i === 2) { openMp(); return; }
    if (i === 1) { // 新遊戲
      var st = G.story;
      if (st && typeof st.reset === 'function') { try { st.reset(); } catch (e) { } }
      var p = P(); if (p && hasSaveLoaded) { p.money = 0; lastMoney = null; }
      try { localStorage.removeItem('gtaswarm.save'); } catch (e) { }
    }
    doStart();
  }
  var hasSaveLoaded = false;

  function doStart() {
    if (started) return;
    if (!loadDone) { pendingStart = true; return; }
    started = true;
    if (G.start) G.start(); else hideStart();
  }
  function setLoaded() {
    loadDone = true; el.loadFill.style.width = '100%'; el.loadTxt.textContent = '準備完成';
    el.menu.classList.remove('wait'); el.enter.classList.add('on'); refreshMenu();
    if (pendingStart) doStart();
  }

  function hideStart() {
    if (el.start) el.start.style.display = 'none';
    if (el.hud) el.hud.classList.add('on');
  }

  function banner(title, sub, secs, cls, color) {
    el.banner.innerHTML = title + (sub ? '<small>' + sub + '</small>' : '');
    el.banner.className = (cls || '');
    el.banner.style.color = color || '';
    void el.banner.offsetWidth;
    el.banner.classList.add('on');
    bannerT = secs || 3;
  }

  /* ---------------- heading ---------------- */
  function computeHeading() {
    var p = P(), cam = G.camera, fx = 0, fz = -1;
    if (cam && cam.getWorldDirection && window.THREE) {
      var v = computeHeading._v || (computeHeading._v = new THREE.Vector3());
      cam.getWorldDirection(v);
      var l = Math.sqrt(v.x * v.x + v.z * v.z);
      if (l > 0.001) { fx = v.x / l; fz = v.z / l; }
    } else if (p) { fx = -Math.sin(p.yaw || 0); fz = -Math.cos(p.yaw || 0); }
    H.fx = fx; H.fz = fz;
    H.theta = -Math.PI / 2 - Math.atan2(fz, fx);
    var b = Math.atan2(fx, -fz) * 180 / Math.PI; if (b < 0) b += 360;
    H.bearing = b;
  }

  /* ---------------- Side jobs (v2 missions) ---------------- */
  function pickWaypoint() {
    var p = P(), ppos = p && p.pos, pt = null, tries = 0;
    while (tries++ < 12) {
      if (G.world && G.world.randomRoadPoint) pt = G.world.randomRoadPoint();
      else pt = FALLBACK_WP[(Math.random() * FALLBACK_WP.length) | 0];
      if (!pt) continue;
      if (!ppos) break;
      var dx = pt.x - ppos.x, dz = pt.z - ppos.z;
      if (dx * dx + dz * dz > 100 * 100 && dx * dx + dz * dz < 420 * 420) break;
    }
    if (!pt) pt = FALLBACK_WP[mission.n % FALLBACK_WP.length];
    return { x: pt.x, z: pt.z };
  }

  function makeBeam() {
    if (!window.THREE || !G.scene) return null;
    var T = THREE, g = new T.Group();
    var beam = new T.Mesh(new T.CylinderGeometry(2.2, 2.2, 90, 20, 1, true),
      new T.MeshBasicMaterial({ color: 0xffd23c, transparent: true, opacity: 0.35, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false }));
    beam.position.y = 45;
    var core = new T.Mesh(new T.CylinderGeometry(0.5, 0.5, 90, 8, 1, true),
      new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
    core.position.y = 45;
    var ring = new T.Mesh(new T.RingGeometry(6, 8, 40),
      new T.MeshBasicMaterial({ color: 0xffd23c, transparent: true, opacity: 0.6, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.2;
    g.add(beam); g.add(core); g.add(ring);
    g.userData = { beam: beam, ring: ring, mats: [beam.material, ring.material] };
    G.scene.add(g);
    return g;
  }

  var arrowGeo = null;
  function addMarker(obj, color, height) {
    if (!window.THREE || !G.scene) { mission.markers.push({ obj: obj, g: null }); return; }
    if (!arrowGeo) arrowGeo = new THREE.ConeGeometry(0.7, 1.6, 4);
    var cone = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: color, fog: false }));
    cone.rotation.x = Math.PI;
    var g = new THREE.Group(); g.add(cone);
    G.scene.add(g);
    mission.markers.push({ obj: obj, g: g, h: height || 3.2 });
  }
  function clearMarkers() {
    for (var i = 0; i < mission.markers.length; i++) {
      var m = mission.markers[i];
      if (m.g) { if (G.scene) G.scene.remove(m.g); m.g.children[0].material.dispose(); }
    }
    mission.markers.length = 0;
  }
  function beamColor(hex) {
    var b = mission.beam; if (!b) return;
    var ms = b.userData.mats; for (var i = 0; i < ms.length; i++) ms[i].color.setHex(hex);
  }
  function showBeam(on) { if (mission.beam) mission.beam.visible = !!on; }
  function placeBeam() {
    if (!mission.beam) mission.beam = makeBeam();
    if (mission.beam) { mission.beam.position.set(mission.pos.x, 0, mission.pos.z); mission.beam.visible = true; }
  }

  function colorName(v) {
    var col = null;
    try {
      if (v.mesh && v.mesh.traverse) v.mesh.traverse(function (o) {
        if (col || !o.isMesh) return;
        var m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (m && m.color && !m.transparent) {
          var hsl = { h: 0, s: 0, l: 0 }; m.color.getHSL(hsl);
          if (hsl.l > 0.12 && !(hsl.l < 0.3 && hsl.s < 0.1)) col = hsl;
        }
      });
    } catch (e) { }
    if (!col) return '';
    if (col.s < 0.15) return col.l > 0.75 ? '白色' : '銀色';
    var h = col.h * 360;
    if (h < 15 || h >= 340) return '紅色';
    if (h < 45) return col.l < 0.4 ? '棕色' : '橘色';
    if (h < 70) return '黃色';
    if (h < 160) return '綠色';
    if (h < 200) return '青綠色';
    if (h < 255) return '藍色';
    if (h < 300) return '紫色';
    return '粉紅色';
  }

  var CIRC = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'], chipKey = '';
  function renderChips(labels, idx) {
    var key = labels.join('|') + '#' + idx;
    if (key === chipKey) return; chipKey = key;
    var h = '';
    for (var i = 0; i < labels.length; i++) {
      var c = 'ui-step' + (i < idx ? ' ok' : (i === idx ? ' on' + (labels.length > 1 && i === labels.length - 1 ? ' drop' : '') : ''));
      h += '<span class="' + c + '">' + (CIRC[i] || '') + ' ' + labels[i] + '</span>';
    }
    el.steps.innerHTML = h;
  }
  function chipLabels() {
    switch (mission.type) {
      case 'steal': return ['偷車', '送車'];
      case 'elim': return ['擊殺 ' + (mission.kills || 0) + '/' + (mission.need || 0)];
      case 'getaway': return ['逃脫'];
      default: return ['取貨', '送貨'];
    }
  }
  function addPar(from, to) { mission.par += dist2D(from, to) / 10 + 15; }
  function setObj(text, dist) { el.mText.textContent = text; el.mDist.textContent = dist || ''; }

  function beginMission(type) {
    clearMarkers(); showBeam(false);
    var p = P(), s = S();
    mission.type = type; mission.stage = 0; mission.state = 'active'; mission.active = true;
    mission.targets = []; mission.veh = null; mission.acc = 0; mission.tries = 0; mission.t = 0; mission.par = 0; mission.kills = 0; mission.need = 0;
    if (type === 'steal') {
      var cands = [], px = p && p.pos ? p.pos.x : 0, pz = p && p.pos ? p.pos.z : 0, vs = s.vehicles || [];
      for (var i = 0; i < vs.length; i++) {
        var v = vs[i];
        if (!v || v.dead || v.isCop || v.driver === 'player' || !v.pos || v.type === 'police' || v.type === 'boat' || v.type === 'jetski' || v.type === 'helicopter') continue;
        var dx = v.pos.x - px, dz = v.pos.z - pz, d2 = dx * dx + dz * dz;
        if (d2 > 25 * 25 && d2 < 220 * 220) cands.push(v);
      }
      if (!cands.length) return beginMission('delivery');
      mission.veh = cands[(Math.random() * cands.length) | 0];
      mission.vcol = colorName(mission.veh) + (VEH_ZH[mission.veh.type] || '車輛');
      addPar(p && p.pos ? p.pos : mission.veh.pos, mission.veh.pos);
      addMarker(mission.veh, 0xffd23c, 3.6);
      banner('偷車', mission.vcol, 3.5);
    } else if (type === 'elim') {
      var peds = s.peds || [], pool = [];
      for (var k = 0; k < peds.length; k++) {
        var o = peds[k];
        if (!o || !o.pos || o.alive === false || o.state === 'dead' || !p || !p.pos || o.role === 'clerk') continue;
        var ex = o.pos.x - p.pos.x, ez = o.pos.z - p.pos.z, dd = ex * ex + ez * ez;
        if (dd < 140 * 140) pool.push(o);
      }
      for (var a = pool.length - 1; a > 0; a--) { var b = (Math.random() * (a + 1)) | 0, tmp = pool[a]; pool[a] = pool[b]; pool[b] = tmp; }
      mission.targets = pool.slice(0, 3);
      if (!mission.targets.length) return beginMission('delivery');
      mission.need = mission.targets.length; mission.kills = 0; mission.par = 90;
      for (var t = 0; t < mission.targets.length; t++) addMarker(mission.targets[t], 0xff3b3b, 3.0);
      banner('殲滅', '擊殺 ' + mission.need + ' 名標記目標', 3.5);
    } else if (type === 'getaway') {
      if (!G.setWanted) return beginMission('delivery');
      G.setWanted(3); mission.par = 75;
      banner('逃亡', '甩掉警察', 3.5);
    } else {
      mission.pos = pickWaypoint(); placeBeam(); beamColor(0xffd23c);
      addPar(p && p.pos ? p.pos : mission.pos, mission.pos);
      banner('新支線任務', '去取貨', 3);
    }
  }

  function nextMission() { mission.n++; beginMission(TYPES[mission.n % TYPES.length]); }
  function startMission() { if (mission.state === 'active' && mission.active) return; mission.active = false; mission.state = 'wait'; mission.wait = 1.5; }

  function reward() { return Math.round(BASE[mission.type] * (1 + 0.15 * Math.min(mission.done, 8)) / 10) * 10; }

  function complete() {
    var r = reward(), bonus = mission.t <= mission.par ? Math.round(r * 0.25 / 10) * 10 : 0;
    r += bonus;
    mission.done++;
    el.done.textContent = '已完成支線 ' + mission.done;
    tagMoney('支線酬勞');
    if (G.addMoney) G.addMoney(r);
    V4.selfEmit = true;
    if (G.emit) G.emit('missionComplete', { reward: r, side: true });
    V4.selfEmit = false;
    banner('支線完成', '+$' + fmt(r) + (bonus ? '（準時獎金 +$' + fmt(bonus) + '）' : ''), 4, 'passed');
    renderChips(chipLabels(), 99);
    clearMarkers(); showBeam(false);
    mission.active = false; mission.state = 'wait'; mission.wait = 5;
    setObj('支線完成', ''); el.mTime.textContent = '';
  }
  function fail(why) {
    if (!mission.active) return;
    banner('支線失敗', why || '', 3.5, 'failed');
    clearMarkers(); showBeam(false);
    mission.active = false; mission.state = 'wait'; mission.wait = 7; mission.n++;
    setObj('支線失敗', ''); el.mTime.textContent = ''; renderChips(chipLabels(), -1);
  }

  function dist2D(a, b) { var dx = a.x - b.x, dz = a.z - b.z; return Math.sqrt(dx * dx + dz * dz); }

  function updateMission(dt) {
    var p = P(); if (!p || !p.pos) return;
    if (mission.state === 'wait') {
      mission.wait -= dt;
      if (mission.wait <= 0 && p.alive !== false) nextMission();
      return;
    }
    if (!mission.active) return;
    if (p.alive === false) { fail('你陣亡了'); return; }
    mission.t += dt;
    var ref = (p.vehicle && p.vehicle.pos) ? p.vehicle.pos : p.pos;
    var type = mission.type;

    if (mission.beam && mission.beam.visible) {
      var u = mission.beam.userData, sc = 1 + Math.sin(mission.t * 4) * 0.12;
      u.ring.scale.set(sc, sc, sc);
      u.beam.material.opacity = 0.3 + Math.sin(mission.t * 3) * 0.08;
      mission.beam.rotation.y += dt;
    }
    for (var i = 0; i < mission.markers.length; i++) {
      var mk = mission.markers[i], o = mk.obj;
      if (!mk.g) continue;
      var dead = !o || o.dead || o.alive === false || o.state === 'dead';
      mk.g.visible = !dead && !(type === 'steal' && p.vehicle === o);
      if (o && o.pos) mk.g.position.set(o.pos.x, (o.pos.y || 0) + (mk.h || 3) + Math.sin(mission.t * 4 + i) * 0.35, o.pos.z);
      mk.g.rotation.y += dt * 2.5;
    }

    if (type === 'delivery') {
      var d = dist2D(ref, mission.pos);
      if (mission.stage === 0) {
        setObj('取貨：前往黃色標記', Math.round(d) + ' m');
        if (d < 8) {
          mission.stage = 1; var from = { x: mission.pos.x, z: mission.pos.z };
          mission.pos = pickWaypoint(); placeBeam(); beamColor(0xff4455); addPar(from, mission.pos);
          banner('已取得包裹', '送到紅色送貨點', 3);
        }
      } else {
        setObj('送貨：前往紅色送貨點', Math.round(d) + ' m');
        if (d < 8) complete();
      }
    } else if (type === 'steal') {
      var v = mission.veh;
      if (!v || v.dead) { fail('車輛被摧毀了'); return; }
      if (mission.stage === 0) {
        setObj('偷走那輛' + mission.vcol, Math.round(dist2D(ref, v.pos)) + ' m');
        if (p.vehicle === v) {
          mission.stage = 1; var fr = { x: v.pos.x, z: v.pos.z }; mission.pos = pickWaypoint(); placeBeam(); beamColor(0xff4455); addPar(fr, mission.pos);
          banner('得手了', '把車開到標記處', 3);
        }
      } else {
        var d2 = dist2D(ref, mission.pos);
        setObj('把那輛' + mission.vcol + '送到目的地' + (p.vehicle === v ? '' : '，快回到車上！'), Math.round(d2) + ' m');
        if (d2 < 9 && p.vehicle === v) complete();
      }
    } else if (type === 'elim') {
      mission.acc += dt;
      if (mission.acc > 0.3) {
        mission.acc = 0;
        var peds = S().peds || [], kills = 0;
        for (var t = 0; t < mission.targets.length; t++) {
          var tg = mission.targets[t];
          if (tg.alive === false || tg.state === 'dead' || tg.hp <= 0) { kills++; continue; }
          if (peds.indexOf(tg) < 0) { // despawned: pick a replacement nearby
            for (var k = 0; k < peds.length; k++) {
              var c = peds[k];
              if (c && c.pos && c.alive !== false && c.state !== 'dead' && mission.targets.indexOf(c) < 0 && dist2D(c.pos, p.pos) < 120) {
                mission.targets[t] = c;
                for (var m = 0; m < mission.markers.length; m++) if (mission.markers[m].obj === tg) mission.markers[m].obj = c;
                break;
              }
            }
          }
        }
        mission.kills = kills;
      }
      var near = 1e9;
      for (var q = 0; q < mission.targets.length; q++) {
        var tq = mission.targets[q];
        if (tq && tq.pos && tq.alive !== false && tq.state !== 'dead') near = Math.min(near, dist2D(ref, tq.pos));
      }
      setObj('殲滅標記目標  ' + mission.kills + '/' + mission.need, near < 1e8 ? Math.round(near) + ' m' : '');
      if (mission.kills >= mission.need) complete();
    } else if (type === 'getaway') {
      var wl = p.wanted | 0;
      if (mission.stage === 0) {
        mission.acc += dt;
        setObj('準備中…', '');
        if (wl >= 3) mission.stage = 1;
        else if (mission.acc > 0.5) { mission.acc = 0; mission.tries++; if (G.setWanted) G.setWanted(3); if (mission.tries > 6) { beginMission('delivery'); } }
      } else {
        setObj('甩掉警察，通緝等級 ' + wl, wl > 0 ? '脫離警察視線' : '');
        if (wl === 0) complete();
      }
    }
    if (mission.active) {
      renderChips(chipLabels(), mission.type === 'elim' || mission.type === 'getaway' ? 0 : mission.stage);
      var late = mission.t > mission.par;
      el.mTime.className = 'ui-mission-time' + (late ? ' late' : '');
      el.mTime.textContent = '用時 ' + Math.floor(mission.t) + ' 秒　' +
        (late ? '已超時，無時間加成' : '準時完成有加成（' + Math.ceil(mission.par - mission.t) + ' 秒內）');
    }
  }

  /* ---------------- Story mode: pause side jobs, render Game.state.mission ---------------- */
  function suspendSide() {
    V4.suspended = true;
    if (mission.active) { clearMarkers(); showBeam(false); mission.active = false; }
    mission.state = 'wait'; mission.wait = 1e9;
    // only clear the objective if it is still the one WE wrote (Story owns it now)
    if (objOwned) { if (S().objective === objRef) S().objective = null; objOwned = false; }
    chipKey = ''; el.mPanel.classList.add('story');
  }
  function resumeSide() {
    V4.suspended = false; mission.state = 'wait'; mission.wait = 6; chipKey = '';
    el.mTitle.textContent = '支線任務'; el.mTitle.style.color = ''; el.mPanel.classList.remove('story');
    setObj('下一個支線即將開始…', ''); el.mTime.textContent = ''; el.steps.innerHTML = '';
  }
  var storyKey = '';
  function renderActivityPanel(a) {
    var s = S(), p = s.player, key = 'A' + a.id + '|' + (a.progress || '');
    if (storyKey !== key) {
      storyKey = key; el.mTitle.textContent = '活動 · ' + a.title;
      el.steps.innerHTML = a.progress ? '<span class="ui-step on">' + esc(a.progress) + '</span>' : '';
    }
    var txt = a.text || ''; if (el.mText.textContent !== txt) el.mText.textContent = txt;
    var o = s.objective, dist = '';
    if (o && o.pos && p && p.pos) { var ref = (p.vehicle && p.vehicle.pos) ? p.vehicle.pos : p.pos; dist = Math.round(dist2D(ref, o.pos)) + ' m'; }
    el.mDist.textContent = dist;
    var tm = a.timer;
    el.mTime.className = 'ui-mission-time' + (typeof tm === 'number' && tm < 15 ? ' late' : '');
    el.mTime.textContent = typeof tm === 'number' ? '剩餘 ' + Math.max(0, Math.ceil(tm)) + ' 秒' : '';
  }
  function renderStoryPanel() {
    var s = S(), m = s.mission, p = s.player;
    if (s.activity && !storyActive()) { renderActivityPanel(s.activity); return; }
    var title = (m && m.title) || '主線任務', steps = (m && m.steps) || [], cur = (m && m.current) | 0;
    var key = title + '#' + cur + '#' + steps.length;
    for (var i = 0; i < steps.length; i++) key += (steps[i] && steps[i].done ? '1' : '0');
    if (key !== storyKey) {
      storyKey = key;
      el.mTitle.textContent = '主線 · ' + String(title);
      var h = '', from = Math.max(0, Math.min(cur - 1, steps.length - 4)), to = Math.min(steps.length, from + 4);
      for (var j = from; j < to; j++) {
        var sp = steps[j] || {}, c = 'ui-step' + (sp.done ? ' ok' : (j === cur ? ' on' : ''));
        h += '<span class="' + c + '">' + (sp.done ? '✓' : (CIRC[j] || (j + 1))) + ' ' + esc(sp.label || '') + '</span>';
      }
      el.steps.innerHTML = h;
      chipKey = '';
    }
    var cs = steps[cur];
    var txt = (m && m.info) || (cs && cs.label) || (s.objective && s.objective.label) || '';
    if (el.mText.textContent !== txt) el.mText.textContent = txt;
    var o = s.objective, dist = '';
    if (o && o.pos && p && p.pos) {
      var ref = (p.vehicle && p.vehicle.pos) ? p.vehicle.pos : p.pos;
      dist = Math.round(dist2D(ref, o.pos)) + ' m';
    }
    el.mDist.textContent = dist;
    var tm = m && (m.timer != null ? m.timer : m.timeLeft);
    el.mTime.className = 'ui-mission-time' + (typeof tm === 'number' && tm < 15 ? ' late' : '');
    el.mTime.textContent = typeof tm === 'number' ? '剩餘 ' + Math.max(0, Math.ceil(tm)) + ' 秒' : '';
  }

  /* ---------------- Objective (Game.state.objective) + arrow ---------------- */
  var objRef = null, objOwned = false;
  function syncObjective() {
    var s = S(), op = mission.active ? objectivePos() : null;
    if (op) {
      if (!objRef) objRef = { pos: window.THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0, set: function (a, b, c) { this.x = a; this.y = b; this.z = c; } }, label: '', type: '' };
      objRef.pos.set(op.x, 0, op.z); objRef.label = el.mText.textContent; objRef.type = mission.type;
      s.objective = objRef; objOwned = true;
    } else if (objOwned) { s.objective = null; objOwned = false; }
  }
  function updateArrow() {
    var s = S(), o = s.objective, p = s.player;
    if (!el.arrow) return;
    if (!o || !o.pos || !p || !p.pos || p.alive === false || PH.open) { el.arrow.style.display = 'none'; el.adist.style.display = 'none'; return; }
    var ref = (p.vehicle && p.vehicle.pos) ? p.vehicle.pos : p.pos;
    var dx = o.pos.x - ref.x, dz = o.pos.z - ref.z, d = Math.sqrt(dx * dx + dz * dz);
    if (d < 15) { el.arrow.style.display = 'none'; el.adist.style.display = 'none'; return; }
    el.arrow.style.display = 'block'; el.adist.style.display = 'block';
    var ang = Math.atan2(H.fx * dz - H.fz * dx, dx * H.fx + dz * H.fz) * 180 / Math.PI;
    el.arrow.style.transform = 'rotate(' + ang.toFixed(1) + 'deg)';
    el.adist.textContent = Math.round(d) + ' m';
  }

  function objectivePos() {
    if (V4.storyOn) { var so = S().objective; return so && so.pos ? so.pos : null; }
    if (!mission.active) return null;
    if (mission.type === 'steal' && mission.stage === 0 && mission.veh && mission.veh.pos) return mission.veh.pos;
    if (mission.type === 'elim') {
      var p = P(), best = null, bd = 1e9;
      for (var i = 0; i < mission.targets.length; i++) {
        var t = mission.targets[i];
        if (!t || !t.pos || t.alive === false || t.state === 'dead') continue;
        var d = dist2D(t.pos, p.pos); if (d < bd) { bd = d; best = t.pos; }
      }
      return best;
    }
    if (mission.type === 'getaway') return null;
    return mission.pos;
  }

  /* ---------------- Terrain cache (zones / water / buildings / roads) ---------------- */
  var TER = { cv: null, ext: 0, size: -1, tries: 0, half: 300 };
  var ZCOL = { city: [52, 58, 72], beach: [205, 182, 124], marina: [58, 74, 92], swamp: [42, 70, 40], industrial: [66, 60, 52],
    suburb: [44, 72, 50], highway: [58, 58, 64] };
  var C_LAND = [40, 58, 46], C_OUT = [20, 32, 24], C_WATER = [27, 86, 146], C_SHALLOW = [44, 122, 176], C_SAND = [196, 176, 120];
  function buildTerrain() {
    var w = G.world; if (!w) return false;
    var half = worldHalf(), ext = Math.ceil(half * 1.12), N = 256, TC = 1536, step = 2 * ext / N;
    var small = document.createElement('canvas'); small.width = small.height = N;
    var sc = small.getContext('2d'), img = sc.createImageData(N, N), d = img.data;
    var water = new Uint8Array(N * N), ztype = new Array(N * N), hasZones = !!(w.zones && w.zones.length);
    var i, j, idx, x, z, col;
    for (j = 0; j < N; j++) {
      z = -ext + (j + 0.5) * step;
      for (i = 0; i < N; i++) {
        x = -ext + (i + 0.5) * step; idx = j * N + i;
        var wt = isWaterAt(x, z); water[idx] = wt ? 1 : 0;
        if (!wt) { var zn = hasZones ? rawZone(x, z) : null; ztype[idx] = zn ? (zn.type || 'city') : null; }
      }
    }
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) {
      idx = j * N + i; x = -ext + (i + 0.5) * step; z = -ext + (j + 0.5) * step;
      var nearW = false, nearL = false;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var ii = i + dx, jj = j + dy; if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
        if (water[jj * N + ii]) nearW = true; else nearL = true;
      }
      if (water[idx]) col = nearL ? C_SHALLOW : C_WATER;
      else {
        var t = ztype[idx];
        if (t && ZCOL[t]) col = ZCOL[t];
        else if (Math.abs(x) > half || Math.abs(z) > half) col = C_OUT;
        else if (!hasZones && typeof w.isWater !== 'function' && x > half * 0.867) col = C_SAND; // legacy beach strip
        else col = C_LAND;
        if (nearW && t !== 'city' && t !== 'industrial' && t !== 'marina' && t !== 'highway') col = C_SAND;
      }
      d[idx * 4] = col[0]; d[idx * 4 + 1] = col[1]; d[idx * 4 + 2] = col[2]; d[idx * 4 + 3] = 255;
    }
    sc.putImageData(img, 0, 0);
    var big = document.createElement('canvas'); big.width = big.height = TC;
    var c = big.getContext('2d');
    c.imageSmoothingEnabled = true;
    c.drawImage(small, 0, 0, TC, TC);
    var k = TC / (2 * ext);
    c.setTransform(k, 0, 0, k, ext * k, ext * k);
    if (w.colliders) {
      c.fillStyle = '#585e70';
      for (i = 0; i < w.colliders.length; i++) {
        var b = w.colliders[i]; if (!b) continue;
        var bw = b.maxX - b.minX, bh = b.maxZ - b.minZ;
        if (bw > 120 || bh > 120) continue; // skip invisible world-bound walls
        c.fillRect(b.minX, b.minZ, bw, bh);
      }
    }
    if (w.roads) {
      c.lineJoin = 'round'; c.lineCap = 'round';
      var st = [['#d9d2b8', 11], ['#707078', 8]];
      for (var s = 0; s < 2; s++) {
        c.strokeStyle = st[s][0]; c.lineWidth = st[s][1];
        for (var r = 0; r < w.roads.length; r++) {
          var rd = w.roads[r]; if (!rd || rd.length < 2) continue;
          c.beginPath(); c.moveTo(rd[0].x, rd[0].z);
          for (var q = 1; q < rd.length; q++) c.lineTo(rd[q].x, rd[q].z);
          if (rd.closed !== false) c.closePath();
          c.stroke();
        }
      }
    }
    TER.cv = big; TER.ext = ext; TER.half = half; TER.size = w.size || 600;
    return true;
  }
  function terrain() {
    var w = G.world; if (!w) return null;
    if (TER.cv && TER.size === (w.size || 600)) return TER.cv;
    if (!w.roads && TER.tries++ < 120) return null;
    if (TER.failAt && nowMs() - TER.failAt < 5000) return TER.cv;
    try { buildTerrain(); } catch (e) { TER.failAt = nowMs(); if (!TER.warned) { TER.warned = 1; console.warn('[ui] terrain cache failed', e); } }
    return TER.cv;
  }

  /* ---------------- Blips ---------------- */
  var SHOP_L = { convenience: 'S', gas: 'S', gun: 'A', clothes: 'C', bank: '$' };
  var SHOP_C = { convenience: '#4be3a0', gas: '#ffb347', gun: '#ff5a5a', clothes: '#c77dff', bank: '#5ad1ff' };
  var SAFE_C = { lucia: '#ff4fa3', jason: '#4fa3ff', both: '#ffffff' };
  // draws all blips in screen space: screen = (cx,cy) + R(cs,sn) * k * (world - (ax,az)); rad>0 => circular clip (story blips clamp)
  function drawBlips(c, ax, az, cx, cy, k, cs, sn, rad, big) {
    var s = S(), w = G.world, bl = s.blips, i, b, hasShop = false, t = nowMs();
    if (bl && bl.length) for (i = 0; i < bl.length; i++) { b = bl[i]; if (b && (b.type === 'shop' || b.type === 'safehouse')) { hasShop = true; break; } }
    var r = big ? 9 : 6.5;
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '900 ' + (big ? 11 : 8.5) + 'px Arial' + FF;
    if (!hasShop && w) {
      if (w.shops) for (i = 0; i < w.shops.length; i++) {
        b = w.shops[i]; var dp = b && (b.door || b.counter); if (!dp) continue;
        blipAt(c, dp.x, dp.z, SHOP_L[b.type] || 'S', SHOP_C[b.type] || '#4be3a0', false, ax, az, cx, cy, k, cs, sn, rad, r, t);
      }
      if (w.safehouses) for (i = 0; i < w.safehouses.length; i++) {
        b = w.safehouses[i]; var dd = b && b.door; if (!dd) continue;
        blipAt(c, dd.x, dd.z, 'H', SAFE_C[b.owner] || '#fff', false, ax, az, cx, cy, k, cs, sn, rad, r, t);
      }
    }
    if (bl) for (i = 0; i < bl.length; i++) {
      b = bl[i]; if (!b) continue;
      var x = b.x != null ? b.x : (b.pos && b.pos.x), z = b.z != null ? b.z : (b.pos && b.pos.z);
      if (x == null || z == null) continue;
      if (b.type === 'objective') continue; // drawn as the yellow objective marker
      var lbl = b.label != null ? String(b.label) : (b.letter || ''), col = hexCol(b.color, '#ffd14f');
      if (b.type === 'enemy') { lbl = ''; }
      blipAt(c, x, z, lbl.slice(0, 2), col, b.type === 'story', ax, az, cx, cy, k, cs, sn, rad, lbl ? r : r * 0.5, t);
    }
  }
  function blipAt(c, x, z, lbl, col, important, ax, az, cx, cy, k, cs, sn, rad, r, t) {
    var dx = (x - ax) * k, dz = (z - az) * k, sx = dx * cs - dz * sn, sy = dx * sn + dz * cs;
    if (rad > 0) {
      var d = Math.sqrt(sx * sx + sy * sy);
      if (d > rad - r) { if (!important) return; sx *= (rad - r) / d; sy *= (rad - r) / d; }
    }
    sx += cx; sy += cy;
    if (important) {
      var pu = (t / 900) % 1;
      c.strokeStyle = col; c.globalAlpha = 1 - pu; c.lineWidth = 2;
      c.beginPath(); c.arc(sx, sy, r + pu * r * 1.4, 0, 6.283); c.stroke(); c.globalAlpha = 1;
    }
    c.fillStyle = col; c.strokeStyle = 'rgba(0,0,0,.85)'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(sx, sy, r, 0, 6.283); c.fill(); c.stroke();
    if (lbl) { c.fillStyle = (col === '#ffffff' || col === '#fff') ? '#111' : '#0b0b14'; c.fillText(lbl, sx, sy + 0.5); }
  }
  function drawSearch(c, lw) {
    var sr = S().search; if (!sr || !(sr.r > 0)) return;
    var ph = ((nowMs() / 350) | 0) % 2, pulse = 1 + Math.sin(nowMs() / 180) * 0.03;
    c.fillStyle = ph ? 'rgba(255,40,60,.20)' : 'rgba(40,90,255,.20)';
    c.strokeStyle = ph ? 'rgba(255,70,90,.95)' : 'rgba(70,130,255,.95)';
    c.lineWidth = lw;
    c.beginPath(); c.arc(sr.x, sr.z, sr.r * pulse, 0, 6.283); c.fill(); c.stroke();
  }

  /* ---------------- Minimap ---------------- */
  function drawMinimap(dt) {
    var p = P(), ctx = mapCtx; if (!ctx || !p || !p.pos) return;
    var veh = p.vehicle;
    var tgt = veh ? Math.max(0.42, 0.85 - Math.abs(veh.speed || 0) * 0.012) : 0.9;
    MS += (tgt - MS) * Math.min(1, dt * 2.5);
    if (S().interior) {
      ctx.clearRect(0, 0, MAP, MAP); ctx.save(); ctx.beginPath(); ctx.arc(MAP_R, MAP_R, MAP_R, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#12141b'; ctx.fillRect(0, 0, MAP, MAP);
      ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1;
      for (var gi = 20; gi < MAP; gi += 20) { ctx.beginPath(); ctx.moveTo(gi, 0); ctx.lineTo(gi, MAP); ctx.moveTo(0, gi); ctx.lineTo(MAP, gi); ctx.stroke(); }
      var inm = ''; var il = (G.world && G.world.interiors) || []; for (var ii = 0; ii < il.length; ii++) if (il[ii].id === S().interior) inm = il[ii].nameZh || il[ii].name || '';
      ctx.textAlign = 'center'; ctx.fillStyle = '#f2f4fa'; ctx.font = '700 26px ' + FFX; ctx.fillText('室內', MAP_R, MAP_R - 2);
      ctx.fillStyle = 'rgba(242,244,250,.65)'; ctx.font = '600 12px ' + FFX; ctx.fillText(inm, MAP_R, MAP_R + 18);
      ctx.fillStyle = '#4be3a0'; ctx.beginPath(); ctx.arc(MAP_R, MAP_R + 40, 4, 0, Math.PI * 2); ctx.fill();
      ctx.restore(); return;
    }
    var theta = H.theta, px = p.pos.x, pz = p.pos.z, ms = MS;
    var flash = ((nowMs() / 220) | 0) % 2;

    ctx.clearRect(0, 0, MAP, MAP);
    ctx.save();
    ctx.beginPath(); ctx.arc(MAP_R, MAP_R, MAP_R, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#1b5692'; ctx.fillRect(0, 0, MAP, MAP);
    ctx.translate(MAP_R, MAP_R);
    ctx.rotate(theta);
    ctx.scale(ms, ms);
    ctx.translate(-px, -pz);

    var tc = terrain();
    if (tc) ctx.drawImage(tc, -TER.ext, -TER.ext, TER.ext * 2, TER.ext * 2);
    else { var hf = worldHalf(); ctx.fillStyle = '#28392e'; ctx.fillRect(-hf, -hf, hf * 2, hf * 2); }

    drawSearch(ctx, 2 / ms);

    // objective markers (world space)
    var op = objectivePos(), clampArrow = null;
    if (op) {
      var mx = op.x - px, mz = op.z - pz, md = Math.sqrt(mx * mx + mz * mz), maxd = (MAP_R - 10) / ms;
      if (md > maxd) clampArrow = { dx: mx, dz: mz };
      else {
        ctx.fillStyle = '#ffd23c'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 / ms;
        ctx.beginPath(); ctx.arc(op.x, op.z, 5 / ms, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    if (!V4.storyOn && mission.active && mission.type === 'elim') {
      ctx.strokeStyle = '#ff3b3b'; ctx.lineWidth = 2 / ms;
      for (var e = 0; e < mission.targets.length; e++) {
        var te = mission.targets[e];
        if (!te || !te.pos || te.alive === false || te.state === 'dead') continue;
        ctx.beginPath(); ctx.arc(te.pos.x, te.pos.z, 5 / ms, 0, Math.PI * 2); ctx.stroke();
      }
    }

    var s = S(), dr = 3 / ms;
    dots(s.vehicles, '#58a6ff', dr * 1.1, function (v) { return !v.dead && v !== p.vehicle && !v.isCop; }, ms);
    dots(s.peds, '#cfcfcf', dr * 0.7, function (v) { return v.alive !== false && v.state !== 'dead'; }, ms);
    var pc = flash ? '#ff2a2a' : '#2a6bff';
    dots(s.cops, pc, dr, function (v) { return v.alive !== false && v.state !== 'dead'; }, ms);
    dots(s.vehicles, pc, dr * 1.4, function (v) { return !v.dead && v.isCop; }, ms);
    dots(s.helis, flash ? '#2a6bff' : '#ff2a2a', dr * 1.8, null, ms);
    ctx.restore();

    // blips (screen space so letters stay upright)
    ctx.save();
    ctx.beginPath(); ctx.arc(MAP_R, MAP_R, MAP_R, 0, Math.PI * 2); ctx.clip();
    drawBlips(ctx, px, pz, MAP_R, MAP_R, ms, Math.cos(theta), Math.sin(theta), MAP_R - 2, false);
    ctx.restore();

    // edge arrow towards off-map objective
    if (clampArrow) {
      var cs = Math.cos(theta), sn = Math.sin(theta);
      var rx = clampArrow.dx * cs - clampArrow.dz * sn, rz = clampArrow.dx * sn + clampArrow.dz * cs;
      var ang = Math.atan2(rz, rx);
      ctx.save();
      ctx.translate(MAP_R + Math.cos(ang) * (MAP_R - 9), MAP_R + Math.sin(ang) * (MAP_R - 9));
      ctx.rotate(ang);
      ctx.fillStyle = '#ffd23c'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-5, 6); ctx.lineTo(-5, -6); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    drawNetMini(ctx, px, pz, ms, Math.cos(theta), Math.sin(theta));

    // player arrow
    ctx.save();
    ctx.translate(MAP_R, MAP_R);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();

    if (el.north) el.north.style.transform = 'rotate(' + (theta * 180 / Math.PI) + 'deg)';
  }
  function dots(list, color, r, filt, ms) {
    if (!list) return;
    var ctx = mapCtx, p = P();
    ctx.fillStyle = color;
    var lim = (MAP_R + 6) / ms;
    ctx.beginPath();
    for (var i = 0; i < list.length; i++) {
      var o = list[i], q = o && o.pos; if (!q) continue;
      if (Math.abs(q.x - p.pos.x) > lim || Math.abs(q.z - p.pos.z) > lim) continue;
      if (filt && !filt(o)) continue;
      ctx.moveTo(q.x + r, q.z); ctx.arc(q.x, q.z, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  /* ---------------- Fullscreen map (Tab) ---------------- */
  function drawFullMap() {
    var p = P(), cv = el.fmCv; if (!p || !p.pos) return;
    var side = Math.floor(Math.min(window.innerWidth * 0.72, window.innerHeight * 0.88));
    cv.style.width = side + 'px'; cv.style.height = side + 'px';
    var c = cv.getContext('2d'), tc = terrain(), ext = TER.cv ? TER.ext : Math.ceil(worldHalf() * 1.12), k = FM / (2 * ext);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#1b5692'; c.fillRect(0, 0, FM, FM);
    if (tc) c.drawImage(tc, 0, 0, FM, FM);
    // zone labels (Chinese only; English only if nameZh is missing)
    var zs = G.world && G.world.zones, i, o;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    if (zs && zs.length) {
      for (i = 0; i < zs.length; i++) {
        var z = zs[i]; if (!z || z.minX == null) continue;
        var zx = ((z.minX + z.maxX) / 2 + ext) * k, zz = ((z.minZ + z.maxZ) / 2 + ext) * k;
        c.lineWidth = 4; c.strokeStyle = 'rgba(0,0,0,.6)';
        c.font = '900 20px "Microsoft JhengHei","PingFang TC","Noto Sans TC",Arial';
        var zl = zoneZh(z);
        c.strokeText(zl, zx, zz); c.fillStyle = 'rgba(255,255,255,.92)'; c.fillText(zl, zx, zz);
      }
    } else {
      for (i = 0; i < DIST.length; i++) {
        var kk = worldHalf() / 300, dx = (DIST[i].x * kk + ext) * k, dz = (DIST[i].z * kk + ext) * k;
        c.font = '900 18px "Microsoft JhengHei","PingFang TC","Noto Sans TC",Arial'; c.fillStyle = 'rgba(255,255,255,.85)'; c.fillText(DIST_CN[DIST[i].n], dx, dz);
      }
    }
    c.save(); c.setTransform(k, 0, 0, k, ext * k, ext * k);
    var flash = ((nowMs() / 220) | 0) % 2, s = S();
    drawSearch(c, 2.5 / k);
    c.fillStyle = '#58a6ff';
    var vs = s.vehicles || [], vr = 2 / k * 1.6;
    for (i = 0; i < vs.length; i++) { o = vs[i]; if (!o || o.dead || o.isCop || !o.pos) continue; c.fillRect(o.pos.x - vr, o.pos.z - vr, vr * 2, vr * 2); }
    c.fillStyle = flash ? '#ff2a2a' : '#2a6bff';
    for (i = 0; i < vs.length; i++) { o = vs[i]; if (!o || o.dead || !o.isCop || !o.pos) continue; c.fillRect(o.pos.x - vr * 1.5, o.pos.z - vr * 1.5, vr * 3, vr * 3); }
    var cops = s.cops || [];
    for (i = 0; i < cops.length; i++) { o = cops[i]; if (!o || o.alive === false || !o.pos) continue; c.beginPath(); c.arc(o.pos.x, o.pos.z, vr * 1.1, 0, 6.3); c.fill(); }
    var op = objectivePos();
    if (op) {
      var pu = 1 + Math.sin(nowMs() / 200) * 0.25;
      c.fillStyle = '#ffd23c'; c.strokeStyle = '#000'; c.lineWidth = 1.5 / k;
      c.beginPath(); c.arc(op.x, op.z, 8 / k * pu, 0, 6.3); c.fill(); c.stroke();
    }
    c.restore();
    drawBlips(c, -ext, -ext, 0, 0, k, 1, 0, 0, true);
    drawNetFull(c, ext, k);
    // player
    c.save();
    c.translate((p.pos.x + ext) * k, (p.pos.z + ext) * k); c.rotate(H.bearing * Math.PI / 180);
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, -12); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.closePath(); c.fill(); c.stroke();
    c.restore();
  }

  function showMap(on) {
    if (mapHeld === on) return;
    mapHeld = on;
    el.fm.classList.toggle('on', on);
  }

  /* ---------------- Rings / compass / weapon icons ---------------- */
  function drawRing(hp, mx, armor, amax) {
    var key = Math.round(hp) + '/' + mx + '/' + (armor == null ? 'x' : Math.round(armor));
    if (key === ringKey) return; ringKey = key;
    var c = el.ring.getContext('2d'), R = 39;
    c.clearRect(0, 0, 78, 78);
    c.fillStyle = 'rgba(0,0,0,.55)'; c.beginPath(); c.arc(R, R, 30, 0, 6.3); c.fill();
    var pct = Math.max(0, Math.min(1, hp / mx));
    c.lineWidth = 7; c.lineCap = 'butt';
    c.strokeStyle = 'rgba(255,255,255,.18)'; c.beginPath(); c.arc(R, R, 33, 0, 6.3); c.stroke();
    c.strokeStyle = pct < 0.25 ? '#ff4040' : (pct < 0.5 ? '#ffb53c' : '#4dff6a');
    c.beginPath(); c.arc(R, R, 33, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2); c.stroke();
    if (armor != null) {
      c.lineWidth = 4;
      c.strokeStyle = 'rgba(255,255,255,.15)'; c.beginPath(); c.arc(R, R, 26.5, 0, 6.3); c.stroke();
      c.strokeStyle = '#59a8ff'; c.beginPath(); c.arc(R, R, 26.5, -Math.PI / 2, -Math.PI / 2 + Math.max(0, Math.min(1, armor / (amax || 100))) * Math.PI * 2); c.stroke();
    }
    c.fillStyle = '#fff'; c.font = '700 17px Arial' + FF; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(String(Math.ceil(Math.max(0, hp))), R, R + 1);
  }

  function drawCompass() {
    var c = el.compass.getContext('2d'), W = 300, Hh = 28, ppd = 2.5, b = H.bearing;
    c.clearRect(0, 0, W, Hh);
    c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(0, 4, W, 20);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 12px Arial' + FF;
    var labels = { 0: '北', 45: '東北', 90: '東', 135: '東南', 180: '南', 225: '西南', 270: '西', 315: '西北' };
    var start = Math.floor((b - 60) / 15) * 15;
    for (var d = start; d <= b + 60; d += 15) {
      var x = W / 2 + (d - b) * ppd, dd = ((d % 360) + 360) % 360;
      var edge = 1 - Math.min(1, Math.abs(x - W / 2) / (W / 2));
      c.globalAlpha = 0.25 + edge * 0.75;
      if (labels[dd]) { c.fillStyle = dd === 0 ? '#ff5252' : '#fff'; c.fillText(labels[dd], x, 14); }
      else { c.fillStyle = '#ddd'; c.fillRect(x - 0.5, 10, 1, 8); }
    }
    c.globalAlpha = 1;
    c.fillStyle = '#ffd23c'; c.beginPath(); c.moveTo(W / 2 - 5, 0); c.lineTo(W / 2 + 5, 0); c.lineTo(W / 2, 6); c.fill();
  }

  // draws a weapon silhouette into a 120x56 box at the current transform
  function drawGunShape(c, id) {
    c.fillStyle = '#f2f2f2'; c.strokeStyle = '#000'; c.lineWidth = 1.5; c.lineJoin = 'round';
    function poly(pts) { c.beginPath(); c.moveTo(pts[0], pts[1]); for (var i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); c.fill(); c.stroke(); }
    id = String(id || 'pistol').toLowerCase();
    if (id.indexOf('fist') >= 0 || id.indexOf('melee') >= 0 || id === '1') {
      c.beginPath(); c.moveTo(34, 18); c.lineTo(84, 18); c.quadraticCurveTo(98, 18, 98, 30); c.lineTo(98, 40); c.quadraticCurveTo(98, 50, 86, 50); c.lineTo(40, 50); c.quadraticCurveTo(30, 50, 30, 38); c.closePath(); c.fill(); c.stroke();
      c.strokeStyle = '#555'; c.beginPath(); c.moveTo(48, 18); c.lineTo(48, 32); c.moveTo(62, 18); c.lineTo(62, 32); c.moveTo(76, 18); c.lineTo(76, 32); c.stroke();
    } else if (id.indexOf('smg') >= 0 || id.indexOf('uzi') >= 0 || id.indexOf('rifle') >= 0) {
      poly([14, 22, 82, 22, 82, 30, 110, 30, 110, 36, 82, 36, 76, 38, 58, 38, 54, 52, 44, 52, 46, 38, 30, 38, 30, 46, 22, 46, 22, 32, 14, 30]);
      poly([60, 38, 70, 38, 70, 52, 60, 52]);
    } else if (id.indexOf('shot') >= 0) {
      poly([4, 30, 40, 24, 100, 24, 116, 26, 116, 31, 100, 33, 60, 34, 40, 36, 28, 46, 14, 46, 8, 38]);
      c.fillStyle = '#b97a3c'; poly([54, 33, 82, 33, 80, 40, 56, 40]);
    } else if (/bat|club/.test(id)) { poly([20, 30, 28, 26, 84, 22, 100, 26, 100, 34, 84, 38, 28, 34]); c.fillStyle = '#b97a3c'; poly([22, 29, 80, 25, 80, 35, 22, 33]);
    } else if (/machete|knife|blade/.test(id)) { poly([14, 38, 22, 34, 30, 34, 36, 30, 104, 22, 108, 30, 40, 42, 30, 44]); c.fillStyle = '#444'; poly([14, 36, 34, 32, 36, 40, 16, 44]);
    } else if (/crowbar|pry/.test(id)) { poly([16, 44, 22, 48, 100, 24, 104, 16, 96, 12, 94, 20, 20, 40]); c.fillStyle = '#c33'; poly([18, 42, 24, 46, 40, 40, 34, 36]);
    } else if (/sniper/.test(id)) { poly([4, 36, 30, 32, 84, 28, 120, 28, 120, 33, 84, 34, 40, 40, 26, 48, 16, 48, 12, 42]); c.fillStyle = '#222'; poly([44, 18, 74, 18, 74, 26, 44, 26]);
    } else if (/launcher|rocket|rpg/.test(id)) { poly([6, 26, 100, 22, 114, 26, 114, 34, 100, 38, 6, 36]); c.fillStyle = '#555'; poly([40, 36, 54, 36, 52, 52, 42, 52]);
    } else if (/flame/.test(id)) { poly([54, 14, 92, 18, 112, 24, 112, 30, 92, 34, 54, 38]); c.fillStyle = '#d33'; poly([16, 14, 44, 14, 44, 48, 16, 48]);
    } else if (/grenade|smoke|flash|bomb/.test(id)) { c.beginPath(); c.arc(60, 32, 16, 0, 6.283); c.fill(); c.stroke(); poly([54, 12, 66, 12, 66, 18, 54, 18]);
    } else if (/molotov|bottle/.test(id)) { poly([52, 14, 64, 14, 64, 26, 74, 34, 74, 52, 42, 52, 42, 34, 52, 26]); c.fillStyle = '#ff7a2a'; poly([54, 8, 62, 8, 60, 14, 56, 14]);
    } else if (/syringe|medic|needle/.test(id)) { poly([34, 28, 84, 28, 84, 38, 34, 38]); poly([84, 32, 108, 32, 108, 34, 84, 34]); poly([24, 25, 34, 25, 34, 41, 24, 41]);
    } else if (/rifle|ar15|m4|assault|ak/.test(id)) { poly([6, 30, 28, 26, 88, 24, 116, 26, 116, 31, 88, 32, 70, 34, 66, 52, 56, 52, 56, 34, 34, 38, 28, 48, 18, 48, 16, 38]);
    } else { // pistol
      poly([26, 18, 92, 18, 96, 22, 96, 30, 66, 30, 62, 34, 62, 52, 48, 52, 48, 34, 44, 30, 26, 30]);
      c.fillStyle = '#222'; c.fillRect(70, 20, 22, 3);
    }
  }
  function drawWeaponIcon(id) {
    var c = el.wicon.getContext('2d');
    c.clearRect(0, 0, 120, 56);
    drawGunShape(c, id);
  }

  /* ---------------- Weapon wheel ---------------- */
  var WW = { open: false, key: '' };
  var DEF_WEAPONS = [{ id: 'fists', name: '拳頭', clip: 0, max: 0 }, { id: 'pistol', name: '手槍', clip: 12, max: 12 },
    { id: 'smg', name: '衝鋒槍', clip: 30, max: 30 }, { id: 'shotgun', name: '霰彈槍', clip: 6, max: 6 }];
  function ammoStr(w) { if (!w) return ''; if (w.melee || !w.max) return '∞'; return (w.clip | 0) + ' / ' + (w.max | 0); }
  function updateWheel() {
    if (wheelMode()) { if (WW.open) { WW.open = false; el.wheel.classList.remove('on'); } v8Wheel(); WW.open = V8U.wheel.on; return; }
    var ww = S().weaponWheel, open = !!(ww && ww.open) && !PH.open;
    if (open !== WW.open) { WW.open = open; el.wheel.classList.toggle('on', open); WW.key = ''; }
    if (!open) return;
    var ws = (G.player && G.player.weapons && G.player.weapons.length) ? G.player.weapons : DEF_WEAPONS;
    var hov = typeof ww.hover === 'number' ? ww.hover : -1, cur = G.player && G.player.weapon ? G.player.weapon.id : '';
    var key = hov + '|' + cur + '|' + ws.length;
    for (var i = 0; i < ws.length; i++) key += '|' + (ws[i].clip | 0);
    if (key === WW.key) return; WW.key = key;
    drawWheel(ws, hov, cur);
  }
  // segment i is centred at angle -90deg + i*360/n (clockwise, 0 = top)
  function drawWheel(ws, hov, curId) {
    var c = el.wheelCv.getContext('2d'), C = 230, R1 = 206, R0 = 84, n = Math.min(ws.length, 8), seg = Math.PI * 2 / n;
    c.clearRect(0, 0, 460, 460);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (var i = 0; i < n; i++) {
      var a = -Math.PI / 2 + i * seg, a0 = a - seg / 2 + 0.025, a1 = a + seg / 2 - 0.025, on = i === hov, ro = on ? R1 + 10 : R1;
      c.beginPath(); c.arc(C, C, ro, a0, a1); c.arc(C, C, R0, a1, a0, true); c.closePath();
      if (on) { var g = c.createRadialGradient(C, C, R0, C, C, ro); g.addColorStop(0, 'rgba(255,79,154,.55)'); g.addColorStop(1, 'rgba(255,180,90,.92)'); c.fillStyle = g; }
      else c.fillStyle = 'rgba(12,12,28,.78)';
      c.fill(); c.lineWidth = on ? 3 : 1.5; c.strokeStyle = on ? '#fff' : 'rgba(255,255,255,.28)'; c.stroke();
      var mr = (R0 + R1) / 2 + (on ? 6 : 0), mx = C + Math.cos(a) * mr, my = C + Math.sin(a) * mr, w = ws[i], sc = on ? 0.95 : 0.78;
      c.save(); c.globalAlpha = on ? 1 : 0.8; c.translate(mx - 60 * sc, my - 40 * sc); c.scale(sc, sc); drawGunShape(c, w.id); c.restore();
      c.fillStyle = on ? '#fff' : 'rgba(255,255,255,.75)'; c.font = '800 13px Arial' + FF;
      c.fillText(ammoStr(w), mx, my + 26);
      if (w.id === curId) { c.fillStyle = '#8dff9a'; c.beginPath(); c.arc(C + Math.cos(a) * (ro - 12), C + Math.sin(a) * (ro - 12), 4, 0, 6.283); c.fill(); }
    }
    c.beginPath(); c.arc(C, C, R0 - 8, 0, 6.283); c.fillStyle = 'rgba(5,5,15,.88)'; c.fill();
    c.strokeStyle = 'rgba(255,255,255,.3)'; c.lineWidth = 1.5; c.stroke();
    var hw = ws[hov] || null;
    c.fillStyle = '#fff'; c.font = '900 17px Arial' + FF;
    c.fillText(hw ? String(wpnZh(hw)) : '選擇武器', C, C - 8);
    c.font = '700 12px Arial' + FF; c.fillStyle = '#ffb36b'; c.fillText(hw ? ammoStr(hw) : '移動滑鼠', C, C + 13);
  }

  /* ---------------- Characters (chips + switch wipe) ---------------- */
  var CHAR = { lucia: { name: 'Luna', zh: '露娜', col: '#ff4fa3' }, jason: { name: 'Jace', zh: '傑斯', col: '#19d3c5' } };
  var chipEls = null, chipCur = null;
  function drawPortrait(cv, id, col) {
    var c = cv.getContext('2d'), W = cv.width, R = W / 2;
    c.clearRect(0, 0, W, W);
    c.save(); c.beginPath(); c.arc(R, R, R - 1, 0, 6.283); c.clip();
    var g = c.createLinearGradient(0, 0, 0, W); g.addColorStop(0, col); g.addColorStop(1, '#14081f'); c.fillStyle = g; c.fillRect(0, 0, W, W);
    c.scale(W / 56, W / 56);
    var ja = id === 'jason', known = id === 'jason' || id === 'lucia';
    var skin = ja ? '#c98f68' : '#b97856', hair = ja ? '#3a2416' : '#1d0f0a';
    if (!known) {
      c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.ellipse(28, 58, 22, 12, 0, 0, 6.283); c.fill();
      c.beginPath(); c.arc(28, 26, 10, 0, 6.283); c.fill();
    } else {
      if (!ja) { // long curly hair behind
        c.fillStyle = hair; c.beginPath(); c.moveTo(14, 30); c.quadraticCurveTo(12, 9, 28, 9); c.quadraticCurveTo(44, 9, 42, 30);
        c.quadraticCurveTo(47, 46, 40, 54); c.lineTo(16, 54); c.quadraticCurveTo(9, 46, 14, 30); c.fill();
      }
      c.fillStyle = ja ? '#e8e2d0' : '#2a1a3a'; c.beginPath(); c.ellipse(28, 59, 22, 13, 0, 0, 6.283); c.fill();
      c.fillStyle = skin; c.fillRect(24, 35, 8, 11);
      c.beginPath(); c.ellipse(28, 27, 9.5, 11.5, 0, 0, 6.283); c.fill();
      c.fillStyle = hair;
      if (ja) {
        c.beginPath(); c.moveTo(18.5, 25); c.quadraticCurveTo(18, 13, 28, 13); c.quadraticCurveTo(38, 13, 37.5, 25);
        c.quadraticCurveTo(35, 18, 28, 18.5); c.quadraticCurveTo(21, 18, 18.5, 25); c.fill();
        c.globalAlpha = 0.55; c.beginPath(); c.moveTo(19, 28); c.quadraticCurveTo(20, 40, 28, 40); c.quadraticCurveTo(36, 40, 37, 28);
        c.quadraticCurveTo(34, 35, 28, 35.5); c.quadraticCurveTo(22, 35, 19, 28); c.fill(); c.globalAlpha = 1;
      } else {
        c.beginPath(); c.moveTo(18, 29); c.quadraticCurveTo(17, 14, 28, 14); c.quadraticCurveTo(39, 14, 38, 29);
        c.quadraticCurveTo(35, 19, 27, 19); c.quadraticCurveTo(22, 21, 18, 29); c.fill();
        c.fillStyle = '#ffd14f'; c.beginPath(); c.arc(18.6, 32, 1.4, 0, 6.283); c.fill();
        c.fillStyle = '#c0395a'; c.fillRect(25.5, 32.6, 5, 1.3);
      }
      c.fillStyle = '#120a08'; c.fillRect(23.4, 26, 2.4, 1.6); c.fillRect(30.2, 26, 2.4, 1.6);
    }
    c.restore();
    c.strokeStyle = col; c.lineWidth = 2; c.beginPath(); c.arc(R, R, R - 1.5, 0, 6.283); c.stroke();
  }
  function charDef(id, name) {
    return CHAR[id] || { name: name || String(id), zh: '', col: avatarCol(id) };
  }
  function updateChars() {
    var pl = G.player, list = pl && pl.characters;
    if (!list || !list.length) { if (el.chars.style.display !== 'none') el.chars.style.display = 'none'; return; }
    if (!chipEls) {
      chipEls = {}; el.chars.innerHTML = ''; el.chars.style.display = '';
      for (var i = 0; i < list.length; i++) {
        var ch = list[i], d = charDef(ch.id, ch.name);
        var chip = $('div', null, 'ui-chip', el.chars);
        var cv = $('canvas', null, '', chip); cv.width = cv.height = 104;
        drawPortrait(cv, ch.id, d.col);
        $('div', null, 'nm', chip, esc(d.zh || ch.name || d.name));
        chip.style.setProperty('--cc', d.col);
        chipEls[ch.id] = chip;
      }
      $('div', null, 'ui-chipkey', el.chars, '<kbd>C</kbd> 切換');
    }
    var cur = pl.current;
    if (cur !== chipCur) {
      chipCur = cur;
      for (var k in chipEls) chipEls[k].classList.toggle('on', k === cur);
    }
    var lock = S().story && S().story.lockSwitch, wl = P() && (P().wanted | 0);
    el.chars.classList.toggle('locked', !!lock || wl > 0);
  }
  function playWipe(id) {
    var pl = G.player, nm = '';
    if (pl && pl.characters) for (var i = 0; i < pl.characters.length; i++) if (pl.characters[i].id === id) nm = pl.characters[i].name;
    var d = charDef(id, nm);
    el.wipe.className = '';
    el.wipe.style.setProperty('--c1', d.col);
    el.wipeName.textContent = d.zh || String(nm || d.name);
    el.wipeSub.textContent = '切換角色';
    void el.wipe.offsetWidth; el.wipe.className = 'on';
    clearTimeout(playWipe._t); playWipe._t = setTimeout(function () { el.wipe.className = ''; }, 1500);
  }

  /* ---------------- Subtitles / interact / robbery / mission failed ---------------- */
  var SUB = { t: 0, key: '', at: 0, obj: null, txt: '' };
  var SPK = { lucia: '#ff6fb5', luna: '#ff6fb5', '露娜': '#ff6fb5', jason: '#3fe0d0', jace: '#3fe0d0', '傑斯': '#3fe0d0' };
  function showSub(d) {
    if (!d) return;
    if (d.clear || !(d.text || d.line)) { SUB.t = 0; el.subs.classList.remove('on'); return; }
    var spId = d.speaker || d.name || '', sp = d.speakerName || spId, tx = d.text || d.line, key = sp + '|' + tx;
    if (key === SUB.key && nowMs() - SUB.at < 1500) return;
    SUB.key = key; SUB.at = nowMs();
    var col = d.color != null ? hexCol(d.color, '#ffd14f') : (SPK[String(spId).toLowerCase()] || SPK[String(sp).toLowerCase()] || '#ffd14f');
    el.subs.innerHTML = (sp ? '<b style="color:' + col + '">' + esc(sp) + '：</b> ' : '') + esc(tx);
    el.subs.classList.add('on');
    SUB.t = d.duration || (d.until && S().time != null ? Math.max(1, d.until - S().time) : 0) || Math.max(2.6, 1.2 + String(tx).length * 0.055);
  }
  function updateSubs(rdt) {
    var sd = S().storyDialogue;
    if (sd && (sd !== SUB.obj || sd.text !== SUB.txt)) { SUB.obj = sd; SUB.txt = sd.text; showSub(sd); }
    else if (!sd && SUB.obj) { SUB.obj = null; SUB.txt = ''; }
    if (SUB.t > 0) { SUB.t -= rdt; if (SUB.t <= 0) el.subs.classList.remove('on'); }
  }
  var ipKey = null;
  function updateInteract() {
    var s = S(), ip = s.interactPrompt, txt = null, key = 'G';
    if (typeof ip === 'string') txt = ip;
    else if (ip && typeof ip === 'object') { txt = ip.text || ip.label || null; if (ip.key) key = ip.key; }
    if (PH.open || S().uiModal || (P() && P().alive === false)) txt = null;
    var k = txt ? key + '|' + txt : '';
    if (k === ipKey) return; ipKey = k;
    if (!txt) { el.iprompt.classList.remove('on'); return; }
    var m = /^\s*([A-Z])\s{1,}(.*)$/.exec(txt), hasKey = true;
    if (m && m[1] === key) txt = m[2];
    else if ((m = /^按\s*([A-Z])\s+(.*)$/.exec(txt)) && m[1] === key) txt = m[2];
    else if (!/^[A-Z]\b/.test(txt) && typeof ip === 'string') hasKey = false; // status text without key ("Keep aiming...")
    var parts = esc(txt).split('  |  ');
    el.iprompt.innerHTML = (hasKey ? '<span class="kc">' + esc(key) + '</span>' : '<span class="kc dot"></span>') + '<span class="tx">' + parts.join('<i></i>') + '</span>';
    replay(el.iprompt, 'on');
  }
  function updateRobbery() {
    var r = S().robbery;
    if (!r || r.active === false) { if (el.rob.style.display !== 'none') el.rob.style.display = 'none'; return; }
    el.rob.style.display = 'block';
    var prog = r.progress != null ? r.progress : (r.duration ? (r.t || 0) / r.duration : 0);
    var aiming = r.phase && r.phase !== 'bag';
    if (aiming && r.aim != null && r.progress === 0) prog = Math.max(0, Math.min(1, 1 - r.aim / 3));
    prog = Math.max(0, Math.min(1, prog || 0));
    el.robFill.style.width = (prog * 100).toFixed(1) + '%';
    el.rob.classList.toggle('aim', !!aiming);
    var lbl = (r.label || (aiming ? '威嚇店員' : '裝錢中')) + (r.shop ? '  —  ' + shopZh(r.shop) : '');
    if (el.robLbl.textContent !== lbl) el.robLbl.textContent = lbl;
  }
  function shopZh(nm) {
    var t = String(nm == null ? '' : nm), w = G.world, L = (w && w.shops) || [];
    for (var i = 0; i < L.length; i++) { var sh = L[i]; if (sh && sh.nameZh && (t === sh.id || (sh.name && t.indexOf(sh.name) === 0))) return sh.nameZh; }
    return t;
  }
  function showMissionFailed(reason) {
    el.mfailR.textContent = reason || '';
    replay(el.mfail, 'on');
    clearTimeout(showMissionFailed._t);
    showMissionFailed._t = setTimeout(function () { el.mfail.classList.remove('on'); }, 3800);
  }

  /* ---------------- Phone ---------------- */
  var PH = { open: false, view: 'home', sel: 0, isel: 0, lockT: 0, unlocked: false, feed: [], unread: 0, tx: [], refT: 0, mapCv: null,
    musicMuted: false, lastHtml: '', calling: false, hintHidden: false };
  var ICON = {
    map: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.6A2.6 2.6 0 1 1 12 6.4a2.6 2.6 0 0 1 0 5.2z" fill="#fff"/></svg>',
    contacts: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4.2" fill="#fff"/><path d="M3.5 21.5c0-4.6 3.8-7.4 8.5-7.4s8.5 2.8 8.5 7.4z" fill="#fff"/></svg>',
    swarmgram: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="17.4" cy="6.6" r="1.3" fill="#fff"/></svg>',
    bank: '<svg viewBox="0 0 24 24"><path d="M12 2 2 7.2V9h20V7.2zM4 10.5h3v7.5H4zm6.5 0h3v7.5h-3zm6.5 0h3v7.5h-3zM2 19.5h20V22H2z" fill="#fff"/></svg>',
    stats: '<svg viewBox="0 0 24 24"><rect x="3.5" y="12" width="4" height="9" rx="1.2" fill="#fff"/><rect x="10" y="7" width="4" height="14" rx="1.2" fill="#fff"/><rect x="16.5" y="3" width="4" height="18" rx="1.2" fill="#fff"/></svg>',
    activities: '<svg viewBox="0 0 24 24"><path d="M5 21V3h2v2h11l-2.2 4L18 13H7v8z" fill="#fff"/></svg>',
    settings: '<svg viewBox="0 0 24 24"><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3M4.8 4.8l2.1 2.1M17.1 17.1l2.1 2.1M4.8 19.2l2.1-2.1M17.1 6.9l2.1-2.1" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="12" r="6.4" fill="none" stroke="#fff" stroke-width="2.4"/><circle cx="12" cy="12" r="2.4" fill="#fff"/></svg>'
  };
  var APPS = [
    { id: 'map', name: '地圖', bg: 'linear-gradient(145deg,#3ddc84,#0c7d61)' },
    { id: 'contacts', name: '聯絡人', bg: 'linear-gradient(145deg,#ffb347,#ff5f3d)' },
    { id: 'swarmgram', name: 'Swarmgram', bg: 'radial-gradient(circle at 30% 110%,#feda75 0,#fa7e1e 25%,#d62976 50%,#962fbf 75%,#4f5bd5 100%)' },
    { id: 'bank', name: '銀行', bg: 'linear-gradient(145deg,#4fa3ff,#1a36a8)' },
    { id: 'stats', name: '統計', bg: 'linear-gradient(145deg,#b58cff,#5321c9)' },
    { id: 'activities', name: '活動', bg: 'linear-gradient(145deg,#ff6a88,#ff2d55)' },
    { id: 'settings', name: '設定', bg: 'linear-gradient(145deg,#a3abbd,#454c5c)' }
  ];
  var DAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
  var IMG_G = ['linear-gradient(170deg,#ff6a88,#ff99ac 45%,#fcb69f)', 'linear-gradient(170deg,#2b5876,#4e4376)', 'linear-gradient(170deg,#f7971e,#ffd200)',
    'linear-gradient(170deg,#0f2027,#2c5364)', 'linear-gradient(170deg,#7a2bff,#ff3cac 60%,#ffb36b)', 'linear-gradient(170deg,#11998e,#38ef7d)'];

  function buildPhone() {
    var ph = $('div', 'ui-phone', '', root);
    var fr = $('div', null, 'ph-frame', ph);
    var sc = $('div', null, 'ph-screen', fr);
    $('div', null, 'ph-island', sc);
    var sb = $('div', null, 'ph-status', sc);
    el.phTime = $('span', null, 'tm', sb, '12:00');
    $('span', null, 'ph-icons', sb, '<i class="sig"><b></b><b></b><b></b><b></b></i>5G<i class="bat"><b></b></i>');
    // home
    var home = $('div', null, 'ph-home', sc);
    var wid = $('div', null, 'ph-widget', home);
    el.phWClock = $('div', null, 'ph-wclock', wid, '12:00');
    el.phWDate = $('div', null, 'ph-wdate', wid, '');
    el.phWLoc = $('div', null, 'ph-wloc', wid, '');
    var grid = $('div', null, 'ph-grid', home);
    el.phApps = [];
    APPS.forEach(function (a, i) {
      var t = $('div', null, 'ph-app', grid);
      var ic = $('div', null, 'ph-ic', t, ICON[a.id]);
      ic.style.background = a.bg;
      $('div', null, 'ph-lbl', t, a.name);
      if (a.id === 'swarmgram') el.phBadge = $('span', null, 'ph-badge', ic, '');
      t.addEventListener('click', function () { PH.sel = i; phSel(); openApp(a.id); });
      t.addEventListener('mouseenter', function () { PH.sel = i; phSel(); });
      el.phApps.push(t);
    });
    $('div', null, 'ph-help', home, '&larr; &rarr; &darr; 選擇 &middot; Enter 開啟 &middot; &uarr;/Esc 關閉');
    // app view
    var av = $('div', null, 'ph-appview', sc);
    el.phApp = av;
    var hd = $('div', null, 'ph-head', av);
    var back = $('div', null, 'ph-back', hd, '&#8249;');
    back.addEventListener('click', phHome);
    el.phTitle = $('div', null, 'ph-title', hd, '');
    el.phBody = $('div', null, 'ph-body', av);
    el.phBody.addEventListener('click', function (e) {
      var t = e.target; while (t && t !== el.phBody && !(t.classList && t.classList.contains('ph-item'))) t = t.parentNode;
      if (!t || t === el.phBody) return;
      var items = el.phBody.querySelectorAll('.ph-item');
      for (var i = 0; i < items.length; i++) if (items[i] === t) { PH.isel = i; phItemSel(); phActivate(); break; }
    });
    // calling overlay + flash
    el.phCall = $('div', null, 'ph-call', sc, '');
    el.phFlash = $('div', null, 'ph-flash', sc, '');
    // lock screen
    var lock = $('div', null, 'ph-lock', sc);
    el.phLock = lock;
    el.phLClock = $('div', null, 'ph-lclock', lock, '12:00');
    el.phLDate = $('div', null, 'ph-ldate', lock, '');
    el.phLNote = $('div', null, 'ph-lnote', lock, '');
    $('div', null, 'ph-swipe', lock, '向上滑動以開啟');
    lock.addEventListener('click', unlockPhone);
    var bar = $('div', null, 'ph-homebar', sc);
    bar.addEventListener('click', function () { if (!PH.unlocked) unlockPhone(); else phHome(); });
    el.phone = ph;
    seedPosts();
  }

  function canOpenPhone() {
    var s = S(), p = s.player;
    return s.running && !s.paused && !s.chatOpen && !s.uiModal && (!p || p.alive !== false) && !(s.weaponWheel && s.weaponWheel.open) && !mapHeld;
  }
  function openPhone() {
    if (PH.open) return;
    PH.open = true; S().phoneOpen = true;
    PH.unlocked = false; PH.lockT = 0.8;
    el.phLock.classList.remove('up');
    el.phApp.classList.remove('on'); PH.view = 'home';
    el.phCall.classList.remove('on'); PH.calling = false;
    var n = PH.feed[0];
    el.phLNote.innerHTML = PH.unread && n ? '<b>Swarmgram</b> · ' + PH.unread + ' 則新貼文<br><span>' + esc(n.author) + ': ' + esc(String(n.text).slice(0, 60)) + '</span>' : '';
    el.phLNote.style.display = PH.unread ? '' : 'none';
    phSel(); phClock(true);
    el.phone.classList.add('on');
    if (document.exitPointerLock) { try { document.exitPointerLock(); } catch (e) { } }
    if (G.emit) G.emit('phone', { open: true });
  }
  function closePhone(noLock) {
    if (!PH.open) return;
    v8Leave();
    PH.open = false; S().phoneOpen = false;
    el.phone.classList.remove('on');
    if (G.emit) G.emit('phone', { open: false });
    var s = S();
    if (!noLock && s.running && !s.paused) lockPointer();
  }
  function unlockPhone() { PH.unlocked = true; PH.lockT = 0; el.phLock.classList.add('up'); }
  function phSel() { for (var i = 0; i < el.phApps.length; i++) el.phApps[i].classList.toggle('sel', i === PH.sel); var se = el.phApps[PH.sel]; if (se && se.scrollIntoView) { try { se.scrollIntoView({ block: 'nearest' }); } catch (e) { } } }
  function phHome() { v8Leave(); PH.view = 'home'; el.phApp.classList.remove('on'); PH.mapCv = null; }
  function openApp(id) {
    var a = null; for (var i = 0; i < APPS.length; i++) if (APPS[i].id === id) a = APPS[i];
    if (!a) return;
    if (!PH.unlocked) unlockPhone();
    PH.view = id; PH.isel = 0; PH.lastHtml = '';
    el.phTitle.innerHTML = id === 'swarmgram' ? '<span class="sg">Swarmgram</span>' : a.name;
    el.phApp.className = 'ph-appview on app-' + id;
    if (id === 'swarmgram') { PH.unread = 0; syncBadge(); }
    renderApp(true);
    el.phBody.scrollTop = 0;
  }
  function phFlash(msg) {
    el.phFlash.textContent = msg; replay(el.phFlash, 'on');
    clearTimeout(phFlash._t); phFlash._t = setTimeout(function () { el.phFlash.classList.remove('on'); }, 2200);
  }
  function syncBadge() {
    if (!el.phBadge) return;
    el.phBadge.textContent = PH.unread > 9 ? '9+' : String(PH.unread);
    el.phBadge.classList.toggle('on', PH.unread > 0);
  }
  function gameDay() { return Math.floor(((S().time || 0) / 240)) ; }
  function phClock(force) {
    var t = clockStr;
    if (!force && el.phTime.textContent === t) return;
    el.phTime.textContent = t; el.phWClock.textContent = t; el.phLClock.textContent = t;
    var dy = DAYS[(gameDay() + 4) % 7] + ' · 第 ' + (gameDay() + 1) + ' 天';
    el.phWDate.textContent = dy; el.phLDate.textContent = dy;
    var p = P(); if (p && p.pos) { var z = zoneInfo(p.pos.x, p.pos.z); el.phWLoc.textContent = zoneZh(z) + ' · 索拉拉州'; }
  }

  // ---- app content ----
  function ago(t) {
    var s = (nowMs() - t) / 1000; if (s < 60) return '剛剛';
    var m = s / 60; if (m < 60) return Math.floor(m) + ' 分鐘前';
    var h = m / 60; if (h < 24) return Math.floor(h) + ' 小時前';
    return Math.floor(h / 24) + ' 天前';
  }
  function kfmt(n) {
    n = n || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(n | 0);
  }
  function avatar(name, size) {
    return '<span class="ph-av" style="background:' + avatarCol(name) + (size ? ';width:' + size + 'px;height:' + size + 'px;line-height:' + size + 'px;font-size:' + Math.round(size * 0.38) + 'px' : '') + '">' + esc(initials(name)) + '</span>';
  }
  function richText(t) {
    return esc(t).replace(/(^|\s)(#[A-Za-z0-9_À-￿]+)/g, '$1<span class="ph-tag">$2</span>').replace(/(^|\s)(@[A-Za-z0-9_.]+)/g, '$1<span class="ph-tag">$2</span>');
  }
  function getContacts() {
    var st = G.story, list = null;
    if (st) {
      try { if (typeof st.getContacts === 'function') list = st.getContacts(); } catch (e) { list = null; }
      if (!list && Array.isArray(st.contacts)) list = st.contacts;
    }
    if (!list || !list.length) list = [{ name: '露娜', handle: '@lucia' }, { name: '傑斯', handle: '@jason' }, { name: '媽媽' }];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i]; if (!c) continue;
      var mid = c.missionId != null ? c.missionId : (typeof c.mission === 'string' ? c.mission : (c.mission && c.mission.id));
      out.push({ name: c.name || c.id || '?', handle: c.handle || '', mid: mid || null,
        title: c.missionTitle || (c.mission && c.mission.title) || '', desc: c.desc || '', available: c.available !== false });
    }
    return out;
  }
  function missionCount() {
    var st = G.story;
    if (st && typeof st.missionList === 'function') {
      try { var l = st.missionList(), d = 0; for (var i = 0; i < l.length; i++) if (l[i].done) d++; return d + ' / ' + l.length; } catch (e) { }
    }
    return null;
  }
  function musicMuted() {
    var a = G.audio;
    if (a) {
      if (typeof a.isMusicMuted === 'function') { try { return !!a.isMusicMuted(); } catch (e) { } }
      if (typeof a.musicMuted === 'boolean') return a.musicMuted;
      if (typeof a.muted === 'boolean') return a.muted;
    }
    return PH.musicMuted;
  }
  function prettyKey(k) { var s = String(k).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'); return s.charAt(0).toUpperCase() + s.slice(1); }
  function fmtTime(sec) { sec = Math.max(0, sec | 0); var h = (sec / 3600) | 0, m = ((sec % 3600) / 60) | 0, s = sec % 60; return (h ? h + ' 小時 ' : '') + m + ' 分 ' + (s < 10 ? '0' : '') + s + ' 秒'; }
  var STAT_ZH = { stunts: '特技跳躍次數', shards: '霓虹碎片', jobsDone: '完成活動數', racesWon: '賽車獲勝', hijacks: '劫車次數', styleEarned: '花式駕駛獎金', bountiesDone: '完成懸賞數', kills: '擊殺數', missionsDone: '完成任務數', robberies: '搶劫次數', timePlayed: '遊玩時間', distanceDriven: '駕駛距離', wantedMax: '最高通緝等級', deaths: '死亡次數', busted: '被逮捕次數' };
  function statName(k) { return STAT_ZH[k] || prettyKey(k); }
  function fmtStat(k, v) {
    if (typeof v !== 'number') return esc(v);
    if (k === 'shards') return v + ' / 20';
    if (/dist|meter|metre/i.test(k)) return v >= 1000 ? (v / 1000).toFixed(1) + ' 公里' : Math.round(v) + ' 公尺';
    if (/time|secs|seconds|played/i.test(k)) return fmtTime(v);
    if (/money|cash|earn|spent|loot/i.test(k)) return '$' + fmt(v);
    if (/wanted/i.test(k)) return v + ' ★';
    return v % 1 === 0 ? fmt(v) : v.toFixed(1);
  }
  function appHtml(id) {
    var h = '', i, s = S(), p = s.player || {};
    if (V8APP[id]) return V8APP[id].html();
    if (id === 'bank') return bankHtml(p);
    if (id === 'map') {
      return '<canvas class="ph-map" width="268" height="380"></canvas><div class="ph-maploc"></div>';
    } else if (id === 'contacts') {
      var cs = getContacts(), busy = storyActive();
      h += '<div class="ph-sec">' + (busy ? '任務進行中' : '我的最愛') + '</div>';
      for (i = 0; i < cs.length; i++) {
        var c = cs[i], stt = busy ? '<em class="busy">忙線中</em>' : (c.mid && c.available ? '<em class="call">任務</em>' : (c.mid ? '<em class="wait">稍後</em>' : '<em>撥打</em>'));
        h += '<div class="ph-item ph-contact">' + avatar(c.name, 40) + '<div class="ci"><b>' + esc(c.name) + '</b><small>' +
          esc(c.title ? '任務：' + c.title : (c.desc || c.handle || '手機')) + '</small></div>' + stt + '</div>';
      }
      var mc = missionCount(); if (mc) h += '<div class="ph-foot">主線進度 ' + mc + '</div>';
      h += v8ContactsHtml();
      return h;
    } else if (id === 'swarmgram') {
      h += '<div class="ph-stories">';
      var seen = {}, n = 0;
      for (i = 0; i < PH.feed.length && n < 6; i++) { var a = PH.feed[i].author; if (seen[a]) continue; seen[a] = 1; n++; h += '<span class="st">' + avatar(a, 44) + '<small>' + esc(String(a).split(' ')[0]) + '</small></span>'; }
      h += '</div>';
      for (i = 0; i < PH.feed.length; i++) {
        var q = PH.feed[i];
        h += '<div class="ph-item ph-post"><div class="hd">' + avatar(q.author, 32) + '<div><b>' + esc(q.author) + '</b>' + (q.verified ? '<span class="vf">✓</span>' : '') +
          '<small>' + esc(q.handle) + ' · ' + ago(q.t) + '</small></div></div>' +
          (q.img != null ? '<div class="img" style="background:' + IMG_G[q.img % IMG_G.length] + '"><svg viewBox="0 0 300 160" preserveAspectRatio="xMidYMax slice"><path d="' + q.palm + '" fill="rgba(10,3,20,.75)"/></svg></div>' : '') +
          '<div class="tx">' + richText(q.text) + (q.tag && String(q.text).indexOf('#' + q.tag) < 0 ? ' <span class="ph-tag">#' + esc(q.tag) + '</span>' : '') + '</div>' +
          '<div class="ac"><span class="lk' + (q.liked ? ' on' : '') + '">♥ ' + kfmt(q.likes + (q.liked ? 1 : 0)) + '</span><span>◯ ' + kfmt(q.cm) + '</span><span>➦</span></div></div>';
      }
      return h;
    } else if (id === 'bank') {
      h += '<div class="ph-card"><small>索拉拉聯邦銀行 · 活期帳戶</small><div class="bal">$' + fmt(p.money) + '</div><small>•••• 2026 &nbsp; ' + esc(bankOwner()) + '</small></div>';
      h += '<div class="ph-sec">近期交易</div>';
      if (!PH.tx.length) h += '<div class="ph-empty">目前沒有交易紀錄</div>';
      for (i = 0; i < PH.tx.length; i++) {
        var t = PH.tx[i];
        h += '<div class="ph-item ph-tx"><span class="ic ' + (t.a > 0 ? 'p' : 'n') + '">' + (t.a > 0 ? '+' : '−') + '</span><div class="ci"><b>' + esc(t.l) + '</b><small>' + ago(t.t) + '</small></div><em class="' + (t.a > 0 ? 'p' : 'n') + '">' + (t.a > 0 ? '+$' : '−$') + fmt(Math.abs(t.a)) + '</em></div>';
      }
      return h;
    } else if (id === 'stats') {
      var st = s.stats || {}, rows = [];
      for (var k in st) if (Object.prototype.hasOwnProperty.call(st, k) && (typeof st[k] === 'number' || typeof st[k] === 'string')) rows.push([statName(k), fmtStat(k, st[k])]);
      rows.push(['已完成支線', fmt(mission.done)]);
      var svr = v8s(); if (svr) rows.unshift(['聲望', esc(svr.repTitle()) + '（' + svr.rep() + '）']);
      rows.push(['最高現金', '$' + fmt(best)]);
      if (!st.timePlayed && s.time != null) rows.push(['本次遊玩時間', fmtTime(s.time)]);
      var mcs = missionCount(); if (mcs) rows.unshift(['主線任務', mcs]);
      h += '<div class="ph-sec">生涯</div>';
      for (i = 0; i < rows.length; i++) h += '<div class="ph-item ph-row"><span>' + esc(rows[i][0]) + '</span><b>' + rows[i][1] + '</b></div>';
      return h;
    } else if (id === 'activities') {
      var info = (G.story && G.story.getActivities) ? G.story.getActivities() : null;
      if (!info) return '<div class="ph-empty">目前無法取得活動資料</div>';
      h += '<div class="ph-sec">' + (info.current ? '進行中：' + esc(info.current.title) : '街頭活動（Enter 開始）') + '</div>';
      for (i = 0; i < info.activities.length; i++) {
        var ac = info.activities[i];
        h += '<div class="ph-item ph-contact">' + avatar(ac.title, 40) + '<div class="ci"><b>' + esc(ac.title) + '</b><small>' +
          esc(ac.active ? '進行中・點選放棄' : (ac.available ? ac.desc + '・' + ac.reward : ac.why + '・' + ac.desc)) + '</small></div>' +
          (ac.active ? '<em class="busy">放棄</em>' : ac.available ? '<em class="call">開始</em>' : '<em class="wait">不可</em>') + '</div>';
      }
      h += '<div class="ph-sec">每日懸賞</div>';
      for (i = 0; i < info.bounties.length; i++) {
        var bo = info.bounties[i];
        h += '<div class="ph-item ph-row"><span>' + esc(bo.text) + '（' + bo.progress + '/' + bo.target + '）</span><b>' + (bo.done ? '✓ 已領取' : '$' + fmt(bo.reward)) + '</b></div>';
      }
      h += '<div class="ph-sec">收集與成就</div>';
      h += '<div class="ph-item ph-row"><span>霓虹碎片</span><b>' + info.shards.got + ' / ' + info.shards.total + '</b></div>';
      h += '<div class="ph-item ph-row"><span>特技跳躍</span><b>' + fmt(info.stats.stunts) + '</b></div>';
      h += '<div class="ph-item ph-row"><span>賽車獲勝</span><b>' + fmt(info.stats.racesWon) + '</b></div>';
      h += '<div class="ph-foot">提示：賽車、載客需先坐進車內；碎片散落在城市各處</div>';
      return h;
    } else if (id === 'settings') {
      var q2 = (G.settings && G.settings.quality) || 'high', mm = musicMuted();
      h += '<div class="ph-sec">顯示</div>';
      h += '<div class="ph-item ph-set" data-k="q"><span>畫質</span><em class="tg ' + (q2 === 'low' ? '' : 'on') + '">' + ((G.qualityNames && G.qualityNames[q2]) || (q2 === 'high' ? '高' : '低')) + '</em></div>';
      h += '<div class="ph-item ph-set" data-k="h"><span>操作提示</span><em class="tg ' + (PH.hintHidden ? '' : 'on') + '">' + (PH.hintHidden ? '關' : '開') + '</em></div>';
      h += '<div class="ph-item ph-set" data-k="c"><span>過場動畫</span><em class="tg ' + (cutsceneOn() ? 'on' : '') + '">' + (cutsceneOn() ? '開' : '關') + '</em></div>';
      h += '<div class="ph-sec">音訊</div>';
      h += '<div class="ph-item ph-set" data-k="m"><span>音樂</span><em class="tg ' + (mm ? '' : 'on') + '">' + (mm ? '靜音' : '開') + '</em></div>';
      h += '<div class="ph-sec">遊戲</div>';
      h += '<div class="ph-item ph-set red" data-k="r"><span>重新開始</span><em>↻</em></div>';
      h += '<div class="ph-foot">GTA-SWARM VI · 索拉拉版 v6</div>';
      return h;
    }
    return '';
  }
  function renderApp(force) {
    if (PH.view === 'home') return;
    var h = appHtml(PH.view);
    if (!force && h === PH.lastHtml) return;
    PH.lastHtml = h;
    var sc = el.phBody.scrollTop;
    el.phBody.innerHTML = h;
    if (!force) el.phBody.scrollTop = sc;
    PH.mapCv = PH.view === 'map' ? el.phBody.querySelector('canvas') : null;
    phItemSel(true);
    if (V8APP[PH.view] && V8APP[PH.view].after) V8APP[PH.view].after(el.phBody);
  }
  function phItemSel(noScroll) {
    var items = el.phBody.querySelectorAll('.ph-item');
    if (PH.isel >= items.length) PH.isel = Math.max(0, items.length - 1);
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('sel', i === PH.isel);
    if (!noScroll && items[PH.isel] && items[PH.isel].scrollIntoView) { try { items[PH.isel].scrollIntoView({ block: 'nearest' }); } catch (e) { } }
  }
  function phActivate() {
    var items = el.phBody.querySelectorAll('.ph-item'), it = items[PH.isel];
    if (!it) return;
    if (V8APP[PH.view] && V8APP[PH.view].act) { V8APP[PH.view].act(PH.isel, it); return; }
    if (PH.view === 'bank') { if (BANK_ACTS[PH.isel]) { phFlash(BANK_ACTS[PH.isel][1]()); renderApp(); } return; }
    if (PH.view === 'contacts') { var cs = getContacts(); if (cs[PH.isel]) callContact(cs[PH.isel]); else v8ContactAct(PH.isel - cs.length); }
    else if (PH.view === 'activities') {
      var inf = G.story && G.story.getActivities ? G.story.getActivities() : null, ai = inf && inf.activities[PH.isel];
      if (ai) {
        if (!ai.active && !ai.available) { phFlash(ai.why || '目前不可進行'); return; }
        var okA = G.story.startActivity(ai.id);
        if (okA && !ai.active) { closePhone(); return; }
        renderApp(true);
      }
    }
    else if (PH.view === 'swarmgram') { var q = PH.feed[PH.isel]; if (q) { q.liked = !q.liked; renderApp(); } }
    else if (PH.view === 'settings') {
      var k = it.getAttribute('data-k');
      if (k === 'q') toggleQuality();
      else if (k === 'c') toggleCutscenes();
      else if (k === 'm') { var m = !musicMuted(); PH.musicMuted = m; if (G.audio && typeof G.audio.setMusicMuted === 'function') { try { G.audio.setMusicMuted(m); } catch (e) { } } }
      else if (k === 'h') { PH.hintHidden = !PH.hintHidden; el.hint.style.display = PH.hintHidden ? 'none' : ''; }
      else if (k === 'r') { location.reload(); return; }
      renderApp();
    }
  }
  function callContact(c) {
    if (PH.calling) return;
    if (storyActive()) { phFlash('忙線中，請先完成目前的任務'); return; }
    PH.calling = true;
    el.phCall.innerHTML = avatar(c.name, 92) + '<b>' + esc(c.name) + '</b><small>撥號中…</small><span class="hang">✕</span>';
    el.phCall.classList.add('on');
    el.phCall.querySelector('.hang').addEventListener('click', function (e) { e.stopPropagation(); PH.calling = false; el.phCall.classList.remove('on'); });
    setTimeout(function () {
      if (!PH.calling) return;
      PH.calling = false;
      var st = G.story, ok = false;
      if (c.mid && st && typeof st.startMission === 'function') {
        try { ok = st.startMission(c.mid) !== false; } catch (e) { ok = false; }
        if (ok) { el.phCall.classList.remove('on'); closePhone(); return; }
        el.phCall.querySelector('small').textContent = '現在不方便通話';
        phFlash((P() && P().wanted > 0) ? '先甩掉警察再說' : c.name + '暫時沒有任務給你');
      } else {
        el.phCall.querySelector('small').textContent = c.mid ? '無人接聽' : '語音信箱';
        phFlash(c.title ? c.name + '：「現在不行。」' : c.name + '沒有接電話');
      }
      setTimeout(function () { el.phCall.classList.remove('on'); }, 900);
    }, 1300);
  }
  function drawPhoneMap() {
    var cv = PH.mapCv; if (!cv) return;
    var c = cv.getContext('2d'), W = cv.width, Hh = cv.height, p = P(); if (!p || !p.pos) return;
    var tc = terrain(), ext = TER.cv ? TER.ext : worldHalf() * 1.12, k = Hh / (ext * 1.2);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#1b5692'; c.fillRect(0, 0, W, Hh);
    c.save(); c.translate(W / 2, Hh / 2); c.scale(k, k); c.translate(-p.pos.x, -p.pos.z);
    if (tc) c.drawImage(tc, -ext, -ext, ext * 2, ext * 2);
    drawSearch(c, 2 / k);
    var op = objectivePos();
    if (op) { c.fillStyle = '#ffd23c'; c.strokeStyle = '#000'; c.lineWidth = 1.5 / k; c.beginPath(); c.arc(op.x, op.z, 6 / k, 0, 6.3); c.fill(); c.stroke(); }
    c.restore();
    drawBlips(c, p.pos.x, p.pos.z, W / 2, Hh / 2, k, 1, 0, 0, false);
    c.save(); c.translate(W / 2, Hh / 2); c.rotate(H.bearing * Math.PI / 180);
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, -9); c.lineTo(7, 8); c.lineTo(0, 4); c.lineTo(-7, 8); c.closePath(); c.fill(); c.stroke();
    c.restore();
    var loc = el.phBody.querySelector('.ph-maploc'), z = zoneInfo(p.pos.x, p.pos.z);
    var txt = zoneZh(z) + ' — ' + streetAt(p.pos.x, p.pos.z);
    if (loc && loc.textContent !== txt) loc.textContent = txt;
  }
  function phKey(code) {
    if (!PH.unlocked) { unlockPhone(); if (code === 'Enter' || code === 'NumpadEnter') return; }
    if (PH.calling) { if (code === 'Backspace') { PH.calling = false; el.phCall.classList.remove('on'); } return; }
    var n = APPS.length;
    if (PH.view === 'home') {
      if (code === 'ArrowLeft') PH.sel = (PH.sel - 1 + n) % n;
      else if (code === 'ArrowRight') PH.sel = (PH.sel + 1) % n;
      else if (code === 'ArrowDown') PH.sel = PH.sel + 3 < n ? PH.sel + 3 : PH.sel % 3;
      else if (code === 'Enter' || code === 'NumpadEnter') { openApp(APPS[PH.sel].id); return; }
      else if (code === 'Backspace') { closePhone(); return; }
      phSel(); return;
    }
    var cnt = el.phBody.querySelectorAll('.ph-item').length;
    if (code === 'Backspace' || (code === 'ArrowLeft' && PH.isel <= 0)) { phHome(); return; }
    if (!cnt) { if (code === 'ArrowDown') el.phBody.scrollTop += 60; return; }
    if (code === 'ArrowDown' || code === 'ArrowRight') PH.isel = Math.min(cnt - 1, PH.isel + 1);
    else if (code === 'ArrowLeft') PH.isel = Math.max(0, PH.isel - 1);
    else if (code === 'Enter' || code === 'NumpadEnter') { phActivate(); return; }
    phItemSel();
  }

  // ---- social feed + toasts ----
  function addPost(d, agoMin) {
    if (!d) return;
    var author = d.author || d.name || '匿名網友', hs = hashStr(author + d.text), h = d.handle || ('@' + (String(author).toLowerCase().replace(/[^a-z0-9]+/g, '') || ('user' + (hs % 9000 + 1000))));
    if (h.charAt(0) !== '@') h = '@' + h;
    var q = { author: author, handle: h, text: d.text || '', likes: d.likes != null ? d.likes | 0 : 20 + hs % 4000, tag: d.tag || '',
      t: nowMs() - (agoMin || 0) * 60000, liked: false, cm: (hs >> 3) % 300, verified: /news|live|pd|swarmgram|daily|weather|新聞|日報|氣象|警|官方/i.test(author + h),
      img: (d.img || (hs % 5 < 2)) ? hs % IMG_G.length : null };
    if (q.img != null) q.palm = palmPath(60 + hs % 180, 175, 120 + hs % 30, (hs % 50) - 25, 7);
    PH.feed.unshift(q);
    if (PH.feed.length > 50) PH.feed.length = 50;
    if (agoMin == null) {
      if (!(PH.open && PH.view === 'swarmgram')) { PH.unread++; syncBadge(); }
      if (!PH.open) toast(q);
      else if (PH.view === 'swarmgram') { PH.isel++; renderApp(); }
    }
  }
  function seedPosts() {
    var seeds = [
      [{ author: 'Swarmgram', handle: 'swarmgram', text: '歡迎來到索拉拉！快來分享你最精彩的時刻 #GTASwarmVI', likes: 120400 }, 240],
      [{ author: '露娜', handle: 'lucia.unbothered', text: '重新開始，還是同一座城市。 #家人 #霓虹灣', likes: 880, img: 1 }, 150],
      [{ author: '索拉拉氣象', handle: 'leowx', text: '今晚日落時間 7:58，濕度：爆表。 #霓虹灣 #索拉拉', likes: 9100 }, 95],
      [{ author: '瑪莉索', handle: 'dockqueen_mari', text: '到底是誰把快艇停在高速公路上，它到現在還在那裡耶 #索拉拉', likes: 5300, img: 1 }, 41],
      [{ author: '阿肯', handle: 'kennyp_flips', text: '買了一台水上摩托車，現在放在我家客廳，請不要再問了 #船生活', likes: 1203, img: 1 }, 18],
      [{ author: '霓虹海灘日報', handle: 'neonbeachdaily', text: '海洋大道某飯店泳池又出現鱷魚，經理表示牠「有付房錢」。 #只有索拉拉才有', likes: 48200 }, 4]
    ];
    for (var i = 0; i < seeds.length; i++) addPost(seeds[i][0], seeds[i][1]);
  }
  function toast(q) {
    while (el.toasts.childNodes.length >= 3) el.toasts.removeChild(el.toasts.firstChild);
    var t = $('div', null, 'ui-toast', el.toasts,
      '<div class="ti"><span class="sgi">' + ICON.swarmgram + '</span><b>SWARMGRAM</b><small>剛剛</small></div>' +
      '<div class="tb">' + avatar(q.author, 30) + '<p><b>' + esc(q.author) + '</b> ' + esc(String(q.text).slice(0, 90)) + (String(q.text).length > 90 ? '…' : '') + '</p></div>');
    setTimeout(function () { t.classList.add('out'); }, 4300);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 4900);
  }

  // ---- bank transactions ----
  var lastTag = { l: '', t: -1e9 };
  function tagMoney(l) { lastTag.l = l; lastTag.t = nowMs(); }
  function bankOwner() {
    var cur = G.player && G.player.current, d = cur && CHAR[cur];
    return d && d.zh ? d.zh + '的帳戶' : '聯名帳戶';
  }
  function pushTx(a) {
    var l = (nowMs() - lastTag.t < 1500 && lastTag.l) ? lastTag.l : null;
    if (!l) {
      var r = S().robbery;
      if (a > 0 && r) l = '商店搶劫' + (r.shop ? ' — ' + shopZh(r.shop) : '');
      else l = a > 0 ? (a <= 60 ? '拾取現金' : '存款') : (a >= -12 ? '零食' : '刷卡消費');
    }
    PH.tx.unshift({ a: a, l: l, t: nowMs() });
    if (PH.tx.length > 30) PH.tx.length = 30;
  }

  /* ---------------- HUD update ---------------- */
  function addDelta(n) {
    var d = $('div', null, 'ui-delta ' + (n > 0 ? 'p' : 'n'), el.deltas, (n > 0 ? '+$' : '-$') + fmt(Math.abs(n)));
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1900);
  }
  function hurtFlash() {
    var t = nowMs(); if (t - hurtAt < 120) return; hurtAt = t;
    el.vig.classList.remove('hurt'); void el.vig.offsetWidth; el.vig.classList.add('hurt');
  }
  function toastDistrict(name, zh) {
    el.dtoast.innerHTML = esc(zh || DIST_CN[name] || name) + '<small>索拉拉州</small>';
    el.dtoast.classList.remove('on'); void el.dtoast.offsetWidth; el.dtoast.classList.add('on');
  }
  function addFeed(text) {
    var l = $('div', null, 'ui-feedline ui-shadow', el.feed); l.textContent = text;
    while (el.feed.childNodes.length > 5) el.feed.removeChild(el.feed.firstChild);
    setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 4600);
  }

  /* ---------------- v7: armor bar, regen hint, +$ popups (CSS injected here) ---------------- */
  function buildV7Hud(hud) {
    var st = document.createElement('style');
    st.textContent = '#v7-armor{position:absolute;left:304px;bottom:60px;width:104px;opacity:0;transition:opacity .3s;font:700 11px Arial,"Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif;color:#9fd0ff;text-shadow:0 1px 2px #000;pointer-events:none}' +
      '#v7-armor.on{opacity:1}#v7-armor .bar{height:9px;background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.35);border-radius:5px;overflow:hidden;margin-top:2px}' +
      '#v7-armor i{display:block;height:100%;width:0;background:linear-gradient(90deg,#2a7fff,#7cc4ff);transition:width .2s}' +
      '#v7-regen{position:absolute;left:304px;bottom:34px;font:700 12px Arial,"Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif;color:#7dffa0;text-shadow:0 1px 2px #000;opacity:0;transition:opacity .3s;pointer-events:none}' +
      '#v7-regen.on{opacity:.95;animation:v7pulse 1.2s infinite}@keyframes v7pulse{50%{opacity:.5}}' +
      '#v7-pops{position:absolute;right:24%;top:36%;width:340px;pointer-events:none;display:flex;flex-direction:column;align-items:flex-end;gap:2px}' +
      '.v7-pop{font:900 20px Arial,"Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif;color:#ffe27a;text-shadow:0 2px 4px #000;animation:v7up 1.9s forwards;white-space:nowrap}' +
      '.v7-pop.fin{font-size:26px;color:#4be3a0}@keyframes v7up{0%{opacity:0;transform:translateY(12px)}12%{opacity:1}100%{opacity:0;transform:translateY(-44px)}}' +
      '@media (max-width:760px){#v7-armor{left:216px;bottom:44px}#v7-regen{left:216px;bottom:24px}}';
    document.head.appendChild(st);
    el.v7arm = $('div', 'v7-armor', '', hud, '防彈衣<div class="bar"><i></i></div>');
    el.v7armFill = el.v7arm.querySelector('i');
    el.v7regen = $('div', 'v7-regen', '', hud, '回復中 +3/秒');
    el.v7pops = $('div', 'v7-pops', '', hud);
  }
  function v7Place() {
    // sit directly above the health ring wherever style.css puts it
    var r = el.ring, hud = el.hud; if (!r || !hud) return;
    var key = r.offsetLeft + '/' + r.offsetTop + '/' + r.offsetWidth + '/' + hud.clientHeight;
    if (key === v7Place.k) return; v7Place.k = key;
    var b = (hud.clientHeight - r.offsetTop + 4) + 'px';
    el.v7arm.style.left = r.offsetLeft + 'px'; el.v7arm.style.bottom = b; el.v7arm.style.width = Math.max(78, r.offsetWidth) + 'px';
    el.v7regen.style.left = r.offsetLeft + 'px'; el.v7regen.style.bottom = (hud.clientHeight - r.offsetTop + 28) + 'px';
  }
  function v7Hud(p) {
    v7Place();
    var a = p.armor || 0, on = a > 0.5;
    if (el.v7arm.classList.contains('on') !== on) el.v7arm.classList.toggle('on', on);
    if (on) { var w = Math.max(0, Math.min(100, a / (p.maxArmor || 100) * 100)).toFixed(0) + '%'; if (el.v7armFill.style.width !== w) el.v7armFill.style.width = w; }
    var rg = !!(p.regen && p.alive !== false && p.hp < (p.maxHp || 100));
    if (el.v7regen.classList.contains('on') !== rg) el.v7regen.classList.toggle('on', rg);
  }
  function v7Pop(d) {
    if (!d || !el.v7pops) return;
    var e = $('div', null, 'v7-pop' + (d.final ? ' fin' : ''), el.v7pops);
    e.textContent = (d.text || '') + (d.amount ? '  +$' + fmt(d.amount) : '') + (!d.final && d.combo > 1 ? '  x' + d.combo : '');
    while (el.v7pops.childNodes.length > 5) el.v7pops.removeChild(el.v7pops.firstChild);
    setTimeout(function () { if (e.parentNode) e.parentNode.removeChild(e); }, 1950);
  }

  function updateHUD(dt) {
    var s = S(), p = s.player; if (!p) return;

    // health ring + vignette
    var hp = Math.max(0, p.hp), mx = p.maxHp || 100, pct = Math.max(0, Math.min(1, hp / mx));
    drawRing(hp, mx, p.armor != null ? p.armor : null, p.maxArmor);
    v7Hud(p);
    if (lastHp !== null && hp < lastHp - 0.5) hurtFlash();
    lastHp = hp;
    var low = pct < 0.3 && p.alive !== false;
    el.vig.classList.toggle('low', low);

    // money (+ bank ledger)
    if (p.money !== lastMoney) {
      el.money.textContent = '$' + fmt(p.money);
      if (lastMoney !== null) {
        var dlt = Math.round((p.money || 0) - lastMoney);
        if (dlt !== 0) { addDelta(dlt); pushTx(dlt); }
        replay(el.money, 'pop');
      }
      lastMoney = p.money;
      if ((p.money || 0) > best) { best = Math.floor(p.money); bestDirty = true; }
    }
    if (bestDirty) { bestSaveT -= dt; if (bestSaveT <= 0) { saveBest(); bestSaveT = 3; } }

    // wanted
    var wl = p.wanted | 0;
    for (var i = 0; i < 5; i++) el.starEls[i].classList.toggle('on', i < wl);
    var searching = false;
    if (wl > 0) {
      if (s.search !== undefined) searching = !!s.search; // v4: AI reports the search circle
      else {
        searching = true;
        var near = 45 * 45, lists = [s.cops, s.vehicles];
        for (var a = 0; a < 2 && searching; a++) {
          var L = lists[a] || [];
          for (var k = 0; k < L.length; k++) {
            var o = L[k];
            if (!o || !o.pos || (a === 1 && !o.isCop) || o.dead || o.alive === false) continue;
            var dx = o.pos.x - p.pos.x, dz = o.pos.z - p.pos.z;
            if (dx * dx + dz * dz < near) { searching = false; break; }
          }
        }
      }
    }
    el.stars.classList.toggle('flash', searching);
    el.cueHeli.classList.toggle('on', wl >= 4 || !!(s.helis && s.helis.length));
    el.cueRoad.classList.toggle('on', wl >= 5);

    // clock + district/zone
    var tod = s.timeOfDay == null ? 0.35 : s.timeOfDay, hrs = ((tod % 1) + 1) % 1 * 24;
    var hh = Math.floor(hrs), mm = Math.floor((hrs - hh) * 60);
    clockStr = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    el.clock.textContent = clockStr;
    var zi = zoneInfo(p.pos.x, p.pos.z), dn = zi.name || zi.id || '';
    if (dn !== lastDistrict) {
      if (lastDistrict) toastDistrict(dn, zoneZh(zi));
      lastDistrict = dn;
      el.district._st = '';
    }
    var stn = streetAt(p.pos.x, p.pos.z);
    if (el.district._st !== stn) { el.district._st = stn; el.district.innerHTML = esc(zoneZh(zi)) + '<small>' + esc(stn) + '</small>'; }

    // radio toast
    var rd = s.radio;
    if (rd && rd.name !== lastRadio) {
      if (lastRadio !== null && rd.name) { el.radio.textContent = '♪ ' + rd.name; el.radio.classList.remove('on'); void el.radio.offsetWidth; el.radio.classList.add('on'); }
      lastRadio = rd.name;
    }

    // weapon / speed
    var pl = G.player, wp = pl && pl.weapon, am = pl && pl.ammo, veh = p.vehicle;
    if (veh) {
      el.spanel.style.display = 'block'; el.wpanel.style.display = 'none'; el.speed.style.display = 'block';
      el.speed.innerHTML = Math.round(Math.abs(veh.speed || 0) * 3.6) + '<small>' + (veh.type === 'boat' ? '節' : 'km/h') + '</small>';
    } else {
      el.spanel.style.display = 'none'; el.wpanel.style.display = 'block';
      var wid = wp ? wp.id : 'pistol';
      if (wid !== lastWeaponId) { lastWeaponId = wid; drawWeaponIcon(wid); el.wname.textContent = wpnZh(wp) || String(wid); }
      var melee = String(wid).toLowerCase().indexOf('fist') >= 0 || (wp && wp.max === 0);
      var wle = wheelMode() ? weaponList().filter(function (w) { return w.id === wid; })[0] : null;
      if (wle && wle._slot === 'melee') melee = true;
      var clip = wp && wp.clip != null ? wp.clip : (am ? am.clip : 0), max = wp && wp.max != null ? wp.max : (am ? am.max : 0);
      if (melee) { el.ammo.innerHTML = '&infin;'; el.ammo.classList.remove('low'); }
      else if (wle && (wp == null || wp.clip == null) && wle.ammo != null) { el.ammo.innerHTML = String(wle.ammo) + (wle.mag ? '<small> / ' + wle.mag + '</small>' : ''); el.ammo.classList.toggle('low', wle.ammo <= 2); }
      else { el.ammo.innerHTML = clip + '<small> / ' + max + '</small>'; el.ammo.classList.toggle('low', clip <= 2); }
    }

    el.cross.classList.toggle('on', !veh && p.alive !== false && !WW.open && !PH.open);

    // enter prompt
    var show = false;
    if (!veh && p.alive !== false && s.vehicles && !PH.open) {
      for (var j = 0; j < s.vehicles.length; j++) {
        var v = s.vehicles[j];
        if (!v || v.dead || !v.pos) continue;
        var ddx = v.pos.x - p.pos.x, ddz = v.pos.z - p.pos.z;
        if (ddx * ddx + ddz * ddz < 16) { show = true; break; }
      }
    }
    el.prompt.classList.toggle('on', show);

    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) el.banner.classList.remove('on'); }
  }

  function updateFps(dt) {
    fpsAcc += dt; fpsFrames++;
    if (fpsAcc >= 0.5) { fpsVal = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
    if (!fpsOn) return;
    var s = S(), r = G.renderer, info = r && r.info && r.info.render;
    el.fps.textContent = '幀率：' + fpsVal +
      '\n行人：' + (s.peds ? s.peds.length : 0) + '  警察：' + (s.cops ? s.cops.length : 0) +
      '\n車輛：' + (s.vehicles ? s.vehicles.length : 0) +
      (info ? '\n繪製呼叫：' + info.calls + '  三角面：' + info.triangles : '') +
      '\n支線：' + mission.done + '（' + (V4.storyOn ? '主線進行中，已暫停' : ({ delivery: '送貨', steal: '偷車', elim: '殲滅', getaway: '逃亡' }[mission.type] || mission.type)) + '）';
  }

  /* ---------------- v5 MULTIPLAYER UI ---------------- */
  var NT = { ever: false, w: 1280, h: 720, tv: null, pool: [], tagN: 0, scoreOn: false, scoreList: null, scoreT: 0,
    badgeT: 0, fadeT: 0, badgeKey: '', hintOnline: null, tagsHidden: true };
  var mp = { open: false, busy: false, view: 'main', mode: '', token: 0, key: '' };
  var WPN_NAME = WPN_ZH;

  function isTextTarget(t) { var n = t && t.tagName; return n === 'INPUT' || n === 'TEXTAREA' || n === 'SELECT'; }
  function netState() { return S().net || null; }
  function netOnline() { var n = netState(); return !!(n && n.status === 'online'); }
  function netPlayers() { var n = G && G.net; return (n && n.players && typeof n.players === 'object') ? n.players : null; }
  function myId() { var n = netState(); return n ? n.id : null; }
  function playerColor(id) {
    var h = (typeof id === 'number' ? id : hashStr(id)); return 'hsl(' + ((h * 67) % 360) + ',80%,60%)';
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
  function chatAllowed() {
    var s = S(); return !!(s.running && !s.paused && !s.chatOpen && !PH.open && !mapHeld && netOnline() && el.chatIn);
  }

  /* ---- start-screen multiplayer panel (v6: rooms) ---- */
  function cleanCode(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); }
  function netErrText(e, fb) {
    var m = e && (typeof e === 'string' ? e : (e.message || e.error));
    if (!m) { var n = netState(); m = n && n.error; }
    return m ? String(m) : (fb || '連線失敗');
  }
  function roomCode() {
    var n = netState();
    if (n && n.room && n.room.code) return String(n.room.code);
    try { var c = G.net && typeof G.net.roomCode === 'function' && G.net.roomCode(); return c ? String(c) : null; } catch (e) { return null; }
  }
  function isHostNow() {
    try { if (G.net && typeof G.net.isHost === 'function') return !!G.net.isHost(); } catch (e) { }
    var n = netState(); return !!(n && n.room && n.room.role === 'host');
  }
  function copyText(text, done) {
    var fin = function (ok) { try { if (done) done(ok); } catch (e) { } };
    function fallback() {
      var ok = false, ta = null, prev = document.activeElement;
      try {
        ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.left = '-1000px'; ta.style.top = '0'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.focus(); ta.select();
        try { if (ta.setSelectionRange) ta.setSelectionRange(0, text.length); } catch (e) { }
        ok = !!(document.execCommand && document.execCommand('copy'));
      } catch (e) { ok = false; }
      try { if (ta && ta.parentNode) ta.parentNode.removeChild(ta); } catch (e) { }
      try { if (prev && prev.focus) prev.focus(); } catch (e) { }
      fin(ok);
    }
    var nav = (typeof navigator !== 'undefined') ? navigator : null;
    try {
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        nav.clipboard.writeText(text).then(function () { fin(true); }, fallback);
        return;
      }
    } catch (e) { }
    fallback();
  }
  function copyRoomCode(btn, normal) {
    var c = roomCode(); if (!c) return;
    copyText(c, function (ok) {
      if (btn) {
        btn.textContent = ok ? '已複製！' : '複製失敗，請手動輸入';
        clearTimeout(btn._ft); btn._ft = setTimeout(function () { btn.textContent = normal; }, 1600);
      }
    });
  }
  function stopKeys(inp) { ['keydown', 'keyup', 'keypress'].forEach(function (ev) { inp.addEventListener(ev, function (e) { e.stopPropagation(); }); }); }

  function buildMpPanel(col) {
    var d = $('div', 'ui-mp', '', col);
    $('div', null, 'mp-title', d, '多人連線');
    // --- main view
    var mv = $('div', 'ui-mp-main', 'mp-view', d); el.mpMain = mv;
    $('label', null, 'mp-lbl', mv, '你的名字');
    el.mpName = $('input', 'ui-mp-name', 'mp-in', mv); el.mpName.type = 'text'; el.mpName.maxLength = 16; el.mpName.autocomplete = 'off'; el.mpName.spellcheck = false;
    var row = $('div', null, 'mp-row', mv);
    el.mpHost = $('button', 'ui-mp-host', 'ui-mbtn mp-btn big', row, '建立房間');
    el.mpJoinBtn = $('button', 'ui-mp-joinbtn', 'ui-mbtn mp-btn big alt', row, '加入房間');
    var jb = $('div', 'ui-mp-joinbox', 'mp-joinbox', mv); el.mpJoinBox = jb; jb.style.display = 'none';
    $('label', null, 'mp-lbl', jb, '輸入朋友給你的 5 碼房號');
    el.mpCodeIn = $('input', 'ui-mp-codein', 'mp-in mp-codein', jb); el.mpCodeIn.type = 'text'; el.mpCodeIn.maxLength = 5; el.mpCodeIn.autocomplete = 'off'; el.mpCodeIn.spellcheck = false;
    el.mpCodeIn.placeholder = 'K7QX2'; el.mpCodeIn.setAttribute('autocapitalize', 'characters');
    var jr = $('div', null, 'mp-row', jb);
    el.mpJoinGo = $('button', 'ui-mp-joingo', 'ui-mbtn mp-btn', jr, '加入');
    el.mpJoinNo = $('button', 'ui-mp-joinno', 'ui-mbtn mp-btn ghost', jr, '返回');
    var adv = $('details', 'ui-mp-adv', 'mp-adv', mv); el.mpAdv = adv;
    $('summary', null, '', adv, '進階：連到伺服器');
    $('div', null, 'mp-hint', adv, '給有自己架設 server.js 的玩家使用，一般情況請直接建立或加入房間。');
    $('label', null, 'mp-lbl', adv, '伺服器位址');
    el.mpSrv = $('input', 'ui-mp-server', 'mp-in', adv); el.mpSrv.type = 'text'; el.mpSrv.maxLength = 200; el.mpSrv.autocomplete = 'off'; el.mpSrv.spellcheck = false;
    el.mpGo = $('button', 'ui-mp-connect', 'ui-mbtn mp-btn', adv, '連線');
    el.mpBack = $('button', 'ui-mp-back', 'ui-mbtn mp-btn ghost mp-cancel', mv, '返回');
    // --- hosted view
    var hv = $('div', 'ui-mp-hosted', 'mp-view', d); el.mpHosted = hv; hv.style.display = 'none';
    $('label', null, 'mp-lbl', hv, '你的房號');
    el.mpCodeBig = $('div', 'ui-mp-code', 'mp-code', hv, '-----');
    el.mpCopy = $('button', 'ui-mp-copy', 'ui-mbtn mp-btn', hv, '複製房號');
    $('div', null, 'mp-note', hv, '請把房號傳給朋友；房主請讓這個分頁保持在前景（不要縮小或切到別的分頁）');
    el.mpCount = $('div', null, 'mp-count', hv, '');
    var hr = $('div', null, 'mp-row', hv);
    el.mpStart = $('button', 'ui-mp-start', 'ui-mbtn mp-btn big', hr, '開始遊戲');
    el.mpClose = $('button', 'ui-mp-close', 'ui-mbtn mp-btn ghost', hr, '關閉房間');
    // --- shared status / error
    el.mpStat = $('div', 'ui-mp-stat', 'mp-stat', d, '');
    el.mpErr = $('div', 'ui-mp-err', 'mp-err', d, ''); el.mpErr.style.display = 'none';

    [el.mpName, el.mpCodeIn, el.mpSrv].forEach(function (inp) {
      stopKeys(inp);
      inp.addEventListener('keydown', function (e) {
        if (e.code === 'Enter' || e.code === 'NumpadEnter') {
          e.preventDefault();
          if (inp === el.mpSrv) mpConnect();
          else if (inp === el.mpCodeIn) mpJoinRoom();
          else if (el.mpJoinBox.style.display !== 'none') mpJoinRoom();
        } else if (e.code === 'Escape') { e.preventDefault(); mpEscape(); }
      });
    });
    el.mpCodeIn.addEventListener('input', function () { var c = cleanCode(el.mpCodeIn.value); if (el.mpCodeIn.value !== c) el.mpCodeIn.value = c; });
    el.mpCodeIn.addEventListener('paste', function (e) {
      var t = ''; try { t = (e.clipboardData || window.clipboardData).getData('text'); } catch (x) { t = ''; }
      if (!t) return; // let the browser paste, the input handler cleans it
      e.preventDefault(); el.mpCodeIn.value = cleanCode(t);
    });
    el.mpHost.addEventListener('click', function () { mpHostRoom(); });
    el.mpJoinBtn.addEventListener('click', function () {
      if (mp.busy) return;
      if (el.mpJoinBox.style.display === 'none') { el.mpJoinBox.style.display = 'block'; try { el.mpCodeIn.focus(); } catch (e) { } }
      else mpJoinRoom();
    });
    el.mpJoinGo.addEventListener('click', function () { mpJoinRoom(); });
    el.mpJoinNo.addEventListener('click', function () { el.mpJoinBox.style.display = 'none'; setMpErr(''); });
    el.mpGo.addEventListener('click', function () { mpConnect(); });
    el.mpBack.addEventListener('click', function () { mpBack(); });
    el.mpCopy.addEventListener('click', function () { copyRoomCode(el.mpCopy, '複製房號'); });
    el.mpStart.addEventListener('click', function () { startOnline(); });
    el.mpClose.addEventListener('click', function () { mpCloseRoom(); });
    el.mpPanel = d;
    if (el.best && el.best.parentNode === col) col.insertBefore(d, el.best);
  }
  function defaultName() {
    var n = lsGet('gtaswarm.name');
    if (n && n.trim()) return n.trim().slice(0, 16);
    return '玩家' + Math.floor(1000 + Math.random() * 9000);
  }
  function defaultServer() {
    var sv = lsGet('gtaswarm.server'); if (sv && sv.trim()) return sv.trim();
    try { if (G.net && typeof G.net.defaultUrl === 'function') { var u = G.net.defaultUrl(); if (u) return String(u); } } catch (e) { }
    var pr = (typeof location !== 'undefined' && location.protocol) || '';
    return (/^https?:$/.test(pr) && location.host) ? location.host : 'localhost:8080';
  }
  function setMpView(v) {
    mp.view = v;
    el.mpMain.style.display = v === 'main' ? '' : 'none';
    el.mpHosted.style.display = v === 'host' ? '' : 'none';
  }
  function setMpErr(txt) { el.mpErr.textContent = txt || ''; el.mpErr.style.display = txt ? 'block' : 'none'; }
  function setMpStat(cls, txt) { el.mpStat.className = 'mp-stat ' + cls; el.mpStat.textContent = txt; }
  function setBusy(b) {
    mp.busy = !!b;
    [el.mpHost, el.mpJoinBtn, el.mpJoinGo, el.mpGo].forEach(function (x) { x.classList.toggle('dis', !!b); });
    el.mpBack.textContent = b ? '取消' : '返回';
  }
  function netLeave() {
    try {
      if (G.net && typeof G.net.leaveRoom === 'function') G.net.leaveRoom();
      else if (G.net && typeof G.net.disconnect === 'function') G.net.disconnect();
    } catch (e) { }
  }
  function openMp() {
    if (started) return;
    mp.open = true; mp.key = ''; mp.mode = ''; mp.token++;
    el.mpName.value = defaultName(); el.mpSrv.value = defaultServer(); el.mpCodeIn.value = '';
    el.mpJoinBox.style.display = 'none';
    setBusy(false); setMpErr(''); setMpStat('', ''); setMpView('main');
    el.mpPanel.style.display = 'block'; el.menu.style.display = 'none';
    mpSync();
    try { el.mpName.focus(); if (el.mpName.select) el.mpName.select(); } catch (e) { }
  }
  function closeMp(cancel) {
    if (!mp.open) return;
    if (cancel) { var n = netState(); if (mp.view === 'host' || mp.busy || (n && (n.status === 'connecting' || n.status === 'error'))) netLeave(); }
    mp.open = false; mp.token++; mp.mode = ''; setBusy(false);
    el.mpPanel.style.display = 'none'; el.menu.style.display = '';
    try { el.mpName.blur(); el.mpSrv.blur(); el.mpCodeIn.blur(); } catch (e) { }
  }
  function mpBack() {
    if (mp.busy) { mp.token++; mp.mode = ''; netLeave(); setBusy(false); setMpStat('', ''); setMpErr(''); return; }
    closeMp(true);
  }
  function mpCloseRoom() { mp.token++; mp.mode = ''; netLeave(); setBusy(false); setMpErr(''); setMpStat('', ''); setMpView('main'); }
  function mpEscape() {
    if (mp.view === 'host') mpCloseRoom();
    else if (el.mpJoinBox.style.display !== 'none') { el.mpJoinBox.style.display = 'none'; setMpErr(''); }
    else mpBack();
  }
  function mpNameVal() {
    var name = (el.mpName.value || '').trim().slice(0, 16) || defaultName();
    el.mpName.value = name; lsSet('gtaswarm.name', name); return name;
  }
  function startOnline() { closeMp(false); setLoadedStartOnline(); }
  function showHosted(code) {
    if (!mp.open || !code) return;
    setBusy(false); mp.mode = 'host';
    el.mpCodeBig.textContent = code;
    setMpErr(''); setMpStat('ok', '房間已建立，把房號傳給朋友吧！');
    setMpView('host'); mp.key = '';
    mpSync();
  }
  function failMp(e, tk) {
    if (tk !== mp.token) return;
    setBusy(false); mp.mode = ''; setMpStat('', ''); setMpErr(netErrText(e));
    var n = netState(); if (n && n.status === 'connecting') netLeave();
  }
  function mpHostRoom() {
    if (!mp.open || started || mp.busy) return;
    var name = mpNameVal();
    if (!G.net || typeof G.net.hostRoom !== 'function') { setMpErr('這個版本無法建立房間'); return; }
    var tk = ++mp.token; mp.mode = 'host'; setMpErr(''); setBusy(true); setMpStat('wait', '正在建立房間…');
    var pr; try { pr = G.net.hostRoom(name); } catch (e) { pr = Promise.reject(e); }
    Promise.resolve(pr).then(function (r) {
      if (tk !== mp.token) return;
      var code = (r && r.code) || roomCode();
      if (code) showHosted(String(code)); else failMp('建立房間失敗', tk);
    }, function (e) { failMp(e, tk); });
  }
  function mpJoinRoom() {
    if (!mp.open || started || mp.busy) return;
    var code = cleanCode(el.mpCodeIn.value); el.mpCodeIn.value = code;
    var name = mpNameVal();
    if (code.length !== 5) { setMpErr('房號格式不正確（請輸入 5 碼英數字）'); return; }
    if (!G.net || typeof G.net.joinRoom !== 'function') { setMpErr('這個版本無法加入房間'); return; }
    var tk = ++mp.token; mp.mode = 'join'; setMpErr(''); setBusy(true); setMpStat('wait', '正在加入房間 ' + code + '…');
    var pr; try { pr = G.net.joinRoom(code, name); } catch (e) { pr = Promise.reject(e); }
    Promise.resolve(pr).then(function () {
      if (tk !== mp.token) return;
      setBusy(false); setMpStat('ok', '已加入房間！'); startOnline();
    }, function (e) { failMp(e, tk); });
  }
  function mpConnect() {
    if (!mp.open || started || mp.busy) return;
    var n = netState();
    if (n && (n.status === 'connecting' || n.status === 'online')) return;
    var name = mpNameVal();
    var url = (el.mpSrv.value || '').trim() || defaultServer();
    el.mpSrv.value = url; lsSet('gtaswarm.server', url);
    if (!G.net || typeof G.net.connect !== 'function') { setMpErr('多人連線功能無法使用'); return; }
    mp.token++; mp.mode = 'server'; setMpErr(''); setBusy(true); setMpStat('wait', '連線中…');
    try { G.net.connect(url, name); }
    catch (e) { setBusy(false); mp.mode = ''; setMpStat('', ''); setMpErr('連線失敗：' + netErrText(e)); }
  }
  function mpSync() {
    if (!mp.open) return;
    var n = netState() || { status: 'offline' };
    var key = n.status + '|' + (n.error || '') + '|' + (n.room ? n.room.code + ':' + n.room.count : '') + '|' + (n.count || 0) + '|' + mp.view + '|' + mp.mode;
    if (key === mp.key) return; mp.key = key;
    if (n.status === 'online' && !started) {
      if (mp.mode === 'host' || (n.room && n.room.role === 'host' && mp.mode !== 'join')) {
        var code = roomCode();
        if (mp.view !== 'host') { if (code) showHosted(code); }
        else { el.mpCodeBig.textContent = code || el.mpCodeBig.textContent; el.mpCount.textContent = '目前房間人數：' + ((n.room && n.room.count) || n.count || 1) + ' 人'; }
        return;
      }
      if (mp.mode) { startOnline(); }
      return;
    }
    if (n.status === 'connecting' && mp.mode) setMpStat('wait', mp.mode === 'host' ? '正在建立房間…' : (mp.mode === 'join' ? '正在加入房間…' : '連線中…'));
    else if (n.status === 'error' && mp.mode) { setBusy(false); mp.mode = ''; if (mp.view === 'host') setMpView('main'); setMpStat('', ''); setMpErr(n.error || '連線失敗'); }
    else if (n.status === 'offline' && mp.view === 'host' && mp.mode === 'host' && !mp.busy) { mp.mode = ''; setMpView('main'); setMpStat('', ''); }
  }
  function setLoadedStartOnline() { doStart(); } // like 新遊戲's start, but the save is NOT wiped
  function updateMpPanel() { if (mp.open) mpSync(); }

  /* ---- in-game online HUD: chat, scoreboard, nametags, badge ---- */
  function buildNetHud(hud) {
    var ch = $('div', 'ui-chat', '', hud);
    el.chat = ch; el.chatLog = $('div', null, 'cl', ch);
    el.chatRow = $('div', null, 'cr', ch);
    el.chatIn = $('input', 'ui-chatin', '', el.chatRow); el.chatIn.type = 'text'; el.chatIn.maxLength = 120; el.chatIn.autocomplete = 'off'; el.chatIn.spellcheck = false;
    el.chatIn.placeholder = '按 Enter 輸入訊息…';
    ['keydown', 'keyup', 'keypress'].forEach(function (ev) { el.chatIn.addEventListener(ev, function (e) { e.stopPropagation(); }); });
    el.chatIn.addEventListener('keydown', function (e) {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); closeChat(true); }
      else if (e.code === 'Escape') { e.preventDefault(); closeChat(false); }
    });
    el.tags = $('div', 'ui-tags', '', hud);
    var sc = $('div', 'ui-score', '', hud);
    $('div', null, 'sh', sc, '計分板');
    el.scoreBody = $('div', null, 'sb', sc);
    el.score = sc;
    var bd = $('div', 'ui-netbadge', '', hud);
    $('span', null, 'dot', bd); el.badgeTxt = $('span', null, 'tx', bd, '');
    bd.addEventListener('click', function () { var rc = roomCode(); if (rc) copyText(rc, function (ok) { el.badgeTxt.textContent = ok ? '已複製房號！' : '複製失敗'; setTimeout(function () { NT.badgeKey = ''; }, 1400); }); });
    el.badge = bd;
  }
  function addChatLine(name, text, color, sys) {
    if (!el.chatLog) return;
    var l = $('div', null, 'ln' + (sys ? ' sys' : ''), el.chatLog);
    if (sys) l.textContent = String(text == null ? '' : text);
    else {
      var a = $('span', null, 'n', l); a.textContent = String(name == null ? '?' : name) + ': '; if (color) a.style.color = color;
      var b = $('span', null, 't', l); b.textContent = String(text == null ? '' : text);
    }
    l._t = nowMs();
    while (el.chatLog.childNodes.length > 8) el.chatLog.removeChild(el.chatLog.firstChild);
  }
  function openChat() {
    if (!chatAllowed()) return;
    var s = S(); s.chatOpen = true;
    if (G.input) { G.input.keys = {}; G.input.mouseDown = false; G.input.rightDown = false; }
    try { if (document.exitPointerLock) document.exitPointerLock(); } catch (e) { }
    el.chat.classList.add('open'); el.chatIn.value = '';
    try { el.chatIn.focus(); } catch (e) { }
  }
  function closeChat(send) {
    var s = S(); if (!s.chatOpen) return;
    var txt = (el.chatIn.value || '').trim().slice(0, 120);
    s.chatOpen = false; el.chatIn.value = '';
    try { el.chatIn.blur(); } catch (e) { }
    el.chat.classList.remove('open');
    if (G.input) { G.input.keys = {}; G.input.mouseDown = false; }
    if (send && txt && netOnline() && G.net && typeof G.net.sendChat === 'function') { try { G.net.sendChat(txt); } catch (e) { } }
    if (!s.paused && s.running) lockPointer();
  }
  function showScore(on) {
    on = !!on && netOnline() && !S().paused && !S().chatOpen;
    if (on === NT.scoreOn) return;
    NT.scoreOn = on; if (el.score) el.score.classList.toggle('on', on);
    if (on) { NT.scoreT = 0; renderScore(); }
  }
  function scoreRows() {
    var rows = null;
    try { if (G.net && typeof G.net.getScores === 'function') rows = G.net.getScores(); } catch (e) { rows = null; }
    if (!rows || !rows.length) rows = NT.scoreList;
    if (!rows || !rows.length) {
      rows = []; var pl = netPlayers(), n = netState() || {};
      if (n.id != null) rows.push({ id: n.id, name: n.name || '我', k: 0, d: 0, ping: n.ping });
      if (pl) for (var id in pl) { var q = pl[id]; if (q) rows.push({ id: q.id != null ? q.id : id, name: q.name, k: q.k || 0, d: q.d || 0, ping: q.ping }); }
    }
    return rows;
  }
  function renderScore() {
    var rows = scoreRows(), body = el.scoreBody, me = myId(), n = netState() || {}, hostRows = !!(n.room || roomCode());
    while (body.firstChild) body.removeChild(body.firstChild);
    var h = $('div', null, 'r hd', body);
    ['玩家', '擊殺', '死亡', '延遲'].forEach(function (t) { $('span', null, '', h).textContent = t; });
    for (var i = 0; i < rows.length && i < 12; i++) {
      var r = rows[i]; if (!r) continue;
      var isMe = me != null && r.id === me;
      var row = $('div', null, 'r' + (isMe ? ' me' : ''), body);
      var c0 = $('span', null, 'nm', row); var dot = $('i', null, '', c0); dot.style.background = playerColor(r.id);
      var tn = document.createElement('span'); tn.textContent = String(r.name == null ? '?' : r.name); c0.appendChild(tn);
      if (hostRows && (r.id === 1 || (isMe && isHostNow()))) $('em', null, 'hosttag', c0, '房主');
      $('span', null, '', row).textContent = String(r.k | 0);
      $('span', null, '', row).textContent = String(r.d | 0);
      var pg = r.ping != null ? r.ping : (isMe ? n.ping : null);
      $('span', null, '', row).textContent = pg != null ? Math.round(pg) + ' ms' : '-';
    }
  }
  function killName(id, name) { return name != null && name !== '' ? String(name) : ('#' + id); }
  function addNetFeed(parts, border) {
    if (!el.feed) return;
    var l = $('div', null, 'ui-feedline ui-shadow', el.feed);
    for (var i = 0; i < parts.length; i++) { var sp = document.createElement('span'); sp.textContent = parts[i][0]; if (parts[i][1]) sp.style.color = parts[i][1]; l.appendChild(sp); if (i < parts.length - 1) l.appendChild(document.createTextNode(' ')); }
    if (border) l.style.borderRightColor = border;
    while (el.feed.childNodes.length > 5) el.feed.removeChild(el.feed.firstChild);
    setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 4600);
  }
  function netDisconnect() {
    netLeave();
    NT.ever = false; closeChat(false); showScore(false);
    if (el.chatLog) while (el.chatLog.firstChild) el.chatLog.removeChild(el.chatLog.firstChild);
    hideTags(0);
  }
  function syncNetPause() {
    var on = netOnline(), code = on ? roomCode() : null, n = netState();
    var act = on || !!(NT.ever && n && n.status === 'error');
    if (el.pnote) el.pnote.style.display = on ? 'block' : 'none';
    if (el.discBtn) { el.discBtn.style.display = act ? 'block' : 'none'; el.discBtn.textContent = code ? '離開房間' : '中斷連線'; }
    if (el.pRoom) {
      el.pRoom.style.display = code ? 'block' : 'none';
      el.pRoomCode.textContent = code || '';
      el.pRoomNote.textContent = isHostNow() ? '你是房主：離開房間會關閉整個房間' : '';
    }
  }
  function netInit() {
    if (!G.on) return;
    G.on('netStatus', function (d) {
      var st = (d && d.status) || (netState() || {}).status;
      if (st === 'online') { NT.ever = true; if (started || S().running) addChatLine('', roomCode() ? '已連線，房號 ' + roomCode() : '已連線', null, true); }
      else if (st === 'offline') NT.ever = false;
      else if (st === 'error' && NT.ever && d && d.error) addFeed(d.error);
      mpSync(); syncNetPause();
    });
    G.on('netRoom', function () { mpSync(); syncNetPause(); NT.badgeKey = ''; });
    G.on('netChat', function (d) {
      if (!d) return;
      if (!d.id) addChatLine('', d.text, null, true); else addChatLine(d.name, d.text, playerColor(d.id), false);
    });
    G.on('netJoin', function (d) {
      var p = d && d.player; if (!p || (myId() != null && p.id === myId())) return;
      addNetFeed([[killName(p.id, p.name), playerColor(p.id)], ['加入了遊戲', '#9be8a6']], '#4be3a0');
    });
    G.on('netLeave', function (d) {
      var p = d && d.player; if (!p) return;
      addNetFeed([[killName(p.id, p.name), playerColor(p.id)], ['離開了遊戲', '#bbb']], '#888');
    });
    G.on('netKill', function (d) {
      if (!d) return;
      var me = myId(), vn = killName(d.victim, d.vn), w = WPN_NAME[String(d.wp || '').toLowerCase()] || (d.wp ? String(d.wp) : '');
      var border = d.victim === me ? '#ff5252' : (d.killer === me ? '#ffd23c' : '#ff5252');
      if (!d.killer || d.killer === d.victim) addNetFeed([[vn, playerColor(d.victim)], ['陣亡了', '#ddd']], border);
      else addNetFeed([[killName(d.killer, d.kn), playerColor(d.killer)], ['[' + w + ']', '#ffd23c'], [vn, playerColor(d.victim)]], border);
    });
    G.on('netScore', function (d) { if (d && d.list) { NT.scoreList = d.list; if (NT.scoreOn) NT.scoreT = 0; } });
  }

  /* ---- nametags ---- */
  function mkTag() {
    var e = $('div', null, 'ui-tag', el.tags);
    var nm = $('span', null, 'nm', e), hp = $('div', null, 'hp', e), fl = $('i', null, '', hp);
    var o = { el: e, nm: nm, fill: fl, name: null, hp: -1, col: '', op: -1, vis: false, x: -9999, y: -9999 };
    e.style.display = 'none';
    return o;
  }
  function hideTags(from) {
    for (var i = from; i < NT.pool.length; i++) { var o = NT.pool[i]; if (o.vis) { o.vis = false; o.el.style.display = 'none'; } }
    NT.tagN = from;
  }
  function updateTags() {
    var pl = netPlayers(), cam = G.camera, p = P(), s = S();
    if (!pl || !cam || !p || !p.pos || !netOnline() || mapHeld || PH.open || s.paused || typeof THREE === 'undefined') { if (!NT.tagsHidden) { hideTags(0); NT.tagsHidden = true; } return; }
    NT.tagsHidden = false;
    if (!NT.tv) NT.tv = new THREE.Vector3();
    var tv = NT.tv, i = 0, W = NT.w, Hh = NT.h, me = myId();
    if (cam.updateMatrixWorld) cam.updateMatrixWorld();
    for (var id in pl) {
      var q = pl[id]; if (!q || !q.pos || (me != null && q.id === me)) continue;
      var dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z, dy = q.pos.y - (p.pos.y || 0);
      var d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      var o = NT.pool[i] || (NT.pool[i] = mkTag());
      var dead = q.an === 5 || (q.hp != null && q.hp <= 0);
      var ok = d <= 120 && !dead;
      if (ok) {
        tv.set(q.pos.x, q.pos.y + (q.veh ? 2.7 : 2.15), q.pos.z).project(cam);
        ok = tv.z < 1 && tv.z > -1 && Math.abs(tv.x) < 1.15 && Math.abs(tv.y) < 1.15;
      }
      if (!ok) { if (o.vis) { o.vis = false; o.el.style.display = 'none'; } i++; continue; }
      if (!o.vis) { o.vis = true; o.el.style.display = 'block'; o.x = -9999; }
      var nm = q.name != null ? String(q.name) : '?';
      if (o.name !== nm) { o.name = nm; o.nm.textContent = nm; }
      var col = playerColor(q.id != null ? q.id : id);
      if (o.col !== col) { o.col = col; o.nm.style.color = col; }
      var hp = Math.max(0, Math.min(100, q.hp == null ? 100 : q.hp)) | 0;
      if (o.hp !== hp) { o.hp = hp; o.fill.style.width = hp + '%'; o.fill.style.background = hp < 30 ? '#ff4040' : (hp < 60 ? '#ffb53c' : '#4dff6a'); }
      var x = Math.round((tv.x * 0.5 + 0.5) * W * 2) / 2, y = Math.round((-tv.y * 0.5 + 0.5) * Hh * 2) / 2;
      if (x !== o.x || y !== o.y) { o.x = x; o.y = y; o.el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-100%)'; }
      var op = Math.round(Math.max(0.3, Math.min(1, 1 - (d - 45) / 90)) * 20) / 20;
      if (op !== o.op) { o.op = op; o.el.style.opacity = op; }
      i++;
    }
    if (i < NT.tagN || i < NT.pool.length) hideTags(i);
    NT.tagN = i;
  }

  /* ---- minimap / Tab map dots ---- */
  function shortName(n, m) { n = String(n == null ? '?' : n); return n.length > m ? n.slice(0, m) : n; }
  function drawNetMini(ctx, px, pz, ms, cs, sn) {
    var pl = netPlayers(); if (!pl || !netOnline()) return;
    var me = myId(), lim = MAP_R - 7;
    ctx.save();
    ctx.beginPath(); ctx.arc(MAP_R, MAP_R, MAP_R, 0, Math.PI * 2); ctx.clip();
    ctx.font = '700 9px Arial' + FF; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(0,0,0,.85)';
    for (var id in pl) {
      var q = pl[id]; if (!q || !q.pos || (me != null && q.id === me)) continue;
      var dx = q.pos.x - px, dz = q.pos.z - pz;
      var sx = (dx * cs - dz * sn) * ms, sy = (dx * sn + dz * cs) * ms, r = Math.sqrt(sx * sx + sy * sy), edge = r > lim;
      if (edge) { sx = sx / r * lim; sy = sy / r * lim; }
      var col = playerColor(q.id != null ? q.id : id), dead = q.an === 5 || (q.hp != null && q.hp <= 0);
      ctx.globalAlpha = dead ? 0.45 : 1;
      ctx.fillStyle = col; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(MAP_R + sx, MAP_R + sy, edge ? 3 : 4.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (!edge) {
        ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(0,0,0,.85)';
        var t = shortName(q.name, 6); ctx.strokeText(t, MAP_R + sx, MAP_R + sy + 6); ctx.fillStyle = col; ctx.fillText(t, MAP_R + sx, MAP_R + sy + 6);
      }
    }
    ctx.restore();
  }
  function drawNetFull(c, ext, k) {
    var pl = netPlayers(); if (!pl || !netOnline()) return;
    var me = myId();
    c.save();
    c.font = '900 13px Arial' + FF; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.lineJoin = 'round';
    for (var id in pl) {
      var q = pl[id]; if (!q || !q.pos || (me != null && q.id === me)) continue;
      var x = (q.pos.x + ext) * k, y = (q.pos.z + ext) * k, col = playerColor(q.id != null ? q.id : id);
      c.fillStyle = col; c.strokeStyle = '#000'; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, 6, 0, Math.PI * 2); c.fill(); c.stroke();
      var t = shortName(q.name, 12);
      c.lineWidth = 4; c.strokeStyle = 'rgba(0,0,0,.8)'; c.strokeText(t, x, y - 8); c.fillStyle = col; c.fillText(t, x, y - 8);
    }
    c.restore();
  }

  function updateNet(dt) {
    var s = S(), n = s.net, on = !!(n && n.status === 'online');
    if (on !== NT.hintOnline) {
      NT.hintOnline = on;
      if (el.hintT) el.hintT.style.display = on ? 'none' : '';
      if (el.hint) el.hint.classList.toggle('online', on);
      if (el.chat) el.chat.classList.toggle('on', on);
      if (!on) { closeChat(false); showScore(false); }
    }
    // badge (throttled)
    NT.badgeT -= dt;
    if (NT.badgeT <= 0) {
      NT.badgeT = 0.5;
      var show = on || (NT.ever && n && n.status !== 'offline'), key;
      if (show) {
        var bad = !on, rc = on ? roomCode() : null;
        var ping = (n && n.ping != null) ? Math.round(n.ping) : null, cnt = (n && n.count) || (n && n.room && n.room.count) || 1;
        key = bad ? 'bad|' + ((n && n.error) || '') : ('ok|' + ping + '|' + cnt + '|' + rc);
        if (key !== NT.badgeKey) {
          NT.badgeKey = key;
          el.badgeTxt.textContent = bad ? '連線中斷' + (n && n.error ? '：' + n.error : '') : ((rc ? '房號 ' + rc : '伺服器') + ' · ' + cnt + ' 人 · ' + (ping != null ? ping : '--') + 'ms');
          el.badge.classList.toggle('bad', bad);
          el.badge.classList.toggle('room', !!rc);
          el.badge.title = rc ? '點擊複製房號' : '';
        }
        el.badge.classList.add('on');
      } else { NT.badgeKey = ''; el.badge.classList.remove('on'); }
    }
    if (!on) return;
    // chat fade (throttled)
    NT.fadeT -= dt;
    if (NT.fadeT <= 0) {
      NT.fadeT = 0.3;
      var t = nowMs(), L = el.chatLog.childNodes;
      for (var i = 0; i < L.length; i++) { var old = (t - L[i]._t) > 8000; if (old !== !!L[i]._old) { L[i]._old = old; L[i].classList.toggle('old', old); } }
    }
    if (NT.scoreOn) { NT.scoreT -= dt; if (NT.scoreT <= 0) { NT.scoreT = 0.5; renderScore(); } }
    updateTags();
  }

  /* ---------------- module ---------------- */
  /* ================================================================== v8 (Systems): modals, shops, try-on, inventory, casino, interaction, weapons UI, phone apps */
  var V8U = { css: false, shots: null, repT: 0, lastRep: null, ni: null, niT: 0, prop: null, props: null, propsT: 0, bubbleT: 0, wheel: { on: false, cx: 0, cy: 0, hov: -1, items: [], cells: [], key: '' }, scope: null };
  var FFX = 'Arial,"Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif';
  function v8css() {
    if (V8U.css) return; V8U.css = true;
    var c = [
      '.v8-modal{position:absolute;inset:0;z-index:58;pointer-events:none;font-family:' + FFX + ';color:#fff;}',
      '.v8-panel{pointer-events:auto;position:absolute;background:linear-gradient(160deg,rgba(24,14,48,.95),rgba(8,8,22,.95));border:1px solid rgba(255,255,255,.2);border-radius:16px;box-shadow:0 18px 50px rgba(0,0,0,.6),0 0 0 1px rgba(255,79,154,.25) inset;padding:14px 14px 12px;display:flex;flex-direction:column;max-height:88vh;}',
      '.v8-panel h2{margin:0 0 2px;font:900 20px ' + FFX + ';letter-spacing:.08em;color:#ffd23c;text-shadow:0 0 12px rgba(255,150,60,.5);}',
      '.v8-panel .sub{font:600 12px ' + FFX + ';opacity:.7;margin-bottom:8px;}',
      '.v8-money{font:800 15px ' + FFX + ';color:#8dff9a;float:right;}',
      '.v8-list{overflow-y:auto;flex:1;min-height:60px;margin:4px -4px;padding:0 4px;scrollbar-width:thin;}',
      '.v8-row{display:flex;align-items:center;gap:10px;padding:8px 10px;margin:3px 0;border-radius:10px;background:rgba(255,255,255,.05);cursor:pointer;border:1px solid transparent;font:600 14px ' + FFX + ';}',
      '.v8-row:hover{background:rgba(255,255,255,.1);}',
      '.v8-row.sel{background:rgba(255,79,154,.2);border-color:#ff4f9a;box-shadow:0 0 12px rgba(255,79,154,.35);}',
      '.v8-row.dim{opacity:.5;}',
      '.v8-row .nm{flex:1;min-width:0;}',
      '.v8-row .nm small{display:block;opacity:.6;font-weight:500;font-size:11px;}',
      '.v8-row .pr{font:800 14px ' + FFX + ';color:#ffd23c;white-space:nowrap;}',
      '.v8-badge{display:inline-block;padding:2px 8px;border-radius:9px;background:#2fbf71;color:#04210f;font:800 11px ' + FFX + ';white-space:nowrap;}',
      '.v8-badge.cur{background:#4fa3ff;color:#031428;}',
      '.v8-sw{width:26px;height:26px;border-radius:7px;flex:none;border:2px solid rgba(255,255,255,.4);}',
      '.v8-sec{font:800 12px ' + FFX + ';letter-spacing:.2em;color:#8ff7ff;margin:8px 4px 2px;}',
      '.v8-btns{display:flex;gap:8px;margin-top:8px;}',
      '.v8-btn{flex:1;pointer-events:auto;cursor:pointer;text-align:center;padding:10px 8px;border-radius:11px;font:800 14px ' + FFX + ';background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);color:#fff;user-select:none;}',
      '.v8-btn:hover{background:rgba(255,255,255,.22);}',
      '.v8-btn.go{background:linear-gradient(135deg,#ff4f9a,#ff9a3c);border:none;color:#1b0614;}',
      '.v8-btn.dis{opacity:.45;pointer-events:none;}',
      '.v8-msg{min-height:18px;margin-top:6px;font:700 13px ' + FFX + ';}',
      '.v8-msg.bad{color:#ff6a6a;}.v8-msg.ok{color:#8dff9a;}',
      '.v8-hint{font:600 11px ' + FFX + ';opacity:.55;margin-top:6px;line-height:1.5;}',
      '.v8-rot{display:flex;gap:8px;justify-content:center;margin-top:4px;}',
      '.v8-rot .v8-btn{flex:none;padding:6px 14px;}',
      '.v8-center{left:50%;top:50%;transform:translate(-50%,-50%);width:min(560px,94vw);}',
      '.v8-card{display:inline-block;min-width:34px;padding:6px 6px;margin:2px;border-radius:6px;background:#fff;color:#111;font:900 16px ' + FFX + ';text-align:center;}',
      '.v8-card.red{color:#d11;}.v8-card.back{background:repeating-linear-gradient(45deg,#4b1568,#4b1568 4px,#7a2bff 4px,#7a2bff 8px);color:transparent;}',
      '.v8-tabs{display:flex;gap:6px;margin:6px 0;}',
      '.v8-tab{flex:1;text-align:center;padding:7px;border-radius:9px;background:rgba(255,255,255,.08);cursor:pointer;font:800 13px ' + FFX + ';}',
      '.v8-tab.on{background:#ff4f9a;color:#1b0614;}',
      '#v8-prompt{position:absolute;left:50%;bottom:27%;transform:translateX(-50%);display:none;align-items:center;gap:8px;padding:5px 14px 5px 5px;border-radius:22px;background:rgba(10,8,24,.82);border:1px solid rgba(255,255,255,.25);font:700 14px ' + FFX + ';color:#fff;z-index:20;pointer-events:none;}',
      '#v8-prompt.on{display:flex;}',
      '#v8-prompt .kc{min-width:26px;height:26px;text-align:center;border-radius:7px;background:#ffd23c;color:#111;font:900 15px/26px ' + FFX + ';}',
      '#v8-bubble{position:absolute;left:50%;top:18%;transform:translateX(-50%);max-width:min(520px,86vw);display:none;padding:10px 16px;border-radius:16px;background:rgba(255,255,255,.95);color:#171020;font:700 15px ' + FFX + ';box-shadow:0 8px 24px rgba(0,0,0,.45);z-index:21;pointer-events:none;}',
      '#v8-bubble.on{display:block;animation:uifade .2s;}',
      '#v8-bubble b{display:block;font-size:11px;color:#c2347a;letter-spacing:.1em;margin-bottom:2px;}',
      '#v8-rep{position:absolute;right:24px;top:132px;padding:4px 12px;border-radius:14px;background:rgba(10,8,24,.82);border:1px solid rgba(255,255,255,.25);font:800 13px ' + FFX + ';opacity:0;transition:opacity .4s;z-index:20;pointer-events:none;}',
      '#v8-rep.on{opacity:1;}#v8-rep.up{color:#8dff9a;}#v8-rep.dn{color:#ff7a7a;}',
      '#v8-w8{position:absolute;inset:0;display:none;align-items:center;justify-content:center;z-index:36;background:rgba(3,2,12,.55);pointer-events:none;}',
      '#v8-w8.on{display:flex;}',
      '#v8-w8 .in{display:flex;gap:8px;align-items:flex-start;padding:14px;border-radius:16px;background:rgba(12,10,28,.88);border:1px solid rgba(255,255,255,.2);max-width:96vw;position:relative;}',
      '#v8-w8 .col{min-width:112px;}',
      '#v8-w8 .gt{font:800 12px ' + FFX + ';letter-spacing:.2em;color:#8ff7ff;text-align:center;margin-bottom:6px;}',
      '#v8-w8 .cell{padding:6px 6px 4px;margin:4px 0;border-radius:9px;background:rgba(255,255,255,.07);border:1px solid transparent;text-align:center;font:700 12px ' + FFX + ';}',
      '#v8-w8 .cell.hov{background:rgba(255,79,154,.35);border-color:#fff;}#v8-w8 .cell.cur{box-shadow:0 0 0 2px #8dff9a inset;}',
      '#v8-w8 canvas{width:80px;height:37px;display:block;margin:0 auto 2px;}',
      '#v8-w8 .cur-dot{position:absolute;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 0 8px #ff4f9a;pointer-events:none;margin:-6px 0 0 -6px;}',
      '#v8-w8 .tt{position:absolute;left:0;right:0;bottom:-26px;text-align:center;font:700 12px ' + FFX + ';letter-spacing:.2em;opacity:.8;}',
      '#v8-scope{position:absolute;inset:0;display:none;z-index:12;pointer-events:none;background:radial-gradient(circle at 50% 50%,transparent 0,transparent 30vmin,rgba(0,0,0,.92) 31vmin);}',
      '#v8-scope.on{display:block;}',
      '#v8-scope i{position:absolute;background:#111;box-shadow:0 0 2px rgba(255,255,255,.4);}',
      '#v8-scope .h{left:calc(50% - 30vmin);width:60vmin;top:50%;height:1px;}#v8-scope .v{top:calc(50% - 30vmin);height:60vmin;left:50%;width:1px;}',
      '#v8-scope .dot{left:calc(50% - 2px);top:calc(50% - 2px);width:4px;height:4px;border-radius:50%;background:#ff2a3c;}',
      '#v8-flash{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:57;transition:opacity .35s;}',
      '.ph-home{overflow-y:auto;scrollbar-width:none;}.ph-home::-webkit-scrollbar{display:none;}.ph-grid{gap:12px 6px!important;}.ph-ic{width:52px!important;height:52px!important;}.ph-ic svg{width:27px!important;height:27px!important;}',
      '.ph-help{position:static!important;margin-top:10px;text-align:center;}',
      '.v8-in{width:100%;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#fff;font:600 13px ' + FFX + ';outline:none;margin:4px 0;}',
      '.v8-cam{height:150px;border-radius:14px;margin:6px 0;background:radial-gradient(circle at 50% 50%,rgba(255,255,255,.08),rgba(0,0,0,.6)),linear-gradient(160deg,#1c2a44,#0a0f1c);position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;font:700 12px ' + FFX + ';}',
      '.v8-cam::before,.v8-cam::after{content:"";position:absolute;inset:14px;border:2px solid rgba(255,255,255,.5);border-radius:6px;-webkit-mask:linear-gradient(#000,#000) top left/18px 18px no-repeat,linear-gradient(#000,#000) top right/18px 18px no-repeat,linear-gradient(#000,#000) bottom left/18px 18px no-repeat,linear-gradient(#000,#000) bottom right/18px 18px no-repeat;mask:linear-gradient(#000,#000) top left/18px 18px no-repeat,linear-gradient(#000,#000) top right/18px 18px no-repeat,linear-gradient(#000,#000) bottom left/18px 18px no-repeat,linear-gradient(#000,#000) bottom right/18px 18px no-repeat;}',
      '.v8-ph img{width:100%;border-radius:10px;display:block;}',
      '.v8-thumb{width:84px;height:47px;border-radius:6px;object-fit:cover;flex:none;background:#222;}',
      '.v8-calc{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:6px;}',
      '.v8-calc .ph-item{justify-content:center;padding:11px 0;background:rgba(255,255,255,.1);font:800 17px ' + FFX + ';}',
      '.v8-calc .ph-item.op{background:#ff9a3c;color:#1b0614;}.v8-calc .ph-item.w2{grid-column:span 2;}',
      '.v8-disp{padding:10px 12px;text-align:right;font:300 32px "Segoe UI",' + FFX + ';background:rgba(255,255,255,.06);border-radius:12px;min-height:42px;overflow:hidden;}',
      '.v8-mem{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;}',
      '.v8-mem .ph-item{justify-content:center;height:46px;font:700 22px ' + FFX + ';background:#2a2250;border-radius:10px;padding:0;}',
      '.v8-mem .ph-item.up{background:#fff;}.v8-mem .ph-item.done{background:#1f7a4a;}',
      '.v8-snake{display:block;margin:6px auto;border-radius:8px;background:#0a1a10;border:2px solid #2fbf71;}',
      '.v8-spark{width:100%;height:34px;}',
      '.v8-up{color:#8dff9a;}.v8-dn{color:#ff7a7a;}'
    ];
    var st = document.createElement('style'); st.id = 'v8-css'; st.textContent = c.join('\n'); document.head.appendChild(st);
  }
  function addMoneyU(n) { if (G.addMoney) G.addMoney(n); else { var p = P(); p.money = Math.max(0, (p.money || 0) + n); } }
  function v8s() { return (G.story && G.story.v8) || null; }
  function moneyNow() { var p = P(); return p ? (p.money || 0) : 0; }
  function adjU(n) { var v = v8s(); return v ? v.adj(n) : n; }
  function lsJ(k, d) { try { var r = localStorage.getItem(k); return r ? JSON.parse(r) : d; } catch (e) { return d; } }
  function lsS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }

  /* ---------------- generic modal (freezes game input, restores on close) ---------------- */
  var MD = { name: null, wrap: null, onKey: null, onClose: null, tick: null };
  function mdOpen(name, build, onKey, onClose, tick) {
    if (MD.name) mdClose();
    var s = S(); if (!s.running || s.paused || s.chatOpen || (P() && P().alive === false)) return false;
    if (PH.open) closePhone(true);
    v8css();
    MD.name = name; MD.onKey = onKey || null; MD.onClose = onClose || null; MD.tick = tick || null;
    MD.wrap = $('div', null, 'v8-modal', root);
    build(MD.wrap);
    s.uiModal = name;
    if (G.input) { G.input.keys = {}; G.input.mouseDown = false; G.input.rightDown = false; G.input.mouseDX = 0; G.input.mouseDY = 0; }
    if (document.exitPointerLock) { try { document.exitPointerLock(); } catch (e) { } }
    return true;
  }
  function mdClose() {
    if (!MD.name) return;
    var cb = MD.onClose, wrap = MD.wrap; MD.name = null; MD.onKey = null; MD.onClose = null; MD.tick = null; MD.wrap = null;
    S().uiModal = null;
    if (cb) { try { cb(); } catch (e) { } }
    if (wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap);
    if (G.input) { G.input.keys = {}; G.input.mouseDown = false; G.input.rightDown = false; G.input.mouseDX = 0; G.input.mouseDY = 0; }
    lockPointer();
  }
  function mdKey(e) {
    if (!MD.name) return false;
    if (e.code === 'F3' || e.code === 'F4') return false;
    var t = e.target;
    if (isTextTarget(t) && e.code !== 'Escape') { e.stopPropagation(); return true; }
    e.stopImmediatePropagation(); e.preventDefault();
    if (e.type === 'keydown') {
      if (e.code === 'Escape') { mdClose(); return true; }
      if (MD.onKey) { try { MD.onKey(e.code, e); } catch (er) { if (window.console) console.error('[ui v8]', er); } }
    }
    return true;
  }
  function mkBtn(parent, txt, cls, fn) { var b = $('div', null, 'v8-btn ' + (cls || ''), parent, txt); b.addEventListener('click', function (e) { e.stopPropagation(); fn(); }); return b; }
  function scrollSel(list, idx) { var r = list.children[idx]; if (r && r.scrollIntoView) { try { r.scrollIntoView({ block: 'nearest' }); } catch (e) { } } }

  /* ---------------- 試衣間 ---------------- */
  var STUB_OUT = [['街頭連帽外套', 120, '#7a2bff'], ['白色運動套裝', 150, '#f2f2f2'], ['皮夾克', 260, '#2a2a2a'], ['夏威夷襯衫', 90, '#ff7a45'], ['西裝筆挺', 380, '#1c2a44'],
    ['霓虹風潮服', 200, '#35f4ff'], ['工裝背心', 110, '#6b7a3a'], ['復古牛仔', 140, '#3d6db3'], ['粉紅洋裝', 170, '#ff9ac4'], ['黑色風衣', 300, '#111111'], ['海灘度假裝', 80, '#ffd23c'], ['軍綠夾克', 160, '#4a5a32']];
  function catalogFor(ch) {
    var pl = G.player, list = null;
    if (pl && typeof pl.outfitCatalog === 'function') { try { list = pl.outfitCatalog(ch); } catch (e) { list = null; } }
    if (list && list.length) return { list: list, stub: false };
    return { list: STUB_OUT.map(function (o, i) { return { id: 'stub' + i, name: o[0], price: o[1], tags: [], col: o[2] }; }), stub: true };
  }
  function outfitCol(o, i) { return o.col || o.color || 'hsl(' + ((i * 47) % 360) + ',60%,55%)'; }
  function openTryOn(shop, opts) {
    opts = opts || {};
    var sv = v8s(), pl = G.player, ch = (pl && pl.current) || 'lucia', cat = catalogFor(ch), list = cat.list, idx = 0, rowsEl, listEl, priceEl, msgEl, buyBtn, moneyEl;
    var yaw0 = pl ? pl.camYaw : 0, pitch0 = pl ? pl.pitch : 0, rot = 0;
    var cur = null; try { cur = (pl && pl.getOutfits && pl.getOutfits()[ch]); } catch (e) { }
    function owned(o) { return sv ? sv.outfitOwned(ch, o.id) : false; }
    if (opts.ownedOnly) {
      list = list.filter(function (o) { return owned(o) || o.id === cur; });
      if (!list.length) { addFeed('衣櫃是空的，先去服飾店買衣服'); return false; }
    }
    for (var q = 0; q < list.length; q++) if (list[q].id === cur) idx = q;
    function preview(i) {
      var o = list[i]; if (!o) return;
      if (pl && typeof pl.previewOutfit === 'function') { try { pl.previewOutfit(ch, o.id); } catch (e) { } }
    }
    function render() {
      for (var i = 0; i < rowsEl.length; i++) rowsEl[i].classList.toggle('sel', i === idx);
      var o = list[idx], own = owned(o), price = sv ? sv.adj(o.price) : o.price;
      priceEl.innerHTML = own ? '<span class="v8-badge">已擁有</span> 可免費換上' : '價格 <b style="color:#ffd23c;font-size:20px">$' + fmt(price) + '</b>' + (sv && sv.priceMul() !== 1 ? ' <small style="opacity:.6">（聲望' + (sv.priceMul() < 1 ? '折扣' : '加價') + '）</small>' : '');
      buyBtn.textContent = own ? '穿上' : '購買並穿上';
      moneyEl.textContent = '$' + fmt(moneyNow());
      scrollSel(listEl, idx);
    }
    function select(i) { idx = (i + list.length) % list.length; msgEl.textContent = ''; msgEl.className = 'v8-msg'; preview(idx); render(); }
    function buy() {
      var o = list[idx]; if (!o) return;
      if (!owned(o) && moneyNow() < (sv ? sv.adj(o.price) : o.price)) { msgEl.textContent = '金額不足'; msgEl.className = 'v8-msg bad'; return; }
      if (!sv) { msgEl.textContent = '系統忙碌中'; msgEl.className = 'v8-msg bad'; return; }
      var r = sv.buyOutfit(ch, o.id, o.price);
      if (r && r.ok) { msgEl.textContent = r.free ? '已換上' : r.msg; msgEl.className = 'v8-msg ok'; if (pl && pl.previewOutfit) { try { pl.previewOutfit(ch, o.id); } catch (e) { } } for (var i = 0; i < rowsEl.length; i++) refreshRow(i); }
      else { msgEl.textContent = (r && r.msg) || '金額不足'; msgEl.className = 'v8-msg bad'; }
      render();
    }
    function refreshRow(i) { var o = list[i], b = rowsEl[i].querySelector('.pr'); b.innerHTML = owned(o) ? '<span class="v8-badge">已擁有</span>' : '$' + fmt(sv ? sv.adj(o.price) : o.price); }
    function rotate(d) { rot += d; }
    var ok = mdOpen('tryon', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:22px;top:56%;transform:translateY(-50%);width:340px;max-height:80vh;';
      moneyEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, opts.wardrobe ? '衣櫃' : '試衣間');
      $('div', null, 'sub', pn, esc((shop && (shop.nameZh || shop.name)) || (opts.wardrobe ? '安全屋' : '服飾店')) + ' · ' + esc(ch === 'jason' ? '傑斯' : '露娜') + (cat.stub ? ' · 預覽載入中' : '') + (opts.wardrobe ? ' · 只列出已購買的衣服' : ' · 試穿免費，只有按「購買」才會扣款'));
      listEl = $('div', null, 'v8-list', pn); rowsEl = [];
      list.forEach(function (o, i) {
        var r = $('div', null, 'v8-row', listEl, '<span class="v8-sw" style="background:' + outfitCol(o, i) + '"></span><span class="nm">' + esc(o.name) + '</span><span class="pr"></span>');
        r.addEventListener('mouseenter', function () { if (idx !== i) select(i); });
        r.addEventListener('click', function () { select(i); });
        rowsEl.push(r); refreshRow(i);
      });
      priceEl = $('div', null, '', pn, ''); priceEl.style.cssText = 'font:700 14px ' + FFX + ';margin-top:6px;';
      msgEl = $('div', null, 'v8-msg', pn, '');
      var rb = $('div', null, 'v8-rot', pn);
      mkBtn(rb, '⟲ 左轉', '', function () { rotate(-0.5); }); mkBtn(rb, '右轉 ⟳', '', function () { rotate(0.5); });
      var bt = $('div', null, 'v8-btns', pn);
      buyBtn = mkBtn(bt, '購買並穿上', 'go', buy);
      mkBtn(bt, '試穿結束', '', function () { mdClose(); });
      $('div', null, 'v8-hint', pn, '↑↓ ←→ 瀏覽 · Q/E 旋轉視角 · Enter 購買 · Esc 結束（不扣款，還原原本的衣服）');
    }, function (code) {
      if (code === 'ArrowUp' || code === 'ArrowLeft') select(idx - 1);
      else if (code === 'ArrowDown' || code === 'ArrowRight') select(idx + 1);
      else if (code === 'KeyQ') rotate(-0.35); else if (code === 'KeyE') rotate(0.35);
      else if (code === 'Enter' || code === 'NumpadEnter') buy();
    }, function () {
      // close: revert preview (no charge) and restore camera
      if (pl && typeof pl.previewOutfit === 'function') { try { pl.previewOutfit(ch, null); } catch (e) { } }
      if (pl) { pl.camYaw = yaw0; pl.pitch = pitch0; }
    }, function () {
      var st = P();
      if (pl && st) { var target = (st.yaw || 0) + Math.PI + rot; var d = target - pl.camYaw; while (d > Math.PI) d -= 6.2832; while (d < -Math.PI) d += 6.2832; pl.camYaw += d * 0.12; pl.pitch = -0.05; }
      if (moneyEl) moneyEl.textContent = '$' + fmt(moneyNow());
    });
    if (ok) { select(idx); return true; }
    return false;
  }

  /* ---------------- 商店（零食/裝備） ---------------- */
  function openStore(shop) {
    var sv = v8s(); if (!sv) return false;
    var type = (shop && shop.type) || 'convenience', ids = sv.storeStock[type] || sv.storeStock.convenience, idx = 0, rows = [], listEl, msgEl, moneyEl;
    function render() {
      for (var i = 0; i < rows.length; i++) { rows[i].classList.toggle('sel', i === idx); var it = sv.items[ids[i]]; rows[i].querySelector('.pr').textContent = '$' + fmt(sv.adj(it.price)); rows[i].querySelector('small').textContent = it.desc + ' · 持有 ' + sv.invCount(ids[i]); }
      moneyEl.textContent = '$' + fmt(moneyNow()); scrollSel(listEl, idx);
    }
    function buy(use) {
      var r = sv.buyItem(ids[idx], 1, use); msgEl.textContent = r.msg; msgEl.className = 'v8-msg ' + (r.ok ? 'ok' : 'bad'); render();
    }
    return mdOpen('store', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(430px,94vw);';
      moneyEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, esc((shop && (shop.nameZh || shop.name)) || '商店'));
      var pm = sv.priceMul();
      $('div', null, 'sub', pn, '聲望：' + sv.repTitle() + '（' + sv.rep() + '）' + (pm < 1 ? ' · 享折扣' : pm > 1 ? ' · 店家加價' : ''));
      listEl = $('div', null, 'v8-list', pn);
      ids.forEach(function (id, i) {
        var it = sv.items[id], r = $('div', null, 'v8-row', listEl, '<span style="font-size:22px">' + it.ic + '</span><span class="nm">' + esc(it.name) + '<small></small></span><span class="pr"></span>');
        r.addEventListener('mouseenter', function () { idx = i; render(); }); r.addEventListener('click', function () { idx = i; render(); buy(false); }); rows.push(r);
      });
      msgEl = $('div', null, 'v8-msg', pn, '');
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '購買', 'go', function () { buy(false); }); mkBtn(bt, '買了就用', '', function () { buy(true); }); mkBtn(bt, '離開', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 購買 · U 買了就用 · Esc 離開');
    }, function (code) {
      if (code === 'ArrowUp') { idx = (idx + ids.length - 1) % ids.length; render(); } else if (code === 'ArrowDown') { idx = (idx + 1) % ids.length; render(); }
      else if (code === 'Enter' || code === 'NumpadEnter') buy(false); else if (code === 'KeyU') buy(true);
    }, null, function () { moneyEl.textContent = '$' + fmt(moneyNow()); }) && (render(), true);
  }

  /* ---------------- 槍械商店 ---------------- */
  var SLOT_ZH = ['近戰', '手槍', '衝鋒槍', '步槍', '重武器', '投擲物'], SLOT_KEYS = ['melee', 'pistol', 'smg', 'rifle', 'heavy', 'throw'];
  function slotOf(w, zeroBased) {
    var s = w.slot;
    if (typeof s === 'number') { var i = zeroBased ? s : s - 1; return SLOT_KEYS[Math.max(0, Math.min(5, i))]; }
    s = String(s || w.type || '').toLowerCase();
    var id = String(w.id || '').toLowerCase(), all = s + ' ' + id;
    if (/throw|grenade$|molotov|smoke|flash|gadget|syringe|medic/.test(all) && !/launcher/.test(all)) return 'throw';
    if (/heavy|launcher|rocket|rpg|flame/.test(all)) return 'heavy';
    if (/melee|fist|knife|bat|machete|crowbar|blade/.test(all)) return 'melee';
    if (/smg|submachine|uzi/.test(all)) return 'smg';
    if (/pistol|handgun|sidearm|revolver/.test(all)) return 'pistol';
    if (/rifle|assault|sniper|shotgun|carbine|long/.test(all)) return 'rifle';
    return SLOT_KEYS.indexOf(s) >= 0 ? s : 'rifle';
  }
  var WL_STUB = [{ id: 'fists', name: '拳頭', slot: 'melee', price: 0, owned: true }, { id: 'pistol', name: '手槍', slot: 'pistol', price: 250 }, { id: 'smg', name: '衝鋒槍', slot: 'smg', price: 900 }, { id: 'shotgun', name: '霰彈槍', slot: 'rifle', price: 1100 }];
  function weaponList() {
    var pl = G.player, l = null;
    if (pl && typeof pl.weaponList === 'function') { try { l = pl.weaponList(); } catch (e) { l = null; } }
    if (l && l.length) { var zb = false; for (var i = 0; i < l.length; i++) if (l[i].slot === 0) zb = true; return l.map(function (w) { var c = {}; for (var k in w) c[k] = w[k]; c._slot = slotOf(w, zb); return c; }); }
    var ws = pl && pl.weapons || DEF_WEAPONS;
    return ws.map(function (w) { var st = WL_STUB.filter(function (x) { return x.id === w.id || (/^fist/.test(w.id) && x.id === 'fists'); })[0] || { slot: 'rifle', price: 500 };
      return { id: w.id, name: w.name, slot: st.slot, _slot: slotOf(st), price: st.price || 0, owned: true, ammo: w.clip, mag: w.max, melee: !!w.melee }; });
  }
  function ammoOf(w) { if (w._slot === 'melee' || w.type === 'melee') return '∞'; var a = w.ammo; return a == null ? '' : String(a); }
  function openGunShop(shop) {
    var sv = v8s(), pl = G.player; if (!sv) return false;
    var rows = [], listEl, msgEl, moneyEl, idx = 0, items = [], confirm = null;
    function build() {
      items = [];
      var wl = weaponList(), g;
      SLOT_KEYS.forEach(function (sk, si) {
        var grp = wl.filter(function (w) { return w._slot === sk && (w.price > 0 || !w.owned); });
        if (!grp.length) return;
        items.push({ sec: SLOT_ZH[si] });
        grp.forEach(function (w) { items.push({ w: w }); });
      });
      var attSec = false;
      wl.forEach(function (w) {
        if (!w.owned || !w.canAttach || !pl || typeof pl.attachmentList !== 'function') return;
        if (!attSec) { items.push({ sec: '武器附件（買了永久裝上）' }); attSec = true; }
        pl.attachmentList(w.id).forEach(function (a) { items.push({ att: { wid: w.id, wname: w.name, type: a.type, name: a.name, desc: a.desc, price: a.price, owned: a.owned } }); });
      });
      items.push({ sec: '彈藥與裝備' });
      items.push({ ammoAll: true });
      ['armor', 'lockpick'].forEach(function (id) { items.push({ item: id }); });
    }
    function rowHtml(it) {
      if (it.sec) return '<span class="v8-sec" style="margin:0">' + it.sec + '</span>';
      if (it.att) { var at = it.att; return '<span class="nm">' + esc(at.wname) + '　' + esc(at.name) + '<small>' + esc(at.desc) + (at.owned ? ' · 已裝上' : '') + '</small></span><span class="pr">' + (at.owned ? '已擁有' : '$' + fmt(sv.adj(at.price))) + '</span>'; }
      if (it.ammoAll) return '<span class="nm">補滿全部彈藥<small>所有持有的武器</small></span><span class="pr">$' + fmt(sv.adj(200)) + '</span>';
      if (it.item) { var m = sv.items[it.item]; return '<span style="font-size:20px">' + m.ic + '</span><span class="nm">' + esc(m.name) + '<small>' + esc(m.desc) + ' · 持有 ' + sv.invCount(it.item) + '</small></span><span class="pr">$' + fmt(sv.adj(m.price)) + '</span>'; }
      var w = it.w, own = !!w.owned, price = own ? Math.max(20, Math.round((w.price || 100) * 0.15)) : (w.price || 0);
      return '<span class="nm">' + esc(w.name) + '<small>' + (own ? '已擁有 · 彈藥 ' + esc(ammoOf(w)) + ' · 點此補彈' : '未擁有') + '</small></span><span class="pr">' + (own ? '補彈 ' : '') + '$' + fmt(sv.adj(price)) + '</span>';
    }
    function render(keep) {
      if (!keep) build();
      listEl.innerHTML = ''; rows = [];
      items.forEach(function (it, i) {
        var r = $('div', null, it.sec ? 'v8-sec' : 'v8-row', listEl, rowHtml(it));
        if (!it.sec) { r.addEventListener('mouseenter', function () { idx = i; mark(); }); r.addEventListener('click', function () { idx = i; mark(); ask(); }); }
        rows.push(r);
      });
      moneyEl.textContent = '$' + fmt(moneyNow()); mark();
    }
    function mark() { for (var i = 0; i < rows.length; i++) rows[i].classList.toggle('sel', i === idx && !items[i].sec); if (rows[idx]) scrollSel(listEl, idx); }
    function move(d) { var n = items.length, i = idx; for (var k = 0; k < n; k++) { i = (i + d + n) % n; if (!items[i].sec) break; } idx = i; mark(); }
    function priceOf(it) {
      if (it.att) return sv.adj(it.att.price);
      if (it.ammoAll) return sv.adj(200); if (it.item) return sv.adj(sv.items[it.item].price);
      var w = it.w, own = !!w.owned; return sv.adj(own ? Math.max(20, Math.round((w.price || 100) * 0.15)) : (w.price || 0));
    }
    function nameOf(it) { if (it.att) return it.att.wname + ' ' + it.att.name; return it.ammoAll ? '補滿全部彈藥' : it.item ? sv.items[it.item].name : (it.w.owned ? it.w.name + ' 彈藥' : it.w.name); }
    function ask() { var it = items[idx]; if (!it || it.sec) return; if (it.att && it.att.owned) { msgEl.textContent = '已經裝上了'; msgEl.className = 'v8-msg bad'; return; } confirm = it; showConfirm(); }
    var cfEl;
    function showConfirm() {
      if (!cfEl) return;
      if (!confirm) { cfEl.style.display = 'none'; return; }
      cfEl.style.display = 'block';
      cfEl.querySelector('.q').textContent = '確定購買「' + nameOf(confirm) + '」？ $' + fmt(priceOf(confirm));
    }
    function doBuy() {
      var it = confirm; confirm = null; showConfirm(); if (!it) return;
      var cost = priceOf(it);
      if (it.att && pl && pl.hasAttachment && pl.hasAttachment(it.att.wid, it.att.type)) { msgEl.textContent = '已經裝上了'; msgEl.className = 'v8-msg bad'; render(false); return; }
      if (moneyNow() < cost) { msgEl.textContent = '金額不足'; msgEl.className = 'v8-msg bad'; return; }
      var ok = false, msg = '';
      if (it.att) {
        if (pl && typeof pl.giveAttachment === 'function') {
          if (sv.spend(cost, 'weapon')) { var fit = false; try { fit = pl.giveAttachment(it.att.wid, it.att.type); } catch (e) { fit = false; } if (fit) { ok = true; msg = '已裝上：' + it.att.wname + ' ' + it.att.name + '  -$' + cost; } else { addMoneyU(cost); msg = '無法安裝，已退款'; } }
        } else msg = '附件系統尚未就緒';
      }
      else if (it.ammoAll) { ok = sv.refillAmmo(200); msg = ok ? '彈藥已補滿' : ''; }
      else if (it.item) { var r = sv.buyItem(it.item, 1, false); ok = r.ok; msg = r.msg; }
      else {
        var w = it.w;
        if (pl && typeof pl.giveWeapon === 'function') {
          if (sv.spend(cost, 'weapon')) { try { pl.giveWeapon(w.id, (w.mag || 12) * (w.owned ? 2 : 3)); ok = true; msg = (w.owned ? '補充彈藥：' : '購買：') + w.name + '  -$' + cost; } catch (e) { addMoneyU(cost); msg = '購買失敗，已退款'; } }
        } else { msg = '武器系統尚未就緒'; }
      }
      msgEl.textContent = msg || '金額不足'; msgEl.className = 'v8-msg ' + (ok ? 'ok' : 'bad'); render(false);
    }
    return mdOpen('gunshop', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(480px,94vw);';
      moneyEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, esc((shop && (shop.nameZh || shop.name)) || '槍械行'));
      $('div', null, 'sub', pn, '依類別瀏覽 · 聲望：' + sv.repTitle() + '（' + sv.rep() + '）');
      listEl = $('div', null, 'v8-list', pn);
      msgEl = $('div', null, 'v8-msg', pn, '');
      cfEl = $('div', null, '', pn, '<div class="q" style="font:800 15px ' + FFX + ';color:#ffd23c;margin-bottom:6px"></div>'); cfEl.style.cssText = 'display:none;padding:10px;border-radius:12px;background:rgba(255,210,60,.12);border:1px solid #ffd23c;margin-top:6px;';
      var cb = $('div', null, 'v8-btns', cfEl); mkBtn(cb, '確定購買', 'go', doBuy); mkBtn(cb, '取消', '', function () { confirm = null; showConfirm(); });
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '購買', 'go', ask); mkBtn(bt, '離開', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 購買（會再確認一次）· Esc 離開');
      render(false);
    }, function (code) {
      if (confirm) { if (code === 'Enter' || code === 'NumpadEnter') doBuy(); else if (code === 'Backspace' || code === 'KeyN') { confirm = null; showConfirm(); } return; }
      if (code === 'ArrowUp') move(-1); else if (code === 'ArrowDown') move(1); else if (code === 'Enter' || code === 'NumpadEnter') ask();
    }, null, function () { moneyEl.textContent = '$' + fmt(moneyNow()); }) && (idx = 0, move(1), true);
  }

  /* ---------------- 背包 ---------------- */
  function openInventory() {
    var sv = v8s(); if (!sv) return false;
    var idx = 0, listEl, msgEl, list = [];
    function render() {
      list = sv.invList(); listEl.innerHTML = '';
      if (!list.length) $('div', null, 'v8-hint', listEl, '背包是空的。到超商或槍械行購買道具。');
      list.forEach(function (it, i) {
        var r = $('div', null, 'v8-row' + (i === idx ? ' sel' : ''), listEl, '<span style="font-size:22px">' + it.ic + '</span><span class="nm">' + esc(it.name) + '<small>' + esc(it.desc) + '</small></span><span class="pr">×' + it.count + '</span>');
        r.addEventListener('mouseenter', function () { idx = i; render(); }); r.addEventListener('click', function () { idx = i; use(); });
      });
    }
    function use() { var it = list[idx]; if (!it) return; var r = sv.useItem(it.id); msgEl.textContent = r.msg || ''; msgEl.className = 'v8-msg ' + (r.ok ? 'ok' : 'bad'); render(); if (idx >= list.length) idx = Math.max(0, list.length - 1); }
    return mdOpen('inventory', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(420px,94vw);';
      $('h2', null, '', pn, '背包'); $('div', null, 'sub', pn, '聲望：' + sv.repTitle() + '（' + sv.rep() + '）');
      listEl = $('div', null, 'v8-list', pn); msgEl = $('div', null, 'v8-msg', pn, '');
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '使用', 'go', use); mkBtn(bt, '關閉', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 使用 · I / Esc 關閉');
      render();
    }, function (code) {
      if (code === 'KeyI') { mdClose(); return; }
      if (code === 'ArrowUp') { idx = Math.max(0, idx - 1); render(); } else if (code === 'ArrowDown') { idx = Math.min(list.length - 1, idx + 1); render(); } else if (code === 'Enter' || code === 'NumpadEnter') use();
    });
  }

  /* ---------------- 賭場（虛構籌碼：21 點、輪盤） ---------------- */
  var SUITS = ['♠', '♥', '♦', '♣'], RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  function cardV(c) { return c.r === 0 ? 11 : Math.min(10, c.r + 1); }
  function handV(h) { var t = 0, a = 0; h.forEach(function (c) { t += cardV(c); if (c.r === 0) a++; }); while (t > 21 && a > 0) { t -= 10; a--; } return t; }
  function cardHtml(c, hide) { if (hide) return '<span class="v8-card back">?</span>'; return '<span class="v8-card' + (c.s === 1 || c.s === 2 ? ' red' : '') + '">' + SUITS[c.s] + RANKS[c.r] + '</span>'; }
  function openCasino() {
    var sv = v8s(); if (!sv) return false;
    var tab = 'bj', bet = 100, msg = '', bodyEl, chipEl, deck = [], pl = [], dl = [], phase = 'bet', rl = { spinning: false, res: null, pick: 'red', num: 7 };
    function chips() { return sv.chips; }
    function draw() { if (deck.length < 12) { deck = []; for (var s = 0; s < 4; s++) for (var r = 0; r < 13; r++) deck.push({ s: s, r: r }); for (var i = deck.length - 1; i > 0; i--) { var j = (Math.random() * (i + 1)) | 0, t = deck[i]; deck[i] = deck[j]; deck[j] = t; } } return deck.pop(); }
    function setMsg(t) { msg = t; }
    function addChips(n) { sv.chips = chips() + n; }
    function render() {
      chipEl.textContent = '籌碼 ' + fmt(chips());
      var h = '<div class="v8-tabs"><div class="v8-tab' + (tab === 'bj' ? ' on' : '') + '" data-t="bj">21 點</div><div class="v8-tab' + (tab === 'rl' ? ' on' : '') + '" data-t="rl">輪盤</div></div>';
      h += '<div style="margin:6px 0">下注：' + [50, 100, 500, 1000].map(function (b) { return '<span class="v8-tab' + (bet === b ? ' on' : '') + '" data-b="' + b + '" style="display:inline-block;margin:0 3px;padding:5px 12px">' + b + '</span>'; }).join('') + '</div>';
      if (tab === 'bj') {
        h += '<div>莊家 ' + (phase === 'play' ? '' : '(' + handV(dl) + ')') + '</div><div>' + dl.map(function (c, i) { return cardHtml(c, phase === 'play' && i === 1); }).join('') + '</div>';
        h += '<div style="margin-top:6px">你 ' + (pl.length ? '(' + handV(pl) + ')' : '') + '</div><div>' + pl.map(function (c) { return cardHtml(c); }).join('') + '</div>';
        h += '<div class="v8-btns">' + (phase === 'play' ? '<div class="v8-btn go" data-a="hit">要牌</div><div class="v8-btn" data-a="stand">停牌</div>' + (pl.length === 2 && chips() >= bet * 2 ? '<div class="v8-btn" data-a="dbl">雙倍</div>' : '') : '<div class="v8-btn go" data-a="deal">發牌</div>') + '</div>';
      } else {
        h += '<div style="margin:6px 0">押注：' + [['red', '紅'], ['black', '黑'], ['odd', '單'], ['even', '雙'], ['low', '1-18'], ['high', '19-36'], ['num', '號碼']].map(function (p) { return '<span class="v8-tab' + (rl.pick === p[0] ? ' on' : '') + '" data-p="' + p[0] + '" style="display:inline-block;margin:2px;padding:5px 10px">' + p[1] + '</span>'; }).join('') + '</div>';
        if (rl.pick === 'num') h += '<div>號碼 <span class="v8-tab" data-n="-1" style="display:inline-block;padding:3px 10px">－</span> <b style="font-size:18px">' + rl.num + '</b> <span class="v8-tab" data-n="1" style="display:inline-block;padding:3px 10px">＋</span>（中獎 35 倍）</div>';
        h += '<div style="font:900 56px ' + FFX + ';text-align:center;margin:8px 0;color:' + (rl.res == null ? '#fff' : (rl.res === 0 ? '#2fbf71' : RED.indexOf(rl.res) >= 0 ? '#ff5a5a' : '#ddd')) + '">' + (rl.res == null ? '—' : rl.res) + '</div>';
        h += '<div class="v8-btns"><div class="v8-btn go' + (rl.spinning ? ' dis' : '') + '" data-a="spin">轉動輪盤</div></div>';
      }
      h += '<div class="v8-msg ' + (/贏|獲勝|二十一點/.test(msg) ? 'ok' : /輸|爆牌|沒中/.test(msg) ? 'bad' : '') + '">' + esc(msg) + '</div>';
      if (chips() < 50) h += '<div class="v8-btns"><div class="v8-btn" data-a="dole">領取救濟籌碼 +500</div></div>';
      bodyEl.innerHTML = h;
    }
    var RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
    function act(a) {
      if (a === 'dole') { if (chips() < 50) { addChips(500); setMsg('收下救濟籌碼 +500'); } }
      else if (tab === 'bj') {
        if (a === 'deal' && phase !== 'play') {
          if (chips() < bet) { setMsg('籌碼不足'); render(); return; }
          addChips(-bet); pl = [draw(), draw()]; dl = [draw(), draw()]; phase = 'play'; setMsg('');
          if (handV(pl) === 21) { finish(true); }
        } else if (phase === 'play') {
          if (a === 'hit') { pl.push(draw()); if (handV(pl) > 21) finish(false); else if (handV(pl) === 21) act('stand'); }
          else if (a === 'dbl' && chips() >= bet) { addChips(-bet); bet *= 2; pl.push(draw()); var bb = bet; if (handV(pl) > 21) finish(false); else finish(); bet = bb / 2; }
          else if (a === 'stand') finish();
        }
      } else if (tab === 'rl' && a === 'spin' && !rl.spinning) {
        if (chips() < bet) { setMsg('籌碼不足'); render(); return; }
        addChips(-bet); rl.spinning = true; setMsg(''); var t0 = 0, iv = setInterval(function () { rl.res = (Math.random() * 37) | 0; t0++; if (!MD.name) { clearInterval(iv); return; } if (t0 > 14) { clearInterval(iv); rl.spinning = false; settleRl(); } render(); }, 90);
      }
      render();
    }
    function finish(bjNatural) {
      phase = 'bet';
      var pv = handV(pl);
      if (pv > 21) { setMsg('爆牌，你輸了 ' + bet); return; }
      while (handV(dl) < 17) dl.push(draw());
      var dv = handV(dl);
      if (bjNatural && pv === 21 && pl.length === 2) { var win = Math.round(bet * 2.5); addChips(win); setMsg('二十一點！贏得 ' + (win - bet)); return; }
      if (dv > 21 || pv > dv) { addChips(bet * 2); setMsg('你贏了 ' + bet); } else if (pv === dv) { addChips(bet); setMsg('平手，退還下注'); } else setMsg('莊家獲勝，你輸了 ' + bet);
    }
    function settleRl() {
      var r = rl.res, win = 0, p = rl.pick;
      if (p === 'red') win = RED.indexOf(r) >= 0 ? 2 : 0; else if (p === 'black') win = (r > 0 && RED.indexOf(r) < 0) ? 2 : 0;
      else if (p === 'odd') win = (r > 0 && r % 2 === 1) ? 2 : 0; else if (p === 'even') win = (r > 0 && r % 2 === 0) ? 2 : 0;
      else if (p === 'low') win = (r >= 1 && r <= 18) ? 2 : 0; else if (p === 'high') win = r >= 19 ? 2 : 0; else if (p === 'num') win = r === rl.num ? 36 : 0;
      if (win) { addChips(bet * win); setMsg('開出 ' + r + '，你贏了 ' + (bet * win - bet)); } else setMsg('開出 ' + r + '，沒中，輸了 ' + bet);
    }
    return mdOpen('casino', function (wrap) {
      var pn = $('div', null, 'v8-panel v8-center', wrap);
      chipEl = $('span', null, 'v8-money', pn, ''); $('h2', null, '', pn, '霓虹賭場'); $('div', null, 'sub', pn, '遊戲內虛構籌碼，與現金無關');
      bodyEl = $('div', null, '', pn); $('div', null, 'v8-hint', pn, 'Enter 發牌/轉盤 · Esc 離開');
      bodyEl.addEventListener('click', function (e) {
        var t = e.target; while (t && t !== bodyEl && !(t.dataset && (t.dataset.t || t.dataset.b || t.dataset.a || t.dataset.p || t.dataset.n))) t = t.parentNode;
        if (!t || t === bodyEl) return; var d = t.dataset;
        if (d.t) tab = d.t; else if (d.b) { if (phase !== 'play') bet = +d.b; } else if (d.p) rl.pick = d.p; else if (d.n) rl.num = (rl.num + (+d.n) + 37) % 37; else if (d.a) { act(d.a); return; }
        render();
      });
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '離開賭場', '', mdClose);
      render();
    }, function (code) { if (code === 'Enter' || code === 'NumpadEnter') act(tab === 'bj' ? (phase === 'play' ? 'hit' : 'deal') : 'spin'); },
    function () { if (G.story && G.story.save) { try { G.story.save(true); } catch (e) { } } });
  }

  /* ---------------- 照片（相機 / 相簿） ---------------- */
  var PHOTO_KEY = 'gtaswarm.v8.photos', PHOTO_MAX = 12;
  function photos() { return lsJ(PHOTO_KEY, []); }
  function takePhoto(reason) {
    var r = G.renderer, cv = r && r.domElement; if (!cv) return null;
    try { if (G.scene && G.camera) r.render(G.scene, G.camera); } catch (e) { }
    var d = null;
    try {
      var c = document.createElement('canvas'); c.width = 240; c.height = 135;
      c.getContext('2d').drawImage(cv, 0, 0, 240, 135); d = c.toDataURL('image/jpeg', 0.6);
    } catch (e) { return null; }
    var p = P(), z = p && p.pos ? zoneInfo(p.pos.x, p.pos.z) : null, list = photos();
    list.unshift({ t: Date.now(), d: d, loc: z ? zoneZh(z) : '', why: reason || '' });
    while (list.length > PHOTO_MAX) list.pop();
    lsS(PHOTO_KEY, list);
    if (!V8U.flashEl) V8U.flashEl = $('div', 'v8-flash', '', root);
    V8U.flashEl.style.transition = 'none'; V8U.flashEl.style.opacity = '.85'; void V8U.flashEl.offsetWidth; V8U.flashEl.style.transition = 'opacity .35s'; V8U.flashEl.style.opacity = '0';
    addFeed('照片已存入相簿（' + list.length + '/' + PHOTO_MAX + '）');
    if (G.audio && G.audio.playDing) { try { G.audio.playDing(); } catch (e) { } }
    return d;
  }

  /* ---------------- 對話泡泡 / 聲望提示 / 互動提示 ---------------- */
  function showBubble(name, text) {
    v8css();
    if (!V8U.bubble) V8U.bubble = $('div', 'v8-bubble', '', root);
    V8U.bubble.innerHTML = '<b>' + esc(name || '') + '</b>' + esc(text || ''); V8U.bubble.classList.add('on'); V8U.bubbleT = 4;
  }
  function repHint(d) {
    v8css();
    if (!V8U.repEl) V8U.repEl = $('div', 'v8-rep', '', root);
    var sv = v8s(), dl = d.delta || 0;
    V8U.repEl.textContent = '聲望 ' + (dl > 0 ? '+' : '') + dl + (sv ? '（' + sv.repTitle() + '）' : '');
    V8U.repEl.className = 'on ' + (dl > 0 ? 'up' : 'dn'); V8U.repT = 2.6;
  }
  function openMenu(title, sub, actions, after) {
    var idx = 0, rows = [], msgEl;
    function run() {
      var a = actions[idx]; if (!a) return;
      if (a.cost && moneyNow() < a.cost) { msgEl.textContent = '金額不足'; msgEl.className = 'v8-msg bad'; return; }
      var r = null; try { r = a.run(); } catch (e) { if (window.console) console.error(e); }
      var m = r && (r.message || r.msg), who = title;
      mdClose(); if (m) showBubble(who, m); if (after) after(r);
    }
    function mark() { for (var i = 0; i < rows.length; i++) rows[i].classList.toggle('sel', i === idx); }
    return mdOpen('menu', function (wrap) {
      var pn = $('div', null, 'v8-panel', wrap); pn.style.cssText = 'left:50%;bottom:90px;transform:translateX(-50%);width:min(380px,94vw);';
      $('h2', null, '', pn, esc(title)); if (sub) $('div', null, 'sub', pn, esc(sub));
      var ls = $('div', null, 'v8-list', pn);
      actions.forEach(function (a, i) {
        var r = $('div', null, 'v8-row', ls, '<span class="nm">' + esc(a.label) + '</span>' + (a.cost ? '<span class="pr">$' + fmt(a.cost) + '</span>' : ''));
        r.addEventListener('mouseenter', function () { idx = i; mark(); }); r.addEventListener('click', function () { idx = i; run(); }); rows.push(r);
      });
      msgEl = $('div', null, 'v8-msg', pn, '');
      var bt = $('div', null, 'v8-btns', pn); mkBtn(bt, '離開', '', mdClose);
      $('div', null, 'v8-hint', pn, '↑↓ 選擇 · Enter 確認 · Esc 離開');
      mark();
    }, function (code) {
      if (code === 'ArrowUp') { idx = (idx + actions.length - 1) % actions.length; mark(); } else if (code === 'ArrowDown') { idx = (idx + 1) % actions.length; mark(); }
      else if (code === 'Enter' || code === 'NumpadEnter' || code === 'KeyY') run();
    });
  }
  function openInteract(t) {
    var acts = (t.actions || []).map(function (a) { return { label: a.label, cost: a.cost || 0, run: function () { return G.ai.interact(t.id, a.id); } }; });
    if (!acts.length) return false;
    return openMenu(t.name || '路人', '想做什麼？', acts);
  }

  /* ---------------- 世界小物：販賣機 / 提款機（自行放置） ---------------- */
  function buildProps() {
    if (V8U.props || !window.THREE || !G.scene || !G.story || !G.story.shops || !G.story.shops.length) return;
    var T = THREE, shops = G.story.shops, list = [], w = G.world;
    var gBox = new T.BoxGeometry(1, 1, 1), mats = {
      vend: new T.MeshLambertMaterial({ color: 0xc92b3a }), atm: new T.MeshLambertMaterial({ color: 0x6b7280 }),
      scrV: new T.MeshBasicMaterial({ color: 0x9be8ff, fog: false }), scrA: new T.MeshBasicMaterial({ color: 0x4bff9a, fog: false }) };
    function spot(d) {
      for (var r = 2.6; r <= 4.4; r += 0.9) for (var k = 0; k < 8; k++) {
        var a = k * 0.785 + 0.4, x = d.x + Math.sin(a) * r, z = d.z + Math.cos(a) * r, bad = false;
        try { if (w && w.isWater && w.isWater(x, z)) bad = true; if (!bad && w && w.collide && w.collide(x, z, 0.7)) bad = true; } catch (e) { }
        if (!bad) return { x: x, z: z };
      }
      return null;
    }
    shops.forEach(function (s) {
      var kind = s.type === 'bank' ? 'atm' : (s.type === 'convenience' || s.type === 'gas') ? 'vend' : null; if (!kind || !s.door) return;
      var sp = spot(s.door); if (!sp) return;
      var g = new T.Group(), body = new T.Mesh(gBox, kind === 'vend' ? mats.vend : mats.atm), scr = new T.Mesh(gBox, kind === 'vend' ? mats.scrV : mats.scrA);
      if (kind === 'vend') { body.scale.set(0.95, 1.9, 0.8); body.position.y = 0.95; scr.scale.set(0.7, 1.0, 0.04); scr.position.set(0, 1.05, 0.42); }
      else { body.scale.set(0.75, 1.5, 0.55); body.position.y = 0.75; scr.scale.set(0.5, 0.4, 0.04); scr.position.set(0, 1.1, 0.29); }
      g.add(body); g.add(scr);
      var gy = 0; try { gy = w.groundHeight ? w.groundHeight(sp.x, sp.z) || 0 : 0; } catch (e) { }
      g.position.set(sp.x, gy, sp.z); g.rotation.y = Math.atan2(s.door.x - sp.x, s.door.z - sp.z); G.scene.add(g);
      list.push({ kind: kind, x: sp.x, z: sp.z, label: kind === 'vend' ? '使用販賣機' : '使用提款機', name: kind === 'vend' ? '販賣機' : '提款機' });
    });
    V8U.props = list;
  }
  function nearestProp(r) {
    var l = V8U.props, p = P(); if (!l || !p || !p.pos) return null;
    var best = null, bd = r * r;
    for (var i = 0; i < l.length; i++) { var dx = l[i].x - p.pos.x, dz = l[i].z - p.pos.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = l[i]; } }
    return best;
  }
  function openProp(pr) {
    var sv = v8s(); if (!sv) return false;
    if (pr.kind === 'vend') {
      return openMenu('販賣機', '投幣購買（聲望會影響價格）', [
        { label: '能量飲料（立即飲用）', cost: sv.adj(sv.items.drink.price), run: function () { var r = sv.buyItem('drink', 1, true); return { message: r.ok ? r.msg : '金額不足' }; } },
        { label: '零食（立即食用）', cost: sv.adj(sv.items.snack.price), run: function () { var r = sv.buyItem('snack', 1, true); return { message: r.ok ? r.msg : '金額不足' }; } },
        { label: '能量飲料 ×3（放進背包）', cost: sv.adj(sv.items.drink.price) * 3, run: function () { var r = sv.buyItem('drink', 3, false); return { message: r.ok ? r.msg : '金額不足' }; } }
      ]);
    }
    var b = bankData();
    return openMenu('提款機', '存款 $' + fmt(b.saving) + (b.loan ? ' · 貸款 $' + fmt(b.loan) : ''), [
      { label: '提款 $200', run: function () { return { message: bankWithdraw(200) }; } },
      { label: '提款 $1000', run: function () { return { message: bankWithdraw(1000) }; } },
      { label: '存款 $500', run: function () { return { message: bankDeposit(500) }; } },
      { label: '全部存入', run: function () { return { message: bankDeposit(moneyNow()) }; } }
    ]);
  }

  /* ---------------- 武器輪盤（依類別分組）、瞄準鏡 ---------------- */
  function wheelMode() { return !!(G.player && typeof G.player.weaponList === 'function'); }
  function v8Wheel(rdt) {
    var ww = S().weaponWheel, W = V8U.wheel, open = !!(ww && ww.open) && !PH.open && !MD.name;
    if (!V8U.w8) { V8U.w8 = $('div', 'v8-w8', '', root); V8U.w8in = $('div', null, 'in', V8U.w8); V8U.w8cur = $('div', null, 'cur-dot', V8U.w8in); }
    if (open && !W.on) {
      W.on = true; W.cx = 0; W.cy = 0; W.hov = -1; W.key = ''; V8U.w8.classList.add('on'); buildW8();
      var r = V8U.w8in.getBoundingClientRect(); W.cx = r.width / 2; W.cy = r.height / 2;
    } else if (!open && W.on) {
      W.on = false; V8U.w8.classList.remove('on');
      var it = W.items[W.hov];
      if (it && G.player && G.player.setWeapon && !(G.player.weapon && G.player.weapon.id === it.id)) { try { G.player.setWeapon(it.id); } catch (e) { } }
      return;
    }
    if (!W.on) return;
    var cells = V8U.w8in.querySelectorAll('.cell'), rr = V8U.w8in.getBoundingClientRect(), hov = -1;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i].getBoundingClientRect(), x = W.cx + rr.left, y = W.cy + rr.top;
      if (x >= c.left && x <= c.right && y >= c.top && y <= c.bottom) hov = i;
    }
    if (hov !== W.hov) { W.hov = hov; for (i = 0; i < cells.length; i++) cells[i].classList.toggle('hov', i === hov); var t = V8U.w8in.querySelector('.tt'); if (t) t.textContent = hov >= 0 ? (W.items[hov].name + ' · ' + (ammoOf(W.items[hov]) || '')) : '移動滑鼠選擇武器，放開 Q 確定'; }
    V8U.w8cur.style.left = W.cx + 'px'; V8U.w8cur.style.top = W.cy + 'px';
  }
  function buildW8() {
    var W = V8U.wheel, wl = weaponList().filter(function (w) { return w.owned !== false; }), inn = V8U.w8in, curId = G.player && G.player.weapon ? G.player.weapon.id : '';
    inn.innerHTML = ''; W.items = [];
    SLOT_KEYS.forEach(function (sk, si) {
      var g = wl.filter(function (w) { return w._slot === sk; }); if (!g.length) return;
      var col = $('div', null, 'col', inn); $('div', null, 'gt', col, SLOT_ZH[si]);
      g.forEach(function (w) {
        W.items.push(w);
        var cell = $('div', null, 'cell' + (w.id === curId ? ' cur' : ''), col), cv = $('canvas', null, '', cell); cv.width = 120; cv.height = 56;
        try { drawGunShape(cv.getContext('2d'), w.id); } catch (e) { }
        $('div', null, '', cell, esc(w.name || w.id)); $('div', null, '', cell, '<span style="color:#ffb36b">' + esc(ammoOf(w)) + '</span>' + (w.attTxt ? ' <span style="color:#7fe0ff;font-size:11px" title="附件">[' + esc(w.attTxt) + ']</span>' : ''));
      });
    });
    W.cells = inn.querySelectorAll('.cell');
    V8U.w8cur = $('div', null, 'cur-dot', inn); $('div', null, 'tt', inn, '移動滑鼠選擇武器，放開 Q 確定');
  }
  function v8Scope(on) {
    if (!V8U.scope) { V8U.scope = $('div', 'v8-scope', '', root, '<i class="h"></i><i class="v"></i><i class="dot"></i>'); }
    V8U.scope.classList.toggle('on', !!on);
  }

  /* ---------------- 每幀 ---------------- */
  function v8Frame(rdt) { try { v8FrameInner(rdt); } catch (e) { if (!V8U.err) { V8U.err = 1; if (window.console) console.error('[ui v8]', e); } } }
  function v8FrameInner(rdt) {
    if (!V8U.css) v8css();
    var p = P(); if (!p) return;
    if (MD.name && MD.tick) { try { MD.tick(rdt); } catch (e) { } }
    buildProps();
    // rep hint
    var r = typeof p.rep === 'number' ? p.rep : 0;
    if (V8U.lastRep === null) V8U.lastRep = r;
    else if (r !== V8U.lastRep) { var d = r - V8U.lastRep; V8U.lastRep = r; repHint({ delta: d, rep: r }); }
    if (V8U.repT > 0) { V8U.repT -= rdt; if (V8U.repT <= 0 && V8U.repEl) V8U.repEl.className = ''; }
    if (V8U.bubbleT > 0) { V8U.bubbleT -= rdt; if (V8U.bubbleT <= 0 && V8U.bubble) V8U.bubble.classList.remove('on'); }
    // scope
    if (!V8U.cvr) { V8U.cvr = $('div', 'v8-cover', '', root, '🛡 掩體 <small style="opacity:.7">Z 離開</small>'); V8U.cvr.style.cssText = 'position:absolute;left:50%;bottom:21%;transform:translateX(-50%);display:none;padding:4px 12px;border-radius:16px;background:rgba(10,8,24,.82);border:1px solid #7fe0ff;color:#7fe0ff;font:800 14px ' + FFX + ';z-index:20;pointer-events:none;'; }
    var cvOn = !!p.inCover && p.alive !== false && !p.vehicle; if (cvOn !== V8U.cvrOn) { V8U.cvrOn = cvOn; V8U.cvr.style.display = cvOn ? 'block' : 'none'; }
    var sc = !!p.scoped && p.alive !== false && !p.vehicle; v8Scope(sc); if (sc && el.cross) el.cross.classList.remove('on');
    // interaction scan
    V8U.niT -= rdt;
    if (V8U.niT <= 0) {
      V8U.niT = 0.12; var ni = null, pr = null;
      var INZ = null; try { var INT2 = G.story && G.story.interior; INZ = INT2 && INT2.current && INT2.current() ? INT2.zone() : null; } catch (e) { INZ = null; }
      if (!MD.name && !PH.open && !p.vehicle && p.alive !== false && !S().paused && !S().chatOpen && !(INZ && INZ.y)) {
        if (G.ai && typeof G.ai.nearestInteractable === 'function') { try { ni = G.ai.nearestInteractable(3.6) || null; } catch (e) { ni = null; } }
        if (!ni) pr = nearestProp(2.7);
      }
      V8U.ni = ni; V8U.prop = pr;
      if (!V8U.prm) V8U.prm = $('div', 'v8-prompt', '', root);
      var txt = ni ? '與 ' + esc(ni.name || '路人') + ' 互動' : pr ? esc(pr.label) : '';
      var k2 = txt; if (k2 !== V8U.prmKey) { V8U.prmKey = k2; V8U.prm.innerHTML = txt ? '<span class="kc">Y</span><span>' + txt + '</span>' : ''; V8U.prm.classList.toggle('on', !!txt); }
    }
    stocksTick(rdt);
    bankTick();
    heistHud(rdt);
  }
  // v8.6 搶銀行 HUD：錢袋金額／逃離提示 + 警報紅閃
  var HEI = { el: null, fl: null, t: 0, key: '' };
  function heistHud(rdt) {
    var h = S().bankHeist;
    if (!HEI.el) {
      HEI.el = $('div', 'v86-heist', '', root); HEI.el.style.cssText = 'position:absolute;left:50%;top:15%;transform:translateX(-50%);display:none;padding:6px 16px;border-radius:18px;background:rgba(14,8,10,.86);border:1px solid #ffd23c;color:#ffd23c;font:800 15px ' + FFX + ';z-index:21;pointer-events:none;white-space:nowrap;';
      HEI.fl = $('div', 'v86-alarm', '', root); HEI.fl.style.cssText = 'position:absolute;inset:0;display:none;pointer-events:none;z-index:19;box-shadow:inset 0 0 120px 24px rgba(255,30,60,.55);';
    }
    if (!h) { if (HEI.key) { HEI.key = ''; HEI.el.style.display = 'none'; HEI.fl.style.display = 'none'; } return; }
    HEI.t += rdt;
    var inside = !!h.inside, txt = h.bag > 0 ? '錢袋 $' + h.bag + ' — ' + (inside ? '快逃出銀行！' : '甩掉通緝才能入帳') : (inside ? '銀行搶案進行中 — 金庫在後方，按 Y 撬開' : '逃離警方，甩掉通緝！');
    if (txt !== HEI.key) { HEI.key = txt; HEI.el.textContent = txt; HEI.el.style.display = 'block'; }
    var on = inside && Math.sin(HEI.t * 7) > 0; var d = on ? 'block' : 'none'; if (HEI.fl.style.display !== d) HEI.fl.style.display = d;
  }
  function v8Keys() {
    window.addEventListener('keydown', function (e) {
      var s = S();
      if (e.repeat || isTextTarget(e.target) || !s.running || s.paused || s.chatOpen || MD.name || PH.open || (P() && P().alive === false)) return;
      if (e.code === 'KeyY') {
        var INT = G.story && G.story.interior;
        if (INT && INT.current && INT.current() && INT.use()) { e.preventDefault(); return; }
        if (V8U.ni) { e.preventDefault(); openInteract(V8U.ni); }
        else if (V8U.prop) { e.preventDefault(); openProp(V8U.prop); }
      } else if (e.code === 'KeyI') { e.preventDefault(); openInventory(); }
    });
    ['keydown', 'keyup', 'keypress'].forEach(function (ev) { window.addEventListener(ev, mdKey, true); });
    window.addEventListener('mousemove', function (e) {
      var W = V8U.wheel; if (!W.on) return;
      var r = V8U.w8in.getBoundingClientRect();
      W.cx = Math.max(0, Math.min(r.width, W.cx + (e.movementX || 0))); W.cy = Math.max(0, Math.min(r.height, W.cy + (e.movementY || 0)));
    });
    if (G.on) {
      G.on('photoRequest', function (d) { takePhoto((d && d.reason) || 'event'); });
      G.on('shopOpen', function (d) {
        d = d || {}; var t = d.type || (d.shop && d.shop.type), sh = d.shop, iid = d.interior && (d.interior.id || d.interior), itd = null;
        var wl = G.world && G.world.interiors || [];
        if (iid) { for (var wi = 0; wi < wl.length; wi++) if (wl[wi].id === iid) itd = wl[wi]; if (!t) t = d.kind || (itd && itd.kind); if (!sh && itd) sh = { type: t, id: itd.id, nameZh: itd.nameZh, name: itd.nameZh || itd.name }; }
        else if (d.shopId && !d.cart && G.world && G.world.enterInterior && !S().interior) { for (var wj = 0; wj < wl.length; wj++) if (wl[wj].id === d.shopId) { addFeed('請先走進店內（按 F 進入）'); return; } }
        if (t === 'safehouse') return;
        t = t || 'convenience'; sh = sh || { type: t };
        if (t === 'clothes') openTryOn(sh); else if (t === 'gun') openGunShop(sh); else openStore(sh);
      });
      G.on('playerDied', function () { mdClose(); });
      G.on('pause', function (d) { if (d && d.paused) mdClose(); });
    }
  }

  /* ================================================================== v8 phone apps ================================================================== */
  var V8APP = {};
  var AICON = {
    camera: '<svg viewBox="0 0 24 24"><path d="M9 4 7.6 6H4.5A2.5 2.5 0 0 0 2 8.5v9A2.5 2.5 0 0 0 4.5 20h15a2.5 2.5 0 0 0 2.5-2.5v-9A2.5 2.5 0 0 0 19.5 6h-3.1L15 4z" fill="#fff"/><circle cx="12" cy="13" r="3.8" fill="#222"/></svg>',
    album: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="#fff" stroke-width="2"/><path d="M5 17l4.5-5 3.5 3.5 2.5-2.5L19 17z" fill="#fff"/><circle cx="16" cy="9" r="1.6" fill="#fff"/></svg>',
    radio: '<svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="12" rx="3" fill="#fff"/><path d="M6 8 17 3" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="16.5" cy="14" r="3" fill="#222"/><rect x="5.5" y="11" width="6" height="1.8" fill="#222"/><rect x="5.5" y="14.5" width="6" height="1.8" fill="#222"/></svg>',
    weather: '<svg viewBox="0 0 24 24"><circle cx="8.5" cy="8.5" r="3.6" fill="#ffe27a"/><path d="M7 19a4 4 0 0 1 .4-8 5.5 5.5 0 0 1 10.6 1.4A3.3 3.3 0 0 1 17.5 19z" fill="#fff"/></svg>',
    calc: '<svg viewBox="0 0 24 24"><rect x="4" y="2.5" width="16" height="19" rx="3" fill="#fff"/><rect x="6.5" y="5" width="11" height="4" rx="1" fill="#222"/><g fill="#222"><circle cx="8.5" cy="13" r="1.3"/><circle cx="12" cy="13" r="1.3"/><circle cx="15.5" cy="13" r="1.3"/><circle cx="8.5" cy="17.5" r="1.3"/><circle cx="12" cy="17.5" r="1.3"/><circle cx="15.5" cy="17.5" r="1.3"/></g></svg>',
    notes: '<svg viewBox="0 0 24 24"><rect x="4.5" y="3" width="15" height="18" rx="2.5" fill="#fff"/><path d="M8 8h8M8 12h8M8 16h5" stroke="#d99a00" stroke-width="1.8" stroke-linecap="round"/></svg>',
    ride: '<svg viewBox="0 0 24 24"><path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11h1a1.5 1.5 0 0 1 1.5 1.5V17h-2.2a2.3 2.3 0 0 1-4.6 0H9.3a2.3 2.3 0 0 1-4.6 0H2.5v-4.5A1.5 1.5 0 0 1 4 11z" fill="#fff"/></svg>',
    stocks: '<svg viewBox="0 0 24 24"><path d="M3 18 9 11l4 4 8-9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 6h6v6" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>',
    games: '<svg viewBox="0 0 24 24"><path d="M7 7h10a5 5 0 0 1 4.9 6l-.8 4a2.6 2.6 0 0 1-4.5 1.2L15 16H9l-1.6 2.2A2.6 2.6 0 0 1 2.9 17l-.8-4A5 5 0 0 1 7 7z" fill="#fff"/><path d="M8 10v3M6.5 11.5h3" stroke="#222" stroke-width="1.6"/><circle cx="15.5" cy="10.5" r="1.1" fill="#222"/><circle cx="17.8" cy="12.5" r="1.1" fill="#222"/></svg>',
    pack: '<svg viewBox="0 0 24 24"><path d="M8 7V5.5A2.5 2.5 0 0 1 10.5 3h3A2.5 2.5 0 0 1 16 5.5V7h1.5A2.5 2.5 0 0 1 20 9.5v8A2.5 2.5 0 0 1 17.5 20h-11A2.5 2.5 0 0 1 4 17.5v-8A2.5 2.5 0 0 1 6.5 7zm2 0h4V5.5a.5.5 0 0 0-.5-.5h-3a.5.5 0 0 0-.5.5z" fill="#fff"/><rect x="8" y="12" width="8" height="2" rx="1" fill="#222"/></svg>'
  };
  for (var ik in AICON) ICON[ik] = AICON[ik];
  var NEWAPPS = {
    camera: { id: 'camera', name: '相機', bg: 'linear-gradient(145deg,#6b7280,#1f2937)' },
    album: { id: 'album', name: '相簿', bg: 'linear-gradient(145deg,#ffd86b,#ff8a3d)' },
    radio: { id: 'radio', name: '電台', bg: 'linear-gradient(145deg,#ff6a88,#b4207a)' },
    weather: { id: 'weather', name: '天氣', bg: 'linear-gradient(145deg,#4fa3ff,#1c5fd1)' },
    calc: { id: 'calc', name: '計算機', bg: 'linear-gradient(145deg,#ffa63d,#d4640a)' },
    notes: { id: 'notes', name: '備忘錄', bg: 'linear-gradient(145deg,#ffe27a,#e0a800)' },
    ride: { id: 'ride', name: '叫車外送', bg: 'linear-gradient(145deg,#2fe0a0,#0a8a63)' },
    stocks: { id: 'stocks', name: '股票幣', bg: 'linear-gradient(145deg,#2f3a55,#0b0f1d)' },
    games: { id: 'games', name: '小遊戲', bg: 'linear-gradient(145deg,#a074ff,#5a2fd4)' },
    pack: { id: 'pack', name: '背包', bg: 'linear-gradient(145deg,#9a7b4f,#4a3720)' }
  };
  (function () {
    var byId = {}; APPS.forEach(function (a) { byId[a.id] = a; }); for (var k in NEWAPPS) byId[k] = NEWAPPS[k];
    var order = ['map', 'contacts', 'swarmgram', 'camera', 'album', 'bank', 'stocks', 'activities', 'ride', 'radio', 'weather', 'calc', 'notes', 'games', 'pack', 'stats', 'settings'];
    APPS.length = 0; order.forEach(function (id) { if (byId[id]) APPS.push(byId[id]); });
  })();
  function pit(title, sub, em, emCls) { return '<div class="ph-item ph-contact">' + avatar(title, 36) + '<div class="ci"><b>' + esc(title) + '</b><small>' + esc(sub || '') + '</small></div>' + (em ? '<em class="' + (emCls || 'call') + '">' + esc(em) + '</em>' : '') + '</div>'; }
  function prow(a, b) { return '<div style="display:flex;justify-content:space-between;padding:6px 8px;font-size:13px"><span style="opacity:.7">' + esc(a) + '</span><b>' + b + '</b></div>'; }
  function rerender() { renderApp(); }
  function gameDayNum() { return Math.floor((S().time || 0) / 240); }

  /* ---- 相機 / 相簿 ---- */
  V8APP.camera = {
    html: function () { var n = photos().length; return '<div class="v8-cam">' + (n >= PHOTO_MAX ? '相簿已滿，拍新照片會刪除最舊的' : '對準畫面，按下快門') + '</div>' + pit('拍照', '相簿 ' + n + '/' + PHOTO_MAX, '快門') + pit('開啟相簿', '檢視已拍的照片', '開啟', 'wait'); },
    act: function (i) { if (i === 0) { takePhoto('phone'); phFlash('已儲存照片'); rerender(); } else openApp('album'); }
  };
  V8APP.album = {
    html: function () {
      var l = photos(), h = '';
      if (V8U.albumView != null && l[V8U.albumView]) {
        var p = l[V8U.albumView];
        return '<div class="v8-ph"><img src="' + p.d + '" alt=""></div><div class="ph-sec">' + esc(new Date(p.t).toLocaleString('zh-TW')) + (p.loc ? ' · ' + esc(p.loc) : '') + '</div>' + pit('返回相簿', '', '返回', 'wait') + pit('刪除這張照片', '', '刪除', 'busy');
      }
      if (!l.length) return '<div class="ph-empty">相簿是空的，用「相機」拍幾張吧</div>';
      h += '<div class="ph-sec">相簿 ' + l.length + '/' + PHOTO_MAX + '</div>';
      l.forEach(function (p) { h += '<div class="ph-item ph-contact"><img class="v8-thumb" src="' + p.d + '" alt=""><div class="ci"><b>' + esc(p.loc || '照片') + '</b><small>' + esc(new Date(p.t).toLocaleString('zh-TW')) + '</small></div><em class="call">檢視</em></div>'; });
      return h;
    },
    act: function (i) {
      var l = photos();
      if (V8U.albumView != null) { if (i === 1) { l.splice(V8U.albumView, 1); lsS(PHOTO_KEY, l); } V8U.albumView = null; PH.isel = 0; rerender(); return; }
      if (l[i]) { V8U.albumView = i; PH.isel = 0; rerender(); }
    },
    key: function (code) { if (code === 'Backspace' && V8U.albumView != null) { V8U.albumView = null; PH.isel = 0; rerender(); return true; } return false; }
  };

  /* ---- 電台 ---- */
  var STATION_ZH = ['蜂群電台', '棕櫚灣嘻哈', '熱浪迪斯可', '談話 99', '索拉拉拉丁'];
  V8APP.radio = {
    html: function () {
      var a = G.audio, n = a && a.stationCount ? a.stationCount() : 0, cur = a && a.getStation ? a.getStation().station : -1, mm = musicMuted(), h = '';
      h += pit('音樂', mm ? '目前靜音' : '播放中', mm ? '開啟' : '靜音', mm ? 'wait' : 'busy');
      h += '<div class="ph-sec">電台（上車後音量最大）</div>';
      if (!n) return h + '<div class="ph-empty">收音機尚未就緒</div>';
      for (var i = 0; i < n; i++) h += pit(STATION_ZH[i] || ('電台 ' + (i + 1)), 'FM ' + (88 + i * 3.7).toFixed(1), i === cur ? '播放中' : '點播', i === cur ? 'busy' : 'call');
      return h;
    },
    act: function (i) {
      var a = G.audio; if (!a) return;
      if (i === 0) { var m = !musicMuted(); PH.musicMuted = m; if (a.setMusicMuted) a.setMusicMuted(m); }
      else if (a.setStation) a.setStation(i - 1);
      rerender();
    }
  };

  /* ---- 天氣 ---- */
  V8APP.weather = {
    html: function () {
      var s = S(), rain = (s.weather && s.weather.rain) || 0, tod = s.timeOfDay == null ? 0.35 : s.timeOfDay, hrs = ((tod % 1) + 1) % 1 * 24;
      var cond = rain > 0.6 ? '大雨' : rain > 0.25 ? '小雨' : rain > 0.05 ? '陰天有雲' : (hrs > 6 && hrs < 18 ? '晴朗' : '晴朗夜空');
      var temp = Math.round(25 + 6 * Math.sin((tod - 0.3) * 6.283) - rain * 4), h = '';
      h += '<div class="ph-card" style="background:linear-gradient(135deg,#1c5fd1,#4fa3ff 60%,#9be8ff)"><small>索拉拉州 · 現在</small><div class="bal">' + temp + '°C</div><small>' + cond + '</small></div>';
      h += prow('降雨強度', Math.round(rain * 100) + '%') + prow('時間', clockStr) + prow('體感', (temp + (rain > 0.3 ? -2 : 1)) + '°C') + prow('能見度', rain > 0.6 ? '差' : rain > 0.25 ? '普通' : '良好');
      h += '<div class="ph-sec">未來預報</div>';
      var seed = gameDayNum() * 7 + 3, names = ['晴時多雲', '午後雷陣雨', '晴朗', '陰天', '短暫陣雨', '晴朗炎熱'];
      for (var i = 1; i <= 3; i++) { var k = (seed + i * 5 + (rain > 0.3 ? 1 : 0)) % names.length; h += prow('第 ' + (gameDayNum() + 1 + i) + ' 天', names[k] + ' ' + (26 + ((seed * i) % 5)) + '°C'); }
      return h;
    }
  };

  /* ---- 計算機 ---- */
  var CALC = { d: '0', acc: null, op: null, fresh: true };
  var CALC_KEYS = ['C', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '='];
  function calcPress(k) {
    var C = CALC;
    if (/^[0-9]$/.test(k)) { C.d = (C.fresh || C.d === '0') ? k : (C.d.length < 12 ? C.d + k : C.d); C.fresh = false; }
    else if (k === '.') { if (C.fresh) { C.d = '0.'; C.fresh = false; } else if (C.d.indexOf('.') < 0) C.d += '.'; }
    else if (k === 'C') { C.d = '0'; C.acc = null; C.op = null; C.fresh = true; }
    else if (k === '±') { if (C.d !== '0') C.d = C.d.charAt(0) === '-' ? C.d.slice(1) : '-' + C.d; }
    else if (k === '%') { C.d = String(+C.d / 100); C.fresh = true; }
    else { // operator or equals
      var cur = +C.d;
      if (C.op && !C.fresh) {
        var r = C.op === '+' ? C.acc + cur : C.op === '−' ? C.acc - cur : C.op === '×' ? C.acc * cur : (cur === 0 ? NaN : C.acc / cur);
        C.d = isFinite(r) ? String(+r.toPrecision(10)) : '錯誤'; if (!isFinite(r)) { C.acc = null; C.op = null; C.fresh = true; return; } cur = +C.d;
      }
      C.acc = cur; C.op = k === '=' ? null : k; C.fresh = true;
    }
  }
  V8APP.calc = {
    html: function () {
      var h = '<div class="v8-disp">' + esc(CALC.d.length > 12 ? (+CALC.d).toPrecision(8) : CALC.d) + '</div><div class="v8-calc">';
      CALC_KEYS.forEach(function (k) { h += '<div class="ph-item' + (/[÷×−+=]/.test(k) ? ' op' : '') + (k === '0' ? ' w2' : '') + '">' + k + '</div>'; });
      return h + '</div>';
    },
    act: function (i) { calcPress(CALC_KEYS[i]); rerender(); },
    key: function (code) {
      var m = { Digit: 1, Numpad: 1 }, k = null, mm = /^(?:Digit|Numpad)([0-9])$/.exec(code);
      if (mm) k = mm[1]; else if (code === 'Period' || code === 'NumpadDecimal') k = '.'; else if (code === 'NumpadAdd') k = '+'; else if (code === 'Minus' || code === 'NumpadSubtract') k = '−';
      else if (code === 'NumpadMultiply') k = '×'; else if (code === 'NumpadDivide' || code === 'Slash') k = '÷'; else if (code === 'Equal') k = '=';
      else if (code === 'KeyC') k = 'C';
      if (k == null) return false; calcPress(k); rerender(); return true;
    }
  };

  /* ---- 備忘錄 ---- */
  var NOTE_KEY = 'gtaswarm.v8.notes';
  V8APP.notes = {
    html: function () {
      var h = '<input class="v8-in" id="v8-note-in" maxlength="80" placeholder="輸入備忘內容後按 Enter 新增">' + pit('新增備忘', '', '＋');
      var s = S(), obj = s.objective && s.objective.label, nm = null; try { var ml = G.story && G.story.missionList ? G.story.missionList() : []; for (var i = 0; i < ml.length; i++) if (ml[i].next) nm = ml[i]; } catch (e) { }
      h += '<div class="ph-sec">任務紀錄</div>';
      h += prow('目前目標', esc(obj || '無'));
      h += prow('下一個主線', esc(nm ? nm.title : '全部完成'));
      if (s.activity) h += prow('進行中活動', esc(s.activity.title));
      var l = lsJ(NOTE_KEY, []);
      h += '<div class="ph-sec">我的備忘（' + l.length + '）</div>';
      if (!l.length) h += '<div class="ph-empty">還沒有備忘</div>';
      l.forEach(function (t) { h += pit(t.t, new Date(t.at).toLocaleDateString('zh-TW'), '刪除', 'busy'); });
      return h;
    },
    act: function (i) {
      var inp = document.getElementById('v8-note-in'), l = lsJ(NOTE_KEY, []);
      if (i === 0) { var t = inp ? inp.value.trim() : ''; if (t) { l.unshift({ t: t.slice(0, 80), at: Date.now() }); lsS(NOTE_KEY, l.slice(0, 40)); PH.isel = 0; rerender(); } else if (inp) inp.focus(); return; }
      var k = i - 1; if (l[k]) { l.splice(k, 1); lsS(NOTE_KEY, l); rerender(); }
    },
    after: function (body) {
      var inp = body.querySelector('#v8-note-in'); if (!inp) return; stopKeys(inp);
      inp.addEventListener('keydown', function (e) { if (e.code === 'Enter' || e.code === 'NumpadEnter') { V8APP.notes.act(0); } else if (e.code === 'Escape') inp.blur(); });
    }
  };

  /* ---- 叫車 / 外送 ---- */
  var RIDES = [['計程車', 'taxi', 60], ['跑車', 'sports', 300], ['休旅車', 'suv', 180], ['機車', 'motorbike', 90], ['卡車', 'truck', 150], ['皮卡', 'pickup', 140], ['加長禮車', 'limo', 400], ['超跑', 'supercar', 900], ['怪獸卡車', 'monster', 700], ['沙灘車', 'atv', 120]];
  var FOODS = [['零食組（零食 ×2）', 'snack', 2, 25], ['飲料組（能量飲料 ×2）', 'drink', 2, 14], ['急救包外送', 'medkit', 1, 70]];
  function clearSpotNear(p, yaw) {
    var w = G.world;
    for (var r = 8; r <= 16; r += 4) for (var k = 0; k < 10; k++) {
      var a = yaw + Math.PI + (k % 2 ? 1 : -1) * Math.floor(k / 2) * 0.5 + (r > 8 ? 0.3 : 0), x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r, bad = false;
      try { if (w && w.isWater && w.isWater(x, z)) bad = true; if (!bad && w && w.collide && w.collide(x, z, 2.4)) bad = true; } catch (e) { }
      if (!bad) return { x: x, z: z, yaw: Math.atan2(p.x - x, p.z - z) };
    }
    return { x: p.x + Math.sin(yaw + Math.PI) * 8, z: p.z + Math.cos(yaw + Math.PI) * 8, yaw: yaw };
  }
  function callRide(type, cost, label) {
    var p = P(), sv = v8s(); if (!p || p.vehicle) { phFlash('請先下車再叫車'); return false; }
    var c = sv ? sv.adj(cost) : cost;
    if (moneyNow() < c) { phFlash('金額不足'); return false; }
    if (!G.vehicle || !G.vehicle.spawn) { phFlash('目前無法叫車'); return false; }
    addMoneyU(-c); tagMoney('叫車'); phFlash(label + ' 已出發，約 3 秒後抵達  -$' + c);
    setTimeout(function () {
      var q = P(); if (!q || !S().running || q.alive === false) return;
      var sp = clearSpotNear(q.pos, q.yaw || 0), v = null;
      try { v = G.vehicle.spawn(type, sp.x, sp.z, sp.yaw); } catch (e) { }
      addFeed(v ? label + ' 抵達了，按 F 上車' : '叫車失敗，已退款'); if (!v) addMoneyU(c);
    }, 3000);
    return true;
  }
  function orderFood(f) {
    var sv = v8s(), c = sv ? sv.adj(f[3]) : f[3];
    if (moneyNow() < c) { phFlash('金額不足'); return; }
    addMoneyU(-c); tagMoney('外送'); phFlash('已下單，15 秒後送達  -$' + c);
    setTimeout(function () { if (sv && S().running) { sv.addItem(f[1], f[2]); addFeed('外送員送達：' + f[0]); } }, 15000);
  }
  V8APP.ride = {
    html: function () {
      var sv = v8s(), h = '<div class="ph-sec">叫車到我這裡（先下車）</div>';
      RIDES.forEach(function (r) { h += pit(r[0], '約 3 秒抵達 · $' + (sv ? sv.adj(r[2]) : r[2]), '呼叫'); });
      h += '<div class="ph-sec">外送到背包</div>';
      FOODS.forEach(function (f) { h += pit(f[0], '15 秒送達 · $' + (sv ? sv.adj(f[3]) : f[3]), '下單', 'wait'); });
      return h;
    },
    act: function (i) { if (i < RIDES.length) callRide(RIDES[i][1], RIDES[i][2], RIDES[i][0]); else if (FOODS[i - RIDES.length]) orderFood(FOODS[i - RIDES.length]); }
  };

  /* ---- 股票 / 加密幣（全部虛構） ---- */
  var STK_KEY = 'gtaswarm.v8.stocks';
  var ASSETS = [{ s: 'SWRM', n: '蜂群科技', p: 120, v: 0.012 }, { s: 'SLRA', n: '索拉拉能源', p: 64, v: 0.009 }, { s: 'NEOB', n: '霓虹生技', p: 38, v: 0.02 },
    { s: 'SWC', n: '蜂群幣（虛構加密幣）', p: 1500, v: 0.035 }, { s: 'MOON', n: '月球幣（虛構加密幣）', p: 3.2, v: 0.07 }];
  var STK = null, stkAcc = 0, stkSave = 0;
  function stkInit() {
    if (STK) return STK;
    var d = lsJ(STK_KEY, null); STK = { px: {}, hist: {}, hold: {}, cost: {} };
    ASSETS.forEach(function (a) {
      STK.px[a.s] = d && d.px && d.px[a.s] > 0 ? d.px[a.s] : a.p; STK.hist[a.s] = d && d.hist && d.hist[a.s] ? d.hist[a.s].slice(-40) : [STK.px[a.s]];
      STK.hold[a.s] = d && d.hold && d.hold[a.s] > 0 ? d.hold[a.s] : 0; STK.cost[a.s] = d && d.cost && d.cost[a.s] > 0 ? d.cost[a.s] : 0;
    });
    return STK;
  }
  function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 0.7; }
  function stocksTick(rdt) {
    stkInit(); stkAcc += rdt;
    if (stkAcc < 2.5) return; stkAcc = 0;
    ASSETS.forEach(function (a) {
      var p = STK.px[a.s], drift = (a.p - p) / a.p * 0.01;
      p = Math.max(a.p * 0.08, p * Math.exp(a.v * gauss() + drift)); STK.px[a.s] = p;
      STK.hist[a.s].push(p); if (STK.hist[a.s].length > 40) STK.hist[a.s].shift();
    });
    stkSave++; if (stkSave >= 4) { stkSave = 0; lsS(STK_KEY, STK); }
    if (PH.open && PH.view === 'stocks') renderApp();
  }
  function stkFmt(p) { return p >= 100 ? p.toFixed(1) : p >= 10 ? p.toFixed(2) : p.toFixed(3); }
  function spark(h) {
    var mn = Math.min.apply(null, h), mx = Math.max.apply(null, h), r = (mx - mn) || 1, pts = h.map(function (v, i) { return (i / Math.max(1, h.length - 1) * 200).toFixed(1) + ',' + (32 - (v - mn) / r * 30).toFixed(1); }).join(' ');
    var up = h[h.length - 1] >= h[0];
    return '<svg class="v8-spark" viewBox="0 0 200 34" preserveAspectRatio="none"><polyline points="' + pts + '" fill="none" stroke="' + (up ? '#8dff9a' : '#ff7a7a') + '" stroke-width="2"/></svg>';
  }
  function stkTrade(sym, qty) { // qty>0 buy, <0 sell
    stkInit(); var px = STK.px[sym];
    if (qty > 0) {
      var cost = Math.ceil(px * qty);
      if (moneyNow() < cost) { phFlash('金額不足'); return; }
      addMoneyU(-cost); tagMoney('買進 ' + sym); STK.hold[sym] += qty; STK.cost[sym] += cost; phFlash('買進 ' + qty + ' 單位 ' + sym + '  -$' + fmt(cost));
    } else {
      var q = Math.min(-qty, STK.hold[sym]); if (q <= 0) { phFlash('沒有持有'); return; }
      var gain = Math.floor(px * q), avg = STK.cost[sym] / STK.hold[sym]; addMoneyU(gain); tagMoney('賣出 ' + sym);
      STK.cost[sym] = Math.max(0, STK.cost[sym] - avg * q); STK.hold[sym] -= q; phFlash('賣出 ' + q + ' 單位 ' + sym + '  +$' + fmt(gain));
    }
    lsS(STK_KEY, STK);
  }
  V8APP.stocks = {
    html: function () {
      stkInit(); var h = '';
      if (V8U.stk) {
        var a = ASSETS.filter(function (x) { return x.s === V8U.stk; })[0], px = STK.px[a.s], hist = STK.hist[a.s], chg = (px / hist[0] - 1) * 100, hold = STK.hold[a.s], pl = hold ? px * hold - STK.cost[a.s] : 0;
        h += '<div class="ph-card" style="background:linear-gradient(135deg,#1a1f3a,#3a2a7a)"><small>' + esc(a.s) + ' · ' + esc(a.n) + '</small><div class="bal">$' + stkFmt(px) + '</div><small class="' + (chg >= 0 ? 'v8-up' : 'v8-dn') + '">' + (chg >= 0 ? '▲' : '▼') + ' ' + Math.abs(chg).toFixed(2) + '%</small>' + spark(hist) + '</div>';
        h += prow('持有', hold + ' 單位') + prow('持倉損益', '<span class="' + (pl >= 0 ? 'v8-up' : 'v8-dn') + '">' + (pl >= 0 ? '+' : '−') + '$' + fmt(Math.abs(pl)) + '</span>');
        h += pit('買進 1', '$' + stkFmt(px), '買進') + pit('買進 10', '$' + stkFmt(px * 10), '買進') + pit('賣出 1', '', '賣出', 'busy') + pit('全部賣出', '', '賣出', 'busy') + pit('返回', '', '返回', 'wait');
        return h + '<div class="ph-foot">所有價格皆為虛構，與現實無關</div>';
      }
      h += '<div class="ph-sec">虛構市場（隨遊戲時間波動）</div>';
      ASSETS.forEach(function (a) {
        var px = STK.px[a.s], hist = STK.hist[a.s], chg = (px / hist[0] - 1) * 100, hold = STK.hold[a.s];
        h += '<div class="ph-item ph-contact">' + avatar(a.s, 36) + '<div class="ci"><b>' + esc(a.n) + '</b><small>' + a.s + ' · 持有 ' + hold + '</small></div><div style="text-align:right;font-weight:800;font-size:13px">$' + stkFmt(px) + '<div class="' + (chg >= 0 ? 'v8-up' : 'v8-dn') + '" style="font-size:11px">' + (chg >= 0 ? '▲' : '▼') + Math.abs(chg).toFixed(1) + '%</div></div></div>';
      });
      return h + '<div class="ph-foot">所有價格皆為虛構，買賣只影響遊戲內現金</div>';
    },
    act: function (i) {
      if (!V8U.stk) { if (ASSETS[i]) { V8U.stk = ASSETS[i].s; PH.isel = 0; rerender(); } return; }
      var s = V8U.stk;
      if (i === 0) stkTrade(s, 1); else if (i === 1) stkTrade(s, 10); else if (i === 2) stkTrade(s, -1); else if (i === 3) stkTrade(s, -1e9); else { V8U.stk = null; PH.isel = 0; }
      rerender();
    },
    key: function (code) { if (code === 'Backspace' && V8U.stk) { V8U.stk = null; PH.isel = 0; rerender(); return true; } return false; }
  };

  /* ---- 銀行（虛構：存款 / 轉帳 / 貸款） ---- */
  var BANK_KEY = 'gtaswarm.v8.bank';
  function bankData() { var b = lsJ(BANK_KEY, null) || { saving: 0, loan: 0, day: gameDayNum() }; if (typeof b.saving !== 'number') b.saving = 0; if (typeof b.loan !== 'number') b.loan = 0; return b; }
  function bankSave(b) { lsS(BANK_KEY, b); }
  function bankTick() {
    var d = gameDayNum(), b = bankData(); if (b.day === d) return;
    var n = Math.max(0, Math.min(20, d - b.day)); b.day = d;
    for (var i = 0; i < n; i++) { b.saving = Math.floor(b.saving * 1.01); b.loan = Math.ceil(b.loan * 1.03); }
    bankSave(b);
  }
  function bankDeposit(n) { n = Math.floor(n); if (n <= 0) return '沒有可存入的現金'; if (moneyNow() < n) return '現金不足'; var b = bankData(); addMoneyU(-n); b.saving += n; bankSave(b); tagMoney('存款'); return '已存入 $' + fmt(n); }
  function bankWithdraw(n) { var b = bankData(); n = Math.min(Math.floor(n), b.saving); if (n <= 0) return '存款不足'; b.saving -= n; bankSave(b); addMoneyU(n); tagMoney('提款'); return '已提領 $' + fmt(n); }
  function bankLoan() { var b = bankData(); if (b.loan > 0) return '請先還清現有貸款'; b.loan = 2000; bankSave(b); addMoneyU(2000); tagMoney('貸款'); return '貸款 $2,000 已入帳（日利 3%）'; }
  function bankRepay() { var b = bankData(); if (b.loan <= 0) return '目前沒有貸款'; var n = Math.min(b.loan, moneyNow()); if (n <= 0) return '現金不足'; b.loan -= n; addMoneyU(-n); bankSave(b); tagMoney('還款'); return b.loan > 0 ? '已還款 $' + fmt(n) + '，尚欠 $' + fmt(b.loan) : '貸款已還清'; }
  function bankTransfer(who, n, repGain) {
    if (moneyNow() < n) return '現金不足'; addMoneyU(-n); tagMoney('轉帳 — ' + who);
    var sv = v8s(); if (repGain && sv) sv.addRep(repGain, '捐款'); return '已轉帳 $' + fmt(n) + ' 給' + who + (repGain ? '（聲望 +' + repGain + '）' : '');
  }
  var BANK_ACTS = [
    ['存入 $500', function () { return bankDeposit(500); }], ['存入全部現金', function () { return bankDeposit(moneyNow()); }],
    ['提領 $500', function () { return bankWithdraw(500); }], ['提領全部存款', function () { return bankWithdraw(1e12); }],
    ['轉帳：慈善基金 $200', function () { return bankTransfer('慈善基金', 200, 2); }], ['轉帳：朋友小莉 $100', function () { return bankTransfer('小莉', 100, 0); }],
    ['貸款 $2,000（日利 3%）', bankLoan], ['還款', bankRepay]];

  /* ---- 小遊戲（貪食蛇 / 記憶翻牌） ---- */
  var SN = null, MEM = null, HS_KEY = 'gtaswarm.v8.hs';
  function snakeStop() { if (SN && SN.iv) { clearInterval(SN.iv); SN.iv = null; } }
  function snakeStart() {
    snakeStop(); SN = { g: 12, s: [{ x: 5, y: 6 }, { x: 4, y: 6 }, { x: 3, y: 6 }], d: { x: 1, y: 0 }, nd: { x: 1, y: 0 }, f: null, score: 0, over: false, iv: null, paid: false };
    snakeFood(); SN.iv = setInterval(snakeTick, 150); snakeDraw();
  }
  function snakeFood() { for (var k = 0; k < 80; k++) { var f = { x: (Math.random() * SN.g) | 0, y: (Math.random() * SN.g) | 0 }; if (!SN.s.some(function (c) { return c.x === f.x && c.y === f.y; })) { SN.f = f; return; } } }
  function snakeTick() {
    if (!SN || !PH.open || PH.view !== 'games' || V8U.game !== 'snake') { snakeStop(); return; }
    if (SN.over) return;
    SN.d = SN.nd; var h = { x: SN.s[0].x + SN.d.x, y: SN.s[0].y + SN.d.y };
    if (h.x < 0 || h.y < 0 || h.x >= SN.g || h.y >= SN.g || SN.s.some(function (c) { return c.x === h.x && c.y === h.y; })) { SN.over = true; snakePay(); snakeDraw(); return; }
    SN.s.unshift(h); if (h.x === SN.f.x && h.y === SN.f.y) { SN.score++; snakeFood(); } else SN.s.pop();
    snakeDraw();
  }
  function snakePay() {
    var hs = lsJ(HS_KEY, {}); if (SN.score > (hs.snake || 0)) { hs.snake = SN.score; lsS(HS_KEY, hs); }
    var pay = Math.min(150, SN.score * 5); if (pay > 0 && !SN.paid) { SN.paid = true; addMoneyU(pay); tagMoney('小遊戲'); phFlash('貪食蛇獎金 +$' + pay); }
  }
  function snakeDraw() {
    var cv = document.getElementById('v8-snake'); if (!cv || !SN) return;
    var c = cv.getContext('2d'), u = cv.width / SN.g;
    c.fillStyle = '#0a1a10'; c.fillRect(0, 0, cv.width, cv.height);
    c.fillStyle = '#ff4f6a'; c.beginPath(); c.arc((SN.f.x + .5) * u, (SN.f.y + .5) * u, u * .38, 0, 6.283); c.fill();
    SN.s.forEach(function (s, i) { c.fillStyle = i ? '#2fbf71' : '#8dff9a'; c.fillRect(s.x * u + 1, s.y * u + 1, u - 2, u - 2); });
    if (SN.over) { c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(0, 0, cv.width, cv.height); c.fillStyle = '#fff'; c.font = '800 20px ' + FFX; c.textAlign = 'center'; c.fillText('遊戲結束', cv.width / 2, cv.height / 2 - 6); c.font = '600 13px ' + FFX; c.fillText('按 Enter 重玩 · Backspace 返回', cv.width / 2, cv.height / 2 + 18); }
    var sc = document.getElementById('v8-snake-sc'); if (sc) sc.textContent = '分數 ' + SN.score;
  }
  function memStart() {
    var sy = ['🍎', '🍋', '🍇', '🍓', '🍒', '🥝', '🍑', '🍍'], d = sy.concat(sy);
    for (var i = d.length - 1; i > 0; i--) { var j = (Math.random() * (i + 1)) | 0, t = d[i]; d[i] = d[j]; d[j] = t; }
    MEM = { c: d.map(function (s) { return { s: s, up: false, done: false }; }), first: -1, lock: false, moves: 0, paid: false };
  }
  V8APP.games = {
    html: function () {
      var hs = lsJ(HS_KEY, {}), h = '';
      if (V8U.game === 'snake') {
        return '<div style="text-align:center;font:800 13px ' + FFX + '"><span id="v8-snake-sc">分數 ' + (SN ? SN.score : 0) + '</span> · 最高 ' + (hs.snake || 0) + '</div><canvas id="v8-snake" class="v8-snake" width="240" height="240"></canvas><div class="ph-foot">方向鍵控制 · Enter 重玩 · Backspace 返回 · 每分 $5（最多 $150）</div>';
      }
      if (V8U.game === 'mem') {
        if (!MEM) memStart();
        h += '<div style="text-align:center;font:800 13px ' + FFX + ';margin:4px">步數 ' + MEM.moves + ' · 最少 ' + (hs.mem || '—') + '</div><div class="v8-mem">';
        MEM.c.forEach(function (c) { h += '<div class="ph-item' + (c.up || c.done ? ' up' : '') + (c.done ? ' done' : '') + '">' + (c.up || c.done ? c.s : '?') + '</div>'; });
        h += '</div>';
        if (MEM.c.every(function (c) { return c.done; })) h += pit('再玩一次', '全部配對成功！', '重玩');
        return h + '<div class="ph-foot">Backspace 返回</div>';
      }
      return pit('貪食蛇', '最高分 ' + (hs.snake || 0), '開始') + pit('記憶翻牌', '最少步數 ' + (hs.mem || '—'), '開始') + '<div class="ph-foot">小遊戲會給少量獎金</div>';
    },
    act: function (i) {
      if (V8U.game === 'snake') { snakeStart(); return; }
      if (V8U.game === 'mem') {
        if (MEM.c.every(function (c) { return c.done; })) { memStart(); rerender(); return; }
        var c = MEM.c[i]; if (!c || c.up || c.done || MEM.lock) return;
        c.up = true;
        if (MEM.first < 0) MEM.first = i;
        else {
          MEM.moves++; var a = MEM.c[MEM.first], b = c, fi = MEM.first; MEM.first = -1;
          if (a.s === b.s) {
            a.done = b.done = true; a.up = b.up = false;
            if (MEM.c.every(function (x) { return x.done; }) && !MEM.paid) { MEM.paid = true; var pay = Math.max(20, 160 - MEM.moves * 6), hs = lsJ(HS_KEY, {}); if (!hs.mem || MEM.moves < hs.mem) { hs.mem = MEM.moves; lsS(HS_KEY, hs); } addMoneyU(pay); tagMoney('小遊戲'); phFlash('全部配對！獎金 +$' + pay); }
          } else { MEM.lock = true; setTimeout(function () { a.up = false; b.up = false; MEM.lock = false; if (PH.open && PH.view === 'games') rerender(); }, 650); }
        }
        rerender(); return;
      }
      V8U.game = i === 0 ? 'snake' : 'mem'; PH.isel = 0; if (V8U.game === 'snake') snakeStart(); else memStart(); rerender();
    },
    after: function () { if (V8U.game === 'snake') { if (!SN || !SN.iv && !SN.over) snakeStart(); else snakeDraw(); } },
    key: function (code) {
      if (V8U.game === 'snake' && SN) {
        var m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1] }[code];
        if (m) { if (!(m[0] === -SN.d.x && m[1] === -SN.d.y)) SN.nd = { x: m[0], y: m[1] }; return true; }
        if (code === 'Enter' || code === 'NumpadEnter') { snakeStart(); return true; }
      }
      if ((V8U.game === 'snake' || V8U.game === 'mem') && code === 'Backspace') { snakeStop(); V8U.game = null; PH.isel = 0; rerender(); return true; }
      return false;
    }
  };

  /* ---- 背包 ---- */
  V8APP.pack = {
    html: function () {
      var sv = v8s(), h = ''; if (!sv) return '<div class="ph-empty">背包尚未就緒</div>';
      h += prow('聲望', esc(sv.repTitle()) + '（' + sv.rep() + '）');
      var l = sv.invList(); h += '<div class="ph-sec">道具（Enter 使用）</div>';
      if (!l.length) h += '<div class="ph-empty">背包是空的</div>';
      l.forEach(function (it) { h += pit(it.ic + ' ' + it.name, it.desc + ' · ×' + it.count, '使用'); });
      return h;
    },
    act: function (i) { var sv = v8s(), l = sv ? sv.invList() : [], it = l[i]; if (!it) return; var r = sv.useItem(it.id); phFlash(r.msg || ''); rerender(); }
  };

  /* ---- 聯絡人：非主線人脈 ---- */
  var V8CONTACTS = [
    ['阿武', '軍火商・快遞一把武器（價格 ×1.2）'], ['老K', '接案人・隨機給你一個委託'], ['小莉', '計程車司機・叫計程車（$60）'],
    ['林醫師', '遠距診療 $80，生命回滿'], ['眼鏡', '情報販子・在地圖標記最近的槍械行']];
  function v8ContactsHtml() { var h = '<div class="ph-sec">人脈</div>'; V8CONTACTS.forEach(function (c) { h += pit(c[0], c[1], '撥打'); }); return h; }
  function v8ContactAct(i) {
    var sv = v8s(), c = V8CONTACTS[i]; if (!c || !sv) return;
    if (i === 0) {
      var wl = weaponList().filter(function (w) { return !w.owned && w.price > 0 && w.price * 1.2 <= moneyNow(); });
      if (!wl.length) { phFlash('阿武：「你的錢不夠，或是你已經什麼都有了。」'); return; }
      var w = wl[(Math.random() * wl.length) | 0], cost = sv.adj(Math.round(w.price * 1.2));
      if (!G.player || !G.player.giveWeapon) { phFlash('阿武：「貨還沒到。」'); return; }
      if (!sv.spend(cost, 'weapon')) return;
      try { G.player.giveWeapon(w.id, (w.mag || 12) * 2); } catch (e) { }
      phFlash('阿武送來了 ' + w.name + '  -$' + cost); tagMoney('武器快遞');
    } else if (i === 1) {
      var ids = ['courier', 'jog', 'garbage', 'drone', 'bodyguard', 'fishing'].filter(function (id) { var inf = G.story.getActivities().activities.filter(function (a) { return a.id === id; })[0]; return inf && inf.available; });
      if (!ids.length) { phFlash('老K：「現在沒案子。」'); return; }
      var pk = ids[(Math.random() * ids.length) | 0]; phFlash('老K：「這件交給你。」'); if (G.story.startActivity(pk)) closePhone();
    } else if (i === 2) callRide('sedan', 60, '計程車');
    else if (i === 3) { var p = P(); if (p.hp >= (p.maxHp || 100)) { phFlash('林醫師：「你很健康。」'); return; } if (!sv.spend(sv.adj(80), 'doctor')) return; G.story.healPlayer(999); phFlash('林醫師：「好多了。」  -$' + sv.adj(80)); tagMoney('診療'); }
    else if (i === 4) {
      var shops = G.story.shops || [], pp = P().pos, best = null, bd = 1e12;
      shops.forEach(function (s) { if (s.type !== 'gun') return; var d = (s.door.x - pp.x) * (s.door.x - pp.x) + (s.door.z - pp.z) * (s.door.z - pp.z); if (d < bd) { bd = d; best = s; } });
      if (best) { sv.setWaypoint(best.door.x, best.door.z, best.nameZh || '槍械行'); phFlash('眼鏡：「地圖上標好了。」'); } else phFlash('眼鏡：「查不到。」');
    }
  }
  function v8Active() { return !!(V8APP[PH.view]); }
  function v8Leave() { snakeStop(); V8U.albumView = null; V8U.game = null; V8U.stk = null; }

  function bankHtml(p) {
    var b = bankData(), h = '';
    h += '<div class="ph-card"><small>索拉拉聯邦銀行 · 虛構帳戶</small><div class="bal">$' + fmt(p.money) + '</div><small>現金 · 存款 $' + fmt(b.saving) + (b.loan ? ' · 貸款 $' + fmt(b.loan) : '') + ' · ' + esc(bankOwner()) + '</small></div>';
    h += '<div class="ph-sec">存款 / 轉帳 / 貸款（存款日利 1%）</div>';
    BANK_ACTS.forEach(function (a) { h += pit(a[0], '', '執行'); });
    h += '<div class="ph-sec">近期交易</div>';
    if (!PH.tx.length) h += '<div class="ph-empty">目前沒有交易紀錄</div>';
    for (var i = 0; i < PH.tx.length; i++) {
      var t = PH.tx[i];
      h += '<div class="ph-row2" style="display:flex;align-items:center;gap:10px;padding:7px 8px;font-size:13px"><span class="ic ' + (t.a > 0 ? 'p' : 'n') + '">' + (t.a > 0 ? '+' : '−') + '</span><div class="ci" style="flex:1"><b>' + esc(t.l) + '</b><small style="display:block;opacity:.55">' + ago(t.t) + '</small></div><em class="' + (t.a > 0 ? 'p' : 'n') + '">' + (t.a > 0 ? '+$' : '−$') + fmt(Math.abs(t.a)) + '</em></div>';
    }
    return h;
  }

  function init(game) {
    if (inited) return; inited = true;
    G = game || Game;
    loadBest();
    buildDOM();
    v8css(); v8Keys();
    syncGfx();
    hasSaveLoaded = hasSave();
    if (S().phoneOpen === undefined) S().phoneOpen = false;
    // safety net in case update() is not ticking before start
    setTimeout(function () { if (!loadDone) setLoaded(); }, 2300);

    // capture phase: phone / start-menu keys run before main.js (Esc must not pause while the phone is open)
    window.addEventListener('keydown', function (e) {
      var s = S();
      if (isTextTarget(e.target) || mp.open || s.chatOpen) return; // typing: never steal keys
      if (!s.running && !started) {
        if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
          e.preventDefault();
          var vis = []; for (var i = 0; i < el.menuBtns.length; i++) if (!el.menuBtns[i].classList.contains('hide')) vis.push(i);
          var at = vis.indexOf(menuSel); at = (at + (e.code === 'ArrowDown' ? 1 : -1) + vis.length) % vis.length; menuSel = vis[at]; syncMenu();
        } else if (e.code === 'Escape' && el.ctl.classList.contains('on')) el.ctl.classList.remove('on');
        return;
      }
      if (PH.open && PH.unlocked && V8APP[PH.view] && V8APP[PH.view].key && V8APP[PH.view].key(e.code, e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (e.code === 'ArrowUp') {
        e.preventDefault();
        if (e.repeat) return;
        if (PH.open && PH.view === 'home' && PH.sel >= 3) { PH.sel -= 3; phSel(); return; }
        if (PH.open) closePhone(); else if (canOpenPhone()) openPhone();
        return;
      }
      if (!PH.open) return;
      if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); closePhone(); return; }
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowDown' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Backspace') {
        e.preventDefault(); e.stopPropagation(); phKey(e.code);
      }
    }, true);

    window.addEventListener('keydown', function (e) {
      if (e.code === 'F3') {
        e.preventDefault();
        fpsOn = !fpsOn;
        el.fps.classList.toggle('on', fpsOn);
      } else if (e.code === 'Escape' && mp.open && !S().running) {
        mpEscape();
      } else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && S().running) {
        if (!e.repeat && !isTextTarget(e.target) && netOnline() && chatAllowed()) { e.preventDefault(); openChat(); }
      } else if (e.code === 'KeyB' && S().running) {
        if (!isTextTarget(e.target) && netOnline() && !S().chatOpen) showScore(true);
      } else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !S().running) {
        if (mp.open) return;
        if (el.ctl.classList.contains('on')) { el.ctl.classList.remove('on'); return; }
        menuAct(menuSel);
      } else if (e.code === 'Tab') {
        e.preventDefault();
        if (S().running && !S().paused && !PH.open) showMap(true);
      }
    });
    window.addEventListener('keyup', function (e) {
      if (e.code === 'Tab') { e.preventDefault(); showMap(false); }
      else if (e.code === 'KeyB') showScore(false);
    });
    window.addEventListener('blur', function () { showMap(false); showScore(false); });
    window.addEventListener('mousedown', function (e) { if (S().chatOpen && e.target !== el.chatIn) closeChat(false); }, true);
    window.addEventListener('resize', function () { NT.w = window.innerWidth; NT.h = window.innerHeight; });
    NT.w = window.innerWidth || 1280; NT.h = window.innerHeight || 720;
    netInit();

    if (G.on) {
      G.on('start', function () { started = true; hideStart(); startMission(); });
      G.on('playerDied', function () {
        closePhone(true);
        el.wasted.classList.remove('on'); void el.wasted.offsetWidth; el.wasted.classList.add('on');
        if (best > 0) saveBest();
        tagMoney('醫療費');
        fail('你陣亡了');
      });
      G.on('busted', function () {
        closePhone(true);
        el.busted.classList.remove('on'); void el.busted.offsetWidth; el.busted.classList.add('on');
        setTimeout(function () { el.busted.classList.remove('on'); }, 3800);
        tagMoney('罰款');
        fail('被警察逮捕了');
      });
      G.on('playerRespawn', function () { el.wasted.classList.remove('on'); el.busted.classList.remove('on'); lastHp = null; tagMoney('醫療費'); });
      G.on('playerHurt', function () { hurtFlash(); });
      G.on('hit', function (d) {
        var t = d && d.target, k = t && (t.hp <= 0 || t.alive === false);
        el.hit.classList.toggle('kill', !!k); replay(el.hit, 'on');
      });
      G.on('killFeed', function (d) { if (d && d.text) addFeed(d.text); });
      G.on('pause', function (d) { showPause(d && d.paused); if (d && d.paused) { showMap(false); closePhone(true); closeChat(false); showScore(false); } });
      G.on('settingsChanged', function () { syncGfx(); if (PH.open && PH.view === 'settings') renderApp(); });
      G.on('moneyChanged', function () { /* HUD polls state; ledger built from deltas */ });
      G.on('wantedChanged', function () { });
      G.on('copKilled', function () { tagMoney('賞金'); });
      G.on('stylePopup', v7Pop);
      G.on('activityPayout', function (d) { tagMoney('活動 — ' + ((d && d.title) || '')); });
      G.on('shopPurchase', function (d) { tagMoney('購物' + (d && d.item ? ' — ' + d.item : '')); });
      G.on('missionComplete', function (d) {
        if (V4.selfEmit) return;
        tagMoney('任務酬勞' + (d && d.title ? ' — ' + d.title : ''));
        storyKey = '';
      });
      G.on('missionFailed', function (d) { showMissionFailed((d && (d.reason || d.text)) || ''); storyKey = ''; });
      G.on('storyBanner', function (d) {
        if (!d || !d.title) return;
        if (/^(MISSION FAILED|任務失敗)/i.test(d.title)) return; // full-screen failed screen handles it
        var passed = /PASSED|COMPLETE|任務完成|完成|成功/i.test(d.title);
        banner(esc(d.title), esc(d.text || ''), passed ? 4.5 : 3.2, passed ? 'passed' : '', passed ? '' : hexCol(d.color, ''));
      });
      G.on('storyDialogue', function (d) { showSub(d); });
      G.on('socialPost', function (d) { addPost(d); });
      G.on('characterSwitched', function (d) { playWipe((d && d.id) || (G.player && G.player.current)); chipCur = null; });
      G.on('gameReset', function () { refreshMenu(); });
      G.on('interiorEnter', function (d) {
        var l = (G.world && G.world.interiors) || [], nm = '', kind = d && d.kind;
        for (var i = 0; i < l.length; i++) if (d && l[i].id === d.id) { nm = l[i].nameZh || l[i].name || ''; kind = kind || l[i].kind; }
        var sub = { convenience: '便利商店', gun: '槍械行', clothes: '服飾店', cafe: '咖啡廳', gas: '加油站商店', safehouse: '安全屋' }[kind] || '';
        banner(esc(nm || '室內'), esc(sub), 2.6);
      });
    }
    if (S().running) { started = true; hideStart(); startMission(); }
  }

  var menuCheckT = 0;
  function update(dt) {
    if (!inited) return;
    var s = S(), rdt = s.rawDt || dt;
    updateFps(rdt);
    if (!started && !s.running) {
      loadT += rdt;
      var f = Math.min(1, loadT / 1.8), e = 1 - Math.pow(1 - f, 2);
      el.loadFill.style.width = (e * 100).toFixed(0) + '%';
      if (f >= 1 && !loadDone) setLoaded();
      else if (!loadDone) el.loadTxt.textContent = f < 0.4 ? '載入索拉拉中…' : (f < 0.75 ? '生成車流中…' : '引擎暖機中…');
      menuCheckT -= rdt; if (menuCheckT <= 0) { menuCheckT = 1; refreshMenu(); }
    }
    updateMpPanel(rdt);
    if (!s.running) return;
    if (el.hud && !el.hud.classList.contains('on')) { hideStart(); startMission(); }
    if (el.pause && el.pause.classList.contains('on') !== !!s.paused) showPause(s.paused);
    if (PH.open && (s.paused || (s.player && s.player.alive === false))) closePhone(true);
    computeHeading();

    // story missions own the objective: pause side jobs
    V4.storyOn = storyActive() || !!s.activity;
    if (V4.storyOn && !V4.suspended) suspendSide();
    else if (!V4.storyOn && V4.suspended) resumeSide();
    if (!V4.storyOn) {
      if (!s.paused) updateMission(dt);
      syncObjective();
    } else renderStoryPanel();

    updateHUD(dt);
    updateArrow();
    drawMinimap(rdt);
    drawCompass();
    updateChars();
    updateWheel();
    updateSubs(rdt);
    updateInteract();
    updateRobbery();
    v8Frame(rdt);
    if (mapHeld) drawFullMap();
    updateNet(rdt);

    // phone
    if (PH.open) {
      if (!PH.unlocked) { PH.lockT -= rdt; if (PH.lockT <= 0) unlockPhone(); }
      phClock(false);
      if (PH.view === 'map') drawPhoneMap();
      PH.refT -= rdt;
      if (PH.refT <= 0) { PH.refT = 0.5; if (PH.view === 'bank' || PH.view === 'stats' || PH.view === 'contacts' || PH.view === 'swarmgram' || PH.view === 'activities' || PH.view === 'weather' || PH.view === 'radio' || PH.view === 'pack') renderApp(); }
    }
  }

  var FADE = { el: null };
  function fade(mid, done) {
    if (!FADE.el) { var f = document.createElement('div'); f.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;background:#000;opacity:0;pointer-events:none;z-index:9500;transition:opacity .22s'; (root || document.body).appendChild(f); FADE.el = f; }
    var o = FADE.el; o.style.transition = 'opacity .22s'; o.style.opacity = '1';
    setTimeout(function () {
      try { if (mid) mid(); } catch (e) { if (window.console) console.error('[ui fade]', e); }
      setTimeout(function () {
        o.style.transition = 'opacity .35s'; o.style.opacity = '0';
        setTimeout(function () { if (done) { try { done(); } catch (e) { } } }, 360);
      }, 140);
    }, 240);
  }
  Game.ui = {
    fade: fade,
    openWardrobe: function (shop) { return openTryOn(shop, { ownedOnly: true, wardrobe: true }); },
    banner: banner,
    mission: mission,
    killFeed: addFeed,
    toggleStats: function () { fpsOn = !fpsOn; if (el.fps) el.fps.classList.toggle('on', fpsOn); },
    openPhone: function () { if (canOpenPhone()) openPhone(); },
    closePhone: function () { closePhone(); },
    isPhoneOpen: function () { return PH.open; },
    addPost: function (d) { addPost(d); },
    invalidateMap: function () { TER.cv = null; TER.tries = 0; },
    openTryOn: openTryOn, openGunShop: openGunShop, openStore: openStore, openCasino: openCasino, openInventory: openInventory, openMenu: openMenu,
    takePhoto: takePhoto, props: function () { return V8U.props; }, showBubble: showBubble, isModalOpen: function () { return !!MD.name; }, closeModal: mdClose
  };
  Game.modules = Game.modules || {};
  Game.modules.ui = { init: init, update: update };
})();
