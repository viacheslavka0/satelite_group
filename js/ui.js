/*
 * ui.js
 * Построение и обновление интерфейса. Расчётов здесь нет: всё приходит готовым
 * из App.model.solve. Если число выглядит странно, искать его надо в orbit.js,
 * coverage.js или link-budget.js, а не здесь.
 */
"use strict";

(function () {
  const f = App.fmt;
  const $ = id => document.getElementById(id);
  const controls = {};

  /** Экранирование: в журнал попадает текст, который написал пользователь. */
  function esc(text) {
    return String(text).replace(/[&<>"']/g, ch =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  const digitsFor = def => def.displayDigits ?? Math.max(0, Math.ceil(-Math.log10(def.step)));

  /**
   * Значение в пределах ползунка и на его шаге. Без этого в поле «плоскостей» можно
   * было набрать 6,5: на экране «7», а в расчёте 6,5 плоскости — уже не схема Уокера.
   */
  function snapToControl(def, value) {
    const clamped = Math.min(def.max, Math.max(def.min, value));
    const steps = Math.round((clamped - def.min) / def.step);
    return Number((def.min + steps * def.step).toFixed(6));
  }

  /* ================= Органы управления ================= */

  /*
   * Органы управления делятся по назначению (поле level в config.js):
   * без level — на виду всегда; "more" — в свёрнутом блоке «Дополнительно» в конце;
   * "expert" — только в режиме эксперта (класс expert-only, правило в styles.css).
   */
  function buildControls(hostId, definitions, onChange) {
    const host = $(hostId);
    host.innerHTML = "";
    let more = null;
    definitions.forEach(def => {
      const wrap = document.createElement("div");
      wrap.className = "ctrl" + (def.level === "expert" ? " expert-only" : "");
      if (def.type === "segmented") buildSegmentedControl(wrap, def, onChange);
      else buildRange(wrap, def, onChange);
      if (def.level === "more") {
        if (!more) {
          more = document.createElement("details");
          more.className = "more";
          more.innerHTML = "<summary>Дополнительно</summary>";
        }
        more.appendChild(wrap);
      } else {
        host.appendChild(wrap);
      }
    });
    if (more) host.appendChild(more);
  }

  /**
   * Параметры линии, которые студент не двигает, — одной строкой со значениями.
   * Берутся из текущего состояния: если эксперт их поменял, здесь видно новые числа.
   */
  function renderLinkFacts(state) {
    const host = $("linkFacts");
    if (!host) return;
    const facts = App.CONTROLS_LINK.filter(c => c.level === "expert").map(c => {
      const v = state[c.key];
      return `<li><span>${c.label}</span><b>${f.num(v, c.step < 1 ? 1 : 0)}\u2009${c.unit}</b></li>`;
    }).join("");
    host.innerHTML = `<p>Параметры линии и расчёт апертуры:</p><ul>${facts}` +
      `<li><span>Мощность в ваттах</span><b>${f.num(App.link.wattsFromDbm(state.termTxDbm), 3)} Вт</b></li>` +
      `<li><span>Усиление по эффективной апертуре</span><b>${f.num(App.link.antennaGainDbi(state), 2)} дБи</b></li></ul>` +
      `<p>Эффективная площадь не равна геометрической. Потери плоской антенны — геометрическая модель, без реальной диаграммы ФАР.</p>`;
  }

  /**
   * Ползунок и поле ввода рядом. Поле нужно, чтобы можно было поставить точное
   * значение и повторить чужой расчёт, а не подбирать его мышью.
   */
  function buildRange(wrap, def, onChange) {
    const id = "in_" + def.key;
    wrap.innerHTML =
      `<div class="ctrl-row">
         <label for="${id}">${def.label}</label>
         <span class="ctrl-value">
           <input type="text" inputmode="decimal" id="num_${def.key}"
                  aria-label="${def.label}, точное значение" />
           <span class="ctrl-unit">${def.unit || ""}</span>
         </span>
       </div>
       <input type="range" id="${id}" min="${def.min}" max="${def.max}" step="${def.step}"
              aria-describedby="${def.help ? "help_" + def.key : ""}" />
       ${def.help ? `<small id="help_${def.key}">${def.help}</small>` : ""}`;

    const range = wrap.querySelector('input[type="range"]');
    const number = wrap.querySelector('input[inputmode="decimal"]');

    /* Поле ввода текстовое, а не числовое: так в нём можно показать «2 000» и «53,0»
       по-русски и при этом принять и запятую, и точку от того, кто печатает. */
    const parse = raw => Number(String(raw).replace(/[\s\u00A0\u202F]/g, "")
                                           .replace("\u2212", "-").replace(",", "."));

    const apply = (raw, fromField) => {
      let v = parse(raw);
      if (!isFinite(v)) { syncOne(def.key); return; }
      v = snapToControl(Object.assign({}, def, { max: Number(range.max) }), v);
      App.state[def.key] = v;
      if (fromField) syncOne(def.key); else number.value = f.num(v, digitsFor(def));
      onChange(def.key);
    };

    range.addEventListener("input", () => { apply(range.value, false); paintRange(range); });
    number.addEventListener("change", () => apply(number.value, true));
    number.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); apply(number.value, true); }
    });

    controls[def.key] = { range, number, def };
    syncOne(def.key);
  }

  function buildSegmentedControl(wrap, def, onChange) {
    wrap.innerHTML =
      `<div class="ctrl-row"><label>${def.label}</label></div>
       <div class="seg" role="group" aria-label="${def.label}"></div>
       ${def.help ? `<small>${def.help}</small>` : ""}`;
    const group = wrap.querySelector(".seg");
    def.options.forEach(([value, text]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.dataset.value = value;
      b.addEventListener("click", () => {
        App.state[def.key] = value;
        syncOne(def.key);
        onChange(def.key);
      });
      group.appendChild(b);
    });
    controls[def.key] = { segmented: group, def };
    syncOne(def.key);
  }

  function syncOne(key) {
    const c = controls[key];
    if (!c) return;
    if (c.segmented) {
      c.segmented.querySelectorAll("button").forEach(b =>
        b.setAttribute("aria-pressed", String(b.dataset.value === App.state[key])));
    } else {
      c.range.value = App.state[key];
      c.number.value = f.num(App.state[key], digitsFor(c.def));
      paintRange(c.range);
    }
  }

  function syncControls() { Object.keys(controls).forEach(syncOne); }

  /** Доля пройденного пути ползунка — для заливки дорожки в styles.css. */
  function paintRange(range) {
    const min = Number(range.min), max = Number(range.max), v = Number(range.value);
    const p = max > min ? (v - min) / (max - min) : 0;
    range.style.setProperty("--p", (Math.max(0, Math.min(1, p)) * 100).toFixed(2) + "%");
  }

  /** Фазовый сдвиг F допустим от 0 до P−1: предел зависит от числа плоскостей. */
  function updatePhasingLimit() {
    const c = controls.phasing;
    if (!c) return;
    const maxF = Math.max(0, App.state.planes - 1);
    c.range.max = maxF;
    c.number.max = maxF;
    if (App.state.phasing > maxF) App.state.phasing = maxF;
    syncOne("phasing");
  }

  /* ---------- Сценарии ---------- */

  function buildPresets(hostId, onPick) {
    const host = $(hostId);
    host.innerHTML = "";
    App.PRESETS.forEach(preset => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "preset";
      b.dataset.id = preset.id;
      b.innerHTML = `<span>${preset.name}</span><small>${preset.note}</small>`;
      b.addEventListener("click", () => onPick(preset));
      host.appendChild(b);
    });
  }

  /** Отмечает сценарий, если текущие параметры группировки совпали с ним полностью. */
  function markPreset(state) {
    document.querySelectorAll(".preset").forEach(b => {
      const preset = App.PRESETS.find(p => p.id === b.dataset.id);
      const same = preset && Object.entries(preset.values).every(([k, v]) => state[k] === v);
      b.setAttribute("aria-pressed", String(!!same));
    });
  }

  /** Универсальный переключатель: окно моделирования, скорость времени. */
  function buildSegmentedInto(hostId, options, getValue, onPick) {
    const host = $(hostId);
    host.innerHTML = "";
    options.forEach(([value, text]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.dataset.value = String(value);
      b.addEventListener("click", () => { onPick(value); syncSegmentedInto(hostId, getValue); });
      host.appendChild(b);
    });
    syncSegmentedInto(hostId, getValue);
  }

  function syncSegmentedInto(hostId, getValue) {
    const current = String(getValue());
    $(hostId).querySelectorAll("button").forEach(b =>
      b.setAttribute("aria-pressed", String(b.dataset.value === current)));
  }

  /* ================= Техническое задание ================= */

  function renderRequirements(result) {
    const rows = result.requirements.map(req => {
      const met = req.pass;
      const ratio = req.cmp === "gte"
        ? (req.target ? Math.max(0, Math.min(1, req.value / req.target)) : 1)
        : (req.value > 0 ? Math.max(0, Math.min(1, req.target / req.value)) : 1);
      /* Округление — в сторону невыполнения: 94,96 % при пороге 95 % должно читаться
         как 94,9 %, а не как «95,0 %» рядом с красной отметкой. */
      const k = Math.pow(10, req.digits);
      const toward = req.cmp === "gte" ? Math.floor(req.value * k + 1e-9) / k
                                       : Math.ceil(req.value * k - 1e-9) / k;
      const shown = req.key === "gapP99Min"
        ? f.minutes(req.value, false)
        : f.num(toward, req.digits) + " " + req.unit;

      return `<tr>
        <td class="c-mark"><span class="mark ${met ? "ok" : "bad"}" role="img"
            aria-label="${met ? "выполнено" : "не выполнено"}"></span></td>
        <td class="c-name" title="${esc(req.hint)}">${req.label}</td>
        <td class="c-val ${met ? "hit" : "miss"}">${shown}</td>
        <td class="c-req">${req.cmp === "gte" ? "нужно ≥" : "нужно ≤"} ${f.num(req.target, 0)} ${req.unit}</td>
        <td class="c-bar"><span class="bar ${met ? "" : "bad"}"><i style="width:${(ratio * 100).toFixed(1)}%"></i><u style="left:100%"></u></span></td>
      </tr>`;
    }).join("");

    $("tzTable").innerHTML = rows;

    const passed = App.model.allPassed(result);
    const failed = result.requirements.filter(r => !r.pass).length;
    const verdict = $("tzVerdict");
    verdict.className = "tz-verdict " + (passed ? "ok" : "bad");
    verdict.textContent = passed
      ? "Задание выполнено"
      : "Не выполнено: " + failed + " " + f.plural(failed, ["пункт", "пункта", "пунктов"]);

    $("satCount").textContent = f.num(result.metrics.satCount, 0);
    renderElevationNote(result);
  }

  /**
   * Если линия замыкается выше заявленного угла места, покрытие посчитано
   * по рабочему углу, а не по заявленному. Об этом надо сказать прямо,
   * иначе два числа на соседних вкладках будут противоречить друг другу молча.
   */
  function renderElevationNote(result) {
    const host = $("elevationNote");
    if (!result.geometryLimited) { host.hidden = true; host.textContent = ""; return; }
    host.hidden = false;
    host.textContent = result.workingElevationDeg === null
      ? "Требуемой скорости нет даже в зените: связь не устанавливается нигде, покрытие равно нулю."
      : "Заявлен угол места " + f.num(result.state.minElevationDeg, 0) + "°, но требуемую скорость терминал " +
        "получает только с " + f.num(result.effectiveElevationDeg, 1) + "°. Покрытие посчитано по рабочему углу: " +
        "ниже него спутник виден, но скорости не хватает.";
  }

  /**
   * Пока покрытие пересчитывается, показанные доли относятся к прежней группировке.
   * Об этом надо сказать прямо, иначе студент прочитает устаревшее число как ответ.
   */
  function setCoverageBusy(busy, progress) {
    const table = $("tzTable");
    table.classList.toggle("stale", !!busy);
    if (busy) {
      const verdict = $("tzVerdict");
      verdict.className = "tz-verdict busy";
      verdict.textContent = "Считаю покрытие: " + Math.round((progress || 0) * 100) + " %";
    }
  }

  function renderBestNote(entry, current) {
    const host = $("bestNote");
    if (!entry) { host.textContent = "В журнале пока нет решения, выполняющего ТЗ."; return; }
    const diff = current - entry.metrics.satCount;
    host.textContent = "Лучшее в журнале: " + f.num(entry.metrics.satCount, 0) + " " +
      f.plural(entry.metrics.satCount, f.SAT_FORMS) +
      (diff > 0 ? " — на " + f.num(diff, 0) + " меньше текущего" : "");
  }

  /* ================= Таблицы результатов ================= */

  const group = title => `<tr class="group"><td colspan="2">${title}</td></tr>`;
  const line = (name, value, sub) =>
    `<tr><td>${name}</td><td>${value}</td></tr>` +
    (sub ? `<tr class="sub"><td colspan="2">${sub}</td></tr>` : "");

  function renderOrbitReadout(result) {
    const s = result.state, cov = result.coverage;
    let html = group("Орбита") +
      line("Большая полуось a", f.num(result.semiMajorAxisKm, 1) + " км",
           "Высота считается от среднего радиуса Земли 6371 км. В STK высоту считают от экватора, " +
           "там эта же орбита на высоте " + f.num(result.semiMajorAxisKm - App.CONST.EARTH_EQ_RADIUS_KM, 1) + " км.") +
      line("Период обращения", f.num(result.periodMin, 2) + " мин") +
      line("Витков в сутки", f.num(1440 / result.periodMin, 2)) +
      line("Орбитальная скорость", f.num(result.speedKmS, 3) + " км/с") +
      line("Прецессия восходящего узла", f.signed(result.nodalDegPerDay, 2) + " °/сут",
           s.useJ2 ? null : "Учёт J₂ выключен: в расчёте положений эта величина не применяется.");

    html += group("Зона видимости") +
      line("Заявленный угол места", f.num(s.minElevationDeg, 0) + "°") +
      line("Скорость не ниже требуемой — с угла",
           result.workingElevationDeg === null ? "ни при каком угле"
             : f.num(result.workingElevationDeg, 1) + "°") +
      line("Рабочий угол места", f.num(result.effectiveElevationDeg, 1) + "°",
           "Больший из двух углов выше: по нему считаются зона и покрытие.") +
      line("Угловой радиус рабочей зоны λ", f.num(result.lambdaDeg, 3) + "°",
           result.geometryLimited
             ? "По заявленному углу было бы " + f.num(result.declaredLambdaDeg, 3) + "°."
             : null) +
      line("Радиус по поверхности", f.num(result.metrics.footprintRadiusKm, 0) + " км") +
      line("Наклонная дальность до края", f.num(result.edge.distanceKm, 0) + " км") +
      line("Площадь зоны", f.num(2 * Math.PI * Math.pow(App.CONST.EARTH_RADIUS_KM, 2) *
           (1 - Math.cos(result.lambdaDeg * App.CONST.DEG)) / 1e6, 2) + " млн км²");

    if (cov) {
      html += group(`Покрытие России · окно ${f.num(cov.windowMin / 60, 0)} ч, шаг ${cov.stepS} с`) +
        line("Непрерывная связь", f.num(result.metrics.continuousShare, 2) + " % площади") +
        line("Средняя доступность", f.num(result.metrics.meanAvailability, 2) + " % времени") +
        line("Площадь без связи вообще", f.num(result.metrics.noCoverageShare, 3) + " %",
             result.metrics.noCoverageShare > 0
               ? "Эти области не видят ни одного спутника за всё окно: обычно они лежат выше предельной широты группировки."
               : null) +
        line("Перерыв на 95 % площади", f.minutes(result.metrics.gapP95Min, false)) +
        line("Перерыв на 99 % площади", f.minutes(result.metrics.gapP99Min, false)) +
        line("Максимальный перерыв", f.minutes(result.metrics.maxGapMin, cov.gapOpenAtEnd),
             "Диагностика: определяется одной худшей ячейкой и сильно зависит от густоты сетки. " +
             (cov.gapOpenAtEnd ? "К концу окна этот перерыв не закончился." : "")) +
        line("Худшая точка", f.latLon(cov.worstPoint)) +
        line("Расчётная сетка",
             f.num(cov.gridPoints, 0) + " точек, " + f.num(cov.latStep, 2) + "° × " + f.num(cov.lonStep, 2) + "°");
    }
    $("readoutOrbit").innerHTML = html;
  }

  function renderLinkReadout(result) {
    const s = result.state, e = result.edge, z = result.zenith;
    const working = result.workingElevationDeg;
    let html = group("Скорость терминала") +
      line("В зените", f.num(z.rateMbps, 0) + " Мбит/с") +
      line("На краю зоны, " + f.num(s.minElevationDeg, 0) + "°", f.num(e.rateMbps, 0) + " Мбит/с",
           "Предел Шеннона в полосе " + f.num(s.bandwidthMHz, 0) + " МГц: верхняя граница, реальная скорость ниже.") +
      line("Требуется по ТЗ", f.num(App.SERVICE.edgeRateMbps, 0) + " Мбит/с") +
      line("Скорость не ниже требуемой — с угла",
           working === null ? "ни при каком угле" : f.num(working, 1) + "°",
           working === null ? null
             : working > s.minElevationDeg
               ? "Выше заданной границы зоны: у края зоны скорости не хватает."
               : "Ниже заданной границы зоны: скорости хватает во всей зоне.");

    html += group("Линия на краю зоны") +
      line("ЭИИМ терминала", f.num(e.eirpDbm, 1) + " дБм") +
      line("Отношение C/N₀", f.num(e.cn0DbHz, 1) + " дБ·Гц") +
      line("Добротность G/T спутника", f.signed(result.gOverTDbK, 1) + " дБ/К");

    html += group("Динамика пролёта") +
      line("Задержка в одну сторону", f.num(result.delayMsOneWay, 2) + " мс") +
      line("Задержка туда и обратно", f.num(2 * result.delayMsOneWay, 2) + " мс") +
      line("Доплеровский сдвиг у края зоны", "±" + f.num(result.dopplerKHzEdge, 0) + " кГц") +
      line("Доля периода в зоне видимости",
           f.num(2 * result.lambdaDeg / 360 * 100, 2) + " %",
           "Грубая оценка: доля витка, проходящая над зоной радиуса λ.");

    $("readoutLink").innerHTML = html;
  }

  function renderBudget(result) {
    const z = result.zenith, e = result.edge, s = result.state;
    const cls = v => (v >= 0 ? "pos" : "neg");
    const row = (name, a, b, extra) =>
      `<tr${extra || ""}><td>${name}</td><td>${a}</td><td>${b}</td></tr>`;
    /* Статья вычитается из бюджета: ноль остаётся нулём, а не «минус ноль». */
    const loss = (v, d) => (Math.abs(v) < 0.5 * Math.pow(10, -d) ? f.num(0, d) : "−" + f.num(v, d));
    const kDb = App.CONST.BOLTZMANN_DBW_K_HZ;
    const bwDb = 10 * Math.log10(s.bandwidthMHz * 1e6);

    $("budget").innerHTML =
      `<thead><tr><th>Статья бюджета</th>
         <th>спутник в зените</th>
         <th>край зоны, ${f.num(s.minElevationDeg, 0)}°</th></tr></thead><tbody>` +
      row("Мощность передатчика терминала", f.num(s.termTxDbm, 1) + " дБм", f.num(s.termTxDbm, 1) + " дБм") +
      row("Усиление антенны терминала", f.signed(App.link.antennaGainDbi(s), 1) + " дБи", f.signed(App.link.antennaGainDbi(s), 1) + " дБи") +
      row("Потери на отклонение луча", loss(z.scanLossDb, 2) + " дБ", loss(e.scanLossDb, 2) + " дБ") +
      row("Наклонная дальность", f.num(z.distanceKm, 0) + " км", f.num(e.distanceKm, 0) + " км") +
      row("Потери в свободном пространстве", loss(z.pathLossDb, 2) + " дБ", loss(e.pathLossDb, 2) + " дБ") +
      row("Атмосфера и дождь", loss(z.atmLossDb, 2) + " дБ", loss(e.atmLossDb, 2) + " дБ") +
      row("Добротность G/T спутника", f.signed(s.satGOverTDbK, 1) + " дБ/К", f.signed(s.satGOverTDbK, 1) + " дБ/К") +
      row("Постоянная Больцмана, −10·lg k", f.signed(-kDb, 2) + " дБ", f.signed(-kDb, 2) + " дБ") +
      row("Отношение C/N₀", f.num(z.cn0DbHz, 2) + " дБ·Гц", f.num(e.cn0DbHz, 2) + " дБ·Гц") +
      row("Полоса, 10·lg B", loss(bwDb, 2) + " дБ", loss(bwDb, 2) + " дБ") +
      row("Отношение сигнал/шум", f.num(z.snrDb, 2) + " дБ", f.num(e.snrDb, 2) + " дБ") +
      row("Нужно для " + f.num(App.SERVICE.edgeRateMbps, 0) + " Мбит/с",
          f.num(z.requiredSnrDb, 2) + " дБ", f.num(e.requiredSnrDb, 2) + " дБ") +
      `<tr class="total"><td>Запас по ОСШ</td>
         <td class="${cls(z.marginDb)}">${f.signed(z.marginDb, 2)} дБ</td>
         <td class="${cls(e.marginDb)}">${f.signed(e.marginDb, 2)} дБ</td></tr>` +
      `<tr class="total"><td>Скорость, предел Шеннона</td>
         <td class="${cls(z.marginDb)}">${f.num(z.rateMbps, 0)} Мбит/с</td>
         <td class="${cls(e.marginDb)}">${f.num(e.rateMbps, 0)} Мбит/с</td></tr></tbody>`;
  }

  /* ================= Опорные пункты ================= */

  /** Таблица городов под глобусом: доля времени со связью и самый долгий перерыв. */
  function renderCities(result) {
    const host = $("cityTable"), summary = $("citySummary");
    const cities = result && result.cities;
    if (!cities) {
      host.innerHTML = "";
      summary.textContent = "Считаю связь в городах…";
      return;
    }
    const steady = cities.filter(c => c.continuous).length;
    summary.textContent = `Без перерывов: ${steady} из ${cities.length}.`;
    const status = c => c.continuous ? ["ok", "без перерывов"]
      : c.availability === 0 ? ["bad", "связи нет"] : ["warn", "с перерывами"];
    host.innerHTML = `<thead><tr><th>Терминал</th><th class="n lat">Широта</th><th class="n">Связь, %</th>
        <th class="n">Перерыв, макс.</th><th>Итог</th></tr></thead><tbody>` +
      cities.map(c => {
        const [cls, text] = status(c);
        return `<tr><td>${c.name}</td><td class="n lat">${f.num(c.lat, 1)}°</td>
          <td class="n">${f.num(Math.floor(c.availability * 1000) / 10, 1)}</td>
          <td class="n">${c.continuous ? "—" : f.minutes(c.maxGapMin, false)}</td>
          <td class="city-${cls}">${text}</td></tr>`;
      }).join("") + "</tbody>";
  }

  /* ================= Связь по времени (Access) ================= */

  const hhmm = minutes => {
    const m = Math.round(minutes) % 1440;
    return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  };
  const DAY_MIN = 1440;
  const GAP_MIN_PX = 2;      // короткий перерыв на суточной шкале уже пикселя: рисуем не тоньше этого

  /**
   * Линейка суток для всех городов: полоса — связь есть, красная черта — перерыв.
   * То же, что в STK называется Access: интервалы, когда терминал видит хотя бы один
   * спутник выше рабочего угла места. Строка кликабельна: выбирает город для списка ниже.
   */
  function renderTimeline(result, selected, handlers) {
    const host = $("timeline");
    const cities = result && result.cities;
    if (!cities || !cities[0] || !cities[0].access) { host.innerHTML = ""; $("accessDetail").innerHTML = ""; return; }

    const W = Math.max(300, Math.round(host.getBoundingClientRect().width) || 420);
    const labelW = Math.min(150, Math.round(W * 0.3)), right = 8, top = 6, rowH = 17, axisH = 22;
    const H = top + cities.length * rowH + axisH;
    const x = minutes => labelW + ((W - labelW - right) * minutes) / DAY_MIN;

    let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img"
                 aria-label="Связь в каждом городе по времени суток">`;
    cities.forEach((c, i) => {
      const y = top + i * rowH;
      const isSel = i === selected;
      svg += `<g class="tl-row${isSel ? " sel" : ""}" data-i="${i}">` +
        `<rect class="tl-hit" x="0" y="${y}" width="${W}" height="${rowH}"></rect>` +
        `<text class="tl-name" x="${labelW - 8}" y="${y + rowH / 2 + 4}" text-anchor="end">${esc(c.short || c.name)}</text>` +
        `<rect class="tl-track" x="${x(0)}" y="${y + 4}" width="${x(DAY_MIN) - x(0)}" height="${rowH - 8}"></rect>`;
      for (const [from, to] of c.access) {
        svg += `<rect class="tl-on" x="${x(from)}" y="${y + 4}" width="${Math.max(0.5, x(to) - x(from))}" height="${rowH - 8}"></rect>`;
      }
      for (const [from, to] of c.gaps) {
        const w = Math.max(GAP_MIN_PX, x(to) - x(from));
        svg += `<rect class="tl-off" x="${Math.min(x(from), x(DAY_MIN) - w)}" y="${y + 3}" width="${w}" height="${rowH - 6}"></rect>`;
      }
      svg += `</g>`;
    });
    const axisY = top + cities.length * rowH + 4;
    for (let h = 0; h <= 24; h += 6) {
      svg += `<line class="tl-tick" x1="${x(h * 60)}" x2="${x(h * 60)}" y1="${top}" y2="${axisY}"></line>` +
             `<text class="tl-axis" x="${x(h * 60)}" y="${axisY + 13}" text-anchor="${h === 0 ? "start" : h === 24 ? "end" : "middle"}">${h} ч</text>`;
    }
    svg += `<line class="tl-now" id="tlNow" x1="${x(0)}" x2="${x(0)}" y1="${top - 2}" y2="${axisY}"></line></svg>`;

    host.innerHTML = svg +
      `<p class="tl-note">Зелёным — связь есть, красным — перерыв. Короткие перерывы нарисованы не тоньше ${GAP_MIN_PX} пикселей, иначе их не видно. Белая черта — время на глобусе.</p>`;
    host.dataset.labelW = labelW;
    host.dataset.width = W;
    host.querySelectorAll(".tl-row").forEach(g =>
      g.addEventListener("click", () => handlers.select(Number(g.dataset.i))));

    renderAccessDetail(cities[selected] || cities[0], handlers);
  }

  /** Двигает отметку текущего времени глобуса по линейке, не перерисовывая её. */
  function moveTimelineMarker(tSec) {
    const host = $("timeline"), line = $("tlNow");
    if (!line) return;
    const labelW = Number(host.dataset.labelW), W = Number(host.dataset.width);
    line.style.display = tSec < 0 || tSec > DAY_MIN * 60 ? "none" : "";
    if (tSec < 0 || tSec > DAY_MIN * 60) return;
    const minutes = tSec / 60;
    const xx = labelW + ((W - labelW - 8) * minutes) / DAY_MIN;
    line.setAttribute("x1", xx);
    line.setAttribute("x2", xx);
  }

  /**
   * Отчёт по одному городу, как Access report в STK: сводка и перерывы по времени.
   * Кнопка «Показать» ставит глобус на начало перерыва: видно, почему связи нет.
   */
  function renderAccessDetail(city, handlers) {
    const host = $("accessDetail");
    if (!city) { host.innerHTML = ""; return; }
    const off = city.gaps.reduce((a, [f, t]) => a + t - f, 0);
    let summary;
    if (city.continuous) summary = "Связь весь день без перерывов.";
    else if (city.availability === 0) summary = "Связи нет весь день: ни один спутник не поднимается выше рабочего угла места.";
    else summary = `Связь ${f.num(Math.floor(city.availability * 1000) / 10, 1)} % суток. ` +
      `Перерывов: ${city.gaps.length}, самый долгий ${f.minutes(city.maxGapMin, false)}, ` +
      `всего без связи ${f.minutes(off, false)}.`;

    const LIMIT = 12;
    const showAll = host.dataset.all === city.name;
    const rows = (showAll ? city.gaps : city.gaps.slice(0, LIMIT)).map(([from, to], k) =>
      `<tr><td class="n">${k + 1}</td><td class="n">${hhmm(from)}</td><td class="n">${hhmm(to)}</td>` +
      `<td class="n">${f.minutes(to - from, false)}</td>` +
      `<td><button type="button" class="tl-go" data-t="${from}">Показать</button></td></tr>`).join("");
    const more = city.gaps.length > LIMIT
      ? `<button type="button" class="tl-more">${showAll ? "Свернуть" : "Показать все " + city.gaps.length}</button>` : "";

    host.innerHTML = `<h4>${esc(city.name)}</h4><p>${summary}</p>` +
      (city.gaps.length && city.availability > 0
        ? `<table class="readout conv access-table"><thead><tr><th class="n">№</th><th class="n">Начало</th>` +
          `<th class="n">Конец</th><th class="n">Длится</th><th></th></tr></thead><tbody>${rows}</tbody></table>${more}`
        : "");
    host.querySelectorAll(".tl-go").forEach(b =>
      b.addEventListener("click", () => handlers.goto(Number(b.dataset.t))));
    const m = host.querySelector(".tl-more");
    if (m) m.addEventListener("click", () => {
      host.dataset.all = showAll ? "" : city.name;
      renderAccessDetail(city, handlers);
    });
  }

  /** Легенда карты: шкала доступности и обозначения слоёв. */
  function renderScale() {
    const steps = App.globe.AVAILABILITY_STEPS
      .map(s => `<i style="background:var(--${s.color})" title="${s.label}"></i>`).join("");
    $("scale").innerHTML =
      `<span class="scale-ramp"><span>связь всё время</span>${steps}<span>связи нет</span></span>` +
      `<span class="scale-key"><i style="background:var(--sat)"></i>спутник</span>` +
      `<span class="scale-key"><i style="background:var(--foot)"></i>рабочая зона</span>` +
      `<span class="scale-key"><i class="city-dot"></i>терминал в городе</span>` +
      `<span class="scale-key"><i class="track-key"></i>проекции орбит в текущий момент</span>`;
  }

  /* ================= Лист формул ================= */

  function renderFormulas(result) {
    const html = App.formulas.build(result).map(section => {
      const rows = section.rows.map(r =>
        `<div class="frow">
           <div class="fname">${r.name}</div>
           <div class="fgen">${r.general}</div>
           <div class="fsub">= ${r.substituted}</div>
           <div class="fres">${r.result}</div>
           ${r.source ? `<div class="fnote">${r.source}</div>` : ""}
         </div>`).join("");
      return `<div class="fsec"><h3>${section.title}</h3><p>${section.note}</p>${rows}</div>`;
    }).join("");
    $("formulaSheet").innerHTML = html;
  }

  /* ================= Самопроверка ================= */

  function renderSelftest(rows) {
    const passed = rows.filter(r => r.pass).length;
    const ok = passed === rows.length;
    let html = `<p class="st-summary ${ok ? "ok" : "bad"}">` +
      (ok ? `Все проверки пройдены: ${passed} из ${rows.length}.`
          : `Пройдено ${passed} из ${rows.length}. Расхождения ниже.`) + `</p>`;

    let current = "";
    html += "<table class='st-table'>";
    for (const r of rows) {
      if (r.group !== current) {
        current = r.group;
        html += `<tr class="st-group"><td colspan="4">${current}</td></tr>`;
      }
      const numbers = r.expected === null ? "—"
        : `${f.auto(r.actual)} ${r.unit} при ожидаемых ${f.auto(r.expected)} ± ${f.auto(r.tol)}`;
      html += `<tr>
        <td><span class="mark ${r.pass ? "ok" : "bad"}" role="img"
            aria-label="${r.pass ? "пройдено" : "не пройдено"}"></span></td>
        <td>${r.name}${r.note ? `<div class="st-note">${r.note}</div>` : ""}</td>
        <td class="st-num">${numbers}</td>
      </tr>`;
    }
    $("selftestResult").innerHTML = html + "</table>";
  }

  function renderConvergenceProgress(progress) {
    $("convergenceResult").innerHTML =
      `<p class="st-summary">Считаю: ${Math.round(progress * 100)} %</p>`;
  }

  /**
   * Таблица сходимости: один и тот же расчёт на разной сетке, с разным шагом
   * по времени и на коротком окне. Разброс в последней строке — это и есть
   * погрешность метода, которую нельзя не показывать.
   */
  function renderConvergence(res) {
    const row = r => `<tr class="${r.base ? "base" : ""}${r.aside ? " aside" : ""}">
        <td>${r.label}</td>
        <td class="n">${f.num(r.gridPoints, 0)}</td>
        <td class="n">${f.num(r.stepS, 0)} с</td>
        <td class="n">${f.num(r.windowMin / 60, 0)} ч</td>
        <td class="n">${f.num(r.continuousShare, 2)}</td>
        <td class="n">${f.num(r.gapP99Min, 1)}</td>
        <td class="n">${f.num(r.maxGapMin, 0)}</td>
      </tr>`;

    const base = res.base, spread = res.resolution;
    const stable = spread.continuousShare <= 1;
    const verdict = stable
      ? `Ответ устойчив к разрешению: непрерывное покрытие ${f.num(base.continuousShare, 2)} % ± ${f.num(spread.continuousShare, 2)} п. п. ` +
        `при вчетверо более густой сетке и вдвое меньшем шаге по времени.`
      : `Ответ зависит от разрешения: непрерывное покрытие сдвигается на ${f.num(spread.continuousShare, 2)} п. п. ` +
        `при измельчении сетки и шага. Считайте это оценкой, а не точным значением.`;

    // Про длину окна есть что сказать только тогда, когда она действительно меняет ответ.
    let aside = "";
    if (res.shortWindow) {
      const dShare = res.shortWindow.continuousShare - base.continuousShare;
      const dGap = base.gapP99Min - res.shortWindow.gapP99Min;
      aside = Math.abs(dShare) > 0.05 || Math.abs(dGap) > 0.5
        ? `<p class="det-note">Последняя строка — не про разрешение, а про длину окна. Трёхчасовое окно даёт ` +
          `${f.num(res.shortWindow.continuousShare, 2)} % непрерывного покрытия и перерыв ` +
          `${f.num(res.shortWindow.gapP99Min, 1)} мин против ${f.num(base.continuousShare, 2)} % и ` +
          `${f.num(base.gapP99Min, 1)} мин за сутки. Расчёт начинается с момента, когда группировка идеально ` +
          `сфазирована, и за три часа Земля не успевает подставить под неё все долготы. Поэтому выбора окна ` +
          `в интерфейсе нет.</p>`
        : `<p class="det-note">Последняя строка — про длину окна, а не про разрешение. Здесь трёхчасовое ` +
          `окно даёт тот же ответ, но так бывает не всегда: для плотных группировок оно заметно оптимистичнее.</p>`;
    }

    $("convergenceResult").innerHTML =
      `<p class="st-summary ${stable ? "ok" : "bad"}">${verdict}</p>` +
      `<table class="readout conv"><thead><tr>
         <th>Вариант расчёта</th><th class="n">Точек</th><th class="n">Шаг</th><th class="n">Окно</th>
         <th class="n">Непрерывно, %</th><th class="n">Перерыв p99, мин</th><th class="n">Максимум, мин</th>
       </tr></thead><tbody>${res.rows.map(row).join("")}</tbody></table>` +
      `<p class="det-note">Разброс при измельчении сетки и шага: непрерывное покрытие ${f.num(spread.continuousShare, 2)} п. п., ` +
      `перерыв на 99 % площади ${f.num(spread.gapP99Min, 1)} мин, абсолютный максимум ${f.num(spread.maxGapMin, 0)} мин. ` +
      `Максимум расходится сильнее всех — поэтому в требования вынесен перцентиль, а не он.</p>` + aside;
  }

  /* ================= Развёртка ================= */

  function buildSweepSelectors() {
    const param = $("sweepParam");
    param.innerHTML = App.SWEEPABLE.map(key => {
      const c = App.sweep.controlFor(key);
      return `<option value="${key}">${c ? c.label : key}</option>`;
    }).join("");

    $("sweepMetric").innerHTML = App.METRICS
      .map(m => `<option value="${m.key}">${m.label}</option>`).join("");
  }

  function renderSweepTable(sweep) {
    if (!sweep || !sweep.rows.length) { $("sweepTable").innerHTML = ""; return; }
    const ctrl = sweep.control;
    let html = `<thead><tr><th class="n">${ctrl ? ctrl.label : sweep.key}` +
               `${ctrl && ctrl.unit ? ", " + ctrl.unit : ""}</th>` +
               `<th class="n">${sweep.metric.label}</th></tr></thead><tbody>`;
    for (const row of sweep.rows) {
      html += `<tr><td class="n">${f.num(row.x, Number.isInteger(row.x) ? 0 : 1)}</td>` +
              `<td class="n">${f.num(row.y, sweep.metric.digits)}</td></tr>`;
    }
    $("sweepTable").innerHTML = html + "</tbody>";
  }

  /* ================= Журнал ================= */

  function renderJournal(entries, handlers) {
    const host = $("logTable");
    if (!entries.length) {
      host.innerHTML = `<tbody><tr><td class="empty">Журнал пуст. Запишите первую попытку, ` +
                       `чтобы было с чем сравнивать.</td></tr></tbody>`;
      return;
    }
    let html = `<thead><tr>
        <th>Время</th><th>Группировка</th><th class="n">Аппаратов</th>
        <th class="n">Непрерывно</th><th class="n">Перерыв p99</th><th class="n">Скорость на краю</th>
        <th>ТЗ</th><th></th></tr></thead><tbody>`;

    entries.forEach((e, i) => {
      const cfg = `${e.state.planes}×${e.state.satsPerPlane}, ` +
                  `${f.num(e.state.altitudeKm, 0)} км, ${f.num(e.state.inclinationDeg, 1)}°, ` +
                  `ε ${f.num(e.state.minElevationDeg, 0)}°`;
      html += `<tr>
        <td>${e.at.slice(11, 16)}</td>
        <td>${cfg}${e.experiment ? '<div class="note">Эксперимент с прогнозом</div>' : ""}${e.note ? `<div class="note">${esc(e.note)}</div>` : ""}</td>
        <td class="n">${f.num(e.metrics.satCount, 0)}</td>
        <td class="n">${f.num(e.metrics.continuousShare, 1)} %</td>
        <td class="n">${f.num(e.metrics.gapP99Min, 1)} мин</td>
        <td class="n">${f.num(e.metrics.edgeRateMbps, 0)} Мбит/с</td>
        <td class="${e.passed ? "passed" : "failed"}">${e.passed ? "выполнено" : "нет"}</td>
        <td><button type="button" class="restore" data-i="${i}">Вернуть</button></td>
      </tr>`;
    });
    host.innerHTML = html + "</tbody>";
    host.querySelectorAll(".restore").forEach(b =>
      b.addEventListener("click", () => handlers.restore(Number(b.dataset.i))));
  }

  /* ================= Служебное ================= */

  let toastTimer = null;
  function toast(message) {
    const box = $("toast");
    box.textContent = message;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, 2600);
  }

  /* ================= Строка вычислений ================= */

  /** Справка по величинам: имя, значение, единица, пояснение. */
  function renderBenchVars(table, onPick) {
    const host = $("benchVars");
    const groups = table.groups.map(g => {
      const rows = g.items.map(([name, value, unit, help]) => {
        const shown = isFinite(value) ? f.auto(value) : "—";
        return `<tr><td><button type="button" class="bench-name" data-name="${name}"
                   title="нажмите, чтобы вставить">${name}</button></td>
                <td class="n">${shown}</td><td class="u">${unit}</td><td class="h">${help}</td></tr>`;
      }).join("");
      return `<div class="bench-group"><h3>${g.title}</h3><table>${rows}</table></div>`;
    }).join("");

    const fns = Object.entries(App.expr.FUNCTIONS)
      .map(([name, def]) => `<li><code>${name}</code> — ${def.help}</li>`).join("");

    host.innerHTML = groups +
      `<div class="bench-group bench-fns"><h3>Функции</h3><ul>${fns}</ul>
       <p>Ещё есть <code>+ − · /</code>, возведение в степень <code>^</code> и скобки.</p></div>`;

    host.querySelectorAll(".bench-name").forEach(b =>
      b.addEventListener("click", () => onPick(b.dataset.name)));
  }

  /** Результат под строкой: число, узнанная величина или понятная ошибка. */
  function renderBenchResult(source, table) {
    const out = $("benchOut");
    // До первого расчёта величин ещё нет: строка должна молчать, а не падать.
    if (!table) { out.className = "bench-out"; out.innerHTML = ""; return { ok: false, empty: true }; }
    const res = App.expr.evaluate(source, table.vars);

    if (res.empty) {
      out.className = "bench-out";
      out.innerHTML = `<span class="bench-idle">здесь появится результат</span>`;
      return res;
    }
    if (!res.ok) {
      out.className = "bench-out bad";
      out.textContent = res.error;
      return res;
    }
    const known = App.workbench.recognize(res.value, table);
    out.className = "bench-out ok";
    out.innerHTML = `<b>${f.auto(res.value)}</b>` +
      (known ? `<span class="bench-known">это ${known.name} — ${known.help}</span>` : "");
    return res;
  }

  function renderBenchLog(entries, handlers) {
    const host = $("benchLog");
    if (!entries.length) { host.innerHTML = ""; return; }
    host.innerHTML = "<tbody>" + entries.map((e, i) =>
      `<tr><td class="e">${esc(e.source)}</td><td class="n">${f.auto(e.value)}</td>
       <td class="k">${e.known ? esc(e.known) : ""}</td>
       <td><button type="button" class="bench-reuse" data-i="${i}">вернуть в строку</button></td></tr>`
    ).join("") + "</tbody>";
    host.querySelectorAll(".bench-reuse").forEach(b =>
      b.addEventListener("click", () => handlers.reuse(Number(b.dataset.i))));
  }

  /* ================= Прогнозы ================= */

  const GRADE_TEXT = {
    hit:   { label: "в точку", cls: "ok" },
    close: { label: "порядок верный", cls: "warn" },
    miss:  { label: "мимо", cls: "bad" }
  };

  function renderCheckpoints(answers, handlers) {
    const list = App.checkpoints.LIST;
    const host = $("checkList");

    host.innerHTML = list.map((cp, index) => {
      const given = answers[cp.id];
      const truth = App.checkpoints.answerFor(cp);
      const digits = Math.abs(truth) < 10 ? 2 : Math.abs(truth) < 1000 ? 1 : 0;

      if (given === undefined) {
        return `<div class="cp${cp.weight === "key" ? " cp-key" : ""}">
          <div class="cp-num">${index + 1}</div>
          <div class="cp-body">
            <p class="cp-q">${cp.question}</p>
            ${cp.hint ? `<p class="cp-hint">${cp.hint}</p>` : ""}
            <div class="cp-form">
              <input type="text" inputmode="decimal" id="cp_${cp.id}"
                     aria-label="Ваш прогноз" placeholder="ваш прогноз" />
              <span class="cp-unit">${cp.unit}</span>
              <button type="button" class="btn btn-primary cp-go" data-id="${cp.id}">Проверить</button>
            </div>
          </div></div>`;
      }

      const verdict = App.checkpoints.grade(cp, given);
      const g = GRADE_TEXT[verdict];
      /*
       * Для величин в децибелах отношение не имеет смысла: разница там
       * сама по себе логарифмическая, и «ошибся в 2,4 раза» звучит мягче,
       * чем «ошибся на 59 дБ». Поэтому там показывается разность.
       */
      let off = "";
      if (verdict !== "hit") {
        if (cp.tol.abs !== undefined) {
          const diff = given - truth;
          off = `${diff > 0 ? "больше" : "меньше"} на ${f.num(Math.abs(diff), 1)} ${cp.unit}`;
        } else {
          const r = App.checkpoints.ratio(cp, given);
          if (r !== null && r >= 1.05) {
            off = `отличие в ${f.num(r, r < 10 ? 1 : 0)} ` +
                  `${f.plural(r < 10 ? Math.round(r * 10) / 10 : Math.round(r), ["раз", "раза", "раз"])}`;
          }
        }
      }

      return `<div class="cp cp-done${cp.weight === "key" ? " cp-key" : ""}">
        <div class="cp-num">${index + 1}</div>
        <div class="cp-body">
          <p class="cp-q">${cp.question}</p>
          <div class="cp-result">
            <span class="cp-mine">вы: <b>${f.num(given, digits)}</b> ${cp.unit}</span>
            <span class="cp-truth">расчёт: <b>${f.num(truth, digits)}</b> ${cp.unit}</span>
            <span class="cp-grade ${g.cls}">${g.label}${off ? ", " + off : ""}</span>
          </div>
          <p class="cp-explain">${cp.explain(truth)}</p>
        </div></div>`;
    }).join("");

    host.querySelectorAll(".cp-go").forEach(b =>
      b.addEventListener("click", () => handlers.answer(b.dataset.id)));
    host.querySelectorAll(".cp-form input").forEach(input =>
      input.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); handlers.answer(input.id.slice(3)); }
      }));

    const done = Object.keys(answers).length, total = list.length;
    const hits = list.filter(cp => answers[cp.id] !== undefined &&
                                   App.checkpoints.grade(cp, answers[cp.id]) === "hit").length;
    $("checkScore").textContent = done === 0
      ? `Впереди ${total} ${f.plural(total, ["вопрос", "вопроса", "вопросов"])}.`
      : `Отвечено ${done} из ${total}, в точку — ${hits}.`;
  }

  App.ui = {
    buildControls, syncControls, updatePhasingLimit, buildPresets, markPreset,
    buildSegmentedInto, syncSegmentedInto,
    renderRequirements, setCoverageBusy, renderBestNote, renderOrbitReadout, renderLinkReadout,
    renderBudget, renderCities, renderTimeline, moveTimelineMarker, renderScale, renderFormulas,
    renderSelftest, renderLinkFacts,
    renderConvergence, renderConvergenceProgress,
    renderBenchVars, renderBenchResult, renderBenchLog, renderCheckpoints,
    buildSweepSelectors, renderSweepTable, renderJournal, toast, esc
  };
})();
