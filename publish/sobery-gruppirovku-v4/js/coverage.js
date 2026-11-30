/*
 * coverage.js
 * Покрытие территории России группировкой.
 *
 * Метод. Внутри контура России строится регулярная сетка точек. На интервале
 * длительностью window.durationS с шагом window.stepS для каждой точки проверяется,
 * виден ли хотя бы один спутник. Точка видит спутник, если угловое расстояние между
 * ними (центральный угол Земли) не больше углового радиуса зоны видимости λ.
 *
 * Доли взвешиваются по площади: вес ячейки пропорционален cos широты.
 *
 * Как описываются перерывы. Максимум по всем точкам не сходится при измельчении
 * сетки: на мелкой сетке в выборку попадают клочки суши выше предельной широты
 * группировки, и максимум скачком вырастает до всего окна. Поэтому в требования
 * вынесен перцентиль (значение, не превышаемое на заданной доле площади) и доля
 * площади без связи вообще — обе величины устойчивы. Абсолютный максимум остаётся
 * как диагностика.
 *
 * В файле две реализации одного и того же расчёта:
 *   computeReference — прямой перебор «каждая точка против каждого спутника»,
 *                      медленный, зато читается построчно;
 *   createRun/compute — тот же ответ через обратный обход «спутник → ячейки сетки»,
 *                      быстрый, используется интерфейсом.
 * Совпадение до последнего разряда проверяется в selftest.js. Это защита от того,
 * что оптимизация незаметно изменит физику.
 */
"use strict";

