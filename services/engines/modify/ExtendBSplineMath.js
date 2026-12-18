/**
 * services/engines/modify/ExtendBSplineMath.js
 * Extensión paramétrica (suave y lineal) para entidades BSplineEntity preservando
 * el polígono de control y el vector de nudos.
 */

import { BSplineEntity } from '../../../entities/BSplineEntity.js';
import {
  buildClampedUniformKnots,
  evaluateBSplineDerivative,
  getEffectiveDegree
} from '../curves/BSplineMath.js';
import {
  computeBezierExtensionSegment,
  solveBezierFactorForArcLength
} from './ExtendBezierMath.js';

function clonePoints(points = []) {
  return points.map((pt) => ({ x: Number(pt.x), y: Number(pt.y) }));
}

function lerpPt(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function computeBSplineExtendInfo(paperInst, pathItem, clickPt, { forceIsStart = null } = {}) {
  if (!paperInst || !pathItem || pathItem.closed) return null;
  const cps = pathItem.data?.controlPoints;
  if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) return null;

  const knots = Array.isArray(pathItem.data?.knots) ? pathItem.data.knots.slice() : null;
  const startPt = pathItem.firstSegment.point.clone();
  const endPt = pathItem.lastSegment.point.clone();

  const nearestLoc = pathItem.getNearestLocation(clickPt);
  const isStart = typeof forceIsStart === 'boolean'
    ? forceIsStart
    : ((nearestLoc && pathItem.length > 0)
        ? nearestLoc.offset < (pathItem.length * 0.5)
        : startPt.getDistance(clickPt) < endPt.getDistance(clickPt));

  const uEnd = isStart ? 0 : 1;
  const rawDeriv = evaluateBSplineDerivative(cps, uEnd, { knots });
  const derivLen = Math.hypot(rawDeriv.x, rawDeriv.y);
  let dirVector;

  if (derivLen > 1e-6) {
    const sign = isStart ? -1 : 1;
    dirVector = new paperInst.Point((rawDeriv.x / derivLen) * sign, (rawDeriv.y / derivLen) * sign);
  } else {
    const segFixed = isStart ? cps[1] : cps[cps.length - 2];
    const segMoving = isStart ? cps[0] : cps[cps.length - 1];
    const chord = new paperInst.Point(segMoving.x - segFixed.x, segMoving.y - segFixed.y);
    dirVector = chord.length > 1e-6 ? chord.normalize() : new paperInst.Point(1, 0);
  }

  // Controles del tramo Bézier extremo para extrapolación suave exacta (sin deformar la curva original)
  const lastSegIdx = pathItem.segments.length - 1;
  const segFixed = isStart ? pathItem.segments[1] : pathItem.segments[lastSegIdx - 1];
  const segMoving = isStart ? pathItem.segments[0] : pathItem.segments[lastSegIdx];
  const p0 = isStart ? segMoving.point.clone() : segFixed.point.clone();
  const p1 = isStart ? p0.add(segMoving.handleOut) : p0.add(segFixed.handleOut);
  const p3 = isStart ? segFixed.point.clone() : segMoving.point.clone();
  const p2 = isStart ? p3.add(segFixed.handleIn) : p3.add(segMoving.handleIn);
  const rawTan = isStart ? p0.subtract(p1) : p3.subtract(p2);
  const tangentSpeed = rawTan.length > 1e-4 ? 3 * rawTan.length : 1;

  const pDeg = getEffectiveDegree(cps.length);
  const baseKnots = knots && knots.length === cps.length + pDeg + 1
    ? knots
    : buildClampedUniformKnots(cps.length, pDeg);

  return {
    path: pathItem,
    isBSpline: true,
    isBezier: false,
    isSingular: false,
    isStart,
    startPt,
    endPt,
    dirVector,
    tangentVector: dirVector.clone(),
    tangentSpeed,
    endBezierControls: { P0: p0, P1: p1, P2: p2, P3: p3 },
    initialState: {
      closed: false,
      controlPoints: clonePoints(cps),
      knots: baseKnots
    },
    pendingState: null
  };
}

