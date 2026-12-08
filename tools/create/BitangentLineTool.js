/**
 * tools/create/BitangentLineTool.js - Línea tangente a 2 curvas (con fallback automático a OSNAP puntual)
 */

import { BaseTool } from '../BaseTool.js';
import { AddLineCommand } from '../../services/commands/cadCommands.js';
import { TangentSolver } from '../../services/engines/TangentSolver.js';
import { BitangentSolver } from '../../services/engines/BitangentSolver.js';
import { ConstraintPreviewRenderer } from '../../services/renderers/ConstraintPreviewRenderer.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const DISCRETE_OSNAP_TYPES = new Set([
  'endpoint',
  'midpoint',
  'center',
  'intersection',
  'quadrant',
  'node',
  'perpendicular'
]);

export class BitangentLineTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('line_tan', { defaultPromptKey: 'pick' });
    this.cursorMode = 'pick';
    this.step = 'pick'; // 'pick' | 'track'
    this.tangentTracker = null;
    this.previewLine = null;
    this.hoveredCurveEntity = null;
    this.lastCursorPoint = null;

    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;
    this.hasManualCycle = false;
    this.lastBitangentTarget = null;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.line_tan.displayName,
      entitiesOnly: true
    });

    this.previewRenderer = new ConstraintPreviewRenderer(
      this.paper,
      () => this.getHudLayer()
    );
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  onActivate() {
    this.resetTool(true);
  }

  _setPhase(phase) {
    this.step = phase;
    this.cursorMode = phase === 'pick' ? 'pick' : 'draw';
    this.refreshCursorMode();
  }

  _getCurrentOptions() {
    if (this.step !== 'track') return [];
    const optsMeta = CAD_CATALOG.tools.line_tan.options;
    const options = [];
    if (this.lastSolutionCount > 1 && optsMeta.nextSolution) {
      const currentNum = (this.activeSolutionIndex % this.lastSolutionCount) + 1;
      options.push({
        key: optsMeta.nextSolution.key,
        label: `${optsMeta.nextSolution.label} (${currentNum}/${this.lastSolutionCount})`,
        active: false
      });
    }
    options.push({ ...optsMeta.changeEntity, active: false });
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.line_tan.prompts;
    if (this.step === 'track') {
      this.setStep(prompts.end, { options: this._getCurrentOptions() });
      return;
    }
    this.setStep(prompts.pick);
  }

  _setHoveredCurve(entity) {
    if (this.hoveredCurveEntity === entity) return;
    this.hoveredCurveEntity = entity;
    this.service.hoveredEntity = entity || null;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _hidePreviewLine() {
    this.previewRenderer.clearAlternatives();
    this.previewRenderer.clearSecondaryMarker();
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
    this.runtime.hud.updateFeedbackLabels(null, null);
  }

  _findDiscreteOsnap(rawPt, fromPt) {
    if (!rawPt || !this.service?.isSnapMasterEnabled) return null;
    const osnap = this.service.calculateOsnap(rawPt, null, fromPt ? { fromPoint: fromPt } : null);
    if (osnap && DISCRETE_OSNAP_TYPES.has(osnap.type)) {
      return osnap;
    }
    return null;
  }

  _resolveTrackSolution(rawPt, _isShift = false, { cycleDirection = 0 } = {}) {
    const tracker = this.tangentTracker;
    if (!tracker || !rawPt) return null;

    // 1. Prioridad a bitangencia cuando el cursor está sobre una segunda curva con solución válida
    const tol = 14 / (this.paper.view?.zoom || 1);
    const secondHit = TangentSolver.pickCurvedTargetAt(this.service, rawPt, tol, this.runtime.layerManager);
    const isSameCurveEntity = Boolean(
      secondHit?.entity &&
      this._resolvePaperItem(secondHit.entity) === this._resolvePaperItem(tracker.entity)
    );
    if (secondHit?.entity && !isSameCurveEntity) {
      const targetChanged = this.lastBitangentTarget !== secondHit.entity;
      if (targetChanged) {
        this.lastBitangentTarget = secondHit.entity;
        this.hasManualCycle = false;
      }

      const bitan = BitangentSolver.solveAll(
        tracker.entity,
        secondHit.entity,
        tracker.lastPoint,
        secondHit.point,
        this.service
      );

      if (bitan && bitan.total > 0) {
        this._setHoveredCurve(secondHit.entity);
        let idx = this.hasManualCycle ? (this.activeSolutionIndex % bitan.total) : bitan.defaultIndex;
        if (cycleDirection !== 0 && bitan.total > 1) {
          idx = ((idx + cycleDirection) % bitan.total + bitan.total) % bitan.total;
          this.hasManualCycle = true;
        }

        const chosen = bitan.solutions[idx];
        tracker.lastPoint = chosen.start.clone();
        const alternatives = bitan.solutions.filter((_, i) => i !== idx);

        return {
          mode: 'bitangent',
          valid: true,
          startPt: chosen.start.clone(),
          endPt: chosen.end.clone(),
          alternatives,
          activeIndex: idx,
          total: bitan.total
        };
      }
    }

    // 2. Fallback a OSNAP puntual discreto (cuando no hay curva o no existe bitangente válida)
    const discreteSnap = this._findDiscreteOsnap(rawPt, tracker.lastPoint);
    if (discreteSnap) {
      this._setHoveredCurve(null);
      this.lastBitangentTarget = null;
      this.hasManualCycle = false;
      this.runtime.hud.renderSnapMarker(discreteSnap.point, discreteSnap.type);

      const solved = TangentSolver.solveAllSteps(tracker, discreteSnap.point, {
        commit: true,
        cycleDirection
      });
      if (!solved) {
        return {
          mode: 'point',
          valid: false,
          startPt: tracker.lastPoint.clone(),
          endPt: discreteSnap.point.clone(),
          alternatives: [],
          activeIndex: 0,
          total: 0
        };
      }
      return {
        mode: 'point',
        valid: true,
        startPt: solved.active,
        endPt: discreteSnap.point.clone(),
        alternatives: solved.alternatives,
        activeIndex: solved.activeIndex,
        total: solved.total
      };
    }

    // 3. Fallback libre (rubberband tangente hacia el puntero)
    this._setHoveredCurve(null);
    this.lastBitangentTarget = null;
    this.hasManualCycle = false;
    const endPt = this.runtime.resolveConstrainedPoint(rawPt, {
      fromPoint: tracker.lastPoint,
      disableOrtho: true
    });
    const solved = TangentSolver.solveAllSteps(tracker, endPt, { commit: true, cycleDirection });
    if (!solved) {
      return {
        mode: 'free',
        valid: false,
        startPt: tracker.lastPoint.clone(),
        endPt,
        alternatives: [],
        activeIndex: 0,
        total: 0
      };
    }
    return {
      mode: 'free',
      valid: true,
      startPt: solved.active,
      endPt,
      alternatives: solved.alternatives,
      activeIndex: solved.activeIndex,
      total: solved.total
    };
  }

  _renderTrackResult(res) {
    if (!res) return;
    const prevCount = this.lastSolutionCount;
    const prevIdx = this.activeSolutionIndex;
    this.lastSolutionCount = res.total || 0;
    this.activeSolutionIndex = res.activeIndex || 0;

    if (prevCount !== this.lastSolutionCount || prevIdx !== this.activeSolutionIndex) {
      this._announceStep();
    }

    this.runtime.hud.updateHUD(res.endPt);
    this.previewRenderer.syncAnchorMarker(res.startPt, 'tangent');
    if (res.mode === 'bitangent' && res.valid) {
      this.previewRenderer.syncSecondaryMarker(res.endPt, 'tangent');
    } else {
      this.previewRenderer.clearSecondaryMarker();
    }

    if (res.valid) {
      this.previewLine = this.syncLineGuide(this.previewLine, res.startPt, res.endPt, { valid: true });
      this.previewRenderer.syncAlternatives(
        res.alternatives,
        res.endPt,
        this.resolvePreviewStyle({ valid: true }),
        this.previewLine
      );
      this.runtime.hud.updateFeedbackLabels(res.startPt, res.endPt);
    } else {
      this.previewRenderer.clearAlternatives();
      this.previewLine = this.syncLineGuide(this.previewLine, res.startPt, res.endPt, { valid: false });
      this.previewLine.bringToFront();
      this.getHudLayer().bringToFront();
      this.runtime.hud.updateFeedbackLabels(null, null);
    }
  }

  _refreshPreviewFromMouse() {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;

    if (this.step === 'pick') {
      if (this.selectionHandler.isMenuOpen()) return;
      this.runtime.hud.clear();
      this._hidePreviewLine();
      if (cursorPt) {
        const tol = 14 / (this.paper.view?.zoom || 1);
        const hit = TangentSolver.pickCurvedTargetAt(this.service, cursorPt, tol, this.runtime.layerManager);
        this._setHoveredCurve(hit?.entity || null);
        this.previewRenderer.syncAnchorMarker(hit?.point || null, 'tangent');
        this.runtime.hud.updateHUD(hit?.point || cursorPt);
      } else {
        this._setHoveredCurve(null);
        this.previewRenderer.clearAnchorMarker();
      }
      this.paper.view.update();
      return;
    }

    if (this.step === 'track' && this.tangentTracker && cursorPt) {
      this.runtime.hud.clear();
      const res = this._resolveTrackSolution(cursorPt, Boolean(this.runtime.isShiftPressed));
      this._renderTrackResult(res);
      this.paper.view.update();
      return;
    }

    this.clearPreviews();
    this.runtime.hud.clear();
    this.paper.view.update();
  }

  _consolidateLine(startPt, endPt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.line_tan.logs;

    if (!startPt || !endPt || startPt.getDistance(endPt) < 0.001) {
      this.logTagged(logs.samePoint);
      return;
    }

    const p1 = new this.paper.Point(startPt.x, startPt.y);
    const p2 = new this.paper.Point(endPt.x, endPt.y);

    if (logInput) cm?.logStepInput?.(this.formatCoords(p2));

    const { length, angleDeg } = this.computeSegmentMetrics(p1, p2);
    const lineEntity = this.service.createLineEntity(p1, p2, true, 1);

    if (lineEntity) {
      this.commitNewEntity(lineEntity, 'Línea', AddLineCommand);
      this.logTagged(logs.created({
        name: lineEntity.name || 'Línea',
        startCoords: this.formatCoords(p1),
        endCoords: this.formatCoords(p2),
        length: length.toFixed(2),
        angle: angleDeg.toFixed(1)
      }));
    }

    this.service.suppressOsnapUntilLeave?.(p2);
    this.completeTool();
  }

  cycleSolution(direction = 1) {
    if (this.step !== 'track' || this.lastSolutionCount <= 1) return false;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return false;

    this.runtime.hud.clear();
    const res = this._resolveTrackSolution(cursorPt, false, {
      cycleDirection: direction
    });
    this._renderTrackResult(res);
    this.paper.view.update();
    return true;
  }

  _activatePickedCurve(hit) {
    if (!hit?.entity) {
      this.logTagged(CAD_CATALOG.tools.line_tan.logs.invalidTarget);
      return;
    }

    this._setHoveredCurve(null);
    this.tangentTracker = TangentSolver.createTrackerFromHit(hit);
    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;
    this.hasManualCycle = false;
    this.lastBitangentTarget = null;
    this._setPhase('track');
    this.logTagged(CAD_CATALOG.tools.line_tan.logs.picked({ name: hit.entity.name || 'Curva' }));
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.refreshUndoRedoUI();
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    return super.onKeyDown(event);
  }

  onUndo() {
    if (this.step !== 'track') return false;
    this.logTagged(CAD_CATALOG.tools.line_tan.logs.undoPick);
    this.resetTool(true);
    return true;
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    const isShift = event.event ? Boolean(event.event.shiftKey) : false;

    if (this.step === 'pick') {
      const tol = 14 / (this.paper.view?.zoom || 1);
      const clickPt = event.point.clone();
      const matchesTarget = (hit, candidate) =>
        Boolean(hit?.entity) && this._resolvePaperItem(hit.entity) === this._resolvePaperItem(candidate);

      const resolvedByMenu = this.selectionHandler.pickSingleEntity(event, {
        filter: (ent) => {
          const hit = TangentSolver.pickCurvedTargetAt(
            { ...this.service, entities: [ent] },
            clickPt,
            tol,
            this.runtime.layerManager
          );
          return matchesTarget(hit, ent);
        },
        onPicked: (chosenEntity) => {
          const hit = TangentSolver.pickCurvedTargetAt(
            { ...this.service, entities: [chosenEntity] },
            clickPt,
            tol,
            this.runtime.layerManager
          );
          this._activatePickedCurve(hit);
        }
      });

      if (!resolvedByMenu) {
        const hit = TangentSolver.pickCurvedTargetAt(this.service, clickPt, tol, this.runtime.layerManager);
        this._activatePickedCurve(hit);
      }
      return;
    }

    const res = this._resolveTrackSolution(event.point, isShift);
    if (!res || !res.valid) {
      this.logTagged(CAD_CATALOG.tools.line_tan.logs.noTangent);
      return;
    }

    this._consolidateLine(res.startPt, res.endPt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse();
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.line_tan.options;
    const logs = CAD_CATALOG.tools.line_tan.logs;
    const refPoint = this.tangentTracker?.lastPoint || null;
    const isTracking = this.step === 'track' && Boolean(refPoint);

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: isTracking ? refPoint : null,
      direction: () => {
        if (!this.previewLine?.lastSegment || !refPoint) return null;
        const vec = this.previewLine.lastSegment.point.subtract(refPoint);
        return vec.length >= 0.001 ? vec : null;
      },
      acceptDefault: false,
      logs: {
        needStart: logs.needTarget,
        invalidDistance: logs.invalidDistance,
        needDirection: this.previewLine ? logs.needDirection : logs.noTangent
      }
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, optsMeta.nextSolution) && this.step === 'track') {
        this.cycleSolution();
      } else if (this._isOption(parsed, optsMeta.changeEntity) && this.step === 'track') {
        this.resetTool(true);
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      if (!isTracking || !this.tangentTracker) {
        this.logTagged(logs.needTarget);
        return true;
      }
      const startPt = TangentSolver.solveStep(this.tangentTracker, parsed.point);
      if (!startPt) {
        this.logTagged(logs.noTangent);
        return true;
      }
      this._consolidateLine(startPt, parsed.point);
      return true;
    }

    return false;
  }

  clearPreviews() {
    this._hidePreviewLine();
    this.previewRenderer.clearAll();
    this._setHoveredCurve(null);
  }

  resetTool(announce = false) {
    this.selectionHandler.reset();
    this.clearPreviews();
    this._setPhase('pick');
    this.tangentTracker = null;
    this.lastCursorPoint = null;
    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;
    this.hasManualCycle = false;
    this.lastBitangentTarget = null;
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
    this.refreshUndoRedoUI();
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return true;
    }

    this.cancel();
    this.exitToSelect();
    return true;
  }

  cancel() {
    this.selectionHandler.cleanup();
    this.resetTool(false);
  }
}