(function () {
  const { COVERAGE } = App;
  const orbit = App.orbit;
  const DEG = App.CONST.DEG;
  const TWO_PI = 2 * Math.PI;
  const PI = Math.PI;

  /* ================= Построение сетки ================= */

  /**
   * Сетка точек внутри контура России с заданным шагом.
   * Возвращает и список точек, и те же данные в плоских типизированных массивах,
   * разложенные по строкам широты: в горячем цикле не должно быть ни поиска, ни выделения памяти.
   */
  function buildGrid(latStep, lonStep) {
    const points = [];
    for (let lat = COVERAGE.GRID_LAT.from; lat <= COVERAGE.GRID_LAT.to + 1e-9; lat += latStep) {
      for (let lon = COVERAGE.GRID_LON.from; lon <= COVERAGE.GRID_LON.to + 1e-9; lon += lonStep) {
        const lonNorm = lon > 180 ? lon - 360 : lon;     // Чукотка лежит за 180-м меридианом
        if (!d3.geoContains(window.GEO.rus, [lonNorm, lat])) continue;
        const v = orbit.fromLonLat(lonNorm, lat);
        points.push({
          lon: lonNorm, lat,
          x: v.x, y: v.y, z: v.z,
          lonRad: lonNorm * DEG,
          weight: Math.cos(lat * DEG)   // площадь ячейки пропорциональна cos широты
        });
      }
    }

    const byLat = new Map();
    points.forEach((g, idx) => {
      if (!byLat.has(g.lat)) byLat.set(g.lat, []);
      byLat.get(g.lat).push(idx);
    });
    const lats = [...byLat.keys()].sort((a, b) => a - b);

    const rowLat = new Float64Array(lats.length);
    const rowSin = new Float64Array(lats.length);
    const rowCos = new Float64Array(lats.length);
    const rowStart = new Int32Array(lats.length + 1);
    const flatIdx = new Int32Array(points.length);
    const flatLon = new Float64Array(points.length);

    let cursor = 0;
    lats.forEach((lat, r) => {
      const idxs = byLat.get(lat).slice().sort((a, b) => points[a].lonRad - points[b].lonRad);
      rowLat[r] = lat * DEG;
      rowSin[r] = Math.sin(lat * DEG);
      rowCos[r] = Math.cos(lat * DEG);
      rowStart[r] = cursor;
      for (const i of idxs) { flatIdx[cursor] = i; flatLon[cursor] = points[i].lonRad; cursor++; }
    });
    rowStart[lats.length] = cursor;

    return {
      points, latStep, lonStep,
      rowLat, rowSin, rowCos, rowStart, flatIdx, flatLon,
      rows: lats.length,
      totalWeight: points.reduce((s, g) => s + g.weight, 0)
    };
  }

  /** Сетка по умолчанию: ею пользуется интерфейс. */
  const grid = buildGrid(COVERAGE.GRID_LAT.step, COVERAGE.GRID_LON.step);

  function windowByKey(key) {
    return COVERAGE.WINDOWS.find(w => w.key === key) || COVERAGE.WINDOWS[0];
  }

  /* ================= Отметка видимых точек ================= */

  /** Отмечает точки строки r с долготой в [from, to]. Диапазон не пересекает ±180°. */
  function markSpan(G, r, from, to, covered) {
    const hi = G.rowStart[r + 1];
    let a = G.rowStart[r], b = hi;
    while (a < b) { const m = (a + b) >> 1; if (G.flatLon[m] < from) a = m + 1; else b = m; }
    for (let i = a; i < hi && G.flatLon[i] <= to; i++) covered[G.flatIdx[i]] = 1;
  }

  function markWholeRow(G, r, covered) {
    for (let i = G.rowStart[r]; i < G.rowStart[r + 1]; i++) covered[G.flatIdx[i]] = 1;
  }

  /**
   * Отмечает все точки сетки, которые видят спутник с подспутниковой точкой (lonS, latS).
   *
   * Для строки на широте φ условие видимости
   *   sin φ · sin φs + cos φ · cos φs · cos Δλ ≥ cos λ
   * решается относительно Δλ точно:
   *   cos Δλ ≥ (cos λ − sin φ · sin φs) / (cos φ · cos φs)
   * Это не приближение: граница зоны считается для каждой строки отдельно.
   */
  function markVisible(G, lonS, latS, sinLatS, cosLatS, cosLambda, lambda, covered) {
    let r0 = 0, r1 = G.rows - 1;
    while (r0 <= r1 && G.rowLat[r0] < latS - lambda) r0++;
    while (r1 >= r0 && G.rowLat[r1] > latS + lambda) r1--;

    for (let r = r0; r <= r1; r++) {
      const denom = G.rowCos[r] * cosLatS;
      if (denom < 1e-12) {                       // строка или спутник на полюсе
        if (G.rowSin[r] * sinLatS >= cosLambda) markWholeRow(G, r, covered);
        continue;
      }
      const c = (cosLambda - G.rowSin[r] * sinLatS) / denom;
      if (c > 1) continue;                       // не достаёт ни на какой долготе
      if (c < -1) { markWholeRow(G, r, covered); continue; }

      const half = Math.acos(c);
      const from = lonS - half, to = lonS + half;
      if (from < -PI)   { markSpan(G, r, from + TWO_PI, PI, covered); markSpan(G, r, -PI, to, covered); }
      else if (to > PI) { markSpan(G, r, from, PI, covered); markSpan(G, r, -PI, to - TWO_PI, covered); }
      else                markSpan(G, r, from, to, covered);
    }
  }

  /* ================= Опорные пункты ================= */

  /*
   * Города проверяются отдельно от сетки, прямым скалярным произведением: их мало,
   * и так каждый город считается ровно в своих координатах, а не в ближайшей ячейке.
   */
  const cityPoints = (App.CITIES || []).map(c => Object.assign({}, c, orbit.fromLonLat(c.lon, c.lat)));

  function makeCityAccumulator(steps) {
    const N = cityPoints.length;
    return { steps, hits: new Int32Array(N), gapNow: new Int32Array(N), gapMax: new Int32Array(N),
             seen: new Uint8Array(N * steps) };   // связь в городе i на шаге k: seen[i·steps + k]
  }

  function accumulateCities(acc, positions, T, cosLambda, k) {
    for (let i = 0; i < cityPoints.length; i++) {
      const p = cityPoints[i];
      let seen = false;
      for (let j = 0; j < T; j++) {
        if (p.x * positions[3 * j] + p.y * positions[3 * j + 1] + p.z * positions[3 * j + 2] >= cosLambda) {
          seen = true;
          break;
        }
      }
      acc.seen[i * acc.steps + k] = seen ? 1 : 0;
      if (seen) { acc.hits[i]++; acc.gapNow[i] = 0; }
      else { acc.gapNow[i]++; if (acc.gapNow[i] > acc.gapMax[i]) acc.gapMax[i] = acc.gapNow[i]; }
    }
  }

  /**
   * Интервалы, на которых значение шага равно value, в минутах от начала окна.
   * Шаг k представляет отрезок времени [k·Δt, (k+1)·Δt): так длительность интервала
   * совпадает с тем, как считается самый долгий перерыв (число шагов × Δt).
   */
  function intervals(seen, offset, steps, stepS, value) {
    const out = [];
    let start = -1;
    for (let k = 0; k <= steps; k++) {
      const on = k < steps && seen[offset + k] === value;
      if (on && start < 0) start = k;
      if (!on && start >= 0) { out.push([(start * stepS) / 60, (k * stepS) / 60]); start = -1; }
    }
    return out;
  }

  /*
   * Итог по городам. access и gaps — то, что в STK называется отчётом Access:
   * интервалы, когда связь есть, и интервалы, когда её нет.
   */
  function summarizeCities(acc, steps, stepS) {
    return cityPoints.map((p, i) => ({
      name: p.name, short: p.short, lat: p.lat, lon: p.lon,
      availability: acc.hits[i] / steps,
      maxGapMin: (acc.gapMax[i] * stepS) / 60,
      continuous: acc.hits[i] === steps,
      access: intervals(acc.seen, i * steps, steps, stepS, 1),
      gaps: intervals(acc.seen, i * steps, steps, stepS, 0)
    }));
  }

  /* ================= Накопление и сводка ================= */

  function makeAccumulator(G, steps) {
    const N = G.points.length;
    return { steps, done: 0,
             hits: new Int32Array(N), gapNow: new Int32Array(N), gapMax: new Int32Array(N) };
  }

  function accumulate(acc, covered) {
    const N = covered.length;
    for (let i = 0; i < N; i++) {
      if (covered[i]) { acc.hits[i]++; acc.gapNow[i] = 0; }
      else { acc.gapNow[i]++; if (acc.gapNow[i] > acc.gapMax[i]) acc.gapMax[i] = acc.gapNow[i]; }
    }
  }

  /**
   * Перцентиль перерыва, взвешенный по площади: значение, которое не превышается
   * на доле p площади страны. В отличие от максимума устойчив к измельчению сетки.
   */
  function weightedPercentile(sorted, totalWeight, p) {
    let acc = 0;
    for (const row of sorted) {
      acc += row.weight;
      if (acc >= totalWeight * p) return row.gap;
    }
    return sorted.length ? sorted[sorted.length - 1].gap : 0;
  }

  /**
   * Сводка.
   *   meanAvailability   доля времени со связью, средняя по площади (0…1);
   *   continuousShare    доля площади без единого перерыва за всё окно;
   *   noCoverageShare    доля площади, не увидевшей ни одного спутника;
   *   gapP99Min          перерыв, не превышаемый на 99 % площади, мин;
   *   gapP95Min          то же для 95 % площади;
   *   maxGapMin          абсолютный максимум — диагностика, от сетки зависит сильно;
   *   gapOpenAtEnd       худший перерыв не закончился к концу окна;
   *   worstPoint         координаты худшей точки.
   */
  function summarize(G, acc, win) {
    const N = G.points.length;
    const fractions = new Float64Array(N);
    const gaps = new Float64Array(N);
    const sorted = new Array(N);
    let weighted = 0, continuous = 0, none = 0, worst = -1, worstIdx = -1;

    for (let i = 0; i < N; i++) {
      const g = G.points[i];
      fractions[i] = acc.hits[i] / acc.steps;
      gaps[i] = (acc.gapMax[i] * win.stepS) / 60;
      sorted[i] = { gap: gaps[i], weight: g.weight };
      weighted += g.weight * fractions[i];
      if (acc.hits[i] === acc.steps) continuous += g.weight;
      if (acc.hits[i] === 0) none += g.weight;
      if (acc.gapMax[i] > worst) { worst = acc.gapMax[i]; worstIdx = i; }
    }
    sorted.sort((a, b) => a.gap - b.gap);

    const w = worstIdx >= 0 ? G.points[worstIdx] : null;
    return {
      // Результат по точкам возвращается, а не записывается в сетку: иначе развёртка
      // или самопроверка оставили бы на карте чужие числа.
      fractions, gaps,
      meanAvailability: weighted / G.totalWeight,
      continuousShare: continuous / G.totalWeight,
      noCoverageShare: none / G.totalWeight,
      gapP95Min: weightedPercentile(sorted, G.totalWeight, 0.95),
      gapP99Min: weightedPercentile(sorted, G.totalWeight, 0.99),
      maxGapMin: (worst * win.stepS) / 60,
      gapOpenAtEnd: worstIdx >= 0 && acc.gapNow[worstIdx] === acc.gapMax[worstIdx] && worst > 0,
      worstPoint: w ? { lon: w.lon, lat: w.lat } : null,
      windowKey: win.key, windowMin: win.durationS / 60, stepS: win.stepS,
      gridPoints: N, latStep: G.latStep, lonStep: G.lonStep
    };
  }

  /* ================= Пошаговый расчёт ================= */

  /**
   * Возвращает объект, который считает покрытие порциями шагов.
   * Интерфейс вызывает advance() между кадрами, поэтому страница не замирает
   * даже на группировке из полутора тысяч аппаратов.
   *
   * @param {object} [options] { windowKey, grid, stepS } — всё необязательно
   */
  function createRun(sats, state, options) {
    const opts = options || {};
    const G = opts.grid || grid;
    const base = windowByKey(opts.windowKey || state.window);
    const win = opts.stepS ? Object.assign({}, base, { stepS: opts.stepS }) : base;
    const steps = Math.round(win.durationS / win.stepS);
    const T = sats.length;
    const lambda = orbit.footprintAngle(state.altitudeKm, state.minElevationDeg);
    const cosLambda = Math.cos(lambda);
    const latMin = G.rowLat[0] - lambda, latMax = G.rowLat[G.rows - 1] + lambda;

    const positions = new Float64Array(3 * T);
    const covered = new Uint8Array(G.points.length);
    const acc = makeAccumulator(G, steps);
    const cityAcc = makeCityAccumulator(steps);

    return {
      steps,
      get done() { return acc.done >= steps; },
      get progress() { return acc.done / steps; },
      /** Считает не больше chunk шагов. Возвращает true, когда всё готово. */
      advance(chunk) {
        const until = Math.min(steps, acc.done + chunk);
        for (let k = acc.done; k < until; k++) {
          orbit.positionsAt(sats, k * win.stepS, state.altitudeKm, state.inclinationDeg,
                            positions, state.useJ2);
          covered.fill(0);
          for (let j = 0; j < T; j++) {
            const z = positions[3 * j + 2];
            const latS = Math.asin(z > 1 ? 1 : z < -1 ? -1 : z);
            // угловое расстояние не меньше разности широт, поэтому спутник
            // за пределами полосы не виден ни одной точке сетки
            if (latS < latMin || latS > latMax) continue;
            markVisible(G, Math.atan2(positions[3 * j + 1], positions[3 * j]),
                        latS, z, Math.cos(latS), cosLambda, lambda, covered);
          }
          accumulate(acc, covered);
          accumulateCities(cityAcc, positions, T, cosLambda, k);
        }
        acc.done = until;
        return acc.done >= steps;
      },
      result() {
        return Object.assign(summarize(G, acc, win), { cities: summarizeCities(cityAcc, steps, win.stepS) });
      }
    };
  }

  /** Полный расчёт одним вызовом. */
  function compute(sats, state, options) {
    const run = createRun(sats, state, options);
    run.advance(run.steps);
    return run.result();
  }

  /** Эталонный расчёт прямым перебором. Медленный, нужен для проверки быстрого. */
  function computeReference(sats, state, options) {
    const opts = options || {};
    const G = opts.grid || grid;
    const win = windowByKey(opts.windowKey || state.window);
    const steps = Math.round(win.durationS / win.stepS);
    const T = sats.length, N = G.points.length;
    const cosLambda = Math.cos(orbit.footprintAngle(state.altitudeKm, state.minElevationDeg));

    const positions = new Float64Array(3 * T);
    const covered = new Uint8Array(N);
    const acc = makeAccumulator(G, steps);

    for (let k = 0; k < steps; k++) {
      orbit.positionsAt(sats, k * win.stepS, state.altitudeKm, state.inclinationDeg,
                        positions, state.useJ2);
      for (let i = 0; i < N; i++) {
        const g = G.points[i];
        covered[i] = 0;
        for (let j = 0; j < T; j++) {
          const dot = g.x * positions[3 * j] + g.y * positions[3 * j + 1] + g.z * positions[3 * j + 2];
          if (dot >= cosLambda) { covered[i] = 1; break; }
        }
      }
      accumulate(acc, covered);
    }
    acc.done = steps;
    return summarize(G, acc, win);
  }

  App.coverage = {
    grid: grid.points,      // интерфейсу нужны только координаты точек
    gridInfo: grid,
    cityPoints, intervals,
    buildGrid, createRun, compute, computeReference, windowByKey
  };
})();
