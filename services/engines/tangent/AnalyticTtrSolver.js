/**
 * services/engines/tangent/AnalyticTtrSolver.js
 * Resolución analítica cerrada (radio fijo R e interactiva por cónicas focales) para pares de rectas y círculos.
 */

import {
  EPS,
  getLineMetrics,
  computeCircleTangencyPoint
} from './TangentPrimitives.js';

function resolveValidCircleCircleRadius(d1, d2, r1, r2) {
  const tol = 1e-2;
  const candidates = [
    // (EXT, EXT): d1 = R + r1, d2 = R + r2
    { rA: d1 - r1, rB: d2 - r2, valid: (R) => R > 1e-4 },
    // (INT, EXT): d1 = r1 - R, d2 = R + r2
    { rA: r1 - d1, rB: d2 - r2, valid: (R) => R > 1e-4 && R < r1 - 1e-5 },
    // (EXT, INT): d1 = R + r1, d2 = r2 - R
    { rA: d1 - r1, rB: r2 - d2, valid: (R) => R > 1e-4 && R < r2 - 1e-5 },
    // (INT, INT): d1 = r1 - R, d2 = r2 - R
    { rA: r1 - d1, rB: r2 - d2, valid: (R) => R > 1e-4 && R < r1 - 1e-5 && R < r2 - 1e-5 },
    // (ENC, EXT): d1 = R - r1, d2 = R + r2
    { rA: d1 + r1, rB: d2 - r2, valid: (R) => R > r1 + 1e-5 },
    // (EXT, ENC): d1 = R + r1, d2 = R - r2
    { rA: d1 - r1, rB: d2 + r2, valid: (R) => R > r2 + 1e-5 },
    // (ENC, INT): d1 = R - r1, d2 = r2 - R
    { rA: d1 + r1, rB: r2 - d2, valid: (R) => R > r1 + 1e-5 && R < r2 - 1e-5 },
    // (INT, ENC): d1 = r1 - R, d2 = R - r2
    { rA: r1 - d1, rB: d2 + r2, valid: (R) => R > r2 + 1e-5 && R < r1 - 1e-5 },
    // (ENC, ENC): d1 = R - r1, d2 = R - r2
    { rA: d1 + r1, rB: d2 + r2, valid: (R) => R > r1 + 1e-5 && R > r2 + 1e-5 }
  ];

  const validRadii = [];
  for (const c of candidates) {
    if (!Number.isFinite(c.rA) || !Number.isFinite(c.rB)) continue;
    if (Math.abs(c.rA - c.rB) > tol) continue;
    const R = (c.rA + c.rB) * 0.5;
    if (R <= 1e-4 || R > 1e7) continue;
    if (!c.valid(R)) continue;
    if (!validRadii.some((prev) => Math.abs(prev - R) < 1e-3)) {
      validRadii.push(R);
    }
  }
  return validRadii;
}

export class AnalyticTtrSolver {
  // =========================================================================
  // MODO RADIO FIJO R
  // =========================================================================

  static solveLineLine(lineA, lineB, R, paperLib) {
    const mA = getLineMetrics(lineA);
    const mB = getLineMetrics(lineB);
    if (!mA || !mB) return [];

    const det = mA.ux * mB.uy - mA.uy * mB.ux;
    if (Math.abs(det) < 1e-7) return [];

    const results = [];
    for (const sA of [1, -1]) {
      const ax = mA.p1.x + sA * R * mA.nx;
      const ay = mA.p1.y + sA * R * mA.ny;

      for (const sB of [1, -1]) {
        const bx = mB.p1.x + sB * R * mB.nx;
        const by = mB.p1.y + sB * R * mB.ny;

        const rx = bx - ax;
        const ry = by - ay;
        const t = (rx * mB.uy - ry * mB.ux) / det;

        const cx = ax + t * mA.ux;
        const cy = ay + t * mA.uy;
        const center = new paperLib.Point(cx, cy);
        const tan1 = new paperLib.Point(cx - sA * R * mA.nx, cy - sA * R * mA.ny);
        const tan2 = new paperLib.Point(cx - sB * R * mB.nx, cy - sB * R * mB.ny);

        results.push({ center, tan1, tan2 });
      }
    }
    return results;
  }

