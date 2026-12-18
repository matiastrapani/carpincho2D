/**
 * entities/EllipticalArcEntity.js
 * Entidad de dominio paramétrica para arcos de elipse CAD.
 */

import { BaseEntity } from './BaseEntity.js';
import { EllipseEntity } from './EllipseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const FULL_ELLIPSE_EPSILON = 1e-4;
const GAUSS_8_NODES = [
  -0.9602898564975363, -0.7966664774136267, -0.525532409916329, -0.1834346424956498,
  0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363
];
const GAUSS_8_WEIGHTS = [
  0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.362683783378362,
  0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763
];

export class EllipticalArcEntity extends BaseEntity {
  static MIN_RADIUS = 0.001;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'elliptical_arc' });

    const data = this.paperItem.data;
    data.isEllipticalArcEntity = true;

    const initialCenter = options.centerPt || data.centerPt || this.paperItem.position;
    if (initialCenter) data.centerPt = initialCenter.clone();

    const rx = Number.isFinite(options.radiusX) ? options.radiusX : (data.radiusX ?? EllipticalArcEntity.MIN_RADIUS);
    const ry = Number.isFinite(options.radiusY) ? options.radiusY : (data.radiusY ?? EllipticalArcEntity.MIN_RADIUS);
    data.radiusX = Math.max(EllipticalArcEntity.MIN_RADIUS, rx);
    data.radiusY = Math.max(EllipticalArcEntity.MIN_RADIUS, ry);
    data.rotationAngle = EllipticalArcEntity.normalizeAngle(
      Number.isFinite(options.rotationAngle) ? options.rotationAngle : (data.rotationAngle ?? 0)
    );
    data.startAngle = EllipticalArcEntity.normalizeAngle(
      Number.isFinite(options.startAngle) ? options.startAngle : (data.startAngle ?? 0)
    );
    data.endAngle = EllipticalArcEntity.normalizeAngle(
      Number.isFinite(options.endAngle) ? options.endAngle : (data.endAngle ?? 90)
    );
    data.anticlockwise = Boolean(
      options.anticlockwise !== undefined ? options.anticlockwise : data.anticlockwise
    );

    this._initialEllipseState = null;
    this._isGripSolutionValid = true;
    this._pendingCloseToEllipse = false;
    this._wasClosedPreview = false;
    this._closedSnapGripId = null;
  }

  static normalizeAngle(deg) {
    if (!Number.isFinite(deg)) return 0;
    let a = deg % 360;
    if (a <= -180) a += 360;
    if (a > 180) a -= 360;
    return Object.is(a, -0) ? 0 : a;
  }

  static computeSweep(startAngle, endAngle, anticlockwise = false) {
    const diff = anticlockwise ? (startAngle - endAngle) : (endAngle - startAngle);
    return ((diff % 360) + 360) % 360;
  }

  static computeMidAngle(startAngle, endAngle, anticlockwise = false) {
    const sweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
    const rawMid = anticlockwise ? (startAngle - sweep / 2) : (startAngle + sweep / 2);
    return EllipticalArcEntity.normalizeAngle(rawMid);
  }

  static pointOnEllipse(center, radiusX, radiusY, rotationAngle, paramDeg, PointCtor) {
    const theta = paramDeg * DEG_TO_RAD;
    const phi = rotationAngle * DEG_TO_RAD;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    const lx = radiusX * Math.cos(theta);
    const ly = radiusY * Math.sin(theta);
    return new PointCtor(
      center.x + lx * cosP - ly * sinP,
      center.y + lx * sinP + ly * cosP
    );
  }

  static computeParametricAngle(center, radiusX, radiusY, rotationAngle, pt) {
    const phi = -rotationAngle * DEG_TO_RAD;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    const dx = pt.x - center.x;
    const dy = pt.y - center.y;
    const lx = dx * cosP - dy * sinP;
    const ly = dx * sinP + dy * cosP;
    return EllipticalArcEntity.normalizeAngle(Math.atan2(ly / radiusY, lx / radiusX) * RAD_TO_DEG);
  }

  static parametricAngleOfPoint(center, radiusX, radiusY, rotationAngle, pt) {
    return EllipticalArcEntity.computeParametricAngle(center, radiusX, radiusY, rotationAngle, pt);
  }

  static buildEllipticalArcSegments(paperInst, center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise = false) {
    const sweep = EllipticalArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
    if (sweep < FULL_ELLIPSE_EPSILON) return [];
    const steps = Math.max(1, Math.ceil(sweep / 90));
    const stepDeg = (anticlockwise ? -sweep : sweep) / steps;
    const stepRad = stepDeg * DEG_TO_RAD;
    const kappa = (4 / 3) * Math.tan(stepRad / 4);
    const phi = rotationAngle * DEG_TO_RAD;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);

    const toWorld = (lx, ly) => new paperInst.Point(
      center.x + lx * cosP - ly * sinP,
      center.y + lx * sinP + ly * cosP
    );
    const toVec = (lx, ly) => new paperInst.Point(
      lx * cosP - ly * sinP,
      lx * sinP + ly * cosP
    );

    const segments = [];
    for (let i = 0; i <= steps; i++) {
      const deg = startAngle + stepDeg * i;
      const th = deg * DEG_TO_RAD;
      const cosT = Math.cos(th);
      const sinT = Math.sin(th);
      const pt = toWorld(radiusX * cosT, radiusY * sinT);
      const dVec = toVec(-radiusX * sinT * kappa, radiusY * cosT * kappa);
      const handleIn = i === 0 ? new paperInst.Point(0, 0) : dVec.negate();
      const handleOut = i === steps ? new paperInst.Point(0, 0) : dVec;
      segments.push(new paperInst.Segment(pt, handleIn, handleOut));
    }
    return segments;
  }

  static create(centerPt, radiusX, radiusY, rotationAngle, startAngle, endAngle, options = {}) {
    const p = options.paper;
    if (!p) throw new Error('EllipticalArcEntity.create requiere options.paper.');
    if (!centerPt || !Number.isFinite(radiusX) || !Number.isFinite(radiusY)) return null;
    if (radiusX < EllipticalArcEntity.MIN_RADIUS || radiusY < EllipticalArcEntity.MIN_RADIUS) return null;
    if (!Number.isFinite(startAngle) || !Number.isFinite(endAngle)) return null;

    const anticlockwise = Boolean(options.anticlockwise);
    const normRot = EllipticalArcEntity.normalizeAngle(rotationAngle || 0);
    const normStart = EllipticalArcEntity.normalizeAngle(startAngle);
    const normEnd = EllipticalArcEntity.normalizeAngle(endAngle);
    const sweep = EllipticalArcEntity.computeSweep(normStart, normEnd, anticlockwise);
    if (sweep < FULL_ELLIPSE_EPSILON || sweep > 360 - FULL_ELLIPSE_EPSILON) return null;

    const segments = EllipticalArcEntity.buildEllipticalArcSegments(
      p, centerPt, radiusX, radiusY, normRot, normStart, normEnd, anticlockwise
    );
    if (segments.length < 2) return null;

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const arcPath = new p.Path({
      segments,
      closed: false,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    arcPath.data = {
      isEllipticalArcEntity: true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      centerPt: centerPt.clone(),
      radiusX,
      radiusY,
      rotationAngle: normRot,
      startAngle: normStart,
      endAngle: normEnd,
      anticlockwise,
      origStrokeWidth: initialWidth,
      origStrokeColor: defaultColor,
      origFillColor: null
    };

    return new EllipticalArcEntity(arcPath, {
      ...options,
      centerPt,
      radiusX,
      radiusY,
      rotationAngle: normRot,
      startAngle: normStart,
      endAngle: normEnd,
      anticlockwise
    });
  }

  get position() { return this.center; }
  set position(pt) { this.center = pt; }

  isEditable() {
    if (!this.paperItem || !this.paperItem.parent || this.paperItem.visible === false) return false;
    return this.isInteractive;
  }

  hasParametricGrips() { return true; }
  usesCenterTransform() { return true; }
  getEditModeSummary() { return this.name || 'Arco de elipse'; }

  get center() { return this.data?.centerPt || null; }
  set center(pt) {
    if (!this.paperItem || !pt) return;
    const prev = this.center;
    const next = pt.clone();
    this.paperItem.data.centerPt = next;
    if (prev) this.paperItem.translate(next.subtract(prev));
    else this._rebuildGeometry();
  }

  get radiusX() { return this.data?.radiusX ?? EllipticalArcEntity.MIN_RADIUS; }
  get radiusY() { return this.data?.radiusY ?? EllipticalArcEntity.MIN_RADIUS; }
  get rotationAngle() { return this.data?.rotationAngle ?? 0; }
  get startAngle() { return this.data?.startAngle ?? 0; }
  get endAngle() { return this.data?.endAngle ?? 90; }
  get anticlockwise() { return Boolean(this.data?.anticlockwise); }
  get sweepAngle() { return EllipticalArcEntity.computeSweep(this.startAngle, this.endAngle, this.anticlockwise); }
  get midAngle() { return EllipticalArcEntity.computeMidAngle(this.startAngle, this.endAngle, this.anticlockwise); }

  get focalDistance() {
    const a = this.radiusX;
    const b = this.radiusY;
    return Math.sqrt(Math.abs(a * a - b * b));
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

  get arcLength() {
    const sweepRad = this.sweepAngle * DEG_TO_RAD;
    if (sweepRad <= 1e-9) return 0;
    const t0 = this.startAngle * DEG_TO_RAD;
    const dt = (this.anticlockwise ? -sweepRad : sweepRad) * 0.5;
    const midT = t0 + dt;
    const rx = this.radiusX;
    const ry = this.radiusY;
    let sum = 0;
    for (let i = 0; i < GAUSS_8_NODES.length; i++) {
      const th = midT + dt * GAUSS_8_NODES[i];
      const dx = -rx * Math.sin(th);
      const dy = ry * Math.cos(th);
      sum += GAUSS_8_WEIGHTS[i] * Math.hypot(dx, dy);
    }
    return Math.abs(dt) * sum;
  }

  pointAtParametricAngle(deg) {
    const c = this.center;
    if (!c) return null;
    const PointCtor = this.paper?.Point || c.constructor;
    return EllipticalArcEntity.pointOnEllipse(c, this.radiusX, this.radiusY, this.rotationAngle, deg, PointCtor);
  }

  tangentAtParametricAngle(deg) {
    const c = this.center;
    if (!c) return null;
    const PointCtor = this.paper?.Point || c.constructor;
    const th = deg * DEG_TO_RAD;
    const phi = this.rotationAngle * DEG_TO_RAD;
    const dirSign = this.anticlockwise ? -1 : 1;
    const lx = -this.radiusX * Math.sin(th) * dirSign;
    const ly = this.radiusY * Math.cos(th) * dirSign;
    const vec = new PointCtor(
      lx * Math.cos(phi) - ly * Math.sin(phi),
      lx * Math.sin(phi) + ly * Math.cos(phi)
    );
    return vec.length > 1e-12 ? vec.normalize() : new PointCtor(1, 0);
  }

  normalAtParametricAngle(deg) {
    const tan = this.tangentAtParametricAngle(deg);
    if (!tan) return null;
    const PointCtor = this.paper?.Point || tan.constructor;
    return new PointCtor(-tan.y, tan.x);
  }

  parametricAngleOfPoint(pt) {
    if (!this.center || !pt) return 0;
    return EllipticalArcEntity.computeParametricAngle(this.center, this.radiusX, this.radiusY, this.rotationAngle, pt);
  }

  containsParametricAngle(deg) {
    const norm = EllipticalArcEntity.normalizeAngle(deg);
    const offset = EllipticalArcEntity.computeSweep(this.startAngle, norm, this.anticlockwise);
    return offset <= this.sweepAngle + FULL_ELLIPSE_EPSILON;
  }

  get startPoint() {
    if (this._pendingCloseToEllipse && this._closedSnapGripId === 'start') {
      return this.pointAtParametricAngle(this.endAngle);
    }
    return this.pointAtParametricAngle(this.startAngle);
  }
  get midPoint() { return this.pointAtParametricAngle(this.midAngle); }
  get endPoint() {
    if (this._pendingCloseToEllipse && this._closedSnapGripId === 'end') {
      return this.pointAtParametricAngle(this.startAngle);
    }
    return this.pointAtParametricAngle(this.endAngle);
  }

  setEllipticalArcParameters({ center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = {}) {
    if (!this.paperItem) return;
    const data = this.paperItem.data;
    if (center) data.centerPt = center.clone();
    if (Number.isFinite(radiusX) && radiusX >= EllipticalArcEntity.MIN_RADIUS) data.radiusX = radiusX;
    if (Number.isFinite(radiusY) && radiusY >= EllipticalArcEntity.MIN_RADIUS) data.radiusY = radiusY;
    if (Number.isFinite(rotationAngle)) data.rotationAngle = EllipticalArcEntity.normalizeAngle(rotationAngle);
    if (Number.isFinite(startAngle)) data.startAngle = EllipticalArcEntity.normalizeAngle(startAngle);
    if (Number.isFinite(endAngle)) data.endAngle = EllipticalArcEntity.normalizeAngle(endAngle);
    if (anticlockwise !== undefined) data.anticlockwise = Boolean(anticlockwise);
    this._rebuildGeometry();
  }

  _rebuildGeometry() {
    if (!this.paperItem || !this.paper || !this.center) return;
    const segs = EllipticalArcEntity.buildEllipticalArcSegments(
      this.paper, this.center, this.radiusX, this.radiusY, this.rotationAngle,
      this.startAngle, this.endAngle, this.anticlockwise
    );
    if (segs.length >= 2) {
      this.paperItem.closed = false;
      this.paperItem.segments = segs;
    }
  }

  moveBy(delta) {
    if (!this.paperItem || !delta || !this.center) return;
    this.center = this.center.add(delta);
  }

  rotate(angle, center = null) {
    if (!this.paperItem || typeof angle !== 'number') return;
    const pivot = center || this.center;
    const nextCenter = pivot && this.center ? this.center.rotate(angle, pivot) : this.center;
    this.setEllipticalArcParameters({
      center: nextCenter,
      rotationAngle: this.rotationAngle + angle
    });
  }

  _getCollapseLineInterval(majorSemi, isXMajor) {
    const projFn = isXMajor
      ? (deg) => majorSemi * Math.cos(deg * DEG_TO_RAD)
      : (deg) => majorSemi * Math.sin(deg * DEG_TO_RAD);

    const candidates = [this.startAngle, this.endAngle];
    const extremeAngles = isXMajor ? [0, 180] : [90, 270];
    for (const ang of extremeAngles) {
      if (this.containsParametricAngle(ang)) {
        candidates.push(ang);
      }
    }

    let minProj = Infinity;
    let maxProj = -Infinity;
    for (const ang of candidates) {
      const p = projFn(ang);
      if (p < minProj) minProj = p;
      if (p > maxProj) maxProj = p;
    }
    return { minProj, maxProj };
  }

  getGrips() {
    if (this._pendingConvertToLine?.fromPt && this._pendingConvertToLine?.toPt) {
      return EllipseEntity.prototype.getGrips.call(this);
    }

    const c = this.center;
    const rx = this.radiusX;
    const ry = this.radiusY;
    const s = this.startPoint;
    const e = this.endPoint;
    if (!c || !s || !e || !Number.isFinite(rx) || !Number.isFinite(ry)) {
      return { grips: [], outlineSegments: [] };
    }

    const PointCtor = this.paper?.Point || c.constructor;
    const rot = this.rotationAngle;
    const cardinalSpecs = [
      { id: 'e', axis: 'x', offsetDeg: 0 },
      { id: 's', axis: 'y', offsetDeg: 90 },
      { id: 'w', axis: 'x', offsetDeg: 180 },
      { id: 'n', axis: 'y', offsetDeg: 270 }
    ];
    const cardinalGrips = cardinalSpecs.map(({ id, axis, offsetDeg }) => {
      const rad = (rot + offsetDeg) * DEG_TO_RAD;
      const dist = axis === 'x' ? rx : ry;
      const isOnArc = this.containsParametricAngle(offsetDeg);
      return {
        id,
        point: new PointCtor(c.x + dist * Math.cos(rad), c.y + dist * Math.sin(rad)),
        cursor: EllipseEntity._resolveCursorForAngle(rot + offsetDeg),
        opacity: isOnArc ? 1 : 0.5,
        isPivotCandidate: isOnArc
      };
    });

    const [f1, f2] = this.foci;
    const focalGrips = (f1 && f2)
      ? [
          { id: 'f1', point: f1.clone(), cursor: 'move', style: 'bezierHandle', isPivotCandidate: false },
          { id: 'f2', point: f2.clone(), cursor: 'move', style: 'bezierHandle', isPivotCandidate: false }
        ]
      : [];

    const complementSegments = this.paper
      ? EllipticalArcEntity.buildEllipticalArcSegments(
          this.paper, c, rx, ry, rot, this.endAngle, this.startAngle, this.anticlockwise
        )
      : [];

    return {
      grips: [
        { id: 'center', point: c.clone(), cursor: 'move', isPivotCandidate: false },
        ...focalGrips,
        ...cardinalGrips,
        { id: 'start', point: s, cursor: 'pointer' },
        { id: 'end', point: e, cursor: 'pointer' }
      ],
      outlineSegments: [],
      complementSegments
    };
  }

  getFixedSnapPoints(gripId, options = {}) {
    if (!this._initialEllipseState || !gripId || gripId === 'center') return [];
    if (gripId === 'start' || gripId === 'end') {
      const anchorCenter = this._initialEllipseState.center || this.center;
      const rx = this._initialEllipseState.radiusX;
      const ry = this._initialEllipseState.radiusY;
      const rot = this._initialEllipseState.rotationAngle;
      if (!anchorCenter || !Number.isFinite(rx) || !Number.isFinite(ry)) return [];
      const PointCtor = this.paper?.Point || anchorCenter.constructor;
      const oppDeg = gripId === 'start'
        ? this._initialEllipseState.endAngle
        : this._initialEllipseState.startAngle;
      const oppPt = EllipticalArcEntity.pointOnEllipse(anchorCenter, rx, ry, rot, oppDeg, PointCtor);
      const fixedSnaps = [
        { axis: 'x', offsetDeg: 0 },
        { axis: 'y', offsetDeg: 90 },
        { axis: 'x', offsetDeg: 180 },
        { axis: 'y', offsetDeg: 270 }
      ].map(({ axis, offsetDeg }) => {
        const rad = (rot + offsetDeg) * DEG_TO_RAD;
        const dist = axis === 'x' ? rx : ry;
        const pt = new PointCtor(anchorCenter.x + dist * Math.cos(rad), anchorCenter.y + dist * Math.sin(rad));
        return { point: pt, type: 'quadrant', entity: this.paperItem, priority: 0 };
      });
      if (oppPt) {
        fixedSnaps.unshift({ point: oppPt, type: 'endpoint', entity: this.paperItem, priority: 0 });
      }
      return fixedSnaps;
    }
    return EllipseEntity.prototype.getFixedSnapPoints.call(this, gripId, options);
  }

  getMixedDragFeedback(gripId, currentPt, options = {}) {
    if (!this._initialEllipseState || !gripId || gripId === 'center' || !currentPt) return null;
    if (gripId === 'start' || gripId === 'end') {
      const anchorCenter = this._initialEllipseState.center || this.center;
      const initDeg = gripId === 'start' ? this._initialEllipseState.startAngle : this._initialEllipseState.endAngle;
      const nextDeg = this.parametricAngleOfPoint(currentPt);
      const toPt = this.pointAtParametricAngle(nextDeg) || currentPt.clone();
      const initialGripPt = this.pointAtParametricAngle(initDeg);
      return {
        fromPt: anchorCenter ? anchorCenter.clone() : null,
        initialGripPt,
        toPt,
        isValid: true,
        markerStyle: 'bezierHandle'
      };
    }
    return EllipseEntity.prototype.getMixedDragFeedback.call(this, gripId, currentPt, options);
  }

  startTransform() {
    super.startTransform();
    this._initialEllipseState = {
      center: this.center ? this.center.clone() : null,
      radiusX: this.radiusX,
      radiusY: this.radiusY,
      rotationAngle: this.rotationAngle,
      startAngle: this.startAngle,
      endAngle: this.endAngle,
      anticlockwise: this.anticlockwise
    };
    this._isGripSolutionValid = true;
    this._pendingCloseToEllipse = false;
    this._pendingConvertToCircle = false;
    this._wasClosedPreview = false;
    this._closedSnapGripId = null;
  }

  getInitialTransformState() {
    const base = super.getInitialTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this._initialEllipseState?.center ? this._initialEllipseState.center.clone() : null,
      radiusX: this._initialEllipseState?.radiusX ?? this.radiusX,
      radiusY: this._initialEllipseState?.radiusY ?? this.radiusY,
      rotationAngle: this._initialEllipseState?.rotationAngle ?? this.rotationAngle,
      startAngle: this._initialEllipseState?.startAngle ?? this.startAngle,
      endAngle: this._initialEllipseState?.endAngle ?? this.endAngle,
      anticlockwise: this._initialEllipseState?.anticlockwise ?? this.anticlockwise
    };
  }

  _renderClosedEllipsePreview(anchorCenter, rx, ry, rot) {
    const p = this.paper || this.paperItem?._project?._scope || null;
    if (!p || !this.paperItem) return;
    const tempEllipse = new p.Path.Ellipse({
      center: anchorCenter,
      radius: [rx, ry],
      insert: false
    });
    if (Math.abs(rot) > 1e-9) {
      tempEllipse.rotate(rot, anchorCenter);
    }
    this.paperItem.closed = true;
    this.paperItem.removeSegments();
    this.paperItem.addSegments(tempEllipse.segments.map((seg) => seg.clone()));
    tempEllipse.remove();
    this._wasClosedPreview = true;
  }

  onGripDrag(gripId, currentPt, startPt, options = {}) {
    if (!this.paperItem || !currentPt || !this._initialEllipseState) return;

    if (gripId === 'start' || gripId === 'end') {
      const anchorCenter = this._initialEllipseState.center || this.center;
      const rx = this._initialEllipseState.radiusX;
      const ry = this._initialEllipseState.radiusY;
      const rot = this._initialEllipseState.rotationAngle;
      const anti = this._initialEllipseState.anticlockwise;
      const oppAngle = gripId === 'start'
        ? this._initialEllipseState.endAngle
        : this._initialEllipseState.startAngle;
      const PointCtor = this.paper?.Point || currentPt.constructor;
      const oppPt = anchorCenter
        ? EllipticalArcEntity.pointOnEllipse(anchorCenter, rx, ry, rot, oppAngle, PointCtor)
        : null;

      if (oppPt && currentPt.getDistance(oppPt) <= 1e-4) {
        this._pendingCloseToEllipse = true;
        this._closedSnapGripId = gripId;
        this._isGripSolutionValid = true;
        this._renderClosedEllipsePreview(anchorCenter, rx, ry, rot);
        return;
      }

      const nextAngle = this.parametricAngleOfPoint(currentPt);
      const candidateStart = gripId === 'start' ? nextAngle : this._initialEllipseState.startAngle;
      const candidateEnd = gripId === 'end' ? nextAngle : this._initialEllipseState.endAngle;
      const sweep = EllipticalArcEntity.computeSweep(candidateStart, candidateEnd, anti);
      if (sweep < 0.1 || sweep > 359.9) return;
      this._pendingCloseToEllipse = false;
      this._closedSnapGripId = null;
      this._isGripSolutionValid = true;
      if (this._wasClosedPreview) {
        this.paperItem.closed = false;
        this._wasClosedPreview = false;
      }
      this.setEllipticalArcParameters({
        startAngle: candidateStart,
        endAngle: candidateEnd
      });
      return;
    }

    EllipseEntity.prototype.onGripDrag.call(this, gripId, currentPt, startPt, options);
    if (gripId === 'f1' || gripId === 'f2') {
      const [f1, f2] = this.foci;
      const c = this.center;
      const fociCoincideAtCenter = Boolean(
        c && f1 && f2 &&
        f1.getDistance(c) <= 1e-9 &&
        f2.getDistance(c) <= 1e-9
      );
      if (fociCoincideAtCenter || this.focalDistance <= 1e-9) {
        this._pendingConvertToCircle = true;
      }
    }
   }

  endTransform() {
    super.endTransform();
    this._initialEllipseState = null;
    this._isGripSolutionValid = true;
    this._pendingCloseToEllipse = false;
    this._pendingConvertToCircle = false;
    this._wasClosedPreview = false;
    this._closedSnapGripId = null;
  }

  cancelTransform() {
    if (this._initialEllipseState) {
      this.applyTransformState(this._initialEllipseState);
    }
    super.cancelTransform();
    this._initialEllipseState = null;
    this._isGripSolutionValid = true;
    this._pendingCloseToEllipse = false;
    this._pendingConvertToCircle = false;
    this._wasClosedPreview = false;
    this._closedSnapGripId = null;
  }

  getTransformState() {
    const base = super.getTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this.center ? this.center.clone() : null,
      radiusX: this.radiusX,
      radiusY: this.radiusY,
      rotationAngle: this.rotationAngle,
      startAngle: this.startAngle,
      endAngle: this.endAngle,
      anticlockwise: this.anticlockwise
    };
  }

  applyTransformState(state) {
    if (!this.paperItem || !state) return;
    if (state.center && Number.isFinite(state.radiusX) && Number.isFinite(state.radiusY)) {
      this.setEllipticalArcParameters(state);
      return;
    }
    super.applyTransformState(state);
  }

  toPolyCurveSubCurves() {
    if (!this.paperItem || !Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < 2) {
      return [];
    }
    const c = this.center;
    return [{
      domainType: 'elliptical_arc',
      segments: this.paperItem.segments.map((seg) => ({
        point: seg.point.clone(),
        handleIn: seg.handleIn ? seg.handleIn.clone() : null,
        handleOut: seg.handleOut ? seg.handleOut.clone() : null
      })),
      params: {
        center: c ? { x: c.x, y: c.y } : null,
        radiusX: this.radiusX,
        radiusY: this.radiusY,
        rotationAngle: this.rotationAngle,
        startAngle: this.startAngle,
        endAngle: this.endAngle,
        anticlockwise: this.anticlockwise
      }
    }];
  }

  toJSON() {
    const base = super.toJSON();
    const c = this.center;
    return {
      ...base,
      center: c ? { x: c.x, y: c.y } : null,
      radiusX: this.radiusX,
      radiusY: this.radiusY,
      rotationAngle: this.rotationAngle,
      startAngle: this.startAngle,
      endAngle: this.endAngle,
      anticlockwise: this.anticlockwise
    };
  }
}
