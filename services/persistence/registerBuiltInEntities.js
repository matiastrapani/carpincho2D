/**
 * services/persistence/registerBuiltInEntities.js
 * Registra las 13 entidades integradas de Carpincho2D en EntityRegistry.
 */

import { BaseEntity } from '../../entities/BaseEntity.js';
import { PointEntity } from '../../entities/PointEntity.js';
import { LineEntity } from '../../entities/LineEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { EllipseEntity } from '../../entities/EllipseEntity.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../entities/EllipticalArcEntity.js';
import { RectangleEntity } from '../../entities/RectangleEntity.js';
import { PolylineEntity } from '../../entities/PolylineEntity.js';
import { SplineEntity } from '../../entities/SplineEntity.js';
import { BezierEntity } from '../../entities/BezierEntity.js';
import { BSplineEntity } from '../../entities/BSplineEntity.js';
import { PolyCurveEntity } from '../../entities/PolyCurveEntity.js';
import { CompoundPathEntity } from '../../entities/CompoundPathEntity.js';
import { ImageEntity } from '../../entities/ImageEntity.js';
import { defaultEntityRegistry } from './PersistenceEntityRegistry.js';

function toPoint(p, raw) {
  if (Array.isArray(raw) && raw[0] === 'Point' && Number.isFinite(raw[1]) && Number.isFinite(raw[2])) {
    return new p.Point(raw[1], raw[2]);
  }
  if (Array.isArray(raw) && Number.isFinite(raw[0]) && Number.isFinite(raw[1])) {
    return new p.Point(raw[0], raw[1]);
  }
  if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return null;
  return new p.Point(raw.x, raw.y);
}

function buildBaseOptions(entry, context) {
  const style = entry.style || {};
  return {
    paper: context.paper,
    layerManager: context.layerManager,
    uid: entry.uid,
    name: entry.name,
    layerId: entry.layerId,
    isDynamic: style.isDynamicStroke !== false,
    baseWidth: Number.isFinite(style.baseStrokeWidth) ? style.baseStrokeWidth : 1
  };
}

function applyCommonState(entity, entry, context, { applyMatrix = false } = {}) {
  if (!entity?.paperItem) return null;
  const item = entity.paperItem;
  const data = item.data || (item.data = {});

  if (entry.uid) data.uid = String(entry.uid);
  if (entry.name) {
    item.name = entry.name;
    data.name = entry.name;
  }
  if (entry.layerId !== undefined && entry.layerId !== null) {
    data.layerId = String(entry.layerId);
  }
  if (entry.parentId !== undefined) {
    data.parentId = entry.parentId ?? null;
  }
  const groupId = entry.groupId ?? entry.data?.groupId ?? null;
  const groupName = entry.groupName ?? entry.data?.groupName ?? null;
  if (groupId) {
    data.groupId = String(groupId);
    if (entity.data && typeof entity.data === 'object') entity.data.groupId = String(groupId);
  }
  if (groupName) {
    data.groupName = String(groupName);
    if (entity.data && typeof entity.data === 'object') entity.data.groupName = String(groupName);
  }

  const isHidden = entry.visible === false || Boolean(entry.data?.isHidden);
  data.isHidden = isHidden;
  item.visible = !isHidden;
  data.isLocked = Boolean(entry.locked ?? entry.data?.isLocked);

  if (entry.style) {
    BaseEntity.applySerializedStyle(item, entry.style, context.paper);
  }

  if (applyMatrix && Array.isArray(entry.matrix) && entry.matrix.length === 6 && context.paper?.Matrix) {
    item.matrix = new context.paper.Matrix(...entry.matrix);
  }

  return entity;
}

function createSegmentList(p, rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((s) => {
      const pt = toPoint(p, s?.point);
      if (!pt) return null;
      const hIn = toPoint(p, s?.handleIn) || new p.Point(0, 0);
      const hOut = toPoint(p, s?.handleOut) || new p.Point(0, 0);
      return new p.Segment(pt, hIn, hOut);
    })
    .filter(Boolean);
}

let _registered = false;

