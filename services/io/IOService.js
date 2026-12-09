/**
 * services/io/IOService.js - Exportación e Importación de archivos (Imágenes y SVG)
 */
import { ImageEntity } from '../../entities/ImageEntity.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { SvgExportHelper } from './SvgExportHelper.js';
import { AddEntityCommand, ImportSVGCommand } from '../commands/cadCommands.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

function detectCircularArcFromPath(p, pathItem) {
  if (!p || !(pathItem instanceof p.Path) || pathItem.closed) return null;
  if (!Array.isArray(pathItem.segments) || pathItem.segments.length < 2) return null;

  const totalLen = pathItem.length || 0;
  if (totalLen <= ArcEntity.MIN_RADIUS) return null;

  const pStart = pathItem.firstSegment.point;
  const pMid = pathItem.getPointAt(totalLen * 0.5);
  const pEnd = pathItem.lastSegment.point;
  if (!pStart || !pMid || !pEnd) return null;

  const solved = ArcEntity.circleFromThreePoints(pStart, pMid, pEnd, p.Point);
  if (!solved) return null;

  const sweep = ArcEntity.computeSweep(solved.startAngle, solved.endAngle, solved.anticlockwise);
  if (sweep < 0.01 || sweep > 359.99) return null;

  const expectedLen = solved.radius * (sweep * Math.PI / 180);
  const radialTol = Math.max(1e-3, solved.radius * 5e-4);
  if (Math.abs(totalLen - expectedLen) > Math.max(radialTol * 2, expectedLen * 2e-3)) {
    return null;
  }

  const samples = 12;
  let prevOffset = -1;
  for (let i = 0; i <= samples; i++) {
    const pt = i === 0 ? pStart : (i === samples ? pEnd : pathItem.getPointAt((totalLen * i) / samples));
    if (!pt) return null;
    if (Math.abs(pt.getDistance(solved.center) - solved.radius) > radialTol) return null;
    const ang = Math.atan2(pt.y - solved.center.y, pt.x - solved.center.x) * (180 / Math.PI);
    const offset = ArcEntity.computeSweep(solved.startAngle, ang, solved.anticlockwise);
    if (offset + 0.05 < prevOffset || offset > sweep + 0.05) return null;
    prevOffset = offset;
  }

  return solved;
}

function detectCircleFromPath(p, pathItem) {
  if (!p || !(pathItem instanceof p.Path) || !pathItem.closed) return null;
  if (!Array.isArray(pathItem.segments) || pathItem.segments.length < 4) return null;

  const totalLen = pathItem.length || 0;
  if (totalLen <= CircleEntity.MIN_RADIUS * 2 * Math.PI) return null;

  const bounds = pathItem.bounds;
  if (!bounds || Math.abs(bounds.width - bounds.height) > Math.max(1e-3, bounds.width * 1e-3)) {
    return null;
  }

  const center = bounds.center.clone();
  const radius = (bounds.width + bounds.height) * 0.25;
  if (!Number.isFinite(radius) || radius < CircleEntity.MIN_RADIUS) return null;

  const radialTol = Math.max(1e-3, radius * 5e-4);
  const samples = 16;
  for (let i = 0; i < samples; i++) {
    const pt = pathItem.getPointAt((totalLen * i) / samples);
    if (!pt || Math.abs(pt.getDistance(center) - radius) > radialTol) return null;
  }

  return { center, radius };
}

export class IOService {
  constructor(cadService, cadRuntime) {
    if (!cadService || !cadRuntime) {
      throw new Error('IOService requiere cadService y cadRuntime.');
    }

    this.service = cadService;
    this.runtime = cadRuntime;

    this._attachedCanvas = null;
    this._preventDefaultHandler = (e) => { e.preventDefault(); e.stopPropagation(); };
    this._dragOverHandler = this._handleDragOver.bind(this);
    this._dragLeaveHandler = this._handleDragLeave.bind(this);
    this._dropHandler = this._handleDrop.bind(this);
  }

  _getPaper() {
    const paperInst = this.runtime?.paper || this.service?.paper;
    if (!paperInst) {
      throw new Error('IOService requiere una instancia válida de Paper.js.');
    }
    return paperInst;
  }

