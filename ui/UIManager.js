/**
 * modules/UIManager.js - Delegación de eventos e interfaz CAD
 */
import { ToolbarDockController } from './toolbar/ToolbarDockController.js';
import { SidebarLayoutController } from './components/SidebarLayoutController.js';
import { ToolFlyoutController } from './toolbar/ToolFlyoutController.js';
import { SnapControlsController } from './components/SnapControlsController.js';
import { HeaderControlsController } from './components/HeaderControlsController.js';

export class UIManager {
  constructor(cadRuntime, cadService) {
    this.runtime = cadRuntime;
    this.service = cadService;

    this.sidebarLayoutController = new SidebarLayoutController({
      getDockState: () => this.toolbarDockController?.currentDockState ?? 'floating',
      onCollapseToPanelLeft: () => this.toolbarDockController?.applyDockState('docked-panel-left')
    });

    this.toolbarDockController = new ToolbarDockController({
      getIsSidebarCollapsed: () => Boolean(this.sidebarLayoutController?.isCollapsed),
      onDockStateChange: () => this.sidebarLayoutController?.updateExpandButtonPosition()
    });

    this.toolFlyoutController = new ToolFlyoutController({
      cadRuntime: this.runtime,
      onBeforeOpenFlyout: () => this.bringFloatingToolbarToFront()
    });

    this.snapControlsController = new SnapControlsController({
      cadRuntime: this.runtime,
      cadService: this.service
    });

    this.headerControlsController = new HeaderControlsController({
      cadRuntime: this.runtime,
      cadService: this.service
    });
  }

  init() {
    this.toolFlyoutController.init();
    this.snapControlsController.init();
    this.toolbarDockController.init();
    this.sidebarLayoutController.init();
    this.bindImageImport();
    this.bindGroupButtons();
    this.bindGroupEditBanner();
    this.headerControlsController.init();
  }

  closeAllFlyouts() {
    let closedAny = Boolean(this.toolFlyoutController?.closeAllFlyouts?.());

    if (typeof document !== 'undefined') {
      const openDropdowns = document.querySelectorAll(
        '.flyout-menu.open, .flyout-menu.active, .dropdown-menu.open, .dropdown-menu.show, [data-dropdown-open="true"], .cad-dropdown.open, .layer-dropdown.open, .property-dropdown.open'
      );
      openDropdowns.forEach((el) => {
        el.classList.remove('open', 'active', 'show');
        if (el.hasAttribute('data-dropdown-open')) {
          el.removeAttribute('data-dropdown-open');
        }
        closedAny = true;
      });

      const expandedTriggers = document.querySelectorAll(
        '#rightSidebar [aria-expanded="true"], .cad-panel [aria-expanded="true"]'
      );
      expandedTriggers.forEach((trigger) => {
        trigger.setAttribute('aria-expanded', 'false');
        closedAny = true;
      });
    }

    return closedAny;
  }

  syncToolCursor(cursorMode, canvasElement = null) {
    if (typeof document !== 'undefined' && document.body?.style?.cursor) {
      document.body.style.cursor = '';
    }

    const canvas = canvasElement || (typeof document !== 'undefined' ? document.getElementById('cadCanvas') : null);
    if (canvas) {
      canvas.className = `tool-${cursorMode}`;
    }
  }
  
  syncActiveToolUI(toolName) {
    this.snapControlsController?.syncActiveToolUI(toolName);
  }

  syncOsnapUI(isMasterEnabled, snapFilters = {}) {
    this.snapControlsController?.syncOsnapUI(isMasterEnabled, snapFilters);
  }

  syncGridButtonState(isVisible) {
    this.snapControlsController?.syncGridButtonState(isVisible);
  }

  syncOrthoButtonState(isEnabled) {
    this.snapControlsController?.syncOrthoButtonState(isEnabled);
  }

  bringFloatingToolbarToFront() {
    this.toolbarDockController?.bringFloatingToolbarToFront();
  }

  bindToolbarDockAndResize() {
    this.toolbarDockController?.init();
  }

