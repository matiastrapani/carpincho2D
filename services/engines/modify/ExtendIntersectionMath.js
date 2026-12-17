/**
 * services/engines/modify/ExtendIntersectionMath.js
 * Proyección virtual e intersecciones de entidades objetivo para ExtendTool.
 */

import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import { intersectCircleCircle, intersectCircleWithPath } from './CircleIntersectionMath.js';
import { extractAnalyticPrimitives, isPointOnAnalyticArc } from '../osnap/AnalyticPrimitives.js';
import {
  intersectEllipseEllipse,
  intersectEllipseWithPath
} from './EllipseIntersectionMath.js';
import {
  computeExtendInfo,
  computeBezierExtensionSegment,
  solveBezierFactorForArcLength,
  applyBezierExtension
} from './ExtendBezierMath.js';
import {
  computeArcExtendInfo,
  buildArcExtensionState,
  buildArcExtensionPreviewGeometry,
  computeEllipticalArcExtendInfo,
  buildEllipticalArcExtensionState,
  buildEllipticalArcExtensionPreviewGeometry,
  measureEllipticalArcSweepLength
} from './ExtendArcMath.js';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function isClosedTargetEntity(item) {
  if (!item) return false;
  return Boolean(
    item.closed ||
    item.data?.isCircleEntity ||
    item.data?.isEllipseEntity ||
    item.data?.isRectangleEntity
  );
}

function buildProjectedTargetProbe(paperInst, targetItem) {
  if (isClosedTargetEntity(targetItem)) {
    return targetItem.clone({ insert: false });
  }

  if (targetItem.data?.isArcEntity) {
    const { centerPt, radius } = targetItem.data;
    const probe = new paperInst.Path.Circle({ center: centerPt, radius, insert: false });
    probe.data = { isCircleEntity: true, centerPt: centerPt.clone(), radius };
    return probe;
  }

  if (targetItem.data?.isEllipticalArcEntity) {
    const { centerPt, radiusX, radiusY, rotationAngle = 0 } = targetItem.data;
    const probe = new paperInst.Path.Ellipse({
      center: centerPt,
      radius: [radiusX, radiusY],
      insert: false
    });
    if (rotationAngle) probe.rotate(rotationAngle, centerPt);
    probe.data = { isEllipseEntity: true, centerPt: centerPt.clone(), radiusX, radiusY, rotationAngle };
    return probe;
  }

  const probe = targetItem.clone({ insert: false });
  const targetSpan = 1e6;

  const extendTargetEnd = (isStartSide) => {
    const refPt = isStartSide ? probe.firstSegment?.point : probe.lastSegment?.point;
    const endInfo = refPt ? computeExtendInfo(paperInst, probe, refPt, { forceIsStart: isStartSide }) : null;
    if (!endInfo) return;

    if (!endInfo.isBezier) {
      const basePt = isStartSide ? endInfo.startPt : endInfo.endPt;
      const farPt = basePt.add(endInfo.dirVector.multiply(targetSpan));
      if (isStartSide) probe.firstSegment.point = farPt;
      else probe.lastSegment.point = farPt;
      return;
    }

    if (endInfo.isSingular) {
      const basePt = isStartSide ? endInfo.startPt : endInfo.endPt;
      const farPt = basePt.add(endInfo.straightDir.multiply(targetSpan));
      if (isStartSide) probe.insertSegment(0, new paperInst.Segment(farPt));
      else probe.addSegment(new paperInst.Segment(farPt));
      return;
    }

    const k = solveBezierFactorForArcLength(paperInst, endInfo.initialControls, isStartSide, 5000);
    applyBezierExtension(paperInst, probe, isStartSide, k, endInfo.initialControls);
  };

  extendTargetEnd(true);
  extendTargetEnd(false);
  return probe;
}

