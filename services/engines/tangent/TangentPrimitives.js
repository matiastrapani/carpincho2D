/**
 * services/engines/tangent/TangentPrimitives.js
 * Normalización de primitivas geométricas, proyecciones y validación de tangencia.
 */

import {
  getCircleRadius,
  resolveEllipseSpec,
  getNearestPointOnEllipseAnalytic,
  isAngleOnEllipticalArc
} from '../osnap/OsnapPrimitiveSolvers.js';
import { resolveCircleCenter } from '../modify/CircleIntersectionMath.js';
import { isTrulyCurved } from '../osnap/TangentMath.js';

export const EPS = 1e-6;
const TWO_PI = Math.PI * 2;

export function resolvePaperScope(entity, cadService = null) {
  const scope =
    cadService?.paper ||
    cadService?.runtime?.paper ||
    entity?.project?._scope ||
    null;
  if (!scope) {
    throw new Error('CircleTangentSolver: instancia de Paper.js no disponible.');
  }
  return scope;
}

function buildCurveChainPath(sourcePath, curves, startIdx, endIdx) {
  if (startIdx === 0 && endIdx === curves.length - 1) {
    return sourcePath;
  }

  const PathCtor = sourcePath.constructor;
  const SegCtor = curves[startIdx].segment1.constructor;
  const subPath = new PathCtor({ insert: false });

  const firstCurve = curves[startIdx];
  subPath.add(new SegCtor(
    firstCurve.segment1.point.clone(),
    null,
    firstCurve.segment1.handleOut ? firstCurve.segment1.handleOut.clone() : null
  ));

  for (let i = startIdx + 1; i <= endIdx; i++) {
    const prevCurve = curves[i - 1];
    const currCurve = curves[i];
    subPath.add(new SegCtor(
      currCurve.segment1.point.clone(),
      prevCurve.segment2.handleIn ? prevCurve.segment2.handleIn.clone() : null,
      currCurve.segment1.handleOut ? currCurve.segment1.handleOut.clone() : null
    ));
  }

  const lastCurve = curves[endIdx];
  subPath.add(new SegCtor(
    lastCurve.segment2.point.clone(),
    lastCurve.segment2.handleIn ? lastCurve.segment2.handleIn.clone() : null,
    null
  ));

  subPath.closed = false;
  return subPath;
}

function isSmoothJoint(prevCurve, nextCurve) {
  const t1 = prevCurve.getTangentAtTime?.(1) || prevCurve.getTangentAt?.(prevCurve.length);
  const t2 = nextCurve.getTangentAtTime?.(0) || nextCurve.getTangentAt?.(0);
  if (!t1 || !t2 || t1.length <= EPS || t2.length <= EPS) return true;
  return t1.normalize().dot(t2.normalize()) > 0.965; // ~15 grados máximo para considerar unión suave C1
}

