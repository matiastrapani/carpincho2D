/**
 * tools/select/SelectKeyHandler.js - Gestión de teclado, menú contextual y cancelación en SelectTool
 */

import { TransformEntityCommand } from '../../../services/commands/cadCommands.js';
import { PolylineNodeCommand } from '../../../services/commands/EditCommands.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';

export class SelectKeyHandler {
  constructor(tool) {
    this.tool = tool;
    this.service = tool.service;
    this.runtime = tool.runtime;
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || null;
  }

  onContextMenu(event) {
    const { selectionMenuHandler } = this.tool;
    if (selectionMenuHandler.isOpen()) {
      selectionMenuHandler.close();
      return true;
    }

    const hoveredGrip = this.runtime?.hoveredParametricGrip;
    if (hoveredGrip?.entity?.type === 'rectangle' && typeof hoveredGrip.entity.applyLastCornerRadius === 'function') {
      const rectEntity = hoveredGrip.entity;
      const cornerIdx = Number.parseInt(String(hoveredGrip.gripId || '').replace('corner_', ''), 10);
      if (Number.isInteger(cornerIdx)) {
        const isCmd = Boolean(event?.ctrlKey || event?.metaKey || event?.event?.ctrlKey || event?.event?.metaKey);
        const initialState = rectEntity.getTransformState();
        rectEntity.applyLastCornerRadius(cornerIdx, { allCorners: isCmd });
        const finalState = rectEntity.getTransformState();
        if (initialState && finalState) {
          const cmd = new TransformEntityCommand(this.service, rectEntity, initialState, finalState);
          this.service.executeCommand(cmd);
        }
        this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
        this.runtime?.selectionRenderer?.renderBezierHandles?.();
        this._getPaper()?.view?.update?.();
        return true;
      }
    }

    if (this.service.hoveredEntity) {
      this.runtime.clearHoverHighlight();
    }

    const hasActiveInteraction = Boolean(
      this.tool.activeModule ||
      this.tool.boxSelectHandler?.selectionStartPoint ||
      this.tool.dragHandler?.isDragging?.() ||
      this.tool.segmentEditHandler?.isDragging?.() ||
      selectionMenuHandler.hasScheduledOpen?.()
    );

    const cm = this.runtime?.consoleManager;
    if (!hasActiveInteraction && cm?.lastVisibilityLockCommand) {
      return Boolean(cm.executeVisibilityLockCommand(cm.lastVisibilityLockCommand, { fromConsole: false }));
    }

    return false;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    const targetTag = event.target?.tagName;
    const isConsoleInput = Boolean(this.runtime?.consoleManager?.isInputElement?.(event.target));
    const isOtherInputFocused = !isConsoleInput && (
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(targetTag) || event.target?.isContentEditable
    );

    if (key === 'Meta' || key === 'Control') {
      this.tool.parametricGripHandler?.refreshRectCornerDragModifiers?.(event);
      if ((this.service.editingEntities?.length || 0) === 0) {
        this.tool.dragHandler?.setCopyCursor?.(true);
      }
    }

    if (!isOtherInputFocused && (event.ctrlKey || event.metaKey) && (key.toLowerCase() === 'a' || event.code === 'KeyA')) {
      if (isConsoleInput && event.target.value.length > 0) return false;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (this.service.editingEntities?.length > 0) {
        return this.tool.segmentEditHandler.selectAllSegments(event);
      }
      this.service.selectionManager.selectAll();
      return true;
    }

    if (!isOtherInputFocused && (key === 'Backspace' || key === 'Delete')) {
      if (isConsoleInput && event.target.value.length > 0) return false;

      const selectedHandles = this.service.selectedHandles || [];
      if (selectedHandles.length > 0) {
        const paperInst = this._getPaper();
        const byPath = new Map();

        for (const h of selectedHandles) {
          const seg = h?.segment;
          const path = seg?.path;
          if (!seg || !path || (h.type !== 'handleIn' && h.type !== 'handleOut')) continue;
          if (!byPath.has(path)) byPath.set(path, []);
          byPath.get(path).push(h);
        }

        if (byPath.size > 0) {
          if (typeof event.preventDefault === 'function') event.preventDefault();

          const snapshot = (p) => (p?.segments || []).map((s) => ({
            point: s.point.clone(),
            handleIn: s.handleIn.clone(),
            handleOut: s.handleOut.clone()
          }));

          const commands = [];
          for (const [path, handles] of byPath.entries()) {
            const initialSegments = snapshot(path);
            let changed = false;
            for (const h of handles) {
              const vec = h.segment[h.type];
              if (vec && !vec.isZero()) {
                h.segment[h.type] = paperInst ? new paperInst.Point(0, 0) : vec.multiply(0);
                changed = true;
              }
            }
            if (changed) {
              const finalSegments = snapshot(path);
              commands.push(new PolylineNodeCommand(this.service, path, initialSegments, finalSegments, {
                label: 'Resetear tiradores'
              }));
            }
          }

          if (commands.length === 1) {
            this.service.executeCommand(commands[0]);
          } else if (commands.length > 1) {
            this.service.executeCommand({
              getDescription: () => ({ tag: 'NODOS', label: 'Resetear tiradores' }),
              execute: () => commands.forEach((c) => c.execute()),
              undo: () => [...commands].reverse().forEach((c) => c.undo())
            });
          }

          this.service.deselectAllHandles?.();
          this.runtime?.cadUI?.updateUndoRedoUI?.();
          this.tool._refreshView();
          return true;
        }
      }

      const selectedGrips = this.service.selectedParametricGrips || [];
      const bsplineGrips = selectedGrips.filter((g) => {
        const ent = BaseEntity.fromItem(g?.entity) || g?.entity;
        return ent?.type === 'bspline' && typeof g?.gripId === 'string' && g.gripId.startsWith('cp_');
      });

      if (bsplineGrips.length > 0) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        const byEntity = new Map();
        for (const g of bsplineGrips) {
          const ent = BaseEntity.fromItem(g.entity) || g.entity;
          const idx = Number(g.gripId.slice(3));
          if (!Number.isInteger(idx)) continue;
          if (!byEntity.has(ent)) byEntity.set(ent, []);
          byEntity.get(ent).push(idx);
        }

        let removedAny = false;
        for (const [ent, indices] of byEntity.entries()) {
          const uniqueSortedDesc = [...new Set(indices)].sort((a, b) => b - a);
          const initialState = ent.getTransformState?.();
          let entityChanged = false;
          for (const idx of uniqueSortedDesc) {
            if (ent.removeControlPoint(idx)) entityChanged = true;
          }
          if (entityChanged) {
            removedAny = true;
            const finalState = ent.getTransformState?.();
            if (initialState && finalState) {
              const cmd = new TransformEntityCommand(this.service, ent, initialState, finalState);
              this.service.executeCommand(cmd);
            }
          }
        }

        if (removedAny) {
          this.service.selectedParametricGrips = selectedGrips.filter((g) => !bsplineGrips.includes(g));
          this.tool._refreshView();
          return true;
        }
      }
    }

