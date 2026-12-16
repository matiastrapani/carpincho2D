/**
 * services/commands/BatchTransformCommands.js - Comandos compuestos de clonado y transformación espacial por lote
 */

import { BaseEntity } from '../../entities/BaseEntity.js';

function refreshBatchViewport(service) {
  const runtime = service?.runtime;
  const renderEngine = service?.selectionRenderer || runtime?.selectionRenderer;
  if (renderEngine) {
    renderEngine.updateEntitiesStroke();
    renderEngine.renderBezierHandles();
  }
  const paperInst = service?._getPaper ? service._getPaper() : runtime?.paper;
  paperInst?.view?.update?.();
}

export class CopyEntitiesCommand {
  constructor(cadService, entities = [], { tag = 'COPIAR', label = null, skipExecuteLog = false } = {}) {
    this.service = cadService;
    const list = Array.isArray(entities) ? entities.filter(Boolean) : (entities ? [entities] : []);
    this.entities = list.map((e) => BaseEntity.fromItem(e) || e);
    this.tag = tag;
    this.label = label;
    this.skipExecuteLog = Boolean(skipExecuteLog);
  }

  getDescription() {
    const count = this.entities.length;
    const defaultLabel = count === 1
      ? (this.entities[0]?.name || '1 entidad copiada')
      : `${count} entidades copiadas`;
    const finalLabel = this.label || defaultLabel;

    return {
      tag: this.tag,
      label: finalLabel,
      historyLabel: `Copia de ${finalLabel}`,
      skipExecuteLog: this.skipExecuteLog
    };
  }

  execute() {
    if (this.entities.length === 0) return;

    this.entities.forEach((rawEnt) => {
      const paperItem = BaseEntity.toPaperItem(rawEnt);
      if (!paperItem) return;

      this.service.registerEntity(rawEnt);
      this.service.restoreEntity(rawEnt);

      const resolvedName = rawEnt?.name || paperItem.name || paperItem.data?.name;
      if (resolvedName) {
        if (rawEnt !== paperItem) rawEnt.name = resolvedName;
        paperItem.name = resolvedName;
        if (!paperItem.data) paperItem.data = {};
        paperItem.data.name = resolvedName;
      }
    });

    this.service?.runtime?.layerManager?.syncZOrder();
    refreshBatchViewport(this.service);
  }

  undo() {
    if (this.entities.length === 0) return;

    this.entities.forEach((rawEnt) => {
      this.service.removeEntity(rawEnt, { dispose: false });
    });

    refreshBatchViewport(this.service);
  }
}

export class BatchTransformCommand {
  constructor(cadService, entries = [], { tag = 'TRANSFORMAR', label = null, historyLabel = null, skipExecuteLog = false } = {}) {
    this.service = cadService;
    this.entries = Array.isArray(entries) ? entries : [];
    this.tag = tag;
    this.label = label;
    this.historyLabel = historyLabel;
    this.skipExecuteLog = Boolean(skipExecuteLog);
  }

  getDescription() {
    const count = this.entries.length;
    const target = this.label || (count === 1
      ? (this.entries[0]?.entity?.name || '1 entidad')
      : `${count} entidades`);

    return {
      tag: this.tag,
      label: target,
      historyLabel: this.historyLabel || `Transformación ${target}`,
      skipExecuteLog: this.skipExecuteLog
    };
  }

  execute() {
    this.applyStates(true);
  }

  undo() {
    this.applyStates(false);
  }

  applyStates(useFinal) {
    if (this.entries.length === 0) return;

    this.entries.forEach(({ entity, initialState, finalState }) => {
      const state = useFinal ? finalState : initialState;
      if (!entity || !state) return;

      const domain = BaseEntity.fromItem(entity);
      if (domain && typeof domain.applyTransformState === 'function') {
        domain.applyTransformState(state);
        return;
      }

      const paperItem = BaseEntity.toPaperItem(entity);
      const snap = state._snapshotItem;
      if (snap && paperItem) {
        if (Array.isArray(snap.segments) && Array.isArray(paperItem.segments)) {
          paperItem.segments = snap.segments.map((s) => s.clone());
          paperItem.closed = snap.closed;
        }
        if (snap.matrix && paperItem.matrix) {
          paperItem.matrix = snap.matrix.clone();
        } else if (snap.position) {
          paperItem.position = snap.position.clone();
        }
      }

      const controller = paperItem?.data?.controller;
      if (controller && typeof controller.applyTransformState === 'function') {
        controller.applyTransformState(state);
      } else if (!snap && state.matrix && paperItem?.matrix) {
        paperItem.matrix = state.matrix.clone();
      } else if (!snap && paperItem && state.position) {
        paperItem.position = state.position.clone();
      }
    });

    refreshBatchViewport(this.service);
  }
}

export class ReplaceEntitiesTransformCommand {
  constructor(cadService, replacements = [], transformEntries = [], { tag = 'TRANSFORMAR', label = null, historyLabel = null, skipExecuteLog = false } = {}) {
    this.service = cadService;
    this.replacements = Array.isArray(replacements) ? replacements : [];
    this.transformEntries = Array.isArray(transformEntries) ? transformEntries : [];
    this.tag = tag;
    this.label = label;
    this.historyLabel = historyLabel;
    this.skipExecuteLog = Boolean(skipExecuteLog);
    this._batchDelegate = this.transformEntries.length > 0
      ? new BatchTransformCommand(cadService, this.transformEntries, { tag, label, historyLabel, skipExecuteLog: true })
      : null;
  }

  getDescription() {
    const count = this.replacements.length + this.transformEntries.length;
    const target = this.label || (count === 1 ? '1 entidad' : `${count} entidades`);
    return {
      tag: this.tag,
      label: target,
      historyLabel: this.historyLabel || `Transformación ${target}`,
      skipExecuteLog: this.skipExecuteLog
    };
  }

  execute() {
    this._batchDelegate?.execute();
    this.replacements.forEach(({ oldEntity, newEntity, newEntities, layerId, wasSelected }) => {
      const targets = Array.isArray(newEntities) ? newEntities : (newEntity ? [newEntity] : []);
      if (!oldEntity || targets.length === 0) return;
      if (wasSelected) this.service.deselectEntity(oldEntity);
      this.service.removeEntity(oldEntity, { dispose: false });
      targets.forEach((ent) => {
        this.service.registerEntity(ent);
        this.service.restoreEntity(ent, layerId);
        if (wasSelected) this.service.selectEntity(ent, true);
      });
    });
    this.service?.runtime?.layerManager?.syncZOrder();
    refreshBatchViewport(this.service);
  }

  undo() {
    for (let i = this.replacements.length - 1; i >= 0; i -= 1) {
      const { oldEntity, newEntity, newEntities, layerId, wasSelected } = this.replacements[i];
      const targets = Array.isArray(newEntities) ? newEntities : (newEntity ? [newEntity] : []);
      if (!oldEntity || targets.length === 0) continue;
      targets.forEach((ent) => {
        if (wasSelected) this.service.deselectEntity(ent);
        this.service.removeEntity(ent, { dispose: false });
      });
      this.service.registerEntity(oldEntity);
      this.service.restoreEntity(oldEntity, layerId);
      if (wasSelected) this.service.selectEntity(oldEntity, true);
    }
    this._batchDelegate?.undo();
    this.service?.runtime?.layerManager?.syncZOrder();
    refreshBatchViewport(this.service);
  }
}
