/**
 * CADService.js - Servicio geométrico, OSNAP, recortes (Trim), división y estado CAD.
 */

import { CommandHistory } from './CommandHistory.js';
import { OsnapEngine } from './engines/osnap/OsnapEngine.js';
import { GeometryEngine } from './engines/GeometryEngine.js';
import { SelectionManager } from './SelectionManager.js';
import { EntityFactory } from './EntityFactory.js';
import { EntityRegistryManager } from './EntityRegistryManager.js';
import { DeleteCommand } from './commands/TransformCommands.js';
import { EntityVisibilityLockCommand } from './commands/StyleCommands.js';
import { GroupEntitiesCommand, UngroupEntitiesCommand } from './commands/GroupCommands.js';
import { CAD_CATALOG, normalizeCommandKey } from '../config/cadCatalog.js';
import { BaseEntity } from '../entities/BaseEntity.js';

export class CADService {
  constructor() {
    this.osnapEngine = new OsnapEngine(this);
    this.geometryEngine = new GeometryEngine(this);
    this.selectionManager = new SelectionManager(this);
    this.entityFactory = new EntityFactory({
      getPaper: () => this._getPaper(),
      getLayerManager: () => this.layerManager || this.runtime?.layerManager
    });
    this.entityRegistry = new EntityRegistryManager(this);

    this.entities = [];
    this.hoveredEntity = null;
    this.runtime = null;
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

  setPaper(paperInstance) {
    if (!paperInstance) return;
    this.paper = paperInstance;
  }

  _getPaper() {
    const paperInstance = this.paper || this.runtime?.paper;
    if (!paperInstance) {
      throw new Error('CADService requiere una instancia válida de Paper.js inyectada en this.paper o this.runtime.paper.');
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

  get selectedCurves() { return this.selectionManager.selectedCurves; }
  set selectedCurves(val) { this.selectionManager.selectedCurves = val; }

  get selectedParametricGrips() { return this.selectionManager.selectedParametricGrips; }
  set selectedParametricGrips(val) { this.selectionManager.selectedParametricGrips = val; }

  get activeGroupId() { return this.selectionManager.activeGroupId; }
  enterGroupEditMode(target) { return this.selectionManager.enterGroupEditMode(target); }
  exitGroupEditMode(opts) { return this.selectionManager.exitGroupEditMode(opts); }

  _notifyHistoryChange() {
    if (typeof this.onHistoryChange === 'function') {
      this.onHistoryChange();
    } else if (this.runtime?.uiManager?.updateUndoRedoUI) {
      this.runtime.uiManager.updateUndoRedoUI();
    }
  }

  executeCommand(command) {
    this._suppressedExitSnapPoint = null;
    this.history.execute(command);
  }

  undo(options = {}) {
    const cm = this.runtime?.consoleManager;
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
    const cm = this.runtime?.consoleManager;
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
    const cm = this.runtime?.consoleManager;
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

  selectHandles(handles, addToSelection = false) {
    return this.selectionManager.selectHandles(handles, addToSelection);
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

  selectCurve(curve, addToSelection = false) {
    return this.selectionManager.selectCurve(curve, addToSelection);
  }

  deselectCurve(curve) {
    return this.selectionManager.deselectCurve(curve);
  }

  deselectAllCurves() {
    return this.selectionManager.deselectAllCurves();
  }

  isSelectedCurve(curve) {
    return this.selectionManager.isSelectedCurve(curve);
  }

  selectParametricGrip(entity, gripId, addToSelection = false) {
    return this.selectionManager.selectParametricGrip(entity, gripId, addToSelection);
  }

  selectParametricGrips(entries, addToSelection = false) {
    return this.selectionManager.selectParametricGrips(entries, addToSelection);
  }

  deselectParametricGrip(entity, gripId) {
    return this.selectionManager.deselectParametricGrip(entity, gripId);
  }

  deselectAllParametricGrips() {
    return this.selectionManager.deselectAllParametricGrips();
  }

  isSelectedParametricGrip(entity, gripId) {
    return this.selectionManager.isSelectedParametricGrip(entity, gripId);
  }

  deleteSelectedElements(renderBezierFn) {
    return this.selectionManager.deleteSelectedElements(renderBezierFn);
  }

  // --- GEOMETRÍA ---
  performTrim(targetPath, clickPt, renderBezierFn) {
    return this.geometryEngine.performTrim(targetPath, clickPt, renderBezierFn);
  }

  performBoxTrim(boxBounds, isWindowSelection, renderBezierFn) {
    return this.geometryEngine.performBoxTrim(boxBounds, isWindowSelection, renderBezierFn);
  }

  performSplit(targetPath, clickPt, renderBezierFn) {
    return this.geometryEngine.performSplit(targetPath, clickPt, renderBezierFn);
  }

  performSplitAtPoint(targetPath, splitPt, renderBezierFn) {
    return this.geometryEngine.performSplitAtPoint(targetPath, splitPt, renderBezierFn);
  }

  performBoxSplit(boxBounds, isWindowSelection, renderBezierFn) {
    return this.geometryEngine.performBoxSplit(boxBounds, isWindowSelection, renderBezierFn);
  }

  divideEntityByCount(entity, count, renderBezierFn, options = {}) {
    return this.geometryEngine.divideEntityByCount(entity, count, renderBezierFn, options);
  }

  divideEntityByDistance(entity, distance, renderBezierFn, options = {}, customStartPt = null) {
    return this.geometryEngine.divideEntityByDistance(entity, distance, renderBezierFn, options, customStartPt);
  }

  _resolveDomainEntity(entityOrItem) {
    return this.entityRegistry.resolveDomainEntity(entityOrItem);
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
      const renderEngine = this.selectionRenderer || this.runtime?.selectionRenderer;
      renderEngine?.updateEntitiesStroke?.();
      renderEngine?.renderBezierHandles?.();
      this._getPaper()?.view?.update();
    }
  }

  resetDocument() {
    return this.entityRegistry.resetDocument();
  }

  executeVisibilityLock(action, { silentEmptyLog = false } = {}) {
    const normalizedAction = ['hide', 'show', 'lock', 'unlock'].includes(action) ? action : null;
    if (!normalizedAction) return false;

    const entry = CAD_CATALOG.commands[normalizedAction];
    const layerManager = this.layerManager || this.runtime?.layerManager || null;

    if (normalizedAction === 'show' || normalizedAction === 'unlock') {
      const flag = normalizedAction === 'show' ? 'isHidden' : 'isLocked';
      const cmdAction = normalizedAction === 'show' ? 'unhideAll' : 'unlockAll';
      const targets = (this.entities || []).filter((ent) => Boolean(ent?.data?.[flag]));

      if (!targets.length) {
        if (!silentEmptyLog && this.runtime?.consoleManager && entry) {
          const tag = normalizeCommandKey(entry.displayName || normalizedAction);
          this.runtime.consoleManager.logSystem(`[${tag}] ${entry.logs.empty}`, { grouped: false });
        }
        return false;
      }

      this.executeCommand(new EntityVisibilityLockCommand(this, targets, cmdAction, this.runtime));
      return true;
    }

    const isHide = normalizedAction === 'hide';
    const targets = (this.selectedEntities || []).filter((ent) => {
      if (!ent?.data) return false;
      if (isHide ? ent.data.isHidden : ent.data.isLocked) return false;
      return typeof layerManager?.isEntityInteractive === 'function'
        ? layerManager.isEntityInteractive(ent)
        : true;
    });

    if (targets.length > 0) {
      this.executeCommand(new EntityVisibilityLockCommand(this, targets, normalizedAction, this.runtime));
      return true;
    }

    if (typeof this.runtime?.setTool === 'function') {
      this.runtime.setTool(normalizedAction);
      return true;
    }

    return false;
  }

  executeGroup({ silentEmptyLog = false } = {}) {
    const entry = CAD_CATALOG.commands.group;
    const layerManager = this.layerManager || this.runtime?.layerManager || null;
    const targets = (this.selectedEntities || []).filter((ent) => {
      const item = BaseEntity.toPaperItem(ent);
      return typeof layerManager?.isEntityInteractive === 'function'
        ? layerManager.isEntityInteractive(item)
        : true;
    });

    if (targets.length < 2) {
      if (typeof this.runtime?.setTool === 'function') {
        this.runtime.setTool('group');
        return true;
      }
      if (!silentEmptyLog && this.runtime?.consoleManager && entry) {
        const tag = normalizeCommandKey(entry.displayName || 'group');
        this.runtime.consoleManager.logSystem(`[${tag}] ${entry.logs.empty}`, { grouped: false });
      }
      return false;
    }

    this.executeCommand(new GroupEntitiesCommand(this, targets));
    this.selectionManager.selectEntities(targets, false);
    if (this.runtime?.consoleManager && entry) {
      const tag = normalizeCommandKey(entry.displayName || 'group');
      this.runtime.consoleManager.logSystem(`[${tag}] ${entry.logs.done(targets.length)}`, { grouped: false });
    }
    if (this.runtime?.currentToolMode === 'group' && typeof this.runtime?.setTool === 'function') {
      this.runtime.setTool('select', { reason: 'completed' });
    }
    return true;
  }

  executeUngroup({ silentEmptyLog = false } = {}) {
    const entry = CAD_CATALOG.commands.ungroup;
    const layerManager = this.layerManager || this.runtime?.layerManager || null;
    const targets = (this.selectedEntities || []).filter((ent) => {
      const item = BaseEntity.toPaperItem(ent);
      const hasGroup = Boolean(item?.data?.groupId || ent?.data?.groupId);
      if (!hasGroup) return false;
      return typeof layerManager?.isEntityInteractive === 'function'
        ? layerManager.isEntityInteractive(item)
        : true;
    });

    if (targets.length === 0) {
      if (typeof this.runtime?.setTool === 'function') {
        this.runtime.setTool('ungroup');
        return true;
      }
      if (!silentEmptyLog && this.runtime?.consoleManager && entry) {
        const tag = normalizeCommandKey(entry.displayName || 'ungroup');
        this.runtime.consoleManager.logSystem(`[${tag}] ${entry.logs.empty}`, { grouped: false });
      }
      return false;
    }

    this.executeCommand(new UngroupEntitiesCommand(this, targets));
    this.selectionManager.selectEntities(targets, false);
    if (this.runtime?.consoleManager && entry) {
      const tag = normalizeCommandKey(entry.displayName || 'ungroup');
      this.runtime.consoleManager.logSystem(`[${tag}] ${entry.logs.done(targets.length)}`, { grouped: false });
    }
    if (this.runtime?.currentToolMode === 'ungroup' && typeof this.runtime?.setTool === 'function') {
      this.runtime.setTool('select', { reason: 'completed' });
    }
    return true;
  }
  
  createPointEntity(pt, options = {}) {
    return this.entityFactory.createPointEntity(pt, options);
  }

  createLineEntity(fromPt, toPt, isDynamic = true, baseWidth = 1) {
    return this.entityFactory.createLineEntity(fromPt, toPt, isDynamic, baseWidth);
  }

  createCircleEntity(centerPt, radius, isDynamic = true, baseWidth = 1, extraOptions = {}) {
    return this.entityFactory.createCircleEntity(centerPt, radius, isDynamic, baseWidth, extraOptions);
  }

  createEllipseEntity(centerPt, radiusX, radiusY, rotationAngle = 0, options = {}) {
    return this.entityFactory.createEllipseEntity(centerPt, radiusX, radiusY, rotationAngle, options);
  }

  createArcEntity(centerPt, radius, startAngle, endAngle, options = {}) {
    return this.entityFactory.createArcEntity(centerPt, radius, startAngle, endAngle, options);
  }

  createEllipticalArcEntity(centerPt, radiusX, radiusY, rotationAngle, startAngle, endAngle, options = {}) {
    return this.entityFactory.createEllipticalArcEntity(centerPt, radiusX, radiusY, rotationAngle, startAngle, endAngle, options);
  }

  createRectangleEntity(fromPt, toPt, options = {}) {
    return this.entityFactory.createRectangleEntity(fromPt, toPt, options);
  }

  createPathEntity(segments = [], options = {}) {
    return this.entityFactory.createPathEntity(segments, options);
  }

  registerEntity(entity) {
    const activeGroupId = this.activeGroupId;
    if (activeGroupId && entity) {
      const paperItem = BaseEntity.toPaperItem(entity);
      const existingGroupId = paperItem?.data?.groupId || entity.data?.groupId;
      if (!existingGroupId) {
        if (entity.data && typeof entity.data === 'object') {
          entity.data.groupId = activeGroupId;
        }
        if (paperItem) {
          if (!paperItem.data) paperItem.data = {};
          paperItem.data.groupId = activeGroupId;
        }
      }
    }
    return this.entityRegistry.registerEntity(entity);
  }

  removeEntity(entity, { dispose = true } = {}) {
    return this.entityRegistry.removeEntity(entity, { dispose });
  }

  restoreEntity(entity, layerId = null) {
    return this.entityRegistry.restoreEntity(entity, layerId);
  }
}