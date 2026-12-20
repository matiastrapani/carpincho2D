/**
 * services/commands/EditCommands.js - Comandos de edición topológica (División, Recorte y Extensión)
 */

import { BaseEntity } from '../../entities/BaseEntity.js';

function refreshEditViewport(service, { updateStrokes = false } = {}) {
  const runtime = service?.runtime || null;
  const paperInst = service?._getPaper?.() || runtime?.paper || null;
  const renderEngine = service?.selectionRenderer || runtime?.selectionRenderer;
  if (updateStrokes) {
    renderEngine?.updateEntitiesStroke?.();
  }
  renderEngine?.renderBezierHandles?.();
  paperInst?.view?.update?.();
}

function cloneSubCurvesMeta(subCurves) {
  if (!Array.isArray(subCurves)) return null;
  return subCurves.map((s) => ({
    ...s,
    params: s?.params
      ? {
          ...s.params,
          ...(s.params.center ? { center: { x: s.params.center.x, y: s.params.center.y } } : {})
        }
      : {}
  }));
}

export function applyPathSegmentsSnapshot(paperInst, path, segmentsData) {
  const pathItem = BaseEntity.toPaperItem(path);
  if (!pathItem || !Array.isArray(segmentsData)) return;

  const PointCtor = paperInst?.Point || pathItem._project?._scope?.Point || null;

  while (pathItem.segments.length > segmentsData.length) {
    pathItem.removeSegment(pathItem.segments.length - 1);
  }
  while (pathItem.segments.length < segmentsData.length && PointCtor) {
    pathItem.addSegment(new PointCtor(0, 0));
  }

  segmentsData.forEach((s, i) => {
    pathItem.segments[i].point = s.point.clone();
    pathItem.segments[i].handleIn = s.handleIn.clone();
    pathItem.segments[i].handleOut = s.handleOut.clone();
  });
}

export class DivideCommand {
  constructor(cadService, pointsCreated) {
    this.service = cadService;
    this.pointsCreated = (pointsCreated || []).map((pt) => BaseEntity.fromItem(pt) || pt);
  }

  getDescription() {
    const pts = this.pointsCreated?.length || 0;
    return { tag: 'DIVIDIR', label: `${pts} puntos creados` };
  }

  execute() {
    this.pointsCreated.forEach((pt) => {
      this.service.restoreEntity(pt);
    });

    this.service?.runtime?.layerManager?.syncZOrder();
    refreshEditViewport(this.service);
  }

  undo() {
    this.pointsCreated.forEach((pt) => {
      this.service.removeEntity(pt, { dispose: false });
    });

    refreshEditViewport(this.service);
  }
}

export class TrimCommand {
  constructor(cadService, originalPath, remainingPaths, originalIndex, options = {}) {
    this.service = cadService;
    this.originalPath = BaseEntity.fromItem(originalPath) || originalPath;
    this.remainingPaths = (remainingPaths || []).map((p) => BaseEntity.fromItem(p) || p);
    this.originalIndex = originalIndex;
    this.tag = options.tag || 'RECORTAR';
    this.labelPrefix = options.labelPrefix || 'Recorte';
  }

  getDescription() {
    const target = this.originalPath?.name || 'Entidad';
    return { tag: this.tag, label: `${this.labelPrefix} ${target}` };
  }

  cleanupEditState() {
    const runtime = this.service?.runtime || null;

    this.service.editingEntities = [];
    this.service.deselectAllSegments();
    this.service.deselectAllHandles();

    if (Array.isArray(this.service.selectedCurves)) {
      this.service.selectedCurves = [];
    }

    if (runtime) {
      runtime.hoveredCurve = null;
      runtime.hoveredHandle = null;
      runtime.clearHoverHighlight();
      runtime.selectionRenderer?.updateEntitiesStroke();
    }
  }

  execute() {
    this.service.removeEntity(this.originalPath, { dispose: false });

    this.remainingPaths.forEach((p) => {
      this.service.restoreEntity(p);
    });

    this.service?.runtime?.layerManager?.syncZOrder();
    this.cleanupEditState();
    refreshEditViewport(this.service);
  }

