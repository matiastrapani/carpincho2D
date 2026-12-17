/**
 * services/engines/osnap/PerpendicularSolver.js - Resolución dinámica de líneas perpendiculares
 * Soporta primitivas circulares, segmentos rectos, polilíneas, rectángulos y curvas Bézier/Spline.
 */

import { ConstraintSolverBase, TWO_PI, GEOM_EPS } from '../ConstraintSolverBase.js';
import {
  getCircleRadius,
  resolveEllipseSpec,
  getNearestPointOnEllipseAnalytic,
  isAngleOnEllipticalArc
} from './OsnapPrimitiveSolvers.js';
import { resolveCircleCenter, isPointOnArc } from '../modify/CircleIntersectionMath.js';
import { getCurveOffsetAtTime, shortestAngleDiff } from './TangentMath.js';

export class PerpendicularSolver extends ConstraintSolverBase {
  static pickTargetAt(cadService, point, tolerance, layerManager = null) {
    return this._pickConstrainedTargetAt(cadService, point, tolerance, layerManager, {
      allowLinear: true,
      onlyCurvedSegments: false
    });
  }

  static projectPointOnEntity(entity, rawPoint, cadService = null) {
    if (!entity || !rawPoint) return null;
    const paperLib = this._resolvePaper(entity, cadService);

    if (entity.data?.isCircleEntity || entity.data?.isArcEntity) {
      const center = resolveCircleCenter(entity);
      const radius = getCircleRadius(entity);
      if (!center || radius <= 0) return null;
      const vec = rawPoint.subtract(center);
      const angle = vec.length > 1e-9 ? Math.atan2(vec.y, vec.x) : 0;
      const normal = new paperLib.Point(Math.cos(angle), Math.sin(angle));
      const pt = center.add(normal.multiply(radius));
      if (!isPointOnArc(entity, pt)) return null;
      return {
        point: pt,
        normal,
        directions: [normal],
        angle,
        offset: null
      };
    }

    if (entity.data?.isEllipseEntity || entity.data?.entity?.type === 'ellipse' || entity.data?.isEllipticalArcEntity || entity.data?.entity?.type === 'elliptical_arc') {
      const spec = resolveEllipseSpec(paperLib, entity);
      if (!spec) return null;
      const pt = getNearestPointOnEllipseAnalytic(paperLib, spec, rawPoint);
      const dx = pt.x - spec.center.x;
      const dy = pt.y - spec.center.y;
      const lx = dx * spec.cos + dy * spec.sin;
      const ly = -dx * spec.sin + dy * spec.cos;
      const angle = Math.atan2(ly / spec.ry, lx / spec.rx);
      const nxLocal = spec.ry * Math.cos(angle);
      const nyLocal = spec.rx * Math.sin(angle);
      const normal = new paperLib.Point(nxLocal * spec.cos - nyLocal * spec.sin, nxLocal * spec.sin + nyLocal * spec.cos).normalize();
      return {
        point: pt,
        normal,
        directions: [normal],
        angle,
        offset: null
      };
    }

    const { curves } = this._collectSegments(entity, { onlyCurved: false });
    const hits = [];
    let bestDist = Infinity;

    const recordHit = (pt, dist, uNorm, offset) => {
      if (!pt || !uNorm || dist > 1e-2) return;
      if (dist < bestDist) bestDist = dist;
      hits.push({
        dist,
        point: pt.clone(),
        normal: uNorm,
        offset
      });
    };

    for (const entry of curves) {
      let matchedEndpoint = false;

      for (const endT of [0, 1]) {
        const endPt = endT === 0 ? entry.curve.point1 : entry.curve.point2;
        if (!endPt) continue;
        const endDist = endPt.getDistance(rawPoint);
        if (endDist <= 1e-2) {
          const uNorm = this._safeUnitNormal(entry.curve, endT, paperLib);
          recordHit(
            endPt,
            endDist,
            uNorm,
            entry.startOffset + (endT === 0 ? 0 : entry.length)
          );
          matchedEndpoint = true;
        }
      }

      if (!matchedEndpoint) {
        const loc = entry.curve.getNearestLocation(rawPoint);
        if (loc?.point) {
          const dist = loc.point.getDistance(rawPoint);
          const t = loc.time ?? loc.parameter ?? 0;
          const uNorm = this._safeUnitNormal(entry.curve, t, paperLib);
          recordHit(
            loc.point,
            dist,
            uNorm,
            entry.startOffset + getCurveOffsetAtTime(entry.curve, t, entry.length)
          );
        }
      }
    }

    if (!hits.length) return null;
    const nearHits = hits.filter((h) => h.dist <= bestDist + 1e-3);
    const directions = [];
    for (const h of nearHits) {
      const dup = directions.some((d) => Math.abs(d.dot(h.normal)) > 0.998);
      if (!dup) directions.push(h.normal);
    }
    if (!directions.length) return null;

    const primary = nearHits[0];
    return {
      point: primary.point,
      normal: directions[0],
      directions,
      angle: null,
      offset: primary.offset
    };
  }

  static lockAnchorOnTracker(tracker, anchorData) {
    this._lockAnchorWithKey(tracker, anchorData, 'normal');
  }

  static solveAllSteps(tracker, targetPoint, { commit = true, cycleNext = false, cycleDirection = 0 } = {}) {
    if (!tracker?.entity || !targetPoint) return null;
    const dir = cycleDirection !== 0 ? cycleDirection : (cycleNext ? 1 : 0);
    if (tracker.kind === 'circle' || tracker.entity.data?.isCircleEntity || tracker.entity.data?.isArcEntity) {
      return this._solveCircleAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }
    if (tracker.kind === 'ellipse' || tracker.entity.data?.isEllipseEntity || tracker.entity.data?.entity?.type === 'ellipse' || tracker.entity.data?.isEllipticalArcEntity || tracker.entity.data?.entity?.type === 'elliptical_arc') {
      return this._solveEllipseAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }
    return this._solvePathAll(tracker, targetPoint, { commit, cycleDirection: dir });
  }

