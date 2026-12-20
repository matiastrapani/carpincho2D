/**
 * tools/transform/ScaleTool.js - Herramienta Escala uniforme por factor numérico o referencia de 2 puntos
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { SegmentChainCloner } from './helpers/SegmentChainCloner.js';
import { TransformSnapshotHelper } from './helpers/TransformSnapshotHelper.js';
import { ScaleGuideRenderer } from '../../services/renderers/ScaleGuideRenderer.js';
import { ScaleGeometryHelper } from './helpers/ScaleGeometryHelper.js';
import { ScaleCommitHelper } from './helpers/ScaleCommitHelper.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MIN_REF_DIST = 1e-6;

export class ScaleTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'scale', { allowSubElements: true });
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, this.selectionPhase);
    this.snapshotHelper = new TransformSnapshotHelper(cadService);
    this.guideRenderer = new ScaleGuideRenderer({
      runtime: cadRuntime,
      getHudLayer: () => this.getHudLayer(),
      resolvePreviewStyle: (opts) => this.resolvePreviewStyle(opts),
      syncLineGuide: (line, p1, p2, opts) => this.syncLineGuide(line, p1, p2, opts)
    });
    this.commitHelper = new ScaleCommitHelper(this);
    this.copyMode = false;
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.copiesPlacedCount = 0;
    this.refPoint = null;
  }

  _getCurrentOptions() {
    const { options } = CAD_CATALOG.tools.scale;
    const copyOpt = this.copyMode
      ? { ...options.copyOn, active: true }
      : { ...options.copyOff, active: false };

    if (this.phase === 'PICK_BASE_POINT') {
      const list = [copyOpt];
      if (this.copyMode && this.copiesPlacedCount > 0) {
        list.push({ ...options.undo, active: false }, { ...options.finish, active: false });
      }
      return list;
    }

    if (this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT') {
      const list = [copyOpt, { ...options.undo, active: false }];
      if (this.copyMode && this.copiesPlacedCount > 0) {
        list.push({ ...options.finish, active: false });
      }
      return list;
    }
    return [];
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.scale;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') this.setStep(prompts.select, { options });
    else if (this.phase === 'PICK_BASE_POINT') this.setStep(prompts.basePoint, { options });
    else if (this.phase === 'PICK_REF_POINT') this.setStep(prompts.refPoint, { options });
    else this.setStep(prompts.destPoint, { options });
  }

  onActivate() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.lastCursorPoint = null;
    this.copiesPlacedCount = 0;
    this._clearDragHold();

    const plan = this.chainCloner.extractSelectionPlan();
    if (plan.hasAnyTarget) {
      this._enterBasePointPhase(plan);
    } else {
      this.phase = 'SELECT_OBJECTS';
      this.refreshCursorMode();
      this.selectionPhase.refreshSelectionVisuals();
    }
  }

  _hasValidSelection() {
    return this.chainCloner.extractSelectionPlan().hasAnyTarget;
  }

  _getSelectionSummary(plan = null) {
    const activePlan = plan || this.chainCloner.extractSelectionPlan();
    const entCount = activePlan.rawEntities.length;
    const segCount = activePlan.segmentChains.reduce((acc, ch) => acc + ch.curveCount, 0);
    const parts = [];
    if (entCount === 1) {
      const ent = activePlan.rawEntities[0];
      parts.push(ent?.name || ent?.data?.name || '1 entidad');
    } else if (entCount > 1) {
      parts.push(`${entCount} entidades`);
    }
    if (segCount === 1) parts.push('1 segmento');
    else if (segCount > 1) parts.push(`${segCount} segmentos`);
    if (parts.length === 0 && (activePlan.validSegments.length > 0 || activePlan.validHandles.length > 0)) {
      const subTotal = activePlan.validSegments.length + activePlan.validHandles.length;
      parts.push(subTotal === 1 ? '1 subelemento' : `${subTotal} subelementos`);
    }
    return parts.length > 0 ? parts.join(', ') : '1 entidad';
  }

  _enterBasePointPhase(precomputedPlan = null) {
    const { logs } = CAD_CATALOG.tools.scale;
    const plan = precomputedPlan || this.chainCloner.extractSelectionPlan();
    if (!plan.hasAnyTarget) {
      this.logTagged(logs.needSelection);
      return false;
    }

    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.phase = 'PICK_BASE_POINT';
    this.basePoint = null;
    this.refPoint = null;
    this.refreshCursorMode();
    this._refreshView();

    const summary = this._getSelectionSummary(plan);
    const emitInsideGroup = () => {
      const cm = this.runtime?.consoleManager;
      if (cm && !cm.hasActiveCommandGroup?.()) cm.beginCommandGroup();
      this.logTagged(summary);
      if (this.copyMode) {
        if (!plan.hasCopyableTarget && plan.looseCount > 0) this.logTagged(logs.onlyLooseSubElements);
        else if (plan.looseCount > 0) this.logTagged(logs.ignoredLooseSubElements({ count: plan.looseCount }));
      }
      this._announceStep();
    };

    if (this.runtime?.isChangingTool) queueMicrotask(emitInsideGroup);
    else emitInsideGroup();
    return true;
  }

  _captureSourceEntries() {
    const plan = this.chainCloner.extractSelectionPlan();
    const captured = this.snapshotHelper.captureFromPlan(plan);
    this.sourceEntries = captured.sourceEntries;
    this.sourceSegmentChains = captured.sourceSegmentChains;
    this.looseSubElementsCount = captured.looseSubElementsCount;
    this.rectSubElementTargets = captured.rectSubElementTargets;
    this.parametricGripTargets = captured.parametricGripTargets || [];
    this.subElementTargets = captured.subElementTargets;
  }

  _hasCapturedTargets() {
    return (
      this.sourceEntries.length > 0 ||
      this.subElementTargets.length > 0 ||
      this.rectSubElementTargets.length > 0 ||
      this.parametricGripTargets.length > 0
    );
  }

  _restoreInitialStates() {
    this.snapshotHelper.restoreInitialStates({
      sourceEntries: this.sourceEntries,
      rectSubElementTargets: this.rectSubElementTargets,
      parametricGripTargets: this.parametricGripTargets,
      subElementTargets: this.subElementTargets
    });
  }

  _clearVisualGuides() {
    this.guideRenderer.clearAll();
    super._clearVisualGuides();
  }

  _computeFactorFromDest(destPt) {
    if (!this.basePoint || !this.refPoint || !destPt) return null;
    const refDist = this.refPoint.getDistance(this.basePoint);
    if (refDist < MIN_REF_DIST) return null;
    const destDist = destPt.getDistance(this.basePoint);
    const factor = destDist / refDist;
    return ScaleGeometryHelper.isValidFactor(factor) ? factor : null;
  }

  _applyScalePreview(factor) {
    if (!this.basePoint || !ScaleGeometryHelper.isValidFactor(factor)) return;
    if (this.copyMode) {
      if (!this.guideRenderer.hasCopyPreviewGhosts()) {
        this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
      }
      this.guideRenderer.updateCopyPreviewGhosts(factor, this.basePoint);
    } else {
      this._restoreInitialStates();
      this.sourceEntries.forEach(({ domain, paperItem }) => {
        ScaleGeometryHelper.scaleEntity(domain, paperItem, factor, this.basePoint, this.paper);
      });
      this.rectSubElementTargets.forEach((entry) => {
        const scaledAnchor = ScaleGeometryHelper.scalePoint(entry.initialAnchorPt, factor, this.basePoint, this.paper?.Point);
        entry.domain?.updateRectEdit?.(scaledAnchor);
      });
      ScaleGeometryHelper.scaleParametricGrips(this.parametricGripTargets, factor, this.basePoint, this.paper);
      ScaleGeometryHelper.scaleSubElements(this.subElementTargets, factor, this.basePoint, this.paper);
      this._refreshView();
    }
  }

  _resolveScalePoint(rawPoint, isShift = false) {
    if (!this.basePoint || !rawPoint) return rawPoint;
    const shouldIgnoreTransforming = !this.copyMode && this.phase === 'PICK_DEST_POINT';
    const ignoreCtx = shouldIgnoreTransforming
      ? this.snapshotHelper.buildIgnoreContext({
          sourceEntries: this.sourceEntries,
          subElementTargets: this.subElementTargets,
          rectSubElementTargets: this.rectSubElementTargets,
          parametricGripTargets: this.parametricGripTargets
        })
      : {};
    const resolved = this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: this.basePoint,
      isShift,
      ...ignoreCtx
    });
    return resolved || rawPoint;
  }

  _previewScaleTo(rawPoint, isShift = false) {
    if (!this.basePoint || !rawPoint) return;
    const cursorPt = this._resolveScalePoint(rawPoint, isShift);

    if (this.phase === 'PICK_REF_POINT') {
      this.guideRenderer.syncScaleGuides(this.basePoint, cursorPt, null, 1);
      this.paper?.view?.update?.();
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.refPoint) {
      const factor = this._computeFactorFromDest(cursorPt);
      this.guideRenderer.syncScaleGuides(this.basePoint, cursorPt, this.refPoint, factor ?? 0);
      if (factor) this._applyScalePreview(factor);
      this.paper?.view?.update?.();
    }
  }

  _setBasePoint(pt) {
    this._captureSourceEntries();
    if (!this._hasCapturedTargets()) return;
    this.basePoint = pt.clone();
    this.refPoint = null;
    this._clearDragHold();
    if (typeof this.runtime.renderPivotMarker === 'function') this.runtime.renderPivotMarker(this.basePoint);
    if (this.copyMode) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    }
    this.phase = 'PICK_REF_POINT';
    this._announceStep();
  }

  _setRefPoint(pt) {
    const { logs } = CAD_CATALOG.tools.scale;
    if (!this.basePoint || !pt || pt.getDistance(this.basePoint) < MIN_REF_DIST) {
      this.logTagged(logs.samePoint);
      return;
    }
    this.refPoint = pt.clone();
    this.phase = 'PICK_DEST_POINT';
    this._announceStep();
  }

  _commitWithFactor(factor) {
    const { logs } = CAD_CATALOG.tools.scale;
    if (!ScaleGeometryHelper.isValidFactor(factor)) {
      this.logTagged(logs.zeroFactor);
      return;
    }
    if (!this.basePoint || !this._hasCapturedTargets()) return;
    if (this.copyMode) this.commitHelper.commitScaledCopies(factor);
    else this.commitHelper.commitInPlaceScale(factor);
  }

  _continueCopyChainAfterCommit() {
    this.guideRenderer.clearScaleGuides();
    if (!this.refPoint) {
      this.phase = 'PICK_REF_POINT';
    } else {
      this.phase = 'PICK_DEST_POINT';
    }
    if (this.phase === 'PICK_DEST_POINT' && !this.guideRenderer.hasCopyPreviewGhosts()) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    } else if (this.phase === 'PICK_REF_POINT') {
      this.guideRenderer.clearCopyPreviewGhosts();
    }
    this._announceStep();
    if (this.lastCursorPoint) this._previewScaleTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
  }

  _finishScaleSession() {
    this._clearVisualGuides();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  _toggleCopyMode() {
    const { logs } = CAD_CATALOG.tools.scale;
    this.copyMode = !this.copyMode;
    if (this.copyMode) {
      this._restoreInitialStates();
      if (this._hasCapturedTargets()) {
        this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
      }
    } else {
      this.guideRenderer.clearCopyPreviewGhosts();
    }
    this._refreshView();
    this.logTagged(logs.copyModeChanged({ enabled: this.copyMode }));
    if (this.copyMode) {
      const plan = this.chainCloner.extractSelectionPlan();
      if (!plan.hasCopyableTarget && plan.looseCount > 0) this.logTagged(logs.onlyLooseSubElements);
      else if (plan.looseCount > 0) this.logTagged(logs.ignoredLooseSubElements({ count: plan.looseCount }));
    }
    this._announceStep();
    if (this.lastCursorPoint) this._previewScaleTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.scale;
    if (this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
      this.service.undo({ silentLog: true });
      this.copiesPlacedCount -= 1;
      this.logTagged(logs.undoCopy);
      this._announceStep();
      this._refreshView();
      if (this.lastCursorPoint) this._previewScaleTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      return true;
    }
    if (this.phase === 'PICK_DEST_POINT') {
      if (!this.copyMode) this._restoreInitialStates();
      this.guideRenderer.clearAll();
      this.refPoint = null;
      this.phase = 'PICK_REF_POINT';
      if (this.basePoint && typeof this.runtime.renderPivotMarker === 'function') {
        this.runtime.renderPivotMarker(this.basePoint);
      }
      this.logTagged(logs.undoRefPoint);
      this._announceStep();
      this._refreshView();
      return true;
    }
    if (this.phase === 'PICK_REF_POINT') {
      this._clearVisualGuides();
      this.basePoint = null;
      this.phase = 'PICK_BASE_POINT';
      this.logTagged(logs.undoBasePoint);
      this._announceStep();
      this._refreshView();
      return true;
    }
    return false;
  }

  onConfirmDefault() {
    const { logs } = CAD_CATALOG.tools.scale;
    if (this.phase === 'SELECT_OBJECTS') {
      this._enterBasePointPhase();
      return;
    }
    if (this.copyMode && this.copiesPlacedCount > 0) {
      this._finishScaleSession();
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') this.logTagged(logs.needBasePoint);
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.scale;
    const trimmed = String(rawInput || '').trim();
    if (this.phase === 'PICK_REF_POINT' && this.basePoint && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      const factor = Number(trimmed);
      this._commitWithFactor(factor);
      return true;
    }
    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this.refPoint && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      const targetLength = Number(trimmed);
      const refDist = this.refPoint.getDistance(this.basePoint);
      if (refDist < MIN_REF_DIST) {
        this.logTagged(logs.samePoint);
        return true;
      }
      const factor = targetLength / refDist;
      this._commitWithFactor(factor);
      return true;
    }

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: this.basePoint,
      numberAsDistance: false,
      logs: { needStart: this.phase === 'SELECT_OBJECTS' ? logs.needSelection : logs.needBasePoint }
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.copyOn) || this._isOption(parsed, options.copyOff)) this._toggleCopyMode();
      else if (this._isOption(parsed, options.undo)) this.onUndo();
      else if (this._isOption(parsed, options.finish)) this._finishScaleSession();
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.phase === 'SELECT_OBJECTS') this.logTagged(logs.needSelection);
      else if (this.phase === 'PICK_BASE_POINT') this._setBasePoint(parsed.point);
      else if (this.phase === 'PICK_REF_POINT') this._setRefPoint(parsed.point);
      else if (this.phase === 'PICK_DEST_POINT') {
        const factor = this._computeFactorFromDest(parsed.point);
        this._commitWithFactor(factor);
      }
      return true;
    }
    return false;
  }

  onMouseDown(event) {
    if (!event || (event.event && (event.event.button === 2 || event.event.which === 3 || event.event.button !== 0))) return;
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDown(event);
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      const pt = this._resolveBaseOsnapPoint(event.point);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));
      this._setBasePoint(pt);
      return;
    }
    if (this.phase === 'PICK_REF_POINT' && this.basePoint) {
      const refPt = this._resolveScalePoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(refPt));
      this._setRefPoint(refPt);
      return;
    }
    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this.refPoint) {
      this._clearDragHold();
      const destPt = this._resolveScalePoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
      this._commitWithFactor(this._computeFactorFromDest(destPt));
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
    this._previewScaleTo(event.point, Boolean(event.event?.shiftKey));
  }

  onMouseDrag(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDrag(event);
      return;
    }
    this.onMouseMove(event);
  }

  onMouseUp(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseUp(event);
      return;
    }
    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this.refPoint && this._dragHoldTime && this._consumeDragHold(event?.event)) {
      const destPt = this._resolveScalePoint(event?.point || this.runtime?.lastMousePoint, Boolean(event?.event?.shiftKey));
      if (destPt) {
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
        this._commitWithFactor(this._computeFactorFromDest(destPt));
      }
    }
  }

  onContextMenu(event) {
    if ((this.phase === 'PICK_BASE_POINT' || this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT') && this.copyMode && this.copiesPlacedCount > 0) {
      if (event?.preventDefault) event.preventDefault();
      if (event?.event?.preventDefault) event.event.preventDefault();
      this._finishScaleSession();
      return true;
    }
    return super.onContextMenu(event);
  }

  cancel() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    if (!this.copyMode && this._hasCapturedTargets()) this._restoreInitialStates();
    this.rectSubElementTargets.forEach((entry) => entry.domain?.clearRectEdit?.());
    this._clearDragHold();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
  }
}
