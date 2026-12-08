/**
 * services/commands/StyleCommands.js - Comandos de modificación de estilos y propiedades
 */

import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

export class UpdateEntityPropertyCommand {
  constructor(cadService, entities, oldState, newState, cadRuntime) {
    this.service = cadService;
    this.entities = Array.isArray(entities) ? entities : [entities];
    this.oldState = oldState;
    this.newState = newState;
    this.runtime = cadRuntime || cadService?.runtime || null;
  }

  getDescription() {
    const count = Array.isArray(this.entities) ? this.entities.length : 1;
    return { tag: 'PROPIEDADES', label: `${count} ${count === 1 ? 'entidad actualizada' : 'entidades actualizadas'}` };
  }

  execute() {
    this._applyState(this.newState);
  }

  undo() {
    this._applyState(this.oldState);
  }

  _applyState(state) {
    if (!this.entities || this.entities.length === 0) return;

    const layerManager = this.runtime?.layerManager || this.service?.layerManager || this.service?.runtime?.layerManager;
    let hasLayerChange = false;

    this.entities.forEach((entity, idx) => {
      const visualItem = entity.paperItem || entity;
      if (!entity.data) entity.data = {};
      const entityState = Array.isArray(state) ? state[idx] : state;
      if (!entityState) return;

      Object.keys(entityState).forEach((key) => {
        if (entityState[key] === undefined) {
          delete entity.data[key];
        } else {
          entity.data[key] = entityState[key];
        }
      });

      if (entityState.layerId !== undefined && layerManager) {
        hasLayerChange = true;
        if (typeof layerManager.ensureLayerGroups === 'function') {
          layerManager.ensureLayerGroups();
        }
        layerManager.assignEntityToLayer(entity, entityState.layerId);
      }

      if (entityState.name !== undefined) {
        const nextName = String(entityState.name);
        entity.name = nextName;
        if (entity.paperItem) {
          entity.paperItem.name = nextName;
          if (!entity.paperItem.data) entity.paperItem.data = {};
          entity.paperItem.data.name = nextName;
        }
      }
      if (entityState.opacity !== undefined) visualItem.opacity = entityState.opacity;
      if (entityState.origOpacity !== undefined && !entityState.opacityByLayer) visualItem.opacity = entityState.origOpacity;
      if (entityState.strokeColor !== undefined) visualItem.strokeColor = entityState.strokeColor;
      if (entityState.origStrokeColor !== undefined && !entityState.colorByLayer) visualItem.strokeColor = entityState.origStrokeColor;
    });

    if (hasLayerChange && layerManager && typeof layerManager.syncZOrder === 'function') {
      layerManager.syncZOrder();
    }

    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime?.selectionRenderer?.renderBezierHandles?.();

    const p = this.runtime?.paper || this.service?.paper;
    p?.view?.update();

    this.runtime?.propertyManager?._notify?.();
    this.runtime?.propertyPanelUI?.refresh?.();
  }
}

export class UpdateDefaultSettingsCommand {
  constructor(cadService, defaultSettingsRef, oldState, newState, cadRuntime) {
    this.service = cadService;
    this.defaults = defaultSettingsRef;
    this.oldState = oldState;
    this.newState = newState;
    this.runtime = cadRuntime || cadService?.runtime || null;
  }

  getDescription() {
    return { tag: 'PROPIEDADES', label: 'Valores por defecto actualizados' };
  }

  execute() {
    this._applyState(this.newState);
  }

  undo() {
    this._applyState(this.oldState);
  }

  _applyState(state) {
    if (!this.defaults) return;

    Object.assign(this.defaults, state);

    if (this.runtime?.propertyManager) {
      if (this.runtime.activePath) {
        this.runtime.propertyManager.applyDefaultSettings(this.runtime.activePath);
      }
      this.runtime.propertyManager._notify();
    }
    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();

    const p = this.runtime?.paper || this.service?.paper;
    p?.view?.update();

    if (!this.runtime?.propertyManager?._listeners?.size) {
      this.runtime?.propertyPanelUI?.refresh?.();
    }
  }
}

