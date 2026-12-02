"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const A = require("./run-app.js").loadApp(root);
for (const name of ["experiments", "results-csv", "session"])
  vm.runInThisContext(fs.readFileSync(path.join(root, "js", name + ".js"), "utf8"));
const close = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

test("power: exact dBm conversion and exact 3 dB ratio", () => {
  close(A.link.wattsFromDbm(0), .001);
  close(A.link.wattsFromDbm(30), 1);
  close(A.link.wattsFromDbm(33), 1.9952623149688795);
  close(A.link.wattsFromDbm(40), 10);
  close(A.link.wattsFromDbm(33) / A.link.wattsFromDbm(30), Math.pow(10, .3));
});

test("effective aperture: independent reference, doubling and inverse", () => {
  const c = 299792458, f = 30e9;
  const area = 10 ** (43.2 / 10) * (c / f) ** 2 / (4 * Math.PI);
  close(A.DEFAULT_STATE.termEffectiveAreaM2, area, 1e-14);
  close(A.link.antennaGainDbi(A.DEFAULT_STATE), 43.2);
  close(A.link.gainFromEffectiveAreaDb(area * 2, 30) - 43.2, 10 * Math.log10(2));
  close(A.link.gainFromEffectiveAreaDb(area * 4, 30) - 43.2, 20 * Math.log10(2));
  close(A.link.gainFromEffectiveAreaDb(area, 60) - 43.2, 20 * Math.log10(2));
  for (const frequency of [10, 20, 30, 31]) for (const gain of [25, 43.2, 50])
    close(A.link.gainFromEffectiveAreaDb(A.link.effectiveAreaFromGain(gain, frequency), frequency), gain);
  for (const invalid of [0, -1, NaN, Infinity]) assert.throws(() => A.link.gainFromEffectiveAreaDb(invalid, 30));
});

test("Friis budget: power doubles SNR; aperture and free-space frequency terms cancel at fixed Aeff", () => {
  const s = { ...A.DEFAULT_STATE, termAntenna: "dish", rainZenithDb: 0 };
  const base = A.link.uplink(s, 550, 90);
  const twice = A.link.uplink({ ...s, termTxDbm: s.termTxDbm + 10 * Math.log10(2) }, 550, 90);
  close(twice.snrDb - base.snrDb, 10 * Math.log10(2));
  const larger = A.link.uplink({ ...s, termEffectiveAreaM2: s.termEffectiveAreaM2 * 4 }, 550, 90);
  close(larger.cn0DbHz - base.cn0DbHz, 20 * Math.log10(2));
  const frequency = A.link.uplink({ ...s, freqGHz: 20 }, 550, 90);
  close(frequency.cn0DbHz, base.cn0DbHz);
  // Это следствие фиксированных Aэфф, G/T, атмосферного ослабления; не прогноз реальной смены диапазона.
});

test("rotation sign, quarter sidereal day, inverse and invariant range/dot products", () => {
  const quarter = Math.PI / (2 * A.CONST.EARTH_ROTATION_RAD_S);
  const east = A.orbit.ecefToEci([1, 0, 0], quarter);
  east.forEach((v, k) => close(v, [0, 1, 0][k]));
  const ground = Object.values(A.orbit.fromLonLat(30, 60));
  const pos = new Float64Array(3), sat = A.orbit.buildWalker(1, 1, 0, "delta");
  for (const t of [0, 1234, quarter, 86400, 86401, 7 * 86400]) {
    A.orbit.positionsAt(sat, t, 550, 53, pos, true);
    const eci = A.orbit.ecefToEci(pos, t), city = A.orbit.ecefToEci(ground, t);
    A.orbit.eciToEcef(eci, t).forEach((v, k) => close(v, pos[k]));
    close(dot(pos, ground), dot(eci, city));
    const range = (p, g) => Math.hypot(...p.map((v, k) => v * (6371.0087714 + 550) - g[k] * 6371.0087714));
    close(range(Array.from(pos), ground), range(eci, city), 1e-8);
    const normal = A.orbit.planeNormalAt(0, t, 550, 53, false);
    const inertial = A.orbit.ecefToEci(normal, t);
    inertial.forEach((v, k) => close(v, [0, -Math.sin(53 * Math.PI / 180), Math.cos(53 * Math.PI / 180)][k]));
    close(dot(pos, A.orbit.planeNormalAt(0, t, 550, 53, true)), 0);
  }
});

