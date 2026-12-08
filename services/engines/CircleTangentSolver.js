/**
 * services/engines/CircleTangentSolver.js
 * Orquestador público para detección de objetivos tangentes, cálculo TTR (fijo e interactivo) y TTT.
 */

import { getCircleRadius } from './OsnapPrimitiveSolvers.js';
import {
  EPS,
  resolvePaperScope,
  collectPrimitives,
  computeLineExtension
} from './tangent/TangentPrimitives.js';
import { AnalyticTtrSolver } from './tangent/AnalyticTtrSolver.js';
import { CurveTtrSolver } from './tangent/CurveTtrSolver.js';
import { ApolloniusTttSolver } from './tangent/ApolloniusTttSolver.js';

export class CircleTangentSolver {
  static pickTangentTargetAt(cadService, point, tolerance, layerManager = null) {
    if (!cadService?.entities || !point) return null;

    const paperLib = resolvePaperScope(null, cadService);
    let bestHit = null;
    let bestDist = tolerance;

    for (const rawEnt of cadService.entities) {
      const ent = rawEnt?.paperItem || rawEnt;
      if (!ent || ent.visible === false || ent.data?.isPointEntity || ent.data?.isAuxiliary) continue;
      if (ent.data?.isImageEntity || (paperLib.Raster && ent instanceof paperLib.Raster)) continue;
      if (layerManager && !layerManager.isEntityInteractive(ent)) continue;

      if (ent.data?.isCircleEntity) {
        const center = ent.position;
        const radius = getCircleRadius(ent);
        if (radius <= EPS) continue;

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
          bestHit = { entity: ent, kind: 'circle', point: snapPt, curveIndex: 0 };
        }
        continue;
      }

      if ((ent instanceof paperLib.Path || ent instanceof paperLib.CompoundPath) && (ent.curves?.length || ent.children?.length)) {
        const segments = collectPrimitives(ent);
        for (const seg of segments) {
          const target = seg.path || seg.curve;
          const loc = target.getNearestLocation(point);
          if (!loc?.point) continue;

          const dist = loc.point.getDistance(point);
          if (dist <= bestDist) {
            bestDist = dist;
            bestHit = {
              entity: ent,
              kind: seg.isLinear ? 'line' : 'curve',
              point: loc.point.clone(),
              curveIndex: seg.index
            };
          }
        }
      }
    }

