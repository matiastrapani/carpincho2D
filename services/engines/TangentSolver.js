/**
 * services/engines/TangentSolver.js - Resolución dinámica de tangencia
 * Despacho analítico exacto para primitivas circulares y numérico continuo para tramos curvos.
 */

import { getCircleRadius } from './OsnapPrimitiveSolvers.js';
import { getCurveOffsetAtTime, isTrulyCurved, shortestAngleDiff } from './TangentMath.js';
const TWO_PI = Math.PI * 2;

export class TangentSolver {
  static _resolvePaper(entity, cadService = null) {
    const scope =
      cadService?.paper ||
      cadService?.runtime?.paper ||
      entity?.project?._scope ||
      null;
    if (!scope) {
      throw new Error('TangentSolver: instancia de Paper.js no disponible.');
    }
    return scope;
  }

  /**
   * Busca una entidad con geometría curva bajo `point` (círculos, splines, Bézier o tramos curvos de polilíneas mixtas).
   * Devuelve la entidad y el punto proyectado sobre su tramo curvo más cercano, o `null` si no aplica.
   */
  static pickCurvedTargetAt(cadService, point, tolerance, layerManager = null) {
    if (!cadService?.entities || !point) return null;

    const paperLib = this._resolvePaper(null, cadService);
    let bestHit = null;
    let bestDist = tolerance;

    for (const rawEnt of cadService.entities) {
      const ent = rawEnt?.paperItem || rawEnt;
      if (!ent || ent.visible === false || ent.data?.isPointEntity || ent.data?.isAuxiliary) continue;
      if (ent.data?.isLineEntity) continue;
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
        const { curves } = this._collectCurvedSegments(ent);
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
      lastOffset: hit.offset ?? null,
      branchIndex: 0
    };
  }

  /**
   * Calcula todas las soluciones tangentes hacia `targetPoint`, ordenadas por continuidad
   * respecto a la rama activa. `branchOffset` permite ciclar con Tab entre soluciones.
   */
  static solveAllSteps(tracker, targetPoint, { commit = true, cycleNext = false, cycleDirection = 0 } = {}) {
    if (!tracker?.entity || !targetPoint) return null;
    const dir = cycleDirection !== 0 ? cycleDirection : (cycleNext ? 1 : 0);

    if (tracker.kind === 'circle' || tracker.entity.data?.isCircleEntity) {
      return this._solveCircleAnalyticAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }

    return this._solvePathNumericAll(tracker, targetPoint, { commit, cycleDirection: dir });
  }

  static solveStep(tracker, targetPoint) {
    const res = this.solveAllSteps(tracker, targetPoint, { commit: true, cycleNext: false });
    return res ? res.active : null;
  }

  static _solveCircleAnalyticAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const circle = tracker.entity;
    const center = circle.position;
    const radius = getCircleRadius(circle);

    const dx = targetPoint.x - center.x;
    const dy = targetPoint.y - center.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= radius + 1e-6) {
      return null;
    }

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

  /**
   * Recolecta únicamente los tramos curvos (!isLinear) de la entidad para soportar tanto curvas puras como mixtas.
   */
  static _collectCurvedSegments(entity) {
    const paths = entity.children?.length
      ? entity.children.filter((c) => c.curves?.length)
      : (entity.curves?.length ? [entity] : []);

    const entries = [];
    let accOffset = 0;

    for (const path of paths) {
      for (const curve of path.curves) {
        const len = curve.length || 0;
        if (isTrulyCurved(curve)) {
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
    const normal = curve.getNormalAtTime(t);
    if (!pt || !normal) return NaN;

    const dx = targetPoint.x - pt.x;
    const dy = targetPoint.y - pt.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-6) return NaN;

    return (dx * normal.x + dy * normal.y) / dist;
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

  static _solvePathNumericAll(tracker, targetPoint, { commit = true, cycleDirection = 0 } = {}) {
    const { curves, totalLength, closed } = this._collectCurvedSegments(tracker.entity);
    if (!curves.length) return null;

    const SAMPLES = 48;
    const rawCandidates = [];

    for (const entry of curves) {
      const { curve, startOffset, length } = entry;
      let prevT = 0;
      let prevF = this._residual(curve, 0, targetPoint);

      for (let s = 1; s <= SAMPLES; s++) {
        const currT = s / SAMPLES;
        const currF = this._residual(curve, currT, targetPoint);

        if (!Number.isNaN(prevF) && !Number.isNaN(currF) && prevF * currF <= 0) {
          const rootT = this._refineRoot(curve, prevT, currT, prevF, currF, targetPoint);
          const rootPt = curve.getPointAtTime(rootT);
          if (rootPt && rootPt.getDistance(targetPoint) > 1e-4) {
            const isDup = rawCandidates.some((c) => c.point.getDistance(rootPt) < 1e-2);
            if (!isDup) {
              const offset = startOffset + getCurveOffsetAtTime(curve, rootT, length);
              rawCandidates.push({ point: rootPt, offset });
            }
          }
        }

        prevT = currT;
        prevF = currF;
      }
    }

    if (rawCandidates.length === 0) {
      return null;
    }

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