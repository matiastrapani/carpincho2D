/**
 * entities/PolylineEntity.js
 * Entidad de dominio para polilíneas abiertas o cerradas de N vértices.
 */

import { BaseEntity } from './BaseEntity.js';
import { LineEntity } from './LineEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class PolylineEntity extends BaseEntity {
  static MIN_VERTICES = 2;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'polyline' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < PolylineEntity.MIN_VERTICES) {
      throw new Error(`PolylineEntity requiere al menos ${PolylineEntity.MIN_VERTICES} segmentos.`);
    }

    this._clearBezierHandles();
    this._initialVertices = null;
  }

  static create(points = [], options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('PolylineEntity.create requiere options.paper.');
    }
    if (!Array.isArray(points) || points.length < PolylineEntity.MIN_VERTICES) {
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
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    return new PolylineEntity(path, options);
  }

  _clearBezierHandles() {
    if (!this.paperItem?.segments) return;
    for (const seg of this.paperItem.segments) {
      seg.clearHandles();
    }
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
    if (this.paperItem) {
      this.paperItem.closed = Boolean(value);
    }
  }

  get length() {
    return this.paperItem?.length || 0;
  }

  getVertex(index) {
    const seg = this.paperItem?.segments?.[index];
    return seg ? seg.point.clone() : null;
  }

  setVertex(index, pt) {
    const seg = this.paperItem?.segments?.[index];
    if (!seg || !pt) return false;
    seg.point = pt.clone();
    seg.clearHandles();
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
    this._clearBezierHandles();
    return true;
  }

  removeVertex(index) {
    if (!this.paperItem || this.vertexCount <= PolylineEntity.MIN_VERTICES) {
      return false;
    }
    if (index < 0 || index >= this.vertexCount) return false;
    this.paperItem.removeSegment(index);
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
      this._clearBezierHandles();
    }
    super.cancelTransform();
    this._initialVertices = null;
  }

  explode(options = {}) {
    const p = options.paper || this.paper;
    if (!p || !this.paperItem) return null;

    const verts = this.vertices;
    if (verts.length < 2) return null;

    const edgeCount = this.closed ? verts.length : verts.length - 1;
    const created = [];

    for (let i = 0; i < edgeCount; i++) {
      const p1 = verts[i];
      const p2 = verts[(i + 1) % verts.length];
      const lineEnt = LineEntity.create(p1, p2, {
        paper: p,
        layerManager: options.layerManager || this.layerManager,
        layerId: options.layerId ?? this.layerId,
        isDynamic: this.data?.isDynamicStroke ?? true,
        baseWidth: this.data?.baseStrokeWidth ?? 1
      });
      if (!lineEnt?.paperItem) continue;

      lineEnt.paperItem.data = {
        ...(lineEnt.paperItem.data || {}),
        layerId: this.layerId,
        colorByLayer: this.data?.colorByLayer ?? true,
        opacityByLayer: this.data?.opacityByLayer ?? true,
        widthByLayer: this.data?.widthByLayer ?? true,
        isDynamicStroke: this.data?.isDynamicStroke ?? true,
        baseStrokeWidth: this.data?.baseStrokeWidth ?? 1,
        origStrokeColor: this.data?.origStrokeColor ?? null,
        origFillColor: this.data?.origFillColor ?? null,
        origStrokeWidth: this.data?.origStrokeWidth ?? this.paperItem.strokeWidth
      };
      if (this.paperItem.strokeColor) lineEnt.paperItem.strokeColor = this.paperItem.strokeColor.clone();
      lineEnt.paperItem.strokeWidth = this.paperItem.strokeWidth;
      lineEnt.paperItem.opacity = this.paperItem.opacity;
      if (Array.isArray(this.paperItem.dashArray) && this.paperItem.dashArray.length > 0) {
        lineEnt.paperItem.dashArray = [...this.paperItem.dashArray];
      }
      created.push(lineEnt);
    }

    return created.length > 0 ? created : null;
  }

  toJSON() {
    const base = super.toJSON();
    return {
      ...base,
      closed: this.closed,
      vertices: this.vertices.map((pt) => ({ x: pt.x, y: pt.y }))
    };
  }
}