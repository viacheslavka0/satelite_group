/*
 * checkpoints.js
 * Контрольные вопросы с прогнозом.
 *
 * Приём простой и старый: сначала студент называет число, потом видит расчёт.
 * Промах не наказывается, он записывается — именно расхождение между интуицией
 * и расчётом и есть предмет разбора в конце занятия.
 *
 * Правильные ответы НЕ записаны числами: каждый считается той же моделью,
 * что и всё остальное, от исходных параметров App.DEFAULT_STATE. Если модель
 * поправят, ответы поправятся сами и расходиться им не с чем.
 */
"use strict";

(function () {
  const C = App.CONST;
  const f = App.fmt;

  /** Состояние, от которого считаются ответы: одинаковое для всех, что бы студент ни накрутил. */
  function reference() {
    return Object.assign({}, App.DEFAULT_STATE);
  }

  const GEO_KM = 35786;      // высота геостационарной орбиты над экватором
  const RUSSIA_MLN_KM2 = 17.1;

  /** Площадь зоны видимости, млн км²: 2πR²(1 − cos λ). */
  function zoneAreaMln(state) {
    const lam = App.orbit.footprintAngle(state.altitudeKm, state.minElevationDeg);
    return 2 * Math.PI * Math.pow(C.EARTH_RADIUS_KM, 2) * (1 - Math.cos(lam)) / 1e6;
  }

  /** Сколько минут спутник виден за один пролёт через зенит. */
  function passMinutes(state) {
    const lamDeg = App.orbit.footprintAngle(state.altitudeKm, state.minElevationDeg) / C.DEG;
    return (2 * lamDeg / 360) * (App.orbit.periodSeconds(state.altitudeKm) / 60);
  }

  /*
   * Числа в текстах вопросов берутся из того же опорного состояния, что и ответы.
   * Поменяются значения по умолчанию — поменяются и вопросы, расходиться им не с чем.
   */
  const R0 = reference();
  const h0 = f.num(R0.altitudeKm, 0), el0 = f.num(R0.minElevationDeg, 0);
  const tx0W = Math.pow(10, R0.termTxDbm / 10) / 1000;
  const edge0 = App.link.uplink(R0, R0.altitudeKm, R0.minElevationDeg);

  /*
   * Допуск задаётся либо относительный (rel), либо абсолютный (abs).
   * Он широкий намеренно: проверяется порядок величины и понимание, а не арифметика.
   */
  const LIST = [
    {
      id: "distance",
      question: `Геостационарный спутник висит на высоте ${f.num(GEO_KM, 0)} км, наш низкоорбитальный — ` +
                `на ${h0} км. Во сколько раз низкоорбитальный ближе?`,
      unit: "раз",
      tol: { rel: 0.2 },
      answer: s => GEO_KM / s.altitudeKm,
      explain: v => "В " + f.num(v, 0) + " раз. Отсюда два главных козыря низкой орбиты: " +
                    "маленькая задержка и сильный сигнал. Насколько сильный — следующий вопрос."
    },
    {
      id: "decibels",
      question: "Потери на трассе растут как квадрат расстояния. На сколько децибел они меньше " +
                "до низкоорбитального спутника, чем до геостационарного?",
      hint: "В децибелах это 20 · lg(отношение расстояний).",
      unit: "дБ",
      tol: { abs: 6 },
      answer: s => 20 * Math.log10(GEO_KM / s.altitudeKm),
      explain: v => f.num(v, 1) + " дБ — это в " + f.num(Math.pow(10, v / 10), 0) + " раз по мощности. " +
                    "Три числа, которые стоит запомнить на сегодня: 3 дБ — вдвое, 10 дБ — вдесятеро, 20 дБ — в сто раз."
    },
    {
      id: "delay",
      question: `Сколько миллисекунд сигнал идёт до спутника на ${h0} км и обратно?`,
      unit: "мс",
      tol: { rel: 0.5 },
      answer: s => 2 * s.altitudeKm / C.LIGHT_SPEED_KM_S * 1000,
      explain: v => f.num(v, 1) + " мс — меньше, чем до ближайшего игрового сервера. До геостационара " +
                    "было бы около " + f.num(2 * GEO_KM / C.LIGHT_SPEED_KM_S * 1000, 0) + " мс, и это слышно в разговоре."
    },
    {
      id: "pass",
      question: `Спутник проходит прямо над вами. Сколько минут он будет виден выше ${el0}° над горизонтом?`,
      hint: `Виток занимает ${f.num(App.orbit.periodSeconds(R0.altitudeKm) / 60, 0)} минут. Зона видимости — круг ` +
            `угловым радиусом около ${f.num(App.orbit.footprintAngle(R0.altitudeKm, R0.minElevationDeg) / C.DEG, 1)}°.`,
      unit: "мин",
      tol: { rel: 0.5 },
      answer: s => passMinutes(s),
      explain: v => "Около " + f.num(v, 1) + " минут. Отсюда и вся сложность: терминал должен " +
                    "переключиться на следующий аппарат раньше, чем этот уйдёт за горизонт."
    },
    {
      id: "howmany",
      question: `Площадь России ${f.num(RUSSIA_MLN_KM2, 1)} млн км², площадь одной зоны видимости — ` +
                `${f.num(zoneAreaMln(R0), 1)} млн км². Сколько зон нужно, чтобы накрыть страну, если бы они стояли неподвижно?`,
      unit: "зон",
      tol: { rel: 0.4 },
      answer: s => RUSSIA_MLN_KM2 / zoneAreaMln(s),
      explain: v => "Около " + f.num(v, 0) + " — если бы зоны стояли на месте. Но каждая уходит " +
                    "через " + f.num(passMinutes(R0), 1) + " мин, и на освободившееся место должна успеть " +
                    "прийти следующая. Поэтому аппаратов нужно в разы больше — и это главное, " +
                    "ради чего стоит сегодняшнее занятие.",
      weight: "key"
    },
    {
      id: "rate",
      question: `Терминал передаёт ${f.num(tx0W, 0)} Вт через антенну ${f.num(App.link.antennaGainDbi(R0), 1)} дБи в полосе ` +
                `${f.num(R0.bandwidthMHz, 0)} МГц. Какую скорость он получит на краю зоны (угол места ${el0}°)? Ответ в Мбит/с.`,
      hint: `Потери на трассе около ${f.num(edge0.pathLossDb, 0)} дБ. ` +
            (R0.termAntenna === "flat"
              ? `Плоская антенна под углом ${el0}° теряет ещё ${f.num(edge0.scanLossDb, 1)} дБ.`
              : "Антенна следящая, на отклонении луча она не теряет."),
      unit: "Мбит/с",
      tol: { rel: 0.5 },
      answer: s => App.link.uplink(s, s.altitudeKm, s.minElevationDeg).rateMbps,
      explain: v => f.num(v, 0) + " Мбит/с — это верхний предел, предел Шеннона. Требование ТЗ — " +
                    f.num(App.SERVICE.edgeRateMbps, 0) + " Мбит/с. В ясную погоду запас есть; " +
                    "поставьте дождь и опустите угол места — и посмотрите, куда денется скорость."
    },
    {
      id: "doppler",
      question: `Спутник летит со скоростью ${f.num(App.orbit.orbitalSpeed(R0.altitudeKm), 1)} км/с. ` +
                `На сколько сдвинется частота ${f.num(R0.freqGHz, 0)} ГГц у края зоны видимости?`,
      unit: "кГц",
      tol: { rel: 0.6 },
      answer: s => App.link.dopplerKHz(s, s.altitudeKm, s.minElevationDeg),
      explain: v => "±" + f.num(v, 0) + " кГц. Сдвиг пропорционален частоте: на 2 ГГц было бы в " +
                    f.num(R0.freqGHz / 2, 0) + " раз меньше. Приёмник обязан его отслеживать, " +
                    "иначе сигнал просто не найдётся."
    }
  ];

  /** Правильный ответ для контрольного вопроса. */
  function answerFor(cp) {
    return cp.answer(reference());
  }

  /**
   * Насколько прогноз близок.
   *   "hit"   — попал в допуск;
   *   "close" — промахнулся, но порядок величины верный (отличие не больше трёх раз);
   *   "miss"  — мимо.
   *
   * Для величин в децибелах и дБм отношение смысла не имеет (шкала логарифмическая
   * и значения отрицательные), поэтому там граница «почти» задаётся тройным допуском.
   */
  function grade(cp, given) {
    const truth = answerFor(cp);
    const diff = Math.abs(given - truth);
    const limit = cp.tol.abs !== undefined ? cp.tol.abs : Math.abs(truth) * cp.tol.rel;
    if (diff <= limit) return "hit";
    if (cp.tol.abs !== undefined) return diff <= limit * 3 ? "close" : "miss";
    const r = ratio(cp, given);
    return r !== null && r <= 3 ? "close" : "miss";
  }

  /** Во сколько раз прогноз отличается от расчёта. Для нуля и разных знаков не определено. */
  function ratio(cp, given) {
    const truth = answerFor(cp);
    if (given === 0 || truth === 0 || given * truth < 0) return null;
    const r = Math.abs(given) > Math.abs(truth) ? given / truth : truth / given;
    return Math.abs(r);
  }

  App.checkpoints = { LIST, answerFor, grade, ratio, reference };
})();
