/**
 * tools/measure/DistanceTool.js - Herramienta de consulta de distancia, deltas y ángulo entre dos puntos
 */

import { BaseTool } from '../BaseTool.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class DistanceTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('distance', { defaultPromptKey: 'start' });
    this.preservesSelection = 'all';
    this.preservesEditMode = true;
    this.startPoint = null;
    this.previewLine = null;
    this.lastCursorPoint = null;
  }

  onActivate() {
    this.resetMeasurement(true);
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.distance.prompts;
    this.setStep(this.startPoint ? prompts.end : prompts.start);
  }

  _computeMetrics(fromPt, toPt) {
    const { length: distance, dx, dy, angleDeg } = this.computeSegmentMetrics(fromPt, toPt);
    return { distance, dx, dy, angleDeg };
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
      this.previewLine = this.syncLineGuide(this.previewLine, this.startPoint, pt);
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

    if (this.previewLine?.lastSegment) {
      const vec = this.previewLine.lastSegment.point.subtract(this.startPoint);
      if (vec.length >= 0.001) return vec;
    }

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

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _advanceToPoint(targetPt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.distance.logs;

    if (!this.startPoint) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));
      this.startPoint = targetPt.clone();
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    if (this.startPoint.getDistance(targetPt) < 1e-9) {
      this.logTagged(logs.samePoint);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));

    const { distance, dx, dy, angleDeg } = this._computeMetrics(this.startPoint, targetPt);

    this.logTaggedResult(logs.measured({
      distance: this._formatHighPrecision(distance),
      dx: this._formatHighPrecision(dx),
      dy: this._formatHighPrecision(dy),
      angle: this._formatHighPrecision(angleDeg)
    }));

    this.resetMeasurement(false);
    this.completeTool();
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
      this.previewLine = this.syncLineGuide(this.previewLine, this.startPoint, pt);
      this.runtime.hud.updateFeedbackLabels(this.startPoint, pt);
    }
  }

  _finishOrCancel() {
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return;
    }
    this.resetMeasurement(false);
    this.exitToSelect();
  }

  onConfirmDefault() {
    this._finishOrCancel();
  }

  onCommandInput(rawInput) {
    const logs = CAD_CATALOG.tools.distance.logs;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      referencePoint: this.startPoint,
      direction: () => this._getCursorDirection(),
      numberAsDistance: Boolean(this.startPoint),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'POINT') {
      this._advanceToPoint(parsed.point);
      return true;
    }

    this.logTagged(logs.invalidCoords);
    return true;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Enter' || key === 'NumpadEnter') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this._finishOrCancel();
      return true;
    }
    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();
    this._finishOrCancel();
    return true;
  }

  clearPreviews() {
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
  }

  resetMeasurement(announce = false) {
    this.clearPreviews();
    this.startPoint = null;
    this.lastCursorPoint = null;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
  }

  cancel() {
    this.resetMeasurement(false);
  }
}