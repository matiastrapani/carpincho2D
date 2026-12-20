/**
 * services/commands/GroupCommands.js - Comandos de agrupación lógica estilo Rhino (groupId)
 */
import { BaseEntity } from '../../entities/BaseEntity.js';
import { generateStableId } from '../persistence/DocumentSchema.js';

function resolvePaper(ent) {
  return BaseEntity.toPaperItem(ent);
}

function refreshSelectionAndView(cadService) {
  const sr = cadService?.selectionRenderer || cadService?.runtime?.selectionRenderer;
  sr?.updateEntitiesStroke?.();
  sr?.renderBezierHandles?.();
  cadService?.paper?.view?.update?.();
}

export class GroupEntitiesCommand {
  constructor(cadService, entities = [], groupId = null) {
    this.service = cadService;
    this.entities = (entities || []).filter((e) => Boolean(resolvePaper(e)));
    this.groupId = groupId || generateStableId('grp');
    this.prevGroupIds = this.entities.map((e) => resolvePaper(e)?.data?.groupId ?? null);
  }

  execute() {
    this.entities.forEach((ent) => {
      const item = resolvePaper(ent);
      if (!item) return;
      item.data = item.data || {};
      item.data.groupId = this.groupId;
    });
    refreshSelectionAndView(this.service);
  }

  undo() {
    this.entities.forEach((ent, idx) => {
      const item = resolvePaper(ent);
      if (!item?.data) return;
      const prev = this.prevGroupIds[idx];
      if (prev) item.data.groupId = prev;
      else delete item.data.groupId;
    });
    refreshSelectionAndView(this.service);
  }

  getDescription() {
    const count = this.entities.length;
    return {
      tag: 'AGRUPAR',
      label: `Grupo creado con ${count} entidades.`,
      historyLabel: `Agrupar (${count} entidades)`,
      skipExecuteLog: true
    };
  }
}

export class UngroupEntitiesCommand {
  constructor(cadService, entities = []) {
    this.service = cadService;
    this.entities = (entities || []).filter((e) => Boolean(resolvePaper(e)));
    this.prevGroupIds = this.entities.map((e) => resolvePaper(e)?.data?.groupId ?? null);
  }

  execute() {
    this.entities.forEach((ent) => {
      const item = resolvePaper(ent);
      if (!item?.data) return;
      delete item.data.groupId;
    });
    refreshSelectionAndView(this.service);
  }

  undo() {
    this.entities.forEach((ent, idx) => {
      const item = resolvePaper(ent);
      if (!item) return;
      const prev = this.prevGroupIds[idx];
      if (prev) {
        item.data = item.data || {};
        item.data.groupId = prev;
      }
    });
    refreshSelectionAndView(this.service);
  }

  getDescription() {
    const count = this.entities.length;
    return {
      tag: 'DESAGRUPAR',
      label: count === 1 ? '1 entidad desagrupada.' : `${count} entidades desagrupadas.`,
      historyLabel: count === 1 ? 'Desagrupar (1 entidad)' : `Desagrupar (${count} entidades)`,
      skipExecuteLog: true
    };
  }
}