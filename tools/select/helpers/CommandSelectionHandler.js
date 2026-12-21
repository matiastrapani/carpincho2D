/**
 * tools/select/CommandSelectionHandler.js - Fase interactiva de selección CAD para herramientas de modificación
 */

import { BoxSelectHandler } from './BoxSelectHandler.js';
import { SelectionMenuHandler } from './SelectionMenuHandler.js';
import { HandleSelectionHandler } from './HandleSelectionHandler.js';
import { SegmentEditHandler } from './SegmentEditHandler.js';
import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';

export class CommandSelectionHandler {
  constructor(cadService, cadRuntime, options = {}) {
    if (!cadService || !cadRuntime) {
      throw new Error('CommandSelectionHandler requiere instancias válidas de cadService y cadRuntime.');
    }

    this.service = cadService;
    this.runtime = cadRuntime;
    this.commandLabel = options.commandLabel || 'Comando';
    this.setPromptFn = typeof options.setPrompt === 'function' ? options.setPrompt : null;
    this.onRefreshFn = typeof options.onRefresh === 'function' ? options.onRefresh : null;
    this.onSelectionChangedFn = typeof options.onSelectionChanged === 'function' ? options.onSelectionChanged : null;
    this.entitiesOnly = Boolean(options.entitiesOnly);
    this.entityFilterFn = typeof options.entityFilter === 'function' ? options.entityFilter : null;
    this.allowGrouped = options.allowGrouped !== undefined ? Boolean(options.allowGrouped) : true;

    this.boxSelectHandler = new BoxSelectHandler(cadService, cadRuntime);
    this.selectionMenuHandler = new SelectionMenuHandler(cadService, cadRuntime);
    this.handleModule = new HandleSelectionHandler(cadService, cadRuntime);
    this.segmentEditHandler = new SegmentEditHandler(cadService, cadRuntime);
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || null;
  }

  _setPrompt(text) {
    if (this.setPromptFn) {
      this.setPromptFn(text);
    } else if (typeof this.runtime?.setPrompt === 'function') {
      this.runtime.setPrompt(text);
    }
  }