function resolveVirtualProjectionAnchor(paperInst, targetItem, hitPt, cursorPt = null, mode = 'smooth') {
  if (!targetItem || !hitPt || isClosedTargetEntity(targetItem)) {
    return { isVirtual: false, anchorPt: null, segments: null };
  }

  if (targetItem.data?.isArcEntity) {
    const { centerPt, radius, startAngle = 0, endAngle = 90, anticlockwise = false } = targetItem.data;
    if (centerPt) {
      const hitAngle = ArcEntity.normalizeAngle(Math.atan2(hitPt.y - centerPt.y, hitPt.x - centerPt.x) * RAD_TO_DEG);
      const sweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
      const offset = ArcEntity.computeSweep(startAngle, hitAngle, anticlockwise);
      if (offset <= sweep + 0.05 || offset >= 360 - 0.05) {
        return { isVirtual: false, anchorPt: null, segments: null };
      }
      const refPt = cursorPt || hitPt;
      const refAngle = ArcEntity.normalizeAngle(Math.atan2(refPt.y - centerPt.y, refPt.x - centerPt.x) * RAD_TO_DEG);
      const refOffset = ArcEntity.computeSweep(startAngle, refAngle, anticlockwise);
      const isStartSide = refOffset <= sweep + 0.05
        ? (refOffset <= sweep * 0.5)
        : (ArcEntity.computeSweep(refAngle, startAngle, anticlockwise) < ArcEntity.computeSweep(endAngle, refAngle, anticlockwise));
      const distFromEnd = ArcEntity.computeSweep(endAngle, hitAngle, anticlockwise);
      const distFromStart = ArcEntity.computeSweep(hitAngle, startAngle, anticlockwise);
      const deltaDeg = isStartSide ? distFromStart : distFromEnd;
      const arcInfo = computeArcExtendInfo(paperInst, targetItem, hitPt, { forceIsStart: isStartSide });
      if (arcInfo) {
        const nextState = buildArcExtensionState(arcInfo.initialArcState, isStartSide, deltaDeg);
        const { anchorPt, segments } = buildArcExtensionPreviewGeometry(paperInst, arcInfo, nextState);
        return { isVirtual: true, anchorPt, segments };
      }
    }
  } else if (targetItem.data?.isEllipticalArcEntity) {
    const { centerPt, radiusX, radiusY, rotationAngle = 0, startAngle = 0, endAngle = 90, anticlockwise = false } = targetItem.data;
    if (centerPt && radiusX > 0 && radiusY > 0) {
      const hitAngle = EllipticalArcEntity.parametricAngleOfPoint(centerPt, radiusX, radiusY, rotationAngle, hitPt);
      const sweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
      const offset = EllipticalArcEntity.computeSweep(startAngle, hitAngle, anticlockwise);
      if (offset <= sweep + 0.05 || offset >= 360 - 0.05) {
        return { isVirtual: false, anchorPt: null, segments: null };
      }
      const refPt = cursorPt || hitPt;
      const refAngle = EllipticalArcEntity.parametricAngleOfPoint(centerPt, radiusX, radiusY, rotationAngle, refPt);
      const refOffset = EllipticalArcEntity.computeSweep(startAngle, refAngle, anticlockwise);
      const isStartSide = refOffset <= sweep + 0.05
        ? (refOffset <= sweep * 0.5)
        : (EllipticalArcEntity.computeSweep(refAngle, startAngle, anticlockwise) < EllipticalArcEntity.computeSweep(endAngle, refAngle, anticlockwise));
      const distFromEnd = EllipticalArcEntity.computeSweep(endAngle, hitAngle, anticlockwise);
      const distFromStart = EllipticalArcEntity.computeSweep(hitAngle, startAngle, anticlockwise);
      const deltaDeg = isStartSide ? distFromStart : distFromEnd;
      const ellInfo = computeEllipticalArcExtendInfo(paperInst, targetItem, hitPt, { forceIsStart: isStartSide });
      if (ellInfo) {
        const nextState = buildEllipticalArcExtensionState(ellInfo.initialArcState, isStartSide, deltaDeg);
        const { anchorPt, segments } = buildEllipticalArcExtensionPreviewGeometry(paperInst, ellInfo, nextState);
        return { isVirtual: true, anchorPt, segments };
      }
    }
  }

  const boundsSpan = targetItem.bounds ? Math.max(targetItem.bounds.width, targetItem.bounds.height) : 0;
  const distTol = Math.max(0.15, boundsSpan * 1e-3);
  const nearestLoc = targetItem.getNearestLocation(hitPt);
  if (nearestLoc?.point && nearestLoc.point.getDistance(hitPt) <= distTol) {
    return { isVirtual: false, anchorPt: null, segments: null };
  }

  const startPt = targetItem.firstSegment?.point;
  const endPt = targetItem.lastSegment?.point;
  if (!startPt && !endPt) return { isVirtual: false, anchorPt: null, segments: null };

  const refLoc = cursorPt ? targetItem.getNearestLocation(cursorPt) : nearestLoc;
  const isStartSide = !endPt || (startPt && (
    refLoc && targetItem.length > 0 ? refLoc.offset <= targetItem.length * 0.5 : startPt.getDistance(cursorPt || hitPt) <= endPt.getDistance(cursorPt || hitPt)
  ));
  const anchorPt = (isStartSide ? startPt : endPt).clone();
  const endInfo = computeExtendInfo(paperInst, targetItem, anchorPt, { forceIsStart: isStartSide });

  if (endInfo?.isBezier && mode === 'smooth' && !endInfo.isSingular) {
    const reach = Math.max(anchorPt.getDistance(hitPt) * 2.5, 200);
    const maxK = 1 + (reach / (endInfo.tangentSpeed || 1));
    const probeSeg = computeBezierExtensionSegment(endInfo.initialControls, isStartSide, maxK);
    const tempCurve = new paperInst.Path({
      segments: [
        new paperInst.Segment(new paperInst.Point(probeSeg.startPt.x, probeSeg.startPt.y), null, new paperInst.Point(probeSeg.handleOut.x, probeSeg.handleOut.y)),
        new paperInst.Segment(new paperInst.Point(probeSeg.endPt.x, probeSeg.endPt.y), new paperInst.Point(probeSeg.handleIn.x, probeSeg.handleIn.y), null)
      ],
      closed: false,
      insert: false
    });
    try {
      const loc = tempCurve.getNearestLocation(hitPt);
      const arcDist = loc ? loc.offset : anchorPt.getDistance(hitPt);
      const exactK = solveBezierFactorForArcLength(paperInst, endInfo.initialControls, isStartSide, arcDist);
      const bezSeg = computeBezierExtensionSegment(endInfo.initialControls, isStartSide, exactK);
      const segments = [
        new paperInst.Segment(new paperInst.Point(bezSeg.startPt.x, bezSeg.startPt.y), null, new paperInst.Point(bezSeg.handleOut.x, bezSeg.handleOut.y)),
        new paperInst.Segment(new paperInst.Point(hitPt.x, hitPt.y), new paperInst.Point(bezSeg.handleIn.x, bezSeg.handleIn.y), null)
      ];
      return { isVirtual: true, anchorPt, segments };
    } finally {
      tempCurve.remove();
    }
  }

  const lineSegments = [
    new paperInst.Segment(anchorPt.clone()),
    new paperInst.Segment(hitPt.clone())
  ];
  return { isVirtual: true, anchorPt, segments: lineSegments };
}

