/**
 * services/engines/modify/ChamferLegEvaluator.js
 * Evaluadores por tipo de curva (cerrada, arco, arco elíptico, trazado general) para ChamferEngine.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import {
  CHAMFER_EPS as EPS,
  cloneSegments,
  resolveArcLegOrientation,
  buildSubPathSegmentsBetweenPoints
} from './ChamferTrackHelper.js';

function evaluateClosedLeg(leg, dist) {
  const { item, trackPath, vertexPt, availableLength } = leg;
  const len = trackPath.length;
  const valid = dist <= availableLength;
  const clamped = Math.min(dist, len - EPS);
  const targetOff = leg.goForward
    ? (leg.vOffset + clamped) % len
    : (leg.vOffset - clamped + len) % len;
  const loc = trackPath.getLocationAt(targetOff);
  const cutPt = loc ? loc.point.clone() : vertexPt.clone();
  return {
    cutPt,
    distance: dist,
    isValid: valid,
    opKind: 'intact',
    mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item },
    origAnchorPt: null
  };
}

function evaluateArcLeg(paperInst, leg, dist) {
  const { item, vertexPt } = leg;
  const { centerPt, radius, startAngle, endAngle, anticlockwise } = item.data;
  const sweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const acw = Boolean(anticlockwise);
  const { vAngle, advanceDir, movingTowardEnd, maxSpanDeg } = resolveArcLegOrientation(
    item.data, leg.baseMutation, vertexPt, leg.hitPt
  );
  const maxSpanLen = (maxSpanDeg * Math.PI * radius) / 180;
  const exceedsOppositeEnd = dist > maxSpanLen + EPS;
  const isValid = !exceedsOppositeEnd;

  const origStartNorm = ArcEntity.normalizeAngle(startAngle);
  const origEndNorm = ArcEntity.normalizeAngle(endAngle);

  if (exceedsOppositeEnd) {
    const excessDist = Math.min(dist - maxSpanLen, Math.PI * radius);
    const excessDeg = (excessDist / radius) * (180 / Math.PI);
    const farOrigNorm = movingTowardEnd ? origEndNorm : origStartNorm;
    const cutAng = ArcEntity.normalizeAngle(farOrigNorm + advanceDir * excessDeg);
    const cutPt = ArcEntity._pointOnCircle(centerPt, radius, cutAng, paperInst.Point);
    const nextStart = movingTowardEnd ? origStartNorm : cutAng;
    const nextEnd = movingTowardEnd ? cutAng : origEndNorm;
    const rubberStart = movingTowardEnd ? farOrigNorm : cutAng;
    const rubberEnd = movingTowardEnd ? cutAng : farOrigNorm;

    return {
      cutPt,
      distance: dist,
      isValid: false,
      opKind: 'extend',
      mutation: {
        kind: 'arc',
        opKind: 'extend',
        entity: BaseEntity.fromItem(item) || item,
        initialArcState: { center: centerPt.clone(), radius, startAngle, endAngle, anticlockwise: acw },
        finalArcState: { center: centerPt.clone(), radius, startAngle: nextStart, endAngle: nextEnd, anticlockwise: acw },
        rubberArcState: { center: centerPt.clone(), radius, startAngle: rubberStart, endAngle: rubberEnd, anticlockwise: acw }
      }
    };
  }

  const maxArcLen = 2 * Math.PI * radius - EPS;
  const clampedDist = Math.min(dist, maxArcLen);
  const deltaDeg = (clampedDist / radius) * (180 / Math.PI);
  const cutAng = ArcEntity.normalizeAngle(vAngle + advanceDir * deltaDeg);
  const cutPt = ArcEntity._pointOnCircle(centerPt, radius, cutAng, paperInst.Point);
  const cutOff = ArcEntity.computeSweep(startAngle, cutAng, acw);
  const isTrim = cutOff <= sweep + 1e-3;

  const nextStart = movingTowardEnd ? cutAng : origStartNorm;
  const nextEnd = movingTowardEnd ? origEndNorm : cutAng;
  const rubberStart = movingTowardEnd
    ? (isTrim ? origStartNorm : cutAng)
    : (isTrim ? cutAng : origEndNorm);
  const rubberEnd = movingTowardEnd
    ? (isTrim ? cutAng : origStartNorm)
    : (isTrim ? origEndNorm : cutAng);

  return {
    cutPt,
    distance: dist,
    isValid,
    opKind: isTrim ? 'trim' : 'extend',
    mutation: {
      kind: 'arc',
      opKind: isTrim ? 'trim' : 'extend',
      entity: BaseEntity.fromItem(item) || item,
      initialArcState: { center: centerPt.clone(), radius, startAngle, endAngle, anticlockwise: acw },
      finalArcState: { center: centerPt.clone(), radius, startAngle: nextStart, endAngle: nextEnd, anticlockwise: acw },
      rubberArcState: { center: centerPt.clone(), radius, startAngle: rubberStart, endAngle: rubberEnd, anticlockwise: acw }
    }
  };
}

function evaluateEllipticalArcLeg(leg, dist) {
  const { item, extendedTrackPath, vertexPt, availableLength } = leg;
  const { centerPt, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = item.data;
  const sweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const isValid = dist <= availableLength + EPS;
  const clampedDist = Math.min(dist, extendedTrackPath.length - EPS);
  const targetOffset = leg.vertexAtStart ? clampedDist : (extendedTrackPath.length - clampedDist);
  const loc = extendedTrackPath.getLocationAt(Math.max(0, Math.min(extendedTrackPath.length, targetOffset)));
  const cutPt = loc ? loc.point.clone() : vertexPt.clone();

  const cutAng = EllipticalArcEntity.parametricAngleOfPoint(centerPt, radiusX, radiusY, rotationAngle, cutPt);
  const cutOff = EllipticalArcEntity.computeSweep(startAngle, cutAng, anticlockwise);
  const isTrim = cutOff <= sweep + 1e-3;

  const nextStart = leg.vertexAtStart ? cutAng : startAngle;
  const nextEnd = leg.vertexAtStart ? endAngle : cutAng;
  const rubberStart = leg.vertexAtStart ? (isTrim ? startAngle : cutAng) : (isTrim ? cutAng : endAngle);
  const rubberEnd = leg.vertexAtStart ? (isTrim ? cutAng : startAngle) : (isTrim ? endAngle : cutAng);

  return {
    cutPt,
    distance: dist,
    isValid,
    opKind: isTrim ? 'trim' : 'extend',
    mutation: {
      kind: 'ellipticalArc',
      opKind: isTrim ? 'trim' : 'extend',
      entity: BaseEntity.fromItem(item) || item,
      initialArcState: {
        center: centerPt.clone(), radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise: Boolean(anticlockwise)
      },
      finalArcState: {
        center: centerPt.clone(), radiusX, radiusY, rotationAngle, startAngle: nextStart, endAngle: nextEnd, anticlockwise: Boolean(anticlockwise)
      },
      rubberArcState: {
        center: centerPt.clone(), radiusX, radiusY, rotationAngle, startAngle: rubberStart, endAngle: rubberEnd, anticlockwise: Boolean(anticlockwise)
      }
    }
  };
}

function evaluatePathLeg(paperInst, leg, dist) {
  const { item, trackPath, extendedTrackPath, vertexPt, availableLength } = leg;
  const initialSegments = cloneSegments(item);
  const exceedsEntity = dist > availableLength + EPS;
  const isValid = !exceedsEntity;

  const targetOffset = leg.vertexAtStart
    ? Math.min(dist, extendedTrackPath.length - EPS)
    : Math.max(EPS, extendedTrackPath.length - dist);
  const loc = extendedTrackPath.getLocationAt(Math.max(0, Math.min(extendedTrackPath.length, targetOffset)));
  const cutPt = loc ? loc.point.clone() : vertexPt.clone();

  if (exceedsEntity) {
    const farOrigPt = (leg.vertexAtStart ? item.lastSegment.point : item.firstSegment.point).clone();
    const zeroPt = new paperInst.Point(0, 0);
    const finalSegments = cloneSegments(item);
    const isSimpleStraight = finalSegments.length === 2 &&
      finalSegments[0].handleIn.isZero() && finalSegments[0].handleOut.isZero() &&
      finalSegments[1].handleIn.isZero() && finalSegments[1].handleOut.isZero();

    if (leg.vertexAtStart) {
      if (isSimpleStraight) {
        finalSegments[1].point = cutPt.clone();
      } else {
        finalSegments.push({ point: cutPt.clone(), handleIn: zeroPt.clone(), handleOut: zeroPt.clone() });
      }
    } else if (isSimpleStraight) {
      finalSegments[0].point = cutPt.clone();
    } else {
      finalSegments.unshift({ point: cutPt.clone(), handleIn: zeroPt.clone(), handleOut: zeroPt.clone() });
    }

    const rubberSegments = [
      { point: farOrigPt.clone(), handleIn: zeroPt.clone(), handleOut: zeroPt.clone() },
      { point: cutPt.clone(), handleIn: zeroPt.clone(), handleOut: zeroPt.clone() }
    ];

    return {
      cutPt,
      distance: dist,
      isValid: false,
      opKind: 'extend',
      origAnchorPt: farOrigPt,
      mutation: {
        kind: 'path',
        opKind: 'extend',
        entity: BaseEntity.fromItem(item) || item,
        initialSegments,
        finalSegments,
        rubberSegments
      }
    };
  }

  const working = trackPath.clone({ insert: false });
  let kept = working;
  const trackOffset = leg.vertexAtStart ? dist : (trackPath.length - dist);

  if (leg.vertexAtStart && trackOffset > EPS && trackOffset < trackPath.length - EPS) {
    const splitLoc = working.getLocationAt(trackOffset);
    if (splitLoc) {
      kept = working.splitAt(splitLoc);
      working.remove();
    }
  } else if (!leg.vertexAtStart && trackOffset > EPS && trackOffset < trackPath.length - EPS) {
    const splitLoc = working.getLocationAt(trackOffset);
    if (splitLoc) {
      const tail = working.splitAt(splitLoc);
      if (tail) tail.remove();
    }
  }

  if (kept) {
    if (leg.vertexAtStart) {
      kept.firstSegment.point = cutPt.clone();
    } else {
      kept.lastSegment.point = cutPt.clone();
    }
  }

  const finalSegments = kept ? cloneSegments(kept) : initialSegments;
  kept?.remove?.();

  const origNearest = item.getNearestLocation(cutPt);
  const isOnOriginal = origNearest && origNearest.point.getDistance(cutPt) <= 1e-2;
  const opKind = isOnOriginal ? 'trim' : 'extend';

  const vertexSideOrigPt = leg.vertexAtStart ? item.firstSegment.point : item.lastSegment.point;
  const rubberSegments = isOnOriginal
    ? buildSubPathSegmentsBetweenPoints(paperInst, item, vertexSideOrigPt, cutPt)
    : buildSubPathSegmentsBetweenPoints(paperInst, trackPath, vertexSideOrigPt, cutPt);

  return {
    cutPt,
    distance: dist,
    isValid: true,
    opKind,
    origAnchorPt: vertexSideOrigPt.clone(),
    mutation: {
      kind: 'path',
      opKind,
      entity: BaseEntity.fromItem(item) || item,
      initialSegments,
      finalSegments,
      rubberSegments
    }
  };
}

export function evaluateLegAtDistance(paperInst, leg, distance) {
  const { item, isClosed, vertexPt } = leg;
  const dist = Math.max(0, distance);

  if (dist <= EPS) {
    return {
      cutPt: vertexPt.clone(),
      distance: 0,
      isValid: true,
      opKind: leg.baseMutation?.opKind || 'intact',
      mutation: leg.baseMutation,
      origAnchorPt: null
    };
  }

  if (isClosed) return evaluateClosedLeg(leg, dist);
  if (item.data?.isArcEntity) return evaluateArcLeg(paperInst, leg, dist);
  if (item.data?.isEllipticalArcEntity) return evaluateEllipticalArcLeg(leg, dist);
  return evaluatePathLeg(paperInst, leg, dist);
}
