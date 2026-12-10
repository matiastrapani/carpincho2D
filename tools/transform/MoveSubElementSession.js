/**
 * tools/transform/MoveSubElementSession.js - Gestión de sesiones de edición de rectángulos,
 * grips paramétricos y bandas visuales de subelementos durante MoveTool.
 */

import { TransformEntityCommand, ReplaceEntityCommand } from '../../services/commands/cadCommands.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { CAD_THEME } from '../../config/cadTheme.js';

export class MoveSubElementSession {
  constructor(tool) {
    this.tool = tool;
    this._rectEditEntries = [];
    this._parametricGripEntries = [];
    this._subElementDisplacementBand = null;
    this._parametricRadialBand = null;
    this._parametricDestGripMarker = null;
  }

  get service() {
    return this.tool.service;
  }

  get runtime() {
    return this.tool.runtime;
  }

  get paper() {
    return this.tool.paper;
  }

  begin(startPt) {
    this._beginRectEditSessions(startPt);
    this._beginParametricGripSessions();

    const excludeEntities = [];
    const extraIgnoreEntities = [];
    const extraIgnoreSegments = [];

    for (const { rectEnt, mode } of this._rectEditEntries) {
      const paperItem = rectEnt?.paperItem;
      if (!paperItem) continue;
      excludeEntities.push(paperItem);

      if (mode === 'move') {
        extraIgnoreEntities.push(paperItem);
      } else if (mode === 'edge' && rectEnt._editSession) {
        const segs = paperItem.segments || [];
        const { i0, i1 } = rectEnt._editSession;
        if (segs[i0]) extraIgnoreSegments.push(segs[i0]);
        if (segs[i1]) extraIgnoreSegments.push(segs[i1]);
      } else if (mode === 'vertex' && rectEnt._editSession) {
        const segs = paperItem.segments || [];
        const { vIdx, uIdx, vAdjIdx } = rectEnt._editSession;
        if (segs[vIdx]) extraIgnoreSegments.push(segs[vIdx]);
        if (segs[uIdx]) extraIgnoreSegments.push(segs[uIdx]);
        if (segs[vAdjIdx]) extraIgnoreSegments.push(segs[vAdjIdx]);
      }
    }

    for (const entry of this._parametricGripEntries) {
      if (entry.paperItem) {
        excludeEntities.push(entry.paperItem);
        extraIgnoreEntities.push(entry.paperItem);
      }
    }

    return { excludeEntities, extraIgnoreEntities, extraIgnoreSegments };
  }

  update(destPoint, delta) {
    if (this._rectEditEntries.length > 0) {
      for (const { rectEnt } of this._rectEditEntries) {
        rectEnt.updateRectEdit(destPoint);
      }
    }
    if (this._parametricGripEntries.length > 0) {
      this._updateParametricGripSessions(delta);
    }
    this._syncSubElementDisplacementBand(delta);
  }

  commit(destPoint, delta) {
    if (this._rectEditEntries.length > 0) {
      for (const { rectEnt } of this._rectEditEntries) {
        rectEnt.updateRectEdit(destPoint);
      }
      this._commitRectEditSessions();
    }
    if (this._parametricGripEntries.length > 0) {
      this._updateParametricGripSessions(delta);
      this._commitParametricGripSessions();
    }
  }

  clear({ restore = false } = {}) {
    this._clearRectEditSessions({ restore });
    this._clearParametricGripSessions({ restore });
    this.clearVisualGuides();
  }

  clearVisualGuides() {
    if (this._subElementDisplacementBand) {
      this._subElementDisplacementBand.remove();
      this._subElementDisplacementBand = null;
    }
    if (this._parametricRadialBand) {
      this._parametricRadialBand.remove();
      this._parametricRadialBand = null;
    }
    if (this._parametricDestGripMarker) {
      this._parametricDestGripMarker.remove();
      this._parametricDestGripMarker = null;
    }
  }

  getSingleEdgeNormalDir() {
    if (this._rectEditEntries.length !== 1) return null;
    const entry = this._rectEditEntries[0];
    if (entry.mode !== 'edge') return null;
    return entry.rectEnt?._editSession?.normalDir || null;
  }

