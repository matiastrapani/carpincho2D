/**
 * entities/BaseEntity.js
 * Clase base de dominio para entidades CAD compuesta sobre paper.Item.
 */

import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';

export class BaseEntity {
  constructor(paperItem, options = {}) {
    if (!paperItem || typeof paperItem !== 'object') {
      throw new Error('BaseEntity requiere una instancia válida de paper.Item.');
    }

    this.paperItem = paperItem;
    this.paper = options.paper || paperItem._project?._scope || null;
    this.layerManager = options.layerManager || null;
    this.type = options.type || 'entity';

    if (!this.paperItem.data) {
      this.paperItem.data = {};
    }

    this.paperItem.data.entity = this;
    this._ensureDefaultMetadata(options);
    this._initialTransformState = null;
  }

  static toPaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  static fromItem(entityOrItem) {
    if (!entityOrItem) return null;
    if (entityOrItem instanceof BaseEntity || entityOrItem.paperItem) return entityOrItem;
    return entityOrItem.data?.entity || null;
  }

  get position() {
    return this.paperItem ? this.paperItem.position : null;
  }

  set position(pt) {
    if (!this.paperItem || !pt) return;
    this.paperItem.position = pt.clone();
  }

  isEditable() {
    if (!this.paperItem || !this.paperItem.parent || this.paperItem.visible === false) {
      return false;
    }
    if (!this.isInteractive) return false;
    if (this.data?.controller) return true;
    return Array.isArray(this.paperItem.segments) && this.paperItem.segments.length >= 2;
  }

  hasParametricGrips() {
    return Boolean(this.data?.controller);
  }

  usesCenterTransform() {
    return false;
  }

  getEditModeSummary() {
    const label = this.name || 'Entidad';
    if (Array.isArray(this.paperItem?.segments) && !this.data?.controller) {
      return `${label} (${this.paperItem.segments.length} nodos)`;
    }
    return label;
  }

  captureOriginalStyles() {
    if (!this.paperItem) return;
    if (!this.paperItem.data) this.paperItem.data = {};
    const data = this.paperItem.data;

    if (!data.origStrokeColor && this.paperItem.strokeColor) {
      data.origStrokeColor = this.paperItem.strokeColor.toCSS
        ? this.paperItem.strokeColor.toCSS()
        : this.paperItem.strokeColor;
    }
    if (!data.origFillColor && this.paperItem.fillColor) {
      data.origFillColor = this.paperItem.fillColor.toCSS
        ? this.paperItem.fillColor.toCSS()
        : this.paperItem.fillColor;
    }
    if (!data.origStrokeWidth && this.paperItem.strokeWidth) {
      data.origStrokeWidth = this.paperItem.strokeWidth;
    }
  }

  removeFromCanvas() {
    if (this.paperItem && typeof this.paperItem.remove === 'function') {
      this.paperItem.remove();
    }
  }

  restoreToLayer(layerManager = null, fallbackLayer = null) {
    if (!this.paperItem) return;
    const manager = layerManager || this.layerManager;
    if (manager) {
      const targetLayerId = String(this.data?.layerId || manager.activeLayerId || DEFAULT_LAYER_ID);
      manager.assignEntityToLayer(this.paperItem, targetLayerId);
      return;
    }
    if (fallbackLayer && (!this.paperItem.parent || this.paperItem.layer !== fallbackLayer)) {
      fallbackLayer.addChild(this.paperItem);
    }
  }

  _ensureDefaultMetadata(options = {}) {
    const data = this.paperItem.data;
    const rawLayerId = options.layerId ?? data.layerId ?? DEFAULT_LAYER_ID;
    data.layerId = String(rawLayerId);

    if (data.colorByLayer === undefined) data.colorByLayer = true;
    if (data.opacityByLayer === undefined) data.opacityByLayer = true;
    if (data.widthByLayer === undefined) data.widthByLayer = true;
    if (data.isLocked === undefined) data.isLocked = false;

    const initialName = options.name ?? this.paperItem.name ?? data.name;
    if (initialName !== undefined && initialName !== null) {
      const normalized = String(initialName);
      this.paperItem.name = normalized;
      data.name = normalized;
    }
  }

