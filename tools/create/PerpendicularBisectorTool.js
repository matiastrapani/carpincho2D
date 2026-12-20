/**
 * tools/create/PerpendicularBisectorTool.js - Herramienta de construcción de mediatriz
 */

import { BaseTool } from '../BaseTool.js';
import { AddLineCommand } from '../../services/commands/cadCommands.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MIN_VEC_LENGTH = 1e-6;

export class PerpendicularBisectorTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('line_mediatrix', { defaultPromptKey: 'start' });
    this.preservesSelection = false;
    this.preservesEditMode = true;
    this.cursorMode = 'pick';

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.line_mediatrix.displayName,
      entitiesOnly: true
    });

    this.step = 'start'; // 'start' | 'second_point' | 'extend'
    this.bothSides = true;
    this.firstPoint = null;
    this.secondPoint = null;
    this.midPoint = null;
    this.perpDir = null;
    this.pickedSegmentData = null;
    this.hoveredLineEntity = null;
    this.lastCursorPoint = null;

    this.baseHighlight = null;
    this.previewLine = null;
  }

  onActivate() {
    this.resetTool(true);
  }

  _setPhase(phase, cursorMode) {
    this.step = phase;
    if (cursorMode && this.cursorMode !== cursorMode) {
      this.cursorMode = cursorMode;
      this.refreshCursorMode();
    }
  }

  _getCurrentOptions() {
    if (this.step === 'start') return [];
    const optsMeta = CAD_CATALOG.tools.line_mediatrix.options;
    const options = [];
    if (this.step === 'extend') {
      options.push({
        key: optsMeta.bothSides.key,
        label: `${optsMeta.bothSides.label}=${this.bothSides ? 'Sí' : 'No'}`,
        active: this.bothSides
      });
    }
    options.push({ ...optsMeta.undo, active: false });
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.line_mediatrix.prompts;
    if (this.step === 'second_point') {
      this.setStep(prompts.secondPoint, { options: this._getCurrentOptions() });
      return;
    }
    if (this.step === 'extend') {
      this.setStep(prompts.length, { options: this._getCurrentOptions() });
      return;
    }
    this.setStep(prompts.start);
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  _setHoveredLine(entity) {
    if (this.hoveredLineEntity === entity) return;
    this.hoveredLineEntity = entity;
    this.service.hoveredEntity = entity || null;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _extractLinearSegment(entityOrItem, hitPoint = null) {
    const paperItem = this._resolvePaperItem(entityOrItem);
    if (!paperItem || !paperItem.visible) return null;

    const domain = paperItem.data?.entity || (entityOrItem?.paperItem ? entityOrItem : null) || paperItem;
    if (domain?.type === 'point' || paperItem.data?.isPointEntity) return null;

    const curves = paperItem.curves;
    if (!Array.isArray(curves) || curves.length === 0) return null;

    let targetCurve = null;
    let curveIndex = -1;
    if (curves.length === 1) {
      targetCurve = curves[0];
      curveIndex = 0;
    } else if (hitPoint) {
      let bestDist = Infinity;
      for (let i = 0; i < curves.length; i++) {
        const curve = curves[i];
        if (!curve.isStraight()) continue;
        const nearest = curve.getNearestPoint(hitPoint);
        const dist = nearest ? nearest.getDistance(hitPoint) : Infinity;
        if (dist < bestDist) {
          bestDist = dist;
          targetCurve = curve;
          curveIndex = i;
        }
      }
    }

    if (!targetCurve || !targetCurve.isStraight()) return null;
    const p1 = targetCurve.point1?.clone();
    const p2 = targetCurve.point2?.clone();
    if (!p1 || !p2 || p1.getDistance(p2) < MIN_VEC_LENGTH) return null;

    return { entity: domain, paperItem, curveIndex, isMultiSegment: curves.length > 1, p1, p2 };
  }

  _pickLinearTargetAt(point) {
    if (!point) return null;
    const zoom = this.paper.view?.zoom || 1;
    const hits = this.selectionHandler.selectionMenuHandler.getSortedHits(point, 10 / zoom);
    for (const hit of hits) {
      const candidate = hit?.entity;
      if (!candidate || !this.selectionHandler._isEntityAllowed(candidate)) continue;
      const segData = this._extractLinearSegment(candidate, point);
      if (segData) return segData;
    }
    return null;
  }

  _renderBaseHighlight(p1, p2, segData = null) {
    this._clearBaseHighlight();
    if (segData && !segData.isMultiSegment && segData.entity) {
      this.service.selectEntity(segData.entity, false);
      return;
    }
    this.baseHighlight = this.syncLineGuide(this.baseHighlight, p1, p2);
  }

  _clearBaseHighlight() {
    if (this.baseHighlight) {
      this.baseHighlight.remove();
      this.baseHighlight = null;
    }
    if (this.pickedSegmentData && !this.pickedSegmentData.isMultiSegment) {
      this.service.deselectAllEntities();
    }
  }

  _enterExtendPhase(p1, p2, segData = null) {
    if (p1.getDistance(p2) < MIN_VEC_LENGTH) {
      this.logTagged(CAD_CATALOG.tools.line_mediatrix.logs.samePoint);
      return;
    }
    this._setHoveredLine(null);
    this.firstPoint = p1.clone();
    this.secondPoint = p2.clone();
    this.pickedSegmentData = segData;
    this.midPoint = p1.add(p2).multiply(0.5);

    const tangent = p2.subtract(p1).normalize();
    this.perpDir = new this.paper.Point(-tangent.y, tangent.x);

    this._renderBaseHighlight(this.firstPoint, this.secondPoint, segData);
    this._setPhase('extend', 'draw');
    if (segData) {
      this.logTagged(CAD_CATALOG.tools.line_mediatrix.logs.segmentPicked({
        name: segData.entity?.name || 'Segmento'
      }));
    }
    this._announceStep();
    this._refreshPreviewFromMouse();
  }

  _computeBisectorEndpoints(targetPt) {
    if (!this.midPoint || !this.perpDir || !targetPt) return null;
    const signedDist = targetPt.subtract(this.midPoint).dot(this.perpDir);
    const absDist = Math.abs(signedDist);
    if (absDist < MIN_VEC_LENGTH) return null;

    const dir = signedDist >= 0 ? this.perpDir : this.perpDir.negate();
    const endPt = this.midPoint.add(dir.multiply(absDist));
    const startPt = this.bothSides
      ? this.midPoint.subtract(dir.multiply(absDist))
      : this.midPoint.clone();

    return { startPt, endPt, dir, halfLength: absDist };
  }

  _getActiveNormalDirection() {
    if (!this.midPoint || !this.perpDir) return null;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return this.perpDir.clone();
    const signed = cursorPt.subtract(this.midPoint).dot(this.perpDir);
    if (Math.abs(signed) < MIN_VEC_LENGTH) return this.perpDir.clone();
    return signed >= 0 ? this.perpDir.clone() : this.perpDir.negate();
  }

  _consolidateBisector(startPt, endPt, { logInput = false } = {}) {
    const logs = CAD_CATALOG.tools.line_mediatrix.logs;
    if (!startPt || !endPt || startPt.getDistance(endPt) < 0.001) {
      this.logTagged(logs.zeroLength);
      return;
    }

    if (logInput) {
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(endPt));
    }

    const { length, angleDeg } = this.computeSegmentMetrics(startPt, endPt);
    const midCoords = this.formatCoords(this.midPoint);
    const lineEntity = this.service.createLineEntity(startPt, endPt, true, 1);

    if (lineEntity) {
      this.commitNewEntity(lineEntity, 'Línea', AddLineCommand);
      this.logTagged(logs.created({
        name: lineEntity.name || 'Línea',
        midCoords,
        length: length.toFixed(2),
        angle: angleDeg.toFixed(1)
      }));
    }

    this.service.suppressOsnapUntilLeave?.(endPt);
    this.resetTool(true);
  }

  _refreshPreviewFromMouse() {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) {
      this.clearPreviews();
      this.runtime.hud.clear();
      this.paper.view.update();
      return;
    }

    if (this.selectionHandler.isMenuOpen()) return;
    this.runtime.hud.clear();

    if (this.step === 'start') {
      const osnap = this.service.calculateOsnap(cursorPt);
      const hasEntityOsnap = Boolean(osnap && osnap.type && osnap.type !== 'grid');
      if (hasEntityOsnap) {
        this._setHoveredLine(null);
        this.runtime.hud.renderSnapMarker(osnap.point, osnap.type);
        this.runtime.hud.updateHUD(osnap.point);
      } else {
        this.runtime.hud.renderSnapMarker(
          osnap?.type === 'grid' ? osnap.point : null,
          osnap?.type === 'grid' ? 'grid' : null
        );
        const lineHit = this._pickLinearTargetAt(cursorPt);
        this._setHoveredLine(lineHit && !lineHit.isMultiSegment ? lineHit.entity : null);
        this.runtime.hud.updateHUD(osnap?.type === 'grid' ? osnap.point : cursorPt);
      }
      this.paper.view.update();
      return;
    }

    if (this.step === 'second_point' && this.firstPoint) {
      this._setHoveredLine(null);
      const pt = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: this.firstPoint,
        isShift: Boolean(this.runtime.isShiftPressed),
        selectedPointsCoords: [this.firstPoint]
      });
      this.runtime.hud.updateHUD(pt);
      this.previewLine = this.syncLineGuide(this.previewLine, this.firstPoint, pt);
      this.runtime.hud.updateFeedbackLabels(this.firstPoint, pt);
      this.paper.view.update();
      return;
    }

    if (this.step === 'extend' && this.midPoint) {
      this._setHoveredLine(null);
      const snappedPt = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: this.midPoint,
        isShift: false,
        selectedPointsCoords: [this.midPoint]
      });
      const span = this._computeBisectorEndpoints(snappedPt);
      if (span) {
        this.runtime.hud.updateHUD(span.endPt);
        this.previewLine = this.syncLineGuide(this.previewLine, span.startPt, span.endPt);
        this.runtime.hud.updateFeedbackLabels(span.startPt, span.endPt);
      } else {
        if (this.previewLine) this.previewLine.visible = false;
        this.runtime.hud.updateHUD(this.midPoint);
        this.runtime.hud.hideFeedbackLabels();
      }
      this.paper.view.update();
    }
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    const isShift = Boolean(event.event?.shiftKey);

    if (this.step === 'start') {
      const clickPt = event.point.clone();
      const osnap = this.service.calculateOsnap(clickPt);
      const hasEntityOsnap = Boolean(osnap && osnap.type && osnap.type !== 'grid');

      if (hasEntityOsnap) {
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(osnap.point));
        this.firstPoint = osnap.point.clone();
        this._setPhase('second_point', 'draw');
        this._announceStep();
        this._refreshPreviewFromMouse();
        return;
      }

      const resolvedByMenu = this.selectionHandler.pickSingleEntity(event, {
        filter: (ent) => Boolean(this._extractLinearSegment(ent, clickPt)),
        onPicked: (chosenEntity) => {
          const segData = this._extractLinearSegment(chosenEntity, clickPt);
          if (segData) this._enterExtendPhase(segData.p1, segData.p2, segData);
        }
      });
      if (resolvedByMenu) return;

      const pt = this.runtime.resolveConstrainedPoint(clickPt, { isShift });
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));
      this.firstPoint = pt.clone();
      this._setPhase('second_point', 'draw');
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    if (this.step === 'second_point' && this.firstPoint) {
      const pt = this.runtime.resolveConstrainedPoint(event.point, {
        fromPoint: this.firstPoint,
        isShift,
        selectedPointsCoords: [this.firstPoint]
      });
      if (this.firstPoint.getDistance(pt) < MIN_VEC_LENGTH) {
        this.logTagged(CAD_CATALOG.tools.line_mediatrix.logs.samePoint);
        return;
      }
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));
      this._enterExtendPhase(this.firstPoint, pt, null);
      return;
    }

    if (this.step === 'extend' && this.midPoint) {
      const snappedPt = this.runtime.resolveConstrainedPoint(event.point, {
        fromPoint: this.midPoint,
        isShift: false,
        selectedPointsCoords: [this.midPoint]
      });
      const span = this._computeBisectorEndpoints(snappedPt);
      if (!span) {
        this.logTagged(CAD_CATALOG.tools.line_mediatrix.logs.zeroLength);
        return;
      }
      this._consolidateBisector(span.startPt, span.endPt, { logInput: true });
    }
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse();
  }

  onUndo() {
    if (this.step === 'start') return false;
    const logs = CAD_CATALOG.tools.line_mediatrix.logs;

    if (this.step === 'extend' && !this.pickedSegmentData && this.firstPoint) {
      this._clearBaseHighlight();
      this.secondPoint = null;
      this.midPoint = null;
      this.perpDir = null;
      this._setPhase('second_point', 'draw');
      this.logTagged(logs.undoStep);
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }

    this.logTagged(logs.undoStep);
    this.resetTool(true);
    return true;
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.line_mediatrix.options;
    const logs = CAD_CATALOG.tools.line_mediatrix.logs;
    const refPoint = this.step === 'extend' ? this.midPoint : this.firstPoint;

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: refPoint,
      direction: () => this._getActiveNormalDirection(),
      numberAsDistance: this.step !== 'start',
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, optsMeta.bothSides) && this.step === 'extend') {
        this.bothSides = !this.bothSides;
        this.logTagged(logs.modeChanged({ bothSides: this.bothSides }));
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, optsMeta.undo)) {
        this.onUndo();
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.step === 'start') {
        this.firstPoint = parsed.point.clone();
        this._setPhase('second_point', 'draw');
        this._announceStep();
        this._refreshPreviewFromMouse();
        return true;
      }
      if (this.step === 'second_point') {
        this._enterExtendPhase(this.firstPoint, parsed.point, null);
        return true;
      }
      if (this.step === 'extend') {
        const span = this._computeBisectorEndpoints(parsed.point);
        if (!span) {
          this.logTagged(logs.zeroLength);
          return true;
        }
        this._consolidateBisector(span.startPt, span.endPt);
        return true;
      }
    }

    return false;
  }

  onConfirmDefault() {
    if (this.step === 'start') {
      this.exitToSelect();
    }
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if ((key === 'Enter' || key === 'NumpadEnter') && this.step === 'start') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this.exitToSelect();
      return true;
    }
    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.step !== 'start') {
      this.resetTool(true);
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

  clearPreviews() {
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
    this._setHoveredLine(null);
  }

  resetTool(announce = false) {
    this.selectionHandler.reset();
    this.clearPreviews();
    this._clearBaseHighlight();
    this.firstPoint = null;
    this.secondPoint = null;
    this.midPoint = null;
    this.perpDir = null;
    this.pickedSegmentData = null;
    this.lastCursorPoint = null;
    this._setPhase('start', 'pick');
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
  }

  cancel() {
    this.selectionHandler.cleanup();
    this.resetTool(false);
  }
}
