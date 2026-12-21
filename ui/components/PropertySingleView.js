/**
 * PropertySingleView.js - Vista y controlador de eventos para Entidad Única
 * en el Panel de Propiedades.
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { PropertyControls } from './PropertyControls.js';
import {
  escapeHtml,
  buildLayerOptions,
  buildWidthPresetOptions,
  renderLayerRow,
  renderColorRow,
  renderOpacityRow,
  renderWidthRow
} from './PropertyViewHelpers.js';

const ENTITY_TYPE_LABELS = {
  line: 'Línea',
  polyline: 'Polilínea',
  polycurve: 'Policurva',
  rectangle: 'Rectángulo',
  circle: 'Círculo',
  arc: 'Arco',
  ellipse: 'Elipse',
  elliptical_arc: 'Arco elíptico',
  bezier: 'Bézier',
  bspline: 'B-Spline',
  spline: 'Spline',
  point: 'Punto',
  image: 'Imagen',
  compound_path: 'Trazado compuesto'
};

export function resolveEntityTypeLabel(entity, isRaster = false) {
  if (isRaster) return 'Imagen';
  const rawType = entity?.data?.entity?.type || entity?.type || '';
  const key = String(rawType).toLowerCase();
  if (ENTITY_TYPE_LABELS[key]) return ENTITY_TYPE_LABELS[key];
  if (entity?.data?.isBSpline) return 'B-Spline';
  if (entity?.data?.isSpline) return 'Spline';
  if (entity?.data?.isCircleEntity) return 'Círculo';
  if (entity?.data?.isArcEntity) return 'Arco';
  if (entity?.data?.isEllipseEntity) return 'Elipse';
  if (entity?.data?.isEllipticalArcEntity) return 'Arco elíptico';
  if (entity?.data?.isRectangleEntity) return 'Rectángulo';
  if (entity?.data?.isPointEntity) return 'Punto';
  return rawType || 'Elemento';
}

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

  render(container, entity) {
    const { strokeWidthPresets } = CAD_THEME.properties;
    const layerManager = this.runtime.layerManager;
    const propManager = this.runtime.propertyManager;
    const layers = layerManager ? Array.from(layerManager.layers.values()) : [];
    const currentLayerId = entity.data?.layerId || DEFAULT_LAYER_ID;
    const entityName = entity.name || entity.data?.name || '';

    const isRaster = (this.paper?.Raster && entity instanceof this.paper.Raster)
      || entity.className === 'Raster'
      || entity.data?.isImageEntity;
    const entityTypeLabel = resolveEntityTypeLabel(entity, isRaster);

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

    const layerOptions = buildLayerOptions(layers, currentLayerId);
    const widthPresetOptions = buildWidthPresetOptions(strokeWidthPresets, resolvedWidth, !isWidthByLayer);

    container.innerHTML = `
      <div class="pb-6">
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full mt-2">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Tipo</span>
          <input type="text" id="propTypeInput" value="${escapeHtml(entityTypeLabel)}" readonly disabled class="w-full bg-[#121215] text-zinc-500 text-[11px] px-2 py-1 rounded outline-none border border-[#27272a]/30 flex-1 min-w-0 cursor-not-allowed select-none">
        </div>
        <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
          <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Nombre</span>
          <input type="text" id="propNameInput" value="${escapeHtml(entityName)}" placeholder="${escapeHtml(entity.type || 'Elemento')}" class="w-full bg-[#17171c] hover:bg-[#27272a] focus:bg-[#09090b] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none border-0 flex-1 min-w-0 transition-colors">
        </div>
        ${renderLayerRow({ selectId: 'propLayerSelect', layerOptions })}
        ${renderColorRow({
          pickerId: 'propColorPicker',
          selectId: 'propColorModeSelect',
          hexColor,
          isByLayer: isColorByLayer
        })}
        ${renderOpacityRow({
          containerId: 'propOpacityContainer',
          inputId: 'propOpacityInput',
          percentId: 'propOpacityPercent',
          selectId: 'propOpacityModeSelect',
          value: opacityPct,
          textColorClass: opacityColorClass,
          isByLayer: isOpacityByLayer
        })}
        ${!isRaster ? renderWidthRow({
          containerId: 'propWidthContainer',
          inputId: 'propWidthInput',
          selectId: 'propWidthModeSelect',
          value: formattedWidth,
          textColorClass: widthColorClass,
          isByLayer: isWidthByLayer,
          isCustomSelected: !isWidthByLayer && !strokeWidthPresets.includes(resolvedWidth),
          presetOptionsHtml: widthPresetOptions
        }) : ''}
        <div id="propEntityExtraSection"></div>
      </div>
    `;

    this._renderEntityCustomSection(container, entity);
    PropertyControls.attachInputIsolation(container);
    this._attachEvents(container, entity);
  }

  _renderEntityCustomSection(container, entity) {
    const extraSlot = container.querySelector('#propEntityExtraSection');
    if (!extraSlot) return;

    const domainEntity = entity?.renderPropertySection
      ? entity
      : (entity?.data?.entity?.renderPropertySection ? entity.data.entity : null);

    if (domainEntity) {
      domainEntity.renderPropertySection(extraSlot, {
        runtime: this.runtime,
        onDispatchCommand: this.onDispatchCommand,
        onPreviewStateChange: this.onPreviewStateChange
      });
    }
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
    const opacityPercent = container.querySelector('#propOpacityPercent');

    const widthModeSelect = container.querySelector('#propWidthModeSelect');
    const widthContainer = container.querySelector('#propWidthContainer');
    const widthInput = container.querySelector('#propWidthInput');

    const activeLayer = this.getLayer(entity.data?.layerId || DEFAULT_LAYER_ID);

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
        if (opacityModeSelect) {
          PropertyControls.updateSelectValueSilently(opacityModeSelect, 'CUSTOM');
        }
        if (opacityInput) {
          opacityInput.classList.remove('text-zinc-500');
          opacityInput.classList.add('text-white');
        }
        if (opacityPercent) {
          opacityPercent.classList.remove('text-zinc-500');
          opacityPercent.classList.add('text-white');
        }
      }
    });

    widthModeSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === 'BYLAYER') {
        const layerWidth = activeLayer?.strokeWidth !== undefined ? activeLayer.strokeWidth : 0;
        this.onDispatchCommand({ widthByLayer: true, baseStrokeWidth: undefined, strokeWidth: layerWidth }, entity);
      } else if (val === 'CUSTOM') {
        const parsed = widthInput ? parseFloat(widthInput.value) : NaN;
        const num = Number.isFinite(parsed) ? parsed : 0;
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