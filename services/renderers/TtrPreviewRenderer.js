/**
 * services/renderers/TtrPreviewRenderer.js - Renderizado en hudLayer para previsualización de círculos TTR
 */

import { ConstraintPreviewRenderer } from './ConstraintPreviewRenderer.js';

export class TtrPreviewRenderer {
  constructor(paperLib, getHudLayer) {
    if (!paperLib || typeof getHudLayer !== 'function') {
      throw new Error('TtrPreviewRenderer requiere paperLib y getHudLayer.');
    }
    this.paper = paperLib;
    this.getHudLayer = getHudLayer;
    this.constraintRenderer = new ConstraintPreviewRenderer(paperLib, getHudLayer);
    this.previewCircle = null;
    this.previewExt1Line = null;
    this.previewExt2Line = null;
    this._unitCircleSegments = null;
  }

  _ensureItems() {
    const hudLayer = this.getHudLayer();
    if (!hudLayer) return;

    if (!this.previewCircle) {
      this.previewCircle = new this.paper.Path.Circle({
        center: [0, 0],
        radius: 1,
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
      this._unitCircleSegments = this.previewCircle.segments.map((seg) => ({
        px: seg.point.x,
        py: seg.point.y,
        ix: seg.handleIn.x,
        iy: seg.handleIn.y,
        ox: seg.handleOut.x,
        oy: seg.handleOut.y
      }));
    }

    if (!this.previewExt1Line) {
      this.previewExt1Line = new this.paper.Path.Line({
        from: [0, 0],
        to: [0, 0],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }

    if (!this.previewExt2Line) {
      this.previewExt2Line = new this.paper.Path.Line({
        from: [0, 0],
        to: [0, 0],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }

    if (this.previewCircle.parent !== hudLayer) hudLayer.addChild(this.previewCircle);
    if (this.previewExt1Line.parent !== hudLayer) hudLayer.addChild(this.previewExt1Line);
    if (this.previewExt2Line.parent !== hudLayer) hudLayer.addChild(this.previewExt2Line);
  }

  _syncExtensionGuide(lineItem, ext, style) {
    if (!lineItem) return;
    if (!ext?.from || !ext?.to || ext.from.getDistance(ext.to) < 1e-4) {
      lineItem.visible = false;
      return;
    }
    lineItem.visible = true;
    lineItem.segments[0].point.set(ext.from.x, ext.from.y);
    lineItem.segments[1].point.set(ext.to.x, ext.to.y);
    lineItem.strokeColor = style.color;
    lineItem.strokeWidth = style.strokeWidth;
    lineItem.dashArray = style.dashArray;
    lineItem.opacity = style.opacity;
  }

  syncPickMarker(point, isSecond = false) {
    this.hideCirclePreview();
    if (isSecond) {
      this.constraintRenderer.clearAnchorMarker();
      this.constraintRenderer.syncSecondaryMarker(point, 'tangent');
    } else {
      this.constraintRenderer.clearSecondaryMarker();
      this.constraintRenderer.syncAnchorMarker(point, 'tangent');
    }
  }

  syncSolution(solution, style) {
    this._ensureItems();
    if (!solution) {
      this.hideCirclePreview();
      this.constraintRenderer.clearAll();
      return;
    }

    const { center, radius, tan1, tan2, ext1, ext2 } = solution;
    this.previewCircle.visible = true;
    this.previewCircle.segments.forEach((seg, idx) => {
      const u = this._unitCircleSegments[idx];
      seg.point.set(center.x + u.px * radius, center.y + u.py * radius);
      seg.handleIn.set(u.ix * radius, u.iy * radius);
      seg.handleOut.set(u.ox * radius, u.oy * radius);
    });
    this.previewCircle.strokeColor = style.color;
    this.previewCircle.strokeWidth = style.strokeWidth;
    this.previewCircle.dashArray = style.dashArray;
    this.previewCircle.opacity = style.opacity;

    this._syncExtensionGuide(this.previewExt1Line, ext1, style);
    this._syncExtensionGuide(this.previewExt2Line, ext2, style);
    this.constraintRenderer.syncAnchorMarker(tan1, 'tangent');
    this.constraintRenderer.syncSecondaryMarker(tan2, 'tangent');

    if (this.previewExt1Line.visible) this.previewExt1Line.bringToFront();
    if (this.previewExt2Line.visible) this.previewExt2Line.bringToFront();
    this.previewCircle.bringToFront();
    this.getHudLayer()?.bringToFront();
  }

  hideCirclePreview() {
    if (this.previewCircle) this.previewCircle.visible = false;
    if (this.previewExt1Line) this.previewExt1Line.visible = false;
    if (this.previewExt2Line) this.previewExt2Line.visible = false;
  }

  clearAll() {
    if (this.previewCircle) {
      this.previewCircle.remove();
      this.previewCircle = null;
    }
    if (this.previewExt1Line) {
      this.previewExt1Line.remove();
      this.previewExt1Line = null;
    }
    if (this.previewExt2Line) {
      this.previewExt2Line.remove();
      this.previewExt2Line = null;
    }
    this._unitCircleSegments = null;
    this.constraintRenderer.clearAll();
  }
}