/**
 * services/commands/EditCommands.js - Comandos de edición topológica (División, Recorte y Extensión)
 */

function _resolvePaperItem(entityOrItem) {
  if (!entityOrItem) return null;
  return entityOrItem.paperItem || entityOrItem;
}

function _resolveDomainEntity(entityOrItem) {
  if (!entityOrItem) return null;
  return entityOrItem.data?.entity || (entityOrItem.paperItem ? entityOrItem : null);
}

export function applyPathSegmentsSnapshot(paperInst, path, segmentsData) {
  const pathItem = _resolvePaperItem(path);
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
    this.pointsCreated = (pointsCreated || []).map((pt) => _resolveDomainEntity(pt) || pt);
  }

  getDescription() {
    const pts = this.pointsCreated?.length || 0;
    return { tag: 'DIVIDIR', label: `${pts} puntos creados` };
  }

  _getRuntime() {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;
    return { runtime, paperInst };
  }

  execute() {
    const { runtime, paperInst } = this._getRuntime();
    const layerManager = runtime?.layerManager;

    this.pointsCreated.forEach((pt) => {
      this.service.restoreEntity(pt);
    });

    if (layerManager) {
      layerManager.syncZOrder();
    }

    const renderEngine = this.service.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine?.renderBezierHandles) {
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }

  undo() {
    const { runtime, paperInst } = this._getRuntime();

    this.pointsCreated.forEach((pt) => {
      this.service.removeEntity(pt, { dispose: false });
    });

    const renderEngine = this.service.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine?.renderBezierHandles) {
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }
}

export class TrimCommand {
  constructor(cadService, originalPath, remainingPaths, originalIndex) {
    this.service = cadService;
    this.originalPath = _resolveDomainEntity(originalPath) || originalPath;
    this.remainingPaths = (remainingPaths || []).map((p) => _resolveDomainEntity(p) || p);
    this.originalIndex = originalIndex;
  }

  getDescription() {
    const target = this.originalPath?.name || 'Entidad';
    return { tag: 'RECORTAR', label: `Recorte ${target}` };
  }

  _getRuntime() {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;
    return { runtime, paperInst };
  }

  cleanupEditState() {
    const { runtime } = this._getRuntime();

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
    const { runtime, paperInst } = this._getRuntime();
    const layerManager = runtime?.layerManager;

    this.service.removeEntity(this.originalPath, { dispose: false });

    this.remainingPaths.forEach((p) => {
      this.service.restoreEntity(p);
    });

    layerManager?.syncZOrder();
    this.cleanupEditState();
    const renderEngine = this.service.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine?.renderBezierHandles) {
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }

  undo() {
    const { runtime, paperInst } = this._getRuntime();
    const layerManager = runtime?.layerManager;
    const origDomain = _resolveDomainEntity(this.originalPath) || this.originalPath;

    this.remainingPaths.forEach((p) => {
      this.service.removeEntity(p, { dispose: false });
    });

    this.service.restoreEntity(origDomain);
    const origPaperItem = _resolvePaperItem(origDomain);
    if (this.originalIndex !== -1 && this.originalIndex < this.service.entities.length) {
      const currentIdx = this.service.entities.findIndex(
        (e) => e === origDomain || (origPaperItem && _resolvePaperItem(e) === origPaperItem)
      );
      if (currentIdx !== -1 && currentIdx !== this.originalIndex) {
        this.service.entities.splice(currentIdx, 1);
        this.service.entities.splice(this.originalIndex, 0, origDomain);
      }
    }

    layerManager?.syncZOrder();
    this.cleanupEditState();
    const renderEngine = this.service.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine?.renderBezierHandles) {
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }
}

export class ExtendCommand {
  constructor(cadService, path, initialSegments, finalSegments, arcPayload = null) {
    this.service = cadService;
    this.path = _resolveDomainEntity(path) || path;
    this.initialSegments = initialSegments;
    this.finalSegments = finalSegments;
    this.arcPayload = arcPayload;
  }

  getDescription() {
    const target = this.path?.name || 'Entidad';
    return { tag: 'EXTENDER', label: `Extender ${target}`, skipExecuteLog: true };
  }

  execute() {
    if (this.arcPayload?.mode === 'arcToCircle') {
      const { runtime, paperInst } = this._getRuntime();
      this.service.removeEntity(this.path, { dispose: false });
      this.service.restoreEntity(this.arcPayload.circleEntity);
      runtime?.layerManager?.syncZOrder?.();
      this._refreshView(runtime, paperInst);
      return;
    }
    if (this.arcPayload?.mode === 'arc') {
      const { runtime, paperInst } = this._getRuntime();
      this.path?.setArcParameters?.(this.arcPayload.finalArcState);
      this._refreshView(runtime, paperInst);
      return;
    }
    this.applySegments(this.finalSegments);
  }

  undo() {
    if (this.arcPayload?.mode === 'arcToCircle') {
      const { runtime, paperInst } = this._getRuntime();
      this.service.removeEntity(this.arcPayload.circleEntity, { dispose: false });
      this.service.restoreEntity(this.path);
      runtime?.layerManager?.syncZOrder?.();
      this._refreshView(runtime, paperInst);
      return;
    }
    if (this.arcPayload?.mode === 'arc') {
      const { runtime, paperInst } = this._getRuntime();
      this.path?.setArcParameters?.(this.arcPayload.initialArcState);
      this._refreshView(runtime, paperInst);
      return;
    }
    this.applySegments(this.initialSegments);
  }

  _getRuntime() {
    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;
    return { runtime, paperInst };
  }

  _refreshView(runtime, paperInst) {
    const renderEngine = this.service.selectionRenderer || runtime?.selectionRenderer;
    renderEngine?.updateEntitiesStroke?.();
    renderEngine?.renderBezierHandles?.();
    paperInst?.view?.update?.();
  }

  applySegments(segmentsData) {
    if (!this.path) return;

    const runtime = this.service?.runtime || null;
    const paperInst = this.service?._getPaper?.() || runtime?.paper || null;

    applyPathSegmentsSnapshot(paperInst, this.path, segmentsData);

    const renderEngine = this.service.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }
}

export class BatchTrimCommand {
  constructor(commands = []) {
    this.commands = commands;
  }

  getDescription() {
    const names = (this.commands || []).map((c) => c.originalPath?.name).filter(Boolean);
    const target = names.length === 1 ? names[0] : `${names.length} entidades`;
    return { tag: 'RECORTAR', label: `Recorte ${target}` };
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

