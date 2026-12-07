/**
 * entities/RectangleEntity.js
 * Entidad de dominio para rectángulos CAD compuesta sobre paper.Path.Rectangle.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class RectangleEntity extends BaseEntity {
  static MIN_SIZE = 0.001;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'rectangle' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < 4) {
      throw new Error('RectangleEntity requiere un paper.Path con al menos 4 segmentos.');
    }

    this.paperItem.closed = true;
    this._initialRectState = null;
    this.hasCreatedInSession = false;
    this._editSession = null;
  }

  static create(fromPt, toPt, options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('RectangleEntity.create requiere options.paper.');
    }
    if (!fromPt || !toPt) {
      return null;
    }

    const width = Math.abs(toPt.x - fromPt.x);
    const height = Math.abs(toPt.y - fromPt.y);
    if (width < RectangleEntity.MIN_SIZE || height < RectangleEntity.MIN_SIZE) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const rectPath = new p.Path.Rectangle({
      from: fromPt,
      to: toPt,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    rectPath.data = {
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth,
      width,
      height
    };

    return new RectangleEntity(rectPath, options);
  }

  get width() {
    return this.paperItem?.bounds ? this.paperItem.bounds.width : 0;
  }

  get height() {
    return this.paperItem?.bounds ? this.paperItem.bounds.height : 0;
  }

  get area() {
    return this.width * this.height;
  }

  get perimeter() {
    return 2 * (this.width + this.height);
  }

  _getSnapshot() {
    const segs = this.paperItem?.segments || [];
    return {
      points: segs.slice(0, 4).map((s) => ({ x: s.point.x, y: s.point.y })),
      closed: true
    };
  }

  _setCorners(x1, y1, x2, y2) {
    const segs = this.paperItem?.segments;
    if (!Array.isArray(segs) || segs.length < 4) return;

    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);

    const corners = [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom }
    ];

    for (let i = 0; i < 4; i++) {
      segs[i].point.set(corners[i].x, corners[i].y);
      segs[i].handleIn = null;
      segs[i].handleOut = null;
    }
    this.paperItem.closed = true;
  }

  beginRectEdit(mode, target, startPt) {
    const b = this.paperItem?.bounds;
    if (!b || !startPt) return false;

    this._editSession = {
      mode, // 'edge' | 'vertex'
      target,
      startPt: startPt.clone(),
      startRect: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
      initialState: this._getSnapshot()
    };
    return true;
  }

  updateRectEdit(pt) {
    if (!this._editSession || !pt) return false;

    const { mode, target, startPt, startRect } = this._editSession;
    const min = RectangleEntity.MIN_SIZE;
    let { left, top, right, bottom } = startRect;

    if (mode === 'edge' && target?.curve) {
      const s1 = target.curve.segment1?.point;
      const s2 = target.curve.segment2?.point;
      if (!s1 || !s2) return false;

      const isHorizontal = Math.abs(s1.y - s2.y) <= Math.abs(s1.x - s2.x);
      const midX = (s1.x + s2.x) * 0.5;
      const midY = (s1.y + s2.y) * 0.5;
      const dx = pt.x - startPt.x;
      const dy = pt.y - startPt.y;

      if (isHorizontal) {
        if (Math.abs(midY - startRect.top) <= Math.abs(midY - startRect.bottom)) {
          top = Math.min(bottom - min, startRect.top + dy);
        } else {
          bottom = Math.max(top + min, startRect.bottom + dy);
        }
      } else {
        if (Math.abs(midX - startRect.left) <= Math.abs(midX - startRect.right)) {
          left = Math.min(right - min, startRect.left + dx);
        } else {
          right = Math.max(left + min, startRect.right + dx);
        }
      }
    } else if (mode === 'vertex' && target?.segment) {
      const segPt = target.segment.point;
      const anchorX = Math.abs(segPt.x - startRect.left) <= Math.abs(segPt.x - startRect.right)
        ? startRect.right
        : startRect.left;
      const anchorY = Math.abs(segPt.y - startRect.top) <= Math.abs(segPt.y - startRect.bottom)
        ? startRect.bottom
        : startRect.top;

      left = Math.min(anchorX, pt.x);
      right = Math.max(anchorX, pt.x);
      if (right - left < min) {
        if (pt.x >= anchorX) right = anchorX + min;
        else left = anchorX - min;
      }

      top = Math.min(anchorY, pt.y);
      bottom = Math.max(anchorY, pt.y);
      if (bottom - top < min) {
        if (pt.y >= anchorY) bottom = anchorY + min;
        else top = anchorY - min;
      }
    } else {
      return false;
    }

    this._setCorners(left, top, right, bottom);
    return true;
  }

  getInitialRectTransformState() {
    return this._editSession?.initialState || null;
  }

  getRectTransformState() {
    return this._getSnapshot();
  }

  applyTransformState(state) {
    if (!state || !Array.isArray(state.points)) return false;
    const segs = this.paperItem?.segments || [];
    const len = Math.min(segs.length, state.points.length);
    for (let i = 0; i < len; i++) {
      segs[i].point.set(state.points[i].x, state.points[i].y);
      segs[i].handleIn = null;
      segs[i].handleOut = null;
    }
    this.paperItem.closed = true;
    return true;
  }

  clearRectEdit() {
    this._editSession = null;
  }

  startTransform() {
    super.startTransform();
    this._initialRectState = this.paperItem?.bounds ? this.paperItem.bounds.clone() : null;
  }

  endTransform() {
    super.endTransform();
    this._initialRectState = null;
  }

  cancelTransform() {
    if (this._initialRectState && this.paperItem?.bounds) {
      this.paperItem.bounds = this._initialRectState.clone();
    }
    super.cancelTransform();
    this._initialRectState = null;
  }

  toJSON() {
    const base = super.toJSON();
    const b = this.paperItem?.bounds;
    return {
      ...base,
      width: b ? b.width : 0,
      height: b ? b.height : 0
    };
  }
}