  undo() {
    const layerManager = this.service?.runtime?.layerManager;
    const origDomain = BaseEntity.fromItem(this.originalPath) || this.originalPath;

    this.remainingPaths.forEach((p) => {
      this.service.removeEntity(p, { dispose: false });
    });

    this.service.restoreEntity(origDomain);
    const origPaperItem = BaseEntity.toPaperItem(origDomain);
    if (this.originalIndex !== -1 && this.originalIndex < this.service.entities.length) {
      const currentIdx = this.service.entities.findIndex(
        (e) => e === origDomain || (origPaperItem && BaseEntity.toPaperItem(e) === origPaperItem)
      );
      if (currentIdx !== -1 && currentIdx !== this.originalIndex) {
        this.service.entities.splice(currentIdx, 1);
        this.service.entities.splice(this.originalIndex, 0, origDomain);
      }
    }

    layerManager?.syncZOrder();
    this.cleanupEditState();
    refreshEditViewport(this.service);
  }
}

export class ExtendCommand {
  constructor(cadService, path, initialSegments, finalSegments, arcPayload = null, subCurvesPayload = null) {
    this.service = cadService;
    this.path = BaseEntity.fromItem(path) || path;
    this.initialSegments = initialSegments;
    this.finalSegments = finalSegments;
    this.arcPayload = arcPayload;
    this.subCurvesPayload = subCurvesPayload;
  }

  getDescription() {
    const target = this.path?.name || 'Entidad';
    return { tag: 'EXTENDER', label: `Extender ${target}`, skipExecuteLog: true };
  }

  execute() {
    if (this.arcPayload?.mode === 'arcToCircle') {
      this.service.removeEntity(this.path, { dispose: false });
      this.service.restoreEntity(this.arcPayload.circleEntity);
      this.service?.runtime?.layerManager?.syncZOrder?.();
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'arc') {
      this.path?.setArcParameters?.(this.arcPayload.finalArcState);
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'ellipticalArcToEllipse') {
      this.service.removeEntity(this.path, { dispose: false });
      this.service.restoreEntity(this.arcPayload.ellipseEntity);
      this.service?.runtime?.layerManager?.syncZOrder?.();
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'ellipticalArc') {
      this.path?.setEllipticalArcParameters?.(this.arcPayload.finalArcState);
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'bspline') {
      const paperItem = BaseEntity.toPaperItem(this.path);
      const state = this.arcPayload.finalState;
      if (paperItem?.data && state && typeof this.path?.applyTransformState === 'function') {
        paperItem.data.knots = Array.isArray(state.knots) ? state.knots.slice() : undefined;
        this.path.applyTransformState(state);
      }
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.subCurvesPayload?.finalSubCurves) {
      const paperItem = BaseEntity.toPaperItem(this.path);
      if (paperItem?.data) paperItem.data.subCurves = cloneSubCurvesMeta(this.subCurvesPayload.finalSubCurves);
    }
    this.applySegments(this.finalSegments);
  }

  undo() {
    if (this.arcPayload?.mode === 'arcToCircle') {
      this.service.removeEntity(this.arcPayload.circleEntity, { dispose: false });
      this.service.restoreEntity(this.path);
      this.service?.runtime?.layerManager?.syncZOrder?.();
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'arc') {
      this.path?.setArcParameters?.(this.arcPayload.initialArcState);
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'ellipticalArcToEllipse') {
      this.service.removeEntity(this.arcPayload.ellipseEntity, { dispose: false });
      this.service.restoreEntity(this.path);
      this.service?.runtime?.layerManager?.syncZOrder?.();
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'ellipticalArc') {
      this.path?.setEllipticalArcParameters?.(this.arcPayload.initialArcState);
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.arcPayload?.mode === 'bspline') {
      const paperItem = BaseEntity.toPaperItem(this.path);
      const state = this.arcPayload.initialState;
      if (paperItem?.data && state && typeof this.path?.applyTransformState === 'function') {
        paperItem.data.knots = Array.isArray(state.knots) ? state.knots.slice() : undefined;
        this.path.applyTransformState(state);
      }
      refreshEditViewport(this.service, { updateStrokes: true });
      return;
    }
    if (this.subCurvesPayload?.initialSubCurves) {
      const paperItem = BaseEntity.toPaperItem(this.path);
      if (paperItem?.data) paperItem.data.subCurves = cloneSubCurvesMeta(this.subCurvesPayload.initialSubCurves);
    }
    this.applySegments(this.initialSegments);
  }

