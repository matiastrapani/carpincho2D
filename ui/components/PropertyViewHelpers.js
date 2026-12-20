/**
 * PropertyViewHelpers.js - Helpers de renderizado HTML compartidos por las vistas
 * del Panel de Propiedades (Defaults, Single y Batch).
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildLayerOptions(layers, selectedLayerId, { includeMixedOption = false } = {}) {
  const mixedOpt = includeMixedOption
    ? '<option value="" disabled selected>-- Varias --</option>'
    : '';
  const items = layers
    .map((l) => {
      const selected = selectedLayerId !== null && String(l.id) === String(selectedLayerId) ? 'selected' : '';
      return `<option value="${escapeHtml(l.id)}" ${selected}>${escapeHtml(l.name)}</option>`;
    })
    .join('');
  return `${mixedOpt}${items}`;
}

export function buildWidthPresetOptions(presets, activeWidth, isActive) {
  return presets
    .map((preset) => {
      const label = preset === 0 ? '-' : preset.toFixed(1);
      const selected = isActive && activeWidth === preset ? 'selected' : '';
      return `<option value="${preset}" ${selected}>${label}</option>`;
    })
    .join('');
}

export function renderLayerRow({ selectId, layerOptions }) {
  return `
    <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
      <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Capa</span>
      <div class="relative flex items-center flex-1 min-w-0">
        <select id="${selectId}" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
          ${layerOptions}
        </select>
      </div>
    </div>
  `;
}

export function renderColorRow({
  pickerId,
  selectId,
  hexColor,
  isByLayer,
  isCustom = !isByLayer,
  isMixed = false,
  unknownColor = false,
  unknownColorClass = 'text-white',
  tooltip = 'Cambiar color'
}) {
  const swatchHtml = unknownColor
    ? `<button type="button" id="${pickerId}" data-color="${hexColor}" class="w-[23px] h-[23px] p-0 rounded cursor-pointer bg-[#17171c] hover:bg-[#27272a] flex items-center justify-center ${unknownColorClass} text-[11px] font-sans font-bold select-none shrink-0 border-0 outline-none transition-colors">?</button>`
    : `<button type="button" id="${pickerId}" data-color="${hexColor}" style="background-color: ${hexColor}" class="w-[23px] h-[23px] rounded cursor-pointer border-0 outline-none p-0 shrink-0"></button>`;

  return `
    <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
      <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Color</span>
      <div class="flex items-center flex-1 min-w-0 gap-1.5">
        <div class="tooltip-bottom flex items-center shrink-0" data-tooltip="${escapeHtml(tooltip)}">
          ${swatchHtml}
        </div>
        <div class="relative flex-1 min-w-0 flex items-center">
          <select id="${selectId}" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
            ${isMixed ? '<option value="" disabled selected>-- Varios --</option>' : ''}
            <option value="BYLAYER" ${isByLayer ? 'selected' : ''}>Por Capa</option>
            <option value="CUSTOM" ${isCustom ? 'selected' : ''}>Personalizado</option>
          </select>
        </div>
      </div>
    </div>
  `;
}

export function renderOpacityRow({
  containerId,
  inputId,
  percentId = null,
  selectId,
  boxWidthClass = 'w-[62px]',
  inputType = 'number',
  value,
  textColorClass,
  textWeightClass = '',
  hidePercent = false,
  isByLayer,
  isCustom = !isByLayer,
  isMixed = false
}) {
  const numberHtmlAttrs = inputType === 'number' ? 'min="0" max="100"' : '';
  const numberSpinnerClasses = inputType === 'number'
    ? '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none'
    : '';
  const percentIdAttr = percentId ? `id="${percentId}"` : '';
  const percentHiddenClass = hidePercent ? 'hidden' : '';

  return `
    <div class="flex items-center justify-between gap-2 mb-1.5 w-full">
      <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Opacidad</span>
      <div class="flex items-center flex-1 min-w-0 gap-1.5">
        <div id="${containerId}" class="tooltip-bottom flex items-center justify-end ${boxWidthClass} shrink-0 bg-[#17171c] hover:bg-[#27272a] text-[11px] px-2 py-1 rounded cursor-ew-resize border-0 outline-none transition-colors" data-tooltip="Haz clic para editar o arrastra">
          <input type="${inputType}" id="${inputId}" ${numberHtmlAttrs} value="${escapeHtml(value)}" class="w-9 bg-transparent text-right outline-none border-0 ${textColorClass} ${textWeightClass} text-[11px] font-sans tabular-nums p-0 ${numberSpinnerClasses} cursor-ew-resize focus:cursor-text">
          <span ${percentIdAttr} class="text-[11px] ${textColorClass} font-sans tabular-nums ml-0.5 pointer-events-none ${percentHiddenClass}">%</span>
        </div>
        <div class="relative flex-1 min-w-0 flex items-center">
          <select id="${selectId}" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
            ${isMixed ? '<option value="" disabled selected>-- Varios --</option>' : ''}
            <option value="BYLAYER" ${isByLayer ? 'selected' : ''}>Por Capa</option>
            <option value="CUSTOM" ${isCustom ? 'selected' : ''}>Personalizado</option>
          </select>
        </div>
      </div>
    </div>
  `;
}

export function renderWidthRow({
  containerId,
  inputId,
  selectId,
  boxWidthClass = 'w-[62px]',
  value,
  textColorClass,
  textWeightClass = '',
  isByLayer,
  isCustomSelected,
  isMixed = false,
  presetOptionsHtml
}) {
  return `
    <div class="flex items-center justify-between gap-2 w-full">
      <span class="text-[11px] text-zinc-400 w-[55px] shrink-0">Grosor</span>
      <div class="flex items-center flex-1 min-w-0 gap-1.5">
        <div id="${containerId}" class="tooltip-bottom flex items-center justify-end ${boxWidthClass} shrink-0 bg-[#17171c] hover:bg-[#27272a] text-[11px] px-2 py-1 rounded cursor-ew-resize border-0 outline-none transition-colors" data-tooltip="Haz clic para editar o arrastra">
          <input type="text" id="${inputId}" value="${escapeHtml(value)}" class="w-9 bg-transparent text-right outline-none border-0 ${textColorClass} ${textWeightClass} text-[11px] font-sans tabular-nums p-0 cursor-ew-resize focus:cursor-text">
        </div>
        <div class="relative flex-1 min-w-0 flex items-center">
          <select id="${selectId}" class="w-full bg-[#17171c] hover:bg-[#27272a] text-zinc-200 text-[11px] px-2 py-1 rounded outline-none cursor-pointer appearance-none pr-5">
            ${isMixed ? '<option value="" disabled selected>-- Varios --</option>' : ''}
            <option value="BYLAYER" ${isByLayer ? 'selected' : ''}>Por Capa</option>
            ${presetOptionsHtml}
            <option value="CUSTOM" ${isCustomSelected ? 'selected' : ''}>Personalizado</option>
          </select>
        </div>
      </div>
    </div>
  `;
}