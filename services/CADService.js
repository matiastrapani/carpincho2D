/**
 * CADService.js - Servicio geométrico, OSNAP, recortes (Trim), división y estado CAD.
 */

import { CommandHistory } from './CommandHistory.js';
import { OsnapEngine } from './engines/OsnapEngine.js';
import { GeometryEngine } from './engines/GeometryEngine.js';
import { SelectionManager } from './SelectionManager.js';
import { EntityFactory } from './EntityFactory.js';
import { DeleteCommand } from './commands/TransformCommands.js';
import { BaseEntity } from '../entities/BaseEntity.js';
import { CAD_CATALOG } from '../config/cadCatalog.js';
import { CANVAS_LAYERS } from '../config/cadConstants.js';

export class CADService {
  constructor() {
    this.osnapEngine = new OsnapEngine(this);
    this.geometryEngine = new GeometryEngine(this);
    this.selectionManager = new SelectionManager(this);
    this.entityFactory = new EntityFactory({
      getPaper: () => this._getPaper(),
      getLayerManager: () => this.layerManager || this.utils?.layerManager
    });

    this.entities = [];
    this.hoveredEntity = null;
    this.utils = null;
    this.onHistoryChange = null;
    this._suppressedExitSnapPoint = null;
    this._suppressTransactionLog = false;

    this.history = new CommandHistory();
    this.history.subscribe((tx) => this._handleHistoryTransaction(tx));
    this.isSnapMasterEnabled = true;
    this.isOrthoEnabled = false;

    this.snapFilters = {
      endpoint: true,
      midpoint: true,
      node: true,
      intersection: true,
      center: true,
      quadrant: true,
      perpendicular: true,
      tangent: false,
      nearest: false,
      grid: false
    };

    this.trimCuttingBoundaries = [];
    this.isTrimCuttingPhase = false;
  }

  _getPaper() {
    const paperInstance = this.paper || this.utils?.paper;
    if (!paperInstance) {
      throw new Error('CADService requiere una instancia válida de Paper.js inyectada en this.paper o this.utils.paper.');
    }
    return paperInstance;
  }

  get selectedEntities() { return this.selectionManager.selectedEntities; }
  set selectedEntities(val) { this.selectionManager.selectedEntities = val; }

  get selectedSegments() { return this.selectionManager.selectedSegments; }
  set selectedSegments(val) { this.selectionManager.selectedSegments = val; }

  get editingEntities() { return this.selectionManager.editingEntities; }
  set editingEntities(val) { this.selectionManager.editingEntities = val; }

  get selectedHandles() { return this.selectionManager.selectedHandles; }
  set selectedHandles(val) { this.selectionManager.selectedHandles = val; }

  _notifyHistoryChange() {
    if (typeof this.onHistoryChange === 'function') {
      this.onHistoryChange();
    } else if (this.utils?.uiManager?.updateUndoRedoUI) {
      this.utils.uiManager.updateUndoRedoUI();
    }
  }

  executeCommand(command) {
    this._suppressedExitSnapPoint = null;
    this.history.execute(command);
  }

  undo(options = {}) {
    const cm = this.utils?.consoleManager;
    const silent = Boolean(options?.silentLog);

    this._suppressTransactionLog = silent;
    let undoneCommand = null;
    try {
      undoneCommand = this.history.undo();
    } finally {
      this._suppressTransactionLog = false;
    }

    if (!undoneCommand && !silent && cm) {
      cm.logSystem(`[DESHACER] ${CAD_CATALOG.commands.undo.logs.empty}`, { grouped: false });
    }

    return Boolean(undoneCommand);
  }

  redo(options = {}) {
    const cm = this.utils?.consoleManager;
    const silent = Boolean(options?.silentLog);

    this._suppressTransactionLog = silent;
    let redoneCommand = null;
    try {
      redoneCommand = this.history.redo();
    } finally {
      this._suppressTransactionLog = false;
    }

    if (!redoneCommand && !silent && cm) {
      cm.logSystem(`[REHACER] ${CAD_CATALOG.commands.redo.logs.empty}`, { grouped: false });
    }

    return Boolean(redoneCommand);
  }

  _handleHistoryTransaction({ type, command }) {
    this._notifyHistoryChange();

    if (type === 'undo' || type === 'redo') {
      this._getPaper().view?.update();
    }

    if (this._suppressTransactionLog || !command) return;
    const cm = this.utils?.consoleManager;
    if (!cm) return;

    const info = this._describeCommand(command);
    if (!info?.label) return;

    if (type === 'execute') {
      if (info.skipExecuteLog) return;
      const isGrouped = Boolean(cm.hasActiveCommandGroup?.() || cm.hasActiveCompactBlock?.());
      const text = info.raw ? info.label : (info.tag ? `[${info.tag}] ${info.label}` : info.label);
      cm.logSystem(text, { grouped: isGrouped });
      return;
    }

    const cleanTarget = info.raw
      ? info.label.replace(/^\[CAPA\]\s*/i, 'Capa ')
      : (info.historyLabel || info.label);
    const actionTag = type === 'undo' ? '[DESHACER]' : '[REHACER]';
    cm.logSystem(`${actionTag} ${cleanTarget}`, { grouped: false });
  }

