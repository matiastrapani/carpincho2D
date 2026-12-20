/**
 * tools/select/EditModeMenuResolver.js - Detección, prioridad y menú de superposición en modo edición
 */

import { CAD_THEME } from '../../../config/cadTheme.js';

export class EditModeMenuResolver {
  constructor(cadService, cadRuntime, handleModule, segmentEditHandler, selectionMenuHandler, parametricHandler = null) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.handleModule = handleModule;
    this.segmentEditHandler = segmentEditHandler;
    this.selectionMenuHandler = selectionMenuHandler;
    this.parametricHandler = parametricHandler;
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  _containsEntity(list, paperItem) {
    if (!Array.isArray(list) || !paperItem) return false;
    return list.some((entry) => entry === paperItem || entry?.paperItem === paperItem);
  }

  _resolveDomainEntity(entity) {
    if (!entity) return null;
    return entity.data?.entity || (entity.paperItem ? entity : null);
  }

  _getEntityName(entity) {
    if (!entity) return 'Entidad';
    const domainEntity = entity.data?.entity || (entity.paperItem ? entity : null);
    const resolvedName = domainEntity?.name || entity.name || entity.data?.name;
    if (resolvedName) return resolvedName;

    const paperInst = this._getPaper();
    if (entity.data?.isPointEntity) return 'Punto';
    if (entity.data?.isCircleEntity) return 'Círculo';
    if (domainEntity?.type === 'arc' || entity.data?.isArcEntity) return 'Arco';
    if (domainEntity?.type === 'ellipse' || entity.data?.isEllipseEntity) return 'Elipse';
    if (domainEntity?.type === 'bspline' || entity.data?.isBSpline) return 'B-Spline';
    if (domainEntity?.type === 'rectangle') return 'Rectángulo';
    if (paperInst && entity instanceof paperInst.CompoundPath) return 'Trazado compuesto';
    if (paperInst && entity instanceof paperInst.Path) {
      return entity.segments?.length === 2 && !entity.closed ? 'Línea' : 'Curva';
    }
    return 'Entidad';
  }

  _getEntityColor(entity) {
    const layerId = String(entity?.data?.layerId || '0');
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    return this.runtime.propertyManager?.getResolvedColor(entity)
      || layer?.color
      || entity?.strokeColor?.toCSS?.(true)
      || CAD_THEME.handles?.anchorStrokeSelected
      || '#aaff00';
  }

