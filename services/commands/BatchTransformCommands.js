/**
 * services/commands/BatchTransformCommands.js - Comandos compuestos de clonado y transformación espacial por lote
 */

export class CopyEntitiesCommand {
  constructor(cadService, entities = [], { tag = 'COPIAR', label = null, skipExecuteLog = false } = {}) {
    this.service = cadService;
    const list = Array.isArray(entities) ? entities.filter(Boolean) : (entities ? [entities] : []);
    this.entities = list.map((e) => this._resolveDomainEntity(e) || e);
    this.tag = tag;
    this.label = label;
    this.skipExecuteLog = Boolean(skipExecuteLog);
  }

  _getPaper() {
    return this.service?._getPaper ? this.service._getPaper() : this.service?.runtime?.paper;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  _resolveDomainEntity(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.data?.entity || (entityOrItem.paperItem ? entityOrItem : null);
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

    const runtime = this.service?.runtime;
    const layerManager = runtime?.layerManager;
    const p = this._getPaper();

    this.entities.forEach((rawEnt) => {
      const paperItem = this._resolvePaperItem(rawEnt);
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

    layerManager?.syncZOrder();

    const renderEngine = this.service?.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }
    p?.view?.update();
  }

  undo() {
    if (this.entities.length === 0) return;

    const runtime = this.service?.runtime;
    const p = this._getPaper();

    this.entities.forEach((rawEnt) => {
      this.service.removeEntity(rawEnt, { dispose: false });
    });

    const renderEngine = this.service?.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }
    p?.view?.update();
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

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  _resolveDomainEntity(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.data?.entity || (entityOrItem.paperItem ? entityOrItem : null);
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

      const domain = this._resolveDomainEntity(entity);
      if (domain && typeof domain.applyTransformState === 'function') {
        domain.applyTransformState(state);
        return;
      }

      const paperItem = this._resolvePaperItem(entity);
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

    const runtime = this.service?.runtime;
    const renderEngine = this.service?.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }

    const paperInst = this.service?._getPaper ? this.service._getPaper() : runtime?.paper;
    paperInst?.view?.update?.();
  }
}
