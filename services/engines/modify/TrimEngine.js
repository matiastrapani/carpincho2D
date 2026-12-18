/**
 * services/engines/TrimEngine.js
 * Motor topológico de recortes (Trim individual y por recuadro) sobre entidades vectoriales.
 */

import { TrimCommand, BatchTrimCommand } from '../../commands/EditCommands.js';
import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import {
  extractBoxTrimDiscardedPaths,
  extractTrimDiscardedPaths,
  extractTrimRemainingPaths,
  extractBoxTrimRemainingPaths,
  extractCircularTrimArcs,
  extractBoxCircularTrimArcs,
  extractEllipticalTrimArcs,
  extractBoxEllipticalTrimArcs,
  extractSplitAllPaths,
  extractCircularSplitArcs,
  extractEllipticalSplitArcs,
  extractPolyCurveTrimPaths,
  extractBoxPolyCurveTrimPaths,
  extractPolyCurveSplitPaths
} from './TrimSliceHelper.js';
import {
  extractBSplineTrimEntities,
  extractBoxBSplineTrimEntities,
  extractBSplineSplitEntities
} from './TrimBSplineHelper.js';
import { projectPointOntoDivisibleEntity } from '../GeometryEngine.js';
import { collectTrimCuts } from './TrimCutCollector.js';
import {
  applyTrimMetadata,
  replaceTrimBoundary,
  replaceTrimSelection
} from './TrimMetadataHelper.js';

export class TrimEngine {
  constructor(cadService) {
    this.service = cadService;
  }

  _getPaper() {
    return this.service._getPaper();
  }

