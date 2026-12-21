/**
 * PropertyPanelUI.js - Panel de Propiedades para entidades del lienzo CAD.
 * Maneja estados de selección (Sin selección, Selección única y Selección múltiple) con Undo/Redo.
 */

import { UpdateEntityPropertyCommand, UpdateDefaultSettingsCommand } from '../services/commands/StyleCommands.js';
import { SetActiveLayerCommand } from '../services/commands/LayerCommands.js';
import { PropertyControls } from './components/PropertyControls.js';
import { PropertyColorHandler } from './components/PropertyColorHandler.js';
import { PropertyDefaultsView } from './components/PropertyDefaultsView.js';
import { PropertySingleView } from './components/PropertySingleView.js';
import { PropertyBatchView } from './components/PropertyBatchView.js';
import { ColorMath } from './components/ColorMath.js';
import { CAD_THEME } from '../config/cadTheme.js';

export class PropertyPanelUI {
  constructor(cadRuntime, containerId = 'propertyPanelContainer', { paperInstance = null } = {}) {
    if (!cadRuntime || !cadRuntime.service) {
      throw new Error('PropertyPanelUI requiere una instancia válida de cadRuntime con service.');
    }

    this.runtime = cadRuntime;
    this.service = cadRuntime.service;
    this.paper = paperInstance || cadRuntime.paper;
    this.container = document.getElementById(containerId);
    this._unsubscribers = [];
    this._isPreviewing = false;

    const toHex = (color) => ColorMath.normalizeToHex(color, CAD_THEME.properties.defaultColor);

    this.colorHandler = new PropertyColorHandler({
      runtime: this.runtime,
      container: this.container,
      getHexColor: toHex,
      onDispatchEntity: (newState, entity, oldState) => this._dispatchCommand(newState, entity, oldState),
      onDispatchDefault: (oldState, newState) => this._dispatchDefaultCommand(oldState, newState),
      onRefresh: () => this.refresh(),
      onPreviewStateChange: (isPreviewing) => { this._isPreviewing = Boolean(isPreviewing); },
      getSelectedEntities: () => this.selectedEntities,
      getLayer: (layerId) => this._getLayer(layerId)
    });

    this.defaultsView = new PropertyDefaultsView({
      runtime: this.runtime,
      service: this.service,
      paper: this.paper,
      colorHandler: this.colorHandler,
      onDispatchDefaultCommand: (oldState, newState) => this._dispatchDefaultCommand(oldState, newState),
      onRefresh: () => this.refresh(),
      onPreviewStateChange: (isPreviewing) => { this._isPreviewing = Boolean(isPreviewing); },
      getHexColor: toHex,
      formatWidthDisplay: (val) => this._formatWidthDisplay(val),
      isPresetWidth: (val) => this._isPresetWidth(val),
      getOpacityTextColorClass: (isByLayer) => this._getOpacityTextColorClass(isByLayer),
      getWidthTextColorClass: (isByLayer, val) => this._getWidthTextColorClass(isByLayer, val),
      SetActiveLayerCommandClass: SetActiveLayerCommand
    });

    this.singleView = new PropertySingleView({
      runtime: this.runtime,
      paper: this.paper,
      colorHandler: this.colorHandler,
      onDispatchCommand: (newState, entity, oldState) => this._dispatchCommand(newState, entity, oldState),
      onPreviewStateChange: (isPreviewing) => { this._isPreviewing = Boolean(isPreviewing); },
      getLayer: (layerId) => this._getLayer(layerId),
      getHexColor: toHex,
      formatWidthDisplay: (val) => this._formatWidthDisplay(val),
      isPresetWidth: (val) => this._isPresetWidth(val),
      getOpacityTextColorClass: (isByLayer) => this._getOpacityTextColorClass(isByLayer),
      getWidthTextColorClass: (isByLayer, val) => this._getWidthTextColorClass(isByLayer, val)
    });

    this.batchView = new PropertyBatchView({
      runtime: this.runtime,
      colorHandler: this.colorHandler,
      onDispatchCommand: (newState, entity, oldState) => this._dispatchCommand(newState, entity, oldState),
      onPreviewStateChange: (isPreviewing) => { this._isPreviewing = Boolean(isPreviewing); },
      getLayer: (layerId) => this._getLayer(layerId),
      getHexColor: toHex,
      formatWidthDisplay: (val) => this._formatWidthDisplay(val),
      isPresetWidth: (val) => this._isPresetWidth(val),
      getWidthTextColorClass: (isByLayer, val) => this._getWidthTextColorClass(isByLayer, val)
    });

    this.init();
  }

  init() {
    if (!this.container) return;
    this.renderShell();
    this._bindSubscriptions();
    this.refresh();
  }

  _bindSubscriptions() {
    this._unbindSubscriptions();

    const selectionManager = this.service.selectionManager;
    const layerManager = this.runtime?.layerManager;
    const propertyManager = this.runtime?.propertyManager;

    [selectionManager, layerManager, propertyManager].forEach((manager) => {
      if (manager && typeof manager.subscribe === 'function') {
        const unsubscribe = manager.subscribe(() => this.refresh());
        if (typeof unsubscribe === 'function') {
          this._unsubscribers.push(unsubscribe);
        }
      }
    });
  }

  _unbindSubscriptions() {
    this._unsubscribers.forEach((unsubscribe) => unsubscribe());
    this._unsubscribers = [];
  }

