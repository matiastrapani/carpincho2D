import { CANVAS_LAYERS, DEFAULT_LAYER_ID } from '../config/cadConstants.js';

export function populateEntities(cadService) {
  if (!cadService || !cadService.runtime) {
    throw new Error('populateEntities requiere una instancia válida de cadService con runtime inicializado.');
  }

  const runtime = cadService.runtime;
  const paperInstance = runtime.paper || cadService.paper;
  if (!paperInstance) {
    throw new Error('Instancia de Paper.js no disponible en cadService.runtime.');
  }

  const { layerManager, selectionRenderer } = runtime;
  if (!layerManager || !selectionRenderer) {
    throw new Error('layerManager y selectionRenderer son obligatorios en cadService.runtime.');
  }

  const project = paperInstance.project;
  const pointsLayer = runtime.pointsLayer || project?.layers?.[CANVAS_LAYERS.POINTS];
  if (!pointsLayer) {
    throw new Error('pointsLayer no está disponible en el proyecto Paper.js.');
  }

  const registerDemoEntity = (entity, baseName) => {
    if (!entity || !cadService.registerEntity(entity)) return;

    const paperItem = entity.paperItem || entity;
    const domainEntity = paperItem.data?.entity || (entity.paperItem ? entity : null);
    if (!paperItem.data) paperItem.data = {};

    if (baseName && typeof runtime.generateNextEntityName === 'function') {
      const entityName = runtime.generateNextEntityName(baseName);
      if (domainEntity) domainEntity.name = entityName;
      paperItem.data.name = entityName;
    }

    layerManager.assignEntityToLayer(paperItem, DEFAULT_LAYER_ID);
  };

  const rect = cadService.createPathEntity([
    new paperInstance.Point(-180, -120),
    new paperInstance.Point(-60, -120),
    new paperInstance.Point(-60, -40),
    new paperInstance.Point(-180, -40)
  ], {
    closed: true,
    isDynamic: true,
    baseWidth: 2
  });
  if (rect) {
    rect.strokeColor = '#00e5ff';
    rect.data = {
      ...(rect.data || {}),
      layerId: DEFAULT_LAYER_ID,
      colorByLayer: true,
      widthByLayer: false,
      baseStrokeWidth: 2,
      isDynamicStroke: true
    };
    registerDemoEntity(rect, 'Rectángulo');
  }

  const polyPoints = Array.from({ length: 6 }, (_, i) => {
    const angle = (i * Math.PI) / 3;
    return new paperInstance.Point(150 + 50 * Math.cos(angle), -80 + 50 * Math.sin(angle));
  });
  const poly = cadService.createPathEntity(polyPoints, {
    closed: true,
    isDynamic: true,
    baseWidth: 2
  });
  if (poly) {
    poly.strokeColor = '#f59e0b';
    poly.data = {
      ...(poly.data || {}),
      layerId: DEFAULT_LAYER_ID,
      colorByLayer: false,
      origStrokeColor: '#f59e0b',
      widthByLayer: false,
      baseStrokeWidth: 2,
      isDynamicStroke: true
    };
    registerDemoEntity(poly, 'Polígono');
  }

  const curve = cadService.createPathEntity([
    { point: new paperInstance.Point(-120, 100), handleOut: new paperInstance.Point(40, -60) },
    { point: new paperInstance.Point(0, 180), handleIn: new paperInstance.Point(-40, 0), handleOut: new paperInstance.Point(40, 0) },
    { point: new paperInstance.Point(140, 100), handleIn: new paperInstance.Point(-40, 50) }
  ], {
    isBezier: true,
    isDynamic: true,
    baseWidth: 2.5
  });
  if (curve) {
    curve.strokeColor = '#10b981';
    curve.data = {
      ...(curve.data || {}),
      layerId: DEFAULT_LAYER_ID,
      colorByLayer: false,
      origStrokeColor: '#10b981',
      widthByLayer: false,
      baseStrokeWidth: 2.5,
      isDynamicStroke: true
    };
    registerDemoEntity(curve, 'Curva');
  }

  const pt1 = cadService.createPointEntity(new paperInstance.Point(-120, -120), {
    layerId: DEFAULT_LAYER_ID,
    colorByLayer: true
  });
  registerDemoEntity(pt1, 'Punto');

  const pt2 = cadService.createPointEntity(new paperInstance.Point(-60, -120), {
    layerId: DEFAULT_LAYER_ID,
    colorByLayer: true
  });
  registerDemoEntity(pt2, 'Punto');

  layerManager.syncZOrder();
  selectionRenderer.updateEntitiesStroke();
}