  applySegments(segmentsData) {
    if (!this.path) return;

    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;

    applyPathSegmentsSnapshot(paperInst, this.path, segmentsData);
    refreshEditViewport(this.service, { updateStrokes: true });
  }
}

export class BatchTrimCommand {
  constructor(commands = [], options = {}) {
    this.commands = commands;
    this.tag = options.tag || 'RECORTAR';
    this.labelPrefix = options.labelPrefix || 'Recorte';
  }

  getDescription() {
    const names = (this.commands || []).map((c) => c.originalPath?.name).filter(Boolean);
    const target = names.length === 1 ? names[0] : `${names.length} entidades`;
    return { tag: this.tag, label: `${this.labelPrefix} ${target}` };
  }

  execute() {
    for (let i = 0; i < this.commands.length; i++) {
      this.commands[i].execute();
    }
  }

  undo() {
    for (let i = this.commands.length - 1; i >= 0; i--) {
      this.commands[i].undo();
    }
  }
}

export class OffsetCommand {
  constructor(cadService, sourceEntity, createdEntity, options = {}) {
    this.service = cadService;
    this.sourceEntity = BaseEntity.fromItem(sourceEntity) || sourceEntity;
    this.createdEntity = BaseEntity.fromItem(createdEntity) || createdEntity;
    this.eraseSource = Boolean(options.eraseSource);
    this.distance = options.distance ?? 0;
  }

  getDescription() {
    const target = this.createdEntity?.name || this.sourceEntity?.name || 'Entidad';
    return { tag: 'DESFASAR', label: `Desfase ${target}`, skipExecuteLog: true };
  }

  execute() {
    if (this.eraseSource && this.sourceEntity) {
      this.service.removeEntity(this.sourceEntity, { dispose: false });
    }
    if (this.createdEntity) {
      this.service.restoreEntity(this.createdEntity);
    }
    this.service?.runtime?.layerManager?.syncZOrder?.();
    refreshEditViewport(this.service, { updateStrokes: true });
  }

  undo() {
    if (this.createdEntity) {
      this.service.removeEntity(this.createdEntity, { dispose: false });
    }
    if (this.eraseSource && this.sourceEntity) {
      this.service.restoreEntity(this.sourceEntity);
    }
    this.service?.runtime?.layerManager?.syncZOrder?.();
    refreshEditViewport(this.service, { updateStrokes: true });
  }
}

export class ConnectCommand {
  constructor(cadService, mutations = []) {
    this.service = cadService;
    this.mutations = (mutations || []).map((m) => ({
      ...m,
      entity: BaseEntity.fromItem(m.entity) || m.entity
    }));
  }

  getDescription() {
    const names = this.mutations
      .map((m) => m.entity?.name)
      .filter(Boolean);
    let label = 'Conectar entidades';
    if (names.length >= 2) {
      label = `Conectar ${names[0]} y ${names[1]}`;
    } else if (names.length === 1) {
      label = `Conectar ${names[0]}`;
    }
    return { tag: 'CONECTAR', label, skipExecuteLog: true };
  }

