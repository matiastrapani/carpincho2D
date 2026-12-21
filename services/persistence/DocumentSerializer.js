/**
 * services/persistence/DocumentSerializer.js
 * Orquesta la serialización y deserialización entre CADService y el sobre .cp2d.
 */

import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import {
  CURRENT_SCHEMA_VERSION,
  createEmptyDocument,
  normalizeDocumentEnvelope
} from './DocumentSchema.js';
import { migrateDocument } from './DocumentMigrations.js';
import { defaultEntityRegistry } from './PersistenceEntityRegistry.js';

function resolveLayerManager(cadService) {
  const lm = cadService?.layerManager || cadService?.runtime?.layerManager || null;
  if (!lm) {
    throw new Error('DocumentSerializer requiere un LayerManager válido en CADService.');
  }
  return lm;
}

function resolvePaper(cadService) {
  if (typeof cadService?._getPaper === 'function') {
    return cadService._getPaper();
  }
  const paperInst = cadService?.paper || cadService?.runtime?.paper || null;
  if (!paperInst) {
    throw new Error('DocumentSerializer requiere una instancia válida de Paper.js.');
  }
  return paperInst;
}

function serializeLayers(layerManager) {
  const layers = [];
  let order = 0;
  layerManager.layers.forEach((layer) => {
    layers.push({
      id: String(layer.id),
      name: layer.name || `Capa ${order + 1}`,
      color: layer.color,
      opacity: Number.isFinite(layer.opacity) ? layer.opacity : 1,
      strokeWidth: Number.isFinite(layer.strokeWidth) ? layer.strokeWidth : 0,
      visible: layer.visible !== false,
      locked: Boolean(layer.locked),
      order
    });
    order += 1;
  });
  return layers;
}

function attachGroupMetadata(entry, entity) {
  if (!entry || typeof entry !== 'object' || !entity) return entry;
  const item = entity.paperItem || entity;
  const groupId = item?.data?.groupId || entity?.data?.groupId || null;
  const groupName = item?.data?.groupName || entity?.data?.groupName || null;
  if (groupId) {
    entry.groupId = String(groupId);
    if (groupName) entry.groupName = String(groupName);
  }
  return entry;
}

function serializeEntities(cadService, registry, context) {
  const serialized = [];
  const entities = Array.isArray(cadService.entities) ? cadService.entities : [];

  for (const entity of entities) {
    if (!entity) continue;
    const descriptor = registry.get(entity.type);

    if (descriptor?.toJSON) {
      const entry = descriptor.toJSON(entity, context);
      if (entry) serialized.push(attachGroupMetadata(entry, entity));
      continue;
    }

    if (typeof entity.toJSON === 'function') {
      const entry = entity.toJSON();
      if (entry) serialized.push(attachGroupMetadata(entry, entity));
      continue;
    }

    console.warn(`[Persistence] Entidad sin serializador toJSON: "${entity.type}". Se omite.`);
  }

  return serialized;
}

export function serializeDocument(cadService, options = {}) {
  if (!cadService) {
    throw new Error('serializeDocument requiere una instancia válida de CADService.');
  }

  const layerManager = resolveLayerManager(cadService);
  const paperInst = resolvePaper(cadService);
  const registry = options.registry || defaultEntityRegistry;
  const assets = options.assets && typeof options.assets === 'object' ? { ...options.assets } : {};
  const context = {
    paper: paperInst,
    layerManager,
    cadService,
    assets
  };

  const baseDoc = createEmptyDocument({
    name: options.name || 'Sin título',
    appVersion: options.appVersion || '0.1.0',
    units: options.units || 'mm',
    defaultLayerId: DEFAULT_LAYER_ID
  });

  if (options.metadata && typeof options.metadata === 'object') {
    baseDoc.metadata = {
      ...baseDoc.metadata,
      ...options.metadata,
      updatedAt: new Date().toISOString()
    };
  }

  const viewCenter = paperInst.view?.center;
  baseDoc.view = {
    center: {
      x: Number.isFinite(viewCenter?.x) ? viewCenter.x : 0,
      y: Number.isFinite(viewCenter?.y) ? viewCenter.y : 0
    },
    zoom: Number.isFinite(paperInst.view?.zoom) && paperInst.view.zoom > 0
      ? paperInst.view.zoom
      : 1
  };

  const gridSettings = options.gridSettings || cadService.runtime?.gridManager?.getSettings?.() || {};
  baseDoc.settings = {
    grid: {
      enabled: typeof gridSettings.enabled === 'boolean' ? gridSettings.enabled : baseDoc.settings.grid.enabled,
      step: Number.isFinite(gridSettings.step) && gridSettings.step > 0
        ? gridSettings.step
        : baseDoc.settings.grid.step
    },
    ortho: Boolean(cadService.isOrthoEnabled),
    snapMasterEnabled: Boolean(cadService.isSnapMasterEnabled),
    snapFilters: {
      ...baseDoc.settings.snapFilters,
      ...(cadService.snapFilters || {})
    }
  };

  baseDoc.schemaVersion = CURRENT_SCHEMA_VERSION;
  baseDoc.activeLayerId = String(layerManager.activeLayerId || DEFAULT_LAYER_ID);
  baseDoc.layers = serializeLayers(layerManager);
  baseDoc.entities = serializeEntities(cadService, registry, context);
  baseDoc.assets = assets;
  baseDoc._unknownEntities = Array.isArray(cadService._unknownEntities)
    ? [...cadService._unknownEntities]
    : [];

  return baseDoc;
}

