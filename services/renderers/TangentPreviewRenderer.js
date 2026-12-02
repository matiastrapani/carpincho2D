/**
 * services/renderers/TangentPreviewRenderer.js - Renderizado auxiliar en hudLayer para líneas tangentes
 */
import { SnapMarkerRenderer } from './SnapMarkerRenderer.js';

export class TangentPreviewRenderer {
  constructor(paperLib, getHudLayer) {
    if (!paperLib || typeof getHudLayer !== 'function') {
      throw new Error('TangentPreviewRenderer requiere paperLib y getHudLayer.');
    }
    this.paper = paperLib;
    this.getHudLayer = getHudLayer;
    this.tangentMarkerGroup = null;
    this.altPreviewGroup = null;
  }

  syncTangentMarker(point) {
    if (!point) {
      this.clearTangentMarker();
      return;
    }

    const hudLayer = this.getHudLayer();
    if (!hudLayer) return;

    if (!this.tangentMarkerGroup) {
      this.tangentMarkerGroup = new this.paper.Group({
        name: 'tangentStartMarkerGroup',
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
    } else {
      this.tangentMarkerGroup.removeChildren();
    }

    if (this.tangentMarkerGroup.parent !== hudLayer) {
      hudLayer.addChild(this.tangentMarkerGroup);
    }

    SnapMarkerRenderer.render(this.tangentMarkerGroup, point, 'tangent', this.paper.view.zoom || 1, this.paper);
    this.tangentMarkerGroup.bringToFront();
    hudLayer.bringToFront();
  }

  syncAlternatives(alternatives, endPt, style, activeLine = null) {
    if (!alternatives || alternatives.length === 0 || !endPt) {
      this.clearAlternatives();
      return;
    }

    const hudLayer = this.getHudLayer();
    if (!hudLayer) return;
    const zoom = this.paper.view?.zoom || 1;

    if (!this.altPreviewGroup) {
      this.altPreviewGroup = new this.paper.Group({
        name: 'tangentAltPreviewGroup',
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
    } else {
      this.altPreviewGroup.removeChildren();
    }

    if (this.altPreviewGroup.parent !== hudLayer) {
      hudLayer.addChild(this.altPreviewGroup);
    }

    alternatives.forEach((altStartPt) => {
      const altLine = new this.paper.Path.Line({
        from: altStartPt,
        to: endPt,
        strokeColor: style.color,
        strokeWidth: style.strokeWidth,
        dashArray: style.dashArray,
        opacity: 0.5,
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
      this.altPreviewGroup.addChild(altLine);

      const dot = new this.paper.Path.Circle({
        center: altStartPt,
        radius: 3.5 / zoom,
        strokeColor: style.color,
        strokeWidth: style.strokeWidth,
        opacity: 0.5,
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
      this.altPreviewGroup.addChild(dot);
    });

    this.altPreviewGroup.bringToFront();
    if (activeLine) activeLine.bringToFront();
    if (this.tangentMarkerGroup) this.tangentMarkerGroup.bringToFront();
    hudLayer.bringToFront();
  }

  clearTangentMarker() {
    if (this.tangentMarkerGroup) {
      this.tangentMarkerGroup.remove();
      this.tangentMarkerGroup = null;
    }
  }

  clearAlternatives() {
    if (this.altPreviewGroup) {
      this.altPreviewGroup.remove();
      this.altPreviewGroup = null;
    }
  }

  clearAll() {
    this.clearAlternatives();
    this.clearTangentMarker();
  }
}