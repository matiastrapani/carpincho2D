/**
 * services/input/MathExpressionEvaluator.js
 * Evaluador aritmético seguro por descenso recursivo (sin eval / Function).
 * Soporta: +, -, *, /, paréntesis anidados, decimales y signos unarios.
 */

const MATH_EXPR_PATTERN = /^[\d\s+\-*/().]+$/;

/**
 * Verifica si una cadena contiene únicamente caracteres válidos de una expresión aritmética.
 * @param {string} raw
 * @returns {boolean}
 */
export function isMathExpressionCandidate(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return false;
  return MATH_EXPR_PATTERN.test(s) && /\d/.test(s);
}

/**
 * Evalúa una expresión aritmética básica de forma segura.
 * Devuelve un número finito o null si la expresión es inválida (ej. sintaxis rota o división por cero).
 * @param {string} raw
 * @returns {number|null}
 */
export function evaluateMathExpression(raw) {
  const input = String(raw ?? '').trim();
  if (!isMathExpressionCandidate(input)) return null;

  let pos = 0;

  const skipSpaces = () => {
    while (pos < input.length && /\s/.test(input[pos])) pos++;
  };

  const parseExpression = () => {
    let value = parseTerm();
    if (value === null) return null;

    while (true) {
      skipSpaces();
      const ch = input[pos];
      if (ch === '+' || ch === '-') {
        pos++;
        const right = parseTerm();
        if (right === null) return null;
        value = ch === '+' ? value + right : value - right;
      } else {
        break;
      }
    }
    return Number.isFinite(value) ? value : null;
  };

  const parseTerm = () => {
    let value = parseFactor();
    if (value === null) return null;

    while (true) {
      skipSpaces();
      const ch = input[pos];
      if (ch === '*' || ch === '/') {
        pos++;
        const right = parseFactor();
        if (right === null) return null;
        if (ch === '/') {
          if (right === 0) return null;
          value /= right;
        } else {
          value *= right;
        }
      } else {
        break;
      }
    }
    return Number.isFinite(value) ? value : null;
  };

  const parseFactor = () => {
    skipSpaces();
    if (pos >= input.length) return null;

    const ch = input[pos];
    if (ch === '+') {
      pos++;
      return parseFactor();
    }
    if (ch === '-') {
      pos++;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (ch === '(') {
      pos++;
      const inner = parseExpression();
      skipSpaces();
      if (inner === null || input[pos] !== ')') return null;
      pos++;
      return inner;
    }

    const start = pos;
    let hasDot = false;
    while (pos < input.length) {
      const c = input[pos];
      if (c >= '0' && c <= '9') {
        pos++;
      } else if (c === '.' && !hasDot) {
        hasDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (pos === start) return null;
    const numStr = input.slice(start, pos);
    if (numStr === '.') return null;
    const num = Number(numStr);
    return Number.isFinite(num) ? num : null;
  };

  const result = parseExpression();
  skipSpaces();
  if (result === null || pos !== input.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}
