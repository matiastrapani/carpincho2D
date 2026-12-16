/**
 * tools/create/RectangleTool.js - Dibujado de rectángulos por esquinas, centro o 3 puntos
 */

import { BaseTool } from '../BaseTool.js';
import { AddRectangleCommand } from '../../services/commands/cadCommands.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MODE_BY_TOOL = {
  rectangle: 'corner',
  rectangle_center: 'center',
  rectangle_3pt: '3pt'
};

const MODE_LABELS = {
  corner: 'Por extremos',
  center: 'Por centro',
  '3pt': 'Por 3 puntos'
};

export class RectangleTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('rectangle', { defaultPromptKey: 'start' });
    this.creationMode = 'corner';
    this.isSquareOnce = false;
    this.points = [];
    this.previewRect = null;
    this.previewLine = null;
    this.lastCursorPoint = null;
    this._suppressInvalidAnchor = null;
    this.hasCreatedInSession = false;
  }

  get commandName() {
    const toolId = this.runtime?.currentToolMode;
    const entry = CAD_CATALOG.tools[toolId] || CAD_CATALOG.tools.rectangle;
    return (entry?.displayName || 'RECTÁNGULO').toUpperCase();
  }

  set commandName(_val) {}

  _resolveInitialMode() {
    return MODE_BY_TOOL[this.runtime?.currentToolMode] || 'corner';
  }

  onActivate() {
    this.creationMode = this._resolveInitialMode();
    this.hasCreatedInSession = false;
    this.cursorMode = 'draw';
    this.refreshCursorMode();
    this.resetTool(true);
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.rectangle.options;
    if (this.points.length === 0) {
      const list = [];
      if (this.creationMode !== 'corner') list.push({ ...optsMeta.corner, active: false });
      if (this.creationMode !== 'center') list.push({ ...optsMeta.center, active: false });
      if (this.creationMode !== '3pt') list.push({ ...optsMeta.threePt, active: false });
      return list;
    }
    const list = [];
    if (!this.isSquareOnce) {
      list.push({ ...optsMeta.square, active: false });
    }
    list.push({ ...optsMeta.undo, active: false });
    return list;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.rectangle.prompts;
    const options = this._getCurrentOptions();

    if (this.points.length === 0) {
      const key = this.creationMode === 'center'
        ? 'center'
        : this.creationMode === '3pt'
          ? 'baseStart'
          : 'start';
      this.setStep(prompts[key], { options });
      return;
    }

    if (this.creationMode === '3pt') {
      const key = this.points.length === 1
        ? (this.isSquareOnce ? 'squareBaseEnd' : 'baseEnd')
        : 'heightPoint';
      this.setStep(prompts[key], { options });
      return;
    }

    const key = this.creationMode === 'center'
      ? (this.isSquareOnce ? 'squareCenterCorner' : 'centerCorner')
      : (this.isSquareOnce ? 'squareCorner' : 'corner');
    this.setStep(prompts[key], { options });
  }

  _syncGuides({ rectPoints = null, lineFrom = null, lineTo = null, valid = true } = {}) {
    const hudLayer = this.getHudLayer();
    const style = this.resolvePreviewStyle({ valid });

    if (Array.isArray(rectPoints) && rectPoints.length >= 4) {
      if (!this.previewRect) {
        this.previewRect = new this.paper.Path({
          segments: rectPoints.map((pt) => new this.paper.Point(pt.x, pt.y)),
          closed: true,
          guide: true,
          data: { isAuxiliary: true },
          insert: false
        });
        hudLayer.addChild(this.previewRect);
      } else {
        for (let i = 0; i < 4; i++) {
          this.previewRect.segments[i].point.set(rectPoints[i].x, rectPoints[i].y);
        }
      }
      this.previewRect.visible = true;
      this.previewRect.strokeColor = style.color;
      this.previewRect.strokeWidth = style.strokeWidth;
      this.previewRect.dashArray = style.dashArray;
      this.previewRect.opacity = style.opacity;
    } else if (this.previewRect) {
      this.previewRect.visible = false;
    }

    if (lineFrom && lineTo) {
      this.previewLine = this.syncLineGuide(this.previewLine, lineFrom, lineTo, { valid });
      this.previewLine.visible = true;
    } else if (this.previewLine) {
      this.previewLine.visible = false;
    }
  }

  _isOrthoOrShiftActive(isShift = false) {
    return this.isSquareOnce || (Boolean(this.service?.isOrthoEnabled) !== Boolean(isShift));
  }

  _resolveSquareCorner(fromPt, resolvedPt, isShift = false, pointerPt = null) {
    if (!fromPt || !resolvedPt || !this._isOrthoOrShiftActive(isShift)) return resolvedPt;
    const dx = resolvedPt.x - fromPt.x;
    const dy = resolvedPt.y - fromPt.y;
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    const ptrDx = pointerPt ? (pointerPt.x - fromPt.x) : 0;
    const ptrDy = pointerPt ? (pointerPt.y - fromPt.y) : 0;
    const signX = dx !== 0 ? Math.sign(dx) : (ptrDx !== 0 ? Math.sign(ptrDx) : (Math.sign(dy) || 1));
    const signY = dy !== 0 ? Math.sign(dy) : (ptrDy !== 0 ? Math.sign(ptrDy) : (Math.sign(dx) || 1));
    return new this.paper.Point(fromPt.x + signX * side, fromPt.y + signY * side);
  }

  _resolvePointerTarget(rawPoint, isShift = false) {
    if (this.points.length === 0) {
      return this.runtime.resolveConstrainedPoint(rawPoint);
    }

    if (this.creationMode === '3pt') {
      if (this.points.length === 1) {
        return this.runtime.resolveConstrainedPoint(rawPoint, {
          fromPoint: this.points[0],
          isShift,
          selectedPointsCoords: [this.points[0]]
        });
      }
      return this.runtime.resolveConstrainedPoint(rawPoint, {
        fromPoint: null,
        disableFromPoint: true,
        isShift: false
      });
    }

    const origin = this.points[0];
    const isSquare = this._isOrthoOrShiftActive(isShift);
    const basePt = this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: origin,
      isShift: isSquare ? Boolean(this.service?.isOrthoEnabled) : isShift,
      disableFromPoint: this.creationMode === 'center',
      selectedPointsCoords: [origin]
    });
    return this._resolveSquareCorner(origin, basePt, isShift, rawPoint);
  }

  _computeGeometryState(targetPt, isShift = false) {
    if (this.creationMode === 'corner' && this.points.length === 1) {
      const p0 = this.points[0];
      const p1 = targetPt;
      return {
        width: Math.abs(p1.x - p0.x),
        height: Math.abs(p1.y - p0.y),
        rectPoints: [
          new this.paper.Point(p0.x, p0.y),
          new this.paper.Point(p0.x, p1.y),
          new this.paper.Point(p1.x, p1.y),
          new this.paper.Point(p1.x, p0.y)
        ],
        lineFrom: p0,
        lineTo: p1,
        labelFrom: p0,
        labelTo: p1,
        createArgs: { fromPt: p0, toPt: p1, options: {} }
      };
    }

    if (this.creationMode === 'center' && this.points.length === 1) {
      const center = this.points[0];
      const corner = targetPt;
      const opp = center.multiply(2).subtract(corner);
      return {
        width: Math.abs(corner.x - opp.x),
        height: Math.abs(corner.y - opp.y),
        rectPoints: [
          new this.paper.Point(opp.x, opp.y),
          new this.paper.Point(opp.x, corner.y),
          new this.paper.Point(corner.x, corner.y),
          new this.paper.Point(corner.x, opp.y)
        ],
        lineFrom: center,
        lineTo: corner,
        labelFrom: center,
        labelTo: corner,
        createArgs: { fromPt: opp, toPt: corner, options: {} }
      };
    }

    if (this.creationMode === '3pt' && this.points.length === 2) {
      const [b0, b1] = this.points;
      const baseVec = b1.subtract(b0);
      const width = baseVec.length;
      if (width < 1e-6) return null;
      const baseDir = baseVec.divide(width);
      const perpDir = new this.paper.Point(-baseDir.y, baseDir.x);
      const relVec = targetPt.subtract(b0);
      let signedHeight = relVec.dot(perpDir);
      if (this._isOrthoOrShiftActive(isShift)) {
        signedHeight = (Math.sign(signedHeight) || 1) * width;
      }
      const height = Math.abs(signedHeight);
      const hVec = perpDir.multiply(signedHeight);
      const along = Math.max(0, Math.min(width, relVec.dot(baseDir)));
      const footPt = b0.add(baseDir.multiply(along));
      const tipPt = footPt.add(hVec);
      const ordered = [b0.clone(), b0.add(hVec), b1.add(hVec), b1.clone()];
      return {
        width,
        height,
        rectPoints: ordered,
        lineFrom: null,
        lineTo: null,
        labelFrom: footPt,
        labelTo: tipPt,
        createArgs: { fromPt: null, toPt: null, options: { points: ordered } }
      };
    }

    return null;
  }

  _resolveSquarePointFromSide(sideLength) {
    const origin = this.points[0];
    if (!origin) return null;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    const dirX = cursorPt ? (Math.sign(cursorPt.x - origin.x) || 1) : 1;
    const dirY = cursorPt ? (Math.sign(cursorPt.y - origin.y) || 1) : 1;

    if (this.creationMode === 'center') {
      const half = sideLength * 0.5;
      return new this.paper.Point(origin.x + dirX * half, origin.y + dirY * half);
    }

    if (this.creationMode === 'corner') {
      return new this.paper.Point(origin.x + dirX * sideLength, origin.y + dirY * sideLength);
    }

    if (this.creationMode === '3pt') {
      const dir = this._getCursorDirection();
      if (!dir) return null;
      const unit = dir.normalize();
      return origin.add(unit.multiply(sideLength));
    }

    return null;
  }

  _formatRatio(width, height) {
    if (width < 0.005 && height < 0.005) return '—';
    if (height < 0.005 || (width / height) > 9999) return '♾️';
    return (width / height).toFixed(2);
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

  _renderStepPreview(resolvedPt, isShift = false) {
    this.runtime.hud.updateHUD(resolvedPt);

    if (this.points.length === 0) {
      this.clearPreviews();
      this.paper.view.update();
      return;
    }

    if (this.creationMode === '3pt' && this.points.length === 1) {
      const b0 = this.points[0];
      const isSuppressed = this._shouldSuppressInvalidVisual(resolvedPt);
      const valid = isSuppressed ? true : (b0.getDistance(resolvedPt) >= 0.005);
      this._syncGuides({ rectPoints: null, lineFrom: b0, lineTo: resolvedPt, valid });
      this.runtime.hud.updateFeedbackLabels(b0, resolvedPt);
      this.paper.view.update();
      return;
    }

    const geom = this._computeGeometryState(resolvedPt, isShift);
    if (!geom) return;
    const isSuppressed = this.creationMode === '3pt' && this._shouldSuppressInvalidVisual(resolvedPt);
    const valid = isSuppressed ? true : (geom.width >= 0.005 && geom.height >= 0.005);
    this._syncGuides({
      rectPoints: geom.rectPoints,
      lineFrom: geom.lineFrom,
      lineTo: geom.lineTo,
      valid
    });
    this.runtime.hud.updateFeedbackLabels(geom.labelFrom, geom.labelTo, {
      primaryText: `Ancho: ${geom.width.toFixed(2)}, Alto: ${geom.height.toFixed(2)}`,
      secondaryText: `Proporción: ${this._formatRatio(geom.width, geom.height)}`,
      force: true
    });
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
    const isShift = Boolean(this.runtime?.isShiftPressed);
    const resolvedPt = this._resolvePointerTarget(cursorPt, isShift);
    this._renderStepPreview(resolvedPt, isShift);
  }

  _getCursorDirection() {
    if (this.points.length === 0) return null;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return null;
    const isShift = Boolean(this.runtime?.isShiftPressed);
    const resolved = this._resolvePointerTarget(cursorPt, isShift);
    const refPt = this.points[this.points.length - 1];
    const vec = resolved.subtract(refPt);
    return vec.length >= 0.001 ? vec : null;
  }

  _setCreationMode(nextMode) {
    if (!MODE_LABELS[nextMode] || this.creationMode === nextMode) return;
    this.creationMode = nextMode;
    this.logTagged(CAD_CATALOG.tools.rectangle.logs.modeChanged({
      modeLabel: MODE_LABELS[nextMode]
    }));
    this._announceStep();
    this._refreshPreviewFromMouse();
  }

  _advanceToPoint(targetPt, { logInput = false, isShift = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.rectangle.logs;

    if (this.points.length === 0) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));
      this.points.push(targetPt.clone());
      this._suppressInvalidAnchor = this.creationMode === '3pt' ? targetPt.clone() : null;
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    if (this.creationMode === '3pt' && this.points.length === 1) {
      if (this.points[0].getDistance(targetPt) < 0.005) {
        this.logTagged(logs.sameBasePoint);
        return;
      }
      if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));
      this.points.push(targetPt.clone());
      this._suppressInvalidAnchor = targetPt.clone();
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    if (this.creationMode !== '3pt' && this.points[0].getDistance(targetPt) < 0.001) {
      this.logTagged(logs.samePoint);
      return;
    }

    const geom = this._computeGeometryState(targetPt, isShift);
    if (!geom || geom.width < 0.005 || geom.height < 0.005) {
      this.logTagged(logs.zeroDimension);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));

    const { fromPt, toPt, options } = geom.createArgs;
    const rectItem = this.service.createRectangleEntity(fromPt, toPt, options);
    if (rectItem) {
      this.commitNewEntity(rectItem, 'Rectángulo', AddRectangleCommand);
      this.hasCreatedInSession = true;
      this.logTagged(logs.created({
        name: rectItem.name || 'Rectángulo',
        width: geom.width.toFixed(2),
        height: geom.height.toFixed(2)
      }));
    }

    this.service.suppressOsnapUntilLeave?.(this.points[0]);
    this.resetTool(true);
  }

  _finishTool() {
    if (this.points.length > 0) {
      this.service.suppressOsnapUntilLeave?.(this.points[0]);
    }
    this.hasCreatedInSession = false;
    this.completeTool();
  }

  onConfirmDefault() {
    if (this.hasCreatedInSession && this.points.length === 0) {
      this._finishTool();
      return;
    }
    this.points = [];
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    if (this.points.length === 0) return false;
    const logs = CAD_CATALOG.tools.rectangle.logs;
    const removedPt = this.points.pop();
    this._suppressInvalidAnchor = null;
    if (this.points.length === 0) {
      this.isSquareOnce = false;
    }
    this.clearPreviews();
    this.runtime.hud.clear();
    const undoKey = this.creationMode === 'center'
      ? 'undoCenter'
      : this.creationMode === '3pt'
        ? (this.points.length === 1 ? 'undoBaseEnd' : 'undoBaseStart')
        : 'undoStart';
    this.logTagged(logs[undoKey]({ coords: this.formatCoords(removedPt) }));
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
    const pt = this._resolvePointerTarget(event.point, isShift);
    this._advanceToPoint(pt, { logInput: true, isShift });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this.runtime.hud.clear();
    const isShift = event.event ? Boolean(event.event.shiftKey) : false;
    const pt = this._resolvePointerTarget(event.point, isShift);
    this._renderStepPreview(pt, isShift);
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.rectangle.options;
    const logs = CAD_CATALOG.tools.rectangle.logs;
    const allowScalar = !this.isSquareOnce && this.creationMode === '3pt' && this.points.length === 1;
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
      if (this._isOption(parsed, optsMeta.undo)) this.onUndo();
      else if (this._isOption(parsed, optsMeta.square) && this.points.length >= 1) {
        this.isSquareOnce = true;
        this.logTagged(logs.squareActivated);
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this.points.length === 0) {
        if (this._isOption(parsed, optsMeta.corner)) this._setCreationMode('corner');
        else if (this._isOption(parsed, optsMeta.center)) this._setCreationMode('center');
        else if (this._isOption(parsed, optsMeta.threePt)) this._setCreationMode('3pt');
      }
      return true;
    }

    if (parsed.type === 'NUMBER' && this.isSquareOnce && this.points.length >= 1) {
      const side = Number(parsed.value);
      if (!Number.isFinite(side) || side < 0.005) {
        this.logTagged(logs.invalidSide);
        return true;
      }
      if (this.creationMode === '3pt' && this.points.length === 2) {
        const [b0, b1] = this.points;
        const baseVec = b1.subtract(b0);
        if (baseVec.length < 1e-6) return true;
        const baseDir = baseVec.normalize();
        this.points[1] = b0.add(baseDir.multiply(side));
        const perpDir = new this.paper.Point(-baseDir.y, baseDir.x);
        const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
        const sign = cursorPt ? (Math.sign(cursorPt.subtract(b0).dot(perpDir)) || 1) : 1;
        const heightPt = b0.add(perpDir.multiply(side * sign));
        this._advanceToPoint(heightPt, { logInput: true, isShift: true });
        return true;
      }
      const targetPt = this._resolveSquarePointFromSide(side);
      if (!targetPt) {
        this.logTagged(logs.needDirection);
        return true;
      }
      this._advanceToPoint(targetPt, { logInput: true, isShift: true });
      return true;
    }

    if (parsed.type === 'NUMBER' && this.creationMode === '3pt' && this.points.length === 2) {
      const [b0, b1] = this.points;
      const baseVec = b1.subtract(b0);
      if (baseVec.length < 1e-6) return true;
      const baseDir = baseVec.normalize();
      const perpDir = new this.paper.Point(-baseDir.y, baseDir.x);
      const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
      const cursorSign = cursorPt ? (Math.sign(cursorPt.subtract(b0).dot(perpDir)) || 1) : 1;
      const sign = parsed.value < 0 ? 1 : cursorSign;
      const heightPt = b0.add(perpDir.multiply(parsed.value * sign));
      this._advanceToPoint(heightPt, { logInput: true, isShift: false });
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
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
  }

  resetTool(announce = false) {
    this.clearPreviews();
    this.isSquareOnce = false;
    this.points = [];
    this.lastCursorPoint = null;
    this._suppressInvalidAnchor = null;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
    this.refreshUndoRedoUI();
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.hasCreatedInSession && this.points.length === 0) {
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
    if (this.points.length > 0) {
      this.service.suppressOsnapUntilLeave?.(this.points[0]);
    }
    this.hasCreatedInSession = false;
    this.resetTool(false);
  }
}