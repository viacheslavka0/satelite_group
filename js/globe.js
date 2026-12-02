/*
 * globe.js
 * Отрисовка глобуса на <canvas>: ортографическая проекция, суша, Россия,
 * зоны видимости, карта доступности связи и сами спутники.
 * Расчётов здесь нет — только рисование по готовым данным.
 */
"use strict";

(function () {
  const DEG = App.CONST.DEG;

  let canvas, ctx, path, size = 660, dpr = 1;
  const projection = d3.geoOrthographic().rotate([-95, -60]).clipAngle(90).precision(0.6);
  let camera = [-95, -60], frame = "eci", displayTime = 0;
  // Все геоданные и расчётные векторы остаются земными. Поворот проекции на +θ
  // эквивалентен общему Rz(+θ) для Земли, спутников, нормалей и зон видимости.
  function viewRotation(t) {
    return [camera[0] + (frame === "eci" ? App.CONST.EARTH_ROTATION_RAD_S * t / DEG : 0), camera[1]];
  }
  function setFrame(next) {
    if (!["eci", "ecef"].includes(next)) throw new Error("Неизвестная система отображения");
    const current = viewRotation(displayTime);
    frame = next;
    camera = [current[0] - (frame === "eci" ? App.CONST.EARTH_ROTATION_RAD_S * displayTime / DEG : 0), current[1]];
    projection.rotate(viewRotation(displayTime));
  }
  const graticule = d3.geoGraticule10();
  const circle = d3.geoCircle();
  const colors = {};
  let positions = new Float64Array(0);

  const layers = { footprints: true, availability: true, tracks: true };
  let fractions = null;   // доля времени со связью по точкам сетки, приходит из расчёта
  let cityStats = null;   // связь в опорных пунктах, приходит из расчёта

  /** Читает цвета из CSS-токенов, чтобы тема задавалась только в styles.css. */
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    ["ocean", "land", "rus", "border", "grat", "foot", "sat", "none",
     "av0", "av1", "av2", "av3", "av4", "city", "city-ok", "city-warn", "city-bad", "track"].forEach(k => {
      colors[k] = cs.getPropertyValue("--" + k).trim();
    });
    colors.ramp = [colors.av0, colors.av1, colors.av2, colors.av3, colors.av4];
  }

  /** Глобус вписывается в свою колонку целиком: по меньшей из ширины и высоты. */
  function resize() {
    const box = canvas.parentElement;
    const available = Math.min(box.clientWidth, box.clientHeight || box.clientWidth) - 8;
    if (available <= 0) return false;
    const next = Math.max(220, Math.min(available, 860));
    if (Math.abs(next - size) < 1 && canvas.width === Math.round(size * dpr)) return false;
    size = next;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = size + "px";
    canvas.style.height = size + "px";
    projection.translate([size / 2, size / 2]).scale(size / 2 - 2);
    return true;
  }

  /** Единичный вектор центра видимого полушария. */
  function viewCenter() {
    const [lambda, phi] = projection.rotate();
    const lon = -lambda * DEG, lat = -phi * DEG;
    return { x: Math.cos(lat) * Math.cos(lon), y: Math.cos(lat) * Math.sin(lon), z: Math.sin(lat) };
  }

  /**
   * Цвет ячейки по доле времени со связью.
   * Пять ступеней, а не плавный градиент: по ступеням легче назвать число вслух.
   */
  function availabilityColor(fraction) {
    if (fraction >= 0.9999) return colors.ramp[4];
    if (fraction >= 0.99) return colors.ramp[3];
    if (fraction >= 0.9) return colors.ramp[2];
    if (fraction >= 0.5) return colors.ramp[1];
    if (fraction > 0) return colors.ramp[0];
    return colors.none;                    // ни одного спутника за всё окно
  }

  /** Подписи к ступеням шкалы: используются и легендой под глобусом. */
  const AVAILABILITY_STEPS = [
    { color: "av4", label: "без перерывов" },
    { color: "av3", label: "99 % времени" },
    { color: "av2", label: "90 %" },
    { color: "av1", label: "50 %" },
    { color: "av0", label: "меньше 50 %" },
    { color: "none", label: "связи нет вообще" }
  ];

  /**
   * @param {object} state           состояние с ЭФФЕКТИВНЫМ углом места: по нему заливка
   * @param {number} [declaredDeg]   заявленный угол места: по нему пунктирный контур,
   *                                 если он отличается от эффективного
   */
  function draw(sats, state, t, declaredDeg) {
    if (!ctx) return;
    displayTime = t;
    projection.rotate(viewRotation(t));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    fillPath({ type: "Sphere" }, colors.ocean);
    strokePath(graticule, colors.grat, 0.6);
    fillPath(window.GEO.land, colors.land);
    fillPath(window.GEO.rus, colors.rus);
    strokePath(window.GEO.borders, colors.border, 0.5);

    const T = sats.length;
    if (positions.length !== 3 * T) positions = new Float64Array(3 * T);
    App.orbit.positionsAt(sats, t, state.altitudeKm, state.inclinationDeg, positions, state.useJ2);

    const lonLat = new Array(T);
    for (let j = 0; j < T; j++) {
      lonLat[j] = App.orbit.toLonLat(positions[3 * j], positions[3 * j + 1], positions[3 * j + 2]);
    }

    const c = viewCenter();

    // Зоны видимости: круги рисуются в один контур, заливка даёт их объединение.
    if (layers.footprints) {
      const lambda = App.orbit.footprintAngle(state.altitudeKm, state.minElevationDeg);
      // Круг не попадает в кадр, если его центр дальше 90° + λ от центра полушария.
      // Для группировки в полторы тысячи аппаратов это отбрасывает больше половины.
      const minDot = Math.cos(Math.PI / 2 + lambda);
      // Шаг многоугольника, которым приближается круг: для больших группировок
      // он крупнее, иначе кадр не успевает отрисоваться.
      circle.radius(lambda / DEG).precision(T > 800 ? 16 : T > 300 ? 11 : T > 60 ? 6 : 3);

      ctx.beginPath();
      let firstVisible = -1;
      for (let j = 0; j < T; j++) {
        const dot = positions[3 * j] * c.x + positions[3 * j + 1] * c.y + positions[3 * j + 2] * c.z;
        if (dot < minDot) continue;
        if (firstVisible < 0) firstVisible = j;
        path(circle.center(lonLat[j])());
      }
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = colors.foot;
      ctx.fill("nonzero");
      ctx.globalAlpha = 1;

      // Одна зона обведена контуром: видно настоящий размер круга, а не только пятно.
      if (firstVisible >= 0) {
        ctx.beginPath();
        path(circle.center(lonLat[firstVisible])());
        ctx.strokeStyle = colors.foot;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Если линия связи сузила зону, пунктиром показана та зона, которую даёт
        // одна геометрия: разница между «видно» и «работает» видна глазом.
        if (declaredDeg !== undefined && declaredDeg < state.minElevationDeg - 1e-9) {
          const declared = App.orbit.footprintAngle(state.altitudeKm, declaredDeg) / DEG;
          circle.radius(declared);
          ctx.beginPath();
          path(circle.center(lonLat[firstVisible])());
          ctx.strokeStyle = colors.foot;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // Карта доступности: ячейка сетки как квадрат, размер соответствует шагу сетки.
    if (layers.availability && fractions) {
      // Размер ячейки — шаг сетки в пикселях. По долготе масштаб ортографической
      // проекции сжимается пропорционально cos широты, поэтому к полюсу ячейки уже.
      const R = size / 2 - 2;
      const cellH = R * App.COVERAGE.GRID_LAT.step * DEG * 0.9;
      ctx.globalAlpha = 0.85;
      const cells = App.coverage.grid;
      for (let i = 0; i < cells.length; i++) {
        const g = cells[i];
        if (g.x * c.x + g.y * c.y + g.z * c.z < 0.06) continue;   // обратная сторона Земли
        const q = projection([g.lon, g.lat]);
        if (!q) continue;
        const cellW = Math.max(2.2, R * App.COVERAGE.GRID_LON.step * DEG * Math.cos(g.lat * DEG) * 0.9);
        ctx.fillStyle = availabilityColor(fractions[i]);
        ctx.fillRect(q[0] - cellW / 2, q[1] - cellH / 2, cellW, cellH);
      }
      ctx.globalAlpha = 1;
    }

    if (layers.tracks) drawOrbitPlanes(sats, state, t, c);
    drawCities(c);

    // Спутники в подспутниковых точках.
    ctx.fillStyle = colors.sat;
    const satRadius = T > 600 ? 1.3 : T > 200 ? 1.8 : 2.6;
    for (let j = 0; j < T; j++) {
      if (positions[3 * j] * c.x + positions[3 * j + 1] * c.y + positions[3 * j + 2] * c.z < 0) continue;
      const q = projection(lonLat[j]);
      if (!q) continue;
      ctx.beginPath();
      ctx.arc(q[0], q[1], satRadius, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  /**
   * Орбита в текущий момент проецируется на сферу большим кругом. При
   * ортографической проекции его видимая дуга — половина эллипса от лимба
   * до лимба. Большая полуось равна радиусу глобуса, малая зависит от ракурса.
   */
  function drawOrbitPlanes(sats, state, t, center) {
    const [cx, cy] = projection.translate();
    const radius = projection.scale();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = colors.track;
    ctx.globalAlpha = 0.65;

    for (const sat of sats) {
      if (sat.index !== 0) continue; // одна линия для всей орбитальной плоскости
      const normal = App.orbit.planeNormalAt(sat.raan0, t, state.altitudeKm,
                                             state.inclinationDeg, state.useJ2);
      const [x, y] = projection(App.orbit.toLonLat(...normal));
      const depth = normal[0] * center.x + normal[1] * center.y + normal[2] * center.z;
      ctx.beginPath();
      if (Math.hypot(x - cx, y - cy) < radius * 1e-10) {
        ctx.arc(cx, cy, radius, 0, 2 * Math.PI); // плоскость совпадает с плоскостью рисунка
      } else {
        const angle = Math.atan2(y - cy, x - cx) - Math.PI / 2;
        if (Math.abs(depth) < 1e-10) {
          const dx = radius * Math.cos(angle), dy = radius * Math.sin(angle);
          ctx.moveTo(cx - dx, cy - dy);
          ctx.lineTo(cx + dx, cy + dy);
        } else {
          const start = depth > 0 ? Math.PI : 0;
          ctx.ellipse(cx, cy, radius, radius * Math.min(1, Math.abs(depth)),
                      angle, start, start + Math.PI);
        }
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Терминалы в городах: точка с подписью. Цвет точки — итог за сутки:
   * без перерывов, с перерывами, без связи. Пока покрытие считается — нейтральный.
   */
  function drawCities(c) {
    const cities = App.CITIES || [];
    ctx.font = "11px " + getComputedStyle(document.documentElement).getPropertyValue("--font-text");
    ctx.textBaseline = "middle";
    cities.forEach((city, i) => {
      const lon = city.lon * DEG, lat = city.lat * DEG;
      const dot = Math.cos(lat) * Math.cos(lon) * c.x + Math.cos(lat) * Math.sin(lon) * c.y + Math.sin(lat) * c.z;
      if (dot < 0.1) return;                       // обратная сторона Земли или самый край диска
      const q = projection([city.lon, city.lat]);
      if (!q) return;
      const stat = cityStats && cityStats[i];
      const fill = !stat ? colors.city
        : stat.continuous ? colors["city-ok"] : stat.availability > 0 ? colors["city-warn"] : colors["city-bad"];
      ctx.beginPath();
      ctx.arc(q[0], q[1], 3.6, 0, 2 * Math.PI);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = colors.ocean;
      ctx.stroke();
      // На маленьком глобусе подписи налезают друг на друга: там только точки,
      // а названия есть в таблице «Итоги».
      if (size < 560) return;
      // подпись с тёмной обводкой, чтобы читалась поверх любой заливки
      const label = city.short || city.name;
      const x = city.labelLeft ? q[0] - 6 - ctx.measureText(label).width : q[0] + 6;
      ctx.lineWidth = 3;
      ctx.strokeStyle = colors.ocean;
      ctx.strokeText(label, x, q[1]);
      ctx.fillStyle = colors.city;
      ctx.fillText(label, x, q[1]);
    });
  }

  function fillPath(geo, color) { ctx.beginPath(); path(geo); ctx.fillStyle = color; ctx.fill(); }
  function strokePath(geo, color, width) {
    ctx.beginPath(); path(geo); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  }

  /** Поворот глобуса перетаскиванием; onRotate перерисовывает кадр на паузе. */
  function enableDrag(onRotate) {
    let start = null;
    canvas.addEventListener("pointerdown", e => {
      start = { x: e.clientX, y: e.clientY, rotate: camera.slice() };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", e => {
      if (!start) return;
      const k = 160 / size;
      camera = [
        start.rotate[0] + (e.clientX - start.x) * k,
        Math.max(-89, Math.min(89, start.rotate[1] - (e.clientY - start.y) * k))
      ];
      projection.rotate(viewRotation(displayTime));
      onRotate();
    });
    const stop = () => { start = null; };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
  }

  function init(canvasElement, onRotate) {
    canvas = canvasElement;
    ctx = canvas.getContext("2d");
    path = d3.geoPath(projection, ctx);
    readColors();
    resize();
    enableDrag(onRotate);
  }

  /** Принимает готовый результат покрытия: сам глобус ничего не считает. */
  function setCoverage(coverage) {
    fractions = coverage ? coverage.fractions : null;
    cityStats = coverage && coverage.cities ? coverage.cities : null;
  }

  App.globe = { init, resize, draw, readColors, layers, setCoverage, AVAILABILITY_STEPS,
    setFrame, getFrame: () => frame, viewRotation };
})();
