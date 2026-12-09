/**
 * CADRuntime.js - Orquestador central de la aplicación CAD.
 */
import { LayerManager } from './LayerManager.js';
import { PropertyManager } from './PropertyManager.js';
import { SelectTool } from '../tools/select/SelectTool.js';
import { LineTool } from '../tools/create/LineTool.js';
import { TangentLineTool } from '../tools/create/TangentLineTool.js';
import { PerpendicularBisectorTool } from '../tools/create/PerpendicularBisectorTool.js';
import { BisectorTool } from '../tools/create/BisectorTool.js';
import { PerpendicularLineTool } from '../tools/create/PerpendicularLineTool.js';
import { BitangentLineTool } from '../tools/create/BitangentLineTool.js';
import { PolylineTool } from '../tools/create/PolylineTool.js';
import { RectangleTool } from '../tools/create/RectangleTool.js';
import { CircleTool } from '../tools/create/CircleTool.js';
import { Circle3TanTool } from '../tools/create/Circle3TanTool.js';
import { CircleTtrTool } from '../tools/create/CircleTtrTool.js';
import { ArcTool } from '../tools/create/ArcTool.js';
import { SplineTool } from '../tools/curve/SplineTool.js';
import { BezierTool } from '../tools/curve/BezierTool.js';
import { PointTool } from '../tools/point/PointTool.js';

import { DistanceTool } from '../tools/measure/DistanceTool.js';
import { AngleTool } from '../tools/measure/AngleTool.js';
import { PointCoordsTool } from '../tools/measure/PointCoordsTool.js';

import { TrimTool } from '../tools/modify/TrimTool.js';
import { ExtendTool } from '../tools/modify/ExtendTool.js';
import { ToolManager } from '../tools/ToolManager.js';
import { MoveTool } from '../tools/transform/MoveTool.js';
import { CopyTool } from '../tools/transform/CopyTool.js';
import { RotateTool } from '../tools/transform/RotateTool.js';
import { VisibilityLockTool } from '../tools/utility/VisibilityLockTool.js';
import { CopyEntitiesCommand } from './commands/BatchTransformCommands.js';
import { DeleteCommand } from './commands/cadCommands.js';
import { ImageGripHelper } from '../entities/ImageGripHelper.js';

import { HUDManager } from '../ui/HUDManager.js';
import { CanvasViewportManager } from './CanvasViewportManager.js';
import { SelectionRenderer } from './renderers/SelectionRenderer.js';
import { InputDispatcher } from './input/InputDispatcher.js';
import { IOService } from './io/IOService.js';
import { CAD_THEME } from '../config/cadTheme.js';
import { CANVAS_LAYERS } from '../config/cadConstants.js';

export class CADRuntime {
  constructor(canvasId, service, paperInstance = null) {
    // 1. Referencias al DOM, Paper.js y Servicio Core
    this.canvasElement = typeof canvasId === 'string'
      ? (typeof document !== 'undefined' ? document.getElementById(canvasId) : null)
      : (canvasId || null);
    this.paper = paperInstance || service?.paper || null;
    if (!this.paper) {
      throw new Error('CADRuntime requiere una instancia válida de Paper.js.');
    }
    this.service = service;
    this.service.runtime = this;

    // 2. Módulo de Capas y Propiedades (BYLAYER)
    this.layerManager = new LayerManager(this.service, this);
    this.service.layerManager = this.layerManager;

    this.propertyManager = new PropertyManager(this.service, this);
    this.service.propertyManager = this.propertyManager;

    this.selectionRenderer = new SelectionRenderer(this.service, this, this.paper);
    this._bindManagerRenderSubscribers();
    this.inputDispatcher = new InputDispatcher(this.service);
    this.ioService = new IOService(this.service, this);

    // 3. Estado de Herramientas y Modos de Edición
    this.currentToolMode = 'line';
    this.lastActiveToolMode = 'line';
    this.isChangingTool = false;

    // 4. Estado de Vista y Navegación (Zoom, Pan, Grilla)
    this.viewportManager = new CanvasViewportManager(this);
    this.isPanning = false;
    this.panStartPoint = null;
    this.lastMousePoint = null;
    this.isPointerDown = false;
    this.isShiftPressed = false;

    // 5. Estado de Dibujo Activo y Previsualización Temporal
    this.activePath = null;
    this.bezierHandlePreviewGroup = null;
    this.isDraggingBezierHandle = false;
    this.extendData = null;

    // 6. Estado de Selección, Cuadro Elástico y Grips
    this.selectedHandle = null;
    this.selectionBoxRect = null;
    this.selectionStartPoint = null;
    this.clipboardItems = [];

    // 7. Sub-Módulos Delegados (UI y Gestor de Herramientas)
    this.hud = new HUDManager(this);
    this.consoleManager = null;
    this.uiManager = null;
    this.toolManager = new ToolManager(this.service, this);

    // 8. Registro Organizado de Herramientas
    this._registerTools();
  }

