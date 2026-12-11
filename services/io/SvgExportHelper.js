/**
 * services/io/SvgExportHelper.js
 * Serialización limpia a SVG: soporta exportación selectiva (si hay selección activa)
 * o completa, restaurando los estilos reales de cada entidad sin colores de selección.
 */

import { CANVAS_LAYERS, DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

const EXPORT_PRECISION = 4;

export class SvgExportHelper {
  static buildSVGString({ paper, service, runtime }) {
    if (!paper?.project) return '';

    const selectionManager = service?.selectionManager || runtime?.selectionManager;
    const selectedRaw = selectionManager?.selectedEntities || service?.selectedEntities || [];
    const targetEntities = selectedRaw
      .map((raw) => raw?.paperItem || raw)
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

  static _buildExactSvgPrimitive(ent, precision = EXPORT_PRECISION) {
    const data = ent?.data;
    const fmt = (val) => Number(Number(val).toFixed(precision));

    if (data?.isCircleEntity) {
      const center = data.centerPt || ent.position;
      const radius = Number(data.radius);
      if (!center || !Number.isFinite(radius) || radius <= 0) return null;
      return {
        tagName: 'circle',
        attrs: {
          cx: String(fmt(center.x)),
          cy: String(fmt(center.y)),
          r: String(fmt(radius))
        }
      };
    }

    if (data?.isEllipseEntity || data?.entity?.type === 'ellipse') {
      const center = data.centerPt || ent.position;
      const rx = Number(data.rx ?? data.radiusX);
      const ry = Number(data.ry ?? data.radiusY);
      const rot = Number(data.rotationAngle ?? 0);
      if (!center || !Number.isFinite(rx) || !Number.isFinite(ry) || rx <= 0 || ry <= 0) return null;
      const attrs = {
        cx: String(fmt(center.x)),
        cy: String(fmt(center.y)),
        rx: String(fmt(rx)),
        ry: String(fmt(ry))
      };
      if (Math.abs(rot) > 1e-6) {
        attrs.transform = `rotate(${fmt(rot)} ${fmt(center.x)} ${fmt(center.y)})`;
      }
      return { tagName: 'ellipse', attrs };
    }

    if (data?.isEllipticalArcEntity || data?.entity?.type === 'elliptical_arc') {
      const center = data.centerPt;
      const rx = Number(data.rx ?? data.radiusX);
      const ry = Number(data.ry ?? data.radiusY);
      const rot = Number(data.rotationAngle ?? 0);
      if (!center || !Number.isFinite(rx) || !Number.isFinite(ry) || rx <= 0 || ry <= 0) return null;

      const startAngle = Number(data.startAngle ?? 0);
      const endAngle = Number(data.endAngle ?? 90);
      const anticlockwise = Boolean(data.anticlockwise);
      const sweep = ((anticlockwise ? (startAngle - endAngle) : (endAngle - startAngle)) % 360 + 360) % 360;
      if (sweep <= 1e-6 || sweep >= 360 - 1e-6) return null;

      const startPt = ent.firstSegment?.point;
      const endPt = ent.lastSegment?.point;
      if (!startPt || !endPt) return null;

      const largeArcFlag = sweep > 180 ? 1 : 0;
      const sweepFlag = anticlockwise ? 0 : 1;
      return {
        tagName: 'path',
        d: `M${fmt(startPt.x)},${fmt(startPt.y)}A${fmt(rx)},${fmt(ry)},${fmt(rot)},${largeArcFlag},${sweepFlag},${fmt(endPt.x)},${fmt(endPt.y)}`
      };
    }

    if (!data?.isArcEntity) return null;

    const center = data.centerPt;
    const radius = Number(data.radius);
    if (!center || !Number.isFinite(radius) || radius <= 0) return null;

    const startAngle = Number(data.startAngle ?? 0);
    const endAngle = Number(data.endAngle ?? 90);
    const anticlockwise = Boolean(data.anticlockwise);
    const sweep = ((anticlockwise ? (startAngle - endAngle) : (endAngle - startAngle)) % 360 + 360) % 360;
    if (sweep <= 1e-6 || sweep >= 360 - 1e-6) return null;

    const toRad = Math.PI / 180;
    const startPt = ent.firstSegment?.point || {
      x: center.x + radius * Math.cos(startAngle * toRad),
      y: center.y + radius * Math.sin(startAngle * toRad)
    };
    const endPt = ent.lastSegment?.point || {
      x: center.x + radius * Math.cos(endAngle * toRad),
      y: center.y + radius * Math.sin(endAngle * toRad)
    };

    const largeArcFlag = sweep > 180 ? 1 : 0;
    const sweepFlag = anticlockwise ? 0 : 1;
    const r = fmt(radius);

    return {
      tagName: 'path',
      d: `M${fmt(startPt.x)},${fmt(startPt.y)}A${r},${r},0,${largeArcFlag},${sweepFlag},${fmt(endPt.x)},${fmt(endPt.y)}`
    };
  }

  static _injectExactSvgPrimitives(svgString, replacements) {
    if (!svgString || replacements.size === 0 || typeof DOMParser === 'undefined') {
      return svgString;
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return svgString;

    replacements.forEach(({ spec, originalName }, markerId) => {
      const el = doc.getElementById(markerId);
      if (!el) return;

      if (spec.tagName === 'circle' || spec.tagName === 'ellipse') {
        const shapeEl = doc.createElementNS('http://www.w3.org/2000/svg', spec.tagName);
        const excludedAttrs = new Set(['d', 'id', 'cx', 'cy', 'r', 'rx', 'ry']);
        Array.from(el.attributes).forEach((attr) => {
          if (!excludedAttrs.has(attr.name)) {
            shapeEl.setAttribute(attr.name, attr.value);
          }
        });
        Object.entries(spec.attrs).forEach(([k, v]) => shapeEl.setAttribute(k, v));
        if (originalName) {
          shapeEl.setAttribute('id', originalName);
        }
        el.parentNode?.replaceChild(shapeEl, el);
      } else {
        el.setAttribute('d', spec.d);
        if (originalName) {
          el.setAttribute('id', originalName);
        } else {
          el.removeAttribute('id');
        }
      }
    });

    return new XMLSerializer().serializeToString(doc);
  }

  static _exportWithIsolation(paper, service, runtime, selectedSet = null) {
    const layerManager = service?.layerManager || runtime?.layerManager;
    const detachedItems = [];
    const savedEntityData = [];
    const savedLayerNames = [];
    const savedEntityNames = [];
    const primitiveReplacements = new Map();
    let markerCounter = 0;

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
        const ent = rawEnt?.paperItem || rawEnt;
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
        const exactSpec = SvgExportHelper._buildExactSvgPrimitive(ent, EXPORT_PRECISION);
        if (exactSpec) {
          const markerId = `__carpincho_prim_${markerCounter++}__`;
          savedEntityNames.push({ ent, prevName: ent.name });
          primitiveReplacements.set(markerId, { spec: exactSpec, originalName: ent.name || '' });
          ent.name = markerId;
        }

        if (ent.data && Object.keys(ent.data).length > 0) {
          savedEntityData.push({ ent, data: ent.data });
          ent.data = {};
        }
      });

      const rawSvg = paper.project.exportSVG({
        asString: true,
        bounds: 'content',
        matchShapes: true,
        precision: EXPORT_PRECISION
      });

      return SvgExportHelper._injectExactSvgPrimitives(rawSvg, primitiveReplacements);
    } finally {
      savedEntityNames.forEach(({ ent, prevName }) => {
        ent.name = prevName;
      });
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