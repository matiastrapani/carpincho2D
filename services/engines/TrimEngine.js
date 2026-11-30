/**
 * services/engines/TrimEngine.js
 * Motor topológico de recortes (Trim individual y por recuadro) sobre entidades vectoriales.
 */

import { TrimCommand, BatchTrimCommand } from '../commands/cadCommands.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { CAD_THEME } from '../../config/cadTheme.js';
import {
  intersectCircleCircle,
  intersectCircleWithPath
} from './CircleIntersectionMath.js';

export class TrimEngine {
  constructor(cadService) {
    this.service = cadService;
  }

  _getPaper() {
    return this.service._getPaper();
  }

  _getLayerManager() {
    return this.service.layerManager || this.service.utils?.layerManager || null;
  }

  performTrim(targetPath, clickPt, renderBezierFn) {
    const p = this._getPaper();
    if (!this.service.trimCuttingBoundaries.length || !(targetPath instanceof p.Path)) return;

    const layerId = String(targetPath.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this._getLayerManager()?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) return;

    const clickLoc = targetPath.getNearestLocation(clickPt);
    if (!clickLoc) return;
    const clickTolerance = 15 / (p.view?.zoom || 1);
    if (clickLoc.point.getDistance(clickPt) > clickTolerance) return;

    const cuts = this._collectTrimCuts(targetPath);
    if (cuts.length === 0) return;
    if (targetPath.closed && cuts.length < 2) return;

    const wasBoundary = this.service.trimCuttingBoundaries.includes(targetPath);
    const wasSelected = this.service.selectedEntities.includes(targetPath);
    const origIdx = this.service.entities.indexOf(targetPath);

    const remainingPaths = this._extractTrimRemainingPaths(targetPath, cuts, clickLoc.offset);
    if (remainingPaths.length === 0) return;

    this._applyTrimMetadata(targetPath, remainingPaths);
    this.service.executeCommand(new TrimCommand(this.service, targetPath, remainingPaths, origIdx));

    if (wasBoundary) {
      this._replaceBoundary(targetPath, remainingPaths);
    }
    if (wasSelected) {
      this._replaceSelection(remainingPaths);
    }

    this.service.utils?.selectionRenderEngine?.updateEntitiesStroke?.();
    if (renderBezierFn) renderBezierFn();
  }

  performBoxTrim(boxBounds, isWindowSelection, renderBezierFn) {
    const p = this._getPaper();
    if (!this.service.trimCuttingBoundaries.length || !boxBounds) return;

    const boundariesSnapshot = [...this.service.trimCuttingBoundaries];
    const layerManager = this._getLayerManager();
    const paddedBox = boxBounds.expand(1e-3);

    const candidates = (this.service.entities || []).filter((ent) => {
      if (!(ent instanceof p.Path) || ent.data?.isPointEntity || ent.visible === false) return false;
      if (!ent.bounds || (!paddedBox.intersects(ent.bounds) && !paddedBox.contains(ent.bounds))) return false;

      const layerId = String(ent.data?.layerId || DEFAULT_LAYER_ID);
      const layer = layerManager?.layers?.get(layerId);
      return !(layer && (layer.locked || layer.visible === false));
    });

    if (candidates.length === 0) return;

    const batchCommands = [];
    const boundaryReplacements = [];
    const selectionReplacements = [];

    candidates.forEach((targetPath) => {
      const cuts = this._collectTrimCuts(targetPath, boundariesSnapshot);
      if (cuts.length === 0) return;
      if (targetPath.closed && cuts.length < 2) return;

      const remainingPaths = this._extractBoxTrimRemainingPaths(targetPath, cuts, boxBounds, isWindowSelection);
      if (remainingPaths === null) return;

      const wasBoundary = this.service.trimCuttingBoundaries.includes(targetPath);
      const wasSelected = this.service.selectedEntities.includes(targetPath);
      const origIdx = this.service.entities.indexOf(targetPath);

      this._applyTrimMetadata(targetPath, remainingPaths);
      batchCommands.push(new TrimCommand(this.service, targetPath, remainingPaths, origIdx));

      if (wasBoundary) {
        boundaryReplacements.push({ oldPath: targetPath, newPaths: remainingPaths });
      }
      if (wasSelected) {
        selectionReplacements.push(...remainingPaths);
      }
    });

    if (batchCommands.length === 0) return;

    this.service.executeCommand(new BatchTrimCommand(batchCommands));
    boundaryReplacements.forEach(({ oldPath, newPaths }) => this._replaceBoundary(oldPath, newPaths));

    if (selectionReplacements.length > 0) {
      this._replaceSelection(selectionReplacements);
    }

    this.service.utils?.selectionRenderEngine?.updateEntitiesStroke?.();
    if (renderBezierFn) renderBezierFn();
  }