export function computeExtendEntityIntersections(paperInst, extendInfo, targetItem, cursorPt, mode = 'smooth', { includeBothEnds = false } = {}) {
  if (!paperInst || !extendInfo || !targetItem || !cursorPt) return [];
  if (targetItem === extendInfo.path || targetItem.data?.isPointEntity) return [];

  const candidatesInfo = [extendInfo];
  if (includeBothEnds) {
    const oppRefPt = extendInfo.isStart ? extendInfo.endPt : extendInfo.startPt;
    const oppInfo = extendInfo.isEllipticalArc
      ? computeEllipticalArcExtendInfo(paperInst, extendInfo.path, oppRefPt, { forceIsStart: !extendInfo.isStart })
      : extendInfo.isArc
      ? computeArcExtendInfo(paperInst, extendInfo.path, oppRefPt, { forceIsStart: !extendInfo.isStart })
      : computeExtendInfo(paperInst, extendInfo.path, oppRefPt, { forceIsStart: !extendInfo.isStart });
    if (oppInfo) {
      candidatesInfo.push(oppInfo);
    }
  }

  const rawSolutions = [];
  for (const activeInfo of candidatesInfo) {
    const partial = computeSingleEndIntersections(paperInst, activeInfo, targetItem, cursorPt, mode);
    partial.forEach((sol) => {
      if (!rawSolutions.some((s) => s.point.getDistance(sol.point) <= 1e-3 && Boolean(s.extendInfo?.isStart) === Boolean(activeInfo.isStart))) {
        rawSolutions.push({ ...sol, extendInfo: activeInfo });
      }
    });
  }

  rawSolutions.sort((a, b) => a.point.getDistance(cursorPt) - b.point.getDistance(cursorPt));
  return rawSolutions;
}

