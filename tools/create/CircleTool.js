/**
 * tools/create/CircleTool.js - Herramienta de Creación de Círculo (Centro/Radio, 2 Puntos, 3 Puntos)
 */

import { BaseTool } from '../BaseTool.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MODE_BY_TOOL = {
  circle: 'center',
  circle_2pt: '2pt',
  circle_3pt: '3pt'
};

const MODE_LABELS = {
  center: 'Centro y radio',
  '2pt': 'Por 2 puntos',
  '3pt': 'Por 3 puntos'
};

export class CircleTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('circle', { defaultPromptKey: 'center' });
    this.creationMode = 'center';
    this.points = [];
    this.lastRadius = null;
    this.previewCircle = null;
    this.previewRadiusLine = null;
    this._unitCircleSegments = null;
    this.lastCursorPoint = null;
    this._suppressInvalidAnchor = null;
    this.hasCreatedInSession = false;
    this.setToolOption('isDiameterMode', false);
  }

  get commandName() {
    const toolId = this.runtime?.currentToolMode;
    const entry = CAD_CATALOG.tools[toolId] || CAD_CATALOG.tools.circle;
    return (entry?.displayName || 'CÍRCULO').toUpperCase();
  }

  set commandName(_val) {}

  get isDiameterMode() {
    return Boolean(this.getToolOption('isDiameterMode', false));
  }

  set isDiameterMode(value) {
    this.setToolOption('isDiameterMode', Boolean(value));
  }

  _resolveInitialMode() {
    return MODE_BY_TOOL[this.runtime?.currentToolMode] || 'center';
  }

  onActivate() {
    this.creationMode = this._resolveInitialMode();
    this.hasCreatedInSession = false;
    this.resetTool(true);
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.circle.options;
    if (this.points.length === 0) {
      const list = [];
      if (this.creationMode !== 'center') list.push({ ...optsMeta.centerMode, active: false });
      if (this.creationMode !== '2pt') list.push({ ...optsMeta.twoPtMode, active: false });
      if (this.creationMode !== '3pt') list.push({ ...optsMeta.threePtMode, active: false });
      return list;
    }
    if (this.creationMode === 'center') {
      return this.isDiameterMode
        ? [{ ...optsMeta.radius, active: false }]
        : [{ ...optsMeta.diameter, active: false }];
    }
    return [{ ...optsMeta.undo, active: false }];
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.circle.prompts;
    const options = this._getCurrentOptions();

    if (this.points.length === 0) {
      const key = this.creationMode === '2pt'
        ? 'twoPtStart'
        : this.creationMode === '3pt'
          ? 'threePtFirst'
          : 'center';
      this.setStep(prompts[key], { options });
      return;
    }

    if (this.creationMode === 'center') {
      const hasDefault = this.lastRadius !== null && this.lastRadius > 0.001;
      const defaultValue = hasDefault
        ? (this.isDiameterMode ? (this.lastRadius * 2).toFixed(2) : this.lastRadius.toFixed(2))
        : null;
      const instruction = this.isDiameterMode ? prompts.diameter : prompts.radius;
      this.setStep(instruction, { defaultValue, options });
      return;
    }

    if (this.creationMode === '2pt') {
      this.setStep(prompts.twoPtEnd, { options });
      return;
    }

    const key = this.points.length === 1 ? 'threePtSecond' : 'threePtThird';
    this.setStep(prompts[key], { options });
  }

  _ensurePreviewItems() {
    const hudLayer = this.getHudLayer();

    if (!this.previewCircle) {
      this.previewCircle = new this.paper.Path.Circle({
        center: [0, 0],
        radius: 1,
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });

      this._unitCircleSegments = this.previewCircle.segments.map((seg) => ({
        px: seg.point.x,
        py: seg.point.y,
        ix: seg.handleIn.x,
        iy: seg.handleIn.y,
        ox: seg.handleOut.x,
        oy: seg.handleOut.y
      }));
    }

    if (!this.previewRadiusLine) {
      this.previewRadiusLine = new this.paper.Path.Line({
        from: [0, 0],
        to: [0, 0],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }

    if (this.previewCircle.parent !== hudLayer) hudLayer.addChild(this.previewCircle);
    if (this.previewRadiusLine.parent !== hudLayer) hudLayer.addChild(this.previewRadiusLine);
  }

  _computeCircumcircle(p1, p2, p3) {
    const d = 2 * (p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y));
    if (Math.abs(d) < 1e-8) return null;

    const p1Sq = p1.x * p1.x + p1.y * p1.y;
    const p2Sq = p2.x * p2.x + p2.y * p2.y;
    const p3Sq = p3.x * p3.x + p3.y * p3.y;

    const ux = (p1Sq * (p2.y - p3.y) + p2Sq * (p3.y - p1.y) + p3Sq * (p1.y - p2.y)) / d;
    const uy = (p1Sq * (p3.x - p2.x) + p2Sq * (p1.x - p3.x) + p3Sq * (p2.x - p1.x)) / d;
    const center = new this.paper.Point(ux, uy);
    const radius = center.getDistance(p1);
    if (!Number.isFinite(radius) || radius <= 0.001 || radius > 1e7) return null;

    return { center, radius };
  }

  _syncCircleAndLineGuide({ center = null, radius = 0, lineFrom = null, lineTo = null, valid = true } = {}) {
    this._ensurePreviewItems();
    const style = this.resolvePreviewStyle({ valid });
    const showCircle = Boolean(center) && radius > 1e-6;

    this.previewCircle.visible = showCircle;
    if (showCircle) {
      const cx = center.x;
      const cy = center.y;
      this.previewCircle.segments.forEach((seg, idx) => {
        const u = this._unitCircleSegments[idx];
        seg.point.set(cx + u.px * radius, cy + u.py * radius);
        seg.handleIn.set(u.ix * radius, u.iy * radius);
        seg.handleOut.set(u.ox * radius, u.oy * radius);
      });
      this.previewCircle.strokeColor = style.color;
      this.previewCircle.strokeWidth = style.strokeWidth;
      this.previewCircle.dashArray = style.dashArray;
      this.previewCircle.opacity = style.opacity;
    }

    if (lineFrom && lineTo) {
      this.previewRadiusLine.visible = true;
      this.previewRadiusLine.segments[0].point.set(lineFrom.x, lineFrom.y);
      this.previewRadiusLine.segments[1].point.set(lineTo.x, lineTo.y);
      this.previewRadiusLine.strokeColor = style.color;
      this.previewRadiusLine.strokeWidth = style.strokeWidth;
      this.previewRadiusLine.dashArray = style.dashArray;
      this.previewRadiusLine.opacity = style.opacity;
    } else {
      this.previewRadiusLine.visible = false;
    }
  }

  _resolvePointerTarget(rawPoint, isShift = false) {
    if (this.points.length === 0) {
      return this.runtime.resolveConstrainedPoint(rawPoint);
    }
    if (this.creationMode === 'center') {
      return this.runtime.resolveConstrainedPoint(rawPoint, {
        fromPoint: this.points[0],
        isShift,
        osnapMode: 'circleRadius'
      });
    }
    if (this.creationMode === '3pt' && this.points.length === 2) {
      return this.runtime.resolveConstrainedPoint(rawPoint, {
        fromPoint: null,
        disableFromPoint: true,
        isShift: false
      });
    }
    return this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: this.points[0],
      isShift,
      selectedPointsCoords: [this.points[0]]
    });
  }

  _shouldSuppressInvalidVisual(resolvedPt) {
    if (!this._suppressInvalidAnchor || !resolvedPt) return false;
    const zoom = this.paper?.view?.zoom || 1;
    const leaveThreshold = 14 / zoom;
    if (resolvedPt.getDistance(this._suppressInvalidAnchor) <= leaveThreshold) {
      return true;
    }
    this._suppressInvalidAnchor = null;
    return false;
  }

  _renderStepPreview(pt) {
    this.runtime.hud.updateHUD(pt);

    if (this.points.length === 0) {
      this.clearPreviews();
      this.paper.view.update();
      return;
    }

    if (this.creationMode === 'center') {
      const center = this.points[0];
      const rawDist = center.getDistance(pt);
      const radius = this.isDiameterMode ? rawDist / 2 : rawDist;
      this._syncCircleAndLineGuide({ center, radius, lineFrom: center, lineTo: pt });
      this.runtime.hud.updateFeedbackLabels(center, pt, {
        primaryLabel: this.isDiameterMode ? 'D' : 'R',
        primaryValue: rawDist
      });
      this.paper.view.update();
      return;
    }

    if (this.creationMode === '2pt') {
      const p0 = this.points[0];
      const center = p0.add(pt).multiply(0.5);
      const diameter = p0.getDistance(pt);
      const isSuppressed = this._shouldSuppressInvalidVisual(pt);
      const valid = isSuppressed ? true : (diameter >= 0.005);
      this._syncCircleAndLineGuide({ center, radius: diameter / 2, lineFrom: p0, lineTo: pt, valid });
      this.runtime.hud.updateFeedbackLabels(p0, pt, {
        primaryLabel: 'D',
        primaryValue: diameter
      });
      this.paper.view.update();
      return;
    }

    if (this.points.length === 1) {
      const p0 = this.points[0];
      const isSuppressed = this._shouldSuppressInvalidVisual(pt);
      const valid = isSuppressed ? true : (p0.getDistance(pt) >= 0.005);
      this._syncCircleAndLineGuide({ center: null, radius: 0, lineFrom: p0, lineTo: pt, valid });
      this.runtime.hud.updateFeedbackLabels(p0, pt);
      this.paper.view.update();
      return;
    }

    const circum = this._computeCircumcircle(this.points[0], this.points[1], pt);
    if (circum) {
      this._syncCircleAndLineGuide({
        center: circum.center,
        radius: circum.radius,
        lineFrom: this.points[0],
        lineTo: this.points[1],
        valid: true
      });
      this.runtime.hud.updateFeedbackLabels(circum.center, pt, {
        primaryLabel: 'R',
        primaryValue: circum.radius
      });
    } else {
      const isSuppressed = this._shouldSuppressInvalidVisual(pt);
      this._syncCircleAndLineGuide({
        center: null,
        radius: 0,
        lineFrom: this.points[0],
        lineTo: this.points[1],
        valid: isSuppressed
      });
    }
    this.paper.view.update();
  }

  _refreshPreviewFromMouse() {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    this.runtime.hud.clear();
    if (!cursorPt) {
      this.clearPreviews();
      this.paper.view.update();
      return;
    }
    const pt = this._resolvePointerTarget(cursorPt, Boolean(this.runtime?.isShiftPressed));
    this._renderStepPreview(pt);
  }

  _getCursorDirection() {
    if (this.points.length === 0) return null;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return null;
    const resolved = this._resolvePointerTarget(cursorPt, Boolean(this.runtime?.isShiftPressed));
    const refPt = this.points[this.points.length - 1];
    const vec = resolved.subtract(refPt);
    return vec.length >= 0.001 ? vec : null;
  }

  _setCreationMode(nextMode) {
    if (!MODE_LABELS[nextMode] || this.creationMode === nextMode) return;
    this.creationMode = nextMode;
    this.logTagged(CAD_CATALOG.tools.circle.logs.modeChanged({
      modeLabel: MODE_LABELS[nextMode]
    }));
    this._announceStep();
    this._refreshPreviewFromMouse();
  }

  _advanceToPoint(pt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.circle.logs;

    if (this.points.length === 0) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
      this.points.push(pt.clone());
      this._suppressInvalidAnchor = (this.creationMode === '2pt' || this.creationMode === '3pt') ? pt.clone() : null;
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    if (this.creationMode === 'center') {
      const dist = this.points[0].getDistance(pt);
      const radius = this.isDiameterMode ? dist / 2 : dist;
      const angleDeg = Math.atan2(pt.y - this.points[0].y, pt.x - this.points[0].x) * (180 / Math.PI);
      this.commitCircle(radius, {
        centerPt: this.points[0],
        rotationAngle: angleDeg,
        logInputValue: logInput ? this.formatCoords(pt) : null
      });
      return;
    }

    if (this.points[this.points.length - 1].getDistance(pt) < 0.001) {
      this.logTagged(logs.samePoint);
      return;
    }

    if (this.creationMode === '2pt') {
      const p0 = this.points[0];
      const centerPt = p0.add(pt).multiply(0.5);
      const radius = p0.getDistance(pt) / 2;
      this.commitCircle(radius, {
        centerPt,
        logInputValue: logInput ? this.formatCoords(pt) : null
      });
      return;
    }

    if (this.points.length === 1) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
      this.points.push(pt.clone());
      this._suppressInvalidAnchor = pt.clone();
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    const circum = this._computeCircumcircle(this.points[0], this.points[1], pt);
    if (!circum) {
      this.logTagged(logs.collinearPoints);
      return;
    }

    this.commitCircle(circum.radius, {
      centerPt: circum.center,
      logInputValue: logInput ? this.formatCoords(pt) : null
    });
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    const isShift = event.event ? Boolean(event.event.shiftKey) : false;
    const pt = this._resolvePointerTarget(event.point, isShift);
    this._advanceToPoint(pt, { logInput: true });
  }

  commitCircle(radius, { centerPt = null, rotationAngle = 0, logInputValue = null } = {}) {
    const logs = CAD_CATALOG.tools.circle.logs;
    const targetCenter = centerPt || (this.creationMode === 'center' ? this.points[0] : null);
    if (!targetCenter || Number.isNaN(radius) || radius <= 0.001) {
      this.logTagged(this.isDiameterMode ? logs.invalidDiameter : logs.invalidRadius);
      return;
    }

    if (logInputValue !== null) {
      this.runtime.consoleManager?.logStepInput?.(logInputValue);
    }

    this.lastRadius = radius;
    const circleEntity = this.service.createCircleEntity(targetCenter, radius, true, 1, {
      rotationAngle: Number.isFinite(rotationAngle) ? rotationAngle : 0
    });
    if (circleEntity) {
      this.commitNewEntity(circleEntity, 'Círculo');
      this.logTagged(logs.created({
        name: circleEntity.name || 'Círculo',
        center: this.formatCoords(targetCenter),
        radius: radius.toFixed(2)
      }));
    }

    this.hasCreatedInSession = true;
    this.resetTool(true);
  }

  commitDefaultRadius() {
    if (this.creationMode !== 'center' || this.points.length === 0 || this.lastRadius === null || this.lastRadius <= 0.001) {
      return false;
    }
    const defaultStr = this.isDiameterMode
      ? (this.lastRadius * 2).toFixed(2)
      : this.lastRadius.toFixed(2);
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    const angleDeg = cursorPt
      ? Math.atan2(cursorPt.y - this.points[0].y, cursorPt.x - this.points[0].x) * (180 / Math.PI)
      : 0;
    this.commitCircle(this.lastRadius, {
      centerPt: this.points[0],
      rotationAngle: angleDeg,
      logInputValue: defaultStr
    });
    return true;
  }

  onConfirmDefault() {
    if (this.creationMode === 'center' && this.points.length > 0) {
      return this.commitDefaultRadius();
    }
    if (this.points.length === 0 && this.hasCreatedInSession) {
      this.completeTool();
      return true;
    }
    return false;
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.circle;
    const allowScalar = this.creationMode !== 'center' && this.points.length === 1;
    const refPt = this.points.length > 0 ? this.points[this.points.length - 1] : null;

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: refPt,
      numberAsDistance: allowScalar,
      direction: () => this._getCursorDirection(),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.centerMode)) {
        this._setCreationMode('center');
      } else if (this._isOption(parsed, options.twoPtMode)) {
        this._setCreationMode('2pt');
      } else if (this._isOption(parsed, options.threePtMode)) {
        this._setCreationMode('3pt');
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      } else if (this._isOption(parsed, options.diameter)) {
        this.isDiameterMode = true;
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, options.radius)) {
        this.isDiameterMode = false;
        this._announceStep();
        this._refreshPreviewFromMouse();
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      this._advanceToPoint(parsed.point);
      return true;
    }

    if (parsed.type === 'NUMBER') {
      if (this.creationMode !== 'center' || this.points.length === 0) {
        this.logTagged(logs.needCenter);
        return true;
      }
      this.commitCircle(this.isDiameterMode ? parsed.value / 2 : parsed.value);
      return true;
    }

    return false;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Enter' || key === 'NumpadEnter') {
      if (this.creationMode === 'center' && this.points.length > 0 && this.commitDefaultRadius()) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        return true;
      }
      if (this.points.length === 0 && this.hasCreatedInSession) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        this.completeTool();
        return true;
      }
    }
    return super.onKeyDown(event);
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this.runtime.hud.clear();
    const isShift = event.event ? Boolean(event.event.shiftKey) : false;
    const pt = this._resolvePointerTarget(event.point, isShift);
    this._renderStepPreview(pt);
  }

  clearPreviews() {
    if (this.previewCircle) {
      this.previewCircle.remove();
      this.previewCircle = null;
    }
    if (this.previewRadiusLine) {
      this.previewRadiusLine.remove();
      this.previewRadiusLine = null;
    }
    this._unitCircleSegments = null;
  }

  resetTool(announce = false) {
    this.clearPreviews();
    this.points = [];
    this.lastCursorPoint = null;
    this._suppressInvalidAnchor = null;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    if (this.points.length === 0) return false;
    const removedPt = this.points.pop();
    this._suppressInvalidAnchor = null;
    this.clearPreviews();
    this.runtime.hud.clear();
    this.logTagged(CAD_CATALOG.tools.circle.logs.undoPoint({
      coords: this.formatCoords(removedPt)
    }));
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
    return true;
  }

  cancel() {
    this.hasCreatedInSession = false;
    this.resetTool(false);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.creationMode === 'center' && this.points.length > 0 && this.commitDefaultRadius()) {
      return true;
    }

    if (this.points.length === 0 && this.hasCreatedInSession) {
      this.completeTool();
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