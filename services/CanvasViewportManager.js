/**
 * services/CanvasViewportManager.js - Gestor de Vista, Zoom, Pan y Grilla
 */

import { CAD_THEME } from '../config/cadTheme.js';
import { CANVAS_LAYERS } from '../config/cadConstants.js';
import { GridRenderer } from './renderers/GridRenderer.js';

export class CanvasViewportManager {
  constructor(utils) {
    this.utils = utils;
    this.cadUtils = utils;
    this.paper = utils?.paper || utils?.service?.paper || null;
    if (!this.paper) {
      throw new Error('CanvasViewportManager requiere una instancia válida de Paper.js.');
    }
    this.gridRenderer = new GridRenderer(this.paper);
    this.zoomAnimationRequestId = null;

    // Estado para la función Toggle de Zoom Extents
    this.previousViewState = null;

    // Estado de puntero para sincronizar arrastres activos durante pan/zoom
    this._isPrimaryDragActive = false;
    this._lastClientX = null;
    this._lastClientY = null;

    // Referencias guardadas para cleanup
    this._resizeObserver = null;
    this._wheelHandler = this.handleMagicMouseWheel.bind(this);
    this._contextMenuHandler = this._handleContextMenu.bind(this);
    this._windowMouseUpHandler = this._handleWindowMouseUp.bind(this);
  }

  get isGridVisible() { return this.gridRenderer.isVisible; }
  set isGridVisible(val) { this.gridRenderer.setVisible(val); }

  get gridGroup() { return this.gridRenderer.gridGroup; }
  set gridGroup(val) { this.gridRenderer.gridGroup = val; }

  // --- INICIALIZACIÓN DE PAPER.JS Y EVENTOS DEL CANVAS ---
  initPaper() {
    const p = this.paper;
    const canvas = this.utils?.canvasElement || null;
    if (!canvas) {
      throw new Error('CanvasViewportManager.initPaper: canvasElement no disponible en CADUtils.');
    }

    if (CAD_THEME.canvas?.backgroundColor) {
      canvas.style.backgroundColor = CAD_THEME.canvas.backgroundColor;
    }

    p.setup(canvas);
    p.view.center = new p.Point(0, 0);
    p.view.zoom = 1;

    if (p.project) p.project.clear();

    this.drawLayer = p.project.activeLayer;
    this.drawLayer.name = CANVAS_LAYERS.DRAW;

    this.nodesLayer = new p.Layer({ name: CANVAS_LAYERS.NODES, insert: false });
    p.project.addLayer(this.nodesLayer);

    this.pointsLayer = new p.Layer({ name: CANVAS_LAYERS.POINTS, insert: false });
    p.project.addLayer(this.pointsLayer);

    this.hudLayer = new p.Layer({ name: CANVAS_LAYERS.HUD, insert: false });
    p.project.addLayer(this.hudLayer);

    this.drawLayer.sendToBack();
    this.nodesLayer.insertAbove(this.drawLayer);
    this.pointsLayer.insertAbove(this.nodesLayer);
    this.hudLayer.bringToFront();

    this.drawLayer.activate();
    this.utils.layerManager?.ensureLayerGroups();

    this.setupPaperTool();
    this.utils?.ioService?.setupDragAndDrop?.(canvas);

    const viewportEl = this.utils?.viewportElement || canvas.parentElement;
    if (viewportEl) {
      this._resizeObserver = new ResizeObserver(() => this.handleCanvasResize());
      this._resizeObserver.observe(viewportEl);
    }

    window.requestAnimationFrame(() => this.handleCanvasResize());

    // Eventos guardados para poder limpiarlos después
    canvas.addEventListener('wheel', this._wheelHandler, { passive: false });
    canvas.addEventListener('contextmenu', this._contextMenuHandler);
    window.addEventListener('mouseup', this._windowMouseUpHandler);

    this.utils.hud.clear();

    canvas.focus();
    this.utils.selectionRenderEngine.updateEntitiesStroke();
    p.view.update();
  }

