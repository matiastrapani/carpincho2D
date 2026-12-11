/**
 * tools/transform/ScaleGeometryHelper.js - Operaciones geométricas de escalado uniforme
 */

const MIN_SCALE_ABS = 1e-6;
const MIN_PARAM_RADIUS = 0.001;

export class ScaleGeometryHelper {
  static isValidFactor(factor) {
    return Number.isFinite(factor) && Math.abs(factor) >= MIN_SCALE_ABS;
  }

  static scalePoint(pt, factor, basePoint, PointCtor = null) {
    if (!pt || !basePoint || !ScaleGeometryHelper.isValidFactor(factor)) return pt;
    const Ctor = PointCtor || pt.constructor;
    return new Ctor(
      basePoint.x + (pt.x - basePoint.x) * factor,
      basePoint.y + (pt.y - basePoint.y) * factor
    );
  }

  static scaleVector(vec, factor, PointCtor = null) {
    if (!vec || !ScaleGeometryHelper.isValidFactor(factor)) return vec;
    const Ctor = PointCtor || vec.constructor;
    return new Ctor(vec.x * factor, vec.y * factor);
  }

  static scalePaperItemInPlace(paperItem, factor, basePoint, paperInst = null) {
    if (!paperItem || !basePoint || !ScaleGeometryHelper.isValidFactor(factor)) return;
    const Ctor = paperInst?.Point || paperItem.position?.constructor || null;

    if (Array.isArray(paperItem.segments) && paperItem.segments.length > 0) {
      paperItem.segments.forEach((seg) => {
        seg.point = ScaleGeometryHelper.scalePoint(seg.point, factor, basePoint, Ctor);
        if (seg.handleIn && !seg.handleIn.isZero()) {
          seg.handleIn = ScaleGeometryHelper.scaleVector(seg.handleIn, factor, Ctor);
        }
        if (seg.handleOut && !seg.handleOut.isZero()) {
          seg.handleOut = ScaleGeometryHelper.scaleVector(seg.handleOut, factor, Ctor);
        }
      });
      return;
    }

    if (paperInst?.CompoundPath && paperItem instanceof paperInst.CompoundPath && Array.isArray(paperItem.children)) {
      paperItem.children.forEach((child) => {
        ScaleGeometryHelper.scalePaperItemInPlace(child, factor, basePoint, paperInst);
      });
      return;
    }

    if (typeof paperItem.scale === 'function') {
      paperItem.scale(factor, basePoint);
    }
  }

  static scaleEntity(domain, paperItem, factor, basePoint, paperInst = null) {
    if (!basePoint || !ScaleGeometryHelper.isValidFactor(factor)) return;
    const targetDomain = domain || paperItem?.data?.entity || null;
    const item = paperItem || targetDomain?.paperItem;
    const Ctor = paperInst?.Point || item?.position?.constructor || null;
    const absFactor = Math.abs(factor);
    const angleFlip = factor < 0 ? 180 : 0;

    if (!targetDomain) {
      ScaleGeometryHelper.scalePaperItemInPlace(item, factor, basePoint, paperInst);
      return;
    }

    if (targetDomain.type === 'circle' && targetDomain.center) {
      targetDomain.center = ScaleGeometryHelper.scalePoint(targetDomain.center, factor, basePoint, Ctor);
      targetDomain.radius = Math.max(MIN_PARAM_RADIUS, targetDomain.radius * absFactor);
      if (angleFlip !== 0) {
        targetDomain.rotationAngle = targetDomain.rotationAngle + angleFlip;
      }
      return;
    }

    if (targetDomain.type === 'arc' && targetDomain.center) {
      const nextCenter = ScaleGeometryHelper.scalePoint(targetDomain.center, factor, basePoint, Ctor);
      targetDomain.setArcParameters({
        center: nextCenter,
        radius: Math.max(MIN_PARAM_RADIUS, targetDomain.radius * absFactor),
        startAngle: targetDomain.startAngle + angleFlip,
        endAngle: targetDomain.endAngle + angleFlip
      });
      return;
    }

    if (targetDomain.type === 'ellipse' && targetDomain.center) {
      const nextCenter = ScaleGeometryHelper.scalePoint(targetDomain.center, factor, basePoint, Ctor);
      targetDomain.paperItem.data.centerPt = nextCenter;
      targetDomain.paperItem.data.radiusX = Math.max(MIN_PARAM_RADIUS, targetDomain.radiusX * absFactor);
      targetDomain.paperItem.data.radiusY = Math.max(MIN_PARAM_RADIUS, targetDomain.radiusY * absFactor);
      targetDomain.rotationAngle = targetDomain.rotationAngle + angleFlip;
      return;
    }

    if (targetDomain.type === 'elliptical_arc' && targetDomain.center) {
      const nextCenter = ScaleGeometryHelper.scalePoint(targetDomain.center, factor, basePoint, Ctor);
      targetDomain.setEllipticalArcParameters({
        center: nextCenter,
        radiusX: Math.max(MIN_PARAM_RADIUS, targetDomain.radiusX * absFactor),
        radiusY: Math.max(MIN_PARAM_RADIUS, targetDomain.radiusY * absFactor),
        rotationAngle: targetDomain.rotationAngle + angleFlip
      });
      return;
    }

    if (targetDomain.type === 'rectangle') {
      targetDomain.bakeTransformMatrix?.();
      ScaleGeometryHelper.scalePaperItemInPlace(item, factor, basePoint, paperInst);
      return;
    }

    if (targetDomain.type === 'image' && item) {
      if (typeof item.scale === 'function') {
        item.scale(factor, basePoint);
      }
      return;
    }

    if (targetDomain.type === 'point' && targetDomain.position) {
      const currentPos = targetDomain.position.clone();
      const nextPos = ScaleGeometryHelper.scalePoint(currentPos, factor, basePoint, Ctor);
      const delta = nextPos.subtract(currentPos);
      if (typeof targetDomain.translate === 'function') {
        targetDomain.translate(delta);
      } else {
        targetDomain.position = nextPos;
        item?.translate?.(delta);
      }
      return;
    }

    ScaleGeometryHelper.scalePaperItemInPlace(item, factor, basePoint, paperInst);
  }

