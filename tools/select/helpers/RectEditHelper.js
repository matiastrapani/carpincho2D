/**
 * tools/select/RectEditHelper.js
 * Utilidades compartidas para edición paramétrica/ortogonal de rectángulos
 * entre SegmentEditHandler, HandleSelectionHandler y MixedDragSnapshot.
 */

import { TransformEntityCommand } from '../../../services/commands/TransformCommands.js';

export function hasOtherEntitySubSelection(service, ownerPath) {
  if (!service || !ownerPath) return false;
  return Boolean(
    (service.selectedParametricGrips?.length || 0) > 0 ||
    (service.selectedEntities?.length || 0) > 0 ||
    (service.selectedHandles || []).some((h) => h?.segment?.path && h.segment.path !== ownerPath) ||
    (service.selectedSegments || []).some((s) => s?.path && s.path !== ownerPath)
  );
}

export function resolveRectEditSpec(service, ownerPath, { anchorSegment = null, anchorCurve = null, segmentsOverride = null } = {}) {
  if (!ownerPath) return null;

  const pathSegs = ownerPath.segments || [];
  const selSegs = Array.isArray(segmentsOverride)
    ? segmentsOverride
    : (service?.selectedSegments || []).filter((s) => s?.path === ownerPath);

  const domain = ownerPath.data?.entity;
  const getCornerIndex = (seg) => {
    if (!seg) return -1;
    if (typeof domain?.getSegmentCornerIndex === 'function') return domain.getSegmentCornerIndex(seg);
    const rawIdx = pathSegs.indexOf(seg);
    return rawIdx;
  };

  const selectedCurvesCount = Array.isArray(ownerPath.curves)
    ? ownerPath.curves.filter((c) => service?.isSelectedCurve?.(c)).length
    : 0;

  const idx0 = getCornerIndex(selSegs[0]);
  const idx1 = getCornerIndex(selSegs[1]);
  const hasOppositePair =
    selSegs.length === 2 &&
    idx0 >= 0 &&
    idx1 >= 0 &&
    ((idx0 + 2) % 4) === idx1;

  const fallbackSeg = anchorSegment || selSegs[0] || null;

  if (hasOppositePair || selectedCurvesCount >= 2 || selSegs.length >= 3) {
    return fallbackSeg ? { mode: 'move', target: { segment: fallbackSeg } } : null;
  }

  if (anchorCurve) {
    return {
      mode: 'edge',
      target: { curve: anchorCurve, edgeIndex: anchorCurve.edgeIndex, segment: fallbackSeg }
    };
  }

  if (selSegs.length === 1 && (!anchorSegment || selSegs[0] === anchorSegment)) {
    return { mode: 'vertex', target: { segment: selSegs[0], cornerIndex: idx0 >= 0 ? idx0 : undefined } };
  }

  if (selSegs.length === 2 && (!anchorSegment || selSegs.includes(anchorSegment))) {
    if (idx0 >= 0 && idx1 >= 0 && (((idx0 + 1) % 4) === idx1 || ((idx1 + 1) % 4) === idx0)) {
      const edgeIndex = ((idx0 + 1) % 4) === idx1 ? idx0 : idx1;
      return { mode: 'edge', target: { edgeIndex, segment: fallbackSeg } };
    }
    const matchingCurve = Array.isArray(ownerPath.curves) ? ownerPath.curves.find(
      (c) =>
        (c.segment1 === selSegs[0] && c.segment2 === selSegs[1]) ||
        (c.segment1 === selSegs[1] && c.segment2 === selSegs[0])
    ) : null;
    if (matchingCurve) {
      return { mode: 'edge', target: { curve: matchingCurve, segment: fallbackSeg } };
    }
  }

  return null;
}

export function updateRectEditFeedback(
  runtime,
  paperInst,
  rectEntity,
  { startPt, rawTargetPoint, isShift = false, isCtrl = false, mode = null, session = null } = {}
) {
  if (!rectEntity || typeof rectEntity.updateRectEdit !== 'function') return;

  let finalPoint = rawTargetPoint;
  if (mode === 'move') {
    finalPoint = (startPt && session)
      ? session.resolveSnappedPoint(startPt, rawTargetPoint, isShift)
      : rawTargetPoint;
    rectEntity.updateRectEdit(finalPoint);
  } else {
    const isVertexCtrl = mode === 'vertex' && isCtrl;
    if (startPt && session) {
      const rectItem = rectEntity.paperItem;
      const prevIgnored = session.ignoreEntities;
      session.ignoreEntities = Array.isArray(prevIgnored)
        ? [...prevIgnored, rectItem]
        : [rectItem];
      try {
        finalPoint = session.resolveSnappedPoint(startPt, rawTargetPoint, false, {
          updateRubberBand: !isVertexCtrl,
          ignoreEntities: [rectItem]
        });
      } finally {
        session.ignoreEntities = prevIgnored;
      }
    } else {
      finalPoint = rawTargetPoint;
    }
    rectEntity.updateRectEdit(finalPoint, { isCtrlPressed: isCtrl });
  }

  const w = rectEntity.width;
  const h = rectEntity.height;
  const ratio = (w < 0.005 && h < 0.005)
    ? '—'
    : h < 0.005
      ? '♾️'
      : (w / h) > 9999
        ? '♾️'
        : (w / h).toFixed(2);

  const rbColor = runtime?.hud?.resolveSelectionRubberBandColor?.();
  const hudEndPt = (mode === 'vertex' && isCtrl && typeof rectEntity.getEditedVertexPoint === 'function')
    ? (rectEntity.getEditedVertexPoint() || finalPoint)
    : finalPoint;

  if (mode === 'vertex' && isCtrl) {
    runtime?.hud?.updateDragRubberBand?.(startPt || hudEndPt, hudEndPt, { color: rbColor });
  }

  runtime?.hud?.updateFeedbackLabels?.(startPt || hudEndPt, hudEndPt, {
    primaryText: `Ancho: ${w.toFixed(2)}, Alto: ${h.toFixed(2)}`,
    secondaryText: `Proporción: ${ratio}`,
    color: rbColor
  });

  runtime?.selectionRenderer?.updateEntitiesStroke?.();
  runtime?.selectionRenderer?.renderBezierHandles?.();
  if (paperInst?.view) paperInst.view.update();
}

export function finishRectEdit(service, runtime, rectEntity, shouldCommit = false) {
  if (!rectEntity) return;

  const initialState = rectEntity.getInitialRectTransformState?.();
  const finalState = rectEntity.getRectTransformState?.();
  const isValidSize = typeof rectEntity.hasValidDimensions === 'function' ? rectEntity.hasValidDimensions() : true;
  rectEntity.clearRectEdit?.();

  if (shouldCommit && isValidSize && initialState && finalState) {
    const cmd = new TransformEntityCommand(service, rectEntity, initialState, finalState);
    service.executeCommand(cmd);
  } else if (!shouldCommit && initialState && rectEntity._editSession?.hasMoved) {
    rectEntity.applyTransformState(initialState);
  }

  runtime?.selectionRenderer?.updateEntitiesStroke?.();
  runtime?.selectionRenderer?.renderBezierHandles?.();
}
