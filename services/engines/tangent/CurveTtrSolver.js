/**
 * services/engines/tangent/CurveTtrSolver.js
 * Resolución geométrica para pares que incluyen curvas Bézier/Spline (tanto en modo interactivo como radio fijo R).
 */

import {
  EPS,
  getLineMetrics,
  projectCenterToPrimitive,
  isOrthogonalTangency,
  evalEllipseAtAngle,
  projectClosestOnEllipseAnalytic,
  projectFarthestOnEllipseAnalytic
} from './TangentPrimitives.js';
import { isAngleOnEllipticalArc } from '../osnap/OsnapPrimitiveSolvers.js';

const TWO_PI = Math.PI * 2;

function getEllipseAngleSpan(spec) {
  if (!spec || spec.isClosed !== false) {
    return { start: 0, sweep: TWO_PI, dirSign: 1, isClosed: true };
  }
  const s0 = ((spec.startRad % TWO_PI) + TWO_PI) % TWO_PI;
  const s1 = ((spec.endRad % TWO_PI) + TWO_PI) % TWO_PI;
  const sweep = spec.anticlockwise
    ? (((s0 - s1) % TWO_PI) + TWO_PI) % TWO_PI
    : (((s1 - s0) % TWO_PI) + TWO_PI) % TWO_PI;
  return { start: s0, sweep, dirSign: spec.anticlockwise ? -1 : 1, isClosed: false };
}

function clampCurveOffset(prim, offset) {
  const totalLen = prim.path?.length || 0;
  if (totalLen <= EPS) return 0;
  if (prim.isClosed) {
    const mod = ((offset % totalLen) + totalLen) % totalLen;
    return Math.min(totalLen - 1e-6, mod);
  }
  return Math.max(0, Math.min(totalLen - 1e-6, offset));
}

function projectToCurveLocal(prim, centerPt, seedOffset = null) {
  const path = prim.path;
  if (!path) return null;
  const totalLen = path.length || 0;
  if (totalLen <= EPS) return null;

  let off = seedOffset;
  if (off === null || !Number.isFinite(off)) {
    const loc = path.getNearestLocation(centerPt);
    if (!loc?.point) return null;
    off = loc.offset;
  }

  off = clampCurveOffset(prim, off);
  const h = Math.min(1e-3, totalLen * 1e-4);

  for (let step = 0; step < 6; step++) {
    const pt = path.getPointAt(off);
    const tan = path.getTangentAt(off);
    if (!pt || !tan || tan.length <= EPS) break;

    const toCenter = centerPt.subtract(pt);
    const err = toCenter.dot(tan);
    if (Math.abs(err) < 1e-5) break;

    let stepDelta = err;
    if (h > 1e-7) {
      const tPlus = path.getTangentAt(clampCurveOffset(prim, off + h));
      const tMinus = path.getTangentAt(clampCurveOffset(prim, off - h));
      if (tPlus && tMinus) {
        const dTan = tPlus.subtract(tMinus).divide(2 * h);
        const denom = 1 - toCenter.dot(dTan);
        if (Math.abs(denom) > 0.15) {
          stepDelta = err / denom;
        }
      }
    }

    const maxStep = totalLen * 0.25;
    stepDelta = Math.max(-maxStep, Math.min(maxStep, stepDelta));
    const nextOff = clampCurveOffset(prim, off + stepDelta);
    if (Math.abs(nextOff - off) < 1e-6) break;
    off = nextOff;
  }

  const pt = path.getPointAt(off);
  const tan = path.getTangentAt(off);
  const norm = path.getNormalAt(off);
  if (!pt) return null;

  return {
    point: pt.clone(),
    tangent: tan ? tan.clone() : null,
    normal: norm ? norm.clone() : null,
    offset: off
  };
}

function sampleClosedCurveGrid(prim, count = 64) {
  const path = prim?.path;
  if (!path || !prim.isClosed) return null;
  const totalLen = path.length || 0;
  if (totalLen <= EPS) return null;

  const maxOff = Math.max(0, totalLen - 1e-6);
  const items = new Array(count);
  for (let i = 0; i < count; i++) {
    const off = Math.min(maxOff, (i / count) * totalLen);
    const pt = path.getPointAt(off);
    if (!pt) return null;
    items[i] = { x: pt.x, y: pt.y, offset: off };
  }
  return items;
}

