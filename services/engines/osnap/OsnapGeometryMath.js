/**
 * services/engines/osnap/OsnapGeometryMath.js - Cálculos geométricos puros para OSNAP
 * (Cercano, Perpendicular y Tangente) sin dependencias globales.
 */
export { getCurveQuadrantCandidates } from './OsnapCurveExtrema.js';
import {
  buildRasterContourPath,
  getCircleRadius,
  resolveEllipseSpec,
  getNearestPointOnEllipseAnalytic,
  isAngleOnEllipticalArc
} from './OsnapPrimitiveSolvers.js';
import { resolveCircleCenter, isPointOnArc } from '../modify/CircleIntersectionMath.js';
import { isTrulyCurved } from './TangentMath.js';

const GEOM_EPSILON = 1e-6;
const ORIGIN_SNAP_EPSILON = 0.01;

function requirePaper(paperInst, caller) {
  if (!paperInst) throw new Error(`${caller}: instancia de Paper.js requerida.`);
  return paperInst;
}

export function resolveFromPoint(paperInst, activePath, ignoreContext) {
  const p = requirePaper(paperInst, 'resolveFromPoint');
  if (ignoreContext?.disableFromPoint) {
    return null;
  }
  if (ignoreContext?.fromPoint instanceof p.Point) {
    return ignoreContext.fromPoint.clone();
  }
  if (activePath instanceof p.Path && activePath.segments?.length > 0) {
    return activePath.lastSegment.point.clone();
  }
  return null;
}

export function getNearestCandidate(paperInst, target, mousePoint, snapRadius, isSelfPoint, isDynamicCurve = null) {
  if (!target) return null;
  const p = requirePaper(paperInst, 'getNearestCandidate');

  if (target.data?.isEllipseEntity || target.data?.entity?.type === 'ellipse' || target.data?.isEllipticalArcEntity || target.data?.entity?.type === 'elliptical_arc') {
    const spec = resolveEllipseSpec(p, target);
    if (!spec) return null;
    const pt = getNearestPointOnEllipseAnalytic(p, spec, mousePoint);
    if (!pt || isSelfPoint(pt)) return null;

    const dist = pt.getDistance(mousePoint);
    if (dist > snapRadius) return null;

    return {
      point: pt,
      type: 'nearest',
      entity: target,
      dist,
      priority: 4
    };
  }

  if (target.data?.isCircleEntity || target.data?.isArcEntity) {
    const center = resolveCircleCenter(target);
    const radius = getCircleRadius(target);
    if (!center || radius <= 0) return null;
    const vec = mousePoint.subtract(center);
    if (vec.length <= GEOM_EPSILON) return null;

    const pt = center.add(vec.normalize(radius));
    if (isSelfPoint(pt) || !isPointOnArc(target, pt)) return null;

    const dist = pt.getDistance(mousePoint);
    if (dist > snapRadius) return null;

    return {
      point: pt,
      type: 'nearest',
      entity: target,
      dist,
      priority: 4
    };
  }

  if (target instanceof p.Path && Array.isArray(target.curves) && typeof isDynamicCurve === 'function') {
    let bestLoc = null;
    let minDist = snapRadius;

    target.curves.forEach((curve) => {
      if (!curve || curve.length <= GEOM_EPSILON || isDynamicCurve(curve)) return;
      const loc = curve.getNearestLocation(mousePoint);
      if (!loc?.point || isSelfPoint(loc.point)) return;

      const dist = loc.point.getDistance(mousePoint);
      if (dist <= minDist) {
        minDist = dist;
        bestLoc = loc.point;
      }
    });

    return bestLoc ? { point: bestLoc.clone(), type: 'nearest', entity: target, dist: minDist, priority: 4 } : null;
  }

  if (typeof target.getNearestLocation !== 'function') return null;

  const loc = target.getNearestLocation(mousePoint);
  if (!loc || !loc.point || isSelfPoint(loc.point)) return null;

  const dist = loc.point.getDistance(mousePoint);
  if (dist > snapRadius) return null;

  return {
    point: loc.point.clone(),
    type: 'nearest',
    entity: target,
    dist,
    priority: 4
  };
}

