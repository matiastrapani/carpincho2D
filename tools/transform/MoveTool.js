/**
 * tools/transform/MoveTool.js - Herramienta Mover con selección previa o interactiva y punto base explícito
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { MixedDragSession } from '../select/MixedDragSession.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class MoveTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'move', { allowSubElements: true });
    this.session = new MixedDragSession(cadService, cadRuntime);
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

  _beginMoveFromBasePoint(pt, pointerEvent = null) {
    this.basePoint = pt.clone();
    this.session.begin(this.basePoint, pointerEvent);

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
    return vec.length >= 0.001 ? vec : null;
  }

  _previewMoveTo(rawPoint, isShift = false) {
    if (!rawPoint || !this.basePoint) return;

    const destPoint = this.session.resolveSnappedPoint(this.basePoint, rawPoint, isShift);
    this.session.applyDelta(destPoint.subtract(this.basePoint));

    this._refreshView();
    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(destPoint);
    }
  }

  _commitMoveAt(rawPoint, isShift = false, { snap = true } = {}) {
    if (!rawPoint || !this.basePoint) return;

    const destPoint = snap
      ? this.session.resolveSnappedPoint(this.basePoint, rawPoint, isShift, { updateHud: false })
      : rawPoint;
    const delta = destPoint.subtract(this.basePoint);

    if (delta.length < 0.001) {
      this.logTagged(CAD_CATALOG.tools.move.logs.samePoint);
      return;
    }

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
      const isShift = Boolean(event.event?.shiftKey);
      const destPt = this.session.resolveSnappedPoint(this.basePoint, event.point, isShift, {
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
      if (!this.session.hasExceededThreshold(event)) {
        return;
      }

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

      if (this.session.isConfirmed) {
        const targetPoint = event?.point || this.runtime?.lastMousePoint;
        const isShift = Boolean(event?.event?.shiftKey);
        const destPt = this.session.resolveSnappedPoint(this.basePoint, targetPoint, isShift, {
          updateHud: false
        });
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
        this._commitMoveAt(destPt, isShift, { snap: false });
        return;
      }

      this.session.isConfirmed = true;
      this._announceStep();
    }
  }

  cancel() {
    this._clearVisualGuides();
    this.selectionPhase.reset();

    if (this.phase === 'PICK_DEST_POINT') {
      this.session.restoreInitialState();
    }
    this.session.reset();
    this.basePoint = null;
    this.phase = 'SELECT_OBJECTS';

    this._refreshView();
  }
}