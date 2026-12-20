/**
 * tools/select/MixedDragSnapshot.js - Captura, aplicación de deltas y MoveCommand para arrastre mixto
 */

import { MoveCommand } from '../../../services/commands/cadCommands.js';
import { resolveRectEditSpec } from './RectEditHelper.js';

export function isPointEntityItem(ent) {
  let current = ent;
  while (current) {
    if (
      current.data?.isPointEntity ||
      current.data?.isPoint ||
      current.data?.type === 'point' ||
      current.data?.type === 'Point' ||
      current.data?.isPointShape
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

export class MixedDragSnapshot {
  constructor(cadService, getPaperFn) {
    this.service = cadService;
    this.getPaper = getPaperFn;
    this.reset();
  }

  reset() {
    this.entitiesStart = null;
    this.segmentsStart = null;
    this.handlesStart = null;
    this.parametricGripsStart = null;
    this.rectanglesStart = null;
    this.extraIgnoreEntities = [];
    this.extraIgnoreSegments = [];
    this.extraIgnoreHandles = [];
  }

  capture({
    excludeEntities = [],
    extraIgnoreEntities = [],
    extraIgnoreSegments = [],
    extraIgnoreHandles = []
  } = {}) {
    const paperInst = this.getPaper();
    const excludedSet = new Set(
      (Array.isArray(excludeEntities) ? excludeEntities : [])
        .map((e) => e?.paperItem || e)
        .filter(Boolean)
    );
    this.extraIgnoreEntities = Array.isArray(extraIgnoreEntities) ? extraIgnoreEntities.filter(Boolean) : [];
    this.extraIgnoreSegments = Array.isArray(extraIgnoreSegments) ? extraIgnoreSegments.filter(Boolean) : [];
    this.extraIgnoreHandles = Array.isArray(extraIgnoreHandles) ? extraIgnoreHandles.filter(Boolean) : [];
    const selectedPaperSet = new Set(
      (this.service.selectedEntities || [])
        .map((e) => e?.paperItem || e)
        .filter(Boolean)
    );

    this.entitiesStart = (this.service.selectedEntities || [])
      .filter((ent) => !excludedSet.has(ent?.paperItem || ent))
      .map((ent) => {
      const paperItem = ent?.paperItem || ent;
      const domain =
        this.service._resolveDomainEntity?.(paperItem) ||
        paperItem?.data?.entity ||
        (ent?.paperItem ? ent : null);
      const isPoint = isPointEntityItem(paperItem);
      const isParametricCircular = Boolean(domain?.usesCenterTransform?.());
      const isPath = Boolean(paperInst && paperItem instanceof paperInst.Path && !isPoint && !isParametricCircular);
      const hasDomainTransform = Boolean(domain && typeof domain.getTransformState === 'function' && typeof domain.applyTransformState === 'function');
      return {
        entity: domain || ent,
        paperItem,
        isPath,
        hasDomainTransform,
        initialPos: isPoint
          ? (paperItem.bounds ? paperItem.bounds.center.clone() : paperItem.position.clone())
          : (domain ? domain.position.clone() : paperItem.position.clone()),
        initialTransformState: hasDomainTransform ? domain.getTransformState() : null,
        initialSegments: isPath
          ? paperItem.segments.map((s) => ({
              point: s.point.clone(),
              handleIn: s.handleIn.clone(),
              handleOut: s.handleOut.clone()
            }))
          : null
      };
    });

    const selectedHandles = this.service.selectedHandles || [];

    const rectSegmentsByEntity = new Map();
    const handledRectPaths = new Set();

    this.segmentsStart = (this.service.selectedSegments || [])
      .filter((s) => {
        if (!s || !s.path || selectedPaperSet.has(s.path) || excludedSet.has(s.path)) {
          return false;
        }
        const ownerEntity = s.path?.data?.entity;
        const hasHandlesOnPath = selectedHandles.some((h) => h?.segment?.path === s.path);
        if (
          !hasHandlesOnPath &&
          ownerEntity?.type === 'rectangle' &&
          typeof ownerEntity.beginRectEdit === 'function'
        ) {
          if (!rectSegmentsByEntity.has(ownerEntity)) {
            rectSegmentsByEntity.set(ownerEntity, {
              entity: ownerEntity,
              paperItem: s.path,
              segments: []
            });
          }
          const group = rectSegmentsByEntity.get(ownerEntity);
          if (!group.segments.includes(s)) {
            group.segments.push(s);
          }
          handledRectPaths.add(s.path);
          return false;
        }
        return true;
      })
      .map((s) => {
        const hasHandleIn = selectedHandles.some((h) => h?.segment === s && h.type === 'handleIn');
        const hasHandleOut = selectedHandles.some((h) => h?.segment === s && h.type === 'handleOut');
        return {
          segment: s,
          path: s.path,
          segmentIndex: s.index,
          initialPt: s.point.clone(),
          initialHandleIn: s.handleIn.clone(),
          initialHandleOut: s.handleOut.clone(),
          hasHandleIn,
          hasHandleOut
        };
      });

    this.rectanglesStart = [];
    rectSegmentsByEntity.forEach(({ entity, paperItem, segments: selSegs }) => {
      const spec = resolveRectEditSpec(this.service, paperItem, { segmentsOverride: selSegs });
      if (!spec) return;
      if (spec.mode === 'move') {
        this.entitiesStart.push({
          entity,
          paperItem,
          isPath: false,
          initialPos: entity.position.clone(),
          initialSegments: null
        });
        if (!paperItem.data) paperItem.data = {};
        paperItem.data._rectSelectedCornerIndices = [0, 1, 2, 3];
        return;
      }
      if (!entity.isOrthogonalRectangle?.()) return;

      const startPt = selSegs[0]?.point ? selSegs[0].point.clone() : null;
      if (startPt && entity.beginRectEdit(spec.mode, spec.target, startPt)) {
        this.rectanglesStart.push({
          entity,
          paperItem,
          mode: spec.mode,
          startPt,
          initialState: entity.getInitialRectTransformState?.() || entity.getRectTransformState?.() || null,
          segments: selSegs
        });
      }
    });

    this.handlesStart = (this.service.selectedHandles || [])
      .filter(
        (h) =>
          h &&
          h.segment &&
          h.segment.path &&
          !selectedPaperSet.has(h.segment.path) &&
          !excludedSet.has(h.segment.path) &&
          !this.service.selectedSegments.includes(h.segment)
      )
      .map((h) => ({
        segment: h.segment,
        path: h.segment.path,
        segmentIndex: h.segment.index,
        handleType: h.type,
        initialVector: h.segment[h.type].clone()
      }));

    const gripsByEntity = new Map();
    (this.service.selectedParametricGrips || []).forEach((entry) => {
      const domain =
        this.service._resolveDomainEntity?.(entry?.entity) ||
        (entry?.entity?.paperItem ? entry.entity : entry?.entity?.data?.entity);
      const paperItem = domain?.paperItem || entry?.entity;
      const gripId = entry?.gripId;
      if (!domain || !paperItem || !gripId) return;
      if (selectedPaperSet.has(paperItem) || excludedSet.has(paperItem)) return;

      if (!gripsByEntity.has(domain)) {
        gripsByEntity.set(domain, { entity: domain, paperItem, gripIds: [] });
      }
      const group = gripsByEntity.get(domain);
      if (!group.gripIds.includes(gripId)) {
        group.gripIds.push(gripId);
      }
    });

    this.parametricGripsStart = Array.from(gripsByEntity.values()).map((group) => {
      const { entity, paperItem, gripIds } = group;
      if (typeof entity.startTransform === 'function') {
        entity.startTransform();
      }
      const rawGrips = typeof entity.getGrips === 'function' ? entity.getGrips() : [];
      const gripList = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
      const grips = gripIds.map((gripId) => {
        const def = gripList.find((g) => g?.id === gripId);
        return {
          gripId,
          initialPt: def?.point ? def.point.clone() : null
        };
      });
      const isWholeMove = gripIds.includes('center') || gripIds.length >= 2;
      return {
        entity,
        paperItem,
        initialState: typeof entity.getInitialTransformState === 'function'
          ? entity.getInitialTransformState()
          : (typeof entity.getTransformState === 'function' ? entity.getTransformState() : null),
        initialCenter: entity.center ? entity.center.clone() : null,
        grips,
        isWholeMove
      };
    });
  }

  getIgnoreContext() {
    const movedEntities = Array.from(
      new Set([
        ...(this.entitiesStart || []).map((i) => i.paperItem || i.entity?.paperItem || i.entity).filter(Boolean),
        ...(this.parametricGripsStart || []).map((i) => i.paperItem || i.entity?.paperItem || i.entity).filter(Boolean),
        ...(this.rectanglesStart || []).map((i) => i.paperItem || i.entity?.paperItem || i.entity).filter(Boolean),
        ...(this.extraIgnoreEntities || [])
      ])
    );
    const segmentPaths = (this.segmentsStart || []).map((i) => i.path).filter(Boolean);
    const handlePaths = (this.handlesStart || []).map((i) => i.path).filter(Boolean);
    const rectSegments = (this.rectanglesStart || []).flatMap((i) => i.segments || []);
    const expandedRectCornerSegs = [];
    (this.segmentsStart || []).forEach((i) => {
      const rectEnt = i.path?.data?.entity;
      if (rectEnt?.type === 'rectangle' && Array.isArray(i.path.segments)) {
        const cIdx = rectEnt.getSegmentCornerIndex(i.segment);
        if (cIdx >= 0) {
          i.path.segments.forEach((s) => {
            if (rectEnt.getSegmentCornerIndex(s) === cIdx) {
              expandedRectCornerSegs.push(s);
            }
          });
        }
      }
    });

    const ignoreSegments = Array.from(
      new Set([
        ...(this.segmentsStart || []).map((i) => i.segment).filter(Boolean),
        ...rectSegments.filter(Boolean),
        ...expandedRectCornerSegs,
        ...(this.extraIgnoreSegments || [])
      ])
    );
    const ignoreHandles = [
      ...(this.handlesStart || []).map((i) => ({
        segment: i.segment,
        type: i.handleType
      })),
      ...(this.extraIgnoreHandles || [])
    ];
    const customSnapPoints = (this.parametricGripsStart || []).flatMap((item) => {
      if (item.isWholeMove || item.grips.length !== 1) return [];
      if (typeof item.entity?.getFixedSnapPoints !== 'function') return [];
      return item.entity.getFixedSnapPoints(item.grips[0].gripId, {});
    });

    return {
      movedEntities,
      allAffectedEntities: Array.from(new Set([...movedEntities, ...segmentPaths, ...handlePaths])),
      ignoreSegments,
      ignoreHandles,
      customSnapPoints
    };
  }

  applyDelta(globalDelta) {
    let hasInvalidSolution = !globalDelta || !Number.isFinite(globalDelta.x) || !Number.isFinite(globalDelta.y);

    (this.entitiesStart || []).forEach((item) => {
      if (!item.entity) return;
      const paperItem = item.paperItem || item.entity?.paperItem || item.entity;
      if (item.isPath && item.initialSegments && Array.isArray(paperItem?.segments)) {
        paperItem.segments.forEach((seg, idx) => {
          if (item.initialSegments[idx]) {
            seg.point = item.initialSegments[idx].point.add(globalDelta);
          }
        });
        if (item.hasDomainTransform && item.initialTransformState?.controlPoints && paperItem.data) {
          paperItem.data.controlPoints = item.initialTransformState.controlPoints.map((pt) => ({
            x: pt.x + globalDelta.x,
            y: pt.y + globalDelta.y
          }));
        }
      } else if (item.initialPos) {
        item.entity.position = item.initialPos.add(globalDelta);
      }
    });

    (this.segmentsStart || []).forEach((item) => {
      if (!item.segment) return;
      item.segment.point = item.initialPt.add(globalDelta);

      const keepHandleInFixed = item.hasHandleOut && !item.hasHandleIn;
      const keepHandleOutFixed = item.hasHandleIn && !item.hasHandleOut;

      item.segment.handleIn = keepHandleInFixed && !item.initialHandleIn.isZero()
        ? item.initialHandleIn.subtract(globalDelta)
        : item.initialHandleIn.clone();

      item.segment.handleOut = keepHandleOutFixed && !item.initialHandleOut.isZero()
        ? item.initialHandleOut.subtract(globalDelta)
        : item.initialHandleOut.clone();
    });

    (this.handlesStart || []).forEach((item) => {
      if (item.segment) item.segment[item.handleType] = item.initialVector.add(globalDelta);
    });

    (this.parametricGripsStart || []).forEach((item) => {
      const { entity, initialCenter, grips, isWholeMove } = item;
      if (!entity) return;
      if (isWholeMove && initialCenter) {
        entity.center = initialCenter.add(globalDelta);
      } else if (typeof entity.onGripDrag === 'function') {
        grips.forEach((g) => {
          if (!g.initialPt) return;
          entity.onGripDrag(g.gripId, g.initialPt.add(globalDelta), g.initialPt, {});
          if (entity._isGripSolutionValid === false) {
            hasInvalidSolution = true;
          }
        });
      }
    });

    (this.rectanglesStart || []).forEach((item) => {
      const { entity, startPt } = item;
      if (!entity || !startPt || typeof entity.updateRectEdit !== 'function') return;
      entity.updateRectEdit(startPt.add(globalDelta), {});
      if (typeof entity.hasValidDimensions === 'function' && !entity.hasValidDimensions()) {
        hasInvalidSolution = true;
      }
    });

    return { hasInvalidSolution };
  }

  getParametricDragFeedbacks(globalDelta) {
    if (!globalDelta || !Array.isArray(this.parametricGripsStart)) return [];
    const feedbacks = [];
    this.parametricGripsStart.forEach((item) => {
      const { entity, grips, isWholeMove } = item;
      if (isWholeMove || grips.length !== 1 || typeof entity?.getMixedDragFeedback !== 'function') return;
      const g = grips[0];
      if (!g?.initialPt) return;
      const fb = entity.getMixedDragFeedback(g.gripId, g.initialPt.add(globalDelta), {});
      if (fb) feedbacks.push({ ...fb, entity });
    });
    return feedbacks;
  }

  restore() {
    (this.entitiesStart || []).forEach((item) => {
      if (!item.entity) return;
      const paperItem = item.paperItem || item.entity?.paperItem || item.entity;
      if (item.isPath && item.initialSegments && Array.isArray(paperItem?.segments)) {
        paperItem.segments.forEach((seg, idx) => {
          const initSeg = item.initialSegments[idx];
          if (initSeg) {
            seg.point = initSeg.point.clone();
            seg.handleIn = initSeg.handleIn.clone();
            seg.handleOut = initSeg.handleOut.clone();
          }
        });
        if (item.hasDomainTransform && item.initialTransformState?.controlPoints && paperItem.data) {
          paperItem.data.controlPoints = item.initialTransformState.controlPoints.map((pt) => ({ x: pt.x, y: pt.y }));
        }
      } else if (item.initialPos) {
        item.entity.position = item.initialPos.clone();
      }
    });

    (this.segmentsStart || []).forEach((item) => {
      if (!item.segment) return;
      item.segment.point = item.initialPt.clone();
      item.segment.handleIn = item.initialHandleIn.clone();
      item.segment.handleOut = item.initialHandleOut.clone();
    });

    (this.handlesStart || []).forEach((item) => {
      if (item.segment) item.segment[item.handleType] = item.initialVector.clone();
    });

    (this.parametricGripsStart || []).forEach((item) => {
      const { entity, initialState } = item;
      if (!entity) return;
      if (typeof entity.cancelTransform === 'function') {
        entity.cancelTransform();
      } else if (initialState && typeof entity.applyTransformState === 'function') {
        entity.applyTransformState(initialState);
      }
      if (typeof entity.endTransform === 'function') {
        entity.endTransform();
      }
    });

    (this.rectanglesStart || []).forEach((item) => {
      const { entity, initialState } = item;
      if (!entity) return;
      entity.clearRectEdit?.();
      if (initialState && typeof entity.applyTransformState === 'function') {
        entity.applyTransformState(initialState);
      }
    });
  }

  commitMoveCommand({ skipTargetLog = false, dragMeta = null } = {}) {
    let hasMoved = false;
    let appliedDelta = null;

    const entitiesData = (this.entitiesStart || [])
      .filter((i) => i.entity)
      .map((item) => {
        const paperItem = item.paperItem || item.entity?.paperItem || item.entity;
        const domain = item.entity?.paperItem ? item.entity : paperItem?.data?.entity;
        const isPath = item.isPath;
        const finalTransformState = item.hasDomainTransform && typeof domain?.getTransformState === 'function'
          ? domain.getTransformState()
          : null;
        const finalPos = isPath
          ? null
          : isPointEntityItem(paperItem)
            ? paperItem.bounds.center.clone()
            : item.entity.position.clone();
        const finalSegments = isPath && Array.isArray(paperItem?.segments)
          ? paperItem.segments.map((s) => ({
              point: s.point.clone(),
              handleIn: s.handleIn.clone(),
              handleOut: s.handleOut.clone()
            }))
          : null;

        if (isPath) {
          const movedIdx = finalSegments.findIndex(
            (s, idx) =>
              !s.point.equals(item.initialSegments[idx].point) ||
              !s.handleIn.equals(item.initialSegments[idx].handleIn) ||
              !s.handleOut.equals(item.initialSegments[idx].handleOut)
          );
          if (movedIdx !== -1) {
            hasMoved = true;
            if (!appliedDelta) {
              appliedDelta = finalSegments[movedIdx].point.subtract(item.initialSegments[movedIdx].point);
            }
          }
        } else if (finalPos && item.initialPos && !finalPos.equals(item.initialPos)) {
          hasMoved = true;
          if (!appliedDelta) {
            appliedDelta = finalPos.subtract(item.initialPos);
          }
        }

        return {
          entity: item.entity,
          isPath,
          initialPos: item.initialPos ? item.initialPos.clone() : null,
          finalPos,
          initialTransformState: item.initialTransformState || null,
          finalTransformState,
          initialSegments: item.initialSegments,
          finalSegments
        };
      });

    const segmentsData = (this.segmentsStart || [])
      .filter((i) => i.segment && i.path)
      .map((item) => {
        const finalPt = item.segment.point.clone();
        const finalHandleIn = item.segment.handleIn.clone();
        const finalHandleOut = item.segment.handleOut.clone();
        if (!finalPt.equals(item.initialPt)) {
          hasMoved = true;
          if (!appliedDelta) {
            appliedDelta = finalPt.subtract(item.initialPt);
          }
        }
        return { ...item, finalPt, finalHandleIn, finalHandleOut };
      });

    const handlesData = (this.handlesStart || [])
      .filter((i) => i.segment && i.path)
      .map((item) => {
        const finalVector = item.segment[item.handleType].clone();
        if (!finalVector.equals(item.initialVector)) {
          hasMoved = true;
          if (!appliedDelta) {
            appliedDelta = finalVector.subtract(item.initialVector);
          }
        }
        return { ...item, finalVector };
      });

    const parametricGripsData = (this.parametricGripsStart || [])
      .filter((i) => i.entity)
      .map((item) => {
        const { entity, initialState, initialCenter, grips, isWholeMove } = item;
        const finalState = typeof entity.getTransformState === 'function'
          ? entity.getTransformState()
          : null;
        if (typeof entity.endTransform === 'function') {
          entity.endTransform();
        }
        const movedCenter = isWholeMove && initialCenter && entity.center && !entity.center.equals(initialCenter);
        const movedGrip = !isWholeMove && grips.some((g) => {
          if (!g.initialPt || typeof entity.getGrips !== 'function') return false;
          const rawGrips = entity.getGrips();
          const gripList = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
          const cur = gripList.find((gd) => gd?.id === g.gripId);
          return Boolean(cur?.point && !cur.point.equals(g.initialPt));
        });
        if (movedCenter || movedGrip) {
          hasMoved = true;
          if (!appliedDelta && movedCenter) {
            appliedDelta = entity.center.subtract(initialCenter);
          }
        }
        return {
          entity,
          initialState,
          finalState
        };
      });

    (this.rectanglesStart || []).forEach((item) => {
      const { entity, initialState } = item;
      if (!entity) return;
      const finalState = entity.getRectTransformState?.() || null;
      const isValidSize = typeof entity.hasValidDimensions === 'function' ? entity.hasValidDimensions() : true;
      entity.clearRectEdit?.();
      if (!isValidSize && initialState && typeof entity.applyTransformState === 'function') {
        entity.applyTransformState(initialState);
        return;
      }
      const moved = Boolean(
        initialState?.points &&
        finalState?.points &&
        initialState.points.some((pt, idx) => {
          const fPt = finalState.points[idx];
          return fPt && (Math.abs(fPt.x - pt.x) > 1e-6 || Math.abs(fPt.y - pt.y) > 1e-6);
        })
      );
      if (moved) {
        hasMoved = true;
        parametricGripsData.push({
          entity,
          initialState,
          finalState
        });
      }
    });

    if (hasMoved) {
      this.service.executeCommand(
        new MoveCommand(this.service, {
          type: 'mixed',
          entities: entitiesData,
          segments: segmentsData,
          handles: handlesData,
          parametricGrips: parametricGripsData,
          dragMeta,
          skipExecuteLog: Boolean(skipTargetLog)
        })
      );
    }

    return { hasMoved, delta: appliedDelta };
  }
}