  execute() {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;

    for (let i = 0; i < this.mutations.length; i++) {
      const m = this.mutations[i];
      if (!m || m.kind === 'intact' || !m.entity) continue;
      if (m.kind === 'arcToCircle' && m.circleEntity) {
        this.service.removeEntity(m.entity, { dispose: false });
        this.service.restoreEntity(m.circleEntity);
        this.service?.runtime?.layerManager?.syncZOrder?.();
      } else if (m.kind === 'ellipticalArcToEllipse' && m.ellipseEntity) {
        this.service.removeEntity(m.entity, { dispose: false });
        this.service.restoreEntity(m.ellipseEntity);
        this.service?.runtime?.layerManager?.syncZOrder?.();
      } else if (m.kind === 'arc') {
        m.entity.setArcParameters?.(m.finalArcState);
      } else if (m.kind === 'ellipticalArc') {
        m.entity.setEllipticalArcParameters?.(m.finalArcState);
      } else if (m.kind === 'bspline') {
        const paperItem = BaseEntity.toPaperItem(m.entity);
        const state = m.finalState;
        if (paperItem?.data && state && typeof m.entity?.applyTransformState === 'function') {
          paperItem.data.knots = Array.isArray(state.knots) ? state.knots.slice() : undefined;
          m.entity.applyTransformState(state);
        }
      } else if (m.kind === 'path') {
        applyPathSegmentsSnapshot(paperInst, m.entity, m.finalSegments);
        if (typeof m.finalClosed === 'boolean') {
          const paperItem = BaseEntity.toPaperItem(m.entity);
          if (paperItem) paperItem.closed = m.finalClosed;
        }
      }
    }

    this.service?.deselectAllEntities?.();
    refreshEditViewport(this.service, { updateStrokes: true });
  }

  undo() {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;

    for (let i = this.mutations.length - 1; i >= 0; i--) {
      const m = this.mutations[i];
      if (!m || m.kind === 'intact' || !m.entity) continue;
      if (m.kind === 'arcToCircle' && m.circleEntity) {
        this.service.removeEntity(m.circleEntity, { dispose: false });
        this.service.restoreEntity(m.entity);
        this.service?.runtime?.layerManager?.syncZOrder?.();
      } else if (m.kind === 'ellipticalArcToEllipse' && m.ellipseEntity) {
        this.service.removeEntity(m.ellipseEntity, { dispose: false });
        this.service.restoreEntity(m.entity);
        this.service?.runtime?.layerManager?.syncZOrder?.();
      } else if (m.kind === 'arc') {
        m.entity.setArcParameters?.(m.initialArcState);
      } else if (m.kind === 'ellipticalArc') {
        m.entity.setEllipticalArcParameters?.(m.initialArcState);
      } else if (m.kind === 'bspline') {
        const paperItem = BaseEntity.toPaperItem(m.entity);
        const state = m.initialState;
        if (paperItem?.data && state && typeof m.entity?.applyTransformState === 'function') {
          paperItem.data.knots = Array.isArray(state.knots) ? state.knots.slice() : undefined;
          m.entity.applyTransformState(state);
        }
      } else if (m.kind === 'path') {
        applyPathSegmentsSnapshot(paperInst, m.entity, m.initialSegments);
        if (typeof m.initialClosed === 'boolean') {
          const paperItem = BaseEntity.toPaperItem(m.entity);
          if (paperItem) paperItem.closed = m.initialClosed;
        }
      }
    }

    refreshEditViewport(this.service, { updateStrokes: true });
  }
}

export class ChamferCommand {
  constructor(cadService, mutations = [], bevelEntity = null) {
    this.service = cadService;
    this.mutations = (mutations || []).map((m) => ({
      ...m,
      entity: BaseEntity.fromItem(m.entity) || m.entity
    }));
    this.bevelEntity = bevelEntity ? (BaseEntity.fromItem(bevelEntity) || bevelEntity) : null;
  }

  getDescription() {
    const names = this.mutations.map((m) => m.entity?.name).filter(Boolean);
    const label = names.length >= 2
      ? `Chanfle entre ${names[0]} y ${names[1]}`
      : 'Chanfle en esquina';
    return { tag: 'CHANFLE', label, skipExecuteLog: true };
  }

