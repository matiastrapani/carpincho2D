/**
 * services/engines/OsnapEngine.js - Motor de atracción magnética (OSNAP)
 */

import {
  resolveFromPoint,
  collectExtendedOsnapCandidates,
  getCurveQuadrantCandidates
} from './OsnapGeometryMath.js';
import {
  buildRasterContourPath, collectPrimitiveOsnapCandidates
} from './OsnapPrimitiveSolvers.js';
import {
  collectPathGeometryCandidates, collectIntersectionCandidates, collectEditingHandleCandidates
} from './OsnapPathSolvers.js';
import { CANVAS_LAYERS } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';

export class OsnapEngine {
  constructor(cadService) {
    if (!cadService) {
      throw new Error('OsnapEngine requiere una instancia válida de cadService.');
    }
    this.service = cadService;
    this.paper = cadService.paper || cadService.runtime?.paper || null;
  }

  _getPaper() {
    const p = this.paper || this.service.paper || this.service.runtime?.paper || null;
    if (!p) throw new Error('OsnapEngine requiere una instancia válida de Paper.js.');
    this.paper = p;
    return p;
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _resolveDomainEntity(entityOrItem) {
    return BaseEntity.fromItem(entityOrItem);
  }

  calculateOsnap(mousePoint, activePath = null, ignoreContext = null) {
    if (this.service.isSnapSuspendedByAlt === true) {
      return { point: mousePoint, type: null, entity: null };
    }

    const p = this._getPaper();
    const zoom = p.view.zoom;
    const snapRadius = 14 / zoom;
    const EPSILON = 0.01;
    const candidatePoints = [];
    const restrictToEntities = Array.isArray(ignoreContext?.restrictToEntities)
      ? ignoreContext.restrictToEntities
      : null;
    const isMasterEnabled = this.service.isSnapMasterEnabled || ignoreContext?.forceMasterEnabled === true;

    if (isMasterEnabled) {
      const draggedPath = ignoreContext?.path || (ignoreContext instanceof p.Path ? ignoreContext : null);
      const draggedSegment = ignoreContext?.segment || null;
      const ignoreEntities = ignoreContext?.ignoreEntities || [];
      const ignoreSegments = ignoreContext?.ignoreSegments || [];
      const ignoreHandles = ignoreContext?.ignoreHandles || [];
      const selectedPointsCoords = ignoreContext?.selectedPointsCoords || [];

      const isSelfPoint = (pt) => Boolean(pt && selectedPointsCoords.some((s) => s.getDistance(pt) < EPSILON));
      const isDynamicCurve = this._createDynamicCurveFilter(draggedPath, draggedSegment, ignoreSegments, ignoreHandles);
      const { circleTargets, ellipseTargets, snapTargets, pointTargets, rasterTargets } =
        this._collectTargetGroups(p, mousePoint, snapRadius, activePath, draggedPath, ignoreEntities, restrictToEntities, ignoreContext);

      const rasterContourMap = new Map();
      rasterTargets.forEach((raster) => {
        const contour = buildRasterContourPath(p, raster);
        if (contour) rasterContourMap.set(raster, contour);
      });

      try {
        const snapFilters = ignoreContext?.filterOverrides
          ? { ...this.service.snapFilters, ...ignoreContext.filterOverrides }
          : this.service.snapFilters;
        const intersectionPathTargets = [
          ...snapTargets,
          ...(rasterContourMap.size > 0 ? rasterContourMap.values() : [])
        ];

        candidatePoints.push(
          ...collectPrimitiveOsnapCandidates({
            paperInst: p,
            snapFilters,
            circleTargets,
            ellipseTargets,
            rasterTargets,
            pointTargets,
            rasterContourMap,
            zoom,
            snapRadius,
            mousePoint,
            isSelfPoint
          }),
          ...collectPathGeometryCandidates({
            paperInst: p,
            snapFilters,
            snapTargets,
            editingEntities: this.service.editingEntities || [],
            activePath,
            draggedPath,
            draggedSegment,
            ignoreEntities,
            ignoreSegments,
            isDynamicCurve,
            isSelfPoint,
            mousePoint,
            snapRadius
          }),
          ...collectEditingHandleCandidates({
            paperInst: p,
            snapFilters,
            editingEntities: (this.service.editingEntities || []).filter((ed) => {
              const edItem = this._resolvePaperItem(ed);
              if (draggedPath && edItem === draggedPath) return false;
              if (ignoreContext?.excludeEntity && edItem === this._resolvePaperItem(ignoreContext.excludeEntity)) return false;
              return !ignoreEntities.some((ig) => this._resolvePaperItem(ig) === edItem);
            }),
            layerManager: this.service.runtime?.layerManager || null,
            draggedPath,
            draggedSegment,
            ignoreEntities,
            ignoreSegments,
            ignoreHandles,
            isSelfPoint,
            mousePoint,
            snapRadius
          }),
          ...collectIntersectionCandidates({
            paperInst: p,
            snapFilters,
            snapTargets: intersectionPathTargets,
            circleTargets,
            ellipseTargets,
            activePath,
            draggedPath,
            isDynamicCurve,
            isSelfPoint,
            mousePoint,
            snapRadius,
            epsilon: EPSILON
          }),
          ...collectExtendedOsnapCandidates({
            paperInst: p,
            snapFilters,
            circleTargets,
            ellipseTargets,
            snapTargets,
            rasterTargets,
            mousePoint,
            snapRadius,
            fromPoint: resolveFromPoint(p, activePath, ignoreContext),
            draggedPath,
            isSelfPoint,
            isDynamicCurve,
            rasterContourMap,
            getRasterContourPath: (raster) => buildRasterContourPath(p, raster),
            osnapMode: ignoreContext?.osnapMode || null
          })
        );

        const customSnapPoints = Array.isArray(ignoreContext?.customSnapPoints)
          ? ignoreContext.customSnapPoints
          : null;
        if (customSnapPoints && customSnapPoints.length > 0) {
          customSnapPoints.forEach((item) => {
            if (!item?.point || !item.type) return;
            if (snapFilters[item.type] === false) return;
            if (isSelfPoint(item.point)) return;
            const dist = item.point.getDistance(mousePoint);
            if (dist <= snapRadius) {
              candidatePoints.push({
                point: item.point.clone(),
                type: item.type,
                entity: item.entity || null,
                dist,
                priority: Number.isFinite(item.priority) ? item.priority : 0
              });
            }
          });
        }

        const selfEndpointEntity = ignoreContext?.selfEndpointEntity || null;
        if (selfEndpointEntity) {
          const selfPaperItem = this._resolvePaperItem(selfEndpointEntity);
          const selfDomain = this._resolveDomainEntity(selfPaperItem);

          if (snapFilters.endpoint) {
            if (selfDomain?.type === 'arc') {
              [selfDomain.startPoint, selfDomain.endPoint].filter(Boolean).forEach((ep) => {
                if (isSelfPoint(ep)) return;
                const dist = ep.getDistance(mousePoint);
                if (dist <= snapRadius) {
                  candidatePoints.push({ point: ep.clone(), type: 'endpoint', entity: selfPaperItem, dist, priority: 1 });
                }
              });
            } else if (selfPaperItem.segments?.length > 0) {
              selfPaperItem.segments.forEach((seg) => {
                if (isSelfPoint(seg.point)) return;
                const dist = seg.point.getDistance(mousePoint);
                if (dist <= snapRadius) {
                  candidatePoints.push({ point: seg.point.clone(), type: 'endpoint', entity: selfPaperItem, dist, priority: 1 });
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
                    candidatePoints.push({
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
                  candidatePoints.push({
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
                candidatePoints.push(c.entity ? c : { ...c, entity: selfPaperItem });
              });
            }
          }
        }
      } finally {
        rasterContourMap.clear();
      }

      if (candidatePoints.length > 0) {
        candidatePoints.sort((a, b) => a.priority - b.priority || a.dist - b.dist);
        const best = candidatePoints[0];
        return {
          point: best.point,
          type: best.type,
          entity: best.entity || best.target || best.path || null
        };
      }
    }

    if (!restrictToEntities) {
      const gridSnap = this._resolveGridOsnap(p, mousePoint, zoom, snapRadius);
      if (gridSnap) return { ...gridSnap, entity: null };
    }

    return { point: mousePoint, type: null, entity: null };
  }

  _resolveGridOsnap(p, mousePoint, zoom, snapRadius) {
    if (this.service.snapFilters.grid !== true) return null;

    const subStep = zoom > 3 ? 4 : (zoom < 0.3 ? 100 : 20);
    const gridPoint = new p.Point(
      Math.round(mousePoint.x / subStep) * subStep,
      Math.round(mousePoint.y / subStep) * subStep
    );

    if (gridPoint.getDistance(mousePoint) <= snapRadius * 0.8) {
      return { point: gridPoint, type: 'grid' };
    }
    return null;
  }

  getRasterContourPath(raster) {
    return buildRasterContourPath(this._getPaper(), raster);
  }

  _createDynamicCurveFilter(draggedPath, draggedSegment, ignoreSegments, ignoreHandles) {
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

  _collectTargetGroups(p, mousePoint, snapRadius, activePath, draggedPath, ignoreEntities, restrictToEntities = null, ignoreContext = null) {
    const gridGroup = this.service.runtime?.gridGroup || null;
    const layerManager = this.service.runtime?.layerManager || null;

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
      ? new Set(restrictToEntities.map((e) => this._resolvePaperItem(e)).filter(Boolean))
      : null;
    const excludedPaper = this._resolvePaperItem(ignoreContext?.excludeEntity);
    const ignoredSet = ignoreEntities.length > 0
      ? new Set(ignoreEntities.map((e) => this._resolvePaperItem(e)).filter(Boolean))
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

    for (const rawEnt of this.service.entities) {
      const ent = this._resolvePaperItem(rawEnt);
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

    const activePaperItem = this._resolvePaperItem(activePath);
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
}