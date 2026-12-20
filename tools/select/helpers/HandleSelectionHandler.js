/**
 * tools/submodules/HandleSelectionHandler.js
 */

import { MixedDragSession } from './MixedDragSession.js';
import { SplineEntity } from '../../../entities/SplineEntity.js';
import {
  hasOtherEntitySubSelection,
  resolveRectEditSpec,
  updateRectEditFeedback,
  finishRectEdit
} from './RectEditHelper.js';

export class HandleSelectionHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.reset();
  }

  reset() {
    this.runtime?.hud?.clearDragRubberBand?.();
    this.session?.reset();
    this.activeHandleData = null;
    this.dragTargetMeta = null;
    this.handleDragStartPt = null;
    this.grabOffset = null;
    this.activeRectEntity = null;
    this.activeRectMode = null;
  }

  _updateSelectionOnMouseDown(seg, rawType, armHandleType, isShift) {
    if (rawType === 'arm') {
      const isArmActive = this.service.selectedSegments.includes(seg) &&
                          this.service.isSelectedHandle(seg, armHandleType);
      if (isShift) {
        if (isArmActive) {
          this.service.deselectHandle(seg, armHandleType);
        } else {
          this.service.selectSegment(seg, true);
          this.service.selectHandle(seg, armHandleType, true);
        }
      } else if (!isArmActive) {
        this.service.deselectAllEntities();
        this.service.deselectAllHandles();
        this.service.deselectAllSegments();
        this.service.selectionManager?.deselectAllParametricGrips?.();
        this.service.selectSegment(seg, true);
        this.service.selectHandle(seg, armHandleType, true);
      }
      return;
    }

    if (rawType === 'anchor') {
      const isSelected = this.service.selectedSegments.includes(seg);
      if (isShift) {
        if (isSelected) this.service.deselectSegment(seg);
        else this.service.selectSegment(seg, true);
      } else if (!isSelected) {
        this.service.deselectAllEntities();
        this.service.deselectAllSegments();
        this.service.deselectAllHandles();
        this.service.selectionManager?.deselectAllParametricGrips?.();
        this.service.selectSegment(seg, true);
      }
      return;
    }

    const isSelected = this.service.isSelectedHandle(seg, rawType);
    if (isShift) {
      if (isSelected) this.service.deselectHandle(seg, rawType);
      else this.service.selectHandle(seg, rawType, true);
    } else if (!isSelected) {
      this.service.deselectAllEntities();
      this.service.deselectAllHandles();
      this.service.deselectAllSegments();
      this.service.selectionManager?.deselectAllParametricGrips?.();
      this.service.selectHandle(seg, rawType, false);
    }
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  hitTest(point) {
    if (!this.runtime.controlHandlesGroup) return null;

    const zoom = this._getPaper()?.view?.zoom || 1;
    return this.runtime.controlHandlesGroup.hitTest(point, {
      fill: true,
      stroke: true,
      segments: true,
      tolerance: 8 / zoom,
      match: (res) => {
        if (!res.item || !res.item.data || !res.item.data.segment) return false;

        // Ignorar tiradores si la entidad completa ya está seleccionada como objeto
        const parentPath = res.item.data.segment.path;
        if (
          parentPath &&
          (this.service.selectedEntities || []).some(
            (ent) => (ent?.paperItem || ent) === parentPath
          )
        ) {
          return false;
        }

        return true;
      }
    });
  }

  selectAndPrepareDrag(handleData, point, isShift, enableDrag = true, nativeEvent = null) {
    const seg = handleData?.segment;
    if (!seg || !seg.path) return false;

    const rawType = handleData.type;
    this._updateSelectionOnMouseDown(seg, rawType, handleData.handleType, isShift);

    if (enableDrag) {
      if (rawType === 'arm' || rawType === 'anchor') {
        const anchorStartPt = (rawType === 'anchor' && handleData.vertexPoint)
          ? handleData.vertexPoint.clone()
          : seg.point.clone();
        this.handleDragStartPt = anchorStartPt;
        this.grabOffset = this.handleDragStartPt.subtract(point);
        this.activeHandleData = { segment: seg, type: 'anchor', cornerIndex: handleData.cornerIndex };
        this.dragTargetMeta = rawType === 'arm'
          ? {
              kind: 'arm',
              handleType: handleData.handleType,
              segmentIndex: seg.index,
              path: seg.path
            }
          : null;
      } else {
        const handlePos = (rawType === 'handleIn')
          ? seg.point.add(seg.handleIn)
          : seg.point.add(seg.handleOut);
        this.handleDragStartPt = handlePos.clone();
        this.grabOffset = handlePos.subtract(point);
        this.activeHandleData = { segment: seg, type: rawType };
        this.dragTargetMeta = null;
      }

      this.session.begin(point, nativeEvent);

      const ownerEntity = seg.path?.data?.entity;
      const ownerPath = seg.path;

      if (
        rawType === 'anchor' &&
        ownerEntity?.type === 'rectangle' &&
        typeof ownerEntity.beginRectEdit === 'function' &&
        (this.service.selectedHandles?.length || 0) === 0 &&
        !hasOtherEntitySubSelection(this.service, ownerPath)
      ) {
        const spec = resolveRectEditSpec(this.service, ownerPath, { anchorSegment: seg });
        if (spec?.mode === 'vertex' && Number.isInteger(handleData.cornerIndex)) {
          spec.target.cornerIndex = handleData.cornerIndex;
        }
        if (spec && ownerEntity.beginRectEdit(spec.mode, spec.target, this.handleDragStartPt)) {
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

  onMouseDown(event, hitResult) {
    const handleData = hitResult?.item?.data;
    if (!handleData) return;

    const isShift = Boolean(event.event?.shiftKey);
    this.selectAndPrepareDrag(handleData, event.point, isShift, true, event.event);
  }

  onMouseDrag(event) {
    if (!this.activeHandleData) return;

    const { segment: activeSeg } = this.activeHandleData;
    if (!activeSeg) {
      this.reset();
      return;
    }

    if (!this.session.hasExceededThreshold(event)) {
      return;
    }

    const isShift = event.event ? event.event.shiftKey : false;
    const isCtrl = Boolean(event.event?.ctrlKey || event.event?.metaKey);

    if (this.activeRectEntity && typeof this.activeRectEntity.updateRectEdit === 'function') {
      const rawTargetPoint = event.point.add(this.grabOffset);
      const startPt = this.handleDragStartPt;
      updateRectEditFeedback(this.runtime, this._getPaper(), this.activeRectEntity, {
        startPt,
        rawTargetPoint,
        isShift,
        isCtrl,
        mode: this.activeRectMode,
        session: this.session
      });
      return;
    }

    const rawTargetPoint = event.point.add(this.grabOffset);
    const startPt = this.handleDragStartPt;
    const finalPoint = startPt
      ? this.session.resolveSnappedPoint(startPt, rawTargetPoint, isShift, {
          updateRubberBand: false
        })
      : rawTargetPoint;

    const globalDelta = startPt ? finalPoint.subtract(startPt) : event.point.subtract(this.session.mouseStartPt);
    this.session.applyDelta(globalDelta);
    this._resmoothActiveSpline();
    this.runtime?.hud?.updateHUD?.(finalPoint);
    if (startPt) {
      const rbColor = this.runtime?.hud?.resolveSelectionRubberBandColor?.();
      this.runtime?.hud?.updateDragRubberBand?.(startPt, finalPoint, {
        color: rbColor
      });
      this.runtime?.hud?.updateFeedbackLabels?.(startPt, finalPoint, { color: rbColor });
    }
    this.session.renderParametricFeedback(globalDelta);
    this.runtime.selectionRenderer.renderBezierHandles();
    this._getPaper()?.view?.update?.();
  }

  onMouseUp() {
    if (this.activeRectEntity) {
      finishRectEdit(this.service, this.runtime, this.activeRectEntity, this.session.isConfirmed);
      this.reset();
      return;
    }

    if (!this.activeHandleData || !this.handleDragStartPt || !this.session.isConfirmed) {
      this.reset();
      return;
    }

    this.session.commitMoveCommand({ dragMeta: this.dragTargetMeta });
    this.reset();
  }

  _resmoothActiveSpline() {
    const path = this.activeHandleData?.segment?.path;
    if (!path) return;
    const domain = path.data?.entity || null;
    if (path.data?.isSpline || domain?.type === 'spline') {
      if (typeof domain?.resmooth === 'function') {
        domain.resmooth();
      } else if (typeof path.smooth === 'function') {
        path.segments?.forEach((seg) => {
          seg.handleIn?.set?.(0, 0);
          seg.handleOut?.set?.(0, 0);
        });
        path.smooth({ type: path.data?.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE });
      }
    }
  }

  cancelDrag() {
    if (this.activeRectEntity) {
      finishRectEdit(this.service, this.runtime, this.activeRectEntity, false);
      this.reset();
      return;
    }
    this.session.cancel();
    this.reset();
  }
}