  static solveLineCircle(linePrim, circlePrim, R, paperLib) {
    const m = getLineMetrics(linePrim);
    if (!m) return [];

    const c = circlePrim.center;
    const r = circlePrim.radius;
    const results = [];

    const signedDistCenter = (c.x - m.p1.x) * m.nx + (c.y - m.p1.y) * m.ny;

    for (const sideLine of [1, -1]) {
      const h = signedDistCenter - sideLine * R;

      for (const s of [1, -1]) {
        const targetDist = s === 1 ? (R + r) : Math.abs(R - r);
        if (targetDist <= EPS) continue;

        const disc = targetDist * targetDist - h * h;
        if (disc < -1e-7) continue;
        const along = Math.sqrt(Math.max(0, disc));

        const footX = c.x - h * m.nx;
        const footY = c.y - h * m.ny;
        const signs = along < 1e-6 ? [0] : [1, -1];

        for (const dirSign of signs) {
          const cx = footX + dirSign * along * m.ux;
          const cy = footY + dirSign * along * m.uy;
          const center = new paperLib.Point(cx, cy);
          const tan1 = new paperLib.Point(cx - sideLine * R * m.nx, cy - sideLine * R * m.ny);
          const tan2 = computeCircleTangencyPoint(c, r, center, R, paperLib);
          if (!tan2) continue;

          results.push({ center, tan1, tan2 });
        }
      }
    }

    return results;
  }

  static solveCircleCircle(c1Prim, c2Prim, R, paperLib) {
    const c1 = c1Prim.center;
    const c2 = c2Prim.center;
    const r1 = c1Prim.radius;
    const r2 = c2Prim.radius;

    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const d = Math.hypot(dx, dy);

    // Caso concéntrico (un círculo inscripto exactamente en el centro del otro)
    if (d <= EPS) {
      if (Math.abs(r1 - r2) <= EPS) return [];
      const rMax = Math.max(r1, r2);
      const rMin = Math.min(r1, r2);
      const rRing = (rMax - rMin) * 0.5;
      const rEnc = (rMax + rMin) * 0.5;
      const tol = Math.max(1e-2, R * 1e-3);
      const results = [];

      if (Math.abs(R - rRing) <= tol) {
        const dc = rEnc;
        for (let i = 0; i < 12; i++) {
          const ang = (i / 12) * Math.PI * 2;
          const ux = Math.cos(ang);
          const uy = Math.sin(ang);
          results.push({
            center: new paperLib.Point(c1.x + dc * ux, c1.y + dc * uy),
            tan1: new paperLib.Point(c1.x + r1 * ux, c1.y + r1 * uy),
            tan2: new paperLib.Point(c2.x + r2 * ux, c2.y + r2 * uy)
          });
        }
      }

      if (Math.abs(R - rEnc) <= tol) {
        const dc = rRing;
        const s1 = r1 > r2 ? 1 : -1;
        const s2 = r2 > r1 ? 1 : -1;
        for (let i = 0; i < 12; i++) {
          const ang = (i / 12) * Math.PI * 2;
          const ux = Math.cos(ang);
          const uy = Math.sin(ang);
          results.push({
            center: new paperLib.Point(c1.x + dc * ux, c1.y + dc * uy),
            tan1: new paperLib.Point(c1.x + s1 * r1 * ux, c1.y + s1 * r1 * uy),
            tan2: new paperLib.Point(c2.x + s2 * r2 * ux, c2.y + s2 * r2 * uy)
          });
        }
      }

      return results;
    }

    const ux = dx / d;
    const uy = dy / d;
    const nx = -uy;
    const ny = ux;

    const results = [];
    for (const s1 of [1, -1]) {
      const R1 = s1 === 1 ? (R + r1) : Math.abs(R - r1);
      if (R1 <= EPS) continue;

      for (const s2 of [1, -1]) {
        const R2 = s2 === 1 ? (R + r2) : Math.abs(R - r2);
        if (R2 <= EPS) continue;

        if (d > R1 + R2 + 1e-6 || d < Math.abs(R1 - R2) - 1e-6) continue;

        const a = (R1 * R1 - R2 * R2 + d * d) / (2 * d);
        const hSq = R1 * R1 - a * a;
        if (hSq < -1e-7) continue;
        const h = Math.sqrt(Math.max(0, hSq));

        const midX = c1.x + a * ux;
        const midY = c1.y + a * uy;
        const sideSigns = h < 1e-6 ? [0] : [1, -1];

        for (const side of sideSigns) {
          const cx = midX + side * h * nx;
          const cy = midY + side * h * ny;
          const center = new paperLib.Point(cx, cy);

          const tan1 = computeCircleTangencyPoint(c1, r1, center, R, paperLib);
          const tan2 = computeCircleTangencyPoint(c2, r2, center, R, paperLib);
          if (!tan1 || !tan2) continue;

          results.push({ center, tan1, tan2 });
        }
      }
    }

    return results;
  }

