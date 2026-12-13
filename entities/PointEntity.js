/**
 * entities/PointEntity.js
 * Entidad de dominio para puntos CAD (reside visualmente en pointsLayer).
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';
import { CANVAS_LAYERS, DEFAULT_LAYER_ID } from '../config/cadConstants.js';

export class PointEntity extends BaseEntity {
  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'point' });

    const data = this.paperItem.data;
    data.isPointEntity = true;

    const initialPt = options.centerPt || data.centerPt || this.paperItem.position;
    if (initialPt) {
      data.centerPt = initialPt.clone();
    }
  }

  getTransformState() {
    const pos = this.position;
    return {
      position: pos ? pos.clone() : null,
      matrix: this.paperItem?.matrix ? this.paperItem.matrix.clone() : null,
      rotation: this.paperItem?.rotation || 0
    };
  }

  applyTransformState(state) {
    if (!state || !this.paperItem) return;
    const targetPos = state.position || (state.matrix ? state.matrix.translation : null);
    if (targetPos) {
      this.position = targetPos;
    }
  }

  isEditable() {
    return false;
  }

  restoreToLayer(layerManager = null, fallbackLayer = null) {
    if (!this.paperItem) return;
    const manager = layerManager || this.layerManager;
    if (manager) {
      const targetLayerId = String(this.data?.layerId || manager.activeLayerId || DEFAULT_LAYER_ID);
      manager.assignEntityToLayer(this.paperItem, targetLayerId);
    } else {
      const pointsLayer = this.paper?.project?.layers?.find((l) => l.name === CANVAS_LAYERS.POINTS) || fallbackLayer;
      if (pointsLayer && (!this.paperItem.parent || this.paperItem.layer !== pointsLayer)) {
        pointsLayer.addChild(this.paperItem);
      }
    }

    const zoom = this.paper?.view?.zoom;
    if (zoom) {
      this.syncVisualScale(zoom, Boolean(this.selected));
    }
  }

  static create(point, options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('PointEntity.create requiere options.paper.');
    }
    if (!point) return null;

    const zoom = p.view?.zoom || 1;
    const nodeTheme = CAD_THEME.node;
    const layerManager = options.layerManager || null;
    const activeLayerId = layerManager ? layerManager.activeLayerId : DEFAULT_LAYER_ID;
    const layerId = String(options.layerId || activeLayerId);
    const colorByLayer = options.colorByLayer !== undefined ? options.colorByLayer : true;

    let strokeColor = options.strokeColor;
    if (colorByLayer && layerManager) {
      const layer = layerManager.layers.get(layerId);
      strokeColor = layer ? layer.color : nodeTheme.defaultStrokeColor;
    } else if (!strokeColor) {
      strokeColor = nodeTheme.defaultStrokeColor;
    }

    const fillColor = options.fillColor || nodeTheme.defaultFillColor || CAD_THEME.canvas.backgroundColor;
    const strokeWidth = (nodeTheme.strokeWidthPx || 1.0) / zoom;

    const pointMarker = new p.Path.Circle({
      center: point,
      radius: (nodeTheme.normalRadiusPx || 3.5) / zoom,
      fillColor,
      strokeColor,
      strokeWidth,
      insert: false
    });

    pointMarker.data = {
      isPointEntity: true,
      layerId,
      colorByLayer,
      centerPt: point.clone(),
      origFillColor: fillColor,
      origStrokeColor: colorByLayer ? undefined : strokeColor,
      origStrokeWidth: strokeWidth
    };

    return new PointEntity(pointMarker, {
      ...options,
      layerId,
      centerPt: point
    });
  }

  get position() {
    return this.data?.centerPt || this.paperItem?.position || null;
  }

  set position(pt) {
    if (!this.paperItem || !pt) return;
    const cloned = pt.clone();
    this.paperItem.position = cloned;
    this.paperItem.data.centerPt = cloned.clone();
  }

  moveBy(delta) {
    if (!this.paperItem || !delta || !this.position) return;
    this.position = this.position.add(delta);
  }

  rotate(angle, center) {
    if (!this.paperItem || !this.position || !Number.isFinite(angle)) return;
    this.position = center ? this.position.rotate(angle, center) : this.position.rotate(angle);
  }

  scale(sx, sy, center) {
    if (!this.paperItem || !this.position) return;
    const factorX = Number.isFinite(sx) ? sx : 1;
    const factorY = Number.isFinite(sy) ? sy : factorX;
    const origin = center || this.position;
    this.position = new this.paperItem.position.constructor(
      origin.x + (this.position.x - origin.x) * factorX,
      origin.y + (this.position.y - origin.y) * factorY
    );
  }

  setLayer(layerId) {
    if (!this.paperItem) return;
    const targetLayerId = String(layerId || DEFAULT_LAYER_ID);
    this.paperItem.data.layerId = targetLayerId;
    this.applyLayerStyles();
  }

  syncVisualScale(zoom, isSelected = false) {
    if (!this.paperItem || !Number.isFinite(zoom) || zoom <= 0) return;

    const nodeTheme = CAD_THEME.node;
    const targetRadiusPx = isSelected
      ? (nodeTheme.selectedRadiusPx || 4.0)
      : (nodeTheme.normalRadiusPx || 3.5);
    const targetStrokePx = isSelected
      ? (nodeTheme.selectedStrokeWidthPx || 2.0)
      : (nodeTheme.strokeWidthPx || 1.0);

    const currentRadius = this.paperItem.bounds.width / 2;
    const targetRadius = targetRadiusPx / zoom;

    if (currentRadius > 0) {
      this.paperItem.scale(targetRadius / currentRadius, this.position);
    }

    const scaledStroke = targetStrokePx / zoom;
    this.paperItem.strokeWidth = scaledStroke;
    this.paperItem.data.origStrokeWidth = scaledStroke;
  }

  getGrips() {
    if (!this.position) return { grips: [], outlineSegments: [] };
    return {
      grips: [{ id: 'center', point: this.position.clone(), cursor: 'move' }],
      outlineSegments: []
    };
  }

  toJSON() {
    const base = super.toJSON();
    const pos = this.position;
    return {
      ...base,
      center: pos ? { x: pos.x, y: pos.y } : null
    };
  }
}