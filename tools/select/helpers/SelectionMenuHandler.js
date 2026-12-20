/**
 * SelectionMenuHandler.js - Detección con prioridad por capas y menú flotante tipo Rhino 3D.
 */

import { SelectionMenuPopover } from './SelectionMenuPopover.js';
import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';

export class SelectionMenuHandler {
  constructor(cadService, cadRuntime) {
    if (!cadService || !cadRuntime) {
      throw new Error('SelectionMenuHandler requiere cadService y cadRuntime.');
    }

    this.service = cadService;
    this.runtime = cadRuntime;
    this.popover = new SelectionMenuPopover();
    this.activeHits = [];
    this.onSelectCallback = null;
    this._openTimer = null;
    this._pendingMenu = null;
  }

  get wasDismissedRecently() {
    return this.popover.wasDismissedRecently;
  }

  set wasDismissedRecently(val) {
    this.popover.wasDismissedRecently = Boolean(val);
  }

  isOpen() {
    return this.popover.isOpen();
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  getRootEntity(item) {
    const entities = this.service.entities || [];
    let current = item;
    while (current) {
      for (let i = 0; i < entities.length; i++) {
        const entry = entities[i];
        if (this._resolvePaperItem(entry) === current) {
          return current;
        }
      }
      current = current.parent;
    }
    return null;
  }

  _isItemInList(list, item) {
    const raw = this._resolvePaperItem(item);
    if (!raw) return false;
    return (list || []).some((entry) => this._resolvePaperItem(entry) === raw);
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || null;
  }

  _buildLayerPriorityMap() {
    const rankMap = new Map();
    const layers = this.runtime.layerManager?.layers;
    if (!layers) return rankMap;

    let idx = 0;
    layers.forEach((_, layerId) => {
      rankMap.set(String(layerId), idx++);
    });
    return rankMap;
  }

  _getEntityGroupId(entity) {
    if (!entity) return null;
    return this.service.selectionManager?.getEntityGroupId?.(entity)
      || entity.data?.groupId
      || entity.data?.entity?.data?.groupId
      || null;
  }

  getSortedHits(point, tolerance) {
    const paperInst = this._getPaper();
    if (!paperInst?.project) return [];

    const layerRanks = this._buildLayerPriorityMap();
    const layerManager = this.runtime.layerManager;
    const activeGroupId = this.service.activeGroupId || null;

    const isInteractiveRoot = (root) => {
      if (!root || root.visible === false) return false;
      if (activeGroupId && this._getEntityGroupId(root) !== activeGroupId) return false;
      if (layerManager && !layerManager.isEntityInteractive(root)) return false;
      if (!layerManager && (root.data?.isHidden || root.data?.isLocked)) return false;
      return true;
    };

    const compareByVisualZOrder = (a, b) => {
      const layerA = String(a.entity.data?.layerId || DEFAULT_LAYER_ID);
      const layerB = String(b.entity.data?.layerId || DEFAULT_LAYER_ID);
      const rankA = layerRanks.has(layerA) ? layerRanks.get(layerA) : Number.MAX_SAFE_INTEGER;
      const rankB = layerRanks.has(layerB) ? layerRanks.get(layerB) : Number.MAX_SAFE_INTEGER;

      if (rankA !== rankB) return rankA - rankB;

      if (a.entity.parent && a.entity.parent === b.entity.parent) {
        const idxA = typeof a.entity.index === 'number' ? a.entity.index : -1;
        const idxB = typeof b.entity.index === 'number' ? b.entity.index : -1;
        if (idxA !== idxB) return idxB - idxA;
      }
      if (typeof a.entity.isAbove === 'function' && a.entity.isAbove(b.entity)) return -1;
      if (typeof b.entity.isAbove === 'function' && b.entity.isAbove(a.entity)) return 1;

      return 0;
    };

    // 1. Detección directa de rellenos sin tolerancia (prioridad por orden visual/capa)
    const fillOptions = {
      stroke: false,
      fill: true,
      pixels: false,
      tolerance: 0,
      match: (res) => {
        const root = this.getRootEntity(res.item);
        if (!isInteractiveRoot(root)) return false;
        const fill = res.item.fillColor || root.fillColor;
        return !!(fill && (fill.alpha ?? 1) > 0);
      }
    };

    const rawFillHits = typeof paperInst.project.hitTestAll === 'function'
      ? paperInst.project.hitTestAll(point, fillOptions)
      : [paperInst.project.hitTest(point, fillOptions)].filter(Boolean);

    const fillMap = new Map();
    for (const res of rawFillHits) {
      if (!res?.item) continue;
      const root = this.getRootEntity(res.item);
      if (root && !fillMap.has(root)) {
        fillMap.set(root, { entity: root, hitResult: res });
      }
    }

    // Respaldo geométrico exacto para CompoundPath o trazados rellenos donde hitTestAll(tolerance: 0) no devuelve fill
    const allEntities = this.service.entities || [];
    for (let i = 0; i < allEntities.length; i++) {
      const root = this._resolvePaperItem(allEntities[i]);
      if (!root || fillMap.has(root) || !isInteractiveRoot(root)) continue;
      if (root.data?.isPointEntity || (paperInst.Raster && root instanceof paperInst.Raster)) continue;

      const fill = root.fillColor;
      if (fill && (fill.alpha ?? 1) > 0 && typeof root.contains === 'function' && root.contains(point)) {
        fillMap.set(root, { entity: root, hitResult: { type: 'fill', item: root, point } });
      }
    }

    const fillCandidates = Array.from(fillMap.values());
    if (fillCandidates.length > 0) {
      fillCandidates.sort(compareByVisualZOrder);
      return [fillCandidates[0]];
    }

    // 2. Comportamiento estándar con tolerancia y desambiguación para trazos sin relleno, puntos e imágenes
    const options = {
      stroke: true,
      fill: true,
      pixels: true,
      tolerance,
      match: (res) => {
        const root = this.getRootEntity(res.item);
        if (!isInteractiveRoot(root)) return false;

        if (root instanceof paperInst.Raster || res.item instanceof paperInst.Raster) return true;
        if (root.data?.isPointEntity || res.item.data?.isPointEntity) return true;
        if (res.type === 'stroke') return true;
        if (res.type === 'fill') {
          const fill = res.item.fillColor || root.fillColor;
          return !!(fill && fill.alpha > 0);
        }
        return false;
      }
    };

    const rawHits = typeof paperInst.project.hitTestAll === 'function'
      ? paperInst.project.hitTestAll(point, options)
      : [paperInst.project.hitTest(point, options)].filter(Boolean);

    const uniqueMap = new Map();
    for (const res of rawHits) {
      if (!res || !res.item) continue;
      const root = this.getRootEntity(res.item);
      if (root && !uniqueMap.has(root)) {
        uniqueMap.set(root, { entity: root, hitResult: res });
      }
    }

    const candidates = Array.from(uniqueMap.values());
    if (candidates.length <= 1) return candidates;

    candidates.sort((a, b) => {
      const layerA = String(a.entity.data?.layerId || DEFAULT_LAYER_ID);
      const layerB = String(b.entity.data?.layerId || DEFAULT_LAYER_ID);
      const rankA = layerRanks.has(layerA) ? layerRanks.get(layerA) : Number.MAX_SAFE_INTEGER;
      const rankB = layerRanks.has(layerB) ? layerRanks.get(layerB) : Number.MAX_SAFE_INTEGER;

      if (rankA !== rankB) return rankA - rankB;

      const isPointA = Boolean(a.entity.data?.isPointEntity);
      const isPointB = Boolean(b.entity.data?.isPointEntity);
      if (isPointA !== isPointB) return isPointA ? -1 : 1;

      const isFillA = a.hitResult?.type === 'fill';
      const isFillB = b.hitResult?.type === 'fill';
      if (isFillA !== isFillB) return isFillA ? -1 : 1;

      const distA = a.hitResult?.point ? a.hitResult.point.getDistance(point) : 0;
      const distB = b.hitResult?.point ? b.hitResult.point.getDistance(point) : 0;
      if (Math.abs(distA - distB) > 1e-3) return distA - distB;

      if (a.entity.parent && a.entity.parent === b.entity.parent) {
        const idxA = typeof a.entity.index === 'number' ? a.entity.index : -1;
        const idxB = typeof b.entity.index === 'number' ? b.entity.index : -1;
        if (idxA !== idxB) return idxB - idxA;
      }

      return 0;
    });

    const topCandidate = candidates[0];
    const isDirectFillHit = topCandidate?.hitResult?.type === 'fill';
    const topFill = topCandidate?.hitResult?.item?.fillColor || topCandidate?.entity?.fillColor;
    if (isDirectFillHit && topFill && (topFill.alpha ?? 1) > 0) {
      return [topCandidate];
    }

    const seenGroups = new Set();
    const collapsed = [];
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const groupId = this._getEntityGroupId(candidate.entity);
      if (groupId && groupId !== activeGroupId) {
        if (seenGroups.has(groupId)) continue;
        seenGroups.add(groupId);
      }
      collapsed.push(candidate);
    }

    return collapsed;
  }

