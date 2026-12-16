/**
 * entities/geometry/CornerFilletHelper.js
 * Matemática genérica y reutilizable de redondeo (fillet) de vértices para
 * polígonos abiertos o cerrados (RectangleEntity, PolylineEntity, BezierEntity),
 * con soporte para marcos afines deformados (escalado no uniforme / shear).
 */

const KAPPA = 0.5522847498307936;
const EPS = 1e-6;

export class CornerFilletHelper {
  static normalizeRadii(radii, count = 4) {
    const out = new Array(count).fill(0);
    if (!Array.isArray(radii)) return out;
    for (let i = 0; i < count; i++) {
      const val = Number(radii[i]);
      out[i] = Number.isFinite(val) && val > 0 ? val : 0;
    }
    return out;
  }

  static hasAnyRadius(radii, count = 4) {
    return CornerFilletHelper.normalizeRadii(radii, count).some((r) => r > EPS);
  }

  static isOrthogonalQuad(corners, tolerance = 1e-3) {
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

  static resolveQuadLocalFrame(corners, localDims = null, PointCtor = null) {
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

  /**
   * Calcula los radios efectivos para N vértices (polígono cerrado o abierto),
   * limitando cada radio por la longitud de sus aristas adyacentes y evitando
   * solapamiento de tangentes sobre aristas compartidas.
   */
  static computeEffectiveRadii(vertices, requestedRadii, { closed = true } = {}) {
    const n = Array.isArray(vertices) ? vertices.length : 0;
    if (n < 3) return new Array(n).fill(0);

    const radii = CornerFilletHelper.normalizeRadii(requestedRadii, n);
    if (!closed) {
      radii[0] = 0;
      radii[n - 1] = 0;
    }

    const edgeCount = closed ? n : n - 1;
    const edgeLens = new Array(edgeCount);
    for (let e = 0; e < edgeCount; e++) {
      const pA = vertices[e];
      const pB = vertices[(e + 1) % n];
      edgeLens[e] = Math.hypot(pB.x - pA.x, pB.y - pA.y);
    }

    // Factor geométrico tan(theta / 2) por vértice para convertir radio R en distancia tangente d = R / tan(theta / 2)
    const tanHalf = new Array(n).fill(1);
    const tangentDist = new Array(n).fill(0);

    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) {
        radii[i] = 0;
        continue;
      }
      const prevIdx = (i - 1 + n) % n;
      const nextIdx = (i + 1) % n;
      const v = vertices[i];
      const prev = vertices[prevIdx];
      const next = vertices[nextIdx];

      const ePrevLen = edgeLens[prevIdx];
      const eNextLen = edgeLens[i];
      if (ePrevLen < EPS || eNextLen < EPS || radii[i] <= EPS) {
        radii[i] = 0;
        continue;
      }

      const u1x = (prev.x - v.x) / ePrevLen;
      const u1y = (prev.y - v.y) / ePrevLen;
      const u2x = (next.x - v.x) / eNextLen;
      const u2y = (next.y - v.y) / eNextLen;
      const cosTheta = Math.max(-0.9999, Math.min(0.9999, u1x * u2x + u1y * u2y));
      const theta = Math.acos(cosTheta);
      const tHalf = Math.tan(theta * 0.5);
      if (!Number.isFinite(tHalf) || tHalf < EPS) {
        radii[i] = 0;
        continue;
      }

      tanHalf[i] = tHalf;
      const maxAllowedDist = Math.min(ePrevLen, eNextLen);
      const maxAllowedRadius = maxAllowedDist * tHalf;
      radii[i] = Math.min(radii[i], maxAllowedRadius);
      tangentDist[i] = radii[i] / tHalf;
    }

    // Evita que la suma de distancias tangentes de dos vértices adyacentes exceda la arista compartida
    for (let e = 0; e < edgeCount; e++) {
      const i0 = e;
      const i1 = (e + 1) % n;
      const sumDist = tangentDist[i0] + tangentDist[i1];
      const len = edgeLens[e];
      if (sumDist > len && sumDist > EPS) {
        const scale = len / sumDist;
        tangentDist[i0] *= scale;
        tangentDist[i1] *= scale;
        radii[i0] = tangentDist[i0] * tanHalf[i0];
        radii[i1] = tangentDist[i1] * tanHalf[i1];
      }
    }

    return radii.map((r) => (r > EPS ? r : 0));
  }

