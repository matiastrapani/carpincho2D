/**
 * services/engines/osnap/OsnapPrimitiveSolvers.js - Solvers geométricos discretos para OSNAP
 * (Círculos, Puntos y Contornos de Rasters) sin dependencias globales.
 */

import {
  resolveCircleCenter,
  isAngleOnArc,
  isPointOnArc,
  getArcKeyPoints
} from '../modify/CircleIntersectionMath.js';

const rasterContourCache = new WeakMap();
const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

// Nodos y pesos de cuadratura Gauss-Legendre de 16 puntos en [-1, 1]
const GL16_X = [
  -0.9894009349916499, -0.9445750230732326, -0.8656312023878318, -0.7554044083550030,
  -0.6178762444026438, -0.4580167776572274, -0.2816035507792589, -0.0950125098376374,
   0.0950125098376374,  0.2816035507792589,  0.4580167776572274,  0.6178762444026438,
   0.7554044083550030,  0.8656312023878318,  0.9445750230732326,  0.9894009349916499
];
const GL16_W = [
  0.0271524594117541, 0.0622535239386479, 0.0951585116824928, 0.1246289712555339,
  0.1495959888165767, 0.1691565193950025, 0.1826034150449236, 0.1894506104550685,
  0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767,
  0.1246289712555339, 0.0951585116824928, 0.0622535239386479, 0.0271524594117541
];

function requirePaper(paperInst, caller) {
  if (!paperInst) throw new Error(`${caller}: instancia de Paper.js requerida.`);
  return paperInst;
}

export function getCircleRadius(circle) {
  return circle?.data?.radius || ((circle?.bounds?.width || 0) / 2);
}

export function resolveEllipseSpec(paperInst, ellipse) {
  const p = requirePaper(paperInst, 'resolveEllipseSpec');
  const domain = ellipse?.data?.entity || (ellipse?.paperItem ? ellipse : null);
  const rawCenter = domain?.center || ellipse?.data?.centerPt || ellipse?.position;
  const rx = Number.isFinite(domain?.radiusX) ? domain.radiusX : ellipse?.data?.radiusX;
  const ry = Number.isFinite(domain?.radiusY) ? domain.radiusY : ellipse?.data?.radiusY;
  if (!rawCenter || !Number.isFinite(rx) || !Number.isFinite(ry) || rx <= 0 || ry <= 0) {
    return null;
  }
  const rotDeg = Number.isFinite(domain?.rotationAngle)
    ? domain.rotationAngle
    : (Number.isFinite(ellipse?.data?.rotationAngle) ? ellipse.data.rotationAngle : 0);
  const rotRad = rotDeg * DEG_TO_RAD;
  const isArc = Boolean(
    domain?.type === 'elliptical_arc' ||
    ellipse?.data?.isEllipticalArcEntity ||
    ellipse?.data?.entity?.type === 'elliptical_arc'
  );
  const startDeg = Number.isFinite(domain?.startAngle)
    ? domain.startAngle
    : (Number.isFinite(ellipse?.data?.startAngle) ? ellipse.data.startAngle : 0);
  const endDeg = Number.isFinite(domain?.endAngle)
    ? domain.endAngle
    : (Number.isFinite(ellipse?.data?.endAngle) ? ellipse.data.endAngle : 360);
  const anticlockwise = Boolean(
    domain?.anticlockwise !== undefined ? domain.anticlockwise : ellipse?.data?.anticlockwise
  );

  return {
    center: new p.Point(rawCenter.x, rawCenter.y),
    rx,
    ry,
    rotRad,
    cos: Math.cos(rotRad),
    sin: Math.sin(rotRad),
    isClosed: !isArc,
    startAngle: startDeg,
    endAngle: endDeg,
    startRad: startDeg * DEG_TO_RAD,
    endRad: endDeg * DEG_TO_RAD,
    anticlockwise
  };
}

