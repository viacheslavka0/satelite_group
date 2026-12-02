/*
 * model.js
 * Одна точка входа в расчёт: из набора параметров получить все числа сразу.
 *
 * Интерфейс, развёртка и самопроверка вызывают только App.model.solve(),
 * поэтому нигде не может появиться второй, чуть другой вариант той же формулы.
 *
 * Главное решение этого файла — связь геометрии и линии связи. Спутник, видимый
 * над горизонтом, ещё не значит нужную скорость: у края зоны трасса длиннее, путь
 * сквозь атмосферу и дождь толще, плоская антенна терминала смотрит вбок. Поэтому
 * покрытие считается не по заявленному минимальному углу места, а по эффективному:
 * тому, начиная с которого терминал получает требуемую скорость. Если пункт ТЗ про
 * скорость выполнен, эти углы совпадают и поправка ничего не меняет.
 */
"use strict";

(function () {
  const orbit = App.orbit, link = App.link;

  /** Копия состояния: расчёт не должен менять то, что ему передали. */
  function snapshot(state) {
    return App.link.normalizeState(state);
  }

  /**
   * Угол места, начиная с которого связь действительно работает:
   * не ниже заявленного и не ниже того, где скорость падает до требуемой.
   * Если требуемой скорости нет даже в зените, возвращает 90°: зона вырождается в точку.
   */
  function effectiveElevationDeg(state) {
    const working = link.minWorkingElevation(state, state.altitudeKm);
    if (working === null) return 90;
    return Math.max(state.minElevationDeg, working);
  }

  /** Состояние, по которому считается вся геометрия покрытия и рисуются зоны. */
  function coverageState(state) {
    return Object.assign({}, state, { minElevationDeg: effectiveElevationDeg(state) });
  }

  /**
   * Полный расчёт.
   * @param {object} state      параметры (см. App.state)
   * @param {object} [options]
   *        skipCoverage: true  — считать только линию связи;
   *        coverage: объект    — взять готовый результат покрытия вместо нового расчёта
   *                              (интерфейс считает покрытие порциями и передаёт готовое).
   */
  function solve(state, options) {
    const opts = options || {};
    const s = snapshot(state);
    const sats = orbit.buildWalker(s.planes, s.satsPerPlane, s.phasing, s.pattern);

    const zenith = link.uplink(s, s.altitudeKm, 90);
    const edge = link.uplink(s, s.altitudeKm, s.minElevationDeg);
    const workingElevationDeg = link.minWorkingElevation(s, s.altitudeKm);
    const effectiveDeg = effectiveElevationDeg(s);
    const geometryLimited = effectiveDeg > s.minElevationDeg + 1e-9;

    const coverage = opts.coverage !== undefined ? opts.coverage
                   : opts.skipCoverage ? null
                   : App.coverage.compute(sats, coverageState(s));

    const metrics = {
      satCount: sats.length,
      footprintRadiusKm: orbit.footprintRadiusKm(s.altitudeKm, effectiveDeg),
      edgeRateMbps: edge.rateMbps,
      zenithRateMbps: zenith.rateMbps,
      edgeMarginDb: edge.marginDb,
      zenithMarginDb: zenith.marginDb,
      continuousShare: coverage ? coverage.continuousShare * 100 : NaN,
      meanAvailability: coverage ? coverage.meanAvailability * 100 : NaN,
      noCoverageShare: coverage ? coverage.noCoverageShare * 100 : NaN,
      gapP99Min: coverage ? coverage.gapP99Min : NaN,
      gapP95Min: coverage ? coverage.gapP95Min : NaN,
      maxGapMin: coverage ? coverage.maxGapMin : NaN
    };

    return {
      state: s,
      sats,
      coverage,
      zenith,
      edge,
      workingElevationDeg,
      effectiveElevationDeg: effectiveDeg,
      geometryLimited,              // линия сужает зону по сравнению с заявленной
      cities: coverage && coverage.cities ? coverage.cities : null,
      semiMajorAxisKm: orbit.semiMajorAxisKm(s.altitudeKm),
      periodMin: orbit.periodSeconds(s.altitudeKm) / 60,
      speedKmS: orbit.orbitalSpeed(s.altitudeKm),
      lambdaDeg: orbit.footprintAngle(s.altitudeKm, effectiveDeg) / App.CONST.DEG,
      declaredLambdaDeg: orbit.footprintAngle(s.altitudeKm, s.minElevationDeg) / App.CONST.DEG,
      nodalDegPerDay: orbit.nodalRegressionRadS(s.altitudeKm, s.inclinationDeg)
                      / App.CONST.DEG * 86400,
      // скорость движения по орбите (аргумента широты) с поправкой J2; как и прецессия узла,
      // считается и при выключенном учёте J2, в расчёт положений тогда не идёт
      argLatDegPerDay: orbit.argLatRateRadS(s.altitudeKm, s.inclinationDeg, true)
                       / App.CONST.DEG * 86400,
      delayMsOneWay: link.oneWayDelayMs(edge.distanceKm),
      dopplerKHzEdge: link.dopplerKHz(s, s.altitudeKm, s.minElevationDeg),
      gOverTDbK: s.satGOverTDbK,
      metrics,
      requirements: checkRequirements(metrics)
    };
  }

  /** Сверяет метрики с техническим заданием. */
  function checkRequirements(metrics) {
    return App.REQUIREMENTS.map(req => {
      const value = metrics[req.key];
      const pass = req.cmp === "gte" ? value >= req.target : value <= req.target;
      const shortfall = req.cmp === "gte" ? req.target - value : value - req.target;
      return Object.assign({}, req, { value, pass, shortfall: Math.max(0, shortfall) });
    });
  }

  /** Все ли пункты ТЗ выполнены. */
  function allPassed(result) {
    return result.requirements.every(r => r.pass);
  }

  App.model = { solve, checkRequirements, allPassed, effectiveElevationDeg, coverageState };
})();
