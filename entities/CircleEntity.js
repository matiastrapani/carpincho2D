/**
 * entities/CircleEntity.js
 * Entidad de dominio paramétrica para circunferencias CAD.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class CircleEntity extends BaseEntity {
  static MIN_RADIUS = 0.001;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'circle' });

    const data = this.paperItem.data;
    data.isCircleEntity = true;

    const initialCenter = options.centerPt || data.centerPt || this.paperItem.position;
    if (initialCenter) {
      data.centerPt = initialCenter.clone();
    }

    const derivedRadius = Number.isFinite(options.radius)
      ? options.radius
      : (Number.isFinite(data.radius) ? data.radius : (this.paperItem.bounds.width / 2));

    data.radius = Math.max(CircleEntity.MIN_RADIUS, derivedRadius);
    this._initialCircleState = null;
  }

  get position() {
    return this.center;
  }

  set position(pt) {
    this.center = pt;
  }

  isEditable() {
    return false;
  }

  getTransformState() {
    const base = super.getTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this.center ? this.center.clone() : null,
      radius: this.radius
    };
  }

  applyTransformState(state) {
    if (!this.paperItem || !state) return;
    if (state.center && Number.isFinite(state.radius)) {
      this.center = state.center;
      this.radius = state.radius;
      return;
    }
    super.applyTransformState(state);
    if (this.paperItem.position) {
      this.paperItem.data.centerPt = this.paperItem.position.clone();
    }
    if (this.paperItem.bounds) {
      this.paperItem.data.radius = Math.max(CircleEntity.MIN_RADIUS, this.paperItem.bounds.width / 2);
    }
  }

  static create(centerPt, radius, options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('CircleEntity.create requiere options.paper.');
    }
    if (!centerPt || !Number.isFinite(radius) || radius < CircleEntity.MIN_RADIUS) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const circlePath = new p.Path.Circle({
      center: centerPt,
      radius,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    circlePath.data = {
      isCircleEntity: true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      centerPt: centerPt.clone(),
      radius,
      origStrokeWidth: initialWidth,
      origStrokeColor: defaultColor,
      origFillColor: null
    };

    return new CircleEntity(circlePath, {
      ...options,
      centerPt,
      radius
    });
  }

  get center() {
    return this.data?.centerPt || this.paperItem?.position || null;
  }

  set center(pt) {
    if (!this.paperItem || !pt) return;
    const cloned = pt.clone();
    this.paperItem.position = cloned;
    this.paperItem.data.centerPt = cloned.clone();
  }

  get radius() {
    if (!this.paperItem) return 0;
    return this.data?.radius ?? (this.paperItem.bounds.width / 2);
  }

  set radius(val) {
    if (!this.paperItem) return;
    if (!Number.isFinite(val) || val < CircleEntity.MIN_RADIUS) {
      throw new RangeError(`CircleEntity.radius debe ser >= ${CircleEntity.MIN_RADIUS}. Recibido: ${val}`);
    }

    const currentRadius = this.radius;
    const centerPt = this.center;
    if (currentRadius > 0 && centerPt) {
      this.paperItem.scale(val / currentRadius, centerPt);
    }
    this.paperItem.data.radius = val;
  }

  get diameter() {
    return this.radius * 2;
  }

  set diameter(val) {
    this.radius = val / 2;
  }

  get area() {
    const r = this.radius;
    return Math.PI * r * r;
  }

  get circumference() {
    return 2 * Math.PI * this.radius;
  }

  getQuadrants() {
    const c = this.center;
    const r = this.radius;
    if (!c) return null;

    const PointCtor = this.paper?.Point || c.constructor;
    return {
      n: new PointCtor(c.x, c.y - r),
      s: new PointCtor(c.x, c.y + r),
      e: new PointCtor(c.x + r, c.y),
      w: new PointCtor(c.x - r, c.y)
    };
  }

  moveBy(delta) {
    if (!this.paperItem || !delta || !this.center) return;
    this.center = this.center.add(delta);
  }

  rotate(angle, center = null) {
    if (!this.paperItem || typeof angle !== 'number' || !this.center) return;
    const pivot = center || this.center;
    this.center = this.center.rotate(angle, pivot);
  }

  getGrips() {
    const c = this.center;
    const quads = this.getQuadrants();
    if (!c || !quads) return { grips: [], outlineSegments: [] };

    return {
      grips: [
        { id: 'center', point: c.clone(), cursor: 'move' },
        { id: 'n', point: quads.n, cursor: 'ns-resize' },
        { id: 's', point: quads.s, cursor: 'ns-resize' },
        { id: 'e', point: quads.e, cursor: 'ew-resize' },
        { id: 'w', point: quads.w, cursor: 'ew-resize' }
      ],
      outlineSegments: []
    };
  }

  startTransform() {
    super.startTransform();
    this._initialCircleState = {
      center: this.center ? this.center.clone() : null,
      radius: this.radius
    };
  }

  onGripDrag(gripId, currentPt, _startPt, _options = {}) {
    if (!this.paperItem || !currentPt || !this._initialCircleState) return;

    if (gripId === 'center') {
      this.center = currentPt;
      return;
    }

    if (['n', 's', 'e', 'w'].includes(gripId)) {
      const anchorCenter = this._initialCircleState.center || this.center;
      const nextRadius = Math.max(CircleEntity.MIN_RADIUS, currentPt.getDistance(anchorCenter));
      this.radius = nextRadius;
    }
  }

  endTransform() {
    super.endTransform();
    this._initialCircleState = null;
  }

  cancelTransform() {
    if (this._initialCircleState) {
      if (this._initialCircleState.center) {
        this.center = this._initialCircleState.center;
      }
      if (Number.isFinite(this._initialCircleState.radius)) {
        this.radius = this._initialCircleState.radius;
      }
    }
    super.cancelTransform();
    this._initialCircleState = null;
  }

  toJSON() {
    const base = super.toJSON();
    const c = this.center;
    return {
      ...base,
      center: c ? { x: c.x, y: c.y } : null,
      radius: this.radius
    };
  }
}