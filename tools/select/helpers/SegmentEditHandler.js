/**
 * tools/select/SegmentEditHandler.js - Submódulo para edición, selección y arrastre de nodos/tramos
 */

import { CAD_THEME } from '../../../config/cadTheme.js';
import { getShortcutLabel } from '../../../services/input/ShortcutResolver.js';
import { MixedDragSession } from './MixedDragSession.js';
import { SplineEntity } from '../../../entities/SplineEntity.js';
import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import {
  hasOtherEntitySubSelection,
  resolveRectEditSpec,
  updateRectEditFeedback,
  finishRectEdit
} from './RectEditHelper.js';

export class SegmentEditHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.lastClickTime = 0;
    this.lastClickEntity = null;
    this.activeRectEntity = null;
    this.activeRectMode = null;
    this.reset();
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || this.service?.paper || null;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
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
    const raw = this._resolvePaperItem(item);
    if (!raw || !Array.isArray(list)) return false;
    return list.some((entry) => this._resolvePaperItem(entry) === raw);
  }

  reset() {
    this.runtime?.hud?.clearDragRubberBand?.();
    this.session?.reset();
    this.dragAnchorSegment = null;
    this.grabOffset = null;
    this.pivotPoint = null;
    this.activeRectEntity = null;
    this.activeRectMode = null;
  }

  resetClickHistory() {
    this.lastClickTime = 0;
    this.lastClickEntity = null;
  }

  tryEnterEditModeOnDoubleClick(targetEntity, isShift, now) {
    const rawTarget = this._resolvePaperItem(targetEntity);
    const isDoubleClick = (now - this.lastClickTime) < 350 && this._resolvePaperItem(this.lastClickEntity) === rawTarget;
    this.lastClickTime = now;
    this.lastClickEntity = rawTarget;

    const paperInst = this._getPaper();
    const domainEntity = rawTarget?.data?.entity || (targetEntity?.paperItem ? targetEntity : null);
    const isParametric = Boolean(domainEntity?.hasParametricGrips?.() || rawTarget?.data?.controller);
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
    this.service.selectionManager?.deselectAllParametricGrips?.();

    const paperInst = this._getPaper();

    const handlesToSelect = [];
    const parametricGripsToSelect = [];
    const collectSegmentAndHandles = (seg) => {
      if (!seg) return;
      this.service.selectSegment(seg, true);
      if (seg.path?.data?.isSpline || seg.path?.data?.entity?.type === 'spline') return;
      if (seg.handleIn && !seg.handleIn.isZero()) {
        handlesToSelect.push({ segment: seg, type: 'handleIn' });
      }
      if (seg.handleOut && !seg.handleOut.isZero()) {
        handlesToSelect.push({ segment: seg, type: 'handleOut' });
      }
    };

    this.service.editingEntities.forEach((rawEnt) => {
      const entity = this._resolvePaperItem(rawEnt);
      const domain = entity?.data?.entity || (rawEnt?.paperItem ? rawEnt : null);
      if (!entity || entity.visible === false) return;
      if (entity.data?.controller) {
        if (domain?.type === 'image' && typeof domain.getGrips === 'function') {
          const rawGrips = domain.getGrips();
          const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
          (grips || []).forEach((g) => {
            if (g?.id) parametricGripsToSelect.push({ entity: domain, gripId: g.id });
          });
          ['n', 'e', 's', 'w'].forEach((edgeId) => {
            parametricGripsToSelect.push({ entity: domain, gripId: edgeId });
          });
        }
        return;
      }

      if (domain?.hasParametricGrips?.()) {
        if (typeof domain.getGrips === 'function') {
          const rawGrips = domain.getGrips();
          const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
          (grips || []).forEach((g) => {
            if (g?.id) parametricGripsToSelect.push({ entity: domain, gripId: g.id });
          });
        }
        return;
      }

      const layerId = String(entity.data?.layerId || DEFAULT_LAYER_ID);
      const layer = this.runtime.layerManager?.layers?.get(layerId);
      if (layer && (layer.locked || layer.visible === false)) return;

      if (domain?.type === 'rectangle' && typeof domain.setSelectedCorners === 'function') {
        domain.setSelectedCorners([0, 1, 2, 3], this.service);
        return;
      } else if (paperInst && entity instanceof paperInst.Path && !entity.data?.isPointEntity) {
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

    if (parametricGripsToSelect.length > 0) {
      this.service.selectionManager?.selectParametricGrips?.(parametricGripsToSelect, true);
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
      this.service.selectionManager?.deselectAllParametricGrips?.();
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

      const ownerEntity = curve.path?.data?.entity;
      const isRectEdge = Boolean(ownerEntity && ownerEntity.type === 'rectangle' && typeof ownerEntity.beginRectEdit === 'function');
      const nearestCurvePt = isRectEdge && typeof curve.getNearestPoint === 'function'
        ? curve.getNearestPoint(point)
        : null;

      this.dragAnchorSegment = activePivotSeg;
      this.pivotPoint = nearestCurvePt
        ? nearestCurvePt.clone()
        : (activePivotSeg ? activePivotSeg.point.clone() : point.clone());
      this.grabOffset = this.pivotPoint.subtract(point);
      this.session.begin(point, nativeEvent);

      const ownerPath = curve.path;
      if (isRectEdge && !hasOtherEntitySubSelection(this.service, ownerPath)) {
        const spec = resolveRectEditSpec(this.service, ownerPath, {
          anchorSegment: activePivotSeg,
          anchorCurve: curve
        });
        if (spec && ownerEntity.beginRectEdit(spec.mode, spec.target, this.pivotPoint)) {
          this.activeRectEntity = ownerEntity;
          this.activeRectMode = spec.mode;
        }
      }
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
    const rawItem = this._resolvePaperItem(targetItem);
    const isAlreadyInEditMode = this._containsItem(this.service.editingEntities, rawItem);
    const isEntityFullySelected = this._containsItem(this.service.selectedEntities, rawItem);
    const domainEntity = rawItem?.data?.entity || (targetItem?.paperItem ? targetItem : null);
    const isParametric = Boolean(domainEntity?.hasParametricGrips?.() || rawItem?.data?.controller);

    if (
      !isAlreadyInEditMode ||
      isEntityFullySelected ||
      !paperInst ||
      isParametric ||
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
      this.service.selectionManager?.deselectAllParametricGrips?.();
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
    const rawTarget = this._resolvePaperItem(targetItem);
    const isAlreadyInEditMode = this._containsItem(this.service.editingEntities, rawTarget);
    const isEntityFullySelected = this._containsItem(this.service.selectedEntities, rawTarget);
    const domainEntity = rawTarget?.data?.entity || (targetItem?.paperItem ? targetItem : null);
    const isParametric = Boolean(domainEntity?.hasParametricGrips?.() || rawTarget?.data?.controller);

    if (!isAlreadyInEditMode || isEntityFullySelected || !paperInst || isParametric || !(rawTarget instanceof paperInst.Path) || rawTarget.data?.isPointEntity) {
      return false;
    }

    if (domainEntity?.type === 'rectangle' && typeof domainEntity.isAffineRectangle === 'function' && domainEntity.isAffineRectangle()) {
      const corners = domainEntity.corners;
      const getCornerSeg = (idx) => domainEntity.getRepresentativeSegmentForCorner(idx);
      const zoom = paperInst.view?.zoom || 1;
      const tol = 8 / zoom;
      let bestEdge = null;
      let bestDist = tol;

      for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
        const pA = corners[edgeIdx];
        const pB = corners[(edgeIdx + 1) % 4];
        const tempLine = new paperInst.Path.Line({ from: pA, to: pB, insert: false });
        const np = tempLine.getNearestPoint(event.point);
        tempLine.remove();
        const d = np ? np.getDistance(event.point) : Infinity;
        if (d <= bestDist) {
          bestDist = d;
          bestEdge = {
            isVirtualRectEdge: true,
            path: rawTarget,
            entity: rawTarget,
            edgeIndex: edgeIdx,
            segment1: getCornerSeg(edgeIdx),
            segment2: getCornerSeg((edgeIdx + 1) % 4),
            getNearestPoint: (pt) => {
              const l = new paperInst.Path.Line({ from: pA, to: pB, insert: false });
              const res = l.getNearestPoint(pt);
              l.remove();
              return res || pA.add(pB).multiply(0.5);
            }
          };
        }
      }

      if (bestEdge) {
        return this.selectCurveAndPrepareDrag(bestEdge, event.point, Boolean(event.event?.shiftKey), true, event.event);
      }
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
    const isCtrl = Boolean(event.event?.ctrlKey || event.event?.metaKey);

    if (this.activeRectEntity && typeof this.activeRectEntity.updateRectEdit === 'function') {
      const startPt = this.pivotPoint || this.session.mouseStartPt || event.point;
      const rawTargetPoint = this.grabOffset ? event.point.add(this.grabOffset) : event.point;
      updateRectEditFeedback(this.runtime, this._getPaper(), this.activeRectEntity, {
        startPt,
        rawTargetPoint,
        isShift,
        isCtrl,
        mode: this.activeRectMode,
        session: this.session
      });
      return true;
    }

    const pivotSegData =
      this.session.segmentsStart.find((s) => s.segment === this.dragAnchorSegment) ||
      this.session.segmentsStart[0];

    let globalDelta;
    let anchorStartPt = startMousePt;
    let currentTargetPt = event.point;

    if (pivotSegData && pivotSegData.initialPt) {
      const startPt = pivotSegData.initialPt;
      const rawTargetPivot = startPt.add(event.point.subtract(startMousePt));
      let tangentFromPt = null;
      if (this.session.segmentsStart.length === 1 && !(this.session.handlesStart?.length > 0)) {
        const seg = pivotSegData.segment;
        const path = seg?.path;
        if (path && !path.closed && Array.isArray(path.segments) && path.segments.length >= 2) {
          const segIdx = path.segments.indexOf(seg);
          if (segIdx === 0) {
            const hOut = pivotSegData.initialHandleOut || seg.handleOut;
            tangentFromPt = (hOut && !hOut.isZero())
              ? startPt.add(hOut)
              : path.segments[1]?.point?.clone() || null;
          } else if (segIdx === path.segments.length - 1) {
            const hIn = pivotSegData.initialHandleIn || seg.handleIn;
            tangentFromPt = (hIn && !hIn.isZero())
              ? startPt.add(hIn)
              : path.segments[path.segments.length - 2]?.point?.clone() || null;
          }
        }
      }
      const currentPivotPos = this.session.resolveSnappedPoint(startPt, rawTargetPivot, isShift, {
        updateRubberBand: false,
        fromPointOverride: tangentFromPt
      });
      globalDelta = currentPivotPos.subtract(startPt);
      anchorStartPt = startPt;
      currentTargetPt = currentPivotPos;
      this.runtime.renderPivotMarker(currentPivotPos);
    } else {
      const targetMousePt = this.runtime.applyOrthoConstraint(startMousePt, event.point, isShift);
      globalDelta = targetMousePt.subtract(startMousePt);
      currentTargetPt = targetMousePt;
    }

    this.session.applyDelta(globalDelta);
    this._resmoothAffectedSplines();
    const rubberBandColor = this.runtime?.hud?.resolveSelectionRubberBandColor?.();
    this.runtime?.hud?.updateDragRubberBand?.(anchorStartPt, currentTargetPt, {
      color: rubberBandColor
    });
    this.runtime?.hud?.updateFeedbackLabels?.(anchorStartPt, currentTargetPt);
    this.session.renderParametricFeedback(globalDelta);

    this.runtime.selectionRenderer.renderBezierHandles();
    this._getPaper()?.view?.update?.();
    return true;
  }

  _resmoothAffectedSplines() {
    const seenPaths = new Set();
    for (const entry of this.session.segmentsStart || []) {
      const path = entry?.segment?.path;
      if (!path || seenPaths.has(path)) continue;
      const domain = path.data?.entity || null;
      if (path.data?.isSpline || domain?.type === 'spline') {
        seenPaths.add(path);
        if (typeof domain?.resmooth === 'function') {
          domain.resmooth();
        } else if (typeof path.smooth === 'function') {
          path.segments?.forEach((seg) => {
            seg.handleIn?.set?.(0, 0);
            seg.handleOut?.set?.(0, 0);
          });
          const smoothType = path.data?.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE;
          path.smooth({ type: smoothType });
        }
      }
    }
  }

  onMouseUp() {
    if (this.activeRectEntity) {
      finishRectEdit(this.service, this.runtime, this.activeRectEntity, this.session.isConfirmed);
      this.reset();
      return true;
    }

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
    if (this.activeRectEntity) {
      finishRectEdit(this.service, this.runtime, this.activeRectEntity, false);
      this.reset();
      return;
    }
    this.session.cancel();
    this._resmoothAffectedSplines();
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
      const ent = this._resolvePaperItem(rawEnt);
      const domain = ent?.data?.entity || (rawEnt?.paperItem ? rawEnt : null);
      if (domain?.type === 'rectangle' && typeof domain.isAffineRectangle === 'function' && domain.isAffineRectangle()) {
        const corners = domain.corners;
        const getCornerSeg = (idx) => domain.getRepresentativeSegmentForCorner(idx);
        let bestEdge = null;
        let bestDist = 8 / zoom;
        for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
          const pA = corners[edgeIdx];
          const pB = corners[(edgeIdx + 1) % 4];
          const tempLine = new paperInst.Path.Line({ from: pA, to: pB, insert: false });
          const np = tempLine.getNearestPoint(point);
          tempLine.remove();
          const d = np ? np.getDistance(point) : Infinity;
          if (d <= bestDist) {
            bestDist = d;
            bestEdge = {
              isVirtualRectEdge: true,
              path: ent,
              entity: ent,
              edgeIndex: edgeIdx,
              segment1: getCornerSeg(edgeIdx),
              segment2: getCornerSeg((edgeIdx + 1) % 4),
              getNearestPoint: (pt) => {
                const l = new paperInst.Path.Line({ from: pA, to: pB, insert: false });
                const res = l.getNearestPoint(pt);
                l.remove();
                return res || pA.add(pB).multiply(0.5);
              }
            };
          }
        }
        if (bestEdge) {
          hitCurve = bestEdge;
          break;
        }
        continue;
      }

      const isParametric = Boolean(domain?.hasParametricGrips?.() || ent?.data?.controller);
      if (ent instanceof paperInst.Path && ent.curves && !ent.data?.isPointEntity && !isParametric) {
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