  _describeCommand(command) {
    if (typeof command?.getDescription === 'function') {
      const desc = command.getDescription();
      return typeof desc === 'string' ? { label: desc, raw: true } : desc;
    }
    return null;
  }

  toggleSnapMaster() {
    this.isSnapMasterEnabled = !this.isSnapMasterEnabled;
    return this.isSnapMasterEnabled;
  }

  toggleSnapFilter(filterKey) {
    this.snapFilters[filterKey] = !this.snapFilters[filterKey];
    return this.snapFilters[filterKey];
  }

  toggleOrtho() {
    this.isOrthoEnabled = !this.isOrthoEnabled;
    return this.isOrthoEnabled;
  }

  suppressOsnapUntilLeave(pt) {
    this._suppressedExitSnapPoint = pt ? pt.clone() : null;
  }

  calculateOsnap(mousePoint, activePath = null, ignoreContext = null) {
    let effectiveContext = ignoreContext;

    if (this._suppressedExitSnapPoint && mousePoint) {
      const p = this._getPaper();
      const zoom = p.view?.zoom || 1;
      const leaveThreshold = 14 / zoom;

      if (mousePoint.getDistance(this._suppressedExitSnapPoint) <= leaveThreshold) {
        const existingCoords = ignoreContext?.selectedPointsCoords || [];
        effectiveContext = {
          ...(ignoreContext || {}),
          selectedPointsCoords: [...existingCoords, this._suppressedExitSnapPoint]
        };
      } else {
        this._suppressedExitSnapPoint = null;
      }
    }

    return this.osnapEngine.calculateOsnap(mousePoint, activePath, effectiveContext);
  }

  // --- SELECCIÓN ---
  selectEntity(entity, addToSelection = false) {
    return this.selectionManager.selectEntity(entity, addToSelection);
  }

  deselectAllEntities() {
    return this.selectionManager.deselectAllEntities();
  }

  selectHandle(segment, type, addToSelection = false) {
    return this.selectionManager.selectHandle(segment, type, addToSelection);
  }

  deselectHandle(segment, type) {
    return this.selectionManager.deselectHandle(segment, type);
  }

  deselectAllHandles() {
    return this.selectionManager.deselectAllHandles();
  }

  isSelectedHandle(segment, type) {
    return this.selectionManager.isSelectedHandle(segment, type);
  }

  deselectEntity(entity) {
    return this.selectionManager.deselectEntity(entity);
  }

  deselectAllEditingEntities() {
    return this.selectionManager.deselectAllEditingEntities();
  }

  selectSegment(segment, addToSelection = false) {
    return this.selectionManager.selectSegment(segment, addToSelection);
  }

  deselectSegment(segment) {
    return this.selectionManager.deselectSegment(segment);
  }

  deselectAllSegments() {
    return this.selectionManager.deselectAllSegments();
  }

  deleteSelectedElements(renderBezierFn) {
    return this.selectionManager.deleteSelectedElements(renderBezierFn);
  }

  // --- GEOMETRÍA ---
  performTrim(targetPath, clickPt, renderBezierFn) {
    return this.geometryEngine.performTrim(targetPath, clickPt, renderBezierFn);
  }

  divideEntityByCount(entity, count, renderBezierFn, options = {}) {
    return this.geometryEngine.divideEntityByCount(entity, count, renderBezierFn, options);
  }

  divideEntityByDistance(entity, distance, renderBezierFn, options = {}, customStartPt = null) {
    return this.geometryEngine.divideEntityByDistance(entity, distance, renderBezierFn, options, customStartPt);
  }

  _resolveDomainEntity(entityOrItem) {
    if (!entityOrItem) return null;
    const existing = BaseEntity.from(entityOrItem);
    if (existing) return existing;
    return this.entityFactory?.wrapPaperItem?.(entityOrItem) || null;
  }

  clearCanvas(renderBezierFn) {
    if (this.entities.length === 0) {
      if (renderBezierFn) renderBezierFn();
      return;
    }

    const cmd = new DeleteCommand(this, {
      type: 'entities',
      entities: [...this.entities]
    });
    this.executeCommand(cmd);

    if (renderBezierFn) {
      renderBezierFn();
    } else {
      const renderEngine = this.selectionRenderEngine || this.utils?.selectionRenderEngine;
      renderEngine?.updateEntitiesStroke?.();
      renderEngine?.renderBezierHandles?.();
      this._getPaper()?.view?.update();
    }
  }

