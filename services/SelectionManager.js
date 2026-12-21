/**
 * services/SelectionManager.js - Gestor del estado de selección de entidades, nodos y tiradores
 */
import { BaseEntity } from '../entities/BaseEntity.js';
import { CAD_CATALOG } from '../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { SubSelectionManager } from './selection/SubSelectionManager.js';
import { deleteSelectedElements } from './selection/SelectionDeleteHelper.js';

export class SelectionManager {
  constructor(cadService, cadRuntime = null) {
    this.service = cadService;
    this._runtime = cadRuntime;
    this._selectedEntities = [];
    this.editingEntities = [];
    this.activeGroupId = null;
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
    if (this.activeGroupId && this.getEntityGroupId(entityOrItem) !== this.activeGroupId) {
      return false;
    }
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

  getEntityGroupId(entityOrItem) {
    const target = this._resolveEntity(entityOrItem);
    const paperItem = this._resolvePaperItem(target);
    return paperItem?.data?.groupId || target?.data?.groupId || null;
  }

  getGroupName(groupId = this.activeGroupId) {
    if (!groupId || !Array.isArray(this.service?.entities)) return 'Grupo';
    for (let i = 0; i < this.service.entities.length; i++) {
      const candidate = this._resolveEntity(this.service.entities[i]);
      const cItem = this._resolvePaperItem(candidate);
      const cGroupId = cItem?.data?.groupId || candidate?.data?.groupId || null;
      if (cGroupId === groupId) {
        return cItem?.data?.groupName || candidate?.data?.groupName || 'Grupo';
      }
    }
    return 'Grupo';
  }

  _expandWithGroupMembers(entityOrItem) {
    const target = this._resolveEntity(entityOrItem);
    const groupId = this.getEntityGroupId(target);
    if (!groupId || groupId === this.activeGroupId || !Array.isArray(this.service?.entities)) {
      return target ? [target] : [];
    }
    return this.service.entities
      .map((ent) => this._resolveEntity(ent))
      .filter((candidate) => {
        const cItem = this._resolvePaperItem(candidate);
        if (!cItem || !cItem.parent) return false;
        const cGroupId = cItem.data?.groupId || candidate?.data?.groupId || null;
        return cGroupId === groupId && this._isEntityInteractive(candidate);
      });
  }

  _expandBatchWithGroupMembers(entities) {
    const list = Array.isArray(entities) ? entities : [];
    const groupIds = new Set();
    const resolved = [];

    for (let i = 0; i < list.length; i++) {
      const target = this._resolveEntity(list[i]);
      const paperItem = this._resolvePaperItem(target);
      if (!target || !paperItem) continue;
      resolved.push(target);
      const groupId = this.getEntityGroupId(target);
      if (groupId && groupId !== this.activeGroupId && this._isEntityInteractive(target)) {
        groupIds.add(groupId);
      }
    }

    if (groupIds.size === 0 || !Array.isArray(this.service?.entities)) {
      return resolved;
    }

    const resultSet = new Set(resolved);
    for (let i = 0; i < this.service.entities.length; i++) {
      const candidate = this._resolveEntity(this.service.entities[i]);
      const cItem = this._resolvePaperItem(candidate);
      if (!cItem || !cItem.parent) continue;
      const cGroupId = cItem.data?.groupId || candidate?.data?.groupId || null;
      if (cGroupId && groupIds.has(cGroupId) && this._isEntityInteractive(candidate)) {
        resultSet.add(candidate);
      }
    }
    return Array.from(resultSet);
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

    const targetsToSelect = this._expandWithGroupMembers(target);
    targetsToSelect.forEach((member) => {
      if (!this._selectedEntities.includes(member)) {
        if (typeof member.captureOriginalStyles === 'function') {
          member.captureOriginalStyles();
        }
        this._selectedEntities.push(member);
        const mItem = this._resolvePaperItem(member);
        if (mItem) mItem.selected = false;
      }
    });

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

    const expanded = this._expandBatchWithGroupMembers(list);
    for (let i = 0; i < expanded.length; i++) {
      const target = expanded[i];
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
      if (!this._isEntityInteractive(domain)) return false;
      if (this.activeGroupId && this.getEntityGroupId(domain) !== this.activeGroupId) return false;
      return true;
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

    const membersToRemove = new Set(
      this._expandWithGroupMembers(paperItem).map((m) => this._resolvePaperItem(m)).filter(Boolean)
    );
    membersToRemove.add(paperItem);

    this._selectedEntities = this._selectedEntities.filter(
      (ent) => !membersToRemove.has(this._resolvePaperItem(ent))
    );
    this._subSelection.purgeByPredicate((pItem) => !membersToRemove.has(pItem));

    this._refreshRender();
    this._notify();
  }

  deselectEntities(entities) {
    const list = Array.isArray(entities) ? entities : [];
    if (list.length === 0) return;

    this._invalidateViewportCache();
    const toRemove = new Set(
      this._expandBatchWithGroupMembers(list)
        .map((m) => this._resolvePaperItem(m))
        .filter(Boolean)
    );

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

  deleteSelectedElements(renderBezierFn) {
    return deleteSelectedElements(this, renderBezierFn);
  }

  enterEditMode(entities = null, { append = false } = {}) {
    const sourceList = entities
      ? (Array.isArray(entities) ? entities : [entities])
      : [...this._selectedEntities];

    const editableTargets = sourceList
      .map((ent) => this._resolveEntity(ent))
      .filter((target) => {
        if (!target || !this._isEntityInteractive(target)) return false;
        const groupId = this.getEntityGroupId(target);
        if (groupId && groupId !== this.activeGroupId) return false;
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

  enterGroupEditMode(groupIdOrEntity) {
    const groupId = typeof groupIdOrEntity === 'string'
      ? groupIdOrEntity
      : this.getEntityGroupId(groupIdOrEntity);
    if (!groupId || this.activeGroupId === groupId) return false;

    this.activeGroupId = groupId;
    this.editingEntities = [];
    this._selectedEntities = [];
    this._subSelection.clearAll({ clearExplicitCurves: true });
    this._getRuntime()?.rectCornerRadiusSession?.clear?.();

    this._refreshRender({ stroke: true, handles: true, updateView: true });
    this._notify();

    const groupName = this.getGroupName(groupId);
    this._getRuntime()?.consoleManager?.logSystem(
      `[GRUPO] Editando ${groupName} (Esc para salir).`,
      { grouped: false }
    );
    return true;
  }

  exitGroupEditMode({ selectGroup = true } = {}) {
    if (!this.activeGroupId) return false;

    if (this.editingEntities.length > 0) {
      this.exitEditMode();
    }

    const prevGroupId = this.activeGroupId;
    this.activeGroupId = null;
    this._subSelection.clearAll({ clearExplicitCurves: true });

    if (selectGroup && Array.isArray(this.service?.entities)) {
      const members = this.service.entities.filter(
        (ent) => this.getEntityGroupId(ent) === prevGroupId && this._isEntityInteractive(ent)
      );
      this._selectedEntities = members;
    } else {
      this._selectedEntities = [];
    }

    this._refreshRender({ stroke: true, handles: true, updateView: true });
    this._notify();
    this._getRuntime()?.consoleManager?.logSystem('[GRUPO] Modo edición de grupo finalizado.', { grouped: false });
    return true;
  }

  _clearSelectedEntitiesOnly(notify = true) {
    if (this._selectedEntities.length === 0) return;

    this._selectedEntities = [];
    this._refreshRender();
    if (notify) this._notify();
  }
}