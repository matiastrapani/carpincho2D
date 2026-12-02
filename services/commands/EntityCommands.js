/**
 * services/commands/EntityCommands.js - Comandos de creación e importación de entidades
 */

import { BaseEntity } from '../../entities/BaseEntity.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

export class AddEntityCommand {
  constructor(cadService, entity) {
    this.cadService = cadService;
    this.entities = Array.isArray(entity) ? entity.filter(Boolean) : (entity ? [entity] : []);
  }

  getDescription() {
    return { label: this.entity?.name || 'Entidad', skipExecuteLog: true };
  }

  get entity() {
    return this.entities[0];
  }

  _getPaper(utils) {
    return this.cadService._getPaper ? this.cadService._getPaper() : utils?.paper;
  }

  execute() {
    if (this.entities.length === 0) return;

    const utils = this.cadService.utils;
    const layerManager = utils?.layerManager;
    const p = this._getPaper(utils);

    this.entities.forEach((rawEnt) => {
      const paperItem = BaseEntity.unwrap(rawEnt);
      if (!paperItem) return;

      this.cadService.registerEntity(rawEnt);
      this.cadService.restoreEntity(rawEnt);

      if ((p?.Raster && paperItem instanceof p.Raster) || paperItem.className === 'Raster') {
        paperItem.sendToBack();
      }
    });

    layerManager?.syncZOrder();

    if (utils?.selectionRenderEngine) {
      utils.selectionRenderEngine.updateEntitiesStroke();
      utils.selectionRenderEngine.renderBezierHandles();
    }
    p?.view?.update();
  }

  undo() {
    if (this.entities.length === 0) return;

    const utils = this.cadService.utils;
    const p = this._getPaper(utils);

    this.entities.forEach((rawEnt) => {
      this.cadService.removeEntity(rawEnt, { dispose: false });
    });

    if (utils?.selectionRenderEngine) {
      utils.selectionRenderEngine.updateEntitiesStroke();
      utils.selectionRenderEngine.renderBezierHandles();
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
  constructor(service, pointEntity) {
    super(service, pointEntity);
    this.service = service;
    this.pointEntity = pointEntity;
  }
}

export class ImportSVGCommand {
  constructor(service, cadUtils, importedEntities, createdLayers) {
    this.service = service;
    this.utils = cadUtils;
    this.entities = importedEntities || [];
    this.createdLayers = createdLayers || [];
  }

  getDescription() {
    const count = this.entities?.length || 0;
    const label = count === 1 ? 'SVG (1 trazado)' : `SVG (${count} trazados)`;
    return { tag: 'IMPORTAR', label, skipExecuteLog: true };
  }

  _getPaper() {
    return this.service._getPaper ? this.service._getPaper() : this.utils?.paper;
  }

  execute() {
    const layerManager = this.utils?.layerManager;
    const p = this._getPaper();

    if (layerManager && this.createdLayers.length > 0) {
      this.createdLayers.forEach((lData) => {
        if (!layerManager.layers.has(lData.id)) layerManager.createLayer(lData);
      });
    }

    this.entities.forEach((rawEnt) => {
      const paperItem = BaseEntity.unwrap(rawEnt);
      if (!paperItem) return;

      this.service.registerEntity(rawEnt);
      this.service.restoreEntity(rawEnt);
      paperItem.visible = true;
    });

    layerManager?.syncZOrder();
    layerManager?._notify?.();
    this.utils?.layerPanelUI?.refresh?.();

    if (this.utils) {
      this.utils.selectionRenderEngine.updateEntitiesStroke();
      this.utils.selectionRenderEngine.renderBezierHandles();
      p?.view?.update();
    }
  }

  undo() {
    const layerManager = this.utils?.layerManager;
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
    this.utils?.layerPanelUI?.refresh?.();

    if (this.utils?.selectionRenderEngine) {
      this.utils.selectionRenderEngine.updateEntitiesStroke();
      this.utils.selectionRenderEngine.renderBezierHandles();
      p?.view?.update();
    }
  }
}