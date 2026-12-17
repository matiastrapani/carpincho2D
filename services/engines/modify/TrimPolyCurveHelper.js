/**
 * services/engines/modify/TrimPolyCurveHelper.js
 * Particionado y recorte preservando sub-tramos de PolyCurve / Rectangle.
 */

import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import { PolyCurveEntity } from '../../../entities/PolyCurveEntity.js';
import { extractOpenSlice, isSubIntervalSelectedByBox } from './TrimPathSliceHelper.js';
import { angleOfPoint } from './TrimAnalyticArcHelper.js';

function clonePoint(paperInst, pt) {
  const Ctor = paperInst?.Point || pt.constructor;
  return new Ctor(pt.x, pt.y);
}

function mapSubCurvesWithOffsets(paperInst, targetPath, rawSubCurves) {
  const totalLen = targetPath.length;
  if (!Array.isArray(rawSubCurves) || rawSubCurves.length === 0 || totalLen <= 1e-6) return [];

  const rawItems = [];
  for (let i = 0; i < rawSubCurves.length; i++) {
    const sub = rawSubCurves[i];
    const segs = Array.isArray(sub?.segments) ? sub.segments : [];
    if (segs.length < 2) continue;
    const startPt = clonePoint(paperInst, segs[0].point);
    const loc = targetPath.getNearestLocation(startPt);
    let off = loc ? loc.offset : 0;
    if (off > totalLen - 1e-4) off = 0;
    rawItems.push({ sub, segs, rawStartOffset: off });
  }

  if (rawItems.length === 0) return [];

  let items = rawItems;
  if (targetPath.closed && rawItems.length > 1) {
    let minIdx = 0;
    for (let i = 1; i < rawItems.length; i++) {
      if (rawItems[i].rawStartOffset < rawItems[minIdx].rawStartOffset) {
        minIdx = i;
      }
    }
    if (minIdx > 0) {
      items = [...rawItems.slice(minIdx), ...rawItems.slice(0, minIdx)];
    }

    if (items[0].rawStartOffset > 1e-4) {
      const wrapItem = items[items.length - 1];
      const wrapStart = wrapItem.rawStartOffset;
      const wrapEnd = items[0].rawStartOffset + totalLen;
      const wrapSub = {
        domainType: wrapItem.sub.domainType || 'bezier',
        segments: wrapItem.segs,
        params: wrapItem.sub.params ? { ...wrapItem.sub.params } : {},
        startOffset: wrapStart,
        endOffset: wrapEnd
      };
      const zeroPt = targetPath.firstSegment.point.clone();
      const zeroCut = { point: zeroPt, isExactAnalytic: true };
      const headPiece = sliceSingleSubCurve(paperInst, wrapSub, totalLen, wrapEnd, zeroCut, null);
      const tailPiece = sliceSingleSubCurve(paperInst, wrapSub, wrapStart, totalLen, null, zeroCut);
      if (headPiece && tailPiece) {
        items = [
          { sub: headPiece, segs: headPiece.segments, rawStartOffset: 0 },
          ...items.slice(0, -1),
          { sub: tailPiece, segs: tailPiece.segments, rawStartOffset: wrapStart }
        ];
      }
    }
  }

  const mapped = [];
  for (let i = 0; i < items.length; i++) {
    const curr = items[i];
    const startOffset = i === 0 ? 0 : curr.rawStartOffset;
    let endOffset = (i < items.length - 1)
      ? items[i + 1].rawStartOffset
      : totalLen;
    if (endOffset <= startOffset + 1e-6) {
      endOffset = totalLen;
    }

    mapped.push({
      domainType: curr.sub.domainType || 'bezier',
      segments: curr.segs.map((s) => ({
        point: clonePoint(paperInst, s.point),
        handleIn: s.handleIn ? clonePoint(paperInst, s.handleIn) : null,
        handleOut: s.handleOut ? clonePoint(paperInst, s.handleOut) : null
      })),
      params: curr.sub.params ? { ...curr.sub.params } : {},
      startOffset,
      endOffset
    });
  }

  return mapped;
}