  _formatCoords(pt) {
    if (!pt) return '0.00, 0.00';
    const x = pt.x.toFixed(2);
    const y = (pt.y === 0 ? 0 : -pt.y).toFixed(2);
    return `${x}, ${y}`;
  }

  _logImport(message, { commandTitle = null } = {}) {
    const cm = this.runtime?.consoleManager;
    if (!cm) return;

    if (commandTitle) {
      cm.beginCompactBlock?.();
      cm.logUser(commandTitle, 'Comando: ', { grouped: true });
      cm.logSystem(`[IMPORTAR] ${message}`, { grouped: true });
      cm.endCompactBlock?.();
    } else if (cm.hasActiveCompactBlock?.()) {
      cm.logSystem(`[IMPORTAR] ${message}`, { grouped: true });
      cm.endCompactBlock?.();
    } else {
      cm.logSystem(`[IMPORTAR] ${message}`, { grouped: false });
    }
  }

  _syncUndoRedoUI() {
    this.runtime?.cadUI?.updateUndoRedoUI?.();
  }

  // --- SELECTOR Y LECTURA UNIFICADA DE ARCHIVOS ---

  promptFileImport({ accept = '.svg,image/*', source = 'console', mode = null } = {}) {
    const normalizedAccept = String(accept || '').toLowerCase();
    const resolvedMode = mode
      || (!normalizedAccept.includes('svg')
        ? 'image'
        : (normalizedAccept === '.svg,image/svg+xml' ? 'svg' : 'auto'));

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    Object.assign(input.style, {
      position: 'fixed',
      top: '0',
      left: '0',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none'
    });

    const cleanupInput = (cancelled = false) => {
      if (input.parentNode) input.remove();
      if (cancelled && source === 'console') {
        const cm = this.runtime?.consoleManager;
        if (cm?.hasActiveCompactBlock?.()) {
          cm.logSystem('[IMPORTAR] Cancelado.', { grouped: true });
          cm.endCompactBlock?.();
        }
      }
    };

    input.addEventListener('change', (e) => {
      const file = e.target?.files?.[0];
      cleanupInput(false);
      if (!file) return;
      this.importFile(file, null, { source, mode: resolvedMode });
    }, { once: true });

    input.addEventListener('cancel', () => cleanupInput(true), { once: true });

    document.body.appendChild(input);
    input.click();
  }

  importFile(file, dropPosition = null, { source = 'ui', mode = 'auto' } = {}) {
    if (!file) return;

    const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
    const isRasterImage = !isSvg && file.type.startsWith('image/');

    if (!isSvg && !isRasterImage) {
      this._logImport(`Formato no soportado: "${file.name}". Use SVG, PNG, JPG o WEBP.`);
      return;
    }

    if (mode === 'svg' && !isSvg) {
      this._logImport(`Formato no válido para Importar SVG: "${file.name}".`);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      this._logImport(`Error al leer el archivo "${file.name}".`);
    };

    const importAsVectorSvg = isSvg && mode !== 'image';

    if (importAsVectorSvg) {
      reader.onload = (event) => {
        this.importSVGToCanvas(event.target.result, dropPosition, {
          fileName: file.name,
          source
        });
      };
      reader.readAsText(file);
    } else {
      reader.onload = (event) => {
        this.importImageToCanvas(event.target.result, dropPosition, {
          fileName: file.name,
          source
        });
      };
      reader.readAsDataURL(file);
    }
  }

  // --- IMPORTACIÓN DE IMÁGENES Y SVG ---

