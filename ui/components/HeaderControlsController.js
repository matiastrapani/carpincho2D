/**
 * ui/components/HeaderControlsController.js
 * Controlador de acciones del header (Nuevo, Undo, Redo, Exportar SVG, Ocultar/Bloquear).
 */
import { ConfirmModal } from './ConfirmModal.js';

export class HeaderControlsController {
  constructor({ cadRuntime, cadService } = {}) {
    this.runtime = cadRuntime;
    this.service = cadService;
    this._activeFlashCleanup = null;
  }

  init() {
    this.bindHeaderControls();
    this.updateUndoRedoUI();
  }

  bindHeaderControls() {
    const paperInst = this.runtime?.paper;

    // 0. Botón Nuevo Dibujo (New)
    const btnNew = document.getElementById('btnHeaderNew');
    if (btnNew) {
      btnNew.addEventListener('click', (e) => {
        e.preventDefault();
        if (!this.service) return;

        const hasWork = Boolean(
          this.service.entities?.length > 0 ||
          this.service.history?.canUndo?.()
        );

        if (hasWork) {
          ConfirmModal.open({
            title: 'Nuevo dibujo',
            message: '¿Iniciar un dibujo nuevo? Se perderán los cambios actuales.',
            confirmLabel: 'Aceptar',
            cancelLabel: 'Cancelar',
            onConfirm: () => {
              this.service.resetDocument();
              this.runtime?.persistenceService?.clearSession?.();
            }
          });
          return;
        }

        this.service.resetDocument();
        this.runtime?.persistenceService?.clearSession?.();
      });
    }

    // 0.1. Botón Abrir Dibujo (.cp2d)
    const btnOpen = document.getElementById('btnHeaderOpen');
    if (btnOpen) {
      btnOpen.addEventListener('click', (e) => {
        e.preventDefault();
        const persistence = this.runtime?.persistenceService;
        if (!persistence) return;

        const pickAndOpen = () => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.cp2d,application/zip';
          input.style.display = 'none';
          input.addEventListener('change', async () => {
            const file = input.files?.[0];
            input.remove();
            if (!file) return;
            try {
              await persistence.openFromFile(file);
            } catch (err) {
              console.error('[Persistence] Error al abrir .cp2d:', err);
              this.runtime?.consoleManager?.logSystem?.(`[ARCHIVO] No se pudo abrir el archivo: ${err.message}`, { grouped: false });
            }
          });
          document.body.appendChild(input);
          input.click();
        };

        const hasWork = Boolean(this.service?.entities?.length > 0 || this.service?.history?.canUndo?.());
        if (hasWork) {
          ConfirmModal.open({
            title: 'Abrir dibujo',
            message: '¿Abrir un archivo .cp2d? Se reemplazarán los cambios actuales.',
            confirmLabel: 'Abrir',
            cancelLabel: 'Cancelar',
            onConfirm: pickAndOpen
          });
          return;
        }
        pickAndOpen();
      });
    }

    // 0.2. Botón Guardar Dibujo (.cp2d)
    const btnSave = document.getElementById('btnHeaderSave');
    if (btnSave) {
      btnSave.addEventListener('click', async (e) => {
        e.preventDefault();
        const persistence = this.runtime?.persistenceService;
        if (!persistence) return;
        try {
          await persistence.saveToFile();
        } catch (err) {
          console.error('[Persistence] Error al guardar .cp2d:', err);
          this.runtime?.consoleManager?.logSystem?.(`[ARCHIVO] No se pudo guardar el archivo: ${err.message}`, { grouped: false });
        }
      });
    }

    // 1. Botón Deshacer (Undo)
    const btnUndo = document.getElementById('btnHeaderUndo');
    if (btnUndo) {
      btnUndo.addEventListener('click', (e) => {
        e.preventDefault();
        const cm = this.runtime?.consoleManager;
        if (cm && typeof cm.triggerUndo === 'function') {
          cm.triggerUndo();
          return;
        }
        if (this.runtime && this.service) {
          this.service.undo();
          this.runtime.selectionRenderer?.updateEntitiesStroke();
          this.runtime.selectionRenderer?.renderBezierHandles();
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
        const cm = this.runtime?.consoleManager;
        if (cm && typeof cm.triggerRedo === 'function') {
          cm.triggerRedo();
          return;
        }
        if (this.runtime && this.service) {
          this.service.redo();
          this.runtime.selectionRenderer?.updateEntitiesStroke();
          this.runtime.selectionRenderer?.renderBezierHandles();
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
        const ioService = this.runtime?.ioService;
        if (ioService && typeof ioService.exportSVG === 'function') {
          ioService.exportSVG('sketch.svg');
        }
      });
    }

    const bindRightClickIconFlash = (btnEl, btnId, activeIcon, hasTargetsFn) => {
      if (!btnEl) return;
      btnEl.addEventListener('mousedown', (e) => {
        if (e.button !== 2 || !hasTargetsFn()) return;
        const headerToolbar = this.runtime?.headerToolbar;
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
      const activeMode = this.runtime?.currentToolMode;
      const isCommandRunning = Boolean(activeMode && activeMode !== 'select' && activeMode !== 'pan');

      if (isCommandRunning) {
        this.runtime?.setTool?.('select', { reason: 'cancelled' });
        this.service?.deselectAllEntities?.();
        this.service?.deselectAllSegments?.();
        this.service?.deselectAllHandles?.();
        this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
        this.runtime?.selectionRenderer?.renderBezierHandles?.();
      }

      if (typeof this.service?.executeVisibilityLock === 'function') {
        this.service.executeVisibilityLock(commandAction);
        this.runtime?.headerToolbar?.syncVisualState?.();
        return;
      }
      this.runtime?.setTool?.(mode);
    };

    // 4. Botón Ocultar selección (clic izq) / Desocultar todo (clic der)
    const btnVisibility = document.getElementById('btnHeaderVisibility');
    if (btnVisibility) {
      bindRightClickIconFlash(
        btnVisibility,
        'btnHeaderVisibility',
        'lucide:eye',
        () => Boolean(this.runtime?.layerManager?.hasHiddenEntities?.())
      );

      btnVisibility.addEventListener('click', (e) => {
        e.preventDefault();
        triggerVisibilityOrLock('hide');
      });

      btnVisibility.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        this.service?.executeVisibilityLock?.('show');
      });
    }

    // 5. Botón Bloquear selección (clic izq) / Desbloquear todo (clic der)
    const btnLock = document.getElementById('btnHeaderLock');
    if (btnLock) {
      bindRightClickIconFlash(
        btnLock,
        'btnHeaderLock',
        'lucide:lock-open',
        () => Boolean(this.runtime?.layerManager?.hasLockedEntities?.())
      );

      btnLock.addEventListener('click', (e) => {
        e.preventDefault();
        triggerVisibilityOrLock('lock');
      });

      btnLock.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        this.service?.executeVisibilityLock?.('unlock');
      });
    }
  }

  updateUndoRedoUI() {
    const btnUndo = document.getElementById('btnHeaderUndo');
    const btnRedo = document.getElementById('btnHeaderRedo');
    const history = this.service?.history;
    if (!history) return;

    const activeTool = this.runtime?.toolManager?.activeTool;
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

    const headerToolbar = this.runtime?.headerToolbar;
    const layerManager = this.runtime?.layerManager;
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
