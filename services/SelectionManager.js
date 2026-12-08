/**
 * services/SelectionManager.js - Gestor del estado de selección de entidades, nodos y tiradores
 */
import { DeleteCommand } from './commands/TransformCommands.js';
import { CAD_CATALOG } from '../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';

export class SelectionManager {
  constructor(cadService, cadRuntime = null) {
    this.service = cadService;
    this._runtime = cadRuntime;
    this._selectedEntities = [];
    this.selectedSegments = [];
    this.editingEntities = [];
    this.selectedHandles = [];
    this.selectedCurves = [];
    this._explicitlyDeselectedCurves = new Set();
    this._listeners = new Set();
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
    if (!entityOrItem) return null;
    if (entityOrItem.paperItem) return entityOrItem;
    if (entityOrItem.data?.entity) return entityOrItem.data.entity;
    return null;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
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
      this.selectedSegments = [];
      this.deselectAllCurves();
      this.deselectAllHandles();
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
      this.selectedSegments = [];
      this.deselectAllCurves();
      this.deselectAllHandles();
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
    this.selectedSegments = [];
    this.deselectAllCurves();
    this.selectedHandles = [];
    this._selectedEntities = [...selectable];

    this._refreshRender({ stroke: true, handles: true, updateView: true });
    this._notify();
    return this._selectedEntities;
  }

  deselectAllEntities() {
    this._selectedEntities = [];
    this.selectedSegments = [];
    this._explicitlyDeselectedCurves.clear();
    this.deselectAllCurves();
    this.deselectAllHandles();

    this._refreshRender();
    this._notify();
  }

  selectHandle(segment, type, addToSelection = false) {
    if (!segment || !segment.path || !type) return;
    if (!this._isEntityInteractive(segment.path)) return;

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
      if (!this._isEntityInteractive(segment.path)) continue;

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
    this.selectedCurves = this.selectedCurves.filter((curve) => {
      const path = curve?.segment1?.path || curve?.segment2?.path;
      return Boolean(path && path !== paperItem);
    });

    this._refreshRender();
    this._notify();
  }

  deselectEntities(entities) {
    const list = Array.isArray(entities) ? entities : [];
    if (list.length === 0) return;

    this._invalidateViewportCache();
    const toRemove = new Set(list.map((ent) => this._resolvePaperItem(ent)).filter(Boolean));

    const prevTotal = this._selectedEntities.length + this.selectedSegments.length + this.selectedHandles.length + this.selectedCurves.length;
    this._selectedEntities = this._selectedEntities.filter((ent) => !toRemove.has(this._resolvePaperItem(ent)));
    this.selectedSegments = this.selectedSegments.filter((seg) => !seg?.path || !toRemove.has(seg.path));
    this.selectedHandles = this.selectedHandles.filter((h) => !h?.segment?.path || !toRemove.has(h.segment.path));
    this.selectedCurves = this.selectedCurves.filter((curve) => {
      const path = curve?.segment1?.path || curve?.segment2?.path;
      return Boolean(path && !toRemove.has(path));
    });

    const nextTotal = this._selectedEntities.length + this.selectedSegments.length + this.selectedHandles.length + this.selectedCurves.length;
    if (nextTotal !== prevTotal) {
      this._refreshRender();
      this._notify();
    }
  }

  deselectAllEditingEntities() {
    this.editingEntities = [];
    this.deselectAllEntities();
  }

  _getCurveSignature(curve) {
    if (!curve) return null;
    const s1 = curve.segment1;
    const s2 = curve.segment2;
    const path = s1?.path || s2?.path || curve.path || null;
    if (!path) return null;
    const i1 = typeof s1?.index === 'number' && s1.index >= 0 ? s1.index : -1;
    const i2 = typeof s2?.index === 'number' && s2.index >= 0 ? s2.index : -1;
    if (i1 !== -1 && i2 !== -1) {
      const [a, b] = i1 < i2 ? [i1, i2] : [i2, i1];
      return `${path.id ?? 'p'}:${a}-${b}`;
    }
    return null;
  }

  _clearExplicitDeselectionForSegment(segment) {
    if (!segment || this._explicitlyDeselectedCurves.size === 0) return;
    for (const curve of Array.from(this._explicitlyDeselectedCurves)) {
      if (curve && (curve.segment1 === segment || curve.segment2 === segment)) {
        this._explicitlyDeselectedCurves.delete(curve);
      }
    }
  }

