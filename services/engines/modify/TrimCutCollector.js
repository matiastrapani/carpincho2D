/**
 * services/engines/modify/TrimCutCollector.js
 * Recolección de intersecciones y T-junctions para recortes y particiones en TrimEngine.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import {
  intersectCircleCircle,
  intersectCircleWithPath
} from './CircleIntersectionMath.js';
import {
  intersectEllipseEllipse,
  intersectEllipseWithPath,
  resolveEllipseParams
} from './EllipseIntersectionMath.js';
import { projectPointOntoDivisibleEntity } from '../GeometryEngine.js';
import { extractAnalyticPrimitives, isPointOnAnalyticArc } from '../osnap/AnalyticPrimitives.js';

export function collectSelfTJunctions(targetPath, rawCuts, tol) {
  const curves = targetPath.curves || [];
  const totalLen = targetPath.length;
  const minSep = Math.max(tol * 2, 1e-3);
  if (curves.length === 0 || totalLen <= minSep * 2) return;

  const endpoints = [
    { pt: targetPath.firstSegment.point, selfOffset: 0 },
    { pt: targetPath.lastSegment.point, selfOffset: totalLen }
  ];

  let curveStartOffset = 0;
  curves.forEach((curve) => {
    const curveLen = curve.length;
    const curveEndOffset = curveStartOffset + curveLen;

    if (curveLen > 1e-6) {
      endpoints.forEach(({ pt, selfOffset }) => {
        const touchesStart = Math.abs(selfOffset - curveStartOffset) < 1e-6;
        const touchesEnd = Math.abs(selfOffset - curveEndOffset) < 1e-6;

        if (touchesStart || touchesEnd) {
          if (curve.isLinear() || curveLen <= minSep * 2) return;
          const tStart = touchesStart ? curve.getTimeAt(minSep) : 0;
          const tEnd = touchesEnd ? curve.getTimeAt(curveLen - minSep) : 1;
          if (tStart == null || tEnd == null || tEnd - tStart <= 1e-5) return;

          const subCurve = curve.getPart(tStart, tEnd);
          const loc = subCurve?.getNearestLocation(pt);
          if (!loc || loc.point.getDistance(pt) > tol) return;

          const subTime = loc.time ?? loc.parameter;
          const origTime = tStart + subTime * (tEnd - tStart);
          const localOffset = origTime > 0 ? (curve.getPart(0, origTime)?.length ?? 0) : 0;
          const pathOffset = curveStartOffset + localOffset;
          if (Math.abs(pathOffset - selfOffset) <= minSep) return;

          rawCuts.push({ offset: pathOffset, point: pt.clone(), boundary: targetPath });
          return;
        }

        const loc = curve.getNearestLocation(pt);
        if (!loc || loc.point.getDistance(pt) > tol || Math.abs(loc.offset - selfOffset) <= minSep) return;
        rawCuts.push({ offset: loc.offset, point: pt.clone(), boundary: targetPath });
      });
    }

    curveStartOffset = curveEndOffset;
  });
}

export function collectTrimCuts(paperInst, targetPath, boundariesList = []) {
  const p = paperInst;
  const OFFSET_EPSILON = 1e-4;
  const TJUNCTION_TOL = 1e-3;
  const totalLen = targetPath.length;
  const targetDomain = BaseEntity.fromItem(targetPath);
  const isCircleTarget = targetDomain?.type === 'circle' || targetDomain?.type === 'arc' ||
    Boolean(targetPath.data?.isCircleEntity || targetPath.data?.isArcEntity);
  const isEllipseTarget = targetDomain?.type === 'ellipse' || targetDomain?.type === 'elliptical_arc' ||
    Boolean(targetPath.data?.isEllipseEntity || targetPath.data?.isEllipticalArcEntity);
  const isPolyLikeTarget = targetDomain?.type === 'rectangle' || targetDomain?.type === 'polycurve' ||
    Boolean(targetPath.data?.isRectangleEntity || targetPath.data?.isPolyCurve);
  const rawCuts = [];

  const collectAnalyticArcCutsAgainstBoundary = (arcPrims, otherPath, otherDomain) => {
    const found = [];
    for (const arc of arcPrims) {
      if (arc.kind !== 'arc' && arc.kind !== 'circle') continue;
      const mockCircle = {
        data: { isCircleEntity: true, centerPt: arc.center, radius: arc.radius },
        position: arc.center,
        bounds: otherPath.bounds
      };
      const pts = (otherDomain?.type === 'circle' || otherDomain?.type === 'arc' ||
        otherPath.data?.isCircleEntity || otherPath.data?.isArcEntity)
        ? intersectCircleCircle(p, mockCircle, otherPath)
        : intersectCircleWithPath(p, mockCircle, otherPath);

      for (const pt of pts) {
        if (arc.kind === 'arc' && !isPointOnAnalyticArc(arc, pt, 1e-3)) continue;
        found.push(pt);
      }

      // T-junction: extremo de una línea tangente que toca el arco analítico exacto
      if (!otherPath.closed && otherPath.segments?.length >= 2) {
        for (const endPt of [otherPath.firstSegment.point, otherPath.lastSegment.point]) {
          const radialVec = endPt.subtract(arc.center);
          const dist = radialVec.length;
          if (dist > 1e-12 && Math.abs(dist - arc.radius) <= TJUNCTION_TOL) {
            const exactPt = arc.center.add(radialVec.normalize(arc.radius));
            if (arc.kind === 'arc' && !isPointOnAnalyticArc(arc, exactPt, 1e-3)) continue;
            if (!found.some((pt) => pt.getDistance(exactPt) <= TJUNCTION_TOL * 2)) {
              found.push(exactPt);
            }
          }
        }
      }
    }
    return found;
  };

  boundariesList.forEach((rawBoundary) => {
    const boundary = BaseEntity.toPaperItem(rawBoundary);
    if (!boundary || !boundary.parent) return;
    const boundaryDomain = BaseEntity.fromItem(boundary);
    const isPointBoundary = boundaryDomain?.type === 'point' || Boolean(boundary.data?.isPointEntity);

    if (isPointBoundary) {
      if (boundary === targetPath) return;
      const pt = boundaryDomain?.position || boundary.data?.centerPt || boundary.position;
      if (!pt) return;
      const exactPt = projectPointOntoDivisibleEntity(p, targetPath, pt, targetDomain);
      if (exactPt && exactPt.getDistance(pt) <= TJUNCTION_TOL) {
        const loc = targetPath.getNearestLocation(exactPt);
        if (loc) {
          rawCuts.push({ offset: loc.offset, point: exactPt.clone(), boundary, isExactAnalytic: true });
        }
      }
      return;
    }

    if (boundary === targetPath) {
      targetPath.getIntersections().forEach((c) => {
        if (!c || c.offset === undefined) return;
        const off1 = c.offset;
        const off2 = c.intersection?.offset;
        if (off2 !== undefined) {
          const rawDiff = Math.abs(off1 - off2);
          const arcSep = targetPath.closed ? Math.min(rawDiff, totalLen - rawDiff) : rawDiff;
          if (arcSep < OFFSET_EPSILON) return;
          rawCuts.push({ offset: off1, point: c.point.clone(), boundary });
          rawCuts.push({ offset: off2, point: c.point.clone(), boundary });
        } else {
          rawCuts.push({ offset: off1, point: c.point.clone(), boundary });
        }
      });
      if (!targetPath.closed) collectSelfTJunctions(targetPath, rawCuts, TJUNCTION_TOL);
      return;
    }

    if (targetPath.bounds && boundary.bounds && !targetPath.bounds.expand(1e-3).intersects(boundary.bounds)) {
      return;
    }

    const isCircleBoundary = boundaryDomain?.type === 'circle' || boundaryDomain?.type === 'arc' ||
      Boolean(boundary.data?.isCircleEntity || boundary.data?.isArcEntity);
    const isEllipseBoundary = boundaryDomain?.type === 'ellipse' || boundaryDomain?.type === 'elliptical_arc' ||
      Boolean(boundary.data?.isEllipseEntity || boundary.data?.isEllipticalArcEntity);
    const isPolyLikeBoundary = boundaryDomain?.type === 'rectangle' || boundaryDomain?.type === 'polycurve' ||
      Boolean(boundary.data?.isRectangleEntity || boundary.data?.isPolyCurve);

    if (isCircleTarget || isCircleBoundary) {
      const exactPts = (isCircleTarget && isCircleBoundary)
        ? intersectCircleCircle(p, targetPath, boundary)
        : isCircleTarget
          ? intersectCircleWithPath(p, targetPath, boundary)
          : intersectCircleWithPath(p, boundary, targetPath);

      exactPts.forEach((pt) => {
        const loc = targetPath.getNearestLocation(pt);
        if (loc) rawCuts.push({ offset: loc.offset, point: pt.clone(), boundary, isExactAnalytic: true });
      });

      if (isCircleTarget && !boundary.closed && boundary.segments?.length >= 2) {
        const center = targetDomain?.center || targetPath.data?.centerPt || targetPath.position;
        const radius = targetDomain?.radius || targetPath.data?.radius || (targetPath.bounds.width / 2);
        [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
          const radialVec = endPt.subtract(center);
          const dist = radialVec.length;
          if (dist > 1e-12 && Math.abs(dist - radius) <= TJUNCTION_TOL) {
            const exactPt = center.add(radialVec.normalize(radius));
            if (!exactPts.some((pt) => pt.getDistance(exactPt) <= TJUNCTION_TOL * 2)) {
              const loc = targetPath.getNearestLocation(exactPt);
              if (loc) rawCuts.push({ offset: loc.offset, point: exactPt, boundary, isExactAnalytic: true });
            }
          }
        });
      }

      if (!isCircleTarget && !boundary.closed && boundary.segments?.length >= 2) {
        [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
          if (exactPts.some((pt) => pt.getDistance(endPt) <= TJUNCTION_TOL * 2)) return;
          const nearestLoc = targetPath.getNearestLocation(endPt);
          if (nearestLoc && nearestLoc.point.getDistance(endPt) <= TJUNCTION_TOL) {
            rawCuts.push({ offset: nearestLoc.offset, point: endPt.clone(), boundary });
          }
        });
      }
      return;
    }

    if (isEllipseTarget || isEllipseBoundary) {
      const exactPts = (isEllipseTarget && isEllipseBoundary)
        ? intersectEllipseEllipse(p, targetPath, boundary)
        : isEllipseTarget
          ? intersectEllipseWithPath(p, targetPath, boundary)
          : intersectEllipseWithPath(p, boundary, targetPath);

      exactPts.forEach((pt) => {
        const loc = targetPath.getNearestLocation(pt);
        if (loc) rawCuts.push({ offset: loc.offset, point: pt.clone(), boundary, isExactAnalytic: true });
      });

      if (isEllipseTarget && !boundary.closed && boundary.segments?.length >= 2) {
        const params = resolveEllipseParams(targetPath);
        if (params) {
          const phi = -params.rotationAngle * (Math.PI / 180);
          const cosP = Math.cos(phi);
          const sinP = Math.sin(phi);
          [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
            const dx = endPt.x - params.center.x;
            const dy = endPt.y - params.center.y;
            const lx = dx * cosP - dy * sinP;
            const ly = dx * sinP + dy * cosP;
            const normLen = Math.hypot(lx / params.radiusX, ly / params.radiusY);
            if (normLen > 1e-12 && Math.abs(normLen - 1) <= 1e-3) {
              const exactLx = lx / normLen;
              const exactLy = ly / normLen;
              const exactPt = new p.Point(
                params.center.x + exactLx * cosP + exactLy * sinP,
                params.center.y - exactLx * sinP + exactLy * cosP
              );
              if (!exactPts.some((pt) => pt.getDistance(exactPt) <= TJUNCTION_TOL * 2)) {
                const loc = targetPath.getNearestLocation(exactPt);
                if (loc) rawCuts.push({ offset: loc.offset, point: exactPt, boundary, isExactAnalytic: true });
              }
            }
          });
        }
      }

      if (!isEllipseTarget && !boundary.closed && boundary.segments?.length >= 2) {
        [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
          if (exactPts.some((pt) => pt.getDistance(endPt) <= TJUNCTION_TOL * 2)) return;
          const nearestLoc = targetPath.getNearestLocation(endPt);
          if (nearestLoc && nearestLoc.point.getDistance(endPt) <= TJUNCTION_TOL) {
            rawCuts.push({ offset: nearestLoc.offset, point: endPt.clone(), boundary });
          }
        });
      }
      return;
    }

    // Rectángulo redondeado / PolyCurve con arcos analíticos vs. boundary
    if (isPolyLikeTarget || isPolyLikeBoundary) {
      const targetArcs = isPolyLikeTarget
        ? extractAnalyticPrimitives(targetDomain || targetPath, p, { onlyCurved: true }).filter((pr) => pr.kind === 'arc' || pr.kind === 'circle')
        : [];
      const boundaryArcs = isPolyLikeBoundary
        ? extractAnalyticPrimitives(boundaryDomain || boundary, p, { onlyCurved: true }).filter((pr) => pr.kind === 'arc' || pr.kind === 'circle')
        : [];

      if (targetArcs.length > 0 || boundaryArcs.length > 0) {
        const exactPts = targetArcs.length > 0
          ? collectAnalyticArcCutsAgainstBoundary(targetArcs, boundary, boundaryDomain)
          : collectAnalyticArcCutsAgainstBoundary(boundaryArcs, targetPath, targetDomain);

        exactPts.forEach((pt) => {
          const loc = targetPath.getNearestLocation(pt);
          if (loc) rawCuts.push({ offset: loc.offset, point: pt.clone(), boundary, isExactAnalytic: true });
        });
      }
    }

    targetPath.getIntersections(boundary).forEach((c) => {
      if (c && c.offset !== undefined) rawCuts.push({ offset: c.offset, point: c.point.clone(), boundary });
    });

    if (!boundary.closed && boundary.segments?.length >= 2) {
      [boundary.firstSegment.point, boundary.lastSegment.point].forEach((endPt) => {
        const nearestLoc = targetPath.getNearestLocation(endPt);
        if (nearestLoc && nearestLoc.point.getDistance(endPt) <= TJUNCTION_TOL) {
          rawCuts.push({ offset: nearestLoc.offset, point: endPt.clone(), boundary });
        }
      });
    }
  });

  rawCuts.sort((a, b) => a.offset - b.offset);

  const uniqueCuts = [];
  rawCuts.forEach((item) => {
    if (!targetPath.closed && (item.offset <= OFFSET_EPSILON || item.offset >= totalLen - OFFSET_EPSILON)) return;
    const existingIdx = uniqueCuts.findIndex((existing) => Math.abs(existing.offset - item.offset) < Math.max(OFFSET_EPSILON, 0.5));
    if (existingIdx === -1) {
      uniqueCuts.push(item);
    } else if (item.isExactAnalytic && !uniqueCuts[existingIdx].isExactAnalytic) {
      uniqueCuts[existingIdx] = item;
    }
  });

  return uniqueCuts;
}