  resetDocument() {
    const utils = this.utils;
    const activeTool = utils?.toolManager?.activeTool;
    if (activeTool && typeof activeTool.cancel === 'function') {
      activeTool.cancel();
    }

    this.selectionManager.deselectAllEditingEntities();
    this.hoveredEntity = null;
    this.trimCuttingBoundaries = [];
    this.isTrimCuttingPhase = false;
    this._suppressedExitSnapPoint = null;

    this.entities.forEach((ent) => {
      const domain = BaseEntity.from(ent);
      if (domain) {
        domain.dispose();
      } else {
        BaseEntity.unwrap(ent)?.remove?.();
      }
    });
    this.entities = [];

    if (utils?.activePath) {
      utils.activePath.remove();
      utils.activePath = null;
    }

    this.history.clear();

    const layerManager = this.layerManager || utils?.layerManager;
    if (layerManager && typeof layerManager.resetLayers === 'function') {
      layerManager.resetLayers();
    }

    const propertyManager = this.propertyManager || utils?.propertyManager;
    if (propertyManager && typeof propertyManager.resetDefaultSettings === 'function') {
      propertyManager.resetDefaultSettings();
    }

    if (utils) {
      utils.selectedHandle = null;
      utils.hoveredHandle = null;
      utils.hoveredCurve = null;
      utils.hud?.clear?.();
      if (typeof utils.setTool === 'function') {
        utils.setTool('select');
      }
      utils.viewportManager?.zoomReset?.(false);
    }

    const renderEngine = this.selectionRenderEngine || utils?.selectionRenderEngine;
    renderEngine?.updateEntitiesStroke?.();
    renderEngine?.renderBezierHandles?.();

    const paperInst = this._getPaper();
    if (paperInst?.view) {
      paperInst.view.update();
    }

    if (utils?.consoleManager) {
      utils.consoleManager.clear();
      utils.consoleManager.showWelcomeMessage();
    }

    this._notifyHistoryChange();
  }
  
  createPointEntity(pt, options = {}) {
    return this.entityFactory.createPointEntity(pt, options);
  }

  createLineEntity(fromPt, toPt, isDynamic = true, baseWidth = 1) {
    return this.entityFactory.createLineEntity(fromPt, toPt, isDynamic, baseWidth);
  }

  createCircleEntity(centerPt, radius, isDynamic = true, baseWidth = 1) {
    return this.entityFactory.createCircleEntity(centerPt, radius, isDynamic, baseWidth);
  }

  createPathEntity(segments = [], options = {}) {
    return this.entityFactory.createPathEntity(segments, options);
  }

  registerEntity(entity) {
    const EPSILON = 0.001;
    if (!entity) return false;

    const paperItem = BaseEntity.unwrap(entity);
    const p = this._getPaper();
    const isPoint = entity.type === 'point' || Boolean(paperItem?.data?.isPointEntity);

    if (paperItem instanceof p.Path && !isPoint) {
      if (paperItem.length < EPSILON) {
        paperItem.remove();
        return false;
      }
    }

    const domainEntity = this._resolveDomainEntity(entity);
    if (!domainEntity) return false;

    if (isPoint) {
      const pointsLayer = this.utils?.pointsLayer || p.project?.layers?.[CANVAS_LAYERS.POINTS];
      if (pointsLayer && paperItem.parent !== pointsLayer) {
        pointsLayer.addChild(paperItem);
      }
    }

    const alreadyRegistered = this.entities.some(
      (entry) => entry === domainEntity || BaseEntity.unwrap(entry) === paperItem
    );
    if (!alreadyRegistered) {
      this.entities.push(domainEntity);
    }
    return true;
  }

  removeEntity(entity, { dispose = true } = {}) {
    if (!entity) return false;
    const paperItem = BaseEntity.unwrap(entity);
    const domainEntity = this._resolveDomainEntity(entity);

    this.selectionManager.purgeEntitiesSelection([domainEntity || paperItem]);

    if (domainEntity) {
      if (dispose) {
        domainEntity.dispose();
      } else {
        domainEntity.removeFromCanvas();
      }
    } else if (typeof paperItem?.remove === 'function') {
      paperItem.remove();
    }

    const idx = this.entities.findIndex(
      (entry) => entry === domainEntity || BaseEntity.unwrap(entry) === paperItem
    );
    if (idx !== -1) {
      this.entities.splice(idx, 1);
    }
    return true;
  }

  restoreEntity(entity, layerId = null) {
    if (!entity) return false;
    const paperItem = BaseEntity.unwrap(entity);
    const domainEntity = this._resolveDomainEntity(entity);
    if (!domainEntity) return false;

    const layerManager = this.layerManager || this.utils?.layerManager || null;
    if (layerId && layerManager) {
      domainEntity.setLayer(layerId);
    } else {
      const fallbackLayer = this.utils?.drawLayer || this._getPaper().project?.layers?.[CANVAS_LAYERS.DRAW];
      domainEntity.restoreToLayer(layerManager, fallbackLayer);
    }

    const alreadyRegistered = this.entities.some(
      (entry) => entry === domainEntity || BaseEntity.unwrap(entry) === paperItem
    );
    if (!alreadyRegistered) {
      this.entities.push(domainEntity);
    }
    return true;
  }
}