/**
 * tools/select/SelectionDragHandler.js - Arrastre mixto (entidades, nodos y tiradores), pivote, snap y MoveCommand
 */


import { MixedDragSession } from './MixedDragSession.js';

export class SelectionDragHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.reset();
  }

  reset() {
    this.session?.reset();
    this.dragAnchorEntity = null;
    this.pivotPoint = null;
    this.isPivotFromPoint = false;
    this.pendingMenu = null;
  }

  isDragging() {
    return Boolean(this.session?.isConfirmed);
  }

  setPendingMenu(menuData) {
    this.pendingMenu = menuData || null;
  }

  clearPendingMenu() {
    this.pendingMenu = null;
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  _getRasterPivotCandidates(paperInst, domainEntity, rasterItem) {
    if (domainEntity && typeof domainEntity.getGrips === 'function') {
      const { outlineSegments } = domainEntity.getGrips();
      if (Array.isArray(outlineSegments) && outlineSegments.length === 4) {
        const [nw, ne, se, sw] = outlineSegments;
        return [
          nw,
          nw.add(ne).multiply(0.5),
          ne,
          ne.add(se).multiply(0.5),
          se,
          se.add(sw).multiply(0.5),
          sw,
          sw.add(nw).multiply(0.5),
          nw.add(se).multiply(0.5)
        ];
      }
    }

    const w = rasterItem.width || 0;
    const h = rasterItem.height || 0;
    if (w > 0 && h > 0 && rasterItem.matrix && paperInst?.Point) {
      const hw = w / 2;
      const hh = h / 2;
      const m = rasterItem.matrix;
      return [
        [-hw, -hh], [0, -hh], [hw, -hh],
        [hw, 0], [hw, hh], [0, hh],
        [-hw, hh], [-hw, 0], [0, 0]
      ].map(([x, y]) => m.transform(new paperInst.Point(x, y)));
    }

    const b = rasterItem.bounds;
    return b
      ? [
          b.topLeft, b.topCenter, b.topRight,
          b.rightCenter, b.bottomRight, b.bottomCenter,
          b.bottomLeft, b.leftCenter, b.center
        ]
      : [];
  }

  prepareDrag(targetItem, point, nativeEvent = null) {
    if (!targetItem || !point) return;

    const paperInst = this._getPaper();
    const domainEntity = targetItem.paperItem ? targetItem : (targetItem.data?.entity || null);
    const rawItem = domainEntity?.paperItem || targetItem;
    this.dragAnchorEntity = targetItem;

    const isPivotFromPoint = this.session.isPointEntity(domainEntity || rawItem);
    let closestVertex = null;
    let minDistance = Infinity;

    const considerCandidate = (candidatePt) => {
      if (!candidatePt || typeof candidatePt.getDistance !== 'function') return;
      const dist = candidatePt.getDistance(point);
      if (dist < minDistance) {
        minDistance = dist;
        closestVertex = candidatePt.clone();
      }
    };

    if (isPivotFromPoint) {
      closestVertex = rawItem.position || rawItem.bounds?.center;
    } else if (domainEntity?.type === 'image' || (paperInst && rawItem instanceof paperInst.Raster)) {
      this._getRasterPivotCandidates(paperInst, domainEntity, rawItem).forEach(considerCandidate);
    } else {
      if (domainEntity && typeof domainEntity.getGrips === 'function') {
        const gripResult = domainEntity.getGrips();
        const grips = Array.isArray(gripResult) ? gripResult : gripResult?.grips;
        if (Array.isArray(grips)) {
          grips.forEach((g) => {
            if (g?.isPivotCandidate !== false) considerCandidate(g?.point);
          });
        }
      }

      if (!closestVertex && Array.isArray(rawItem?.segments)) {
        rawItem.segments.forEach((seg) => considerCandidate(seg?.point));
      }
    }

    this.pivotPoint = closestVertex ? closestVertex.clone() : point.clone();
    this.isPivotFromPoint = isPivotFromPoint;
    this.session.begin(point, nativeEvent);
  }

  onMouseDrag(event) {
    const startPt = this.session.mouseStartPt;
    if (!this.service.selectedEntities?.length || !startPt || !this.session.entitiesStart) {
      return false;
    }

    if (!this.session.hasExceededThreshold(event)) {
      return true;
    }

    this.pendingMenu = null;

    const isShift = event.event ? event.event.shiftKey : false;
    const pivotPoint = this.pivotPoint || startPt;
    const rawTargetPivot = pivotPoint.add(event.point.subtract(startPt));
    const finalTargetPivot = this.session.resolveSnappedPoint(pivotPoint, rawTargetPivot, isShift);

    const globalDelta = finalTargetPivot.subtract(pivotPoint);
    this.session.applyDelta(globalDelta);

    // Sincronizar metadatos virtuales de rectángulos y policurvas arrastradas como entidad completa
    const stepDelta = globalDelta.subtract(this._lastAppliedRectDelta || globalDelta.subtract(globalDelta));
    for (const rawEnt of this.service.selectedEntities) {
      const domain = rawEnt?.paperItem ? rawEnt : rawEnt?.data?.entity;
      if (domain?.type === 'rectangle' && Array.isArray(domain.paperItem?.data?.corners)) {
        if (stepDelta.length > 0) {
          domain.paperItem.data.corners = domain.paperItem.data.corners.map((c) => ({ x: c.x + stepDelta.x, y: c.y + stepDelta.y }));
        }
      } else if (domain?.type === 'polycurve' && Array.isArray(domain.paperItem?.data?.subCurves)) {
        if (stepDelta.length > 0) {
          domain.paperItem.data.subCurves = domain.paperItem.data.subCurves.map((sub) => {
            if (!sub?.params?.center) return sub;
            return {
              ...sub,
              params: {
                ...sub.params,
                center: { x: sub.params.center.x + stepDelta.x, y: sub.params.center.y + stepDelta.y }
              }
            };
          });
        }
      } else if (domain?.type === 'bspline' && Array.isArray(domain.paperItem?.data?.controlPoints)) {
        if (stepDelta.length > 0) {
          domain.paperItem.data.controlPoints = domain.paperItem.data.controlPoints.map(
            (pt) => ({ x: pt.x + stepDelta.x, y: pt.y + stepDelta.y })
          );
        }
      }
    }
    this._lastAppliedRectDelta = globalDelta.clone();

    this.runtime.selectionRenderer?.renderBezierHandles?.();
    if (!this.isPivotFromPoint) {
      this.runtime.renderPivotMarker?.(finalTargetPivot);
    }

    return true;
  }

  onMouseUp() {
    if (!this.session.entitiesStart || this.session.entitiesStart.length === 0) {
      return { handled: false, pendingMenu: null };
    }

    const pendingMenu = this.pendingMenu;
    if (!this.session.isConfirmed) {
      if (pendingMenu && pendingMenu.hits?.length > 1) {
        return { handled: true, pendingMenu };
      }
      this._lastAppliedRectDelta = null;
      return { handled: true, pendingMenu: null };
    }

    this.session.commitMoveCommand();
    this._lastAppliedRectDelta = null;
    return { handled: true, pendingMenu: null };
  }

  cancelDrag() {
    const cancelled = this.session.cancel();
    this.reset();
    return cancelled;
  }
}