  execute() {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;

    for (let i = 0; i < this.mutations.length; i++) {
      const m = this.mutations[i];
      if (!m || m.kind === 'intact' || !m.entity) continue;
      if (m.kind === 'arc') {
        m.entity.setArcParameters?.(m.finalArcState);
      } else if (m.kind === 'ellipticalArc') {
        m.entity.setEllipticalArcParameters?.(m.finalArcState);
      } else if (m.kind === 'path') {
        applyPathSegmentsSnapshot(paperInst, m.entity, m.finalSegments);
      }
    }

    if (this.bevelEntity) {
      this.service.restoreEntity(this.bevelEntity);
    }

    this.service?.deselectAllEntities?.();
    this.service?.runtime?.layerManager?.syncZOrder?.();
    refreshEditViewport(this.service, { updateStrokes: true });
  }

  undo() {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;

    if (this.bevelEntity) {
      this.service.removeEntity(this.bevelEntity, { dispose: false });
    }

    for (let i = this.mutations.length - 1; i >= 0; i--) {
      const m = this.mutations[i];
      if (!m || m.kind === 'intact' || !m.entity) continue;
      if (m.kind === 'arc') {
        m.entity.setArcParameters?.(m.initialArcState);
      } else if (m.kind === 'ellipticalArc') {
        m.entity.setEllipticalArcParameters?.(m.initialArcState);
      } else if (m.kind === 'path') {
        applyPathSegmentsSnapshot(paperInst, m.entity, m.initialSegments);
      }
    }

    refreshEditViewport(this.service, { updateStrokes: true });
  }
}

export class BlendCommand {
  constructor(cadService, blendEntity, nameA = '', nameB = '', continuity = 'c2') {
    this.service = cadService;
    this.blendEntity = blendEntity ? (BaseEntity.fromItem(blendEntity) || blendEntity) : null;
    this.nameA = nameA;
    this.nameB = nameB;
    this.continuity = continuity;
  }

  getDescription() {
    const label = (this.nameA && this.nameB)
      ? `Empalmar (${this.continuity.toUpperCase()}) ${this.nameA} y ${this.nameB}`
      : `Empalme ${this.continuity.toUpperCase()}`;
    return { tag: 'EMPALMAR', label, skipExecuteLog: true };
  }

  execute() {
    if (this.blendEntity) {
      this.service.restoreEntity(this.blendEntity);
    }
    this.service?.deselectAllEntities?.();
    this.service?.runtime?.layerManager?.syncZOrder?.();
    refreshEditViewport(this.service, { updateStrokes: true });
  }

  undo() {
    if (this.blendEntity) {
      this.service.removeEntity(this.blendEntity, { dispose: false });
    }
    refreshEditViewport(this.service, { updateStrokes: true });
  }
}

export class PolylineNodeCommand {
  constructor(cadService, path, initialSegments, finalSegments, {
    selectedSegmentIndex = null,
    label = 'Editar nodos',
    initialClosed = null,
    finalClosed = null
  } = {}) {
    this.service = cadService;
    this.path = BaseEntity.fromItem(path) || path;
    this.initialSegments = initialSegments;
    this.finalSegments = finalSegments;
    this.selectedSegmentIndex = selectedSegmentIndex;
    this.label = label;
    this.initialClosed = initialClosed;
    this.finalClosed = finalClosed;
  }

  getDescription() {
    const target = this.path?.name || 'Polilínea';
    return { tag: 'NODOS', label: `${this.label} en ${target}` };
  }

  _applyState(segmentsData, selectIndex = null, closedState = null) {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;
    const pathItem = BaseEntity.toPaperItem(this.path);
    if (!pathItem) return;

    applyPathSegmentsSnapshot(paperInst, pathItem, segmentsData);
    if (typeof closedState === 'boolean') {
      pathItem.closed = closedState;
    }

    this.service.deselectAllHandles?.();
    this.service.deselectAllSegments?.();
    if (
      Number.isInteger(selectIndex) &&
      selectIndex >= 0 &&
      selectIndex < (pathItem.segments?.length || 0)
    ) {
      this.service.selectSegment?.(pathItem.segments[selectIndex], false);
    }

    refreshEditViewport(this.service, { updateStrokes: true });
  }

  execute() {
    this._applyState(this.finalSegments, this.selectedSegmentIndex, this.finalClosed);
  }

  undo() {
    this._applyState(this.initialSegments, null, this.initialClosed);
  }
}

