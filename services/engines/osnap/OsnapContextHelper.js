/**
 * services/engines/osnap/OsnapContextHelper.js
 * Filtrado de curvas dinámicas, clasificación de targets y candidatos especiales para OsnapEngine.
 */

import { CANVAS_LAYERS } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import { getCurveQuadrantCandidates } from './OsnapGeometryMath.js';

export function createDynamicCurveFilter(draggedPath, draggedSegment, ignoreSegments, ignoreHandles) {
  return (curve) => {
    if (!curve) return false;
    const seg1 = curve.segment1;
    const seg2 = curve.segment2;

    if (draggedPath && draggedSegment && (seg1 === draggedSegment || seg2 === draggedSegment)) {
      return true;
    }
    if (ignoreSegments.includes(seg1) || ignoreSegments.includes(seg2)) {
      return true;
    }
    return ignoreHandles.some((h) =>
      (h.segment === seg1 && h.type === 'handleOut') ||
      (h.segment === seg2 && h.type === 'handleIn')
    );
  };
}

export function collectTargetGroups(
  service,
  p,
  mousePoint,
  snapRadius,
  activePath,
  draggedPath,
  ignoreEntities,
  restrictToEntities = null,
  ignoreContext = null
) {
  const gridGroup = service.runtime?.gridGroup || null;
  const layerManager = service.runtime?.layerManager || null;

  const isValidSnapEntity = (ent) => {
    if (!ent || ent.visible === false || ent.clipMask || ent.data?.isClipMask) return false;
    if (ent.data?.isGrid || ent.data?.isAuxiliary || ent.data?.isHandle) return false;
    if (ent.layer && ent.layer.name === CANVAS_LAYERS.HUD) return false;
    if (gridGroup && (ent === gridGroup || ent.isDescendant(gridGroup))) return false;
    if (layerManager && !layerManager.isEntityVisible(ent)) return false;

    const isRaster = ent instanceof p.Raster || ent.className === 'Raster' || ent.data?.isImageEntity;
    if (!isRaster) {
      const hasStroke = ent.strokeColor && ent.strokeColor.alpha > 0;
      const hasFill = ent.fillColor && ent.fillColor.alpha > 0;
      if (!hasStroke && !hasFill) return false;
    }
    return true;
  };

  const snapBox = new p.Rectangle(
    mousePoint.subtract(new p.Point(snapRadius, snapRadius)),
    new p.Size(snapRadius * 2, snapRadius * 2)
  );

  const restrictedSet = restrictToEntities
    ? new Set(restrictToEntities.map((e) => BaseEntity.toPaperItem(e)).filter(Boolean))
    : null;
  const excludedPaper = BaseEntity.toPaperItem(ignoreContext?.excludeEntity);
  const ignoredSet = ignoreEntities.length > 0
    ? new Set(ignoreEntities.map((e) => BaseEntity.toPaperItem(e)).filter(Boolean))
    : null;

  const canEvaluate = (ent) => {
    if (restrictedSet && !restrictedSet.has(ent)) return false;
    if (draggedPath && ent === draggedPath) return false;
    if (excludedPaper && ent === excludedPaper) return false;
    if (ignoredSet && ignoredSet.has(ent)) return false;
    const centerPt = ent.data?.centerPt || ent.data?.entity?.center || ent.data?.entity?.position;
    if (centerPt && centerPt.getDistance(mousePoint) <= snapRadius) {
      return true;
    }
    return Boolean(ent.bounds && ent.bounds.intersects(snapBox));
  };

  const circleTargets = [];
  const ellipseTargets = [];
  const snapTargets = [];
  const pointTargets = [];
  const rasterTargets = [];

  for (const rawEnt of service.entities) {
    const ent = BaseEntity.toPaperItem(rawEnt);
    if (!isValidSnapEntity(ent) || !canEvaluate(ent)) continue;

    const domainType = ent.data?.entity?.type;
    if (domainType === 'circle' || ent.data?.isCircleEntity || domainType === 'arc' || ent.data?.isArcEntity) {
      circleTargets.push(ent);
    } else if (domainType === 'ellipse' || ent.data?.isEllipseEntity || domainType === 'elliptical_arc' || ent.data?.isEllipticalArcEntity) {
      ellipseTargets.push(ent);
    } else if (domainType === 'point' || ent.data?.isPointEntity) {
      pointTargets.push(ent);
    } else if (ent instanceof p.Raster || ent.className === 'Raster' || ent.data?.isImageEntity) {
      rasterTargets.push(ent);
    } else if (ent instanceof p.Path) {
      snapTargets.push(ent);
    }
  }

  const activePaperItem = BaseEntity.toPaperItem(activePath);
  if (
    !restrictToEntities &&
    activePaperItem instanceof p.Path &&
    (!excludedPaper || activePaperItem !== excludedPaper) &&
    (!ignoredSet || !ignoredSet.has(activePaperItem)) &&
    activePaperItem.segments?.length > 0 &&
    activePaperItem.data?.entity?.type !== 'circle' &&
    !activePaperItem.data?.isCircleEntity &&
    activePaperItem.data?.entity?.type !== 'arc' &&
    !activePaperItem.data?.isArcEntity &&
    activePaperItem.data?.entity?.type !== 'ellipse' &&
    !activePaperItem.data?.isEllipseEntity &&
    activePaperItem.data?.entity?.type !== 'elliptical_arc' &&
    !activePaperItem.data?.isEllipticalArcEntity
  ) {
    if (!activePaperItem.clipMask && !snapTargets.includes(activePaperItem)) {
      snapTargets.push(activePaperItem);
    }
  }

  return { circleTargets, ellipseTargets, snapTargets, pointTargets, rasterTargets };
}

