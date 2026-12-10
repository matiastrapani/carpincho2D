/**
 * tools/create/EllipseTool.js - Dibujado de elipses (centro, vértices, focos, rectángulo y cuadrilátero)
 */

import { BaseTool } from '../BaseTool.js';
import { AddEllipseCommand } from '../../services/commands/cadCommands.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import {
  solveCenterEllipse,
  solveVerticesEllipse,
  solveFociEllipse,
  solveRectEllipse,
  solveQuadEllipse
} from './helpers/EllipseGeometrySolver.js';

const MODE_BY_TOOL = {
  ellipse: 'center',
  ellipse_vertices: 'vertices',
  ellipse_foci: 'foci',
  ellipse_rect: 'rect',
  ellipse_quad: 'quad'
};

const MODE_LABELS = {
  center: 'Por centro',
  vertices: 'Por vértices y punto',
  foci: 'Desde focos y punto',
  rect: 'En rectángulo',
  quad: 'En cuadrilátero'
};

export class EllipseTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('ellipse', { defaultPromptKey: 'center' });
    this.creationMode = 'center';
    this.points = [];
    this.previewEllipse = null;
    this.previewPoly = null;
    this.previewLine = null;
    this.previewLine2 = null;
    this.lastCursorPoint = null;
    this._hasMovedSinceLastPoint = false;
    this.hasCreatedInSession = false;
  }

  get commandName() {
    const toolId = this.runtime?.currentToolMode;
    const entry = CAD_CATALOG.tools[toolId] || CAD_CATALOG.tools.ellipse;
    return (entry?.displayName || 'ELIPSE').toUpperCase();
  }

  set commandName(_val) {}

  onActivate() {
    this.creationMode = MODE_BY_TOOL[this.runtime?.currentToolMode] || 'center';
    this.hasCreatedInSession = false;
    this.resetTool(true);
  }

  _getRequiredPointCount() {
    if (this.creationMode === 'rect') return 2;
    if (this.creationMode === 'quad') return 4;
    return 3;
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.ellipse.options;
    if (this.points.length === 0) {
      const list = [];
      if (this.creationMode !== 'center') list.push({ ...optsMeta.centerMode, active: false });
      if (this.creationMode !== 'vertices') list.push({ ...optsMeta.verticesMode, active: false });
      if (this.creationMode !== 'foci') list.push({ ...optsMeta.fociMode, active: false });
      if (this.creationMode !== 'rect') list.push({ ...optsMeta.rectMode, active: false });
      if (this.creationMode !== 'quad') list.push({ ...optsMeta.quadMode, active: false });
      return list;
    }
    return [{ ...optsMeta.undo, active: false }];
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.ellipse.prompts;
    const options = this._getCurrentOptions();
    const step = this.points.length;

    const promptMap = {
      center: ['center', 'centerAxis', 'centerSecondAxis'],
      vertices: ['verticesFirst', 'verticesSecond', 'verticesPoint'],
      foci: ['fociFirst', 'fociSecond', 'fociPoint'],
      rect: ['rectFirst', 'rectSecond'],
      quad: ['quadFirst', 'quadSecond', 'quadThird', 'quadFourth']
    };
    const keys = promptMap[this.creationMode] || promptMap.center;
    const key = keys[Math.min(step, keys.length - 1)];
    this.setStep(prompts[key], { options });
  }

  _isOrthoOrShiftActive(isShift = false) {
    return Boolean(this.service?.isOrthoEnabled) !== Boolean(isShift);
  }

  _resolvePointerTarget(rawPoint, isShift = false) {
    if (this.points.length === 0) {
      return this.runtime.resolveConstrainedPoint(rawPoint);
    }
    const lastPt = this.points[this.points.length - 1];
    const disableOrtho = this.creationMode === 'rect' ||
      (this.creationMode !== 'quad' && this.points.length === this._getRequiredPointCount() - 1);

    return this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: lastPt,
      isShift: disableOrtho ? false : isShift,
      disableFromPoint: disableOrtho,
      selectedPointsCoords: this.points
    });
  }

  _solveCurrentEllipse(targetPt, isShift = false, { forceDirectAxis = false } = {}) {
    const forceCircle = this._isOrthoOrShiftActive(isShift);
    const directAxis = Boolean(forceDirectAxis || isShift);
    const req = this._getRequiredPointCount();
    if (this.points.length < req - 1) return null;

    if (this.creationMode === 'center') {
      return solveCenterEllipse(this.points[0], this.points[1], targetPt, { directAxis });
    }
    if (this.creationMode === 'vertices') {
      return solveVerticesEllipse(this.points[0], this.points[1], targetPt, { directAxis });
    }
    if (this.creationMode === 'foci') {
      return solveFociEllipse(this.points[0], this.points[1], targetPt);
    }
    if (this.creationMode === 'rect') {
      return solveRectEllipse(this.points[0], targetPt, { forceCircle });
    }
    if (this.creationMode === 'quad') {
      return solveQuadEllipse(this.points[0], this.points[1], this.points[2], targetPt);
    }
    return null;
  }

  _syncGuides({ geom = null, polyPts = null, lineFrom = null, lineTo = null, secondLineFrom = null, secondLineTo = null, valid = true } = {}) {
    const hudLayer = this.getHudLayer();
    const style = this.resolvePreviewStyle({ valid });

    if (this.previewEllipse) {
      this.previewEllipse.remove();
      this.previewEllipse = null;
    }

    if (geom) {
      const center = new this.paper.Point(geom.center.x, geom.center.y);
      const el = new this.paper.Path.Ellipse({
        center,
        radius: [geom.radiusX, geom.radiusY],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
      if (Math.abs(geom.rotationAngle) > 1e-9) {
        el.rotate(geom.rotationAngle, center);
      }
      el.strokeColor = style.color;
      el.strokeWidth = style.strokeWidth;
      el.dashArray = style.dashArray;
      el.opacity = style.opacity;
      hudLayer.addChild(el);
      this.previewEllipse = el;
    }

    if (this.previewPoly) {
      this.previewPoly.remove();
      this.previewPoly = null;
    }

    if (Array.isArray(polyPts) && polyPts.length >= 2) {
      const poly = new this.paper.Path({
        segments: polyPts.map((pt) => new this.paper.Point(pt.x, pt.y)),
        closed: polyPts.length >= 4,
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
      poly.strokeColor = style.color;
      poly.strokeWidth = style.strokeWidth;
      poly.dashArray = style.dashArray;
      poly.opacity = style.opacity;
      hudLayer.addChild(poly);
      this.previewPoly = poly;
    }

    if (lineFrom && lineTo) {
      this.previewLine = this.syncLineGuide(this.previewLine, lineFrom, lineTo, { valid });
      this.previewLine.visible = true;
    } else if (this.previewLine) {
      this.previewLine.visible = false;
    }

    if (secondLineFrom && secondLineTo) {
      this.previewLine2 = this.syncLineGuide(this.previewLine2, secondLineFrom, secondLineTo, { valid });
      this.previewLine2.visible = true;
    } else if (this.previewLine2) {
      this.previewLine2.visible = false;
    }
  }

  _renderStepPreview(resolvedPt, isShift = false) {
    this.runtime.hud.updateHUD(resolvedPt);
    const step = this.points.length;
    if (step === 0) {
      this.clearPreviews();
      this.paper.view.update();
      return;
    }

    const lastConfirmedPt = this.points[step - 1];
    const isAtAnchorBeforeMove = !this._hasMovedSinceLastPoint && lastConfirmedPt.getDistance(resolvedPt) < 0.002;
    if (isAtAnchorBeforeMove) {
      if (this.creationMode === 'quad' && step >= 2) {
        this._syncGuides({ polyPts: [...this.points], valid: true });
      } else {
        this.clearPreviews();
      }
      if (step === 1) {
        this.runtime.hud.updateFeedbackLabels(lastConfirmedPt, resolvedPt);
      }
      this.paper.view.update();
      return;
    }

    const req = this._getRequiredPointCount();
    if (step < req - 1) {
      if (this.creationMode === 'quad') {
        const pts = [...this.points, resolvedPt];
        this._syncGuides({ polyPts: pts, lineFrom: this.points[step - 1], lineTo: resolvedPt, valid: true });
      } else {
        const origin = this.points[0];
        const valid = origin.getDistance(resolvedPt) >= 0.002;
        this._syncGuides({ lineFrom: origin, lineTo: resolvedPt, valid });
        this.runtime.hud.updateFeedbackLabels(origin, resolvedPt);
      }
      this.paper.view.update();
      return;
    }

    const geom = this._solveCurrentEllipse(resolvedPt, isShift);
    let polyPts = null;
    if (this.creationMode === 'rect') {
      const p0 = this.points[0];
      polyPts = [p0, { x: resolvedPt.x, y: p0.y }, resolvedPt, { x: p0.x, y: resolvedPt.y }];
    } else if (this.creationMode === 'quad') {
      polyPts = [...this.points, resolvedPt];
    }

    let lineFrom = geom?.guideFrom ? new this.paper.Point(geom.guideFrom.x, geom.guideFrom.y) : null;
    let lineTo = geom?.guideTo ? new this.paper.Point(geom.guideTo.x, geom.guideTo.y) : null;
    let secondLineFrom = null;
    let secondLineTo = null;

    if (this.creationMode === 'foci') {
      lineFrom = this.points[0];
      lineTo = resolvedPt;
      secondLineFrom = this.points[1];
      secondLineTo = resolvedPt;
    } else if (!geom && (this.creationMode === 'center' || this.creationMode === 'vertices')) {
      const fallbackCenter = this.creationMode === 'center'
        ? this.points[0]
        : this.points[0].add(this.points[1]).multiply(0.5);
      lineFrom = fallbackCenter;
      lineTo = resolvedPt;
    }
    this._syncGuides({ geom, polyPts, lineFrom, lineTo, secondLineFrom, secondLineTo, valid: Boolean(geom) });

    if (geom) {
      const cPt = new this.paper.Point(geom.center.x, geom.center.y);
      const cadAngle = ((360 - geom.rotationAngle) % 360 + 360) % 360;
      this.runtime.hud.updateFeedbackLabels(lineFrom || cPt, lineTo || resolvedPt, {
        primaryText: `Rx: ${geom.radiusX.toFixed(2)}, Ry: ${geom.radiusY.toFixed(2)}`,
        secondaryText: `A: ${cadAngle.toFixed(1)}°`,
        force: true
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
    const isShift = Boolean(this.runtime?.isShiftPressed);
    const resolvedPt = this._resolvePointerTarget(cursorPt, isShift);
    this._renderStepPreview(resolvedPt, isShift);
  }

  _setCreationMode(nextMode) {
    if (!MODE_LABELS[nextMode] || this.creationMode === nextMode) return;
    this.creationMode = nextMode;
    this.logTagged(CAD_CATALOG.tools.ellipse.logs.modeChanged({
      modeLabel: MODE_LABELS[nextMode]
    }));
    this._announceStep();
    this._refreshPreviewFromMouse();
  }

  _advanceToPoint(targetPt, { logInput = false, isShift = false, forceDirectAxis = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.ellipse.logs;
    const req = this._getRequiredPointCount();

    if (this.points.length < req - 1) {
      if (this.points.length > 0 && this.points[this.points.length - 1].getDistance(targetPt) < 0.002) {
        this.logTagged(logs.samePoint);
        return;
      }
      if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));
      this.points.push(targetPt.clone());
      this._hasMovedSinceLastPoint = false;
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    const geom = this._solveCurrentEllipse(targetPt, isShift, { forceDirectAxis });
    if (!geom) {
      this.logTagged(this.creationMode === 'quad' ? logs.invalidQuad : logs.invalidGeometry);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));

    const centerPt = new this.paper.Point(geom.center.x, geom.center.y);
    const ellipseItem = this.service.createEllipseEntity(
      centerPt,
      geom.radiusX,
      geom.radiusY,
      geom.rotationAngle
    );
    if (ellipseItem) {
      this.commitNewEntity(ellipseItem, 'Elipse', AddEllipseCommand);
      this.hasCreatedInSession = true;
      this.logTagged(logs.created({
        name: ellipseItem.name || 'Elipse',
        center: this.formatCoords(centerPt),
        rx: geom.radiusX.toFixed(2),
        ry: geom.radiusY.toFixed(2)
      }));
    }

    this.service.suppressOsnapUntilLeave?.(this.points[0]);
    this.resetTool(true);
  }

  onConfirmDefault() {
    if (this.hasCreatedInSession && this.points.length === 0) {
      this.hasCreatedInSession = false;
      this.completeTool();
      return;
    }
    this.points = [];
    this._hasMovedSinceLastPoint = false;
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    if (this.points.length === 0) return false;
    const removedPt = this.points.pop();
    this._hasMovedSinceLastPoint = false;
    this.clearPreviews();
    this.runtime.hud.clear();
    this.logTagged(CAD_CATALOG.tools.ellipse.logs.undoPoint({ coords: this.formatCoords(removedPt) }));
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
    if (event.point && this.points.length > 0) {
      const lastConfirmedPt = this.points[this.points.length - 1];
      if (lastConfirmedPt.getDistance(event.point) >= 0.002) {
        this._hasMovedSinceLastPoint = true;
      }
    }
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
    const optsMeta = CAD_CATALOG.tools.ellipse.options;
    const refPt = this.points.length > 0 ? this.points[this.points.length - 1] : null;
    const isFinalAxisStep = this.points.length === 2 &&
      (this.creationMode === 'center' || this.creationMode === 'vertices');

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: refPt,
      numberAsDistance: this.points.length >= 1 && !isFinalAxisStep,
      direction: () => {
        if (!refPt) return null;
        const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
        const vec = cursorPt ? cursorPt.subtract(refPt) : null;
        return vec && vec.length >= 0.001 ? vec : null;
      },
      logs: CAD_CATALOG.tools.ellipse.logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, optsMeta.undo)) this.onUndo();
      else if (this._isOption(parsed, optsMeta.centerMode)) this._setCreationMode('center');
      else if (this._isOption(parsed, optsMeta.verticesMode)) this._setCreationMode('vertices');
      else if (this._isOption(parsed, optsMeta.fociMode)) this._setCreationMode('foci');
      else if (this._isOption(parsed, optsMeta.rectMode)) this._setCreationMode('rect');
      else if (this._isOption(parsed, optsMeta.quadMode)) this._setCreationMode('quad');
      return true;
    }

    if (parsed.type === 'NUMBER' && isFinalAxisStep) {
      const c = this.creationMode === 'center'
        ? this.points[0]
        : this.points[0].add(this.points[1]).multiply(0.5);
      const axisVec = this.points[1].subtract(this.points[0]);
      if (axisVec.length < 1e-6) return true;
      const perpDir = new this.paper.Point(-axisVec.y, axisVec.x).normalize();
      this._advanceToPoint(c.add(perpDir.multiply(parsed.value)), { isShift: false, forceDirectAxis: true });
      return true;
    }

    if (parsed.type === 'POINT') {
      this._advanceToPoint(parsed.point);
      return true;
    }

    return false;
  }

  clearPreviews() {
    if (this.previewEllipse) {
      this.previewEllipse.remove();
      this.previewEllipse = null;
    }
    if (this.previewPoly) {
      this.previewPoly.remove();
      this.previewPoly = null;
    }
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
    if (this.previewLine2) {
      this.previewLine2.remove();
      this.previewLine2 = null;
    }
  }

  resetTool(announce = false) {
    this.clearPreviews();
    this.points = [];
    this.lastCursorPoint = null;
    this._hasMovedSinceLastPoint = false;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
    this.refreshUndoRedoUI();
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.hasCreatedInSession && this.points.length === 0) {
      this.hasCreatedInSession = false;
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

  cancel() {
    if (this.points.length > 0) {
      this.service.suppressOsnapUntilLeave?.(this.points[0]);
    }
    this.hasCreatedInSession = false;
    this.resetTool(false);
  }
}