  _getLayerManager() {
    return this.service.layerManager || this.service.runtime?.layerManager || null;
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _resolveDomainEntity(entityOrItem) {
    return BaseEntity.fromItem(entityOrItem);
  }

  previewTrim(targetPath, cursorPt) {
    const p = this._getPaper();
    const targetItem = this._resolvePaperItem(targetPath);
    if (!p || !cursorPt || !this.service.trimCuttingBoundaries?.length || !(targetItem instanceof p.Path)) {
      return null;
    }

    const layerId = String(targetItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this._getLayerManager()?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) return null;

    const clickLoc = targetItem.getNearestLocation(cursorPt);
    if (!clickLoc) return null;
    const clickTolerance = 15 / (p.view?.zoom || 1);
    if (clickLoc.point.getDistance(cursorPt) > clickTolerance) return null;

    const cuts = this._collectTrimCuts(targetItem);
    if (cuts.length === 0) return null;
    if (targetItem.closed && cuts.length < 2) return null;

    const discardedPaths = extractTrimDiscardedPaths(p, targetItem, cuts, clickLoc);
    if (!discardedPaths || discardedPaths.length === 0) return null;

    return {
      targetItem,
      discardedPaths
    };
  }

  previewSplit(targetPath, cursorPt) {
    const p = this._getPaper();
    const targetItem = this._resolvePaperItem(targetPath);
    if (!p || !cursorPt || !this.service.trimCuttingBoundaries?.length || !(targetItem instanceof p.Path)) {
      return null;
    }

    const layerId = String(targetItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this._getLayerManager()?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) return null;

    const clickLoc = targetItem.getNearestLocation(cursorPt);
    if (!clickLoc) return null;
    const clickTolerance = 15 / (p.view?.zoom || 1);
    if (clickLoc.point.getDistance(cursorPt) > clickTolerance) return null;

    const cuts = this._collectTrimCuts(targetItem);
    if (cuts.length === 0) return null;
    if (targetItem.closed && cuts.length < 2) return null;

    return {
      targetItem,
      cutPoints: cuts.map((c) => c.point.clone())
    };
  }

  previewBoxTrim(boxBounds, isWindowSelection, { cutCache = null, maxCandidates = 120 } = {}) {
    const p = this._getPaper();
    if (!p || !boxBounds || !this.service.trimCuttingBoundaries?.length) return [];

    const boundariesSnapshot = [...this.service.trimCuttingBoundaries];
    const layerManager = this._getLayerManager();
    const paddedBox = boxBounds.expand(1e-3);

    const candidates = (this.service.entities || [])
      .map((rawEnt) => this._resolvePaperItem(rawEnt))
      .filter((ent) => {
        const domain = this._resolveDomainEntity(ent);
        const isPoint = domain?.type === 'point' || Boolean(ent?.data?.isPointEntity);
        if (!(ent instanceof p.Path) || isPoint || ent.visible === false) return false;
        if (!ent.bounds || (!paddedBox.intersects(ent.bounds) && !paddedBox.contains(ent.bounds))) return false;

        const layerId = String(ent.data?.layerId || DEFAULT_LAYER_ID);
        const layer = layerManager?.layers?.get(layerId);
        return !(layer && (layer.locked || layer.visible === false));
      });

    if (candidates.length === 0 || candidates.length > maxCandidates) return [];

    const results = [];
    candidates.forEach((targetPath) => {
      let cuts;
      if (cutCache && cutCache.has(targetPath)) {
        cuts = cutCache.get(targetPath);
      } else {
        cuts = this._collectTrimCuts(targetPath, boundariesSnapshot);
        if (cutCache) cutCache.set(targetPath, cuts);
      }

      if (!cuts || cuts.length === 0) return;
      if (targetPath.closed && cuts.length < 2) return;

      const discardedPaths = extractBoxTrimDiscardedPaths(p, targetPath, cuts, boxBounds, isWindowSelection);
      if (discardedPaths && discardedPaths.length > 0) {
        results.push({ targetItem: targetPath, discardedPaths });
      }
    });

    return results;
  }

  performTrim(targetPath, clickPt, renderBezierFn) {
    const p = this._getPaper();
    const targetItem = this._resolvePaperItem(targetPath);
    if (!this.service.trimCuttingBoundaries.length || !(targetItem instanceof p.Path)) return false;

    const layerId = String(targetItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this._getLayerManager()?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) return false;

    const clickLoc = targetItem.getNearestLocation(clickPt);
    if (!clickLoc) return false;
    const clickTolerance = 15 / (p.view?.zoom || 1);
    if (clickLoc.point.getDistance(clickPt) > clickTolerance) return false;

    const cuts = this._collectTrimCuts(targetItem);
    if (cuts.length === 0) return false;
    if (targetItem.closed && cuts.length < 2) return false;

    const wasBoundary = this.service.trimCuttingBoundaries.some((entry) => this._resolvePaperItem(entry) === targetItem);
    const wasSelected = this.service.selectedEntities.some((entry) => this._resolvePaperItem(entry) === targetItem);
    const targetDomain = this._resolveDomainEntity(targetItem);
    const origIdx = this.service.entities.findIndex(
      (entry) => this._resolvePaperItem(entry) === targetItem || (targetDomain && entry === targetDomain)
    );

    const isCircularTarget = targetDomain?.type === 'circle' || targetDomain?.type === 'arc' ||
      Boolean(targetItem.data?.isCircleEntity || targetItem.data?.isArcEntity);
    const isEllipticalTarget = targetDomain?.type === 'ellipse' || targetDomain?.type === 'elliptical_arc' ||
      Boolean(targetItem.data?.isEllipseEntity || targetItem.data?.isEllipticalArcEntity);
    const isPolyCurveLikeTarget = targetDomain?.type === 'rectangle' || targetDomain?.type === 'polycurve' ||
      Boolean(targetItem.data?.isRectangleEntity || targetItem.data?.isPolyCurve);
    const isBSplineTarget = targetDomain?.type === 'bspline' || Boolean(targetItem.data?.isBSpline);
    const remainingPaths = isCircularTarget
      ? extractCircularTrimArcs(p, targetItem, cuts, clickLoc.point)
      : isEllipticalTarget
        ? extractEllipticalTrimArcs(p, targetItem, cuts, clickLoc.point)
        : isPolyCurveLikeTarget
          ? (extractPolyCurveTrimPaths(p, targetItem, targetDomain, cuts, clickLoc.offset) ?? extractTrimRemainingPaths(targetItem, cuts, clickLoc.offset))
          : isBSplineTarget
            ? (extractBSplineTrimEntities(p, targetItem, cuts, clickLoc.offset) ?? extractTrimRemainingPaths(targetItem, cuts, clickLoc.offset))
            : extractTrimRemainingPaths(targetItem, cuts, clickLoc.offset);
    if (remainingPaths.length === 0) return false;

    const remainingDomains = this._applyTrimMetadata(targetItem, remainingPaths, new Set());
    this.service.executeCommand(new TrimCommand(this.service, targetDomain || targetItem, remainingDomains, origIdx));

    if (wasBoundary) {
      this._replaceBoundary(targetItem, remainingDomains);
    }
    if (wasSelected) {
      this._replaceSelection(remainingDomains);
    }

    this.service.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    if (renderBezierFn) renderBezierFn();
    return true;
  }

  performBoxTrim(boxBounds, isWindowSelection, renderBezierFn) {
    const p = this._getPaper();
    if (!this.service.trimCuttingBoundaries.length || !boxBounds) return false;

    const boundariesSnapshot = [...this.service.trimCuttingBoundaries];
    const layerManager = this._getLayerManager();
    const paddedBox = boxBounds.expand(1e-3);

    const candidates = (this.service.entities || [])
      .map((rawEnt) => this._resolvePaperItem(rawEnt))
      .filter((ent) => {
        const domain = this._resolveDomainEntity(ent);
        const isPoint = domain?.type === 'point' || Boolean(ent?.data?.isPointEntity);
        if (!(ent instanceof p.Path) || isPoint || ent.visible === false) return false;
        if (!ent.bounds || (!paddedBox.intersects(ent.bounds) && !paddedBox.contains(ent.bounds))) return false;

        const layerId = String(ent.data?.layerId || DEFAULT_LAYER_ID);
        const layer = layerManager?.layers?.get(layerId);
        return !(layer && (layer.locked || layer.visible === false));
      });

    if (candidates.length === 0) return false;

    const batchCommands = [];
    const boundaryReplacements = [];
    const selectionReplacements = [];
    const batchReservedNames = new Set();

    candidates.forEach((targetPath) => {
      const cuts = this._collectTrimCuts(targetPath, boundariesSnapshot);
      if (cuts.length === 0) return;
      if (targetPath.closed && cuts.length < 2) return;

      const targetDomain = this._resolveDomainEntity(targetPath);
      const isCircularTarget = targetDomain?.type === 'circle' || targetDomain?.type === 'arc' ||
        Boolean(targetPath.data?.isCircleEntity || targetPath.data?.isArcEntity);
      const isEllipticalTarget = targetDomain?.type === 'ellipse' || targetDomain?.type === 'elliptical_arc' ||
        Boolean(targetPath.data?.isEllipseEntity || targetPath.data?.isEllipticalArcEntity);
      const isPolyCurveLikeTarget = targetDomain?.type === 'rectangle' || targetDomain?.type === 'polycurve' ||
        Boolean(targetPath.data?.isRectangleEntity || targetPath.data?.isPolyCurve);
      const isBSplineTarget = targetDomain?.type === 'bspline' || Boolean(targetPath.data?.isBSpline);
      const remainingPaths = isCircularTarget
        ? extractBoxCircularTrimArcs(p, targetPath, cuts, boxBounds, isWindowSelection)
        : isEllipticalTarget
          ? extractBoxEllipticalTrimArcs(p, targetPath, cuts, boxBounds, isWindowSelection)
          : isPolyCurveLikeTarget
            ? (extractBoxPolyCurveTrimPaths(p, targetPath, targetDomain, cuts, boxBounds, isWindowSelection) ?? extractBoxTrimRemainingPaths(targetPath, cuts, boxBounds, isWindowSelection))
            : isBSplineTarget
              ? (extractBoxBSplineTrimEntities(p, targetPath, cuts, boxBounds, isWindowSelection) ?? extractBoxTrimRemainingPaths(targetPath, cuts, boxBounds, isWindowSelection))
              : extractBoxTrimRemainingPaths(targetPath, cuts, boxBounds, isWindowSelection);
      if (remainingPaths === null) return;

      const wasBoundary = this.service.trimCuttingBoundaries.some((entry) => this._resolvePaperItem(entry) === targetPath);
      const wasSelected = this.service.selectedEntities.some((entry) => this._resolvePaperItem(entry) === targetPath);
      const origIdx = this.service.entities.findIndex(
        (entry) => this._resolvePaperItem(entry) === targetPath || (targetDomain && entry === targetDomain)
      );

      const remainingDomains = this._applyTrimMetadata(targetPath, remainingPaths, batchReservedNames);
      batchCommands.push(new TrimCommand(this.service, targetDomain || targetPath, remainingDomains, origIdx));

      if (wasBoundary) {
        boundaryReplacements.push({ oldPath: targetPath, newPaths: remainingDomains });
      }
      if (wasSelected) {
        selectionReplacements.push(...remainingDomains);
      }
    });

    if (batchCommands.length === 0) return false;

    this.service.executeCommand(new BatchTrimCommand(batchCommands));
    boundaryReplacements.forEach(({ oldPath, newPaths }) => this._replaceBoundary(oldPath, newPaths));

    if (selectionReplacements.length > 0) {
      this._replaceSelection(selectionReplacements);
    }

    this.service.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    if (renderBezierFn) renderBezierFn();
    return true;
  }

  performSplit(targetPath, clickPt, renderBezierFn) {
    const p = this._getPaper();
    const targetItem = this._resolvePaperItem(targetPath);
    if (!this.service.trimCuttingBoundaries.length || !(targetItem instanceof p.Path)) return false;

    const layerId = String(targetItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this._getLayerManager()?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) return false;

    const clickLoc = targetItem.getNearestLocation(clickPt);
    if (!clickLoc) return false;
    const clickTolerance = 15 / (p.view?.zoom || 1);
    if (clickLoc.point.getDistance(clickPt) > clickTolerance) return false;

    const cuts = this._collectTrimCuts(targetItem);
    if (cuts.length === 0) return false;
    if (targetItem.closed && cuts.length < 2) return false;

    const wasBoundary = this.service.trimCuttingBoundaries.some((entry) => this._resolvePaperItem(entry) === targetItem);
    const wasSelected = this.service.selectedEntities.some((entry) => this._resolvePaperItem(entry) === targetItem);
    const targetDomain = this._resolveDomainEntity(targetItem);
    const origIdx = this.service.entities.findIndex(
      (entry) => this._resolvePaperItem(entry) === targetItem || (targetDomain && entry === targetDomain)
    );

    const isCircularTarget = targetDomain?.type === 'circle' || targetDomain?.type === 'arc' ||
      Boolean(targetItem.data?.isCircleEntity || targetItem.data?.isArcEntity);
    const isEllipticalTarget = targetDomain?.type === 'ellipse' || targetDomain?.type === 'elliptical_arc' ||
      Boolean(targetItem.data?.isEllipseEntity || targetItem.data?.isEllipticalArcEntity);
    const isPolyCurveLikeTarget = targetDomain?.type === 'rectangle' || targetDomain?.type === 'polycurve' ||
      Boolean(targetItem.data?.isRectangleEntity || targetItem.data?.isPolyCurve);
    const isBSplineTarget = targetDomain?.type === 'bspline' || Boolean(targetItem.data?.isBSpline);
    const splitPaths = isCircularTarget
      ? extractCircularSplitArcs(p, targetItem, cuts)
      : isEllipticalTarget
        ? extractEllipticalSplitArcs(p, targetItem, cuts)
        : isPolyCurveLikeTarget
          ? (extractPolyCurveSplitPaths(p, targetItem, targetDomain, cuts) ?? extractSplitAllPaths(targetItem, cuts))
          : isBSplineTarget
            ? (extractBSplineSplitEntities(p, targetItem, cuts) ?? extractSplitAllPaths(targetItem, cuts))
            : extractSplitAllPaths(targetItem, cuts);
    if (splitPaths.length < 2) return false;

    const splitDomains = this._applyTrimMetadata(targetItem, splitPaths, new Set());
    const cmdOpts = { tag: 'PARTIR', labelPrefix: 'Partir' };
    this.service.executeCommand(new TrimCommand(this.service, targetDomain || targetItem, splitDomains, origIdx, cmdOpts));

    if (wasBoundary) {
      this._replaceBoundary(targetItem, splitDomains);
    }
    if (wasSelected) {
      this._replaceSelection(splitDomains);
    }

    this.service.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    if (renderBezierFn) renderBezierFn();
    return true;
  }

  performSplitAtPoint(targetPath, splitPoints, renderBezierFn) {
    const p = this._getPaper();
    const targetItem = this._resolvePaperItem(targetPath);
    const rawPoints = Array.isArray(splitPoints) ? splitPoints : (splitPoints ? [splitPoints] : []);
    if (!p || rawPoints.length === 0 || !(targetItem instanceof p.Path)) return false;

    const layerId = String(targetItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this._getLayerManager()?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) return false;

    const targetDomain = this._resolveDomainEntity(targetItem);
    const isClosedEntity = Boolean(
      targetItem.closed ||
      targetDomain?.closed ||
      targetItem.data?.isCircleEntity ||
      targetDomain?.type === 'circle' ||
      targetItem.data?.isEllipseEntity ||
      targetDomain?.type === 'ellipse'
    );

    const OFFSET_EPSILON = 1e-4;
    const totalLen = targetItem.length;
    const rawCuts = [];

    rawPoints.forEach((pt) => {
      if (!pt) return;
      const exactPt = projectPointOntoDivisibleEntity(p, targetItem, pt, targetDomain);
      if (!exactPt) return;
      const loc = targetItem.getNearestLocation(exactPt);
      if (!loc) return;
      if (!isClosedEntity && (loc.offset <= OFFSET_EPSILON || loc.offset >= totalLen - OFFSET_EPSILON)) {
        return;
      }
      rawCuts.push({ offset: loc.offset, point: exactPt.clone(), boundary: null, isExactAnalytic: true });
    });

    rawCuts.sort((a, b) => a.offset - b.offset);
    const cuts = [];
    rawCuts.forEach((item) => {
      if (!cuts.some((existing) => Math.abs(existing.offset - item.offset) < OFFSET_EPSILON)) {
        cuts.push(item);
      }
    });

    if (cuts.length === 0) return false;
    if (isClosedEntity && cuts.length < 2) {
      return false;
    }

    const wasBoundary = this.service.trimCuttingBoundaries.some((entry) => this._resolvePaperItem(entry) === targetItem);
    const wasSelected = this.service.selectedEntities.some((entry) => this._resolvePaperItem(entry) === targetItem);
    const origIdx = this.service.entities.findIndex(
      (entry) => this._resolvePaperItem(entry) === targetItem || (targetDomain && entry === targetDomain)
    );

    const isCircularTarget = targetDomain?.type === 'circle' || targetDomain?.type === 'arc' ||
      Boolean(targetItem.data?.isCircleEntity || targetItem.data?.isArcEntity);
    const isEllipticalTarget = targetDomain?.type === 'ellipse' || targetDomain?.type === 'elliptical_arc' ||
      Boolean(targetItem.data?.isEllipseEntity || targetItem.data?.isEllipticalArcEntity);
    const isPolyCurveLikeTarget = targetDomain?.type === 'rectangle' || targetDomain?.type === 'polycurve' ||
      Boolean(targetItem.data?.isRectangleEntity || targetItem.data?.isPolyCurve);
    const isBSplineTarget = targetDomain?.type === 'bspline' || Boolean(targetItem.data?.isBSpline);
    const splitPaths = isCircularTarget
      ? extractCircularSplitArcs(p, targetItem, cuts)
      : isEllipticalTarget
        ? extractEllipticalSplitArcs(p, targetItem, cuts)
        : isPolyCurveLikeTarget
          ? (extractPolyCurveSplitPaths(p, targetItem, targetDomain, cuts) ?? extractSplitAllPaths(targetItem, cuts))
          : isBSplineTarget
            ? (extractBSplineSplitEntities(p, targetItem, cuts) ?? extractSplitAllPaths(targetItem, cuts))
            : extractSplitAllPaths(targetItem, cuts);
    if (splitPaths.length < 2) return false;

    const splitDomains = this._applyTrimMetadata(targetItem, splitPaths, new Set());
    const cmdOpts = { tag: 'PARTIR', labelPrefix: 'Partir' };
    this.service.executeCommand(new TrimCommand(this.service, targetDomain || targetItem, splitDomains, origIdx, cmdOpts));

    if (wasBoundary) {
      this._replaceBoundary(targetItem, splitDomains);
    }
    if (wasSelected) {
      this._replaceSelection(splitDomains);
    }

    this.service.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    if (renderBezierFn) renderBezierFn();
    return true;
  }

  performBoxSplit(boxBounds, isWindowSelection, renderBezierFn) {
    const p = this._getPaper();
    if (!this.service.trimCuttingBoundaries.length || !boxBounds) return false;

    const boundariesSnapshot = [...this.service.trimCuttingBoundaries];
    const layerManager = this._getLayerManager();
    const paddedBox = boxBounds.expand(1e-3);

    const candidates = (this.service.entities || [])
      .map((rawEnt) => this._resolvePaperItem(rawEnt))
      .filter((ent) => {
        const domain = this._resolveDomainEntity(ent);
        const isPoint = domain?.type === 'point' || Boolean(ent?.data?.isPointEntity);
        if (!(ent instanceof p.Path) || isPoint || ent.visible === false) return false;
        if (!ent.bounds) return false;
        const matchesBox = isWindowSelection
          ? paddedBox.contains(ent.bounds)
          : (paddedBox.intersects(ent.bounds) || paddedBox.contains(ent.bounds));
        if (!matchesBox) return false;

        const layerId = String(ent.data?.layerId || DEFAULT_LAYER_ID);
        const layer = layerManager?.layers?.get(layerId);
        return !(layer && (layer.locked || layer.visible === false));
      });

    if (candidates.length === 0) return false;

    const batchCommands = [];
    const boundaryReplacements = [];
    const selectionReplacements = [];
    const batchReservedNames = new Set();
    const cmdOpts = { tag: 'PARTIR', labelPrefix: 'Partir' };

    candidates.forEach((targetPath) => {
      const cuts = this._collectTrimCuts(targetPath, boundariesSnapshot);
      if (cuts.length === 0) return;
      if (targetPath.closed && cuts.length < 2) return;

      const targetDomain = this._resolveDomainEntity(targetPath);
      const isCircularTarget = targetDomain?.type === 'circle' || targetDomain?.type === 'arc' ||
        Boolean(targetPath.data?.isCircleEntity || targetPath.data?.isArcEntity);
      const isEllipticalTarget = targetDomain?.type === 'ellipse' || targetDomain?.type === 'elliptical_arc' ||
        Boolean(targetPath.data?.isEllipseEntity || targetPath.data?.isEllipticalArcEntity);
      const isPolyCurveLikeTarget = targetDomain?.type === 'rectangle' || targetDomain?.type === 'polycurve' ||
        Boolean(targetPath.data?.isRectangleEntity || targetPath.data?.isPolyCurve);
      const isBSplineTarget = targetDomain?.type === 'bspline' || Boolean(targetPath.data?.isBSpline);
      const splitPaths = isCircularTarget
        ? extractCircularSplitArcs(p, targetPath, cuts)
        : isEllipticalTarget
          ? extractEllipticalSplitArcs(p, targetPath, cuts)
          : isPolyCurveLikeTarget
            ? (extractPolyCurveSplitPaths(p, targetPath, targetDomain, cuts) ?? extractSplitAllPaths(targetPath, cuts))
            : isBSplineTarget
              ? (extractBSplineSplitEntities(p, targetPath, cuts) ?? extractSplitAllPaths(targetPath, cuts))
              : extractSplitAllPaths(targetPath, cuts);
      if (splitPaths.length < 2) return;

      const wasBoundary = this.service.trimCuttingBoundaries.some((entry) => this._resolvePaperItem(entry) === targetPath);
      const wasSelected = this.service.selectedEntities.some((entry) => this._resolvePaperItem(entry) === targetPath);
      const origIdx = this.service.entities.findIndex(
        (entry) => this._resolvePaperItem(entry) === targetPath || (targetDomain && entry === targetDomain)
      );

      const splitDomains = this._applyTrimMetadata(targetPath, splitPaths, batchReservedNames);
      batchCommands.push(new TrimCommand(this.service, targetDomain || targetPath, splitDomains, origIdx, cmdOpts));

      if (wasBoundary) {
        boundaryReplacements.push({ oldPath: targetPath, newPaths: splitDomains });
      }
      if (wasSelected) {
        selectionReplacements.push(...splitDomains);
      }
    });

    if (batchCommands.length === 0) return false;

    this.service.executeCommand(new BatchTrimCommand(batchCommands, cmdOpts));
    boundaryReplacements.forEach(({ oldPath, newPaths }) => this._replaceBoundary(oldPath, newPaths));

    if (selectionReplacements.length > 0) {
      this._replaceSelection(selectionReplacements);
    }

    this.service.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    if (renderBezierFn) renderBezierFn();
    return true;
  }

  _applyTrimMetadata(targetPath, remainingPaths, reservedNames = new Set()) {
    return applyTrimMetadata(this.service, targetPath, remainingPaths, reservedNames);
  }

  _replaceBoundary(oldPath, newEntities) {
    return replaceTrimBoundary(this.service, oldPath, newEntities);
  }

  _replaceSelection(newEntities) {
    return replaceTrimSelection(this.service, newEntities);
  }

  _collectTrimCuts(targetPath, boundariesList = this.service.trimCuttingBoundaries) {
    return collectTrimCuts(this._getPaper(), targetPath, boundariesList);
  }
}