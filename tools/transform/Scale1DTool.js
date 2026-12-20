/**
 * tools/transform/Scale1DTool.js - Herramienta Escala 1D direccional por eje y referencia de longitud
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { SegmentChainCloner } from './helpers/SegmentChainCloner.js';
import { TransformSnapshotHelper } from './helpers/TransformSnapshotHelper.js';
import { ScaleGuideRenderer } from '../../services/renderers/ScaleGuideRenderer.js';
import { Scale1DGeometryHelper } from './helpers/Scale1DGeometryHelper.js';
import { Scale1DCommitHelper } from './helpers/Scale1DCommitHelper.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MIN_REF_DIST = 1e-6;

export class Scale1DTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'scale_1d', { allowSubElements: true });
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, this.selectionPhase);
    this.snapshotHelper = new TransformSnapshotHelper(cadService);
    this.guideRenderer = new ScaleGuideRenderer({
      runtime: cadRuntime,
      getHudLayer: () => this.getHudLayer(),
      resolvePreviewStyle: (opts) => this.resolvePreviewStyle(opts),
      syncLineGuide: (line, p1, p2, opts) => this.syncLineGuide(line, p1, p2, opts)
    });
    this.commitHelper = new Scale1DCommitHelper(this);
    this.copyMode = false;
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.copiesPlacedCount = 0;
    this.refPoint = null;
    this.axisSpec = null;
    this.presetFactor = null;
  }

  _getCurrentOptions() {
    const { options } = CAD_CATALOG.tools.scale_1d;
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
    const { prompts } = CAD_CATALOG.tools.scale_1d;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') this.setStep(prompts.select, { options });
    else if (this.phase === 'PICK_BASE_POINT') this.setStep(prompts.basePoint, { options });
    else if (this.phase === 'PICK_REF_POINT') {
      const promptText = Number.isFinite(this.presetFactor) ? prompts.directionPoint : prompts.refPoint;
      this.setStep(promptText, { options });
    } else {
      this.setStep(prompts.destPoint, { options });
    }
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
    this.axisSpec = null;
    this.presetFactor = null;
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
    const { logs } = CAD_CATALOG.tools.scale_1d;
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
    this.axisSpec = null;
    this.presetFactor = null;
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

  _resolveScale1DPoint(rawPoint, isShift = false) {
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

  _applyScale1DPreview(factor, axisSpec = this.axisSpec) {
    if (!axisSpec || !Scale1DGeometryHelper.isValidFactor(factor)) return;
    if (this.copyMode) {
      if (!this.guideRenderer.hasCopyPreviewGhosts()) {
        this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
      }
      Scale1DGeometryHelper.syncPreviewGhosts1D(this.guideRenderer.copyPreviewItems, factor, axisSpec, this.paper);
    } else {
      this._restoreInitialStates();
      this.sourceEntries.forEach(({ domain, paperItem }) => {
        Scale1DGeometryHelper.scaleEntity1D(domain, paperItem, factor, axisSpec, this.paper);
      });
      this.rectSubElementTargets.forEach((entry) => {
        const scaledAnchor = Scale1DGeometryHelper.scalePoint1D(entry.initialAnchorPt, factor, axisSpec, this.paper?.Point);
        entry.domain?.updateRectEdit?.(scaledAnchor);
      });
      Scale1DGeometryHelper.scaleParametricGrips1D(this.parametricGripTargets, factor, axisSpec, this.paper);
      Scale1DGeometryHelper.scaleSubElements1D(this.subElementTargets, factor, axisSpec, this.paper);
      this._refreshView();
    }
  }

  _previewScale1DTo(rawPoint, isShift = false) {
    if (!this.basePoint || !rawPoint) return;
    const cursorPt = this._resolveScale1DPoint(rawPoint, isShift);

    if (this.phase === 'PICK_REF_POINT') {
      if (Number.isFinite(this.presetFactor)) {
        const dirAxis = Scale1DGeometryHelper.createAxisSpec(this.basePoint, cursorPt);
        this.guideRenderer.syncScaleGuides(this.basePoint, cursorPt, null, this.presetFactor);
        if (dirAxis) this._applyScale1DPreview(this.presetFactor, dirAxis);
      } else {
        this.guideRenderer.syncScaleGuides(this.basePoint, cursorPt, null, 1);
      }
      this.paper?.view?.update?.();
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.refPoint && this.axisSpec) {
      const projectedPt = Scale1DGeometryHelper.projectOntoAxis(cursorPt, this.axisSpec, this.paper?.Point);
      const factor = Scale1DGeometryHelper.computeFactorFromPoint(cursorPt, this.axisSpec);
      this.guideRenderer.syncScaleGuides(this.basePoint, projectedPt, this.refPoint, factor ?? 0);
      if (factor) this._applyScale1DPreview(factor);
      this.paper?.view?.update?.();
    }
  }

  _setBasePoint(pt) {
    this._captureSourceEntries();
    if (!this._hasCapturedTargets()) return;
    this.basePoint = pt.clone();
    this.refPoint = null;
    this.axisSpec = null;
    this._clearDragHold();
    if (typeof this.runtime.renderPivotMarker === 'function') this.runtime.renderPivotMarker(this.basePoint);
    if (this.copyMode) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    }
    this.phase = 'PICK_REF_POINT';
    this._announceStep();
  }

  _setRefPoint(pt) {
    const { logs } = CAD_CATALOG.tools.scale_1d;
    const spec = Scale1DGeometryHelper.createAxisSpec(this.basePoint, pt);
    if (!spec) {
      this.logTagged(logs.samePoint);
      return;
    }
    this.refPoint = pt.clone();
    this.axisSpec = spec;
    this.phase = 'PICK_DEST_POINT';
    this._announceStep();
  }

  _commitDirectionWithPresetFactor(dirPoint) {
    const { logs } = CAD_CATALOG.tools.scale_1d;
    const dirAxis = Scale1DGeometryHelper.createAxisSpec(this.basePoint, dirPoint);
    if (!dirAxis) {
      this.logTagged(logs.samePoint);
      return;
    }
    this._commitWithFactor(this.presetFactor, dirAxis);
  }

  _commitWithFactor(factor, axisSpec = this.axisSpec) {
    const { logs } = CAD_CATALOG.tools.scale_1d;
    if (!Scale1DGeometryHelper.isValidFactor(factor)) {
      this.logTagged(logs.zeroFactor);
      return;
    }
    if (!axisSpec || !this._hasCapturedTargets()) return;
    if (this.copyMode) this.commitHelper.commitScaledCopies(factor, axisSpec);
    else this.commitHelper.commitInPlaceScale(factor, axisSpec);
  }

  _continueCopyChainAfterCommit() {
    this.guideRenderer.clearScaleGuides();
    if (Number.isFinite(this.presetFactor)) {
      this.phase = 'PICK_REF_POINT';
    } else {
      this.phase = 'PICK_DEST_POINT';
    }
    if (!this.guideRenderer.hasCopyPreviewGhosts()) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    }
    this._announceStep();
    if (this.lastCursorPoint) this._previewScale1DTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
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
    this.axisSpec = null;
    this.presetFactor = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  _toggleCopyMode() {
    const { logs } = CAD_CATALOG.tools.scale_1d;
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
    if (this.lastCursorPoint) this._previewScale1DTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.scale_1d;
    if (this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
      this.service.undo({ silentLog: true });
      this.copiesPlacedCount -= 1;
      this.logTagged(logs.undoCopy);
      this._announceStep();
      this._refreshView();
      if (this.lastCursorPoint) this._previewScale1DTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      return true;
    }
    if (this.phase === 'PICK_DEST_POINT') {
      if (!this.copyMode) this._restoreInitialStates();
      this.guideRenderer.clearAll();
      this.refPoint = null;
      this.axisSpec = null;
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
      if (Number.isFinite(this.presetFactor)) {
        if (!this.copyMode) this._restoreInitialStates();
        this.guideRenderer.clearScaleGuides();
        this.presetFactor = null;
        this.logTagged(logs.undoRefPoint);
        this._announceStep();
        this._refreshView();
        return true;
      }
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
    const { logs } = CAD_CATALOG.tools.scale_1d;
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
    const { options, logs } = CAD_CATALOG.tools.scale_1d;
    const trimmed = String(rawInput || '').trim();
    const isNumericInput = /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed);

    if ((this.phase === 'PICK_BASE_POINT' || this.phase === 'PICK_REF_POINT') && isNumericInput) {
      const factor = Number(trimmed);
      if (!Scale1DGeometryHelper.isValidFactor(factor)) {
        this.logTagged(logs.zeroFactor);
        return true;
      }
      this.presetFactor = factor;
      if (this.phase === 'PICK_REF_POINT') {
        this._announceStep();
        if (this.lastCursorPoint) this._previewScale1DTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      }
      return true;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.axisSpec && isNumericInput) {
      const targetLength = Number(trimmed);
      const factor = targetLength / this.axisSpec.refLength;
      if (!Scale1DGeometryHelper.isValidFactor(factor)) {
        this.logTagged(logs.zeroFactor);
        return true;
      }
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
      else if (this.phase === 'PICK_REF_POINT') {
        if (Number.isFinite(this.presetFactor)) this._commitDirectionWithPresetFactor(parsed.point);
        else this._setRefPoint(parsed.point);
      } else if (this.phase === 'PICK_DEST_POINT') {
        const factor = Scale1DGeometryHelper.computeFactorFromPoint(parsed.point, this.axisSpec);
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
      const refPt = this._resolveScale1DPoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(refPt));
      if (Number.isFinite(this.presetFactor)) this._commitDirectionWithPresetFactor(refPt);
      else this._setRefPoint(refPt);
      return;
    }
    if (this.phase === 'PICK_DEST_POINT' && this.axisSpec) {
      this._clearDragHold();
      const destPt = this._resolveScale1DPoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
      this._commitWithFactor(Scale1DGeometryHelper.computeFactorFromPoint(destPt, this.axisSpec));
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
    this._previewScale1DTo(event.point, Boolean(event.event?.shiftKey));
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
    if (this.phase === 'PICK_DEST_POINT' && this.axisSpec && this._dragHoldTime && this._consumeDragHold(event?.event)) {
      const destPt = this._resolveScale1DPoint(event?.point || this.runtime?.lastMousePoint, Boolean(event?.event?.shiftKey));
      if (destPt) {
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
        this._commitWithFactor(Scale1DGeometryHelper.computeFactorFromPoint(destPt, this.axisSpec));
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
    this.axisSpec = null;
    this.presetFactor = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
  }
}
