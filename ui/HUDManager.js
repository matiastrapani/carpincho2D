/**
 * ui/HUDManager.js - Gestión de Overlays, Coordenadas y Marcadores Visuales (OSNAP/HUD)
 */

import { CAD_THEME } from '../config/cadTheme.js';
import { CANVAS_LAYERS, DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { SnapMarkerRenderer } from '../services/renderers/SnapMarkerRenderer.js';

export class HUDManager {
  constructor(cadRuntime) {
    this.runtime = cadRuntime;

    this.feedbackEl = null;
    this.feedbackTextDistance = null;
    this.feedbackTextAngle = null;

    this.snapMarkersGroup = null;
    this.dragRubberBand = null;

    this.lastSnapPoint = null;
    this.lastSnapType = null;

    this._pointerMoveHandler = this._handlePointerMove.bind(this);
    this.initDOM();
  }

  initDOM() {
    this.hudX = document.getElementById('hudX');
    this.hudY = document.getElementById('hudY');
    this.currentElementUnderCursor = null;

    window.addEventListener('pointermove', this._pointerMoveHandler, { passive: true });
  }

  _getPaper() {
    return this.runtime?.paper || this.runtime?.service?.paper || null;
  }

  _handlePointerMove(e) {
    this.currentElementUnderCursor = document.elementFromPoint(e.clientX, e.clientY);

    const paperInstance = this._getPaper();
    const canvas = this.runtime?.canvasElement || null;
    if (paperInstance?.view && canvas && this.runtime) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const viewPt = new paperInstance.Point(e.clientX - rect.left, e.clientY - rect.top);
        const projectPt = paperInstance.view.viewToProject(viewPt);
        this.runtime.lastMousePoint = projectPt.clone();
      }
    }
  }

  updateHUD(point) {
    const paperInstance = this._getPaper();
    if (!paperInstance || !paperInstance.view) return;

    this._refreshDOMReferences();

    if (this.hudZoom) {
      this.hudZoom.innerText = `${Math.round(paper.view.zoom * 100)}%`;
    }

    if (point) this.lastPointerPoint = point;
    const targetPoint = point || this.lastPointerPoint;

    if (point && this.currentElementUnderCursor && this.currentElementUnderCursor.tagName !== 'CANVAS') {
      return;
    }

    if (targetPoint) {
      if (this.hudX) this.hudX.innerText = targetPoint.x.toFixed(2);
      if (this.hudY) this.hudY.innerText = (-targetPoint.y).toFixed(2);
    }
  }


  setupFeedbackLabels() {
    if (this.feedbackGroup) {
      this.feedbackGroup.remove();
      this.feedbackGroup = null;
    }

    if (this.feedbackEl) {
      this.feedbackEl.remove();
    }

    const container = document.getElementById('mainViewport') || document.body;
    const wrapper = document.createElement('div');
    wrapper.className = 'hud-feedback-label';

    const primaryLine = document.createElement('span');
    primaryLine.className = 'hud-feedback-primary';

    const secondaryLine = document.createElement('span');
    secondaryLine.className = 'hud-feedback-secondary';

    wrapper.appendChild(primaryLine);
    wrapper.appendChild(secondaryLine);
    container.appendChild(wrapper);

    this.feedbackEl = wrapper;
    this.feedbackTextDistance = primaryLine;
    this.feedbackTextAngle = secondaryLine;
  }

  resolveSelectionRubberBandColor(explicitColor = null) {
    if (explicitColor) return explicitColor;

    const pm = this.runtime?.propertyManager;
    const service = this.runtime?.service;
    const paperInstance = this._getPaper();
    const toNormalizedCss = (raw) => {
      if (!raw) return null;
      const c = paperInstance ? new paperInstance.Color(raw) : null;
      return (c?.toCSS ? c.toCSS(false) : String(raw)).toLowerCase();
    };

    const candidates = [
      ...(service?.editingEntities || []),
      ...(service?.selectedEntities || [])
    ];

    if (pm && candidates.length > 0) {
      const uniqueColors = new Set();
      candidates.forEach((ent) => {
        const css = toNormalizedCss(pm.getResolvedColor(ent));
        if (css) uniqueColors.add(css);
      });

      if (uniqueColors.size === 1) {
        return [...uniqueColors][0];
      }
    }

    // Varios colores distintos o sin selección: usar el color por defecto definido en PropertyManager
    return pm
      ? pm.getResolvedColor(null)
      : (CAD_THEME.rubberBand?.strokeColor || CAD_THEME.properties.customFallbackColor);
  }

  _resolveFeedbackColors(explicitColor = null) {
    const rawColor = this.resolveSelectionRubberBandColor(explicitColor);

    const paperInstance = this._getPaper();
    const primaryColor = new paperInstance.Color(rawColor || CAD_THEME.properties.defaultColor);
    const secondaryColor = primaryColor.clone();

    if (secondaryColor.brightness < 0.45) {
      secondaryColor.brightness = 0.55;
    }
    secondaryColor.alpha = (primaryColor.alpha ?? 1) * 0.8;

    return {
      primaryCss: primaryColor.toCSS(false),
      secondaryCss: secondaryColor.toCSS(false)
    };
  }

  updateFeedbackLabels(fromPt, toPt, options = {}) {
    const activeTool = this.runtime?.toolManager?.activeTool;
    const hasActivePreview = Boolean(
      options.force ||
      this.runtime?.activePath ||
      activeTool?.previewLine ||
      activeTool?.previewCircle ||
      activeTool?.previewRect ||
      activeTool?.previewRadiusLine ||
      this.dragRubberBand
    );

    const paperInstance = this._getPaper();
    if (!fromPt || !toPt || !hasActivePreview || !paperInstance?.view) {
      if (this.feedbackEl) this.feedbackEl.style.display = 'none';
      return;
    }

    if (!this.feedbackEl || !this.feedbackEl.isConnected) {
      this.setupFeedbackLabels();
    }

    const vector = toPt.subtract(fromPt);
    const primaryLabel = options.primaryLabel || 'L';
    const primaryValue = typeof options.primaryValue === 'number'
      ? options.primaryValue
      : vector.length;

    let angle = -vector.angle;
    if (angle < 0) angle += 360;

    const invalidColor = options.valid === false
      ? (CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444')
      : null;
    const { primaryCss, secondaryCss } = this._resolveFeedbackColors(options.color || invalidColor);

    this.feedbackTextDistance.style.color = primaryCss;
    this.feedbackTextDistance.textContent = typeof options.primaryText === 'string'
      ? options.primaryText
      : `${primaryLabel}: ${primaryValue.toFixed(2)}`;

    if (options.hideAngle) {
      this.feedbackTextAngle.style.display = 'none';
    } else {
      this.feedbackTextAngle.style.display = '';
      this.feedbackTextAngle.style.color = secondaryCss;
      this.feedbackTextAngle.textContent = typeof options.secondaryText === 'string'
        ? options.secondaryText
        : `A: ${angle.toFixed(1)}°`;
    }

    this.feedbackEl.style.display = 'flex';

    const anchorPt = (this.runtime?.lastMousePoint && Number.isFinite(this.runtime.lastMousePoint.x))
      ? this.runtime.lastMousePoint
      : toPt;
    const viewPx = paperInstance.view.projectToView(anchorPt);
    const viewSize = paperInstance.view.viewSize;

    const gapX = 16;
    const marginX = 10;
    const marginY = 8;
    const boxW = this.feedbackEl.offsetWidth || 64;
    const boxH = this.feedbackEl.offsetHeight || 28;

    let leftPx;
    if (viewPx.x + gapX + boxW <= viewSize.width - marginX) {
      leftPx = viewPx.x + gapX;
      this.feedbackEl.style.alignItems = 'flex-start';
      this.feedbackEl.style.textAlign = 'left';
    } else {
      leftPx = Math.max(marginX, viewPx.x - gapX - boxW);
      this.feedbackEl.style.alignItems = 'flex-end';
      this.feedbackEl.style.textAlign = 'right';
    }

    let topPx = viewPx.y - (boxH / 2);
    topPx = Math.max(marginY, Math.min(viewSize.height - marginY - boxH, topPx));

    this.feedbackEl.style.transform = `translate3d(${Math.round(leftPx)}px, ${Math.round(topPx)}px, 0)`;
  }
  
  hideFeedbackLabels() {
    if (this.feedbackEl) {
      this.feedbackEl.style.display = 'none';
    }
  }

  renderSnapMarker(point, type) {
    const paperInstance = this._getPaper();
    const hudLayer = this.runtime?.hudLayer || paperInstance?.project?.layers?.[CANVAS_LAYERS.HUD];

    if (!this.snapMarkersGroup) {
      this.snapMarkersGroup = new paperInstance.Group({ insert: false });
      this.snapMarkersGroup.name = 'snapMarkersGroup';
    } else {
      this.snapMarkersGroup.removeChildren();
    }

    if (hudLayer && this.snapMarkersGroup.parent !== hudLayer) {
      hudLayer.addChild(this.snapMarkersGroup);
    }

    this.lastSnapPoint = point;
    this.lastSnapType = type;

    if (!point || !type || type === 'none') {
      return;
    }

    SnapMarkerRenderer.render(this.snapMarkersGroup, point, type, paperInstance?.view?.zoom || 1, paperInstance);

    this.snapMarkersGroup.bringToFront();
    if (hudLayer) hudLayer.bringToFront();
  }

  refreshSnapMarkerScale() {
    if (this.lastSnapPoint && this.lastSnapType) {
      this.renderSnapMarker(this.lastSnapPoint, this.lastSnapType);
    }
  }

  _refreshDOMReferences() {
    if (!this.hudX || !this.hudX.isConnected) this.hudX = document.getElementById('hudX');
    if (!this.hudY || !this.hudY.isConnected) this.hudY = document.getElementById('hudY');
    if (!this.hudZoom || !this.hudZoom.isConnected) this.hudZoom = document.getElementById('hudZoom');
  }

  updateDragRubberBand(fromPt, toPt, options = {}) {
    if (!fromPt || !toPt) return;

    const paperInstance = this._getPaper();
    const hudLayer = this.runtime?.hudLayer || paperInstance?.project?.layers?.[CANVAS_LAYERS.HUD];
    if (!hudLayer || !paperInstance) return;

    const zoom = paperInstance.view?.zoom || 1;
    const strokeWidth = (CAD_THEME.rubberBand?.strokeWidthPx ?? 1) / zoom;
    const dashArray = (CAD_THEME.rubberBand?.dashArrayPx || [6, 4]).map((v) => v / zoom);
    const strokeColor = this.resolveSelectionRubberBandColor(options.color || null);

    if (!this.dragRubberBand) {
      const line = new paperInstance.Path.Line({
        from: fromPt,
        to: toPt,
        strokeColor,
        strokeWidth,
        dashArray,
        data: { isAuxiliary: true },
        insert: false
      });
      hudLayer.addChild(line);
      this.dragRubberBand = line;
    } else {
      this.dragRubberBand.segments[0].point = fromPt;
      this.dragRubberBand.segments[1].point = toPt;
      this.dragRubberBand.strokeColor = new paperInstance.Color(strokeColor);
      this.dragRubberBand.strokeWidth = strokeWidth;
      this.dragRubberBand.dashArray = dashArray;
    }
  }

  clearDragRubberBand() {
    this.hideFeedbackLabels();

    if (this.dragRubberBand) {
      this.dragRubberBand.remove();
      this.dragRubberBand = null;
    }
  }

  clear() {
    if (this.snapMarkersGroup) {
      this.snapMarkersGroup.removeChildren();
    }
    this.lastSnapPoint = null;
    this.lastSnapType = null;
    this.hideFeedbackLabels();
  }

  cleanup() {
    window.removeEventListener('pointermove', this._pointerMoveHandler, { passive: true });

    this.clear();
    this.clearDragRubberBand();
    if (this.feedbackGroup) {
      this.feedbackGroup.remove();
      this.feedbackGroup = null;
    }
    if (this.feedbackEl) {
      this.feedbackEl.remove();
      this.feedbackEl = null;
    }
    this.feedbackTextDistance = null;
    this.feedbackTextAngle = null;

    this.hudX = null;
    this.hudY = null;
    this.hudZoom = null;
    this.currentElementUnderCursor = null;
  }
}