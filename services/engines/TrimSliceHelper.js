/**
 * services/engines/TrimSliceHelper.js
 * Helpers geométricos puros para particionar trazados abiertos/cerrados en operaciones Trim.
 */

import { ArcEntity } from '../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../entities/EllipticalArcEntity.js';
import { PolyCurveEntity } from '../../entities/PolyCurveEntity.js';

const RAD_TO_DEG = 180 / Math.PI;

export function extractTrimRemainingPaths(targetPath, cuts, clickOffset) {
  const nextCutIdx = cuts.findIndex((c) => clickOffset < c.offset);

  if (targetPath.closed) {
    const startCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[cuts.length - 1] : cuts[nextCutIdx - 1];
    const endCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[0] : cuts[nextCutIdx];
    const arc = extractClosedArc(targetPath, endCut, startCut);
    return arc ? [arc] : [];
  }

  if (nextCutIdx === 0) {
    const kept = extractOpenSlice(targetPath, cuts[0].offset, targetPath.length, cuts[0], null);
    return kept ? [kept] : [];
  }

  if (nextCutIdx === -1) {
    const lastCut = cuts[cuts.length - 1];
    const kept = extractOpenSlice(targetPath, 0, lastCut.offset, null, lastCut);
    return kept ? [kept] : [];
  }

  const leftCut = cuts[nextCutIdx - 1];
  const rightCut = cuts[nextCutIdx];

  const result = [];
  const leftSlice = extractOpenSlice(targetPath, 0, leftCut.offset, null, leftCut);
  const rightSlice = extractOpenSlice(targetPath, rightCut.offset, targetPath.length, rightCut, null);
  if (leftSlice) result.push(leftSlice);
  if (rightSlice) result.push(rightSlice);
  return result;
}

export function extractBoxTrimRemainingPaths(targetPath, cuts, boxBounds, isWindowSelection) {
  const totalLen = targetPath.length;
  const MIN_SEG = 1e-5;

  if (!targetPath.closed) {
    const intervals = [];
    for (let i = 0; i <= cuts.length; i++) {
      const startOffset = i === 0 ? 0 : cuts[i - 1].offset;
      const endOffset = i === cuts.length ? totalLen : cuts[i].offset;
      const startCut = i === 0 ? null : cuts[i - 1];
      const endCut = i === cuts.length ? null : cuts[i];

      const discard = (endOffset - startOffset > MIN_SEG)
        ? isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection)
        : false;

      intervals.push({ startOffset, endOffset, startCut, endCut, discard });
    }

    if (!intervals.some((iv) => iv.discard)) return null;
    if (intervals.every((iv) => iv.discard)) return [];

    const keptRuns = [];
    let currentRun = null;
    intervals.forEach((iv) => {
      if (!iv.discard) {
        if (!currentRun) {
          currentRun = { startOffset: iv.startOffset, endOffset: iv.endOffset, startCut: iv.startCut, endCut: iv.endCut };
        } else {
          currentRun.endOffset = iv.endOffset;
          currentRun.endCut = iv.endCut;
        }
      } else if (currentRun) {
        keptRuns.push(currentRun);
        currentRun = null;
      }
    });
    if (currentRun) keptRuns.push(currentRun);

    return keptRuns
      .map((run) => extractOpenSlice(targetPath, run.startOffset, run.endOffset, run.startCut, run.endCut))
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

    arcs.push({ startCut, endCut, discard });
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
        currentArcRun = { startCut: arc.startCut, endCut: arc.endCut };
      } else {
        currentArcRun.endCut = arc.endCut;
      }
    } else if (currentArcRun) {
      keptArcRuns.push(currentArcRun);
      currentArcRun = null;
    }
  }
  if (currentArcRun) keptArcRuns.push(currentArcRun);

  return keptArcRuns
    .map((run) => extractClosedArc(targetPath, run.startCut, run.endCut))
    .filter(Boolean);
}