  importImageToCanvas(imageSrc, dropPosition = null, options = {}) {
    const { fileName = '', source = 'ui' } = options;
    const p = this._getPaper();
    const raster = new p.Raster(imageSrc);

    raster.on('error', () => {
      raster.remove();
      const label = fileName ? ` "${fileName}"` : '';
      this._logImport(`No se pudo cargar la imagen${label}.`, {
        commandTitle: source !== 'console' ? 'Importar imagen' : null
      });
    });

    raster.on('load', () => {
      const cadRuntime = this.runtime;
      const cadService = this.service;
      const layerManager = cadService.layerManager || cadRuntime.layerManager || null;

      if (!raster.data) raster.data = {};
      raster.data.isImageEntity = true;
      raster.position = dropPosition ? dropPosition.clone() : p.view.center.clone();

      const imageName = cadRuntime.generateNextEntityName ? cadRuntime.generateNextEntityName('Imagen') : 'Imagen';
      raster.name = imageName;
      raster.data.name = imageName;

      cadRuntime.propertyManager?.applyDefaultSettings(raster);
      layerManager?.assignEntityToLayer?.(raster);

      raster.data.baseOpacity = raster.opacity;
      const imageEntity = new ImageEntity(raster, {
        paper: p,
        layerManager,
        name: imageName
      });

      cadService.executeCommand(new AddEntityCommand(cadService, imageEntity));
      layerManager?.syncZOrder?.();
      cadService.selectEntity(imageEntity, false);
      cadRuntime.selectionRenderer?.updateEntitiesStroke?.();
      cadRuntime.selectionRenderer?.renderBezierHandles?.();
      this._syncUndoRedoUI();

      const width = Math.round(raster.size?.width || raster.bounds?.width || 0);
      const height = Math.round(raster.size?.height || raster.bounds?.height || 0);
      const coords = this._formatCoords(raster.position);
      const fileLabel = fileName ? ` (${fileName})` : '';

      this._logImport(
        `${imageName}${fileLabel} importada en (${coords}) — ${width} × ${height} px.`,
        { commandTitle: source !== 'console' ? 'Importar imagen' : null }
      );
    });
  }

