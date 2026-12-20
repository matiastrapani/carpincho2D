/**
 * tools/utility/GroupTool.js - Selección interactiva (clic / box + Enter)
 * para agrupar o desagrupar entidades cuando se invoca sin preselección suficiente.
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { GroupEntitiesCommand, UngroupEntitiesCommand } from '../../services/commands/cadCommands.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const MODE_CONFIG = {
  group: {
    displayName: 'Agrupar',
    minTargets: 2,
    selectPrompt: 'Seleccione al menos 2 objetos para agrupar y presione Enter o clic derecho',
    selectedPrompt: (count) => `Objetos seleccionados: ${count}. Presione Enter o clic derecho para agrupar`,
    doneLog: (count) => `Grupo creado con ${count} entidades.`,
    emptyLog: 'Seleccione al menos 2 entidades para agrupar.'
  },
  ungroup: {
    displayName: 'Desagrupar',
    minTargets: 1,
    selectPrompt: 'Seleccione objetos agrupados para desagrupar y presione Enter o clic derecho',
    selectedPrompt: (count) => `Objetos seleccionados: ${count}. Presione Enter o clic derecho para desagrupar`,
    doneLog: (count) => (count === 1 ? '1 entidad desagrupada.' : `${count} entidades desagrupadas.`),
    emptyLog: 'No hay entidades agrupadas en la selección.'
  }
};

export class GroupTool extends BaseTool {
  constructor(cadService, cadRuntime, mode = 'group') {
    super(cadService, cadRuntime);
    this.mode = mode === 'ungroup' ? 'ungroup' : 'group';
    const catalogEntry = CAD_CATALOG.commands[this.mode];
    this.cfg = {
      ...MODE_CONFIG[this.mode],
      displayName: catalogEntry?.displayName || MODE_CONFIG[this.mode].displayName,
      doneLog: catalogEntry?.logs?.done || MODE_CONFIG[this.mode].doneLog,
      emptyLog: catalogEntry?.logs?.empty || MODE_CONFIG[this.mode].emptyLog
    };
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
    const item = BaseEntity.toPaperItem(entity);
    if (!item || !item.parent) return false;

    const groupId = item.data?.groupId || entity?.data?.groupId;
    if (this.mode === 'ungroup' && !groupId) {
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
    const msg = count >= this.cfg.minTargets ? this.cfg.selectedPrompt(count) : this.cfg.selectPrompt;
    this.setStep(msg);
  }

  _executeAction(targets) {
    if (targets.length < this.cfg.minTargets) return false;
    const cmd = this.mode === 'group'
      ? new GroupEntitiesCommand(this.service, targets)
      : new UngroupEntitiesCommand(this.service, targets);
    this.service.executeCommand(cmd);
    this.logTagged(this.cfg.doneLog(targets.length));
    return true;
  }

  onActivate() {
    this.selectionPhase.reset();

    const originalSelected = [...(this.service.selectedEntities || [])];
    const preSelected = this._getValidTargets();
    if (preSelected.length >= this.cfg.minTargets) {
      this._executeAction(preSelected);
      if (this.mode === 'ungroup') {
        this.service.selectionManager.selectEntities(originalSelected, false);
      }
      this.completeTool();
      return;
    }

    console.log('[GroupTool]', this.mode, originalSelected.map((e) => {
    const item = BaseEntity.toPaperItem(e);
    return {
      type: e?.type,
      name: e?.name,
      hasParent: Boolean(item?.parent),
      groupId_item: item?.data?.groupId,
      groupId_ent: e?.data?.groupId,
      interactive: this.runtime.layerManager?.isEntityInteractive?.(item)
    };
  }));

    const invalidSelected = originalSelected.filter((ent) => !this._isEntityTargetable(ent));
    if (invalidSelected.length > 0) {
      this.service.selectionManager.deselectEntities(invalidSelected);
    }

    this.refreshCursorMode();
    this._announceStep();
  }

  confirmSelection() {
    const targets = this._getValidTargets();
    if (targets.length < this.cfg.minTargets) {
      this.logTagged(this.cfg.emptyLog);
      this._announceStep();
      return false;
    }

    this._executeAction(targets);
    if (this.mode === 'ungroup') {
      this.service.selectionManager.selectEntities(targets, false);
    }
    this.completeTool();
    return true;
  }

  onConfirmDefault() {
    if (this._getValidTargets().length >= this.cfg.minTargets) {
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

    if (this._getValidTargets().length >= this.cfg.minTargets) {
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