  _bindManagerRenderSubscribers() {
    const syncViewportRender = ({ skipStrokeUpdate = false, updateHandles = false } = {}) => {
      if (!skipStrokeUpdate) {
        this.selectionRenderer?.updateEntitiesStroke?.();
      }
      if (updateHandles) {
        this.selectionRenderer?.renderBezierHandles?.();
      }
      this.paper?.view?.update?.();
    };

    this.layerManager.subscribe((event = {}) => {
      syncViewportRender({
        skipStrokeUpdate: Boolean(event.skipStrokeUpdate),
        updateHandles: Boolean(event.updateHandles)
      });
    });

    this.propertyManager.subscribe((event = {}) => {
      if (event.render) {
        syncViewportRender();
      }
    });
  }

  // Getters/Setters de retrocompatibilidad para el Viewport
  get isGridVisible() { return this.viewportManager.isGridVisible; }
  set isGridVisible(val) { this.viewportManager.isGridVisible = val; }

  get gridGroup() { return this.viewportManager.gridGroup; }
  set gridGroup(val) { this.viewportManager.gridGroup = val; }

  get zoomAnimationRequestId() { return this.viewportManager.zoomAnimationRequestId; }
  set zoomAnimationRequestId(val) { this.viewportManager.zoomAnimationRequestId = val; }

  get controlHandlesGroup() {
    return this.selectionRenderer?.controlHandlesGroup;
  }

  set controlHandlesGroup(val) {
    if (this.selectionRenderer) {
      this.selectionRenderer.controlHandlesGroup = val;
    }
  }

  get drawLayer() {
    return this.viewportManager?.drawLayer || this.paper.project?.layers[CANVAS_LAYERS.DRAW];
  }

  get nodesLayer() {
    return this.viewportManager?.nodesLayer || this.paper.project?.layers[CANVAS_LAYERS.NODES];
  }

  get pointsLayer() {
    return this.viewportManager?.pointsLayer || this.paper.project?.layers[CANVAS_LAYERS.POINTS];
  }

