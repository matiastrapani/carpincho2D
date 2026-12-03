/**
 * services/SelectionManager.js - Gestor del estado de selección de entidades, nodos y tiradores
 */
import { DeleteCommand } from './commands/cadCommands.js';
import { CAD_CATALOG } from '../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { BaseEntity } from '../entities/BaseEntity.js';

export class SelectionManager {
  constructor(cadService, cadUtils = null) {
    this.service = cadService;
    this._utils = cadUtils;
    this._selectedEntities = [];
    this.selectedSegments = [];
    this.editingEntities = [];
    this.selectedHandles = [];
    this._listeners = new Set();
  }

  _invalidateViewportCache() {
    const viewportManager = this._getUtils()?.viewportManager;
    if (viewportManager) {
      viewportManager.previousViewState = null;
    }
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  get selectedEntities() {
    return this._selectedEntities;
  }

  set selectedEntities(val) {
    const list = Array.isArray(val) ? val : [];
    this._selectedEntities = list
      .map((ent) => this._resolveEntity(ent))
      .filter(Boolean);
    this._refreshRender();
    this._notify();
  }

  _getUtils() {
    return this._utils || this.service?.utils || null;
  }

  _getLayerManager() {
    return this._getUtils()?.layerManager || null;
  }

  _getRenderEngine() {
    return this.service?.selectionRenderEngine || this._getUtils()?.selectionRenderEngine || null;
  }

  _getPaper() {
    return this._getUtils()?.paper || this.service?.utils?.paper || null;
  }

  _resolveDomain(entityOrItem) {
    return BaseEntity.from(entityOrItem);
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.unwrap(entityOrItem);
  }

  _resolveEntity(entityOrItem) {
    if (!entityOrItem) return null;
    const domain = this._resolveDomain(entityOrItem);
    if (domain) return domain;
    return this.service?.entityFactory?.wrapPaperItem?.(entityOrItem) || null;
  }

  _isLayerEditable(entity) {
    const domain = this._resolveEntity(entity);
    if (domain) {
      return domain.isInteractive;
    }
    return false;
  }

  _refreshRender({ stroke = true, handles = true, updateView = false } = {}) {
    const renderEngine = this._getRenderEngine();
    if (renderEngine) {
      if (stroke && typeof renderEngine.updateEntitiesStroke === 'function') {
        renderEngine.updateEntitiesStroke();
      }
      if (handles && typeof renderEngine.renderBezierHandles === 'function') {
        renderEngine.renderBezierHandles();
      }
    }
    if (updateView) {
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
    }
  }

  _notify() {
    this._listeners.forEach((fn) => fn(this._selectedEntities));
  }

  selectEntity(entity, addToSelection = false) {
    const target = this._resolveEntity(entity);
    const paperItem = this._resolvePaperItem(target);
    if (!target || !paperItem) return;
    this._invalidateViewportCache();

    if (!target.isInteractive) return;

    if (!addToSelection) {
      this._selectedEntities = [];
      this.selectedSegments = [];
      this.deselectAllHandles();
    }

    if (!this._selectedEntities.includes(target)) {
      target.captureOriginalStyles();

      this._selectedEntities.push(target);
      paperItem.selected = false;
    }

    this._refreshRender();
    this._notify();
  }

  selectEntities(entities, addToSelection = false) {
    const list = Array.isArray(entities) ? entities : [];
    this._invalidateViewportCache();

    if (!addToSelection) {
      this._selectedEntities = [];
      this.selectedSegments = [];
      this.deselectAllHandles();
    }

    const selectedSet = new Set(this._selectedEntities);
    let changed = !addToSelection;

    for (let i = 0; i < list.length; i++) {
      const target = this._resolveEntity(list[i]);
      const paperItem = this._resolvePaperItem(target);
      if (!target || !paperItem || selectedSet.has(target) || !target.isInteractive) continue;

      target.captureOriginalStyles();

      this._selectedEntities.push(target);
      selectedSet.add(target);
      paperItem.selected = false;
      changed = true;
    }

    if (changed) {
      this._refreshRender();
      this._notify();
    }
  }

  selectAll() {
    const entities = this.service?.entities;
    if (!Array.isArray(entities)) return [];

    this._invalidateViewportCache();

    const selectable = entities.filter((ent) => {
      const domain = this._resolveEntity(ent);
      const paperItem = this._resolvePaperItem(domain);
      if (!domain || !paperItem || !paperItem.visible) return false;
      return domain.isInteractive;
    });

    this.editingEntities = [];
    this.selectedSegments = [];
    this.selectedHandles = [];
    this._selectedEntities = [...selectable];

    this._refreshRender({ stroke: true, handles: true, updateView: true });
    this._notify();
    return this._selectedEntities;
  }

  deselectAllEntities() {
    this._selectedEntities = [];
    this.selectedSegments = [];
    this.deselectAllHandles();

    this._refreshRender();
    this._notify();
  }

  selectHandle(segment, type, addToSelection = false) {
    if (!segment || !segment.path || !type) return;
    if (!this._isLayerEditable(segment.path)) return;

    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
      this.deselectAllHandles();
    }

    const exists = this.selectedHandles.some((h) => h.segment === segment && h.type === type);
    if (!exists) {
      this.selectedHandles.push({ segment, type });
    }

    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  selectHandles(handles, addToSelection = false) {
    const list = Array.isArray(handles) ? handles : [];

    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
      this.deselectAllHandles();
    }

    let changed = !addToSelection;

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const segment = item?.segment;
      const type = item?.type;
      if (!segment || !segment.path || !type) continue;
      if (!this._isLayerEditable(segment.path)) continue;

      const exists = this.selectedHandles.some((h) => h.segment === segment && h.type === type);
      if (exists) continue;

      this.selectedHandles.push({ segment, type });
      changed = true;
    }

