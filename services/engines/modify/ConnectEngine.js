/**
 * services/engines/ConnectEngine.js
 * Motor geométrico puro para resolver intersecciones y operaciones de recorte/extensión
 * en la herramienta Conectar (Connect) sin mutar el estado hasta el commit.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import { BSplineEntity } from '../../../entities/BSplineEntity.js';
import {
  computeExtendInfo,
  computeArcExtendInfo,
  computeEllipticalArcExtendInfo,
  solveBezierFactorForArcLength,
  applyBezierExtension
} from './ExtendMath.js';
import {
  computeBSplineExtendInfo,
  computeBSplineExtensionState,
  applyBSplineExtensionState
} from './ExtendBSplineMath.js';
import {
  findClosestBSplineParam,
  mapLengthRatioToBSplineParam,
  sliceBSpline
} from '../curves/BSplineMath.js';
import { intersectCircleCircle, intersectCircleWithPath } from './CircleIntersectionMath.js';
import {
  intersectEllipseEllipse,
  intersectEllipseWithPath
} from './EllipseIntersectionMath.js';

const EXTENSION_SPAN = 1e6;
const EPS = 1e-5;

export function isClosedEntity(entityOrItem) {
  const item = BaseEntity.toPaperItem(entityOrItem);
  if (!item) return false;
  return Boolean(
    item.closed ||
    item.data?.isCircleEntity ||
    item.data?.isEllipseEntity ||
    item.data?.isRectangleEntity
  );
}

export function isConnectableEntity(entityOrItem) {
  const item = BaseEntity.toPaperItem(entityOrItem);
  if (!item || !item.parent || item.visible === false) return false;
  if (item.data?.isPointEntity || item.data?.isImageEntity || item.data?.isAuxiliary) return false;
  return Array.isArray(item.segments) && item.segments.length >= 2;
}

function cloneSegments(path) {
  return path.segments.map((s) => ({
    point: s.point.clone(),
    handleIn: s.handleIn.clone(),
    handleOut: s.handleOut.clone()
  }));
}

function buildVirtualProbe(paperInst, item, hitPt) {
  const closed = isClosedEntity(item);
  if (closed) {
    const probe = item.clone({ insert: false });
    return { item, probe, isClosed: true, extendInfo: null, side: null };
  }

  if (item.data?.isArcEntity) {
    const info = computeArcExtendInfo(paperInst, item, hitPt);
    const { centerPt, radius } = item.data;
    const probe = new paperInst.Path.Circle({ center: centerPt, radius, insert: false });
    probe.data = { isCircleEntity: true, centerPt: centerPt.clone(), radius };
    return { item, probe, isClosed: false, extendInfo: info, side: info?.isStart ? 'start' : 'end' };
  }

  if (item.data?.isEllipticalArcEntity) {
    const info = computeEllipticalArcExtendInfo(paperInst, item, hitPt);
    const { centerPt, radiusX, radiusY, rotationAngle } = item.data;
    const probe = new paperInst.Path.Ellipse({
      center: centerPt,
      radius: [radiusX, radiusY],
      insert: false
    });
    if (rotationAngle) probe.rotate(rotationAngle, centerPt);
    probe.data = { isEllipseEntity: true, centerPt: centerPt.clone(), radiusX, radiusY, rotationAngle };
    return { item, probe, isClosed: false, extendInfo: info, side: info?.isStart ? 'start' : 'end' };
  }

  if (item.data?.isBSpline) {
    const probe = item.clone({ insert: false });
    const info = computeBSplineExtendInfo(paperInst, probe, hitPt);
    if (!info) {
      return { item, probe, isClosed: false, extendInfo: null, side: null };
    }
    const maxBSplineExt = Math.max(probe.length * 1.5, 250);
    const extendBSplineEnd = (isStartSide) => {
      const endInfo = computeBSplineExtendInfo(paperInst, probe, isStartSide ? probe.firstSegment.point : probe.lastSegment.point, { forceIsStart: isStartSide });
      if (!endInfo) return;
      const extState = computeBSplineExtensionState(endInfo, 'smooth', maxBSplineExt, { exactArcLength: false });
      applyBSplineExtensionState(paperInst, probe, extState);
    };
    extendBSplineEnd(true);
    extendBSplineEnd(false);
    return { item, probe, isClosed: false, extendInfo: info, side: info.isStart ? 'start' : 'end' };
  }

  const probe = item.clone({ insert: false });
  const info = computeExtendInfo(paperInst, probe, hitPt);
  if (!info) {
    return { item, probe, isClosed: false, extendInfo: null, side: null };
  }

  const extendEnd = (isStartSide) => {
    const endInfo = computeExtendInfo(paperInst, probe, isStartSide ? probe.firstSegment.point : probe.lastSegment.point);
    if (!endInfo) return;
    if (!endInfo.isBezier) {
      const basePt = isStartSide ? endInfo.startPt : endInfo.endPt;
      const farPt = basePt.add(endInfo.dirVector.multiply(EXTENSION_SPAN));
      if (isStartSide) probe.firstSegment.point = farPt;
      else probe.lastSegment.point = farPt;
      return;
    }
    if (endInfo.isSingular) {
      const basePt = isStartSide ? endInfo.startPt : endInfo.endPt;
      const farPt = basePt.add(endInfo.straightDir.multiply(EXTENSION_SPAN));
      if (isStartSide) probe.insertSegment(0, new paperInst.Segment(farPt));
      else probe.addSegment(new paperInst.Segment(farPt));
      return;
    }
    const maxBezierExt = Math.max(probe.length * 1.5, 250);
    const k = solveBezierFactorForArcLength(paperInst, endInfo.initialControls, isStartSide, maxBezierExt);
    applyBezierExtension(paperInst, probe, isStartSide, k, endInfo.initialControls);
  };

  extendEnd(true);
  extendEnd(false);
  return { item, probe, isClosed: false, extendInfo: info, side: info.isStart ? 'start' : 'end' };
}

function collectProbeIntersections(paperInst, probeA, probeB) {
  const isCircA = Boolean(probeA.data?.isCircleEntity);
  const isCircB = Boolean(probeB.data?.isCircleEntity);
  const isEllA = Boolean(probeA.data?.isEllipseEntity);
  const isEllB = Boolean(probeB.data?.isEllipseEntity);
  let pts = [];

  if (isCircA && isCircB) {
    pts = intersectCircleCircle(paperInst, probeA, probeB);
  } else if (isEllA && isEllB) {
    pts = intersectEllipseEllipse(paperInst, probeA, probeB);
  } else if (isEllA) {
    pts = intersectEllipseWithPath(paperInst, probeA, probeB);
  } else if (isEllB) {
    pts = intersectEllipseWithPath(paperInst, probeB, probeA);
  } else if (isCircA) {
    pts = intersectCircleWithPath(paperInst, probeA, probeB);
  } else if (isCircB) {
    pts = intersectCircleWithPath(paperInst, probeB, probeA);
  } else {
    pts = probeA.getIntersections(probeB).map((loc) => loc.point.clone());
  }

  const unique = [];
  pts.forEach((pt) => {
    if (!unique.some((u) => u.getDistance(pt) <= EPS)) {
      unique.push(pt);
    }
  });
  return unique;
}

function resolveArcTrimExtendCandidates(paperInst, item, vertexPt, hitPt, { allowExtend = true, allowTrim = true } = {}) {
  const { centerPt, radius, startAngle, endAngle, anticlockwise } = item.data;
  const vAngle = ArcEntity.normalizeAngle(Math.atan2(vertexPt.y - centerPt.y, vertexPt.x - centerPt.x) * (180 / Math.PI));
  const hAngle = ArcEntity.normalizeAngle(Math.atan2(hitPt.y - centerPt.y, hitPt.x - centerPt.x) * (180 / Math.PI));
  const sweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const vOff = ArcEntity.computeSweep(startAngle, vAngle, anticlockwise);
  const hOff = ArcEntity.computeSweep(startAngle, hAngle, anticlockwise);

  if (vOff <= sweep + 1e-3) {
    if (!allowTrim) {
      return [{ mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 }];
    }
    let nextStart = startAngle;
    let nextEnd = endAngle;
    let rubberStart = startAngle;
    let rubberEnd = endAngle;
    if (hOff <= vOff) {
      nextEnd = vAngle;
      rubberStart = vAngle;
      rubberEnd = endAngle;
    } else {
      nextStart = vAngle;
      rubberStart = startAngle;
      rubberEnd = vAngle;
    }
    const nextSweep = ArcEntity.computeSweep(nextStart, nextEnd, anticlockwise);
    if (nextSweep < 1e-3 || nextSweep > 360 - 1e-3) return [];
    return [{
      endBias: 0,
      mutation: {
        kind: 'arc',
        opKind: 'trim',
        entity: BaseEntity.fromItem(item) || item,
        initialArcState: { center: centerPt.clone(), radius, startAngle, endAngle, anticlockwise: Boolean(anticlockwise) },
        finalArcState: { center: centerPt.clone(), radius, startAngle: nextStart, endAngle: nextEnd, anticlockwise: Boolean(anticlockwise) },
        rubberArcState: { center: centerPt.clone(), radius, startAngle: rubberStart, endAngle: rubberEnd, anticlockwise: Boolean(anticlockwise) }
      }
    }];
  }

  if (!allowExtend) {
    return [{ mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 }];
  }

  const startPt = ArcEntity._pointOnCircle(centerPt, radius, startAngle, paperInst.Point);
  const endPt = ArcEntity._pointOnCircle(centerPt, radius, endAngle, paperInst.Point);
  const distHitStart = startPt.getDistance(hitPt);
  const distHitEnd = endPt.getDistance(hitPt);

  const results = [];
  const options = [
    { isStart: true, nextStart: vAngle, nextEnd: endAngle, rubberStart: vAngle, rubberEnd: startAngle, endBias: distHitStart },
    { isStart: false, nextStart: startAngle, nextEnd: vAngle, rubberStart: endAngle, rubberEnd: vAngle, endBias: distHitEnd }
  ];

  options.forEach((opt) => {
    const nextSweep = ArcEntity.computeSweep(opt.nextStart, opt.nextEnd, anticlockwise);
    if (nextSweep >= 1e-3 && nextSweep <= 360 - 1e-3) {
      results.push({
        endBias: opt.endBias,
        mutation: {
          kind: 'arc',
          opKind: 'extend',
          entity: BaseEntity.fromItem(item) || item,
          initialArcState: { center: centerPt.clone(), radius, startAngle, endAngle, anticlockwise: Boolean(anticlockwise) },
          finalArcState: { center: centerPt.clone(), radius, startAngle: opt.nextStart, endAngle: opt.nextEnd, anticlockwise: Boolean(anticlockwise) },
          rubberArcState: { center: centerPt.clone(), radius, startAngle: opt.rubberStart, endAngle: opt.rubberEnd, anticlockwise: Boolean(anticlockwise) }
        }
      });
    }
  });

  return results;
}

function resolveEllipticalArcTrimExtendCandidates(paperInst, item, vertexPt, hitPt, { allowExtend = true, allowTrim = true } = {}) {
  const { centerPt, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = item.data;
  const vAngle = EllipticalArcEntity.parametricAngleOfPoint(centerPt, radiusX, radiusY, rotationAngle, vertexPt);
  const hAngle = EllipticalArcEntity.parametricAngleOfPoint(centerPt, radiusX, radiusY, rotationAngle, hitPt);
  const sweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
  const vOff = EllipticalArcEntity.computeSweep(startAngle, vAngle, anticlockwise);
  const hOff = EllipticalArcEntity.computeSweep(startAngle, hAngle, anticlockwise);

  if (vOff <= sweep + 1e-3) {
    if (!allowTrim) {
      return [{ mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 }];
    }
    let nextStart = startAngle;
    let nextEnd = endAngle;
    let rubberStart = startAngle;
    let rubberEnd = endAngle;
    if (hOff <= vOff) {
      nextEnd = vAngle;
      rubberStart = vAngle;
      rubberEnd = endAngle;
    } else {
      nextStart = vAngle;
      rubberStart = startAngle;
      rubberEnd = vAngle;
    }
    const nextSweep = EllipticalArcEntity.computeSweep(nextStart, nextEnd, anticlockwise);
    if (nextSweep < 1e-3 || nextSweep > 360 - 1e-3) return [];
    return [{
      endBias: 0,
      mutation: {
        kind: 'ellipticalArc',
        opKind: 'trim',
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
    }];
  }

  if (!allowExtend) {
    return [{ mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 }];
  }

  const startPt = EllipticalArcEntity.pointOnEllipse(centerPt, radiusX, radiusY, rotationAngle, startAngle, paperInst.Point);
  const endPt = EllipticalArcEntity.pointOnEllipse(centerPt, radiusX, radiusY, rotationAngle, endAngle, paperInst.Point);
  const distHitStart = startPt.getDistance(hitPt);
  const distHitEnd = endPt.getDistance(hitPt);

  const results = [];
  const options = [
    { isStart: true, nextStart: vAngle, nextEnd: endAngle, rubberStart: vAngle, rubberEnd: startAngle, endBias: distHitStart },
    { isStart: false, nextStart: startAngle, nextEnd: vAngle, rubberStart: endAngle, rubberEnd: vAngle, endBias: distHitEnd }
  ];

  options.forEach((opt) => {
    const nextSweep = EllipticalArcEntity.computeSweep(opt.nextStart, opt.nextEnd, anticlockwise);
    if (nextSweep >= 1e-3 && nextSweep <= 360 - 1e-3) {
      results.push({
        endBias: opt.endBias,
        mutation: {
          kind: 'ellipticalArc',
          opKind: 'extend',
          entity: BaseEntity.fromItem(item) || item,
          initialArcState: {
            center: centerPt.clone(), radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise: Boolean(anticlockwise)
          },
          finalArcState: {
            center: centerPt.clone(), radiusX, radiusY, rotationAngle, startAngle: opt.nextStart, endAngle: opt.nextEnd, anticlockwise: Boolean(anticlockwise)
          },
          rubberArcState: {
            center: centerPt.clone(), radiusX, radiusY, rotationAngle, startAngle: opt.rubberStart, endAngle: opt.rubberEnd, anticlockwise: Boolean(anticlockwise)
          }
        }
      });
    }
  });

  return results;
}

function extractPathSubSegments(paperInst, basePath, fromOffset, toOffset, startSnapPt = null, endSnapPt = null) {
  const startOff = Math.max(0, Math.min(fromOffset, toOffset));
  const endOff = Math.min(basePath.length, Math.max(fromOffset, toOffset));
  if (endOff - startOff <= 1e-5) return [];

  const temp = basePath.clone({ insert: false });
  try {
    if (endOff < temp.length - 1e-5) {
      const locEnd = temp.getLocationAt(endOff);
      if (locEnd) {
        const tail = temp.splitAt(locEnd);
        if (tail) tail.remove();
      }
    }
    let slice = temp;
    if (startOff > 1e-5) {
      const locStart = temp.getLocationAt(startOff);
      if (locStart) {
        slice = temp.splitAt(locStart);
        temp.remove();
      }
    }
    if (!slice || !Array.isArray(slice.segments) || slice.segments.length < 2) {
      slice?.remove?.();
      return [];
    }
    if (startSnapPt) slice.firstSegment.point = startSnapPt.clone();
    if (endSnapPt) slice.lastSegment.point = endSnapPt.clone();
    const segs = cloneSegments(slice);
    slice.remove();
    return segs;
  } catch (_) {
    temp?.remove?.();
    return [];
  }
}

function findAllLocationsNearPoint(paperInst, probe, targetPt, minOrig, maxOrig, tol = 0.15) {
  // Si targetPt coincide con un extremo original de la entidad, evitar duplicar offsets
  // entre el tramo original y el tramo extendido
  const startPt = probe.getLocationAt(minOrig)?.point;
  const endPt = probe.getLocationAt(maxOrig)?.point;
  if (startPt && startPt.getDistance(targetPt) <= 1e-3) {
    return [minOrig];
  }
  if (endPt && endPt.getDistance(targetPt) <= 1e-3) {
    return [maxOrig];
  }

  const offsets = [];
  const pushOffset = (off) => {
    if (typeof off === 'number' && !offsets.some((o) => Math.abs(o - off) <= 1e-2)) {
      offsets.push(off);
    }
  };

  // 1. Evaluar explícitamente el tramo extendido inicial [0, minOrig]
  if (minOrig > 1e-4) {
    const startSlice = extractPathSubSegments(paperInst, probe, 0, minOrig);
    if (startSlice.length >= 2) {
      const startPath = new paperInst.Path({ segments: startSlice, closed: false, insert: false });
      const loc = startPath.getNearestLocation(targetPt);
      if (loc && loc.point.getDistance(targetPt) <= tol) {
        pushOffset(loc.offset);
      }
      startPath.remove();
    }
  }

  // 2. Evaluar explícitamente el tramo extendido final [maxOrig, probe.length]
  if (probe.length - maxOrig > 1e-4) {
    const endSlice = extractPathSubSegments(paperInst, probe, maxOrig, probe.length);
    if (endSlice.length >= 2) {
      const endPath = new paperInst.Path({ segments: endSlice, closed: false, insert: false });
      const loc = endPath.getNearestLocation(targetPt);
      if (loc && loc.point.getDistance(targetPt) <= tol) {
        pushOffset(maxOrig + loc.offset);
      }
      endPath.remove();
    }
  }

  // 3. Fallback general (incluye tramo interior [minOrig, maxOrig] para recorte)
  const nearest = probe.getNearestLocation(targetPt);
  if (nearest && nearest.point.getDistance(targetPt) <= tol) {
    pushOffset(nearest.offset);
  }

  return offsets;
}

function buildSinglePathTrimExtendMutation(paperInst, item, probe, vOff, hOff, vertexPt, hitPt, { allowExtend = true, allowTrim = true } = {}) {
  const initialSegments = cloneSegments(item);
  const startPt = item.firstSegment.point;
  const endPt = item.lastSegment.point;

  // Si el vértice ya coincide con el extremo elegido de la entidad (ej. curvas nacidas de un Split),
  // la entidad ya termina exactamente en el vértice: no recortar ni extender
  const endpointSnapTol = 1e-3;
  if (vertexPt.getDistance(startPt) <= endpointSnapTol || vertexPt.getDistance(endPt) <= endpointSnapTol) {
    const matchedEnd = vertexPt.getDistance(startPt) <= endpointSnapTol ? startPt : endPt;
    return { mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: matchedEnd.getDistance(hitPt) };
  }

  const origStartLoc = probe.getNearestLocation(startPt);
  const origEndLoc = probe.getNearestLocation(endPt);
  if (!origStartLoc || !origEndLoc) return null;

  const minOrig = Math.min(origStartLoc.offset, origEndLoc.offset);
  const maxOrig = Math.max(origStartLoc.offset, origEndLoc.offset);
  const isReversed = origStartLoc.offset > origEndLoc.offset;

  const working = probe.clone({ insert: false });
  const tol = 1e-4;

  // Caso 1: el vértice cae DENTRO del trazado original -> recortar el lado opuesto al hit
  if (vOff >= minOrig - tol && vOff <= maxOrig + tol) {
    if (!allowTrim) {
      return { mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 };
    }
    const keepBeforeV = hOff <= vOff;
    const cutStart = keepBeforeV ? minOrig : vOff;
    const cutEnd = keepBeforeV ? vOff : maxOrig;
    const rubberSegments = keepBeforeV
      ? extractPathSubSegments(paperInst, probe, vOff, maxOrig, vertexPt, null)
      : extractPathSubSegments(paperInst, probe, minOrig, vOff, null, vertexPt);

    if (cutEnd < working.length - tol) {
      const rightPart = working.splitAt(working.getLocationAt(cutEnd));
      if (rightPart) rightPart.remove();
    }
    if (cutStart > tol) {
      const kept = working.splitAt(working.getLocationAt(cutStart));
      working.remove();
      if (!kept) return null;
      if (keepBeforeV) {
        kept.lastSegment.point = vertexPt.clone();
        kept.lastSegment.handleOut.set(0, 0);
      } else {
        kept.firstSegment.point = vertexPt.clone();
        kept.firstSegment.handleIn.set(0, 0);
      }
      const finalSegments = cloneSegments(kept);
      kept.remove();
      return { mutation: { kind: 'path', opKind: 'trim', entity: BaseEntity.fromItem(item) || item, initialSegments, finalSegments, rubberSegments }, endBias: 0 };
    }

    if (keepBeforeV) {
      working.lastSegment.point = vertexPt.clone();
      working.lastSegment.handleOut.set(0, 0);
    } else {
      working.firstSegment.point = vertexPt.clone();
      working.firstSegment.handleIn.set(0, 0);
    }
    const finalSegments = cloneSegments(working);
    working.remove();
    return { mutation: { kind: 'path', opKind: 'trim', entity: BaseEntity.fromItem(item) || item, initialSegments, finalSegments, rubberSegments }, endBias: 0 };
  }

  // Caso 2: el vértice cae FUERA del trazado original -> extender el extremo correspondiente hasta vertexPt
  if (!allowExtend) {
    return { mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 };
  }
  const extendsStart = isReversed ? (vOff > maxOrig) : (vOff < minOrig);
  const segsBefore = item.segments.length;
  const segsProbe = working.segments.length;

  if (extendsStart) {
    const origAnchorPt = probe.getLocationAt(minOrig)?.point || startPt;
    const rubberSegments = extractPathSubSegments(paperInst, probe, vOff, minOrig, vertexPt, origAnchorPt);
    // Si el probe insertó un vértice recto extra al inicio (Bézier recta/singular), conservar ese vértice recto en la misma entidad
    const addedExtraStart = segsProbe > segsBefore && working.segments[0].handleOut.isZero();
    const cutEndLoc = working.getLocationAt(maxOrig);
    if (cutEndLoc && maxOrig < working.length - tol) {
      const tail = working.splitAt(cutEndLoc);
      if (tail) tail.remove();
    }
    const trimStartLoc = working.getLocationAt(vOff);
    let resultPath = working;
    if (trimStartLoc && vOff > tol) {
      resultPath = working.splitAt(trimStartLoc);
      working.remove();
    }
    if (!resultPath) return null;
    resultPath.firstSegment.point = vertexPt.clone();
    if (addedExtraStart) {
      resultPath.firstSegment.handleIn.set(0, 0);
      resultPath.firstSegment.handleOut.set(0, 0);
    }
    const finalSegments = cloneSegments(resultPath);
    resultPath.remove();
    return { mutation: { kind: 'path', opKind: 'extend', entity: BaseEntity.fromItem(item) || item, initialSegments, finalSegments, rubberSegments }, endBias: startPt.getDistance(hitPt) };
  }

  const origAnchorPt = probe.getLocationAt(maxOrig)?.point || endPt;
  const rubberSegments = extractPathSubSegments(paperInst, probe, maxOrig, vOff, origAnchorPt, vertexPt);
  const addedExtraEnd = segsProbe > segsBefore && working.segments[segsProbe - 1].handleIn.isZero();
  const trimEndLoc = working.getLocationAt(Math.min(vOff, working.length));
  if (trimEndLoc && vOff < working.length - tol) {
    const tail = working.splitAt(trimEndLoc);
    if (tail) tail.remove();
  }
  let resultPath = working;
  if (minOrig > tol) {
    const startLoc = working.getLocationAt(minOrig);
    if (startLoc) {
      resultPath = working.splitAt(startLoc);
      working.remove();
    }
  }
  if (!resultPath) return null;
  resultPath.lastSegment.point = vertexPt.clone();
  if (addedExtraEnd) {
    resultPath.lastSegment.handleIn.set(0, 0);
    resultPath.lastSegment.handleOut.set(0, 0);
  }
  const finalSegments = cloneSegments(resultPath);
  resultPath.remove();
  return { mutation: { kind: 'path', opKind: 'extend', entity: BaseEntity.fromItem(item) || item, initialSegments, finalSegments, rubberSegments }, endBias: endPt.getDistance(hitPt) };
}

function resolvePathTrimExtendCandidates(paperInst, item, probe, vertexPt, hitPt, modeFlags) {
  const hLoc = probe.getNearestLocation(hitPt);
  if (!hLoc) return [];
  const origStartLoc = probe.getNearestLocation(item.firstSegment.point);
  const origEndLoc = probe.getNearestLocation(item.lastSegment.point);
  if (!origStartLoc || !origEndLoc) return [];
  const minOrig = Math.min(origStartLoc.offset, origEndLoc.offset);
  const maxOrig = Math.max(origStartLoc.offset, origEndLoc.offset);

  const vOffsets = findAllLocationsNearPoint(paperInst, probe, vertexPt, minOrig, maxOrig, 0.15);
  const results = [];
  vOffsets.forEach((vOff) => {
    const res = buildSinglePathTrimExtendMutation(paperInst, item, probe, vOff, hLoc.offset, vertexPt, hitPt, modeFlags);
    if (res) results.push(res);
  });
  return results;
}

function buildBSplineMutationFromState(paperInst, item, opKind, initialState, finalState, rubberSegments) {
  if (!finalState || !Array.isArray(finalState.controlPoints) || finalState.controlPoints.length < BSplineEntity.MIN_CONTROL_POINTS) {
    return null;
  }
  return {
    kind: 'bspline',
    opKind,
    entity: BaseEntity.fromItem(item) || item,
    initialState,
    finalState,
    rubberSegments
  };
}

function resolveBSplineTrimExtendCandidates(paperInst, item, probe, vertexPt, hitPt, { allowExtend = true, allowTrim = true } = {}) {
  const cps = item.data?.controlPoints;
  if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) return [];
  const knots = Array.isArray(item.data?.knots) ? item.data.knots.slice() : null;
  const initialState = {
    closed: false,
    controlPoints: cps.map((pt) => ({ x: Number(pt.x), y: Number(pt.y) })),
    knots
  };

  const startPt = item.firstSegment.point;
  const endPt = item.lastSegment.point;
  const endpointSnapTol = 1e-3;
  if (vertexPt.getDistance(startPt) <= endpointSnapTol || vertexPt.getDistance(endPt) <= endpointSnapTol) {
    const matchedEnd = vertexPt.getDistance(startPt) <= endpointSnapTol ? startPt : endPt;
    return [{ mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: matchedEnd.getDistance(hitPt) }];
  }

  const origStartLoc = probe.getNearestLocation(startPt);
  const origEndLoc = probe.getNearestLocation(endPt);
  const hLoc = probe.getNearestLocation(hitPt);
  if (!origStartLoc || !origEndLoc || !hLoc) return [];

  const minOrig = Math.min(origStartLoc.offset, origEndLoc.offset);
  const maxOrig = Math.max(origStartLoc.offset, origEndLoc.offset);
  const vOffsets = findAllLocationsNearPoint(paperInst, probe, vertexPt, minOrig, maxOrig, 0.15);
  const tol = 1e-4;
  const results = [];

  vOffsets.forEach((vOff) => {
    if (vOff >= minOrig - tol && vOff <= maxOrig + tol) {
      if (!allowTrim) {
        results.push({ mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 });
        return;
      }
      const keepBeforeV = hLoc.offset <= vOff;
      const uVertex = findClosestBSplineParam(cps, vertexPt, { closed: false, knots });
      const uStart = keepBeforeV ? 0 : uVertex;
      const uEnd = keepBeforeV ? uVertex : 1;
      const sliced = sliceBSpline(cps, uStart, uEnd, { closed: false, knots });
      if (!sliced?.controlPoints || sliced.controlPoints.length < BSplineEntity.MIN_CONTROL_POINTS) return;
      const finalState = {
        closed: false,
        controlPoints: sliced.controlPoints,
        knots: sliced.knots || null
      };
      const rubberSegments = keepBeforeV
        ? extractPathSubSegments(paperInst, probe, vOff, maxOrig, vertexPt, null)
        : extractPathSubSegments(paperInst, probe, minOrig, vOff, null, vertexPt);
      const mutation = buildBSplineMutationFromState(paperInst, item, 'trim', initialState, finalState, rubberSegments);
      if (mutation) results.push({ mutation, endBias: 0 });
      return;
    }

    if (!allowExtend) {
      results.push({ mutation: { kind: 'intact', entity: BaseEntity.fromItem(item) || item }, endBias: 0 });
      return;
    }

    const isReversed = origStartLoc.offset > origEndLoc.offset;
    const extendsStart = isReversed ? (vOff > maxOrig) : (vOff < minOrig);
    const origAnchorPt = extendsStart ? startPt : endPt;
    const dist = Math.max(0, Math.abs(extendsStart ? (minOrig - vOff) : (vOff - maxOrig)));
    const extendInfo = computeBSplineExtendInfo(paperInst, item, origAnchorPt, { forceIsStart: extendsStart });
    if (!extendInfo) return;

    const extState = computeBSplineExtensionState(extendInfo, 'smooth', dist, { exactArcLength: true });
    const finalState = {
      closed: false,
      controlPoints: extState.controlPoints,
      knots: extState.knots || null
    };
    const rubberSegments = extendsStart
      ? extractPathSubSegments(paperInst, probe, vOff, minOrig, vertexPt, origAnchorPt)
      : extractPathSubSegments(paperInst, probe, maxOrig, vOff, origAnchorPt, vertexPt);
    const mutation = buildBSplineMutationFromState(paperInst, item, 'extend', initialState, finalState, rubberSegments);
    if (mutation) {
      results.push({ mutation, endBias: origAnchorPt.getDistance(hitPt) });
    }
  });

  return results;
}

function buildEntityMutationCandidates(paperInst, probeData, vertexPt, hitPt, modeFlags) {
  if (probeData.isClosed) {
    return [{ mutation: { kind: 'intact', entity: BaseEntity.fromItem(probeData.item) || probeData.item }, endBias: 0 }];
  }
  if (probeData.item.data?.isArcEntity) {
    return resolveArcTrimExtendCandidates(paperInst, probeData.item, vertexPt, hitPt, modeFlags);
  }
  if (probeData.item.data?.isEllipticalArcEntity) {
    return resolveEllipticalArcTrimExtendCandidates(paperInst, probeData.item, vertexPt, hitPt, modeFlags);
  }
  if (probeData.item.data?.isBSpline) {
    return resolveBSplineTrimExtendCandidates(paperInst, probeData.item, probeData.probe, vertexPt, hitPt, modeFlags);
  }
  return resolvePathTrimExtendCandidates(paperInst, probeData.item, probeData.probe, vertexPt, hitPt, modeFlags);
}

function solveBSplineSelfConnect(
  paperInst,
  item,
  firstTarget,
  secondTarget,
  { activeIndex = 0, allowExtend = true, allowTrim = true } = {}
) {
  const cps = item.data?.controlPoints;
  if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) {
    return { ok: false, error: 'noIntersection' };
  }
  if (!allowExtend && !allowTrim) {
    return { ok: false, error: 'operationDisabled' };
  }

  const knots = Array.isArray(item.data?.knots) ? item.data.knots.slice() : null;
  const initialState = {
    closed: false,
    controlPoints: cps.map((pt) => ({ x: Number(pt.x), y: Number(pt.y) })),
    knots
  };
  const domainEntity = BaseEntity.fromItem(item) || item;
  const probeData = buildVirtualProbe(paperInst, item, firstTarget.hitPoint);

  try {
    const probe = probeData.probe;
    const origStartLoc = probe.getNearestLocation(item.firstSegment.point);
    const origEndLoc = probe.getNearestLocation(item.lastSegment.point);
    if (!origStartLoc || !origEndLoc) {
      return { ok: false, error: 'noIntersection' };
    }

    const minOrig = Math.min(origStartLoc.offset, origEndLoc.offset);
    const maxOrig = Math.max(origStartLoc.offset, origEndLoc.offset);
    const origLen = Math.max(maxOrig - minOrig, EPS);
    const isReversed = origStartLoc.offset > origEndLoc.offset;
    const tol = 1e-4;
    const pairs = [];

    const pushPair = (o1, o2, pt) => {
      const startOff = Math.min(o1, o2);
      const endOff = Math.max(o1, o2);
      if (endOff - startOff <= 1e-3) return;
      if (pairs.some((p) => Math.abs(p.o1 - startOff) <= 1e-2 && Math.abs(p.o2 - endOff) <= 1e-2)) return;
      pairs.push({ o1: startOff, o2: endOff, point: pt.clone() });
    };

    const hits = typeof probe.getIntersections === 'function' ? (probe.getIntersections() || []) : [];
    hits.forEach((hit) => {
      const o1 = hit?.offset ?? hit?.location?.offset;
      const o2 = hit?.intersection?.offset ?? hit?.intersection?.location?.offset;
      const pt = hit?.point;
      if (Number.isFinite(o1) && Number.isFinite(o2) && pt) {
        pushPair(o1, o2, pt);
      }
    });

    if (item.firstSegment.point.getDistance(item.lastSegment.point) <= 1e-3) {
      const sharedPt = item.firstSegment.point.add(item.lastSegment.point).multiply(0.5);
      pushPair(minOrig, maxOrig, sharedPt);
    }

    if (pairs.length === 0) {
      return { ok: false, error: 'noIntersection' };
    }

    const candidates = [];
    pairs.forEach(({ o1, o2, point: vertexPt }) => {
      const inOrig1 = o1 >= minOrig - tol && o1 <= maxOrig + tol;
      const inOrig2 = o2 >= minOrig - tol && o2 <= maxOrig + tol;
      const needsTrim = inOrig1 || inOrig2;
      const needsExtend = !inOrig1 || !inOrig2;
      if ((needsTrim && !allowTrim) || (needsExtend && !allowExtend)) return;

      let workCps = initialState.controlPoints.map((pt) => ({ x: pt.x, y: pt.y }));
      let workKnots = initialState.knots ? initialState.knots.slice() : null;

      const rStart = Math.max(0, Math.min(1, (Math.max(o1, minOrig) - minOrig) / origLen));
      const rEnd = Math.max(0, Math.min(1, (Math.min(o2, maxOrig) - minOrig) / origLen));
      const uA = mapLengthRatioToBSplineParam(workCps, isReversed ? (1 - rEnd) : rStart, { closed: false, knots: workKnots });
      const uB = mapLengthRatioToBSplineParam(workCps, isReversed ? (1 - rStart) : rEnd, { closed: false, knots: workKnots });
      const uMin = Math.min(uA, uB);
      const uMax = Math.max(uA, uB);
      if (uMin > tol || uMax < 1 - tol) {
        const sliced = sliceBSpline(workCps, uMin, uMax, { closed: false, knots: workKnots });
        if (!sliced?.controlPoints || sliced.controlPoints.length < BSplineEntity.MIN_CONTROL_POINTS) return;
        workCps = sliced.controlPoints;
        workKnots = sliced.knots || null;
      }

      const extendSide = (forceIsStart, dist) => {
        if (dist <= tol) return true;
        const temp = BSplineEntity.create(workCps, { paper: paperInst, closed: false, knots: workKnots });
        if (!temp?.paperItem) return false;
        const anchor = forceIsStart ? temp.paperItem.firstSegment.point : temp.paperItem.lastSegment.point;
        const info = computeBSplineExtendInfo(paperInst, temp.paperItem, anchor, { forceIsStart });
        temp.paperItem.remove();
        if (!info) return false;
        const extState = computeBSplineExtensionState(info, 'smooth', dist, { exactArcLength: true });
        if (!extState?.controlPoints || extState.controlPoints.length < BSplineEntity.MIN_CONTROL_POINTS) return false;
        workCps = extState.controlPoints;
        workKnots = extState.knots || null;
        return true;
      };

      const extStartDist = o1 < minOrig - tol ? (minOrig - o1) : 0;
      const extEndDist = o2 > maxOrig + tol ? (o2 - maxOrig) : 0;
      if (!extendSide(isReversed ? false : true, extStartDist)) return;
      if (!extendSide(isReversed ? true : false, extEndDist)) return;

      const snapVertex = { x: Number(vertexPt.x), y: Number(vertexPt.y) };
      workCps[0] = { ...snapVertex };
      workCps[workCps.length - 1] = { ...snapVertex };

      const finalState = {
        closed: false,
        controlPoints: workCps,
        knots: workKnots
      };

      const rubberSegments = BSplineEntity._buildSegmentsFromControlPoints(
        paperInst,
        finalState.controlPoints,
        { closed: finalState.closed, knots: finalState.knots }
      );
      if (!Array.isArray(rubberSegments) || rubberSegments.length < 2) return;

      const dA = firstTarget?.hitPoint ? vertexPt.getDistance(firstTarget.hitPoint) : 0;
      const dB = secondTarget?.hitPoint ? vertexPt.getDistance(secondTarget.hitPoint) : 0;
      candidates.push({
        vertex: vertexPt,
        mutations: [{
          kind: 'bspline',
          opKind: needsExtend && !needsTrim ? 'extend' : 'trim',
          entity: domainEntity,
          initialState,
          finalState,
          rubberSegments,
          finalClosed: false
        }],
        score: dA * 0.5 + dB * 0.5
      });
    });

    if (candidates.length === 0) {
      return { ok: false, error: (!allowExtend || !allowTrim) ? 'operationDisabled' : 'noIntersection' };
    }

    candidates.sort((a, b) => a.score - b.score);
    const total = candidates.length;
    const normalizedIndex = ((activeIndex % total) + total) % total;
    const active = candidates[normalizedIndex];
    const alternatives = candidates
      .filter((_, idx) => idx !== normalizedIndex)
      .map(({ vertex, mutations }) => ({ vertex, mutations }));

    return {
      ok: true,
      vertex: active.vertex,
      mutations: active.mutations,
      alternatives,
      activeIndex: normalizedIndex,
      total
    };
  } finally {
    probeData.probe?.remove?.();
  }
}

function solveSelfConnect(
  paperInst,
  firstTarget,
  secondTarget,
  { activeIndex = 0, allowExtend = true, allowTrim = true } = {}
) {
  const item = BaseEntity.toPaperItem(firstTarget?.entity);
  if (!paperInst || !item) {
    return { ok: false, error: 'invalidSelection' };
  }
  if (isClosedEntity(item)) {
    return { ok: false, error: 'bothClosed' };
  }
  const domainEntity = BaseEntity.fromItem(item) || item;

  if (item.data?.isArcEntity) {
    if (!allowExtend) return { ok: false, error: 'operationDisabled' };
    const { centerPt, radius } = item.data;
    return {
      ok: true,
      vertex: centerPt.clone(),
      mutations: [{
        kind: 'arcToCircle',
        opKind: 'extend',
        entity: domainEntity,
        center: centerPt.clone(),
        radius
      }],
      alternatives: [],
      activeIndex: 0,
      total: 1
    };
  }

  if (item.data?.isEllipticalArcEntity) {
    if (!allowExtend) return { ok: false, error: 'operationDisabled' };
    const { centerPt, radiusX, radiusY, rotationAngle } = item.data;
    return {
      ok: true,
      vertex: centerPt.clone(),
      mutations: [{
        kind: 'ellipticalArcToEllipse',
        opKind: 'extend',
        entity: domainEntity,
        center: centerPt.clone(),
        radiusX,
        radiusY,
        rotationAngle: rotationAngle || 0
      }],
      alternatives: [],
      activeIndex: 0,
      total: 1
    };
  }

  if (item.data?.isBSpline) {
    return solveBSplineSelfConnect(paperInst, item, firstTarget, secondTarget, { activeIndex, allowExtend, allowTrim });
  }
  if (!allowExtend && !allowTrim) {
    return { ok: false, error: 'operationDisabled' };
  }

  const probeData = buildVirtualProbe(paperInst, item, firstTarget.hitPoint);
  try {
    const probe = probeData.probe;
    const origStartLoc = probe.getNearestLocation(item.firstSegment.point);
    const origEndLoc = probe.getNearestLocation(item.lastSegment.point);
    if (!origStartLoc || !origEndLoc) {
      return { ok: false, error: 'noIntersection' };
    }

    const minOrig = Math.min(origStartLoc.offset, origEndLoc.offset);
    const maxOrig = Math.max(origStartLoc.offset, origEndLoc.offset);
    const tol = 1e-4;
    const pairs = [];

    const pushPair = (o1, o2, pt) => {
      const startOff = Math.min(o1, o2);
      const endOff = Math.max(o1, o2);
      if (endOff - startOff <= 1e-3) return;
      if (pairs.some((p) => Math.abs(p.o1 - startOff) <= 1e-2 && Math.abs(p.o2 - endOff) <= 1e-2)) return;
      pairs.push({ o1: startOff, o2: endOff, point: pt.clone() });
    };

    const hits = typeof probe.getIntersections === 'function' ? (probe.getIntersections() || []) : [];
    hits.forEach((hit) => {
      const o1 = hit?.offset ?? hit?.location?.offset;
      const o2 = hit?.intersection?.offset ?? hit?.intersection?.location?.offset;
      const pt = hit?.point;
      if (Number.isFinite(o1) && Number.isFinite(o2) && pt) {
        pushPair(o1, o2, pt);
      }
    });

    if (item.firstSegment.point.getDistance(item.lastSegment.point) <= 1e-3) {
      const sharedPt = item.firstSegment.point.add(item.lastSegment.point).multiply(0.5);
      pushPair(minOrig, maxOrig, sharedPt);
    }

    if (pairs.length === 0) {
      return { ok: false, error: 'noIntersection' };
    }

    const initialSegments = cloneSegments(item);
    const domainEntity = BaseEntity.fromItem(item) || item;
    const candidates = [];

    pairs.forEach(({ o1, o2, point: vertexPt }) => {
      const inOrig1 = o1 >= minOrig - tol && o1 <= maxOrig + tol;
      const inOrig2 = o2 >= minOrig - tol && o2 <= maxOrig + tol;
      const needsTrim = inOrig1 || inOrig2;
      const needsExtend = !inOrig1 || !inOrig2;
      if ((needsTrim && !allowTrim) || (needsExtend && !allowExtend)) return;

      const loopSegs = extractPathSubSegments(paperInst, probe, o1, o2, vertexPt, vertexPt);
      if (loopSegs.length < 2) return;

      // Fusionar el vértice de cierre para no duplicar el último punto sobre el primero
      const lastSeg = loopSegs[loopSegs.length - 1];
      if (loopSegs.length >= 3 && loopSegs[0].point.getDistance(lastSeg.point) <= 1e-3) {
        loopSegs[0].handleIn = lastSeg.handleIn.clone();
        loopSegs.pop();
      }

      const dA = firstTarget?.hitPoint ? vertexPt.getDistance(firstTarget.hitPoint) : 0;
      const dB = secondTarget?.hitPoint ? vertexPt.getDistance(secondTarget.hitPoint) : 0;
      candidates.push({
        vertex: vertexPt,
        mutations: [{
          kind: 'path',
          opKind: needsExtend && !needsTrim ? 'extend' : 'trim',
          entity: domainEntity,
          initialSegments,
          finalSegments: loopSegs,
          initialClosed: Boolean(item.closed),
          finalClosed: true,
          rubberSegments: loopSegs
        }],
        score: dA * 0.5 + dB * 0.5
      });
    });

    if (candidates.length === 0) {
      return { ok: false, error: (!allowExtend || !allowTrim) ? 'operationDisabled' : 'noIntersection' };
    }

    candidates.sort((a, b) => a.score - b.score);
    const total = candidates.length;
    const normalizedIndex = ((activeIndex % total) + total) % total;
    const active = candidates[normalizedIndex];
    const alternatives = candidates
      .filter((_, idx) => idx !== normalizedIndex)
      .map(({ vertex, mutations }) => ({ vertex, mutations }));

    return {
      ok: true,
      vertex: active.vertex,
      mutations: active.mutations,
      alternatives,
      activeIndex: normalizedIndex,
      total
    };
  } finally {
    probeData.probe?.remove?.();
  }
}

export function solveConnectOperation(
  paperInst,
  firstTarget,
  secondTarget,
  { activeIndex = 0, allowExtend = true, allowTrim = true } = {}
) {
  const itemA = BaseEntity.toPaperItem(firstTarget?.entity);
  const itemB = BaseEntity.toPaperItem(secondTarget?.entity);
  if (!paperInst || !itemA || !itemB) {
    return { ok: false, error: 'invalidSelection' };
  }

  if (itemA === itemB) {
    return solveSelfConnect(paperInst, firstTarget, secondTarget, { activeIndex, allowExtend, allowTrim });
  }

  if (isClosedEntity(itemA) && isClosedEntity(itemB)) {
    return { ok: false, error: 'bothClosed' };
  }

  if (!allowExtend && !allowTrim) {
    return { ok: false, error: 'operationDisabled' };
  }

  const probeA = buildVirtualProbe(paperInst, itemA, firstTarget.hitPoint);
  const probeB = buildVirtualProbe(paperInst, itemB, secondTarget.hitPoint);

  try {
    const intersections = collectProbeIntersections(paperInst, probeA.probe, probeB.probe);
    const closedA = probeA.isClosed;
    const closedB = probeB.isClosed;

    // Inyectar extremos compartidos entre entidades abiertas (ej. curvas nacidas de un Split o gota cerrada en 2 tramos)
    // para evitar que la extrapolación cúbica de Paper.js omita el vértice exacto
    if (!closedA && !closedB) {
      const endsA = [itemA.firstSegment?.point, itemA.lastSegment?.point].filter(Boolean);
      const endsB = [itemB.firstSegment?.point, itemB.lastSegment?.point].filter(Boolean);
      endsA.forEach((ptA) => {
        endsB.forEach((ptB) => {
          if (ptA.getDistance(ptB) <= 1e-3) {
            const sharedPt = ptA.add(ptB).multiply(0.5);
            if (!intersections.some((u) => u.getDistance(sharedPt) <= 1e-3)) {
              intersections.push(sharedPt);
            }
          }
        });
      });
    }

    if (intersections.length === 0) {
      return { ok: false, error: 'noIntersection' };
    }

    const candidates = [];
    const modeFlags = { allowExtend, allowTrim };

    for (let i = 0; i < intersections.length; i++) {
      const cand = intersections[i];
      const candidatesA = buildEntityMutationCandidates(paperInst, probeA, cand, firstTarget.hitPoint, modeFlags);
      const candidatesB = buildEntityMutationCandidates(paperInst, probeB, cand, secondTarget.hitPoint, modeFlags);

      candidatesA.forEach((candA) => {
        candidatesB.forEach((candB) => {
          const mutationA = candA.mutation;
          const mutationB = candB.mutation;
          const aAtEnd = cand.getDistance(itemA.firstSegment.point) <= 1e-3 || cand.getDistance(itemA.lastSegment.point) <= 1e-3;
          const bAtEnd = cand.getDistance(itemB.firstSegment.point) <= 1e-3 || cand.getDistance(itemB.lastSegment.point) <= 1e-3;
          const bothMeetAtVertex = aAtEnd && bAtEnd;
          const hasEffectiveChange = (mutationA && mutationA.kind !== 'intact') || (mutationB && mutationB.kind !== 'intact') || bothMeetAtVertex;
          if (mutationA && mutationB && hasEffectiveChange) {
            const dA = cand.getDistance(firstTarget.hitPoint) + candA.endBias * 1.5;
            const dB = cand.getDistance(secondTarget.hitPoint) + candB.endBias * 1.5;
            let score;
            if (closedA && !closedB) {
              score = dA * 100 + dB;
            } else if (closedB && !closedA) {
              score = dB * 100 + dA;
            } else {
              score = dA * 0.4 + dB * 0.6;
            }
            candidates.push({
              vertex: cand,
              mutations: [mutationA, mutationB],
              score
            });
          }
        });
      });
    }

    if (candidates.length === 0) {
      return { ok: false, error: (!allowExtend || !allowTrim) ? 'operationDisabled' : 'noIntersection' };
    }

    candidates.sort((a, b) => a.score - b.score);
    const total = candidates.length;
    const normalizedIndex = ((activeIndex % total) + total) % total;
    const active = candidates[normalizedIndex];
    const alternatives = candidates
      .filter((_, idx) => idx !== normalizedIndex)
      .map(({ vertex, mutations }) => ({ vertex, mutations }));

    return {
      ok: true,
      vertex: active.vertex,
      mutations: active.mutations,
      alternatives,
      activeIndex: normalizedIndex,
      total
    };
  } finally {
    probeA.probe?.remove?.();
    probeB.probe?.remove?.();
  }
}
