/**
 * entities/ImageGripHelper.js - Helper Paramétrico para Imágenes (Bounding Box & Grips)
 * Maneja transformaciones geométricas, grips de escalado/estiramiento y sincronización de opacidad/Undo.
 */
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';

export class ImageGripHelper {
  constructor(raster, layerManager = null) {
    this.raster = raster;
    this.layerManager = layerManager;
    this._ensureRasterData();
    this.initialPosition = null;
    this.initialBounds = null;
    this.initialMatrix = null;
    this.initialTransformState = null;
  }

  _ensureRasterData() {
    if (!this.raster) return;
    if (!this.raster.data) this.raster.data = {};
    if (this.raster.data.baseOpacity === undefined) {
      this.raster.data.baseOpacity = this.raster.opacity !== undefined ? this.raster.opacity : 1.0;
    }
  }

  /**
   * Captura una instantánea limpia del estado actual para revertir/aplicar en comandos Undo/Redo.
   */
  getTransformState() {
    if (!this.raster) return null;
    return {
      position: this.raster.position ? this.raster.position.clone() : null,
      boundsWidth: this.raster.bounds ? this.raster.bounds.width : 0,
      boundsHeight: this.raster.bounds ? this.raster.bounds.height : 0,
      matrix: this.raster.matrix ? this.raster.matrix.clone() : null
    };
  }

  /**
   * Proyecta un punto del espacio local del Raster al espacio global del lienzo.
   */
  _toWorldPoint(x, y) {
    const PointCtor = this.raster?.position?.constructor;
    const pt = typeof PointCtor === 'function' ? new PointCtor(x, y) : { x, y };
    return this.raster?.matrix ? this.raster.matrix.transform(pt) : pt;
  }

  /**
   * Obtiene las posiciones exactas de los 8 grips + centro + contorno de la imagen.
   */
  getGrips() {
    if (!this.raster || !this.raster.bounds) return { grips: [], outlineSegments: [] };

    const w = this.raster.width || 0;
    const h = this.raster.height || 0;
    let corners;

    if (w > 0 && h > 0 && this.raster.matrix) {
      const halfW = w / 2;
      const halfH = h / 2;
      corners = {
        nw: this._toWorldPoint(-halfW, -halfH),
        ne: this._toWorldPoint(halfW, -halfH),
        se: this._toWorldPoint(halfW, halfH),
        sw: this._toWorldPoint(-halfW, halfH),
        center: this._toWorldPoint(0, 0)
      };
    } else {
      const b = this.raster.bounds;
      corners = {
        nw: b.topLeft,
        ne: b.topRight,
        se: b.bottomRight,
        sw: b.bottomLeft,
        center: b.center
      };
    }

    const grips = [
      { id: 'nw', point: corners.nw, cursor: 'nwse-resize' },
      { id: 'ne', point: corners.ne, cursor: 'nesw-resize' },
      { id: 'se', point: corners.se, cursor: 'nwse-resize' },
      { id: 'sw', point: corners.sw, cursor: 'nesw-resize' },
      { id: 'center', point: corners.center, cursor: 'move', style: 'centerCross' }
    ];

    const outlineSegments = [corners.nw, corners.ne, corners.se, corners.sw];

    return { grips, outlineSegments };
  }

  /**
   * Guarda copia del estado inicial antes de iniciar una transformación con el ratón.
   */
  startTransform() {
    if (!this.raster) return;
    this._ensureRasterData();
    this.initialPosition = this.raster.position.clone();
    this.initialBounds = this.raster.bounds.clone();
    this.initialMatrix = this.raster.matrix ? this.raster.matrix.clone() : null;
    this.initialTransformState = this.getTransformState();
  }

  getInitialTransformState() {
    if (!this.initialTransformState) return null;
    return {
      position: this.initialTransformState.position ? this.initialTransformState.position.clone() : null,
      boundsWidth: this.initialTransformState.boundsWidth,
      boundsHeight: this.initialTransformState.boundsHeight,
      matrix: this.initialTransformState.matrix ? this.initialTransformState.matrix.clone() : null
    };
  }

  /**
   * Ejecuta transformación proporcional o libre según el Grip seleccionado.
   */
  onGripDrag(gripId, currentPt, startPt, options = {}) {
    if (!this.initialBounds || !this.raster) return;

    const isShift = options.isShiftPressed || false;

    if (gripId === 'center') {
      const delta = currentPt.subtract(startPt);
      this.raster.position = this.initialPosition.add(delta);
      return;
    }

    if (['nw', 'ne', 'se', 'sw'].includes(gripId)) {
      this._scaleFromCorner(gripId, currentPt, startPt, isShift);
      return;
    }

    if (['n', 's', 'e', 'w'].includes(gripId)) {
      this._stretchFromEdge(gripId, currentPt, isShift);
    }
  }

