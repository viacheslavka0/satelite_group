/*
 * app.js
 * Связывает расчёт и интерфейс, ведёт анимацию и разбивает тяжёлые расчёты на порции.
 *
 * Поток данных:
 *   орган управления → App.state → recompute()
 *      → быстрая часть (линия связи, орбита) обновляется сразу;
 *      → покрытие считается порциями между кадрами, чтобы страница не замирала;
 *      → по готовности обновляются ТЗ, таблицы, карта и лист формул.
 */
"use strict";

(function () {
  const state = App.state;
  const $ = id => document.getElementById(id);

  let sats = [];
  let result = null;          // последний полный расчёт
  let geomState = null;       // состояние с эффективным углом места: по нему геометрия
  let coverageRun = null;     // незавершённый расчёт покрытия
  let convergenceRun = null;  // незавершённая проверка сходимости
  let recomputeTimer = null;

  let simTime = 0, speed = 60, playing = true, lastFrame = null;
  let setPlaying = () => {};       // задаётся в setupGlobeBar
  let selectedCityName = null;     // город, по которому показан отчёт о перерывах
  let currentView = "Summary";
  let lastSweep = null;
  let study = null, importBusy = false;

  const ready = () => !!result?.coverage && !coverageRun && !recomputeTimer && !importBusy;
  function syncActions() {
    const active = !!study?.active(), busy = !ready();
    ["actExport", "logAdd", "logCsv", "experimentStart"].forEach(id => { $(id).disabled = busy || active; });
    ["actImport", "actReset", "logClear", "modeToggle"].forEach(id => { $(id).disabled = importBusy || active; });
    $("sweepRun").disabled = importBusy || active;
    document.querySelectorAll(".restore").forEach(b => { b.disabled = importBusy || active; });
    $("parameterControls").disabled = importBusy || active;
    $("modeNotice").textContent = active ? "Эксперимент · параметры зафиксированы" : importBusy
      ? "Загружаю решения…" : "Свободный режим · параметры меняются сразу";
  }
  function applyState(next) {
    Object.assign(state, next);
    App.ui.syncControls(); App.ui.updatePhasingLimit();
    $("optJ2").checked = state.useJ2;
    recompute(true);
  }


  /* ================= Пересчёт ================= */

  /** Быстрая часть: всё, что не требует прохода по времени. */
  function refreshFast() {
    result = App.model.solve(state, { coverage: result && result.coverage ? result.coverage : null });
    App.ui.renderRequirements(result);
    App.ui.renderBestNote(App.session.best(), result.metrics.satCount);
    App.ui.renderLinkReadout(result);
    App.ui.renderOrbitReadout(result);
    App.ui.renderBudget(result);
    App.chart.drawMargin("#chart", state);
    App.ui.markPreset(state);
    App.ui.renderLinkFacts(state);
    if ($("detFormulas").open) App.ui.renderFormulas(result);
    refreshBench();
    App.session.writeHash(state);
  }

  /** Полный пересчёт: заново строит группировку и запускает расчёт покрытия. */
  function recompute(immediate) {
    Object.assign(state, App.constrainOrbitState(state));
    App.ui.syncControls();
    sats = App.orbit.buildWalker(state.planes, state.satsPerPlane, state.phasing, state.pattern);
    geomState = App.model.coverageState(state);
    clearTimeout(recomputeTimer);
    recomputeTimer = null;
    // Отменяем старый расчёт: его покрытие относится к прежним параметрам.
    coverageRun = null;
    result = null;
    const start = () => {
      recomputeTimer = null;
      // Геометрия считается по эффективному углу места: там, где линия не замыкается,
      // спутник виден, но связи нет, и засчитывать такую зону в покрытие нельзя.
      geomState = App.model.coverageState(state);
      coverageRun = App.coverage.createRun(sats, geomState, { windowKey: state.window });
      $("progress").hidden = false;
      $("progress").firstElementChild.style.width = "0%";
      App.ui.setCoverageBusy(true, 0);
    };
    if (immediate) start();
    else recomputeTimer = setTimeout(start, 130);   // не считать на каждый пиксель ползунка
    refreshFast();
    App.ui.setCoverageBusy(true, 0);
    syncActions();
  }

  /** Двигает расчёт покрытия на одну порцию. Вызывается из кадра анимации. */
  function advanceCoverage() {
    if (!coverageRun) return;
    /* Порция подбирается по числу аппаратов, а итоговое время кадра ограничено
       явно. Сутки для полутора тысяч аппаратов считаются около 130 мс, то есть
       за несколько кадров; для обычной группировки — за один. */
    const chunk = Math.max(8, Math.round(30000 / Math.max(1, sats.length)));
    const t0 = performance.now();
    let done = false;
    while (!done && performance.now() - t0 < 11) done = coverageRun.advance(chunk);

    const bar = $("progress");
    bar.firstElementChild.style.width = (coverageRun.progress * 100).toFixed(0) + "%";
    App.ui.setCoverageBusy(!done, coverageRun.progress);
    $("cityTable").classList.toggle("stale", !done);

    if (done) {
      const coverage = coverageRun.result();
      coverageRun = null;
      bar.hidden = true;
      result = App.model.solve(state, { coverage });
      App.globe.setCoverage(coverage);
      App.ui.renderRequirements(result);
      App.ui.renderBestNote(App.session.best(), result.metrics.satCount);
      App.ui.renderOrbitReadout(result);
      App.ui.renderCities(result);
      renderTimeline();
      if ($("detFormulas").open) App.ui.renderFormulas(result);
      if (!playing) drawGlobe();
      study?.onCalculated(result);
      syncActions();
    }
  }

  function onOrbitChange(key) {
    if (key === "planes") App.ui.updatePhasingLimit();
    recompute(false);
  }

  function onLinkChange() { recompute(false); }

  /* ================= Анимация ================= */

  let lastDrawMs = 0, lastDrawAt = 0, displayedTime = 0;

  function drawGlobe() {
    const t0 = performance.now();
    App.globe.draw(sats, geomState || state, simTime, state.minElevationDeg);
    lastDrawMs = performance.now() - t0;
    lastDrawAt = t0;
    displayedTime = simTime;
    if (currentView === "Summary") App.ui.moveTimelineMarker(displayedTime);
    const minutes = Math.floor(displayedTime / 60);
    $("clock").textContent = "T+" + String(Math.floor(minutes / 60)).padStart(2, "0") +
                             ":" + String(minutes % 60).padStart(2, "0");
  }

  /*
   * Кадр стоит тем дороже, чем больше аппаратов: полторы тысячи зон видимости
   * рисуются десятки миллисекунд. Чтобы страница оставалась отзывчивой, следующий
   * кадр откладывается примерно на столько же, сколько занял предыдущий.
   */
  function shouldDraw(ts) {
    // Глобус стоит в своей колонке и виден при любой вкладке: рисуем всегда.
    if (!playing && !coverageRun) return false;
    return ts - lastDrawAt >= Math.min(400, lastDrawMs * 1.5);
  }

  function frame(ts) {
    if (lastFrame !== null && playing) simTime += ((ts - lastFrame) / 1000) * speed;
    // Время анимации непрерывно: сутки не возвращают Землю и спутники в t=0.
    // Таблица покрытия при этом относится к фиксированному окну первых 24 часов.
    lastFrame = ts;
    advanceCoverage();
    if (shouldDraw(ts)) drawGlobe();
    requestAnimationFrame(frame);
  }

  /* ================= Вкладки ================= */

  const VIEWS = ["Experiment", "Summary", "Link", "Sweep", "Check", "Log", "Help"];

  function showView(name) {
    currentView = name;
    VIEWS.forEach(v => {
      const selected = v === name;
      const tab = $("tab" + v);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      $("view" + v).hidden = !selected;
    });
    if (name === "Link") App.chart.drawMargin("#chart", state);
    if (name === "Summary") renderTimeline();
    if (name === "Sweep" && lastSweep) App.chart.drawSweep("#sweepChart", lastSweep, state[lastSweep.key]);
  }

  function setupTabs() {
    VIEWS.forEach((v, i) => {
      const tab = $("tab" + v);
      tab.addEventListener("click", () => showView(v));
      tab.addEventListener("keydown", e => {
        const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!delta) return;
        e.preventDefault();
        // Стрелки перескакивают вкладки, скрытые вне режима эксперта.
        const shown = VIEWS.filter(v => $("tab" + v).offsetParent !== null);
        const at = shown.indexOf(v);
        const next = shown[(at + delta + shown.length) % shown.length];
        showView(next);
        $("tab" + next).focus();
      });
    });
  }

  /* ================= Связь по времени ================= */

  /*
   * Линейка суток по городам и отчёт о перерывах выбранного города. По умолчанию
   * выбран город с самым долгим перерывом: показываем сразу самое проблемное место.
   */
  function renderTimeline() {
    if (!result || !result.cities) return;
    const cities = result.cities;
    let index = cities.findIndex(c => c.name === selectedCityName);
    if (index < 0) {
      index = 0;
      cities.forEach((c, i) => { if (c.maxGapMin > cities[index].maxGapMin) index = i; });
    }
    App.ui.renderTimeline(result, index, {
      select: i => { selectedCityName = cities[i].name; renderTimeline(); },
      goto: minutes => {
        simTime = minutes * 60;
        setPlaying(false);
        drawGlobe();
        App.ui.toast("Глобус остановлен на начале перерыва: " + cities[index].name);
      }
    });
    App.ui.moveTimelineMarker(displayedTime);
  }

  /* ================= Панель под глобусом ================= */

  function setupGlobeBar() {
    $("coordinateFrame").addEventListener("change", () => {
      App.globe.setFrame($("coordinateFrame").value);
      $("frameNote").textContent = App.globe.getFrame() === "eci"
        ? "Вид из неподвижной системы модели: Земля вращается под орбитами. Линии — проекции плоскостей на сферу."
        : "Вид, связанный с Землёй: материки неподвижны, орбитальные плоскости смещаются. Расчёт покрытия тот же.";
      drawGlobe();
    });
    const play = $("play");
    setPlaying = on => {
      playing = on;
      play.textContent = on ? "Пауза" : "Пуск";
      play.setAttribute("aria-pressed", String(on));
    };
    play.addEventListener("click", () => {
      if (playing) simTime = displayedTime;
      lastFrame = null;
      setPlaying(!playing);
    });

    // Подписи в физических единицах: «×300» ничего не говорит, «5 мин/с» говорит.
    function setSpeed(raw) {
      const value = Number(raw);
      if (!Number.isFinite(value) || String(raw).trim() === "") return;
      speed = Math.max(1, Math.min(600, Math.round(value)));
      lastFrame = null;
      $("timeSpeed").value = $("timeSpeedNumber").value = speed;
      $("timeSpeedLabel").textContent = speed === 1 ? "Реальное время" : speed < 60
        ? speed + " с/с" : App.fmt.num(speed / 60, speed % 60 ? 1 : 0) + " мин/с";
      $("timeSpeed").style.setProperty("--p", ((speed - 1) / 599 * 100) + "%");
    }
    $("timeSpeed").addEventListener("input", () => setSpeed($("timeSpeed").value));
    $("timeSpeedNumber").addEventListener("change", () => setSpeed($("timeSpeedNumber").value));
    $("timeSpeedNumber").addEventListener("keydown", e => { if (e.key === "Enter") setSpeed(e.target.value); });
    setSpeed(60);

    const layer = (id, key) => {
      const box = $(id);
      box.checked = App.globe.layers[key];
      box.addEventListener("change", () => { App.globe.layers[key] = box.checked; drawGlobe(); });
    };
    layer("layFoot", "footprints");
    layer("layGrid", "availability");
    layer("layTrack", "tracks");

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
  }

  /* ================= Модель ================= */

  function setupModelOptions() {
    const j2 = $("optJ2");
    j2.checked = state.useJ2;
    j2.addEventListener("change", () => { state.useJ2 = j2.checked; recompute(true); });

    const w = App.coverage.windowByKey(state.window);
    $("windowNote").textContent =
      "Окно моделирования — " + (w.durationS / 3600) + " ч с шагом " + w.stepS + " с: " +
      "расчёт за первые сутки модели. Более короткое окно может занижать перерывы. " +
      "Насколько ответ зависит от шага и сетки, " +
      "показывает проверка сходимости.";
  }

  /* ================= Режим эксперта ================= */

  /*
   * Студент видит только то, что нужно на занятии. Режим эксперта возвращает всё:
   * параметры линии, учёт J₂, прогнозы, строку вычислений, проверку модели, выгрузку.
   * Включается кнопкой внизу левой колонки или адресом с ?expert. Состояние держится
   * в адресе, а не в хранилище браузера: компьютер аудитории не останется в режиме
   * эксперта для следующего студента.
   */
  function setExpert(on) {
    document.body.classList.toggle("expert", on);
    const button = $("modeToggle");
    button.setAttribute("aria-pressed", String(on));
    button.textContent = on ? "Выключить режим эксперта" : "Режим эксперта";
    try {
      const url = new URL(location.href);
      if (on) url.searchParams.set("expert", "1"); else url.searchParams.delete("expert");
      history.replaceState(null, "", url.toString());
    } catch (e) { /* на file:// браузер может запретить replaceState — не беда */ }
    if (!on && currentView === "Check") showView("Summary");
    App.chart.drawMargin("#chart", state);
  }

  function setupMode() {
    let on = false;
    try { on = new URLSearchParams(location.search).has("expert"); } catch (e) { on = false; }
    $("modeToggle").addEventListener("click", () => setExpert(!document.body.classList.contains("expert")));
    setExpert(on);
  }

  /* ================= Действия в шапке ================= */

  function setupActions() {
    $("actLink").addEventListener("click", () => {
      const link = App.session.currentLink(state);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link)
          .then(() => App.ui.toast("Ссылка на расчёт скопирована"))
          .catch(() => App.ui.toast("Ссылка в адресной строке: скопируйте её оттуда"));
      } else {
        App.ui.toast("Ссылка в адресной строке: скопируйте её оттуда");
      }
    });

    $("actExport").addEventListener("click", () => {
      if (!ready() || study?.active()) return;
      App.session.download("результаты-группировки.csv", App.resultsCsv.stringify(App.session.all(), result));
      App.ui.toast("Сохранены текущее решение и журнал с экспериментами");
    });
    $("actImport").addEventListener("click", () => { if (!study?.active() && !importBusy) $("resultsFile").click(); });
    $("resultsFile").addEventListener("change", importResults);

    $("actReset").addEventListener("click", () => {
      Object.assign(state, App.DEFAULT_STATE);
      App.ui.syncControls();
      App.ui.updatePhasingLimit();
      $("optJ2").checked = state.useJ2;
      recompute(true);
    });
  }

  /* ================= Развёртка ================= */

  function setupSweep() {
    App.ui.buildSweepSelectors();
    const param = $("sweepParam"), metric = $("sweepMetric");
    const from = $("sweepFrom"), to = $("sweepTo"), count = $("sweepCount");

    /** Диапазон по умолчанию — вокруг текущего значения, но внутри пределов ползунка. */
    function suggestRange() {
      const ctrl = App.sweep.controlFor(param.value);
      if (!ctrl) return;
      from.value = ctrl.min;
      to.value = ctrl.max;
      from.step = to.step = ctrl.step;
      from.min = to.min = ctrl.min;
      from.max = to.max = ctrl.max;
    }
    param.addEventListener("change", suggestRange);
    suggestRange();

    $("sweepRun").addEventListener("click", () => {
      if (importBusy || study?.active()) return;
      const plan = { key: param.value, metric: metric.value,
                     from: Number(from.value), to: Number(to.value),
                     count: Math.max(3, Math.min(40, Number(count.value) || 15)) };
      if (!(plan.to > plan.from)) { App.ui.toast("Верхняя граница должна быть больше нижней"); return; }

      const run = App.sweep.createRun(state, plan);
      const caption = $("sweepCaption");
      $("sweepRun").disabled = true;

      (function drive() {
        const t0 = performance.now();
        let done = false;
        while (!done && performance.now() - t0 < 24) done = run.advance(1);
        caption.textContent = "Считаю: " + Math.round(run.progress * 100) + " %";
        if (!done) { requestAnimationFrame(drive); return; }

        lastSweep = run.result();
        $("sweepRun").disabled = false;
        $("sweepCsv").disabled = false;
        const ctrl = lastSweep.control;
        caption.textContent = lastSweep.metric.label + " в зависимости от того, как меняется «" +
          (ctrl ? ctrl.label.toLowerCase() : lastSweep.key) + "»";
        App.chart.drawSweep("#sweepChart", lastSweep, state[lastSweep.key]);
        App.ui.renderSweepTable(lastSweep);
      })();
    });

    $("sweepCsv").addEventListener("click", () => {
      if (!lastSweep) return;
      App.session.download("зависимость-" + lastSweep.key + ".csv", App.sweep.toCsv(lastSweep));
      App.ui.toast("Таблица сохранена");
    });
  }

  /* ================= Строка вычислений ================= */

  /*
   * Величины берутся из последнего расчёта, поэтому строка всегда считает
   * по тем же числам, что показаны на экране. После каждого пересчёта таблица
   * пересобирается и выражение в строке пересчитывается само.
   */
  let benchTable = null;

  function refreshBench() {
    if (!result) return;
    benchTable = App.workbench.build(result);
    if ($("benchVars").hidden === false) {
      App.ui.renderBenchVars(benchTable, insertVariable);
    }
    App.ui.renderBenchResult($("benchInput").value, benchTable);
  }

  /** Вставляет имя величины в строку на место курсора. */
  function insertVariable(name) {
    const input = $("benchInput");
    const at = input.selectionStart === null ? input.value.length : input.selectionStart;
    const end = input.selectionEnd === null ? at : input.selectionEnd;
    input.value = input.value.slice(0, at) + name + input.value.slice(end);
    input.focus();
    input.setSelectionRange(at + name.length, at + name.length);
    App.ui.renderBenchResult(input.value, benchTable);
  }

  function saveBenchLine() {
    const source = $("benchInput").value.trim();
    if (!source || !benchTable) return;
    const res = App.expr.evaluate(source, benchTable.vars);
    if (!res.ok) { App.ui.toast("Строка не посчиталась: " + (res.error || "пустое выражение")); return; }
    const known = App.workbench.recognize(res.value, benchTable);
    App.session.addBenchLine({ source, value: res.value, known: known ? known.name : null });
    App.ui.renderBenchLog(App.session.allBenchLines(), { reuse: reuseBenchLine });
    $("benchInput").select();
  }

  function reuseBenchLine(index) {
    const entry = App.session.allBenchLines()[index];
    if (!entry) return;
    $("benchInput").value = entry.source;
    $("benchInput").focus();
    App.ui.renderBenchResult(entry.source, benchTable);
  }

  function setupBench() {
    App.session.loadBench();
    App.ui.renderBenchLog(App.session.allBenchLines(), { reuse: reuseBenchLine });

    const input = $("benchInput");
    input.addEventListener("input", () => App.ui.renderBenchResult(input.value, benchTable));
    input.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); saveBenchLine(); }
    });
    $("benchSave").addEventListener("click", saveBenchLine);

    const toggle = $("benchVarsToggle");
    toggle.addEventListener("click", () => {
      const box = $("benchVars");
      const open = box.hidden;
      box.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "Свернуть величины" : "Какие есть величины";
      if (open && benchTable) App.ui.renderBenchVars(benchTable, insertVariable);
    });
  }

  /* ================= Прогнозы ================= */

  function renderCheckpoints() {
    App.ui.renderCheckpoints(App.session.allAnswers(), { answer: answerCheckpoint });
  }

  function answerCheckpoint(id) {
    const input = $("cp_" + id);
    if (!input) return;
    const raw = input.value.replace(/[\s\u00A0\u202F]/g, "").replace("\u2212", "-").replace(",", ".");
    const value = Number(raw);
    if (!raw || !isFinite(value)) { App.ui.toast("Введите число — хотя бы примерное"); return; }
    App.session.saveAnswer(id, value);
    renderCheckpoints();
  }

  function setupCheckpoints() {
    App.session.loadAnswers();
    renderCheckpoints();

    $("checkCsv").addEventListener("click", () => {
      if (!Object.keys(App.session.allAnswers()).length) { App.ui.toast("Пока нет ни одного ответа"); return; }
      App.session.download("прогнозы.csv", App.session.answersToCsv());
      App.ui.toast("Прогнозы сохранены");
    });

    $("checkReset").addEventListener("click", () => {
      if (!Object.keys(App.session.allAnswers()).length) return;
      if (!confirm("Стереть все ответы и начать заново?")) return;
      App.session.clearAnswers();
      renderCheckpoints();
    });
  }

  /* ================= Журнал ================= */

  function renderJournal() {
    App.ui.renderJournal(App.session.all(), { restore: restoreEntry });
    study?.renderComparison();
    syncActions();
    if (result) App.ui.renderBestNote(App.session.best(), result.metrics.satCount);
  }

  function restoreEntry(index) {
    if (importBusy || study?.active()) return;
    const entry = App.session.all()[index];
    if (!entry) return;
    Object.assign(state, entry.state);
    App.ui.syncControls();
    App.ui.updatePhasingLimit();
    $("optJ2").checked = state.useJ2;
    recompute(true);
    showView("Summary");
    App.ui.toast("Параметры попытки загружены в пределах воркшопа");
  }

  function setupJournal() {
    App.session.load();
    renderJournal();

    $("logAdd").addEventListener("click", () => {
      if (importBusy || study?.active()) return;
      // Пока идёт пересчёт, в result лежит покрытие прежней группировки:
      // такая запись ушла бы в журнал с чужими числами.
      if (coverageRun || recomputeTimer) { App.ui.toast("Идёт расчёт покрытия, подождите пару секунд"); return; }
      if (!result || !result.coverage) { App.ui.toast("Покрытие ещё не посчитано"); return; }
      App.session.add(result, $("logNote").value);
      $("logNote").value = "";
      renderJournal();
      App.ui.toast("Попытка записана");
    });

    $("logCsv").addEventListener("click", () => {
      if (importBusy || study?.active()) return;
      if (!App.session.all().length) { App.ui.toast("Журнал пуст"); return; }
      App.session.download("журнал-группировки.csv", App.session.journalToCsv());
      App.ui.toast("Журнал сохранён");
    });

    $("logClear").addEventListener("click", () => {
      if (importBusy || study?.active()) return;
      if (!App.session.all().length) return;
      if (!confirm("Удалить все записи журнала? Это нельзя отменить.")) return;
      App.session.clear();
      renderJournal();
    });
  }

