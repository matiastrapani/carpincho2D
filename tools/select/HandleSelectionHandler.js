/**
 * tools/submodules/HandleSelectionHandler.js
 */

import { MixedDragSession } from './MixedDragSession.js';
import { TransformEntityCommand } from '../../services/commands/TransformCommands.js';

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
        this.handleDragStartPt = seg.point.clone();
        this.grabOffset = this.handleDragStartPt.subtract(point);
        this.activeHandleData = { segment: seg, type: 'anchor' };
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
      if (
        rawType === 'anchor' &&
        ownerEntity?.type === 'rectangle' &&
        typeof ownerEntity.beginRectEdit === 'function' &&
        (this.service.selectedHandles?.length || 0) === 0 &&
        (this.service.selectedEntities?.length || 0) === 0
      ) {
        const selSegs = this.service.selectedSegments || [];
        const pathSegs = seg.path?.segments || [];
        const selectedCurvesCount = Array.isArray(seg.path?.curves)
          ? seg.path.curves.filter((c) => this.service.isSelectedCurve?.(c)).length
          : 0;

        const hasOppositePair =
          selSegs.length === 2 &&
          pathSegs.indexOf(selSegs[0]) >= 0 &&
          pathSegs.indexOf(selSegs[1]) >= 0 &&
          ((pathSegs.indexOf(selSegs[0]) + 2) % 4) === pathSegs.indexOf(selSegs[1]);

        const hasConsecutiveEdgesOrMulti =
          selectedCurvesCount >= 2 || selSegs.length >= 3;

        if (hasOppositePair || hasConsecutiveEdgesOrMulti) {
          if (ownerEntity.beginRectEdit('move', { segment: seg }, this.handleDragStartPt)) {
            this.activeRectEntity = ownerEntity;
            this.activeRectMode = 'move';
          }
        } else if (selSegs.length === 1 && selSegs[0] === seg) {
          if (ownerEntity.beginRectEdit('vertex', { segment: seg }, this.handleDragStartPt)) {
            this.activeRectEntity = ownerEntity;
            this.activeRectMode = 'vertex';
          }
        } else if (selSegs.length === 2 && selSegs.includes(seg) && Array.isArray(seg.path?.curves)) {
          const matchingCurve = seg.path.curves.find(
            (c) =>
              (c.segment1 === selSegs[0] && c.segment2 === selSegs[1]) ||
              (c.segment1 === selSegs[1] && c.segment2 === selSegs[0])
          );
          if (
            matchingCurve &&
            ownerEntity.beginRectEdit('edge', { curve: matchingCurve, segment: seg }, this.handleDragStartPt)
          ) {
            this.activeRectEntity = ownerEntity;
            this.activeRectMode = 'edge';
          }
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

    if (this.activeRectEntity && typeof this.activeRectEntity.updateRectEdit === 'function') {
      const rawTargetPoint = event.point.add(this.grabOffset);
      const startPt = this.handleDragStartPt;
      let finalPoint;
      if (this.activeRectMode === 'move') {
        finalPoint = startPt
          ? this.session.resolveSnappedPoint(startPt, rawTargetPoint, isShift)
          : rawTargetPoint;
        this.activeRectEntity.updateRectEdit(finalPoint);
      } else {
        const isVertexShift = this.activeRectMode === 'vertex' && isShift;
        finalPoint = startPt
          ? this.session.resolveSnappedPoint(startPt, rawTargetPoint, false, { updateRubberBand: !isVertexShift })
          : rawTargetPoint;
        this.activeRectEntity.updateRectEdit(finalPoint, { isShiftPressed: isShift });
      }
      const w = this.activeRectEntity.width;
      const h = this.activeRectEntity.height;
      const ratio = (w < 0.005 && h < 0.005)
        ? '—'
        : h < 0.005
          ? '♾️'
          : (w / h) > 9999
            ? '♾️'
            : (w / h).toFixed(2);
      const rbColor = this.runtime.hud.resolveSelectionRubberBandColor();
      const hudEndPt = (this.activeRectMode === 'vertex' && isShift && typeof this.activeRectEntity.getEditedVertexPoint === 'function')
        ? (this.activeRectEntity.getEditedVertexPoint() || finalPoint)
        : finalPoint;
      if (this.activeRectMode === 'vertex' && isShift) {
        this.runtime.hud.updateDragRubberBand(startPt || hudEndPt, hudEndPt, { color: rbColor });
      }
      this.runtime.hud.updateFeedbackLabels(startPt || hudEndPt, hudEndPt, {
        primaryText: `Ancho: ${w.toFixed(2)}, Alto: ${h.toFixed(2)}`,
        secondaryText: `Proporción: ${ratio}`,
        color: rbColor
      });
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
      return;
    }

    const rawTargetPoint = event.point.add(this.grabOffset);
    const startPt = this.handleDragStartPt;
    const finalPoint = startPt
      ? this.session.resolveSnappedPoint(startPt, rawTargetPoint, isShift)
      : rawTargetPoint;

    this.session.applyDelta(finalPoint.subtract(startPt));
    this.runtime.selectionRenderer.renderBezierHandles();
  }

  onMouseUp() {
    if (this.activeRectEntity) {
      const rectEntity = this.activeRectEntity;
      const initialState = rectEntity.getInitialRectTransformState?.();
      const finalState = rectEntity.getRectTransformState?.();
      const isValidSize = typeof rectEntity.hasValidDimensions === 'function' ? rectEntity.hasValidDimensions() : true;
      rectEntity.clearRectEdit?.();

      if (this.session.isConfirmed && isValidSize && initialState && finalState) {
        const cmd = new TransformEntityCommand(this.service, rectEntity, initialState, finalState);
        this.service.executeCommand(cmd);
      } else if (initialState) {
        rectEntity.applyTransformState(initialState);
      }
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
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

  cancelDrag() {
    if (this.activeRectEntity) {
      const initialState = this.activeRectEntity.getInitialRectTransformState?.();
      this.activeRectEntity.clearRectEdit?.();
      if (initialState) this.activeRectEntity.applyTransformState(initialState);
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.reset();
      return;
    }
    this.session.cancel();
    this.reset();
  }
}