/**
 * services/EntityFactory.js
 * Fábrica pura de geometría Paper.js para primitivas CAD (puntos, líneas, círculos y paths).
 */

import { CAD_THEME } from '../config/cadTheme.js';
import { PointEntity } from '../entities/PointEntity.js';
import { CircleEntity } from '../entities/CircleEntity.js';
import { EllipseEntity } from '../entities/EllipseEntity.js';
import { EllipticalArcEntity } from '../entities/EllipticalArcEntity.js';
import { ArcEntity } from '../entities/ArcEntity.js';
import { LineEntity } from '../entities/LineEntity.js';
import { RectangleEntity } from '../entities/RectangleEntity.js';
import { PolylineEntity } from '../entities/PolylineEntity.js';
import { SplineEntity } from '../entities/SplineEntity.js';
import { BezierEntity } from '../entities/BezierEntity.js';
import { BSplineEntity } from '../entities/BSplineEntity.js';
import { PolyCurveEntity } from '../entities/PolyCurveEntity.js';
import { ImageEntity } from '../entities/ImageEntity.js';

const EPSILON = 0.001;

export class EntityFactory {
  constructor({ getPaper, getLayerManager } = {}) {
    if (typeof getPaper !== 'function') {
      throw new Error('EntityFactory requiere un getter válido getPaper().');
    }
    this._getPaper = getPaper;
    this._getLayerManager = typeof getLayerManager === 'function' ? getLayerManager : () => null;
  }

  _buildBaseOptions(extra = {}) {
    return {
      paper: this._getPaper(),
      layerManager: this._getLayerManager(),
      ...extra
    };
  }

  createPointEntity(pt, options = {}) {
    if (!pt) return null;
    const entity = PointEntity.create(pt, this._buildBaseOptions(options));
    return entity ? entity.paperItem : null;
  }

  createLineEntity(fromPt, toPt, isDynamic = true, baseWidth = 1) {
    if (!fromPt || !toPt || fromPt.getDistance(toPt) < EPSILON) {
      return null;
    }
    const entity = LineEntity.create(fromPt, toPt, this._buildBaseOptions({ isDynamic, baseWidth }));
    return entity ? entity.paperItem : null;
  }

  createCircleEntity(centerPt, radius, isDynamic = true, baseWidth = 1, extraOptions = {}) {
    if (!centerPt || isNaN(radius) || radius < EPSILON) {
      return null;
    }
    const entity = CircleEntity.create(centerPt, radius, this._buildBaseOptions({ isDynamic, baseWidth, ...extraOptions }));
    return entity ? entity.paperItem : null;
  }

  createEllipseEntity(centerPt, radiusX, radiusY, rotationAngle = 0, options = {}) {
    if (!centerPt || isNaN(radiusX) || isNaN(radiusY) || radiusX < EPSILON || radiusY < EPSILON) {
      return null;
    }
    const entity = EllipseEntity.create(centerPt, radiusX, radiusY, rotationAngle, this._buildBaseOptions(options));
    return entity ? entity.paperItem : null;
  }

  createArcEntity(centerPt, radius, startAngle, endAngle, options = {}) {
    if (!centerPt || isNaN(radius) || radius < EPSILON) {
      return null;
    }
    const entity = ArcEntity.create(centerPt, radius, startAngle, endAngle, this._buildBaseOptions(options));
    return entity ? entity.paperItem : null;
  }

  createEllipticalArcEntity(centerPt, radiusX, radiusY, rotationAngle, startAngle, endAngle, options = {}) {
    if (!centerPt || isNaN(radiusX) || isNaN(radiusY) || radiusX < EPSILON || radiusY < EPSILON) {
      return null;
    }
    const entity = EllipticalArcEntity.create(centerPt, radiusX, radiusY, rotationAngle, startAngle, endAngle, this._buildBaseOptions(options));
    return entity ? entity.paperItem : null;
  }

  createRectangleEntity(fromPt, toPt, options = {}) {
    const hasOrderedPoints = Array.isArray(options?.points) && options.points.length >= 4;
    if ((!fromPt || !toPt) && !hasOrderedPoints) {
      return null;
    }
    const entity = RectangleEntity.create(fromPt, toPt, this._buildBaseOptions(options));
    if (!entity || !entity.paperItem) return null;
    entity.paperItem.data = {
      ...(entity.paperItem.data || {}),
      entity
    };
    return entity.paperItem;
  }

  createPolyCurveEntity(subCurves = [], options = {}) {
    if (!Array.isArray(subCurves) || subCurves.length === 0) return null;
    const entity = PolyCurveEntity.create(subCurves, this._buildBaseOptions(options));
    return entity ? entity.paperItem : null;
  }

  createImageEntity(source, options = {}) {
    if (!source) return null;
    const entity = ImageEntity.create(source, this._buildBaseOptions(options));
    return entity ? entity.paperItem : null;
  }

  createBSplineEntity(controlPoints = [], options = {}) {
    if (!Array.isArray(controlPoints) || controlPoints.length < BSplineEntity.MIN_CONTROL_POINTS) return null;
    const entity = BSplineEntity.create(controlPoints, this._buildBaseOptions(options));
    return entity ? entity.paperItem : null;
  }

  createPathEntity(segments = [], options = {}) {
    const p = this._getPaper();
    const opts = options || {};
    const baseOpts = this._buildBaseOptions(opts);

    if (Array.isArray(segments) && segments.length >= 2) {
      if (opts.isSpline) {
        const entity = SplineEntity.create(segments, baseOpts);
        return entity ? entity.paperItem : null;
      }
      if (opts.isBSpline) {
        const entity = BSplineEntity.create(segments, baseOpts);
        return entity ? entity.paperItem : null;
      }
      if (opts.isBezier) {
        const entity = BezierEntity.create(segments, baseOpts);
        return entity ? entity.paperItem : null;
      }
      const entity = PolylineEntity.create(segments, baseOpts);
      return entity ? entity.paperItem : null;
    }

    const isDynamic = opts.isDynamic !== undefined ? opts.isDynamic : true;
    const baseWidth = opts.baseWidth !== undefined ? opts.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const path = new p.Path({
      segments,
      closed: Boolean(opts.closed),
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    path.data = {
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    if (opts.isSpline) {
      path.data.isSpline = true;
    }

    return path;
  }
}