export function extractSplitAllPaths(targetPath, cuts) {
  const totalLen = targetPath.length;
  const MIN_SEG = 1e-5;

  if (!targetPath.closed) {
    const pieces = [];
    for (let i = 0; i <= cuts.length; i++) {
      const startOffset = i === 0 ? 0 : cuts[i - 1].offset;
      const endOffset = i === cuts.length ? totalLen : cuts[i].offset;
      if (endOffset - startOffset <= MIN_SEG) continue;

      const startCut = i === 0 ? null : cuts[i - 1];
      const endCut = i === cuts.length ? null : cuts[i];
      const slice = extractOpenSlice(targetPath, startOffset, endOffset, startCut, endCut);
      if (slice) pieces.push(slice);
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

    const arc = extractClosedArc(targetPath, startCut, endCut);
    if (arc) pieces.push(arc);
  }
  return pieces.length >= 2 ? pieces : [];
}

function extractOpenSlice(targetPath, startOffset, endOffset, startCut, endCut) {
  const slice = targetPath.clone({ insert: false });

  if (endCut) {
    const rightLoc = slice.getLocationAt(Math.min(endCut.offset, slice.length));
    if (!rightLoc) {
      slice.remove();
      return null;
    }
    const discardedRight = slice.splitAt(rightLoc);
    if (discardedRight) discardedRight.remove();

    const exactEndPt = resolveExactCutPoint(endCut, targetPath);
    if (exactEndPt && slice.lastSegment) {
      slice.lastSegment.point = exactEndPt;
    }
    if (slice.lastSegment) {
      slice.lastSegment.handleOut.set(0, 0);
    }
  }

  if (startCut) {
    const leftLoc = slice.getLocationAt(Math.min(startCut.offset, slice.length));
    if (!leftLoc) {
      slice.remove();
      return null;
    }
    const keptRight = slice.splitAt(leftLoc);
    slice.remove();
    if (!keptRight) return null;

    const exactStartPt = resolveExactCutPoint(startCut, targetPath);
    if (exactStartPt && keptRight.firstSegment) {
      keptRight.firstSegment.point = exactStartPt;
    }
    if (keptRight.firstSegment) {
      keptRight.firstSegment.handleIn.set(0, 0);
    }
    return keptRight;
  }

  return slice;
}

function extractClosedArc(targetPath, startCut, endCut) {
  const arcPath = targetPath.clone({ insert: false });
  const totalLen = arcPath.length;

  const openLoc = arcPath.getLocationAt(Math.min(startCut.offset, totalLen));
  if (!openLoc) {
    arcPath.remove();
    return null;
  }

  arcPath.splitAt(openLoc);
  if (arcPath.closed) {
    arcPath.closed = false;
    arcPath.add(arcPath.firstSegment.clone());
  }

  const exactStartPt = resolveExactCutPoint(startCut, targetPath);
  if (exactStartPt) {
    arcPath.firstSegment.point = exactStartPt.clone();
    arcPath.lastSegment.point = exactStartPt.clone();
  }
  if (arcPath.firstSegment) {
    arcPath.firstSegment.handleIn.set(0, 0);
  }

  let keptLen = endCut.offset - startCut.offset;
  if (keptLen <= 0) keptLen += totalLen;

  const endLoc = arcPath.getLocationAt(Math.min(keptLen, arcPath.length));
  if (!endLoc) {
    arcPath.remove();
    return null;
  }

  const discardedArc = arcPath.splitAt(endLoc);
  if (discardedArc) discardedArc.remove();

  const exactEndPt = resolveExactCutPoint(endCut, targetPath);
  if (exactEndPt && arcPath.lastSegment) {
    arcPath.lastSegment.point = exactEndPt.clone();
  }
  if (arcPath.lastSegment) {
    arcPath.lastSegment.handleOut.set(0, 0);
  }

  return arcPath;
}

function isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection) {
  const totalLen = targetPath.length;
  const span = endOffset - startOffset;
  if (span <= 1e-6 || totalLen <= 1e-6) return false;

  const steps = Math.max(8, Math.min(32, Math.ceil(span / 8)));
  const orderedPts = [];

  for (let i = 0; i <= steps; i++) {
    let off = startOffset + (span * i) / steps;
    off = targetPath.closed ? (((off % totalLen) + totalLen) % totalLen) : Math.max(0, Math.min(totalLen, off));
    const pt = targetPath.getPointAt(off);
    if (pt) orderedPts.push(pt);
  }

  if (orderedPts.length === 0) return false;

  const interiorVertices = [];
  if (targetPath.segments) {
    targetPath.segments.forEach((seg) => {
      const loc = seg.location;
      if (!loc) return;
      let segOff = loc.offset;
      if (targetPath.closed && segOff < startOffset) segOff += totalLen;
      if (segOff > startOffset + 1e-5 && segOff < endOffset - 1e-5) {
        interiorVertices.push(seg.point);
      }
    });
  }

  if (isWindowSelection) {
    const paddedRect = boxBounds.expand(1e-3);
    return orderedPts.every((pt) => paddedRect.contains(pt)) &&
      interiorVertices.every((pt) => paddedRect.contains(pt));
  }

  if (orderedPts.some((pt) => boxBounds.contains(pt)) || interiorVertices.some((pt) => boxBounds.contains(pt))) {
    return true;
  }

  const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  const segsIntersect = (a, b, c, d) => (ccw(a, c, d) !== ccw(b, c, d)) && (ccw(a, b, c) !== ccw(a, b, d));
  const lineHitsRect = (p1, p2) => (
    segsIntersect(p1, p2, boxBounds.topLeft, boxBounds.topRight) ||
    segsIntersect(p1, p2, boxBounds.topRight, boxBounds.bottomRight) ||
    segsIntersect(p1, p2, boxBounds.bottomRight, boxBounds.bottomLeft) ||
    segsIntersect(p1, p2, boxBounds.bottomLeft, boxBounds.topLeft)
  );

  for (let i = 0; i < orderedPts.length - 1; i++) {
    if (lineHitsRect(orderedPts[i], orderedPts[i + 1])) return true;
  }

  return false;
}

