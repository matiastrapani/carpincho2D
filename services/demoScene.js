import { CANVAS_LAYERS, DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { BaseEntity } from '../entities/BaseEntity.js';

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

    const domainEntity = BaseEntity.from(entity);
    const paperItem = BaseEntity.unwrap(domainEntity);
    if (!paperItem.data) paperItem.data = {};

    if (baseName && typeof runtime.generateNextEntityName === 'function') {
      const entityName = runtime.generateNextEntityName(baseName);
      domainEntity.name = entityName;
      paperItem.data.name = entityName;
    }

    layerManager.assignEntityToLayer(paperItem, DEFAULT_LAYER_ID);
  };

  const rect = new paperInstance.Path.Rectangle({
    point: [-180, -120],
    size: [120, 80],
    strokeColor: '#00e5ff',
    strokeWidth: 2,
    insert: false
  });
  rect.data = {
    layerId: DEFAULT_LAYER_ID,
    colorByLayer: true,
    widthByLayer: false,
    baseStrokeWidth: 2,
    isDynamicStroke: true
  };
  registerDemoEntity(rect, 'Rectángulo');

  const poly = new paperInstance.Path.RegularPolygon({
    center: [150, -80],
    sides: 6,
    radius: 50,
    strokeColor: '#f59e0b',
    strokeWidth: 2,
    insert: false
  });
  poly.data = {
    layerId: DEFAULT_LAYER_ID,
    colorByLayer: false,
    origStrokeColor: '#f59e0b',
    widthByLayer: false,
    baseStrokeWidth: 2,
    isDynamicStroke: true
  };
  registerDemoEntity(poly, 'Polígono');

  const curve = new paperInstance.Path({
    segments: [
      [new paperInstance.Point(-120, 100), null, new paperInstance.Point(40, -60)],
      [new paperInstance.Point(0, 180), new paperInstance.Point(-40, 0), new paperInstance.Point(40, 0)],
      [new paperInstance.Point(140, 100), new paperInstance.Point(-40, 50), null]
    ],
    strokeColor: '#10b981',
    strokeWidth: 2.5,
    insert: false
  });
  curve.data = {
    layerId: DEFAULT_LAYER_ID,
    colorByLayer: false,
    origStrokeColor: '#10b981',
    widthByLayer: false,
    baseStrokeWidth: 2.5,
    isDynamicStroke: true
  };
  registerDemoEntity(curve, 'Curva');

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