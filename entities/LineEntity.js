/**
 * entities/LineEntity.js
 * Entidad de dominio para segmentos rectos CAD (paper.Path con 2 vértices).
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class LineEntity extends BaseEntity {
  static MIN_LENGTH = 0.001;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'line' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length !== 2) {
      throw new Error('LineEntity requiere un paper.Path con exactamente 2 segmentos.');
    }

    this.paperItem.closed = false;
    this._initialLineState = null;
  }

  static create(fromPt, toPt, options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('LineEntity.create requiere options.paper.');
    }
    if (!fromPt || !toPt || fromPt.getDistance(toPt) < LineEntity.MIN_LENGTH) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const linePath = new p.Path.Line({
      from: fromPt,
      to: toPt,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      insert: false
    });

    linePath.data = {
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    return new LineEntity(linePath, options);
  }

  get start() {
    return this.paperItem?.segments?.[0]?.point?.clone() || null;
  }

  set start(pt) {
    if (!this.paperItem || !pt) return;
    const endPt = this.end;
    if (endPt && pt.getDistance(endPt) < LineEntity.MIN_LENGTH) {
      throw new RangeError(`LineEntity.length debe ser >= ${LineEntity.MIN_LENGTH}.`);
    }
    this.paperItem.segments[0].point = pt.clone();
  }

  get end() {
    return this.paperItem?.segments?.[1]?.point?.clone() || null;
  }

  set end(pt) {
    if (!this.paperItem || !pt) return;
    const startPt = this.start;
    if (startPt && pt.getDistance(startPt) < LineEntity.MIN_LENGTH) {
      throw new RangeError(`LineEntity.length debe ser >= ${LineEntity.MIN_LENGTH}.`);
    }
    this.paperItem.segments[1].point = pt.clone();
  }

  get length() {
    const s = this.start;
    const e = this.end;
    return (s && e) ? s.getDistance(e) : 0;
  }

  get midpoint() {
    const s = this.start;
    const e = this.end;
    return (s && e) ? s.add(e).multiply(0.5) : null;
  }

  get angleRad() {
    const s = this.start;
    const e = this.end;
    if (!s || !e) return 0;
    return Math.atan2(e.y - s.y, e.x - s.x);
  }

  get angle() {
    return (this.angleRad * 180) / Math.PI;
  }

  get direction() {
    const s = this.start;
    const e = this.end;
    if (!s || !e || this.length < LineEntity.MIN_LENGTH) return null;
    return e.subtract(s).normalize();
  }

  getGrips() {
    const s = this.start;
    const m = this.midpoint;
    const e = this.end;
    if (!s || !m || !e) return { grips: [], outlineSegments: [] };

    return {
      grips: [
        { id: 'start', point: s, cursor: 'pointer' },
        { id: 'midpoint', point: m, cursor: 'move' },
        { id: 'end', point: e, cursor: 'pointer' }
      ],
      outlineSegments: []
    };
  }

  startTransform() {
    super.startTransform();
    this._initialLineState = {
      start: this.start,
      end: this.end
    };
  }

  onGripDrag(gripId, currentPt, startPt, _options = {}) {
    if (!this.paperItem || !currentPt || !this._initialLineState) return;

    if (gripId === 'start') {
      if (currentPt.getDistance(this._initialLineState.end) >= LineEntity.MIN_LENGTH) {
        this.paperItem.segments[0].point = currentPt.clone();
      }
      return;
    }

    if (gripId === 'end') {
      if (currentPt.getDistance(this._initialLineState.start) >= LineEntity.MIN_LENGTH) {
        this.paperItem.segments[1].point = currentPt.clone();
      }
      return;
    }

    if (gripId === 'midpoint' && startPt) {
      const delta = currentPt.subtract(startPt);
      this.paperItem.segments[0].point = this._initialLineState.start.add(delta);
      this.paperItem.segments[1].point = this._initialLineState.end.add(delta);
    }
  }

  endTransform() {
    super.endTransform();
    this._initialLineState = null;
  }

  cancelTransform() {
    if (this._initialLineState && this.paperItem?.segments?.length === 2) {
      this.paperItem.segments[0].point = this._initialLineState.start.clone();
      this.paperItem.segments[1].point = this._initialLineState.end.clone();
    }
    super.cancelTransform();
    this._initialLineState = null;
  }

  toJSON() {
    const base = super.toJSON();
    const s = this.start;
    const e = this.end;
    return {
      ...base,
      start: s ? { x: s.x, y: s.y } : null,
      end: e ? { x: e.x, y: e.y } : null
    };
  }
}