  _scaleFromCorner(gripId, currentPt, startPt, isShift) {
    const m0 = this.initialMatrix;
    const w = this.raster.width || 0;
    const h = this.raster.height || 0;

    if (m0 && w > 0 && h > 0) {
      const localStart = m0.inverseTransform(startPt);
      const localCurr = m0.inverseTransform(currentPt);
      if (!localStart || !localCurr) return;

      const halfW = w / 2;
      const halfH = h / 2;
      const PointCtor = startPt.constructor;
      let localAnchor;

      if (isShift) {
        localAnchor = new PointCtor(0, 0);
      } else if (gripId === 'se') {
        localAnchor = new PointCtor(-halfW, -halfH);
      } else if (gripId === 'sw') {
        localAnchor = new PointCtor(halfW, -halfH);
      } else if (gripId === 'nw') {
        localAnchor = new PointCtor(halfW, halfH);
      } else if (gripId === 'ne') {
        localAnchor = new PointCtor(-halfW, halfH);
      } else {
        return;
      }

      const initialDist = localStart.getDistance(localAnchor);
      const currentDist = localCurr.getDistance(localAnchor);
      if (initialDist < 0.001) return;

      const worldScaleX = Math.hypot(m0.a, m0.b) || 1;
      const worldScaleY = Math.hypot(m0.c, m0.d) || 1;
      const minScale = Math.max(
        0.05,
        5 / Math.max(1e-6, w * worldScaleX),
        5 / Math.max(1e-6, h * worldScaleY)
      );
      const scaleFactor = Math.max(minScale, currentDist / initialDist);

      const nextMatrix = m0.clone();
      nextMatrix.scale(scaleFactor, scaleFactor, localAnchor);
      this.raster.matrix = nextMatrix;
      return;
    }

    const b = this.initialBounds;
    const initialCenter = b.center;

    if (isShift) {
      const initialDist = startPt.getDistance(initialCenter);
      const currentDist = currentPt.getDistance(initialCenter);

      if (initialDist < 0.001) return;
      const scaleFactor = Math.max(0.05, currentDist / initialDist);

      this.raster.bounds.width = Math.max(5, b.width * scaleFactor);
      this.raster.bounds.height = Math.max(5, b.height * scaleFactor);
      this.raster.position = initialCenter;
      return;
    }

    let anchorPt;
    if (gripId === 'se') anchorPt = b.topLeft;
    if (gripId === 'sw') anchorPt = b.topRight;
    if (gripId === 'nw') anchorPt = b.bottomRight;
    if (gripId === 'ne') anchorPt = b.bottomLeft;

    const initialDist = startPt.getDistance(anchorPt);
    const currentDist = currentPt.getDistance(anchorPt);

    if (initialDist < 0.001) return;
    const scaleFactor = Math.max(0.05, currentDist / initialDist);

    this.raster.bounds.width = Math.max(5, b.width * scaleFactor);
    this.raster.bounds.height = Math.max(5, b.height * scaleFactor);

    if (gripId === 'se') this.raster.bounds.topLeft = anchorPt;
    if (gripId === 'sw') this.raster.bounds.topRight = anchorPt;
    if (gripId === 'nw') this.raster.bounds.bottomRight = anchorPt;
    if (gripId === 'ne') this.raster.bounds.bottomLeft = anchorPt;
  }

