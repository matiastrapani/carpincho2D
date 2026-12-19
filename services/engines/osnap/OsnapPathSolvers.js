/**
 * services/engines/osnap/OsnapPathSolvers.js - Recolectores de candidatos OSNAP
 * sobre trazados (endpoints, midpoints, cuadrantes), intersecciones y tiradores Bézier.
 */

import { getCurveQuadrantCandidates } from './OsnapGeometryMath.js';
import {
  intersectCircleCircle,
  intersectCircleWithPath
} from '../modify/CircleIntersectionMath.js';
import {
  intersectEllipseEllipse,
  intersectEllipseWithPath
} from '../modify/EllipseIntersectionMath.js';
import { resolveEllipseSpec, isPointOnEllipticalArc } from './OsnapPrimitiveSolvers.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';

function requirePaper(paperInst, caller) {
  if (!paperInst) throw new Error(`${caller}: instancia de Paper.js requerida.`);
  return paperInst;
}

export function collectPathGeometryCandidates({
  paperInst,
  snapFilters,
  snapTargets,
  editingEntities = [],
  activePath,
  draggedPath,
  draggedSegment,
  ignoreEntities = [],
  ignoreSegments,
  isDynamicCurve,
  isSelfPoint,
  mousePoint,
  snapRadius
}) {
  const p = requirePaper(paperInst, 'collectPathGeometryCandidates');
  const candidates = [];
  const editingPaperSet = new Set(
    (editingEntities || []).map((e) => BaseEntity.toPaperItem(e)).filter(Boolean)
  );
  const customHandledPaths = new Set();

  snapTargets.forEach((path) => {
    const domain = path?.data?.entity;
    if (typeof domain?.getOsnapCandidates === 'function') {
      const customCandidates = domain.getOsnapCandidates({
        paperInst: p,
        snapFilters,
        isEditing: editingPaperSet.has(path),
        activePath,
        draggedPath,
        draggedSegment,
        ignoreEntities,
        ignoreSegments,
        isDynamicCurve,
        isSelfPoint,
        mousePoint,
        snapRadius
      });
      if (Array.isArray(customCandidates)) {
        if (domain.replacesDefaultOsnap !== false) {
          customHandledPaths.add(path);
        }
        candidates.push(...customCandidates);
      }
    }
  });

  if (snapFilters.endpoint) {
    snapTargets.forEach((path) => {
      if (customHandledPaths.has(path) || !path?.segments) return;
      path.segments.forEach((seg, idx) => {
        if (path === activePath && idx === path.segments.length - 1) return;
        if (path === draggedPath && seg === draggedSegment) return;
        if (ignoreSegments.includes(seg) || isSelfPoint(seg.point)) return;

        const dist = seg.point.getDistance(mousePoint);
        if (dist <= snapRadius) {
          candidates.push({ point: seg.point.clone(), type: 'endpoint', entity: path, dist, priority: 1 });
        }
      });
    });
  }

  if (snapFilters.midpoint) {
    snapTargets.forEach((path) => {
      if (customHandledPaths.has(path) || !path?.curves) return;
      path.curves.forEach((curve) => {
        if (!curve || curve.length <= 0 || isDynamicCurve(curve)) return;
        const mid = curve.getPointAt(curve.length * 0.5);
        if (mid && !isSelfPoint(mid)) {
          const dist = mid.getDistance(mousePoint);
          if (dist <= snapRadius) {
            candidates.push({ point: mid, type: 'midpoint', entity: path, dist, priority: 2 });
          }
        }
      });
    });
  }

  if (snapFilters.center) {
    snapTargets.forEach((path) => {
      if (customHandledPaths.has(path)) return;
      const domain = path?.data?.entity;
      if (domain?.type === 'ellipse' && domain.center) {
        if (draggedPath && path === draggedPath) return;
        const c = domain.center;
        if (!isSelfPoint(c)) {
          const distToCenter = c.getDistance(mousePoint);
          if (distToCenter <= snapRadius) {
            candidates.push({ point: c.clone(), type: 'center', entity: path, dist: distToCenter, priority: 0 });
          } else {
            const edgePt = path.getNearestPoint(mousePoint);
            const distToEdge = edgePt ? edgePt.getDistance(mousePoint) : Infinity;
            if (distToEdge <= snapRadius) {
              candidates.push({ point: c.clone(), type: 'center', entity: path, dist: distToEdge, priority: 2 });
            }
          }
        }
        return;
      }
    });
  }

  if (snapFilters.quadrant) {
    snapTargets.forEach((path) => {
      if (customHandledPaths.has(path) && editingPaperSet.has(path)) return;
      const domain = path?.data?.entity;
      if (domain?.type === 'ellipse' && typeof domain.getGrips === 'function') {
        if (draggedPath && path === draggedPath) return;
        const { grips } = domain.getGrips();
        (grips || []).forEach((g) => {
          if (!g?.point || g.id === 'center' || isSelfPoint(g.point)) return;
          const dist = g.point.getDistance(mousePoint);
          if (dist <= snapRadius) {
            candidates.push({ point: g.point.clone(), type: 'quadrant', entity: path, dist, priority: 0 });
          }
        });
      }
      const quadCandidates = getCurveQuadrantCandidates(p, path, mousePoint, snapRadius, isSelfPoint, isDynamicCurve);
      if (quadCandidates.length > 0) {
        quadCandidates.forEach((c) => {
          candidates.push(c.entity ? c : { ...c, entity: path });
        });
      }
    });
  }

  return candidates;
}