  setupPaperTool() {
    const p = this.paper;
    const tool = new p.Tool();

    tool.onMouseDown = (event) => {
      if (event.event) {
        this._lastClientX = event.event.clientX;
        this._lastClientY = event.event.clientY;
      }

      if (event.event.button === 1 || this.utils.currentToolMode === 'pan') {
        this.isPanning = true;
        this.panStartPoint = event.event;
        return;
      }

      if (event.event.button === 0) {
        this._isPrimaryDragActive = true;
        this.utils.isPointerDown = true;
        this.lastMousePoint = event.point.clone();
        this.utils.lastMousePoint = event.point.clone();
      }

      if (this.utils.toolManager.activeTool) {
        this.utils.toolManager.onMouseDown(event);
      }
    };

    tool.onMouseDrag = (event) => {
      if (event.event) {
        this._lastClientX = event.event.clientX;
        this._lastClientY = event.event.clientY;
      }

      if (this.isPanning) {
        const delta = p.view.center.subtract(
          p.view.getEventPoint(event.event).subtract(p.view.getEventPoint(this.panStartPoint))
        );
        if (delta.getDistance(p.view.center) > 0.5) {
          this.previousViewState = null;
        }
        p.view.center = delta;
        this.panStartPoint = event.event;
        this.drawGrid();

        if (this._isPrimaryDragActive || ((event.event?.buttons & 1) === 1)) {
          this._syncActiveDragAfterViewportChange(event.event);
        }
        return;
      }

      this.lastMousePoint = event.point.clone();
      this.utils.lastMousePoint = event.point.clone();

      if (this.utils.toolManager.activeTool) {
        this.utils.toolManager.onMouseDrag(event);
      }
    };

    tool.onMouseUp = (event) => {
      if (event.event) {
        this._lastClientX = event.event.clientX;
        this._lastClientY = event.event.clientY;
      }

      if (event.event.button === 1 || event.event.button === 2 || this.utils.currentToolMode === 'pan') {
        this.isPanning = false;
      }

      if (event.event.button === 0) {
        this._isPrimaryDragActive = false;
        this.utils.isPointerDown = false;
      }

      // Evitar cerrar un arrastre primario activo si se soltó el botón central/secundario del pan
      if ((event.event.button === 1 || event.event.button === 2) && this._isPrimaryDragActive) {
        return;
      }

      if (this.utils.toolManager.activeTool) {
        this.utils.toolManager.onMouseUp(event);
      }
    };

    tool.onMouseMove = (event) => {
      if (event.event) {
        this._lastClientX = event.event.clientX;
        this._lastClientY = event.event.clientY;
      }

      this.lastMousePoint = event.point.clone();
      this.utils.lastMousePoint = event.point.clone();
      this.utils.hud.updateHUD(event.point);

      if (this.utils.toolManager.activeTool) {
        this.utils.toolManager.onMouseMove(event);
      }
    }
  }

  _clientToProject(clientX, clientY) {
    const p = this.paper;
    if (!p?.view || clientX === null || clientY === null) return null;

    const canvas = this.utils?.canvasElement;
    const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
    const viewPt = new p.Point(clientX - rect.left, clientY - rect.top);
    return p.view.viewToProject(viewPt);
  }

  _syncActiveDragAfterViewportChange(nativeEvent = null) {
    const clientX = nativeEvent?.clientX ?? this._lastClientX;
    const clientY = nativeEvent?.clientY ?? this._lastClientY;
    const projectPt = this._clientToProject(clientX, clientY);
    if (!projectPt) return;

    this.lastMousePoint = projectPt.clone();
    this.utils.lastMousePoint = projectPt.clone();

    const activeTool = this.utils.toolManager?.activeTool;
    if (activeTool && typeof activeTool.onMouseDrag === 'function') {
      const shiftKey = nativeEvent?.shiftKey !== undefined
        ? Boolean(nativeEvent.shiftKey)
        : Boolean(this.utils.isShiftPressed);

      activeTool.onMouseDrag({
        point: projectPt,
        event: {
          shiftKey,
          ctrlKey: Boolean(nativeEvent?.ctrlKey),
          metaKey: Boolean(nativeEvent?.metaKey),
          altKey: Boolean(nativeEvent?.altKey),
          button: 0,
          buttons: 1
        }
      });
    }

    this.paper.view?.update();
  }

  drawGrid(forceRedraw = false) {
    this.gridRenderer.draw(this.drawLayer, forceRedraw);
  }

  handleCanvasResize() {
    const p = this.paper;
    if (!p?.view) return;

    const canvas = this.utils?.canvasElement;
    const container = this.utils?.viewportElement || canvas?.parentElement;
    if (!canvas || !container) return;

    const newWidth = container.clientWidth;
    const newHeight = container.clientHeight;
    if (newWidth === 0 || newHeight === 0) return;

    canvas.style.width = '100%';
    canvas.style.height = '100%';

    p.view.viewSize = new p.Size(newWidth, newHeight);

    this.drawGrid(true);
    this._syncOverlaysAfterViewportChange(null, { refreshPreview: false });
    p.view.update();
  }

