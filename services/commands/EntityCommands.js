/**
 * services/commands/EntityCommands.js - Comandos de creación e importación de entidades
 */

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
    return utils?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  execute() {
    if (this.entities.length === 0) return;

    const utils = this.cadService.utils;
    const layerManager = utils?.layerManager;
    const p = this._getPaper(utils);
    const drawLayer = utils?.drawLayer || p?.project?.activeLayer;
    const existingSet = new Set(this.cadService.entities);

    this.entities.forEach((ent) => {
      if (!existingSet.has(ent)) {
        this.cadService.entities.push(ent);
      }

      if (layerManager) {
        const targetLayerId = String(ent.data?.layerId || layerManager.activeLayerId || '0');
        layerManager.assignEntityToLayer(ent, targetLayerId);
      } else if ((!ent.parent || ent.layer !== drawLayer) && drawLayer) {
        drawLayer.addChild(ent);
      }

      if ((p?.Raster && ent instanceof p.Raster) || ent.className === 'Raster') {
        ent.sendToBack();
        if (utils?.gridGroup) {
          utils.gridGroup.sendToBack();
        }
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
    const setToRemove = new Set(this.entities);

    if (Array.isArray(this.cadService.entities)) {
      this.cadService.entities = this.cadService.entities.filter((ent) => !setToRemove.has(ent));
    }

    this.entities.forEach((ent) => {
      this.cadService.deselectEntity(ent);
      if (ent && typeof ent.remove === 'function') {
        ent.remove();
      }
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
    return this.utils?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  execute() {
    const layerManager = this.utils?.layerManager;
    const p = this._getPaper();

    if (layerManager && this.createdLayers.length > 0) {
      this.createdLayers.forEach((lData) => {
        if (!layerManager.layers.has(lData.id)) layerManager.createLayer(lData);
      });
    }

    this.entities.forEach((ent) => {
      if (!this.service.entities.includes(ent)) this.service.entities.push(ent);
      const layerId = String(ent.data?.layerId || '0');
      const layer = layerManager?.layers?.get(layerId);

      if (layer && layer.paperGroup && ent.parent !== layer.paperGroup) {
        layer.paperGroup.addChild(ent);
      } else if (!ent.parent && this.utils?.drawLayer) {
        this.utils.drawLayer.addChild(ent);
      }
      ent.visible = true;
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

    this.entities.forEach((ent) => {
      if (typeof this.service.deselectEntity === 'function') this.service.deselectEntity(ent);
      ent.remove();
      const idx = this.service.entities.indexOf(ent);
      if (idx !== -1) this.service.entities.splice(idx, 1);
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
        layerManager.setActiveLayer(layerManager.layers.keys().next().value || '0');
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