/**
 * services/engines/curves/BSplineMath.js
 * Matemática pura para curvas B-Spline cúbicas (grado 3, peso 1, clamped uniform).
 * Sin dependencias de DOM ni Paper.js.
 */

export const BSPLINE_DEGREE = 3;
const EPS = 1e-9;

function clonePt(pt) {
  return { x: Number(pt.x), y: Number(pt.y) };
}

function lerpPt(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t
  };
}

/**
 * Devuelve el grado efectivo según la cantidad de puntos de control.
 * El grado fijo del dominio es 3; solo baja a 1 o 2 cuando hay 2 o 3 puntos.
 */
export function getEffectiveDegree(numControlPoints) {
  if (numControlPoints <= 1) return 0;
  return Math.min(BSPLINE_DEGREE, numControlPoints - 1);
}

/**
 * Construye un vector de nudos clamped uniform en [0, 1].
 * Para n puntos y grado p: m = n + p + 1 nudos.
 */
export function buildClampedUniformKnots(numControlPoints, degree = BSPLINE_DEGREE) {
  const n = numControlPoints;
  const p = Math.min(degree, Math.max(0, n - 1));
  const interiorCount = Math.max(0, n - p - 1);
  const knots = [];

  for (let i = 0; i <= p; i += 1) knots.push(0);
  for (let i = 1; i <= interiorCount; i += 1) {
    knots.push(i / (interiorCount + 1));
  }
  for (let i = 0; i <= p; i += 1) knots.push(1);

  return knots;
}

function findKnotSpan(numControlPoints, degree, u, knots) {
  const n = numControlPoints - 1;
  if (u >= knots[n + 1] - EPS) return n;
  if (u <= knots[degree] + EPS) return degree;

  let low = degree;
  let high = n + 1;
  let mid = (low + high) >> 1;

  while (u < knots[mid] || u >= knots[mid + 1]) {
    if (u < knots[mid]) {
      high = mid;
    } else {
      low = mid;
    }
    mid = (low + high) >> 1;
  }
  return mid;
}

/**
 * Evalúa un punto de la B-Spline en u ∈ [0, 1] usando el algoritmo de De Boor.
 */
export function evaluateBSpline(controlPoints, u) {
  const n = controlPoints?.length || 0;
  if (n === 0) return null;
  if (n === 1) return clonePt(controlPoints[0]);

  const p = getEffectiveDegree(n);
  const knots = buildClampedUniformKnots(n, p);
  const t = Math.max(0, Math.min(1, u));
  const k = findKnotSpan(n, p, t, knots);

  const d = [];
  for (let j = 0; j <= p; j += 1) {
    d.push(clonePt(controlPoints[k - p + j]));
  }

  for (let r = 1; r <= p; r += 1) {
    for (let j = p; j >= r; j -= 1) {
      const left = knots[j + k - p];
      const right = knots[j + 1 + k - r];
      const denom = right - left;
      const alpha = Math.abs(denom) > EPS ? (t - left) / denom : 0;
      d[j] = lerpPt(d[j - 1], d[j], alpha);
    }
  }

  return d[p];
}

/**
 * Evalúa la primera derivada C'(u) en u ∈ [0, 1] para tangentes y normales.
 */
export function evaluateBSplineDerivative(controlPoints, u) {
  const n = controlPoints?.length || 0;
  if (n < 2) return { x: 0, y: 0 };

  const p = getEffectiveDegree(n);
  const knots = buildClampedUniformKnots(n, p);
  const qPoints = [];

  for (let i = 0; i < n - 1; i += 1) {
    const denom = knots[i + p + 1] - knots[i + 1];
    const factor = Math.abs(denom) > EPS ? p / denom : 0;
    qPoints.push({
      x: (controlPoints[i + 1].x - controlPoints[i].x) * factor,
      y: (controlPoints[i + 1].y - controlPoints[i].y) * factor
    });
  }

  if (p === 1) return qPoints[Math.min(findKnotSpan(n, p, u, knots) - 1, qPoints.length - 1)];

  const qDegree = p - 1;
  const qKnots = knots.slice(1, knots.length - 1);
  const t = Math.max(0, Math.min(1, u));
  const k = findKnotSpan(qPoints.length, qDegree, t, qKnots);

  const d = [];
  for (let j = 0; j <= qDegree; j += 1) {
    d.push(clonePt(qPoints[k - qDegree + j]));
  }

  for (let r = 1; r <= qDegree; r += 1) {
    for (let j = qDegree; j >= r; j -= 1) {
      const left = qKnots[j + k - qDegree];
      const right = qKnots[j + 1 + k - r];
      const denom = right - left;
      const alpha = Math.abs(denom) > EPS ? (t - left) / denom : 0;
      d[j] = lerpPt(d[j - 1], d[j], alpha);
    }
  }

  return d[qDegree];
}

