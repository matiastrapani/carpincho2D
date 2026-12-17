/**
 * services/engines/modify/TrimPathSliceHelper.js
 * Helpers geométricos puros para particionar trazados Paper.js abiertos/cerrados en operaciones Trim.
 */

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

export function extractOpenSlice(targetPath, startOffset, endOffset, startCut, endCut) {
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

export function extractClosedArc(targetPath, startCut, endCut) {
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

export function isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection) {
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

export function resolveExactCutPoint(cut, targetPath) {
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
