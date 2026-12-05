/**
 * ui/components/SnapControlsController.js
 * Controlador de toggles rápidos, acciones de vista/consola y chips de OSNAP.
 */
import { getToolCatalogEntry } from '../../config/cadCatalog.js';

export class SnapControlsController {
  constructor({ cadRuntime, cadService } = {}) {
    this.runtime = cadRuntime;
    this.service = cadService;
  }

  init() {
    this.bindTogglesAndActions();
    this.bindOsnapChips();
  }

  bindTogglesAndActions() {
    const btnSnap = document.getElementById('btnSnap');
    if (btnSnap) btnSnap.addEventListener('click', () => this.runtime?.toggleSnapMaster?.());

    const btnGrid = document.getElementById('btnGrid');
    if (btnGrid) {
      btnGrid.addEventListener('click', () => {
        if (typeof this.runtime?.toggleGrid === 'function') {
          this.runtime.toggleGrid();
        } else {
          this.runtime?.viewportManager?.toggleGrid?.();
        }
      });
    }

    const btnOrtho = document.getElementById('btnOrtho');
    if (btnOrtho) {
      btnOrtho.addEventListener('click', () => {
        if (typeof this.runtime?.toggleOrtho === 'function') {
          this.runtime.toggleOrtho();
        }
      });
    }

    const btnZoomReset = document.getElementById('btnZoomReset');
    if (btnZoomReset) {
      btnZoomReset.addEventListener('click', () => {
        if (this.runtime?.viewportManager?.zoomReset) {
          this.runtime.viewportManager.zoomReset();
        }
      });
    }

    const btnExtents = document.getElementById('btnExtents');
    if (btnExtents) {
      btnExtents.addEventListener('click', () => this.runtime?.viewportManager?.resetView?.());
    }

    const btnCmdOk = document.getElementById('btnCmdOk');
    if (btnCmdOk) {
      btnCmdOk.addEventListener('click', () => {
        const cm = this.runtime?.consoleManager;
        if (!cm) return;
        const activeInput = (cm.floatingUI?.isOpen && cm.floatingUI?.input)
          ? cm.floatingUI.input
          : cm.fixedUI?.input;
        cm.handleExecute(activeInput?.value ?? '');
      });
    }
  }

  bindOsnapChips() {
    const filters = [
      'endpoint',
      'nearest',
      'node',
      'midpoint',
      'center',
      'intersection',
      'perpendicular',
      'tangent',
      'quadrant',
      'grid'
    ];

    filters.forEach((filter) => {
      const chip = document.getElementById(`chip${filter.charAt(0).toUpperCase() + filter.slice(1)}`);
      if (chip) {
        chip.addEventListener('click', () => this.runtime?.toggleSnapFilter?.(filter));
      }
    });
  }

  syncActiveToolUI(toolName) {
    document.querySelectorAll('.cad-button').forEach((btn) => btn.classList.remove('active'));
    this.syncOsnapUI(Boolean(this.service?.isSnapMasterEnabled), this.service?.snapFilters);
    this.syncGridButtonState(Boolean(this.runtime?.isGridVisible));
    this.syncOrthoButtonState(Boolean(this.service?.isOrthoEnabled));

    const uiMeta = getToolCatalogEntry(toolName)?.ui;
    if (uiMeta?.buttonId) {
      document.getElementById(uiMeta.buttonId)?.classList.add('active');
    }

    if (uiMeta?.iconId && uiMeta?.iconName) {
      const btnEl = uiMeta.buttonId ? document.getElementById(uiMeta.buttonId) : null;
      const iconEl = document.getElementById(uiMeta.iconId);
      if (btnEl) btnEl.setAttribute('data-default-tool', toolName);
      if (iconEl) {
        iconEl.setAttribute('data-icon', uiMeta.iconName);
      }
    }
  }

  syncOsnapUI(isMasterEnabled, snapFilters = {}) {
    const btnSnap = document.getElementById('btnSnap');
    if (btnSnap) btnSnap.classList.toggle('active', Boolean(isMasterEnabled));

    const osnapFilters = [
      'endpoint',
      'nearest',
      'node',
      'midpoint',
      'center',
      'intersection',
      'perpendicular',
      'tangent',
      'quadrant'
    ];
    osnapFilters.forEach((filter) => {
      const chip = document.getElementById(`chip${filter.charAt(0).toUpperCase() + filter.slice(1)}`);
      if (!chip) return;
      chip.classList.toggle('disabled', !isMasterEnabled);
      chip.classList.toggle('active', Boolean(snapFilters[filter]));
    });
    const gridChip = document.getElementById('chipGrid');
    if (gridChip) gridChip.classList.toggle('active', Boolean(snapFilters.grid));
  }

  syncGridButtonState(isVisible) {
    const btnGrid = document.getElementById('btnGrid');
    if (btnGrid) btnGrid.classList.toggle('active', Boolean(isVisible));
  }

  syncOrthoButtonState(isEnabled) {
    const btnOrtho = document.getElementById('btnOrtho');
    if (btnOrtho) btnOrtho.classList.toggle('active', Boolean(isEnabled));
  }
}
