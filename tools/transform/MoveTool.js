/**
 * tools/transform/MoveTool.js - Herramienta Mover con selección previa o interactiva y punto base explícito
 */

import { BaseTransformTool, hasExceededDragHold } from './BaseTransformTool.js';
import { MixedDragSession } from '../select/MixedDragSession.js';
import { TransformEntityCommand } from '../../services/commands/TransformCommands.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { CAD_THEME } from '../../config/cadTheme.js';

export class MoveTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'move', { allowSubElements: true });
    this.session = new MixedDragSession(cadService, cadRuntime);
    this._rectEditEntries = [];
    this._subElementDisplacementBand = null;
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
    this._clearRectEditSessions({ restore: false });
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

  _resolveRectDomain(ent) {
    if (!ent) return null;
    const domain =
      (ent.type === 'rectangle' ? ent : null) ||
      ent.data?.entity ||
      ent.paperItem?.data?.entity ||
      null;
    return domain?.type === 'rectangle' && typeof domain.beginRectEdit === 'function' ? domain : null;
  }

  _beginRectEditSessions(startPt) {
    this._clearRectEditSessions({ restore: false });
    const handledPaperItems = new Set();
    const selectedEnts = this.service?.selectedEntities || [];

    for (const rawEnt of selectedEnts) {
      const rectEnt = this._resolveRectDomain(rawEnt);
      if (rectEnt?.paperItem && rectEnt.beginRectEdit('move', null, startPt)) {
        this._rectEditEntries.push({ rectEnt, mode: 'move' });
        handledPaperItems.add(rectEnt.paperItem);
      }
    }

    const editingEnts = this.service?.editingEntities || [];
    for (const rawEnt of editingEnts) {
      const rectEnt = this._resolveRectDomain(rawEnt);
      const rectPaperItem = rectEnt?.paperItem;
      if (!rectEnt || !rectPaperItem || handledPaperItems.has(rectPaperItem)) continue;

      const hasHandlesOnRect = (this.service?.selectedHandles || []).some(
        (h) => h?.segment?.path === rectPaperItem
      );
      if (hasHandlesOnRect) continue;

      const rectSegs = (this.service?.selectedSegments || []).filter(
        (s) => s?.path === rectPaperItem
      );
      if (rectSegs.length === 0) continue;

      const pathSegs = rectPaperItem.segments || [];
      const selectedCurvesCount = Array.isArray(rectPaperItem.curves)
        ? rectPaperItem.curves.filter((c) => this.service.isSelectedCurve?.(c)).length
        : 0;

      const hasOppositePair =
        rectSegs.length === 2 &&
        pathSegs.indexOf(rectSegs[0]) >= 0 &&
        pathSegs.indexOf(rectSegs[1]) >= 0 &&
        ((pathSegs.indexOf(rectSegs[0]) + 2) % 4) === pathSegs.indexOf(rectSegs[1]);

      const hasConsecutiveEdgesOrMulti =
        selectedCurvesCount >= 2 || rectSegs.length >= 3;

      let mode = null;
      let target = null;

      if (hasOppositePair || hasConsecutiveEdgesOrMulti) {
        mode = 'move';
        target = { segment: rectSegs[0] };
      } else if (rectSegs.length === 1) {
        mode = 'vertex';
        target = { segment: rectSegs[0] };
      } else if (rectSegs.length === 2 && Array.isArray(rectPaperItem.curves)) {
        const matchingCurve = rectPaperItem.curves.find(
          (c) =>
            (c.segment1 === rectSegs[0] && c.segment2 === rectSegs[1]) ||
            (c.segment1 === rectSegs[1] && c.segment2 === rectSegs[0])
        );
        if (matchingCurve) {
          mode = 'edge';
          target = { curve: matchingCurve, segment: rectSegs[0] };
        }
      }

      if (mode && rectEnt.beginRectEdit(mode, target, startPt)) {
        this._rectEditEntries.push({ rectEnt, mode });
        handledPaperItems.add(rectPaperItem);
      }
    }
  }

  _updateRectEditSessions(targetPoint) {
    for (const { rectEnt } of this._rectEditEntries) {
      rectEnt.updateRectEdit(targetPoint);
    }
  }

  _commitRectEditSessions() {
    if (this._rectEditEntries.length === 0) return false;
    let committedAny = false;
    for (const { rectEnt } of this._rectEditEntries) {
      const initialState = rectEnt.getInitialRectTransformState?.();
      const finalState = rectEnt.getRectTransformState?.();
      const isValidSize = typeof rectEnt.hasValidDimensions === 'function' ? rectEnt.hasValidDimensions() : true;
      rectEnt.clearRectEdit?.();

      if (isValidSize && initialState && finalState) {
        const cmd = new TransformEntityCommand(this.service, rectEnt, initialState, finalState);
        this.service.executeCommand(cmd);
        committedAny = true;
      } else if (initialState) {
        rectEnt.applyTransformState(initialState);
      }
    }
    this._rectEditEntries = [];
    return committedAny;
  }

  _clearRectEditSessions({ restore = false } = {}) {
    for (const { rectEnt } of this._rectEditEntries) {
      const initialState = rectEnt.getInitialRectTransformState?.();
      rectEnt.clearRectEdit?.();
      if (restore && initialState) {
        rectEnt.applyTransformState(initialState);
      }
    }
    this._rectEditEntries = [];
  }

  _clearSubElementDisplacementBand() {
    if (this._subElementDisplacementBand) {
      this._subElementDisplacementBand.remove();
      this._subElementDisplacementBand = null;
     }
  }

  _clearVisualGuides() {
    this._clearSubElementDisplacementBand();
    super._clearVisualGuides();
  }

  _syncSubElementDisplacementBand() {
    if (this._rectEditEntries.length !== 1) {
      this._clearSubElementDisplacementBand();
      return;
    }

    const { rectEnt, mode } = this._rectEditEntries[0];
    const editSession = rectEnt?._editSession;
    const hudLayer = this.getHudLayer();
    const paperInst = this.paper;

    if (!editSession || !hudLayer || !paperInst) {
      this._clearSubElementDisplacementBand();
      return;
    }

    let fromPt = null;
    let toPt = null;

    if (mode === 'vertex') {
      fromPt = editSession.startPoints?.[editSession.vIdx] || null;
      toPt = rectEnt?.getEditedVertexPoint?.() || null;
      if (fromPt && this.basePoint && this.basePoint.getDistance(fromPt) < 1e-4) {
        this._clearSubElementDisplacementBand();
        return;
      }
    } else if (mode === 'edge') {
      const { i0, i1, startPoints } = editSession;
      const segs = rectEnt?.paperItem?.segments || [];
      if (startPoints?.[i0] && startPoints?.[i1] && segs[i0]?.point && segs[i1]?.point) {
        fromPt = startPoints[i0].add(startPoints[i1]).multiply(0.5);
        toPt = segs[i0].point.add(segs[i1].point).multiply(0.5);
      }
    }

    if (!fromPt || !toPt) {
      this._clearSubElementDisplacementBand();
      return;
    }

    const zoom = paperInst.view?.zoom || 1;
    const strokeWidth = (CAD_THEME.rubberBand?.strokeWidthPx ?? 1) / zoom;
    const dashArray = (CAD_THEME.rubberBand?.dashArrayPx || [6, 4]).map((v) => v / zoom);
    const strokeColor = this.runtime.hud?.resolveSelectionRubberBandColor?.() ||
      CAD_THEME.rubberBand?.strokeColor ||
      CAD_THEME.properties.customFallbackColor;

    if (!this._subElementDisplacementBand) {
      const line = new paperInst.Path.Line({
        from: fromPt,
        to: toPt,
        strokeColor,
        strokeWidth,
        dashArray,
        data: { isAuxiliary: true },
        insert: false
      });
      hudLayer.addChild(line);
      this._subElementDisplacementBand = line;
    } else {
      this._subElementDisplacementBand.segments[0].point = fromPt;
      this._subElementDisplacementBand.segments[1].point = toPt;
      this._subElementDisplacementBand.strokeColor = new paperInst.Color(strokeColor);
      this._subElementDisplacementBand.strokeWidth = strokeWidth;
      this._subElementDisplacementBand.dashArray = dashArray;
    }
  }

  _getSingleEdgeNormalDir() {
    if (this._rectEditEntries.length !== 1) return null;
    const entry = this._rectEditEntries[0];
    if (entry.mode !== 'edge') return null;
    return entry.rectEnt?._editSession?.normalDir || null;
  }

  _projectPointOntoSingleEdgeNormal(pt) {
    const normalDir = this._getSingleEdgeNormalDir();
    if (!normalDir || !this.basePoint || !pt) return pt;
    const proj = pt.subtract(this.basePoint).dot(normalDir);
    return this.basePoint.add(normalDir.multiply(proj));
  }

  _beginMoveFromBasePoint(pt, pointerEvent = null) {
    this.basePoint = pt.clone();
    this._beginDragHold(pointerEvent);
    this._beginRectEditSessions(this.basePoint);

    const excludedPaperItems = [];
    const extraIgnoreEntities = [];
    const extraIgnoreSegments = [];
    for (const { rectEnt, mode } of this._rectEditEntries) {
      const paperItem = rectEnt?.paperItem;
      if (!paperItem) continue;
      excludedPaperItems.push(paperItem);

      if (mode === 'move') {
        extraIgnoreEntities.push(paperItem);
      } else if (mode === 'edge' && rectEnt._editSession) {
        const segs = paperItem.segments || [];
        const { i0, i1 } = rectEnt._editSession;
        if (segs[i0]) extraIgnoreSegments.push(segs[i0]);
        if (segs[i1]) extraIgnoreSegments.push(segs[i1]);
      } else if (mode === 'vertex' && rectEnt._editSession) {
        const segs = paperItem.segments || [];
        const { vIdx, uIdx, vAdjIdx } = rectEnt._editSession;
        if (segs[vIdx]) extraIgnoreSegments.push(segs[vIdx]);
        if (segs[uIdx]) extraIgnoreSegments.push(segs[uIdx]);
        if (segs[vAdjIdx]) extraIgnoreSegments.push(segs[vAdjIdx]);
      }
    }

    this.session.begin(this.basePoint, pointerEvent, {
      excludeEntities: excludedPaperItems,
      extraIgnoreEntities,
      extraIgnoreSegments
    });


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

    const normalDir = this._getSingleEdgeNormalDir();
    if (normalDir) {
      const sign = vec.dot(normalDir) >= 0 ? 1 : -1;
      return normalDir.multiply(sign);
    }
    return vec;
  }

  _previewMoveTo(rawPoint, isShift = false) {
    if (!rawPoint || !this.basePoint) return;

    const isSingleEdgeMode = Boolean(this._getSingleEdgeNormalDir());
    const destPoint = this.session.resolveSnappedPoint(this.basePoint, rawPoint, isSingleEdgeMode ? false : isShift);

    if (this._rectEditEntries.length > 0) {
      this._updateRectEditSessions(destPoint);
      this._syncSubElementDisplacementBand();
    }
    this.session.applyDelta(destPoint.subtract(this.basePoint));

    this._refreshView();
    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(destPoint);
    }
  }

  _commitMoveAt(rawPoint, isShift = false, { snap = true } = {}) {
    if (!rawPoint || !this.basePoint) return;

    const isSingleEdgeMode = Boolean(this._getSingleEdgeNormalDir());
    const destPoint = snap
      ? this.session.resolveSnappedPoint(this.basePoint, rawPoint, isSingleEdgeMode ? false : isShift, { updateHud: false })
      : rawPoint;
    const effectiveDestPoint = this._getSingleEdgeNormalDir()
      ? this._projectPointOntoSingleEdgeNormal(destPoint)
      : destPoint;
    const delta = effectiveDestPoint.subtract(this.basePoint);

    if (delta.length < 0.001) {
      this.logTagged(CAD_CATALOG.tools.move.logs.samePoint);
      return;
    }

    if (this._rectEditEntries.length > 0) {
      this._updateRectEditSessions(destPoint);
      this._commitRectEditSessions();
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
      this._clearRectEditSessions({ restore: true });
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
      const isSingleEdgeMode = Boolean(this._getSingleEdgeNormalDir());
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
        const isSingleEdgeMode = Boolean(this._getSingleEdgeNormalDir());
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
      this._clearRectEditSessions({ restore: true });
    }
    this.session.reset();
    this._clearDragHold();
    this.basePoint = null;
    this.phase = 'SELECT_OBJECTS';

    this._refreshView();
  }
}