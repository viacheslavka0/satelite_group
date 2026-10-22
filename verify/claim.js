#!/usr/bin/env node
/*
 * verify/claim.js
 * Проверка главного вывода занятия: сколько аппаратов нужно для выполнения ТЗ
 * при заданном усилении антенны спутника. Считает модель приложения (App.model.solve).
 *
 *   node verify/claim.js --gain 30                    поиск минимума при 30 дБи
 *   node verify/claim.js --gain 38 --alts 600,800     только заданные высоты
 *   node verify/claim.js --gain 30 --set bandwidthKHz=360
 *   node verify/claim.js --root terminal --set rainZenithDb=3   версия с терминалом
 *   node verify/claim.js --gain 30 --robust           ТЗ должно выполняться и при вдвое
 *                                                     более мелких сетке и шаге по времени
 *
 * Что перебирается. Линия связи входит в покрытие только через угол места, поэтому
 * для каждой высоты берётся наименьший целый угол места (не ниже 5°, предел ползунка),
 * при котором запас на краю зоны не меньше порога ТЗ: меньший угол — шире зона,
 * а покрытие от расширения зоны может только вырасти. Дальше по сетке:
 *   схема «дельта»: наклонение 55…90° через 5°; «звезда»: 75…90° через 5°;
 *   P = 2…30, F = 0…min(5, P − 1); S подбирается делением пополам
 *   (в предположении, что покрытие растёт с S, — для схем Уокера это почти всегда так).
 * Ищется наименьшее T = P·S, при котором App.model.allPassed() истинно.
 * Найденный минимум — верхняя оценка истинного: более мелкая сетка наклонений
 * или F > 5 могут дать на несколько аппаратов меньше.
 */
"use strict";

const { loadApp } = require("./run-app.js");
const rootArg = process.argv.indexOf("--root");
const App = loadApp(rootArg >= 0 ? process.argv[rootArg + 1] : undefined);

function parseArgs(argv) {
  const out = { gain: null, alts: null, sets: [], json: false, maxP: 30, robust: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--gain") out.gain = Number(argv[++i]);
    else if (a === "--alts") out.alts = argv[++i].split(",").map(Number);
    else if (a === "--set") out.sets.push(argv[++i]);
    else if (a === "--json") out.json = true;
    else if (a === "--maxP") out.maxP = Number(argv[++i]);
    else if (a === "--robust") out.robust = true;
  }
  return out;
}

/* Пункты ТЗ, которые зависят только от линии, а не от покрытия (запас или скорость на краю). */
const COVERAGE_KEYS = ["continuousShare", "gapP99Min"];

/** Наименьший целый угол места из диапазона ползунка, при котором выполнены пункты ТЗ по линии. */
function bestElevation(state, h) {
  const ctrl = App.CONTROLS_ORBIT.find(c => c.key === "minElevationDeg");
  for (let e = ctrl.min; e <= ctrl.max; e++) {
    const r = App.model.solve(Object.assign({}, state, { altitudeKm: h, minElevationDeg: e }), { skipCoverage: true });
    if (r.requirements.filter(q => !COVERAGE_KEYS.includes(q.key)).every(q => q.pass)) return e;
  }
  return null;
}

let solves = 0;
let ROBUST = false;
let fineGrid = null;

/* ТЗ по покрытию на произвольном разрешении: те же пороги, что в App.REQUIREMENTS. */
function coveragePasses(state, options) {
  const s = App.model.coverageState(state);
  const sats = App.orbit.buildWalker(s.planes, s.satsPerPlane, s.phasing, s.pattern);
  const c = App.coverage.compute(sats, s, options);
  const m = { continuousShare: c.continuousShare * 100, gapP99Min: c.gapP99Min };
  return App.REQUIREMENTS.filter(q => q.key in m)
    .every(q => (q.cmp === "gte" ? m[q.key] >= q.target : m[q.key] <= q.target));
}

/*
 * Проходит ли вариант ТЗ. В режиме --robust вариант засчитывается, только если ТЗ
 * выполнено ещё и на вдвое более мелкой сетке и при вдвое меньшем шаге по времени:
 * иначе поиск минимума «находит» варианты, проходящие только за счёт дискретизации.
 */
function passes(state) {
  solves++;
  const r = App.model.solve(state);
  let ok = App.model.allPassed(r);
  if (ok && ROBUST) {
    if (!fineGrid) {
      const g = App.coverage.gridInfo;
      fineGrid = App.coverage.buildGrid(g.latStep / 2, g.lonStep / 2);
    }
    const day = App.coverage.windowByKey("day");
    ok = coveragePasses(state, { stepS: day.stepS / 2 }) && coveragePasses(state, { grid: fineGrid });
  }
  return { ok, r };
}

