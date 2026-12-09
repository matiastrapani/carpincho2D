/**
 * services/engines/OsnapPrimitiveSolvers.js - Solvers geométricos discretos para OSNAP
 * (Círculos, Puntos y Contornos de Rasters) sin dependencias globales.
 */

import {
  resolveCircleCenter,
  isAngleOnArc,
  isPointOnArc,
  getArcKeyPoints
} from './CircleIntersectionMath.js';

const rasterContourCache = new WeakMap();

function requirePaper(paperInst, caller) {
  if (!paperInst) throw new Error(`${caller}: instancia de Paper.js requerida.`);
  return paperInst;
}

export function getCircleRadius(circle) {
  return circle?.data?.radius || ((circle?.bounds?.width || 0) / 2);
}

function getRasterSignature(raster) {
  const w = raster.width || 0;
  const h = raster.height || 0;
  const mVals = Array.isArray(raster.matrix?.values) ? raster.matrix.values.join(',') : '';
  const b = raster.bounds;
  const bKey = b ? `${b.x},${b.y},${b.width},${b.height}` : '';
  return `${w}x${h}|${mVals}|${bKey}`;
}

export function buildRasterContourPath(paperInst, raster) {
  if (!raster) return null;
  const p = requirePaper(paperInst, 'buildRasterContourPath');
  const signature = getRasterSignature(raster);
  const cached = rasterContourCache.get(raster);

  if (cached && cached.signature === signature && cached.path) {
    return cached.path;
  }

  if (cached?.path) {
    cached.path.remove();
  }

  const contourPath = createRasterContourPath(p, raster);
  if (contourPath) {
    rasterContourCache.set(raster, { signature, path: contourPath });
  }
  return contourPath;
}

function createRasterContourPath(p, raster) {

  if (raster.width && raster.height && raster.matrix) {
    const halfW = raster.width / 2;
    const halfH = raster.height / 2;
    const m = raster.matrix;
    return new p.Path({
      segments: [
        m.transform(new p.Point(-halfW, -halfH)),
        m.transform(new p.Point(halfW, -halfH)),
        m.transform(new p.Point(halfW, halfH)),
        m.transform(new p.Point(-halfW, halfH))
      ],
      closed: true,
      insert: false
    });
  }

  const b = raster.bounds;
  if (b && b.width > 0 && b.height > 0) {
    return new p.Path({
      segments: [b.topLeft, b.topRight, b.bottomRight, b.bottomLeft],
      closed: true,
      insert: false
    });
  }

  return null;
}

export function collectPrimitiveOsnapCandidates({
  paperInst,
  snapFilters,
  circleTargets,
  rasterTargets,
  pointTargets,
  rasterContourMap,
  zoom,
  snapRadius,
  mousePoint,
  isSelfPoint
}) {
  const p = requirePaper(paperInst, 'collectPrimitiveOsnapCandidates');
  const candidates = [];

  circleTargets.forEach((circle) => {
    const rawCenter = resolveCircleCenter(circle);
    if (!rawCenter) return;
    const center = rawCenter.clone();
    const radius = getCircleRadius(circle);
    const isArc = Boolean(circle.data?.isArcEntity);

    if (isArc) {
      const keys = getArcKeyPoints(p, circle);
      if (keys) {
        if (snapFilters.endpoint) {
          [keys.startPoint, keys.endPoint].forEach((ep) => {
            const dist = ep.getDistance(mousePoint);
            if (!isSelfPoint(ep) && dist <= snapRadius) {
              candidates.push({ point: ep, type: 'endpoint', entity: circle, dist, priority: 1 });
            }
          });
        }
        if (snapFilters.midpoint) {
          const dist = keys.midPoint.getDistance(mousePoint);
          if (!isSelfPoint(keys.midPoint) && dist <= snapRadius) {
            candidates.push({ point: keys.midPoint, type: 'midpoint', entity: circle, dist, priority: 2 });
          }
        }
      }
    }

    if (snapFilters.quadrant) {
      [
        { pt: center.add(new p.Point(radius, 0)), angle: 0 },
        { pt: center.add(new p.Point(0, -radius)), angle: -90 },
        { pt: center.add(new p.Point(-radius, 0)), angle: 180 },
        { pt: center.add(new p.Point(0, radius)), angle: 90 }
      ].forEach(({ pt: qPt, angle }) => {
        if (isArc && !isAngleOnArc(circle, angle)) return;
        const dist = qPt.getDistance(mousePoint);
        if (!isSelfPoint(qPt) && dist <= snapRadius) {
          candidates.push({ point: qPt, type: 'quadrant', entity: circle, dist, priority: 0 });
        }
      });
    }

    if (snapFilters.center && !isSelfPoint(center)) {
      const distToCenter = center.getDistance(mousePoint);
      const distToEdge = Math.abs(distToCenter - radius);
      const onEdgeArc = !isArc || isPointOnArc(circle, mousePoint);
      if (distToCenter <= snapRadius) {
        candidates.push({ point: center.clone(), type: 'center', entity: circle, dist: distToCenter, priority: 0 });
      } else if (distToEdge <= snapRadius && onEdgeArc) {
        candidates.push({ point: center.clone(), type: 'center', entity: circle, dist: distToEdge + (5 / zoom), priority: 1 });
      }
    }
  });

  rasterTargets.forEach((raster) => {
    const contour = rasterContourMap.get(raster);
    if (!contour) return;

    if (snapFilters.endpoint) {
      contour.segments.forEach((seg) => {
        const dist = seg.point.getDistance(mousePoint);
        if (!isSelfPoint(seg.point) && dist <= snapRadius) {
          candidates.push({ point: seg.point.clone(), type: 'endpoint', entity: raster, dist, priority: 1 });
        }
      });
    }

    if (snapFilters.midpoint) {
      contour.curves.forEach((curve) => {
        const mid = curve?.length > 0 ? curve.getPointAt(curve.length * 0.5) : null;
        if (mid && !isSelfPoint(mid)) {
          const dist = mid.getDistance(mousePoint);
          if (dist <= snapRadius) {
            candidates.push({ point: mid, type: 'midpoint', entity: raster, dist, priority: 2 });
          }
        }
      });
    }

    if (snapFilters.center) {
      const centerPt = contour.bounds?.center || raster.position;
      if (centerPt && !isSelfPoint(centerPt)) {
        const edgePt = contour.getNearestPoint(mousePoint);
        const distToEdge = edgePt ? edgePt.getDistance(mousePoint) : Infinity;
        if (distToEdge <= snapRadius) {
          candidates.push({
            point: centerPt.clone(),
            type: 'center',
            entity: raster,
            dist: distToEdge,
            priority: 3
          });
        }
      }
    }
  });

  if (snapFilters.node) {
    pointTargets.forEach((ent) => {
      const pt = ent.position;
      const dist = pt.getDistance(mousePoint);
      if (!isSelfPoint(pt) && dist <= snapRadius) {
        candidates.push({ point: new p.Point(pt.x, pt.y), type: 'node', entity: ent, dist, priority: 0 });
      }
    });
  }

  return candidates;
}