/**
 * Convierte una B-Spline clamped uniform en una lista exacta de tramos Bézier cúbicos
 * [{ p0, p1, p2, p3 }, ...] mediante inserción de nudos de Boehm.
 * Si closed === true y hay >= 3 puntos, construye una B-Spline cúbica periódica cerrada.
 */
export function convertBSplineToCubicBeziers(controlPoints, { closed = false } = {}) {
  const n = controlPoints?.length || 0;
  if (n < 2) return [];

  if (closed && n >= 3) {
    const pts = controlPoints.map(clonePt);
    const beziers = [];
    for (let i = 0; i < n; i += 1) {
      const pm1 = pts[(i - 1 + n) % n];
      const p0 = pts[i];
      const p1 = pts[(i + 1) % n];
      const p2 = pts[(i + 2) % n];
      const b0 = {
        x: (pm1.x + 4 * p0.x + p1.x) / 6,
        y: (pm1.y + 4 * p0.y + p1.y) / 6
      };
      const b1 = {
        x: (2 * p0.x + p1.x) / 3,
        y: (2 * p0.y + p1.y) / 3
      };
      const b2 = {
        x: (p0.x + 2 * p1.x) / 3,
        y: (p0.y + 2 * p1.y) / 3
      };
      const b3 = {
        x: (p0.x + 4 * p1.x + p2.x) / 6,
        y: (p0.y + 4 * p1.y + p2.y) / 6
      };
      beziers.push({ p0: b0, p1: b1, p2: b2, p3: b3 });
    }
    return beziers;
  }

  const pts = controlPoints.map(clonePt);
  const p = getEffectiveDegree(n);

  // Grado 1: segmento recto elevado a Bézier cúbica
  if (p === 1) {
    const p0 = pts[0];
    const p3 = pts[1];
    return [{ p0, p1: lerpPt(p0, p3, 1 / 3), p2: lerpPt(p0, p3, 2 / 3), p3 }];
  }

  // Grado 2 (3 puntos): Bézier cuadrática elevada a cúbica exacta
  if (p === 2) {
    const p0 = pts[0];
    const p1 = lerpPt(pts[0], pts[1], 2 / 3);
    const p2 = lerpPt(pts[2], pts[1], 2 / 3);
    const p3 = pts[2];
    return [{ p0, p1, p2, p3 }];
  }

  // Grado 3 (4+ puntos): inserción de nudos de Boehm hasta multiplicidad 3
  const workPts = pts.slice();
  const workKnots = buildClampedUniformKnots(n, 3);

  const insertKnot = (u) => {
    const m = workPts.length;
    const k = findKnotSpan(m, 3, u, workKnots);
    const nextPts = workPts.slice();
    for (let i = k - 2; i <= k; i += 1) {
      const denom = workKnots[i + 3] - workKnots[i];
      const alpha = Math.abs(denom) > EPS ? (u - workKnots[i]) / denom : 0;
      nextPts[i] = lerpPt(workPts[i - 1], workPts[i], alpha);
    }
    nextPts.splice(k + 1, 0, clonePt(workPts[k]));
    for (let i = k + 1; i < workPts.length; i += 1) {
      nextPts[i + 1] = workPts[i];
    }
    workPts.length = 0;
    workPts.push(...nextPts);
    workKnots.splice(k + 1, 0, u);
  };

  const uniqueInterior = [];
  for (let i = 4; i < workKnots.length - 4; i += 1) {
    const u = workKnots[i];
    if (uniqueInterior.length === 0 || Math.abs(u - uniqueInterior[uniqueInterior.length - 1]) > EPS) {
      uniqueInterior.push(u);
    }
  }

  for (const u of uniqueInterior) {
    let mult = 0;
    for (let i = 0; i < workKnots.length; i += 1) {
      if (Math.abs(workKnots[i] - u) <= EPS) mult += 1;
    }
    for (let j = mult; j < 3; j += 1) {
      insertKnot(u);
    }
  }

  const beziers = [];
  for (let i = 0; i + 3 < workPts.length; i += 3) {
    beziers.push({
      p0: workPts[i],
      p1: workPts[i + 1],
      p2: workPts[i + 2],
      p3: workPts[i + 3]
    });
  }
  return beziers;
}
