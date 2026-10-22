/*
 * orbit.js
 * Орбитальная механика: группировка Уокера и положение спутников во времени.
 *
 * Модель и её границы:
 *  - орбиты круговые, эксцентриситет ноль;
 *  - из возмущений учитывается только прецессия восходящего узла от J2
 *    (включается флагом state.useJ2); сопротивление атмосферы, притяжение Луны
 *    и Солнца, давление света не моделируются;
 *  - Земля вращается равномерно, полярное движение и нутация не учитываются;
 *  - в момент t = 0 гринвичский меридиан совпадает с осью X инерциальной системы.
 *    Реальная дата не моделируется, поэтому абсолютная привязка к местности условна:
 *    на статистику покрытия это не влияет, на картинку в конкретный момент — влияет.
 *
 * Все функции чистые: одинаковые аргументы дают одинаковый результат.
 */
"use strict";

(function () {
  const C = App.CONST;
  const { EARTH_RADIUS_KM: RE, EARTH_EQ_RADIUS_KM: REQ, MU_KM3_S2: MU,
          EARTH_ROTATION_RAD_S: WE, J2, DEG } = C;

  /**
   * Среднее движение, рад/с:
   *   n = √(μ / a³),  a = R + h
   */
  function meanMotion(altitudeKm) {
    return Math.sqrt(MU / Math.pow(RE + altitudeKm, 3));
  }

  /** Период обращения, с: T = 2π / n */
  function periodSeconds(altitudeKm) {
    return (2 * Math.PI) / meanMotion(altitudeKm);
  }

  /** Орбитальная скорость, км/с: v = √(μ / a) */
  function orbitalSpeed(altitudeKm) {
    return Math.sqrt(MU / (RE + altitudeKm));
  }

  /**
   * Скорость прецессии долготы восходящего узла от сжатия Земли, рад/с:
   *   Ω̇ = −3/2 · J2 · n · (Rэ/a)² · cos i        (круговая орбита, e = 0)
   * Для орбиты 550 км с наклонением 53° даёт около −4,5 °/сут.
   * Все плоскости группировки Уокера имеют одинаковые a и i, поэтому прецессия
   * одинакова для всех и взаимное расположение спутников сохраняется. Смещается
   * только вся картина целиком относительно Земли.
   */
  function nodalRegressionRadS(altitudeKm, inclinationDeg) {
    const a = RE + altitudeKm;
    return -1.5 * J2 * meanMotion(altitudeKm) * Math.pow(REQ / a, 2)
           * Math.cos(inclinationDeg * DEG);
  }

  /**
   * Угловой радиус зоны видимости (центральный угол Земли), рад:
   *   λ = arccos( R/(R+h) · cos ε ) − ε
   * Внутри круга радиуса λ вокруг подспутниковой точки спутник виден
   * под углом места не ниже ε.
   */
  function footprintAngle(altitudeKm, minElevationDeg) {
    const e = minElevationDeg * DEG;
    return Math.acos((RE / (RE + altitudeKm)) * Math.cos(e)) - e;
  }

  /** Радиус зоны видимости по поверхности Земли, км: λ · R */
  function footprintRadiusKm(altitudeKm, minElevationDeg) {
    return footprintAngle(altitudeKm, minElevationDeg) * RE;
  }

  /**
   * Группировка Уокера i: T/P/F (T = P·S).
   *  - "delta": долготы восходящих узлов равномерно по 360°;
   *  - "star":  равномерно по 180°, как у полярных группировок типа Iridium.
   * Долгота узла p-й плоскости:   Ω_p = ΔΩ · p / P
   * Аргумент широты s-го спутника p-й плоскости в момент t = 0:
   *   u₀ = 2π·s/S + 2π·F·p/T
   */
  function buildWalker(planes, satsPerPlane, phasing, pattern) {
    const total = planes * satsPerPlane;
    const raanSpan = pattern === "delta" ? 2 * Math.PI : Math.PI;
    const sats = [];
    for (let p = 0; p < planes; p++) {
      const raan0 = (raanSpan * p) / planes;
      for (let s = 0; s < satsPerPlane; s++) {
        const u0 = (2 * Math.PI * s) / satsPerPlane + (2 * Math.PI * phasing * p) / total;
        sats.push({ raan0, u0, plane: p, index: s });
      }
    }
    return sats;
  }

  /**
   * Положения спутников в момент t (с) в земной вращающейся системе координат.
   * Записывает единичные векторы в out: out[3j], out[3j+1], out[3j+2].
   * Массив передаётся снаружи, чтобы не выделять память на каждом шаге.
   *
   * Инерциальные координаты для круговой орбиты (Ω — узел, i — наклонение, u — аргумент широты):
   *   x = cos Ω · cos u − sin Ω · sin u · cos i
   *   y = sin Ω · cos u + cos Ω · sin u · cos i
   *   z = sin u · sin i
   * Переход к земной системе — поворот на угол θ = ω⊕·t вокруг оси Z.
   */
  function positionsAt(sats, t, altitudeKm, inclinationDeg, out, useJ2) {
    const n = meanMotion(altitudeKm);
    const raanRate = useJ2 ? nodalRegressionRadS(altitudeKm, inclinationDeg) : 0;
    const theta = WE * t;
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    const cosI = Math.cos(inclinationDeg * DEG), sinI = Math.sin(inclinationDeg * DEG);
    const u = n * t, cosU0 = Math.cos(u), sinU0 = Math.sin(u);
    const dRaan = raanRate * t;

    for (let j = 0; j < sats.length; j++) {
      const q = sats[j];
      // cos(u₀ + n·t) и sin(u₀ + n·t) через формулы сложения: тригонометрия
      // считается один раз на шаг, а не для каждого спутника.
      const cu = Math.cos(q.u0), su = Math.sin(q.u0);
      const cosU = cu * cosU0 - su * sinU0;
      const sinU = su * cosU0 + cu * sinU0;

      const raan = q.raan0 + dRaan;
      const cosO = Math.cos(raan), sinO = Math.sin(raan);

      const x = cosO * cosU - sinO * sinU * cosI;
      const y = sinO * cosU + cosO * sinU * cosI;
      const z = sinU * sinI;

      out[3 * j]     =  cosT * x + sinT * y;
      out[3 * j + 1] = -sinT * x + cosT * y;
      out[3 * j + 2] =  z;
    }
  }

  /**
   * Трасса спутника — подспутниковые точки на отрезке времени [tFrom, tTo] с шагом stepS, с.
   * То, что в STK называется Ground Track. Возвращает [[долгота, широта], …] в градусах.
   * Земля под орбитой поворачивается, поэтому за виток трасса сдвигается к западу
   * на (ω⊕ − Ω̇)·T: для 550 км это около 24°.
   */
  function groundTrack(sat, altitudeKm, inclinationDeg, useJ2, tFrom, tTo, stepS) {
    const out = [];
    const pos = new Float64Array(3);
    const one = [sat];
    const n = Math.max(1, Math.round((tTo - tFrom) / stepS));
    for (let k = 0; k <= n; k++) {
      const t = tFrom + ((tTo - tFrom) * k) / n;
      positionsAt(one, t, altitudeKm, inclinationDeg, pos, useJ2);
      out.push(toLonLat(pos[0], pos[1], pos[2]));
    }
    return out;
  }

  /** Единичный вектор → [долгота, широта] в градусах. */
  function toLonLat(x, y, z) {
    const lat = Math.asin(Math.max(-1, Math.min(1, z))) / DEG;
    const lon = Math.atan2(y, x) / DEG;
    return [lon, lat];
  }

  /** [долгота, широта] в градусах → единичный вектор. */
  function fromLonLat(lonDeg, latDeg) {
    const a = latDeg * DEG, b = lonDeg * DEG;
    return { x: Math.cos(a) * Math.cos(b), y: Math.cos(a) * Math.sin(b), z: Math.sin(a) };
  }

  App.orbit = {
    meanMotion, periodSeconds, orbitalSpeed, nodalRegressionRadS,
    footprintAngle, footprintRadiusKm, buildWalker, positionsAt, groundTrack, toLonLat, fromLonLat
  };
})();
