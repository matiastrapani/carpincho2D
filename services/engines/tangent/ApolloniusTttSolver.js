/**
 * services/engines/tangent/ApolloniusTttSolver.js
 * Resolución del Problema de Apolonio (circunferencia tangente a 3 entidades).
 */

import {
  EPS,
  getLineMetrics,
  computeCircleTangencyPoint,
  evalEllipseAtAngle,
  projectClosestOnEllipseAnalytic,
  projectFarthestOnEllipseAnalytic
} from './TangentPrimitives.js';
import { isAngleOnEllipticalArc } from '../osnap/OsnapPrimitiveSolvers.js';

export class ApolloniusTttSolver {
  static solveTriple(a, b, c, paperLib) {
    if (
      a.kind === 'curve' || b.kind === 'curve' || c.kind === 'curve' ||
      a.kind === 'ellipse' || b.kind === 'ellipse' || c.kind === 'ellipse'
    ) {
      return this._solveGeneralTriple(a, b, c, paperLib);
    }
    return this._solveAnalyticApollonius(a, b, c, paperLib);
  }

  static _solveAnalyticApollonius(p1, p2, p3, paperLib) {
    const items = [p1, p2, p3];
    const results = [];

    const makeConstraint = (prim, sign) => {
      if (prim.kind === 'point') {
        return {
          type: 'circle',
          cx: prim.center.x,
          cy: prim.center.y,
          r: 0,
          sign: 1
        };
      }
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
      kR: 2 * (cA.sign * cA.r - cB.sign * cB.r),
      rhs: (cB.cx * cB.cx + cB.cy * cB.cy - cB.r * cB.r) - (cA.cx * cA.cx + cA.cy * cA.cy - cA.r * cA.r)
    });

    const projectTan = (prim, center, R) => {
      if (prim.kind === 'point') {
        return prim.center.clone();
      }
      if (prim.kind === 'line') {
        const m = getLineMetrics(prim);
        const d = (center.x - m.p1.x) * m.nx + (center.y - m.p1.y) * m.ny;
        return new paperLib.Point(center.x - d * m.nx, center.y - d * m.ny);
      }
      return computeCircleTangencyPoint(prim.center, prim.radius, center, R, paperLib);
    };

    const parameterizeSystem = (e1, e2) => {
      const detXY = e1.nx * e2.ny - e1.ny * e2.nx;
      const detXR = e1.nx * e2.kR - e1.kR * e2.nx;
      const detYR = e1.ny * e2.kR - e1.kR * e2.ny;
      const absXY = Math.abs(detXY);
      const absXR = Math.abs(detXR);
      const absYR = Math.abs(detYR);
      const maxDet = Math.max(absXY, absXR, absYR);
      if (maxDet < 1e-8) return null;

      if (absXY === maxDet) {
        return {
          x0: (e1.rhs * e2.ny - e1.ny * e2.rhs) / detXY,
          x1: (-e1.kR * e2.ny + e1.ny * e2.kR) / detXY,
          y0: (e1.nx * e2.rhs - e1.rhs * e2.nx) / detXY,
          y1: (-e1.nx * e2.kR + e1.kR * e2.nx) / detXY,
          r0: 0,
          r1: 1
        };
      }
      if (absXR === maxDet) {
        return {
          x0: (e1.rhs * e2.kR - e1.kR * e2.rhs) / detXR,
          x1: (-e1.ny * e2.kR + e1.kR * e2.ny) / detXR,
          y0: 0,
          y1: 1,
          r0: (e1.nx * e2.rhs - e1.rhs * e2.nx) / detXR,
          r1: (-e1.nx * e2.ny + e1.ny * e2.nx) / detXR
        };
      }
      return {
        x0: 0,
        x1: 1,
        y0: (e1.rhs * e2.kR - e1.kR * e2.rhs) / detYR,
        y1: (-e1.nx * e2.kR + e1.kR * e2.nx) / detYR,
        r0: (e1.ny * e2.rhs - e1.rhs * e2.ny) / detYR,
        r1: (-e1.ny * e2.nx + e1.nx * e2.ny) / detYR
      };
    };