  /**
   * Calcula puntos de entrada, salida, paso de arco y bisectriz interior por cada vértice.
   */
  static computeCornerArcData(vertices, requestedRadii, { closed = true, PointCtor = null } = {}) {
    const n = Array.isArray(vertices) ? vertices.length : 0;
    const effective = CornerFilletHelper.computeEffectiveRadii(vertices, requestedRadii, { closed });
    const makePt = (x, y, ref) => {
      const Ctor = PointCtor || ref?.constructor;
      return Ctor ? new Ctor(x, y) : { x, y };
    };

    return vertices.map((v, i) => {
      const isEndCap = !closed && (i === 0 || i === n - 1);
      const prev = vertices[(i - 1 + n) % n];
      const next = vertices[(i + 1) % n];

      if (isEndCap) {
        const pt = makePt(v.x, v.y, v);
        return {
          index: i,
          vertex: pt,
          radius: 0,
          tangentDist: 0,
          entryPt: pt,
          exitPt: pt,
          throughPt: pt,
          bisectorDir: makePt(0, 0, v),
          tangentRatio: KAPPA
        };
      }

      const toPrevX = prev.x - v.x;
      const toPrevY = prev.y - v.y;
      const toNextX = next.x - v.x;
      const toNextY = next.y - v.y;
      const lenPrev = Math.hypot(toPrevX, toPrevY) || 1;
      const lenNext = Math.hypot(toNextX, toNextY) || 1;

      const uPrevX = toPrevX / lenPrev;
      const uPrevY = toPrevY / lenPrev;
      const uNextX = toNextX / lenNext;
      const uNextY = toNextY / lenNext;

      const bisX = uPrevX + uNextX;
      const bisY = uPrevY + uNextY;
      const bisLen = Math.hypot(bisX, bisY) || 1;
      const bisectorDir = makePt(bisX / bisLen, bisY / bisLen, v);

      const cosTheta = Math.max(-0.9999, Math.min(0.9999, uPrevX * uNextX + uPrevY * uNextY));
      const theta = Math.acos(cosTheta);
      const tHalf = Math.tan(theta * 0.5) || 1;
      const r = effective[i] || 0;
      const tDist = r > EPS ? (r / tHalf) : 0;

      // Factor Bezier cúbico exacto para arco circular de apertura (PI - theta): 4/3 * tan((PI - theta)/4)
      const arcSweep = Math.PI - theta;
      const bezierKappa = arcSweep > EPS ? (4 / 3) * Math.tan(arcSweep / 4) : KAPPA;

      if (r <= EPS || tDist <= EPS) {
        const pt = makePt(v.x, v.y, v);
        return {
          index: i,
          vertex: pt,
          radius: 0,
          tangentDist: 0,
          entryPt: pt,
          exitPt: pt,
          throughPt: pt,
          bisectorDir,
          tangentRatio: bezierKappa
        };
      }

      const entryPt = makePt(v.x + uPrevX * tDist, v.y + uPrevY * tDist, v);
      const exitPt = makePt(v.x + uNextX * tDist, v.y + uNextY * tDist, v);

      const sinHalf = Math.sin(theta * 0.5) || 1;
      const centerDist = r / sinHalf;
      const cx = v.x + bisectorDir.x * centerDist;
      const cy = v.y + bisectorDir.y * centerDist;
      const throughPt = makePt(cx - bisectorDir.x * r, cy - bisectorDir.y * r, v);

      return {
        index: i,
        vertex: makePt(v.x, v.y, v),
        radius: r,
        tangentDist: tDist,
        entryPt,
        exitPt,
        throughPt,
        bisectorDir,
        tangentRatio: bezierKappa
      };
    });
  }

