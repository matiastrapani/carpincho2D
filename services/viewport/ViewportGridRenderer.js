/**
 * services/viewport/ViewportGridRenderer.js - Renderizador y caché de grilla y ejes del viewport
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { CANVAS_LAYERS } from '../../config/cadConstants.js';

export class ViewportGridRenderer {
  constructor(paperInstance) {
    if (!paperInstance) {
      throw new Error('ViewportGridRenderer requiere una instancia válida de Paper.js.');
    }
    this.paper = paperInstance;
    this.isVisible = true;
    this.gridGroup = null;
    this._cache = null;
  }

  get _gridCache() {
    return this._cache;
  }

  set _gridCache(val) {
    this._cache = val;
  }

  setVisible(visible) {
    this.isVisible = Boolean(visible);
    if (!this.isVisible) {
      this.clear();
    }
  }

  draw(targetLayer = null, forceRedraw = false) {
    const p = this.paper;
    if (!p?.view) return;

    if (!this.isVisible) {
      this.clear();
      return;
    }

    const bounds = p.view.bounds;
    const zoom = p.view.zoom;
    const layer = targetLayer || p.project?.layers?.[CANVAS_LAYERS.DRAW];

    const { axisXColor, axisYColor, axisWidthPx } = CAD_THEME.canvas;
    const { majorColor, minorColor, majorWidthPx, minorWidthPx } = CAD_THEME.grid;

    const mainStep = zoom > 3 ? 20 : (zoom < 0.3 ? 500 : 100);
    const subStep = zoom > 3 ? 4 : (zoom < 0.3 ? 100 : 20);

    // 1. Reutilización rápida si el paso no cambió y el viewport sigue dentro del área cacheada
    if (!forceRedraw && this.gridGroup && this.gridGroup.parent && (!layer || this.gridGroup.parent === layer) && this._cache) {
      const c = this._cache;
      const cacheWidth = c.maxX - c.minX;
      const cacheHeight = c.maxY - c.minY;
      const isSizeStale = cacheWidth < bounds.width || cacheHeight < bounds.height;
      if (!isSizeStale &&
          c.mainStep === mainStep && c.subStep === subStep &&
          bounds.left >= c.minX && bounds.right <= c.maxX &&
          bounds.top >= c.minY && bounds.bottom <= c.maxY) {
        if (c.zoom !== zoom) {
          this.gridGroup.children.forEach((item) => {
            if (!item.data) return;
            if (item.data.type === 'axis') item.strokeWidth = axisWidthPx / zoom;
            else if (item.data.type === 'major') item.strokeWidth = majorWidthPx / zoom;
            else if (item.data.type === 'minor') item.strokeWidth = minorWidthPx / zoom;
          });
          c.zoom = zoom;
        }
        return;
      }
    }

    // 2. Reconstrucción con buffer extra insertada al fondo de drawLayer sin mutar activeLayer
    if (this.gridGroup) {
      this.gridGroup.remove();
    }

    this.gridGroup = new p.Group({ insert: false });
    this.gridGroup.name = 'gridGroup';
    this.gridGroup.data = { isAuxiliary: true };

    if (layer) {
      layer.insertChild(0, this.gridGroup);
    }

    const padX = Math.max(bounds.width * 1.5, subStep * 4);
    const padY = Math.max(bounds.height * 1.5, subStep * 4);

    const minX = bounds.left - padX;
    const maxX = bounds.right + padX;
    const minY = bounds.top - padY;
    const maxY = bounds.bottom + padY;

    const startX = Math.floor(minX / subStep) * subStep;
    const endX = Math.ceil(maxX / subStep) * subStep;
    const startY = Math.floor(minY / subStep) * subStep;
    const endY = Math.ceil(maxY / subStep) * subStep;

    this._cache = { mainStep, subStep, minX, maxX, minY, maxY, zoom };

    for (let x = startX; x <= endX; x += subStep) {
      const isMain = Math.abs(Math.round(x)) % mainStep === 0;
      const line = new p.Path.Line({ from: [x, minY], to: [x, maxY], insert: false });
      line.strokeColor = isMain ? majorColor : minorColor;
      line.strokeWidth = (isMain ? majorWidthPx : minorWidthPx) / zoom;
      line.data = { type: isMain ? 'major' : 'minor' };
      this.gridGroup.addChild(line);
    }

    for (let y = startY; y <= endY; y += subStep) {
      const isMain = Math.abs(Math.round(y)) % mainStep === 0;
      const line = new p.Path.Line({ from: [minX, y], to: [maxX, y], insert: false });
      line.strokeColor = isMain ? majorColor : minorColor;
      line.strokeWidth = (isMain ? majorWidthPx : minorWidthPx) / zoom;
      line.data = { type: isMain ? 'major' : 'minor' };
      this.gridGroup.addChild(line);
    }

    const axisX = new p.Path.Line({ from: [minX, 0], to: [maxX, 0], insert: false });
    axisX.strokeColor = axisXColor;
    axisX.strokeWidth = axisWidthPx / zoom;
    axisX.data = { type: 'axis' };
    this.gridGroup.addChild(axisX);

    const axisY = new p.Path.Line({ from: [0, minY], to: [0, maxY], insert: false });
    axisY.strokeColor = axisYColor;
    axisY.strokeWidth = axisWidthPx / zoom;
    axisY.data = { type: 'axis' };
    this.gridGroup.addChild(axisY);
  }

  clear() {
    if (this.gridGroup) {
      this.gridGroup.remove();
      this.gridGroup = null;
    }
    this._cache = null;
  }

  cleanup() {
    this.clear();
  }
}