function sliceSingleSubCurve(paperInst, sub, fromOffset, toOffset, startCut, endCut) {
  const span = toOffset - fromOffset;
  const fullSpan = sub.endOffset - sub.startOffset;
  if (span <= 1e-5 || fullSpan <= 1e-5) return null;

  const isFullSub = Math.abs(fromOffset - sub.startOffset) <= 1e-5 && Math.abs(toOffset - sub.endOffset) <= 1e-5;
  if (isFullSub) {
    return {
      domainType: sub.domainType,
      segments: sub.segments.map((s) => ({
        point: clonePoint(paperInst, s.point),
        handleIn: s.handleIn ? clonePoint(paperInst, s.handleIn) : null,
        handleOut: s.handleOut ? clonePoint(paperInst, s.handleOut) : null
      })),
      params: sub.params ? { ...sub.params } : {}
    };
  }

  const subPath = new paperInst.Path({
    segments: sub.segments.map((s) => new paperInst.Segment(
      clonePoint(paperInst, s.point),
      s.handleIn ? clonePoint(paperInst, s.handleIn) : null,
      s.handleOut ? clonePoint(paperInst, s.handleOut) : null
    )),
    closed: false,
    insert: false
  });

  const ratioStart = Math.max(0, Math.min(1, (fromOffset - sub.startOffset) / fullSpan));
  const ratioEnd = Math.max(0, Math.min(1, (toOffset - sub.startOffset) / fullSpan));
  const localStart = ratioStart * subPath.length;
  const localEnd = ratioEnd * subPath.length;
  const hasStartCut = localStart > 1e-5;
  const hasEndCut = localEnd < subPath.length - 1e-5;

  const localStartCut = (hasStartCut && startCut)
    ? { ...startCut, offset: localStart }
    : null;
  const localEndCut = (hasEndCut && endCut)
    ? { ...endCut, offset: localEnd }
    : null;

  if (sub.domainType === 'line' && sub.segments.length === 2) {
    const pStart = (hasStartCut && startCut?.point) ? clonePoint(paperInst, startCut.point) : subPath.getPointAt(localStart);
    const pEnd = (hasEndCut && endCut?.point) ? clonePoint(paperInst, endCut.point) : subPath.getPointAt(localEnd);
    subPath.remove();
    if (!pStart || !pEnd || pStart.getDistance(pEnd) <= 1e-5) return null;
    return {
      domainType: 'line',
      segments: [
        { point: pStart, handleIn: null, handleOut: null },
        { point: pEnd, handleIn: null, handleOut: null }
      ],
      params: {}
    };
  }

  const sliced = extractOpenSlice(
    subPath,
    localStart,
    localEnd,
    localStartCut,
    localEndCut
  );
  subPath.remove();

  if (!sliced || !Array.isArray(sliced.segments) || sliced.segments.length < 2) {
    sliced?.remove?.();
    return null;
  }

  const pStart = (hasStartCut && startCut?.point) ? clonePoint(paperInst, startCut.point) : sliced.firstSegment.point.clone();
  const pEnd = (hasEndCut && endCut?.point) ? clonePoint(paperInst, endCut.point) : sliced.lastSegment.point.clone();
  const segsOut = sliced.segments.map((s) => ({
    point: s.point.clone(),
    handleIn: s.handleIn ? s.handleIn.clone() : null,
    handleOut: s.handleOut ? s.handleOut.clone() : null
  }));
  sliced.remove();

  if (sub.domainType === 'line' && segsOut.length === 2) {
    return {
      domainType: 'line',
      segments: [
        { point: pStart, handleIn: null, handleOut: null },
        { point: pEnd, handleIn: null, handleOut: null }
      ],
      params: {}
    };
  }

  if (sub.domainType === 'arc' && sub.params?.center && Number.isFinite(sub.params?.radius)) {
    const center = clonePoint(paperInst, sub.params.center);
    const anti = Boolean(sub.params.anticlockwise);
    const nextStart = hasStartCut ? angleOfPoint(center, pStart) : sub.params.startAngle;
    const nextEnd = hasEndCut ? angleOfPoint(center, pEnd) : sub.params.endAngle;
    const rebuiltArc = ArcEntity.create(center, sub.params.radius, nextStart, nextEnd, {
      paper: paperInst,
      anticlockwise: anti
    });
    const arcSegs = rebuiltArc?.paperItem?.segments
      ? rebuiltArc.paperItem.segments.map((s) => ({
          point: s.point.clone(),
          handleIn: s.handleIn ? s.handleIn.clone() : null,
          handleOut: s.handleOut ? s.handleOut.clone() : null
        }))
      : segsOut;
    rebuiltArc?.paperItem?.remove?.();
    return {
      domainType: 'arc',
      segments: arcSegs,
      params: {
        center: { x: center.x, y: center.y },
        radius: sub.params.radius,
        startAngle: nextStart,
        endAngle: nextEnd,
        anticlockwise: anti
      }
    };
  }

  if (sub.domainType === 'elliptical_arc' && sub.params?.center && Number.isFinite(sub.params?.radiusX) && Number.isFinite(sub.params?.radiusY)) {
    const center = clonePoint(paperInst, sub.params.center);
    const rot = sub.params.rotationAngle || 0;
    const anti = Boolean(sub.params.anticlockwise);
    const nextStart = hasStartCut
      ? EllipticalArcEntity.computeParametricAngle(center, sub.params.radiusX, sub.params.radiusY, rot, pStart)
      : sub.params.startAngle;
    const nextEnd = hasEndCut
      ? EllipticalArcEntity.computeParametricAngle(center, sub.params.radiusX, sub.params.radiusY, rot, pEnd)
      : sub.params.endAngle;
    const rebuiltEllArc = EllipticalArcEntity.create(
      center, sub.params.radiusX, sub.params.radiusY, rot, nextStart, nextEnd,
      { paper: paperInst, anticlockwise: anti }
    );
    const ellSegs = rebuiltEllArc?.paperItem?.segments
      ? rebuiltEllArc.paperItem.segments.map((s) => ({
          point: s.point.clone(),
          handleIn: s.handleIn ? s.handleIn.clone() : null,
          handleOut: s.handleOut ? s.handleOut.clone() : null
        }))
      : segsOut;
    rebuiltEllArc?.paperItem?.remove?.();
    return {
      domainType: 'elliptical_arc',
      segments: ellSegs,
      params: {
        center: { x: center.x, y: center.y },
        radiusX: sub.params.radiusX,
        radiusY: sub.params.radiusY,
        rotationAngle: rot,
        startAngle: nextStart,
        endAngle: nextEnd,
        anticlockwise: anti
      }
    };
  }

  return {
    domainType: sub.domainType || 'bezier',
    segments: segsOut,
    params: sub.params ? { ...sub.params } : {}
  };
}

function buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, startOffset, endOffset, startCut, endCut) {
  const collectRange = (rangeStart, rangeEnd, cStart, cEnd) => {
    const pieces = [];
    for (const sub of mappedSubs) {
      const overlapStart = Math.max(rangeStart, sub.startOffset);
      const overlapEnd = Math.min(rangeEnd, sub.endOffset);
      if (overlapEnd - overlapStart <= 1e-5) continue;
      const piece = sliceSingleSubCurve(
        paperInst,
        sub,
        overlapStart,
        overlapEnd,
        Math.abs(overlapStart - rangeStart) <= 1e-5 ? cStart : null,
        Math.abs(overlapEnd - rangeEnd) <= 1e-5 ? cEnd : null
      );
      if (piece) pieces.push(piece);
    }
    return pieces;
  };

  const subCurves = endOffset <= totalLen + 1e-5
    ? collectRange(startOffset, endOffset, startCut, endCut)
    : [
        ...collectRange(startOffset, totalLen, startCut, null),
        ...collectRange(0, endOffset - totalLen, null, endCut)
      ];

  if (subCurves.length === 0) return null;
  return PolyCurveEntity.create(subCurves, { paper: paperInst, closed: false });
}

export function extractPolyCurveTrimPaths(paperInst, targetPath, targetDomain, cuts, clickOffset) {
  const rawSubs = targetDomain?.toPolyCurveSubCurves?.() || [];
  const mappedSubs = mapSubCurvesWithOffsets(paperInst, targetPath, rawSubs);
  if (mappedSubs.length === 0) return null;

  const totalLen = targetPath.length;
  const nextCutIdx = cuts.findIndex((c) => clickOffset < c.offset);

  if (targetPath.closed) {
    const startCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[cuts.length - 1] : cuts[nextCutIdx - 1];
    const endCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[0] : cuts[nextCutIdx];
    const poly = buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, endCut.offset, startCut.offset >= endCut.offset ? startCut.offset : (startCut.offset + totalLen), endCut, startCut);
    return poly ? [poly] : [];
  }

  if (nextCutIdx === 0) {
    const poly = buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, cuts[0].offset, totalLen, cuts[0], null);
    return poly ? [poly] : [];
  }

  if (nextCutIdx === -1) {
    const lastCut = cuts[cuts.length - 1];
    const poly = buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, 0, lastCut.offset, null, lastCut);
    return poly ? [poly] : [];
  }

  const leftCut = cuts[nextCutIdx - 1];
  const rightCut = cuts[nextCutIdx];
  const result = [];
  const leftPoly = buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, 0, leftCut.offset, null, leftCut);
  const rightPoly = buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, rightCut.offset, totalLen, rightCut, null);
  if (leftPoly) result.push(leftPoly);
  if (rightPoly) result.push(rightPoly);
  return result;
}

