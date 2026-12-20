/**
 * tools/transform/BaseTransformTool.js - Clase base para herramientas de transformación con selección previa y punto base
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export const DRAG_HOLD_THRESHOLDS = {
  minHoldMs: 280,
  minDistancePx: 8,
  slowHoldMs: 420,
  slowDistancePx: 4
};

export function hasExceededDragHold(startClient, startTime, nativeEvent, fallbackDistPx = null) {
  if (!startTime) return false;
  const elapsedMs = Date.now() - startTime;
  const distPx = startClient && nativeEvent && typeof nativeEvent.clientX === 'number'
    ? Math.hypot(nativeEvent.clientX - startClient.x, nativeEvent.clientY - startClient.y)
    : fallbackDistPx;

  if (distPx === null || distPx === undefined) return false;

  return (elapsedMs >= DRAG_HOLD_THRESHOLDS.minHoldMs && distPx >= DRAG_HOLD_THRESHOLDS.minDistancePx) ||
    (elapsedMs >= DRAG_HOLD_THRESHOLDS.slowHoldMs && distPx >= DRAG_HOLD_THRESHOLDS.slowDistancePx);
}

export class BaseTransformTool extends BaseTool {
  constructor(cadService, cadRuntime, toolId, { allowSubElements = false } = {}) {
    super(cadService, cadRuntime);
    if (!cadService || !cadRuntime) {
      throw new Error(`${this.constructor.name} requiere instancias válidas de cadService y cadRuntime.`);
    }

    this.toolId = toolId;
    this.allowSubElements = Boolean(allowSubElements);
    this.initFromCatalog(toolId, { defaultPromptKey: 'select' });

    this.preservesSelection = 'all';
    this.preservesEditMode = allowSubElements;
    this.clearsHudOnActivate = true;
    this.highlightGripsOnSelect = true;
    this.runtime?.rectCornerRadiusSession?.clear?.();

    const displayName = CAD_CATALOG.tools[toolId]?.displayName || '';
    this.selectionPhase = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: displayName,
      allowSubElements: this.allowSubElements,
      setPrompt: (text) => this._setStepFromSelectionPrompt(text),
      onRefresh: () => this._refreshView()
    });

    this.phase = 'SELECT_OBJECTS';
    this.basePoint = null;
    this.lastCursorPoint = null;
    this._dragHoldClient = null;
    this._dragHoldTime = 0;
  }

  _beginDragHold(nativeEvent = null) {
    if (nativeEvent && typeof nativeEvent.clientX === 'number') {
      this._dragHoldClient = { x: nativeEvent.clientX, y: nativeEvent.clientY };
      this._dragHoldTime = Date.now();
    } else {
      this._clearDragHold();
    }
  }

  _clearDragHold() {
    this._dragHoldClient = null;
    this._dragHoldTime = 0;
  }

  _consumeDragHold(nativeEvent = null, fallbackDistPx = null) {
    const exceeded = hasExceededDragHold(
      this._dragHoldClient,
      this._dragHoldTime,
      nativeEvent,
      fallbackDistPx
    );
    this._clearDragHold();
    return exceeded;
  }

  getCursorMode() {
    return this.phase === 'SELECT_OBJECTS' ? 'pick' : 'draw';
  }

  _getCatalogEntry() {
    return CAD_CATALOG.tools[this.toolId] || {};
  }

  _setStepFromSelectionPrompt(rawText) {
    const entry = this._getCatalogEntry();
    const prefix = entry.displayName ? new RegExp(`^${entry.displayName}\\s*[—:-]\\s*`, 'i') : null;
    const clean = String(rawText || '')
      .replace(prefix || /^/, '')
      .replace(/:\s*$/, '')
      .trim();

    this.setStep(clean || entry.prompts?.select || '', {
      options: this._getCurrentOptions()
    });
  }

  _getCurrentOptions() {
    const cancelOpt = this._getCatalogEntry().options?.cancel;
    return cancelOpt ? [{ ...cancelOpt, active: false }] : [];
  }

  _refreshView() {
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this.runtime.selectionRenderer.renderBezierHandles();
    const paperInst = this.paper;
    if (paperInst?.view) {
      paperInst.view.update();
    }
  }

  _hasValidSelection() {
    return this.selectionPhase.hasValidSelection();
  }

  _getSelectionSummary() {
    const entities = this.service.selectedEntities || [];
    if (entities.length === 1) {
      return entities[0]?.name || entities[0]?.data?.name || '1 entidad';
    }
    if (entities.length > 1) {
      return `${entities.length} entidades`;
    }

    if (this.allowSubElements) {
      const segments = this.service.selectedSegments || [];
      if (segments.length > 0) {
        return segments.length === 1 ? '1 nodo' : `${segments.length} nodos`;
      }

      const handles = this.service.selectedHandles || [];
      if (handles.length > 0) {
        return handles.length === 1 ? '1 tirador' : `${handles.length} tiradores`;
      }

      const grips = this.service.selectedParametricGrips || [];
      if (grips.length > 0) {
        const hasWholeCircle = grips.length >= 2 || grips.some((g) => g?.gripId === 'center');
        if (hasWholeCircle) {
          const uniqueDomains = Array.from(new Set(grips.map((g) => g?.entity).filter(Boolean)));
          if (uniqueDomains.length === 1) {
            return uniqueDomains[0]?.name || uniqueDomains[0]?.data?.name || '1 entidad';
          }
          return `${uniqueDomains.length} entidades`;
        }
        return '1 grip';
      }
    }

    return '1 entidad';
  }

  _enterBasePointPhase() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.phase = 'PICK_BASE_POINT';
    this.basePoint = null;
    this.refreshCursorMode();
    this._refreshView();

    const summary = this._getSelectionSummary();
    const emitInsideGroup = () => {
      const cm = this.runtime?.consoleManager;
      if (cm && !cm.hasActiveCommandGroup?.()) {
        cm.beginCommandGroup();
      }
      this.logTagged(summary);
      this._announceStep();
    };

    if (this.runtime?.isChangingTool) {
      queueMicrotask(emitInsideGroup);
    } else {
      emitInsideGroup();
    }
  }

  _resolveBaseOsnapPoint(rawPoint) {
    const resolved = this.runtime.resolveConstrainedPoint(rawPoint);
    return resolved || rawPoint;
  }

  _resolveRectDomain(ent) {
    if (!ent) return null;
    const domain =
      (ent.type === 'rectangle' ? ent : null) ||
      ent.data?.entity ||
      ent.paperItem?.data?.entity ||
      null;
    return domain?.type === 'rectangle' && typeof domain.beginRectEdit === 'function' ? domain : null;
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _resolveSelectionGuideColor() {
    return this.runtime.hud?.resolveSelectionRubberBandColor?.() || null;
  }

  _resolveTargetPoint(rawPoint, isShift = false, { updateHud = true, osnapContext = null } = {}) {
    const resolved = this.runtime.resolveConstrainedPoint(rawPoint, {
      ...(osnapContext || {}),
      fromPoint: this.basePoint,
      isShift
    });
    const pt = resolved || rawPoint;
    if (updateHud && this.basePoint && pt) {
      this.runtime.hud?.updateDragRubberBand?.(this.basePoint, pt);
      this.runtime.hud?.updateFeedbackLabels?.(this.basePoint, pt);
    }
    return pt;
  }

  _getCursorDirection() {
    if (!this.basePoint) return null;
    const cursorPt = this.runtime.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return null;

    const isShift = Boolean(this.runtime.isShiftPressed);
    const resolved = this._resolveTargetPoint(cursorPt, isShift, { updateHud: false });
    const vec = resolved.subtract(this.basePoint);
    return vec.length >= 0.001 ? vec : null;
  }

  _clearVisualGuides() {
    if (typeof this.runtime.clearPivotMarker === 'function') {
      this.runtime.clearPivotMarker();
    }
    if (typeof this.runtime.hud?.clearDragRubberBand === 'function') {
      this.runtime.hud.clearDragRubberBand();
    }
    if (typeof this.runtime.hud?.clearSnapMarker === 'function') {
      this.runtime.hud.clearSnapMarker();
    }
    if (typeof this.runtime.hud?.hideFeedbackLabels === 'function') {
      this.runtime.hud.hideFeedbackLabels();
    }
  }

  _handleCancelOption() {
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
    } else {
      this.cancel();
      this.exitToSelect();
    }
  }

  onKeyDown(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      const handled = this.selectionPhase.onKeyDown(event, {
        onConfirm: () => this._enterBasePointPhase()
      });
      if (handled) return true;
    }

    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.selectionPhase.isMenuOpen()) {
      this.selectionPhase.closeMenu();
      return true;
    }

    if (this.phase === 'SELECT_OBJECTS' && this._hasValidSelection()) {
      this._enterBasePointPhase();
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

  cleanup() {
    this.selectionPhase.cleanup();
    this.cancel();
    super.cleanup();
  }
}
