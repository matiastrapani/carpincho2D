/**
 * services/engines/osnap/OsnapEngine.js - Motor de atracción magnética (OSNAP)
 */

import {
  resolveFromPoint,
  collectExtendedOsnapCandidates
} from './OsnapGeometryMath.js';
import {
  buildRasterContourPath, collectPrimitiveOsnapCandidates
} from './OsnapPrimitiveSolvers.js';
import {
  collectPathGeometryCandidates, collectIntersectionCandidates, collectEditingHandleCandidates
} from './OsnapPathSolvers.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import {
  createDynamicCurveFilter,
  collectTargetGroups,
  collectCustomSnapCandidates,
  collectSelfEndpointCandidates
} from './OsnapContextHelper.js';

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

        candidatePoints.push(
          ...collectCustomSnapCandidates(
            ignoreContext?.customSnapPoints,
            snapFilters,
            isSelfPoint,
            mousePoint,
            snapRadius
          ),
          ...collectSelfEndpointCandidates(
            p,
            ignoreContext?.selfEndpointEntity || null,
            snapFilters,
            isSelfPoint,
            mousePoint,
            snapRadius
          )
        );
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
    return createDynamicCurveFilter(draggedPath, draggedSegment, ignoreSegments, ignoreHandles);
  }

  _collectTargetGroups(p, mousePoint, snapRadius, activePath, draggedPath, ignoreEntities, restrictToEntities = null, ignoreContext = null) {
    return collectTargetGroups(
      this.service,
      p,
      mousePoint,
      snapRadius,
      activePath,
      draggedPath,
      ignoreEntities,
      restrictToEntities,
      ignoreContext
    );
  }
}