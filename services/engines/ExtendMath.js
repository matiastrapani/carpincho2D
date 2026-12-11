/**
 * services/engines/ExtendMath.js - Matemática geométrica y extrapolación de curvas Bézier para ExtendTool
 */

import { ArcEntity } from '../../entities/ArcEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { EllipticalArcEntity } from '../../entities/EllipticalArcEntity.js';
import { EllipseEntity } from '../../entities/EllipseEntity.js';
import { applyPathSegmentsSnapshot } from '../commands/EditCommands.js';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

export function extrapolateCubicBezier(p0, p1, p2, p3, k) {
  const p0Prime = { x: p0.x, y: p0.y };
  const p1Prime = {
    x: p0.x + k * (p1.x - p0.x),
    y: p0.y + k * (p1.y - p0.y)
  };

  const k2 = k * k;
  const k2Mult = 2 * k;

  const p2Prime = {
    x: p0.x + k2Mult * (p1.x - p0.x) + k2 * (p2.x - 2 * p1.x + p0.x),
    y: p0.y + k2Mult * (p1.y - p0.y) + k2 * (p2.y - 2 * p1.y + p0.y)
  };

  const u = 1 - k;
  const u3 = u * u * u;
  const u2 = u * u;
  const k3 = k2 * k;

  const p3Prime = {
    x: (u3 * p0.x) + (3 * u2 * k * p1.x) + (3 * u * k2 * p2.x) + (k3 * p3.x),
    y: (u3 * p0.y) + (3 * u2 * k * p1.y) + (3 * u * k2 * p2.y) + (k3 * p3.y)
  };

  return { p0: p0Prime, p1: p1Prime, p2: p2Prime, p3: p3Prime };
}

function measureCubicArcLength(paperInst, p0, p1, p2, p3) {
  const curve = new paperInst.Curve(
    new paperInst.Point(p0.x, p0.y),
    new paperInst.Point(p1.x - p0.x, p1.y - p0.y),
    new paperInst.Point(p2.x - p3.x, p2.y - p3.y),
    new paperInst.Point(p3.x, p3.y)
  );
  return curve.length || 0;
}

export function solveBezierFactorForArcLength(paperInst, controls, isStart, targetArcDelta) {
  if (targetArcDelta <= 1e-6) return 1;

  const baseP0 = isStart ? controls.P3 : controls.P0;
  const baseP1 = isStart ? controls.P2 : controls.P1;
  const baseP2 = isStart ? controls.P1 : controls.P2;
  const baseP3 = isStart ? controls.P0 : controls.P3;

  const baseLength = measureCubicArcLength(paperInst, baseP0, baseP1, baseP2, baseP3);
  const deltaForK = (k) => {
    const res = extrapolateCubicBezier(baseP0, baseP1, baseP2, baseP3, k);
    return measureCubicArcLength(paperInst, res.p0, res.p1, res.p2, res.p3) - baseLength;
  };

  let lo = 1;
  let hi = 1 + Math.max(0.25, targetArcDelta / Math.max(baseLength, 1));

  let guard = 0;
  while (deltaForK(hi) < targetArcDelta && guard < 32) {
    lo = hi;
    hi *= 2;
    guard++;
  }

  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (deltaForK(mid) < targetArcDelta) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return (lo + hi) * 0.5;
}

