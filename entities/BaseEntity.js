/**
 * entities/BaseEntity.js
 * Clase base de dominio para entidades CAD compuesta sobre paper.Item.
 */

import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { generateStableId } from '../services/persistence/DocumentSchema.js';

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
    data.uid = String(options.uid ?? data.uid ?? generateStableId('ent'));

    if (data.colorByLayer === undefined) data.colorByLayer = true;
    if (data.opacityByLayer === undefined) data.opacityByLayer = true;
    if (data.widthByLayer === undefined) data.widthByLayer = true;
    if (data.isLocked === undefined) data.isLocked = false;
    if (data.parentId === undefined) data.parentId = null;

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

  get uid() {
    return this.paperItem?.data?.uid || null;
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

  mirror(spec) {
    if (!this.paperItem || !spec) return;
    if (spec.mode === 'central') {
      this.paperItem.scale(-1, -1, spec.center);
      return;
    }
    if (spec.origin && Number.isFinite(spec.angleDeg)) {
      this.paperItem.rotate(-spec.angleDeg, spec.origin);
      this.paperItem.scale(1, -1, spec.origin);
      this.paperItem.rotate(spec.angleDeg, spec.origin);
    }
  }

  scaleNU(factor1, factor2, frame) {
    if (!this.paperItem || !frame) return;
    const angleDeg = Math.atan2(frame.uy, frame.ux) * (180 / Math.PI);
    this.paperItem.rotate(-angleDeg, frame.origin);
    this.paperItem.scale(factor1, factor2, frame.origin);
    this.paperItem.rotate(angleDeg, frame.origin);
  }

  getGrips() {
    return { grips: [], outlineSegments: [] };
  }

  /**
   * Contrato polimórfico opcional para candidatos de OSNAP personalizados.
   * Devuelve un array de candidatos { point, type, entity, dist, priority } o null para usar el solver estándar.
   */
  getOsnapCandidates(_context) {
    return null;
  }

  /**
   * Contrato polimórfico opcional para renderizar controles de edición personalizados.
   * Devuelve true si la entidad manejó su propio renderizado en modo edición.
   */
  renderEditOverlay(_controlHandlesGroup, _context) {
    return false;
  }

  /**
   * Indica si la entidad puede participar en una operación Unir (Join).
   */
  canJoin() {
    if (!this.paperItem || this.isPointEntity || this.isLocked || !this.isVisible) return false;
    if (this.paperItem.closed) return false;
    return Array.isArray(this.paperItem.segments) && this.paperItem.segments.length >= 2;
  }

  /**
   * Devuelve la lista ordenada de sub-tramos normalizados para componer una PolyCurveEntity.
   * Cada sub-tramo tiene forma: { domainType, segments, params }.
   */
  toPolyCurveSubCurves() {
    if (!this.paperItem || !Array.isArray(this.paperItem.segments) || this.paperItem.segments.length < 2) {
      return [];
    }
    return [{
      domainType: this.type,
      segments: this.paperItem.segments.map((seg) => ({
        point: seg.point.clone(),
        handleIn: seg.handleIn ? seg.handleIn.clone() : null,
        handleOut: seg.handleOut ? seg.handleOut.clone() : null
      })),
      params: this._serializePlainData()
    }];
  }

  /**
   * Descompone la entidad en primitivas elementales (para Explode).
   * Devuelve null si la entidad no es descomponible.
   */
  _isTangentialJoint(prevCurve, nextCurve, jointSeg) {
    if (!prevCurve || !nextCurve || !jointSeg) return false;
    if (prevCurve.isStraight() || nextCurve.isStraight()) return false;
    const hIn = jointSeg.handleIn;
    const hOut = jointSeg.handleOut;
    if (!hIn || !hOut || hIn.length <= 1e-4 || hOut.length <= 1e-4) return false;
    const inDir = hIn.multiply(-1).normalize();
    const outDir = hOut.normalize();
    return (1 - inDir.dot(outDir)) <= 1e-4;
  }

  _classifyJointContinuity(prevCurve, nextCurve, jointSeg) {
    if (!prevCurve || !nextCurve || !jointSeg) return 'c0';
    if (prevCurve.isStraight() || nextCurve.isStraight()) return 'c0';
    const hIn = jointSeg.handleIn;
    const hOut = jointSeg.handleOut;
    if (!hIn || !hOut || hIn.length <= 1e-4 || hOut.length <= 1e-4) return 'c0';
    const inDir = hIn.multiply(-1).normalize();
    const outDir = hOut.normalize();
    if ((1 - inDir.dot(outDir)) > 1e-4) return 'c0';

    // Evaluar salto de curvatura (diferencia de segunda derivada en el nodo)
    const d2Prev = prevCurve.getCurvatureAtTime ? prevCurve.getCurvatureAtTime(1) : null;
    const d2Next = nextCurve.getCurvatureAtTime ? nextCurve.getCurvatureAtTime(0) : null;
    if (typeof d2Prev === 'number' && typeof d2Next === 'number' && Math.abs(d2Prev - d2Next) > 1e-3) {
      return 'c1';
    }
    return 'c2';
  }

  _copyExplodedChildStyles(childItem, item, layerId, isDynamic, baseWidth) {
    if (!childItem || !item) return;
    childItem.data = {
      ...(childItem.data || {}),
      layerId,
      colorByLayer: item.data?.colorByLayer ?? true,
      opacityByLayer: item.data?.opacityByLayer ?? true,
      widthByLayer: item.data?.widthByLayer ?? true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: item.data?.origStrokeColor ?? null,
      origFillColor: item.data?.origFillColor ?? null,
      origStrokeWidth: item.data?.origStrokeWidth ?? item.strokeWidth
    };
    if (item.strokeColor) childItem.strokeColor = item.strokeColor.clone();
    childItem.strokeWidth = item.strokeWidth;
    childItem.opacity = item.opacity;
    if (Array.isArray(item.dashArray) && item.dashArray.length > 0) {
      childItem.dashArray = [...item.dashArray];
    }
  }

  _explodeCurvesByContinuity(curves, {
    paper: p,
    item,
    layerManager,
    layerId,
    isDynamic,
    baseWidth,
    LineEntityClass,
    BezierEntityClass,
    splitAllSmooth = false,
    maxSplitLevel = 'c2'
  }) {
    const validCurves = (curves || []).filter((c) => c && c.length > 1e-6);
    if (validCurves.length === 0) return [];

    const buildResult = (splitLevel) => {
      const out = [];
      let activeBezierChain = null;

      const flushBezierChain = () => {
        if (!activeBezierChain || !BezierEntityClass?.create) {
          activeBezierChain = null;
          return;
        }
        const anchors = activeBezierChain.map((seg, idx) => ({
          point: seg.point,
          handleIn: idx === 0 ? null : seg.handleIn,
          handleOut: idx === activeBezierChain.length - 1 ? null : seg.handleOut
        }));
        const bezEnt = BezierEntityClass.create(anchors, {
          paper: p,
          layerManager,
          layerId,
          closed: false,
          isDynamic,
          baseWidth
        });
        if (bezEnt?.paperItem) {
          this._copyExplodedChildStyles(bezEnt.paperItem, item, layerId, isDynamic, baseWidth);
          out.push(bezEnt);
        }
        activeBezierChain = null;
      };

      for (let i = 0; i < validCurves.length; i++) {
        const curve = validCurves[i];
        if (curve.isStraight()) {
          flushBezierChain();
          if (LineEntityClass?.create) {
            const lineEnt = LineEntityClass.create(curve.point1, curve.point2, {
              paper: p,
              layerManager,
              layerId,
              isDynamic,
              baseWidth
            });
            if (lineEnt?.paperItem) {
              this._copyExplodedChildStyles(lineEnt.paperItem, item, layerId, isDynamic, baseWidth);
              out.push(lineEnt);
            }
          }
          continue;
        }

        const s1 = curve.segment1;
        const s2 = curve.segment2;
        if (!s1 || !s2) continue;

        const prevCurve = i > 0 ? validCurves[i - 1] : null;
        let shouldSplit = false;
        if (prevCurve && prevCurve.segment2 === s1) {
          const cont = this._classifyJointContinuity(prevCurve, curve, s1);
          if (splitLevel === 'c0') shouldSplit = (cont === 'c0');
          else if (splitLevel === 'c1') shouldSplit = (cont === 'c0' || cont === 'c1');
          else shouldSplit = true;
        }

        const canContinueChain =
          activeBezierChain !== null &&
          prevCurve &&
          prevCurve.segment2 === s1 &&
          !shouldSplit;

        if (canContinueChain) {
          activeBezierChain.push(s2);
        } else {
          flushBezierChain();
          activeBezierChain = [s1, s2];
        }
      }

      flushBezierChain();
      return out;
    };

    if (splitAllSmooth) {
      return buildResult('c2');
    }

    const c0Pass = buildResult('c0');
    if (c0Pass.length > 1 || maxSplitLevel === 'c0') return c0Pass;

    const c1Pass = buildResult('c1');
    if (c1Pass.length > 1 || maxSplitLevel === 'c1') return c1Pass;

    if (validCurves.length > 1) {
      return buildResult('c2');
    }
    return c0Pass;
  }

  explode(options = {}) {
    const p = options.paper || this.paper;
    const item = this.paperItem;
    const LineEntityClass = options.LineEntityClass || null;
    const BezierEntityClass = options.BezierEntityClass || null;
    if (!p || !item || this.isPointEntity) return null;
    if (this.type === 'circle' || this.type === 'ellipse') return null;
    if (!Array.isArray(item.curves) || item.curves.length < 1) return null;

    const layerId = options.layerId ?? this.layerId;
    const layerManager = options.layerManager || this.layerManager;
    const isDynamic = item.data?.isDynamicStroke ?? true;
    const baseWidth = item.data?.baseStrokeWidth ?? 1;
    const created = this._explodeCurvesByContinuity(item.curves, {
      paper: p,
      item,
      layerManager,
      layerId,
      isDynamic,
      baseWidth,
      LineEntityClass,
      BezierEntityClass,
      splitAllSmooth: false
    });

    return created.length > 0 ? created : null;
  }

  /**
   * Convierte la entidad en una BezierEntity libre conservando su trazado geométrico.
   */
  toBezierEntity(options = {}) {
    const p = options.paper || this.paper;
    if (!p || !this.paperItem) return null;

    let sourcePath = null;
    if (this.paperItem instanceof p.Path && Array.isArray(this.paperItem.segments) && this.paperItem.segments.length >= 2) {
      sourcePath = this.paperItem.clone({ insert: false });
    } else if (typeof this.paperItem.toPath === 'function') {
      sourcePath = this.paperItem.toPath(false);
      sourcePath?.remove();
    }
    if (!sourcePath || !Array.isArray(sourcePath.segments) || sourcePath.segments.length < 2) {
      sourcePath?.remove();
      return null;
    }

    const bezierPath = new p.Path({
      segments: sourcePath.segments.map((s) => s.clone()),
      closed: Boolean(sourcePath.closed),
      strokeColor: this.paperItem.strokeColor ? this.paperItem.strokeColor.clone() : null,
      fillColor: this.paperItem.fillColor ? this.paperItem.fillColor.clone() : null,
      strokeWidth: this.paperItem.strokeWidth,
      opacity: this.paperItem.opacity,
      dashArray: Array.isArray(this.paperItem.dashArray) ? [...this.paperItem.dashArray] : [],
      insert: false
    });
    sourcePath.remove();

    bezierPath.data = {
      isBezier: true,
      layerId: this.layerId,
      colorByLayer: this.data?.colorByLayer ?? true,
      opacityByLayer: this.data?.opacityByLayer ?? true,
      widthByLayer: this.data?.widthByLayer ?? true,
      isDynamicStroke: this.data?.isDynamicStroke ?? true,
      baseStrokeWidth: this.data?.baseStrokeWidth ?? 1,
      origStrokeColor: this.data?.origStrokeColor ?? null,
      origFillColor: this.data?.origFillColor ?? null,
      origStrokeWidth: this.data?.origStrokeWidth ?? bezierPath.strokeWidth
    };

    return bezierPath;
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

  _serializeStyle() {
    const item = this.paperItem;
    const data = item?.data || {};
    const toCss = (color) => (color && typeof color.toCSS === 'function' ? color.toCSS() : (color ?? null));

    return {
      colorByLayer: data.colorByLayer !== false,
      opacityByLayer: data.opacityByLayer !== false,
      widthByLayer: data.widthByLayer !== false,
      strokeColor: toCss(item?.strokeColor),
      fillColor: toCss(item?.fillColor),
      strokeWidth: Number.isFinite(item?.strokeWidth) ? item.strokeWidth : 0,
      opacity: Number.isFinite(item?.opacity) ? item.opacity : 1,
      dashArray: Array.isArray(item?.dashArray) ? [...item.dashArray] : [],
      isDynamicStroke: data.isDynamicStroke !== false,
      baseStrokeWidth: Number.isFinite(data.baseStrokeWidth) ? data.baseStrokeWidth : 1
    };
  }

  static applySerializedStyle(paperItem, style, paperInst = null) {
    if (!paperItem || !style || typeof style !== 'object') return;
    paperItem.data = paperItem.data || {};

    if (style.colorByLayer !== undefined) paperItem.data.colorByLayer = Boolean(style.colorByLayer);
    if (style.opacityByLayer !== undefined) paperItem.data.opacityByLayer = Boolean(style.opacityByLayer);
    if (style.widthByLayer !== undefined) paperItem.data.widthByLayer = Boolean(style.widthByLayer);
    if (style.isDynamicStroke !== undefined) paperItem.data.isDynamicStroke = Boolean(style.isDynamicStroke);
    if (Number.isFinite(style.baseStrokeWidth)) paperItem.data.baseStrokeWidth = style.baseStrokeWidth;

    const makeColor = (value) => {
      if (!value) return null;
      if (paperInst?.Color) return new paperInst.Color(value);
      return value;
    };

    if (style.strokeColor !== undefined && style.strokeColor !== null) {
      paperItem.strokeColor = makeColor(style.strokeColor);
      paperItem.data.origStrokeColor = style.strokeColor;
    }
    if (style.fillColor !== undefined && style.fillColor !== null) {
      paperItem.fillColor = makeColor(style.fillColor);
      paperItem.data.origFillColor = style.fillColor;
    }
    if (Number.isFinite(style.strokeWidth)) {
      paperItem.strokeWidth = style.strokeWidth;
      paperItem.data.origStrokeWidth = style.strokeWidth;
    }
    if (Number.isFinite(style.opacity)) {
      paperItem.opacity = style.opacity;
    }
    if (Array.isArray(style.dashArray)) {
      paperItem.dashArray = [...style.dashArray];
    }
  }

  _serializePlainData() {
    const raw = this.paperItem?.data || {};
    const seen = new WeakSet();
    const sanitize = (val) => {
      if (val === null || val === undefined) return val;
      const t = typeof val;
      if (t === 'function' || t === 'symbol') return undefined;
      if (t !== 'object') return val;
      if (typeof Element !== 'undefined' && val instanceof Element) return undefined;
      if (typeof Node !== 'undefined' && val instanceof Node) return undefined;
      if (typeof val.x === 'number' && typeof val.y === 'number') {
        return { x: val.x, y: val.y };
      }
      if (seen.has(val)) return undefined;
      seen.add(val);
      if (Array.isArray(val)) {
        return val.map(sanitize).filter((v) => v !== undefined);
      }
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (k === 'entity' || k === 'controller' || k === 'uid' || k === 'service') continue;
        const clean = sanitize(v);
        if (clean !== undefined) out[k] = clean;
      }
      return out;
    };

    const plain = {};
    for (const [key, val] of Object.entries(raw)) {
      if (key === 'entity' || key === 'controller' || key === 'uid' || key === 'service') continue;
      const clean = sanitize(val);
      if (clean !== undefined) plain[key] = clean;
    }
    return plain;
  }

  toJSON() {
    return {
      uid: this.uid,
      type: this.type,
      name: this.name,
      layerId: this.layerId,
      visible: !this.data?.isHidden,
      locked: Boolean(this.data?.isLocked),
      parentId: this.data?.parentId ?? null,
      style: this._serializeStyle(),
      matrix: this.paperItem?.matrix?.values ? [...this.paperItem.matrix.values] : null,
      data: this._serializePlainData()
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