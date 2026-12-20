/**
 * tools/transform/MirrorTool.js - Herramienta Simetría axial y central con opción Copiar=Sí/No
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { SegmentChainCloner } from './helpers/SegmentChainCloner.js';
import { TransformSnapshotHelper } from './helpers/TransformSnapshotHelper.js';
import { MirrorGeometryHelper } from './helpers/MirrorGeometryHelper.js';
import { MirrorCommitHelper } from './helpers/MirrorCommitHelper.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class MirrorTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'mirror', { allowSubElements: true });
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, this.selectionPhase);
    this.snapshotHelper = new TransformSnapshotHelper(cadService);
    this.commitHelper = new MirrorCommitHelper(this);
    this.copyMode = false;
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.copiesPlacedCount = 0;
    this.axisLine = null;
    this.copyPreviewItems = [];
  }

  get isCentralMode() {
    return this.runtime?.currentToolMode === 'mirror_central';
  }

  _getCurrentOptions() {
    const { options } = CAD_CATALOG.tools.mirror;
    const modeOpt = this.isCentralMode
      ? { ...options.modeCentral, active: true }
      : { ...options.modeAxial, active: true };
    const copyOpt = this.copyMode
      ? { ...options.copyOn, active: true }
      : { ...options.copyOff, active: false };

    if (this.phase === 'PICK_BASE_POINT') {
      const list = [modeOpt, copyOpt];
      if (this.copyMode && this.copiesPlacedCount > 0) {
        list.push({ ...options.undo, active: false }, { ...options.finish, active: false });
      }
      return list;
    }

    if (this.phase === 'PICK_AXIS_END') {
      const list = [modeOpt, copyOpt, { ...options.undo, active: false }];
      if (this.copyMode && this.copiesPlacedCount > 0) {
        list.push({ ...options.finish, active: false });
      }
      return list;
    }
    return [];
  }

  _announceStep() {
    const mirrorPrompts = CAD_CATALOG.tools.mirror.prompts;
    const centralPrompts = CAD_CATALOG.tools.mirror_central.prompts;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') {
      this.setStep(mirrorPrompts.select, { options });
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.setStep(this.isCentralMode ? centralPrompts.centerPoint : mirrorPrompts.axisStart, { options });
      return;
    }
    this.setStep(mirrorPrompts.axisEnd, { options });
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
    const { logs } = CAD_CATALOG.tools.mirror;
    const plan = precomputedPlan || this.chainCloner.extractSelectionPlan();
    if (!plan.hasAnyTarget) {
      this.logTagged(logs.needSelection);
      return false;
    }

    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.phase = 'PICK_BASE_POINT';
    this.basePoint = null;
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

  _buildCopyPreviewGhosts() {
    this._clearCopyPreviewGhosts();
    const ghosts = this.chainCloner.buildPreviewGhosts(
      this.getHudLayer(),
      this.sourceEntries,
      this.sourceSegmentChains
    );
    this.copyPreviewItems = ghosts.map((ghost) => ({
      ghost,
      originSnapshot: ghost.clone({ insert: false }),
      sourceItem: ghost.data?.previewSourceItem || null
    }));
  }

  _syncCopyPreviewStrokes() {
    if (!Array.isArray(this.copyPreviewItems) || this.copyPreviewItems.length === 0) return;
    const zoom = this.paper?.view?.zoom || 1;
    const propertyManager = this.service?.propertyManager || this.runtime?.propertyManager;
    this.copyPreviewItems.forEach(({ ghost, sourceItem }) => {
      if (!ghost || ghost.strokeWidth === undefined || !sourceItem) return;
      ghost.strokeWidth = SegmentChainCloner.resolvePreviewStrokeWidth(sourceItem, propertyManager, zoom);
    });
  }

  _clearCopyPreviewGhosts() {
    this.copyPreviewItems.forEach(({ ghost }) => ghost?.remove?.());
    this.copyPreviewItems = [];
  }

  _clearVisualGuides() {
    this._clearCopyPreviewGhosts();
    if (this.axisLine) {
      this.axisLine.remove();
      this.axisLine = null;
    }
    super._clearVisualGuides();
  }

  _getActiveIgnoreContext() {
    if (this.copyMode || !this._hasCapturedTargets()) return null;
    return this.snapshotHelper.buildIgnoreContext({
      sourceEntries: this.sourceEntries,
      subElementTargets: this.subElementTargets,
      rectSubElementTargets: this.rectSubElementTargets,
      parametricGripTargets: this.parametricGripTargets
    });
  }

  _applyMirrorPreview(spec) {
    if (!spec) return;
    if (this.copyMode) {
      if (this.copyPreviewItems.length === 0) this._buildCopyPreviewGhosts();
      MirrorGeometryHelper.syncPreviewGhosts(this.copyPreviewItems, spec, this.paper);
      this._syncCopyPreviewStrokes();
    } else {
      this._restoreInitialStates();
      this.sourceEntries.forEach(({ domain, paperItem }) => {
        MirrorGeometryHelper.mirrorEntity(domain, paperItem, spec, this.paper);
      });
      this.rectSubElementTargets.forEach((entry) => {
        const mirroredAnchor = MirrorGeometryHelper.mirrorPoint(entry.initialAnchorPt, spec, this.paper?.Point);
        entry.domain?.updateRectEdit?.(mirroredAnchor);
      });
      MirrorGeometryHelper.mirrorParametricGrips(this.parametricGripTargets, spec, this.paper);
      MirrorGeometryHelper.mirrorSubElements(this.subElementTargets, spec, this.paper);
      this._refreshView();
    }
  }

  _previewMirrorAt(rawPoint, isShift = false) {
    if (!rawPoint) return;
    if (this.isCentralMode && this.phase === 'PICK_BASE_POINT') {
      if (!this._hasCapturedTargets()) this._captureSourceEntries();
      if (!this._hasCapturedTargets()) return;
      const ignoreCtx = this._getActiveIgnoreContext();
      const centerPt = ignoreCtx
        ? (this.runtime.resolveConstrainedPoint(rawPoint, ignoreCtx) || rawPoint)
        : this._resolveBaseOsnapPoint(rawPoint);
      if (typeof this.runtime.renderPivotMarker === 'function') this.runtime.renderPivotMarker(centerPt);
      this._applyMirrorPreview(MirrorGeometryHelper.createCentralSpec(centerPt));
      this.paper?.view?.update?.();
      return;
    }

    if (!this.isCentralMode && this.phase === 'PICK_AXIS_END' && this.basePoint) {
      const endPt = this._resolveTargetPoint(rawPoint, isShift, {
        updateHud: true,
        osnapContext: this._getActiveIgnoreContext()
      });
      const guideColor = this._resolveSelectionGuideColor();
      this.axisLine = this.syncLineGuide(this.axisLine, this.basePoint, endPt, { valid: true });
      if (guideColor) this.axisLine.strokeColor = guideColor;
      const spec = MirrorGeometryHelper.createAxialSpec(this.basePoint, endPt);
      if (spec) this._applyMirrorPreview(spec);
      this.paper?.view?.update?.();
    }
  }

  _beginAxialAxisAt(pt) {
    this._captureSourceEntries();
    if (!this._hasCapturedTargets()) return;
    this.basePoint = pt.clone();
    this._clearDragHold();
    if (typeof this.runtime.renderPivotMarker === 'function') this.runtime.renderPivotMarker(this.basePoint);
    if (this.copyMode) this._buildCopyPreviewGhosts();
    this.phase = 'PICK_AXIS_END';
    this._announceStep();
  }

  _commitWithSpec(spec) {
    if (!spec || !this._hasCapturedTargets()) return;
    if (this.copyMode) this.commitHelper.commitMirroredCopies(spec);
    else this.commitHelper.commitInPlaceMirror(spec);
  }

  _commitCentralAt(pt) {
    if (!this._hasCapturedTargets()) this._captureSourceEntries();
    const spec = MirrorGeometryHelper.createCentralSpec(pt);
    this._commitWithSpec(spec);
  }

  _commitAxialEndAt(pt) {
    const { logs } = CAD_CATALOG.tools.mirror;
    const spec = MirrorGeometryHelper.createAxialSpec(this.basePoint, pt);
    if (!spec) {
      this.logTagged(logs.samePoint);
      return;
    }
    this._commitWithSpec(spec);
  }

  _resetAfterCopyCommit() {
    this._clearVisualGuides();
    this.basePoint = null;
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.phase = 'PICK_BASE_POINT';
    this._announceStep();
    this._refreshView();
  }

  _finishMirrorSession() {
    this._clearVisualGuides();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  _toggleMirrorMode() {
    const { logs } = CAD_CATALOG.tools.mirror;
    const nextMode = this.isCentralMode ? 'mirror' : 'mirror_central';

    if (this.phase === 'PICK_AXIS_END') {
      if (!this.copyMode && this._hasCapturedTargets()) this._restoreInitialStates();
      this._clearVisualGuides();
      this.basePoint = null;
      this.phase = 'PICK_BASE_POINT';
    } else if (nextMode === 'mirror' && !this.copyMode && this._hasCapturedTargets()) {
      this._restoreInitialStates();
      this._clearVisualGuides();
    }

    if (this.runtime) {
      this.runtime.currentToolMode = nextMode;
      this.runtime.lastActiveToolMode = nextMode;
      this.runtime.uiManager?.syncActiveToolUI?.(nextMode);
    }

    const label = nextMode === 'mirror_central' ? 'Central' : 'Axial';
    this.logTagged(logs.modeChanged({ label }));
    this._announceStep();
    this._refreshView();

    if (this.lastCursorPoint) {
      this._previewMirrorAt(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
    }
  }

  _toggleCopyMode() {
    const { logs } = CAD_CATALOG.tools.mirror;
    this.copyMode = !this.copyMode;
    if (this.copyMode) {
      this._restoreInitialStates();
      if (this._hasCapturedTargets()) this._buildCopyPreviewGhosts();
    } else {
      this._clearCopyPreviewGhosts();
    }
    this._refreshView();
    this.logTagged(logs.copyModeChanged({ enabled: this.copyMode }));
    if (this.copyMode) {
      const plan = this.chainCloner.extractSelectionPlan();
      if (!plan.hasCopyableTarget && plan.looseCount > 0) this.logTagged(logs.onlyLooseSubElements);
      else if (plan.looseCount > 0) this.logTagged(logs.ignoredLooseSubElements({ count: plan.looseCount }));
    }
    this._announceStep();
    if (this.lastCursorPoint) this._previewMirrorAt(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.mirror;
    if (this.phase === 'PICK_AXIS_END') {
      if (!this.copyMode) this._restoreInitialStates();
      this._clearVisualGuides();
      this.basePoint = null;
      this.phase = 'PICK_BASE_POINT';
      this.logTagged(logs.undoAxisStart);
      this._announceStep();
      this._refreshView();
      return true;
    }
    if (this.phase === 'PICK_BASE_POINT' && this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
      this.service.undo({ silentLog: true });
      this.copiesPlacedCount -= 1;
      this.logTagged(logs.undoCopy);
      this._announceStep();
      this._refreshView();
      return true;
    }
    return false;
  }

  onConfirmDefault() {
    const { logs } = CAD_CATALOG.tools.mirror;
    if (this.phase === 'SELECT_OBJECTS') {
      this._enterBasePointPhase();
      return;
    }
    if (this.copyMode && this.copiesPlacedCount > 0) {
      this._finishMirrorSession();
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.logTagged(this.isCentralMode ? logs.needCenter : logs.needAxisStart);
    }
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.mirror;
    const hasAxisStart = !this.isCentralMode && this.phase === 'PICK_AXIS_END' && Boolean(this.basePoint);
    const needStartMsg = this.phase === 'SELECT_OBJECTS'
      ? logs.needSelection
      : (this.isCentralMode ? logs.needCenter : logs.needAxisStart);

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: hasAxisStart ? this.basePoint : null,
      numberAsDistance: hasAxisStart,
      cursorDirection: hasAxisStart ? this._getCursorDirection() : null,
      logs: { needStart: needStartMsg }
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.modeAxial) || this._isOption(parsed, options.modeCentral)) this._toggleMirrorMode();
      else if (this._isOption(parsed, options.copyOn) || this._isOption(parsed, options.copyOff)) this._toggleCopyMode();
      else if (this._isOption(parsed, options.undo)) this.onUndo();
      else if (this._isOption(parsed, options.finish)) this._finishMirrorSession();
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.phase === 'SELECT_OBJECTS') this.logTagged(logs.needSelection);
      else if (this.isCentralMode && this.phase === 'PICK_BASE_POINT') this._commitCentralAt(parsed.point);
      else if (!this.isCentralMode && this.phase === 'PICK_BASE_POINT') this._beginAxialAxisAt(parsed.point);
      else if (hasAxisStart) this._commitAxialEndAt(parsed.point);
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
      if (this.isCentralMode && !this._hasCapturedTargets()) this._captureSourceEntries();
      const ignoreCtx = this.isCentralMode ? this._getActiveIgnoreContext() : null;
      const pt = ignoreCtx
        ? (this.runtime.resolveConstrainedPoint(event.point, ignoreCtx) || event.point)
        : this._resolveBaseOsnapPoint(event.point);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));
      if (this.isCentralMode) this._commitCentralAt(pt);
      else this._beginAxialAxisAt(pt);
      return;
    }
    if (this.phase === 'PICK_AXIS_END' && this.basePoint) {
      this._clearDragHold();
      const endPt = this._resolveTargetPoint(event.point, Boolean(event.event?.shiftKey), {
        updateHud: false,
        osnapContext: this._getActiveIgnoreContext()
      });
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(endPt));
      this._commitAxialEndAt(endPt);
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
    if (this.phase === 'PICK_BASE_POINT' && !this.isCentralMode) {
      this._resolveBaseOsnapPoint(event.point);
      return;
    }
    this._previewMirrorAt(event.point, Boolean(event.event?.shiftKey));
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
    if (this.phase === 'PICK_AXIS_END' && this.basePoint && this._dragHoldTime && this._consumeDragHold(event?.event)) {
      const targetPt = this._resolveTargetPoint(event?.point || this.runtime?.lastMousePoint, Boolean(event?.event?.shiftKey), {
        updateHud: false,
        osnapContext: this._getActiveIgnoreContext()
      });
      if (targetPt) {
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(targetPt));
        this._commitAxialEndAt(targetPt);
      }
    }
  }

  onContextMenu(event) {
    if (this.phase === 'PICK_BASE_POINT' && this.copyMode && this.copiesPlacedCount > 0) {
      if (event?.preventDefault) event.preventDefault();
      if (event?.event?.preventDefault) event.event.preventDefault();
      this._finishMirrorSession();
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
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
  }
}
