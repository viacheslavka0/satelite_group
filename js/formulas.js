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
    const bandwidthHz = s.bandwidthMHz * 1e6;
    const e = r.edge, epsS = n(eps, 0) + "°";

    return [
      {
        title: "Орбита",
        note: "Круговая орбита, центральное поле плюс поправка на сжатие Земли.",
        rows: [
          { name: "Большая полуось",
            general: "a = R + h",
            substituted: `${n(RE, 1)} + ${n(s.altitudeKm, 0)}`,
            result: `${n(a, 1)} км`,
            source: `Высота отсчитывается от среднего радиуса Земли. В STK и в большинстве пропагаторов её считают от экватора: ` +
              `hэкв = a − ${n(C.EARTH_EQ_RADIUS_KM, 3)} = ${n(r.semiMajorAxisKm - C.EARTH_EQ_RADIUS_KM, 1)} км. ` +
              `Чтобы повторить здесь орбиту из STK, к её высоте прибавляют ${n(C.EARTH_EQ_RADIUS_KM - RE, 1)} км.` },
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
            source: s.useJ2 ? null : "Учёт J₂ сейчас выключен: в расчёте положений эта поправка не применяется." },
          { name: "Скорость движения по орбите",
            general: "u̇ = n · [1 + 3/4 · J₂ · (Rэ / a)² · (6 − 8 sin² i)]",
            substituted: `${n(nMean / C.DEG * 86400, 2)} °/сут · [1 + 0,75 · ${f.sci(C.J2, 4)} · (${n(C.EARTH_EQ_RADIUS_KM, 1)}/${n(a, 0)})² · (6 − 8 sin² ${n(s.inclinationDeg, 1)}°)]`,
            result: `${n(r.argLatDegPerDay, 2)} °/сут`,
            source: s.useJ2
              ? "Сжатие Земли поправляет и аргумент перицентра, и среднюю аномалию (Vallado, 2013, ур. 9-39 и 9-41); на круговой орбите поправки складываются. При наклонении 60° поправка равна нулю."
              : "Учёт J₂ сейчас выключен: спутник движется со скоростью n = " + n(nMean / C.DEG * 86400, 2) + " °/сут." }
        ]
      },
      {
        title: "Зона видимости",
        note: "Граница зоны определяется углом места. Форма луча антенны не моделируется.",
        rows: [
          { name: "Рабочий угол места",
            general: "εраб = max( εзаявл , угол, где скорость = требуемой )",
            substituted: `max( ${n(s.minElevationDeg, 0)}° , ` +
              (r.workingElevationDeg === null ? "связь не замыкается" : `${n(r.workingElevationDeg, 1)}°`) + " )",
            result: `${n(r.effectiveElevationDeg, 1)}°`,
            source: r.geometryLimited
              ? "Ниже этого угла спутник виден, но терминал не получает нужную скорость, поэтому покрытие считается по нему, а не по заявленному."
              : "Совпадает с заявленным: нужная скорость есть во всей зоне." },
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
        title: "Линия «терминал → спутник»",
        note: "Обратная линия в записи через добротность G/T приёмника спутника. Все статьи — на краю зоны, при заявленном угле места.",
        rows: [
          { name: "Мощность передатчика в ваттах",
            general: "P[Вт] = 10^((P[дБм] − 30)/10)",
            substituted: `10^((${n(s.termTxDbm, 1)} − 30)/10)`,
            result: `${n(App.link.wattsFromDbm(s.termTxDbm), 6)} Вт`,
            source: "дБм — 10·lg(P / 1 мВт); 33 дБм и 2 Вт в таблице 3GPP округлены." },
          { name: "Усиление через эффективную апертуру",
            general: "λ = c/f; G[дБи] = 10·lg(4πAэ/λ²)",
            substituted: `Aэ = ${n(s.termEffectiveAreaM2, 6)} м², f = ${n(s.freqGHz, 1)} ГГц`,
            result: `${n(App.link.antennaGainDbi(s), 4)} дБи`,
            source: "ITU Handbook on Satellite Communications, §2.1.2.2, (4). Aэ задана для максимума усиления; это не площадь πD²/4." },
          { name: "Потери плоской антенны на отклонение луча",
            general: "Lскан = −10 · n · lg(sin ε)   (плоская антенна; у следящей 0)",
            substituted: s.termAntenna === "flat"
              ? `−10 · ${n(App.LINK_FIXED.SCAN_LOSS_EXPONENT, 0)} · lg(sin ${epsS})`
              : "следящая зеркальная антенна",
            result: `${n(e.scanLossDb, 2)} дБ` },
          { name: "ЭИИМ терминала",
            general: "ЭИИМ = Pпрд + Gтерм − Lскан",
            substituted: `${n(s.termTxDbm, 0)} + ${n(App.link.antennaGainDbi(s), 2)} − ${n(e.scanLossDb, 2)}`,
            result: `${n(e.eirpDbm, 2)} дБм` },
          { name: "Потери в свободном пространстве",
            general: `Lсв = 20·lg d[км] + 20·lg f[ГГц] + ${n(C.FSPL_DB_KM_GHZ, 2)}`,
            substituted: `20·lg ${n(e.distanceKm, 1)} + 20·lg ${n(s.freqGHz, 1)} + ${n(C.FSPL_DB_KM_GHZ, 2)}`,
            result: `${n(e.pathLossDb, 2)} дБ`,
            source: `${n(C.FSPL_DB_KM_GHZ, 3)} = 20·lg(4π·10¹²/c), c в м/с.` },
          { name: "Атмосфера и дождь",
            general: "Lатм = (Aатм + Aдождь) / sin ε",
            substituted: `(${n(App.LINK_FIXED.ATM_ZENITH_DB, 1)} + ${n(s.rainZenithDb, 1)}) / sin ${epsS}`,
            result: `${n(e.atmLossDb, 2)} дБ` },
          { name: "Отношение несущая/шум",
            general: "C/N₀ = ЭИИМ − 30 − Lсв − Lатм + G/T − 10·lg k",
            substituted: `${n(e.eirpDbm, 2)} − 30 − ${n(e.pathLossDb, 2)} − ${n(e.atmLossDb, 2)} + ${n(s.satGOverTDbK, 1)} + ${n(-C.BOLTZMANN_DBW_K_HZ, 2)}`,
            result: `${n(e.cn0DbHz, 2)} дБ·Гц` },
          { name: "Отношение сигнал/шум на краю зоны",
            general: "ОСШ = C/N₀ − 10·lg B[Гц]",
            substituted: `${n(e.cn0DbHz, 2)} − 10·lg ${n(bandwidthHz, 0)}`,
            result: `${n(e.snrDb, 2)} дБ` },
          { name: "Скорость на краю зоны",
            general: "R = B · log₂(1 + ОСШ)",
            substituted: `${n(s.bandwidthMHz, 0)} МГц · log₂(1 + 10^(${n(e.snrDb, 2)}/10))`,
            result: `${n(e.rateMbps, 1)} Мбит/с`,
            source: "Предел Шеннона: верхняя граница. Реальные схемы модуляции и кодирования дают меньше." },
          { name: "ОСШ, нужное для требуемой скорости",
            general: "ОСШтреб = 10·lg(2^(Rтреб/B) − 1)",
            substituted: `10·lg(2^(${n(App.SERVICE.edgeRateMbps, 0)}/${n(s.bandwidthMHz, 0)}) − 1)`,
            result: `${n(e.requiredSnrDb, 2)} дБ` },
          { name: "Запас по ОСШ",
            general: "запас = ОСШ − ОСШтреб",
            substituted: `${n(e.snrDb, 2)} − (${n(e.requiredSnrDb, 2)})`,
            result: `${f.signed(e.marginDb, 2)} дБ`,
            source: "Запас ≥ 0 — то же самое, что скорость на краю не ниже требуемой." }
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
            substituted: `${n(s.freqGHz, 1)} ГГц · ${n(r.speedKmS, 3)}/${n(C.LIGHT_SPEED_KM_S, 0)} · ${n(RE, 0)}/${n(a, 0)} · cos ${n(eps, 0)}°`,
            result: `±${n(r.dopplerKHzEdge, 2)} кГц` }
        ]
      }
    ];
  }

  App.formulas = { build };
})();
