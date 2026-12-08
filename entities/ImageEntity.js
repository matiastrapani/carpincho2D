/**
 * entities/ImageEntity.js
 * Entidad de dominio para imágenes ráster CAD (paper.Raster) con soporte paramétrico de grips y transformación.
 */

import { BaseEntity } from './BaseEntity.js';
import { ImageGripHelper } from './ImageGripHelper.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';

export class ImageEntity extends BaseEntity {
  constructor(rasterItem, options = {}) {
    super(rasterItem, { ...options, type: 'image' });

    this.paperItem.data.isImageEntity = true;
    if (!this.paperItem.name) {
      this.paperItem.name = options.name || 'Imagen';
    }

    if (this.paperItem.data.baseOpacity === undefined) {
      this.paperItem.data.baseOpacity = this.paperItem.opacity !== undefined ? this.paperItem.opacity : 1.0;
    }

    if (
      this.paperItem.data.controller instanceof ImageGripHelper &&
      this.paperItem.data.controller.raster === this.paperItem
    ) {
      this.controller = this.paperItem.data.controller;
      if (this.layerManager && !this.controller.layerManager) {
        this.controller.layerManager = this.layerManager;
      }
    } else {
      this.controller = new ImageGripHelper(this.paperItem, this.layerManager);
      this.paperItem.data.controller = this.controller;
    }
  }

  static create(source, options = {}) {
    const p = options.paper || globalThis.paper;
    if (!p) {
      throw new Error('ImageEntity.create requiere una instancia válida de Paper.js.');
    }

    const raster = source instanceof p.Raster
      ? source
      : new p.Raster({
          source,
          position: options.position || new p.Point(0, 0),
          insert: false
        });

    if (options.opacity !== undefined) {
      raster.opacity = options.opacity;
    }

    return new ImageEntity(raster, options);
  }

  get width() {
    if (!this.paperItem) return 0;
    const rawW = this.paperItem.width || 0;
    const m = this.paperItem.matrix;
    if (rawW > 0 && m) {
      return rawW * Math.hypot(m.a, m.b);
    }
    return this.paperItem.bounds ? this.paperItem.bounds.width : 0;
  }

  get height() {
    if (!this.paperItem) return 0;
    const rawH = this.paperItem.height || 0;
    const m = this.paperItem.matrix;
    if (rawH > 0 && m) {
      return rawH * Math.hypot(m.c, m.d);
    }
    return this.paperItem.bounds ? this.paperItem.bounds.height : 0;
  }

  isEditable() {
    if (!this.paperItem || !this.paperItem.parent || this.paperItem.visible === false) {
      return false;
    }
    return this.isInteractive;
  }

  getEditModeSummary() {
    return this.name || 'Imagen';
  }

  setLayer(layerId) {
    super.setLayer(layerId);
    if (this.controller && this.layerManager) {
      this.controller.layerManager = this.layerManager;
    }
  }

  getOpacity() {
    return this.controller ? this.controller.getOpacity() : (this.paperItem?.opacity ?? 1.0);
  }

  setOpacity(value, isByLayer = false) {
    if (this.controller) {
      this.controller.setOpacity(value, isByLayer);
    }
  }

  getGrips() {
    return this.controller ? this.controller.getGrips() : { grips: [], outlineSegments: [] };
  }

  getTransformState() {
    return this.controller ? this.controller.getTransformState() : super.getTransformState();
  }

  startTransform() {
    if (this.controller) {
      this.controller.startTransform();
    } else {
      super.startTransform();
    }
  }

  getInitialTransformState() {
    return this.controller ? this.controller.getInitialTransformState() : super.getInitialTransformState();
  }

  onGripDrag(gripId, currentPt, startPt, options = {}) {
    if (this.controller) {
      this.controller.onGripDrag(gripId, currentPt, startPt, options);
    }
  }

  applyTransformState(state) {
    if (this.controller) {
      this.controller.applyTransformState(state);
    } else {
      super.applyTransformState(state);
    }
  }

  endTransform() {
    if (this.controller) {
      this.controller.endTransform();
    } else {
      super.endTransform();
    }
  }

  cancelTransform() {
    if (this.controller) {
      this.controller.cancelTransform();
    } else {
      super.cancelTransform();
    }
  }

  _serializePlainData() {
    const plain = super._serializePlainData();
    delete plain.controller;
    return plain;
  }

  toJSON() {
    return {
      ...super.toJSON(),
      layerId: this.layerId || DEFAULT_LAYER_ID,
      width: this.width,
      height: this.height
    };
  }

  dispose() {
    if (this.paperItem?.data) {
      delete this.paperItem.data.controller;
    }
    this.controller = null;
    super.dispose();
  }
}