  _getEntityDisplayMeta(entity) {
    const activeGroupId = this.service.activeGroupId || null;
    const groupId = this._getEntityGroupId(entity);
    if (groupId && groupId !== activeGroupId) {
      const memberCount = (this.service.entities || []).filter(
        (e) => this._getEntityGroupId(this._resolvePaperItem(e)) === groupId
      ).length;
      const color = this.runtime.propertyManager?.getResolvedColor(entity)
        || entity.strokeColor?.toCSS?.(true)
        || '#88ff00';
      return {
        name: 'Grupo',
        sublabel: `${memberCount} entidades`,
        color
      };
    }

    const paperInst = this._getPaper();
    const layerId = String(entity.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);

    const layerName = layer
      ? ((layer.id === DEFAULT_LAYER_ID && layer.name === DEFAULT_LAYER_ID) ? 'Capa 0' : layer.name)
      : `Capa ${layerId}`;

    let fallbackType = 'Entidad';
    if (entity.data?.isPointEntity) fallbackType = 'Punto';
    else if (entity.data?.isCircleEntity) fallbackType = 'Círculo';
    else if (paperInst && entity instanceof paperInst.Raster) fallbackType = 'Imagen';
    else if (paperInst && entity instanceof paperInst.CompoundPath) fallbackType = 'Trazado compuesto';
    else if (paperInst && entity instanceof paperInst.Path) {
      fallbackType = entity.segments?.length === 2 && !entity.closed ? 'Línea' : 'Curva';
    }

    const domainEntity = entity.data?.entity || (entity.paperItem ? entity : null);
    const name = domainEntity?.name || entity.name || entity.data?.name || fallbackType;
    const color = this.runtime.propertyManager?.getResolvedColor(entity)
      || layer?.color
      || entity.strokeColor?.toCSS?.(true)
      || '#e4e4e7';

    return { name, sublabel: layerName, color };
  }

