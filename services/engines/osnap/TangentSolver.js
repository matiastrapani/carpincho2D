/**
 * services/engines/osnap/TangentSolver.js - Resolución dinámica de tangencia
 * Despacho analítico exacto para primitivas circulares y numérico continuo para tramos curvos.
 */

import { ConstraintSolverBase, TWO_PI, GEOM_EPS } from '../ConstraintSolverBase.js';
import {
  getCircleRadius,
  resolveEllipseSpec,
  getNearestPointOnEllipseAnalytic,
  isAngleOnEllipticalArc
} from './OsnapPrimitiveSolvers.js';
import { resolveCircleCenter, isPointOnArc } from '../modify/CircleIntersectionMath.js';
import { getCurveOffsetAtTime } from './TangentMath.js';

export class TangentSolver extends ConstraintSolverBase {
  static pickCurvedTargetAt(cadService, point, tolerance, layerManager = null) {
    return this._pickConstrainedTargetAt(cadService, point, tolerance, layerManager, {
      allowLinear: false,
      onlyCurvedSegments: true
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
      const radial = new paperLib.Point(Math.cos(angle), Math.sin(angle));
      const pt = center.add(radial.multiply(radius));
      if (!isPointOnArc(entity, pt)) return null;
      const tan = new paperLib.Point(-radial.y, radial.x);
      return {
        point: pt,
        tangent: tan,
        directions: [tan],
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
      const txLocal = -spec.rx * Math.sin(angle);
      const tyLocal = spec.ry * Math.cos(angle);
      const tan = new paperLib.Point(txLocal * spec.cos - tyLocal * spec.sin, txLocal * spec.sin + tyLocal * spec.cos).normalize();
      return {
        point: pt,
        tangent: tan,
        directions: [tan],
        angle,
        offset: null
      };
    }

    const { curves } = this._collectSegments(entity, { onlyCurved: false });
    const hits = [];
    let bestDist = Infinity;

    const recordHit = (pt, dist, uTan, offset) => {
      if (!pt || !uTan || dist > 1e-2) return;
      if (dist < bestDist) bestDist = dist;
      hits.push({
        dist,
        point: pt.clone(),
        tangent: uTan,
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
          const uTan = this._safeUnitTangent(entry.curve, endT, paperLib);
          recordHit(
            endPt,
            endDist,
            uTan,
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
          const uTan = this._safeUnitTangent(entry.curve, t, paperLib);
          recordHit(
            loc.point,
            dist,
            uTan,
            entry.startOffset + getCurveOffsetAtTime(entry.curve, t, entry.length)
          );
        }
      }
    }

    if (!hits.length) return null;
    const nearHits = hits.filter((h) => h.dist <= bestDist + 1e-3);
    const directions = [];
    for (const h of nearHits) {
      const dup = directions.some((d) => Math.abs(d.dot(h.tangent)) > 0.998);
      if (!dup) directions.push(h.tangent);
    }
    if (!directions.length) return null;

    const primary = nearHits[0];
    return {
      point: primary.point,
      tangent: directions[0],
      directions,
      angle: null,
      offset: primary.offset
    };
  }

  static lockAnchorOnTracker(tracker, anchorData) {
    this._lockAnchorWithKey(tracker, anchorData, 'tangent');
  }

  static solveAllSteps(tracker, targetPoint, { commit = true, cycleNext = false, cycleDirection = 0 } = {}) {
    if (!tracker?.entity || !targetPoint) return null;
    const dir = cycleDirection !== 0 ? cycleDirection : (cycleNext ? 1 : 0);

    if (tracker.kind === 'circle' || tracker.entity.data?.isCircleEntity || tracker.entity.data?.isArcEntity) {
      return this._solveCircleAnalyticAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }

    if (tracker.kind === 'ellipse' || tracker.entity.data?.isEllipseEntity || tracker.entity.data?.entity?.type === 'ellipse' || tracker.entity.data?.isEllipticalArcEntity || tracker.entity.data?.entity?.type === 'elliptical_arc') {
      return this._solveEllipseAnalyticAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }

    return this._solvePathNumericAll(tracker, targetPoint, { commit, cycleDirection: dir });
  }

  static _solveCircleAnalyticAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const circle = tracker.entity;
    const center = resolveCircleCenter(circle);
    const radius = getCircleRadius(circle);
    if (!center || radius <= 0) return null;

    const dx = targetPoint.x - center.x;
    const dy = targetPoint.y - center.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= radius + GEOM_EPS) return null;

    const paperLib = this._resolvePaper(circle);
    const alpha = Math.acos(Math.min(1, radius / dist));
    const baseAngle = Math.atan2(dy, dx);
    const ordered = [baseAngle - alpha, baseAngle + alpha]
      .map((a) => ((a % TWO_PI) + TWO_PI) % TWO_PI)
      .sort((a, b) => a - b)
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

  static _solveEllipseAnalyticAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const ellipse = tracker.entity;
    const paperLib = this._resolvePaper(ellipse);
    const spec = resolveEllipseSpec(paperLib, ellipse);
    if (!spec) return null;

    const { center, rx, ry, cos, sin } = spec;
    const dx = targetPoint.x - center.x;
    const dy = targetPoint.y - center.y;
    const x0 = dx * cos + dy * sin;
    const y0 = -dx * sin + dy * cos;

    const a = x0 / rx;
    const b = y0 / ry;
    const normSq = a * a + b * b;
    if (normSq <= 1 + GEOM_EPS) return null;

    const norm = Math.sqrt(normSq);
    const baseAngle = Math.atan2(b, a);
    const alpha = Math.acos(Math.min(1, 1 / norm));

    const ordered = [baseAngle - alpha, baseAngle + alpha]
      .map((ang) => ((ang % TWO_PI) + TWO_PI) % TWO_PI)
      .sort((u, v) => u - v)
      .filter((angle) => isAngleOnEllipticalArc(spec, angle))
      .map((angle) => {
        const ex = rx * Math.cos(angle);
        const ey = ry * Math.sin(angle);
        return {
          angle,
          point: new paperLib.Point(center.x + ex * cos - ey * sin, center.y + ex * sin + ey * cos)
        };
      });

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

    const nx = -uTan.y;
    const ny = uTan.x;
    return (dx * nx + dy * ny) / dist;
  }

  static _solvePathNumericAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const { curves, totalLength, closed } = this._collectSegments(tracker.entity, { onlyCurved: true });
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
      this._sampleCurveRoots(entry, targetPoint, paperLib, pushUnique);
    }

    return this._selectOffsetCandidate(tracker, rawCandidates, totalLength, closed, { commit, cycleDirection });
  }
}