function resolveExactCutPoint(cut, targetPath) {
  if (!cut || !cut.point) return null;
  const boundaryDomain = cut.boundary?.data?.entity || (cut.boundary?.paperItem ? cut.boundary : null);
  if (
    cut.isExactAnalytic ||
    boundaryDomain?.type === 'circle' ||
    boundaryDomain?.type === 'arc' ||
    cut.boundary?.data?.isCircleEntity ||
    cut.boundary?.data?.isArcEntity
  ) {
    return cut.point.clone();
  }
  if (cut.boundary && cut.boundary !== targetPath && typeof cut.boundary.getNearestPoint === 'function') {
    const snapped = cut.boundary.getNearestPoint(cut.point);
    if (snapped && snapped.getDistance(cut.point) < 0.05) {
      return snapped.clone();
    }
  }
  return cut.point.clone();
}

function resolveCircularSpec(targetPath) {
  const data = targetPath?.data || {};
  const center = data.centerPt || targetPath?.position || null;
  const radius = Number.isFinite(data.radius) ? data.radius : ((targetPath?.bounds?.width || 0) / 2);
  if (!center || radius <= ArcEntity.MIN_RADIUS) return null;
  const isArc = Boolean(data.isArcEntity);
  return {
    center,
    radius,
    isArc,
    startAngle: isArc ? ArcEntity.normalizeAngle(data.startAngle ?? 0) : 0,
    endAngle: isArc ? ArcEntity.normalizeAngle(data.endAngle ?? 90) : 360,
    anticlockwise: isArc ? Boolean(data.anticlockwise) : false
  };
}

function angleOfPoint(center, pt) {
  return ArcEntity.normalizeAngle(Math.atan2(pt.y - center.y, pt.x - center.x) * RAD_TO_DEG);
}