export function getPerpendicularCandidates(paperInst, target, fromPoint, mousePoint, snapRadius, isSelfPoint, isDynamicCurve = null) {
  if (!target || !fromPoint) return [];
  const p = requirePaper(paperInst, 'getPerpendicularCandidates');
  const results = [];

  if (target.data?.isEllipseEntity || target.data?.entity?.type === 'ellipse' || target.data?.isEllipticalArcEntity || target.data?.entity?.type === 'elliptical_arc') {
    const spec = resolveEllipseSpec(p, target);
    if (!spec) return results;
    const { center, rx, ry, cos, sin } = spec;
    const dx = fromPoint.x - center.x;
    const dy = fromPoint.y - center.y;
    const x0 = dx * cos + dy * sin;
    const y0 = -dx * sin + dy * cos;

    const diffSq = rx * rx - ry * ry;
    const f = (t) => diffSq * Math.cos(t) * Math.sin(t) - rx * x0 * Math.sin(t) + ry * y0 * Math.cos(t);
    const df = (t) => diffSq * (Math.cos(t) * Math.cos(t) - Math.sin(t) * Math.sin(t)) - rx * x0 * Math.cos(t) - ry * y0 * Math.sin(t);

    const roots = [];
    const steps = 128;
    const twoPi = Math.PI * 2;
    let prevT = 0;
    let prevVal = f(0);

    for (let i = 1; i <= steps; i++) {
      const currT = (i / steps) * twoPi;
      const currVal = f(currT);
      if (prevVal === 0 || (prevVal < 0 && currVal > 0) || (prevVal > 0 && currVal < 0)) {
        let t = (prevT + currT) * 0.5;
        for (let iter = 0; iter < 10; iter++) {
          const dVal = df(t);
          if (Math.abs(dVal) < 1e-12) break;
          const step = f(t) / dVal;
          t -= step;
          if (Math.abs(step) < 1e-9) break;
        }
        const normT = ((t % twoPi) + twoPi) % twoPi;
        if (!roots.some((r) => Math.abs(r - normT) < 1e-4 || Math.abs(r - normT - twoPi) < 1e-4)) {
          roots.push(normT);
        }
      }
      prevT = currT;
      prevVal = currVal;
    }

    roots.forEach((t) => {
      if (!isAngleOnEllipticalArc(spec, t)) return;
      const ex = rx * Math.cos(t);
      const ey = ry * Math.sin(t);
      const pt = new p.Point(center.x + ex * cos - ey * sin, center.y + ex * sin + ey * cos);
      if (isSelfPoint(pt)) return;
      const dist = pt.getDistance(mousePoint);
      if (dist <= snapRadius) {
        results.push({ point: pt, type: 'perpendicular', entity: target, dist, priority: 1 });
      }
    });

    return results;
  }

  if (target.data?.isCircleEntity || target.data?.isArcEntity) {
    const center = resolveCircleCenter(target);
    const radius = getCircleRadius(target);
    const vec = center ? fromPoint.subtract(center) : null;

    if (vec && vec.length > GEOM_EPSILON) {
      const unit = vec.normalize();
      [center.add(unit.multiply(radius)), center.subtract(unit.multiply(radius))].forEach((pt) => {
        if (isSelfPoint(pt) || !isPointOnArc(target, pt)) return;
        const dist = pt.getDistance(mousePoint);
        if (dist <= snapRadius) {
          results.push({ point: pt, type: 'perpendicular', entity: target, dist, priority: 1 });
        }
      });
    }
    return results;
  }

  if (!(target instanceof p.Path) || !target.curves) return results;

  target.curves.forEach((curve) => {
    if (!curve || curve.length <= GEOM_EPSILON || isDynamicCurve?.(curve)) return;

    if (curve.isLinear()) {
      const p1 = curve.point1;
      const p2 = curve.point2;
      const segVec = p2.subtract(p1);
      const lenSq = segVec.x * segVec.x + segVec.y * segVec.y;
      if (lenSq <= GEOM_EPSILON) return;

      const t = fromPoint.subtract(p1).dot(segVec) / lenSq;
      if (t < -1e-4 || t > 1 + 1e-4) return;

      const clampedT = Math.max(0, Math.min(1, t));
      const foot = p1.add(segVec.multiply(clampedT));
      if (isSelfPoint(foot)) return;

      const dist = foot.getDistance(mousePoint);
      if (dist <= snapRadius) {
        results.push({ point: foot, type: 'perpendicular', entity: target, dist, priority: 1 });
      }
      return;
    }

    const loc = curve.getNearestLocation(fromPoint);
    if (!loc || !loc.point || isSelfPoint(loc.point)) return;

    const toOrigin = loc.point.subtract(fromPoint);
    const tangent = loc.tangent;
    if (toOrigin.length <= GEOM_EPSILON || !tangent || tangent.length <= GEOM_EPSILON) return;

    const orthoCos = Math.abs(toOrigin.normalize().dot(tangent.normalize()));
    if (orthoCos > 1e-2) return;

    const dist = loc.point.getDistance(mousePoint);
    if (dist <= snapRadius) {
      results.push({ point: loc.point.clone(), type: 'perpendicular', entity: target, dist, priority: 1 });
    }
  });

  return results;
}