function computeSingleEndIntersections(paperInst, extendInfo, targetItem, cursorPt, mode = 'smooth') {
  const { isStart, startPt, endPt } = extendInfo;
  const anchorPt = isStart ? startPt : endPt;
  const dedupeTolerance = 1e-3;
  const rawSolutions = [];

  const pushUnique = (pt, distance, extra = {}) => {
    if (!pt || !(distance > 1e-4)) return;
    if (!rawSolutions.some((s) => s.point.getDistance(pt) <= dedupeTolerance)) {
      const projInfo = resolveVirtualProjectionAnchor(paperInst, targetItem, pt, cursorPt, mode);
      rawSolutions.push({
        point: pt.clone(),
        distance,
        isVirtualProjection: projInfo.isVirtual,
        projectionFromPt: projInfo.anchorPt,
        projectionSegments: projInfo.segments,
        ...extra
      });
    }
  };

  const targetProbe = buildProjectedTargetProbe(paperInst, targetItem);
  const isTargetCircular = Boolean(targetProbe.data?.isCircleEntity || targetProbe.data?.isArcEntity);
  const isTargetElliptical = Boolean(targetProbe.data?.isEllipseEntity || targetProbe.data?.isEllipticalArcEntity);
  const targetArcs = extractAnalyticPrimitives(targetItem, paperInst, { onlyCurved: true })
    .filter((pr) => pr.kind === 'arc' || pr.kind === 'circle');

  const collectAnalyticTargetArcPts = (probe, isProbeCircle = false) => {
    const found = [];
    for (const arc of targetArcs) {
      const mockCircle = {
        data: { isCircleEntity: true, centerPt: arc.center, radius: arc.radius },
        position: arc.center,
        bounds: targetProbe.bounds
      };
      const pts = isProbeCircle
        ? intersectCircleCircle(paperInst, probe, mockCircle)
        : intersectCircleWithPath(paperInst, mockCircle, probe);
      for (const pt of pts) {
        if (arc.kind === 'arc' && !isPointOnAnalyticArc(arc, pt, 1e-3)) continue;
        found.push(pt);
      }
    }
    return found;
  };

  try {
    if (extendInfo.isArc) {
      const { center, radius, startAngle, endAngle, anticlockwise } = extendInfo.initialArcState;
      const initialSweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
      const remainingGap = Math.max(0, 360 - initialSweep);
      if (remainingGap <= 1e-3) return [];

      const fullCircleProbe = {
        data: {
          isCircleEntity: true,
          centerPt: center.clone(),
          radius
        }
      };

      const pts = isTargetCircular
        ? intersectCircleCircle(paperInst, fullCircleProbe, targetProbe)
        : isTargetElliptical
        ? intersectEllipseWithPath(paperInst, targetProbe, fullCircleProbe)
        : targetArcs.length > 0
        ? [...collectAnalyticTargetArcPts(fullCircleProbe, true), ...intersectCircleWithPath(paperInst, fullCircleProbe, targetProbe)]
        : intersectCircleWithPath(paperInst, fullCircleProbe, targetProbe);

      pts.forEach((pt) => {
        const vec = pt.subtract(center);
        if (vec.length <= 1e-6) return;
        const hitAngle = ArcEntity.normalizeAngle(Math.atan2(vec.y, vec.x) * RAD_TO_DEG);
        const deltaDeg = isStart
          ? ArcEntity.computeSweep(startAngle, hitAngle, !anticlockwise)
          : ArcEntity.computeSweep(endAngle, hitAngle, anticlockwise);
        if (deltaDeg > 1e-3 && deltaDeg <= remainingGap + 1e-2) {
          pushUnique(pt, radius * (deltaDeg * DEG_TO_RAD));
        }
      });
    } else if (extendInfo.isEllipticalArc) {
      const { center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = extendInfo.initialArcState;
      const initialSweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
      const remainingGap = Math.max(0, 360 - initialSweep);
      if (remainingGap <= 1e-3) return [];

      const fullEllipseProbe = {
        data: {
          isEllipseEntity: true,
          centerPt: center.clone(),
          radiusX,
          radiusY,
          rotationAngle
        }
      };

      const pts = isTargetElliptical
        ? intersectEllipseEllipse(paperInst, fullEllipseProbe, targetProbe)
        : intersectEllipseWithPath(paperInst, fullEllipseProbe, targetProbe);

      pts.forEach((pt) => {
        const hitAngle = EllipticalArcEntity.parametricAngleOfPoint(center, radiusX, radiusY, rotationAngle, pt);
        const deltaDeg = isStart
          ? EllipticalArcEntity.computeSweep(startAngle, hitAngle, !anticlockwise)
          : EllipticalArcEntity.computeSweep(endAngle, hitAngle, anticlockwise);
        if (deltaDeg > 1e-3 && deltaDeg <= remainingGap + 1e-2) {
          const baseAngle = isStart ? startAngle : endAngle;
          const extAnticlockwise = isStart ? !anticlockwise : anticlockwise;
          pushUnique(pt, measureEllipticalArcSweepLength(radiusX, radiusY, baseAngle, deltaDeg, extAnticlockwise));
        }
      });
    } else if (extendInfo.isBezier && mode === 'smooth' && !extendInfo.isSingular) {
      const targetSpan = targetItem.bounds
        ? anchorPt.getDistance(targetItem.bounds.center) + Math.hypot(targetItem.bounds.width, targetItem.bounds.height) * 2
        : 1000;
      const reach = Math.max(
        anchorPt.getDistance(cursorPt) * 2.5,
        targetSpan,
        300
      );
      const maxK = 1 + (reach / (extendInfo.tangentSpeed || 1));
      const seg = computeBezierExtensionSegment(extendInfo.initialControls, isStart, maxK);
      const probeCurve = new paperInst.Path({
        segments: [
          new paperInst.Segment(
            new paperInst.Point(seg.startPt.x, seg.startPt.y),
            null,
            new paperInst.Point(seg.handleOut.x, seg.handleOut.y)
          ),
          new paperInst.Segment(
            new paperInst.Point(seg.endPt.x, seg.endPt.y),
            new paperInst.Point(seg.handleIn.x, seg.handleIn.y),
            null
          )
        ],
        closed: false,
        insert: false
      });

      try {
        const pts = isTargetElliptical
          ? intersectEllipseWithPath(paperInst, targetProbe, probeCurve)
          : targetArcs.length > 0
          ? [...collectAnalyticTargetArcPts(probeCurve, false), ...probeCurve.getIntersections(targetProbe).map((loc) => loc?.point).filter(Boolean)]
          : probeCurve.getIntersections(targetProbe).map((loc) => loc?.point).filter(Boolean);
        pts.forEach((pt) => {
          const loc = probeCurve.getNearestLocation(pt);
          if (loc && loc.offset > 1e-4) {
            const exactK = solveBezierFactorForArcLength(
              paperInst,
              extendInfo.initialControls,
              isStart,
              loc.offset
            );
            pushUnique(pt, loc.offset, { bezierK: exactK });
          }
        });
      } finally {
        probeCurve.remove();
      }
    } else {
      const dir = extendInfo.isBezier
        ? (extendInfo.isSingular ? extendInfo.straightDir : extendInfo.tangentVector)
        : extendInfo.dirVector;
      if (!dir) return [];

      const maxSpan = Math.max(
        anchorPt.getDistance(cursorPt) * 3,
        targetItem.bounds ? anchorPt.getDistance(targetItem.bounds.center) + targetItem.bounds.width + targetItem.bounds.height + 100 : 2000,
        2000
      );
      const rayEnd = anchorPt.add(dir.multiply(maxSpan));
      const rayPath = new paperInst.Path.Line({ from: anchorPt, to: rayEnd, insert: false });

      try {
        const pts = isTargetCircular
          ? intersectCircleWithPath(paperInst, targetProbe, rayPath)
          : isTargetElliptical
          ? intersectEllipseWithPath(paperInst, targetProbe, rayPath)
          : targetArcs.length > 0
          ? [...collectAnalyticTargetArcPts(rayPath, false), ...rayPath.getIntersections(targetProbe).map((loc) => loc?.point).filter(Boolean)]
          : rayPath.getIntersections(targetProbe).map((loc) => loc?.point).filter(Boolean);

        pts.forEach((pt) => {
          const proj = pt.subtract(anchorPt).dot(dir);
          if (proj > 1e-4) {
            pushUnique(pt, proj);
          }
        });
      } finally {
        rayPath.remove();
      }
    }
  } finally {
    targetProbe?.remove?.();
  }

  return rawSolutions;
}
