/*
 * chart.js
 * Два графика: скорость терминала в зависимости от угла места и результат развёртки.
 *
 * Оформление подчинено чтению значений: тонкие оси, подписи прямо у линий вместо
 * легенды, выделена только та область, которая меняет вывод («скорости не хватает»,
 * «требование ТЗ»).
 */
"use strict";

(function () {
  /* Размер графика подстраивается под колонку: подписи остаются читаемыми и в узкой панели. */
  let W = 760, H = 340;

  function fit(svg) {
    const width = Math.round(svg.node().getBoundingClientRect().width);
    W = width > 0 ? Math.max(320, width) : 760;
    H = Math.round(Math.max(240, Math.min(360, W * 0.58)));
    svg.attr("viewBox", `0 0 ${W} ${H}`);
  }
  const M = { left: 62, right: 96, top: 16, bottom: 44 };
  const REFERENCE_ALTITUDES = [450, 600, 750, 900];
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

  /* ---------- Скорость терминала по углу места ---------- */

  function drawMargin(selector, state) {
    const svg = d3.select(selector);
    svg.selectAll("*").remove();
    fit(svg);
    const c = palette();

    const rate = (h, el) => App.link.uplink(state, h, el).rateMbps;
    const refs = REFERENCE_ALTITUDES.filter(h => Math.abs(h - state.altitudeKm) > 70);
    const minElevation = App.CONTROLS_ORBIT.find(c => c.key === "minElevationDeg").min;
    const elevations = d3.range(minElevation, 90.01, 1);
    const all = [state.altitudeKm, ...refs].flatMap(h => elevations.map(el => rate(h, el)));
    const target = App.SERVICE.edgeRateMbps;

    const x = d3.scaleLinear([minElevation, 90], [M.left, W - M.right]);
    const y = d3.scaleLinear([0, Math.max(target * 1.5, d3.max(all))], [H - M.bottom, M.top]).nice();

    // область, где скорости не хватает
    svg.append("rect")
      .attr("x", M.left).attr("width", W - M.left - M.right)
      .attr("y", y(target)).attr("height", Math.max(0, y.range()[0] - y(target)))
      .attr("fill", c.bad).attr("opacity", 0.07);

    frame(svg, x, y, c, "угол места спутника над горизонтом, градусы", "скорость терминала, Мбит/с",
          d => f.num(d, 0));

    svg.append("line").attr("x1", M.left).attr("x2", W - M.right)
      .attr("y1", y(target)).attr("y2", y(target)).attr("stroke", c.bad).attr("stroke-width", 1.5);
    svg.append("text").attr("x", M.left + 5).attr("y", y(target) - 5)
      .attr("fill", c.bad).style("font-size", "11.5px")
      .text("ТЗ: " + f.num(target, 0) + " Мбит/с — ниже скорости не хватает");

    // граница рабочей зоны: минимальный угол места
    svg.append("line").attr("x1", x(state.minElevationDeg)).attr("x2", x(state.minElevationDeg))
      .attr("y1", M.top).attr("y2", H - M.bottom)
      .attr("stroke", c.ink).attr("stroke-dasharray", "3 3").attr("stroke-width", 1);
    svg.append("text").attr("x", x(state.minElevationDeg) + 5).attr("y", M.top + 11)
      .attr("fill", c.ink2).style("font-size", "11.5px").text("край зоны видимости");

    const line = h => d3.line().x(d => x(d)).y(d => y(rate(h, d)))(elevations);
    const labelAt = (h, text, color, weight) => {
      const v = rate(h, 90);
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
    const edgeValue = rate(state.altitudeKm, state.minElevationDeg);
    svg.append("circle").attr("cx", x(state.minElevationDeg)).attr("cy", y(edgeValue)).attr("r", 4.5)
      .attr("fill", edgeValue >= target ? c.ok : c.bad);
  }

  /* ---------- Развёртка ---------- */

  function drawSweep(selector, sweep, currentX) {
    const svg = d3.select(selector);
    svg.selectAll("*").remove();
    fit(svg);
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