  importSVGToCanvas(svgString, dropPosition = null, options = {}) {
    const { fileName = '', source = 'ui' } = options;
    const p = this._getPaper();
    const cadRuntime = this.runtime;
    const cadService = this.service;

    const layerManager = cadService.layerManager || cadRuntime.layerManager;
    const activeLayerId = String(layerManager?.activeLayerId || DEFAULT_LAYER_ID);

    const commandTitle = source !== 'console' ? 'Importar SVG' : null;
    const fileLabel = fileName ? `"${fileName}"` : 'SVG';

    p.project.importSVG(svgString, {
      expandShapes: true,
      insert: false,
      onError: () => {
        this._logImport(`Error al interpretar el archivo ${fileLabel}.`, { commandTitle });
      },
      onLoad: (item) => {
        if (!item) {
          this._logImport(`El archivo ${fileLabel} está vacío o no es válido.`, { commandTitle });
          return;
        }

        const targetPos = dropPosition ? dropPosition.clone() : p.view.center.clone();
        item.applyMatrix = true;
        item.position = targetPos;
        const targetLayer = layerManager?.layers?.get(activeLayerId);
        const activeCadLayer = layerManager?.getActiveLayer?.();
        const fallbackLayerColor = activeCadLayer?.color || '#00e5ff';

        const importedEntities = [];

        const processVectorEntity = (ent) => {
          if (!ent || ent.clipMask) return;
          ent.clipMask = false;
          ent.locked = false;
          ent.selected = false;
          ent.visible = true;
          ent.data = ent.data || {};

          let targetEnt = ent;
          let baseLabel = 'Curva';
          const detectedCircle = detectCircleFromPath(p, ent);
          if (detectedCircle) {
            const circleDomain = CircleEntity.create(
              detectedCircle.center,
              detectedCircle.radius,
              { paper: p, layerManager, layerId: activeLayerId }
            );
            if (circleDomain?.paperItem) {
              const circleItem = circleDomain.paperItem;
              circleItem.strokeColor = ent.strokeColor;
              circleItem.fillColor = ent.fillColor;
              circleItem.strokeWidth = ent.strokeWidth;
              circleItem.opacity = ent.opacity;
              if (Array.isArray(ent.dashArray) && ent.dashArray.length > 0) {
                circleItem.dashArray = [...ent.dashArray];
              }
              ent.remove();
              targetEnt = circleItem;
              baseLabel = 'Círculo';
            }
          } else {
            const detectedArc = detectCircularArcFromPath(p, ent);
            if (detectedArc) {
              const arcDomain = ArcEntity.create(
                detectedArc.center,
                detectedArc.radius,
                detectedArc.startAngle,
                detectedArc.endAngle,
                {
                  paper: p,
                  anticlockwise: detectedArc.anticlockwise,
                  layerManager,
                  layerId: activeLayerId
                }
              );
              if (arcDomain?.paperItem) {
                const arcItem = arcDomain.paperItem;
                arcItem.strokeColor = ent.strokeColor;
                arcItem.fillColor = ent.fillColor;
                arcItem.strokeWidth = ent.strokeWidth;
                arcItem.opacity = ent.opacity;
                if (Array.isArray(ent.dashArray) && ent.dashArray.length > 0) {
                  arcItem.dashArray = [...ent.dashArray];
                }
                ent.remove();
                targetEnt = arcItem;
                baseLabel = 'Arco';
              }
            }
          }

          const entityName = cadRuntime.generateNextEntityName ? cadRuntime.generateNextEntityName(baseLabel) : baseLabel;
          targetEnt.name = entityName;
          targetEnt.data.name = entityName;

          const hasExplicitStroke = Boolean(targetEnt.strokeColor) && (targetEnt.strokeColor.alpha ?? 1) > 0;
          const hasExplicitFill = Boolean(targetEnt.fillColor) && (targetEnt.fillColor.alpha ?? 1) > 0;

          if (hasExplicitStroke) {
            const strokeHex = targetEnt.strokeColor.toCSS ? targetEnt.strokeColor.toCSS(false) : String(targetEnt.strokeColor);
            targetEnt.data.colorByLayer = false;
            targetEnt.data.origStrokeColor = strokeHex;
          } else if (hasExplicitFill) {
            targetEnt.data.colorByLayer = false;
            targetEnt.strokeColor = null;
            delete targetEnt.data.origStrokeColor;
          } else {
            targetEnt.data.colorByLayer = true;
            targetEnt.strokeColor = fallbackLayerColor;
            delete targetEnt.data.origStrokeColor;
          }

          if (hasExplicitFill) {
            targetEnt.data.origFillColor = targetEnt.fillColor.toCSS ? targetEnt.fillColor.toCSS() : targetEnt.fillColor;
          } else {
            delete targetEnt.data.origFillColor;
          }

          if (hasExplicitStroke && typeof targetEnt.strokeWidth === 'number' && targetEnt.strokeWidth > 0) {
            targetEnt.data.widthByLayer = false;
            targetEnt.data.baseStrokeWidth = targetEnt.strokeWidth;
          } else {
            targetEnt.data.widthByLayer = false;
            targetEnt.data.baseStrokeWidth = 0;
          }

          if (typeof targetEnt.opacity === 'number' && targetEnt.opacity < 1) {
            targetEnt.data.opacityByLayer = false;
            targetEnt.data.origOpacity = targetEnt.opacity;
          } else {
            targetEnt.data.opacityByLayer = true;
            delete targetEnt.data.origOpacity;
          }

          targetEnt.data.isSvgEntity = true;
          targetEnt.data.layerId = activeLayerId;

          if (layerManager?.assignEntityToLayer) {
            layerManager.assignEntityToLayer(targetEnt, activeLayerId);
          } else {
            cadRuntime.drawLayer?.addChild?.(targetEnt);
          }

          if (!cadService.registerEntity?.(targetEnt)) {
            targetEnt.remove();
            return;
          }
          const domainEntity = cadService._resolveDomainEntity?.(targetEnt) || targetEnt;
          importedEntities.push(domainEntity);
        };

        const collectVectorItems = (parent, outList) => {
          if (!parent || parent.clipMask) return;
          if (p.Shape && parent instanceof p.Shape) {
            const converted = parent.toPath(true);
            if (converted) collectVectorItems(converted, outList);
            return;
          }
          if (parent instanceof p.CompoundPath) {
            parent.applyMatrix = true;
            outList.push(parent);
          } else if (parent.children?.length > 0) {
            [...parent.children].forEach((child) => collectVectorItems(child, outList));
          } else if (parent instanceof p.Path) {
            parent.applyMatrix = true;
            outList.push(parent);
          }
        };

        const orderedItems = [];
        collectVectorItems(item, orderedItems);
        orderedItems.forEach((vecItem) => processVectorEntity(vecItem));
        item.remove();

        if (importedEntities.length === 0) {
          this._logImport(`No se encontraron trazados vectoriales válidos en ${fileLabel}.`, { commandTitle });
          return;
        }

        layerManager?.syncZOrder?.();
        if (targetLayer?.paperGroup) {
          importedEntities.forEach((domainEnt) => {
            const paperEnt = domainEnt?.paperItem || domainEnt;
            if (paperEnt && paperEnt.parent === targetLayer.paperGroup) {
              paperEnt.bringToFront();
            }
          });
        }
        cadService.executeCommand?.(new ImportSVGCommand(cadService, cadRuntime, importedEntities, []));

        if (cadService.selectionManager?.selectEntities) {
          cadService.selectionManager.selectEntities(importedEntities, false);
        } else {
          cadService.deselectAllEntities?.();
          importedEntities.forEach((ent, idx) => cadService.selectEntity?.(ent, idx > 0));
        }

        cadRuntime.selectionRenderer?.updateEntitiesStroke?.();
        cadRuntime.selectionRenderer?.renderBezierHandles?.();
        p.view?.update();
        this._syncUndoRedoUI();

        const layerName = activeCadLayer?.name || `Capa ${DEFAULT_LAYER_ID}`;
        const countLabel = importedEntities.length === 1 ? '1 trazado' : `${importedEntities.length} trazados`;
        this._logImport(
          `${fileLabel} importado en "${layerName}" (${this._formatCoords(targetPos)}): ${countLabel}.`,
          { commandTitle }
        );
      }
    });
  }

