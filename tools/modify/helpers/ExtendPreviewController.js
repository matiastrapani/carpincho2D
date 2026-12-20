/**
 * tools/modify/ExtendPreviewController.js
 * Controlador visual de previsualización en vivo y etiquetas HUD para la herramienta Extend.
 */

import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import {
  resolveExtendPreviewStyle,
  buildArcExtensionPreviewGeometry,
  buildEllipticalArcExtensionPreviewGeometry
} from '../../../services/engines/modify/ExtendMath.js';

export class ExtendPreviewController {
  constructor(tool) {
    this.tool = tool;
    this.previewLine = null;
    this.projectionGuideLine = null;
  }

  get paper() {
    return this.tool.paper;
  }

  get runtime() {
    return this.tool.runtime;
  }

  clear() {
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
    if (this.projectionGuideLine) {
      this.projectionGuideLine.remove();
      this.projectionGuideLine = null;
    }
  }

  getPreviewLength() {
    return this.previewLine?.length || 0;
  }

  resolveEntityPreviewStyle(entity) {
    const baseStyle = this.tool.resolvePreviewStyle();
    return resolveExtendPreviewStyle(baseStyle, entity, {
      propertyManager: this.tool.service?.propertyManager || this.runtime?.propertyManager,
      layerManager: this.runtime.layerManager,
      defaultLayerId: DEFAULT_LAYER_ID
    });
  }

