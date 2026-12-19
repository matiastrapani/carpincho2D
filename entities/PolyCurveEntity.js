/**
 * entities/PolyCurveEntity.js
 * Entidad de dominio compuesta sobre paper.Path formada por una cadena continua
 * de sub-tramos heterogéneos (líneas, arcos, elipses, splines, béziers, etc.).
 */

import { BaseEntity } from './BaseEntity.js';
import { LineEntity } from './LineEntity.js';
import { ArcEntity } from './ArcEntity.js';
import { EllipticalArcEntity } from './EllipticalArcEntity.js';
import { PolylineEntity } from './PolylineEntity.js';
import { SplineEntity } from './SplineEntity.js';
import { BezierEntity } from './BezierEntity.js';
import { BSplineEntity } from './BSplineEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

const JOIN_EPSILON = 1e-3;

function clonePointLike(p, pt) {
  if (!pt) return null;
  const PointCtor = p?.Point || pt.constructor;
  return new PointCtor(pt.x, pt.y);
}

export class PolyCurveEntity extends BaseEntity {
  static MIN_SEGMENTS = 2;

  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'polycurve' });

    if (!Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < PolyCurveEntity.MIN_SEGMENTS) {
      throw new Error(`PolyCurveEntity requiere al menos ${PolyCurveEntity.MIN_SEGMENTS} segmentos.`);
    }

    this.paperItem.data.isPolyCurve = true;
    if (!Array.isArray(this.paperItem.data.subCurves)) {
      this.paperItem.data.subCurves = this._inferDefaultSubCurves();
    }
    this._initialSegmentsSnapshot = null;
  }

  static create(subCurves = [], options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('PolyCurveEntity.create requiere options.paper.');
    }
    if (!Array.isArray(subCurves) || subCurves.length === 0) {
      return null;
    }

    const mergedSegments = [];
    const normalizedMeta = [];

    for (let i = 0; i < subCurves.length; i++) {
      const sub = subCurves[i];
      const segs = Array.isArray(sub?.segments) ? sub.segments : [];
      if (segs.length < 2) continue;

      if (mergedSegments.length === 0) {
        const startIdx = 0;
        segs.forEach((s) => {
          mergedSegments.push(new p.Segment(
            clonePointLike(p, s.point),
            clonePointLike(p, s.handleIn),
            clonePointLike(p, s.handleOut)
          ));
        });
        normalizedMeta.push({
          domainType: sub.domainType || 'bezier',
          segmentStart: startIdx,
          segmentCount: segs.length,
          params: sub.params ? { ...sub.params } : {}
        });
      } else {
        const lastMerged = mergedSegments[mergedSegments.length - 1];
        const firstNew = segs[0];
        const startIdx = mergedSegments.length - 1;

        if (firstNew.handleOut) {
          lastMerged.handleOut = clonePointLike(p, firstNew.handleOut);
        }

        for (let k = 1; k < segs.length; k++) {
          const s = segs[k];
          mergedSegments.push(new p.Segment(
            clonePointLike(p, s.point),
            clonePointLike(p, s.handleIn),
            clonePointLike(p, s.handleOut)
          ));
        }

        normalizedMeta.push({
          domainType: sub.domainType || 'bezier',
          segmentStart: startIdx,
          segmentCount: segs.length,
          params: sub.params ? { ...sub.params } : {}
        });
      }
    }

    if (mergedSegments.length < PolyCurveEntity.MIN_SEGMENTS) {
      return null;
    }

    let isClosed = Boolean(options.closed);
    if (mergedSegments.length >= 3) {
      const firstSeg = mergedSegments[0];
      const lastSeg = mergedSegments[mergedSegments.length - 1];
      if (firstSeg.point.getDistance(lastSeg.point) <= JOIN_EPSILON) {
        if (lastSeg.handleIn) {
          firstSeg.handleIn = lastSeg.handleIn.clone();
        }
        mergedSegments.pop();
        isClosed = true;
      }
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const path = new p.Path({
      segments: mergedSegments,
      closed: isClosed,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    path.data = {
      isPolyCurve: true,
      subCurves: normalizedMeta,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    return new PolyCurveEntity(path, options);
  }

  _inferDefaultSubCurves() {
    const curves = this.paperItem?.curves || [];
    return curves.map((c, idx) => ({
      domainType: c.isStraight() ? 'line' : 'bezier',
      segmentStart: idx,
      segmentCount: 2,
      params: {}
    }));
  }

  get subCurves() {
    return Array.isArray(this.paperItem?.data?.subCurves) ? this.paperItem.data.subCurves : [];
  }

  get subCurveCount() {
    return this.subCurves.length;
  }

  get closed() {
    return Boolean(this.paperItem?.closed);
  }

  set closed(value) {
    if (this.paperItem) {
      this.paperItem.closed = Boolean(value);
    }
  }

  get length() {
    return this.paperItem?.length || 0;
  }

  isEditable() {
    return false;
  }

  hasParametricGrips() {
    return false;
  }

  get replacesDefaultOsnap() {
    return false;
  }

  getEditModeSummary() {
    const label = this.name || 'Policurva';
    return `${label} (${this.subCurveCount} tramos)`;
  }

  _extractSubCurveSegments(sub) {
    const allSegs = this.paperItem?.segments || [];
    const total = allSegs.length;
    if (total < 2) return [];

    const out = [];
    for (let i = 0; i < sub.segmentCount; i++) {
      const idx = (sub.segmentStart + i) % total;
      const seg = allSegs[idx];
      if (!seg) continue;
      const isFirst = i === 0;
      const isLast = i === sub.segmentCount - 1;
      out.push({
        point: seg.point.clone(),
        handleIn: isFirst ? null : (seg.handleIn ? seg.handleIn.clone() : null),
        handleOut: isLast ? null : (seg.handleOut ? seg.handleOut.clone() : null)
      });
    }
    return out;
  }

  _copyStylesToChild(childItem, styleOptions = {}) {
    if (!childItem || !this.paperItem) return;
    const targetLayerId = styleOptions.layerId ?? this.layerId;
    childItem.data = {
      ...(childItem.data || {}),
      layerId: String(targetLayerId),
      colorByLayer: this.data?.colorByLayer ?? true,
      opacityByLayer: this.data?.opacityByLayer ?? true,
      widthByLayer: this.data?.widthByLayer ?? true,
      isDynamicStroke: this.data?.isDynamicStroke ?? true,
      baseStrokeWidth: this.data?.baseStrokeWidth ?? 1,
      origStrokeColor: this.data?.origStrokeColor ?? null,
      origFillColor: this.data?.origFillColor ?? null,
      origStrokeWidth: this.data?.origStrokeWidth ?? this.paperItem.strokeWidth
    };
    if (this.paperItem.strokeColor) childItem.strokeColor = this.paperItem.strokeColor.clone();
    if (this.paperItem.fillColor) childItem.fillColor = this.paperItem.fillColor.clone();
    childItem.strokeWidth = this.paperItem.strokeWidth;
    childItem.opacity = this.paperItem.opacity;
    if (Array.isArray(this.paperItem.dashArray) && this.paperItem.dashArray.length > 0) {
      childItem.dashArray = [...this.paperItem.dashArray];
    }
  }

  explode(options = {}) {
    const p = options.paper || this.paper;
    if (!p || !this.paperItem) return null;

    const baseOpts = {
      paper: p,
      layerManager: options.layerManager || this.layerManager,
      layerId: options.layerId ?? this.layerId,
      isDynamic: this.data?.isDynamicStroke ?? true,
      baseWidth: this.data?.baseStrokeWidth ?? 1
    };

    const created = [];
    for (const sub of this.subCurves) {
      const segs = this._extractSubCurveSegments(sub);
      if (segs.length < 2) continue;

      let domainEntity = null;

      if (sub.domainType === 'line') {
        if (segs.length === 2) {
          domainEntity = LineEntity.create(segs[0].point, segs[1].point, baseOpts);
        } else {
          domainEntity = PolylineEntity.create(segs.map((s) => s.point), baseOpts);
        }
      } else if (
        sub.domainType === 'arc' &&
        sub.params?.center &&
        Number.isFinite(sub.params?.radius)
      ) {
        const c = clonePointLike(p, sub.params.center);
        domainEntity = ArcEntity.create(
          c,
          sub.params.radius,
          sub.params.startAngle ?? 0,
          sub.params.endAngle ?? 90,
          { ...baseOpts, anticlockwise: Boolean(sub.params.anticlockwise) }
        );
      } else if (sub.domainType === 'arc' && segs.length >= 2) {
        const pStart = segs[0].point;
        const pEnd = segs[segs.length - 1].point;
        const tempArcPath = new p.Path({
          segments: segs.map((s) => new p.Segment(s.point, s.handleIn, s.handleOut)),
          insert: false
        });
        const pMid = tempArcPath.length > 0 ? tempArcPath.getPointAt(tempArcPath.length * 0.5) : null;
        tempArcPath.remove();

        if (pMid) {
          domainEntity = ArcEntity.createFromThreePoints(pStart, pMid, pEnd, baseOpts);
        }
      } else if (sub.domainType === 'elliptical_arc' && sub.params?.center && Number.isFinite(sub.params?.radiusX) && Number.isFinite(sub.params?.radiusY)) {
        const c = clonePointLike(p, sub.params.center);
        domainEntity = EllipticalArcEntity.create(
          c,
          sub.params.radiusX,
          sub.params.radiusY,
          sub.params.rotationAngle || 0,
          sub.params.startAngle ?? 0,
          sub.params.endAngle ?? 90,
          { ...baseOpts, anticlockwise: Boolean(sub.params.anticlockwise) }
        );
      } else if (sub.domainType === 'spline') {
        domainEntity = SplineEntity.create(segs.map((s) => s.point), baseOpts);
      } else if (sub.domainType === 'bspline' && Array.isArray(sub.params?.controlPoints)) {
        domainEntity = BSplineEntity.create(sub.params.controlPoints, {
          ...baseOpts,
          closed: Boolean(sub.params.closed),
          knots: Array.isArray(sub.params.knots) ? sub.params.knots.slice() : null
        });
      }

      if (!domainEntity) {
        const tempBezPath = new p.Path({
          segments: segs.map((s) => new p.Segment(s.point, s.handleIn, s.handleOut)),
          insert: false
        });
        const parts = this._explodeCurvesByContinuity(tempBezPath.curves, {
          paper: p,
          item: this.paperItem,
          layerManager: baseOpts.layerManager,
          layerId: baseOpts.layerId,
          isDynamic: baseOpts.isDynamic,
          baseWidth: baseOpts.baseWidth,
          LineEntityClass: options.LineEntityClass || LineEntity,
          BezierEntityClass: options.BezierEntityClass || BezierEntity,
          splitAllSmooth: false,
          maxSplitLevel: 'c0'
        });
        tempBezPath.remove();
        if (parts.length > 0) {
          created.push(...parts);
          continue;
        }
        domainEntity = BezierEntity.create(segs, baseOpts);
      }

      if (domainEntity?.paperItem) {
        this._copyStylesToChild(domainEntity.paperItem, baseOpts);
        created.push(domainEntity);
      }
    }

    return created.length > 0 ? created : null;
  }

  getGrips() {
    const segs = this.paperItem?.segments || [];
    const grips = segs.map((seg, idx) => ({
      id: `vertex_${idx}`,
      point: seg.point.clone(),
      cursor: 'pointer'
    }));
    return { grips, outlineSegments: [] };
  }

  startTransform() {
    super.startTransform();
    this._initialSegmentsSnapshot = (this.paperItem?.segments || []).map((s) => s.clone());
  }

  onGripDrag(gripId, currentPt, _startPt, _options = {}) {
    if (!this.paperItem || !currentPt || !gripId?.startsWith('vertex_')) return;
    const idx = Number(gripId.slice(7));
    const seg = this.paperItem.segments?.[idx];
    if (seg) {
      seg.point = currentPt.clone();
    }
  }

  endTransform() {
    super.endTransform();
    this._initialSegmentsSnapshot = null;
  }

  cancelTransform() {
    if (this._initialSegmentsSnapshot && this.paperItem) {
      this.paperItem.segments = this._initialSegmentsSnapshot.map((s) => s.clone());
    }
    super.cancelTransform();
    this._initialSegmentsSnapshot = null;
  }

  getOsnapCandidates({
    snapFilters,
    draggedPath = null,
    ignoreEntities = [],
    isSelfPoint = () => false,
    mousePoint,
    snapRadius
  }) {
    const path = this.paperItem;
    if (!path || !snapFilters?.center) return [];
    if (draggedPath && path === draggedPath) return [];
    if (Array.isArray(ignoreEntities) && ignoreEntities.some((ig) => (ig?.paperItem || ig) === path)) {
      return [];
    }

    const p = this.paper;
    if (!p || !mousePoint) return [];

    const candidates = [];
    for (const sub of this.subCurves) {
      const params = sub?.params || {};
      if ((sub?.domainType === 'arc' || sub?.domainType === 'elliptical_arc') && params.center) {
        const arcCenter = clonePointLike(p, params.center);
        if (!arcCenter || isSelfPoint(arcCenter)) continue;
        const distToCenter = arcCenter.getDistance(mousePoint);
        if (distToCenter <= snapRadius) {
          candidates.push({ point: arcCenter, type: 'center', entity: path, dist: distToCenter, priority: 0 });
        } else {
          const segs = this._extractSubCurveSegments(sub);
          if (segs.length >= 2) {
            const tempPath = new p.Path({
              segments: segs.map((s) => new p.Segment(s.point, s.handleIn, s.handleOut)),
              insert: false
            });
            const nearPt = tempPath.getNearestPoint(mousePoint);
            tempPath.remove();
            const distToArc = nearPt ? nearPt.getDistance(mousePoint) : Infinity;
            if (distToArc <= snapRadius) {
              candidates.push({ point: arcCenter, type: 'center', entity: path, dist: distToArc, priority: 3 });
            }
          }
        }
      }
    }

    return candidates;
  }

  getAnalyticSubPrimitives(paperLib = null, { onlyCurved = false } = {}) {
    const p = paperLib || this.paper;
    if (!p || !this.paperItem) return [];
    const DEG_TO_RAD = Math.PI / 180;
    const out = [];

    for (const sub of this.subCurves) {
      const params = sub?.params || {};
      if (sub?.domainType === 'arc' && params.center && Number.isFinite(params.radius)) {
        out.push({
          kind: 'arc',
          isClosed: false,
          center: clonePointLike(p, params.center),
          radius: params.radius,
          startRad: (params.startAngle ?? 0) * DEG_TO_RAD,
          endRad: (params.endAngle ?? 90) * DEG_TO_RAD,
          anticlockwise: Boolean(params.anticlockwise),
          sourceItem: this.paperItem
        });
      } else if (sub?.domainType === 'line' && !onlyCurved) {
        const segs = this._extractSubCurveSegments(sub);
        for (let i = 0; i < segs.length - 1; i++) {
          out.push({
            kind: 'line',
            p1: segs[i].point,
            p2: segs[i + 1].point
          });
        }
      }
    }
    return out;
  }

  toPolyCurveSubCurves() {
    const out = [];
    for (const sub of this.subCurves) {
      const segs = this._extractSubCurveSegments(sub);
      if (segs.length < 2) continue;
      out.push({
        domainType: sub.domainType || 'bezier',
        segments: segs,
        params: sub.params ? { ...sub.params } : {}
      });
    }
    return out;
  }

  toJSON() {
    const base = super.toJSON();
    return {
      ...base,
      closed: this.closed,
      subCurves: this.subCurves.map((s) => ({
        domainType: s.domainType,
        segmentStart: s.segmentStart,
        segmentCount: s.segmentCount,
        params: s.params ? { ...s.params } : {}
      })),
      segments: (this.paperItem?.segments || []).map((s) => ({
        point: { x: s.point.x, y: s.point.y },
        handleIn: s.handleIn ? { x: s.handleIn.x, y: s.handleIn.y } : { x: 0, y: 0 },
        handleOut: s.handleOut ? { x: s.handleOut.x, y: s.handleOut.y } : { x: 0, y: 0 }
      }))
    };
  }
}