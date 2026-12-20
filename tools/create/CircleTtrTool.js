/**
 * tools/create/CircleTtrTool.js - Creación de circunferencia tangente a 2 entidades (TTR interactivo)
 */

import { BaseTool } from '../BaseTool.js';
import { CircleTangentSolver } from '../../services/engines/tangent/CircleTangentSolver.js';
import { TtrPreviewRenderer } from '../../services/renderers/TtrPreviewRenderer.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CircleTtrResolver } from './helpers/CircleTtrResolver.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { BaseEntity } from '../../entities/BaseEntity.js';

export class CircleTtrTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('circle_ttr', { defaultPromptKey: 'firstTangent' });
    this.cursorMode = 'pick';
    this.step = 'first'; // 'first' | 'second' | 'radius'
    this.firstHit = null;
    this.secondHit = null;
    this.lastRadius = null;
    this.lastCursorPoint = null;
    this.hoveredEntity = null;
    this._lastBoundsSignature = '';

    this.hasCreatedInSession = false;
    this.setToolOption('isDiameterMode', false);

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.circle_ttr.displayName,
      entitiesOnly: true
    });

    this.previewRenderer = new TtrPreviewRenderer(
      this.paper,
      () => this.getHudLayer()
    );

    this.resolver = new CircleTtrResolver({
      service: cadService,
      runtime: cadRuntime,
      paper: this.paper
    });
  }

  get previewCircle() {
    return this.previewRenderer?.previewCircle || null;
  }

  get isDiameterMode() {
    return Boolean(this.getToolOption('isDiameterMode', false));
  }

  set isDiameterMode(value) {
    this.setToolOption('isDiameterMode', Boolean(value));
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  onActivate() {
    this.hasCreatedInSession = false;
    this.resetTool(true);
  }

  canUndo() {
    return this.step === 'second' || this.step === 'radius';
  }

  _setPhase(phase) {
    this.step = phase;
    this.cursorMode = phase === 'radius' ? 'draw' : 'pick';
    this.refreshCursorMode();
  }

  _getRadiusBounds() {
    if (this.step !== 'radius' || !this.firstHit || !this.secondHit) return null;
    return CircleTangentSolver.solveRadiusBoundsTTR(
      this.firstHit,
      this.secondHit,
      this.runtime?.lastMousePoint || this.lastCursorPoint || null,
      this.service
    );
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.circle_ttr.options;
    if (this.step === 'first') return [];
    const options = [];
    if (this.step === 'radius') {
      const activeList = this.resolver.getActiveSolutionsList();
      const activeIdx = this.resolver.getActiveSolutionIndex();
      if (activeList.length > 1 && optsMeta.nextSolution) {
        const currentNum = (activeIdx % activeList.length) + 1;
        options.push({
          key: optsMeta.nextSolution.key,
          label: `${optsMeta.nextSolution.label} [Tab] (${currentNum}/${activeList.length})`,
          active: false
        });
      }
      const bounds = this._getRadiusBounds();
      const hasMin = bounds?.minRadius !== null && Number.isFinite(bounds?.minRadius);
      const hasMax = Number.isFinite(bounds?.maxRadius) && bounds.maxRadius > 1e-4;
      if (hasMin && optsMeta.minRadius) {
        options.push({ ...optsMeta.minRadius, active: false });
      }
      if (hasMax && optsMeta.maxRadius) {
        options.push({ ...optsMeta.maxRadius, active: false });
      }
      if (this.isDiameterMode && optsMeta.radius) {
        options.push({ ...optsMeta.radius, active: false });
      } else if (!this.isDiameterMode && optsMeta.diameter) {
        options.push({ ...optsMeta.diameter, active: false });
      }
      if (optsMeta.undo) {
        options.push({ ...optsMeta.undo, active: false });
      }
      return options;
    }
    if (optsMeta.undo) {
      options.push({ ...optsMeta.undo, active: false });
    }
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.circle_ttr.prompts;
    const options = this._getCurrentOptions();

    if (this.step === 'first') {
      this.setStep(prompts.firstTangent, { options });
      return;
    }
    if (this.step === 'second') {
      this.setStep(prompts.secondTangent, { options });
      return;
    }
    const refRadius = this.resolver.lockedRadius !== null ? this.resolver.lockedRadius : this.lastRadius;
    const hasDefault = refRadius !== null && refRadius > 0.001;
    const defaultValue = hasDefault
      ? (this.isDiameterMode ? (refRadius * 2).toFixed(2) : refRadius.toFixed(2))
      : null;
    this.setStep(this.isDiameterMode ? prompts.diameter : prompts.radius, {
      defaultValue,
      options
    });
  }

  _setHoveredEntity(entity) {
    if (this.hoveredEntity === entity) return;
    this.hoveredEntity = entity;
    this.service.hoveredEntity = entity || null;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _syncPreviewSolution(solution, cursorPt = null, alternatives = []) {
    const valid = Boolean(solution);
    const style = this.resolvePreviewStyle({ valid });
    this.previewRenderer.syncSolution(solution, style, alternatives);

    const labelPt = cursorPt || solution?.center || null;
    if (labelPt && valid && solution.radius > 0) {
      const displayValue = this.isDiameterMode ? solution.radius * 2 : solution.radius;
      const unitPrefix = this.isDiameterMode ? 'D' : 'R';
      this.runtime.hud.updateFeedbackLabels(labelPt, labelPt, {
        primaryLabel: unitPrefix,
        primaryValue: displayValue,
        hideAngle: true,
        valid: true,
        force: true
      });
    } else {
      this.runtime.hud.updateFeedbackLabels(null, null);
    }
  }

  _lockRadius(radius, { logInputValue = null } = {}) {
    const logs = CAD_CATALOG.tools.circle_ttr.logs;
    if (!Number.isFinite(radius) || radius <= 0.001) {
      this.logTagged(this.isDiameterMode ? logs.invalidDiameter : logs.invalidRadius);
      return false;
    }

    if (!this.resolver.lockRadius(this.firstHit, this.secondHit, radius, this.lastCursorPoint)) {
      this.logTagged(logs.noSolution({ radius: radius.toFixed(2) }));
      return false;
    }

    if (logInputValue !== null) {
      this.runtime.consoleManager?.logStepInput?.(logInputValue);
    }

    this._announceStep();

    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    const active = this.resolver.getActiveLockedSolution();
    this._syncPreviewSolution(active, cursorPt || active?.center || null);
    this.paper.view.update();
    this.refreshUndoRedoUI();
    return true;
  }

  _refreshPreviewFromMouse({ preserveLockedIndex = false, activeSnap = null } = {}) {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    this.runtime.hud.clear();

    if (this.step === 'first' || this.step === 'second') {
      if (this.selectionHandler.isMenuOpen()) return;
      if (cursorPt) {
        const tol = 14 / (this.paper.view?.zoom || 1);
        const hit = CircleTangentSolver.pickTangentTargetAt(this.service, cursorPt, tol, this.runtime.layerManager);
        this._setHoveredEntity(hit?.entity || null);
        this.previewRenderer.syncPickMarker(hit?.point || null, this.step === 'second');
        this.runtime.hud.updateHUD(hit?.point || cursorPt);
      } else {
        this._setHoveredEntity(null);
        this.previewRenderer.syncPickMarker(null, this.step === 'second');
      }
      this.paper.view.update();
      return;
    }

    if (this.step === 'radius') {
      const targetPt = cursorPt ? cursorPt.clone() : null;
      const snapInfo = activeSnap || this.runtime?.currentSnap || this.runtime?.hud?.currentSnap || null;
      const bounds = this._getRadiusBounds();
      const hasMin = bounds?.minRadius !== null && Number.isFinite(bounds?.minRadius);
      const hasMax = Number.isFinite(bounds?.maxRadius) && bounds.maxRadius > 1e-4;
      const boundsSig = `${hasMin ? 1 : 0}:${hasMax ? 1 : 0}:${hasMax ? bounds.maxRadius.toFixed(2) : 'inf'}`;
      const boundsChanged = boundsSig !== this._lastBoundsSignature;
      this._lastBoundsSignature = boundsSig;

      const res = this.resolver.resolveRadiusStepPreview(this.firstHit, this.secondHit, targetPt, {
        preserveLockedIndex,
        activeSnap: snapInfo
      });

      this._setHoveredEntity(res.hoveredEntity);
      this.runtime.hud.renderSnapMarker?.(res.snapMarker?.point || null, res.snapMarker?.type || null);
      if (res.hudPoint) this.runtime.hud.updateHUD(res.hudPoint);
      if (res.countChanged || boundsChanged) this._announceStep();

      this._syncPreviewSolution(res.active, targetPt || res.active?.center || null, res.alternatives);
      this.paper.view.update();
    }
  }

  _handlePickedHit(hit) {
    const logs = CAD_CATALOG.tools.circle_ttr.logs;
    if (!hit?.entity) {
      this.logTagged(logs.invalidTarget);
      return;
    }

    this._setHoveredEntity(null);
    if (this.step === 'first') {
      this.firstHit = hit;
      this._setPhase('second');
      this.logTagged(logs.firstPicked({ name: hit.entity.name || 'Entidad' }));
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    if (this.step === 'second') {
      if (this.resolver.isSamePrimitiveTarget(hit, this.firstHit)) {
        this.logTagged(logs.sameEntity);
        return;
      }

      this.secondHit = hit;
      this.resolver.clearLockedRadius();
      this._setPhase('radius');
      this.logTagged(logs.secondPicked({ name: hit.entity.name || 'Entidad' }));
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
    }
  }

  _commitSolution(solution, { logInputValue = null } = {}) {
    const logs = CAD_CATALOG.tools.circle_ttr.logs;
    if (!solution) return false;

    if (logInputValue !== null) {
      this.runtime.consoleManager?.logStepInput?.(logInputValue);
    }

    const { center, radius } = solution;
    this.lastRadius = radius;
    const circleEntity = this.service.createCircleEntity(center, radius, true, 1);
    if (circleEntity) {
      this.commitNewEntity(circleEntity, 'Círculo');
      this.logTagged(logs.created({
        name: circleEntity.name || 'Círculo',
        center: this.formatCoords(center),
        radius: radius.toFixed(2)
      }));
    }

    this.hasCreatedInSession = true;
    this.resetTool(true);
    return true;
  }

  _commitRadius(radius, { logInputValue = null } = {}) {
    const logs = CAD_CATALOG.tools.circle_ttr.logs;
    if (!Number.isFinite(radius) || radius <= 0.001) {
      this.logTagged(this.isDiameterMode ? logs.invalidDiameter : logs.invalidRadius);
      return false;
    }

    const solution = this.resolver.resolveSolutionForRadius(this.firstHit, this.secondHit, radius, this.lastCursorPoint);
    if (!solution) {
      this.logTagged(logs.noSolution({ radius: radius.toFixed(2) }));
      return false;
    }

    return this._commitSolution(solution, { logInputValue });
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.step === 'first' || this.step === 'second') {
      const tol = 14 / (this.paper.view?.zoom || 1);
      const clickPt = event.point.clone();
      const matchesTarget = (hit, candidate) =>
        Boolean(hit?.entity) && this._resolvePaperItem(hit.entity) === this._resolvePaperItem(candidate);

      const resolvedByMenu = this.selectionHandler.pickSingleEntity(event, {
        filter: (ent) => {
          const hit = CircleTangentSolver.pickTangentTargetAt(
            { ...this.service, entities: [ent] },
            clickPt,
            tol,
            this.runtime.layerManager
          );
          return matchesTarget(hit, ent);
        },
        onPicked: (chosenEntity) => {
          const hit = CircleTangentSolver.pickTangentTargetAt(
            { ...this.service, entities: [chosenEntity] },
            clickPt,
            tol,
            this.runtime.layerManager
          );
          this._handlePickedHit(hit);
        }
      });

      if (!resolvedByMenu) {
        const hit = CircleTangentSolver.pickTangentTargetAt(this.service, clickPt, tol, this.runtime.layerManager);
        this._handlePickedHit(hit);
      }
      return;
    }

    const targetPt = event.point.clone();
    if (this.resolver.lockedRadius !== null) {
      this.resolver.selectNearestLockedIndex(targetPt);
      const lockedSol = this.resolver.getActiveLockedSolution();
      if (lockedSol) {
        this._commitSolution(lockedSol);
      }
      return;
    }

    const hasActiveTripleCandidate = Boolean(this.resolver.hoveredPassPoint || this.resolver.hoveredThirdHit);
    if (this.resolver.lockedRadius === null && !this.resolver.pinnedPassPoint && !hasActiveTripleCandidate) {
      this._refreshPreviewFromMouse({ activeSnap: event?.snap || null });
    }

    if (this.resolver.lockedRadius === null && this.resolver.hoveredPassPoint && this.resolver.tttSolutions.length > 0) {
      const activeTtp = this.resolver.tttSolutions[this.resolver.tttSolutionIndex] || this.resolver.tttSolutions[0];
      if (activeTtp) {
        this._setHoveredEntity(null);
        this.runtime.hud.renderSnapMarker?.(null, null);
        this._commitSolution(activeTtp);
      }
      return;
    }

    if (this.resolver.lockedRadius === null && this.resolver.hoveredThirdHit && this.resolver.tttSolutions.length > 0) {
      const activeTtt = this.resolver.tttSolutions[this.resolver.tttSolutionIndex] || this.resolver.tttSolutions[0];
      if (activeTtt) {
        const logs = CAD_CATALOG.tools.circle_ttr.logs;
        this.logTagged(logs.thirdPicked({ name: this.resolver.hoveredThirdHit.entity.name || 'Entidad' }));
        this._setHoveredEntity(null);
        this.runtime.hud.renderSnapMarker?.(null, null);
        this._commitSolution(activeTtt);
      }
      return;
    }

    const solution = this.resolver.resolveSolutionNearPoint(this.firstHit, this.secondHit, targetPt);
    if (solution) {
      const displayVal = this.isDiameterMode ? solution.radius * 2 : solution.radius;
      this._commitSolution(solution, { logInputValue: displayVal.toFixed(2) });
    }
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse({ activeSnap: event?.snap || null });
  }

  onConfirmDefault() {
    if (this.step === 'radius') {
      if (this.resolver.lockedRadius !== null) {
        const lockedSol = this.resolver.getActiveLockedSolution();
        if (lockedSol) {
          return this._commitSolution(lockedSol);
        }
      }
      if (this.lastRadius !== null && this.lastRadius > 0.001) {
        const displayVal = this.isDiameterMode ? this.lastRadius * 2 : this.lastRadius;
        return this._commitRadius(this.lastRadius, { logInputValue: displayVal.toFixed(2) });
      }
    }
    if (this.step === 'first' && this.hasCreatedInSession) {
      this.completeTool();
      return true;
    }
    return false;
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.circle_ttr;
    const trimmed = String(rawInput ?? '').trim();

    // Atajo directo tipo "r=25", "r 25", "d=50", "d 50"
    const prefixedMatch = trimmed.match(/^([rd])\s*[:=]?\s*([+-]?(?:\d+\.?\d*|\.\d+))$/i);
    if (prefixedMatch) {
      if (this.step !== 'radius') {
        this.logTagged(logs.needEntities);
        return true;
      }
      const modeChar = prefixedMatch[1].toLowerCase();
      const numericVal = parseFloat(prefixedMatch[2]);
      this.isDiameterMode = modeChar === 'd';
      const targetRadius = this.isDiameterMode ? numericVal / 2 : numericVal;
      this._lockRadius(targetRadius, { logInputValue: trimmed });
      return true;
    }

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: this.secondHit?.point || null,
      numberAsDistance: false,
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.nextSolution) && this.step === 'radius') {
        if (this.resolver.cycleSolution(1)) {
          this._announceStep();
          this._refreshPreviewFromMouse({ preserveLockedIndex: true });
        }
      } else if (this._isOption(parsed, options.minRadius) && this.step === 'radius') {
        const minRes = CircleTangentSolver.solveMinimumRadiusTTR(
          this.firstHit,
          this.secondHit,
          this.lastCursorPoint,
          this.service
        );
        if (!minRes) {
          this.logTagged(logs.noMinRadius);
          return true;
        }
        const displayVal = this.isDiameterMode ? minRes.radius * 2 : minRes.radius;
        this._lockRadius(minRes.radius, { logInputValue: displayVal.toFixed(2) });
      } else if (this._isOption(parsed, options.maxRadius) && this.step === 'radius') {
        const maxRes = CircleTangentSolver.solveMaximumRadiusTTR(
          this.firstHit,
          this.secondHit,
          this.lastCursorPoint,
          this.service
        );
        if (!maxRes) {
          this.logTagged(logs.noMaxRadius);
          return true;
        }
        const displayVal = this.isDiameterMode ? maxRes.radius * 2 : maxRes.radius;
        this._lockRadius(maxRes.radius, { logInputValue: displayVal.toFixed(2) });
      } else if (this._isOption(parsed, options.diameter) && this.step === 'radius') {
        this.isDiameterMode = true;
        this._announceStep();
        this._refreshPreviewFromMouse({ preserveLockedIndex: true });
      } else if (this._isOption(parsed, options.radius) && this.step === 'radius') {
        this.isDiameterMode = false;
        this._announceStep();
        this._refreshPreviewFromMouse({ preserveLockedIndex: true });
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      }
      return true;
    }

    if (parsed.type === 'NUMBER') {
      if (this.step !== 'radius') {
        this.logTagged(logs.needEntities);
        return true;
      }
      const targetRadius = this.isDiameterMode ? parsed.value / 2 : parsed.value;
      this._lockRadius(targetRadius, { logInputValue: trimmed });
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.step !== 'radius') {
        this.logTagged(logs.needEntities);
        return true;
      }
      if (this.resolver.lockedRadius !== null) {
        this.resolver.selectNearestLockedIndex(parsed.point);
        const lockedSol = this.resolver.getActiveLockedSolution();
        if (lockedSol) {
          this._commitSolution(lockedSol);
        }
        return true;
      }
      const ttpSolved = CircleTangentSolver.solveTTP(this.firstHit, this.secondHit, parsed.point, this.service);
      if (ttpSolved?.solutions?.length) {
        if (ttpSolved.solutions.length === 1) {
          this._commitSolution(ttpSolved.solutions[0], { logInputValue: trimmed });
        } else {
          this.runtime.consoleManager?.logStepInput?.(trimmed);
          this.resolver.pinPassPoint(parsed.point, ttpSolved.solutions);
          this._announceStep();
          this._refreshPreviewFromMouse({ preserveLockedIndex: true });
        }
        return true;
      }
      const solution = this.resolver.resolveSolutionNearPoint(this.firstHit, this.secondHit, parsed.point);
      if (!solution) {
        this.logTagged(this.isDiameterMode ? logs.invalidDiameter : logs.invalidRadius);
        return true;
      }
      this._commitSolution(solution);
      return true;
    }

    return false;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && key?.toLowerCase() === 'z') {
      if (this.onUndo()) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        return true;
      }
    }
    if ((key === 'Tab' || event.code === 'Tab') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      if (this.step === 'radius') {
        const cm = this.runtime.consoleManager;
        const targetInput = cm?.getActiveInput?.() || cm?.fixedUI?.input;
        if (targetInput && document.activeElement !== targetInput) {
          targetInput.focus({ preventScroll: true });
        }
        const stepDir = event.shiftKey ? -1 : 1;
        if (this.resolver.cycleSolution(stepDir)) {
          this._announceStep();
          this._refreshPreviewFromMouse({ preserveLockedIndex: true });
          this.refreshUndoRedoUI();
        } else {
          this._refreshPreviewFromMouse();
        }
      }
      return true;
    }
    if ((key === 'Enter' || key === 'NumpadEnter') && this.onConfirmDefault()) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      return true;
    }
    return super.onKeyDown(event);
  }

  onUndo() {
    const logs = CAD_CATALOG.tools.circle_ttr.logs;
    if (this.step === 'radius' && this.resolver.lockedRadius !== null) {
      this.resolver.clearLockedRadius();
      this.logTagged(logs.undoStep);
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return true;
    }
    if (this.step === 'radius' && this.resolver.pinnedPassPoint) {
      this.resolver.clearThirdTangentState();
      this.logTagged(logs.undoStep);
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return true;
    }
    if (this.step === 'radius') {
      this.secondHit = null;
      this.resolver.reset();
      this._setPhase('second');
      this.logTagged(logs.undoStep);
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return true;
    }
    if (this.step === 'second') {
      this.firstHit = null;
      this._setPhase('first');
      this.logTagged(logs.undoStep);
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return true;
    }
    return false;
  }

  clearPreviews() {
    this.previewRenderer.clearAll();
    this._setHoveredEntity(null);
    this.runtime.hud.updateFeedbackLabels(null, null);
  }

  resetTool(announce = false) {
    this.selectionHandler.reset();
    this.clearPreviews();
    this.resolver.reset();
    this._setPhase('first');
    this.firstHit = null;
    this.secondHit = null;
    this.lastCursorPoint = null;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
    this.refreshUndoRedoUI();
  }

  cancel() {
    this.selectionHandler.cleanup();
    this.hasCreatedInSession = false;
    this.resetTool(false);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.onConfirmDefault()) {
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