/**
 * tools/transform/ScaleNUTool.js - Herramienta Escala No Uniforme (2 ejes perpendiculares estilo Rhino ScaleNU)
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { SegmentChainCloner } from './helpers/SegmentChainCloner.js';
import { TransformSnapshotHelper } from './helpers/TransformSnapshotHelper.js';
import { ScaleGuideRenderer } from '../../services/renderers/ScaleGuideRenderer.js';
import { Scale1DGeometryHelper } from './helpers/Scale1DGeometryHelper.js';
import { ScaleNUGeometryHelper } from './helpers/ScaleNUGeometryHelper.js';
import { ScaleNUCommitHelper } from './helpers/ScaleNUCommitHelper.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MIN_AXIS_DIST = 1e-6;

export class ScaleNUTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'scale_nu', { allowSubElements: true });
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, this.selectionPhase);
    this.snapshotHelper = new TransformSnapshotHelper(cadService);
    this.guideRenderer = new ScaleGuideRenderer({
      runtime: cadRuntime,
      getHudLayer: () => this.getHudLayer(),
      resolvePreviewStyle: (opts) => this.resolvePreviewStyle(opts),
      syncLineGuide: (line, p1, p2, opts) => this.syncLineGuide(line, p1, p2, opts)
    });
    this.commitHelper = new ScaleNUCommitHelper(this);
    this.copyMode = false;
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.copiesPlacedCount = 0;

    // Estado de los 2 ejes ortogonales
    this.frame = null;
    this.refPoint1 = null;
    this.factor1 = null;
    this.presetFactor1 = null;

    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
  }

  _getCurrentOptions() {
    const { options } = CAD_CATALOG.tools.scale_nu;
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

    if (
      this.phase === 'PICK_REF_1' ||
      this.phase === 'PICK_DEST_1' ||
      this.phase === 'PICK_REF_2' ||
      this.phase === 'PICK_DEST_2'
    ) {
      const list = [copyOpt, { ...options.undo, active: false }];
      if (this.copyMode && this.copiesPlacedCount > 0) {
        list.push({ ...options.finish, active: false });
      }
      return list;
    }
    return [];
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.scale_nu;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') this.setStep(prompts.select, { options });
    else if (this.phase === 'PICK_BASE_POINT') this.setStep(prompts.basePoint, { options });
    else if (this.phase === 'PICK_REF_1') {
      const text = Number.isFinite(this.presetFactor1) ? prompts.direction1 : prompts.ref1;
      this.setStep(text, { options });
    } else if (this.phase === 'PICK_DEST_1') {
      this.setStep(prompts.dest1, { options });
    } else if (this.phase === 'PICK_REF_2') {
      this.setStep(prompts.ref2, { options });
    } else {
      this.setStep(prompts.dest2, { options });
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
    this.frame = null;
    this.refPoint1 = null;
    this.factor1 = null;
    this.presetFactor1 = null;
    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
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
    const { logs } = CAD_CATALOG.tools.scale_nu;
    const plan = precomputedPlan || this.chainCloner.extractSelectionPlan();
    if (!plan.hasAnyTarget) {
      this.logTagged(logs.needSelection);
      return false;
    }

    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.phase = 'PICK_BASE_POINT';
    this.basePoint = null;
    this.frame = null;
    this.refPoint1 = null;
    this.factor1 = null;
    this.presetFactor1 = null;
    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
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

  _resolveScaleNUPoint(rawPoint, isShift = false) {
    if (!this.basePoint || !rawPoint) return rawPoint;
    const isTransformingPhase = !this.copyMode && (
      this.phase === 'PICK_DEST_1' ||
      this.phase === 'PICK_REF_2' ||
      this.phase === 'PICK_DEST_2'
    );
    const ignoreCtx = isTransformingPhase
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

  _applyScaleNUPreview(factor1, factor2, frame = this.frame) {
    if (!frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) return;
    if (this.copyMode) {
      if (!this.guideRenderer.hasCopyPreviewGhosts()) {
        this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
      }
      ScaleNUGeometryHelper.syncPreviewGhostsNU(this.guideRenderer.copyPreviewItems, factor1, factor2, frame, this.paper);
    } else {
      this._restoreInitialStates();
      this.sourceEntries.forEach(({ domain, paperItem }) => {
        ScaleNUGeometryHelper.scaleEntityNU(domain, paperItem, factor1, factor2, frame, this.paper);
      });
      this.rectSubElementTargets.forEach((entry) => {
        const scaledAnchor = ScaleNUGeometryHelper.scalePointNU(entry.initialAnchorPt, factor1, factor2, frame, this.paper?.Point);
        entry.domain?.updateRectEdit?.(scaledAnchor);
      });
      ScaleNUGeometryHelper.scaleParametricGripsNU(this.parametricGripTargets, factor1, factor2, frame, this.paper);
      ScaleNUGeometryHelper.scaleSubElementsNU(this.subElementTargets, factor1, factor2, frame, this.paper);
      this._refreshView();
    }
  }

  _previewScaleNUTo(rawPoint, isShift = false) {
    if (!this.basePoint || !rawPoint) return;
    const cursorPt = this._resolveScaleNUPoint(rawPoint, isShift);

    if (this.phase === 'PICK_REF_1') {
      if (Number.isFinite(this.presetFactor1)) {
        const dirFrame = ScaleNUGeometryHelper.createOrthogonalFrame(this.basePoint, cursorPt);
        this.guideRenderer.syncScaleGuides(this.basePoint, cursorPt, null, this.presetFactor1);
        if (dirFrame) this._applyScaleNUPreview(this.presetFactor1, 1, dirFrame);
      } else {
        this.guideRenderer.syncScaleGuides(this.basePoint, cursorPt, null, 1);
      }
      this.paper?.view?.update?.();
      return;
    }

    if (this.phase === 'PICK_DEST_1' && this.frame && this.refPoint1) {
      const axis1 = ScaleNUGeometryHelper.getAxis1Spec(this.frame);
      const projectedPt = Scale1DGeometryHelper.projectOntoAxis(cursorPt, axis1, this.paper?.Point);
      const f1 = Scale1DGeometryHelper.computeFactorFromPoint(cursorPt, axis1);
      this.guideRenderer.syncScaleGuides(this.basePoint, projectedPt, this.refPoint1, f1 ?? 0);
      if (f1) this._applyScaleNUPreview(f1, 1, this.frame);
      this.paper?.view?.update?.();
      return;
    }

    if (this.phase === 'PICK_REF_2' && this.frame && Number.isFinite(this.factor1)) {
      const projectedV = ScaleNUGeometryHelper.projectOntoAxis2(cursorPt, this.frame, this.paper?.Point);
      this.guideRenderer.syncScaleGuides(this.basePoint, projectedV, null, 1);
      this._applyScaleNUPreview(this.factor1, 1, this.frame);
      this.paper?.view?.update?.();
      return;
    }

    if (this.phase === 'PICK_DEST_2' && this.frame && this.refPoint2 && Number.isFinite(this.factor1)) {
      const axis2 = ScaleNUGeometryHelper.getAxis2Spec(this.frame, this.refLength2);
      const projectedV = Scale1DGeometryHelper.projectOntoAxis(cursorPt, axis2, this.paper?.Point);
      const f2 = Scale1DGeometryHelper.computeFactorFromPoint(cursorPt, axis2);
      this.guideRenderer.syncScaleGuides(this.basePoint, projectedV, this.refPoint2, f2 ?? 0);
      if (f2) this._applyScaleNUPreview(this.factor1, f2, this.frame);
      this.paper?.view?.update?.();
    }
  }

  _setBasePoint(pt) {
    this._captureSourceEntries();
    if (!this._hasCapturedTargets()) return;
    this.basePoint = pt.clone();
    this.frame = null;
    this.refPoint1 = null;
    this.factor1 = null;
    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
    this._clearDragHold();
    if (typeof this.runtime.renderPivotMarker === 'function') this.runtime.renderPivotMarker(this.basePoint);
    if (this.copyMode) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    }
    this.phase = 'PICK_REF_1';
    this._announceStep();
  }

  _setRefPoint1(pt) {
    const { logs } = CAD_CATALOG.tools.scale_nu;
    const nextFrame = ScaleNUGeometryHelper.createOrthogonalFrame(this.basePoint, pt);
    if (!nextFrame) {
      this.logTagged(logs.samePoint);
      return;
    }
    this.frame = nextFrame;
    this.refPoint1 = pt.clone();

    if (Number.isFinite(this.presetFactor1)) {
      this.factor1 = this.presetFactor1;
      this.phase = 'PICK_REF_2';
      this._applyScaleNUPreview(this.factor1, 1, this.frame);
      this._announceStep();
      if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      return;
    }

    this.phase = 'PICK_DEST_1';
    this._announceStep();
  }

  _setFactor1AndAdvanceToAxis2(f1) {
    const { logs } = CAD_CATALOG.tools.scale_nu;
    if (!ScaleNUGeometryHelper.isValidFactor(f1)) {
      this.logTagged(logs.zeroFactor);
      return;
    }
    this.factor1 = f1;
    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
    this.phase = 'PICK_REF_2';
    this._applyScaleNUPreview(this.factor1, 1, this.frame);
    this._announceStep();
    if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
  }

  _setRefPoint2(pt) {
    const { logs } = CAD_CATALOG.tools.scale_nu;
    const signedDist2 = ScaleNUGeometryHelper.computeAxis2SignedDistance(pt, this.frame);
    const len2 = Math.abs(signedDist2);
    if (!Number.isFinite(len2) || len2 < MIN_AXIS_DIST) {
      this.logTagged(logs.zeroPerpRef);
      return;
    }
    const Ctor = this.paper?.Point || pt.constructor;
    const sign = signedDist2 < 0 ? -1 : 1;
    this.refLength2 = len2;
    this.refPoint2 = new Ctor(
      this.frame.origin.x + signedDist2 * this.frame.vx,
      this.frame.origin.y + signedDist2 * this.frame.vy
    );
    // Guardamos el signo de referencia orientando el eje v hacia el punto elegido
    this.frame = {
      ...this.frame,
      vx: this.frame.vx * sign,
      vy: this.frame.vy * sign
    };
    this.phase = 'PICK_DEST_2';
    this._announceStep();
  }

  _commitWithFactors(factor1, factor2) {
    const { logs } = CAD_CATALOG.tools.scale_nu;
    if (!ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) {
      this.logTagged(logs.zeroFactor);
      return;
    }
    if (!this.frame || !this._hasCapturedTargets()) return;
    if (this.copyMode) this.commitHelper.commitScaledCopies(factor1, factor2, this.frame);
    else this.commitHelper.commitInPlaceScale(factor1, factor2, this.frame);
  }

  _continueCopyChainAfterCommit() {
    this.guideRenderer.clearScaleGuides();
    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
    this.phase = 'PICK_REF_2';
    if (!this.guideRenderer.hasCopyPreviewGhosts()) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    }
    this._announceStep();
    if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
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
    this.frame = null;
    this.refPoint1 = null;
    this.factor1 = null;
    this.presetFactor1 = null;
    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  _toggleCopyMode() {
    const { logs } = CAD_CATALOG.tools.scale_nu;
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
    if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.scale_nu;
    if (this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
      this.service.undo({ silentLog: true });
      this.copiesPlacedCount -= 1;
      this.logTagged(logs.undoCopy);
      this._announceStep();
      this._refreshView();
      if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      return true;
    }
    if (this.phase === 'PICK_DEST_2') {
      this.refPoint2 = null;
      this.refLength2 = null;
      this.phase = 'PICK_REF_2';
      this.logTagged(logs.undoRef2);
      this._announceStep();
      if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      return true;
    }
    if (this.phase === 'PICK_REF_2') {
      if (!this.copyMode) this._restoreInitialStates();
      this.guideRenderer.clearScaleGuides();
      this.factor1 = null;
      if (Number.isFinite(this.presetFactor1)) {
        this.frame = null;
        this.refPoint1 = null;
        this.phase = 'PICK_REF_1';
      } else {
        this.phase = 'PICK_DEST_1';
      }
      this.logTagged(logs.undoAxis1);
      this._announceStep();
      this._refreshView();
      if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      return true;
    }
    if (this.phase === 'PICK_DEST_1') {
      if (!this.copyMode) this._restoreInitialStates();
      this.guideRenderer.clearScaleGuides();
      this.frame = null;
      this.refPoint1 = null;
      this.phase = 'PICK_REF_1';
      this.logTagged(logs.undoRef1);
      this._announceStep();
      this._refreshView();
      return true;
    }
    if (this.phase === 'PICK_REF_1') {
      if (Number.isFinite(this.presetFactor1)) {
        if (!this.copyMode) this._restoreInitialStates();
        this.guideRenderer.clearScaleGuides();
        this.presetFactor1 = null;
        this.logTagged(logs.undoRef1);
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
    const { logs } = CAD_CATALOG.tools.scale_nu;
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
    const { options, logs } = CAD_CATALOG.tools.scale_nu;
    const trimmed = String(rawInput || '').trim();
    const isNumericInput = /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed);

    if ((this.phase === 'PICK_BASE_POINT' || this.phase === 'PICK_REF_1') && isNumericInput) {
      const f1 = Number(trimmed);
      if (!ScaleNUGeometryHelper.isValidFactor(f1)) {
        this.logTagged(logs.zeroFactor);
        return true;
      }
      this.presetFactor1 = f1;
      if (this.phase === 'PICK_REF_1') {
        this._announceStep();
        if (this.lastCursorPoint) this._previewScaleNUTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
      }
      return true;
    }

    if (this.phase === 'PICK_DEST_1' && this.frame && isNumericInput) {
      const targetLen1 = Number(trimmed);
      const f1 = targetLen1 / this.frame.refLength1;
      this._setFactor1AndAdvanceToAxis2(f1);
      return true;
    }

    if (this.phase === 'PICK_REF_2' && this.frame && isNumericInput) {
      const f2 = Number(trimmed);
      if (!ScaleNUGeometryHelper.isValidFactor(f2)) {
        this.logTagged(logs.zeroFactor);
        return true;
      }
      this._commitWithFactors(this.factor1, f2);
      return true;
    }

    if (this.phase === 'PICK_DEST_2' && this.frame && Number.isFinite(this.refLength2) && isNumericInput) {
      const targetLen2 = Number(trimmed);
      const f2 = targetLen2 / this.refLength2;
      this._commitWithFactors(this.factor1, f2);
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
      else if (this.phase === 'PICK_REF_1') this._setRefPoint1(parsed.point);
      else if (this.phase === 'PICK_DEST_1') {
        const f1 = Scale1DGeometryHelper.computeFactorFromPoint(parsed.point, ScaleNUGeometryHelper.getAxis1Spec(this.frame));
        this._setFactor1AndAdvanceToAxis2(f1);
      } else if (this.phase === 'PICK_REF_2') {
        this._setRefPoint2(parsed.point);
      } else if (this.phase === 'PICK_DEST_2') {
        const f2 = Scale1DGeometryHelper.computeFactorFromPoint(
          parsed.point,
          ScaleNUGeometryHelper.getAxis2Spec(this.frame, this.refLength2)
        );
        this._commitWithFactors(this.factor1, f2);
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
    if (this.phase === 'PICK_REF_1' && this.basePoint) {
      const refPt1 = this._resolveScaleNUPoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(refPt1));
      this._setRefPoint1(refPt1);
      return;
    }
    if (this.phase === 'PICK_DEST_1' && this.frame) {
      this._clearDragHold();
      const destPt1 = this._resolveScaleNUPoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt1));
      const f1 = Scale1DGeometryHelper.computeFactorFromPoint(destPt1, ScaleNUGeometryHelper.getAxis1Spec(this.frame));
      this._setFactor1AndAdvanceToAxis2(f1);
      return;
    }
    if (this.phase === 'PICK_REF_2' && this.frame) {
      const refPt2 = this._resolveScaleNUPoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(refPt2));
      this._setRefPoint2(refPt2);
      return;
    }
    if (this.phase === 'PICK_DEST_2' && this.frame && Number.isFinite(this.refLength2)) {
      this._clearDragHold();
      const destPt2 = this._resolveScaleNUPoint(event.point, Boolean(event.event?.shiftKey));
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt2));
      const f2 = Scale1DGeometryHelper.computeFactorFromPoint(
        destPt2,
        ScaleNUGeometryHelper.getAxis2Spec(this.frame, this.refLength2)
      );
      this._commitWithFactors(this.factor1, f2);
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
    this._previewScaleNUTo(event.point, Boolean(event.event?.shiftKey));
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
    if (this.phase === 'PICK_DEST_2' && this.frame && Number.isFinite(this.refLength2) && this._dragHoldTime && this._consumeDragHold(event?.event)) {
      const destPt2 = this._resolveScaleNUPoint(event?.point || this.runtime?.lastMousePoint, Boolean(event?.event?.shiftKey));
      if (destPt2) {
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt2));
        const f2 = Scale1DGeometryHelper.computeFactorFromPoint(
          destPt2,
          ScaleNUGeometryHelper.getAxis2Spec(this.frame, this.refLength2)
        );
        this._commitWithFactors(this.factor1, f2);
      }
    }
  }

  onContextMenu(event) {
    const activePhases = ['PICK_BASE_POINT', 'PICK_REF_1', 'PICK_DEST_1', 'PICK_REF_2', 'PICK_DEST_2'];
    if (activePhases.includes(this.phase) && this.copyMode && this.copiesPlacedCount > 0) {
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
    this.frame = null;
    this.refPoint1 = null;
    this.factor1 = null;
    this.presetFactor1 = null;
    this.refPoint2 = null;
    this.refLength2 = null;
    this.presetFactor2 = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
  }
}