  syncProjectionGuide(snappedSolution) {
    if (!snappedSolution?.isVirtualProjection || !snappedSolution?.projectionFromPt) {
      if (this.projectionGuideLine) {
        this.projectionGuideLine.remove();
        this.projectionGuideLine = null;
      }
      return;
    }

    const hudLayer = this.tool.getHudLayer();
    const baseStyle = this.tool.resolvePreviewStyle();
    const fromPt = snappedSolution.projectionFromPt;
    const toPt = snappedSolution.point;
    const segments = Array.isArray(snappedSolution.projectionSegments) && snappedSolution.projectionSegments.length >= 2
      ? snappedSolution.projectionSegments.map((s) => s.clone())
      : [new this.paper.Segment(fromPt.clone()), new this.paper.Segment(toPt.clone())];

    if (!this.projectionGuideLine) {
      this.projectionGuideLine = new this.paper.Path({
        segments,
        closed: false,
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    } else {
      this.projectionGuideLine.closed = false;
      this.projectionGuideLine.segments = segments;
    }

    if (this.projectionGuideLine.parent !== hudLayer) {
      hudLayer.addChild(this.projectionGuideLine);
    }

    this.projectionGuideLine.visible = true;
    this.projectionGuideLine.strokeColor = baseStyle.color;
    this.projectionGuideLine.strokeWidth = baseStyle.strokeWidth;
    this.projectionGuideLine.dashArray = baseStyle.dashArray;
    this.projectionGuideLine.opacity = Math.min(baseStyle.opacity ?? 0.65, 0.45);
  }

  _ensurePreviewLine(anchorPt, tipPt) {
    const hudLayer = this.tool.getHudLayer();
    if (!this.previewLine) {
      this.previewLine = new this.paper.Path({
        segments: [
          new this.paper.Segment(anchorPt.clone()),
          new this.paper.Segment(tipPt.clone())
        ],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }
    if (this.previewLine.parent !== hudLayer) {
      hudLayer.addChild(this.previewLine);
    }
    return this.previewLine;
  }

  _applyPreviewLineStyle(style, strokeCap = 'butt') {
    if (!this.previewLine) return;
    this.previewLine.visible = true;
    this.previewLine.strokeCap = strokeCap;
    this.previewLine.strokeColor = style.color;
    this.previewLine.strokeWidth = style.strokeWidth;
    this.previewLine.dashArray = style.dashArray;
    this.previewLine.opacity = style.opacity;
  }

  syncPathPreview(targetPath, anchorPt, tipPt, bezierSeg = null, cycleSuffix = '') {
    const style = this.resolveEntityPreviewStyle(targetPath);
    const line = this._ensurePreviewLine(anchorPt, tipPt);
    line.closed = false;

    if (line.segments.length !== 2) {
      line.segments = [
        new this.paper.Segment(anchorPt.clone()),
        new this.paper.Segment(tipPt.clone())
      ];
    }

    const seg0 = line.segments[0];
    const seg1 = line.segments[1];

    if (bezierSeg) {
      seg0.point.set(bezierSeg.startPt.x, bezierSeg.startPt.y);
      seg0.handleIn.set(0, 0);
      seg0.handleOut.set(bezierSeg.handleOut.x, bezierSeg.handleOut.y);

      seg1.point.set(bezierSeg.endPt.x, bezierSeg.endPt.y);
      seg1.handleIn.set(bezierSeg.handleIn.x, bezierSeg.handleIn.y);
      seg1.handleOut.set(0, 0);
    } else {
      seg0.point.set(anchorPt.x, anchorPt.y);
      seg0.handleIn.set(0, 0);
      seg0.handleOut.set(0, 0);

      seg1.point.set(tipPt.x, tipPt.y);
      seg1.handleIn.set(0, 0);
      seg1.handleOut.set(0, 0);
    }

    this._applyPreviewLineStyle(style, targetPath?.strokeCap || 'butt');

    const length = line.length || anchorPt.getDistance(tipPt);
    this.runtime.hud.updateHUD(tipPt);
    this.runtime.hud.updateFeedbackLabels(anchorPt, tipPt, {
      force: true,
      primaryLabel: 'L',
      primaryText: `L: ${length.toFixed(2)}${cycleSuffix}`,
      color: style.color
    });
    return length;
  }

  syncEllipticalArcPreview(extendData, nextState, snappedSolution, cycleSuffix = '') {
    const { isStart, path, startPt, endPt } = extendData;
    const anchorPt = isStart ? startPt : endPt;

    if (nextState.deltaDeg <= 1e-4) {
      this.clear();
      if (!snappedSolution) this.runtime?.hud?.renderSnapMarker?.(null, 'none');
      this.runtime.hud.hideFeedbackLabels();
      this.runtime.hud.updateHUD(anchorPt);
      return 0;
    }

    const { tipPt, segSweep, segments } = buildEllipticalArcExtensionPreviewGeometry(this.paper, extendData, nextState);
    if (!snappedSolution) {
      this.runtime?.hud?.renderSnapMarker?.(nextState.closesToEllipse ? tipPt : null, nextState.closesToEllipse ? 'intersection' : 'none');
    }

    const style = this.resolveEntityPreviewStyle(path);
    const line = this._ensurePreviewLine(anchorPt, tipPt);
    line.closed = false;
    line.segments = segments;
    this._applyPreviewLineStyle(style, path.strokeCap || 'butt');

    this.runtime.hud.updateHUD(tipPt);
    this.runtime.hud.updateFeedbackLabels(anchorPt, tipPt, {
      force: true,
      primaryLabel: 'L',
      primaryText: `L: ${nextState.arcDeltaLength.toFixed(2)}${cycleSuffix}`,
      secondaryLabel: 'Áng',
      secondaryValue: `${segSweep.toFixed(1)}°`,
      color: style.color
    });
    return nextState.arcDeltaLength;
  }

  syncArcPreview(extendData, nextState, snappedSolution, cycleSuffix = '') {
    const { isStart, path, startPt, endPt } = extendData;
    const anchorPt = isStart ? startPt : endPt;

    if (nextState.deltaDeg <= 1e-4) {
      this.clear();
      if (!snappedSolution) this.runtime?.hud?.renderSnapMarker?.(null, 'none');
      this.runtime.hud.hideFeedbackLabels();
      this.runtime.hud.updateHUD(anchorPt);
      return 0;
    }

    const { tipPt, segSweep, segments } = buildArcExtensionPreviewGeometry(this.paper, extendData, nextState);
    if (!snappedSolution) {
      this.runtime?.hud?.renderSnapMarker?.(nextState.closesToCircle ? tipPt : null, nextState.closesToCircle ? 'intersection' : 'none');
    }

    const style = this.resolveEntityPreviewStyle(path);
    const line = this._ensurePreviewLine(anchorPt, tipPt);
    line.closed = false;
    line.segments = segments;
    this._applyPreviewLineStyle(style, path.strokeCap || 'butt');

    this.runtime.hud.updateHUD(tipPt);
    this.runtime.hud.updateFeedbackLabels(anchorPt, tipPt, {
      force: true,
      primaryLabel: 'L',
      primaryText: `L: ${nextState.arcDeltaLength.toFixed(2)}${cycleSuffix}`,
      secondaryLabel: 'Áng',
      secondaryValue: `${segSweep.toFixed(1)}°`,
      color: style.color
    });
    return nextState.arcDeltaLength;
  }
}