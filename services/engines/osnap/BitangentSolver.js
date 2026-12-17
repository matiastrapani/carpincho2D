/**
 * services/engines/osnap/BitangentSolver.js - Resolución analítica y numérica de tangentes comunes (bitangentes)
 * Soporta pares círculo-círculo (hasta 4 tangentes: 2 exteriores y 2 interiores), círculo-curva y curva-curva.
 */

import { getCircleRadius, resolveEllipseSpec, isAngleOnEllipticalArc } from './OsnapPrimitiveSolvers.js';
import { resolveCircleCenter, isPointOnArc } from '../modify/CircleIntersectionMath.js';
import { isTrulyCurved } from './TangentMath.js';
import { extractAnalyticPrimitives, isPointOnAnalyticArc } from './AnalyticPrimitives.js';

const EPS = 1e-6;
const ZERO_TOL = 1e-9;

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

    const isCircle1 = Boolean(ent1.data?.isCircleEntity || ent1.data?.isArcEntity);
    const isCircle2 = Boolean(ent2.data?.isCircleEntity || ent2.data?.isArcEntity);
    const isEllipse1 = Boolean(ent1.data?.isEllipseEntity || ent1.data?.entity?.type === 'ellipse' || ent1.data?.isEllipticalArcEntity || ent1.data?.entity?.type === 'elliptical_arc');
    const isEllipse2 = Boolean(ent2.data?.isEllipseEntity || ent2.data?.entity?.type === 'ellipse' || ent2.data?.isEllipticalArcEntity || ent2.data?.entity?.type === 'elliptical_arc');

    // Despacho rápido para pares de arcos/círculos analíticos (incluye esquinas de RectangleEntity redondeado)
    const prims1 = extractAnalyticPrimitives(firstEntity, paperLib, { onlyCurved: true });
    const prims2 = extractAnalyticPrimitives(secondEntity, paperLib, { onlyCurved: true });
    const allArcs1 = prims1.length > 0 && prims1.every((p) => p.kind === 'arc' || p.kind === 'circle');
    const allArcs2 = prims2.length > 0 && prims2.every((p) => p.kind === 'arc' || p.kind === 'circle');
    if (ent1 === ent2 && !(allArcs1 && allArcs2 && prims1.length >= 2)) return null;

    let rawPairs = [];
    if (allArcs1 && allArcs2) {
      rawPairs = this._solveArcListsAnalytic(prims1, prims2, paperLib);
    } else if (isCircle1 && isCircle2) {
      rawPairs = this._solveCircleCircle(ent1, ent2, paperLib);
    } else if (isCircle1 && isEllipse2) {
      rawPairs = this._solveCircleEllipse(ent1, ent2, paperLib);
    } else if (isEllipse1 && isCircle2) {
      rawPairs = this._solveCircleEllipse(ent2, ent1, paperLib).map((pair) => ({
        start: pair.end,
        end: pair.start
      }));
    } else if (isCircle1 && !isCircle2) {
      rawPairs = this._solveCirclePath(ent1, ent2, paperLib);
    } else if (!isCircle1 && isCircle2) {
      rawPairs = this._solveCirclePath(ent2, ent1, paperLib).map((pair) => ({
        start: pair.end,
        end: pair.start
      }));
    } else if (isEllipse1 && isEllipse2) {
      rawPairs = this._solveEllipseEllipse(ent1, ent2, paperLib);
    } else {
      rawPairs = this._solvePathPath(ent1, ent2, paperLib);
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
    const p1 = resolveCircleCenter(c1);
    const p2 = resolveCircleCenter(c2);
    const r1 = getCircleRadius(c1);
    const r2 = getCircleRadius(c2);
    if (!p1 || !p2 || r1 <= EPS || r2 <= EPS) return [];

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
        if (!isPointOnArc(c1, start) || !isPointOnArc(c2, end)) continue;

        if (!results.some((item) => item.start.getDistance(start) < 1e-3 && item.end.getDistance(end) < 1e-3)) {
          results.push({ start, end });
        }
      }
    }

    return results;
  }

  static _solveArcListsAnalytic(arcs1, arcs2, paperLib) {
    const results = [];
    for (const a1 of arcs1) {
      for (const a2 of arcs2) {
        if (a1 === a2) continue;
        const dx = a2.center.x - a1.center.x;
        const dy = a2.center.y - a1.center.y;
        const d = Math.hypot(dx, dy);
        if (d <= EPS) continue;

        const baseAngle = Math.atan2(dy, dx);
        for (const sign of [1, -1]) {
          const rDiff = a1.radius - sign * a2.radius;
          if (d < Math.abs(rDiff) - EPS) continue;
          const ratio = Math.max(-1, Math.min(1, rDiff / d));
          const alpha = Math.acos(ratio);

          for (const side of [1, -1]) {
            const theta = baseAngle + side * alpha;
            const nx = Math.cos(theta);
            const ny = Math.sin(theta);

            const start = new paperLib.Point(a1.center.x + a1.radius * nx, a1.center.y + a1.radius * ny);
            const end = new paperLib.Point(a2.center.x + sign * a2.radius * nx, a2.center.y + sign * a2.radius * ny);
            if (!isPointOnAnalyticArc(a1, start) || !isPointOnAnalyticArc(a2, end)) continue;

            if (!results.some((item) => item.start.getDistance(start) < 1e-3 && item.end.getDistance(end) < 1e-3)) {
              results.push({ start, end });
            }
          }
        }
      }
    }
    return results;
  }

  static _createEllipseEvaluator(spec) {
    const { center, rx, ry, cos, sin } = spec;
    const TWO_PI = Math.PI * 2;
    const isClosed = spec.isClosed !== false;
    const startRad = ((spec.startRad % TWO_PI) + TWO_PI) % TWO_PI;
    const endRad = ((spec.endRad % TWO_PI) + TWO_PI) % TWO_PI;
    const sweepRad = isClosed
      ? TWO_PI
      : (spec.anticlockwise
          ? (((startRad - endRad) % TWO_PI) + TWO_PI) % TWO_PI
          : (((endRad - startRad) % TWO_PI) + TWO_PI) % TWO_PI);
    const spanScale = isClosed ? TWO_PI : (spec.anticlockwise ? -sweepRad : sweepRad);

    return {
      periodic: isClosed,
      spec,
      toTheta(u) {
        return isClosed ? (u * TWO_PI) : (startRad + u * spanScale);
      },
      evalAt(u) {
        const theta = isClosed ? (u * TWO_PI) : (startRad + u * spanScale);
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        const ex = rx * ct;
        const ey = ry * st;
        const dxLocal = -rx * st * spanScale;
        const dyLocal = ry * ct * spanScale;
        const ddxLocal = -rx * ct * spanScale * spanScale;
        const ddyLocal = -ry * st * spanScale * spanScale;

        return {
          x: center.x + ex * cos - ey * sin,
          y: center.y + ex * sin + ey * cos,
          dx: dxLocal * cos - dyLocal * sin,
          dy: dxLocal * sin + dyLocal * cos,
          ddx: ddxLocal * cos - ddyLocal * sin,
          ddy: ddxLocal * sin + ddyLocal * cos
        };
      }
    };
  }

  static _collectCurvedSegments(entity) {
    if (entity.data?.isEllipseEntity || entity.data?.entity?.type === 'ellipse' || entity.data?.isEllipticalArcEntity || entity.data?.entity?.type === 'elliptical_arc') {
      const paperLib = this._resolvePaper(entity);
      const spec = resolveEllipseSpec(paperLib, entity);
      return spec ? [this._createEllipseEvaluator(spec)] : [];
    }

    const paths = entity.children?.length
      ? entity.children.filter((c) => c.curves?.length)
      : (entity.curves?.length ? [entity] : []);

    const evaluators = [];
    for (const path of paths) {
      for (const curve of path.curves) {
        if (!isTrulyCurved(curve)) continue;
        evaluators.push(this._createBezierEvaluator(curve));
      }
    }
    return evaluators;
  }

  static _createBezierEvaluator(curve) {
    const p0x = curve.point1.x;
    const p0y = curve.point1.y;
    const p1x = p0x + curve.handle1.x;
    const p1y = p0y + curve.handle1.y;
    const p3x = curve.point2.x;
    const p3y = curve.point2.y;
    const p2x = p3x + curve.handle2.x;
    const p2y = p3y + curve.handle2.y;

    const d1x = p1x - p0x;
    const d1y = p1y - p0y;
    const d2x = p2x - p1x;
    const d2y = p2y - p1y;
    const d3x = p3x - p2x;
    const d3y = p3y - p2y;

    const e1x = d2x - d1x;
    const e1y = d2y - d1y;
    const e2x = d3x - d2x;
    const e2y = d3y - d2y;

    return {
      evalAt(t) {
        const mt = 1 - t;
        const mt2 = mt * mt;
        const t2 = t * t;
        const a = mt2 * mt;
        const b = 3 * mt2 * t;
        const c = 3 * mt * t2;
        const d = t2 * t;
        const mtt2 = 2 * mt * t;

        return {
          x: a * p0x + b * p1x + c * p2x + d * p3x,
          y: a * p0y + b * p1y + c * p2y + d * p3y,
          dx: 3 * (mt2 * d1x + mtt2 * d2x + t2 * d3x),
          dy: 3 * (mt2 * d1y + mtt2 * d2y + t2 * d3y),
          ddx: 6 * (mt * e1x + t * e2x),
          ddy: 6 * (mt * e1y + t * e2y)
        };
      }
    };
  }

  static _solveCircleEllipse(circle, ellipseEntity, paperLib) {
    const spec = resolveEllipseSpec(paperLib, ellipseEntity);
    if (!spec) return [];
    return this._solveCircleWithEvaluators(circle, [this._createEllipseEvaluator(spec)], paperLib, 144);
  }

  static _solveCirclePath(circle, pathEntity, paperLib) {
    const evaluators = this._collectCurvedSegments(pathEntity);
    return this._solveCircleWithEvaluators(circle, evaluators, paperLib, 72);
  }

  static _solveCircleWithEvaluators(circle, evaluators, paperLib, samples = 72) {
    const center = resolveCircleCenter(circle);
    const radius = getCircleRadius(circle);
    if (!center || radius <= EPS) return [];
    if (!evaluators.length) return [];

    const results = [];
    const SAMPLES = samples;

    for (const side of [1, -1]) {
      const signedResidual = (ev, t) => {
        const s = ev.evalAt(t);
        const tLen = Math.hypot(s.dx, s.dy);
        if (tLen < EPS) return NaN;
        const ux = s.dx / tLen;
        const uy = s.dy / tLen;
        const signedDist = (center.x - s.x) * (-uy) + (center.y - s.y) * ux;
        return signedDist - side * radius;
      };

      for (const ev of evaluators) {
        let prevT = 0;
        let prevF = signedResidual(ev, 0);

        for (let s = 1; s <= SAMPLES; s++) {
          const currT = s / SAMPLES;
          const currF = signedResidual(ev, currT);

          if (!Number.isNaN(prevF) && !Number.isNaN(currF) && prevF * currF <= 0) {
            let a = prevT;
            let b = currT;
            let fa = prevF;
            for (let iter = 0; iter < 22; iter++) {
              const mid = 0.5 * (a + b);
              const fm = signedResidual(ev, mid);
              if (Number.isNaN(fm) || Math.abs(fm) < ZERO_TOL) {
                a = b = mid;
                break;
              }
              if (fa * fm <= 0) b = mid;
              else { a = mid; fa = fm; }
            }

            const rootT = 0.5 * (a + b);
            if (ev.spec && !ev.periodic && (rootT < -1e-4 || rootT > 1 + 1e-4)) continue;
            if (ev.spec && !isAngleOnEllipticalArc(ev.spec, ev.toTheta(rootT))) continue;
            const st = ev.evalAt(rootT);
            const tLen = Math.hypot(st.dx, st.dy);
            if (tLen > EPS) {
              const ux = st.dx / tLen;
              const uy = st.dy / tLen;
              const ptOnPath = new paperLib.Point(st.x, st.y);
              const ptOnCircle = new paperLib.Point(
                center.x - (-uy) * side * radius,
                center.y - ux * side * radius
              );
              if (isPointOnArc(circle, ptOnCircle) && !results.some((r) => r.start.getDistance(ptOnCircle) < 1e-2 && r.end.getDistance(ptOnPath) < 1e-2)) {
                results.push({ start: ptOnCircle, end: ptOnPath });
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

  static _refineNewton2D(ev1, ev2, t1Init, t2Init, periodic1 = false, periodic2 = false) {
    let t1 = t1Init;
    let t2 = t2Init;

    for (let iter = 0; iter < 18; iter++) {
      const s1 = ev1.evalAt(t1);
      const s2 = ev2.evalAt(t2);
      const rx = s2.x - s1.x;
      const ry = s2.y - s1.y;

      const f1 = rx * s1.dy - ry * s1.dx;
      const f2 = rx * s2.dy - ry * s2.dx;

      const chordLen = Math.hypot(rx, ry);
      const len1 = Math.hypot(s1.dx, s1.dy);
      const len2 = Math.hypot(s2.dx, s2.dy);
      if (chordLen < 1e-4 || len1 < EPS || len2 < EPS) return null;

      const err1 = Math.abs(f1) / (chordLen * len1);
      const err2 = Math.abs(f2) / (chordLen * len2);
      if (err1 < 1e-6 && err2 < 1e-6) {
        if (!periodic1 && (t1 < -1e-4 || t1 > 1 + 1e-4)) return null;
        if (!periodic2 && (t2 < -1e-4 || t2 > 1 + 1e-4)) return null;
        return {
          t1: periodic1 ? (((t1 % 1) + 1) % 1) : Math.max(0, Math.min(1, t1)),
          t2: periodic2 ? (((t2 % 1) + 1) % 1) : Math.max(0, Math.min(1, t2))
        };
      }

      const j11 = rx * s1.ddy - ry * s1.ddx;
      const j12 = -(s1.dx * s2.dy - s1.dy * s2.dx);
      const j22 = rx * s2.ddy - ry * s2.ddx;
      const det = j11 * j22 - j12 * j12;
      if (Math.abs(det) < 1e-14) return null;

      let dt1 = (-f1 * j22 + f2 * j12) / det;
      let dt2 = (-j11 * f2 + j12 * f1) / det;
      const maxStep = Math.max(Math.abs(dt1), Math.abs(dt2));
      if (maxStep > 0.15) {
        const scale = 0.15 / maxStep;
        dt1 *= scale;
        dt2 *= scale;
      }

      t1 += dt1;
      t2 += dt2;
      if (!periodic1 && (t1 < -0.15 || t1 > 1.15)) return null;
      if (!periodic2 && (t2 < -0.15 || t2 > 1.15)) return null;
    }

    return null;
  }

  static _solveEllipseEllipse(ellipse1, ellipse2, paperLib) {
    const spec1 = resolveEllipseSpec(paperLib, ellipse1);
    const spec2 = resolveEllipseSpec(paperLib, ellipse2);
    if (!spec1 || !spec2) return [];
    return this._solveEvaluatorsPair(
      [this._createEllipseEvaluator(spec1)],
      [this._createEllipseEvaluator(spec2)],
      paperLib,
      72
    );
  }

  static _solvePathPath(ent1, ent2, paperLib) {
    const evals1 = this._collectCurvedSegments(ent1);
    const evals2 = this._collectCurvedSegments(ent2);
    return this._solveEvaluatorsPair(evals1, evals2, paperLib, 36);
  }

  static _solveEvaluatorsPair(evals1, evals2, paperLib, samples = 36) {
    if (!evals1.length || !evals2.length) return [];

    const SAMPLES = samples;
    const buildGrid = (ev) => {
      const grid = new Array(SAMPLES + 1);
      for (let i = 0; i <= SAMPLES; i++) {
        const t = i / SAMPLES;
        const s = ev.evalAt(t);
        grid[i] = { t, ...s, len: Math.hypot(s.dx, s.dy) };
      }
      return grid;
    };

    const grids1 = evals1.map(buildGrid);
    const grids2 = evals2.map(buildGrid);
    const errGrid = Array.from({ length: SAMPLES + 1 }, () => new Float64Array(SAMPLES + 1));

    const results = [];
    for (let c1 = 0; c1 < evals1.length; c1++) {
      const g1 = grids1[c1];
      for (let c2 = 0; c2 < evals2.length; c2++) {
        const g2 = grids2[c2];

        for (let i = 0; i <= SAMPLES; i++) {
          const a = g1[i];
          for (let j = 0; j <= SAMPLES; j++) {
            const b = g2[j];
            const rx = b.x - a.x;
            const ry = b.y - a.y;
            const dist = Math.hypot(rx, ry);
            if (dist < 1e-3 || a.len < EPS || b.len < EPS) {
              errGrid[i][j] = Infinity;
              continue;
            }
            const e1 = Math.abs(rx * a.dy - ry * a.dx) / (dist * a.len);
            const e2 = Math.abs(rx * b.dy - ry * b.dx) / (dist * b.len);
            errGrid[i][j] = e1 + e2;
          }
        }

        for (let i = 0; i <= SAMPLES; i++) {
          for (let j = 0; j <= SAMPLES; j++) {
            const cur = errGrid[i][j];
            if (cur > 0.35) continue;

            let isLocalMin = true;
            for (let di = -1; di <= 1 && isLocalMin; di++) {
              const ni = i + di;
              if (!evals1[c1].periodic && (ni < 0 || ni > SAMPLES)) continue;
              const wi = evals1[c1].periodic ? ((ni % SAMPLES) + SAMPLES) % SAMPLES : ni;
              for (let dj = -1; dj <= 1; dj++) {
                const nj = j + dj;
                if ((!evals2[c2].periodic && (nj < 0 || nj > SAMPLES)) || (di === 0 && dj === 0)) continue;
                const wj = evals2[c2].periodic ? ((nj % SAMPLES) + SAMPLES) % SAMPLES : nj;
                if (errGrid[wi][wj] < cur) { isLocalMin = false; break; }
              }
            }
            if (!isLocalMin) continue;

            const root = this._refineNewton2D(evals1[c1], evals2[c2], g1[i].t, g2[j].t, Boolean(evals1[c1].periodic), Boolean(evals2[c2].periodic));
            if (!root) continue;

            if (evals1[c1].spec && !isAngleOnEllipticalArc(evals1[c1].spec, evals1[c1].toTheta(root.t1))) continue;
            if (evals2[c2].spec && !isAngleOnEllipticalArc(evals2[c2].spec, evals2[c2].toTheta(root.t2))) continue;

            const s1 = evals1[c1].evalAt(root.t1);
            const s2 = evals2[c2].evalAt(root.t2);
            const pA = new paperLib.Point(s1.x, s1.y);
            const pB = new paperLib.Point(s2.x, s2.y);
            if (!results.some((r) => r.start.getDistance(pA) < 1e-2 && r.end.getDistance(pB) < 1e-2)) {
              results.push({ start: pA, end: pB });
            }
          }
        }
      }
    }

    return results;
  }
}