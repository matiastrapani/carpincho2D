/**
 * tools/create/Circle3TanTool.js - Creación de circunferencia tangente a 3 entidades (Problema de Apolonio)
 */

import { BaseTool } from '../BaseTool.js';
import { CircleTangentSolver } from '../../services/engines/CircleTangentSolver.js';
import { ConstraintPreviewRenderer } from '../../services/renderers/ConstraintPreviewRenderer.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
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

    this.previewCircle = null;
    this.previewExt1Line = null;
    this.previewExt2Line = null;
    this.previewExt3Line = null;
    this.altCirclesGroup = null;
    this._unitCircleSegments = null;

    this.solutions = [];
    this.activeSolutionIndex = 0;
    this.hasCreatedInSession = false;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.circle_3tan.displayName,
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

  _ensurePreviewItems() {
    const hudLayer = this.getHudLayer();

    if (!this.previewCircle) {
      this.previewCircle = new this.paper.Path.Circle({
        center: [0, 0],
        radius: 1,
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });

      this._unitCircleSegments = this.previewCircle.segments.map((seg) => ({
        px: seg.point.x,
        py: seg.point.y,
        ix: seg.handleIn.x,
        iy: seg.handleIn.y,
        ox: seg.handleOut.x,
        oy: seg.handleOut.y
      }));
    }

    const createLine = () => new this.paper.Path.Line({
      from: [0, 0],
      to: [0, 0],
      guide: true,
      data: { isAuxiliary: true },
      insert: false
    });

    if (!this.previewExt1Line) this.previewExt1Line = createLine();
    if (!this.previewExt2Line) this.previewExt2Line = createLine();
    if (!this.previewExt3Line) this.previewExt3Line = createLine();

    if (this.previewCircle.parent !== hudLayer) hudLayer.addChild(this.previewCircle);
    if (this.previewExt1Line.parent !== hudLayer) hudLayer.addChild(this.previewExt1Line);
    if (this.previewExt2Line.parent !== hudLayer) hudLayer.addChild(this.previewExt2Line);
    if (this.previewExt3Line.parent !== hudLayer) hudLayer.addChild(this.previewExt3Line);
  }

  _syncExtensionGuide(lineItem, ext, style) {
    if (!lineItem) return;
    if (!ext?.from || !ext?.to || ext.from.getDistance(ext.to) < 1e-4) {
      lineItem.visible = false;
      return;
    }
    lineItem.visible = true;
    lineItem.segments[0].point.set(ext.from.x, ext.from.y);
    lineItem.segments[1].point.set(ext.to.x, ext.to.y);
    lineItem.strokeColor = style.color;
    lineItem.strokeWidth = style.strokeWidth;
    lineItem.dashArray = style.dashArray;
    lineItem.opacity = style.opacity;
  }

  _syncAlternativeCircles(alternatives, style) {
    if (!alternatives || alternatives.length === 0) {
      if (this.altCirclesGroup) {
        this.altCirclesGroup.remove();
        this.altCirclesGroup = null;
      }
      return;
    }

    const hudLayer = this.getHudLayer();
    if (!hudLayer) return;

    if (!this.altCirclesGroup) {
      this.altCirclesGroup = new this.paper.Group({
        name: 'tttAltCirclesGroup',
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
    } else {
      this.altCirclesGroup.removeChildren();
    }

    if (this.altCirclesGroup.parent !== hudLayer) {
      hudLayer.addChild(this.altCirclesGroup);
    }

    alternatives.forEach((sol) => {
      const circle = new this.paper.Path.Circle({
        center: sol.center,
        radius: sol.radius,
        strokeColor: style.color,
        strokeWidth: style.strokeWidth,
        dashArray: style.dashArray,
        opacity: 0.38,
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
      this.altCirclesGroup.addChild(circle);
    });
  }

  _renderSolutionPreview() {
    this._ensurePreviewItems();
    const active = this.solutions[this.activeSolutionIndex] || null;
    if (!active) return;

    const style = this.resolvePreviewStyle({ valid: true });
    const { center, radius, tan1, tan2, ext1, ext2, ext3 } = active;

    this.previewCircle.visible = true;
    this.previewCircle.segments.forEach((seg, idx) => {
      const u = this._unitCircleSegments[idx];
      seg.point.set(center.x + u.px * radius, center.y + u.py * radius);
      seg.handleIn.set(u.ix * radius, u.iy * radius);
      seg.handleOut.set(u.ox * radius, u.oy * radius);
    });
    this.previewCircle.strokeColor = style.color;
    this.previewCircle.strokeWidth = style.strokeWidth;
    this.previewCircle.dashArray = style.dashArray;
    this.previewCircle.opacity = style.opacity;

    this._syncExtensionGuide(this.previewExt1Line, ext1, style);
    this._syncExtensionGuide(this.previewExt2Line, ext2, style);
    this._syncExtensionGuide(this.previewExt3Line, ext3, style);

    const alternatives = this.solutions.filter((_, i) => i !== this.activeSolutionIndex);
    this._syncAlternativeCircles(alternatives, style);
    this.previewRenderer.syncAnchorMarker(tan1, 'tangent');
    this.previewRenderer.syncSecondaryMarker(tan2, 'tangent');

    const anchorPt = this.lastCursorPoint || center;
    this.runtime.hud.updateFeedbackLabels(anchorPt, anchorPt, {
      primaryLabel: 'R',
      primaryValue: radius,
      hideAngle: true,
      valid: true
    });

    if (this.previewExt1Line.visible) this.previewExt1Line.bringToFront();
    if (this.previewExt2Line.visible) this.previewExt2Line.bringToFront();
    if (this.previewExt3Line.visible) this.previewExt3Line.bringToFront();
    if (this.altCirclesGroup) this.altCirclesGroup.bringToFront();
    if (this.previewCircle.visible) this.previewCircle.bringToFront();
    this.getHudLayer().bringToFront();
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
    if (this.previewCircle) this.previewCircle.visible = false;
    if (this.previewExt1Line) this.previewExt1Line.visible = false;
    if (this.previewExt2Line) this.previewExt2Line.visible = false;
    if (this.previewExt3Line) this.previewExt3Line.visible = false;
    this._syncAlternativeCircles([], {});
    this.previewRenderer.clearAnchorMarker();
    this.previewRenderer.clearSecondaryMarker();

    if (cursorPt) {
      const tol = 14 / (this.paper.view?.zoom || 1);
      const hit = CircleTangentSolver.pickTangentTargetAt(this.service, cursorPt, tol, this.runtime.layerManager);
      this._setHoveredEntity(hit?.entity || null);
      this.previewRenderer.syncAnchorMarker(hit?.point || null, 'tangent');
      this.runtime.hud.updateHUD(hit?.point || cursorPt);
    } else {
      this._setHoveredEntity(null);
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

  _handlePickedHit(hit) {
    const logs = CAD_CATALOG.tools.circle_3tan.logs;
    if (!hit?.entity) {
      this.logTagged(logs.invalidTarget);
      return;
    }

    this._setHoveredEntity(null);
    this.previewRenderer.clearAnchorMarker();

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
      const same1 = this._resolvePaperItem(hit.entity) === this._resolvePaperItem(this.firstHit.entity);
      const isCircle = Boolean(this._resolvePaperItem(hit.entity)?.data?.isCircleEntity);
      if (same1 && isCircle) {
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
      const entPaper = this._resolvePaperItem(hit.entity);
      const isCircle = Boolean(entPaper?.data?.isCircleEntity);
      if (
        isCircle &&
        (entPaper === this._resolvePaperItem(this.firstHit.entity) ||
          entPaper === this._resolvePaperItem(this.secondHit.entity))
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
    if (this.previewCircle) {
      this.previewCircle.remove();
      this.previewCircle = null;
    }
    if (this.previewExt1Line) {
      this.previewExt1Line.remove();
      this.previewExt1Line = null;
    }
    if (this.previewExt2Line) {
      this.previewExt2Line.remove();
      this.previewExt2Line = null;
    }
    if (this.previewExt3Line) {
      this.previewExt3Line.remove();
      this.previewExt3Line = null;
    }
    if (this.altCirclesGroup) {
      this.altCirclesGroup.remove();
      this.altCirclesGroup = null;
    }
    this._unitCircleSegments = null;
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