export function collectPrimitives(entity) {
  if (entity.data?.isCircleEntity || entity.data?.isArcEntity) {
    const center = resolveCircleCenter(entity);
    if (!center) return [];
    return [{
      index: 0,
      kind: 'circle',
      isArc: Boolean(entity.data?.isArcEntity),
      center: center.clone(),
      radius: getCircleRadius(entity)
    }];
  }

  if (entity.data?.isEllipseEntity || entity.data?.entity?.type === 'ellipse' || entity.data?.isEllipticalArcEntity || entity.data?.entity?.type === 'elliptical_arc') {
    const paperLib = resolvePaperScope(entity);
    const spec = resolveEllipseSpec(paperLib, entity);
    if (!spec) return [];
    return [{
      index: 0,
      kind: 'ellipse',
      isClosed: spec.isClosed !== false,
      spec
    }];
  }

  const paths = entity.children?.length
    ? entity.children.filter((c) => c.curves?.length)
    : (entity.curves?.length ? [entity] : []);

  const list = [];
  let idx = 0;

  for (const path of paths) {
    const validCurves = path.curves.filter((c) => (c.length || 0) > EPS);
    if (validCurves.length === 0) continue;

    let i = 0;
    while (i < validCurves.length) {
      const curve = validCurves[i];
      if (!isTrulyCurved(curve)) {
        list.push({
          index: idx++,
          kind: 'line',
          isLinear: true,
          curve,
          parentPath: path,
          p1: curve.point1.clone(),
          p2: curve.point2.clone(),
          length: curve.length
        });
        i++;
        continue;
      }

      const chainStart = i;
      let chainEnd = i;
      while (
        chainEnd + 1 < validCurves.length &&
        isTrulyCurved(validCurves[chainEnd + 1]) &&
        isSmoothJoint(validCurves[chainEnd], validCurves[chainEnd + 1])
      ) {
        chainEnd++;
      }

      const chainPath = buildCurveChainPath(path, validCurves, chainStart, chainEnd);
      const totalLen = chainPath.length || 0;
      if (totalLen > EPS) {
        const isWholeClosedPath = chainStart === 0 && chainEnd === validCurves.length - 1 && Boolean(path.closed);
        list.push({
          index: idx++,
          kind: 'curve',
          isLinear: false,
          path: chainPath,
          curve: validCurves[chainStart],
          parentPath: path,
          isClosed: isWholeClosedPath,
          p1: chainPath.firstSegment?.point?.clone() || validCurves[chainStart].point1.clone(),
          p2: chainPath.lastSegment?.point?.clone() || validCurves[chainEnd].point2.clone(),
          length: totalLen
        });
      }

      i = chainEnd + 1;
    }
  }

  return list;
}

export function getLineMetrics(linePrim) {
  const dx = linePrim.p2.x - linePrim.p1.x;
  const dy = linePrim.p2.y - linePrim.p1.y;
  const len = Math.hypot(dx, dy);
  if (len <= EPS) return null;
  const ux = dx / len;
  const uy = dy / len;
  return { p1: linePrim.p1, p2: linePrim.p2, len, ux, uy, nx: -uy, ny: ux };
}

export function computeLineExtension(prim, tanPt) {
  if (!prim || prim.kind !== 'line' || !tanPt) return null;
  const dx = prim.p2.x - prim.p1.x;
  const dy = prim.p2.y - prim.p1.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPS) return null;

  const t = ((tanPt.x - prim.p1.x) * dx + (tanPt.y - prim.p1.y) * dy) / lenSq;
  if (t < -1e-4) return { from: prim.p1.clone(), to: tanPt.clone() };
  if (t > 1 + 1e-4) return { from: prim.p2.clone(), to: tanPt.clone() };
  return null;
}

/**
 * Calcula el punto de tangencia exacto sobre una circunferencia de centro `c` y radio `r`
 * dada la posición `center` del círculo solución de radio `R`.
 */
export function computeCircleTangencyPoint(circleCenter, circleRadius, solCenter, solRadius, paperLib) {
  const vx = solCenter.x - circleCenter.x;
  const vy = solCenter.y - circleCenter.y;
  const dist = Math.hypot(vx, vy);
  if (dist <= EPS) return null;

  const ux = vx / dist;
  const uy = vy / dist;
  const isEnclosing = solRadius > circleRadius && Math.abs(dist - (solRadius - circleRadius)) < Math.abs(dist - (solRadius + circleRadius));
  const sign = isEnclosing ? -1 : 1;

  return new paperLib.Point(
    circleCenter.x + sign * circleRadius * ux,
    circleCenter.y + sign * circleRadius * uy
  );
}

