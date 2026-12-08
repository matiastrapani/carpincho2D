/**
 * services/engines/BitangentSolver.js - Resolución analítica y numérica de tangentes comunes (bitangentes)
 * Soporta pares círculo-círculo (hasta 4 tangentes: 2 exteriores y 2 interiores), círculo-curva y curva-curva.
 */

import { getCircleRadius } from './OsnapPrimitiveSolvers.js';
import { getCurveOffsetAtTime, isTrulyCurved } from './TangentMath.js';

const TWO_PI = Math.PI * 2;
const EPS = 1e-6;

export class BitangentSolver {
  static _resolvePaper(entity, cadService = null) {
    const scope =
      cadService?.paper ||
      cadService?.runtime?.paper ||
      entity?.project?._scope ||
      null;
    if (!scope) {
      throw new Error('BitangentSolver: instancia de Paper.js no disponible.');
    }
    return scope;
  }

  static solveAll(firstEntity, secondEntity, hintStartPt = null, hintEndPt = null, cadService = null) {
    if (!firstEntity || !secondEntity) return null;
    const ent1 = firstEntity.paperItem || firstEntity;
    const ent2 = secondEntity.paperItem || secondEntity;
    const paperLib = this._resolvePaper(ent1, cadService);

    const isCircle1 = Boolean(ent1.data?.isCircleEntity);
    const isCircle2 = Boolean(ent2.data?.isCircleEntity);

    let rawPairs = [];
    if (isCircle1 && isCircle2) {
      if (ent1 === ent2) return null;
      rawPairs = this._solveCircleCircle(ent1, ent2, paperLib);
    } else if (isCircle1 && !isCircle2) {
      rawPairs = this._solveCirclePath(ent1, ent2, paperLib);
    } else if (!isCircle1 && isCircle2) {
      rawPairs = this._solveCirclePath(ent2, ent1, paperLib).map((pair) => ({
        start: pair.end,
        end: pair.start
      }));
    } else {
      rawPairs = this._solvePathPath(ent1, ent2, ent1 === ent2);
    }

    const validPairs = rawPairs.filter(
      (pair) => pair.start && pair.end && pair.start.getDistance(pair.end) > 1e-4
    );
    if (validPairs.length === 0) return null;

    // Orden determinista por ángulo/posición para ciclado estable
    const ordered = validPairs.sort((a, b) => {
      const angA = Math.atan2(a.end.y - a.start.y, a.end.x - a.start.x);
      const angB = Math.atan2(b.end.y - b.start.y, b.end.x - b.start.x);
      if (Math.abs(angA - angB) > 1e-3) return angA - angB;
      return a.start.x - b.start.x || a.start.y - b.start.y;
    });

    let bestIndex = 0;
    if (hintStartPt || hintEndPt) {
      let bestScore = Infinity;
      ordered.forEach((pair, idx) => {
        const d1 = hintStartPt ? pair.start.getDistance(hintStartPt) : 0;
        const d2 = hintEndPt ? pair.end.getDistance(hintEndPt) : 0;
        const score = d1 + d2;
        if (score < bestScore) {
          bestScore = score;
          bestIndex = idx;
        }
      });
    }

    return {
      solutions: ordered,
      defaultIndex: bestIndex,
      total: ordered.length
    };
  }

  static _solveCircleCircle(c1, c2, paperLib) {
    const p1 = c1.position;
    const p2 = c2.position;
    const r1 = getCircleRadius(c1);
    const r2 = getCircleRadius(c2);
    if (r1 <= EPS || r2 <= EPS) return [];

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const d = Math.hypot(dx, dy);
    if (d <= EPS) return [];

    const baseAngle = Math.atan2(dy, dx);
    const results = [];

    // Signo +1: tangentes exteriores (r1 - r2); Signo -1: tangentes interiores (r1 + r2)
    for (const sign of [1, -1]) {
      const rDiff = r1 - sign * r2;
      if (d < Math.abs(rDiff) - EPS) continue;

      const ratio = Math.max(-1, Math.min(1, rDiff / d));
      const alpha = Math.acos(ratio);

      for (const side of [1, -1]) {
        const theta = baseAngle + side * alpha;
        const nx = Math.cos(theta);
        const ny = Math.sin(theta);

        const start = new paperLib.Point(p1.x + r1 * nx, p1.y + r1 * ny);
        const end = new paperLib.Point(p2.x + sign * r2 * nx, p2.y + sign * r2 * ny);

        if (!results.some((item) => item.start.getDistance(start) < 1e-3 && item.end.getDistance(end) < 1e-3)) {
          results.push({ start, end });
        }
      }
    }

    return results;
  }

  static _collectCurvedSegments(entity) {
    const paths = entity.children?.length
      ? entity.children.filter((c) => c.curves?.length)
      : (entity.curves?.length ? [entity] : []);

    const entries = [];
    let accOffset = 0;

    for (const path of paths) {
      for (const curve of path.curves) {
        const len = curve.length || 0;
        if (isTrulyCurved(curve)) {
          entries.push({ curve, startOffset: accOffset, length: len });
        }
        accOffset += len;
      }
    }

    return entries;
  }

