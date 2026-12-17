/**
 * tools/curve/SplineTool.js - Herramienta para dibujado de Curvas Suaves (Splines)
 */

import { BaseTool } from '../BaseTool.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { SplineEntity } from '../../entities/SplineEntity.js';

export class SplineTool extends BaseTool {
  static _sessionSmoothType = SplineEntity.DEFAULT_SMOOTH_TYPE;

  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('spline', { defaultPromptKey: 'start' });
    this.previewLine = null;
    this.lastCursorPoint = null;
    this.redoVertices = [];
    this.smoothType = SplineTool._sessionSmoothType || SplineEntity.DEFAULT_SMOOTH_TYPE;
  }

  onActivate() {
    this.clearPreviews();
    this.lastCursorPoint = null;
    this.redoVertices = [];
    this.smoothType = SplineTool._sessionSmoothType || SplineEntity.DEFAULT_SMOOTH_TYPE;
    this._announceStep();
  }

  _getCurrentOptions() {
    const segCount = this.runtime.activePath?.segments?.length || 0;
    const { undo, close, finish, mode } = CAD_CATALOG.tools.spline.options;
    const modeLabel = this._getSmoothModeLabel(this.smoothType);
    const modeOption = mode ? { ...mode, label: `${mode.label}=${modeLabel}`, active: false } : null;

    if (segCount === 0) {
      return modeOption ? [modeOption] : [];
    }

    const options = [{ ...undo, active: false }];
    if (segCount >= 3) options.push({ ...close, active: false });
    if (segCount >= 2) options.push({ ...finish, active: false });
    if (modeOption) options.push(modeOption);
    return options;
  }

  _getSmoothModeLabel(modeId = this.smoothType) {
    const found = SplineEntity.SMOOTH_MODES.find((m) => m.id === modeId);
    return found ? found.label : 'Continuo';
  }

  _cycleSmoothMode() {
    const modes = SplineEntity.SMOOTH_MODES.map((m) => m.id);
    const currentIdx = modes.indexOf(this.smoothType);
    const nextMode = modes[(currentIdx + 1) % modes.length] || SplineEntity.DEFAULT_SMOOTH_TYPE;
    this.smoothType = nextMode;
    SplineTool._sessionSmoothType = nextMode;

    const path = this.runtime.activePath;
    if (path) {
      path.data = { ...(path.data || {}), isSpline: true, smoothType: this.smoothType };
      this._recomputeSpline({ closed: Boolean(path.closed) });
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper.view.update();
    }

    this.logTagged(CAD_CATALOG.tools.spline.logs.modeChanged({
      modeLabel: this._getSmoothModeLabel(this.smoothType)
    }));
    this._announceStep();
    this._refreshPreviewFromMouse();
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.spline;
    const segCount = this.runtime.activePath?.segments?.length || 0;
    if (segCount === 0) {
      this.setStep(prompts.start, { options: this._getCurrentOptions() });
      return;
    }
    this.setStep(prompts.next, { options: this._getCurrentOptions() });
  }

  _resolveNextPoint(rawPoint, isShift) {
    const activePath = this.runtime.activePath;
    const fromPoint = activePath?.lastSegment ? activePath.lastSegment.point : null;
    const disableFromPoint = Boolean(activePath && activePath.segments.length >= 2);

    return this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint,
      isShift,
      excludeEntity: activePath,
      disableFromPoint
    });
  }

  _recomputeSpline({ closed = false } = {}) {
    const path = this.runtime.activePath;
    if (!path) return;
    path.closed = Boolean(closed);
    path.data = { ...(path.data || {}), isSpline: true, smoothType: this.smoothType };
    path.segments.forEach((seg) => {
      seg.handleIn.set(0, 0);
      seg.handleOut.set(0, 0);
    });
    if (path.segments.length >= 2) {
      path.smooth({ type: this.smoothType });
    }
  }

  _refreshPreviewFromMouse(shiftOverride = null) {
    const path = this.runtime.activePath;
    const cursorPt = this.runtime.lastMousePoint || this.lastCursorPoint;
    const isShift = shiftOverride !== null ? shiftOverride : Boolean(this.runtime.isShiftPressed);
    this.runtime.hud.clear();

    if (path && path.segments.length > 0 && cursorPt) {
      const lastPt = path.lastSegment.point;
      const pt = this._resolveNextPoint(cursorPt, isShift);
      this.runtime.hud.updateHUD(pt);
      this.previewLine = this.syncLineGuide(this.previewLine, lastPt, pt);
      this.runtime.hud.updateFeedbackLabels(lastPt, pt);
    } else {
      if (cursorPt) {
        this.runtime.hud.updateHUD(this._resolveNextPoint(cursorPt, isShift));
      }
      if (this.previewLine) {
        this.previewLine.remove();
        this.previewLine = null;
      }
    }
    this.paper.view.update();
  }

  _getCursorDirection() {
    const path = this.runtime.activePath;
    if (!path?.lastSegment) return null;
    const lastPt = path.lastSegment.point;

    if (this.previewLine?.lastSegment) {
      const vec = this.previewLine.lastSegment.point.subtract(lastPt);
      if (vec.length >= 0.001) return vec;
    }

    const cursorPt = this.runtime.lastMousePoint || this.lastCursorPoint;
    if (cursorPt) {
      const pt = this._resolveNextPoint(cursorPt, Boolean(this.runtime.isShiftPressed));
      const vec = pt.subtract(lastPt);
      if (vec.length >= 0.001) return vec;
    }
    return null;
  }

  _addVertex(pt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const path = this.runtime.activePath;
    const { logs } = CAD_CATALOG.tools.spline;

    if (!path) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
      this._beginActivePath(pt, null, { isSpline: true });
      this.redoVertices = [];
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    if (path.lastSegment && path.lastSegment.point.getDistance(pt) < 0.001) {
      this.logTagged(logs.samePoint);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
    path.add(pt);
    this._recomputeSpline({ closed: false });
    this.redoVertices = [];
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    const path = this.runtime.activePath;
    if (!path?.segments?.length) return false;

    const { logs } = CAD_CATALOG.tools.spline;

    if (path.segments.length === 1) {
      const removedPt = path.firstSegment.point.clone();
      this.redoVertices.push(removedPt.clone());
      path.remove();
      this.runtime.activePath = null;
      this.clearPreviews();
      this.runtime.hud.clear();
      this.logTagged(logs.undoStart({ coords: this.formatCoords(removedPt) }));
    } else {
      const undonePt = path.lastSegment.point.clone();
      this.redoVertices.push(undonePt);
      path.removeSegment(path.segments.length - 1);
      this._recomputeSpline({ closed: false });
      this.runtime.selectionRenderer.updateEntitiesStroke();
      this.logTagged(logs.undoVertex({ coords: this.formatCoords(path.lastSegment.point) }));
    }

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

    const { logs } = CAD_CATALOG.tools.spline;
    const restoredPt = this.redoVertices.pop();
    const path = this.runtime.activePath;

    if (!path?.segments?.length) {
      this._beginActivePath(restoredPt, null, { isSpline: true });
      this.logTagged(logs.redoStart({ coords: this.formatCoords(restoredPt) }));
    } else {
      path.add(restoredPt);
      this._recomputeSpline({ closed: false });
      this.runtime.selectionRenderer.updateEntitiesStroke();
      this.logTagged(logs.redoVertex({ coords: this.formatCoords(restoredPt) }));
    }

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

    const isShift = Boolean(event.event?.shiftKey);
    const pt = this._resolveNextPoint(event.point, isShift);
    this._addVertex(pt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse(Boolean(event.event?.shiftKey));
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
    const { logs } = CAD_CATALOG.tools.spline;
    const path = this.runtime.activePath;

    if (path && path.segments && path.segments.length >= 2 && path.length >= 0.001) {
      if (closed) {
        this._recomputeSpline({ closed: true });
      }
      this.runtime.activePath = null;
      this.commitNewEntity(path, 'Spline');
      this.logTagged(logs.created({
        name: path.name || 'Spline',
        vertexCount: path.segments.length,
        totalLength: path.length.toFixed(2),
        closed
      }));
      this.runtime.hud.clear();
      this.paper.view.update();
      this.completeTool();
      return;
    }

    this.runtime.activePath = null;
    if (path) path.remove();
    this.runtime.hud.clear();
    this.paper.view.update();
    this.exitToSelect();
  }

  onConfirmDefault() {
    if ((this.runtime.activePath?.segments?.length || 0) >= 2) {
      this._finishActivePath();
      return;
    }
    if (!this.runtime.activePath) {
      this.exitToSelect();
    }
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.spline;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: this.runtime.activePath?.lastSegment?.point || null,
      direction: () => this._getCursorDirection(),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.undo)) this.onUndo();
      else if (this._isOption(parsed, options.close)) this._finishActivePath({ closed: true });
      else if (this._isOption(parsed, options.finish)) this._finishActivePath();
      else if (options.mode && this._isOption(parsed, options.mode)) this._cycleSmoothMode();
      return true;
    }

    if (parsed.type === 'POINT') {
      this._addVertex(parsed.point);
      return true;
    }

    return false;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if ((key === 'Enter' || key === 'NumpadEnter') && (this.runtime.activePath?.segments?.length || 0) >= 2) {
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