    if (key === 'Escape') {
      const { selectionMenuHandler } = this.tool;
      if (selectionMenuHandler.hasScheduledOpen() || selectionMenuHandler.isOpen()) {
        selectionMenuHandler.close();
        return true;
      }

      if (this.cancelActiveDrag()) return true;

      const hasSelection =
        this.service.selectedEntities?.length > 0 ||
        this.service.selectedSegments?.length > 0 ||
        this.service.selectedHandles?.length > 0 ||
        this.service.selectedParametricGrips?.length > 0;

      if (hasSelection) {
        this.service.deselectAllEntities();
        this.service.deselectAllSegments();
        this.service.deselectAllHandles();
        this.service.selectionManager?.deselectAllParametricGrips?.();
        this.tool.cleanBox();
        return true;
      }

      if (this.service.editingEntities?.length > 0) {
        this.service.selectionManager.exitEditMode();
        this.runtime.setPrompt('Comando:');
        return true;
      }
    }

    return false;
  }

  onKeyUp(event) {
    const key = event?.key || event?.code;
    if (key === 'Meta' || key === 'Control') {
      this.tool.parametricGripHandler?.refreshRectCornerDragModifiers?.(event);
      if (!this.tool.dragHandler?.isDragging?.()) {
        this.tool.dragHandler?.setCopyCursor?.(false);
      }
    }
    return false;
  }

  cancelActiveDrag() {
    let cancelled = false;
    const {
      activeModule,
      segmentEditHandler,
      dragHandler,
      boxSelectHandler,
      selectionMenuHandler
    } = this.tool;

    selectionMenuHandler.clearPendingMenu();

    if (activeModule) {
      if (typeof activeModule.cancelDrag === 'function') {
        activeModule.cancelDrag();
      } else {
        activeModule.reset();
      }
      this.tool.activeModule = null;
      cancelled = true;
    } else if (segmentEditHandler.isDragging() || segmentEditHandler.session?.mouseStartPt) {
      segmentEditHandler.cancelDrag();
      cancelled = true;
    } else if (dragHandler.cancelDrag() || boxSelectHandler.selectionStartPoint) {
      this.tool.cleanBox();
      cancelled = true;
    }

    if (cancelled) {
      this.runtime.hud.clear();
      this.tool._refreshView();
    }

    return cancelled;
  }

  cancel() {
    this.cancelActiveDrag();
    this.tool.cleanBox();
    this.runtime.hud.clear();
    if (this.service.editingEntities?.length > 0) {
      this.service.selectionManager.exitEditMode();
    } else {
      this.service.deselectAllEditingEntities();
    }
    this.runtime.setPrompt('Comando:');
    const paperInst = this._getPaper();
    if (paperInst?.view) paperInst.view.update();
  }
}