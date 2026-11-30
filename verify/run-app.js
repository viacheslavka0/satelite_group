#!/usr/bin/env node
/*
 * verify/run-app.js
 * Запускает расчётную часть приложения в node, без браузера: минимальная заглушка
 * window и те же файлы, что подключает index.html, в том же порядке.
 *
 *   node verify/run-app.js                         JSON по всем сценариям из verify/cases.json
 *   node verify/run-app.js --set satGainDbi=38     переопределить параметр (можно несколько)
 *   node verify/run-app.js --case default          только один сценарий
 *   node verify/run-app.js --no-coverage           без покрытия
 *   node verify/run-app.js --selftest              самопроверка приложения (19 проверок)
 *   node verify/run-app.js --convergence           проверка сходимости по каждому сценарию
 *   node verify/run-app.js --root terminal --cases-file verify/cases-terminal.json
 *   node verify/run-app.js ... --tracks             добавить трассы спутников (если версия их умеет)
 *                                                  то же для версии с абонентским терминалом
 *
 * Скрипт — инструмент проверки, в страницу не входит. Файлы приложения исполняются
 * через vm.runInThisContext, как их исполнил бы браузер; само приложение eval не использует.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DEFAULT_ROOT = path.resolve(__dirname, "..");

/* Файлы расчётной части в порядке index.html. Интерфейсные (globe, chart, ui, app) не нужны. */
const FILES = [
  "js/vendor/d3.min.js",
  "js/data/geo-data.js",
  "js/format.js",
  "js/config.js",
  "js/orbit.js",
  "js/coverage.js",
  "js/link-budget.js",
  "js/model.js",
  "js/formulas.js",
  "js/selftest.js",
  "js/sweep.js"
];

/* root — папка версии: корень проекта или terminal/ (вариант с абонентским терминалом). */
function loadApp(root) {
  const base = root ? path.resolve(root) : DEFAULT_ROOT;
  globalThis.window = globalThis;
  globalThis.self = globalThis;
  for (const f of FILES) {
    const file = path.join(base, f);
    vm.runInThisContext(fs.readFileSync(file, "utf8"), { filename: file });
  }
  return globalThis.App;
}

function parseArgs(argv) {
  const out = { sets: [], cases: [], coverage: true, root: null, casesFile: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--set") out.sets.push(argv[++i]);
    else if (a === "--case") out.cases.push(argv[++i]);
    else if (a === "--no-coverage") out.coverage = false;
    else if (a === "--selftest") out.selftest = true;
    else if (a === "--root") out.root = argv[++i];
    else if (a === "--cases-file") out.casesFile = argv[++i];
    else if (a === "--tracks") out.tracks = true;
    else if (a === "--convergence") out.convergence = true;
  }
  return out;
}

/* Та же самопроверка, что по кнопке «Запустить проверку», только в консоли. */
function printSelftest(App) {
  const tests = App.selftest.run();
  const passed = tests.filter(t => t.pass).length;
  for (const t of tests) {
    const nums = t.expected === null ? "" :
      `  ожидаем ${t.expected}  получили ${t.actual}  допуск ${t.tol} ${t.unit}`;
    process.stdout.write(`${t.pass ? "ок  " : "НЕТ "} ${t.group}: ${t.name}${nums}\n`);
  }
  process.stdout.write(`Итого: ${passed} из ${tests.length}\n`);
  return passed === tests.length;
}

/* Сценарии общие с verify/independent.py: verify/cases.json. */
/* Проверка сходимости приложения (та же, что по кнопке): сетка и шаг вдвое мельче, окно 3 ч. */
function printConvergence(App, name, state) {
  const run = App.selftest.convergenceRun(state);
  while (!run.advance(100000)) { /* считаем до конца */ }
  const res = run.result();
  process.stdout.write(`\n${name}\n`);
  for (const r of res.rows) {
    process.stdout.write(`  ${r.label.padEnd(30)} точек ${String(r.gridPoints).padStart(5)}  шаг ${r.stepS} с  ` +
      `непр. ${r.continuousShare.toFixed(2)} %  доступн. ${r.meanAvailability.toFixed(2)} %  ` +
      `G99 ${r.gapP99Min} мин  без связи ${r.noCoverageShare.toFixed(2)} %\n`);
  }
  const d = res.resolution;
  process.stdout.write(`  разброс по разрешению: непр. ${d.continuousShare.toFixed(2)} п.п., ` +
    `G99 ${d.gapP99Min} мин\n`);
}

function buildCases(App, sets, casesFile) {
  const list = JSON.parse(fs.readFileSync(casesFile || path.join(__dirname, "cases.json"), "utf8"));
  const cases = {};
  for (const c of list) {
    const preset = c.preset ? App.PRESETS.find(p => p.id === c.preset) : null;
    cases[c.id] = Object.assign({}, App.DEFAULT_STATE, preset ? preset.values : {}, c.set);
  }
  for (const c of Object.values(cases)) {
    for (const kv of sets) {
      const [k, v] = kv.split("=");
      c[k] = isFinite(Number(v)) ? Number(v) : v;
    }
  }
  return cases;
}

/* Только числа и плоские объекты: массивы точек и спутников в отчёт не нужны. */
function plain(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (typeof v === "number" || typeof v === "boolean" || typeof v === "string" || v === null) out[k] = v;
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const App = loadApp(args.root);
  if (args.selftest) {
    process.exitCode = printSelftest(App) ? 0 : 1;
    return;
  }
  let cases = buildCases(App, args.sets, args.casesFile);
  if (args.cases.length) cases = Object.fromEntries(Object.entries(cases).filter(([k]) => args.cases.includes(k)));
  if (args.convergence) {
    for (const [name, state] of Object.entries(cases)) printConvergence(App, name, state);
    return;
  }

  const result = { const: plain(App.CONST), cases: {} };
  for (const [name, state] of Object.entries(cases)) {
    const t0 = Date.now();
    const r = App.model.solve(state, { skipCoverage: !args.coverage });
    result.cases[name] = {
      seconds: (Date.now() - t0) / 1000,
      state,
      top: plain(r),
      zenith: plain(r.zenith),
      edge: plain(r.edge),
      metrics: plain(r.metrics),
      coverage: plain(r.coverage),
      requirements: r.requirements.map(q => ({ key: q.key, value: q.value, pass: q.pass })),
      cities: r.cities || null,
      // в версии с поправкой J2 к движению по орбите виток от узла до узла длится 2π/u̇, а не 2π/n
      j2AlongTrack: !!App.orbit.argLatRateRadS,
      // трасса: по одному спутнику на плоскость, один виток от узла до узла с шагом T/120
      tracks: args.tracks && App.orbit.groundTrack ? r.sats.filter(q => q.index === 0).map(q => {
        const T = App.orbit.argLatRateRadS
          ? 2 * Math.PI / App.orbit.argLatRateRadS(state.altitudeKm, state.inclinationDeg, state.useJ2)
          : App.orbit.periodSeconds(state.altitudeKm);
        return { plane: q.plane, raan0: q.raan0, u0: q.u0, t0: 0, t1: T, steps: 120,
                 points: App.orbit.groundTrack(q, state.altitudeKm, state.inclinationDeg, state.useJ2, 0, T, T / 120) };
      }) : undefined
    };
  }
  process.stdout.write(JSON.stringify(result, null, 1) + "\n");
}

if (require.main === module) main();
module.exports = { loadApp, buildCases };
