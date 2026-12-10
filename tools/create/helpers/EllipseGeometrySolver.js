/**
 * tools/create/helpers/EllipseGeometrySolver.js
 * Resolución matemática pura de parámetros de elipse (center, radiusX, radiusY, rotationAngle)
 * para los 5 modos de creación: centro, vértices, focos, rectángulo y cuadrilátero inscrito.
 */

const MIN_AXIS = 0.002;
const RAD_TO_DEG = 180 / Math.PI;

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function midpoint(a, b) {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function normalizeAngleDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

function solveAxisAndThirdPoint(center, radiusX, rotRad, thirdPt, { directAxis = false } = {}) {
  if (radiusX < MIN_AXIS || !thirdPt) return null;

  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  const relX = thirdPt.x - center.x;
  const relY = thirdPt.y - center.y;
  const localX = relX * cos + relY * sin;
  const localY = -relX * sin + relY * cos;
  const absPerp = Math.abs(localY);

  if (directAxis) {
    if (absPerp < MIN_AXIS) return null;
    const signY = localY >= 0 ? 1 : -1;
    const axisTip = {
      x: center.x - sin * absPerp * signY,
      y: center.y + cos * absPerp * signY
    };
    return {
      center: { x: center.x, y: center.y },
      radiusX,
      radiusY: absPerp,
      rotationAngle: normalizeAngleDeg(rotRad * RAD_TO_DEG),
      guideFrom: center,
      guideTo: axisTip
    };
  }

  const ratioX = Math.abs(localX) / radiusX;
  if (ratioX >= 1 - 1e-6 || absPerp < MIN_AXIS) return null;

  const denom = Math.sqrt(Math.max(0, 1 - ratioX * ratioX));
  if (denom < 1e-6) return null;

  const radiusY = absPerp / denom;
  if (radiusY < MIN_AXIS) return null;

  return {
    center: { x: center.x, y: center.y },
    radiusX,
    radiusY,
    rotationAngle: normalizeAngleDeg(rotRad * RAD_TO_DEG),
    guideFrom: center,
    guideTo: thirdPt
  };
}

export function solveCenterEllipse(center, axisEnd, thirdPt, { directAxis = false } = {}) {
  if (!center || !axisEnd || !thirdPt) return null;
  const dx = axisEnd.x - center.x;
  const dy = axisEnd.y - center.y;
  const radiusX = Math.hypot(dx, dy);
  if (radiusX < MIN_AXIS) return null;

  const rotRad = Math.atan2(dy, dx);
  return solveAxisAndThirdPoint(center, radiusX, rotRad, thirdPt, { directAxis });
}

export function solveVerticesEllipse(v1, v2, thirdPt, { directAxis = false } = {}) {
  if (!v1 || !v2 || !thirdPt) return null;
  const axisLen = dist(v1, v2);
  if (axisLen < MIN_AXIS * 2) return null;

  const c = midpoint(v1, v2);
  const radiusX = axisLen * 0.5;
  const rotRad = Math.atan2(v2.y - v1.y, v2.x - v1.x);
  return solveAxisAndThirdPoint(c, radiusX, rotRad, thirdPt, { directAxis });
}

export function solveFociEllipse(f1, f2, curvePt) {
  if (!f1 || !f2 || !curvePt) return null;
  const focalSpan = dist(f1, f2);
  const cDist = focalSpan * 0.5;
  const sumDist = dist(curvePt, f1) + dist(curvePt, f2);
  const radiusX = sumDist * 0.5;

  if (radiusX <= cDist + MIN_AXIS) return null;
  const radiusY = Math.sqrt(Math.max(0, radiusX * radiusX - cDist * cDist));
  if (radiusY < MIN_AXIS) return null;

  const center = midpoint(f1, f2);
  const rotRad = focalSpan > 1e-9 ? Math.atan2(f2.y - f1.y, f2.x - f1.x) : 0;

  return {
    center,
    radiusX,
    radiusY,
    rotationAngle: normalizeAngleDeg(rotRad * RAD_TO_DEG),
    guideFrom: f1,
    guideTo: curvePt
  };
}

export function solveRectEllipse(p0, p1, { forceCircle = false } = {}) {
  if (!p0 || !p1) return null;
  let rx = Math.abs(p1.x - p0.x) * 0.5;
  let ry = Math.abs(p1.y - p0.y) * 0.5;
  if (forceCircle) {
    const r = Math.max(rx, ry);
    rx = r;
    ry = r;
  }
  if (rx < MIN_AXIS || ry < MIN_AXIS) return null;

  const signX = p1.x >= p0.x ? 1 : -1;
  const signY = p1.y >= p0.y ? 1 : -1;
  const center = forceCircle
    ? { x: p0.x + signX * rx, y: p0.y + signY * ry }
    : midpoint(p0, p1);

  return {
    center,
    radiusX: rx,
    radiusY: ry,
    rotationAngle: 0,
    guideFrom: p0,
    guideTo: { x: p0.x + signX * rx * 2, y: p0.y + signY * ry * 2 }
  };
}

/**
 * Calcula la elipse de Steiner inscrita tangente a los puntos medios de los 4 lados
 * de un cuadrilátero convexo [p0, p1, p2, p3] mediante homografía desde [-1, 1]^2.
 */
export function solveQuadEllipse(p0, p1, p2, p3) {
  if (!p0 || !p1 || !p2 || !p3) return null;

  const pts = [p0, p1, p2, p3];
  let area2 = 0;
  let crossSign = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    area2 += a.x * b.y - b.x * a.y;
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-7) return null;
    const s = Math.sign(z);
    if (crossSign === 0) crossSign = s;
    else if (s !== crossSign) return null;
  }
  if (Math.abs(area2) < 1e-5) return null;

  const dx1 = p1.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dx2 = p3.x - p2.x;
  const dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-9) return null;

  const g = (sx * dy2 - sy * dx2) / denom;
  const h = (dx1 * sy - dy1 * sx) / denom;
  const a = p1.x - p0.x + g * p1.x;
  const b = p3.x - p0.x + h * p3.x;
  const c = p0.x;
  const d = p1.y - p0.y + g * p1.y;
  const e = p3.y - p0.y + h * p3.y;
  const f = p0.y;

  // Mapeo desde [-1, 1]^2: u = (s + 1)/2, v = (t + 1)/2
  const m00 = 0.5 * a;
  const m01 = 0.5 * b;
  const m02 = 0.5 * (a + b) + c;
  const m10 = 0.5 * d;
  const m11 = 0.5 * e;
  const m12 = 0.5 * (d + e) + f;
  const m20 = 0.5 * g;
  const m21 = 0.5 * h;
  const m22 = 0.5 * (g + h) + 1;

  // Polo proyectivo del infinito (centro de la cónica inscrita): M * [m20, m21, -m22]^T
  const wCenter = m20 * m20 + m21 * m21 - m22 * m22;
  if (wCenter >= -1e-7) return null;

  const cx = (m00 * m20 + m01 * m21 - m02 * m22) / wCenter;
  const cy = (m10 * m20 + m11 * m21 - m12 * m22) / wCenter;

  // Matriz de covarianza de semiejes respecto al centro en coordenadas afines
  const u0 = m00 - cx * m20;
  const u1 = m01 - cx * m21;
  const u2 = m02 - cx * m22;
  const v0 = m10 - cy * m20;
  const v1 = m11 - cy * m21;
  const v2 = m12 - cy * m22;

  const scale = -1 / wCenter;
  const sxx = scale * (u0 * u0 + u1 * u1 - u2 * u2);
  const syy = scale * (v0 * v0 + v1 * v1 - v2 * v2);
  const sxy = scale * (u0 * v0 + u1 * v1 - u2 * v2);

  const trace = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, trace * trace * 0.25 - det));
  const lambda1 = trace * 0.5 + disc;
  const lambda2 = trace * 0.5 - disc;

  if (lambda1 <= MIN_AXIS * MIN_AXIS || lambda2 <= MIN_AXIS * MIN_AXIS) return null;

  const radiusX = Math.sqrt(lambda1);
  const radiusY = Math.sqrt(lambda2);
  const rotRad = 0.5 * Math.atan2(2 * sxy, sxx - syy);

  return {
    center: { x: cx, y: cy },
    radiusX,
    radiusY,
    rotationAngle: normalizeAngleDeg(rotRad * RAD_TO_DEG),
    guideFrom: null,
    guideTo: null
  };
}
