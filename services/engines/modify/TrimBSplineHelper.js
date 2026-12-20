/**
 * services/engines/modify/TrimBSplineHelper.js
 * Recorte y partición paramétrica de BSplineEntity preservando el polígono de control ajustado.
 */

import { BSplineEntity } from '../../../entities/BSplineEntity.js';
import {
  findClosestBSplineParam,
  mapLengthRatioToBSplineParam,
  refineBSplineParamNearGuess,
  sliceBSpline
} from '../curves/BSplineMath.js';
import { isSubIntervalSelectedByBox } from './TrimPathSliceHelper.js';

const MIN_SEG = 1e-5;

function buildSubBSpline(paperInst, controlPoints, uStart, uEnd, closed, knots = null) {
  const sliced = sliceBSpline(controlPoints, uStart, uEnd, { closed, knots });
  const subCps = sliced?.controlPoints;
  if (!subCps || subCps.length < BSplineEntity.MIN_CONTROL_POINTS) return null;
  return BSplineEntity.create(subCps, {
    paper: paperInst,
    closed: false,
    knots: sliced.knots || null
  });
}

function cutToU(controlPoints, closed, knots, cut, totalLen) {
  if (Number.isFinite(cut?.offset) && totalLen > 1e-9) {
    const ratio = Math.max(0, Math.min(1, cut.offset / totalLen));
    const uGuess = mapLengthRatioToBSplineParam(controlPoints, ratio, { closed, knots });
    if (cut?.point) {
      return refineBSplineParamNearGuess(controlPoints, cut.point, uGuess, { closed, knots });
    }
    return uGuess;
  }
  if (cut?.point) {
    return findClosestBSplineParam(controlPoints, cut.point, { closed, knots });
  }
  return 0;
}

export function extractBSplineTrimEntities(paperInst, targetPath, cuts, clickOffset) {
  const cps = targetPath?.data?.controlPoints;
  if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) return null;
  const closed = Boolean(targetPath.closed || targetPath.data?.closed);
  const knots = Array.isArray(targetPath?.data?.knots) ? targetPath.data.knots : null;
  const totalLen = targetPath.length;
  const nextCutIdx = cuts.findIndex((c) => clickOffset < c.offset);

  if (closed) {
    if (cuts.length < 2) return [];
    const startCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[cuts.length - 1] : cuts[nextCutIdx - 1];
    const endCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[0] : cuts[nextCutIdx];
    const uStart = cutToU(cps, true, knots, endCut, totalLen);
    const uEnd = cutToU(cps, true, knots, startCut, totalLen);
    const kept = buildSubBSpline(paperInst, cps, uStart, uEnd, true, knots);
    return kept ? [kept] : [];
  }

  if (nextCutIdx === 0) {
    const uStart = cutToU(cps, false, knots, cuts[0], totalLen);
    const kept = buildSubBSpline(paperInst, cps, uStart, 1, false, knots);
    return kept ? [kept] : [];
  }

  if (nextCutIdx === -1) {
    const uEnd = cutToU(cps, false, knots, cuts[cuts.length - 1], totalLen);
    const kept = buildSubBSpline(paperInst, cps, 0, uEnd, false, knots);
    return kept ? [kept] : [];
  }

  const leftCut = cuts[nextCutIdx - 1];
  const rightCut = cuts[nextCutIdx];
  const result = [];
  const left = buildSubBSpline(paperInst, cps, 0, cutToU(cps, false, knots, leftCut, totalLen), false, knots);
  const right = buildSubBSpline(paperInst, cps, cutToU(cps, false, knots, rightCut, totalLen), 1, false, knots);
  if (left) result.push(left);
  if (right) result.push(right);
  return result;
}

