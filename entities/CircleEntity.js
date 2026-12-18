/**
 * entities/CircleEntity.js
 * Entidad de dominio paramétrica para circunferencias CAD.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

const DEG_TO_RAD = Math.PI / 180;

const CARDINAL_GRIP_SPECS = [
  { id: 'e', offsetDeg: 0 },
  { id: 's', offsetDeg: 90 },
  { id: 'w', offsetDeg: 180 },
  { id: 'n', offsetDeg: 270 }
];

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
    data.rotationAngle = Number.isFinite(options.rotationAngle)
      ? options.rotationAngle
      : (Number.isFinite(data.rotationAngle) ? data.rotationAngle : 0);
    this._initialCircleState = null;
    this._pendingConvertToEllipse = null;
  }

  get position() {
    return this.center;
  }

  set position(pt) {
    this.center = pt;
  }

  isEditable() {
    if (!this.paperItem || !this.paperItem.parent || this.paperItem.visible === false) {
      return false;
    }
    return this.isInteractive;
  }

  hasParametricGrips() {
    return true;
  }

  usesCenterTransform() {
    return true;
  }

  getEditModeSummary() {
    return this.name || 'Círculo';
  }

  getTransformState() {
    const base = super.getTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this.center ? this.center.clone() : null,
      radius: this.radius,
      rotationAngle: this.rotationAngle
    };
  }

  getInitialTransformState() {
    const base = super.getInitialTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this._initialTransformState?.center ? this._initialTransformState.center.clone() : null
    };
  }

  applyTransformState(state) {
    if (!this.paperItem || !state) return;
    if (state.center && Number.isFinite(state.radius)) {
      this.paperItem.data.centerPt = state.center.clone();
      this.paperItem.data.radius = Math.max(CircleEntity.MIN_RADIUS, state.radius);
      if (Number.isFinite(state.rotationAngle)) {
        this.rotationAngle = state.rotationAngle;
      }
      this._rebuildGeometry();
      return;
    }
    super.applyTransformState(state);
    if (this.paperItem.position) {
      this.paperItem.data.centerPt = this.paperItem.position.clone();
    }
    if (this.paperItem.bounds) {
      this.paperItem.data.radius = Math.max(CircleEntity.MIN_RADIUS, this.paperItem.bounds.width / 2);
    }
    this._rebuildGeometry();
  }

  _rebuildGeometry() {
    if (!this.paperItem || !this.paper || !this.center) return;
    const tempCircle = new this.paper.Path.Circle({
      center: this.center,
      radius: this.radius,
      insert: false
    });
    this.paperItem.segments = tempCircle.segments;
    this.paperItem.closed = true;
    this.paperItem.position = this.center.clone();
    tempCircle.remove();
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
    const initialRotationAngle = Number.isFinite(options.rotationAngle)
      ? (((options.rotationAngle % 360) + 360) % 360)
      : 0;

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
      rotationAngle: initialRotationAngle,
      origStrokeWidth: initialWidth,
      origStrokeColor: defaultColor,
      origFillColor: null
    };

    return new CircleEntity(circlePath, {
      ...options,
      centerPt,
      radius,
      rotationAngle: initialRotationAngle
    });
  }

  get center() {
    return this.data?.centerPt || this.paperItem?.position || null;
  }

  set center(pt) {
    if (!this.paperItem || !pt) return;
    const cloned = pt.clone();
    this.paperItem.data.centerPt = cloned.clone();
    this.paperItem.position = cloned;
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

    this.paperItem.data.radius = val;
    this._rebuildGeometry();
  }

  clone(options = {}) {
    if (!this.paperItem) return null;
    const clonedItem = this.paperItem.clone({ insert: false });
    if (clonedItem.data) {
      delete clonedItem.data.entity;
      delete clonedItem.data.controller;
    }
    return new CircleEntity(clonedItem, {
      paper: this.paper,
      layerManager: this.layerManager,
      layerId: this.layerId,
      centerPt: this.center ? this.center.clone() : null,
      radius: this.radius,
      rotationAngle: this.rotationAngle,
      ...options
    });
  }

  get rotationAngle() {
    return Number.isFinite(this.data?.rotationAngle) ? this.data.rotationAngle : 0;
  }

  set rotationAngle(val) {
    if (!this.paperItem || !Number.isFinite(val)) return;
    const norm = ((val % 360) + 360) % 360;
    this.paperItem.data.rotationAngle = norm;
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
    this.rotationAngle = this.rotationAngle + angle;
  }

  static _resolveCursorForAngle(angleDeg) {
    const norm = ((angleDeg % 180) + 180) % 180;
    if (norm < 22.5 || norm >= 157.5) return 'ew-resize';
    if (norm < 67.5) return 'nwse-resize';
    if (norm < 112.5) return 'ns-resize';
    return 'nesw-resize';
  }

  getGrips() {
    if (this._pendingConvertToEllipse) {
      const { center: c, radiusX: rx, radiusY: ry, rotationAngle: rot } = this._pendingConvertToEllipse;
      if (!c || !Number.isFinite(rx) || !Number.isFinite(ry)) return { grips: [], outlineSegments: [] };
      const PointCtor = this.paper?.Point || c.constructor;
      const cardinalGrips = CARDINAL_GRIP_SPECS.map(({ id, offsetDeg }) => {
        const angleDeg = rot + offsetDeg;
        const rad = angleDeg * DEG_TO_RAD;
        const dist = (id === 'e' || id === 'w') ? rx : ry;
        return {
          id,
          point: new PointCtor(c.x + dist * Math.cos(rad), c.y + dist * Math.sin(rad)),
          cursor: CircleEntity._resolveCursorForAngle(angleDeg)
        };
      });
      const f = Math.sqrt(Math.abs(rx * rx - ry * ry));
      const majorAngleRad = (rx >= ry ? rot : rot + 90) * DEG_TO_RAD;
      const dx = f * Math.cos(majorAngleRad);
      const dy = f * Math.sin(majorAngleRad);
      const f1 = new PointCtor(c.x - dx, c.y - dy);
      const f2 = new PointCtor(c.x + dx, c.y + dy);
      return {
        grips: [
          { id: 'center', point: c.clone(), cursor: 'move' },
          { id: 'f1', point: f1, cursor: 'move', style: 'bezierHandle', isPivotCandidate: false },
          { id: 'f2', point: f2, cursor: 'move', style: 'bezierHandle', isPivotCandidate: false },
          ...cardinalGrips
        ],
        outlineSegments: []
      };
    }

    const c = this.center;
    const r = this.radius;
    if (!c || !Number.isFinite(r)) return { grips: [], outlineSegments: [] };

    const PointCtor = this.paper?.Point || c.constructor;
    const rot = this.rotationAngle;
    const cardinalGrips = CARDINAL_GRIP_SPECS.map(({ id, offsetDeg }) => {
      const angleDeg = rot + offsetDeg;
      const rad = angleDeg * DEG_TO_RAD;
      return {
        id,
        point: new PointCtor(c.x + r * Math.cos(rad), c.y + r * Math.sin(rad)),
        cursor: CircleEntity._resolveCursorForAngle(angleDeg)
      };
    });

    return {
      grips: [
        { id: 'center', point: c.clone(), cursor: 'move' },
        ...cardinalGrips
      ],
      outlineSegments: []
    };
  }

  startTransform() {
    super.startTransform();
    this._initialCircleState = {
      center: this.center ? this.center.clone() : null,
      radius: this.radius,
      rotationAngle: this.rotationAngle
    };
    this._pendingConvertToEllipse = null;
  }

  onGripDrag(gripId, currentPt, _startPt, options = {}) {
    if (!this.paperItem || !currentPt || !this._initialCircleState) return;

    if (gripId === 'center') {
      this.center = currentPt;
      return;
    }

    const spec = CARDINAL_GRIP_SPECS.find((s) => s.id === gripId);
    if (!spec) return;

    const anchorCenter = this._initialCircleState.center || this.center;
    const initialRadius = this._initialCircleState.radius || this.radius;
    const initialRot = Number.isFinite(this._initialCircleState.rotationAngle)
      ? this._initialCircleState.rotationAngle
      : this.rotationAngle;

    // 1. Ctrl / Cmd: ancla en el grip opuesto y restringe sobre la recta grip opuesto <-> centro
    if (options.isCtrlPressed) {
      const rad = (initialRot + spec.offsetDeg) * DEG_TO_RAD;
      const PointCtor = this.paper?.Point || currentPt.constructor;
      const axisDir = new PointCtor(Math.cos(rad), Math.sin(rad));
      const oppositeAnchor = anchorCenter.subtract(axisDir.multiply(initialRadius));
      const projectedDiameter = currentPt.subtract(oppositeAnchor).dot(axisDir);

      this.rotationAngle = initialRot;
      if (projectedDiameter >= 0) {
        const nextRadius = Math.max(CircleEntity.MIN_RADIUS, projectedDiameter * 0.5);
        this.radius = nextRadius;
        this.center = oppositeAnchor.add(axisDir.multiply(nextRadius));
      } else {
        const nextRadius = Math.max(CircleEntity.MIN_RADIUS, -projectedDiameter * 0.5);
        this.radius = nextRadius;
        this.center = oppositeAnchor.subtract(axisDir.multiply(nextRadius));
      }
      return;
    }

    const radialVec = currentPt.subtract(anchorCenter);

    // 2. Shift: convierte en elipse respetando los ejes locales del círculo con centro fijo
    if (options.isShiftPressed) {
      const PointCtor = this.paper?.Point || currentPt.constructor;
      const mainRad = (initialRot + spec.offsetDeg) * DEG_TO_RAD;
      const mainDir = new PointCtor(Math.cos(mainRad), Math.sin(mainRad));

      const projMain = Math.max(CircleEntity.MIN_RADIUS, Math.abs(radialVec.dot(mainDir)));
      const isXAxis = spec.id === 'e' || spec.id === 'w';
      const nextRx = isXAxis ? projMain : initialRadius;
      const nextRy = isXAxis ? initialRadius : projMain;

      this.rotationAngle = initialRot;
      if (Math.abs(nextRx - nextRy) > 1e-3 && this.paper && this.paperItem) {
        this.paperItem.data.centerPt = anchorCenter.clone();
        this.paperItem.data.radius = projMain;
        const tempEllipse = new this.paper.Path.Ellipse({
          center: anchorCenter,
          radius: [nextRx, nextRy],
          insert: false
        });
        if (Math.abs(initialRot) > 1e-9) {
          tempEllipse.rotate(initialRot, anchorCenter);
        }
        this.paperItem.removeSegments();
        this.paperItem.addSegments(tempEllipse.segments);
        this.paperItem.closed = true;
        tempEllipse.remove();
        this._pendingConvertToEllipse = {
          center: anchorCenter.clone(),
          radiusX: nextRx,
          radiusY: nextRy,
          rotationAngle: initialRot
        };
      } else {
        this._pendingConvertToEllipse = null;
        this.center = anchorCenter;
        this.radius = initialRadius;
      }
      return;
    }

    // 3. Libre: centro fijo, radio y orientación siguen libremente al cursor
    this._pendingConvertToEllipse = null;
    this.center = anchorCenter;
    this.radius = Math.max(CircleEntity.MIN_RADIUS, radialVec.length);
    if (radialVec.length > 1e-6) {
      const cursorAngleDeg = Math.atan2(radialVec.y, radialVec.x) * (180 / Math.PI);
      this.rotationAngle = cursorAngleDeg - spec.offsetDeg;
    }
  }

  endTransform() {
    super.endTransform();
    this._initialCircleState = null;
    this._pendingConvertToEllipse = null;
  }

  cancelTransform() {
    if (this._initialCircleState) {
      if (this._initialCircleState.center) {
        this.center = this._initialCircleState.center;
      }
      if (Number.isFinite(this._initialCircleState.radius)) {
        this.radius = this._initialCircleState.radius;
      }
      if (Number.isFinite(this._initialCircleState.rotationAngle)) {
        this.rotationAngle = this._initialCircleState.rotationAngle;
      }
    }
    super.cancelTransform();
    this._initialCircleState = null;
    this._pendingConvertToEllipse = null;
  }

  toJSON() {
    const base = super.toJSON();
    const c = this.center;
    return {
      ...base,
      center: c ? { x: c.x, y: c.y } : null,
      radius: this.radius,
      rotationAngle: this.rotationAngle
    };
  }
}