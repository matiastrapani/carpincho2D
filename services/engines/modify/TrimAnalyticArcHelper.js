/**
 * services/engines/modify/TrimAnalyticArcHelper.js
 * Recorte y división analítica de círculos, arcos, elipses y arcos elípticos en operaciones Trim.
 */

import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';

const RAD_TO_DEG = 180 / Math.PI;

export function resolveCircularSpec(targetPath) {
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

export function angleOfPoint(center, pt) {
  return ArcEntity.normalizeAngle(Math.atan2(pt.y - center.y, pt.x - center.x) * RAD_TO_DEG);
}

export function buildArcSubIntervals(spec, cuts) {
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

export function isArcIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection) {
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

export function resolveEllipticalSpec(targetPath) {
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

export function buildEllipticalSubIntervals(spec, cuts) {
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

export function isEllipticalIntervalInBox(paperInst, spec, iv, boxBounds, isWindowSelection) {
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

export function findClickedEllipticalIntervalIndex(intervals, clickAngle) {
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