export function collectIntersectionCandidates({
  paperInst,
  snapFilters,
  snapTargets,
  circleTargets,
  ellipseTargets = [],
  activePath,
  draggedPath,
  isDynamicCurve,
  isSelfPoint,
  mousePoint,
  snapRadius,
  epsilon
}) {
  if (!snapFilters.intersection) return [];

  const p = requirePaper(paperInst, 'collectIntersectionCandidates');
  const candidates = [];
  const pushUniqueCandidate = (pt, ownerEntity = null) => {
    if (!pt || isSelfPoint(pt)) return;
    const dist = pt.getDistance(mousePoint);
    if (dist > snapRadius) return;

    const alreadyExists = candidates.some((c) => c.point.getDistance(pt) < 1e-4);
    if (!alreadyExists) {
      candidates.push({ point: pt.clone(), type: 'intersection', entity: ownerEntity, dist, priority: 0 });
    }
  };

  snapTargets.forEach((path) => {
    if (!path?.curves || path.curves.length < 1) return;
    if (draggedPath && path === draggedPath) return;

    const totalLen = path.length || 0;
    if (totalLen <= epsilon) return;

    path.getIntersections().forEach((cross) => {
      if (!cross?.point || isSelfPoint(cross.point)) return;
      if (isDynamicCurve(cross.curve) || isDynamicCurve(cross.intersection?.curve)) return;

      const off1 = cross.offset;
      const off2 = cross.intersection?.offset;
      if (off1 !== undefined && off2 !== undefined) {
        const rawDiff = Math.abs(off1 - off2);
        const arcSep = path.closed ? Math.min(rawDiff, totalLen - rawDiff) : rawDiff;
        if (arcSep < 1e-3) return;
      } else if (path.segments?.some((seg) => seg.point.getDistance(cross.point) < 1e-3)) {
        return;
      }

      pushUniqueCandidate(cross.point, path);
    });
  });

  const intersectionTargets = Array.from(new Set([...snapTargets, ...circleTargets, ...ellipseTargets]));

  const isPointValidOnEllipticalArc = (ent, pt) => {
    if (!ent?.data?.isEllipticalArcEntity && ent?.data?.entity?.type !== 'elliptical_arc') return true;
    const spec = resolveEllipseSpec(p, ent);
    return spec ? isPointOnEllipticalArc(spec, pt) : true;
  };

  const pushIfValidOnArcs = (entA, entB, pt, owner) => {
    if (!isPointValidOnEllipticalArc(entA, pt) || !isPointValidOnEllipticalArc(entB, pt)) return;
    pushUniqueCandidate(pt, owner);
  };

  for (let i = 0; i < intersectionTargets.length; i++) {
    for (let j = i + 1; j < intersectionTargets.length; j++) {
      const entA = intersectionTargets[i];
      const entB = intersectionTargets[j];
      if (!entA || !entB || entA === entB) continue;
      if (draggedPath && (entA === draggedPath || entB === draggedPath)) continue;
      if (!entA.bounds || !entB.bounds || !entA.bounds.expand(1e-3).intersects(entB.bounds)) continue;

      const isCircleA = Boolean(entA.data?.isCircleEntity || entA.data?.isArcEntity);
      const isCircleB = Boolean(entB.data?.isCircleEntity || entB.data?.isArcEntity);
      const isEllipseA = Boolean(entA.data?.isEllipseEntity || entA.data?.isEllipticalArcEntity || entA.data?.entity?.type === 'ellipse' || entA.data?.entity?.type === 'elliptical_arc');
      const isEllipseB = Boolean(entB.data?.isEllipseEntity || entB.data?.isEllipticalArcEntity || entB.data?.entity?.type === 'ellipse' || entB.data?.entity?.type === 'elliptical_arc');

      if (isCircleA && isCircleB) {
        intersectCircleCircle(p, entA, entB).forEach((pt) => pushUniqueCandidate(pt, entA));
      } else if (isEllipseA && isEllipseB) {
        intersectEllipseEllipse(p, entA, entB).forEach((pt) => pushIfValidOnArcs(entA, entB, pt, entA));
      } else if (isEllipseA) {
        intersectEllipseWithPath(p, entA, entB, isDynamicCurve).forEach((pt) => pushIfValidOnArcs(entA, entB, pt, entA));
      } else if (isEllipseB) {
        intersectEllipseWithPath(p, entB, entA, isDynamicCurve).forEach((pt) => pushIfValidOnArcs(entA, entB, pt, entB));
      } else if (isCircleA) {
        intersectCircleWithPath(p, entA, entB, isDynamicCurve).forEach((pt) => pushIfValidOnArcs(entA, entB, pt, entA));
      } else if (isCircleB) {
        intersectCircleWithPath(p, entB, entA, isDynamicCurve).forEach((pt) => pushIfValidOnArcs(entA, entB, pt, entB));
      } else {
        entA.getIntersections(entB).forEach((cross) => {
          if (!cross?.point) return;
          if (isDynamicCurve(cross.curve) || isDynamicCurve(cross.intersection?.curve)) return;
          pushIfValidOnArcs(entA, entB, cross.point, entA);
        });
      }
    }
  }

  return candidates;
}