  open(nativeEvent, hits, onSelect, options = {}) {
    this.close();
    if (!hits || hits.length === 0) return;

    this.activeHits = hits;
    this.onSelectCallback = onSelect;

    const items = hits.map((hit) => {
      if (hit.label) {
        return {
          raw: hit,
          name: hit.label,
          sublabel: hit.sublabel || '',
          color: hit.color || '#e4e4e7',
          isSelected: Boolean(hit.isSelected)
        };
      }
      if (hit.entity) {
        const isSelected = Boolean(
          hit.isSelected ?? this._isItemInList(this.service.selectedEntities, hit.entity)
        );
        return { raw: hit, ...this._getEntityDisplayMeta(hit.entity), isSelected };
      }
      return { raw: hit, name: 'Elemento', sublabel: '', color: '#e4e4e7', isSelected: false };
    });

    this.popover.open(nativeEvent, items, {
      title: options.title || 'Seleccionar objeto',
      onHover: (rawHit) => this._previewHit(rawHit),
      onSelect: (rawHit) => this._selectHit(rawHit),
      onDismiss: () => this._clearPreviews()
    });
  }

  _previewHit(hit) {
    if (!hit) return;

    if (typeof hit.onPreview === 'function') {
      if (this.service.hoveredEntity) {
        this.runtime.clearHoverHighlight();
        this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      }
      hit.onPreview();
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
      return;
    }

    if (hit.entity) {
      if (this.runtime.hoveredHandle || this.runtime.hoveredCurve) {
        this.runtime.hoveredHandle = null;
        this.runtime.hoveredCurve = null;
        this.runtime.selectionRenderer?.renderBezierHandles?.();
      }
      if (this._resolvePaperItem(this.service.hoveredEntity) !== hit.entity) {
        this.runtime.clearHoverHighlight();
        this.service.hoveredEntity = hit.entity;
        this.runtime.selectionRenderer?.updateEntitiesStroke?.();
        const paperInst = this._getPaper();
        if (paperInst?.view) paperInst.view.update();
      }
    }
  }

