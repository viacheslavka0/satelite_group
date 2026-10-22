/*
 * workbench.js
 * Величины, доступные в строке вычислений, и узнавание результата.
 *
 * Идея простая: всё, что программа посчитала, студент может пересчитать сам
 * и сравнить. Поэтому переменные названы так же, как в листе формул, и у каждой
 * указана единица измерения.
 *
 * Отдельная вещь — узнавание: если введённое выражение совпало с какой-то
 * известной величиной, строка об этом говорит. Так студент видит не просто
 * число, а «я только что вывел период обращения».
 */
"use strict";

(function () {
  /**
   * Описание набора величин. Порядок важен: в таком виде он показывается
   * в справке под строкой вычислений.
   */
  function build(result) {
    const C = App.CONST, s = result.state, e = result.edge, z = result.zenith;
    const a = C.EARTH_RADIUS_KM + s.altitudeKm;

    const groups = [
      { title: "Орбита", items: [
        ["R",    C.EARTH_RADIUS_KM,      "км",     "радиус Земли"],
        ["h",    s.altitudeKm,           "км",     "высота орбиты"],
        ["a",    a,                      "км",     "большая полуось, R + h"],
        ["i",    s.inclinationDeg,       "°",      "наклонение"],
        ["T",    result.periodMin,       "мин",    "период обращения"],
        ["v",    result.speedKmS,        "км/с",   "орбитальная скорость"],
        ["n",    App.orbit.meanMotion(s.altitudeKm), "рад/с", "среднее движение"],
        ["P",    s.planes,               "",       "орбитальных плоскостей"],
        ["S",    s.satsPerPlane,         "",       "спутников в плоскости"],
        ["N",    result.metrics.satCount, "",      "всего аппаратов, P · S"]
      ]},
      { title: "Зона видимости", items: [
        ["eps",  s.minElevationDeg,          "°",  "заявленный минимальный угол места"],
        ["epsr", result.effectiveElevationDeg, "°", "рабочий угол места, по нему считается покрытие"],
        ["lam",  result.lambdaDeg,           "°",  "угловой радиус зоны"],
        ["Rz",   result.metrics.footprintRadiusKm, "км", "радиус зоны по поверхности"],
        ["d",    e.distanceKm,               "км", "наклонная дальность до края зоны"],
        ["d0",   z.distanceKm,               "км", "дальность в зените, равна h"]
      ]},
      { title: "Линия связи", items: [
        ["f",    s.freqMHz,          "МГц",   "частота"],
        ["Ptx",  s.phoneTxDbm,       "дБм",   "мощность передатчика телефона"],
        ["Gph",  s.phoneGainDbi,     "дБи",   "усиление антенны телефона"],
        ["Gsat", s.satGainDbi,       "дБи",   "усиление антенны спутника"],
        ["NF",   s.satNoiseFigureDb, "дБ",    "коэффициент шума приёмника"],
        ["Tant", s.antennaTempK,     "К",     "шумовая температура антенны"],
        ["B",    s.bandwidthKHz,     "кГц",   "полоса сигнала"],
        ["Lx",   s.extraLossDb,      "дБ",    "дополнительные потери"],
        ["EIRP", e.eirpDbm,          "дБм",   "ЭИИМ телефона, Ptx + Gph"],
        ["L",    e.pathLossDb,       "дБ",    "потери в свободном пространстве у края зоны"],
        ["Prx",  e.rxPowerDbm,       "дБм",   "мощность на входе приёмника спутника"],
        ["Tsys", e.noiseTempK,       "К",     "системная шумовая температура"],
        ["N0",   e.n0DbmHz,          "дБм/Гц", "спектральная плотность шума"],
        ["Pn",   e.noiseDbm,         "дБм",   "мощность шума в полосе"],
        ["SNR",  e.snrDb,            "дБ",    "отношение сигнал/шум у края зоны"],
        ["M",    e.marginDb,         "дБ",    "запас по линии у края зоны"],
        ["GT",   result.gOverTDbK,   "дБ/К",  "добротность приёмного тракта"],
        ["tau",  result.delayMsOneWay, "мс",  "задержка в одну сторону"],
        ["fd",   result.dopplerKHzEdge, "кГц", "доплеровский сдвиг у края зоны"]
      ]},
      { title: "Покрытие", items: [
        ["cont",  result.metrics.continuousShare,  "%",   "непрерывная связь, доля площади"],
        ["avail", result.metrics.meanAvailability, "%",   "средняя доступность по времени"],
        ["nocov", result.metrics.noCoverageShare,  "%",   "площадь без связи вообще"],
        ["gap99", result.metrics.gapP99Min,        "мин", "перерыв на 99 % площади"]
      ]},
      { title: "Постоянные", items: [
        ["c",  C.LIGHT_SPEED_KM_S, "км/с",   "скорость света"],
        ["mu", C.MU_KM3_S2,        "км³/с²", "гравитационный параметр Земли"],
        ["k",  C.BOLTZMANN_J_K,    "Дж/К",   "постоянная Больцмана"],
        ["J2", C.J2,               "",       "вторая зональная гармоника"],
        ["pi", Math.PI,            "",       "число π"]
      ]}
    ];

    const vars = {};
    for (const g of groups) {
      for (const [name, value] of g.items) {
        if (isFinite(value)) vars[name] = value;
      }
    }
    return { groups, vars };
  }

  /**
   * Узнаёт результат: если вычисленное число совпало с одной из величин модели,
   * возвращает её описание. Допуск 0,3 % — достаточно, чтобы поймать совпадение,
   * и мало, чтобы не принимать за совпадение случайную близость.
   *
   * Величины, равные нулю или слишком мелкие, не узнаются: совпасть с нулём легко.
   */
  function recognize(value, table) {
    if (!isFinite(value) || Math.abs(value) < 1e-9) return null;
    let best = null;
    for (const g of table.groups) {
      for (const [name, v, unit, help] of g.items) {
        if (!isFinite(v) || Math.abs(v) < 1e-9) continue;
        const rel = Math.abs(value - v) / Math.abs(v);
        if (rel < 3e-3 && (!best || rel < best.rel)) best = { name, value: v, unit, help, rel };
      }
    }
    return best;
  }

  App.workbench = { build, recognize };
})();
