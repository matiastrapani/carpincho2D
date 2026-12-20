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
export function evaluateBSpline(controlPoints, u, { knots: customKnots = null } = {}) {
  const n = controlPoints?.length || 0;
  if (n === 0) return null;
  if (n === 1) return clonePt(controlPoints[0]);

  const p = getEffectiveDegree(n);
  const knots = Array.isArray(customKnots) && customKnots.length === n + p + 1
    ? customKnots
    : buildClampedUniformKnots(n, p);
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
export function evaluateBSplineDerivative(controlPoints, u, { knots: customKnots = null } = {}) {
  const n = controlPoints?.length || 0;
  if (n < 2) return { x: 0, y: 0 };

  const p = getEffectiveDegree(n);
  const knots = Array.isArray(customKnots) && customKnots.length === n + p + 1
    ? customKnots
    : buildClampedUniformKnots(n, p);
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
export function convertBSplineToCubicBeziers(controlPoints, { closed = false, knots: customKnots = null } = {}) {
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
  const workKnots = Array.isArray(customKnots) && customKnots.length === n + 4
    ? customKnots.slice()
    : buildClampedUniformKnots(n, 3);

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

/**
 * Encuentra el parámetro u ∈ [0, 1] de la B-Spline abierta más cercano a targetPt
 * mediante muestreo grueso + refinamiento por búsqueda ternaria.
 */
export function findClosestBSplineParam(controlPoints, targetPt, { closed = false, knots = null, samples = 128 } = {}) {
  const n = controlPoints?.length || 0;
  if (n < 2 || !targetPt) return 0;

  if (closed && n >= 3) {
    const beziers = convertBSplineToCubicBeziers(controlPoints, { closed: true });
    const total = beziers.length;
    if (total === 0) return 0;
    const evalBez = (b, t) => {
      const mt = 1 - t;
      return {
        x: mt * mt * mt * b.p0.x + 3 * mt * mt * t * b.p1.x + 3 * mt * t * t * b.p2.x + t * t * t * b.p3.x,
        y: mt * mt * mt * b.p0.y + 3 * mt * mt * t * b.p1.y + 3 * mt * t * t * b.p2.y + t * t * t * b.p3.y
      };
    };
    const perSeg = Math.max(16, Math.ceil(samples / total));
    let bestS = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < total; i += 1) {
      const b = beziers[i];
      for (let j = 0; j < perSeg; j += 1) {
        const t = j / perSeg;
        const pt = evalBez(b, t);
        const d2 = (pt.x - targetPt.x) ** 2 + (pt.y - targetPt.y) ** 2;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestS = i + t;
        }
      }
    }
    let left = bestS - 1 / perSeg;
    let right = bestS + 1 / perSeg;
    for (let iter = 0; iter < 24; iter += 1) {
      const m1 = left + (right - left) / 3;
      const m2 = right - (right - left) / 3;
      const wm1 = ((m1 % total) + total) % total;
      const wm2 = ((m2 % total) + total) % total;
      const p1 = evalBez(beziers[Math.floor(wm1) % total], wm1 - Math.floor(wm1));
      const p2 = evalBez(beziers[Math.floor(wm2) % total], wm2 - Math.floor(wm2));
      const d1 = (p1.x - targetPt.x) ** 2 + (p1.y - targetPt.y) ** 2;
      const d2 = (p2.x - targetPt.x) ** 2 + (p2.y - targetPt.y) ** 2;
      if (d1 < d2) right = m2;
      else left = m1;
    }
    const finalS = (((left + right) * 0.5) % total + total) % total;
    return finalS / total;
  }

  const steps = Math.max(32, samples);
  let bestU = 0;
  let bestDistSq = Infinity;

  for (let i = 0; i <= steps; i += 1) {
    const u = i / steps;
    const pt = evaluateBSpline(controlPoints, u, { knots });
    const dx = pt.x - targetPt.x;
    const dy = pt.y - targetPt.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestU = u;
    }
  }

  let left = Math.max(0, bestU - 1 / steps);
  let right = Math.min(1, bestU + 1 / steps);
  for (let iter = 0; iter < 24; iter += 1) {
    const m1 = left + (right - left) / 3;
    const m2 = right - (right - left) / 3;
    const p1 = evaluateBSpline(controlPoints, m1, { knots });
    const p2 = evaluateBSpline(controlPoints, m2, { knots });
    const d1 = (p1.x - targetPt.x) ** 2 + (p1.y - targetPt.y) ** 2;
    const d2 = (p2.x - targetPt.x) ** 2 + (p2.y - targetPt.y) ** 2;
    if (d1 < d2) right = m2;
    else left = m1;
  }
  return (left + right) * 0.5;
}

