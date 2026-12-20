/**
 * tools/select/SelectTool.js - Herramienta de Selección con Submódulos Delegados
 */

import { BaseTool } from '../BaseTool.js';
import { HandleSelectionHandler } from './helpers/HandleSelectionHandler.js';
import { BoxSelectHandler } from './helpers/BoxSelectHandler.js';
import { ParametricGripHandler } from './helpers/ParametricGripHandler.js';
import { SegmentEditHandler } from './helpers/SegmentEditHandler.js';
import { SelectionMenuHandler } from './helpers/SelectionMenuHandler.js';
import { SelectionDragHandler } from './helpers/SelectionDragHandler.js';
import { EditModeMenuResolver } from './helpers/EditModeMenuResolver.js';
import { SelectKeyHandler } from './helpers/SelectKeyHandler.js';
import { BaseEntity } from '../../entities/BaseEntity.js';

export class SelectTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('select');
    this.promptText = 'Comando:';

    this.boxSelectHandler = new BoxSelectHandler(cadService, cadRuntime);
    this.handleModule = new HandleSelectionHandler(cadService, cadRuntime);
    this.parametricHandler = new ParametricGripHandler(cadService, cadRuntime);
    this.segmentEditHandler = new SegmentEditHandler(cadService, cadRuntime);
    this.selectionMenuHandler = new SelectionMenuHandler(cadService, cadRuntime);
    this.dragHandler = new SelectionDragHandler(cadService, cadRuntime);
    this.editMenuResolver = new EditModeMenuResolver(
      cadService,
      cadRuntime,
      this.handleModule,
      this.segmentEditHandler,
      this.selectionMenuHandler,
      this.parametricHandler
    );
    this.keyHandler = new SelectKeyHandler(this);
    this.activeModule = null;
    this._lastGroupClick = null;

    this.preservesSelection = 'all';
    this.preservesEditMode = true;
    this.clearsHudOnActivate = true;
    this.cursorMode = 'select';
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || null;
  }

  _refreshView() {
    const selectionManager = this.service?.selectionManager;
    if (typeof selectionManager?._refreshRender === 'function') {
      selectionManager._refreshRender({ stroke: true, handles: true, updateView: true });
      return;
    }
    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime?.selectionRenderer?.renderBezierHandles?.();
    const paperInst = this._getPaper();
    if (paperInst?.view) paperInst.view.update();
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _isEntitySelected(item) {
    const raw = this._resolvePaperItem(item);
    if (!raw) return false;
    return (this.service.selectedEntities || []).some((entry) => this._resolvePaperItem(entry) === raw);
  }

  _applyEntitySelection(targetItem, point, isShift, enableDrag = true, nativeEvent = null) {
    const domainEntity = BaseEntity.fromItem(targetItem) || targetItem;
    const isAlreadySelected = this._isEntitySelected(domainEntity);
    let didChangeSelection = false;

    if (isShift) {
      if (isAlreadySelected) {
        this.service.deselectEntity(domainEntity);
      } else {
        this.service.selectEntity(domainEntity, true);
      }
      didChangeSelection = true;
    } else if (!isAlreadySelected) {
      this.service.selectEntity(domainEntity, false);
      didChangeSelection = true;
    }

    if (enableDrag) {
      this.dragHandler.prepareDrag(targetItem, point, nativeEvent);
    }

    if (didChangeSelection) {
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
    } else {
      this._refreshView();
    }
  }

  _scheduleDelayedMenu(menuData, onChoice) {
    if (!menuData) return;
    this.selectionMenuHandler.scheduleOpen(
      260,
      menuData,
      onChoice,
      () => (
        this.dragHandler.isDragging() ||
        this.segmentEditHandler.isDragging() ||
        Boolean(this.boxSelectHandler.selectionStartPoint)
      )
    );
  }

  _handleOverlappingEntities(hits, event, isShift) {
    if (isShift) {
      const unselectedHits = hits.filter((h) => !this._isEntitySelected(h.entity));

      if (unselectedHits.length >= 2) {
        const clickPoint = event.point.clone();
        this.selectionMenuHandler.open(event.event, unselectedHits, (chosenHit) => {
          this._applyEntitySelection(chosenHit.entity, clickPoint, true, false);
        });
        return;
      }

      if (unselectedHits.length === 1) {
        this._applyEntitySelection(unselectedHits[0].entity, event.point, true, true, event.event);
        return;
      }

      this._applyEntitySelection(hits[0].entity, event.point, true, false);
      return;
    }

    const alreadySelectedHit = hits.find((h) => this._isEntitySelected(h.entity));

    if (alreadySelectedHit) {
      this._applyEntitySelection(alreadySelectedHit.entity, event.point, false, true, event.event);
      this.selectionMenuHandler.setPendingMenu(
        {
          hits,
          event: event.event,
          point: event.point.clone(),
          shift: false
        },
        (chosenHit, pt, shift) => this._applyEntitySelection(chosenHit.entity, pt, shift, false)
      );
      return;
    }

    const clickPoint = event.point.clone();
    this.selectionMenuHandler.open(event.event, hits, (chosenHit) => {
      this._applyEntitySelection(chosenHit.entity, clickPoint, false, false);
    });
  }

  onMouseDown(event) {
    if (event.event && (event.event.button === 2 || event.event.which === 3)) {
      return;
    }

    this.selectionMenuHandler.cancelScheduledOpen();
    this.selectionMenuHandler.clearPendingMenu();

    const now = Date.now();
    const isShift = Boolean(event.event?.shiftKey);
    const paperInst = this._getPaper();
    const zoom = paperInst?.view?.zoom || 1;

    if (this.selectionMenuHandler.isOpen() || this.selectionMenuHandler.wasDismissedRecently) {
      this.selectionMenuHandler.close();
      this.selectionMenuHandler.wasDismissedRecently = false;
      this.segmentEditHandler.tryDoubleClickSelected(isShift, now);
      return;
    }

    this.runtime.hud.clear();
    this.runtime.hoveredHandle = null;
    this.runtime.hoveredCurve = null;
    if (this.service.hoveredEntity) {
      this.runtime.clearHoverHighlight();
    }

    if (this.segmentEditHandler.tryStartInsertOnMouseDown(event, zoom)) {
      return;
    }

    const editOutcome = this.editMenuResolver.handleMouseDown(event, isShift, zoom);
    if (editOutcome?.handled) {
      this.activeModule = editOutcome.activeModule || null;
      return;
    }

    const hitGrip = this.parametricHandler.hitTest(event.point);
    if (hitGrip) {
      this.activeModule = this.parametricHandler;
      this.activeModule.onMouseDown(event, hitGrip);
      return;
    }

    const hasActiveSubSelection =
      (this.service.selectedSegments?.length || 0) > 0 ||
      (this.service.selectedHandles?.length || 0) > 0 ||
      (this.service.selectedCurves?.length || 0) > 0 ||
      (this.service.selectedParametricGrips?.length || 0) > 0;

    const activeGroupId = this.service.activeGroupId || null;
    const hits = this.selectionMenuHandler.getSortedHits(event.point, 8 / zoom).filter((h) => {
      if (activeGroupId && this.service.selectionManager?.getEntityGroupId?.(h.entity) !== activeGroupId) {
        return false;
      }
      if (!hasActiveSubSelection) return true;
      const rawHit = this._resolvePaperItem(h.entity);
      const domainHit = BaseEntity.fromItem(rawHit);
      if (domainHit?.hasParametricGrips?.() || domainHit?.type === 'circle' || domainHit?.type === 'arc' || domainHit?.type === 'ellipse') return true;
      const isEditingTarget = (this.service.editingEntities || []).some(
        (ed) => this._resolvePaperItem(ed) === rawHit
      );
      return !isEditingTarget;
    });

    if (hits.length > 0) {
      const alreadySelectedHit = !isShift
        ? hits.find((h) => this._isEntitySelected(h.entity))
        : null;
      const activeHit = alreadySelectedHit || hits[0];
      const targetItem = activeHit.entity;
      const targetGroupId = this.service.selectionManager?.getEntityGroupId?.(targetItem) || null;

      if (targetGroupId && targetGroupId !== activeGroupId) {
        const isDoubleClick =
          this._lastGroupClick &&
          this._lastGroupClick.groupId === targetGroupId &&
          (now - this._lastGroupClick.time) < 350;
        if (isDoubleClick) {
          this._lastGroupClick = null;
          this.selectionMenuHandler.clearPendingMenu();
          this.service.enterGroupEditMode(targetGroupId);
          return;
        }
        this._lastGroupClick = { groupId: targetGroupId, time: now };
      } else {
        this._lastGroupClick = null;
      }

      if (this.segmentEditHandler.tryEnterEditModeOnDoubleClick(targetItem, isShift, now)) {
        this.selectionMenuHandler.clearPendingMenu();
        const isCtrlOrCmd = Boolean(event?.event?.ctrlKey || event?.event?.metaKey || this.service?.isCtrlOrCmdPressed);
        this.segmentEditHandler._setInsertCursor(isCtrlOrCmd);
        return;
      }

      if (hits.length > 1) {
        this._handleOverlappingEntities(hits, event, isShift);
        return;
      }

      this._applyEntitySelection(targetItem, event.point, isShift, true, event.event);
      
    } else {
      this._lastGroupClick = null;
      this.segmentEditHandler.resetClickHistory();
      if (!isShift) {
        this.service.deselectAllEntities();
      }
      this.boxSelectHandler.startBox(event.point);
    }
  }

  onMouseDrag(event) {
    if (this.selectionMenuHandler.isOpen()) return;
    this.selectionMenuHandler.cancelScheduledOpen();

    if (this.segmentEditHandler.onInsertMouseDrag(event)) {
      return;
    }

    if (this.activeModule) {
      this.activeModule.onMouseDrag(event);
      if (this.activeModule.session?.isConfirmed) {
        this.selectionMenuHandler.clearPendingMenu();
      }
      return;
    }

    const isBoxSelecting = Boolean(this.boxSelectHandler.selectionStartPoint);
    if (!isBoxSelecting && this.segmentEditHandler.onMouseDrag(event)) {
      if (this.segmentEditHandler.isDragging()) {
        this.selectionMenuHandler.clearPendingMenu();
      }
      return;
    }

    if (!isBoxSelecting && this.dragHandler.onMouseDrag(event)) {
      if (this.dragHandler.isDragging()) {
        this.selectionMenuHandler.clearPendingMenu();
      }
      return;
    }

    this.runtime.hud.clear();
    if (isBoxSelecting) {
      this.boxSelectHandler.updateBox(event.point);
    }
  }

  onMouseUp(event) {
    if (this.selectionMenuHandler.isOpen()) return;

    if (this.segmentEditHandler.onInsertMouseUp()) {
      this.cleanBox();
      return;
    }

    const hadConfirmedDrag =
      Boolean(this.activeModule?.session?.isConfirmed) ||
      this.segmentEditHandler.isDragging() ||
      this.dragHandler.isDragging();

    const pendingMenu = this.selectionMenuHandler.consumePendingMenu(hadConfirmedDrag);

    if (this.activeModule) {
      this.activeModule.onMouseUp(event);
      this.activeModule = null;
      this.runtime.clearPivotMarker();
      this.runtime.hud.clear();
      if (pendingMenu) {
        this._scheduleDelayedMenu(pendingMenu.menuData, pendingMenu.onSelect);
      }
      return;
    }

    if (this.segmentEditHandler.onMouseUp()) {
      this.cleanBox();
      if (pendingMenu) {
        this._scheduleDelayedMenu(pendingMenu.menuData, pendingMenu.onSelect);
      }
      return;
    }

    this.dragHandler.onMouseUp();

    if (pendingMenu) {
      this.cleanBox();
      this._scheduleDelayedMenu(pendingMenu.menuData, pendingMenu.onSelect);
      return;
    }

    if (this.boxSelectHandler.selectionStartPoint) {
      this.boxSelectHandler.finishBox(event.point, event.event.shiftKey);
    }

    this.cleanBox();
  }

  onMouseMove(event) {
    if (this.selectionMenuHandler.isOpen()) return;

    this.runtime.hud.clear();

    if (this.boxSelectHandler.selectionStartPoint || this.dragHandler.isDragging()) {
      return;
    }

    if (this.parametricHandler.handleHover(event.point)) {
      return;
    }

    const zoom = this._getPaper()?.view?.zoom || 1;
    const isCtrlOrCmd = Boolean(event?.event?.ctrlKey || event?.event?.metaKey || this.service?.isCtrlOrCmdPressed);
    if (this.segmentEditHandler.handleInsertHover(event.point, zoom, isCtrlOrCmd)) {
      return;
    }

    const isEntityMode = (this.service.editingEntities?.length || 0) === 0;
    this.dragHandler.setCopyCursor(isEntityMode && isCtrlOrCmd);

    if (this.segmentEditHandler.handleHover(event.point, zoom)) {
      return;
    }

    this.selectionMenuHandler.handleHover(event.point, zoom);
  }

  cleanBox() {
    this.selectionMenuHandler.close();
    this.boxSelectHandler.clean();
    this.runtime.clearPivotMarker();
    this.runtime.hud.clearDragRubberBand();
    this.handleModule.reset();
    this.parametricHandler.reset();
    this.segmentEditHandler.reset();
    this.dragHandler.reset();

    this.runtime.selectedHandle = null;
    this.runtime.hoveredHandle = null;
    this.runtime.hoveredCurve = null;
    this.runtime.clearHoverHighlight();

    if (this.service?.isCtrlOrCmdPressed) {
      if ((this.service.editingEntities?.length || 0) > 0) {
        this.segmentEditHandler._setInsertCursor(true);
      } else {
        this.dragHandler.setCopyCursor(true);
      }
    }

    this._refreshView();
  }

  onContextMenu(event) {
    return this.keyHandler.onContextMenu(event);
  }

  onKeyDown(event) {
    const key = event.key || event.code;

    if (key === 'Tab') {
      const hasSelection = (this.service.selectedEntities?.length || 0) > 0;
      const isEditingNodes = (this.service.editingEntities?.length || 0) > 0;

      if (this.service.activeGroupId) {
        if (!hasSelection && !isEditingNodes) {
          event.preventDefault?.();
          return this.service.exitGroupEditMode({ selectGroup: true });
        }
        // Con algo seleccionado o en edición, deja que SelectKeyHandler maneje Tab
      } else {
        const firstSelected = this.service.selectedEntities?.[0];
        const groupId = this.service.selectionManager?.getEntityGroupId?.(firstSelected);
        if (groupId) {
          event.preventDefault?.();
          return this.service.enterGroupEditMode(groupId);
        }
      }
    }

    if (key === 'Escape' && this.runtime?.rectCornerRadiusSession?.hasSelection?.()) {
      return this.runtime.rectCornerRadiusSession.clear();
    }
    if (key === 'Escape' && this.service.activeGroupId && (this.service.editingEntities?.length || 0) === 0) {
      return this.service.exitGroupEditMode({ selectGroup: true });
    }
    if (this.keyHandler.onKeyDown(event)) return true;
    if (key === 'Escape') {
      return super.onKeyDown(event);
    }
    return false;
  }

  cancel() {
    this.keyHandler.cancel();
  }

  cleanup() {
    this.selectionMenuHandler.cancelScheduledOpen();
    this.selectionMenuHandler.cleanup();
    super.cleanup();
  }
}