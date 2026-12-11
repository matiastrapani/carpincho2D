/**
 * tools/point/PointTool.js - Herramienta para Puntos y División de Entidades
 * Soporta inserción de puntos por clic o coordenadas y división por cantidad o distancia.
 */

import { BaseTool } from '../BaseTool.js';
import { AddPointCommand } from '../../services/commands/cadCommands.js';
import { DivisionSelectionHandler } from './helpers/DivisionSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class PointTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.divisionSelector = new DivisionSelectionHandler(cadService, cadRuntime);
    this.lastInsertedPoint = null;
  }

  getCursorMode() {
    const mode = this._resolvePointMode();
    if (mode === 'point') return 'draw';
    return this.divisionSelector.step === 'select' ? 'pick' : 'draw';
  }

  _resolvePointMode() {
    const mode = this.runtime?.currentToolMode;
    return (mode === 'point' || mode === 'divide') ? mode : 'point';
  }

  get commandName() {
    if (this._commandName) return this._commandName;
    const mode = this._resolvePointMode();
    return (CAD_CATALOG.tools[mode]?.displayName || 'PUNTO').toUpperCase();
  }

  set commandName(val) {
    this._commandName = val;
  }

  get commandAliases() {
    if (this._commandAliases && this._commandAliases.length > 0) return this._commandAliases;
    const mode = this._resolvePointMode();
    return CAD_CATALOG.tools[mode]?.aliases || ['PUNTO', 'PT'];
  }

  set commandAliases(val) {
    this._commandAliases = val;
  }

  getSelectionPreserveMode(toolName) {
    return toolName === 'divide' ? 'curves' : false;
  }

  shouldClearHudOnActivate(toolName) {
    return toolName === 'divide';
  }

  _setStepFromLegacyPrompt(msg, options = {}) {
    const clean = String(msg || '').replace(/:\s*$/, '').trim();
    this.setStep(clean || 'Especifique valor', options);
  }

  onActivate() {
    this.lastInsertedPoint = null;
    const mode = this._resolvePointMode();

    if (mode === 'point') {
      this.refreshCursorMode();
      this.setStep(CAD_CATALOG.tools.point.prompts.start);
      return;
    }

    this.divisionSelector.bindStepCallback((msg, opts) => this._setStepFromLegacyPrompt(msg, opts));

    const validSelected = this.divisionSelector.syncTargetsCache();
    if (validSelected.length > 0) {
      this.divisionSelector.askForDivisionValue((msg, opts) => this._setStepFromLegacyPrompt(msg, opts));
    } else {
      this.divisionSelector.reset();
      this.setStep(CAD_CATALOG.tools.divide.prompts.select, {
        options: this.divisionSelector.getStepOptions()
      });
    }
    this.refreshCursorMode();
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;

    const mode = this._resolvePointMode();

    if (mode === 'point') {
      const pt = this.runtime.resolveConstrainedPoint(event.point);
      this.createPointAt(pt, { logInput: true });
      return;
    }

    if (this.divisionSelector.divisionMode === 'distance' && this.divisionSelector.step === 'start_point') {
      if (this.divisionSelector.selectStartPointAt(event.point)) {
        this.setStep(CAD_CATALOG.tools.divide.prompts.startPointUpdated, {
          options: this.divisionSelector.getStepOptions()
        });
      }
      return;
    }

    if (this.divisionSelector.step === 'select') {
      this.divisionSelector.onMouseDown(event, (msg, opts) => this._setStepFromLegacyPrompt(msg, opts));
    }
  }

  onMouseDrag(event) {
    const mode = this._resolvePointMode();
    if (mode === 'divide' && this.divisionSelector.step === 'select') {
      this.divisionSelector.onMouseDrag(event);
    }
  }

  onMouseMove(event) {
    const mode = this._resolvePointMode();

    if (mode === 'point') {
      const pt = this.runtime.resolveConstrainedPoint(event.point);
      this.runtime.hud.updateHUD(pt);
      return;
    }

    if (this.divisionSelector.divisionMode === 'distance' && this.divisionSelector.step === 'start_point') {
      const osnap = this.divisionSelector.resolveStartPointSnap(event.point, true);
      this.runtime.hud.updateHUD(osnap.point);
      return;
    }

    if (this.divisionSelector.step === 'select') {
      this.divisionSelector.onMouseMove(event);
      return;
    }

    this.runtime.hud.renderSnapMarker(null, null);
    this.runtime.hud.updateHUD(event.point);
  }

  onMouseUp(event) {
    const mode = this._resolvePointMode();
    if (mode === 'divide' && this.divisionSelector.step === 'select') {
      this.divisionSelector.onMouseUp(event, (msg, opts) => this._setStepFromLegacyPrompt(msg, opts));
    }
  }

  createPointAt(pt, { logInput = false } = {}) {
    const logs = CAD_CATALOG.tools.point.logs;
    if (!pt) return null;

    if (this.lastInsertedPoint && this.lastInsertedPoint.getDistance(pt) < 0.001) {
      this.logTagged(logs.samePoint);
      return null;
    }

    const coordsStr = this.formatCoords(pt);
    if (logInput) {
      this.runtime.consoleManager?.logStepInput?.(coordsStr);
    }

    const pointEntity = this.service.createPointEntity(pt);
    if (!pointEntity) return null;

    this.commitNewEntity(pointEntity, 'Punto', AddPointCommand);
    this.lastInsertedPoint = pt.clone();

    this.service.deselectAllSegments();
    this.runtime.selectionRenderer.renderBezierHandles();
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this.paper.view.update();
    this.refreshUndoRedoUI();

    this.logTagged(logs.created({
      name: pointEntity.name || 'Punto',
      coords: coordsStr
    }));
    this.setStep(CAD_CATALOG.tools.point.prompts.next);

    return pointEntity;
  }

  _finishPointMode() {
    if (this.lastInsertedPoint) {
      this.completeTool();
      return;
    }
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return;
    }
    this.exitToSelect();
  }

  onConfirmDefault() {
    const mode = this._resolvePointMode();
    if (mode === 'point') {
      this._finishPointMode();
      return;
    }

    const exitWithReason = (reason = 'completed') => (
      reason === 'completed' ? this.completeTool() : this.exitToSelect(reason)
    );
    const setStepCb = (msg, opts) => {
      this.refreshCursorMode();
      this._setStepFromLegacyPrompt(msg, opts);
    };

    if (this.divisionSelector.divisionMode === 'distance' && this.divisionSelector.step === 'start_point') {
      this.divisionSelector.executeDivision(exitWithReason);
    } else if (this.divisionSelector.step === 'input') {
      if (!this.divisionSelector.acceptDefaultValue(setStepCb, exitWithReason)) {
        this.divisionSelector.repromptDivisionValue(setStepCb);
      }
    } else if (this.divisionSelector.step === 'select') {
      if (this.divisionSelector.getTargets().length > 0) {
        this.divisionSelector.askForDivisionValue(setStepCb);
      }
    }
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    const mode = this._resolvePointMode();

    if (mode === 'point') {
      this._finishPointMode();
      return true;
    }

    if (this.divisionSelector.isMenuOpen()) {
      this.divisionSelector.closeMenu();
      return true;
    }

    const exitWithReason = (reason = 'completed') => (
      reason === 'completed' ? this.completeTool() : this.exitToSelect(reason)
    );
    const setStepCb = (msg, opts) => {
      this.refreshCursorMode();
      this._setStepFromLegacyPrompt(msg, opts);
    };

    if (this.divisionSelector.divisionMode === 'distance' && this.divisionSelector.step === 'start_point') {
      this.divisionSelector.executeDivision(exitWithReason);
      return true;
    }

    if (this.divisionSelector.step === 'input') {
      if (!this.divisionSelector.acceptDefaultValue(setStepCb, exitWithReason)) {
        this.divisionSelector.repromptDivisionValue(setStepCb);
      }
      return true;
    }

    if (this.divisionSelector.step === 'select') {
      if (this.divisionSelector.getTargets().length > 0) {
        this.divisionSelector.askForDivisionValue(setStepCb);
        return true;
      }
    }

    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return true;
    }

    this.exitToSelect();
    return true;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    const mode = this._resolvePointMode();

    if (mode === 'divide') {
      if (key === 'Escape' && this.divisionSelector.isMenuOpen()) {
        this.divisionSelector.closeMenu();
        return true;
      }

      if (this.divisionSelector.step === 'select') {
        const setStepCb = (msg, opts) => {
          this.refreshCursorMode();
          this._setStepFromLegacyPrompt(msg, opts);
        };
        const handled = this.divisionSelector.onKeyDown(event, {
          onConfirm: () => {
            if (this.divisionSelector.getTargets().length > 0) {
              this.divisionSelector.askForDivisionValue(setStepCb);
            }
          }
        });
        if (handled) return true;
      }
    }

    if (key === 'Enter' || key === 'NumpadEnter') {
      if (mode === 'point') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        this._finishPointMode();
        return true;
      }

      const exitWithReason = (reason = 'completed') => (
        reason === 'completed' ? this.completeTool() : this.exitToSelect(reason)
      );
      const setStepCb = (msg, opts) => {
        this.refreshCursorMode();
        this._setStepFromLegacyPrompt(msg, opts);
      };

      if (this.divisionSelector.divisionMode === 'distance' && this.divisionSelector.step === 'start_point') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        this.divisionSelector.executeDivision(exitWithReason);
        return true;
      }

      if (this.divisionSelector.step === 'input') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (!this.divisionSelector.acceptDefaultValue(setStepCb, exitWithReason)) {
          this.divisionSelector.repromptDivisionValue(setStepCb);
        }
        return true;
      }

      if (this.divisionSelector.step === 'select') {
        if (this.divisionSelector.getTargets().length > 0) {
          if (typeof event.preventDefault === 'function') event.preventDefault();
          this.divisionSelector.askForDivisionValue(setStepCb);
          return true;
        }
      }
    }

    return super.onKeyDown(event);
  }

  onCommandInput(input) {
    const mode = this._resolvePointMode();

    if (mode === 'point') {
      const logs = CAD_CATALOG.tools.point.logs;
      const { handled, parsed } = this._parsePointInput(input, {
        referencePoint: this.lastInsertedPoint,
        numberAsDistance: false
      });
      if (handled) return true;

      if (parsed.type === 'POINT') {
        this.createPointAt(parsed.point);
        return true;
      }

      this.logTagged(logs.invalidCoords);
      return true;
    }

    return this.divisionSelector.handleCommandInput(
      input,
      (msg, opts) => {
        this.refreshCursorMode();
        this._setStepFromLegacyPrompt(msg, opts);
      },
      (reason = 'completed') => (
        reason === 'completed' ? this.completeTool() : this.exitToSelect(reason)
      )
    );
  }

  resetToolState() {
    this.divisionSelector.reset();
    this.lastInsertedPoint = null;

    const isDivideMode = this._resolvePointMode() === 'divide';
    this.service.deselectAllEntities();
    if (isDivideMode) {
      this.service.deselectAllEditingEntities();
    }
    this.service.deselectAllSegments();
    this.runtime.selectionRenderer.renderBezierHandles();
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this.runtime.hud.clear();
  }

  cleanup() {
    this.divisionSelector.selectionPhase.cleanup();
    this.resetToolState();
    super.cleanup();
  }

  cancel() {
    this.resetToolState();
  }

  exitToSelect(reason = 'cancelled') {
    this.resetToolState();
    super.exitToSelect(reason);
  }
}