/**
 * services/engines/osnap/AnalyticPrimitives.js
 * Extractor unificado de primitivas analíticas reales (desacoplado del paper.Path visual).
 * Permite que TangentSolver, BitangentSolver y futuros solvers trabajen sobre
 * arcos circulares, elipses y sub-entidades originales (PolyCurve, Rectangle, etc.).
 */

import { getCircleRadius, resolveEllipseSpec } from './OsnapPrimitiveSolvers.js';
import { resolveCircleCenter } from '../modify/CircleIntersectionMath.js';
import { isTrulyCurved } from './TangentMath.js';
import { CornerFilletHelper } from '../../../entities/geometry/CornerFilletHelper.js';

const EPS = 1e-6;
const TWO_PI = Math.PI * 2;

function resolveDomain(entityOrItem) {
  if (!entityOrItem) return null;
  return entityOrItem.paperItem ? entityOrItem : (entityOrItem.data?.entity || null);
}

function resolvePaperItem(entityOrItem) {
  if (!entityOrItem) return null;
  return entityOrItem.paperItem || entityOrItem;
}

function isAngleOnCircularArc(arcPrim, angleRad, tol = 1e-4) {
  if (!arcPrim || arcPrim.isClosed) return true;
  const norm = (a) => ((a % TWO_PI) + TWO_PI) % TWO_PI;
  const s = norm(arcPrim.startRad);
  const e = norm(arcPrim.endRad);
  const a = norm(angleRad);

  if (arcPrim.anticlockwise) {
    const span = norm(s - e);
    const offset = norm(s - a);
    return offset <= span + tol || offset >= TWO_PI - tol;
  }
  const span = norm(e - s);
  const offset = norm(a - s);
  return offset <= span + tol || offset >= TWO_PI - tol;
}

export function isPointOnAnalyticArc(arcPrim, point, tol = 1e-4) {
  if (!arcPrim || arcPrim.isClosed || !point) return true;
  const angle = Math.atan2(point.y - arcPrim.center.y, point.x - arcPrim.center.x);
  return isAngleOnCircularArc(arcPrim, angle, tol);
}

function extractRectangleCornerArcs(domain, paperLib) {
  if (!domain || domain.type !== 'rectangle' || !domain.hasRoundedCorners?.()) return null;
  if (!domain.hasIsotropicCorners?.()) return null;

  const corners = domain.corners;
  const radii = domain.effectiveCornerRadii || domain.cornerRadii || [0, 0, 0, 0];
  const cornerData = CornerFilletHelper.computeCornerArcData(corners, radii, {
    closed: true,
    PointCtor: paperLib.Point
  });

  const arcs = [];
  for (const c of cornerData) {
    if (!c || c.radius <= EPS) continue;
    const prev = corners[(c.index - 1 + 4) % 4];
    const next = corners[(c.index + 1) % 4];
    const u1 = prev.subtract(c.vertex).normalize();
    const u2 = next.subtract(c.vertex).normalize();
    const cosTheta = Math.max(-0.9999, Math.min(0.9999, u1.dot(u2)));
    const sinHalf = Math.sin(Math.acos(cosTheta) * 0.5);
    if (Math.abs(sinHalf) <= EPS) continue;

    const center = c.vertex.add(c.bisectorDir.multiply(c.radius / sinHalf));
    const startRad = Math.atan2(c.entryPt.y - center.y, c.entryPt.x - center.x);
    const endRad = Math.atan2(c.exitPt.y - center.y, c.exitPt.x - center.x);
    const cross = (c.entryPt.x - center.x) * (c.exitPt.y - center.y) -
                  (c.entryPt.y - center.y) * (c.exitPt.x - center.x);

    arcs.push({
      kind: 'arc',
      isClosed: false,
      center: new paperLib.Point(center.x, center.y),
      radius: c.radius,
      startRad,
      endRad,
      anticlockwise: cross < 0
    });
  }

  return arcs.length > 0 ? arcs : null;
}

export function extractAnalyticPrimitives(entityOrItem, paperLib, { onlyCurved = false } = {}) {
  const domain = resolveDomain(entityOrItem);
  const item = resolvePaperItem(entityOrItem);
  if (!item || !paperLib) return [];

  // 1. Contrato explícito si una entidad futura lo implementa
  if (typeof domain?.getAnalyticSubPrimitives === 'function') {
    const custom = domain.getAnalyticSubPrimitives(paperLib, { onlyCurved });
    if (Array.isArray(custom) && custom.length > 0) {
      const filtered = onlyCurved ? custom.filter((pr) => pr.kind !== 'line') : custom;
      if (filtered.length > 0) return filtered;
    }
  }

  // 2. Primitivas circulares nativas
  if (item.data?.isCircleEntity || item.data?.isArcEntity) {
    const center = resolveCircleCenter(item);
    const radius = getCircleRadius(item);
    if (!center || radius <= EPS) return [];
    const isArc = Boolean(item.data?.isArcEntity);
    const startDeg = domain?.startAngle ?? item.data?.startAngle ?? 0;
    const endDeg = domain?.endAngle ?? item.data?.endAngle ?? 360;
    return [{
      kind: isArc ? 'arc' : 'circle',
      isClosed: !isArc,
      center: center.clone(),
      radius,
      startRad: (startDeg * Math.PI) / 180,
      endRad: (endDeg * Math.PI) / 180,
      anticlockwise: Boolean(domain?.anticlockwise ?? item.data?.anticlockwise),
      sourceItem: item
    }];
  }

  // 3. Primitivas elípticas nativas
  if (
    item.data?.isEllipseEntity || domain?.type === 'ellipse' ||
    item.data?.isEllipticalArcEntity || domain?.type === 'elliptical_arc'
  ) {
    const spec = resolveEllipseSpec(paperLib, item);
    if (!spec) return [];
    return [{
      kind: 'ellipse',
      isClosed: spec.isClosed !== false,
      spec,
      sourceItem: item
    }];
  }

  // 4. Rectángulo ortogonal/isotrópico con esquinas redondeadas -> arcos circulares exactos
  const rectArcs = extractRectangleCornerArcs(domain, paperLib);
  if (rectArcs) {
    return rectArcs;
  }

  // 5. Fallback estándar: curvas del paper.Path
  const paths = item.children?.length
    ? item.children.filter((c) => c.curves?.length)
    : (item.curves?.length ? [item] : []);

  const result = [];
  for (const path of paths) {
    for (const curve of path.curves) {
      const curved = isTrulyCurved(curve);
      if (onlyCurved && !curved) continue;
      if (curved) {
        result.push({ kind: 'bezier', curve, sourceItem: path });
      } else {
        result.push({
          kind: 'line',
          p1: curve.point1.clone(),
          p2: curve.point2.clone(),
          sourceItem: path
        });
      }
    }
  }
  return result;
}