  get hudLayer() {
    return this.viewportManager?.hudLayer || this.paper.project?.layers[CANVAS_LAYERS.HUD];
  }
  /**
   * Registro centralizado de herramientas clasificadas por categoría
   */
  _registerTools() {
    // Selección
    this.toolManager.registerTool('select', new SelectTool(this.service, this));

    // Geometría Básica y Líneas
    this.toolManager.registerTool('line', new LineTool(this.service, this));
    this.toolManager.registerTool('line_tangent', new TangentLineTool(this.service, this));
    this.toolManager.registerTool('line_mediatrix', new PerpendicularBisectorTool(this.service, this));
    this.toolManager.registerTool('line_bisector', new BisectorTool(this.service, this));
    this.toolManager.registerTool('line_perp', new PerpendicularLineTool(this.service, this));
    this.toolManager.registerTool('line_tan', new BitangentLineTool(this.service, this));
    this.toolManager.registerTool('polyline', new PolylineTool(this.service, this));
    const rectangleToolInstance = new RectangleTool(this.service, this);
    this.toolManager.registerTool('rectangle', rectangleToolInstance);
    this.toolManager.registerTool('rectangle_center', rectangleToolInstance);
    this.toolManager.registerTool('rectangle_3pt', rectangleToolInstance);
    const circleToolInstance = new CircleTool(this.service, this);
    this.toolManager.registerTool('circle', circleToolInstance);
    this.toolManager.registerTool('circle_2pt', circleToolInstance);
    this.toolManager.registerTool('circle_3pt', circleToolInstance);
    this.toolManager.registerTool('circle_3tan', new Circle3TanTool(this.service, this));
    this.toolManager.registerTool('circle_ttr', new CircleTtrTool(this.service, this));
    const arcToolInstance = new ArcTool(this.service, this);
    this.toolManager.registerTool('arc', arcToolInstance);
    this.toolManager.registerTool('arc_3pt', arcToolInstance);
    this.toolManager.registerTool('arc_semicircle', arcToolInstance);
    this.toolManager.registerTool('arc_tangent', arcToolInstance);

    // Curvas Complejas
    this.toolManager.registerTool('spline', new SplineTool(this.service, this));
    this.toolManager.registerTool('bezier', new BezierTool(this.service, this));

    // Puntos y Herramienta de División
    const pointToolInstance = new PointTool(this.service, this);
    this.toolManager.registerTool('point', pointToolInstance);
    this.toolManager.registerTool('divide', pointToolInstance);

    // Modificación y Edición
    this.toolManager.registerTool('move', new MoveTool(this.service, this));
    this.toolManager.registerTool('copy', new CopyTool(this.service, this));
    this.toolManager.registerTool('rotate', new RotateTool(this.service, this));
    this.toolManager.registerTool('trim', new TrimTool(this.service, this));
    this.toolManager.registerTool('extend', new ExtendTool(this.service, this));
    this.toolManager.registerTool('hide', new VisibilityLockTool(this.service, this, 'hide'));
    this.toolManager.registerTool('lock', new VisibilityLockTool(this.service, this, 'lock'));

    // Consulta y Medición
    this.toolManager.registerTool('distance', new DistanceTool(this.service, this));
    this.toolManager.registerTool('measure_angle', new AngleTool(this.service, this));
    this.toolManager.registerTool('point_coords', new PointCoordsTool(this.service, this));
  }

  setConsoleManager(consoleManager) {
    this.consoleManager = consoleManager;
  }

  // --- MÉTODOS PUENTE / DELEGADOS HACIA MÓDULOS ---
  setPrompt(text) {
    if (this.consoleManager) {
      this.consoleManager.setPrompt(text);
    }
  }

  clearSelectedHandle() {
    this.selectedHandle = null;
  }

  deleteSelectedHandleOrSegment() {
    if (this.selectedHandle && this.selectedHandle.segment) {
      const seg = this.selectedHandle.segment;
      const parentPath = seg.path;
      const type = this.selectedHandle.type;

      if (type === 'handleIn' || type === 'handleOut') {
        const originalVector = type === 'handleIn' ? seg.handleIn.clone() : seg.handleOut.clone();

        const deleteCmd = new DeleteCommand(this.service, {
          type: 'handle',
          segment: seg,
          handleType: type,
          originalVector: originalVector
        });

        this.service.executeCommand(deleteCmd);
        this.selectedHandle = null;

        if (parentPath && !this.service.selectedEntities.includes(parentPath)) {
          this.service.selectEntity(parentPath, true);
        }

        this.selectionRenderer.renderBezierHandles();
        return;
      }
    }

    // Resetear la referencia huérfana ANTES de borrar elementos
    this.selectedHandle = null;
    this.service.deleteSelectedElements(() => this.selectionRenderer.renderBezierHandles());
  }

  handleGlobalKeydown(e) {
    return this.inputDispatcher.handleGlobalKeydown(e);
  }