export function evalPointOnEllipseSpec(paperInst, spec, thetaRad) {
  const p = requirePaper(paperInst, 'evalPointOnEllipseSpec');
  const { center, rx, ry, cos, sin } = spec;
  const ex = rx * Math.cos(thetaRad);
  const ey = ry * Math.sin(thetaRad);
  return new p.Point(
    center.x + ex * cos - ey * sin,
    center.y + ex * sin + ey * cos
  );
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
  if (Math.abs(diffSq) > 1e-12) {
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
  }
  return ((t % TWO_PI) + TWO_PI) % TWO_PI;
}

export function isAngleOnEllipticalArc(spec, thetaRad, tolRad = 1e-4) {
  if (!spec || spec.isClosed !== false) return true;
  const normTheta = ((thetaRad % TWO_PI) + TWO_PI) % TWO_PI;
  const start = ((spec.startRad % TWO_PI) + TWO_PI) % TWO_PI;
  const end = ((spec.endRad % TWO_PI) + TWO_PI) % TWO_PI;
  const sweep = spec.anticlockwise
    ? (((start - end) % TWO_PI) + TWO_PI) % TWO_PI
    : (((end - start) % TWO_PI) + TWO_PI) % TWO_PI;
  if (sweep <= 1e-7 || sweep >= TWO_PI - 1e-7) return true;
  const offset = spec.anticlockwise
    ? (((start - normTheta) % TWO_PI) + TWO_PI) % TWO_PI
    : (((normTheta - start) % TWO_PI) + TWO_PI) % TWO_PI;
  return offset <= sweep + tolRad || offset >= TWO_PI - tolRad;
}

export function isPointOnEllipticalArc(spec, pt, tolRad = 1e-3) {
  if (!spec || spec.isClosed !== false || !pt) return true;
  const dx = pt.x - spec.center.x;
  const dy = pt.y - spec.center.y;
  const lx = dx * spec.cos + dy * spec.sin;
  const ly = -dx * spec.sin + dy * spec.cos;
  const theta = Math.atan2(ly / spec.ry, lx / spec.rx);
  return isAngleOnEllipticalArc(spec, theta, tolRad);
}

export function getEllipticalArcKeyPoints(paperInst, spec) {
  const p = requirePaper(paperInst, 'getEllipticalArcKeyPoints');
  const startPt = evalPointOnEllipseSpec(p, spec, spec.startRad);
  const endPt = evalPointOnEllipseSpec(p, spec, spec.endRad);
  const start = ((spec.startRad % TWO_PI) + TWO_PI) % TWO_PI;
  const end = ((spec.endRad % TWO_PI) + TWO_PI) % TWO_PI;
  const sweep = spec.anticlockwise
    ? (((start - end) % TWO_PI) + TWO_PI) % TWO_PI
    : (((end - start) % TWO_PI) + TWO_PI) % TWO_PI;
  const theta0 = start;
  const theta1 = spec.anticlockwise ? (start - sweep) : (start + sweep);
  const totalArcLen = Math.abs(integrateEllipticArcLength(spec.rx, spec.ry, theta0, theta1));
  const halfDeltaS = (spec.anticlockwise ? -0.5 : 0.5) * totalArcLen;
  const midRad = invertEllipticArcLength(spec.rx, spec.ry, theta0, halfDeltaS);
  const midPt = evalPointOnEllipseSpec(p, spec, midRad);
  return { startPoint: startPt, endPoint: endPt, midPoint: midPt };
}

export function getNearestPointOnEllipseAnalytic(paperInst, spec, queryPoint) {
  const p = requirePaper(paperInst, 'getNearestPointOnEllipseAnalytic');
  const angle = projectAngleOnEllipseAnalytic(spec, queryPoint, null, false);
  const cand = evalPointOnEllipseSpec(p, spec, angle);
  if (spec.isClosed !== false || isAngleOnEllipticalArc(spec, angle)) {
    return cand;
  }
  const startPt = evalPointOnEllipseSpec(p, spec, spec.startRad);
  const endPt = evalPointOnEllipseSpec(p, spec, spec.endRad);
  return startPt.getDistance(queryPoint) <= endPt.getDistance(queryPoint) ? startPt : endPt;
}

