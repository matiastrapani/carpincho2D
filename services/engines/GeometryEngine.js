/**
 * services/engines/GeometryEngine.js - Motor de operaciones geométricas y topológicas (Trim, División)
 */

import { TrimEngine } from './modify/TrimEngine.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import {
  resolveEllipseSpec,
  evalPointOnEllipseSpec,
  projectAngleOnEllipseAnalytic,
  integrateEllipticArcLength,
  invertEllipticArcLength
} from './osnap/OsnapPrimitiveSolvers.js';

const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

function clampAngleToArcSweep(thetaRad, startRad, sweepRad, dirSign) {
  const rawOffset = dirSign > 0
    ? (((thetaRad - startRad) % TWO_PI) + TWO_PI) % TWO_PI
    : (((startRad - thetaRad) % TWO_PI) + TWO_PI) % TWO_PI;
  if (rawOffset <= sweepRad) return rawOffset;
  const distToEnd = rawOffset - sweepRad;
  const distToStart = TWO_PI - rawOffset;
  return distToEnd <= distToStart ? sweepRad : 0;
}

export function resolveAnalyticCurveDescriptor(paperLib, entity, domainEntity = null) {
  const paperItem = entity?.paperItem || entity || null;
  if (!paperItem || !paperLib) return null;

  // 1. Arco de circunferencia (ArcEntity)
  if (paperItem.data?.isArcEntity || domainEntity?.type === 'arc') {
    const center = domainEntity?.center || paperItem.data?.centerPt;
    const radius = Number.isFinite(domainEntity?.radius) ? domainEntity.radius : paperItem.data?.radius;
    const startDeg = Number.isFinite(domainEntity?.startAngle) ? domainEntity.startAngle : (paperItem.data?.startAngle ?? 0);
    const endDeg = Number.isFinite(domainEntity?.endAngle) ? domainEntity.endAngle : (paperItem.data?.endAngle ?? 90);
    const anticlockwise = Boolean(
      domainEntity?.anticlockwise !== undefined ? domainEntity.anticlockwise : paperItem.data?.anticlockwise
    );
    if (!center || !Number.isFinite(radius) || radius <= 0) return null;

    const sweepDeg = ArcEntity.computeSweep(startDeg, endDeg, anticlockwise);
    const sweepRad = sweepDeg * DEG_TO_RAD;
    const startRad = startDeg * DEG_TO_RAD;
    const dirSign = anticlockwise ? -1 : 1;
    const totalLength = radius * sweepRad;

    return {
      kind: 'arc',
      isClosed: false,
      totalLength,
      defaultStartPoint: new paperLib.Point(
        center.x + radius * Math.cos(startRad),
        center.y + radius * Math.sin(startRad)
      ),
      pointAtLength(s) {
        const clamped = Math.max(0, Math.min(totalLength, s));
        const theta = startRad + dirSign * (clamped / radius);
        return new paperLib.Point(
          center.x + radius * Math.cos(theta),
          center.y + radius * Math.sin(theta)
        );
      },
      projectPointToLength(pt) {
        const ang = Math.atan2(pt.y - center.y, pt.x - center.x);
        const offsetRad = clampAngleToArcSweep(ang, startRad, sweepRad, dirSign);
        return radius * offsetRad;
      }
    };
  }

  // 2. Circunferencia completa (CircleEntity)
  if (paperItem.data?.isCircleEntity || domainEntity?.type === 'circle') {
    const center = domainEntity?.center || paperItem.data?.centerPt || paperItem.position;
    const radius = Number.isFinite(domainEntity?.radius)
      ? domainEntity.radius
      : (Number.isFinite(paperItem.data?.radius) ? paperItem.data.radius : (paperItem.bounds?.width || 0) * 0.5);
    const rotDeg = Number.isFinite(domainEntity?.rotationAngle)
      ? domainEntity.rotationAngle
      : (Number.isFinite(paperItem.data?.rotationAngle) ? paperItem.data.rotationAngle : 0);
    if (!center || !Number.isFinite(radius) || radius <= 0) return null;

    const startRad = rotDeg * DEG_TO_RAD;
    const totalLength = TWO_PI * radius;

    return {
      kind: 'circle',
      isClosed: true,
      totalLength,
      defaultStartPoint: new paperLib.Point(
        center.x + radius * Math.cos(startRad),
        center.y + radius * Math.sin(startRad)
      ),
      pointAtLength(s) {
        const wrapped = ((s % totalLength) + totalLength) % totalLength;
        const theta = startRad + (wrapped / radius);
        return new paperLib.Point(
          center.x + radius * Math.cos(theta),
          center.y + radius * Math.sin(theta)
        );
      },
      projectPointToLength(pt) {
        const ang = Math.atan2(pt.y - center.y, pt.x - center.x);
        const delta = (((ang - startRad) % TWO_PI) + TWO_PI) % TWO_PI;
        return radius * delta;
      }
    };
  }

  // 3. Elipse completa o Arco Elíptico (EllipseEntity / futuro EllipticalArcEntity)
  if (
    paperItem.data?.isEllipseEntity ||
    paperItem.data?.isEllipticalArcEntity ||
    domainEntity?.type === 'ellipse' ||
    domainEntity?.type === 'elliptical_arc'
  ) {
    const spec = resolveEllipseSpec(paperLib, domainEntity || paperItem);
    if (!spec) return null;

    if (spec.isClosed) {
      const totalLength = integrateEllipticArcLength(spec.rx, spec.ry, 0, TWO_PI);
      return {
        kind: 'ellipse',
        isClosed: true,
        totalLength,
        defaultStartPoint: evalPointOnEllipseSpec(paperLib, spec, 0),
        pointAtLength(s) {
          const wrapped = ((s % totalLength) + totalLength) % totalLength;
          const theta = invertEllipticArcLength(spec.rx, spec.ry, 0, wrapped);
          return evalPointOnEllipseSpec(paperLib, spec, theta);
        },
        projectPointToLength(pt) {
          const theta = projectAngleOnEllipseAnalytic(spec, pt);
          return integrateEllipticArcLength(spec.rx, spec.ry, 0, theta);
        }
      };
    }

    const sweepDeg = ArcEntity.computeSweep(spec.startAngle, spec.endAngle, spec.anticlockwise);
    const sweepRad = sweepDeg * DEG_TO_RAD;
    const dirSign = spec.anticlockwise ? -1 : 1;
    const endSignedRad = spec.startRad + dirSign * sweepRad;
    const totalLength = Math.abs(integrateEllipticArcLength(spec.rx, spec.ry, spec.startRad, endSignedRad));

    return {
      kind: 'elliptical_arc',
      isClosed: false,
      totalLength,
      defaultStartPoint: evalPointOnEllipseSpec(paperLib, spec, spec.startRad),
      pointAtLength(s) {
        const clamped = Math.max(0, Math.min(totalLength, s));
        const theta = invertEllipticArcLength(spec.rx, spec.ry, spec.startRad, dirSign * clamped);
        return evalPointOnEllipseSpec(paperLib, spec, theta);
      },
      projectPointToLength(pt) {
        const theta = projectAngleOnEllipseAnalytic(spec, pt);
        const offsetRad = clampAngleToArcSweep(theta, spec.startRad, sweepRad, dirSign);
        return Math.abs(integrateEllipticArcLength(spec.rx, spec.ry, spec.startRad, spec.startRad + dirSign * offsetRad));
      }
    };
  }

  return null;
}

