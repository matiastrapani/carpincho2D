/**
 * services/engines/modify/BlendCurveEngine.js
 * Motor geométrico puro para generar curvas puente (BlendCrv / Empalmar)
 * como BSplineEntity entre los extremos de dos entidades abiertas,
 * soportando continuidades C0, C1 y C2 sin alterar las originales.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import {
  evaluateBSpline,
  evaluateBSplineDerivative,
  buildClampedUniformKnots
} from '../curves/BSplineMath.js';

const EPS = 1e-6;

function normalizeVec(v) {
  const len = Math.hypot(v.x, v.y);
  if (len <= EPS) return { x: 1, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

export function isBlendableEntity(entityOrItem) {
  const item = BaseEntity.toPaperItem(entityOrItem);
  if (!item || item.visible === false) return false;
  if (item.className === 'Raster' || item.data?.isImageEntity || item.data?.isPointEntity) return false;
  if (item.closed || item.data?.isCircleEntity || item.data?.isEllipseEntity) return false;
  if (item.data?.isBSpline && Array.isArray(item.data?.controlPoints) && item.data.controlPoints.length >= 2) {
    return true;
  }
  return Array.isArray(item.segments) && item.segments.length >= 2;
}

/**
 * Extrae posición, tangente unitaria saliente (hacia afuera de la curva)
 * y segunda derivada (curvatura * normal) en el extremo más cercano a hitPoint.
 */
export function extractEndpointKinematics(paperInst, item, hitPoint, { forceIsStart = null } = {}) {
  if (!item || (!hitPoint && typeof forceIsStart !== 'boolean')) return null;

  const p0 = item.firstSegment?.point;
  const p1 = item.lastSegment?.point;
  if (!p0 || !p1) return null;

  const isStart = typeof forceIsStart === 'boolean'
    ? forceIsStart
    : (p0.getDistance(hitPoint) <= p1.getDistance(hitPoint));
  const endPt = isStart ? { x: p0.x, y: p0.y } : { x: p1.x, y: p1.y };

  // Caso 1: B-Spline nativa (exacta con De Boor)
  if (item.data?.isBSpline && Array.isArray(item.data.controlPoints)) {
    const cps = item.data.controlPoints;
    const knots = Array.isArray(item.data.knots) ? item.data.knots : null;
    const u = isStart ? 0 : 1;
    const sign = isStart ? -1 : 1;
    const d1Raw = evaluateBSplineDerivative(cps, u, { knots });
    const h = 1e-4;
    const d1Neighbor = evaluateBSplineDerivative(cps, isStart ? h : 1 - h, { knots });
    const d2Raw = {
      x: (d1Raw.x - d1Neighbor.x) / h * sign,
      y: (d1Raw.y - d1Neighbor.y) / h * sign
    };
    const speed = Math.hypot(d1Raw.x, d1Raw.y);
    const tangent = normalizeVec({ x: d1Raw.x * sign, y: d1Raw.y * sign });
    const secondDerivative = speed > EPS
      ? { x: d2Raw.x / (speed * speed), y: d2Raw.y / (speed * speed) }
      : { x: 0, y: 0 };

    return { point: endPt, tangent, secondDerivative, isStart };
  }

  // Caso 2: Arco circular analítico
  if (item.data?.isArcEntity && item.data.center && Number.isFinite(item.data.radius)) {
    const c = item.data.center;
    const r = Number(item.data.radius);
    const rx = endPt.x - c.x;
    const ry = endPt.y - c.y;
    const radLen = Math.hypot(rx, ry) || r || 1;
    const nx = rx / radLen;
    const ny = ry / radLen;

    const off = isStart ? 0 : item.length;
    const tPaper = item.getTangentAt(off);
    const sign = isStart ? -1 : 1;
    const tangent = tPaper
      ? normalizeVec({ x: tPaper.x * sign, y: tPaper.y * sign })
      : { x: -ny, y: nx };

    // Vector curvatura apuntando hacia el centro: -n / R
    const k = r > EPS ? 1 / r : 0;
    const secondDerivative = { x: -nx * k, y: -ny * k };
    return { point: endPt, tangent, secondDerivative, isStart };
  }

  // Caso 3: Path genérico (Línea, Polilínea, Bézier, Spline, Arco de elipse, PolyCurve)
  const len = Number(item.length) || 0;
  if (len <= EPS) return null;

  const sign = isStart ? -1 : 1;
  const off = isStart ? 0 : len;
  const tPaper = item.getTangentAt(off);
  const tangent = tPaper
    ? normalizeVec({ x: tPaper.x * sign, y: tPaper.y * sign })
    : { x: 1, y: 0 };

  // Segunda derivada por longitud de arco (vector curvatura = dT/ds)
  const ds = Math.min(len * 0.05, Math.max(1e-3, len * 1e-3));
  const tNear = item.getTangentAt(isStart ? ds : len - ds);
  let secondDerivative = { x: 0, y: 0 };
  if (tPaper && tNear && ds > EPS) {
    // dT/ds es invariante al sentido de recorrido (sign^2 = +1)
    secondDerivative = {
      x: (tPaper.x - tNear.x) / ds * sign,
      y: (tPaper.y - tNear.y) / ds * sign
    };
    // Si es tramo recto, asegurar curvatura 0 exacta
    const segCurve = isStart ? item.firstCurve : item.lastCurve;
    if (segCurve?.isStraight?.()) {
      secondDerivative = { x: 0, y: 0 };
    }
  }

  return { point: endPt, tangent, secondDerivative, isStart };
}

