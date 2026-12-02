/*
 * link-budget.js
 * Энергетический бюджет линии «абонентский терминал → спутник» (обратная линия),
 * скорость передачи, задержка распространения и доплеровский сдвиг.
 *
 * Запись бюджета — классическая спутниковая, через добротность G/T приёмника спутника:
 *
 *   ЭИИМ(ε)  = Pпрд + Gтерм − Lскан(ε)                           дБм
 *   Lскан(ε) = −10·n·lg(sin ε) для плоской антенны, 0 для следящей  дБ
 *   Lсв      = 20·lg d[км] + 20·lg f[ГГц] + 92,45                  дБ
 *   Lатм(ε)  = (Aатм + Aдождь) / sin ε                             дБ
 *   C/N₀     = ЭИИМ − 30 − Lсв − Lатм + G/T − 10·lg k              дБ·Гц
 *   ОСШ      = C/N₀ − 10·lg B[Гц]
 *   R        = B · log₂(1 + ОСШ)          — предел Шеннона, Мбит/с
 *   ОСШтреб  = 10·lg(2^(Rтреб/B) − 1);    запас = ОСШ − ОСШтреб
 *
 * Запас ≥ 0 тогда и только тогда, когда предел скорости не ниже требуемого: так
 * пункт ТЗ про скорость и угол места, на котором линия «работает», считаются одним числом.
 *
 * Чего в модели нет: прямой линии «спутник → терминал», формы и числа лучей,
 * помех, ограничений на излучение в сторону геостационарной орбиты, реальных схем
 * модуляции и кодирования (предел Шеннона — верхняя граница скорости).
 */
"use strict";

