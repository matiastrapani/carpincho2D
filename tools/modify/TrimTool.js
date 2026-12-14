/**
 * tools/modify/TrimTool.js - Herramienta de Recorte (Trim) y Partición (Split) aislada
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { TrimEngine } from '../../services/engines/TrimEngine.js';
import { TrimPreviewController } from './TrimPreviewController.js';
import {
  resolveTrimShiftExtendCandidate,
  executeTrimShiftExtend
} from './TrimShiftExtendHelper.js';
import { projectPointOntoDivisibleEntity } from '../../services/engines/GeometryEngine.js';

export class TrimTool extends BaseTool {
  constructor(cadService, cadRuntime, mode = 'trim') {
    super(cadService, cadRuntime);
    this.toolMode = mode === 'split' ? 'split' : 'trim';
    this.initFromCatalog(this.toolMode, { defaultPromptKey: 'select' });

    this.preservesSelection = true;
    this.clearsHudOnActivate = true;
    this.cursorMode = 'pick';
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];
    this._previewEngine = new TrimEngine(cadService);
    this._boxCutCache = null;
    this._isShiftPressed = false;
    this._lastHoverPoint = null;
    this._splitMode = this._loadPersistedSplitMode();
    this._splitPointTarget = null;
    this._splitPoints = [];
    this.previewController = new TrimPreviewController(this);

    this.selectionPhase = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools[this.toolMode].displayName,
      entitiesOnly: true,
      entityFilter: (ent) => this._isPointSplitMode()
        ? this._isCuttableTarget(ent)
        : this._isBoundarySelectable(ent),
      setPrompt: () => this._syncAndAnnounceBoundaries(),
      onRefresh: () => this._refreshView()
    });
  }

  _getCatalogEntry() {
    return CAD_CATALOG.tools[this.toolMode] || CAD_CATALOG.tools.trim;
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _resolveDomainEntity(entityOrItem) {
    return BaseEntity.fromItem(entityOrItem);
  }

  _loadPersistedSplitMode() {
    if (this.service?.splitMode === 'point' || this.service?.splitMode === 'objects') {
      return this.service.splitMode;
    }
    if (this.service) {
      this.service.splitMode = 'objects';
    }
    return 'objects';
  }

  _persistSplitMode(nextMode) {
    const normalized = nextMode === 'point' ? 'point' : 'objects';
    this._splitMode = normalized;
    if (this.service) {
      this.service.splitMode = normalized;
    }
    return normalized;
  }

  _isPointSplitMode() {
    return this.toolMode === 'split' && this._splitMode === 'point';
  }

  _isEntityInteractive(entity) {
    const item = this._resolvePaperItem(entity);
    if (!item || item.visible === false) return false;
    if (typeof this.runtime.layerManager?.isEntityInteractive === 'function') {
      return this.runtime.layerManager.isEntityInteractive(item);
    }
    const layerId = String(item.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    return !(layer && (layer.locked || layer.visible === false));
  }

  _isBoundarySelectable(entity) {
    return this._isEntityInteractive(entity);
  }

  _isCuttableTarget(entity) {
    const item = this._resolvePaperItem(entity);
    if (!item || item.data?.isPointEntity) return false;
    return this._isEntityInteractive(item);
  }

  _refreshView() {
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
  }

  _syncBoundariesFromSelection() {
    const valid = (this.service.selectedEntities || []).filter((ent) => this._isBoundarySelectable(ent));
    this.service.trimCuttingBoundaries = [...valid];
    this._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    return this.service.trimCuttingBoundaries;
  }

  _syncAndAnnounceBoundaries() {
    this._syncBoundariesFromSelection();
    this._announceStep();
  }

  getCursorMode() {
    if (this._isPointSplitMode()) {
      return this._splitPointTarget ? 'draw' : 'pick';
    }
    return this.service.isTrimCuttingPhase ? 'trim' : 'pick';
  }

  _getCurrentOptions() {
    if (this._isPointSplitMode()) {
      const { modeObjects, modePoint, undo, redo, finish } = this._getCatalogEntry().options;
      const options = [];
      if (!this._splitPointTarget && modePoint) {
        options.push({ ...modePoint, active: true });
      }
      if ((this._splitPoints.length > 0 || this.sessionCutCount > 0) && undo) {
        options.push({ ...undo, active: false });
      }
      if (!this._splitPointTarget && this.redoCount > 0 && redo) options.push({ ...redo, active: false });
      if ((this._splitPoints.length > 0 || this.sessionCutCount > 0) && finish) options.push({ ...finish, active: false });
      return options;
    }

    if (!this.service.isTrimCuttingPhase) {
      if (this.toolMode === 'split') {
        const { modeObjects } = this._getCatalogEntry().options;
        return modeObjects ? [{ ...modeObjects, active: true }] : [];
      }
      const { all } = this._getCatalogEntry().options;
      return all ? [{ ...all, active: false }] : [];
    }

    const { undo, redo, finish } = this._getCatalogEntry().options;
    const options = [];
    if (this.sessionCutCount > 0) {
      options.push({ ...undo, active: false });
    }
    if (this.redoCount > 0) {
      options.push({ ...redo, active: false });
    }
    options.push({ ...finish, active: false });
    return options;
  }

  _announceStep() {
    const prompts = this._getCatalogEntry().prompts;
    const options = this._getCurrentOptions();

    if (this._isPointSplitMode()) {
      const msg = this._splitPointTarget ? prompts.pickSplitPoint : prompts.selectPointTarget;
      this.setStep(msg, { options });
      return;
    }

    if (!this.service.isTrimCuttingPhase) {
      const count = this.service.trimCuttingBoundaries?.length || 0;
      const msg = count > 0 ? prompts.selectedCount(count) : prompts.select;
      this.setStep(msg, { options });
      return;
    }

    this.setStep(prompts.cut, { options });
  }

  toggleSplitMode() {
    if (this.toolMode !== 'split') return;
    if (this.service.isTrimCuttingPhase || this._splitPointTarget) return;

    const nextMode = this._persistSplitMode(this._splitMode === 'point' ? 'objects' : 'point');
    this.selectionPhase.reset();
    this._splitPointTarget = null;
    this._splitPoints = [];
    this.clearTrimPreview();
    this.service.trimCuttingBoundaries = [];
    this.service.isTrimCuttingPhase = false;
    this.service.deselectAllEntities();
    this._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();

    const modeLabel = nextMode === 'point' ? 'Punto' : 'Objetos';
    this.logTagged(this._getCatalogEntry().logs.modeChanged({ modeLabel }));
    this.refreshCursorMode();
    this._announceStep();
  }

  _logBoundariesSummary(count) {
    const summaryMsg = this._getCatalogEntry().prompts?.selectedSummary?.(count)
      || (count === 1 ? '1 entidad límite seleccionada.' : `${count} entidades límite seleccionadas.`);
    this.logTagged(summaryMsg);
  }

  onActivate() {
    this.selectionPhase.reset();
    this.clearTrimPreview();
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];
    this._isShiftPressed = false;
    this._lastHoverPoint = null;
    this._splitPointTarget = null;
    this._splitPoints = [];
    if (this.toolMode === 'split') {
      this._splitMode = this._loadPersistedSplitMode();
    }

    if (this._isPointSplitMode()) {
      const validSingle = (this.service.selectedEntities || []).filter((ent) => this._isCuttableTarget(ent));
      this.service.trimCuttingBoundaries = [];
      this.service.isTrimCuttingPhase = false;
      this.service.deselectAllEntities();
      this._resetEditOverlays();
      if (validSingle.length === 1) {
        const domain = this._resolveDomainEntity(validSingle[0]) || validSingle[0];
        this._splitPointTarget = domain;
        this.service.selectEntity(domain, false);
      }
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.refreshCursorMode();
      this._announceStep();
      return;
    }

    const preSelected = this._syncBoundariesFromSelection();

    if (preSelected.length > 0) {
      this.service.isTrimCuttingPhase = true;
      this._logBoundariesSummary(preSelected.length);
    } else {
      this.service.trimCuttingBoundaries = [];
      this.service.isTrimCuttingPhase = false;
    }

    this.refreshCursorMode();
    this._announceStep();
  }

  selectAllVisibleBoundaries() {
    if (this.toolMode === 'split') return false;
    const allValid = (this.service.entities || [])
      .filter((ent) => this._isBoundarySelectable(ent))
      .map((ent) => this._resolveDomainEntity(ent) || ent);

    if (allValid.length === 0) {
      this.logTagged(this._getCatalogEntry().logs.needBoundaries);
      return false;
    }

    this.selectionPhase.reset();
    this.service.deselectAllEntities();
    this.service.trimCuttingBoundaries = [...allValid];
    this.service.isTrimCuttingPhase = true;
    this.refreshCursorMode();
    const msg = this._getCatalogEntry().logs.allBoundariesSelected?.(allValid.length)
      || `${allValid.length} entidades límite seleccionadas.`;
    this.logTagged(msg);
    this._announceStep();
    return true;
  }

  confirmTrimBoundaries() {
    const boundaries = this._syncBoundariesFromSelection();
    if (boundaries.length === 0) {
      return this.selectAllVisibleBoundaries();
    }

    this.selectionPhase.reset();
    this.service.isTrimCuttingPhase = true;
    this.refreshCursorMode();
    this._logBoundariesSummary(boundaries.length);
    this._announceStep();
    return true;
  }

  _resetEditOverlays() {
    this.service.editingEntities = [];
    this.service.deselectAllSegments();
    this.runtime.selectionRenderer?.renderBezierHandles?.();
  }

  clearTrimPreview() {
    this.previewController?.clear();
  }

  _isShiftActive(event = null) {
    if (event?.modifiers?.shift != null) return Boolean(event.modifiers.shift);
    if (event?.event?.shiftKey != null) return Boolean(event.event.shiftKey);
    return this._isShiftPressed;
  }

  _resolveShiftExtendCandidate(entityOrItem, cursorPoint) {
    return resolveTrimShiftExtendCandidate(
      this.paper,
      this.service,
      entityOrItem,
      cursorPoint,
      (ent) => this._isCuttableTarget(ent)
    );
  }

  _resolveCuttableHitAt(point, { shiftExtend = false } = {}) {
    if (!point) return null;
    const zoom = this.paper?.view?.zoom || 1;
    const hits = this.selectionPhase.selectionMenuHandler.getSortedHits(point, 12 / zoom);
    let firstSelectable = null;

    for (const h of hits) {
      const ent = h?.entity;
      if (!this._isCuttableTarget(ent)) continue;
      if (!firstSelectable) firstSelectable = ent;

      if (shiftExtend) {
        const candidate = this._resolveShiftExtendCandidate(ent, point);
        if (candidate) {
          return { entity: ent, shiftCandidate: candidate, previewData: null };
        }
        continue;
      }

      if (this.toolMode === 'trim') {
        const previewData = typeof this.service.previewTrim === 'function'
          ? this.service.previewTrim(ent, point)
          : this._previewEngine.previewTrim(ent, point);
        if (previewData?.discardedPaths?.length) {
          return { entity: ent, shiftCandidate: null, previewData };
        }
      } else {
        return { entity: ent, shiftCandidate: null, previewData: null };
      }
    }

    return firstSelectable ? { entity: firstSelectable, shiftCandidate: null, previewData: null } : null;
  }

  _resolveSplitHoverInfo(cursorPoint) {
    if (!cursorPoint || !this.service.isTrimCuttingPhase) return null;
    const zoom = this.paper?.view?.zoom || 1;
    const hits = this.selectionPhase.selectionMenuHandler.getSortedHits(cursorPoint, 12 / zoom);

    for (const h of hits) {
      const ent = h?.entity;
      if (!this._isCuttableTarget(ent)) continue;

      const previewData = typeof this.service.previewSplit === 'function'
        ? this.service.previewSplit(ent, cursorPoint)
        : this._previewEngine.previewSplit(ent, cursorPoint);
      if (previewData?.cutPoints?.length) {
        return previewData;
      }
    }

    return null;
  }

  _updateShiftExtendHoverPreview(cursorPoint) {
    this.clearTrimPreview();
    if (this.toolMode !== 'trim' || !this.service.isTrimCuttingPhase || !cursorPoint) return;

    const resolvedHit = this._resolveCuttableHitAt(cursorPoint, { shiftExtend: true });
    this.previewController.updateShiftExtendHoverPreview(cursorPoint, resolvedHit?.shiftCandidate || null);
  }

  _updateTrimHoverPreview(cursorPoint) {
    this.clearTrimPreview();
    if (this.toolMode === 'split') {
      if (!this.service.isTrimCuttingPhase || !cursorPoint) return;
      const splitHoverInfo = this._resolveSplitHoverInfo(cursorPoint);
      this.previewController.updateSplitHoverPreview(splitHoverInfo || null);
      return;
    }

    if (this.toolMode !== 'trim' || !this.service.isTrimCuttingPhase || !cursorPoint) return;
    if (this._isShiftActive()) {
      this._updateShiftExtendHoverPreview(cursorPoint);
      return;
    }

    const resolvedHit = this._resolveCuttableHitAt(cursorPoint, { shiftExtend: false });
    this.previewController.updateTrimHoverPreview(resolvedHit?.previewData || null);
  }

  _updateTrimBoxPreview(currentPoint) {
    this.clearTrimPreview();
    if (this.toolMode !== 'trim' || !this.service.isTrimCuttingPhase || !currentPoint) return;

    const startPt = this.selectionPhase.boxSelectHandler.selectionStartPoint;
    if (!startPt) return;

    const p = this.paper;
    const boxBounds = new p.Rectangle(startPt, currentPoint);
    if (boxBounds.width < 1e-4 && boxBounds.height < 1e-4) return;

    const isWindowSelection = currentPoint.x >= startPt.x;
    if (!this._boxCutCache) {
      this._boxCutCache = new WeakMap();
    }

    const entries = this._previewEngine.previewBoxTrim(boxBounds, isWindowSelection, {
      cutCache: this._boxCutCache
    });
    this.previewController.updateTrimBoxPreview(entries);
  }

  _captureTrimStateSnapshot() {
    const normalizeList = (list = []) => list
      .map((ent) => this._resolveDomainEntity(ent) || ent)
      .filter(Boolean);

    return {
      selectedEntities: normalizeList(this.service.selectedEntities),
      trimCuttingBoundaries: normalizeList(this.service.trimCuttingBoundaries)
    };
  }

  _applyTrimStateSnapshot(snapshot) {
    if (!snapshot) return;

    const isAlive = (ent) => {
      const item = this._resolvePaperItem(ent);
      if (!item || !item.parent) return false;
      return (this.service.entities || []).some(
        (entry) => this._resolvePaperItem(entry) === item || entry === ent
      );
    };

    const boundaries = (snapshot.trimCuttingBoundaries || [])
      .filter(isAlive)
      .map((ent) => this._resolveDomainEntity(ent) || ent);
    this.service.trimCuttingBoundaries = boundaries;

    const selected = (snapshot.selectedEntities || [])
      .filter(isAlive)
      .map((ent) => this._resolveDomainEntity(ent) || ent);

    this.service.deselectAllEntities();
    selected.forEach((ent) => this.service.selectEntity(ent, true));
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _recordCutBoundarySnapshots(beforeSnapshot) {
    this._cutSnapshots = this._cutSnapshots.slice(0, this.sessionCutCount);
    this._cutSnapshots[this.sessionCutCount - 1] = beforeSnapshot;
    this._cutSnapshots[this.sessionCutCount] = this._captureTrimStateSnapshot();
  }

  _finishTool() {
    if (this.sessionCutCount > 0) {
      this.completeTool();
      return;
    }
    this.exitToSelect();
  }

  onConfirmDefault() {
    if (this._isPointSplitMode()) {
      if (this._splitPointTarget) {
        this._commitPendingPointSplits();
        return;
      }
      this._finishTool();
      return;
    }
    if (!this.service.isTrimCuttingPhase) {
      this.confirmTrimBoundaries();
      return;
    }

    this._finishTool();
  }

  onUndo() {
    if (this._isPointSplitMode()) {
      if (this._splitPointTarget) {
        if (this._splitPoints.length > 0) {
          this._splitPoints.pop();
          this._renderSplitPointMarkers();
          this.paper?.view?.update?.();
          this._announceStep();
          return true;
        }
        this._splitPointTarget = null;
        this._splitPoints = [];
        this.clearTrimPreview();
        this.service.deselectAllEntities();
        this.runtime.hud.renderSnapMarker(null, 'none');
        this.runtime.selectionRenderer?.updateEntitiesStroke?.();
        this.paper?.view?.update?.();
        this.refreshCursorMode();
        this._announceStep();
        return true;
      }
      if (this.sessionCutCount <= 0) return false;
      if (!this.service.undo({ silentLog: true })) return false;
      this.sessionCutCount = Math.max(0, this.sessionCutCount - 1);
      this.redoCount += 1;
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper?.view?.update?.();
      this.logTagged(this._getCatalogEntry().logs.undone);
      this._announceStep();
      this.refreshUndoRedoUI();
      return true;
    }

    if (!this.service.isTrimCuttingPhase || this.sessionCutCount <= 0) return false;
    if (!this.service.undo({ silentLog: true })) return false;

    this.sessionCutCount = Math.max(0, this.sessionCutCount - 1);
    this.redoCount += 1;
    this._applyTrimStateSnapshot(this._cutSnapshots[this.sessionCutCount]);
    this.clearTrimPreview();
    this._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.logTagged(this._getCatalogEntry().logs.undone);
    this._announceStep();
    this.refreshUndoRedoUI();
    return true;
  }

  onRedo() {
    if (this._isPointSplitMode()) {
      if (this._splitPointTarget || this.redoCount <= 0) {
        this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
        return true;
      }
      if (!this.service.redo({ silentLog: true })) return false;
      this.redoCount = Math.max(0, this.redoCount - 1);
      this.sessionCutCount += 1;
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper?.view?.update?.();
      this.logTagged(this._getCatalogEntry().logs.redone);
      this._announceStep();
      this.refreshUndoRedoUI();
      return true;
    }

    if (!this.service.isTrimCuttingPhase || this.redoCount <= 0) {
      this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
      return true;
    }
    if (!this.service.redo({ silentLog: true })) return false;

    this.redoCount = Math.max(0, this.redoCount - 1);
    this.sessionCutCount += 1;
    this._applyTrimStateSnapshot(this._cutSnapshots[this.sessionCutCount]);
    this.clearTrimPreview();
    this._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.logTagged(this._getCatalogEntry().logs.redone);
    this._announceStep();
    this.refreshUndoRedoUI();
    return true;
  }

  onCommandInput(rawInput) {
    if (this._isPointSplitMode()) {
      const { modeObjects, modePoint, undo, redo, finish } = this._getCatalogEntry().options;
      if (this._splitPointTarget && !String(rawInput ?? '').trim()) {
        this._commitPendingPointSplits();
        return true;
      }
      const { handled, parsed } = this._parsePointInput(rawInput, {
        options: this._getCurrentOptions(),
        numberAsDistance: false,
        acceptDefault: true
      });
      if (handled) return true;

      if (parsed.type === 'OPTION') {
        if (!this._splitPointTarget && (this._isOption(parsed, modePoint) || this._isOption(parsed, modeObjects))) {
          this.toggleSplitMode();
        } else if (this._isOption(parsed, undo)) this.onUndo();
        else if (this._isOption(parsed, redo)) this.onRedo();
        else if (this._isOption(parsed, finish)) this._finishTool();
        return true;
      }

      if (parsed.type === 'POINT') {
        if (!this._splitPointTarget) {
          this.logTagged(this._getCatalogEntry().logs.needPointTarget);
          return true;
        }
        this._addSplitPoint(parsed.point, { logInput: false });
        return true;
      }

      return false;
    }

    if (!this.service.isTrimCuttingPhase && !String(rawInput ?? '').trim()) {
      this.confirmTrimBoundaries();
      return true;
    }
    const { all, modeObjects, modePoint, undo, redo, finish } = this._getCatalogEntry().options;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      numberAsDistance: false,
      acceptDefault: true
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (!this.service.isTrimCuttingPhase && this.toolMode === 'split' && (this._isOption(parsed, modeObjects) || this._isOption(parsed, modePoint))) {
        this.toggleSplitMode();
      } else if (!this.service.isTrimCuttingPhase && this.toolMode === 'trim' && all && this._isOption(parsed, all)) {
        this.selectAllVisibleBoundaries();
      }
      else if (this._isOption(parsed, undo)) this.onUndo();
      else if (this._isOption(parsed, redo)) this.onRedo();
      else if (this._isOption(parsed, finish)) this._finishTool();
      return true;
    }

    return false;
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.selectionPhase.isMenuOpen()) {
      this.selectionPhase.closeMenu();
      return true;
    }

    if (this._isPointSplitMode()) {
      if (this._splitPointTarget) {
        this._commitPendingPointSplits();
        return true;
      }
      this._finishTool();
      return true;
    }

    if (!this.service.isTrimCuttingPhase) {
      this.confirmTrimBoundaries();
      return true;
    }

    this._finishTool();
    return true;
  }

  onKeyDown(event) {
    const key = event.key || event.code;

    if (key === 'Shift' && !this._isShiftPressed) {
      this._isShiftPressed = true;
      if (this.service.isTrimCuttingPhase && this._lastHoverPoint) {
        this._updateTrimHoverPreview(this._lastHoverPoint);
        this.paper?.view?.update?.();
      }
    }

    if (key === 'Escape' && this.selectionPhase.isMenuOpen()) {
      this.selectionPhase.closeMenu();
      return true;
    }

    if (this._isPointSplitMode()) {
      if (key === 'Escape' && this._splitPointTarget) {
        this._splitPointTarget = null;
        this._splitPoints = [];
        this.clearTrimPreview();
        this.service.deselectAllEntities();
        this.runtime.hud.renderSnapMarker(null, 'none');
        this.runtime.selectionRenderer?.updateEntitiesStroke?.();
        this.paper?.view?.update?.();
        this.refreshCursorMode();
        this._announceStep();
        return true;
      }
      return super.onKeyDown(event);
    }

    if (!this.service.isTrimCuttingPhase) {
      const handled = this.selectionPhase.onKeyDown(event, {
        onConfirm: () => this.confirmTrimBoundaries()
      });
      if (handled) return true;
    }

    return super.onKeyDown(event);
  }

  onKeyUp(event) {
    const key = event.key || event.code;
    if (key === 'Shift' && this._isShiftPressed) {
      this._isShiftPressed = false;
      if (this.service.isTrimCuttingPhase && this._lastHoverPoint) {
        this._updateTrimHoverPreview(this._lastHoverPoint);
        this.paper?.view?.update?.();
      }
    }
    return super.onKeyUp?.(event);
  }

  _executeExtendOnShiftClick(entity, clickPoint) {
    const candidate = this._resolveShiftExtendCandidate(entity, clickPoint);
    return executeTrimShiftExtend(
      this.paper,
      this.service,
      this.runtime,
      this._previewEngine,
      candidate
    );
  }

  _executeCutOnEntity(entity, clickPoint, { shiftExtend = false } = {}) {
    if (!entity || !clickPoint) return;
    this.clearTrimPreview();
    const beforeSnapshot = this._captureTrimStateSnapshot();
    const renderFn = () => this._resetEditOverlays();
    const didCut = (this.toolMode === 'trim' && shiftExtend)
      ? this._executeExtendOnShiftClick(entity, clickPoint)
      : this.toolMode === 'split'
      ? this.service.performSplit(entity, clickPoint, renderFn)
      : this.service.performTrim(entity, clickPoint, renderFn);
    if (didCut !== false) {
      this.sessionCutCount += 1;
      this.redoCount = 0;
      this._recordCutBoundarySnapshots(beforeSnapshot);
      this._resetEditOverlays();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper?.view?.update?.();
      this._announceStep();
      if (this.toolMode === 'split' && this._lastHoverPoint) {
        this._updateTrimHoverPreview(this._lastHoverPoint);
        this.paper?.view?.update?.();
      }
    }
    this.refreshUndoRedoUI();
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

  _renderSplitPointMarkers() {
    this.previewController?.updateSplitPointMarkers(this._splitPoints);
  }

  _resolveSplitPointSnap(rawPoint) {
    if (!rawPoint || !this._splitPointTarget) {
      return { point: rawPoint, type: null, entity: null };
    }
    const p = this.paper;
    const targetItem = this._resolvePaperItem(this._splitPointTarget);
    const targetDomain = this._resolveDomainEntity(targetItem);
    const provisionalSnaps = this._splitPoints.map((pt) => ({
      point: pt,
      type: 'node',
      entity: targetItem,
      priority: 0
    }));

    // 1. Evaluar todos los OSNAPs habilitados contra TODO el dibujo (intersecciones con otras entidades, etc.)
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

    // 2. Fallback sobre la entidad activa incluyendo nearest momentáneo
    return this.service.calculateOsnap(rawPoint, null, {
      restrictToEntities: [this._splitPointTarget],
      filterOverrides: { nearest: true },
      customSnapPoints: provisionalSnaps,
      forceMasterEnabled: true
    });
  }

  _addSplitPoint(rawPoint, { logInput = true } = {}) {
    if (!this._splitPointTarget || !rawPoint) return false;
    const p = this.paper;
    const targetItem = this._resolvePaperItem(this._splitPointTarget);
    const targetDomain = this._resolveDomainEntity(targetItem);
    if (!p || !(targetItem instanceof p.Path)) return false;

    const snap = this._resolveSplitPointSnap(rawPoint);
    const candidatePt = snap?.point || rawPoint;
    const exactPt = projectPointOntoDivisibleEntity(p, targetItem, candidatePt, targetDomain);
    if (!exactPt) {
      this.logTagged(this._getCatalogEntry().logs.invalidSplitPoint);
      return false;
    }

    const loc = targetItem.getNearestLocation(exactPt);
    if (!loc) {
      this.logTagged(this._getCatalogEntry().logs.invalidSplitPoint);
      return false;
    }

    const isClosed = this._isTargetClosed(targetItem, targetDomain);
    const OFFSET_EPSILON = 1e-4;
    if (!isClosed && (loc.offset <= OFFSET_EPSILON || loc.offset >= targetItem.length - OFFSET_EPSILON)) {
      this.logTagged(this._getCatalogEntry().logs.invalidSplitPoint);
      return false;
    }

    if (this._splitPoints.some((existing) => existing.getDistance(exactPt) <= 1e-3)) {
      this.logTagged(this._getCatalogEntry().logs.duplicateSplitPoint);
      return false;
    }

    if (logInput) {
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(exactPt));
    }

    this._splitPoints.push(exactPt.clone());
    this._renderSplitPointMarkers();
    this.paper?.view?.update?.();
    this._announceStep();
    return true;
  }

  _commitPendingPointSplits() {
    if (!this._splitPointTarget) return false;
    if (this._splitPoints.length === 0) {
      this.logTagged(this._getCatalogEntry().logs.needSplitPoints);
      return false;
    }

    const renderFn = () => this._resetEditOverlays();
    const didSplit = this.service.performSplitAtPoint(this._splitPointTarget, this._splitPoints, renderFn);
    if (!didSplit) {
      this.logTagged(this._getCatalogEntry().logs.needSplitPoints);
      return false;
    }

    this.sessionCutCount += 1;
    this.redoCount = 0;
    this._splitPointTarget = null;
    this._splitPoints = [];
    this.clearTrimPreview();
    this.service.deselectAllEntities();
    this._resetEditOverlays();
    this.runtime.hud.renderSnapMarker(null, 'none');
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.refreshCursorMode();
    this._announceStep();
    this.refreshUndoRedoUI();
    return true;
  }

  onMouseDown(event) {
    if (event?.event && event.event.button !== 0) return;

    this._isShiftPressed = this._isShiftActive(event);

    if (this._isPointSplitMode()) {
      if (!this._splitPointTarget) {
        this.selectionPhase.pickSingleEntity(event, {
          onPicked: (chosenEntity) => {
            const domain = this._resolveDomainEntity(chosenEntity) || chosenEntity;
            if (!this._isCuttableTarget(domain)) {
              this.logTagged(this._getCatalogEntry().logs.needPointTarget);
              return;
            }
            this._splitPointTarget = domain;
            this._splitPoints = [];
            this.service.deselectAllEntities();
            this.service.selectEntity(domain, false);
            this._resetEditOverlays();
            this.runtime.selectionRenderer?.updateEntitiesStroke?.();
            this.paper?.view?.update?.();
            this.refreshCursorMode();
            this._announceStep();
          }
        });
        return;
      }

      this._addSplitPoint(event.point.clone(), { logInput: true });
      return;
    }

    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseDown(event);
      return;
    }

    this.clearTrimPreview();
    const clickPt = event.point.clone();
    const shiftExtend = this._isShiftActive(event);
    const resolvedHit = this._resolveCuttableHitAt(clickPt, { shiftExtend });

    if (resolvedHit?.entity) {
      this.selectionPhase.closeMenu?.();
      this._executeCutOnEntity(resolvedHit.entity, clickPt, { shiftExtend });
    } else {
      this._boxCutCache = new WeakMap();
      this.selectionPhase.boxSelectHandler.startBox(clickPt);
    }
  }

  onMouseDrag(event) {
    if (this._isPointSplitMode()) return;

    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseDrag(event);
      return;
    }

    if (this.selectionPhase.boxSelectHandler.selectionStartPoint && event?.point) {
      this.selectionPhase.boxSelectHandler.updateBox(event.point);
      this._updateTrimBoxPreview(event.point);
      this.paper?.view?.update?.();
    }
  }

  onMouseUp(event) {
    if (this._isPointSplitMode()) return;

    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseUp(event);
      return;
    }

    const boxHandler = this.selectionPhase.boxSelectHandler;
    if (boxHandler.selectionStartPoint && event?.point) {
      this.clearTrimPreview();
      this._boxCutCache = null;
      const boxResult = boxHandler.consumeBoxRect(event.point);
      if (boxResult) {
        const renderFn = () => this._resetEditOverlays();
        const beforeSnapshot = this._captureTrimStateSnapshot();
        const didCut = (this.toolMode === 'split'
          ? this.service.performBoxSplit(boxResult.boxBounds, boxResult.isWindowSelection, renderFn)
          : this.service.performBoxTrim(boxResult.boxBounds, boxResult.isWindowSelection, renderFn)) !== false;

        if (didCut) {
          this.sessionCutCount += 1;
          this.redoCount = 0;
          this._recordCutBoundarySnapshots(beforeSnapshot);
          this.runtime.selectionRenderer?.updateEntitiesStroke?.();
          this.paper?.view?.update?.();
          this._announceStep();
        }
        this.refreshUndoRedoUI();
      }
    }
  }

  onMouseMove(event) {
    if (!event?.point) return;
    this._isShiftPressed = this._isShiftActive(event);
    this._lastHoverPoint = event.point.clone();
    this.runtime.hud.updateHUD(event.point);

    if (this._isPointSplitMode()) {
      if (!this._splitPointTarget) {
        if (!this.selectionPhase.isMenuOpen()) {
          const zoom = this.paper?.view?.zoom || 1;
          this.selectionPhase.selectionMenuHandler.handleHover(event.point, zoom);
        }
        return;
      }

      this._renderSplitPointMarkers();
      const snap = this._resolveSplitPointSnap(event.point);
      const effectivePt = snap?.point || event.point;
      this.runtime.hud.renderSnapMarker(snap?.type ? effectivePt : null, snap?.type || 'none');
      this.runtime.hud.updateHUD(effectivePt);
      this.paper?.view?.update?.();
      return;
    }

    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseMove(event);
    } else {
      const zoom = this.paper?.view?.zoom || 1;
      const hits = this.selectionPhase.selectionMenuHandler.getSortedHits(event.point, 12 / zoom);
      const nextHovered = hits.find((h) => this._isCuttableTarget(h?.entity))?.entity || null;
      if (this.service.hoveredEntity !== nextHovered) {
        this.service.hoveredEntity = nextHovered;
        this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      }
      this._updateTrimHoverPreview(event.point);
      this.paper?.view?.update?.();
    }
  }

  onBeforeDocumentMutation(affectedEntities = []) {
    if (this._isPointSplitMode() && this._splitPointTarget) {
      const targetItem = this._resolvePaperItem(this._splitPointTarget);
      const affectedSet = new Set(
        affectedEntities.map((ent) => this._resolvePaperItem(ent)).filter(Boolean)
      );
      if (!targetItem || !targetItem.parent || affectedSet.has(targetItem)) {
        this._splitPointTarget = null;
        this._splitPoints = [];
        this.clearTrimPreview();
        this.runtime.hud.renderSnapMarker(null, 'none');
        this.refreshCursorMode();
        this._announceStep();
      }
      return;
    }

    const boundaries = this.service.trimCuttingBoundaries || [];
    if (!boundaries.length) return;

    const affectedSet = new Set(
      affectedEntities.map((ent) => this._resolvePaperItem(ent)).filter(Boolean)
    );
    if (!affectedSet.size) return;

    const remaining = boundaries.filter((ent) => !affectedSet.has(this._resolvePaperItem(ent)));
    if (remaining.length === boundaries.length) return;

    this.service.trimCuttingBoundaries = remaining;
    if (this.service.isTrimCuttingPhase && remaining.length === 0) {
      this.service.isTrimCuttingPhase = false;
      this.selectionPhase.reset();
      this.refreshCursorMode();
    }
    this._announceStep();
  }

  cancel() {
    this.selectionPhase.reset();
    this.clearTrimPreview();
    this._boxCutCache = null;
    this._isShiftPressed = false;
    this._lastHoverPoint = null;
    this._splitPointTarget = null;
    this._splitPoints = [];
    this.service.trimCuttingBoundaries = [];
    this.service.isTrimCuttingPhase = false;
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];
    this.service.hoveredEntity = null;
    this.service.deselectAllEntities();
    this._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime.hud.clear();
  }

  cleanup() {
    this.selectionPhase.cleanup();
    this.cancel();
    super.cleanup();
  }

  exitToSelect(reason = 'cancelled') {
    this.cancel();
    super.exitToSelect(reason);
  }
}