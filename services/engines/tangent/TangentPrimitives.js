/**
 * services/engines/tangent/TangentPrimitives.js
 * Normalización de primitivas geométricas, proyecciones y validación de tangencia.
 */

import { getCircleRadius } from '../OsnapPrimitiveSolvers.js';
import { resolveCircleCenter } from '../CircleIntersectionMath.js';
import { isTrulyCurved } from '../TangentMath.js';

export const EPS = 1e-6;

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