  setupDragAndDrop(canvasElement) {
    const canvas = canvasElement || this.runtime?.canvasElement;
    if (!canvas) return;

    if (this._attachedCanvas) {
      this.cleanup();
    }

    this._attachedCanvas = canvas;

    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
      canvas.addEventListener(eventName, this._preventDefaultHandler, false);
    });

    ['dragenter', 'dragover'].forEach(eventName => {
      canvas.addEventListener(eventName, this._dragOverHandler, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      canvas.addEventListener(eventName, this._dragLeaveHandler, false);
    });

    canvas.addEventListener('drop', this._dropHandler, false);
  }

  // --- EXPORTACIÓN DE ARCHIVOS ---

  async exportSVG(defaultFileName = 'dibujo_carpincho.svg') {
    const p = this._getPaper();
    if (!p.project) return;

    const svgString = SvgExportHelper.buildSVGString({
      paper: p,
      service: this.service,
      runtime: this.runtime
    });

    p.view?.update();
    const result = await SvgExportHelper.saveSVGBlob(svgString, defaultFileName);
    if (!result.saved) return;

    const hasSelection = (this.service?.selectionManager?.selectedEntities?.length || 0) > 0;
    const scopeLabel = hasSelection ? ' (selección)' : '';
    const actionLabel = result.method === 'picker' ? 'guardado correctamente' : 'descargado';

    this.runtime?.consoleManager?.logSystem(
      `[EXPORTAR] Archivo "${result.fileName}"${scopeLabel} ${actionLabel}.`,
      { grouped: false }
    );
  }

  _handleDragOver() {
    if (this._attachedCanvas) this._attachedCanvas.classList.add('drag-over');
  }

  _handleDragLeave() {
    if (this._attachedCanvas) this._attachedCanvas.classList.remove('drag-over');
  }

  _handleDrop(e) {
    if (this._attachedCanvas) this._attachedCanvas.classList.remove('drag-over');

    const file = e.dataTransfer?.files?.[0];
    if (file) {
      const viewPoint = this._getPaper().view.getEventPoint(e);
      this.importFile(file, viewPoint, { source: 'drop' });
    }
  }

  // --- LIMPIEZA Y DESTRUCCIÓN DE LISTENERS ---
  cleanup() {
    if (!this._attachedCanvas) return;

    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
      this._attachedCanvas.removeEventListener(eventName, this._preventDefaultHandler, false);
    });

    ['dragenter', 'dragover'].forEach(eventName => {
      this._attachedCanvas.removeEventListener(eventName, this._dragOverHandler, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      this._attachedCanvas.removeEventListener(eventName, this._dragLeaveHandler, false);
    });

    this._attachedCanvas.removeEventListener('drop', this._dropHandler, false);
    this._attachedCanvas = null;
  }
}