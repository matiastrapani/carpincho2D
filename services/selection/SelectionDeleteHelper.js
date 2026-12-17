/**
 * services/selection/SelectionDeleteHelper.js
 * Lógica de borrado de entidades, segmentos y grips paramétricos para SelectionManager.
 */

import { DeleteCommand } from '../commands/TransformCommands.js';
import { ReplaceEntityCommand } from '../commands/EntityCommands.js';
import { ArcEntity } from '../../entities/ArcEntity.js';

export function buildArcFromCircleDeletedGrips(circleEntity, deletedGripIds, paperInst, runtime = null) {
  const CARDINAL_OFFSETS = { e: 0, s: 90, w: 180, n: 270 };
  const validDeleted = Array.from(deletedGripIds).filter((id) => id in CARDINAL_OFFSETS);
  if (validDeleted.length !== 1) return { action: 'none' };

  const rot = Number.isFinite(circleEntity.rotationAngle) ? circleEntity.rotationAngle : 0;
  const deletedDeg = rot + CARDINAL_OFFSETS[validDeleted[0]];
  const startAngle = deletedDeg + 90;
  const endAngle = deletedDeg + 270;

  const oldPaper = circleEntity.paperItem;
  const arcEntity = ArcEntity.create(circleEntity.center, circleEntity.radius, startAngle, endAngle, {
    paper: paperInst,
    anticlockwise: false,
    isDynamic: oldPaper?.data?.isDynamicStroke !== false,
    baseWidth: oldPaper?.data?.baseStrokeWidth ?? 1,
    layerId: oldPaper?.data?.layerId
  });
  if (!arcEntity) return { action: 'delete' };

  const newPaper = arcEntity.paperItem;
  if (oldPaper?.data && newPaper?.data) {
    newPaper.data.origStrokeColor = oldPaper.data.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data.colorByLayer;
    newPaper.data.widthByLayer = oldPaper.data.widthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data.origOpacity;
  }
  arcEntity.name = runtime?.generateNextEntityName?.('Arco') || 'Arco';

  return { action: 'replace', arcEntity };
}

export function deleteSelectedElements(manager, renderBezierFn) {
  const selectedEntityPapers = new Set(
    (manager.selectedEntities || []).map((ent) => manager._resolvePaperItem(ent)).filter(Boolean)
  );
  const extraWholeCirclesToDelete = [];

  // 0. Borrado de grips en circunferencias en modo edición:
  //    - 1 solo grip cardinal -> elimina los 2 segmentos adyacentes y convierte en Arco (mantiene modo edición)
  //    - Grip 'center' o >= 2 grips o entidad completa seleccionada -> borra la circunferencia completa
  if (manager.selectedParametricGrips.length > 0) {
    const paperInst = manager._getPaper();
    const editingPaperSet = new Set(
      (manager.editingEntities || []).map((e) => manager._resolvePaperItem(e)).filter(Boolean)
    );
    const gripsByCircle = new Map();
    const remainingGrips = [];

    manager.selectedParametricGrips.forEach((entry) => {
      const domain = manager._resolveEntity(entry?.entity);
      const paperItem = manager._resolvePaperItem(domain);
      const isEditableCircle = Boolean(
        domain?.type === 'circle' &&
        paperItem &&
        editingPaperSet.has(paperItem)
      );
      if (isEditableCircle) {
        if (!gripsByCircle.has(paperItem)) {
          gripsByCircle.set(paperItem, { circleEntity: domain, gripIds: new Set() });
        }
        if (entry?.gripId) gripsByCircle.get(paperItem).gripIds.add(entry.gripId);
      } else {
        remainingGrips.push(entry);
      }
    });

    if (gripsByCircle.size > 0 && paperInst) {
      let convertedAny = false;

      gripsByCircle.forEach(({ circleEntity, gripIds }, paperItem) => {
        const isWholeSelected =
          selectedEntityPapers.has(paperItem) ||
          gripIds.has('center') ||
          gripIds.size >= 2;

        if (isWholeSelected) {
          if (!selectedEntityPapers.has(paperItem)) {
            extraWholeCirclesToDelete.push(circleEntity);
            selectedEntityPapers.add(paperItem);
          }
          return;
        }

        const outcome = buildArcFromCircleDeletedGrips(
          circleEntity,
          gripIds,
          paperInst,
          manager._getRuntime()
        );
        if (outcome.action === 'replace' && outcome.arcEntity) {
          manager.service.executeCommand(
            new ReplaceEntityCommand(manager.service, circleEntity, outcome.arcEntity, {
              preserveEditing: true,
              preserveSelection: false
            })
          );
          convertedAny = true;
        }
      });

      manager.selectedParametricGrips = remainingGrips;

      if (
        convertedAny &&
        manager.selectedSegments.length === 0 &&
        manager.selectedEntities.length === 0 &&
        extraWholeCirclesToDelete.length === 0
      ) {
        manager._refreshRender({ stroke: true, handles: true, updateView: true });
        manager._notify();
        if (renderBezierFn) renderBezierFn();
        return;
      }
    }
  }

  // A. Borrado de PUNTOS DE CONTROL (Vértices/Anclas seleccionados)
  if (manager.selectedSegments.length > 0) {
    const pathSegmentMap = new Map();

    manager.selectedSegments.forEach((seg) => {
      if (seg && seg.path) {
        if (!pathSegmentMap.has(seg.path)) {
          pathSegmentMap.set(seg.path, []);
        }
        pathSegmentMap.get(seg.path).push(seg);
      }
    });

    const pathsAffected = Array.from(pathSegmentMap.entries()).map(([path, segs]) => ({
      path,
      indicesToDelete: segs
        .map((s) => s.index)
        .filter((idx) => idx !== undefined && idx !== -1)
        .sort((a, b) => b - a),
      originalSegmentsState: path.segments.map((s) => ({
        point: s.point.clone(),
        handleIn: s.handleIn.clone(),
        handleOut: s.handleOut.clone()
      }))
    }));

    manager.service.executeCommand(new DeleteCommand(manager.service, {
      type: 'segments',
      pathsAffected
    }));
    if (renderBezierFn) renderBezierFn();
    return;
  }

  // B. Borrado de ENTIDAD COMPLETA
  const entitiesToDelete = [
    ...manager.selectedEntities.map((ent) => manager._resolveEntity(ent)).filter(Boolean),
    ...extraWholeCirclesToDelete
  ];
  if (entitiesToDelete.length > 0) {
    manager.service.executeCommand(new DeleteCommand(manager.service, {
      type: 'entities',
      entities: entitiesToDelete
    }));
    if (renderBezierFn) renderBezierFn();
  }
}