  // =========================================================================
  // MODO INTERACTIVO GUIADO POR PUNTERO
  // =========================================================================

  static solveLineLineNearCenter(lineA, lineB, hintCenter, paperLib) {
    const mA = getLineMetrics(lineA);
    const mB = getLineMetrics(lineB);
    if (!mA || !mB) return [];

    const det = mA.ux * mB.uy - mA.uy * mB.ux;
    if (Math.abs(det) < 1e-7) {
      const signedDist = (mB.p1.x - mA.p1.x) * mA.nx + (mB.p1.y - mA.p1.y) * mA.ny;
      const R = Math.abs(signedDist) * 0.5;
      if (R <= 1e-4) return [];
      const sign = signedDist >= 0 ? 1 : -1;
      const midOriginX = mA.p1.x + sign * R * mA.nx;
      const midOriginY = mA.p1.y + sign * R * mA.ny;
      const t = (hintCenter.x - midOriginX) * mA.ux + (hintCenter.y - midOriginY) * mA.uy;
      const cx = midOriginX + t * mA.ux;
      const cy = midOriginY + t * mA.uy;
      const center = new paperLib.Point(cx, cy);
      const tan1 = new paperLib.Point(cx - sign * R * mA.nx, cy - sign * R * mA.ny);
      const tan2 = new paperLib.Point(cx + sign * R * mA.nx, cy + sign * R * mA.ny);
      return [{ center, radius: R, tan1, tan2 }];
    }

    const rx = mB.p1.x - mA.p1.x;
    const ry = mB.p1.y - mA.p1.y;
    const tV = (rx * mB.uy - ry * mB.ux) / det;
    const vx = mA.p1.x + tV * mA.ux;
    const vy = mA.p1.y + tV * mA.uy;

    const results = [];
    for (const sB of [1, -1]) {
      let bx = mA.ux + sB * mB.ux;
      let by = mA.uy + sB * mB.uy;
      const bLen = Math.hypot(bx, by);
      if (bLen <= EPS) continue;
      bx /= bLen;
      by /= bLen;

      const proj = (hintCenter.x - vx) * bx + (hintCenter.y - vy) * by;
      const cx = vx + proj * bx;
      const cy = vy + proj * by;
      const dA = (cx - mA.p1.x) * mA.nx + (cy - mA.p1.y) * mA.ny;
      const dB = (cx - mB.p1.x) * mB.nx + (cy - mB.p1.y) * mB.ny;
      const R = (Math.abs(dA) + Math.abs(dB)) * 0.5;
      if (R <= 1e-4) continue;

      const center = new paperLib.Point(cx, cy);
      const tan1 = new paperLib.Point(cx - dA * mA.nx, cy - dA * mA.ny);
      const tan2 = new paperLib.Point(cx - dB * mB.nx, cy - dB * mB.ny);
      results.push({ center, radius: R, tan1, tan2 });
    }
    return results;
  }

  static solveLineCircleNearCenter(linePrim, circlePrim, hintCenter, paperLib) {
    const m = getLineMetrics(linePrim);
    if (!m) return [];

    const c = circlePrim.center;
    const r = circlePrim.radius;
    const relC = c.subtract(m.p1);
    const cu = relC.x * m.ux + relC.y * m.uy;
    const cn = relC.x * m.nx + relC.y * m.ny;

    const relH = hintCenter.subtract(m.p1);
    const hu = (relH.x * m.ux + relH.y * m.uy) - cu;
    const hn = relH.x * m.nx + relH.y * m.ny;

    const solveCubicRoots = (p, q) => {
      const disc = (q * q) * 0.25 + (p * p * p) / 27;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        return [Math.cbrt(-q * 0.5 + sq) + Math.cbrt(-q * 0.5 - sq)];
      }
      const mag = 2 * Math.sqrt(-p / 3);
      const arg = Math.max(-1, Math.min(1, (3 * q) / (2 * p) * Math.sqrt(-3 / p)));
      const phi = Math.acos(arg) / 3;
      const twoPiThird = (Math.PI * 2) / 3;
      return [
        mag * Math.cos(phi),
        mag * Math.cos(phi - twoPiThird),
        mag * Math.cos(phi - 2 * twoPiThird)
      ];
    };