export function computeExtendInfo(paperInst, path, clickPt) {
  if (!path || path.closed || !path.segments || path.segments.length < 2) return null;

  while (path.segments.length > 2 && path.segments[0].point.getDistance(path.segments[1].point) <= 1e-6) {
    path.segments[1].handleIn = path.segments[0].handleIn.clone();
    path.removeSegment(0);
  }
  while (
    path.segments.length > 2 &&
    path.segments[path.segments.length - 1].point.getDistance(path.segments[path.segments.length - 2].point) <= 1e-6
  ) {
    const lastIdx = path.segments.length - 1;
    path.segments[lastIdx - 1].handleOut = path.segments[lastIdx].handleOut.clone();
    path.removeSegment(lastIdx);
  }

  const totalSegs = path.segments.length;
  const startPt = path.segments[0].point.clone();
  const endPt = path.segments[totalSegs - 1].point.clone();

  const nearestLoc = path.getNearestLocation(clickPt);
  const isStart = (nearestLoc && path.length > 0)
    ? nearestLoc.offset < (path.length / 2)
    : startPt.getDistance(clickPt) < endPt.getDistance(clickPt);

  const segFixed = isStart ? path.segments[1] : path.segments[totalSegs - 2];
  const segMoving = isStart ? path.segments[0] : path.segments[totalSegs - 1];
  const pathHasAnyHandle = path.segments.some(
    (s) => !s.handleIn.isZero() || !s.handleOut.isZero()
  );

  const chordVec = segMoving.point.subtract(segFixed.point);
  const dirVector = chordVec.length > 1e-6 ? chordVec.normalize() : new paperInst.Point(1, 0);

  let p0, p1, p2, p3;
  let isBezier = pathHasAnyHandle;
  let isSingular = false;
  let straightDir = null;
  let tangentVector = null;
  let tangentSpeed = 1;

  if (!isStart) {
    p0 = segFixed.point.clone();
    p1 = p0.add(segFixed.handleOut);
    p3 = segMoving.point.clone();
    p2 = p3.add(segMoving.handleIn);

    if (!pathHasAnyHandle) {
      isBezier = false;
    } else if (segMoving.handleIn.length <= 1e-4 || p2.getDistance(p3) <= 1e-4) {
      isSingular = true;
      const refPt = p1.getDistance(p0) > 1e-4 ? p1 : p0;
      const rawDir = p3.subtract(refPt);
      straightDir = rawDir.length > 1e-6 ? rawDir.normalize() : dirVector;
    } else {
      const rawTan = p3.subtract(p2);
      tangentSpeed = 3 * rawTan.length;
      tangentVector = rawTan.normalize();
    }
  } else {
    p0 = segMoving.point.clone();
    p1 = p0.add(segMoving.handleOut);
    p3 = segFixed.point.clone();
    p2 = p3.add(segFixed.handleIn);

    if (!pathHasAnyHandle) {
      isBezier = false;
    } else if (segMoving.handleOut.length <= 1e-4 || p1.getDistance(p0) <= 1e-4) {
      isSingular = true;
      const refPt = p2.getDistance(p3) > 1e-4 ? p2 : p3;
      const rawDir = p0.subtract(refPt);
      straightDir = rawDir.length > 1e-6 ? rawDir.normalize() : dirVector;
    } else {
      const rawTan = p0.subtract(p1);
      tangentSpeed = 3 * rawTan.length;
      tangentVector = rawTan.normalize();
    }
  }

  return {
    path,
    isStart,
    isBezier,
    isSingular,
    startPt,
    endPt,
    straightDir,
    tangentVector,
    dirVector,
    tangentSpeed,
    initialControls: {
      P0: p0,
      P1: p1,
      P2: p2,
      P3: p3,
      segmentsBackup: path.segments.map((s) => ({
        point: s.point.clone(),
        handleIn: s.handleIn.clone(),
        handleOut: s.handleOut.clone()
      }))
    }
  };
}

export function computeBezierExtensionSegment(controls, isStart, k) {
  const baseP0 = isStart ? controls.P3 : controls.P0;
  const baseP1 = isStart ? controls.P2 : controls.P1;
  const baseP2 = isStart ? controls.P1 : controls.P2;
  const baseP3 = isStart ? controls.P0 : controls.P3;

  const { p0, p1, p2, p3 } = extrapolateCubicBezier(baseP0, baseP1, baseP2, baseP3, k);
  const s = k > 1e-6 ? 1 / k : 1;
  const u = 1 - s;

  const lerp = (a, b, t) => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t
  });

  const q0 = lerp(p0, p1, s);
  const q1 = lerp(p1, p2, s);
  const q2 = lerp(p2, p3, s);

  const r0 = lerp(q0, q1, s);
  const r1 = lerp(q1, q2, s);

  const startPt = lerp(r0, r1, s); // equivale a baseP3 (ancla original)
  const ctrl1 = r1;
  const ctrl2 = q2;
  const endPt = p3;

  return {
    startPt,
    handleOut: { x: ctrl1.x - startPt.x, y: ctrl1.y - startPt.y },
    endPt,
    handleIn: { x: ctrl2.x - endPt.x, y: ctrl2.y - endPt.y },
    u
  };
}

export function applyBezierExtension(paperInst, path, isStart, k, controls) {
  const p = paperInst;
  const totalSegs = path.segments.length;

  if (!isStart) {
    const res = extrapolateCubicBezier(
      controls.P0, controls.P1, controls.P2, controls.P3, k
    );

    const segFixed = path.segments[totalSegs - 2];
    const segMoving = path.segments[totalSegs - 1];

    segFixed.point = new p.Point(res.p0.x, res.p0.y);
    segFixed.handleOut = new p.Point(res.p1.x - res.p0.x, res.p1.y - res.p0.y);

    segMoving.point = new p.Point(res.p3.x, res.p3.y);
    segMoving.handleIn = new p.Point(res.p2.x - res.p3.x, res.p2.y - res.p3.y);
  } else {
    const res = extrapolateCubicBezier(
      controls.P3, controls.P2, controls.P1, controls.P0, k
    );

    const segFixed = path.segments[1];
    const segMoving = path.segments[0];

    segFixed.point = new p.Point(res.p0.x, res.p0.y);
    segFixed.handleIn = new p.Point(res.p1.x - res.p0.x, res.p1.y - res.p0.y);

    segMoving.point = new p.Point(res.p3.x, res.p3.y);
    segMoving.handleOut = new p.Point(res.p2.x - res.p3.x, res.p2.y - res.p3.y);
  }
}

