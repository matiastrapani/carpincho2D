/**
 * services/engines/osnap/OsnapCurveExtrema.js - Cálculo de cuadrantes (extremos en X/Y) sobre curvas Bézier
 */

const GEOM_EPSILON = 1e-6;
const PARAM_MARGIN = 1e-4;
const AXIS_TANGENT_TOL = 1e-2; // ~0.57° respecto al eje X o Y

function solveAxisExtrema(p0, p1, p2, p3, outRoots) {
  const d0 = p1 - p0;
  const d1 = p2 - p1;
  const d2 = p3 - p2;

  const a = d0 - 2 * d1 + d2;
  const b = 2 * (d1 - d0);
  const c = d0;

  if (Math.abs(a) <= 1e-9) {
    if (Math.abs(b) > 1e-9) {
      const t = -c / b;
      if (t > PARAM_MARGIN && t < 1 - PARAM_MARGIN) outRoots.push(t);
    }
    return;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return;

  if (disc <= 1e-12) {
    const t = -b / (2 * a);
    if (t > PARAM_MARGIN && t < 1 - PARAM_MARGIN) outRoots.push(t);
    return;
  }

  const sqrtDisc = Math.sqrt(disc);
  const inv2a = 0.5 / a;
  const t1 = (-b - sqrtDisc) * inv2a;
  const t2 = (-b + sqrtDisc) * inv2a;

  if (t1 > PARAM_MARGIN && t1 < 1 - PARAM_MARGIN) outRoots.push(t1);
  if (t2 > PARAM_MARGIN && t2 < 1 - PARAM_MARGIN) outRoots.push(t2);
}

function hasHorizontalOrVerticalTangentAtEndpoint(curve, atStart) {
  const t = atStart ? 0 : 1;
  const tangent = curve.getTangentAtTime(t);
  if (!tangent) return false;

  const len = tangent.length;
  if (len <= GEOM_EPSILON) return false;

  const ux = tangent.x / len;
  const uy = tangent.y / len;

  // Tangente horizontal (extremo en Y) o vertical (extremo en X)
  const isHorizontal = Math.abs(uy) <= AXIS_TANGENT_TOL && Math.abs(ux) > 1 - AXIS_TANGENT_TOL;
  const isVertical = Math.abs(ux) <= AXIS_TANGENT_TOL && Math.abs(uy) > 1 - AXIS_TANGENT_TOL;
  if (!isHorizontal && !isVertical) return false;

  // Verificar además que sea extremo local sobre la curva (no solo un punto de inflexión)
  const sampleT = atStart ? 1e-2 : 1 - 1e-2;
  const edgePt = curve.getPointAtTime(t);
  const samplePt = curve.getPointAtTime(sampleT);
  if (!edgePt || !samplePt) return false;

  if (isHorizontal) return Math.abs(samplePt.y - edgePt.y) > GEOM_EPSILON;
  return Math.abs(samplePt.x - edgePt.x) > GEOM_EPSILON;
}

export function getCurveQuadrantCandidates(paperInst, target, mousePoint, snapRadius, isSelfPoint, isDynamicCurve = null) {
  if (!paperInst) throw new Error('getCurveQuadrantCandidates: instancia de Paper.js requerida.');
  const p = paperInst;
  if (!(target instanceof p.Path) || !Array.isArray(target.curves)) return [];

  const results = [];

  target.curves.forEach((curve) => {
    if (!curve || curve.isLinear() || curve.length <= GEOM_EPSILON || isDynamicCurve?.(curve)) return;

    const p0 = curve.point1;
    const p3 = curve.point2;
    const p1x = p0.x + curve.handle1.x;
    const p1y = p0.y + curve.handle1.y;
    const p2x = p3.x + curve.handle2.x;
    const p2y = p3.y + curve.handle2.y;

    const roots = [];
    solveAxisExtrema(p0.x, p1x, p2x, p3.x, roots);
    solveAxisExtrema(p0.y, p1y, p2y, p3.y, roots);

    if (hasHorizontalOrVerticalTangentAtEndpoint(curve, true)) roots.push(0);
    if (hasHorizontalOrVerticalTangentAtEndpoint(curve, false)) roots.push(1);

    if (roots.length === 0) return;

    roots.sort((u, v) => u - v);
    let lastT = -1;

    for (const t of roots) {
      if (lastT >= 0 && t - lastT < 1e-5) continue;
      lastT = t;

      const pt = curve.getPointAtTime(t);
      if (!pt || isSelfPoint(pt)) continue;

      const dist = pt.getDistance(mousePoint);
      if (dist <= snapRadius) {
        results.push({ point: pt.clone(), type: 'quadrant', dist, priority: 0 });
      }
    }
  });

  return results;
}