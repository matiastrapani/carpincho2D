/**
 * services/renderers/PointLayerRenderer.js
 */
import { CAD_THEME } from '../../config/cadTheme.js';
import { CANVAS_LAYERS } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';

export class PointLayerRenderer {
  constructor(cadService, cadRuntime = null, paperInst = null) {
    this._service = cadService;
    this._runtime = cadRuntime;
    this._paper = paperInst || cadRuntime?.paper || cadService?.runtime?.paper || null;
  }

  get service() {
    return this._service;
  }

  get runtime() {
    return this._runtime || this.service?.runtime || null;
  }

  _getPaper() {
    return this._paper || this.runtime?.paper || null;
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  ensurePointsLayer() {
    const paperInst = this._getPaper();
    if (!paperInst || !paperInst.project) return null;

    const viewportManager = this.runtime?.viewportManager;

    let pointsLayer = viewportManager?.pointsLayer
      || paperInst.project.layers.find((l) => l.name === CANVAS_LAYERS.POINTS);

    if (!pointsLayer) {
      pointsLayer = new paperInst.Layer({ name: CANVAS_LAYERS.POINTS, insert: false });
      paperInst.project.addLayer(pointsLayer);
    }

    if (viewportManager && !viewportManager.pointsLayer) {
      viewportManager.pointsLayer = pointsLayer;
    }

    const drawLayer = viewportManager?.drawLayer || paperInst.project.layers.find((l) => l.name === CANVAS_LAYERS.DRAW);
    const nodesLayer = viewportManager?.nodesLayer || paperInst.project.layers.find((l) => l.name === CANVAS_LAYERS.NODES);
    const hudLayer = viewportManager?.hudLayer || paperInst.project.layers.find((l) => l.name === CANVAS_LAYERS.HUD);

    if (drawLayer) drawLayer.sendToBack();
    if (nodesLayer && drawLayer) nodesLayer.insertAbove(drawLayer);
    if (nodesLayer) {
      pointsLayer.insertAbove(nodesLayer);
    } else if (drawLayer) {
      pointsLayer.insertAbove(drawLayer);
    }
    if (hudLayer) hudLayer.bringToFront();

    return pointsLayer;
  }

  updatePointEntitiesScale() {
    const paperInst = this._getPaper();
    if (!paperInst || !paperInst.view) return;

    const zoom = paperInst.view.zoom;
    const pointsLayer = this.ensurePointsLayer();

    const nodeTheme = CAD_THEME?.node || {};
    const nodeSelectionTheme = CAD_THEME?.selection?.node || {};

    const entities = this.service?.entities || [];
    const selectedSet = new Set(
      (this.service?.selectedEntities || []).map((s) => this._resolvePaperItem(s)).filter(Boolean)
    );
    const hoveredItem = this._resolvePaperItem(this.service?.hoveredEntity);
    const hoveredPoints = [];
    const selectedPoints = [];

    entities.forEach((rawEnt) => {
      const ent = this._resolvePaperItem(rawEnt);
      const isPoint = rawEnt?.type === 'point' || Boolean(ent?.data?.isPointEntity);
      if (!ent || !isPoint || !ent.bounds) return;

      if (pointsLayer && ent.parent !== pointsLayer) {
        pointsLayer.addChild(ent);
      }

      const isSelected = selectedSet.has(ent);
      const isHovered = hoveredItem === ent;

      let radiusPx = isSelected
        ? (nodeSelectionTheme.selectedRadiusPx || nodeTheme.selectedRadiusPx || 4.0)
        : (nodeSelectionTheme.normalRadiusPx || nodeTheme.normalRadiusPx || 3.5);

      if (isHovered && !isSelected) {
        radiusPx += 0.5;
      }

      const targetRadius = radiusPx / zoom;
      const center = ent.position.clone();
      ent.bounds.width = targetRadius * 2;
      ent.bounds.height = targetRadius * 2;
      ent.position = center;

      let strokeWidthPx = isSelected
        ? (nodeSelectionTheme.selectedWidthPx || nodeTheme.selectedStrokeWidthPx || 2.0)
        : (nodeSelectionTheme.normalWidthPx || nodeTheme.strokeWidthPx || 1.0);

      if (isHovered && !isSelected) {
        strokeWidthPx *= 1.5;
      }

      ent.strokeWidth = strokeWidthPx / zoom;

      if (isSelected) {
        selectedPoints.push(ent);
      } else if (isHovered) {
        hoveredPoints.push(ent);
      }
    });

    hoveredPoints.forEach((ent) => ent.bringToFront());
    selectedPoints.forEach((ent) => ent.bringToFront());

    paperInst.view.update();
  }
}