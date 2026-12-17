/**
 * services/engines/modify/TrimSliceHelper.js
 * Fachada de helpers geométricos para particionar y previsualizar descartes en operaciones Trim.
 */

import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import {
  extractOpenSlice,
  extractClosedArc,
  isSubIntervalSelectedByBox
} from './TrimPathSliceHelper.js';
import {
  resolveCircularSpec,
  angleOfPoint,
  buildArcSubIntervals,
  isArcIntervalInBox,
  resolveEllipticalSpec,
  buildEllipticalSubIntervals,
  isEllipticalIntervalInBox,
  findClickedEllipticalIntervalIndex
} from './TrimAnalyticArcHelper.js';

export {
  extractTrimRemainingPaths,
  extractBoxTrimRemainingPaths,
  extractSplitAllPaths
} from './TrimPathSliceHelper.js';

export {
  extractCircularTrimArcs,
  extractBoxCircularTrimArcs,
  extractCircularSplitArcs,
  extractEllipticalTrimArcs,
  extractBoxEllipticalTrimArcs,
  extractEllipticalSplitArcs
} from './TrimAnalyticArcHelper.js';

export {
  extractPolyCurveTrimPaths,
  extractBoxPolyCurveTrimPaths,
  extractPolyCurveSplitPaths
} from './TrimPolyCurveHelper.js';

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
