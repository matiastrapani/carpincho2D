/**
 * EntityRegistryManager.js - Gestión del ciclo de vida, registro y reseteo de entidades CAD.
 */

import { BaseEntity } from '../entities/BaseEntity.js';
import { CANVAS_LAYERS } from '../config/cadConstants.js';

const ENTITY_LENGTH_EPSILON = 0.001;

export class EntityRegistryManager {
  constructor(cadService) {
    if (!cadService) {
      throw new Error('EntityRegistryManager requiere una instancia válida de cadService.');
    }
    this.service = cadService;
  }

  resolveDomainEntity(entityOrItem) {
    if (!entityOrItem) return null;
    const existing = BaseEntity.from(entityOrItem);
    if (existing) return existing;
    return this.service.entityFactory?.wrapPaperItem?.(entityOrItem) || null;
  }

  isEntityRegistered(domainEntity, paperItem) {
    return this.service.entities.some(
      (entry) => entry === domainEntity || BaseEntity.unwrap(entry) === paperItem
    );
  }

  registerEntity(entity) {
    if (!entity) return false;

    const paperItem = BaseEntity.unwrap(entity);
    const p = this.service._getPaper();
    const isPoint = entity.type === 'point' || Boolean(paperItem?.data?.isPointEntity);

    if (paperItem instanceof p.Path && !isPoint && paperItem.length < ENTITY_LENGTH_EPSILON) {
      paperItem.remove();
      return false;
    }

    const domainEntity = this.resolveDomainEntity(entity);
    if (!domainEntity) return false;

    const layerManager = this.service.layerManager || this.service.utils?.layerManager || null;
    if (layerManager && !paperItem?.data?.layerId) {
      const activeLayer = layerManager.getActiveLayer?.();
      if (activeLayer?.id !== undefined) {
        layerManager.assignEntityToLayer(domainEntity, activeLayer.id);
      }
    }

    if (isPoint) {
      const pointsLayer = this.service.utils?.pointsLayer || p.project?.layers?.[CANVAS_LAYERS.POINTS];
      if (pointsLayer && paperItem.parent !== pointsLayer) {
        pointsLayer.addChild(paperItem);
      }
    }

    if (!this.isEntityRegistered(domainEntity, paperItem)) {
      this.service.entities.push(domainEntity);
    }
    return true;
  }

  removeEntity(entity, { dispose = true } = {}) {
    if (!entity) return false;
    const paperItem = BaseEntity.unwrap(entity);
    const domainEntity = this.resolveDomainEntity(entity);

    this.service.selectionManager.purgeEntitiesSelection([domainEntity || paperItem]);

    if (domainEntity) {
      if (dispose) {
        domainEntity.dispose();
      } else {
        domainEntity.removeFromCanvas();
      }
    } else if (typeof paperItem?.remove === 'function') {
      paperItem.remove();
    }

    const idx = this.service.entities.findIndex(
      (entry) => entry === domainEntity || BaseEntity.unwrap(entry) === paperItem
    );
    if (idx !== -1) {
      this.service.entities.splice(idx, 1);
    }
    return true;
  }

  restoreEntity(entity, layerId = null) {
    if (!entity) return false;
    const paperItem = BaseEntity.unwrap(entity);
    const domainEntity = this.resolveDomainEntity(entity);
    if (!domainEntity) return false;

    const layerManager = this.service.layerManager || this.service.utils?.layerManager || null;
    const effectiveLayerId = layerId || layerManager?.activeLayerId || layerManager?.getActiveLayer?.()?.id || null;
    if (effectiveLayerId && layerManager) {
      domainEntity.setLayer(effectiveLayerId);
    } else {
      const fallbackLayer = this.service.utils?.drawLayer || this.service._getPaper().project?.layers?.[CANVAS_LAYERS.DRAW];
      domainEntity.restoreToLayer(layerManager, fallbackLayer);
    }

    if (!this.isEntityRegistered(domainEntity, paperItem)) {
      this.service.entities.push(domainEntity);
    }
    return true;
  }

  resetDocument() {
    const service = this.service;
    const utils = service.utils;
    const activeTool = utils?.toolManager?.activeTool;
    if (activeTool && typeof activeTool.cancel === 'function') {
      activeTool.cancel();
    }

    service.selectionManager.deselectAllEditingEntities();
    service.hoveredEntity = null;
    service.trimCuttingBoundaries = [];
    service.isTrimCuttingPhase = false;
    service._suppressedExitSnapPoint = null;

    service.entities.forEach((ent) => {
      const domain = BaseEntity.from(ent);
      if (domain) {
        domain.dispose();
      } else {
        BaseEntity.unwrap(ent)?.remove?.();
      }
    });
    service.entities = [];

    if (utils?.activePath) {
      utils.activePath.remove();
      utils.activePath = null;
    }

    service.history.clear();

    const layerManager = service.layerManager || utils?.layerManager;
    if (layerManager && typeof layerManager.resetLayers === 'function') {
      layerManager.resetLayers();
    }

    const propertyManager = service.propertyManager || utils?.propertyManager;
    if (propertyManager && typeof propertyManager.resetDefaultSettings === 'function') {
      propertyManager.resetDefaultSettings();
    }

    if (utils) {
      utils.selectedHandle = null;
      utils.hoveredHandle = null;
      utils.hoveredCurve = null;
      utils.hud?.clear?.();
      if (typeof utils.setTool === 'function') {
        utils.setTool('select');
      }
      utils.viewportManager?.zoomReset?.(false);
    }

    const renderEngine = service.selectionRenderEngine || utils?.selectionRenderEngine;
    renderEngine?.updateEntitiesStroke?.();
    renderEngine?.renderBezierHandles?.();

    const paperInst = service._getPaper();
    if (paperInst?.view) {
      paperInst.view.update();
    }

    if (utils?.consoleManager) {
      utils.consoleManager.clear();
      utils.consoleManager.showWelcomeMessage();
    }

    service._notifyHistoryChange();
  }
}
