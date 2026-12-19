/**
 * entities/EllipseEntity.js
 * Entidad de dominio paramétrica para elipses CAD.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';
import { integrateEllipticArcLength } from '../services/engines/osnap/OsnapPrimitiveSolvers.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const CARDINAL_GRIP_SPECS = [
  { id: 'e', axis: 'x', sign: 1, offsetDeg: 0 },
  { id: 's', axis: 'y', sign: 1, offsetDeg: 90 },
  { id: 'w', axis: 'x', sign: -1, offsetDeg: 180 },
  { id: 'n', axis: 'y', sign: -1, offsetDeg: 270 }
];

export class EllipseEntity extends BaseEntity {
  static MIN_RADIUS = 0.001;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'ellipse' });

    const data = this.paperItem.data;
    data.isEllipseEntity = true;

    const initialCenter = options.centerPt || data.centerPt || this.paperItem.position;
    if (initialCenter) {
      data.centerPt = initialCenter.clone();
    }

    const derivedRx = Number.isFinite(options.radiusX)
      ? options.radiusX
      : (Number.isFinite(data.radiusX) ? data.radiusX : (this.paperItem.bounds.width / 2));

    const derivedRy = Number.isFinite(options.radiusY)
      ? options.radiusY
      : (Number.isFinite(data.radiusY) ? data.radiusY : (this.paperItem.bounds.height / 2));

    data.radiusX = Math.max(EllipseEntity.MIN_RADIUS, derivedRx);
    data.radiusY = Math.max(EllipseEntity.MIN_RADIUS, derivedRy);
    data.rotationAngle = Number.isFinite(options.rotationAngle)
      ? (((options.rotationAngle % 360) + 360) % 360)
      : (Number.isFinite(data.rotationAngle) ? data.rotationAngle : 0);

    this._initialEllipseState = null;
    this._isGripSolutionValid = true;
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
    return this.name || 'Elipse';
  }

  _rebuildGeometry() {
    const p = this.paper || this.paperItem?._project?._scope;
    if (!p || !this.paperItem) return;

    const c = this.center;
    const rx = this.radiusX;
    const ry = this.radiusY;
    const rot = this.rotationAngle;
    if (!c || !Number.isFinite(rx) || !Number.isFinite(ry)) return;

    const temp = new p.Path.Ellipse({
      center: c,
      radius: [rx, ry],
      insert: false
    });
    if (Math.abs(rot) > 1e-9) {
      temp.rotate(rot, c);
    }

    this.paperItem.removeSegments();
    this.paperItem.addSegments(temp.segments);
    this.paperItem.closed = true;
    temp.remove();
  }

  getTransformState() {
    const base = super.getTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this.center ? this.center.clone() : null,
      radiusX: this.radiusX,
      radiusY: this.radiusY,
      rotationAngle: this.rotationAngle
    };
  }

  getInitialTransformState() {
    const base = super.getInitialTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this._initialEllipseState?.center ? this._initialEllipseState.center.clone() : null,
      radiusX: this._initialEllipseState?.radiusX ?? this.radiusX,
      radiusY: this._initialEllipseState?.radiusY ?? this.radiusY,
      rotationAngle: this._initialEllipseState?.rotationAngle ?? this.rotationAngle
    };
  }

  applyTransformState(state) {
    if (!this.paperItem || !state) return;
    if (state.center && Number.isFinite(state.radiusX) && Number.isFinite(state.radiusY)) {
      this.paperItem.data.centerPt = state.center.clone();
      this.paperItem.data.radiusX = Math.max(EllipseEntity.MIN_RADIUS, state.radiusX);
      this.paperItem.data.radiusY = Math.max(EllipseEntity.MIN_RADIUS, state.radiusY);
      if (Number.isFinite(state.rotationAngle)) {
        this.paperItem.data.rotationAngle = ((state.rotationAngle % 360) + 360) % 360;
      }
      this._rebuildGeometry();
      return;
    }
    super.applyTransformState(state);
    if (this.paperItem.position) {
      this.paperItem.data.centerPt = this.paperItem.position.clone();
    }
  }

  static create(centerPt, radiusX, radiusY, rotationAngle = 0, options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('EllipseEntity.create requiere options.paper.');
    }
    if (
      !centerPt ||
      !Number.isFinite(radiusX) || radiusX < EllipseEntity.MIN_RADIUS ||
      !Number.isFinite(radiusY) || radiusY < EllipseEntity.MIN_RADIUS
    ) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;
    const normAngle = Number.isFinite(rotationAngle) ? (((rotationAngle % 360) + 360) % 360) : 0;

    const ellipsePath = new p.Path.Ellipse({
      center: centerPt,
      radius: [radiusX, radiusY],
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    if (Math.abs(normAngle) > 1e-9) {
      ellipsePath.rotate(normAngle, centerPt);
    }

    ellipsePath.data = {
      isEllipseEntity: true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      centerPt: centerPt.clone(),
      radiusX,
      radiusY,
      rotationAngle: normAngle,
      origStrokeWidth: initialWidth,
      origStrokeColor: defaultColor,
      origFillColor: null
    };

    return new EllipseEntity(ellipsePath, {
      ...options,
      centerPt,
      radiusX,
      radiusY,
      rotationAngle: normAngle
    });
  }

  get center() {
    return this.data?.centerPt || this.paperItem?.position || null;
  }

  set center(pt) {
    if (!this.paperItem || !pt) return;
    this.paperItem.data.centerPt = pt.clone();
    this._rebuildGeometry();
  }

  get radiusX() {
    return this.data?.radiusX ?? 0;
  }

  set radiusX(val) {
    if (!this.paperItem) return;
    if (!Number.isFinite(val) || val < EllipseEntity.MIN_RADIUS) {
      throw new RangeError(`EllipseEntity.radiusX debe ser >= ${EllipseEntity.MIN_RADIUS}. Recibido: ${val}`);
    }
    this.paperItem.data.radiusX = val;
    this._rebuildGeometry();
  }

  get radiusY() {
    return this.data?.radiusY ?? 0;
  }

  set radiusY(val) {
    if (!this.paperItem) return;
    if (!Number.isFinite(val) || val < EllipseEntity.MIN_RADIUS) {
      throw new RangeError(`EllipseEntity.radiusY debe ser >= ${EllipseEntity.MIN_RADIUS}. Recibido: ${val}`);
    }
    this.paperItem.data.radiusY = val;
    this._rebuildGeometry();
  }

  get rotationAngle() {
    return Number.isFinite(this.data?.rotationAngle) ? this.data.rotationAngle : 0;
  }

  set rotationAngle(val) {
    if (!this.paperItem || !Number.isFinite(val)) return;
    const norm = ((val % 360) + 360) % 360;
    this.paperItem.data.rotationAngle = norm;
    this._rebuildGeometry();
  }

  get area() {
    return Math.PI * this.radiusX * this.radiusY;
  }

  get perimeter() {
    return integrateEllipticArcLength(this.radiusX, this.radiusY, 0, Math.PI * 2);
  }

  get focalDistance() {
    const a = this.radiusX;
    const b = this.radiusY;
    return Math.sqrt(Math.abs(a * a - b * b));
  }

  get eccentricity() {
    const major = Math.max(this.radiusX, this.radiusY);
    return major > 0 ? this.focalDistance / major : 0;
  }

  get foci() {
    const c = this.center;
    if (!c) return [];
    const PointCtor = this.paper?.Point || c.constructor;
    const f = this.focalDistance;
    const majorAngleRad = (this.radiusX >= this.radiusY ? this.rotationAngle : this.rotationAngle + 90) * DEG_TO_RAD;
    const dx = f * Math.cos(majorAngleRad);
    const dy = f * Math.sin(majorAngleRad);
    return [
      new PointCtor(c.x - dx, c.y - dy),
      new PointCtor(c.x + dx, c.y + dy)
    ];
  }

  moveBy(delta) {
    if (!this.paperItem || !delta || !this.center) return;
    this.center = this.center.add(delta);
  }

  rotate(angle, center = null) {
    if (!this.paperItem || typeof angle !== 'number' || !this.center) return;
    const pivot = center || this.center;
    this.paperItem.data.centerPt = this.center.rotate(angle, pivot);
    this.paperItem.data.rotationAngle = (((this.rotationAngle + angle) % 360) + 360) % 360;
    this._rebuildGeometry();
  }

  static _resolveCursorForAngle(angleDeg) {
    const norm = ((angleDeg % 180) + 180) % 180;
    if (norm < 22.5 || norm >= 157.5) return 'ew-resize';
    if (norm < 67.5) return 'nwse-resize';
    if (norm < 112.5) return 'ns-resize';
    return 'nesw-resize';
  }

  _getCollapseLineInterval(majorSemi, _isXMajor) {
    return { minProj: -majorSemi, maxProj: majorSemi };
  }

  getGrips() {
    if (this._pendingConvertToLine?.fromPt && this._pendingConvertToLine?.toPt) {
      const { fromPt, toPt } = this._pendingConvertToLine;
      return {
        grips: [
          { id: 'start', point: fromPt.clone(), cursor: 'pointer' },
          { id: 'end', point: toPt.clone(), cursor: 'pointer' }
        ],
        outlineSegments: []
      };
    }

    const c = this.center;
    const rx = this.radiusX;
    const ry = this.radiusY;
    if (!c || !Number.isFinite(rx) || !Number.isFinite(ry)) return { grips: [], outlineSegments: [] };

    const PointCtor = this.paper?.Point || c.constructor;
    const rot = this.rotationAngle;
    const cardinalGrips = CARDINAL_GRIP_SPECS.map(({ id, axis, sign, offsetDeg }) => {
      const rad = (rot + offsetDeg) * DEG_TO_RAD;
      const dist = axis === 'x' ? rx : ry;
      return {
        id,
        point: new PointCtor(c.x + dist * Math.cos(rad), c.y + dist * Math.sin(rad)),
        cursor: EllipseEntity._resolveCursorForAngle(rot + offsetDeg)
      };
    });

    const [f1, f2] = this.foci;
    const focalGrips = (f1 && f2)
      ? [
          { id: 'f1', point: f1.clone(), cursor: 'move', style: 'bezierHandle', isPivotCandidate: false },
          { id: 'f2', point: f2.clone(), cursor: 'move', style: 'bezierHandle', isPivotCandidate: false }
        ]
      : [];

    return {
      grips: [
        { id: 'center', point: c.clone(), cursor: 'move' },
        ...focalGrips,
        ...cardinalGrips
      ],
      outlineSegments: []
    };
  }

  getFixedSnapPoints(gripId, options = {}) {
    if (!this._initialEllipseState || !gripId || gripId === 'center') return [];

    const anchorCenter = this._initialEllipseState.center || this.center;
    const initRx = this._initialEllipseState.radiusX;
    const initRy = this._initialEllipseState.radiusY;
    const initRot = this._initialEllipseState.rotationAngle;
    if (!anchorCenter || !Number.isFinite(initRx) || !Number.isFinite(initRy)) return [];

    const PointCtor = this.paper?.Point || anchorCenter.constructor;
    const entityItem = this.paperItem;

    if (gripId === 'f1' || gripId === 'f2') {
      if (!options.isCtrlPressed) {
        return [{ point: anchorCenter.clone(), type: 'center', entity: entityItem, priority: 0 }];
      }
      const isXMajor = initRx >= initRy;
      const majorSemi = isXMajor ? initRx : initRy;
      const minorSemi = isXMajor ? initRy : initRx;
      const initFocalDist = Math.sqrt(Math.max(0, majorSemi * majorSemi - minorSemi * minorSemi));
      if (initFocalDist <= 1e-6) {
        return [{ point: anchorCenter.clone(), type: 'center', entity: entityItem, priority: 0 }];
      }
      const majorRad = (isXMajor ? initRot : initRot + 90) * DEG_TO_RAD;
      const majorDir = new PointCtor(Math.cos(majorRad), Math.sin(majorRad));
      const oppFocus = gripId === 'f1'
        ? anchorCenter.add(majorDir.multiply(initFocalDist))
        : anchorCenter.subtract(majorDir.multiply(initFocalDist));
      return [{ point: oppFocus, type: 'node', entity: entityItem, priority: 0 }];
    }

    const spec = CARDINAL_GRIP_SPECS.find((s) => s.id === gripId);
    if (!spec) return [];

    const axisRad = (initRot + spec.offsetDeg) * DEG_TO_RAD;
    const axisDir = new PointCtor(Math.cos(axisRad), Math.sin(axisRad));
    const initSemi = spec.axis === 'x' ? initRx : initRy;

    if (options.isCtrlPressed) {
      const oppositePt = anchorCenter.subtract(axisDir.multiply(initSemi));
      return [{ point: oppositePt, type: 'quadrant', entity: entityItem, priority: 0 }];
    }

    const perpDir = new PointCtor(-axisDir.y, axisDir.x);
    const perpSemi = spec.axis === 'x' ? initRy : initRx;
    const adj1 = anchorCenter.add(perpDir.multiply(perpSemi));
    const adj2 = anchorCenter.subtract(perpDir.multiply(perpSemi));

    return [
      { point: anchorCenter.clone(), type: 'center', entity: entityItem, priority: 0 },
      { point: adj1, type: 'quadrant', entity: entityItem, priority: 0 },
      { point: adj2, type: 'quadrant', entity: entityItem, priority: 0 }
    ];
  }

  getMixedDragFeedback(gripId, currentPt, options = {}) {
    if (!this._initialEllipseState || !gripId || gripId === 'center' || !currentPt) return null;

    const anchorCenter = this._initialEllipseState.center || this.center;
    const initRx = this._initialEllipseState.radiusX;
    const initRy = this._initialEllipseState.radiusY;
    const initRot = this._initialEllipseState.rotationAngle;
    if (!anchorCenter || !Number.isFinite(initRx) || !Number.isFinite(initRy)) return null;

    const isValid = this._isGripSolutionValid !== false;
    const PointCtor = this.paper?.Point || anchorCenter.constructor;

    if (gripId === 'f1' || gripId === 'f2') {
      let fromPt = anchorCenter.clone();
      if (options.isCtrlPressed) {
        const isXMajor = initRx >= initRy;
        const majorSemi = isXMajor ? initRx : initRy;
        const minorSemi = isXMajor ? initRy : initRx;
        const initFocalDist = Math.sqrt(Math.max(0, majorSemi * majorSemi - minorSemi * minorSemi));
        const majorRad = (isXMajor ? initRot : initRot + 90) * DEG_TO_RAD;
        const majorDir = new PointCtor(Math.cos(majorRad), Math.sin(majorRad));
        fromPt = gripId === 'f1'
          ? anchorCenter.add(majorDir.multiply(initFocalDist))
          : anchorCenter.subtract(majorDir.multiply(initFocalDist));
      }
      const isXMajor = initRx >= initRy;
      const majorSemi = isXMajor ? initRx : initRy;
      const minorSemi = isXMajor ? initRy : initRx;
      const initFocalDist = Math.sqrt(Math.max(0, majorSemi * majorSemi - minorSemi * minorSemi));
      const majorRad = (isXMajor ? initRot : initRot + 90) * DEG_TO_RAD;
      const majorDir = new PointCtor(Math.cos(majorRad), Math.sin(majorRad));
      const initialGripPt = gripId === 'f1'
        ? anchorCenter.subtract(majorDir.multiply(initFocalDist))
        : anchorCenter.add(majorDir.multiply(initFocalDist));
      return { fromPt, initialGripPt, toPt: currentPt.clone(), isValid, markerStyle: 'bezierHandle' };
    }

    const spec = CARDINAL_GRIP_SPECS.find((s) => s.id === gripId);
    if (!spec) return null;

    const axisRad = (initRot + spec.offsetDeg) * DEG_TO_RAD;
    const axisDir = new PointCtor(Math.cos(axisRad), Math.sin(axisRad));
    const initSemi = spec.axis === 'x' ? initRx : initRy;
    const initialGripPt = anchorCenter.add(axisDir.multiply(initSemi));

    return { fromPt: anchorCenter.clone(), initialGripPt, toPt: currentPt.clone(), isValid, markerStyle: 'square' };
  }

  startTransform() {
    super.startTransform();
    this._initialEllipseState = {
      center: this.center ? this.center.clone() : null,
      radiusX: this.radiusX,
      radiusY: this.radiusY,
      rotationAngle: this.rotationAngle
    };
    this._isGripSolutionValid = true;
    this._pendingConvertToCircle = false;
    this._pendingConvertToLine = null;
  }

  onGripDrag(gripId, currentPt, _startPt, options = {}) {
    if (!this.paperItem || !currentPt || !this._initialEllipseState) return;

    if (gripId === 'center') {
      this.center = currentPt;
      this._isGripSolutionValid = true;
      this._pendingConvertToCircle = false;
      this._pendingConvertToLine = null;
      return;
    }

    if (gripId === 'f1' || gripId === 'f2') {
      const anchorCenter = this._initialEllipseState.center || this.center;
      const initRx = this._initialEllipseState.radiusX;
      const initRy = this._initialEllipseState.radiusY;
      const initRot = this._initialEllipseState.rotationAngle;
      const PointCtor = this.paper?.Point || currentPt.constructor;

      const isXMajor = initRx >= initRy;
      const majorSemi = isXMajor ? initRx : initRy;
      const initFocalDist = Math.sqrt(Math.max(0, majorSemi * majorSemi - Math.min(initRx, initRy) ** 2));
      const initMajorRad = (isXMajor ? initRot : initRot + 90) * DEG_TO_RAD;
      const initMajorDir = new PointCtor(Math.cos(initMajorRad), Math.sin(initMajorRad));
      const initF1 = anchorCenter.subtract(initMajorDir.multiply(initFocalDist));
      const initF2 = anchorCenter.add(initMajorDir.multiply(initFocalDist));

      let nextCenter;
      let focalVec;
      let nextFocalDist;

      if (options.isCtrlPressed) {
        const oppFocus = gripId === 'f1' ? initF2 : initF1;
        const effectivePt = options.isShiftPressed
          ? oppFocus.add(initMajorDir.multiply(currentPt.subtract(oppFocus).dot(initMajorDir)))
          : currentPt;
        nextCenter = oppFocus.add(effectivePt).multiply(0.5);
        focalVec = gripId === 'f1'
          ? oppFocus.subtract(effectivePt)
          : effectivePt.subtract(oppFocus);
        nextFocalDist = focalVec.length * 0.5;
      } else {
        const effectivePt = options.isShiftPressed
          ? anchorCenter.add(initMajorDir.multiply(currentPt.subtract(anchorCenter).dot(initMajorDir)))
          : currentPt;
        nextCenter = anchorCenter.clone();
        focalVec = gripId === 'f1'
          ? anchorCenter.subtract(effectivePt)
          : effectivePt.subtract(anchorCenter);
        nextFocalDist = focalVec.length;
      }

      if (Math.abs(nextFocalDist - majorSemi) <= 1e-4) {
        const majorDir = nextFocalDist > 1e-6
          ? focalVec.normalize()
          : initMajorDir;
        const { minProj, maxProj } = this._getCollapseLineInterval(majorSemi, isXMajor);
        const fromPt = nextCenter.add(majorDir.multiply(minProj));
        const toPt = nextCenter.add(majorDir.multiply(maxProj));
        this._isGripSolutionValid = true;
        this._pendingConvertToCircle = false;
        this._pendingConvertToLine = { fromPt, toPt };
        this.paperItem.data.centerPt = nextCenter;
        this.paperItem.closed = false;
        this.paperItem.removeSegments();
        this.paperItem.addSegments([fromPt, toPt]);
        return;
      }

      if (nextFocalDist > majorSemi - 1e-6) {
        this._isGripSolutionValid = false;
        this._pendingConvertToCircle = false;
        this._pendingConvertToLine = null;
        this.paperItem.data.centerPt = anchorCenter.clone();
        this.paperItem.data.radiusX = initRx;
        this.paperItem.data.radiusY = initRy;
        this.paperItem.data.rotationAngle = initRot;
        this._rebuildGeometry();
        return;
      }

      this._pendingConvertToLine = null;
      const exactCircleSnap = nextFocalDist <= 1e-9;
      this._pendingConvertToCircle = exactCircleSnap;
      const nextMinorSemi = exactCircleSnap
        ? majorSemi
        : Math.max(
            EllipseEntity.MIN_RADIUS,
            Math.sqrt(Math.max(0, majorSemi * majorSemi - nextFocalDist * nextFocalDist))
          );
      const majorAngleDeg = nextFocalDist > 1e-6
        ? Math.atan2(focalVec.y, focalVec.x) * RAD_TO_DEG
        : (isXMajor ? initRot : initRot + 90);
      const nextRot = (((isXMajor ? majorAngleDeg : majorAngleDeg - 90) % 360) + 360) % 360;

      this._isGripSolutionValid = true;
      this.paperItem.data.centerPt = nextCenter;
      this.paperItem.data.radiusX = isXMajor ? majorSemi : nextMinorSemi;
      this.paperItem.data.radiusY = isXMajor ? nextMinorSemi : majorSemi;
      this.paperItem.data.rotationAngle = nextRot;
      this._rebuildGeometry();
      return;
    }

    const spec = CARDINAL_GRIP_SPECS.find((s) => s.id === gripId);
    if (!spec) return;

    const anchorCenter = this._initialEllipseState.center || this.center;
    const initRx = this._initialEllipseState.radiusX;
    const initRy = this._initialEllipseState.radiusY;
    const initRot = this._initialEllipseState.rotationAngle;
    const PointCtor = this.paper?.Point || currentPt.constructor;

    const axisRad = (initRot + spec.offsetDeg) * DEG_TO_RAD;
    const axisDir = new PointCtor(Math.cos(axisRad), Math.sin(axisRad));
    const initSemi = spec.axis === 'x' ? initRx : initRy;

    if (options.isCtrlPressed) {
      const oppositeAnchor = anchorCenter.subtract(axisDir.multiply(initSemi));
      const dragVec = currentPt.subtract(oppositeAnchor);
      this._pendingConvertToLine = null;
      this._isGripSolutionValid = true;

      if (options.isShiftPressed) {
        const projectedFull = Math.abs(dragVec.dot(axisDir));
        const nextSemi = Math.max(EllipseEntity.MIN_RADIUS, projectedFull * 0.5);
        const signDir = dragVec.dot(axisDir) >= 0 ? 1 : -1;
        this.paperItem.data.centerPt = oppositeAnchor.add(axisDir.multiply(nextSemi * signDir));
        this.paperItem.data.rotationAngle = initRot;
        if (spec.axis === 'x') {
          this.paperItem.data.radiusX = nextSemi;
        } else {
          this.paperItem.data.radiusY = nextSemi;
        }
        this._rebuildGeometry();
        return;
      }

      const dist = dragVec.length;
      const nextSemi = Math.max(EllipseEntity.MIN_RADIUS, dist * 0.5);
      const nextCenter = oppositeAnchor.add(currentPt).multiply(0.5);
      const nextAngleDeg = dist > 1e-6 ? Math.atan2(dragVec.y, dragVec.x) * RAD_TO_DEG : (initRot + spec.offsetDeg);
      this.paperItem.data.centerPt = nextCenter;
      this.paperItem.data.rotationAngle = (((nextAngleDeg - spec.offsetDeg) % 360) + 360) % 360;
      if (spec.axis === 'x') {
        this.paperItem.data.radiusX = nextSemi;
      } else {
        this.paperItem.data.radiusY = nextSemi;
      }
      this._rebuildGeometry();
      return;
    }

    const radialVec = currentPt.subtract(anchorCenter);
    const rawMeasure = options.isShiftPressed ? Math.abs(radialVec.dot(axisDir)) : radialVec.length;

    if (rawMeasure <= 1e-4) {
      const perpDir = new PointCtor(-axisDir.y, axisDir.x);
      const otherSemi = spec.axis === 'x' ? initRy : initRx;
      const isOtherAxisX = spec.axis !== 'x';
      const { minProj, maxProj } = this._getCollapseLineInterval(otherSemi, isOtherAxisX);
      const fromPt = anchorCenter.add(perpDir.multiply(minProj));
      const toPt = anchorCenter.add(perpDir.multiply(maxProj));
      this._isGripSolutionValid = true;
      this._pendingConvertToCircle = false;
      this._pendingConvertToLine = { fromPt, toPt };
      this.paperItem.data.centerPt = anchorCenter.clone();
      this.paperItem.closed = false;
      this.paperItem.removeSegments();
      this.paperItem.addSegments([fromPt, toPt]);
      return;
    }

    this._pendingConvertToLine = null;
    this.paperItem.data.centerPt = anchorCenter.clone();
    this._isGripSolutionValid = true;
    if (options.isShiftPressed) {
      const projAlong = Math.max(EllipseEntity.MIN_RADIUS, rawMeasure);
      this.paperItem.data.rotationAngle = initRot;
      if (spec.axis === 'x') {
        this.paperItem.data.radiusX = projAlong;
      } else {
        this.paperItem.data.radiusY = projAlong;
      }
    } else {
      const nextSemi = Math.max(EllipseEntity.MIN_RADIUS, rawMeasure);
      const nextAngleDeg = Math.atan2(radialVec.y, radialVec.x) * RAD_TO_DEG;
      this.paperItem.data.rotationAngle = (((nextAngleDeg - spec.offsetDeg) % 360) + 360) % 360;
      if (spec.axis === 'x') {
        this.paperItem.data.radiusX = nextSemi;
      } else {
        this.paperItem.data.radiusY = nextSemi;
      }
    }
    this._rebuildGeometry();
  }

  endTransform() {
    super.endTransform();
    this._initialEllipseState = null;
    this._isGripSolutionValid = true;
    this._pendingConvertToCircle = false;
    this._pendingConvertToLine = null;
  }

  cancelTransform() {
    if (this._initialEllipseState) {
      this.applyTransformState(this._initialEllipseState);
    }
    super.cancelTransform();
    this._initialEllipseState = null;
    this._isGripSolutionValid = true;
    this._pendingConvertToCircle = false;
    this._pendingConvertToLine = null;
  }

  toJSON() {
    const base = super.toJSON();
    const c = this.center;
    return {
      ...base,
      center: c ? { x: c.x, y: c.y } : null,
      radiusX: this.radiusX,
      radiusY: this.radiusY,
      rotationAngle: this.rotationAngle
    };
  }
}
