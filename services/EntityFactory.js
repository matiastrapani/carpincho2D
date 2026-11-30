/**
 * services/EntityFactory.js
 * Fábrica pura de geometría Paper.js para primitivas CAD (puntos, líneas, círculos y paths).
 */

import { CAD_THEME } from '../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';

const EPSILON = 0.001;

export class EntityFactory {
  constructor({ getPaper, getLayerManager } = {}) {
    if (typeof getPaper !== 'function') {
      throw new Error('EntityFactory requiere un getter válido getPaper().');
    }
    this._getPaper = getPaper;
    this._getLayerManager = typeof getLayerManager === 'function' ? getLayerManager : () => null;
  }

  createPointEntity(pt, options = {}) {
    if (!pt) return null;

    const p = this._getPaper();
    const zoom = p.view?.zoom || 1;
    const opts = options || {};
    const nodeTheme = CAD_THEME.node;
    const layerManager = this._getLayerManager();
    const activeLayerId = layerManager ? layerManager.activeLayerId : DEFAULT_LAYER_ID;
    const layerId = String(opts.layerId || activeLayerId);
    const colorByLayer = opts.colorByLayer !== undefined ? opts.colorByLayer : true;

    let strokeColor = opts.strokeColor;
    if (colorByLayer && layerManager) {
      const layer = layerManager.layers.get(layerId);
      strokeColor = layer ? layer.color : nodeTheme.defaultStrokeColor;
    } else if (!strokeColor) {
      strokeColor = nodeTheme.defaultStrokeColor;
    }

    const fillColor = opts.fillColor || nodeTheme.defaultFillColor || CAD_THEME.canvas.backgroundColor;
    const strokeWidth = (nodeTheme.strokeWidthPx || 1.0) / zoom;

    const pointMarker = new p.Path.Circle({
      center: pt,
      radius: (nodeTheme.normalRadiusPx || 3.5) / zoom,
      fillColor,
      strokeColor,
      strokeWidth,
      insert: false
    });

    pointMarker.data = {
      isPointEntity: true,
      layerId,
      colorByLayer,
      centerPt: pt.clone(),
      origFillColor: fillColor,
      origStrokeColor: colorByLayer ? undefined : strokeColor,
      origStrokeWidth: strokeWidth
    };

    return pointMarker;
  }

  createLineEntity(fromPt, toPt, isDynamic = true, baseWidth = 1) {
    if (!fromPt || !toPt || fromPt.getDistance(toPt) < EPSILON) {
      return null;
    }

    const p = this._getPaper();
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const line = new p.Path.Line({
      from: fromPt,
      to: toPt,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      insert: false
    });

    line.data = {
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    return line;
  }

  createCircleEntity(centerPt, radius, isDynamic = true, baseWidth = 1) {
    if (!centerPt || isNaN(radius) || radius < EPSILON) {
      return null;
    }

    const p = this._getPaper();
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const circlePath = new p.Path.Circle({
      center: centerPt,
      radius,
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    circlePath.data = {
      isCircleEntity: true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      centerPt: centerPt.clone(),
      radius,
      origStrokeWidth: initialWidth,
      origStrokeColor: defaultColor,
      origFillColor: null
    };

    return circlePath;
  }

  createPathEntity(segments = [], options = {}) {
    const p = this._getPaper();
    const opts = options || {};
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