/**
 * Refina un parámetro u ∈ [0, 1] alrededor de uGuess hacia targetPt sin saltar
 * a otra rama en curvas autointersectadas.
 */
export function refineBSplineParamNearGuess(
  controlPoints,
  targetPt,
  uGuess,
  { closed = false, knots = null, halfWindow = 0.05 } = {}
) {
  const n = controlPoints?.length || 0;
  if (n < 2 || !targetPt || !Number.isFinite(uGuess)) return uGuess;

  if (closed && n >= 3) {
    const beziers = convertBSplineToCubicBeziers(controlPoints, { closed: true });
    const total = beziers.length;
    if (total === 0) return uGuess;

    const evalBez = (b, t) => {
      const mt = 1 - t;
      return {
        x: mt * mt * mt * b.p0.x + 3 * mt * mt * t * b.p1.x + 3 * mt * t * t * b.p2.x + t * t * t * b.p3.x,
        y: mt * mt * mt * b.p0.y + 3 * mt * mt * t * b.p1.y + 3 * mt * t * t * b.p2.y + t * t * t * b.p3.y
      };
    };

    const sGuess = uGuess * total;
    const windowS = halfWindow * total;
    const localSteps = 32;
    let bestS = sGuess;
    let bestDistSq = Infinity;

    for (let i = 0; i <= localSteps; i += 1) {
      const s = (sGuess - windowS) + (windowS * 2) * (i / localSteps);
      const ws = ((s % total) + total) % total;
      const pt = evalBez(beziers[Math.floor(ws) % total], ws - Math.floor(ws));
      const d2 = (pt.x - targetPt.x) ** 2 + (pt.y - targetPt.y) ** 2;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestS = s;
      }
    }

    const stepS = (windowS * 2) / localSteps;
    let left = bestS - stepS;
    let right = bestS + stepS;
    for (let iter = 0; iter < 30; iter += 1) {
      const m1 = left + (right - left) / 3;
      const m2 = right - (right - left) / 3;
      const wm1 = ((m1 % total) + total) % total;
      const wm2 = ((m2 % total) + total) % total;
      const p1 = evalBez(beziers[Math.floor(wm1) % total], wm1 - Math.floor(wm1));
      const p2 = evalBez(beziers[Math.floor(wm2) % total], wm2 - Math.floor(wm2));
      const d1 = (p1.x - targetPt.x) ** 2 + (p1.y - targetPt.y) ** 2;
      const d2 = (p2.x - targetPt.x) ** 2 + (p2.y - targetPt.y) ** 2;
      if (d1 < d2) right = m2;
      else left = m1;
    }
    const finalS = (((left + right) * 0.5) % total + total) % total;
    return finalS / total;
  }

  const lo0 = Math.max(0, uGuess - halfWindow);
  const hi0 = Math.min(1, uGuess + halfWindow);
  const localSteps = 32;
  let bestU = Math.max(lo0, Math.min(hi0, uGuess));
  let bestDistSq = Infinity;

  for (let i = 0; i <= localSteps; i += 1) {
    const u = lo0 + (hi0 - lo0) * (i / localSteps);
    const pt = evaluateBSpline(controlPoints, u, { knots });
    const d2 = (pt.x - targetPt.x) ** 2 + (pt.y - targetPt.y) ** 2;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestU = u;
    }
  }

  let left = Math.max(lo0, bestU - (hi0 - lo0) / localSteps);
  let right = Math.min(hi0, bestU + (hi0 - lo0) / localSteps);
  for (let iter = 0; iter < 30; iter += 1) {
    const m1 = left + (right - left) / 3;
    const m2 = right - (right - left) / 3;
    const p1 = evaluateBSpline(controlPoints, m1, { knots });
    const p2 = evaluateBSpline(controlPoints, m2, { knots });
    const d1 = (p1.x - targetPt.x) ** 2 + (p1.y - targetPt.y) ** 2;
    const d2 = (p2.x - targetPt.x) ** 2 + (p2.y - targetPt.y) ** 2;
    if (d1 < d2) right = m2;
    else left = m1;
  }
  return (left + right) * 0.5;
}