  _syncCurvesForSelectedSegments(path) {
    if (!path || !Array.isArray(path.curves)) return;
    path.curves.forEach((curve) => {
      const s1 = curve?.segment1;
      const s2 = curve?.segment2;
      if (!s1 || !s2) return;
      if (this.selectedSegments.includes(s1) && this.selectedSegments.includes(s2)) {
        const explicitlyDeselected = this._explicitlyDeselectedCurves.has(curve);
        if (!explicitlyDeselected && !this.selectedCurves.includes(curve)) {
          this.selectedCurves.push(curve);
        }
      } else if (this.selectedCurves.includes(curve)) {
        const idx = this.selectedCurves.indexOf(curve);
        if (idx !== -1) this.selectedCurves.splice(idx, 1);
      }
    });
  }

  selectSegment(segment, addToSelection = false) {
    if (!segment || !segment.path) return;
    if (!this._isEntityInteractive(segment.path)) return;

    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
      this.selectedSegments = [];
      this.deselectAllCurves();
    }

    if (!this.selectedSegments.includes(segment)) {
      this.selectedSegments.push(segment);
    }

    this._clearExplicitDeselectionForSegment(segment);
    this._syncCurvesForSelectedSegments(segment.path);

    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  selectSegments(segments, addToSelection = false) {
    const list = Array.isArray(segments) ? segments : [];

    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
      this.selectedSegments = [];
      this.deselectAllCurves();
    }

    const selectedSet = new Set(this.selectedSegments);
    const affectedPaths = new Set();
    let changed = !addToSelection;

    for (let i = 0; i < list.length; i++) {
      const segment = list[i];
      if (!segment || !segment.path || selectedSet.has(segment)) continue;
      if (!this._isEntityInteractive(segment.path)) continue;

      this.selectedSegments.push(segment);
      selectedSet.add(segment);
      affectedPaths.add(segment.path);
      this._clearExplicitDeselectionForSegment(segment);
      changed = true;
    }
    
    affectedPaths.forEach((path) => this._syncCurvesForSelectedSegments(path));
    