export function resolveDivisionStartPoint(paperLib, entity, customStartPt = null, domainEntity = null) {
  const paperItem = entity?.paperItem || entity || null;
  if (!paperItem) return null;

  const analytic = resolveAnalyticCurveDescriptor(paperLib, paperItem, domainEntity);
  if (analytic) {
    if (customStartPt) {
      const s = analytic.projectPointToLength(customStartPt);
      return analytic.pointAtLength(s);
    }
    return analytic.defaultStartPoint;
  }

  if (customStartPt) {
    const loc = paperItem.getNearestLocation?.(customStartPt) || paperItem.children?.[0]?.getNearestLocation?.(customStartPt);
    if (loc?.point) return loc.point.clone();
  }

  return paperItem.getPointAt?.(0) || paperItem.children?.[0]?.getPointAt?.(0) || null;
}

export function projectPointOntoDivisibleEntity(paperLib, entity, queryPoint, domainEntity = null) {
  const paperItem = entity?.paperItem || entity || null;
  if (!paperItem || !queryPoint) return null;

  const analytic = resolveAnalyticCurveDescriptor(paperLib, paperItem, domainEntity);
  if (analytic) {
    const s = analytic.projectPointToLength(queryPoint);
    return analytic.pointAtLength(s);
  }

  return paperItem.getNearestPoint?.(queryPoint)
    || paperItem.children?.[0]?.getNearestPoint?.(queryPoint)
    || null;
}

export class GeometryEngine {
  constructor(cadService) {
    this.service = cadService;
    this.trimEngine = new TrimEngine(cadService);
  }

  performTrim(targetPath, clickPt, renderBezierFn) {
    return this.trimEngine.performTrim(targetPath, clickPt, renderBezierFn);
  }

  performBoxTrim(boxBounds, isWindowSelection, renderBezierFn) {
    return this.trimEngine.performBoxTrim(boxBounds, isWindowSelection, renderBezierFn);
  }

  performSplit(targetPath, clickPt, renderBezierFn) {
    return this.trimEngine.performSplit(targetPath, clickPt, renderBezierFn);
  }