  handleGlobalKeyup(e) {
    return this.inputDispatcher.handleGlobalKeyup(e);
  }

  syncToolCursor(toolNameOverride = null) {
    const toolName = toolNameOverride || this.currentToolMode;
    const targetTool = this.toolManager?.tools?.[toolName] || null;
    const isPanMode = toolName === 'pan';
    const cursorMode = isPanMode ? 'pan' : (targetTool?.getCursorMode?.(toolName) || 'draw');

    this.uiManager?.syncToolCursor?.(cursorMode, this.canvasElement);
  }

  // Selección de herramienta con registro automático en consola
  setTool(toolName, options = {}) {
    const previousTool = this.currentToolMode;
    this.isChangingTool = true;
    this.currentToolMode = toolName;
    this.closeAllMenus();

    const targetTool = this.toolManager.tools[toolName] || null;
    const isPanMode = toolName === 'pan';
    const isTransientUtilityTool = toolName === 'hide' || toolName === 'lock';
    const selectionMode = isPanMode
      ? 'all'
      : (targetTool?.getSelectionPreserveMode?.(toolName) ?? targetTool?.preservesSelection ?? false);
    const preservesEditMode = isPanMode ||
      Boolean(targetTool?.shouldPreserveEditMode?.(toolName) ?? targetTool?.preservesEditMode);
    const clearsHud = Boolean(targetTool?.shouldClearHudOnActivate?.(toolName) ?? targetTool?.clearsHudOnActivate);

    if (!preservesEditMode) {
      this.service.editingEntities = [];
      this.service.deselectAllSegments();
      if (!selectionMode) {
        this.service.deselectAllEntities();
      }
    }

    if (toolName !== 'select' && !isPanMode && !isTransientUtilityTool) {
      this.lastActiveToolMode = toolName;
      if (this.consoleManager) {
        this.consoleManager.lastVisibilityLockCommand = null;
        const rawLabel = this.toolManager?.getToolDisplayName?.(toolName) || toolName;
        this.consoleManager.lastCommand = rawLabel;
      }
    }

    // 1. Limpiar y cerrar la herramienta saliente ANTES de abrir el grupo de consola de la entrante
    this.toolManager.setTool(toolName, options);

    // 2. Actualizar grupos de consola para la herramienta entrante
    if (this.consoleManager) {
      if (toolName === 'select' || isPanMode) {
        this.consoleManager.endCommandGroup?.();
        this.consoleManager.setPrompt('Comando:');

      } else {
        if (previousTool !== toolName) {
          this.consoleManager.endCommandGroup?.();
          if (!this.consoleManager._skipNextToolEcho) {
            const rawLabel = this.toolManager?.getToolDisplayName(toolName) || toolName;
            const cmdLabel = typeof this.consoleManager.formatCommandName === 'function'
              ? this.consoleManager.formatCommandName(rawLabel)
              : String(rawLabel).trim().charAt(0).toUpperCase() + String(rawLabel).trim().slice(1).toLowerCase();
            this.consoleManager.logUser(cmdLabel, 'Comando: ', { grouped: false });
          }
          this.consoleManager.beginCommandGroup?.();
        }
        this.consoleManager._skipNextToolEcho = false;
        this.consoleManager.state = 'COMMAND_ACTIVE';
        this.consoleManager.focusInput?.();
      }
    }

    this.isChangingTool = false;

    this.uiManager?.syncActiveToolUI?.(toolName);

    this.syncToolCursor(toolName);

    if (clearsHud && this.hud) {
      this.hud.clear();
    }
  }

  clearHoverHighlight() {
    if (this.service.hoveredEntity) {
      this.service.hoveredEntity = null;
      this.selectionRenderer.updateEntitiesStroke();
    }
  }

  toggleSnapMaster() {
    const isEnabled = this.service.toggleSnapMaster();
    this.uiManager?.syncOsnapUI?.(isEnabled, this.service.snapFilters);
  }

