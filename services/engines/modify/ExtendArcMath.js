/**
 * services/engines/modify/ExtendArcMath.js
 * Extensión analítica de arcos circulares y elípticos para ExtendTool.
 */

import { ArcEntity } from '../../../entities/ArcEntity.js';
import { CircleEntity } from '../../../entities/CircleEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import { EllipseEntity } from '../../../entities/EllipseEntity.js';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

export function computeArcExtendInfo(paperInst, arcPath, clickPt, { forceIsStart = null } = {}) {
  if (!arcPath?.data?.isArcEntity) return null;
  const { centerPt, radius, startAngle = 0, endAngle = 90, anticlockwise = false } = arcPath.data;
  if (!centerPt || !Number.isFinite(radius) || radius < ArcEntity.MIN_RADIUS) return null;

  const startPt = ArcEntity._pointOnCircle(centerPt, radius, startAngle, paperInst.Point);
  const endPt = ArcEntity._pointOnCircle(centerPt, radius, endAngle, paperInst.Point);
  const nearestLoc = arcPath.getNearestLocation(clickPt);
  const isStart = typeof forceIsStart === 'boolean'
    ? forceIsStart
    : ((nearestLoc && arcPath.length > 0)
        ? nearestLoc.offset < (arcPath.length * 0.5)
        : startPt.getDistance(clickPt) < endPt.getDistance(clickPt));

  return {
    path: arcPath,
    isArc: true,
    isStart,
    startPt,
    endPt,
    initialArcState: {
      center: centerPt.clone(),
      radius,
      startAngle,
      endAngle,
      anticlockwise: Boolean(anticlockwise)
    }
  };
}

export function buildArcExtensionState(initialArcState, isStart, deltaDeg) {
  const { center, radius, startAngle, endAngle, anticlockwise } = initialArcState;
  const initialSweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const remainingGap = Math.max(0, 360 - initialSweep);

  if (deltaDeg <= 1e-4) {
    return {
      ...initialArcState,
      deltaDeg: 0,
      arcDeltaLength: 0,
      closesToCircle: false
    };
  }

  if (deltaDeg >= remainingGap - 1e-3) {
    return {
      center: center.clone(),
      radius,
      startAngle: 0,
      endAngle: 360,
      anticlockwise,
      deltaDeg: remainingGap,
      arcDeltaLength: radius * (remainingGap * DEG_TO_RAD),
      closesToCircle: true
    };
  }

  const nextStart = isStart
    ? ArcEntity.normalizeAngle(anticlockwise ? (startAngle + deltaDeg) : (startAngle - deltaDeg))
    : startAngle;
  const nextEnd = !isStart
    ? ArcEntity.normalizeAngle(anticlockwise ? (endAngle - deltaDeg) : (endAngle + deltaDeg))
    : endAngle;

  return {
    center: center.clone(),
    radius,
    startAngle: nextStart,
    endAngle: nextEnd,
    anticlockwise,
    deltaDeg,
    arcDeltaLength: radius * (deltaDeg * DEG_TO_RAD),
    closesToCircle: false
  };
}

export function computeArcExtensionFromCursor(extendInfo, rawPoint) {
  const { initialArcState, isStart } = extendInfo;
  const { center, startAngle, endAngle, anticlockwise } = initialArcState;
  const vec = rawPoint.subtract(center);
  if (vec.length <= 1e-6) {
    return buildArcExtensionState(initialArcState, isStart, 0);
  }

  const cursorAngle = ArcEntity.normalizeAngle(Math.atan2(vec.y, vec.x) * RAD_TO_DEG);
  const initialSweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const remainingGap = Math.max(0, 360 - initialSweep);

  const rawDelta = isStart
    ? ArcEntity.computeSweep(startAngle, cursorAngle, !anticlockwise)
    : ArcEntity.computeSweep(endAngle, cursorAngle, anticlockwise);

  if (rawDelta >= remainingGap - 0.5 && rawDelta <= remainingGap + 45) {
    return buildArcExtensionState(initialArcState, isStart, remainingGap);
  }
  if (rawDelta > remainingGap + 45) {
    return buildArcExtensionState(initialArcState, isStart, 0);
  }
  return buildArcExtensionState(initialArcState, isStart, rawDelta);
}

export function computeArcExtensionByDistance(extendInfo, arcDistance) {
  const { initialArcState, isStart } = extendInfo;
  const deltaDeg = (Math.max(0, arcDistance) / initialArcState.radius) * RAD_TO_DEG;
  return buildArcExtensionState(initialArcState, isStart, deltaDeg);
}