function setupStudy() {
  study=App.studyUI.setup({ready,result:()=>result,entries:()=>App.session.all(),lock:()=>syncActions(),apply:applyState,
    save:(calculated,reflection,experiment)=>{App.session.add(calculated,reflection,experiment);renderJournal();}});
  study.renderComparison();
}

async function calculateImported(saved) {
  const sats=App.orbit.buildWalker(saved.planes,saved.satsPerPlane,saved.phasing,saved.pattern);
  const run=App.coverage.createRun(sats,App.model.coverageState(saved),{windowKey:saved.window});
  const chunk=Math.max(8,Math.round(30000/Math.max(1,sats.length)));let done=false;
  while(!done){await new Promise(resolve=>requestAnimationFrame(resolve));const start=performance.now();while(!done&&performance.now()-start<11)done=run.advance(chunk);}
  return App.model.solve(saved,{coverage:run.result()});
}

async function importResults() {
  const input=$("resultsFile"),file=input.files?.[0];if(!file||importBusy||study?.active())return;
  importBusy=true;syncActions();showView("Log");const status=$("importStatus");let suspended=false,applied=false;
  try{
    if(file.size>2*1024*1024)throw new Error("Файл слишком большой: допустимо до 2 МБ.");
    status.textContent="Проверяю файл…";const entries=App.resultsCsv.parse(await file.text());
    const current=entries.find(e=>e.current),regular=entries.filter(e=>!e.current),selected=regular.length?regular:[current];
    const existing=new Set(App.session.all().map(e=>e.id));
    if(App.session.all().length+selected.filter(e=>!existing.has(e.id)).length>100)throw new Error("В журнале может быть до 100 решений. Сначала скачайте текущий журнал и освободите место.");
    clearTimeout(recomputeTimer);recomputeTimer=null;coverageRun=null;suspended=true;
    const computed=[];
    for(let i=0;i<selected.length;i++){
      const entry=selected[i];status.textContent=`Пересчитываю решение ${i+1} из ${selected.length}…`;
      const calculated=await calculateImported(entry.state);let experiment=entry.experiment;
      if(experiment)experiment={...experiment,before:App.experiments.snapshot(await calculateImported(experiment.before.state))};
      computed.push({...App.experiments.snapshot(calculated),id:entry.id,at:entry.at,note:entry.note,experiment,link:App.session.encode(entry.state)});
    }
    const added=App.session.merge(computed);renderJournal();applyState(current?.state||selected[0].state);applied=true;
    status.textContent=`Загрузка завершена. Добавлено решений: ${added}. Повторные записи пропущены. Результаты пересчитаны по параметрам из файла.`;
    App.ui.toast("Результаты загружены");
  }catch(error){status.textContent="Не удалось загрузить CSV. "+error.message;}
  finally{importBusy=false;input.value="";if(suspended&&!applied)recompute(true);syncActions();}
}

  /* ================= Проверка модели ================= */

  function setupSelftest() {
    $("runSelftest").addEventListener("click", () => {
      $("runSelftest").disabled = true;
      $("selftestResult").innerHTML = "<p class='st-summary'>Считаю…</p>";
      setTimeout(() => {
        App.ui.renderSelftest(App.selftest.run());
        $("runSelftest").disabled = false;
      }, 20);
    });

    /*
     * Проверка сходимости тяжёлая: четыре полных расчёта покрытия, один из них
     * на вчетверо более густой сетке. Поэтому она идёт порциями, как и всё остальное.
     */
    $("runConvergence").addEventListener("click", () => {
      if (convergenceRun) return;
      const button = $("runConvergence");
      button.disabled = true;
      convergenceRun = App.selftest.convergenceRun(state);

      (function drive() {
        const t0 = performance.now();
        let done = false;
        while (!done && performance.now() - t0 < 20) done = convergenceRun.advance(40);
        App.ui.renderConvergenceProgress(convergenceRun.progress);
        if (!done) { requestAnimationFrame(drive); return; }
        App.ui.renderConvergence(convergenceRun.result());
        convergenceRun = null;
        button.disabled = false;
      })();
    });

    // при первом раскрытии раздела проверка запускается сама
    $("detSelftest").addEventListener("toggle", function () {
      if (this.open && !$("selftestResult").innerHTML) $("runSelftest").click();
    });
    $("detFormulas").addEventListener("toggle", function () {
      if (this.open && result) App.ui.renderFormulas(result);
    });
  }

  /* ================= Запуск ================= */

  function init() {
    Object.assign(state, App.session.decode(location.hash));

    App.ui.buildControls("controlsOrbit", App.CONTROLS_ORBIT, onOrbitChange);
    App.ui.buildControls("controlsLink", App.CONTROLS_LINK, onLinkChange);
    App.ui.updatePhasingLimit();
    App.ui.buildPresets("presets", preset => {
      Object.assign(state, preset.values);
      App.ui.syncControls();
      App.ui.updatePhasingLimit();
      recompute(true);
    });
    App.ui.renderScale();
    App.ui.renderCities(null);

    setupTabs();
    setupGlobeBar();
    setupModelOptions();
    setupActions();
    setupSweep();
    setupBench();
    setupCheckpoints();
    setupJournal();
    setupStudy();
    setupSelftest();
    setupMode();

    App.globe.init($("globe"), () => { if (!playing) drawGlobe(); });
    // Колонка глобуса меняет размер не только с окном: следим за ней самой.
    if (window.ResizeObserver) {
      new ResizeObserver(() => { if (App.globe.resize()) drawGlobe(); })
        .observe(document.querySelector(".globe-wrap"));
    }

    window.addEventListener("resize", () => {
      if (App.globe.resize()) drawGlobe();
      if (currentView === "Summary") renderTimeline();
      App.chart.drawMargin("#chart", state);
      if (lastSweep) App.chart.drawSweep("#sweepChart", lastSweep, state[lastSweep.key]);
    });

    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const onTheme = () => {
      App.globe.readColors();
      drawGlobe();
      App.chart.drawMargin("#chart", state);
      if (lastSweep) App.chart.drawSweep("#sweepChart", lastSweep, state[lastSweep.key]);
    };
    if (dark.addEventListener) dark.addEventListener("change", onTheme);

    recompute(true);
    drawGlobe();
    requestAnimationFrame(frame);
  }

  init();
})();
