/*
 * chart.js
 * Два графика: запас по линии в зависимости от угла места и результат развёртки.
 *
 * Оформление подчинено чтению значений: тонкие оси, подписи прямо у линий вместо
 * легенды, выделена только та область, которая меняет вывод («сигнал не принимается»,
 * «требование ТЗ»).
 */
"use strict";

(function () {
  const W = 760, H = 340;
  const M = { left: 62, right: 96, top: 16, bottom: 44 };
  const REFERENCE_ALTITUDES = [400, 800, 1200, 1600];
  const f = App.fmt;

  function palette() {
    const cs = getComputedStyle(document.documentElement);
    const get = k => cs.getPropertyValue(k).trim();
    return { ink: get("--ink"), ink2: get("--ink-2"), muted: get("--muted"),
             rule: get("--rule"), ruleStrong: get("--rule-strong"),
             ok: get("--ok"), bad: get("--bad"), warn: get("--warn") };
  }

  /** Общая заготовка: оси, подписи, сетка. */
  function frame(svg, x, y, c, xLabel, yLabel, yTickFormat) {
    const xAxis = svg.append("g").attr("transform", `translate(0,${H - M.bottom})`)
      .call(d3.axisBottom(x).ticks(8).tickSize(4));
    const yAxis = svg.append("g").attr("transform", `translate(${M.left},0)`)
      .call(d3.axisLeft(y).ticks(6).tickSize(4).tickFormat(yTickFormat));

    // горизонтальные направляющие вместо рамки
    svg.insert("g", ":first-child").selectAll("line")
      .data(y.ticks(6)).join("line")
      .attr("x1", M.left).attr("x2", W - M.right)
      .attr("y1", d => y(d)).attr("y2", d => y(d))
      .attr("stroke", c.rule).attr("stroke-width", 1);

    [xAxis, yAxis].forEach(g => {
      g.selectAll("text").attr("fill", c.muted)
        .style("font-family", "var(--font-num)").style("font-size", "11.5px");
      g.selectAll("line").attr("stroke", c.ruleStrong);
      g.select(".domain").attr("stroke", c.ruleStrong);
    });

    svg.append("text").attr("x", (M.left + W - M.right) / 2).attr("y", H - 6)
      .attr("text-anchor", "middle").attr("fill", c.muted).style("font-size", "12px").text(xLabel);
    svg.append("text").attr("transform", `rotate(-90)`)
      .attr("x", -(M.top + H - M.bottom) / 2).attr("y", 14)
      .attr("text-anchor", "middle").attr("fill", c.muted).style("font-size", "12px").text(yLabel);
  }

  /* ---------- Запас по линии ---------- */

  function drawMargin(selector, state) {
    const svg = d3.select(selector);
    svg.selectAll("*").remove();
    const c = palette();

    const margin = (h, el) => App.link.uplink(state, h, el).marginDb;
    const refs = REFERENCE_ALTITUDES.filter(h => Math.abs(h - state.altitudeKm) > 70);
    const elevations = d3.range(1, 90.01, 1);
    const all = [state.altitudeKm, ...refs].flatMap(h => elevations.map(el => margin(h, el)));

    const x = d3.scaleLinear([0, 90], [M.left, W - M.right]);
    const y = d3.scaleLinear([Math.min(-6, d3.min(all)), Math.max(6, d3.max(all))],
                             [H - M.bottom, M.top]).nice();

    // область, где сигнал не принимается
    svg.append("rect")
      .attr("x", M.left).attr("width", W - M.left - M.right)
      .attr("y", y(0)).attr("height", Math.max(0, y.range()[0] - y(0)))
      .attr("fill", c.bad).attr("opacity", 0.07);

    frame(svg, x, y, c, "угол места спутника над горизонтом, градусы", "запас по линии, дБ",
          d => f.num(d, 0));

    // нулевая линия и порог ТЗ
    const target = (App.REQUIREMENTS.find(r => r.key === "edgeMarginDb") || {}).target;
    svg.append("line").attr("x1", M.left).attr("x2", W - M.right)
      .attr("y1", y(0)).attr("y2", y(0)).attr("stroke", c.bad).attr("stroke-width", 1.5);
    svg.append("text").attr("x", W - M.right - 4).attr("y", y(0) + 14).attr("text-anchor", "end")
      .attr("fill", c.bad).style("font-size", "11.5px").text("ниже сигнал не принимается");

    if (target !== undefined && y(target) > M.top) {
      svg.append("line").attr("x1", M.left).attr("x2", W - M.right)
        .attr("y1", y(target)).attr("y2", y(target))
        .attr("stroke", c.ok).attr("stroke-dasharray", "5 4").attr("stroke-width", 1.2);
      svg.append("text").attr("x", M.left + 5).attr("y", y(target) - 5)
        .attr("fill", c.ok).style("font-size", "11.5px")
        .text("требование ТЗ: " + f.signed(target, 0) + " дБ");
    }

    // граница рабочей зоны: минимальный угол места
    svg.append("line").attr("x1", x(state.minElevationDeg)).attr("x2", x(state.minElevationDeg))
      .attr("y1", M.top).attr("y2", H - M.bottom)
      .attr("stroke", c.ink).attr("stroke-dasharray", "3 3").attr("stroke-width", 1);
    svg.append("text").attr("x", x(state.minElevationDeg) + 5).attr("y", M.top + 11)
      .attr("fill", c.ink2).style("font-size", "11.5px").text("край зоны видимости");

    const line = h => d3.line().x(d => x(d)).y(d => y(margin(h, d)))(elevations);
    const labelAt = (h, text, color, weight) => {
      const el = 90, v = margin(h, el);
      svg.append("text").attr("x", W - M.right + 6).attr("y", y(v) + 4)
        .attr("fill", color).style("font-size", weight ? "12px" : "11.5px")
        .style("font-weight", weight ? "700" : "400")
        .style("font-family", "var(--font-num)").text(text);
    };

    refs.forEach(h => {
      svg.append("path").attr("d", line(h)).attr("fill", "none")
        .attr("stroke", c.muted).attr("stroke-width", 1).attr("opacity", 0.6);
      labelAt(h, h + " км", c.muted, false);
    });

    svg.append("path").attr("d", line(state.altitudeKm)).attr("fill", "none")
      .attr("stroke", c.ink).attr("stroke-width", 2.5);
    labelAt(state.altitudeKm, f.num(state.altitudeKm, 0) + " км", c.ink, true);

    // точка, по которой проверяется ТЗ
    const edgeValue = margin(state.altitudeKm, state.minElevationDeg);
    svg.append("circle").attr("cx", x(state.minElevationDeg)).attr("cy", y(edgeValue)).attr("r", 4.5)
      .attr("fill", edgeValue >= (target || 0) ? c.ok : c.bad);
  }

  /* ---------- Развёртка ---------- */

  function drawSweep(selector, sweep, currentX) {
    const svg = d3.select(selector);
    svg.selectAll("*").remove();
    const c = palette();
    if (!sweep || !sweep.rows.length) return;

    const xs = sweep.rows.map(r => r.x), ys = sweep.rows.map(r => r.y).filter(isFinite);
    if (!ys.length) return;

    const target = (App.REQUIREMENTS.find(r => r.key === sweep.metric.key) || {});
    const yMin = Math.min(...ys, target.target !== undefined ? target.target : Infinity);
    const yMax = Math.max(...ys, target.target !== undefined ? target.target : -Infinity);
    const pad = (yMax - yMin) * 0.1 || 1;

    const x = d3.scaleLinear([Math.min(...xs), Math.max(...xs)], [M.left, W - M.right]);
    const y = d3.scaleLinear([yMin - pad, yMax + pad], [H - M.bottom, M.top]).nice();

    const ctrl = sweep.control;
    frame(svg, x, y, c,
          (ctrl ? ctrl.label : sweep.key) + (ctrl && ctrl.unit ? ", " + ctrl.unit : ""),
          sweep.metric.label, d => f.num(d, sweep.metric.digits > 1 ? 1 : sweep.metric.digits));

    if (target.target !== undefined) {
      svg.append("line").attr("x1", M.left).attr("x2", W - M.right)
        .attr("y1", y(target.target)).attr("y2", y(target.target))
        .attr("stroke", c.ok).attr("stroke-dasharray", "5 4").attr("stroke-width", 1.2);
      svg.append("text").attr("x", M.left + 5).attr("y", y(target.target) - 5)
        .attr("fill", c.ok).style("font-size", "11.5px")
        .text("требование ТЗ: " + (target.cmp === "gte" ? "≥ " : "≤ ") +
              f.num(target.target, 0) + " " + target.unit);
    }

    const pts = sweep.rows.filter(r => isFinite(r.y));
    svg.append("path")
      .attr("d", d3.line().x(d => x(d.x)).y(d => y(d.y))(pts))
      .attr("fill", "none").attr("stroke", c.ink).attr("stroke-width", 2.2);

    svg.append("g").selectAll("circle").data(pts).join("circle")
      .attr("cx", d => x(d.x)).attr("cy", d => y(d.y)).attr("r", 3)
      .attr("fill", c.ink);

    if (currentX !== undefined && currentX >= x.domain()[0] && currentX <= x.domain()[1]) {
      svg.append("line").attr("x1", x(currentX)).attr("x2", x(currentX))
        .attr("y1", M.top).attr("y2", H - M.bottom)
        .attr("stroke", c.warn).attr("stroke-width", 1.5);
      svg.append("text").attr("x", x(currentX) + 5).attr("y", M.top + 11)
        .attr("fill", c.warn).style("font-size", "11.5px").text("текущее значение");
    }
  }

  App.chart = { drawMargin, drawSweep };
})();