    const signs1 = p1.kind === 'point' ? [1] : [1, -1];
    const signs2 = p2.kind === 'point' ? [1] : [1, -1];
    const signs3 = p3.kind === 'point' ? [1] : [1, -1];

    for (const s1 of signs1) {
      for (const s2 of signs2) {
        for (const s3 of signs3) {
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
            const param = parameterizeSystem(l1, l2);
            if (!param) continue;
            const denom = l3.nx * param.x1 + l3.ny * param.y1 + l3.kR * param.r1;
            if (Math.abs(denom) < 1e-8) continue;
            const t = (l3.rhs - (l3.nx * param.x0 + l3.ny * param.y0 + l3.kR * param.r0)) / denom;
            const R = param.r0 + param.r1 * t;
            if (!Number.isFinite(R) || R <= 1e-4) continue;
            const center = new paperLib.Point(param.x0 + param.x1 * t, param.y0 + param.y1 * t);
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
          const param = parameterizeSystem(e1, e2);
          if (!param) continue;

          const c0 = circles[0];
          const dx0 = param.x0 - c0.cx;
          const dy0 = param.y0 - c0.cy;
          const dr0 = param.r0 - c0.r * c0.sign;

          const A = param.x1 * param.x1 + param.y1 * param.y1 - param.r1 * param.r1;
          const B = 2 * (dx0 * param.x1 + dy0 * param.y1 - dr0 * param.r1);
          const C = dx0 * dx0 + dy0 * dy0 - dr0 * dr0;

          const candidateTs = [];
          if (Math.abs(A) < 1e-9) {
            if (Math.abs(B) > 1e-9) candidateTs.push(-C / B);
          } else {
            const disc = B * B - 4 * A * C;
            if (disc >= -1e-7) {
              const sqrtD = Math.sqrt(Math.max(0, disc));
              candidateTs.push((-B + sqrtD) / (2 * A));
              candidateTs.push((-B - sqrtD) / (2 * A));
            }
          }

          for (const t of candidateTs) {
            if (!Number.isFinite(t)) continue;
            const R = param.r0 + param.r1 * t;
            if (!Number.isFinite(R) || R <= 1e-4) continue;

            const center = new paperLib.Point(param.x0 + param.x1 * t, param.y0 + param.y1 * t);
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
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const expandBounds = (x, y) => {
      if (x < minX) minX = x; if (y < minY) minY = y;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    };

    const buildCurveCache = (prim) => {
      if (prim.kind !== 'curve') return null;
      const host = prim.path || prim.parentPath || prim.curve;
      const curveLen = host?.length || 0;
      if (!host || curveLen <= EPS) return null;
      const steps = 72;
      const maxOff = Math.max(0, curveLen - 1e-6);
      const samples = [];
      for (let i = 0; i <= steps; i++) {
        const off = i === 0 ? 0 : (i === steps ? maxOff : (i / steps) * curveLen);
        const pt = host.getPointAt(off);
        if (!pt) continue;
        expandBounds(pt.x, pt.y);
        samples.push({ x: pt.x, y: pt.y, off });
      }
      return { host, len: curveLen, isClosed: Boolean(prim.isClosed), samples };
    };

    const caches = prims.map(buildCurveCache);

    const refineCurveOffset = (cache, centerPt, seedOff, maxIter = 5) => {
      const { host, len, isClosed } = cache;
      const clampOff = (o) => (isClosed ? ((o % len) + len) % len : Math.max(0, Math.min(len - 1e-6, o)));
      const epsStep = Math.min(1e-3, len * 1e-4);
      let off = clampOff(seedOff);
      for (let it = 0; it < maxIter; it++) {
        const pt = host.getPointAt(off);
        const tan = host.getTangentAt(off);
        if (!pt || !tan || tan.length <= EPS) break;
        const err = (centerPt.x - pt.x) * tan.x + (centerPt.y - pt.y) * tan.y;
        if (Math.abs(err) < 1e-7) break;
        let denom = 1;
        const off2 = clampOff(off + epsStep);
        const dOff = off2 - off;
        if (Math.abs(dOff) > 1e-9) {
          const tan2 = host.getTangentAt(off2);
          if (tan2 && tan2.length > EPS) {
            const dtx = (tan2.x - tan.x) / dOff;
            const dty = (tan2.y - tan.y) / dOff;
            denom = Math.max(0.2, 1 - ((centerPt.x - pt.x) * dtx + (centerPt.y - pt.y) * dty));
          }
        }
        off = clampOff(off + err / denom);
      }
      const pt = host.getPointAt(off);
      const tan = host.getTangentAt(off);
      return pt ? { point: pt.clone(), tangent: tan ? tan.clone() : null } : null;
    };

    const projectToEntity = (prim, idx, centerPt, altMode = false, refineSteps = 3) => {
      if (prim.kind === 'point') {
        return { point: prim.center.clone() };
      }
      if (prim.kind === 'line') {
        const m = getLineMetrics(prim);
        const d = (centerPt.x - m.p1.x) * m.nx + (centerPt.y - m.p1.y) * m.ny;
        return { point: new paperLib.Point(centerPt.x - d * m.nx, centerPt.y - d * m.ny) };
      }
      if (prim.kind === 'circle') {
        const v = centerPt.subtract(prim.center);
        if (v.length <= EPS) return null;
        const dir = v.normalize(prim.radius);
        return { point: altMode ? prim.center.subtract(dir) : prim.center.add(dir) };
      }
      if (prim.kind === 'ellipse' && prim.spec) {
        return altMode
          ? projectFarthestOnEllipseAnalytic(prim.spec, centerPt, paperLib)
          : projectClosestOnEllipseAnalytic(prim.spec, centerPt, paperLib);
      }
      const cache = caches[idx];
      if (!cache?.samples.length) return null;
      let bestOff = cache.samples[0].off;
      let bestDistSq = altMode ? -1 : Infinity;
      for (const s of cache.samples) {
        const dSq = (centerPt.x - s.x) ** 2 + (centerPt.y - s.y) ** 2;
        if (altMode ? dSq > bestDistSq : dSq < bestDistSq) {
          bestDistSq = dSq;
          bestOff = s.off;
        }
      }
      return refineCurveOffset(cache, centerPt, bestOff, refineSteps);
    };

    const isValidCurveTangency = (prim, centerPt, proj) => {
      if ((prim.kind !== 'curve' && prim.kind !== 'ellipse') || !proj?.tangent || proj.tangent.length <= EPS) return true;
      if (prim.kind === 'ellipse' && prim.spec?.isClosed === false && !isAngleOnEllipticalArc(prim.spec, proj.angle)) return false;
      const v = centerPt.subtract(proj.point);
      if (v.length <= EPS) return false;
      return Math.abs(v.normalize().dot(proj.tangent.normalize())) <= 0.035;
    };

    const sampleSeeds = (prim, idx, count = 16) => {
      const pts = [];
      if (prim.kind === 'point') {
        expandBounds(prim.center.x, prim.center.y);
        return [{ x: prim.center.x, y: prim.center.y }];
      }
      if (prim.kind === 'line') {
        expandBounds(prim.p1.x, prim.p1.y);
        expandBounds(prim.p2.x, prim.p2.y);
        for (let i = 0; i <= count; i++) {
          const t = i / count;
          pts.push({ x: prim.p1.x + (prim.p2.x - prim.p1.x) * t, y: prim.p1.y + (prim.p2.y - prim.p1.y) * t });
        }
        return pts;
      }
      if (prim.kind === 'circle') {
        expandBounds(prim.center.x - prim.radius, prim.center.y - prim.radius);
        expandBounds(prim.center.x + prim.radius, prim.center.y + prim.radius);
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2;
          pts.push({ x: prim.center.x + prim.radius * Math.cos(a), y: prim.center.y + prim.radius * Math.sin(a) });
        }
        return pts;
      }
      if (prim.kind === 'ellipse' && prim.spec) {
        const TWO_PI = Math.PI * 2;
        const { center, rx, ry, isClosed, startRad, endRad, anticlockwise } = prim.spec;
        const maxR = Math.max(prim.spec.rx, prim.spec.ry);
        expandBounds(center.x - maxR, center.y - maxR);
        expandBounds(center.x + maxR, center.y + maxR);
        const s0 = ((startRad % TWO_PI) + TWO_PI) % TWO_PI;
        const s1 = ((endRad % TWO_PI) + TWO_PI) % TWO_PI;
        const sweep = isClosed === false
          ? (anticlockwise ? (((s0 - s1) % TWO_PI) + TWO_PI) % TWO_PI : (((s1 - s0) % TWO_PI) + TWO_PI) % TWO_PI)
          : TWO_PI;
        const dirSign = (isClosed === false && anticlockwise) ? -1 : 1;
        const limit = isClosed === false ? count : count - 1;
        for (let i = 0; i <= limit; i++) {
          const u = i / count;
          const ang = isClosed === false ? (s0 + dirSign * u * sweep) : (u * TWO_PI);
          const ev = evalEllipseAtAngle(prim.spec, ang, paperLib);
          pts.push({ x: ev.point.x, y: ev.point.y });
        }
        return pts;
      }
      const cache = caches[idx];
      if (!cache?.samples.length) return pts;
      const lastIdx = cache.samples.length - 1;
      for (let i = 0; i <= count; i++) {
        const s = cache.samples[Math.round((i / count) * lastIdx)];
        pts.push({ x: s.x, y: s.y });
      }
      return pts;
    };

    const s1 = sampleSeeds(prim1, 0, 16);
    const s2 = sampleSeeds(prim2, 1, 16);
    const s3 = sampleSeeds(prim3, 2, 16);
    const maxSpan = Math.max(1000, Math.hypot(maxX - minX, maxY - minY) * 8);
    const altOpts = prims.map((p) => (p.kind === 'circle' || (p.kind === 'ellipse' && p.isClosed) || p.isClosed ? [false, true] : [false]));
    const results = [];

    const trySolveFromSeed = (initCx, initCy, initR, modes) => {
      if (!Number.isFinite(initR) || initR <= 1e-3 || initR > maxSpan) return;
      const [m1, m2, m3] = modes;
      let cx = initCx;
      let cy = initCy;
      let R = initR;
      let valid = true;

      for (let iter = 0; iter < 18; iter++) {
        const center = new paperLib.Point(cx, cy);
        const pjs = prims.map((pr, idx) => projectToEntity(pr, idx, center, modes[idx], 4));
        if (pjs.some((p) => !p?.point)) { valid = false; break; }

        const normals = [];
        const dists = [];
        for (let k = 0; k < 3; k++) {
          const vx = cx - pjs[k].point.x;
          const vy = cy - pjs[k].point.y;
          const dk = Math.hypot(vx, vy);
          if (dk <= EPS) { valid = false; break; }
          normals.push({ nx: vx / dk, ny: vy / dk });
          dists.push(dk);
        }
        if (!valid) break;

        R = (dists[0] + dists[1] + dists[2]) / 3;
        const b0 = R - dists[0];
        const r1 = (R - dists[1]) - b0;
        const r2 = (R - dists[2]) - b0;
        const a11 = normals[1].nx - normals[0].nx;
        const a12 = normals[1].ny - normals[0].ny;
        const a21 = normals[2].nx - normals[0].nx;
        const a22 = normals[2].ny - normals[0].ny;
        const det = a11 * a22 - a12 * a21;
        if (Math.abs(det) < 1e-7) { valid = false; break; }

        let dx = (r1 * a22 - a12 * r2) / det;
        let dy = (a11 * r2 - r1 * a21) / det;
        const stepLen = Math.hypot(dx, dy);
        const maxStep = Math.max(R, 10);
        if (stepLen > maxStep) {
          const scale = maxStep / stepLen;
          dx *= scale;
          dy *= scale;
        }
        cx += dx;
        cy += dy;
        R += normals[0].nx * dx + normals[0].ny * dy - b0;
        if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(R) || R <= 1e-4) {
          valid = false;
          break;
        }
        if (stepLen < 1e-6) break;
      }
      if (!valid || R <= 1e-3 || R > maxSpan) return;
      if (results.some((s) => Math.hypot(s.center.x - cx, s.center.y - cy) < 1e-2 && Math.abs(s.radius - R) < 1e-2)) {
        return;
      }

      const finalCenter = new paperLib.Point(cx, cy);
      const f1 = projectToEntity(prim1, 0, finalCenter, m1, 5);
      const f2 = projectToEntity(prim2, 1, finalCenter, m2, 5);
      const f3 = projectToEntity(prim3, 2, finalCenter, m3, 5);
      if (!f1?.point || !f2?.point || !f3?.point) return;
      if (!isValidCurveTangency(prim1, finalCenter, f1) || !isValidCurveTangency(prim2, finalCenter, f2) || !isValidCurveTangency(prim3, finalCenter, f3)) {
        return;
      }

      const tol = Math.max(1e-2, R * 1e-3);
      if (
        Math.abs(finalCenter.getDistance(f1.point) - R) > tol ||
        Math.abs(finalCenter.getDistance(f2.point) - R) > tol ||
        Math.abs(finalCenter.getDistance(f3.point) - R) > tol
      ) {
        return;
      }

      results.push({ center: finalCenter, radius: R, tan1: f1.point, tan2: f2.point, tan3: f3.point });
    };

    // Semilla explícita desde el centroide/circuncentro para capturar la envolvente exterior
    const getPrimAnchor = (prim, idx) => {
      if (prim.kind === 'ellipse' && prim.spec) {
        return { x: prim.spec.center.x, y: prim.spec.center.y, r: Math.max(prim.spec.rx, prim.spec.ry) };
      }
      if (prim.kind === 'circle' || prim.kind === 'point') {
        return { x: prim.center.x, y: prim.center.y, r: prim.radius || 0 };
      }
      const cache = caches[idx];
      if (cache?.samples.length) {
        let sx = 0, sy = 0;
        for (const s of cache.samples) { sx += s.x; sy += s.y; }
        return { x: sx / cache.samples.length, y: sy / cache.samples.length, r: 0 };
      }
      return { x: (prim.p1.x + prim.p2.x) * 0.5, y: (prim.p1.y + prim.p2.y) * 0.5, r: 0 };
    };

    const a0 = getPrimAnchor(prim1, 0);
    const a1 = getPrimAnchor(prim2, 1);
    const a2 = getPrimAnchor(prim3, 2);
    const avgCx = (a0.x + a1.x + a2.x) / 3;
    const avgCy = (a0.y + a1.y + a2.y) / 3;
    const envR = Math.max(
      Math.hypot(avgCx - a0.x, avgCy - a0.y) + a0.r,
      Math.hypot(avgCx - a1.x, avgCy - a1.y) + a1.r,
      Math.hypot(avgCx - a2.x, avgCy - a2.y) + a2.r
    );
    for (const m1 of altOpts[0]) {
      for (const m2 of altOpts[1]) {
        for (const m3 of altOpts[2]) {
          trySolveFromSeed(avgCx, avgCy, envR, [m1, m2, m3]);
        }
      }
    }

    for (const a of s1) {
      for (const b of s2) {
        for (const c of s3) {
          const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
          if (Math.abs(d) < 1e-4) continue;
          const aSq = a.x * a.x + a.y * a.y;
          const bSq = b.x * b.x + b.y * b.y;
          const cSq = c.x * c.x + c.y * c.y;
          const initCx = (aSq * (b.y - c.y) + bSq * (c.y - a.y) + cSq * (a.y - b.y)) / d;
          const initCy = (aSq * (c.x - b.x) + bSq * (a.x - c.x) + cSq * (b.x - a.x)) / d;
          const initR = Math.hypot(initCx - a.x, initCy - a.y);
          if (!Number.isFinite(initR) || initR <= 1e-3 || initR > maxSpan) continue;

          for (const m1 of altOpts[0]) {
            for (const m2 of altOpts[1]) {
              for (const m3 of altOpts[2]) {
                trySolveFromSeed(initCx, initCy, initR, [m1, m2, m3]);
              }
            }
          }
        }
      }
    }

    return results;
  }
}