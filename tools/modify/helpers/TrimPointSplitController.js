/**
 * tools/modify/TrimPointSplitController.js
 * Controlador del sub-modo Split por Punto para TrimTool.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { projectPointOntoDivisibleEntity } from '../../../services/engines/GeometryEngine.js';

export class TrimPointSplitController {
  constructor(tool) {
    this.tool = tool;
    this.mode = this.loadPersistedMode();
    this.target = null;
    this.points = [];
  }

  get service() {
    return this.tool.service;
  }

  get runtime() {
    return this.tool.runtime;
  }

  get paper() {
    return this.tool.paper;
  }

  loadPersistedMode() {
    if (this.service?.splitMode === 'point' || this.service?.splitMode === 'objects') {
      this.mode = this.service.splitMode;
      return this.mode;
    }
    if (this.service) {
      this.service.splitMode = 'objects';
    }
    this.mode = 'objects';
    return this.mode;
  }

  persistMode(nextMode) {
    const normalized = nextMode === 'point' ? 'point' : 'objects';
    this.mode = normalized;
    if (this.service) {
      this.service.splitMode = normalized;
    }
    return normalized;
  }

  isActive() {
    return this.tool.toolMode === 'split' && this.mode === 'point';
  }

  reset() {
    this.target = null;
    this.points = [];
  }

  clearTargetAndUi() {
    this.reset();
    this.tool.clearTrimPreview();
    this.service.deselectAllEntities();
    this.runtime.hud.renderSnapMarker(null, 'none');
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.tool.refreshCursorMode();
    this.tool._announceStep();
  }

  selectTarget(entity) {
    const domain = BaseEntity.fromItem(entity) || entity;
    if (!this.tool._isCuttableTarget(domain)) {
      this.tool.logTagged(this.tool._getCatalogEntry().logs.needPointTarget);
      return false;
    }
    this.target = domain;
    this.points = [];
    this.service.deselectAllEntities();
    this.service.selectEntity(domain, false);
    this.tool._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.tool.refreshCursorMode();
    this.tool._announceStep();
    return true;
  }

  undoPoint() {
    if (!this.target) return false;
    if (this.points.length > 0) {
      this.points.pop();
      this.renderMarkers();
      this.paper?.view?.update?.();
      this.tool._announceStep();
      return true;
    }
    this.clearTargetAndUi();
    return true;
  }

  renderMarkers() {
    this.tool.previewController?.updateSplitPointMarkers(this.points);
  }

  _isTargetClosed(targetItem, targetDomain) {
    return Boolean(
      targetItem?.closed ||
      targetDomain?.closed ||
      targetItem?.data?.isCircleEntity ||
      targetDomain?.type === 'circle' ||
      targetItem?.data?.isEllipseEntity ||
      targetDomain?.type === 'ellipse'
    );
  }

  resolveSnap(rawPoint) {
    if (!rawPoint || !this.target) {
      return { point: rawPoint, type: null, entity: null };
    }
    const p = this.paper;
    const targetItem = BaseEntity.toPaperItem(this.target);
    const targetDomain = BaseEntity.fromItem(targetItem);
    const provisionalSnaps = this.points.map((pt) => ({
      point: pt,
      type: 'node',
      entity: targetItem,
      priority: 0
    }));

    const globalSnap = this.service.calculateOsnap(rawPoint, null, {
      customSnapPoints: provisionalSnaps,
      forceMasterEnabled: true
    });
    if (globalSnap?.type && globalSnap.point && targetItem) {
      const projected = projectPointOntoDivisibleEntity(p, targetItem, globalSnap.point, targetDomain);
      if (projected && projected.getDistance(globalSnap.point) <= 1e-3) {
        return { point: projected, type: globalSnap.type, entity: globalSnap.entity || targetItem };
      }
    }

    return this.service.calculateOsnap(rawPoint, null, {
      restrictToEntities: [this.target],
      filterOverrides: { nearest: true },
      customSnapPoints: provisionalSnaps,
      forceMasterEnabled: true
    });
  }

  addPoint(rawPoint, { logInput = true } = {}) {
    if (!this.target || !rawPoint) return false;
    const p = this.paper;
    const targetItem = BaseEntity.toPaperItem(this.target);
    const targetDomain = BaseEntity.fromItem(targetItem);
    if (!p || !(targetItem instanceof p.Path)) return false;

    const snap = this.resolveSnap(rawPoint);
    const candidatePt = snap?.point || rawPoint;
    const exactPt = projectPointOntoDivisibleEntity(p, targetItem, candidatePt, targetDomain);
    if (!exactPt) {
      this.tool.logTagged(this.tool._getCatalogEntry().logs.invalidSplitPoint);
      return false;
    }

    const loc = targetItem.getNearestLocation(exactPt);
    if (!loc) {
      this.tool.logTagged(this.tool._getCatalogEntry().logs.invalidSplitPoint);
      return false;
    }

    const isClosed = this._isTargetClosed(targetItem, targetDomain);
    const OFFSET_EPSILON = 1e-4;
    if (!isClosed && (loc.offset <= OFFSET_EPSILON || loc.offset >= targetItem.length - OFFSET_EPSILON)) {
      this.tool.logTagged(this.tool._getCatalogEntry().logs.invalidSplitPoint);
      return false;
    }

    if (this.points.some((existing) => existing.getDistance(exactPt) <= 1e-3)) {
      this.tool.logTagged(this.tool._getCatalogEntry().logs.duplicateSplitPoint);
      return false;
    }

    if (logInput) {
      this.runtime.consoleManager?.logStepInput?.(this.tool.formatCoords(exactPt));
    }

    this.points.push(exactPt.clone());
    this.renderMarkers();
    this.paper?.view?.update?.();
    this.tool._announceStep();
    return true;
  }

  commitPendingSplits() {
    if (!this.target) return false;
    if (this.points.length === 0) {
      this.tool.logTagged(this.tool._getCatalogEntry().logs.needSplitPoints);
      return false;
    }

    const renderFn = () => this.tool._resetEditOverlays();
    const didSplit = this.service.performSplitAtPoint(this.target, this.points, renderFn);
    if (!didSplit) {
      this.tool.logTagged(this.tool._getCatalogEntry().logs.needSplitPoints);
      return false;
    }

    this.tool.stateManager.recordSimpleCut();
    this.reset();
    this.tool.clearTrimPreview();
    this.service.deselectAllEntities();
    this.tool._resetEditOverlays();
    this.runtime.hud.renderSnapMarker(null, 'none');
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.tool.refreshCursorMode();
    this.tool._announceStep();
    this.tool.refreshUndoRedoUI();
    return true;
  }

  handleBeforeMutation(affectedSet) {
    if (!this.target) return;
    const targetItem = BaseEntity.toPaperItem(this.target);
    if (!targetItem || !targetItem.parent || affectedSet.has(targetItem)) {
      this.clearTargetAndUi();
    }
  }
}
