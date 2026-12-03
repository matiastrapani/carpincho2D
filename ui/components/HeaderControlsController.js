/**
 * ui/components/HeaderControlsController.js
 * Controlador de acciones del header (Nuevo, Undo, Redo, Exportar SVG, Ocultar/Bloquear).
 */
import { EntityVisibilityLockCommand } from '../../services/commands/cadCommands.js';
import { ConfirmModal } from './ConfirmModal.js';

export class HeaderControlsController {
  constructor({ cadUtils, cadService } = {}) {
    this.cadUtils = cadUtils;
    this.cadService = cadService;
    this._activeFlashCleanup = null;
  }

  init() {
    this.bindHeaderControls();
    this.updateUndoRedoUI();
  }

  bindHeaderControls() {
    const paperInst = this.cadUtils?.paper;

    // 0. Botón Nuevo Dibujo (New)
    const btnNew = document.getElementById('btnHeaderNew');
    if (btnNew) {
      btnNew.addEventListener('click', (e) => {
        e.preventDefault();
        if (!this.cadService) return;

        const hasWork = Boolean(
          this.cadService.entities?.length > 0 ||
          this.cadService.history?.canUndo?.()
        );

        if (hasWork) {
          ConfirmModal.open({
            title: 'Nuevo dibujo',
            message: '¿Iniciar un dibujo nuevo? Se perderán los cambios actuales.',
            confirmLabel: 'Aceptar',
            cancelLabel: 'Cancelar',
            onConfirm: () => this.cadService.resetDocument()
          });
          return;
        }

        this.cadService.resetDocument();
      });
    }

    // 1. Botón Deshacer (Undo)
    const btnUndo = document.getElementById('btnHeaderUndo');
    if (btnUndo) {
      btnUndo.addEventListener('click', (e) => {
        e.preventDefault();
        const cm = this.cadUtils?.consoleManager;
        if (cm && typeof cm.triggerUndo === 'function') {
          cm.triggerUndo();
          return;
        }
        if (this.cadUtils && this.cadService) {
          this.cadService.undo();
          this.cadUtils.selectionRenderEngine?.updateEntitiesStroke();
          this.cadUtils.selectionRenderEngine?.renderBezierHandles();
          paperInst?.view?.update();
          this.updateUndoRedoUI();
        }
      });
    }

    // 2. Botón Rehacer (Redo)
    const btnRedo = document.getElementById('btnHeaderRedo');
    if (btnRedo) {
      btnRedo.addEventListener('click', (e) => {
        e.preventDefault();
        const cm = this.cadUtils?.consoleManager;
        if (cm && typeof cm.triggerRedo === 'function') {
          cm.triggerRedo();
          return;
        }
        if (this.cadUtils && this.cadService) {
          this.cadService.redo();
          this.cadUtils.selectionRenderEngine?.updateEntitiesStroke();
          this.cadUtils.selectionRenderEngine?.renderBezierHandles();
          paperInst?.view?.update();
          this.updateUndoRedoUI();
        }
      });
    }

    // 3. Botón Exportar a SVG
    const btnExport = document.getElementById('btnHeaderExportSVG');
    if (btnExport) {
      btnExport.addEventListener('click', (e) => {
        e.preventDefault();
        const ioService = this.cadUtils?.ioService;
        if (ioService && typeof ioService.exportSVG === 'function') {
          ioService.exportSVG('sketch.svg');
        }
      });
    }

    const bindRightClickIconFlash = (btnEl, btnId, activeIcon, hasTargetsFn) => {
      if (!btnEl) return;
      btnEl.addEventListener('mousedown', (e) => {
        if (e.button !== 2 || !hasTargetsFn()) return;
        const headerToolbar = this.cadUtils?.headerToolbar;
        if (typeof headerToolbar?.flashButtonIcon !== 'function') return;

        this._activeFlashCleanup?.();
        const release = headerToolbar.flashButtonIcon(btnId, activeIcon, 220);
        const onRelease = () => {
          window.removeEventListener('mouseup', onRelease);
          window.removeEventListener('blur', onRelease);
          this._activeFlashCleanup = null;
          release();
        };
        this._activeFlashCleanup = onRelease;
        window.addEventListener('mouseup', onRelease);
        window.addEventListener('blur', onRelease);
      });
    };

    const triggerVisibilityOrLock = (mode) => {
      const isHide = mode === 'hide';
      const commandAction = isHide ? 'hide' : 'lock';
      const activeMode = this.cadUtils?.currentToolMode;
      const isCommandRunning = Boolean(activeMode && activeMode !== 'select' && activeMode !== 'pan');

      if (isCommandRunning) {
        this.cadUtils?.setTool?.('select', { reason: 'cancelled' });
        this.cadService?.deselectAllEntities?.();
        this.cadService?.deselectAllSegments?.();
        this.cadService?.deselectAllHandles?.();
        this.cadUtils?.selectionRenderEngine?.updateEntitiesStroke?.();
        this.cadUtils?.selectionRenderEngine?.renderBezierHandles?.();
        this.cadUtils?.setTool?.(mode);
        return;
      }

      const targets = (this.cadService?.selectedEntities || []).filter((ent) =>
        isHide ? !ent?.data?.isHidden : !ent?.data?.isLocked
      );
      if (targets.length > 0) {
        const cmd = new EntityVisibilityLockCommand(this.cadService, targets, commandAction, this.cadUtils);
        this.cadService.executeCommand(cmd);
        return;
      }
      this.cadUtils?.setTool?.(mode);
    };

    // 4. Botón Ocultar selección (clic izq) / Desocultar todo (clic der)
    const btnVisibility = document.getElementById('btnHeaderVisibility');
    if (btnVisibility) {
      bindRightClickIconFlash(
        btnVisibility,
        'btnHeaderVisibility',
        'lucide:eye',
        () => Boolean(this.cadUtils?.layerManager?.hasHiddenEntities?.())
      );

      btnVisibility.addEventListener('click', (e) => {
        e.preventDefault();
        triggerVisibilityOrLock('hide');
      });

      btnVisibility.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const targets = (this.cadService?.entities || []).filter((ent) => Boolean(ent?.data?.isHidden));
        if (!targets.length) return;
        const cmd = new EntityVisibilityLockCommand(this.cadService, targets, 'unhideAll', this.cadUtils);
        this.cadService.executeCommand(cmd);
      });
    }

    // 5. Botón Bloquear selección (clic izq) / Desbloquear todo (clic der)
    const btnLock = document.getElementById('btnHeaderLock');
    if (btnLock) {
      bindRightClickIconFlash(
        btnLock,
        'btnHeaderLock',
        'lucide:lock-open',
        () => Boolean(this.cadUtils?.layerManager?.hasLockedEntities?.())
      );

      btnLock.addEventListener('click', (e) => {
        e.preventDefault();
        triggerVisibilityOrLock('lock');
      });

      btnLock.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const targets = (this.cadService?.entities || []).filter((ent) => Boolean(ent?.data?.isLocked));
        if (!targets.length) return;
        const cmd = new EntityVisibilityLockCommand(this.cadService, targets, 'unlockAll', this.cadUtils);
        this.cadService.executeCommand(cmd);
      });
    }
  }

  updateUndoRedoUI() {
    const btnUndo = document.getElementById('btnHeaderUndo');
    const btnRedo = document.getElementById('btnHeaderRedo');
    const history = this.cadService?.history;
    if (!history) return;

    const activeTool = this.cadUtils?.toolManager?.activeTool;
    const toolCanUndo = Boolean(activeTool?.sessionVertices?.length > 0 || activeTool?.canUndo?.());
    const toolCanRedo = Boolean(activeTool?.redoVertices?.length > 0 || activeTool?.canRedo?.());

    const canUndo = toolCanUndo || (typeof history.canUndo === 'function'
      ? history.canUndo()
      : Boolean(history.undoStack?.length));

    const canRedo = toolCanRedo || (typeof history.canRedo === 'function'
      ? history.canRedo()
      : Boolean(history.redoStack?.length));

    if (btnUndo) btnUndo.disabled = !canUndo;
    if (btnRedo) btnRedo.disabled = !canRedo;

    const headerToolbar = this.cadUtils?.headerToolbar;
    const layerManager = this.cadUtils?.layerManager;
    if (headerToolbar && layerManager) {
      headerToolbar.updateTooltips({
        hasHidden: layerManager.hasHiddenEntities(),
        hasLocked: layerManager.hasLockedEntities()
      });
    }
  }

  cleanup() {
    this._activeFlashCleanup?.();
  }
}