  /**
   * Reconstruye un paper.Path a partir de sus vértices y radios de esquina.
   */
  static rebuildFilletedPaperPath(
    paperItem,
    vertices,
    requestedRadii,
    { closed = true, paperInst = null, affineFrame = null } = {}
  ) {
    if (!paperItem || !Array.isArray(vertices) || vertices.length < (closed ? 3 : 2)) return;
    const Ctor = paperInst?.Point || paperItem.position?.constructor || vertices[0]?.constructor;
    const buildVertices = affineFrame ? affineFrame.localCorners : vertices;
    const cornerData = CornerFilletHelper.computeCornerArcData(buildVertices, requestedRadii, {
      closed,
      PointCtor: Ctor
    });
    const hasFillet = cornerData.some((c) => c.radius > EPS);

    paperItem.closed = Boolean(closed);

    if (!hasFillet) {
      paperItem.removeSegments();
      cornerData.forEach((c, idx) => {
        paperItem.add(new Ctor(c.vertex.x, c.vertex.y));
        const seg = paperItem.lastSegment;
        if (seg) seg._cornerIndex = idx;
      });
    } else {
      paperItem.removeSegments();
      cornerData.forEach((c, idx) => {
        if (c.radius <= EPS) {
          paperItem.add(new Ctor(c.vertex.x, c.vertex.y));
          const seg = paperItem.lastSegment;
          if (seg) seg._cornerIndex = idx;
        } else {
          const k = c.tangentRatio ?? KAPPA;
          const handleOut = new Ctor(
            (c.vertex.x - c.entryPt.x) * k,
            (c.vertex.y - c.entryPt.y) * k
          );
          const handleIn = new Ctor(
            (c.vertex.x - c.exitPt.x) * k,
            (c.vertex.y - c.exitPt.y) * k
          );
          paperItem.add(new Ctor(c.entryPt.x, c.entryPt.y));
          const entrySeg = paperItem.lastSegment;
          if (entrySeg) {
            entrySeg.handleOut = handleOut;
            entrySeg._cornerIndex = idx;
          }
          paperItem.add(new Ctor(c.exitPt.x, c.exitPt.y));
          const exitSeg = paperItem.lastSegment;
          if (exitSeg) {
            exitSeg.handleIn = handleIn;
            exitSeg._cornerIndex = idx;
          }
        }
      });
    }

    if (paperItem.firstSegment) paperItem.firstSegment._cornerIndex = 0;

    if (affineFrame && Array.isArray(paperItem.segments)) {
      paperItem.segments.forEach((seg) => {
        seg.point = affineFrame.toWorldPoint(seg.point);
        if (seg.handleIn && !seg.handleIn.isZero()) {
          seg.handleIn = affineFrame.toWorldVector(seg.handleIn);
        }
        if (seg.handleOut && !seg.handleOut.isZero()) {
          seg.handleOut = affineFrame.toWorldVector(seg.handleOut);
        }
      });
    }
  }

