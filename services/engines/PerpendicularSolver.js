/**
 * services/engines/PerpendicularSolver.js - Resolución dinámica de líneas perpendiculares
 * Soporta primitivas circulares, segmentos rectos, polilíneas, rectángulos y curvas Bézier/Spline.
 */

import { getCircleRadius } from './OsnapPrimitiveSolvers.js';
import { getCurveOffsetAtTime, shortestAngleDiff } from './TangentMath.js';

const TWO_PI = Math.PI * 2;
const GEOM_EPS = 1e-6;

export class PerpendicularSolver {
  static _resolvePaper(entity, cadService = null) {
    const scope =
      cadService?.paper ||
      cadService?.runtime?.paper ||
      entity?.project?._scope ||
      null;
    if (!scope) {
      throw new Error('PerpendicularSolver: instancia de Paper.js no disponible.');
    }
    return scope;
  }

  static pickTargetAt(cadService, point, tolerance, layerManager = null) {
    if (!cadService?.entities || !point) return null;

    const paperLib = this._resolvePaper(null, cadService);
    let bestHit = null;
    let bestDist = tolerance;

    for (const rawEnt of cadService.entities) {
      const ent = rawEnt?.paperItem || rawEnt;
      if (!ent || ent.visible === false || ent.data?.isPointEntity || ent.data?.isAuxiliary) continue;
      if (ent.data?.isImageEntity || (paperLib.Raster && ent instanceof paperLib.Raster)) continue;
      if (layerManager && !layerManager.isEntityInteractive(ent)) continue;

      if (ent.data?.isCircleEntity) {
        const center = ent.position;
        const radius = getCircleRadius(ent);
        if (radius <= 0) continue;

        const vec = point.subtract(center);
        const distFromCenter = vec.length;
        const distToEdge = Math.abs(distFromCenter - radius);

        if (distToEdge <= bestDist) {
          const angle = distFromCenter > 1e-9 ? Math.atan2(vec.y, vec.x) : 0;
          const snapPt = new paperLib.Point(
            center.x + radius * Math.cos(angle),
            center.y + radius * Math.sin(angle)
          );
          bestDist = distToEdge;
          bestHit = { entity: ent, kind: 'circle', point: snapPt, angle, offset: null };
        }
        continue;
      }

      if ((ent instanceof paperLib.Path || ent instanceof paperLib.CompoundPath) && (ent.curves?.length || ent.children?.length)) {
        const { curves } = this._collectAllSegments(ent);
        if (curves.length === 0) continue;

        for (const entry of curves) {
          const loc = entry.curve.getNearestLocation(point);
          if (!loc?.point) continue;

          const dist = loc.point.getDistance(point);
          if (dist <= bestDist) {
            const t = loc.time ?? loc.parameter ?? 0;
            bestDist = dist;
            bestHit = {
              entity: ent,
              kind: 'path',
              point: loc.point.clone(),
              angle: null,
              offset: entry.startOffset + getCurveOffsetAtTime(entry.curve, t, entry.length)
            };
          }
        }
      }
    }

    return bestHit;
  }

  static createTrackerFromHit(hit) {
    if (!hit?.entity || !hit?.point) return null;
    return {
      entity: hit.entity,
      kind: hit.kind,
      lastPoint: hit.point.clone(),
      lastAngle: hit.angle ?? null,
      lastOffset: hit.offset ?? null
    };
  }

  static solveAllSteps(tracker, targetPoint, { commit = true, cycleNext = false, cycleDirection = 0 } = {}) {
    if (!tracker?.entity || !targetPoint) return null;
    const dir = cycleDirection !== 0 ? cycleDirection : (cycleNext ? 1 : 0);
    if (tracker.kind === 'circle' || tracker.entity.data?.isCircleEntity) {
      return this._solveCircleAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }
    return this._solvePathAll(tracker, targetPoint, { commit, cycleDirection: dir });
  }

  static solveStep(tracker, targetPoint) {
    const res = this.solveAllSteps(tracker, targetPoint, { commit: true, cycleNext: false });
    return res ? res.active : null;
  }