    if (changed) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectSegment(segment) {
    let changed = false;
    const index = this.selectedSegments.indexOf(segment);
    if (index !== -1) {
      this.selectedSegments.splice(index, 1);
      changed = true;
    }

    const affectedCurves = [];
    const seenCurves = new Set();
    const addAffectedCurve = (curve) => {
      if (!curve || seenCurves.has(curve)) return;
      if (curve.segment1 === segment || curve.segment2 === segment) {
        seenCurves.add(curve);
        affectedCurves.push(curve);
        this._explicitlyDeselectedCurves.add(curve);
        const curveIdx = this.selectedCurves.indexOf(curve);
        if (curveIdx !== -1) {
          this.selectedCurves.splice(curveIdx, 1);
          changed = true;
        }
      }
    };

    if (segment && Array.isArray(this.selectedCurves) && this.selectedCurves.length > 0) {
      this.selectedCurves = this.selectedCurves.filter((curve) => {
        if (!curve) return false;
        if (curve.segment1 === segment || curve.segment2 === segment) {
          addAffectedCurve(curve);
          changed = true;
          return false;
        }
        return true;
      });
    }
    if (segment && Array.isArray(segment.path?.curves)) {
      segment.path.curves.forEach((curve) => {
        if (curve && (curve.segment1 === segment || curve.segment2 === segment)) {
          addAffectedCurve(curve);
          changed = true;
        }
      });
    }

    if (segment && this._explicitlyDeselectedCurves.size > 0) {
      const segPath = segment.path || null;
      const segIdx = typeof segment.index === 'number' ? segment.index : -1;
      for (const curve of Array.from(this._explicitlyDeselectedCurves)) {
        if (curve && (curve.segment1 === segment || curve.segment2 === segment ||
            (segPath && curve.path === segPath && segIdx !== -1 &&
             typeof curve._a === 'number' && typeof curve._b === 'number' &&
             (curve._a === segIdx || curve._b === segIdx)))) {
          this._explicitlyDeselectedCurves.delete(curve);
          changed = true;
        }
      }
    }

    if (changed) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectAllSegments() {
    this.selectedSegments = [];
    this.deselectAllCurves();
  }

  isSelectedCurve(curve) {
    if (!curve) return false;
    if (this.selectedCurves.includes(curve)) return true;
    if (this._explicitlyDeselectedCurves.has(curve)) return false;
    const sig = this._getCurveSignature(curve);
    if (sig && this._explicitlyDeselectedCurves.size > 0) {
      for (const entry of this._explicitlyDeselectedCurves) {
        if (entry && entry._sig === sig) return false;
      }
    }
    const s1 = curve.segment1;
    const s2 = curve.segment2;
    return Boolean(s1 && s2 && this.selectedSegments.includes(s1) && this.selectedSegments.includes(s2));
  }

  selectCurve(curve, addToSelection = false) {
    if (!curve) return;
    const parentPath = curve.segment1?.path || curve.segment2?.path;
    if (!parentPath || !this._isEntityInteractive(parentPath)) return;

    if (!addToSelection) {
      this._clearSelectedEntitiesOnly(false);
      this.selectedCurves = [];
    }

    if (!this.selectedCurves.includes(curve)) {
      this.selectedCurves.push(curve);
    }

    this._explicitlyDeselectedCurves.delete(curve);
    const sig = this._getCurveSignature(curve);
    if (sig && this._explicitlyDeselectedCurves.size > 0) {
      for (const entry of Array.from(this._explicitlyDeselectedCurves)) {
        if (entry && entry._sig === sig) {
          this._explicitlyDeselectedCurves.delete(entry);
        }
      }
    }

    this._refreshRender({ stroke: false, handles: true });
    this._notify();
  }

  _isSegmentStillActive(segment, excludedCurve) {
    if (!segment) return false;
    const hasSelectedHandle = this.selectedHandles.some((h) => h && h.segment === segment);
    if (hasSelectedHandle) return true;

    const curves = segment.path?.curves;
    if (Array.isArray(curves)) {
      return curves.some((otherCurve) => {
        if (!otherCurve || otherCurve === excludedCurve) return false;
        if (otherCurve.segment1 !== segment && otherCurve.segment2 !== segment) return false;
        return this.isSelectedCurve(otherCurve);
      });
    }

    return false;
  }

  deselectCurve(curve) {
    if (!curve) return;
    let changed = false;
    const index = this.selectedCurves.indexOf(curve);
    if (index !== -1) {
      this.selectedCurves.splice(index, 1);
      changed = true;
    }
    const sig = this._getCurveSignature(curve);
    const s1 = curve.segment1;
    const s2 = curve.segment2;
    const i1 = typeof s1?.index === 'number' ? s1.index : -1;
    const i2 = typeof s2?.index === 'number' ? s2.index : -1;
    const [a, b] = i1 !== -1 && i2 !== -1 ? (i1 < i2 ? [i1, i2] : [i2, i1]) : [-1, -1];
    const alreadyMarked = this._explicitlyDeselectedCurves.has(curve) ||
      (sig && Array.from(this._explicitlyDeselectedCurves).some((e) => e && e._sig === sig));
    if (!alreadyMarked) {
      const record = {
        curve,
        path: s1?.path || s2?.path || curve.path || null,
        _sig: sig,
        _a: a,
        _b: b
      };
      this._explicitlyDeselectedCurves.add(record);
      changed = true;
    }
    [curve.segment1, curve.segment2].filter(Boolean).forEach((seg) => {
      if (this.selectedSegments.includes(seg) && !this._isSegmentStillActive(seg, curve)) {
        const segIdx = this.selectedSegments.indexOf(seg);
        if (segIdx !== -1) {
          this.selectedSegments.splice(segIdx, 1);
          changed = true;
        }
      }
    });
    if (changed) {
      this._refreshRender({ stroke: false, handles: true });
      this._notify();
    }
  }

  deselectAllCurves() {
    this.selectedCurves = [];
    this._explicitlyDeselectedCurves.clear();
  }

 _purgeByPredicate(keepEntityFn) {
    const prevTotal = this._selectedEntities.length + this.editingEntities.length +
      this.selectedSegments.length + this.selectedHandles.length + this.selectedCurves.length;

    this._selectedEntities = this._selectedEntities.filter((ent) => keepEntityFn(this._resolvePaperItem(ent)));
    this.editingEntities = this.editingEntities.filter((ent) => keepEntityFn(this._resolvePaperItem(ent)));
    this.selectedSegments = this.selectedSegments.filter((seg) => seg?.path && keepEntityFn(seg.path));
    this.selectedHandles = this.selectedHandles.filter((h) => h?.segment?.path && keepEntityFn(h.segment.path));
    this.selectedCurves = this.selectedCurves.filter((curve) => {
      const path = curve?.segment1?.path || curve?.segment2?.path;
      return Boolean(path && keepEntityFn(path));
    });
    for (const curve of Array.from(this._explicitlyDeselectedCurves)) {
      const path = curve?.segment1?.path || curve?.segment2?.path;
      if (!path || !keepEntityFn(path)) {
        this._explicitlyDeselectedCurves.delete(curve);
      }
    }

    const nextTotal = this._selectedEntities.length + this.editingEntities.length +
      this.selectedSegments.length + this.selectedHandles.length + this.selectedCurves.length;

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
      .filter((target) => {
        if (!target || !this._isEntityInteractive(target)) return false;
        return typeof target.isEditable === 'function' ? target.isEditable() : true;
      });

    if (editableTargets.length === 0) return [];

    const wasEditing = this.editingEntities.length > 0;

    if (!append) {
      this.editingEntities = [];
      this.deselectAllSegments();
      this.deselectAllCurves();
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
    this.deselectAllSegments();
    this.deselectAllCurves();
    this.deselectAllHandles();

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