export function getTangentCandidates(paperInst, target, fromPoint, mousePoint, snapRadius, isSelfPoint, isDynamicCurve = null) {
  if (!target || !fromPoint) return [];
  const p = requirePaper(paperInst, 'getTangentCandidates');
  const results = [];

  if (target.data?.isEllipseEntity || target.data?.entity?.type === 'ellipse' || target.data?.isEllipticalArcEntity || target.data?.entity?.type === 'elliptical_arc') {
    const spec = resolveEllipseSpec(p, target);
    if (!spec) return results;
    const { center, rx, ry, cos, sin } = spec;
    const dx = fromPoint.x - center.x;
    const dy = fromPoint.y - center.y;
    const x0 = dx * cos + dy * sin;
    const y0 = -dx * sin + dy * cos;

    const a = x0 / rx;
    const b = y0 / ry;
    const normSq = a * a + b * b;
    if (normSq <= 1 + GEOM_EPSILON) return results;

    const norm = Math.sqrt(normSq);
    const baseAngle = Math.atan2(b, a);
    const alpha = Math.acos(1 / norm);

    [baseAngle + alpha, baseAngle - alpha].forEach((t) => {
      if (!isAngleOnEllipticalArc(spec, t)) return;
      const ex = rx * Math.cos(t);
      const ey = ry * Math.sin(t);
      const tanPt = new p.Point(
        center.x + ex * cos - ey * sin,
        center.y + ex * sin + ey * cos
      );
      if (isSelfPoint(tanPt)) return;
      const dist = tanPt.getDistance(mousePoint);
      if (dist <= snapRadius) {
        results.push({ point: tanPt, type: 'tangent', entity: target, dist, priority: 1 });
      }
    });

    return results;
  }

  if (target.data?.isCircleEntity || target.data?.isArcEntity) {
    const center = resolveCircleCenter(target);
    const radius = getCircleRadius(target);
    if (!center) return results;
    const vec = fromPoint.subtract(center);
    const distCenter = vec.length;

    if (distCenter <= radius + GEOM_EPSILON) return results;

    const alpha = Math.acos(radius / distCenter);
    const baseAngle = vec.angleInRadians;

    [baseAngle + alpha, baseAngle - alpha].forEach((angle) => {
      const tanPt = center.add(new p.Point(
        radius * Math.cos(angle),
        radius * Math.sin(angle)
      ));
      if (isSelfPoint(tanPt) || !isPointOnArc(target, tanPt)) return;

      const dist = tanPt.getDistance(mousePoint);
      if (dist <= snapRadius) {
        results.push({ point: tanPt, type: 'tangent', entity: target, dist, priority: 1 });
      }
    });

    return results;
  }

  if (!(target instanceof p.Path) || !target.curves) return results;

  target.curves.forEach((curve) => {
    if (!curve || !isTrulyCurved(curve) || curve.length <= GEOM_EPSILON || isDynamicCurve?.(curve)) return;

    const crossAt = (t) => {
      const pt = curve.getPointAtTime(t);
      const tan = curve.getTangentAtTime(t);
      if (!pt || !tan) return 0;
      return (pt.x - fromPoint.x) * tan.y - (pt.y - fromPoint.y) * tan.x;
    };

    const steps = 24;
    let prevT = 0;
    let prevVal = crossAt(prevT);

    for (let i = 1; i <= steps; i++) {
      const currT = i / steps;
      const currVal = crossAt(currT);

      const isSignChange = (prevVal < 0 && currVal > 0) || (prevVal > 0 && currVal < 0);
      if (isSignChange) {
        let lo = prevT;
        let hi = currT;
        let loVal = prevVal;

        for (let iter = 0; iter < 12; iter++) {
          const mid = (lo + hi) * 0.5;
          const midVal = crossAt(mid);
          if ((loVal <= 0 && midVal <= 0) || (loVal >= 0 && midVal >= 0)) {
            lo = mid;
            loVal = midVal;
          } else {
            hi = mid;
          }
        }

        const tanPt = curve.getPointAtTime((lo + hi) * 0.5);
        if (tanPt && tanPt.getDistance(fromPoint) > 1e-4 && !isSelfPoint(tanPt)) {
          const dist = tanPt.getDistance(mousePoint);
          if (dist <= snapRadius) {
            results.push({ point: tanPt.clone(), type: 'tangent', entity: target, dist, priority: 1 });
          }
        }
      }

      prevT = currT;
      prevVal = currVal;
    }
  });

  return results;
}

