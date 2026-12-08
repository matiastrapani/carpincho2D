/**
 * PropertySingleView.js - Vista y controlador de eventos para Entidad Única
 * en el Panel de Propiedades.
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { PropertyControls } from './PropertyControls.js';

export class PropertySingleView {
  constructor({
    runtime,
    paper = null,
    colorHandler,
    onDispatchCommand,
    onPreviewStateChange,
    getLayer,
    getHexColor,
    formatWidthDisplay,
    isPresetWidth,
    getOpacityTextColorClass,
    getWidthTextColorClass
  }) {
    this.runtime = runtime;
    this.paper = paper;
    this.colorHandler = colorHandler;
    this.onDispatchCommand = onDispatchCommand;
    this.onPreviewStateChange = onPreviewStateChange;
    this.getLayer = getLayer;
    this.getHexColor = getHexColor;
    this.formatWidthDisplay = formatWidthDisplay;
    this.isPresetWidth = isPresetWidth;
    this.getOpacityTextColorClass = getOpacityTextColorClass;
    this.getWidthTextColorClass = getWidthTextColorClass;
  }

  _escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  render(container, entity) {
    const { strokeWidthPresets } = CAD_THEME.properties;
    const layerManager = this.runtime.layerManager;
    const propManager = this.runtime.propertyManager;
    const layers = layerManager ? Array.from(layerManager.layers.values()) : [];
    const currentLayerId = entity.data?.layerId || '0';
    const entityName = entity.name || entity.data?.name || '';

    const isRaster = (this.paper?.Raster && entity instanceof this.paper.Raster)
      || entity.className === 'Raster'
      || entity.data?.isImageEntity;

    const isColorByLayer = entity.data?.colorByLayer !== undefined
      ? entity.data.colorByLayer === true
      : !entity.data?.origStrokeColor;

    const isOpacityByLayer = entity.data?.opacityByLayer !== undefined
      ? entity.data.opacityByLayer === true
      : entity.data?.origOpacity === undefined;

    const isWidthByLayer = entity.data?.widthByLayer !== undefined
      ? entity.data.widthByLayer === true
      : entity.data?.baseStrokeWidth === undefined;

    const hexColor = this.getHexColor(propManager.getResolvedColor(entity));
    const resolvedOpacity = propManager.getResolvedOpacity(entity);
    const opacityPct = Math.round(resolvedOpacity * 100);
    const resolvedWidth = propManager.getResolvedStrokeWidth(entity);
    const formattedWidth = this.formatWidthDisplay(resolvedWidth);

    const opacityColorClass = this.getOpacityTextColorClass(isOpacityByLayer);
    const widthColorClass = this.getWidthTextColorClass(isWidthByLayer, resolvedWidth);

    const layerOptions = layers
      .map((l) => `<option value="${this._escapeHtml(l.id)}" ${String(l.id) === String(currentLayerId) ? 'selected' : ''}>${this._escapeHtml(l.name)}</option>`)
      .join('');

    const widthPresetOptions = strokeWidthPresets.map((preset) => {
      const label = preset === 0 ? '-' : preset.toFixed(1);
      const selected = !isWidthByLayer && resolvedWidth === preset ? 'selected' : '';
      return `<option value="${preset}" ${selected}>${label}</option>`;
    }).join('');

    container.innerHTML = `
      <div class="pb-6">
        <!-- Nombre -->
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full mt-2">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Nombre</span>
          <input type="text" id="propNameInput" value="${this._escapeHtml(entityName)}" placeholder="${this._escapeHtml(entity.type || 'Elemento')}" class="w-full bg-[#17171c] hover:bg-[#27272a] focus:bg-[#09090b] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none border-0 flex-1 min-w-0 transition-colors">
        </div>

        <!-- Capa -->
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Capa</span>
          <div class="relative flex items-center flex-1 min-w-0">
            <select id="propLayerSelect" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
              ${layerOptions}
            </select>
          </div>
        </div>

        <!-- Color -->
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Color</span>
          <div class="flex items-center flex-1 min-w-0 gap-1.5">
            <div class="tooltip-bottom flex items-center shrink-0" data-tooltip="Cambiar color">
              <button type="button" id="propColorPicker" data-color="${hexColor}" style="background-color: ${hexColor}" class="w-[23px] h-[23px] rounded cursor-pointer border-0 outline-none p-0 shrink-0"></button>
            </div>
            <div class="relative flex-1 min-w-0 flex items-center">
              <select id="propColorModeSelect" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
                <option value="BYLAYER" ${isColorByLayer ? 'selected' : ''}>Por Capa</option>
                <option value="CUSTOM" ${!isColorByLayer ? 'selected' : ''}>Personalizado</option>
              </select>
            </div>
          </div>
        </div>

        <!-- Opacidad -->
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Opacidad</span>
          <div class="flex items-center flex-1 min-w-0 gap-1.5">
            <div id="propOpacityContainer" class="tooltip-bottom flex items-center justify-end w-[62px] shrink-0 bg-[#17171c] hover:bg-[#27272a] text-[11px] px-2 py-1 rounded cursor-ew-resize border-0 outline-none transition-colors" data-tooltip="Haz clic para editar o arrastra">
              <input type="number" id="propOpacityInput" min="0" max="100" value="${opacityPct}" class="w-9 bg-transparent text-right outline-none border-0 ${opacityColorClass} text-[11px] font-sans tabular-nums p-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none cursor-ew-resize focus:cursor-text">
              <span class="text-[11px] ${opacityColorClass} font-sans tabular-nums ml-0.5 pointer-events-none">%</span>
            </div>
            <div class="relative flex-1 min-w-0 flex items-center">
              <select id="propOpacityModeSelect" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
                <option value="BYLAYER" ${isOpacityByLayer ? 'selected' : ''}>Por Capa</option>
                <option value="CUSTOM" ${!isOpacityByLayer ? 'selected' : ''}>Personalizado</option>
              </select>
            </div>
          </div>
        </div>

        ${!isRaster ? `
          <!-- Grosor (Omitido para Imágenes) -->
          <div class="flex items-center justify-between gap-2 w-full">
            <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Grosor</span>
            <div class="flex items-center flex-1 min-w-0 gap-1.5">
              <div id="propWidthContainer" class="tooltip-bottom flex items-center justify-end w-[62px] shrink-0 bg-[#17171c] hover:bg-[#27272a] text-[11px] px-2 py-1 rounded cursor-ew-resize border-0 outline-none transition-colors" data-tooltip="Haz clic para editar o arrastra">
                <input type="text" id="propWidthInput" value="${formattedWidth}" class="w-9 bg-transparent text-right outline-none border-0 ${widthColorClass} text-[11px] font-sans tabular-nums p-0 cursor-ew-resize focus:cursor-text">
              </div>
              <div class="relative flex-1 min-w-0 flex items-center">
                <select id="propWidthModeSelect" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
                  <option value="BYLAYER" ${isWidthByLayer ? 'selected' : ''}>Por Capa</option>
                  ${widthPresetOptions}
                  <option value="CUSTOM" ${!isWidthByLayer && !strokeWidthPresets.includes(resolvedWidth) ? 'selected' : ''}>Personalizado</option>
                </select>
              </div>
            </div>
          </div>
        ` : ''}
      </div>
    `;

    PropertyControls.attachInputIsolation(container);
    this._attachEvents(container, entity);
  }

  _attachEvents(container, entity) {
    const { defaultColor, customFallbackColor } = CAD_THEME.properties;
    const propManager = this.runtime.propertyManager;

    const nameInput = container.querySelector('#propNameInput');
    const layerSelect = container.querySelector('#propLayerSelect');
    const colorModeSelect = container.querySelector('#propColorModeSelect');
    const colorPicker = container.querySelector('#propColorPicker');

    const opacityModeSelect = container.querySelector('#propOpacityModeSelect');
    const opacityContainer = container.querySelector('#propOpacityContainer');
    const opacityInput = container.querySelector('#propOpacityInput');

    const widthModeSelect = container.querySelector('#propWidthModeSelect');
    const widthContainer = container.querySelector('#propWidthContainer');
    const widthInput = container.querySelector('#propWidthInput');

    const activeLayer = this.getLayer(entity.data?.layerId || '0');

    nameInput?.addEventListener('change', (e) => {
      const rawName = e.target.value.trim();
      const currentName = String(entity.name || entity.data?.name || '').trim();
      if (!rawName) {
        e.target.value = currentName;
        return;
      }
      const uniqueName = this.runtime?.ensureUniqueEntityName
        ? this.runtime.ensureUniqueEntityName(rawName, entity)
        : rawName;
      e.target.value = uniqueName;
      this.onDispatchCommand({ name: uniqueName }, entity);
    });

    layerSelect?.addEventListener('change', (e) => {
      this.onDispatchCommand({ layerId: e.target.value }, entity);
    });

    colorModeSelect?.addEventListener('change', (e) => {
      const isByLayer = e.target.value === 'BYLAYER';
      const curColor = colorPicker?.dataset.color || customFallbackColor;
      this.onDispatchCommand({
        colorByLayer: isByLayer,
        origStrokeColor: isByLayer ? undefined : curColor,
        strokeColor: isByLayer ? (activeLayer ? activeLayer.color : defaultColor) : curColor
      }, entity);
    });

    colorPicker?.addEventListener('click', (e) => {
      e.preventDefault();
      this.colorHandler.openForEntity(entity, colorPicker);
    });

    opacityModeSelect?.addEventListener('change', (e) => {
      const isByLayer = e.target.value === 'BYLAYER';
      const pctVal = parseFloat(opacityInput ? opacityInput.value : 100);
      const val = pctVal / 100;
      this.onDispatchCommand({
        opacityByLayer: isByLayer,
        origOpacity: isByLayer ? undefined : val,
        baseOpacity: isByLayer ? undefined : val,
        opacity: isByLayer ? (activeLayer?.opacity ?? 1) : val
      }, entity);
    });

    const captureOpacitySnapshot = () => ({
      opacityByLayer: entity.data?.opacityByLayer,
      origOpacity: entity.data?.origOpacity,
      baseOpacity: entity.data?.baseOpacity,
      opacity: entity.opacity
    });

    let opacityStartSnapshot = captureOpacitySnapshot();
    let isOpacityScrubbing = false;

    PropertyControls.attachScrubInput(opacityContainer, opacityInput, (pctVal) => {
      if (isOpacityScrubbing) {
        isOpacityScrubbing = false;
        this.onPreviewStateChange?.(false);
      }
      const opacityVal = pctVal / 100;
      this.onDispatchCommand({
        opacityByLayer: false,
        origOpacity: opacityVal,
        baseOpacity: opacityVal,
        opacity: opacityVal
      }, entity, opacityStartSnapshot);
      opacityStartSnapshot = captureOpacitySnapshot();
    }, {
      min: 0, max: 100, step: 1, precision: 0,
      onScrubStart: () => {
        opacityStartSnapshot = captureOpacitySnapshot();
      },
      onLiveChange: (val) => {
        if (!isOpacityScrubbing) {
          isOpacityScrubbing = true;
          this.onPreviewStateChange?.(true);
        }
        propManager.previewEntitiesProperty(entity, { opacity: val / 100 });
        if (opacityInput) {
          opacityInput.classList.remove('text-zinc-500');
          opacityInput.classList.add('text-white');
        }
      }
    });

    widthModeSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === 'BYLAYER') {
        const layerWidth = activeLayer?.strokeWidth !== undefined ? activeLayer.strokeWidth : 0;
        this.onDispatchCommand({ widthByLayer: true, baseStrokeWidth: undefined, strokeWidth: layerWidth }, entity);
      } else if (val === 'CUSTOM') {
        const num = parseFloat(widthInput ? widthInput.value : 1.0) || 1.0;
        this.onDispatchCommand({ widthByLayer: false, baseStrokeWidth: num, strokeWidth: num }, entity);
      } else {
        const num = parseFloat(val);
        this.onDispatchCommand({ widthByLayer: false, baseStrokeWidth: num, strokeWidth: num }, entity);
      }
    });

    const captureWidthSnapshot = () => ({
      widthByLayer: entity.data?.widthByLayer,
      baseStrokeWidth: entity.data?.baseStrokeWidth,
      strokeWidth: entity.strokeWidth
    });

    let widthStartSnapshot = captureWidthSnapshot();
    let isWidthScrubbing = false;

    PropertyControls.attachScrubInput(widthContainer, widthInput, (widthVal) => {
      if (isWidthScrubbing) {
        isWidthScrubbing = false;
        this.onPreviewStateChange?.(false);
      }
      this.onDispatchCommand({
        widthByLayer: false,
        baseStrokeWidth: widthVal,
        strokeWidth: widthVal
      }, entity, widthStartSnapshot);
      widthStartSnapshot = captureWidthSnapshot();
    }, {
      min: 0, max: null, step: 0.1, precision: 1,
      formatValue: (v) => this.formatWidthDisplay(v),
      onScrubStart: () => {
        widthStartSnapshot = captureWidthSnapshot();
      },
      onLiveChange: (val) => {
        if (!isWidthScrubbing) {
          isWidthScrubbing = true;
          this.onPreviewStateChange?.(true);
        }
        propManager.previewEntitiesProperty(entity, { strokeWidth: val });
        const isPreset = this.isPresetWidth(val);
        if (widthInput) {
          widthInput.classList.toggle('text-zinc-500', isPreset);
          widthInput.classList.toggle('text-white', !isPreset);
        }
      }
    });
  }
}