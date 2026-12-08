/**
 * services/viewport/ViewportCameraAnimator.js - Animaciones y reseteos de cámara del viewport
 */

export class ViewportCameraAnimator {
  constructor(manager) {
    this.manager = manager;
  }

  get paper() {
    return this.manager.paper;
  }

  get runtime() {
    return this.manager.runtime;
  }

  cancelAnimation() {
    if (this.manager.zoomAnimationRequestId) {
      cancelAnimationFrame(this.manager.zoomAnimationRequestId);
      this.manager.zoomAnimationRequestId = null;
    }
  }

  applyMatrix(center, zoom, { forceGrid = true } = {}) {
    const p = this.paper;
    if (!p?.view) return;

    const cx = Number.isFinite(Number(center?.x)) ? Number(center.x) : 0;
    const cy = Number.isFinite(Number(center?.y)) ? Number(center.y) : 0;
    const numericZoom = Number(zoom);
    const safeZoom = Math.max(0.05, Math.min(Number.isFinite(numericZoom) && numericZoom > 0 ? numericZoom : 1, 80));

    const viewSize = p.view.viewSize;
    const viewCenterPx = new p.Point(viewSize.width / 2, viewSize.height / 2);
    const safeCenter = new p.Point(cx, cy);

    p.view.matrix = new p.Matrix()
      .translate(viewCenterPx)
      .scale(safeZoom)
      .translate(new p.Point(-cx, -cy));

    this.manager.drawGrid(forceGrid);
    this.manager._syncOverlaysAfterViewportChange(safeCenter);
  }

  animateViewportTo(targetCenter, targetZoom, duration = 300) {
    const p = this.paper;
    if (!p?.view) return;

    this.cancelAnimation();

    const startCenter = p.view.center.clone();
    const rawStartZoom = Math.abs(Number(p.view.zoom));
    const startZoom = Math.max(0.05, Math.min(Number.isFinite(rawStartZoom) && rawStartZoom > 0 ? rawStartZoom : 1, 80));
    const endCenter = new p.Point(Number(targetCenter.x), Number(targetCenter.y));
    const rawEndZoom = Number(targetZoom);
    const endZoom = Math.max(0.05, Math.min(Number.isFinite(rawEndZoom) && rawEndZoom > 0 ? rawEndZoom : 1, 80));
    let startTime = null;

    const animateStep = (time) => {
      if (startTime === null) startTime = time;
      const elapsed = Math.max(0, time - startTime);
      const progress = duration > 0 ? Math.max(0, Math.min(elapsed / duration, 1)) : 1;
      const easeOut = 1 - Math.pow(1 - progress, 3);

      if (progress < 1) {
        const currentCenterX = startCenter.x + (endCenter.x - startCenter.x) * easeOut;
        const currentCenterY = startCenter.y + (endCenter.y - startCenter.y) * easeOut;
        const currentZoom = startZoom * Math.pow(endZoom / startZoom, easeOut);

        this.applyMatrix({ x: currentCenterX, y: currentCenterY }, currentZoom, { forceGrid: false });
        this.manager.zoomAnimationRequestId = requestAnimationFrame(animateStep);
      } else {
        this.manager.zoomAnimationRequestId = null;
        this.applyMatrix(endCenter, endZoom, { forceGrid: true });
        p.view.update();
      }
    };

    this.manager.zoomAnimationRequestId = requestAnimationFrame(animateStep);
  }

  zoomReset(animated = true) {
    const p = this.paper;
    if (!p?.view) return;

    this.manager.previousViewState = null;
    this.cancelAnimation();

    const targetCenter = { x: 0, y: 0 };
    const targetZoom = 1.0;

    if (!animated) {
      this.applyMatrix(targetCenter, targetZoom, { forceGrid: true });
      return;
    }

    this.animateViewportTo(targetCenter, targetZoom, 400);
  }

  resetView(animated = true) {
    const p = this.paper;
    if (!p?.view) return;

    this.cancelAnimation();

    if (this.manager.previousViewState) {
      const restoreCenter = {
        x: Number(this.manager.previousViewState.center.x),
        y: Number(this.manager.previousViewState.center.y)
      };
      const restoreZoom = Number(this.manager.previousViewState.zoom);

      this.manager.previousViewState = null;

      if (!animated) {
        this.applyMatrix(restoreCenter, restoreZoom);
        return;
      }

      this.animateViewportTo(restoreCenter, restoreZoom);
      return;
    }

    const isValidEntity = (ent) => {
      if (!ent) return false;
      const isVisible = typeof ent.isVisible === 'function' ? ent.isVisible() : ent.visible !== false;
      if (!isVisible) return false;
      if (ent.data?.isPointEntity && ent.position) return true;
      if (!ent.bounds) return false;
      const b = ent.strokeBounds || ent.bounds;
      return Math.abs(b.width) > 0 || Math.abs(b.height) > 0 || (ent.segments && ent.segments.length > 0);
    };

    const validEntities = (this.runtime.service?.entities || []).filter(isValidEntity);
    const editingEntities = (this.runtime.service?.editingEntities || []).filter(isValidEntity);
    const selectedEntities = (this.runtime.service?.selectedEntities || []).filter(isValidEntity);

    const currentTargets = editingEntities.length > 0
      ? editingEntities
      : (selectedEntities.length > 0 ? selectedEntities : validEntities);

    const targetsKey = currentTargets.map((e) => e.id || e._id || e.guid || e.handle).join(',');

    const currentViewBackup = {
      center: { x: Number(p.view.center.x), y: Number(p.view.center.y) },
      zoom: Number(p.view.zoom),
      targetsKey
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

        const viewSize = p.view.viewSize;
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

        this.manager.previousViewState = currentViewBackup;

        if (!animated) {
          this.applyMatrix(targetCenter, targetZoom);
          return;
        }

        this.animateViewportTo(targetCenter, targetZoom);
      }
    }
  }
}