export function collectExtendedOsnapCandidates({
  paperInst,
  snapFilters,
  circleTargets,
  ellipseTargets = [],
  snapTargets,
  rasterTargets,
  mousePoint,
  snapRadius,
  fromPoint,
  draggedPath,
  isSelfPoint,
  isDynamicCurve = null,
  rasterContourMap = null,
  getRasterContourPath = null,
  osnapMode = null
}) {
  const p = requirePaper(paperInst, 'collectExtendedOsnapCandidates');
  const isCircleRadiusMode = osnapMode === 'circleRadius';
  const usePerp = Boolean(!isCircleRadiusMode && snapFilters.perpendicular && fromPoint);
  const useTan = Boolean(snapFilters.tangent && fromPoint);
  const useNear = Boolean(snapFilters.nearest);

  if (!usePerp && !useTan && !useNear) return [];

  const candidates = [];
  const isOriginPoint = (pt) => Boolean(fromPoint && pt && pt.getDistance(fromPoint) < ORIGIN_SNAP_EPSILON);

  const evaluateTarget = (target, curveFilter = null, ownerEntity = target) => {
    if (usePerp) {
      getPerpendicularCandidates(p, target, fromPoint, mousePoint, snapRadius, isSelfPoint, curveFilter).forEach((c) => {
        if (!isOriginPoint(c.point)) candidates.push({ ...c, entity: ownerEntity });
      });
    }
    if (useTan) {
      const tanCandidates = isCircleRadiusMode
        ? getPerpendicularCandidates(p, target, fromPoint, mousePoint, snapRadius, isSelfPoint, curveFilter)
            .map((c) => ({ ...c, type: 'tangent', entity: ownerEntity }))
        : getTangentCandidates(p, target, fromPoint, mousePoint, snapRadius, isSelfPoint, curveFilter)
            .map((c) => ({ ...c, entity: ownerEntity }));

      tanCandidates.forEach((c) => {
        if (!isOriginPoint(c.point)) candidates.push(c);
      });
    }
    if (useNear) {
      const nearCand = getNearestCandidate(p, target, mousePoint, snapRadius, isSelfPoint, curveFilter);
      if (nearCand) candidates.push({ ...nearCand, entity: ownerEntity });
    }
  };

  circleTargets.forEach((circle) => evaluateTarget(circle));
  ellipseTargets.forEach((ellipse) => evaluateTarget(ellipse));

  snapTargets.forEach((path) => {
    if (draggedPath && path === draggedPath) return;
    evaluateTarget(path, isDynamicCurve);
  });

  rasterTargets.forEach((raster) => {
    const cachedContour = rasterContourMap?.get(raster) || null;
    const contour = cachedContour || (typeof getRasterContourPath === 'function'
      ? getRasterContourPath(raster)
      : buildRasterContourPath(p, raster, rasterContourMap));
    if (!contour) return;

    evaluateTarget(contour, null, raster);
    if (!cachedContour && typeof getRasterContourPath === 'function') {
      contour.remove();
    }
  });

  return candidates;
}

export function lineIntersectsRect(p1, p2, rect) {
  if (!p1 || !p2 || !rect) return false;
  const minX = Math.min(p1.x, p2.x);
  const maxX = Math.max(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxY = Math.max(p1.y, p2.y);
  if (maxX < rect.left || minX > rect.right || maxY < rect.top || minY > rect.bottom) return false;
  if (rect.contains(p1) || rect.contains(p2)) return true;

  const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  const intersectLines = (a, b, c, d) => (ccw(a, c, d) !== ccw(b, c, d)) && (ccw(a, b, c) !== ccw(a, b, d));

  return intersectLines(p1, p2, rect.topLeft, rect.topRight) ||
    intersectLines(p1, p2, rect.topRight, rect.bottomRight) ||
    intersectLines(p1, p2, rect.bottomRight, rect.bottomLeft) ||
    intersectLines(p1, p2, rect.bottomLeft, rect.topLeft);
}

export function curveIntersectsRect(curve, boxBounds) {
  if (!curve || !boxBounds) return false;
  if (curve.bounds && !boxBounds.intersects(curve.bounds)) return false;

  const p0 = curve.segment1.point;
  const p1 = curve.segment2.point;

  if (boxBounds.contains(p0) || boxBounds.contains(p1)) return true;

  const h1 = curve.segment1.handleOut;
  const h2 = curve.segment2.handleIn;

  if (h1.isZero() && h2.isZero()) {
    return lineIntersectsRect(p0, p1, boxBounds);
  }

  const c1 = p0.add(h1);
  const c2 = p1.add(h2);
  const getBezierPt = (t) => {
    const mt = 1 - t;
    return p0.multiply(mt * mt * mt).add(c1.multiply(3 * mt * mt * t)).add(c2.multiply(3 * mt * t * t)).add(p1.multiply(t * t * t));
  };

  let prevPt = p0;
  const steps = 16;
  for (let k = 1; k <= steps; k++) {
    const currPt = k === steps ? p1 : getBezierPt(k / steps);
    if (boxBounds.contains(currPt) || lineIntersectsRect(prevPt, currPt, boxBounds)) return true;
    prevPt = currPt;
  }
  return false;
}