function restoreLayers(layerManager, layers, activeLayerId) {
  layerManager.layers.forEach((layer) => {
    if (layer?.paperGroup && typeof layer.paperGroup.remove === 'function') {
      layer.paperGroup.remove();
    }
    if (layer) layer.paperGroup = null;
  });
  layerManager.layers.clear();

  const sorted = [...layers].sort((a, b) => {
    const orderA = Number.isFinite(a?.order) ? a.order : 0;
    const orderB = Number.isFinite(b?.order) ? b.order : 0;
    return orderA - orderB;
  });

  for (const layer of sorted) {
    layerManager.createLayer({
      id: layer.id,
      name: layer.name,
      color: layer.color,
      opacity: layer.opacity,
      strokeWidth: layer.strokeWidth,
      visible: layer.visible !== false,
      locked: Boolean(layer.locked)
    });
  }

  if (layerManager.layers.size === 0) {
    layerManager.initDefaultLayers();
  }

  const targetActiveId = String(activeLayerId || DEFAULT_LAYER_ID);
  if (layerManager.layers.has(targetActiveId)) {
    layerManager.setActiveLayer(targetActiveId);
  } else {
    const firstId = layerManager.layers.keys().next().value;
    if (firstId !== undefined) {
      layerManager.setActiveLayer(firstId);
    }
  }
}

export function deserializeDocument(rawDoc, cadService, options = {}) {
  if (!cadService) {
    throw new Error('deserializeDocument requiere una instancia válida de CADService.');
  }

  const migrated = migrateDocument(rawDoc);
  const doc = normalizeDocumentEnvelope(migrated);
  const layerManager = resolveLayerManager(cadService);
  const paperInst = resolvePaper(cadService);
  const registry = options.registry || defaultEntityRegistry;
  const assets = options.assets && typeof options.assets === 'object' ? options.assets : {};

  if (typeof cadService.resetDocument === 'function') {
    cadService.resetDocument();
  }

  restoreLayers(layerManager, doc.layers, doc.activeLayerId);

  cadService.isOrthoEnabled = Boolean(doc.settings.ortho);
  cadService.isSnapMasterEnabled = Boolean(doc.settings.snapMasterEnabled);
  cadService.snapFilters = {
    ...cadService.snapFilters,
    ...doc.settings.snapFilters
  };

  if (paperInst.view) {
    if (Number.isFinite(doc.view.zoom) && doc.view.zoom > 0) {
      paperInst.view.zoom = doc.view.zoom;
    }
    if (paperInst.Point && Number.isFinite(doc.view.center.x) && Number.isFinite(doc.view.center.y)) {
      paperInst.view.center = new paperInst.Point(doc.view.center.x, doc.view.center.y);
    }
  }

  const unknownEntities = [...doc._unknownEntities];
  const context = {
    paper: paperInst,
    layerManager,
    cadService,
    assets,
    assetBlobs: options.assetBlobs || new Map()
  };

  for (const entry of doc.entities) {
    if (!entry || typeof entry !== 'object') continue;
    const descriptor = registry.get(entry.type);
    if (!descriptor) {
      console.warn(`[Persistence] Tipo de entidad no registrado "${entry.type}". Se preserva sin modificar.`);
      unknownEntities.push(entry);
      continue;
    }

    const entity = descriptor.fromJSON(entry, context);
    if (!entity) continue;

    if (typeof cadService.registerEntity === 'function') {
      cadService.registerEntity(entity);
    }
    layerManager.assignEntityToLayer(entity, entity.layerId || entry.layerId || DEFAULT_LAYER_ID);
  }

  cadService._unknownEntities = unknownEntities;
  layerManager.syncZOrder();
  paperInst.view?.update?.();

  return {
    document: doc,
    unknownCount: unknownEntities.length
  };
}