/**
 * Estima el parámetro u ∈ [0, 1] correspondiente a una fracción de longitud de arco
 * en una B-Spline abierta clamped uniform.
 */
export function mapLengthRatioToBSplineParam(controlPoints, ratio, { closed = false, knots = null, samples = 128 } = {}) {
  const n = controlPoints?.length || 0;
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  if (n < 2 || closed) return r;
  if (r <= EPS) return 0;
  if (r >= 1 - EPS) return 1;

  const steps = Math.max(32, samples);
  const cumLen = new Float64Array(steps + 1);
  let prev = evaluateBSpline(controlPoints, 0, { knots });
  for (let i = 1; i <= steps; i += 1) {
    const u = i / steps;
    const curr = evaluateBSpline(controlPoints, u, { knots });
    cumLen[i] = cumLen[i - 1] + Math.hypot(curr.x - prev.x, curr.y - prev.y);
    prev = curr;
  }

  const totalLen = cumLen[steps];
  if (totalLen <= EPS) return r;
  const targetLen = r * totalLen;

  let low = 0;
  let high = steps;
  while (low < high - 1) {
    const mid = (low + high) >> 1;
    if (cumLen[mid] < targetLen) low = mid;
    else high = mid;
  }

  const segLen = cumLen[high] - cumLen[low];
  const alpha = segLen > EPS ? (targetLen - cumLen[low]) / segLen : 0;
  return (low + alpha) / steps;
}

function sliceOpenBSplineDegree1(controlPoints, uStart, uEnd) {
  const p0 = controlPoints[0];
  const p1 = controlPoints[1];
  return [lerpPt(p0, p1, uStart), lerpPt(p0, p1, uEnd)];
}

function sliceOpenBSplineDegree2(controlPoints, uStart, uEnd) {
  const splitQuad = (pts, t) => {
    const a = lerpPt(pts[0], pts[1], t);
    const b = lerpPt(pts[1], pts[2], t);
    const c = lerpPt(a, b, t);
    return { left: [clonePt(pts[0]), a, c], right: [c, b, clonePt(pts[2])] };
  };
  let work = controlPoints.map(clonePt);
  if (uEnd < 1 - EPS) {
    work = splitQuad(work, uEnd).left;
  }
  if (uStart > EPS) {
    const tLocal = uEnd > EPS ? uStart / uEnd : 0;
    work = splitQuad(work, tLocal).right;
  }
  return work;
}

/**
 * Subdivide exactamente una B-Spline clamped uniform abierta en el intervalo [uStart, uEnd]
 * mediante inserción de nudos de Boehm hasta multiplicidad p = 3, devolviendo
 * { controlPoints, knots } normalizado a [0, 1] sin alterar la forma geométrica.
 */
