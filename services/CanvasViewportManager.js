/**
 * services/CanvasViewportManager.js - Gestor de Vista, Zoom, Pan y Grilla
 */

import { CAD_THEME } from '../config/cadTheme.js';
import { CANVAS_LAYERS } from '../config/cadConstants.js';
import { ViewportGridRenderer } from './viewport/ViewportGridRenderer.js';
import { ViewportCameraAnimator } from './viewport/ViewportCameraAnimator.js';

export class CanvasViewportManager {
  constructor(runtime) {
    this.runtime = runtime;
    this.paper = runtime?.paper || runtime?.service?.paper || null;
    if (!this.paper) {
      throw new Error('CanvasViewportManager requiere una instancia válida de Paper.js.');
    }
    this.gridRenderer = new ViewportGridRenderer(this.paper);
    this.cameraAnimator = new ViewportCameraAnimator(this);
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
    const canvas = this.runtime?.canvasElement || null;
    if (!canvas) {
      throw new Error('CanvasViewportManager.initPaper: canvasElement no disponible en CADRuntime.');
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
    this.runtime.layerManager?.ensureLayerGroups();

    this.setupPaperTool();
    this.runtime?.ioService?.setupDragAndDrop?.(canvas);

    const viewportEl = this.runtime?.viewportElement || canvas.parentElement;
    if (viewportEl) {
      this._resizeObserver = new ResizeObserver(() => this.handleCanvasResize());
      this._resizeObserver.observe(viewportEl);
    }

    window.requestAnimationFrame(() => this.handleCanvasResize());

    // Eventos guardados para poder limpiarlos después
    canvas.addEventListener('wheel', this._wheelHandler, { passive: false });
    canvas.addEventListener('contextmenu', this._contextMenuHandler);
    window.addEventListener('mouseup', this._windowMouseUpHandler);

    this.runtime.hud.clear();

    canvas.focus();
    this.runtime.selectionRenderer.updateEntitiesStroke();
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

      if (event.event.button === 1 || this.runtime.currentToolMode === 'pan') {
        this.isPanning = true;
        this.panStartPoint = event.event;
        return;
      }

      if (event.event.button === 0) {
        this._isPrimaryDragActive = true;
        this.runtime.isPointerDown = true;
        this.lastMousePoint = event.point.clone();
        this.runtime.lastMousePoint = event.point.clone();
      }

      if (this.runtime.toolManager.activeTool) {
        this.runtime.toolManager.onMouseDown(event);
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
      this.runtime.lastMousePoint = event.point.clone();

      if (this.runtime.toolManager.activeTool) {
        this.runtime.toolManager.onMouseDrag(event);
      }
    };

    tool.onMouseUp = (event) => {
      if (event.event) {
        this._lastClientX = event.event.clientX;
        this._lastClientY = event.event.clientY;
      }

      if (event.event.button === 1 || event.event.button === 2 || this.runtime.currentToolMode === 'pan') {
        this.isPanning = false;
      }

      if (event.event.button === 0) {
        this._isPrimaryDragActive = false;
        this.runtime.isPointerDown = false;
      }

      // Evitar cerrar un arrastre primario activo si se soltó el botón central/secundario del pan
      if ((event.event.button === 1 || event.event.button === 2) && this._isPrimaryDragActive) {
        return;
      }

      if (this.runtime.toolManager.activeTool) {
        this.runtime.toolManager.onMouseUp(event);
      }
    };

    tool.onMouseMove = (event) => {
      if (event.event) {
        this._lastClientX = event.event.clientX;
        this._lastClientY = event.event.clientY;
      }

      this.lastMousePoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
      this.runtime.hud.updateHUD(event.point);

      if (this.runtime.toolManager.activeTool) {
        this.runtime.toolManager.onMouseMove(event);
      }
    }
  }

  _clientToProject(clientX, clientY) {
    const p = this.paper;
    if (!p?.view || clientX === null || clientY === null) return null;

    const canvas = this.runtime?.canvasElement;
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
    this.runtime.lastMousePoint = projectPt.clone();

    const activeTool = this.runtime.toolManager?.activeTool;
    if (activeTool && typeof activeTool.onMouseDrag === 'function') {
      const shiftKey = nativeEvent?.shiftKey !== undefined
        ? Boolean(nativeEvent.shiftKey)
        : Boolean(this.runtime.isShiftPressed);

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

    const canvas = this.runtime?.canvasElement;
    const container = this.runtime?.viewportElement || canvas?.parentElement;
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
    const rect = this.runtime?.canvasElement?.getBoundingClientRect() || { left: 0, top: 0 };
    const fallbackPt = () => view.viewToProject(new p.Point(e.clientX - rect.left, e.clientY - rect.top));
    const mousePosition = this._clientToProject(e.clientX, e.clientY) || fallbackPt();
    if (typeof this.runtime.hud?.updateHUD === 'function') {
      this.runtime.hud.updateHUD(mousePosition);
    }

    const isZoomIntent = e.altKey || e.ctrlKey || e.metaKey || e.pinching;

    if (isZoomIntent) {
      const delta = e.deltaY;
      const zoomFactor = Math.pow(0.997, delta);
      const oldZoom = view.zoom;
      const newZoom = Math.max(0.05, Math.min(oldZoom * zoomFactor, 80));

      view.zoom = newZoom;

      const newMousePosition = this._clientToProject(e.clientX, e.clientY) || fallbackPt();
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
      if (typeof this.runtime.refreshActivePreview !== 'function' && view) {
        view.update();
      }
    }
  }

  _handleWindowMouseUp(e) {
    if (e.button === 0) {
      this._isPrimaryDragActive = false;
      if (this.runtime) {
        this.runtime.isPointerDown = false;
      }
    }
  }

  toggleGrid() {
    this.isGridVisible = !this.isGridVisible;
    this.runtime?.uiManager?.syncGridButtonState?.(this.isGridVisible);
    this.drawGrid(true);
  }

  resetView(animated = true) {
    return this.cameraAnimator.resetView(animated);
  }

  animateViewportTo(targetCenter, targetZoom) {
    return this.cameraAnimator.animateViewportTo(targetCenter, targetZoom);
  }

  _syncOverlaysAfterViewportChange(fallbackPoint = null, { refreshPreview = true } = {}) {
    if (typeof this.runtime.selectionRenderer?.updateEntitiesStroke === 'function') {
      this.runtime.selectionRenderer.updateEntitiesStroke();
    }
    if (typeof this.runtime.selectionRenderer?.updatePointEntitiesScale === 'function') {
      this.runtime.selectionRenderer.updatePointEntitiesScale();
    }
    if (typeof this.runtime.selectionRenderer?.renderBezierHandles === 'function') {
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    if (typeof this.runtime.hud?.refreshSnapMarkerScale === 'function') {
      this.runtime.hud.refreshSnapMarkerScale();
    }

    let updatedProjectPt = null;
    if (typeof this._lastClientX === 'number' && typeof this._lastClientY === 'number') {
      const candidate = this._clientToProject(this._lastClientX, this._lastClientY);
      if (candidate && Number.isFinite(candidate.x) && Number.isFinite(candidate.y)) {
        updatedProjectPt = candidate;
        this.lastMousePoint = candidate.clone();
        this.runtime.lastMousePoint = candidate.clone();
      }
    }

    const hudPt = updatedProjectPt || this.lastMousePoint || fallbackPoint || this.paper.view.center;
    if (typeof this.runtime.hud?.updateHUD === 'function') {
      this.runtime.hud.updateHUD(hudPt);
    }

    if (refreshPreview && typeof this.runtime.refreshActivePreview === 'function') {
      this.runtime.refreshActivePreview();
    }
  }

  zoomReset(animated = true) {
    return this.cameraAnimator.zoomReset(animated);
  }

  _handleContextMenu(e) {
    e.preventDefault();

    const previousTool = this.runtime.currentToolMode;

    if (this.runtime.toolManager.activeTool && typeof this.runtime.toolManager.activeTool.onContextMenu === 'function') {
      const handled = this.runtime.toolManager.activeTool.onContextMenu(e);
      if (handled) return;
    }

    const cm = this.runtime.consoleManager;
    const activeInput = cm?.getActiveInput?.() || cm?.fixedUI?.input;
    const pendingText = (activeInput?.value || cm?.fixedUI?.input?.value || '').trim();
    if (pendingText && typeof cm?.handleExecute === 'function') {
      cm._clearInputs?.();
      cm.handleExecute(pendingText);
      return;
    }

    if (previousTool === 'select' && this.runtime.lastActiveToolMode && this.runtime.lastActiveToolMode !== 'select') {
      this.runtime.setTool(this.runtime.lastActiveToolMode);
    } else {
      this.runtime.setTool('select');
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

    const canvas = this.runtime?.canvasElement;
    if (canvas) {
      canvas.removeEventListener('wheel', this._wheelHandler);
      canvas.removeEventListener('contextmenu', this._contextMenuHandler);
    }

    window.removeEventListener('mouseup', this._windowMouseUpHandler);

    this.gridRenderer.cleanup();

    this._isPrimaryDragActive = false;
  }
}