    if (changed) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectHandle(segment, type) {
    this.selectedHandles = this.selectedHandles.filter((h) => !(h.segment === segment && h.type === type));
    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  deselectAllHandles() {
    this.selectedHandles = [];
  }

  isSelectedHandle(segment, type) {
    return this.selectedHandles.some(h => h.segment === segment && h.type === type);
  }

  deselectEntity(entity) {
    const paperItem = this._resolvePaperItem(entity);
    if (!paperItem) return;
    this._invalidateViewportCache();

    const index = this._selectedEntities.findIndex((ent) => this._resolvePaperItem(ent) === paperItem);
    if (index !== -1) {
      this._selectedEntities.splice(index, 1);
    }

    this.selectedSegments = this.selectedSegments.filter((seg) => seg?.path !== paperItem);
    this.selectedHandles = this.selectedHandles.filter((h) => h?.segment?.path !== paperItem);

    this._refreshRender();
    this._notify();
  }

  deselectEntities(entities) {
    const list = Array.isArray(entities) ? entities : [];
    if (list.length === 0) return;

    this._invalidateViewportCache();
    const toRemove = new Set(list.map((ent) => this._resolvePaperItem(ent)).filter(Boolean));

    const prevTotal = this._selectedEntities.length + this.selectedSegments.length + this.selectedHandles.length;
    this._selectedEntities = this._selectedEntities.filter((ent) => !toRemove.has(this._resolvePaperItem(ent)));
    this.selectedSegments = this.selectedSegments.filter((seg) => !seg?.path || !toRemove.has(seg.path));
    this.selectedHandles = this.selectedHandles.filter((h) => !h?.segment?.path || !toRemove.has(h.segment.path));

    const nextTotal = this._selectedEntities.length + this.selectedSegments.length + this.selectedHandles.length;
    if (nextTotal !== prevTotal) {
      this._refreshRender();
      this._notify();
    }
  }

  deselectAllEditingEntities() {
    this.editingEntities = [];
    this.deselectAllEntities();
  }

  selectSegment(segment, addToSelection = false) {
    if (!segment || !segment.path) return;
    if (!this._isLayerEditable(segment.path)) return;

    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
      this.selectedSegments = [];
    }

    if (!this.selectedSegments.includes(segment)) {
      this.selectedSegments.push(segment);
    }

    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  selectSegments(segments, addToSelection = false) {
    const list = Array.isArray(segments) ? segments : [];

    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
      this.selectedSegments = [];
    }

    const selectedSet = new Set(this.selectedSegments);
    let changed = !addToSelection;

    for (let i = 0; i < list.length; i++) {
      const segment = list[i];
      if (!segment || !segment.path || selectedSet.has(segment)) continue;
      if (!this._isLayerEditable(segment.path)) continue;

      this.selectedSegments.push(segment);
      selectedSet.add(segment);
      changed = true;
    }

    if (changed) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectSegment(segment) {
    const index = this.selectedSegments.indexOf(segment);
    if (index !== -1) {
      this.selectedSegments.splice(index, 1);
    }

    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  deselectAllSegments() {
    this.selectedSegments = [];
  }

 _purgeByPredicate(keepEntityFn) {
    const prevTotal = this._selectedEntities.length + this.editingEntities.length +
      this.selectedSegments.length + this.selectedHandles.length;

    this._selectedEntities = this._selectedEntities.filter((ent) => keepEntityFn(this._resolvePaperItem(ent)));
    this.editingEntities = this.editingEntities.filter((ent) => keepEntityFn(this._resolvePaperItem(ent)));
    this.selectedSegments = this.selectedSegments.filter((seg) => seg?.path && keepEntityFn(seg.path));
    this.selectedHandles = this.selectedHandles.filter((h) => h?.segment?.path && keepEntityFn(h.segment.path));

    const nextTotal = this._selectedEntities.length + this.editingEntities.length +
      this.selectedSegments.length + this.selectedHandles.length;

    if (prevTotal !== nextTotal) {
      this._refreshRender();
      this._notify();
    }
  }

  purgeLayerSelection(layerId) {
    const idStr = String(layerId);
    this._purgeByPredicate((ent) => Boolean(ent && String(ent.data?.layerId || DEFAULT_LAYER_ID) !== idStr));
  }

  purgeEntitiesSelection(entities) {
    const list = Array.isArray(entities) ? entities : [];
    if (list.length === 0) return;
    const blockedSet = new Set(list.map((ent) => this._resolvePaperItem(ent)).filter(Boolean));
    this._purgeByPredicate((ent) => Boolean(ent && !blockedSet.has(ent)));
  }

  deleteSelectedElements(renderBezierFn) {
    // A. Borrado de PUNTOS DE CONTROL (Vértices/Anclas seleccionados)
    if (this.selectedSegments.length > 0) {
      const pathSegmentMap = new Map();

      this.selectedSegments.forEach((seg) => {
        if (seg && seg.path) {
          if (!pathSegmentMap.has(seg.path)) {
            pathSegmentMap.set(seg.path, []);
          }
          pathSegmentMap.get(seg.path).push(seg);
        }
      });

      const pathsAffected = Array.from(pathSegmentMap.entries()).map(([path, segs]) => ({
        path,
        indicesToDelete: segs
          .map((s) => s.index)
          .filter((idx) => idx !== undefined && idx !== -1)
          .sort((a, b) => b - a),
        originalSegmentsState: path.segments.map((s) => ({
          point: s.point.clone(),
          handleIn: s.handleIn.clone(),
          handleOut: s.handleOut.clone()
        }))
      }));

      this.service.executeCommand(new DeleteCommand(this.service, {
        type: 'segments',
        pathsAffected
      }));
      if (renderBezierFn) renderBezierFn();
      return;
    }

    // B. Borrado de ENTIDAD COMPLETA
    if (this.selectedEntities.length > 0) {
      this.service.executeCommand(new DeleteCommand(this.service, {
        type: 'entities',
        entities: this.selectedEntities.map((ent) => this._resolveEntity(ent)).filter(Boolean)
      }));
      if (renderBezierFn) renderBezierFn();
    }
  }

  enterEditMode(entities = null, { append = false } = {}) {
    const sourceList = entities
      ? (Array.isArray(entities) ? entities : [entities])
      : [...this._selectedEntities];

    const editableTargets = sourceList
      .map((ent) => this._resolveEntity(ent))
      .filter((target) => Boolean(target && target.isEditable()));

    if (editableTargets.length === 0) return [];

    const wasEditing = this.editingEntities.length > 0;

    if (!append) {
      this.editingEntities = [];
      this.deselectAllSegments();
      this.deselectAllHandles();
    }

    const newlyAdded = [];
    editableTargets.forEach((target) => {
      const paperItem = this._resolvePaperItem(target);
      const alreadyEditing = this.editingEntities.some((e) => this._resolvePaperItem(e) === paperItem);
      if (!alreadyEditing) {
        this.editingEntities.push(target);
        newlyAdded.push(target);
      }
    });

    const editablePaperSet = new Set(editableTargets.map((t) => this._resolvePaperItem(t)));
    this._selectedEntities = this._selectedEntities.filter((ent) => !editablePaperSet.has(this._resolvePaperItem(ent)));

    this._refreshRender({ updateView: true });
    this._notify();

    const cm = this._getUtils()?.consoleManager;
    if (cm && newlyAdded.length > 0) {
      const summary = newlyAdded
        .map((target) => target.getEditModeSummary())
        .join(', ');
      const msg = CAD_CATALOG.system.editModeStarted({
        summary,
        append: Boolean(append && wasEditing)
      });
      cm.logSystem(msg, { grouped: false });
    }

    return editableTargets;
  }

  exitEditMode() {
    if (this.editingEntities.length === 0) return false;

    const exitedNames = this.editingEntities.map((ent) => ent.name || 'Entidad');

    this.editingEntities = [];
    this.deselectAllSegments();
    this.deselectAllHandles();

    const utils = this._getUtils();
    if (utils) {
      utils.hoveredHandle = null;
      utils.hoveredCurve = null;
    }

    this._refreshRender({ updateView: true });
    this._notify();

    const suffix = exitedNames.length === 1
      ? ` (${exitedNames[0]})`
      : ` (${exitedNames.length} entidades)`;
    utils?.consoleManager?.logSystem(CAD_CATALOG.system.editModeEnded({ suffix }), { grouped: false });

    return true;
  }

  _clearSelectedEntitiesOnly(notify = true) {
    if (this._selectedEntities.length === 0) return;

    this._selectedEntities = [];
    this._refreshRender();
    if (notify) this._notify();
  }
}