  _stretchFromEdge(gripId, currentPt, isShift) {
    const m0 = this.initialMatrix;
    const w = this.raster.width || 0;
    const h = this.raster.height || 0;

    if (m0 && w > 0 && h > 0) {
      const localCurr = m0.inverseTransform(currentPt);
      if (!localCurr) return;

      const halfW = w / 2;
      const halfH = h / 2;
      const worldScaleX = Math.hypot(m0.a, m0.b) || 1;
      const worldScaleY = Math.hypot(m0.c, m0.d) || 1;
      const minLocalW = 5 / worldScaleX;
      const minLocalH = 5 / worldScaleY;
      const PointCtor = currentPt.constructor;

      let sx = 1;
      let sy = 1;
      let localAnchor = new PointCtor(0, 0);

      if (isShift) {
        if (gripId === 'e' || gripId === 'w') {
          const newHalfW = Math.max(minLocalW * 0.5, Math.abs(localCurr.x));
          sx = newHalfW / halfW;
        } else if (gripId === 's' || gripId === 'n') {
          const newHalfH = Math.max(minLocalH * 0.5, Math.abs(localCurr.y));
          sy = newHalfH / halfH;
        } else {
          return;
        }
      } else if (gripId === 'e') {
        const newW = Math.max(minLocalW, localCurr.x + halfW);
        sx = newW / w;
        localAnchor = new PointCtor(-halfW, 0);
      } else if (gripId === 'w') {
        const newW = Math.max(minLocalW, halfW - localCurr.x);
        sx = newW / w;
        localAnchor = new PointCtor(halfW, 0);
      } else if (gripId === 's') {
        const newH = Math.max(minLocalH, localCurr.y + halfH);
        sy = newH / h;
        localAnchor = new PointCtor(0, -halfH);
      } else if (gripId === 'n') {
        const newH = Math.max(minLocalH, halfH - localCurr.y);
        sy = newH / h;
        localAnchor = new PointCtor(0, halfH);
      } else {
        return;
      }

      const nextMatrix = m0.clone();
      nextMatrix.scale(sx, sy, localAnchor);
      this.raster.matrix = nextMatrix;
      return;
    }

    const b = this.initialBounds;
    const initialCenter = b.center;

    if (isShift) {
      if (gripId === 'e' || gripId === 'w') {
        const distFromCenter = Math.abs(currentPt.x - initialCenter.x);
        this.raster.bounds.width = Math.max(5, distFromCenter * 2);
      } else if (gripId === 's' || gripId === 'n') {
        const distFromCenter = Math.abs(currentPt.y - initialCenter.y);
        this.raster.bounds.height = Math.max(5, distFromCenter * 2);
      }
      this.raster.position = initialCenter;
      return;
    }

    if (gripId === 'e') {
      this.raster.bounds.width = Math.max(5, currentPt.x - b.left);
      this.raster.bounds.left = b.left;
    } else if (gripId === 'w') {
      this.raster.bounds.width = Math.max(5, b.right - currentPt.x);
      this.raster.bounds.right = b.right;
    } else if (gripId === 's') {
      this.raster.bounds.height = Math.max(5, currentPt.y - b.top);
      this.raster.bounds.top = b.top;
    } else if (gripId === 'n') {
      this.raster.bounds.height = Math.max(5, b.bottom - currentPt.y);
      this.raster.bounds.bottom = b.bottom;
    }
  }

  /**
   * Obtiene la opacidad actual almacenada.
   */
  getOpacity() {
    if (!this.raster) return 1.0;
    this._ensureRasterData();

    const layerId = String(this.raster.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.layerManager?.layers?.get(layerId);

    // Si está configurado Por Capa, devuelve la opacidad de la capa
    if (this.raster.data?.opacityByLayer !== false && layer) {
      return layer.opacity !== undefined ? layer.opacity : 1.0;
    }

    return this.raster.data?.baseOpacity ?? this.raster.opacity ?? 1.0;
  }

  /**
   * Aplica opacidad de forma segura sincronizando raster.opacity y raster.data.baseOpacity.
   */
  setOpacity(value, isByLayer = false) {
    if (!this.raster) return;
    this._ensureRasterData();

    const val = Math.max(0, Math.min(1, parseFloat(value) || 0));
    this.raster.data.opacityByLayer = isByLayer;
    this.raster.data.baseOpacity = val;

    if (isByLayer) {
      if (typeof this.layerManager?.applyLayerStylesToItem === 'function') {
        this.layerManager.applyLayerStylesToItem(this.raster);
      } else {
        const layerId = String(this.raster.data?.layerId || DEFAULT_LAYER_ID);
        const layer = this.layerManager?.layers?.get(layerId);
        this.raster.opacity = layer?.opacity !== undefined ? layer.opacity : 1.0;
      }
      return;
    }

    this.raster.opacity = val;
  }

  applyTransformState(state) {
    if (!this.raster || !state) return;

    if (state.matrix && this.raster.matrix) {
      this.raster.matrix = state.matrix.clone();
    } else {
      if (this.raster.bounds) {
        if (state.boundsWidth !== undefined) this.raster.bounds.width = state.boundsWidth;
        if (state.boundsHeight !== undefined) this.raster.bounds.height = state.boundsHeight;
      }
      if (state.position) {
        this.raster.position = state.position.clone();
      }
    }
  }

  endTransform() {
    this.initialPosition = null;
    this.initialBounds = null;
    this.initialMatrix = null;
    this.initialTransformState = null;
  }

  cancelTransform() {
    if (!this.raster || !this.initialTransformState) return;
    this.applyTransformState(this.initialTransformState);
    this.endTransform();
  }
}