  toggleSnapFilter(filterKey) {
    if (filterKey !== 'grid' && !this.service.isSnapMasterEnabled) return;
    this.service.toggleSnapFilter(filterKey);
    this.uiManager?.syncOsnapUI?.(this.service.isSnapMasterEnabled, this.service.snapFilters);
  }

  toggleGrid() {
    if (!this.viewportManager?.toggleGrid) return;
    this.viewportManager.toggleGrid();
    this.uiManager?.syncGridButtonState?.(this.isGridVisible);
  }

  toggleOrtho() {
    const isEnabled = this.service.toggleOrtho();
    this.uiManager?.syncOrthoButtonState?.(isEnabled);
    this.refreshActivePreview();
  }

  refreshActivePreview(shiftOverride = null) {
    if (typeof shiftOverride === 'boolean') {
      this.isShiftPressed = shiftOverride;
    }

    const activeTool = this.toolManager?.activeTool;
    if (!activeTool || !this.lastMousePoint) return;

    const mockEvent = {
      point: this.lastMousePoint.clone(),
      event: { shiftKey: Boolean(this.isShiftPressed), button: 0 }
    };

    if (this.isPointerDown && typeof activeTool.onMouseDrag === 'function') {
      activeTool.onMouseDrag(mockEvent);
    } else if (typeof activeTool.onMouseMove === 'function') {
      activeTool.onMouseMove(mockEvent);
    }

    if (this.paper?.view) {
      this.paper.view.update();
    }
  }

  closeAllMenus() {
    return Boolean(this.uiManager?.closeAllFlyouts?.());
  }

  clearCanvas() {
    this.service.clearCanvas(() => this.selectionRenderer.renderBezierHandles());
    if (this.activePath) { this.activePath.remove(); this.activePath = null; }
    if (this.hud) this.hud.clear();
  }

  importImageToCanvas(imageSrc, dropPosition = null) {
    return this.ioService.importImageToCanvas(imageSrc, dropPosition);
  }

  importSVGToCanvas(svgString, dropPosition) {
    return this.ioService.importSVGToCanvas(svgString, dropPosition);
  }

  setupDragAndDrop(canvasElement) {
    return this.ioService.setupDragAndDrop(canvasElement || this.canvasElement);
  }

  applyOrthoConstraint(fromPt, toPt, isShiftPressed = false) {
    const effectiveOrtho = Boolean(this.service?.isOrthoEnabled) !== Boolean(isShiftPressed);
    if (!effectiveOrtho || !fromPt || !toPt) return toPt;

    const dx = Math.abs(toPt.x - fromPt.x);
    const dy = Math.abs(toPt.y - fromPt.y);

    if (dx > dy) {
      return new this.paper.Point(toPt.x, fromPt.y);
    } else {
      return new this.paper.Point(fromPt.x, toPt.y);
    }
  }