  _clearPreviews() {
    let needsViewUpdate = false;

    if (this.service.hoveredEntity) {
      this.runtime.clearHoverHighlight();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      needsViewUpdate = true;
    }

    if (this.runtime.hoveredHandle || this.runtime.hoveredCurve) {
      this.runtime.hoveredHandle = null;
      this.runtime.hoveredCurve = null;
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      needsViewUpdate = true;
    }

    if (needsViewUpdate) {
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
    }
  }

  handleHover(point, zoom) {
    const hits = this.getSortedHits(point, 6 / zoom);
    const targetItem = hits.length > 0 ? hits[0].entity : null;

    if (targetItem) {
      const isEditingOrSelected =
        this._isItemInList(this.service.editingEntities, targetItem) ||
        this._isItemInList(this.service.selectedEntities, targetItem);

      if (!isEditingOrSelected) {
        if (this._resolvePaperItem(this.service.hoveredEntity) !== targetItem) {
          this.runtime.clearHoverHighlight();
          this.service.hoveredEntity = targetItem;
          this.runtime.selectionRenderer?.updateEntitiesStroke?.();
        }
      } else if (this.service.hoveredEntity) {
        this.runtime.clearHoverHighlight();
      }
    } else if (this.service.hoveredEntity) {
      this.runtime.clearHoverHighlight();
    }
  }

  _selectHit(hit) {
    const callback = this.onSelectCallback;
    if (!callback) return;

    this.close();
    callback(hit);
  }

  setPendingMenu(menuData, onSelect) {
    this._pendingMenu = menuData ? { menuData, onSelect } : null;
  }

  clearPendingMenu() {
    this._pendingMenu = null;
  }

  consumePendingMenu(hadConfirmedDrag) {
    const pending = !hadConfirmedDrag ? this._pendingMenu : null;
    this._pendingMenu = null;
    return pending;
  }

  hasScheduledOpen() {
    return Boolean(this._openTimer);
  }

  cancelScheduledOpen() {
    if (this._openTimer) {
      clearTimeout(this._openTimer);
      this._openTimer = null;
    }
  }

  scheduleOpen(delayMs, menuData, onSelect, shouldAbort = null) {
    this.cancelScheduledOpen();
    if (!menuData) return;

    this._openTimer = setTimeout(() => {
      this._openTimer = null;
      if (typeof shouldAbort === 'function' && shouldAbort()) return;

      const { event: menuEvent, hits, point, shift, options } = menuData;
      this.open(menuEvent, hits, (chosenHit) => {
        if (typeof onSelect === 'function') {
          onSelect(chosenHit, point, shift);
        }
      }, options);
    }, delayMs);
  }

  close() {
    this.cancelScheduledOpen();
    this.clearPendingMenu();
    this.popover.close();
    this.activeHits = [];
    this.onSelectCallback = null;
    this._clearPreviews();
  }

  cleanup() {
    this.close();
  }
}