export function extractBoxBSplineTrimEntities(paperInst, targetPath, cuts, boxBounds, isWindowSelection) {
  const cps = targetPath?.data?.controlPoints;
  if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) return null;
  const closed = Boolean(targetPath.closed || targetPath.data?.closed);
  const knots = Array.isArray(targetPath?.data?.knots) ? targetPath.data.knots : null;
  const totalLen = targetPath.length;

  if (!closed) {
    const intervals = [];
    for (let i = 0; i <= cuts.length; i += 1) {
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

    const runs = [];
    let current = null;
    intervals.forEach((iv) => {
      if (!iv.discard) {
        if (!current) current = { startCut: iv.startCut, endCut: iv.endCut };
        else current.endCut = iv.endCut;
      } else if (current) {
        runs.push(current);
        current = null;
      }
    });
    if (current) runs.push(current);

    return runs
      .map((run) => buildSubBSpline(
        paperInst,
        cps,
        run.startCut ? cutToU(cps, false, knots, run.startCut, totalLen) : 0,
        run.endCut ? cutToU(cps, false, knots, run.endCut, totalLen) : 1,
        false,
        knots
      ))
      .filter(Boolean);
  }

  const k = cuts.length;
  if (k < 2) return null;

  const arcs = [];
  for (let i = 0; i < k; i += 1) {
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
  const keptRuns = [];
  let currentRun = null;

  for (let step = 0; step < k; step += 1) {
    const arc = arcs[(firstDiscardedIdx + step) % k];
    if (!arc.discard) {
      if (!currentRun) {
        currentRun = { startCut: arc.startCut, endCut: arc.endCut };
      } else {
        currentRun.endCut = arc.endCut;
      }
    } else if (currentRun) {
      keptRuns.push(currentRun);
      currentRun = null;
    }
  }
  if (currentRun) keptRuns.push(currentRun);

  return keptRuns
    .map((run) => {
      const uStart = cutToU(cps, true, knots, run.startCut, totalLen);
      const uEnd = cutToU(cps, true, knots, run.endCut, totalLen);
      return buildSubBSpline(paperInst, cps, uStart, uEnd, true, knots);
    })
    .filter(Boolean);
}

export function extractBSplineSplitEntities(paperInst, targetPath, cuts) {
  const cps = targetPath?.data?.controlPoints;
  if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) return null;
  const closed = Boolean(targetPath.closed || targetPath.data?.closed);
  const knots = Array.isArray(targetPath?.data?.knots) ? targetPath.data.knots : null;
  const totalLen = targetPath.length;
  const pieces = [];

  if (!closed) {
    for (let i = 0; i <= cuts.length; i += 1) {
      const startOffset = i === 0 ? 0 : cuts[i - 1].offset;
      const endOffset = i === cuts.length ? totalLen : cuts[i].offset;
      if (endOffset - startOffset <= MIN_SEG) continue;
      const startCut = i === 0 ? null : cuts[i - 1];
      const endCut = i === cuts.length ? null : cuts[i];
      const ent = buildSubBSpline(
        paperInst,
        cps,
        startCut ? cutToU(cps, false, knots, startCut, totalLen) : 0,
        endCut ? cutToU(cps, false, knots, endCut, totalLen) : 1,
        false,
        knots
      );
      if (ent) pieces.push(ent);
    }
    return pieces.length >= 2 ? pieces : [];
  }

  const k = cuts.length;
  if (k < 2) return [];

  for (let i = 0; i < k; i += 1) {
    const startCut = cuts[i];
    const endCut = cuts[(i + 1) % k];
    const startOffset = startCut.offset;
    const endOffset = (i + 1 < k) ? endCut.offset : (endCut.offset + totalLen);
    if (endOffset - startOffset <= MIN_SEG) continue;

    const uStart = cutToU(cps, true, knots, startCut, totalLen);
    const uEnd = cutToU(cps, true, knots, endCut, totalLen);
    const ent = buildSubBSpline(paperInst, cps, uStart, uEnd, true, knots);
    if (ent) pieces.push(ent);
  }
  return pieces.length >= 2 ? pieces : [];
}