  get selectedEntities() {
    const raw = this.service.selectedEntities || [];
    const layerManager = this.runtime.layerManager;

    return raw.filter((ent) => {
      if (!ent || !ent.parent) return false;
      return layerManager ? layerManager.isEntityInteractive(ent) : ent.isInteractive;
    });
  }

  renderShell() {
    this.container.innerHTML = `
      <div class="flex flex-col h-full w-full select-none text-zinc-300 font-sans overflow-hidden">
        <div class="flex items-center justify-between mb-2 shrink-0 px-1 py-0.5">
          <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Propiedades</span>
          <span id="propSelectionBadge" class="text-[9px] text-zinc-500 font-bold uppercase">Sin selección</span>
        </div>

        <div id="propertyFieldsContainer" class="flex-1 overflow-y-auto custom-scrollbar space-y-3 min-h-0 bg-transparent pr-0.5">
        </div>
      </div>
    `;
  }

  refresh() {
    if (this._isPreviewing || !this.container) return;

    const fieldsContainer = this.container.querySelector('#propertyFieldsContainer');
    const badge = this.container.querySelector('#propSelectionBadge');
    if (!fieldsContainer) return;

    fieldsContainer.innerHTML = '';
    const count = this.selectedEntities.length;

    if (count === 0) {
      if (badge) badge.textContent = 'Sin selección';
      this.defaultsView.render(fieldsContainer);
    } else if (count === 1) {
      const entity = this.selectedEntities[0];
      const rawName = entity.name || entity.data?.name || entity.type || 'Elemento';

      // Se elimina el número al final del nombre para el badge superior derecho (ej. "Línea 1" -> "Línea")
      const badgeText = rawName.replace(/\s+\d+$/, '');
      if (badge) badge.textContent = badgeText;

      this.singleView.render(fieldsContainer, entity);
    } else {
      const groupIds = this.selectedEntities
        .map((ent) => ent?.data?.groupId || ent?.paperItem?.data?.groupId || null)
        .filter(Boolean);
      const isSingleGroup = groupIds.length === count && new Set(groupIds).size === 1;
      if (badge) badge.textContent = isSingleGroup ? 'Grupo' : `${count} seleccionados`;
      this.batchView.render(fieldsContainer, this.selectedEntities);
    }
    PropertyControls.convertSelectsToCustom(fieldsContainer);
  }

  _formatWidthDisplay(val) {
    if (val === 0 || val === '0' || val === '-') return '-';
    const num = parseFloat(val);
    return isNaN(num) ? '-' : num.toFixed(1);
  }

  // Helper para determinar si un valor de grosor pertenece a la lista de presets
  _isPresetWidth(val) {
    if (val === '-' || val === 0 || val === '0') return true;
    const num = parseFloat(val);
    return CAD_THEME.properties.strokeWidthPresets.includes(num);
  }

  _getWidthTextColorClass(isByLayer, val) {
    if (isByLayer || this._isPresetWidth(val)) {
      return 'text-zinc-500';
    }
    return 'text-white';
  }

  _getOpacityTextColorClass(isByLayer) {
    return isByLayer ? 'text-zinc-500' : 'text-white';
  }

  // --- DESPACHADOR DE COMANDOS UNDO/REDO PARA SELECCIÓN ---
  _dispatchCommand(newStateObj, entityTarget = null, customOldStateObj = null) {
    const targets = entityTarget ? [entityTarget] : this.selectedEntities;
    if (targets.length === 0) return;

    if (newStateObj.opacity !== undefined && newStateObj.baseOpacity === undefined) {
      newStateObj.baseOpacity = newStateObj.opacity;
    }

    let oldStateObj = customOldStateObj;
    if (!oldStateObj) {
      if (targets.length > 1) {
        oldStateObj = targets.map((ent) => {
          const singleOld = {};
          Object.keys(newStateObj).forEach((key) => {
            singleOld[key] = ent.data?.[key] !== undefined
              ? ent.data[key]
              : (ent[key] !== undefined ? ent[key] : ent.paperItem?.[key]);
          });
          return singleOld;
        });
      } else {
        oldStateObj = {};
        Object.keys(newStateObj).forEach((key) => {
          oldStateObj[key] = targets[0].data?.[key] !== undefined
            ? targets[0].data[key]
            : (targets[0][key] !== undefined ? targets[0][key] : targets[0].paperItem?.[key]);
        });
      }
    }

    const cmd = new UpdateEntityPropertyCommand(this.service, targets, oldStateObj, newStateObj, this.runtime);
    this.service.executeCommand(cmd);
  }

  _dispatchDefaultCommand(oldStateObj, newStateObj) {
    const defaults = this.runtime.propertyManager?.defaultSettings;
    if (!defaults) return;

    const cmd = new UpdateDefaultSettingsCommand(this.service, defaults, oldStateObj, newStateObj, this.runtime);
    this.service.executeCommand(cmd);
  }

  _getLayer(layerId) {
    return this.runtime?.layerManager?.layers?.get(String(layerId)) || null;
  }

  destroy() {
    this.cleanup();
    if (this.container) {
      this.container.innerHTML = '';
    }
  }

  cleanup() {
    this._isPreviewing = false;
    this._unbindSubscriptions();
    this.colorHandler.close();
    PropertyControls.cleanup();
  }
}