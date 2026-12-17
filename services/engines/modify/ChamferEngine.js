/**
 * services/engines/ChamferEngine.js
 * Motor geométrico puro para calcular chaflanes (biseles rectos) entre dos entidades
 * (líneas, polilíneas, curvas, arcos circulares y arcos elípticos).
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { solveConnectOperation } from './ConnectEngine.js';
import {
  CHAMFER_EPS as EPS,
  buildLegTrack,
  buildSubPathSegmentsBetweenPoints
} from './ChamferTrackHelper.js';
import {
  computeChamferDistanceFromCursor,
  solveSecondDistanceByAngle,
  computeChamferAngleFromCursor as computeChamferAngleFromCursorMath,
  solveSymmetricDistanceForWidth as solveSymmetricDistanceForWidthMath
} from './ChamferSolverMath.js';
import { evaluateLegAtDistance } from './ChamferLegEvaluator.js';

export {
  buildSubPathSegmentsBetweenPoints,
  computeChamferDistanceFromCursor,
  evaluateLegAtDistance
};

export function prepareChamferCorner(paperInst, firstTarget, secondTarget, activeIndex = 0) {
  const connectSol = solveConnectOperation(paperInst, firstTarget, secondTarget, {
    activeIndex,
    allowExtend: true,
    allowTrim: true
  });
  if (!connectSol?.ok) {
    return { ok: false, error: connectSol?.error || 'noIntersection' };
  }

  const itemA = BaseEntity.toPaperItem(firstTarget.entity);
  const itemB = BaseEntity.toPaperItem(secondTarget.entity);
  const [mutA, mutB] = connectSol.mutations;

  const legA = buildLegTrack(paperInst, itemA, mutA, connectSol.vertex, firstTarget.hitPoint);
  const legB = buildLegTrack(paperInst, itemB, mutB, connectSol.vertex, secondTarget.hitPoint);
  if (!legA || !legB) {
    legA?.trackPath?.remove?.();
    legA?.extendedTrackPath?.remove?.();
    legB?.trackPath?.remove?.();
    legB?.extendedTrackPath?.remove?.();
    return { ok: false, error: 'noIntersection' };
  }

  const sampleStep = Math.max(1e-3, Math.min(1, legA.availableLength * 0.25, legB.availableLength * 0.25));
  const ptA1 = evaluateLegAtDistance(paperInst, legA, sampleStep).cutPt;
  const ptB1 = evaluateLegAtDistance(paperInst, legB, sampleStep).cutPt;
  const dirA = ptA1.subtract(connectSol.vertex);
  const dirB = ptB1.subtract(connectSol.vertex);
  const unitA = dirA.length > 1e-6 ? dirA.normalize() : new paperInst.Point(1, 0);
  const unitB = dirB.length > 1e-6 ? dirB.normalize() : new paperInst.Point(0, 1);

  return {
    ok: true,
    vertex: connectSol.vertex.clone(),
    total: connectSol.total,
    activeIndex: connectSol.activeIndex,
    legA,
    legB,
    unitA,
    unitB,
    dispose() {
      legA.trackPath?.remove?.();
      if (legA.extendedTrackPath !== legA.trackPath) legA.extendedTrackPath?.remove?.();
      legB.trackPath?.remove?.();
      if (legB.extendedTrackPath !== legB.trackPath) legB.extendedTrackPath?.remove?.();
    }
  };
}

export function computeChamferAngleFromCursor(paperInst, corner, d1, cursorPt) {
  return computeChamferAngleFromCursorMath(paperInst, corner, d1, cursorPt, evaluateLegAtDistance);
}

export function solveSymmetricDistanceForWidth(paperInst, corner, targetWidth) {
  return solveSymmetricDistanceForWidthMath(paperInst, corner, targetWidth, evaluateLegAtDistance);
}

function applyLegOperationFilter(evalLeg, { allowTrim = true, allowExtend = true } = {}) {
  if (!evalLeg || !evalLeg.mutation || evalLeg.mutation.kind === 'intact') {
    return evalLeg;
  }
  const trimBlocked = evalLeg.opKind === 'trim' && !allowTrim;
  const extendBlocked = evalLeg.opKind === 'extend' && !allowExtend;
  const blocked = trimBlocked || extendBlocked;
  if (!blocked) return evalLeg;

  return {
    ...evalLeg,
    opKind: 'intact',
    // Si Extender=No impide alcanzar la esquina, marcar inválido (rubber roja)
    isValid: trimBlocked ? evalLeg.isValid : false,
    mutation: {
      kind: 'intact',
      entity: evalLeg.mutation.entity
    }
  };
}

export function evaluateChamferSolution(paperInst, corner, paramsOrDistance = 0) {
  if (!corner?.ok) return null;

  const opts = typeof paramsOrDistance === 'number'
    ? { mode: 'symmetric', distance: paramsOrDistance }
    : (paramsOrDistance || {});

  const mode = opts.mode || 'symmetric';
  const allowTrim = opts.allowTrim !== false;
  const allowExtend = opts.allowExtend !== false;

  let d1 = 0;
  let d2 = 0;
  let angleDeg = null;
  let requestedWidth = null;
  let extraInvalid = false;

  if (mode === 'twoDistances') {
    d1 = Math.max(0, Number(opts.distance1) || 0);
    d2 = Math.max(0, Number(opts.distance2) || 0);
  } else if (mode === 'angle') {
    d1 = Math.max(0, Number(opts.distance1) || 0);
    angleDeg = Math.max(0.1, Math.min(179.9, Number(opts.angleDeg) || 45));
    const solvedD2 = solveSecondDistanceByAngle(paperInst, corner, d1, angleDeg, evaluateLegAtDistance);
    if (solvedD2 === null) {
      d2 = 0;
      extraInvalid = true;
    } else {
      d2 = solvedD2;
    }
  } else if (mode === 'width') {
    requestedWidth = Math.max(0, Number(opts.width) || 0);
    const solved = solveSymmetricDistanceForWidth(paperInst, corner, requestedWidth);
    d1 = solved.distance;
    d2 = solved.distance;
    extraInvalid = solved.unreachable;
  } else {
    const cleanD = Math.max(0, Number(opts.distance) || 0);
    d1 = cleanD;
    d2 = cleanD;
  }

  const rawEvalA = evaluateLegAtDistance(paperInst, corner.legA, d1);
  const rawEvalB = evaluateLegAtDistance(paperInst, corner.legB, d2);
  const evalA = applyLegOperationFilter(rawEvalA, { allowTrim, allowExtend });
  const evalB = applyLegOperationFilter(rawEvalB, { allowTrim, allowExtend });

  const chamferLength = evalA.cutPt.getDistance(evalB.cutPt);
  const isConnectMode = d1 <= EPS && d2 <= EPS && !extraInvalid;
  const isValid = isConnectMode
    ? true
    : (!extraInvalid && evalA.isValid && evalB.isValid && chamferLength > EPS);

  return {
    mode,
    distance: d1,
    distance1: d1,
    distance2: d2,
    angleDeg,
    requestedWidth,
    isConnectMode,
    cutPtA: evalA.cutPt,
    cutPtB: evalB.cutPt,
    chamferLength,
    isValid,
    legA: evalA,
    legB: evalB,
    mutations: [evalA.mutation, evalB.mutation]
  };
}