  resolveConstrainedPoint(rawPoint, {
    fromPoint = null,
    isShift = false,
    disableOrtho = false,
    excludeEntity = null,
    ignoreEntities = null,
    ignoreSegments = null,
    ignoreHandles = null,
    selectedPointsCoords = null,
    disableFromPoint = false,
    osnapMode = null,
    selfEndpointEntity = null,
    restrictToEntities = null,
    filterOverrides = null,
    forceMasterEnabled = false,
    onOsnap = null
  } = {}) {
    const effectiveOrtho = !disableOrtho && (Boolean(this.service?.isOrthoEnabled) !== Boolean(isShift));
    const hasOrigin = Boolean(fromPoint);

    const osnapOptions = {};
    if (fromPoint) osnapOptions.fromPoint = fromPoint;
    if (ignoreEntities) osnapOptions.ignoreEntities = ignoreEntities;
    if (ignoreSegments) osnapOptions.ignoreSegments = ignoreSegments;
    if (ignoreHandles) osnapOptions.ignoreHandles = ignoreHandles;
    if (selectedPointsCoords) osnapOptions.selectedPointsCoords = selectedPointsCoords;
    if (disableFromPoint) osnapOptions.disableFromPoint = true;
    if (osnapMode) osnapOptions.osnapMode = osnapMode;
    if (selfEndpointEntity) osnapOptions.selfEndpointEntity = selfEndpointEntity;
    if (restrictToEntities) osnapOptions.restrictToEntities = restrictToEntities;
    if (filterOverrides) osnapOptions.filterOverrides = filterOverrides;
    if (forceMasterEnabled) osnapOptions.forceMasterEnabled = true;

    const osnap = this.service.calculateOsnap(
      rawPoint,
      excludeEntity,
      Object.keys(osnapOptions).length > 0 ? osnapOptions : null
    );

    if (typeof onOsnap === 'function') onOsnap(osnap);

    if (osnap && osnap.type) {
      if (osnap.type === 'grid' && effectiveOrtho && hasOrigin) {
        const isHorizontal = Math.abs(rawPoint.x - fromPoint.x) > Math.abs(rawPoint.y - fromPoint.y);
        const orthoGridPt = isHorizontal
          ? new this.paper.Point(osnap.point.x, fromPoint.y)
          : new this.paper.Point(fromPoint.x, osnap.point.y);
        this.hud.renderSnapMarker(orthoGridPt, osnap.type);
      } else {
        this.hud.renderSnapMarker(osnap.point, osnap.type);
      }
    } else {
      this.hud.renderSnapMarker(null, null);
    }

    // 1. Máxima prioridad: OSNAP de entidad (Fin, Medio, Centro, Int, Perp, Tan, Cuad, Punto, Cerca)
    if (osnap && osnap.type && osnap.type !== 'grid') {
      return osnap.point;
    }

    // 2. Segunda prioridad: Ortogonal (F8 o Shift), proyectando el snap a grilla sobre el eje activo
    if (effectiveOrtho && hasOrigin) {
      const isHorizontal = Math.abs(rawPoint.x - fromPoint.x) > Math.abs(rawPoint.y - fromPoint.y);
      if (osnap && osnap.type === 'grid') {
        return isHorizontal
          ? new this.paper.Point(osnap.point.x, fromPoint.y)
          : new this.paper.Point(fromPoint.x, osnap.point.y);
      }
      return this.applyOrthoConstraint(fromPoint, rawPoint, isShift);
    }

    // 3. Tercera prioridad: Snap a grilla libre o punto del cursor
    if (osnap && osnap.type === 'grid') {
      return osnap.point;
    }

    return rawPoint;
  }

  renderPivotMarker(point) {
    this.clearPivotMarker();
    if (!point) return;

    const zoom = this.paper.view.zoom;
    const cfg = CAD_THEME.handles;
    const side = (cfg.anchorSizeSelectedPx || 8.5) / zoom;

    this.pivotMarkerItem = new this.paper.Path.Rectangle({
      point: [point.x - side / 2, point.y - side / 2],
      size: [side, side],
      fillColor: cfg.anchorFillSelected || '#10141D',
      strokeColor: cfg.anchorStrokeSelected || '#ffff00',
      strokeWidth: (cfg.anchorStrokeWidthSelectedPx || 2.0) / zoom,
      insert: false,
      guide: true,
      data: { isAuxiliary: true }
    });

    const targetGroup = this.hudLayer || this.controlHandlesGroup;
    if (targetGroup) {
      targetGroup.addChild(this.pivotMarkerItem);
    }
  }

  clearPivotMarker() {
    if (this.pivotMarkerItem) {
      this.pivotMarkerItem.remove();
      this.pivotMarkerItem = null;
    }
  }

  /**
   * Genera el siguiente nombre disponible para una entidad analizando las existentes en el lienzo.
   */
  generateNextEntityName(basePrefix = 'Línea') {
    const entities = this.service?.entities || [];
    let maxNum = 0;
    const regex = new RegExp(`^${basePrefix}\\s+(\\d+)$`, 'i');

    entities.forEach((ent) => {
      const name = ent.name || ent.data?.name || '';
      const match = name.match(regex);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    });

    return `${basePrefix} ${maxNum + 1}`;
  }