function candidates(maxP) {
  const geo = [];
  for (const i of [70, 75, 65, 80, 60, 85, 90, 55]) geo.push({ pattern: "delta", inclinationDeg: i });
  for (const i of [85, 90, 80, 75]) geo.push({ pattern: "star", inclinationDeg: i });
  const list = [];
  for (const g of geo) {
    for (let P = 2; P <= maxP; P++) {
      for (let F = 0; F <= Math.min(5, P - 1); F++) list.push(Object.assign({ planes: P, phasing: F }, g));
    }
  }
  return list;
}

function searchAltitude(base, h, maxP) {
  const minEl = bestElevation(base, h);
  if (minEl === null) return { altitudeKm: h, minElevationDeg: null, best: null };
  const S_MAX = App.CONTROLS_ORBIT.find(c => c.key === "satsPerPlane").max;
  let best = Infinity, bestState = null, bestR = null;

  for (const c of candidates(maxP)) {
    const hi0 = Math.min(S_MAX, Math.floor((best - 1) / c.planes));
    if (!isFinite(hi0) || hi0 < 1) continue;
    const mk = S => Object.assign({}, base, c, { altitudeKm: h, minElevationDeg: minEl, satsPerPlane: S });
    const top = passes(mk(hi0));
    if (!top.ok) continue;
    let lo = 1, hi = hi0, hiR = top.r;        // hi проходит, ищем наименьшее проходящее
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const t = passes(mk(mid));
      if (t.ok) { hi = mid; hiR = t.r; } else lo = mid + 1;
    }
    const T = c.planes * hi;
    if (T < best) { best = T; bestState = mk(hi); bestR = hiR; }
  }
  if (!bestState) return { altitudeKm: h, minElevationDeg: minEl, best: null };
  const m = bestR.metrics;
  return {
    altitudeKm: h, minElevationDeg: minEl, best,
    config: {
      pattern: bestState.pattern, inclinationDeg: bestState.inclinationDeg,
      planes: bestState.planes, satsPerPlane: bestState.satsPerPlane, phasing: bestState.phasing
    },
    metrics: {
      continuousShare: m.continuousShare, gapP99Min: m.gapP99Min,
      edgeMarginDb: m.edgeMarginDb, zenithMarginDb: m.zenithMarginDb
    }
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  ROBUST = args.robust;
  const base = Object.assign({}, App.DEFAULT_STATE, args.gain !== null ? { satGainDbi: args.gain } : {});
  for (const kv of args.sets) {
    const [k, v] = kv.split("=");
    base[k] = isFinite(Number(v)) ? Number(v) : v;
  }
  const alts = args.alts || [300, 350, 400, 450, 500, 550, 600, 700, 800, 900, 1000, 1100, 1200, 1400];
  const t0 = Date.now();
  const rows = [];
  for (const h of alts) {
    const row = searchAltitude(base, h, args.maxP);
    rows.push(row);
    if (!args.json) {
      const c = row.config;
      process.stdout.write(
        `h=${h} км  ε=${row.minElevationDeg === null ? "—" : row.minElevationDeg + "°"}  ` +
        (row.best === null ? "ТЗ не выполнено в пространстве поиска\n" :
          `T=${row.best}  ${c.pattern} ${c.inclinationDeg}° ${c.planes}×${c.satsPerPlane} F=${c.phasing}  ` +
          `непр.=${row.metrics.continuousShare.toFixed(2)} %  G99=${row.metrics.gapP99Min} мин  ` +
          `запас=${row.metrics.edgeMarginDb.toFixed(2)} дБ\n`));
    }
  }
  const valid = rows.filter(r => r.best !== null);
  const overall = valid.length ? valid.reduce((a, b) => (b.best < a.best ? b : a)) : null;
  const out = { gain: args.gain, sets: args.sets, robust: args.robust, overall, rows, solves, seconds: (Date.now() - t0) / 1000 };
  if (args.json) process.stdout.write(JSON.stringify(out) + "\n");
  else process.stdout.write(`Минимум: ${overall ? overall.best + " при h = " + overall.altitudeKm + " км" : "нет"}; ` +
                            `расчётов ${solves}, ${out.seconds.toFixed(0)} с\n`);
}

main();
