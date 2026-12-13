/**
 * services/commands/EntityCommands.js - Comandos de creación e importación de entidades
 */

import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

export class AddEntityCommand {
  constructor(cadService, entity) {
    this.service = cadService;
    this.entities = Array.isArray(entity) ? entity.filter(Boolean) : (entity ? [entity] : []);
  }

  getDescription() {
    return { label: this.entity?.name || 'Entidad', skipExecuteLog: true };
  }

  get entity() {
    return this.entities[0];
  }

  _getPaper(runtime) {
    return this.service._getPaper ? this.service._getPaper() : runtime?.paper;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  execute() {
    if (this.entities.length === 0) return;

    const runtime = this.service.runtime;
    const layerManager = runtime?.layerManager;
    const p = this._getPaper(runtime);

    this.entities.forEach((rawEnt) => {
      const paperItem = this._resolvePaperItem(rawEnt);
      if (!paperItem) return;

      this.service.registerEntity(rawEnt);
      this.service.restoreEntity(rawEnt);

      if ((p?.Raster && paperItem instanceof p.Raster) || paperItem.className === 'Raster') {
        paperItem.sendToBack();
      }
    });

    layerManager?.syncZOrder();

    if (runtime?.selectionRenderer) {
      runtime.selectionRenderer.updateEntitiesStroke();
      runtime.selectionRenderer.renderBezierHandles();
    }
    p?.view?.update();
  }

  undo() {
    if (this.entities.length === 0) return;

    const runtime = this.service.runtime;
    const p = this._getPaper(runtime);

    this.entities.forEach((rawEnt) => {
      this.service.removeEntity(rawEnt, { dispose: false });
    });

    if (runtime?.selectionRenderer) {
      runtime.selectionRenderer.updateEntitiesStroke();
      runtime.selectionRenderer.renderBezierHandles();
    }
    p?.view?.update();
  }
}

export class AddLineCommand extends AddEntityCommand {
  constructor(cadService, lineEntity) {
    super(cadService, lineEntity);
    this.lineEntity = lineEntity;
  }
}

export class AddPointCommand extends AddEntityCommand {
  constructor(cadService, pointEntity) {
    super(cadService, pointEntity);
    this.service = cadService;
    this.pointEntity = pointEntity;
  }
}

export class AddRectangleCommand extends AddEntityCommand {
  constructor(cadService, rectangleEntity) {
    super(cadService, rectangleEntity);
    this.rectangleEntity = rectangleEntity;
  }
}

export class AddEllipseCommand extends AddEntityCommand {
  constructor(cadService, ellipseEntity) {
    super(cadService, ellipseEntity);
    this.ellipseEntity = ellipseEntity;
  }
}

export class ReplaceEntityCommand {
  constructor(cadService, oldEntity, newEntity, options = {}) {
    this.service = cadService;
    this.oldEntity = oldEntity;
    this.newEntity = newEntity;
    this.preserveEditing = options.preserveEditing !== false;
    this.preserveSelection = options.preserveSelection !== false;
  }

  getDescription() {
    return {
      label: `${this.oldEntity?.name || 'Entidad'} → ${this.newEntity?.name || 'Entidad'}`,
      skipExecuteLog: true
    };
  }

  _swap(fromEnt, toEnt) {
    if (!fromEnt || !toEnt) return;
    const runtime = this.service.runtime;
    const p = this.service._getPaper ? this.service._getPaper() : runtime?.paper;
    const fromPaper = fromEnt.paperItem || fromEnt;
    const toPaper = toEnt.paperItem || toEnt;
    const layerId = fromPaper?.data?.layerId || DEFAULT_LAYER_ID;

    const wasEditing = (this.service.editingEntities || []).some(
      (e) => (e?.paperItem || e) === fromPaper
    );
    const wasSelected = (this.service.selectedEntities || []).some(
      (e) => (e?.paperItem || e) === fromPaper
    );

    this.service.removeEntity(fromEnt, { dispose: false });
    if (toPaper?.data) {
      toPaper.data.layerId = layerId;
    }
    this.service.registerEntity(toEnt);
    this.service.restoreEntity(toEnt, layerId);

    if (this.preserveSelection && wasSelected) {
      this.service.selectEntity(toEnt, true);
    }
    if (this.preserveEditing && wasEditing) {
      const editingList = this.service.editingEntities || [];
      if (!editingList.some((e) => (e?.paperItem || e) === toPaper)) {
        this.service.editingEntities = [...editingList, toEnt];
      }
    }

    runtime?.layerManager?.syncZOrder?.();
    if (runtime?.selectionRenderer) {
      runtime.selectionRenderer.updateEntitiesStroke();
      runtime.selectionRenderer.renderBezierHandles();
    }
    p?.view?.update();
  }

  execute() {
    this._swap(this.oldEntity, this.newEntity);
  }

  undo() {
    this._swap(this.newEntity, this.oldEntity);
  }
}

export class ImportSVGCommand {
  constructor(cadService, cadRuntime, importedEntities, createdLayers) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.entities = importedEntities || [];
    this.createdLayers = createdLayers || [];
  }

  getDescription() {
    const count = this.entities?.length || 0;
    const label = count === 1 ? 'SVG (1 trazado)' : `SVG (${count} trazados)`;
    return { tag: 'IMPORTAR', label, skipExecuteLog: true };
  }

  _getPaper() {
    return this.service._getPaper ? this.service._getPaper() : this.runtime?.paper;
  }

  execute() {
    const layerManager = this.runtime?.layerManager;
    const p = this._getPaper();

    if (layerManager && this.createdLayers.length > 0) {
      this.createdLayers.forEach((lData) => {
        if (!layerManager.layers.has(lData.id)) layerManager.createLayer(lData);
      });
    }

    this.entities.forEach((rawEnt) => {
      const paperItem = rawEnt?.paperItem || rawEnt;
      if (!paperItem) return;

      this.service.registerEntity(rawEnt);
      this.service.restoreEntity(rawEnt);
      paperItem.visible = true;
    });

    layerManager?.syncZOrder();
    layerManager?._notify?.();
    this.runtime?.layerPanelUI?.refresh?.();

    if (this.runtime) {
      this.runtime.selectionRenderer.updateEntitiesStroke();
      this.runtime.selectionRenderer.renderBezierHandles();
      p?.view?.update();
    }
  }

  undo() {
    const layerManager = this.runtime?.layerManager;
    const p = this._getPaper();

    this.entities.forEach((rawEnt) => {
      this.service.removeEntity(rawEnt, { dispose: false });
    });

    if (layerManager && this.createdLayers.length > 0) {
      this.createdLayers.forEach((lData) => {
        const layerId = String(lData.id);
        const layer = layerManager.layers.get(layerId);
        if (layer) {
          if (layer.paperGroup) layer.paperGroup.remove();
          layerManager.layers.delete(layerId);
        }
      });
      if (!layerManager.layers.has(layerManager.activeLayerId)) {
        layerManager.setActiveLayer(layerManager.layers.keys().next().value || DEFAULT_LAYER_ID);
      }
    }

    layerManager?.syncZOrder();
    layerManager?._notify?.();
    this.runtime?.layerPanelUI?.refresh?.();

    if (this.runtime?.selectionRenderer) {
      this.runtime.selectionRenderer.updateEntitiesStroke();
      this.runtime.selectionRenderer.renderBezierHandles();
      p?.view?.update();
    }
  }
}