  _collectCurveCandidates(point, tolerance) {
    const paperInst = this._getPaper();
    if (!paperInst) return [];

    const candidates = [];

    for (const rawEnt of this.service.editingEntities) {
      const ent = rawEnt?.paperItem || rawEnt;
      if (!ent || ent.visible === false) continue;
      const domain = this._resolveDomainEntity(ent);
      if (domain?.usesCenterTransform?.()) continue;
      if (domain?.type === 'bspline' || ent.data?.isBSpline) continue;
      if (this._containsEntity(this.service.selectedEntities, ent)) continue;
      if (!(ent instanceof paperInst.Path) || !ent.curves || ent.data?.isPointEntity) continue;
      if (ent.bounds && !ent.bounds.expand(tolerance * 2).contains(point)) continue;

      const entityName = this._getEntityName(ent);
      const color = this._getEntityColor(ent);
      const isRect = domain?.type === 'rectangle';

      if (isRect && typeof domain.isAffineRectangle === 'function' && domain.isAffineRectangle()) {
        const corners = domain.corners;
        const getCornerSeg = (idx) => domain.getRepresentativeSegmentForCorner(idx);

        for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
          const pA = corners[edgeIdx];
          const pB = corners[(edgeIdx + 1) % 4];
          const tempLine = new paperInst.Path.Line({ from: pA, to: pB, insert: false });
          const nearestPt = tempLine.getNearestPoint(point);
          tempLine.remove();
          const dist = nearestPt ? nearestPt.getDistance(point) : Infinity;
          if (dist > tolerance) continue;

          const s1 = getCornerSeg(edgeIdx);
          const s2 = getCornerSeg((edgeIdx + 1) % 4);
          const isSelected = Boolean(s1 && s2 && this.service.selectedSegments?.includes(s1) && this.service.selectedSegments?.includes(s2));
          const virtualCurve = {
            isVirtualRectEdge: true,
            path: ent,
            entity: ent,
            edgeIndex: edgeIdx,
            segment1: s1,
            segment2: s2,
            getNearestPoint: (pt) => {
              const l = new paperInst.Path.Line({ from: pA, to: pB, insert: false });
              const np = l.getNearestPoint(pt);
              l.remove();
              return np || pA.add(pB).multiply(0.5);
            }
          };

          candidates.push({
            kind: 'curve',
            curve: virtualCurve,
            entity: ent,
            label: `Arista ${edgeIdx + 1}–${((edgeIdx + 1) % 4) + 1}`,
            sublabel: entityName,
            color,
            isSelected,
            distance: dist,
            onPreview: () => {
              this.runtime.hoveredParametricGrip = null;
              this.runtime.hoveredHandle = null;
              this.runtime.hoveredCurve = virtualCurve;
              this.runtime.selectionRenderer?.renderBezierHandles?.();
            }
          });
        }
        continue;
      }

      for (const curve of ent.curves) {
        const loc = curve.getNearestLocation(point);
        if (!loc?.point) continue;

        const dist = loc.point.getDistance(point);
        if (dist > tolerance) continue;

        const s1 = (curve.segment1?.index ?? 0) + 1;
        const s2 = (curve.segment2?.index ?? 0) + 1;
        const isSelected = typeof this.service.isSelectedCurve === 'function'
          ? Boolean(this.service.isSelectedCurve(curve))
          : false;

        candidates.push({
          kind: 'curve',
          curve,
          entity: ent,
          label: isRect ? `Arista ${s1}–${s2}` : `Segmento ${s1}–${s2}`,
          sublabel: entityName,
          color,
          isSelected,
          distance: dist,
          onPreview: () => {
            this.runtime.hoveredParametricGrip = null;
            this.runtime.hoveredHandle = null;
            this.runtime.hoveredCurve = curve;
            this.runtime.selectionRenderer?.renderBezierHandles?.();
          }
        });
      }
    }