export function resolveExtendPreviewStyle(baseStyle, entity, { propertyManager, layerManager, defaultLayerId }) {
  if (!entity) return baseStyle;

  if (propertyManager) {
    return {
      ...baseStyle,
      color: propertyManager.getResolvedColor(entity),
      opacity: propertyManager.getResolvedOpacity(entity)
    };
  }

  const layerId = String(entity.data?.layerId || defaultLayerId);
  const layer = layerManager?.layers?.get(layerId);

  const isColorByLayer = entity.data?.colorByLayer !== false;
  const color = isColorByLayer
    ? (layer?.color || baseStyle.color)
    : (entity.data?.origStrokeColor || baseStyle.color);

  const isOpacityByLayer = entity.data?.opacityByLayer !== false;
  const opacity = isOpacityByLayer
    ? (layer?.opacity !== undefined ? layer.opacity : baseStyle.opacity)
    : (entity.data?.origOpacity !== undefined ? Number(entity.data.origOpacity) : baseStyle.opacity);

  return { ...baseStyle, color, opacity };
}

export function computeArcExtendInfo(paperInst, arcPath, clickPt) {
  if (!arcPath?.data?.isArcEntity) return null;
  const { centerPt, radius, startAngle = 0, endAngle = 90, anticlockwise = false } = arcPath.data;
  if (!centerPt || !Number.isFinite(radius) || radius < ArcEntity.MIN_RADIUS) return null;

  const startPt = ArcEntity._pointOnCircle(centerPt, radius, startAngle, paperInst.Point);
  const endPt = ArcEntity._pointOnCircle(centerPt, radius, endAngle, paperInst.Point);
  const nearestLoc = arcPath.getNearestLocation(clickPt);
  const isStart = (nearestLoc && arcPath.length > 0)
    ? nearestLoc.offset < (arcPath.length * 0.5)
    : startPt.getDistance(clickPt) < endPt.getDistance(clickPt);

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

function buildArcExtensionState(initialArcState, isStart, deltaDeg) {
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

export function applyPathExtensionByDistance(paperInst, extendInfo, mode, dist, { exactArcLength = false } = {}) {
  const {
    isBezier, isSingular, isStart, path, startPt, endPt,
    straightDir, tangentVector, dirVector, tangentSpeed, initialControls
  } = extendInfo;

  applyPathSegmentsSnapshot(paperInst, path, initialControls.segmentsBackup);

  if (dist <= 1e-6) return;

  if (!isBezier) {
    if (isStart) {
      path.firstSegment.point = startPt.add(dirVector.multiply(dist));
    } else {
      path.lastSegment.point = endPt.add(dirVector.multiply(dist));
    }
    return;
  }

  if (mode === 'line' || isSingular) {
    const vectorToUse = isSingular ? straightDir : tangentVector;
    const newPt = (isStart ? startPt : endPt).add(vectorToUse.multiply(dist));

    if (isStart) {
      path.insertSegment(0, new paperInst.Segment(newPt));
    } else {
      path.addSegment(new paperInst.Segment(newPt));
    }
    return;
  }

  const k = exactArcLength
    ? solveBezierFactorForArcLength(paperInst, initialControls, isStart, dist)
    : 1 + (dist / (tangentSpeed || 1));
  applyBezierExtension(paperInst, path, isStart, k, initialControls);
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

export function computeEllipticalArcExtendInfo(paperInst, arcPath, clickPt) {
  if (!arcPath?.data?.isEllipticalArcEntity) return null;
  const { centerPt, radiusX, radiusY, rotationAngle = 0, startAngle = 0, endAngle = 90, anticlockwise = false } = arcPath.data;
  if (!centerPt || !Number.isFinite(radiusX) || !Number.isFinite(radiusY)) return null;

  const startPt = EllipticalArcEntity.pointOnEllipse(centerPt, radiusX, radiusY, rotationAngle, startAngle, paperInst.Point);
  const endPt = EllipticalArcEntity.pointOnEllipse(centerPt, radiusX, radiusY, rotationAngle, endAngle, paperInst.Point);
  const nearestLoc = arcPath.getNearestLocation(clickPt);
  const isStart = (nearestLoc && arcPath.length > 0)
    ? nearestLoc.offset < (arcPath.length * 0.5)
    : startPt.getDistance(clickPt) < endPt.getDistance(clickPt);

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

function measureEllipticalArcSweepLength(radiusX, radiusY, startAngle, sweepDeg, anticlockwise) {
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

function buildEllipticalArcExtensionState(initialArcState, isStart, deltaDeg) {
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