export function applyArcExtensionGeometry(paperInst, arcPath, nextState) {
  if (!arcPath || !nextState) return;
  const { center, radius, startAngle, endAngle, anticlockwise, closesToCircle } = nextState;
  if (closesToCircle) {
    const tempCircle = new paperInst.Path.Circle({ center, radius, insert: false });
    arcPath.segments = tempCircle.segments;
    arcPath.closed = true;
    tempCircle.remove();
    return;
  }
  const midAngle = ArcEntity.computeMidAngle(startAngle, endAngle, anticlockwise);
  const from = ArcEntity._pointOnCircle(center, radius, startAngle, paperInst.Point);
  const through = ArcEntity._pointOnCircle(center, radius, midAngle, paperInst.Point);
  const to = ArcEntity._pointOnCircle(center, radius, endAngle, paperInst.Point);
  const tempArc = new paperInst.Path.Arc({ from, through, to, insert: false });
  arcPath.closed = false;
  arcPath.segments = tempArc.segments;
  tempArc.remove();
}

export function buildArcExtensionPreviewGeometry(paperInst, extendInfo, nextState) {
  const { isStart, startPt, endPt, initialArcState } = extendInfo;
  const anchorPt = isStart ? startPt : endPt;
  const tipAngle = nextState.closesToCircle
    ? (isStart ? initialArcState.endAngle : initialArcState.startAngle)
    : (isStart ? nextState.startAngle : nextState.endAngle);
  const tipPt = ArcEntity._pointOnCircle(initialArcState.center, initialArcState.radius, tipAngle, paperInst.Point);
  const segAngle = isStart ? initialArcState.startAngle : initialArcState.endAngle;
  const segSweep = nextState.deltaDeg;
  const extAnticlockwise = isStart ? !initialArcState.anticlockwise : initialArcState.anticlockwise;
  const stepDir = extAnticlockwise ? -1 : 1;
  const pStart = ArcEntity._pointOnCircle(initialArcState.center, initialArcState.radius, segAngle, paperInst.Point);

  let tempPreview;
  if (segSweep > 180) {
    const q1Pt = ArcEntity._pointOnCircle(initialArcState.center, initialArcState.radius, segAngle + stepDir * (segSweep * 0.25), paperInst.Point);
    const midPt = ArcEntity._pointOnCircle(initialArcState.center, initialArcState.radius, segAngle + stepDir * (segSweep * 0.5), paperInst.Point);
    const q3Pt = ArcEntity._pointOnCircle(initialArcState.center, initialArcState.radius, segAngle + stepDir * (segSweep * 0.75), paperInst.Point);
    tempPreview = new paperInst.Path.Arc({ from: pStart, through: q1Pt, to: midPt, insert: false });
    const secondHalf = new paperInst.Path.Arc({ from: midPt, through: q3Pt, to: tipPt, insert: false });
    tempPreview.join(secondHalf);
    secondHalf.remove();
  } else {
    const midPt = ArcEntity._pointOnCircle(initialArcState.center, initialArcState.radius, segAngle + stepDir * (segSweep * 0.5), paperInst.Point);
    tempPreview = new paperInst.Path.Arc({ from: pStart, through: midPt, to: tipPt, insert: false });
  }

  const segments = tempPreview.segments.map((s) => s.clone());
  tempPreview.remove();

  return { anchorPt, tipPt, segSweep, segments };
}

export function createClosedCircleFromArc(paperInst, path, initialArcState, { layerManager, generateNextEntityName }) {
  const circleDomain = CircleEntity.create(initialArcState.center, initialArcState.radius, {
    paper: paperInst,
    layerManager,
    layerId: path.data?.layerId,
    isDynamic: path.data?.isDynamicStroke !== false,
    baseWidth: path.data?.baseStrokeWidth ?? 1
  });
  const circleItem = circleDomain.paperItem;
  const nextName = generateNextEntityName('Círculo');
  circleDomain.name = nextName;
  circleItem.name = nextName;
  circleItem.data = {
    ...path.data,
    entity: circleDomain,
    isCircleEntity: true,
    centerPt: initialArcState.center.clone(),
    radius: initialArcState.radius,
    name: nextName
  };
  delete circleItem.data.isArcEntity;
  delete circleItem.data.startAngle;
  delete circleItem.data.endAngle;
  delete circleItem.data.anticlockwise;
  circleItem.strokeColor = path.strokeColor?.clone?.() || path.strokeColor;
  circleItem.strokeWidth = path.strokeWidth;
  return circleDomain;
}

