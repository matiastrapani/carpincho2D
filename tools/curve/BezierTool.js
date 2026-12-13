/**
 * tools/curve/BezierTool.js - Herramienta para dibujado de Curvas Bézier interactivas
 */

import { BaseTool } from '../BaseTool.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { BezierHandleController } from '../curve/helpers/BezierHandleController.js';

export class BezierTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('bezier', { defaultPromptKey: 'start' });
    this.previewLine = null;
    this.lastCursorPoint = null;
    this.redoSegments = [];
    this.handleCtrl = new BezierHandleController(this);
  }

  onActivate() {
    this.resetTool(true);
  }

  _getCurrentOptions() {
    const segCount = this.runtime.activePath?.segments?.length || 0;
    if (segCount === 0) return [];
    const { handle, symmetric, asymmetric, undo, close, finish } = CAD_CATALOG.tools.bezier.options;

    if (this.handleCtrl.isSettingHandle) {
      const opts = [];
      if (segCount > 1) {
      const modeOpt = this.handleCtrl.isAsymmetric ? asymmetric : symmetric;
        opts.push({ ...modeOpt, active: true });
      }
      opts.push({ ...undo, active: false });
      return opts;
    }

    const options = [
      { ...handle, active: false },
      { ...undo, active: false }
    ];
    if (segCount >= 2) {
      options.push({ ...close, active: false });
      options.push({ ...finish, active: false });
    }
    return options;
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.bezier;
    const segCount = this.runtime.activePath?.segments?.length || 0;
    if (segCount === 0) {
      this.setStep(prompts.start);
      return;
    }
    const prompt = this.handleCtrl.isSettingHandle ? prompts.handle : prompts.next;
    this.setStep(prompt, { options: this._getCurrentOptions() });
  }

  _resolveNextPoint(rawPoint, isShift) {
    const activePath = this.runtime.activePath;
    const lastSeg = activePath?.lastSegment || null;
    const fromPoint = lastSeg ? lastSeg.point : null;
    const disableFromPoint = Boolean(lastSeg && !lastSeg.handleOut.isZero());

    return this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint,
      isShift,
      excludeEntity: activePath,
      disableFromPoint
    });
  }

  _syncSegmentPreview(fromSeg, toPt) {
    const hudLayer = this.getHudLayer();
    const style = this.resolvePreviewStyle();
    if (!this.previewLine) {
      this.previewLine = new this.paper.Path({
        segments: [
          new this.paper.Segment(fromSeg.point.clone(), null, fromSeg.handleOut.clone()),
          new this.paper.Segment(toPt.clone())
        ],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    } else {
      this.previewLine.segments[0].point.set(fromSeg.point.x, fromSeg.point.y);
      this.previewLine.segments[0].handleOut.set(fromSeg.handleOut.x, fromSeg.handleOut.y);
      this.previewLine.segments[1].point.set(toPt.x, toPt.y);
      this.previewLine.segments[1].handleIn.set(0, 0);
    }
    Object.assign(this.previewLine, {
      strokeColor: style.color,
      strokeWidth: style.strokeWidth,
      dashArray: style.dashArray,
      opacity: style.opacity
    });
    if (this.previewLine.parent !== hudLayer) hudLayer.addChild(this.previewLine);
  }

  _refreshPreviewFromMouse(shiftOverride = null) {
    const path = this.runtime.activePath;
    const cursorPt = this.runtime.lastMousePoint || this.lastCursorPoint;
    const isShift = shiftOverride !== null ? shiftOverride : Boolean(this.runtime.isShiftPressed);
    this.runtime.hud.clear();

    if (this.handleCtrl.isSettingHandle && path?.lastSegment && cursorPt) {
      const originPt = path.lastSegment.point;
      const pt = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: originPt,
        isShift,
        excludeEntity: path
      });
      this.runtime.hud.updateHUD(pt);
      this.handleCtrl.previewTarget(path.lastSegment, pt);
      this.previewLine = this.syncLineGuide(this.previewLine, originPt, pt);
      this.runtime.hud.updateFeedbackLabels(originPt, pt);
    } else if (path && path.segments.length > 0 && cursorPt) {
      const lastPt = path.lastSegment.point;
      const pt = this._resolveNextPoint(cursorPt, isShift);
      this.runtime.hud.updateHUD(pt);
      this._syncSegmentPreview(path.lastSegment, pt);
      this.runtime.hud.updateFeedbackLabels(lastPt, pt);
    } else {
      if (cursorPt) this.runtime.hud.updateHUD(this._resolveNextPoint(cursorPt, isShift));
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
      const isShift = Boolean(this.runtime.isShiftPressed);
      const pt = this.handleCtrl.isSettingHandle
        ? this.runtime.resolveConstrainedPoint(cursorPt, { fromPoint: lastPt, isShift, excludeEntity: path })
        : this._resolveNextPoint(cursorPt, isShift);
      const vec = pt.subtract(lastPt);
      if (vec.length >= 0.001) return vec;
    }
    return null;
  }

  _addVertex(pt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const path = this.runtime.activePath;
    const { logs } = CAD_CATALOG.tools.bezier;

    if (!path) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
      this._beginActivePath(pt, null);
      this.redoSegments = [];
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
    this.redoSegments = [];
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    const path = this.runtime.activePath;
    if (this.handleCtrl.isSettingHandle) {
      this.handleCtrl.exit(path?.lastSegment, { restoreBackup: true, logCancel: true });
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }

    if (!path?.segments?.length) return false;
    const { logs } = CAD_CATALOG.tools.bezier;
    const lastSeg = path.lastSegment;
    const segData = {
      point: lastSeg.point.clone(),
      handleIn: lastSeg.handleIn.clone(),
      handleOut: lastSeg.handleOut.clone()
    };
    this.redoSegments.push(segData);

    if (path.segments.length === 1) {
      path.remove();
      this.runtime.activePath = null;
      this.clearPreviews();
      this.runtime.hud.clear();
      this.logTagged(logs.undoStart({ coords: this.formatCoords(segData.point) }));
    } else {
      path.removeSegment(path.segments.length - 1);
      this.handleCtrl.clearPreview();
      this.runtime.selectionRenderer.updateEntitiesStroke();
      this.logTagged(logs.undoVertex({ coords: this.formatCoords(path.lastSegment.point) }));
    }

    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
    return true;
  }

  onRedo() {
    if (this.handleCtrl.isSettingHandle || this.redoSegments.length === 0) {
      this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
      return true;
    }

    const { logs } = CAD_CATALOG.tools.bezier;
    const segData = this.redoSegments.pop();
    const path = this.runtime.activePath;

    if (!path?.segments?.length) {
      this._beginActivePath(segData.point, null);
      const firstSeg = this.runtime.activePath.firstSegment;
      firstSeg.handleIn = segData.handleIn;
      firstSeg.handleOut = segData.handleOut;
      this.logTagged(logs.redoStart({ coords: this.formatCoords(segData.point) }));
    } else {
      const addedSeg = path.add(new this.paper.Segment(segData.point, segData.handleIn, segData.handleOut));
      this.runtime.selectionRenderer.updateEntitiesStroke();
      this.logTagged(logs.redoVertex({ coords: this.formatCoords(addedSeg.point) }));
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
    const lastSeg = this.runtime.activePath?.lastSegment;

    if (this.handleCtrl.isSettingHandle && lastSeg) {
      const pt = this.runtime.resolveConstrainedPoint(event.point, {
        fromPoint: lastSeg.point,
        isShift,
        excludeEntity: this.runtime.activePath
      });
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));
      this.handleCtrl.commitTarget(lastSeg, pt);
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    this.handleCtrl.resetDragFlag();
    const pt = this._resolveNextPoint(event.point, isShift);
    this._addVertex(pt, { logInput: true });
  }

  onMouseDrag(event) {
    const lastSeg = this.runtime.activePath?.lastSegment;
    if (this.handleCtrl.isSettingHandle || !lastSeg) return;
    const isShift = Boolean(event.event?.shiftKey);
    this.runtime.hud.clear();
    const dragPt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: lastSeg.point,
      isShift,
      excludeEntity: this.runtime.activePath
    });

    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
    this.runtime.hud.updateHUD(dragPt);
    this.handleCtrl.onDragSegment(lastSeg, dragPt);
    this.runtime.hud.updateFeedbackLabels(lastSeg.point, dragPt, { force: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse(Boolean(event.event?.shiftKey));
  }

  onMouseUp() {
    if (this.handleCtrl.finishDrag(this.runtime.activePath?.lastSegment)) {
      this._refreshPreviewFromMouse();
    }
  }

  clearPreviews() {
    this.handleCtrl.clearPreview();
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
  }

  _finishActivePath({ closed = false } = {}) {
    this.handleCtrl.reset();
    this.clearPreviews();
    this.redoSegments = [];
    const { logs } = CAD_CATALOG.tools.bezier;
    const path = this.runtime.activePath;
    this.runtime.activePath = null;

    if (path && path.segments && path.segments.length >= 2 && path.length >= 0.001) {
      if (closed) {
        path.closed = true;
        if (path.firstSegment && !path.firstSegment.handleOut.isZero()) {
          path.firstSegment.handleIn = path.firstSegment.handleOut.multiply(-1);
        }
      } else {
        path.firstSegment?.handleIn.set(0, 0);
        path.lastSegment?.handleOut.set(0, 0);
      }
      this.commitNewEntity(path, 'Curva');
      this.logTagged(logs.created({
        name: path.name || 'Curva',
        vertexCount: path.segments.length,
        totalLength: path.length.toFixed(2),
        closed
      }));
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

  onConfirmDefault() {
    if (this.handleCtrl.isSettingHandle) {
      this.handleCtrl.exit(this.runtime.activePath?.lastSegment);
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }
    if ((this.runtime.activePath?.segments?.length || 0) >= 2) {
      this._finishActivePath();
      return;
    }
    if (!this.runtime.activePath) {
      this.exitToSelect();
    }
  }

  onCommandInput(rawInput) {
    const lastSeg = this.runtime.activePath?.lastSegment || null;
    const { options, logs } = CAD_CATALOG.tools.bezier;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: lastSeg ? lastSeg.point : null,
      direction: () => this._getCursorDirection(),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.handle) && this.handleCtrl.enter(lastSeg)) {
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, options.symmetric) || this._isOption(parsed, options.asymmetric)) {
        this.handleCtrl.toggleAsymmetric();
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      } else if (this._isOption(parsed, options.close)) {
        this._finishActivePath({ closed: true });
      } else if (this._isOption(parsed, options.finish)) {
        this._finishActivePath();
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.handleCtrl.isSettingHandle) {
        this.handleCtrl.commitTarget(lastSeg, parsed.point);
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else {
        this._addVertex(parsed.point);
      }
      return true;
    }

    return false;
  }

  resetTool(announce = false) {
    this.handleCtrl.reset();
    this.clearPreviews();
    this.redoSegments = [];
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Enter' || key === 'NumpadEnter') {
      if (this.handleCtrl.isSettingHandle) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        this.onConfirmDefault();
        return true;
      }
      if ((this.runtime.activePath?.segments?.length || 0) >= 2) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        this._finishActivePath();
        return true;
      }
    }
    return super.onKeyDown(event);
  }

  cancel() {
    this.handleCtrl.reset();
    this.clearPreviews();
    this.redoSegments = [];
    if (this.runtime.activePath) {
      this.runtime.activePath.remove();
      this.runtime.activePath = null;
    }
    this.runtime.hud.clear();
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.handleCtrl.isSettingHandle) {
      this.handleCtrl.exit(this.runtime.activePath?.lastSegment, { restoreBackup: true, logCancel: true });
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }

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