function buildArcSubIntervals(spec, cuts) {
  if (!spec.isArc) {
    const sorted = cuts
      .map((c) => {
        const ang = angleOfPoint(spec.center, c.point);
        return { angle: ang, order: (ang + 360) % 360 };
      })
      .sort((a, b) => a.order - b.order);
    if (sorted.length < 2) return [];
    return sorted.map((curr, i) => {
      const next = sorted[(i + 1) % sorted.length];
      return {
        startAngle: curr.angle,
        endAngle: next.angle,
        anticlockwise: false,
        sweep: ArcEntity.computeSweep(curr.angle, next.angle, false)
      };
    });
  }

  const totalSweep = ArcEntity.computeSweep(spec.startAngle, spec.endAngle, spec.anticlockwise);
  const sorted = cuts
    .map((c) => {
      const ang = angleOfPoint(spec.center, c.point);
      const offsetDeg = ArcEntity.computeSweep(spec.startAngle, ang, spec.anticlockwise);
      return { angle: ang, offsetDeg };
    })
    .filter((item) => item.offsetDeg > 1e-4 && item.offsetDeg < totalSweep - 1e-4)
    .sort((a, b) => a.offsetDeg - b.offsetDeg);

  if (sorted.length === 0) return [];

  const boundaries = [spec.startAngle, ...sorted.map((s) => s.angle), spec.endAngle];
  const intervals = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    intervals.push({
      startAngle: boundaries[i],
      endAngle: boundaries[i + 1],
      anticlockwise: spec.anticlockwise,
      sweep: ArcEntity.computeSweep(boundaries[i], boundaries[i + 1], spec.anticlockwise)
    });
  }
  return intervals;
}

function isArcIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection) {
  const steps = Math.max(8, Math.min(32, Math.ceil(iv.sweep / 10)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const delta = (iv.sweep * i) / steps;
    const ang = ArcEntity.normalizeAngle(iv.anticlockwise ? (iv.startAngle - delta) : (iv.startAngle + delta));
    pts.push(ArcEntity._pointOnCircle(spec.center, spec.radius, ang, paperInst.Point));
  }
  if (isWindowSelection) {
    const padded = boxBounds.expand(1e-3);
    return pts.every((pt) => padded.contains(pt));
  }
  return pts.some((pt) => boxBounds.contains(pt));
}

function mergeContiguousArcRuns(intervals, isCircle) {
  const kept = [];
  if (isCircle) {
    const firstDiscarded = intervals.findIndex((iv) => iv.discard);
    let current = null;
    for (let step = 0; step < intervals.length; step++) {
      const iv = intervals[(firstDiscarded + step) % intervals.length];
      if (!iv.discard) {
        current = current ? { ...current, endAngle: iv.endAngle } : { ...iv };
      } else if (current) {
        kept.push(current);
        current = null;
      }
    }
    if (current) kept.push(current);
    return kept;
  }

  let current = null;
  intervals.forEach((iv) => {
    if (!iv.discard) {
      current = current ? { ...current, endAngle: iv.endAngle } : { ...iv };
    } else if (current) {
      kept.push(current);
      current = null;
    }
  });
  if (current) kept.push(current);
  return kept;
}

export function extractCircularTrimArcs(paperInst, targetPath, cuts, clickPt) {
  const spec = resolveCircularSpec(targetPath);
  if (!spec || !clickPt) return [];
  const intervals = buildArcSubIntervals(spec, cuts);
  if (intervals.length === 0) return [];

  const clickAngle = angleOfPoint(spec.center, clickPt);
  let bestIdx = -1;
  let bestSlack = Infinity;
  intervals.forEach((iv, idx) => {
    const off = ArcEntity.computeSweep(iv.startAngle, clickAngle, iv.anticlockwise);
    if (off <= iv.sweep + 0.5) {
      const slack = Math.abs(off - iv.sweep * 0.5);
      if (slack < bestSlack) {
        bestSlack = slack;
        bestIdx = idx;
      }
    }
  });
  if (bestIdx === -1) return [];

  const marked = intervals.map((iv, idx) => ({ ...iv, discard: idx === bestIdx }));
  const runs = mergeContiguousArcRuns(marked, !spec.isArc);
  return runs
    .map((r) => ArcEntity.create(spec.center, spec.radius, r.startAngle, r.endAngle, {
      paper: paperInst,
      anticlockwise: r.anticlockwise
    }))
    .filter(Boolean);
}

export function extractBoxCircularTrimArcs(paperInst, targetPath, cuts, boxBounds, isWindowSelection) {
  const spec = resolveCircularSpec(targetPath);
  if (!spec) return null;
  const intervals = buildArcSubIntervals(spec, cuts);
  if (intervals.length === 0) return null;

  const marked = intervals.map((iv) => ({
    ...iv,
    discard: iv.sweep > 1e-4 ? isArcIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection) : false
  }));
  if (!marked.some((iv) => iv.discard)) return null;
  if (marked.every((iv) => iv.discard)) return [];

  const runs = mergeContiguousArcRuns(marked, !spec.isArc);
  return runs
    .map((r) => ArcEntity.create(spec.center, spec.radius, r.startAngle, r.endAngle, {
      paper: paperInst,
      anticlockwise: r.anticlockwise
    }))
    .filter(Boolean);
}

