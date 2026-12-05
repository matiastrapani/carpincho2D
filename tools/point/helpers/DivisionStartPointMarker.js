/**
 * tools/point/DivisionStartPointMarker.js - Marcadores de punto de inicio y snap para División
 */

import { CAD_THEME } from '../../../config/cadTheme.js';
import { CANVAS_LAYERS } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';

export class DivisionStartPointMarker {
  constructor({ cadService, cadRuntime, getPaper, getTargets }) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this._getPaper = getPaper;
    this._getTargets = getTargets;
    this.customStartPoints = new Map();
    this.startPointMarkersGroup = null;
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.unwrap(entityOrItem);
  }

  _getHudLayer() {
    const p = this._getPaper();
    return this.runtime.hudLayer
      || this.runtime.hud?.hudLayer
      || p.project?.layers?.find((l) => l.name === CANVAS_LAYERS.HUD)
      || null;
  }

  _resolveSelectedPointStyle() {
    const zoom = this._getPaper().view?.zoom || 1;
    const nodeTheme = CAD_THEME.node || {};
    const selTheme = CAD_THEME.selection?.node || {};
    return {
      radius: (selTheme.selectedRadiusPx || nodeTheme.selectedRadiusPx || 4.0) / zoom,
      fillColor: selTheme.fillColor || nodeTheme.defaultFillColor || CAD_THEME.canvas.backgroundColor,
      strokeColor: selTheme.strokeColor || CAD_THEME.selection.strokeColor,
      strokeWidth: (selTheme.selectedWidthPx || nodeTheme.selectedStrokeWidthPx || 2.0) / zoom
    };
  }

  render() {
    this.clear();
    const p = this._getPaper();
    const hudLayer = this._getHudLayer();
    if (!hudLayer) return;

    const style = this._resolveSelectedPointStyle();
    this.startPointMarkersGroup = new p.Group({ insert: false, guide: true, data: { isAuxiliary: true } });

    this._getTargets().forEach((entity) => {
      const pt = this.customStartPoints.get(entity)
        || entity.getPointAt?.(0)
        || entity.children?.[0]?.getPointAt?.(0);
      if (!pt) return;

      this.startPointMarkersGroup.addChild(new p.Path.Circle({
        center: pt,
        radius: style.radius,
        fillColor: style.fillColor,
        strokeColor: style.strokeColor,
        strokeWidth: style.strokeWidth,
        insert: false,
        guide: true,
        data: { isAuxiliary: true }
      }));
    });

    hudLayer.addChild(this.startPointMarkersGroup);
    if (p.view) p.view.update();
  }

  clear() {
    if (this.startPointMarkersGroup) {
      this.startPointMarkersGroup.remove();
      this.startPointMarkersGroup = null;
    }
  }

  resolveSnap(mousePoint, renderMarker = false) {
    const targets = this._getTargets();
    if (targets.length === 0) {
      if (renderMarker) this.runtime.hud?.renderSnapMarker(null, null);
      return { point: mousePoint, type: null, entity: null };
    }

    const snap = this.service.calculateOsnap(mousePoint, null, {
      filterOverrides: { nearest: true, center: false },
      forceMasterEnabled: true
    });

    if (renderMarker) {
      this.runtime.hud?.renderSnapMarker(snap.type ? snap.point : null, snap.type || null);
    }

    return snap;
  }

  _findSnappedTarget(snapResult, mousePoint, targets) {
    if (!snapResult?.type) return null;

    const EPS = 0.05;
    const isPointOnTarget = (ent) => {
      const curvePt = ent.getNearestPoint?.(snapResult.point) || ent.children?.[0]?.getNearestPoint?.(snapResult.point);
      return curvePt ? curvePt.getDistance(snapResult.point) <= EPS : false;
    };

    if (snapResult.entity) {
      const snappedItem = this._resolvePaperItem(snapResult.entity);
      const direct = targets.find((t) => t === snappedItem || t.children?.includes(snappedItem));
      if (direct && isPointOnTarget(direct)) return direct;
    }

    let bestTarget = null;
    let bestCursorDist = Infinity;

    targets.forEach((ent) => {
      if (!isPointOnTarget(ent)) return;
      const cursorPt = ent.getNearestPoint?.(mousePoint) || ent.children?.[0]?.getNearestPoint?.(mousePoint);
      const cursorDist = cursorPt ? cursorPt.getDistance(mousePoint) : Infinity;
      if (cursorDist < bestCursorDist) {
        bestCursorDist = cursorDist;
        bestTarget = ent;
      }
    });

    return bestTarget;
  }

  selectAt(mousePoint) {
    const targets = this._getTargets();
    const snap = this.resolveSnap(mousePoint, false);
    const targetItem = this._findSnappedTarget(snap, mousePoint, targets);
    if (!targetItem) return false;

    const startPt = targetItem.getNearestPoint?.(snap.point)
      || targetItem.children?.[0]?.getNearestPoint?.(snap.point)
      || snap.point;

    this.customStartPoints.set(targetItem, startPt);
    this.render();
    return true;
  }

  reset() {
    this.clear();
    this.customStartPoints.clear();
  }
}
