/**
 * tools/create/PolylineTool.js - Herramienta para dibujado de Polilíneas continuas
 */

import { BaseTool } from '../BaseTool.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { PolylineEntity } from '../../entities/PolylineEntity.js';

export class PolylineTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('polyline', { defaultPromptKey: 'start' });
    this.previewLine = null;
    this.lastCursorPoint = null;
    this.redoVertices = [];
  }

  onActivate() {
    this.clearPreviews();
    this.lastCursorPoint = null;
    this.redoVertices = [];
    this._announceStep();
  }

  _getCurrentOptions() {
    const segCount = this.runtime.activePath?.segments?.length || 0;
    if (segCount === 0) return [];

    const optsMeta = CAD_CATALOG.tools.polyline.options;
    const options = [{ ...optsMeta.undo, active: false }];
    if (segCount >= 3) {
      options.push({ ...optsMeta.close, active: false });
    }
    if (segCount >= 2) {
      options.push({ ...optsMeta.finish, active: false });
    }
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.polyline.prompts;
    const segCount = this.runtime.activePath?.segments?.length || 0;
    if (segCount === 0) {
      this.setStep(prompts.start);
      return;
    }
    this.setStep(prompts.next, { options: this._getCurrentOptions() });
  }

  _refreshPreviewFromMouse() {
    const path = this.runtime.activePath;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;

    if (path && path.segments.length > 0 && cursorPt) {
      const lastPt = path.lastSegment.point;
      this.runtime.hud.clear();
      const pt = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: lastPt,
        isShift: Boolean(this.runtime.isShiftPressed),
        excludeEntity: path
      });
      this.runtime.hud.updateHUD(pt);
      this.previewLine = this.syncLineGuide(this.previewLine, lastPt, pt);
      this.runtime.hud.updateFeedbackLabels(lastPt, pt);
      this.paper.view.update();
      return;
    }

    this.clearPreviews();
    this.runtime.hud.clear();
    this.paper.view.update();
  }

  _getCursorDirection() {
    const path = this.runtime.activePath;
    if (!path || !path.lastSegment) return null;
    const lastPt = path.lastSegment.point;

    if (this.previewLine?.lastSegment) {
      const vec = this.previewLine.lastSegment.point.subtract(lastPt);
      if (vec.length >= 0.001) return vec;
    }

    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (cursorPt) {
      const constrained = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: lastPt,
        isShift: Boolean(this.runtime.isShiftPressed),
        excludeEntity: path
      });
      const vec = constrained.subtract(lastPt);
      if (vec.length >= 0.001) return vec;
    }

    return null;
  }

  _addVertex(pt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const path = this.runtime.activePath;
    const logs = CAD_CATALOG.tools.polyline.logs;

    if (!path) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
      this._beginActivePath(pt, null);
      this.redoVertices = [];
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    const firstPt = path.firstSegment.point;
    const snapTolerance = 10 / (this.paper.view.zoom || 1);

    if (path.segments.length >= 3 && pt.getDistance(firstPt) < snapTolerance) {
      if (logInput) cm?.logStepInput?.('Cerrar');
      this._finishActivePath({ closed: true });
      return;
    }

    const lastPt = path.lastSegment?.point;
    if (lastPt && lastPt.getDistance(pt) < 0.001) {
      this.logTagged(logs.samePoint);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
    path.add(pt);
    this.redoVertices = [];
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    const path = this.runtime.activePath;
    if (!path || !path.segments || path.segments.length === 0) {
      return false;
    }

    const logs = CAD_CATALOG.tools.polyline.logs;

    if (path.segments.length === 1) {
      const removedPt = path.firstSegment.point.clone();
      this.redoVertices.push(removedPt.clone());
      path.remove();
      this.runtime.activePath = null;
      this.clearPreviews();
      this.runtime.hud.clear();
      this.logTagged(logs.undoStart({ coords: this.formatCoords(removedPt) }));
      this._announceStep();
      this.paper.view.update();
      this.refreshUndoRedoUI();
      return true;
    }

    const undonePt = path.lastSegment.point.clone();
    this.redoVertices.push(undonePt);
    path.removeSegment(path.segments.length - 1);

    const currentPt = path.lastSegment.point;
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this.logTagged(logs.undoVertex({ coords: this.formatCoords(currentPt) }));
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
    return true;
  }

  onRedo() {
    if (this.redoVertices.length === 0) {
      this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
      return true;
    }

    const logs = CAD_CATALOG.tools.polyline.logs;
    const restoredPt = this.redoVertices.pop();
    const path = this.runtime.activePath;

    if (!path || !path.segments || path.segments.length === 0) {
      this._beginActivePath(restoredPt, null);
      this.logTagged(logs.redoStart({ coords: this.formatCoords(restoredPt) }));
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return true;
    }

    path.add(restoredPt);
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this.logTagged(logs.redoVertex({ coords: this.formatCoords(restoredPt) }));
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
    return true;
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    const isShift = event.event ? Boolean(event.event.shiftKey) : false;
    const fromPoint = this.runtime.activePath?.lastSegment?.point || null;

    const pt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint,
      isShift,
      excludeEntity: this.runtime.activePath
    });

    this._addVertex(pt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    this.runtime.hud.clear();
    const isShift = event.event ? Boolean(event.event.shiftKey) : false;
    const fromPoint = this.runtime.activePath?.lastSegment?.point || null;

    const pt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint,
      isShift,
      excludeEntity: this.runtime.activePath
    });

    this.runtime.hud.updateHUD(pt);

    if (fromPoint) {
      this.previewLine = this.syncLineGuide(this.previewLine, fromPoint, pt);
      this.runtime.hud.updateFeedbackLabels(fromPoint, pt);
    }
  }

  onConfirmDefault() {
    if ((this.runtime.activePath?.segments?.length || 0) >= 2) {
      this._finishActivePath();
    }
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.polyline.options;
    const logs = CAD_CATALOG.tools.polyline.logs;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: this.runtime.activePath?.lastSegment?.point || null,
      direction: () => this._getCursorDirection(),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, optsMeta.undo)) this.onUndo();
      else if (this._isOption(parsed, optsMeta.close)) this._finishActivePath({ closed: true });
      else if (this._isOption(parsed, optsMeta.finish)) this._finishActivePath();
      return true;
    }

    if (parsed.type === 'POINT') {
      this._addVertex(parsed.point);
      return true;
    }

    return false;
  }

  clearPreviews() {
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
  }

  _finishActivePath({ closed = false } = {}) {
    this.clearPreviews();
    this.redoVertices = [];
    const logs = CAD_CATALOG.tools.polyline.logs;
    const path = this.runtime.activePath;
    this.runtime.activePath = null;

    if (path && path.segments && path.segments.length >= 2 && path.length >= 0.001) {
      if (closed) path.closed = true;
      const polylineEntity = new PolylineEntity(path, {
        paper: this.paper,
        layerManager: this.runtime.layerManager
      });
      this.commitNewEntity(polylineEntity.paperItem, 'Polilínea');
      const name = path.name || 'Polilínea';
      const vertexCount = path.segments.length;
      const totalLength = path.length.toFixed(2);
      this.logTagged(logs.created({ name, vertexCount, totalLength, closed }));
      this.runtime.hud.clear();
      this.paper.view.update();
      this.completeTool();
      return;
    }

    if (path) path.remove();
    this.runtime.hud.clear();
    this.paper.view.update();
    this.exitToSelect();
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Enter' && (this.runtime.activePath?.segments?.length || 0) >= 2) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this._finishActivePath();
      return true;
    }
    return super.onKeyDown(event);
  }

  cancel() {
    this.clearPreviews();
    this.redoVertices = [];
    if (this.runtime.activePath) {
      this.runtime.activePath.remove();
      this.runtime.activePath = null;
    }
    this.runtime.hud.clear();
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if ((this.runtime.activePath?.segments?.length || 0) >= 2) {
      this._finishActivePath();
      return true;
    }

    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return true;
    }

    this.cancel();
    this.exitToSelect();
    return true;
  }
}