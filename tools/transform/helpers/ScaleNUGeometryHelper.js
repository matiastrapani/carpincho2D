/**
 * tools/transform/ScaleNUGeometryHelper.js - Operaciones geométricas de escalado no uniforme 2D (ejes ortogonales u/v)
 */

import { EllipseEntity } from '../../../entities/EllipseEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import { LineEntity } from '../../../entities/LineEntity.js';
import { RectangleGeometryHelper } from '../../../entities/RectangleGeometryHelper.js';
import { Scale1DGeometryHelper } from './Scale1DGeometryHelper.js';

const MIN_SCALE_ABS = 1e-6;
const MIN_AXIS_LENGTH = 1e-6;
const MIN_PARAM_RADIUS = 0.001;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export class ScaleNUGeometryHelper {
  static isValidFactor(factor) {
    return Number.isFinite(factor) && Math.abs(factor) >= MIN_SCALE_ABS;
  }

  static createOrthogonalFrame(basePoint, refPoint1) {
    const primary = Scale1DGeometryHelper.createAxisSpec(basePoint, refPoint1);
    if (!primary) return null;
    return {
      origin: primary.origin.clone(),
      ux: primary.ux,
      uy: primary.uy,
      vx: -primary.uy,
      vy: primary.ux,
      refLength1: primary.refLength
    };
  }

  static getAxis1Spec(frame) {
    if (!frame) return null;
    return {
      origin: frame.origin,
      ux: frame.ux,
      uy: frame.uy,
      refLength: frame.refLength1
    };
  }

  static getAxis2Spec(frame, refLength2 = 1) {
    if (!frame) return null;
    return {
      origin: frame.origin,
      ux: frame.vx,
      uy: frame.vy,
      refLength: refLength2
    };
  }

  static projectOntoAxis1(pt, frame, PointCtor = null) {
    return Scale1DGeometryHelper.projectOntoAxis(pt, ScaleNUGeometryHelper.getAxis1Spec(frame), PointCtor);
  }

  static projectOntoAxis2(pt, frame, PointCtor = null) {
    return Scale1DGeometryHelper.projectOntoAxis(pt, ScaleNUGeometryHelper.getAxis2Spec(frame, 1), PointCtor);
  }

  static computeAxis2SignedDistance(pt, frame) {
    if (!pt || !frame) return 0;
    const dx = pt.x - frame.origin.x;
    const dy = pt.y - frame.origin.y;
    return dx * frame.vx + dy * frame.vy;
  }

  static scalePointNU(pt, factor1, factor2, frame, PointCtor = null) {
    if (!pt || !frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) {
      return pt;
    }
    const Ctor = PointCtor || pt.constructor;
    const dx = pt.x - frame.origin.x;
    const dy = pt.y - frame.origin.y;
    const u = dx * frame.ux + dy * frame.uy;
    const v = dx * frame.vx + dy * frame.vy;
    const su = u * factor1;
    const sv = v * factor2;
    return new Ctor(
      frame.origin.x + su * frame.ux + sv * frame.vx,
      frame.origin.y + su * frame.uy + sv * frame.vy
    );
  }

  static scaleVectorNU(vec, factor1, factor2, frame, PointCtor = null) {
    if (!vec || !frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) {
      return vec;
    }
    const Ctor = PointCtor || vec.constructor;
    const u = vec.x * frame.ux + vec.y * frame.uy;
    const v = vec.x * frame.vx + vec.y * frame.vy;
    const su = u * factor1;
    const sv = v * factor2;
    return new Ctor(
      su * frame.ux + sv * frame.vx,
      su * frame.uy + sv * frame.vy
    );
  }

  static buildPaperAffineMatrixNU(paperInst, factor1, factor2, frame) {
    if (!paperInst?.Matrix || !frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) {
      return null;
    }
    const { origin, ux, uy, vx, vy } = frame;
    const a = factor1 * ux * ux + factor2 * vx * vx;
    const b = factor1 * ux * uy + factor2 * vx * vy;
    const c = b;
    const d = factor1 * uy * uy + factor2 * vy * vy;
    const tx = origin.x - (a * origin.x + c * origin.y);
    const ty = origin.y - (b * origin.x + d * origin.y);
    return new paperInst.Matrix(a, b, c, d, tx, ty);
  }

  static solveTransformedEllipseNU(rx, ry, rotationDeg, factor1, factor2, frame) {
    const phi = rotationDeg * DEG_TO_RAD;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    const { ux, uy, vx, vy } = frame;

    const m00 = factor1 * ux * ux + factor2 * vx * vx;
    const m01 = factor1 * ux * uy + factor2 * vx * vy;
    const m10 = m01;
    const m11 = factor1 * uy * uy + factor2 * vy * vy;

    const a00 = m00 * (rx * cosP) + m01 * (rx * sinP);
    const a10 = m10 * (rx * cosP) + m11 * (rx * sinP);
    const a01 = m00 * (-ry * sinP) + m01 * (ry * cosP);
    const a11 = m10 * (-ry * sinP) + m11 * (ry * cosP);

    const g00 = a00 * a00 + a01 * a01;
    const g01 = a00 * a10 + a01 * a11;
    const g11 = a10 * a10 + a11 * a11;

    const trace = g00 + g11;
    const disc = Math.hypot(g00 - g11, 2 * g01);
    const lambda1 = Math.max(MIN_PARAM_RADIUS * MIN_PARAM_RADIUS, 0.5 * (trace + disc));
    const lambda2 = Math.max(MIN_PARAM_RADIUS * MIN_PARAM_RADIUS, 0.5 * (trace - disc));
    const nextRx = Math.sqrt(lambda1);
    const nextRy = Math.sqrt(lambda2);
    const rawRotDeg = 0.5 * Math.atan2(2 * g01, g00 - g11) * RAD_TO_DEG;
    const nextRotDeg = (((rawRotDeg % 360) + 360) % 360);

    return { radiusX: nextRx, radiusY: nextRy, rotationAngle: nextRotDeg };
  }

  static scalePaperItemNUInPlace(paperItem, factor1, factor2, frame, paperInst = null) {
    if (!paperItem || !frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) {
      return;
    }
    const Ctor = paperInst?.Point || paperItem.position?.constructor || null;

    if (Array.isArray(paperItem.segments) && paperItem.segments.length > 0) {
      paperItem.segments.forEach((seg) => {
        seg.point = ScaleNUGeometryHelper.scalePointNU(seg.point, factor1, factor2, frame, Ctor);
        if (seg.handleIn && !seg.handleIn.isZero()) {
          seg.handleIn = ScaleNUGeometryHelper.scaleVectorNU(seg.handleIn, factor1, factor2, frame, Ctor);
        }
        if (seg.handleOut && !seg.handleOut.isZero()) {
          seg.handleOut = ScaleNUGeometryHelper.scaleVectorNU(seg.handleOut, factor1, factor2, frame, Ctor);
        }
      });
      return;
    }

    if (paperInst?.CompoundPath && paperItem instanceof paperInst.CompoundPath && Array.isArray(paperItem.children)) {
      paperItem.children.forEach((child) => {
        ScaleNUGeometryHelper.scalePaperItemNUInPlace(child, factor1, factor2, frame, paperInst);
      });
      return;
    }

    if (paperInst) {
      const matrix = ScaleNUGeometryHelper.buildPaperAffineMatrixNU(paperInst, factor1, factor2, frame);
      if (matrix && typeof paperItem.transform === 'function') {
        paperItem.transform(matrix);
      }
    }
  }

  static isUniformIsoFactor(factor1, factor2) {
    return Math.abs(Math.abs(factor1) - Math.abs(factor2)) <= 1e-6;
  }

  static shouldDegradeRectangleNU(_domain, _factor1, _factor2, _frame) {
    return false;
  }

  static decomposeRectangleNU(domain, paperItem, factor1, factor2, frame, paperInst, baseName = null) {
    if (!domain || !frame || !paperInst || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) {
      return [];
    }
    const Ctor = paperInst.Point;
    const corners = domain.corners;
    if (!Array.isArray(corners) || corners.length < 4) return [];

    const srcItem = paperItem || domain.paperItem;
    const layerId = srcItem?.data?.layerId;
    const isDynamic = srcItem?.data?.isDynamicStroke !== false;
    const baseWidth = srcItem?.data?.baseStrokeWidth ?? 1;
    const cornerData = RectangleGeometryHelper.computeCornerArcData(corners, domain.cornerRadii, Ctor);
    const createdEntities = [];

    for (let i = 0; i < 4; i++) {
      const c = cornerData[i];
      const next = cornerData[(i + 1) % 4];

      // 1. Arco de esquina -> EllipticalArcEntity paramétrico
      if (c.radius > 1e-6) {
        const arcCenter = new Ctor(
          c.vertex.x + c.bisectorDir.x * (c.radius * Math.SQRT2),
          c.vertex.y + c.bisectorDir.y * (c.radius * Math.SQRT2)
        );
        const nextCenter = ScaleNUGeometryHelper.scalePointNU(arcCenter, factor1, factor2, frame, Ctor);
        const startPt = ScaleNUGeometryHelper.scalePointNU(c.entryPt, factor1, factor2, frame, Ctor);
        const midPt = ScaleNUGeometryHelper.scalePointNU(c.throughPt, factor1, factor2, frame, Ctor);
        const endPt = ScaleNUGeometryHelper.scalePointNU(c.exitPt, factor1, factor2, frame, Ctor);
        const solved = ScaleNUGeometryHelper.solveTransformedEllipseNU(
          c.radius,
          c.radius,
          0,
          factor1,
          factor2,
          frame
        );
        const nextStart = EllipticalArcEntity.parametricAngleOfPoint(
          nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, startPt
        );
        const nextMid = EllipticalArcEntity.parametricAngleOfPoint(
          nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, midPt
        );
        const nextEnd = EllipticalArcEntity.parametricAngleOfPoint(
          nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, endPt
        );
        const cwSweep = EllipticalArcEntity.computeSweep(nextStart, nextEnd, false);
        const cwMidOffset = EllipticalArcEntity.computeSweep(nextStart, nextMid, false);
        const nextAnti = cwMidOffset > cwSweep;

        const arcEnt = EllipticalArcEntity.create(
          nextCenter,
          solved.radiusX,
          solved.radiusY,
          solved.rotationAngle,
          nextStart,
          nextEnd,
          {
            paper: paperInst,
            anticlockwise: nextAnti,
            isDynamic,
            baseWidth,
            layerId,
            name: baseName ? `${baseName} (Arco ${i + 1})` : undefined
          }
        );
        if (arcEnt) {
          Scale1DGeometryHelper._copyVisualStyle(srcItem, arcEnt.paperItem);
          createdEntities.push(arcEnt);
        }
      }

      // 2. Tramo recto -> LineEntity
      if (next.entryPt.getDistance(c.exitPt) >= LineEntity.MIN_LENGTH) {
        const pFrom = ScaleNUGeometryHelper.scalePointNU(c.exitPt, factor1, factor2, frame, Ctor);
        const pTo = ScaleNUGeometryHelper.scalePointNU(next.entryPt, factor1, factor2, frame, Ctor);
        const lineEnt = LineEntity.create(pFrom, pTo, {
          paper: paperInst,
          isDynamic,
          baseWidth,
          layerId,
          name: baseName ? `${baseName} (Lado ${i + 1})` : undefined
        });
        if (lineEnt) {
          Scale1DGeometryHelper._copyVisualStyle(srcItem, lineEnt.paperItem);
          createdEntities.push(lineEnt);
        }
      }
    }

    return createdEntities;
  }

  static promoteConicToEllipseEntityNU(domain, paperItem, factor1, factor2, frame, paperInst, name = null) {
    if (!domain || !frame || !paperInst || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) {
      return null;
    }
    const Ctor = paperInst.Point;

    if (domain.type === 'circle' && domain.center) {
      const nextCenter = ScaleNUGeometryHelper.scalePointNU(domain.center, factor1, factor2, frame, Ctor);
      const solved = ScaleNUGeometryHelper.solveTransformedEllipseNU(
        domain.radius,
        domain.radius,
        0,
        factor1,
        factor2,
        frame
      );
      const created = EllipseEntity.create(nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, {
        paper: paperInst,
        name: name || domain.name
      });
      if (!created) return null;
      Scale1DGeometryHelper._copyVisualStyle(paperItem || domain.paperItem, created.paperItem);
      return created;
    }

    if (domain.type === 'arc' && domain.center) {
      const nextCenter = ScaleNUGeometryHelper.scalePointNU(domain.center, factor1, factor2, frame, Ctor);
      const startPt = ScaleNUGeometryHelper.scalePointNU(domain.startPoint, factor1, factor2, frame, Ctor);
      const midPt = ScaleNUGeometryHelper.scalePointNU(domain.midPoint, factor1, factor2, frame, Ctor);
      const endPt = ScaleNUGeometryHelper.scalePointNU(domain.endPoint, factor1, factor2, frame, Ctor);
      const solved = ScaleNUGeometryHelper.solveTransformedEllipseNU(
        domain.radius,
        domain.radius,
        0,
        factor1,
        factor2,
        frame
      );
      const nextStart = EllipticalArcEntity.parametricAngleOfPoint(
        nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, startPt
      );
      const nextMid = EllipticalArcEntity.parametricAngleOfPoint(
        nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, midPt
      );
      const nextEnd = EllipticalArcEntity.parametricAngleOfPoint(
        nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, endPt
      );
      const cwSweep = EllipticalArcEntity.computeSweep(nextStart, nextEnd, false);
      const cwMidOffset = EllipticalArcEntity.computeSweep(nextStart, nextMid, false);
      const nextAnti = cwMidOffset > cwSweep;

      const created = EllipticalArcEntity.create(
        nextCenter,
        solved.radiusX,
        solved.radiusY,
        solved.rotationAngle,
        nextStart,
        nextEnd,
        {
          paper: paperInst,
          anticlockwise: nextAnti,
          name: name || domain.name
        }
      );
      if (!created) return null;
      Scale1DGeometryHelper._copyVisualStyle(paperItem || domain.paperItem, created.paperItem);
      return created;
    }

    return null;
  }

  static scaleEntityNU(domain, paperItem, factor1, factor2, frame, paperInst = null) {
    if (!frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) return;
    const targetDomain = domain || paperItem?.data?.entity || null;
    const item = paperItem || targetDomain?.paperItem;
    const Ctor = paperInst?.Point || item?.position?.constructor || null;

    if (!targetDomain) {
      ScaleNUGeometryHelper.scalePaperItemNUInPlace(item, factor1, factor2, frame, paperInst);
      return;
    }

    if (targetDomain.type === 'circle' && targetDomain.center) {
      const nextCenter = ScaleNUGeometryHelper.scalePointNU(targetDomain.center, factor1, factor2, frame, Ctor);
      if (ScaleNUGeometryHelper.isUniformIsoFactor(factor1, factor2)) {
        targetDomain.center = nextCenter;
        targetDomain.radius = Math.max(MIN_PARAM_RADIUS, targetDomain.radius * Math.abs(factor1));
        return;
      }
      ScaleNUGeometryHelper.scalePaperItemNUInPlace(item, factor1, factor2, frame, paperInst);
      return;
    }

    if (targetDomain.type === 'arc' && targetDomain.center) {
      const nextCenter = ScaleNUGeometryHelper.scalePointNU(targetDomain.center, factor1, factor2, frame, Ctor);
      if (ScaleNUGeometryHelper.isUniformIsoFactor(factor1, factor2)) {
        const startPt = ScaleNUGeometryHelper.scalePointNU(targetDomain.startPoint, factor1, factor2, frame, Ctor);
        const midPt = ScaleNUGeometryHelper.scalePointNU(targetDomain.midPoint, factor1, factor2, frame, Ctor);
        const endPt = ScaleNUGeometryHelper.scalePointNU(targetDomain.endPoint, factor1, factor2, frame, Ctor);
        const nextRadius = Math.max(MIN_PARAM_RADIUS, targetDomain.radius * Math.abs(factor1));
        const nextStart = Math.atan2(startPt.y - nextCenter.y, startPt.x - nextCenter.x) * RAD_TO_DEG;
        const nextMid = Math.atan2(midPt.y - nextCenter.y, midPt.x - nextCenter.x) * RAD_TO_DEG;
        const nextEnd = Math.atan2(endPt.y - nextCenter.y, endPt.x - nextCenter.x) * RAD_TO_DEG;
        const normStart = ((nextStart % 360) + 360) % 360;
        const normMid = ((nextMid % 360) + 360) % 360;
        const normEnd = ((nextEnd % 360) + 360) % 360;
        const cwSweep = ((normEnd - normStart) % 360 + 360) % 360;
        const cwMidOffset = ((normMid - normStart) % 360 + 360) % 360;
        targetDomain.setArcParameters({
          center: nextCenter,
          radius: nextRadius,
          startAngle: nextStart,
          endAngle: nextEnd,
          anticlockwise: cwMidOffset > cwSweep
        });
        return;
      }
      ScaleNUGeometryHelper.scalePaperItemNUInPlace(item, factor1, factor2, frame, paperInst);
      return;
    }

    if (targetDomain.type === 'ellipse' && targetDomain.center) {
      const nextCenter = ScaleNUGeometryHelper.scalePointNU(targetDomain.center, factor1, factor2, frame, Ctor);
      const solved = ScaleNUGeometryHelper.solveTransformedEllipseNU(
        targetDomain.radiusX,
        targetDomain.radiusY,
        targetDomain.rotationAngle,
        factor1,
        factor2,
        frame
      );
      targetDomain.paperItem.data.centerPt = nextCenter;
      targetDomain.paperItem.data.radiusX = solved.radiusX;
      targetDomain.paperItem.data.radiusY = solved.radiusY;
      targetDomain.paperItem.data.rotationAngle = solved.rotationAngle;
      targetDomain._rebuildGeometry();
      return;
    }

    if (targetDomain.type === 'elliptical_arc' && targetDomain.center) {
      const nextCenter = ScaleNUGeometryHelper.scalePointNU(targetDomain.center, factor1, factor2, frame, Ctor);
      const startPt = ScaleNUGeometryHelper.scalePointNU(targetDomain.startPoint, factor1, factor2, frame, Ctor);
      const midPt = ScaleNUGeometryHelper.scalePointNU(targetDomain.midPoint, factor1, factor2, frame, Ctor);
      const endPt = ScaleNUGeometryHelper.scalePointNU(targetDomain.endPoint, factor1, factor2, frame, Ctor);
      const solved = ScaleNUGeometryHelper.solveTransformedEllipseNU(
        targetDomain.radiusX,
        targetDomain.radiusY,
        targetDomain.rotationAngle,
        factor1,
        factor2,
        frame
      );
      const nextStart = EllipticalArcEntity.parametricAngleOfPoint(
        nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, startPt
      );
      const nextMid = EllipticalArcEntity.parametricAngleOfPoint(
        nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, midPt
      );
      const nextEnd = EllipticalArcEntity.parametricAngleOfPoint(
        nextCenter, solved.radiusX, solved.radiusY, solved.rotationAngle, endPt
      );
      const cwSweep = EllipticalArcEntity.computeSweep(nextStart, nextEnd, false);
      const cwMidOffset = EllipticalArcEntity.computeSweep(nextStart, nextMid, false);
      const nextAnti = cwMidOffset > cwSweep;

      targetDomain.setEllipticalArcParameters({
        center: nextCenter,
        radiusX: solved.radiusX,
        radiusY: solved.radiusY,
        rotationAngle: solved.rotationAngle,
        startAngle: nextStart,
        endAngle: nextEnd,
        anticlockwise: nextAnti
      });
      return;
    }

    if (targetDomain.type === 'rectangle' && typeof targetDomain.scaleNU === 'function') {
      targetDomain.scaleNU(factor1, factor2, frame);
      return;
    }

    if (targetDomain.type === 'image' && item && paperInst) {
      const matrix = ScaleNUGeometryHelper.buildPaperAffineMatrixNU(paperInst, factor1, factor2, frame);
      if (matrix && typeof item.transform === 'function') {
        item.transform(matrix);
      }
      return;
    }

    if (targetDomain.type !== 'entity' && typeof targetDomain.scaleNU === 'function' && targetDomain.scaleNU !== Object.getPrototypeOf(Object.getPrototypeOf(targetDomain))?.scaleNU) {
      targetDomain.scaleNU(factor1, factor2, frame);
      return;
    }

    ScaleNUGeometryHelper.scalePaperItemNUInPlace(item, factor1, factor2, frame, paperInst);
  }

  static scaleSubElementsNU(subElementTargets, factor1, factor2, frame, paperInst = null) {
    if (!frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) return;
    const Ctor = paperInst?.Point || null;
    (subElementTargets || []).forEach((group) => {
      group.segments.forEach((s) => {
        const newPt = ScaleNUGeometryHelper.scalePointNU(s.initialPt, factor1, factor2, frame, Ctor);
        s.segment.point = newPt;
        const keepHandleInFixed = s.hasHandleOut && !s.hasHandleIn;
        const keepHandleOutFixed = s.hasHandleIn && !s.hasHandleOut;

        if (s.initialHandleIn && !s.initialHandleIn.isZero()) {
          s.segment.handleIn = keepHandleInFixed
            ? s.initialPt.add(s.initialHandleIn).subtract(newPt)
            : ScaleNUGeometryHelper.scaleVectorNU(s.initialHandleIn, factor1, factor2, frame, Ctor);
        }
        if (s.initialHandleOut && !s.initialHandleOut.isZero()) {
          s.segment.handleOut = keepHandleOutFixed
            ? s.initialPt.add(s.initialHandleOut).subtract(newPt)
            : ScaleNUGeometryHelper.scaleVectorNU(s.initialHandleOut, factor1, factor2, frame, Ctor);
        }
      });
      group.handles.forEach((h) => {
        const worldTip = h.segment.point.add(h.initialVector);
        const scaledTip = ScaleNUGeometryHelper.scalePointNU(worldTip, factor1, factor2, frame, Ctor);
        h.segment[h.handleType] = scaledTip.subtract(h.segment.point);
      });
    });
  }

  static scaleParametricGripsNU(parametricGripTargets, factor1, factor2, frame, paperInst = null) {
    if (!frame || !ScaleNUGeometryHelper.isValidFactor(factor1) || !ScaleNUGeometryHelper.isValidFactor(factor2)) return;
    const Ctor = paperInst?.Point || null;
    (parametricGripTargets || []).forEach((entry) => {
      const scaledGripPt = ScaleNUGeometryHelper.scalePointNU(entry.initialGripPt, factor1, factor2, frame, Ctor);
      entry.domain.startTransform();
      entry.domain.onGripDrag(entry.gripId, scaledGripPt, entry.initialGripPt, {});
      entry.domain.endTransform();
    });
  }

  static syncPreviewGhostsNU(copyPreviewItems, factor1, factor2, frame, paperInst = null) {
    if (!Array.isArray(copyPreviewItems) || copyPreviewItems.length === 0) return;
    copyPreviewItems.forEach(({ ghost, originSnapshot, isPoint = false }) => {
      if (!ghost || !originSnapshot) return;
      if (Array.isArray(originSnapshot.segments) && Array.isArray(ghost.segments)) {
        ghost.segments = originSnapshot.segments.map((s) => s.clone());
        ghost.closed = originSnapshot.closed;
      }
      if (originSnapshot.matrix && ghost.matrix) {
        ghost.matrix = originSnapshot.matrix.clone();
      } else if (originSnapshot.position) {
        ghost.position = originSnapshot.position.clone();
      }
      if (
        frame &&
        ScaleNUGeometryHelper.isValidFactor(factor1) &&
        ScaleNUGeometryHelper.isValidFactor(factor2) &&
        (Math.abs(factor1 - 1) > 1e-6 || Math.abs(factor2 - 1) > 1e-6)
      ) {
        if (isPoint && originSnapshot.position) {
          ghost.position = ScaleNUGeometryHelper.scalePointNU(originSnapshot.position, factor1, factor2, frame, paperInst?.Point);
        } else {
          ScaleNUGeometryHelper.scalePaperItemNUInPlace(ghost, factor1, factor2, frame, paperInst);
        }
      }
    });
  }
}