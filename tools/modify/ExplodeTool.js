/**
 * tools/modify/ExplodeTool.js - Herramienta Explotar (clic izq.) y Convertir a Bézier (clic der.)
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { PolyCurveExplodeEngine } from '../../services/engines/curves/PolyCurveExplodeEngine.js';
import { ExplodeEntitiesCommand } from '../../services/commands/cadCommands.js';
import { MODIFY_CATALOG } from '../../config/catalog/modifyCatalog.js';

export class ExplodeTool extends BaseTool {
  constructor(cadService, cadRuntime, mode = 'explode') {
    super(cadService, cadRuntime);
    this.mode = mode === 'convert' ? 'convert' : 'explode';
    this.cfg = this.mode === 'convert' ? MODIFY_CATALOG.convert_bezier : MODIFY_CATALOG.explode;
    this.commandName = this.cfg.displayName;
    this.promptText = `${this.cfg.prompts.select}:`;

    this.preservesSelection = 'all';
    this.clearsHudOnActivate = true;
    this.cursorMode = 'pick';

    this.selectionPhase = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: this.cfg.displayName,
      entitiesOnly: true,
      entityFilter: (ent) => this._isTargetable(ent),
      setPrompt: () => this._announceStep(),
      onRefresh: () => this._refreshView()
    });
  }

  _isTargetable(ent) {
    return this.mode === 'convert'
      ? PolyCurveExplodeEngine.canEntityConvert(ent)
      : PolyCurveExplodeEngine.canEntityExplode(ent);
  }

  _getValidTargets() {
    return (this.service.selectedEntities || []).filter((ent) => this._isTargetable(ent));
  }

  _refreshView() {
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.paper?.view?.update?.();
  }

  _announceStep() {
    const count = this._getValidTargets().length;
    const msg = count > 0
      ? this.cfg.prompts.selectedCount(count)
      : this.cfg.prompts.select;
    this.setStep(msg);
  }

  _executeAction(targets) {
    if (targets.length === 0) {
      this.logTagged(this.cfg.logs.needSelection);
      return false;
    }

    const { groups } = PolyCurveExplodeEngine.buildExplodedGroups(targets, {
      paper: this.paper,
      layerManager: this.runtime?.layerManager || this.service?.layerManager || null,
      mode: this.mode,
      nameGenerator: (baseLabel) => this.runtime?.generateNextEntityName
        ? this.runtime.generateNextEntityName(baseLabel)
        : baseLabel
    });

    if (groups.length === 0) {
      this.logTagged(this.cfg.logs.nothingExploded);
      return false;
    }

    const cmd = new ExplodeEntitiesCommand(this.service, groups, this.mode);
    this.service.executeCommand(cmd);
    this.runtime?.cadUI?.updateUndoRedoUI?.();

    this.service.deselectAllEntities?.();
    this.service.deselectAllSegments?.();
    this.service.deselectAllHandles?.();

    const totalResults = groups.reduce((acc, g) => acc + g.resultEntities.length, 0);
    this.logTagged(this.cfg.logs.done({
      sourceCount: groups.length,
      resultCount: totalResults
    }));
    return true;
  }

  onActivate() {
    this.selectionPhase.reset();

    const invalidSelected = (this.service.selectedEntities || []).filter(
      (ent) => !this._isTargetable(ent)
    );
    invalidSelected.forEach((ent) => this.service.deselectEntity(ent));

    const preSelected = this._getValidTargets();
    if (preSelected.length > 0) {
      this._executeAction(preSelected);
      this.completeTool();
      return;
    }

    this.refreshCursorMode();
    this._announceStep();
  }

  confirmSelection() {
    const targets = this._getValidTargets();
    if (targets.length === 0) {
      this.logTagged(this.cfg.logs.needSelection);
      this._announceStep();
      return false;
    }

    if (!this._executeAction(targets)) {
      this._announceStep();
      return false;
    }

    this.completeTool();
    return true;
  }

  onConfirmDefault() {
    if (this._getValidTargets().length > 0) {
      this.confirmSelection();
      return;
    }
    this.exitToSelect();
  }

  onCommandInput(rawInput) {
    if (!String(rawInput ?? '').trim()) {
      this.onConfirmDefault();
      return true;
    }
    return false;
  }

  onMouseDown(event) {
    if (event?.event && event.event.button !== 0) return;
    this.selectionPhase.onMouseDown(event);
  }

  onMouseDrag(event) {
    this.selectionPhase.onMouseDrag(event);
  }

  onMouseUp(event) {
    this.selectionPhase.onMouseUp(event);
  }

  onMouseMove(event) {
    if (!event?.point) return;
    this.runtime.hud.updateHUD(event.point);
    this.selectionPhase.onMouseMove(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.selectionPhase.isMenuOpen()) {
      this.selectionPhase.closeMenu();
      return true;
    }

    if (this._getValidTargets().length > 0) {
      this.confirmSelection();
      return true;
    }

    this.exitToSelect();
    return true;
  }

  onKeyDown(event) {
    const key = event.key || event.code;

    if (key === 'Escape' && this.selectionPhase.isMenuOpen()) {
      this.selectionPhase.closeMenu();
      return true;
    }

    const handled = this.selectionPhase.onKeyDown(event, {
      onConfirm: () => this.confirmSelection()
    });
    if (handled) return true;

    return super.onKeyDown(event);
  }

  cancel() {
    this.selectionPhase.reset();
    this.runtime.hud?.clear?.();
  }

  cleanup() {
    this.selectionPhase.cleanup();
    this.cancel();
    super.cleanup();
  }
}