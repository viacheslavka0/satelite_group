/*
 * session.js
 * Ссылка на конкретный расчёт, журнал попыток и выгрузка результатов.
 *
 * Зачем. Во-первых, результат студента должен существовать вне вкладки браузера:
 * ссылку можно сдать преподавателю, таблицу — приложить к отчёту. Во-вторых, журнал
 * превращает подбор в работу с записями: видно, что уже пробовали и чем это кончилось.
 *
 * Хранилище браузера может быть недоступно (приватное окно, запрет на локальные файлы),
 * поэтому каждое обращение к нему обёрнуто и журнал продолжает работать в памяти.
 */
"use strict";

(function () {
  const f = App.fmt;
  /* Свой префикс: открытые с диска страницы делят одно хранилище браузера, и без него
     журнал этой версии смешался бы с журналом исходной версии. */
  const STORAGE_KEY = "sobery-gruppirovku-terminal/journal";
  const CHECK_KEY = "sobery-gruppirovku-terminal/checkpoints";
  const BENCH_KEY = "sobery-gruppirovku-terminal/bench";

  /* Короткие имена параметров для адресной строки. */
  const KEYS = {
    altitudeKm: "h", inclinationDeg: "i", planes: "P", satsPerPlane: "S",
    phasing: "F", pattern: "pat", minElevationDeg: "el",
    freqGHz: "f", termTxDbm: "ptx", termGainDbi: "gt", termAntenna: "ant",
    satGOverTDbK: "gtk", bandwidthMHz: "bw", rainZenithDb: "rain",
    useJ2: "j2", window: "win"
  };
  const INVERSE = Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [v, k]));

  /* ---------- Ссылка на расчёт ---------- */

  function encode(state) {
    const parts = [];
    for (const [full, short] of Object.entries(KEYS)) {
      const value = state[full];
      if (value === App.DEFAULT_STATE[full]) continue;   // в ссылку идёт только отличие от начальных
      parts.push(short + "=" + (typeof value === "boolean" ? (value ? 1 : 0) : value));
    }
    return parts.join("&");
  }

  /*
   * Ссылку может прислать кто угодно, поэтому значения из неё проверяются так же,
   * как ввод с клавиатуры: числа — в пределах ползунка и на его шаге, варианты —
   * только из списка. Иначе «#S=100000» подвесил бы страницу, а «#pat=xyz» молча
   * превратился бы в «звезду» без нажатой кнопки.
   */
  const CONTROLS = () => App.CONTROLS_ORBIT.concat(App.CONTROLS_LINK);
  const CHOICES = { window: () => App.COVERAGE.WINDOWS.map(w => w.key) };

  function decode(hash) {
    const out = {};
    (hash || "").replace(/^#/, "").split("&").forEach(pair => {
      const [short, raw] = pair.split("=");
      const key = INVERSE[short];
      if (!key || raw === undefined) return;
      const def = App.DEFAULT_STATE[key];
      const ctrl = CONTROLS().find(c => c.key === key);
      if (typeof def === "boolean") out[key] = raw === "1";
      else if (typeof def === "number") {
        let v = Number(raw);
        if (!isFinite(v)) return;
        if (ctrl) {
          v = Math.min(ctrl.max, Math.max(ctrl.min, v));
          v = Number((ctrl.min + Math.round((v - ctrl.min) / ctrl.step) * ctrl.step).toFixed(6));
        }
        out[key] = v;
      } else {
        const allowed = ctrl && ctrl.options ? ctrl.options.map(o => o[0])
                      : CHOICES[key] ? CHOICES[key]() : [];
        if (allowed.includes(raw)) out[key] = raw;
      }
    });
    if (out.phasing !== undefined) {
      out.phasing = Math.min(out.phasing, Math.max(0, (out.planes !== undefined ? out.planes : App.DEFAULT_STATE.planes) - 1));
    }
    return out;
  }

  /** Обновляет адресную строку, не добавляя запись в историю браузера. */
  function writeHash(state) {
    const hash = encode(state);
    try {
      history.replaceState(null, "", hash ? "#" + hash : location.href.split("#")[0]);
    } catch (e) { /* на file:// браузер может запретить replaceState — не беда */ }
  }

  /*
   * Ссылка собирается из полного адреса страницы, а не из location.origin:
   * при открытии файла двойным кликом origin равен «null» и ссылка получилась бы битой.
   */
  function currentLink(state) {
    const hash = encode(state);
    const base = location.href.split("#")[0];
    return base + (hash ? "#" + hash : "");
  }

  /* ---------- Журнал ---------- */

  let journal = [];

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      journal = raw ? JSON.parse(raw) : [];
    } catch (e) { journal = []; }
    return journal;
  }

  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(journal)); } catch (e) { /* только память */ }
  }

  /**
   * Записывает попытку: параметры, ключевые числа и выполнение ТЗ.
   * @param {object} result результат App.model.solve
   * @param {string} note   комментарий студента, может быть пустым
   */
  function add(result, note) {
    const entry = {
      at: new Date().toISOString(),
      note: (note || "").slice(0, 200),
      link: encode(result.state),
      state: Object.assign({}, result.state),
      metrics: Object.assign({}, result.metrics),
      effectiveElevationDeg: result.effectiveElevationDeg,
      passed: App.model.allPassed(result),
      failed: result.requirements.filter(r => !r.pass).map(r => r.label)
    };
    journal.unshift(entry);
    if (journal.length > 50) journal.length = 50;
    persist();
    return entry;
  }

  function remove(index) {
    journal.splice(index, 1);
    persist();
  }

  function clear() {
    journal = [];
    persist();
  }

  function all() { return journal; }

  /** Лучшая попытка: ТЗ выполнено при наименьшем числе спутников. */
  function best() {
    const eligible = journal.filter(entry => {
      if (!entry.passed) return false;
      const bounded = App.constrainOrbitState(entry.state);
      return Object.keys(bounded).every(key => bounded[key] === entry.state[key]);
    });
    return eligible.sort((a, b) => a.metrics.satCount - b.metrics.satCount)[0] || null;
  }

  /* ---------- Выгрузка ---------- */

  const CSV_SEP = ";";   // Excel с русской локалью ждёт точку с запятой

  /*
   * Числа для таблицы: запятая как разделитель дробной части, но без разрядных
   * пробелов. С пробелами Excel читает «1 584» как текст, и колонка перестаёт
   * быть числовой — сортировка и формулы по ней работать не будут.
   */
  function csvNum(value, digits) {
    if (value === null || value === undefined || !isFinite(value)) return "";
    return value.toFixed(digits).replace(".", ",");
  }

  function journalToCsv() {
    const head = ["Время", "Высота, км", "Наклонение, °", "P", "S", "F", "Схема",
                  "Угол места заявл., °", "Угол места рабочий, °", "Спутников",
                  "Непрерывно, %", "Доступность, %", "Без связи, %",
                  "Перерыв p99, мин", "Скорость на краю, Мбит/с", "ТЗ выполнено", "Комментарий"];
    const lines = [head.join(CSV_SEP)];
    for (const e of journal) {
      lines.push([
        e.at.replace("T", " ").slice(0, 19),
        e.state.altitudeKm, e.state.inclinationDeg, e.state.planes, e.state.satsPerPlane,
        e.state.phasing, e.state.pattern === "delta" ? "дельта" : "звезда",
        e.state.minElevationDeg, csvNum(e.effectiveElevationDeg, 1), e.metrics.satCount,
        csvNum(e.metrics.continuousShare, 1), csvNum(e.metrics.meanAvailability, 1),
        csvNum(e.metrics.noCoverageShare, 3),
        csvNum(e.metrics.gapP99Min, 1), csvNum(e.metrics.edgeRateMbps, 0),
        e.passed ? "да" : "нет",
        (e.note || "").replace(/[\r\n;]/g, " ")
      ].join(CSV_SEP));
    }
    if (benchLines.length) {
      lines.push("");
      lines.push(["Строка вычислений", "Результат", "Совпало с"].join(CSV_SEP));
      for (const b of benchLines) {
        lines.push([b.source.replace(/[\r\n;]/g, " "), csvNum(b.value, 4), b.known || ""].join(CSV_SEP));
      }
    }
    return lines.join("\n");
  }

  /** Полный отчёт по текущему расчёту: параметры, результаты, лист формул. */
  function reportToCsv(result) {
    const lines = [];
    const push = (a, b, c) => lines.push([a, b === undefined ? "" : b, c === undefined ? "" : c].join(CSV_SEP));

    push("Раздел", "Величина", "Значение");
    push("Параметры");
    const controls = App.CONTROLS_ORBIT.concat(App.CONTROLS_LINK);
    for (const c of controls) {
      const v = result.state[c.key];
      push("", c.label + (c.unit ? ", " + c.unit : ""), typeof v === "number" ? csvNum(v, 2) : v);
    }
    push("", "Учёт J₂", result.state.useJ2 ? "да" : "нет");
    push("", "Требуемая скорость на краю зоны, Мбит/с", App.SERVICE.edgeRateMbps);
    push("", "Окно моделирования",
         result.coverage ? csvNum(result.coverage.windowMin / 60, 0) + " ч, шаг " + result.coverage.stepS + " с" : "—");
    push("", "Расчётная сетка",
         result.coverage ? csvNum(result.coverage.gridPoints, 0) + " точек, " +
           csvNum(result.coverage.latStep, 2) + "° x " + csvNum(result.coverage.lonStep, 2) + "°" : "—");

    push("Результаты");
    push("", "Спутников", result.metrics.satCount);
    push("", "Большая полуось, км", csvNum(result.semiMajorAxisKm, 1));
    push("", "Период обращения, мин", csvNum(result.periodMin, 2));
    push("", "Радиус зоны видимости, км", csvNum(result.metrics.footprintRadiusKm, 0));
    push("", "Заявленный угол места, °", csvNum(result.state.minElevationDeg, 1));
    push("", "Рабочий угол места, °",
         result.workingElevationDeg === null ? "связь не замыкается" : csvNum(result.workingElevationDeg, 1));
    push("", "Эффективный угол места расчёта, °", csvNum(result.effectiveElevationDeg, 1));
    push("", "Непрерывная связь, % площади", csvNum(result.metrics.continuousShare, 2));
    push("", "Средняя доступность, % времени", csvNum(result.metrics.meanAvailability, 2));
    push("", "Площадь без связи вообще, %", csvNum(result.metrics.noCoverageShare, 3));
    push("", "Перерыв на 95 % площади, мин", csvNum(result.metrics.gapP95Min, 1));
    push("", "Перерыв на 99 % площади, мин", csvNum(result.metrics.gapP99Min, 1));
    push("", "Максимальный перерыв (диагностика), мин", csvNum(result.metrics.maxGapMin, 1));
    push("", "Скорость в зените, Мбит/с", csvNum(result.metrics.zenithRateMbps, 0));
    push("", "Скорость на краю зоны, Мбит/с", csvNum(result.metrics.edgeRateMbps, 0));
    push("", "Запас по ОСШ на краю зоны, дБ", csvNum(result.metrics.edgeMarginDb, 2));
    push("", "Задержка в одну сторону, мс", csvNum(result.delayMsOneWay, 2));
    push("", "Доплеровский сдвиг, кГц", csvNum(result.dopplerKHzEdge, 2));

    if (result.cities) {
      push("Терминалы в городах");
      for (const c of result.cities) {
        push("", c.name, csvNum(c.availability * 100, 1) + " % времени" +
             (c.continuous ? ", без перерывов" : ", самый долгий перерыв " + csvNum(c.maxGapMin, 0) + " мин"));
      }
    }

    push("Техническое задание");
    for (const req of result.requirements) {
      push("", req.label + ", " + req.unit,
           csvNum(req.value, req.digits) + " при требуемых " +
           (req.cmp === "gte" ? "≥ " : "≤ ") + req.target + " — " + (req.pass ? "выполнено" : "не выполнено"));
    }

    push("Формулы");
    for (const section of App.formulas.build(result)) {
      for (const row of section.rows) {
        push(section.title, row.name, row.general + "  =>  " + row.substituted + "  =  " + row.result);
      }
    }
    return lines.join("\n");
  }

  /** Сохранение текстового файла без сервера. */
  function download(filename, text, mime) {
    const bom = "﻿";   // Excel иначе не распознаёт кириллицу в CSV
    const blob = new Blob([bom + text], { type: (mime || "text/csv") + ";charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ---------- Прогнозы ---------- */

  let answers = {};

  function loadAnswers() {
    try {
      const raw = localStorage.getItem(CHECK_KEY);
      answers = raw ? JSON.parse(raw) : {};
    } catch (e) { answers = {}; }
    return answers;
  }

  function saveAnswer(id, value) {
    answers[id] = value;
    try { localStorage.setItem(CHECK_KEY, JSON.stringify(answers)); } catch (e) { /* только память */ }
  }

  function allAnswers() { return answers; }

  function clearAnswers() {
    answers = {};
    try { localStorage.removeItem(CHECK_KEY); } catch (e) { /* только память */ }
  }

  function answersToCsv() {
    const head = ["№", "Вопрос", "Ваш прогноз", "Расчёт", "Единица", "Оценка", "Отличие, раз"];
    const lines = [head.join(CSV_SEP)];
    App.checkpoints.LIST.forEach((cp, i) => {
      const given = answers[cp.id];
      if (given === undefined) return;
      const truth = App.checkpoints.answerFor(cp);
      const r = App.checkpoints.ratio(cp, given);
      const grade = { hit: "в точку", close: "порядок верный", miss: "мимо" }[App.checkpoints.grade(cp, given)];
      lines.push([i + 1, cp.question.replace(/[\r\n;]/g, " "),
                  csvNum(given, 3), csvNum(truth, 3), cp.unit, grade,
                  r === null ? "" : csvNum(r, 2)].join(CSV_SEP));
    });
    return lines.join("\n");
  }

  /* ---------- Строка вычислений ---------- */

  let benchLines = [];

  function loadBench() {
    try {
      const raw = localStorage.getItem(BENCH_KEY);
      benchLines = raw ? JSON.parse(raw) : [];
    } catch (e) { benchLines = []; }
    return benchLines;
  }

  function addBenchLine(entry) {
    benchLines.unshift(entry);
    if (benchLines.length > 30) benchLines.length = 30;
    try { localStorage.setItem(BENCH_KEY, JSON.stringify(benchLines)); } catch (e) { /* только память */ }
    return entry;
  }

  function allBenchLines() { return benchLines; }

  function clearBench() {
    benchLines = [];
    try { localStorage.removeItem(BENCH_KEY); } catch (e) { /* только память */ }
  }

  App.session = {
    encode, decode, writeHash, currentLink,
    load, add, remove, clear, all, best,
    journalToCsv, reportToCsv, download,
    loadAnswers, saveAnswer, allAnswers, clearAnswers, answersToCsv,
    loadBench, addBenchLine, allBenchLines, clearBench
  };
})();
