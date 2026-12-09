/**
 * tools/select/MixedDragSnapshot.js - Captura, aplicación de deltas y MoveCommand para arrastre mixto
 */

import { MoveCommand } from '../../services/commands/cadCommands.js';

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
      const isParametricCircular = Boolean(
        domain?.type === 'circle' || domain?.type === 'arc' ||
        paperItem?.data?.isCircleEntity || paperItem?.data?.isArcEntity
      );
      const isPath = Boolean(paperInst && paperItem instanceof paperInst.Path && !isPoint && !isParametricCircular);
      return {
        entity: domain || ent,
        paperItem,
        isPath,
        initialPos: isPoint
          ? (paperItem.bounds ? paperItem.bounds.center.clone() : paperItem.position.clone())
          : (domain ? domain.position.clone() : paperItem.position.clone()),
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

    this.segmentsStart = (this.service.selectedSegments || [])
      .filter((s) => s && s.path && !selectedPaperSet.has(s.path) && !excludedSet.has(s.path))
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
  }

  getIgnoreContext() {
    const movedEntities = Array.from(
      new Set([
        ...(this.entitiesStart || []).map((i) => i.paperItem || i.entity?.paperItem || i.entity).filter(Boolean),
        ...(this.extraIgnoreEntities || [])
      ])
    );
    const segmentPaths = (this.segmentsStart || []).map((i) => i.path).filter(Boolean);
    const handlePaths = (this.handlesStart || []).map((i) => i.path).filter(Boolean);
    const ignoreSegments = Array.from(
      new Set([
        ...(this.segmentsStart || []).map((i) => i.segment).filter(Boolean),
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

    return {
      movedEntities,
      allAffectedEntities: Array.from(new Set([...movedEntities, ...segmentPaths, ...handlePaths])),
      ignoreSegments,
      ignoreHandles
    };
  }

  applyDelta(globalDelta) {
    (this.entitiesStart || []).forEach((item) => {
      if (!item.entity) return;
      const paperItem = item.paperItem || item.entity?.paperItem || item.entity;
      if (item.isPath && item.initialSegments && Array.isArray(paperItem?.segments)) {
        paperItem.segments.forEach((seg, idx) => {
          if (item.initialSegments[idx]) {
            seg.point = item.initialSegments[idx].point.add(globalDelta);
          }
        });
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
  }

  commitMoveCommand({ skipTargetLog = false, dragMeta = null } = {}) {
    let hasMoved = false;
    let appliedDelta = null;

    const entitiesData = (this.entitiesStart || [])
      .filter((i) => i.entity)
      .map((item) => {
        const paperItem = item.paperItem || item.entity?.paperItem || item.entity;
        const isPath = item.isPath;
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

    if (hasMoved) {
      this.service.executeCommand(
        new MoveCommand(this.service, {
          type: 'mixed',
          entities: entitiesData,
          segments: segmentsData,
          handles: handlesData,
          dragMeta,
          skipExecuteLog: Boolean(skipTargetLog)
        })
      );
    }

    return { hasMoved, delta: appliedDelta };
  }
}