export function integrateEllipticArcLength(rx, ry, theta0, theta1) {
  const span = theta1 - theta0;
  if (Math.abs(span) < 1e-14) return 0;
  const half = 0.5 * span;
  const mid = 0.5 * (theta0 + theta1);
  let sum = 0;
  for (let i = 0; i < 16; i++) {
    const t = mid + half * GL16_X[i];
    const ds = Math.hypot(rx * Math.sin(t), ry * Math.cos(t));
    sum += GL16_W[i] * ds;
  }
  return sum * half;
}

export function invertEllipticArcLength(rx, ry, theta0, targetDeltaS) {
  if (Math.abs(targetDeltaS) < 1e-12) return theta0;
  const avgR = Math.max(1e-9, 0.5 * (rx + ry));
  let theta = theta0 + targetDeltaS / avgR;
  for (let iter = 0; iter < 14; iter++) {
    const err = integrateEllipticArcLength(rx, ry, theta0, theta) - targetDeltaS;
    if (Math.abs(err) < 1e-11) break;
    const ds = Math.hypot(rx * Math.sin(theta), ry * Math.cos(theta));
    if (ds < 1e-12) break;
    theta -= err / ds;
  }
  return theta;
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
  ellipseTargets = [],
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
        candidates.push({ point: center.clone(), type: 'center', entity: circle, dist: distToEdge + (5 / zoom), priority: 3 });
      }
    }
  });

  ellipseTargets.forEach((ellipse) => {
    const spec = resolveEllipseSpec(p, ellipse);
    if (!spec) return;
    const { center, rx, ry, cos, sin } = spec;
    const isArc = spec.isClosed === false;

    if (isArc) {
      const keys = getEllipticalArcKeyPoints(p, spec);
      if (snapFilters.endpoint) {
        [keys.startPoint, keys.endPoint].forEach((ep) => {
          const dist = ep.getDistance(mousePoint);
          if (!isSelfPoint(ep) && dist <= snapRadius) {
            candidates.push({ point: ep, type: 'endpoint', entity: ellipse, dist, priority: 1 });
          }
        });
      }
      if (snapFilters.midpoint) {
        const dist = keys.midPoint.getDistance(mousePoint);
        if (!isSelfPoint(keys.midPoint) && dist <= snapRadius) {
          candidates.push({ point: keys.midPoint, type: 'midpoint', entity: ellipse, dist, priority: 2 });
        }
      }
    }

    if (snapFilters.quadrant) {
      [
        { pt: new p.Point(center.x + rx * cos, center.y + rx * sin), theta: 0 },
        { pt: new p.Point(center.x - rx * cos, center.y - rx * sin), theta: Math.PI },
        { pt: new p.Point(center.x - ry * sin, center.y + ry * cos), theta: Math.PI * 0.5 },
        { pt: new p.Point(center.x + ry * sin, center.y - ry * cos), theta: Math.PI * 1.5 }
      ].forEach(({ pt: qPt, theta }) => {
        if (isArc && !isAngleOnEllipticalArc(spec, theta)) return;
        const dist = qPt.getDistance(mousePoint);
        if (!isSelfPoint(qPt) && dist <= snapRadius) {
          candidates.push({ point: qPt, type: 'quadrant', entity: ellipse, dist, priority: 0 });
        }
      });
    }

    if (snapFilters.center && !isSelfPoint(center)) {
      const distToCenter = center.getDistance(mousePoint);
      if (distToCenter <= snapRadius) {
        candidates.push({ point: center.clone(), type: 'center', entity: ellipse, dist: distToCenter, priority: 0 });
      } else {
        const nearestOnContour = getNearestPointOnEllipseAnalytic(p, spec, mousePoint);
        const distToEdge = nearestOnContour.getDistance(mousePoint);
        if (distToEdge <= snapRadius) {
          candidates.push({ point: center.clone(), type: 'center', entity: ellipse, dist: distToEdge + (5 / zoom), priority: 3 });
        }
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