  static scaleSubElements(subElementTargets, factor, basePoint, paperInst = null) {
    if (!basePoint || !ScaleGeometryHelper.isValidFactor(factor)) return;
    const Ctor = paperInst?.Point || null;
    (subElementTargets || []).forEach((group) => {
      group.segments.forEach((s) => {
        const newPt = ScaleGeometryHelper.scalePoint(s.initialPt, factor, basePoint, Ctor);
        s.segment.point = newPt;
        const keepHandleInFixed = s.hasHandleOut && !s.hasHandleIn;
        const keepHandleOutFixed = s.hasHandleIn && !s.hasHandleOut;

        if (s.initialHandleIn && !s.initialHandleIn.isZero()) {
          s.segment.handleIn = keepHandleInFixed
            ? s.initialPt.add(s.initialHandleIn).subtract(newPt)
            : ScaleGeometryHelper.scaleVector(s.initialHandleIn, factor, Ctor);
        }
        if (s.initialHandleOut && !s.initialHandleOut.isZero()) {
          s.segment.handleOut = keepHandleOutFixed
            ? s.initialPt.add(s.initialHandleOut).subtract(newPt)
            : ScaleGeometryHelper.scaleVector(s.initialHandleOut, factor, Ctor);
        }
      });
      group.handles.forEach((h) => {
        const worldTip = h.segment.point.add(h.initialVector);
        const scaledTip = ScaleGeometryHelper.scalePoint(worldTip, factor, basePoint, Ctor);
        h.segment[h.handleType] = scaledTip.subtract(h.segment.point);
      });
    });
  }

  static scaleParametricGrips(parametricGripTargets, factor, basePoint, paperInst = null) {
    if (!basePoint || !ScaleGeometryHelper.isValidFactor(factor)) return;
    const Ctor = paperInst?.Point || null;
    (parametricGripTargets || []).forEach((entry) => {
      const scaledGripPt = ScaleGeometryHelper.scalePoint(entry.initialGripPt, factor, basePoint, Ctor);
      entry.domain.startTransform();
      entry.domain.onGripDrag(entry.gripId, scaledGripPt, entry.initialGripPt, {});
      entry.domain.endTransform();
    });
  }

  static syncPreviewGhosts(copyPreviewItems, factor, basePoint, paperInst = null) {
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
      if (basePoint && ScaleGeometryHelper.isValidFactor(factor) && Math.abs(factor - 1) > 1e-6) {
        if (isPoint && originSnapshot.position) {
          ghost.position = ScaleGeometryHelper.scalePoint(originSnapshot.position, factor, basePoint, paperInst?.Point);
        } else {
          ScaleGeometryHelper.scalePaperItemInPlace(ghost, factor, basePoint, paperInst);
        }
      }
    });
  }
}
