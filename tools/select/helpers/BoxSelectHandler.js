/**
 * tools/select/BoxSelectHandler.js - Gestor de Selección por Cuadro Elástico (Window vs Crossing)
 */

import { CANVAS_LAYERS } from '../../../config/cadConstants.js';
import { curveIntersectsRect } from '../../../services/engines/osnap/OsnapGeometryMath.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';

export class BoxSelectHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.selectionStartPoint = null;
    this.selectionBoxRect = null;
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || null;
  }

  _resolvePaperItem(rawEntity) {
    return BaseEntity.toPaperItem(rawEntity);
  }

  _getHudLayer() {
    const paperInst = this._getPaper();
    return this.runtime?.hudLayer || paperInst?.project?.layers?.find((l) => l.name === CANVAS_LAYERS.HUD) || null;
  }

  _createBoxRect(fromPt, toPt, isWindowSelection = true) {
    const paperInst = this._getPaper();
    const hudLayer = this._getHudLayer();
    if (!paperInst || !hudLayer) return null;

    const zoom = paperInst.view?.zoom || 1;
    const minX = Math.min(fromPt.x, toPt.x);
    const maxX = Math.max(fromPt.x, toPt.x);
    const minY = Math.min(fromPt.y, toPt.y);
    const maxY = Math.max(fromPt.y, toPt.y);

    const rect = new paperInst.Path({
      segments: [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY]
      ],
      closed: true,
      strokeWidth: 1 / zoom,
      strokeColor: '#008800',
      dashArray: isWindowSelection ? [] : [2 / zoom, 2 / zoom],
      fillColor: new paperInst.Color(0, 0.53, 0, 0.15),
      insert: false,
      guide: true,
      data: { isAuxiliary: true }
    });

    hudLayer.addChild(rect);
    return rect;
  }

  _syncBoxRectGeometry(fromPt, toPt, isWindowSelection = true) {
    const paperInst = this._getPaper();
    if (!paperInst || !this.selectionBoxRect) return;

    const zoom = paperInst.view?.zoom || 1;
    const minX = Math.min(fromPt.x, toPt.x);
    const maxX = Math.max(fromPt.x, toPt.x);
    const minY = Math.min(fromPt.y, toPt.y);
    const maxY = Math.max(fromPt.y, toPt.y);

    const segs = this.selectionBoxRect.segments;
    if (segs && segs.length === 4) {
      segs[0].point.set(minX, minY);
      segs[1].point.set(maxX, minY);
      segs[2].point.set(maxX, maxY);
      segs[3].point.set(minX, maxY);
    }

    this.selectionBoxRect.strokeWidth = 1 / zoom;
    this.selectionBoxRect.dashArray = isWindowSelection ? [] : [2 / zoom, 2 / zoom];
  }

  startBox(point) {
    this.selectionStartPoint = point.clone();
    if (!this.selectionBoxRect) {
      this.selectionBoxRect = this._createBoxRect(this.selectionStartPoint, point, true);
    } else {
      this._syncBoxRectGeometry(this.selectionStartPoint, point, true);
    }
  }

  updateBox(currentPoint) {
    if (!this.selectionStartPoint) return;

    const startPt = this.selectionStartPoint;
    const isWindowSelection = currentPoint.x >= startPt.x;

    if (!this.selectionBoxRect) {
      this.selectionBoxRect = this._createBoxRect(startPt, currentPoint, isWindowSelection);
    } else {
      this._syncBoxRectGeometry(startPt, currentPoint, isWindowSelection);
    }
  }

  getEntitiesInBox(boxBounds, isWindowSelection, filterFn = null) {
    const paperInst = this._getPaper();
    const layerManager = this.runtime?.layerManager;
    const entities = this.service.entities || [];
    const matched = [];

    for (let i = 0; i < entities.length; i++) {
      const rawEntity = entities[i];
      const entity = this._resolvePaperItem(rawEntity);
      if (!entity || !entity.bounds || entity.visible === false) continue;

      if (layerManager && !layerManager.isEntityInteractive(entity)) continue;
      if (!layerManager && (entity.data?.isHidden || entity.data?.isLocked)) continue;

      if (typeof filterFn === 'function' && !filterFn(entity)) continue;

      let shouldSelect = false;
      const isPoint = rawEntity?.type === 'point' || this._checkIsPoint(entity);

      if (isPoint) {
        shouldSelect = boxBounds.contains(entity.position || entity.bounds.center);
      } else if (paperInst && entity instanceof paperInst.Path) {
        shouldSelect = this._isPathSelectedByBox(entity, boxBounds, isWindowSelection);
      } else if (paperInst && entity instanceof paperInst.CompoundPath) {
        if (entity.children) {
          shouldSelect = entity.children.some((child) => this._isPathSelectedByBox(child, boxBounds, isWindowSelection));
        }
      } else {
        shouldSelect = isWindowSelection
          ? boxBounds.contains(entity.bounds)
          : (boxBounds.contains(entity.bounds) || boxBounds.intersects(entity.bounds));
      }

      if (shouldSelect) {
        matched.push(entity);
      }
    }

    return matched;
  }

  finishBox(endPoint, isShift = false, { additive = false } = {}) {
    if (!this.selectionBoxRect || !this.selectionStartPoint) {
      this.clean();
      return;
    }

    const paperInst = this._getPaper();
    const zoom = paperInst?.view?.zoom || 1;
    const startPt = this.selectionStartPoint;
    const dragDistance = startPt.getDistance(endPoint);
    const hasEditingEntities = this.service.editingEntities.length > 0;
    const isAdditiveObjectMode = Boolean(additive) && !hasEditingEntities;

    // Clic simple en canvas (sin arrastre)
    if (dragDistance < 3 / zoom) {
      if (!isAdditiveObjectMode && !isShift) {
        this.service.deselectAllEntities();
        this.service.deselectAllSegments();
      }
      this.clean();
      return;
    }

    const boxBounds = this.selectionBoxRect.bounds;
    const isWindowSelection = endPoint.x >= startPt.x;
    const curvesToSelect = [];

    // A. CUADRO EN MODO EDICIÓN DE NODOS Y TIRADORES (siempre selección convencional)
    if (hasEditingEntities) {
      const segmentsToSelect = [];
      const handlesToSelect = [];
      const parametricGripsToSelect = [];
      const seenSegments = new Set(isShift ? this.service.selectedSegments : []);
      const seenHandles = new Set(
        isShift ? this.service.selectedHandles.map((h) => `${h.segment?._id ?? h.segment?.index}:${h.type}`) : []
      );
      const seenParametricGrips = new Set(
        isShift
          ? (this.service.selectedParametricGrips || []).map((g) => `${(g.entity?.paperItem || g.entity)?.id}:${g.gripId}`)
          : []
      );

      this.service.editingEntities.forEach((rawEntity) => {
        const entity = this._resolvePaperItem(rawEntity);
        const domainEntity = BaseEntity.fromItem(rawEntity);
        if (domainEntity?.hasParametricGrips?.() && typeof domainEntity.getGrips === 'function') {
          const rawGrips = domainEntity.getGrips();
          const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
          if (domainEntity.type === 'bspline') {
            const pushGrip = (gripId) => {
              const key = `${entity?.id}:${gripId}`;
              if (!seenParametricGrips.has(key)) {
                seenParametricGrips.add(key);
                parametricGripsToSelect.push({ entity: domainEntity, gripId });
              }
            };
            const cps = Array.isArray(domainEntity.controlPoints) ? domainEntity.controlPoints : [];
            (grips || []).forEach((g) => {
              if (g?.point && boxBounds.contains(g.point)) {
                pushGrip(g.id);
              }
            });
            if (!isWindowSelection && cps.length >= 2 && paperInst?.Path?.Line) {
              const isClosed = Boolean(domainEntity.closed) && cps.length >= 3;
              const segCount = isClosed ? cps.length : cps.length - 1;
              for (let i = 0; i < segCount; i += 1) {
                const nextIdx = (i + 1) % cps.length;
                const tempLine = new paperInst.Path.Line({ from: cps[i], to: cps[nextIdx], insert: false });
                const hitSeg = tempLine.curves?.[0] ? curveIntersectsRect(tempLine.curves[0], boxBounds) : false;
                tempLine.remove();
                if (hitSeg) {
                  pushGrip(`cp_${i}`);
                  pushGrip(`cp_${nextIdx}`);
                }
              }
            }
            return;
          }

          if (domainEntity.type === 'image') {
            const pushGrip = (gripId) => {
              const key = `${entity?.id}:${gripId}`;
              if (!seenParametricGrips.has(key)) {
                seenParametricGrips.add(key);
                parametricGripsToSelect.push({ entity: domainEntity, gripId });
              }
            };
            const outlineSegments = Array.isArray(rawGrips?.outlineSegments) ? rawGrips.outlineSegments : [];
            const gripById = Object.fromEntries((grips || []).filter((g) => g?.id && g?.point).map((g) => [g.id, g.point]));
            const [nw, ne, se, sw] = outlineSegments.length === 4
              ? outlineSegments
              : [gripById.nw, gripById.ne, gripById.se, gripById.sw];
            const edges = [
              { id: 'n', from: nw, to: ne, cornerIds: ['nw', 'ne'] },
              { id: 'e', from: ne, to: se, cornerIds: ['ne', 'se'] },
              { id: 's', from: se, to: sw, cornerIds: ['se', 'sw'] },
              { id: 'w', from: sw, to: nw, cornerIds: ['sw', 'nw'] }
            ];

            (grips || []).forEach((g) => {
              if (g?.point && boxBounds.contains(g.point)) {
                pushGrip(g.id);
              }
            });

            if (!isWindowSelection && paperInst?.Path?.Line) {
              edges.forEach((edge) => {
                if (!edge.from || !edge.to) return;
                const tempLine = new paperInst.Path.Line({ from: edge.from, to: edge.to, insert: false });
                const hitEdge = tempLine.curves?.[0] ? curveIntersectsRect(tempLine.curves[0], boxBounds) : false;
                tempLine.remove();
                if (hitEdge) {
                  pushGrip(edge.id);
                  edge.cornerIds.forEach(pushGrip);
                }
              });
            }

            edges.forEach((edge) => {
              if (edge.cornerIds.every((cid) => seenParametricGrips.has(`${entity?.id}:${cid}`))) {
                pushGrip(edge.id);
              }
            });
            return;
          }

          const curves = paperInst && entity instanceof paperInst.Path ? (entity.curves || []) : [];
          const crossesOutline = !isWindowSelection && Boolean(
            entity?.bounds &&
            (boxBounds.contains(entity.bounds) || curves.some((curve) => curveIntersectsRect(curve, boxBounds)))
          );

          (grips || []).forEach((g) => {
            if (!g?.point) return;
            if (!crossesOutline && !boxBounds.contains(g.point)) return;
            const key = `${entity?.id}:${g.id}`;
            if (!seenParametricGrips.has(key)) {
              seenParametricGrips.add(key);
              parametricGripsToSelect.push({ entity: domainEntity, gripId: g.id });
            }
          });

          if (crossesOutline && isShift && entity instanceof paperInst.Path) {
            curves.forEach((curve) => {
              if (curveIntersectsRect(curve, boxBounds)) {
                curvesToSelect.push(curve);
              }
            });
          }
          return;
        }

        if (
          paperInst &&
          entity instanceof paperInst.Path &&
          entity.segments &&
          !entity.data?.isPointEntity &&
          !entity.data?.controller
        ) {
          if (domainEntity?.type === 'rectangle' && typeof domainEntity.isOrthogonalRectangle === 'function' && domainEntity.isOrthogonalRectangle()) {
            const corners = domainEntity.corners;
            const getCornerSeg = (idx) => domainEntity.getRepresentativeSegmentForCorner(idx);

            for (let c = 0; c < 4; c++) {
              const seg = getCornerSeg(c);
              if (seg && boxBounds.contains(corners[c]) && !seenSegments.has(seg)) {
                seenSegments.add(seg);
                segmentsToSelect.push(seg);
              }
            }

            if (!isWindowSelection) {
              for (let e = 0; e < 4; e++) {
                const pA = corners[e];
                const pB = corners[(e + 1) % 4];
                const tempLine = new paperInst.Path.Line({ from: pA, to: pB, insert: false });
                const hitEdge = tempLine.curves?.[0] ? curveIntersectsRect(tempLine.curves[0], boxBounds) : false;
                tempLine.remove();
                if (hitEdge) {
                  const s1 = getCornerSeg(e);
                  const s2 = getCornerSeg((e + 1) % 4);
                  if (s1 && !seenSegments.has(s1)) { seenSegments.add(s1); segmentsToSelect.push(s1); }
                  if (s2 && !seenSegments.has(s2)) { seenSegments.add(s2); segmentsToSelect.push(s2); }
                }
              }
            }
            return;
          }

          this._collectHandlesInBox(entity, boxBounds, seenHandles, handlesToSelect);

          if (entity.bounds && !boxBounds.intersects(entity.bounds)) return;

          entity.segments.forEach((seg) => {
            if (boxBounds.contains(seg.point) && !seenSegments.has(seg)) {
              seenSegments.add(seg);
              segmentsToSelect.push(seg);
            }
          });

          if (!isWindowSelection && entity.curves) {
            entity.curves.forEach((curve) => {
              if (curveIntersectsRect(curve, boxBounds)) {
                if (isShift) {
                  curvesToSelect.push(curve);
                }
                if (curve.segment1 && !seenSegments.has(curve.segment1)) {
                  seenSegments.add(curve.segment1);
                  segmentsToSelect.push(curve.segment1);
                }
                if (curve.segment2 && !seenSegments.has(curve.segment2)) {
                  seenSegments.add(curve.segment2);
                  segmentsToSelect.push(curve.segment2);
                }
              }
            });
          }
        }
      });

      const hasControlPointsCaptured =
        segmentsToSelect.length > 0 ||
        handlesToSelect.length > 0 ||
        parametricGripsToSelect.length > 0 ||
        curvesToSelect.length > 0;

      if (!hasControlPointsCaptured) {
        const cornerGripsInBox = [];
        this.service.editingEntities.forEach((rawEntity) => {
          const domainEntity = BaseEntity.fromItem(rawEntity);
          if (!domainEntity || typeof domainEntity.getCornerRadiusGrips !== 'function') return;
          const grips = domainEntity.getCornerRadiusGrips(zoom) || [];
          grips.forEach((g) => {
            if (g?.point && boxBounds.contains(g.point)) {
              cornerGripsInBox.push({ entity: domainEntity, cornerIndex: g.cornerIndex });
            }
          });
        });
        if (cornerGripsInBox.length > 0) {
          this.runtime?.rectCornerRadiusSession?.selectMultiple?.(cornerGripsInBox, { additive: isShift });
          this.clean();
          return;
        }
      }

      if (!isShift) {
        this.service.selectionManager.deselectAllEntities();
        this.service.selectionManager.deselectAllSegments();
        this.service.selectionManager.deselectAllHandles();
        this.service.selectionManager.deselectAllParametricGrips?.();
      }

      if (segmentsToSelect.length > 0) {
        this.service.selectionManager.selectSegments(segmentsToSelect, true);
      }
      if (handlesToSelect.length > 0) {
        this.service.selectionManager.selectHandles(handlesToSelect, true);
      }
      if (parametricGripsToSelect.length > 0) {
        this.service.selectionManager.selectParametricGrips?.(parametricGripsToSelect, true);
      }
      if (curvesToSelect.length > 0) {
        const selectCurveFn = this.service.selectCurve || this.service.selectionManager?.selectCurve;
        const targetCtx = this.service.selectCurve ? this.service : this.service.selectionManager;
        curvesToSelect.forEach((curve) => {
          selectCurveFn?.call(targetCtx, curve, true);
        });
      }
    }

    // B. CUADRO EN MODO SELECCIÓN DE OBJETOS (aditivo/sustractivo dentro de herramientas)
    if (!hasEditingEntities) {
      const entitiesToSelect = this.getEntitiesInBox(boxBounds, isWindowSelection);

      if (isAdditiveObjectMode && isShift) {
        this.service.selectionManager.deselectEntities(entitiesToSelect);
      } else {
        this.service.selectionManager.selectEntities(entitiesToSelect, isAdditiveObjectMode || isShift);
      }
    }

    this.clean();
  }

  _collectHandlesInBox(entity, boxBounds, seenHandles, handlesToSelect) {
    const segments = entity?.segments || [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg?.point) continue;

      if (seg.handleIn && !seg.handleIn.isZero()) {
        const handleInPos = seg.point.add(seg.handleIn);
        const key = `${seg._id ?? seg.index}:handleIn`;
        if (boxBounds.contains(handleInPos) && !seenHandles.has(key)) {
          seenHandles.add(key);
          handlesToSelect.push({ segment: seg, type: 'handleIn' });
        }
      }

      if (seg.handleOut && !seg.handleOut.isZero()) {
        const handleOutPos = seg.point.add(seg.handleOut);
        const key = `${seg._id ?? seg.index}:handleOut`;
        if (boxBounds.contains(handleOutPos) && !seenHandles.has(key)) {
          seenHandles.add(key);
          handlesToSelect.push({ segment: seg, type: 'handleOut' });
        }
      }
    }
  }

  consumeBoxRect(endPoint, minDragPx = 3) {
    if (!this.selectionBoxRect || !this.selectionStartPoint || !endPoint) {
      this.clean();
      return null;
    }

    const paperInst = this._getPaper();
    const zoom = paperInst?.view?.zoom || 1;
    const dragDistance = this.selectionStartPoint.getDistance(endPoint);

    let result = null;
    if (dragDistance >= minDragPx / zoom) {
      result = {
        boxBounds: this.selectionBoxRect.bounds.clone(),
        isWindowSelection: endPoint.x >= this.selectionStartPoint.x
      };
    }

    this.clean();
    paperInst?.view?.update?.();
    return result;
  }

  clean() {
    if (this.selectionBoxRect) {
      this.selectionBoxRect.remove();
      this.selectionBoxRect = null;
    }
    this.selectionStartPoint = null;
  }

  // --- MÉTODOS AUXILIARES DE CÁLCULO ESPACIAL ---

  _checkIsPoint(ent) {
    return !!(ent.data?.isPointEntity || ent.data?.isPoint || ent.parent?.data?.isPointEntity);
  }

  _isPathSelectedByBox(path, boxBounds, isWindowSelection) {
    if (!path || !path.bounds) return false;

    if (!boxBounds.intersects(path.bounds) && !boxBounds.contains(path.bounds)) {
      return false;
    }

    if (isWindowSelection) {
      return boxBounds.contains(path.bounds);
    }

    if (boxBounds.contains(path.bounds)) return true;

    const segments = path.segments || [];
    for (let i = 0; i < segments.length; i++) {
      if (boxBounds.contains(segments[i].point)) return true;
    }

    const curves = path.curves || [];
    for (let i = 0; i < curves.length; i++) {
      if (curveIntersectsRect(curves[i], boxBounds)) return true;
    }
    return false;
  }
}