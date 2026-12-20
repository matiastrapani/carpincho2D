/**
 * tools/modify/JoinTool.js - Herramienta Unir (Join) para encadenar curvas y tramos abiertos
 * en PolylineEntity o PolyCurveEntity.
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { PolyCurveJoinEngine } from '../../services/engines/curves/PolyCurveJoinEngine.js';
import { JoinEntitiesCommand } from '../../services/commands/cadCommands.js';
import { MODIFY_CATALOG } from '../../config/catalog/modifyCatalog.js';

export class JoinTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.cfg = MODIFY_CATALOG.join;
    this.commandName = this.cfg.displayName;
    this.promptText = `${this.cfg.prompts.select}:`;

    this.preservesSelection = 'all';
    this.clearsHudOnActivate = true;
    this.cursorMode = 'pick';

    this.selectionPhase = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: this.cfg.displayName,
      entitiesOnly: true,
      entityFilter: (ent) => PolyCurveJoinEngine.canEntityJoin(ent),
      setPrompt: () => this._announceStep(),
      onRefresh: () => this._refreshView()
    });
  }

  _getValidTargets() {
    return (this.service.selectedEntities || []).filter((ent) => PolyCurveJoinEngine.canEntityJoin(ent));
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

  _executeJoin(targets) {
    if (targets.length < 2) {
      this.logTagged(this.cfg.logs.needAtLeastTwo);
      return false;
    }

    const { groups, unjoinedCount } = PolyCurveJoinEngine.buildJoinedGroups(targets, {
      paper: this.paper,
      layerManager: this.runtime?.layerManager || this.service?.layerManager || null,
      nameGenerator: (baseLabel) => this.runtime?.generateNextEntityName
        ? this.runtime.generateNextEntityName(baseLabel)
        : baseLabel
    });

    if (groups.length === 0) {
      this.logTagged(this.cfg.logs.noConnectedEndpoints);
      return false;
    }

    const cmd = new JoinEntitiesCommand(this.service, groups);
    this.service.executeCommand(cmd);
    this.runtime?.cadUI?.updateUndoRedoUI?.();

    const joinedSet = new Set();
    for (const group of groups) {
      for (const srcEnt of group.sourceEntities) {
        joinedSet.add(srcEnt);
        this.service.deselectEntity?.(srcEnt);
      }
    }
    const unjoinedEntities = targets.filter((ent) => !joinedSet.has(ent));

    const totalJoined = groups.reduce((acc, g) => acc + g.sourceEntities.length, 0);
    const closedCount = groups.filter((g) => Boolean(g.resultEntity?.closed)).length;
    const openCount = groups.length - closedCount;
    this.logTagged(this.cfg.logs.joined({
      sourceCount: totalJoined,
      resultCount: groups.length,
      openCount,
      closedCount,
      unjoinedCount
    }));
    return { ok: true, unjoinedEntities };
  }

  _restoreUnjoinedSelection(unjoinedEntities) {
    if (!Array.isArray(unjoinedEntities) || unjoinedEntities.length === 0) return;
    for (const ent of unjoinedEntities) {
      this.service.selectEntity?.(ent);
    }
    this._refreshView();
  }

  onActivate() {
    this.selectionPhase.reset();

    const invalidSelected = (this.service.selectedEntities || []).filter(
      (ent) => !PolyCurveJoinEngine.canEntityJoin(ent)
    );
    invalidSelected.forEach((ent) => this.service.deselectEntity(ent));

    const preSelected = this._getValidTargets();
    if (preSelected.length >= 2) {
      const res = this._executeJoin(preSelected);
      this.completeTool();
      if (res && res.unjoinedEntities?.length > 0) {
        this._restoreUnjoinedSelection(res.unjoinedEntities);
      }
      return;
    }

    this.refreshCursorMode();
    this._announceStep();
  }

  confirmSelection() {
    const targets = this._getValidTargets();
    if (targets.length < 2) {
      this.logTagged(this.cfg.logs.needAtLeastTwo);
      this._announceStep();
      return false;
    }

    const res = this._executeJoin(targets);
    if (!res) {
      this._announceStep();
      return false;
    }

    this.completeTool();
    if (res.unjoinedEntities?.length > 0) {
      this._restoreUnjoinedSelection(res.unjoinedEntities);
    }
    return true;
  }

  onConfirmDefault() {
    if (this._getValidTargets().length >= 2) {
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

    if (this._getValidTargets().length >= 2) {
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