  static _solveCirclePath(circle, pathEntity, paperLib) {
    const center = circle.position;
    const radius = getCircleRadius(circle);
    if (radius <= EPS) return [];

    const entries = this._collectCurvedSegments(pathEntity);
    if (!entries.length) return [];

    const results = [];
    const SAMPLES = 72;

    // Para cada lado del círculo (+1 o -1), la recta tangente en t tiene distancia firmada == radius al centro
    for (const side of [1, -1]) {
      const signedResidual = (curve, t) => {
        const pt = curve.getPointAtTime(t);
        const tan = curve.getTangentAtTime(t);
        if (!pt || !tan) return NaN;
        const tLen = Math.hypot(tan.x, tan.y);
        if (tLen < EPS) return NaN;
        const ux = tan.x / tLen;
        const uy = tan.y / tLen;
        // Normal unitaria (-uy, ux)
        const signedDist = (center.x - pt.x) * (-uy) + (center.y - pt.y) * ux;
        return signedDist - side * radius;
      };

      for (const { curve } of entries) {
        let prevT = 0;
        let prevF = signedResidual(curve, 0);

        for (let s = 1; s <= SAMPLES; s++) {
          const currT = s / SAMPLES;
          const currF = signedResidual(curve, currT);

          if (!Number.isNaN(prevF) && !Number.isNaN(currF) && prevF * currF <= 0) {
            let a = prevT;
            let b = currT;
            let fa = prevF;
            for (let iter = 0; iter < 18; iter++) {
              const mid = 0.5 * (a + b);
              const fm = signedResidual(curve, mid);
              if (Number.isNaN(fm) || Math.abs(fm) < 1e-8) {
                a = b = mid;
                break;
              }
              if (fa * fm <= 0) {
                b = mid;
              } else {
                a = mid;
                fa = fm;
              }
            }

            const rootT = 0.5 * (a + b);
            const ptOnPath = curve.getPointAtTime(rootT);
            const tan = curve.getTangentAtTime(rootT);
            if (ptOnPath && tan && tan.length > EPS) {
              const u = tan.normalize();
              const n = new paperLib.Point(-u.y, u.x);
              const ptOnCircle = center.subtract(n.multiply(side * radius));
              if (!results.some((r) => r.start.getDistance(ptOnCircle) < 1e-2 && r.end.getDistance(ptOnPath) < 1e-2)) {
                results.push({ start: ptOnCircle, end: ptOnPath.clone() });
              }
            }
          }

          prevT = currT;
          prevF = currF;
        }
      }
    }

    return results;
  }

  static _solvePathPath(ent1, ent2, sameEntity = false) {
    const entries1 = this._collectCurvedSegments(ent1);
    const entries2 = this._collectCurvedSegments(ent2);
    if (!entries1.length || !entries2.length) return [];

    const SAMPLES = 48;
    const pts1 = [];
    const pts2 = [];

    const sampleEntries = (entries, out) => {
      entries.forEach((entry, idx) => {
        for (let s = 0; s <= SAMPLES; s++) {
          const t = s / SAMPLES;
          const pt = entry.curve.getPointAtTime(t);
          const tan = entry.curve.getTangentAtTime(t);
          if (!pt || !tan || tan.length < EPS) continue;
          out.push({
            curveIdx: idx,
            curve: entry.curve,
            t,
            offset: entry.startOffset + getCurveOffsetAtTime(entry.curve, t, entry.length),
            pt,
            u: tan.normalize()
          });
        }
      });
    };

    sampleEntries(entries1, pts1);
    sampleEntries(entries2, pts2);

    const results = [];
    for (const a of pts1) {
      for (const b of pts2) {
        if (sameEntity && Math.abs(a.offset - b.offset) < 1e-1) continue;
        const chord = b.pt.subtract(a.pt);
        const dist = chord.length;
        if (dist < 1e-3) continue;

        const dir = chord.divide(dist);
        const err1 = Math.abs(a.u.cross(dir));
        const err2 = Math.abs(b.u.cross(dir));
        if (err1 > 0.035 || err2 > 0.035) continue;

        // Refinamiento alternado de proyección tangente (Gauss-Newton / alternancia)
        let pA = a.pt.clone();
        let pB = b.pt.clone();
        for (let iter = 0; iter < 8; iter++) {
          const locB = b.curve.getNearestLocation(pA.add(b.pt.subtract(a.pt).normalize(pA.getDistance(pB))));
          if (locB?.point) pB = locB.point.clone();
          const locA = a.curve.getNearestLocation(pB.add(a.pt.subtract(b.pt).normalize(pA.getDistance(pB))));
          if (locA?.point) pA = locA.point.clone();
        }

        const finalChord = pB.subtract(pA);
        if (finalChord.length < 1e-3) continue;
        const finalDir = finalChord.normalize();
        const locCheckA = a.curve.getNearestLocation(pA);
        const locCheckB = b.curve.getNearestLocation(pB);
        if (!locCheckA?.tangent || !locCheckB?.tangent) continue;
        if (Math.abs(locCheckA.tangent.normalize().cross(finalDir)) > 2e-2) continue;
        if (Math.abs(locCheckB.tangent.normalize().cross(finalDir)) > 2e-2) continue;

        if (!results.some((r) => r.start.getDistance(pA) < 1e-2 && r.end.getDistance(pB) < 1e-2)) {
          results.push({ start: pA, end: pB });
        }
      }
    }

    return results;
  }
}
