/**
 * tools/curve/BSplineTool.js - Herramienta para dibujado de curvas B-Spline cúbicas
 * (grado 3, peso 1) definidas por polígono de control.
 */

import { BaseTool } from '../BaseTool.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { CAD_THEME } from '../../config/cadTheme.js';
import { BSplineEntity } from '../../entities/BSplineEntity.js';

export class BSplineTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('bspline', { defaultPromptKey: 'start' });
    this.controlPoints = [];
    this.redoPoints = [];
    this.previewLine = null;
    this.previewPolygon = null;
    this.previewCurve = null;
    this.lastCursorPoint = null;
  }

  onActivate() {
    this.clearPreviews();
    this.controlPoints = [];
    this.redoPoints = [];
    this.lastCursorPoint = null;
    this._announceStep();
  }

  _getCurrentOptions() {
    const count = this.controlPoints.length;
    if (count === 0) return [];
    const { undo, close, finish } = CAD_CATALOG.tools.bspline.options;
    const options = [{ ...undo, active: false }];
    if (count >= 3) options.push({ ...close, active: false });
    if (count >= 2) options.push({ ...finish, active: false });
    return options;
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.bspline;
    const prompt = this.controlPoints.length === 0 ? prompts.start : prompts.next;
    this.setStep(prompt, { options: this._getCurrentOptions() });
  }

  _resolveNextPoint(rawPoint, isShift) {
    const fromPoint = this.controlPoints.length > 0
      ? this.controlPoints[this.controlPoints.length - 1]
      : null;
    const customSnapPoints = [];
    for (let i = 0; i < this.controlPoints.length - 1; i += 1) {
      const p = this.controlPoints[i];
      customSnapPoints.push({
        point: p.clone(),
        type: 'endpoint',
        entity: null,
        priority: 1
      });
    }
    let staticPath = null;
    if (this.controlPoints.length >= 4 && rawPoint) {
      const staticSpanCount = this.controlPoints.length - 3;
      const allPts = [...this.controlPoints, rawPoint];
      const segments = BSplineEntity._buildSegmentsFromControlPoints(this.paper, allPts);
      const tempCurve = new this.paper.Path({ segments, insert: false });
      const staticSegs = tempCurve.segments.slice(0, staticSpanCount + 1).map((seg) => seg.clone());
      tempCurve.remove();
      if (staticSegs.length >= 2) {
        staticPath = new this.paper.Path({
          segments: staticSegs,
          strokeColor: '#000000',
          insert: false
        });
      }
    }
    try {
      return this.runtime.resolveConstrainedPoint(rawPoint, {
        fromPoint,
        isShift,
        path: staticPath,
        disableFromPoint: this.controlPoints.length >= 2,
        customSnapPoints: customSnapPoints.length > 0 ? customSnapPoints : null
      });
    } finally {
      staticPath?.remove();
    }
  }

  _ensurePreviewPolygon() {
    if (this.previewPolygon) return this.previewPolygon;
    const zoom = this.paper.view?.zoom || 1;
    const entityColor = CAD_THEME.properties.customFallbackColor;
    const rb = CAD_THEME.rubberBand;
    const dash = Array.isArray(rb.dashArrayPx) ? rb.dashArrayPx.map((d) => d / zoom) : [2 / zoom, 2 / zoom];
    this.previewPolygon = new this.paper.Path({
      strokeColor: entityColor,
      strokeWidth: 1 / zoom,
      dashArray: dash,
      fillColor: null,
      insert: false
    });
    const hudLayer = this.runtime.hudLayer || this.paper.project.activeLayer;
    hudLayer.addChild(this.previewPolygon);
    return this.previewPolygon;
  }

  _ensurePreviewCurve() {
    if (this.previewCurve) return this.previewCurve;
    const zoom = this.paper.view?.zoom || 1;
    const color = CAD_THEME.properties.customFallbackColor;
    this.previewCurve = new this.paper.Path({
      strokeColor: color,
      strokeWidth: 1.5 / zoom,
      fillColor: null,
      insert: false
    });
    const hudLayer = this.runtime.hudLayer || this.paper.project.activeLayer;
    hudLayer.addChild(this.previewCurve);
    return this.previewCurve;
  }

  _refreshPreviewFromMouse(shiftOverride = null) {
    const cursorPt = this.runtime.lastMousePoint || this.lastCursorPoint;
    const isShift = shiftOverride !== null ? shiftOverride : Boolean(this.runtime.isShiftPressed);
    this.runtime.hud.clear();

    if (this.controlPoints.length === 0 || !cursorPt) {
      if (cursorPt) {
        this.runtime.hud.updateHUD(this._resolveNextPoint(cursorPt, isShift));
      }
      this.clearPreviews();
      this.paper.view.update();
      return;
    }

    const pt = this._resolveNextPoint(cursorPt, isShift);
    const lastPt = this.controlPoints[this.controlPoints.length - 1];
    const allPts = [...this.controlPoints, pt];

    this.runtime.hud.updateHUD(pt);
    this.previewLine = this.syncLineGuide(this.previewLine, lastPt, pt);
    this.runtime.hud.updateFeedbackLabels(lastPt, pt);

    const zoom = this.paper.view?.zoom || 1;
    if (this.controlPoints.length >= 2) {
      const entityColor = CAD_THEME.properties.customFallbackColor;
      const rb = CAD_THEME.rubberBand;
      const dash = Array.isArray(rb.dashArrayPx) ? rb.dashArrayPx.map((d) => d / zoom) : [2 / zoom, 2 / zoom];
      const poly = this._ensurePreviewPolygon();
      poly.removeSegments();
      poly.addSegments(this.controlPoints.map((p) => p.clone()));
      poly.strokeColor = entityColor;
      poly.strokeWidth = 1 / zoom;
      poly.dashArray = dash;
    } else if (this.previewPolygon) {
      this.previewPolygon.remove();
      this.previewPolygon = null;
    }

    const curve = this._ensurePreviewCurve();
    const segments = BSplineEntity._buildSegmentsFromControlPoints(this.paper, allPts);
    curve.removeSegments();
    curve.addSegments(segments);
    curve.strokeWidth = 1.5 / zoom;

    this.paper.view.update();
  }

  _getCursorDirection() {
    if (this.controlPoints.length === 0) return null;
    const lastPt = this.controlPoints[this.controlPoints.length - 1];

    if (this.previewLine?.lastSegment) {
      const vec = this.previewLine.lastSegment.point.subtract(lastPt);
      if (vec.length >= 0.001) return vec;
    }

    const cursorPt = this.runtime.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return null;
    const pt = this._resolveNextPoint(cursorPt, Boolean(this.runtime.isShiftPressed));
    const vec = pt.subtract(lastPt);
    return vec.length >= 0.001 ? vec : null;
  }

  _addControlPoint(pt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const { logs } = CAD_CATALOG.tools.bspline;

    if (this.controlPoints.length > 0) {
      const lastPt = this.controlPoints[this.controlPoints.length - 1];
      if (lastPt.getDistance(pt) < 0.001) {
        this.logTagged(logs.samePoint);
        return;
      }
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(pt));
    this.controlPoints.push(pt.clone());
    this.redoPoints = [];
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onUndo() {
    if (this.controlPoints.length === 0) return false;
    const { logs } = CAD_CATALOG.tools.bspline;
    const removedPt = this.controlPoints.pop();
    this.redoPoints.push(removedPt.clone());

    if (this.controlPoints.length === 0) {
      this.clearPreviews();
      this.runtime.hud.clear();
      this.logTagged(logs.undoStart({ coords: this.formatCoords(removedPt) }));
    } else {
      const currentLast = this.controlPoints[this.controlPoints.length - 1];
      this.logTagged(logs.undoPoint({ coords: this.formatCoords(currentLast) }));
    }

    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
    return true;
  }

  onRedo() {
    if (this.redoPoints.length === 0) {
      this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
      return true;
    }
    const { logs } = CAD_CATALOG.tools.bspline;
    const restoredPt = this.redoPoints.pop();
    const wasEmpty = this.controlPoints.length === 0;
    this.controlPoints.push(restoredPt.clone());

    if (wasEmpty) {
      this.logTagged(logs.redoStart({ coords: this.formatCoords(restoredPt) }));
    } else {
      this.logTagged(logs.redoPoint({ coords: this.formatCoords(restoredPt) }));
    }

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
    const pt = this._resolveNextPoint(event.point, Boolean(event.event?.shiftKey));
    this._addControlPoint(pt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse(Boolean(event.event?.shiftKey));
  }

  clearPreviews() {
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
    if (this.previewPolygon) {
      this.previewPolygon.remove();
      this.previewPolygon = null;
    }
    if (this.previewCurve) {
      this.previewCurve.remove();
      this.previewCurve = null;
    }
  }

  _finishBSpline({ closed = false } = {}) {
    const { logs } = CAD_CATALOG.tools.bspline;
    const pts = this.controlPoints;
    const lastPt = pts.length > 0 ? pts[pts.length - 1] : null;
    const isClosed = Boolean(closed) && pts.length >= 3;
    this.clearPreviews();
    this.redoPoints = [];

    if (pts.length >= BSplineEntity.MIN_CONTROL_POINTS) {
      const entityFactory = this.service.entityFactory || this.service.factory;
      const paperItem = entityFactory
        ? entityFactory.createBSplineEntity(pts, { closed: isClosed })
        : BSplineEntity.create(pts, { paper: this.paper, layerManager: this.service.layerManager, closed: isClosed })?.paperItem;
      if (paperItem && paperItem.length >= 0.001) {
        this.controlPoints = [];
        this.commitNewEntity(paperItem, 'B-Spline');
        this.logTagged(logs.created({
          name: paperItem.name || 'B-Spline',
          controlPointCount: pts.length,
          totalLength: paperItem.length.toFixed(2),
          closed: isClosed
        }));
        if (lastPt) {
          this.service.suppressOsnapUntilLeave?.(lastPt);
        }
        this.runtime.hud.clear();
        this.paper.view.update();
        this.completeTool();
        return;
      }
      paperItem?.remove();
    }

    if (lastPt) {
      this.service.suppressOsnapUntilLeave?.(lastPt);
    }
    this.controlPoints = [];
    this.runtime.hud.clear();
    this.paper.view.update();
    this.exitToSelect();
  }

  onConfirmDefault() {
    if (this.controlPoints.length >= 2) {
      this._finishBSpline();
      return;
    }
    if (this.controlPoints.length === 0) {
      this.exitToSelect();
    }
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.bspline;
    const refPt = this.controlPoints.length > 0
      ? this.controlPoints[this.controlPoints.length - 1]
      : null;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: refPt,
      direction: () => this._getCursorDirection(),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.undo)) this.onUndo();
      else if (this._isOption(parsed, options.close)) this._finishBSpline({ closed: true });
      else if (this._isOption(parsed, options.finish)) this._finishBSpline();
      return true;
    }

    if (parsed.type === 'POINT') {
      this._addControlPoint(parsed.point);
      return true;
    }

    return false;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if ((key === 'Enter' || key === 'NumpadEnter') && this.controlPoints.length >= 2) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this._finishBSpline();
      return true;
    }
    return super.onKeyDown(event);
  }

  cancel() {
    if (this.controlPoints.length > 0) {
      this.service.suppressOsnapUntilLeave?.(this.controlPoints[this.controlPoints.length - 1]);
    }
    this.clearPreviews();
    this.controlPoints = [];
    this.redoPoints = [];
    this.runtime.hud.clear();
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.controlPoints.length >= 2) {
      this._finishBSpline();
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
