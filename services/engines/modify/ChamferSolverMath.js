/**
 * services/engines/modify/ChamferSolverMath.js
 * Matemática pura de distancias, ángulos y anchos para ChamferEngine.
 */

import { ArcEntity } from '../../../entities/ArcEntity.js';
import { intersectEllipseWithPath } from './EllipseIntersectionMath.js';
import {
  CHAMFER_EPS as EPS,
  CHAMFER_FAR_EXTENSION as FAR_EXTENSION,
  resolveArcLegOrientation
} from './ChamferTrackHelper.js';

export function computeChamferDistanceFromCursor(corner, cursorPt) {
  if (!corner?.ok || !cursorPt) return 0;
  const { vertex, legA, legB, unitA, unitB } = corner;
  const rel = cursorPt.subtract(vertex);

  let bisector = unitA.add(unitB);
  if (bisector.length <= 1e-6) {
    bisector = new vertex.constructor(-unitA.y, unitA.x);
  } else {
    bisector = bisector.normalize();
  }

  const projOnBisector = rel.dot(bisector);
  if (projOnBisector <= 0) {
    return 0;
  }

  const pathA = legA.extendedTrackPath;
  const pathB = legB.extendedTrackPath;
  const locA = pathA.getNearestLocation(cursorPt);
  const locB = pathB.getNearestLocation(cursorPt);
  const distToA = locA ? locA.point.getDistance(cursorPt) : Infinity;
  const distToB = locB ? locB.point.getDistance(cursorPt) : Infinity;

  let projBranchDist = 0;
  if (distToA <= distToB && locA) {
    projBranchDist = Math.max(0, legA.vertexAtStart ? locA.offset : (pathA.length - locA.offset));
  } else if (locB) {
    projBranchDist = Math.max(0, legB.vertexAtStart ? locB.offset : (pathB.length - locB.offset));
  }

  const crossAB = unitA.cross(unitB);
  const crossARel = unitA.cross(rel);
  const crossRelB = rel.cross(unitB);
  const insideV = Math.abs(crossAB) > 1e-5 &&
    (crossAB > 0 ? (crossARel >= 0 && crossRelB >= 0) : (crossARel <= 0 && crossRelB <= 0));

  if (insideV) {
    const cosHalf = Math.max(0.15, Math.abs(unitA.dot(bisector)));
    const bisectorDist = projOnBisector / cosHalf;
    const isCurved = Boolean(legA.item?.data?.isArcEntity || legB.item?.data?.isArcEntity ||
      legA.item?.data?.isEllipticalArcEntity || legB.item?.data?.isEllipticalArcEntity);
    return isCurved ? Math.max(bisectorDist, projBranchDist) : bisectorDist;
  }

  return projBranchDist;
}

export function computeLegTangentTowardVertex(paperInst, leg, distance, evaluateLegAtDistanceFn) {
  const d = Math.max(0, distance);
  const epsStep = Math.max(1e-3, Math.min(0.25, leg.availableLength * 0.05 || 0.25));
  if (d > epsStep) {
    const ptPrev = evaluateLegAtDistanceFn(paperInst, leg, d - epsStep).cutPt;
    const ptCurr = evaluateLegAtDistanceFn(paperInst, leg, d).cutPt;
    const v = ptPrev.subtract(ptCurr);
    if (v.length > 1e-7) return v.normalize();
  }
  const pt0 = evaluateLegAtDistanceFn(paperInst, leg, d).cutPt;
  const ptNext = evaluateLegAtDistanceFn(paperInst, leg, d + epsStep).cutPt;
  const v = pt0.subtract(ptNext);
  return v.length > 1e-7 ? v.normalize() : new paperInst.Point(1, 0);
}

export function resolveDistanceAlongLegFromPoint(leg, pt) {
  if (leg.isClosed) {
    const loc = leg.trackPath.getNearestLocation(pt);
    if (!loc) return 0;
    const len = leg.trackPath.length;
    return leg.goForward
      ? (loc.offset - leg.vOffset + len) % len
      : (leg.vOffset - loc.offset + len) % len;
  }
  if (leg.item?.data?.isArcEntity) {
    const { centerPt, radius, anticlockwise } = leg.item.data;
    const acw = Boolean(anticlockwise);
    const { vAngle, movingTowardEnd } = resolveArcLegOrientation(
      leg.item.data, leg.baseMutation, leg.vertexPt, leg.hitPt
    );
    const ptAng = ArcEntity.normalizeAngle(
      Math.atan2(pt.y - centerPt.y, pt.x - centerPt.x) * (180 / Math.PI)
    );
    const sweepDeg = movingTowardEnd
      ? ArcEntity.computeSweep(vAngle, ptAng, acw)
      : ArcEntity.computeSweep(ptAng, vAngle, acw);
    return (sweepDeg * Math.PI * radius) / 180;
  }
  const path = leg.extendedTrackPath;
  const loc = path.getNearestLocation(pt);
  if (!loc) return 0;
  const d = leg.vertexAtStart ? loc.offset : (path.length - loc.offset);
  return Math.max(0, d);
}