export function extractCircularSplitArcs(paperInst, targetPath, cuts) {
  const spec = resolveCircularSpec(targetPath);
  if (!spec) return [];
  const intervals = buildArcSubIntervals(spec, cuts).filter((iv) => iv.sweep > 1e-4);
  if (intervals.length < 2) return [];

  return intervals
    .map((r) => ArcEntity.create(spec.center, spec.radius, r.startAngle, r.endAngle, {
      paper: paperInst,
      anticlockwise: r.anticlockwise
    }))
    .filter(Boolean);
}

function resolveEllipticalSpec(targetPath) {
  const data = targetPath?.data || {};
  const center = data.centerPt || targetPath?.position || null;
  const radiusX = Number.isFinite(data.radiusX) ? data.radiusX : ((targetPath?.bounds?.width || 0) / 2);
  const radiusY = Number.isFinite(data.radiusY) ? data.radiusY : ((targetPath?.bounds?.height || 0) / 2);
  if (!center || radiusX <= EllipticalArcEntity.MIN_RADIUS || radiusY <= EllipticalArcEntity.MIN_RADIUS) return null;
  const isArc = Boolean(data.isEllipticalArcEntity);
  return {
    center,
    radiusX,
    radiusY,
    rotationAngle: EllipticalArcEntity.normalizeAngle(data.rotationAngle ?? 0),
    isArc,
    startAngle: isArc ? EllipticalArcEntity.normalizeAngle(data.startAngle ?? 0) : 0,
    endAngle: isArc ? EllipticalArcEntity.normalizeAngle(data.endAngle ?? 90) : 360,
    anticlockwise: isArc ? Boolean(data.anticlockwise) : false
  };
}

function buildEllipticalSubIntervals(spec, cuts) {
  const toParam = (pt) => EllipticalArcEntity.computeParametricAngle(
    spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, pt
  );
  if (!spec.isArc) {
    const rawSorted = cuts
      .map((c) => {
        const ang = toParam(c.point);
        return { angle: ang, order: (ang + 360) % 360 };
      })
      .sort((a, b) => a.order - b.order);
    const sorted = [];
    rawSorted.forEach((item) => {
      const prev = sorted[sorted.length - 1];
      if (prev && Math.abs(item.order - prev.order) < 1e-3) return;
      if (sorted.length > 0 && (360 - item.order + sorted[0].order) < 1e-3) return;
      sorted.push(item);
    });
    if (sorted.length < 2) return [];
    return sorted.map((curr, i) => {
      const next = sorted[(i + 1) % sorted.length];
      return {
        startAngle: curr.angle,
        endAngle: next.angle,
        anticlockwise: false,
        sweep: EllipticalArcEntity.computeSweep(curr.angle, next.angle, false)
      };
    });
  }

  const totalSweep = EllipticalArcEntity.computeSweep(spec.startAngle, spec.endAngle, spec.anticlockwise);
  const rawSorted = cuts
    .map((c) => {
      const ang = toParam(c.point);
      const offsetDeg = EllipticalArcEntity.computeSweep(spec.startAngle, ang, spec.anticlockwise);
      return { angle: ang, offsetDeg };
    })
    .filter((item) => item.offsetDeg > 1e-4 && item.offsetDeg < totalSweep - 1e-4)
    .sort((a, b) => a.offsetDeg - b.offsetDeg);
  const sorted = [];
  rawSorted.forEach((item) => {
    const prev = sorted[sorted.length - 1];
    if (!prev || Math.abs(item.offsetDeg - prev.offsetDeg) >= 1e-3) sorted.push(item);
  });

  if (sorted.length === 0) return [];

  const boundaries = [spec.startAngle, ...sorted.map((s) => s.angle), spec.endAngle];
  const intervals = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    intervals.push({
      startAngle: boundaries[i],
      endAngle: boundaries[i + 1],
      anticlockwise: spec.anticlockwise,
      sweep: EllipticalArcEntity.computeSweep(boundaries[i], boundaries[i + 1], spec.anticlockwise)
    });
  }
  return intervals;
}

function isEllipticalIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection) {
  const steps = Math.max(8, Math.min(32, Math.ceil(iv.sweep / 10)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const delta = (iv.sweep * i) / steps;
    const ang = EllipticalArcEntity.normalizeAngle(iv.anticlockwise ? (iv.startAngle - delta) : (iv.startAngle + delta));
    pts.push(EllipticalArcEntity.pointOnEllipse(spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, ang, paperInst.Point));
  }
  if (isWindowSelection) {
    const padded = boxBounds.expand(1e-3);
    return pts.every((pt) => padded.contains(pt));
  }
  return pts.some((pt) => boxBounds.contains(pt));
}

function findClickedEllipticalIntervalIndex(intervals, clickAngle) {
  let bestIdx = -1;
  let bestScore = Infinity;
  intervals.forEach((iv, idx) => {
    if (iv.sweep <= 1e-4) return;
    const off = EllipticalArcEntity.computeSweep(iv.startAngle, clickAngle, iv.anticlockwise);
    if (off <= iv.sweep + 1.5) {
      const slack = Math.abs(off - iv.sweep * 0.5);
      if (slack < bestScore) {
        bestScore = slack;
        bestIdx = idx;
      }
    } else if (360 - off <= 1.5) {
      const slack = (360 - off) + iv.sweep * 0.5;
      if (slack < bestScore) {
        bestScore = slack;
        bestIdx = idx;
      }
    }
  });
  return bestIdx;
}

export function extractEllipticalTrimArcs(paperInst, targetPath, cuts, clickPt) {
  const spec = resolveEllipticalSpec(targetPath);
  if (!spec || !clickPt) return [];
  const intervals = buildEllipticalSubIntervals(spec, cuts);
  if (intervals.length === 0) return [];

  const clickAngle = EllipticalArcEntity.computeParametricAngle(
    spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, clickPt
  );
  const bestIdx = findClickedEllipticalIntervalIndex(intervals, clickAngle);
  if (bestIdx === -1) return [];

  const marked = intervals.map((iv, idx) => ({ ...iv, discard: idx === bestIdx }));
  const runs = mergeContiguousArcRuns(marked, !spec.isArc);
  return runs
    .map((r) => EllipticalArcEntity.create(spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, r.startAngle, r.endAngle, {
      paper: paperInst,
      anticlockwise: r.anticlockwise
    }))
    .filter(Boolean);
}

export function extractBoxEllipticalTrimArcs(paperInst, targetPath, cuts, boxBounds, isWindowSelection) {
  const spec = resolveEllipticalSpec(targetPath);
  if (!spec) return null;
  const intervals = buildEllipticalSubIntervals(spec, cuts);
  if (intervals.length === 0) return null;

  const marked = intervals.map((iv) => ({
    ...iv,
    discard: iv.sweep > 1e-4 ? isEllipticalIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection) : false
  }));
  if (!marked.some((iv) => iv.discard)) return null;
  if (marked.every((iv) => iv.discard)) return [];

  const runs = mergeContiguousArcRuns(marked, !spec.isArc);
  return runs
    .map((r) => EllipticalArcEntity.create(spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, r.startAngle, r.endAngle, {
      paper: paperInst,
      anticlockwise: r.anticlockwise
    }))
    .filter(Boolean);
}

