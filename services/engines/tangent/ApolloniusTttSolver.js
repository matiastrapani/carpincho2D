/**
 * services/engines/tangent/ApolloniusTttSolver.js
 * Resolución del Problema de Apolonio (circunferencia tangente a 3 entidades).
 */

import { EPS, getLineMetrics, computeCircleTangencyPoint } from './TangentPrimitives.js';

export class ApolloniusTttSolver {
  static solveTriple(a, b, c, paperLib) {
    if (a.kind === 'curve' || b.kind === 'curve' || c.kind === 'curve') {
      return this._solveGeneralTriple(a, b, c, paperLib);
    }
    return this._solveAnalyticApollonius(a, b, c, paperLib);
  }

  static _solveAnalyticApollonius(p1, p2, p3, paperLib) {
    const items = [p1, p2, p3];
    const results = [];

    const makeConstraint = (prim, sign) => {
      if (prim.kind === 'line') {
        const m = getLineMetrics(prim);
        if (!m) return null;
        const d = m.nx * m.p1.x + m.ny * m.p1.y;
        return { type: 'line', nx: m.nx, ny: m.ny, kR: -sign, rhs: d };
      }
      return {
        type: 'circle',
        cx: prim.center.x,
        cy: prim.center.y,
        r: prim.radius,
        sign
      };
    };

    const subtractCircles = (cA, cB) => ({
      nx: 2 * (cB.cx - cA.cx),
      ny: 2 * (cB.cy - cA.cy),
      kR: 2 * (cB.sign * cB.r - cA.sign * cA.r),
      rhs: (cB.cx * cB.cx + cB.cy * cB.cy - cB.r * cB.r) - (cA.cx * cA.cx + cA.cy * cA.cy - cA.r * cA.r)
    });

    const projectTan = (prim, center, R) => {
      if (prim.kind === 'line') {
        const m = getLineMetrics(prim);
        const d = (center.x - m.p1.x) * m.nx + (center.y - m.p1.y) * m.ny;
        return new paperLib.Point(center.x - d * m.nx, center.y - d * m.ny);
      }
      return computeCircleTangencyPoint(prim.center, prim.radius, center, R, paperLib);
    };

    for (const s1 of [1, -1]) {
      for (const s2 of [1, -1]) {
        for (const s3 of [1, -1]) {
          const cs = [
            makeConstraint(items[0], s1),
            makeConstraint(items[1], s2),
            makeConstraint(items[2], s3)
          ];
          if (!cs[0] || !cs[1] || !cs[2]) continue;

          const lines = cs.filter((c) => c.type === 'line');
          const circles = cs.filter((c) => c.type === 'circle');

          if (circles.length === 0) {
            const [l1, l2, l3] = lines;
            const det =
              l1.nx * (l2.ny * l3.kR - l2.kR * l3.ny) -
              l1.ny * (l2.nx * l3.kR - l2.kR * l3.nx) +
              l1.kR * (l2.nx * l3.ny - l2.ny * l3.nx);
            if (Math.abs(det) < 1e-8) continue;

            const detX =
              l1.rhs * (l2.ny * l3.kR - l2.kR * l3.ny) -
              l1.ny * (l2.rhs * l3.kR - l2.kR * l3.rhs) +
              l1.kR * (l2.rhs * l3.ny - l2.ny * l3.rhs);
            const detY =
              l1.nx * (l2.rhs * l3.kR - l2.kR * l3.rhs) -
              l1.rhs * (l2.nx * l3.kR - l2.kR * l3.nx) +
              l1.kR * (l2.nx * l3.rhs - l2.rhs * l3.nx);
            const detR =
              l1.nx * (l2.ny * l3.rhs - l2.rhs * l3.ny) -
              l1.ny * (l2.nx * l3.rhs - l2.rhs * l3.nx) +
              l1.rhs * (l2.nx * l3.ny - l2.ny * l3.nx);

            const R = detR / det;
            if (!Number.isFinite(R) || R <= 1e-4) continue;
            const center = new paperLib.Point(detX / det, detY / det);
            const tan1 = projectTan(p1, center, R);
            const tan2 = projectTan(p2, center, R);
            const tan3 = projectTan(p3, center, R);
            if (tan1 && tan2 && tan3) {
              results.push({ center, radius: R, tan1, tan2, tan3 });
            }
            continue;
          }

          const linEqs = [...lines];
          for (let i = 1; i < circles.length; i++) {
            linEqs.push(subtractCircles(circles[0], circles[i]));
          }
          if (linEqs.length < 2) continue;

          const [e1, e2] = linEqs;
          const det2 = e1.nx * e2.ny - e1.ny * e2.nx;
          if (Math.abs(det2) < 1e-8) continue;

          const ax = (e1.rhs * e2.ny - e1.ny * e2.rhs) / det2;
          const bx = (-e1.kR * e2.ny + e1.ny * e2.kR) / det2;
          const ay = (e1.nx * e2.rhs - e1.rhs * e2.nx) / det2;
          const by = (-e1.nx * e2.kR + e1.kR * e2.nx) / det2;

          const c0 = circles[0];
          const dx0 = ax - c0.cx;
          const dy0 = ay - c0.cy;

          const A = bx * bx + by * by - 1;
          const B = 2 * (dx0 * bx + dy0 * by - c0.r * c0.sign);
          const C = dx0 * dx0 + dy0 * dy0 - c0.r * c0.r;

          const candidateRs = [];
          if (Math.abs(A) < 1e-9) {
            if (Math.abs(B) > 1e-9) candidateRs.push(-C / B);
          } else {
            const disc = B * B - 4 * A * C;
            if (disc >= -1e-7) {
              const sqrtD = Math.sqrt(Math.max(0, disc));
              candidateRs.push((-B + sqrtD) / (2 * A));
              candidateRs.push((-B - sqrtD) / (2 * A));
            }
          }

          for (const R of candidateRs) {
            if (!Number.isFinite(R) || R <= 1e-4) continue;

            const center = new paperLib.Point(ax + bx * R, ay + by * R);
            const tan1 = projectTan(p1, center, R);
            const tan2 = projectTan(p2, center, R);
            const tan3 = projectTan(p3, center, R);
            if (!tan1 || !tan2 || !tan3) continue;

            const tol = Math.max(1e-2, R * 1e-3);
            if (
              Math.abs(center.getDistance(tan1) - R) > tol ||
              Math.abs(center.getDistance(tan2) - R) > tol ||
              Math.abs(center.getDistance(tan3) - R) > tol
            ) {
              continue;
            }

            results.push({ center, radius: R, tan1, tan2, tan3 });
          }
        }
      }
    }

    return results;
  }

