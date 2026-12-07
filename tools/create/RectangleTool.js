/**
 * tools/create/RectangleTool.js - Herramienta de dibujado de rectángulos por esquinas opuestas
 */

import { BaseTool } from '../BaseTool.js';
import { AddRectangleCommand } from '../../services/commands/cadCommands.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class RectangleTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('rectangle', { defaultPromptKey: 'start' });
    this.startPoint = null;
    this.previewRect = null;
    this.lastCursorPoint = null;
    this.hasCreatedInSession = false;
  }

  onActivate() {
    this.hasCreatedInSession = false;
    this.resetTool(true);
  }

  _getCurrentOptions() {
    if (!this.startPoint) return [];
    const optsMeta = CAD_CATALOG.tools.rectangle.options;
    return [{ ...optsMeta.undo, active: false }];
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.rectangle.prompts;
    if (!this.startPoint) {
      this.setStep(prompts.start);
      return;
    }
    this.setStep(prompts.corner, { options: this._getCurrentOptions() });
  }

  _syncRectangleGuide(fromPt, toPt) {
    const hudLayer = this.getHudLayer();
    const width = Math.abs(toPt.x - fromPt.x);
    const height = Math.abs(toPt.y - fromPt.y);
    const valid = width >= 0.001 && height >= 0.001;
    const style = this.resolvePreviewStyle({ valid });

    if (this.previewRect) {
      this.previewRect.remove();
      this.previewRect = null;
    }

    const rect = new this.paper.Path.Rectangle({
      from: [fromPt.x, fromPt.y],
      to: [toPt.x, toPt.y],
      guide: true,
      data: { isAuxiliary: true },
      insert: false
    });

    hudLayer.addChild(rect);
    rect.visible = true;
    rect.strokeColor = style.color;
    rect.strokeWidth = style.strokeWidth;
    rect.dashArray = style.dashArray;
    rect.opacity = style.opacity;

    this.previewRect = rect;
    return rect;
  }

  _refreshPreviewFromMouse() {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;

    if (this.startPoint && cursorPt) {
      this.runtime.hud.clear();
      const pt = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: this.startPoint,
        isShift: Boolean(this.runtime.isShiftPressed),
        selectedPointsCoords: [this.startPoint]
      });

      this.runtime.hud.updateHUD(pt);
      this._syncRectangleGuide(this.startPoint, pt);
      this.runtime.hud.updateFeedbackLabels(this.startPoint, pt);
      this.paper.view.update();
      return;
    }

    this.clearPreviews();
    this.runtime.hud.clear();
    this.paper.view.update();
  }

  _getCursorDirection() {
    if (!this.startPoint) return null;

    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (cursorPt) {
      const constrained = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: this.startPoint,
        isShift: Boolean(this.runtime.isShiftPressed)
      });
      const vec = constrained.subtract(this.startPoint);
      if (vec.length >= 0.001) return vec;
    }

    return null;
  }

  _advanceToPoint(targetPt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.rectangle.logs;

    if (!this.startPoint) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));
      this.startPoint = targetPt.clone();
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    if (this.startPoint.getDistance(targetPt) < 0.001) {
      this.logTagged(logs.samePoint);
      return;
    }

    const width = Math.abs(targetPt.x - this.startPoint.x);
    const height = Math.abs(targetPt.y - this.startPoint.y);
    if (width < 0.001 || height < 0.001) {
      this.logTagged(logs.zeroDimension);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));

    const rectItem = this.service.createRectangleEntity(this.startPoint, targetPt);
    if (rectItem) {
      this.commitNewEntity(rectItem, 'Rectángulo', AddRectangleCommand);
      this.hasCreatedInSession = true;
      this.logTagged(logs.created({
        name: rectItem.name || 'Rectángulo',
        width: width.toFixed(2),
        height: height.toFixed(2)
      }));
    }

    if (this.startPoint) {
      this.service.suppressOsnapUntilLeave?.(this.startPoint);
    }
    this.resetTool(true);
  }

  _finishTool() {
    if (this.startPoint) {
      this.service.suppressOsnapUntilLeave?.(this.startPoint);
    }
    this.hasCreatedInSession = false;
    this.completeTool();
  }

  onConfirmDefault() {
    if (this.hasCreatedInSession && !this.startPoint) {
      this._finishTool();
      return;
    }
    this.startPoint = null;
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    if (!this.startPoint) return false;
    const logs = CAD_CATALOG.tools.rectangle.logs;
    const removedPt = this.startPoint;
    this.startPoint = null;
    this.clearPreviews();
    this.runtime.hud.clear();
    this.logTagged(logs.undoStart({ coords: this.formatCoords(removedPt) }));
    this._announceStep();
    this.paper.view.update();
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
    const pt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: this.startPoint,
      isShift,
      selectedPointsCoords: this.startPoint ? [this.startPoint] : null
    });

    this._advanceToPoint(pt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    this.runtime.hud.clear();
    const isShift = event.event ? Boolean(event.event.shiftKey) : false;
    const pt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: this.startPoint,
      isShift,
      selectedPointsCoords: this.startPoint ? [this.startPoint] : null
    });

    this.runtime.hud.updateHUD(pt);

    if (this.startPoint) {
      this._syncRectangleGuide(this.startPoint, pt);
      this.runtime.hud.updateFeedbackLabels(this.startPoint, pt);
    }
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.rectangle.options;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: this.startPoint,
      direction: () => this._getCursorDirection(),
      logs: CAD_CATALOG.tools.rectangle.logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, optsMeta.undo)) this.onUndo();
      return true;
    }

    if (parsed.type === 'POINT') {
      this._advanceToPoint(parsed.point);
      return true;
    }

    return false;
  }

  clearPreviews() {
    if (this.previewRect) {
      this.previewRect.remove();
      this.previewRect = null;
    }
  }

  resetTool(announce = false) {
    this.clearPreviews();
    this.startPoint = null;
    this.lastCursorPoint = null;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
    this.refreshUndoRedoUI();
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.hasCreatedInSession && !this.startPoint) {
      this._finishTool();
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

  cancel() {
    if (this.startPoint) {
      this.service.suppressOsnapUntilLeave?.(this.startPoint);
    }
    this.hasCreatedInSession = false;
    this.resetTool(false);
  }
}