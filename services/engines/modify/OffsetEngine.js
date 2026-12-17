/**
 * services/engines/OffsetEngine.js
 * Motor geométrico puro de desfase (Offset) híbrido:
 * - Analítico exacto para primitivas CAD (Line, Circle, Arc, Rectangle, Polyline).
 * - Nativo Paper.js (.offset) para curvas complejas (Bezier, Spline, Ellipse, EllipticalArc y futuras cónicas/B-splines).
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { LineEntity } from '../../../entities/LineEntity.js';
import { CircleEntity } from '../../../entities/CircleEntity.js';
import { ArcEntity } from '../../../entities/ArcEntity.js';
import { RectangleEntity } from '../../../entities/RectangleEntity.js';
import { PolylineEntity } from '../../../entities/PolylineEntity.js';
import { BezierEntity } from '../../../entities/BezierEntity.js';
import { CornerFilletHelper } from '../../../entities/geometry/CornerFilletHelper.js';

const EPSILON = 1e-6;

function resolveEntityType(domainEntity, paperItem) {
  if (domainEntity?.type && domainEntity.type !== 'entity') return domainEntity.type;
  const data = paperItem?.data || {};
  if (data.isPointEntity) return 'point';
  if (data.isImageEntity) return 'image';
  if (data.isCircleEntity) return 'circle';
  if (data.isArcEntity) return 'arc';
  if (data.isEllipseEntity) return 'ellipse';
  if (data.isEllipticalArcEntity) return 'elliptical_arc';
  if (data.isSpline) return 'spline';
  if (data.isBezier) return 'bezier';
  if (!paperItem?.closed && paperItem?.segments?.length === 2 &&
      paperItem.segments[0].handleIn.isZero() && paperItem.segments[0].handleOut.isZero() &&
      paperItem.segments[1].handleIn.isZero() && paperItem.segments[1].handleOut.isZero()) {
    return 'line';
  }
  return 'polyline';
}

export function isOffsetSupportedEntity(entityOrItem) {
  const domain = BaseEntity.fromItem(entityOrItem);
  const item = BaseEntity.toPaperItem(entityOrItem);
  if (!item) return false;
  const type = resolveEntityType(domain, item);
  return type !== 'point' && type !== 'image';
}

function computeSignedArea(pts) {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    area += (p1.x * p2.y - p2.x * p1.y);
  }
  return area * 0.5;
}

function intersectInfiniteLines(PointCtor, p1, d1, p2, d2) {
  const cross = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(cross) < 1e-9) return null;
  const diff = p2.subtract(p1);
  const t = (diff.x * d2.y - diff.y * d2.x) / cross;
  return new PointCtor(p1.x + d1.x * t, p1.y + d1.y * t);
}

function solveLineOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode) {
  const p0 = domainEntity?.start || paperItem.segments[0].point.clone();
  const p1 = domainEntity?.end || paperItem.segments[1].point.clone();
  const chord = p1.subtract(p0);
  const len = chord.length;
  if (len < LineEntity.MIN_LENGTH) return { isValid: false, reason: 'invalidOffset' };

  const dir = chord.divide(len);
  const leftNormal = new paperInst.Point(-dir.y, dir.x);
  const rel = sidePoint ? sidePoint.subtract(p0) : leftNormal;
  const proj = rel.dot(leftNormal);
  const sign = proj >= 0 ? 1 : -1;
  const dist = throughMode ? Math.abs(proj) : distance;
  if (!(dist >= LineEntity.MIN_LENGTH)) return { isValid: false, reason: 'invalidDistance' };

  const offsetVec = leftNormal.multiply(sign * dist);
  const nextStart = p0.add(offsetVec);
  const nextEnd = p1.add(offsetVec);
  const previewSegs = [new paperInst.Segment(nextStart), new paperInst.Segment(nextEnd)];

  return {
    isValid: true,
    distance: dist,
    anchorPoint: p0.add(p1).multiply(0.5),
    targetPoint: nextStart.add(nextEnd).multiply(0.5),
    previewSegments: previewSegs,
    closed: false,
    descriptor: { kind: 'line', start: nextStart, end: nextEnd }
  };
}

function solveCircleOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode) {
  const center = domainEntity?.center || paperItem.data?.centerPt || paperItem.position;
  const radius = domainEntity?.radius ?? paperItem.data?.radius ?? (paperItem.bounds.width * 0.5);
  if (!center || !(radius >= CircleEntity.MIN_RADIUS)) return { isValid: false, reason: 'invalidOffset' };

  const cursorDist = sidePoint ? sidePoint.getDistance(center) : (radius + distance);
  const isOutside = cursorDist >= radius;
  const dist = throughMode ? Math.abs(cursorDist - radius) : distance;
  if (!(dist >= CircleEntity.MIN_RADIUS)) return { isValid: false, reason: 'invalidDistance' };

  const nextRadius = isOutside ? (radius + dist) : (radius - dist);
  if (nextRadius < CircleEntity.MIN_RADIUS) {
    return { isValid: false, reason: 'invalidOffset' };
  }

  const temp = new paperInst.Path.Circle({ center, radius: nextRadius, insert: false });
  const previewSegments = temp.segments.map((s) => s.clone());
  temp.remove();

  const dirVec = sidePoint && sidePoint.getDistance(center) > EPSILON
    ? sidePoint.subtract(center).normalize()
    : new paperInst.Point(1, 0);

  return {
    isValid: true,
    distance: dist,
    anchorPoint: center.add(dirVec.multiply(radius)),
    targetPoint: center.add(dirVec.multiply(nextRadius)),
    previewSegments,
    closed: true,
    descriptor: {
      kind: 'circle',
      center: center.clone(),
      radius: nextRadius,
      rotationAngle: domainEntity?.rotationAngle ?? paperItem.data?.rotationAngle ?? 0
    }
  };
}

function solveArcOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode) {
  const data = paperItem.data || {};
  const center = domainEntity?.center || data.centerPt;
  const radius = domainEntity?.radius ?? data.radius;
  const startAngle = domainEntity?.startAngle ?? data.startAngle ?? 0;
  const endAngle = domainEntity?.endAngle ?? data.endAngle ?? 90;
  const anticlockwise = Boolean(domainEntity?.anticlockwise ?? data.anticlockwise);
  if (!center || !(radius >= ArcEntity.MIN_RADIUS)) return { isValid: false, reason: 'invalidOffset' };

  const cursorDist = sidePoint ? sidePoint.getDistance(center) : (radius + distance);
  const isOutside = cursorDist >= radius;
  const dist = throughMode ? Math.abs(cursorDist - radius) : distance;
  if (!(dist >= ArcEntity.MIN_RADIUS)) return { isValid: false, reason: 'invalidDistance' };

  const nextRadius = isOutside ? (radius + dist) : (radius - dist);
  if (nextRadius < ArcEntity.MIN_RADIUS) {
    return { isValid: false, reason: 'invalidOffset' };
  }

  const midAngle = ArcEntity.computeMidAngle(startAngle, endAngle, anticlockwise);
  const from = ArcEntity._pointOnCircle(center, nextRadius, startAngle, paperInst.Point);
  const through = ArcEntity._pointOnCircle(center, nextRadius, midAngle, paperInst.Point);
  const to = ArcEntity._pointOnCircle(center, nextRadius, endAngle, paperInst.Point);
  const temp = new paperInst.Path.Arc({ from, through, to, insert: false });
  const previewSegments = temp.segments.map((s) => s.clone());
  temp.remove();

  return {
    isValid: true,
    distance: dist,
    anchorPoint: ArcEntity._pointOnCircle(center, radius, midAngle, paperInst.Point),
    targetPoint: through,
    previewSegments,
    closed: false,
    descriptor: {
      kind: 'arc',
      center: center.clone(),
      radius: nextRadius,
      startAngle,
      endAngle,
      anticlockwise
    }
  };
}

function offsetPolygonVertices(paperInst, pts, closed, signedOffset, join = 'miter') {
  const n = pts.length;
  const edgeCount = closed ? n : n - 1;
  if (edgeCount < 1) return null;

  const offsetEdges = [];
  for (let i = 0; i < edgeCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const vec = b.subtract(a);
    const len = vec.length;
    if (len < EPSILON) continue;
    const dir = vec.divide(len);
    const normal = new paperInst.Point(-dir.y, dir.x).multiply(signedOffset);
    offsetEdges.push({ p1: a.add(normal), p2: b.add(normal), dir, origCorner: b });
  }
  if (offsetEdges.length < 1) return null;

  const resultPts = [];
  if (!closed) {
    resultPts.push(offsetEdges[0].p1.clone());
  }

  const cornerCount = closed ? offsetEdges.length : offsetEdges.length - 1;
  for (let i = 0; i < cornerCount; i++) {
    const e1 = offsetEdges[i];
    const e2 = offsetEdges[(i + 1) % offsetEdges.length];
    const inter = intersectInfiniteLines(paperInst.Point, e1.p1, e1.dir, e2.p1, e2.dir);
    if (!inter) {
      resultPts.push(e1.p2.clone());
      continue;
    }
    if (join === 'round' && inter.getDistance(e1.origCorner) > Math.abs(signedOffset) * 1.415) {
      resultPts.push(e1.p2.clone(), e2.p1.clone());
    } else {
      resultPts.push(inter);
    }
  }

  if (!closed) {
    resultPts.push(offsetEdges[offsetEdges.length - 1].p2.clone());
  }

  return resultPts;
}

function solveRectOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode, options, isOrthogonal = true) {
  const corners = domainEntity.corners;
  if (!Array.isArray(corners) || corners.length !== 4) {
    return { isValid: false, reason: 'invalidOffset' };
  }

  const nearestPt = sidePoint ? paperItem.getNearestPoint(sidePoint) : null;
  const dist = throughMode && sidePoint && nearestPt
    ? sidePoint.getDistance(nearestPt)
    : distance;
  if (!(dist >= LineEntity.MIN_LENGTH)) return { isValid: false, reason: 'invalidDistance' };

  const areaSign = computeSignedArea(corners) >= 0 ? 1 : -1;
  const inside = sidePoint ? paperItem.contains(sidePoint) : false;
  const sign = inside ? areaSign : -areaSign;

  const offsetPts = offsetPolygonVertices(paperInst, corners, true, sign * dist, 'miter');
  if (!offsetPts || offsetPts.length !== 4) {
    return { isValid: false, reason: 'invalidOffset' };
  }
  // offsetPolygonVertices devuelve [inter(e0,e1), inter(e1,e2), inter(e2,e3), inter(e3,e0)]
  // que corresponde a [corners[1], corners[2], corners[3], corners[0]].
  // Re-alineamos para que cada vértice coincida con su índice en corners y nextRadii.
  const alignedPts = [offsetPts[3], offsetPts[0], offsetPts[1], offsetPts[2]];

  const origAreaSign = Math.sign(computeSignedArea(corners));
  const nextAreaSign = Math.sign(computeSignedArea(alignedPts));
  if (origAreaSign !== 0 && nextAreaSign !== origAreaSign) {
    return { isValid: false, reason: 'invalidOffset' };
  }

  const origW = corners[0].getDistance(corners[3]);
  const origH = corners[0].getDistance(corners[1]);
  const w = alignedPts[0].getDistance(alignedPts[3]);
  const h = alignedPts[0].getDistance(alignedPts[1]);
  if (w < RectangleEntity.MIN_SIZE || h < RectangleEntity.MIN_SIZE) {
    return { isValid: false, reason: 'invalidOffset' };
  }

  const isOutside = !inside;
  const isRoundJoin = (options.join || 'miter') === 'round';
  let nextRadii;
  let nextLocalWidth = w;
  let nextLocalHeight = h;
  let previewAffineFrame = null;

  if (isOrthogonal) {
    const baseRadii = domainEntity.effectiveCornerRadii || domainEntity.cornerRadii || [0, 0, 0, 0];
    nextRadii = baseRadii.map((r) => {
      if (r > EPSILON) return isOutside ? (r + dist) : Math.max(0, r - dist);
      return (isOutside && isRoundJoin) ? dist : 0;
    });
  } else {
    const origLocalW = Number.isFinite(paperItem?.data?.localWidth) && paperItem.data.localWidth > EPSILON
      ? paperItem.data.localWidth
      : origW;
    const origLocalH = Number.isFinite(paperItem?.data?.localHeight) && paperItem.data.localHeight > EPSILON
      ? paperItem.data.localHeight
      : origH;
    const sx = origW > EPSILON ? (origLocalW / origW) : 1;
    const sy = origH > EPSILON ? (origLocalH / origH) : 1;
    nextLocalWidth = Math.max(RectangleEntity.MIN_SIZE, w * sx);
    nextLocalHeight = Math.max(RectangleEntity.MIN_SIZE, h * sy);
    const localDist = dist * Math.min(sx, sy);

    const baseRadii = domainEntity.cornerRadii || [0, 0, 0, 0];
    nextRadii = baseRadii.map((r) => {
      if (r > EPSILON) return isOutside ? (r + localDist) : Math.max(0, r - localDist);
      return (isOutside && isRoundJoin) ? localDist : 0;
    });
    previewAffineFrame = CornerFilletHelper.resolveQuadLocalFrame(
      alignedPts,
      { width: nextLocalWidth, height: nextLocalHeight },
      paperInst.Point
    );
  }

  const temp = new paperInst.Path({ closed: true, insert: false });
  CornerFilletHelper.rebuildFilletedPaperPath(temp, alignedPts, nextRadii, {
    closed: true,
    paperInst,
    affineFrame: previewAffineFrame
  });
  const previewSegments = temp.segments.map((s) => s.clone());
  temp.remove();

  return {
    isValid: true,
    distance: dist,
    anchorPoint: nearestPt || corners[0],
    targetPoint: sidePoint || alignedPts[0],
    previewSegments,
    closed: true,
    descriptor: {
      kind: 'rectangle',
      points: alignedPts,
      cornerRadii: nextRadii,
      localWidth: isOrthogonal ? undefined : nextLocalWidth,
      localHeight: isOrthogonal ? undefined : nextLocalHeight
    }
  };
}

function solvePolygonOrRectOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode, options) {
  const isOrthogonalRect = domainEntity?.type === 'rectangle' && domainEntity.isOrthogonalRectangle?.();
  const isAffineRect = !isOrthogonalRect && domainEntity?.type === 'rectangle' && domainEntity.isAffineRectangle?.();
  if (isOrthogonalRect || isAffineRect) {
    return solveRectOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode, options, isOrthogonalRect);
  }
  const closed = Boolean(paperItem.closed);
  const rawPts = paperItem.segments.map((s) => s.point.clone());
  if (rawPts.length < 2) return { isValid: false, reason: 'invalidOffset' };

  const nearestPt = sidePoint ? paperItem.getNearestPoint(sidePoint) : null;
  const dist = throughMode && sidePoint && nearestPt
    ? sidePoint.getDistance(nearestPt)
    : distance;
  if (!(dist >= LineEntity.MIN_LENGTH)) return { isValid: false, reason: 'invalidDistance' };

  let sign = 1;
  if (sidePoint) {
    if (closed) {
      const areaSign = computeSignedArea(rawPts) >= 0 ? 1 : -1;
      const inside = paperItem.contains(sidePoint);
      sign = inside ? areaSign : -areaSign;
    } else if (nearestPt) {
      const loc = paperItem.getNearestLocation(sidePoint);
      const tan = loc?.tangent || rawPts[1].subtract(rawPts[0]).normalize();
      const leftNormal = new paperInst.Point(-tan.y, tan.x);
      sign = sidePoint.subtract(nearestPt).dot(leftNormal) >= 0 ? 1 : -1;
    }
  }

  const offsetPts = offsetPolygonVertices(paperInst, rawPts, closed, sign * dist, options.join || 'miter');
  if (!offsetPts || offsetPts.length < (closed ? 3 : 2)) {
    return { isValid: false, reason: 'invalidOffset' };
  }

  if (closed) {
    const origAreaSign = Math.sign(computeSignedArea(rawPts));
    const nextAreaSign = Math.sign(computeSignedArea(offsetPts));
    if (origAreaSign !== 0 && nextAreaSign !== origAreaSign) {
      return { isValid: false, reason: 'invalidOffset' };
    }
  }

  if (isRect && offsetPts.length === 4) {
    const w = offsetPts[0].getDistance(offsetPts[3]);
    const h = offsetPts[0].getDistance(offsetPts[1]);
    if (w < RectangleEntity.MIN_SIZE || h < RectangleEntity.MIN_SIZE) {
      return { isValid: false, reason: 'invalidOffset' };
    }
    const previewSegments = offsetPts.map((pt) => new paperInst.Segment(pt));
    return {
      isValid: true,
      distance: dist,
      anchorPoint: nearestPt || rawPts[0],
      targetPoint: sidePoint || offsetPts[0],
      previewSegments,
      closed: true,
      descriptor: { kind: 'rectangle', points: offsetPts }
    };
  }

  const previewSegments = offsetPts.map((pt) => new paperInst.Segment(pt));
  return {
    isValid: true,
    distance: dist,
    anchorPoint: nearestPt || rawPts[0],
    targetPoint: sidePoint || offsetPts[0],
    previewSegments,
    closed,
    descriptor: { kind: 'polyline', points: offsetPts, closed }
  };
}

function solvePaperCurveOffset(paperInst, paperItem, distance, sidePoint, throughMode, options) {
  if (typeof paperItem.offset !== 'function') {
    return { isValid: false, reason: 'unsupportedEntity' };
  }

  const nearestPt = sidePoint ? paperItem.getNearestPoint(sidePoint) : null;
  const dist = throughMode && sidePoint && nearestPt
    ? sidePoint.getDistance(nearestPt)
    : distance;
  if (!(dist >= LineEntity.MIN_LENGTH)) return { isValid: false, reason: 'invalidDistance' };

  let sign = 1;
  if (sidePoint) {
    const joinOpt = options.join || 'miter';
    if (paperItem.closed) {
      const inside = paperItem.contains(sidePoint);
      const probe = paperItem.offset(Math.min(dist, 0.5), { join: joinOpt, miterLimit: 4, insert: false });
      const probeInside = probe?.firstSegment ? paperItem.contains(probe.firstSegment.point) : false;
      probe?.remove?.();
      sign = inside === probeInside ? 1 : -1;
    } else if (nearestPt) {
      const loc = paperItem.getNearestLocation(sidePoint);
      const tan = loc?.tangent || new paperInst.Point(1, 0);
      const rightNormal = new paperInst.Point(tan.y, -tan.x);
      sign = sidePoint.subtract(nearestPt).dot(rightNormal) >= 0 ? 1 : -1;
    }
  }

  const rawResult = paperItem.offset(sign * dist, {
    join: options.join || 'miter',
    miterLimit: 4,
    insert: false
  });
  if (!rawResult) return { isValid: false, reason: 'invalidOffset' };

  const targetPath = Array.isArray(rawResult.children) && rawResult.children.length > 0
    ? rawResult.children[0]
    : rawResult;
  const segs = targetPath?.segments || [];
  if (segs.length < 2) {
    rawResult.remove?.();
    return { isValid: false, reason: 'invalidOffset' };
  }

  const anchors = segs.map((s) => ({
    point: s.point.clone(),
    handleIn: s.handleIn.clone(),
    handleOut: s.handleOut.clone()
  }));
  const closed = Boolean(targetPath.closed);
  const previewSegments = segs.map((s) => s.clone());
  rawResult.remove?.();

  return {
    isValid: true,
    distance: dist,
    anchorPoint: nearestPt || paperItem.firstSegment.point.clone(),
    targetPoint: sidePoint || anchors[0].point.clone(),
    previewSegments,
    closed,
    descriptor: { kind: 'bezier', anchors, closed }
  };
}

export function computeOffsetGeometry(paperInst, sourceEntityOrItem, distance, options = {}) {
  const domainEntity = BaseEntity.fromItem(sourceEntityOrItem);
  const paperItem = BaseEntity.toPaperItem(sourceEntityOrItem);
  if (!paperInst || !paperItem) return { isValid: false, reason: 'unsupportedEntity' };

  const type = resolveEntityType(domainEntity, paperItem);
  if (type === 'point' || type === 'image') {
    return { isValid: false, reason: 'unsupportedEntity' };
  }

  const sidePoint = options.sidePoint || null;
  const throughMode = Boolean(options.throughMode);

  if (type === 'line') {
    return solveLineOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode);
  }
  if (type === 'circle') {
    return solveCircleOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode);
  }
  if (type === 'arc') {
    return solveArcOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode);
  }
  if (type === 'rectangle' || type === 'polyline') {
    return solvePolygonOrRectOffset(paperInst, domainEntity, paperItem, distance, sidePoint, throughMode, options);
  }
  return solvePaperCurveOffset(paperInst, paperItem, distance, sidePoint, throughMode, options);
}

export function instantiateOffsetEntity(paperInst, sourceEntityOrItem, descriptor, { layerManager, generateNextEntityName }) {
  const sourceItem = BaseEntity.toPaperItem(sourceEntityOrItem);
  const baseOpts = {
    paper: paperInst,
    layerManager,
    layerId: sourceItem?.data?.layerId,
    isDynamic: sourceItem?.data?.isDynamicStroke !== false,
    baseWidth: sourceItem?.data?.baseStrokeWidth ?? 1
  };

  let createdDomain = null;
  let baseLabel = 'Entidad';

  if (descriptor.kind === 'line') {
    createdDomain = LineEntity.create(descriptor.start, descriptor.end, baseOpts);
    baseLabel = 'Línea';
  } else if (descriptor.kind === 'circle') {
    createdDomain = CircleEntity.create(descriptor.center, descriptor.radius, {
      ...baseOpts,
      rotationAngle: descriptor.rotationAngle
    });
    baseLabel = 'Círculo';
  } else if (descriptor.kind === 'arc') {
    createdDomain = ArcEntity.create(
      descriptor.center, descriptor.radius, descriptor.startAngle, descriptor.endAngle,
      { ...baseOpts, anticlockwise: descriptor.anticlockwise }
    );
    baseLabel = 'Arco';
  } else if (descriptor.kind === 'rectangle') {
    createdDomain = RectangleEntity.create(null, null, {
      ...baseOpts,
      points: descriptor.points,
      cornerRadii: descriptor.cornerRadii
    });
    if (createdDomain?.paperItem?.data && Number.isFinite(descriptor.localWidth) && Number.isFinite(descriptor.localHeight)) {
      createdDomain.paperItem.data.localWidth = descriptor.localWidth;
      createdDomain.paperItem.data.localHeight = descriptor.localHeight;
      createdDomain._rebuildGeometry();
    }
    baseLabel = 'Rectángulo';
  } else if (descriptor.kind === 'polyline') {
    createdDomain = PolylineEntity.create(descriptor.points, { ...baseOpts, closed: descriptor.closed });
    baseLabel = 'Polilínea';
  } else if (descriptor.kind === 'bezier') {
    createdDomain = BezierEntity.create(descriptor.anchors, { ...baseOpts, closed: descriptor.closed });
    baseLabel = 'Curva';
  }

  if (!createdDomain?.paperItem) return null;

  const nextName = generateNextEntityName(baseLabel);
  createdDomain.name = nextName;
  const newItem = createdDomain.paperItem;

  if (sourceItem) {
    newItem.data.colorByLayer = sourceItem.data?.colorByLayer !== false;
    newItem.data.opacityByLayer = sourceItem.data?.opacityByLayer !== false;
    newItem.data.widthByLayer = sourceItem.data?.widthByLayer !== false;
    if (sourceItem.data?.origStrokeColor) newItem.data.origStrokeColor = sourceItem.data.origStrokeColor;
    if (sourceItem.data?.origOpacity !== undefined) newItem.data.origOpacity = sourceItem.data.origOpacity;
    if (sourceItem.strokeColor) newItem.strokeColor = sourceItem.strokeColor.clone?.() || sourceItem.strokeColor;
    if (sourceItem.strokeWidth) newItem.strokeWidth = sourceItem.strokeWidth;
    if (sourceItem.dashArray) newItem.dashArray = [...sourceItem.dashArray];
    newItem.opacity = sourceItem.opacity;
  }

  return createdDomain;
}
