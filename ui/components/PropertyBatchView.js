/**
 * PropertyBatchView.js - Vista y controlador de eventos para Selección Múltiple
 * en el Panel de Propiedades.
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { PropertyControls } from './PropertyControls.js';
import { GroupEntitiesCommand, UngroupEntitiesCommand } from '../../services/commands/cadCommands.js';
import { RenameGroupCommand } from '../../services/commands/GroupCommands.js';
import { analyzeBatchSelection } from './BatchSelectionAnalyzer.js';
import {
  buildLayerOptions,
  buildWidthPresetOptions,
  renderLayerRow,
  renderColorRow,
  renderOpacityRow,
  renderWidthRow
} from './PropertyViewHelpers.js';

export class PropertyBatchView {
  constructor({
    runtime,
    colorHandler,
    onDispatchCommand,
    onPreviewStateChange,
    getLayer,
    getHexColor,
    formatWidthDisplay,
    isPresetWidth,
    getWidthTextColorClass
  }) {
    this.runtime = runtime;
    this.colorHandler = colorHandler;
    this.onDispatchCommand = onDispatchCommand;
    this.onPreviewStateChange = onPreviewStateChange;
    this.getLayer = getLayer;
    this.getHexColor = getHexColor;
    this.formatWidthDisplay = formatWidthDisplay;
    this.isPresetWidth = isPresetWidth;
    this.getWidthTextColorClass = getWidthTextColorClass;
  }

  render(container, selectedEntities) {
    const { defaultColor, strokeWidthPresets } = CAD_THEME.properties;
    const layerManager = this.runtime.layerManager;
    const propManager = this.runtime.propertyManager;
    const layers = layerManager ? Array.from(layerManager.layers.values()) : [];
    const activeLayer = layerManager ? layerManager.getActiveLayer() : null;
    const defaults = propManager ? propManager.defaultSettings : null;

    const s = analyzeBatchSelection(selectedEntities, {
      getLayer: this.getLayer,
      activeLayer,
      getHexColor: this.getHexColor
    });

    const isColorCustomMode = s.allColorCustom && s.allSameColor;
    const isColorMixedMode = !s.allColorByLayer && !isColorCustomMode;

    const isOpacityCustomMode = s.allOpacityCustom && s.allSameOpacity;
    const isOpacityMixedMode = !s.allOpacityByLayer && !isOpacityCustomMode;

    const isWidthCustomMode = s.allWidthCustom && s.allSameWidth;
    const isWidthMixedMode = !s.allWidthByLayer && !isWidthCustomMode;

    const colorQuestionClass = s.allColorByLayer ? 'text-zinc-500' : 'text-white';
    const opacityColorClass = s.allOpacityByLayer ? 'text-zinc-500' : 'text-white';
    const opacityWeightClass = s.allSameOpacity ? 'font-normal' : 'font-bold';

    const widthColorClass = s.allWidthByLayer
      ? 'text-zinc-500'
      : (s.allSameWidth ? this.getWidthTextColorClass(false, s.sharedWidth) : 'text-white');
    const widthWeightClass = s.allSameWidth ? 'font-normal' : 'font-bold';

    const defaultFallbackColor = defaults?.color && defaults.color !== 'BYLAYER'
      ? defaults.color
      : (activeLayer ? activeLayer.color : defaultColor);
    const batchHexColor = this.getHexColor(s.allSameColor && s.sharedColor ? s.sharedColor : defaultFallbackColor);

    const opacityDisplay = s.allSameOpacity && s.sharedOpacity !== null ? `${Math.round(s.sharedOpacity * 100)}` : '?';
    const widthDisplay = s.allSameWidth && s.sharedWidth !== null ? this.formatWidthDisplay(s.sharedWidth) : '?';

    const layerOptions = buildLayerOptions(layers, s.allSameLayer ? s.sharedLayerId : null, {
      includeMixedOption: !s.allSameLayer
    });
    const widthPresetOptions = buildWidthPresetOptions(strokeWidthPresets, s.sharedWidth, isWidthCustomMode);

    const groupIds = selectedEntities
      .map((ent) => ent?.data?.groupId || ent?.paperItem?.data?.groupId || null)
      .filter(Boolean);
    const hasAnyGroup = groupIds.length > 0;
    const isSingleGroup = groupIds.length === selectedEntities.length && new Set(groupIds).size === 1;
    const sharedGroupId = isSingleGroup ? groupIds[0] : null;
    const groupName = sharedGroupId
      ? (this.runtime?.service?.selectionManager?.getGroupName?.(sharedGroupId) || 'Grupo')
      : '';
    const typeValue = (isSingleGroup
      ? 'Grupo'
      : (s.allSameType && s.sharedTypeLabel ? s.sharedTypeLabel : '-- Varios --')).replace(/"/g, '&quot;');
    const nameLabel = isSingleGroup ? 'Nombre' : 'Nombres';
    const nameValue = (isSingleGroup ? groupName : '-- Varios --').replace(/"/g, '&quot;');

    const groupActionsHtml = `
      <div class="flex items-center gap-1.5 mt-3 pt-2 border-t border-[#27272a]/60">
        ${!isSingleGroup ? `
          <button type="button" id="btnPropGroup" class="flex-1 bg-[#1e1e24] hover:bg-[#27272a] text-zinc-200 text-[11px] py-1 px-2 rounded transition-colors cursor-pointer">
            Agrupar
          </button>` : ''}
        ${hasAnyGroup ? `
          <button type="button" id="btnPropUngroup" class="flex-1 bg-[#1e1e24] hover:bg-[#27272a] text-zinc-200 text-[11px] py-1 px-2 rounded transition-colors cursor-pointer">
            Desagrupar
          </button>` : ''}
      </div>`;

    container.innerHTML = `
      <div class="pb-6">
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full mt-2">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Tipo</span>
          <input type="text" id="propBatchTypeInput" value="${typeValue}" readonly disabled class="w-full bg-[#121215] text-zinc-500 text-[11px] px-2 py-1 rounded outline-none border border-[#27272a]/30 flex-1 min-w-0 cursor-not-allowed select-none">
        </div>
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">${nameLabel}</span>
          <input type="text" id="propBatchNameInput" value="${nameValue}" ${isSingleGroup ? `data-group-id="${sharedGroupId}"` : 'disabled'} class="w-full bg-[#121215] ${isSingleGroup ? 'text-zinc-200' : 'text-zinc-500 cursor-not-allowed select-none'} text-[11px] px-2 py-1 rounded outline-none border border-[#27272a]/30 flex-1 min-w-0">
        </div>
        ${renderLayerRow({ selectId: 'propBatchLayerSelect', layerOptions })}
        ${renderColorRow({
          pickerId: 'propBatchColorPicker',
          selectId: 'propBatchColorModeSelect',
          hexColor: batchHexColor,
          isByLayer: s.allColorByLayer,
          isCustom: isColorCustomMode,
          isMixed: isColorMixedMode,
          unknownColor: !s.allSameColor,
          unknownColorClass: colorQuestionClass,
          tooltip: 'Cambiar color en lote'
        })}
        ${renderOpacityRow({
          containerId: 'propBatchOpacityContainer',
          inputId: 'propBatchOpacityInput',
          percentId: 'propBatchOpacityPercent',
          selectId: 'propBatchOpacityModeSelect',
          inputType: 'text',
          value: opacityDisplay,
          textColorClass: opacityColorClass,
          textWeightClass: opacityWeightClass,
          hidePercent: !s.allSameOpacity,
          isByLayer: s.allOpacityByLayer,
          isCustom: isOpacityCustomMode,
          isMixed: isOpacityMixedMode
        })}
        ${renderWidthRow({
          containerId: 'propBatchWidthContainer',
          inputId: 'propBatchWidthInput',
          selectId: 'propBatchWidthModeSelect',
          value: widthDisplay,
          textColorClass: widthColorClass,
          textWeightClass: widthWeightClass,
          isByLayer: s.allWidthByLayer,
          isCustomSelected: isWidthCustomMode && !strokeWidthPresets.includes(s.sharedWidth),
          isMixed: isWidthMixedMode,
          presetOptionsHtml: widthPresetOptions
        })}
        ${groupActionsHtml}
      </div>
    `;

    PropertyControls.attachInputIsolation(container);
    this._attachEvents(container, selectedEntities);
  }

  _attachEvents(container, selectedEntities) {
    this._bindBatchLayerEvents(container);
    this._bindBatchColorEvents(container);
    this._bindBatchOpacityEvents(container, selectedEntities);
    this._bindBatchWidthEvents(container, selectedEntities);
    this._bindBatchGroupEvents(container, selectedEntities);
  }

  _bindBatchGroupEvents(container, selectedEntities) {
    const btnGroup = container.querySelector('#btnPropGroup');
    const btnUngroup = container.querySelector('#btnPropUngroup');
    const nameInput = container.querySelector('#propBatchNameInput');
    const cadService = this.runtime?.cadService || this.runtime?.service || null;
    if (!cadService) return;

    if (nameInput && nameInput.dataset.groupId) {
      const commitRename = () => {
        const groupId = nameInput.dataset.groupId;
        const nextName = nameInput.value.trim();
        const currentName = cadService.selectionManager?.getGroupName?.(groupId) || 'Grupo';
        if (!nextName) {
          nameInput.value = currentName;
          return;
        }
        if (nextName === currentName) return;
        cadService.executeCommand(new RenameGroupCommand(cadService, groupId, nextName));
      };
      nameInput.addEventListener('change', commitRename);
      nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          nameInput.blur();
        }
      });
    }

    btnGroup?.addEventListener('click', () => {
      if (selectedEntities.length < 2) return;
      cadService.executeCommand(new GroupEntitiesCommand(cadService, selectedEntities));
    });

    btnUngroup?.addEventListener('click', () => {
      const grouped = selectedEntities.filter((ent) => ent?.data?.groupId || ent?.paperItem?.data?.groupId);
      if (grouped.length === 0) return;
      cadService.executeCommand(new UngroupEntitiesCommand(cadService, grouped));
    });
  }

  _bindBatchLayerEvents(container) {
    const batchLayerSelect = container.querySelector('#propBatchLayerSelect');
    batchLayerSelect?.addEventListener('change', (e) => {
      const targetLayerId = e.target.value;
      if (!targetLayerId) return;
      this.onDispatchCommand({ layerId: targetLayerId });
    });
  }

  _bindBatchColorEvents(container) {
    const { customFallbackColor } = CAD_THEME.properties;
    const batchColorModeSelect = container.querySelector('#propBatchColorModeSelect');
    const batchColorPicker = container.querySelector('#propBatchColorPicker');

    batchColorModeSelect?.addEventListener('change', (e) => {
      const isByLayer = e.target.value === 'BYLAYER';
      this.onDispatchCommand({
        colorByLayer: isByLayer,
        origStrokeColor: isByLayer ? undefined : (batchColorPicker?.dataset.color || customFallbackColor)
      });
    });

    batchColorPicker?.addEventListener('click', (e) => {
      e.preventDefault();
      this.colorHandler.openForBatch(batchColorPicker);
    });
  }

  _bindBatchOpacityEvents(container, selectedEntities) {
    const propManager = this.runtime.propertyManager;
    const batchOpacityModeSelect = container.querySelector('#propBatchOpacityModeSelect');
    const batchOpacityContainer = container.querySelector('#propBatchOpacityContainer');
    const batchOpacityInput = container.querySelector('#propBatchOpacityInput');
    const batchOpacityPercent = container.querySelector('#propBatchOpacityPercent');

    batchOpacityModeSelect?.addEventListener('change', (e) => {
      const isByLayer = e.target.value === 'BYLAYER';
      const pctVal = parseFloat(batchOpacityInput ? batchOpacityInput.value : 100) || 100;
      const val = pctVal / 100;
      this.onDispatchCommand({
        opacityByLayer: isByLayer,
        origOpacity: isByLayer ? undefined : val,
        baseOpacity: isByLayer ? undefined : val,
        opacity: isByLayer ? undefined : val
      });
    });

    const captureOpacitySnapshots = () => selectedEntities.map((ent) => ({
      opacityByLayer: ent.data?.opacityByLayer,
      origOpacity: ent.data?.origOpacity,
      baseOpacity: ent.data?.baseOpacity,
      opacity: ent.opacity
    }));

    let opacityStartSnapshots = captureOpacitySnapshots();
    let isOpacityScrubbing = false;

    PropertyControls.attachScrubInput(batchOpacityContainer, batchOpacityInput, (pctVal) => {
      if (isOpacityScrubbing) {
        isOpacityScrubbing = false;
        this.onPreviewStateChange?.(false);
      }
      const val = pctVal / 100;
      this.onDispatchCommand(
        { opacityByLayer: false, origOpacity: val, baseOpacity: val, opacity: val },
        null,
        opacityStartSnapshots
      );
      opacityStartSnapshots = captureOpacitySnapshots();
    }, {
      min: 0, max: 100, step: 1, precision: 0,
      onScrubStart: () => {
        opacityStartSnapshots = captureOpacitySnapshots();
      },
      onLiveChange: (val) => {
        if (!isOpacityScrubbing) {
          isOpacityScrubbing = true;
          this.onPreviewStateChange?.(true);
        }
        propManager.previewEntitiesProperty(selectedEntities, { opacity: val / 100 });
        if (batchOpacityModeSelect) {
          PropertyControls.updateSelectValueSilently(batchOpacityModeSelect, 'CUSTOM');
        }
        if (batchOpacityInput) {
          batchOpacityInput.classList.remove('text-zinc-500', 'font-bold');
          batchOpacityInput.classList.add('text-white', 'font-normal');
        }
        if (batchOpacityPercent) {
          batchOpacityPercent.classList.remove('hidden', 'text-zinc-500');
          batchOpacityPercent.classList.add('text-white');
        }
      }
    });
  }

  _bindBatchWidthEvents(container, selectedEntities) {
    const propManager = this.runtime.propertyManager;
    const batchWidthModeSelect = container.querySelector('#propBatchWidthModeSelect');
    const batchWidthContainer = container.querySelector('#propBatchWidthContainer');
    const batchWidthInput = container.querySelector('#propBatchWidthInput');

    batchWidthModeSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === 'BYLAYER') {
        this.onDispatchCommand({ widthByLayer: true, baseStrokeWidth: undefined });
      } else if (val === 'CUSTOM') {
        const parsed = batchWidthInput ? parseFloat(batchWidthInput.value) : NaN;
        const num = Number.isFinite(parsed) ? parsed : 0;
        this.onDispatchCommand({ widthByLayer: false, baseStrokeWidth: num, strokeWidth: num });
      } else {
        const num = parseFloat(val);
        this.onDispatchCommand({ widthByLayer: false, baseStrokeWidth: num, strokeWidth: num });
      }
    });

    const captureWidthSnapshots = () => selectedEntities.map((ent) => ({
      widthByLayer: ent.data?.widthByLayer,
      baseStrokeWidth: ent.data?.baseStrokeWidth,
      strokeWidth: ent.strokeWidth
    }));

    let widthStartSnapshots = captureWidthSnapshots();
    let isWidthScrubbing = false;

    PropertyControls.attachScrubInput(batchWidthContainer, batchWidthInput, (widthVal) => {
      if (isWidthScrubbing) {
        isWidthScrubbing = false;
        this.onPreviewStateChange?.(false);
      }
      this.onDispatchCommand(
        { widthByLayer: false, baseStrokeWidth: widthVal, strokeWidth: widthVal },
        null,
        widthStartSnapshots
      );
      widthStartSnapshots = captureWidthSnapshots();
    }, {
      min: 0, max: null, step: 0.1, precision: 1,
      formatValue: (v) => this.formatWidthDisplay(v),
      onScrubStart: () => {
        widthStartSnapshots = captureWidthSnapshots();
      },
      onLiveChange: (val) => {
        if (!isWidthScrubbing) {
          isWidthScrubbing = true;
          this.onPreviewStateChange?.(true);
        }
        propManager.previewEntitiesProperty(selectedEntities, { strokeWidth: val });
        const isPreset = this.isPresetWidth(val);
        if (batchWidthInput) {
          batchWidthInput.classList.toggle('text-zinc-500', isPreset);
          batchWidthInput.classList.toggle('text-white', !isPreset);
        }
      }
    });
  }
}