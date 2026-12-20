/**
 * tools/modify/TrimPreviewController.js
 * Controlador visual de previsualización en vivo (hover, recuadro y extensión con Shift)
 * en hudLayer para la herramienta Trim.
 */

import { CAD_THEME } from '../../../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import {
  resolveExtendPreviewStyle,
  computeBezierExtensionSegment,
  computeArcExtensionByDistance,
  buildArcExtensionPreviewGeometry,
  computeEllipticalArcExtensionByDistance,
  buildEllipticalArcExtensionPreviewGeometry
} from '../../../services/engines/modify/ExtendMath.js';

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

  _resolveEntityStrokeWidths(targetItem, selMult) {
    const propertyManager = this.service?.propertyManager || this.runtime?.propertyManager;
    const zoom = this.paper?.view?.zoom || 1;
    const effectiveBaseWidth = propertyManager
      ? propertyManager.getResolvedStrokeWidth(targetItem)
      : (targetItem?.data?.baseStrokeWidth !== undefined ? targetItem.data.baseStrokeWidth : 0);
    const normalWidth = effectiveBaseWidth === 0 ? (1 / zoom) : effectiveBaseWidth;
    const highlightWidth = effectiveBaseWidth === 0
      ? (1 * selMult) / zoom
      : effectiveBaseWidth * selMult;

    return { zoom, normalWidth, highlightWidth };
  }

  _appendPreviewEntriesToGroup(group, entries) {
    const baseStyle = this.tool.resolvePreviewStyle();
    const selMult = CAD_THEME.selection?.line?.widthMultiplier || 1.5;
    const selColor = CAD_THEME.selection?.line?.strokeColor || '#88ff00';

    entries.forEach(({ targetItem, discardedPaths }) => {
      if (!targetItem || !Array.isArray(discardedPaths) || discardedPaths.length === 0) return;

      const isSelected = this._isItemSelected(targetItem);
      const isHovered = BaseEntity.toPaperItem(this.service.hoveredEntity) === targetItem;
      const resolved = resolveExtendPreviewStyle(baseStyle, targetItem, {
        propertyManager: this.service?.propertyManager || this.runtime?.propertyManager,
        layerManager: this.runtime.layerManager,
        defaultLayerId: DEFAULT_LAYER_ID
      });

      const strokeColor = isSelected ? selColor : resolved.color;
      const strokeWidth = baseStyle.strokeWidth ?? resolved.strokeWidth ?? 1;
      const { zoom, normalWidth, highlightWidth } = this._resolveEntityStrokeWidths(targetItem, selMult);
      const visibleWidth = (isSelected || isHovered) ? highlightWidth : normalWidth;
      const maskWidth = Math.max(visibleWidth, strokeWidth) + (2 / zoom);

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

  updateSplitHoverPreview(splitHoverInfo) {
    this.clear();
    const targetItem = splitHoverInfo?.targetItem;
    const cutPoints = splitHoverInfo?.cutPoints;
    if (!targetItem || !targetItem.parent || targetItem.visible === false) return;
    if (targetItem.data?.isPointEntity) return;
    if (!Array.isArray(cutPoints) || cutPoints.length === 0) return;

    const p = this.paper;
    if (!p) return;

    const hudLayer = this.tool.getHudLayer();
    if (!hudLayer) return;

    const isSelected = this._isItemSelected(targetItem) ||
      (this.service.trimCuttingBoundaries || []).some((entry) => BaseEntity.toPaperItem(entry) === targetItem);

    const baseStyle = this.tool.resolvePreviewStyle();
    const resolved = resolveExtendPreviewStyle(baseStyle, targetItem, {
      propertyManager: this.service?.propertyManager || this.runtime?.propertyManager,
      layerManager: this.runtime.layerManager,
      defaultLayerId: DEFAULT_LAYER_ID
    });

    const isCircle = Boolean(targetItem.data?.isCircleEntity);
    const selStyle = isCircle
      ? (CAD_THEME.selection?.circle || CAD_THEME.selection?.line || {})
      : (CAD_THEME.selection?.line || {});
    const selMult = selStyle.widthMultiplier || 1.5;
    const selColor = selStyle.strokeColor || '#88ff00';

    const { zoom, normalWidth, highlightWidth } = this._resolveEntityStrokeWidths(targetItem, selMult);

    const strokeColor = isSelected ? resolved.color : selColor;
    const strokeWidth = isSelected ? normalWidth : highlightWidth;
    const maskWidth = Math.max(highlightWidth, strokeWidth) + (2 / zoom);

    const nodeTheme = CAD_THEME.node || {};
    const selNodeTheme = CAD_THEME.selection?.node || {};
    const ptRadius = (isSelected
      ? (nodeTheme.normalRadiusPx || 3.5)
      : (selNodeTheme.selectedRadiusPx || nodeTheme.selectedRadiusPx || 4.0)) / zoom;
    const ptFillColor = isSelected
      ? (nodeTheme.defaultFillColor || CAD_THEME.canvas.backgroundColor)
      : (selNodeTheme.fillColor || nodeTheme.defaultFillColor || CAD_THEME.canvas.backgroundColor);
    const ptStrokeColor = isSelected
      ? (resolved.color || nodeTheme.defaultStrokeColor)
      : (selNodeTheme.strokeColor || CAD_THEME.selection?.strokeColor || '#88ff00');
    const ptStrokeWidth = (isSelected
      ? (nodeTheme.strokeWidthPx || 1.0)
      : (selNodeTheme.selectedWidthPx || nodeTheme.selectedStrokeWidthPx || 2.0)) / zoom;

    const group = new p.Group({ guide: true, data: { isAuxiliary: true }, insert: false });

    if (isSelected) {
      const maskPath = targetItem.clone({ insert: false });
      maskPath.data = { isAuxiliary: true };
      maskPath.guide = true;
      maskPath.fillColor = null;
      maskPath.strokeColor = CAD_THEME.canvas.backgroundColor;
      maskPath.strokeWidth = maskWidth;
      maskPath.dashArray = null;
      maskPath.opacity = 1;
      group.addChild(maskPath);
    }

    const previewEntity = targetItem.clone({ insert: false });
    previewEntity.data = { isAuxiliary: true };
    previewEntity.guide = true;
    previewEntity.fillColor = null;
    previewEntity.strokeColor = strokeColor;
    previewEntity.strokeWidth = strokeWidth;
    previewEntity.dashArray = null;
    previewEntity.opacity = 1.0;
    group.addChild(previewEntity);

    cutPoints.forEach((pt) => {
      if (!pt) return;
      group.addChild(new p.Path.Circle({
        center: pt,
        radius: ptRadius,
        fillColor: ptFillColor,
        strokeColor: ptStrokeColor,
        strokeWidth: ptStrokeWidth,
        data: { isAuxiliary: true },
        guide: true,
        insert: false
      }));
    });

    hudLayer.addChild(group);
    this.trimPreviewGroup = group;
  }

  updateSplitPointMarkers(points = []) {
    if (this.trimPreviewGroup) {
      this.trimPreviewGroup.remove();
      this.trimPreviewGroup = null;
    }
    if (!Array.isArray(points) || points.length === 0) return;

    const p = this.paper;
    if (!p) return;
    const hudLayer = this.tool.getHudLayer();
    if (!hudLayer) return;

    const zoom = p.view?.zoom || 1;
    const nodeTheme = CAD_THEME.node || {};
    const selTheme = CAD_THEME.selection?.node || {};
    const radius = (selTheme.selectedRadiusPx || nodeTheme.selectedRadiusPx || 4.0) / zoom;
    const fillColor = selTheme.fillColor || nodeTheme.defaultFillColor || CAD_THEME.canvas.backgroundColor;
    const strokeColor = selTheme.strokeColor || CAD_THEME.selection?.strokeColor || '#88ff00';
    const strokeWidth = (selTheme.selectedWidthPx || nodeTheme.selectedStrokeWidthPx || 2.0) / zoom;

    const group = new p.Group({ guide: true, data: { isAuxiliary: true }, insert: false });

    points.forEach((pt) => {
      if (!pt) return;
      group.addChild(new p.Path.Circle({
        center: pt,
        radius,
        fillColor,
        strokeColor,
        strokeWidth,
        data: { isAuxiliary: true },
        guide: true,
        insert: false
      }));
    });

    hudLayer.addChild(group);
    this.trimPreviewGroup = group;
  }
}