  projectPointOntoSingleEdgeNormal(basePoint, pt) {
    const normalDir = this.getSingleEdgeNormalDir();
    if (!normalDir || !basePoint || !pt) return pt;
    const proj = pt.subtract(basePoint).dot(normalDir);
    return basePoint.add(normalDir.multiply(proj));
  }

  hasInvalidParametricSolution() {
    return this._parametricGripEntries.some((entry) => entry.isSolutionValid === false);
  }

  syncParametricHudFeedback(delta) {
    if (this._rectEditEntries.length !== 0 || this._parametricGripEntries.length !== 1) return;
    const entry = this._parametricGripEntries[0];
    if (entry.mode !== 'single' || entry.gripId === 'center' || !entry.domain?.center || !entry.initialGripPt) return;

    const toPt = entry.initialGripPt.add(delta);
    const isEllipse = entry.domain.type === 'ellipse';
    const isFocalGrip = isEllipse && (entry.gripId === 'f1' || entry.gripId === 'f2');
    const isSolutionValid = entry.isSolutionValid !== false;
    const rbColor = isSolutionValid
      ? this.runtime.hud?.resolveSelectionRubberBandColor?.()
      : (CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444');

    if (isFocalGrip) {
      const { grips } = entry.domain.getGrips();
      const oppFocusId = entry.gripId === 'f1' ? 'f2' : 'f1';
      const oppFocusPt = (grips || []).find((g) => g.id === oppFocusId)?.point || entry.domain.center;
      const focalSep = oppFocusPt.getDistance(toPt);
      const axisVec = toPt.subtract(oppFocusPt);
      let majorAngle = -axisVec.angle;
      if (majorAngle < 0) majorAngle += 360;
      this.runtime.hud?.updateFeedbackLabels?.(oppFocusPt, toPt, {
        primaryLabel: '2c',
        primaryValue: focalSep,
        secondaryText: `A: ${majorAngle.toFixed(1)}°`,
        color: rbColor,
        hideAngle: false,
        force: true
      });
    } else {
      const isXAxis = entry.gripId === 'e' || entry.gripId === 'w';
      const semiVal = isEllipse
        ? (isXAxis ? entry.domain.radiusX : entry.domain.radiusY)
        : entry.domain.radius;
      this.runtime.hud?.updateFeedbackLabels?.(entry.domain.center, toPt, {
        primaryLabel: isEllipse ? (isXAxis ? 'Rx' : 'Ry') : 'R',
        primaryValue: semiVal,
        color: rbColor,
        hideAngle: isEllipse,
        force: true
      });
    }
  }

  _beginRectEditSessions(startPt) {
    this._clearRectEditSessions({ restore: false });
    const handledPaperItems = new Set();
    const selectedEnts = this.service?.selectedEntities || [];

    for (const rawEnt of selectedEnts) {
      const rectEnt = this.tool._resolveRectDomain(rawEnt);
      if (rectEnt?.paperItem && rectEnt.beginRectEdit('move', null, startPt)) {
        this._rectEditEntries.push({ rectEnt, mode: 'move' });
        handledPaperItems.add(rectEnt.paperItem);
      }
    }

    const editingEnts = this.service?.editingEntities || [];
    for (const rawEnt of editingEnts) {
      const rectEnt = this.tool._resolveRectDomain(rawEnt);
      const rectPaperItem = rectEnt?.paperItem;
      if (!rectEnt || !rectPaperItem || handledPaperItems.has(rectPaperItem)) continue;

      const hasHandlesOnRect = (this.service?.selectedHandles || []).some(
        (h) => h?.segment?.path === rectPaperItem
      );
      if (hasHandlesOnRect) continue;

      const rectSegs = (this.service?.selectedSegments || []).filter(
        (s) => s?.path === rectPaperItem
      );
      if (rectSegs.length === 0) continue;

      const pathSegs = rectPaperItem.segments || [];
      const selectedCurvesCount = Array.isArray(rectPaperItem.curves)
        ? rectPaperItem.curves.filter((c) => this.service.isSelectedCurve?.(c)).length
        : 0;

      const hasOppositePair =
        rectSegs.length === 2 &&
        pathSegs.indexOf(rectSegs[0]) >= 0 &&
        pathSegs.indexOf(rectSegs[1]) >= 0 &&
        ((pathSegs.indexOf(rectSegs[0]) + 2) % 4) === pathSegs.indexOf(rectSegs[1]);

      const hasConsecutiveEdgesOrMulti =
        selectedCurvesCount >= 2 || rectSegs.length >= 3;

      let mode = null;
      let target = null;

      if (hasOppositePair || hasConsecutiveEdgesOrMulti) {
        mode = 'move';
        target = { segment: rectSegs[0] };
      } else if (rectSegs.length === 1) {
        mode = 'vertex';
        target = { segment: rectSegs[0] };
      } else if (rectSegs.length === 2 && Array.isArray(rectPaperItem.curves)) {
        const matchingCurve = rectPaperItem.curves.find(
          (c) =>
            (c.segment1 === rectSegs[0] && c.segment2 === rectSegs[1]) ||
            (c.segment1 === rectSegs[1] && c.segment2 === rectSegs[0])
        );
        if (matchingCurve) {
          mode = 'edge';
          target = { curve: matchingCurve, segment: rectSegs[0] };
        }
      }

      if (mode && rectEnt.beginRectEdit(mode, target, startPt)) {
        this._rectEditEntries.push({ rectEnt, mode });
        handledPaperItems.add(rectPaperItem);
      }
    }
  }

  _commitRectEditSessions() {
    if (this._rectEditEntries.length === 0) return false;
    let committedAny = false;
    for (const { rectEnt } of this._rectEditEntries) {
      const initialState = rectEnt.getInitialRectTransformState?.();
      const finalState = rectEnt.getRectTransformState?.();
      const isValidSize = typeof rectEnt.hasValidDimensions === 'function' ? rectEnt.hasValidDimensions() : true;
      rectEnt.clearRectEdit?.();

      if (isValidSize && initialState && finalState) {
        const cmd = new TransformEntityCommand(this.service, rectEnt, initialState, finalState);
        this.service.executeCommand(cmd);
        committedAny = true;
      } else if (initialState) {
        rectEnt.applyTransformState(initialState);
      }
    }
    this._rectEditEntries = [];
    return committedAny;
  }

  _clearRectEditSessions({ restore = false } = {}) {
    for (const { rectEnt } of this._rectEditEntries) {
      const initialState = rectEnt.getInitialRectTransformState?.();
      rectEnt.clearRectEdit?.();
      if (restore && initialState) {
        rectEnt.applyTransformState(initialState);
      }
    }
    this._rectEditEntries = [];
  }

  _beginParametricGripSessions() {
    this._clearParametricGripSessions({ restore: false });
    const selectedPaperSet = new Set(
      (this.service?.selectedEntities || []).map((e) => e?.paperItem || e).filter(Boolean)
    );
    const editingPaperSet = new Set(
      (this.service?.editingEntities || []).map((e) => e?.paperItem || e).filter(Boolean)
    );

    const gripsByPaper = new Map();
    (this.service?.selectedParametricGrips || []).forEach((entry) => {
      const domain = entry?.entity?.paperItem ? entry.entity : entry?.entity?.data?.entity;
      const paperItem = domain?.paperItem;
      const isCircular = domain?.type === 'circle' || domain?.type === 'arc' || domain?.type === 'ellipse';
      if (!domain || !isCircular || !paperItem || selectedPaperSet.has(paperItem) || !editingPaperSet.has(paperItem)) return;
      if (!gripsByPaper.has(paperItem)) {
        gripsByPaper.set(paperItem, { domain, paperItem, gripIds: new Set() });
      }
      if (entry.gripId) gripsByPaper.get(paperItem).gripIds.add(entry.gripId);
    });

    gripsByPaper.forEach(({ domain, paperItem, gripIds }) => {
      const ids = Array.from(gripIds);
      if (ids.length === 0) return;
      const initialState = domain.getTransformState();
      if (ids.length >= 2 || ids.includes('center')) {
        this._parametricGripEntries.push({ domain, paperItem, mode: 'whole', initialState });
        return;
      }
      const gripId = ids[0];
      const { grips } = domain.getGrips();
      const gripDef = (grips || []).find((g) => g.id === gripId);
      if (!gripDef?.point) return;
      this._parametricGripEntries.push({
        domain,
        paperItem,
        mode: 'single',
        gripId,
        initialGripPt: gripDef.point.clone(),
        initialState,
        isSolutionValid: true
      });
    });
  }

  _updateParametricGripSessions(delta) {
    for (const entry of this._parametricGripEntries) {
      entry.domain.applyTransformState(entry.initialState);
      if (entry.mode === 'whole') {
        entry.isSolutionValid = true;
        entry.domain.moveBy(delta);
      } else if (entry.mode === 'single') {
        const nextGripPt = entry.initialGripPt.add(delta);
        entry.domain.startTransform();
        entry.domain.onGripDrag(entry.gripId, nextGripPt, entry.initialGripPt, {});
        entry.isSolutionValid = entry.domain._isGripSolutionValid !== false;
        entry.domain.endTransform();
      }
    }
  }

  _commitParametricGripSessions() {
    if (this._parametricGripEntries.length === 0) return;
    for (const entry of this._parametricGripEntries) {
      const finalState = entry.domain.getTransformState();
      if (entry.domain.type === 'ellipse' && entry.domain.focalDistance <= 1e-3 && this.paper) {
        const oldPaper = entry.domain.paperItem;
        const avgRadius = (entry.domain.radiusX + entry.domain.radiusY) * 0.5;
        const circleEntity = CircleEntity.create(entry.domain.center, avgRadius, {
          paper: this.paper,
          isDynamic: oldPaper?.data?.isDynamicStroke !== false,
          baseWidth: oldPaper?.data?.baseStrokeWidth ?? 1,
          rotationAngle: entry.domain.rotationAngle,
          layerId: oldPaper?.data?.layerId
        });
        if (circleEntity) {
          const newPaper = circleEntity.paperItem;
          newPaper.data.origStrokeColor = oldPaper?.data?.origStrokeColor;
          newPaper.data.origFillColor = oldPaper?.data?.origFillColor;
          newPaper.data.colorByLayer = oldPaper?.data?.colorByLayer;
          newPaper.data.strokeWidthByLayer = oldPaper?.data?.strokeWidthByLayer;
          newPaper.data.opacityByLayer = oldPaper?.data?.opacityByLayer;
          newPaper.data.origOpacity = oldPaper?.data?.origOpacity;
          circleEntity.name = this.runtime?.generateNextEntityName?.('Círculo') || 'Círculo';
          if (entry.initialState) {
            entry.domain.applyTransformState(entry.initialState);
          }
          const replaceCmd = new ReplaceEntityCommand(this.service, entry.domain, circleEntity);
          this.service.executeCommand(replaceCmd);
          continue;
        }
      }
      if (entry.initialState && finalState) {
        const cmd = new TransformEntityCommand(this.service, entry.domain, entry.initialState, finalState);
        this.service.executeCommand(cmd);
      }
    }
    this._parametricGripEntries = [];
  }

  _clearParametricGripSessions({ restore = false } = {}) {
    for (const entry of this._parametricGripEntries) {
      if (restore && entry.initialState) {
        entry.domain.applyTransformState(entry.initialState);
      }
    }
    this._parametricGripEntries = [];
  }

  _syncSubElementDisplacementBand(delta = null) {
    if (this._rectEditEntries.length === 0 && this._parametricGripEntries.length === 1 && delta) {
      const entry = this._parametricGripEntries[0];
      if (entry.mode === 'single' && entry.initialGripPt) {
        const fromPt = entry.initialGripPt;
        const toPt = fromPt.add(delta);
        const isSolutionValid = entry.isSolutionValid !== false;
        const isFocalGrip = entry.gripId === 'f1' || entry.gripId === 'f2';
        const strokeColor = isSolutionValid
          ? this.tool._resolveSelectionGuideColor()
          : (CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444');

        if (entry.domain?.center && entry.gripId !== 'center') {
          const { grips } = entry.domain.getGrips();
          const oppFocusId = entry.gripId === 'f1' ? 'f2' : 'f1';
          const oppFocusPt = isFocalGrip
            ? ((grips || []).find((g) => g.id === oppFocusId)?.point || entry.domain.center)
            : entry.domain.center;
          const radialSynced = this.tool.syncLineGuide(this._parametricRadialBand, oppFocusPt, toPt, { valid: isSolutionValid });
          if (strokeColor) radialSynced.strokeColor = strokeColor;
          this._parametricRadialBand = radialSynced;
        }

        const hudLayer = this.tool.getHudLayer?.();
        const zoom = this.paper?.view?.zoom || 1;
        const cfg = CAD_THEME.handles || {};
        const basePx = isFocalGrip
          ? ((cfg.bezierHandleSizePx || 6.0) + 0.5)
          : (cfg.anchorSizeSelectedPx || 7.5);
        const side = basePx / zoom;
        if (this._parametricDestGripMarker) {
          this._parametricDestGripMarker.remove();
          this._parametricDestGripMarker = null;
        }
        if (hudLayer && this.paper) {
          const markerStroke = isSolutionValid ? (cfg.anchorStrokeSelected || '#ffff00') : strokeColor;
          const marker = new this.paper.Path.Rectangle({
            point: [toPt.x - side / 2, toPt.y - side / 2],
            size: [side, side],
            fillColor: cfg.anchorFillSelected || '#10141D',
            strokeColor: markerStroke,
            strokeWidth: (cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom,
            insert: false,
            guide: true,
            data: { isAuxiliary: true }
          });
          hudLayer.addChild(marker);
          this._parametricDestGripMarker = marker;
        }

        if (this.tool.basePoint && this.tool.basePoint.getDistance(fromPt) < 1e-4) {
          if (this._subElementDisplacementBand) {
            this._subElementDisplacementBand.remove();
            this._subElementDisplacementBand = null;
          }
          return;
        }
        const synced = this.tool.syncLineGuide(this._subElementDisplacementBand, fromPt, toPt, { valid: isSolutionValid });
        if (strokeColor) synced.strokeColor = strokeColor;
        this._subElementDisplacementBand = synced;
        return;
      }
    }

    if (this._rectEditEntries.length !== 1) {
      this.clearVisualGuides();
      return;
    }

    const { rectEnt, mode } = this._rectEditEntries[0];
    const editSession = rectEnt?._editSession;
    if (!editSession || !this.paper) {
      this.clearVisualGuides();
      return;
    }

    let fromPt = null;
    let toPt = null;

    if (mode === 'vertex') {
      fromPt = editSession.startPoints?.[editSession.vIdx] || null;
      toPt = rectEnt?.getEditedVertexPoint?.() || null;
      if (fromPt && this.tool.basePoint && this.tool.basePoint.getDistance(fromPt) < 1e-4) {
        this.clearVisualGuides();
        return;
      }
    } else if (mode === 'edge') {
      const { i0, i1, startPoints } = editSession;
      const segs = rectEnt?.paperItem?.segments || [];
      if (startPoints?.[i0] && startPoints?.[i1] && segs[i0]?.point && segs[i1]?.point) {
        fromPt = startPoints[i0].add(startPoints[i1]).multiply(0.5);
        toPt = segs[i0].point.add(segs[i1].point).multiply(0.5);
      }
    }

    if (!fromPt || !toPt) {
      this.clearVisualGuides();
      return;
    }

    const strokeColor = this.tool._resolveSelectionGuideColor();
    const synced = this.tool.syncLineGuide(this._subElementDisplacementBand, fromPt, toPt, { valid: true });
    if (strokeColor) synced.strokeColor = strokeColor;
    this._subElementDisplacementBand = synced;
  }
}
