/**
 * services/persistence/DocumentSchema.js
 * Definición del sobre versionado (schemaVersion: 1) para documentos .cp2d.
 */

export const DOCUMENT_FORMAT = 'cp2d-document';
export const DOCUMENT_EXTENSION = '.cp2d';
export const CURRENT_SCHEMA_VERSION = 1;

export const DEFAULT_SNAP_FILTERS = Object.freeze({
  endpoint: true,
  midpoint: true,
  center: true,
  quadrant: true,
  intersection: true,
  perpendicular: true,
  tangent: true,
  nearest: false,
  node: true,
  grid: false
});

export const DEFAULT_DOCUMENT_SETTINGS = Object.freeze({
  grid: {
    enabled: true,
    step: 20
  },
  ortho: false,
  snapMasterEnabled: true,
  snapFilters: { ...DEFAULT_SNAP_FILTERS }
});

export function generateStableId(prefix = 'id') {
  const safePrefix = String(prefix || 'id');
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${safePrefix}_${globalThis.crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(16).slice(2, 10);
  return `${safePrefix}_${Date.now().toString(16)}_${rand}`;
}

export function createEmptyDocument({
  name = 'Sin título',
  appVersion = '0.1.0',
  units = 'mm',
  defaultLayerId = '0',
  defaultLayerColor = '#e5e7eb'
} = {}) {
  const now = new Date().toISOString();
  const layerId = String(defaultLayerId);

  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: String(appVersion),
    metadata: {
      id: generateStableId('doc'),
      name: String(name),
      createdAt: now,
      updatedAt: now,
      units: String(units)
    },
    view: {
      center: { x: 0, y: 0 },
      zoom: 1
    },
    settings: {
      grid: { ...DEFAULT_DOCUMENT_SETTINGS.grid },
      ortho: DEFAULT_DOCUMENT_SETTINGS.ortho,
      snapMasterEnabled: DEFAULT_DOCUMENT_SETTINGS.snapMasterEnabled,
      snapFilters: { ...DEFAULT_SNAP_FILTERS }
    },
    activeLayerId: layerId,
    layers: [
      {
        id: layerId,
        name: 'Capa 0',
        color: defaultLayerColor,
        opacity: 1,
        strokeWidth: 0,
        visible: true,
        locked: false,
        order: 0
      }
    ],
    assets: {},
    entities: [],
    _unknownEntities: []
  };
}

export function normalizeDocumentEnvelope(rawDoc) {
  const base = createEmptyDocument();
  if (!rawDoc || typeof rawDoc !== 'object') {
    return base;
  }

  const rawSettings = rawDoc.settings && typeof rawDoc.settings === 'object' ? rawDoc.settings : {};
  const rawGrid = rawSettings.grid && typeof rawSettings.grid === 'object' ? rawSettings.grid : {};
  const rawSnapFilters = rawSettings.snapFilters && typeof rawSettings.snapFilters === 'object'
    ? rawSettings.snapFilters
    : {};
  const rawView = rawDoc.view && typeof rawDoc.view === 'object' ? rawDoc.view : {};
  const rawCenter = rawView.center && typeof rawView.center === 'object' ? rawView.center : {};
  const rawMeta = rawDoc.metadata && typeof rawDoc.metadata === 'object' ? rawDoc.metadata : {};

  return {
    format: typeof rawDoc.format === 'string' ? rawDoc.format : DOCUMENT_FORMAT,
    schemaVersion: Number.isInteger(rawDoc.schemaVersion) ? rawDoc.schemaVersion : CURRENT_SCHEMA_VERSION,
    appVersion: typeof rawDoc.appVersion === 'string' ? rawDoc.appVersion : base.appVersion,
    metadata: {
      id: typeof rawMeta.id === 'string' && rawMeta.id ? rawMeta.id : base.metadata.id,
      name: typeof rawMeta.name === 'string' ? rawMeta.name : base.metadata.name,
      createdAt: typeof rawMeta.createdAt === 'string' ? rawMeta.createdAt : base.metadata.createdAt,
      updatedAt: typeof rawMeta.updatedAt === 'string' ? rawMeta.updatedAt : base.metadata.updatedAt,
      units: typeof rawMeta.units === 'string' ? rawMeta.units : base.metadata.units
    },
    view: {
      center: {
        x: Number.isFinite(rawCenter.x) ? rawCenter.x : 0,
        y: Number.isFinite(rawCenter.y) ? rawCenter.y : 0
      },
      zoom: Number.isFinite(rawView.zoom) && rawView.zoom > 0 ? rawView.zoom : 1
    },
    settings: {
      grid: {
        enabled: typeof rawGrid.enabled === 'boolean' ? rawGrid.enabled : DEFAULT_DOCUMENT_SETTINGS.grid.enabled,
        step: Number.isFinite(rawGrid.step) && rawGrid.step > 0 ? rawGrid.step : DEFAULT_DOCUMENT_SETTINGS.grid.step
      },
      ortho: typeof rawSettings.ortho === 'boolean' ? rawSettings.ortho : DEFAULT_DOCUMENT_SETTINGS.ortho,
      snapMasterEnabled: typeof rawSettings.snapMasterEnabled === 'boolean'
        ? rawSettings.snapMasterEnabled
        : DEFAULT_DOCUMENT_SETTINGS.snapMasterEnabled,
      snapFilters: {
        ...DEFAULT_SNAP_FILTERS,
        ...rawSnapFilters
      }
    },
    activeLayerId: rawDoc.activeLayerId !== undefined && rawDoc.activeLayerId !== null
      ? String(rawDoc.activeLayerId)
      : base.activeLayerId,
    layers: Array.isArray(rawDoc.layers) && rawDoc.layers.length > 0 ? rawDoc.layers : base.layers,
    assets: rawDoc.assets && typeof rawDoc.assets === 'object' && !Array.isArray(rawDoc.assets)
      ? rawDoc.assets
      : {},
    entities: Array.isArray(rawDoc.entities) ? rawDoc.entities : [],
    _unknownEntities: Array.isArray(rawDoc._unknownEntities) ? rawDoc._unknownEntities : []
  };
}
