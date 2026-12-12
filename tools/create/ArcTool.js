/**
 * tools/create/ArcTool.js - Herramienta de Creación de Arcos (Centro, 3 Puntos, Semicircunferencia, Tangente)
 */

import { BaseTool } from '../BaseTool.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const RAD_TO_DEG = 180 / Math.PI;
const MODE_BY_TOOL = {
  arc: 'center',
  arc_3pt: '3pt',
  arc_semicircle: 'semicircle',
  arc_tangent: 'tangent'
};

const MODE_LABELS = {
  center: 'Por centro, inicio y fin',
  '3pt': 'Por 3 puntos',
  semicircle: 'Semicircunferencia (2 puntos)',
  tangent: 'Por inicio, fin y dirección tangente'
};

export class ArcTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('arc', { defaultPromptKey: 'center' });
    this.creationMode = 'center';
    this.points = [];
    this.invertDirection = false;
    this._accumulatedSweepDeg = 0;
    this._lastTrackAngleDeg = null;
    this.previewArc = null;
    this.previewGuideLine = null;
    this.previewSecondaryLine = null;
    this.lastCursorPoint = null;
    this._suppressInvalidAnchor = null;
    this.hasCreatedInSession = false;
  }

  get commandName() {
    const toolId = this.runtime?.currentToolMode;
    const entry = CAD_CATALOG.tools[toolId] || CAD_CATALOG.tools.arc;
    return (entry?.displayName || 'ARCO').toUpperCase();
  }

  set commandName(_val) {}

  onActivate() {
    this.creationMode = MODE_BY_TOOL[this.runtime?.currentToolMode] || 'center';
    this.invertDirection = false;
    this.hasCreatedInSession = false;
    this.resetTool(true);
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.arc.options;
    if (this.points.length === 0) {
      const list = [];
      if (this.creationMode !== 'center') list.push({ ...optsMeta.centerMode, active: false });
      if (this.creationMode !== '3pt') list.push({ ...optsMeta.threePtMode, active: false });
      if (this.creationMode !== 'semicircle') list.push({ ...optsMeta.semicircleMode, active: false });
      if (this.creationMode !== 'tangent') list.push({ ...optsMeta.tangentMode, active: false });
      return list;
    }
    const list = [{ ...optsMeta.undo, active: false }];
    if ((this.creationMode === 'center' && this.points.length === 2) ||
        (this.creationMode === 'semicircle' && this.points.length === 1)) {
      list.unshift({ ...optsMeta.flip, active: this.invertDirection });
    }
    return list;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.arc.prompts;
    const options = this._getCurrentOptions();

    if (this.points.length === 0) {
      const key = this.creationMode === '3pt'
        ? 'threePtFirst'
        : this.creationMode === 'semicircle'
          ? 'semiStart'
          : this.creationMode === 'tangent'
            ? 'tanStart'
            : 'center';
      this.setStep(prompts[key], { options });
      return;
    }

    if (this.creationMode === 'center') {
      const key = this.points.length === 1 ? 'centerStart' : 'centerEnd';
      this.setStep(prompts[key], { options });
      return;
    }

    if (this.creationMode === 'semicircle') {
      this.setStep(prompts.semiEnd, { options });
      return;
    }

    if (this.creationMode === 'tangent') {
      const key = this.points.length === 1 ? 'tanEnd' : 'tanDir';
      this.setStep(prompts[key], { options });
      return;
    }

    const key = this.points.length === 1 ? 'threePtSecond' : 'threePtThird';
    this.setStep(prompts[key], { options });
  }

  _ensurePreviewItems() {
    const hudLayer = this.getHudLayer();
    if (!this.previewArc) {
      this.previewArc = new this.paper.Path({
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }
    if (!this.previewGuideLine) {
      this.previewGuideLine = new this.paper.Path.Line({
        from: [0, 0],
        to: [0, 0],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }
    if (!this.previewSecondaryLine) {
      this.previewSecondaryLine = new this.paper.Path.Line({
        from: [0, 0],
        to: [0, 0],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }
    if (this.previewArc.parent !== hudLayer) hudLayer.addChild(this.previewArc);
    if (this.previewGuideLine.parent !== hudLayer) hudLayer.addChild(this.previewGuideLine);
    if (this.previewSecondaryLine.parent !== hudLayer) hudLayer.addChild(this.previewSecondaryLine);
  }

  _resetCenterWinding(startPt = null, centerPt = null) {
    this._accumulatedSweepDeg = 0;
    if (startPt && centerPt && centerPt.getDistance(startPt) >= ArcEntity.MIN_RADIUS) {
      this._lastTrackAngleDeg = Math.atan2(startPt.y - centerPt.y, startPt.x - centerPt.x) * RAD_TO_DEG;
    } else {
      this._lastTrackAngleDeg = null;
    }
  }

  _updateCenterWinding(targetPt) {
    if (this.creationMode !== 'center' || this.points.length !== 2 || !targetPt) return;
    const [center, startPt] = this.points;
    if (center.getDistance(targetPt) < ArcEntity.MIN_RADIUS) return;
    if (this._lastTrackAngleDeg === null) {
      this._resetCenterWinding(startPt, center);
    }
    if (this._lastTrackAngleDeg === null) return;

    const currDeg = Math.atan2(targetPt.y - center.y, targetPt.x - center.x) * RAD_TO_DEG;
    let delta = ((currDeg - this._lastTrackAngleDeg + 540) % 360) - 180;
    if (Math.abs(delta) < 1e-6) return;
    if (delta === -180 && this._accumulatedSweepDeg > 0) delta = 180;

    const nextAcc = this._accumulatedSweepDeg + delta;
    if (nextAcc > -359.99 && nextAcc < 359.99) {
      this._accumulatedSweepDeg = nextAcc;
    }
    this._lastTrackAngleDeg = currDeg;
  }

  _computeArcGeometry(targetPt) {
    if (!targetPt || this.points.length === 0) return null;

    if (this.creationMode === 'center' && this.points.length === 2) {
      const [center, startPt] = this.points;
      const radius = center.getDistance(startPt);
      if (radius < ArcEntity.MIN_RADIUS || center.getDistance(targetPt) < ArcEntity.MIN_RADIUS) return null;
      const startAngle = ArcEntity.normalizeAngle(Math.atan2(startPt.y - center.y, startPt.x - center.x) * RAD_TO_DEG);
      const endAngle = ArcEntity.normalizeAngle(Math.atan2(targetPt.y - center.y, targetPt.x - center.x) * RAD_TO_DEG);
      let anticlockwise;
      if (Math.abs(this._accumulatedSweepDeg) > 1e-4) {
        const windingAnticlockwise = this._accumulatedSweepDeg < 0;
        anticlockwise = this.invertDirection ? !windingAnticlockwise : windingAnticlockwise;
      } else {
        const cwSweep = ArcEntity.computeSweep(startAngle, endAngle, false);
        const shortestAnticlockwise = cwSweep > 180;
        anticlockwise = this.invertDirection ? !shortestAnticlockwise : shortestAnticlockwise;
      }
      const sweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
      if (sweep < 0.01 || sweep > 359.99) return null;
      return { center, radius, startAngle, endAngle, anticlockwise, sweep };
    }

    if (this.creationMode === 'semicircle' && this.points.length === 1) {
      const p1 = this.points[0];
      const dist = p1.getDistance(targetPt);
      if (dist < ArcEntity.MIN_RADIUS * 2) return null;
      const center = p1.add(targetPt).multiply(0.5);
      const radius = dist / 2;
      const startAngle = ArcEntity.normalizeAngle(Math.atan2(p1.y - center.y, p1.x - center.x) * RAD_TO_DEG);
      const endAngle = ArcEntity.normalizeAngle(startAngle + 180);
      return { center, radius, startAngle, endAngle, anticlockwise: this.invertDirection, sweep: 180 };
    }

    if (this.creationMode === '3pt' && this.points.length === 2) {
      const solved = ArcEntity.circleFromThreePoints(this.points[0], targetPt, this.points[1], this.paper.Point);
      if (!solved) return null;
      const sweep = ArcEntity.computeSweep(solved.startAngle, solved.endAngle, solved.anticlockwise);
      if (sweep < 0.01 || sweep > 359.99) return null;
      return { ...solved, sweep };
    }

    if (this.creationMode === 'tangent' && this.points.length === 2) {
      const tangentDir = targetPt.subtract(this.points[0]);
      return ArcEntity.arcFromStartTangentEnd(this.points[0], tangentDir, this.points[1], this.paper.Point);
    }

    return null;
  }

  _syncPreview({ arcGeom = null, lineFrom = null, lineTo = null, secFrom = null, secTo = null, valid = true } = {}) {
    this._ensurePreviewItems();
    const style = this.resolvePreviewStyle({ valid });

    if (arcGeom) {
      const midAngle = ArcEntity.computeMidAngle(arcGeom.startAngle, arcGeom.endAngle, arcGeom.anticlockwise);
      const from = ArcEntity._pointOnCircle(arcGeom.center, arcGeom.radius, arcGeom.startAngle, this.paper.Point);
      const through = ArcEntity._pointOnCircle(arcGeom.center, arcGeom.radius, midAngle, this.paper.Point);
      const to = ArcEntity._pointOnCircle(arcGeom.center, arcGeom.radius, arcGeom.endAngle, this.paper.Point);
      const tempArc = new this.paper.Path.Arc({ from, through, to, insert: false });
      this.previewArc.segments = tempArc.segments;
      tempArc.remove();

      this.previewArc.visible = true;
      this.previewArc.strokeColor = style.color;
      this.previewArc.strokeWidth = style.strokeWidth;
      this.previewArc.dashArray = style.dashArray;
      this.previewArc.opacity = style.opacity;
    } else {
      this.previewArc.visible = false;
    }

    if (lineFrom && lineTo) {
      this.previewGuideLine.visible = true;
      this.previewGuideLine.segments[0].point.set(lineFrom.x, lineFrom.y);
      this.previewGuideLine.segments[1].point.set(lineTo.x, lineTo.y);
      this.previewGuideLine.strokeColor = style.color;
      this.previewGuideLine.strokeWidth = style.strokeWidth;
      this.previewGuideLine.dashArray = style.dashArray;
      this.previewGuideLine.opacity = style.opacity;
    } else {
      this.previewGuideLine.visible = false;
    }

    if (secFrom && secTo) {
      this.previewSecondaryLine.visible = true;
      this.previewSecondaryLine.segments[0].point.set(secFrom.x, secFrom.y);
      this.previewSecondaryLine.segments[1].point.set(secTo.x, secTo.y);
      this.previewSecondaryLine.strokeColor = style.color;
      this.previewSecondaryLine.strokeWidth = style.strokeWidth;
      this.previewSecondaryLine.dashArray = style.dashArray;
      this.previewSecondaryLine.opacity = style.opacity;
    } else {
      this.previewSecondaryLine.visible = false;
    }
  }

  _resolvePointerTarget(rawPoint, isShift = false) {
    if (this.points.length === 0) {
      return this.runtime.resolveConstrainedPoint(rawPoint);
    }
    if (this.creationMode === '3pt' && this.points.length === 2) {
      return this.runtime.resolveConstrainedPoint(rawPoint, { fromPoint: null, disableFromPoint: true });
    }
    const refPt = (this.creationMode === 'center' || (this.creationMode === 'tangent' && this.points.length === 2))
      ? this.points[0]
      : this.points[this.points.length - 1];
    return this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: refPt,
      isShift,
      selectedPointsCoords: this.points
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

    this._updateCenterWinding(pt);
    const arcGeom = this._computeArcGeometry(pt);
    const isSuppressed = this._shouldSuppressInvalidVisual(pt);
    if (arcGeom) {
      let guideFrom = this.points[0];
      let guideTo = this.creationMode === '3pt' ? this.points[1] : pt;
      let secFrom = null;
      let secTo = null;
      let labelEndPt = pt;

      if (this.creationMode === 'center') {
        guideFrom = arcGeom.center;
        guideTo = this.points[1];
        secFrom = arcGeom.center;
        const distToCursor = arcGeom.center.getDistance(pt);
        if (distToCursor < arcGeom.radius && distToCursor > 1e-6) {
          const dir = pt.subtract(arcGeom.center).normalize();
          secTo = arcGeom.center.add(dir.multiply(arcGeom.radius));
        } else {
          secTo = pt;
        }
        labelEndPt = secTo;
      }

      this._syncPreview({ arcGeom, lineFrom: guideFrom, lineTo: guideTo, secFrom, secTo, valid: true });
      this.runtime.hud.updateFeedbackLabels(arcGeom.center, labelEndPt, {
        primaryLabel: 'R',
        primaryValue: arcGeom.radius,
        secondaryLabel: 'Áng',
        secondaryValue: `${arcGeom.sweep.toFixed(1)}°`
      });
    } else if (this.creationMode === 'center' && this.points.length === 2) {
      this._syncPreview({ arcGeom: null, lineFrom: this.points[0], lineTo: this.points[1], valid: isSuppressed });
      this.runtime.hud.updateFeedbackLabels(this.points[0], this.points[1]);
    } else if (this.creationMode === 'tangent' && this.points.length === 2) {
      this._syncPreview({ arcGeom: null, lineFrom: this.points[0], lineTo: pt, valid: isSuppressed });
      this.runtime.hud.updateFeedbackLabels(this.points[0], pt);
    } else {
      const p0 = this.points[0];
      const valid = isSuppressed ? true : (p0.getDistance(pt) >= ArcEntity.MIN_RADIUS);
      this._syncPreview({ arcGeom: null, lineFrom: p0, lineTo: pt, valid });
      this.runtime.hud.updateFeedbackLabels(p0, pt);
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

  _advanceToPoint(pt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.arc.logs;

    const refCheckPt = ((this.creationMode === 'tangent' || this.creationMode === '3pt') && this.points.length === 2)
      ? this.points[0]
      : this.points[this.points.length - 1];
    if (this.points.length > 0 && refCheckPt.getDistance(pt) < ArcEntity.MIN_RADIUS) {
      this.logTagged(logs.samePoint);
      return;
    }
    if (this.creationMode === '3pt' && this.points.length === 2 && this.points[1].getDistance(pt) < ArcEntity.MIN_RADIUS) {
      this.logTagged(logs.samePoint);
      return;
    }

    const isFinalStep =
      (this.creationMode === 'semicircle' && this.points.length === 1) ||
      ((this.creationMode === 'center' || this.creationMode === '3pt' || this.creationMode === 'tangent') && this.points.length === 2);

    if (!isFinalStep) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
      this.points.push(pt.clone());
      if (this.creationMode === 'center' && this.points.length === 2) {
        this._resetCenterWinding(this.points[1], this.points[0]);
      }
      this._suppressInvalidAnchor = pt.clone();
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    this._updateCenterWinding(pt);
    const arcGeom = this._computeArcGeometry(pt);
    if (!arcGeom) {
      const errMsg = this.creationMode === '3pt'
        ? logs.collinearPoints
        : this.creationMode === 'tangent'
          ? logs.collinearTangent
          : logs.invalidSweep;
      this.logTagged(errMsg);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
    const arcItem = this.service.createArcEntity(
      arcGeom.center,
      arcGeom.radius,
      arcGeom.startAngle,
      arcGeom.endAngle,
      { anticlockwise: arcGeom.anticlockwise }
    );

    if (arcItem) {
      this.commitNewEntity(arcItem, 'Arco');
      this.logTagged(logs.created({
        name: arcItem.name || 'Arco',
        center: this.formatCoords(arcGeom.center),
        radius: arcGeom.radius.toFixed(2),
        angle: arcGeom.sweep.toFixed(1)
      }));
    }

    this.hasCreatedInSession = true;
    this.resetTool(true);
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    const pt = this._resolvePointerTarget(event.point, Boolean(event.event?.shiftKey));
    this._advanceToPoint(pt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this.runtime.hud.clear();
    const pt = this._resolvePointerTarget(event.point, Boolean(event.event?.shiftKey));
    this._renderStepPreview(pt);
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.arc;
    const refPt = ((this.creationMode === 'tangent' || this.creationMode === '3pt') && this.points.length === 2)
      ? this.points[0]
      : (this.points.length > 0 ? this.points[this.points.length - 1] : null);

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: refPt,
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.centerMode)) {
        this.creationMode = 'center';
        this.logTagged(logs.modeChanged({ modeLabel: MODE_LABELS.center }));
        this._announceStep();
      } else if (this._isOption(parsed, options.threePtMode)) {
        this.creationMode = '3pt';
        this.logTagged(logs.modeChanged({ modeLabel: MODE_LABELS['3pt'] }));
        this._announceStep();
      } else if (this._isOption(parsed, options.semicircleMode)) {
        this.creationMode = 'semicircle';
        this.logTagged(logs.modeChanged({ modeLabel: MODE_LABELS.semicircle }));
        this._announceStep();
      } else if (this._isOption(parsed, options.tangentMode)) {
        this.creationMode = 'tangent';
        this.logTagged(logs.modeChanged({ modeLabel: MODE_LABELS.tangent }));
        this._announceStep();
      } else if (this._isOption(parsed, options.flip)) {
        if (this.creationMode === 'center' && Math.abs(this._accumulatedSweepDeg) > 1e-4) {
          this._accumulatedSweepDeg = this._accumulatedSweepDeg >= 0
            ? -(360 - Math.abs(this._accumulatedSweepDeg))
            : (360 - Math.abs(this._accumulatedSweepDeg));
        } else {
          this.invertDirection = !this.invertDirection;
        }
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      this._advanceToPoint(parsed.point);
      return true;
    }
    return false;
  }

  onConfirmDefault() {
    if (this.points.length === 0 && this.hasCreatedInSession) {
      this.completeTool();
      return true;
    }
    return false;
  }

  onUndo() {
    if (this.points.length === 0) return false;
    const removedPt = this.points.pop();
    this._resetCenterWinding();
    this._suppressInvalidAnchor = null;
    this.clearPreviews();
    this.runtime.hud.clear();
    this.logTagged(CAD_CATALOG.tools.arc.logs.undoPoint({ coords: this.formatCoords(removedPt) }));
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
    return true;
  }

  clearPreviews() {
    if (this.previewArc) {
      this.previewArc.remove();
      this.previewArc = null;
    }
    if (this.previewGuideLine) {
      this.previewGuideLine.remove();
      this.previewGuideLine = null;
    }
    if (this.previewSecondaryLine) {
      this.previewSecondaryLine.remove();
      this.previewSecondaryLine = null;
    }
  }

  resetTool(announce = false) {
    this.clearPreviews();
    this.points = [];
    this._resetCenterWinding();
    this.lastCursorPoint = null;
    this._suppressInvalidAnchor = null;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
    this.refreshUndoRedoUI();
  }

  cancel() {
    this.hasCreatedInSession = false;
    this.resetTool(false);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();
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
