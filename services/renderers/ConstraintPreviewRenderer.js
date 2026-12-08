/**
 * services/renderers/ConstraintPreviewRenderer.js - Renderizado auxiliar en hudLayer para líneas restringidas (tangente/perpendicular)
 */
import { SnapMarkerRenderer } from './SnapMarkerRenderer.js';

export class ConstraintPreviewRenderer {
  constructor(paperLib, getHudLayer) {
    if (!paperLib || typeof getHudLayer !== 'function') {
      throw new Error('ConstraintPreviewRenderer requiere paperLib y getHudLayer.');
    }
    this.paper = paperLib;
    this.getHudLayer = getHudLayer;
    this.anchorMarkerGroup = null;
    this.secondaryMarkerGroup = null;
    this.tertiaryMarkerGroup = null;
    this.altPreviewGroup = null;
  }

  _syncMarkerGroup(groupProp, groupName, point, markerType) {
    if (!point) {
      this._clearMarkerGroup(groupProp);
      return;
    }

    const hudLayer = this.getHudLayer();
    if (!hudLayer) return;

    if (!this[groupProp]) {
      this[groupProp] = new this.paper.Group({
        name: groupName,
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
    } else {
      this[groupProp].removeChildren();
    }

    if (this[groupProp].parent !== hudLayer) {
      hudLayer.addChild(this[groupProp]);
    }

    SnapMarkerRenderer.render(this[groupProp], point, markerType, this.paper.view.zoom || 1, this.paper);
    this[groupProp].bringToFront();
    hudLayer.bringToFront();
  }

  syncAnchorMarker(point, markerType = 'tangent') {
    this._syncMarkerGroup('anchorMarkerGroup', 'constraintAnchorMarkerGroup', point, markerType);
  }

  syncSecondaryMarker(point, markerType = 'tangent') {
    this._syncMarkerGroup('secondaryMarkerGroup', 'constraintSecondaryMarkerGroup', point, markerType);
  }

  syncTertiaryMarker(point, markerType = 'tangent') {
    this._syncMarkerGroup('tertiaryMarkerGroup', 'constraintTertiaryMarkerGroup', point, markerType);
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
        name: 'constraintAltPreviewGroup',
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

    alternatives.forEach((altItem) => {
      const isPair = altItem && typeof altItem === 'object' && altItem.start && altItem.end;
      const fromPt = isPair ? altItem.start : altItem;
      const toPt = isPair ? altItem.end : endPt;
      if (!fromPt || !toPt) return;

      const altLine = new this.paper.Path.Line({
        from: fromPt,
        to: toPt,
        strokeColor: style.color,
        strokeWidth: style.strokeWidth,
        dashArray: style.dashArray,
        opacity: 0.5,
        guide: true,
        insert: false,
        data: { isAuxiliary: true }
      });
      this.altPreviewGroup.addChild(altLine);

      const pointsToMark = isPair ? [fromPt, toPt] : [fromPt];
      pointsToMark.forEach((pt) => {
        const dot = new this.paper.Path.Circle({
          center: pt,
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
    });

    this.altPreviewGroup.bringToFront();
    if (activeLine) activeLine.bringToFront();
    if (this.anchorMarkerGroup) this.anchorMarkerGroup.bringToFront();
    if (this.secondaryMarkerGroup) this.secondaryMarkerGroup.bringToFront();
    if (this.tertiaryMarkerGroup) this.tertiaryMarkerGroup.bringToFront();
    hudLayer.bringToFront();
  }

  _clearMarkerGroup(groupProp) {
    if (this[groupProp]) {
      this[groupProp].remove();
      this[groupProp] = null;
    }
  }

  clearAnchorMarker() {
    this._clearMarkerGroup('anchorMarkerGroup');
  }

  clearSecondaryMarker() {
    this._clearMarkerGroup('secondaryMarkerGroup');
  }

  clearTertiaryMarker() {
    this._clearMarkerGroup('tertiaryMarkerGroup');
  }

  clearAlternatives() {
    if (this.altPreviewGroup) {
      this.altPreviewGroup.remove();
      this.altPreviewGroup = null;
    }
  }

  clearAll() {
    this.clearAlternatives();
    this.clearAnchorMarker();
    this.clearSecondaryMarker();
    this.clearTertiaryMarker();
  }
}
