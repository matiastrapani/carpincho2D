/**
 * tools/transform/Scale1DGeometryHelper.js - Adaptador 1D sobre el motor ortogonal ScaleNUGeometryHelper (factor2 = 1)
 */

import { ScaleNUGeometryHelper } from './ScaleNUGeometryHelper.js';

const MIN_SCALE_ABS = 1e-6;
const MIN_AXIS_LENGTH = 1e-6;

export class Scale1DGeometryHelper {
  static isValidFactor(factor) {
    return Number.isFinite(factor) && Math.abs(factor) >= MIN_SCALE_ABS;
  }

  static createAxisSpec(basePoint, refPoint) {
    if (!basePoint || !refPoint) return null;
    const dx = refPoint.x - basePoint.x;
    const dy = refPoint.y - basePoint.y;
    const refLength = Math.hypot(dx, dy);
    if (!Number.isFinite(refLength) || refLength < MIN_AXIS_LENGTH) return null;
    return {
      origin: basePoint.clone(),
      ux: dx / refLength,
      uy: dy / refLength,
      refLength
    };
  }

  static toFrame(axisSpec) {
    if (!axisSpec) return null;
    return {
      origin: axisSpec.origin,
      ux: axisSpec.ux,
      uy: axisSpec.uy,
      vx: -axisSpec.uy,
      vy: axisSpec.ux,
      refLength1: axisSpec.refLength
    };
  }

  static projectOntoAxis(pt, axisSpec, PointCtor = null) {
    if (!pt || !axisSpec) return pt;
    const Ctor = PointCtor || pt.constructor;
    const vx = pt.x - axisSpec.origin.x;
    const vy = pt.y - axisSpec.origin.y;
    const signedDist = vx * axisSpec.ux + vy * axisSpec.uy;
    return new Ctor(
      axisSpec.origin.x + signedDist * axisSpec.ux,
      axisSpec.origin.y + signedDist * axisSpec.uy
    );
  }

  static computeFactorFromPoint(destPt, axisSpec) {
    if (!destPt || !axisSpec || axisSpec.refLength < MIN_AXIS_LENGTH) return null;
    const vx = destPt.x - axisSpec.origin.x;
    const vy = destPt.y - axisSpec.origin.y;
    const signedDist = vx * axisSpec.ux + vy * axisSpec.uy;
    const factor = signedDist / axisSpec.refLength;
    return Scale1DGeometryHelper.isValidFactor(factor) ? factor : null;
  }

  static scalePoint1D(pt, factor, axisSpec, PointCtor = null) {
    return ScaleNUGeometryHelper.scalePointNU(pt, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), PointCtor);
  }

  static scaleVector1D(vec, factor, axisSpec, PointCtor = null) {
    return ScaleNUGeometryHelper.scaleVectorNU(vec, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), PointCtor);
  }

  static buildPaperAffineMatrix1D(paperInst, factor, axisSpec) {
    return ScaleNUGeometryHelper.buildPaperAffineMatrixNU(paperInst, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec));
  }

  static solveTransformedEllipse(rx, ry, rotationDeg, factor, axisSpec) {
    return ScaleNUGeometryHelper.solveTransformedEllipseNU(rx, ry, rotationDeg, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec));
  }

  static scalePaperItem1DInPlace(paperItem, factor, axisSpec, paperInst = null) {
    ScaleNUGeometryHelper.scalePaperItemNUInPlace(paperItem, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), paperInst);
  }

  static _copyVisualStyle(sourceItem, targetItem) {
    if (!sourceItem || !targetItem) return;
    if (sourceItem.strokeColor) targetItem.strokeColor = sourceItem.strokeColor.clone();
    if (sourceItem.fillColor) targetItem.fillColor = sourceItem.fillColor.clone();
    if (Number.isFinite(sourceItem.strokeWidth)) targetItem.strokeWidth = sourceItem.strokeWidth;
    if (Array.isArray(sourceItem.dashArray)) targetItem.dashArray = [...sourceItem.dashArray];
    if (Number.isFinite(sourceItem.opacity)) targetItem.opacity = sourceItem.opacity;
    if (sourceItem.data && targetItem.data) {
      targetItem.data.isDynamicStroke = sourceItem.data.isDynamicStroke !== false;
      targetItem.data.baseStrokeWidth = sourceItem.data.baseStrokeWidth ?? 1;
      targetItem.data.origStrokeColor = sourceItem.data.origStrokeColor ?? targetItem.strokeColor;
      targetItem.data.origFillColor = sourceItem.data.origFillColor ?? targetItem.fillColor;
      targetItem.data.origStrokeWidth = sourceItem.data.origStrokeWidth ?? targetItem.strokeWidth;
    }
  }

  static promoteConicToEllipseEntity(domain, paperItem, factor, axisSpec, paperInst, name = null) {
    return ScaleNUGeometryHelper.promoteConicToEllipseEntityNU(
      domain, paperItem, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), paperInst, name
    );
  }

  static scaleEntity1D(domain, paperItem, factor, axisSpec, paperInst = null) {
    ScaleNUGeometryHelper.scaleEntityNU(domain, paperItem, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), paperInst);
  }

  static scaleSubElements1D(subElementTargets, factor, axisSpec, paperInst = null) {
    ScaleNUGeometryHelper.scaleSubElementsNU(subElementTargets, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), paperInst);
  }

  static scaleParametricGrips1D(parametricGripTargets, factor, axisSpec, paperInst = null) {
    ScaleNUGeometryHelper.scaleParametricGripsNU(parametricGripTargets, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), paperInst);
  }

  static syncPreviewGhosts1D(copyPreviewItems, factor, axisSpec, paperInst = null) {
    ScaleNUGeometryHelper.syncPreviewGhostsNU(copyPreviewItems, factor, 1, Scale1DGeometryHelper.toFrame(axisSpec), paperInst);
  }
}