function projectFarthestOnClosedCurve(prim, centerPt, sampleGrid) {
  if (!sampleGrid?.length) return null;
  let bestOff = sampleGrid[0].offset;
  let bestDistSq = -1;

  for (let i = 0; i < sampleGrid.length; i++) {
    const s = sampleGrid[i];
    const dx = centerPt.x - s.x;
    const dy = centerPt.y - s.y;
    const dSq = dx * dx + dy * dy;
    if (dSq > bestDistSq) {
      bestDistSq = dSq;
      bestOff = s.offset;
    }
  }

  return projectToCurveLocal(prim, centerPt, bestOff);
}

/**
 * Intersecta el rayo P + t * (nx, ny) (t > 0) contra un rectángulo AABB en O(1).
 * Devuelve el rango [tMin, tMax] donde el rayo atraviesa la caja, o null si no la toca.
 */
function intersectRayBounds(px, py, nx, ny, minX, minY, maxX, maxY) {
  let tMin = 1e-4;
  let tMax = Infinity;

  if (Math.abs(nx) <= 1e-12) {
    if (px < minX || px > maxX) return null;
  } else {
    const invX = 1 / nx;
    let t1 = (minX - px) * invX;
    let t2 = (maxX - px) * invX;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(ny) <= 1e-12) {
    if (py < minY || py > maxY) return null;
  } else {
    const invY = 1 / ny;
    let t1 = (minY - py) * invY;
    let t2 = (maxY - py) * invY;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  return tMax >= tMin ? { tMin, tMax } : null;
}

export class CurveTtrSolver {
  /**
   * Encuentra todas las ramas tangentes cuando al menos una entidad es Bézier/Spline,
   * evaluando rayos normales en ambos sentidos (±N) y tangencias exteriores e interiores/envolventes.
   */
  static solveNearCenter(primA, primB, hintCenter, paperLib) {
    const projectPrim = (prim, centerPt, { encloseCircle = false, seedOffset = null } = {}) => {
      if (prim.kind === 'ellipse' && prim.spec) {
        const res = encloseCircle
          ? projectFarthestOnEllipseAnalytic(prim.spec, centerPt, paperLib, seedOffset)
          : projectClosestOnEllipseAnalytic(prim.spec, centerPt, paperLib, seedOffset);
        return res ? { ...res, offset: res.angle } : null;
      }
      if (prim.kind === 'curve' && prim.path) {
        return projectToCurveLocal(prim, centerPt, seedOffset);
      }
      return projectCenterToPrimitive(prim, centerPt, paperLib, { encloseCircle });
    };

    const refineCenter = (seedCenter, { encloseA = false, encloseB = false, offsetA = null, offsetB = null } = {}) => {
      let center = seedCenter.clone();
      let curOffA = offsetA;
      let curOffB = offsetB;

      for (let iter = 0; iter < 12; iter++) {
        const p1 = projectPrim(primA, center, { encloseCircle: encloseA, seedOffset: curOffA });
        const p2 = projectPrim(primB, center, { encloseCircle: encloseB, seedOffset: curOffB });
        if (!p1?.point || !p2?.point) return null;

        if (p1.offset !== undefined) curOffA = p1.offset;
        if (p2.offset !== undefined) curOffB = p2.offset;

        const v1 = center.subtract(p1.point);
        const v2 = center.subtract(p2.point);
        const d1 = v1.length;
        const d2 = v2.length;
        const R = (d1 + d2) * 0.5;
        if (R <= 1e-4 || R > 1e7) return null;

        const dir1 = d1 > EPS ? v1.divide(d1) : (p1.normal || new paperLib.Point(1, 0));
        const dir2 = d2 > EPS ? v2.divide(d2) : (p2.normal || new paperLib.Point(0, 1));

        const nextCenter = p1.point.add(dir1.multiply(R)).add(p2.point.add(dir2.multiply(R))).multiply(0.5);
        const shift = nextCenter.getDistance(center);
        center = nextCenter;
        if (shift < 1e-4) break;
      }

      const f1 = projectPrim(primA, center, { encloseCircle: encloseA, seedOffset: curOffA });
      const f2 = projectPrim(primB, center, { encloseCircle: encloseB, seedOffset: curOffB });
      if (!f1?.point || !f2?.point) return null;

      const r1 = center.getDistance(f1.point);
      const r2 = center.getDistance(f2.point);
      const R = (r1 + r2) * 0.5;
      if (!Number.isFinite(R) || R <= 1e-4 || R > 1e7) return null;
      if (primA.kind === 'ellipse' && primA.spec?.isClosed === false && !isAngleOnEllipticalArc(primA.spec, f1.angle)) return null;
      if (primB.kind === 'ellipse' && primB.spec?.isClosed === false && !isAngleOnEllipticalArc(primB.spec, f2.angle)) return null;
      if (Math.abs(r1 - r2) > Math.max(1e-2, R * 1e-3)) return null;
      if (!isOrthogonalTangency(center, f1) || !isOrthogonalTangency(center, f2)) return null;

      return { center, radius: R, tan1: f1.point, tan2: f2.point };
    };

    const targetBoundsCache = new Map();
    const closedGridCache = new Map();

    const getExpandedCurveBounds = (curvePrim) => {
      if (targetBoundsCache.has(curvePrim)) return targetBoundsCache.get(curvePrim);
      let minX, minY, maxX, maxY, diag;
      if (curvePrim.kind === 'ellipse' && curvePrim.spec) {
        const { center, rx, ry } = curvePrim.spec;
        const maxR = Math.max(rx, ry);
        minX = center.x - maxR; minY = center.y - maxR;
        maxX = center.x + maxR; maxY = center.y + maxR;
        diag = maxR * 2;
      } else {
        const b = curvePrim.path?.bounds;
        if (!b) return null;
        minX = b.left; minY = b.top; maxX = b.right; maxY = b.bottom;
        diag = Math.hypot(b.width || 0, b.height || 0);
      }
      const pad = Math.max(50, diag * 1.5);
      const expanded = {
        minX: minX - pad, minY: minY - pad,
        maxX: maxX + pad, maxY: maxY + pad
      };
      targetBoundsCache.set(curvePrim, expanded);
      return expanded;
    };

    const getClosedGrid = (curvePrim) => {
      if (!curvePrim?.isClosed) return null;
      if (closedGridCache.has(curvePrim)) return closedGridCache.get(curvePrim);
      const grid = sampleClosedCurveGrid(curvePrim, 48);
      closedGridCache.set(curvePrim, grid);
      return grid;
    };

    const solveRayAgainstTarget = (P, N, side, targetPrim) => {
      const nx = N.x * side;
      const ny = N.y * side;
      const hits = [];

      if (targetPrim.kind === 'line') {
        const m = getLineMetrics(targetPrim);
        if (!m) return hits;
        const distP = (P.x - m.p1.x) * m.nx + (P.y - m.p1.y) * m.ny;
        const nDot = nx * m.nx + ny * m.ny;
        for (const lineSide of [1, -1]) {
          const denom = lineSide - nDot;
          if (Math.abs(denom) <= 1e-6) continue;
          const R = distP / denom;
          if (R > 1e-4 && R < 1e7) {
            hits.push({
              point: new paperLib.Point(P.x + nx * R, P.y + ny * R),
              encloseCircle: false,
              targetOffset: null
            });
          }
        }
        return hits;
      }

      if (targetPrim.kind === 'circle') {
        const vx = P.x - targetPrim.center.x;
        const vy = P.y - targetPrim.center.y;
        const vSq = vx * vx + vy * vy;
        const vDotN = vx * nx + vy * ny;
        const r0 = targetPrim.radius;

        for (const rSign of [1, -1]) {
          const denom = 2 * (vDotN - r0 * rSign);
          if (Math.abs(denom) <= 1e-6) continue;
          const R = (r0 * r0 - vSq) / denom;
          if (R > 1e-4 && R < 1e7) {
            hits.push({
              point: new paperLib.Point(P.x + nx * R, P.y + ny * R),
              encloseCircle: rSign === -1 && R > r0,
              targetOffset: null
            });
          }
        }
        return hits;
      }

      if ((targetPrim.kind === 'curve' && targetPrim.path) || (targetPrim.kind === 'ellipse' && targetPrim.spec)) {
        const box = getExpandedCurveBounds(targetPrim);
        if (!box) return hits;

        const span = intersectRayBounds(P.x, P.y, nx, ny, box.minX, box.minY, box.maxX, box.maxY);
        if (!span) return hits;

        const hintDist = Math.max(1, P.getDistance(hintCenter));
        const maxR = Math.min(span.tMax, Math.max(2000, hintDist * 5));
        const minR = Math.max(1e-3, span.tMin);
        if (maxR <= minR) return hits;

        const testPt = new paperLib.Point(0, 0);
        const isEllipseTarget = targetPrim.kind === 'ellipse';
        const closedGrid = isEllipseTarget ? null : getClosedGrid(targetPrim);

        const evaluators = [
          (R) => {
            testPt.x = P.x + nx * R;
            testPt.y = P.y + ny * R;
            if (isEllipseTarget) {
              const near = projectClosestOnEllipseAnalytic(targetPrim.spec, testPt, paperLib);
              return near ? { gap: near.point.getDistance(testPt) - R, offset: near.angle, enclose: false } : null;
            }
            const loc = targetPrim.path.getNearestLocation(testPt);
            if (!loc?.point) return null;
            return {
              gap: loc.point.getDistance(testPt) - R,
              offset: loc.offset,
              enclose: false
            };
          }
        ];

        if ((isEllipseTarget && targetPrim.spec?.isClosed !== false) || closedGrid) {
          evaluators.push((R) => {
            testPt.x = P.x + nx * R;
            testPt.y = P.y + ny * R;
            if (isEllipseTarget) {
              const far = projectFarthestOnEllipseAnalytic(targetPrim.spec, testPt, paperLib);
              return far ? { gap: far.point.getDistance(testPt) - R, offset: far.angle, enclose: true } : null;
            }
            const farProj = projectFarthestOnClosedCurve(targetPrim, testPt, closedGrid);
            if (!farProj?.point) return null;
            return {
              gap: farProj.point.getDistance(testPt) - R,
              offset: farProj.offset,
              enclose: false
            };
          });
        }

        const steps = 10;
        const stepSize = (maxR - minR) / steps;

        for (const evalRayGap of evaluators) {
          let prevR = minR;
          let prevEval = evalRayGap(prevR);

          for (let k = 1; k <= steps; k++) {
            const nextR = minR + k * stepSize;
            const nextEval = evalRayGap(nextR);
            if (prevEval && nextEval && prevEval.gap * nextEval.gap <= 0) {
              let lo = prevR;
              let hi = nextR;
              let loGap = prevEval.gap;
              let bestOff = nextEval.offset;
              let bestEnclose = Boolean(nextEval.enclose);
              for (let it = 0; it < 7; it++) {
                const mid = (lo + hi) * 0.5;
                const midEval = evalRayGap(mid);
                if (!midEval) break;
                bestOff = midEval.offset;
                bestEnclose = Boolean(midEval.enclose);
                if (loGap * midEval.gap <= 0) {
                  hi = mid;
                } else {
                  lo = mid;
                  loGap = midEval.gap;
                }
              }
              const R = (lo + hi) * 0.5;
              if (R > 1e-4 && R < 1e7) {
                hits.push({
                  point: new paperLib.Point(P.x + nx * R, P.y + ny * R),
                  encloseCircle: bestEnclose,
                  targetOffset: bestOff
                });
              }
            }
            prevR = nextR;
            prevEval = nextEval;
          }
        }
      }

      return hits;
    };

    const rawCandidates = [];
    const pushCandidate = (seedPt, opts = {}) => {
      const sol = refineCenter(seedPt, opts);
      if (!sol) return;
      const dup = rawCandidates.some(
        (c) =>
          c.center.getDistance(sol.center) < 1e-2 &&
          c.tan1.getDistance(sol.tan1) < 1e-2 &&
          c.tan2.getDistance(sol.tan2) < 1e-2
      );
      if (!dup) rawCandidates.push(sol);
    };

    // 1. Semillas directas desde el puntero
    const encloseOptsA = (primA.kind === 'circle' || (primA.kind === 'ellipse' && primA.isClosed)) ? [false, true] : [false];
    const encloseOptsB = (primB.kind === 'circle' || (primB.kind === 'ellipse' && primB.isClosed)) ? [false, true] : [false];
    for (const eA of encloseOptsA) {
      for (const eB of encloseOptsB) {
        pushCandidate(hintCenter, { encloseA: eA, encloseB: eB });
      }
    }

    // 2. Barrido paramétrico sobre cada curva (incluido el cierre completo en curvas cerradas)
    const sweepSourceCurve = (sourceCurve, targetPrim, sourceIsA) => {
      const isEllipseSrc = sourceCurve?.kind === 'ellipse' && sourceCurve.spec;
      if (!isEllipseSrc && (sourceCurve?.kind !== 'curve' || !sourceCurve.path)) return;
      const ellipseSpan = isEllipseSrc ? getEllipseAngleSpan(sourceCurve.spec) : null;
      const totalLen = isEllipseSrc ? ellipseSpan.sweep : (sourceCurve.path.length || 0);
      if (totalLen <= EPS) return;

      const maxOff = isEllipseSrc ? ellipseSpan.sweep : Math.max(0, totalLen - 1e-6);
      const samples = (targetPrim.kind === 'curve' || targetPrim.kind === 'ellipse') ? 24 : 32;
      const raySeeds = [];

      for (let i = 0; i <= samples; i++) {
        const off = i === 0 ? 0 : (i === samples ? maxOff : (i / samples) * totalLen);
        let pt, n;
        if (isEllipseSrc) {
          const theta = ellipseSpan.start + ellipseSpan.dirSign * off;
          const ev = evalEllipseAtAngle(sourceCurve.spec, theta, paperLib);
          pt = ev.point;
          n = ev.normal;
        } else {
          pt = sourceCurve.path.getPointAt(off);
          n = sourceCurve.path.getNormalAt(off);
        }
        if (!pt || !n) continue;

        for (const side of [1, -1]) {
          const rayHits = solveRayAgainstTarget(pt, n, side, targetPrim);
          for (const hit of rayHits) {
            raySeeds.push({
              point: hit.point,
              encloseA: sourceIsA ? false : hit.encloseCircle,
              encloseB: sourceIsA ? hit.encloseCircle : false,
              offsetA: sourceIsA ? off : hit.targetOffset,
              offsetB: sourceIsA ? hit.targetOffset : off,
              dist: hit.point.getDistance(hintCenter)
            });
          }
        }
      }

      raySeeds.sort((a, b) => a.dist - b.dist);
      const maxRefineSeeds = Math.min(raySeeds.length, 8);
      for (let i = 0; i < maxRefineSeeds; i++) {
        const seed = raySeeds[i];
        pushCandidate(seed.point, {
          encloseA: seed.encloseA,
          encloseB: seed.encloseB,
          offsetA: seed.offsetA,
          offsetB: seed.offsetB
        });
      }
    };

    if (primA.kind === 'curve' || primA.kind === 'ellipse') sweepSourceCurve(primA, primB, true);
    if (primB.kind === 'curve' || primB.kind === 'ellipse') sweepSourceCurve(primB, primA, false);

    return rawCandidates;
  }

  /**
   * Resuelve todas las circunferencias de radio fijo `R` mediante búsqueda continua 1D
   * (Bolzano para cambios de signo + sección áurea para mínimos rasantes),
   * incluyendo cierre de costura y ramas envolventes en curvas cerradas.
   */
  static solveFixedRadius(primA, primB, R, paperLib) {
    if (!Number.isFinite(R) || R <= 1e-4 || R > 1e7) return [];

    const distTol = Math.max(1e-2, R * 1e-3);
    const dedupTol = Math.max(1e-2, R * 2e-3);
    const results = [];

    const projectPrim = (prim, centerPt, { encloseCircle = false, seedOffset = null } = {}) => {
      if (prim.kind === 'ellipse' && prim.spec) {
        const res = encloseCircle
          ? projectFarthestOnEllipseAnalytic(prim.spec, centerPt, paperLib, seedOffset)
          : projectClosestOnEllipseAnalytic(prim.spec, centerPt, paperLib, seedOffset);
        return res ? { ...res, offset: res.angle } : null;
      }
      if (prim.kind === 'curve' && prim.path) {
        return projectToCurveLocal(prim, centerPt, seedOffset);
      }
      return projectCenterToPrimitive(prim, centerPt, paperLib, { encloseCircle });
    };

    const addValidatedSolution = (center, tan1, tan2) => {
      if (!center || !tan1 || !tan2) return;
      const dup = results.some(
        (s) =>
          s.center.getDistance(center) < dedupTol &&
          s.tan1.getDistance(tan1) < dedupTol &&
          s.tan2.getDistance(tan2) < dedupTol
      );
      if (!dup) {
        results.push({ center, tan1, tan2 });
      }
    };

    const refineAndAccept = (seedCenter, sourcePrim, targetPrim, {
      swapped = false,
      sourceOffset = null,
      targetOffset = null,
      encloseTargetCircle = false
    } = {}) => {
      let center = seedCenter.clone();
      let offSrc = sourceOffset;
      let offTgt = targetOffset;

      for (let iter = 0; iter < 24; iter++) {
        const pSrc = projectPrim(sourcePrim, center, { seedOffset: offSrc });
        if (pSrc?.point) {
          if (pSrc.offset !== undefined) offSrc = pSrc.offset;
          const vSrc = center.subtract(pSrc.point);
          if (vSrc.length > EPS) center = pSrc.point.add(vSrc.normalize(R));
        }

        const pTgt = projectPrim(targetPrim, center, {
          encloseCircle: encloseTargetCircle,
          seedOffset: offTgt
        });
        if (pTgt?.point) {
          if (pTgt.offset !== undefined) offTgt = pTgt.offset;
          const vTgt = center.subtract(pTgt.point);
          if (vTgt.length > EPS) center = pTgt.point.add(vTgt.normalize(R));
        }
      }

      const finalSrc = projectPrim(sourcePrim, center, { seedOffset: offSrc });
      const finalTgt = projectPrim(targetPrim, center, {
        encloseCircle: encloseTargetCircle,
        seedOffset: offTgt
      });

      if (!finalSrc?.point || !finalTgt?.point) return;
      if (Math.abs(center.getDistance(finalSrc.point) - R) > distTol) return;
      if (Math.abs(center.getDistance(finalTgt.point) - R) > distTol) return;
      if (sourcePrim.kind === 'ellipse' && sourcePrim.spec?.isClosed === false && !isAngleOnEllipticalArc(sourcePrim.spec, finalSrc.angle)) return;
      if (targetPrim.kind === 'ellipse' && targetPrim.spec?.isClosed === false && !isAngleOnEllipticalArc(targetPrim.spec, finalTgt.angle)) return;

      if (!isOrthogonalTangency(center, finalSrc) || !isOrthogonalTangency(center, finalTgt)) return;

      if (swapped) {
        addValidatedSolution(center, finalTgt.point, finalSrc.point);
      } else {
        addValidatedSolution(center, finalSrc.point, finalTgt.point);
      }
    };

    const buildTargetEvaluators = (targetPrim) => {
      if (targetPrim.kind === 'line') {
        const m = getLineMetrics(targetPrim);
        if (!m) return [];
        return [{
          encloseCircle: false,
          evalGap: (pt) => {
            const d = Math.abs((pt.x - m.p1.x) * m.nx + (pt.y - m.p1.y) * m.ny);
            return { gap: d - R, offset: null };
          }
        }];
      }

      if (targetPrim.kind === 'circle') {
        const c0 = targetPrim.center;
        const r0 = targetPrim.radius;
        const modes = [{
          encloseCircle: false,
          evalGap: (pt) => ({ gap: pt.getDistance(c0) - (R + r0), offset: null })
        }];
        const innerTargetR = Math.abs(R - r0);
        if (innerTargetR > EPS) {
          modes.push({
            encloseCircle: R > r0,
            evalGap: (pt) => ({ gap: pt.getDistance(c0) - innerTargetR, offset: null })
          });
        }
        return modes;
      }

      if (targetPrim.kind === 'ellipse' && targetPrim.spec) {
        const modes = [
          {
            encloseCircle: false,
            evalGap: (pt) => {
              const near = projectClosestOnEllipseAnalytic(targetPrim.spec, pt, paperLib);
              return near ? { gap: near.point.getDistance(pt) - R, offset: near.angle } : null;
            }
          },
        ];
        if (targetPrim.spec.isClosed !== false) {
          modes.push({
            encloseCircle: true,
            evalGap: (pt) => {
              const far = projectFarthestOnEllipseAnalytic(targetPrim.spec, pt, paperLib);
              return far ? { gap: far.point.getDistance(pt) - R, offset: far.angle } : null;
            }
          });
        }
        return modes;
      }

      if (targetPrim.kind === 'curve' && targetPrim.path) {
        const path = targetPrim.path;
        const evaluators = [{
          encloseCircle: false,
          evalGap: (pt) => {
            const loc = path.getNearestLocation(pt);
            if (!loc?.point) return null;
            return { gap: loc.point.getDistance(pt) - R, offset: loc.offset };
          }
        }];

        // En curvas cerradas, evaluar también la cara opuesta / envolvente (máximo ortogonal)
        if (targetPrim.isClosed) {
          const closedGrid = sampleClosedCurveGrid(targetPrim, 64);
          if (closedGrid) {
            evaluators.push({
              encloseCircle: false,
              evalGap: (pt) => {
                const farProj = projectFarthestOnClosedCurve(targetPrim, pt, closedGrid);
                if (!farProj?.point) return null;
                return { gap: farProj.point.getDistance(pt) - R, offset: farProj.offset };
              }
            });
          }
        }

        return evaluators;
      }

      return [];
    };

    const searchDomain1D = (uMin, uMax, samples, evalAtParam, onCandidate, { wrapClosed = false } = {}) => {
      if (uMax - uMin <= 1e-7) return;
      const grid = new Array(samples + 1);
      for (let i = 0; i <= samples; i++) {
        const u = i === 0 ? uMin : (i === samples ? uMax : uMin + ((uMax - uMin) * i) / samples);
        grid[i] = { u, res: evalAtParam(u) };
      }

      const bisectRoot = (loU, hiU, loGap) => {
        let a = loU;
        let b = hiU;
        let ga = loGap;
        let lastRes = null;
        for (let it = 0; it < 32; it++) {
          const mid = (a + b) * 0.5;
          const midRes = evalAtParam(mid);
          if (!midRes) break;
          lastRes = midRes;
          if (Math.abs(midRes.gap) <= 1e-9 || Math.abs(b - a) <= 1e-10) {
            return { u: mid, res: midRes };
          }
          if (ga * midRes.gap <= 0) {
            b = mid;
          } else {
            a = mid;
            ga = midRes.gap;
          }
        }
        const uFinal = (a + b) * 0.5;
        return { u: uFinal, res: evalAtParam(uFinal) || lastRes };
      };

      const goldenSectionAbsGap = (loU, hiU) => {
        const invPhi = 0.6180339887498949;
        let a = loU;
        let b = hiU;
        let c = b - (b - a) * invPhi;
        let d = a + (b - a) * invPhi;
        let fc = evalAtParam(c);
        let fd = evalAtParam(d);

        for (let it = 0; it < 36; it++) {
          const vc = fc ? Math.abs(fc.gap) : Infinity;
          const vd = fd ? Math.abs(fd.gap) : Infinity;
          if (vc < vd) {
            b = d;
            d = c;
            fd = fc;
            c = b - (b - a) * invPhi;
            fc = evalAtParam(c);
          } else {
            a = c;
            c = d;
            fc = fd;
            d = a + (b - a) * invPhi;
            fd = evalAtParam(d);
          }
        }
        const uBest = (a + b) * 0.5;
        return { u: uBest, res: evalAtParam(uBest) };
      };

      const grazingWindow = Math.max(distTol * 12, R * 0.25, 2.5);

      for (let i = 0; i < samples; i++) {
        const left = grid[i];
        const right = grid[i + 1];
        if (!left.res || !right.res) continue;

        if (left.res.gap * right.res.gap <= 0) {
          const root = bisectRoot(left.u, right.u, left.res.gap);
          if (root?.res) onCandidate(root.u, root.res);
        }

        const prevIdx = i > 0 ? i - 1 : (wrapClosed ? samples - 1 : -1);
        if (prevIdx >= 0) {
          const prev = grid[prevIdx];
          if (
            prev.res &&
            Math.abs(left.res.gap) <= grazingWindow &&
            Math.abs(left.res.gap) <= Math.abs(prev.res.gap) &&
            Math.abs(left.res.gap) <= Math.abs(right.res.gap)
          ) {
            const minFound = goldenSectionAbsGap(left.u - (uMax - uMin) / samples, right.u);
            if (minFound?.res && Math.abs(minFound.res.gap) <= distTol * 3) {
              onCandidate(minFound.u, minFound.res);
            }
          }
        }
      }

      // En curvas cerradas, comprobar también el cierre entre la última muestra y u = 0
      if (wrapClosed) {
        const last = grid[samples];
        const first = grid[0];
        if (last?.res && first?.res && last.res.gap * first.res.gap <= 0) {
          const span = (uMax - uMin) / samples;
          const root = bisectRoot(uMax - span * 0.5, uMax + span * 0.5, last.res.gap);
          if (root?.res) onCandidate(root.u, root.res);
        }
      }

      for (const edge of [grid[0], grid[samples]]) {
        if (edge?.res && Math.abs(edge.res.gap) <= distTol * 2) {
          onCandidate(edge.u, edge.res);
        }
      }
    };

    const solveFromSourceCurve = (sourceCurve, targetPrim, swapped) => {
      const isEllipseSrc = sourceCurve?.kind === 'ellipse' && sourceCurve.spec;
      if (!isEllipseSrc && (sourceCurve?.kind !== 'curve' || !sourceCurve.path)) return;
      const ellipseSpan = isEllipseSrc ? getEllipseAngleSpan(sourceCurve.spec) : null;
      const totalLen = isEllipseSrc ? ellipseSpan.sweep : (sourceCurve.path.length || 0);
      if (totalLen <= EPS) return;

      const maxOff = isEllipseSrc ? ellipseSpan.sweep : Math.max(0, totalLen - 1e-6);
      const targetModes = buildTargetEvaluators(targetPrim);
      if (!targetModes.length) return;

      const approxPerimeter = isEllipseSrc
        ? Math.PI * (sourceCurve.spec.rx + sourceCurve.spec.ry) * (ellipseSpan.sweep / TWO_PI)
        : totalLen;
      const curveSamples = Math.min(200, Math.max(96, Math.ceil(approxPerimeter / Math.max(R * 0.08, 1.5))));

      for (const mode of targetModes) {
        for (const side of [1, -1]) {
          const evalOffset = (off) => {
            if (isEllipseSrc) {
              const clamped = Math.max(0, Math.min(ellipseSpan.sweep, off));
              const theta = ((ellipseSpan.start + ellipseSpan.dirSign * clamped) % TWO_PI + TWO_PI) % TWO_PI;
              const ev = evalEllipseAtAngle(sourceCurve.spec, theta, paperLib);
              const center = ev.point.add(ev.normal.multiply(side * R));
              const res = mode.evalGap(center);
              return res ? { gap: res.gap, center, sourceOffset: theta, targetOffset: res.offset } : null;
            }
            const clamped = clampCurveOffset(sourceCurve, off);
            const pt = sourceCurve.path.getPointAt(clamped);
            const n = sourceCurve.path.getNormalAt(clamped);
            if (!pt || !n) return null;
            const center = pt.add(n.multiply(side * R));
            const ev = mode.evalGap(center);
            if (!ev) return null;
            return {
              gap: ev.gap,
              center,
              sourceOffset: clamped,
              targetOffset: ev.offset
            };
          };

          searchDomain1D(
            0,
            maxOff,
            curveSamples,
            evalOffset,
            (_u, res) => {
              refineAndAccept(res.center, sourceCurve, targetPrim, {
                swapped,
                sourceOffset: res.sourceOffset,
                targetOffset: res.targetOffset,
                encloseTargetCircle: mode.encloseCircle
              });
            },
            { wrapClosed: Boolean(sourceCurve.isClosed) }
          );
        }
      }
    };

    if (primA.kind === 'curve' || primA.kind === 'ellipse') solveFromSourceCurve(primA, primB, false);
    if (primB.kind === 'curve' || primB.kind === 'ellipse') solveFromSourceCurve(primB, primA, true);

    return results;
  }
}