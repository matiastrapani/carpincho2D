/**
 * services/io/SvgExportHelper.js
 * Serialización limpia a SVG: soporta exportación selectiva (si hay selección activa)
 * o completa, restaurando los estilos reales de cada entidad sin colores de selección.
 */

export class SvgExportHelper {
  static buildSVGString({ paper, service, utils }) {
    if (!paper?.project) return '';

    const selectionManager = service?.selectionManager || utils?.selectionManager;
    const selectedRaw = selectionManager?.selectedEntities || service?.selectedEntities || [];
    const targetEntities = selectedRaw.filter((ent) => ent && ent.parent);
    const isSelective = targetEntities.length > 0;

    return isSelective
      ? SvgExportHelper._exportSelectedEntities(paper, service, utils, targetEntities)
      : SvgExportHelper._exportFullProject(paper, service, utils);
  }

  static _restoreRealEntityStyles(ent, service, utils) {
    const layerManager = service?.layerManager || utils?.layerManager;
    if (typeof layerManager?.applyLayerStylesToItem === 'function') {
      layerManager.applyLayerStylesToItem(ent);
      return;
    }

    if (ent.data?.isImageEntity) {
      ent.opacity = ent.data.baseOpacity !== undefined ? ent.data.baseOpacity : 1.0;
      return;
    }

    if (ent.data?.origStrokeColor !== undefined) {
      ent.strokeColor = ent.data.origStrokeColor;
    }
    if (ent.data?.baseStrokeWidth !== undefined) {
      ent.strokeWidth = ent.data.baseStrokeWidth;
    }
  }

  static _exportSelectedEntities(paper, service, utils, entities) {
    const selectedSet = new Set(entities);
    const detachedItems = [];
    const savedEntityData = [];

    try {
      ['hudLayer', 'nodesLayer'].forEach((layerName) => {
        const layer = paper.project.layers.find((l) => l.name === layerName);
        if (layer) {
          layer.remove();
          detachedItems.push({ item: layer, parent: paper.project, isLayer: true });
        }
      });

      [utils?.gridGroup, utils?.controlHandlesGroup].forEach((auxGroup) => {
        if (auxGroup?.parent) {
          const parent = auxGroup.parent;
          auxGroup.remove();
          detachedItems.push({ item: auxGroup, parent, isLayer: false });
        }
      });

      (service?.entities || []).forEach((ent) => {
        if (!ent) return;
        if (!selectedSet.has(ent)) {
          if (ent.parent) {
            const parent = ent.parent;
            const index = ent.index;
            ent.remove();
            detachedItems.push({ item: ent, parent, index, isLayer: false });
          }
          return;
        }

        SvgExportHelper._restoreRealEntityStyles(ent, service, utils);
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
      for (let i = detachedItems.length - 1; i >= 0; i--) {
        const { item, parent, index, isLayer } = detachedItems[i];
        if (isLayer) {
          paper.project.addLayer(item);
        } else if (parent) {
          if (typeof index === 'number' && index >= 0 && index <= parent.children.length) {
            parent.insertChild(index, item);
          } else {
            parent.addChild(item);
          }
        }
      }
      utils?.selectionRenderEngine?.updateEntitiesStroke?.();
      utils?.selectionRenderEngine?.renderBezierHandles?.();
    }
  }

  static _exportFullProject(paper, service, utils) {
    const detachedItems = [];
    const savedEntityData = [];

    try {
      ['hudLayer', 'nodesLayer'].forEach((layerName) => {
        const layer = paper.project.layers.find((l) => l.name === layerName);
        if (layer) {
          layer.remove();
          detachedItems.push({ item: layer, parent: paper.project, isLayer: true });
        }
      });

      [utils?.gridGroup, utils?.controlHandlesGroup].forEach((auxGroup) => {
        if (auxGroup?.parent) {
          const parent = auxGroup.parent;
          auxGroup.remove();
          detachedItems.push({ item: auxGroup, parent, isLayer: false });
        }
      });

      (service?.entities || []).forEach((ent) => {
        if (!ent) return;
        SvgExportHelper._restoreRealEntityStyles(ent, service, utils);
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
      detachedItems.forEach(({ item, parent, isLayer }) => {
        if (isLayer) paper.project.addLayer(item);
        else if (parent) parent.addChild(item);
      });
      utils?.selectionRenderEngine?.updateEntitiesStroke?.();
      utils?.selectionRenderEngine?.renderBezierHandles?.();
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