// Runs build() against an any-proxy THREE stub to catch typos / runtime errors.
function any() { const f = function () {}; return new Proxy(f, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : (k === 'far' ? 5000 : any()), set: () => true, apply: () => any(), construct: () => any() }); }
global.THREE = new Proxy({}, { get: (t, k) => (k === 'RepeatWrapping' ? 1 : any()) });
global.window = { Game: { modules: {}, state: { timeOfDay: 0.35 }, scene: any(), camera: any() } };
require('../js/world.js');
const g = window.Game; g.modules.world.init(g);
for (let i = 0; i < 100; i++) g.modules.world.update(3, g);
console.log('build stub OK');
