/**
 * entities/RectangleEntity.js
 * Entidad de dominio para rectángulos CAD compuesta sobre paper.Path.Rectangle.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class RectangleEntity extends BaseEntity {
  static MIN_SIZE = 0.005;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'rectangle' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < 4) {
      throw new Error('RectangleEntity requiere un paper.Path con al menos 4 segmentos.');
    }

    this.paperItem.applyMatrix = true;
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

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    let rectPath = null;
    let width = 0;
    let height = 0;

    if (Array.isArray(options.points) && options.points.length >= 4) {
      const pts = options.points.slice(0, 4).map((pt) => new p.Point(pt.x, pt.y));
      width = pts[0].getDistance(pts[3]);
      height = pts[0].getDistance(pts[1]);
      if (width < RectangleEntity.MIN_SIZE || height < RectangleEntity.MIN_SIZE) {
        return null;
      }
      rectPath = new p.Path({
        segments: pts,
        closed: true,
        strokeColor: defaultColor,
        strokeWidth: initialWidth,
        fillColor: null,
        insert: false
      });
    } else {
      if (!fromPt || !toPt) {
        return null;
      }
      width = Math.abs(toPt.x - fromPt.x);
      height = Math.abs(toPt.y - fromPt.y);
      if (width < RectangleEntity.MIN_SIZE || height < RectangleEntity.MIN_SIZE) {
        return null;
      }
      rectPath = new p.Path.Rectangle({
        from: fromPt,
        to: toPt,
        strokeColor: defaultColor,
        strokeWidth: initialWidth,
        fillColor: null,
        insert: false
      });
    }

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

  bakeTransformMatrix() {
    const item = this.paperItem;
    if (!item) return;
    item.applyMatrix = true;
    if (item.matrix && !item.matrix.isIdentity()) {
      const segs = item.segments || [];
      for (let i = 0; i < segs.length; i++) {
        segs[i].point = item.matrix.transform(segs[i].point);
      }
      if (typeof item.matrix.reset === 'function') {
        item.matrix.reset();
      } else {
        item.matrix.set(1, 0, 0, 1, 0, 0);
      }
    }
  }

  get position() {
    this.bakeTransformMatrix();
    return this.paperItem ? this.paperItem.position : null;
  }

  set position(pt) {
    if (!this.paperItem || !pt) return;
    this.bakeTransformMatrix();
    const currentPos = this.paperItem.position;
    if (!currentPos) return;
    this.moveBy(pt.subtract(currentPos));
  }

  moveBy(delta) {
    if (!this.paperItem || !delta) return;
    this.bakeTransformMatrix();
    const segs = this.paperItem.segments;
    if (Array.isArray(segs) && segs.length >= 4) {
      for (let i = 0; i < 4; i++) {
        segs[i].point.set(segs[i].point.x + delta.x, segs[i].point.y + delta.y);
      }
      return;
    }
    this.paperItem.position = this.paperItem.position.add(delta);
  }

  get width() {
    this.bakeTransformMatrix();
    const segs = this.paperItem?.segments;
    if (Array.isArray(segs) && segs.length >= 4) {
      return segs[0].point.getDistance(segs[3].point);
    }
    return this.paperItem?.bounds ? this.paperItem.bounds.width : 0;
  }

  get height() {
    this.bakeTransformMatrix();
    const segs = this.paperItem?.segments;
    if (Array.isArray(segs) && segs.length >= 4) {
      return segs[0].point.getDistance(segs[1].point);
    }
    return this.paperItem?.bounds ? this.paperItem.bounds.height : 0;
  }

  get area() {
    return this.width * this.height;
  }

  get perimeter() {
    return 2 * (this.width + this.height);
  }

  hasValidDimensions() {
    return this.width >= RectangleEntity.MIN_SIZE && this.height >= RectangleEntity.MIN_SIZE;
  }

  isOrthogonalRectangle(tolerance = 1e-3) {
    this.bakeTransformMatrix();
    const segs = this.paperItem?.segments;
    if (!Array.isArray(segs) || segs.length !== 4) return false;
    for (let i = 0; i < 4; i++) {
      if ((segs[i].handleIn && !segs[i].handleIn.isZero()) ||
          (segs[i].handleOut && !segs[i].handleOut.isZero())) {
        return false;
      }
    }
    const p0 = segs[0].point;
    const p1 = segs[1].point;
    const p2 = segs[2].point;
    const p3 = segs[3].point;

    const e01 = p1.subtract(p0);
    const e12 = p2.subtract(p1);
    const e23 = p3.subtract(p2);
    const e30 = p0.subtract(p3);

    const l01 = e01.length;
    const l12 = e12.length;
    const l23 = e23.length;
    const l30 = e30.length;

    if (l01 < RectangleEntity.MIN_SIZE || l12 < RectangleEntity.MIN_SIZE) return false;
    if (Math.abs(l01 - l23) > tolerance || Math.abs(l12 - l30) > tolerance) return false;

    const dot0 = Math.abs(e01.dot(e12)) / (l01 * l12);
    const dot1 = Math.abs(e12.dot(e23)) / (l12 * l23);
    if (dot0 > tolerance || dot1 > tolerance) return false;

    return e01.dot(e23) < 0 && e12.dot(e30) < 0;
  }

  _getSnapshot() {
    this.bakeTransformMatrix();
    const segs = this.paperItem?.segments || [];
    return {
      points: segs.slice(0, 4).map((s) => ({ x: s.point.x, y: s.point.y })),
      closed: true
    };
  }

  _applyOrderedPoints(points) {
    const segs = this.paperItem?.segments;
    if (!Array.isArray(segs) || segs.length < 4 || !Array.isArray(points) || points.length < 4) return;

    const PointCtor = this.paper?.Point || segs[0].point.constructor;
    for (let i = 0; i < 4; i++) {
      segs[i].point = new PointCtor(points[i].x, points[i].y);
      if (segs[i].handleIn) segs[i].handleIn.set(0, 0);
      if (segs[i].handleOut) segs[i].handleOut.set(0, 0);
      segs[i]._changed?.();
    }
    this.paperItem.closed = true;
  }

  beginRectEdit(mode, target, startPt) {
    this.bakeTransformMatrix();
    const segs = this.paperItem?.segments;
    if (!Array.isArray(segs) || segs.length < 4 || !startPt || !this.isOrthogonalRectangle()) return false;

    const startPoints = segs.slice(0, 4).map((s) => s.point.clone());
    const center = startPoints[0].add(startPoints[2]).multiply(0.5);
    const width = startPoints[0].getDistance(startPoints[3]);
    const height = startPoints[0].getDistance(startPoints[1]);

    if (mode === 'edge' && target?.curve) {
      const idx1 = segs.indexOf(target.curve.segment1);
      const idx2 = segs.indexOf(target.curve.segment2);
      if (idx1 < 0 || idx2 < 0) return false;

      const i0 = ((idx1 + 1) % 4) === idx2 ? idx1 : idx2;
      const i1 = (i0 + 1) % 4;
      const opp1 = (i1 + 1) % 4;
      const opp0 = (i0 + 3) % 4;

      const spanVec = startPoints[i0].subtract(startPoints[opp0]);
      const spanLen = spanVec.length;
      if (spanLen < 1e-9) return false;
      const perpVec = startPoints[i1].subtract(startPoints[i0]);
      const perpLen = perpVec.length;

      this._editSession = {
        mode: 'edge',
        startPt: startPt.clone(),
        startPoints,
        i0,
        i1,
        opp0,
        opp1,
        spanLen,
        perpLen,
        perpDir: perpLen > 1e-9 ? perpVec.divide(perpLen) : null,
        normalDir: spanVec.divide(spanLen),
        initialState: this._getSnapshot()
      };
      return true;
    }

    if (mode === 'move') {
      this._editSession = {
        mode: 'move',
        startPt: startPt.clone(),
        startPoints,
        initialState: this._getSnapshot()
      };
      return true;
    }

    if (mode === 'vertex' && target?.segment) {
      const vIdx = segs.indexOf(target.segment);
      if (vIdx < 0 || vIdx > 3) return false;
      const uIdx = (vIdx + 1) % 4;
      const vAdjIdx = (vIdx + 3) % 4;

      this._editSession = {
        mode: 'vertex',
        startPt: startPt.clone(),
        startPoints,
        center,
        width,
        height,
        vIdx,
        uIdx,
        vAdjIdx,
        editedVertexPoint: startPoints[vIdx].clone(),
        oppIdx: (vIdx + 2) % 4,
        initialState: this._getSnapshot()
      };
      return true;
    }

    return false;
  }

  updateRectEdit(pt, options = {}) {
    if (!this._editSession || !pt) return false;

    const { mode, startPt, startPoints } = this._editSession;
    const nextPoints = startPoints.map((p) => p.clone());

    if (mode === 'move') {
      const delta = pt.subtract(startPt);
      this._applyOrderedPoints(
        startPoints.map((p) => p.add(delta))
      );
      return true;
    }

    if (mode === 'edge') {
      const { i0, i1, opp0, opp1, spanLen, perpLen, perpDir, normalDir } = this._editSession;
      const delta = pt.subtract(startPt);
      const proj = delta.dot(normalDir);

      const setCorner = (idx, value) => {
        if (idx >= 0 && idx < 4) nextPoints[idx] = value;
      };

      if (options.isShiftPressed && perpDir && perpLen > 1e-9) {
        const halfSpan = spanLen * 0.5 + proj;
        const halfPerp = perpLen * 0.5;
        const center = startPoints[0].add(startPoints[2]).multiply(0.5);
        const nOff = normalDir.multiply(halfSpan);
        const pOff = perpDir.multiply(halfPerp);

        setCorner(i0, center.add(nOff).add(pOff));
        setCorner(i1, center.add(nOff).subtract(pOff));
        setCorner(opp0, center.subtract(nOff).add(pOff));
        setCorner(opp1, center.subtract(nOff).subtract(pOff));
      } else {
        const newSpan = spanLen + proj;
        const offset = normalDir.multiply(newSpan);

        setCorner(i0, startPoints[opp0].add(offset));
        setCorner(i1, startPoints[opp1].add(offset));
      }
      this._applyOrderedPoints(nextPoints);
      return true;
    }

    if (mode === 'vertex') {
      const { vIdx, uIdx, vAdjIdx, oppIdx } = this._editSession;
      const anchorPt = startPoints[oppIdx];
      const uAxis = startPoints[uIdx].subtract(anchorPt);
      const vAxis = startPoints[vAdjIdx].subtract(anchorPt);
      const uLen = uAxis.length;
      const vLen = vAxis.length;
      if (uLen < 1e-9 || vLen < 1e-9) return false;

      const uDir = uAxis.divide(uLen);
      const vDir = vAxis.divide(vLen);
      const delta = pt.subtract(startPt);
      const targetVertexPt = startPoints[vIdx].add(delta);
      const dragVec = targetVertexPt.subtract(anchorPt);

      if (options.isShiftPressed) {
        const initialDist = Math.max(1e-6, startPoints[vIdx].getDistance(anchorPt));
        const currentDist = targetVertexPt.getDistance(anchorPt);
        const scaleFactor = Math.max(0, currentDist / initialDist);
        const newU = uDir.multiply(uLen * scaleFactor);
        const newV = vDir.multiply(vLen * scaleFactor);

        nextPoints[vIdx] = anchorPt.add(newU).add(newV);
        nextPoints[uIdx] = anchorPt.add(newU);
        nextPoints[vAdjIdx] = anchorPt.add(newV);
        nextPoints[oppIdx] = anchorPt.clone();
        this._editSession.editedVertexPoint = nextPoints[vIdx].clone();
      } else {
        const newU = uDir.multiply(dragVec.dot(uDir));
        const newV = vDir.multiply(dragVec.dot(vDir));

        nextPoints[vIdx] = anchorPt.add(newU).add(newV);
        nextPoints[uIdx] = anchorPt.add(newU);
        nextPoints[vAdjIdx] = anchorPt.add(newV);
        nextPoints[oppIdx] = anchorPt.clone();
        this._editSession.editedVertexPoint = nextPoints[vIdx].clone();
      }

      this._applyOrderedPoints(nextPoints);
      return true;
    }

    return false;
  }

  getEditedVertexPoint() {
    if (!this._editSession || this._editSession.mode !== 'vertex') return null;
    const pt = this._editSession.editedVertexPoint;
    return pt ? pt.clone() : null;
  }

  getInitialRectTransformState() {
    return this._editSession?.initialState || null;
  }

  getRectTransformState() {
    return this._getSnapshot();
  }

  applyTransformState(state) {
    if (!state || !Array.isArray(state.points)) return false;
    this.bakeTransformMatrix();
    const segs = this.paperItem?.segments || [];
    const len = Math.min(segs.length, state.points.length);
    const PointCtor = this.paper?.Point || segs[0]?.point?.constructor;
    for (let i = 0; i < len; i++) {
      segs[i].point = PointCtor ? new PointCtor(state.points[i].x, state.points[i].y) : { x: state.points[i].x, y: state.points[i].y };
      if (segs[i].handleIn) segs[i].handleIn.set(0, 0);
      if (segs[i].handleOut) segs[i].handleOut.set(0, 0);
      segs[i]._changed?.();
    }
    this.paperItem.closed = true;
    return true;
  }

  clearRectEdit() {
    this._editSession = null;
  }

  startTransform() {
    super.startTransform();
    this._initialRectState = this._getSnapshot();
  }

  getInitialTransformState() {
    return this._initialRectState || super.getInitialTransformState();
  }

  getTransformState() {
    return this._getSnapshot();
  }

  endTransform() {
    super.endTransform();
    this._initialRectState = null;
  }

  cancelTransform() {
    if (this._initialRectState) {
      this.applyTransformState(this._initialRectState);
    }
    super.cancelTransform();
    this._initialRectState = null;
  }

  toJSON() {
    const base = super.toJSON();
    return {
      ...base,
      width: this.width,
      height: this.height
    };
  }
}