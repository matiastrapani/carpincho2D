/**
 * services/engines/PerpendicularSolver.js - Resolución dinámica de líneas perpendiculares
 * Soporta primitivas circulares, segmentos rectos, polilíneas, rectángulos y curvas Bézier/Spline.
 */

import { getCircleRadius, resolveEllipseSpec, getNearestPointOnEllipseAnalytic } from './OsnapPrimitiveSolvers.js';
import { resolveCircleCenter, isPointOnArc, getArcKeyPoints } from './CircleIntersectionMath.js';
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

      if (ent.data?.isCircleEntity || ent.data?.isArcEntity) {
        const center = resolveCircleCenter(ent);
        const radius = getCircleRadius(ent);
        if (!center || radius <= 0) continue;

        const isArc = Boolean(ent.data?.isArcEntity);
        const vec = point.subtract(center);
        const distFromCenter = vec.length;
        const angle = distFromCenter > 1e-9 ? Math.atan2(vec.y, vec.x) : 0;
        const radialPt = new paperLib.Point(
          center.x + radius * Math.cos(angle),
          center.y + radius * Math.sin(angle)
        );

        let snapPt = radialPt;
        let snapAngle = angle;
        let distToEdge = Math.abs(distFromCenter - radius);

        if (isArc && !isPointOnArc(ent, radialPt)) {
          const keys = getArcKeyPoints(paperLib, ent);
          if (!keys) continue;
          const dStart = point.getDistance(keys.startPoint);
          const dEnd = point.getDistance(keys.endPoint);
          if (dStart <= dEnd) {
            snapPt = keys.startPoint;
            snapAngle = Math.atan2(snapPt.y - center.y, snapPt.x - center.x);
            distToEdge = dStart;
          } else {
            snapPt = keys.endPoint;
            snapAngle = Math.atan2(snapPt.y - center.y, snapPt.x - center.x);
            distToEdge = dEnd;
          }
        }

        if (distToEdge <= bestDist) {
          bestDist = distToEdge;
          bestHit = { entity: ent, kind: 'circle', point: snapPt, angle: snapAngle, offset: null };
        }
        continue;
      }

      if (ent.data?.isEllipseEntity || ent.data?.entity?.type === 'ellipse') {
        const spec = resolveEllipseSpec(paperLib, ent);
        if (!spec) continue;
        const snapPt = getNearestPointOnEllipseAnalytic(paperLib, spec, point);
        const distToEdge = snapPt.getDistance(point);
        if (distToEdge <= bestDist) {
          const dx = snapPt.x - spec.center.x;
          const dy = snapPt.y - spec.center.y;
          const lx = dx * spec.cos + dy * spec.sin;
          const ly = -dx * spec.sin + dy * spec.cos;
          const paramAngle = Math.atan2(ly / spec.ry, lx / spec.rx);
          bestDist = distToEdge;
          bestHit = { entity: ent, kind: 'ellipse', point: snapPt, angle: paramAngle, offset: null };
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
      lastOffset: hit.offset ?? null,
      lockedAnchor: null,
      lockedRayIndex: 0,
      lockedRayPinned: false
    };
  }

  static _safeUnitTangent(curve, t, paperLib) {
    if (!curve) return null;
    if (curve.isLinear()) {
      const vec = curve.point2.subtract(curve.point1);
      return vec.length > GEOM_EPS ? vec.normalize() : null;
    }

    const h1 = curve.handle1;
    const h2 = curve.handle2;
    if (t <= 1e-6 && (!h1 || h1.length <= 1e-6)) {
      const p2 = curve.point2.add(h2 || new paperLib.Point(0, 0));
      let fallback = p2.subtract(curve.point1);
      if (fallback.length <= GEOM_EPS) fallback = curve.point2.subtract(curve.point1);
      return fallback.length > GEOM_EPS ? fallback.normalize() : null;
    }
    if (t >= 1 - 1e-6 && (!h2 || h2.length <= 1e-6)) {
      const p1 = curve.point1.add(h1 || new paperLib.Point(0, 0));
      let fallback = curve.point2.subtract(p1);
      if (fallback.length <= GEOM_EPS) fallback = curve.point2.subtract(curve.point1);
      return fallback.length > GEOM_EPS ? fallback.normalize() : null;
    }

    const clampedT = Math.max(1e-5, Math.min(1 - 1e-5, t));
    const tan = curve.getTangentAtTime(clampedT);
    if (!tan || tan.length <= 1e-6) return null;
    return tan.normalize();
  }

  static _safeUnitNormal(curve, t, paperLib) {
    const uTan = this._safeUnitTangent(curve, t, paperLib);
    if (!uTan) return null;
    return new paperLib.Point(-uTan.y, uTan.x);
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

    if (entity.data?.isEllipseEntity || entity.data?.entity?.type === 'ellipse') {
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

    const { curves } = this._collectAllSegments(entity);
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
    if (!tracker || !anchorData?.point) return;
    const dirs = Array.isArray(anchorData.directions) && anchorData.directions.length
      ? anchorData.directions.map((d) => d.normalize())
      : (anchorData.normal ? [anchorData.normal.normalize()] : []);
    if (!dirs.length) return;

    const rays = [];
    for (const d of dirs) {
      rays.push(d);
      rays.push(d.multiply(-1));
    }

    tracker.lockedAnchor = {
      point: anchorData.point.clone(),
      normal: dirs[0],
      directions: dirs,
      rays
    };
    tracker.lockedRayIndex = 0;
    tracker.lockedRayPinned = false;
    tracker.lastPoint = anchorData.point.clone();
    if (anchorData.angle !== null && anchorData.angle !== undefined) tracker.lastAngle = anchorData.angle;
    if (anchorData.offset !== null && anchorData.offset !== undefined) tracker.lastOffset = anchorData.offset;
  }

  static clearLockedAnchor(tracker) {
    if (!tracker) return;
    tracker.lockedAnchor = null;
    tracker.lockedRayIndex = 0;
    tracker.lockedRayPinned = false;
  }

  static solveAllSteps(tracker, targetPoint, { commit = true, cycleNext = false, cycleDirection = 0 } = {}) {
    if (!tracker?.entity || !targetPoint) return null;
    const dir = cycleDirection !== 0 ? cycleDirection : (cycleNext ? 1 : 0);
    if (tracker.kind === 'circle' || tracker.entity.data?.isCircleEntity || tracker.entity.data?.isArcEntity) {
      return this._solveCircleAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }
    if (tracker.kind === 'ellipse' || tracker.entity.data?.isEllipseEntity || tracker.entity.data?.entity?.type === 'ellipse') {
      return this._solveEllipseAll(tracker, targetPoint, { commit, cycleDirection: dir });
    }
    return this._solvePathAll(tracker, targetPoint, { commit, cycleDirection: dir });
  }

  static solveLockedRay(tracker, targetPoint, { cycleDirection = 0 } = {}) {
    const anchor = tracker?.lockedAnchor;
    const rays = anchor?.rays;
    if (!anchor?.point || !rays?.length || !targetPoint) return null;

    const delta = targetPoint.subtract(anchor.point);
    let idx = tracker.lockedRayIndex || 0;

    if (cycleDirection !== 0) {
      idx = ((idx + cycleDirection) % rays.length + rays.length) % rays.length;
      tracker.lockedRayIndex = idx;
      tracker.lockedRayPinned = true;
    } else if (!tracker.lockedRayPinned && delta.length > 1e-4) {
      let bestScore = -Infinity;
      rays.forEach((rayDir, i) => {
        const score = delta.dot(rayDir);
        if (score > bestScore) {
          bestScore = score;
          idx = i;
        }
      });
      tracker.lockedRayIndex = idx;
    }

    const dir = rays[idx];
    const signedProj = delta.dot(dir);
    const dist = tracker.lockedRayPinned
      ? (Math.abs(signedProj) > 1e-4 ? Math.abs(signedProj) : delta.length)
      : Math.max(0, signedProj);

    return {
      valid: dist > 1e-4,
      startPt: anchor.point.clone(),
      endPt: anchor.point.add(dir.multiply(dist)),
      direction: dir,
      activeIndex: idx,
      total: rays.length
    };
  }

  static solveStep(tracker, targetPoint) {
    const res = this.solveAllSteps(tracker, targetPoint, { commit: true, cycleNext: false });
    return res ? res.active : null;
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

    if (ordered.length === 0) return null;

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
      .map((angle) => {
        const ex = rx * Math.cos(angle);
        const ey = ry * Math.sin(angle);
        return {
          angle,
          point: new paperLib.Point(center.x + ex * cos - ey * sin, center.y + ex * sin + ey * cos)
        };
      })
      .filter((cand) => cand.point.getDistance(targetPoint) > 1e-4);

    if (ordered.length === 0) return null;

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

  static _refineRoot(curve, tA, tB, fA, fB, targetPoint, paperLib) {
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

      const fm = this._residual(curve, mid, targetPoint, paperLib);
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

      const SAMPLES = 64;
      let prevT = 0;
      let prevF = this._residual(curve, 0, targetPoint, paperLib);

      if (!Number.isNaN(prevF) && Math.abs(prevF) < 1e-6) {
        pushUnique(curve.point1, startOffset);
      }

      for (let s = 1; s <= SAMPLES; s++) {
        const currT = s / SAMPLES;
        const currF = this._residual(curve, currT, targetPoint, paperLib);

        if (!Number.isNaN(prevF) && !Number.isNaN(currF) && prevF !== 0 && prevF * currF <= 0) {
          const rootT = this._refineRoot(curve, prevT, currT, prevF, currF, targetPoint, paperLib);
          const checkF = this._residual(curve, rootT, targetPoint, paperLib);
          if (!Number.isNaN(checkF) && Math.abs(checkF) < 1e-3) {
            const rootPt = curve.getPointAtTime(rootT);
            if (rootPt) {
              pushUnique(rootPt, startOffset + getCurveOffsetAtTime(curve, rootT, length));
            }
          }
        }
        prevT = currT;
        prevF = currF;
      }

      if (!Number.isNaN(prevF) && Math.abs(prevF) < 1e-6) {
        pushUnique(curve.point2, startOffset + length);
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