export function sliceBSpline(controlPoints, uStart, uEnd, { closed = false, knots: customKnots = null } = {}) {
  const n = controlPoints?.length || 0;
  if (n < 2) return null;

  if (closed && n >= 3) {
    // Representación periódica exacta en espacio de parámetros [0, 2n]:
    // se duplica el ciclo para soportar intervalos que cruzan el cierre (uStart > uEnd)
    // y se inserta multiplicidad 3 SOLO en los extremos de corte, preservando continuidad C².
    const p = 3;
    const aRaw = Math.max(0, Math.min(1, Number(uStart) || 0)) * n;
    const bBase = Math.max(0, Math.min(1, Number(uEnd) || 0)) * n;
    const bRaw = uStart > uEnd ? bBase + n : bBase;
    if (bRaw - aRaw <= EPS) return null;

    // Índice base para cubrir completamente [aRaw, bRaw] con p puntos de soporte a cada lado
    const kShift = Math.floor(aRaw);
    const a = aRaw - kShift;
    const b = bRaw - kShift;
    const spanSegs = Math.ceil(b) + 1;
    const numPts = spanSegs + p;

    const workPts = [];
    for (let i = 0; i < numPts; i += 1) {
      const idx = ((kShift - 1 + i) % n + n) % n;
      workPts.push(clonePt(controlPoints[idx]));
    }
    // En una B-Spline uniforme periódica, el tramo i vive en [i, i + 1]
    // desplazado de forma que el dominio de controlPoints[idx] coincida con a y b.
    const workKnots = [];
    for (let i = 0; i < numPts + p + 1; i += 1) {
      workKnots.push(i - p);
    }

    const insertKnot = (u) => {
      const m = workPts.length;
      const k = findKnotSpan(m, p, u, workKnots);
      const nextPts = workPts.slice();
      for (let i = k - 2; i <= k; i += 1) {
        const denom = workKnots[i + p] - workKnots[i];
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

    const ensureMultiplicity = (u) => {
      let mult = 0;
      for (let i = 0; i < workKnots.length; i += 1) {
        if (Math.abs(workKnots[i] - u) <= EPS) mult += 1;
      }
      for (let j = mult; j < p; j += 1) {
        insertKnot(u);
      }
    };

    ensureMultiplicity(a);
    ensureMultiplicity(b);

    const startIdx = Math.max(0, workKnots.findIndex((k) => Math.abs(k - a) <= EPS) - 1);
    let endKnotIdx = -1;
    for (let i = 0; i < workKnots.length; i += 1) {
      if (Math.abs(workKnots[i] - b) <= EPS) endKnotIdx = i;
    }
    const lastEndIdx = Math.max(startIdx + 1, endKnotIdx - p);

    const sub = workPts.slice(startIdx, Math.min(workPts.length, lastEndIdx + 1));
    if (sub.length < 2) return null;

    const rawInterior = workKnots.slice(startIdx + 4, Math.min(workKnots.length, lastEndIdx + 1));
    const span = b - a;
    const subKnots = [0, 0, 0, 0];
    for (const k of rawInterior) {
      if (k > a + EPS && k < b - EPS) {
        subKnots.push((k - a) / span);
      }
    }
    subKnots.push(1, 1, 1, 1);

    return {
      controlPoints: sub,
      knots: subKnots.length === sub.length + 4 ? subKnots : null
    };
  }

  const a = Math.max(0, Math.min(1, Number(uStart) || 0));
  const b = Math.max(0, Math.min(1, Number(uEnd) || 0));
  if (b - a <= EPS) return null;
  if (a <= EPS && b >= 1 - EPS) {
    return {
      controlPoints: controlPoints.map(clonePt),
      knots: Array.isArray(customKnots) ? customKnots.slice() : null
    };
  }

  const p = getEffectiveDegree(n);
  if (p === 1) return { controlPoints: sliceOpenBSplineDegree1(controlPoints, a, b), knots: null };
  if (p === 2) return { controlPoints: sliceOpenBSplineDegree2(controlPoints, a, b), knots: null };

  // Grado 3 (4+ puntos): inserción de nudos de Boehm en a y b hasta multiplicidad 3
  const workPts = controlPoints.map(clonePt);
  const workKnots = Array.isArray(customKnots) && customKnots.length === n + 4
    ? customKnots.slice()
    : buildClampedUniformKnots(n, 3);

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

  const ensureMultiplicity = (u) => {
    if (u <= EPS || u >= 1 - EPS) return;
    let mult = 0;
    for (let i = 0; i < workKnots.length; i += 1) {
      if (Math.abs(workKnots[i] - u) <= EPS) mult += 1;
    }
    for (let j = mult; j < 3; j += 1) {
      insertKnot(u);
    }
  };

  ensureMultiplicity(a);
  ensureMultiplicity(b);

  const startIdx = a <= EPS
    ? 0
    : Math.max(0, workKnots.findIndex((k) => Math.abs(k - a) <= EPS) - 1);
  const lastEndIdx = b >= 1 - EPS
    ? workPts.length - 1
    : (() => {
        let idx = -1;
        for (let i = 0; i < workKnots.length; i += 1) {
          if (Math.abs(workKnots[i] - b) <= EPS) idx = i;
        }
        return Math.max(startIdx + 1, idx - 3);
      })();

  const sub = workPts.slice(Math.max(0, startIdx), Math.min(workPts.length, lastEndIdx + 1));
  if (sub.length < 2) return null;

  // Construir el vector de nudos exacto normalizado a [0, 1] para el sub-tramo
  const rawInterior = workKnots.slice(Math.max(0, startIdx) + 4, Math.min(workKnots.length, lastEndIdx + 1));
  const span = b - a;
  const subKnots = [0, 0, 0, 0];
  for (const k of rawInterior) {
    if (k > a + EPS && k < b - EPS) {
      subKnots.push((k - a) / span);
    }
  }
  subKnots.push(1, 1, 1, 1);

  return {
    controlPoints: sub,
    knots: subKnots.length === sub.length + 4 ? subKnots : null
  };
}

/**
 * Invierte una B-Spline abierta preservando su geometría exacta.
 */
export function reverseBSplineData(controlPoints, knots = null) {
  const n = controlPoints?.length || 0;
  const revCps = (controlPoints || []).map(clonePt).reverse();
  const p = getEffectiveDegree(n);
  if (Array.isArray(knots) && knots.length === n + p + 1) {
    const revKnots = knots.slice().reverse().map((u) => 1 - u);
    return { controlPoints: revCps, knots: revKnots };
  }
  return { controlPoints: revCps, knots: null };
}

/**
 * Une una cadena ordenada de B-Splines cúbicas abiertas en una única B-Spline
 * insertando un nudo interior de multiplicidad 3 en cada unión (0% deformación).
 */
export function joinBSplines(curves = [], { tolerance = 1e-3 } = {}) {
  const valid = (curves || []).filter((c) => Array.isArray(c?.controlPoints) && c.controlPoints.length >= 2);
  if (valid.length === 0) return null;

  const p = BSPLINE_DEGREE;
  const normalizeToCubic = (cps, knots) => {
    const beziers = convertBSplineToCubicBeziers(cps, { closed: false, knots });
    if (beziers.length === 0) return null;
    const n = cps.length;
    const pEff = getEffectiveDegree(n);
    if (pEff === p && Array.isArray(knots) && knots.length === n + p + 1) {
      return { controlPoints: cps.map(clonePt), knots: knots.slice() };
    }
    if (pEff === p) {
      return { controlPoints: cps.map(clonePt), knots: buildClampedUniformKnots(n, p) };
    }
    // Elevar grado 1 o 2 a cúbico exacto
    const outCps = [clonePt(beziers[0].p0)];
    for (const b of beziers) {
      outCps.push(clonePt(b.p1), clonePt(b.p2), clonePt(b.p3));
    }
    return { controlPoints: outCps, knots: buildClampedUniformKnots(outCps.length, p) };
  };

  const first = normalizeToCubic(valid[0].controlPoints, valid[0].knots);
  if (!first) return null;

  let accCps = first.controlPoints;
  let accInterior = first.knots.slice(p + 1, first.knots.length - (p + 1));
  let accSpan = 1;

  for (let i = 1; i < valid.length; i += 1) {
    const next = normalizeToCubic(valid[i].controlPoints, valid[i].knots);
    if (!next) continue;

    const nextSpan = 1;
    const totalSpan = accSpan + nextSpan;
    const scalePrev = accSpan / totalSpan;
    const scaleNext = nextSpan / totalSpan;
    const joinU = accSpan / totalSpan;

    const nextInterior = next.knots.slice(p + 1, next.knots.length - (p + 1));
    const mergedInterior = [
      ...accInterior.map((u) => u * scalePrev),
      joinU, joinU, joinU,
      ...nextInterior.map((u) => joinU + u * scaleNext)
    ];

    accCps = [...accCps, ...next.controlPoints.slice(1)];
    accInterior = mergedInterior;
    accSpan = totalSpan;
  }

  const firstPt = accCps[0];
  const lastPt = accCps[accCps.length - 1];
  const isClosed = accCps.length >= 3 && Math.hypot(firstPt.x - lastPt.x, firstPt.y - lastPt.y) <= tolerance;
  const knots = [0, 0, 0, 0, ...accInterior, 1, 1, 1, 1];

  return {
    controlPoints: accCps,
    knots: knots.length === accCps.length + p + 1 ? knots : null,
    closed: isClosed
  };
}
