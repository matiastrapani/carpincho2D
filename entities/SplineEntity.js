/**
 * entities/SplineEntity.js
 * Entidad de dominio para curvas suaves (paper.Path con data.isSpline = true).
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class SplineEntity extends BaseEntity {
  static MIN_VERTICES = 2;
  static DEFAULT_SMOOTH_TYPE = 'continuous';
  static SMOOTH_TYPE = SplineEntity.DEFAULT_SMOOTH_TYPE;
  static SMOOTH_MODES = [
    { id: 'continuous', label: 'Continuo' },
    { id: 'catmull-rom', label: 'Catmull-Rom' }
  ];

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'spline' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < SplineEntity.MIN_VERTICES) {
      throw new Error(`SplineEntity requiere al menos ${SplineEntity.MIN_VERTICES} puntos de control.`);
    }

    this.paperItem.data.isSpline = true;
    if (!this.paperItem.data.smoothType) {
      this.paperItem.data.smoothType = options.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE;
    }
    this._initialVertices = null;
  }

  static create(points = [], options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('SplineEntity.create requiere options.paper.');
    }
    if (!Array.isArray(points) || points.length < SplineEntity.MIN_VERTICES) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const path = new p.Path({
      segments: points.map((pt) => pt.clone()),
      closed: Boolean(options.closed),
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    path.data = {
      isSpline: true,
      smoothType: options.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    const entity = new SplineEntity(path, {
      ...options,
      smoothType: path.data.smoothType
    });
    entity.resmooth();
    return entity;
  }

  get smoothType() {
    return this.paperItem?.data?.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE;
  }

  setSmoothType(type) {
    if (!this.paperItem || !type) return false;
    this.paperItem.data.smoothType = type;
    this.resmooth(type);
    return true;
  }

  resmooth(type = this.smoothType) {
    if (!this.paperItem || this.vertexCount < SplineEntity.MIN_VERTICES) return;
    this.paperItem.segments.forEach((seg) => {
      seg.handleIn.set(0, 0);
      seg.handleOut.set(0, 0);
    });
    this.paperItem.smooth({ type });
  }

  get vertexCount() {
    return this.paperItem?.segments?.length || 0;
  }

  get vertices() {
    if (!this.paperItem?.segments) return [];
    return this.paperItem.segments.map((seg) => seg.point.clone());
  }

  get closed() {
    return Boolean(this.paperItem?.closed);
  }

  set closed(value) {
    if (!this.paperItem) return;
    this.paperItem.closed = Boolean(value);
    this.resmooth();
  }

  get length() {
    return this.paperItem?.length || 0;
  }

  isEditable() {
    return true;
  }

  getVertex(index) {
    const seg = this.paperItem?.segments?.[index];
    return seg ? seg.point.clone() : null;
  }

  setVertex(index, pt) {
    const seg = this.paperItem?.segments?.[index];
    if (!seg || !pt) return false;
    seg.point = pt.clone();
    this.resmooth();
    return true;
  }

  addVertex(pt, index = null) {
    if (!this.paperItem || !pt) return false;
    const cloned = pt.clone();
    if (typeof index === 'number' && index >= 0 && index <= this.vertexCount) {
      this.paperItem.insert(index, cloned);
    } else {
      this.paperItem.add(cloned);
    }
    this.resmooth();
    return true;
  }

  removeVertex(index) {
    if (!this.paperItem || this.vertexCount <= SplineEntity.MIN_VERTICES) {
      return false;
    }
    if (index < 0 || index >= this.vertexCount) return false;
    this.paperItem.removeSegment(index);
    this.resmooth();
    return true;
  }

  getGrips() {
    const grips = this.vertices.map((pt, idx) => ({
      id: `vertex_${idx}`,
      point: pt,
      cursor: 'pointer'
    }));
    return { grips, outlineSegments: [] };
  }

  startTransform() {
    super.startTransform();
    this._initialVertices = this.vertices;
  }

  onGripDrag(gripId, currentPt, _startPt, _options = {}) {
    if (!this.paperItem || !currentPt || !gripId?.startsWith('vertex_')) return;
    const idx = Number(gripId.slice(7));
    if (Number.isInteger(idx) && idx >= 0 && idx < this.vertexCount) {
      this.setVertex(idx, currentPt);
    }
  }

  endTransform() {
    super.endTransform();
    this._initialVertices = null;
  }

  cancelTransform() {
    if (this._initialVertices && this.paperItem) {
      this.paperItem.removeSegments();
      this.paperItem.addSegments(this._initialVertices.map((pt) => pt.clone()));
      this.resmooth();
    }
    super.cancelTransform();
    this._initialVertices = null;
  }

  toJSON() {
    const base = super.toJSON();
    return {
      ...base,
      closed: this.closed,
      smoothType: this.smoothType,
      vertices: this.vertices.map((pt) => ({ x: pt.x, y: pt.y }))
    };
  }
}