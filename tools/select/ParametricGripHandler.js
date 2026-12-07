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

  hitTest(point) {
    const handlesGroup = this.runtime.controlHandlesGroup;
    if (!handlesGroup) return null;

    const zoom = this._getPaper()?.view?.zoom || 1;
    const tolerance = 8 / zoom;

    const markerHit = handlesGroup.hitTest(point, {
      fill: true,
      stroke: true,
      tolerance,
      match: (res) => Boolean(
        res.item?.data?.isParametricGrip &&
        !res.item.data.isParametricEdge &&
        this._isEntityEditableByGrips(res.item.data.entity)
      )
    });
    if (markerHit) return markerHit;

    let closestEdge = null;
    let minDistance = tolerance;

    (handlesGroup.children || []).forEach((item) => {
      if (!item?.data?.isParametricEdge || typeof item.getNearestLocation !== 'function') return;
      if (!this._isEntityEditableByGrips(item.data.entity)) return;

      const loc = item.getNearestLocation(point);
      if (loc?.point) {
        const dist = loc.point.getDistance(point);
        if (dist <= minDistance) {
          minDistance = dist;
          closestEdge = item;
        }
      }
    });

    return closestEdge ? { item: closestEdge } : null;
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

  onMouseDown(event, hitGrip) {
    const point = event.point || event;
    const itemData = hitGrip?.item?.data || hitGrip?.data;
    if (!itemData) return;

    this.activeGripEntity = itemData.entity;
    this.activeGripId = itemData.gripId;
    this.gripStartPoint = point.clone();
    this.session.begin(point, event.event || null);

    this.runtime.activeParametricGrip = { entity: itemData.entity, gripId: itemData.gripId };
    if (this.runtime.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    if (typeof target?.startTransform === 'function') {
      target.startTransform();
    } else if (typeof target?.data?.controller?.startTransform === 'function') {
      target.data.controller.startTransform();
    }
  }

  onMouseDrag(event) {
    if (!this.activeGripEntity || !this.activeGripId || !this.gripStartPoint) {
      return false;
    }

    if (!this.session.hasExceededThreshold(event)) {
      return true;
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const hasDomainDrag = typeof target?.onGripDrag === 'function';
    const controller = target?.data?.controller;
    if (!hasDomainDrag && (!controller || typeof controller.onGripDrag !== 'function')) {
      return false;
    }

    this.runtime.hud.clear();
    const isShift = event.event ? event.event.shiftKey : false;
    const isCenterGrip = this.activeGripId === 'center';

    const targetPt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: isCenterGrip ? this.gripStartPoint : null,
      isShift: isCenterGrip ? isShift : false,
      excludeEntity: target,
      ignoreEntities: [target]
    });

    this.runtime.hud.updateHUD(targetPt);

    const dragOpts = { isShiftPressed: isShift };
    if (hasDomainDrag) {
      target.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
    } else {
      controller.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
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

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const controller = target?.data?.controller;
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
    }

    if (typeof target?.endTransform === 'function') {
      target.endTransform();
    } else if (controller && typeof controller.endTransform === 'function') {
      controller.endTransform();
    }

    this.reset();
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
    if (typeof target?.endTransform === 'function') {
      target.endTransform();
    } else if (controller && typeof controller.endTransform === 'function') {
      controller.endTransform();
    }

    this.session?.reset();
    this.activeGripEntity = null;
    this.activeGripId = null;
    this.gripStartPoint = null;
    if (this.runtime) {
      this.runtime.activeParametricGrip = null;
      this.runtime.hoveredParametricGrip = null;
    }
  }
}