export function computeEllipticalArcExtendInfo(paperInst, arcPath, clickPt, { forceIsStart = null } = {}) {
  if (!arcPath?.data?.isEllipticalArcEntity) return null;
  const { centerPt, radiusX, radiusY, rotationAngle = 0, startAngle = 0, endAngle = 90, anticlockwise = false } = arcPath.data;
  if (!centerPt || !Number.isFinite(radiusX) || !Number.isFinite(radiusY)) return null;

  const startPt = EllipticalArcEntity.pointOnEllipse(centerPt, radiusX, radiusY, rotationAngle, startAngle, paperInst.Point);
  const endPt = EllipticalArcEntity.pointOnEllipse(centerPt, radiusX, radiusY, rotationAngle, endAngle, paperInst.Point);
  const nearestLoc = arcPath.getNearestLocation(clickPt);
  const isStart = typeof forceIsStart === 'boolean'
    ? forceIsStart
    : ((nearestLoc && arcPath.length > 0)
        ? nearestLoc.offset < (arcPath.length * 0.5)
        : startPt.getDistance(clickPt) < endPt.getDistance(clickPt));

  return {
    path: arcPath,
    isEllipticalArc: true,
    isStart,
    startPt,
    endPt,
    initialArcState: {
      center: centerPt.clone(),
      radiusX,
      radiusY,
      rotationAngle,
      startAngle,
      endAngle,
      anticlockwise: Boolean(anticlockwise)
    }
  };
}

export function measureEllipticalArcSweepLength(radiusX, radiusY, startAngle, sweepDeg, anticlockwise) {
  if (sweepDeg <= 1e-6) return 0;
  const steps = Math.max(8, Math.ceil(sweepDeg / 5));
  const stepRad = ((anticlockwise ? -sweepDeg : sweepDeg) / steps) * DEG_TO_RAD;
  const t0 = startAngle * DEG_TO_RAD;
  let len = 0;
  for (let i = 0; i < steps; i++) {
    const th = t0 + stepRad * (i + 0.5);
    len += Math.hypot(-radiusX * Math.sin(th), radiusY * Math.cos(th)) * Math.abs(stepRad);
  }
  return len;
}

