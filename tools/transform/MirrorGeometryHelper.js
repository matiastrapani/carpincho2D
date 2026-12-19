/**
 * tools/transform/MirrorGeometryHelper.js - Operaciones geométricas de reflexión axial y central
 */

const RAD_TO_DEG = 180 / Math.PI;
const MIN_AXIS_LENGTH = 1e-6;

export class MirrorGeometryHelper {
  static createAxialSpec(p1, p2) {
    if (!p1 || !p2) return null;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len < MIN_AXIS_LENGTH) return null;
    return {
      mode: 'axial',
      origin: p1.clone(),
      ux: dx / len,
      uy: dy / len,
      angleDeg: Math.atan2(dy, dx) * RAD_TO_DEG
    };
  }

  static createCentralSpec(centerPt) {
    if (!centerPt) return null;
    return {
      mode: 'central',
      center: centerPt.clone()
    };
  }

  static mirrorPoint(pt, spec, PointCtor = null) {
    if (!pt || !spec) return pt;
    const Ctor = PointCtor || pt.constructor;
    if (spec.mode === 'central') {
      const { center } = spec;
      return new Ctor(2 * center.x - pt.x, 2 * center.y - pt.y);
    }
    const { origin, ux, uy } = spec;
    const vx = pt.x - origin.x;
    const vy = pt.y - origin.y;
    const dot = vx * ux + vy * uy;
    return new Ctor(
      origin.x + 2 * dot * ux - vx,
      origin.y + 2 * dot * uy - vy
    );
  }

  static mirrorVector(vec, spec, PointCtor = null) {
    if (!vec || !spec) return vec;
    const Ctor = PointCtor || vec.constructor;
    if (spec.mode === 'central') {
      return new Ctor(-vec.x, -vec.y);
    }
    const { ux, uy } = spec;
    const dot = vec.x * ux + vec.y * uy;
    return new Ctor(2 * dot * ux - vec.x, 2 * dot * uy - vec.y);
  }

  static buildPaperReflectionMatrix(paperInst, spec) {
    if (!paperInst?.Matrix || !spec) return null;
    if (spec.mode === 'central') {
      const { center } = spec;
      return new paperInst.Matrix(-1, 0, 0, -1, 2 * center.x, 2 * center.y);
    }
    const { origin, ux, uy } = spec;
    const a = 2 * ux * ux - 1;
    const b = 2 * ux * uy;
    const c = 2 * ux * uy;
    const d = 2 * uy * uy - 1;
    const tx = origin.x - (a * origin.x + c * origin.y);
    const ty = origin.y - (b * origin.x + d * origin.y);
    return new paperInst.Matrix(a, b, c, d, tx, ty);
  }

  static mirrorPaperItemInPlace(paperItem, spec, paperInst = null) {
    if (!paperItem || !spec) return;
    const Ctor = paperInst?.Point || paperItem.position?.constructor || null;

    if (Array.isArray(paperItem.segments) && paperItem.segments.length > 0) {
      paperItem.segments.forEach((seg) => {
        seg.point = MirrorGeometryHelper.mirrorPoint(seg.point, spec, Ctor);
        if (seg.handleIn && !seg.handleIn.isZero()) {
          seg.handleIn = MirrorGeometryHelper.mirrorVector(seg.handleIn, spec, Ctor);
        }
        if (seg.handleOut && !seg.handleOut.isZero()) {
          seg.handleOut = MirrorGeometryHelper.mirrorVector(seg.handleOut, spec, Ctor);
        }
      });
      return;
    }

    if (paperInst?.CompoundPath && paperItem instanceof paperInst.CompoundPath && Array.isArray(paperItem.children)) {
      paperItem.children.forEach((child) => {
        MirrorGeometryHelper.mirrorPaperItemInPlace(child, spec, paperInst);
      });
      return;
    }

    if (paperInst) {
      const matrix = MirrorGeometryHelper.buildPaperReflectionMatrix(paperInst, spec);
      if (matrix && typeof paperItem.transform === 'function') {
        paperItem.transform(matrix);
        return;
      }
    }

    if (paperItem.position) {
      paperItem.position = MirrorGeometryHelper.mirrorPoint(paperItem.position, spec, Ctor);
    }
  }

  static mirrorEntity(domain, paperItem, spec, paperInst = null) {
    if (!spec) return;
    const targetDomain = domain || paperItem?.data?.entity || null;
    const item = paperItem || targetDomain?.paperItem;
    const Ctor = paperInst?.Point || item?.position?.constructor || null;

    if (!targetDomain) {
      MirrorGeometryHelper.mirrorPaperItemInPlace(item, spec, paperInst);
      return;
    }

    if (targetDomain.type === 'circle' && targetDomain.center) {
      targetDomain.center = MirrorGeometryHelper.mirrorPoint(targetDomain.center, spec, Ctor);
      return;
    }

    if (targetDomain.type === 'arc' && targetDomain.center) {
      const nextCenter = MirrorGeometryHelper.mirrorPoint(targetDomain.center, spec, Ctor);
      if (spec.mode === 'central') {
        targetDomain.setArcParameters({
          center: nextCenter,
          startAngle: targetDomain.startAngle + 180,
          endAngle: targetDomain.endAngle + 180
        });
      } else {
        const twoTheta = 2 * spec.angleDeg;
        targetDomain.setArcParameters({
          center: nextCenter,
          startAngle: twoTheta - targetDomain.startAngle,
          endAngle: twoTheta - targetDomain.endAngle,
          anticlockwise: !targetDomain.anticlockwise
        });
      }
      return;
    }

    if (targetDomain.type === 'ellipse' && targetDomain.center) {
      const nextCenter = MirrorGeometryHelper.mirrorPoint(targetDomain.center, spec, Ctor);
      const nextRot = spec.mode === 'central'
        ? targetDomain.rotationAngle + 180
        : 2 * spec.angleDeg - targetDomain.rotationAngle;
      targetDomain.paperItem.data.centerPt = nextCenter;
      targetDomain.rotationAngle = nextRot;
      return;
    }

    if (targetDomain.type === 'elliptical_arc' && targetDomain.center) {
      const nextCenter = MirrorGeometryHelper.mirrorPoint(targetDomain.center, spec, Ctor);
      if (spec.mode === 'central') {
        targetDomain.setEllipticalArcParameters({
          center: nextCenter,
          rotationAngle: targetDomain.rotationAngle + 180
        });
      } else {
        targetDomain.setEllipticalArcParameters({
          center: nextCenter,
          rotationAngle: 2 * spec.angleDeg - targetDomain.rotationAngle,
          startAngle: -targetDomain.startAngle,
          endAngle: -targetDomain.endAngle,
          anticlockwise: !targetDomain.anticlockwise
        });
      }
      return;
    }

    if (targetDomain.type === 'image' && item && paperInst) {
      const matrix = MirrorGeometryHelper.buildPaperReflectionMatrix(paperInst, spec);
      if (matrix && typeof item.transform === 'function') {
        item.transform(matrix);
      }
      return;
    }

    if (targetDomain.type !== 'entity' && typeof targetDomain.mirror === 'function' && targetDomain.mirror !== Object.getPrototypeOf(Object.getPrototypeOf(targetDomain))?.mirror) {
      targetDomain.mirror(spec);
      return;
    }

    MirrorGeometryHelper.mirrorPaperItemInPlace(item, spec, paperInst);
  }

  static mirrorSubElements(subElementTargets, spec, paperInst = null) {
    const Ctor = paperInst?.Point || null;
    (subElementTargets || []).forEach((group) => {
      group.segments.forEach((s) => {
        const newPt = MirrorGeometryHelper.mirrorPoint(s.initialPt, spec, Ctor);
        s.segment.point = newPt;
        const keepHandleInFixed = s.hasHandleOut && !s.hasHandleIn;
        const keepHandleOutFixed = s.hasHandleIn && !s.hasHandleOut;

        if (s.initialHandleIn && !s.initialHandleIn.isZero()) {
          s.segment.handleIn = keepHandleInFixed
            ? s.initialPt.add(s.initialHandleIn).subtract(newPt)
            : MirrorGeometryHelper.mirrorVector(s.initialHandleIn, spec, Ctor);
        }
        if (s.initialHandleOut && !s.initialHandleOut.isZero()) {
          s.segment.handleOut = keepHandleOutFixed
            ? s.initialPt.add(s.initialHandleOut).subtract(newPt)
            : MirrorGeometryHelper.mirrorVector(s.initialHandleOut, spec, Ctor);
        }
      });
      group.handles.forEach((h) => {
        const worldTip = h.segment.point.add(h.initialVector);
        const mirroredTip = MirrorGeometryHelper.mirrorPoint(worldTip, spec, Ctor);
        h.segment[h.handleType] = mirroredTip.subtract(h.segment.point);
      });
    });
  }

  static mirrorParametricGrips(parametricGripTargets, spec, paperInst = null) {
    const Ctor = paperInst?.Point || null;
    (parametricGripTargets || []).forEach((entry) => {
      const mirroredGripPt = MirrorGeometryHelper.mirrorPoint(entry.initialGripPt, spec, Ctor);
      entry.domain.startTransform();
      entry.domain.onGripDrag(entry.gripId, mirroredGripPt, entry.initialGripPt, {});
      entry.domain.endTransform();
    });
  }

  static syncPreviewGhosts(copyPreviewItems, spec, paperInst = null) {
    if (!Array.isArray(copyPreviewItems) || copyPreviewItems.length === 0) return;
    copyPreviewItems.forEach(({ ghost, originSnapshot }) => {
      if (!ghost || !originSnapshot) return;
      if (Array.isArray(originSnapshot.segments) && Array.isArray(ghost.segments)) {
        ghost.segments = originSnapshot.segments.map((s) => s.clone());
        ghost.closed = originSnapshot.closed;
      } else if (
        paperInst?.CompoundPath &&
        originSnapshot instanceof paperInst.CompoundPath &&
        Array.isArray(originSnapshot.children) &&
        Array.isArray(ghost.children)
      ) {
        originSnapshot.children.forEach((srcChild, idx) => {
          const dstChild = ghost.children[idx];
          if (!dstChild || !Array.isArray(srcChild.segments) || !Array.isArray(dstChild.segments)) return;
          dstChild.segments = srcChild.segments.map((s) => s.clone());
          dstChild.closed = srcChild.closed;
        });
      }
      if (originSnapshot.matrix && ghost.matrix) {
        ghost.matrix = originSnapshot.matrix.clone();
      } else if (originSnapshot.position) {
        ghost.position = originSnapshot.position.clone();
      }
      if (spec) {
        MirrorGeometryHelper.mirrorPaperItemInPlace(ghost, spec, paperInst);
      }
    });
  }
}
