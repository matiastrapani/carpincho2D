/**
 * entities/ArcEntity.js
 * Entidad de dominio paramétrica para arcos de circunferencia CAD.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const FULL_CIRCLE_EPSILON = 1e-4;

export class ArcEntity extends BaseEntity {
  static MIN_RADIUS = 0.001;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'arc' });

    const data = this.paperItem.data;
    data.isArcEntity = true;

    const initialCenter = options.centerPt || data.centerPt || this.paperItem.position;
    if (initialCenter) {
      data.centerPt = initialCenter.clone();
    }

    const derivedRadius = Number.isFinite(options.radius)
      ? options.radius
      : (Number.isFinite(data.radius) ? data.radius : ArcEntity.MIN_RADIUS);

    data.radius = Math.max(ArcEntity.MIN_RADIUS, derivedRadius);
    data.startAngle = ArcEntity.normalizeAngle(
      Number.isFinite(options.startAngle) ? options.startAngle : (data.startAngle ?? 0)
    );
    data.endAngle = ArcEntity.normalizeAngle(
      Number.isFinite(options.endAngle) ? options.endAngle : (data.endAngle ?? 90)
    );
    data.anticlockwise = Boolean(
      options.anticlockwise !== undefined ? options.anticlockwise : data.anticlockwise
    );

    this._initialArcState = null;
  }

  static normalizeAngle(deg) {
    if (!Number.isFinite(deg)) return 0;
    let a = deg % 360;
    if (a <= -180) a += 360;
    if (a > 180) a -= 360;
    return Object.is(a, -0) ? 0 : a;
  }

  static computeSweep(startAngle, endAngle, anticlockwise = false) {
    const diff = anticlockwise
      ? (startAngle - endAngle)
      : (endAngle - startAngle);
    return ((diff % 360) + 360) % 360;
  }

  static computeMidAngle(startAngle, endAngle, anticlockwise = false) {
    const sweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
    const rawMid = anticlockwise
      ? (startAngle - sweep / 2)
      : (startAngle + sweep / 2);
    return ArcEntity.normalizeAngle(rawMid);
  }

  static circleFromThreePoints(p1, p2, p3, PointCtor = null) {
    if (!p1 || !p2 || !p3) return null;
    const ax = p1.x;
    const ay = p1.y;
    const bx = p2.x;
    const by = p2.y;
    const cx = p3.x;
    const cy = p3.y;

    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(d) < 1e-8) return null;

    const aSq = ax * ax + ay * ay;
    const bSq = bx * bx + by * by;
    const cSq = cx * cx + cy * cy;

    const ux = (aSq * (by - cy) + bSq * (cy - ay) + cSq * (ay - by)) / d;
    const uy = (aSq * (cx - bx) + bSq * (ax - cx) + cSq * (bx - ax)) / d;

    const Ctor = PointCtor || p1.constructor;
    const center = new Ctor(ux, uy);
    const radius = center.getDistance(p1);
    if (!Number.isFinite(radius) || radius < ArcEntity.MIN_RADIUS) return null;

    const startAngle = Math.atan2(ay - uy, ax - ux) * RAD_TO_DEG;
    const midAngle = Math.atan2(by - uy, bx - ux) * RAD_TO_DEG;
    const endAngle = Math.atan2(cy - uy, cx - ux) * RAD_TO_DEG;

    const cwSweep = ArcEntity.computeSweep(startAngle, endAngle, false);
    const cwMidOffset = ArcEntity.computeSweep(startAngle, midAngle, false);
    const anticlockwise = cwMidOffset > cwSweep;

    return {
      center,
      radius,
      startAngle: ArcEntity.normalizeAngle(startAngle),
      endAngle: ArcEntity.normalizeAngle(endAngle),
      anticlockwise
    };
  }

  static arcFromStartTangentEnd(p1, tangentDir, p2, PointCtor = null) {
    if (!p1 || !tangentDir || !p2) return null;
    const tLen = Math.hypot(tangentDir.x, tangentDir.y);
    if (tLen < 1e-8) return null;

    const tx = tangentDir.x / tLen;
    const ty = tangentDir.y / tLen;
    const nx = -ty;
    const ny = tx;

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dSq = dx * dx + dy * dy;
    const denom = 2 * (nx * dx + ny * dy);
    if (dSq < ArcEntity.MIN_RADIUS * ArcEntity.MIN_RADIUS || Math.abs(denom) < 1e-8) {
      return null;
    }

    const s = dSq / denom;
    const radius = Math.abs(s);
    if (!Number.isFinite(radius) || radius < ArcEntity.MIN_RADIUS || radius > 1e7) {
      return null;
    }

    const Ctor = PointCtor || p1.constructor;
    const center = new Ctor(p1.x + s * nx, p1.y + s * ny);
    const startAngle = ArcEntity.normalizeAngle(Math.atan2(p1.y - center.y, p1.x - center.x) * RAD_TO_DEG);
    const endAngle = ArcEntity.normalizeAngle(Math.atan2(p2.y - center.y, p2.x - center.x) * RAD_TO_DEG);
    const anticlockwise = s < 0;
    const sweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
    if (sweep < FULL_CIRCLE_EPSILON || sweep > 360 - FULL_CIRCLE_EPSILON) return null;

    return { center, radius, startAngle, endAngle, anticlockwise, sweep };
  }

  static create(centerPt, radius, startAngle, endAngle, options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('ArcEntity.create requiere options.paper.');
    }
    if (!centerPt || !Number.isFinite(radius) || radius < ArcEntity.MIN_RADIUS) {
      return null;
    }
    if (!Number.isFinite(startAngle) || !Number.isFinite(endAngle)) {
      return null;
    }

    const anticlockwise = Boolean(options.anticlockwise);
    const normStart = ArcEntity.normalizeAngle(startAngle);
    const normEnd = ArcEntity.normalizeAngle(endAngle);
    const sweep = ArcEntity.computeSweep(normStart, normEnd, anticlockwise);
    if (sweep < FULL_CIRCLE_EPSILON || sweep > 360 - FULL_CIRCLE_EPSILON) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const PointCtor = p.Point || centerPt.constructor;
    const midAngle = ArcEntity.computeMidAngle(normStart, normEnd, anticlockwise);
    const from = ArcEntity._pointOnCircle(centerPt, radius, normStart, PointCtor);
    const through = ArcEntity._pointOnCircle(centerPt, radius, midAngle, PointCtor);
    const to = ArcEntity._pointOnCircle(centerPt, radius, normEnd, PointCtor);

    const arcPath = new p.Path.Arc({
      from,
      through,
      to,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    arcPath.data = {
      isArcEntity: true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      centerPt: centerPt.clone(),
      radius,
      startAngle: normStart,
      endAngle: normEnd,
      anticlockwise,
      origStrokeWidth: initialWidth,
      origStrokeColor: defaultColor,
      origFillColor: null
    };

    return new ArcEntity(arcPath, {
      ...options,
      centerPt,
      radius,
      startAngle: normStart,
      endAngle: normEnd,
      anticlockwise
    });
  }

  static createFromThreePoints(p1, p2, p3, options = {}) {
    const PointCtor = options.paper?.Point || p1?.constructor;
    const solved = ArcEntity.circleFromThreePoints(p1, p2, p3, PointCtor);
    if (!solved) return null;
    return ArcEntity.create(solved.center, solved.radius, solved.startAngle, solved.endAngle, {
      ...options,
      anticlockwise: solved.anticlockwise
    });
  }

  static createFromStartTangentEnd(p1, tangentDir, p2, options = {}) {
    const PointCtor = options.paper?.Point || p1?.constructor;
    const solved = ArcEntity.arcFromStartTangentEnd(p1, tangentDir, p2, PointCtor);
    if (!solved) return null;
    return ArcEntity.create(solved.center, solved.radius, solved.startAngle, solved.endAngle, {
      ...options,
      anticlockwise: solved.anticlockwise
    });
  }

  static _pointOnCircle(center, radius, angleDeg, PointCtor) {
    const rad = angleDeg * DEG_TO_RAD;
    return new PointCtor(
      center.x + radius * Math.cos(rad),
      center.y + radius * Math.sin(rad)
    );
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
    return this.name || 'Arco';
  }

  get center() {
    return this.data?.centerPt || null;
  }

  set center(pt) {
    if (!this.paperItem || !pt) return;
    const prev = this.center;
    const next = pt.clone();
    this.paperItem.data.centerPt = next;
    if (prev) {
      this.paperItem.translate(next.subtract(prev));
    } else {
      this._rebuildGeometry();
    }
  }

  get radius() {
    return this.data?.radius ?? ArcEntity.MIN_RADIUS;
  }

  set radius(val) {
    if (!this.paperItem) return;
    if (!Number.isFinite(val) || val < ArcEntity.MIN_RADIUS) {
      throw new RangeError(`ArcEntity.radius debe ser >= ${ArcEntity.MIN_RADIUS}. Recibido: ${val}`);
    }
    this.paperItem.data.radius = val;
    this._rebuildGeometry();
  }

  get startAngle() {
    return this.data?.startAngle ?? 0;
  }

  set startAngle(val) {
    if (!this.paperItem || !Number.isFinite(val)) return;
    this.paperItem.data.startAngle = ArcEntity.normalizeAngle(val);
    this._rebuildGeometry();
  }

  get endAngle() {
    return this.data?.endAngle ?? 90;
  }

  set endAngle(val) {
    if (!this.paperItem || !Number.isFinite(val)) return;
    this.paperItem.data.endAngle = ArcEntity.normalizeAngle(val);
    this._rebuildGeometry();
  }

  get anticlockwise() {
    return Boolean(this.data?.anticlockwise);
  }

  set anticlockwise(val) {
    if (!this.paperItem) return;
    this.paperItem.data.anticlockwise = Boolean(val);
    this._rebuildGeometry();
  }

  get sweepAngle() {
    return ArcEntity.computeSweep(this.startAngle, this.endAngle, this.anticlockwise);
  }

  get midAngle() {
    return ArcEntity.computeMidAngle(this.startAngle, this.endAngle, this.anticlockwise);
  }

  get arcLength() {
    return this.radius * (this.sweepAngle * DEG_TO_RAD);
  }

  pointAtAngle(angleDeg) {
    const c = this.center;
    if (!c) return null;
    const PointCtor = this.paper?.Point || c.constructor;
    return ArcEntity._pointOnCircle(c, this.radius, angleDeg, PointCtor);
  }

  get startPoint() {
    return this.pointAtAngle(this.startAngle);
  }

  get midPoint() {
    return this.pointAtAngle(this.midAngle);
  }

  get endPoint() {
    return this.pointAtAngle(this.endAngle);
  }

  containsAngle(angleDeg) {
    const norm = ArcEntity.normalizeAngle(angleDeg);
    const sweep = this.sweepAngle;
    const offset = ArcEntity.computeSweep(this.startAngle, norm, this.anticlockwise);
    return offset <= sweep + FULL_CIRCLE_EPSILON;
  }

  setArcParameters({ center, radius, startAngle, endAngle, anticlockwise } = {}) {
    if (!this.paperItem) return;
    const data = this.paperItem.data;
    if (center) data.centerPt = center.clone();
    if (Number.isFinite(radius) && radius >= ArcEntity.MIN_RADIUS) data.radius = radius;
    if (Number.isFinite(startAngle)) data.startAngle = ArcEntity.normalizeAngle(startAngle);
    if (Number.isFinite(endAngle)) data.endAngle = ArcEntity.normalizeAngle(endAngle);
    if (anticlockwise !== undefined) data.anticlockwise = Boolean(anticlockwise);
    this._rebuildGeometry();
  }

  _rebuildGeometry() {
    if (!this.paperItem || !this.paper || !this.center) return;
    const from = this.startPoint;
    const through = this.midPoint;
    const to = this.endPoint;
    if (!from || !through || !to) return;

    const tempArc = new this.paper.Path.Arc({ from, through, to, insert: false });
    this.paperItem.segments = tempArc.segments;
    tempArc.remove();
  }

  moveBy(delta) {
    if (!this.paperItem || !delta || !this.center) return;
    this.center = this.center.add(delta);
  }

  rotate(angle, center = null) {
    if (!this.paperItem || typeof angle !== 'number') return;
    const pivot = center || this.center;
    const nextCenter = pivot && this.center ? this.center.rotate(angle, pivot) : this.center;
    this.setArcParameters({
      center: nextCenter,
      startAngle: this.startAngle + angle,
      endAngle: this.endAngle + angle
    });
  }

  bakeTransformMatrix() {
    if (!this.paperItem || !this.paper) return;
    const m = this.paperItem.matrix;
    const prevCenter = this.center;
    const prevStart = this.startPoint;
    const prevEnd = this.endPoint;
    if (!m || !prevCenter || !prevStart || !prevEnd) return;

    const nextCenter = m.transform(prevCenter);
    const nextStart = m.transform(prevStart);
    const nextEnd = m.transform(prevEnd);
    const nextRadius = nextCenter.getDistance(nextStart);
    if (!Number.isFinite(nextRadius) || nextRadius < ArcEntity.MIN_RADIUS) return;

    const det = m.a * m.d - m.b * m.c;
    const nextAnti = det < 0 ? !this.anticlockwise : this.anticlockwise;
    const nextStartDeg = ArcEntity.normalizeAngle(
      Math.atan2(nextStart.y - nextCenter.y, nextStart.x - nextCenter.x) * RAD_TO_DEG
    );
    const nextEndDeg = ArcEntity.normalizeAngle(
      Math.atan2(nextEnd.y - nextCenter.y, nextEnd.x - nextCenter.x) * RAD_TO_DEG
    );

    this.paperItem.data.centerPt = nextCenter;
    this.paperItem.data.radius = nextRadius;
    this.paperItem.data.startAngle = nextStartDeg;
    this.paperItem.data.endAngle = nextEndDeg;
    this.paperItem.data.anticlockwise = nextAnti;
  }

  getGrips() {
    const c = this.center;
    const s = this.startPoint;
    const m = this.midPoint;
    const e = this.endPoint;
    if (!c || !s || !m || !e) return { grips: [], outlineSegments: [] };

    return {
      grips: [
        { id: 'center', point: c, cursor: 'move' },
        { id: 'start', point: s, cursor: 'pointer' },
        { id: 'mid', point: m, cursor: 'pointer' },
        { id: 'end', point: e, cursor: 'pointer' }
      ],
      outlineSegments: []
    };
  }

  getTransformState() {
    const base = super.getTransformState();
    if (!base) return null;
    return {
      ...base,
      center: this.center ? this.center.clone() : null,
      radius: this.radius,
      startAngle: this.startAngle,
      endAngle: this.endAngle,
      anticlockwise: this.anticlockwise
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
      this.setArcParameters(state);
      return;
    }
    super.applyTransformState(state);
  }

  startTransform() {
    super.startTransform();
    this._initialArcState = this.getTransformState();
  }

  onGripDrag(gripId, currentPt, _startPt, options = {}) {
    if (!this.paperItem || !currentPt || !this._initialArcState) return;

    if (gripId === 'center') {
      this.center = currentPt;
      return;
    }

    const anchorCenter = this._initialArcState.center;
    const initRadius = this._initialArcState.radius;
    const initStart = this._initialArcState.startAngle;
    const initEnd = this._initialArcState.endAngle;
    const initAnti = this._initialArcState.anticlockwise;
    if (!anchorCenter || !Number.isFinite(initRadius)) return;

    const PointCtor = this.paper?.Point || currentPt.constructor;

    if (gripId === 'start' || gripId === 'end') {
      // Cmd/Ctrl: mantiene centro y radio fijos, recorta/extiende ángulo sobre la circunferencia
      if (options.isCtrlPressed) {
        const nextAngle = Math.atan2(
          currentPt.y - anchorCenter.y,
          currentPt.x - anchorCenter.x
        ) * RAD_TO_DEG;
        this.setArcParameters({
          center: anchorCenter,
          radius: initRadius,
          startAngle: gripId === 'start' ? nextAngle : initStart,
          endAngle: gripId === 'end' ? nextAngle : initEnd,
          anticlockwise: initAnti
        });
        return;
      }

      // Normal: mantiene fijos el extremo opuesto y el punto medio original (arco por 3 puntos)
      const initMidAngle = ArcEntity.computeMidAngle(initStart, initEnd, initAnti);
      const pMid = ArcEntity._pointOnCircle(anchorCenter, initRadius, initMidAngle, PointCtor);
      const pStart = gripId === 'start'
        ? currentPt
        : ArcEntity._pointOnCircle(anchorCenter, initRadius, initStart, PointCtor);
      const pEnd = gripId === 'end'
        ? currentPt
        : ArcEntity._pointOnCircle(anchorCenter, initRadius, initEnd, PointCtor);

      const solved = ArcEntity.circleFromThreePoints(pStart, pMid, pEnd, PointCtor);
      if (solved) {
        this.setArcParameters(solved);
      }
      return;
    }

    if (gripId === 'mid') {
      const p1 = ArcEntity._pointOnCircle(anchorCenter, initRadius, initStart, PointCtor);
      const p3 = ArcEntity._pointOnCircle(anchorCenter, initRadius, initEnd, PointCtor);
      const solved = ArcEntity.circleFromThreePoints(p1, currentPt, p3, PointCtor);
      if (solved) {
        this.setArcParameters(solved);
      }
    }
  }

  endTransform() {
    super.endTransform();
    this._initialArcState = null;
  }

  cancelTransform() {
    if (this._initialArcState) {
      this.applyTransformState(this._initialArcState);
    }
    super.cancelTransform();
    this._initialArcState = null;
  }

  toPolyCurveSubCurves() {
    if (!this.paperItem || !Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < 2) {
      return [];
    }
    const c = this.center;
    return [{
      domainType: 'arc',
      segments: this.paperItem.segments.map((seg) => ({
        point: seg.point.clone(),
        handleIn: seg.handleIn ? seg.handleIn.clone() : null,
        handleOut: seg.handleOut ? seg.handleOut.clone() : null
      })),
      params: {
        center: c ? { x: c.x, y: c.y } : null,
        radius: this.radius,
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
      radius: this.radius,
      startAngle: this.startAngle,
      endAngle: this.endAngle,
      anticlockwise: this.anticlockwise
    };
  }
}