  _notifySelectionChanged() {
    this.onSelectionChangedFn?.(this.service.selectedEntities || []);
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _isLayerEditable(entity) {
    const paperItem = this._resolvePaperItem(entity);
    if (!paperItem || !paperItem.parent) return false;
    const layerId = String(paperItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.service.layerManager?.layers?.get(layerId);
    return !layer || (!layer.locked && layer.visible !== false);
  }

  _isEntityAllowed(entity) {
    if (!this._isLayerEditable(entity)) return false;
    if (!this.allowGrouped) {
      const paperItem = this._resolvePaperItem(entity);
      const groupId = paperItem?.data?.groupId || entity?.data?.groupId || null;
      const activeGroupId = this.service.selectionManager?.activeGroupId || null;
      if (activeGroupId ? groupId !== activeGroupId : Boolean(groupId)) return false;
    }
    return this.entityFilterFn ? Boolean(this.entityFilterFn(entity)) : true;
  }

  _isEntityInList(list, entity) {
    const targetItem = this._resolvePaperItem(entity);
    if (!targetItem) return false;
    return (list || []).some((entry) => this._resolvePaperItem(entry) === targetItem);
  }

  _toDomainEntity(entity) {
    return BaseEntity.fromItem(entity) || entity;
  }

  hasValidSelection() {
    const hasEntities = (this.service.selectedEntities || []).some((ent) => this._isEntityAllowed(ent));
    if (this.entitiesOnly) {
      return hasEntities;
    }

    const hasSegments = (this.service.selectedSegments || []).some((seg) => this._isLayerEditable(seg?.path));
    const hasHandles = (this.service.selectedHandles || []).some((h) => this._isLayerEditable(h?.segment?.path));
    const hasParametricGrips = (this.service.selectedParametricGrips || []).some(
      (g) => this._isLayerEditable(g?.entity)
    );
    return hasEntities || hasSegments || hasHandles || hasParametricGrips;
  }

  isMenuOpen() {
    return this.selectionMenuHandler.isOpen();
  }

  closeMenu() {
    this.selectionMenuHandler.close();
  }

  refreshSelectionVisuals() {
    if (this.onRefreshFn) {
      this.onRefreshFn();
    }

    const isEditMode = !this.entitiesOnly && (this.service.editingEntities || []).length > 0;
    const entitiesCount = (this.service.selectedEntities || []).filter((ent) => this._isEntityAllowed(ent)).length;
    const segmentsCount = this.entitiesOnly ? 0 : (this.service.selectedSegments || []).length;
    const handlesCount = this.entitiesOnly
      ? 0
      : (this.service.selectedHandles || []).filter(
          (h) => !this.service.selectedSegments?.includes(h.segment)
        ).length;
    const gripsCount = this.entitiesOnly ? 0 : (this.service.selectedParametricGrips || []).length;
    const total = entitiesCount + segmentsCount + handlesCount + gripsCount;

    if (total > 0) {
      this._setPrompt(
        isEditMode
          ? `${this.commandLabel} (${total} seleccionado${total === 1 ? '' : 's'}) — Selecciona nodos/tiradores (Shift alterna) o presiona Enter / clic derecho:`
          : `${this.commandLabel} (${total} seleccionado${total === 1 ? '' : 's'}) — Clic/recuadro suma, Shift resta, Enter continúa:`
      );
    } else {
      this._setPrompt(
        isEditMode
          ? `${this.commandLabel} — Selecciona nodos o tiradores (Shift alterna) y presiona Enter / clic derecho:`
          : `${this.commandLabel} — Selecciona objetos (clic/recuadro suma, Shift resta):`
      );
    }
  }

  /**
   * Selección de 1 entidad única con soporte nativo de menú de superposición (SelectionMenuHandler).
   * Devuelve true si resolvió un clic sobre entidad (directo o abriendo menú).
   */
  pickSingleEntity(event, { filter = null, onPicked = null } = {}) {
    if (!event?.point) return false;
    this.selectionMenuHandler.close();

    const zoom = this._getPaper()?.view?.zoom || 1;
    const rawHits = this.selectionMenuHandler.getSortedHits(event.point, 8 / zoom);
    const validHits = rawHits.filter((h) => {
      if (!this._isEntityAllowed(h?.entity)) return false;
      return typeof filter === 'function' ? Boolean(filter(h.entity)) : true;
    });

    if (validHits.length === 0) return false;

    if (validHits.length > 1) {
      this.selectionMenuHandler.open(event.event, validHits, (chosenHit) => {
        if (chosenHit?.entity) {
          onPicked?.(this._toDomainEntity(chosenHit.entity));
        }
      });
      return true;
    }

    onPicked?.(this._toDomainEntity(validHits[0].entity));
    return true;
  }

  _selectEditModeEdge(point, targetItem, hitResult, isShift) {
    if (this.entitiesOnly) return false;
    return this.segmentEditHandler.selectEdgeAt(point, targetItem, hitResult, isShift, { onAfterChange: () => this.refreshSelectionVisuals() });
  }

  _toggleOrSelectEntity(target, isShift) {
    if (!this._isEntityAllowed(target)) return;
    const domainTarget = this._toDomainEntity(target);

    if (isShift) {
      if (this._isEntityInList(this.service.selectedEntities, domainTarget)) {
        this.service.deselectEntity(domainTarget);
      } else {
        this.service.selectEntity(domainTarget, true);
      }
    } else if (!this._isEntityInList(this.service.selectedEntities, domainTarget)) {
      this.service.selectEntity(domainTarget, true);
    }
    this._notifySelectionChanged();
    this.refreshSelectionVisuals();
  }

  onMouseDown(event) {
    if (!event || (event.event && (event.event.button === 2 || event.event.which === 3 || event.event.button !== 0))) {
      return;
    }

    const now = Date.now();
    const isShift = Boolean(event.event?.shiftKey);

    if (this.selectionMenuHandler.isOpen() || this.selectionMenuHandler.wasDismissedRecently) {
      this.selectionMenuHandler.close();
      this.selectionMenuHandler.wasDismissedRecently = false;
      if (!this.entitiesOnly && this.segmentEditHandler.tryDoubleClickSelected(isShift, now)) {
        this.refreshSelectionVisuals();
      }
      return;
    }

    if (this.service.hoveredEntity) {
      this.runtime.clearHoverHighlight();
    }

    if (!this.entitiesOnly) {
      const handlesGroup = this.runtime.controlHandlesGroup;
      if (handlesGroup) {
        const zoom = this._getPaper()?.view?.zoom || 1;
        const hitGrip = handlesGroup.hitTest(event.point, {
          fill: true,
          stroke: true,
          tolerance: 8 / zoom,
          match: (res) => {
            if (!res.item?.data?.isParametricGrip || res.item.data.isParametricEdge) return false;
            const gripDomain = this._toDomainEntity(res.item.data.entity);
            return gripDomain?.type === 'circle' && this._isEntityInList(this.service.editingEntities, gripDomain);
          }
        });
        if (hitGrip?.item?.data) {
          const gripDomain = this._toDomainEntity(hitGrip.item.data.entity);
          const gripId = hitGrip.item.data.gripId;
          if (!this._isEntityInList(this.service.selectedEntities, gripDomain)) {
            const sm = this.service.selectionManager;
            if (isShift) {
              if (sm?.isSelectedParametricGrip?.(gripDomain, gripId)) {
                sm.deselectParametricGrip(gripDomain, gripId);
              } else {
                sm?.selectParametricGrip?.(gripDomain, gripId, true);
              }
            } else {
              sm?.selectParametricGrip?.(gripDomain, gripId, false);
            }
            this.refreshSelectionVisuals();
            return;
          }
        }
      }

      const hitHandle = this.handleModule.hitTest(event.point);
      if (hitHandle) {
        const segPath = hitHandle.item?.data?.segment?.path || hitHandle.segment?.path;
        if (!(segPath && this._isEntityInList(this.service.selectedEntities, segPath))) {
          this.handleModule.onMouseDown(event, hitHandle);
          this.handleModule.reset();
          this.refreshSelectionVisuals();
          return;
        }
      }
    }

    const zoom = this._getPaper()?.view?.zoom || 1;
    const rawHits = this.selectionMenuHandler.getSortedHits(event.point, 8 / zoom);
    const hits = rawHits.filter((h) => this._isEntityAllowed(h?.entity));

    if (hits.length > 0) {
      const targetItem = hits[0].entity;

      if (!this.entitiesOnly && this.segmentEditHandler.tryEnterEditModeOnDoubleClick(targetItem, isShift, now)) {
        this.refreshSelectionVisuals();
        return;
      }

      if (!this.entitiesOnly) {
        const editingHit = hits.find((h) => this._isEntityInList(this.service.editingEntities, h.entity));
        if (editingHit && this._selectEditModeEdge(event.point, editingHit.entity, editingHit.hitResult, isShift)) {
          return;
        }
      }

      if (hits.length > 1) {
        this.selectionMenuHandler.open(event.event, hits, (chosenHit) => {
          this._toggleOrSelectEntity(chosenHit.entity, isShift);
        });
        return;
      }

      this._toggleOrSelectEntity(targetItem, isShift);
      return;
    }

    this.segmentEditHandler.resetClickHistory();
    this.boxSelectHandler.startBox(event.point);
  }

  onMouseMove(event) {
    if (!event?.point || this.selectionMenuHandler.isOpen() || this.boxSelectHandler.selectionStartPoint) {
      return;
    }

    const zoom = this._getPaper()?.view?.zoom || 1;
    if (!this.entitiesOnly && this.segmentEditHandler.handleHover(event.point, zoom)) {
      return;
    }

    this.selectionMenuHandler.handleHover(event.point, zoom);
    if (this.service.hoveredEntity && !this._isEntityAllowed(this.service.hoveredEntity)) {
      this.runtime.clearHoverHighlight();
    }
  }

  onMouseDrag(event) {
    if (!event?.point || this.selectionMenuHandler.isOpen()) return;

    if (this.boxSelectHandler.selectionStartPoint) {
      this.runtime.hud.clear();
      this.boxSelectHandler.updateBox(event.point);
    }
  }

  onMouseUp(event) {
    if (this.selectionMenuHandler.isOpen()) return;

    if (this.boxSelectHandler.selectionStartPoint && event?.point) {
      const startPt = this.boxSelectHandler.selectionStartPoint;
      const isShift = Boolean(event.event?.shiftKey);
      const zoom = this._getPaper()?.view?.zoom || 1;
      const isEmptyClick = startPt.getDistance(event.point) < 3 / zoom;
      const isEditMode = !this.entitiesOnly && (this.service.editingEntities || []).length > 0;
      this.boxSelectHandler.finishBox(event.point, isShift, { additive: !isEditMode });
      if (this.entityFilterFn) {
        (this.service.selectedEntities || []).filter((ent) => !this._isEntityAllowed(ent)).forEach((ent) => this.service.deselectEntity(ent));
      }
      if (isEmptyClick && !isShift && isEditMode) this.service.deselectAllHandles();
      this._notifySelectionChanged();
      this.refreshSelectionVisuals();
    }
  }

  onKeyDown(event, { onConfirm } = {}) {
    const key = event.key || event.code;

    if (!this.entitiesOnly && (event.ctrlKey || event.metaKey) && (key.toLowerCase() === 'a' || event.code === 'KeyA')) {
      if (this.segmentEditHandler.selectAllSegments(event)) {
        this.refreshSelectionVisuals();
        return true;
      }
    }

    if (key === 'Enter' || key === ' ') {
      if (this.hasValidSelection()) {
        if (typeof onConfirm === 'function') {
          onConfirm();
        }
      } else {
        this._setPrompt(`${this.commandLabel} — No hay elementos seleccionados. Selecciona objetos o nodos primero:`);
      }
      return true;
    }

    if (key === 'Escape') {
      if (this.selectionMenuHandler.isOpen()) {
        this.selectionMenuHandler.close();
        return true;
      }

      if (this.hasValidSelection()) {
        this.service.deselectAllEntities();
        if (!this.entitiesOnly) {
          this.service.deselectAllSegments();
          this.service.deselectAllHandles();
          this.service.selectionManager?.deselectAllParametricGrips?.();
        }
        this.boxSelectHandler.clean();
        this._notifySelectionChanged();
        this.refreshSelectionVisuals();
        return true;
      }

      if (!this.entitiesOnly && this.service.editingEntities?.length > 0) {
        this.service.selectionManager.exitEditMode();
        this.refreshSelectionVisuals();
        return true;
      }
    }

    return false;
  }

  reset() {
    this.boxSelectHandler.clean();
    this.selectionMenuHandler.close();
    this.handleModule.reset();
    this.segmentEditHandler.reset();
    this.runtime.hoveredHandle = null;
    this.runtime.hoveredCurve = null;
    if (this.service.hoveredEntity) {
      this.runtime.clearHoverHighlight();
    }
  }

  cleanup() {
    this.selectionMenuHandler.cleanup();
    this.reset();
  }
}