export function evalEllipseAtAngle(spec, theta, paperLib) {
  const { center, rx, ry, cos, sin } = spec;
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  const ex = rx * ct;
  const ey = ry * st;

  const txLocal = -rx * st;
  const tyLocal = ry * ct;
  const tLen = Math.hypot(txLocal, tyLocal);
  const uxLocal = tLen > EPS ? txLocal / tLen : -st;
  const uyLocal = tLen > EPS ? tyLocal / tLen : ct;

  const tangent = new paperLib.Point(
    uxLocal * cos - uyLocal * sin,
    uxLocal * sin + uyLocal * cos
  );
  const normal = new paperLib.Point(-tangent.y, tangent.x);

  return {
    point: new paperLib.Point(center.x + ex * cos - ey * sin, center.y + ex * sin + ey * cos),
    tangent,
    normal,
    angle: ((theta % TWO_PI) + TWO_PI) % TWO_PI
  };
}

export function projectAngleOnEllipseAnalytic(spec, queryPoint, seedAngle = null, maximize = false) {
  const { center, rx, ry, cos, sin } = spec;
  const dx = queryPoint.x - center.x;
  const dy = queryPoint.y - center.y;
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;

  let t;
  if (seedAngle !== null && Number.isFinite(seedAngle)) {
    t = seedAngle;
  } else {
    const base = Math.atan2(ly * rx, lx * ry);
    t = maximize ? (base + Math.PI) : base;
  }

  const diffSq = rx * rx - ry * ry;
  for (let i = 0; i < 12; i++) {
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const f = diffSq * ct * st - rx * lx * st + ry * ly * ct;
    const df = diffSq * (ct * ct - st * st) - rx * lx * ct - ry * ly * st;
    if (Math.abs(df) < 1e-12) break;
    const step = f / df;
    t -= step;
    if (Math.abs(step) < 1e-9) break;
  }
  return ((t % TWO_PI) + TWO_PI) % TWO_PI;
}

export function projectClosestOnEllipseAnalytic(spec, queryPoint, paperLib, seedAngle = null) {
  if (spec.isClosed === false) {
    const pt = getNearestPointOnEllipseAnalytic(paperLib, spec, queryPoint);
    const dx = pt.x - spec.center.x;
    const dy = pt.y - spec.center.y;
    const lx = dx * spec.cos + dy * spec.sin;
    const ly = -dx * spec.sin + dy * spec.cos;
    const angle = Math.atan2(ly / spec.ry, lx / spec.rx);
    return evalEllipseAtAngle(spec, angle, paperLib);
  }
  if (seedAngle === null) {
    const pt = getNearestPointOnEllipseAnalytic(paperLib, spec, queryPoint);
    const dx = pt.x - spec.center.x;
    const dy = pt.y - spec.center.y;
    const lx = dx * spec.cos + dy * spec.sin;
    const ly = -dx * spec.sin + dy * spec.cos;
    const angle = Math.atan2(ly / spec.ry, lx / spec.rx);
    return evalEllipseAtAngle(spec, angle, paperLib);
  }
  const angle = projectAngleOnEllipseAnalytic(spec, queryPoint, seedAngle, false);
  return evalEllipseAtAngle(spec, angle, paperLib);
}

