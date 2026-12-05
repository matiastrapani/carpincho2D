/**
 * tools/utility/VisibilityLockTool.js - Selección interactiva interna (clic / box + Enter)
 * para ocultar o bloquear entidades cuando los botones del header se pulsan sin selección previa.
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { EntityVisibilityLockCommand } from '../../services/commands/cadCommands.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';

const MODE_CONFIG = {
  hide: {
    displayName: 'Ocultar',
    selectPrompt: 'Seleccione objetos a ocultar y presione Enter o clic derecho',
    selectedPrompt: (count) => `Objetos seleccionados: ${count}. Presione Enter o clic derecho para ocultar`,
    doneLog: (count) => (count === 1 ? '1 entidad oculta.' : `${count} entidades ocultas.`),
    emptyLog: 'Seleccione al menos una entidad visible para ocultar.'
  },
  lock: {
    displayName: 'Bloquear',
    selectPrompt: 'Seleccione objetos a bloquear y presione Enter o clic derecho',
    selectedPrompt: (count) => `Objetos seleccionados: ${count}. Presione Enter o clic derecho para bloquear`,
    doneLog: (count) => (count === 1 ? '1 entidad bloqueada.' : `${count} entidades bloqueadas.`),
    emptyLog: 'Seleccione al menos una entidad desbloqueada para bloquear.'
  }
};

export class VisibilityLockTool extends BaseTool {
  constructor(cadService, cadRuntime, mode = 'hide') {
    super(cadService, cadRuntime);
    this.mode = mode === 'lock' ? 'lock' : 'hide';
    this.cfg = MODE_CONFIG[this.mode];
    this.commandName = this.cfg.displayName;
    this.promptText = `${this.cfg.selectPrompt}:`;

    this.preservesSelection = 'all';
    this.clearsHudOnActivate = true;
    this.cursorMode = 'pick';

    this.selectionPhase = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: this.cfg.displayName,
      entitiesOnly: true,
      entityFilter: (ent) => this._isEntityTargetable(ent),
      setPrompt: () => this._announceStep(),
      onRefresh: () => this._refreshView()
    });
  }

  _isEntityTargetable(entity) {
    const item = BaseEntity.unwrap(entity);
    if (!item || !item.parent) return false;

    if (this.mode === 'hide') {
      if (item.data?.isHidden || item.visible === false) return false;
    } else if (item.data?.isLocked) {
      return false;
    }

    const layerId = String(item.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) {
      return false;
    }

    if (typeof this.runtime.layerManager?.isEntityInteractive === 'function') {
      return this.runtime.layerManager.isEntityInteractive(item);
    }

    return true;
  }

  _getValidTargets() {
    return (this.service.selectedEntities || []).filter((ent) => this._isEntityTargetable(ent));
  }

  _refreshView() {
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.paper?.view?.update?.();
  }

  _announceStep() {
    const count = this._getValidTargets().length;
    const msg = count > 0 ? this.cfg.selectedPrompt(count) : this.cfg.selectPrompt;
    this.setStep(msg);
  }

  _executeAction(targets) {
    if (!targets.length) return false;
    const cmd = new EntityVisibilityLockCommand(this.service, targets, this.mode, this.runtime);
    this.service.executeCommand(cmd);
    this.logTagged(this.cfg.doneLog(targets.length));
    return true;
  }

  onActivate() {
    this.selectionPhase.reset();

    const invalidSelected = (this.service.selectedEntities || []).filter((ent) => !this._isEntityTargetable(ent));
    invalidSelected.forEach((ent) => this.service.deselectEntity(ent));

    const preSelected = this._getValidTargets();
    if (preSelected.length > 0) {
      this._executeAction(preSelected);
      this.runtime?.headerToolbar?.setActiveSelectionMode?.(null);
      this.completeTool();
      return;
    }

    this.runtime?.headerToolbar?.setActiveSelectionMode?.(this.mode);
    this.refreshCursorMode();
    this._announceStep();
  }

  confirmSelection() {
    const targets = this._getValidTargets();
    if (targets.length === 0) {
      this.logTagged(this.cfg.emptyLog);
      this._announceStep();
      return false;
    }

    this._executeAction(targets);
    this.runtime?.headerToolbar?.setActiveSelectionMode?.(null);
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
    this.runtime?.headerToolbar?.setActiveSelectionMode?.(null);
    this.runtime.hud?.clear?.();
  }

  cleanup() {
    this.selectionPhase.cleanup();
    this.cancel();
    this.runtime?.headerToolbar?.setActiveSelectionMode?.(null);
    super.cleanup();
  }
}

