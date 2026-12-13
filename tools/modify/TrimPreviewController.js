/**
 * tools/modify/TrimPreviewController.js
 * Controlador visual de previsualización en vivo (hover, recuadro y extensión con Shift)
 * en hudLayer para la herramienta Trim.
 */

import { CAD_THEME } from '../../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import {
  resolveExtendPreviewStyle,
  computeBezierExtensionSegment,
  computeArcExtensionByDistance,
  buildArcExtensionPreviewGeometry,
  computeEllipticalArcExtensionByDistance,
  buildEllipticalArcExtensionPreviewGeometry
} from '../../services/engines/ExtendMath.js';

export class TrimPreviewController {
  constructor(tool) {
    this.tool = tool;
    this.trimPreviewGroup = null;
  }

  get paper() {
    return this.tool.paper;
  }

  get service() {
    return this.tool.service;
  }

  get runtime() {
    return this.tool.runtime;
  }

  clear() {
    if (this.trimPreviewGroup) {
      this.trimPreviewGroup.remove();
      this.trimPreviewGroup = null;
    }
    this.runtime?.hud?.renderSnapMarker?.(null, 'none');
  }

  _isItemSelected(item) {
    if (!item) return false;
    return (this.service.selectedEntities || []).some((entry) => BaseEntity.toPaperItem(entry) === item);
  }

  _appendPreviewEntriesToGroup(group, entries) {
    const baseStyle = this.tool.resolvePreviewStyle();
    const selMult = CAD_THEME.selection?.line?.widthMultiplier || 1.5;
    const selColor = CAD_THEME.selection?.line?.strokeColor || '#88ff00';

    entries.forEach(({ targetItem, discardedPaths }) => {
      if (!targetItem || !Array.isArray(discardedPaths) || discardedPaths.length === 0) return;

      const isSelected = this._isItemSelected(targetItem);
      const resolved = resolveExtendPreviewStyle(baseStyle, targetItem, {
        propertyManager: this.service?.propertyManager || this.runtime?.propertyManager,
        layerManager: this.runtime.layerManager,
        defaultLayerId: DEFAULT_LAYER_ID
      });

      const strokeColor = isSelected ? selColor : resolved.color;
      const strokeWidth = baseStyle.strokeWidth ?? resolved.strokeWidth ?? 1;
      const entityWidth = Number(targetItem.data?.origStrokeWidth ?? targetItem.strokeWidth) || 1;
      const maskWidth = Math.max(entityWidth, entityWidth * selMult, Number(targetItem.strokeWidth) || 0, strokeWidth) + 2;

      discardedPaths.forEach((segPath) => {
        if (!segPath) return;

        const maskPath = segPath.clone({ insert: false });
        maskPath.strokeColor = CAD_THEME.canvas.backgroundColor;
        maskPath.strokeWidth = maskWidth;
        maskPath.dashArray = null;
        maskPath.opacity = 1;
        maskPath.guide = true;
        group.addChild(maskPath);

        segPath.strokeColor = strokeColor;
        segPath.strokeWidth = strokeWidth;
        segPath.dashArray = resolved.dashArray;
        segPath.opacity = resolved.opacity;
        segPath.guide = true;
        group.addChild(segPath);
      });
    });
  }

  updateShiftExtendHoverPreview(cursorPoint, candidate) {
    this.clear();
    if (!candidate || !cursorPoint) return;

    const { targetPath, extendInfo, solution } = candidate;
    const baseStyle = this.tool.resolvePreviewStyle();
    const resolved = resolveExtendPreviewStyle(baseStyle, targetPath, {
      propertyManager: this.service?.propertyManager || this.runtime?.propertyManager,
      layerManager: this.runtime.layerManager,
      defaultLayerId: DEFAULT_LAYER_ID
    });

    const hudLayer = this.tool.getHudLayer();
    const p = this.paper;
    const group = new p.Group({ guide: true, data: { isAuxiliary: true }, insert: false });

    let previewPath = null;
    if (extendInfo.isEllipticalArc) {
      const nextState = computeEllipticalArcExtensionByDistance(extendInfo, solution.distance);
      const { segments } = buildEllipticalArcExtensionPreviewGeometry(p, extendInfo, nextState);
      previewPath = new p.Path({ segments, closed: false, guide: true, insert: false });
    } else if (extendInfo.isArc) {
      const nextState = computeArcExtensionByDistance(extendInfo, solution.distance);
      const { segments } = buildArcExtensionPreviewGeometry(p, extendInfo, nextState);
      previewPath = new p.Path({ segments, closed: false, guide: true, insert: false });
    } else if (extendInfo.isBezier && !extendInfo.isSingular && typeof solution.bezierK === 'number') {
      const bezSeg = computeBezierExtensionSegment(extendInfo.initialControls, extendInfo.isStart, solution.bezierK);
      previewPath = new p.Path({
        segments: [
          new p.Segment(new p.Point(bezSeg.startPt.x, bezSeg.startPt.y), null, new p.Point(bezSeg.handleOut.x, bezSeg.handleOut.y)),
          new p.Segment(solution.point.clone(), new p.Point(bezSeg.handleIn.x, bezSeg.handleIn.y), null)
        ],
        closed: false,
        guide: true,
        insert: false
      });
    } else {
      const anchorPt = extendInfo.isStart ? extendInfo.startPt : extendInfo.endPt;
      previewPath = new p.Path.Line({ from: anchorPt, to: solution.point, guide: true, insert: false });
    }

    if (previewPath) {
      previewPath.strokeColor = resolved.color;
      previewPath.strokeWidth = resolved.strokeWidth;
      previewPath.dashArray = resolved.dashArray;
      previewPath.opacity = resolved.opacity;
      group.addChild(previewPath);
    }

    hudLayer.addChild(group);
    this.trimPreviewGroup = group;
    this.runtime?.hud?.renderSnapMarker?.(solution.point, 'intersection');
  }

  updateTrimHoverPreview(previewData) {
    this.clear();
    if (!previewData?.discardedPaths?.length) return;

    const hudLayer = this.tool.getHudLayer();
    const p = this.paper;
    const group = new p.Group({ guide: true, data: { isAuxiliary: true }, insert: false });
    this._appendPreviewEntriesToGroup(group, [previewData]);
    hudLayer.addChild(group);
    this.trimPreviewGroup = group;
  }

  updateTrimBoxPreview(entries) {
    this.clear();
    if (!entries || entries.length === 0) return;

    const hudLayer = this.tool.getHudLayer();
    const group = new this.paper.Group({ guide: true, data: { isAuxiliary: true }, insert: false });
    this._appendPreviewEntriesToGroup(group, entries);
    hudLayer.addChild(group);
    this.trimPreviewGroup = group;
  }
}