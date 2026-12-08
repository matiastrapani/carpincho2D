/**
 * tools/select/MixedDragSession.js - Sesión compartida de arrastre mixto, histéresis y resolución OSNAP
 */

import { MixedDragSnapshot, isPointEntityItem } from './MixedDragSnapshot.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const DIRECT_DRAG_MIN_DISTANCE_PX = 4;

export class MixedDragSession {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.snapshot = new MixedDragSnapshot(cadService, () => this._getPaper());
    this.reset();
  }

  get entitiesStart() { return this.snapshot.entitiesStart; }
  get segmentsStart() { return this.snapshot.segmentsStart; }
  get handlesStart() { return this.snapshot.handlesStart; }

  reset() {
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

  _resolveOsnapFromPoint(startPt) {
    const hasEntities = (this.entitiesStart?.length || 0) > 0;
    const segCount = this.segmentsStart?.length || 0;
    const handleCount = this.handlesStart?.length || 0;

    if (!hasEntities && handleCount === 0 && segCount === 1) {
      const seg = this.segmentsStart[0]?.segment;
      if (seg?.path && Array.isArray(seg.path.segments) && seg.path.segments.length >= 2) {
        const neighbors = [];
        if (seg.previous && seg.previous !== seg) neighbors.push(seg.previous);
        if (seg.next && seg.next !== seg && seg.next !== seg.previous) neighbors.push(seg.next);

        if (neighbors.length === 1 && neighbors[0].point) {
          return neighbors[0].point.clone();
        }
      }
    }

    if (!hasEntities && segCount === 0 && handleCount === 1) {
      const seg = this.handlesStart[0]?.segment;
      if (seg?.point) {
        return seg.point.clone();
      }
    }

    return startPt;
  }

  resolveSnappedPoint(startPt, rawTargetPt, isShift = false, { updateHud = true, updateRubberBand = true } = {}) {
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

    const { movedEntities, ignoreSegments, ignoreHandles } = this.getIgnoreContext();
    const osnapFromPoint = this._resolveOsnapFromPoint(startPt);

    const osnap = this.service.calculateOsnap(
      constrainedTarget,
      null,
      {
        fromPoint: osnapFromPoint,
        ignoreEntities: movedEntities,
        ignoreSegments,
        ignoreHandles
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
    this.snapshot.applyDelta(globalDelta);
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