    candidates.sort((a, b) => a.distance - b.distance);
    return candidates;
  }

  _formatParametricGripLabel(domainEntity, gripId, isEdge) {
    if (isEdge && domainEntity?.type === 'bspline' && typeof gripId === 'string' && gripId.startsWith('edge_')) {
      const idx = Number(gripId.slice(5));
      const total = Array.isArray(domainEntity.controlPoints) ? domainEntity.controlPoints.length : 0;
      const nextIdx = total > 0 ? ((idx + 1) % total) : (idx + 1);
      return Number.isInteger(idx) ? `Segmento ${idx + 1}–${nextIdx + 1}` : 'Segmento';
    }
    if (isEdge) {
      if (domainEntity?.type === 'ellipse') return 'Contorno de elipse';
      return domainEntity?.type === 'arc' ? 'Borde de arco' : 'Contorno';
    }
    if (typeof gripId === 'string' && gripId.startsWith('cp_')) {
      const idx = Number(gripId.slice(3));
      return Number.isInteger(idx) ? `Punto de control ${idx + 1}` : 'Punto de control';
    }
    const labels = {
      center: 'Centro',
      n: 'Cuadrante Norte',
      s: 'Cuadrante Sur',
      e: 'Cuadrante Este',
      w: 'Cuadrante Oeste',
      start: 'Extremo inicio',
      end: 'Extremo fin',
      mid: 'Punto medio',
      nw: 'Esquina superior izquierda',
      ne: 'Esquina superior derecha',
      se: 'Esquina inferior derecha',
      sw: 'Esquina inferior izquierda'
    };
    return labels[gripId] || 'Tirador paramétrico';
  }

  _collectParametricCandidates(point) {
    if (!this.parametricHandler || typeof this.parametricHandler.hitTestAll !== 'function') {
      return [];
    }

    const rawHits = this.parametricHandler.hitTestAll(point);
    const candidates = [];

    for (const res of rawHits) {
      const data = res?.item?.data;
      if (!data || !data.entity) continue;

      const domainEntity = this._resolveDomainEntity(data.entity) || data.entity;
      const paperItem = domainEntity?.paperItem || data.entity;
      const isEdge = Boolean(data.isParametricEdge);
      const gripId = data.gripId || (isEdge ? 'edge' : 'grip');
      const nearestPt = res.point || res.item?.getNearestPoint?.(point) || res.item?.position;
      const dist = nearestPt ? nearestPt.getDistance(point) : 0;
      const isBSplineEdge = Boolean(isEdge && data.isBSplineEdge && Array.isArray(data.cpIndices));
      const isSelected = isBSplineEdge
        ? data.cpIndices.every((idx) => Boolean(this.service.isSelectedParametricGrip?.(domainEntity, `cp_${idx}`)))
        : (
            !isEdge && typeof this.service.isSelectedParametricGrip === 'function'
              ? Boolean(this.service.isSelectedParametricGrip(domainEntity, gripId))
              : false
          );

      candidates.push({
        kind: isEdge ? 'parametricEdge' : 'parametricGrip',
        parametricHit: res,
        entity: paperItem,
        domainEntity,
        gripId,
        label: this._formatParametricGripLabel(domainEntity, gripId, isEdge),
        sublabel: this._getEntityName(paperItem),
        color: this._getEntityColor(paperItem),
        isSelected,
        distance: dist,
        onPreview: () => {
          this.runtime.hoveredCurve = null;
          this.runtime.hoveredHandle = null;
          this.runtime.hoveredParametricGrip = { entity: data.entity, gripId };
          this.runtime.selectionRenderer?.renderBezierHandles?.();
        }
      });
    }

    return candidates;
  }

  getCandidates(point, tolerance) {
    if (!this.service.editingEntities || this.service.editingEntities.length === 0) {
      return [];
    }

    // 1. Prioridad absoluta: nodos, manijas Bézier y tiradores paramétricos de punto
    const handleCandidates = this._collectHandleCandidates(point, tolerance);
    const parametricCandidates = this._collectParametricCandidates(point);
    const parametricPointGrips = parametricCandidates.filter((c) => c.kind === 'parametricGrip');
    const parametricEdges = parametricCandidates.filter((c) => c.kind === 'parametricEdge');

    const pointLevelCandidates = [...handleCandidates, ...parametricPointGrips];
    if (pointLevelCandidates.length > 0) {
      pointLevelCandidates.sort((a, b) => a.distance - b.distance);

      // Evitar menú de colisión innecesario entre un tirador de radio de esquina y el vértice de su propio rectángulo
      const top = pointLevelCandidates[0];
      const isRectRadiusGrip = Boolean(top?.parametricHit?.item?.data?.isRectCornerRadiusGrip);
      const maxDirectRadiusDist = tolerance * 0.65;
      if (isRectRadiusGrip && top.distance <= maxDirectRadiusDist) {
        const nonSiblingCandidates = pointLevelCandidates.filter(
          (c) => c !== top && !(c.kind === 'anchor' && c.entity === top.entity)
        );
        if (nonSiblingCandidates.length === 0) {
          return [top];
        }
      }

      return pointLevelCandidates;
    }

    // 2. Segundo nivel: aristas, segmentos y contornos paramétricos en modo edición
    const edgeLevelCandidates = [...this._collectCurveCandidates(point, tolerance), ...parametricEdges];
    edgeLevelCandidates.sort((a, b) => a.distance - b.distance);
    return edgeLevelCandidates;
  }

  _buildHandleCandidate(res, point) {
    const data = res?.item?.data;
    const seg = data?.segment;
    const parentPath = seg?.path;
    if (!data || !seg || !parentPath) return null;

    let kind = 'handle';
    if (data.type === 'anchor') kind = 'anchor';
    else if (data.type === 'arm') kind = 'arm';

    let dist = Infinity;
    if (data.type === 'arm') {
      const nearestPt = res.point || res.item?.getNearestPoint?.(point);
      dist = nearestPt ? nearestPt.getDistance(point) : seg.point.getDistance(point);
    } else {
      const targetPt = data.type === 'handleIn'
        ? seg.point.add(seg.handleIn)
        : (data.type === 'handleOut' ? seg.point.add(seg.handleOut) : seg.point);
      dist = targetPt.getDistance(point);
    }

    const domain = this._resolveDomainEntity(parentPath);
    const isAffineRect = Boolean(domain?.type === 'rectangle' && domain?.isAffineRectangle?.());
    const rectCornerIdx = isAffineRect
      ? (Number.isInteger(data.cornerIndex) ? data.cornerIndex : domain.getSegmentCornerIndex(seg))
      : -1;
    const segNumber = rectCornerIdx >= 0 ? (rectCornerIdx + 1) : ((seg.index ?? 0) + 1);
    const entityName = this._getEntityName(parentPath);
    const color = this._getEntityColor(parentPath);

    let label = isAffineRect ? `Vértice ${segNumber}` : `Nodo ${segNumber}`;
    if (data.type === 'handleIn') {
      label = `Tirador entrada (Nodo ${segNumber})`;
    } else if (data.type === 'handleOut') {
      label = `Tirador salida (Nodo ${segNumber})`;
    } else if (data.type === 'arm') {
      const armDir = data.handleType === 'handleIn' ? 'entrada' : 'salida';
      label = `Brazo ${armDir} (Nodo ${segNumber})`;
    }

    let isSelected = false;
    if (data.type === 'anchor') {
      isSelected = Boolean(this.service.selectedSegments?.includes(seg));
    } else if (data.type === 'arm') {
      isSelected = Boolean(
        this.service.selectedSegments?.includes(seg) &&
        this.service.isSelectedHandle?.(seg, data.handleType)
      );
    } else {
      isSelected = Boolean(this.service.isSelectedHandle?.(seg, data.type));
    }

    return {
      kind,
      handleData: data,
      segment: seg,
      entity: parentPath,
      label,
      sublabel: entityName,
      color,
      isSelected,
      distance: dist,
      onPreview: () => {
        this.runtime.hoveredParametricGrip = null;
        this.runtime.hoveredCurve = null;
        this.runtime.hoveredHandle = data;
        this.runtime.selectionRenderer?.renderBezierHandles?.();
      }
    };
  }

  _collectHandleCandidates(point, tolerance) {
    const group = this.runtime?.controlHandlesGroup;
    if (!group) return [];

    const options = {
      fill: true,
      stroke: true,
      segments: true,
      tolerance,
      match: (res) => {
        const data = res.item?.data;
        if (!data || !data.segment) return false;

        const parentPath = data.segment.path;
        if (!parentPath || !this._containsEntity(this.service.editingEntities, parentPath)) return false;
        if (this._containsEntity(this.service.selectedEntities, parentPath)) return false;
        return true;
      }
    };

    const rawHits = typeof group.hitTestAll === 'function'
      ? group.hitTestAll(point, options)
      : [group.hitTest(point, options)].filter(Boolean);

    const uniqueMap = new Map();

    for (const res of rawHits) {
      const data = res?.item?.data;
      const seg = data?.segment;
      const parentPath = seg?.path;
      if (!data || !seg || !parentPath) continue;

      const key = `${data.type}:${data.handleType || ''}:${parentPath.id}:${seg.index}`;
      if (uniqueMap.has(key)) continue;

      const candidate = this._buildHandleCandidate(res, point);
      if (candidate) {
        uniqueMap.set(key, candidate);
      }
    }

    let candidates = Array.from(uniqueMap.values());
    candidates = candidates.filter((c) => {
      if (c.kind === 'anchor') return true;
      const isSpline = Boolean(c.entity?.data?.isSpline || this._resolveDomainEntity(c.entity)?.type === 'spline');
      return !isSpline;
    });
    const hasPointControl = candidates.some((c) => c.kind === 'anchor' || c.kind === 'handle');
    if (hasPointControl) {
      candidates = candidates.filter((c) => c.kind !== 'arm');
    }

    const priority = { anchor: 0, handle: 1, arm: 2 };
    candidates.sort((a, b) => {
      const pA = priority[a.kind] ?? 3;
      const pB = priority[b.kind] ?? 3;
      if (pA !== pB) return pA - pB;
      return a.distance - b.distance;
    });

    return candidates;
  }

  _activateCandidateWithDrag(candidate, point, isShift, nativeEvent) {
    if (candidate.kind === 'parametricGrip' || candidate.kind === 'parametricEdge') {
      const mockEvent = { point, event: nativeEvent };
      this.parametricHandler?.onMouseDown(mockEvent, candidate.parametricHit);
      return this.parametricHandler;
    }
    if (candidate.kind === 'anchor' || candidate.kind === 'handle' || candidate.kind === 'arm') {
      this.handleModule.selectAndPrepareDrag(candidate.handleData, point, isShift, true, nativeEvent);
      return this.handleModule;
    }
    if (candidate.kind === 'curve') {
      this.segmentEditHandler.selectCurveAndPrepareDrag(candidate.curve, point, isShift, true, nativeEvent);
    }
    return null;
  }

  applyChoice(chosenHit, point, isShift) {
    if (!chosenHit) return;

    if (chosenHit.kind === 'parametricGrip' || chosenHit.kind === 'parametricEdge') {
      const mockEvent = { point, event: { shiftKey: isShift } };
      this.parametricHandler?.onMouseDown(mockEvent, chosenHit.parametricHit);
    } else if (chosenHit.kind === 'anchor' || chosenHit.kind === 'handle' || chosenHit.kind === 'arm') {
      this.handleModule.selectAndPrepareDrag(chosenHit.handleData, point, isShift, false);
    } else if (chosenHit.kind === 'curve') {
      this.segmentEditHandler.selectCurveAndPrepareDrag(chosenHit.curve, point, isShift, false);
    }

    const paperInst = this._getPaper();
    if (paperInst?.view) paperInst.view.update();
  }

  handleMouseDown(event, isShift, zoom) {
    if (!this.service.editingEntities || this.service.editingEntities.length === 0) {
      return null;
    }

    const candidates = this.getCandidates(event.point, 8 / zoom);
    if (candidates.length === 0) {
      return null;
    }

    if (candidates.length === 1) {
      const activeModule = this._activateCandidateWithDrag(candidates[0], event.point, isShift, event.event);
      return { handled: true, activeModule };
    }

    if (isShift) {
      const unselected = candidates.filter((c) => !c.isSelected);

      if (unselected.length >= 2) {
        const clickPoint = event.point.clone();
        this.selectionMenuHandler.open(
          event.event,
          unselected,
          (chosenHit) => this.applyChoice(chosenHit, clickPoint, true),
          { title: 'Seleccionar elemento' }
        );
        return { handled: true, activeModule: null };
      }

      if (unselected.length === 1) {
        const activeModule = this._activateCandidateWithDrag(unselected[0], event.point, true, event.event);
        return { handled: true, activeModule };
      }

      this.applyChoice(candidates[0], event.point, true);
      return { handled: true, activeModule: null };
    }

    const alreadySelected = candidates.find((c) => c.isSelected);

    if (alreadySelected) {
      const activeModule = this._activateCandidateWithDrag(alreadySelected, event.point, false, event.event);

      this.selectionMenuHandler.setPendingMenu(
        {
          hits: candidates,
          event: event.event,
          point: event.point.clone(),
          shift: false,
          options: { title: 'Seleccionar elemento' }
        },
        (chosenHit, pt, shift) => this.applyChoice(chosenHit, pt, shift)
      );

      return { handled: true, activeModule };
    }

    const clickPoint = event.point.clone();
    this.selectionMenuHandler.open(
      event.event,
      candidates,
      (chosenHit) => this.applyChoice(chosenHit, clickPoint, false),
      { title: 'Seleccionar elemento' }
    );

    return { handled: true, activeModule: null };
  }
}