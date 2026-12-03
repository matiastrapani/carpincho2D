/**
 * modules/UIManager.js - Delegación de eventos e interfaz CAD
 */
import { ToolbarDockController } from './components/ToolbarDockController.js';
import { SidebarLayoutController } from './components/SidebarLayoutController.js';
import { ToolFlyoutController } from './components/ToolFlyoutController.js';
import { SnapControlsController } from './components/SnapControlsController.js';
import { HeaderControlsController } from './components/HeaderControlsController.js';

export class CADUIManager {
  constructor(cadUtils, cadService) {
    this.cadUtils = cadUtils;
    this.cadService = cadService;

    this.sidebarLayoutController = new SidebarLayoutController({
      getDockState: () => this.toolbarDockController?.currentDockState ?? 'floating',
      onCollapseToPanelLeft: () => this.toolbarDockController?.applyDockState('docked-panel-left')
    });

    this.toolbarDockController = new ToolbarDockController({
      getIsSidebarCollapsed: () => Boolean(this.sidebarLayoutController?.isCollapsed),
      onDockStateChange: () => this.sidebarLayoutController?.updateExpandButtonPosition()
    });

    this.toolFlyoutController = new ToolFlyoutController({
      cadUtils: this.cadUtils,
      onBeforeOpenFlyout: () => this.bringFloatingToolbarToFront()
    });

    this.snapControlsController = new SnapControlsController({
      cadUtils: this.cadUtils,
      cadService: this.cadService
    });

    this.headerControlsController = new HeaderControlsController({
      cadUtils: this.cadUtils,
      cadService: this.cadService
    });
  }

  init() {
    this.toolFlyoutController.init();
    this.snapControlsController.init();
    this.toolbarDockController.init();
    this.sidebarLayoutController.init();
    this.bindImageImport();
    this.headerControlsController.init();
  }

  closeAllFlyouts() {
    this.toolFlyoutController?.closeAllFlyouts();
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

      const ioService = this.cadUtils?.ioService;
      if (ioService && typeof ioService.importFile === 'function') {
        ioService.importFile(file, null, { source: 'ui', mode: 'image' });
        return;
      }

      const reader = new FileReader();
      reader.onload = (event) => {
        if (typeof this.cadUtils.importImageToCanvas === 'function') {
          this.cadUtils.importImageToCanvas(event.target.result, null, {
            fileName: file.name,
            source: 'ui'
          });
        }
      };
      reader.readAsDataURL(file);
    });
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
  }
}