  _isEntityNameTaken(candidateName, excludeEntity = null) {
    const needle = String(candidateName || '').trim().toLowerCase();
    if (!needle) return false;

    const excludePaper = excludeEntity?.paperItem || excludeEntity || null;
    const entities = this.service?.entities || [];

    return entities.some((ent) => {
      const entPaper = ent?.paperItem || ent;
      if (excludeEntity && (ent === excludeEntity || (excludePaper && entPaper === excludePaper))) {
        return false;
      }
      const existing = String(ent?.name || entPaper?.name || entPaper?.data?.name || '').trim().toLowerCase();
      return existing === needle;
    });
  }

  ensureUniqueEntityName(desiredName, excludeEntity = null) {
    const clean = String(desiredName || '').trim() || 'Entidad';
    if (!this._isEntityNameTaken(clean, excludeEntity)) {
      return clean;
    }

    const match = clean.match(/^(.*?)(?:\s+(\d+))?$/);
    const stem = (match?.[1] || clean).trim() || 'Entidad';
    let counter = match?.[2] ? parseInt(match[2], 10) + 1 : 2;

    let candidate = `${stem} ${counter}`;
    while (this._isEntityNameTaken(candidate, excludeEntity)) {
      counter += 1;
      candidate = `${stem} ${counter}`;
    }
    return candidate;
  }

  generateCopyEntityName(sourceName) {
    const clean = String(sourceName || '').trim() || 'Entidad';
    const copyStemMatch = clean.match(/^(.*?)\s+copia(?:\s+\d+)?$/i);
    const baseRoot = (copyStemMatch ? copyStemMatch[1] : clean).trim() || 'Entidad';

    const firstCandidate = `${baseRoot} copia`;
    if (!this._isEntityNameTaken(firstCandidate)) {
      return firstCandidate;
    }

    let counter = 2;
    let candidate = `${baseRoot} copia ${counter}`;
    while (this._isEntityNameTaken(candidate)) {
      counter += 1;
      candidate = `${baseRoot} copia ${counter}`;
    }
    return candidate;
  }

  _extractBaseEntityName(rawName) {
    return String(rawName || 'Entidad').replace(/\s+\d+$/, '').trim() || 'Entidad';
  }

  _cloneEntityDetached(sourceEnt, newName = null) {
    const domain = this.service?._resolveDomainEntity?.(sourceEnt);
    const isDomainWrapper = Boolean(domain && domain.paperItem && typeof domain.clone === 'function');
    if (isDomainWrapper) {
      const cloned = domain.clone();
      cloned?.paperItem?.remove?.();
      if (cloned && newName) {
        cloned.name = newName;
        if (cloned.paperItem) {
          cloned.paperItem.name = newName;
          if (!cloned.paperItem.data) cloned.paperItem.data = {};
          cloned.paperItem.data.name = newName;
        }
      }
      return cloned;
    }

    const paperItem = sourceEnt?.paperItem || sourceEnt;
    if (!paperItem || typeof paperItem.clone !== 'function') return null;
    const clonedItem = paperItem.clone(false);
    clonedItem.remove();
    if (clonedItem.data) {
      delete clonedItem.data.entity;
      if (
        clonedItem.data.isImageEntity ||
        clonedItem.data.controller instanceof ImageGripHelper ||
        (this.paper?.Raster && clonedItem instanceof this.paper.Raster)
      ) {
        clonedItem.data.controller = new ImageGripHelper(clonedItem, this.layerManager);
      }
    }
    if (newName) {
      clonedItem.name = newName;
      if (!clonedItem.data) clonedItem.data = {};
      clonedItem.data.name = newName;
    }
    return clonedItem;
  }