export function registerBuiltInEntities(registry = defaultEntityRegistry) {
  if (_registered && registry === defaultEntityRegistry) {
    return registry;
  }

  registry.register('point', {
    fromJSON(entry, ctx) {
      const pt = toPoint(ctx.paper, entry.center || entry.data?.centerPt);
      if (!pt) return null;
      const entity = PointEntity.create(pt, buildBaseOptions(entry, ctx));
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('line', {
    fromJSON(entry, ctx) {
      const start = toPoint(ctx.paper, entry.start);
      const end = toPoint(ctx.paper, entry.end);
      if (!start || !end) return null;
      const entity = LineEntity.create(start, end, buildBaseOptions(entry, ctx));
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('circle', {
    fromJSON(entry, ctx) {
      const center = toPoint(ctx.paper, entry.center || entry.data?.centerPt);
      const radius = Number(entry.radius ?? entry.data?.radius);
      if (!center || !Number.isFinite(radius)) return null;
      const entity = CircleEntity.create(center, radius, {
        ...buildBaseOptions(entry, ctx),
        rotationAngle: entry.rotationAngle ?? entry.data?.rotationAngle ?? 0
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('ellipse', {
    fromJSON(entry, ctx) {
      const center = toPoint(ctx.paper, entry.center || entry.data?.centerPt);
      const rx = Number(entry.radiusX ?? entry.data?.radiusX);
      const ry = Number(entry.radiusY ?? entry.data?.radiusY);
      const rot = Number(entry.rotationAngle ?? entry.data?.rotationAngle ?? 0);
      if (!center || !Number.isFinite(rx) || !Number.isFinite(ry)) return null;
      const entity = EllipseEntity.create(center, rx, ry, rot, buildBaseOptions(entry, ctx));
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('arc', {
    fromJSON(entry, ctx) {
      const center = toPoint(ctx.paper, entry.center || entry.data?.centerPt);
      const radius = Number(entry.radius ?? entry.data?.radius);
      const startAngle = Number(entry.startAngle ?? entry.data?.startAngle);
      const endAngle = Number(entry.endAngle ?? entry.data?.endAngle);
      if (!center || !Number.isFinite(radius) || !Number.isFinite(startAngle) || !Number.isFinite(endAngle)) {
        return null;
      }
      const entity = ArcEntity.create(center, radius, startAngle, endAngle, {
        ...buildBaseOptions(entry, ctx),
        anticlockwise: Boolean(entry.anticlockwise ?? entry.data?.anticlockwise)
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('elliptical_arc', {
    fromJSON(entry, ctx) {
      const center = toPoint(ctx.paper, entry.center || entry.data?.centerPt);
      const rx = Number(entry.radiusX ?? entry.data?.radiusX);
      const ry = Number(entry.radiusY ?? entry.data?.radiusY);
      const rot = Number(entry.rotationAngle ?? entry.data?.rotationAngle ?? 0);
      const startAngle = Number(entry.startAngle ?? entry.data?.startAngle);
      const endAngle = Number(entry.endAngle ?? entry.data?.endAngle);
      if (!center || !Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(startAngle) || !Number.isFinite(endAngle)) {
        return null;
      }
      const entity = EllipticalArcEntity.create(center, rx, ry, rot, startAngle, endAngle, {
        ...buildBaseOptions(entry, ctx),
        anticlockwise: Boolean(entry.anticlockwise ?? entry.data?.anticlockwise)
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('rectangle', {
    fromJSON(entry, ctx) {
      const rawCorners = Array.isArray(entry.corners)
        ? entry.corners
        : (Array.isArray(entry.data?.corners) ? entry.data.corners : []);
      const points = rawCorners.map((pt) => toPoint(ctx.paper, pt)).filter(Boolean);
      if (points.length < 4) return null;
      const entity = RectangleEntity.create(null, null, {
        ...buildBaseOptions(entry, ctx),
        points,
        cornerRadii: entry.cornerRadii || entry.data?.cornerRadii
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('polyline', {
    fromJSON(entry, ctx) {
      const points = (Array.isArray(entry.vertices) ? entry.vertices : [])
        .map((pt) => toPoint(ctx.paper, pt))
        .filter(Boolean);
      if (points.length < PolylineEntity.MIN_VERTICES) return null;
      const entity = PolylineEntity.create(points, {
        ...buildBaseOptions(entry, ctx),
        closed: Boolean(entry.closed)
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('spline', {
    fromJSON(entry, ctx) {
      const points = (Array.isArray(entry.vertices) ? entry.vertices : [])
        .map((pt) => toPoint(ctx.paper, pt))
        .filter(Boolean);
      if (points.length < SplineEntity.MIN_VERTICES) return null;
      const entity = SplineEntity.create(points, {
        ...buildBaseOptions(entry, ctx),
        closed: Boolean(entry.closed),
        smoothType: entry.smoothType || entry.data?.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('bezier', {
    fromJSON(entry, ctx) {
      const anchors = (Array.isArray(entry.anchors) ? entry.anchors : [])
        .map((a) => {
          const point = toPoint(ctx.paper, a?.point);
          if (!point) return null;
          return {
            point,
            handleIn: toPoint(ctx.paper, a?.handleIn),
            handleOut: toPoint(ctx.paper, a?.handleOut)
          };
        })
        .filter(Boolean);
      if (anchors.length < BezierEntity.MIN_ANCHORS) return null;
      const entity = BezierEntity.create(anchors, {
        ...buildBaseOptions(entry, ctx),
        closed: Boolean(entry.closed)
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('bspline', {
    fromJSON(entry, ctx) {
      const cps = Array.isArray(entry.controlPoints) ? entry.controlPoints : (entry.data?.controlPoints || []);
      if (!Array.isArray(cps) || cps.length < BSplineEntity.MIN_CONTROL_POINTS) return null;
      const entity = BSplineEntity.create(cps, {
        ...buildBaseOptions(entry, ctx),
        closed: Boolean(entry.closed ?? entry.data?.closed),
        knots: Array.isArray(entry.knots) ? entry.knots.slice() : null
      });
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('polycurve', {
    fromJSON(entry, ctx) {
      const segments = createSegmentList(ctx.paper, entry.segments);
      if (segments.length < PolyCurveEntity.MIN_SEGMENTS) return null;
      const path = new ctx.paper.Path({
        segments,
        closed: Boolean(entry.closed),
        insert: false
      });
      path.data = {
        isPolyCurve: true,
        subCurves: Array.isArray(entry.subCurves)
          ? entry.subCurves.map((s) => ({
              domainType: s.domainType,
              segmentStart: s.segmentStart,
              segmentCount: s.segmentCount,
              params: s.params ? { ...s.params } : {}
            }))
          : []
      };
      const entity = new PolyCurveEntity(path, buildBaseOptions(entry, ctx));
      return applyCommonState(entity, entry, ctx);
    }
  });

  registry.register('compound_path', {
    fromJSON(entry, ctx) {
      const rawChildren = Array.isArray(entry.children) ? entry.children : [];
      const children = rawChildren.map((ch) => ({
        closed: Boolean(ch?.closed),
        segments: (Array.isArray(ch?.segments) ? ch.segments : []).map((s) => ({
          point: toPoint(ctx.paper, s?.point),
          handleIn: toPoint(ctx.paper, s?.handleIn) || new ctx.paper.Point(0, 0),
          handleOut: toPoint(ctx.paper, s?.handleOut) || new ctx.paper.Point(0, 0)
        })).filter((s) => Boolean(s.point))
      }));
      const entity = CompoundPathEntity.create(children, {
        ...buildBaseOptions(entry, ctx),
        fillRule: entry.fillRule || 'nonzero'
      });
      return applyCommonState(entity, entry, ctx, { applyMatrix: true });
    }
  });

  registry.register('image', {
    fromJSON(entry, ctx) {
      const assetId = entry.data?.assetId || null;
      const blob = assetId && ctx.assetBlobs instanceof Map ? ctx.assetBlobs.get(assetId) : null;
      const source = blob
        ? globalThis.URL?.createObjectURL?.(blob)
        : (entry.data?.source || null);
      if (!source) {
        console.warn(`[Persistence] Imagen "${entry.uid || 'sin-uid'}" sin assetId/source disponible. Se omite.`);
        return null;
      }
      const entity = ImageEntity.create(source, buildBaseOptions(entry, ctx));
      if (entity?.paperItem?.data) {
        if (assetId) entity.paperItem.data.assetId = assetId;
        if (Number.isFinite(entry.data?.baseOpacity)) {
          entity.paperItem.data.baseOpacity = entry.data.baseOpacity;
        }
      }
      return applyCommonState(entity, entry, ctx, { applyMatrix: true });
    }
  });

  if (registry === defaultEntityRegistry) {
    _registered = true;
  }
  return registry;
}
