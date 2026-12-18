/**
 * services/engines/PolyCurveExplodeEngine.js
 * Motor geométrico puro para descomponer entidades compuestas (Explode)
 * o convertir entidades a curvas Bézier libres (Convert).
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { LineEntity } from '../../../entities/LineEntity.js';
import { BezierEntity } from '../../../entities/BezierEntity.js';

const TYPE_LABEL_MAP = {
  line: 'Línea',
  polyline: 'Polilínea',
  arc: 'Arco',
  elliptical_arc: 'Arco de elipse',
  spline: 'Spline',
  bspline: 'B-Spline',
  bezier: 'Bézier',
  polycurve: 'Policurva',
  rectangle: 'Rectángulo'
};

export class PolyCurveExplodeEngine {
  static canEntityExplode(rawEntity) {
    const domain = BaseEntity.fromItem(rawEntity);
    if (!domain || domain.isPointEntity || domain.isLocked || !domain.isVisible) return false;
    if (domain.type === 'polycurve' || domain.type === 'polyline' || domain.type === 'rectangle') {
      return true;
    }
    const item = BaseEntity.toPaperItem(domain);
    if (!item || item.className === 'Raster' || item.data?.isImageEntity) return false;
    if (domain.type === 'circle' || domain.type === 'ellipse') return false;
    if (domain.type === 'bspline' || item.data?.isBSpline) {
      const multi = domain._findInteriorMultipleKnots?.() || [];
      return multi.length > 0;
    }
    const curves = item.curves;
    return Array.isArray(curves) && curves.length >= 1;
  }

  static canEntityConvert(rawEntity) {
    const domain = BaseEntity.fromItem(rawEntity);
    if (!domain || domain.isPointEntity || domain.isLocked || !domain.isVisible) return false;
    const item = BaseEntity.toPaperItem(domain);
    if (!item || item.className === 'Raster' || item.data?.isImageEntity) return false;
    return true;
  }

  static buildExplodedGroups(rawEntities, {
    paper,
    layerManager = null,
    mode = 'explode',
    nameGenerator = null
  } = {}) {
    if (!paper) throw new Error('PolyCurveExplodeEngine.buildExplodedGroups requiere paper.');

    const groups = [];
    const seenPaper = new Set();

    for (const raw of rawEntities || []) {
      const domain = BaseEntity.fromItem(raw);
      const paperItem = BaseEntity.toPaperItem(domain);
      if (!domain || !paperItem || seenPaper.has(paperItem)) continue;
      seenPaper.add(paperItem);

      let resultEntities = [];

      if (mode === 'convert') {
        if (!PolyCurveExplodeEngine.canEntityConvert(domain)) continue;
        const bezierPath = domain.toBezierEntity?.({ paper, layerManager });
        if (!bezierPath) continue;
        const bezierDomain = new BezierEntity(bezierPath, {
          paper,
          layerManager,
          layerId: domain.layerId
        });
        resultEntities = [bezierDomain];
      } else {
        if (!PolyCurveExplodeEngine.canEntityExplode(domain)) continue;
        const exploded = domain.explode?.({
          paper,
          layerManager,
          layerId: domain.layerId,
          LineEntityClass: LineEntity,
          BezierEntityClass: BezierEntity
        });
        if (!Array.isArray(exploded) || exploded.length === 0) continue;
        resultEntities = exploded;
      }

      resultEntities.forEach((ent) => {
        const baseLabel = TYPE_LABEL_MAP[ent.type] || 'Curva';
        ent.name = typeof nameGenerator === 'function'
          ? nameGenerator(baseLabel)
          : baseLabel;
      });

      groups.push({
        sourceEntity: domain,
        resultEntities
      });
    }

    return { groups };
  }
}