  static _solveGeneralTriple(prim1, prim2, prim3, paperLib) {
    const prims = [prim1, prim2, prim3];

    const projectToEntity = (prim, centerPt) => {
      if (prim.kind === 'line') {
        const m = getLineMetrics(prim);
        const d = (centerPt.x - m.p1.x) * m.nx + (centerPt.y - m.p1.y) * m.ny;
        return { point: new paperLib.Point(centerPt.x - d * m.nx, centerPt.y - d * m.ny) };
      }
      if (prim.kind === 'circle') {
        const v = centerPt.subtract(prim.center);
        if (v.length <= EPS) return null;
        return { point: prim.center.add(v.normalize(prim.radius)) };
      }
      const host = prim.path || prim.parentPath || prim.curve;
      const loc = host.getNearestLocation(centerPt);
      return loc?.point ? { point: loc.point.clone() } : null;
    };

    const samplePoints = (prim, count = 10) => {
      const pts = [];
      if (prim.kind === 'line') {
        for (let i = 0; i <= count; i++) {
          pts.push(prim.p1.add(prim.p2.subtract(prim.p1).multiply(i / count)));
        }
        return pts;
      }
      if (prim.kind === 'circle') {
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2;
          pts.push(new paperLib.Point(prim.center.x + prim.radius * Math.cos(a), prim.center.y + prim.radius * Math.sin(a)));
        }
        return pts;
      }
      for (let i = 0; i <= count; i++) {
        const pt = prim.curve.getPointAtTime(i / count);
        if (pt) pts.push(pt);
      }
      return pts;
    };

    const s1 = samplePoints(prim1, 10);
    const s2 = samplePoints(prim2, 10);
    const s3 = samplePoints(prim3, 10);
    const results = [];

    for (const a of s1) {
      for (const b of s2) {
        for (const c of s3) {
          const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
          if (Math.abs(d) < 1e-4) continue;
          const aSq = a.x * a.x + a.y * a.y;
          const bSq = b.x * b.x + b.y * b.y;
          const cSq = c.x * c.x + c.y * c.y;
          let cx = (aSq * (b.y - c.y) + bSq * (c.y - a.y) + cSq * (a.y - b.y)) / d;
          let cy = (aSq * (c.x - b.x) + bSq * (a.x - c.x) + cSq * (b.x - a.x)) / d;
          let R = Math.hypot(cx - a.x, cy - a.y);
          if (!Number.isFinite(R) || R <= 1e-3 || R > 1e6) continue;

          let valid = true;
          for (let iter = 0; iter < 14; iter++) {
            const center = new paperLib.Point(cx, cy);
            const pjs = prims.map((pr) => projectToEntity(pr, center));
            if (pjs.some((p) => !p?.point)) { valid = false; break; }

            const dists = pjs.map((p) => center.getDistance(p.point));
            R = (dists[0] + dists[1] + dists[2]) / 3;
            for (let k = 0; k < 3; k++) {
              const v = center.subtract(pjs[k].point);
              if (v.length > EPS) {
                const targetC = pjs[k].point.add(v.normalize(R));
                cx += (targetC.x - cx) * 0.55;
                cy += (targetC.y - cy) * 0.55;
              }
            }
          }
          if (!valid || R <= 1e-3) continue;

          const finalCenter = new paperLib.Point(cx, cy);
          const f1 = projectToEntity(prim1, finalCenter);
          const f2 = projectToEntity(prim2, finalCenter);
          const f3 = projectToEntity(prim3, finalCenter);
          if (!f1?.point || !f2?.point || !f3?.point) continue;

          const tol = Math.max(1e-2, R * 1e-3);
          if (
            Math.abs(finalCenter.getDistance(f1.point) - R) > tol ||
            Math.abs(finalCenter.getDistance(f2.point) - R) > tol ||
            Math.abs(finalCenter.getDistance(f3.point) - R) > tol
          ) {
            continue;
          }

          results.push({ center: finalCenter, radius: R, tan1: f1.point, tan2: f2.point, tan3: f3.point });
        }
      }
    }

    return results;
  }
}