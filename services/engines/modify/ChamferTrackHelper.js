/**
 * services/engines/modify/ChamferTrackHelper.js
 * Construcción y preparación de pistas (tracks) y segmentos para ChamferEngine.
 */

import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import { isClosedEntity } from './ConnectEngine.js';

export const CHAMFER_EPS = 1e-4;
export const CHAMFER_FAR_EXTENSION = 1e5;

export function cloneSegments(path) {
  return path.segments.map((s) => ({
    point: s.point.clone(),
    handleIn: s.handleIn.clone(),
    handleOut: s.handleOut.clone()
  }));
}

export function buildResultPathFromMutation(paperInst, item, mutation) {
  if (!mutation || mutation.kind === 'intact') {
    return item.clone({ insert: false });
  }
  if (mutation.kind === 'path' && Array.isArray(mutation.finalSegments)) {
    return new paperInst.Path({
      segments: mutation.finalSegments.map((s) => new paperInst.Segment(s.point.clone(), s.handleIn.clone(), s.handleOut.clone())),
      closed: Boolean(item.closed),
      insert: false
    });
  }
  if (mutation.kind === 'arc' && mutation.finalArcState) {
    const { center, radius, startAngle, endAngle, anticlockwise } = mutation.finalArcState;
    const mid = ArcEntity.computeMidAngle(startAngle, endAngle, anticlockwise);
    const from = ArcEntity._pointOnCircle(center, radius, startAngle, paperInst.Point);
    const through = ArcEntity._pointOnCircle(center, radius, mid, paperInst.Point);
    const to = ArcEntity._pointOnCircle(center, radius, endAngle, paperInst.Point);
    return new paperInst.Path.Arc({ from, through, to, insert: false });
  }
  if (mutation.kind === 'ellipticalArc' && mutation.finalArcState) {
    const { center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = mutation.finalArcState;
    const segs = EllipticalArcEntity.buildEllipticalArcSegments(
      paperInst, center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise
    );
    return new paperInst.Path({ segments: segs, closed: false, insert: false });
  }
  return item.clone({ insert: false });
}

export function extendPathTailBeyondFarEnd(paperInst, resPath, vertexAtStart) {
  const extPath = resPath.clone({ insert: false });
  if (extPath.segments.length < 2) return extPath;

  if (vertexAtStart) {
    const lastIdx = extPath.segments.length - 1;
    const p1 = extPath.segments[lastIdx - 1].point;
    const p2 = extPath.segments[lastIdx].point;
    const rawTan = extPath.getTangentAt(extPath.length) || p2.subtract(p1);
    const tan = rawTan.length > 1e-8 ? rawTan.normalize() : new paperInst.Point(1, 0);
    const farPt = p2.add(tan.multiply(CHAMFER_FAR_EXTENSION));
    extPath.addSegment(new paperInst.Segment(farPt));
  } else {
    const p0 = extPath.segments[0].point;
    const p1 = extPath.segments[1].point;
    const rawTan = extPath.getTangentAt(0) || p1.subtract(p0);
    const tan = rawTan.length > 1e-8 ? rawTan.normalize() : new paperInst.Point(1, 0);
    const farPt = p0.subtract(tan.multiply(CHAMFER_FAR_EXTENSION));
    extPath.insertSegment(0, new paperInst.Segment(farPt));
  }
  return extPath;
}

export function resolveArcLegOrientation(arcData, baseMutation, vertexPt, hitPt) {
  const { centerPt, startAngle, endAngle, anticlockwise } = arcData;
  const acw = Boolean(anticlockwise);
  const posStep = acw ? -1 : 1;
  const sweep = ArcEntity.computeSweep(startAngle, endAngle, acw);
  const vAngle = ArcEntity.normalizeAngle(
    Math.atan2(vertexPt.y - centerPt.y, vertexPt.x - centerPt.x) * (180 / Math.PI)
  );

  const vFromStart = ArcEntity.computeSweep(startAngle, vAngle, acw);

  if (baseMutation?.kind === 'arc' && baseMutation.finalArcState) {
    const fStart = ArcEntity.normalizeAngle(baseMutation.finalArcState.startAngle);
    const fEnd = ArcEntity.normalizeAngle(baseMutation.finalArcState.endAngle);
    const dStart = Math.min(ArcEntity.computeSweep(fStart, vAngle, acw), ArcEntity.computeSweep(vAngle, fStart, acw));
    const dEnd = Math.min(ArcEntity.computeSweep(fEnd, vAngle, acw), ArcEntity.computeSweep(vAngle, fEnd, acw));
    const vertexIsStart = dStart <= dEnd;
    const advanceDir = vertexIsStart ? posStep : -posStep;
    const farAngle = vertexIsStart ? fEnd : fStart;
    const maxSpanDeg = vertexIsStart
      ? ArcEntity.computeSweep(vAngle, farAngle, acw)
      : ArcEntity.computeSweep(farAngle, vAngle, acw);
    return { vAngle, advanceDir, movingTowardEnd: vertexIsStart, maxSpanDeg };
  }
  const hAngle = hitPt
    ? ArcEntity.normalizeAngle(Math.atan2(hitPt.y - centerPt.y, hitPt.x - centerPt.x) * (180 / Math.PI))
    : vAngle;
  const hFromStart = ArcEntity.computeSweep(startAngle, hAngle, acw);
  const movingTowardEnd = vFromStart <= sweep + 1e-3
    ? (hFromStart >= vFromStart)
    : (ArcEntity.computeSweep(vAngle, startAngle, acw) <= ArcEntity.computeSweep(endAngle, vAngle, acw));
  const advanceDir = movingTowardEnd ? posStep : -posStep;
  const farAngle = movingTowardEnd ? endAngle : startAngle;
  const maxSpanDeg = movingTowardEnd
    ? ArcEntity.computeSweep(vAngle, farAngle, acw)
    : ArcEntity.computeSweep(farAngle, vAngle, acw);
  return { vAngle, advanceDir, movingTowardEnd, maxSpanDeg };
}

export function buildLegTrack(paperInst, item, baseMutation, vertexPt, hitPt) {
  if (isClosedEntity(item)) {
    const cloned = item.clone({ insert: false });
    const vLoc = cloned.getNearestLocation(vertexPt);
    const hLoc = cloned.getNearestLocation(hitPt);
    if (!vLoc || !hLoc) {
      cloned.remove();
      return null;
    }
    const len = cloned.length;
    const vOff = vLoc.offset;
    const hOff = hLoc.offset;
    const fwdDist = (hOff - vOff + len) % len;
    const bwdDist = (vOff - hOff + len) % len;
    const goForward = fwdDist <= bwdDist;
    return {
      item,
      isClosed: true,
      baseMutation,
      trackPath: cloned,
      extendedTrackPath: cloned,
      vOffset: vOff,
      goForward,
      availableLength: len * 0.49,
      vertexPt: vertexPt.clone(),
      hitPt: hitPt.clone()
    };
  }

  const resPath = buildResultPathFromMutation(paperInst, item, baseMutation);
  const dStart = resPath.firstSegment.point.getDistance(vertexPt);
  const dEnd = resPath.lastSegment.point.getDistance(vertexPt);
  const vertexAtStart = dStart <= dEnd;
  const availableLength = resPath.length;
  const extendedTrackPath = extendPathTailBeyondFarEnd(paperInst, resPath, vertexAtStart);

  return {
    item,
    isClosed: false,
    baseMutation,
    trackPath: resPath,
    extendedTrackPath,
    vertexAtStart,
    availableLength,
    vertexPt: vertexPt.clone(),
    hitPt: hitPt.clone()
  };
}

export function buildSubPathSegmentsBetweenPoints(paperInst, basePath, ptA, ptB) {
  if (!basePath || !ptA || !ptB || ptA.getDistance(ptB) <= CHAMFER_EPS) return [];
  const locA = basePath.getNearestLocation(ptA);
  const locB = basePath.getNearestLocation(ptB);
  if (!locA || !locB) {
    return [
      { point: ptA.clone(), handleIn: new paperInst.Point(0, 0), handleOut: new paperInst.Point(0, 0) },
      { point: ptB.clone(), handleIn: new paperInst.Point(0, 0), handleOut: new paperInst.Point(0, 0) }
    ];
  }
  const startOff = Math.min(locA.offset, locB.offset);
  const endOff = Math.max(locA.offset, locB.offset);
  if (endOff - startOff <= CHAMFER_EPS) return [];

  const temp = basePath.clone({ insert: false });
  try {
    if (endOff < temp.length - CHAMFER_EPS) {
      const tail = temp.splitAt(temp.getLocationAt(endOff));
      if (tail) tail.remove();
    }
    let slice = temp;
    if (startOff > CHAMFER_EPS) {
      slice = temp.splitAt(temp.getLocationAt(startOff));
      temp.remove();
    }
    if (!slice || slice.segments.length < 2) {
      slice?.remove?.();
      return [];
    }
    const segs = cloneSegments(slice);
    slice.remove();
    return segs;
  } catch (_) {
    temp?.remove?.();
    return [];
  }
}