export function collectEditingHandleCandidates({
  paperInst,
  snapFilters,
  editingEntities,
  layerManager,
  draggedPath,
  draggedSegment,
  ignoreEntities,
  ignoreSegments,
  ignoreHandles,
  isSelfPoint,
  mousePoint,
  snapRadius
}) {
  if (!snapFilters.node || !editingEntities || editingEntities.length === 0) return [];

  const p = requirePaper(paperInst, 'collectEditingHandleCandidates');
  const candidates = [];
  const unwrappedDragged = BaseEntity.toPaperItem(draggedPath);
  const ignoredSet = new Set(
    (ignoreEntities || []).map((e) => BaseEntity.toPaperItem(e)).filter(Boolean)
  );

  editingEntities.forEach((rawEnt) => {
    const ent = BaseEntity.toPaperItem(rawEnt);
    if (!ent || !ent.parent || ent.visible === false) return;
    if (!(ent instanceof p.Path) || ent.data?.isPointEntity) return;
    if (!ent.segments || ent.segments.length < 2) return;
    if ((unwrappedDragged && ent === unwrappedDragged) || ignoredSet.has(ent)) return;
    if (layerManager && !layerManager.isEntityInteractive(ent)) return;

    const domain = rawEnt?.paperItem ? rawEnt : ent.data?.entity;
    if (domain?.type === 'rectangle') {
      return;
    }
    if (domain?.hasParametricGrips?.() && typeof domain.getGrips === 'function') {
      const { grips } = domain.getGrips();
      (grips || []).forEach((g) => {
        if (!g?.point || isSelfPoint(g.point)) return;
        const dist = g.point.getDistance(mousePoint);
        if (dist <= snapRadius) {
          candidates.push({ point: g.point.clone(), type: 'endpoint', entity: ent, dist, priority: 0 });
        }
      });
      return;
    }

    ent.segments.forEach((seg) => {
      if ((unwrappedDragged && seg === draggedSegment) || ignoreSegments.includes(seg)) return;

      ['handleIn', 'handleOut'].forEach((handleType) => {
        if (!seg[handleType] || seg[handleType].isZero()) return;
        const isIgnored = ignoreHandles.some((h) => h.segment === seg && h.type === handleType);
        if (isIgnored) return;

        const handlePt = seg.point.add(seg[handleType]);
        if (isSelfPoint(handlePt)) return;

        const dist = handlePt.getDistance(mousePoint);
        if (dist <= snapRadius) {
          candidates.push({ point: handlePt, type: 'node', entity: ent, dist, priority: 0 });
        }
      });
    });
  });

  return candidates;
}