  handleMagicMouseWheel(e) {
    if (Math.abs(e.deltaX) > 15 || Math.abs(e.deltaY) > 15) {
      this.previousViewState = null;
    }
    e.preventDefault();

    this._lastClientX = e.clientX;
    this._lastClientY = e.clientY;

    const p = this.paper;
    const view = p.view;
    const mousePosition = this._clientToProject(e.clientX, e.clientY) || view.viewToProject(new p.Point(e.clientX, e.clientY));
    if (typeof this.utils.hud?.updateHUD === 'function') {
      this.utils.hud.updateHUD(mousePosition);
    }

    const isZoomIntent = e.altKey || e.ctrlKey || e.metaKey || e.pinching;

    if (isZoomIntent) {
      const delta = e.deltaY;
      const zoomFactor = Math.pow(0.997, delta);
      const oldZoom = view.zoom;
      const newZoom = Math.max(0.05, Math.min(oldZoom * zoomFactor, 80));

      view.zoom = newZoom;

      const newMousePosition = this._clientToProject(e.clientX, e.clientY) || view.viewToProject(new p.Point(e.clientX, e.clientY));
      view.center = view.center.add(mousePosition.subtract(newMousePosition));
    } else {
      const panSensitivity = 1 / view.zoom;
      const deltaX = e.deltaX * panSensitivity;
      const deltaY = e.deltaY * panSensitivity;

      view.center = view.center.add(new p.Point(deltaX, deltaY));
    }

    this.drawGrid();

    const isDraggingPrimary = this._isPrimaryDragActive || ((e.buttons & 1) === 1);
    if (isDraggingPrimary) {
      this._syncOverlaysAfterViewportChange(null, { refreshPreview: false });
      this._syncActiveDragAfterViewportChange(e);
    } else {
      this._syncOverlaysAfterViewportChange();
      if (typeof this.utils.refreshActivePreview !== 'function' && view) {
        view.update();
      }
    }
  }

  _handleWindowMouseUp(e) {
    if (e.button === 0) {
      this._isPrimaryDragActive = false;
      if (this.utils) {
        this.utils.isPointerDown = false;
      }
    }
  }