export function collectCustomSnapCandidates(customSnapPoints, snapFilters, isSelfPoint, mousePoint, snapRadius) {
  if (!Array.isArray(customSnapPoints) || customSnapPoints.length === 0) return [];
  const results = [];
  customSnapPoints.forEach((item) => {
    if (!item?.point || !item.type) return;
    if (snapFilters[item.type] === false) return;
    if (isSelfPoint(item.point)) return;
    const dist = item.point.getDistance(mousePoint);
    if (dist <= snapRadius) {
      results.push({
        point: item.point.clone(),
        type: item.type,
        entity: item.entity || null,
        dist,
        priority: Number.isFinite(item.priority) ? item.priority : 0
      });
    }
  });
  return results;
}

export function collectSelfEndpointCandidates(p, selfEndpointEntity, snapFilters, isSelfPoint, mousePoint, snapRadius) {
  if (!selfEndpointEntity) return [];
  const selfPaperItem = BaseEntity.toPaperItem(selfEndpointEntity);
  const selfDomain = BaseEntity.fromItem(selfPaperItem);
  const results = [];

  if (snapFilters.endpoint) {
    if (selfDomain?.type === 'arc') {
      [selfDomain.startPoint, selfDomain.endPoint].filter(Boolean).forEach((ep) => {
        if (isSelfPoint(ep)) return;
        const dist = ep.getDistance(mousePoint);
        if (dist <= snapRadius) {
          results.push({ point: ep.clone(), type: 'endpoint', entity: selfPaperItem, dist, priority: 1 });
        }
      });
    } else if (selfPaperItem.segments?.length > 0) {
      selfPaperItem.segments.forEach((seg) => {
        if (isSelfPoint(seg.point)) return;
        const dist = seg.point.getDistance(mousePoint);
        if (dist <= snapRadius) {
          results.push({ point: seg.point.clone(), type: 'endpoint', entity: selfPaperItem, dist, priority: 1 });
        }
      });
    }
  }

  if (snapFilters.quadrant) {
    if (selfDomain?.type === 'ellipse' && typeof selfDomain.getGrips === 'function') {
      const rawGrips = selfDomain.getGrips();
      const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
      grips
        .filter((g) => g && g.id !== 'center' && g.point)
        .forEach((g) => {
          if (isSelfPoint(g.point)) return;
          const dist = g.point.getDistance(mousePoint);
          if (dist <= snapRadius) {
            results.push({
              point: g.point.clone(),
              type: 'quadrant',
              entity: selfPaperItem,
              dist,
              priority: 2
            });
          }
        });
    } else if (selfDomain?.type === 'circle' && typeof selfDomain.getQuadrants === 'function') {
      selfDomain.getQuadrants().forEach((qPt) => {
        if (isSelfPoint(qPt)) return;
        const dist = qPt.getDistance(mousePoint);
        if (dist <= snapRadius) {
          results.push({
            point: qPt.clone(),
            type: 'quadrant',
            entity: selfPaperItem,
            dist,
            priority: 2
          });
        }
      });
    } else if (selfPaperItem instanceof p.Path) {
      const quadCandidates = getCurveQuadrantCandidates(
        p,
        selfPaperItem,
        mousePoint,
        snapRadius,
        isSelfPoint,
        () => false
      );
      quadCandidates.forEach((c) => {
        results.push(c.entity ? c : { ...c, entity: selfPaperItem });
      });
    }
  }

  return results;
}
