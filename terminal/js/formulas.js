/*
 * formulas.js
 * Лист формул с подставленными числами.
 *
 * Для каждой величины показываются три строки: формула в общем виде, та же формула
 * с текущими числами и результат. Это нужно, чтобы любой результат программы можно
 * было пересчитать на бумаге и не заглядывая в исходный код.
 *
 * Значения берутся из готового объекта расчёта (App.model.solve), а не считаются
 * заново: лист формул не может разойтись с тем, что показано на экране.
 */
"use strict";

(function () {
  const C = App.CONST, f = App.fmt;
  const n = (v, d) => f.num(v, d);

  /**
   * @param {object} r результат App.model.solve
   * @returns {Array} разделы: { title, note, rows: [{ name, general, substituted, result, source }] }
   */
  function build(r) {
    const s = r.state;
    const RE = C.EARTH_RADIUS_KM;
    const a = RE + s.altitudeKm;
    const eps = s.minElevationDeg;
    const nMean = App.orbit.meanMotion(s.altitudeKm);
    const F = Math.pow(10, s.satNoiseFigureDb / 10);
    const Tsys = App.link.systemNoiseTempK(s);
    const bandwidthHz = s.bandwidthKHz * 1000;

    return [
      {
        title: "Орбита",
        note: "Круговая орбита, центральное поле плюс поправка на сжатие Земли.",
        rows: [
          { name: "Большая полуось",
            general: "a = R + h",
            substituted: `${n(RE, 1)} + ${n(s.altitudeKm, 0)}`,
            result: `${n(a, 1)} км` },
          { name: "Среднее движение",
            general: "n = √(μ / a³)",
            substituted: `√(${n(C.MU_KM3_S2, 1)} / ${n(a, 0)}³)`,
            result: `${f.sci(nMean, 4)} рад/с` },
          { name: "Период обращения",
            general: "T = 2π / n",
            substituted: `2π / ${f.sci(nMean, 4)}`,
            result: `${n(r.periodMin * 60, 0)} с = ${n(r.periodMin, 1)} мин` },
          { name: "Орбитальная скорость",
            general: "v = √(μ / a)",
            substituted: `√(${n(C.MU_KM3_S2, 1)} / ${n(a, 0)})`,
            result: `${n(r.speedKmS, 3)} км/с` },
          { name: "Прецессия восходящего узла",
            general: "Ω̇ = −3/2 · J₂ · n · (Rэ / a)² · cos i",
            substituted: `−1,5 · ${f.sci(C.J2, 4)} · ${f.sci(nMean, 3)} · (${n(C.EARTH_EQ_RADIUS_KM, 1)}/${n(a, 0)})² · cos ${n(s.inclinationDeg, 1)}°`,
            result: `${f.signed(r.nodalDegPerDay, 2)} °/сут`,
            source: s.useJ2 ? null : "Учёт J₂ сейчас выключен: в расчёте положений эта поправка не применяется." }
        ]
      },
      {
        title: "Зона видимости",
        note: "Граница зоны определяется углом места. Форма луча антенны не моделируется.",
        rows: [
          { name: "Рабочий угол места",
            general: "εраб = max( εзаявл , угол, где запас = 0 )",
            substituted: `max( ${n(s.minElevationDeg, 0)}° , ` +
              (r.workingElevationDeg === null ? "связь не замыкается" : `${n(r.workingElevationDeg, 1)}°`) + " )",
            result: `${n(r.effectiveElevationDeg, 1)}°`,
            source: r.geometryLimited
              ? "Ниже этого угла спутник виден, но телефон до него не дотягивается, поэтому покрытие считается по нему, а не по заявленному."
              : "Совпадает с заявленным: запас по линии есть во всей зоне." },
          { name: "Угловой радиус зоны",
            general: "λ = arccos( R/(R+h) · cos ε ) − ε",
            substituted: `arccos( ${n(RE, 0)}/${n(a, 0)} · cos ${n(r.effectiveElevationDeg, 1)}° ) − ${n(r.effectiveElevationDeg, 1)}°`,
            result: `${n(r.lambdaDeg, 3)}°` },
          { name: "Радиус зоны по поверхности",
            general: "Rзоны = λ · R",
            substituted: `${n(r.lambdaDeg, 3)}° · π/180 · ${n(RE, 0)}`,
            result: `${n(r.metrics.footprintRadiusKm, 0)} км` },
          { name: "Наклонная дальность до края зоны",
            general: "d = √( (R+h)² − (R · cos ε)² ) − R · sin ε",
            substituted: `√( ${n(a, 0)}² − (${n(RE, 0)} · cos ${n(eps, 0)}°)² ) − ${n(RE, 0)} · sin ${n(eps, 0)}°`,
            result: `${n(r.edge.distanceKm, 1)} км` },
          { name: "Условие видимости точки",
            general: "r̂точки · r̂спутника ≥ cos λ",
            substituted: `скалярное произведение единичных векторов ≥ cos ${n(r.lambdaDeg, 3)}°`,
            result: `≥ ${n(Math.cos(r.lambdaDeg * C.DEG), 6)}` }
        ]
      },
      {
        title: "Покрытие",
        note: r.coverage
          ? `Сетка ${n(r.coverage.gridPoints, 0)} точек внутри контура России (${n(r.coverage.latStep, 2)}° × ${n(r.coverage.lonStep, 2)}°), окно ${n(r.coverage.windowMin / 60, 0)} ч, шаг ${n(r.coverage.stepS, 0)} с.`
          : "Покрытие в этом расчёте не считалось.",
        rows: r.coverage ? [
          { name: "Доступность в точке",
            general: "A(точка) = (число шагов со связью) / (всего шагов)",
            substituted: `всего шагов: ${n(r.coverage.windowMin * 60 / r.coverage.stepS, 0)}`,
            result: "0 … 1" },
          { name: "Средняя доступность по стране",
            general: "Ā = Σ wᵢ·Aᵢ / Σ wᵢ,   wᵢ = cos φᵢ",
            substituted: "вес ячейки пропорционален её площади",
            result: `${n(r.metrics.meanAvailability, 2)} %` },
          { name: "Доля площади без перерывов",
            general: "S = Σ wᵢ·[Aᵢ = 1] / Σ wᵢ",
            substituted: "суммируются только точки, где связь была на каждом шаге",
            result: `${n(r.metrics.continuousShare, 2)} %` },
          { name: "Площадь без связи вообще",
            general: "S₀ = Σ wᵢ·[Aᵢ = 0] / Σ wᵢ",
            substituted: "точки, не увидевшие ни одного спутника за всё окно",
            result: `${n(r.metrics.noCoverageShare, 3)} %` },
          { name: "Перерыв на 99 % площади",
            general: "G₉₉: Σ wᵢ·[gᵢ ≤ G₉₉] = 0,99 · Σ wᵢ",
            substituted: "точки упорядочены по длительности перерыва и набраны по весу до 99 %",
            result: f.minutes(r.metrics.gapP99Min, false),
            source: "Перцентиль, а не максимум: максимум определяется одной ячейкой и меняется при измельчении сетки." },
          { name: "Наибольший перерыв (диагностика)",
            general: "max по всем точкам наибольшей серии шагов без связи",
            substituted: r.coverage.worstPoint ? `худшая точка: ${f.latLon(r.coverage.worstPoint)}` : "—",
            result: f.minutes(r.metrics.maxGapMin, r.coverage.gapOpenAtEnd),
            source: r.coverage.gapOpenAtEnd
              ? "Перерыв не закончился к концу окна моделирования, поэтому это оценка снизу."
              : null }
        ] : []
      },
      {
        title: "Линия «телефон → спутник»",
        note: "Обратная линия: она слабее прямой, потому что у телефона 0,2 Вт и антенна с отрицательным усилением.",
        rows: [
          { name: "ЭИИМ телефона",
            general: "ЭИИМ = Pпрд + Gтел",
            substituted: `${n(s.phoneTxDbm, 0)} + (${n(s.phoneGainDbi, 1)})`,
            result: `${n(r.edge.eirpDbm, 1)} дБм` },
          { name: "Потери в свободном пространстве",
            general: "Lсв = 20·lg d[км] + 20·lg f[МГц] + 32,44",
            substituted: `20·lg ${n(r.edge.distanceKm, 1)} + 20·lg ${n(s.freqMHz, 0)} + 32,44`,
            result: `${n(r.edge.pathLossDb, 2)} дБ` },
          { name: "Мощность на входе приёмника",
            general: "Pпр = ЭИИМ + Gсп − Lсв − Lдоп",
            substituted: `${n(r.edge.eirpDbm, 1)} + ${n(s.satGainDbi, 1)} − ${n(r.edge.pathLossDb, 2)} − ${n(s.extraLossDb, 1)}`,
            result: `${n(r.edge.rxPowerDbm, 2)} дБм` },
          { name: "Системная шумовая температура",
            general: "Tсис = Tант + T₀·(F − 1),   F = 10^(NF/10)",
            substituted: `${n(s.antennaTempK, 0)} + 290·(${n(F, 3)} − 1)`,
            result: `${n(Tsys, 1)} К` },
          { name: "Спектральная плотность шума",
            general: "N₀ = 10·lg(k · Tсис) + 30",
            substituted: `10·lg(${f.sci(C.BOLTZMANN_J_K, 3)} · ${n(Tsys, 1)}) + 30`,
            result: `${n(r.edge.n0DbmHz, 2)} дБм/Гц` },
          { name: "Мощность шума в полосе",
            general: "Pш = N₀ + 10·lg B[Гц]",
            substituted: `${n(r.edge.n0DbmHz, 2)} + 10·lg ${n(bandwidthHz, 0)}`,
            result: `${n(r.edge.noiseDbm, 2)} дБм` },
          { name: "Отношение сигнал/шум на краю зоны",
            general: "ОСШ = Pпр − Pш",
            substituted: `${n(r.edge.rxPowerDbm, 2)} − (${n(r.edge.noiseDbm, 2)})`,
            result: `${n(r.edge.snrDb, 2)} дБ` },
          { name: "Запас по линии",
            general: "запас = ОСШ − ОСШтреб",
            substituted: `${n(r.edge.snrDb, 2)} − (${n(s.requiredSnrDb, 1)})`,
            result: `${f.signed(r.edge.marginDb, 2)} дБ` },
          { name: "Добротность приёмного тракта",
            general: "G/T = Gсп − 10·lg Tсис",
            substituted: `${n(s.satGainDbi, 1)} − 10·lg ${n(Tsys, 1)}`,
            result: `${f.signed(r.gOverTDbK, 2)} дБ/К` },
          { name: "Предел Шеннона в этой полосе",
            general: "C = B · log₂(1 + ОСШ)",
            substituted: `${n(bandwidthHz / 1000, 0)} кГц · log₂(1 + 10^(${n(r.edge.snrDb, 2)}/10))`,
            result: `${n(r.edge.shannonMbps, 3)} Мбит/с`,
            source: "Верхняя граница без учёта кодирования и помех: реальная скорость ниже." }
        ]
      },
      {
        title: "Динамика пролёта",
        note: "Считается для пролёта через зенит. Вращение Земли в доплеровский сдвиг не входит.",
        rows: [
          { name: "Задержка в одну сторону",
            general: "τ = d / c",
            substituted: `${n(r.edge.distanceKm, 1)} / ${n(C.LIGHT_SPEED_KM_S, 0)}`,
            result: `${n(r.delayMsOneWay, 2)} мс` },
          { name: "Задержка туда и обратно",
            general: "2τ",
            substituted: `2 · ${n(r.delayMsOneWay, 2)}`,
            result: `${n(2 * r.delayMsOneWay, 2)} мс` },
          { name: "Доплеровский сдвиг на краю зоны",
            general: "fд = f · (v/c) · R/(R+h) · cos ε",
            substituted: `${n(s.freqMHz, 0)} МГц · ${n(r.speedKmS, 3)}/${n(C.LIGHT_SPEED_KM_S, 0)} · ${n(RE, 0)}/${n(a, 0)} · cos ${n(eps, 0)}°`,
            result: `±${n(r.dopplerKHzEdge, 2)} кГц` }
        ]
      }
    ];
  }

  App.formulas = { build };
})();
