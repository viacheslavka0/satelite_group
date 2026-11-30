/*
 * format.js
 * Форматирование чисел и слов по-русски: запятая в дробях, узкий пробел между
 * разрядами, настоящий знак минуса, склонение существительных.
 * Подключается раньше всех расчётных файлов, потому что нужен и им, и интерфейсу.
 */
"use strict";

window.App = window.App || {};

(function () {
  const NBSP = " ";   // узкий неразрывный пробел: разряды не разъезжаются

  /** Число с фиксированным числом знаков после запятой. */
  function num(value, digits = 0) {
    if (value === null || value === undefined || !isFinite(value)) return "—";
    const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
    const text = Math.abs(rounded)
      .toLocaleString("ru-RU", { minimumFractionDigits: digits, maximumFractionDigits: digits })
      .replace(/ /g, NBSP);
    return (rounded < 0 ? "−" : "") + text;
  }

  /** То же, но со знаком плюс для положительных: для запасов и отклонений. */
  function signed(value, digits = 0) {
    if (!isFinite(value)) return "—";
    return (value > 0 ? "+" : "") + num(value, digits);
  }

  /** Столько значащих цифр, сколько нужно, чтобы число читалось. */
  function auto(value) {
    const a = Math.abs(value);
    if (a >= 1000) return num(value, 0);
    if (a >= 100) return num(value, 1);
    if (a >= 1) return num(value, 2);
    return num(value, 3);
  }

  /**
   * plural(1584, ["спутник", "спутника", "спутников"]) → «спутника»
   * При дробном числе русский язык всегда требует родительный падеж единственного
   * числа: «1,1 раза», «2,4 раза», «5,6 раза». Поэтому дробь обрабатывается отдельно.
   */
  function plural(n, forms) {
    if (!Number.isInteger(n)) return forms[1];
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b === 1) return forms[0];
    if (b >= 2 && b <= 4) return forms[1];
    return forms[2];
  }

  /** Длительность в минутах человеческим языком. */
  function minutes(value, openEnded) {
    if (!isFinite(value)) return "—";
    const prefix = openEnded ? "≥ " : "";
    if (value < 1 / 60) return "нет";
    if (value < 60) return prefix + num(value, value < 10 ? 1 : 0) + " мин";
    const h = Math.floor(value / 60), m = Math.round(value % 60);
    return prefix + h + " ч" + (m ? " " + m + " мин" : "");
  }

  /** Показатель степени человеческой записью: 1,0965·10⁻³ вместо 1.0965e-3. */
  function sci(value, digits = 4) {
    if (!isFinite(value) || value === 0) return num(value, digits);
    const exp = Math.floor(Math.log10(Math.abs(value)));
    const mantissa = value / 10 ** exp;
    const sup = String(exp).replace("-", "\u207B")
      .replace(/[0-9]/g, d => "\u2070\u00B9\u00B2\u00B3\u2074\u2075\u2076\u2077\u2078\u2079"[Number(d)]);
    return num(mantissa, digits) + "\u00B7" + "10" + sup;
  }

  /** Координаты точки словами: 68,5° с. ш., 141,2° в. д. */
  function latLon(point) {
    if (!point) return "—";
    const ns = point.lat >= 0 ? "с. ш." : "ю. ш.";
    const ew = point.lon >= 0 ? "в. д." : "з. д.";
    return num(Math.abs(point.lat), 1) + "° " + ns + ", " +
           num(Math.abs(point.lon), 1) + "° " + ew;
  }

  App.fmt = { num, signed, auto, sci, plural, minutes, latLon,
              SAT_FORMS: ["спутник", "спутника", "спутников"] };
})();
