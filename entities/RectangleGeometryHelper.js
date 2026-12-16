/**
 * entities/RectangleGeometryHelper.js
 * Matemática paramétrica pura para rectángulos con esquinas redondeadas mediante arcos circulares reales.
 */

const EPS = 1e-6;

export class RectangleGeometryHelper {
  static normalizeCorners(corners, PointCtor = null) {
    if (!Array.isArray(corners) || corners.length < 4) return [];
    const Ctor = PointCtor || corners[0]?.constructor;
    return corners.slice(0, 4).map((pt) => (Ctor ? new Ctor(pt.x, pt.y) : { x: pt.x, y: pt.y }));
  }

  static normalizeRadii(radii) {
    if (!Array.isArray(radii)) return [0, 0, 0, 0];
    return [0, 1, 2, 3].map((i) => {
      const val = Number(radii[i]);
      return Number.isFinite(val) && val > 0 ? val : 0;
    });
  }

  static hasAnyRadius(radii) {
    return Array.isArray(radii) && radii.some((r) => Number.isFinite(r) && r > EPS);
  }

  static computeEffectiveRadii(corners, requestedRadii) {
    const radii = RectangleGeometryHelper.normalizeRadii(requestedRadii);
    if (!Array.isArray(corners) || corners.length < 4 || !RectangleGeometryHelper.hasAnyRadius(radii)) {
      return [0, 0, 0, 0];
    }

    const sideLengths = [0, 1, 2, 3].map((i) => {
      const pA = corners[i];
      const pB = corners[(i + 1) % 4];
      return Math.hypot(pB.x - pA.x, pB.y - pA.y);
    });

    const eff = [...radii];
    // 1. Limitar cada esquina al largo de sus dos aristas adyacentes
    for (let i = 0; i < 4; i++) {
      const prevEdge = sideLengths[(i + 3) % 4];
      const nextEdge = sideLengths[i];
      const maxCorner = Math.max(0, Math.min(prevEdge, nextEdge));
      if (eff[i] > maxCorner) eff[i] = maxCorner;
    }

    // 2. Escalar proporcionalmente pares adyacentes cuya suma supere la arista compartida
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const edgeLen = sideLengths[i];
      const sum = eff[i] + eff[j];
      if (sum > edgeLen && sum > EPS) {
        const scale = edgeLen / sum;
        eff[i] *= scale;
        eff[j] *= scale;
      }
    }