  static _solveCircleAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const circle = tracker.entity;
    const center = circle.position;
    const radius = getCircleRadius(circle);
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
      }));

    let idx = 0;
    if (tracker.lastAngle !== null && tracker.lastAngle !== undefined) {
      let bestDiff = Infinity;
      ordered.forEach((cand, i) => {
        const diff = shortestAngleDiff(cand.angle, tracker.lastAngle);
        if (diff < bestDiff) {
          bestDiff = diff;
          idx = i;
        }
      });
    }

    if (cycleDirection !== 0 && ordered.length > 1) {
      idx = ((idx + cycleDirection) % ordered.length + ordered.length) % ordered.length;
    }

    const chosen = ordered[idx];
    const alternatives = ordered.filter((_, i) => i !== idx).map((c) => c.point.clone());

    if (commit || cycleDirection !== 0) {
      tracker.lastAngle = chosen.angle;
      tracker.lastPoint = chosen.point.clone();
    }

    return {
      active: chosen.point.clone(),
      alternatives,
      activeIndex: idx,
      total: ordered.length
    };
  }

  static _collectAllSegments(entity) {
    const paths = entity.children?.length
      ? entity.children.filter((c) => c.curves?.length)
      : (entity.curves?.length ? [entity] : []);

    const entries = [];
    let accOffset = 0;

    for (const path of paths) {
      for (const curve of path.curves) {
        const len = curve.length || 0;
        if (len > GEOM_EPS) {
          entries.push({ curve, startOffset: accOffset, length: len });
        }
        accOffset += len;
      }
    }

    const closed = paths.length === 1 ? Boolean(paths[0].closed) : false;
    return { curves: entries, totalLength: accOffset, closed };
  }

  static _residual(curve, t, targetPoint) {
    const pt = curve.getPointAtTime(t);
    const tan = curve.getTangentAtTime(t);
    if (!pt || !tan) return NaN;

    const dx = targetPoint.x - pt.x;
    const dy = targetPoint.y - pt.y;
    const dist = Math.hypot(dx, dy);
    if (dist < GEOM_EPS) return NaN;

    return (dx * tan.x + dy * tan.y) / dist;
  }

  static _refineRoot(curve, tA, tB, fA, fB, targetPoint) {
    let a = tA;
    let b = tB;
    let fa = fA;
    let fb = fB;

    if (Math.abs(fa) < 1e-9) return a;
    if (Math.abs(fb) < 1e-9) return b;

    for (let i = 0; i < 18; i++) {
      let mid = 0.5 * (a + b);
      if (Math.abs(fb - fa) > 1e-12) {
        const sec = b - fb * ((b - a) / (fb - fa));
        if (sec > a + 0.1 * (b - a) && sec < b - 0.1 * (b - a)) mid = sec;
      }

      const fm = this._residual(curve, mid, targetPoint);
      if (Number.isNaN(fm)) return 0.5 * (a + b);
      if (Math.abs(fm) < 1e-8 || Math.abs(b - a) < 1e-9) return mid;

      if (fa * fm <= 0) {
        b = mid;
        fb = fm;
      } else {
        a = mid;
        fa = fm;
      }
    }

    return 0.5 * (a + b);
  }

  static _solvePathAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const { curves, totalLength, closed } = this._collectAllSegments(tracker.entity);
    if (!curves.length) return null;

    const rawCandidates = [];
    const pushUnique = (pt, offset) => {
      if (!pt || pt.getDistance(targetPoint) < 1e-4) return;
      if (rawCandidates.some((c) => c.point.getDistance(pt) < 1e-2)) return;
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

      const SAMPLES = 48;
      let prevT = 0;
      let prevF = this._residual(curve, 0, targetPoint);

      for (let s = 1; s <= SAMPLES; s++) {
        const currT = s / SAMPLES;
        const currF = this._residual(curve, currT, targetPoint);

        if (!Number.isNaN(prevF) && !Number.isNaN(currF) && prevF * currF <= 0) {
          const rootT = this._refineRoot(curve, prevT, currT, prevF, currF, targetPoint);
          const rootPt = curve.getPointAtTime(rootT);
          if (rootPt) {
            pushUnique(rootPt, startOffset + getCurveOffsetAtTime(curve, rootT, length));
          }
        }
        prevT = currT;
        prevF = currF;
      }
    }

    if (rawCandidates.length === 0) return null;

    const ordered = rawCandidates.sort((a, b) => a.offset - b.offset);

    let idx = 0;
    if (tracker.lastOffset !== null && tracker.lastOffset !== undefined && totalLength > 0) {
      let bestDelta = Infinity;
      ordered.forEach((cand, i) => {
        let delta = Math.abs(cand.offset - tracker.lastOffset);
        if (closed) delta = Math.min(delta, totalLength - delta);
        if (delta < bestDelta) {
          bestDelta = delta;
          idx = i;
        }
      });
    }

    if (cycleDirection !== 0 && ordered.length > 1) {
      idx = ((idx + cycleDirection) % ordered.length + ordered.length) % ordered.length;
    }

    const chosen = ordered[idx];
    const alternatives = ordered.filter((_, i) => i !== idx).map((c) => c.point.clone());

    if (commit || cycleDirection !== 0) {
      tracker.lastOffset = chosen.offset;
      tracker.lastPoint = chosen.point.clone();
    }

    return {
      active: chosen.point.clone(),
      alternatives,
      activeIndex: idx,
      total: ordered.length
    };
  }
}