export function computeBSplineExtensionState(extendInfo, mode, dist, { exactArcLength = false } = {}) {
  const d = Math.max(0, Number(dist) || 0);
  const baseCps = clonePoints(extendInfo.initialState.controlPoints);
  const baseKnots = extendInfo.initialState.knots.slice();
  const p = 3;

  const anchorPt = extendInfo.isStart ? extendInfo.startPt : extendInfo.endPt;
  const dir = extendInfo.dirVector;

  if (d <= 1e-6) {
    return {
      closed: false,
      controlPoints: baseCps,
      knots: baseKnots,
      tipPt: anchorPt.clone(),
      addedLength: 0
    };
  }

  const tipPt = anchorPt.add(dir.multiply(d));
  let nextCps = baseCps.slice();
  let nextKnots = null;
  let previewBezierSeg = null;
  let finalTipPt = tipPt;

  if (mode === 'line') {
    const a = { x: anchorPt.x, y: anchorPt.y };
    const b = { x: tipPt.x, y: tipPt.y };
    const extCps = [];
    if (extendInfo.isStart) {
      extCps.push(b, lerpPt(b, a, 1 / 3), lerpPt(b, a, 2 / 3));
    } else {
      extCps.push(lerpPt(a, b, 1 / 3), lerpPt(a, b, 2 / 3), b);
    }
    nextCps = extendInfo.isStart ? [...extCps, ...baseCps] : [...baseCps, ...extCps];

    const origInterior = baseKnots.slice(p + 1, baseKnots.length - (p + 1));
    const newSpan = 1 / Math.max(1, Math.ceil(baseCps.length - p));
    const totalSpan = 1 + newSpan;
    if (extendInfo.isStart) {
      const join = newSpan / totalSpan;
      nextKnots = [0, 0, 0, 0, join, join, join];
      for (const u of origInterior) nextKnots.push((u + newSpan) / totalSpan);
      nextKnots.push(1, 1, 1, 1);
    } else {
      nextKnots = [0, 0, 0, 0];
      for (const u of origInterior) nextKnots.push(u / totalSpan);
      const join = 1 / totalSpan;
      nextKnots.push(join, join, join, 1, 1, 1, 1);
    }
  } else {
    // Modo 'smooth': extrapola el último tramo Bézier cúbico conservando la curvatura exacta
    // y sin modificar ni un píxel de la B-Spline original (misma lógica que Rhino Extend Smooth).
    const paperInst = extendInfo.path?._project?._scope || null;
    const k = exactArcLength && paperInst
      ? solveBezierFactorForArcLength(paperInst, extendInfo.endBezierControls, extendInfo.isStart, d)
      : 1 + (d / (extendInfo.tangentSpeed || 1));

    const bez = computeBezierExtensionSegment(extendInfo.endBezierControls, extendInfo.isStart, k);
    previewBezierSeg = bez;

    const c1 = { x: bez.startPt.x + bez.handleOut.x, y: bez.startPt.y + bez.handleOut.y };
    const c2 = { x: bez.endPt.x + bez.handleIn.x, y: bez.endPt.y + bez.handleIn.y };
    const end = { x: bez.endPt.x, y: bez.endPt.y };
    finalTipPt = new anchorPt.constructor(end.x, end.y);

    const origInterior = baseKnots.slice(p + 1, baseKnots.length - (p + 1));
    const newSpan = 1 / Math.max(1, Math.ceil(baseCps.length - p));
    const totalSpan = 1 + newSpan;

    if (extendInfo.isStart) {
      nextCps = [end, c2, c1, ...baseCps];
      const join = newSpan / totalSpan;
      nextKnots = [0, 0, 0, 0, join, join, join];
      for (const u of origInterior) nextKnots.push((u + newSpan) / totalSpan);
      nextKnots.push(1, 1, 1, 1);
    } else {
      nextCps = [...baseCps, c1, c2, end];
      nextKnots = [0, 0, 0, 0];
      for (const u of origInterior) nextKnots.push(u / totalSpan);
      const join = 1 / totalSpan;
      nextKnots.push(join, join, join, 1, 1, 1, 1);
    }
  }

  return {
    closed: false,
    controlPoints: nextCps,
    knots: Array.isArray(nextKnots) && nextKnots.length === nextCps.length + p + 1 ? nextKnots : null,
    tipPt: finalTipPt,
    addedLength: d,
    previewBezierSeg
  };
}

export function applyBSplineExtensionState(paperInst, pathItem, state) {
  if (!paperInst || !pathItem || !state || !Array.isArray(state.controlPoints)) return;
  const cps = clonePoints(state.controlPoints);
  const closed = Boolean(state.closed) && cps.length >= 3;
  const knots = Array.isArray(state.knots) ? state.knots.slice() : null;

  pathItem.data.controlPoints = cps;
  pathItem.data.closed = closed;
  if (knots) {
    pathItem.data.knots = knots;
  } else {
    delete pathItem.data.knots;
  }

  const segments = BSplineEntity._buildSegmentsFromControlPoints(paperInst, cps, { closed, knots });
  pathItem.removeSegments();
  pathItem.closed = closed;
  pathItem.addSegments(segments);
}
