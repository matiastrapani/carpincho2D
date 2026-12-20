/**
 * tools/modify/ChamferTool.js
 * Controlador de interacción de canvas/consola para la herramienta Chanfle (Chamfer).
 * Delega el estado de modos/parámetros a ChamferStateManager, la geometría a ChamferEngine
 * y la previsualización a ChamferPreviewController.
 */

import { BaseTool } from '../BaseTool.js';
import { ChamferCommand } from '../../services/commands/cadCommands.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { isClosedEntity, isConnectableEntity } from '../../services/engines/modify/ConnectEngine.js';
import {
  prepareChamferCorner,
  computeChamferDistanceFromCursor,
  evaluateChamferSolution
} from '../../services/engines/modify/ChamferEngine.js';
import { ChamferPreviewController } from './helpers/ChamferPreviewController.js';
import { ChamferStateManager } from './helpers/ChamferStateManager.js';

export class ChamferTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('chamfer', { defaultPromptKey: 'first' });
    this.cursorMode = 'pick';
    this.allowsGroupedEntities = false;

    this.state = new ChamferStateManager();
    this.firstTarget = null;
    this.secondTarget = null;
    this.corner = null;
    this.activeSolutionIndex = 0;

    this.lastCursorPoint = null;
    this._currentDefaultSolution = null;
    this._currentInteractiveSolution = null;

    this.previewController = new ChamferPreviewController(this);
    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.chamfer.displayName,
      entitiesOnly: true,
      allowGrouped: false,
      entityFilter: (ent) => this._isEntityAllowed(ent)
    });
  }

  getCursorMode() {
    return this.corner ? 'draw' : 'pick';
  }

  _isEntityAllowed(entityOrItem) {
    const item = BaseEntity.toPaperItem(entityOrItem);
    if (!isConnectableEntity(item)) return false;
    const inService = (this.service.entities || []).some((e) => BaseEntity.toPaperItem(e) === item);
    if (!inService) return false;
    return this.runtime.layerManager?.isEntityInteractive
      ? this.runtime.layerManager.isEntityInteractive(item)
      : true;
  }

  _disposeCorner() {
    if (this.corner) {
      this.corner.dispose?.();
      this.corner = null;
    }
  }

  onActivate() {
    this.selectionHandler.reset();
    this.previewController.clear();
    this._disposeCorner();
    this.firstTarget = null;
    this.secondTarget = null;
    this.activeSolutionIndex = 0;
    this.state.resetTransient();
    this.lastCursorPoint = null;
    this._currentDefaultSolution = null;
    this._currentInteractiveSolution = null;
    this.service.deselectAllEntities();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.refreshCursorMode();
    this._announceStep();
  }

  _announceStep() {
    const options = this.state.getOptions({
      hasMultipleSolutions: Boolean(this.corner && this.corner.total > 1),
      currentSolutionNum: this.corner ? (this.activeSolutionIndex % this.corner.total) + 1 : 1,
      totalSolutions: this.corner?.total || 1
    });
    const { text, defaultValue } = this.state.resolveStepPrompt({
      hasFirst: Boolean(this.firstTarget),
      hasCorner: Boolean(this.corner)
    });
    this.setStep(text, { defaultValue, options });
  }

  _abortWithError(logMessage) {
    if (logMessage) this.logTagged(logMessage);
    this.cancel();
    this.exitToSelect();
  }

  _rebuildCorner() {
    this._disposeCorner();
    if (!this.firstTarget || !this.secondTarget) return false;
    const prepared = prepareChamferCorner(this.paper, this.firstTarget, this.secondTarget, this.activeSolutionIndex);
    if (!prepared?.ok) {
      const logs = CAD_CATALOG.tools.chamfer.logs;
      this._abortWithError(logs[prepared?.error] || logs.noIntersection);
      return false;
    }
    this.corner = prepared;
    this.activeSolutionIndex = prepared.activeIndex;
    return true;
  }

  _buildDefaultSolution() {
    if (!this.corner?.ok) return null;
    const st = this.state;
    const base = { mode: st.mode, allowTrim: st.allowTrim, allowExtend: st.allowExtend };

    if (st.mode === 'twoDistances') {
      if (st.defaultDistance1 === null || st.defaultDistance2 === null) return null;
      return evaluateChamferSolution(this.paper, this.corner, { ...base, distance1: st.defaultDistance1, distance2: st.defaultDistance2 });
    }
    if (st.mode === 'angle') {
      if (st.defaultAngleDist === null || st.defaultAngle === null) return null;
      return evaluateChamferSolution(this.paper, this.corner, { ...base, distance1: st.defaultAngleDist, angleDeg: st.defaultAngle });
    }
    if (st.mode === 'width') {
      if (st.defaultWidth === null) return null;
      return evaluateChamferSolution(this.paper, this.corner, { ...base, width: st.defaultWidth });
    }
    if (st.defaultDistance === null) return null;
    return evaluateChamferSolution(this.paper, this.corner, { ...base, distance: st.defaultDistance });
  }

  _buildInteractiveSolution(cursorPt) {
    if (!this.corner?.ok) return null;
    const st = this.state;
    const base = { mode: st.mode, allowTrim: st.allowTrim, allowExtend: st.allowExtend };
    const dynD = cursorPt ? computeChamferDistanceFromCursor(this.corner, cursorPt) : 0;

    if (st.mode === 'twoDistances') {
      if (st.isFixedDistance && st.defaultDistance1 !== null && st.defaultDistance2 !== null) {
        return evaluateChamferSolution(this.paper, this.corner, { ...base, distance1: st.defaultDistance1, distance2: st.defaultDistance2 });
      }
      const hasPair = st.defaultDistance1 !== null && st.defaultDistance2 !== null;
      const ratio = (hasPair && st.defaultDistance1 > 1e-6) ? (st.defaultDistance2 / st.defaultDistance1) : 1;
      const d2 = (hasPair && st.defaultDistance1 <= 1e-6) ? st.defaultDistance2 : (dynD * ratio);
      return evaluateChamferSolution(this.paper, this.corner, { ...base, distance1: dynD, distance2: d2 });
    }

    if (st.mode === 'angle') {
      if (st.isFixedDistance && st.defaultAngleDist !== null && st.defaultAngle !== null) {
        return evaluateChamferSolution(this.paper, this.corner, { ...base, distance1: st.defaultAngleDist, angleDeg: st.defaultAngle });
      }
      return evaluateChamferSolution(this.paper, this.corner, { ...base, distance1: dynD, angleDeg: st.defaultAngle ?? 45 });
    }

    if (st.mode === 'width') {
      if (st.isFixedDistance && st.defaultWidth !== null) {
        return evaluateChamferSolution(this.paper, this.corner, { ...base, width: st.defaultWidth });
      }
      return evaluateChamferSolution(this.paper, this.corner, { ...base, mode: 'symmetric', distance: dynD });
    }

    if (st.isFixedDistance && st.defaultDistance !== null) {
      return evaluateChamferSolution(this.paper, this.corner, { ...base, distance: st.defaultDistance });
    }
    return evaluateChamferSolution(this.paper, this.corner, { ...base, distance: dynD });
  }

  _updateLiveChamferPreview(cursorPt = this.lastCursorPoint) {
    if (!this.corner?.ok) {
      this.previewController.clear();
      return;
    }
    const rawDefSol = this.state.isFixedDistance ? null : this._buildDefaultSolution();
    const defSol = (rawDefSol && rawDefSol.isValid) ? rawDefSol : null;
    const intSol = this._buildInteractiveSolution(cursorPt);
    this._currentDefaultSolution = defSol;
    this._currentInteractiveSolution = intSol;
    this.previewController.render(this.corner, { defaultSolution: defSol, interactiveSolution: intSol });
    this.paper.view.update();
  }

  _applyFirstTargetStyle(bevelEntity) {
    if (!bevelEntity) return;
    const firstItem = BaseEntity.toPaperItem(this.firstTarget?.item || this.firstTarget?.entity);
    const secondItem = BaseEntity.toPaperItem(this.secondTarget?.item || this.secondTarget?.entity);
    const useSecondStyle = Boolean(firstItem && secondItem && isClosedEntity(firstItem) && !isClosedEntity(secondItem));
    const sourceEntity = useSecondStyle
      ? (this.secondTarget?.item || this.secondTarget?.entity)
      : (this.firstTarget?.item || this.firstTarget?.entity);
    if (typeof this.runtime.propertyManager?.copyEntityStyle === 'function') {
      this.runtime.propertyManager.copyEntityStyle(sourceEntity, bevelEntity);
    } else {
      this.runtime.propertyManager?.applyDefaultSettings?.(bevelEntity);
    }
  }

  _commitSolution(solution) {
    const { logs } = CAD_CATALOG.tools.chamfer;
    if (!solution?.cutPtA || !solution?.cutPtB) {
      this.logTagged(logs.invalidDistance);
      return false;
    }
    if (solution.isConnectMode && !this.state.allowTrim && !this.state.allowExtend) {
      this.logTagged(logs.operationDisabled);
      return false;
    }

    let bevelEntity = null;
    if (!solution.isConnectMode) {
      bevelEntity = this.service.createLineEntity(solution.cutPtA, solution.cutPtB, true, 1);
      if (bevelEntity) {
        const bevelName = this.runtime.generateNextEntityName('Línea');
        bevelEntity.name = bevelName;
        bevelEntity.data = { ...(bevelEntity.data || {}), name: bevelName };
        this._applyFirstTargetStyle(bevelEntity);
      }
    }

    const summary = this.state.saveCommittedSolution(solution);
    const nameA = this.firstTarget?.entity?.name || this.firstTarget?.item?.name || 'Entidad 1';
    const nameB = this.secondTarget?.entity?.name || this.secondTarget?.item?.name || 'Entidad 2';

    this.previewController.clear();
    this._disposeCorner();
    this.service.executeCommand(new ChamferCommand(this.service, solution.mutations, bevelEntity));

    this.firstTarget = null;
    this.secondTarget = null;
    this.state.resetTransient();
    this._currentDefaultSolution = null;
    this._currentInteractiveSolution = null;
    this.runtime.hud.clear();
    this.logTagged(logs.created({ nameA, nameB, summary }));
    this.completeTool();
    return true;
  }

  _handleEntityPicked(chosenEntity, rawClickPoint) {
    const { logs } = CAD_CATALOG.tools.chamfer;
    const domainEntity = BaseEntity.fromItem(chosenEntity) || chosenEntity;
    const item = BaseEntity.toPaperItem(domainEntity);
    if (!this._isEntityAllowed(item)) {
      this._abortWithError(logs.invalidEntity);
      return;
    }

    const loc = item.getNearestLocation(rawClickPoint);
    const hitPoint = loc?.point ? loc.point.clone() : rawClickPoint.clone();

    if (!this.firstTarget) {
      this.firstTarget = { entity: domainEntity, item, hitPoint };
      this.service.selectEntity(domainEntity, false);
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper.view.update();
      this._announceStep();
      return;
    }
    if (item === this.firstTarget.item) {
      this._abortWithError(logs.sameEntity);
      return;
    }
    if (isClosedEntity(this.firstTarget.item) && isClosedEntity(item)) {
      this._abortWithError(logs.bothClosed);
      return;
    }

    this.secondTarget = { entity: domainEntity, item, hitPoint };
    this.activeSolutionIndex = 0;
    this.service.selectEntity(domainEntity, true);
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();

    if (!this._rebuildCorner()) return;
    this.refreshCursorMode();
    this._announceStep();
    this._updateLiveChamferPreview(rawClickPoint);
  }

  cycleSolution(direction = 1) {
    if (!this.corner || this.corner.total <= 1) return false;
    this.activeSolutionIndex = ((this.activeSolutionIndex + direction) % this.corner.total + this.corner.total) % this.corner.total;
    if (this._rebuildCorner()) {
      this._announceStep();
      this._updateLiveChamferPreview(this.lastCursorPoint);
    }
    return true;
  }

  onMouseDown(event) {
    if ((event?.event && event.event.button !== 0) || !event?.point || this.state.configStep) return;
    const clickPt = event.point.clone();
    this.lastCursorPoint = clickPt.clone();
    this.runtime.lastMousePoint = clickPt.clone();

    if (this.corner) {
      this._updateLiveChamferPreview(clickPt);
      if (this._currentInteractiveSolution) this._commitSolution(this._currentInteractiveSolution);
      return;
    }

    const picked = this.selectionHandler.pickSingleEntity(event, {
      onPicked: (chosenEntity) => this._handleEntityPicked(chosenEntity, clickPt)
    });
    if (!picked && !this.selectionHandler.isMenuOpen()) {
      const zoom = this.paper?.view?.zoom || 1;
      if (this.selectionHandler.selectionMenuHandler.getSortedHits(clickPt, 8 / zoom).length > 0) {
        this._abortWithError(CAD_CATALOG.tools.chamfer.logs.invalidEntity);
      }
    }
  }

  onMouseMove(event) {
    if (!event?.point || this.selectionHandler.isMenuOpen()) return;
    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();
    this.runtime.hud.clear();
    this.runtime.hud.updateHUD(event.point);

    if (this.corner) {
      this._updateLiveChamferPreview(event.point);
      return;
    }
    this.selectionHandler.selectionMenuHandler.handleHover(event.point, this.paper?.view?.zoom || 1);
  }

  onConfirmDefault() {
    const { logs } = CAD_CATALOG.tools.chamfer;
    const cfgRes = this.state.confirmDefaultStep(logs);
    if (cfgRes.status === 'error') {
      this.logTagged(cfgRes.log);
      return;
    }
    if (cfgRes.status === 'next' || cfgRes.status === 'done') {
      this._announceStep();
      if (cfgRes.status === 'done' && this.corner) this._updateLiveChamferPreview(this.lastCursorPoint);
      return;
    }

    if (!this.corner) {
      this._abortWithError(logs.cancelled);
      return;
    }
    if (this.state.isFixedDistance && this._currentInteractiveSolution) {
      this._commitSolution(this._currentInteractiveSolution);
      return;
    }
    const defSol = this._currentDefaultSolution || this._buildDefaultSolution();
    if (defSol && defSol.isValid) {
      this._commitSolution(defSol);
      return;
    }
    this.logTagged(defSol && !defSol.isValid ? logs.invalidDistance : logs.noDefault);
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.chamfer;
    if (!String(rawInput ?? '').trim()) {
      this.onConfirmDefault();
      return true;
    }

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this.state.getOptions({
        hasMultipleSolutions: Boolean(this.corner && this.corner.total > 1),
        currentSolutionNum: this.corner ? (this.activeSolutionIndex % this.corner.total) + 1 : 1,
        totalSolutions: this.corner?.total || 1
      }),
      referencePoint: this.corner?.vertex || null,
      numberAsDistance: false,
      acceptDefault: true,
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.nextSolution)) return this.cycleSolution(1);

      const modeMap = [
        [options.modeSymmetric, 'symmetric'],
        [options.modeTwoDistances, 'twoDistances'],
        [options.modeAngle, 'angle'],
        [options.modeWidth, 'width']
      ];
      const matchedMode = modeMap.find(([optDef]) => this._isOption(parsed, optDef));
      if (matchedMode) {
        this.state.setMode(matchedMode[1]);
        this.logTagged(logs.modeChanged({ label: this.state.getModeLabel() }));
      } else if (this._isOption(parsed, options.trimOn) || this._isOption(parsed, options.trimOff)) {
        this.state.allowTrim = !this.state.allowTrim;
        this.logTagged(logs.trimModeChanged({ enabled: this.state.allowTrim }));
      } else if (this._isOption(parsed, options.extendOn) || this._isOption(parsed, options.extendOff)) {
        this.state.allowExtend = !this.state.allowExtend;
        this.logTagged(logs.extendModeChanged({ enabled: this.state.allowExtend }));
      }
      this._announceStep();
      if (this.corner) this._updateLiveChamferPreview(this.lastCursorPoint);
      return true;
    }

    if (parsed.type === 'NUMBER') {
      const res = this.state.applyNumericInput(parsed.value, logs);
      this.logTagged(res.log);
      if (res.ok) {
        this._announceStep();
        if (this.corner) this._updateLiveChamferPreview(this.lastCursorPoint);
      }
      return true;
    }

    if (parsed.type === 'POINT' && this.corner && !this.state.configStep) {
      this.state.isFixedDistance = false;
      this._updateLiveChamferPreview(parsed.point);
      if (this._currentInteractiveSolution) this._commitSolution(this._currentInteractiveSolution);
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
    if (key === 'Escape') {
      this._abortWithError(CAD_CATALOG.tools.chamfer.logs.cancelled);
      return true;
    }
    if (key === 'Tab') {
      event.preventDefault?.();
      return this.cycleSolution(event.shiftKey ? -1 : 1);
    }
    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    event?.preventDefault?.();
    event?.event?.preventDefault?.();
    if (this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if (this.state.configStep || this.corner) {
      this.onConfirmDefault();
      return true;
    }
    this._abortWithError(CAD_CATALOG.tools.chamfer.logs.cancelled);
    return true;
  }

  cancel() {
    this.selectionHandler.reset();
    this.previewController.clear();
    this._disposeCorner();
    this.firstTarget = null;
    this.secondTarget = null;
    this.activeSolutionIndex = 0;
    this.state.resetTransient();
    this.lastCursorPoint = null;
    this._currentDefaultSolution = null;
    this._currentInteractiveSolution = null;
    this.service.deselectAllEntities();
    this.runtime.hud.clear();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
  }

  cleanup() {
    this.selectionHandler.cleanup();
    this.cancel();
    super.cleanup();
  }
}