  static _solveCircleAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const circle = tracker.entity;
    const center = resolveCircleCenter(circle);
    const radius = getCircleRadius(circle);
    if (!center || radius <= 0) return null;
    const dx = targetPoint.x - center.x;
    const dy = targetPoint.y - center.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= GEOM_EPS || radius <= 0) return null;

    const paperLib = this._resolvePaper(circle);
    const baseAngle = Math.atan2(dy, dx);
    const ordered = [baseAngle, baseAngle + Math.PI]
      .map((a) => ((a % TWO_PI) + TWO_PI) % TWO_PI)
      .map((angle) => ({
        angle,
        point: new paperLib.Point(
          center.x + radius * Math.cos(angle),
          center.y + radius * Math.sin(angle)
        )
      }))
      .filter((cand) => isPointOnArc(circle, cand.point));

    return this._selectAngleCandidate(tracker, ordered, { commit, cycleDirection });
  }

  static _solveEllipseAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const ellipse = tracker.entity;
    const paperLib = this._resolvePaper(ellipse);
    const spec = resolveEllipseSpec(paperLib, ellipse);
    if (!spec) return null;

    const { center, rx, ry, cos, sin } = spec;
    const dx = targetPoint.x - center.x;
    const dy = targetPoint.y - center.y;
    const x0 = dx * cos + dy * sin;
    const y0 = -dx * sin + dy * cos;

    const diffSq = rx * rx - ry * ry;
    const f = (t) => diffSq * Math.cos(t) * Math.sin(t) - rx * x0 * Math.sin(t) + ry * y0 * Math.cos(t);
    const df = (t) => diffSq * (Math.cos(t) * Math.cos(t) - Math.sin(t) * Math.sin(t)) - rx * x0 * Math.cos(t) - ry * y0 * Math.sin(t);

    const roots = [];
    const steps = 64;
    let prevT = 0;
    let prevVal = f(0);

    for (let i = 1; i <= steps; i++) {
      const currT = (i / steps) * TWO_PI;
      const currVal = f(currT);
      if (prevVal === 0 || (prevVal < 0 && currVal > 0) || (prevVal > 0 && currVal < 0)) {
        let t = (prevT + currT) * 0.5;
        for (let iter = 0; iter < 12; iter++) {
          const dVal = df(t);
          if (Math.abs(dVal) < 1e-12) break;
          const step = f(t) / dVal;
          t -= step;
          if (Math.abs(step) < 1e-9) break;
        }
        const normT = ((t % TWO_PI) + TWO_PI) % TWO_PI;
        if (!roots.some((r) => shortestAngleDiff(r, normT) < 1e-4)) {
          roots.push(normT);
        }
      }
      prevT = currT;
      prevVal = currVal;
    }

    const ordered = roots
      .sort((a, b) => a - b)
      .filter((angle) => isAngleOnEllipticalArc(spec, angle))
      .map((angle) => {
        const ex = rx * Math.cos(angle);
        const ey = ry * Math.sin(angle);
        return {
          angle,
          point: new paperLib.Point(center.x + ex * cos - ey * sin, center.y + ex * sin + ey * cos)
        };
      })
      .filter((cand) => cand.point.getDistance(targetPoint) > 1e-4);

    return this._selectAngleCandidate(tracker, ordered, { commit, cycleDirection });
  }

  static _residual(curve, t, targetPoint, paperLib) {
    const pt = curve.getPointAtTime(t);
    const uTan = this._safeUnitTangent(curve, t, paperLib);
    if (!pt || !uTan) return NaN;

    const dx = targetPoint.x - pt.x;
    const dy = targetPoint.y - pt.y;
    const dist = Math.hypot(dx, dy);
    if (dist < GEOM_EPS) return NaN;

    return (dx * uTan.x + dy * uTan.y) / dist;
  }

  static _solvePathAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const { curves, totalLength, closed } = this._collectSegments(tracker.entity, { onlyCurved: false });
    if (!curves.length) return null;

    const paperLib = this._resolvePaper(tracker.entity);
    const dupTol = Math.max(1e-3, Math.min(0.05, totalLength * 1e-3));
    const rawCandidates = [];

    const pushUnique = (pt, offset) => {
      if (!pt || pt.getDistance(targetPoint) < 1e-4) return;
      if (rawCandidates.some((c) => c.point.getDistance(pt) < dupTol)) return;
      rawCandidates.push({ point: pt.clone(), offset });
    };

    for (const entry of curves) {
      const { curve, startOffset, length } = entry;

      if (curve.isLinear()) {
        const p1 = curve.point1;
        const p2 = curve.point2;
        const segVec = p2.subtract(p1);
        const lenSq = segVec.x * segVec.x + segVec.y * segVec.y;
        if (lenSq <= GEOM_EPS) continue;

        const t = targetPoint.subtract(p1).dot(segVec) / lenSq;
        if (t >= -1e-5 && t <= 1 + 1e-5) {
          const clampedT = Math.max(0, Math.min(1, t));
          pushUnique(p1.add(segVec.multiply(clampedT)), startOffset + length * clampedT);
        }
        continue;
      }

      this._sampleCurveRoots(entry, targetPoint, paperLib, pushUnique);
    }

    return this._selectOffsetCandidate(tracker, rawCandidates, totalLength, closed, { commit, cycleDirection });
  }
}