  performSplitAtPoint(targetPath, splitPt, renderBezierFn) {
    return this.trimEngine.performSplitAtPoint(targetPath, splitPt, renderBezierFn);
  }

  performBoxSplit(boxBounds, isWindowSelection, renderBezierFn) {
    return this.trimEngine.performBoxSplit(boxBounds, isWindowSelection, renderBezierFn);
  }

  divideEntityByCount(entity, count, renderBezierFn, options = {}) {
    const paperItem = entity?.paperItem || entity || null;
    const domainEntity = this.service._resolveDomainEntity?.(entity) || entity?.data?.entity || (entity?.paperItem ? entity : null);
    const paperLib = this.service.paper || paperItem?._project?._scope || null;
    const analytic = resolveAnalyticCurveDescriptor(paperLib, paperItem, domainEntity);
    const totalLen = analytic ? analytic.totalLength : (domainEntity?.length ?? paperItem?.length ?? 0);

    if (!paperItem || count < 2 || !totalLen) return [];
    const step = totalLen / count;
    const pointsCreated = [];

    const isClosed = analytic ? analytic.isClosed : (domainEntity?.closed ?? Boolean(paperItem.closed));
    const maxIndex = isClosed ? (count - 1) : count;

    for (let i = 0; i <= maxIndex; i++) {
      let offset = i * step;
      if (i === count) offset = totalLen;

      const pt = analytic
        ? analytic.pointAtLength(offset)
        : paperItem.getPointAt(Math.min(offset, paperItem.length || offset));

      if (pt) {
        const pointEntity = this.service.createPointEntity(pt, options);
        if (pointEntity) pointsCreated.push(pointEntity);
      }
    }

    if (renderBezierFn) renderBezierFn();
    return pointsCreated;
  }

  divideEntityByDistance(entity, distance, renderBezierFn, options = {}, customStartPt = null) {
    const paperItem = entity?.paperItem || entity || null;
    const domainEntity = this.service._resolveDomainEntity?.(entity) || entity?.data?.entity || (entity?.paperItem ? entity : null);
    const paperLib = this.service.paper || paperItem?._project?._scope || null;
    const analytic = resolveAnalyticCurveDescriptor(paperLib, paperItem, domainEntity);
    const totalLen = analytic ? analytic.totalLength : (domainEntity?.length ?? paperItem?.length ?? 0);

    if (!paperItem || distance <= 0 || !totalLen) return [];
    if (distance > totalLen + 1e-4) return [];

    const pointsCreated = [];
    const isClosed = analytic ? analytic.isClosed : (domainEntity?.closed ?? Boolean(paperItem.closed));
    const DUP_EPSILON = 1e-3;

    const evalAt = (s) => {
      if (analytic) return analytic.pointAtLength(s);
      const pLen = paperItem.length || totalLen;
      return paperItem.getPointAt(Math.max(0, Math.min(pLen, s)));
    };

    let startOffset = 0;
    if (customStartPt) {
      if (analytic) {
        startOffset = analytic.projectPointToLength(customStartPt);
      } else {
        const loc = paperItem.getNearestLocation(customStartPt);
        if (loc) startOffset = loc.offset;
      }
    }

    const startPt = evalAt(startOffset);
    if (startPt) {
      const pointEntity = this.service.createPointEntity(startPt, options);
      if (pointEntity) pointsCreated.push(pointEntity);
    }

    if (isClosed) {
      const count = Math.floor((totalLen + 1e-4) / distance);
      for (let i = 1; i <= count; i++) {
        const traveled = i * distance;
        if (totalLen - traveled <= DUP_EPSILON) break;

        const offset = (startOffset + traveled) % totalLen;
        const pt = evalAt(offset);
        if (pt && (!startPt || pt.getDistance(startPt) > DUP_EPSILON)) {
          const pointEntity = this.service.createPointEntity(pt, options);
          if (pointEntity) pointsCreated.push(pointEntity);
        }
      }
    } else {
      let fwdOffset = startOffset + distance;
      while (fwdOffset <= totalLen + 0.001) {
        const pt = evalAt(Math.min(fwdOffset, totalLen));
        if (pt) {
          const pointEntity = this.service.createPointEntity(pt, options);
          if (pointEntity) pointsCreated.push(pointEntity);
        }
        fwdOffset += distance;
      }

      let bwdOffset = startOffset - distance;
      while (bwdOffset >= -0.001) {
        const pt = evalAt(Math.max(bwdOffset, 0));
        if (pt) {
          const pointEntity = this.service.createPointEntity(pt, options);
          if (pointEntity) pointsCreated.push(pointEntity);
        }
        bwdOffset -= distance;
      }
    }

    if (renderBezierFn) renderBezierFn();
    return pointsCreated;
  }
}