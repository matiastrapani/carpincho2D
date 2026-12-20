/**
 * tools/transform/MoveTool.js - Herramienta Mover con selección previa o interactiva y punto base explícito
 */

import { BaseTransformTool, hasExceededDragHold } from './BaseTransformTool.js';
import { MixedDragSession } from '../select/helpers/MixedDragSession.js';
import { MoveSubElementSession } from './helpers/MoveSubElementSession.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { CAD_THEME } from '../../config/cadTheme.js';

export class MoveTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'move', { allowSubElements: true });
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.subSession = new MoveSubElementSession(this);
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.move;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') {
      this.setStep(prompts.select, { options });
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.setStep(prompts.basePoint, { options });
      return;
    }
    this.setStep(prompts.destPoint, { options });
  }

  onActivate() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.session.reset();
    this.subSession.clear({ restore: false });
    this._clearDragHold();
    this.basePoint = null;
    this.lastCursorPoint = null;

    if (this._hasValidSelection()) {
      this._enterBasePointPhase();
    } else {
      this.phase = 'SELECT_OBJECTS';
      this.refreshCursorMode();
      this.selectionPhase.refreshSelectionVisuals();
    }
  }

  _clearVisualGuides() {
    this.subSession.clearVisualGuides();
    super._clearVisualGuides();
  }

  _beginMoveFromBasePoint(pt, pointerEvent = null) {
    this.basePoint = pt.clone();
    this._beginDragHold(pointerEvent);
    const sessionFilters = this.subSession.begin(this.basePoint);
    this.session.begin(this.basePoint, pointerEvent, sessionFilters);

    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(this.basePoint);
    }

    this.phase = 'PICK_DEST_POINT';
    this._announceStep();
  }

  _getCursorDirection() {
    if (!this.basePoint) return null;
    const cursorPt = this.runtime.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return null;

    const isShift = Boolean(this.runtime.isShiftPressed);
    const resolved = this.session.resolveSnappedPoint(this.basePoint, cursorPt, isShift, {
      updateHud: false
    });
    const vec = resolved.subtract(this.basePoint);
    if (vec.length < 0.001) return null;

    const normalDir = this.subSession.getSingleEdgeNormalDir();
    if (normalDir) {
      const sign = vec.dot(normalDir) >= 0 ? 1 : -1;
      return normalDir.multiply(sign);
    }
    return vec;
  }

  _previewMoveTo(rawPoint, isShift = false) {
    if (!rawPoint || !this.basePoint) return;

    const isSingleEdgeMode = Boolean(this.subSession.getSingleEdgeNormalDir());
    const destPoint = this.session.resolveSnappedPoint(
      this.basePoint,
      rawPoint,
      isSingleEdgeMode ? false : isShift,
      { updateHud: false }
    );
    const delta = destPoint.subtract(this.basePoint);

    this.subSession.update(destPoint, delta);
    this.session.applyDelta(delta);

    const hasInvalidParametric = this.subSession.hasInvalidParametricSolution();
    const baseRbColor = hasInvalidParametric
      ? (CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444')
      : this.runtime.hud?.resolveSelectionRubberBandColor?.();

    this.runtime.hud?.updateHUD?.(destPoint);
    this.runtime.hud?.updateDragRubberBand?.(this.basePoint, destPoint, { color: baseRbColor });
    this.runtime.hud?.updateFeedbackLabels?.(this.basePoint, destPoint, { color: baseRbColor });
    this.subSession.syncParametricHudFeedback(delta);

    this._refreshView();
    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(destPoint);
    }
  }

  _commitMoveAt(rawPoint, isShift = false, { snap = true } = {}) {
    if (!rawPoint || !this.basePoint) return;

    const isSingleEdgeMode = Boolean(this.subSession.getSingleEdgeNormalDir());
    const destPoint = snap
      ? this.session.resolveSnappedPoint(this.basePoint, rawPoint, isSingleEdgeMode ? false : isShift, { updateHud: false })
      : rawPoint;
    const effectiveDestPoint = isSingleEdgeMode
      ? this.subSession.projectPointOntoSingleEdgeNormal(this.basePoint, destPoint)
      : destPoint;
    const delta = effectiveDestPoint.subtract(this.basePoint);

    if (delta.length < 0.001) {
      this.logTagged(CAD_CATALOG.tools.move.logs.samePoint);
      return;
    }

    this.subSession.commit(destPoint, delta);
    this.session.applyDelta(delta);
    this.session.commitMoveCommand({ skipTargetLog: true });
    this.session.reset();
    this._clearVisualGuides();

    this.basePoint = null;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  onUndo() {
    if (this.phase === 'PICK_DEST_POINT') {
      this.session.restoreInitialState();
      this.session.reset();
      this.subSession.clear({ restore: true });
      this.logTagged(CAD_CATALOG.tools.move.logs.undoBasePoint);
      this._enterBasePointPhase();
      return true;
    }
    return false;
  }

  onConfirmDefault() {
    const { logs } = CAD_CATALOG.tools.move;
    if (this.phase === 'SELECT_OBJECTS') {
      if (this._hasValidSelection()) {
        this._enterBasePointPhase();
      } else {
        this.logTagged(logs.needSelection);
      }
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.logTagged(logs.needBasePoint);
      return;
    }
    if (this.phase === 'PICK_DEST_POINT') {
      this.logTagged(logs.samePoint);
    }
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.move;
    const isDestPhase = this.phase === 'PICK_DEST_POINT' && Boolean(this.basePoint);
    const needStartMsg = this.phase === 'SELECT_OBJECTS' ? logs.needSelection : logs.needBasePoint;

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: isDestPhase ? this.basePoint : null,
      direction: () => this._getCursorDirection(),
      logs: {
        needStart: needStartMsg,
        invalidDistance: logs.invalidDistance,
        needDirection: logs.needDirection
      }
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.cancel)) {
        this._handleCancelOption();
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.phase === 'SELECT_OBJECTS') {
        this.logTagged(logs.needSelection);
      } else if (this.phase === 'PICK_BASE_POINT') {
        this._beginMoveFromBasePoint(parsed.point);
      } else if (this.phase === 'PICK_DEST_POINT') {
        this._commitMoveAt(parsed.point, false, { snap: false });
      }
      return true;
    }

    return false;
  }

  onMouseDown(event) {
    if (!event || (event.event && (event.event.button === 2 || event.event.which === 3 || event.event.button !== 0))) {
      return;
    }

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDown(event);
      return;
    }

    if (this.phase === 'PICK_BASE_POINT') {
      const pickedBase = this._resolveBaseOsnapPoint(event.point);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pickedBase));
      this._beginMoveFromBasePoint(pickedBase, event.event || null);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint) {
      this._clearDragHold();
      const isShift = Boolean(event.event?.shiftKey);
      const isSingleEdgeMode = Boolean(this.subSession.getSingleEdgeNormalDir());
      const destPt = this.session.resolveSnappedPoint(this.basePoint, event.point, isSingleEdgeMode ? false : isShift, {
        updateHud: false
      });
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
      this._commitMoveAt(destPt, isShift, { snap: false });
    }
  }

  onMouseMove(event) {
    if (!event?.point) return;

    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseMove(event);
      return;
    }

    if (this.phase === 'PICK_BASE_POINT') {
      this._resolveBaseOsnapPoint(event.point);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint) {
      const isShift = Boolean(event.event?.shiftKey);
      this._previewMoveTo(event.point, isShift);
    }
  }

  onMouseDrag(event) {
    if (!event?.point) return;

    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDrag(event);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint) {
      const nativeEvt = event?.event;
      if (!this._dragHoldTime || !hasExceededDragHold(this._dragHoldClient, this._dragHoldTime, nativeEvt)) {
        return;
      }
      this.session.isConfirmed = true;

      const isShift = Boolean(event.event?.shiftKey);
      this._previewMoveTo(event.point, isShift);
    }
  }

  onMouseUp(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseUp(event);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint) {
      if (event?.event && event.event.button !== undefined && event.event.button !== 0) {
        return;
      }

      const nativeEvt = event?.event;
      if (this._dragHoldTime && this._consumeDragHold(nativeEvt)) {
        const targetPoint = event?.point || this.runtime?.lastMousePoint;
        const isShift = Boolean(nativeEvt?.shiftKey);
        const isSingleEdgeMode = Boolean(this.subSession.getSingleEdgeNormalDir());
        const destPt = this.session.resolveSnappedPoint(this.basePoint, targetPoint, isSingleEdgeMode ? false : isShift, {
          updateHud: false
        });
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
        this._commitMoveAt(destPt, isShift, { snap: false });
        return;
      }

      this.session.isConfirmed = false;
      this._announceStep();
    }
  }

  cancel() {
    this._clearVisualGuides();
    this.selectionPhase.reset();

    if (this.phase === 'PICK_DEST_POINT') {
      this.session.restoreInitialState();
      this.subSession.clear({ restore: true });
    }
    this.session.reset();
    this._clearDragHold();
    this.basePoint = null;
    this.phase = 'SELECT_OBJECTS';

    this._refreshView();
  }
}