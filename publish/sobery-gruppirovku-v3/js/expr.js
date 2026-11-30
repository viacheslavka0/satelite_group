/*
 * expr.js
 * Разбор и вычисление арифметических выражений для строки вычислений.
 *
 * Собственный разборщик, а не eval: страница не должна выполнять произвольный код,
 * который в неё ввели. Разрешены числа, скобки, четыре действия, возведение
 * в степень, список функций ниже и переменные, которые передаются снаружи.
 *
 * Соглашения, выбранные под аудиторию:
 *   — разделитель дробной части и запятая, и точка: «1,5» и «1.5» одно и то же;
 *   — аргументы функций разделяются точкой с запятой, как в русском Excel:
 *     max(3; 5). Запятая занята дробной частью;
 *   — тригонометрия работает в ГРАДУСАХ, потому что все углы в этой программе
 *     заданы в градусах. Смешивать радианы и градусы в учебном инструменте —
 *     главный источник неверных ответов.
 */
"use strict";

(function () {
  const DEG = Math.PI / 180;

  /** Разрешённые функции. Всё, чего здесь нет, вызовет понятную ошибку. */
  const FUNCTIONS = {
    sin:   { arity: 1, fn: x => Math.sin(x * DEG),  help: "синус, угол в градусах" },
    cos:   { arity: 1, fn: x => Math.cos(x * DEG),  help: "косинус, угол в градусах" },
    tan:   { arity: 1, fn: x => Math.tan(x * DEG),  help: "тангенс, угол в градусах" },
    asin:  { arity: 1, fn: x => Math.asin(x) / DEG, help: "арксинус, результат в градусах" },
    acos:  { arity: 1, fn: x => Math.acos(x) / DEG, help: "арккосинус, результат в градусах" },
    atan:  { arity: 1, fn: x => Math.atan(x) / DEG, help: "арктангенс, результат в градусах" },
    sqrt:  { arity: 1, fn: Math.sqrt,               help: "квадратный корень" },
    lg:    { arity: 1, fn: Math.log10,              help: "десятичный логарифм" },
    ln:    { arity: 1, fn: Math.log,                help: "натуральный логарифм" },
    log2:  { arity: 1, fn: Math.log2,               help: "логарифм по основанию 2" },
    exp:   { arity: 1, fn: Math.exp,                help: "экспонента" },
    abs:   { arity: 1, fn: Math.abs,                help: "модуль" },
    round: { arity: 1, fn: Math.round,              help: "округление" },
    floor: { arity: 1, fn: Math.floor,              help: "округление вниз" },
    ceil:  { arity: 1, fn: Math.ceil,               help: "округление вверх" },
    min:   { arity: 2, fn: Math.min,                help: "меньшее из двух: min(3; 5)" },
    max:   { arity: 2, fn: Math.max,                help: "большее из двух: max(3; 5)" },
    dB:    { arity: 1, fn: x => 10 * Math.log10(x), help: "перевод отношения в децибелы: dB(2) = 3,01" },
    times: { arity: 1, fn: x => Math.pow(10, x / 10), help: "перевод децибел в отношение: times(3) = 2,00" }
  };

  /* Имена ищутся только среди своих: иначе «constructor» или «toString»
     нашлись бы через прототип и дали бы невнятную ошибку вместо понятной. */
  const has = (object, name) => Object.prototype.hasOwnProperty.call(object, name);

  /** Встроенные постоянные: доступны всегда, даже без переменных модели. */
  const CONSTANTS = { pi: Math.PI, e: Math.E };

  /* ---------- Разбиение на лексемы ---------- */

  function tokenize(source) {
    const tokens = [];
    let i = 0;
    while (i < source.length) {
      const ch = source[i];

      if (/\s/.test(ch)) { i++; continue; }

      if (/[0-9]/.test(ch) || ((ch === "." || ch === ",") && /[0-9]/.test(source[i + 1] || ""))) {
        let j = i, seenSep = false, seenExp = false;
        while (j < source.length) {
          const c = source[j];
          if (/[0-9]/.test(c)) { j++; continue; }
          if ((c === "." || c === ",") && !seenSep && !seenExp) { seenSep = true; j++; continue; }
          if ((c === "e" || c === "E") && !seenExp && /[0-9+\-]/.test(source[j + 1] || "")) {
            seenExp = true; j++;
            if (source[j] === "+" || source[j] === "-") j++;
            continue;
          }
          break;
        }
        const text = source.slice(i, j).replace(",", ".");
        const value = Number(text);
        if (!isFinite(value)) throw { message: "не похоже на число: «" + source.slice(i, j) + "»", at: i };
        tokens.push({ type: "num", value, at: i });
        i = j;
        continue;
      }

      if (/[A-Za-zА-Яа-я_]/.test(ch)) {
        let j = i;
        while (j < source.length && /[A-Za-zА-Яа-я0-9_]/.test(source[j])) j++;
        tokens.push({ type: "name", value: source.slice(i, j), at: i });
        i = j;
        continue;
      }

      if ("+-*/^();".includes(ch)) { tokens.push({ type: ch, at: i }); i++; continue; }
      if (ch === "·" || ch === "×") { tokens.push({ type: "*", at: i }); i++; continue; }
      if (ch === "−" || ch === "–") { tokens.push({ type: "-", at: i }); i++; continue; }
      if (ch === ":") { tokens.push({ type: "/", at: i }); i++; continue; }

      throw { message: "непонятный символ «" + ch + "»", at: i };
    }
    return tokens;
  }

  /* ---------- Разбор ----------
   * выражение := слагаемое (('+'|'-') слагаемое)*
   * слагаемое := унарное (('*'|'/') унарное)*
   * унарное   := ('-'|'+') унарное | степень
   * степень   := первичное ('^' унарное)?
   * первичное := число | имя | имя '(' аргументы ')' | '(' выражение ')'
   *
   * Степень стоит ниже унарного минуса, поэтому −2^2 = −4, как в математике,
   * а не (−2)^2 = 4. Правая рекурсия в степени даёт 2^3^2 = 2^9 и работающее 2^−3.
   */
  function parse(tokens, vars) {
    let pos = 0;
    const peek = () => tokens[pos];
    const eat = type => {
      const t = tokens[pos];
      if (!t || t.type !== type) {
        throw { message: type === ")" ? "не хватает закрывающей скобки" : "ожидалось «" + type + "»",
                at: t ? t.at : null };
      }
      pos++;
      return t;
    };

    function expression() {
      let value = addend();
      while (peek() && (peek().type === "+" || peek().type === "-")) {
        const op = tokens[pos++].type;
        const rhs = addend();
        value = op === "+" ? value + rhs : value - rhs;
      }
      return value;
    }

    function addend() {
      let value = unary();
      while (peek() && (peek().type === "*" || peek().type === "/")) {
        const op = tokens[pos++].type;
        const rhs = unary();
        if (op === "/" && rhs === 0) throw { message: "деление на ноль", at: tokens[pos - 1].at };
        value = op === "*" ? value * rhs : value / rhs;
      }
      return value;
    }

    function unary() {
      if (peek() && peek().type === "-") { pos++; return -unary(); }
      if (peek() && peek().type === "+") { pos++; return unary(); }
      return power();
    }

    function power() {
      const base = primary();
      if (peek() && peek().type === "^") { pos++; return Math.pow(base, unary()); }
      return base;
    }

    function primary() {
      const t = peek();
      if (!t) throw { message: "выражение оборвалось", at: null };

      if (t.type === "num") { pos++; return t.value; }

      if (t.type === "(") { pos++; const v = expression(); eat(")"); return v; }

      if (t.type === "name") {
        pos++;
        const name = t.value;
        if (peek() && peek().type === "(") {
          if (!has(FUNCTIONS, name)) throw { message: "нет такой функции: «" + name + "»", at: t.at };
          const fn = FUNCTIONS[name];
          pos++;
          const args = [expression()];
          while (peek() && peek().type === ";") { pos++; args.push(expression()); }
          eat(")");
          if (args.length !== fn.arity) {
            throw { message: "функции «" + name + "» нужно аргументов: " + fn.arity +
                             (fn.arity > 1 ? " (разделять точкой с запятой)" : ""), at: t.at };
          }
          return fn.fn.apply(null, args);
        }
        if (has(vars, name)) return vars[name];
        if (has(CONSTANTS, name)) return CONSTANTS[name];
        if (has(FUNCTIONS, name)) {
          throw { message: "«" + name + "» — это функция, после неё нужны скобки", at: t.at };
        }
        throw { message: "неизвестная величина: «" + name + "»", at: t.at };
      }

      throw { message: "здесь ожидалось число или величина", at: t.at };
    }

    const value = expression();
    if (pos < tokens.length) {
      throw { message: "лишнее в конце выражения", at: tokens[pos].at };
    }
    return value;
  }

  /**
   * Вычисляет выражение.
   * @returns {{ok: true, value: number}} либо {{ok: false, error: string, at: number|null}}
   */
  function evaluate(source, vars) {
    if (!source || !source.trim()) return { ok: false, error: "", at: null, empty: true };
    try {
      const value = parse(tokenize(source), vars || {});
      if (!isFinite(value)) {
        return { ok: false, error: "получилось не число: проверьте корень или логарифм от отрицательного", at: null };
      }
      return { ok: true, value };
    } catch (e) {
      if (e && e.message) return { ok: false, error: e.message, at: e.at === undefined ? null : e.at };
      return { ok: false, error: "выражение не разобрано", at: null };
    }
  }

  App.expr = { evaluate, FUNCTIONS, CONSTANTS };
})();
