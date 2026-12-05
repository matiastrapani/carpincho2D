/**
 * tools/select/SegmentEditHandler.js - Submódulo para edición, selección y arrastre de nodos/tramos
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { getShortcutLabel } from '../../services/input/ShortcutResolver.js';
import { MixedDragSession } from './MixedDragSession.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

export class SegmentEditHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.lastClickTime = 0;
    this.lastClickEntity = null;
    this.reset();
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || this.service?.paper || null;
  }

  _isSegmentUsedByOtherSelectedCurve(seg, excludedCurve) {
    if (!seg) return false;
    const curves = seg.path?.curves;
    const selectedSegments = this.service?.selectedSegments || [];
    if (!Array.isArray(curves) || selectedSegments.length === 0) return false;

    return curves.some((otherCurve) => {
      if (!otherCurve || otherCurve === excludedCurve) return false;
      const s1 = otherCurve.segment1;
      const s2 = otherCurve.segment2;
      if (!s1 || !s2) return false;
      if (s1 !== seg && s2 !== seg) return false;
      return selectedSegments.includes(s1) && selectedSegments.includes(s2);
    });
  }

  _hasSelectedHandleOnSegment(seg) {
    if (!seg) return false;
    const selectedHandles = this.service?.selectedHandles || [];
    if (!Array.isArray(selectedHandles) || selectedHandles.length === 0) return false;
    return selectedHandles.some((h) => h && h.segment === seg);
  }

  _containsItem(list, item) {
    const raw = BaseEntity.unwrap(item);
    if (!raw || !Array.isArray(list)) return false;
    return list.some((entry) => BaseEntity.unwrap(entry) === raw);
  }

  reset() {
    this.runtime?.hud?.clearDragRubberBand?.();
    this.session?.reset();
    this.dragAnchorSegment = null;
    this.pivotPoint = null;
  }

  resetClickHistory() {
    this.lastClickTime = 0;
    this.lastClickEntity = null;
  }

  tryEnterEditModeOnDoubleClick(targetEntity, isShift, now) {
    const rawTarget = BaseEntity.unwrap(targetEntity);
    const isDoubleClick = (now - this.lastClickTime) < 350 && BaseEntity.unwrap(this.lastClickEntity) === rawTarget;
    this.lastClickTime = now;
    this.lastClickEntity = rawTarget;

    const paperInst = this._getPaper();
    const isParametric = Boolean(rawTarget?.data?.controller);
    const isEditablePath = Boolean(paperInst && rawTarget instanceof paperInst.Path && !rawTarget.data?.isPointEntity);

    if (!isDoubleClick || (!isEditablePath && !isParametric)) {
      return false;
    }

    const isTargetInSelection = this._containsItem(this.service.selectedEntities, rawTarget);
    const targetsToEdit = isTargetInSelection
      ? [...this.service.selectedEntities]
      : [rawTarget];
    const append = isShift && this.service.editingEntities.length > 0;

    if (!isTargetInSelection && !isShift) {
      this.service.deselectAllEntities();
    }

    this.enterEditMode(targetsToEdit, { append });
    this.resetClickHistory();
    return true;
  }

  tryDoubleClickSelected(isShift, now) {
    if (!this.lastClickEntity || !this._containsItem(this.service.selectedEntities, this.lastClickEntity)) {
      return false;
    }
    return this.tryEnterEditModeOnDoubleClick(this.lastClickEntity, isShift, now);
  }

  selectAllSegments(event) {
    if (!this.service.editingEntities || this.service.editingEntities.length === 0) {
      return false;
    }

    event.preventDefault();
    this.service.deselectAllHandles();
    this.service.deselectAllSegments();

    const paperInst = this._getPaper();

    const handlesToSelect = [];
    const collectSegmentAndHandles = (seg) => {
      if (!seg) return;
      this.service.selectSegment(seg, true);
      if (seg.handleIn && !seg.handleIn.isZero()) {
        handlesToSelect.push({ segment: seg, type: 'handleIn' });
      }
      if (seg.handleOut && !seg.handleOut.isZero()) {
        handlesToSelect.push({ segment: seg, type: 'handleOut' });
      }
    };

    this.service.editingEntities.forEach((rawEnt) => {
      const entity = BaseEntity.unwrap(rawEnt);
      if (!entity || entity.visible === false) return;

      const layerId = String(entity.data?.layerId || DEFAULT_LAYER_ID);
      const layer = this.runtime.layerManager?.layers?.get(layerId);
      if (layer && (layer.locked || layer.visible === false)) return;

      if (paperInst && entity instanceof paperInst.Path && !entity.data?.isPointEntity) {
        entity.segments.forEach(collectSegmentAndHandles);
      } else if (paperInst && entity instanceof paperInst.CompoundPath && entity.children) {
        entity.children.forEach((child) => {
          if (child instanceof paperInst.Path && child.segments) {
            child.segments.forEach(collectSegmentAndHandles);
          }
        });
      }
    });

    if (handlesToSelect.length > 0 && typeof this.service.selectHandles === 'function') {
      this.service.selectHandles(handlesToSelect, true);
    }

    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    if (paperInst?.view) paperInst.view.update();
    return true;
  }

  enterEditMode(targetOrList, options = {}) {
    return this.service.selectionManager.enterEditMode(targetOrList, options).length > 0;
  }

  selectCurveAndPrepareDrag(curve, point, isShift, enableDrag = true, nativeEvent = null) {
    if (!curve) return false;

    const seg1 = curve.segment1;
    const seg2 = curve.segment2;
    const pairSegments = [seg1, seg2].filter(Boolean);
    const isCurveSelected = typeof this.service.isSelectedCurve === 'function'
      ? this.service.isSelectedCurve(curve)
      : Boolean(
          seg1 && seg2 &&
          this.service.selectedSegments.includes(seg1) &&
          this.service.selectedSegments.includes(seg2)
        );

    if (isShift) {
      if (isCurveSelected) {
        this.service.deselectCurve?.(curve);
      } else {
        this.service.selectCurve?.(curve, true);
        pairSegments.forEach((seg) => {
          this.service.selectSegment(seg, true);
        });
      }
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
      return true;
    }

    if (!isCurveSelected) {
      this.service.deselectAllEntities();
      this.service.deselectAllSegments();
      this.service.deselectAllHandles();
      this.service.selectCurve?.(curve, false);
      pairSegments.forEach((seg) => this.service.selectSegment(seg, true));
    }
    else if (enableDrag) {
      pairSegments.forEach((seg) => this.service.selectSegment(seg, true));
    }

    if (enableDrag) {
      let activePivotSeg = seg1;
      let minDist = seg1 ? seg1.point.getDistance(point) : Infinity;
      const poolSegments = this.service.selectedSegments.length > 0
        ? this.service.selectedSegments
        : pairSegments;

      poolSegments.forEach((s) => {
        const d = s.point.getDistance(point);
        if (d < minDist) {
          minDist = d;
          activePivotSeg = s;
        }
      });

      this.dragAnchorSegment = activePivotSeg;
      this.pivotPoint = activePivotSeg ? activePivotSeg.point.clone() : point.clone();
      this.session.begin(point, nativeEvent);
    } else {
      this.reset();
    }

    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    const paperInst = this._getPaper();
    if (paperInst?.view) paperInst.view.update();
    return true;
  }

  selectEdgeAt(point, targetItem, hitResult, isShift, { onAfterChange = null } = {}) {
    const paperInst = this._getPaper();
    const rawItem = BaseEntity.unwrap(targetItem);
    const isAlreadyInEditMode = this._containsItem(this.service.editingEntities, rawItem);
    const isEntityFullySelected = this._containsItem(this.service.selectedEntities, rawItem);

    if (
      !isAlreadyInEditMode ||
      isEntityFullySelected ||
      !paperInst ||
      !(rawItem instanceof paperInst.Path) ||
      rawItem.data?.isPointEntity
    ) {
      return false;
    }

    const location = hitResult?.location || rawItem.getNearestLocation(point);
    if (!location || !location.curve) return false;

    const pairSegments = [location.curve.segment1, location.curve.segment2].filter(Boolean);
    if (pairSegments.length === 0) return false;

    const isCurveSelected = typeof this.service.isSelectedCurve === 'function'
      ? this.service.isSelectedCurve(location.curve)
      : pairSegments.every((seg) => this.service.selectedSegments.includes(seg));

    if (isShift) {
      if (isCurveSelected) {
        this.service.deselectCurve?.(location.curve);
      } else {
        this.service.selectCurve?.(location.curve, true);
        pairSegments.forEach((seg) => {
          this.service.selectSegment(seg, true);
        });
      }
    } else if (!isCurveSelected) {
      this.service.deselectAllEntities();
      this.service.deselectAllSegments();
      this.service.deselectAllHandles();
      this.service.selectCurve?.(location.curve, false);
      pairSegments.forEach((seg) => this.service.selectSegment(seg, true));
    }

    if (typeof onAfterChange === 'function') {
      onAfterChange();
    }
    return true;
  }

  onMouseDown(event, targetItem, hitEntity) {
    const paperInst = this._getPaper();
    const rawTarget = BaseEntity.unwrap(targetItem);
    const isAlreadyInEditMode = this._containsItem(this.service.editingEntities, rawTarget);
    const isEntityFullySelected = this._containsItem(this.service.selectedEntities, rawTarget);

    if (!isAlreadyInEditMode || isEntityFullySelected || !paperInst || !(rawTarget instanceof paperInst.Path) || rawTarget.data?.isPointEntity) {
      return false;
    }

    const location = hitEntity?.location || rawTarget.getNearestLocation(event.point);
    if (!location || !location.curve) return false;

    return this.selectCurveAndPrepareDrag(
      location.curve,
      event.point,
      Boolean(event.event?.shiftKey),
      true,
      event.event
    );
  }

  onMouseDrag(event) {
    const startMousePt = this.session.mouseStartPt;
    if (!this.service.selectedSegments.length || !startMousePt || !this.session.segmentsStart) {
      return false;
    }

    if (!this.session.hasExceededThreshold(event)) {
      return true;
    }

    const isShift = event.event ? event.event.shiftKey : false;
    const pivotSegData =
      this.session.segmentsStart.find((s) => s.segment === this.dragAnchorSegment) ||
      this.session.segmentsStart[0];

    let globalDelta;
    if (pivotSegData && pivotSegData.initialPt) {
      const startPt = pivotSegData.initialPt;
      const rawTargetPivot = startPt.add(event.point.subtract(startMousePt));
      const currentPivotPos = this.session.resolveSnappedPoint(startPt, rawTargetPivot, isShift);
      globalDelta = currentPivotPos.subtract(startPt);
      this.runtime.renderPivotMarker(currentPivotPos);
    } else {
      const targetMousePt = this.runtime.applyOrthoConstraint(startMousePt, event.point, isShift);
      globalDelta = targetMousePt.subtract(startMousePt);
    }

    this.session.applyDelta(globalDelta);
    this.runtime.selectionRenderer.renderBezierHandles();
    return true;
  }

  onMouseUp() {
    if (!this.session.segmentsStart || this.session.segmentsStart.length === 0) {
      return false;
    }

    if (!this.session.isConfirmed) {
      this.reset();
      return true;
    }

    this.session.commitMoveCommand();
    this.reset();
    return true;
  }

  isDragging() {
    return Boolean(this.session?.isConfirmed);
  }

  cancelDrag() {
    this.session.cancel();
    this.reset();
  }

  handleHover(point, zoom) {
    if (this.service.editingEntities.length === 0) return false;

    const hitHandle = this.runtime.controlHandlesGroup ? this.runtime.controlHandlesGroup.hitTest(point, {
      fill: true, stroke: true, segments: true, tolerance: 8 / zoom,
      match: (res) => {
        if (!res.item?.data?.segment) return false;
        const parentPath = res.item.data.segment.path;
        return !(parentPath && this._containsItem(this.service.selectedEntities, parentPath));
      }
    }) : null;

    if (hitHandle?.item?.data) {
      if (this.service.hoveredEntity) this.runtime.clearHoverHighlight();
      const handleData = hitHandle.item.data;
      if (this.runtime.hoveredHandle !== handleData) {
        this.runtime.hoveredHandle = handleData;
        this.runtime.hoveredCurve = null;
        this.runtime.selectionRenderer.renderBezierHandles();
      }
      return true;
    }

    const paperInst = this._getPaper();
    if (!paperInst) return false;

    const mouseBox = new paperInst.Rectangle(
      point.subtract(new paperInst.Point(8 / zoom, 8 / zoom)),
      new paperInst.Size(16 / zoom, 16 / zoom)
    );

    let hitCurve = null;
    for (const rawEnt of this.service.editingEntities) {
      const ent = BaseEntity.unwrap(rawEnt);
      if (ent instanceof paperInst.Path && ent.curves && !ent.data?.isPointEntity) {
        if (ent.bounds && !ent.bounds.intersects(mouseBox)) continue;
        const loc = ent.getNearestLocation(point);
        if (loc?.point && loc.point.getDistance(point) <= (8 / zoom)) {
          hitCurve = loc.curve;
          break;
        }
      }
    }

    if (hitCurve) {
      if (this.service.hoveredEntity) this.runtime.clearHoverHighlight();
      if (this.runtime.hoveredCurve !== hitCurve || this.runtime.hoveredHandle) {
        this.runtime.hoveredHandle = null;
        this.runtime.hoveredCurve = hitCurve;
        this.runtime.selectionRenderer.renderBezierHandles();
      }
      return true;
    }

    if (this.runtime.hoveredHandle || this.runtime.hoveredCurve) {
      this.runtime.hoveredHandle = null;
      this.runtime.hoveredCurve = null;
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    return false;
  }
}