/**
 * PropertyDefaultsView.js - Vista y controlador de eventos para el estado "Sin selección"
 * (Propiedades por defecto para nuevos trazos) en el Panel de Propiedades.
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { PropertyControls } from './PropertyControls.js';
import {
  buildLayerOptions,
  buildWidthPresetOptions,
  renderLayerRow,
  renderColorRow,
  renderOpacityRow,
  renderWidthRow
} from './PropertyViewHelpers.js';

export class PropertyDefaultsView {
  constructor({
    runtime,
    service,
    colorHandler,
    onDispatchDefaultCommand,
    onRefresh,
    onPreviewStateChange,
    getHexColor,
    formatWidthDisplay,
    isPresetWidth,
    getOpacityTextColorClass,
    getWidthTextColorClass,
    SetActiveLayerCommandClass
  }) {
    this.runtime = runtime;
    this.service = service;
    this.colorHandler = colorHandler;
    this.onDispatchDefaultCommand = onDispatchDefaultCommand;
    this.onRefresh = onRefresh;
    this.onPreviewStateChange = onPreviewStateChange;
    this.getHexColor = getHexColor;
    this.formatWidthDisplay = formatWidthDisplay;
    this.isPresetWidth = isPresetWidth;
    this.getOpacityTextColorClass = getOpacityTextColorClass;
    this.getWidthTextColorClass = getWidthTextColorClass;
    this.SetActiveLayerCommandClass = SetActiveLayerCommandClass;
  }

  render(container) {
    const { strokeWidthPresets } = CAD_THEME.properties;
    const layerManager = this.runtime.layerManager;
    const propManager = this.runtime.propertyManager;
    const layers = layerManager ? Array.from(layerManager.layers.values()) : [];
    const activeLayer = layerManager ? layerManager.getActiveLayer() : null;
    const activeLayerId = activeLayer ? activeLayer.id : '0';

    const defaults = propManager.defaultSettings;
    const isColorByLayer = defaults.color === 'BYLAYER';
    const isOpacityByLayer = defaults.opacity === 'BYLAYER';
    const isWidthByLayer = defaults.strokeWidth === 'BYLAYER';

    const hexColor = this.getHexColor(propManager.getResolvedColor());
    const resolvedOpacity = propManager.getResolvedOpacity();
    const defOpacityPct = Math.round((typeof resolvedOpacity === 'number' ? resolvedOpacity : 1) * 100);
    const resolvedWidth = propManager.getResolvedStrokeWidth();
    const defWidthFormatted = this.formatWidthDisplay(resolvedWidth);

    const opacityColorClass = this.getOpacityTextColorClass(isOpacityByLayer);
    const widthColorClass = this.getWidthTextColorClass(isWidthByLayer, resolvedWidth);

    const layerOptions = buildLayerOptions(layers, activeLayerId);
    const widthPresetOptions = buildWidthPresetOptions(strokeWidthPresets, resolvedWidth, !isWidthByLayer);

    container.innerHTML = `
      <div class="pb-6">
        <div class="mt-2">
          ${renderLayerRow({ selectId: 'defLayerSelect', layerOptions })}
        </div>
        ${renderColorRow({
          pickerId: 'defColorPicker',
          selectId: 'defColorSelect',
          hexColor,
          isByLayer: isColorByLayer
        })}
        ${renderOpacityRow({
          containerId: 'defOpacityContainer',
          inputId: 'defOpacityInput',
          selectId: 'defOpacityModeSelect',
          boxWidthClass: 'w-[50px]',
          value: defOpacityPct,
          textColorClass: opacityColorClass,
          isByLayer: isOpacityByLayer
        })}
        ${renderWidthRow({
          containerId: 'defWidthContainer',
          inputId: 'defWidthInput',
          selectId: 'defWidthModeSelect',
          boxWidthClass: 'w-[50px]',
          value: defWidthFormatted,
          textColorClass: widthColorClass,
          isByLayer: isWidthByLayer,
          isCustomSelected: !isWidthByLayer && !strokeWidthPresets.includes(resolvedWidth),
          presetOptionsHtml: widthPresetOptions
        })}
      </div>
    `;

    PropertyControls.attachInputIsolation(container);
    this._attachEvents(container);
  }

  _attachEvents(container) {
    this._bindLayerEvents(container);
    this._bindColorEvents(container);
    this._bindOpacityEvents(container);
    this._bindWidthEvents(container);
  }

  _bindLayerEvents(container) {
    const layerSelect = container.querySelector('#defLayerSelect');
    const layerManager = this.runtime.layerManager;
    const propManager = this.runtime.propertyManager;
    const SetActiveLayerCommand = this.SetActiveLayerCommandClass;

    layerSelect?.addEventListener('change', (e) => {
      const newLayerId = e.target.value;
      const oldLayerId = layerManager ? layerManager.activeLayerId : '0';

      if (String(oldLayerId) !== String(newLayerId) && SetActiveLayerCommand && this.service && layerManager) {
        const cmd = new SetActiveLayerCommand(layerManager, oldLayerId, newLayerId);
        this.service.executeCommand(cmd);
      }

      propManager?.syncActivePath?.();
    });
  }

  _bindColorEvents(container) {
    const { customFallbackColor } = CAD_THEME.properties;
    const colorSelect = container.querySelector('#defColorSelect');
    const colorPicker = container.querySelector('#defColorPicker');
    const defaults = this.runtime.propertyManager.defaultSettings;

    colorSelect?.addEventListener('change', (e) => {
      const oldVal = defaults.color;
      const newVal = e.target.value === 'BYLAYER' ? 'BYLAYER' : (colorPicker?.dataset.color || customFallbackColor);
      if (oldVal !== newVal) {
        this.onDispatchDefaultCommand({ color: oldVal }, { color: newVal });
      }
    });

    colorPicker?.addEventListener('click', (e) => {
      e.preventDefault();
      this.colorHandler.openForDefaults(colorPicker);
    });
  }

  _bindOpacityEvents(container) {
    const opacityModeSelect = container.querySelector('#defOpacityModeSelect');
    const opacityContainer = container.querySelector('#defOpacityContainer');
    const opacityInput = container.querySelector('#defOpacityInput');
    const propManager = this.runtime.propertyManager;
    const defaults = propManager.defaultSettings;

    opacityModeSelect?.addEventListener('change', (e) => {
      const isByLayer = e.target.value === 'BYLAYER';
      const oldVal = defaults.opacity;
      const newVal = isByLayer ? 'BYLAYER' : (parseFloat(opacityInput ? opacityInput.value : 100) / 100);
      if (oldVal !== newVal) {
        this.onDispatchDefaultCommand({ opacity: oldVal }, { opacity: newVal });
      }
    });

    let opacityScrubStart = defaults.opacity;
    let isScrubbing = false;

    PropertyControls.attachScrubInput(opacityContainer, opacityInput, (pctVal) => {
      if (isScrubbing) {
        isScrubbing = false;
        this.onPreviewStateChange?.(false);
      }
      const newVal = pctVal / 100;
      if (opacityScrubStart !== newVal) {
        this.onDispatchDefaultCommand({ opacity: opacityScrubStart }, { opacity: newVal });
      } else {
        this.onRefresh?.();
      }
      opacityScrubStart = defaults.opacity;
    }, {
      min: 0, max: 100, step: 1, precision: 0,
      onScrubStart: () => {
        opacityScrubStart = defaults.opacity;
      },
      onLiveChange: (val) => {
        if (!isScrubbing) {
          isScrubbing = true;
          this.onPreviewStateChange?.(true);
        }
        propManager.previewDefaultSetting('opacity', val / 100);
        PropertyControls.updateSelectValueSilently(opacityModeSelect, 'CUSTOM');
        if (opacityInput) {
          opacityInput.classList.remove('text-zinc-500');
          opacityInput.classList.add('text-white');
        }
        const span = opacityContainer?.querySelector('span');
        if (span) {
          span.classList.remove('text-zinc-500');
          span.classList.add('text-white');
        }
      }
    });
  }

  _bindWidthEvents(container) {
    const widthModeSelect = container.querySelector('#defWidthModeSelect');
    const widthContainer = container.querySelector('#defWidthContainer');
    const widthInput = container.querySelector('#defWidthInput');
    const propManager = this.runtime.propertyManager;
    const defaults = propManager.defaultSettings;

    widthModeSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      const oldVal = defaults.strokeWidth;
      let newVal = 'BYLAYER';

      if (val === 'CUSTOM') {
        newVal = parseFloat(widthInput ? widthInput.value : 1.0) || 1.0;
      } else if (val !== 'BYLAYER') {
        newVal = parseFloat(val);
      }

      if (oldVal !== newVal) {
        this.onDispatchDefaultCommand({ strokeWidth: oldVal }, { strokeWidth: newVal });
      }
    });

    let widthScrubStart = defaults.strokeWidth;
    let isScrubbing = false;

    PropertyControls.attachScrubInput(widthContainer, widthInput, (widthVal) => {
      if (isScrubbing) {
        isScrubbing = false;
        this.onPreviewStateChange?.(false);
      }
      if (widthScrubStart !== widthVal) {
        this.onDispatchDefaultCommand({ strokeWidth: widthScrubStart }, { strokeWidth: widthVal });
      } else {
        this.onRefresh?.();
      }
      widthScrubStart = defaults.strokeWidth;
    }, {
      min: 0, max: null, step: 0.1, precision: 1,
      formatValue: (v) => this.formatWidthDisplay(v),
      onScrubStart: () => {
        widthScrubStart = defaults.strokeWidth;
      },
      onLiveChange: (widthVal) => {
        if (!isScrubbing) {
          isScrubbing = true;
          this.onPreviewStateChange?.(true);
        }
        propManager.previewDefaultSetting('strokeWidth', widthVal);
        const isPreset = this.isPresetWidth(widthVal);
        const targetSelectValue = isPreset ? (widthVal === 0 ? '0' : String(widthVal)) : 'CUSTOM';
        PropertyControls.updateSelectValueSilently(widthModeSelect, targetSelectValue);

        if (widthInput) {
          widthInput.classList.toggle('text-zinc-500', isPreset);
          widthInput.classList.toggle('text-white', !isPreset);
        }
      }
    });
  }
}