export function projectFarthestOnEllipseAnalytic(spec, queryPoint, paperLib, seedAngle = null) {
  if (spec.isClosed !== false && seedAngle !== null && Number.isFinite(seedAngle)) {
    const angle = projectAngleOnEllipseAnalytic(spec, queryPoint, seedAngle, true);
    return evalEllipseAtAngle(spec, angle, paperLib);
  }

  const { center, rx, ry, cos, sin } = spec;
  const dx = queryPoint.x - center.x;
  const dy = queryPoint.y - center.y;
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;

  const diffSq = rx * rx - ry * ry;
  const f = (t) => diffSq * Math.cos(t) * Math.sin(t) - rx * lx * Math.sin(t) + ry * ly * Math.cos(t);
  const df = (t) => diffSq * (Math.cos(t) * Math.cos(t) - Math.sin(t) * Math.sin(t)) - rx * lx * Math.cos(t) - ry * ly * Math.sin(t);

  if (spec.isClosed === false) {
    const candidates = [spec.startRad, spec.endRad];
    let bestArcAngle = spec.startRad;
    let maxArcDistSq = -1;
    for (const cand of candidates) {
      const ex = rx * Math.cos(cand);
      const ey = ry * Math.sin(cand);
      const dSq = (ex - lx) * (ex - lx) + (ey - ly) * (ey - ly);
      if (dSq > maxArcDistSq) {
        maxArcDistSq = dSq;
        bestArcAngle = cand;
      }
    }
    let prevT = 0;
    let prevVal = f(0);
    for (let i = 1; i <= 32; i++) {
      const currT = (i / 32) * TWO_PI;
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
        if (isAngleOnEllipticalArc(spec, t)) {
          const ex = rx * Math.cos(t);
          const ey = ry * Math.sin(t);
          const dSq = (ex - lx) * (ex - lx) + (ey - ly) * (ey - ly);
          if (dSq > maxArcDistSq) {
            maxArcDistSq = dSq;
            bestArcAngle = t;
          }
        }
      }
      prevT = currT;
      prevVal = currVal;
    }
    return evalEllipseAtAngle(spec, bestArcAngle, paperLib);
  }

  let bestAngle = Math.atan2(-ly * rx, -lx * ry);
  let maxDistSq = -1;
  const steps = 32;
  let prevT = 0;
  let prevVal = f(0);

  for (let i = 1; i <= steps; i++) {
    const currT = (i / steps) * TWO_PI;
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
      const ex = rx * Math.cos(t);
      const ey = ry * Math.sin(t);
      const dSq = (ex - lx) * (ex - lx) + (ey - ly) * (ey - ly);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        bestAngle = t;
      }
    }
    prevT = currT;
    prevVal = currVal;
  }

  const angle = ((bestAngle % TWO_PI) + TWO_PI) % TWO_PI;
  return evalEllipseAtAngle(spec, angle, paperLib);
}

/**
 * Proyecta un centro candidato sobre una primitiva, contemplando también tangencia envolvente
 * (punto antipodal del círculo) cuando `encloseCircle` es true.
 */
export function projectCenterToPrimitive(prim, centerPt, paperLib, { encloseCircle = false } = {}) {
  if (prim.kind === 'line') {
    const m = getLineMetrics(prim);
    if (!m) return null;
    const d = (centerPt.x - m.p1.x) * m.nx + (centerPt.y - m.p1.y) * m.ny;
    return {
      point: new paperLib.Point(centerPt.x - d * m.nx, centerPt.y - d * m.ny),
      tangent: new paperLib.Point(m.ux, m.uy),
      normal: new paperLib.Point(m.nx, m.ny)
    };
  }

  if (prim.kind === 'circle') {
    const v = centerPt.subtract(prim.center);
    const radial = v.length > EPS ? v.normalize() : new paperLib.Point(1, 0);
    const sign = encloseCircle ? -1 : 1;
    return {
      point: prim.center.add(radial.multiply(sign * prim.radius)),
      tangent: new paperLib.Point(-radial.y, radial.x),
      normal: radial
    };
  }

  if (prim.kind === 'ellipse' && prim.spec) {
    return encloseCircle
      ? projectFarthestOnEllipseAnalytic(prim.spec, centerPt, paperLib)
      : projectClosestOnEllipseAnalytic(prim.spec, centerPt, paperLib);
  }

  const host = prim.path || prim.parentPath || prim.curve;
  const loc = host.getNearestLocation(centerPt);
  if (!loc?.point) return null;
  return {
    point: loc.point.clone(),
    tangent: loc.tangent ? loc.tangent.clone() : null,
    normal: loc.normal ? loc.normal.clone() : null
  };
}

export function isOrthogonalTangency(center, proj, tol = 0.035) {
  if (!proj?.tangent || proj.tangent.length <= EPS) return true;
  const rad = center.subtract(proj.point);
  if (rad.length <= EPS) return false;
  return Math.abs(rad.normalize().dot(proj.tangent.normalize())) < tol;
}