    const results = [];
    for (const sideLine of [1, -1]) {
      for (const s of [1, -1]) {
        const alpha = 2 * (sideLine * cn + s * r);
        if (Math.abs(alpha) <= 1e-7) {
          if (Math.abs(cn * cn - r * r) > 1e-4) continue;
          const R = Math.max(1e-3, sideLine * hn);
          const cx = m.p1.x + cu * m.ux + sideLine * R * m.nx;
          const cy = m.p1.y + cu * m.uy + sideLine * R * m.ny;
          const center = new paperLib.Point(cx, cy);
          const tan1 = new paperLib.Point(cx - sideLine * R * m.nx, cy - sideLine * R * m.ny);
          const tan2 = computeCircleTangencyPoint(c, r, center, R, paperLib);
          if (tan2) results.push({ center, radius: R, tan1, tan2 });
          continue;
        }

        const A = 4 / (alpha * alpha);
        const B = 2 + (4 * (cn * cn - r * r - sideLine * alpha * hn)) / (alpha * alpha);
        const D = -2 * hu;
        const roots = solveCubicRoots(B / A, D / A);

        let bestCand = null;
        let bestDistSq = Infinity;
        for (const du of roots) {
          if (!Number.isFinite(du)) continue;
          const R = (du * du + cn * cn - r * r) / alpha;
          if (!Number.isFinite(R) || R <= 1e-4 || R > 1e7) continue;
          if (s === -1 && Math.abs(R - r) <= 1e-5) continue;

          const cx = m.p1.x + (cu + du) * m.ux + sideLine * R * m.nx;
          const cy = m.p1.y + (cu + du) * m.uy + sideLine * R * m.ny;
          const dSq = (cx - hintCenter.x) ** 2 + (cy - hintCenter.y) ** 2;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestCand = { cx, cy, R };
          }
        }

        if (!bestCand) continue;
        const center = new paperLib.Point(bestCand.cx, bestCand.cy);
        const tan1 = new paperLib.Point(bestCand.cx - sideLine * bestCand.R * m.nx, bestCand.cy - sideLine * bestCand.R * m.ny);
        const tan2 = computeCircleTangencyPoint(c, r, center, bestCand.R, paperLib);
        if (!tan2) continue;

        results.push({ center, radius: bestCand.R, tan1, tan2 });
      }
    }

    return results;
  }

  static solveCircleCircleNearCenter(c1Prim, c2Prim, hintCenter, paperLib) {
    const c1 = c1Prim.center;
    const c2 = c2Prim.center;
    const r1 = c1Prim.radius;
    const r2 = c2Prim.radius;
    if (r1 <= EPS || r2 <= EPS) return [];

    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const d = Math.hypot(dx, dy);

    // Marco local focal centrado en el punto medio M = (c1 + c2) / 2
    const ux = d > EPS ? dx / d : 1;
    const uy = d > EPS ? dy / d : 0;
    const nx = -uy;
    const ny = ux;
    const mx = (c1.x + c2.x) * 0.5;
    const my = (c1.y + c2.y) * 0.5;
    const f = d * 0.5;

    const relHintX = hintCenter.x - mx;
    const relHintY = hintCenter.y - my;
    const hx = relHintX * ux + relHintY * uy;
    const hy = relHintX * nx + relHintY * ny;

    const results = [];
    const pushFocalCandidates = (lx, ly) => {
      const d1 = Math.hypot(lx + f, ly);
      const d2 = Math.hypot(lx - f, ly);
      const radii = resolveValidCircleCircleRadius(d1, d2, r1, r2);
      if (!radii.length) return;

      const cx = mx + lx * ux + ly * nx;
      const cy = my + lx * uy + ly * ny;
      const center = new paperLib.Point(cx, cy);

      for (const R of radii) {
        const tan1 = computeCircleTangencyPoint(c1, r1, center, R, paperLib);
        const tan2 = computeCircleTangencyPoint(c2, r2, center, R, paperLib);
        if (!tan1 || !tan2) continue;
        results.push({ center, radius: R, tan1, tan2 });
      }
    };

    // 1. Ramas elípticas (d1 + d2 = 2a > d):
    //    Cubre círculos anidados (concéntricos y excéntricos) y medialunas de círculos secantes.
    const ellipseSums = [r1 + r2];
    if (Math.abs(r1 - r2) > EPS) {
      ellipseSums.push(Math.abs(r1 - r2));
    }

    for (const twoA of ellipseSums) {
      if (twoA <= d + 1e-5) continue;
      const a = twoA * 0.5;
      const b = Math.sqrt(Math.max(0, a * a - f * f));

      // Evaluar en la dirección angular del puntero y barrer los 360° para capturar ambas sub-ramas
      const hintPhi = Math.atan2(b > EPS ? hy / b : hy, a > EPS ? hx / a : hx);
      const steps = 360;
      const stepPhi = (Math.PI * 2) / steps;

      const evalEllipse = (phi) => {
        const lx = a * Math.cos(phi);
        const ly = b * Math.sin(phi);
        const d1 = Math.hypot(lx + f, ly);
        const d2 = Math.hypot(lx - f, ly);
        const radii = resolveValidCircleCircleRadius(d1, d2, r1, r2);
        if (!radii.length) return null;
        return {
          phi,
          lx,
          ly,
          distSq: (lx - hx) ** 2 + (ly - hy) ** 2
        };
      };

      // Múltiples semillas angulares para no mezclar sub-ramas (ej. INT/EXT vs EXT/INT en la misma elipse)
      const seeds = [evalEllipse(hintPhi), evalEllipse(hintPhi + Math.PI)].filter(Boolean);
      for (let i = 0; i < steps; i++) {
        const cand = evalEllipse(i * stepPhi);
        if (cand) seeds.push(cand);
      }

      // Quedarnos con los mejores mínimos locales por sector angular
      seeds.sort((p, q) => p.distSq - q.distSq);
      const chosenSeeds = [];
      for (const s of seeds) {
        const tooClose = chosenSeeds.some(
          (prev) => Math.hypot(prev.lx - s.lx, prev.ly - s.ly) < Math.max(1.0, a * 0.08)
        );
        if (!tooClose) {
          chosenSeeds.push(s);
          if (chosenSeeds.length >= 4) break;
        }
      }

      for (const seed of chosenSeeds) {
        let best = seed;
        let delta = stepPhi;
        for (let it = 0; it < 16; it++) {
          delta *= 0.5;
          for (const dir of [-1, 1]) {
            const cand = evalEllipse(best.phi + dir * delta);
            if (cand && cand.distSq < best.distSq) {
              best = cand;
            }
          }
        }
        pushFocalCandidates(best.lx, best.ly);
      }
    }

    // 2. Ramas hiperbólicas (d1 - d2 = 2a, |2a| < d):
    //    Cubre tangencias exteriores (EXT/EXT), lente interior (INT/INT) y envolventes (ENC/ENC).
    const hyperDiffs = [r1 - r2, r2 - r1, r1 + r2, -(r1 + r2)];
    const uniqueHyperDiffs = [];
    for (const diff of hyperDiffs) {
      if (!uniqueHyperDiffs.some((prev) => Math.abs(prev - diff) < 1e-6)) {
        uniqueHyperDiffs.push(diff);
      }
    }

    for (const twoA of uniqueHyperDiffs) {
      if (Math.abs(twoA) >= d - 1e-5) continue;
      const a = twoA * 0.5;
      const b = Math.sqrt(Math.max(0, f * f - a * a));
      const signX = Math.abs(a) <= EPS ? 0 : Math.sign(a);
      const slopeSq = b > EPS ? (a * a) / (b * b) : 0;

      const evalHyper = (yVal) => {
        const lx = signX * Math.sqrt(a * a + slopeSq * yVal * yVal);
        const d1 = Math.hypot(lx + f, yVal);
        const d2 = Math.hypot(lx - f, yVal);
        const radii = resolveValidCircleCircleRadius(d1, d2, r1, r2);
        if (!radii.length) return null;
        return {
          y: yVal,
          lx,
          ly: yVal,
          distSq: (lx - hx) ** 2 + (yVal - hy) ** 2
        };
      };

      const ySpan = Math.max(Math.abs(hy) * 2.5, d * 3, (r1 + r2) * 3, 200);
      const ySteps = 160;
      const stepY = (2 * ySpan) / ySteps;
      const seeds = [evalHyper(hy)].filter(Boolean);

      for (let i = 0; i <= ySteps; i++) {
        const yVal = -ySpan + i * stepY;
        const cand = evalHyper(yVal);
        if (cand) seeds.push(cand);
      }

      seeds.sort((p, q) => p.distSq - q.distSq);
      const chosenSeeds = [];
      for (const s of seeds) {
        const tooClose = chosenSeeds.some(
          (prev) => Math.hypot(prev.lx - s.lx, prev.ly - s.ly) < Math.max(1.0, d * 0.1)
        );
        if (!tooClose) {
          chosenSeeds.push(s);
          if (chosenSeeds.length >= 3) break;
        }
      }

      for (const seed of chosenSeeds) {
        let best = seed;
        let delta = stepY;
        for (let it = 0; it < 18; it++) {
          delta *= 0.5;
          for (const dir of [-1, 1]) {
            const cand = evalHyper(best.y + dir * delta);
            if (cand && cand.distSq < best.distSq) {
              best = cand;
            }
          }
        }
        pushFocalCandidates(best.lx, best.ly);
      }
    }

    return results;
  }
}