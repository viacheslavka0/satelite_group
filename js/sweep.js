/*
 * sweep.js
 * Развёртка по параметру: один параметр меняется по сетке значений, остальные
 * остаются как есть, выбранная величина считается для каждой точки.
 *
 * Это замена ползунку, когда нужен не отдельный ответ, а зависимость. Результат
 * можно выгрузить таблицей и разбирать уже без программы.
 *
 * Расчёт идёт порциями: между точками управление возвращается браузеру,
 * иначе развёртка покрытия по двадцати точкам заморозила бы страницу на секунды.
 */
"use strict";

(function () {

  function controlFor(key) {
    return App.CONTROLS_ORBIT.concat(App.CONTROLS_LINK).find(c => c.key === key) || null;
  }

  function metricFor(key) {
    return App.METRICS.find(m => m.key === key) || App.METRICS[0];
  }

  /** Точки развёртки: целочисленные параметры не дробятся. */
  function planPoints(key, from, to, count) {
    const ctrl = controlFor(key);
    if (ctrl) {
      from = Math.min(ctrl.max, Math.max(ctrl.min, from));
      to = Math.min(ctrl.max, Math.max(ctrl.min, to));
    }
    const integer = ctrl && ctrl.step >= 1 && Number.isInteger(ctrl.step);
    const out = [];
    for (let i = 0; i < count; i++) {
      let v = from + ((to - from) * i) / (count - 1);
      if (integer) v = Math.round(v);
      if (out.length === 0 || out[out.length - 1] !== v) out.push(v);
    }
    return out;
  }

  /**
   * @param {object} baseState  состояние, от которого считаем
   * @param {object} plan       { key, from, to, count, metric }
   * @returns объект с методами advance()/result(), как у App.coverage.createRun
   */
  function createRun(baseState, plan) {
    const points = planPoints(plan.key, plan.from, plan.to, plan.count);
    const metric = metricFor(plan.metric);
    const rows = [];
    let cursor = 0;

    return {
      points,
      get done() { return cursor >= points.length; },
      get progress() { return cursor / points.length; },
      advance(chunk) {
        const until = Math.min(points.length, cursor + chunk);
        for (; cursor < until; cursor++) {
          const state = App.constrainOrbitState(Object.assign({}, baseState, { [plan.key]: points[cursor] }));
          const r = App.model.solve(state, { skipCoverage: !metric.heavy });
          rows.push({ x: points[cursor], y: r.metrics[metric.key], result: r });
        }
        return cursor >= points.length;
      },
      result() {
        return { key: plan.key, control: controlFor(plan.key), metric, rows: rows.slice() };
      }
    };
  }

  /** Развёртка целиком, без порций. Нужна самопроверке и выгрузке. */
  function run(baseState, plan) {
    const r = createRun(baseState, plan);
    r.advance(r.points.length);
    return r.result();
  }

  /**
   * Таблица развёртки текстом, для выгрузки и для доски.
   * Числа без разрядных пробелов: иначе Excel прочитает колонку как текст.
   */
  function toCsv(sweep) {
    const ctrl = sweep.control;
    const num = (v, d) => (isFinite(v) ? v.toFixed(d).replace(".", ",") : "");
    const head = [`${ctrl ? ctrl.label : sweep.key}${ctrl && ctrl.unit ? ", " + ctrl.unit : ""}`,
                  sweep.metric.label];
    const lines = [head.join(";")];
    for (const row of sweep.rows) {
      lines.push([num(row.x, 2), num(row.y, sweep.metric.digits)].join(";"));
    }
    return lines.join("\n");
  }

  App.sweep = { createRun, run, toCsv, planPoints, controlFor, metricFor };
})();
