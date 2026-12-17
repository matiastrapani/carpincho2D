/**
 * services/engines/osnap/TangentMath.js - Helpers geométricos puros para cálculo de tangencia.
 */

const TWO_PI = Math.PI * 2;

export function shortestAngleDiff(a, b) {
  let diff = Math.abs(a - b) % TWO_PI;
  if (diff > Math.PI) diff = TWO_PI - diff;
  return diff;
}

export function getCurveOffsetAtTime(curve, t, curveLength) {
  if (t <= 1e-9) return 0;
  if (t >= 1 - 1e-9) return curveLength;
  const part = curve.getPart(0, t);
  return part ? part.length : t * curveLength;
}

export function isTrulyCurved(curve) {
  if (!curve) return false;
  const len = curve.length || 0;
  if (len <= 1e-6) return false;

  if (typeof curve.isLinear === 'function' && curve.isLinear()) return false;

  const h1 = curve.handle1;
  const h2 = curve.handle2;
  const h1Len = h1 ? Math.hypot(h1.x, h1.y) : 0;
  const h2Len = h2 ? Math.hypot(h2.x, h2.y) : 0;
  if (h1Len <= 1e-6 && h2Len <= 1e-6) return false;

  if (typeof curve.isStraight === 'function' && curve.isStraight()) return false;

  const p1 = curve.point1;
  const p2 = curve.point2;
  const cx = p2.x - p1.x;
  const cy = p2.y - p1.y;
  const chordLen = Math.hypot(cx, cy);
  if (chordLen <= 1e-6) return false;

  const ux = cx / chordLen;
  const uy = cy / chordLen;

  if (h1Len > 1e-6) {
    const cross1 = Math.abs(h1.x * uy - h1.y * ux);
    const dot1 = h1.x * ux + h1.y * uy;
    if (cross1 > 1e-5 || dot1 < -1e-5 || dot1 > chordLen + 1e-5) return true;
  }

  if (h2Len > 1e-6) {
    const cross2 = Math.abs(h2.x * uy - h2.y * ux);
    const dot2 = -(h2.x * ux + h2.y * uy);
    if (cross2 > 1e-5 || dot2 < -1e-5 || dot2 > chordLen + 1e-5) return true;
  }

  return false;
}