    return bestHit;
  }

  static _solvePrimitivePair(a, b, R, paperLib) {
    if (a.kind === 'line' && b.kind === 'line') {
      return AnalyticTtrSolver.solveLineLine(a, b, R, paperLib);
    }
    if (a.kind === 'line' && b.kind === 'circle') {
      return AnalyticTtrSolver.solveLineCircle(a, b, R, paperLib);
    }
    if (a.kind === 'circle' && b.kind === 'line') {
      return AnalyticTtrSolver.solveLineCircle(b, a, R, paperLib).map((s) => ({
        center: s.center,
        tan1: s.tan2,
        tan2: s.tan1
      }));
    }
    if (a.kind === 'circle' && b.kind === 'circle') {
      return AnalyticTtrSolver.solveCircleCircle(a, b, R, paperLib);
    }
    return CurveTtrSolver.solveFixedRadius(a, b, R, paperLib);
  }

  static _solvePrimitivePairNearCenter(a, b, hintCenter, paperLib) {
    if (a.kind === 'line' && b.kind === 'line') {
      return AnalyticTtrSolver.solveLineLineNearCenter(a, b, hintCenter, paperLib);
    }
    if (a.kind === 'line' && b.kind === 'circle') {
      return AnalyticTtrSolver.solveLineCircleNearCenter(a, b, hintCenter, paperLib);
    }
    if (a.kind === 'circle' && b.kind === 'line') {
      return AnalyticTtrSolver.solveLineCircleNearCenter(b, a, hintCenter, paperLib).map((s) => ({
        center: s.center,
        radius: s.radius,
        tan1: s.tan2,
        tan2: s.tan1
      }));
    }
    if (a.kind === 'circle' && b.kind === 'circle') {
      return AnalyticTtrSolver.solveCircleCircleNearCenter(a, b, hintCenter, paperLib);
    }
    return CurveTtrSolver.solveNearCenter(a, b, hintCenter, paperLib);
  }

  static _resolvePrimitivesForHit(hit, entity) {
    const allPrims = collectPrimitives(entity);
    if (!allPrims.length) return [];
    // Si se seleccionó un segmento recto de una polilínea/rectángulo/polígono/bézier,
    // restringir la tangencia exclusivamente a ese segmento.
    if (hit?.kind === 'line' && Number.isInteger(hit.curveIndex)) {
      const exact = allPrims.filter((p) => p.index === hit.curveIndex);
      if (exact.length) return exact;
    }
    // Si se seleccionó un tramo curvo (o círculo), conservar toda la entidad.
    return allPrims;
  }

  /**
   * Resuelve todas las circunferencias de radio exacto `radius` tangentes simultáneamente a `hit1` y `hit2`.
   */
  static solveTTR(hit1, hit2, radius, cadService = null) {
    if (!hit1?.entity || !hit2?.entity || !Number.isFinite(radius) || radius <= 1e-4) {
      return null;
    }

    const ent1 = hit1.entity.paperItem || hit1.entity;
    const ent2 = hit2.entity.paperItem || hit2.entity;
    const paperLib = resolvePaperScope(ent1, cadService);

    const prims1 = this._resolvePrimitivesForHit(hit1, ent1);
    const prims2 = this._resolvePrimitivesForHit(hit2, ent2);
    if (!prims1.length || !prims2.length) return null;

    const rawSolutions = [];
    const sameEntity = ent1 === ent2;

    for (const a of prims1) {
      for (const b of prims2) {
        if (sameEntity && a.index === b.index && a.kind !== 'curve') continue;
        const candidates = this._solvePrimitivePair(a, b, radius, paperLib);
        for (const sol of candidates) {
          if (!sol?.center || !sol?.tan1 || !sol?.tan2) continue;
          if (sol.tan1.getDistance(sol.tan2) < 1e-4) continue;
          const dup = rawSolutions.some(
            (s) =>
              s.center.getDistance(sol.center) < 1e-2 &&
              s.tan1.getDistance(sol.tan1) < 1e-2 &&
              s.tan2.getDistance(sol.tan2) < 1e-2
          );
          if (!dup) {
            rawSolutions.push({
              center: sol.center,
              radius,
              tan1: sol.tan1,
              tan2: sol.tan2,
              ext1: computeLineExtension(a, sol.tan1),
              ext2: computeLineExtension(b, sol.tan2),
              primAIndex: a.index,
              primBIndex: b.index
            });
          }
        }
      }
    }

    if (rawSolutions.length === 0) return null;

    const pHint1 = hit1.point;
    const pHint2 = hit2.point;
    const ordered = rawSolutions.sort((sA, sB) => {
      const scoreA = (pHint1 ? sA.tan1.getDistance(pHint1) : 0) + (pHint2 ? sA.tan2.getDistance(pHint2) : 0);
      const scoreB = (pHint1 ? sB.tan1.getDistance(pHint1) : 0) + (pHint2 ? sB.tan2.getDistance(pHint2) : 0);
      return scoreA - scoreB;
    });

    return {
      solutions: ordered,
      defaultIndex: 0,
      total: ordered.length
    };
  }

  /**
   * Calcula la única circunferencia tangente cuyo centro pasa más cerca del puntero (`hintCenter`).
   */
  static solveTTRInteractive(hit1, hit2, hintCenter, _options = {}, cadService = null) {
    if (!hit1?.entity || !hit2?.entity || !hintCenter) return null;

    const ent1 = hit1.entity.paperItem || hit1.entity;
    const ent2 = hit2.entity.paperItem || hit2.entity;
    const paperLib = resolvePaperScope(ent1, cadService);

    const prims1 = this._resolvePrimitivesForHit(hit1, ent1);
    const prims2 = this._resolvePrimitivesForHit(hit2, ent2);
    if (!prims1.length || !prims2.length) return null;

    const sameEntity = ent1 === ent2;
    let bestSolution = null;
    let bestCenterDist = Infinity;

    for (const a of prims1) {
      for (const b of prims2) {
        if (sameEntity && a.index === b.index && a.kind !== 'curve') continue;
        const candidates = this._solvePrimitivePairNearCenter(a, b, hintCenter, paperLib);
        for (const sol of candidates) {
          if (!sol?.center || !sol?.tan1 || !sol?.tan2) continue;
          if (!Number.isFinite(sol.radius) || sol.radius <= 1e-4 || sol.radius > 1e7) continue;
          if (sol.tan1.getDistance(sol.tan2) < 1e-4) continue;

          const dist = sol.center.getDistance(hintCenter);
          if (dist < bestCenterDist) {
            bestCenterDist = dist;
            bestSolution = {
              center: sol.center,
              radius: sol.radius,
              tan1: sol.tan1,
              tan2: sol.tan2,
              ext1: computeLineExtension(a, sol.tan1),
              ext2: computeLineExtension(b, sol.tan2),
              primAIndex: a.index,
              primBIndex: b.index
            };
          }
        }
      }
    }

    if (!bestSolution) return null;

    return {
      solutions: [bestSolution],
      active: bestSolution,
      alternatives: [],
      activeIndex: 0,
      total: 1
    };
  }

  static solveTTRNearCenter(hit1, hit2, hintCenter, cadService = null) {
    return this.solveTTRInteractive(hit1, hit2, hintCenter, {}, cadService);
  }

  static _computeExactMinPrimitiveGap(a, b, paperLib) {
    const lineInfiniteDist = (m, pt) => Math.abs((pt.x - m.p1.x) * m.nx + (pt.y - m.p1.y) * m.ny);
    const getLineInfo = (linePrim) => {
      const dx = linePrim.p2.x - linePrim.p1.x;
      const dy = linePrim.p2.y - linePrim.p1.y;
      const len = Math.hypot(dx, dy);
      if (len <= EPS) return null;
      const ux = dx / len;
      const uy = dy / len;
      return { p1: linePrim.p1, p2: linePrim.p2, len, ux, uy, nx: -uy, ny: ux };
    };

    if (a.kind === 'line' && b.kind === 'line') {
      const mA = getLineInfo(a);
      const mB = getLineInfo(b);
      if (!mA || !mB) return Infinity;
      const det = Math.abs(mA.ux * mB.uy - mA.uy * mB.ux);
      if (det <= 1e-7) {
        const d = lineInfiniteDist(mA, mB.p1);
        return d > 1e-4 ? d : Infinity;
      }
      return Infinity;
    }

    if ((a.kind === 'line' && b.kind === 'circle') || (a.kind === 'circle' && b.kind === 'line')) {
      const linePrim = a.kind === 'line' ? a : b;
      const circPrim = a.kind === 'circle' ? a : b;
      const m = getLineInfo(linePrim);
      if (!m) return Infinity;
      const dc = lineInfiniteDist(m, circPrim.center);
      if (dc > circPrim.radius + 1e-4) {
        return dc - circPrim.radius;
      }
      if (dc < circPrim.radius - 1e-4) {
        return circPrim.radius - dc;
      }
      return Infinity;
    }

    if (a.kind === 'circle' && b.kind === 'circle') {
      const d = a.center.getDistance(b.center);
      const rSum = a.radius + b.radius;
      const rDiff = Math.abs(a.radius - b.radius);
      if (d > rSum + 1e-4) {
        return d - rSum;
      }
      if (d < rDiff - 1e-4) {
        return rDiff - d;
      }
      return Infinity;
    }

    // Al menos una primitiva es curva Bézier/Spline: muestreo fino + proyección ortogonal estacionaria
    const sampleCurve = (prim, count = 128) => {
      if (prim.kind === 'line') {
        const pts = [];
        for (let i = 0; i <= count; i++) {
          const t = i / count;
          pts.push({ pt: prim.p1.add(prim.p2.subtract(prim.p1).multiply(t)), off: t });
        }
        return pts;
      }
      if (prim.kind === 'circle') {
        const pts = [];
        for (let i = 0; i < count; i++) {
          const ang = (i / count) * Math.PI * 2;
          pts.push({
            pt: new paperLib.Point(
              prim.center.x + prim.radius * Math.cos(ang),
              prim.center.y + prim.radius * Math.sin(ang)
            ),
            off: ang
          });
        }
        return pts;
      }
      if (prim.path) {
        const len = prim.path.length || 0;
        const maxOff = Math.max(0, len - 1e-7);
        const pts = [];
        for (let i = 0; i <= count; i++) {
          const off = i === 0 ? 0 : (i === count ? maxOff : (i / count) * len);
          const pt = prim.path.getPointAt(off);
          if (pt) pts.push({ pt, off });
        }
        return pts;
      }
      return [];
    };

    const projectClosestExact = (prim, targetPt, seedOff) => {
      if (prim.kind === 'line') {
        const m = getLineInfo(prim);
        if (!m) return null;
        const d = (targetPt.x - m.p1.x) * m.nx + (targetPt.y - m.p1.y) * m.ny;
        return new paperLib.Point(targetPt.x - d * m.nx, targetPt.y - d * m.ny);
      }
      if (prim.kind === 'circle') {
        const v = targetPt.subtract(prim.center);
        if (v.length <= EPS) return null;
        return prim.center.add(v.normalize(prim.radius));
      }
      if (prim.path) {
        const len = prim.path.length || 0;
        if (len <= EPS) return null;
        const clampOff = (o) => {
          if (prim.isClosed) return ((o % len) + len) % len;
          return Math.max(0, Math.min(len - 1e-7, o));
        };
        let off = clampOff(seedOff);
        for (let it = 0; it < 12; it++) {
          const pt = prim.path.getPointAt(off);
          const tan = prim.path.getTangentAt(off);
          if (!pt || !tan || tan.length <= EPS) break;
          const err = targetPt.subtract(pt).dot(tan);
          if (Math.abs(err) < 1e-10) break;
          off = clampOff(off + err);
        }
        return prim.path.getPointAt(off);
      }
      return null;
    };

    const samplesA = sampleCurve(a, 128);
    const samplesB = sampleCurve(b, 128);
    if (!samplesA.length || !samplesB.length) return Infinity;

    let bestSeedA = samplesA[0];
    let bestSeedB = samplesB[0];
    let bestSeedDist = Infinity;
    for (const sa of samplesA) {
      for (const sb of samplesB) {
        const d = sa.pt.getDistance(sb.pt);
        if (d < bestSeedDist) {
          bestSeedDist = d;
          bestSeedA = sa;
          bestSeedB = sb;
        }
      }
    }

    let pA = bestSeedA.pt.clone();
    let pB = bestSeedB.pt.clone();
    for (let it = 0; it < 32; it++) {
      const nextA = projectClosestExact(a, pB, bestSeedA.off);
      if (!nextA) break;
      const nextB = projectClosestExact(b, nextA, bestSeedB.off);
      if (!nextB) break;
      const delta = nextA.getDistance(pA) + nextB.getDistance(pB);
      pA = nextA;
      pB = nextB;
      if (delta < 1e-10) break;
    }

    const exactDist = pA.getDistance(pB);
    return exactDist > 1e-4 ? exactDist : Infinity;
  }
  
  /**
   * Calcula el radio mínimo posible para una circunferencia tangente a `hit1` y `hit2`.
   */
  static solveMinimumRadiusTTR(hit1, hit2, hintCenter = null, cadService = null) {
    if (!hit1?.entity || !hit2?.entity) return null;

    const ent1 = hit1.entity.paperItem || hit1.entity;
    const ent2 = hit2.entity.paperItem || hit2.entity;
    const paperLib = resolvePaperScope(ent1, cadService);

    const prims1 = this._resolvePrimitivesForHit(hit1, ent1);
    const prims2 = this._resolvePrimitivesForHit(hit2, ent2);
    if (!prims1.length || !prims2.length) return null;

    const candidateRadii = [];

    // 1. Distancia estacionaria mínima exacta entre pares de primitivas (R = d_min / 2)
    let minExactGap = Infinity;
    for (const a of prims1) {
      for (const b of prims2) {
        if (ent1 === ent2 && a.index === b.index && a.kind !== 'curve') continue;
        const gap = this._computeExactMinPrimitiveGap(a, b, paperLib);
        if (gap < minExactGap) {
          minExactGap = gap;
        }
      }
    }
    if (Number.isFinite(minExactGap) && minExactGap > 1e-4) {
      candidateRadii.push(minExactGap * 0.5);
    }

    // 2. Búsqueda exponencial + bisección de 48 iteraciones (< 1e-11) del umbral mínimo con solución TTR
    const spanRef = Math.max(
      100,
      hit1.point && hit2.point ? hit1.point.getDistance(hit2.point) * 2 : 0,
      hintCenter && hit1.point ? hintCenter.getDistance(hit1.point) * 2 : 0
    );
    const rMinProbe = 1e-3;
    const rMaxProbe = Math.max(2000, spanRef * 4);
    const steps = 64;
    const ratio = Math.pow(rMaxProbe / rMinProbe, 1 / steps);

    let prevR = rMinProbe;
    let prevSolved = this.solveTTR(hit1, hit2, prevR, cadService);
    if (prevSolved?.total > 0) {
      candidateRadii.push(prevR);
    }

    for (let i = 1; i <= steps; i++) {
      const currR = rMinProbe * Math.pow(ratio, i);
      const currSolved = this.solveTTR(hit1, hit2, currR, cadService);
      if ((!prevSolved || prevSolved.total === 0) && currSolved?.total > 0) {
        let lo = prevR;
        let hi = currR;
        for (let it = 0; it < 48; it++) {
          const mid = (lo + hi) * 0.5;
          if (hi - lo <= 1e-11) break;
          const midSolved = this.solveTTR(hit1, hit2, mid, cadService);
          if (midSolved?.total > 0) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        candidateRadii.push(hi);
        break;
      }
      prevR = currR;
      prevSolved = currSolved;
    }

    const sortedRadii = candidateRadii
      .filter((r) => Number.isFinite(r) && r > 1e-4)
      .sort((a, b) => a - b);

    for (const rCand of sortedRadii) {
      const solved = this.solveTTR(hit1, hit2, rCand, cadService);
      if (solved?.total > 0) {
        return { radius: rCand, solved };
      }
      // Micro-ajuste positivo (+1e-7) en caso de tangencia límite degenerada en el umbral exacto
      const nudgedR = rCand + 1e-7;
      const nudgedSolved = this.solveTTR(hit1, hit2, nudgedR, cadService);
      if (nudgedSolved?.total > 0) {
        return { radius: nudgedR, solved: nudgedSolved };
      }
    }

    return null;
  }

  /**
   * Resuelve todas las circunferencias tangentes simultáneamente a 3 entidades (Problema de Apolonio).
   */
  static solveTTT(hit1, hit2, hit3, cadService = null) {
    if (!hit1?.entity || !hit2?.entity || !hit3?.entity) return null;

    const ent1 = hit1.entity.paperItem || hit1.entity;
    const ent2 = hit2.entity.paperItem || hit2.entity;
    const ent3 = hit3.entity.paperItem || hit3.entity;
    const paperLib = resolvePaperScope(ent1, cadService);

    const prims1 = collectPrimitives(ent1);
    const prims2 = collectPrimitives(ent2);
    const prims3 = collectPrimitives(ent3);
    if (!prims1.length || !prims2.length || !prims3.length) return null;

    const rawSolutions = [];

    for (const a of prims1) {
      for (const b of prims2) {
        if (ent1 === ent2 && a.index === b.index && a.kind !== 'curve') continue;
        for (const c of prims3) {
          if (ent1 === ent3 && a.index === c.index && a.kind !== 'curve') continue;
          if (ent2 === ent3 && b.index === c.index && b.kind !== 'curve') continue;

          const candidates = ApolloniusTttSolver.solveTriple(a, b, c, paperLib);
          for (const sol of candidates) {
            if (!sol?.center || !sol?.tan1 || !sol?.tan2 || !sol?.tan3) continue;
            if (!Number.isFinite(sol.radius) || sol.radius <= 1e-4 || sol.radius > 1e7) continue;
            if (
              sol.tan1.getDistance(sol.tan2) < 1e-4 ||
              sol.tan1.getDistance(sol.tan3) < 1e-4 ||
              sol.tan2.getDistance(sol.tan3) < 1e-4
            ) {
              continue;
            }

            const dup = rawSolutions.some(
              (s) =>
                s.center.getDistance(sol.center) < 1e-2 &&
                Math.abs(s.radius - sol.radius) < 1e-2
            );
            if (!dup) {
              rawSolutions.push({
                center: sol.center,
                radius: sol.radius,
                tan1: sol.tan1,
                tan2: sol.tan2,
                tan3: sol.tan3,
                ext1: computeLineExtension(a, sol.tan1),
                ext2: computeLineExtension(b, sol.tan2),
                ext3: computeLineExtension(c, sol.tan3)
              });
            }
          }
        }
      }
    }

    if (rawSolutions.length === 0) return null;

    const p1 = hit1.point;
    const p2 = hit2.point;
    const p3 = hit3.point;
    const ordered = rawSolutions.sort((sA, sB) => {
      const scoreA =
        (p1 ? sA.tan1.getDistance(p1) : 0) +
        (p2 ? sA.tan2.getDistance(p2) : 0) +
        (p3 ? sA.tan3.getDistance(p3) : 0);
      const scoreB =
        (p1 ? sB.tan1.getDistance(p1) : 0) +
        (p2 ? sB.tan2.getDistance(p2) : 0) +
        (p3 ? sB.tan3.getDistance(p3) : 0);
      return scoreA - scoreB;
    });

    return {
      solutions: ordered,
      defaultIndex: 0,
      total: ordered.length
    };
  }
}