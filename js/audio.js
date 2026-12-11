(function () {
  'use strict';
  var Game = window.Game;
  if (!Game) { window.Game = Game = { modules: {}, state: {}, on: function () {}, emit: function () {} }; }

  var ctx = null, master = null, sfxBus = null, musicBus = null, ambBus = null;
  var radioFilter = null, radioGain = null, sg = [];
  var noiseBuf = null;
  var eng = null, squeal = null, siren = null, amb = null, wind = null, rain = null, heli = null, prop = null, jetv = null;
  var sqPool = [];
  var musicMuted = false, musicTimer = null, nextNoteTime = 0, step = 0;
  var lastStepPos = null, stepDist = 0;
  var sirenPhase = 0, sputT = 0, sputDip = 0, beepT = 0;
  var G = null;
  var curStation = 0, STEP = 60 / 112 / 4, outDest = null;
  var camRX = 1, camRZ = 0, camV = null;
  var stepSynced = -9, chatterT = 6, thunderCd = 10, blinkT = 0, blinkOn = false, lastHonk = 0;
  var lastWanted = 0, lastMoney = null;
  var voiceEnds = [], MAXV = 26;
  var _vol = 1, _pan = 0, _d = 0;
  // v4 state
  var bike = null, boat = null, zoneBeds = null, robDrone = null, slowLP = null, ambFx = null;
  var slowDetune = 0, slowAmt = 0;
  var ZK = ['city', 'suburb', 'beach', 'marina', 'swamp', 'industrial'];
  var zw = { city: 1, suburb: 0, beach: 0, marina: 0, swamp: 0, industrial: 0 }, zTarget = 'city', zPoll = 0, zEvT = 4;
  var nightW = 0, clubT = 0, clubStep = 0;
  var slapT = 0, swimDist = 0, swimIdleT = 1, wasInWater = false, swimLast = null;
  var lastPhone = null, lastDing = 0, robBeatT = 0, lastAlarm = -99, lastVKind = 'car';

  function fin(x, d) { return (typeof x === 'number' && isFinite(x)) ? x : d; }
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function sT(param, v, t, tc) { if (param && typeof v === 'number' && isFinite(v)) { try { param.setTargetAtTime(v, t, tc); } catch (e) {} } }
  function rnd(a, b) { return a + Math.random() * (b - a); }

  function makeNoise() {
    var len = Math.floor(ctx.sampleRate * 2);
    var b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function noiseSrc(loop) {
    var s = ctx.createBufferSource();
    s.buffer = noiseBuf; s.loop = !!loop;
    return s;
  }
  function mkPan(p) {
    if (ctx.createStereoPanner) { var sp = ctx.createStereoPanner(); sp.pan.value = fin(p, 0); return sp; }
    return null;
  }

  // ---------- Positional ----------
  function updateCam() {
    try {
      var cam = G && G.camera;
      if (cam && cam.getWorldDirection && window.THREE) {
        if (!camV) camV = new THREE.Vector3();
        cam.getWorldDirection(camV);
        var l = Math.sqrt(camV.x * camV.x + camV.z * camV.z);
        if (l > 0.001) { camRX = -camV.z / l; camRZ = camV.x / l; return; }
      }
      var p = G && G.state && G.state.player;
      var yaw = fin(p && p.yaw, 0);
      camRX = Math.cos(yaw); camRZ = -Math.sin(yaw);
    } catch (e) {}
  }
  // sets _vol, _pan, _d for a world position (null => centred, full volume)
  function place(pos) {
    _vol = 1; _pan = 0; _d = 0;
    var p = G && G.state && G.state.player;
    if (pos && p && p.pos && isFinite(pos.x) && isFinite(pos.z)) {
      var dx = pos.x - p.pos.x, dz = pos.z - p.pos.z;
      var d = Math.sqrt(dx * dx + dz * dz);
      _d = d; _vol = 1 / (1 + d / 18);
      if (d > 220) _vol = 0;
      if (d > 0.5) _pan = Math.max(-1, Math.min(1, (dx * camRX + dz * camRZ) / d)) * Math.min(1, d / 15);
    }
  }
  function voiceOK(dur, force) {
    var now = ctx.currentTime;
    for (var i = voiceEnds.length - 1; i >= 0; i--) if (voiceEnds[i] < now) voiceEnds.splice(i, 1);
    if (!force && voiceEnds.length >= MAXV) return false;
    voiceEnds.push(now + dur);
    return true;
  }
  // returns {node, vol, d} or null if inaudible / over voice limit
  function spatial(pos, dur, force, bus, mul) {
    if (!ctx) return null;
    place(pos);
    if (mul != null) _vol *= Math.max(0, fin(mul, 1));
    if (_vol < 0.01 && !force) return null;
    if (!voiceOK(dur || 0.5, force)) return null;
    var vol = _vol, d = _d;
    var g = ctx.createGain(); g.gain.value = fin(vol, 0);
    var tail = g;
    if (d > 35) {
      var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = fin(Math.max(1400, 14000 / (1 + d / 25)), 4000);
      g.connect(lp); tail = lp;
    }
    var sp = mkPan(_pan);
    var dest = bus || sfxBus;
    if (sp) { tail.connect(sp); sp.connect(dest); } else tail.connect(dest);
    return { node: g, vol: vol, d: d };
  }

  function env(g, t, a, peak, dec) {
    peak = Math.max(0.0002, fin(peak, 0.1));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  function noiseAt(out, t, dur, type, f0, f1, peak, a, q) {
    var s = noiseSrc(false), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = type; f.frequency.setValueAtTime(fin(f0, 1000), t);
    if (q) f.Q.value = q;
    f.frequency.exponentialRampToValueAtTime(Math.max(20, fin(f1, f0)), t + dur);
    env(g, t, a || 0.002, peak, dur);
    s.connect(f); f.connect(g); g.connect(out);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  function noiseBurst(out, dur, type, f0, f1, peak, a, delay) {
    noiseAt(out, ctx.currentTime + (delay || 0), dur, type, f0, f1, peak, a);
  }
  function toneAt(out, type, f, t, dur, peak, f2, a) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(fin(f, 440), t);
    if (slowDetune) try { o.detune.value = slowDetune; } catch (e) {}
    if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(10, f2), t + dur);
    env(g, t, a || 0.005, peak, dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.05);
  }
  function thump(out, f0, f1, dur, peak, type, delay) {
    toneAt(out, type || 'sine', f0, ctx.currentTime + (delay || 0), dur, peak, f1, 0.003);
  }

  // ---------- SFX: weapons ----------
  function weaponKind(e) {
    var w = e && e.weapon;
    if (w && typeof w === 'object') w = w.id || w.name;
    if (!w && G && G.player && G.player.weapon) w = G.player.weapon.id || G.player.weapon.name;
    w = String(w || 'pistol').toLowerCase();
    if (w.indexOf('fist') >= 0 || w.indexOf('punch') >= 0 || w.indexOf('melee') >= 0) return 'punch';
    if (w.indexOf('bat') >= 0 || w.indexOf('machete') >= 0 || w.indexOf('crowbar') >= 0) return 'swing';
    if (w.indexOf('sniper') >= 0) return 'sniper';
    if (w.indexOf('rocket') >= 0) return 'rocket';
    if (w.indexOf('glauncher') >= 0 || w.indexOf('gren') >= 0) return 'glauncher';
    if (w.indexOf('flam') >= 0) return 'flame';
    if (w.indexOf('uzi') >= 0) return 'uzi';
    if (w.indexOf('rifle') >= 0) return 'rifle';
    if (w.indexOf('smg') >= 0) return 'smg';
    if (w.indexOf('shot') >= 0) return 'shotgun';
    return 'pistol';
  }
  function sfxShoot(e) {
    if (!ctx) return;
    var k = weaponKind(e);
    if (k === 'flame' || k === 'swing') return;
    if (e && e.silenced && k !== 'punch' && k !== 'rocket' && k !== 'glauncher') {   // v8.5 消音器：悶、小聲、短
      var ssp = spatial(e.pos, 0.25, false, null, 0.3); if (!ssp) return;
      var so = ssp.node, big = k === 'shotgun' || k === 'sniper' || k === 'rifle';
      noiseBurst(so, big ? 0.14 : 0.09, 'lowpass', big ? 1700 : 2300, 260, big ? 0.38 : 0.3);
      noiseBurst(so, 0.03, 'bandpass', 3200, 1800, 0.07);
      thump(so, big ? 120 : 170, 55, 0.07, big ? 0.3 : 0.2, 'triangle');
      thump(so, 900, 420, 0.02, 0.1, 'square', 0.03);   // 機匣喀嗒聲
      return;
    }
    var heavy = k === 'shotgun' || k === 'sniper' || k === 'rocket' || k === 'glauncher';
    var sp = spatial(e && e.pos, heavy ? 1 : 0.4, heavy); if (!sp) return;
    var o = sp.node;
    if (k === 'punch') {
      thump(o, 130, 45, 0.11, 0.8, 'sine');
      noiseBurst(o, 0.07, 'lowpass', 1400, 300, 0.45);
      if (Math.random() < 0.5) noiseBurst(o, 0.05, 'bandpass', 2200, 1200, 0.15, 0.002, 0.02);
    } else if (k === 'uzi') {
      noiseBurst(o, 0.06, 'lowpass', 8000, 900, 0.5);
      noiseBurst(o, 0.025, 'highpass', 5500, 5500, 0.4);
      thump(o, 420, 130, 0.045, 0.35, 'square');
    } else if (k === 'rifle') {
      noiseBurst(o, 0.22, 'lowpass', 6500, 380, 0.75);
      noiseBurst(o, 0.04, 'highpass', 4000, 4000, 0.45);
      thump(o, 180, 45, 0.14, 0.7, 'triangle');
    } else if (k === 'sniper') {
      noiseBurst(o, 0.9, 'lowpass', 5200, 120, 1.0, 0.002);
      noiseBurst(o, 0.06, 'highpass', 3500, 3500, 0.6);
      thump(o, 120, 28, 0.5, 1.0, 'sine');
      noiseBurst(o, 1.2, 'bandpass', 700, 180, 0.25, 0.05, 0.08); // distant echo
    } else if (k === 'rocket' || k === 'glauncher') {
      var big = k === 'rocket';
      noiseBurst(o, big ? 0.9 : 0.35, 'lowpass', big ? 3000 : 2200, 160, big ? 0.9 : 0.7, 0.004);
      thump(o, big ? 110 : 150, 32, big ? 0.5 : 0.25, 0.9, 'sine');
      if (big) noiseBurst(o, 1.4, 'bandpass', 1400, 400, 0.35, 0.05, 0.1); // motor whoosh
      else thump(o, 700, 300, 0.08, 0.3, 'square', 0.02); // thunk
    } else if (k === 'smg') {
      noiseBurst(o, 0.1, 'lowpass', 7000, 700, 0.6);
      noiseBurst(o, 0.03, 'highpass', 4500, 4500, 0.4);
      thump(o, 320, 90, 0.07, 0.45, 'triangle');
    } else if (k === 'shotgun') {
      noiseBurst(o, 0.45, 'lowpass', 4500, 150, 1.0, 0.002);
      noiseBurst(o, 0.12, 'highpass', 2500, 2500, 0.5);
      thump(o, 140, 35, 0.35, 1.0, 'sine');
      thump(o, 260, 60, 0.15, 0.5, 'triangle');
      // pump action
      noiseBurst(o, 0.04, 'bandpass', 2600, 2000, 0.25, 0.002, 0.5);
      noiseBurst(o, 0.05, 'bandpass', 1800, 1400, 0.3, 0.002, 0.62);
    } else {
      noiseBurst(o, 0.18, 'lowpass', 6000, 400, 0.9);
      noiseBurst(o, 0.05, 'highpass', 3000, 3000, 0.5);
      thump(o, 220, 50, 0.12, 0.7, 'triangle');
      // shell casing tinkle
      if (Math.random() < 0.6) toneAt(o, 'sine', 3900 + Math.random() * 900, ctx.currentTime + 0.28, 0.06, 0.05);
    }
  }
  function sfxHit(e) {
    if (!ctx) return;
    var sp = spatial(e && e.pos, 0.3); if (!sp) return;
    var tg = e && e.target;
    if (tg && (tg.takeHit || tg.state)) { // flesh / ped impact
      noiseBurst(sp.node, 0.08, 'lowpass', 1500, 400, 0.5);
      thump(sp.node, 140, 60, 0.08, 0.4, 'sine');
    } else { // ricochet
      noiseBurst(sp.node, 0.04, 'bandpass', 3000, 2000, 0.3);
      var t = ctx.currentTime, f = 1800 + Math.random() * 1500;
      toneAt(sp.node, 'sine', f, t + 0.01, 0.3, 0.12, f * 0.55, 0.002);
      if (Math.random() < 0.4) toneAt(sp.node, 'sine', f * 1.3, t + 0.12, 0.2, 0.05, f * 0.8, 0.002);
    }
  }
  function sfxGlass(e) {
    if (!ctx) return;
    var sp = spatial(e && e.pos, 0.8); if (!sp) return;
    var t = ctx.currentTime;
    noiseAt(sp.node, t, 0.12, 'highpass', 4500, 3000, 0.5, 0.001);
    for (var i = 0; i < 7; i++) {
      var tt = t + 0.02 + Math.random() * 0.35;
      noiseAt(sp.node, tt, 0.04, 'highpass', 5500 + Math.random() * 3000, 4000, 0.18, 0.001);
      toneAt(sp.node, 'sine', 3000 + Math.random() * 4000, tt, 0.08, 0.05, null, 0.001);
    }
  }
  function sfxCrash(e) {
    if (!ctx) return;
    var v = e && e.vehicle, pos = v && v.pos;
    var sp = spatial(pos, 1); if (!sp) return;
    var k = Math.min(1, Math.abs(fin(e && e.speed, 10)) / 30);
    noiseBurst(sp.node, 0.25 + 0.3 * k, 'lowpass', 3500, 200, 0.4 + 0.6 * k);
    thump(sp.node, 140, 40, 0.25, 0.5 + 0.5 * k, 'sine');
    if (k > 0.3) noiseBurst(sp.node, 0.3, 'highpass', 5000, 2500, 0.25 * k, 0.01); // metal
    if (k > 0.4) sfxGlass({ pos: pos });
  }
  function sfxExplosion(e) {
    if (!ctx) return;
    var sp = spatial(e && e.pos, 2.5, true); if (!sp) return;
    var R = Math.max(0.5, Math.min(2, fin(e && e.radius, 8) / 8)), o = sp.node;
    noiseBurst(o, 1.2 + 0.6 * R, 'lowpass', 2500, 60, 1.0, 0.005);
    thump(o, 90, 25, 0.8 + 0.4 * R, 1.0, 'sine');
    noiseBurst(o, 0.6, 'bandpass', 800, 200, 0.5, 0.01);
    noiseBurst(o, 0.05, 'highpass', 3500, 3500, 0.5, 0.001);
    // rolling rumble + debris patter, longer when far (echo off buildings)
    noiseBurst(o, 2.2 * R, 'lowpass', 350, 40, 0.35, 0.15, 0.15);
    for (var i = 0; i < 5; i++) noiseBurst(o, 0.05, 'bandpass', 1500 + Math.random() * 2500, 800, 0.08, 0.001, 0.5 + Math.random() * 1.4);
    if (sp.d < 120) sfxGlass({ pos: e && e.pos });
  }

  // ---------- SFX: misc ----------
  function sfxDoor() {
    if (!ctx) return;
    var sp = spatial(null, 0.3); if (!sp) return;
    thump(sp.node, 180, 70, 0.08, 0.5, 'square');
    noiseBurst(sp.node, 0.06, 'bandpass', 1200, 800, 0.3);
    noiseBurst(sp.node, 0.03, 'bandpass', 3000, 2500, 0.2, 0.001, 0.09); // latch
  }
  function sfxCash(up) {
    if (!ctx) return;
    var t = ctx.currentTime, sp = spatial(null, 0.5, true); if (!sp) return;
    var fs = up === false ? [440, 330] : [1318.5, 1760];
    for (var i = 0; i < 2; i++) {
      toneAt(sp.node, 'square', fs[i], t + i * 0.07, 0.18, 0.1, null, 0.005);
      toneAt(sp.node, 'sine', fs[i] * 2, t + i * 0.07, 0.25, 0.05, null, 0.005);
    }
  }
  function sfxScream(e) {
    if (!ctx) return;
    var sp = spatial(e && e.ped && e.ped.pos, 0.6); if (!sp || sp.vol < 0.02) return;
    var t = ctx.currentTime, f = 500 + Math.random() * 300;
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * 0.6, t + 0.4);
    env(g, t, 0.02, 0.15, 0.4);
    o.connect(g); g.connect(sp.node); o.start(t); o.stop(t + 0.5);
  }
  function surfaceNow() {
    var p = G && G.state && G.state.player;
    if (!p || !p.pos) return 'concrete';
    if (inWaterAt(p.pos.x, p.pos.z)) return 'water';
    var rn = fin(G.state.weather && G.state.weather.rain, 0);
    if (rn > 0.5) return 'wet';
    if (G.world && typeof G.world.surfaceAt === 'function') {
      try { var sa = G.world.surfaceAt(p.pos.x, p.pos.z); if (sa === 'grass' || sa === 'sand') return sa; if (sa === 'road' || sa === 'sidewalk') { return (zTarget === 'industrial') ? 'metal' : 'concrete'; } } catch (e) {}
    }
    var z = zTarget || 'city';
    if (z === 'beach') return 'sand';
    if (z === 'suburb' || z === 'swamp' || z === 'forest' || z === 'park') return 'grass';
    if (z === 'industrial') return 'metal';
    return 'concrete';
  }
  function sfxFootstep(run, surf) {
    if (!ctx) return;
    var sp = spatial(null, 0.1, false, null, 0.8 + 0.5 * fin(run, 0)); if (!sp) return;
    var o = sp.node, f = 900 + Math.random() * 300;
    surf = surf || surfaceNow();
    if (surf === 'grass') { noiseBurst(o, 0.09, 'bandpass', 1600, 700, 0.1, 0.01, 0); }
    else if (surf === 'sand') { noiseBurst(o, 0.13, 'lowpass', 2200, 500, 0.12, 0.02); }
    else if (surf === 'wet' || surf === 'water') { noiseBurst(o, 0.1, 'bandpass', 1400 + Math.random() * 500, 500, 0.14, 0.004); if (Math.random() < 0.5) toneAt(o, 'sine', 700 + Math.random() * 500, ctx.currentTime + 0.03, 0.04, 0.025, null, 0.002); }
    else if (surf === 'metal') { noiseBurst(o, 0.06, 'highpass', 2500, 2000, 0.1, 0.002); toneAt(o, 'triangle', 420 + Math.random() * 120, ctx.currentTime, 0.1, 0.04, null, 0.002); thump(o, 140, 70, 0.05, 0.1, 'sine'); }
    else { noiseBurst(o, 0.07, 'lowpass', f, 300, 0.12, 0.003); noiseBurst(o, 0.02, 'highpass', 3200, 3200, 0.04, 0.001); }
  }
  // ---------- v8: weapon events (weaponSfx) ----------
  var flameLoop = null;
  function stopFlame() {
    if (!flameLoop) return;
    try { var t = ctx.currentTime; flameLoop.g.gain.cancelScheduledValues(t); flameLoop.g.gain.setTargetAtTime(0.0001, t, 0.05); flameLoop.s.stop(t + 0.3); } catch (e) {}
    flameLoop = null;
  }
  function startFlame() {
    if (!ctx || flameLoop) return;
    var s = noiseSrc(true), f = ctx.createBiquadFilter(), g = ctx.createGain(), f2 = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 500; f.Q.value = 0.8;
    f2.type = 'lowpass'; f2.frequency.value = 2500;
    g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.linearRampToValueAtTime(0.4, ctx.currentTime + 0.08);
    s.connect(f); f.connect(f2); f2.connect(g); g.connect(sfxBus); s.start(0, Math.random());
    flameLoop = { s: s, g: g, f: f };
  }
  function sfxWeapon(e) {
    if (!ctx || !e) return;
    var k = e.kind, t = ctx.currentTime, sp, o;
    var id = String(e.id || '');
    if (k === 'flame') { if (e.on) startFlame(); else stopFlame(); return; }
    var big = (id === 'rocket' || id === 'glauncher');
    sp = spatial(e.pos, 0.5, false, null, 0.9); if (!sp) return; o = sp.node;
    switch (k) {
      case 'draw': noiseBurst(o, 0.05, 'bandpass', 2200, 1600, 0.12, 0.002); thump(o, 260, 160, 0.04, 0.12, 'square'); break;
      case 'dry': toneAt(o, 'square', 1400, t, 0.02, 0.1, null, 0.001); noiseBurst(o, 0.03, 'highpass', 4000, 4000, 0.08); break;
      case 'reload': noiseBurst(o, 0.05, 'bandpass', 1800, 1200, 0.18, 0.002); thump(o, 300, 150, 0.05, 0.14, 'square'); break;
      case 'reload2': noiseBurst(o, 0.04, 'bandpass', 2400, 1800, 0.18, 0.002); toneAt(o, 'triangle', 900, t, 0.03, 0.06, null, 0.001); break;
      case 'reload3': noiseBurst(o, 0.07, 'bandpass', 1500, 900, 0.22, 0.002); thump(o, 220, 90, 0.07, 0.2, 'square'); noiseBurst(o, 0.03, 'highpass', 3500, 3500, 0.12, 0.001, 0.06); break;
      case 'bolt': noiseBurst(o, 0.05, 'bandpass', 2600, 2000, 0.22, 0.002, 0.28); thump(o, 500, 260, 0.04, 0.16, 'square', 0.3); noiseBurst(o, 0.05, 'bandpass', 1900, 1300, 0.25, 0.002, 0.5); thump(o, 380, 200, 0.05, 0.16, 'square', 0.52); break;
      case 'swing': noiseBurst(o, 0.2, 'bandpass', 500, 2400, 0.28, 0.04); if (id === 'machete') toneAt(o, 'sine', 2800, t + 0.03, 0.12, 0.03, 1800, 0.004); break;
      case 'punch': case 'hitflesh': thump(o, 130, 45, 0.11, 0.7, 'sine'); noiseBurst(o, 0.07, 'lowpass', 1400, 300, 0.4); if (k === 'hitflesh') noiseBurst(o, 0.05, 'lowpass', 700, 200, 0.3, 0.002, 0.03); break;
      case 'hitveh': noiseBurst(o, 0.12, 'bandpass', 1800, 700, 0.4); toneAt(o, 'triangle', 360, t, 0.25, 0.15, 220, 0.002); toneAt(o, 'sine', 990, t, 0.3, 0.06, 700, 0.002); break;
      case 'clang': toneAt(o, 'triangle', 1300 + Math.random() * 400, t, 0.35, 0.12, null, 0.001); toneAt(o, 'sine', 2900, t, 0.2, 0.05, null, 0.001); noiseBurst(o, 0.03, 'highpass', 4000, 4000, 0.25); break;
      case 'throwwind': noiseBurst(o, 0.18, 'bandpass', 400, 1200, 0.12, 0.04); break;
      case 'pin': noiseBurst(o, 0.03, 'highpass', 4200, 4200, 0.22, 0.001); toneAt(o, 'triangle', 2400, t + 0.02, 0.08, 0.1, 1700, 0.001); thump(o, 200, 120, 0.04, 0.12, 'square', 0.12); break;
      case 'light': noiseBurst(o, 0.4, 'bandpass', 1200, 3000, 0.1, 0.02); break;
      case 'bounce': toneAt(o, 'triangle', 700 + Math.random() * 200, t, 0.08, 0.12, 420, 0.001); noiseBurst(o, 0.03, 'bandpass', 3000, 2000, 0.12); break;
      case 'smoke': noiseBurst(o, 1.6, 'bandpass', 3500, 900, 0.3, 0.02); noiseBurst(o, 0.05, 'lowpass', 900, 300, 0.4); thump(o, 160, 60, 0.15, 0.4, 'sine'); break;
      case 'flash': noiseBurst(o, 0.2, 'highpass', 3000, 3000, 0.8, 0.001); toneAt(o, 'sine', 3200, t, 1.8, 0.1, 3000, 0.003); thump(o, 200, 40, 0.2, 0.7, 'sine'); break;
      case 'bottle': noiseBurst(o, 0.12, 'highpass', 4500, 3000, 0.4, 0.001); for (var i = 0; i < 4; i++) toneAt(o, 'sine', 3000 + Math.random() * 4000, t + 0.01 + Math.random() * 0.15, 0.06, 0.05, null, 0.001); break;
      case 'ignite': noiseBurst(o, 0.5, 'lowpass', 1800, 300, 0.45, 0.01); thump(o, 100, 40, 0.3, 0.5, 'sine'); noiseBurst(o, 1.4, 'bandpass', 900, 500, 0.12, 0.2, 0.1); break;
      case 'syringe': noiseBurst(o, 0.08, 'bandpass', 3000, 2000, 0.1, 0.002); toneAt(o, 'triangle', 1800, t + 0.05, 0.05, 0.05, null, 0.002); break;
      case 'inject': thump(o, 300, 200, 0.05, 0.12, 'square'); toneAt(o, 'sine', 880, t + 0.08, 0.3, 0.1, 1320, 0.01); toneAt(o, 'sine', 1320, t + 0.2, 0.3, 0.08, null, 0.01); break;
    }
  }
  function sfxHonk(e) {
    if (!ctx) return;
    var now = ctx.currentTime;
    if (now - lastHonk < 0.15) return;
    var sp = spatial(e && e.pos, 0.6); if (!sp) return;
    lastHonk = now;
    var pm = 1 - Math.min(0.12, fin(sp.d, 0) / 1800); // lower pitch when far
    var ty = e && e.type, hv = ty && HORN[ty];
    if (ty === 'icecream') { sfxJingle(sp.node, 5); return; }
    if (ty === 'ambulance') { // two-tone wail burst
      for (var w = 0; w < 4; w++) toneAt(sp.node, 'square', w % 2 ? 780 * pm : 620 * pm, now + w * 0.22, 0.2, 0.07, 0, 0.01);
      return;
    }
    var dur = hv ? hv.d : 0.32 + Math.random() * 0.12, vol = hv ? hv.v : 0.16, wave = hv ? hv.w : 'sawtooth', lpf = hv ? hv.lp : 1800, nb = hv ? hv.n : 1;
    (hv ? hv.f : [392, 494]).forEach(function (f0) {
      for (var b = 0; b < nb; b++) {
        var t0 = now + b * (dur + 0.07), f = f0 * pm;
        var o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
        o.type = wave; o.frequency.value = f;
        lp.type = 'lowpass'; lp.frequency.value = lpf;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
        g.gain.setValueAtTime(vol, t0 + dur);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.04);
        o.connect(lp); lp.connect(g); g.connect(sp.node); o.start(t0); o.stop(t0 + dur + 0.08);
      }
    });
  }
  function sfxTick(on) {
    if (!ctx) return;
    var sp = spatial(null, 0.1); if (!sp) return;
    var t = ctx.currentTime;
    noiseAt(sp.node, t, 0.02, 'bandpass', on ? 3200 : 2400, on ? 2800 : 2000, 0.16, 0.001, 4);
    toneAt(sp.node, 'square', on ? 1500 : 1100, t, 0.015, 0.03, null, 0.001);
  }
  function sfxChatter() {
    if (!ctx) return;
    var sp = spatial(null, 1.6); if (!sp) return;
    var t = ctx.currentTime, dur = 0.5 + Math.random() * 0.9;
    var s = noiseSrc(false), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.frequency.value = 1500 + Math.random() * 700; f.Q.value = 1.4;
    g.gain.setValueAtTime(0.0001, t);
    for (var x = 0; x < dur; x += 0.07 + Math.random() * 0.08) {
      g.gain.setValueAtTime(Math.random() < 0.8 ? 0.05 + Math.random() * 0.06 : 0.0001, t + 0.05 + x);
    }
    g.gain.setValueAtTime(0.0001, t + 0.06 + dur);
    s.connect(f); f.connect(g); g.connect(sp.node); s.start(t, Math.random()); s.stop(t + dur + 0.2);
    toneAt(sp.node, 'square', 1100, t, 0.07, 0.04, null, 0.003);
    toneAt(sp.node, 'square', 1100, t + dur + 0.1, 0.07, 0.04, null, 0.003);
  }
  function sfxThunder() {
    if (!ctx) return;
    var sp = spatial(null, 4, true); if (!sp) return;
    var t = ctx.currentTime + Math.random() * 1.5;
    noiseAt(sp.node, t, 0.2, 'highpass', 2500, 1500, 0.5, 0.002);
    noiseAt(sp.node, t + 0.05, 3.5, 'lowpass', 900, 50, 1.0, 0.08);
    toneAt(sp.node, 'sine', 55, t + 0.1, 2.5, 0.6, 28, 0.1);
  }

  // ---------- Stingers ----------
  function stingMission(e) {
    if (!ctx) return;
    var t = ctx.currentTime + 0.02, o = sfxBus;
    [67, 72, 76, 79].forEach(function (m, i) {
      toneAt(o, 'square', mtof(m), t + i * 0.13, 0.2, 0.11, null, 0.005);
      toneAt(o, 'triangle', mtof(m - 12), t + i * 0.13, 0.25, 0.12, null, 0.005);
    });
    [72, 76, 79, 84].forEach(function (m) {
      toneAt(o, 'sawtooth', mtof(m), t + 0.56, 1.0, 0.06, null, 0.01);
      toneAt(o, 'triangle', mtof(m - 12), t + 0.56, 1.0, 0.08, null, 0.01);
    });
    noiseAt(o, t + 0.56, 0.4, 'highpass', 6000, 6000, 0.08, 0.005);
    setTimeout(function () { try { sfxCash(true); } catch (x) {} }, 900);
  }
  function stingBusted() {
    if (!ctx) return;
    var t = ctx.currentTime + 0.02, o = sfxBus;
    var os = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    os.type = 'sawtooth'; lp.type = 'lowpass'; lp.frequency.value = 2000;
    os.frequency.setValueAtTime(420, t); os.frequency.linearRampToValueAtTime(900, t + 0.35);
    os.frequency.linearRampToValueAtTime(420, t + 0.7); os.frequency.linearRampToValueAtTime(900, t + 1.05);
    env(g, t, 0.02, 0.18, 1.1);
    os.connect(lp); lp.connect(g); g.connect(o); os.start(t); os.stop(t + 1.3);
    toneAt(o, 'sine', 110, t, 0.5, 0.7, 40, 0.005);
    toneAt(o, 'triangle', mtof(57), t + 1.1, 0.9, 0.12, mtof(50), 0.02);
  }
  function stingDied() {
    if (!ctx) return;
    var t = ctx.currentTime, o = sfxBus;
    toneAt(o, 'sawtooth', 300, t, 1.2, 0.5, 40, 0.003);
    [64, 60, 57].forEach(function (m, i) {
      toneAt(o, 'triangle', mtof(m), t + 0.2 + i * 0.45, 0.9, 0.14, mtof(m) * 0.97, 0.02);
    });
    noiseAt(o, t, 0.8, 'lowpass', 1200, 80, 0.3, 0.005);
  }
  function stingWanted(e) {
    if (!ctx) return;
    var lv = fin(e && e.level, 0), t = ctx.currentTime + 0.01, o = sfxBus;
    if (lv > lastWanted) {
      var n = Math.min(3, Math.max(1, lv));
      for (var i = 0; i < n; i++) {
        toneAt(o, 'square', 880, t + i * 0.2, 0.08, 0.09, null, 0.004);
        toneAt(o, 'square', 1175, t + i * 0.2 + 0.09, 0.08, 0.09, null, 0.004);
      }
    } else if (lv === 0 && lastWanted > 0) {
      toneAt(o, 'sine', 784, t, 0.4, 0.1, null, 0.01);
      toneAt(o, 'sine', 587, t + 0.18, 0.6, 0.1, null, 0.01);
      toneAt(o, 'triangle', 392, t + 0.36, 0.8, 0.1, null, 0.01);
    }
    lastWanted = lv;
  }

  // ---------- v4: story / phone / robbery SFX ----------
  function sfxPhone(open) {
    if (!ctx) return;
    var sp = spatial(null, 0.3, true); if (!sp) return;
    var t = ctx.currentTime;
    var a = open ? 1046.5 : 1568, b = open ? 1568 : 1046.5;
    toneAt(sp.node, 'sine', a, t, 0.07, 0.09, null, 0.003);
    toneAt(sp.node, 'sine', b, t + 0.07, 0.1, 0.09, null, 0.003);
    noiseAt(sp.node, t, 0.02, 'highpass', 5000, 5000, 0.05, 0.001);
  }
  function sfxDing() {
    if (!ctx) return;
    var t = ctx.currentTime;
    if (t - lastDing < 0.45) return;
    lastDing = t;
    var sp = spatial(null, 0.9, true); if (!sp) return;
    toneAt(sp.node, 'sine', 1760, t, 0.5, 0.08, null, 0.002);
    toneAt(sp.node, 'sine', 3520, t, 0.25, 0.025, null, 0.002);
    toneAt(sp.node, 'sine', 2637, t + 0.09, 0.7, 0.08, null, 0.002);
    toneAt(sp.node, 'triangle', 5274, t + 0.09, 0.2, 0.015, null, 0.002);
  }
  function speakerPitch(sp) {
    var s = String(sp || '').toLowerCase();
    if (s.indexOf('lucia') >= 0 || s.indexOf('luna') >= 0 || s.indexOf('露娜') >= 0) return 290;
    if (s.indexOf('jason') >= 0 || s.indexOf('jace') >= 0 || s.indexOf('傑斯') >= 0) return 150;
    if (!s) return 210;
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 1000;
    return 130 + (h % 230); // 130..360 Hz
  }
  function sfxBabble(e) {
    if (!ctx) return;
    var who = e && (e.speaker || e.speakerName || e.who || e.name || e.character || e.from);
    if (who && typeof who === 'object') who = who.id || who.name;
    var text = String((e && (e.text || e.line || e.msg)) || 'hello there');
    var n = Math.max(3, Math.min(14, Math.round(text.length / (/[\u3000-\u9fff]/.test(text) ? 2 : 4))));
    var f0 = speakerPitch(who);
    var sp = spatial(null, n * 0.12 + 0.2, true); if (!sp) return;
    var tt = ctx.currentTime + 0.03;
    for (var k = 0; k < n; k++) {
      var len = rnd(0.05, 0.09);
      var o = ctx.createOscillator(), a = ctx.createBiquadFilter(), b = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = k % 3 === 0 ? 'square' : 'triangle';
      var f = f0 * rnd(0.88, 1.3) * (k === n - 1 && text.indexOf('?') >= 0 ? 1.25 : 1);
      o.frequency.setValueAtTime(f, tt);
      o.frequency.linearRampToValueAtTime(f * rnd(0.9, 1.12), tt + len);
      if (slowDetune) try { o.detune.value = slowDetune; } catch (x) {}
      a.type = 'bandpass'; a.frequency.value = rnd(450, 900); a.Q.value = 4;
      b.type = 'bandpass'; b.frequency.value = rnd(1100, 2500); b.Q.value = 5;
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.linearRampToValueAtTime(0.11, tt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + len);
      o.connect(a); o.connect(b); a.connect(g); b.connect(g); g.connect(sp.node);
      o.start(tt); o.stop(tt + len + 0.03);
      tt += len + rnd(0.015, 0.05) + (Math.random() < 0.12 ? 0.08 : 0);
    }
  }
  function stingFailed() {
    if (!ctx) return;
    var t = ctx.currentTime + 0.02, o = sfxBus;
    toneAt(o, 'sawtooth', 220, t, 0.9, 0.18, 70, 0.01);
    [[62, 65, 69], [58, 62, 65], [57, 60, 64]].forEach(function (ch, i) {
      ch.forEach(function (m) { toneAt(o, 'triangle', mtof(m), t + i * 0.32, 0.5 + (i === 2 ? 0.9 : 0), 0.07, null, 0.01); });
    });
    toneAt(o, 'sine', 70, t + 0.64, 1.2, 0.6, 32, 0.005);
    noiseAt(o, t + 0.64, 0.9, 'lowpass', 1500, 80, 0.25, 0.005);
  }
  function sfxRegister(e) {
    if (!ctx) return;
    var sp = spatial(e && e.pos, 1.2, true); if (!sp) return;
    var t = ctx.currentTime, o = sp.node;
    noiseAt(o, t, 0.05, 'bandpass', 1800, 1200, 0.25, 0.001, 3);          // key press
    noiseAt(o, t + 0.07, 0.18, 'lowpass', 1600, 300, 0.35, 0.002);         // drawer slide
    toneAt(o, 'sine', 160, t + 0.2, 0.12, 0.4, 70, 0.002);                 // drawer clunk
    [2637, 3520, 5274].forEach(function (f, i) { toneAt(o, 'sine', f, t + 0.22, 0.9 - i * 0.2, 0.12 / (i + 1), null, 0.002); });
    for (var i = 0; i < 5; i++) toneAt(o, 'sine', rnd(4200, 7000), t + 0.35 + i * rnd(0.03, 0.07), 0.07, 0.03, null, 0.001); // coins
  }
  function sfxAlarm(pos) {
    if (!ctx) return;
    var t = ctx.currentTime;
    if (t - lastAlarm < 6) return;
    lastAlarm = t;
    var sp = spatial(pos, 5.5, true); if (!sp) return;
    var o = ctx.createOscillator(), o2 = ctx.createOscillator(), bp = ctx.createBiquadFilter(), am = ctx.createGain(), g = ctx.createGain();
    var lfo = ctx.createOscillator(), lg = ctx.createGain();
    o.type = 'square'; o.frequency.value = 2450; o2.type = 'square'; o2.frequency.value = 3380;
    bp.type = 'bandpass'; bp.frequency.value = 2800; bp.Q.value = 2;
    lfo.type = 'square'; lfo.frequency.value = 19; lg.gain.value = 0.5; am.gain.value = 0.5;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.09, t + 0.03);
    g.gain.setValueAtTime(0.09, t + 5); g.gain.exponentialRampToValueAtTime(0.0001, t + 5.4);
    o.connect(bp); o2.connect(bp); bp.connect(am); lfo.connect(lg); lg.connect(am.gain); am.connect(g); g.connect(sp.node);
    o.start(t); o2.start(t); lfo.start(t); o.stop(t + 5.5); o2.stop(t + 5.5); lfo.stop(t + 5.5);
  }
  function sfxSwitch() {
    if (!ctx) return;
    var sp = spatial(null, 1.6, true); if (!sp) return;
    var t = ctx.currentTime, o = sp.node;
    var s = noiseSrc(false), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.Q.value = 2.5;
    f.frequency.setValueAtTime(250, t); f.frequency.exponentialRampToValueAtTime(3500, t + 0.45); f.frequency.exponentialRampToValueAtTime(180, t + 1.0);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.45, t + 0.4); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
    s.connect(f); f.connect(g); g.connect(o); s.start(t, Math.random()); s.stop(t + 1.1);
    toneAt(o, 'sine', 300, t, 0.45, 0.06, 1200, 0.2);
    toneAt(o, 'sine', 110, t + 0.95, 0.5, 0.7, 38, 0.004); // landing thump
    noiseAt(o, t + 0.95, 0.25, 'lowpass', 1200, 100, 0.25, 0.003);
  }
  function sfxSaved() {
    if (!ctx) return;
    var t = ctx.currentTime + 0.02, o = sfxBus;
    [76, 79, 83, 88].forEach(function (m, i) {
      toneAt(o, 'sine', mtof(m), t + i * 0.11, 0.7, 0.08, null, 0.004);
      toneAt(o, 'triangle', mtof(m + 12), t + i * 0.11, 0.25, 0.02, null, 0.004);
    });
    [64, 71, 76].forEach(function (m) { toneAt(o, 'triangle', mtof(m), t + 0.44, 1.2, 0.04, null, 0.08); });
  }
  function robActive() {
    var r = Game.state && Game.state.robbery;
    if (!r) return false;
    if (typeof r === 'object' && r.active === false) return false;
    return true;
  }
  function robPos() {
    var r = Game.state && Game.state.robbery;
    if (!r || typeof r !== 'object') return null;
    var s = r.pos || (r.shop && (r.shop.door || r.shop.counter)) || r.door || null;
    return (s && isFinite(s.x) && isFinite(s.z)) ? s : null;
  }

  // ---------- v4: zone ambience one-shots ----------
  function aroundPos(r0, r1) {
    var p = Game.state && Game.state.player;
    if (!p || !p.pos) return null;
    var a = Math.random() * Math.PI * 2, r = rnd(r0, r1);
    return { x: p.pos.x + Math.cos(a) * r, z: p.pos.z + Math.sin(a) * r };
  }
  function ambShot(r0, r1, dur, mul) { return spatial(aroundPos(r0, r1), dur, false, ambFx, mul); }
  function zGull(mul) {
    var sp = ambShot(15, 50, 1.4, mul); if (!sp) return;
    var t = ctx.currentTime, n = 2 + (Math.random() * 3 | 0), f0 = rnd(1500, 2100);
    for (var i = 0; i < n; i++) {
      var tt = t + i * rnd(0.22, 0.34);
      var o = ctx.createOscillator(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f0 * 0.8, tt); o.frequency.linearRampToValueAtTime(f0 * 1.15, tt + 0.05); o.frequency.exponentialRampToValueAtTime(f0 * 0.6, tt + 0.22);
      bp.type = 'bandpass'; bp.frequency.value = f0 * 1.2; bp.Q.value = 3;
      env(g, tt, 0.02, 0.12, 0.2);
      o.connect(bp); bp.connect(g); g.connect(sp.node); o.start(tt); o.stop(tt + 0.3);
    }
  }
  function zCreak(mul) {
    var sp = ambShot(6, 25, 1, mul); if (!sp) return;
    var t = ctx.currentTime, d = rnd(0.4, 0.8);
    var o = ctx.createOscillator(), lfo = ctx.createOscillator(), lg = ctx.createGain(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(rnd(70, 110), t); o.frequency.linearRampToValueAtTime(rnd(110, 160), t + d);
    lfo.frequency.value = rnd(25, 40); lg.gain.value = 25; lfo.connect(lg); lg.connect(o.frequency);
    bp.type = 'bandpass'; bp.frequency.value = rnd(500, 900); bp.Q.value = 5;
    env(g, t, d * 0.4, 0.12, d * 0.6);
    o.connect(bp); bp.connect(g); g.connect(sp.node); o.start(t); lfo.start(t); o.stop(t + d + 0.05); lfo.stop(t + d + 0.05);
  }
  function zBoatHorn(mul) {
    var sp = ambShot(60, 160, 2.2, mul); if (!sp) return;
    var t = ctx.currentTime, d = rnd(1.0, 1.8);
    [98, 147, 196].forEach(function (f, i) {
      var o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = f; lp.type = 'lowpass'; lp.frequency.value = 700;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.12 / (i + 1), t + 0.15);
      g.gain.setValueAtTime(0.12 / (i + 1), t + d); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.4);
      o.connect(lp); lp.connect(g); g.connect(sp.node); o.start(t); o.stop(t + d + 0.5);
    });
  }
  function zFrog(mul) {
    var sp = ambShot(8, 35, 1.2, mul); if (!sp) return;
    var t = ctx.currentTime, n = 3 + (Math.random() * 5 | 0), f = rnd(95, 170), gap = rnd(0.11, 0.2);
    for (var i = 0; i < n; i++) {
      var tt = t + i * gap;
      var o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'square'; o.frequency.setValueAtTime(f, tt); o.frequency.linearRampToValueAtTime(f * 0.82, tt + 0.08);
      lp.type = 'lowpass'; lp.frequency.value = 750; lp.Q.value = 6;
      env(g, tt, 0.01, 0.16, 0.08);
      o.connect(lp); lp.connect(g); g.connect(sp.node); o.start(tt); o.stop(tt + 0.12);
    }
  }
  function zGator(mul) {
    var sp = ambShot(15, 45, 2, mul); if (!sp) return;
    var t = ctx.currentTime, d = rnd(1.0, 1.6);
    var s = noiseSrc(false), lp = ctx.createBiquadFilter(), am = ctx.createGain(), g = ctx.createGain();
    var o = ctx.createOscillator(), lfo = ctx.createOscillator(), lg = ctx.createGain();
    lp.type = 'lowpass'; lp.frequency.value = 220; lp.Q.value = 3;
    o.type = 'sawtooth'; o.frequency.setValueAtTime(48, t); o.frequency.linearRampToValueAtTime(36, t + d);
    var og = ctx.createGain(); og.gain.value = 0.35;
    lfo.frequency.value = rnd(8, 13); lg.gain.value = 0.5; am.gain.value = 0.5;
    lfo.connect(lg); lg.connect(am.gain);
    s.connect(lp); o.connect(og); og.connect(lp); lp.connect(am); am.connect(g); g.connect(sp.node);
    env(g, t, 0.3, 0.7, d);
    s.start(t, Math.random()); o.start(t); lfo.start(t);
    s.stop(t + d + 0.4); o.stop(t + d + 0.4); lfo.stop(t + d + 0.4);
  }
  function zBird(mul) {
    var sp = ambShot(10, 40, 1, mul); if (!sp) return;
    var t = ctx.currentTime, n = 3 + (Math.random() * 5 | 0), f = rnd(2600, 4200);
    for (var i = 0; i < n; i++) {
      var tt = t + i * rnd(0.07, 0.13);
      toneAt(sp.node, 'sine', f * rnd(0.85, 1.1), tt, 0.06, 0.06, f * rnd(1.2, 1.5), 0.004);
    }
  }
  function zClang(mul) {
    var sp = ambShot(30, 90, 1.6, mul); if (!sp) return;
    var t = ctx.currentTime, f = rnd(180, 420);
    noiseAt(sp.node, t, 0.08, 'bandpass', 2500, 1500, 0.4, 0.001, 2);
    [1, 2.76, 5.4, 8.93].forEach(function (r, i) { toneAt(sp.node, 'sine', f * r, t, 1.4 - i * 0.25, 0.18 / (i + 1), null, 0.001); });
    if (Math.random() < 0.5) noiseAt(sp.node, t + 0.4, 0.3, 'lowpass', 600, 120, 0.3, 0.01); // thud / machinery
  }
  function zSiren(mul) {
    var sp = ambShot(150, 210, 3.5, mul); if (!sp) return;
    var t = ctx.currentTime, d = 3.2;
    var o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(650, t);
    for (var k = 0; k < 3; k++) { o.frequency.linearRampToValueAtTime(980, t + k * 1.06 + 0.5); o.frequency.linearRampToValueAtTime(650, t + (k + 1) * 1.06); }
    lp.type = 'lowpass'; lp.frequency.value = 1400;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.35, t + 1); g.gain.linearRampToValueAtTime(0.0001, t + d);
    o.connect(lp); lp.connect(g); g.connect(sp.node); o.start(t); o.stop(t + d + 0.05);
  }
  function zCrowd(mul) {
    var sp = ambShot(8, 25, 2, mul); if (!sp) return;
    var t = ctx.currentTime, d = rnd(1.2, 2);
    for (var v = 0; v < 3; v++) {
      var s = noiseSrc(false), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = 'bandpass'; f.frequency.value = rnd(500, 1400); f.Q.value = 3;
      g.gain.setValueAtTime(0.0001, t);
      for (var x = 0; x < d; x += rnd(0.08, 0.16)) g.gain.setValueAtTime(Math.random() < 0.7 ? rnd(0.04, 0.12) : 0.0001, t + x);
      g.gain.setValueAtTime(0.0001, t + d);
      s.connect(f); f.connect(g); g.connect(sp.node); s.start(t, Math.random()); s.stop(t + d + 0.1);
    }
  }
  function zClubKick(mul, bass) {
    var p = Game.state && Game.state.player;
    if (!p || !p.pos) return;
    var sp = spatial({ x: p.pos.x + 45, z: p.pos.z + 35 }, 0.3, false, ambFx, mul * 2.2); if (!sp) return;
    var t = ctx.currentTime + 0.01, o = sp.node;
    var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180; lp.connect(o);
    toneAt(lp, 'sine', 110, t, 0.22, 0.9, 42, 0.003);
    if (bass) toneAt(lp, 'triangle', bass, t + 0.01, 0.35, 0.35, null, 0.01);
  }
  // splash for swimming / boats
  function sfxSplash(big, mul) {
    if (!ctx) return;
    var sp = spatial(null, big ? 1.2 : 0.5, !!big, null, mul); if (!sp) return;
    var t = ctx.currentTime, o = sp.node;
    if (big) {
      noiseAt(o, t, 0.7, 'lowpass', 3000, 250, 0.6, 0.005);
      toneAt(o, 'sine', 140, t, 0.3, 0.4, 45, 0.003);
    } else {
      noiseAt(o, t, 0.22, 'bandpass', rnd(900, 1400), 350, 0.3, 0.02, 1.2);
      noiseAt(o, t + 0.12, 0.18, 'lowpass', 1800, 400, 0.18, 0.02);
    }
    var n = big ? 7 : 3;
    for (var i = 0; i < n; i++) { // bubbles / droplets
      var tt = t + 0.05 + Math.random() * (big ? 0.6 : 0.3), f = rnd(400, 1100);
      toneAt(o, 'sine', f, tt, 0.05, 0.04, f * 1.6, 0.003);
    }
  }
  function sfxSlap(k) {
    var sp = spatial(null, 0.4, false, null, 0.4 + 0.6 * k); if (!sp) return;
    var t = ctx.currentTime;
    noiseAt(sp.node, t, 0.12 + 0.1 * k, 'lowpass', 900 + 900 * k, 200, 0.25 + 0.3 * k, 0.004);
    toneAt(sp.node, 'sine', 85, t, 0.12, 0.25 * k + 0.08, 42, 0.003);
  }

  // ---------- Continuous ----------
  function buildEngine() {
    var o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'square';
    o1.frequency.value = 50; o2.frequency.value = 25;
    f.type = 'lowpass'; f.frequency.value = 400; f.Q.value = 2;
    g.gain.value = 0;
    var g2 = ctx.createGain(); g2.gain.value = 0.5;
    o1.connect(f); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(sfxBus);
    o1.start(); o2.start();
    eng = { o1: o1, o2: o2, f: f, g: g };
  }
  function buildSqueal() {
    var s = noiseSrc(true), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 8;
    g.gain.value = 0;
    s.connect(f); f.connect(g); g.connect(sfxBus); s.start();
    squeal = { f: f, g: g };
    for (var i = 0; i < 3; i++) {
      var s2 = noiseSrc(true), f2 = ctx.createBiquadFilter(), g2 = ctx.createGain(), p = mkPan(0);
      f2.type = 'bandpass'; f2.frequency.value = 1600 + i * 230; f2.Q.value = 9;
      g2.gain.value = 0;
      s2.connect(f2); f2.connect(g2);
      if (p) { g2.connect(p); p.connect(sfxBus); } else g2.connect(sfxBus);
      s2.start(0, Math.random());
      sqPool.push({ f: f2, g: g2, p: p, score: 0, pan: 0, vol: 0 });
    }
  }
  function buildSiren() {
    var o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = 700;
    f.type = 'lowpass'; f.frequency.value = 2200;
    g.gain.value = 0;
    o.connect(f); f.connect(g); g.connect(sfxBus); o.start();
    siren = { o: o, g: g };
  }
  function buildAmbient() {
    var s = noiseSrc(true), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 500;
    g.gain.value = 0.35;
    s.connect(f); f.connect(g); g.connect(ambBus); s.start();
    var s2 = noiseSrc(true), f2 = ctx.createBiquadFilter(), g2 = ctx.createGain();
    f2.type = 'bandpass'; f2.frequency.value = 2500; f2.Q.value = 0.7;
    g2.gain.value = 0.05;
    s2.connect(f2); f2.connect(g2); g2.connect(ambBus); s2.start();
    amb = { f: f, g: g, g2: g2 };
    // wind
    var sw = noiseSrc(true), fw = ctx.createBiquadFilter(), gw = ctx.createGain();
    fw.type = 'bandpass'; fw.frequency.value = 600; fw.Q.value = 0.6; gw.gain.value = 0;
    sw.connect(fw); fw.connect(gw); gw.connect(ambBus); sw.start(0, Math.random());
    wind = { f: fw, g: gw };
    // rain
    var sr = noiseSrc(true), hr = ctx.createBiquadFilter(), lr = ctx.createBiquadFilter(), gr = ctx.createGain();
    hr.type = 'highpass'; hr.frequency.value = 700; lr.type = 'lowpass'; lr.frequency.value = 7000; gr.gain.value = 0;
    sr.connect(hr); hr.connect(lr); lr.connect(gr); gr.connect(ambBus); sr.start(0, Math.random());
    rain = { lp: lr, g: gr };
  }
  function buildHeli() {
    var n = noiseSrc(true), f = ctx.createBiquadFilter(), am = ctx.createGain(), vg = ctx.createGain();
    var lfo = ctx.createOscillator(), lg = ctx.createGain(), o = ctx.createOscillator(), og = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 320; f.Q.value = 1;
    am.gain.value = 0.5; lfo.type = 'triangle'; lfo.frequency.value = 11; lg.gain.value = 0.5;
    o.type = 'sine'; o.frequency.value = 62; og.gain.value = 0.35;
    vg.gain.value = 0;
    n.connect(f); f.connect(am); o.connect(og); og.connect(am);
    lfo.connect(lg); lg.connect(am.gain);
    var p = mkPan(0);
    am.connect(vg);
    if (p) { vg.connect(p); p.connect(sfxBus); } else vg.connect(sfxBus);
    n.start(0, Math.random()); lfo.start(); o.start();
    heli = { g: vg, p: p, lfo: lfo, f: f, o: o };
  }
  // v8.6: propeller plane — saw+square engine drone with blade-beat AM, plus airflow noise; pitch / loudness follow rotor speed (throttle) and airspeed
  function buildProp() {
    var o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), am = ctx.createGain();
    var lfo = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain(), g2 = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = 40; o2.frequency.value = 80; g2.gain.value = 0.4;
    lp.type = 'lowpass'; lp.frequency.value = 600; lp.Q.value = 2;
    lfo.type = 'sine'; lfo.frequency.value = 24; lg.gain.value = 0.3; am.gain.value = 0.7; g.gain.value = 0;
    o1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(am); lfo.connect(lg); lg.connect(am.gain); am.connect(g); g.connect(sfxBus);
    o1.start(); o2.start(); lfo.start();
    var n = noiseSrc(true), bp = ctx.createBiquadFilter(), ng = ctx.createGain();
    bp.type = 'bandpass'; bp.frequency.value = 800; bp.Q.value = 0.6; ng.gain.value = 0;
    n.connect(bp); bp.connect(ng); ng.connect(sfxBus); n.start(0, Math.random());
    prop = { o1: o1, o2: o2, lp: lp, lfo: lfo, g: g, bp: bp, ng: ng };
  }
  // v8.6: jet — filtered noise roar (opens up with throttle), compressor whine, low rumble, afterburner crackle band; panned so cop jets pass left/right
  function buildJet() {
    var jg = ctx.createGain(), jp = mkPan(0);
    jg.gain.value = 0;
    if (jp) { jg.connect(jp); jp.connect(sfxBus); } else jg.connect(sfxBus);
    var n = noiseSrc(true), hpf = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter(), rg = ctx.createGain();
    hpf.type = 'highpass'; hpf.frequency.value = 70; lp.type = 'lowpass'; lp.frequency.value = 600; lp.Q.value = 0.8; rg.gain.value = 0.7;
    n.connect(hpf); hpf.connect(lp); lp.connect(rg); rg.connect(jg); n.start(0, Math.random());
    var w = ctx.createOscillator(), wg = ctx.createGain(); w.type = 'sine'; w.frequency.value = 900; wg.gain.value = 0; w.connect(wg); wg.connect(jg); w.start();
    var r = ctx.createOscillator(), rl = ctx.createBiquadFilter(), rgg = ctx.createGain(); r.type = 'sawtooth'; r.frequency.value = 38; rl.type = 'lowpass'; rl.frequency.value = 160; rgg.gain.value = 0.35;
    r.connect(rl); rl.connect(rgg); rgg.connect(jg); r.start();
    var n2 = noiseSrc(true), ab = ctx.createBiquadFilter(), abg = ctx.createGain(); ab.type = 'bandpass'; ab.frequency.value = 1800; ab.Q.value = 0.5; abg.gain.value = 0;
    n2.connect(ab); ab.connect(abg); abg.connect(jg); n2.start(0, Math.random());
    jetv = { g: jg, p: jp, lp: lp, w: w, wg: wg, r: r, abg: abg };
  }
  // v4: motorbike — buzzy high-revving two-stroke (saw+square, "ring-ding" AM at half the firing rate)
  function buildBike() {
    var o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), bp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter();
    var am = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain(), g2 = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = 90; o2.frequency.value = 181;
    g2.gain.value = 0.35;
    bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.9;
    lp.type = 'lowpass'; lp.frequency.value = 3000;
    lfo.type = 'square'; lfo.frequency.value = 45; lg.gain.value = 0.3; am.gain.value = 0.7;
    g.gain.value = 0;
    o1.connect(bp); o2.connect(g2); g2.connect(bp); bp.connect(lp); lp.connect(am);
    lfo.connect(lg); lg.connect(am.gain); am.connect(g); g.connect(sfxBus);
    o1.start(); o2.start(); lfo.start();
    bike = { o1: o1, o2: o2, bp: bp, lfo: lfo, g: g };
  }
  // v4: boat — outboard drone + putter, water wash
  function buildBoat() {
    var o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), am = ctx.createGain();
    var lfo = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain(), g2 = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'triangle'; o1.frequency.value = 55; o2.frequency.value = 110;
    g2.gain.value = 0.6;
    lp.type = 'lowpass'; lp.frequency.value = 500; lp.Q.value = 3;
    lfo.type = 'sine'; lfo.frequency.value = 14; lg.gain.value = 0.35; am.gain.value = 0.65;
    g.gain.value = 0;
    o1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(am);
    lfo.connect(lg); lg.connect(am.gain); am.connect(g); g.connect(sfxBus);
    o1.start(); o2.start(); lfo.start();
    var s = noiseSrc(true), wl = ctx.createBiquadFilter(), wh = ctx.createBiquadFilter(), wg = ctx.createGain();
    wl.type = 'lowpass'; wl.frequency.value = 900; wh.type = 'highpass'; wh.frequency.value = 120; wg.gain.value = 0;
    s.connect(wh); wh.connect(wl); wl.connect(wg); wg.connect(sfxBus); s.start(0, Math.random());
    boat = { o1: o1, o2: o2, lp: lp, lfo: lfo, g: g, wl: wl, wg: wg };
  }
  function lfoGainNode(rate, depth, base, type) {
    var am = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
    am.gain.value = base; lfo.type = type || 'sine'; lfo.frequency.value = rate; lg.gain.value = depth;
    lfo.connect(lg); lg.connect(am.gain); lfo.start(0);
    return am;
  }
  // v4: per-zone ambience beds (each has its own gain for crossfading)
  function buildZones() {
    var Z = {};
    function bed() { var g = ctx.createGain(); g.gain.value = 0; g.connect(ambBus); return g; }
    // beach: slow rolling surf + foam hiss
    Z.beach = bed();
    var s1 = noiseSrc(true), l1 = ctx.createBiquadFilter(), a1 = lfoGainNode(0.11, 0.45, 0.55);
    l1.type = 'lowpass'; l1.frequency.value = 650;
    s1.connect(l1); l1.connect(a1); a1.connect(Z.beach); s1.start(0, Math.random());
    var s2 = noiseSrc(true), h2 = ctx.createBiquadFilter(), a2 = lfoGainNode(0.11, 0.18, 0.18);
    h2.type = 'highpass'; h2.frequency.value = 2500;
    s2.connect(h2); h2.connect(a2); a2.connect(Z.beach); s2.start(0, Math.random());
    // marina: water lapping against hulls
    Z.marina = bed();
    var s3 = noiseSrc(true), b3 = ctx.createBiquadFilter(), a3 = lfoGainNode(0.65, 0.35, 0.4), a3b = lfoGainNode(0.37, 0.3, 0.6);
    b3.type = 'bandpass'; b3.frequency.value = 380; b3.Q.value = 1.4;
    s3.connect(b3); b3.connect(a3); a3.connect(a3b); a3b.connect(Z.marina); s3.start(0, Math.random());
    // swamp: cicada / insect drone
    Z.swamp = bed();
    var s4 = noiseSrc(true), b4 = ctx.createBiquadFilter(), a4 = lfoGainNode(42, 0.5, 0.5, 'sawtooth'), a4b = lfoGainNode(0.09, 0.4, 0.6);
    b4.type = 'bandpass'; b4.frequency.value = 5600; b4.Q.value = 7;
    s4.connect(b4); b4.connect(a4); a4.connect(a4b); var g4 = ctx.createGain(); g4.gain.value = 1.6; a4b.connect(g4); g4.connect(Z.swamp); s4.start(0, Math.random());
    var s4c = noiseSrc(true), l4c = ctx.createBiquadFilter(); l4c.type = 'lowpass'; l4c.frequency.value = 300;
    var g4c = ctx.createGain(); g4c.gain.value = 0.3; s4c.connect(l4c); l4c.connect(g4c); g4c.connect(Z.swamp); s4c.start(0, Math.random());
    // industrial: machinery hum + rumble
    Z.industrial = bed();
    var o5 = ctx.createOscillator(), o5b = ctx.createOscillator(), l5 = ctx.createBiquadFilter(), a5 = lfoGainNode(1.7, 0.25, 0.5);
    o5.type = 'sawtooth'; o5.frequency.value = 50; o5b.type = 'sine'; o5b.frequency.value = 100.6;
    l5.type = 'lowpass'; l5.frequency.value = 260;
    o5.connect(l5); o5b.connect(l5); l5.connect(a5); var g5 = ctx.createGain(); g5.gain.value = 0.35; a5.connect(g5); g5.connect(Z.industrial);
    o5.start(); o5b.start();
    var s5 = noiseSrc(true), b5 = ctx.createBiquadFilter(); b5.type = 'bandpass'; b5.frequency.value = 160; b5.Q.value = 0.8;
    s5.connect(b5); b5.connect(Z.industrial); s5.start(0, Math.random());
    // night crickets (two chirping voices)
    Z.night = bed();
    [[4300, 21, 1.1], [4900, 17, 0.8]].forEach(function (c) {
      var o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = c[0];
      var a = lfoGainNode(c[1], 0.5, 0.5, 'square'), b = lfoGainNode(c[2], 0.5, 0.5, 'square');
      var g = ctx.createGain(); g.gain.value = 0.18;
      o.connect(a); a.connect(b); b.connect(g); g.connect(Z.night); o.start();
    });
    zoneBeds = Z;
  }
  // v4: robbery tension drone
  function buildRobbery() {
    var o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'sawtooth'; o1.frequency.value = 55; o2.frequency.value = 55.7;
    lp.type = 'lowpass'; lp.frequency.value = 240; lp.Q.value = 4;
    var t1 = ctx.createOscillator(), t2 = ctx.createOscillator(), tg = lfoGainNode(5.5, 0.5, 0.5);
    t1.type = 'sine'; t2.type = 'sine'; t1.frequency.value = mtof(70); t2.frequency.value = mtof(71);
    var tgg = ctx.createGain(); tgg.gain.value = 0.08;
    g.gain.value = 0;
    o1.connect(lp); o2.connect(lp); lp.connect(g);
    t1.connect(tg); t2.connect(tg); tg.connect(tgg); tgg.connect(g);
    g.connect(sfxBus);
    o1.start(); o2.start(); t1.start(); t2.start();
    robDrone = { g: g, lp: lp };
  }

  // v8.4: per-type engine voices for cars (m pitch mult, ms speed at redline, gears, r sub-osc ratio, f filter mult, g gain mult, w1/w2 waveforms)
  var ENGP = {
    _d: { m: 1, ms: 45, gears: 4, r: 0.5, f: 1, g: 1, w1: 'sawtooth', w2: 'square' },
    taxi: { m: 0.92, ms: 42, gears: 4, r: 0.5, f: 0.85, g: 1.05, w1: 'sawtooth', w2: 'square' },
    bus: { m: 0.6, ms: 30, gears: 3, r: 0.5, f: 0.55, g: 1.4, w1: 'sawtooth', w2: 'square' },
    pickup: { m: 0.82, ms: 42, gears: 4, r: 0.5, f: 0.8, g: 1.15, w1: 'sawtooth', w2: 'square' },
    limo: { m: 0.78, ms: 40, gears: 4, r: 0.5, f: 0.65, g: 0.8, w1: 'triangle', w2: 'square' },
    ambulance: { m: 0.85, ms: 42, gears: 4, r: 0.5, f: 0.8, g: 1.1, w1: 'sawtooth', w2: 'square' },
    supercar: { m: 1.5, ms: 68, gears: 6, r: 1.5, f: 1.7, g: 1.2, w1: 'sawtooth', w2: 'sawtooth' },
    monster: { m: 0.5, ms: 36, gears: 3, r: 0.5, f: 0.5, g: 1.55, w1: 'sawtooth', w2: 'square' },
    icecream: { m: 0.95, ms: 36, gears: 3, r: 0.5, f: 0.7, g: 0.95, w1: 'triangle', w2: 'square' },
    muscle: { m: 0.8, ms: 50, gears: 4, r: 0.5, f: 0.8, g: 1.2, w1: 'sawtooth', w2: 'square' }
  };
  // v8.4: horn voices (Vehicle emits honk {pos, type}); f chord, w wave, d seconds, v volume, n number of beeps
  var HORN = {
    bus: { f: [196, 247], w: 'sawtooth', d: 0.7, v: 0.2, lp: 1200, n: 1 },
    supercar: { f: [523, 659], w: 'square', d: 0.22, v: 0.1, lp: 3000, n: 1 },
    limo: { f: [330, 415], w: 'triangle', d: 0.5, v: 0.2, lp: 1600, n: 1 },
    taxi: { f: [440, 554], w: 'sawtooth', d: 0.14, v: 0.14, lp: 1800, n: 2 },
    pickup: { f: [349, 440], w: 'sawtooth', d: 0.4, v: 0.17, lp: 1600, n: 1 },
    monster: { f: [147, 185, 220], w: 'sawtooth', d: 0.8, v: 0.17, lp: 1500, n: 1 },
    atv: { f: [466, 587], w: 'square', d: 0.15, v: 0.09, lp: 2500, n: 2 },
    jetski: { f: [587, 740], w: 'square', d: 0.16, v: 0.09, lp: 2600, n: 1 }
  };
  var JINGLE = [72, 76, 79, 79, 76, 72, 74, 76, 74, 71, 67, 69, 71, 72, 76, 79, 81, 79, 76, 72, 74, 76, 74, 72, 72];
  var jingleI = 0, jingleT = 0;
  function sfxJingle(sp, n) {
    var t = ctx.currentTime;
    for (var i = 0; i < n; i++) {
      var note = JINGLE[(jingleI++) % JINGLE.length];
      toneAt(sp, 'triangle', mtof(note), t + i * 0.2, 0.24, 0.07, 0, 0.004);
      toneAt(sp, 'sine', mtof(note + 12), t + i * 0.2, 0.18, 0.025, 0, 0.004);
    }
  }
  function vKind(v) {
    if (!v) return 'none';
    var ty = String(v.type || '').toLowerCase();
    try { if (Game.vehicle && typeof Game.vehicle.isBoat === 'function' && Game.vehicle.isBoat(v.type)) return 'boat'; } catch (e) {}
    if (v.isBoat || ty.indexOf('boat') >= 0 || ty.indexOf('jetski') >= 0 || ty.indexOf('dinghy') >= 0 || ty.indexOf('speeder') >= 0) return 'boat';
    if (ty === 'plane' || (v.spec && v.spec.plane)) return 'plane';
    if (ty === 'jet' || (v.spec && v.spec.jet)) return 'jet';
    if (ty === 'helicopter' || (v.spec && v.spec.heli)) return 'heli';
    if (ty === 'atv') return 'bike';
    try { if (Game.vehicle && typeof Game.vehicle.isBike === 'function' && Game.vehicle.isBike(v.type)) return 'bike'; } catch (e) {}
    if (v.isBike || /bike|moto|scooter|chopper/.test(ty)) return 'bike';
    if (ty.indexOf('convert') >= 0 || ty.indexOf('cabrio') >= 0 || v.convertible || v.openTop) return 'convertible';
    return 'car';
  }
  function zoneKeyOf(z) {
    if (!z) return null;
    var t = String(z.type || '').toLowerCase();
    if (zw.hasOwnProperty(t)) return t;
    var id = (String(z.id || '') + ' ' + String(z.name || '')).toLowerCase();
    if (/beach|ocean|sand/.test(id)) return 'beach';
    if (/marina|harbo|port|dock/.test(id)) return 'marina';
    if (/swamp|glade|bayou|marsh/.test(id)) return 'swamp';
    if (/indust|factory|yard/.test(id)) return 'industrial';
    if (/suburb|keys|resid/.test(id)) return 'suburb';
    return 'city';
  }
  function inWaterAt(x, z) {
    try { if (Game.world && typeof Game.world.isWater === 'function') return !!Game.world.isWater(x, z); } catch (e) {}
    return false;
  }

  function updateZones(dt, v, day) {
    var st = Game.state, p = st.player, t = ctx.currentTime;
    zPoll -= dt;
    if (zPoll <= 0 && p && p.pos) {
      zPoll = 0.3;
      var key = null;
      try { if (Game.world && typeof Game.world.zoneAt === 'function') key = zoneKeyOf(Game.world.zoneAt(p.pos.x, p.pos.z)); } catch (e) {}
      if (!key && inWaterAt(p.pos.x, p.pos.z)) key = 'beach'; // open water: surf bed
      zTarget = key || 'city';
    }
    var k = Math.min(1, dt / 1.6);
    for (var i = 0; i < ZK.length; i++) { var z = ZK[i]; zw[z] += ((z === zTarget ? 1 : 0) - zw[z]) * k; }
    var tod = st.timeOfDay != null ? fin(st.timeOfDay, 0.4) : 0.4;
    var sun = Math.sin(tod * Math.PI * 2 - Math.PI / 2);
    nightW += (Math.max(0, Math.min(1, (0.1 - sun) * 2.5)) - nightW) * Math.min(1, dt / 3);
    var inside = v ? 0.45 : 1;
    if (lastVKind === 'convertible' || lastVKind === 'bike' || lastVKind === 'boat') inside = 0.85;
    var B = zoneBeds;
    sT(B.beach.gain, zw.beach * 1.1 * inside, t, 0.4);
    sT(B.marina.gain, zw.marina * 0.9 * inside, t, 0.4);
    sT(B.swamp.gain, zw.swamp * (0.35 + 0.65 * day) * 0.8 * inside, t, 0.4);
    sT(B.industrial.gain, zw.industrial * 0.9 * inside, t, 0.4);
    sT(B.night.gain, nightW * (1 - 0.75 * zw.city - 0.5 * zw.industrial) * 0.5 * inside, t, 0.6);

    if (st.paused) return;
    // beach club thump, louder at night
    if (zw.beach > 0.15) {
      clubT -= dt;
      if (clubT <= 0) {
        clubT += 60 / 124; if (clubT < 0) clubT = 60 / 124;
        var bassN = [45, 45, 41, 43][(clubStep >> 2) % 4];
        zClubKick(zw.beach * (0.12 + 0.18 * nightW) * inside, clubStep % 2 ? mtof(bassN) : 0);
        clubStep++;
      }
    }
    // occasional one-shots for the dominant zone
    zEvT -= dt;
    if (zEvT <= 0) {
      zEvT = rnd(2.5, 6.5);
      var zk = zTarget, mul = Math.max(0.2, zw[zk]) * inside * 0.8, r = Math.random();
      if (zk === 'beach') { if (day > 0.5 || r < 0.3) zGull(mul); }
      else if (zk === 'marina') { if (r < 0.45) zCreak(mul); else if (r < 0.7) zBoatHorn(mul * 0.8); else zGull(mul * 0.7); }
      else if (zk === 'swamp') {
        if (r < (0.35 + 0.3 * nightW)) zFrog(mul); else if (r < 0.75) { if (day > 0.5) zBird(mul); else zFrog(mul); }
        else if (r < 0.88) zGator(mul);
      } else if (zk === 'industrial') { if (r < 0.7) zClang(mul); else zSiren(mul * 0.6); }
      else if (zk === 'suburb') { if (day > 0.5 && r < 0.6) zBird(mul * 0.7); else if (r < 0.75) zCrowd(mul * 0.4); }
      else { // downtown
        if (r < 0.3) zSiren(mul); else if (r < 0.65) zCrowd(mul * (v ? 0.4 : 1)); else if (r < 0.8) sfxHonk({ pos: aroundPos(40, 90) });
        else if (day > 0.6 && !v) zBird(mul * 0.4);
      }
      if (nightW > 0.5 && zk !== 'city' && Math.random() < 0.15) zFrog(mul * 0.6);
    }
  }

  function updateSwim(dt, v) {
    var p = Game.state.player;
    var swim = false;
    if (!v && p && p.pos) swim = !!(p.swimming || p.inWater || inWaterAt(p.pos.x, p.pos.z));
    if (swim && !wasInWater && p.alive !== false) sfxSplash(true, 1);
    wasInWater = swim;
    if (!swim) { swimLast = null; swimDist = 0; return false; }
    if (swimLast) {
      var dx = p.pos.x - swimLast.x, dz = p.pos.z - swimLast.z, d = Math.sqrt(dx * dx + dz * dz);
      if (d < 3) {
        swimDist += d;
        if (swimDist > 1.7) { swimDist = 0; sfxSplash(false, 0.9); swimIdleT = 1.5; }
      }
      swimLast.x = p.pos.x; swimLast.z = p.pos.z;
    } else swimLast = { x: p.pos.x, z: p.pos.z };
    swimIdleT -= dt;
    if (swimIdleT <= 0) { swimIdleT = rnd(1.4, 2.6); sfxSplash(false, 0.3); } // treading water
    return true;
  }

  function updateSlowmo(dt) {
    var ts = fin(Game.state.timeScale, 1);
    var target = (ts < 0.999 && !(Game.state.paused)) ? Math.min(1, (1 - ts) / 0.75) : 0;
    slowAmt += (target - slowAmt) * Math.min(1, dt * 8);
    if (slowAmt < 0.01) slowAmt = target > 0 ? slowAmt : 0;
    slowDetune = -350 * slowAmt;
    var t = ctx.currentTime;
    if (slowLP) sT(slowLP.frequency, 20000 * Math.pow(900 / 20000, slowAmt), t, 0.05);
  }

  function updateContinuous(dt) {
    var st = Game.state, p = st.player, t = ctx.currentTime;
    var v = p && p.vehicle;
    if (v && v.dead) v = null;
    var spd = v ? Math.abs(fin(v.speed, 0)) : 0;

    // ---- engine (v4: per vehicle kind)
    var vk = vKind(v); lastVKind = vk;
    var pm = 1 - 0.18 * slowAmt; // slow-motion pitch-down
    var thr = (v && v.control) ? Math.abs(fin(v.control.throttle, 0)) : 0;
    if (v && (vk === 'car' || vk === 'convertible')) {
      var ep = ENGP[v.type] || ENGP._d;
      if (eng.prof !== ep) { eng.prof = ep; try { eng.o1.type = ep.w1; eng.o2.type = ep.w2; } catch (e) {} }
      var maxS = ep.ms;
      var r = Math.min(1.3, spd / maxS);
      var gearPos = r * ep.gears, gear = Math.floor(gearPos), frac = gearPos - gear;
      var rpm = Math.min(1, 0.25 + frac * 0.75);
      if (r < 0.05) rpm = 0.15 + 0.15 * thr;
      var base = (38 + rpm * 70 + gear * 4) * pm * ep.m;
      sT(eng.o1.frequency, base, t, 0.06);
      sT(eng.o2.frequency, base * ep.r, t, 0.06);
      sT(eng.f.frequency, (300 + rpm * 900) * ep.f, t, 0.08);
      sT(eng.g.gain, (0.10 + 0.08 * thr + 0.05 * r) * (vk === 'convertible' ? 1.15 : 1) * ep.g, t, 0.1);
      if (v.type === 'icecream' && v.driver === 'player' && !st.paused) { // music-box jingle while driving
        jingleT -= dt;
        if (jingleT <= 0) { jingleT = 7; var jsp = spatial(null, 0.5); if (jsp) sfxJingle(jsp.node, 12); }
      } else jingleT = Math.min(jingleT, 0.5);
    } else sT(eng.g.gain, 0, t, 0.1);
    if (bike) {
      if (v && vk === 'bike') {
        var rb = Math.min(1.3, spd / 50), gp = rb * 6, gb = Math.floor(gp), fb = gp - gb;
        var rpmB = Math.min(1, 0.2 + fb * 0.8);
        if (rb < 0.04) rpmB = 0.12 + 0.3 * thr;
        var atvM = v.type === 'atv' ? 0.62 : 1;
        var bb = (70 + rpmB * 190 + gb * 6) * pm * atvM;
        sT(bike.o1.frequency, bb, t, 0.04);
        sT(bike.o2.frequency, bb * 2.01, t, 0.04);
        sT(bike.lfo.frequency, bb * 0.5, t, 0.04);
        sT(bike.bp.frequency, (700 + rpmB * 1800) * (v.type === 'atv' ? 0.7 : 1), t, 0.06);
        sT(bike.g.gain, (0.08 + 0.09 * thr + 0.04 * rb) * (v.type === 'atv' ? 1.2 : 1), t, 0.08);
      } else sT(bike.g.gain, 0, t, 0.1);
    }
    if (boat) {
      if (v && vk === 'boat') {
        var rbo = Math.min(1.2, spd / 30);
        var jk = v.type === 'jetski' ? 1 : 0;
        var bo = (48 + rbo * 60 + thr * 18) * pm * (jk ? 1.7 : 1);
        sT(boat.o1.frequency, bo, t, 0.12);
        sT(boat.o2.frequency, bo * 2, t, 0.12);
        sT(boat.lfo.frequency, (9 + rbo * 22 + thr * 6) * (jk ? 1.8 : 1), t, 0.12);
        sT(boat.lp.frequency, (350 + rbo * 900 + thr * 300) * (jk ? 2 : 1), t, 0.12);
        sT(boat.g.gain, 0.09 + 0.08 * thr + 0.05 * rbo, t, 0.15);
        sT(boat.wl.frequency, 500 + rbo * 2500, t, 0.2);
        sT(boat.wg.gain, 0.04 + 0.3 * rbo, t, 0.2);
        slapT -= dt;
        if (slapT <= 0 && !st.paused) {
          slapT = (0.95 - 0.7 * Math.min(1, rbo)) * rnd(0.7, 1.3);
          sfxSlap(Math.min(1, rbo));
          if (rbo > 0.5 && Math.random() < 0.15) sfxSplash(false, 0.5 * rbo);
        }
      } else { sT(boat.g.gain, 0, t, 0.15); sT(boat.wg.gain, 0, t, 0.3); slapT = 0.3; }
    }

    // ---- v7: damaged-engine sputter (player car < 25% hp) + burning warning beep
    sputT -= dt;
    var vhp = (v && v.maxHp > 0) ? v.hp / v.maxHp : 1;
    if (v && vhp < 0.25 && vk !== 'boat' && !st.paused) {
      if (sputT <= 0) {
        sputT = rnd(0.25, 0.8); sputDip = rnd(0.07, 0.16);
        if (Math.random() < 0.6) noiseBurst(master || ctx.destination, 0.08, 'lowpass', 500, 120, 0.12, 0.004);
      }
    } else sputT = Math.min(sputT, 0.5);
    if (sputDip > 0) { sputDip -= dt; sT(eng.g.gain, 0.01, t, 0.015); if (bike) sT(bike.g.gain, 0.01, t, 0.015); }
    beepT -= dt;
    if (beepT <= 0 && !st.paused) {
      var bl = st.vehicles || [], bv = null, bd = 1e9, bi;
      for (bi = 0; bi < bl.length; bi++) {
        var q = bl[bi]; if (!q.burning || q.dead || !q.pos) continue;
        var pq = p && p.pos ? (q.pos.x - p.pos.x) * (q.pos.x - p.pos.x) + (q.pos.z - p.pos.z) * (q.pos.z - p.pos.z) : 0;
        if (pq < bd && pq < 45 * 45) { bd = pq; bv = q; }
      }
      if (bv) {
        var urg = 1 - Math.max(0, Math.min(1, bv.burnT / 9));
        beepT = 0.55 - 0.35 * urg;
        var sb = spatial(bv.pos, 1);
        if (sb) { toneAt(sb.node, 'square', 1500, ctx.currentTime, 0.09, 0.16); toneAt(sb.node, 'square', 1500, ctx.currentTime + 0.14, 0.09, 0.16); }
      } else beepT = 0.3;
    }

    // ---- player tire squeal
    var sq = 0;
    if (v && vk !== 'boat' && vk !== 'heli' && vk !== 'plane' && vk !== 'jet') {
      var c = v.control || {};
      var hb = (Game.input && Game.input.keys && Game.input.keys['Space'] && v.driver === 'player') ? 1 : 0;
      var turn = Math.abs(fin(c.steer, 0)) * Math.min(1, spd / 25);
      var brk = fin(c.brake, 0) * Math.min(1, spd / 20);
      sq = Math.max(hb * Math.min(1, spd / 10), turn > 0.6 ? (turn - 0.5) : 0, brk * 0.8);
      if (spd < 4) sq = 0;
      sT(squeal.f.frequency, 1400 + spd * 20, t, 0.1);
    }
    sT(squeal.g.gain, Math.min(0.22, sq * 0.22), t, 0.05);

    // ---- squeal for other vehicles (best 3 by audibility)
    var vs = st.vehicles || [], k, j;
    for (k = 0; k < 3; k++) { sqPool[k].score = 0; }
    for (k = 0; k < vs.length; k++) {
      var ov = vs[k];
      if (!ov || ov === v || ov.dead || !ov.pos) continue;
      var os = Math.abs(fin(ov.speed, 0));
      if (os < 6) continue;
      var ovk = vKind(ov); if (ovk === 'boat' || ovk === 'heli' || ovk === 'plane' || ovk === 'jet') continue;
      var oc = ov.control || {};
      var amt = Math.max(Math.abs(fin(oc.steer, 0)) * Math.min(1, os / 25) - 0.5, fin(oc.brake, 0) * 0.7 * Math.min(1, os / 20) - 0.15, 0);
      if (amt <= 0) continue;
      place(ov.pos);
      var score = amt * _vol;
      if (score < 0.02) continue;
      for (j = 0; j < 3; j++) {
        if (score > sqPool[j].score) {
          // shift lower entries down
          for (var m = 2; m > j; m--) { sqPool[m].score = sqPool[m - 1].score; sqPool[m].pan = sqPool[m - 1].pan; sqPool[m].vol = sqPool[m - 1].vol; }
          sqPool[j].score = score; sqPool[j].pan = _pan; sqPool[j].vol = _vol;
          break;
        }
      }
    }
    for (k = 0; k < 3; k++) {
      var sv = sqPool[k];
      sT(sv.g.gain, Math.min(0.14, sv.score * 0.5), t, 0.06);
      if (sv.p) sT(sv.p.pan, sv.pan, t, 0.06);
    }

    // ---- siren + police radio chatter
    var w = fin(p && p.wanted, 0);
    if (w > 0) {
      sirenPhase += dt;
      var cyc = (sirenPhase % 1.2) / 1.2;
      sT(siren.o.frequency, cyc < 0.5 ? 660 : 880, t, 0.02);
      var vol = 0.15, best = 9999;
      for (var i = 0; i < vs.length; i++) if (vs[i] && vs[i].isCop && !vs[i].dead && p.pos && vs[i].pos) {
        var dx = vs[i].pos.x - p.pos.x, dz = vs[i].pos.z - p.pos.z, d = Math.sqrt(dx * dx + dz * dz);
        if (d < best) best = d;
      }
      if (best < 9999) vol = 1 / (1 + best / 40);
      sT(siren.g.gain, 0.06 * Math.min(1, vol * 1.5 + 0.1) * Math.min(1, 0.4 + w * 0.2), t, 0.1);
      chatterT -= dt;
      if (chatterT <= 0) { chatterT = rnd(4, 9); sfxChatter(); }
    } else {
      sT(siren.g.gain, 0, t, 0.2);
      chatterT = Math.min(chatterT, 3);
    }

    // ---- helicopter rotor
    var hs = st.helis, hv = 0, hpan = 0;
    if (hs && hs.length && p && p.pos) {
      var hb2 = 9999, hp = null;
      for (var hi = 0; hi < hs.length; hi++) {
        var h = hs[hi]; if (!h || h.dead || h.isJet) continue;
        var hpos = h.pos || (h.mesh && h.mesh.position);
        if (!hpos) continue;
        var hx = hpos.x - p.pos.x, hz = hpos.z - p.pos.z, hd = Math.sqrt(hx * hx + hz * hz);
        if (hd < hb2) { hb2 = hd; hp = hpos; }
      }
      if (hp) { place(hp); hv = 0.55 / (1 + hb2 / 50); hpan = _pan; if (hb2 > 400) hv = 0; }
    }
    // v8.4: player-flown helicopter: rotor beat / pitch follow Vehicle's rotorSpeed (0..1) and lift demand
    var hrs = (v && vk === 'heli') ? Math.max(0, Math.min(1.2, fin(v.rotorSpeed, 1))) : -1;
    if (hrs >= 0) {
      hv = Math.max(hv, 0.75 * Math.min(1, hrs * 1.3)); hpan = 0;
      var lift = Math.abs(fin(v.climb, 0)) / 12;
      sT(heli.lfo.frequency, 4 + hrs * 9 + lift * 2.5, t, 0.1);
      sT(heli.o.frequency, 28 + hrs * 36 + lift * 8, t, 0.1);
      sT(heli.f.frequency, 220 + hrs * 240 + lift * 120, t, 0.1);
    } else { sT(heli.lfo.frequency, 11, t, 0.3); sT(heli.o.frequency, 62, t, 0.3); sT(heli.f.frequency, 320, t, 0.3); }
    sT(heli.g.gain, hv * (v ? 0.6 : 1), t, 0.2);
    if (heli.p) sT(heli.p.pan, hpan, t, 0.1);

    // ---- v8.6 fixed-wing: propeller / jet voices follow throttle + airspeed; police jets (st.helis entries with isJet) heard at distance
    var pgain = 0, jgain = 0, jpan2 = 0, jthr = 0, jsp2 = 0;
    if (v && vk === 'plane' && prop) {
      var prs = Math.max(0, Math.min(1.1, fin(v.rotorSpeed, 0)));
      sT(prop.o1.frequency, 34 + prs * 58, t, 0.1); sT(prop.o2.frequency, (34 + prs * 58) * 2.01, t, 0.1);
      sT(prop.lfo.frequency, 12 + prs * 38, t, 0.1); sT(prop.lp.frequency, 350 + prs * 900 + spd * 6, t, 0.1);
      pgain = 0.05 + 0.13 * prs;
      sT(prop.bp.frequency, 500 + spd * 14, t, 0.15); sT(prop.ng.gain, 0.01 + Math.min(1, spd / 50) * 0.1 * (0.5 + prs * 0.5), t, 0.2);
    } else if (prop) sT(prop.ng.gain, 0, t, 0.15);
    if (prop) sT(prop.g.gain, pgain, t, 0.12);
    if (jetv) {
      if (v && vk === 'jet') { jthr = Math.max(0, Math.min(1, fin(v.thr, 0))); jgain = 0.12 + 0.3 * jthr + 0.05 * Math.min(1, spd / 100); jsp2 = spd; }
      else if (hs && hs.length && p && p.pos) {
        var jb = 9999, jpos = null;
        for (var ji = 0; ji < hs.length; ji++) {
          var jh = hs[ji]; if (!jh || !jh.isJet || jh.dead || jh.alive === false) continue;
          var jq = jh.pos || (jh.mesh && jh.mesh.position); if (!jq) continue;
          var jdx = jq.x - p.pos.x, jdz = jq.z - p.pos.z, jd = Math.sqrt(jdx * jdx + jdz * jdz);
          if (jd < jb) { jb = jd; jpos = jq; }
        }
        if (jpos && jb < 500) { place(jpos); jgain = 0.55 / (1 + jb / 70); jpan2 = _pan; jthr = 0.8; jsp2 = 90; }
      }
      sT(jetv.g.gain, jgain * (v && vk === 'jet' ? 1 : 1), t, 0.15);
      sT(jetv.lp.frequency, 380 + jthr * 2300 + jsp2 * 4, t, 0.12);
      sT(jetv.w.frequency, 700 + jthr * 2000, t, 0.12); sT(jetv.wg.gain, 0.01 + 0.035 * jthr, t, 0.12);
      sT(jetv.r.frequency, 30 + jthr * 26, t, 0.12);
      sT(jetv.abg.gain, jthr > 0.85 ? (jthr - 0.85) * 3.2 : 0, t, 0.2);
      if (jetv.p) sT(jetv.p.pan, jpan2, t, 0.1);
    }

    // ---- ambient / weather / wind
    var tod = st.timeOfDay != null ? st.timeOfDay : 0.4;
    var day = Math.max(0.3, Math.sin(tod * Math.PI * 2 - Math.PI / 2) * 0.5 + 0.6);
    var open = (vk === 'convertible' || vk === 'bike' || vk === 'boat' || vk === 'heli');
    var cityMix = 0.25 + 0.75 * Math.min(1, zw.city + 0.55 * zw.suburb + 0.4 * zw.industrial);
    sT(amb.g.gain, (v ? (open ? 0.26 : 0.15) : 0.35) * day * cityMix, t, 0.5);
    sT(amb.g2.gain, (v ? (open ? 0.035 : 0.02) : 0.05) * day * cityMix, t, 0.5);
    if (zoneBeds) updateZones(dt, v, day);
    var rn = Math.max(0, Math.min(1, fin(st.weather && st.weather.rain, 0)));
    sT(rain.g.gain, rn * 0.5 * (v ? 0.55 : 1), t, 0.6);
    sT(rain.lp.frequency, v ? 2600 : 7000, t, 0.3);
    if (rn > 0.6 && !st.paused) {
      thunderCd -= dt;
      if (thunderCd <= 0 && Math.random() < dt * 0.05) { thunderCd = 18; sfxThunder(); }
    } else thunderCd = Math.max(thunderCd, 8);
    var wn = v ? Math.pow(Math.min(1.2, spd / 45), 1.6) : 0;
    if (vk === 'convertible') wn *= 1.9; else if (vk === 'bike') wn *= 2.3; else if (vk === 'boat') wn *= 1.4; else if (vk === 'plane' || vk === 'jet') wn *= 0.4;
    sT(wind.g.gain, Math.min(0.9, wn * 0.45), t, 0.3);
    sT(wind.f.frequency, 500 + spd * 28, t, 0.3);

    // ---- turn signal tick (if vehicle exposes a blinker state)
    var sig = v && (v.signal || v.blinker || v.indicator || v.turnSignal);
    if (sig) {
      blinkT -= dt;
      if (blinkT <= 0) { blinkT = 0.36; blinkOn = !blinkOn; sfxTick(blinkOn); }
    } else { blinkT = 0; blinkOn = false; }

    // ---- radio level: full in a vehicle, quiet + muffled on foot
    sT(radioGain.gain, musicMuted ? 0 : radioLevel(v, vk) * (1 - 0.3 * slowAmt), t, 0.35);
    sT(radioFilter.frequency, Math.max(320, (v ? 16000 : 520) * Math.pow(0.06, slowAmt)), t, 0.08);

    // ---- v4: swimming, phone, robbery, slow-mo
    var swimming = updateSwim(dt, v);
    var po = !!st.phoneOpen;
    if (lastPhone === null) lastPhone = po;
    else if (po !== lastPhone) { lastPhone = po; sfxPhone(po); }
    if (robDrone) {
      var ra = robActive();
      sT(robDrone.g.gain, ra ? 0.11 : 0, t, ra ? 0.8 : 0.5);
      if (ra && !st.paused) {
        robBeatT -= dt;
        if (robBeatT <= 0) { // heartbeat pulse
          robBeatT = 0.8;
          toneAt(sfxBus, 'sine', 62, t + 0.01, 0.14, 0.35, 40, 0.004);
          toneAt(sfxBus, 'sine', 58, t + 0.2, 0.16, 0.25, 38, 0.004);
        }
      } else robBeatT = 0;
    }
    updateSlowmo(dt);

    // ---- safety: stop flame loop if weapon no longer the flamer
    if (flameLoop) { var cw = Game.player && Game.player.weapon; if (!cw || cw.id !== 'flamer' || (p && p.alive === false)) stopFlame(); }

    // ---- footsteps
    if (p && p.pos && !v && !swimming) {
      if (lastStepPos) {
        var ddx = p.pos.x - lastStepPos.x, ddz = p.pos.z - lastStepPos.z;
        var dd = Math.sqrt(ddx * ddx + ddz * ddz);
        if (dd < 3 && (p.pos.y || 0) < 0.3) {
          stepDist += dd;
          var stride = (Game.input && Game.input.keys && (Game.input.keys['ShiftLeft'] || Game.input.keys['ShiftRight'])) ? 2.2 : 1.5;
          if (stepDist > stride) { stepDist = 0; if (ctx.currentTime - stepSynced > 1.2) sfxFootstep(); }
        } else stepDist = 0;
        lastStepPos.x = p.pos.x; lastStepPos.z = p.pos.z;
      } else lastStepPos = { x: p.pos.x, z: p.pos.z };
    } else lastStepPos = null;
  }

  // ---------- Radio instruments ----------
  function mNote(type, freq, t, dur, peak, cutoff, dest) {
    if (!(freq > 0) || !(dur > 0) || !(peak > 0)) return;
    var o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    if (!(cutoff > 0)) cutoff = 2000; // integration fix: caller may omit cutoff
    o.type = type; o.frequency.value = freq;
    if (slowDetune) try { o.detune.value = slowDetune; } catch (e) {}
    f.type = 'lowpass'; f.frequency.setValueAtTime(cutoff, t); f.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff * 0.25), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(dest || outDest || musicBus);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function mKick(t, peak, low) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(low || 40, t + 0.15);
    if (slowDetune) try { o.detune.value = slowDetune; } catch (e) {}
    g.gain.setValueAtTime(peak || 0.9, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g); g.connect(outDest || musicBus); o.start(t); o.stop(t + 0.3);
  }
  function mNoise(t, dur, type, freq, peak, q) {
    var s = noiseSrc(false), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = type; f.frequency.value = freq; if (q) f.Q.value = q;
    g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(outDest || musicBus); s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }

  // Station 0: SWARM FM synthwave 112bpm
  var CHORDS = [
    { r: 33, t: [57, 60, 64, 67] },  // Am7
    { r: 29, t: [57, 60, 65, 69] },  // Fmaj7
    { r: 36, t: [55, 60, 64, 67] },  // Cmaj7
    { r: 31, t: [55, 59, 62, 65] }   // G7
  ];
  var ARP = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 1, 2];
  function st0(s, t) {
    var bar = Math.floor(s / 16) % 4, i = s % 16, ch = CHORDS[bar];
    if (i % 4 === 0) mKick(t);
    if (i === 4 || i === 12) { mNoise(t, 0.16, 'bandpass', 1800, 0.45); mNote('triangle', 190, t, 0.1, 0.2); }
    if (i % 2 === 0) mNoise(t, 0.04, 'highpass', 7000, i % 4 === 2 ? 0.22 : 0.1);
    if (i === 15) mNoise(t, 0.08, 'highpass', 6000, 0.15);
    if (i % 2 === 0) {
      var oct = (i % 8 === 6) ? 12 : 0;
      mNote('sawtooth', mtof(ch.r + oct), t, STEP * 1.8, 0.32, 900);
    }
    var an = ch.t[ARP[i] % 4] + (i >= 8 && i % 4 === 3 ? 12 : 0);
    mNote('square', mtof(an), t, STEP * 1.6, 0.09, 2600);
    if (i === 0) for (var k = 0; k < 3; k++) mNote('triangle', mtof(ch.t[k]), t, STEP * 15, 0.07, 1400);
    if ((s >> 6) % 2 === 1 && (i === 0 || i === 6 || i === 10)) {
      mNote('sawtooth', mtof(ch.t[(i / 2) % 4 | 0] + 12), t, STEP * 3, 0.07, 3000);
    }
  }

  // Station 1: PALM BEACH HIP-HOP boom-bap 90bpm
  var HH_ROOT = [38, 34, 31, 33];
  var HH_CH = [[62, 65, 69, 72], [62, 65, 70, 74], [58, 62, 67, 70], [61, 64, 69, 73]];
  function st1(s, t0) {
    var bar = Math.floor(s / 16) % 4, i = s % 16, ch = HH_CH[bar], root = HH_ROOT[bar];
    var t = t0 + ((i & 1) ? STEP * 0.3 : 0); // swing
    if (i === 0 || i === 10 || (i === 7 && bar % 2 === 1)) mKick(t, 0.95, 38);
    if (i === 4 || i === 12) {
      mNoise(t, 0.2, 'bandpass', 1600, 0.5);
      mNote('triangle', 185, t, 0.12, 0.22, 2500);
      mNoise(t, 0.05, 'highpass', 5000, 0.15);
    }
    if (i % 2 === 0) mNoise(t, 0.035, 'highpass', 8500, i % 4 === 0 ? 0.1 : 0.2);
    if (i === 15 && bar % 2) mNoise(t, 0.03, 'highpass', 8500, 0.08);
    // sub bass
    if (i === 0) mNote('sine', mtof(root), t, STEP * 6, 0.55, 400);
    if (i === 7) mNote('sine', mtof(root), t, STEP * 2.5, 0.42, 400);
    if (i === 10) mNote('sine', mtof(root + (bar === 3 ? 7 : 0)), t, STEP * 4, 0.48, 400);
    // dusty sampled keys
    if (i === 0 || (i === 10 && bar % 2 === 0)) {
      for (var k = 0; k < 4; k++) {
        mNote('triangle', mtof(ch[k]), t, STEP * (i === 0 ? 5 : 3), 0.045, 1500);
        mNote('sine', mtof(ch[k] + 12), t + 0.005, STEP * 2, 0.02, 3000);
      }
    }
    // vinyl hiss and crackle, noise-chop "vocal" sample
    mNoise(t0, STEP * 1.05, 'bandpass', 6000, 0.012);
    if (Math.random() < 0.35) mNoise(t0 + Math.random() * STEP, 0.01, 'highpass', 2500, 0.1);
    if (i === 14 && bar % 2 === 1) {
      mNoise(t, 0.12, 'bandpass', 900, 0.14, 3);
      mNoise(t + 0.07, 0.1, 'bandpass', 1400, 0.12, 3);
    }
  }

  // Station 2: DISCO HEAT four-on-floor funk 120bpm
  var DS_ROOT = [45, 50, 43, 48];
  var DS_CH = [[57, 60, 64, 67], [57, 60, 65, 69], [55, 59, 62, 65], [55, 59, 64, 67]];
  var DS_BASS = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1];
  function st2(s, t) {
    var bar = Math.floor(s / 16) % 4, i = s % 16, ch = DS_CH[bar], root = DS_ROOT[bar];
    if (i % 4 === 0) mKick(t, 0.85, 45);
    if (i === 4 || i === 12) { mNoise(t, 0.13, 'bandpass', 1400, 0.4); mNoise(t + 0.012, 0.1, 'bandpass', 1900, 0.3); }
    if (i % 4 === 2) mNoise(t, 0.1, 'highpass', 7500, 0.2);
    else if (i % 2 === 1) mNoise(t, 0.03, 'highpass', 9000, 0.07);
    if (i % 2 === 1) mNoise(t, 0.025, 'bandpass', 3800, 0.05);
    if (DS_BASS[i]) {
      var oc = (i % 4 === 1 || i % 8 === 7) ? 12 : 0;
      mNote('sawtooth', mtof(root + oc), t, STEP * 0.85, 0.28, 2200);
      mNote('sine', mtof(root + oc), t, STEP * 0.9, 0.18, 600);
    }
    if (i % 4 === 2) for (var k = 1; k < 4; k++) mNote('square', mtof(ch[k] + 12), t, STEP * 1.3, 0.035, 3200);
    if (i === 0) for (var q = 0; q < 3; q++) mNote('sawtooth', mtof(ch[q]), t, STEP * 15, 0.03, 1200);
    if (bar >= 2 && (i === 0 || i === 6 || i === 10 || i === 14)) mNote('triangle', mtof(ch[(i / 2 | 0) % 4] + 24), t, STEP * 2.5, 0.07, 3500);
  }

  // Station 3: TALK 99 static, babble and beeping jingles
  function st3(s, t) {
    var bar = Math.floor(s / 16), i = s % 16;
    mNoise(t, STEP * 1.05, 'bandpass', 2800 + Math.random() * 1500, 0.03, 0.8);
    if (Math.random() < 0.15) mNoise(t + Math.random() * STEP, 0.012, 'highpass', 3000, 0.08);
    if (i === 0 && bar % 2 === 0 && Math.random() < 0.65) {
      var n = 5 + (Math.random() * 5 | 0), f0 = Math.random() < 0.5 ? rnd(95, 130) : rnd(170, 230), tt = t + 0.05;
      for (var k = 0; k < n; k++) {
        var len = rnd(0.09, 0.17);
        var o = ctx.createOscillator(), a = ctx.createBiquadFilter(), b = ctx.createBiquadFilter(), g = ctx.createGain();
        o.type = 'sawtooth'; o.frequency.setValueAtTime(f0 * rnd(0.9, 1.15), tt);
        o.frequency.linearRampToValueAtTime(f0 * rnd(0.85, 1.2), tt + len);
        a.type = 'bandpass'; a.frequency.value = rnd(400, 800); a.Q.value = 5;
        b.type = 'bandpass'; b.frequency.value = rnd(1000, 2200); b.Q.value = 6;
        g.gain.setValueAtTime(0.0001, tt);
        g.gain.linearRampToValueAtTime(0.14, tt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, tt + len);
        o.connect(a); o.connect(b); a.connect(g); b.connect(g); g.connect(outDest || musicBus);
        o.start(tt); o.stop(tt + len + 0.03);
        tt += len + rnd(0.02, 0.09);
      }
    }
    if (s % 128 === 0 || s % 128 === 64) {
      var notes = [72, 76, 79, 84, 79];
      for (var j = 0; j < notes.length; j++) {
        mNote('sine', mtof(notes[j]), t + j * STEP * 1.5, 0.16, 0.12, 5000);
        mNote('square', mtof(notes[j] + 12), t + j * STEP * 1.5, 0.08, 0.025, 6000);
      }
    }
  }

  // Station 4: SOLARA LATIN — reggaeton dembow 95bpm, clave, synth bass, plucks
  var LT_ROOT = [33, 29, 36, 31];                                   // Am F C G
  var LT_CH = [[69, 72, 76], [69, 72, 77], [67, 72, 76], [67, 71, 74]];
  var LT_PLUCK = [0, 1, 2, 1, 2, 0, 1, 2];
  function st4(s, t) {
    var bar = Math.floor(s / 16) % 4, i = s % 16, ch = LT_CH[bar], root = LT_ROOT[bar];
    var phrase = Math.floor(s / 64) % 4;
    // dembow: kick on every beat, snare on 3, 6, 11, 14
    if (i % 4 === 0) mKick(t, 0.95, 42);
    if (i === 3 || i === 6 || i === 11 || i === 14) {
      mNoise(t, 0.11, 'bandpass', 2100, 0.42, 1.2);
      mNote('triangle', 240, t, 0.06, 0.16, 2000);
    }
    // hats
    if (i % 2 === 0) mNoise(t, 0.03, 'highpass', 8000, i % 4 === 2 ? 0.14 : 0.07);
    if (i === 7 || i === 15) mNoise(t, 0.12, 'highpass', 7000, 0.07);
    // 3-2 clave across two bars
    var clave = (bar % 2 === 0) ? (i === 0 || i === 6 || i === 12) : (i === 4 || i === 8);
    if (clave) { mNote('sine', 2450, t, 0.05, 0.12, 6000); mNoise(t, 0.02, 'bandpass', 3000, 0.08, 6); }
    // synth bass (sine sub + filtered square), dembow-locked
    if (i === 0 || i === 3 || i === 6 || i === 8 || i === 11 || i === 14) {
      var bn = root + (i === 14 ? 7 : (i === 11 && bar % 2 ? 12 : 0));
      var len = (i === 0 || i === 8) ? STEP * 2.6 : STEP * 1.5;
      mNote('sine', mtof(bn + 12), t, len, 0.42, 500);
      mNote('square', mtof(bn + 12), t, len * 0.8, 0.06, 700);
    }
    // plucks on offbeat 16ths
    if (phrase > 0 && (i % 2 === 1)) {
      var pn = ch[LT_PLUCK[(i >> 1) % 8]] + ((i === 13 && bar === 3) ? 12 : 0);
      mNote('triangle', mtof(pn), t, STEP * 0.9, 0.085, 4200);
      mNote('square', mtof(pn + 12), t, STEP * 0.5, 0.018, 5000);
    }
    // soft pad on downbeat
    if (i === 0) for (var k = 0; k < 3; k++) mNote('sawtooth', mtof(ch[k] - 12), t, STEP * 15, 0.022, 1100);
    // vocal chop "hey" at phrase ends
    if (bar === 3 && i === 12 && Math.random() < 0.7) { mNoise(t, 0.14, 'bandpass', 850, 0.16, 4); mNoise(t + 0.03, 0.12, 'bandpass', 1750, 0.1, 5); }
    // riser before phrase change
    if (bar === 3 && i >= 12 && phrase === 3) mNoise(t, STEP, 'highpass', 3000 + (i - 12) * 1500, 0.04 + (i - 12) * 0.02);
  }

  var STATIONS = [
    { name: 'SWARM FM', bpm: 112, fn: st0 },
    { name: 'PALM BEACH HIP-HOP', bpm: 90, fn: st1 },
    { name: 'DISCO HEAT', bpm: 120, fn: st2 },
    { name: 'TALK 99', bpm: 80, fn: st3 },
    { name: 'SOLARA LATIN', bpm: 95, fn: st4 }
  ];

  function musicTick() {
    if (!ctx || ctx.state !== 'running') return;
    var now = ctx.currentTime;
    if (nextNoteTime < now - 0.5) nextNoteTime = now + 0.05; // resync after tab throttling
    var n = 0;
    while (nextNoteTime < now + 0.35 && n++ < 64) {
      if (!musicMuted && nextNoteTime >= now - 0.05) {
        outDest = sg[curStation] || musicBus;
        try { STATIONS[curStation].fn(step, nextNoteTime); } catch (e) {}
      }
      nextNoteTime += STEP; step++;
    }
  }
  function startMusic() {
    if (musicTimer) return;
    nextNoteTime = ctx.currentTime + 0.1; step = 0;
    musicTimer = setInterval(musicTick, 90);
  }
  function radioLevel(v, vk) {
    if (!v) return 0.14;
    vk = vk || vKind(v);
    return vk === 'convertible' ? 1.3 : vk === 'bike' ? 0.6 : vk === 'boat' ? 0.9 : 1;
  }
  function applyMute() {
    if (!ctx || !radioGain) return;
    var v = Game.state && Game.state.player && Game.state.player.vehicle;
    sT(radioGain.gain, musicMuted ? 0 : radioLevel(v), ctx.currentTime, 0.05);
  }
  function setStation(i) {
    var NS = STATIONS.length;
    i = ((Math.floor(fin(i, 0)) % NS) + NS) % NS;
    var old = curStation;
    curStation = i; STEP = 60 / STATIONS[i].bpm / 4;
    var st = Game.state;
    if (st) {
      if (!st.radio) st.radio = {};
      st.radio.station = i; st.radio.name = STATIONS[i].name;
    }
    if (ctx && sg.length && old !== i) {
      var t = ctx.currentTime;
      sT(sg[old].gain, 0, t, 0.06);
      sg[i].gain.cancelScheduledValues(t);
      sg[i].gain.setValueAtTime(0, t);
      sg[i].gain.linearRampToValueAtTime(1, t + 0.2);
      step = 0; nextNoteTime = t + 0.15;
      var sp = spatial(null, 0.3, true);
      if (sp) { noiseBurst(sp.node, 0.22, 'bandpass', 3000, 900, 0.22, 0.01); toneAt(sp.node, 'sine', 1400, t, 0.05, 0.04, null, 0.002); }
    }
    try { if (Game.emit) Game.emit('radioChanged', { station: i, name: STATIONS[i].name }); } catch (e) {}
    return i;
  }

  // ---------- Setup ----------
  function resumeCtx() {
    if (ctx && ctx.state === 'suspended' && !(Game.state && Game.state.paused)) try { ctx.resume(); } catch (e) {}
  }
  function ensureCtx() {
    if (ctx) { resumeCtx(); return; }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = 0.8;
      var comp = ctx.createDynamicsCompressor();
      // v4: master -> slow-motion lowpass -> compressor
      slowLP = ctx.createBiquadFilter(); slowLP.type = 'lowpass'; slowLP.frequency.value = 20000; slowLP.Q.value = 0.7;
      master.connect(slowLP); slowLP.connect(comp); comp.connect(ctx.destination);
      sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);
      ambBus = ctx.createGain(); ambBus.gain.value = 0.25; ambBus.connect(master);
      ambFx = ctx.createGain(); ambFx.gain.value = 0.55; ambFx.connect(master);
      // radio chain: station gains -> musicBus -> lowpass -> radioGain -> master
      musicBus = ctx.createGain(); musicBus.gain.value = 0.35;
      radioFilter = ctx.createBiquadFilter(); radioFilter.type = 'lowpass'; radioFilter.frequency.value = 520; radioFilter.Q.value = 0.5;
      radioGain = ctx.createGain(); radioGain.gain.value = 0;
      musicBus.connect(radioFilter); radioFilter.connect(radioGain); radioGain.connect(master);
      for (var i = 0; i < STATIONS.length; i++) {
        var g = ctx.createGain(); g.gain.value = i === curStation ? 1 : 0; g.connect(musicBus); sg.push(g);
      }
      noiseBuf = makeNoise();
      buildEngine(); buildSqueal(); buildSiren(); buildAmbient(); buildHeli();
      // v4 continuous layers; each optional so a failure never kills core audio
      try { buildBike(); } catch (e1) { bike = null; }
      try { buildProp(); } catch (e1b) { prop = null; }
      try { buildJet(); } catch (e1c) { jetv = null; }
      try { buildBoat(); } catch (e2) { boat = null; }
      try { buildZones(); } catch (e3) { zoneBeds = null; }
      try { buildRobbery(); } catch (e4) { robDrone = null; }
      lastPhone = !!(Game.state && Game.state.phoneOpen);
      var st = Game.state;
      lastMoney = st && st.player ? st.player.money : null;
      lastWanted = fin(st && st.player && st.player.wanted, 0);
      STEP = 60 / STATIONS[curStation].bpm / 4;
      startMusic();
    } catch (e) {
      ctx = null;
    }
  }

  function safe(fn) {
    return function (e) { try { fn(e); } catch (err) { /* never throw */ } };
  }

  var api = {
    ctx: null,
    muted: false,
    toggleMusic: function () { musicMuted = !musicMuted; api.muted = musicMuted; applyMute(); return musicMuted; },
    setMusicMuted: function (m) { musicMuted = !!m; api.muted = musicMuted; applyMute(); },
    nextStation: function () { try { return setStation(curStation + 1); } catch (e) { return curStation; } },
    setStation: function (i) { try { return setStation(i); } catch (e) { return curStation; } },
    getStation: function () { return { station: curStation, name: STATIONS[curStation].name }; },
    playShot: function (pos, weapon) { if (ctx) try { sfxShoot({ pos: pos, weapon: weapon }); } catch (e) {} },
    playExplosion: function (pos) { if (ctx) try { sfxExplosion({ pos: pos }); } catch (e) {} },
    playCrash: function (pos, speed) { if (ctx) try { sfxCrash({ vehicle: { pos: pos }, speed: speed }); } catch (e) {} },
    // v4
    stationCount: function () { return STATIONS.length; },
    playDialogue: function (speaker, text) { if (ctx) try { sfxBabble({ speaker: speaker, text: text }); } catch (e) {} },
    playDing: function () { if (ctx) try { sfxDing(); } catch (e) {} },
    playRegister: function (pos) { if (ctx) try { sfxRegister({ pos: pos }); } catch (e) {} },
    playAlarm: function (pos) { if (ctx) try { sfxAlarm(pos); } catch (e) {} },
    playSplash: function (big) { if (ctx) try { sfxSplash(!!big, 1); } catch (e) {} },
    getZone: function () { return zTarget; }
  };

  var mod = {
    init: function (game) {
      G = game || Game;
      var on = G.on ? G.on.bind(G) : function () {};
      if (Game.state) Game.state.radio = { station: 0, name: STATIONS[0].name };
      on('start', safe(function () { ensureCtx(); api.ctx = ctx; }));
      on('shoot', safe(sfxShoot));
      on('weaponSfx', safe(sfxWeapon));
      on('footstep', safe(function (e) { if (!ctx) return; stepSynced = ctx.currentTime; sfxFootstep(e && e.run); }));
      on('hit', safe(sfxHit));
      on('vehicleCrash', safe(sfxCrash));
      on('explosion', safe(sfxExplosion));
      on('vehicleBurning', safe(function (e) { if (!ctx) return; var v = e && e.vehicle, sp = v && spatial(v.pos, 2); if (sp) { noiseBurst(sp.node, 0.7, 'bandpass', 600, 1800, 0.35, 0.02); thump(sp.node, 120, 50, 0.4, 0.5, 'sine'); } }));
      on('glassBreak', safe(sfxGlass));
      on('honk', safe(sfxHonk));
      on('vehicleEntered', safe(sfxDoor));
      on('vehicleExited', safe(sfxDoor));
      on('moneyChanged', safe(function (e) {
        if (!ctx || !Game.state.running) return;
        var m = fin(e && e.money, fin(Game.state.player && Game.state.player.money, 0));
        var up = lastMoney == null || m >= lastMoney;
        lastMoney = m;
        sfxCash(up);
      }));
      on('pedKilled', safe(sfxScream));
      on('playerDied', safe(function () { stingDied(); }));
      on('busted', safe(stingBusted));
      on('missionComplete', safe(stingMission));
      on('wantedChanged', safe(function (e) {
        // store alarm bell when a robbery escalates to a wanted level
        if (ctx && robActive() && fin(e && e.level, 0) > 0 && lastWanted === 0) sfxAlarm(robPos());
        stingWanted(e);
      }));
      // ---- v4 events
      on('storyDialogue', safe(sfxBabble));
      on('missionFailed', safe(stingFailed));
      on('cash', safe(sfxRegister));
      on('characterSwitched', safe(sfxSwitch));
      on('gameSaved', safe(sfxSaved));
      on('socialPost', safe(function () { if (Game.state && Game.state.running) sfxDing(); }));
      on('storeAlarm', safe(function (e) { sfxAlarm((e && e.pos) || robPos()); }));
      on('robberyAlarm', safe(function (e) { sfxAlarm((e && e.pos) || robPos()); }));
      on('pause', safe(function (e) {
        if (!ctx) return;
        var paused = e && e.paused !== undefined ? !!e.paused : !!(Game.state && Game.state.paused);
        if (paused) ctx.suspend(); else ctx.resume();
      }));
      window.addEventListener('keydown', function (e) {
        if (e.repeat) return;
        try {
          if (e.code === 'KeyM') api.toggleMusic();
          else if (e.code === 'KeyN') api.nextStation();
        } catch (x) {}
      });
      // Resume on any gesture in case context was suspended
      window.addEventListener('click', resumeCtx);
      window.addEventListener('keydown', resumeCtx);
    },
    update: function (dt, game) {
      if (!ctx) return;
      try {
        G = game || G || Game;
        if (!G.state || !G.state.running) return;
        updateCam();
        updateContinuous(dt);
      } catch (e) { /* never throw */ }
    }
  };

  Game.modules = Game.modules || {};
  Game.modules.audio = mod;
  Game.audio = api;
})();
