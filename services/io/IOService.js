/**
 * services/io/IOService.js - Exportación e Importación de archivos (Imágenes y SVG)
 */
import { ImageGripHelper } from '../../entities/ImageGripHelper.js';
import { SvgExportHelper } from './SvgExportHelper.js';
import { AddEntityCommand, ImportSVGCommand } from '../commands/cadCommands.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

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
      raster.data.controller = new ImageGripHelper(raster, layerManager);
      const imageEntity = cadService.entityFactory?.wrapPaperItem?.(raster) || raster;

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

          const entityName = cadRuntime.generateNextEntityName ? cadRuntime.generateNextEntityName('Curva') : 'Curva';
          ent.name = entityName;
          ent.data.name = entityName;

          const hasExplicitStroke = Boolean(ent.strokeColor) && (ent.strokeColor.alpha ?? 1) > 0;
          const hasExplicitFill = Boolean(ent.fillColor) && (ent.fillColor.alpha ?? 1) > 0;

          if (hasExplicitStroke) {
            const strokeHex = ent.strokeColor.toCSS ? ent.strokeColor.toCSS(false) : String(ent.strokeColor);
            ent.data.colorByLayer = false;
            ent.data.origStrokeColor = strokeHex;
          } else if (hasExplicitFill) {
            ent.data.colorByLayer = false;
            ent.strokeColor = null;
            delete ent.data.origStrokeColor;
          } else {
            ent.data.colorByLayer = true;
            ent.strokeColor = fallbackLayerColor;
            delete ent.data.origStrokeColor;
          }

          if (hasExplicitFill) {
            ent.data.origFillColor = ent.fillColor.toCSS ? ent.fillColor.toCSS() : ent.fillColor;
          } else {
            delete ent.data.origFillColor;
          }

          if (hasExplicitStroke && typeof ent.strokeWidth === 'number' && ent.strokeWidth > 0) {
            ent.data.widthByLayer = false;
            ent.data.baseStrokeWidth = ent.strokeWidth;
          } else {
            ent.data.widthByLayer = false;
            ent.data.baseStrokeWidth = 0;
          }

          if (typeof ent.opacity === 'number' && ent.opacity < 1) {
            ent.data.opacityByLayer = false;
            ent.data.origOpacity = ent.opacity;
          } else {
            ent.data.opacityByLayer = true;
            delete ent.data.origOpacity;
          }

          ent.data.isSvgEntity = true;
          ent.data.layerId = activeLayerId;

          if (layerManager?.assignEntityToLayer) {
            layerManager.assignEntityToLayer(ent, activeLayerId);
          } else {
            cadRuntime.drawLayer?.addChild?.(ent);
          }

          if (!cadService.registerEntity?.(ent)) {
            ent.remove();
            return;
          }
          const domainEntity = BaseEntity.from(ent) || ent;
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
            const paperEnt = BaseEntity.unwrap(domainEnt);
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