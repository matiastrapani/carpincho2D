/**
 * tools/create/Circle3TanTool.js - Creación de circunferencia tangente a 3 entidades (Problema de Apolonio)
 */

import { BaseTool } from '../BaseTool.js';
import { CircleTangentSolver } from '../../services/engines/tangent/CircleTangentSolver.js';
import { TtrPreviewRenderer } from '../../services/renderers/TtrPreviewRenderer.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class Circle3TanTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('circle_3tan', { defaultPromptKey: 'firstTangent' });
    this.cursorMode = 'pick';
    this.step = 'first'; // 'first' | 'second' | 'third' | 'selectSolution'
    this.firstHit = null;
    this.secondHit = null;
    this.thirdHit = null;
    this.lastCursorPoint = null;
    this.hoveredEntity = null;

    this.solutions = [];
    this.activeSolutionIndex = 0;
    this.hasCreatedInSession = false;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.circle_3tan.displayName,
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

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  onActivate() {
    this.hasCreatedInSession = false;
    this.resetTool(true);
  }

  _setPhase(phase) {
    this.step = phase;
    this.cursorMode = phase === 'selectSolution' ? 'draw' : 'pick';
    this.refreshCursorMode();
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.circle_3tan.options;
    if (this.step === 'first') return [];
    const options = [];

    if (this.step === 'selectSolution' && this.solutions.length > 1 && optsMeta.nextSolution) {
      const currentNum = (this.activeSolutionIndex % this.solutions.length) + 1;
      options.push({
        key: optsMeta.nextSolution.key,
        label: `${optsMeta.nextSolution.label} [Tab] (${currentNum}/${this.solutions.length})`,
        active: false
      });
    }
    if (optsMeta.undo) {
      options.push({ ...optsMeta.undo, active: false });
    }
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.circle_3tan.prompts;
    const options = this._getCurrentOptions();

    if (this.step === 'first') {
      this.setStep(prompts.firstTangent, { options });
      return;
    }
    if (this.step === 'second') {
      this.setStep(prompts.secondTangent, { options });
      return;
    }
    if (this.step === 'third') {
      this.setStep(prompts.thirdTangent, { options });
      return;
    }
    this.setStep(prompts.selectSolution, { options });
  }

  _setHoveredEntity(entity) {
    if (this.hoveredEntity === entity) return;
    this.hoveredEntity = entity;
    this.service.hoveredEntity = entity || null;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _renderSolutionPreview() {
    const active = this.solutions[this.activeSolutionIndex] || null;
    if (!active) return;

    const style = this.resolvePreviewStyle({ valid: true });
    const alternatives = this.solutions.filter((_, i) => i !== this.activeSolutionIndex);
    this.previewRenderer.syncSolution(active, style, alternatives);

    const anchorPt = this.lastCursorPoint || active.center;
    this.runtime.hud.updateFeedbackLabels(anchorPt, anchorPt, {
      primaryLabel: 'R',
      primaryValue: active.radius,
      hideAngle: true,
      valid: true
    });
  }

  _refreshPreviewFromMouse() {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    this.runtime.hud.clear();

    if (this.step === 'selectSolution') {
      this._setHoveredEntity(null);
      if (cursorPt) this.runtime.hud.updateHUD(cursorPt);
      this._renderSolutionPreview();
      this.paper.view.update();
      return;
    }

    if (this.selectionHandler.isMenuOpen()) return;
    const stepSlot = this.step === 'third' ? 2 : (this.step === 'second' ? 1 : 0);

    if (cursorPt) {
      const tol = 14 / (this.paper.view?.zoom || 1);
      const hit = CircleTangentSolver.pickTangentTargetAt(this.service, cursorPt, tol, this.runtime.layerManager);
      this._setHoveredEntity(hit?.entity || null);
      this.previewRenderer.syncPickMarker(hit?.point || null, stepSlot);
      this.runtime.hud.updateHUD(hit?.point || cursorPt);
    } else {
      this._setHoveredEntity(null);
      this.previewRenderer.syncPickMarker(null, stepSlot);
    }

    this.paper.view.update();
  }

  cycleSolution(direction = 1) {
    if (this.step !== 'selectSolution' || this.solutions.length <= 1) return false;
    const total = this.solutions.length;
    this.activeSolutionIndex = ((this.activeSolutionIndex + direction) % total + total) % total;
    this._announceStep();
    this.runtime.hud.clear();
    this._renderSolutionPreview();
    this.paper.view.update();
    return true;
  }

  _commitSolution(sol) {
    if (!sol?.center || !Number.isFinite(sol.radius) || sol.radius <= 0.001) return false;
    const logs = CAD_CATALOG.tools.circle_3tan.logs;

    const circleEntity = this.service.createCircleEntity(sol.center, sol.radius, true, 1);
    if (circleEntity) {
      this.commitNewEntity(circleEntity, 'Círculo');
      this.logTagged(logs.created({
        name: circleEntity.name || 'Círculo',
        center: this.formatCoords(sol.center),
        radius: sol.radius.toFixed(2)
      }));
    }

    this.hasCreatedInSession = true;
    this.resetTool(true);
    return true;
  }

  _isSamePrimitiveTarget(hitA, hitB) {
    if (!hitA?.entity || !hitB?.entity) return false;
    const entA = this._resolvePaperItem(hitA.entity);
    const entB = this._resolvePaperItem(hitB.entity);
    if (!entA || entA !== entB) return false;
    if (entA.data?.isCircleEntity || entA.data?.isArcEntity || entA.data?.isEllipseEntity || entA.data?.entity?.type === 'ellipse' || entA.data?.isEllipticalArcEntity || entA.data?.entity?.type === 'elliptical_arc') return true;
    if (hitA.kind === 'line' && hitB.kind === 'line' && hitA.curveIndex === hitB.curveIndex) {
      return true;
    }
    return false;
  }

  _handlePickedHit(hit) {
    const logs = CAD_CATALOG.tools.circle_3tan.logs;
    if (!hit?.entity) {
      this.logTagged(logs.invalidTarget);
      return;
    }

    this._setHoveredEntity(null);
    this.previewRenderer.constraintRenderer.clearAnchorMarker();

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
      if (this._isSamePrimitiveTarget(hit, this.firstHit)) {
        this.logTagged(logs.sameEntity);
        return;
      }

      this.secondHit = hit;
      this._setPhase('third');
      this.logTagged(logs.secondPicked({ name: hit.entity.name || 'Entidad' }));
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return;
    }

    if (this.step === 'third') {
      if (
        this._isSamePrimitiveTarget(hit, this.firstHit) ||
        this._isSamePrimitiveTarget(hit, this.secondHit)
      ) {
        this.logTagged(logs.sameEntity);
        return;
      }

      this.thirdHit = hit;
      this.logTagged(logs.thirdPicked({ name: hit.entity.name || 'Entidad' }));

      const solved = CircleTangentSolver.solveTTT(this.firstHit, this.secondHit, this.thirdHit, this.service);
      if (!solved || solved.total === 0) {
        this.thirdHit = null;
        this.logTagged(logs.noSolution);
        this._announceStep();
        this._refreshPreviewFromMouse();
        return;
      }

      if (solved.total === 1) {
        this._commitSolution(solved.solutions[0]);
        return;
      }

      this.solutions = solved.solutions;
      this.activeSolutionIndex = solved.defaultIndex;
      this._setPhase('selectSolution');
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
    }
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.step === 'selectSolution') {
      const active = this.solutions[this.activeSolutionIndex];
      if (active) this._commitSolution(active);
      return;
    }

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
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse();
  }

  onConfirmDefault() {
    if (this.step === 'selectSolution' && this.solutions[this.activeSolutionIndex]) {
      return this._commitSolution(this.solutions[this.activeSolutionIndex]);
    }
    if (this.step === 'first' && this.hasCreatedInSession) {
      this.completeTool();
      return true;
    }
    return false;
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.circle_3tan;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.nextSolution) && this.step === 'selectSolution') {
        this.cycleSolution(1);
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      }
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
    if (key === 'Tab' && this.step === 'selectSolution' && this.solutions.length > 1) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this.cycleSolution(event.shiftKey ? -1 : 1);
      this.refreshUndoRedoUI();
      return true;
    }
    if ((key === 'Enter' || key === 'NumpadEnter') && this.onConfirmDefault()) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      return true;
    }
    return super.onKeyDown(event);
  }

  onUndo() {
    const logs = CAD_CATALOG.tools.circle_3tan.logs;
    if (this.step === 'selectSolution') {
      this.thirdHit = null;
      this.solutions = [];
      this.activeSolutionIndex = 0;
      this._setPhase('third');
      this.logTagged(logs.undoStep);
      this._announceStep();
      this._refreshPreviewFromMouse();
      this.refreshUndoRedoUI();
      return true;
    }
    if (this.step === 'third') {
      this.secondHit = null;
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
    this._setPhase('first');
    this.firstHit = null;
    this.secondHit = null;
    this.thirdHit = null;
    this.lastCursorPoint = null;
    this.solutions = [];
    this.activeSolutionIndex = 0;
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