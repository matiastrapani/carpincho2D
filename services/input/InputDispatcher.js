/**
 * services/input/InputDispatcher.js - Captura centralizada de teclado y atajos globales
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { getShortcutLabel } from './ShortcutResolver.js';

export class InputDispatcher {
  constructor(cadService) {
    this._service = cadService;

    this._onKeyDown = this.handleGlobalKeydown.bind(this);
    this._onKeyUp = this.handleGlobalKeyup.bind(this);
    this._onWindowBlur = this._handleWindowBlur.bind(this);
    this._onPaste = this.handleGlobalPaste.bind(this);

    this.setupListeners();
  }

  setupListeners() {
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onWindowBlur);
    window.addEventListener('paste', this._onPaste, true);
  }

  cleanup() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onWindowBlur);
    window.removeEventListener('paste', this._onPaste, true);
    if (this.service) {
      this.service.isSnapSuspendedByAlt = false;
      this.service.isCtrlOrCmdPressed = false;
    }
    this._service = null;
  }

  get service() {
    return this._service;
  }

  get runtime() {
    return this._service?.runtime || null;
  }

  _updatePaperView(cadRuntime) {
    const paperLib = cadRuntime?.paper || this.service?.paper || null;
    if (paperLib?.view) {
      paperLib.view.update();
    }
  }

  _hasActiveTextSelection(activeElement, isConsoleInput) {
    if (isConsoleInput && activeElement && typeof activeElement.selectionStart === 'number') {
      if (activeElement.selectionStart !== activeElement.selectionEnd) {
        return true;
      }
    }

    const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return false;
    }

    const selectedText = sel.toString();
    if (selectedText.length > 0) return true;

    const range = sel.getRangeAt(0);
    const commonAncestor = range?.commonAncestorContainer;
    const ancestorEl = commonAncestor?.nodeType === 1 ? commonAncestor : commonAncestor?.parentElement;
    return Boolean(ancestorEl?.closest?.('#fixedConsoleBox, #cmdConsoleWindow, .cad-console-log'));
  }

  _looksLikeSvgClipboardText(text) {
    if (!text || typeof text !== 'string') return false;
    const trimmed = text.trim();
    return /^<(?:!doctype|!DOCTYPE|\?xml|svg)\b/i.test(trimmed) && /<svg\b/i.test(trimmed);
  }

  handleGlobalPaste(e) {
    const cadRuntime = this.runtime;
    if (!cadRuntime) return;

    const consoleManager = cadRuntime.consoleManager;
    const activeElement = document.activeElement;
    const activeTag = activeElement ? activeElement.tagName : '';
    const isConsoleInput = Boolean(consoleManager?.isInputElement?.(activeElement)) ||
      activeElement?.id === 'cmdInput' || activeElement?.id === 'cmdInputFloating';

    // No interferir con inputs del panel lateral (capas, propiedades, etc.)
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag) && !isConsoleInput) {
      return;
    }

    const clipboardData = e.clipboardData || window.clipboardData;
    const plainText = clipboardData?.getData?.('text/plain') || '';
    const isSvgEntityPayload = this._looksLikeSvgClipboardText(plainText);
    const hasLocalEntities = (cadRuntime.clipboardItems?.length || 0) > 0;

    // 1. Si el portapapeles contiene SVG de entidades, siempre pegar como entidad en el canvas
    if (isSvgEntityPayload) {
      e.preventDefault();
      e.stopPropagation();
      if (cadRuntime.currentToolMode !== 'select' && typeof cadRuntime.setTool === 'function') {
        cadRuntime.setTool('select');
      }
      cadRuntime.pasteFromClipboard?.(plainText);
      return;
    }

    // 2. Si el portapapeles tiene imagen raster (ej. captura de pantalla)
    const pastedFiles = Array.from(clipboardData?.files || []);
    const imageFile = pastedFiles.find((f) => f.type?.startsWith('image/'));
    if (imageFile && typeof cadRuntime.ioService?.importFile === 'function') {
      e.preventDefault();
      e.stopPropagation();
      cadRuntime.ioService.importFile(imageFile, null, { source: 'clipboard' });
      return;
    }

    // 3. Si es texto plano (comandos, coordenadas, números): dejar que se pegue en la consola
    if (plainText.length > 0) {
      if (!isConsoleInput) {
        const targetInput = consoleManager?.getActiveInput?.() || consoleManager?.fixedUI?.input;
        if (targetInput) {
          e.preventDefault();
          targetInput.focus({ preventScroll: true });
          const start = targetInput.selectionStart ?? targetInput.value.length;
          const end = targetInput.selectionEnd ?? targetInput.value.length;
          targetInput.setRangeText(plainText, start, end, 'end');
          targetInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      return;
    }

    // 4. Fallback si el portapapeles del sistema viene vacío pero hay entidades copiadas en memoria
    if (hasLocalEntities) {
      e.preventDefault();
      e.stopPropagation();
      if (cadRuntime.currentToolMode !== 'select' && typeof cadRuntime.setTool === 'function') {
        cadRuntime.setTool('select');
      }
      cadRuntime.pasteFromClipboard?.('');
    }
  }

  handleGlobalKeydown(e) {
    const cadRuntime = this.runtime;
    const consoleManager = cadRuntime?.consoleManager;
    const toolManager = cadRuntime?.toolManager;
    const activeTool = toolManager?.activeTool;

    const activeElement = document.activeElement;
    const activeTag = activeElement ? activeElement.tagName : '';
    const isConsoleInput = Boolean(consoleManager?.isInputElement?.(activeElement)) ||
      activeElement?.id === 'cmdInput' || activeElement?.id === 'cmdInputFloating';

    // 1. Si el usuario está escribiendo en un input del panel lateral, no interferir
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag) && !isConsoleInput) {
      if (e.key === 'Escape') {
        activeElement.blur();
      }
      return;
    }

    const isCtrlOrCmd = e.ctrlKey || e.metaKey;

    // 1b. Permitir que la herramienta activa intercepte Tab (ej. ciclar soluciones) antes de pointsOn
    if ((e.key === 'Tab' || e.code === 'Tab') && activeTool && typeof activeTool.onKeyDown === 'function') {
      if (activeTool.onKeyDown(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    // 2. Teclas de función hardware (F2 Consola, F3 Snap, F4 Extents, F7 Grid, F8 Ortho, F9 Grid Snap, F10/F11 Nodos)
    if (this._handleFunctionKeys(e, cadRuntime)) {
      return;
    }

    // 2b. Alt mantenido: suspende temporalmente OSNAP y Grid Snap (estilo Rhino)
    if (e.key === 'Alt' || e.keyCode === 18) {
      e.preventDefault();
      if (!e.repeat && this.service) {
        this.service.isSnapSuspendedByAlt = true;
        if (cadRuntime?.refreshActivePreview) {
          cadRuntime.refreshActivePreview();
        }
      }
      return;
    }

    // 2c. Ctrl/Cmd mantenido: habilita cursor '+' y OSNAP cercano en edición de polilíneas
    if ((e.key === 'Control' || e.key === 'Meta') && !e.repeat) {
      if (this.service) this.service.isCtrlOrCmdPressed = true;
      cadRuntime?.refreshActivePreview?.();
      return;
    }

    // 3. Seleccionar todo (Ctrl+A / Cmd+A)
    if (isCtrlOrCmd && (e.key.toLowerCase() === 'a' || e.code === 'KeyA')) {
      if (isConsoleInput && activeElement.value.length > 0) {
        return;
      }

      if (activeTool && typeof activeTool.onKeyDown === 'function' && activeTool.onKeyDown(e)) {
        return;
      }

      e.preventDefault();

      if (cadRuntime?.currentToolMode !== 'select' && typeof cadRuntime?.setTool === 'function') {
        cadRuntime.setTool('select');
      }

      this.service?.selectionManager?.selectAll?.();
      return;
    }

    // 3b. Copiar selección al portapapeles (Ctrl+C / Cmd+C)
    if (isCtrlOrCmd && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === 'c' || e.code === 'KeyC')) {
      if (this._hasActiveTextSelection(activeElement, isConsoleInput)) {
        return;
      }

      if ((this.service?.selectedEntities?.length || 0) > 0) {
        e.preventDefault();
        cadRuntime?.copySelectionToClipboard?.();
      }
      return;
    }

    // 3c. Pegar desde portapapeles (Ctrl+V / Cmd+V): delegar al evento nativo 'paste'
    if (isCtrlOrCmd && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === 'v' || e.code === 'KeyV')) {
      return;
    }

    // 4. Deshacer / Rehacer
    if (isCtrlOrCmd && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (consoleManager && typeof consoleManager.triggerUndo === 'function') {
        consoleManager.triggerUndo();
        return;
      }
      this.service?.undo();
      cadRuntime?.selectionRenderer?.updateEntitiesStroke();
      cadRuntime?.selectionRenderer?.renderBezierHandles();
      this._updatePaperView(cadRuntime);
      return;
    }

    if ((isCtrlOrCmd && e.key.toLowerCase() === 'y') || (isCtrlOrCmd && e.shiftKey && e.key.toLowerCase() === 'z')) {
      e.preventDefault();
      if (consoleManager && typeof consoleManager.triggerRedo === 'function') {
        consoleManager.triggerRedo();
        return;
      }
      this.service?.redo();
      cadRuntime?.selectionRenderer?.updateEntitiesStroke();
      cadRuntime?.selectionRenderer?.renderBezierHandles();
      this._updatePaperView(cadRuntime);
      return;
    }

    // 4b. Zoom 100% al origen (Ctrl+0 / Cmd+0) y Colapsar/Expandir panel lateral (Ctrl+B / Cmd+B)
    if (isCtrlOrCmd && !e.shiftKey && !e.altKey && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
      e.preventDefault();
      cadRuntime?.viewportManager?.zoomReset?.();
      return;
    }

    if (isCtrlOrCmd && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === 'b' || e.code === 'KeyB')) {
      e.preventDefault();
      (cadRuntime?.uiManager || cadRuntime?.cadUI)?.toggleSidebar?.();
      return;
    }

    // 4c. Escape siempre cancela el comando o arrastre activo incluso con el input de consola enfocado
    if (e.key === 'Escape') {
      e.preventDefault();
      if (cadRuntime?.closeAllMenus?.()) {
        e.stopPropagation();
        return;
      }
      if (consoleManager?.fixedUI?.input) consoleManager.fixedUI.input.value = '';
      if (consoleManager?.floatingUI?.input) consoleManager.floatingUI.input.value = '';

      if (cadRuntime?.currentToolMode === 'select' && activeTool && typeof activeTool.onKeyDown === 'function') {
        if (activeTool.onKeyDown(e)) {
          return;
        }
      }

      if (cadRuntime) cadRuntime.selectedHandle = null;
      if (typeof consoleManager?.handleCancel === 'function') {
        consoleManager.handleCancel();
      } else {
        cadRuntime?.setTool?.('select');
      }
      return;
    }

    // 4d. Zoom Extents alternativo (Shift+Z)
    if (!isCtrlOrCmd && !e.altKey && e.shiftKey && (e.key.toLowerCase() === 'z' || e.code === 'KeyZ')) {
      e.preventDefault();
      cadRuntime?.viewportManager?.resetView?.();
      return;
    }

    // 5. Delegar primero a la herramienta activa si intercepta la tecla
    if (activeTool && typeof activeTool.onKeyDown === 'function') {
      const handled = activeTool.onKeyDown(e);
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    // 6. Re-evaluar cursor dinámico al presionar Shift (Ortho)
    if (e.key === 'Shift' || e.keyCode === 16) {
      if (cadRuntime?.refreshActivePreview) {
        cadRuntime.refreshActivePreview(true);
      }
      return;
    }

    // 7. Borrado de elementos seleccionados (solo en Selección y sin editar texto en consola)
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (isConsoleInput) return;
      e.preventDefault();
      if (cadRuntime?.currentToolMode && cadRuntime.currentToolMode !== 'select') {
        return;
      }
      if (cadRuntime?.deleteSelectedHandleOrSegment) {
        cadRuntime.deleteSelectedHandleOrSegment();
      } else {
        this.service?.deleteSelectedElements();
      }
      return;
    }

    // 8. Enter y Espacio pasan por la máquina de estados de la consola
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (consoleManager) {
        const activeInput = consoleManager.getActiveInput?.() || consoleManager.fixedUI?.input;
        const currentText = activeInput?.value || consoleManager.fixedUI?.input?.value || '';
        if (consoleManager.fixedUI?.input) consoleManager.fixedUI.input.value = '';
        if (consoleManager.floatingUI?.input) consoleManager.floatingUI.input.value = '';
        consoleManager.handleExecute(currentText);
      }
    }

    // 9. Estilo Rhino 3D: Cualquier tecla imprimible va directo a la consola
    if (!isCtrlOrCmd && !e.altKey && e.key.length === 1) {
      const targetInput = consoleManager?.getActiveInput?.() ||
        ((consoleManager?.floatingUI?.isOpen && consoleManager.floatingUI.input)
          ? consoleManager.floatingUI.input
          : consoleManager?.fixedUI.input);

      if (targetInput && document.activeElement !== targetInput) {
        e.preventDefault();
        targetInput.focus({ preventScroll: true });
        targetInput.value += e.key;
        targetInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }

  handleGlobalKeyup(e) {
    const cadRuntime = this.runtime;

    if (e.key === 'Alt' || e.keyCode === 18) {
      e.preventDefault();
      if (this.service) {
        this.service.isSnapSuspendedByAlt = false;
      }
      if (cadRuntime?.refreshActivePreview) {
        cadRuntime.refreshActivePreview();
      }
      return;
    }

    if (e.key === 'Control' || e.key === 'Meta') {
      if (this.service) this.service.isCtrlOrCmdPressed = false;
      cadRuntime?.refreshActivePreview?.();
      return;
    }

    if (e.key === 'Shift' || e.keyCode === 16) {
      if (cadRuntime?.refreshActivePreview) {
        cadRuntime.refreshActivePreview(false);
      }
    }
  }

  _handleWindowBlur() {
    if (this.service && (this.service.isSnapSuspendedByAlt || this.service.isCtrlOrCmdPressed)) {
      this.service.isSnapSuspendedByAlt = false;
      this.service.isCtrlOrCmdPressed = false;
      const cadRuntime = this.runtime;
      if (cadRuntime && typeof cadRuntime.refreshActivePreview === 'function') {
        cadRuntime.refreshActivePreview();
      }
    }
  }

  _handleFunctionKeys(e, cadRuntime) {
    const shortcuts = CAD_THEME?.shortcuts || {};
    const consoleKey = shortcuts.console || 'F2';
    const osnapKey = shortcuts.osnap || 'F3';
    const zoomExtentsFnKey = (shortcuts.zoomExtents || 'F4').split('/')[0].trim();
    const gridKey = shortcuts.grid || 'F7';
    const orthoKey = shortcuts.ortho || 'F8';
    const gridSnapKey = shortcuts.gridSnap || 'F9';
    const pointsOnKey = shortcuts.pointsOn || 'F10';
    const pointsOffWinKey = typeof shortcuts.pointsOff === 'object'
      ? (shortcuts.pointsOff.win || 'F11')
      : (shortcuts.pointsOff || 'F11');

    if (e.key === consoleKey) {
      e.preventDefault();
      const consoleManager = cadRuntime?.consoleManager;
      if (consoleManager && typeof consoleManager.toggleFloating === 'function') {
        consoleManager.toggleFloating();
      }
      return true;
    }
    if (e.key === osnapKey) {
      e.preventDefault();
      if (cadRuntime?.toggleSnapMaster) cadRuntime.toggleSnapMaster();
      else this.service?.toggleSnapMaster();
      return true;
    }
    if (e.key === zoomExtentsFnKey) {
      e.preventDefault();
      cadRuntime?.viewportManager?.resetView?.();
      return true;
    }
    if (e.key === gridKey) {
      e.preventDefault();
      if (cadRuntime?.toggleGrid) cadRuntime.toggleGrid();
      else this.service?.viewportManager?.toggleGrid();
      return true;
    }
    if (e.key === orthoKey) {
      e.preventDefault();
      if (cadRuntime?.toggleOrtho) cadRuntime.toggleOrtho();
      else this.service?.toggleOrtho();
      return true;
    }
    if (e.key === gridSnapKey) {
      e.preventDefault();
      if (cadRuntime?.toggleSnapFilter) cadRuntime.toggleSnapFilter('grid');
      else this.service?.toggleSnapFilter('grid');
      if (cadRuntime?.refreshActivePreview) cadRuntime.refreshActivePreview();
      return true;
    }
    if (e.key === pointsOnKey) {
      e.preventDefault();
      if (e.shiftKey) {
        this.service?.selectionManager?.exitEditMode();
        return true;
      }

      if (cadRuntime?.currentToolMode !== 'select' && typeof cadRuntime?.setTool === 'function') {
        cadRuntime.setTool('select');
      }

      const append = (this.service?.editingEntities?.length || 0) > 0;
      const edited = this.service?.selectionManager?.enterEditMode(null, { append }) || [];

      if (edited.length === 0 && append) {
        this.service?.selectionManager?.exitEditMode();
      }
      return true;
    }
    if (e.key === pointsOffWinKey) {
      e.preventDefault();
      this.service?.selectionManager?.exitEditMode();
      return true;
    }

    return false;
  }
}