/**
 * tools/modify/TrimTool.js - Herramienta de Recorte (Trim) y Partición (Split) aislada
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';

export class TrimTool extends BaseTool {
  constructor(cadService, cadRuntime, mode = 'trim') {
    super(cadService, cadRuntime);
    this.toolMode = mode === 'split' ? 'split' : 'trim';
    this.initFromCatalog(this.toolMode, { defaultPromptKey: 'select' });

    this.preservesSelection = 'curves';
    this.clearsHudOnActivate = true;
    this.cursorMode = 'pick';
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];

    this.selectionPhase = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools[this.toolMode].displayName,
      entitiesOnly: true,
      entityFilter: (ent) => this._isEntitySelectable(ent),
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

  _isEntitySelectable(entity) {
    const item = this._resolvePaperItem(entity);
    if (!item || item.data?.isPointEntity || item.visible === false) {
      return false;
    }
    if (typeof this.runtime.layerManager?.isEntityInteractive === 'function') {
      return this.runtime.layerManager.isEntityInteractive(item);
    }
    const layerId = String(item.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    return !(layer && (layer.locked || layer.visible === false));
  }

  _refreshView() {
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
  }

  _syncBoundariesFromSelection() {
    const valid = (this.service.selectedEntities || []).filter((ent) => this._isEntitySelectable(ent));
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
    return this.service.isTrimCuttingPhase ? 'trim' : 'pick';
  }

  _getCurrentOptions() {
    if (!this.service.isTrimCuttingPhase) return [];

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

    if (!this.service.isTrimCuttingPhase) {
      const count = this.service.trimCuttingBoundaries?.length || 0;
      const msg = count > 0 ? prompts.selectedCount(count) : prompts.select;
      this.setStep(msg, { options });
      return;
    }

    this.setStep(prompts.cut, { options });
  }

  _logBoundariesSummary(count) {
    const summaryMsg = this._getCatalogEntry().prompts?.selectedSummary?.(count)
      || (count === 1 ? '1 entidad límite seleccionada.' : `${count} entidades límite seleccionadas.`);
    this.logTagged(summaryMsg);
  }

  onActivate() {
    this.selectionPhase.reset();
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];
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

  confirmTrimBoundaries() {
    const boundaries = this._syncBoundariesFromSelection();
    if (boundaries.length === 0) {
      this.logTagged(this._getCatalogEntry().logs.needBoundaries);
      return false;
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
    if (!this.service.isTrimCuttingPhase) {
      if ((this.service.trimCuttingBoundaries?.length || 0) > 0) {
        this.confirmTrimBoundaries();
      } else {
        this.exitToSelect();
      }
      return;
    }

    this._finishTool();
  }

  onUndo() {
    if (!this.service.isTrimCuttingPhase || this.sessionCutCount <= 0) return false;
    if (!this.service.undo({ silentLog: true })) return false;

    this.sessionCutCount = Math.max(0, this.sessionCutCount - 1);
    this.redoCount += 1;
    this._applyTrimStateSnapshot(this._cutSnapshots[this.sessionCutCount]);
    this._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.logTagged(this._getCatalogEntry().logs.undone);
    this._announceStep();
    this.refreshUndoRedoUI();
    return true;
  }

  onRedo() {
    if (!this.service.isTrimCuttingPhase || this.redoCount <= 0) {
      this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
      return true;
    }
    if (!this.service.redo({ silentLog: true })) return false;

    this.redoCount = Math.max(0, this.redoCount - 1);
    this.sessionCutCount += 1;
    this._applyTrimStateSnapshot(this._cutSnapshots[this.sessionCutCount]);
    this._resetEditOverlays();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
    this.logTagged(this._getCatalogEntry().logs.redone);
    this._announceStep();
    this.refreshUndoRedoUI();
    return true;
  }

  onCommandInput(rawInput) {
    const { undo, redo, finish } = this._getCatalogEntry().options;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      numberAsDistance: false,
      acceptDefault: true
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, undo)) this.onUndo();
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

    if (!this.service.isTrimCuttingPhase && (this.service.trimCuttingBoundaries?.length || 0) > 0) {
      this.confirmTrimBoundaries();
      return true;
    }

    this._finishTool();
    return true;
  }

  onKeyDown(event) {
    const key = event.key || event.code;

    if (key === 'Escape' && this.selectionPhase.isMenuOpen()) {
      this.selectionPhase.closeMenu();
      return true;
    }

    if (!this.service.isTrimCuttingPhase) {
      const handled = this.selectionPhase.onKeyDown(event, {
        onConfirm: () => this.confirmTrimBoundaries()
      });
      if (handled) return true;
    }

    return super.onKeyDown(event);
  }

  _executeCutOnEntity(entity, clickPoint) {
    if (!entity || !clickPoint) return;
    const beforeSnapshot = this._captureTrimStateSnapshot();
    const renderFn = () => this._resetEditOverlays();
    const didCut = this.toolMode === 'split'
      ? this.service.performSplit(entity, clickPoint, renderFn)
      : this.service.performTrim(entity, clickPoint, renderFn);
    if (didCut !== false) {
      this.sessionCutCount += 1;
      this.redoCount = 0;
      this._recordCutBoundarySnapshots(beforeSnapshot);
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper?.view?.update?.();
      this._announceStep();
    }
    this.refreshUndoRedoUI();
  }

  onMouseDown(event) {
    if (event?.event && event.event.button !== 0) return;

    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseDown(event);
      return;
    }

    const clickPt = event.point.clone();
    const resolved = this.selectionPhase.pickSingleEntity(event, {
      onPicked: (chosenEntity) => this._executeCutOnEntity(chosenEntity, clickPt)
    });

    if (!resolved) {
      this.selectionPhase.boxSelectHandler.startBox(clickPt);
    }
  }

  onMouseDrag(event) {
    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseDrag(event);
      return;
    }

    if (this.selectionPhase.boxSelectHandler.selectionStartPoint && event?.point) {
      this.selectionPhase.boxSelectHandler.updateBox(event.point);
    }
  }

  onMouseUp(event) {
    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseUp(event);
      return;
    }

    const boxHandler = this.selectionPhase.boxSelectHandler;
    if (boxHandler.selectionStartPoint && event?.point) {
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
    this.runtime.hud.updateHUD(event.point);

    if (!this.service.isTrimCuttingPhase) {
      this.selectionPhase.onMouseMove(event);
    } else if (!this.selectionPhase.isMenuOpen()) {
      const zoom = this.paper?.view?.zoom || 1;
      this.selectionPhase.selectionMenuHandler.handleHover(event.point, zoom);
    }
  }

  onBeforeDocumentMutation(affectedEntities = []) {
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
    this.service.trimCuttingBoundaries = [];
    this.service.isTrimCuttingPhase = false;
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];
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