export function extractEllipticalSplitArcs(paperInst, targetPath, cuts) {
  const spec = resolveEllipticalSpec(targetPath);
  if (!spec) return [];
  const intervals = buildEllipticalSubIntervals(spec, cuts).filter((iv) => iv.sweep > 1e-4);
  if (intervals.length < 2) return [];

  return intervals
    .map((r) => EllipticalArcEntity.create(spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, r.startAngle, r.endAngle, {
      paper: paperInst,
      anticlockwise: r.anticlockwise
    }))
    .filter(Boolean);
}

export function extractTrimDiscardedPaths(paperInst, targetPath, cuts, clickLoc) {
  if (!paperInst || !targetPath || !Array.isArray(cuts) || cuts.length === 0 || !clickLoc) {
    return [];
  }

  const data = targetPath.data || {};
  const isCircular = Boolean(data.isCircleEntity || data.isArcEntity);
  const isElliptical = Boolean(data.isEllipseEntity || data.isEllipticalArcEntity);

  if (isCircular) {
    const spec = resolveCircularSpec(targetPath);
    if (!spec) return [];
    const intervals = buildArcSubIntervals(spec, cuts);
    const clickAngle = angleOfPoint(spec.center, clickLoc.point);
    let best = null;
    let bestSlack = Infinity;
    intervals.forEach((iv) => {
      const off = ArcEntity.computeSweep(iv.startAngle, clickAngle, iv.anticlockwise);
      if (off <= iv.sweep + 0.5) {
        const slack = Math.abs(off - iv.sweep * 0.5);
        if (slack < bestSlack) {
          bestSlack = slack;
          best = iv;
        }
      }
    });
    if (!best || best.sweep <= 1e-4) return [];
    const arcEntity = ArcEntity.create(spec.center, spec.radius, best.startAngle, best.endAngle, {
      paper: paperInst,
      anticlockwise: best.anticlockwise
    });
    const item = arcEntity?.paperItem || arcEntity;
    if (!item) return [];
    item.remove();
    return [item];
  }

  if (isElliptical) {
    const spec = resolveEllipticalSpec(targetPath);
    if (!spec) return [];
    const intervals = buildEllipticalSubIntervals(spec, cuts);
    const clickAngle = EllipticalArcEntity.computeParametricAngle(
      spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, clickLoc.point
    );
    const bestIdx = findClickedEllipticalIntervalIndex(intervals, clickAngle);
    const best = bestIdx !== -1 ? intervals[bestIdx] : null;
    if (!best || best.sweep <= 1e-4) return [];
    const arcEntity = EllipticalArcEntity.create(
      spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, best.startAngle, best.endAngle,
      { paper: paperInst, anticlockwise: best.anticlockwise }
    );
    const item = arcEntity?.paperItem || arcEntity;
    if (!item) return [];
    item.remove();
    return [item];
  }

  const clickOffset = clickLoc.offset;
  const nextCutIdx = cuts.findIndex((c) => clickOffset < c.offset);

  if (targetPath.closed) {
    if (cuts.length < 2) return [];
    const startCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[cuts.length - 1] : cuts[nextCutIdx - 1];
    const endCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[0] : cuts[nextCutIdx];
    const discardedArc = extractClosedArc(targetPath, startCut, endCut);
    return discardedArc ? [discardedArc] : [];
  }

  if (nextCutIdx === 0) {
    const discarded = extractOpenSlice(targetPath, 0, cuts[0].offset, null, cuts[0]);
    return discarded ? [discarded] : [];
  }

  if (nextCutIdx === -1) {
    const lastCut = cuts[cuts.length - 1];
    const discarded = extractOpenSlice(targetPath, lastCut.offset, targetPath.length, lastCut, null);
    return discarded ? [discarded] : [];
  }

  const leftCut = cuts[nextCutIdx - 1];
  const rightCut = cuts[nextCutIdx];
  const discardedMiddle = extractOpenSlice(targetPath, leftCut.offset, rightCut.offset, leftCut, rightCut);
  return discardedMiddle ? [discardedMiddle] : [];
}

