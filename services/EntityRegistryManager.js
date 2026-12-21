/**
 * EntityRegistryManager.js - Gestión del ciclo de vida, registro y reseteo de entidades CAD.
 */

import { CANVAS_LAYERS } from '../config/cadConstants.js';
import { BaseEntity } from '../entities/BaseEntity.js';

const ENTITY_LENGTH_EPSILON = 0.001;

export class EntityRegistryManager {
  constructor(cadService) {
    if (!cadService) {
      throw new Error('EntityRegistryManager requiere una instancia válida de cadService.');
    }
    this.service = cadService;
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  resolveDomainEntity(entityOrItem) {
    const existing = BaseEntity.fromItem(entityOrItem);
    if (existing) return existing;
    if (!entityOrItem) return null;
    const p = this.service._getPaper?.();
    if (p?.Item && entityOrItem instanceof p.Item) {
      const layerManager = this.service.layerManager || this.service.runtime?.layerManager || null;
      const inferredType = entityOrItem.data?.isImageEntity
        ? 'image'
        : (entityOrItem.data?.isArcEntity
          ? 'arc'
          : (entityOrItem.data?.isEllipticalArcEntity
            ? 'elliptical_arc'
            : (entityOrItem.data?.isPointEntity
              ? 'point'
              : (entityOrItem.data?.isBezier
                ? 'bezier'
                : (entityOrItem.data?.isSpline ? 'spline' : 'path')))));
      return new BaseEntity(entityOrItem, {
        paper: p,
        layerManager,
        layerId: entityOrItem.data?.layerId,
        type: inferredType
      });
    }
    return null;
  }

  isEntityRegistered(domainEntity, paperItem) {
    return this.service.entities.some(
      (entry) => entry === domainEntity || this._resolvePaperItem(entry) === paperItem
    );
  }

  _applyActiveGroupIfMissing(domainEntity, paperItem) {
    const activeGroupId = this.service.activeGroupId;
    if (!activeGroupId) return;

    const existingGroupId = paperItem?.data?.groupId || domainEntity?.data?.groupId;
    if (existingGroupId) return;

    const activeGroupName = this.service.selectionManager?.getGroupName?.(activeGroupId) || null;
    if (domainEntity?.data && typeof domainEntity.data === 'object') {
      domainEntity.data.groupId = activeGroupId;
      if (activeGroupName) domainEntity.data.groupName = activeGroupName;
    }
    if (paperItem) {
      if (!paperItem.data) paperItem.data = {};
      paperItem.data.groupId = activeGroupId;
      if (activeGroupName) paperItem.data.groupName = activeGroupName;
    }
  }

  registerEntity(entity) {
    if (!entity) return false;

    const paperItem = this._resolvePaperItem(entity);
    const p = this.service._getPaper();
    const isPoint = entity.type === 'point' || Boolean(paperItem?.data?.isPointEntity);

    if (paperItem instanceof p.Path && !isPoint && paperItem.length < ENTITY_LENGTH_EPSILON) {
      paperItem.remove();
      return false;
    }

    const domainEntity = this.resolveDomainEntity(entity);
    if (!domainEntity) return false;

    this._applyActiveGroupIfMissing(domainEntity, paperItem);

    const layerManager = this.service.layerManager || this.service.runtime?.layerManager || null;
    if (layerManager && !paperItem?.data?.layerId) {
      const activeLayer = layerManager.getActiveLayer?.();
      if (activeLayer?.id !== undefined) {
        layerManager.assignEntityToLayer(domainEntity, activeLayer.id);
      }
    }

    if (isPoint) {
      const pointsLayer = this.service.runtime?.pointsLayer || p.project?.layers?.[CANVAS_LAYERS.POINTS];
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
    const paperItem = this._resolvePaperItem(entity);
    const domainEntity = this.resolveDomainEntity(entity);

    this.service.selectionManager.purgeEntitiesSelection([domainEntity || paperItem]);

    if (domainEntity && dispose && typeof domainEntity.dispose === 'function') {
      domainEntity.dispose();
    } else if (domainEntity && typeof domainEntity.removeFromCanvas === 'function') {
      domainEntity.removeFromCanvas();
    } else if (typeof paperItem?.remove === 'function') {
      paperItem.remove();
    }

    const idx = this.service.entities.findIndex(
      (entry) => entry === domainEntity || this._resolvePaperItem(entry) === paperItem
    );
    if (idx !== -1) {
      this.service.entities.splice(idx, 1);
    }
    return true;
  }

  restoreEntity(entity, layerId = null) {
    if (!entity) return false;
    const paperItem = this._resolvePaperItem(entity);
    const domainEntity = this.resolveDomainEntity(entity);
    if (!domainEntity) return false;

    this._applyActiveGroupIfMissing(domainEntity, paperItem);

    const layerManager = this.service.layerManager || this.service.runtime?.layerManager || null;
    const effectiveLayerId = layerId
      || paperItem?.data?.layerId
      || layerManager?.activeLayerId
      || layerManager?.getActiveLayer?.()?.id
      || null;
    if (effectiveLayerId && layerManager) {
      const target = domainEntity || paperItem;
      if (typeof layerManager.assignEntityToLayer === 'function') {
        layerManager.assignEntityToLayer(target, effectiveLayerId);
      }
    } else {
      const fallbackLayer = this.service.runtime?.drawLayer || this.service._getPaper().project?.layers?.[CANVAS_LAYERS.DRAW];
      domainEntity.restoreToLayer(layerManager, fallbackLayer);
    }

    if (!this.isEntityRegistered(domainEntity, paperItem)) {
      this.service.entities.push(domainEntity);
    }
    return true;
  }

  resetDocument() {
    const service = this.service;
    const runtime = service.runtime;
    const activeTool = runtime?.toolManager?.activeTool;
    if (activeTool && typeof activeTool.cancel === 'function') {
      activeTool.cancel();
    }

    if (service.activeGroupId && typeof service.exitGroupEditMode === 'function') {
      service.exitGroupEditMode({ selectGroup: false });
    }

    service.selectionManager.deselectAllEditingEntities();
    service.hoveredEntity = null;
    service.trimCuttingBoundaries = [];
    service.isTrimCuttingPhase = false;
    service._suppressedExitSnapPoint = null;

    service.entities.forEach((ent) => {
      const domain = this.resolveDomainEntity(ent);
      if (domain && typeof domain.dispose === 'function') {
        domain.dispose();
      } else {
        this._resolvePaperItem(ent)?.remove?.();
      }
    });
    service.entities = [];

    if (runtime?.activePath) {
      runtime.activePath.remove();
      runtime.activePath = null;
    }

    service.history.clear();

    const layerManager = service.layerManager || runtime?.layerManager;
    if (layerManager && typeof layerManager.resetLayers === 'function') {
      layerManager.resetLayers();
    }

    const propertyManager = service.propertyManager || runtime?.propertyManager;
    if (propertyManager && typeof propertyManager.resetDefaultSettings === 'function') {
      propertyManager.resetDefaultSettings();
    }

    if (runtime) {
      runtime.selectedHandle = null;
      runtime.hoveredHandle = null;
      runtime.hoveredCurve = null;
      runtime.hud?.clear?.();
      if (typeof runtime.setTool === 'function') {
        runtime.setTool('select');
      }
      runtime.viewportManager?.zoomReset?.(false);
    }

    const renderEngine = service.selectionRenderer || runtime?.selectionRenderer;
    renderEngine?.updateEntitiesStroke?.();
    renderEngine?.renderBezierHandles?.();

    const paperInst = service._getPaper();
    if (paperInst?.view) {
      paperInst.view.update();
    }

    if (runtime?.consoleManager) {
      runtime.consoleManager.clear();
      runtime.consoleManager.showWelcomeMessage();
    }

    service._notifyHistoryChange();
  }
}