    return eff.map((r) => (r > EPS ? r : 0));
  }

  static computeCornerArcData(corners, requestedRadii, PointCtor = null) {
    const effRadii = RectangleGeometryHelper.computeEffectiveRadii(corners, requestedRadii);
    const Ctor = PointCtor || corners[0]?.constructor;
    const makePt = (x, y) => (Ctor ? new Ctor(x, y) : { x, y });

    return [0, 1, 2, 3].map((i) => {
      const v = corners[i];
      const prev = corners[(i + 3) % 4];
      const next = corners[(i + 1) % 4];
      const r = effRadii[i];

      const toPrevX = prev.x - v.x;
      const toPrevY = prev.y - v.y;
      const toNextX = next.x - v.x;
      const toNextY = next.y - v.y;
      const lenPrev = Math.hypot(toPrevX, toPrevY);
      const lenNext = Math.hypot(toNextX, toNextY);

      if (lenPrev < EPS || lenNext < EPS) {
        return {
          index: i,
          vertex: makePt(v.x, v.y),
          radius: 0,
          entryPt: makePt(v.x, v.y),
          exitPt: makePt(v.x, v.y),
          throughPt: makePt(v.x, v.y),
          bisectorDir: makePt(0, 0)
        };
      }

      const uPrevX = toPrevX / lenPrev;
      const uPrevY = toPrevY / lenPrev;
      const uNextX = toNextX / lenNext;
      const uNextY = toNextY / lenNext;

      const bisX = uPrevX + uNextX;
      const bisY = uPrevY + uNextY;
      const bisLen = Math.hypot(bisX, bisY);
      const dirX = bisLen > EPS ? bisX / bisLen : 0;
      const dirY = bisLen > EPS ? bisY / bisLen : 0;

      if (r <= EPS) {
        return {
          index: i,
          vertex: makePt(v.x, v.y),
          radius: 0,
          entryPt: makePt(v.x, v.y),
          exitPt: makePt(v.x, v.y),
          throughPt: makePt(v.x, v.y),
          bisectorDir: makePt(dirX, dirY)
        };
      }

      const entryPt = makePt(v.x + uPrevX * r, v.y + uPrevY * r);
      const exitPt = makePt(v.x + uNextX * r, v.y + uNextY * r);
      // Punto medio del arco circular de 90°: distancia desde el vértice = R * (sqrt(2) - 1)
      const midDist = r * (Math.SQRT2 - 1);
      const throughPt = makePt(v.x + dirX * midDist, v.y + dirY * midDist);

      return {
        index: i,
        vertex: makePt(v.x, v.y),
        radius: r,
        entryPt,
        exitPt,
        throughPt,
        bisectorDir: makePt(dirX, dirY)
      };
    });
  }

  static isOrthogonalCorners(corners, tolerance = 1e-3) {
    if (!Array.isArray(corners) || corners.length < 4) return false;
    const [p0, p1, p2, p3] = corners;
    const e01x = p1.x - p0.x;
    const e01y = p1.y - p0.y;
    const e12x = p2.x - p1.x;
    const e12y = p2.y - p1.y;
    const e23x = p3.x - p2.x;
    const e23y = p3.y - p2.y;
    const e30x = p0.x - p3.x;
    const e30y = p0.y - p3.y;

    const l01 = Math.hypot(e01x, e01y);
    const l12 = Math.hypot(e12x, e12y);
    const l23 = Math.hypot(e23x, e23y);
    const l30 = Math.hypot(e30x, e30y);
    if (l01 < EPS || l12 < EPS) return false;
    if (Math.abs(l01 - l23) > tolerance || Math.abs(l12 - l30) > tolerance) return false;

    const dot0 = Math.abs(e01x * e12x + e01y * e12y) / (l01 * l12);
    const dot1 = Math.abs(e12x * e23x + e12y * e23y) / (l12 * l23);
    return dot0 <= tolerance && dot1 <= tolerance;
  }

  static resolveLocalFrame(corners, localDims = null, PointCtor = null) {
    if (!Array.isArray(corners) || corners.length < 4) return null;
    const [p0, p1, p2, p3] = corners;
    const ux = p3.x - p0.x;
    const uy = p3.y - p0.y;
    const vx = p1.x - p0.x;
    const vy = p1.y - p0.y;
    const det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-9) return null;

    const worldW = Math.hypot(ux, uy);
    const worldH = Math.hypot(vx, vy);
    const localW = Number.isFinite(localDims?.width) && localDims.width > EPS ? localDims.width : worldW;
    const localH = Number.isFinite(localDims?.height) && localDims.height > EPS ? localDims.height : worldH;
    if (localW < EPS || localH < EPS) return null;

    const Ctor = PointCtor || p0.constructor;
    const makePt = (x, y) => (Ctor ? new Ctor(x, y) : { x, y });
    const localCorners = [
      makePt(0, 0),
      makePt(0, localH),
      makePt(localW, localH),
      makePt(localW, 0)
    ];

    const ax = ux / localW;
    const ay = uy / localW;
    const bx = vx / localH;
    const by = vy / localH;

    const toWorldPoint = (lpt) => makePt(
      p0.x + ax * lpt.x + bx * lpt.y,
      p0.y + ay * lpt.x + by * lpt.y
    );

    const toWorldVector = (lvec) => makePt(
      ax * lvec.x + bx * lvec.y,
      ay * lvec.x + by * lvec.y
    );

    const toLocalPoint = (wpt) => {
      const dx = wpt.x - p0.x;
      const dy = wpt.y - p0.y;
      const s = (dx * vy - dy * vx) / det;
      const t = (ux * dy - uy * dx) / det;
      return makePt(s * localW, t * localH);
    };

    return {
      localW,
      localH,
      localCorners,
      toWorldPoint,
      toWorldVector,
      toLocalPoint,
      p2Error: Math.hypot((p0.x + ux + vx) - p2.x, (p0.y + uy + vy) - p2.y)
    };
  }

  static rebuildPaperPath(paperItem, corners, requestedRadii, paperInst = null, localDims = null) {
    if (!paperItem || !Array.isArray(corners) || corners.length < 4) return;
    const Ctor = paperInst?.Point || paperItem.position?.constructor || corners[0]?.constructor;
    const isOrtho = RectangleGeometryHelper.isOrthogonalCorners(corners);
    const affine = !isOrtho ? RectangleGeometryHelper.resolveLocalFrame(corners, localDims, Ctor) : null;
    const buildCorners = affine ? affine.localCorners : corners;
    const cornerData = RectangleGeometryHelper.computeCornerArcData(buildCorners, requestedRadii, Ctor);
    const hasFillet = cornerData.some((c) => c.radius > EPS);

    if (!hasFillet) {
      const segs = paperItem.segments;
      if (Array.isArray(segs) && segs.length === 4) {
        for (let i = 0; i < 4; i++) {
          segs[i].point = new Ctor(corners[i].x, corners[i].y);
          if (segs[i].handleIn) segs[i].handleIn.set(0, 0);
          if (segs[i].handleOut) segs[i].handleOut.set(0, 0);
          segs[i]._rectCornerIndex = i;
          segs[i]._changed?.();
        }
        paperItem.closed = true;
        return;
      }
    }

    paperItem.removeSegments();
    paperItem.moveTo(cornerData[0].entryPt);
    if (paperItem.lastSegment) paperItem.lastSegment._rectCornerIndex = 0;
    for (let i = 0; i < 4; i++) {
      const c = cornerData[i];
      const next = cornerData[(i + 1) % 4];
      if (c.radius > EPS) {
        paperItem.arcTo(c.throughPt, c.exitPt);
        if (paperItem.lastSegment) paperItem.lastSegment._rectCornerIndex = i;
      }
      if (next.entryPt.getDistance(c.exitPt) > EPS) {
        paperItem.lineTo(next.entryPt);
        if (paperItem.lastSegment) paperItem.lastSegment._rectCornerIndex = (i + 1) % 4;
      }
    }
    paperItem.closePath();
    if (paperItem.firstSegment) paperItem.firstSegment._rectCornerIndex = 0;

    if (affine && Array.isArray(paperItem.segments)) {
      paperItem.segments.forEach((seg) => {
        seg.point = affine.toWorldPoint(seg.point);
        if (seg.handleIn && !seg.handleIn.isZero()) {
          seg.handleIn = affine.toWorldVector(seg.handleIn);
        }
        if (seg.handleOut && !seg.handleOut.isZero()) {
          seg.handleOut = affine.toWorldVector(seg.handleOut);
        }
      });
    }
  }

  static computeCornerGripPositions(corners, requestedRadii, zoom = 1, PointCtor = null, localDims = null) {
    if (!Array.isArray(corners) || corners.length < 4) return [];
    const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    const w = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
    const h = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
    const minPxSide = Math.min(w, h) * safeZoom;
    if (minPxSide < 36) return [];

    const isOrtho = RectangleGeometryHelper.isOrthogonalCorners(corners);
    const affine = !isOrtho ? RectangleGeometryHelper.resolveLocalFrame(corners, localDims, PointCtor) : null;
    const evalCorners = affine ? affine.localCorners : corners;
    const evalW = affine ? affine.localW : w;
    const evalH = affine ? affine.localH : h;
    const scaleRatio = affine ? Math.max(1e-6, Math.min(w / evalW, h / evalH)) : 1;

    const cornerData = RectangleGeometryHelper.computeCornerArcData(evalCorners, requestedRadii, PointCtor);
    const minOffsetWorld = (14 / safeZoom) / scaleRatio;
    const maxOffsetWorld = Math.min(evalW, evalH) * 0.45;

    return cornerData.map((c) => {
      const offset = Math.min(maxOffsetWorld, Math.max(minOffsetWorld, c.radius));
      const rawGripPt = new (PointCtor || c.vertex.constructor)(
        c.vertex.x + c.bisectorDir.x * offset,
        c.vertex.y + c.bisectorDir.y * offset
      );
      const gripPt = affine ? affine.toWorldPoint(rawGripPt) : rawGripPt;
      const worldVertex = affine ? affine.toWorldPoint(c.vertex) : c.vertex;
      return {
        id: `corner_${c.index}`,
        cornerIndex: c.index,
        point: gripPt,
        vertex: worldVertex,
        radius: c.radius,
        bisectorDir: c.bisectorDir,
        cursor: 'pointer'
      };
    });
  }

  static computeRadiusFromDragPoint(cornerIndex, corners, dragPoint, { allCorners = false, localDims = null } = {}) {
    if (!Array.isArray(corners) || corners.length < 4 || !dragPoint) return 0;
    const isOrtho = RectangleGeometryHelper.isOrthogonalCorners(corners);
    const affine = !isOrtho ? RectangleGeometryHelper.resolveLocalFrame(corners, localDims) : null;
    const evalCorners = affine ? affine.localCorners : corners;
    const evalDragPt = affine ? affine.toLocalPoint(dragPoint) : dragPoint;

    const i = ((cornerIndex % 4) + 4) % 4;
    const v = evalCorners[i];
    const prev = evalCorners[(i + 3) % 4];
    const next = evalCorners[(i + 1) % 4];

    const toPrevX = prev.x - v.x;
    const toPrevY = prev.y - v.y;
    const toNextX = next.x - v.x;
    const toNextY = next.y - v.y;
    const lenPrev = Math.hypot(toPrevX, toPrevY);
    const lenNext = Math.hypot(toNextX, toNextY);
    if (lenPrev < EPS || lenNext < EPS) return 0;

    const bisX = toPrevX / lenPrev + toNextX / lenNext;
    const bisY = toPrevY / lenPrev + toNextY / lenNext;
    const bisLen = Math.hypot(bisX, bisY);
    if (bisLen < EPS) return 0;

    const dirX = bisX / bisLen;
    const dirY = bisY / bisLen;
    const proj = (evalDragPt.x - v.x) * dirX + (evalDragPt.y - v.y) * dirY;
    if (proj <= 0) return 0;
    const minSide = Math.min(lenPrev, lenNext);
    const maxPossible = allCorners ? minSide * 0.5 : minSide;
    return Math.min(proj, maxPossible);
  }
}
