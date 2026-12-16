/**
 * services/engines/TrimEngine.js
 * Motor topológico de recortes (Trim individual y por recuadro) sobre entidades vectoriales.
 */

import { TrimCommand, BatchTrimCommand } from '../commands/EditCommands.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { CAD_THEME } from '../../config/cadTheme.js';
import {
  intersectCircleCircle,
  intersectCircleWithPath
} from './CircleIntersectionMath.js';
import {
  intersectEllipseEllipse,
  intersectEllipseWithPath,
  resolveEllipseParams
} from './EllipseIntersectionMath.js';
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
import { projectPointOntoDivisibleEntity } from './GeometryEngine.js';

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
    const remainingPaths = isCircularTarget
      ? extractCircularTrimArcs(p, targetItem, cuts, clickLoc.point)
      : isEllipticalTarget
        ? extractEllipticalTrimArcs(p, targetItem, cuts, clickLoc.point)
        : isPolyCurveLikeTarget
          ? (extractPolyCurveTrimPaths(p, targetItem, targetDomain, cuts, clickLoc.offset) ?? extractTrimRemainingPaths(targetItem, cuts, clickLoc.offset))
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
      const remainingPaths = isCircularTarget
        ? extractBoxCircularTrimArcs(p, targetPath, cuts, boxBounds, isWindowSelection)
        : isEllipticalTarget
          ? extractBoxEllipticalTrimArcs(p, targetPath, cuts, boxBounds, isWindowSelection)
          : isPolyCurveLikeTarget
            ? (extractBoxPolyCurveTrimPaths(p, targetPath, targetDomain, cuts, boxBounds, isWindowSelection) ?? extractBoxTrimRemainingPaths(targetPath, cuts, boxBounds, isWindowSelection))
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
    const splitPaths = isCircularTarget
      ? extractCircularSplitArcs(p, targetItem, cuts)
      : isEllipticalTarget
        ? extractEllipticalSplitArcs(p, targetItem, cuts)
        : isPolyCurveLikeTarget
          ? (extractPolyCurveSplitPaths(p, targetItem, targetDomain, cuts) ?? extractSplitAllPaths(targetItem, cuts))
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
    const splitPaths = isCircularTarget
      ? extractCircularSplitArcs(p, targetItem, cuts)
      : isEllipticalTarget
        ? extractEllipticalSplitArcs(p, targetItem, cuts)
        : isPolyCurveLikeTarget
          ? (extractPolyCurveSplitPaths(p, targetItem, targetDomain, cuts) ?? extractSplitAllPaths(targetItem, cuts))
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
      const splitPaths = isCircularTarget
        ? extractCircularSplitArcs(p, targetPath, cuts)
        : isEllipticalTarget
          ? extractEllipticalSplitArcs(p, targetPath, cuts)
          : isPolyCurveLikeTarget
            ? (extractPolyCurveSplitPaths(p, targetPath, targetDomain, cuts) ?? extractSplitAllPaths(targetPath, cuts))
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

  _resolveUniqueTrimName(desiredName, excludePath, reservedNames) {
    const runtime = this.service.runtime;
    const clean = String(desiredName || '').trim() || 'Entidad';
    const isTaken = (candidate) => {
      const key = candidate.toLowerCase();
      if (reservedNames?.has(key)) return true;
      if (typeof runtime?._isEntityNameTaken === 'function') {
        return runtime._isEntityNameTaken(candidate, excludePath);
      }
      return false;
    };

    if (!isTaken(clean)) {
      reservedNames?.add(clean.toLowerCase());
      return clean;
    }

    const match = clean.match(/^(.*?)(?:\s+(\d+))?$/);
    const stem = (match?.[1] || clean).trim() || 'Entidad';
    let counter = match?.[2] ? parseInt(match[2], 10) + 1 : 2;
    let candidate = `${stem} ${counter}`;
    while (isTaken(candidate)) {
      counter += 1;
      candidate = `${stem} ${counter}`;
    }
    reservedNames?.add(candidate.toLowerCase());
    return candidate;
  }

  _applyTrimMetadata(targetPath, remainingPaths, reservedNames = new Set()) {
    const origData = targetPath.data ? { ...targetPath.data } : {};
    delete origData.entity;
    delete origData.isCircleEntity;
    delete origData.centerPt;
    delete origData.radius;
    delete origData.isArcEntity;
    delete origData.startAngle;
    delete origData.endAngle;
    delete origData.anticlockwise;
    delete origData.isEllipseEntity;
    delete origData.isEllipticalArcEntity;
    delete origData.radiusX;
    delete origData.radiusY;
    delete origData.rotationAngle;
    delete origData.focus1;
    delete origData.focus2;
    delete origData.isRectangleEntity;
    delete origData.corners;
    delete origData.cornerRadii;
    delete origData.width;
    delete origData.height;
    delete origData.localWidth;
    delete origData.localHeight;
    delete origData.isPolyCurve;
    delete origData.subCurves;

    const fallbackColor = CAD_THEME.properties.customFallbackColor;
    const resolvedOrigColor = this.service.runtime?.propertyManager
      ? this.service.runtime.propertyManager.getResolvedColor(targetPath)
      : (origData.origStrokeColor || targetPath.strokeColor || fallbackColor);
    const origStrokeWidth = origData.origStrokeWidth || targetPath.strokeWidth || 2;
    const layerId = String(origData.layerId || DEFAULT_LAYER_ID);
    const rawBaseName = String(targetPath.name || origData.name || 'Entidad').trim() || 'Entidad';
    const baseName = targetPath.data?.isCircleEntity
      ? 'Arco'
      : targetPath.data?.isEllipseEntity
        ? 'Arco de elipse'
        : (targetPath.data?.isRectangleEntity || targetPath.data?.isPolyCurve)
          ? 'Policurva'
          : rawBaseName;

    return remainingPaths.map((segEntry) => {
      const isArcDomain = Boolean(segEntry?.paperItem && segEntry.type === 'arc');
      const isEllipticalArcDomain = Boolean(segEntry?.paperItem && segEntry.type === 'elliptical_arc');
      const isPolyCurveDomain = Boolean(segEntry?.paperItem && segEntry.type === 'polycurve');
      const segPath = segEntry?.paperItem || segEntry;
      const nextName = this._resolveUniqueTrimName(baseName, targetPath, reservedNames);
      const arcData = isArcDomain
        ? {
            entity: segEntry,
            isArcEntity: true,
            centerPt: segPath.data.centerPt,
            radius: segPath.data.radius,
            startAngle: segPath.data.startAngle,
            endAngle: segPath.data.endAngle,
            anticlockwise: segPath.data.anticlockwise
          }
        : isEllipticalArcDomain
          ? {
              entity: segEntry,
              isEllipticalArcEntity: true,
              centerPt: segPath.data.centerPt,
              radiusX: segPath.data.radiusX,
              radiusY: segPath.data.radiusY,
              rotationAngle: segPath.data.rotationAngle,
              startAngle: segPath.data.startAngle,
              endAngle: segPath.data.endAngle,
              anticlockwise: segPath.data.anticlockwise
            }
          : isPolyCurveDomain
            ? {
                entity: segEntry,
                isPolyCurve: true,
                subCurves: segPath.data.subCurves
              }
            : {};
      segPath.data = { ...origData, ...arcData };
      segPath.name = nextName;
      segPath.data.name = nextName;
      segPath.strokeColor = resolvedOrigColor;
      segPath.strokeWidth = origStrokeWidth;
      segPath.closed = false;
      segPath.data.layerId = layerId;
      if (isArcDomain || isEllipticalArcDomain || isPolyCurveDomain) {
        segEntry.paperItem = segPath;
      }

      return (isArcDomain || isEllipticalArcDomain || isPolyCurveDomain) ? segEntry : (this.service._resolveDomainEntity?.(segPath) || segPath);
    });
  }

  _replaceBoundary(oldPath, newEntities) {
    const oldItem = this._resolvePaperItem(oldPath);
    const normalizedNew = (newEntities || []).map((ent) => this._resolveDomainEntity(ent) || ent);
    const bIdx = this.service.trimCuttingBoundaries.findIndex((entry) => this._resolvePaperItem(entry) === oldItem);
    if (bIdx !== -1) {
      this.service.trimCuttingBoundaries.splice(bIdx, 1, ...normalizedNew);
    } else {
      normalizedNew.forEach((ent) => {
        const item = this._resolvePaperItem(ent);
        const exists = this.service.trimCuttingBoundaries.some((entry) => this._resolvePaperItem(entry) === item);
        if (!exists) this.service.trimCuttingBoundaries.push(ent);
      });
    }
  }

  _replaceSelection(newEntities) {
    const currentSelected = Array.isArray(this.service.selectedEntities)
      ? [...this.service.selectedEntities]
      : [];
    const merged = [];
    const seen = new Set();

    [...currentSelected, ...(newEntities || [])].forEach((ent) => {
      const domain = this._resolveDomainEntity(ent) || ent;
      const item = this._resolvePaperItem(domain);
      if (!domain || !item || !item.parent || seen.has(item)) return;
      seen.add(item);
      merged.push(domain);
    });

    this.service.selectedEntities = merged;
    this.service.editingEntities = [];
    this.service.deselectAllSegments();
  }

  _collectTrimCuts(targetPath, boundariesList = this.service.trimCuttingBoundaries) {
    const p = this._getPaper();
    const OFFSET_EPSILON = 1e-4;
    const TJUNCTION_TOL = 1e-3;
    const totalLen = targetPath.length;
    const targetDomain = this._resolveDomainEntity(targetPath);
    const isCircleTarget = targetDomain?.type === 'circle' || targetDomain?.type === 'arc' ||
      Boolean(targetPath.data?.isCircleEntity || targetPath.data?.isArcEntity);
    const isEllipseTarget = targetDomain?.type === 'ellipse' || targetDomain?.type === 'elliptical_arc' ||
      Boolean(targetPath.data?.isEllipseEntity || targetPath.data?.isEllipticalArcEntity);
    const rawCuts = [];

    boundariesList.forEach((rawBoundary) => {
      const boundary = this._resolvePaperItem(rawBoundary);
      if (!boundary || !boundary.parent) return;
      const boundaryDomain = this._resolveDomainEntity(boundary);
      const isPointBoundary = boundaryDomain?.type === 'point' || Boolean(boundary.data?.isPointEntity);

      if (isPointBoundary) {
        if (boundary === targetPath) return;
        const pt = boundaryDomain?.position || boundary.data?.centerPt || boundary.position;
        if (!pt) return;
        const exactPt = projectPointOntoDivisibleEntity(p, targetPath, pt, targetDomain);
        if (exactPt && exactPt.getDistance(pt) <= TJUNCTION_TOL) {
          const loc = targetPath.getNearestLocation(exactPt);
          if (loc) {
            rawCuts.push({ offset: loc.offset, point: exactPt.clone(), boundary, isExactAnalytic: true });
          }
        }
        return;
      }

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

      const isCircleBoundary = boundaryDomain?.type === 'circle' || boundaryDomain?.type === 'arc' ||
        Boolean(boundary.data?.isCircleEntity || boundary.data?.isArcEntity);
      const isEllipseBoundary = boundaryDomain?.type === 'ellipse' || boundaryDomain?.type === 'elliptical_arc' ||
        Boolean(boundary.data?.isEllipseEntity || boundary.data?.isEllipticalArcEntity);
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
          const center = targetDomain?.center || targetPath.data?.centerPt || targetPath.position;
          const radius = targetDomain?.radius || targetPath.data?.radius || (targetPath.bounds.width / 2);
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

        if (!isCircleTarget && !boundary.closed && boundary.segments?.length >= 2) {
          [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
            if (exactPts.some((pt) => pt.getDistance(endPt) <= TJUNCTION_TOL * 2)) return;
            const nearestLoc = targetPath.getNearestLocation(endPt);
            if (nearestLoc && nearestLoc.point.getDistance(endPt) <= TJUNCTION_TOL) {
              rawCuts.push({ offset: nearestLoc.offset, point: endPt.clone(), boundary });
            }
          });
        }
        return;
      }

      if (isEllipseTarget || isEllipseBoundary) {
        const exactPts = (isEllipseTarget && isEllipseBoundary)
          ? intersectEllipseEllipse(p, targetPath, boundary)
          : isEllipseTarget
            ? intersectEllipseWithPath(p, targetPath, boundary)
            : intersectEllipseWithPath(p, boundary, targetPath);

        exactPts.forEach((pt) => {
          const loc = targetPath.getNearestLocation(pt);
          if (loc) rawCuts.push({ offset: loc.offset, point: pt.clone(), boundary, isExactAnalytic: true });
        });

        if (isEllipseTarget && !boundary.closed && boundary.segments?.length >= 2) {
          const params = resolveEllipseParams(targetPath);
          if (params) {
            const phi = -params.rotationAngle * (Math.PI / 180);
            const cosP = Math.cos(phi);
            const sinP = Math.sin(phi);
            [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
              const dx = endPt.x - params.center.x;
              const dy = endPt.y - params.center.y;
              const lx = dx * cosP - dy * sinP;
              const ly = dx * sinP + dy * cosP;
              const normLen = Math.hypot(lx / params.radiusX, ly / params.radiusY);
              if (normLen > 1e-12 && Math.abs(normLen - 1) <= 1e-3) {
                const exactLx = (lx / normLen);
                const exactLy = (ly / normLen);
                const exactPt = new p.Point(
                  params.center.x + exactLx * cosP + exactLy * sinP,
                  params.center.y - exactLx * sinP + exactLy * cosP
                );
                if (!exactPts.some((pt) => pt.getDistance(exactPt) <= TJUNCTION_TOL * 2)) {
                  const loc = targetPath.getNearestLocation(exactPt);
                  if (loc) rawCuts.push({ offset: loc.offset, point: exactPt, boundary, isExactAnalytic: true });
                }
              }
            });
          }
        }

        if (!isEllipseTarget && !boundary.closed && boundary.segments?.length >= 2) {
          [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
            if (exactPts.some((pt) => pt.getDistance(endPt) <= TJUNCTION_TOL * 2)) return;
            const nearestLoc = targetPath.getNearestLocation(endPt);
            if (nearestLoc && nearestLoc.point.getDistance(endPt) <= TJUNCTION_TOL) {
              rawCuts.push({ offset: nearestLoc.offset, point: endPt.clone(), boundary });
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
}