  _applyTrimMetadata(targetPath, remainingPaths) {
    const origData = targetPath.data ? { ...targetPath.data } : {};
    const fallbackColor = CAD_THEME.properties.customFallbackColor;
    const resolvedOrigColor = this.service.utils?.propertyManager
      ? this.service.utils.propertyManager.getResolvedColor(targetPath)
      : (origData.origStrokeColor || targetPath.strokeColor || fallbackColor);
    const origStrokeWidth = origData.origStrokeWidth || targetPath.strokeWidth || 2;

    remainingPaths.forEach((segPath) => {
      segPath.data = { ...origData };
      delete segPath.data.isCircleEntity;
      segPath.strokeColor = resolvedOrigColor;
      segPath.strokeWidth = origStrokeWidth;
      segPath.closed = false;
    });
  }

  _replaceBoundary(oldPath, newPaths) {
    const bIdx = this.service.trimCuttingBoundaries.indexOf(oldPath);
    if (bIdx !== -1) {
      this.service.trimCuttingBoundaries.splice(bIdx, 1, ...newPaths);
    } else {
      this.service.trimCuttingBoundaries.push(...newPaths);
    }
  }

  _replaceSelection(newPaths) {
    newPaths.forEach((segPath) => this.service.selectEntity(segPath, true));
    this.service.editingEntities = [];
    this.service.deselectAllSegments();
  }

  _extractTrimRemainingPaths(targetPath, cuts, clickOffset) {
    const nextCutIdx = cuts.findIndex((c) => clickOffset < c.offset);

    if (targetPath.closed) {
      const startCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[cuts.length - 1] : cuts[nextCutIdx - 1];
      const endCut = (nextCutIdx === -1 || nextCutIdx === 0) ? cuts[0] : cuts[nextCutIdx];
      const arc = this._extractClosedArc(targetPath, endCut, startCut);
      return arc ? [arc] : [];
    }

    if (nextCutIdx === 0) {
      const kept = this._extractOpenSlice(targetPath, cuts[0].offset, targetPath.length, cuts[0], null);
      return kept ? [kept] : [];
    }

    if (nextCutIdx === -1) {
      const lastCut = cuts[cuts.length - 1];
      const kept = this._extractOpenSlice(targetPath, 0, lastCut.offset, null, lastCut);
      return kept ? [kept] : [];
    }

    const leftCut = cuts[nextCutIdx - 1];
    const rightCut = cuts[nextCutIdx];

    const result = [];
    const leftSlice = this._extractOpenSlice(targetPath, 0, leftCut.offset, null, leftCut);
    const rightSlice = this._extractOpenSlice(targetPath, rightCut.offset, targetPath.length, rightCut, null);
    if (leftSlice) result.push(leftSlice);
    if (rightSlice) result.push(rightSlice);
    return result;
  }

