/**
 * services/EntityFactory.js
 * Fábrica pura de geometría Paper.js para primitivas CAD (puntos, líneas, círculos y paths).
 */

import { CAD_THEME } from '../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { PointEntity } from '../entities/PointEntity.js';
import { CircleEntity } from '../entities/CircleEntity.js';
import { LineEntity } from '../entities/LineEntity.js';
import { PolylineEntity } from '../entities/PolylineEntity.js';
import { SplineEntity } from '../entities/SplineEntity.js';
import { BezierEntity } from '../entities/BezierEntity.js';
import { ImageEntity } from '../entities/ImageEntity.js';
import { BaseEntity } from '../entities/BaseEntity.js';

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

  createCircleEntity(centerPt, radius, isDynamic = true, baseWidth = 1) {
    if (!centerPt || isNaN(radius) || radius < EPSILON) {
      return null;
    }
    const entity = CircleEntity.create(centerPt, radius, this._buildBaseOptions({ isDynamic, baseWidth }));
    return entity ? entity.paperItem : null;
  }

  createImageEntity(source, options = {}) {
    if (!source) return null;
    const entity = ImageEntity.create(source, this._buildBaseOptions(options));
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

  wrapPaperItem(paperItem) {
    if (!paperItem || typeof paperItem !== 'object') return null;
    if (paperItem.data?.entity) {
      return paperItem.data.entity;
    }

    const p = this._getPaper();
    const baseOpts = this._buildBaseOptions();

    if (p.Raster && paperItem instanceof p.Raster) {
      return new ImageEntity(paperItem, baseOpts);
    }

    if (p.CompoundPath && paperItem instanceof p.CompoundPath) {
      return new BaseEntity(paperItem, { ...baseOpts, type: 'compound' });
    }

    if (!(paperItem instanceof p.Path)) {
      return null;
    }

    const data = paperItem.data || {};
    const segCount = paperItem.segments?.length || 0;

    if (data.isPointEntity) {
      return new PointEntity(paperItem, baseOpts);
    }
    if (data.isCircleEntity) {
      return new CircleEntity(paperItem, baseOpts);
    }
    if (data.isSpline && segCount >= SplineEntity.MIN_VERTICES) {
      return new SplineEntity(paperItem, baseOpts);
    }
    if (data.isBezier && segCount >= BezierEntity.MIN_ANCHORS) {
      return new BezierEntity(paperItem, baseOpts);
    }
    if (segCount === 2 && !paperItem.closed && !paperItem.hasHandles?.()) {
      return new LineEntity(paperItem, baseOpts);
    }
    if (segCount >= PolylineEntity.MIN_VERTICES) {
      if (paperItem.hasHandles?.()) {
        return new BezierEntity(paperItem, baseOpts);
      }
      return new PolylineEntity(paperItem, baseOpts);
    }

    return null;
  }
}