(function () {
  const C = App.CONST;
  const { EARTH_RADIUS_KM: RE, LIGHT_SPEED_KM_S: LIGHT, DEG } = C;
  const FIXED = App.LINK_FIXED;

  /** ITU Handbook on Satellite Communications, §2.1.2.2, (4); λ в метрах. */
  function gainFromEffectiveAreaDb(areaM2, frequencyGHz) {
    if (!(Number.isFinite(areaM2) && areaM2 > 0 && Number.isFinite(frequencyGHz) && frequencyGHz > 0))
      throw new Error("Площадь апертуры и частота должны быть положительными конечными числами");
    const wavelengthM = LIGHT / (frequencyGHz * 1e6);
    return 10 * Math.log10(4 * Math.PI * areaM2 / (wavelengthM * wavelengthM));
  }
  function effectiveAreaFromGain(gainDbi, frequencyGHz) {
    if (!(Number.isFinite(gainDbi) && Number.isFinite(frequencyGHz) && frequencyGHz > 0))
      throw new Error("Некорректное усиление или частота");
    return Math.pow(10, gainDbi / 10) * Math.pow(LIGHT / (frequencyGHz * 1e6), 2) / (4 * Math.PI);
  }
  function antennaGainDbi(state) {
    if (state.termEffectiveAreaM2 !== undefined) return gainFromEffectiveAreaDb(state.termEffectiveAreaM2, state.freqGHz);
    if (Number.isFinite(state.termGainDbi)) return state.termGainDbi; // исходные контрольные сценарии v5
    throw new Error("Не задана эффективная площадь апертуры");
  }
  function normalizeState(state) {
    const out = Object.assign({}, state);
    if (out.termEffectiveAreaM2 === undefined && Number.isFinite(out.termGainDbi))
      out.termEffectiveAreaM2 = effectiveAreaFromGain(out.termGainDbi, Number(out.freqGHz));
    delete out.termGainDbi;
    return out;
  }
  function wattsFromDbm(powerDbm) { return Math.pow(10, (powerDbm - 30) / 10); }

  /**
   * Наклонная дальность от абонента до спутника на высоте h при угле места ε, км:
   *   d = √((R+h)² − (R·cos ε)²) − R·sin ε
   */
  function slantRangeKm(altitudeKm, elevationDeg) {
    const e = elevationDeg * DEG;
    const r = RE + altitudeKm;
    return Math.sqrt(r * r - Math.pow(RE * Math.cos(e), 2)) - RE * Math.sin(e);
  }

  /** Потери в свободном пространстве, дБ: d в км, f в ГГц. Константа считается из c в config.js. */
  function freeSpaceLossDb(distanceKm, freqGHz) {
    return 20 * Math.log10(distanceKm) + 20 * Math.log10(freqGHz) + C.FSPL_DB_KM_GHZ;
  }

  /**
   * Потери плоской антенны на отклонение луча от нормали, дБ.
   * Антенна смотрит в зенит, луч отклонён на θ = 90° − ε, эффективная площадь
   * уменьшается как cos θ = sin ε. Следящая зеркальная антенна этих потерь не имеет.
   */
  function scanLossDb(state, elevationDeg) {
    if (state.termAntenna !== "flat") return 0;
    return -10 * FIXED.SCAN_LOSS_EXPONENT * Math.log10(Math.sin(elevationDeg * DEG));
  }

  /** Атмосфера и дождь, дБ: путь сквозь слой растёт как 1/sin ε. */
  function atmosphereLossDb(state, elevationDeg) {
    return (FIXED.ATM_ZENITH_DB + state.rainZenithDb) / Math.sin(elevationDeg * DEG);
  }

  /** Отношение сигнал/шум, которое нужно для требуемой скорости в полосе B (предел Шеннона), дБ. */
  function requiredSnrDb(state) {
    const spectralEfficiency = App.SERVICE.edgeRateMbps / state.bandwidthMHz;   // бит/с/Гц
    return 10 * Math.log10(Math.pow(2, spectralEfficiency) - 1);
  }

  /** Полный расчёт линии для заданной высоты и угла места. */
  function uplink(state, altitudeKm, elevationDeg) {
    const distanceKm = slantRangeKm(altitudeKm, elevationDeg);
    const scanDb = scanLossDb(state, elevationDeg);
    const gainDbi = antennaGainDbi(state);
    const eirpDbm = state.termTxDbm + gainDbi - scanDb;
    const pathLossDb = freeSpaceLossDb(distanceKm, state.freqGHz);
    const atmDb = atmosphereLossDb(state, elevationDeg);
    const cn0DbHz = eirpDbm - 30 - pathLossDb - atmDb + state.satGOverTDbK - C.BOLTZMANN_DBW_K_HZ;
    const bandwidthHz = state.bandwidthMHz * 1e6;
    const snrDb = cn0DbHz - 10 * Math.log10(bandwidthHz);
    const reqDb = requiredSnrDb(state);
    return {
      distanceKm, antennaGainDbi: gainDbi, powerW: wattsFromDbm(state.termTxDbm), scanLossDb: scanDb, eirpDbm, pathLossDb, atmLossDb: atmDb,
      cn0DbHz, snrDb, requiredSnrDb: reqDb, marginDb: snrDb - reqDb,
      rateMbps: state.bandwidthMHz * Math.log2(1 + Math.pow(10, snrDb / 10))
    };
  }

  /**
   * Минимальный угол места, при котором скорость не ниже требуемой (запас неотрицателен).
   * Запас монотонно растёт с углом места: дальность, путь сквозь атмосферу и потери
   * на отклонение луча падают. Поэтому подходит деление отрезка пополам.
   * Возвращает null, если требуемой скорости нет даже в зените.
   */
  function minWorkingElevation(state, altitudeKm) {
    if (uplink(state, altitudeKm, 90).marginDb < 0) return null;
    let lo = 0, hi = 90;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (uplink(state, altitudeKm, mid).marginDb >= 0) hi = mid; else lo = mid;
    }
    return hi;
  }

  /** Задержка распространения в одну сторону, мс. */
  function oneWayDelayMs(distanceKm) {
    return (distanceKm / LIGHT) * 1000;
  }

  /**
   * Доплеровский сдвиг при угле места ε для пролёта через зенит, кГц:
   *   fд = f · v/c · R/(R+h) · cos ε
   * Получается из скорости изменения дальности ḋ = v · cos ε · R/(R+h).
   * Максимум достигается у горизонта. Вращение Земли не учитывается:
   * на широте 55° оно добавляет к скорости до 0,27 км/с против 7,6 км/с у спутника.
   */
  function dopplerKHz(state, altitudeKm, elevationDeg) {
    const v = App.orbit.orbitalSpeed(altitudeKm);
    const fHz = state.freqGHz * 1e9;
    return (fHz * (v / LIGHT) * (RE / (RE + altitudeKm)) * Math.cos(elevationDeg * DEG)) / 1000;
  }

  App.link = {
    slantRangeKm, freeSpaceLossDb, scanLossDb, atmosphereLossDb, requiredSnrDb,
    uplink, minWorkingElevation, oneWayDelayMs, dopplerKHz,
    gainFromEffectiveAreaDb, effectiveAreaFromGain, antennaGainDbi, normalizeState, wattsFromDbm
  };
})();
