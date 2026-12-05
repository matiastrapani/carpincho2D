/**
 * services/io/SvgExportHelper.js
 * Serialización limpia a SVG: soporta exportación selectiva (si hay selección activa)
 * o completa, restaurando los estilos reales de cada entidad sin colores de selección.
 */

import { BaseEntity } from '../../entities/BaseEntity.js';
import { CANVAS_LAYERS, DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

export class SvgExportHelper {
  static buildSVGString({ paper, service, runtime }) {
    if (!paper?.project) return '';

    const selectionManager = service?.selectionManager || runtime?.selectionManager;
    const selectedRaw = selectionManager?.selectedEntities || service?.selectedEntities || [];
    const targetEntities = selectedRaw
      .map((raw) => BaseEntity.unwrap(raw))
      .filter((ent) => ent && ent.parent);
    const isSelective = targetEntities.length > 0;

    return SvgExportHelper._exportWithIsolation(
      paper,
      service,
      runtime,
      isSelective ? new Set(targetEntities) : null
    );
  }

  static _restoreRealEntityStyles(ent, service, runtime) {
    const layerManager = service?.layerManager || runtime?.layerManager;
    const propertyManager = service?.propertyManager || runtime?.propertyManager;
    const layerId = String(ent.data?.layerId || DEFAULT_LAYER_ID);
    const layer = layerManager?.layers?.get(layerId);
    const layerOpacity = layer?.opacity !== undefined ? layer.opacity : 1.0;

    if (ent.data?.isImageEntity || ent.className === 'Raster') {
      const isByLayer = ent.data?.opacityByLayer !== false;
      ent.opacity = isByLayer
        ? layerOpacity
        : (ent.data?.baseOpacity ?? ent.data?.origOpacity ?? ent.opacity ?? 1.0);
      return;
    }

    const resolvedOpacity = ent.data?.opacityByLayer !== false
      ? layerOpacity
      : (ent.data?.origOpacity !== undefined ? ent.data.origOpacity : (ent.opacity ?? 1.0));
    ent.opacity = resolvedOpacity;

    if (ent.data?.isPointEntity) {
      ent.opacity = 1.0;
      if (ent.data?.origFillColor !== undefined) {
        ent.fillColor = ent.data.origFillColor;
      }
      const pointStroke = propertyManager
        ? propertyManager.getResolvedColor(ent)
        : (ent.data?.origStrokeColor || '#18fcf1');
      const strokeCol = new paper.Color(pointStroke);
      strokeCol.alpha = resolvedOpacity;
      ent.strokeColor = strokeCol;
      return;
    }

    if (ent.data?.origFillColor !== undefined) {
      ent.fillColor = ent.data.origFillColor;
    }

    const resolvedStroke = propertyManager
      ? propertyManager.getResolvedColor(ent)
      : ent.data?.origStrokeColor;
    if (resolvedStroke !== undefined) {
      ent.strokeColor = resolvedStroke;
    }

    const resolvedWidth = propertyManager
      ? propertyManager.getResolvedStrokeWidth(ent)
      : (ent.data?.baseStrokeWidth ?? 0);
    ent.strokeWidth = resolvedWidth === 0 ? 1 : resolvedWidth;
  }

  static _exportWithIsolation(paper, service, runtime, selectedSet = null) {
    const layerManager = service?.layerManager || runtime?.layerManager;
    const detachedItems = [];
    const savedEntityData = [];
    const savedLayerNames = [];

    try {
      [CANVAS_LAYERS.HUD, CANVAS_LAYERS.NODES].forEach((layerName) => {
        const layer = paper.project.layers.find((l) => l.name === layerName);
        if (layer) {
          const index = layer.index;
          layer.remove();
          detachedItems.push({ item: layer, parent: paper.project, index, isLayer: true });
        }
      });

      const handlesGroup = runtime?.controlHandlesGroup || runtime?.selectionRenderer?.controlHandlesGroup;
      [runtime?.gridGroup, handlesGroup].forEach((auxGroup) => {
        if (auxGroup?.parent) {
          const parent = auxGroup.parent;
          const index = auxGroup.index;
          auxGroup.remove();
          detachedItems.push({ item: auxGroup, parent, index, isLayer: false });
        }
      });

      if (layerManager?.layers) {
        layerManager.layers.forEach((layer) => {
          if (layer?.paperGroup && layer.name) {
            savedLayerNames.push({ group: layer.paperGroup, prevName: layer.paperGroup.name });
            layer.paperGroup.name = layer.name;
          }
        });
      }

      (service?.entities || []).forEach((rawEnt) => {
        const ent = BaseEntity.unwrap(rawEnt);
        if (!ent) return;

        if (selectedSet && !selectedSet.has(ent)) {
          if (ent.parent) {
            const parent = ent.parent;
            const index = ent.index;
            ent.remove();
            detachedItems.push({ item: ent, parent, index, isLayer: false });
          }
          return;
        }

        SvgExportHelper._restoreRealEntityStyles(ent, service, runtime);
        if (ent.data && Object.keys(ent.data).length > 0) {
          savedEntityData.push({ ent, data: ent.data });
          ent.data = {};
        }
      });

      return paper.project.exportSVG({
        asString: true,
        bounds: 'content',
        matchShapes: true,
        precision: 4
      });
    } finally {
      savedEntityData.forEach(({ ent, data }) => {
        ent.data = data;
      });
      savedLayerNames.forEach(({ group, prevName }) => {
        group.name = prevName;
      });
      for (let i = detachedItems.length - 1; i >= 0; i--) {
        const { item, parent, index, isLayer } = detachedItems[i];
        if (isLayer) {
          if (typeof index === 'number' && index >= 0 && index <= paper.project.layers.length) {
            paper.project.insertLayer(index, item);
          } else {
            paper.project.addLayer(item);
          }
        } else if (parent) {
          if (typeof index === 'number' && index >= 0 && index <= parent.children.length) {
            parent.insertChild(index, item);
          } else {
            parent.addChild(item);
          }
        }
      }
      runtime?.selectionRenderer?.updateEntitiesStroke?.();
      runtime?.selectionRenderer?.renderBezierHandles?.();
    }
  }

  static async saveSVGBlob(svgString, defaultFileName = 'dibujo_carpincho.svg') {
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });

    if ('showSaveFilePicker' in window) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: defaultFileName,
          types: [{
            description: 'Archivo Vectorial SVG',
            accept: { 'image/svg+xml': ['.svg'] }
          }]
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { saved: true, fileName: handle.name || defaultFileName, method: 'picker' };
      } catch (err) {
        if (err.name === 'AbortError') {
          return { saved: false, fileName: null, method: 'aborted' };
        }
      }
    }

    let chosenName = prompt('Ingrese el nombre para guardar el archivo:', defaultFileName);
    if (!chosenName) {
      return { saved: false, fileName: null, method: 'aborted' };
    }
    if (!chosenName.toLowerCase().endsWith('.svg')) {
      chosenName += '.svg';
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = chosenName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    return { saved: true, fileName: chosenName, method: 'download' };
  }
}