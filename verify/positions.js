#!/usr/bin/env node
/*
 * verify/positions.js
 * Положения спутников из orbit.positionsAt приложения, для verify/motion_check.py.
 *
 *   node verify/positions.js <папка версии> '<JSON со списком орбит>'
 *
 * Каждая орбита: { id, h, i, raan0, u0, useJ2, times }; углы в радианах, время в секундах.
 * Ответ: { id: [[x, y, z] в км, во вращающейся системе приложения (θ = ω⊕·t)], ... }.
 */
"use strict";
const { loadApp } = require("./run-app.js");
const App = loadApp(process.argv[2]);
const out = {};
for (const c of JSON.parse(process.argv[3])) {
  const pos = new Float64Array(3);
  const a = App.CONST.EARTH_RADIUS_KM + c.h;
  out[c.id] = c.times.map(t => {
    App.orbit.positionsAt([{ raan0: c.raan0, u0: c.u0 }], t, c.h, c.i, pos, c.useJ2);
    return [pos[0] * a, pos[1] * a, pos[2] * a];
  });
}
out._RE = App.CONST.EARTH_RADIUS_KM;
process.stdout.write(JSON.stringify(out));
