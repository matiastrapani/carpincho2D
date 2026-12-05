/**
 * LayerManager.js - Gestión de capas, visibilidad, bloqueo y propiedades BYLAYER.
 */

import { CAD_THEME } from '../config/cadTheme.js';
import { DEFAULT_LAYER_ID, CANVAS_LAYERS } from '../config/cadConstants.js';
import { BaseEntity } from '../entities/BaseEntity.js';

export class LayerManager {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;

    this.activeLayerId = DEFAULT_LAYER_ID;
    this.layers = new Map();
    this._listeners = new Set();

    this.initDefaultLayers();
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || null;
  }

  subscribe(listener) {
    if (typeof listener === 'function') {
      this._listeners.add(listener);
    }
    return () => this._listeners.delete(listener);
  }

  _notify(event = {}) {
    this._listeners.forEach((listener) => listener(event));
  }

  initDefaultLayers() {
    this.createLayer({
      id: DEFAULT_LAYER_ID,
      name: 'Capa 0',
      color: CAD_THEME.properties.customFallbackColor,
      strokeWidth: 0,
      visible: true,
      locked: false
    });
  }

  resetLayers() {
    this.layers.forEach((layer) => {
      if (layer?.paperGroup && typeof layer.paperGroup.remove === 'function') {
        layer.paperGroup.remove();
      }
      if (layer) {
        layer.paperGroup = null;
      }
    });

    this.layers.clear();
    this.activeLayerId = DEFAULT_LAYER_ID;
    this.initDefaultLayers();
  }

  createLayer({ id, name, color, opacity = 1, strokeWidth = 0, visible = true, locked = false } = {}) {
    const layerId = String(id || `layer_${Date.now()}`);
    const resolvedColor = color || CAD_THEME.properties.customFallbackColor;
    const resolvedOpacity = Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;

    if (this.layers.has(layerId)) {
      console.warn(`La capa ${layerId} ya existe.`);
      return this.layers.get(layerId);
    }

    let paperLayer = null;
    const paperInst = this._getPaper();
    if (paperInst && this.runtime?.drawLayer) {
      this.runtime.drawLayer.activate();
      paperLayer = new paperInst.Group();
      paperLayer.name = `layer_group_${layerId}`;
      paperLayer.visible = visible !== false;
    }

    const layerData = {
      id: layerId,
      name: name || `Capa ${this.layers.size + 1}`,
      color: resolvedColor,
      opacity: resolvedOpacity,
      strokeWidth,
      visible,
      locked,
      paperGroup: paperLayer
    };

    this.layers.set(layerId, layerData);
    this.syncZOrder();
    this._notify();
    return layerData;
  }

  previewLayerVisuals(layerId, { color, opacity } = {}) {
    const layer = this.layers.get(String(layerId));
    if (!layer) return false;

    if (color !== undefined) {
      layer.color = color;
    }
    if (opacity !== undefined) {
      layer.opacity = opacity;
    }

    this._notify({ reason: 'previewLayerVisuals', layerId: String(layerId) });
    return true;
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.unwrap(entityOrItem);
  }

  syncZOrder() {
    if (!this.layers) return;

    const paperInst = this._getPaper();
    const layerList = Array.from(this.layers.values());
    const layerOrderMap = new Map();
    layerList.forEach((layer, idx) => layerOrderMap.set(String(layer.id), idx));

    const pointsLayer = this.runtime?.pointsLayer || paperInst?.project?.layers?.[CANVAS_LAYERS.POINTS] || null;

    if (Array.isArray(this.service?.entities)) {
      this.service.entities.forEach((rawEnt) => {
        const ent = this._resolvePaperItem(rawEnt);
        if (!ent) return;
        const isPoint = rawEnt?.type === 'point' || Boolean(ent.data?.isPointEntity);
        if (isPoint) {
          if (pointsLayer && ent.parent !== pointsLayer) {
            pointsLayer.addChild(ent);
          }
          return;
        }
        const targetLayer = this.layers.get(String(ent.data?.layerId || DEFAULT_LAYER_ID));
        if (targetLayer?.paperGroup && ent.parent !== targetLayer.paperGroup) {
          targetLayer.paperGroup.addChild(ent);
        }
      });

      this.service.entities.sort((a, b) => {
        const itemA = this._resolvePaperItem(a);
        const itemB = this._resolvePaperItem(b);
        const orderA = layerOrderMap.get(String(itemA?.data?.layerId || DEFAULT_LAYER_ID)) ?? 999;
        const orderB = layerOrderMap.get(String(itemB?.data?.layerId || DEFAULT_LAYER_ID)) ?? 999;
        return orderB - orderA;
      });
    }

    for (let i = layerList.length - 1; i >= 0; i--) {
      const layer = layerList[i];
      if (layer.paperGroup && typeof layer.paperGroup.bringToFront === 'function') {
        layer.paperGroup.bringToFront();
      }
    }

    this._notify({ reason: 'syncZOrder', skipStrokeUpdate: true });
  }

  deleteLayer(id) {
    const layerId = String(id);

    // 1. Guardián: Impedir borrado solo si queda 1 capa en total
    if (this.layers.size <= 1) return false;

    const layer = this.layers.get(layerId);
    if (!layer) return false;

    // 2. Remover grupo visual de Paper.js para evitar grupos huérfanos
    if (layer.paperGroup && typeof layer.paperGroup.remove === 'function') {
      layer.paperGroup.remove();
    }
    layer.paperGroup = null;

    // 3. Eliminar la capa del Map sin restringir el id '0'
    this.layers.delete(layerId);

    // 4. Si la capa eliminada era la activa, asignar la primera disponible
    if (String(this.activeLayerId) === layerId) {
      const firstAvailableId = this.layers.keys().next().value;
      if (firstAvailableId !== undefined) {
        this.setActiveLayer(firstAvailableId);
      }
    }
    this._notify();
    return true;
  }
  
  setActiveLayer(layerId) {
    const key = String(layerId);
    if (!this.layers.has(key)) return false;

    this.activeLayerId = key;
    const layer = this.layers.get(key);

    if (layer) {
      layer.visible = true;
      layer.locked = false;

      if (this.service && Array.isArray(this.service.entities)) {
        this.service.entities.forEach((rawEnt) => {
          const ent = this._resolvePaperItem(rawEnt);
          if (ent?.data && String(ent.data.layerId) === key) {
            ent.visible = !ent.data.isHidden;
          }
        });
      }

      if (layer.paperGroup) {
        layer.paperGroup.visible = true;
      }
    }

    this._notify({ reason: 'setActiveLayer', layerId: key, updateHandles: true });
    return true;
  }

  updateLayerProperty(id, property, value) {
    const layerId = String(id);
    const layer = this.layers.get(layerId);
    if (!layer) return false;

    layer[property] = value;

    if (property === 'visible') {
      const isVisible = value !== false;
      if (layer.paperGroup) {
        layer.paperGroup.visible = isVisible;
      }
      if (Array.isArray(this.service?.entities)) {
        this.service.entities.forEach((rawEnt) => {
          const ent = this._resolvePaperItem(rawEnt);
          if (ent?.data && String(ent.data.layerId || DEFAULT_LAYER_ID) === layerId) {
            ent.visible = isVisible && !ent.data.isHidden;
          }
        });
      }
    }

    if (this.service?.selectionManager && ((property === 'locked' && value === true) || (property === 'visible' && value === false))) {
      this.service.selectionManager.purgeLayerSelection(layerId);
    }

    this._notify({
      reason: 'updateLayerProperty',
      layerId,
      property,
      updateHandles: property === 'visible' || property === 'locked'
    });
    return true;
  }

  getActiveLayer() {
    return this.layers.get(this.activeLayerId) || this.layers.get(DEFAULT_LAYER_ID);
  }

  isEntityVisible(entity) {
    const item = this._resolvePaperItem(entity);
    if (!item || item.data?.isHidden) return false;
    const layerId = String(item.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.layers.get(layerId);
    return layer ? layer.visible !== false : true;
  }

  isEntityInteractive(entity) {
    const item = this._resolvePaperItem(entity);
    if (!this.isEntityVisible(item) || item.data?.isLocked) return false;
    const layerId = String(item.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.layers.get(layerId);
    if (!layer) return true;
    return !layer.locked;
  }
  
  hasHiddenEntities() {
    return Array.isArray(this.service?.entities)
      && this.service.entities.some((rawEnt) => Boolean(this._resolvePaperItem(rawEnt)?.data?.isHidden));
  }

  hasLockedEntities() {
    return Array.isArray(this.service?.entities)
      && this.service.entities.some((rawEnt) => Boolean(this._resolvePaperItem(rawEnt)?.data?.isLocked));
  }

  assignEntityToLayer(entity, layerId) {
    const item = this._resolvePaperItem(entity);
    if (!item) return;

    const key = String(layerId || this.activeLayerId || DEFAULT_LAYER_ID);
    const layer = this.layers.get(key) || this.layers.get(DEFAULT_LAYER_ID);
    if (!layer) return;

    item.data = item.data || {};
    item.data.layerId = layer.id;

    if (item.data.colorByLayer !== false) {
      item.data.origStrokeColor = layer.color;
    }

    const isPoint = entity?.type === 'point' || Boolean(item.data.isPointEntity);
    if (isPoint) {
      const pointsLayer = this.runtime?.pointsLayer || this._getPaper()?.project?.layers?.[CANVAS_LAYERS.POINTS] || null;
      if (pointsLayer && item.parent !== pointsLayer) {
        pointsLayer.addChild(item);
      }
    } else if (layer.paperGroup && item.parent !== layer.paperGroup) {
      layer.paperGroup.addChild(item);
    }

    item.visible = layer.visible !== false && !item.data.isHidden;
  }

  ensureLayerGroups() {
    const paperInst = this._getPaper();
    if (!paperInst) return;
    const drawLayer = this.runtime?.drawLayer || paperInst.project?.layers?.[CANVAS_LAYERS.DRAW];
    if (!drawLayer) return;

    this.layers.forEach((layer) => {
      const hasValidGroup = Boolean(
        layer.paperGroup &&
        layer.paperGroup.parent &&
        layer.paperGroup.layer === drawLayer
      );

      if (!hasValidGroup) {
        const paperLayer = new paperInst.Group();
        paperLayer.name = `layer_group_${layer.id}`;
        paperLayer.visible = layer.visible !== false;
        drawLayer.addChild(paperLayer);
        layer.paperGroup = paperLayer;
      }
    });

    this.syncZOrder();
  }
}