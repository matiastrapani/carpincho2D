/**
 * tools/select/MixedDragSession.js - Sesión compartida de arrastre mixto, histéresis y resolución OSNAP
 */

import { MixedDragSnapshot, isPointEntityItem } from './MixedDragSnapshot.js';
import { CAD_CATALOG } from '../../../config/cadCatalog.js';
import { CAD_THEME } from '../../../config/cadTheme.js';

const DIRECT_DRAG_MIN_DISTANCE_PX = 4;

export class MixedDragSession {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this._auxRubberBands = [];
    this.snapshot = new MixedDragSnapshot(cadService, () => this._getPaper());
    this.reset();
  }

  get entitiesStart() { return this.snapshot.entitiesStart; }
  get segmentsStart() { return this.snapshot.segmentsStart; }
  get handlesStart() { return this.snapshot.handlesStart; }

  clearAuxRubberBands() {
    while (this._auxRubberBands.length > 0) {
      const item = this._auxRubberBands.pop();
      item?.remove?.();
    }
  }

  reset() {
    this.clearAuxRubberBands();
    this.mouseStartPt = null;
    this.mouseStartClient = null;
    this.mouseDownTime = 0;
    this.isConfirmed = false;
    this.snapshot?.reset();
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  isPointEntity(ent) {
    return isPointEntityItem(ent);
  }

  begin(point, nativeEvent = null, captureOptions = {}) {
    this.reset();
    if (!point) return;

    this.mouseStartPt = point.clone();
    this.mouseStartClient =
      nativeEvent && typeof nativeEvent.clientX === 'number'
        ? { x: nativeEvent.clientX, y: nativeEvent.clientY }
        : null;
    this.mouseDownTime = Date.now();
    this.isConfirmed = false;
    this.snapshot.capture(captureOptions);
  }

  hasExceededThreshold(event) {
    if (this.isConfirmed) return true;
    if (!this.mouseStartPt) return false;

    const nativeEvt = event?.event;
    const distPx =
      this.mouseStartClient && nativeEvt && typeof nativeEvt.clientX === 'number'
        ? Math.hypot(
            nativeEvt.clientX - this.mouseStartClient.x,
            nativeEvt.clientY - this.mouseStartClient.y
          )
        : event?.point
          ? this.mouseStartPt.getDistance(event.point) * (this._getPaper()?.view?.zoom || 1)
          : 0;

    if (distPx >= DIRECT_DRAG_MIN_DISTANCE_PX) {
      this.isConfirmed = true;
      return true;
    }

    return false;
  }

  captureState() {
    this.snapshot.capture();
  }

  getIgnoreContext() {
    return this.snapshot.getIgnoreContext();
  }

  resolveSnappedPoint(startPt, rawTargetPt, isShift = false, { updateHud = true, updateRubberBand = true, ignoreEntities = [], fromPointOverride = null } = {}) {
    if (!startPt || !rawTargetPt) return rawTargetPt;

    const paperInst = this._getPaper();
    const constrainedTarget = this.runtime.applyOrthoConstraint(startPt, rawTargetPt, isShift);
    const effectiveOrtho = Boolean(this.service?.isOrthoEnabled) !== Boolean(isShift);
    const isHorizontal =
      Math.abs(rawTargetPt.x - startPt.x) > Math.abs(rawTargetPt.y - startPt.y);

    const projectOrthoGrid = (pt) =>
      effectiveOrtho && paperInst
        ? isHorizontal
          ? new paperInst.Point(pt.x, startPt.y)
          : new paperInst.Point(startPt.x, pt.y)
        : pt;

    const { movedEntities, ignoreSegments, ignoreHandles, customSnapPoints } = this.getIgnoreContext();
    const combinedIgnoreEntities = Array.isArray(ignoreEntities) && ignoreEntities.length > 0
      ? [...(movedEntities || []), ...ignoreEntities]
      : movedEntities;

    const osnap = this.service.calculateOsnap(
      constrainedTarget,
      null,
      {
        fromPoint: fromPointOverride || startPt,
        ignoreEntities: combinedIgnoreEntities,
        ignoreSegments,
        ignoreHandles,
        customSnapPoints
      }
    );

    let finalPoint = constrainedTarget;
    if (osnap && osnap.type) {
      finalPoint = osnap.type === 'grid' ? projectOrthoGrid(osnap.point) : osnap.point;
      this.runtime.hud.renderSnapMarker(finalPoint, osnap.type);
    } else {
      this.runtime.hud.renderSnapMarker(null, null);
    }

    if (updateHud) {
      const rbColor = this.runtime.hud.resolveSelectionRubberBandColor();
      this.runtime.hud.updateHUD(finalPoint);
      if (updateRubberBand) {
        this.runtime.hud.updateDragRubberBand(startPt, finalPoint, { color: rbColor });
      }
      this.runtime.hud.updateFeedbackLabels(startPt, finalPoint, { color: rbColor });
    }

    return finalPoint;
  }

  applyDelta(globalDelta) {
    return this.snapshot.applyDelta(globalDelta);
  }

  renderParametricFeedback(globalDelta) {
    this.clearAuxRubberBands();
    const p = this._getPaper();
    const hudLayer = this.runtime?.hudLayer || this.runtime?.controlHandlesGroup;
    if (!p || !hudLayer || !globalDelta) return;

    const feedbacks = this.snapshot.getParametricDragFeedbacks(globalDelta);
    if (feedbacks.length === 0) return;

    const zoom = p.view?.zoom || 1;
    const pm = this.runtime?.propertyManager || this.service?.propertyManager;
    const fallbackColor = this.runtime?.hud?.resolveSelectionRubberBandColor?.() || CAD_THEME.rubberBand?.strokeColor || '#34d399';
    const invalidColor = CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444';
    const dashArray = (CAD_THEME.rubberBand?.dashArrayPx || [2, 2]).map((v) => v / zoom);
    const strokeWidth = (CAD_THEME.rubberBand?.strokeWidthPx ?? 1) / zoom;
    const cfg = CAD_THEME.handles || {};

    const buildRubberLine = (a, b, color) => {
      const line = new p.Path.Line({
        from: a,
        to: b,
        strokeColor: color,
        strokeWidth,
        dashArray,
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
      hudLayer.addChild(line);
      this._auxRubberBands.push(line);
    };

    feedbacks.forEach(({ entity, fromPt, initialGripPt, toPt, isValid, markerStyle }) => {
      if (!toPt) return;
      const entityColor = (pm && entity) ? pm.getResolvedColor(entity) : null;
      const color = isValid ? (entityColor || fallbackColor) : invalidColor;

      if (fromPt) {
        buildRubberLine(fromPt, toPt, color);
      }
      if (initialGripPt) {
        buildRubberLine(initialGripPt, toPt, color);
      }

      const basePx = markerStyle === 'bezierHandle'
        ? ((cfg.bezierHandleSizePx || 6.0) + 0.5)
        : (cfg.anchorSizeSelectedPx || 7.5);
      const side = basePx / zoom;
      const markerStroke = isValid ? (cfg.anchorStrokeSelected || '#88ff00') : invalidColor;
      const marker = new p.Path.Rectangle({
        point: [toPt.x - side / 2, toPt.y - side / 2],
        size: [side, side],
        fillColor: cfg.anchorFillSelected || '#10141D',
        strokeColor: markerStroke,
        strokeWidth: (cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom,
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
      hudLayer.addChild(marker);
      this._auxRubberBands.push(marker);
    });
  }

  restoreInitialState() {
    this.snapshot.restore();
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  commitMoveCommand({ skipTargetLog = false, targetSummary = null, dragMeta = null } = {}) {
    const cm = this.runtime?.consoleManager;
    const useCompactBlock = Boolean(cm && !cm.hasActiveCommandGroup?.());
    if (useCompactBlock) {
      cm.beginCompactBlock();
    }

    try {
      const { hasMoved, delta } = this.snapshot.commitMoveCommand({ skipTargetLog, dragMeta });

      if (hasMoved && delta) {
        const dx = this._formatHighPrecision(delta.x);
        const dy = this._formatHighPrecision(delta.y === 0 ? 0 : -delta.y);
        const distance = this._formatHighPrecision(delta.length);

        const prefix = targetSummary ? `${targetSummary} — ` : '';
        const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);

        if (cm?.logInteractive && esc) {
          const headerText = `[MOVER] ${prefix}Desplazamiento aplicado: `;
          const metricsText = `ΔX = ${dx}, ΔY = ${dy}, Distancia = ${distance}`;
          const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(headerText)}</span>`;
          const valueHtml = `<span class="text-zinc-100 font-bold">${esc(metricsText)}</span>`;
          cm.logInteractive(`${prefixHtml}${valueHtml}`);
        } else {
          const movedText = CAD_CATALOG.tools.move?.logs?.moved?.({ dx, dy, distance }) ||
            `Desplazamiento aplicado: ΔX = ${dx}, ΔY = ${dy}, Distancia = ${distance}`;
          cm?.logSystem(`[MOVER] ${prefix}${movedText}`, { grouped: true });
        }
      }

      return hasMoved;
    } finally {
      if (useCompactBlock) {
        cm.endCompactBlock();
      }
    }
  }

  cancel() {
    if (!this.isConfirmed) {
      this.reset();
      return false;
    }

    this.restoreInitialState();
    this.reset();
    return true;
  }
}