  /**
   * Calcula las posiciones de los grips circulares de radio sobre la bisectriz interior.
   */
  static computeCornerRadiusGrips(
    vertices,
    requestedRadii,
    { closed = true, zoom = 1, PointCtor = null, affineFrame = null } = {}
  ) {
    const n = Array.isArray(vertices) ? vertices.length : 0;
    if (n < 3) return [];
    const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;

    const evalVertices = affineFrame ? affineFrame.localCorners : vertices;
    const cornerData = CornerFilletHelper.computeCornerArcData(evalVertices, requestedRadii, {
      closed,
      PointCtor
    });

    let scaleRatio = 1;
    if (affineFrame && vertices.length >= 4) {
      const worldW = Math.hypot(vertices[3].x - vertices[0].x, vertices[3].y - vertices[0].y);
      const worldH = Math.hypot(vertices[1].x - vertices[0].x, vertices[1].y - vertices[0].y);
      scaleRatio = Math.max(1e-6, Math.min(worldW / affineFrame.localW, worldH / affineFrame.localH));
    }

    const minOffsetWorld = (14 / safeZoom) / scaleRatio;
    const grips = [];

    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const c = cornerData[i];
      const prev = evalVertices[(i - 1 + n) % n];
      const next = evalVertices[(i + 1) % n];
      const lenPrev = Math.hypot(prev.x - c.vertex.x, prev.y - c.vertex.y);
      const lenNext = Math.hypot(next.x - c.vertex.x, next.y - c.vertex.y);
      const minSide = Math.min(lenPrev, lenNext);
      if (minSide * scaleRatio * safeZoom < 36) continue;

      const maxOffsetWorld = minSide * 0.45;
      const offset = Math.min(maxOffsetWorld, Math.max(minOffsetWorld, c.radius));
      const rawGripPt = new (PointCtor || c.vertex.constructor)(
        c.vertex.x + c.bisectorDir.x * offset,
        c.vertex.y + c.bisectorDir.y * offset
      );
      const gripPt = affineFrame ? affineFrame.toWorldPoint(rawGripPt) : rawGripPt;
      const worldVertex = affineFrame ? affineFrame.toWorldPoint(c.vertex) : c.vertex;

      grips.push({
        id: `corner_${c.index}`,
        cornerIndex: c.index,
        point: gripPt,
        vertex: worldVertex,
        radius: c.radius,
        bisectorDir: c.bisectorDir,
        cursor: 'pointer'
      });
    }

    return grips;
  }

  /**
   * Proyecta un punto arrastrado sobre la bisectriz interior del vértice i para obtener el nuevo radio.
   */
  static computeRadiusFromDragPoint(
    cornerIndex,
    vertices,
    dragPoint,
    { closed = true, allCorners = false, affineFrame = null } = {}
  ) {
    const n = Array.isArray(vertices) ? vertices.length : 0;
    if (n < 3 || !dragPoint) return 0;

    const evalVertices = affineFrame ? affineFrame.localCorners : vertices;
    const evalDragPt = affineFrame ? affineFrame.toLocalPoint(dragPoint) : dragPoint;

    const i = ((cornerIndex % n) + n) % n;
    if (!closed && (i === 0 || i === n - 1)) return 0;

    const v = evalVertices[i];
    const prev = evalVertices[(i - 1 + n) % n];
    const next = evalVertices[(i + 1) % n];

    const toPrevX = prev.x - v.x;
    const toPrevY = prev.y - v.y;
    const toNextX = next.x - v.x;
    const toNextY = next.y - v.y;
    const lenPrev = Math.hypot(toPrevX, toPrevY);
    const lenNext = Math.hypot(toNextX, toNextY);
    if (lenPrev < EPS || lenNext < EPS) return 0;

    const uPrevX = toPrevX / lenPrev;
    const uPrevY = toPrevY / lenPrev;
    const uNextX = toNextX / lenNext;
    const uNextY = toNextY / lenNext;

    const bisX = uPrevX + uNextX;
    const bisY = uPrevY + uNextY;
    const bisLen = Math.hypot(bisX, bisY);
    if (bisLen < EPS) return 0;

    const dirX = bisX / bisLen;
    const dirY = bisY / bisLen;
    const proj = (evalDragPt.x - v.x) * dirX + (evalDragPt.y - v.y) * dirY;
    if (proj <= 0) return 0;

    const cosTheta = Math.max(-0.9999, Math.min(0.9999, uPrevX * uNextX + uPrevY * uNextY));
    const tHalf = Math.tan(Math.acos(cosTheta) * 0.5) || 1;
    const minSide = Math.min(lenPrev, lenNext);
    const maxPossible = (allCorners ? minSide * 0.5 : minSide) * tHalf;
    return Math.min(maxPossible, proj);
  }
}