test("actual globe renderer: ECI planes stay put, Earth turns; frame switch has no camera jump", () => {
  const ellipses = [];
  const ctx = new Proxy({ ellipse: (...args) => ellipses.push(args), measureText: () => ({ width: 10 }) },
    { get: (o, k) => k in o ? o[k] : () => {} });
  global.getComputedStyle = () => ({ getPropertyValue: () => "#888" });
  global.document = { documentElement: {} };
  const canvas = { width: 720, height: 720, parentElement: { clientWidth: 720, clientHeight: 720 },
    style: {}, getContext: () => ctx, addEventListener() {} };
  vm.runInThisContext(fs.readFileSync(path.join(root, "js/globe.js"), "utf8"));
  A.globe.init(canvas, () => {});
  A.globe.layers.footprints = false; A.globe.layers.availability = false;
  const s = { ...A.DEFAULT_STATE, useJ2: false }, sats = A.orbit.buildWalker(1, 1, 0, "delta");
  const quarter = Math.PI / (2 * A.CONST.EARTH_ROTATION_RAD_S);
  A.globe.draw(sats, s, 0, 25); const first = ellipses.at(-1);
  A.globe.draw(sats, s, quarter, 25); const second = ellipses.at(-1);
  assert.ok(first && second); first.forEach((v, k) => close(v, second[k], 1e-9));
  const rotation = A.globe.viewRotation(quarter);
  close(rotation[0] - A.globe.viewRotation(0)[0], 90);
  A.globe.setFrame("ecef");
  A.globe.viewRotation(quarter).forEach((v, k) => close(v, rotation[k]));
  close(A.globe.viewRotation(0)[0], A.globe.viewRotation(quarter)[0]);
  A.globe.setFrame("eci");
  const projection = t => d3.geoOrthographic().rotate(A.globe.viewRotation(t));
  const p0 = projection(0)([0, 0]), p1 = projection(quarter)([0, 0]);
  assert.ok(Math.hypot(p0[0] - p1[0], p0[1] - p1[1]) > 1);
});

test("v5 links preserve gain at their frequency; v6 links preserve physical effective aperture", () => {
  for (const hash of ["#f=20", "#f=10&gt=50", "#f=31&gt=25"]) {
    const restored = { ...A.DEFAULT_STATE, ...A.session.decode(hash) };
    const expected = new URLSearchParams(hash.slice(1)).get("gt") || 43.2;
    close(A.link.antennaGainDbi(restored), Number(expected));
    const again = { ...A.DEFAULT_STATE, ...A.session.decode(A.session.encode(restored)) };
    close(again.termEffectiveAreaM2, restored.termEffectiveAreaM2, 1e-15);
  }
  close(A.link.antennaGainDbi({ ...A.DEFAULT_STATE, ...A.session.decode("#v=6&f=20") }), 43.2 + 20 * Math.log10(2 / 3));
});

test("legacy gain-based CSV converts to Aeff, including old fixed-gain frequency experiments", () => {
  const file = fs.readFileSync(path.join(root, "verify/fixtures/v5-gain.csv"), "utf8");
  const entries = A.resultsCsv.parse(file), entry = entries.find(e => e.experiment);
  close(A.link.antennaGainDbi(entry.state), 43.2);
  close(A.link.antennaGainDbi(entry.experiment.before.state), 43.2);
  assert.equal(entry.experiment.legacy, true);
  assert.deepEqual(A.experiments.changedKeys(entry.experiment.before.state, entry.state), ["freqGHz", "termEffectiveAreaM2"]);
  const calculated = A.model.solve(entry.state);
  const roundTrip = A.resultsCsv.parse(A.resultsCsv.stringify([{ ...entry, ...A.experiments.snapshot(calculated) }]));
  close(roundTrip[0].state.termEffectiveAreaM2, entry.state.termEffectiveAreaM2, 1e-15);
  assert.equal(roundTrip[0].experiment.legacy, true);
});
