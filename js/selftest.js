/*
 * selftest.js
 * Самопроверка расчётной части. Запускается прямо в браузере кнопкой
 * «Проверить модель» и печатает таблицу: что проверяли, что должно было
 * получиться, что получилось.
 *
 * Проверки трёх видов:
 *   «эталон»        — сравнение с величиной, известной независимо от этой программы
 *                     (звёздные сутки, первая космическая, определение солнечно-синхронной орбиты);
 *   «согласованность» — одна и та же величина, посчитанная двумя разными способами;
 *   «предельный случай» — ответ, который можно назвать не считая.
 *
 * Каждая проверка содержит допуск. Допуск не подгонялся под результат:
 * он выбран из точности самого эталона.
 */
"use strict";

(function () {
  const C = App.CONST, orbit = App.orbit, link = App.link;
  const DEG = C.DEG;

  const tests = [];
  const check = (group, name, expected, actual, tol, unit, note) =>
    tests.push({ group, name, expected, actual, tol, unit, note,
                 pass: Math.abs(actual - expected) <= tol });
  const checkBool = (group, name, ok, note) =>
    tests.push({ group, name, expected: null, actual: null, tol: null, unit: "",
                 note, pass: !!ok });

  function run() {
    tests.length = 0;

    /* ---------- Эталонные величины ---------- */

    // Геостационарная орбита: период равен звёздным суткам 23 ч 56 мин 4,09 с.
    // Большая полуось 42 164,17 км — справочная величина, независимая от этой программы.
    const geoAlt = 42164.17 - C.EARTH_RADIUS_KM;
    check("Эталон", "Период геостационарной орбиты",
      86164.09, orbit.periodSeconds(geoAlt), 2, "с",
      "Большая полуось 42 164,17 км. Ожидаются звёздные сутки.");

    // Первая космическая скорость у поверхности Земли: √(μ/R) = 7,910 км/с при R = 6371 км
    // (справочные 7,905 км/с относятся к экваториальному радиусу 6378 км).
    check("Эталон", "Первая космическая скорость",
      7.910, orbit.orbitalSpeed(0), 0.001, "км/с",
      "Круговая скорость на нулевой высоте при среднем радиусе 6371 км.");

    // Солнечно-синхронная орбита: прецессия узла равна 360° за тропический год,
    // то есть 0,9856 °/сут. Высота 800 км требует наклонения около 98,6°.
    check("Эталон", "Прецессия узла солнечно-синхронной орбиты",
      0.9856, orbit.nodalRegressionRadS(800, 98.6) / DEG * 86400, 0.02, "°/сут",
      "800 км, наклонение 98,6°. Проверяет формулу J2 целиком.");

    // Скорость движения по орбите с поправкой J2 против аналитического пропагатора J2
    // (Vallado, 2013, ур. 9-39 и 9-41), посчитанного отдельной программой: большая полуось
    // 6928,137 км (550 км над экватором), наклонение 53°. Разница констант μ и J2 даёт ~1e-5 °/сут.
    check("Эталон", "Скорость движения по орбите с J2",
      5423.1136, orbit.argLatRateRadS(6928.137 - C.EARTH_RADIUS_KM, 53, true) / DEG * 86400, 0.001, "°/сут",
      "a = 6928,137 км, i = 53°. Без поправки J2 было бы 5419,77 °/сут.");

    // Положение спутника через сутки против того же пропагатора J2, в той же вращающейся
    // системе (поворот Земли ω⊕·t). Спутник стартует из восходящего узла, Ω0 = 0.
    // Без поправки J2 к движению по орбите расхождение было бы 400–900 км.
    {
      const ref = [
        { a: 6978.137, i: 85, v: [0.699705849406, -0.081901262393, -0.709721006823] },
        { a: 6928.137, i: 53, v: [0.938072684774, 0.147417877524, 0.313508544488] }
      ];
      const out = new Float64Array(3);
      let worstKm = 0;
      for (const q of ref) {
        orbit.positionsAt([{ raan0: 0, u0: 0 }], 86400, q.a - C.EARTH_RADIUS_KM, q.i, out, true);
        worstKm = Math.max(worstKm, Math.hypot(out[0] - q.v[0], out[1] - q.v[1], out[2] - q.v[2]) * q.a);
      }
      check("Эталон", "Положение спутника через сутки против пропагатора J2",
        0, worstKm, 0.05, "км",
        "Орбиты a = 6978,137 км, i = 85° и a = 6928,137 км, i = 53°. Остаток — от разницы констант μ и J2.");
    }

    // Постоянная в формуле потерь: при d = 1 км и f = 1 ГГц потери равны справочным 92,45 дБ.
    check("Эталон", "Потери на трассе, d = 1 км, f = 1 ГГц",
      92.45, link.freeSpaceLossDb(1, 1), 0.005, "дБ",
      "Справочная константа 92,45 против 20·lg(4π·10¹²/c), посчитанной из скорости света.");

    // Постоянная Больцмана в децибелах: справочные −228,6 дБВт/(К·Гц).
    check("Эталон", "Постоянная Больцмана в децибелах",
      -228.6, C.BOLTZMANN_DBW_K_HZ, 0.005, "дБВт/(К·Гц)",
      "Входит в C/N₀ через G/T. Считается из k, а не вписана числом.");

    // Зона видимости Iridium: высота 780 км, рабочий угол места 8,2°.
    // Радиус пятна по поверхности около 2200 км по открытым данным.
    check("Эталон", "Радиус зоны видимости Iridium",
      2200, orbit.footprintRadiusKm(780, 8.2), 60, "км",
      "780 км, угол места 8,2°.");

    /* ---------- Согласованность ---------- */

    // Наклонная дальность двумя путями: через угол места и через теорему косинусов
    // с центральным углом λ. Формулы выведены независимо и должны совпасть.
    let worstRange = 0;
    for (const h of [300, 550, 780, 1200, 2000]) {
      for (const e of [0, 5, 25, 60, 89]) {
        const d1 = link.slantRangeKm(h, e);
        const lam = orbit.footprintAngle(h, e);
        const R = C.EARTH_RADIUS_KM, r = R + h;
        const d2 = Math.sqrt(R * R + r * r - 2 * R * r * Math.cos(lam));
        worstRange = Math.max(worstRange, Math.abs(d1 - d2));
      }
    }
    check("Согласованность", "Дальность: угол места против теоремы косинусов",
      0, worstRange, 1e-6, "км", "25 сочетаний высоты и угла места.");

    // Доплер: аналитическая формула против численной производной дальности
    // вдоль настоящего пролёта через зенит.
    const st = Object.assign({}, App.state, { freqGHz: 30 });
    let worstDoppler = 0;
    for (const h of [400, 550, 1200]) {
      const n = orbit.meanMotion(h), R = C.EARTH_RADIUS_KM, r = R + h;
      const range = g => Math.sqrt(R * R + r * r - 2 * R * r * Math.cos(g));
      for (const elev of [5, 20, 45, 70]) {
        const lam = orbit.footprintAngle(h, elev);
        const dt = 0.01;
        const dRangeDt = (range(lam + n * dt) - range(lam - n * dt)) / (2 * dt);   // км/с
        const numeric = st.freqGHz * 1e9 * dRangeDt / C.LIGHT_SPEED_KM_S / 1000;   // кГц
        const analytic = link.dopplerKHz(st, h, elev);
        worstDoppler = Math.max(worstDoppler, Math.abs(numeric - analytic));
      }
    }
    check("Согласованность", "Доплер: формула против производной дальности",
      0, worstDoppler, 0.05, "кГц", "Пролёт через зенит, 12 точек.");

    // На угле места, где запас выходит в ноль, предел скорости обязан равняться требуемой:
    // пункт ТЗ про скорость и рабочий угол места — одно и то же условие.
    let worstRate = 0;
    for (const ant of ["flat", "dish"]) {
      for (const rain of [0, 3, 8]) {
        for (const h of [400, 800, 1600]) {
          const s = Object.assign({}, App.state, { termAntenna: ant, rainZenithDb: rain });
          const work = link.minWorkingElevation(s, h);
          if (work === null || work < 1e-6) continue;
          const rate = link.uplink(s, h, work).rateMbps;
          worstRate = Math.max(worstRate, Math.abs(rate - App.SERVICE.edgeRateMbps));
        }
      }
    }
    check("Согласованность", "Скорость на рабочем угле места равна требуемой",
      0, worstRate, 1e-3, "Мбит/с", "Шеннон и требуемое ОСШ сходятся на одном угле: 18 сочетаний.");

    // Быстрый расчёт покрытия против прямого перебора.
    let worstCoverage = 0, worstGapDiff = 0;
    for (const p of App.PRESETS.slice(0, 2)) {
      const s = Object.assign({}, App.state, p.values, { window: "short" });
      const sats = orbit.buildWalker(s.planes, s.satsPerPlane, s.phasing, s.pattern);
      const fast = App.coverage.compute(sats, s);
      const ref = App.coverage.computeReference(sats, s);
      worstCoverage = Math.max(worstCoverage,
        Math.abs(fast.continuousShare - ref.continuousShare),
        Math.abs(fast.meanAvailability - ref.meanAvailability));
      worstGapDiff = Math.max(worstGapDiff, Math.abs(fast.maxGapMin - ref.maxGapMin));
    }
    check("Согласованность", "Покрытие: быстрый обход против прямого перебора",
      0, worstCoverage, 1e-12, "доли", "Два независимых алгоритма на двух сценариях.");
    check("Согласованность", "Перерывы: быстрый обход против прямого перебора",
      0, worstGapDiff, 1e-12, "мин", "");

    /* ---------- Предельные случаи ---------- */

    // Спутник в зените: дальность равна высоте орбиты.
    check("Предельный случай", "Дальность в зените равна высоте",
      550, link.slantRangeKm(550, 90), 1e-9, "км", "");

    // Угол места 0: дальность равна касательной к Земле.
    {
      const R = C.EARTH_RADIUS_KM, r = R + 550;
      check("Предельный случай", "Дальность у горизонта",
        Math.sqrt(r * r - R * R), link.slantRangeKm(550, 0), 1e-9, "км",
        "Катет прямоугольного треугольника: луч касается Земли.");
    }

    // Экваториальная группировка не может обслуживать Россию.
    {
      const s = Object.assign({}, App.state,
        { inclinationDeg: 0, planes: 8, satsPerPlane: 8, window: "short" });
      const sats = orbit.buildWalker(s.planes, s.satsPerPlane, s.phasing, s.pattern);
      const cov = App.coverage.compute(sats, s);
      checkBool("Предельный случай", "Наклонение 0° не даёт покрытия России",
        cov.meanAvailability < 1e-9,
        "Получено " + (cov.meanAvailability * 100).toFixed(3) + " % времени.");
    }

    // Один спутник, даже высокий и с широкой зоной, страну непрерывно не закрывает: он улетает.
    {
      const s = Object.assign({}, App.state,
        { planes: 1, satsPerPlane: 1, inclinationDeg: 90, minElevationDeg: 5,
          altitudeKm: 2000, window: "short" });
      const sats = orbit.buildWalker(1, 1, 0, "delta");
      const cov = App.coverage.compute(sats, s);
      checkBool("Предельный случай", "Один спутник не закрывает страну непрерывно",
        cov.continuousShare < 1,
        "Непрерывно покрыто " + (cov.continuousShare * 100).toFixed(1) + " % площади.");
    }

    // Все положения спутников — единичные векторы, широта не выходит за наклонение.
    {
      const sats = orbit.buildWalker(6, 6, 1, "delta");
      const out = new Float64Array(3 * sats.length);
      let worstNorm = 0, worstLat = 0;
      for (let t = 0; t < 6000; t += 137) {
        orbit.positionsAt(sats, t, 550, 53, out, true);
        for (let j = 0; j < sats.length; j++) {
          const x = out[3 * j], y = out[3 * j + 1], z = out[3 * j + 2];
          worstNorm = Math.max(worstNorm, Math.abs(Math.hypot(x, y, z) - 1));
          worstLat = Math.max(worstLat, Math.abs(Math.asin(z) / DEG));
        }
      }
      check("Предельный случай", "Длина вектора положения",
        1, 1 + worstNorm, 1e-12, "", "Положения нормированы на единицу.");
      check("Предельный случай", "Наибольшая широта не выше наклонения",
        53, worstLat, 0.001, "°", "Наклонение 53°.");
    }

    // При наклонении 60° (sin² i = 3/4) поправки J2 к перицентру и к средней аномалии
    // взаимно гасятся: спутник движется по орбите с кеплеровской скоростью n.
    check("Предельный случай", "Наклонение 60°: поправка J2 к движению по орбите равна нулю",
      1, orbit.argLatRateRadS(550, 60, true) / orbit.meanMotion(550), 1e-12, "",
      "Отношение u̇ / n при 550 км и 60°.");

    // Эффективный угол места не ниже заявленного и не ниже рабочего.
    {
      let consistent = true;
      for (const el of [5, 15, 25, 40]) {
        for (const rain of [0, 3, 8]) {
          const s = Object.assign({}, App.state, { minElevationDeg: el, rainZenithDb: rain });
          const eff = App.model.effectiveElevationDeg(s);
          const work = link.minWorkingElevation(s, s.altitudeKm);
          if (eff < el - 1e-9) consistent = false;
          if (work !== null && eff < work - 1e-9) consistent = false;
          if (work !== null && eff > Math.max(el, work) + 1e-9) consistent = false;
        }
      }
      checkBool("Предельный случай", "Эффективный угол места не ниже заявленного и рабочего",
        consistent, "12 сочетаний угла места и ослабления в дожде.");
    }

    // Запас по линии растёт с углом места.
    {
      let monotonic = true;
      const s = Object.assign({}, App.state);
      let prev = -Infinity;
      for (let e = 0; e <= 90; e += 1) {
        const m = link.uplink(s, 550, e).marginDb;
        if (m < prev - 1e-12) monotonic = false;
        prev = m;
      }
      checkBool("Предельный случай", "Запас растёт вместе с углом места", monotonic,
        "Проверка обосновывает поиск делением отрезка в minWorkingElevation.");
    }

    // Трасса спутника: подспутниковая точка не уходит севернее наклонения и доходит до него.
    {
      const sat = orbit.buildWalker(1, 1, 0, "delta")[0];
      const T = orbit.periodSeconds(550);
      const track = orbit.groundTrack(sat, 550, 53, true, 0, T, 10);
      const maxLat = Math.max(...track.map(q => Math.abs(q[1])));
      check("Предельный случай", "Трасса: наибольшая широта равна наклонению",
        53, maxLat, 0.01, "°", "Один виток на 550 км, наклонение 53°, отсчёт каждые 10 с.");
    }

    // Сдвиг трассы за виток. Спутник стартует в восходящем узле; через Tу = 2π/u̇ он снова
    // в узле, а Земля под ним повернулась: долгота узла сместилась на (Ω̇ − ω⊕)·Tу.
    {
      const sat = orbit.buildWalker(1, 1, 0, "delta")[0];
      const T = 2 * Math.PI / orbit.argLatRateRadS(550, 53, true);
      const [start, end] = orbit.groundTrack(sat, 550, 53, true, 0, T, T);
      const wrap = d => ((d + 540) % 360) - 180;
      const expected = wrap((orbit.nodalRegressionRadS(550, 53) - C.EARTH_ROTATION_RAD_S) * T / DEG);
      check("Согласованность", "Трасса: сдвиг к западу за виток",
        expected, wrap(end[0] - start[0]), 1e-6, "°",
        "Для 550 км около −24°: за виток Земля поворачивается под орбитой.");
    }

    // Связь по времени (Access): интервалы связи и перерывов покрывают окно без наложений
    // и сходятся с долей времени и самым долгим перерывом, посчитанными отдельно.
    {
      const s = Object.assign({}, App.state, App.PRESETS[1].values, { window: "short" });
      const sats = orbit.buildWalker(s.planes, s.satsPerPlane, s.phasing, s.pattern);
      const cov = App.coverage.compute(sats, s);
      let worst = 0;
      for (const c of cov.cities) {
        const all = c.access.map(x => [...x, 1]).concat(c.gaps.map(x => [...x, 0])).sort((p, q) => p[0] - q[0]);
        let cursor = 0;
        for (const [from, to] of all) { worst = Math.max(worst, Math.abs(from - cursor)); cursor = to; }
        worst = Math.max(worst, Math.abs(cursor - cov.windowMin));
        const on = c.access.reduce((acc, [from, to]) => acc + to - from, 0);
        worst = Math.max(worst, Math.abs(on / cov.windowMin - c.availability) * cov.windowMin);
        const longest = c.gaps.reduce((m, [from, to]) => Math.max(m, to - from), 0);
        worst = Math.max(worst, Math.abs(longest - c.maxGapMin));
      }
      check("Согласованность", "Связь по времени: интервалы против доли времени и перерыва",
        0, worst, 1e-9, "мин", "16 городов, пресет «Похожа на Iridium», окно 3 ч.");
    }

    // Плоская антенна, у которой спутник ровно в зените, ничего не теряет на отклонении луча.
    check("Предельный случай", "Плоская антенна в зените: потери на отклонение",
      0, link.scanLossDb({ termAntenna: "flat" }, 90), 1e-12, "дБ", "Луч смотрит по нормали к антенне.");

    return tests.slice();
  }

  /* ---------- Проверка сходимости ---------- */

  /*
   * Расчёт сетки — приближение: ответ зависит от того, как часто расставлены точки
   * и как часто берутся отсчёты по времени. Расчётная программа обязана показывать,
   * насколько ответ от этого зависит, иначе цифра «95,0 %» ничем не обеспечена.
   *
   * Прогоняется четыре варианта: базовый, вдвое мельче по сетке, вдвое мельче по
   * времени, и короткое окно вместо суток. Считается порциями, как всё тяжёлое.
   */
  /* Густая сетка строится около 150 мс (проверка контура для каждой точки),
     поэтому между запусками она сохраняется. */
  let cachedFineGrid = null;
  function fineGrid(baseGrid) {
    if (!cachedFineGrid) {
      cachedFineGrid = App.coverage.buildGrid(baseGrid.latStep / 2, baseGrid.lonStep / 2);
    }
    return cachedFineGrid;
  }

  function convergenceRun(state) {
    const s = App.model.coverageState(state);
    const sats = App.orbit.buildWalker(s.planes, s.satsPerPlane, s.phasing, s.pattern);
    const day = App.coverage.windowByKey("day");
    const baseGrid = App.coverage.gridInfo;

    const plan = [
      { label: "Базовый расчёт", grid: baseGrid, stepS: day.stepS, windowKey: "day", base: true },
      { label: "Сетка вдвое мельче", grid: fineGrid(baseGrid), stepS: day.stepS, windowKey: "day" },
      { label: "Шаг по времени вдвое мельче", grid: baseGrid, stepS: day.stepS / 2, windowKey: "day" },
      { label: "Окно 3 часа вместо суток", grid: baseGrid, stepS: 30, windowKey: "short", aside: true }
    ];

    const rows = [];
    let index = 0, run = null;

    return {
      get done() { return index >= plan.length; },
      get progress() {
        return (index + (run ? run.progress : 0)) / plan.length;
      },
      advance(chunk) {
        if (index >= plan.length) return true;
        if (!run) {
          const p = plan[index];
          run = App.coverage.createRun(sats, s,
            { grid: p.grid, stepS: p.stepS, windowKey: p.windowKey });
        }
        if (run.advance(chunk)) {
          const c = run.result();
          const p = plan[index];
          rows.push({
            label: p.label, base: !!p.base, aside: !!p.aside,
            gridPoints: c.gridPoints,
            latStep: c.latStep, lonStep: c.lonStep, stepS: c.stepS,
            windowMin: c.windowMin,
            continuousShare: c.continuousShare * 100,
            meanAvailability: c.meanAvailability * 100,
            gapP99Min: c.gapP99Min,
            noCoverageShare: c.noCoverageShare * 100,
            maxGapMin: c.maxGapMin
          });
          run = null;
          index++;
        }
        return index >= plan.length;
      },
      result() {
        const base = rows.find(r => r.base) || rows[0];
        /*
         * Разброс считается отдельно для двух вещей, которые нельзя смешивать:
         * разрешение (сетка и шаг при одном и том же окне) и длина окна.
         * Первое — погрешность метода, второе — другой вопрос, на который
         * короткое окно отвечает систематически оптимистичнее.
         */
        const sameWindow = rows.filter(r => r.windowMin === base.windowMin);
        const spread = (subset, key) => {
          const values = subset.map(r => r[key]);
          return Math.max(...values) - Math.min(...values);
        };
        return {
          rows, base,
          shortWindow: rows.find(r => r.windowMin !== base.windowMin) || null,
          resolution: {
            continuousShare: spread(sameWindow, "continuousShare"),
            meanAvailability: spread(sameWindow, "meanAvailability"),
            gapP99Min: spread(sameWindow, "gapP99Min"),
            maxGapMin: spread(sameWindow, "maxGapMin")
          }
        };
      }
    };
  }

  App.selftest = { run, convergenceRun };
})();
