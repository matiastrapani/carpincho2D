/**
 * entities/BezierEntity.js
 * Entidad de dominio para curvas Bézier cúbicas con anclas y tiradores explícitos.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class BezierEntity extends BaseEntity {
  static MIN_ANCHORS = 2;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'bezier' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < BezierEntity.MIN_ANCHORS) {
      throw new Error(`BezierEntity requiere al menos ${BezierEntity.MIN_ANCHORS} anclas.`);
    }

    this.paperItem.data.isBezier = true;
    this._initialAnchors = null;
  }

  static create(anchors = [], options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('BezierEntity.create requiere options.paper.');
    }
    if (!Array.isArray(anchors) || anchors.length < BezierEntity.MIN_ANCHORS) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const segments = anchors.map((item) => {
      if (item && item.point) {
        return new p.Segment(
          item.point.clone(),
          item.handleIn ? item.handleIn.clone() : null,
          item.handleOut ? item.handleOut.clone() : null
        );
      }
      return new p.Segment(item.clone());
    });

    const path = new p.Path({
      segments,
      closed: Boolean(options.closed),
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    path.data = {
      isBezier: true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    return new BezierEntity(path, options);
  }

  get anchorCount() {
    return this.paperItem?.segments?.length || 0;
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

  getAnchor(index) {
    const seg = this.paperItem?.segments?.[index];
    if (!seg) return null;
    return {
      point: seg.point.clone(),
      handleIn: seg.handleIn ? seg.handleIn.clone() : null,
      handleOut: seg.handleOut ? seg.handleOut.clone() : null
    };
  }

  getAnchors() {
    const list = [];
    for (let i = 0; i < this.anchorCount; i += 1) {
      list.push(this.getAnchor(i));
    }
    return list;
  }

  setAnchorPoint(index, pt) {
    const seg = this.paperItem?.segments?.[index];
    if (!seg || !pt) return false;
    seg.point = pt.clone();
    return true;
  }

  setHandleIn(index, vec, { mirrorOpposite = false } = {}) {
    const seg = this.paperItem?.segments?.[index];
    if (!seg || !vec) return false;
    seg.handleIn = vec.clone();
    if (mirrorOpposite) {
      seg.handleOut = vec.multiply(-1);
    }
    return true;
  }

  setHandleOut(index, vec, { mirrorOpposite = false } = {}) {
    const seg = this.paperItem?.segments?.[index];
    if (!seg || !vec) return false;
    seg.handleOut = vec.clone();
    if (mirrorOpposite) {
      seg.handleIn = vec.multiply(-1);
    }
    return true;
  }

  addAnchor(anchorDesc, index = null) {
    if (!this.paperItem || !anchorDesc) return false;
    const PointCtor = this.paper?.Point || (anchorDesc.point || anchorDesc).constructor;
    const SegCtor = this.paper?.Segment || this.paperItem.segments[0].constructor;

    const pt = anchorDesc.point ? anchorDesc.point.clone() : anchorDesc.clone();
    const hIn = anchorDesc.handleIn ? anchorDesc.handleIn.clone() : new PointCtor(0, 0);
    const hOut = anchorDesc.handleOut ? anchorDesc.handleOut.clone() : new PointCtor(0, 0);
    const seg = new SegCtor(pt, hIn, hOut);

    if (typeof index === 'number' && index >= 0 && index <= this.anchorCount) {
      this.paperItem.insert(index, seg);
    } else {
      this.paperItem.add(seg);
    }
    return true;
  }

  removeAnchor(index) {
    if (!this.paperItem || this.anchorCount <= BezierEntity.MIN_ANCHORS) {
      return false;
    }
    if (index < 0 || index >= this.anchorCount) return false;
    this.paperItem.removeSegment(index);
    return true;
  }

  getGrips() {
    const grips = this.getAnchors().map((anc, idx) => ({
      id: `anchor_${idx}`,
      point: anc.point,
      cursor: 'pointer'
    }));
    return { grips, outlineSegments: [] };
  }

  startTransform() {
    super.startTransform();
    this._initialAnchors = this.getAnchors();
  }

  onGripDrag(gripId, currentPt, _startPt, _options = {}) {
    if (!this.paperItem || !currentPt || !gripId?.startsWith('anchor_')) return;
    const idx = Number(gripId.slice(7));
    if (Number.isInteger(idx) && idx >= 0 && idx < this.anchorCount) {
      this.setAnchorPoint(idx, currentPt);
    }
  }

  endTransform() {
    super.endTransform();
    this._initialAnchors = null;
  }

  cancelTransform() {
    if (this._initialAnchors && this.paperItem) {
      const SegCtor = this.paper?.Segment || this.paperItem.segments[0].constructor;
      this.paperItem.removeSegments();
      this.paperItem.addSegments(
        this._initialAnchors.map((a) => new SegCtor(a.point.clone(), a.handleIn?.clone(), a.handleOut?.clone()))
      );
    }
    super.cancelTransform();
    this._initialAnchors = null;
  }

  toJSON() {
    const base = super.toJSON();
    return {
      ...base,
      closed: this.closed,
      anchors: this.getAnchors().map((a) => ({
        point: { x: a.point.x, y: a.point.y },
        handleIn: a.handleIn ? { x: a.handleIn.x, y: a.handleIn.y } : { x: 0, y: 0 },
        handleOut: a.handleOut ? { x: a.handleOut.x, y: a.handleOut.y } : { x: 0, y: 0 }
      }))
    };
  }
}