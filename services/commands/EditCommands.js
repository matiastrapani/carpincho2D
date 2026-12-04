/**
 * services/commands/EditCommands.js - Comandos de edición topológica (División, Recorte y Extensión)
 */

import { BaseEntity } from '../../entities/BaseEntity.js';

export function applyPathSegmentsSnapshot(paperInst, path, segmentsData) {
  const pathItem = BaseEntity.unwrap(path);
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
    this.cadService = cadService;
    this.pointsCreated = (pointsCreated || []).map((pt) => BaseEntity.from(pt) || pt);
  }

  getDescription() {
    const pts = this.pointsCreated?.length || 0;
    return { tag: 'DIVIDIR', label: `${pts} puntos creados` };
  }

  _getRuntime() {
    const utils = this.cadService?.utils || null;
    const paperInst = this.cadService?._getPaper?.() || utils?.paper || null;
    return { utils, paperInst };
  }

  execute() {
    const { utils, paperInst } = this._getRuntime();
    const layerManager = utils?.layerManager;

    this.pointsCreated.forEach((pt) => {
      this.cadService.restoreEntity(pt);
    });

    if (layerManager) {
      layerManager.syncZOrder();
    }

    const renderEngine = this.cadService.selectionRenderEngine || utils?.selectionRenderEngine;
    if (renderEngine?.renderBezierHandles) {
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }

  undo() {
    const { utils, paperInst } = this._getRuntime();

    this.pointsCreated.forEach((pt) => {
      this.cadService.removeEntity(pt, { dispose: false });
    });

    const renderEngine = this.cadService.selectionRenderEngine || utils?.selectionRenderEngine;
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
    this.cadService = cadService;
    this.originalPath = BaseEntity.from(originalPath) || originalPath;
    this.remainingPaths = (remainingPaths || []).map((p) => BaseEntity.from(p) || p);
    this.originalIndex = originalIndex;
  }

  getDescription() {
    const target = this.originalPath?.name || 'Entidad';
    return { tag: 'RECORTAR', label: `Recorte ${target}` };
  }

  _getRuntime() {
    const utils = this.cadService?.utils || null;
    const paperInst = this.cadService?._getPaper?.() || utils?.paper || null;
    return { utils, paperInst };
  }

  cleanupEditState() {
    const { utils } = this._getRuntime();

    this.cadService.editingEntities = [];
    this.cadService.deselectAllSegments();
    this.cadService.deselectAllHandles();

    if (Array.isArray(this.cadService.selectedCurves)) {
      this.cadService.selectedCurves = [];
    }

    if (utils) {
      utils.hoveredCurve = null;
      utils.hoveredHandle = null;
      utils.clearHoverHighlight();
      utils.selectionRenderEngine?.updateEntitiesStroke();
    }
  }

  execute() {
    const { utils, paperInst } = this._getRuntime();
    const layerManager = utils?.layerManager;

    this.cadService.removeEntity(this.originalPath, { dispose: false });

    this.remainingPaths.forEach((p) => {
      this.cadService.restoreEntity(p);
    });

    layerManager?.syncZOrder();
    this.cleanupEditState();
    const renderEngine = this.cadService.selectionRenderEngine || utils?.selectionRenderEngine;
    if (renderEngine?.renderBezierHandles) {
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }

  undo() {
    const { utils, paperInst } = this._getRuntime();
    const layerManager = utils?.layerManager;
    const origDomain = BaseEntity.from(this.originalPath) || this.originalPath;

    this.remainingPaths.forEach((p) => {
      this.cadService.removeEntity(p, { dispose: false });
    });

    this.cadService.restoreEntity(origDomain);
    if (this.originalIndex !== -1 && this.originalIndex < this.cadService.entities.length) {
      const currentIdx = this.cadService.entities.indexOf(origDomain);
      if (currentIdx !== -1 && currentIdx !== this.originalIndex) {
        this.cadService.entities.splice(currentIdx, 1);
        this.cadService.entities.splice(this.originalIndex, 0, origDomain);
      }
    }

    layerManager?.syncZOrder();
    this.cleanupEditState();
    const renderEngine = this.cadService.selectionRenderEngine || utils?.selectionRenderEngine;
    if (renderEngine?.renderBezierHandles) {
      renderEngine.renderBezierHandles();
    }
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }
}

export class ExtendCommand {
  constructor(cadService, path, initialSegments, finalSegments) {
    this.cadService = cadService;
    this.path = path;
    this.initialSegments = initialSegments;
    this.finalSegments = finalSegments;
  }

  getDescription() {
    const target = this.path?.name || 'Entidad';
    return { tag: 'EXTENDER', label: `Extender ${target}`, skipExecuteLog: true };
  }

  execute() {
    this.applySegments(this.finalSegments);
  }

  undo() {
    this.applySegments(this.initialSegments);
  }

  applySegments(segmentsData) {
    if (!this.path) return;

    const utils = this.cadService?.utils || null;
    const paperInst = this.cadService?._getPaper?.() || utils?.paper || null;

    applyPathSegmentsSnapshot(paperInst, this.path, segmentsData);

    const renderEngine = this.cadService.selectionRenderEngine || utils?.selectionRenderEngine;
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