export function extractBoxTrimDiscardedPaths(paperInst, targetPath, cuts, boxBounds, isWindowSelection) {
  if (!paperInst || !targetPath || !Array.isArray(cuts) || cuts.length === 0 || !boxBounds) {
    return [];
  }

  const data = targetPath.data || {};
  const isCircular = Boolean(data.isCircleEntity || data.isArcEntity);
  const isElliptical = Boolean(data.isEllipseEntity || data.isEllipticalArcEntity);

  if (isCircular) {
    const spec = resolveCircularSpec(targetPath);
    if (!spec) return [];
    const intervals = buildArcSubIntervals(spec, cuts);
    return intervals
      .filter((iv) => iv.sweep > 1e-4 && isArcIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection))
      .map((iv) => {
        const arcEnt = ArcEntity.create(spec.center, spec.radius, iv.startAngle, iv.endAngle, {
          paper: paperInst,
          anticlockwise: iv.anticlockwise
        });
        const item = arcEnt?.paperItem || arcEnt;
        item?.remove?.();
        return item;
      })
      .filter(Boolean);
  }

  if (isElliptical) {
    const spec = resolveEllipticalSpec(targetPath);
    if (!spec) return [];
    const intervals = buildEllipticalSubIntervals(spec, cuts);
    return intervals
      .filter((iv) => iv.sweep > 1e-4 && isEllipticalIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection))
      .map((iv) => {
        const arcEnt = EllipticalArcEntity.create(
          spec.center, spec.radiusX, spec.radiusY, spec.rotationAngle, iv.startAngle, iv.endAngle,
          { paper: paperInst, anticlockwise: iv.anticlockwise }
        );
        const item = arcEnt?.paperItem || arcEnt;
        item?.remove?.();
        return item;
      })
      .filter(Boolean);
  }

  const totalLen = targetPath.length;
  const MIN_SEG = 1e-5;
  const discarded = [];

  if (!targetPath.closed) {
    for (let i = 0; i <= cuts.length; i++) {
      const startOffset = i === 0 ? 0 : cuts[i - 1].offset;
      const endOffset = i === cuts.length ? totalLen : cuts[i].offset;
      if (endOffset - startOffset <= MIN_SEG) continue;
      if (isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection)) {
        const slice = extractOpenSlice(targetPath, startOffset, endOffset, i === 0 ? null : cuts[i - 1], i === cuts.length ? null : cuts[i]);
        if (slice) discarded.push(slice);
      }
    }
    return discarded;
  }

  const k = cuts.length;
  for (let i = 0; i < k; i++) {
    const startCut = cuts[i];
    const endCut = cuts[(i + 1) % k];
    const startOffset = startCut.offset;
    const endOffset = (i + 1 < k) ? endCut.offset : (endCut.offset + totalLen);
    if (endOffset - startOffset <= MIN_SEG) continue;
    if (isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection)) {
      const arc = extractClosedArc(targetPath, startCut, endCut);
      if (arc) discarded.push(arc);
    }
  }
  return discarded;
}

// --- Particionado y recorte preservando sub-tramos de PolyCurve / Rectangle ---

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

  // Ordenar por offset creciente sobre targetPath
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

    // Si el primer sub-tramo no empieza en offset 0 (targetPath.firstSegment está dentro del último tramo),
    // partir el último tramo en offset 0 para cubrir [0, totalLen] sin huecos.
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
    const endOff = endCut.offset >= startCut.offset ? endCut.offset : (endCut.offset + totalLen);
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
