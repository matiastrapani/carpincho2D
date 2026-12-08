/**
 * tools/create/CircleTtrTool.js - Creación de circunferencia tangente a 2 entidades (TTR interactivo)
 */

import { BaseTool } from '../BaseTool.js';
import { CircleTangentSolver } from '../../services/engines/CircleTangentSolver.js';
import { TtrPreviewRenderer } from '../../services/renderers/TtrPreviewRenderer.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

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

    this.lockedRadius = null;
    this.lockedSolutions = [];
    this.lockedSolutionIndex = 0;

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
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  onActivate() {
    this.hasCreatedInSession = false;
    this.resetTool(true);
  }

  canUndo() {
    return this.step === 'second' || this.step === 'radius';
  }

  _clearLockedRadius() {
    this.lockedRadius = null;
    this.lockedSolutions = [];
    this.lockedSolutionIndex = 0;
  }

  _setPhase(phase) {
    this.step = phase;
    this.cursorMode = phase === 'radius' ? 'draw' : 'pick';
    this.refreshCursorMode();
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.circle_ttr.options;
    if (this.step === 'first') return [];
    const options = [];
    if (this.step === 'radius') {
      if (optsMeta.minRadius) {
        options.push({ ...optsMeta.minRadius, active: false });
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
    const refRadius = this.lockedRadius !== null ? this.lockedRadius : this.lastRadius;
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

  _syncPreviewSolution(solution, cursorPt = null) {
    const valid = Boolean(solution);
    const style = this.resolvePreviewStyle({ valid });
    this.previewRenderer.syncSolution(solution, style);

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

  _selectNearestLockedIndex(targetPt) {
    if (!this.lockedSolutions.length) return 0;
    if (!targetPt) return Math.min(this.lockedSolutionIndex, this.lockedSolutions.length - 1);

    let bestIdx = 0;
    let bestScore = Infinity;
    this.lockedSolutions.forEach((cand, idx) => {
      const score = cand.center.getDistance(targetPt);
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    this.lockedSolutionIndex = bestIdx;
    return bestIdx;
  }

  _getActiveLockedSolution() {
    if (this.lockedRadius === null || !this.lockedSolutions.length) return null;
    const idx = Math.max(0, Math.min(this.lockedSolutionIndex, this.lockedSolutions.length - 1));
    return this.lockedSolutions[idx] || null;
  }

  _resolveSolutionNearPoint(targetPt) {
    if (!this.firstHit || !this.secondHit || !targetPt) return null;
    if (this.lockedRadius !== null) {
      this._selectNearestLockedIndex(targetPt);
      return this._getActiveLockedSolution();
    }
    const solved = CircleTangentSolver.solveTTRNearCenter(this.firstHit, this.secondHit, targetPt, this.service);
    return solved?.active || null;
  }

  _resolveSolutionForRadius(radius) {
    if (!this.firstHit || !this.secondHit || !Number.isFinite(radius) || radius <= 0.001) {
      return null;
    }
    const solved = CircleTangentSolver.solveTTR(this.firstHit, this.secondHit, radius, this.service);
    if (!solved || solved.total === 0) return null;

    const refPt = this.lastCursorPoint;
    let idx = 0;
    if (refPt) {
      let bestScore = Infinity;
      solved.solutions.forEach((cand, i) => {
        const score = cand.center.getDistance(refPt);
        if (score < bestScore) {
          bestScore = score;
          idx = i;
        }
      });
    }

    return solved.solutions[idx];
  }

  _lockRadius(radius, { logInputValue = null } = {}) {
    const logs = CAD_CATALOG.tools.circle_ttr.logs;
    if (!Number.isFinite(radius) || radius <= 0.001) {
      this.logTagged(this.isDiameterMode ? logs.invalidDiameter : logs.invalidRadius);
      return false;
    }

    const solved = CircleTangentSolver.solveTTR(this.firstHit, this.secondHit, radius, this.service);
    if (!solved || solved.total === 0) {
      this.logTagged(logs.noSolution({ radius: radius.toFixed(2) }));
      return false;
    }

    if (logInputValue !== null) {
      this.runtime.consoleManager?.logStepInput?.(logInputValue);
    }

    this.lockedRadius = radius;
    this.lockedSolutions = solved.solutions;
    this._selectNearestLockedIndex(this.lastCursorPoint);
    this._announceStep();

    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    const active = this._getActiveLockedSolution();
    this._syncPreviewSolution(active, cursorPt || active?.center || null);
    this.paper.view.update();
    this.refreshUndoRedoUI();
    return true;
  }

  _refreshPreviewFromMouse({ preserveLockedIndex = false } = {}) {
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
      this._setHoveredEntity(null);
      this.runtime.hud.renderSnapMarker?.(null, null);
      const targetPt = cursorPt ? cursorPt.clone() : null;
      let active = null;
      if (this.lockedRadius !== null) {
        if (!preserveLockedIndex && targetPt) {
          this._selectNearestLockedIndex(targetPt);
        }
        active = this._getActiveLockedSolution();
      } else {
        active = this._resolveSolutionNearPoint(targetPt);
      }
      if (targetPt) this.runtime.hud.updateHUD(targetPt);
      this._syncPreviewSolution(active, targetPt || active?.center || null);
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
      const sameEnt = this._resolvePaperItem(hit.entity) === this._resolvePaperItem(this.firstHit.entity);
      const sameLineSegment =
        sameEnt &&
        hit.kind === 'line' &&
        this.firstHit.kind === 'line' &&
        hit.curveIndex === this.firstHit.curveIndex;
      if (sameEnt && (hit.kind === 'circle' || sameLineSegment)) {
        this.logTagged(logs.sameEntity);
        return;
      }

      this.secondHit = hit;
      this._clearLockedRadius();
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

    const solution = this._resolveSolutionForRadius(radius);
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
    if (this.lockedRadius !== null) {
      this._selectNearestLockedIndex(targetPt);
      const lockedSol = this._getActiveLockedSolution();
      if (lockedSol) {
        this._commitSolution(lockedSol);
      }
      return;
    }

    const solution = this._resolveSolutionNearPoint(targetPt);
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
    this._refreshPreviewFromMouse();
  }

  onConfirmDefault() {
    if (this.step === 'radius') {
      if (this.lockedRadius !== null) {
        const lockedSol = this._getActiveLockedSolution();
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
      if (this._isOption(parsed, options.minRadius) && this.step === 'radius') {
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
      if (this.lockedRadius !== null) {
        this._selectNearestLockedIndex(parsed.point);
        const lockedSol = this._getActiveLockedSolution();
        if (lockedSol) {
          this._commitSolution(lockedSol);
        }
        return true;
      }
      const solution = this._resolveSolutionNearPoint(parsed.point);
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
        if (this.lockedRadius !== null && this.lockedSolutions.length > 1) {
          this.lockedSolutionIndex = (this.lockedSolutionIndex + 1) % this.lockedSolutions.length;
          this._refreshPreviewFromMouse({ preserveLockedIndex: true });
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
    if (this.step === 'radius' && this.lockedRadius !== null) {
      this._clearLockedRadius();
      this.logTagged(logs.undoStep);
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return true;
    }
    if (this.step === 'radius') {
      this.secondHit = null;
      this._clearLockedRadius();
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
    this._clearLockedRadius();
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