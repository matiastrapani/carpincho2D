/**
 * entities/RectangleEntity.js
 * Entidad de dominio para rectángulos CAD compuesta sobre paper.Path.Rectangle.
 * Delega geometría de filetes a CornerFilletHelper, edición interactiva a
 * RectangleEditController y descomposición a PathExplodeHelper.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';
import { RectangleGeometryHelper } from './RectangleGeometryHelper.js';
import { CornerFilletHelper } from './geometry/CornerFilletHelper.js';
import { RectangleEditController } from './geometry/RectangleEditController.js';
import { PathExplodeHelper } from './geometry/PathExplodeHelper.js';

export class RectangleEntity extends BaseEntity {
  static MIN_SIZE = 0.005;
  static lastAppliedCornerRadius = 0;

  static _computeArcCenterFromCurve(p, curve) {
    if (!curve || curve.isStraight?.()) return null;
    const p1 = curve.point1;
    const p2 = curve.point2;
    const pMid = curve.getPointAtTime?.(0.5);
    if (!p1 || !p2 || !pMid) return null;

    const ax = p1.x;
    const ay = p1.y;
    const bx = pMid.x;
    const by = pMid.y;
    const cx = p2.x;
    const cy = p2.y;
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(d) < 1e-6) return null;

    const aSq = ax * ax + ay * ay;
    const bSq = bx * bx + by * by;
    const cSq = cx * cx + cy * cy;
    const ux = (aSq * (by - cy) + bSq * (cy - ay) + cSq * (ay - by)) / d;
    const uy = (aSq * (cx - bx) + bSq * (ax - cx) + cSq * (bx - ax)) / d;
    const center = new p.Point(ux, uy);
    return Number.isFinite(center.x) && Number.isFinite(center.y) ? center : null;
  }

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'rectangle' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < 4) {
      throw new Error('RectangleEntity requiere un paper.Path con al menos 4 segmentos.');
    }

    this.paperItem.applyMatrix = true;
    this.paperItem.closed = true;

    const data = this.paperItem.data;
    if (!Array.isArray(data.corners) || data.corners.length < 4) {
      const rawPts = Array.isArray(options.corners) && options.corners.length >= 4
        ? options.corners
        : this.paperItem.segments.slice(0, 4).map((s) => s.point);
      data.corners = RectangleGeometryHelper.normalizeCorners(rawPts, this.paper?.Point);
    } else {
      data.corners = RectangleGeometryHelper.normalizeCorners(data.corners, this.paper?.Point);
    }
    data.cornerRadii = CornerFilletHelper.normalizeRadii(options.cornerRadii || data.cornerRadii, 4);
    if (!Number.isFinite(data.localWidth) || data.localWidth < RectangleEntity.MIN_SIZE) {
      data.localWidth = data.corners[0].getDistance(data.corners[3]);
    }
    if (!Number.isFinite(data.localHeight) || data.localHeight < RectangleEntity.MIN_SIZE) {
      data.localHeight = data.corners[0].getDistance(data.corners[1]);
    }

    this._initialRectState = null;
    this.hasCreatedInSession = false;
    this._selectedCorners = new Set();
    this._editController = new RectangleEditController(this);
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
      if (width < RectangleEntity.MIN_SIZE || height < RectangleEntity.MIN_SIZE) return null;

      rectPath = new p.Path({
        segments: pts,
        closed: true,
        strokeColor: defaultColor,
        strokeWidth: initialWidth,
        fillColor: null,
        insert: false
      });
    } else {
      if (!fromPt || !toPt) return null;
      width = Math.abs(toPt.x - fromPt.x);
      height = Math.abs(toPt.y - fromPt.y);
      if (width < RectangleEntity.MIN_SIZE || height < RectangleEntity.MIN_SIZE) return null;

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
      height,
      localWidth: width,
      localHeight: height,
      corners: rectPath.segments.slice(0, 4).map((s) => ({ x: s.point.x, y: s.point.y })),
      cornerRadii: CornerFilletHelper.normalizeRadii(options.cornerRadii, 4)
    };

    const entity = new RectangleEntity(rectPath, options);
    if (CornerFilletHelper.hasAnyRadius(entity.cornerRadii, 4)) {
      entity._rebuildGeometry();
    }
    return entity;
  }

  bakeTransformMatrix() {
    const item = this.paperItem;
    if (!item) return;
    item.applyMatrix = true;
    if (item.matrix && !item.matrix.isIdentity()) {
      const corners = this._getCorners();
      if (corners.length === 4) {
        this.paperItem.data.corners = corners.map((pt) => item.matrix.transform(pt));
      }
      const segs = item.segments || [];
      for (let i = 0; i < segs.length; i++) {
        segs[i].point = item.matrix.transform(segs[i].point);
        if (segs[i].handleIn && !segs[i].handleIn.isZero()) {
          segs[i].handleIn = item.matrix.transform(segs[i].point.add(segs[i].handleIn)).subtract(segs[i].point);
        }
        if (segs[i].handleOut && !segs[i].handleOut.isZero()) {
          segs[i].handleOut = item.matrix.transform(segs[i].point.add(segs[i].handleOut)).subtract(segs[i].point);
        }
      }
      if (typeof item.matrix.reset === 'function') {
        item.matrix.reset();
      } else {
        item.matrix.set(1, 0, 0, 1, 0, 0);
      }
    }
  }

  _getCorners() {
    const data = this.paperItem?.data;
    const PointCtor = this.paper?.Point || this.paperItem?.position?.constructor;
    if (Array.isArray(data?.corners) && data.corners.length >= 4) {
      return data.corners.slice(0, 4).map((pt) => (PointCtor ? new PointCtor(pt.x, pt.y) : pt));
    }
    const segs = this.paperItem?.segments || [];
    if (segs.length >= 4) {
      const fallback = RectangleGeometryHelper.normalizeCorners(segs.slice(0, 4).map((s) => s.point), PointCtor);
      if (data) data.corners = fallback;
      return fallback;
    }
    return [];
  }

  get corners() {
    if (!this.paperItem) return [];
    this.bakeTransformMatrix();
    return this._getCorners();
  }

  get cornerRadii() {
    return CornerFilletHelper.normalizeRadii(this.paperItem?.data?.cornerRadii, 4);
  }

  get effectiveCornerRadii() {
    const corners = this.corners;
    const affine = this._resolveAffineFrame();
    return CornerFilletHelper.computeEffectiveRadii(
      affine ? affine.localCorners : corners,
      this.cornerRadii,
      { closed: true }
    );
  }

  _resolveAffineFrame(PointCtor = null) {
    const corners = this._getCorners();
    if (CornerFilletHelper.isOrthogonalQuad(corners)) return null;
    return CornerFilletHelper.resolveQuadLocalFrame(
      corners,
      {
        width: this.paperItem?.data?.localWidth,
        height: this.paperItem?.data?.localHeight
      },
      PointCtor || this.paper?.Point || this.paperItem?.position?.constructor
    );
  }

  hasRoundedCorners() {
    return CornerFilletHelper.hasAnyRadius(this.effectiveCornerRadii, 4);
  }

  getSegmentCornerIndex(seg) {
    if (!seg || !this.paperItem) return -1;
    const tagged = Number.isInteger(seg._cornerIndex) ? seg._cornerIndex : seg._rectCornerIndex;
    if (Number.isInteger(tagged) && tagged >= 0 && tagged < 4) return tagged;

    const segs = this.paperItem.segments || [];
    const rawIdx = segs.indexOf(seg);
    if (rawIdx < 0) return -1;
    if (segs.length === 4) return rawIdx;

    const corners = this._getCorners();
    let bestIdx = -1;
    let bestDist = Infinity;
    corners.forEach((pt, idx) => {
      const d = pt.getDistance(seg.point);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  getRepresentativeSegmentForCorner(cornerIdx) {
    const segs = this.paperItem?.segments || [];
    if (segs.length === 0) return null;
    const idx = ((cornerIdx % 4) + 4) % 4;
    const byTag = segs.find((s) => (s._cornerIndex ?? s._rectCornerIndex) === idx);
    return byTag || segs[idx] || segs[0] || null;
  }

  get selectedCorners() {
    return Array.from(this._selectedCorners).sort((a, b) => a - b);
  }

  setSelectedCorners(indices, service = null) {
    this._selectedCorners.clear();
    (indices || []).forEach((idx) => {
      if (Number.isInteger(idx) && idx >= 0 && idx < 4) this._selectedCorners.add(idx);
    });
    if (this.paperItem?.data) {
      this.paperItem.data._rectSelectedCornerIndices = this.selectedCorners;
      if (service) this.paperItem.data.service = service;
    }
    this._syncSelectedSegmentsWithService(service || this.paperItem?.data?.service || null);
  }

  _syncSelectedSegmentsWithService(service = null) {
    const targetService = service || this.paperItem?.data?.service || null;
    if (!targetService || !Array.isArray(targetService.selectedSegments) || !this.paperItem) return;
    const keptOtherSegs = targetService.selectedSegments.filter((s) => s && s.path && s.path !== this.paperItem);
    const mappedSegs = this.selectedCorners
      .map((c) => this.getRepresentativeSegmentForCorner(c))
      .filter(Boolean);
    targetService.selectedSegments = [...keptOtherSegs, ...mappedSegs];
    if (Array.isArray(targetService.selectedHandles)) {
      targetService.selectedHandles = targetService.selectedHandles.filter((h) => h?.segment?.path !== this.paperItem);
    }
  }

  _rebuildGeometry() {
    if (!this.paperItem) return;
    const service = this.paperItem.data?.service || null;
    const prevSegs = Array.isArray(this.paperItem.segments) ? [...this.paperItem.segments] : [];
    const selectedCornerIndices = new Set(this._selectedCorners);
    if (Array.isArray(this.paperItem.data?._rectSelectedCornerIndices)) {
      this.paperItem.data._rectSelectedCornerIndices.forEach((c) => {
        if (Number.isInteger(c) && c >= 0 && c < 4) selectedCornerIndices.add(c);
      });
    }
    if (service && Array.isArray(service.selectedSegments) && prevSegs.length >= 4) {
      prevSegs.forEach((oldSeg) => {
        if (oldSeg && service.selectedSegments.includes(oldSeg)) {
          const c = this.getSegmentCornerIndex(oldSeg);
          if (c >= 0 && c < 4) selectedCornerIndices.add(c);
        }
      });
    }

    const corners = this._getCorners();
    if (corners.length < 4) return;
    const radii = this.cornerRadii;
    this.paperItem.data.corners = corners;
    this.paperItem.data.cornerRadii = radii;
    this.paperItem.data.width = corners[0].getDistance(corners[3]);
    this.paperItem.data.height = corners[0].getDistance(corners[1]);

    CornerFilletHelper.rebuildFilletedPaperPath(this.paperItem, corners, radii, {
      closed: true,
      paperInst: this.paper,
      affineFrame: this._resolveAffineFrame()
    });

    this._selectedCorners = selectedCornerIndices;
    this.paperItem.data._rectSelectedCornerIndices = this.selectedCorners;
    if (service && selectedCornerIndices.size > 0) {
      this._syncSelectedSegmentsWithService(service);
    }
  }

  get position() {
    this.bakeTransformMatrix();
    const corners = this._getCorners();
    if (corners.length === 4) return corners[0].add(corners[2]).multiply(0.5);
    return this.paperItem ? this.paperItem.position : null;
  }

  set position(pt) {
    if (!this.paperItem || !pt) return;
    this.bakeTransformMatrix();
    const currentPos = this.position;
    if (currentPos) this.moveBy(pt.subtract(currentPos));
  }

  moveBy(delta) {
    if (!this.paperItem || !delta) return;
    this.bakeTransformMatrix();
    const corners = this._getCorners();
    if (corners.length === 4) {
      this.paperItem.data.corners = corners.map((p) => p.add(delta));
      this._rebuildGeometry();
      return;
    }
    this.paperItem.position = this.paperItem.position.add(delta);
  }

  rotate(angle, center) {
    if (!this.paperItem || !Number.isFinite(angle)) return;
    this.bakeTransformMatrix();
    const pivot = center || this.position;
    if (!pivot) return;
    const corners = this._getCorners();
    if (corners.length === 4) {
      this.paperItem.data.corners = corners.map((p) => p.rotate(angle, pivot));
      this._rebuildGeometry();
      return;
    }
    this.paperItem.rotate(angle, pivot);
    this.bakeTransformMatrix();
  }

  mirror(spec) {
    if (!spec || !this.paperItem) return;
    const Ctor = this.paper?.Point || this.paperItem.position?.constructor || null;
    const mirrorPt = (pt) => {
      if (spec.mode === 'central') {
        return new Ctor(2 * spec.center.x - pt.x, 2 * spec.center.y - pt.y);
      }
      const vx = pt.x - spec.origin.x;
      const vy = pt.y - spec.origin.y;
      const dot = vx * spec.ux + vy * spec.uy;
      return new Ctor(
        spec.origin.x + 2 * dot * spec.ux - vx,
        spec.origin.y + 2 * dot * spec.uy - vy
      );
    };

    const oldCorners = this._getCorners();
    if (oldCorners.length < 4) return;
    const mirroredCorners = oldCorners.map(mirrorPt);
    const oldRadii = this.cornerRadii;

    if (spec.mode === 'axial') {
      this.paperItem.data.corners = [mirroredCorners[0], mirroredCorners[3], mirroredCorners[2], mirroredCorners[1]];
      this.paperItem.data.cornerRadii = [oldRadii[0], oldRadii[3], oldRadii[2], oldRadii[1]];
    } else {
      this.paperItem.data.corners = mirroredCorners;
      this.paperItem.data.cornerRadii = [...oldRadii];
    }
    this._rebuildGeometry();
  }

  scale(factor, basePoint) {
    if (!basePoint || !this.paperItem || !Number.isFinite(factor) || Math.abs(factor) < 1e-6) return;
    const Ctor = this.paper?.Point || this.paperItem.position?.constructor || null;
    const oldCorners = this._getCorners();
    if (oldCorners.length < 4) return;
    this.paperItem.data.corners = oldCorners.map((pt) => new Ctor(
      basePoint.x + (pt.x - basePoint.x) * factor,
      basePoint.y + (pt.y - basePoint.y) * factor
    ));
    const absFactor = Math.abs(factor);
    this.paperItem.data.cornerRadii = this.cornerRadii.map((r) => r * absFactor);
    if (Number.isFinite(this.paperItem.data.localWidth)) {
      this.paperItem.data.localWidth *= absFactor;
    }
    if (Number.isFinite(this.paperItem.data.localHeight)) {
      this.paperItem.data.localHeight *= absFactor;
    }
    this._rebuildGeometry();
  }

  scaleNU(factor1, factor2, frame) {
    if (!frame || !this.paperItem || !Number.isFinite(factor1) || !Number.isFinite(factor2)) return;
    if (Math.abs(factor1) < 1e-6 || Math.abs(factor2) < 1e-6) return;
    const Ctor = this.paper?.Point || this.paperItem.position?.constructor || null;
    const oldCorners = this._getCorners();
    if (oldCorners.length < 4) return;

    const transformPt = (pt) => {
      const dx = pt.x - frame.origin.x;
      const dy = pt.y - frame.origin.y;
      const u = dx * frame.ux + dy * frame.uy;
      const v = dx * frame.vx + dy * frame.vy;
      const su = u * factor1;
      const sv = v * factor2;
      return new Ctor(
        frame.origin.x + su * frame.ux + sv * frame.vx,
        frame.origin.y + su * frame.uy + sv * frame.vy
      );
    };

    const nextCorners = oldCorners.map(transformPt);
    const negativeFlip = (factor1 < 0) !== (factor2 < 0);
    const oldRadii = this.cornerRadii;
    const isUniform = Math.abs(Math.abs(factor1) - Math.abs(factor2)) <= 1e-6;
    const radiusScale = isUniform ? Math.abs(factor1) : 1;

    const makePt = (pt) => (Ctor ? new Ctor(pt.x, pt.y) : pt);

    if (negativeFlip) {
      this.paperItem.data.corners = [
        makePt(nextCorners[0]),
        makePt(nextCorners[3]),
        makePt(nextCorners[2]),
        makePt(nextCorners[1])
      ];
      const prevLocalW = this.paperItem.data.localWidth;
      this.paperItem.data.localWidth = this.paperItem.data.localHeight;
      this.paperItem.data.localHeight = prevLocalW;
      this.paperItem.data.cornerRadii = [
        oldRadii[0] * radiusScale,
        oldRadii[3] * radiusScale,
        oldRadii[2] * radiusScale,
        oldRadii[1] * radiusScale
      ];
    } else {
      this.paperItem.data.corners = nextCorners.map(makePt);
      this.paperItem.data.cornerRadii = oldRadii.map((r) => r * radiusScale);
    }
    this._rebuildGeometry();
  }

  get width() {
    this.bakeTransformMatrix();
    const corners = this._getCorners();
    return corners.length === 4 ? corners[0].getDistance(corners[3]) : (this.paperItem?.bounds?.width || 0);
  }

  get height() {
    this.bakeTransformMatrix();
    const corners = this._getCorners();
    return corners.length === 4 ? corners[0].getDistance(corners[1]) : (this.paperItem?.bounds?.height || 0);
  }

  get area() {
    return this.width * this.height;
  }

  get perimeter() {
    if (this.hasRoundedCorners() && Number.isFinite(this.paperItem?.length)) {
      return this.paperItem.length;
    }
    return 2 * (this.width + this.height);
  }

  hasValidDimensions() {
    return this.width >= RectangleEntity.MIN_SIZE && this.height >= RectangleEntity.MIN_SIZE;
  }

  isAffineRectangle(tolerance = 1e-2) {
    this.bakeTransformMatrix();
    const corners = this._getCorners();
    if (corners.length !== 4) return false;
    const [p0, p1, p2, p3] = corners;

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

    const cross = Math.abs(e01.x * e12.y - e01.y * e12.x);
    if (cross <= 1e-6) return false;

    return e01.dot(e23) < 0 && e12.dot(e30) < 0;
  }

  isOrthogonalRectangle(tolerance = 1e-3) {
    if (!this.isAffineRectangle(tolerance)) return false;
    return CornerFilletHelper.isOrthogonalQuad(this._getCorners(), tolerance);
  }

  hasIsotropicCorners(tolerance = 1e-3) {
    if (!this.isOrthogonalRectangle(tolerance)) return false;
    const corners = this._getCorners();
    const worldW = corners[0].getDistance(corners[3]);
    const worldH = corners[0].getDistance(corners[1]);
    const localW = this.paperItem?.data?.localWidth || worldW;
    const localH = this.paperItem?.data?.localHeight || worldH;
    if (localW < RectangleEntity.MIN_SIZE || localH < RectangleEntity.MIN_SIZE) return true;
    const sx = worldW / localW;
    const sy = worldH / localH;
    return Math.abs(sx - sy) <= tolerance * Math.max(1, sx, sy);
  }

  _getSnapshot() {
    this.bakeTransformMatrix();
    const corners = this._getCorners();
    return {
      points: corners.slice(0, 4).map((p) => ({ x: p.x, y: p.y })),
      cornerRadii: this.cornerRadii,
      localWidth: this.paperItem?.data?.localWidth,
      localHeight: this.paperItem?.data?.localHeight,
      closed: true
    };
  }

  _applyOrderedPoints(points) {
    if (!Array.isArray(points) || points.length < 4) return;
    const PointCtor = this.paper?.Point || this.paperItem?.position?.constructor;
    const normalized = RectangleGeometryHelper.normalizeCorners(points, PointCtor);
    this.paperItem.data.corners = normalized;
    if (CornerFilletHelper.isOrthogonalQuad(normalized)) {
      this.paperItem.data.localWidth = normalized[0].getDistance(normalized[3]);
      this.paperItem.data.localHeight = normalized[0].getDistance(normalized[1]);
    }
    this._rebuildGeometry();
  }

  // --- Delegación a RectangleEditController ---

  getCornerRadiusGrips(zoom = 1) {
    return this._editController.getCornerRadiusGrips(zoom);
  }

  beginCornerRadiusEdit(cornerIndex) {
    this._editController.beginCornerRadiusEdit(cornerIndex);
  }

  updateCornerRadiusEdit(dragPt, options) {
    return this._editController.updateCornerRadiusEdit(dragPt, options);
  }

  endCornerRadiusEdit(shouldCommit = true) {
    return this._editController.endCornerRadiusEdit(shouldCommit, (finalRadius) => {
      RectangleEntity.lastAppliedCornerRadius = finalRadius;
    });
  }

  cancelCornerRadiusEdit() {
    this._editController.cancelCornerRadiusEdit();
  }

  applyLastCornerRadius(cornerIndex, options) {
    return this._editController.applyLastCornerRadius(
      cornerIndex,
      RectangleEntity.lastAppliedCornerRadius,
      options
    );
  }

  beginRectEdit(mode, target, startPt) {
    return this._editController.beginRectEdit(mode, target, startPt);
  }

  updateRectEdit(pt, options) {
    return this._editController.updateRectEdit(pt, options);
  }

  getEditedVertexPoint() {
    return this._editController.getEditedVertexPoint();
  }

  getInitialRectTransformState() {
    return this._editController.getInitialRectTransformState();
  }

  getRectTransformState() {
    return this._getSnapshot();
  }

  clearRectEdit() {
    this._editController.clearRectEdit();
  }

  renderEditOverlay(controlHandlesGroup, options) {
    return this._editController.renderEditOverlay(controlHandlesGroup, options);
  }

  // --- Transformaciones de entidad completa ---

  applyTransformState(state) {
    if (!state || !Array.isArray(state.points)) return false;
    this.bakeTransformMatrix();
    const PointCtor = this.paper?.Point || this.paperItem?.position?.constructor;
    this.paperItem.data.corners = state.points.slice(0, 4).map((pt) => (PointCtor ? new PointCtor(pt.x, pt.y) : pt));
    if (Array.isArray(state.cornerRadii)) {
      this.paperItem.data.cornerRadii = CornerFilletHelper.normalizeRadii(state.cornerRadii, 4);
    }
    if (Number.isFinite(state.localWidth) && state.localWidth > 0) {
      this.paperItem.data.localWidth = state.localWidth;
    }
    if (Number.isFinite(state.localHeight) && state.localHeight > 0) {
      this.paperItem.data.localHeight = state.localHeight;
    }
    this._rebuildGeometry();
    return true;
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

  // --- OSNAP ---

  getOsnapCandidates({
    paperInst,
    snapFilters,
    isEditing = false,
    draggedPath = null,
    draggedSegment = null,
    ignoreEntities = [],
    ignoreSegments = [],
    isDynamicCurve = () => false,
    isSelfPoint = () => false,
    mousePoint,
    snapRadius
  }) {
    const path = this.paperItem;
    if (!path || !Array.isArray(path.segments) || path.segments.length < 4) return [];
    if (draggedPath && path === draggedPath) return [];
    if (Array.isArray(ignoreEntities) && ignoreEntities.some((ig) => (ig?.paperItem || ig) === path)) {
      return [];
    }

    const candidates = [];
    const corners = this.corners;
    const ignoredCorners = new Set(
      (ignoreSegments || [])
        .filter((s) => s?.path === path)
        .map((s) => this.getSegmentCornerIndex(s))
        .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < 4)
    );
    if (draggedSegment?.path === path) {
      const dragIdx = this.getSegmentCornerIndex(draggedSegment);
      if (Number.isInteger(dragIdx) && dragIdx >= 0 && dragIdx < 4) {
        ignoredCorners.add(dragIdx);
      }
    }
    const editSession = this._editController?.activeSession;
    if (editSession) {
      if (editSession.mode === 'vertex' && Number.isInteger(editSession.vIdx)) {
        ignoredCorners.add(editSession.vIdx);
      } else if (editSession.mode === 'edge') {
        if (Number.isInteger(editSession.i0)) ignoredCorners.add(editSession.i0);
        if (Number.isInteger(editSession.i1)) ignoredCorners.add(editSession.i1);
      } else if (editSession.mode === 'move') {
        [0, 1, 2, 3].forEach((idx) => ignoredCorners.add(idx));
      }
    }

    if (snapFilters.endpoint) {
      if (isEditing && corners.length === 4) {
        corners.forEach((cornerPt, cIdx) => {
          if (!cornerPt || ignoredCorners.has(cIdx) || isSelfPoint(cornerPt)) return;
          const dist = cornerPt.getDistance(mousePoint);
          if (dist <= snapRadius) {
            candidates.push({ point: cornerPt.clone(), type: 'endpoint', entity: path, dist, priority: 1 });
          }
        });
      } else {
        path.segments.forEach((seg) => {
          const segCornerIdx = this.getSegmentCornerIndex(seg);
          if ((draggedPath && path === draggedPath && seg === draggedSegment) || ignoreSegments.includes(seg) || ignoredCorners.has(segCornerIdx) || isSelfPoint(seg.point)) return;
          const dist = seg.point.getDistance(mousePoint);
          if (dist <= snapRadius) {
            candidates.push({ point: seg.point.clone(), type: 'endpoint', entity: path, dist, priority: 1 });
          }
        });
      }
    }

    if (snapFilters.midpoint) {
      if (isEditing && corners.length === 4) {
        for (let e = 0; e < 4; e++) {
          if (ignoredCorners.has(e) || ignoredCorners.has((e + 1) % 4)) continue;
          const mid = corners[e].add(corners[(e + 1) % 4]).multiply(0.5);
          if (!isSelfPoint(mid)) {
            const dist = mid.getDistance(mousePoint);
            if (dist <= snapRadius) {
              candidates.push({ point: mid, type: 'midpoint', entity: path, dist, priority: 2 });
            }
          }
        }
      } else if (Array.isArray(path.curves)) {
        path.curves.forEach((curve) => {
          if (!curve || curve.length <= 0 || isDynamicCurve(curve)) return;
          const mid = curve.getPointAt(curve.length * 0.5);
          if (mid && !isSelfPoint(mid)) {
            const dist = mid.getDistance(mousePoint);
            if (dist <= snapRadius) {
              candidates.push({ point: mid, type: 'midpoint', entity: path, dist, priority: 2 });
            }
          }
        });
      }
    }

    if (snapFilters.center) {
      const hasAnyIgnoredSeg =
        (draggedSegment && path.segments.includes(draggedSegment)) ||
        path.segments.some((seg) => ignoreSegments.includes(seg));

      if (!hasAnyIgnoredSeg) {
        if (!isEditing && Array.isArray(path.curves) && paperInst) {
          path.curves.forEach((curve) => {
            if (!curve || curve.isStraight?.() || isDynamicCurve(curve)) return;
            const arcCenter = RectangleEntity._computeArcCenterFromCurve(paperInst, curve);
            if (!arcCenter || isSelfPoint(arcCenter)) return;
            const distToCenter = arcCenter.getDistance(mousePoint);
            if (distToCenter <= snapRadius) {
              candidates.push({ point: arcCenter, type: 'center', entity: path, dist: distToCenter, priority: 0 });
            } else {
              const nearOnArc = curve.getNearestPoint?.(mousePoint);
              const distToArc = nearOnArc ? nearOnArc.getDistance(mousePoint) : Infinity;
              if (distToArc <= snapRadius) {
                candidates.push({ point: arcCenter, type: 'center', entity: path, dist: distToArc, priority: 3 });
              }
            }
          });
        }

        const center = this.position;
        if (center && !isSelfPoint(center)) {
          const distToCenter = center.getDistance(mousePoint);
          if (distToCenter <= snapRadius) {
            candidates.push({ point: center.clone(), type: 'center', entity: path, dist: distToCenter, priority: 0 });
          } else {
            const edgePt = path.getNearestPoint(mousePoint);
            const distToEdge = edgePt ? edgePt.getDistance(mousePoint) : Infinity;
            if (distToEdge <= snapRadius) {
              candidates.push({ point: center.clone(), type: 'center', entity: path, dist: distToEdge, priority: 3 });
            }
          }
        }
      }
    }

    return candidates;
  }

  // --- Descomposición (Explode) ---

  explode(options = {}) {
    return PathExplodeHelper.explodePaperPath(this, {
      ...options,
      preferCircularArcs: this.hasIsotropicCorners()
    });
  }

  toPolyCurveSubCurves() {
    const p = this.paper;
    if (!p || !this.paperItem) return [];
    const pieces = this.explode({ paper: p });
    if (!Array.isArray(pieces) || pieces.length === 0) {
      return super.toPolyCurveSubCurves();
    }
    const subCurves = [];
    pieces.forEach((piece) => {
      const subs = piece.toPolyCurveSubCurves?.() || [];
      subCurves.push(...subs);
      piece.paperItem?.remove?.();
    });
    return subCurves.length > 0 ? subCurves : super.toPolyCurveSubCurves();
  }

  toJSON() {
    const base = super.toJSON();
    return {
      ...base,
      corners: this.corners.map((pt) => ({ x: pt.x, y: pt.y })),
      width: this.width,
      height: this.height,
      cornerRadii: this.cornerRadii
    };
  }
}