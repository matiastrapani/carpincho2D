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

function generateNextGroupName(cadService) {
  const used = new Set();
  const entities = cadService?.entities || [];
  for (let i = 0; i < entities.length; i++) {
    const item = resolvePaper(entities[i]);
    const name = item?.data?.groupName || entities[i]?.data?.groupName;
    if (typeof name === 'string') {
      const match = name.match(/^Grupo\s+(\d+)$/i);
      if (match) used.add(Number(match[1]));
    }
  }
  let index = 1;
  while (used.has(index)) index += 1;
  return `Grupo ${index}`;
}

export class GroupEntitiesCommand {
  constructor(cadService, entities = [], groupId = null, groupName = null) {
    this.service = cadService;
    this.entities = (entities || []).filter((e) => Boolean(resolvePaper(e)));
    this.groupId = groupId || generateStableId('grp');
    this.groupName = groupName || generateNextGroupName(cadService);
    this.prevGroupIds = this.entities.map((e) => resolvePaper(e)?.data?.groupId ?? null);
    this.prevGroupNames = this.entities.map((e) => resolvePaper(e)?.data?.groupName ?? null);
  }

  execute() {
    this.entities.forEach((ent) => {
      const item = resolvePaper(ent);
      if (!item) return;
      item.data = item.data || {};
      item.data.groupId = this.groupId;
      item.data.groupName = this.groupName;
    });
    refreshSelectionAndView(this.service);
  }

  undo() {
    this.entities.forEach((ent, idx) => {
      const item = resolvePaper(ent);
      if (!item?.data) return;
      const prev = this.prevGroupIds[idx];
      const prevName = this.prevGroupNames[idx];
      if (prev) item.data.groupId = prev;
      else delete item.data.groupId;
      if (prevName) item.data.groupName = prevName;
      else delete item.data.groupName;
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
    this.prevGroupNames = this.entities.map((e) => resolvePaper(e)?.data?.groupName ?? null);
  }

  execute() {
    this.entities.forEach((ent) => {
      const item = resolvePaper(ent);
      if (!item?.data) return;
      delete item.data.groupId;
      delete item.data.groupName;
    });
    refreshSelectionAndView(this.service);
  }

  undo() {
    this.entities.forEach((ent, idx) => {
      const item = resolvePaper(ent);
      if (!item) return;
      const prev = this.prevGroupIds[idx];
      const prevName = this.prevGroupNames[idx];
      if (prev) {
        item.data = item.data || {};
        item.data.groupId = prev;
        if (prevName) item.data.groupName = prevName;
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

export class RenameGroupCommand {
  constructor(cadService, groupId, newName) {
    this.service = cadService;
    this.groupId = groupId;
    this.newName = String(newName ?? '').trim();
    this.entities = (cadService?.entities || []).filter((ent) => {
      const item = resolvePaper(ent);
      return (item?.data?.groupId || ent?.data?.groupId || null) === groupId;
    });
    this.prevNames = this.entities.map((ent) => {
      const item = resolvePaper(ent);
      return item?.data?.groupName ?? ent?.data?.groupName ?? null;
    });
    this.oldName = this.prevNames.find((n) => Boolean(n)) || 'Grupo';
  }

  execute() {
    if (!this.groupId || !this.newName) return;
    this.entities.forEach((ent) => {
      const item = resolvePaper(ent);
      if (ent?.data && typeof ent.data === 'object') ent.data.groupName = this.newName;
      if (item) {
        item.data = item.data || {};
        item.data.groupName = this.newName;
      }
    });
    this.service?.selectionManager?._notify?.();
    refreshSelectionAndView(this.service);
  }

  undo() {
    this.entities.forEach((ent, idx) => {
      const item = resolvePaper(ent);
      const prev = this.prevNames[idx];
      if (ent?.data && typeof ent.data === 'object') {
        if (prev) ent.data.groupName = prev;
        else delete ent.data.groupName;
      }
      if (item?.data) {
        if (prev) item.data.groupName = prev;
        else delete item.data.groupName;
      }
    });
    this.service?.selectionManager?._notify?.();
    refreshSelectionAndView(this.service);
  }

  getDescription() {
    return {
      tag: 'GRUPO',
      label: `Renombrar ${this.oldName} → ${this.newName}`,
      historyLabel: `Renombrar grupo (${this.newName})`
    };
  }
}