  copySelectionToClipboard() {
    const selected = this.service?.selectedEntities || [];
    if (selected.length === 0) return false;

    const entries = [];
    selected.forEach((src) => {
      const paperItem = src?.paperItem || src;
      const rawName = src?.name || paperItem?.name || paperItem?.data?.name || 'Entidad';
      const layerId = paperItem?.data?.layerId || null;
      const template = this._cloneEntityDetached(src);
      if (!template) return;
      (template.paperItem || template)?.remove?.();

      entries.push({
        template,
        sourceName: String(rawName).trim() || 'Entidad',
        layerId
      });
    });

    if (entries.length === 0) return false;
    this.clipboardItems = entries;

    const count = entries.length;
    const msg = count === 1
      ? '[COPIAR] 1 entidad copiada al portapapeles.'
      : `[COPIAR] ${count} entidades copiadas al portapapeles.`;
    this.consoleManager?.logSystem?.(msg, { grouped: false });
    return true;
  }

  pasteFromClipboard() {
    if (!Array.isArray(this.clipboardItems) || this.clipboardItems.length === 0) {
      return false;
    }

    const activeLayerId = this.layerManager?.getActiveLayer?.()?.id || null;
    const hasLayer = (id) => {
      if (!id || !this.layerManager) return false;
      if (this.layerManager.layers instanceof Map) {
        return this.layerManager.layers.has(String(id));
      }
      if (typeof this.layerManager.getLayerById === 'function') {
        return Boolean(this.layerManager.getLayerById(id));
      }
      return Array.isArray(this.layerManager.layers)
        ? this.layerManager.layers.some((l) => String(l.id) === String(id))
        : false;
    };

    const pastedEntities = [];
    this.clipboardItems.forEach(({ template, sourceName, baseName, layerId }) => {
      const originName = sourceName || baseName || 'Entidad';
      const nextName = this.generateCopyEntityName(originName);
      const cloned = this._cloneEntityDetached(template, nextName);
      if (!cloned) return;

      const clonedPaper = cloned.paperItem || cloned;
      if (clonedPaper) {
        if (!clonedPaper.data) clonedPaper.data = {};
        clonedPaper.data.layerId = hasLayer(layerId) ? layerId : activeLayerId;
      }
      pastedEntities.push(cloned);
    });

    if (pastedEntities.length === 0) return false;

    const cmd = new CopyEntitiesCommand(this.service, pastedEntities, {
      tag: 'PEGAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);

    this.service.deselectAllEntities();
    pastedEntities.forEach((ent) => this.service.selectEntity(ent, true));
    this.selectionRenderer?.updateEntitiesStroke?.();
    this.selectionRenderer?.renderBezierHandles?.();
    this.paper?.view?.update?.();

    const count = pastedEntities.length;
    const msg = count === 1
      ? '[PEGAR] 1 entidad pegada.'
      : `[PEGAR] ${count} entidades pegadas.`;
    this.consoleManager?.logSystem?.(msg, { grouped: false });
    return true;
  }

  cleanup() {
    if (this.uiManager && typeof this.uiManager.cleanup === 'function') {
      this.uiManager.cleanup();
    }

    if (this.consoleManager && typeof this.consoleManager.cleanup === 'function') {
      this.consoleManager.cleanup();
    }

    if (this.layerPanelUI && typeof this.layerPanelUI.cleanup === 'function') {
      this.layerPanelUI.cleanup();
    }

    if (this.propertyPanelUI && typeof this.propertyPanelUI.cleanup === 'function') {
      this.propertyPanelUI.cleanup();
    }

    if (this.toolManager?.activeTool && typeof this.toolManager.activeTool.cleanup === 'function') {
      this.toolManager.activeTool.cleanup();
    }

    if (this.inputDispatcher && typeof this.inputDispatcher.cleanup === 'function') {
      this.inputDispatcher.cleanup();
    }

    if (this.viewportManager && typeof this.viewportManager.cleanup === 'function') {
      this.viewportManager.cleanup();
    }

    if (this.hud && typeof this.hud.cleanup === 'function') {
      this.hud.cleanup();
    }

    if (this.ioService && typeof this.ioService.cleanup === 'function') {
      this.ioService.cleanup();
    }

    this.activePath = null;
    this.clipboardItems = [];
  }
}