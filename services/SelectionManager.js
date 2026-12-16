/**
 * services/SelectionManager.js - Gestor del estado de selección de entidades, nodos y tiradores
 */
import { DeleteCommand } from './commands/TransformCommands.js';
import { ReplaceEntityCommand } from './commands/EntityCommands.js';
import { BaseEntity } from '../entities/BaseEntity.js';
import { ArcEntity } from '../entities/ArcEntity.js';
import { CAD_CATALOG } from '../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { SubSelectionManager } from './selection/SubSelectionManager.js';

export class SelectionManager {
  constructor(cadService, cadRuntime = null) {
    this.service = cadService;
    this._runtime = cadRuntime;
    this._selectedEntities = [];
    this.editingEntities = [];
    this._listeners = new Set();
    this._subSelection = new SubSelectionManager({
      resolveEntity: (item) => this._resolveEntity(item),
      resolvePaperItem: (item) => this._resolvePaperItem(item),
      isEntityInteractive: (item) => this._isEntityInteractive(item),
      isParametricPath: (item) => this._isParametricPath(item)
    });
  }

  get selectedSegments() {
    return this._subSelection.selectedSegments;
  }

  set selectedSegments(val) {
    this._subSelection.selectedSegments = Array.isArray(val) ? val : [];
  }

  get selectedHandles() {
    return this._subSelection.selectedHandles;
  }

  set selectedHandles(val) {
    this._subSelection.selectedHandles = Array.isArray(val) ? val : [];
  }

  get selectedCurves() {
    return this._subSelection.selectedCurves;
  }

  set selectedCurves(val) {
    this._subSelection.selectedCurves = Array.isArray(val) ? val : [];
  }

  get selectedParametricGrips() {
    return this._subSelection.selectedParametricGrips;
  }

  set selectedParametricGrips(val) {
    this._subSelection.selectedParametricGrips = Array.isArray(val) ? val : [];
  }

