/**
 * entities/BSplineEntity.js
 * Entidad de dominio para curvas B-Spline cúbicas (grado 3, peso 1) con polígono de control.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';
import { BSPLINE_DEGREE, convertBSplineToCubicBeziers, sliceBSpline } from '../services/engines/curves/BSplineMath.js';

export class BSplineEntity extends BaseEntity {
  static MIN_CONTROL_POINTS = 2;
  static DEGREE = BSPLINE_DEGREE;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'bspline' });

    const cps = this.paperItem.data?.controlPoints;
    if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) {
      throw new Error(`BSplineEntity requiere al menos ${BSplineEntity.MIN_CONTROL_POINTS} puntos de control.`);
    }

    this.paperItem.data.isBSpline = true;
    this.paperItem.data.degree = BSplineEntity.DEGREE;
    this._initialControlPoints = null;
  }

  static _normalizePoints(points = []) {
    return points.map((pt) => ({ x: Number(pt.x), y: Number(pt.y) }));
  }

  static _buildSegmentsFromControlPoints(p, controlPoints, { closed = false, knots = null } = {}) {
    const beziers = convertBSplineToCubicBeziers(controlPoints, { closed, knots });
    if (beziers.length === 0) return [];

    const segments = [];
    for (let i = 0; i < beziers.length; i += 1) {
      const b = beziers[i];
      const hOut = new p.Point(b.p1.x - b.p0.x, b.p1.y - b.p0.y);
      const hInNext = new p.Point(b.p2.x - b.p3.x, b.p2.y - b.p3.y);
      if (i === 0) {
        segments.push(new p.Segment(new p.Point(b.p0.x, b.p0.y), new p.Point(0, 0), hOut));
      } else {
        segments[segments.length - 1].handleOut = hOut;
      }
      if (closed && i === beziers.length - 1) {
        segments[0].handleIn = hInNext;
      } else {
        segments.push(new p.Segment(new p.Point(b.p3.x, b.p3.y), hInNext, new p.Point(0, 0)));
      }
    }
    return segments;
  }

  static create(controlPoints = [], options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('BSplineEntity.create requiere options.paper.');
    }
    if (!Array.isArray(controlPoints) || controlPoints.length < BSplineEntity.MIN_CONTROL_POINTS) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;
    const closed = Boolean(options.closed) && controlPoints.length >= 3;

    const normalizedCps = BSplineEntity._normalizePoints(controlPoints);
    const knots = Array.isArray(options.knots) ? options.knots.slice() : null;
    const segments = BSplineEntity._buildSegmentsFromControlPoints(p, normalizedCps, { closed, knots });

    const path = new p.Path({
      segments,
      closed,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    path.data = {
      isBSpline: true,
      degree: BSplineEntity.DEGREE,
      closed,
      controlPoints: normalizedCps,
      ...(knots ? { knots } : {}),
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    return new BSplineEntity(path, options);
  }

  get degree() {
    return BSplineEntity.DEGREE;
  }

  get closed() {
    return Boolean(this.paperItem?.closed);
  }

  set closed(value) {
    if (!this.paperItem) return;
    const nextClosed = Boolean(value) && this.controlPointCount >= 3;
    this.paperItem.data.closed = nextClosed;
    this.rebuildGeometry();
  }

  get controlPointCount() {
    return this.paperItem?.data?.controlPoints?.length || 0;
  }

  get controlPoints() {
    const cps = this.paperItem?.data?.controlPoints || [];
    const PointCtor = this.paper?.Point;
    return cps.map((pt) => (PointCtor ? new PointCtor(pt.x, pt.y) : { x: pt.x, y: pt.y }));
  }

  get length() {
    return this.paperItem?.length || 0;
  }

  isEditable() {
    return Boolean(this.paperItem && this.paperItem.parent && this.paperItem.visible !== false && this.isInteractive);
  }

  hasParametricGrips() {
    return true;
  }

  rebuildGeometry() {
    if (!this.paperItem || !this.paper) return;
    const cps = this.paperItem.data?.controlPoints || [];
    if (cps.length < BSplineEntity.MIN_CONTROL_POINTS) return;
    const closed = Boolean(this.paperItem.data?.closed) && cps.length >= 3;
    const knots = Array.isArray(this.paperItem.data?.knots) ? this.paperItem.data.knots : null;
    const segments = BSplineEntity._buildSegmentsFromControlPoints(this.paper, cps, { closed, knots });
    this.paperItem.removeSegments();
    this.paperItem.closed = closed;
    this.paperItem.addSegments(segments);
  }

  getControlPoint(index) {
    const pt = this.paperItem?.data?.controlPoints?.[index];
    if (!pt) return null;
    return this.paper?.Point ? new this.paper.Point(pt.x, pt.y) : { x: pt.x, y: pt.y };
  }

  setControlPoint(index, pt) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !pt || index < 0 || index >= cps.length) return false;
    cps[index] = { x: Number(pt.x), y: Number(pt.y) };
    this.rebuildGeometry();
    return true;
  }

  addControlPoint(pt, index = null) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !pt) return false;
    const plain = { x: Number(pt.x), y: Number(pt.y) };
    if (typeof index === 'number' && index >= 0 && index <= cps.length) {
      cps.splice(index, 0, plain);
    } else {
      cps.push(plain);
    }
    this.rebuildGeometry();
    return true;
  }

  removeControlPoint(index) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || cps.length <= BSplineEntity.MIN_CONTROL_POINTS) return false;
    if (index < 0 || index >= cps.length) return false;
    cps.splice(index, 1);
    if (this.paperItem.data.closed && cps.length < 3) {
      this.paperItem.data.closed = false;
    }
    if (Array.isArray(this.paperItem.data.knots)) {
      delete this.paperItem.data.knots;
    }
    this.rebuildGeometry();
    return true;
  }

  _transformControlPoints(matrix) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !matrix || !this.paper?.Point) return;
    this.paperItem.data.controlPoints = cps.map((pt) => {
      const transformed = matrix.transform(new this.paper.Point(pt.x, pt.y));
      return { x: transformed.x, y: transformed.y };
    });
  }

  moveBy(delta) {
    super.moveBy(delta);
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !delta) return;
    this.paperItem.data.controlPoints = cps.map((pt) => ({ x: pt.x + delta.x, y: pt.y + delta.y }));
  }

  translate(delta) {
    super.translate(delta);
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !delta) return;
    this.paperItem.data.controlPoints = cps.map((pt) => ({ x: pt.x + delta.x, y: pt.y + delta.y }));
  }

  rotate(angle, center = null) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !this.paper?.Point) {
      super.rotate(angle, center);
      return;
    }
    const pivot = center
      ? new this.paper.Point(center.x, center.y)
      : (this.paperItem.bounds?.center || new this.paper.Point(0, 0));
    this.paperItem.data.controlPoints = cps.map((pt) => {
      const r = new this.paper.Point(pt.x, pt.y).rotate(angle, pivot);
      return { x: r.x, y: r.y };
    });
    this.rebuildGeometry();
  }

  scale(hor, ver = hor, center = null) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !this.paper?.Point) {
      super.scale(hor, ver, center);
      return;
    }
    const sx = Number(hor);
    let sy = sx;
    let resolvedCenter = center;
    if (typeof ver === 'number') {
      sy = Number(ver);
    } else if (ver && typeof ver.x === 'number' && typeof ver.y === 'number') {
      resolvedCenter = ver;
    }
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    const pivot = resolvedCenter
      ? new this.paper.Point(resolvedCenter.x, resolvedCenter.y)
      : (this.paperItem.bounds?.center || new this.paper.Point(0, 0));
    this.paperItem.data.controlPoints = cps.map((pt) => ({
      x: pivot.x + (pt.x - pivot.x) * sx,
      y: pivot.y + (pt.y - pivot.y) * sy
    }));
    this.rebuildGeometry();
  }

  mirror(spec) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !spec || !this.paper?.Point) {
      super.mirror(spec);
      return;
    }
    const origin = spec.origin || spec.p1 || spec.center || { x: 0, y: 0 };
    if (spec.mode === 'central') {
      this.paperItem.data.controlPoints = cps.map((pt) => ({
        x: 2 * origin.x - pt.x,
        y: 2 * origin.y - pt.y
      }));
    } else {
      let ux = spec.ux;
      let uy = spec.uy;
      if (!Number.isFinite(ux) || !Number.isFinite(uy)) {
        const dir = spec.dir || (spec.p2 && spec.p1 ? { x: spec.p2.x - spec.p1.x, y: spec.p2.y - spec.p1.y } : { x: 1, y: 0 });
        const len = Math.hypot(dir.x, dir.y);
        if (len <= 1e-12) return;
        ux = dir.x / len;
        uy = dir.y / len;
      }
      this.paperItem.data.controlPoints = cps.map((pt) => {
        const vx = pt.x - origin.x;
        const vy = pt.y - origin.y;
        const dot = vx * ux + vy * uy;
        const projX = origin.x + ux * dot;
        const projY = origin.y + uy * dot;
        return {
          x: 2 * projX - pt.x,
          y: 2 * projY - pt.y
        };
      });
    }
    this.rebuildGeometry();
  }

  scaleNU(factor1, factor2, frame) {
    const cps = this.paperItem?.data?.controlPoints;
    if (!cps || !frame || !this.paper?.Point) {
      super.scaleNU(factor1, factor2, frame);
      return;
    }
    const origin = frame.origin || { x: 0, y: 0 };
    const ax = frame.axisX || { x: 1, y: 0 };
    const ay = frame.axisY || { x: 0, y: 1 };
    const f1 = Number(factor1);
    const f2 = Number(factor2);
    this.paperItem.data.controlPoints = cps.map((pt) => {
      const vx = pt.x - origin.x;
      const vy = pt.y - origin.y;
      const c1 = vx * ax.x + vy * ax.y;
      const c2 = vx * ay.x + vy * ay.y;
      return {
        x: origin.x + ax.x * (c1 * f1) + ay.x * (c2 * f2),
        y: origin.y + ax.y * (c1 * f1) + ay.y * (c2 * f2)
      };
    });
    this.rebuildGeometry();
  }

  getGrips() {
    const cps = this.controlPoints;
    const grips = cps.map((pt, idx) => ({
      id: `cp_${idx}`,
      point: pt,
      cursor: 'pointer'
    }));
    return { grips, outlineSegments: cps };
  }

  _findInteriorMultipleKnots() {
    const knots = this.paperItem?.data?.knots;
    const p = BSplineEntity.DEGREE;
    if (!Array.isArray(knots) || knots.length <= (p + 1) * 2) return [];
    const interior = knots.slice(p + 1, knots.length - (p + 1));
    const groups = [];
    let i = 0;
    while (i < interior.length) {
      const u = interior[i];
      let count = 1;
      while (i + count < interior.length && Math.abs(interior[i + count] - u) <= 1e-6) {
        count += 1;
      }
      if (count >= 2) {
        groups.push({ u, multiplicity: count, isC0: count >= p });
      }
      i += count;
    }
    return groups;
  }

  explode(options = {}) {
    const p = options.paper || this.paper;
    const cps = this.paperItem?.data?.controlPoints;
    if (!p || !Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) return null;

    const multiKnots = this._findInteriorMultipleKnots();
    if (multiKnots.length === 0) return null;

    // Salvedad: los nudos triples creados por extensión natural (smooth) se tratan como C1
    // aunque estén alineados; por eso el corte por nudos múltiples siempre se resuelve
    // respetando los grupos de multiplicidad >= 2 como uniones separables.
    const knots = this.paperItem.data.knots.slice();
    const splits = [0, ...multiKnots.map((g) => g.u), 1];
    const baseOpts = {
      paper: p,
      layerManager: options.layerManager || this.layerManager,
      layerId: options.layerId ?? this.layerId,
      isDynamic: this.data?.isDynamicStroke ?? true,
      baseWidth: this.data?.baseStrokeWidth ?? 1
    };

    const created = [];
    for (let i = 0; i < splits.length - 1; i += 1) {
      const u0 = splits[i];
      const u1 = splits[i + 1];
      if (u1 - u0 <= 1e-6) continue;
      const sliced = sliceBSpline(cps, u0, u1, { closed: false, knots });
      if (!sliced?.controlPoints || sliced.controlPoints.length < BSplineEntity.MIN_CONTROL_POINTS) continue;
      const subEnt = BSplineEntity.create(sliced.controlPoints, {
        ...baseOpts,
        closed: false,
        knots: sliced.knots || null
      });
      if (subEnt?.paperItem) {
        this._copyExplodedChildStyles(subEnt.paperItem, this.paperItem, baseOpts.layerId, baseOpts.isDynamic, baseOpts.baseWidth);
        created.push(subEnt);
      }
    }
    return created.length > 1 ? created : null;
  }

  getTransformState() {
    const base = typeof super.getTransformState === 'function' ? super.getTransformState() : {};
    return {
      ...base,
      closed: this.closed,
      controlPoints: BSplineEntity._normalizePoints(this.paperItem?.data?.controlPoints || []),
      knots: Array.isArray(this.paperItem?.data?.knots) ? this.paperItem.data.knots.slice() : null
    };
  }

  applyTransformState(state) {
    if (!state || !this.paperItem?.data) return;
    if (typeof state.closed === 'boolean') {
      this.paperItem.data.closed = state.closed;
    }
    if (Array.isArray(state.controlPoints)) {
      this.paperItem.data.controlPoints = BSplineEntity._normalizePoints(state.controlPoints);
      if (Array.isArray(state.knots)) {
        this.paperItem.data.knots = state.knots.slice();
      } else {
        delete this.paperItem.data.knots;
      }
      this.rebuildGeometry();
    } else if (typeof super.applyTransformState === 'function') {
      super.applyTransformState(state);
    }
  }

  startTransform() {
    super.startTransform();
    this._initialControlPoints = BSplineEntity._normalizePoints(this.paperItem?.data?.controlPoints || []);
  }

  onGripDrag(gripId, currentPt, _startPt, _options = {}) {
    if (!this.paperItem || !currentPt || !gripId?.startsWith('cp_')) return;
    const idx = Number(gripId.slice(3));
    if (Number.isInteger(idx) && idx >= 0 && idx < this.controlPointCount) {
      this.setControlPoint(idx, currentPt);
    }
  }

  endTransform() {
    super.endTransform();
    this._initialControlPoints = null;
  }

  cancelTransform() {
    if (this._initialControlPoints && this.paperItem?.data) {
      this.paperItem.data.controlPoints = BSplineEntity._normalizePoints(this._initialControlPoints);
      this.rebuildGeometry();
    }
    super.cancelTransform();
    this._initialControlPoints = null;
  }

  toJSON() {
    const base = super.toJSON();
    return {
      ...base,
      closed: this.closed,
      degree: BSplineEntity.DEGREE,
      controlPoints: BSplineEntity._normalizePoints(this.paperItem?.data?.controlPoints || []),
      knots: Array.isArray(this.paperItem?.data?.knots) ? this.paperItem.data.knots.slice() : null
    };
  }
}
