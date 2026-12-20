/**
 * tools/modify/TrimShiftExtendHelper.js
 * Lógica geométrica y transaccional para extender entidades hasta fronteras
 * de corte al mantener Shift dentro de la herramienta Trim.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { ExtendCommand } from '../../../services/commands/cadCommands.js';
import { applyPathSegmentsSnapshot } from '../../../services/commands/EditCommands.js';
import {
  computeExtendInfo,
  computeArcExtendInfo,
  computeArcExtensionByDistance,
  applyPathExtensionByDistance,
  createClosedCircleFromArc,
  computeEllipticalArcExtendInfo,
  computeEllipticalArcExtensionByDistance,
  createClosedEllipseFromArc,
  computeExtendEntityIntersections,
  applyBezierExtension
} from '../../../services/engines/modify/ExtendMath.js';

export function resolveTrimShiftExtendCandidate(paper, service, entityOrItem, cursorPoint, isEntitySelectableFn) {
  const targetPath = BaseEntity.toPaperItem(entityOrItem);
  if (!targetPath || targetPath.closed || targetPath.data?.isCircleEntity || targetPath.data?.isPointEntity) {
    return null;
  }
  if (typeof isEntitySelectableFn === 'function' && !isEntitySelectableFn(targetPath)) return null;

  const baseInfo = targetPath.data?.isEllipticalArcEntity
    ? computeEllipticalArcExtendInfo(paper, targetPath, cursorPoint)
    : targetPath.data?.isArcEntity
    ? computeArcExtendInfo(paper, targetPath, cursorPoint)
    : computeExtendInfo(paper, targetPath, cursorPoint);
  if (!baseInfo) return null;

  const boundaries = service.trimCuttingBoundaries || [];
  let bestSolution = null;

  boundaries.forEach((rawBoundary) => {
    const boundaryItem = BaseEntity.toPaperItem(rawBoundary);
    if (!boundaryItem || boundaryItem === targetPath || boundaryItem.visible === false || boundaryItem.data?.isPointEntity) {
      return;
    }
    const sols = computeExtendEntityIntersections(
      paper,
      baseInfo,
      boundaryItem,
      cursorPoint,
      'smooth',
      { includeBothEnds: true }
    );
    if (sols.length > 0) {
      const top = sols[0];
      if (!bestSolution || top.point.getDistance(cursorPoint) < bestSolution.point.getDistance(cursorPoint)) {
        bestSolution = top;
      }
    }
  });

  if (!bestSolution) return null;
  return {
    targetPath,
    extendInfo: bestSolution.extendInfo || baseInfo,
    solution: bestSolution
  };
}

export function executeTrimShiftExtend(paper, service, runtime, previewEngine, candidate) {
  if (!candidate) return false;

  const { targetPath, extendInfo, solution } = candidate;
  const targetDomain = BaseEntity.fromItem(targetPath) || targetPath;
  const wasBoundary = (service.trimCuttingBoundaries || []).some(
    (entry) => BaseEntity.toPaperItem(entry) === targetPath
  );

  if (extendInfo.isEllipticalArc) {
    const { initialArcState } = extendInfo;
    const nextState = computeEllipticalArcExtensionByDistance(extendInfo, solution.distance);
    if (!nextState || nextState.deltaDeg <= 1e-4) return false;

    if (nextState.closesToEllipse) {
      const ellipseDomain = createClosedEllipseFromArc(paper, targetPath, initialArcState, {
        layerManager: runtime.layerManager,
        generateNextEntityName: (base) => runtime.generateNextEntityName(base)
      });
      service.executeCommand(new ExtendCommand(service, targetDomain, null, null, {
        mode: 'ellipticalArcToEllipse',
        ellipseEntity: ellipseDomain
      }));
      if (wasBoundary && ellipseDomain) {
        previewEngine._replaceBoundary(targetPath, [ellipseDomain]);
      }
    } else {
      service.executeCommand(new ExtendCommand(service, targetDomain, null, null, {
        mode: 'ellipticalArc',
        initialArcState,
        finalArcState: {
          center: nextState.center,
          radiusX: nextState.radiusX,
          radiusY: nextState.radiusY,
          rotationAngle: nextState.rotationAngle,
          startAngle: nextState.startAngle,
          endAngle: nextState.endAngle,
          anticlockwise: nextState.anticlockwise
        }
      }));
    }
    return true;
  }

  if (extendInfo.isArc) {
    const { initialArcState } = extendInfo;
    const nextState = computeArcExtensionByDistance(extendInfo, solution.distance);
    if (!nextState || nextState.deltaDeg <= 1e-4) return false;

    if (nextState.closesToCircle) {
      const circleDomain = createClosedCircleFromArc(paper, targetPath, initialArcState, {
        layerManager: runtime.layerManager,
        generateNextEntityName: (base) => runtime.generateNextEntityName(base)
      });
      service.executeCommand(new ExtendCommand(service, targetDomain, null, null, {
        mode: 'arcToCircle',
        circleEntity: circleDomain
      }));
      if (wasBoundary && circleDomain) {
        previewEngine._replaceBoundary(targetPath, [circleDomain]);
      }
    } else {
      service.executeCommand(new ExtendCommand(service, targetDomain, null, null, {
        mode: 'arc',
        initialArcState,
        finalArcState: {
          center: nextState.center,
          radius: nextState.radius,
          startAngle: nextState.startAngle,
          endAngle: nextState.endAngle,
          anticlockwise: nextState.anticlockwise
        }
      }));
    }
    return true;
  }

  const { isStart, startPt, endPt, initialControls } = extendInfo;
  const anchorBefore = isStart ? startPt : endPt;
  if (extendInfo.isBezier && !extendInfo.isSingular && typeof solution.bezierK === 'number') {
    applyPathSegmentsSnapshot(paper, targetPath, initialControls.segmentsBackup);
    applyBezierExtension(paper, targetPath, isStart, solution.bezierK, initialControls);
  } else {
    applyPathExtensionByDistance(paper, extendInfo, 'smooth', solution.distance, { exactArcLength: true });
  }

  const anchorAfter = isStart ? targetPath.firstSegment.point : targetPath.lastSegment.point;
  if (anchorBefore.getDistance(anchorAfter) <= 1e-6) {
    applyPathSegmentsSnapshot(paper, targetPath, initialControls.segmentsBackup);
    return false;
  }

  const finalSegments = targetPath.segments.map((s) => ({
    point: s.point.clone(),
    handleIn: s.handleIn.clone(),
    handleOut: s.handleOut.clone()
  }));
  service.executeCommand(new ExtendCommand(service, targetDomain, initialControls.segmentsBackup, finalSegments));
  return true;
}