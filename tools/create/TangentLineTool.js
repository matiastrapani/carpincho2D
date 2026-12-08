/**
 * tools/create/TangentLineTool.js - Herramienta dedicada para líneas tangentes con origen dinámico
 */

import { BaseTool } from '../BaseTool.js';
import { AddLineCommand } from '../../services/commands/cadCommands.js';
import { TangentSolver } from '../../services/engines/TangentSolver.js';
import { ConstraintPreviewRenderer } from '../../services/renderers/ConstraintPreviewRenderer.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class TangentLineTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('line_tangent', { defaultPromptKey: 'pick' });
    this.cursorMode = 'pick';
    this.step = 'pick'; // 'pick' | 'pick_point' | 'track'
    this.tangentTracker = null;
    this.previewLine = null;
    this.hoveredCurveEntity = null;
    this.lastCursorPoint = null;
    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.line_tangent.displayName,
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
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.lastCommand = this.runtime.consoleManager.formatCommandName(
        CAD_CATALOG.tools.line_tangent.displayName
      );
    }
    this.resetTool(true);
  }

  _setPhase(phase) {
    this.step = phase;
    this.cursorMode = phase === 'pick' ? 'pick' : 'draw';
    this.refreshCursorMode();
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.line_tangent.options;
    if (this.step === 'pick_point') {
      return [{ ...optsMeta.changeEntity, active: false }];
    }
    if (this.step !== 'track') return [];
    const options = [];
    const hasLocked = Boolean(this.tangentTracker?.lockedAnchor);
    if (optsMeta.pointOnCurve) {
      options.push({ ...optsMeta.pointOnCurve, active: hasLocked });
    }
    options.push({ ...optsMeta.changeEntity, active: false });
    const totalCount = hasLocked ? 2 : this.lastSolutionCount;
    if (totalCount > 1 && optsMeta.nextSolution) {
      const currentNum = (this.activeSolutionIndex % totalCount) + 1;
      options.push({
        key: optsMeta.nextSolution.key,
        label: `${optsMeta.nextSolution.label} (${currentNum}/${totalCount})`,
        active: false
      });
    }
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.line_tangent.prompts;
    if (this.step === 'track') {
      this.setStep(prompts.end, { options: this._getCurrentOptions() });
      return;
    }
    if (this.step === 'pick_point') {
      this.setStep(prompts.pickPoint, { options: this._getCurrentOptions() });
      return;
    }
    this.setStep(prompts.pick);
  }

  _computeMetrics(fromPt, toPt) {
    const length = fromPt.getDistance(toPt);
    const dx = toPt.x - fromPt.x;
    const dy = -(toPt.y - fromPt.y);
    let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angleDeg < 0) angleDeg += 360;
    return { length, angleDeg };
  }

  _setHoveredCurve(entity) {
    if (this.hoveredCurveEntity === entity) return;
    this.hoveredCurveEntity = entity;
    this.service.hoveredEntity = entity || null;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _hidePreviewLine() {
    this.previewRenderer.clearAlternatives();
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
    this.runtime.hud.updateFeedbackLabels(null, null);
  }

  _resolveTangentPair(rawPt, _isShift = false, { cycleDirection = 0 } = {}) {
    const tracker = this.tangentTracker;
    if (!tracker || !rawPt) return null;

    if (tracker.lockedAnchor) {
      const snapPt = this.runtime.resolveConstrainedPoint(rawPt, {
        fromPoint: tracker.lockedAnchor.point,
        disableOrtho: true
      });
      const ray = TangentSolver.solveLockedRay(tracker, snapPt, { cycleDirection });
      if (!ray) return null;
      return {
        valid: ray.valid,
        startPt: ray.startPt,
        endPt: ray.endPt,
        alternatives: [],
        activeIndex: tracker.lockedSign >= 0 ? 0 : 1,
        total: 2
      };
    }

    const snapOpts = (fromPt) => ({
      fromPoint: fromPt,
      disableOrtho: true
    });

    let endPt = rawPt;
    let prevEndPt = null;
    let startPt = tracker.lastPoint;
    let lastSolved = null;

    for (let i = 0; i < 3; i++) {
      endPt = this.runtime.resolveConstrainedPoint(rawPt, snapOpts(startPt));
      const converged = prevEndPt && endPt.getDistance(prevEndPt) < 1e-6;
      const isFinalPass = i === 2 || converged;

      lastSolved = TangentSolver.solveAllSteps(tracker, endPt, {
        commit: isFinalPass,
        cycleDirection: i === 0 ? cycleDirection : 0
      });

      if (!lastSolved) {
        return {
          valid: false,
          startPt: tracker.lastPoint.clone(),
          endPt,
          alternatives: [],
          activeIndex: 0,
          total: 0
        };
      }

      startPt = lastSolved.active;
      prevEndPt = endPt;
      if (converged) break;
    }

    return {
      valid: true,
      startPt,
      endPt,
      alternatives: lastSolved.alternatives,
      activeIndex: lastSolved.activeIndex,
      total: lastSolved.total
    };
  }

  _renderTrackPair(pair) {
    if (!pair) return;
    const prevCount = this.lastSolutionCount;
    const prevIdx = this.activeSolutionIndex;
    this.lastSolutionCount = pair.total || 0;
    this.activeSolutionIndex = pair.activeIndex || 0;

    if (prevCount !== this.lastSolutionCount || prevIdx !== this.activeSolutionIndex) {
      this._announceStep();
    }

    this.runtime.hud.updateHUD(pair.endPt);
    this.previewRenderer.syncAnchorMarker(pair.startPt, 'tangent');

    if (pair.valid) {
      this.previewLine = this.syncLineGuide(this.previewLine, pair.startPt, pair.endPt, { valid: true });
      this.previewRenderer.syncAlternatives(
        pair.alternatives,
        pair.endPt,
        this.resolvePreviewStyle({ valid: true }),
        this.previewLine
      );
      this.runtime.hud.updateFeedbackLabels(pair.startPt, pair.endPt);
    } else {
      this.previewRenderer.clearAlternatives();
      this.previewLine = this.syncLineGuide(this.previewLine, pair.startPt, pair.endPt, { valid: false });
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

    if (this.step === 'pick_point' && this.tangentTracker) {
      this.runtime.hud.clear();
      this._hidePreviewLine();
      this.previewRenderer.clearAll();
      if (cursorPt) {
        const snapped = this._resolvePointOnTargetEntity(cursorPt);
        this.runtime.hud.updateHUD(snapped?.point || cursorPt);
      }
      this.paper.view.update();
      return;
    }

    if (this.step === 'track' && this.tangentTracker && cursorPt) {
      this.runtime.hud.clear();
      const pair = this._resolveTangentPair(cursorPt, Boolean(this.runtime.isShiftPressed));
      this._renderTrackPair(pair);
      this.paper.view.update();
      return;
    }

    this.clearPreviews();
    this.runtime.hud.clear();
    this.paper.view.update();
  }

  _resolvePointOnTargetEntity(rawPt) {
    if (!this.tangentTracker?.entity || !rawPt) return null;
    const isMasterEnabled = Boolean(this.service?.isSnapMasterEnabled);
    const filterOverrides = isMasterEnabled
      ? { nearest: true, perpendicular: false, tangent: false }
      : {
          endpoint: false,
          midpoint: false,
          center: false,
          intersection: false,
          perpendicular: false,
          tangent: false,
          quadrant: false,
          node: false,
          grid: false,
          nearest: true
        };
    let snappedHit = null;
    this.runtime.resolveConstrainedPoint(rawPt, {
      disableOrtho: true,
      restrictToEntities: [this.tangentTracker.entity],
      filterOverrides,
      forceMasterEnabled: true,
      onOsnap: (snap) => {
        if (snap?.type && snap.type !== 'perpendicular' && snap.type !== 'tangent') {
          snappedHit = snap;
        }
      }
    });
    if (!snappedHit?.point) return null;
    return TangentSolver.projectPointOnEntity(this.tangentTracker.entity, snappedHit.point, this.service);
  }

  _getCursorDirection() {
    if (this.tangentTracker?.lockedAnchor) {
      return this.tangentTracker.lockedAnchor.tangent.multiply(this.tangentTracker.lockedSign || 1);
    }
    const origin = this.tangentTracker?.lastPoint;
    if (!origin) return null;

    if (this.previewLine?.lastSegment) {
      const vec = this.previewLine.lastSegment.point.subtract(origin);
      if (vec.length >= 0.001) return vec;
    }

    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (cursorPt) {
      const constrained = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: origin,
        disableOrtho: true
      });
      const vec = constrained.subtract(origin);
      if (vec.length >= 0.001) return vec;
    }

    return null;
  }

  _consolidateLine(startPt, endPt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.line_tangent.logs;

    if (!startPt || !endPt || startPt.getDistance(endPt) < 0.001) {
      this.logTagged(logs.samePoint);
      return;
    }

    const p1 = new this.paper.Point(startPt.x, startPt.y);
    const p2 = new this.paper.Point(endPt.x, endPt.y);

    if (logInput) cm?.logStepInput?.(this.formatCoords(p2));

    const { length, angleDeg } = this._computeMetrics(p1, p2);
    const lineEntity = this.service.createLineEntity(p1, p2, true, 1);

    if (lineEntity) {
      this.commitNewEntity(lineEntity, 'Línea', AddLineCommand);
      this.logTagged(logs.created({
        name: lineEntity.name || 'Línea',
        startCoords: this.formatCoords(p1),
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
    const pair = this._resolveTangentPair(cursorPt, false, {
      cycleDirection: direction
    });
    this._renderTrackPair(pair);
    this.paper.view.update();
    return true;
  }

  _activatePickedCurve(hit) {
    if (!hit?.entity) {
      this.logTagged(CAD_CATALOG.tools.line_tangent.logs.invalidTarget);
      return;
    }

    this._setHoveredCurve(null);
    this.tangentTracker = TangentSolver.createTrackerFromHit(hit);
    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;
    this._setPhase('track');
    this.logTagged(CAD_CATALOG.tools.line_tangent.logs.picked({ name: hit.entity.name || 'Curva' }));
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
    if (this.step === 'pick_point') {
      this._setPhase('track');
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }
    if (this.step !== 'track') return false;
    if (this.tangentTracker?.lockedAnchor) {
      TangentSolver.clearLockedAnchor(this.tangentTracker);
      this.activeSolutionIndex = 0;
      this.lastSolutionCount = 0;
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }
    this.logTagged(CAD_CATALOG.tools.line_tangent.logs.undoPick);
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

      const matchesTarget = (hit, candidate) => {
        if (!hit?.entity) return false;
        return this._resolvePaperItem(hit.entity) === this._resolvePaperItem(candidate);
      };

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

    if (this.step === 'pick_point' && this.tangentTracker) {
      const proj = this._resolvePointOnTargetEntity(event.point);
      if (!proj?.point) {
        this.logTagged(CAD_CATALOG.tools.line_tangent.logs.invalidPointOnEntity);
        return;
      }
      TangentSolver.lockAnchorOnTracker(this.tangentTracker, proj);
      this._setPhase('track');
      this.logTagged(CAD_CATALOG.tools.line_tangent.logs.anchorLocked({ coords: this.formatCoords(proj.point) }));
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    const pair = this._resolveTangentPair(event.point, isShift);
    if (!pair || !pair.valid) {
      this.logTagged(CAD_CATALOG.tools.line_tangent.logs.noTangent);
      return;
    }

    this._consolidateLine(pair.startPt, pair.endPt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.step === 'pick') {
      if (this.selectionHandler.isMenuOpen()) return;
      this.runtime.hud.clear();
      const tol = 14 / (this.paper.view?.zoom || 1);
      const hit = TangentSolver.pickCurvedTargetAt(this.service, event.point, tol, this.runtime.layerManager);
      this._setHoveredCurve(hit?.entity || null);
      this.previewRenderer.syncAnchorMarker(hit?.point || null, 'tangent');
      this.runtime.hud.updateHUD(hit?.point || event.point);
      return;
    }

    if (this.step === 'pick_point') {
      this._refreshPreviewFromMouse();
      return;
    }

    this.runtime.hud.clear();
    const isShift = event.event ? Boolean(event.event.shiftKey) : false;
    const pair = this._resolveTangentPair(event.point, isShift);
    this._renderTrackPair(pair);
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.line_tangent.options;
    const logs = CAD_CATALOG.tools.line_tangent.logs;
    const refPoint = this.tangentTracker?.lastPoint || null;
    const isTracking = this.step === 'track' && Boolean(refPoint);

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: isTracking ? refPoint : null,
      direction: () => (this.previewLine ? this._getCursorDirection() : null),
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
      } else if (this._isOption(parsed, optsMeta.pointOnCurve) && this.step === 'track') {
        this._setPhase('pick_point');
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, optsMeta.changeEntity) && (this.step === 'track' || this.step === 'pick_point')) {
        this.resetTool(true);
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.step === 'pick_point' && this.tangentTracker) {
        const proj = TangentSolver.projectPointOnEntity(this.tangentTracker.entity, parsed.point, this.service);
        if (!proj?.point) {
          this.logTagged(logs.invalidPointOnEntity);
          return true;
        }
        TangentSolver.lockAnchorOnTracker(this.tangentTracker, proj);
        this._setPhase('track');
        this.logTagged(logs.anchorLocked({ coords: this.formatCoords(proj.point) }));
        this._announceStep();
        this._refreshPreviewFromMouse();
        return true;
      }
      if (!isTracking || !this.tangentTracker) {
        this.logTagged(logs.needTarget);
        return true;
      }
      if (this.tangentTracker.lockedAnchor) {
        const ray = TangentSolver.solveLockedRay(this.tangentTracker, parsed.point);
        if (!ray?.valid) {
          this.logTagged(logs.noTangent);
          return true;
        }
        this._consolidateLine(ray.startPt, ray.endPt);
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