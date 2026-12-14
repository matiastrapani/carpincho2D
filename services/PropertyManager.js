/**
 * services/PropertyManager.js - Gestor de propiedades y resolución BYLAYER.
 */

import { CAD_THEME } from '../config/cadTheme.js';

export class PropertyManager {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this._listeners = new Set();

    this.defaultSettings = {
      color: 'BYLAYER',       // 'BYLAYER' o Hex string ('#00e5ff')
      strokeWidth: 'BYLAYER', // 'BYLAYER' o número (0, 1, 1.5, 2, 3)
      opacity: 'BYLAYER'      // 'BYLAYER' o número (0..1)
    };

    this.ensureDefaultSettings();
  }

  ensureDefaultSettings() {
    if (!this.defaultSettings || typeof this.defaultSettings !== 'object') {
      this.defaultSettings = {
        color: 'BYLAYER',
        strokeWidth: 'BYLAYER',
        opacity: 'BYLAYER'
      };
      return this.defaultSettings;
    }

    if (this.defaultSettings.color === undefined) this.defaultSettings.color = 'BYLAYER';
    if (this.defaultSettings.strokeWidth === undefined) this.defaultSettings.strokeWidth = 'BYLAYER';
    if (this.defaultSettings.opacity === undefined) this.defaultSettings.opacity = 'BYLAYER';
    return this.defaultSettings;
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

  _resolveItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  /**
   * Aplica la configuración de propiedades por defecto a una nueva entidad.
   * @param {paper.Item} item - Entidad de Paper.js recién creada
   */
  applyDefaultSettings(entityOrItem) {
    const item = this._resolveItem(entityOrItem);
    if (!item) return;
    if (!item.data) item.data = {};

    const defaults = this.defaultSettings || {};
    const lm = this.runtime?.layerManager;
    const activeLayer = lm ? lm.getActiveLayer() : null;

    if (activeLayer && (!item.data.layerId || item.data.layerId === '0')) {
      item.data.layerId = String(activeLayer.id);
    } else if (!item.data.layerId) {
      item.data.layerId = '0';
    }

    if (defaults.color === 'BYLAYER' || !defaults.color) {
      item.data.colorByLayer = true;
      delete item.data.origStrokeColor;
    } else {
      item.data.colorByLayer = false;
      item.data.origStrokeColor = defaults.color;
    }

    if (defaults.strokeWidth === 'BYLAYER' || defaults.strokeWidth === undefined) {
      item.data.widthByLayer = true;
      delete item.data.baseStrokeWidth;
    } else {
      item.data.widthByLayer = false;
      item.data.baseStrokeWidth = typeof defaults.strokeWidth === 'number' ? defaults.strokeWidth : parseFloat(defaults.strokeWidth) || 0;
    }

    if (defaults.opacity === 'BYLAYER' || defaults.opacity === undefined) {
      item.data.opacityByLayer = true;
      delete item.data.origOpacity;
      item.opacity = activeLayer && activeLayer.opacity !== undefined ? activeLayer.opacity : 1.0;
    } else {
      item.data.opacityByLayer = false;
      const opVal = typeof defaults.opacity === 'number' ? defaults.opacity : parseFloat(defaults.opacity) || 1.0;
      item.data.origOpacity = opVal;
      item.opacity = opVal;
    }
  }

  getResolvedColor(entity = null) {
    const item = this._resolveItem(entity);
    if (item) {
      if (item.data?.colorByLayer === false && item.data?.origStrokeColor) {
        return item.data.origStrokeColor;
      }
    } else if (this.defaultSettings.color !== 'BYLAYER') {
      return this.defaultSettings.color;
    }

    const layerId = item?.data?.layerId || this.runtime.layerManager?.activeLayerId || '0';
    const layer = this.runtime.layerManager?.layers?.get(String(layerId));
    return layer ? layer.color : CAD_THEME.properties.customFallbackColor;
  }

  getResolvedOpacity(entity = null) {
    const item = this._resolveItem(entity);
    if (item) {
      const isCustomOpacity = item.data?.opacityByLayer === false
        || (item.data?.opacityByLayer === undefined && item.data?.origOpacity !== undefined);

      if (isCustomOpacity) {
        const raw = item.data?.origOpacity !== undefined
          ? Number(item.data.origOpacity)
          : (item.opacity !== undefined ? Number(item.opacity) : 1);
        return Number.isNaN(raw) ? 1 : raw;
      }
    } else if (this.defaultSettings.opacity !== 'BYLAYER' && this.defaultSettings.opacity !== undefined) {
      const rawDefault = Number(this.defaultSettings.opacity);
      return Number.isNaN(rawDefault) ? 1 : rawDefault;
    }

    const layerId = item?.data?.layerId || this.runtime.layerManager?.activeLayerId || '0';
    const layer = this.runtime.layerManager?.layers?.get(String(layerId));
    return layer?.opacity !== undefined ? Number(layer.opacity) : 1;
  }

  getResolvedStrokeWidth(entity = null) {
    const item = this._resolveItem(entity);
    if (item) {
      if (item.data?.widthByLayer === false && item.data?.baseStrokeWidth !== undefined) {
        return item.data.baseStrokeWidth;
      }
    } else if (this.defaultSettings.strokeWidth !== 'BYLAYER') {
      return parseFloat(this.defaultSettings.strokeWidth);
    }

    const layerId = item?.data?.layerId || this.runtime.layerManager?.activeLayerId || '0';
    const layer = this.runtime.layerManager?.layers?.get(String(layerId));
    const layerWidth = layer?.strokeWidth;

    return layerWidth !== undefined ? layerWidth : 0;
  }
  
/**
   * Actualiza temporalmente una o varias propiedades por defecto durante el scrubbing
   * o vista previa en vivo, y sincroniza el trazado activo en curso.
   */
  previewDefaultSetting(keyOrState, value) {
    if (!this.defaultSettings) return;

    if (typeof keyOrState === 'object' && keyOrState !== null) {
      Object.assign(this.defaultSettings, keyOrState);
    } else {
      this.defaultSettings[keyOrState] = value;
    }

    this.syncActivePath();
  }

  /**
   * Aplica temporalmente cambios en vivo (scrubbing / color picker) o restaura
   * un snapshot sobre una o varias entidades y actualiza el motor de renderizado.
   */
  previewEntitiesProperty(entities, partialStateOrSnapshots) {
    const list = Array.isArray(entities) ? entities : [entities];
    const isPerEntitySnapshot = Array.isArray(partialStateOrSnapshots);

    list.forEach((rawEntity, idx) => {
      const entity = this._resolveItem(rawEntity);
      if (!entity) return;
      if (!entity.data) entity.data = {};

      const state = isPerEntitySnapshot ? partialStateOrSnapshots[idx] : partialStateOrSnapshots;
      if (!state) return;

      if ('colorByLayer' in state) {
        entity.data.colorByLayer = state.colorByLayer;
        entity.data.origStrokeColor = state.origStrokeColor;
        if (state.strokeColor !== undefined) {
          entity.strokeColor = state.strokeColor;
        }
      }

      if ('opacityByLayer' in state) {
        entity.data.opacityByLayer = state.opacityByLayer;
        entity.data.origOpacity = state.origOpacity;
        entity.data.baseOpacity = state.baseOpacity;
        if (state.opacity !== undefined) {
          entity.opacity = state.opacity;
        }
      } else if (state.opacity !== undefined) {
        entity.data.opacityByLayer = false;
        entity.data.origOpacity = state.opacity;
        entity.data.baseOpacity = state.opacity;
        entity.opacity = state.opacity;
      }

      if ('widthByLayer' in state) {
        entity.data.widthByLayer = state.widthByLayer;
        entity.data.baseStrokeWidth = state.baseStrokeWidth;
        if (state.strokeWidth !== undefined) {
          entity.strokeWidth = state.strokeWidth;
        }
      } else if (state.strokeWidth !== undefined) {
        entity.data.widthByLayer = false;
        entity.data.baseStrokeWidth = state.strokeWidth;
        entity.strokeWidth = state.strokeWidth;
      }
    });

    this._notify({ reason: 'previewEntitiesProperty', render: true });
  }
  
  /**
   * Copia capa, color, transparencia y espesor lógicos desde una entidad origen
   * hacia una entidad destino (reutilizable en Chamfer, Fillet, Offset, etc.).
   */
  copyEntityStyle(sourceEntityOrItem, targetEntityOrItem, { notify = false } = {}) {
    const sourceItem = this._resolveItem(sourceEntityOrItem);
    const targetItem = this._resolveItem(targetEntityOrItem);
    if (!sourceItem || !targetItem) return false;

    this.applyDefaultSettings(targetEntityOrItem);

    const srcData = sourceItem.data || {};
    const dstData = targetItem.data || (targetItem.data = {});
    const layerId = String(srcData.layerId || sourceEntityOrItem?.layerId || '');

    // 1. Capa
    if (layerId) {
      dstData.layerId = layerId;
      if (typeof targetEntityOrItem?.setLayer === 'function') {
        targetEntityOrItem.setLayer(layerId);
      } else {
        this.runtime?.layerManager?.assignEntityToLayer?.(targetItem, layerId);
      }
    }

    // 2. Color (Por Capa o personalizado)
    const colorByLayer = srcData.colorByLayer !== undefined ? Boolean(srcData.colorByLayer) : true;
    dstData.colorByLayer = colorByLayer;
    const resolvedColor = this.getResolvedColor(sourceItem);
    if (colorByLayer) {
      delete dstData.origStrokeColor;
    } else if (resolvedColor) {
      dstData.origStrokeColor = resolvedColor.clone ? resolvedColor.clone() : resolvedColor;
    }
    if (resolvedColor) {
      targetItem.strokeColor = resolvedColor.clone ? resolvedColor.clone() : resolvedColor;
    }

    // 3. Transparencia
    const opacityByLayer = srcData.opacityByLayer !== undefined ? Boolean(srcData.opacityByLayer) : true;
    dstData.opacityByLayer = opacityByLayer;
    const resolvedOpacity = this.getResolvedOpacity(sourceItem);
    if (opacityByLayer) {
      delete dstData.origOpacity;
    } else {
      dstData.origOpacity = resolvedOpacity;
    }
    targetItem.opacity = resolvedOpacity;

    // 4. Espesor lógico (nunca el strokeWidth visual escalado por selección/zoom)
    const widthByLayer = srcData.widthByLayer !== undefined ? Boolean(srcData.widthByLayer) : true;
    dstData.widthByLayer = widthByLayer;
    const resolvedWidth = this.getResolvedStrokeWidth(sourceItem);
    if (widthByLayer) {
      delete dstData.baseStrokeWidth;
    } else {
      dstData.baseStrokeWidth = resolvedWidth;
    }
    targetItem.strokeWidth = resolvedWidth;

    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    if (notify) {
      this._notify({ reason: 'copyEntityStyle', render: true });
    }
    return true;
  }

  resetDefaultSettings() {
    this.defaultSettings = {
      color: 'BYLAYER',
      strokeWidth: 'BYLAYER',
      opacity: 'BYLAYER'
    };
    this._notify();
  }

  syncActivePath() {
    if (this.runtime?.activePath) {
      this.applyDefaultSettings(this.runtime.activePath);
    }
    this._notify({ reason: 'syncActivePath', render: true });
  }
}