export function extractBoxPolyCurveTrimPaths(paperInst, targetPath, targetDomain, cuts, boxBounds, isWindowSelection) {
  const rawSubs = targetDomain?.toPolyCurveSubCurves?.() || [];
  const mappedSubs = mapSubCurvesWithOffsets(paperInst, targetPath, rawSubs);
  if (mappedSubs.length === 0) return null;

  const totalLen = targetPath.length;
  const MIN_SEG = 1e-5;

  if (!targetPath.closed) {
    const intervals = [];
    for (let i = 0; i <= cuts.length; i++) {
      const startOffset = i === 0 ? 0 : cuts[i - 1].offset;
      const endOffset = i === cuts.length ? totalLen : cuts[i].offset;
      const discard = (endOffset - startOffset > MIN_SEG)
        ? isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection)
        : false;
      intervals.push({ startOffset, endOffset, startCut: i === 0 ? null : cuts[i - 1], endCut: i === cuts.length ? null : cuts[i], discard });
    }
    if (!intervals.some((iv) => iv.discard)) return null;
    if (intervals.every((iv) => iv.discard)) return [];

    const keptRuns = [];
    let currentRun = null;
    intervals.forEach((iv) => {
      if (!iv.discard) {
        currentRun = currentRun ? { ...currentRun, endOffset: iv.endOffset, endCut: iv.endCut } : { ...iv };
      } else if (currentRun) {
        keptRuns.push(currentRun);
        currentRun = null;
      }
    });
    if (currentRun) keptRuns.push(currentRun);

    return keptRuns
      .map((r) => buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, r.startOffset, r.endOffset, r.startCut, r.endCut))
      .filter(Boolean);
  }

  const k = cuts.length;
  const arcs = [];
  for (let i = 0; i < k; i++) {
    const startCut = cuts[i];
    const endCut = cuts[(i + 1) % k];
    const startOffset = startCut.offset;
    const endOffset = (i + 1 < k) ? endCut.offset : (endCut.offset + totalLen);
    const discard = (endOffset - startOffset > MIN_SEG)
      ? isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection)
      : false;
    arcs.push({ startCut, endCut, startOffset, endOffset, discard });
  }
  if (!arcs.some((a) => a.discard)) return null;
  if (arcs.every((a) => a.discard)) return [];

  const firstDiscardedIdx = arcs.findIndex((a) => a.discard);
  const keptArcRuns = [];
  let currentArcRun = null;
  for (let step = 0; step < k; step++) {
    const arc = arcs[(firstDiscardedIdx + step) % k];
    if (!arc.discard) {
      if (!currentArcRun) {
        currentArcRun = { startCut: arc.startCut, endCut: arc.endCut, startOffset: arc.startOffset, endOffset: arc.endOffset };
      } else {
        const span = arc.endOffset - arc.startOffset;
        currentArcRun.endCut = arc.endCut;
        currentArcRun.endOffset += span;
      }
    } else if (currentArcRun) {
      keptArcRuns.push(currentArcRun);
      currentArcRun = null;
    }
  }
  if (currentArcRun) keptArcRuns.push(currentArcRun);

  return keptArcRuns
    .map((r) => buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, r.startOffset, r.endOffset, r.startCut, r.endCut))
    .filter(Boolean);
}

export function extractPolyCurveSplitPaths(paperInst, targetPath, targetDomain, cuts) {
  const rawSubs = targetDomain?.toPolyCurveSubCurves?.() || [];
  const mappedSubs = mapSubCurvesWithOffsets(paperInst, targetPath, rawSubs);
  if (mappedSubs.length === 0) return null;

  const totalLen = targetPath.length;
  const MIN_SEG = 1e-5;

  if (!targetPath.closed) {
    const pieces = [];
    for (let i = 0; i <= cuts.length; i++) {
      const startOffset = i === 0 ? 0 : cuts[i - 1].offset;
      const endOffset = i === cuts.length ? totalLen : cuts[i].offset;
      if (endOffset - startOffset <= MIN_SEG) continue;
      const poly = buildPolyCurveFromInterval(
        paperInst,
        mappedSubs,
        totalLen,
        startOffset,
        endOffset,
        i === 0 ? null : cuts[i - 1],
        i === cuts.length ? null : cuts[i]
      );
      if (poly) pieces.push(poly);
    }
    return pieces.length >= 2 ? pieces : [];
  }

  const k = cuts.length;
  if (k < 2) return [];
  const pieces = [];
  for (let i = 0; i < k; i++) {
    const startCut = cuts[i];
    const endCut = cuts[(i + 1) % k];
    const startOffset = startCut.offset;
    const endOffset = (i + 1 < k) ? endCut.offset : (endCut.offset + totalLen);
    if (endOffset - startOffset <= MIN_SEG) continue;
    const poly = buildPolyCurveFromInterval(paperInst, mappedSubs, totalLen, startOffset, endOffset, startCut, endCut);
    if (poly) pieces.push(poly);
  }
  return pieces.length >= 2 ? pieces : [];
}