  get id() {
    return this.paperItem ? this.paperItem.id : null;
  }

  get name() {
    if (!this.paperItem) return '';
    return this.paperItem.name || this.paperItem.data?.name || '';
  }

  set name(value) {
    if (this.paperItem) {
      const normalized = value != null ? String(value) : '';
      this.paperItem.name = normalized;
      if (!this.paperItem.data) this.paperItem.data = {};
      this.paperItem.data.name = normalized;
    }
  }

  get data() {
    return this.paperItem ? this.paperItem.data : null;
  }

  get layerId() {
    return String(this.paperItem?.data?.layerId || DEFAULT_LAYER_ID);
  }

  get layer() {
    return this.paperItem ? this.paperItem.layer : null;
  }

  get isPointEntity() {
    return Boolean(this.paperItem?.data?.isPointEntity);
  }

  get isLocked() {
    return Boolean(this.paperItem?.data?.isLocked);
  }

  get isVisible() {
    if (!this.paperItem) return false;
    if (this.layerManager) {
      return this.layerManager.isEntityVisible(this.paperItem);
    }
    return this.paperItem.visible !== false;
  }

  get isInteractive() {
    if (!this.paperItem) return false;
    if (this.layerManager) {
      return this.layerManager.isEntityInteractive(this.paperItem);
    }
    return this.paperItem.visible !== false && !this.paperItem.data?.isLocked;
  }

  get bounds() {
    return this.paperItem ? this.paperItem.bounds : null;
  }

  get parent() {
    return this.paperItem ? this.paperItem.parent : null;
  }

  get visible() {
    return this.isVisible;
  }

  get selected() {
    return Boolean(this.paperItem?.selected);
  }

  set selected(value) {
    if (this.paperItem) {
      this.paperItem.selected = Boolean(value);
    }
  }

  setLayer(layerId) {
    if (!this.paperItem) return;
    const targetLayerId = String(layerId || DEFAULT_LAYER_ID);
    this.paperItem.data.layerId = targetLayerId;

    if (this.layerManager) {
      this.layerManager.assignEntityToLayer(this.paperItem, targetLayerId);
    }
  }

  applyLayerStyles() {
    if (!this.paperItem || !this.layerManager) return;
    if (typeof this.layerManager.applyLayerStylesToItem === 'function') {
      this.layerManager.applyLayerStylesToItem(this.paperItem);
    }
  }

  moveBy(delta) {
    if (!this.paperItem || !delta) return;
    this.paperItem.position = this.paperItem.position.add(delta);
  }

  translate(delta) {
    if (!this.paperItem || !delta) return;
    this.paperItem.translate(delta);
  }

  rotate(angle, center = null) {
    if (!this.paperItem || typeof angle !== 'number') return;
    this.paperItem.rotate(angle, center);
  }

  scale(hor, ver, center = null) {
    if (!this.paperItem) return;
    this.paperItem.scale(hor, ver, center);
  }

  getGrips() {
    return { grips: [], outlineSegments: [] };
  }

  getTransformState() {
    if (!this.paperItem) return null;
    const snapshotItem = typeof this.paperItem.clone === 'function'
      ? this.paperItem.clone({ insert: false })
      : null;
    return {
      position: this.paperItem.position ? this.paperItem.position.clone() : null,
      matrix: this.paperItem.matrix ? this.paperItem.matrix.clone() : null,
      _snapshotItem: snapshotItem
    };
  }

  startTransform() {
    this._initialTransformState = this.getTransformState();
  }

