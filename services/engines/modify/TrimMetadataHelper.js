/**
 * services/engines/modify/TrimMetadataHelper.js
 * Nombres únicos, metadatos geométricos y reemplazo de fronteras/selección para TrimEngine.
 */

import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import { CAD_THEME } from '../../../config/cadTheme.js';

export function resolveUniqueTrimName(runtime, desiredName, excludePath, reservedNames) {
  const clean = String(desiredName || '').trim() || 'Entidad';
  const isTaken = (candidate) => {
    const key = candidate.toLowerCase();
    if (reservedNames?.has(key)) return true;
    if (typeof runtime?._isEntityNameTaken === 'function') {
      return runtime._isEntityNameTaken(candidate, excludePath);
    }
    return false;
  };

  if (!isTaken(clean)) {
    reservedNames?.add(clean.toLowerCase());
    return clean;
  }

  const match = clean.match(/^(.*?)(?:\s+(\d+))?$/);
  const stem = (match?.[1] || clean).trim() || 'Entidad';
  let counter = match?.[2] ? parseInt(match[2], 10) + 1 : 2;
  let candidate = `${stem} ${counter}`;
  while (isTaken(candidate)) {
    counter += 1;
    candidate = `${stem} ${counter}`;
  }
  reservedNames?.add(candidate.toLowerCase());
  return candidate;
}

export function applyTrimMetadata(service, targetPath, remainingPaths, reservedNames = new Set()) {
  const origData = targetPath.data ? { ...targetPath.data } : {};
  delete origData.entity;
  delete origData.isCircleEntity;
  delete origData.centerPt;
  delete origData.radius;
  delete origData.isArcEntity;
  delete origData.startAngle;
  delete origData.endAngle;
  delete origData.anticlockwise;
  delete origData.isEllipseEntity;
  delete origData.isEllipticalArcEntity;
  delete origData.radiusX;
  delete origData.radiusY;
  delete origData.rotationAngle;
  delete origData.focus1;
  delete origData.focus2;
  delete origData.isRectangleEntity;
  delete origData.corners;
  delete origData.cornerRadii;
  delete origData.width;
  delete origData.height;
  delete origData.localWidth;
  delete origData.localHeight;
  delete origData.isPolyCurve;
  delete origData.subCurves;
  delete origData.isBSpline;
  delete origData.degree;
  delete origData.closed;
  delete origData.controlPoints;
  delete origData.knots;

  const fallbackColor = CAD_THEME.properties.customFallbackColor;
  const resolvedOrigColor = service.runtime?.propertyManager
    ? service.runtime.propertyManager.getResolvedColor(targetPath)
    : (origData.origStrokeColor || targetPath.strokeColor || fallbackColor);
  const origStrokeWidth = origData.origStrokeWidth || targetPath.strokeWidth || 2;
  const layerId = String(origData.layerId || DEFAULT_LAYER_ID);
  const rawBaseName = String(targetPath.name || origData.name || 'Entidad').trim() || 'Entidad';
  const baseName = targetPath.data?.isCircleEntity
    ? 'Arco'
    : targetPath.data?.isEllipseEntity
      ? 'Arco de elipse'
      : (targetPath.data?.isRectangleEntity || targetPath.data?.isPolyCurve)
        ? 'Policurva'
        : rawBaseName;

  return remainingPaths.map((segEntry) => {
    const isArcDomain = Boolean(segEntry?.paperItem && segEntry.type === 'arc');
    const isEllipticalArcDomain = Boolean(segEntry?.paperItem && segEntry.type === 'elliptical_arc');
    const isPolyCurveDomain = Boolean(segEntry?.paperItem && segEntry.type === 'polycurve');
    const isBSplineDomain = Boolean(segEntry?.paperItem && segEntry.type === 'bspline');
    const segPath = segEntry?.paperItem || segEntry;
    const nextName = resolveUniqueTrimName(service.runtime, baseName, targetPath, reservedNames);
    const arcData = isArcDomain
      ? {
          entity: segEntry,
          isArcEntity: true,
          centerPt: segPath.data.centerPt,
          radius: segPath.data.radius,
          startAngle: segPath.data.startAngle,
          endAngle: segPath.data.endAngle,
          anticlockwise: segPath.data.anticlockwise
        }
      : isEllipticalArcDomain
        ? {
            entity: segEntry,
            isEllipticalArcEntity: true,
            centerPt: segPath.data.centerPt,
            radiusX: segPath.data.radiusX,
            radiusY: segPath.data.radiusY,
            rotationAngle: segPath.data.rotationAngle,
            startAngle: segPath.data.startAngle,
            endAngle: segPath.data.endAngle,
            anticlockwise: segPath.data.anticlockwise
          }
        : isPolyCurveDomain
          ? {
              entity: segEntry,
              isPolyCurve: true,
              subCurves: segPath.data.subCurves
            }
          : isBSplineDomain
            ? {
                entity: segEntry,
                isBSpline: true,
                degree: segPath.data.degree,
                closed: segPath.data.closed,
                controlPoints: segPath.data.controlPoints,
                ...(Array.isArray(segPath.data.knots) ? { knots: segPath.data.knots } : {})
              }
          : {};
    segPath.data = { ...origData, ...arcData };
    segPath.name = nextName;
    segPath.data.name = nextName;
    segPath.strokeColor = resolvedOrigColor;
    segPath.strokeWidth = origStrokeWidth;
    segPath.closed = false;
    segPath.data.layerId = layerId;
    if (isArcDomain || isEllipticalArcDomain || isPolyCurveDomain || isBSplineDomain) {
      segEntry.paperItem = segPath;
    }

    return (isArcDomain || isEllipticalArcDomain || isPolyCurveDomain || isBSplineDomain)
      ? segEntry
      : (service._resolveDomainEntity?.(segPath) || segPath);
  });
}

export function replaceTrimBoundary(service, oldPath, newEntities) {
  const oldItem = BaseEntity.toPaperItem(oldPath);
  const normalizedNew = (newEntities || []).map((ent) => BaseEntity.fromItem(ent) || ent);
  const bIdx = service.trimCuttingBoundaries.findIndex((entry) => BaseEntity.toPaperItem(entry) === oldItem);
  if (bIdx !== -1) {
    service.trimCuttingBoundaries.splice(bIdx, 1, ...normalizedNew);
  } else {
    normalizedNew.forEach((ent) => {
      const item = BaseEntity.toPaperItem(ent);
      const exists = service.trimCuttingBoundaries.some((entry) => BaseEntity.toPaperItem(entry) === item);
      if (!exists) service.trimCuttingBoundaries.push(ent);
    });
  }
}

export function replaceTrimSelection(service, newEntities) {
  const currentSelected = Array.isArray(service.selectedEntities)
    ? [...service.selectedEntities]
    : [];
  const merged = [];
  const seen = new Set();

  [...currentSelected, ...(newEntities || [])].forEach((ent) => {
    const domain = BaseEntity.fromItem(ent) || ent;
    const item = BaseEntity.toPaperItem(domain);
    if (!domain || !item || !item.parent || seen.has(item)) return;
    seen.add(item);
    merged.push(domain);
  });

  service.selectedEntities = merged;
  service.editingEntities = [];
  service.deselectAllSegments();
}
