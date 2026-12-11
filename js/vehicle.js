/* vehicle.js v4 "Solara" - adds motorbike (lean, wheelie, visible rider, fall-off), boat (floats on Game.world.waterLevel,
   bobbing / planing / wake, rudder steering, grounds on land) and open-top convertible. Land vehicles that drive into deep
   water sink (~4 s) and eject the player to swim. Standard-material paint with a shared canvas CubeTexture env map, chrome
   trims, visible interiors, lathe tyres + alloy rims, one shared point-sprite system for all lamp glows, distance LOD
   (hood + wheels folded into body/trim draw ranges far away) to keep draw calls low.
   (v3:) extruded side-profile car bodies (bevelled), tinted glass cabin, turn signals; arcade physics, damage deformation, pooled fx.
   (v8.4:) +taxi bus pickup limo ambulance supercar monster atv jetski icecream (+ optional player helicopter) sharing the same template machinery.
   Registers Game.vehicle + Game.modules.vehicle. API of v1 preserved (spawn/tryEnter/exit/damage/explode/types/specs) + isBoat/isBike. */
(function () {
  'use strict';
  var Game = window.Game = window.Game || { modules: {}, state: {} };
  Game.modules = Game.modules || {};
  Game.state = Game.state || {};
  if (!Game.state.vehicles) Game.state.vehicles = [];

  var sin = Math.sin, cos = Math.cos, abs = Math.abs, min = Math.min, max = Math.max, PI = Math.PI;
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function emit(e, d) { if (Game.emit) { try { Game.emit(e, d); } catch (err) { console.error(err); } } }

  // ---------- type specs ----------
  // L length(z), W width(x), bh body height, ch cabin height, clear ground clearance, wr wheel radius
  var SPECS = {
    sedan:  { L: 4.4, W: 1.9,  bh: 0.7,  ch: 0.55, clear: 0.35, wr: 0.36, cabZ: -0.1,  cabL: 2.2, maxSpeed: 38, accel: 14, hp: 260, grip: 8,   mass: 1.0, steer: 0.55 },
    sports: { L: 4.4, W: 1.95, bh: 0.5,  ch: 0.4,  clear: 0.28, wr: 0.34, cabZ: -0.3,  cabL: 1.9, maxSpeed: 52, accel: 22, hp: 200, grip: 9.5, mass: 0.9, steer: 0.6 },
    suv:    { L: 4.7, W: 2.0,  bh: 0.9,  ch: 0.7,  clear: 0.45, wr: 0.42, cabZ: -0.2,  cabL: 2.8, maxSpeed: 34, accel: 12, hp: 380, grip: 7,   mass: 1.4, steer: 0.5 },
    truck:  { L: 6.2, W: 2.3,  bh: 0.6,  ch: 1.0,  clear: 0.6,  wr: 0.5,  cabZ: 1.85,  cabL: 1.8, maxSpeed: 28, accel: 8,  hp: 560, grip: 6,   mass: 2.4, steer: 0.45 },
    police: { L: 4.5, W: 1.92, bh: 0.7,  ch: 0.55, clear: 0.35, wr: 0.36, cabZ: -0.1,  cabL: 2.2, maxSpeed: 44, accel: 17, hp: 320, grip: 8.5, mass: 1.1, steer: 0.56 },
    muscle: { L: 4.9, W: 1.95, bh: 0.62, ch: 0.42, clear: 0.3,  wr: 0.38, cabZ: -0.35, cabL: 2.0, maxSpeed: 50, accel: 21, hp: 280, grip: 7.2, mass: 1.3, steer: 0.55 },
    van:    { L: 5.2, W: 2.0,  bh: 1.0,  ch: 0.75, clear: 0.4,  wr: 0.4,  cabZ: -0.6,  cabL: 3.8, maxSpeed: 32, accel: 10, hp: 360, grip: 6.5, mass: 1.8, steer: 0.48 },
    convertible: { L: 4.45, W: 1.92, bh: 0.55, ch: 0, clear: 0.3, wr: 0.35, cabZ: -0.3, cabL: 2.0, maxSpeed: 48, accel: 19, hp: 220, grip: 8.8, mass: 1.0, steer: 0.58 },
    motorbike: { L: 2.15, W: 0.8, bh: 0.5, ch: 0, clear: 0.3, wr: 0.32, cabZ: 0, cabL: 0, maxSpeed: 56, accel: 24, hp: 120, grip: 9.5, mass: 0.35, steer: 0.75, bike: true },
    boat:   { L: 6.2, W: 2.4,  bh: 0.8,  ch: 0.5,  clear: 0,    wr: 0.3,  cabZ: 0,     cabL: 0,   maxSpeed: 40, accel: 12, hp: 320, grip: 1.6, mass: 1.6, steer: 1.0, boat: true },
    // ---- v8.4 new types (colors = per-type paint palette; kind = engine / role hint for Audio and other modules)
    taxi:      { L: 4.5, W: 1.92, bh: 0.7,  ch: 0.55, clear: 0.35, wr: 0.36, cabZ: -0.1, cabL: 2.2, maxSpeed: 40, accel: 15, hp: 270, grip: 8.2, mass: 1.05, steer: 0.56, colors: [0xf4c20d, 0xf1c40f, 0xf7b500], kind: 'taxi' },
    bus:       { L: 9.6, W: 2.5,  bh: 1.1,  ch: 1.5,  clear: 0.5,  wr: 0.55, cabZ: 0,    cabL: 8,   maxSpeed: 26, accel: 6,  hp: 900, grip: 5,   mass: 4.0,  steer: 0.36, colors: [0x2980b9, 0xc0392b, 0xecf0f1, 0x27ae60, 0xe67e22], kind: 'bus' },
    pickup:    { L: 5.4, W: 2.0,  bh: 0.75, ch: 0.8,  clear: 0.42, wr: 0.42, cabZ: 0.7,  cabL: 2,   maxSpeed: 37, accel: 13, hp: 420, grip: 6.8, mass: 1.5,  steer: 0.5,  colors: [0x2c3e50, 0xc0392b, 0xe67e22, 0x7f8c8d, 0x27ae60, 0xecf0f1, 0x1b5e8a], kind: 'pickup' },
    limo:      { L: 7.0, W: 2.0,  bh: 0.7,  ch: 0.5,  clear: 0.33, wr: 0.36, cabZ: -0.6, cabL: 4.7, maxSpeed: 36, accel: 11, hp: 300, grip: 7,   mass: 1.6,  steer: 0.42, colors: [0x111418, 0x111418, 0xf4f4f4, 0x34495e, 0x4a1f2b], kind: 'limo' },
    ambulance: { L: 5.6, W: 2.1,  bh: 1.0,  ch: 0.9,  clear: 0.42, wr: 0.4,  cabZ: -0.9, cabL: 4.2, maxSpeed: 40, accel: 14, hp: 480, grip: 6.8, mass: 2.0,  steer: 0.48, colors: [0xf4f4f4, 0xf4f4f4, 0xfaf3d8], kind: 'ambulance' },
    supercar:  { L: 4.5, W: 2.02, bh: 0.4,  ch: 0.37, clear: 0.22, wr: 0.34, cabZ: -0.3, cabL: 1.9, maxSpeed: 66, accel: 30, hp: 220, grip: 11,  mass: 0.85, steer: 0.62, colors: [0xe8420d, 0xf1c40f, 0x0a84ff, 0x9b59b6, 0x2ecc71, 0xf4f4f4, 0x111418, 0xd62d52], kind: 'supercar' },
    monster:   { L: 5.4, W: 3.0,  bh: 0.95, ch: 0.95, clear: 1.05, wr: 0.95, cabZ: 0.4,  cabL: 2.5, maxSpeed: 30, accel: 14, hp: 950, grip: 6,   mass: 4.5,  steer: 0.5,  colors: [0x27ae60, 0xc0392b, 0x2980b9, 0xf39c12, 0x8e44ad, 0x111418], kind: 'monster' },
    atv:       { L: 2.3, W: 1.3,  bh: 0.5,  ch: 0,    clear: 0.32, wr: 0.38, cabZ: 0,    cabL: 0,   maxSpeed: 34, accel: 17, hp: 140, grip: 8,   mass: 0.6,  steer: 0.75, atv: true, colors: [0xc0392b, 0xf1c40f, 0x27ae60, 0x2980b9, 0xe67e22, 0x4b5320], kind: 'atv' },
    jetski:    { L: 3.0, W: 1.25, bh: 0.6,  ch: 0,    clear: 0,    wr: 0.3,  cabZ: 0,    cabL: 0,   maxSpeed: 48, accel: 22, hp: 150, grip: 2.4, mass: 0.5,  steer: 1.5,  boat: true, jetski: true, colors: [0xe84393, 0x1abc9c, 0xf1c40f, 0x2980b9, 0xe74c3c, 0xf39c12], kind: 'jetski' },
    helicopter: { L: 9.0, W: 2.3, bh: 1.2, ch: 0, clear: 0.15, wr: 0.3, cabZ: 0, cabL: 3, maxSpeed: 52, accel: 14, hp: 450, grip: 4, mass: 2.2, steer: 1.4, heli: true, colors: [0xf4f4f4, 0xc0392b, 0x2980b9, 0xf1c40f, 0x111418, 0x27ae60], kind: 'heli' },
    icecream:  { L: 5.0, W: 2.0,  bh: 1.0,  ch: 0.75, clear: 0.4,  wr: 0.4,  cabZ: -0.6, cabL: 3.6, maxSpeed: 30, accel: 10, hp: 340, grip: 6.5, mass: 1.7,  steer: 0.48, colors: [0xf7a8c4, 0xfdfdfd, 0x7fe0d0, 0xf9e79f, 0xa8d8f0], kind: 'icecream' },
    // ---- v8.6 fixed-wing aircraft (air: true). vStall = stall speed (m/s); span = wing span (model / shadow); brakeD = wheel-brake decel on the ground
    plane:     { L: 8.4, W: 3.0,  bh: 1.2,  ch: 0,    clear: 0.3,  wr: 0.32, cabZ: 0,    cabL: 2.6, maxSpeed: 58,  accel: 7,  hp: 320, grip: 4, mass: 2.0, steer: 1.0, air: true, plane: true, vStall: 20, span: 11, brakeD: 13, colors: [0xf4f4f4, 0xc0392b, 0x2980b9, 0xf1c40f, 0x27ae60, 0xe67e22], kind: 'plane' },
    jet:       { L: 12.6, W: 3.6, bh: 1.4,  ch: 0,    clear: 0.3,  wr: 0.36, cabZ: 0,    cabL: 3.2, maxSpeed: 130, accel: 16, hp: 520, grip: 4, mass: 3.4, steer: 1.0, air: true, jet: true, vStall: 40, span: 11, brakeD: 24, colors: [0x8d96a0, 0x4b5320, 0x2f3a4f, 0xbfc5cc, 0x1d2a44], kind: 'jet' }
  };
  var COLORS = [0xc0392b, 0x2980b9, 0x27ae60, 0xf1c40f, 0xe67e22, 0x8e44ad, 0x1abc9c, 0xecf0f1, 0x2c3e50, 0x7f8c8d, 0xe84393, 0x16a085, 0x34495e, 0x111418, 0x9b1c1c];
  var PASTEL = [0xf7a8c4, 0x7fe0d0, 0xa8d8f0, 0xf9e79f, 0xd7b8f3, 0xfdfdfd, 0xffb38a, 0xff7eb6, 0x5fd3e8];
  var BOATC = [0x1b2a5c, 0xc0392b, 0x16a085, 0x111418, 0xe84393, 0x2980b9, 0xf39c12];
  var CARGO = [0xbdc3c7, 0x95a5a6, 0xd35400, 0x2c3e50, 0xeeeeee];

  // Profiles. body rows: [z, yBottom, yTop, halfWidthFraction]; cab rows: [z, yBelt, yRoof, halfWidthFracBottom, halfWidthFracTop]
  // hy/ty head/tail lamp height, by/bhh bumper centre/height.
  var PROF = {
    sedan: {
      body: [[-2.2, .50, .88, .92], [-2.05, .40, 1.0, .98], [-1.6, .36, 1.05, 1], [0.9, .36, 1.05, 1], [1.7, .38, .98, .99], [2.2, .46, .80, .93]],
      cab: [[-1.6, 1.0, 1.07, .88, .80], [-0.95, 1.0, 1.60, .88, .74], [0.35, 1.0, 1.60, .88, .74], [1.15, 1.0, 1.06, .88, .80]],
      hood: [1.15, 2.2], by: .47, bhh: .22, hy: .68, ty: .74
    },
    police: {
      body: [[-2.25, .50, .88, .92], [-2.1, .40, 1.0, .98], [-1.65, .36, 1.05, 1], [0.95, .36, 1.05, 1], [1.75, .38, .98, .99], [2.25, .46, .80, .93]],
      cab: [[-1.65, 1.0, 1.07, .88, .80], [-1.0, 1.0, 1.60, .88, .74], [0.4, 1.0, 1.60, .88, .74], [1.2, 1.0, 1.06, .88, .80]],
      hood: [1.2, 2.25], by: .47, bhh: .22, hy: .68, ty: .74
    },
    sports: {
      body: [[-2.2, .40, .72, .92], [-2.0, .30, .80, .98], [-1.2, .28, .80, 1], [0.6, .28, .80, 1], [1.5, .28, .68, .99], [2.2, .36, .52, .92]],
      cab: [[-1.4, .76, .83, .86, .78], [-0.5, .76, 1.18, .86, .70], [0.1, .76, 1.18, .86, .70], [0.95, .76, .80, .86, .78]],
      hood: [0.95, 2.2], by: .38, bhh: .16, hy: .50, ty: .62, stripeY: .6, stripes: true, wing: true, spokes: 5
    },
    suv: {
      body: [[-2.35, .55, 1.20, .94], [-2.2, .48, 1.36, .99], [-1.9, .45, 1.36, 1], [1.2, .45, 1.36, 1], [1.95, .46, 1.22, .99], [2.35, .52, 1.05, .94]],
      cab: [[-2.15, 1.30, 1.38, .9, .86], [-1.95, 1.30, 2.05, .9, .84], [0.55, 1.30, 2.05, .9, .84], [1.25, 1.30, 1.36, .9, .84]],
      hood: [1.25, 2.35], by: .6, bhh: .26, hy: .98, ty: 1.0, cladding: true, rails: true, cabF: .88
    },
    van: {
      body: [[-2.6, .50, 1.30, .94], [-2.45, .45, 1.45, .99], [-2.0, .40, 1.45, 1], [1.2, .40, 1.45, 1], [2.0, .42, 1.05, .99], [2.6, .50, .90, .93]],
      cab: [[-2.5, 1.38, 2.25, .92, .88], [-2.35, 1.38, 2.25, .92, .88], [0.55, 1.38, 2.25, .92, .88], [1.35, 1.38, 1.50, .92, .86]],
      hood: [1.35, 2.6], by: .56, bhh: .26, hy: .82, ty: .98, cladding: true, glassMinZ: -0.9, noC: true, vent: true, cabF: .92
    },
    muscle: {
      body: [[-2.45, .42, .90, .93], [-2.3, .34, 1.0, .99], [-1.7, .30, 1.02, 1], [0.7, .30, 1.02, 1], [1.8, .32, 1.0, .99], [2.45, .40, .88, .93]],
      cab: [[-1.55, .96, 1.0, .88, .80], [-0.95, .96, 1.40, .88, .74], [0.05, .96, 1.40, .88, .74], [0.7, .96, 1.0, .88, .80]],
      hood: [0.7, 2.45], by: .42, bhh: .2, hy: .66, ty: .72, stripeY: .8, stripes: true, scoop: true, spokes: 5
    },
    truck: {
      body: [[-3.1, .70, 1.15, .9], [-2.95, .62, 1.22, .96], [2.4, .62, 1.22, .96], [3.1, .66, 1.0, .9]],
      cab: [[0.95, 1.16, 2.2, .9, .86], [2.25, 1.16, 2.2, .9, .86], [2.8, 1.16, 1.62, .9, .86]],
      hood: [2.8, 3.1], by: .75, bhh: .28, hy: .9, ty: 1.0, cargo: true, noC: true, noB: true, stacks: true, cabF: .9, sill: .32, glassMinZ: 1.25
    },
    // open-top: body profile dips into a cockpit tub (tubY) between tub[0]..tub[1]; doors are separate panels
    convertible: {
      body: [[-2.22, .42, .80, .92], [-2.05, .32, .88, .98], [-1.12, .30, .88, 1], [-1.06, .30, .56, 1], [0.86, .30, .56, 1], [0.92, .30, .86, 1], [1.6, .30, .78, .99], [2.22, .38, .58, .92]],
      cab: [[-1.35, .84, .88, .9, .88], [-1.05, .84, .88, .9, .88], [0.3, .84, 1.26, .9, .86], [0.92, .84, .86, .9, .86]],
      hood: [0.92, 2.22], by: .40, bhh: .18, hy: .58, ty: .66, open: true, tubY: .56, tub: [-1.08, 0.9], noB: true, noC: true, spokes: 6,
      intCol: [0.86, 0.79, 0.66]
    }
  };
  PROF.sports.intCol = [0.32, 0.05, 0.05];
  // ---- v8.4 profiles. Extra flags: fourDoor, sign (taxi roof light), checker, lightbar (red/blue roof lamps), band [yLo,yHi,tone] side livery,
  // bed [z0,z1,floorY] open load bed, axles [zFront,zRear], dualRear, tw tyre width, noRear (no rear bench), aero, exX/exR exhaust, wingY, seats (bus rows)
  PROF.taxi = Object.assign({}, PROF.sedan, { sign: true, checker: true, fourDoor: true });
  PROF.limo = {
    body: [[-3.5, .50, .88, .92], [-3.35, .40, 1.0, .98], [-2.9, .36, 1.05, 1], [1.6, .36, 1.05, 1], [2.8, .38, .98, .99], [3.5, .46, .80, .93]],
    cab: [[-2.9, 1.0, 1.05, .88, .80], [-2.35, 1.0, 1.52, .88, .76], [0.95, 1.0, 1.52, .88, .76], [1.85, 1.0, 1.04, .88, .80]],
    hood: [1.85, 3.5], by: .47, bhh: .22, hy: .68, ty: .74, fourDoor: true, extraSeams: [-1.2, -2.1], longSeats: [-1.9, -0.9, 0.0], chrome: true, bar: true
  };
  PROF.pickup = {
    body: [[-2.7, .50, 1.0, .93], [-2.6, .45, 1.06, .98], [-2.5, .45, 1.06, 1], [-2.4, .45, .80, 1], [-0.45, .45, .80, 1], [-0.35, .45, 1.12, 1], [1.7, .45, 1.14, 1], [2.2, .46, 1.04, .99], [2.7, .50, .92, .93]],
    cab: [[-0.4, 1.12, 1.18, .88, .82], [0.1, 1.12, 1.95, .88, .76], [1.0, 1.12, 1.95, .88, .76], [1.7, 1.12, 1.16, .88, .82]],
    hood: [1.7, 2.7], by: .55, bhh: .26, hy: .82, ty: .9, bed: [-2.42, -0.43, 0.8], noRear: true, rollbar: true, cladding: true, spokes: 6, exX: 0.62
  };
  PROF.ambulance = {
    body: [[-2.8, .50, 1.3, .94], [-2.65, .45, 1.45, .99], [-2.2, .40, 1.45, 1], [1.4, .40, 1.45, 1], [2.2, .42, 1.05, .99], [2.8, .50, .90, .93]],
    cab: [[-2.7, 1.38, 2.35, .92, .88], [-2.55, 1.38, 2.45, .92, .88], [0.75, 1.38, 2.45, .92, .88], [1.55, 1.38, 1.55, .92, .86]],
    hood: [1.55, 2.8], by: .56, bhh: .26, hy: .82, ty: .98, glassMinZ: 0.1, noC: true, cabF: .92, lightbar: true, lbZ: 0.35, amb: true, band: [0.8, 1.02, 9]
  };
  PROF.icecream = {
    body: [[-2.5, .50, 1.3, .94], [-2.35, .45, 1.45, .99], [-1.9, .40, 1.45, 1], [1.1, .40, 1.45, 1], [1.8, .42, 1.05, .99], [2.5, .50, .90, .93]],
    cab: [[-2.4, 1.38, 2.35, .92, .88], [-2.25, 1.38, 2.35, .92, .88], [0.5, 1.38, 2.35, .92, .88], [1.2, 1.38, 1.5, .92, .86]],
    hood: [1.2, 2.5], by: .56, bhh: .26, hy: .82, ty: .98, glassMinZ: 0.0, noC: true, cabF: .92, cone: true, band: [0.78, 1.05, 2], sweet: true
  };
  PROF.supercar = {
    body: [[-2.25, .34, .60, .93], [-2.05, .26, .68, .99], [-1.0, .24, .70, 1], [0.5, .24, .68, 1], [1.4, .24, .52, .99], [2.25, .30, .38, .90]],
    cab: [[-1.3, .68, .74, .88, .80], [-0.55, .68, 1.06, .86, .66], [0.15, .68, 1.06, .86, .66], [0.95, .68, .70, .88, .80]],
    hood: [0.95, 2.25], by: .30, bhh: .13, hy: .42, ty: .54, stripes: true, stripeY: .5, wing: true, wingY: .74, spokes: 5, noRear: true, aero: true, exX: 0.2, bar: true, intCol: [0.55, 0.08, 0.06]
  };
  PROF.monster = {
    body: [[-2.7, 1.05, 1.85, .93], [-2.5, 1.0, 1.95, .98], [-0.3, 1.0, 1.95, 1], [1.6, 1.0, 1.95, 1], [2.2, 1.0, 1.8, .99], [2.7, 1.05, 1.65, .93]],
    cab: [[-0.9, 1.95, 2.0, .88, .82], [-0.4, 1.95, 2.9, .88, .76], [0.8, 1.95, 2.9, .88, .76], [1.6, 1.95, 2.0, .88, .82]],
    hood: [1.6, 2.7], by: .85, bhh: .3, hy: 1.5, ty: 1.5, band: [1.0, 1.28, 10], tw: 0.78, spokes: 8, noRear: true, noB: true, scoop: true, scoopZ: 0.6, bigBumper: true, monster: true, stacks2: true, rails: true
  };
  PROF.bus = {
    body: [[-4.8, .55, 1.5, .95], [-4.65, .50, 1.6, .99], [-4.2, .45, 1.6, 1], [4.0, .45, 1.6, 1], [4.55, .48, 1.5, .99], [4.8, .52, 1.3, .95]],
    cab: [[-4.7, 1.6, 2.95, .96, .92], [-4.55, 1.6, 3.1, .96, .92], [4.1, 1.6, 3.1, .96, .92], [4.65, 1.6, 2.9, .96, .92]],
    hood: [4.0, 4.8], by: .62, bhh: .32, hy: 1.0, ty: 1.1, band: [0.95, 1.2, 2], noC: true, noB: true, cabF: .97, axles: [3.35, -2.7], dualRear: true, tw: 0.36, pillars: [-3.4, -2.0, -0.6, 0.8, 2.2, 3.5], seats: [-3.6, -2.6, -1.6, -0.6, 0.4, 1.4, 2.4], busSign: true, roofUnits: [[-2.2, 1.6, 1.0], [0.4, 1.0, 1.0]], bigBumper: true
  };
  PROF.sedan.fourDoor = true; PROF.police.fourDoor = true; PROF.suv.fourDoor = true; PROF.truck.noRear = true; PROF.sports.noRear = true;

  // ---------- shared textures / materials ----------
  function makeCanvas(w, h) { return (typeof document !== 'undefined') ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : null; }
  function glowTexture() {
    var c = makeCanvas(64, 64); if (!c) return null;
    var g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  // plate atlas: 4x4 cells of 128x64; cells 0..14 = plates, cell 15 = pure white (lamp geometry samples it)
  var PLATE_CELLS = 15;
  function plateAtlas() {
    var c = makeCanvas(512, 256); if (!c) return null;
    var g = c.getContext('2d'), L = 'ABCDEFGHJKLMNPRSTUVWXYZ', D = '0123456789';
    g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 256);
    for (var n = 0; n < PLATE_CELLS; n++) {
      var ox = (n % 4) * 128, oy = ((n / 4) | 0) * 64, t = '', i;
      for (i = 0; i < 3; i++) t += L[(Math.random() * L.length) | 0];
      t += ' ';
      for (i = 0; i < 3; i++) t += D[(Math.random() * D.length) | 0];
      var yellow = n % 5 === 3;
      g.fillStyle = yellow ? '#e8c441' : '#eef0ef'; g.fillRect(ox, oy, 128, 64);
      g.strokeStyle = '#222'; g.lineWidth = 4; g.strokeRect(ox + 3, oy + 3, 122, 58);
      g.fillStyle = '#e8578a'; g.fillRect(ox + 6, oy + 6, 116, 12);
      g.fillStyle = '#fff'; g.font = 'bold 10px Arial'; g.textAlign = 'center'; g.fillText('SOLARA', ox + 64, oy + 16);
      g.fillStyle = '#1a1a1a'; g.font = 'bold 34px monospace'; g.fillText(t, ox + 64, oy + 51);
    }
    return new THREE.CanvasTexture(c);
  }
  // cheap shared environment: 6 small canvases (sky / horizon glow / skyline silhouettes / asphalt)
  function envTexture() {
    if (!makeCanvas(1, 1) || !THREE.CubeTexture) return null;
    var faces = [], f, i;
    for (f = 0; f < 6; f++) {
      var c = makeCanvas(64, 64), g = c.getContext('2d');
      if (f === 2) { var gs = g.createRadialGradient(32, 32, 4, 32, 32, 46); gs.addColorStop(0, '#e9f3ff'); gs.addColorStop(1, '#8fb6e0'); g.fillStyle = gs; g.fillRect(0, 0, 64, 64); }
      else if (f === 3) { g.fillStyle = '#26272a'; g.fillRect(0, 0, 64, 64); }
      else {
        var gr = g.createLinearGradient(0, 0, 0, 64);
        gr.addColorStop(0, '#7fa9d8'); gr.addColorStop(0.42, '#cfe0ef'); gr.addColorStop(0.5, '#ffe6c8'); gr.addColorStop(0.53, '#4a4d55'); gr.addColorStop(1, '#232428');
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
        g.fillStyle = 'rgba(70,78,96,0.85)';
        for (i = 0; i < 9; i++) { var bw = 4 + Math.random() * 7, bh = 3 + Math.random() * 14; g.fillRect(i * 7 + Math.random() * 3, 33 - bh, bw, bh); }
        g.fillStyle = 'rgba(255,220,150,0.5)';
        for (i = 0; i < 14; i++) g.fillRect((Math.random() * 64) | 0, 22 + ((Math.random() * 10) | 0), 1, 1);
      }
      faces.push(c);
    }
    var t = new THREE.CubeTexture(faces); t.needsUpdate = true;
    return t;
  }

  var M = {};
  function initMaterials() {
    if (M.trim) return;
    M.env = envTexture();
    M.trim = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.55, roughness: 0.38, envMap: M.env, envMapIntensity: 1 });
    M.glass = new THREE.MeshPhongMaterial({ color: 0xffffff, vertexColors: true, shininess: 160, specular: 0xcfe4ff, transparent: true, opacity: 0.58, envMap: M.env, combine: THREE.MixOperation, reflectivity: 0.32 });
    M.atlas = plateAtlas();
    M.lamp = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, map: M.atlas });
    M.rider = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
    M.glowTex = glowTexture();
    M.cone = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    M.shadow = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false });
  }

  // ---------- geometry building helpers ----------
  function mat4(x, y, z, rx, ry, rz) {
    var m = new THREE.Matrix4();
    if (rx || ry || rz) m.makeRotationFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
    m.setPosition(x || 0, y || 0, z || 0);
    return m;
  }
  function boxPart(w, h, l, x, y, z, extra, segs) {
    var p = { g: segs ? new THREE.BoxGeometry(w, h, l, segs[0], segs[1], segs[2]) : new THREE.BoxGeometry(w, h, l), m: mat4(x, y, z) };
    if (extra) for (var k in extra) p[k] = extra[k];
    return p;
  }
  var _up = new THREE.Vector3(0, 1, 0);
  function beamPart(x0, y0, z0, x1, y1, z1, t, extra) {
    var len = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0) + (z1 - z0) * (z1 - z0)) || 0.01;
    var m = new THREE.Matrix4().lookAt(new THREE.Vector3(x1, y1, z1), new THREE.Vector3(x0, y0, z0), _up);
    m.setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    var p = { g: new THREE.BoxGeometry(t, t, len), m: m };
    if (extra) for (var k in extra) p[k] = extra[k];
    return p;
  }
  // merge parts into one non-indexed geometry. part: {g, m, tone(number|fn), col([r,g,b]|fn), name}
  function mergeParts(parts, smooth) {
    var pos = [], uv = [], tone = [], col = [], ranges = {}, hasCol = false, i, j, k;
    for (i = 0; i < parts.length; i++) if (parts[i].col || parts[i].keepCol) hasCol = true;
    for (i = 0; i < parts.length; i++) {
      var p = parts[i], g = p.g.index ? p.g.toNonIndexed() : p.g.clone();
      if (p.m) g.applyMatrix4(p.m);
      var pa = g.attributes.position.array, ua = g.attributes.uv ? g.attributes.uv.array : null;
      var oc = p.keepCol && g.attributes.color ? g.attributes.color.array : null;
      var nv = pa.length / 3, start = pos.length / 3;
      for (j = 0; j < nv; j += 3) {
        var cx = (pa[j * 3] + pa[j * 3 + 3] + pa[j * 3 + 6]) / 3, cy = (pa[j * 3 + 1] + pa[j * 3 + 4] + pa[j * 3 + 7]) / 3, cz = (pa[j * 3 + 2] + pa[j * 3 + 5] + pa[j * 3 + 8]) / 3;
        var tn = typeof p.tone === 'function' ? p.tone(cx, cy, cz) : (p.tone || 0);
        var cc = p.col ? (typeof p.col === 'function' ? p.col(cx, cy, cz) : p.col) : [1, 1, 1];
        for (k = 0; k < 3; k++) {
          var q = j + k;
          pos.push(pa[q * 3], pa[q * 3 + 1], pa[q * 3 + 2]);
          uv.push(ua ? ua[q * 2] : 0, ua ? ua[q * 2 + 1] : 0);
          tone.push(tn);
          if (oc) col.push(oc[q * 3], oc[q * 3 + 1], oc[q * 3 + 2]);
          else if (hasCol) col.push(cc[0], cc[1], cc[2]);
        }
      }
      if (p.name) ranges[p.name] = [start, nv];
      g.dispose();
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (hasCol) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    var sg = null;
    if (smooth) { sg = weldInfo(geo.attributes.position.array); smoothNormals(geo, sg); } else geo.computeVertexNormals();
    return { geo: geo, tone: new Float32Array(tone), ranges: ranges, sg: sg };
  }
  // ---- smooth shading with a crease angle (welds coincident vertices; keeps side caps flat)
  function weldInfo(pa) {
    var nv = pa.length / 3, map = new Map(), grp = [], vg = new Int32Array(nv), i, id, key;
    for (i = 0; i < nv; i++) {
      key = ((Math.round(pa[i * 3] * 400) + 4000) * 8001 + (Math.round(pa[i * 3 + 1] * 400) + 4000)) * 8001 + (Math.round(pa[i * 3 + 2] * 400) + 4000);
      id = map.get(key);
      if (id === undefined) { id = grp.length; map.set(key, id); grp.push([]); }
      grp[id].push((i / 3) | 0); vg[i] = id;
    }
    return { grp: grp, vg: vg };
  }
  function smoothNormals(geo, wi) {
    var pa = geo.attributes.position.array, nv = pa.length / 3, nf = (nv / 3) | 0, f, i, k;
    var fn = new Float32Array(nf * 3), fu = new Float32Array(nf * 3);
    for (f = 0; f < nf; f++) {
      var o = f * 9, ux = pa[o + 3] - pa[o], uy = pa[o + 4] - pa[o + 1], uz = pa[o + 5] - pa[o + 2], vx = pa[o + 6] - pa[o], vy = pa[o + 7] - pa[o + 1], vz = pa[o + 8] - pa[o + 2];
      var cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx, ln = Math.sqrt(cx * cx + cy * cy + cz * cz);
      fn[f * 3] = cx; fn[f * 3 + 1] = cy; fn[f * 3 + 2] = cz;
      if (ln > 1e-12) { fu[f * 3] = cx / ln; fu[f * 3 + 1] = cy / ln; fu[f * 3 + 2] = cz / ln; }
    }
    var na = geo.attributes.normal ? geo.attributes.normal.array : null;
    if (!na) { na = new Float32Array(nv * 3); geo.setAttribute('normal', new THREE.BufferAttribute(na, 3)); }
    for (i = 0; i < nv; i++) {
      f = (i / 3) | 0;
      var ax = fu[f * 3], ay = fu[f * 3 + 1], az = fu[f * 3 + 2], x = 0, y = 0, z = 0;
      if (abs(ax) > 0.999) { x = ax; y = ay; z = az; }
      else {
        var list = wi.grp[wi.vg[i]];
        for (k = 0; k < list.length; k++) {
          var g = list[k];
          if (abs(fu[g * 3]) > 0.999) continue;
          if (fu[g * 3] * ax + fu[g * 3 + 1] * ay + fu[g * 3 + 2] * az >= 0.8) { x += fn[g * 3]; y += fn[g * 3 + 1]; z += fn[g * 3 + 2]; }
        }
      }
      var l2 = Math.sqrt(x * x + y * y + z * z);
      if (l2 < 1e-12) { x = ax; y = ay; z = az; l2 = Math.sqrt(x * x + y * y + z * z) || 1; }
      na[i * 3] = x / l2; na[i * 3 + 1] = y / l2; na[i * 3 + 2] = z / l2;
    }
    geo.attributes.normal.needsUpdate = true;
  }

  function lerpRow(a, b, t) { var r = new Array(a.length); for (var i = 0; i < a.length; i++) r[i] = a[i] + (b[i] - a[i]) * t; return r; }
  function interpRow(secs, z) {
    if (z <= secs[0][0]) return secs[0].slice();
    for (var i = 0; i < secs.length - 1; i++) if (z <= secs[i + 1][0]) return lerpRow(secs[i], secs[i + 1], (z - secs[i][0]) / (secs[i + 1][0] - secs[i][0]));
    return secs[secs.length - 1].slice();
  }
  // ---- side-profile extrusion (profile in (z,y); extruded across x with bevel; fits inside the given outline)
  var Extr = THREE.ExtrudeBufferGeometry || THREE.ExtrudeGeometry;
  function dedupe(pts) {
    var o = [pts[0]], i;
    for (i = 1; i < pts.length; i++) { var p = pts[i], q = o[o.length - 1]; if (abs(p[0] - q[0]) > 1e-4 || abs(p[1] - q[1]) > 1e-4) o.push(p); }
    if (o.length > 2 && abs(o[0][0] - o[o.length - 1][0]) < 1e-4 && abs(o[0][1] - o[o.length - 1][1]) < 1e-4) o.pop();
    return o;
  }
  function chaikin(pts, it) { // open polyline corner cutting, endpoints fixed
    for (; it > 0; it--) {
      var o = [pts[0]];
      for (var i = 0; i < pts.length - 1; i++) {
        var a = pts[i], b = pts[i + 1];
        o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      o.push(pts[pts.length - 1]); pts = o;
    }
    return pts;
  }
  function polyY(pts, z) {
    if (z <= pts[0][0]) return pts[0][1];
    for (var i = 0; i < pts.length - 1; i++) if (z <= pts[i + 1][0]) { var t = (z - pts[i][0]) / ((pts[i + 1][0] - pts[i][0]) || 1); return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t; }
    return pts[pts.length - 1][1];
  }
  function extrudeSide(pts, width, bev, steps) {
    pts = dedupe(pts);
    var sh = new THREE.Shape();
    for (var i = 0; i < pts.length; i++) { if (i) sh.lineTo(pts[i][0], pts[i][1]); else sh.moveTo(pts[i][0], pts[i][1]); }
    sh.closePath();
    var depth = max(0.02, width - 2 * bev);
    var g = new Extr(sh, { depth: depth, steps: steps || 1, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 3, curveSegments: 1 });
    g.translate(0, 0, -depth / 2); g.rotateY(-PI / 2); // profile x -> +z (front)
    return g;
  }

  // ---------- per-type templates (built once) ----------
  var TPL = {}, wheelGeoCache = {};
  var DARK = [0.06, 0.06, 0.07], GREY = [0.2, 0.21, 0.23], CHROME = [0.85, 0.87, 0.9], INT = [0.13, 0.12, 0.12], ALLOY = [0.6, 0.62, 0.66], CREAM = [0.9, 0.86, 0.76];
  function isLow() { return !!(Game.settings && Game.settings.quality === 'low'); }

  function latheOut(prof, segs) { // lathe around Y with faces pointing away from the axis
    var pts = prof.map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    var g = new THREE.LatheGeometry(pts, segs);
    g.computeVertexNormals();
    var pa = g.attributes.position.array, na = g.attributes.normal.array, best = -1, bi = 0, i;
    for (i = 0; i < pa.length; i += 3) { var r = pa[i] * pa[i] + pa[i + 2] * pa[i + 2]; if (r > best) { best = r; bi = i; } }
    if (na[bi] * pa[bi] + na[bi + 2] * pa[bi + 2] < 0) { g.dispose(); g = new THREE.LatheGeometry(pts.slice().reverse(), segs); }
    return g;
  }
  // tyre with rounded sidewalls (lathe) + alloy rim lip, spokes over a dark brake disc, chrome hub. Axis = X.
  function wheelGeo(wr, spokes, tw) {
    tw = tw || 0.3;
    var k = wr.toFixed(2) + ':' + spokes + ':' + tw.toFixed(2);
    if (wheelGeoCache[k]) return wheelGeoCache[k];
    var parts = [], i, s, h = tw / 2, ri = wr * 0.64, seg = isLow() ? 12 : 20;
    var tire = latheOut([[ri, -h * 0.92], [wr * 0.86, -h], [wr * 0.97, -h * 0.82], [wr, -h * 0.4], [wr, h * 0.4], [wr * 0.97, h * 0.82], [wr * 0.86, h], [ri, h * 0.92]], seg);
    tire.rotateZ(PI / 2);
    parts.push({ g: tire, col: [0.045, 0.045, 0.05] });
    for (s = -1; s <= 1; s += 2) {
      var lip = new THREE.RingGeometry(ri * 0.8, ri * 1.0, seg); lip.rotateY(s * PI / 2);
      parts.push({ g: lip, m: mat4(s * h * 0.74, 0, 0), col: CHROME });
      var disc = new THREE.CylinderGeometry(ri * 0.8, ri * 0.8, 0.03, seg); disc.rotateZ(PI / 2);
      parts.push({ g: disc, m: mat4(s * h * 0.3, 0, 0), col: [0.13, 0.13, 0.14] });
      for (i = 0; i < spokes; i++) {
        var a = i / spokes * PI * 2;
        parts.push({ g: new THREE.BoxGeometry(0.035, ri * 0.74, ri * 0.16), m: mat4(s * h * 0.7, cos(a) * ri * 0.5, sin(a) * ri * 0.5, a, 0, 0), col: ALLOY });
      }
      var hub = new THREE.CylinderGeometry(ri * 0.2, ri * 0.26, 0.05, 10); hub.rotateZ(-s * PI / 2);
      parts.push({ g: hub, m: mat4(s * h * 0.74, 0, 0), col: CHROME });
    }
    return (wheelGeoCache[k] = mergeParts(parts, true).geo);
  }
  // cheap static wheels baked into the trim mesh for far LOD
  function farWheelParts(slots, wr, tw, out) {
    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i], xs = sl.dual ? [sl.x, sl.x - (sl.x > 0 ? 1 : -1) * 0.34] : [sl.x];
      for (var k = 0; k < xs.length; k++) {
        var t = new THREE.CylinderGeometry(wr, wr, tw, 10); t.rotateZ(PI / 2);
        out.push({ g: t, m: mat4(xs[k], sl.y, sl.z), col: [0.05, 0.05, 0.055], name: (i === 0 && k === 0) ? 'farW0' : undefined });
        var d = new THREE.CylinderGeometry(wr * 0.62, wr * 0.62, tw + 0.012, 8); d.rotateZ(PI / 2);
        out.push({ g: d, m: mat4(xs[k], sl.y, sl.z), col: ALLOY });
      }
    }
  }
  function coneGeo(srcs) {
    var cp = [], cc = [], seg = 10, len = 15, rad = 3.2, i, k;
    for (k = 0; k < srcs.length; k++) {
      var ax = srcs[k][0], ay = srcs[k][1], az = srcs[k][2];
      for (i = 0; i < seg; i++) {
        var a0 = i / seg * PI * 2, a1 = (i + 1) / seg * PI * 2;
        cp.push(ax, ay, az, ax + cos(a0) * rad, ay - 0.9 + sin(a0) * rad * 0.55, az + len, ax + cos(a1) * rad, ay - 0.9 + sin(a1) * rad * 0.55, az + len);
        cc.push(0.6, 0.55, 0.38, 0, 0, 0, 0, 0, 0);
      }
    }
    var cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    cg.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
    return cg;
  }
  // lamps + licence plates share one mesh (plate atlas; lamps sample its white cell)
  function finishLamps(T, lampP, plates) {
    var parts = lampP.slice(), i, j;
    for (i = 0; i < plates.length; i++) { plates[i].name = 'plate' + i; parts.push(plates[i]); }
    var lm = mergeParts(parts), geo = lm.geo, n = geo.attributes.position.count, uv = geo.attributes.uv.array;
    T.plates = [];
    for (i = 0; i < plates.length; i++) {
      var r = lm.ranges['plate' + i]; if (!r) continue;
      T.plates.push({ r: r, uv: new Float32Array(uv.subarray(r[0] * 2, (r[0] + r[1]) * 2)) });
    }
    for (j = 0; j < n; j++) { uv[j * 2] = 0.875; uv[j * 2 + 1] = 0.125; }
    var lc = new Float32Array(n * 3); for (i = 0; i < lc.length; i++) lc[i] = 0.2;
    geo.setAttribute('color', new THREE.BufferAttribute(lc, 3));
    for (i = 0; i < T.plates.length; i++) setLamp(geo, T.plates[i].r, 0.95, 0.95, 0.95);
    T.lamps = lm;
  }

  // ---------- v8.4 helpers: extra detail for the new car profiles, ATV and jet-ski templates ----------
  var RED = [0.82, 0.08, 0.08], AMBER = [1, 0.8, 0.25], WHITE = [0.93, 0.93, 0.94], BLACKC = [0.04, 0.04, 0.05];
  function ellP(rx, ry, rz, x, y, z, extra) {
    var low = isLow(), g = new THREE.SphereGeometry(1, low ? 8 : 14, low ? 6 : 10); g.scale(rx, ry, rz);
    var p = { g: g, m: mat4(x, y, z) }; if (extra) for (var k in extra) p[k] = extra[k];
    return p;
  }
  function addExtras(P, type, s, trimP, bodyP, lampP, X) {
    var hw = X.hw, W = X.W, L = X.L, belt = X.belt, roofY = X.roofY, cabZc = X.cabZc, sg, i, z;
    if (P.sign) trimP.push(boxPart(0.5, 0.05, 0.2, 0, roofY + 0.025, cabZc, { col: DARK }));
    if (P.checker) for (sg = -1; sg <= 1; sg += 2) for (i = 0; i < 10; i++) for (var r = 0; r < 2; r++)
      trimP.push(boxPart(0.02, 0.07, 0.25, sg * (hw + 0.007), 0.66 + r * 0.07, -1.1 + i * 0.25, { col: ((i + r) & 1) ? BLACKC : WHITE }));
    if (P.chrome) for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.025, 0.03, L * 0.78, sg * (hw + 0.01), 0.58, 0, { col: CHROME }));
    if (P.longSeats) for (i = 0; i < P.longSeats.length; i++) for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.3, 0.13, 0.85, sg * hw * 0.68, belt - 0.2, P.longSeats[i], { col: [0.7, 0.65, 0.55] }));
      trimP.push(boxPart(0.1, 0.34, 0.85, sg * hw * 0.84, belt - 0.0, P.longSeats[i], { col: [0.7, 0.65, 0.55] }));
    }
    if (P.bed) {
      var b0 = P.bed[0], b1 = P.bed[1], bl = b1 - b0, bc = (b0 + b1) / 2, fy = P.bed[2];
      for (sg = -1; sg <= 1; sg += 2) {
        bodyP.push(boxPart(0.08, 0.34, bl + 0.1, sg * (hw - 0.05), fy + 0.17, bc));
        trimP.push(boxPart(0.1, 0.025, bl + 0.12, sg * (hw - 0.05), fy + 0.35, bc, { col: CHROME }));
      }
      trimP.push(boxPart(W * 0.92, 0.025, 0.1, 0, fy + 0.33, b0 - 0.07, { col: CHROME }));
      for (i = 0; i < 6; i++) trimP.push(boxPart(W * 0.8, 0.012, 0.07, 0, fy + 0.012, b0 + 0.2 + i * (bl - 0.4) / 5, { col: DARK }));
      trimP.push(boxPart(0.3, 0.05, 0.03, 0, fy + 0.2, b0 - 0.1, { col: CHROME }));
      if (P.rollbar) {
        for (sg = -1; sg <= 1; sg += 2) trimP.push(beamPart(sg * hw * 0.72, fy, b1 - 0.1, sg * hw * 0.72, fy + 0.75, b1 - 0.1, 0.05, { col: DARK }));
        trimP.push(beamPart(hw * 0.72, fy + 0.75, b1 - 0.1, -hw * 0.72, fy + 0.75, b1 - 0.1, 0.05, { col: DARK }));
        for (i = -1; i <= 1; i += 2) trimP.push(boxPart(0.14, 0.1, 0.1, i * 0.4, fy + 0.82, b1 - 0.1, { col: [1, 0.95, 0.7] }));
      }
    }
    if (P.amb) {
      for (sg = -1; sg <= 1; sg += 2) {
        var xs = sg * (X.cabW / 2 + 0.012);
        trimP.push(boxPart(0.03, 0.2, 2.6, xs, 1.62, -1.35, { col: RED }));
        trimP.push(boxPart(0.03, 0.74, 0.22, xs, 2.0, -1.45, { col: RED }));
        trimP.push(boxPart(0.03, 0.22, 0.74, xs, 2.0, -1.45, { col: RED }));
      }
      trimP.push(boxPart(0.03, 0.74, 0.22, 0, 1.95, -L / 2 - 0.02, { col: RED }));
      trimP.push(boxPart(0.74, 0.22, 0.03, 0, 1.95, -L / 2 - 0.02, { col: RED }));
      trimP.push(boxPart(0.02, 1.0, 0.02, 0, 1.85, -L / 2 - 0.02, { col: DARK }));
      trimP.push(boxPart(1.0, 0.07, 0.3, 0, roofY + 0.04, 0.35, { col: DARK }));
    }
    if (P.cone) {
      var low = isLow();
      var cg = new THREE.ConeGeometry(0.42, 1.0, low ? 8 : 12); cg.rotateX(PI);
      trimP.push({ g: cg, m: mat4(0, roofY + 0.55, -0.3), col: [0.85, 0.62, 0.3] });
      trimP.push(ellP(0.5, 0.42, 0.5, 0, roofY + 1.2, -0.3, { col: [1, 0.68, 0.8] }));
      trimP.push(ellP(0.36, 0.3, 0.36, 0, roofY + 1.55, -0.3, { col: [0.98, 0.95, 0.85] }));
      trimP.push(ellP(0.1, 0.1, 0.1, 0, roofY + 1.82, -0.3, { col: [0.8, 0.05, 0.1] }));
      for (i = 0; i < 6; i++) trimP.push(boxPart(0.04, 0.8, 0.04, 0, roofY + 0.55, -0.3, { col: [0.7, 0.5, 0.25], m: mat4(0, roofY + 0.55, -0.3, 0, i * PI / 6, 0) }));
      // serving window on the kerb side with a striped awning
      trimP.push(boxPart(0.03, 0.62, 1.3, -(hw + 0.012), 1.78, -0.7, { col: [0.1, 0.13, 0.17] }));
      for (i = 0; i < 6; i++) trimP.push(boxPart(0.35, 0.05, 0.22, -(hw + 0.17), 2.15 - i * 0.015, -1.25 + i * 0.22, { col: (i & 1) ? WHITE : [0.9, 0.3, 0.45] }));
      trimP.push(boxPart(0.06, 0.04, 1.4, -(hw + 0.03), 1.45, -0.7, { col: CHROME }));
    }
    if (P.aero) {
      trimP.push(boxPart(W * 0.92, 0.035, 0.36, 0, 0.17, L / 2 + 0.05, { col: DARK }));
      for (sg = -1; sg <= 1; sg += 2) {
        trimP.push(boxPart(0.04, 0.17, 0.62, sg * (hw + 0.005), 0.46, -0.25, { col: DARK }));
        trimP.push(boxPart(0.04, 0.08, 0.5, sg * (hw + 0.005), 0.56, 1.1, { col: DARK }));
        trimP.push(boxPart(0.04, 0.2, 0.05, sg * (hw * 0.55), 0.62, -L / 2 + 0.06, { col: DARK }));
      }
      trimP.push(boxPart(W * 0.7, 0.07, 0.32, 0, 0.22, -L / 2 + 0.04, { col: DARK }));
      trimP.push(boxPart(0.5, 0.012, 0.22, 0, 0.7, 1.45, { col: DARK }));
    }
    if (P.monster) {
      var wzM = L * 0.31;
      for (i = -1; i <= 1; i += 2) {
        z = i * wzM;
        trimP.push(boxPart(W - 0.55, 0.22, 0.24, 0, s.wr, z, { col: GREY }));
        for (sg = -1; sg <= 1; sg += 2) {
          trimP.push(beamPart(sg * 0.8, s.wr, z, sg * 0.8, 1.62, z, 0.13, { col: [0.9, 0.7, 0.1] }));
          trimP.push(beamPart(sg * 0.55, s.wr, z, sg * 0.55, 1.45, z - i * 0.2, 0.08, { col: CHROME }));
        }
      }
      for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.13, 1.2, 0.13, sg * (hw * 0.62), 2.7, -0.95, { col: CHROME }));
      trimP.push(boxPart(W * 0.9, 0.3, 0.22, 0, 1.18, L / 2 + 0.18, { col: CHROME }));
      trimP.push(boxPart(W * 0.9, 0.08, 0.26, 0, 1.4, L / 2 + 0.17, { col: DARK }));
      trimP.push(boxPart(1.5, 0.18, 0.22, 0, roofY + 0.1, 0.5, { col: DARK }));
      for (i = -1; i <= 1; i += 2) { trimP.push(boxPart(0.3, 0.16, 0.1, i * 0.5, roofY + 0.1, 0.62, { col: [1, 0.95, 0.7] })); trimP.push(boxPart(0.3, 0.16, 0.1, i * 0.1, roofY + 0.1, 0.62, { col: [1, 0.95, 0.7] })); }
    }
    if (P.busSign) lampP.push(boxPart(1.5, 0.2, 0.05, 0, roofY - 0.28, X.f0[0] + 0.04, { name: 'sign' }));
    if (P.pillars) for (i = 0; i < P.pillars.length; i++) for (sg = -1; sg <= 1; sg += 2)
      bodyP.push(boxPart(0.07, roofY - belt - 0.05, 0.1, sg * (X.cabW / 2 + 0.012), (belt + roofY) / 2, P.pillars[i]));
    if (P.seats) {
      for (i = 0; i < P.seats.length; i++) for (sg = -1; sg <= 1; sg += 2) {
        trimP.push(boxPart(0.8, 0.12, 0.45, sg * 0.62, belt + 0.28, P.seats[i], { col: [0.12, 0.25, 0.5] }));
        trimP.push(boxPart(0.8, 0.5, 0.1, sg * 0.62, belt + 0.6, P.seats[i] - 0.2, { col: [0.12, 0.25, 0.5] }));
      }
      for (sg = -1; sg <= 1; sg += 2) trimP.push(beamPart(sg * 0.2, roofY - 0.3, -4.2, sg * 0.2, roofY - 0.3, 3.2, 0.04, { col: CHROME }));
      trimP.push(boxPart(0.04, 1.75, 1.15, -(X.cabW / 2 + 0.014), belt + 0.9, 3.0, { col: [0.2, 0.32, 0.4] }));
      trimP.push(boxPart(0.05, 1.8, 0.05, -(X.cabW / 2 + 0.02), belt + 0.9, 2.4, { col: CHROME }));
      trimP.push(boxPart(0.05, 1.8, 0.05, -(X.cabW / 2 + 0.02), belt + 0.9, 3.6, { col: CHROME }));
    }
    if (P.roofUnits) for (i = 0; i < P.roofUnits.length; i++) trimP.push(boxPart(1.2, 0.25, P.roofUnits[i][1], 0, roofY + 0.12, P.roofUnits[i][0], { col: GREY }));
    if (P.bigBumper && !P.monster) trimP.push(boxPart(W * 0.96, 0.12, 0.12, 0, 0.3, L / 2 + 0.2, { col: DARK }));
  }
  // lofted trim for the sit-on-top rider shared by ATV and jet-ski (all coordinates local to the template)
  function riderParts(out, o) { // o: {seatZ, seatY, bar:[y,z], track, shortsCol, topCol, helmet}
    var sg, JK = o.topCol, JN = o.shortsCol, SK = o.skin || [0.82, 0.62, 0.48], GL = [0.05, 0.05, 0.05];
    out.push({ g: new THREE.BoxGeometry(0.4, 0.54, 0.25), m: mat4(0, o.seatY + 0.5, o.seatZ + 0.08, 0.28, 0, 0), col: JK });
    out.push(boxPart(0.36, 0.17, 0.3, 0, o.seatY + 0.14, o.seatZ, { col: JN }));
    out.push(ellP(0.15, 0.16, 0.17, 0, o.seatY + 0.98, o.seatZ + 0.24, { col: o.helmet || SK }));
    if (o.helmet) out.push(boxPart(0.2, 0.07, 0.05, 0, o.seatY + 0.98, o.seatZ + 0.4, { col: [0.03, 0.03, 0.05] }));
    for (sg = -1; sg <= 1; sg += 2) {
      out.push(beamPart(sg * 0.2, o.seatY + 0.74, o.seatZ + 0.12, sg * 0.3, o.seatY + 0.46, o.seatZ + 0.48, 0.1, { col: JK }));
      out.push(beamPart(sg * 0.3, o.seatY + 0.46, o.seatZ + 0.48, sg * 0.33, o.bar[0], o.bar[1] - 0.02, 0.08, { col: SK }));
      out.push(boxPart(0.09, 0.09, 0.1, sg * 0.33, o.bar[0], o.bar[1], { col: GL }));
      out.push(beamPart(sg * 0.13, o.seatY + 0.1, o.seatZ, sg * 0.27, o.seatY + 0.14, o.seatZ + 0.42, 0.14, { col: JN }));
      out.push(beamPart(sg * 0.27, o.seatY + 0.14, o.seatZ + 0.42, sg * o.track, o.footY + 0.1, o.footZ, 0.11, { col: o.legCol || JN }));
      out.push(boxPart(0.11, 0.1, 0.24, sg * o.track, o.footY, o.footZ + 0.04, { col: [0.08, 0.06, 0.05] }));
    }
  }

  function templateAtv(type) {
    var s = SPECS[type], wr = s.wr, i, sg, tw = 0.34;
    var bodyP = [], trimP = [], lampP = [], riderP = [], steerP = [];
    var tx = 0.56, zf = 0.8, zr = -0.78;
    for (sg = -1; sg <= 1; sg += 2) {
      bodyP.push({ g: extrudeSide([[-0.44, 0.02], [0.44, 0.02], [0.5, 0.1], [0.3, 0.2], [-0.32, 0.2], [-0.48, 0.1]], 0.36, 0.04, 1), m: mat4(sg * tx, 0.82, zf) });
      bodyP.push({ g: extrudeSide([[-0.46, 0.02], [0.44, 0.02], [0.42, 0.12], [-0.3, 0.22], [-0.5, 0.12]], 0.38, 0.04, 1), m: mat4(sg * tx, 0.84, zr) });
    }
    bodyP.push({ g: extrudeSide([[-0.15, 0.56], [0.2, 0.52], [0.72, 0.64], [0.78, 0.82], [0.42, 1.0], [0.0, 0.96], [-0.15, 0.8]], 0.58, 0.07, 1) });
    bodyP.push({ g: extrudeSide([[-0.95, 0.56], [-0.3, 0.54], [-0.3, 0.8], [-0.9, 0.76]], 0.62, 0.05, 1) });
    bodyP.push({ g: extrudeSide([[-0.82, 0.78], [-0.02, 0.84], [-0.02, 0.96], [-0.8, 0.9]], 0.46, 0.05, 1), tone: 1 });
    trimP.push(boxPart(0.5, 0.18, 1.4, 0, 0.5, 0.0, { col: DARK }));
    trimP.push(boxPart(0.52, 0.04, 0.46, 0, 0.74, 1.0, { col: GREY }));
    trimP.push(boxPart(0.54, 0.04, 0.5, 0, 0.9, -1.0, { col: GREY }));
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(beamPart(sg * 0.4, 0.5, zf, sg * (tx - 0.1), wr, zf, 0.07, { col: GREY }));
      trimP.push(beamPart(sg * 0.4, 0.5, zr, sg * (tx - 0.1), wr, zr, 0.07, { col: GREY }));
      trimP.push(boxPart(0.2, 0.04, 0.7, sg * 0.4, 0.44, -0.02, { col: DARK }));
      trimP.push(boxPart(0.05, 0.05, 0.4, sg * 0.28, 0.9, 1.0, { col: DARK }));
    }
    trimP.push(boxPart(0.7, 0.07, 0.07, 0, wr, zf, { col: GREY })); trimP.push(boxPart(0.7, 0.07, 0.07, 0, wr, zr, { col: GREY }));
    var can = new THREE.CylinderGeometry(0.075, 0.06, 0.55, 8); can.rotateX(PI / 2);
    trimP.push({ g: can, m: mat4(0.28, 0.58, -0.98, 0.1, 0, 0), col: CHROME });
    // handlebars (rotate with the steering)
    steerP.push(beamPart(0, 0, 0, 0, 0.26, 0.05, 0.06, { col: DARK }));
    steerP.push(boxPart(0.74, 0.04, 0.05, 0, 0.27, 0.06, { col: DARK }));
    for (sg = -1; sg <= 1; sg += 2) { steerP.push(boxPart(0.12, 0.05, 0.05, sg * 0.36, 0.27, 0.06, { col: [0.02, 0.02, 0.02] })); steerP.push(boxPart(0.02, 0.1, 0.08, sg * 0.3, 0.3, 0.1, { col: CHROME })); }
    steerP.push(boxPart(0.16, 0.06, 0.1, 0, 0.14, 0.14, { col: GREY }));
    lampP.push(boxPart(0.18, 0.12, 0.07, 0.2, 0.86, zf + 0.5, { name: 'hl' }));
    lampP.push(boxPart(0.18, 0.12, 0.07, -0.2, 0.86, zf + 0.5, { name: 'hr' }));
    lampP.push(boxPart(0.16, 0.08, 0.05, 0.18, 0.86, zr - 0.4, { name: 'tl' }));
    lampP.push(boxPart(0.16, 0.08, 0.05, -0.18, 0.86, zr - 0.4, { name: 'tr' }));
    var pg = new THREE.PlaneGeometry(0.28, 0.16); pg.rotateY(PI);
    riderParts(riderP, { seatZ: -0.42, seatY: 0.86, bar: [1.2, 0.63], track: 0.37, footY: 0.46, footZ: -0.14, topCol: [0.85, 0.38, 0.08], shortsCol: [0.12, 0.16, 0.28], helmet: [0.92, 0.92, 0.95] });
    var slots = [];
    for (sg = -1; sg <= 1; sg += 2) { slots.push({ x: sg * tx, y: wr, z: zf, front: true }); slots.push({ x: sg * tx, y: wr, z: zr, front: false }); }
    farWheelParts(slots, wr, tw, trimP);
    var T = { spec: s, prof: { spokes: 6 }, hoodPivot: null, belt: 0.9, roofY: 1.1, cabZ: 0, hx: 0.2, wheels: slots, wheelGeo: wheelGeo(wr, 6, tw), atv: true,
      glow: [[0.2, 0.86, zf + 0.55, 0], [-0.2, 0.86, zf + 0.55, 0], [0.18, 0.86, zr - 0.45, 1], [-0.18, 0.86, zr - 0.45, 1]] };
    finishLamps(T, lampP, [{ g: pg, m: mat4(0, 0.7, zr - 0.49) }]);
    T.body = mergeParts(bodyP, true); T.hood = null; T.trim = mergeParts(trimP);
    T.bodyCut = Infinity; T.trimCut = T.trim.ranges.farW0 ? T.trim.ranges.farW0[0] : Infinity;
    T.glass = null;
    T.steer = { geo: mergeParts(steerP).geo, pos: [0, 0.95, 0.42] };
    T.rider = mergeParts(riderP).geo;
    T.cone = coneGeo([[0.2, 0.86, zf + 0.5], [-0.2, 0.86, zf + 0.5]]);
    return T;
  }

  function templateJetski(type) {
    var s = SPECS[type], i, sg;
    var bodyP = [], trimP = [], lampP = [], riderP = [], steerP = [], glassP = [];
    bodyP.push(ellP(0.6, 0.32, 1.52, 0, 0.2, 0, { tone: function (x, y) { return y < 0.0 ? 5 : (y > 0.38 ? 6 : 0); } }));
    bodyP.push(ellP(0.5, 0.2, 1.1, 0, 0.42, -0.2, { tone: 6 }));
    bodyP.push(ellP(0.44, 0.3, 0.78, 0, 0.55, 0.62));
    bodyP.push(ellP(0.24, 0.2, 0.42, 0, 0.3, 1.32));
    trimP.push(ellP(0.2, 0.1, 0.55, 0, 0.64, -0.5, { col: [0.05, 0.05, 0.06] }));
    trimP.push(ellP(0.4, 0.08, 0.34, 0, 0.5, -1.22, { col: [0.05, 0.05, 0.06] }));
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.24, 0.04, 1.2, sg * 0.56, 0.34, -0.45, { col: [0.07, 0.07, 0.08] }));
      trimP.push(boxPart(0.04, 0.06, 0.9, sg * 0.44, 0.38, 0.15, { col: CHROME }));
    }
    var nz = new THREE.CylinderGeometry(0.17, 0.13, 0.3, 10); nz.rotateX(PI / 2);
    trimP.push({ g: nz, m: mat4(0, 0.18, -1.55), col: GREY });
    trimP.push({ g: new THREE.TorusGeometry(0.15, 0.025, 5, 10), m: mat4(0, 0.18, -1.7), col: CHROME });
    trimP.push(beamPart(0.15, 0.55, -1.4, -0.15, 0.55, -1.4, 0.04, { col: CHROME }));
    glassP.push({ g: extrudeSide([[0.45, 0.8], [0.7, 0.8], [0.5, 1.02], [0.44, 1.0]], 0.4, 0.01, 1), col: [0.12, 0.16, 0.2] });
    steerP.push(beamPart(0, 0, 0, 0, 0.18, 0.03, 0.06, { col: DARK }));
    steerP.push(boxPart(0.62, 0.04, 0.05, 0, 0.2, 0.04, { col: DARK }));
    for (sg = -1; sg <= 1; sg += 2) { steerP.push(boxPart(0.12, 0.05, 0.05, sg * 0.34, 0.2, 0.04, { col: [0.02, 0.02, 0.02] })); steerP.push(boxPart(0.03, 0.06, 0.07, sg * 0.26, 0.24, 0.06, { col: CHROME })); }
    steerP.push(boxPart(0.18, 0.05, 0.1, 0, 0.09, 0.1, { col: GREY }));
    lampP.push(boxPart(0.22, 0.09, 0.06, 0, 0.62, 1.38, { name: 'hl' }));
    lampP.push(boxPart(0.2, 0.08, 0.06, 0, 0.6, -1.52, { name: 'tl' }));
    riderParts(riderP, { seatZ: -0.5, seatY: 0.62, bar: [0.98, 0.34], track: 0.5, footY: 0.4, footZ: -0.4, topCol: [0.95, 0.5, 0.08], shortsCol: [0.1, 0.3, 0.55], legCol: [0.84, 0.64, 0.5] });
    var T = { spec: s, prof: {}, hoodPivot: null, belt: 0.6, roofY: 1.0, cabZ: 0, hx: 0, wheels: [], wheelGeo: null, boat: true,
      glow: [[0, 0.7, 1.45, 0], [0, 0.62, -1.6, 1]] };
    finishLamps(T, lampP, []);
    T.body = mergeParts(bodyP, true); T.hood = null; T.trim = mergeParts(trimP);
    T.bodyCut = Infinity; T.trimCut = Infinity;
    T.glass = mergeParts(glassP, true).geo;
    T.steer = { geo: mergeParts(steerP).geo, pos: [0, 0.78, 0.36] };
    T.rider = mergeParts(riderP).geo;
    T.cone = coneGeo([[0, 0.62, 1.4]]);
    return T;
  }

  // ---- player helicopter (v8.4): painted cabin, glass canopy, tail boom + fin, skids; main / tail rotors spin as separate groups
  function templateHeli(type) {
    var s = SPECS[type], i, sg;
    var bodyP = [], trimP = [], lampP = [], glassP = [], rotP = [], tailP = [];
    var GL = [0.1, 0.14, 0.2];
    bodyP.push(ellP(1.05, 0.92, 2.05, 0, 1.2, 0.35, { tone: function (x, y) { return y < 0.65 ? 1 : 0; } }));
    bodyP.push(ellP(0.62, 0.5, 1.4, 0, 1.55, -0.55, { tone: 0 }));
    bodyP.push(beamPart(0, 1.5, -1.5, 0, 1.62, -4.5, 0.42, { tone: 0 }));
    bodyP.push(beamPart(0, 1.5, -1.6, 0, 1.6, -3.0, 0.55, { tone: 0 }));
    bodyP.push(boxPart(0.09, 1.05, 0.85, 0, 2.15, -4.55, { tone: 0 }));
    bodyP.push(boxPart(1.7, 0.07, 0.5, 0, 1.68, -4.1, { tone: 0 }));
    bodyP.push(boxPart(0.12, 0.5, 0.6, 0, 1.15, -4.6, { tone: 1 }));
    glassP.push({ g: (function () { var g = new THREE.SphereGeometry(1, isLow() ? 8 : 14, isLow() ? 6 : 10); g.scale(0.96, 0.7, 1.0); return g; })(), m: mat4(0, 1.45, 1.25), col: GL });
    for (sg = -1; sg <= 1; sg += 2) glassP.push({ g: new THREE.BoxGeometry(0.05, 0.55, 1.15), m: mat4(sg * 0.99, 1.45, 0.25), col: GL });
    // seats, console, dash, mast, gearbox, engine cowl, exhaust
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.5, 0.14, 0.5, sg * 0.4, 0.78, 0.55, { col: INT }));
      trimP.push({ g: new THREE.BoxGeometry(0.5, 0.6, 0.12), m: mat4(sg * 0.4, 1.12, 0.25, -0.15, 0, 0), col: INT });
      trimP.push(boxPart(0.5, 0.1, 0.9, sg * 0.4, 0.66, -0.6, { col: GREY }));
    }
    trimP.push(boxPart(1.5, 0.2, 0.4, 0, 1.12, 1.55, { col: DARK }));
    trimP.push({ g: new THREE.TorusGeometry(0.17, 0.02, 5, 12), m: mat4(0.4, 1.0, 1.15, -0.7, 0, 0), col: DARK });
    trimP.push(boxPart(0.1, 0.5, 0.1, 0, 0.9, 1.25, { col: GREY }));
    var mast = new THREE.CylinderGeometry(0.09, 0.14, 0.75, 8);
    trimP.push({ g: mast, m: mat4(0, 2.35, 0.2), col: CHROME });
    trimP.push(boxPart(0.6, 0.35, 0.8, 0, 2.15, -0.35, { col: GREY }));
    var ex = new THREE.CylinderGeometry(0.08, 0.1, 0.5, 8); ex.rotateX(PI / 2);
    trimP.push({ g: ex, m: mat4(0.25, 2.0, -1.2), col: CHROME });
    // skids
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.11, 0.1, 3.6, sg * 1.05, 0.16, 0.2, { col: GREY }));
      trimP.push(beamPart(sg * 1.05, 0.2, 1.7, sg * 1.02, 0.12, 2.2, 0.1, { col: GREY }));
      trimP.push(beamPart(sg * 1.05, 0.16, 1.0, sg * 0.75, 0.75, 1.0, 0.09, { col: GREY }));
      trimP.push(beamPart(sg * 1.05, 0.16, -0.7, sg * 0.75, 0.75, -0.7, 0.09, { col: GREY }));
    }
    trimP.push(boxPart(0.3, 0.12, 0.12, 0, 0.55, 1.95, { col: [0.9, 0.9, 0.7] }));
    // main rotor: two blades + hub (spins about Y); tail rotor: two blades (spins about X)
    for (i = 0; i < 2; i++) {
      rotP.push({ g: new THREE.BoxGeometry(5.4, 0.045, 0.32), m: mat4(0, 0, 0, 0, i * PI / 2, 0), col: [0.08, 0.08, 0.09] });
      rotP.push({ g: new THREE.BoxGeometry(0.55, 0.05, 0.34), m: mat4(0, 0, 0, 0, i * PI / 2, 0), col: [0.9, 0.7, 0.1] });
    }
    rotP.push(boxPart(0.3, 0.2, 0.3, 0, 0, 0, { col: GREY }));
    for (i = 0; i < 2; i++) tailP.push({ g: new THREE.BoxGeometry(0.04, 1.5, 0.12), m: mat4(0, 0, 0, i * PI / 2, 0, 0), col: [0.08, 0.08, 0.09] });
    tailP.push(boxPart(0.1, 0.16, 0.16, 0, 0, 0, { col: GREY }));
    lampP.push(boxPart(0.3, 0.14, 0.08, 0.55, 0.9, 2.2, { name: 'hl' }));
    lampP.push(boxPart(0.3, 0.14, 0.08, -0.55, 0.9, 2.2, { name: 'hr' }));
    lampP.push(boxPart(0.16, 0.1, 0.08, 0.15, 1.6, -4.95, { name: 'tl' }));
    lampP.push(boxPart(0.16, 0.1, 0.08, -0.15, 1.6, -4.95, { name: 'tr' }));
    lampP.push(boxPart(0.08, 0.08, 0.12, 1.07, 1.1, 0.3, { name: 'nl' }));
    lampP.push(boxPart(0.08, 0.08, 0.12, -1.07, 1.1, 0.3, { name: 'nr' }));
    lampP.push(boxPart(0.1, 0.1, 0.1, 0, 2.7, -4.55, { name: 'nw' }));
    var T = { spec: s, prof: {}, hoodPivot: null, belt: 1.0, roofY: 2.0, cabZ: 0, hx: 0.55, wheels: [], wheelGeo: null, heli: true,
      glow: [[0.55, 0.9, 2.3, 0], [-0.55, 0.9, 2.3, 0], [1.1, 1.1, 0.34, 6], [-1.1, 1.1, 0.34, 7], [0, 2.75, -4.55, 8]] };
    finishLamps(T, lampP, []);
    T.body = mergeParts(bodyP, true); T.hood = null; T.trim = mergeParts(trimP);
    T.bodyCut = Infinity; T.trimCut = Infinity;
    T.glass = mergeParts(glassP, true).geo;
    T.rotor = { geo: mergeParts(rotP).geo, pos: [0, 2.78, 0.2] };
    T.tailRotor = { geo: mergeParts(tailP).geo, pos: [0.2, 1.95, -4.62] };
    T.cone = coneGeo([[0.55, 0.9, 2.2], [-0.55, 0.9, 2.2]]);
    return T;
  }

  // ---- v8.6 fixed-wing aircraft. Shared geometry per type (TPL cache); wheels use the normal wheel machinery (nose wheel steers); LOD folds wheels into the trim range
  function gearLeg(trimP, x0, y0, z0, x1, y1, z1) { trimP.push(beamPart(x0, y0, z0, x1, y1, z1, 0.09, { col: GREY })); }
  function finishAir(T, bodyP, trimP, lampP, glassP, slots, wr, tw, glow, coneSrc) {
    farWheelParts(slots, wr, tw, trimP);
    finishLamps(T, lampP, []);
    T.wheels = slots; T.wheelGeo = wheelGeo(wr, 3, tw); T.glow = glow; T.air = true;
    T.body = mergeParts(bodyP, true); T.hood = null; T.trim = mergeParts(trimP);
    T.bodyCut = Infinity; T.trimCut = T.trim.ranges.farW0 ? T.trim.ranges.farW0[0] : Infinity;
    T.glass = mergeParts(glassP, true).geo;
    T.cone = coneGeo(coneSrc);
  }
  function templatePlane(type) {
    var s = SPECS[type], i, sg, low = isLow(), wr = s.wr, tw = 0.16;
    var bodyP = [], trimP = [], lampP = [], glassP = [], rotP = [], GL = [0.1, 0.14, 0.2];
    // fuselage: painted top, black belly, tapered tail cone, white engine cowl
    bodyP.push(ellP(0.74, 0.8, 2.7, 0, 1.35, 0.25, { tone: function (x, y) { return y < 0.95 ? 1 : 0; } }));
    bodyP.push(ellP(0.46, 0.52, 2.5, 0, 1.52, -2.55, { tone: 0 }));
    bodyP.push(ellP(0.7, 0.7, 1.05, 0, 1.2, 2.9, { tone: 2 }));
    // high wing (white, painted tips) + tail plane + fin
    bodyP.push(boxPart(11, 0.14, 1.7, 0, 2.2, 0.5, { tone: function (x) { return Math.abs(x) > 4.3 ? 0 : 2; } }, [10, 1, 1]));
    bodyP.push(boxPart(3.8, 0.1, 1.1, 0, 1.75, -4.1, { tone: function (x) { return Math.abs(x) > 1.4 ? 0 : 2; } }, [4, 1, 1]));
    bodyP.push({ g: new THREE.BoxGeometry(0.1, 1.35, 1.3), m: mat4(0, 2.4, -4.3, -0.22, 0, 0), tone: 0 });
    bodyP.push(boxPart(0.1, 0.7, 0.5, 0, 2.15, -4.9, { tone: 2 }));
    glassP.push({ g: (function () { var g = new THREE.SphereGeometry(1, low ? 8 : 14, low ? 6 : 10); g.scale(0.68, 0.5, 1.3); return g; })(), m: mat4(0, 1.88, 0.6), col: GL });
    for (sg = -1; sg <= 1; sg += 2) glassP.push({ g: new THREE.BoxGeometry(0.05, 0.42, 1.2), m: mat4(sg * 0.72, 1.82, 0.4), col: GL });
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.45, 0.14, 0.45, sg * 0.34, 1.12, 0.8, { col: INT }));
      trimP.push({ g: new THREE.BoxGeometry(0.45, 0.55, 0.1), m: mat4(sg * 0.34, 1.4, 0.55, -0.15, 0, 0), col: INT });
      trimP.push(boxPart(0.08, 0.5, 0.08, sg * 0.34, 1.35, 1.35, { col: DARK })); // yoke
      if (!low) trimP.push(beamPart(sg * 0.5, 1.78, 0.5, sg * 3.3, 2.16, 0.5, 0.08, { col: GREY })); // wing struts
    }
    trimP.push(boxPart(1.2, 0.22, 0.3, 0, 1.55, 1.45, { col: DARK }));
    trimP.push(boxPart(0.3, 0.1, 0.1, 0, 0.7, 2.8, { col: [0.9, 0.9, 0.7] }));
    for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.1, 0.1, 0.9, sg * 0.15, 1.15, 3.2, { col: CHROME })); // cowl louvres
    // landing gear (wheel slots: nose wheel steers) + tail skid
    var slots = [{ x: 0, y: wr, z: 2.5, front: true }, { x: 1.35, y: wr, z: 0.6, front: false }, { x: -1.35, y: wr, z: 0.6, front: false }];
    gearLeg(trimP, 0, 1.0, 2.4, 0, wr + 0.1, 2.5);
    for (sg = -1; sg <= 1; sg += 2) { gearLeg(trimP, sg * 0.5, 0.95, 0.55, sg * 1.35, wr + 0.1, 0.6); trimP.push(boxPart(0.3, 0.2, 0.9, sg * 1.35, wr * 0.9, 0.35, { col: GREY })); }
    trimP.push(boxPart(0.1, 0.12, 0.5, 0, 0.9, -4.5, { col: GREY }));
    // propeller (spins about Z): blade bar + hub + spinner; separate group
    rotP.push(boxPart(0.17, 2.3, 0.05, 0, 0, 0, { col: [0.07, 0.07, 0.08] }));
    rotP.push(boxPart(0.17, 0.45, 0.06, 0, 1.0, 0.0, { col: [0.9, 0.7, 0.1] }));
    rotP.push(boxPart(0.17, 0.45, 0.06, 0, -1.0, 0.0, { col: [0.9, 0.7, 0.1] }));
    var spin = new THREE.ConeGeometry(0.24, 0.55, 10); spin.rotateX(PI / 2);
    rotP.push({ g: spin, m: mat4(0, 0, 0.3), col: CHROME });
    lampP.push(boxPart(0.22, 0.1, 0.06, 2.6, 2.12, 1.38, { name: 'hl' }));
    lampP.push(boxPart(0.22, 0.1, 0.06, -2.6, 2.12, 1.38, { name: 'hr' }));
    lampP.push(boxPart(0.14, 0.1, 0.06, 0.2, 1.72, -4.7, { name: 'tl' }));
    lampP.push(boxPart(0.14, 0.1, 0.06, -0.2, 1.72, -4.7, { name: 'tr' }));
    lampP.push(boxPart(0.1, 0.08, 0.14, 5.45, 2.2, 0.5, { name: 'nl' }));
    lampP.push(boxPart(0.1, 0.08, 0.14, -5.45, 2.2, 0.5, { name: 'nr' }));
    lampP.push(boxPart(0.1, 0.1, 0.1, 0, 3.12, -4.4, { name: 'nw' }));
    var T = { spec: s, prof: { spokes: 3 }, hoodPivot: null, belt: 1.0, roofY: 2.2, cabZ: 0, hx: 0.5, plane: true };
    finishAir(T, bodyP, trimP, lampP, glassP, slots, wr, tw,
      [[2.6, 2.12, 1.45, 0], [-2.6, 2.12, 1.45, 0], [0.2, 1.72, -4.75, 1], [-0.2, 1.72, -4.75, 1], [5.45, 2.2, 0.5, 6], [-5.45, 2.2, 0.5, 7], [0, 3.12, -4.4, 8]],
      [[2.6, 2.1, 1.4], [-2.6, 2.1, 1.4]]);
    T.rotor = { geo: mergeParts(rotP).geo, pos: [0, 1.2, 4.0], axis: 'z' };
    return T;
  }
  function templateJet(type) {
    var s = SPECS[type], i, sg, low = isLow(), wr = s.wr, tw = 0.2;
    var bodyP = [], trimP = [], lampP = [], glassP = [], GL = [0.12, 0.16, 0.22];
    bodyP.push(ellP(0.98, 0.86, 4.8, 0, 1.7, -0.4, { tone: function (x, y) { return y < 1.2 ? 4 : 0; } }));
    bodyP.push(ellP(0.62, 0.56, 2.5, 0, 1.62, 4.3, { tone: 0 }));
    bodyP.push(ellP(0.2, 0.2, 0.7, 0, 1.6, 6.5, { tone: 1 }));
    for (sg = -1; sg <= 1; sg += 2) {
      bodyP.push(boxPart(0.82, 0.78, 2.7, sg * 1.02, 1.4, 1.5, { tone: 0 }));                         // intakes
      bodyP.push(boxPart(0.7, 0.62, 0.12, sg * 1.02, 1.4, 2.86, { tone: 1 }));
      bodyP.push({ g: new THREE.BoxGeometry(5.4, 0.13, 3.3), m: mat4(sg * 3.3, 1.45, -1.3, 0, sg * 0.55, 0), tone: function (x, y, z) { return Math.abs(x) > 4.7 ? 3 : 0; } }); // swept wing
      bodyP.push({ g: new THREE.BoxGeometry(2.6, 0.15, 4.4), m: mat4(sg * 1.7, 1.45, -1.0, 0, 0, 0), tone: 0 });                              // wing root
      bodyP.push({ g: new THREE.BoxGeometry(3.0, 0.1, 1.7), m: mat4(sg * 2.2, 1.5, -4.5, 0, sg * 0.45, 0), tone: 0 });                         // tail plane
      bodyP.push({ g: new THREE.BoxGeometry(0.1, 2.1, 2.2), m: mat4(sg * 0.95, 2.75, -4.1, 0, 0, -sg * 0.22), tone: 0 });                      // canted fin
      bodyP.push(boxPart(0.1, 0.5, 0.7, sg * 1.02, 3.55, -4.9, { tone: 3 }));
    }
    glassP.push({ g: (function () { var g = new THREE.SphereGeometry(1, low ? 8 : 14, low ? 6 : 10); g.scale(0.5, 0.48, 1.7); return g; })(), m: mat4(0, 2.3, 2.0), col: GL });
    trimP.push(boxPart(0.9, 0.12, 1.4, 0, 2.05, 1.0, { col: DARK }));
    trimP.push(boxPart(0.5, 0.36, 0.5, 0, 2.15, 1.5, { col: INT })); // seat head
    for (sg = -1; sg <= 1; sg += 2) {
      var ex = new THREE.CylinderGeometry(0.48, 0.56, 1.4, low ? 8 : 12); ex.rotateX(PI / 2);
      trimP.push({ g: ex, m: mat4(sg * 0.5, 1.6, -5.2), col: [0.12, 0.12, 0.14] });
      var exi = new THREE.CylinderGeometry(0.36, 0.4, 0.1, low ? 8 : 12); exi.rotateX(PI / 2);
      trimP.push({ g: exi, m: mat4(sg * 0.5, 1.6, -5.9), col: [0.9, 0.35, 0.1] });
      // under-wing pylons + missiles
      trimP.push(boxPart(0.12, 0.3, 1.2, sg * 3.0, 1.25, -0.8, { col: GREY }));
      var ms = new THREE.CylinderGeometry(0.12, 0.12, 2.6, 8); ms.rotateX(PI / 2);
      trimP.push({ g: ms, m: mat4(sg * 3.0, 1.0, -0.6), col: [0.82, 0.82, 0.8] });
      var mt = new THREE.ConeGeometry(0.12, 0.45, 8); mt.rotateX(PI / 2);
      trimP.push({ g: mt, m: mat4(sg * 3.0, 1.0, 0.95), col: [0.75, 0.1, 0.1] });
    }
    var slots = [{ x: 0, y: wr, z: 3.4, front: true }, { x: 1.55, y: wr, z: -0.9, front: false }, { x: -1.55, y: wr, z: -0.9, front: false }];
    gearLeg(trimP, 0, 1.2, 3.3, 0, wr + 0.1, 3.4);
    for (sg = -1; sg <= 1; sg += 2) gearLeg(trimP, sg * 0.9, 1.2, -0.8, sg * 1.55, wr + 0.1, -0.9);
    lampP.push(boxPart(0.2, 0.12, 0.06, 0.3, 1.0, 3.3, { name: 'hl' }));
    lampP.push(boxPart(0.2, 0.12, 0.06, -0.3, 1.0, 3.3, { name: 'hr' }));
    lampP.push(boxPart(0.22, 0.22, 0.06, 0.5, 1.6, -5.93, { name: 'tl' }));
    lampP.push(boxPart(0.22, 0.22, 0.06, -0.5, 1.6, -5.93, { name: 'tr' }));
    lampP.push(boxPart(0.1, 0.08, 0.14, 5.5, 1.5, -2.6, { name: 'nl' }));
    lampP.push(boxPart(0.1, 0.08, 0.14, -5.5, 1.5, -2.6, { name: 'nr' }));
    lampP.push(boxPart(0.1, 0.1, 0.1, 0, 2.6, -3.2, { name: 'nw' }));
    var T = { spec: s, prof: { spokes: 3 }, hoodPivot: null, belt: 1.0, roofY: 2.5, cabZ: 0, hx: 0.5, jet: true };
    finishAir(T, bodyP, trimP, lampP, glassP, slots, wr, tw,
      [[0.3, 1.0, 3.4, 0], [-0.3, 1.0, 3.4, 0], [0.5, 1.6, -5.95, 1], [-0.5, 1.6, -5.95, 1], [5.5, 1.5, -2.6, 6], [-5.5, 1.5, -2.6, 7], [0, 2.6, -3.2, 8]],
      [[0.3, 1.0, 3.4], [-0.3, 1.0, 3.4]]);
    return T;
  }

  function template(type, police) {
    var tk = (police && SPECS[type].boat) ? type + '#police' : type;
    if (TPL[tk]) return TPL[tk];
    if (SPECS[type].bike) return (TPL[type] = templateBike(type));
    if (SPECS[type].atv) return (TPL[type] = templateAtv(type));
    if (SPECS[type].heli) return (TPL[type] = templateHeli(type));
    if (SPECS[type].plane) return (TPL[type] = templatePlane(type));
    if (SPECS[type].jet) return (TPL[type] = templateJet(type));
    if (SPECS[type].jetski) return (TPL[type] = templateJetski(type));
    if (SPECS[type].boat) return (TPL[tk] = templateBoat(type, !!police));
    var s = SPECS[type], P = PROF[type], L = s.L, W = s.W, hw = W / 2, c = s.clear;
    var bodyP = [], hoodP = [], glassP = [], trimP = [], lampP = [], i, sg;
    var cab = P.cab, nC = cab.length;
    var belt = cab[1][1], roofY = cab[1][2], cabZc = (cab[1][0] + cab[nC - 2][0]) / 2;
    var isPolice = type === 'police', stripes = !!P.stripes, open = !!P.open, intC = P.intCol || INT, lightbar = isPolice || !!P.lightbar;
    // --- main body: extruded SIDE PROFILE (rounded roofline via corner cutting, bevelled edges)
    var HT = 0.05, BV = 0.085;
    var bRows = P.body, nB = bRows.length, zLastB = bRows[nB - 1][0];
    var topS = chaikin(bRows.map(function (r) { return [r[0], r[2]]; }), 2);
    var z0 = P.hood[0], zE = min(P.hood[1], zLastB);
    var y0 = polyY(topS, z0), yE = polyY(topS, zE);
    var bp = [[bRows[0][0], bRows[0][1]], [bRows[0][0], topS[0][1]]];
    for (i = 1; i < topS.length; i++) { var tp = topS[i]; if (tp[0] < z0 - 1e-3) bp.push([tp[0], tp[1]]); }
    bp.push([z0, y0], [z0, y0 - HT]);
    for (i = 0; i < topS.length; i++) { var tq = topS[i]; if (tq[0] > z0 + 1e-3 && tq[0] < zE - 1e-3) bp.push([tq[0], tq[1] - HT]); }
    bp.push([zE, yE - HT], [zE, bRows[nB - 1][1]]);
    for (i = nB - 2; i >= 0; i--) bp.push([bRows[i][0], bRows[i][1]]);
    bodyP.push({
      g: extrudeSide(bp, W, BV, stripes ? 10 : 1), tone: function (x, y, z) {
        if (open && abs(x) < hw * 0.9 && z > P.tub[0] - 0.08 && z < P.tub[1] + 0.06 && y > P.tubY - 0.06 && y < P.tubY + 0.28) return 7;
        if (stripes && y > P.stripeY && abs(x) < 0.2 * hw) return 1;
        if (P.band && abs(x) > hw * 0.9 && y > P.band[0] && y < P.band[1]) return P.band[2];
        if (P.bed && abs(x) < hw * 0.93 && z > P.bed[0] && z < P.bed[1] && y > P.bed[2] - 0.05) return 4;
        return 0;
      }
    });
    if (isPolice) for (sg = -1; sg <= 1; sg += 2) bodyP.push(boxPart(0.03, 0.44, 2.8, sg * (hw + 0.004), 0.64, -0.1, { tone: 1 }));
    if (P.cladding) for (sg = -1; sg <= 1; sg += 2) bodyP.push(boxPart(0.04, 0.26, L * 0.78, sg * (hw + 0.004), c + 0.13, 0, { tone: 4 }));
    // --- greenhouse: tinted glass cabin (separate mesh) + painted roof / pillars
    var cabW = W * (P.cabF || 0.82), sill = P.sill || 0, zF0 = cab[0][0], zF1 = cab[nC - 1][0];
    var zG0 = P.glassMinZ !== undefined ? P.glassMinZ : zF0;
    var GT = function (x, y, z) { var t = clamp((y - belt) / (roofY - belt + 0.01), 0, 1); return [0.1 + 0.1 * t, 0.13 + 0.12 * t, 0.17 + 0.17 * t]; };
    function cabTop(zA, zB) {
      var pts = [[zA, interpRow(cab, zA)[2]]];
      for (var q = 0; q < nC; q++) if (cab[q][0] > zA + 1e-3 && cab[q][0] < zB - 1e-3) pts.push([cab[q][0], cab[q][2]]);
      pts.push([zB, interpRow(cab, zB)[2]]);
      return pts;
    }
    var f0 = cab[nC - 1], f1 = cab[nC - 2], r0 = cab[0], r1 = cab[1], px = cabW / 2 - 0.01;
    var tubL = open ? P.tub[1] - P.tub[0] : 0, tubM = open ? (P.tub[1] + P.tub[0]) / 2 : 0;
    if (!open) {
      var topC = chaikin(cabTop(zG0, zF1), 2), gBase = belt + sill;
      var gp = [[zG0, gBase]].concat(topC, [[zF1, gBase]]);
      glassP.push({ g: extrudeSide(gp, cabW, 0.035, 1), col: GT });
      // roof panel following the top of the glass line
      var rsel = topC.filter(function (p) { return p[1] >= roofY - 0.07; });
      if (rsel.length > 1) {
        var rp = rsel.map(function (p) { return [p[0], p[1] + 0.02]; }).concat(rsel.slice().reverse().map(function (p) { return [p[0], p[1] - 0.05]; }));
        bodyP.push({ g: extrudeSide(rp, cabW + 0.05, 0.025, stripes ? 8 : 1), tone: function (x, y, z) { return (stripes && abs(x) < 0.23 * hw) ? 1 : 0; } });
      }
      if (P.glassMinZ !== undefined) { // solid painted rear shell (van box, truck cab back)
        var sp = [[zF0, belt - 0.1]].concat(chaikin(cabTop(zF0, zG0), 1), [[zG0, belt - 0.1]]);
        bodyP.push({ g: extrudeSide(sp, cabW, 0.04, 1) });
      }
      if (sill > 0) bodyP.push({ g: extrudeSide([[zF0, belt - 0.1], [zF1, belt - 0.1], [zF1, belt + sill], [zF0, belt + sill]], cabW, 0.04, 1) });
    } else {
      // open top: raked windscreen with chrome header, doors over the cockpit tub, folded soft-top
      var wz0 = f0[0], wz1 = f1[0], wy1 = f1[2];
      glassP.push({ g: extrudeSide([[wz0, belt], [wz0 + 0.08, belt + 0.02], [wz1 + 0.08, wy1 + 0.01], [wz1, wy1]], cabW, 0.01, 1), col: [0.12, 0.16, 0.2] });
      trimP.push(beamPart(px + 0.02, wy1 + 0.015, wz1 + 0.04, -px - 0.02, wy1 + 0.015, wz1 + 0.04, 0.04, { col: CHROME }));
      for (sg = -1; sg <= 1; sg += 2) {
        bodyP.push(boxPart(0.08, 0.34, tubL, sg * (hw - 0.045), P.tubY + 0.15, tubM));
        trimP.push(boxPart(0.02, 0.24, tubL - 0.12, sg * (hw - 0.095), P.tubY + 0.14, tubM, { col: intC }));
        trimP.push(boxPart(0.09, 0.02, tubL, sg * (hw - 0.045), P.tubY + 0.33, tubM, { col: CHROME }));
      }
      trimP.push(boxPart(cabW * 0.9, 0.13, 0.42, 0, P.tubY + 0.38, P.tub[0] - 0.28, { col: [0.86, 0.84, 0.8] }));
    }
    // pillars
    for (sg = -1; sg <= 1; sg += 2) {
      bodyP.push(beamPart(sg * px, f1[2], f1[0], sg * px, f0[1], f0[0], open ? 0.05 : 0.075));
      if (!P.noC) bodyP.push(beamPart(sg * px, r1[2], r1[0], sg * px, r0[1], r0[0], 0.075));
      if (!P.noB) { var zB = (r1[0] + f1[0]) / 2 - 0.1; bodyP.push(beamPart(sg * px, belt, zB, sg * px, roofY, zB, 0.07)); }
    }
    // --- hood (separate plate on a pivot, pops with damage)
    var hTop = [[z0, y0]];
    for (i = 0; i < topS.length; i++) if (topS[i][0] > z0 + 1e-3 && topS[i][0] < zE - 1e-3) hTop.push(topS[i]);
    hTop.push([zE, yE]);
    var hp2 = hTop.map(function (p) { return [p[0], p[1]]; }).concat(hTop.slice().reverse().map(function (p) { return [p[0], p[1] - 0.09]; }));
    var hg = extrudeSide(hp2, W * 0.9, 0.028, (stripes && type === 'muscle') ? 8 : 1);
    hg.translate(0, -y0, -z0);
    hoodP.push({ g: hg, tone: function (x, y, z) { return (stripes && type === 'muscle' && abs(x) < 0.22 * hw) ? 1 : 0; } });
    if (P.scoop) hoodP.push(boxPart(P.monster ? 0.9 : 0.55, P.monster ? 0.25 : 0.1, 0.8, 0, P.monster ? 0.2 : 0.1, P.scoopZ || 1.0, { tone: 1 }));
    var hoodPivot = [0, y0, z0];
    // --- extras on body
    if (P.wing) {
      var wy = P.wingY !== undefined ? P.wingY : roofY - 0.62;
      bodyP.push(boxPart(W * 0.9, 0.05, 0.36, 0, wy, -L / 2 + 0.2, { tone: 1 }));
      bodyP.push(boxPart(0.06, 0.3, 0.12, hw * 0.55, wy - 0.16, -L / 2 + 0.25, { tone: 1 }));
      bodyP.push(boxPart(0.06, 0.3, 0.12, -hw * 0.55, wy - 0.16, -L / 2 + 0.25, { tone: 1 }));
    }
    if (P.cargo) {
      bodyP.push(boxPart(W * 0.96, 1.75, 3.7, 0, 1.2 + 0.9, -1.2, { tone: 3 }, [3, 3, 6]));
      trimP.push(boxPart(W * 0.98, 0.08, 3.74, 0, 1.2 + 0.03, -1.2, { col: DARK }));
    }
    // --- trim: bumpers, grille, mirrors, skirts, exhaust, chrome, interior, underbody
    var bz = L / 2 - 0.06;
    trimP.push(boxPart(W + 0.06, P.bhh, 0.24, 0, P.by, bz, { col: GREY }, [4, 1, 1]));
    trimP.push(boxPart(W + 0.06, P.bhh, 0.24, 0, P.by, -bz, { col: GREY }, [4, 1, 1]));
    trimP.push(boxPart(W * 0.8, 0.035, 0.03, 0, P.by + P.bhh * 0.15, bz + 0.125, { col: CHROME }));
    trimP.push(boxPart(W * 0.8, 0.035, 0.03, 0, P.by + P.bhh * 0.15, -bz - 0.125, { col: CHROME }));
    var gy = P.hy, gz = L / 2 + 0.012;
    trimP.push(boxPart(W * 0.4, 0.15, 0.03, 0, gy, gz, { col: DARK }));
    for (i = -1; i <= 1; i++) trimP.push(boxPart(W * 0.38, 0.012, 0.035, 0, gy + i * 0.045, gz + 0.005, { col: CHROME }));
    trimP.push(boxPart(W * 0.42, 0.02, 0.04, 0, gy + 0.085, gz + 0.004, { col: CHROME }));
    trimP.push(boxPart(W * 0.9, 0.04, L * 0.96, 0, c + 0.06, 0, { col: DARK }));
    var seatZ = f1[0] - (type === 'truck' ? 0.55 : 0.6), chh = open ? 0.5 : max(0.3, roofY - belt), sx = hw * 0.42;
    var seamF = min(f0[0] - 0.15, L * 0.31 - s.wr - 0.15), fourDoor = !!P.fourDoor;
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.06, 0.1, L * 0.4, sg * (hw * 0.995), c + 0.12, 0, { col: GREY }));
      trimP.push(boxPart(0.14, 0.1, 0.18, sg * (cabW / 2 + 0.1), belt + 0.1, f0[0] - 0.35, { col: DARK }));
      trimP.push(boxPart(0.02, 0.085, 0.16, sg * (cabW / 2 + 0.17), belt + 0.1, f0[0] - 0.35, { col: CHROME }));
      trimP.push(boxPart(0.03, 0.03, 0.08, sg * (cabW / 2 + 0.03), belt + 0.04, f0[0] - 0.3, { col: DARK }));
      var exr = (type === 'muscle' || P.monster) ? 0.07 : (type === 'supercar' ? 0.06 : 0.05), ex = new THREE.CylinderGeometry(exr, exr, 0.3, 8); ex.rotateX(PI / 2);
      trimP.push({ g: ex, m: mat4(sg * hw * (P.exX !== undefined ? P.exX : (type === 'sports' ? 0.3 : 0.62)), c + 0.14, -L / 2 - 0.08), col: CHROME });
      // chrome belt strip + door handles + door seams
      if (!open) trimP.push(boxPart(0.025, 0.022, zF1 - zG0 - 0.15, sg * (cabW / 2 + 0.012), belt + 0.012, (zF1 + zG0) / 2, { col: CHROME }));
      trimP.push(boxPart(0.025, 0.035, 0.16, sg * (hw + 0.012), belt - 0.16, seatZ + 0.25, { col: CHROME }));
      if (type !== 'truck') {
        var seamH = belt - c - 0.17, seamY = (belt + c + 0.13) / 2;
        trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, seamF, { col: DARK }));
        trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, seatZ - 0.4, { col: DARK }));
        if (P.extraSeams) for (var es = 0; es < P.extraSeams.length; es++) trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, P.extraSeams[es], { col: DARK }));
        if (fourDoor) {
          var zR = max(seatZ - 1.3, -L * 0.31 + s.wr + 0.12);
          trimP.push(boxPart(0.012, seamH, 0.018, sg * (hw + 0.004), seamY, zR, { col: DARK }));
          trimP.push(boxPart(0.025, 0.035, 0.16, sg * (hw + 0.012), belt - 0.16, seatZ - 0.62, { col: CHROME }));
        }
      }
      // interior: reclined backrest, headrest, cushion
      var bTop = belt + chh * 0.8 - 0.16, bH = bTop - (belt - 0.35);
      trimP.push({ g: new THREE.BoxGeometry(0.46, bH, 0.12), m: mat4(sg * sx, bTop - bH / 2, seatZ - 0.22, -0.17, 0, 0), col: intC });
      trimP.push(boxPart(0.26, 0.15, 0.1, sg * sx, belt + chh * 0.8 - 0.075, seatZ - 0.27, { col: intC }));
      trimP.push(boxPart(0.46, 0.12, 0.5, sg * sx, (open ? P.tubY + 0.08 : belt - 0.2), seatZ + 0.05, { col: intC }));
    }
    // dashboard, steering wheel (driver sits on +x = left), centre console, rear bench
    var dashY = open ? belt + 0.0 : belt + 0.06, dashZ = open ? P.tub[1] - 0.14 : seatZ + 0.95;
    trimP.push(boxPart(cabW * 0.92, 0.16, 0.32, 0, dashY, dashZ, { col: INT }));
    var sw = new THREE.TorusGeometry(0.17, 0.022, 5, 14);
    trimP.push({ g: sw, m: mat4(sx, belt + 0.14, seatZ + 0.5, -0.5, 0, 0), col: DARK });
    trimP.push(beamPart(sx, belt + 0.14, seatZ + 0.5, sx, dashY - 0.02, dashZ - 0.1, 0.05, { col: DARK }));
    trimP.push(boxPart(0.2, 0.18, 0.7, 0, (open ? P.tubY + 0.08 : belt - 0.05), seatZ + 0.25, { col: DARK }));
    if (!open && !P.noRear && r1[0] < seatZ - 0.9) {
      var rTop = belt + chh * 0.62, rH = rTop - (belt - 0.35);
      trimP.push({ g: new THREE.BoxGeometry(cabW * 0.8, rH, 0.12), m: mat4(0, rTop - rH / 2, seatZ - 1.08, -0.2, 0, 0), col: intC });
      for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.24, 0.13, 0.09, sg * sx, rTop + 0.06, seatZ - 1.12, { col: intC }));
    }
    if (P.rails) for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.05, 0.06, cab[2][0] - cab[1][0] - 0.2, sg * hw * 0.62, roofY + 0.05, (cab[1][0] + cab[2][0]) / 2, { col: DARK }));
    if (P.vent) trimP.push(boxPart(0.7, 0.1, 0.5, 0, roofY + 0.05, -1.0, { col: GREY }));
    if (P.stacks) for (sg = -1; sg <= 1; sg += 2) trimP.push(boxPart(0.1, 1.5, 0.1, sg * (hw + 0.02), 1.9, 0.82, { col: CHROME }));
    var lbZ = P.lbZ !== undefined ? P.lbZ : cabZc;
    if (lightbar) {
      trimP.push(boxPart(1.2, 0.07, 0.4, 0, roofY + 0.04, lbZ, { col: DARK }));
      if (isPolice) trimP.push(boxPart(W * 0.6, 0.3, 0.08, 0, 0.62, L / 2 + 0.16, { col: DARK }));
    }
    addExtras(P, type, s, trimP, bodyP, lampP, { hw: hw, W: W, L: L, c: c, belt: belt, roofY: roofY, cabZc: cabZc, f0: f0, f1: f1, r0: r0, r1: r1, seatZ: seatZ, sx: sx, cabW: cabW });
    // wheel slots + far-LOD wheels appended at the END of the trim mesh
    var wz = L * (type === 'truck' ? 0.3 : 0.31), slots = [], axs = P.axles || [wz, -wz], twd = P.tw || 0.3;
    for (sg = -1; sg <= 1; sg += 2) for (var ax = 0; ax < 2; ax++) slots.push({ x: sg * (W / 2 - (P.monster ? 0.3 : 0.13)), y: s.wr, z: axs[ax], front: ax === 0, dual: (type === 'truck' || !!P.dualRear) && ax === 1 });
    farWheelParts(slots, s.wr, twd, trimP);
    // hood copy appended at the END of the body mesh (drawn instead of the hood mesh at far LOD)
    for (i = 0; i < hoodP.length; i++) {
      var hm = mat4(0, y0, z0); if (hoodP[i].m) hm.multiply(hoodP[i].m);
      bodyP.push({ g: hoodP[i].g, m: hm, tone: hoodP[i].tone, name: i === 0 ? 'hoodCopy' : undefined });
    }
    // --- lamps
    var hx = hw * 0.66, tx = hw * 0.68;
    lampP.push(boxPart(0.36, 0.16, 0.06, hx, P.hy, L / 2 + 0.015, { name: 'hl' }));
    lampP.push(boxPart(0.36, 0.16, 0.06, -hx, P.hy, L / 2 + 0.015, { name: 'hr' }));
    lampP.push(boxPart(0.34, 0.16, 0.06, tx, P.ty, -L / 2 - 0.015, { name: 'tl' }));
    lampP.push(boxPart(0.34, 0.16, 0.06, -tx, P.ty, -L / 2 - 0.015, { name: 'tr' }));
    if (type === 'sports' || type === 'muscle' || type === 'convertible' || P.bar) lampP.push(boxPart(W * 0.5, 0.06, 0.05, 0, P.ty, -L / 2 - 0.02, { name: 'bar' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, hw * 0.87, P.hy - 0.1, L / 2 + 0.012, { name: 'sfl' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, -hw * 0.87, P.hy - 0.1, L / 2 + 0.012, { name: 'sfr' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, hw * 0.87, P.ty - 0.12, -L / 2 - 0.012, { name: 'srl' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, -hw * 0.87, P.ty - 0.12, -L / 2 - 0.012, { name: 'srr' }));
    if (lightbar) {
      lampP.push(boxPart(0.5, 0.14, 0.32, 0.27, roofY + 0.14, lbZ, { name: 'pr' }));
      lampP.push(boxPart(0.5, 0.14, 0.32, -0.27, roofY + 0.14, lbZ, { name: 'pb' }));
    }
    if (P.sign) lampP.push(boxPart(0.56, 0.15, 0.24, 0, roofY + 0.1, cabZc, { name: 'sign' }));
    // glow sprite anchors: [x, y, z, kind] kind 0 head 1 tail 2 sigL 3 sigR 4 polR 5 polB 6 navRed 7 navGreen 8 navWhite
    var glow = [[hx, P.hy, L / 2 + 0.12, 0], [-hx, P.hy, L / 2 + 0.12, 0], [tx, P.ty, -L / 2 - 0.1, 1], [-tx, P.ty, -L / 2 - 0.1, 1],
      [hw * 0.87, P.hy - 0.1, L / 2 + 0.08, 2], [hw * 0.87, P.ty - 0.12, -L / 2 - 0.08, 2], [-hw * 0.87, P.hy - 0.1, L / 2 + 0.08, 3], [-hw * 0.87, P.ty - 0.12, -L / 2 - 0.08, 3]];
    if (lightbar) glow.push([0.27, roofY + 0.24, lbZ, 4], [-0.27, roofY + 0.24, lbZ, 5]);
    // --- plates
    var pg1 = new THREE.PlaneGeometry(0.52, 0.26), pg2 = new THREE.PlaneGeometry(0.52, 0.26); pg2.rotateY(PI);
    var T = { spec: s, prof: P, hoodPivot: hoodPivot, belt: belt, roofY: roofY, cabZ: cabZc, hx: hx, glow: glow, wheels: slots, wheelGeo: wheelGeo(s.wr, P.spokes || 3, P.tw) };
    finishLamps(T, lampP, [{ g: pg1, m: mat4(0, P.by, bz + 0.126) }, { g: pg2, m: mat4(0, P.by + 0.02, -bz - 0.126) }]);
    T.body = mergeParts(bodyP, true); T.hood = mergeParts(hoodP, true); T.trim = mergeParts(trimP);
    T.bodyCut = T.body.ranges.hoodCopy ? T.body.ranges.hoodCopy[0] : Infinity;
    T.trimCut = T.trim.ranges.farW0 ? T.trim.ranges.farW0[0] : Infinity;
    T.glass = glassP.length ? mergeParts(glassP, true).geo : null;
    T.cone = coneGeo([[hx, P.hy, L / 2], [-hx, P.hy, L / 2]]);
    return T;
  }

  // ---- sport bike: painted tank / fairing / tail, frame + engine trim, steering fork group, rider figure
  function templateBike(type) {
    var s = SPECS[type], wr = s.wr, zf = 0.72, zr = -0.7, i, sg;
    var bodyP = [], trimP = [], forkP = [], lampP = [], riderP = [], glassP = [];
    function ell(rx, ry, rz, x, y, z, extra) { var g = new THREE.SphereGeometry(1, 14, 10); g.scale(rx, ry, rz); var p = { g: g, m: mat4(x, y, z) }; if (extra) for (var k in extra) p[k] = extra[k]; return p; }
    bodyP.push(ell(0.21, 0.14, 0.34, 0, 0.93, 0.1));
    bodyP.push({ g: extrudeSide([[0.42, 0.62], [0.8, 0.6], [1.02, 0.8], [0.92, 1.08], [0.62, 1.14], [0.42, 0.98]], 0.5, 0.06, 1) });
    bodyP.push({ g: extrudeSide([[-0.2, 0.42], [0.5, 0.36], [0.64, 0.6], [0.44, 0.8], [0.05, 0.8], [-0.25, 0.62]], 0.44, 0.05, 1), tone: function (x, y) { return y < 0.5 ? 1 : 0; } });
    bodyP.push({ g: extrudeSide([[-0.3, 0.86], [-0.6, 0.84], [-1.02, 1.03], [-1.06, 0.97], [-0.62, 0.72], [-0.3, 0.72]], 0.3, 0.05, 1) });
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(beamPart(sg * 0.12, 0.98, 0.56, sg * 0.15, 0.6, -0.14, 0.06, { col: GREY }));
      trimP.push(beamPart(sg * 0.1, 0.47, -0.1, sg * 0.1, wr, zr, 0.07, { col: GREY }));
      trimP.push(boxPart(0.12, 0.03, 0.05, sg * 0.21, 0.44, -0.16, { col: CHROME }));
      trimP.push(boxPart(0.1, 0.03, 0.05, sg * 0.18, 0.62, -0.5, { col: CHROME }));
    }
    trimP.push(boxPart(0.34, 0.3, 0.42, 0, 0.52, 0.1, { col: DARK }));
    trimP.push(boxPart(0.3, 0.16, 0.24, 0, 0.72, 0.3, { col: GREY }));
    for (i = 0; i < 3; i++) trimP.push(boxPart(0.36, 0.012, 0.18, 0, 0.66 + i * 0.05, 0.33, { col: ALLOY }));
    trimP.push(beamPart(0.13, 0.36, 0.22, 0.16, 0.42, -0.5, 0.07, { col: CHROME }));
    var can = new THREE.CylinderGeometry(0.075, 0.06, 0.42, 10); can.rotateX(PI / 2);
    trimP.push({ g: can, m: mat4(0.17, 0.5, -0.72, 0.35, 0, 0), col: CHROME });
    trimP.push(beamPart(0, 0.8, -0.2, 0, 0.42, -0.45, 0.045, { col: CHROME }));
    trimP.push({ g: extrudeSide([[-0.62, 0.88], [-0.12, 0.86], [0.02, 0.92], [-0.06, 0.97], [-0.62, 0.99]], 0.3, 0.03, 1), col: DARK });
    trimP.push(beamPart(0, 0.74, -0.82, 0, 0.58, -1.0, 0.05, { col: DARK }));
    // steering fork group (local to the front axle pivot)
    for (sg = -1; sg <= 1; sg += 2) {
      forkP.push(beamPart(sg * 0.09, 0, 0, sg * 0.085, 0.66, -0.17, 0.05, { col: CHROME }));
      forkP.push(beamPart(sg * 0.22, 0.76, -0.24, sg * 0.26, 0.9, -0.2, 0.02, { col: DARK }));
      forkP.push(boxPart(0.1, 0.06, 0.02, sg * 0.27, 0.92, -0.2, { col: CHROME }));
      forkP.push(boxPart(0.1, 0.045, 0.045, sg * 0.31, 0.74, -0.26, { col: [0.02, 0.02, 0.02] }));
    }
    forkP.push(boxPart(0.26, 0.05, 0.09, 0, 0.64, -0.16, { col: GREY }));
    forkP.push(beamPart(-0.3, 0.74, -0.26, 0.3, 0.74, -0.26, 0.035, { col: DARK }));
    forkP.push(boxPart(0.13, 0.03, 0.5, 0, wr + 0.06, 0.02, { col: DARK }));
    glassP.push({ g: extrudeSide([[0.8, 1.1], [0.88, 1.12], [0.68, 1.38], [0.6, 1.36]], 0.36, 0.01, 1), col: [0.12, 0.16, 0.2] });
    // lamps
    lampP.push(boxPart(0.2, 0.1, 0.06, 0, 0.92, 0.98, { name: 'hl' }));
    lampP.push(boxPart(0.16, 0.07, 0.05, 0, 0.98, -1.06, { name: 'tl' }));
    lampP.push(boxPart(0.06, 0.04, 0.07, 0.26, 0.86, 0.86, { name: 'sfl' }));
    lampP.push(boxPart(0.06, 0.04, 0.07, -0.26, 0.86, 0.86, { name: 'sfr' }));
    lampP.push(boxPart(0.06, 0.04, 0.06, 0.14, 0.86, -0.98, { name: 'srl' }));
    lampP.push(boxPart(0.06, 0.04, 0.06, -0.14, 0.86, -0.98, { name: 'srr' }));
    var pg = new THREE.PlaneGeometry(0.24, 0.14); pg.rotateY(PI);
    // rider (shown only while someone is riding): leather jacket, jeans, white helmet with dark visor
    var JK = [0.1, 0.1, 0.12], JN = [0.14, 0.2, 0.34], HL = [0.92, 0.92, 0.95], VS = [0.03, 0.03, 0.05], GL = [0.04, 0.04, 0.04], BT = [0.08, 0.06, 0.05];
    riderP.push(boxPart(0.34, 0.16, 0.28, 0, 1.02, -0.3, { col: JN }));
    riderP.push({ g: new THREE.BoxGeometry(0.38, 0.5, 0.22), m: mat4(0, 1.22, -0.155, 0.62, 0, 0), col: JK });
    riderP.push(ell(0.15, 0.15, 0.17, 0, 1.6, 0.07, { col: HL }));
    riderP.push(boxPart(0.2, 0.07, 0.05, 0, 1.6, 0.22, { col: VS }));
    for (sg = -1; sg <= 1; sg += 2) {
      riderP.push(beamPart(sg * 0.2, 1.4, 0.0, sg * 0.27, 1.2, 0.24, 0.1, { col: JK }));
      riderP.push(beamPart(sg * 0.27, 1.2, 0.24, sg * 0.3, 1.07, 0.44, 0.085, { col: JK }));
      riderP.push(boxPart(0.09, 0.09, 0.1, sg * 0.3, 1.06, 0.46, { col: GL }));
      riderP.push(beamPart(sg * 0.13, 1.0, -0.28, sg * 0.21, 0.92, 0.12, 0.14, { col: JN }));
      riderP.push(beamPart(sg * 0.21, 0.92, 0.12, sg * 0.21, 0.5, -0.1, 0.12, { col: JN }));
      riderP.push(boxPart(0.11, 0.1, 0.24, sg * 0.21, 0.46, -0.06, { col: BT }));
    }
    var slots = [{ x: 0, y: wr, z: zf, front: true }, { x: 0, y: wr, z: zr, front: false }];
    farWheelParts(slots, wr, 0.13, trimP);
    var T = { spec: s, prof: { spokes: 5 }, hoodPivot: null, belt: 0.9, roofY: 1.1, cabZ: 0, hx: 0, wheels: slots, wheelGeo: wheelGeo(wr, 5, 0.13), bike: true,
      glow: [[0, 0.92, 1.08, 0], [0, 0.98, -1.12, 1], [0.27, 0.86, 0.92, 2], [0.14, 0.86, -1.04, 2], [-0.27, 0.86, 0.92, 3], [-0.14, 0.86, -1.04, 3]] };
    finishLamps(T, lampP, [{ g: pg, m: mat4(0, 0.62, -1.03) }]);
    T.body = mergeParts(bodyP, true); T.hood = null; T.trim = mergeParts(trimP);
    T.bodyCut = Infinity; T.trimCut = T.trim.ranges.farW0 ? T.trim.ranges.farW0[0] : Infinity;
    T.glass = mergeParts(glassP, true).geo;
    T.fork = mergeParts(forkP).geo;
    T.rider = mergeParts(riderP).geo;
    T.cone = coneGeo([[0, 0.92, 1.0]]);
    return T;
  }

  // ---- speedboat: lofted V-hull (white topsides, painted stripe, antifouling bottom), cockpit, windscreen, outboard on a rudder pivot
  function templateBoat(type, police) {
    var s = SPECS[type], hw = s.W / 2, i, j, sg;
    var bodyP = [], trimP = [], glassP = [], lampP = [], steerP = [];
    var ST = [ // z, halfWidth, gunwaleY, chineY, keelY
      [-3.1, 1.10, 0.76, -0.16, -0.36], [-2.3, 1.17, 0.77, -0.19, -0.41], [-1.1, 1.20, 0.79, -0.2, -0.43], [0.2, 1.19, 0.83, -0.18, -0.41],
      [1.3, 1.08, 0.89, -0.1, -0.33], [2.1, 0.84, 0.96, 0.06, -0.15], [2.7, 0.48, 1.02, 0.32, 0.16], [3.1, 0.04, 1.08, 0.66, 0.62]];
    var FR = [0, 0.25, 0.45, 0.75, 1];
    function sect(r) {
      var h = r[1], yg = r[2], yc = r[3], out = [], t;
      for (t = 0; t < FR.length; t++) out.push([h * (1 - 0.1 * FR[t]), yg + (yc - yg) * FR[t]]);
      out.push([0, r[4]]);
      for (t = FR.length - 1; t >= 0; t--) out.push([-h * (1 - 0.1 * FR[t]), yg + (yc - yg) * FR[t]]);
      return out;
    }
    var hp = [], dp = [];
    function tri(arr, a, b, c) { arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }
    for (i = 0; i < ST.length - 1; i++) {
      var A = sect(ST[i]), B = sect(ST[i + 1]), za = ST[i][0], zb = ST[i + 1][0];
      for (j = 0; j < A.length - 1; j++) {
        var a0 = [A[j][0], A[j][1], za], a1 = [A[j + 1][0], A[j + 1][1], za], b0 = [B[j][0], B[j][1], zb], b1 = [B[j + 1][0], B[j + 1][1], zb];
        tri(hp, a0, b0, b1); tri(hp, a0, b1, a1);
      }
    }
    var S0 = sect(ST[0]), cT = [0, 0.3, ST[0][0]];
    for (j = 0; j < S0.length; j++) { var pA = S0[j], pB = S0[(j + 1) % S0.length]; tri(hp, cT, [pA[0], pA[1], ST[0][0]], [pB[0], pB[1], ST[0][0]]); }
    for (i = 3; i < ST.length - 1; i++) {
      var q0 = ST[i], q1 = ST[i + 1], l0 = [q0[1], q0[2], q0[0]], rr0 = [-q0[1], q0[2], q0[0]], l1 = [q1[1], q1[2], q1[0]], rr1 = [-q1[1], q1[2], q1[0]];
      tri(dp, l0, rr0, rr1); tri(dp, l0, rr1, l1);
    }
    var hullG = new THREE.BufferGeometry(); hullG.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3));
    var deckG = new THREE.BufferGeometry(); deckG.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
    bodyP.push({ g: hullG, tone: function (x, y, z) { return y < 0.0 ? 5 : ((y > 0.36 && y < 0.56) ? 0 : 6); } });
    bodyP.push({ g: deckG, tone: 6 });
    bodyP.push(boxPart(2.12, 0.06, 3.0, 0, 0.3, -1.33, { tone: 8 }));             // teak cockpit sole
    for (sg = -1; sg <= 1; sg += 2) bodyP.push(boxPart(0.06, 0.5, 3.1, sg * 1.1, 0.55, -1.33, { tone: 6 }));
    bodyP.push(boxPart(2.25, 0.55, 0.06, 0, 0.56, 0.18, { tone: 6 }));
    // gunwale caps, bow rail with stanchions
    for (sg = -1; sg <= 1; sg += 2) {
      for (i = 0; i < ST.length - 1; i++) trimP.push(beamPart(sg * ST[i][1], ST[i][2] + 0.02, ST[i][0], sg * ST[i + 1][1], ST[i + 1][2] + 0.02, ST[i + 1][0], 0.07, { col: [0.93, 0.93, 0.94] }));
      for (i = 4; i < ST.length - 1; i++) {
        var hA = max(0.02, ST[i][1] - 0.1), hB = max(0.02, ST[i + 1][1] - 0.1);
        trimP.push(beamPart(sg * hA, ST[i][2] + 0.3, ST[i][0], sg * hB, ST[i + 1][2] + 0.3, ST[i + 1][0] - 0.02, 0.03, { col: CHROME }));
        trimP.push(beamPart(sg * hA, ST[i][2], ST[i][0], sg * hA, ST[i][2] + 0.3, ST[i][0], 0.025, { col: CHROME }));
      }
    }
    // helm, seats, rear bench, windscreen frame, stern light pole
    trimP.push(boxPart(0.7, 0.55, 0.5, 0.5, 0.58, -0.25, { col: [0.92, 0.92, 0.94] }));
    trimP.push(boxPart(0.6, 0.03, 0.26, 0.5, 0.86, -0.32, { col: DARK }));
    trimP.push({ g: new THREE.TorusGeometry(0.16, 0.02, 5, 14), m: mat4(0.5, 0.98, -0.55, -0.6, 0, 0), col: DARK });
    for (sg = -1; sg <= 1; sg += 2) {
      trimP.push(boxPart(0.55, 0.14, 0.55, sg * 0.5, 0.55, -1.05, { col: CREAM }));
      trimP.push({ g: new THREE.BoxGeometry(0.55, 0.5, 0.12), m: mat4(sg * 0.5, 0.82, -1.33, -0.2, 0, 0), col: CREAM });
    }
    trimP.push(boxPart(2.0, 0.2, 0.6, 0, 0.5, -2.45, { col: CREAM }));
    trimP.push(boxPart(2.0, 0.4, 0.12, 0, 0.75, -2.8, { col: CREAM }));
    trimP.push(beamPart(1.05, 1.31, 0.08, -1.05, 1.31, 0.08, 0.04, { col: CHROME }));
    trimP.push(beamPart(0, 0.8, -2.95, 0, 1.7, -2.95, 0.035, { col: CHROME }));
    glassP.push({ g: extrudeSide([[0.25, 0.83], [0.4, 0.84], [0.12, 1.3], [0.04, 1.29]], 2.1, 0.01, 1), col: [0.12, 0.16, 0.2] });
    // outboard motor (rudder pivot at the transom)
    steerP.push(boxPart(0.44, 0.55, 0.6, 0, 0.35, -0.32, { col: [0.05, 0.05, 0.06] }));
    steerP.push(boxPart(0.46, 0.05, 0.62, 0, 0.45, -0.32, { col: [0.75, 0.1, 0.1] }));
    steerP.push(boxPart(0.14, 1.1, 0.2, 0, -0.5, -0.28, { col: GREY }));
    steerP.push(boxPart(0.18, 0.18, 0.42, 0, -1.15, -0.28, { col: GREY }));
    steerP.push(boxPart(0.04, 0.2, 0.15, 0, -1.3, -0.35, { col: GREY }));
    for (i = 0; i < 3; i++) steerP.push(boxPart(0.04, 0.26, 0.08, 0, -1.15, -0.52, { col: ALLOY, m: mat4(0, -1.15, -0.52, 0, 0, i * PI * 2 / 3) }));
    // lamps: bow light, port (red, +x) / starboard (green) nav lights, white stern light
    lampP.push(boxPart(0.18, 0.1, 0.06, 0, 1.12, 2.95, { name: 'hl' }));
    lampP.push(boxPart(0.06, 0.06, 0.1, 1.06, 1.31, 0.12, { name: 'nl' }));
    lampP.push(boxPart(0.06, 0.06, 0.1, -1.06, 1.31, 0.12, { name: 'nr' }));
    lampP.push(boxPart(0.08, 0.08, 0.08, 0, 1.74, -2.95, { name: 'nw' }));
    var bglow = [[0, 1.14, 3.05, 0], [1.08, 1.31, 0.14, 6], [-1.08, 1.31, 0.14, 7], [0, 1.8, -2.95, 8]];
    if (police) { // roof light bar on a post behind the windscreen
      trimP.push(boxPart(0.08, 0.5, 0.08, 0, 1.2, -0.7, { col: DARK }));
      trimP.push(boxPart(1.1, 0.07, 0.3, 0, 1.47, -0.7, { col: DARK }));
      lampP.push(boxPart(0.5, 0.14, 0.3, 0.3, 1.58, -0.7, { name: 'pr' }));
      lampP.push(boxPart(0.5, 0.14, 0.3, -0.3, 1.58, -0.7, { name: 'pb' }));
      bglow.push([0.3, 1.7, -0.7, 4], [-0.3, 1.7, -0.7, 5]);
    }
    var T = { spec: s, prof: {}, hoodPivot: null, belt: 0.8, roofY: 1.3, cabZ: 0, hx: 0, wheels: [], wheelGeo: null, boat: true, glow: bglow };
    finishLamps(T, lampP, []);
    T.body = mergeParts(bodyP, true); T.hood = null; T.trim = mergeParts(trimP);
    T.bodyCut = Infinity; T.trimCut = Infinity;
    T.glass = mergeParts(glassP, true).geo;
    T.steer = { geo: mergeParts(steerP).geo, pos: [0, 0.7, -3.12] };
    T.cone = coneGeo([[0, 1.12, 3.0]]);
    return T;
  }

  function setColors(geo, tone, cols) {
    var n = tone.length, a = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) { var c = cols[tone[i] | 0]; a[i * 3] = c[0]; a[i * 3 + 1] = c[1]; a[i * 3 + 2] = c[2]; }
    geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  function setLamp(geo, range, r, g, b) {
    if (!range) return;
    var a = geo.attributes.color.array, e = (range[0] + range[1]) * 3;
    for (var i = range[0] * 3; i < e; i += 3) { a[i] = r; a[i + 1] = g; a[i + 2] = b; }
  }
  function shadowsOn() { return !Game.settings || Game.settings.shadows !== false; }

  function buildModel(type, color, police) {
    initMaterials();
    var T = template(type, police), s = T.spec, i;
    var root = new THREE.Group(), bodyG = new THREE.Group(); root.add(bodyG);
    var pc = new THREE.Color(color), cargo = new THREE.Color(CARGO[(Math.random() * CARGO.length) | 0]);
    var ic = (T.prof && T.prof.intCol) || INT;
    // tones: 0 paint, 1 black, 2 white, 3 cargo, 4 cladding, 5 boat bottom, 6 hull white, 7 interior tub, 8 teak
    var cols = [[pc.r, pc.g, pc.b], [0.04, 0.04, 0.05], [0.93, 0.93, 0.94], [cargo.r, cargo.g, cargo.b], [0.26, 0.27, 0.3],
      Math.random() < 0.5 ? [0.5, 0.08, 0.08] : [0.08, 0.1, 0.22], [0.95, 0.95, 0.96], ic, [0.55, 0.36, 0.2],
      [0.78, 0.07, 0.09], [0.96, 0.78, 0.1], [0.12, 0.3, 0.7]]; // 9 red, 10 yellow, 11 blue (livery bands)
    var info = { group: root, bodyG: bodyG, spec: s, tpl: T, wheels: [], front: [], pivots: [], casters: [], lampKey: -1, shadow: null, lod: -1, hoodGone: false,
      ls: { head: 0, tail: 0, sl: false, sr: false, pol: 0, nav: 0, dark: false } };
    var metal = (type === 'police' || type === 'van' || type === 'truck' || type === 'bus' || type === 'ambulance' || type === 'icecream' || type === 'pickup') ? 0.15 : (type === 'supercar' || type === 'limo' || type === 'monster') ? 0.5 : 0.4;
    var bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: s.boat ? 0.05 : metal, roughness: s.boat ? 0.35 : 0.28, envMap: M.env, envMapIntensity: 1, side: THREE.DoubleSide });
    info.bodyMat = bodyMat;
    var bGeo = T.body.geo.clone(); setColors(bGeo, T.body.tone, cols);
    var body = new THREE.Mesh(bGeo, bodyMat); bodyG.add(body); info.body = body; info.bodyGeo = bGeo; info.bodySg = T.body.sg; info.casters.push(body);
    if (T.hood) { // hood on a pivot
      var hp = new THREE.Group(); hp.position.set(T.hoodPivot[0], T.hoodPivot[1], T.hoodPivot[2]); bodyG.add(hp);
      var hGeo = T.hood.geo.clone(); setColors(hGeo, T.hood.tone, cols);
      var hood = new THREE.Mesh(hGeo, bodyMat); hp.add(hood); info.hoodPivot = hp; info.hood = hood; info.casters.push(hood); info.hoodGeo = hGeo;
    }
    var tGeo = T.trim.geo.clone();
    var trim = new THREE.Mesh(tGeo, M.trim); bodyG.add(trim); info.trim = trim; info.trimGeo = tGeo; info.casters.push(trim);
    if (T.glass) { var gl = new THREE.Mesh(T.glass, M.glass); bodyG.add(gl); info.glass = gl; }
    var lGeo = T.lamps.geo.clone();
    if (T.plates.length) { // pick a plate cell from the atlas
      var cell = (Math.random() * PLATE_CELLS) | 0, cu = (cell % 4) / 4, cv = 1 - (((cell / 4) | 0) + 1) / 4, uv = lGeo.attributes.uv.array;
      for (i = 0; i < T.plates.length; i++) {
        var pl = T.plates[i];
        for (var j = 0; j < pl.r[1]; j++) { var o = (pl.r[0] + j) * 2; uv[o] = cu + 0.006 + pl.uv[j * 2] * 0.238; uv[o + 1] = cv + 0.006 + pl.uv[j * 2 + 1] * 0.238; }
      }
    }
    var lamps = new THREE.Mesh(lGeo, M.lamp); bodyG.add(lamps); info.lampGeo = lGeo; info.lamps = lamps;
    if (T.cone) { var cone = new THREE.Mesh(T.cone, M.cone); cone.visible = false; cone.frustumCulled = false; bodyG.add(cone); info.cone = cone; }
    // wheels (bike wheels live in the leaning body group)
    var wparent = s.bike ? bodyG : root;
    for (i = 0; i < T.wheels.length; i++) {
      var sl = T.wheels[i], pivot = new THREE.Group();
      pivot.position.set(sl.x, sl.y, sl.z);
      var wm = new THREE.Mesh(T.wheelGeo, M.trim);
      if (sl.x < 0) wm.rotation.y = PI;
      pivot.add(wm); wparent.add(pivot);
      info.wheels.push(wm);
      var rec = { pivot: pivot, mesh: wm, front: sl.front, gone: false, extra: null };
      info.pivots.push(rec);
      if (sl.front) info.front.push(pivot);
      if (sl.dual) { var wm2 = new THREE.Mesh(T.wheelGeo, M.trim); wm2.position.x = -(sl.x > 0 ? 1 : -1) * 0.34; pivot.add(wm2); info.wheels.push(wm2); rec.extra = wm2; }
      if (s.bike && sl.front && T.fork) { var fk = new THREE.Mesh(T.fork, M.trim); pivot.add(fk); info.fork = fk; info.casters.push(fk); }
    }
    if (T.steer) {
      var sgp = new THREE.Group(); sgp.position.set(T.steer.pos[0], T.steer.pos[1], T.steer.pos[2]);
      var om = new THREE.Mesh(T.steer.geo, M.trim); sgp.add(om); bodyG.add(sgp); info.steerG = sgp; info.casters.push(om);
    }
    if (T.rotor) { var rg = new THREE.Group(); rg.position.set(T.rotor.pos[0], T.rotor.pos[1], T.rotor.pos[2]); var rm = new THREE.Mesh(T.rotor.geo, M.trim); rg.add(rm); bodyG.add(rg); info.rotorG = rg; info.rotAxis = T.rotor.axis || 'y'; info.casters.push(rm); }
    if (T.tailRotor) { var tg = new THREE.Group(); tg.position.set(T.tailRotor.pos[0], T.tailRotor.pos[1], T.tailRotor.pos[2]); var tm = new THREE.Mesh(T.tailRotor.geo, M.trim); tg.add(tm); bodyG.add(tg); info.tailG = tg; }
    if (T.rider) { var rd = new THREE.Mesh(T.rider, M.rider); rd.visible = false; bodyG.add(rd); info.rider = rd; info.casters.push(rd); }
    if (!s.boat && !s.heli) {
      var sh = new THREE.Mesh(new THREE.PlaneGeometry((s.span || s.W) * 1.15, s.L * 1.1), M.shadow);
      sh.rotation.x = -PI / 2; sh.position.y = 0.03; root.add(sh); info.shadow = sh;
    }
    applyShadows(info);
    return info;
  }
  function applyShadows(info) {
    var on = shadowsOn();
    for (var i = 0; i < info.casters.length; i++) info.casters[i].castShadow = on;
  }
  // LOD 0 = full detail; LOD 1 = hood + wheels folded into the body / trim draw ranges (saves ~5 draw calls per car)
  function setLod(v, lod) {
    var info = v.info, T = info.tpl;
    if (info.lod === lod) return;
    info.lod = lod;
    info.body.geometry.setDrawRange(0, (info.hood && (lod === 0 || info.hoodGone)) ? T.bodyCut : Infinity);
    if (info.hoodPivot && !info.hoodGone) info.hoodPivot.visible = lod === 0;
    info.trim.geometry.setDrawRange(0, lod === 0 ? T.trimCut : Infinity);
    info.lamps.visible = lod === 0; // far away the shared glow sprites carry the lights
    for (var i = 0; i < info.pivots.length; i++) if (!info.pivots[i].gone) info.pivots[i].pivot.visible = lod === 0;
  }

  // ---------- point-sprite particle systems (1 draw call each) ----------
  var SYS = {}, pReady = false, T = 0, RAIN = 0, camScale = 800;
  function makeSys(n, additive) {
    var geo = new THREE.BufferGeometry();
    var pos = new Float32Array(n * 3), col = new Float32Array(n * 4), siz = new Float32Array(n);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 4));
    geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
    var mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 800 } },
      vertexShader: 'attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vC;\nvoid main(){ vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(aSize*uScale/max(0.1,-mv.z),0.0,300.0); if(aColor.a<0.004) gl_Position=vec4(2.0,2.0,2.0,1.0); }',
      fragmentShader: 'varying vec4 vC; void main(){ vec2 d=gl_PointCoord-0.5; float r=dot(d,d)*4.0; if(r>1.0) discard; float a=1.0-r; a*=a; gl_FragColor=vec4(vC.rgb,a*vC.a); }',
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    var pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 5;
    var parts = [];
    for (var i = 0; i < n; i++) parts.push({ on: false, life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ay: 0, s0: 1, s1: 1, o: 1, r: 1, g: 1, b: 1 });
    return { pts: pts, mat: mat, parts: parts, pos: pos, col: col, siz: siz, geo: geo, cursor: 0, n: n, dirty: false, add: !!additive };
  }
  function spawnP(sys, x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay) {
    if (!sys) return;
    var p = null, n = sys.n;
    for (var i = 0; i < n; i++) { var q = sys.parts[(sys.cursor + i) % n]; if (!q.on) { p = q; sys.cursor = (sys.cursor + i + 1) % n; break; } }
    if (!p) { p = sys.parts[sys.cursor]; sys.cursor = (sys.cursor + 1) % n; }
    p.on = true; p.life = life; p.max = life; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.ay = ay || 0;
    p.s0 = s0; p.s1 = s1; p.o = o; p.r = ((hex >> 16) & 255) / 255; p.g = ((hex >> 8) & 255) / 255; p.b = (hex & 255) / 255;
    sys.dirty = true;
  }
  function smoke(x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay) { spawnP(SYS.smoke, x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay); }
  function fire(x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay) { spawnP(SYS.fire, x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay); }
  function foam(x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay) { spawnP(SYS.foam, x, y, z, vx, vy, vz, hex, life, s0, s1, o, ay); }
  function updateSys(sys, dt) {
    if (!sys || !sys.dirty) return;
    var any = false, ps = sys.parts, pa = sys.pos, ca = sys.col, sa = sys.siz;
    for (var i = 0; i < sys.n; i++) {
      var p = ps[i];
      if (!p.on) continue;
      p.life -= dt;
      if (p.life <= 0) { p.on = false; ca[i * 4 + 3] = 0; sa[i] = 0; continue; }
      any = true;
      var k = 1 - p.life / p.max;
      p.vy += p.ay * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      pa[i * 3] = p.x; pa[i * 3 + 1] = p.y; pa[i * 3 + 2] = p.z;
      sa[i] = p.s0 + (p.s1 - p.s0) * k;
      if (sys.add) { ca[i * 4] = p.r; ca[i * 4 + 1] = p.g * (1 - 0.7 * k); ca[i * 4 + 2] = p.b * (1 - k); }
      else { ca[i * 4] = p.r; ca[i * 4 + 1] = p.g; ca[i * 4 + 2] = p.b; }
      ca[i * 4 + 3] = p.o * (k < 0.15 ? k / 0.15 : (1 - k));
    }
    sys.geo.attributes.position.needsUpdate = true; sys.geo.attributes.aColor.needsUpdate = true; sys.geo.attributes.aSize.needsUpdate = true;
    if (!any) sys.dirty = false;
  }
  // legacy puff API (sparks/debris) -> additive for bright colours else smoke
  function puff(x, y, z, vx, vy, vz, color, life, s0, s1, o) {
    var r = (color >> 16) & 255, g = (color >> 8) & 255;
    if (r > 200 && g > 90) fire(x, y, z, vx, vy, vz, color, life, s0, s1, o, -6); else smoke(x, y, z, vx, vy, vz, color, life, s0, s1, o, 0);
  }

  // ---------- skid marks (ribbon pool in a single mesh) ----------
  var SK_N = 700, SK = null;
  function initSkids() {
    var pos = new Float32Array(SK_N * 4 * 3), birth = new Float32Array(SK_N * 4), edge = new Float32Array(SK_N * 4), idx = new Uint16Array(SK_N * 6), i;
    for (i = 0; i < SK_N; i++) {
      birth[i * 4] = birth[i * 4 + 1] = birth[i * 4 + 2] = birth[i * 4 + 3] = -1e6;
      edge[i * 4] = 0; edge[i * 4 + 1] = 1; edge[i * 4 + 2] = 1; edge[i * 4 + 3] = 0;
      idx[i * 6] = i * 4; idx[i * 6 + 1] = i * 4 + 1; idx[i * 6 + 2] = i * 4 + 2; idx[i * 6 + 3] = i * 4; idx[i * 6 + 4] = i * 4 + 2; idx[i * 6 + 5] = i * 4 + 3;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aBirth', new THREE.BufferAttribute(birth, 1));
    geo.setAttribute('aEdge', new THREE.BufferAttribute(edge, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    var mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uLife: { value: 35 } },
      vertexShader: 'attribute float aBirth; attribute float aEdge; uniform float uTime; uniform float uLife; varying float vA;\nvoid main(){ float age=uTime-aBirth; vA=clamp(1.0-age/uLife,0.0,1.0)*0.55*smoothstep(0.0,0.4,min(aEdge,1.0-aEdge)); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'varying float vA; void main(){ if(vA<0.01) discard; gl_FragColor=vec4(0.03,0.03,0.035,vA); }',
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });
    var mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 2;
    SK = { mesh: mesh, mat: mat, geo: geo, pos: pos, birth: birth, cursor: 0, dirty: false };
    Game.scene.add(mesh);
  }
  function skidQuad(ax, az, bx, bz, cx, cz, dx, dz, gy) { // pL, pR, cR, cL
    var b = SK.cursor * 4, p = SK.pos, y = gy || 0.06;
    p[b * 3] = ax; p[b * 3 + 1] = y; p[b * 3 + 2] = az;
    p[b * 3 + 3] = bx; p[b * 3 + 4] = y; p[b * 3 + 5] = bz;
    p[b * 3 + 6] = cx; p[b * 3 + 7] = y; p[b * 3 + 8] = cz;
    p[b * 3 + 9] = dx; p[b * 3 + 10] = y; p[b * 3 + 11] = dz;
    SK.birth[b] = SK.birth[b + 1] = SK.birth[b + 2] = SK.birth[b + 3] = T;
    SK.cursor = (SK.cursor + 1) % SK_N; SK.dirty = true;
  }

  // ---------- debris (detached wheels / hood) ----------
  var DEB = [];
  var _dp = new THREE.Vector3(), _dq = new THREE.Quaternion(), _ds = new THREE.Vector3();
  function detach(obj, kind, v) {
    if (!Game.scene) return;
    obj.updateMatrixWorld(true);
    obj.matrixWorld.decompose(_dp, _dq, _ds);
    Game.scene.add(obj);
    obj.position.copy(_dp); obj.quaternion.copy(_dq); obj.scale.set(1, 1, 1);
    var a = Math.random() * 6.28, sp = rnd(4, 11);
    DEB.push({ o: obj, kind: kind, vx: v.vel.x + cos(a) * sp, vy: rnd(5, 11), vz: v.vel.z + sin(a) * sp, wx: rnd(-8, 8), wz: rnd(-8, 8), life: 28, gy: kind === 0 ? v.spec.wr : 0.08, bounces: 0 });
  }
  function updateDebris(dt) {
    for (var i = DEB.length - 1; i >= 0; i--) {
      var d = DEB[i], o = d.o;
      d.life -= dt;
      if (d.life <= 0) { if (o.parent) o.parent.remove(o); DEB.splice(i, 1); continue; }
      d.vy -= 22 * dt;
      o.position.x += d.vx * dt; o.position.y += d.vy * dt; o.position.z += d.vz * dt;
      if (o.position.y < d.gy) {
        o.position.y = d.gy;
        if (d.vy < -2.5) { d.vy = -d.vy * 0.35; d.bounces++; } else d.vy = 0;
        d.vx *= 0.93; d.vz *= 0.93; d.wx *= 0.8; d.wz *= 0.8;
      }
      if (d.vy !== 0 || abs(d.vx) + abs(d.vz) > 0.4) {
        if (d.kind === 0) { o.rotation.y = Math.atan2(d.vx, d.vz); if (d.mesh) d.mesh.rotation.x += 6 * dt; o.rotateX(d.wx * dt * 0.3); }
        else { o.rotateX(d.wx * dt); o.rotateZ(d.wz * dt); }
      }
    }
  }

  // ---------- helpers ----------
  function pedPos(p) { return p.pos || (p.mesh && p.mesh.position) || null; }
  var plateId = 1;
  var WL = -0.3, HAS_WATER = false, ENVI = 1;
  function waterAt(x, z) {
    var w = Game.world; if (!w || typeof w.isWater !== 'function') return false;
    try { return !!w.isWater(x, z); } catch (e) { return false; }
  }
  function waterLevel() { var w = Game.world; return (w && typeof w.waterLevel === 'number' && w.waterLevel === w.waterLevel) ? w.waterLevel : -0.3; }
  function groundAt(x, z) {
    var w = Game.world; if (!w || typeof w.groundHeight !== 'function') return 0;
    try { var h = +w.groundHeight(x, z); return h === h ? h : 0; } catch (e) { return 0; }
  }
  function isBoat(type) { return !!(SPECS[type] && SPECS[type].boat); }
  function isBike(type) { return !!(SPECS[type] && SPECS[type].bike); }

  function spawn(type, x, z, yaw, opts) {
    opts = opts || {};
    if (!SPECS[type]) type = 'sedan';
    var s = SPECS[type];
    var pal = s.colors || (type === 'convertible' ? PASTEL : (s.boat ? BOATC : COLORS));
    var polBoat = !!(opts.police && s.boat);
    var color = opts.color != null ? opts.color : ((type === 'police' || polBoat) ? 0xf4f4f4 : pal[(Math.random() * pal.length) | 0]);
    var info = buildModel(type, color, polBoat);
    var v = {
      mesh: info.group, pos: new THREE.Vector3(x || 0, 0, z || 0), yaw: yaw || 0, speed: 0,
      hp: opts.hp || s.hp, maxHp: opts.hp || s.hp, type: type, color: color,
      driver: opts.driver || (type === 'police' && opts.cop ? 'cop' : null),
      control: { throttle: 0, steer: 0, brake: 0, handbrake: false },
      radius: s.W * 0.5 + 0.3, isCop: type === 'police', dead: false,
      // internals
      vel: { x: 0, z: 0 }, vy: 0, slip: 0, steerSm: 0, spec: s, info: info, length: s.L, width: s.W,
      deadTime: 0, fireT: 0, fxT: 0, crashCd: 0, wheelRot: 0, pitch: 0, roll: 0, tumX: 0, tumZ: 0, lastAcc: 0,
      pitchV: 0, rollV: 0, hv: 0, hvV: 0, accSm: 0, yawRate: 0, phase: Math.random() * 6.28, landImp: 0, hvImp: 0,
      engineOn: true, sigDir: 0, sigT: 0, signal: 0, sigMan: 0, sigAuto: 0, sigAutoT: 0, sigYaw0: 0, kQ: false, kZ: false, hornT: 0, dentCd: 0, dentN: 0, hoodDmg: 0, hoodPop: 0, hoodSkew: Math.random() < 0.5 ? 1 : -1,
      sk: [0, 0], skP: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], plate: plateId++,
      // v4
      sinkT: 0, sinkY0: 0, sunk: false, fallen: false, fallSide: 1, lean: 0, wheelie: 0, inWater: false, wakeT: 0, gY: 0
    };
    if (s.bike) v.radius = 0.75;
    if (s.air) { v.thr = 0; v.pAng = 0; v.bank = 0; v.rotorSpeed = 0; v.climb = 0; v.stall = 0; v.control.pitch = 0; v.radius = s.W * 0.5 + 0.8; }
    v.colOffs = s.L > 6.5 ? [s.L * 0.3, 0, -s.L * 0.3] : [s.L * 0.25, -s.L * 0.25];
    if (s.boat) { v.inWater = waterAt(v.pos.x, v.pos.z); v.pos.y = v.inWater ? waterLevel() : 0; v.gY = v.pos.y; }
    if (v.driver === 'cop') v.isCop = true;
    if (polBoat) v.police = true;
    info.group.position.copy(v.pos);
    info.group.rotation.y = v.yaw;
    if (Game.scene) Game.scene.add(info.group);
    Game.state.vehicles.push(v);
    return v;
  }

  function worldCollide(x, z, r) {
    if (!Game.world || !Game.world.collide) return null;
    try { return Game.world.collide(x, z, r); } catch (e) { return null; }
  }

  // ---------- damage / deformation ----------
  function posHash(x, z) { var s = sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); }
  function deform(geo, px, py, pz, ix, iz, rad, amt, sg) {
    var a = geo.attributes.position.array, r2 = rad * rad;
    for (var i = 0; i < a.length; i += 3) {
      var dx = a[i] - px, dy = (a[i + 1] - py) * 1.3, dz = a[i + 2] - pz, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      var f = 1 - d2 / r2; f *= f;
      var n = amt * f * (0.7 + 0.6 * posHash(a[i], a[i + 2]));
      a[i] += ix * n; a[i + 2] += iz * n; a[i + 1] -= n * 0.12;
    }
    geo.attributes.position.needsUpdate = true;
    if (sg) smoothNormals(geo, sg); else geo.computeVertexNormals();
  }
  // world direction (dx,dz) pointing from vehicle toward what it hit
  function dentHit(v, dx, dz, impact) {
    if (v.dentCd > 0 || v.dentN > 18 || !v.info.bodyGeo) return;
    v.dentCd = 0.12; v.dentN++;
    var yaw = v.yaw, fx = sin(yaw), fz = cos(yaw), lx = cos(yaw), lz = -sin(yaw);
    var lf = dx * fx + dz * fz, ll = dx * lx + dz * lz, m = Math.sqrt(lf * lf + ll * ll) || 1;
    lf /= m; ll /= m;
    var s = v.spec, t = 1 / max(abs(lf) / (s.L * 0.5), abs(ll) / (s.W * 0.5), 1e-3);
    var px = ll * t, pz = lf * t, py = s.clear + s.bh * 0.55 + rnd(-0.1, 0.1);
    var amt = min(0.32, 0.06 + impact * 0.018), rad = 0.9 + min(0.8, impact * 0.05);
    deform(v.info.bodyGeo, px, py, pz, -ll, -lf, rad, amt, v.info.bodySg);
    deform(v.info.trimGeo, px, py, pz, -ll, -lf, rad, amt * 0.8);
    if (lf > 0.35) v.hoodDmg = min(1, v.hoodDmg + amt * 1.6);
  }
  // v7 durability. kind: undefined/'bullet' (external callers, e.g. player.js: scaled x0.6),
  // 'crash' (already tuned by caller), 'explosion' (blast: may detonate instantly at hp<=0)
  function damage(v, amount, dx, dz, kind) {
    if (!v || v.dead || !(amount > 0)) return;
    if (kind === undefined || kind === 'bullet') amount *= 0.6;
    if (v.driver === 'player') amount *= 0.75;
    if (v.hp > 0) v.hp -= amount;
    if (dx === undefined && amount >= 12 && v.info) { var a = Math.random() * 6.28; dx = cos(a); dz = sin(a); }
    if (dx !== undefined && amount >= 4) dentHit(v, dx, dz, amount * 0.5);
    if (v.hp <= 0) {
      v.hp = 0;
      if (kind === 'explosion') explode(v); else startBurning(v);
    }
  }
  function startBurning(v) {
    if (v.dead || v.burning) return;
    v.hp = 0; v.burning = true; v.burnT = 6 + Math.random() * 3; v.beepT = 0;
    if (v.spec.bike) bikeFall(v, 12); // rider thrown clear before it can blow up
    emit('vehicleBurning', { vehicle: v });
  }
  function hpFraction(v) { return v && v.maxHp > 0 ? clamp(v.hp / v.maxHp, 0, 1) : 0; }
  function repair(v, amount) {
    if (!v || v.dead || !(amount > 0)) return false;
    var f0 = hpFraction(v);
    v.hp = min(v.maxHp, v.hp + amount);
    var was = v.burning;
    if (v.burning) { v.burning = false; v.burnT = 0; }
    var f1 = hpFraction(v);
    v.hoodDmg *= (f0 >= 1 ? 1 : max(0, 1 - (f1 - f0) * 2)); if (f1 >= 0.999) { v.hoodDmg = 0; v.dentN = 0; }
    v.power = f1 < 0.25 ? 0.75 : 1;
    emit('vehicleRepaired', { vehicle: v, hp: v.hp, extinguished: was });
    return true;
  }

  function ejectPlayer(v, hurt) {
    var st = Game.state;
    if (st.player && st.player.vehicle === v) {
      exitVehicle(true);
      if (hurt && Game.damagePlayer) Game.damagePlayer(hurt, 'explosion');
    } else if (v.driver === 'player') { v.driver = null; }
  }

  // motorbike: hard crash -> bike goes down, rider thrown off (player ejected + damaged)
  function bikeFall(v, impact) {
    if (!v.spec.bike || v.fallen || v.dead) return;
    v.fallen = true; v.fallSide = Math.random() < 0.5 ? 1 : -1;
    v.signal = v.sigMan = v.sigAuto = 0;
    var st = Game.state;
    if (st.player && st.player.vehicle === v) {
      exitVehicle(true);
      if (Game.damagePlayer) Game.damagePlayer(min(60, 6 + impact * 1.8), 'vehicle');
    } else if (v.driver) v.driver = null;
    emit('bikeFall', { vehicle: v, speed: impact });
  }

  // land vehicle in deep water: engine dies, occupant swims out, wreck marked dead (no explosion)
  function drown(v) {
    var st = Game.state;
    v.dead = true; v.burning = false; v.sunk = true; v.hp = 0; v.fireT = 0; v.deadTime = 0; v.engineOn = false;
    v.control.throttle = 0; v.control.steer = 0; v.control.brake = 0; v.control.handbrake = false;
    if (st.player && st.player.vehicle === v) {
      st.player.vehicle = null; v.driver = null;
      if (st.player.pos) { st.player.pos.x = v.pos.x + cos(v.yaw) * (v.width / 2 + 0.8); st.player.pos.z = v.pos.z - sin(v.yaw) * (v.width / 2 + 0.8); st.player.pos.y = WL; }
      emit('vehicleExited', { vehicle: v, reason: 'water' });
    } else if (v.driver) v.driver = null;
  }

  // player damage cap: never more than 40% max hp; never kill a player who was above 30 hp
  function softBlast(d) {
    var p = Game.state.player; if (!p) return d;
    d = min(d, (p.maxHp || 100) * 0.4);
    if (p.hp > 30) d = min(d, p.hp - 1);
    return max(0, d);
  }
  function explode(v) {
    if (v.dead) return;
    v.burning = false; v.burnT = 0;
    v.dead = true; v.deadTime = 0; v.fireT = 40; v.engineOn = false; v.signal = v.sigMan = v.sigAuto = 0;
    v.control.throttle = 0; v.control.steer = 0; v.control.handbrake = false; v.control.brake = 0.1;
    var hadPlayer = v.driver === 'player';
    if (hadPlayer) ejectPlayer(v, softBlast(rnd(25, 30)));
    v.driver = null;
    v.vy = 7 + Math.random() * 3;
    v.tumX = rnd(-2, 2); v.tumZ = rnd(-3, 3);
    var info = v.info, i;
    // wreck: blacken, crumple, blow out windows, pop hood + wheels off
    info.bodyMat.color.setHex(0x1c1c1c);
    if (info.glass) info.glass.visible = false;
    if (info.cone) info.cone.visible = false;
    if (info.rider) info.rider.visible = false;
    setLod(v, 0);
    for (i = 0; i < 6; i++) {
      var a = Math.random() * 6.28, s = v.spec;
      v.dentCd = 0; v.dentN = 0;
      dentHit(v, cos(a), sin(a), rnd(6, 14));
    }
    v.dentN = 99;
    if (Game.scene) {
      v.mesh.position.copy(v.pos); v.mesh.rotation.y = v.yaw;
      if (info.hoodPivot) { info.hoodPivot.visible = true; detach(info.hoodPivot, 1, v); info.hoodGone = true; info.body.geometry.setDrawRange(0, info.tpl.bodyCut); }
      var np = info.pivots.length, idx = [];
      for (i = 0; i < np; i++) idx.push(i);
      idx.sort(function () { return Math.random() - 0.5; });
      var nw = min(np, (np > 2 ? 2 : 1) + ((Math.random() * 2) | 0));
      for (i = 0; i < nw; i++) { var rec = info.pivots[idx[i]]; rec.gone = true; rec.pivot.visible = true; detach(rec.pivot, 0, v); DEB[DEB.length - 1].mesh = rec.mesh; }
    }
    v.vel.x += rnd(-3, 3); v.vel.z += rnd(-3, 3);
    updateLamps(v, Game.state.timeOfDay != null ? Game.state.timeOfDay : 0.5);
    emit('explosion', { pos: v.pos.clone() });
    for (i = 0; i < 26; i++) {
      var an = Math.random() * 6.28, sp = rnd(2, 9);
      if (i % 3 !== 2) fire(v.pos.x, 0.8 + Math.random(), v.pos.z, cos(an) * sp * 0.6, rnd(2, 8), sin(an) * sp * 0.6, i % 3 === 0 ? 0xffee66 : 0xff7722, rnd(0.5, 1.2), rnd(1.5, 2.5), rnd(3, 5.5), 0.95, 0);
      else smoke(v.pos.x, 1 + Math.random(), v.pos.z, cos(an) * sp * 0.4, rnd(2, 6), sin(an) * sp * 0.4, 0x222222, rnd(1.6, 2.8), 1.5, rnd(4, 7), 0.85, 0.5);
    }
    // blast damage
    var R = 8, st = Game.state;
    for (i = 0; i < st.vehicles.length; i++) {
      var o = st.vehicles[i];
      if (o === v || o.dead) continue;
      var d = Math.sqrt((o.pos.x - v.pos.x) * (o.pos.x - v.pos.x) + (o.pos.z - v.pos.z) * (o.pos.z - v.pos.z));
      if (d < R) {
        var nx = (o.pos.x - v.pos.x) / (d || 1), nz = (o.pos.z - v.pos.z) / (d || 1);
        damage(o, (1 - d / R) * 120, -nx, -nz, 'explosion');
        o.vel.x += nx * 8; o.vel.z += nz * 8;
      }
    }
    var lists = [st.peds, st.cops];
    for (var li = 0; li < 2; li++) {
      var arr = lists[li]; if (!arr) continue;
      for (var pi = 0; pi < arr.length; pi++) {
        var p = arr[pi], pp = pedPos(p); if (!pp || p.alive === false || p.state === 'dead') continue;
        var dd = Math.sqrt((pp.x - v.pos.x) * (pp.x - v.pos.x) + (pp.z - v.pos.z) * (pp.z - v.pos.z));
        if (dd < R && p.takeHit) p.takeHit((1 - dd / R) * 120 + 20, 'explosion');
      }
    }
    if (st.player && st.player.pos && !st.player.vehicle && !hadPlayer) {
      var dp = Math.sqrt((st.player.pos.x - v.pos.x) * (st.player.pos.x - v.pos.x) + (st.player.pos.z - v.pos.z) * (st.player.pos.z - v.pos.z));
      if (dp < 6 && Game.damagePlayer) Game.damagePlayer(softBlast((1 - dp / 6) * 35), 'explosion');
    }
    emit('crime', { severity: 2 });
  }

  // ---------- enter / exit / horn ----------
  function tryEnter() {
    var st = Game.state;
    if (!st.player || st.player.vehicle || !st.player.pos) return null;
    var pp = st.player.pos, best = null, bd = 4;
    st.vehicles.forEach(function (v) {
      if (v.dead || v.sinkT > 0) return;
      var d = Math.sqrt((v.pos.x - pp.x) * (v.pos.x - pp.x) + (v.pos.z - pp.z) * (v.pos.z - pp.z)) - v.width * 0.35;
      if (d < bd) { bd = d; best = v; }
    });
    if (!best) return null;
    var prev = best.driver;
    best.driver = 'player';
    best.control.throttle = 0; best.control.steer = 0; best.control.brake = 0; best.control.handbrake = false;
    best.signal = best.sigMan = best.sigAuto = 0; best.kQ = best.kZ = true;
    best.fallen = false; // pick the bike back up
    st.player.vehicle = best;
    if (prev === 'ai' || prev === 'cop') emit('crime', { severity: prev === 'cop' ? 3 : 2 });
    emit('vehicleEntered', { vehicle: best });
    if (best.spec.air) { best.thr = 0; emit('killFeed', { text: (best.spec.jet ? '噴射機' : '螺旋槳飛機') + '：W/S 油門、A/D 滾轉轉彎、↑ 壓機頭／↓ 拉起機頭、空白鍵剎車；速度超過 ' + ((best.spec.vStall * 1.1) | 0) + ' 才能拉起離地，F 下車（需停穩）' }); }
    return best;
  }

  function exitVehicle(force) {
    var st = Game.state, v = st.player && st.player.vehicle;
    if (!v) return null;
    if (!force && v.spec.heli && (v.pos.y - (v.gY || 0) > 1.6 || abs(v.speed) > 5 || v.roof)) { emit('vehicleExitDenied', { vehicle: v, reason: v.roof ? 'roof' : 'airborne' }); return null; }
    if (!force && v.spec.air && (v.pos.y - (v.gY || 0) > 0.8 || abs(v.speed) > 4)) { emit('vehicleExitDenied', { vehicle: v, reason: abs(v.speed) > 4 && v.pos.y - (v.gY || 0) <= 0.8 ? 'fast' : 'airborne' }); emit('killFeed', { text: '飛機必須停在地面且速度低於 4 才能下車（空白鍵剎車）' }); return null; }
    var lx = cos(v.yaw), lz = -sin(v.yaw);
    var fx = sin(v.yaw), fz = cos(v.yaw);
    var off = v.width / 2 + 1.0;
    var cands = [[lx, lz, off], [-lx, -lz, off], [-fx, -fz, v.length / 2 + 1.2], [fx, fz, v.length / 2 + 1.2]];
    var pick = null, i, c, x, z;
    if (v.spec.boat && HAS_WATER) { // prefer stepping onto a dock / beach if one is close
      for (var r = 0; r < 3 && !pick; r++) for (i = 0; i < cands.length; i++) {
        c = cands[i]; x = v.pos.x + c[0] * (c[2] + r * 1.5); z = v.pos.z + c[1] * (c[2] + r * 1.5);
        if (!waterAt(x, z) && !worldCollide(x, z, 0.5)) { pick = { x: x, z: z }; break; }
      }
    }
    for (i = 0; i < cands.length && !pick; i++) {
      c = cands[i]; x = v.pos.x + c[0] * c[2]; z = v.pos.z + c[1] * c[2];
      if (!worldCollide(x, z, 0.5)) { pick = { x: x, z: z }; break; }
    }
    if (!pick) pick = { x: v.pos.x + lx * off, z: v.pos.z + lz * off };
    if (st.player.pos) { st.player.pos.x = pick.x; st.player.pos.z = pick.z; st.player.pos.y = (HAS_WATER && waterAt(pick.x, pick.z)) ? WL : groundAt(pick.x, pick.z); if ((v.spec.heli || v.spec.air) && v.pos.y - (v.gY || 0) > 1.6) st.player.pos.y = v.pos.y; }
    st.player.vehicle = null;
    v.driver = null; v.signal = v.sigMan = v.sigAuto = 0; v.sigAutoT = 0;
    v.control.throttle = 0; v.control.steer = 0; v.control.brake = 0.5; v.control.handbrake = false;
    emit('vehicleExited', { vehicle: v });
    return v;
  }

  function honk(v) {
    if (!v || v.dead) return;
    v.hornT = 0.35;
    emit('honk', { pos: v.pos.clone(), type: v.type });
  }

  // ---------- physics ----------
  function readPlayerInput(v, dt) {
    var k = Game.input && Game.input.keys; if (!k) return;
    var c = v.control;
    var fwd = k['KeyW'] || k['ArrowUp'], back = k['KeyS'] || k['ArrowDown'];
    var left = k['KeyA'] || k['ArrowLeft'], right = k['KeyD'] || k['ArrowRight'];
    c.throttle = 0; c.brake = 0;
    if (fwd && !back) { c.throttle = 1; }
    else if (back && !fwd) {
      if (v.speed > 1.5) { c.brake = 1; } else { c.throttle = -1; }
    }
    c.steer = (left ? 1 : 0) - (right ? 1 : 0); // + = left (yaw increases)
    c.handbrake = !!k['Space'];
    // turn signals: Q = left toggle, Z = right toggle; auto blink when steering hard at low speed
    var qd = !!k['KeyQ'], zd = !!k['KeyZ'];
    if (qd && !v.kQ) { v.sigMan = v.sigMan === -1 ? 0 : -1; v.sigYaw0 = v.yaw; }
    if (zd && !v.kZ) { v.sigMan = v.sigMan === 1 ? 0 : 1; v.sigYaw0 = v.yaw; }
    v.kQ = qd; v.kZ = zd;
    var spd0 = abs(v.speed);
    if (abs(c.steer) > 0.6 && spd0 > 0.8 && spd0 < 12) { v.sigAuto = c.steer > 0 ? -1 : 1; v.sigAutoT = 1.1; }
    else if (v.sigAutoT > 0) { v.sigAutoT -= dt; if (v.sigAutoT <= 0) v.sigAuto = 0; }
    if (v.sigMan && abs(Math.atan2(sin(v.yaw - v.sigYaw0), cos(v.yaw - v.sigYaw0))) > 1.0 && abs(c.steer) < 0.25) v.sigMan = 0; // self-cancel after the turn
    v.signal = v.sigMan || v.sigAuto;
    v.hornT -= dt;
    if (k['KeyH'] && v.hornT <= 0) honk(v);
  }

  // ---------- v8.6 fixed-wing input: W/S throttle (persistent), A/D (or Left/Right) roll+turn, ArrowUp nose down / ArrowDown nose up, Space wheel brake ----------
  function readPlaneInput(v, dt) {
    var k = Game.input && Game.input.keys; if (!k) return;
    var c = v.control;
    c.throttle = ((k['KeyW']) ? 1 : 0) - ((k['KeyS']) ? 1 : 0);
    c.steer = ((k['KeyA'] || k['ArrowLeft']) ? 1 : 0) - ((k['KeyD'] || k['ArrowRight']) ? 1 : 0);
    c.pitch = (k['ArrowDown'] ? 1 : 0) - (k['ArrowUp'] ? 1 : 0); // + = nose up (pull back)
    c.brake = k['Space'] ? 1 : 0; c.handbrake = false; c.lift = 0;
    v.hornT -= dt;
    if (k['KeyH'] && v.hornT <= 0) honk(v);
  }

  // ---------- v8.4 helicopter flight model ----------
  // Controls (player): W/S forward/back, A/D yaw, Space climb, Shift descend. Rotors spool up only with a pilot; lift needs rotorSpeed > 0.6.
  function roofTop(x, z, r) { // tallest collider footprint overlapping (x,z) +- r; null when none
    var w = Game.world, cs = w && w.colliders, best = null;
    if (!cs) return null;
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (x >= c.minX - r && x <= c.maxX + r && z >= c.minZ - r && z <= c.maxZ + r) {
        var h = +c.h; if (!(h > 0)) h = 6;
        if (best === null || h > best) best = h;
      }
    }
    return best;
  }
  function heliGround(v) {
    var x = v.pos.x, z = v.pos.z, g = waterAt(x, z) ? WL : groundAt(x, z);
    if (worldCollide(x, z, 0.05)) { var rt = roofTop(x, z, 0); if (rt !== null && v.pos.y >= rt - 0.8) g = max(g, rt); }
    v.roof = g > groundAt(x, z) + 1.2 && !waterAt(x, z);
    return g;
  }
  function readHeliInput(v, dt) {
    var k = Game.input && Game.input.keys; if (!k) return;
    var c = v.control;
    var fwd = k['KeyW'] || k['ArrowUp'], back = k['KeyS'] || k['ArrowDown'], left = k['KeyA'] || k['ArrowLeft'], right = k['KeyD'] || k['ArrowRight'];
    c.throttle = (fwd && !back) ? 1 : ((back && !fwd) ? -1 : 0);
    c.steer = (left ? 1 : 0) - (right ? 1 : 0);
    c.lift = (k['Space'] ? 1 : 0) - ((k['ShiftLeft'] || k['ShiftRight']) ? 1 : 0);
    c.brake = 0; c.handbrake = false;
    v.hornT -= dt;
    if (k['KeyH'] && v.hornT <= 0) honk(v);
  }
  function stepHeli(v, dt) {
    if (v.sinkT > 0) return;
    var s = v.spec, c = v.control, pilot = !!v.driver && !v.dead;
    var rs0 = v.rotorSpeed || 0;
    v.rotorSpeed = rs0 + clamp((pilot ? 1 : 0) - rs0, -(v.dead ? 0.6 : 0.2) * dt, 0.3 * dt);
    var rs = v.rotorSpeed, gY = heliGround(v); v.gY = gY;
    var alt = v.pos.y - gY, pw = v.power || 1;
    var power = v.dead ? 0 : clamp((rs - 0.6) / 0.3, 0, 1) * pw;
    var lift = pilot ? clamp(c.lift || 0, -1, 1) : 0;
    var vyT = lift > 0 ? 11 * lift : 9 * lift * clamp((alt - 0.4) / 7, 0.2, 1); // flares out near the ground
    if (alt <= 0.03 && lift <= 0) vyT = 0;
    if (v.pos.y > 300 && vyT > 0) vyT = 0;
    v.vy += (vyT - v.vy) * min(1, dt * 2.4) * power;
    v.vy -= 24 * dt * (1 - power);
    v.vy = clamp(v.vy, -45, 16);
    v.pos.y += v.vy * dt;
    if (v.pos.y <= gY) {
      var imp = -v.vy;
      if (imp > 6 && !v.dead) { damage(v, (imp - 6) * 30, undefined, undefined, 'crash'); crashEffects(v, imp, v.pos.x, v.pos.z); if (v.burning && imp > 5) explode(v); }
      if (imp > 1) v.landImp = max(v.landImp, imp * 0.6);
      v.vy = (v.dead && imp > 7) ? imp * 0.18 : 0;
      v.pos.y = gY; alt = 0;
    }
    var yaw = v.yaw, fx = sin(yaw), fz = cos(yaw), lx = cos(yaw), lz = -sin(yaw);
    var vf = v.vel.x * fx + v.vel.z * fz, vl = v.vel.x * lx + v.vel.z * lz, vf0 = vf;
    var airborne = alt > 0.45, fly = airborne && power > 0.25 && pilot;
    var thr = pilot ? clamp(c.throttle || 0, -1, 1) : 0;
    if (fly) {
      var ms = s.maxSpeed * pw, tg = thr > 0 ? ms * thr : ms * 0.35 * thr, a = s.accel * (thr === 0 ? 1.3 : 1);
      vf += clamp(tg - vf, -a * dt * 1.3, a * dt);
      vl *= Math.exp(-1.2 * dt);
    } else {
      var gd = Math.exp(-(airborne ? 0.3 : (v.dead ? 3 : 6)) * dt);
      vf *= gd; vl *= gd;
    }
    var steerT = pilot ? clamp(c.steer || 0, -1, 1) : 0, rate = abs(steerT) > abs(v.steerSm) || steerT * v.steerSm < 0 ? 4 : 6;
    v.steerSm += clamp(steerT - v.steerSm, -rate * dt, rate * dt);
    var yawRate = v.steerSm * s.steer * (fly ? 1 : ((pilot && power > 0.9) ? 0.35 : 0));
    v.yaw += yawRate * dt; v.yawRate = yawRate;
    v.vel.x = fx * vf + lx * vl; v.vel.z = fz * vf + lz * vl;
    v.speed = vf; v.slip = vl; v.climb = v.vy; v.lastAcc = (vf - vf0) / max(dt, 1e-4);
    v.pos.x += v.vel.x * dt; v.pos.z += v.vel.z * dt;
  }
  function collideHeli(v) {
    if (!Game.world || !Game.world.collide || v.sunk) return;
    var offs = [1.5, -0.4, -3.4], rr = [1.25, 1.25, 0.6];
    for (var i = 0; i < offs.length; i++) {
      var px = v.pos.x + sin(v.yaw) * offs[i], pz = v.pos.z + cos(v.yaw) * offs[i];
      var c = worldCollide(px, pz, rr[i]);
      if (!c || c.nx === undefined) continue;
      var top = roofTop(px, pz, rr[i]);
      if (top === null) top = 6;
      if (v.pos.y > top + 0.25) continue; // skids clear the roof
      var pen = c.pen > 0 ? c.pen : 0.01;
      v.pos.x += c.nx * pen; v.pos.z += c.nz * pen;
      var vn = v.vel.x * c.nx + v.vel.z * c.nz;
      if (vn < 0) {
        v.vel.x -= 1.3 * vn * c.nx; v.vel.z -= 1.3 * vn * c.nz;
        var impact = -vn;
        if (impact > 3) {
          if (!v.dead) damage(v, (impact - 4) * 12, undefined, undefined, 'crash');
          crashEffects(v, impact, px, pz);
        }
      }
    }
  }

  // ---------- v8.6 fixed-wing flight model ----------
  // v.speed = airspeed (>= 0, along the nose), v.thr = throttle setting 0..1 (persistent; W up / S down), v.pAng = pitch (+ nose up), v.bank = roll (+ left).
  // Below s.vStall lift fades (sink + nose drops); on the ground the nose only lifts once speed >= 1.08 * vStall. Touchdown: vertical speed / bank / nose-down angle decide damage.
  function planeGround(v) { var x = v.pos.x, z = v.pos.z; return waterAt(x, z) ? WL : groundAt(x, z); }
  function stepPlane(v, dt) {
    if (v.sinkT > 0) return;
    var s = v.spec, c = v.control, pilot = !!v.driver && !v.dead, vSt = s.vStall;
    var gY = planeGround(v); v.gY = gY;
    var alt = v.pos.y - gY, fx = sin(v.yaw), fz = cos(v.yaw);
    if (v.dead) { // wreck: ballistic, tumbles (visuals), skids to a halt
      v.thr = 0; v.rotorSpeed = max(0, (v.rotorSpeed || 0) - dt * 0.8);
      v.vy -= 24 * dt; v.pos.y += v.vy * dt;
      var grd = v.pos.y <= gY;
      if (grd) { v.vy = v.vy < -6 ? -v.vy * 0.2 : 0; v.pos.y = gY; }
      var gd = Math.exp(-(grd ? 2.5 : 0.12) * dt);
      v.vel.x *= gd; v.vel.z *= gd;
      v.speed = v.vel.x * fx + v.vel.z * fz; v.slip = 0; v.pAng = 0; v.bank = 0; v.climb = v.vy;
      v.pos.x += v.vel.x * dt; v.pos.z += v.vel.z * dt;
      return;
    }
    var burning = !!v.burning, pw = v.power || 1;
    var thrIn = pilot ? clamp(c.throttle || 0, -1, 1) : 0;
    if (pilot && !burning) v.thr = clamp((v.thr || 0) + thrIn * 0.5 * dt, 0, 1);
    else v.thr = max(0, (v.thr || 0) - (burning ? 0.08 : 0.5) * dt);
    var thr = v.thr * pw;
    v.rotorSpeed += ((pilot ? 0.25 + 0.75 * v.thr : 0) - v.rotorSpeed) * min(1, dt * 2);
    var pitchIn = (pilot && !burning) ? clamp(c.pitch || 0, -1, 1) : 0;
    var steerIn = (pilot && !burning) ? clamp(c.steer || 0, -1, 1) : 0;
    var brake = pilot ? clamp(c.brake || 0, 0, 1) : 1;
    var spd = max(0, v.speed), spd0 = spd, yawRate = 0;
    var rate = abs(steerIn) > abs(v.steerSm) || steerIn * v.steerSm < 0 ? 6 : 8;
    v.steerSm += clamp(steerIn - v.steerSm, -rate * dt, rate * dt);
    var onG = alt <= 0.06 && v.vy <= 0.3, a, tgt = thr * s.maxSpeed;
    if (onG) {
      var vRot = vSt * 1.08;
      v.pos.y = gY; v.vy = 0;
      if (tgt > spd + 0.2 && thr > 0.02) a = min(s.accel, (tgt - spd) * 0.7 + 1.0); else a = -(1.6 + spd * 0.05);
      a -= s.brakeD * brake;
      spd = max(0, spd + a * dt);
      yawRate = steerIn * 0.95 * (0.3 + 0.7 * min(1, spd / 6)) / (1 + spd / (vSt * 0.8));
      v.bank += (0 - v.bank) * min(1, dt * 6);
      if (spd >= vRot) v.pAng += pitchIn * 0.6 * dt; else v.pAng += (0 - v.pAng) * min(1, dt * 3);
      if (pitchIn <= 0.05) v.pAng *= Math.exp(-0.9 * dt);
      v.pAng = clamp(v.pAng, 0, 0.4);
      if (v.pAng > 0.06 && spd >= vRot * 0.98) { v.vy = max(0.35, spd * sin(v.pAng)); v.pos.y += v.vy * dt; } // rotate: lift-off
      v.stall = 0;
    } else {
      var liftK = clamp((spd - vSt * 0.72) / (vSt * 0.28), 0, 1);
      var auth = clamp((spd - vSt * 0.45) / (vSt * 0.55), 0.15, 1.2);
      v.pAng += pitchIn * 0.8 * auth * dt;
      if (pitchIn === 0) v.pAng *= Math.exp(-0.32 * dt); // gentle auto-level
      if (liftK < 1 && v.pAng > -0.6) v.pAng -= (1 - liftK) * 0.8 * dt; // stalled: nose drops
      if (burning) v.pAng += (-0.6 - v.pAng) * min(1, dt * 0.5);
      if (v.pos.y > 360 && v.pAng > 0) v.pAng *= Math.exp(-3 * dt);
      v.pAng = clamp(v.pAng, -1.0, 0.8);
      a = clamp((tgt - spd) * 0.5, -4.5, s.accel) - sin(v.pAng) * 15 - 3 * brake * (pilot ? 1 : 0);
      spd = max(0, spd + a * dt);
      var vyT = spd * sin(v.pAng) - (1 - liftK) * 26;
      v.vy += (vyT - v.vy) * min(1, dt * 3);
      var bankT = steerIn * 0.95 * (0.3 + 0.7 * liftK);
      v.bank += (bankT - v.bank) * min(1, dt * 2.4);
      var turnK = clamp(vSt * 1.5 / max(spd, 1), 0.45, 1);
      yawRate = clamp(sin(v.bank) * 1.2 * turnK * (0.4 + 0.6 * liftK), -1.2, 1.2);
      v.pos.y += v.vy * dt;
      var stl = liftK < 0.8 && alt > 1.5 ? 1 : 0;
      if (stl && !v.stall && v.driver === 'player' && (v.stallCd || 0) <= 0) { v.stallCd = 4; emit('killFeed', { text: '失速警告！壓下機頭（↑）並加油門（W）' }); }
      v.stall = stl;
      if (v.pos.y <= gY) { // touchdown
        var imp = max(0, -v.vy), dmg = 0;
        dmg += imp > 5 ? (imp - 5) * 24 : 0;
        if (imp > 1) { dmg += abs(v.bank) > 0.4 ? (abs(v.bank) - 0.4) * 60 : 0; dmg += v.pAng < -0.12 ? (-0.12 - v.pAng) * 90 : 0; }
        v.pos.y = gY; v.vy = 0; v.pAng = max(0, v.pAng) * 0.4; v.bank *= 0.3;
        if (imp > 1.5) v.landImp = max(v.landImp, imp * 0.5);
        if (imp > 6) crashEffects(v, imp, v.pos.x, v.pos.z);
        if (imp > 13 || burning) { explode(v); return; }
        if (dmg > 0) {
          damage(v, dmg, undefined, undefined, 'crash');
          if (v.driver === 'player' && dmg > 20 && Game.damagePlayer) Game.damagePlayer(min(25, dmg * 0.15), 'vehicle');
          if (v.dead || v.burning) emit('killFeed', { text: '著陸過猛！飛機受損' });
        }
        if (waterAt(v.pos.x, v.pos.z) && imp > 3) damage(v, imp * 10, undefined, undefined, 'crash');
      }
    }
    if (v.stallCd > 0) v.stallCd -= dt;
    v.yaw += yawRate * dt; v.yawRate = yawRate;
    fx = sin(v.yaw); fz = cos(v.yaw);
    var hs = alt <= 0.06 && v.vy <= 0.3 ? spd : spd * cos(v.pAng);
    v.vel.x = fx * hs; v.vel.z = fz * hs;
    v.speed = spd; v.slip = 0; v.climb = v.vy; v.lastAcc = (spd - spd0) / max(dt, 1e-4);
    v.pos.x = clamp(v.pos.x + v.vel.x * dt, -1600, 1600); v.pos.z = clamp(v.pos.z + v.vel.z * dt, -1600, 1600);
  }
  function collidePlane(v) {
    if (!Game.world || !Game.world.collide || v.sunk || v.dead) return;
    var s = v.spec, alt = v.pos.y - (v.gY || 0), fx = sin(v.yaw), fz = cos(v.yaw), lx = cos(v.yaw), lz = -sin(v.yaw), ground = alt < 0.6;
    var pts = [[0, s.L * 0.42, 1.2], [0, 0, 1.5], [0, -s.L * 0.4, 1.0], [s.span * 0.42, 0, 0.9], [-s.span * 0.42, 0, 0.9]];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], px = v.pos.x + fx * p[1] + lx * p[0], pz = v.pos.z + fz * p[1] + lz * p[0];
      var c = worldCollide(px, pz, p[2]);
      if (!c || c.nx === undefined) continue;
      var top = roofTop(px, pz, p[2]); if (top === null) top = 6;
      if (v.pos.y > top + 0.3) continue; // clears the roof
      var pen = c.pen > 0 ? c.pen : 0.02, spd = abs(v.speed);
      v.pos.x += c.nx * pen; v.pos.z += c.nz * pen;
      var vn = v.vel.x * c.nx + v.vel.z * c.nz;
      if (ground && spd < 9) { // slow taxi bump
        if (vn < 0) { v.vel.x -= vn * c.nx; v.vel.z -= vn * c.nz; v.speed *= 0.6; if (-vn > 2.5) { damage(v, (-vn - 2) * 10, undefined, undefined, 'crash'); crashEffects(v, -vn, px, pz); } }
        continue;
      }
      crashEffects(v, max(spd, 8), px, pz);
      damage(v, 60 + spd * 5, c.nx, c.nz, 'crash');
      if (!v.dead && (spd > 14 || !ground)) explode(v);
      else if (!v.dead) v.speed *= 0.3;
      return;
    }
  }

  function step(v, dt) {
    var s = v.spec, c = v.control, boat = !!s.boat;
    if (s.heli) { stepHeli(v, dt); return; }
    if (s.air) { stepPlane(v, dt); return; }
    var yaw = v.yaw, fx = sin(yaw), fz = cos(yaw), lx = cos(yaw), lz = -sin(yaw);
    var vf = v.vel.x * fx + v.vel.z * fz;
    var vl = v.vel.x * lx + v.vel.z * lz;
    var thr = clamp(c.throttle || 0, -1, 1), brk = clamp(c.brake || 0, 0, 1), hand = !!c.handbrake;
    var steerT = clamp(c.steer || 0, -1, 1);
    if (v.dead || v.sinkT > 0 || v.fallen) { thr = 0; brk = v.fallen ? 0.5 : 0.15; steerT = 0; hand = false; }
    var pw = v.power || 1, ms = s.maxSpeed * pw;
    var wet = 1 - 0.3 * RAIN, acc = s.accel * (1 - 0.18 * RAIN) * pw, inW = false;
    if (boat) {
      inW = v.inWater = waterAt(v.pos.x, v.pos.z);
      // beached: the outboard only pushes while the stern is still in the water
      if (!inW) thr *= waterAt(v.pos.x - fx * s.L * 0.5, v.pos.z - fz * s.L * 0.5) ? 0.3 : 0;
      wet = 1; acc = s.accel * pw;
    }

    var vf0 = vf;
    if (boat) {
      if (thr > 0) vf += acc * thr * max(0, 1 - vf / ms) * dt * (vf < -0.5 ? 2 : 1);
      else if (thr < 0) vf -= acc * 0.55 * -thr * max(0, 1 - (-vf) / (ms * 0.3)) * dt;
      var wd = (inW ? 1.4 : 16) * dt; vf = abs(vf) <= wd ? 0 : vf - (vf > 0 ? wd : -wd);
      if (brk > 0) { var bb = 9 * brk * dt; vf = abs(vf) <= bb ? 0 : vf - (vf > 0 ? bb : -bb); }
      vf -= vf * abs(vf) * 0.004 * dt;
    } else {
      if (thr > 0) {
        if (vf < -0.5) vf = min(0, vf + 30 * thr * dt);
        else vf += acc * thr * max(0, 1 - vf / ms) * dt;
      } else if (thr < 0) {
        if (vf > 0.5) vf = max(0, vf - 30 * wet * -thr * dt);
        else vf -= acc * 0.6 * -thr * max(0, 1 - (-vf) / (ms * 0.3)) * dt;
      } else {
        var cd = 3.0 * dt; vf = abs(vf) <= cd ? 0 : vf - (vf > 0 ? cd : -cd);
      }
      if (brk > 0) { var bd = (v.fallen ? 14 : 32) * wet * brk * dt; vf = abs(vf) <= bd ? 0 : vf - (vf > 0 ? bd : -bd); }
      if (hand) { var hd = 7 * dt; vf = abs(vf) <= hd ? 0 : vf - (vf > 0 ? hd : -hd); }
      vf -= vf * abs(vf) * 0.0022 * dt;
    }

    // lateral grip (reduced in rain; boats slide)
    var speedTot = Math.sqrt(vf * vf + vl * vl), grip;
    if (boat) grip = inW ? s.grip * (hand ? 0.5 : 1) * (1 + min(1, speedTot / 20)) : 8;
    else {
      grip = s.grip * wet * (1 - 0.3 * abs(v.steerSm) * min(1, speedTot / 30));
      if (hand) grip = 1.0 + 0.4 * wet;
      if (v.fallen) grip = 2.5;
    }
    var keep = Math.exp(-grip * dt);
    var removed = vl * (1 - keep);
    vl *= keep;
    if (!hand && vf !== 0 && abs(vf) < ms * 0.9) vf += (vf > 0 ? 1 : -1) * min(abs(removed) * (boat ? 0.3 : 0.85), ms * 0.9 - abs(vf));
    if (v.sinkT > 0) { var dk = Math.exp(-2.4 * dt); vf *= dk; vl *= dk; }

    // steering (boats: rudder authority grows with speed / thrust)
    var rate = abs(steerT) > abs(v.steerSm) || steerT * v.steerSm < 0 ? 5 : 8;
    v.steerSm += clamp(steerT - v.steerSm, -rate * dt, rate * dt);
    var yawRate;
    if (boat) {
      var auth = inW ? (0.3 + 0.7 * min(1, abs(vf) / 8)) / (1 + abs(vf) / 45) * min(1, (abs(vf) + abs(thr) * 4) / 4) : 0.04 * min(1, abs(vf));
      yawRate = clamp(v.steerSm * s.steer * auth * (vf >= -0.5 ? 1 : -1) * (hand ? 1.4 : 1), -1.6, 1.6);
    } else {
      var ang = v.steerSm * s.steer / (1 + abs(vf) / 15);
      var wb = s.L * 0.6;
      yawRate = vf * Math.tan(ang) / wb;
      if (hand) yawRate += v.steerSm * 2.4 * min(1, speedTot / 10) * (vf >= -0.5 ? 1 : -1);
      yawRate = clamp(yawRate, -3, 3);
    }
    v.yaw += yawRate * dt;
    v.yawRate = yawRate;

    v.vel.x = fx * vf + lx * vl;
    v.vel.z = fz * vf + lz * vl;
    v.speed = vf;
    v.slip = vl;
    v.lastAcc = (vf - vf0) / dt;

    v.pos.x += v.vel.x * dt;
    v.pos.z += v.vel.z * dt;

    // vertical: ground (incl. World ramps via groundHeight) / water surface for floating boats; sinking handled in waterCheck
    if (v.sinkT > 0) return;
    var gY = (boat && inW) ? WL : groundAt(v.pos.x, v.pos.z);
    v.gY = gY;
    if (v.pos.y > gY + 0.002 || v.vy > 0) {
      v.vy -= 22 * dt; v.pos.y += v.vy * dt;
      if (v.pos.y <= gY) {
        if (v.vy < 0) {
          var imp = -v.vy;
          v.landImp = max(v.landImp, imp);
          v.vy = v.vy < -4 ? -v.vy * (boat ? 0.1 : 0.25) : 0;
          if (v.dead) { v.tumX *= 0.3; v.tumZ *= 0.3; }
          if (s.bike && imp > 12) bikeFall(v, imp);
          if (boat && inW && imp > 3) for (var k = 0; k < 8; k++) foam(v.pos.x + rnd(-1, 1), WL + 0.1, v.pos.z + rnd(-2, 2), rnd(-2, 2), rnd(2, 4), rnd(-2, 2), 0xffffff, 0.8, 0.4, 1.2, 0.8, -9);
        }
        v.pos.y = gY;
      }
    } else if (v.pos.y < gY) {
      var rise = gY - v.pos.y;
      // following a ramp upward keeps vertical speed so cars launch off the lip
      v.vy = (!boat && rise <= max(0.12, abs(vf) * dt * 0.6)) ? min(12, rise / dt) : 0;
      v.pos.y = gY;
    }
  }

  // deep water for land vehicles (and burnt-out boats): slow, sink ~4 s, occupant swims out
  function waterCheck(v, dt) {
    if (!HAS_WATER) return;
    var s = v.spec;
    if (v.sinkT > 0) {
      v.sinkT += dt;
      var k = min(1, v.sinkT / (s.boat ? 7 : 4)), e = k * k * (3 - 2 * k), depth = 1.3 + s.clear + s.bh + (s.ch || 0);
      v.pos.y = v.sinkY0 + (WL - depth - v.sinkY0) * e;
      v.engineOn = false;
      if (v.sinkT > 1.1 && !v.dead) drown(v);
      if (v.sinkT > (s.boat ? 8 : 5.5)) v.mesh.visible = false;
      return;
    }
    if (s.boat && !(v.dead && v.deadTime > 5)) return;
    if (s.heli && !v.dead) return; // helicopters settle on the water surface like floats
    if (v.pos.y > WL + 0.4 || v.vy > 0.5) return; // airborne / on a bridge deck
    if (!waterAt(v.pos.x, v.pos.z)) return;
    v.sinkT = 0.001; v.sinkY0 = v.pos.y; v.vy = 0; v.engineOn = false; v.signal = v.sigMan = v.sigAuto = 0;
    if (s.bike) v.fallen = false;
    for (var i = 0; i < 22; i++) {
      var a = Math.random() * 6.28, sp = rnd(1, 4);
      foam(v.pos.x + cos(a) * v.width * 0.5, WL + 0.1, v.pos.z + sin(a) * v.length * 0.4, cos(a) * sp, rnd(2.5, 6), sin(a) * sp, 0xffffff, rnd(0.7, 1.2), 0.5, 1.6, 0.85, -9);
    }
    emit('vehicleSplash', { vehicle: v, pos: v.pos.clone() });
  }

  function crashEffects(v, impact, x, z) {
    if (v.crashCd > 0) return;
    v.crashCd = 0.25;
    v.hvImp = max(v.hvImp, min(8, impact));
    emit('vehicleCrash', { vehicle: v, speed: impact });
    var n = min(10, 3 + (impact / 3) | 0);
    for (var i = 0; i < n; i++) fire(x, 0.6, z, rnd(-5, 5), rnd(1, 5), rnd(-5, 5), 0xffcc66, rnd(0.25, 0.5), 0.2, 0.05, 1, -10);
    if (impact > 8) smoke(x, 0.8, z, 0, 1, 0, 0xcccccc, 0.9, 0.8, 2.4, 0.5, 0.3);
  }

  function collideWorld(v) {
    if (!Game.world || !Game.world.collide || v.sunk) return;
    if (v.spec.heli) { collideHeli(v); return; }
    if (v.spec.air) { collidePlane(v); return; }
    var s = v.spec, r = s.W * 0.5 + 0.05;
    var offs = [s.L * 0.3, 0, -s.L * 0.3];
    for (var iter = 0; iter < 2; iter++) {
      for (var i = 0; i < offs.length; i++) {
        var px = v.pos.x + sin(v.yaw) * offs[i], pz = v.pos.z + cos(v.yaw) * offs[i];
        var c = worldCollide(px, pz, r);
        if (!c) continue;
        var nx = c.nx, nz = c.nz, pen = c.pen;
        if (nx === undefined || nz === undefined) { if (c.x !== undefined) { v.pos.x += c.x - px; v.pos.z += c.z - pz; } continue; }
        if (!(pen > 0)) pen = 0.01;
        v.pos.x += nx * pen; v.pos.z += nz * pen;
        var vn = v.vel.x * nx + v.vel.z * nz;
        if (vn < 0) {
          v.vel.x -= (1.25) * vn * nx; v.vel.z -= 1.25 * vn * nz;
          v.vel.x *= 0.97; v.vel.z *= 0.97;
          var impact = -vn;
          if (impact > 4) {
            dentHit(v, -nx, -nz, impact);
            if (impact > 10) bikeFall(v, impact); // rider thrown before the bike can blow up
            if (impact > 6) damage(v, (impact - 6) * 5.1 / (v.spec.bike ? 1.6 : (v.spec.mass * 0.6 + 0.4)), undefined, undefined, 'crash');
            crashEffects(v, impact, px, pz);
          }
        }
      }
    }
  }

  function collideVehicles(list) {
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (a.sunk) continue;
      for (var j = i + 1; j < list.length; j++) {
        var b = list[j];
        if (b.sunk) continue;
        var dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z;
        var reach = (a.length + b.length) * 0.5;
        if (dx * dx + dz * dz > reach * reach) continue;
        if (abs(a.pos.y - b.pos.y) > 2) continue;
        var ra = a.width * 0.5, rb = b.width * 0.5;
        var aOf = a.colOffs || [a.length * 0.25, -a.length * 0.25], bOf = b.colOffs || [b.length * 0.25, -b.length * 0.25];
        var hit = false;
        for (var m = 0; m < aOf.length && !hit; m++) {
          for (var n = 0; n < bOf.length; n++) {
            var ao = aOf[m], bo = bOf[n];
            var ax = a.pos.x + sin(a.yaw) * ao, az = a.pos.z + cos(a.yaw) * ao;
            var bx = b.pos.x + sin(b.yaw) * bo, bz = b.pos.z + cos(b.yaw) * bo;
            var ddx = ax - bx, ddz = az - bz, d = Math.sqrt(ddx * ddx + ddz * ddz), minD = ra + rb;
            if (d >= minD) continue;
            if (d < 0.001) { ddx = 1; ddz = 0; d = 1; }
            var nx = ddx / d, nz = ddz / d, pen = minD - d;
            var ma = a.dead ? 4 : a.spec.mass, mb = b.dead ? 4 : b.spec.mass;
            var wa = mb / (ma + mb), wb = ma / (ma + mb);
            a.pos.x += nx * pen * wa; a.pos.z += nz * pen * wa;
            b.pos.x -= nx * pen * wb; b.pos.z -= nz * pen * wb;
            var rel = (a.vel.x - b.vel.x) * nx + (a.vel.z - b.vel.z) * nz;
            if (rel < 0) {
              var jj = -(1 + 0.35) * rel / (1 / ma + 1 / mb);
              a.vel.x += jj / ma * nx; a.vel.z += jj / ma * nz;
              b.vel.x -= jj / mb * nx; b.vel.z -= jj / mb * nz;
              var impact = -rel;
              if (impact > 3) {
                dentHit(a, -nx, -nz, impact); dentHit(b, nx, nz, impact);
                if (impact > 8) { bikeFall(a, impact); bikeFall(b, impact); }
                if (impact > 6) {
                  damage(a, (impact - 6) * 3.0 * mb / (ma + mb) * 1.3 * 1.7, undefined, undefined, 'crash');
                  damage(b, (impact - 6) * 3.0 * ma / (ma + mb) * 1.3 * 1.7, undefined, undefined, 'crash');
                }
                crashEffects(a, impact, (ax + bx) / 2, (az + bz) / 2);
                b.crashCd = 0.25;
                a.yaw += clamp((ao >= 0 ? 1 : -1) * impact * 0.004, -0.1, 0.1) * wa;
                b.yaw -= clamp((bo >= 0 ? 1 : -1) * impact * 0.004, -0.1, 0.1) * wb;
              }
            }
            hit = true; break;
          }
        }
      }
    }
  }

  function runOverList(v, arr, t, fx, fz, lx, lz, hw, hl) {
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i]; if (!p || p.alive === false || p.state === 'dead' || !p.takeHit) continue;
      var pp = pedPos(p); if (!pp) continue;
      var dx = pp.x - v.pos.x, dz = pp.z - v.pos.z;
      if (dx * dx + dz * dz > 25) continue;
      var lf = dx * fx + dz * fz, ll = dx * lx + dz * lz;
      if (abs(lf) < hl && abs(ll) < hw) {
        if (p._vhit !== undefined && t - p._vhit < 0.4) continue;
        p._vhit = t;
        p.takeHit(30 + abs(v.speed) * 3, 'vehicle');
        v.vel.x *= 0.97; v.vel.z *= 0.97;
        damage(v, 1, undefined, undefined, 'crash');
        if (v.driver === 'player') smoke(pp.x, 0.8, pp.z, rnd(-1, 1), 2, rnd(-1, 1), 0xaa1111, 0.5, 0.2, 0.5, 0.9, 0);
      }
    }
  }
  function runOverPeds(v) {
    if (v.dead || abs(v.speed) < 5) return;
    if ((v.spec.heli || v.spec.air) && v.pos.y - (v.gY || 0) > 1.5) return;
    var st = Game.state, t = st.time || 0;
    var fx = sin(v.yaw), fz = cos(v.yaw), lx = cos(v.yaw), lz = -sin(v.yaw);
    var hw = v.width / 2 + 0.35, hl = v.length / 2 + 0.2;
    if (st.peds) runOverList(v, st.peds, t, fx, fz, lx, lz, hw, hl);
    if (st.cops) runOverList(v, st.cops, t, fx, fz, lx, lz, hw, hl);
  }

  // ---------- lights ----------
  function isDark(tod) { return tod < 0.24 || tod > 0.76 || RAIN > 0.65; }
  function updateLamps(v, tod) {
    var info = v.info, g = info.lampGeo, R = info.tpl.lamps.ranges, alive = !v.dead && !(v.sinkT > 0), ls = info.ls;
    var dark = isDark(tod), pv = Game.state.player && Game.state.player.vehicle === v;
    var head = alive ? ((v.driver || pv) ? (dark ? 2 : 1) : 0) : 0;
    var braking = alive && ((v.control.brake > 0.1) || (v.control.throttle < 0 && v.speed > 0.5));
    var rev = alive && v.control.throttle < 0 && v.speed <= 0.5 && v.driver;
    var tail = !alive ? 0 : (braking ? 2 : (rev ? 3 : ((dark && v.driver) ? 1 : 0)));
    var blink = ((T / 0.36) | 0) % 2 === 0, sgn = v.signal || 0, wantL, wantR; // v.signal: -1 left, +1 right (matches audio tick)
    if (sgn) { wantL = sgn < 0; wantR = sgn > 0; } else { wantL = v.sigT > 0 && v.sigDir > 0; wantR = v.sigT > 0 && v.sigDir < 0; }
    var sl = alive && wantL && blink, sr = alive && wantR && blink;
    var pol = 0;
    if (R.pr && alive && v.driver) { var p = ((T * 12) | 0) % 12; pol = (p === 0 || p === 2) ? 1 : ((p === 6 || p === 8) ? 2 : 0); }
    var nav = (R.nl && alive && dark) ? 1 : 0;
    ls.head = head; ls.tail = tail; ls.sl = sl; ls.sr = sr; ls.pol = pol; ls.nav = nav; ls.dark = dark;
    info.headState = head;
    var key = head | (tail << 2) | (sl ? 16 : 0) | (sr ? 32 : 0) | (pol << 6) | (alive ? 0 : 256) | (nav ? 512 : 0) | (dark ? 1024 : 0);
    if (key === info.lampKey) return;
    info.lampKey = key;
    var hr = head === 2 ? 1 : (head === 1 ? 0.6 : 0.2), hg = head === 2 ? 0.96 : (head === 1 ? 0.58 : 0.2), hb = head === 2 ? 0.75 : (head === 1 ? 0.42 : 0.17);
    setLamp(g, R.hl, hr, hg, hb); setLamp(g, R.hr, hr, hg, hb);
    var tr, tg, tb;
    if (tail === 2) { tr = 1; tg = 0.1; tb = 0.08; } else if (tail === 3) { tr = 0.95; tg = 0.95; tb = 0.9; } else if (tail === 1) { tr = 0.55; tg = 0.04; tb = 0.04; } else { tr = alive ? 0.28 : 0.1; tg = alive ? 0.02 : 0.08; tb = alive ? 0.02 : 0.08; }
    setLamp(g, R.tl, tr, tg, tb); setLamp(g, R.tr, tr, tg, tb); setLamp(g, R.bar, tr, tg, tb);
    var ar = alive ? 0.28 : 0.1, ag = alive ? 0.15 : 0.08, ab = alive ? 0.02 : 0.08;
    setLamp(g, R.sfl, sl ? 1 : ar, sl ? 0.6 : ag, sl ? 0.05 : ab); setLamp(g, R.srl, sl ? 1 : ar, sl ? 0.6 : ag, sl ? 0.05 : ab);
    setLamp(g, R.sfr, sr ? 1 : ar, sr ? 0.6 : ag, sr ? 0.05 : ab); setLamp(g, R.srr, sr ? 1 : ar, sr ? 0.6 : ag, sr ? 0.05 : ab);
    if (R.pr) {
      setLamp(g, R.pr, pol === 1 ? 1 : 0.28, pol === 1 ? 0.1 : 0, pol === 1 ? 0.1 : 0);
      setLamp(g, R.pb, pol === 2 ? 0.25 : 0, pol === 2 ? 0.4 : 0, pol === 2 ? 1 : 0.28);
    }
    if (R.sign) setLamp(g, R.sign, alive ? 1 : 0.15, alive ? (dark ? 0.85 : 0.7) : 0.15, alive ? 0.2 : 0.15);
    if (R.nl) {
      setLamp(g, R.nl, nav ? 1 : 0.3, nav ? 0.12 : 0.04, nav ? 0.1 : 0.04);
      setLamp(g, R.nr, nav ? 0.15 : 0.04, nav ? 1 : 0.3, nav ? 0.3 : 0.08);
      setLamp(g, R.nw, nav ? 1 : 0.35, nav ? 1 : 0.35, nav ? 0.95 : 0.33);
    }
    g.attributes.color.needsUpdate = true;
  }

  // ---------- lamp glow sprites: ONE shared additive point system for every vehicle ----------
  var GLOW = null;
  var GLOWC = [[1, 0.93, 0.78], [1, 0.12, 0.08], [1, 0.62, 0.08], [1, 0.62, 0.08], [1, 0.1, 0.1], [0.2, 0.35, 1], [1, 0.12, 0.1], [0.15, 1, 0.3], [1, 1, 0.95]];
  function writeGlows(list) {
    var sys = GLOW; if (!sys) return;
    var n = 0, cap = sys.n, pa = sys.pos, ca = sys.col, sa = sys.siz, i, k;
    for (i = 0; i < list.length && n < cap; i++) {
      var v = list[i], info = v.info; if (!info || v.dead || !info.nearVis) continue;
      var ls = info.ls, gl = info.tpl.glow; if (!gl) continue;
      var yaw = v.yaw, fx = sin(yaw), fz = cos(yaw), lx = cos(yaw), lz = -sin(yaw), by = v.pos.y + info.bodyG.position.y;
      for (k = 0; k < gl.length && n < cap; k++) {
        var e = gl[k], kind = e[3], a = 0, sz = 0;
        if (kind === 0) { if (ls.head === 2) { a = 0.85; sz = 1.7; } }
        else if (kind === 1) { if (ls.tail === 2) { a = 0.85; sz = ls.dark ? 1.3 : 0.8; } else if (ls.tail === 3) { a = 0.6; sz = 0.8; } else if (ls.tail === 1) { a = 0.55; sz = 0.9; } }
        else if (kind === 2) { if (ls.sl) { a = 0.8; sz = 0.75; } }
        else if (kind === 3) { if (ls.sr) { a = 0.8; sz = 0.75; } }
        else if (kind === 4) { if (ls.pol === 1) { a = 0.95; sz = 2.6; } }
        else if (kind === 5) { if (ls.pol === 2) { a = 0.95; sz = 2.6; } }
        else if (ls.nav) { a = 0.8; sz = 0.7; }
        if (a <= 0) continue;
        var c = (kind === 1 && ls.tail === 3) ? GLOWC[8] : GLOWC[kind];
        pa[n * 3] = v.pos.x + lx * e[0] + fx * e[2]; pa[n * 3 + 1] = by + e[1]; pa[n * 3 + 2] = v.pos.z + lz * e[0] + fz * e[2];
        ca[n * 4] = c[0]; ca[n * 4 + 1] = c[1]; ca[n * 4 + 2] = c[2]; ca[n * 4 + 3] = a; sa[n] = sz; n++;
      }
    }
    for (i = n; i < sys.last; i++) { ca[i * 4 + 3] = 0; sa[i] = 0; }
    if (n || sys.last) {
      sys.geo.attributes.position.needsUpdate = true; sys.geo.attributes.aColor.needsUpdate = true; sys.geo.attributes.aSize.needsUpdate = true;
    }
    sys.last = n;
    sys.geo.setDrawRange(0, n);
    sys.pts.visible = n > 0;
  }

  // ---------- visuals ----------
  var _pv = null;
  function visuals(v, dt, near, tod, d2) {
    var m = v.mesh, info = v.info, s = v.spec;
    m.position.copy(v.pos);
    m.rotation.y = v.yaw;
    info.nearVis = near && m.visible;
    var lodD = isLow() ? 20 : 34; // v8.4: tighter LOD (hood + wheels + lamps fold into body/trim draw ranges) keeps 20 mixed cars well under the draw-call budget
    setLod(v, (!v.dead && d2 > lodD * lodD) ? 1 : 0);
    if (!near) return;
    var sdt = min(dt, 0.033), alive = !v.dead && !(v.sinkT > 0);
    // body dynamics: spring-damper pitch / roll / heave
    v.accSm += (v.lastAcc - v.accSm) * min(1, dt * 8);
    var spd = min(1, abs(v.speed) / 18), tp, tr, bump;
    if (s.boat) {
      var wv = T * 1.45 + v.phase, plane = clamp((abs(v.speed) - 8) / 14, 0, 1), inW = v.inWater, calm = inW ? (1 - 0.6 * plane) : 0;
      tp = inW ? (-clamp(v.speed / 10, 0, 1) * (1 - plane) * 0.13 - plane * 0.045 + sin(wv * 0.8) * 0.03 * calm - clamp(v.accSm * 0.004, -0.04, 0.05)) : 0.04;
      tr = inW ? (sin(wv * 0.9 + 1.3) * 0.045 * calm - Math.atan(v.speed * (v.yawRate || 0) / 9.8) * 0.3) : 0.09;
      bump = inW ? (sin(wv) * 0.07 + sin(wv * 1.7 + 2) * 0.03) * calm + plane * 0.16 + sin(T * 9 + v.phase) * 0.012 * spd : 0.36;
      if (!alive) { tp = 0; tr = 0.1; bump = 0; }
    } else if (s.bike) {
      tp = alive ? clamp(-v.accSm * 0.002, -0.04, 0.04) : 0; tr = 0;
      bump = alive ? sin(T * 17 + v.phase) * 0.004 * spd : 0;
    } else if (s.heli) {
      var hf = alive && (v.rotorSpeed || 0) > 0.6 && v.pos.y - (v.gY || 0) > 0.4;
      tp = hf ? clamp(v.speed * 0.0042 - v.accSm * 0.0025, -0.1, 0.2) : 0;
      tr = hf ? clamp(-(v.yawRate || 0) * 0.14 - (v.slip || 0) * 0.015, -0.24, 0.24) : 0;
      bump = alive ? sin(T * 31 + v.phase) * 0.012 * (v.rotorSpeed || 0) : 0;
    } else if (s.air) {
      var aalt = v.pos.y - (v.gY || 0), agr = aalt < 0.15;
      tp = alive ? -(v.pAng || 0) : 0; tr = alive ? -(v.bank || 0) : 0;
      bump = alive ? (agr ? sin(T * 23 + v.phase) * 0.012 * min(1, abs(v.speed) / 12) : 0) + sin(T * 41 + v.phase) * 0.006 * (v.rotorSpeed || 0) : 0;
    } else {
      tp = alive ? clamp(-v.accSm * 0.0034, -0.06, 0.06) : 0;
      tr = alive ? clamp((v.yawRate || 0) * v.speed * 0.0042, -0.1, 0.1) : 0;
      bump = alive ? (sin(T * 17 + v.phase) * 0.006 + sin(T * 7.3 + v.phase * 2) * 0.006) * spd : 0;
    }
    if (v.landImp > 0) { v.hvV -= v.landImp * 0.12; v.landImp = 0; }
    if (v.hvImp > 0) { v.hvV += v.hvImp * 0.05; v.pitchV += rnd(-1, 1) * v.hvImp * 0.05; v.rollV += rnd(-1, 1) * v.hvImp * 0.07; v.hvImp = 0; }
    v.pitchV += (-90 * (v.pitch - tp) - 11 * v.pitchV) * sdt; v.pitch += v.pitchV * sdt;
    v.rollV += (-90 * (v.roll - tr) - 11 * v.rollV) * sdt; v.roll += v.rollV * sdt;
    v.hvV += (-140 * (v.hv - bump) - 14 * v.hvV) * sdt; v.hv += v.hvV * sdt;
    var plim = s.air ? 1.25 : 0.2, rlim = s.air ? 1.2 : 0.25; v.pitch = clamp(v.pitch, -plim, plim); v.roll = clamp(v.roll, -rlim, rlim); v.hv = clamp(v.hv, -0.2, s.boat ? 0.45 : 0.2);
    var bg = info.bodyG;
    if (v.sinkT > 0) { // nose dives as it sinks
      var kk = min(1, v.sinkT / 3), f = min(1, dt * 2);
      bg.rotation.x += (0.32 * kk - bg.rotation.x) * f; bg.rotation.z += (0.12 * kk * v.hoodSkew - bg.rotation.z) * f;
      bg.position.y += (0 - bg.position.y) * f; bg.position.z = 0;
    } else if (v.dead && !s.boat) {
      if (v.pos.y - (v.gY || 0) > 0.01) { bg.rotation.x += v.tumX * dt; bg.rotation.z += v.tumZ * dt; }
      else { bg.rotation.x += (0.08 - bg.rotation.x) * min(1, dt * 4); bg.rotation.z += ((s.bike ? 1.3 : -0.1) - bg.rotation.z) * min(1, dt * 4); }
      bg.position.y += (-0.1 - bg.position.y) * min(1, dt * 4); bg.position.z = 0;
    } else if (s.bike) {
      var leanT;
      if (v.fallen) leanT = 1.35 * v.fallSide;
      else if (!v.driver && abs(v.speed) < 0.5) leanT = -0.17; // on the side stand
      else leanT = -Math.atan(clamp(v.speed * (v.yawRate || 0) / 9.8, -1.2, 1.2));
      v.lean += (leanT - v.lean) * min(1, dt * (v.fallen ? 5 : 7));
      var wl = (v.driver && !v.fallen && v.control.throttle > 0.9 && v.speed > 1 && ((v.speed < 17 && v.accSm > 7) || (v.wheelie > 0.05 && v.speed < 24))) ? 0.34 : 0;
      v.wheelie += (wl - v.wheelie) * min(1, dt * (wl > v.wheelie ? 2.2 : 4));
      var th = v.pitch - v.wheelie, zr = -0.7; // wheelie pivots about the rear contact patch
      bg.rotation.x = th; bg.rotation.z = v.lean;
      bg.position.y = v.hv + zr * sin(th); bg.position.z = zr * (1 - cos(th));
      if (info.rider) info.rider.visible = !!v.driver && !v.fallen;
    } else {
      bg.rotation.x = v.pitch; bg.rotation.z = v.roll;
      bg.position.y = v.hv - (!s.boat && v.hp / v.maxHp < 0.3 ? 0.04 : 0);
    }
    if (info.rider && !s.bike) info.rider.visible = !!v.driver && alive;
    if (info.rotorG) { var rsp = v.rotorSpeed || 0; if (info.rotAxis === 'z') info.rotorG.rotation.z += rsp * dt * 48; else { info.rotorG.rotation.y += rsp * dt * 34; if (info.tailG) info.tailG.rotation.x += rsp * dt * 55; } }
    // hood: pops with damage (detached on explosion)
    if (alive) {
      var hpf = v.hp / v.maxHp;
      if (info.hood) {
        var pop = hpf < 0.3 ? 0.55 : (hpf < 0.5 ? 0.16 : 0) + v.hoodDmg * 0.14;
        v.hoodPop += (pop - v.hoodPop) * min(1, dt * 5);
        info.hoodPivot.rotation.x = -v.hoodPop;
        info.hood.rotation.z = v.hoodDmg * 0.05 * v.hoodSkew;
        info.hood.scale.z = 1 - v.hoodDmg * 0.14;
      }
      var k = 0.5 + 0.5 * hpf; info.bodyMat.color.setRGB(k, k, k);
    }
    if (abs(info.bodyMat.envMapIntensity - ENVI) > 0.02) info.bodyMat.envMapIntensity = ENVI;
    // wheels / fork / outboard
    v.wheelRot += v.speed * dt / (s.wr || 0.3);
    var i, sa = v.steerSm * s.steer * 0.8;
    if (s.bike) sa *= 0.6 / (1 + abs(v.speed) / 8);
    for (i = 0; i < info.pivots.length; i++) {
      var rec = info.pivots[i]; if (rec.gone) continue;
      rec.mesh.rotation.x = v.wheelRot;
      if (rec.extra) rec.extra.rotation.x = v.wheelRot;
      if (rec.front) rec.pivot.rotation.y = sa;
    }
    if (info.steerG) info.steerG.rotation.y = -v.steerSm * 0.45;
    // signals
    var cs = v.control.steer;
    if (alive && v.driver !== 'player' && abs(cs) > 0.4) { v.sigDir = cs > 0 ? 1 : -1; v.sigT = 1.4; }
    else if (v.sigT > 0) v.sigT -= dt;
    updateLamps(v, tod);
    // beam cone for non-player cars at night
    if (info.cone) info.cone.visible = alive && isDark(tod) && info.headState === 2 && v !== _pv && !isLow() && d2 < 70 * 70;
    if (info.shadow) info.shadow.visible = v.pos.y - (v.gY || 0) < 0.5 && !shadowsOn() && !(v.sinkT > 0);
  }

  // ---------- effects (fire/smoke/skids/wake) ----------
  function fxUpdate(v, dt, near) {
    var low = isLow();
    if (v.sinkT > 0) { // bubbles only
      if (v.burning) { v.burning = false; v.burnT = 0; } // doused
      if (v.dead) v.deadTime += dt;
      if (near && Math.random() < dt * (v.sinkT < 4 ? 14 : 3)) foam(v.pos.x + rnd(-0.4, 0.4) * v.width, WL + 0.05, v.pos.z + rnd(-0.3, 0.3) * v.length, 0, rnd(0.3, 0.8), 0, 0xffffff, rnd(0.6, 1.1), 0.3, 1.0, 0.7, 0);
      return;
    }
    var hpf = v.hp / v.maxHp;
    var x = v.pos.x, z = v.pos.z, fxv = sin(v.yaw), fzv = cos(v.yaw), lxv = cos(v.yaw), lzv = -sin(v.yaw), L = v.length;
    if (v.dead) { v.deadTime += dt; if (v.fireT > 0) v.fireT -= dt; }
    if (v.burning && !v.dead) {
      if (v.sinkT > 0) { v.burning = false; v.burnT = 0; } // doused in deep water
      else { v.burnT -= dt; if (v.burnT <= 0) { v.burning = false; explode(v); return; } }
    }
    v.power = (!v.dead && v.burning) ? 0.5 : (!v.dead && hpf < 0.25 ? 0.75 : 1);
    var burning = (v.dead && v.fireT > 0) || (!v.dead && v.burning);
    var smoking = v.dead || hpf < 0.5;
    var heavy = !v.dead && hpf < 0.25;
    if (!near) return;
    v.fxT -= dt;
    if (v.fxT <= 0) {
      v.fxT = burning ? (low ? 0.09 : 0.05) : (smoking ? (heavy ? (low ? 0.12 : 0.07) : (low ? 0.2 : 0.12)) : 1e9);
      var yy = v.pos.y + 0.9;
      if (burning) {
        var cnt = (v.dead || (v.burning && v.burnT < 2.5)) ? 2 : 1;
        for (var f = 0; f < cnt; f++) {
          var along = v.dead ? rnd(-0.35, 0.35) * L : L * 0.3, side = rnd(-0.4, 0.4) * v.width;
          var ox = x + fxv * along + lxv * side, oz = z + fzv * along + lzv * side;
          fire(ox, yy, oz, rnd(-0.4, 0.4), rnd(1.5, 3.5), rnd(-0.4, 0.4), Math.random() < 0.5 ? 0xff7a1a : 0xffc030, rnd(0.45, 0.8), rnd(0.8, 1.3), 0.2, 0.9, 1.0);
        }
        if (Math.random() < 0.6) smoke(x + fxv * L * 0.2 + rnd(-0.5, 0.5), yy + 0.4, z + fzv * L * 0.2 + rnd(-0.5, 0.5), rnd(-0.4, 0.4), rnd(2, 3.5), rnd(-0.4, 0.4), 0x151515, rnd(1.6, 2.6), 0.9, rnd(3, 4.5), 0.75, 0.4);
      } else if (smoking) {
        var hoodUp = v.hoodPop > 0.1 ? 0.35 : 0, ez = v.spec.boat ? -0.5 : (v.spec.jet ? -0.42 : 0.33);
        smoke(x + fxv * L * ez, yy + hoodUp, z + fzv * L * ez, rnd(-0.3, 0.3), rnd(1.2, 2.2), rnd(-0.3, 0.3), heavy ? 0x2a2a2a : 0x999999, heavy ? 1.8 : 1.3, heavy ? 0.6 : 0.4, heavy ? 2.8 : 1.9, heavy ? 0.75 : 0.5, 0.3);
      }
    }
    if (v.dead) return;
    var s = v.spec, sp = abs(v.speed), w;
    if (s.boat) { // foam wake trail, prop wash, bow spray
      v.wakeT -= dt;
      if (v.inWater && sp > 1.2 && v.wakeT <= 0) {
        v.wakeT = low ? 0.07 : 0.035;
        var sx = x - fxv * L * 0.5, sz = z - fzv * L * 0.5, out = 0.6 + sp * 0.05;
        for (w = -1; w <= 1; w += 2) foam(sx + lxv * w * 0.7, WL + 0.06, sz + lzv * w * 0.7, -fxv * sp * 0.15 + lxv * w * out, 0, -fzv * sp * 0.15 + lzv * w * out, 0xf4fbff, rnd(1.8, 2.8), 0.7, 2.6 + sp * 0.05, 0.6, 0);
        foam(sx, WL + 0.08, sz, -fxv * sp * 0.25 + rnd(-0.3, 0.3), 0.2, -fzv * sp * 0.25 + rnd(-0.3, 0.3), 0xffffff, rnd(0.8, 1.4), 0.6, 1.8, 0.8, 0);
        if (sp > 14 && !low) for (w = -1; w <= 1; w += 2) foam(x + fxv * L * 0.3 + lxv * w * 1.1, WL + 0.3, z + fzv * L * 0.3 + lzv * w * 1.1, lxv * w * 3 + rnd(-0.5, 0.5), rnd(1.5, 3), lzv * w * 3 + rnd(-0.5, 0.5), 0xffffff, 0.6, 0.25, 0.8, 0.7, -9);
      }
      return;
    }
    if (s.heli) { // rotor wash near the ground
      var halt = v.pos.y - (v.gY || 0);
      if (halt < 8 && (v.rotorSpeed || 0) > 0.5 && Math.random() < dt * (low ? 10 : 24)) {
        var ha = Math.random() * 6.28, hr = rnd(1, 5), onW = waterAt(x, z);
        if (onW) foam(x + cos(ha) * hr, WL + 0.1, z + sin(ha) * hr, cos(ha) * 5, rnd(0.2, 0.8), sin(ha) * 5, 0xffffff, 0.8, 0.5, 1.8, 0.6, 0);
        else smoke(x + cos(ha) * hr, (v.gY || 0) + 0.2, z + sin(ha) * hr, cos(ha) * 6, rnd(0.2, 0.8), sin(ha) * 6, 0xc8bfa8, 0.9, 0.6, 2.2, 0.35, 0);
      }
      return;
    }
    if (s.air) { // jet exhaust flame / prop wash dust
      var aalt2 = v.pos.y - (v.gY || 0), tx0 = x - fxv * L * 0.5, tz0 = z - fzv * L * 0.5;
      if (s.jet && v.driver && v.thr > 0.2 && Math.random() < dt * (low ? 22 : 48)) {
        for (w = -1; w <= 1; w += 2) fire(tx0 + lxv * w * 0.5, v.pos.y + 1.6, tz0 + lzv * w * 0.5, -fxv * (3 + v.thr * 6), rnd(-0.2, 0.2), -fzv * (3 + v.thr * 6), v.thr > 0.85 ? 0xffd070 : 0xff8830, 0.16, 0.5 + 0.5 * v.thr, 0.1, 0.9, 0);
      }
      if (aalt2 < 3 && v.thr > 0.35 && v.driver && Math.random() < dt * (low ? 8 : 18)) smoke(tx0 + rnd(-1, 1), (v.gY || 0) + 0.3, tz0 + rnd(-1, 1), -fxv * 3 + rnd(-2, 2), rnd(0.2, 0.8), -fzv * 3 + rnd(-2, 2), 0xc8bfa8, 0.9, 0.6, 2.2, 0.3, 0);
      return;
    }
    if (v.fallen) return;
    // sliding -> skid marks + tyre smoke
    var sl = abs(v.slip), c = v.control;
    var slide = (sl > 2.4 && sp + sl > 6) || (c.handbrake && sp > 6) || (c.brake > 0.75 && sp > 13) || (c.throttle > 0.95 && sp < 9 && sp > 0.5 && sl > 1.5);
    if (v.pos.y - (v.gY || 0) > 0.3) slide = false;
    var wzr = s.bike ? -0.7 : -s.L * (v.type === 'truck' ? 0.3 : 0.31), xw = s.bike ? 0 : s.W / 2 - 0.13, nW = s.bike ? 1 : 2, hxn, hzn, gy = (v.gY || 0) + 0.06;
    for (var i = 0; i < 2; i++) {
      if (!slide || i >= nW) { v.sk[i] = 0; continue; }
      var side = i === 0 ? 1 : -1;
      var wx = x + fxv * wzr + lxv * side * xw, wz = z + fzv * wzr + lzv * side * xw;
      var vm = Math.sqrt(v.vel.x * v.vel.x + v.vel.z * v.vel.z);
      if (vm > 0.5) { hxn = v.vel.x / vm; hzn = v.vel.z / vm; } else { hxn = fxv; hzn = fzv; }
      var nx = -hzn * 0.12, nz = hxn * 0.12, o = i * 6, P = v.skP;
      if (SK && v.sk[i]) {
        var ddx = wx - P[o + 4], ddz = wz - P[o + 5];
        if (ddx * ddx + ddz * ddz > 0.16) {
          skidQuad(P[o], P[o + 1], P[o + 2], P[o + 3], wx - nx, wz - nz, wx + nx, wz + nz, gy);
          P[o] = wx + nx; P[o + 1] = wz + nz; P[o + 2] = wx - nx; P[o + 3] = wz - nz; P[o + 4] = wx; P[o + 5] = wz;
        }
      } else {
        v.sk[i] = 1;
        P[o] = wx + nx; P[o + 1] = wz + nz; P[o + 2] = wx - nx; P[o + 3] = wz - nz; P[o + 4] = wx; P[o + 5] = wz;
      }
      if (Math.random() < dt * (low ? 14 : 28)) smoke(wx, gy + 0.09, wz, rnd(-0.6, 0.6) - hxn * 0.5, rnd(0.6, 1.4), rnd(-0.6, 0.6) - hzn * 0.5, 0xd8d8d8, rnd(0.7, 1.1), 0.5, rnd(1.5, 2.2), 0.42, 0.2);
    }
  }

  // ---------- module ----------
  var ready = false, spot = null, spotTarget = null;
  function initAll() {
    if (ready || !Game.scene) return;
    initMaterials();
    SYS.smoke = makeSys(240, false); SYS.fire = makeSys(140, true); SYS.foam = makeSys(320, false);
    Game.scene.add(SYS.smoke.pts); Game.scene.add(SYS.fire.pts); Game.scene.add(SYS.foam.pts);
    GLOW = makeSys(240, true); GLOW.last = 0; GLOW.pts.renderOrder = 6; Game.scene.add(GLOW.pts);
    initSkids();
    spot = new THREE.SpotLight(0xfff0cc, 0, 70, 0.5, 0.55, 1.2);
    spotTarget = new THREE.Object3D(); spot.target = spotTarget;
    Game.scene.add(spot); Game.scene.add(spotTarget);
    pReady = true; ready = true;
  }

  function disposeVehicle(q) {
    if (q.mesh.parent) q.mesh.parent.remove(q.mesh);
    var inf = q.info;
    if (inf.bodyGeo) inf.bodyGeo.dispose();
    if (inf.trimGeo) inf.trimGeo.dispose();
    if (inf.hoodGeo) inf.hoodGeo.dispose();
    if (inf.lampGeo) inf.lampGeo.dispose();
    if (inf.bodyMat) inf.bodyMat.dispose();
    if (inf.shadow) inf.shadow.geometry.dispose();
  }

  function update(dt, game) {
    if (!ready) initAll();
    T += dt;
    var list = Game.state.vehicles, st = Game.state;
    var tod = st.timeOfDay != null ? st.timeOfDay : 0.5;
    RAIN = (st.weather && st.weather.rain) || 0;
    HAS_WATER = !!(Game.world && typeof Game.world.isWater === 'function');
    WL = waterLevel();
    if (!seeded && st.running && Game.world && Game.world.spawnPoints) seedWorld();
    var day = clamp((0.27 - abs(tod - 0.5)) / 0.05, 0, 1);
    ENVI = 0.3 + 0.7 * day;
    if (M.trim && abs(M.trim.envMapIntensity - ENVI) > 0.02) M.trim.envMapIntensity = ENVI;
    if (M.glass) M.glass.reflectivity = 0.14 + 0.2 * day;
    var sub = max(1, Math.ceil(dt / 0.0167)), sdt = dt / sub;
    var pp = st.player && st.player.pos, i, k;
    _pv = st.player && st.player.vehicle;

    for (i = 0; i < list.length; i++) {
      var v = list[i];
      v.crashCd -= dt; v.dentCd -= dt;
      if (v.driver === 'player') { if (v.spec.heli) readHeliInput(v, dt); else if (v.spec.air) readPlaneInput(v, dt); else readPlayerInput(v, dt); }
      else if (!v.driver && !v.dead) { v.control.lift = 0; v.control.pitch = 0; v.control.throttle = 0; v.control.steer = 0; v.control.brake = 0.6; v.control.handbrake = false; }
    }
    for (var s = 0; s < sub; s++) {
      for (var a = 0; a < list.length; a++) step(list[a], sdt);
      collideVehicles(list);
      for (var b = 0; b < list.length; b++) collideWorld(list[b]);
    }
    for (k = list.length - 1; k >= 0; k--) {
      var q = list[k];
      waterCheck(q, dt);
      q.engineOn = !q.dead && !(q.sinkT > 0) && !q.fallen;
      var far2 = pp ? (q.pos.x - pp.x) * (q.pos.x - pp.x) + (q.pos.z - pp.z) * (q.pos.z - pp.z) : 0;
      var near = far2 < 110 * 110;
      runOverPeds(q);
      fxUpdate(q, dt, near);
      visuals(q, dt, near, tod, far2);
      if ((q.dead && q.deadTime > 60 && far2 > 900) || (q.sunk && q.deadTime > 8)) {
        disposeVehicle(q);
        list.splice(k, 1);
      }
    }
    writeGlows(list);
    // keep player in sync with vehicle
    var pv = st.player && st.player.vehicle;
    if (pv) {
      if (pv.dead) { st.player.vehicle = null; }
      else {
        if (st.player.pos) { st.player.pos.x = pv.pos.x; st.player.pos.z = pv.pos.z; st.player.pos.y = pv.pos.y; }
        st.player.yaw = pv.yaw;
      }
    }
    // player headlight spot
    if (spot) {
      var on = pv && !pv.dead && isDark(tod);
      spot.intensity += ((on ? 1.7 : 0) - spot.intensity) * min(1, dt * 8);
      if (pv) {
        var fx = sin(pv.yaw), fz = cos(pv.yaw);
        spot.position.set(pv.pos.x + fx * pv.length * 0.45, pv.pos.y + 0.8, pv.pos.z + fz * pv.length * 0.45);
        spotTarget.position.set(pv.pos.x + fx * 22, pv.pos.y, pv.pos.z + fz * 22);
      }
    }
    // particles / skids / debris
    if (Game.renderer && Game.camera) {
      var rh = Game.renderer.domElement ? Game.renderer.domElement.height : 800;
      camScale = rh / (2 * Math.tan((Game.camera.fov || 60) * PI / 360));
    }
    SYS.smoke.mat.uniforms.uScale.value = camScale; SYS.fire.mat.uniforms.uScale.value = camScale; SYS.foam.mat.uniforms.uScale.value = camScale;
    if (GLOW) GLOW.mat.uniforms.uScale.value = camScale;
    updateSys(SYS.smoke, dt); updateSys(SYS.fire, dt); updateSys(SYS.foam, dt);
    if (SK) {
      SK.mat.uniforms.uTime.value = T;
      if (SK.dirty) { SK.geo.attributes.position.needsUpdate = true; SK.geo.attributes.aBirth.needsUpdate = true; SK.dirty = false; }
    }
    updateDebris(dt);
  }

  // v8.4: one-time showcase seeding (no world.js changes): 2 jet-skis in the Neon Marina basin, 1 parked helicopter on open flat ground near the spawn
  var seeded = false;
  function segDist(px, pz, ax, az, bx, bz) {
    var dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz, t = l2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
    var ex = ax + dx * t - px, ez = az + dz * t - pz; return Math.sqrt(ex * ex + ez * ez);
  }
  function nearRoad(x, z, d) {
    var roads = Game.world && Game.world.roads; if (!roads) return false;
    for (var i = 0; i < roads.length; i++) { var l = roads[i]; if (!l || !l.length) continue; for (var j = 0; j < l.length; j++) { var a = l[j], b = l[(j + 1) % l.length]; if (a && b && segDist(x, z, a.x, a.z, b.x, b.z) < d) return true; } }
    return false;
  }
  function seedWorld() {
    var W = Game.world; if (!W || !W.spawnPoints) return;
    seeded = true;
    try {
      var mb = W.spawnPoints.marinaBoats || [], n = 0, i, r, a;
      for (i = 0; i < mb.length && n < 2; i++) {
        var done = false;
        for (r = 0; r < 24 && !done; r += 6) for (a = 0; a < 8 && !done; a++) {
          var x = mb[i].x + cos(a * 0.785) * r, z = mb[i].z + sin(a * 0.785) * r;
          if (waterAt(x, z) && waterAt(x + 3, z) && waterAt(x - 3, z) && waterAt(x, z + 3) && waterAt(x, z - 3) && !worldCollide(x, z, 2.5)) { var jv = spawn('jetski', x, z, mb[i].yaw || 0, {}); jv.seeded = true; n++; done = true; }
        }
      }
      var sp = W.spawnPoints.player || { x: 0, z: 0 }, found = false;
      for (r = 30; r < 220 && !found; r += 10) for (a = 0; a < 20 && !found; a++) {
        var hx = sp.x + cos(a * 0.314) * r, hz = sp.z + sin(a * 0.314) * r;
        if (waterAt(hx, hz) || worldCollide(hx, hz, 9) || nearRoad(hx, hz, 14) || abs(groundAt(hx, hz)) > 0.3) continue;
        var hv = spawn('helicopter', hx, hz, a * 0.314, {}); hv.seeded = true; found = true;
      }
      // v8.6 airfield: 2 parked light planes + 1 jet at the stalls world.js laid out; else (no airfield) one plane on open flat ground near the spawn
      var ap = W.airport;
      if (ap && ap.spots) {
        for (i = 0; i < ap.spots.length && i < 2; i++) { var pl = spawn('plane', ap.spots[i].x, ap.spots[i].z, ap.spots[i].yaw, {}); pl.seeded = true; }
        if (ap.jetSpot) { var jt = spawn('jet', ap.jetSpot.x, ap.jetSpot.z, ap.jetSpot.yaw, {}); jt.seeded = true; }
      } else {
        found = false;
        for (r = 60; r < 260 && !found; r += 10) for (a = 0; a < 20 && !found; a++) {
          var qx = sp.x + cos(a * 0.314 + 0.15) * r, qz = sp.z + sin(a * 0.314 + 0.15) * r;
          if (waterAt(qx, qz) || worldCollide(qx, qz, 12) || nearRoad(qx, qz, 16) || abs(groundAt(qx, qz)) > 0.3) continue;
          var pl2 = spawn('plane', qx, qz, a * 0.314, {}); pl2.seeded = true; found = true;
        }
      }
    } catch (e) { console.error('[vehicle] seed', e); }
  }

  function init(game) {
    if (!Game.state.vehicles) Game.state.vehicles = [];
    initAll();
    if (Game.on) Game.on('settingsChanged', function () {
      var l = Game.state.vehicles;
      for (var i = 0; i < l.length; i++) if (l[i].info) { applyShadows(l[i].info); l[i].info.lod = -1; }
    });
  }

  // v5 multiplayer: physics-free visual for remote players' vehicles (not registered in Game.state.vehicles)
  function createVisual(type, colorHex) {
    if (!SPECS[type]) type = 'sedan';
    var s = SPECS[type];
    var info = buildModel(type, colorHex == null ? 0xcc2222 : colorHex);
    var root = info.group, bg = info.bodyG, ph = Math.random() * 6.28, wr = 0, lean = 0, t = 0;
    if (info.rider) info.rider.visible = true;
    if (info.shadow) info.shadow.visible = !shadowsOn();
    var vis = {
      mesh: root, type: type, info: info,
      update: function (dt, pose) {
        pose = pose || {};
        var sp = +pose.speed || 0, st = +pose.steer || 0, ln = +pose.lean || 0;
        if (!(dt > 0)) dt = 0;
        t += dt;
        wr += sp * dt / (s.wr || 0.3);
        var sa = st * s.steer * 0.8; if (s.bike) sa *= 0.6 / (1 + abs(sp) / 8);
        for (var i = 0; i < info.pivots.length; i++) {
          var rec = info.pivots[i];
          rec.mesh.rotation.x = wr;
          if (rec.extra) rec.extra.rotation.x = wr;
          if (rec.front) rec.pivot.rotation.y = sa;
        }
        if (info.steerG) info.steerG.rotation.y = -st * 0.45;
        if (s.bike) { lean += (ln - lean) * min(1, dt * 8); bg.rotation.z = lean; }
        else if (s.boat) { bg.position.y = sin(t * 2 + ph) * 0.06 * (0.3 + min(1, abs(sp) / 15)); bg.rotation.x = sin(t * 1.6 + ph) * 0.02 - min(0.08, abs(sp) * 0.003); bg.rotation.z = sin(t * 1.3 + ph * 2) * 0.03; }
        else if (s.heli) { bg.rotation.x = clamp(sp * 0.0042, -0.1, 0.2); bg.rotation.z = clamp(-st * sp * 0.004, -0.24, 0.24); }
        else if (s.air) { bg.rotation.z = clamp(-st * 0.7, -0.7, 0.7); bg.rotation.x = clamp(-(+pose.pitch || 0), -0.7, 0.7); }
        else { bg.rotation.z = clamp(-st * sp * 0.0025, -0.06, 0.06); }
        if (info.rotorG) { if (info.rotAxis === 'z') info.rotorG.rotation.z += dt * 40; else { info.rotorG.rotation.y += dt * 34; if (info.tailG) info.tailG.rotation.x += dt * 55; } }
      },
      setShadows: function (on) { for (var i = 0; i < info.casters.length; i++) info.casters[i].castShadow = !!on; },
      dispose: function () {
        if (root.parent) root.parent.remove(root);
        var g = [info.bodyGeo, info.hoodGeo, info.trimGeo, info.lampGeo];
        for (var i = 0; i < g.length; i++) if (g[i] && g[i].dispose) g[i].dispose();
        if (info.bodyMat && info.bodyMat.dispose) info.bodyMat.dispose();
        if (info.shadow && info.shadow.geometry) info.shadow.geometry.dispose();
      }
    };
    vis.setShadows(false);
    return vis;
  }

  Game.vehicle = {
    spawn: spawn,
    createVisual: createVisual,
    update: update,
    tryEnter: tryEnter,
    exit: function () { return exitVehicle(false); },
    damage: damage,
    ignite: function (v) { if (v && !v.dead) startBurning(v); },
    isLowDetail: isLow,
    explode: explode,
    repair: repair,
    hpFraction: hpFraction,
    honk: honk,
    isBoat: isBoat,
    isBike: isBike,
    isHeli: function (type) { return !!(SPECS[type] && SPECS[type].heli); },
    isPlane: function (type) { return !!(SPECS[type] && SPECS[type].air); },
    types: Object.keys(SPECS),
    specs: SPECS
  };
  Game.modules.vehicle = { init: init, update: update };
})();