/**
 * Construye los puntos de control y nudos de la B-Spline cúbica puente
 * entre dos extremos kinemáticos (endA y endB).
 */
export function computeBlendBSpline(endA, endB, { continuity = 'c2', tension = 1 } = {}) {
  if (!endA || !endB) return null;
  const pA = endA.point;
  const pB = endB.point;
  const dist = Math.hypot(pB.x - pA.x, pB.y - pA.y);
  if (dist <= EPS) return null;

  const mode = String(continuity || 'c2').toLowerCase();

  // C0: Línea recta (2 puntos de control)
  if (mode === 'c0') {
    return {
      controlPoints: [{ x: pA.x, y: pA.y }, { x: pB.x, y: pB.y }],
      knots: buildClampedUniformKnots(2, 1)
    };
  }

  const tScale = Math.max(0.1, Number(tension) || 1);
  const s = (dist / 3) * tScale;

  // C1: B-Spline cúbica de 4 puntos de control (tangencia exacta en extremos)
  if (mode === 'c1') {
    const p0 = { x: pA.x, y: pA.y };
    const p1 = { x: pA.x + endA.tangent.x * s, y: pA.y + endA.tangent.y * s };
    const p2 = { x: pB.x + endB.tangent.x * s, y: pB.y + endB.tangent.y * s };
    const p3 = { x: pB.x, y: pB.y };
    return {
      controlPoints: [p0, p1, p2, p3],
      knots: buildClampedUniformKnots(4, 3)
    };
  }

  // C2: B-Spline cúbica de 6 puntos de control (4 interiores) con nudos [0,0,0,0, 1/3, 2/3, 1,1,1,1]
  // En los extremos de una B-Spline clamped uniforme de 6 pts:
  //   C'(0)  = 3 * (P1 - P0) / (u1 - 0)   => P1 = P0 + (u1/3) * C'(0)
  //   C''(0) = 6 * (P2 - 2*P1 + P0) / ...  => P2 = 2*P1 - P0 + scale * C''(0)
  const L = dist * tScale;
  const step = L / 3;
  const c2Factor = step * step * 0.5;

  const p0 = { x: pA.x, y: pA.y };
  const p1 = { x: pA.x + endA.tangent.x * step, y: pA.y + endA.tangent.y * step };
  const p2 = {
    x: 2 * p1.x - p0.x + endA.secondDerivative.x * c2Factor,
    y: 2 * p1.y - p0.y + endA.secondDerivative.y * c2Factor
  };

  const p5 = { x: pB.x, y: pB.y };
  const p4 = { x: pB.x + endB.tangent.x * step, y: pB.y + endB.tangent.y * step };
  const p3 = {
    x: 2 * p4.x - p5.x + endB.secondDerivative.x * c2Factor,
    y: 2 * p4.y - p5.y + endB.secondDerivative.y * c2Factor
  };

  return {
    controlPoints: [p0, p1, p2, p3, p4, p5],
    knots: [0, 0, 0, 0, 1 / 3, 2 / 3, 1, 1, 1, 1]
  };
}