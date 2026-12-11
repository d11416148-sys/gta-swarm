// Orchestrator: wires all swarm modules together (see ARCHITECTURE.md)
(function () {
  var G = window.Game;
  var canvas = document.getElementById('game-canvas');
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b8e8);
  var camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 900);
  camera.position.set(0, 8, 20);

  G.renderer = renderer; G.scene = scene; G.camera = camera;
  G.input = { keys: {}, mouseDX: 0, mouseDY: 0, mouseDown: false, rightDown: false, locked: false };

  // IMPORTANT: modules may have captured Game.state at load time, so merge defaults into the SAME object.
  var defaults = {
    running: false, time: 0, timeOfDay: 0.35,
    player: { pos: new THREE.Vector3(0, 0, 0), yaw: 0, hp: 100, maxHp: 100, money: 0, wanted: 0, vehicle: null, alive: true },
    vehicles: [], peds: [], cops: []
  };
  Object.keys(defaults).forEach(function (k) { if (G.state[k] === undefined) G.state[k] = defaults[k]; });

  G.addMoney = function (n) { G.state.player.money = Math.max(0, G.state.player.money + n); G.emit('moneyChanged', { money: G.state.player.money }); };
  G.damagePlayer = function (n, src) {
    var p = G.state.player; if (!p.alive || !G.state.running || G.state.cutscene) return;  // v8.2: 過場無敵
    var hpPart = G.absorbDamage ? G.absorbDamage(n) : n;
    if (!(hpPart >= 0)) hpPart = n;
    p.hp = Math.max(0, p.hp - hpPart);
    G.emit('playerHurt', { amount: n, source: src });
  };
  G.setWanted = function (lvl) {
    lvl = Math.max(0, Math.min(5, Math.round(lvl)));
    if (lvl !== G.state.player.wanted) { G.state.player.wanted = lvl; G.emit('wantedChanged', { level: lvl }); }
  };
  // v2: settings, shadows, pause
  G.settings = { shadows: true, quality: 'high' };
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  G.state.paused = false;
  G.state.weather = G.state.weather || { rain: 0 };
  G.state.radio = G.state.radio || { station: 0, name: '' };
  G.state.helis = G.state.helis || [];
  G.pause = function (p) {
    p = !!p; if (G.state.paused === p || !G.state.running) return;
    if (p && G.state.cutscene) return;   // v8.2: 過場中不可開暫停選單
    G.state.paused = p; G.emit('pause', { paused: p });
    if (p && document.exitPointerLock) try { document.exitPointerLock(); } catch (e) {}
  };
  // v8: 畫質 低/中/高 ('low' | 'mid' | 'high'); anything else counts as 'high'. G.quality mirrors G.settings.quality.
  G.qualityLevels = ['low', 'mid', 'high'];
  G.qualityNames = { low: '低', mid: '中', high: '高' };
  G.setQuality = function (q) {
    if (q !== 'low' && q !== 'mid') q = 'high';
    G.settings.quality = q; G.quality = q; G.settings.shadows = (q !== 'low');
    renderer.shadowMap.enabled = G.settings.shadows;
    var dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 2) : (q === 'mid' ? Math.min(dpr, 1.25) : 1));
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (G.world && G.world.setQuality) { try { G.world.setQuality(q); } catch (e) { console.error('[main] world.setQuality', e); } }
    scene.traverse(function (o) { if (o.material) { var m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach(function (x) { x.needsUpdate = true; }); } });
    try { localStorage.setItem('gta_swarm_quality', q); } catch (e) {}
    G.emit('settingsChanged', G.settings); G.emit('qualityChanged', { quality: q });
  };
  G.cycleQuality = function () { var o = { high: 'mid', mid: 'low', low: 'high' }; G.setQuality(o[G.settings.quality] || 'high'); };
  window.addEventListener('keydown', function (e) {
    if (e.code === 'F4') G.cycleQuality();
    if (e.code === 'KeyT' && G.state.running && !G.state.paused && !(G.state.net && G.state.net.status === 'online')) {
      G.state.timeOfDay = (G.state.timeOfDay + 0.08) % 1; G.emit('timeSkipped', { timeOfDay: G.state.timeOfDay });
    }
    if (e.code === 'Escape' || e.code === 'KeyP') G.pause(!G.state.paused);
  });
  G.quality = G.settings.quality;
  G.start = function () {
    if (G.state.running) return;
    G.state.running = true;
    try { canvas.requestPointerLock(); } catch (e) {}
    G.emit('start');
  };

  // input
  window.addEventListener('keydown', function (e) {
    G.input.keys[e.code] = true;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3'].indexOf(e.code) >= 0) e.preventDefault();
  });
  window.addEventListener('keyup', function (e) { G.input.keys[e.code] = false; });
  window.addEventListener('blur', function () { G.input.keys = {}; G.input.mouseDown = false; });
  document.addEventListener('pointerlockchange', function () { G.input.locked = document.pointerLockElement === canvas; });
  window.addEventListener('mousemove', function (e) {
    if (G.input.locked || G.input.mouseDown) { G.input.mouseDX += e.movementX || 0; G.input.mouseDY += e.movementY || 0; }
  });
  window.addEventListener('mousedown', function (e) {
    if (e.target !== canvas && e.target.id !== 'ui-root') return;
    if (e.button === 0) G.input.mouseDown = true;
    if (e.button === 2) G.input.rightDown = true;
    if (G.state.running && !G.input.locked) { try { canvas.requestPointerLock(); } catch (err) {} }
  });
  window.addEventListener('mouseup', function (e) {
    if (e.button === 0) G.input.mouseDown = false;
    if (e.button === 2) G.input.rightDown = false;
  });
  window.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('resize', function () {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  });

  // v4: requestPointerLock() returns a promise in newer browsers; a refused lock is harmless
  window.addEventListener('unhandledrejection', function (e) { if (e.reason && /pointer ?lock/i.test(String(e.reason.message || e.reason))) e.preventDefault(); });
  var ORDER = ['cutscene', 'world', 'vehicle', 'player', 'ai', 'story', 'net', 'ui', 'audio'];
  G.state.timeScale = 1;          // v4: weapon wheel slow-motion etc.
  G.state.search = null; G.state.objective = G.state.objective || null;
  G.state.story = G.state.story || { activeMission: null };
  ORDER.forEach(function (n) {
    var m = G.modules[n];
    if (!m) { console.warn('[main] module missing:', n); return; }
    try { m.init && m.init(G); } catch (e) { console.error('[main] init ' + n + ' failed', e); }
  });

  try { var sq = localStorage.getItem('gta_swarm_quality'); if (sq === 'low' || sq === 'mid') G.setQuality(sq); } catch (e) {}

  // ---------- v7 screen-space polish: grade, vignette, grain, rain lens, speed lines (DOM overlays, no addons) ----------
  var FX = (function () {
    var host = document.createElement('div'); host.id = 'fx-root';
    function mk(id) { var d = document.createElement('div'); d.id = id; d.className = 'fx'; host.appendChild(d); return d; }
    var grade = mk('fx-grade'), vig = mk('fx-vig'), grain = mk('fx-grain'), speed = mk('fx-speed'), rain = mk('fx-rain');
    // film grain tile
    try {
      var c = document.createElement('canvas'); c.width = c.height = 128; var x = c.getContext('2d'), im = x.createImageData(128, 128);
      for (var i = 0; i < im.data.length; i += 4) { var v = Math.random() * 255 | 0; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
      x.putImageData(im, 0, 0); grain.style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';
    } catch (e) {}
    // lens raindrops
    var drops = [];
    for (var k = 0; k < 16; k++) {
      var d = document.createElement('i'); d.className = 'fx-drop';
      var sz = 10 + Math.random() * 26;
      d.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 100).toFixed(1) + '%;width:' + sz.toFixed(0) + 'px;height:' + (sz * 1.3).toFixed(0) + 'px;animation-delay:-' + (Math.random() * 9).toFixed(1) + 's;animation-duration:' + (6 + Math.random() * 6).toFixed(1) + 's';
      rain.appendChild(d); drops.push(d);
    }
    document.body.insertBefore(host, document.getElementById('ui-root'));
    var cur = { a: '', b: 0 }, acc = 0;
    function lerp(a, b, t) { return a + (b - a) * t; }
    function update(dt) {
      var q = G.settings.quality, low = q === 'low';
      host.className = low ? 'fx-low' : '';
      var st = G.state, rn = (st.weather && st.weather.rain) || 0;
      var sy = (G.world && G.world.sunDir) ? G.world.sunDir.y : 0.8;
      if (st.interior) { sy = 0.8; rn = 0; }   // v8.1: 室內不套用日夜／雨色調
      // speed streaks
      var veh = st.player && st.player.vehicle, sp = veh ? Math.abs(veh.speed || 0) : 0;
      var tgt = Math.max(0, Math.min(1, (sp - 24) / 34)); if (veh && veh.type === 'boat') tgt *= 0.6;
      cur.b += (tgt - cur.b) * Math.min(1, dt * 4);
      speed.style.opacity = cur.b < 0.02 ? 0 : (cur.b * 0.55).toFixed(3);
      rain.style.opacity = rn > 0.3 && !low ? Math.min(1, (rn - 0.3) * 1.6).toFixed(2) : 0;
      acc += dt; if (acc < 0.25) return; acc = 0;
      // colour grade by sun elevation: golden/pink at the horizon, cool blue at night, grey in rain
      var day = Math.max(0, Math.min(1, (sy + 0.05) / 0.4)), dusk = Math.max(0, 1 - Math.abs(sy) / 0.3), night = Math.max(0, Math.min(1, (0.05 - sy) / 0.25));
      var r = lerp(255, 255, day), g = lerp(236, 236, day), b = lerp(205, 205, day);
      r = lerp(r, 255, dusk); g = lerp(g, 120, dusk); b = lerp(b, 40, dusk);
      r = lerp(r, 30, night); g = lerp(g, 50, night); b = lerp(b, 140, night);
      r = lerp(r, 110, rn * 0.7); g = lerp(g, 125, rn * 0.7); b = lerp(b, 145, rn * 0.7);
      var op = 0.16 + dusk * 0.14 + night * 0.18 + rn * 0.1;
      grade.style.background = 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
      grade.style.opacity = op.toFixed(2);
      vig.style.opacity = (0.5 + night * 0.25 + rn * 0.1).toFixed(2);
      var f = 'contrast(' + (1.07 + night * 0.04).toFixed(3) + ') saturate(' + (1.12 - rn * 0.25 + dusk * 0.1).toFixed(3) + ')';
      if (f !== cur.a) { cur.a = f; canvas.style.filter = low ? '' : f; }
      if (low) canvas.style.filter = '';
    }
    return { update: update };
  })();

  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var rawDt = Math.min(0.05, (now - last) / 1000); last = now;
    var ts = G.state.timeScale; if (!(ts > 0 && ts <= 1)) ts = 1;
    var dt = rawDt * ts; G.state.rawDt = rawDt;
    if (G.state.running && !G.state.paused && !G.state.cutscene) G.state.time += dt;
    ORDER.forEach(function (n) {
      if (G.state.paused && n !== 'ui') return;
      // v8.2: 過場期間只更新 world、cutscene、ui、audio（AI／交通／警察／計時器／通緝凍結）
      if (G.state.cutscene && n !== 'cutscene' && n !== 'world' && n !== 'ui' && n !== 'audio') return;
      var m = G.modules[n];
      if (m && m.update) { try { m.update(n === 'cutscene' ? rawDt : dt, G); } catch (e) { if (!m._err) { m._err = 1; console.error('[main] update ' + n, e); } } }
    });
    try { if (G.cutscene && G.cutscene.late) G.cutscene.late(rawDt); } catch (e) {}
    try { FX.update(rawDt); } catch (e) {}
    G.input.mouseDX = 0; G.input.mouseDY = 0;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  var bs = document.getElementById('boot-splash');
  if (bs) { bs.style.opacity = 0; setTimeout(function () { if (bs.parentNode) bs.parentNode.removeChild(bs); }, 600); }
  console.log('[GTA-SWARM] ready');
})();
