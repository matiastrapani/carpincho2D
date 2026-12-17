/**
 * services/engines/EllipseIntersectionMath.js - Intersecciones analíticas exactas
 * para entidades elípticas (elipse/arco elíptico vs. elipse/arco elíptico, recta y Bézier).
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function requirePaper(paperInst, caller) {
  if (!paperInst) {
    throw new Error(`${caller}: instancia de Paper.js requerida.`);
  }
  return paperInst;
}

export function resolveEllipseParams(item) {
  const data = item?.data;
  const center = data?.centerPt || item?.position || null;
  const radiusX = Number.isFinite(data?.radiusX) ? data.radiusX : ((item?.bounds?.width || 0) * 0.5);
  const radiusY = Number.isFinite(data?.radiusY) ? data.radiusY : ((item?.bounds?.height || 0) * 0.5);
  const rotationAngle = Number.isFinite(data?.rotationAngle) ? data.rotationAngle : 0;
  if (!center || !(radiusX > 0) || !(radiusY > 0)) return null;
  return { center, radiusX, radiusY, rotationAngle };
}

export function normalizeEllipticalAngle(deg) {
  if (!Number.isFinite(deg)) return 0;
  let a = deg % 360;
  if (a <= -180) a += 360;
  if (a > 180) a -= 360;
  return Object.is(a, -0) ? 0 : a;
}

function toLocalNormalized(params, pt) {
  const phi = -params.rotationAngle * DEG_TO_RAD;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx = pt.x - params.center.x;
  const dy = pt.y - params.center.y;
  const lx = dx * cosP - dy * sinP;
  const ly = dx * sinP + dy * cosP;
  return { nx: lx / params.radiusX, ny: ly / params.radiusY };
}

function fromLocalNormalized(p, params, nx, ny) {
  const lx = nx * params.radiusX;
  const ly = ny * params.radiusY;
  const phi = params.rotationAngle * DEG_TO_RAD;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  return new p.Point(
    params.center.x + lx * cosP - ly * sinP,
    params.center.y + lx * sinP + ly * cosP
  );
}

function pointAtParamRad(p, params, thetaRad) {
  return fromLocalNormalized(p, params, Math.cos(thetaRad), Math.sin(thetaRad));
}

function ellipseImplicitValue(params, pt) {
  const { nx, ny } = toLocalNormalized(params, pt);
  return (nx * nx + ny * ny) - 1;
}

export function isAngleOnEllipticalArc(item, angleDeg, tolDeg = 1e-3) {
  if (!item?.data?.isEllipticalArcEntity) return true;
  const { startAngle = 0, endAngle = 90, anticlockwise = false } = item.data;
  const norm = normalizeEllipticalAngle(angleDeg);
  const sweep = ((anticlockwise ? (startAngle - endAngle) : (endAngle - startAngle)) % 360 + 360) % 360;
  const offset = ((anticlockwise ? (startAngle - norm) : (norm - startAngle)) % 360 + 360) % 360;
  return offset <= sweep + tolDeg || offset >= 360 - tolDeg;
}

export function isPointOnEllipticalArc(item, pt, tolDeg = 1e-3) {
  if (!item?.data?.isEllipticalArcEntity || !pt) return true;
  const params = resolveEllipseParams(item);
  if (!params) return false;
  const { nx, ny } = toLocalNormalized(params, pt);
  const angleDeg = Math.atan2(ny, nx) * RAD_TO_DEG;
  return isAngleOnEllipticalArc(item, angleDeg, tolDeg);
}

function isStraightCurve(curve) {
  if (!curve) return false;
  const h1 = curve.handle1;
  const h2 = curve.handle2;
  const h1Zero = !h1 || (Math.abs(h1.x) <= 1e-12 && Math.abs(h1.y) <= 1e-12);
  const h2Zero = !h2 || (Math.abs(h2.x) <= 1e-12 && Math.abs(h2.y) <= 1e-12);
  return h1Zero && h2Zero;
}

function solveScalarRootsOnInterval(evalFn, tStart, tEnd, steps, endTol, tangencyTol, onRoot) {
  const dt = (tEnd - tStart) / steps;
  const samples = new Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    samples[i] = evalFn(tStart + i * dt);
  }

  if (Math.abs(samples[0]) <= endTol) onRoot(tStart);
  if (Math.abs(samples[steps]) <= endTol) onRoot(tEnd);

  for (let i = 1; i <= steps; i++) {
    const t0 = tStart + (i - 1) * dt;
    const t1 = tStart + i * dt;
    const f0 = samples[i - 1];
    const f1 = samples[i];

    if (f0 === 0 || f1 === 0 || (f0 < 0 && f1 > 0) || (f0 > 0 && f1 < 0)) {
      let lo = t0;
      let hi = t1;
      let loVal = f0;
      for (let iter = 0; iter < 24; iter++) {
        const mid = 0.5 * (lo + hi);
        const midVal = evalFn(mid);
        if ((loVal <= 0 && midVal <= 0) || (loVal >= 0 && midVal >= 0)) {
          lo = mid;
          loVal = midVal;
        } else {
          hi = mid;
        }
      }
      onRoot(0.5 * (lo + hi));
      continue;
    }

    if (i < steps) {
      const f2 = samples[i + 1];
      if ((f1 <= f0 && f1 <= f2) || (f1 >= f0 && f1 >= f2)) {
        let a = t0;
        let b = tStart + (i + 1) * dt;
        for (let iter = 0; iter < 24; iter++) {
          const m1 = a + (b - a) / 3;
          const m2 = b - (b - a) / 3;
          if (Math.abs(evalFn(m1)) < Math.abs(evalFn(m2))) {
            b = m2;
          } else {
            a = m1;
          }
        }
        const tStar = 0.5 * (a + b);
        if (Math.abs(evalFn(tStar)) <= tangencyTol) {
          onRoot(tStar);
        }
      }
    }
  }
}

export function intersectEllipseEllipse(paperInst, ellipseA, ellipseB) {
  const p = requirePaper(paperInst, 'intersectEllipseEllipse');
  const paramsA = resolveEllipseParams(ellipseA);
  const paramsB = resolveEllipseParams(ellipseB);
  if (!paramsA || !paramsB) return [];

  const maxRA = Math.max(paramsA.radiusX, paramsA.radiusY);
  const maxRB = Math.max(paramsB.radiusX, paramsB.radiusY);
  const distCenters = paramsA.center.getDistance(paramsB.center);
  const tol = Math.max(1e-9, 1e-6 * Math.max(maxRA, maxRB));

  if (distCenters > maxRA + maxRB + tol) return [];

  const results = [];
  const pushUnique = (thetaRad) => {
    const pt = pointAtParamRad(p, paramsA, thetaRad);
    if (!results.some((existing) => existing.getDistance(pt) <= tol * 10)) {
      results.push(pt);
    }
  };

  const evalImplicitB = (thetaRad) => ellipseImplicitValue(paramsB, pointAtParamRad(p, paramsA, thetaRad));

  // Muestreo fino sobre [0, 2π) para capturar las hasta 4 raíces exactas entre dos elipses
  solveScalarRootsOnInterval(evalImplicitB, 0, Math.PI * 2, 128, 1e-6, 1e-6, pushUnique);

  // Si ellipseB es un arco elíptico abierto, evaluar explícitamente sus 2 extremos sobre ellipseA
  if (ellipseB?.data?.isEllipticalArcEntity && ellipseB.segments?.length >= 2) {
    const { startAngle = 0, endAngle = 90 } = ellipseB.data;
    [startAngle, endAngle].forEach((deg) => {
      const endPt = pointAtParamRad(p, paramsB, deg * DEG_TO_RAD);
      const { nx, ny } = toLocalNormalized(paramsA, endPt);
      const radialErr = Math.abs(Math.hypot(nx, ny) - 1);
      if (radialErr <= 1e-4) {
        const exactPt = fromLocalNormalized(p, paramsA, nx / Math.hypot(nx, ny), ny / Math.hypot(nx, ny));
        if (!results.some((existing) => existing.getDistance(exactPt) <= tol * 10)) {
          results.push(exactPt);
        }
      }
    });
  }

  return results.filter((pt) => isPointOnEllipticalArc(ellipseA, pt) && isPointOnEllipticalArc(ellipseB, pt));
}

function intersectEllipseWithBezierCurve(p, curve, params, tol) {
  const results = [];
  const pushUnique = (t) => {
    const pt = curve.getPointAtTime(t);
    if (!pt) return;
    const exactPt = new p.Point(pt.x, pt.y);
    if (!results.some((existing) => existing.getDistance(exactPt) <= tol * 10)) {
      results.push(exactPt);
    }
  };

  const evalFn = (t) => {
    const pt = curve.getPointAtTime(t);
    return pt ? ellipseImplicitValue(params, pt) : 0;
  };

  solveScalarRootsOnInterval(evalFn, 0, 1, 48, 1e-5, 1e-6, pushUnique);
  return results;
}

export function intersectEllipseWithPath(paperInst, ellipse, path, isDynamicCurve = null) {
  if (!ellipse || !path?.curves) return [];

  const p = requirePaper(paperInst, 'intersectEllipseWithPath');
  const params = resolveEllipseParams(ellipse);
  if (!params) return [];

  const maxR = Math.max(params.radiusX, params.radiusY);
  const tol = Math.max(1e-9, 1e-6 * maxR);
  const points = [];

  path.curves.forEach((curve) => {
    if (!curve || curve.length <= 1e-12 || isDynamicCurve?.(curve)) return;

    // Segmentos rectos: transformación afín al espacio unitario de la elipse -> cuadrática exacta
    if (isStraightCurve(curve)) {
      const u1 = toLocalNormalized(params, curve.point1);
      const u2 = toLocalNormalized(params, curve.point2);
      const dx = u2.nx - u1.nx;
      const dy = u2.ny - u1.ny;
      const segLenSq = dx * dx + dy * dy;
      if (segLenSq <= 1e-24) return;

      const segLen = Math.sqrt(segLenSq);
      const a = segLenSq;
      const b = 2 * (u1.nx * dx + u1.ny * dy);
      const c = u1.nx * u1.nx + u1.ny * u1.ny - 1;
      const disc = b * b - 4 * a * c;
      const normTol = 1e-6;
      const discTol = 8 * a * normTol;

      if (disc < -discTol) return;

      const paramTol = Math.max(1e-5, 5e-4 / segLen);
      if (disc <= discTol) {
        const t = -b / (2 * a);
        if (t >= -paramTol && t <= 1 + paramTol) {
          const ct = Math.max(0, Math.min(1, t));
          points.push(fromLocalNormalized(p, params, u1.nx + ct * dx, u1.ny + ct * dy));
        }
        return;
      }

      const sqrtDisc = Math.sqrt(disc);
      const inv2a = 0.5 / a;
      [(-b - sqrtDisc) * inv2a, (-b + sqrtDisc) * inv2a].forEach((t) => {
        if (t >= -paramTol && t <= 1 + paramTol) {
          const ct = Math.max(0, Math.min(1, t));
          points.push(fromLocalNormalized(p, params, u1.nx + ct * dx, u1.ny + ct * dy));
        }
      });
      return;
    }

    points.push(...intersectEllipseWithBezierCurve(p, curve, params, tol));
  });

  return points.filter((pt) => isPointOnEllipticalArc(ellipse, pt));
}