  toggleGrid() {
    this.isGridVisible = !this.isGridVisible;
    this.utils?.uiManager?.syncGridButtonState?.(this.isGridVisible);
    this.drawGrid(true);
  }

resetView(animated = true) {
  if (this.zoomAnimationRequestId) {
    cancelAnimationFrame(this.zoomAnimationRequestId);
    this.zoomAnimationRequestId = null;
  }

  const applyMatrix = (center, zoom) => {
    const viewSize = paper.view.viewSize;
    const viewCenterPx = new paper.Point(viewSize.width / 2, viewSize.height / 2);

    paper.view.matrix = new paper.Matrix()
      .translate(viewCenterPx)
      .scale(zoom)
      .translate(new paper.Point(-center.x, -center.y));

    this.drawGrid(true);
    if (typeof this.utils.selectionRenderEngine?.updatePointEntitiesScale === 'function') {
      this.utils.selectionRenderEngine.updatePointEntitiesScale();
    }
    if (typeof this.utils.selectionRenderEngine?.updateEntitiesStroke === 'function') {
      this.utils.selectionRenderEngine.updateEntitiesStroke();
    }
    if (typeof this.utils.selectionRenderEngine?.renderBezierHandles === 'function') {
      this.utils.selectionRenderEngine.renderBezierHandles();
    }
    if (typeof this.utils.hud?.updateHUD === 'function') {
      this.utils.hud.updateHUD(this.lastMousePoint || paper.view.center);
    }
  };

  // TOGGLE DE REGRESO: si ya hay vista guardada, volvemos a ella
  if (this.previousViewState) {
    const restoreCenter = {
      x: Number(this.previousViewState.center.x),
      y: Number(this.previousViewState.center.y)
    };
    const restoreZoom = Number(this.previousViewState.zoom);

    this.previousViewState = null;

    if (!animated) {
      applyMatrix(restoreCenter, restoreZoom);
      return;
    }

    this.animateViewportTo(restoreCenter, restoreZoom);
    return;
  }

  const isValidEntity = (ent) => {
    if (!ent) return false;

    // Filtrar entidades ocultas o pertenecientes a capas ocultas
    const isVisible = typeof ent.isVisible === 'function' ? ent.isVisible() : ent.visible !== false;
    if (!isVisible) return false;

    if (ent.data?.isPointEntity && ent.position) return true;
    if (!ent.bounds) return false;

    const b = ent.strokeBounds || ent.bounds;
    return Math.abs(b.width) > 0 || Math.abs(b.height) > 0 || (ent.segments && ent.segments.length > 0);
  };

  const validEntities = (this.utils.service?.entities || []).filter(isValidEntity);
  const editingEntities = (this.utils.service?.editingEntities || []).filter(isValidEntity);
  const selectedEntities = (this.utils.service?.selectedEntities || []).filter(isValidEntity);

  const currentTargets = editingEntities.length > 0
    ? editingEntities
    : (selectedEntities.length > 0 ? selectedEntities : validEntities);

  const targetsKey = currentTargets.map(e => e.id || e._id || e.guid || e.handle).join(',');

  // RESPALDO DE VISTA PREVIA
  const currentViewBackup = {
    center: { x: Number(paper.view.center.x), y: Number(paper.view.center.y) },
    zoom: Number(paper.view.zoom),
    targetsKey: targetsKey
  };

  if (currentTargets.length > 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    currentTargets.forEach((ent) => {
      if (ent.data?.isPointEntity && ent.position) {
        minX = Math.min(minX, ent.position.x);
        maxX = Math.max(maxX, ent.position.x);
        minY = Math.min(minY, ent.position.y);
        maxY = Math.max(maxY, ent.position.y);
        return;
      }

      const b = ent.bounds;
      if (b && Number.isFinite(b.left) && Number.isFinite(b.right) && Number.isFinite(b.top) && Number.isFinite(b.bottom)) {
        minX = Math.min(minX, b.left, b.right);
        maxX = Math.max(maxX, b.left, b.right);
        minY = Math.min(minY, b.top, b.bottom);
        maxY = Math.max(maxY, b.top, b.bottom);
      } else if (ent.segments) {
        ent.segments.forEach((seg) => {
          minX = Math.min(minX, seg.point.x);
          maxX = Math.max(maxX, seg.point.x);
          minY = Math.min(minY, seg.point.y);
          maxY = Math.max(maxY, seg.point.y);
        });
      }
    });

    if (minX !== Infinity && minY !== Infinity) {
      const width = Math.max(Math.abs(maxX - minX), 1);
      const height = Math.max(Math.abs(maxY - minY), 1);

      const viewSize = paper.view.viewSize;
      const padding = 80;
      const availWidth = Math.max(viewSize.width - padding * 2, 100);
      const availHeight = Math.max(viewSize.height - padding * 2, 100);

      const zoomX = availWidth / width;
      const zoomY = availHeight / height;
      const targetZoom = Math.max(0.05, Math.min(Math.min(zoomX, zoomY), 50));

      const targetCenter = {
        x: minX + width / 2,
        y: minY + height / 2
      };

      this.previousViewState = currentViewBackup;

      if (!animated) {
        applyMatrix(targetCenter, targetZoom);
        return;
      }

      this.animateViewportTo(targetCenter, targetZoom);
    }
  }
}

  animateViewportTo(targetCenter, targetZoom) {
    const p = this.paper;
    if (!p?.view) return;

    if (this.zoomAnimationRequestId) {
      cancelAnimationFrame(this.zoomAnimationRequestId);
      this.zoomAnimationRequestId = null;
    }

    const startCenter = p.view.center.clone();
    const startZoom = p.view.zoom;
    const endCenter = new p.Point(Number(targetCenter.x), Number(targetCenter.y));
    const endZoom = Number(targetZoom);
    const startTime = performance.now();
    const duration = 300;

    const animateStep = (time) => {
      const elapsed = time - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const easeOut = 1 - Math.pow(1 - progress, 3);

      if (progress < 1) {
        const currentCenterX = startCenter.x + (endCenter.x - startCenter.x) * easeOut;
        const currentCenterY = startCenter.y + (endCenter.y - startCenter.y) * easeOut;
        p.view.center = new p.Point(currentCenterX, currentCenterY);
        p.view.zoom = startZoom + (endZoom - startZoom) * easeOut;

        this.drawGrid();
        this._syncOverlaysAfterViewportChange(p.view.center);
        this.zoomAnimationRequestId = requestAnimationFrame(animateStep);
      } else {
        p.view.center = endCenter;
        p.view.zoom = endZoom;
        this.zoomAnimationRequestId = null;
        this.drawGrid(true);
        this._syncOverlaysAfterViewportChange(p.view.center);
        p.view.update();
      }
    };

    this.zoomAnimationRequestId = requestAnimationFrame(animateStep);
  }

