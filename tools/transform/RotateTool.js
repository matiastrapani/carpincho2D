/**
 * tools/transform/RotateTool.js - Herramienta Rotar con ángulo directo o por referencia y modo Copiar=Sí/No
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { SegmentChainCloner } from './SegmentChainCloner.js';
import { TransformSnapshotHelper } from './TransformSnapshotHelper.js';
import { RotationGuideRenderer } from '../../services/renderers/RotationGuideRenderer.js';
import { BatchTransformCommand, CopyEntitiesCommand } from '../../services/commands/BatchTransformCommands.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MIN_VEC_LENGTH = 1e-4;

export class RotateTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'rotate', { allowSubElements: true });
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, this.selectionPhase);
    this.snapshotHelper = new TransformSnapshotHelper(cadService);
    this.guideRenderer = new RotationGuideRenderer({
      runtime: cadRuntime,
      getHudLayer: () => this.getHudLayer(),
      resolvePreviewStyle: (opts) => this.resolvePreviewStyle(opts),
      syncLineGuide: (line, fromPt, toPt, opts) => this.syncLineGuide(line, fromPt, toPt, opts)
    });
    this.copyMode = false;
    this.sourceEntries = []; // [{ entity, paperItem, initialState }]
    this.sourceSegmentChains = [];
    this.subElementTargets = []; // [{ domain, paperItem, initialState, segments, handles }]
    this.rectSubElementTargets = []; // [{ domain, paperItem, mode, initialAnchorPt, initialState }]
    this.parametricGripTargets = []; // [{ entity, domain, paperItem, gripId, initialGripPt, initialState }]
    this.looseSubElementsCount = 0;
    this.refPoint = null;
    this.copiesPlacedCount = 0;
  }

  _getCurrentOptions() {
    const { options } = CAD_CATALOG.tools.rotate;
    const copyOpt = this.copyMode
      ? { ...options.copyOn, active: true }
      : { ...options.copyOff, active: false };

    if (this.phase === 'PICK_BASE_POINT') {
      return [copyOpt];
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
    const { prompts } = CAD_CATALOG.tools.rotate;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') {
      this.setStep(prompts.select, { options });
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.setStep(prompts.basePoint, { options });
      return;
    }
    if (this.phase === 'PICK_REF_POINT') {
      this.setStep(prompts.refPoint, { options });
      return;
    }
    this.setStep(prompts.destPoint, { options });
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

    if (segCount === 1) {
      parts.push('1 segmento');
    } else if (segCount > 1) {
      parts.push(`${segCount} segmentos`);
    }

    if (parts.length === 0 && (activePlan.validSegments.length > 0 || activePlan.validHandles.length > 0)) {
      const subTotal = activePlan.validSegments.length + activePlan.validHandles.length;
      parts.push(subTotal === 1 ? '1 subelemento' : `${subTotal} subelementos`);
    }

    return parts.length > 0 ? parts.join(', ') : '1 entidad';
  }

  _enterBasePointPhase(precomputedPlan = null) {
    const { logs } = CAD_CATALOG.tools.rotate;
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
      if (cm && !cm.hasActiveCommandGroup?.()) {
        cm.beginCommandGroup();
      }
      this.logTagged(summary);
      if (this.copyMode) {
        if (!plan.hasCopyableTarget && plan.looseCount > 0) {
          this.logTagged(logs.onlyLooseSubElements);
        } else if (plan.looseCount > 0) {
          this.logTagged(logs.ignoredLooseSubElements({ count: plan.looseCount }));
        }
      }
      this._announceStep();
    };

    if (this.runtime?.isChangingTool) {
      queueMicrotask(emitInsideGroup);
    } else {
      emitInsideGroup();
    }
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

  _beginRotationAtCenter(pt) {
    this._captureSourceEntries();
    if (this.sourceEntries.length === 0 && this.subElementTargets.length === 0 && this.rectSubElementTargets.length === 0 && this.parametricGripTargets.length === 0) return;

    this.basePoint = pt.clone();
    this.refPoint = null;
    this.copiesPlacedCount = 0;
    this._clearDragHold();

    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(this.basePoint);
    }

    this.phase = 'PICK_REF_POINT';
    this._announceStep();
  }

  _setReferencePoint(pt) {
    if (!this.basePoint || !pt) return;
    if (this.basePoint.getDistance(pt) < MIN_VEC_LENGTH) {
      this.logTagged(CAD_CATALOG.tools.rotate.logs.samePoint);
      return;
    }

    this.refPoint = pt.clone();
    this.phase = 'PICK_DEST_POINT';
    if (this.copyMode) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    }
    this._announceStep();
    this._previewRotationTo(pt, false);
  }

  _resolveRotationTargetPoint(rawPoint, isShift = false) {
    const origin = this.basePoint;
    if (!origin || !rawPoint) return rawPoint;

    const shouldIgnoreSelection = this.phase === 'PICK_DEST_POINT' && !this.copyMode;
    const { ignoreEntities, ignoreSegments, ignoreHandles } = shouldIgnoreSelection
      ? this.snapshotHelper.buildIgnoreContext({
          sourceEntries: this.sourceEntries,
          subElementTargets: this.subElementTargets,
          rectSubElementTargets: this.rectSubElementTargets,
          parametricGripTargets: this.parametricGripTargets
        })
      : { ignoreEntities: null, ignoreSegments: null, ignoreHandles: null };

    const resolved = this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: origin,
      disableFromPoint: true,
      isShift,
      ignoreEntities,
      ignoreSegments,
      ignoreHandles
    });
    const pt = resolved || rawPoint;
    this.runtime.hud?.updateHUD?.(pt);
    return pt;
  }

  _resolveRotationAngleAndTarget(rawPoint, isShift = false) {
    const targetPt = this._resolveRotationTargetPoint(rawPoint, isShift);
    if (!this.basePoint || !this.refPoint || !targetPt) {
      return { targetPt, angleDeg: 0 };
    }
    const refVec = this.refPoint.subtract(this.basePoint);
    const curVec = targetPt.subtract(this.basePoint);
    if (refVec.length < MIN_VEC_LENGTH || curVec.length < MIN_VEC_LENGTH) {
      return { targetPt, angleDeg: 0 };
    }
    const angleDeg = this._computeSignedAngleDeg(refVec, curVec);
    return { targetPt, angleDeg };
  }

  _computeSignedAngleDeg(refVec, targetVec) {
    // En Paper.js (+Y hacia abajo), el ángulo visual antihorario positivo es -angle
    const mathRefAngle = Math.atan2(-refVec.y, refVec.x);
    const mathTargetAngle = Math.atan2(-targetVec.y, targetVec.x);
    let deltaDeg = ((mathTargetAngle - mathRefAngle) * 180) / Math.PI;
    while (deltaDeg <= -180) deltaDeg += 360;
    while (deltaDeg > 180) deltaDeg -= 360;
    return deltaDeg;
  }

  _applyRotationPreview(angleDeg) {
    if (!this.basePoint) return;
    // Paper.js rotate() gira en sentido horario cuando el ángulo es positivo; invertimos signo para antihorario CAD
    const paperAngle = -angleDeg;

    if (this.copyMode) {
      if (!this.guideRenderer.hasCopyPreviewGhosts()) {
        this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
      }
      this.guideRenderer.updateCopyPreviewGhosts(paperAngle, this.basePoint);
    } else {
      this._restoreInitialStates();
      if (Math.abs(paperAngle) > 1e-6) {
        this.sourceEntries.forEach(({ domain, paperItem }) => {
          if (domain && typeof domain.rotate === 'function') {
            domain.rotate(paperAngle, this.basePoint);
          } else {
            paperItem?.rotate?.(paperAngle, this.basePoint);
            domain?.bakeTransformMatrix?.();
          }
        });
        this.rectSubElementTargets.forEach((entry) => {
          const rotatedAnchor = entry.initialAnchorPt.rotate(paperAngle, this.basePoint);
          entry.domain?.updateRectEdit?.(rotatedAnchor);
        });
        this.snapshotHelper.rotateParametricGrips(this.parametricGripTargets, paperAngle, this.basePoint);
        this.snapshotHelper.rotateSubElements(this.subElementTargets, paperAngle, this.basePoint);
      }
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
    }
  }

  _previewRotationTo(rawPoint, isShift = false) {
    if (!rawPoint || !this.basePoint) return;

    if (this.phase === 'PICK_REF_POINT') {
      const targetPt = this._resolveRotationTargetPoint(rawPoint, isShift);
      this.guideRenderer.syncRotationGuides(this.basePoint, targetPt, null, 0);
      this.paper?.view?.update?.();
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.refPoint) {
      const { targetPt, angleDeg } = this._resolveRotationAngleAndTarget(rawPoint, isShift);
      this._applyRotationPreview(angleDeg);
      this.guideRenderer.syncRotationGuides(this.basePoint, targetPt, this.refPoint, angleDeg);
      this.paper?.view?.update?.();
    }
  }

  _buildUniqueCloneName(baseName) {
    const cleanBase = String(baseName || 'Entidad').replace(/\s+\d+$/, '').trim() || 'Entidad';
    return this.runtime.generateNextEntityName(cleanBase);
  }

  _cloneEntityForRotation(domain, paperItem, nextName) {
    return this.chainCloner.cloneEntityDetached(domain || paperItem, nextName);
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _logRotatedResult({ count, angle, copied }) {
    const cm = this.runtime?.consoleManager;
    const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);
    if (!cm?.logInteractive || !esc) {
      this.logTaggedResult(CAD_CATALOG.tools.rotate.logs.rotated({ count, angle, copied }));
      return;
    }
    const tag = this.getCommandTag();
    const prefix = `${copied ? 'Copia rotada' : 'Rotación aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): `;
    const angleStr = `Ángulo = ${angle}°`;
    const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(tag ? `${tag} ${prefix}` : prefix)}</span>`;
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(angleStr)}</span>`;
    cm.logInteractive(`${prefixHtml}${valueHtml}`);
  }

  _commitRotationByAngle(angleDeg) {
    const { logs } = CAD_CATALOG.tools.rotate;
    if (!this.basePoint || (this.sourceEntries.length === 0 && this.subElementTargets.length === 0 && this.rectSubElementTargets.length === 0 && this.parametricGripTargets.length === 0)) return;

    const cleanAngle = Math.abs(angleDeg) < 1e-6 ? 0 : angleDeg;
    if (cleanAngle === 0) {
      this.logTagged(logs.zeroAngle);
      return;
    }

    const paperAngle = -cleanAngle;

    if (this.copyMode) {
      this._commitRotatedCopies(cleanAngle, paperAngle);
      return;
    }

    this._commitInPlaceRotation(cleanAngle, paperAngle);
  }

  _commitRotatedCopies(cleanAngle, paperAngle) {
    const { logs } = CAD_CATALOG.tools.rotate;
    const createdClones = [];

    this.sourceEntries.forEach(({ domain, paperItem }) => {
      const srcName = paperItem?.name || paperItem?.data?.name || 'Entidad';
      const nextName = this._buildUniqueCloneName(srcName);
      const cloned = this._cloneEntityForRotation(domain, paperItem, nextName);
      if (!cloned) return;

      if (typeof cloned.rotate === 'function') {
        cloned.rotate(paperAngle, this.basePoint);
      } else {
        const targetItem = cloned.paperItem || cloned;
        if (typeof targetItem.rotate === 'function') {
          targetItem.rotate(paperAngle, this.basePoint);
        }
        cloned.bakeTransformMatrix?.();
      }
      createdClones.push(cloned);
    });

    this.sourceSegmentChains.forEach((chain) => {
      const nextName = this._buildUniqueCloneName(chain.baseName);
      const created = this.chainCloner.createEntityFromSegmentChain(chain, nextName);
      if (!created) return;
      const targetItem = created.paperItem || created;
      if (typeof targetItem.rotate === 'function') {
        targetItem.rotate(paperAngle, this.basePoint);
      }
      createdClones.push(created);
    });

    if (createdClones.length === 0) {
      if (this.looseSubElementsCount > 0) {
        this.logTagged(logs.onlyLooseSubElements);
      }
      return;
    }

    const cmd = new CopyEntitiesCommand(this.service, createdClones, {
      tag: 'ROTAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);
    this.copiesPlacedCount += 1;

    this._logRotatedResult({
      count: createdClones.length,
      angle: this._formatHighPrecision(cleanAngle),
      copied: true
    });

    if (!this.refPoint) {
      this.refPoint = this.basePoint.add(new this.paper.Point(1, 0));
    }
    this.phase = 'PICK_DEST_POINT';
    if (!this.guideRenderer.hasCopyPreviewGhosts()) {
      this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
    }
    this._announceStep();
    if (this.lastCursorPoint) {
      this._previewRotationTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
    }
  }

  _commitInPlaceRotation(cleanAngle, paperAngle) {
    // Modo normal (sin copiar): aplicar rotación in-place con BatchTransformCommand
    this._restoreInitialStates();
    const rectBatchEntries = [];
    this.rectSubElementTargets.forEach((entry) => {
      const rotatedAnchor = entry.initialAnchorPt.rotate(paperAngle, this.basePoint);
      entry.domain?.updateRectEdit?.(rotatedAnchor);
      const isValidSize = typeof entry.domain?.hasValidDimensions === 'function'
        ? entry.domain.hasValidDimensions()
        : true;
      const finalState = entry.domain?.getRectTransformState?.();
      entry.domain?.clearRectEdit?.();
      if (isValidSize && entry.initialState && finalState) {
        rectBatchEntries.push({
          entity: entry.domain,
          initialState: entry.initialState,
          finalState
        });
      } else if (entry.initialState) {
        entry.domain?.applyTransformState?.(entry.initialState);
      }
    });

    const allTransformTargets = [...this.sourceEntries, ...this.subElementTargets, ...this.parametricGripTargets];
    const batchEntries = allTransformTargets.map((entry) => {
      if (entry.segments || entry.handles) {
        this.snapshotHelper.rotateSubElements([entry], paperAngle, this.basePoint);
      } else if (entry.gripId) {
        this.snapshotHelper.rotateParametricGrips([entry], paperAngle, this.basePoint);
      } else {
        if (entry.domain && typeof entry.domain.rotate === 'function') {
          entry.domain.rotate(paperAngle, this.basePoint);
        } else {
          entry.paperItem?.rotate?.(paperAngle, this.basePoint);
          entry.domain?.bakeTransformMatrix?.();
        }
      }
      const finalState = this.snapshotHelper.buildSnapshotState(entry.domain, entry.paperItem);
      return {
        entity: entry.entity,
        initialState: entry.initialState,
        finalState
      };
    });

    batchEntries.push(...rectBatchEntries);

    const cmd = new BatchTransformCommand(this.service, batchEntries, {
      tag: 'ROTAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);

    this._logRotatedResult({
      count: batchEntries.length,
      angle: this._formatHighPrecision(cleanAngle),
      copied: false
    });

    this._clearVisualGuides();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.parametricGripTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  _toggleCopyMode() {
    const { logs } = CAD_CATALOG.tools.rotate;
    this.copyMode = !this.copyMode;
    if (this.copyMode) {
      this._restoreInitialStates();
      if (this.phase === 'PICK_DEST_POINT') {
        this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
      } else {
        this.guideRenderer.clearCopyPreviewGhosts();
      }
    } else {
      this.guideRenderer.clearCopyPreviewGhosts();
    }
    this._refreshView();
    this.logTagged(logs.copyModeChanged({ enabled: this.copyMode }));
    if (this.copyMode) {
      const plan = this.chainCloner.extractSelectionPlan();
      if (!plan.hasCopyableTarget && plan.looseCount > 0) {
        this.logTagged(logs.onlyLooseSubElements);
      } else if (plan.looseCount > 0) {
        this.logTagged(logs.ignoredLooseSubElements({ count: plan.looseCount }));
      }
    }
    this._announceStep();
    if (this.lastCursorPoint && (this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT')) {
      this._previewRotationTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
    } else {
      this._refreshView();
    }
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.rotate;
    if (this.phase === 'PICK_DEST_POINT') {
      if (this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
        this.service.undo({ silentLog: true });
        this.copiesPlacedCount -= 1;
        this.logTagged(logs.undoCopy);
        this._announceStep();
        return true;
      }
      if (!this.copyMode) {
        this._restoreInitialStates();
      } else {
        this.guideRenderer.buildCopyPreviewGhosts(this.sourceEntries, this.sourceSegmentChains, this.chainCloner);
      }
      this.refPoint = null;
      this.guideRenderer.clearRotationGuides();
      this.phase = 'PICK_REF_POINT';
      this.logTagged(logs.undoRefPoint);
      this._announceStep();
      this._refreshView();
      return true;
    }

    if (this.phase === 'PICK_REF_POINT') {
      if (this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
        this.service.undo({ silentLog: true });
        this.copiesPlacedCount -= 1;
        this._refreshView();
        return true;
      }
      this._clearVisualGuides();
      this.logTagged(logs.undoBasePoint);
      this._enterBasePointPhase();
      return true;
    }

    return false;
  }

  _finishRotateSession() {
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

  onConfirmDefault() {
    const { logs } = CAD_CATALOG.tools.rotate;
    if (this.phase === 'SELECT_OBJECTS') {
      this._enterBasePointPhase();
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.logTagged(logs.needBasePoint);
      return;
    }
    if (this.copyMode && this.copiesPlacedCount > 0) {
      this._finishRotateSession();
    }
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.rotate;
    const hasCenter = Boolean(this.basePoint) && (this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT');
    const needStartMsg = this.phase === 'SELECT_OBJECTS' ? logs.needSelection : logs.needBasePoint;

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: hasCenter ? this.basePoint : null,
      numberAsDistance: false,
      logs: { needStart: needStartMsg }
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.copyOn) || this._isOption(parsed, options.copyOff)) {
        this._toggleCopyMode();
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      } else if (this._isOption(parsed, options.finish)) {
        this._finishRotateSession();
      }
      return true;
    }

    if (parsed.type === 'NUMBER') {
      if (!hasCenter) {
        this.logTagged(needStartMsg);
        return true;
      }
      this._commitRotationByAngle(parsed.value);
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.phase === 'SELECT_OBJECTS') {
        this.logTagged(logs.needSelection);
      } else if (this.phase === 'PICK_BASE_POINT') {
        this._beginRotationAtCenter(parsed.point);
      } else if (this.phase === 'PICK_REF_POINT') {
        this._setReferencePoint(parsed.point);
      } else if (this.phase === 'PICK_DEST_POINT' && this.refPoint) {
        const refVec = this.refPoint.subtract(this.basePoint);
        const destVec = parsed.point.subtract(this.basePoint);
        if (destVec.length < MIN_VEC_LENGTH) {
          this.logTagged(logs.samePoint);
        } else {
          this._commitRotationByAngle(this._computeSignedAngleDeg(refVec, destVec));
        }
      }
      return true;
    }

    return false;
  }

  onMouseDown(event) {
    if (!event || (event.event && (event.event.button === 2 || event.event.which === 3 || event.event.button !== 0))) {
      return;
    }

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDown(event);
      return;
    }

    if (this.phase === 'PICK_BASE_POINT') {
      const pickedCenter = this._resolveBaseOsnapPoint(event.point);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pickedCenter));
      this._beginRotationAtCenter(pickedCenter);
      return;
    }

    if (this.phase === 'PICK_REF_POINT' && this.basePoint) {
      const isShift = Boolean(event.event?.shiftKey);
      const refPt = this._resolveRotationTargetPoint(event.point, isShift);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(refPt));
      this._setReferencePoint(refPt);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this.refPoint) {
      this._clearDragHold();
      const isShift = Boolean(event.event?.shiftKey);
      const { targetPt, angleDeg } = this._resolveRotationAngleAndTarget(event.point, isShift);
      if (targetPt.subtract(this.basePoint).length < MIN_VEC_LENGTH) {
        this.logTagged(CAD_CATALOG.tools.rotate.logs.samePoint);
        return;
      }
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(targetPt));
      this._commitRotationByAngle(angleDeg);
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

    if ((this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT') && this.basePoint) {
      const isShift = Boolean(event.event?.shiftKey);
      this._previewRotationTo(event.point, isShift);
    }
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

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this.refPoint && this._dragHoldTime) {
      const nativeEvt = event?.event;
      if (this._consumeDragHold(nativeEvt)) {
        const targetPoint = event?.point || this.runtime?.lastMousePoint;
        const isShift = Boolean(nativeEvt?.shiftKey);
        const destPt = this._resolveRotationTargetPoint(targetPoint, isShift);
        const refVec = this.refPoint.subtract(this.basePoint);
        const destVec = destPt.subtract(this.basePoint);
        if (destVec.length >= MIN_VEC_LENGTH) {
          this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
          this._commitRotationByAngle(this._computeSignedAngleDeg(refVec, destVec));
        }
      }
    }
  }

  onContextMenu(event) {
    if (this.phase === 'PICK_DEST_POINT' && this.copyMode && this.copiesPlacedCount > 0) {
      if (event?.preventDefault) event.preventDefault();
      if (event?.event?.preventDefault) event.event.preventDefault();
      this._finishRotateSession();
      return true;
    }
    return super.onContextMenu(event);
  }

  cancel() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    if (this.phase === 'PICK_DEST_POINT' && !this.copyMode) {
      this._restoreInitialStates();
    }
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