  getInitialTransformState() {
    if (!this._initialTransformState) return null;
    return {
      ...this._initialTransformState,
      position: this._initialTransformState.position ? this._initialTransformState.position.clone() : null,
      matrix: this._initialTransformState.matrix ? this._initialTransformState.matrix.clone() : null,
      _snapshotItem: typeof this._initialTransformState._snapshotItem?.clone === 'function'
        ? this._initialTransformState._snapshotItem.clone({ insert: false })
        : null
    };
  }

  onGripDrag(_gripId, _currentPt, _startPt, _options = {}) {
    // Implementado por subclases paramétricas
  }

  applyTransformState(state) {
    if (!this.paperItem || !state) return;
    const snap = state._snapshotItem;
    if (snap) {
      if (Array.isArray(snap.segments) && Array.isArray(this.paperItem.segments)) {
        if (snap.segments.length === this.paperItem.segments.length) {
          snap.segments.forEach((s, idx) => {
            const targetSeg = this.paperItem.segments[idx];
            targetSeg.point = s.point.clone();
            targetSeg.handleIn = s.handleIn.clone();
            targetSeg.handleOut = s.handleOut.clone();
          });
        } else {
          this.paperItem.segments = snap.segments.map((s) => s.clone());
        }
        this.paperItem.closed = snap.closed;
      } else if (Array.isArray(snap.children) && Array.isArray(this.paperItem.children)) {
        snap.children.forEach((childSnap, cIdx) => {
          const targetChild = this.paperItem.children[cIdx];
          if (!targetChild || !Array.isArray(childSnap.segments) || !Array.isArray(targetChild.segments)) return;
          if (childSnap.segments.length === targetChild.segments.length) {
            childSnap.segments.forEach((s, idx) => {
              const targetSeg = targetChild.segments[idx];
              targetSeg.point = s.point.clone();
              targetSeg.handleIn = s.handleIn.clone();
              targetSeg.handleOut = s.handleOut.clone();
            });
          } else {
            targetChild.segments = childSnap.segments.map((s) => s.clone());
          }
          targetChild.closed = childSnap.closed;
        });
      }
      if (snap.matrix && this.paperItem.matrix) {
        this.paperItem.matrix = snap.matrix.clone();
      } else if (snap.position) {
        this.paperItem.position = snap.position.clone();
      }
      return;
    }
    if (state.matrix && this.paperItem.matrix) {
      this.paperItem.matrix = state.matrix.clone();
    } else if (state.position) {
      this.paperItem.position = state.position.clone();
    }
  }

  endTransform() {
    this._initialTransformState = null;
  }

  cancelTransform() {
    if (!this._initialTransformState) return;
    this.applyTransformState(this._initialTransformState);
    this.endTransform();
  }

  clone(options = {}) {
    if (!this.paperItem) return null;
    const clonedItem = this.paperItem.clone(false);
    clonedItem.remove();
    if (clonedItem.data) {
      delete clonedItem.data.entity;
      delete clonedItem.data.controller;
    }

    const EntityClass = this.constructor;
    return new EntityClass(clonedItem, {
      paper: this.paper,
      layerManager: this.layerManager,
      layerId: this.layerId,
      ...options
    });
  }

  _serializePlainData() {
    const raw = this.paperItem?.data || {};
    const plain = {};
    for (const [key, val] of Object.entries(raw)) {
      if (key === 'entity') continue;
      if (val && typeof val === 'object' && typeof val.x === 'number' && typeof val.y === 'number') {
        plain[key] = { x: val.x, y: val.y };
      } else if (typeof val !== 'function') {
        plain[key] = val;
      }
    }
    return plain;
  }

  toJSON() {
    return {
      type: this.type,
      name: this.name,
      layerId: this.layerId,
      data: this._serializePlainData(),
      matrix: this.paperItem?.matrix?.values ? [...this.paperItem.matrix.values] : null
    };
  }

  dispose() {
    if (this.paperItem) {
      if (this.paperItem.data) {
        delete this.paperItem.data.entity;
      }
      if (this.paperItem.parent) {
        this.paperItem.remove();
      }
    }
    this.paperItem = null;
    this._initialTransformState = null;
  }
}