  _extractBoxTrimRemainingPaths(targetPath, cuts, boxBounds, isWindowSelection) {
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
          ? this._isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection)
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
        .map((run) => this._extractOpenSlice(targetPath, run.startOffset, run.endOffset, run.startCut, run.endCut))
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
        ? this._isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection)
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
      .map((run) => this._extractClosedArc(targetPath, run.startCut, run.endCut))
      .filter(Boolean);
  }

  _extractOpenSlice(targetPath, startOffset, endOffset, startCut, endCut) {
    const slice = targetPath.clone({ insert: false });

    if (endCut) {
      const rightLoc = slice.getLocationAt(Math.min(endCut.offset, slice.length));
      if (!rightLoc) {
        slice.remove();
        return null;
      }
      const discardedRight = slice.splitAt(rightLoc);
      if (discardedRight) discardedRight.remove();

      const exactEndPt = this._resolveExactCutPoint(endCut, targetPath);
      if (exactEndPt && slice.lastSegment) {
        slice.lastSegment.point = exactEndPt;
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

      const exactStartPt = this._resolveExactCutPoint(startCut, targetPath);
      if (exactStartPt && keptRight.firstSegment) {
        keptRight.firstSegment.point = exactStartPt;
      }
      return keptRight;
    }

    return slice;
  }

  _extractClosedArc(targetPath, startCut, endCut) {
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

    const exactStartPt = this._resolveExactCutPoint(startCut, targetPath);
    if (exactStartPt) {
      arcPath.firstSegment.point = exactStartPt.clone();
      arcPath.lastSegment.point = exactStartPt.clone();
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

    const exactEndPt = this._resolveExactCutPoint(endCut, targetPath);
    if (exactEndPt && arcPath.lastSegment) {
      arcPath.lastSegment.point = exactEndPt.clone();
    }

    return arcPath;
  }

  _isSubIntervalSelectedByBox(targetPath, startOffset, endOffset, boxBounds, isWindowSelection) {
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

    const samplePts = [...orderedPts];
    if (targetPath.segments) {
      targetPath.segments.forEach((seg) => {
        const loc = seg.location;
        if (!loc) return;
        let segOff = loc.offset;
        if (targetPath.closed && segOff < startOffset) segOff += totalLen;
        if (segOff > startOffset + 1e-5 && segOff < endOffset - 1e-5) {
          samplePts.push(seg.point);
        }
      });
    }

    if (samplePts.length === 0) return false;

    if (isWindowSelection) {
      const paddedRect = boxBounds.expand(1e-3);
      return samplePts.every((pt) => paddedRect.contains(pt));
    }

    if (samplePts.some((pt) => boxBounds.contains(pt))) return true;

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

  _collectTrimCuts(targetPath, boundariesList = this.service.trimCuttingBoundaries) {
    const p = this._getPaper();
    const OFFSET_EPSILON = 1e-4;
    const TJUNCTION_TOL = 1e-3;
    const totalLen = targetPath.length;
    const isCircleTarget = Boolean(targetPath.data?.isCircleEntity);
    const rawCuts = [];

    boundariesList.forEach((boundary) => {
      if (!boundary || !boundary.parent) return;

      if (boundary === targetPath) {
        targetPath.getIntersections().forEach((c) => {
          if (!c || c.offset === undefined) return;
          const off1 = c.offset;
          const off2 = c.intersection?.offset;
          if (off2 !== undefined) {
            const rawDiff = Math.abs(off1 - off2);
            const arcSep = targetPath.closed ? Math.min(rawDiff, totalLen - rawDiff) : rawDiff;
            if (arcSep < OFFSET_EPSILON) return;
            rawCuts.push({ offset: off1, point: c.point.clone(), boundary });
            rawCuts.push({ offset: off2, point: c.point.clone(), boundary });
          } else {
            rawCuts.push({ offset: off1, point: c.point.clone(), boundary });
          }
        });
        if (!targetPath.closed) this._collectSelfTJunctions(targetPath, rawCuts, TJUNCTION_TOL);
        return;
      }

      if (targetPath.bounds && boundary.bounds && !targetPath.bounds.expand(1e-3).intersects(boundary.bounds)) {
        return;
      }

      const isCircleBoundary = Boolean(boundary.data?.isCircleEntity);
      if (isCircleTarget || isCircleBoundary) {
        const exactPts = (isCircleTarget && isCircleBoundary)
          ? intersectCircleCircle(p, targetPath, boundary)
          : isCircleTarget
            ? intersectCircleWithPath(p, targetPath, boundary)
            : intersectCircleWithPath(p, boundary, targetPath);

        exactPts.forEach((pt) => {
          const loc = targetPath.getNearestLocation(pt);
          if (loc) rawCuts.push({ offset: loc.offset, point: pt.clone(), boundary, isExactAnalytic: true });
        });

        if (isCircleTarget && !boundary.closed && boundary.segments?.length >= 2) {
          const center = targetPath.position;
          const radius = targetPath.data?.radius || (targetPath.bounds.width / 2);
          [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
            const radialVec = endPt.subtract(center);
            const dist = radialVec.length;
            if (dist > 1e-12 && Math.abs(dist - radius) <= TJUNCTION_TOL) {
              const exactPt = center.add(radialVec.normalize(radius));
              if (!exactPts.some((pt) => pt.getDistance(exactPt) <= TJUNCTION_TOL * 2)) {
                const loc = targetPath.getNearestLocation(exactPt);
                if (loc) rawCuts.push({ offset: loc.offset, point: exactPt, boundary, isExactAnalytic: true });
              }
            }
          });
        }
        return;
      }

      targetPath.getIntersections(boundary).forEach((c) => {
        if (c && c.offset !== undefined) rawCuts.push({ offset: c.offset, point: c.point.clone(), boundary });
      });

      if (!boundary.closed && boundary.segments?.length >= 2) {
        [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
          const nearestLoc = targetPath.getNearestLocation(endPt);
          if (nearestLoc && nearestLoc.point.getDistance(endPt) <= TJUNCTION_TOL) {
            rawCuts.push({ offset: nearestLoc.offset, point: endPt.clone(), boundary });
          }
        });
      }
    });

    rawCuts.sort((a, b) => a.offset - b.offset);

    const uniqueCuts = [];
    rawCuts.forEach((item) => {
      if (!targetPath.closed && (item.offset <= OFFSET_EPSILON || item.offset >= totalLen - OFFSET_EPSILON)) return;
      if (!uniqueCuts.some((existing) => Math.abs(existing.offset - item.offset) < OFFSET_EPSILON)) {
        uniqueCuts.push(item);
      }
    });

    return uniqueCuts;
  }

  _collectSelfTJunctions(targetPath, rawCuts, tol) {
    const curves = targetPath.curves || [];
    const totalLen = targetPath.length;
    const minSep = Math.max(tol * 2, 1e-3);
    if (curves.length === 0 || totalLen <= minSep * 2) return;

    const endpoints = [
      { pt: targetPath.firstSegment.point, selfOffset: 0 },
      { pt: targetPath.lastSegment.point, selfOffset: totalLen }
    ];

    let curveStartOffset = 0;
    curves.forEach((curve) => {
      const curveLen = curve.length;
      const curveEndOffset = curveStartOffset + curveLen;

      if (curveLen > 1e-6) {
        endpoints.forEach(({ pt, selfOffset }) => {
          const touchesStart = Math.abs(selfOffset - curveStartOffset) < 1e-6;
          const touchesEnd = Math.abs(selfOffset - curveEndOffset) < 1e-6;

          if (touchesStart || touchesEnd) {
            if (curve.isLinear() || curveLen <= minSep * 2) return;
            const tStart = touchesStart ? curve.getTimeAt(minSep) : 0;
            const tEnd = touchesEnd ? curve.getTimeAt(curveLen - minSep) : 1;
            if (tStart == null || tEnd == null || tEnd - tStart <= 1e-5) return;

            const subCurve = curve.getPart(tStart, tEnd);
            const loc = subCurve?.getNearestLocation(pt);
            if (!loc || loc.point.getDistance(pt) > tol) return;

            const subTime = loc.time ?? loc.parameter;
            const origTime = tStart + subTime * (tEnd - tStart);
            const pathOffset = curveStartOffset + curve.getOffsetAt(origTime);
            if (Math.abs(pathOffset - selfOffset) <= minSep) return;

            rawCuts.push({ offset: pathOffset, point: pt.clone(), boundary: targetPath });
            return;
          }

          const loc = curve.getNearestLocation(pt);
          if (!loc || loc.point.getDistance(pt) > tol || Math.abs(loc.offset - selfOffset) <= minSep) return;
          rawCuts.push({ offset: loc.offset, point: pt.clone(), boundary: targetPath });
        });
      }

      curveStartOffset = curveEndOffset;
    });
  }

  _resolveExactCutPoint(cut, targetPath) {
    if (!cut || !cut.point) return null;
    if (cut.isExactAnalytic || cut.boundary?.data?.isCircleEntity) {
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
}