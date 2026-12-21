/**
 * BatchSelectionAnalyzer.js - Cálculo agregado de propiedades para selección múltiple.
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { resolveEntityTypeLabel } from './PropertySingleView.js';

export function analyzeBatchSelection(selectedEntities, { getLayer, activeLayer, getHexColor }) {
  const { defaultColor } = CAD_THEME.properties;

  const state = {
    sharedTypeLabel: null,
    allSameType: true,
    sharedLayerId: null,
    allSameLayer: true,
    sharedColor: null,
    allSameColor: true,
    allColorByLayer: true,
    allColorCustom: true,
    sharedOpacity: null,
    allSameOpacity: true,
    allOpacityByLayer: true,
    allOpacityCustom: true,
    sharedWidth: null,
    allSameWidth: true,
    allWidthByLayer: true,
    allWidthCustom: true
  };

  for (const ent of selectedEntities) {
    const paperItem = ent.paperItem || ent;
    const isRaster = paperItem?.className === 'Raster' || Boolean(ent?.data?.isImageEntity || paperItem?.data?.isImageEntity);
    const entTypeLabel = resolveEntityTypeLabel(ent, isRaster);

    if (state.sharedTypeLabel === null) {
      state.sharedTypeLabel = entTypeLabel;
    } else if (state.sharedTypeLabel !== entTypeLabel) {
      state.allSameType = false;
    }

    const entLayerId = String(ent.data?.layerId ?? DEFAULT_LAYER_ID);
    if (state.sharedLayerId === null) {
      state.sharedLayerId = entLayerId;
    } else if (state.sharedLayerId !== entLayerId) {
      state.allSameLayer = false;
    }

    const layerOfEnt = getLayer?.(ent.data?.layerId) || activeLayer;

    // Color
    const colorByLayer = ent.data?.colorByLayer !== false;
    if (colorByLayer) state.allColorCustom = false;
    else state.allColorByLayer = false;

    const entColor = colorByLayer
      ? (layerOfEnt ? layerOfEnt.color : defaultColor)
      : (ent.data?.origStrokeColor || paperItem.strokeColor || defaultColor);
    const hex = getHexColor(entColor);

    if (state.sharedColor === null) {
      state.sharedColor = hex;
    } else if (state.sharedColor.toLowerCase() !== hex.toLowerCase()) {
      state.allSameColor = false;
    }

    // Opacidad
    const opacityByLayer = ent.data?.opacityByLayer !== false;
    if (opacityByLayer) state.allOpacityCustom = false;
    else state.allOpacityByLayer = false;

    const entOp = opacityByLayer
      ? (layerOfEnt && layerOfEnt.opacity !== undefined ? layerOfEnt.opacity : 1)
      : (ent.data?.origOpacity !== undefined ? ent.data.origOpacity : (paperItem.opacity !== undefined ? paperItem.opacity : 1));

    if (state.sharedOpacity === null) {
      state.sharedOpacity = entOp;
    } else if (Math.abs(state.sharedOpacity - entOp) > 0.01) {
      state.allSameOpacity = false;
    }

    // Grosor (0 = hairline '-', nunca fallback a 1)
    const widthByLayer = ent.data?.widthByLayer !== false;
    if (widthByLayer) state.allWidthCustom = false;
    else state.allWidthByLayer = false;

    const entW = widthByLayer
      ? (layerOfEnt && layerOfEnt.strokeWidth !== undefined ? layerOfEnt.strokeWidth : 0)
      : (ent.data?.baseStrokeWidth !== undefined ? ent.data.baseStrokeWidth : 0);

    if (state.sharedWidth === null) {
      state.sharedWidth = entW;
    } else if (Math.abs(state.sharedWidth - entW) > 0.001) {
      state.allSameWidth = false;
    }
  }

  return state;
}