export function buildEllipticalArcExtensionState(initialArcState, isStart, deltaDeg) {
  const { center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = initialArcState;
  const initialSweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const remainingGap = Math.max(0, 360 - initialSweep);
  const baseAngle = isStart ? startAngle : endAngle;
  const extAnticlockwise = isStart ? !anticlockwise : anticlockwise;

  if (deltaDeg <= 1e-4) {
    return { ...initialArcState, deltaDeg: 0, arcDeltaLength: 0, closesToEllipse: false };
  }
  if (deltaDeg >= remainingGap - 1e-3) {
    return {
      center: center.clone(),
      radiusX,
      radiusY,
      rotationAngle,
      startAngle: 0,
      endAngle: 360,
      anticlockwise,
      deltaDeg: remainingGap,
      arcDeltaLength: measureEllipticalArcSweepLength(radiusX, radiusY, baseAngle, remainingGap, extAnticlockwise),
      closesToEllipse: true
    };
  }
  const nextStart = isStart
    ? EllipticalArcEntity.normalizeAngle(anticlockwise ? (startAngle + deltaDeg) : (startAngle - deltaDeg))
    : startAngle;
  const nextEnd = !isStart
    ? EllipticalArcEntity.normalizeAngle(anticlockwise ? (endAngle - deltaDeg) : (endAngle + deltaDeg))
    : endAngle;

  return {
    center: center.clone(),
    radiusX,
    radiusY,
    rotationAngle,
    startAngle: nextStart,
    endAngle: nextEnd,
    anticlockwise,
    deltaDeg,
    arcDeltaLength: measureEllipticalArcSweepLength(radiusX, radiusY, baseAngle, deltaDeg, extAnticlockwise),
    closesToEllipse: false
  };
}

export function computeEllipticalArcExtensionFromCursor(extendInfo, rawPoint) {
  const { initialArcState, isStart } = extendInfo;
  const { center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = initialArcState;
  if (rawPoint.getDistance(center) <= 1e-6) {
    return buildEllipticalArcExtensionState(initialArcState, isStart, 0);
  }
  const cursorAngle = EllipticalArcEntity.parametricAngleOfPoint(center, radiusX, radiusY, rotationAngle, rawPoint);
  const initialSweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const remainingGap = Math.max(0, 360 - initialSweep);
  const rawDelta = isStart
    ? EllipticalArcEntity.computeSweep(startAngle, cursorAngle, !anticlockwise)
    : EllipticalArcEntity.computeSweep(endAngle, cursorAngle, anticlockwise);

  if (rawDelta >= remainingGap - 0.5 && rawDelta <= remainingGap + 45) {
    return buildEllipticalArcExtensionState(initialArcState, isStart, remainingGap);
  }
  if (rawDelta > remainingGap + 45) {
    return buildEllipticalArcExtensionState(initialArcState, isStart, 0);
  }
  return buildEllipticalArcExtensionState(initialArcState, isStart, rawDelta);
}

export function computeEllipticalArcExtensionByDistance(extendInfo, arcDistance) {
  const { initialArcState, isStart } = extendInfo;
  const { radiusX, radiusY, startAngle, endAngle, anticlockwise } = initialArcState;
  const initialSweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const remainingGap = Math.max(0, 360 - initialSweep);
  const baseAngle = isStart ? startAngle : endAngle;
  const extAnticlockwise = isStart ? !anticlockwise : anticlockwise;
  const maxLen = measureEllipticalArcSweepLength(radiusX, radiusY, baseAngle, remainingGap, extAnticlockwise);
  if (arcDistance >= maxLen - 1e-5) {
    return buildEllipticalArcExtensionState(initialArcState, isStart, remainingGap);
  }
  let lo = 0;
  let hi = remainingGap;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (measureEllipticalArcSweepLength(radiusX, radiusY, baseAngle, mid, extAnticlockwise) < arcDistance) lo = mid;
    else hi = mid;
  }
  return buildEllipticalArcExtensionState(initialArcState, isStart, (lo + hi) * 0.5);
}

export function applyEllipticalArcExtensionGeometry(paperInst, arcPath, nextState) {
  if (!arcPath || !nextState) return;
  const { center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise, closesToEllipse } = nextState;
  if (closesToEllipse) {
    const tempEllipse = new paperInst.Path.Ellipse({
      center,
      radius: [radiusX, radiusY],
      insert: false
    });
    if (rotationAngle) tempEllipse.rotate(rotationAngle, center);
    arcPath.segments = tempEllipse.segments;
    arcPath.closed = true;
    tempEllipse.remove();
    return;
  }
  const segs = EllipticalArcEntity.buildEllipticalArcSegments(
    paperInst, center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise
  );
  arcPath.closed = false;
  arcPath.segments = segs;
}

export function buildEllipticalArcExtensionPreviewGeometry(paperInst, extendInfo, nextState) {
  const { isStart, startPt, endPt, initialArcState } = extendInfo;
  const anchorPt = isStart ? startPt : endPt;
  const tipAngle = nextState.closesToEllipse
    ? (isStart ? initialArcState.endAngle : initialArcState.startAngle)
    : (isStart ? nextState.startAngle : nextState.endAngle);
  const tipPt = EllipticalArcEntity.pointOnEllipse(
    initialArcState.center, initialArcState.radiusX, initialArcState.radiusY, initialArcState.rotationAngle, tipAngle, paperInst.Point
  );
  const segStart = isStart ? initialArcState.startAngle : initialArcState.endAngle;
  const extAnticlockwise = isStart ? !initialArcState.anticlockwise : initialArcState.anticlockwise;
  const segments = EllipticalArcEntity.buildEllipticalArcSegments(
    paperInst, initialArcState.center, initialArcState.radiusX, initialArcState.radiusY,
    initialArcState.rotationAngle, segStart, tipAngle, extAnticlockwise
  );
  return { anchorPt, tipPt, segSweep: nextState.deltaDeg, segments };
}

export function createClosedEllipseFromArc(paperInst, path, initialArcState, { layerManager, generateNextEntityName }) {
  const ellipseDomain = EllipseEntity.create(
    initialArcState.center, initialArcState.radiusX, initialArcState.radiusY, initialArcState.rotationAngle,
    {
      paper: paperInst,
      layerManager,
      layerId: path.data?.layerId,
      isDynamic: path.data?.isDynamicStroke !== false,
      baseWidth: path.data?.baseStrokeWidth ?? 1
    }
  );
  const ellipseItem = ellipseDomain.paperItem;
  const nextName = generateNextEntityName('Elipse');
  ellipseDomain.name = nextName;
  ellipseItem.name = nextName;
  ellipseItem.data = {
    ...path.data,
    entity: ellipseDomain,
    isEllipseEntity: true,
    centerPt: initialArcState.center.clone(),
    radiusX: initialArcState.radiusX,
    radiusY: initialArcState.radiusY,
    rotationAngle: initialArcState.rotationAngle,
    name: nextName
  };
  delete ellipseItem.data.isEllipticalArcEntity;
  delete ellipseItem.data.startAngle;
  delete ellipseItem.data.endAngle;
  delete ellipseItem.data.anticlockwise;
  ellipseItem.strokeColor = path.strokeColor?.clone?.() || path.strokeColor;
  ellipseItem.strokeWidth = path.strokeWidth;
  return ellipseDomain;
}