  bindSidebarControls() {
    this.sidebarLayoutController?.init();
  }

  toggleSidebar(forceState = null) {
    this.sidebarLayoutController?.toggleSidebar(forceState);
  }

  bindImageImport() {
    const btnImport = document.getElementById('btnImportImage');
    const inputFile = document.getElementById('inputImageFile');

    if (!btnImport || !inputFile) return;

    btnImport.addEventListener('click', () => {
      inputFile.value = '';
      inputFile.click();
    });

    inputFile.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const ioService = this.runtime?.ioService;
      if (ioService && typeof ioService.importFile === 'function') {
        ioService.importFile(file, null, { source: 'ui', mode: 'image' });
        return;
      }

      const reader = new FileReader();
      reader.onload = (event) => {
        if (typeof this.runtime.importImageToCanvas === 'function') {
          this.runtime.importImageToCanvas(event.target.result, null, {
            fileName: file.name,
            source: 'ui'
          });
        }
      };
      reader.readAsDataURL(file);
    });
  }

  bindGroupButtons() {
    const btnGroup = document.getElementById('btnGroup');
    const btnUngroup = document.getElementById('btnUngroup');

    if (btnGroup) {
      this._onGroupClick = () => {
        this.service?.executeGroup?.();
        this.runtime?.consoleManager?.focusInput?.();
      };
      btnGroup.addEventListener('click', this._onGroupClick);
    }

    if (btnUngroup) {
      this._onUngroupClick = () => {
        this.service?.executeUngroup?.();
        this.runtime?.consoleManager?.focusInput?.();
      };
      btnUngroup.addEventListener('click', this._onUngroupClick);
    }
  }

  bindGroupEditBanner() {
    const btnExit = document.getElementById('btnExitGroupEdit');
    if (btnExit) {
      this._onExitGroupEditClick = () => {
        this.service?.exitGroupEditMode?.();
        this.runtime?.consoleManager?.focusInput?.();
      };
      btnExit.addEventListener('click', this._onExitGroupEditClick);
    }

    if (this.service?.selectionManager?.subscribe) {
      this._unsubscribeGroupEditBanner = this.service.selectionManager.subscribe(() => {
        this.syncGroupEditBanner();
      });
    }
    this.syncGroupEditBanner();
  }

  syncGroupEditBanner() {
    const banner = document.getElementById('groupEditBanner');
    const nameEl = document.getElementById('groupEditBannerName');
    if (!banner) return;

    const activeGroupId = this.service?.activeGroupId || null;
    if (!activeGroupId) {
      banner.classList.add('hidden');
      return;
    }

    if (nameEl) {
      const groupName = this.service.selectionManager?.getGroupName?.(activeGroupId) || 'Grupo';
      nameEl.textContent = `Editando ${groupName}`;
    }
    banner.classList.remove('hidden');
  }

  updateUndoRedoUI() {
    this.headerControlsController?.updateUndoRedoUI();
  }

  // --- MÉTODOS DE DESTRUCCIÓN Y CLEANUP ---
  destroy() {
    this.cleanup();
  }

  cleanup() {
    this.toolFlyoutController?.cleanup();
    this.toolbarDockController?.cleanup();
    this.sidebarLayoutController?.cleanup();
    this.headerControlsController?.cleanup();

    if (this._onGroupClick) {
      document.getElementById('btnGroup')?.removeEventListener('click', this._onGroupClick);
      this._onGroupClick = null;
    }
    if (this._onUngroupClick) {
      document.getElementById('btnUngroup')?.removeEventListener('click', this._onUngroupClick);
      this._onUngroupClick = null;
    }
    if (this._onExitGroupEditClick) {
      document.getElementById('btnExitGroupEdit')?.removeEventListener('click', this._onExitGroupEditClick);
      this._onExitGroupEditClick = null;
    }
    if (typeof this._unsubscribeGroupEditBanner === 'function') {
      this._unsubscribeGroupEditBanner();
      this._unsubscribeGroupEditBanner = null;
    }
  }
}
