/**
 * tools/select/ParametricGripHandler.js - Gestor de interacción y transformaciones con Grips Paramétricos
 */

import { TransformEntityCommand } from '../../services/commands/cadCommands.js';
import { MixedDragSession } from './MixedDragSession.js';

export class ParametricGripHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.activeGripEntity = null;
    this.activeGripId = null;
    this.gripStartPoint = null;
    this._wasAlreadySelectedOnDown = false;
    this._wasWholeEntitySelectedOnDown = false;
    this._isShiftOnDown = false;
    this._isMultiSelectionDrag = false;
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  _resolveDomainTarget(entity) {
    if (!entity) return null;
    return entity.data?.entity || (entity.paperItem ? entity : null) || entity;
  }

  _isEntityEditableByGrips(entity) {
    if (!entity) return false;
    const domainEntity = this._resolveDomainTarget(entity);
    return Boolean(this.service.editingEntities?.includes(domainEntity));
  }

  hitTestAll(point) {
    const handlesGroup = this.runtime.controlHandlesGroup;
    if (!handlesGroup) return [];

    const zoom = this._getPaper()?.view?.zoom || 1;
    const tolerance = 8 / zoom;
    const results = [];
    const seen = new Set();

    const markerOptions = {
      fill: true,
      stroke: true,
      tolerance,
      match: (res) => Boolean(
        res.item?.data?.isParametricGrip &&
        !res.item.data.isParametricEdge &&
        this._isEntityEditableByGrips(res.item.data.entity)
      )
    };

    const rawMarkerHits = typeof handlesGroup.hitTestAll === 'function'
      ? handlesGroup.hitTestAll(point, markerOptions)
      : [handlesGroup.hitTest(point, markerOptions)].filter(Boolean);

    for (const res of rawMarkerHits) {
      const data = res?.item?.data;
      if (!data) continue;
      const key = `${data.entity?.id || ''}:${data.gripId || ''}:marker`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(res);
    }

    const edgeHits = [];
    (handlesGroup.children || []).forEach((item) => {
      if (!item?.data?.isParametricEdge || typeof item.getNearestLocation !== 'function') return;
      if (!this._isEntityEditableByGrips(item.data.entity)) return;

      const loc = item.getNearestLocation(point);
      if (loc?.point) {
        const dist = loc.point.getDistance(point);
        if (dist <= tolerance) {
          edgeHits.push({ item, point: loc.point, distance: dist });
        }
      }
    });

    edgeHits.sort((a, b) => a.distance - b.distance);
    for (const edge of edgeHits) {
      const data = edge.item.data;
      const key = `${data.entity?.id || ''}:${data.gripId || 'edge'}:edge`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ item: edge.item, point: edge.point });
    }

    return results;
  }

  hitTest(point) {
    const hits = this.hitTestAll(point);
    return hits.length > 0 ? hits[0] : null;
  }

  handleHover(point) {
    const hitGrip = this.hitTest(point);
    const paperInst = this._getPaper();

    if (hitGrip && hitGrip.item && hitGrip.item.data) {
      if (this.service.hoveredEntity) {
        this.runtime.clearHoverHighlight();
      }
      document.body.style.cursor = hitGrip.item.data.cursor || 'default';
      const newHover = {
        entity: hitGrip.item.data.entity,
        gripId: hitGrip.item.data.gripId
      };

      if (!this.runtime.hoveredParametricGrip ||
          this.runtime.hoveredParametricGrip.entity !== newHover.entity ||
          this.runtime.hoveredParametricGrip.gripId !== newHover.gripId) {
        this.runtime.hoveredParametricGrip = newHover;
        if (this.runtime.selectionRenderer?.renderBezierHandles) {
          this.runtime.selectionRenderer.renderBezierHandles();
        }
        if (paperInst?.view) {
          paperInst.view.update();
        }
      }
      return true;
    }

    if (this.runtime.hoveredParametricGrip) {
      this.runtime.hoveredParametricGrip = null;
      if (this.runtime.selectionRenderer?.renderBezierHandles) {
        this.runtime.selectionRenderer.renderBezierHandles();
      }
      if (paperInst?.view) {
        paperInst.view.update();
      }
    }
    return false;
  }

  _isCircularEntity(target) {
    return target?.type === 'circle' || target?.type === 'arc';
  }

  _isWholeCircularSelected(target) {
    if (!this._isCircularEntity(target)) return false;
    const targetPaper = target?.paperItem || target;
    const inSelectedEntities = (this.service?.selectedEntities || []).some(
      (e) => (e?.paperItem || e) === targetPaper
    );
    if (inSelectedEntities) return true;
    const grips = (this.service?.selectedParametricGrips || []).filter(
      (g) => g?.entity === target || (g?.entity?.paperItem || g?.entity) === targetPaper
    );
    return grips.length >= 2 || grips.some((g) => g.gripId === 'center');
  }

  _hasMixedSubSelection() {
    const hasSegs = (this.service?.selectedSegments?.length || 0) > 0;
    const hasHandles = (this.service?.selectedHandles?.length || 0) > 0;
    const hasMultiGrips = (this.service?.selectedParametricGrips?.length || 0) > 1;
    return hasSegs || hasHandles || hasMultiGrips;
  }

  onMouseDown(event, hitGrip) {
    const point = event.point || event;
    const itemData = hitGrip?.item?.data || hitGrip?.data;
    if (!itemData) return;

    const target = this._resolveDomainTarget(itemData.entity);
    const isCircular = this._isCircularEntity(target);
    const isShift = Boolean(event.event?.shiftKey);
    const isGripMarker = Boolean(isCircular && !itemData.isParametricEdge && itemData.gripId);
    const sm = this.service.selectionManager;

    this._isShiftOnDown = isShift;
    this._wasWholeEntitySelectedOnDown = this._isWholeCircularSelected(target);
    this._wasAlreadySelectedOnDown = isGripMarker
      ? Boolean(this._wasWholeEntitySelectedOnDown || sm?.isSelectedParametricGrip?.(target, itemData.gripId))
      : false;

    if (isGripMarker) {
      if (isShift) {
        if (this._wasAlreadySelectedOnDown) {
          sm?.deselectParametricGrip?.(target, itemData.gripId);
          return;
        }
        sm?.selectParametricGrip?.(target, itemData.gripId, true);
      } else if (!this._wasAlreadySelectedOnDown) {
        sm?.selectParametricGrip?.(target, itemData.gripId, false);
      }
    }

    let resolvedStartPt = point.clone();
    if (isCircular && typeof target.getGrips === 'function') {
      const rawGrips = target.getGrips();
      const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
      if (Array.isArray(grips) && grips.length > 0) {
        let closestGrip = grips.find((g) => g.id === itemData.gripId) || null;
        if (!closestGrip) {
          let minDist = Infinity;
          grips.forEach((g) => {
            if (!g?.point) return;
            const d = g.point.getDistance(point);
            if (d < minDist) {
              minDist = d;
              closestGrip = g;
            }
          });
        }
        if (closestGrip?.point) {
          resolvedStartPt = closestGrip.point.clone();
        }
      }
    }

    this.activeGripEntity = itemData.entity;
    this.activeGripId = itemData.gripId;
    this.gripStartPoint = resolvedStartPt;
    this._isMultiSelectionDrag = this._hasMixedSubSelection();
    this.session.begin(point, event.event || null);

    this.runtime.activeParametricGrip = { entity: itemData.entity, gripId: itemData.gripId };
    if (this.runtime.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }

    if (!this._isMultiSelectionDrag) {
      if (typeof target?.startTransform === 'function') {
        target.startTransform();
      } else if (typeof target?.data?.controller?.startTransform === 'function') {
        target.data.controller.startTransform();
      }
    }
  }

  onMouseDrag(event) {
    if (!this.activeGripEntity || !this.activeGripId || !this.gripStartPoint) {
      return false;
    }

    if (!this.session.hasExceededThreshold(event)) {
      return true;
    }

    if (this._isMultiSelectionDrag) {
      this.runtime.hud.clear();
      const isShift = Boolean(event.event?.shiftKey);
      const startPt = this.gripStartPoint;
      const rawTargetPivot = startPt.add(event.point.subtract(this.session.mouseStartPt));
      const currentPivotPos = this.session.resolveSnappedPoint(startPt, rawTargetPivot, isShift);
      const globalDelta = currentPivotPos.subtract(startPt);
      this.runtime.renderPivotMarker?.(currentPivotPos);
      this.session.applyDelta(globalDelta);
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      const paperInst = this._getPaper();
      if (paperInst?.view) {
        paperInst.view.update();
      }
      return true;
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const hasDomainDrag = typeof target?.onGripDrag === 'function';
    const controller = target?.data?.controller;
    if (!hasDomainDrag && (!controller || typeof controller.onGripDrag !== 'function')) {
      return false;
    }

    this.runtime.hud.clear();
    const isCircular = this._isCircularEntity(target);
    const isShift = Boolean(event.event?.shiftKey);
    const isCtrl = Boolean(event.event?.ctrlKey || event.event?.metaKey);
    const isCenterGrip = this.activeGripId === 'center';
    const isWholeCircularDrag = isCircular && (
      isCenterGrip ||
      this._wasWholeEntitySelectedOnDown ||
      this._isWholeCircularSelected(target)
    );

    const ignoreList = [target, target?.paperItem].filter(Boolean);
    const targetPt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: this.gripStartPoint,
      isShift: isWholeCircularDrag ? isShift : false,
      excludeEntity: target,
      ignoreEntities: ignoreList
    });

    this.runtime.hud.updateHUD(targetPt);

    const dragOpts = { isShiftPressed: isShift, isCtrlPressed: isCtrl };
    if (isWholeCircularDrag) {
      const startCenter = target._initialCircleState?.center || target._initialArcState?.center || target.center;
      target.center = startCenter.add(targetPt.subtract(this.gripStartPoint));
    } else if (hasDomainDrag) {
      target.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
    } else {
      controller.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
    }

    if (isCircular && target.center) {
      const rbColor = this.runtime.hud.resolveSelectionRubberBandColor();
      if (isWholeCircularDrag) {
        const pivotStartPt = this.gripStartPoint;
        this.runtime?.renderPivotMarker?.(targetPt);
        this.runtime.hud.updateDragRubberBand(pivotStartPt, targetPt, { color: rbColor });
        this.runtime.hud.updateFeedbackLabels(pivotStartPt, targetPt, {
          primaryLabel: 'L',
          color: rbColor,
          force: true
        });
      } else if (target.type === 'circle') {
        const rawGrips = target.getGrips();
        const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
        const activeGripDef = (grips || []).find((g) => g.id === this.activeGripId);
        const gripPt = activeGripDef?.point || targetPt;
        const oppositeMap = { e: 'w', w: 'e', n: 's', s: 'n' };
        const oppGripDef = isCtrl
          ? (grips || []).find((g) => g.id === oppositeMap[this.activeGripId])
          : null;
        const fromPt = oppGripDef?.point || target.center;

        this.runtime.hud.updateDragRubberBand(fromPt, gripPt, { color: rbColor });
        this.runtime.hud.updateFeedbackLabels(fromPt, gripPt, {
          primaryLabel: isCtrl ? 'D' : 'R',
          primaryValue: isCtrl ? target.diameter : target.radius,
          color: rbColor,
          force: true
        });
      } else if (target.type === 'arc') {
        const rawGrips = target.getGrips();
        const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
        const activeGripDef = (grips || []).find((g) => g.id === this.activeGripId);
        const gripPt = activeGripDef?.point || targetPt;
        this.runtime.hud.updateDragRubberBand(target.center, gripPt, { color: rbColor });
        this.runtime.hud.updateFeedbackLabels(target.center, gripPt, {
          primaryLabel: 'R',
          primaryValue: target.radius,
          color: rbColor,
          force: true
        });
      }
    }

    if (this.runtime.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    const paperInst = this._getPaper();
    if (paperInst?.view) {
      paperInst.view.update();
    }

    return true;
  }

  onMouseUp() {
    if (!this.activeGripEntity || !this.activeGripId) return false;

    if (this._isMultiSelectionDrag) {
      if (this.session.isConfirmed) {
        this.session.commitMoveCommand();
      } else if (!this._isShiftOnDown && this._wasAlreadySelectedOnDown && this.activeGripId && this.activeGripId !== 'edge') {
        const target = this._resolveDomainTarget(this.activeGripEntity);
        this.service.selectionManager?.selectParametricGrip?.(target, this.activeGripId, false);
      }
      this.reset();
      this.runtime?.hud?.clearDragRubberBand?.();
      this.runtime?.selectionRenderer?.renderBezierHandles?.();
      return true;
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const controller = target?.data?.controller;
    const activeGripId = this.activeGripId;
    if (this.session.isConfirmed) {
      const initialState = typeof target?.getInitialTransformState === 'function'
        ? target.getInitialTransformState()
        : (controller?.getInitialTransformState?.() || null);
      const finalState = typeof target?.getTransformState === 'function'
        ? target.getTransformState()
        : (controller?.getTransformState?.() || null);

      if (initialState && finalState) {
        const cmd = new TransformEntityCommand(this.service, target, initialState, finalState);
        this.service.executeCommand(cmd);
      }
    } else if (this._isCircularEntity(target) && !this._isShiftOnDown && this._wasAlreadySelectedOnDown && activeGripId && activeGripId !== 'edge') {
      this.service.selectionManager?.selectParametricGrip?.(target, activeGripId, false);
    }

    if (typeof target?.endTransform === 'function') {
      target.endTransform();
    } else if (controller && typeof controller.endTransform === 'function') {
      controller.endTransform();
    }

    this.reset();
    this.runtime?.hud?.clearDragRubberBand?.();
    if (this.runtime?.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    return true;
  }

  isActive() {
    return !!(this.activeGripEntity && this.activeGripId);
  }

  cancelDrag() {
    if (!this.activeGripEntity) return false;

    if (this._isMultiSelectionDrag) {
      this.session.cancel();
      this.reset();
      this.runtime?.hud?.clearDragRubberBand?.();
      this.runtime?.selectionRenderer?.renderBezierHandles?.();
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
      return true;
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const controller = target?.data?.controller;
    if (this.session?.isConfirmed) {
      if (typeof target?.cancelTransform === 'function') {
        target.cancelTransform();
      } else if (typeof controller?.cancelTransform === 'function') {
        controller.cancelTransform();
      }
    }

    this.reset();
    this.runtime?.hud?.clearDragRubberBand?.();
    if (this.runtime?.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    const paperInst = this._getPaper();
    if (paperInst?.view) {
      paperInst.view.update();
    }
    return true;
  }

  reset() {
    const target = this._resolveDomainTarget(this.activeGripEntity);
    const controller = target?.data?.controller;
    if (!this._isMultiSelectionDrag) {
      if (typeof target?.endTransform === 'function') {
        target.endTransform();
      } else if (controller && typeof controller.endTransform === 'function') {
        controller.endTransform();
      }
    }

    this.session?.reset();
    this.activeGripEntity = null;
    this.activeGripId = null;
    this.gripStartPoint = null;
    this._wasAlreadySelectedOnDown = false;
    this._wasWholeEntitySelectedOnDown = false;
    this._isShiftOnDown = false;
    this._isMultiSelectionDrag = false;
    if (this.runtime) {
      this.runtime.activeParametricGrip = null;
      this.runtime.hoveredParametricGrip = null;
    }
  }
}