export function solveSecondDistanceByAngle(paperInst, corner, d1, angleDeg, evaluateLegAtDistanceFn) {
  const cleanD1 = Math.max(0, d1);
  if (cleanD1 <= EPS) return 0;
  const clampedAng = Math.max(0.1, Math.min(179.9, Number(angleDeg) || 45));
  const evalA = evaluateLegAtDistanceFn(paperInst, corner.legA, cleanD1);
  const cutPtA = evalA.cutPt;
  const tanToVertex = computeLegTangentTowardVertex(paperInst, corner.legA, cleanD1, evaluateLegAtDistanceFn);

  const crossToB = tanToVertex.cross(corner.unitB);
  const rotSign = crossToB >= 0 ? 1 : -1;
  const rayDir = tanToVertex.rotate(rotSign * clampedAng);

  const targetPath = corner.legB.extendedTrackPath;
  const maxSpan = Math.max(
    targetPath.length,
    cleanD1 * 20,
    cutPtA.getDistance(corner.legB.vertexPt) * 10,
    FAR_EXTENSION
  );
  const rayEnd = cutPtA.add(rayDir.multiply(maxSpan));
  const rayLine = new paperInst.Path.Line({ from: cutPtA, to: rayEnd, insert: false });

  try {
    const isTargetElliptical = Boolean(targetPath.data?.isEllipseEntity || targetPath.data?.isEllipticalArcEntity);
    const pts = isTargetElliptical
      ? intersectEllipseWithPath(paperInst, targetPath, rayLine)
      : rayLine.getIntersections(targetPath).map((h) => h?.point).filter(Boolean);
    let bestPt = null;
    let bestRayDist = Infinity;
    pts.forEach((pt) => {
      const proj = pt.subtract(cutPtA).dot(rayDir);
      if (proj > EPS && proj < bestRayDist) {
        bestRayDist = proj;
        bestPt = pt.clone();
      }
    });
    if (!bestPt) return null;
    return resolveDistanceAlongLegFromPoint(corner.legB, bestPt);
  } finally {
    rayLine.remove();
  }
}

export function computeChamferAngleFromCursor(paperInst, corner, d1, cursorPt, evaluateLegAtDistanceFn) {
  const cleanD1 = Math.max(0, d1);
  if (!corner?.ok || !cursorPt || cleanD1 <= EPS) return 45;
  const evalA = evaluateLegAtDistanceFn(paperInst, corner.legA, cleanD1);
  const cutPtA = evalA.cutPt;
  const tanToVertex = computeLegTangentTowardVertex(paperInst, corner.legA, cleanD1, evaluateLegAtDistanceFn);
  const toCursor = cursorPt.subtract(cutPtA);
  if (toCursor.length <= 1e-6) return 45;
  const crossAB = corner.unitA.cross(corner.unitB);
  const rotSign = crossAB >= 0 ? 1 : -1;
  const rawAngle = tanToVertex.getDirectedAngle(toCursor.normalize()) * rotSign;
  return Math.max(1, Math.min(179, rawAngle > 0 ? rawAngle : 45));
}

function findFirstMonotonicWidthPeak(paperInst, corner, evaluateLegAtDistanceFn) {
  const maxSearch = Math.max(
    Math.min(corner.legA.availableLength, corner.legB.availableLength) * 2,
    Math.max(corner.legA.availableLength, corner.legB.availableLength),
    100
  );
  const steps = 64;
  const stepSize = maxSearch / steps;
  let prevD = 0;
  let prevW = 0;
  for (let i = 1; i <= steps; i++) {
    const d = i * stepSize;
    const pA = evaluateLegAtDistanceFn(paperInst, corner.legA, d).cutPt;
    const pB = evaluateLegAtDistanceFn(paperInst, corner.legB, d).cutPt;
    const w = pA.getDistance(pB);
    if (w < prevW - 1e-5) {
      let lo = Math.max(0, prevD - stepSize);
      let hi = d;
      for (let it = 0; it < 20; it++) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        const w1 = evaluateLegAtDistanceFn(paperInst, corner.legA, m1).cutPt.getDistance(
          evaluateLegAtDistanceFn(paperInst, corner.legB, m1).cutPt
        );
        const w2 = evaluateLegAtDistanceFn(paperInst, corner.legA, m2).cutPt.getDistance(
          evaluateLegAtDistanceFn(paperInst, corner.legB, m2).cutPt
        );
        if (w1 < w2) lo = m1;
        else hi = m2;
      }
      const peakD = (lo + hi) * 0.5;
      const peakW = evaluateLegAtDistanceFn(paperInst, corner.legA, peakD).cutPt.getDistance(
        evaluateLegAtDistanceFn(paperInst, corner.legB, peakD).cutPt
      );
      return { maxD: peakD, maxW: peakW };
    }
    prevD = d;
    prevW = w;
  }
  return { maxD: prevD, maxW: prevW };
}

export function solveSymmetricDistanceForWidth(paperInst, corner, targetWidth, evaluateLegAtDistanceFn) {
  const cleanW = Math.max(0, Number(targetWidth) || 0);
  if (cleanW <= EPS) return { distance: 0, unreachable: false };
  const { maxD, maxW } = findFirstMonotonicWidthPeak(paperInst, corner, evaluateLegAtDistanceFn);
  if (cleanW > maxW + EPS) {
    return { distance: maxD, unreachable: true };
  }
  let lo = 0;
  let hi = maxD;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) * 0.5;
    const wMid = evaluateLegAtDistanceFn(paperInst, corner.legA, mid).cutPt.getDistance(
      evaluateLegAtDistanceFn(paperInst, corner.legB, mid).cutPt
    );
    if (wMid < cleanW) lo = mid;
    else hi = mid;
  }
  return { distance: (lo + hi) * 0.5, unreachable: false };
}