export class EntityVisibilityLockCommand {
  constructor(cadService, entities, action, cadRuntime = null) {
    this.service = cadService;
    this.runtime = cadRuntime || cadService?.runtime || null;
    this.action = action;

    const resolveItem = (rawEntity) => {
      if (!rawEntity) return null;
      return rawEntity.paperItem || rawEntity;
    };

    const list = Array.isArray(entities) ? entities : (entities ? [entities] : []);
    this.entries = list.map((rawEntity) => {
      const entity = resolveItem(rawEntity);
      const prevHidden = Boolean(entity?.data?.isHidden);
      const prevLocked = Boolean(entity?.data?.isLocked);
      let nextHidden = prevHidden;
      let nextLocked = prevLocked;

      if (action === 'hide') nextHidden = true;
      else if (action === 'unhideAll') nextHidden = false;
      else if (action === 'lock') nextLocked = true;
      else if (action === 'unlockAll') nextLocked = false;

      return { entity, prevHidden, prevLocked, nextHidden, nextLocked };
    });
  }
  
  getDescription() {
    const count = this.entries?.length || 0;
    const target = count === 1
      ? (this.entries[0]?.entity?.name || '1 entidad')
      : `${count} entidades`;
    const actionMap = {
      hide: { tag: 'OCULTAR', label: `${target} oculta${count === 1 ? '' : 's'}` },
      unhideAll: { tag: 'MOSTRAR', label: `${target} visible${count === 1 ? '' : 's'}` },
      lock: { tag: 'BLOQUEAR', label: `${target} bloqueada${count === 1 ? '' : 's'}` },
      unlockAll: { tag: 'DESBLOQUEAR', label: `${target} desbloqueada${count === 1 ? '' : 's'}` }
    };
    return actionMap[this.action] || { tag: 'ESTADO', label: target };
  }

  execute() {
    this._applySnapshots(true);
  }

  undo() {
    this._applySnapshots(false);
  }

  _applySnapshots(useNext) {
    if (!this.entries.length) return;

    const layerManager = this.runtime?.layerManager || null;
    const selectionManager = this.service?.selectionManager || null;
    const entitiesToPurge = [];
    const entitiesToSelect = [];

    const resolveItem = (rawEntity) => {
      if (!rawEntity) return null;
      return rawEntity.paperItem || rawEntity;
    };

    const targetItems = this.entries
      .map((entry) => resolveItem(entry.entity))
      .filter(Boolean);
    this.runtime?.toolManager?.activeTool?.onBeforeDocumentMutation?.(targetItems, this.action);

    this.entries.forEach(({ entity: rawEntity, prevHidden, prevLocked, nextHidden, nextLocked }) => {
      const entity = resolveItem(rawEntity);
      if (!entity) return;
      if (!entity.data) entity.data = {};

      const isHidden = useNext ? nextHidden : prevHidden;
      const isLocked = useNext ? nextLocked : prevLocked;

      if (isHidden) {
        entity.data.isHidden = true;
      } else {
        delete entity.data.isHidden;
      }

      if (isLocked) {
        entity.data.isLocked = true;
      } else {
        delete entity.data.isLocked;
      }

      const layerId = String(entity.data.layerId || DEFAULT_LAYER_ID);
      const layer = layerManager?.layers?.get(layerId);
      const isLayerVisible = layer ? layer.visible !== false : true;
      entity.visible = isLayerVisible && !isHidden;

      if (isHidden || isLocked) {
        entitiesToPurge.push(entity);
      } else if (useNext && (this.action === 'unhideAll' || this.action === 'unlockAll')) {
        const isInteractive = layerManager ? layerManager.isEntityInteractive(entity) : true;
        if (isInteractive) {
          entitiesToSelect.push(entity);
        }
      }
    });

    if (entitiesToPurge.length > 0 && selectionManager?.purgeEntitiesSelection) {
      selectionManager.purgeEntitiesSelection(entitiesToPurge);
    }

    if (entitiesToSelect.length > 0) {
      if (this.runtime?.currentToolMode && this.runtime.currentToolMode !== 'select' && typeof this.runtime.setTool === 'function') {
        this.runtime.setTool('select');
      }
      if (selectionManager?.selectEntities) {
        selectionManager.selectEntities(entitiesToSelect, false);
        queueMicrotask(() => {
          if (selectionManager.selectedEntities.length === 0) {
            selectionManager.selectEntities(entitiesToSelect, false);
          }
          this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
          this.runtime?.selectionRenderer?.renderBezierHandles?.();
          const p = this.runtime?.paper || this.service?.paper;
          p?.view?.update?.();
        });
      }
    }

    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime?.selectionRenderer?.renderBezierHandles?.();
    const p = this.runtime?.paper || this.service?.paper;
    p?.view?.update?.();
    this.runtime?.uiManager?.updateUndoRedoUI?.();
  }
}