  _syncOverlaysAfterViewportChange(fallbackPoint = null, { refreshPreview = true } = {}) {
    if (typeof this.utils.selectionRenderEngine?.updateEntitiesStroke === 'function') {
      this.utils.selectionRenderEngine.updateEntitiesStroke();
    }
    if (typeof this.utils.selectionRenderEngine?.updatePointEntitiesScale === 'function') {
      this.utils.selectionRenderEngine.updatePointEntitiesScale();
    }
    if (typeof this.utils.selectionRenderEngine?.renderBezierHandles === 'function') {
      this.utils.selectionRenderEngine.renderBezierHandles();
    }
    if (typeof this.utils.hud?.refreshSnapMarkerScale === 'function') {
      this.utils.hud.refreshSnapMarkerScale();
    }

    let updatedProjectPt = null;
    if (typeof this._lastClientX === 'number' && typeof this._lastClientY === 'number') {
      const candidate = this._clientToProject(this._lastClientX, this._lastClientY);
      if (candidate && Number.isFinite(candidate.x) && Number.isFinite(candidate.y)) {
        updatedProjectPt = candidate;
        this.lastMousePoint = candidate.clone();
        this.utils.lastMousePoint = candidate.clone();
      }
    }

    const hudPt = updatedProjectPt || this.lastMousePoint || fallbackPoint || this.paper.view.center;
    if (typeof this.utils.hud?.updateHUD === 'function') {
      this.utils.hud.updateHUD(hudPt);
    }

    if (refreshPreview && typeof this.utils.refreshActivePreview === 'function') {
      this.utils.refreshActivePreview();
    }
  }

  zoomReset(animated = true) {
    const p = this.paper;
    this.previousViewState = null;
    if (this.zoomAnimationRequestId) {
      cancelAnimationFrame(this.zoomAnimationRequestId);
      this.zoomAnimationRequestId = null;
    }

    const targetCenter = new p.Point(0, 0);
    const targetZoom = 1.0;

    if (!animated) {
      p.view.center = targetCenter;
      p.view.zoom = targetZoom;
      this.drawGrid(true);
      this._syncOverlaysAfterViewportChange(targetCenter);
      return;
    }

    const startCenter = p.view.center.clone();
    const startZoom = p.view.zoom;
    const startTime = performance.now();
    const duration = 400;

    const animateZoom = (time) => {
      const elapsed = time - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const easeOut = 1 - Math.pow(1 - progress, 3);

      const currentCenterX = startCenter.x + (targetCenter.x - startCenter.x) * easeOut;
      const currentCenterY = startCenter.y + (targetCenter.y - startCenter.y) * easeOut;
      p.view.center = new p.Point(currentCenterX, currentCenterY);

      p.view.zoom = startZoom + (targetZoom - startZoom) * easeOut;

      if (progress < 1) {
        this.drawGrid();
        this._syncOverlaysAfterViewportChange(p.view.center);
        this.zoomAnimationRequestId = requestAnimationFrame(animateZoom);
      } else {
        this.zoomAnimationRequestId = null;
        this.drawGrid(true);
        this._syncOverlaysAfterViewportChange(p.view.center);
      }
    };

    this.zoomAnimationRequestId = requestAnimationFrame(animateZoom);
  }

  _handleContextMenu(e) {
    e.preventDefault();

    const previousTool = this.utils.currentToolMode;

    if (this.utils.toolManager.activeTool && typeof this.utils.toolManager.activeTool.onContextMenu === 'function') {
      const handled = this.utils.toolManager.activeTool.onContextMenu(e);
      if (handled) return;
    }

    const cm = this.utils.consoleManager;
    const activeInput = cm?.getActiveInput?.() || cm?.fixedUI?.input;
    const pendingText = (activeInput?.value || cm?.fixedUI?.input?.value || '').trim();
    if (pendingText && typeof cm?.handleExecute === 'function') {
      cm._clearInputs?.();
      cm.handleExecute(pendingText);
      return;
    }

    if (previousTool === 'select' && this.utils.lastActiveToolMode && this.utils.lastActiveToolMode !== 'select') {
      this.utils.setTool(this.utils.lastActiveToolMode);
    } else {
      this.utils.setTool('select');
    }
  }

  cleanup() {
    if (this.zoomAnimationRequestId) {
      cancelAnimationFrame(this.zoomAnimationRequestId);
      this.zoomAnimationRequestId = null;
    }

    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }

    const canvas = this.utils?.canvasElement;
    if (canvas) {
      canvas.removeEventListener('wheel', this._wheelHandler);
      canvas.removeEventListener('contextmenu', this._contextMenuHandler);
    }

    window.removeEventListener('mouseup', this._windowMouseUpHandler);

    this.gridRenderer.cleanup();

    this._isPrimaryDragActive = false;
  }
}