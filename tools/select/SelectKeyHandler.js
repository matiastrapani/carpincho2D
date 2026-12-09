/**
 * tools/select/SelectKeyHandler.js - Gestión de teclado, menú contextual y cancelación en SelectTool
 */

export class SelectKeyHandler {
  constructor(tool) {
    this.tool = tool;
    this.service = tool.service;
    this.runtime = tool.runtime;
  }

  _getPaper() {
    return this.runtime?.paper || this.service?.runtime?.paper || null;
  }

  onContextMenu() {
    const { selectionMenuHandler } = this.tool;
    if (selectionMenuHandler.isOpen()) {
      selectionMenuHandler.close();
      return true;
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

    if (!isOtherInputFocused && (event.ctrlKey || event.metaKey) && (key.toLowerCase() === 'a' || event.code === 'KeyA')) {
      if (isConsoleInput && event.target.value.length > 0) return false;
      return this.tool.segmentEditHandler.selectAllSegments(event);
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