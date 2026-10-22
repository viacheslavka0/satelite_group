/*
 * link-budget.js
 * Энергетический бюджет линии «смартфон → спутник» (обратная линия, uplink),
 * задержка распространения и доплеровский сдвиг.
 *
 * Обратная линия выбрана потому, что она слабее прямой: у телефона 0,2 Вт
 * и антенна с отрицательным усилением, у спутника — сколько угодно мощности и большая антенна.
 *
 * Модель:
 *   ЭИИМ  = Pпрд + Gтел                                        дБм
 *   Lсв   = 20·lg d[км] + 20·lg f[МГц] + 32,44                  дБ
 *   Pпр   = ЭИИМ + Gсп − Lсв − Lдоп                             дБм
 *   Tсис  = Tант + T₀·(F − 1),  F = 10^(NF/10)                  К
 *   N₀    = 10·lg(k·Tсис) + 30                                  дБм/Гц
 *   Pш    = N₀ + 10·lg B[Гц]                                    дБм
 *   ОСШ   = Pпр − Pш;   запас = ОСШ − ОСШтреб
 *
 * Чего в модели нет: замираний, помех от соседних лучей и сот, выигрыша
 * помехоустойчивого кодирования, повторных передач. Всё это спрятано
 * в один параметр «требуемое отношение сигнал/шум».
 */
"use strict";

(function () {
  const C = App.CONST;
  const { EARTH_RADIUS_KM: RE, LIGHT_SPEED_KM_S: LIGHT, BOLTZMANN_J_K: K, T0_K: T0, DEG } = C;

  /**
   * Наклонная дальность от абонента до спутника на высоте h при угле места ε, км:
   *   d = √((R+h)² − (R·cos ε)²) − R·sin ε
   */
  function slantRangeKm(altitudeKm, elevationDeg) {
    const e = elevationDeg * DEG;
    const r = RE + altitudeKm;
    return Math.sqrt(r * r - Math.pow(RE * Math.cos(e), 2)) - RE * Math.sin(e);
  }

  /** Системная шумовая температура приёмника спутника, К. */
  function systemNoiseTempK(state) {
    const F = Math.pow(10, state.satNoiseFigureDb / 10);
    return state.antennaTempK + T0 * (F - 1);
  }

  /** Спектральная плотность шума, дБм/Гц. */
  function noiseDensityDbmHz(state) {
    return 10 * Math.log10(K * systemNoiseTempK(state)) + 30;
  }

  /** Добротность приёмного тракта спутника G/T, дБ/К. */
  function gOverTDbK(state) {
    return state.satGainDbi - 10 * Math.log10(systemNoiseTempK(state));
  }

  /** Потери в свободном пространстве, дБ. */
  function freeSpaceLossDb(distanceKm, freqMHz) {
    return 20 * Math.log10(distanceKm) + 20 * Math.log10(freqMHz) + 32.44;
  }

  /** Полный расчёт линии для заданной высоты и угла места. */
  function uplink(state, altitudeKm, elevationDeg) {
    const distanceKm = slantRangeKm(altitudeKm, elevationDeg);
    const eirpDbm = state.phoneTxDbm + state.phoneGainDbi;
    const pathLossDb = freeSpaceLossDb(distanceKm, state.freqMHz);
    const rxPowerDbm = eirpDbm + state.satGainDbi - pathLossDb - state.extraLossDb;
    const bandwidthHz = state.bandwidthKHz * 1000;
    const n0 = noiseDensityDbmHz(state);
    const noiseDbm = n0 + 10 * Math.log10(bandwidthHz);
    const snrDb = rxPowerDbm - noiseDbm;
    const marginDb = snrDb - state.requiredSnrDb;
    return {
      distanceKm, eirpDbm, pathLossDb, rxPowerDbm,
      noiseTempK: systemNoiseTempK(state), n0DbmHz: n0, noiseDbm,
      cn0DbHz: rxPowerDbm - n0, snrDb, marginDb,
      shannonMbps: bandwidthHz * Math.log2(1 + Math.pow(10, snrDb / 10)) / 1e6
    };
  }

  /**
   * Минимальный угол места, при котором запас по линии неотрицателен.
   * Запас монотонно растёт с углом места (дальность падает), поэтому подходит
   * деление отрезка пополам. Возвращает null, если запаса нет даже в зените.
   */
  function minWorkingElevation(state, altitudeKm) {
    if (uplink(state, altitudeKm, 90).marginDb < 0) return null;
    let lo = 0, hi = 90;
    if (uplink(state, altitudeKm, lo).marginDb >= 0) return 0;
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
    const fHz = state.freqMHz * 1e6;
    return (fHz * (v / LIGHT) * (RE / (RE + altitudeKm)) * Math.cos(elevationDeg * DEG)) / 1000;
  }

  App.link = {
    slantRangeKm, systemNoiseTempK, noiseDensityDbmHz, gOverTDbK, freeSpaceLossDb,
    uplink, minWorkingElevation, oneWayDelayMs, dopplerKHz
  };
})();