  _invalidateViewportCache() {
    const viewportManager = this._getRuntime()?.viewportManager;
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

  _getRuntime() {
    return this._runtime || this.service?.runtime || null;
  }

  _getLayerManager() {
    return this._getRuntime()?.layerManager || null;
  }

  _getRenderEngine() {
    return this.service?.selectionRenderer || this._getRuntime()?.selectionRenderer || null;
  }

  _getPaper() {
    return this.service?.paper || this._getRuntime()?.paper || this.service?.runtime?.paper || null;
  }

  _resolveDomain(entityOrItem) {
    return BaseEntity.fromItem(entityOrItem);
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _resolveEntity(entityOrItem) {
    if (!entityOrItem) return null;
    const domain = this._resolveDomain(entityOrItem);
    if (domain) return domain;
    return this._resolvePaperItem(entityOrItem);
  }

  _isEntityInteractive(entityOrItem) {
    const paperItem = this._resolvePaperItem(entityOrItem);
    const layerManager = this._getLayerManager();
    if (layerManager && typeof layerManager.isEntityInteractive === 'function' && paperItem) {
      return Boolean(layerManager.isEntityInteractive(paperItem));
    }
    const domain = this._resolveEntity(entityOrItem);
    if (typeof domain?.isInteractive === 'boolean') return domain.isInteractive;
    return false;
  }

  _isParametricPath(paperItem) {
    if (!paperItem) return false;
    const domain = this._resolveDomain(paperItem);
    return Boolean(domain?.hasParametricGrips?.() || paperItem.data?.controller);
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
    const interactive = this._isEntityInteractive(target);
    if (!target || !paperItem) return;
    this._invalidateViewportCache();

    if (!interactive) return;

    if (!addToSelection) {
      this._selectedEntities = [];
      this._subSelection.clearAll({ clearExplicitCurves: false });
      this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    }

    if (!this._selectedEntities.includes(target)) {
      if (typeof target.captureOriginalStyles === 'function') {
        target.captureOriginalStyles();
      }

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
      this._subSelection.clearAll({ clearExplicitCurves: false });
    }

    const selectedSet = new Set(this._selectedEntities);
    let changed = !addToSelection;

    for (let i = 0; i < list.length; i++) {
      const target = this._resolveEntity(list[i]);
      const paperItem = this._resolvePaperItem(target);
      if (!target || !paperItem || selectedSet.has(target) || !this._isEntityInteractive(target)) continue;

      if (typeof target.captureOriginalStyles === 'function') {
        target.captureOriginalStyles();
      }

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
      if (!domain || !paperItem || !paperItem.parent) return false;
      return this._isEntityInteractive(domain);
    });

    this.editingEntities = [];
    this._subSelection.clearAll({ clearExplicitCurves: false });
    this._selectedEntities = [...selectable];

    this._refreshRender({ stroke: true, handles: true, updateView: true });
    this._notify();
    return this._selectedEntities;
  }

  deselectAllEntities() {
    this._selectedEntities = [];
    this._subSelection.clearAll({ clearExplicitCurves: true });
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();

    this._refreshRender();
    this._notify();
  }

  selectHandle(segment, type, addToSelection = false) {
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
    }
    if (!this._subSelection.selectHandle(segment, type, addToSelection)) {
      return;
    }
    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  selectHandles(handles, addToSelection = false) {
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
    }
    if (this._subSelection.selectHandles(handles, addToSelection)) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectHandle(segment, type) {
    this._subSelection.deselectHandle(segment, type);
    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  deselectAllHandles() {
    this._subSelection.deselectAllHandles();
  }

  isSelectedHandle(segment, type) {
    return this._subSelection.isSelectedHandle(segment, type);
  }

  deselectEntity(entity) {
    const paperItem = this._resolvePaperItem(entity);
    if (!paperItem) return;
    this._invalidateViewportCache();

    const index = this._selectedEntities.findIndex((ent) => this._resolvePaperItem(ent) === paperItem);
    if (index !== -1) {
      this._selectedEntities.splice(index, 1);
    }

    this._subSelection.purgeByPredicate((pItem) => pItem !== paperItem);

    this._refreshRender();
    this._notify();
  }

  deselectEntities(entities) {
    const list = Array.isArray(entities) ? entities : [];
    if (list.length === 0) return;

    this._invalidateViewportCache();
    const toRemove = new Set(list.map((ent) => this._resolvePaperItem(ent)).filter(Boolean));

    const prevTotal = this._selectedEntities.length + this._subSelection.totalCount;
    this._selectedEntities = this._selectedEntities.filter((ent) => !toRemove.has(this._resolvePaperItem(ent)));
    this._subSelection.purgeByPredicate((pItem) => !toRemove.has(pItem));

    const nextTotal = this._selectedEntities.length + this._subSelection.totalCount;
    if (nextTotal !== prevTotal) {
      this._refreshRender();
      this._notify();
    }
  }

  deselectAllEditingEntities() {
    this.editingEntities = [];
    this._subSelection.deselectAllParametricGrips();
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    this.deselectAllEntities();
  }

  selectSegment(segment, addToSelection = false) {
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
    }
    if (!this._subSelection.selectSegment(segment, addToSelection)) {
      return;
    }
    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  selectSegments(segments, addToSelection = false) {
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
    }
    if (this._subSelection.selectSegments(segments, addToSelection)) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectSegment(segment) {
    if (this._subSelection.deselectSegment(segment)) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectAllSegments() {
    this._subSelection.deselectAllSegments();
  }

  isSelectedCurve(curve) {
    return this._subSelection.isSelectedCurve(curve);
  }

  selectCurve(curve, addToSelection = false) {
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
    }
    if (!this._subSelection.selectCurve(curve, addToSelection)) {
      return;
    }
    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  deselectCurve(curve) {
    if (this._subSelection.deselectCurve(curve)) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectAllCurves() {
    this._subSelection.deselectAllCurves();
  }

  isSelectedParametricGrip(entity, gripId) {
    return this._subSelection.isSelectedParametricGrip(entity, gripId);
  }

  selectParametricGrip(entity, gripId, addToSelection = false) {
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();
    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
    }
    if (!this._subSelection.selectParametricGrip(entity, gripId, addToSelection)) {
      return;
    }
    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  selectParametricGrips(entries, addToSelection = false) {
    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
    }
    if (this._subSelection.selectParametricGrips(entries, addToSelection)) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectParametricGrip(entity, gripId) {
    if (this._subSelection.deselectParametricGrip(entity, gripId)) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectAllParametricGrips() {
    if (this._subSelection.deselectAllParametricGrips()) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  _purgeByPredicate(keepEntityFn) {
    const prevTotal = this._selectedEntities.length + this.editingEntities.length + this._subSelection.totalCount;

    this._selectedEntities = this._selectedEntities.filter((ent) => keepEntityFn(this._resolvePaperItem(ent)));
    this.editingEntities = this.editingEntities.filter((ent) => keepEntityFn(this._resolvePaperItem(ent)));
    this._subSelection.purgeByPredicate(keepEntityFn);

    const nextTotal = this._selectedEntities.length + this.editingEntities.length + this._subSelection.totalCount;

    if (prevTotal !== nextTotal) {
      this._refreshRender();
      this._notify();
    }
  }

  purgeLayerSelection(layerId) {
    const idStr = String(layerId);
    this._purgeByPredicate((ent) => {
      if (!ent) return false;
      const domain = this._resolveDomain(ent);
      const entLayerId = domain ? domain.layerId : String(ent.data?.layerId || DEFAULT_LAYER_ID);
      return entLayerId !== idStr;
    });
  }

  purgeEntitiesSelection(entities) {
    const list = Array.isArray(entities) ? entities : [];
    if (list.length === 0) return;
    const blockedSet = new Set(list.map((ent) => this._resolvePaperItem(ent)).filter(Boolean));
    this._purgeByPredicate((ent) => Boolean(ent && !blockedSet.has(ent)));
  }

  _buildArcFromCircleDeletedGrips(circleEntity, deletedGripIds, paperInst) {
    const CARDINAL_OFFSETS = { e: 0, s: 90, w: 180, n: 270 };
    const validDeleted = Array.from(deletedGripIds).filter((id) => id in CARDINAL_OFFSETS);
    if (validDeleted.length !== 1) return { action: 'none' };

    const rot = Number.isFinite(circleEntity.rotationAngle) ? circleEntity.rotationAngle : 0;
    const deletedDeg = rot + CARDINAL_OFFSETS[validDeleted[0]];
    const startAngle = deletedDeg + 90;
    const endAngle = deletedDeg + 270;

    const oldPaper = circleEntity.paperItem;
    const arcEntity = ArcEntity.create(circleEntity.center, circleEntity.radius, startAngle, endAngle, {
      paper: paperInst,
      anticlockwise: false,
      isDynamic: oldPaper?.data?.isDynamicStroke !== false,
      baseWidth: oldPaper?.data?.baseStrokeWidth ?? 1,
      layerId: oldPaper?.data?.layerId
    });
    if (!arcEntity) return { action: 'delete' };

    const newPaper = arcEntity.paperItem;
    if (oldPaper?.data && newPaper?.data) {
      newPaper.data.origStrokeColor = oldPaper.data.origStrokeColor;
      newPaper.data.origFillColor = oldPaper.data.origFillColor;
      newPaper.data.colorByLayer = oldPaper.data.colorByLayer;
      newPaper.data.widthByLayer = oldPaper.data.widthByLayer;
      newPaper.data.opacityByLayer = oldPaper.data.opacityByLayer;
      newPaper.data.origOpacity = oldPaper.data.origOpacity;
    }
    const runtime = this._getRuntime();
    arcEntity.name = runtime?.generateNextEntityName?.('Arco') || 'Arco';

    return { action: 'replace', arcEntity };
  }

  deleteSelectedElements(renderBezierFn) {
    const selectedEntityPapers = new Set(
      (this.selectedEntities || []).map((ent) => this._resolvePaperItem(ent)).filter(Boolean)
    );
    const extraWholeCirclesToDelete = [];

    // 0. Borrado de grips en circunferencias en modo edición:
    //    - 1 solo grip cardinal -> elimina los 2 segmentos adyacentes y convierte en Arco (mantiene modo edición)
    //    - Grip 'center' o >= 2 grips o entidad completa seleccionada -> borra la circunferencia completa
    if (this.selectedParametricGrips.length > 0) {
      const paperInst = this._getPaper();
      const editingPaperSet = new Set(
        (this.editingEntities || []).map((e) => this._resolvePaperItem(e)).filter(Boolean)
      );
      const gripsByCircle = new Map();
      const remainingGrips = [];

      this.selectedParametricGrips.forEach((entry) => {
        const domain = this._resolveEntity(entry?.entity);
        const paperItem = this._resolvePaperItem(domain);
        const isEditableCircle = Boolean(
          domain?.type === 'circle' &&
          paperItem &&
          editingPaperSet.has(paperItem)
        );
        if (isEditableCircle) {
          if (!gripsByCircle.has(paperItem)) {
            gripsByCircle.set(paperItem, { circleEntity: domain, gripIds: new Set() });
          }
          if (entry?.gripId) gripsByCircle.get(paperItem).gripIds.add(entry.gripId);
        } else {
          remainingGrips.push(entry);
        }
      });

      if (gripsByCircle.size > 0 && paperInst) {
        let convertedAny = false;

        gripsByCircle.forEach(({ circleEntity, gripIds }, paperItem) => {
          const isWholeSelected =
            selectedEntityPapers.has(paperItem) ||
            gripIds.has('center') ||
            gripIds.size >= 2;

          if (isWholeSelected) {
            if (!selectedEntityPapers.has(paperItem)) {
              extraWholeCirclesToDelete.push(circleEntity);
              selectedEntityPapers.add(paperItem);
            }
            return;
          }

          const outcome = this._buildArcFromCircleDeletedGrips(circleEntity, gripIds, paperInst);
          if (outcome.action === 'replace' && outcome.arcEntity) {
            this.service.executeCommand(
              new ReplaceEntityCommand(this.service, circleEntity, outcome.arcEntity, {
                preserveEditing: true,
                preserveSelection: false
              })
            );
            convertedAny = true;
          }
        });

        this.selectedParametricGrips = remainingGrips;

        if (convertedAny && this.selectedSegments.length === 0 && this.selectedEntities.length === 0 && extraWholeCirclesToDelete.length === 0) {
          this._refreshRender({ stroke: true, handles: true, updateView: true });
          this._notify();
          if (renderBezierFn) renderBezierFn();
          return;
        }
      }
    }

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
    const entitiesToDelete = [
      ...this.selectedEntities.map((ent) => this._resolveEntity(ent)).filter(Boolean),
      ...extraWholeCirclesToDelete
    ];
    if (entitiesToDelete.length > 0) {
      this.service.executeCommand(new DeleteCommand(this.service, {
        type: 'entities',
        entities: entitiesToDelete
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
      .filter((target) => {
        if (!target || !this._isEntityInteractive(target)) return false;
        return typeof target.isEditable === 'function' ? target.isEditable() : true;
      });

    if (editableTargets.length === 0) return [];

    const wasEditing = this.editingEntities.length > 0;

    if (!append) {
      this.editingEntities = [];
      this._subSelection.clearAll({ clearExplicitCurves: true });
    }

    const newlyAdded = [];
    editableTargets.forEach((target) => {
      const paperItem = this._resolvePaperItem(target);
      if (paperItem?.data && this.service) paperItem.data.service = this.service;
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

    const cm = this._getRuntime()?.consoleManager;
    if (cm && newlyAdded.length > 0) {
      const summary = newlyAdded
        .map((target) => (
          typeof target.getEditModeSummary === 'function'
            ? target.getEditModeSummary()
            : (target.data?.name || target.name || 'Entidad')
        ))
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
    this._subSelection.clearAll({ clearExplicitCurves: true });
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();

    const runtime = this._getRuntime();
    if (runtime) {
      runtime.hoveredHandle = null;
      runtime.hoveredCurve = null;
    }

    this._refreshRender({ updateView: true });
    this._notify();

    const suffix = exitedNames.length === 1
      ? ` (${exitedNames[0]})`
      : ` (${exitedNames.length} entidades)`;
    runtime?.consoleManager?.logSystem(CAD_CATALOG.system.editModeEnded({ suffix }), { grouped: false });

    return true;
  }

  _clearSelectedEntitiesOnly(notify = true) {
    if (this._selectedEntities.length === 0) return;

    this._selectedEntities = [];
    this._refreshRender();
    if (notify) this._notify();
  }
}