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
        ["f",    s.freqGHz,          "ГГц",   "частота"],
        ["Ae", s.termEffectiveAreaM2, "м²", "эффективная площадь апертуры в максимуме"],
        ["P_W", App.link.wattsFromDbm(s.termTxDbm), "Вт", "мощность передатчика в ваттах"],
        ["Ptx",  s.termTxDbm,        "дБм",   "мощность передатчика терминала"],
        ["Gt",   App.link.antennaGainDbi(s),      "дБи",   "усиление антенны терминала"],
        ["GT",   s.satGOverTDbK,     "дБ/К",  "добротность G/T приёмника спутника"],
        ["B",    s.bandwidthMHz,     "МГц",   "полоса терминала"],
        ["Ar",   s.rainZenithDb,     "дБ",    "ослабление в дожде в зените"],
        ["Ls",   e.scanLossDb,       "дБ",    "потери плоской антенны на отклонение луча у края зоны"],
        ["EIRP", e.eirpDbm,          "дБм",   "ЭИИМ терминала у края зоны, Ptx + Gt − Ls"],
        ["L",    e.pathLossDb,       "дБ",    "потери в свободном пространстве у края зоны"],
        ["La",   e.atmLossDb,        "дБ",    "атмосфера и дождь у края зоны"],
        ["k",    C.BOLTZMANN_DBW_K_HZ, "дБВт/(К·Гц)", "постоянная Больцмана в децибелах"],
        ["CN0",  e.cn0DbHz,          "дБ·Гц", "отношение несущая/шум у края зоны"],
        ["SNR",  e.snrDb,            "дБ",    "отношение сигнал/шум у края зоны"],
        ["SNRr", e.requiredSnrDb,    "дБ",    "ОСШ, нужное для требуемой скорости"],
        ["M",    e.marginDb,         "дБ",    "запас по ОСШ у края зоны"],
        ["Rate", e.rateMbps,         "Мбит/с", "скорость у края зоны, предел Шеннона"],
        ["Rreq", App.SERVICE.edgeRateMbps, "Мбит/с", "требуемая скорость по ТЗ"],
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
        ["kB", C.BOLTZMANN_J_K,    "Дж/К",   "постоянная Больцмана"],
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
