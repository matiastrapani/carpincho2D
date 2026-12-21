/**
 * services/io/IOService.js - Exportación e Importación de archivos (C2D, Imágenes y SVG)
 */
import { ImageEntity } from '../../entities/ImageEntity.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { EllipseEntity } from '../../entities/EllipseEntity.js';
import { EllipticalArcEntity } from '../../entities/EllipticalArcEntity.js';
import { RectangleEntity } from '../../entities/RectangleEntity.js';
import { LineEntity } from '../../entities/LineEntity.js';
import { PolylineEntity } from '../../entities/PolylineEntity.js';
import { BezierEntity } from '../../entities/BezierEntity.js';
import { CompoundPathEntity } from '../../entities/CompoundPathEntity.js';
import { PointEntity } from '../../entities/PointEntity.js';
import { SvgExportHelper } from './SvgExportHelper.js';
import { SvgImportHelper } from './SvgImportHelper.js';
import { saveBlobWithDialog } from './FileSaveHelper.js';
import { AddEntityCommand, ImportSVGCommand } from '../commands/cadCommands.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { ConfirmModal } from '../../ui/components/ConfirmModal.js';
import { DOCUMENT_EXTENSION, generateStableId } from '../persistence/DocumentSchema.js';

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

    const lowerName = String(file.name || '').toLowerCase();
    const isC2d = lowerName.endsWith(DOCUMENT_EXTENSION);
    const isSvg = file.type === 'image/svg+xml' || lowerName.endsWith('.svg');
    const isRasterImage = !isSvg && file.type.startsWith('image/');

    if (isC2d && mode === 'auto') {
      const persistence = this.runtime?.persistenceService;
      if (!persistence) {
        this._logImport(`Servicio de persistencia no disponible para abrir "${file.name}".`);
        return;
      }

      const openPackage = async () => {
        try {
          await persistence.openFromFile(file);
        } catch (err) {
          console.error(`[Persistence] Error al abrir ${DOCUMENT_EXTENSION} por drag & drop:`, err);
          this._logImport(`No se pudo abrir "${file.name}": ${err.message}`);
        }
      };

      const hasWork = Boolean(this.service?.entities?.length > 0 || this.service?.history?.canUndo?.());
      if (hasWork) {
        ConfirmModal.open({
          title: 'Abrir dibujo',
          message: `¿Abrir un archivo ${DOCUMENT_EXTENSION}? Se reemplazarán los cambios actuales.`,
          confirmLabel: 'Abrir',
          cancelLabel: 'Cancelar',
          onConfirm: openPackage
        });
        return;
      }

      openPackage();
      return;
    }

    if (!isSvg && !isRasterImage) {
      this._logImport(`Formato no soportado: "${file.name}". Use C2D, SVG, PNG, JPG o WEBP.`);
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
          source,
          assetBlob: file
        });
      };
      reader.readAsDataURL(file);
    }
  }

  // --- IMPORTACIÓN DE IMÁGENES Y SVG ---

  importImageToCanvas(imageSrc, dropPosition = null, options = {}) {
    const { fileName = '', source = 'ui', assetBlob = null } = options;
    const p = this._getPaper();
    const raster = new p.Raster(imageSrc);

    raster.on('error', () => {
      raster.remove();
      const label = fileName ? ` "${fileName}"` : '';
      this._logImport(`No se pudo cargar la imagen${label}.`, {
        commandTitle: source !== 'console' ? 'Importar imagen' : null
      });
    });

    raster.on('load', async () => {
      const cadRuntime = this.runtime;
      const cadService = this.service;
      const layerManager = cadService.layerManager || cadRuntime.layerManager || null;

      if (!raster.data) raster.data = {};
      raster.data.isImageEntity = true;
      raster.position = dropPosition ? dropPosition.clone() : p.view.center.clone();

      const persistence = cadRuntime?.persistenceService;
      if (persistence?.sessionStorage?.isSupported?.()) {
        try {
          const blobToStore = assetBlob instanceof Blob
            ? assetBlob
            : await fetch(imageSrc).then((res) => res.blob());
          if (blobToStore instanceof Blob) {
            const safeName = String(fileName || 'imagen').replace(/[^a-zA-Z0-9._-]/g, '_');
            const assetId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeName}`;
            await persistence.sessionStorage.putAsset(assetId, blobToStore, {
              mimeType: blobToStore.type || 'application/octet-stream'
            });
            raster.data.assetId = assetId;
          }
        } catch (err) {
          console.warn('[Persistence] No se pudo guardar el blob de la imagen en IndexedDB:', err);
        }
      }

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
    const {
      fileName = '',
      source = 'ui',
      detectAnalyticalPrimitivesFromBezier = false
    } = options;
    const p = this._getPaper();
    const cadRuntime = this.runtime;
    const cadService = this.service;

    const layerManager = cadService.layerManager || cadRuntime.layerManager;
    const activeLayerId = String(layerManager?.activeLayerId || DEFAULT_LAYER_ID);

    const commandTitle = source !== 'console' ? 'Importar SVG' : null;
    const fileLabel = fileName ? `"${fileName}"` : 'SVG';

    const {
      sanitizedSvg,
      primitiveSpecsById,
      groupMetaById = new Map()
    } = SvgImportHelper.extractExactSvgPrimitivesMap(svgString);

    p.project.importSVG(sanitizedSvg, {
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
        const importedGroupMap = new Map();

        const processVectorEntity = (ent) => {
          if (!ent || ent.clipMask) return;
          ent.clipMask = false;
          ent.locked = false;
          ent.selected = false;
          ent.visible = true;
          ent.data = ent.data || {};

          let targetEnt = ent;
          let baseLabel = 'Curva';
          const nativeShape = ent.data?._nativeSvgShape || null;
          const exactSpec = ent.name && primitiveSpecsById.has(ent.name) ? primitiveSpecsById.get(ent.name) : null;
          const groupMeta = ent.name && groupMetaById.has(ent.name) ? groupMetaById.get(ent.name) : null;

          const copyImportedStyles = (targetItem) => {
            targetItem.strokeColor = ent.strokeColor;
            targetItem.fillColor = ent.fillColor;
            targetItem.strokeWidth = ent.strokeWidth;
            targetItem.opacity = ent.opacity;
            if (Array.isArray(ent.dashArray) && ent.dashArray.length > 0) {
              targetItem.dashArray = [...ent.dashArray];
            }
          };

          // 1. Primitivas analíticas explícitas del SVG
          if (exactSpec?.kind === 'point') {
            const center = ent.bounds ? ent.bounds.center.clone() : new p.Point(exactSpec.cx, exactSpec.cy);
            const pointDomain = PointEntity.create(center, {
              paper: p,
              layerManager,
              layerId: activeLayerId
            });
            if (pointDomain?.paperItem) {
              copyImportedStyles(pointDomain.paperItem);
              ent.remove();
              targetEnt = pointDomain.paperItem;
              baseLabel = 'Punto';
            }
          } else if (exactSpec?.kind === 'circle' || nativeShape?.kind === 'circle') {
            const center = ent.bounds ? ent.bounds.center.clone() : nativeShape.center;
            const radius = ent.bounds
              ? (ent.bounds.width + ent.bounds.height) * 0.25
              : nativeShape.radius;
            const circleDomain = CircleEntity.create(center, radius, {
              paper: p,
              layerManager,
              layerId: activeLayerId
            });
            if (circleDomain?.paperItem) {
              copyImportedStyles(circleDomain.paperItem);
              ent.remove();
              targetEnt = circleDomain.paperItem;
              baseLabel = 'Círculo';
            }
          } else if (exactSpec?.kind === 'ellipse' || nativeShape?.kind === 'ellipse') {
            const center = ent.bounds ? ent.bounds.center.clone() : nativeShape.center;
            const rotationAngle = exactSpec ? exactSpec.rotationAngle : nativeShape.rotationAngle;
            let rx = exactSpec ? exactSpec.rx : nativeShape.rx;
            let ry = exactSpec ? exactSpec.ry : nativeShape.ry;
            if (exactSpec && ent.bounds) {
              const rad = (rotationAngle * Math.PI) / 180;
              const cos = Math.abs(Math.cos(rad));
              const sin = Math.abs(Math.sin(rad));
              const rawW = 2 * (exactSpec.rx * cos + exactSpec.ry * sin);
              const scale = rawW > 1e-6 ? ent.bounds.width / rawW : 1;
              rx = exactSpec.rx * scale;
              ry = exactSpec.ry * scale;
            }
            const ellipseDomain = EllipseEntity.create(
              center,
              rx,
              ry,
              rotationAngle,
              { paper: p, layerManager, layerId: activeLayerId }
            );
            if (ellipseDomain?.paperItem) {
              copyImportedStyles(ellipseDomain.paperItem);
              ent.remove();
              targetEnt = ellipseDomain.paperItem;
              baseLabel = 'Elipse';
            }
          } else if (exactSpec?.kind === 'rect') {
            const b = ent.bounds;
            const rectPts = b && b.width > 1e-6 && b.height > 1e-6
              ? [
                  new p.Point(b.left, b.bottom),
                  new p.Point(b.left, b.top),
                  new p.Point(b.right, b.top),
                  new p.Point(b.right, b.bottom)
                ]
              : (Array.isArray(ent.segments) && ent.segments.length >= 4
                ? ent.segments.slice(0, 4).map((s) => s.point.clone())
                : null);
            const rVal = exactSpec.cornerRadius || 0;
            const rectDomain = rectPts
              ? RectangleEntity.create(null, null, {
                  points: rectPts,
                  cornerRadii: rVal > 0 ? [rVal, rVal, rVal, rVal] : [0, 0, 0, 0],
                  paper: p,
                  layerManager,
                  layerId: activeLayerId
                })
              : null;
            if (rectDomain?.paperItem) {
              copyImportedStyles(rectDomain.paperItem);
              ent.remove();
              targetEnt = rectDomain.paperItem;
              baseLabel = 'Rectángulo';
            }
          } else if (exactSpec?.kind === 'arc') {
            const startRad = (exactSpec.startAngle * Math.PI) / 180;
            const endRad = (exactSpec.endAngle * Math.PI) / 180;
            const rotRad = (exactSpec.rotationAngle * Math.PI) / 180;
            const cosRot = Math.cos(rotRad);
            const sinRot = Math.sin(rotRad);

            const xmlStartX = exactSpec.cx + (exactSpec.rx * Math.cos(startRad) * cosRot - exactSpec.ry * Math.sin(startRad) * sinRot);
            const xmlStartY = exactSpec.cy + (exactSpec.rx * Math.cos(startRad) * sinRot + exactSpec.ry * Math.sin(startRad) * cosRot);
            const xmlEndX = exactSpec.cx + (exactSpec.rx * Math.cos(endRad) * cosRot - exactSpec.ry * Math.sin(endRad) * sinRot);
            const xmlEndY = exactSpec.cy + (exactSpec.rx * Math.cos(endRad) * sinRot + exactSpec.ry * Math.sin(endRad) * cosRot);

            const pStartCanvas = ent.firstSegment?.point;
            const pEndCanvas = ent.lastSegment?.point;
            const xmlChord = Math.hypot(xmlEndX - xmlStartX, xmlEndY - xmlStartY);
            const canvasChord = (pStartCanvas && pEndCanvas) ? pStartCanvas.getDistance(pEndCanvas) : xmlChord;
            const scale = xmlChord > 1e-6 ? canvasChord / xmlChord : 1;

            const scaledRx = exactSpec.rx * scale;
            const scaledRy = exactSpec.ry * scale;
            const arcCenter = pStartCanvas
              ? new p.Point(
                  pStartCanvas.x - (xmlStartX - exactSpec.cx) * scale,
                  pStartCanvas.y - (xmlStartY - exactSpec.cy) * scale
                )
              : new p.Point(exactSpec.cx, exactSpec.cy);
            const domainObj = exactSpec.isCircular
              ? ArcEntity.create(arcCenter, scaledRx, exactSpec.startAngle, exactSpec.endAngle, {
                  paper: p,
                  anticlockwise: exactSpec.anticlockwise,
                  layerManager,
                  layerId: activeLayerId
                })
              : EllipticalArcEntity.create(
                  arcCenter,
                  scaledRx,
                  scaledRy,
                  exactSpec.rotationAngle,
                  exactSpec.startAngle,
                  exactSpec.endAngle,
                  {
                    paper: p,
                    anticlockwise: exactSpec.anticlockwise,
                    layerManager,
                    layerId: activeLayerId
                  }
                );
            if (domainObj?.paperItem) {
              copyImportedStyles(domainObj.paperItem);
              ent.remove();
              targetEnt = domainObj.paperItem;
              baseLabel = exactSpec.isCircular ? 'Arco' : 'Arco elíptico';
            }
          } else {
            const rectPts = SvgImportHelper.detectClosedOrthogonalRectangle(p, ent);
            if (rectPts) {
              const rectDomain = RectangleEntity.create(null, null, {
                points: rectPts,
                paper: p,
                layerManager,
                layerId: activeLayerId
              });
              if (rectDomain?.paperItem) {
                copyImportedStyles(rectDomain.paperItem);
                ent.remove();
                targetEnt = rectDomain.paperItem;
                baseLabel = 'Rectángulo';
              }
            }
          }

          // 2. Detección heurística opcional desde curvas Bézier
          if (targetEnt === ent && detectAnalyticalPrimitivesFromBezier) {
            const detectedCircle = SvgImportHelper.detectCircleFromPath(p, ent);
            if (detectedCircle) {
              const circleDomain = CircleEntity.create(detectedCircle.center, detectedCircle.radius, {
                paper: p,
                layerManager,
                layerId: activeLayerId
              });
              if (circleDomain?.paperItem) {
                copyImportedStyles(circleDomain.paperItem);
                ent.remove();
                targetEnt = circleDomain.paperItem;
                baseLabel = 'Círculo';
              }
            } else {
              const detectedArc = SvgImportHelper.detectCircularArcFromPath(p, ent);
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
                  copyImportedStyles(arcDomain.paperItem);
                  ent.remove();
                  targetEnt = arcDomain.paperItem;
                  baseLabel = 'Arco';
                }
              } else {
                const detectedEllipse = SvgImportHelper.detectEllipseOrEllipticalArcFromPath(p, ent);
                if (detectedEllipse) {
                  const domainObj = detectedEllipse.isClosed
                    ? EllipseEntity.create(
                        detectedEllipse.center,
                        detectedEllipse.rx,
                        detectedEllipse.ry,
                        detectedEllipse.rotationAngle,
                        { paper: p, layerManager, layerId: activeLayerId }
                      )
                    : EllipticalArcEntity.create(
                        detectedEllipse.center,
                        detectedEllipse.rx,
                        detectedEllipse.ry,
                        detectedEllipse.rotationAngle,
                        detectedEllipse.startAngle,
                        detectedEllipse.endAngle,
                        {
                          paper: p,
                          anticlockwise: detectedEllipse.anticlockwise,
                          layerManager,
                          layerId: activeLayerId
                        }
                      );
                  if (domainObj?.paperItem) {
                    copyImportedStyles(domainObj.paperItem);
                    ent.remove();
                    targetEnt = domainObj.paperItem;
                    baseLabel = detectedEllipse.isClosed ? 'Elipse' : 'Arco elíptico';
                  }
                }
              }
            }
          }

          // 3. Envolver Paths genéricos (ej. desde Figma) en entidades de dominio persistibles (.c2d)
          if (targetEnt === ent && ent instanceof p.Path && Array.isArray(ent.segments) && ent.segments.length >= 2) {
            const hasHandles = SvgImportHelper.hasBezierHandles(ent);
            let domainObj = null;

            if (!hasHandles && !ent.closed && ent.segments.length === 2) {
              domainObj = LineEntity.create(ent.segments[0].point, ent.segments[1].point, {
                paper: p,
                layerManager,
                layerId: activeLayerId
              });
              baseLabel = 'Línea';
            } else if (!hasHandles) {
              domainObj = PolylineEntity.create(
                ent.segments.map((s) => s.point),
                { paper: p, closed: ent.closed, layerManager, layerId: activeLayerId }
              );
              baseLabel = 'Polilínea';
            } else {
              domainObj = BezierEntity.create(
                ent.segments.map((s) => ({
                  point: s.point,
                  handleIn: s.handleIn,
                  handleOut: s.handleOut
                })),
                { paper: p, closed: ent.closed, layerManager, layerId: activeLayerId }
              );
              baseLabel = 'Curva';
            }

            if (domainObj?.paperItem) {
              copyImportedStyles(domainObj.paperItem);
              ent.remove();
              targetEnt = domainObj.paperItem;
            }
          }

          if (targetEnt === ent && ent instanceof p.CompoundPath) {
            const compoundDomain = new CompoundPathEntity(ent, {
              paper: p,
              layerManager,
              layerId: activeLayerId
            });
            targetEnt = compoundDomain.paperItem;
            baseLabel = 'Trazado compuesto';
          }

          if (targetEnt.data) delete targetEnt.data._nativeSvgShape;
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
          if (groupMeta?.groupId) {
            let mappedGroup = importedGroupMap.get(groupMeta.groupId);
            if (!mappedGroup) {
              mappedGroup = {
                groupId: generateStableId('grp'),
                groupName: groupMeta.groupName || 'Grupo'
              };
              importedGroupMap.set(groupMeta.groupId, mappedGroup);
            }
            targetEnt.data.groupId = mappedGroup.groupId;
            targetEnt.data.groupName = mappedGroup.groupName;
            if (domainEntity?.data && typeof domainEntity.data === 'object') {
              domainEntity.data.groupId = mappedGroup.groupId;
              domainEntity.data.groupName = mappedGroup.groupName;
            }
          }
          importedEntities.push(domainEntity);
        };

        const collectVectorItems = (parent, outList) => {
          if (!parent || parent.clipMask) return;
          if (p.Shape && parent instanceof p.Shape) {
            if (parent.type === 'circle' && parent.radius > 0) {
              const converted = parent.toPath(true);
              if (converted) {
                converted.data = converted.data || {};
                converted.data._nativeSvgShape = {
                  kind: 'circle',
                  center: parent.position.clone(),
                  radius: parent.radius
                };
                collectVectorItems(converted, outList);
              }
              return;
            }
            if (parent.type === 'ellipse' && parent.size) {
              const converted = parent.toPath(true);
              if (converted) {
                converted.data = converted.data || {};
                converted.data._nativeSvgShape = {
                  kind: 'ellipse',
                  center: parent.position.clone(),
                  rx: parent.size.width * 0.5,
                  ry: parent.size.height * 0.5,
                  rotationAngle: parent.rotation || 0
                };
                collectVectorItems(converted, outList);
              }
              return;
            }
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

  async exportSVG(defaultFileName = null) {
    const p = this._getPaper();
    if (!p.project) return;

    const resolvedName = defaultFileName || this.runtime?.persistenceService?.documentName || 'Sin título';

    const svgString = SvgExportHelper.buildSVGString({
      paper: p,
      service: this.service,
      runtime: this.runtime
    });

    p.view?.update();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const result = await saveBlobWithDialog(svgBlob, {
      suggestedName: resolvedName,
      extension: '.svg',
      mimeType: 'image/svg+xml',
      description: 'Gráfico vectorial SVG (.svg)',
      modalTitle: 'Exportar SVG',
      confirmLabel: 'Exportar'
    });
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