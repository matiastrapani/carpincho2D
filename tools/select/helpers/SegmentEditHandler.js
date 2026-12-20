/**
 * tools/select/SegmentEditHandler.js - Submódulo para edición, selección y arrastre de nodos/tramos
 */

import { CAD_THEME } from '../../../config/cadTheme.js';
import { getShortcutLabel } from '../../../services/input/ShortcutResolver.js';
import { MixedDragSession } from './MixedDragSession.js';
import { PolylineNodeCommand, applyPathSegmentsSnapshot } from '../../../services/commands/EditCommands.js';
import { JoinEntitiesCommand } from '../../../services/commands/cadCommands.js';
import { PolyCurveJoinEngine } from '../../../services/engines/curves/PolyCurveJoinEngine.js';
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
    this.insertDragState = null;
    this.hoveredInsertLocation = null;
    this._setInsertCursor(false);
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

  _snapshotPathSegments(path) {
    return (path?.segments || []).map((s) => ({
      point: s.point.clone(),
      handleIn: s.handleIn.clone(),
      handleOut: s.handleOut.clone()
    }));
  }

  _isEditablePolylinePath(rawEnt) {
    const paperInst = this._getPaper();
    const ent = this._resolvePaperItem(rawEnt);
    if (!ent || !paperInst || !(ent instanceof paperInst.Path)) return false;
    if (this._containsItem(this.service.selectedEntities, ent)) return false;
    if (ent.data?.isPointEntity || ent.data?.controller) return false;
    if (ent.data?.isCircleEntity || ent.data?.isArcEntity || ent.data?.isEllipseEntity || ent.data?.isEllipticalArcEntity || ent.data?.isBSpline) return false;
    const domain = ent.data?.entity || (rawEnt?.paperItem ? rawEnt : null);
    if (domain?.hasParametricGrips?.()) return false;
    if (domain?.type === 'rectangle' || domain?.type === 'bspline') return false;
    return true;
  }

  _setInsertCursor(active) {
    if (this.isInsertCursorActive === Boolean(active)) return;
    this.isInsertCursorActive = Boolean(active);
    const canvas = this.runtime?.canvasElement || (typeof document !== 'undefined' ? document.getElementById('cadCanvas') : null);
    if (!canvas) return;
    if (this.isInsertCursorActive) {
      canvas.className = 'tool-select-add';
    } else if (this.runtime?.syncToolCursor) {
      this.runtime.syncToolCursor();
    }
  }

  _findNearestInsertLocation(point, zoom) {
    const paperInst = this._getPaper();
    if (!paperInst) return null;
    const snapRadius = 14 / zoom;
    let bestLoc = null;
    let bestDist = snapRadius;

    for (const rawEnt of this.service.editingEntities || []) {
      const ent = this._resolvePaperItem(rawEnt);
      if (!this._isEditablePolylinePath(ent) || !ent.curves?.length) continue;
      if (ent.bounds && !ent.bounds.expand(snapRadius * 2).contains(point)) continue;

      const loc = ent.getNearestLocation(point);
      if (!loc?.point) continue;
      const dist = loc.point.getDistance(point);
      if (dist <= bestDist) {
        bestDist = dist;
        bestLoc = loc;
      }
    }
    return bestLoc;
  }

  _isSnapEnabled(type) {
    if (this.service?.isSnapSuspendedByAlt) return false;
    if (this.service?.isSnapMasterEnabled === false) return false;
    const filters = this.service?.snapFilters;
    if (!filters) return true;
    return filters[type] !== false;
  }

  _findPolylineHoverSnap(point, zoom) {
    const hitHandle = this.runtime.controlHandlesGroup ? this.runtime.controlHandlesGroup.hitTest(point, {
      fill: true,
      stroke: true,
      segments: true,
      tolerance: 8 / zoom,
      match: (res) => {
        const data = res.item?.data;
        return data?.type === 'anchor' && this._isEditablePolylinePath(data.segment?.path);
      }
    }) : null;

    if (hitHandle?.item?.data?.segment) {
      const seg = hitHandle.item.data.segment;
      return {
        point: seg.point.clone(),
        type: 'endpoint',
        segment: seg,
        path: seg.path,
        location: null
      };
    }

    const loc = this._findNearestInsertLocation(point, zoom);
    if (!loc?.path || !loc?.point) return null;

    const snapTol = 12 / zoom;
    const c = loc.curve;
    if (c && this._isSnapEnabled('endpoint')) {
      const s1 = c.segment1?.point;
      const s2 = c.segment2?.point;
      if (s1 && s1.getDistance(point) <= snapTol) {
        return { point: s1.clone(), type: 'endpoint', segment: c.segment1, path: loc.path, location: loc };
      }
      if (s2 && s2.getDistance(point) <= snapTol) {
        return { point: s2.clone(), type: 'endpoint', segment: c.segment2, path: loc.path, location: loc };
      }
    }

    if (c && this._isSnapEnabled('midpoint') && typeof c.getPointAtTime === 'function') {
      const midPt = c.getPointAtTime(0.5);
      if (midPt && midPt.getDistance(point) <= snapTol) {
        return { point: midPt.clone(), type: 'midpoint', segment: null, path: loc.path, location: loc };
      }
    }

    if (this.runtime?.snapManager?.findSnapPoint) {
      const extra = this.runtime.snapManager.findSnapPoint(point, { excludeEntity: null });
      if (extra?.point && extra.type !== 'nearest' && extra.type !== 'grid') {
        const nearestOnPath = loc.path.getNearestPoint(extra.point);
        if (nearestOnPath && nearestOnPath.getDistance(extra.point) <= (2 / zoom)) {
          return { point: nearestOnPath.clone(), type: extra.type, segment: null, path: loc.path, location: loc };
        }
      }
    }

    return { point: loc.point.clone(), type: 'nearest', segment: null, path: loc.path, location: loc };
  }

  _findFreeEndpointSnap(point, currentPath, excludeSegs, zoom) {
    const tol = 12 / zoom;
    let best = null;
    let bestDist = tol;
    const excluded = Array.isArray(excludeSegs) ? excludeSegs : [excludeSegs];

    for (const rawEnt of this.service.editingEntities || []) {
      const ent = this._resolvePaperItem(rawEnt);
      if (!this._isEditablePolylinePath(ent) || ent.closed || !ent.segments?.length) continue;

      const ends = [ent.firstSegment, ent.lastSegment].filter(Boolean);
      for (const seg of ends) {
        if (ent === currentPath && excluded.includes(seg)) continue;
        const dist = seg.point.getDistance(point);
        if (dist <= bestDist) {
          bestDist = dist;
          best = { path: ent, segment: seg, isFirst: seg === ent.firstSegment };
        }
      }
    }
    return best;
  }

  _applyTangentPreviewOnExtend(paperInst, state, anchorSegRef, activeSeg, targetEndpointSnap) {
    if (!paperInst || !anchorSegRef || !activeSeg) return;
    const zero = new paperInst.Point(0, 0);
    const chordLen = anchorSegRef.point.getDistance(activeSeg.point);
    const tangentLen = Math.max(0.01, chordLen / 3);
    const origAnchor = state.initialSegments?.[state.anchorIndex];
    const oppositeTangent = (existingHandle) => {
      if (!existingHandle || existingHandle.isZero()) return zero.clone();
      return existingHandle.normalize().multiply(-tangentLen);
    };

    const targetHandle = targetEndpointSnap?.isFirst
      ? targetEndpointSnap.segment.handleOut
      : targetEndpointSnap?.segment?.handleIn;

    if (state.insertedSide === 'before') {
      anchorSegRef.handleIn = oppositeTangent(origAnchor?.handleOut);
      activeSeg.handleOut = oppositeTangent(targetHandle);
    } else {
      anchorSegRef.handleOut = oppositeTangent(origAnchor?.handleIn);
      activeSeg.handleIn = oppositeTangent(targetHandle);
    }
  }

  _chooseInsertSide(path, anchorIndex, targetPt) {
    const segs = path?.segments || [];
    const len = segs.length;
    if (len < 2) return 'after';
    const anchorPt = segs[anchorIndex]?.point;
    if (!anchorPt) return 'after';
    const dir = targetPt.subtract(anchorPt);
    if (dir.length < 1e-6) return 'after';

    const hasPrev = path.closed || anchorIndex > 0;
    const hasNext = path.closed || anchorIndex < len - 1;
    const prevPt = hasPrev ? segs[(anchorIndex - 1 + len) % len].point : null;
    const nextPt = hasNext ? segs[(anchorIndex + 1) % len].point : null;

    if (!hasPrev && nextPt) {
      const vNext = nextPt.subtract(anchorPt).normalize();
      return dir.dot(vNext) < 0 ? 'before' : 'after';
    }
    if (!hasNext && prevPt) {
      const vPrev = prevPt.subtract(anchorPt).normalize();
      return dir.dot(vPrev) < 0 ? 'after' : 'before';
    }
    if (prevPt && nextPt) {
      const vPrev = prevPt.subtract(anchorPt).normalize();
      const vNext = nextPt.subtract(anchorPt).normalize();
      return dir.dot(vPrev) >= dir.dot(vNext) ? 'before' : 'after';
    }
    return 'after';
  }

  handleInsertHover(point, zoom, isCtrlOrCmd) {
    const canInsert = Boolean(isCtrlOrCmd && (this.service.editingEntities?.length || 0) > 0);
    this._setInsertCursor(canInsert);
    if (!canInsert) {
      this.hoveredInsertLocation = null;
      return false;
    }

    const snap = this._findPolylineHoverSnap(point, zoom);
    this.hoveredInsertLocation = snap?.location || null;
    if (snap?.point) {
      this.runtime?.hud?.renderSnapMarker?.(snap.point, snap.type);
      this._getPaper()?.view?.update?.();
      return true;
    }
    return false;
  }

  tryStartInsertOnMouseDown(event, zoom) {
    const isCtrlOrCmd = Boolean(event?.event?.ctrlKey || event?.event?.metaKey || this.service?.isCtrlOrCmdPressed);
    if (!isCtrlOrCmd || !(this.service.editingEntities?.length > 0)) return false;

    const hitHandle = this.runtime.controlHandlesGroup ? this.runtime.controlHandlesGroup.hitTest(event.point, {
      fill: true,
      stroke: true,
      segments: true,
      tolerance: 8 / zoom,
      match: (res) => {
        const data = res.item?.data;
        return data?.type === 'anchor' && this._isEditablePolylinePath(data.segment?.path);
      }
    }) : null;

    if (hitHandle?.item?.data?.segment) {
      const anchorSeg = hitHandle.item.data.segment;
      const path = anchorSeg.path;
      this.insertDragState = {
        mode: 'extend',
        path,
        anchorSegment: anchorSeg,
        anchorIndex: anchorSeg.index,
        initialSegments: this._snapshotPathSegments(path),
        initialClosed: Boolean(path.closed),
        activeSegment: null,
        insertedSide: null,
        startPt: anchorSeg.point.clone(),
        currentPt: anchorSeg.point.clone(),
        moved: false
      };
      return true;
    }

    const snap = this._findPolylineHoverSnap(event.point, zoom);
    const loc = snap?.location || this._findNearestInsertLocation(event.point, zoom);
    if (loc?.path) {
      const path = loc.path;
      const initialSegments = this._snapshotPathSegments(path);
      const insertLoc = (snap?.point && snap.type !== 'nearest')
        ? (path.getNearestLocation(snap.point) || loc)
        : loc;
      const newSeg = path.divideAt(insertLoc);
      if (newSeg) {
        if (snap?.point) newSeg.point = snap.point.clone();
        this._resmoothAffectedSplines();
        this.service.deselectAllHandles();
        this.service.deselectAllSegments();
        this.service.selectSegment(newSeg, false);
        this.runtime.selectionRenderer?.updateEntitiesStroke?.();
        this.runtime.selectionRenderer?.renderBezierHandles?.();
        this._getPaper()?.view?.update?.();
        this.insertDragState = {
          mode: 'insert',
          path,
          anchorSegment: null,
          anchorIndex: null,
          initialSegments,
          activeSegment: newSeg,
          insertedSide: null,
          startPt: newSeg.point.clone(),
          currentPt: newSeg.point.clone(),
          moved: false
        };
      }
      return true;
    }

    return false;
  }

  onInsertMouseDrag(event) {
    if (!this.insertDragState) return false;
    const state = this.insertDragState;
    const isShift = Boolean(event?.event?.shiftKey);
    const activeSeg = state.activeSegment || null;
    const snappedPt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: state.startPt,
      isShift,
      ignoreSegments: activeSeg ? [activeSeg] : null
    });
    const paperInst = this._getPaper();
    const zoom = paperInst?.view?.zoom || 1;
    const dist = snappedPt.getDistance(state.startPt);
    state.currentPt = snappedPt.clone();

    if (state.mode === 'insert') {
      if (dist >= 0.001) state.moved = true;
      if (state.activeSegment) {
        state.activeSegment.point = snappedPt.clone();
        this._resmoothAffectedSplines();
        this.runtime.selectionRenderer?.renderBezierHandles?.();
        paperInst?.view?.update?.();
      }
      return true;
    }

    if (dist < (2 / zoom) && !state.moved) {
      return true;
    }
    state.moved = true;

    const isOpenEndpointExtend =
      !state.path.closed &&
      (state.anchorIndex === 0 || state.anchorIndex === state.initialSegments.length - 1);
    const anchorIdxBeforeSnap = state.insertedSide === 'before' ? state.anchorIndex + 1 : state.anchorIndex;
    const targetEndpointSnap = isOpenEndpointExtend
      ? this._findFreeEndpointSnap(
          snappedPt,
          state.path,
          [state.activeSegment, state.path.segments[anchorIdxBeforeSnap]].filter(Boolean),
          zoom
        )
      : null;
    state.targetEndpointSnap = targetEndpointSnap;

    if (!state.insertedSide || !state.activeSegment) {
      state.insertedSide = this._chooseInsertSide(state.path, state.anchorIndex, snappedPt);
      applyPathSegmentsSnapshot(paperInst, state.path, state.initialSegments);
      const orig = state.initialSegments[state.anchorIndex];
      const zero = new paperInst.Point(0, 0);
      const origHIn = orig?.handleIn ? orig.handleIn.clone() : zero.clone();
      const origHOut = orig?.handleOut ? orig.handleOut.clone() : zero.clone();
      const anchorSegRef = state.path.segments[state.anchorIndex];

      if (state.insertedSide === 'before') {
        if (anchorSegRef) {
          anchorSegRef.handleIn = zero.clone();
          anchorSegRef.handleOut = origHOut;
        }
        state.activeSegment = state.path.insert(
          state.anchorIndex,
          new paperInst.Segment(snappedPt.clone(), origHIn, zero.clone())
        );
      } else {
        if (anchorSegRef) {
          anchorSegRef.handleIn = origHIn;
          anchorSegRef.handleOut = zero.clone();
        }
        state.activeSegment = state.path.insert(
          state.anchorIndex + 1,
          new paperInst.Segment(snappedPt.clone(), zero.clone(), origHOut)
        );
      }
    } else {
      state.activeSegment.point = snappedPt.clone();
    }

    if (isOpenEndpointExtend && state.activeSegment) {
      const anchorIdx = state.insertedSide === 'before' ? state.anchorIndex + 1 : state.anchorIndex;
      this._applyTangentPreviewOnExtend(paperInst, state, state.path.segments[anchorIdx], state.activeSegment, targetEndpointSnap);
    }

    if (state.activeSegment) {
      this._resmoothAffectedSplines();
      this.service.deselectAllHandles();
      this.service.deselectAllSegments();
      this.service.selectSegment(state.activeSegment, false);
    }
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    paperInst?.view?.update?.();
    return true;
  }

  onInsertMouseUp() {
    if (!this.insertDragState) return false;
    const {
      mode,
      path,
      initialSegments,
      initialClosed,
      activeSegment,
      moved,
      targetEndpointSnap
    } = this.insertDragState;
    this.insertDragState = null;
    this.runtime?.hud?.clearDragRubberBand?.();
    this.runtime?.hud?.clear?.();

    if (path && activeSegment && (mode === 'insert' || moved)) {
      const paperInst = this._getPaper();

      if (
        mode === 'extend' &&
        targetEndpointSnap?.path &&
        targetEndpointSnap.path !== path &&
        targetEndpointSnap.segment &&
        !path.closed &&
        !targetEndpointSnap.path.closed
      ) {
        activeSegment.point = targetEndpointSnap.segment.point.clone();
        const finalSegments = this._snapshotPathSegments(path);
        const { groups } = PolyCurveJoinEngine.buildJoinedGroups(
          [path, targetEndpointSnap.path],
          {
            paper: paperInst,
            layerManager: this.runtime?.layerManager || this.service?.layerManager || null,
            nameGenerator: (baseLabel) => (this.runtime?.generateNextEntityName
              ? this.runtime.generateNextEntityName(baseLabel)
              : baseLabel)
          }
        );

        if (groups.length > 0 && groups[0].resultEntity) {
          this._resmoothAffectedSplines();
          const targetPath = targetEndpointSnap.path;
          const joinCmd = new JoinEntitiesCommand(this.service, groups);
          const joinedEntity = groups[0].resultEntity;
          const removedItems = new Set([path, targetPath]);
          const restoreEditing = (entitiesToAdd) => {
            const current = (this.service.editingEntities || []).filter((ent) => {
              const item = this._resolvePaperItem(ent);
              return item && !removedItems.has(item) && item !== this._resolvePaperItem(joinedEntity);
            });
            this.service.deselectAllHandles?.();
            this.service.deselectAllSegments?.();
            this.service.editingEntities = [...current, ...entitiesToAdd];
            this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
            this.runtime?.selectionRenderer?.renderBezierHandles?.();
            paperInst?.view?.update?.();
          };
          let isFirstExecute = true;
          const self = this;
          this.service.executeCommand({
            getDescription() {
              return joinCmd.getDescription?.() || { tag: 'UNIR', label: 'Extender y unir curvas' };
            },
            execute() {
              if (!isFirstExecute) {
                applyPathSegmentsSnapshot(paperInst, path, finalSegments);
                path.closed = false;
              }
              isFirstExecute = false;
              joinCmd.execute();
              restoreEditing([joinedEntity]);
            },
            undo() {
              joinCmd.undo();
              applyPathSegmentsSnapshot(paperInst, path, initialSegments);
              if (typeof initialClosed === 'boolean') {
                path.closed = initialClosed;
              }
              const srcA = path.data?.entity || path;
              const srcB = targetPath.data?.entity || targetPath;
              self._resmoothAffectedSplines();
              restoreEditing([srcA, srcB]);
            }
          });
          this.runtime?.cadUI?.updateUndoRedoUI?.();
          return true;
        }
      }

      let finalClosed = Boolean(path.closed);
      let selectIdx = activeSegment.index;
      let label = mode === 'insert' ? 'Insertar nodo' : 'Agregar nodo';

      if (mode === 'extend' && !path.closed && path.segments.length >= 3) {
        const isFirst = activeSegment === path.firstSegment;
        const isLast = activeSegment === path.lastSegment;
        if (isFirst || isLast) {
          const otherEnd = isFirst ? path.lastSegment : path.firstSegment;
          if (otherEnd && activeSegment.point.getDistance(otherEnd.point) <= 0.01) {
            activeSegment.remove();
            path.closed = true;
            const paperInst = this._getPaper();
            const firstSeg = path.firstSegment;
            const lastSeg = path.lastSegment;
            if (paperInst && firstSeg && lastSeg) {
              const chordLen = firstSeg.point.getDistance(lastSeg.point);
              const tangentLen = Math.max(0.01, chordLen / 3);
              if (firstSeg.handleOut && !firstSeg.handleOut.isZero()) {
                firstSeg.handleIn = firstSeg.handleOut.normalize().multiply(-tangentLen);
              } else {
                firstSeg.handleIn = new paperInst.Point(0, 0);
              }
              if (lastSeg.handleIn && !lastSeg.handleIn.isZero()) {
                lastSeg.handleOut = lastSeg.handleIn.normalize().multiply(-tangentLen);
              } else {
                lastSeg.handleOut = new paperInst.Point(0, 0);
              }
            }
            finalClosed = true;
            selectIdx = otherEnd.index;
            label = path.data?.isBezier ? 'Cerrar curva Bézier' : 'Cerrar polilínea';
          }
        }
      }

      this._resmoothAffectedSplines();
      const finalSegments = this._snapshotPathSegments(path);
      this.service.executeCommand(new PolylineNodeCommand(
        this.service,
        path,
        initialSegments,
        finalSegments,
        {
          selectedSegmentIndex: selectIdx,
          label,
          initialClosed: typeof initialClosed === 'boolean' ? initialClosed : Boolean(path.closed),
          finalClosed
        }
      ));
    }
    return true;
  }
}