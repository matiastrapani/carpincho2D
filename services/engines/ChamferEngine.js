/**
 * services/engines/ChamferEngine.js
 * Motor geométrico puro para calcular chaflanes (biseles rectos) entre dos entidades
 * (líneas, polilíneas, curvas, arcos circulares y arcos elípticos).
 */

import { BaseEntity } from '../../entities/BaseEntity.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../entities/EllipticalArcEntity.js';
import {
  isClosedEntity,
  solveConnectOperation
} from './ConnectEngine.js';
import { intersectEllipseWithPath } from './EllipseIntersectionMath.js';

const EPS = 1e-4;
const FAR_EXTENSION = 1e5;

function cloneSegments(path) {
  return path.segments.map((s) => ({
    point: s.point.clone(),
    handleIn: s.handleIn.clone(),
    handleOut: s.handleOut.clone()
  }));
}

function buildResultPathFromMutation(paperInst, item, mutation) {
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

function extendPathTailBeyondFarEnd(paperInst, resPath, vertexAtStart) {
  // Prolonga tangencialmente en línea recta más allá del extremo opuesto al vértice
  // sin modificar los handles de Bézier existentes
  const extPath = resPath.clone({ insert: false });
  if (extPath.segments.length < 2) return extPath;

  if (vertexAtStart) {
    const lastIdx = extPath.segments.length - 1;
    const p1 = extPath.segments[lastIdx - 1].point;
    const p2 = extPath.segments[lastIdx].point;
    const rawTan = extPath.getTangentAt(extPath.length) || p2.subtract(p1);
    const tan = rawTan.length > 1e-8 ? rawTan.normalize() : new paperInst.Point(1, 0);
    const farPt = p2.add(tan.multiply(FAR_EXTENSION));
    extPath.addSegment(new paperInst.Segment(farPt));
  } else {
    const p0 = extPath.segments[0].point;
    const p1 = extPath.segments[1].point;
    const rawTan = extPath.getTangentAt(0) || p1.subtract(p0);
    const tan = rawTan.length > 1e-8 ? rawTan.normalize() : new paperInst.Point(1, 0);
    const farPt = p0.subtract(tan.multiply(FAR_EXTENSION));
    extPath.insertSegment(0, new paperInst.Segment(farPt));
  }
  return extPath;
}


function resolveArcLegOrientation(arcData, baseMutation, vertexPt, hitPt) {
  const { centerPt, startAngle, endAngle, anticlockwise } = arcData;
  const acw = Boolean(anticlockwise);
  // En ArcEntity.computeSweep: si anticlockwise=true, el ángulo decrece (-1); si false, crece (+1)
  const posStep = acw ? -1 : 1;
  const sweep = ArcEntity.computeSweep(startAngle, endAngle, acw);
  const vAngle = ArcEntity.normalizeAngle(
    Math.atan2(vertexPt.y - centerPt.y, vertexPt.x - centerPt.x) * (180 / Math.PI)
  );

  const vFromStart = ArcEntity.computeSweep(startAngle, vAngle, acw);
  // ConnectEngine ya dejó uno de los extremos de finalArcState exactamente en vAngle.
  // El avance válido para el chaflán va siempre desde ese extremo (vAngle) hacia el otro extremo de finalArcState.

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

function buildLegTrack(paperInst, item, baseMutation, vertexPt, hitPt) {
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

export function evaluateLegAtDistance(paperInst, leg, distance) {
  const { item, isClosed, trackPath, extendedTrackPath, vertexPt, availableLength } = leg;
  const dist = Math.max(0, distance);

  // Distancia 0: equivale exactamente a conectar hasta el vértice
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

  if (isClosed) {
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

  if (item.data?.isArcEntity) {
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
      // Igual que en curvas/líneas: al pasar el extremo opuesto, la entidad original queda intacta
      // y se extiende en rojo desde el extremo opuesto al vértice hacia afuera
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
    // La rubber cubre exactamente desde el extremo original del lado del vértice hasta cutAng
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

  if (item.data?.isEllipticalArcEntity) {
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

  // Trazado general (línea, polilínea, Bézier, Spline)
  // Si dist <= availableLength -> el corte cae dentro de la entidad conectada al vértice (solución válida).
  // Si dist > availableLength -> sobrepasa el extremo opuesto: NO se recorta, se extiende en sentido contrario (visualmente inválida = rubber roja).
  const initialSegments = cloneSegments(item);
  const exceedsEntity = dist > availableLength + EPS;
  const isValid = !exceedsEntity;

  const targetOffset = leg.vertexAtStart
    ? Math.min(dist, extendedTrackPath.length - EPS)
    : Math.max(EPS, extendedTrackPath.length - dist);
  const loc = extendedTrackPath.getLocationAt(Math.max(0, Math.min(extendedTrackPath.length, targetOffset)));
  const cutPt = loc ? loc.point.clone() : vertexPt.clone();

  if (exceedsEntity) {
    // Extensión en sentido contrario: la entidad original queda intacta y se prolonga tangencialmente
    // desde su extremo opuesto al vértice hasta cutPt (rubber roja)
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

  // Caso válido (dist <= availableLength): construir entidad final desde el extremo opuesto hasta cutPt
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

  // Determinar si cutPt cae sobre la entidad original (trim: se quita TODO desde el extremo descartado hasta cutPt)
  // o fuera de la entidad original (extend: se extiende desde el extremo original hacia el vértice hasta cutPt)
  const origNearest = item.getNearestLocation(cutPt);
  const isOnOriginal = origNearest && origNearest.point.getDistance(cutPt) <= 1e-2;
  const opKind = isOnOriginal ? 'trim' : 'extend';

  // Extremo original del lado del vértice (el que se recorta por completo o desde donde se extiende)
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

export function buildSubPathSegmentsBetweenPoints(paperInst, basePath, ptA, ptB) {
  if (!basePath || !ptA || !ptB || ptA.getDistance(ptB) <= EPS) return [];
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
  if (endOff - startOff <= EPS) return [];

  const temp = basePath.clone({ insert: false });
  try {
    if (endOff < temp.length - EPS) {
      const tail = temp.splitAt(temp.getLocationAt(endOff));
      if (tail) tail.remove();
    }
    let slice = temp;
    if (startOff > EPS) {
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

export function prepareChamferCorner(paperInst, firstTarget, secondTarget, activeIndex = 0) {
  const connectSol = solveConnectOperation(paperInst, firstTarget, secondTarget, {
    activeIndex,
    allowExtend: true,
    allowTrim: true
  });
  if (!connectSol?.ok) {
    return { ok: false, error: connectSol?.error || 'noIntersection' };
  }

  const itemA = BaseEntity.toPaperItem(firstTarget.entity);
  const itemB = BaseEntity.toPaperItem(secondTarget.entity);
  const [mutA, mutB] = connectSol.mutations;

  const legA = buildLegTrack(paperInst, itemA, mutA, connectSol.vertex, firstTarget.hitPoint);
  const legB = buildLegTrack(paperInst, itemB, mutB, connectSol.vertex, secondTarget.hitPoint);
  if (!legA || !legB) {
    legA?.trackPath?.remove?.();
    legA?.extendedTrackPath?.remove?.();
    legB?.trackPath?.remove?.();
    legB?.extendedTrackPath?.remove?.();
    return { ok: false, error: 'noIntersection' };
  }

  const sampleStep = Math.max(1e-3, Math.min(1, legA.availableLength * 0.25, legB.availableLength * 0.25));
  const ptA1 = evaluateLegAtDistance(paperInst, legA, sampleStep).cutPt;
  const ptB1 = evaluateLegAtDistance(paperInst, legB, sampleStep).cutPt;
  const dirA = ptA1.subtract(connectSol.vertex);
  const dirB = ptB1.subtract(connectSol.vertex);
  const unitA = dirA.length > 1e-6 ? dirA.normalize() : new paperInst.Point(1, 0);
  const unitB = dirB.length > 1e-6 ? dirB.normalize() : new paperInst.Point(0, 1);

  return {
    ok: true,
    vertex: connectSol.vertex.clone(),
    total: connectSol.total,
    activeIndex: connectSol.activeIndex,
    legA,
    legB,
    unitA,
    unitB,
    dispose() {
      legA.trackPath?.remove?.();
      if (legA.extendedTrackPath !== legA.trackPath) legA.extendedTrackPath?.remove?.();
      legB.trackPath?.remove?.();
      if (legB.extendedTrackPath !== legB.trackPath) legB.extendedTrackPath?.remove?.();
    }
  };
}

export function computeChamferDistanceFromCursor(corner, cursorPt) {
  if (!corner?.ok || !cursorPt) return 0;
  const { vertex, legA, legB, unitA, unitB } = corner;
  const rel = cursorPt.subtract(vertex);

  // Bisectriz de la V (hacia el interior del ángulo donde viven ambas ramas)
  let bisector = unitA.add(unitB);
  if (bisector.length <= 1e-6) {
    bisector = new vertex.constructor(-unitA.y, unitA.x);
  } else {
    bisector = bisector.normalize();
  }

  // Si el cursor está detrás del vértice (sobrepasó el 0), clampa a 0 (= Conectar)
  const projOnBisector = rel.dot(bisector);
  if (projOnBisector <= 0) {
    return 0;
  }

  // Proyectar sobre la rama más cercana (incluyendo su extensión contraria)
  const pathA = legA.extendedTrackPath;
  const pathB = legB.extendedTrackPath;
  const locA = pathA.getNearestLocation(cursorPt);
  const locB = pathB.getNearestLocation(cursorPt);
  const distToA = locA ? locA.point.getDistance(cursorPt) : Infinity;
  const distToB = locB ? locB.point.getDistance(cursorPt) : Infinity;

  let projBranchDist = 0;
  if (distToA <= distToB && locA) {
    projBranchDist = Math.max(0, legA.vertexAtStart ? locA.offset : (pathA.length - locA.offset));
  } else if (locB) {
    projBranchDist = Math.max(0, legB.vertexAtStart ? locB.offset : (pathB.length - locB.offset));
  }

  // Dentro de la V: combinar suavemente con la bisectriz para que en líneas sea exacto
  // y en arcos curvos (lentes/ojos) no salte al cruzar el ecuador
  const crossAB = unitA.cross(unitB);
  const crossARel = unitA.cross(rel);
  const crossRelB = rel.cross(unitB);
  const insideV = Math.abs(crossAB) > 1e-5 &&
    (crossAB > 0 ? (crossARel >= 0 && crossRelB >= 0) : (crossARel <= 0 && crossRelB <= 0));

  if (insideV) {
    const cosHalf = Math.max(0.15, Math.abs(unitA.dot(bisector)));
    const bisectorDist = projOnBisector / cosHalf;
    const isCurved = Boolean(legA.item?.data?.isArcEntity || legB.item?.data?.isArcEntity ||
      legA.item?.data?.isEllipticalArcEntity || legB.item?.data?.isEllipticalArcEntity);
    return isCurved ? Math.max(bisectorDist, projBranchDist) : bisectorDist;
  }

  return projBranchDist;
}

function computeLegTangentTowardVertex(paperInst, leg, distance) {
  const d = Math.max(0, distance);
  const epsStep = Math.max(1e-3, Math.min(0.25, leg.availableLength * 0.05 || 0.25));
  if (d > epsStep) {
    const ptPrev = evaluateLegAtDistance(paperInst, leg, d - epsStep).cutPt;
    const ptCurr = evaluateLegAtDistance(paperInst, leg, d).cutPt;
    const v = ptPrev.subtract(ptCurr);
    if (v.length > 1e-7) return v.normalize();
  }
  const pt0 = evaluateLegAtDistance(paperInst, leg, d).cutPt;
  const ptNext = evaluateLegAtDistance(paperInst, leg, d + epsStep).cutPt;
  const v = pt0.subtract(ptNext);
  return v.length > 1e-7 ? v.normalize() : new paperInst.Point(1, 0);
}

function resolveDistanceAlongLegFromPoint(leg, pt) {
  if (leg.isClosed) {
    const loc = leg.trackPath.getNearestLocation(pt);
    if (!loc) return 0;
    const len = leg.trackPath.length;
    return leg.goForward
      ? (loc.offset - leg.vOffset + len) % len
      : (leg.vOffset - loc.offset + len) % len;
  }
  if (leg.item?.data?.isArcEntity) {
    const { centerPt, radius, anticlockwise } = leg.item.data;
    const acw = Boolean(anticlockwise);
    const { vAngle, movingTowardEnd } = resolveArcLegOrientation(
      leg.item.data, leg.baseMutation, leg.vertexPt, leg.hitPt
    );
    const ptAng = ArcEntity.normalizeAngle(
      Math.atan2(pt.y - centerPt.y, pt.x - centerPt.x) * (180 / Math.PI)
    );
    const sweepDeg = movingTowardEnd
      ? ArcEntity.computeSweep(vAngle, ptAng, acw)
      : ArcEntity.computeSweep(ptAng, vAngle, acw);
    return (sweepDeg * Math.PI * radius) / 180;
  }
  const path = leg.extendedTrackPath;
  const loc = path.getNearestLocation(pt);
  if (!loc) return 0;
  const d = leg.vertexAtStart ? loc.offset : (path.length - loc.offset);
  return Math.max(0, d);
}

function solveSecondDistanceByAngle(paperInst, corner, d1, angleDeg) {
  const cleanD1 = Math.max(0, d1);
  if (cleanD1 <= EPS) return 0;
  const clampedAng = Math.max(0.1, Math.min(179.9, Number(angleDeg) || 45));
  const evalA = evaluateLegAtDistance(paperInst, corner.legA, cleanD1);
  const cutPtA = evalA.cutPt;
  const tanToVertex = computeLegTangentTowardVertex(paperInst, corner.legA, cleanD1);

  // tanToVertex apunta hacia el vértice (opuesto a unitA), por lo que el giro hacia legB
  // se determina con tanToVertex.cross(unitB)
  const crossToB = tanToVertex.cross(corner.unitB);
  const rotSign = crossToB >= 0 ? 1 : -1;
  const rayDir = tanToVertex.rotate(rotSign * clampedAng);

  const targetPath = corner.legB.extendedTrackPath;
  const maxSpan = Math.max(
    targetPath.length,
    cleanD1 * 20,
    cutPtA.getDistance(corner.legB.vertexPt) * 10,
    FAR_EXTENSION
  );
  const rayEnd = cutPtA.add(rayDir.multiply(maxSpan));
  const rayLine = new paperInst.Path.Line({ from: cutPtA, to: rayEnd, insert: false });

  try {
    const isTargetElliptical = Boolean(targetPath.data?.isEllipseEntity || targetPath.data?.isEllipticalArcEntity);
    const pts = isTargetElliptical
      ? intersectEllipseWithPath(paperInst, targetPath, rayLine)
      : rayLine.getIntersections(targetPath).map((h) => h?.point).filter(Boolean);
    let bestPt = null;
    let bestRayDist = Infinity;
    pts.forEach((pt) => {
      const proj = pt.subtract(cutPtA).dot(rayDir);
      if (proj > EPS && proj < bestRayDist) {
        bestRayDist = proj;
        bestPt = pt.clone();
      }
    });
    if (!bestPt) return null;
    return resolveDistanceAlongLegFromPoint(corner.legB, bestPt);
  } finally {
    rayLine.remove();
  }
}

export function computeChamferAngleFromCursor(paperInst, corner, d1, cursorPt) {
  const cleanD1 = Math.max(0, d1);
  if (!corner?.ok || !cursorPt || cleanD1 <= EPS) return 45;
  const evalA = evaluateLegAtDistance(paperInst, corner.legA, cleanD1);
  const cutPtA = evalA.cutPt;
  const tanToVertex = computeLegTangentTowardVertex(paperInst, corner.legA, cleanD1);
  const toCursor = cursorPt.subtract(cutPtA);
  if (toCursor.length <= 1e-6) return 45;
  const crossAB = corner.unitA.cross(corner.unitB);
  const rotSign = crossAB >= 0 ? 1 : -1;
  const rawAngle = tanToVertex.getDirectedAngle(toCursor.normalize()) * rotSign;
  return Math.max(1, Math.min(179, rawAngle > 0 ? rawAngle : 45));
}

function findFirstMonotonicWidthPeak(paperInst, corner) {
  const maxSearch = Math.max(
    Math.min(corner.legA.availableLength, corner.legB.availableLength) * 2,
    Math.max(corner.legA.availableLength, corner.legB.availableLength),
    100
  );
  const steps = 64;
  const stepSize = maxSearch / steps;
  let prevD = 0;
  let prevW = 0;
  for (let i = 1; i <= steps; i++) {
    const d = i * stepSize;
    const pA = evaluateLegAtDistance(paperInst, corner.legA, d).cutPt;
    const pB = evaluateLegAtDistance(paperInst, corner.legB, d).cutPt;
    const w = pA.getDistance(pB);
    if (w < prevW - 1e-5) {
      // Refinar máximo local entre prevD - stepSize y d por búsqueda ternaria
      let lo = Math.max(0, prevD - stepSize);
      let hi = d;
      for (let it = 0; it < 20; it++) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        const w1 = evaluateLegAtDistance(paperInst, corner.legA, m1).cutPt.getDistance(
          evaluateLegAtDistance(paperInst, corner.legB, m1).cutPt
        );
        const w2 = evaluateLegAtDistance(paperInst, corner.legA, m2).cutPt.getDistance(
          evaluateLegAtDistance(paperInst, corner.legB, m2).cutPt
        );
        if (w1 < w2) lo = m1;
        else hi = m2;
      }
      const peakD = (lo + hi) * 0.5;
      const peakW = evaluateLegAtDistance(paperInst, corner.legA, peakD).cutPt.getDistance(
        evaluateLegAtDistance(paperInst, corner.legB, peakD).cutPt
      );
      return { maxD: peakD, maxW: peakW };
    }
    prevD = d;
    prevW = w;
  }
  return { maxD: prevD, maxW: prevW };
}

export function solveSymmetricDistanceForWidth(paperInst, corner, targetWidth) {
  const cleanW = Math.max(0, Number(targetWidth) || 0);
  if (cleanW <= EPS) return { distance: 0, unreachable: false };
  const { maxD, maxW } = findFirstMonotonicWidthPeak(paperInst, corner);
  if (cleanW > maxW + EPS) {
    return { distance: maxD, unreachable: true };
  }
  let lo = 0;
  let hi = maxD;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) * 0.5;
    const wMid = evaluateLegAtDistance(paperInst, corner.legA, mid).cutPt.getDistance(
      evaluateLegAtDistance(paperInst, corner.legB, mid).cutPt
    );
    if (wMid < cleanW) lo = mid;
    else hi = mid;
  }
  return { distance: (lo + hi) * 0.5, unreachable: false };
}

function applyLegOperationFilter(evalLeg, { allowTrim = true, allowExtend = true } = {}) {
  if (!evalLeg || !evalLeg.mutation || evalLeg.mutation.kind === 'intact') {
    return evalLeg;
  }
  const trimBlocked = evalLeg.opKind === 'trim' && !allowTrim;
  const extendBlocked = evalLeg.opKind === 'extend' && !allowExtend;
  const blocked = trimBlocked || extendBlocked;
  if (!blocked) return evalLeg;

  return {
    ...evalLeg,
    opKind: 'intact',
    // Si Extender=No impide alcanzar la esquina, marcar inválido (rubber roja)
    isValid: trimBlocked ? evalLeg.isValid : false,
    mutation: {
      kind: 'intact',
      entity: evalLeg.mutation.entity
    }
  };
}

export function evaluateChamferSolution(paperInst, corner, paramsOrDistance = 0) {
  if (!corner?.ok) return null;

  const opts = typeof paramsOrDistance === 'number'
    ? { mode: 'symmetric', distance: paramsOrDistance }
    : (paramsOrDistance || {});

  const mode = opts.mode || 'symmetric';
  const allowTrim = opts.allowTrim !== false;
  const allowExtend = opts.allowExtend !== false;

  let d1 = 0;
  let d2 = 0;
  let angleDeg = null;
  let requestedWidth = null;
  let extraInvalid = false;

  if (mode === 'twoDistances') {
    d1 = Math.max(0, Number(opts.distance1) || 0);
    d2 = Math.max(0, Number(opts.distance2) || 0);
  } else if (mode === 'angle') {
    d1 = Math.max(0, Number(opts.distance1) || 0);
    angleDeg = Math.max(0.1, Math.min(179.9, Number(opts.angleDeg) || 45));
    const solvedD2 = solveSecondDistanceByAngle(paperInst, corner, d1, angleDeg);
    if (solvedD2 === null) {
      d2 = 0;
      extraInvalid = true;
    } else {
      d2 = solvedD2;
    }
  } else if (mode === 'width') {
    requestedWidth = Math.max(0, Number(opts.width) || 0);
    const solved = solveSymmetricDistanceForWidth(paperInst, corner, requestedWidth);
    d1 = solved.distance;
    d2 = solved.distance;
    extraInvalid = solved.unreachable;
  } else {
    const cleanD = Math.max(0, Number(opts.distance) || 0);
    d1 = cleanD;
    d2 = cleanD;
  }

  const rawEvalA = evaluateLegAtDistance(paperInst, corner.legA, d1);
  const rawEvalB = evaluateLegAtDistance(paperInst, corner.legB, d2);
  const evalA = applyLegOperationFilter(rawEvalA, { allowTrim, allowExtend });
  const evalB = applyLegOperationFilter(rawEvalB, { allowTrim, allowExtend });

  const chamferLength = evalA.cutPt.getDistance(evalB.cutPt);
  const isConnectMode = d1 <= EPS && d2 <= EPS && !extraInvalid;
  const isValid = isConnectMode
    ? true
    : (!extraInvalid && evalA.isValid && evalB.isValid && chamferLength > EPS);

  return {
    mode,
    distance: d1,
    distance1: d1,
    distance2: d2,
    angleDeg,
    requestedWidth,
    isConnectMode,
    cutPtA: evalA.cutPt,
    cutPtB: evalB.cutPt,
    chamferLength,
    isValid,
    legA: evalA,
    legB: evalB,
    mutations: [evalA.mutation, evalB.mutation]
  };
}