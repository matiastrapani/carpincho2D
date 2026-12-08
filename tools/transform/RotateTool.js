/**
 * tools/transform/RotateTool.js - Herramienta Rotar con ángulo directo o por referencia y modo Copiar=Sí/No
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { SegmentChainCloner } from './SegmentChainCloner.js';
import { BatchTransformCommand, CopyEntitiesCommand } from '../../services/commands/BatchTransformCommands.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { CAD_THEME } from '../../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

const MIN_VEC_LENGTH = 1e-4;

export class RotateTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'rotate', { allowSubElements: true });
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, this.selectionPhase);
    this.copyMode = false;
    this.sourceEntries = []; // [{ entity, paperItem, initialState }]
    this.sourceSegmentChains = [];
    this.subElementTargets = []; // [{ domain, paperItem, initialState, segments, handles }]
    this.rectSubElementTargets = []; // [{ domain, paperItem, mode, initialAnchorPt, initialState }]
    this.looseSubElementsCount = 0;
    this.copyPreviewItems = []; // [{ ghost, originItem }]
    this.refPoint = null;
    this.copiesPlacedCount = 0;

    this.guideLine1 = null;
    this.guideLine2 = null;
    this.guideArc = null;
    this.resolvedGuideColor = null;
  }

  _getCurrentOptions() {
    const { options } = CAD_CATALOG.tools.rotate;
    const copyOpt = this.copyMode
      ? { ...options.copyOn, active: true }
      : { ...options.copyOff, active: false };

    if (this.phase === 'PICK_BASE_POINT') {
      return [copyOpt];
    }

    if (this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT') {
      const list = [copyOpt, { ...options.undo, active: false }];
      if (this.copyMode && this.copiesPlacedCount > 0) {
        list.push({ ...options.finish, active: false });
      }
      return list;
    }
    return [];
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.rotate;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') {
      this.setStep(prompts.select, { options });
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.setStep(prompts.basePoint, { options });
      return;
    }
    if (this.phase === 'PICK_REF_POINT') {
      this.setStep(prompts.refPoint, { options });
      return;
    }
    this.setStep(prompts.destPoint, { options });
  }

  onActivate() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.lastCursorPoint = null;
    this.copiesPlacedCount = 0;
    this.resolvedGuideColor = null;
    this._clearDragHold();

    const plan = this.chainCloner.extractSelectionPlan();
    if (plan.hasAnyTarget) {
      this._enterBasePointPhase(plan);
    } else {
      this.phase = 'SELECT_OBJECTS';
      this.refreshCursorMode();
      this.selectionPhase.refreshSelectionVisuals();
    }
  }

  _resolveEntityDisplayColor(item) {
    if (!item) return null;
    const layerId = String(item.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime?.layerManager?.layers?.get(layerId);
    const isByLayer = !item.data?.color || item.data?.color === 'BYLAYER';
    const raw = isByLayer
      ? (layer?.color || item.data?.origStrokeColor || item.strokeColor)
      : item.data.color;
    if (!raw) return null;
    const c = new this.paper.Color(raw);
    return c.toCSS ? c.toCSS(false) : String(raw);
  }

  _computeSelectionGuideColor() {
    return this.runtime.hud?.resolveSelectionRubberBandColor?.() || null;
  }

  _hasValidSelection() {
    return this.chainCloner.extractSelectionPlan().hasAnyTarget;
  }

  _getSelectionSummary(plan = null) {
    const activePlan = plan || this.chainCloner.extractSelectionPlan();
    const entCount = activePlan.rawEntities.length;
    const segCount = activePlan.segmentChains.reduce((acc, ch) => acc + ch.curveCount, 0);
    const parts = [];

    if (entCount === 1) {
      const ent = activePlan.rawEntities[0];
      parts.push(ent?.name || ent?.data?.name || '1 entidad');
    } else if (entCount > 1) {
      parts.push(`${entCount} entidades`);
    }

    if (segCount === 1) {
      parts.push('1 segmento');
    } else if (segCount > 1) {
      parts.push(`${segCount} segmentos`);
    }

    if (parts.length === 0 && (activePlan.validSegments.length > 0 || activePlan.validHandles.length > 0)) {
      const subTotal = activePlan.validSegments.length + activePlan.validHandles.length;
      parts.push(subTotal === 1 ? '1 subelemento' : `${subTotal} subelementos`);
    }

    return parts.length > 0 ? parts.join(', ') : '1 entidad';
  }

  _enterBasePointPhase(precomputedPlan = null) {
    const { logs } = CAD_CATALOG.tools.rotate;
    const plan = precomputedPlan || this.chainCloner.extractSelectionPlan();

    if (!plan.hasAnyTarget) {
      this.logTagged(logs.needSelection);
      return false;
    }

    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.phase = 'PICK_BASE_POINT';
    this.basePoint = null;
    this.refreshCursorMode();
    this._refreshView();

    const summary = this._getSelectionSummary(plan);
    const emitInsideGroup = () => {
      const cm = this.runtime?.consoleManager;
      if (cm && !cm.hasActiveCommandGroup?.()) {
        cm.beginCommandGroup();
      }
      this.logTagged(summary);
      if (this.copyMode) {
        if (!plan.hasCopyableTarget && plan.looseCount > 0) {
          this.logTagged(logs.onlyLooseSubElements);
        } else if (plan.looseCount > 0) {
          this.logTagged(logs.ignoredLooseSubElements({ count: plan.looseCount }));
        }
      }
      this._announceStep();
    };

    if (this.runtime?.isChangingTool) {
      queueMicrotask(emitInsideGroup);
    } else {
      emitInsideGroup();
    }
    return true;
  }

  _buildSnapshotState(domain, paperItem) {
    const hasDomainTransform = Boolean(domain && typeof domain.getTransformState === 'function');
    const snapshotItem = !hasDomainTransform && typeof paperItem.clone === 'function'
      ? paperItem.clone({ insert: false })
      : null;
    const state = hasDomainTransform
      ? domain.getTransformState()
      : {
          position: paperItem.position ? paperItem.position.clone() : null,
          matrix: paperItem.matrix ? paperItem.matrix.clone() : null,
          rotation: paperItem.rotation || 0
        };
    if (snapshotItem) state._snapshotItem = snapshotItem;
    return state;
  }

  _resolveRectDomain(ent) {
    if (!ent) return null;
    const domain =
      (ent.type === 'rectangle' ? ent : null) ||
      ent.data?.entity ||
      ent.paperItem?.data?.entity ||
      null;
    return domain?.type === 'rectangle' && typeof domain.beginRectEdit === 'function' ? domain : null;
  }

  _captureSourceEntries() {
    const plan = this.chainCloner.extractSelectionPlan();
    this.sourceSegmentChains = plan.segmentChains;
    this.looseSubElementsCount = plan.looseCount;

    this.sourceEntries = plan.rawEntities
      .map((raw) => {
        const domain = this.service._resolveDomainEntity(raw);
        const paperItem = raw?.paperItem || raw;
        if (!paperItem) return null;
        const initialState = this._buildSnapshotState(domain, paperItem);
        return { entity: domain || paperItem, domain, paperItem, initialState };
      })
      .filter(Boolean);

    this.rectSubElementTargets = [];
    const handledRectPaperItems = new Set(
      this.sourceEntries.map((e) => e.paperItem).filter(Boolean)
    );

    const rectSegmentsByPath = new Map();
    plan.validSegments.forEach((seg) => {
      const pathItem = seg?.path;
      if (!pathItem || handledRectPaperItems.has(pathItem)) return;
      if (!rectSegmentsByPath.has(pathItem)) {
        rectSegmentsByPath.set(pathItem, []);
      }
      rectSegmentsByPath.get(pathItem).push(seg);
    });

    rectSegmentsByPath.forEach((rectSegs, rectPaperItem) => {
      const rectEnt = this._resolveRectDomain(rectPaperItem);
      if (!rectEnt || !rectEnt.isOrthogonalRectangle?.()) return;

      const hasHandlesOnRect = plan.allSelectedHandles.some(
        (h) => h?.segment?.path === rectPaperItem
      );
      if (hasHandlesOnRect) return;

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

      if (hasOppositePair || hasConsecutiveEdgesOrMulti) {
        const initialState = this._buildSnapshotState(rectEnt, rectPaperItem);
        this.sourceEntries.push({
          entity: rectEnt,
          domain: rectEnt,
          paperItem: rectPaperItem,
          initialState
        });
        handledRectPaperItems.add(rectPaperItem);
        return;
      }

      if (rectSegs.length === 1) {
        const initialAnchorPt = rectSegs[0].point.clone();
        if (rectEnt.beginRectEdit('vertex', { segment: rectSegs[0] }, initialAnchorPt)) {
          this.rectSubElementTargets.push({
            domain: rectEnt,
            paperItem: rectPaperItem,
            mode: 'vertex',
            initialAnchorPt,
            initialState: rectEnt.getInitialRectTransformState()
          });
          handledRectPaperItems.add(rectPaperItem);
        }
      } else if (rectSegs.length === 2 && Array.isArray(rectPaperItem.curves)) {
        const matchingCurve = rectPaperItem.curves.find(
          (c) =>
            (c.segment1 === rectSegs[0] && c.segment2 === rectSegs[1]) ||
            (c.segment1 === rectSegs[1] && c.segment2 === rectSegs[0])
        );
        if (matchingCurve) {
          const initialAnchorPt = matchingCurve.segment1.point
            .add(matchingCurve.segment2.point)
            .multiply(0.5);
          if (rectEnt.beginRectEdit('edge', { curve: matchingCurve, segment: rectSegs[0] }, initialAnchorPt)) {
            this.rectSubElementTargets.push({
              domain: rectEnt,
              paperItem: rectPaperItem,
              mode: 'edge',
              initialAnchorPt,
              initialState: rectEnt.getInitialRectTransformState()
            });
            handledRectPaperItems.add(rectPaperItem);
          }
        }
      }
    });

    const pathMap = new Map();
    const ensurePathGroup = (pathItem) => {
      if (!pathMap.has(pathItem)) {
        const domain = this.service._resolveDomainEntity(pathItem);
        pathMap.set(pathItem, {
          entity: domain || pathItem,
          domain,
          paperItem: pathItem,
          initialState: this._buildSnapshotState(domain, pathItem),
          segments: [],
          handles: []
        });
      }
      return pathMap.get(pathItem);
    };

    plan.validSegments.forEach((seg) => {
      if (handledRectPaperItems.has(seg.path)) return;
      const group = ensurePathGroup(seg.path);
      const hasHandleIn = plan.allSelectedHandles.some((h) => h?.segment === seg && h.type === 'handleIn');
      const hasHandleOut = plan.allSelectedHandles.some((h) => h?.segment === seg && h.type === 'handleOut');
      group.segments.push({
        segment: seg,
        initialPt: seg.point.clone(),
        initialHandleIn: seg.handleIn.clone(),
        initialHandleOut: seg.handleOut.clone(),
        hasHandleIn,
        hasHandleOut
      });
    });

    plan.validHandles.forEach((h) => {
      if (handledRectPaperItems.has(h.segment.path)) return;
      const group = ensurePathGroup(h.segment.path);
      group.handles.push({
        segment: h.segment,
        handleType: h.type,
        initialVector: h.segment[h.type].clone()
      });
    });

    this.subElementTargets = Array.from(pathMap.values());
    this.resolvedGuideColor = this._computeSelectionGuideColor();
  }

  _applyStateToEntry(entry, state) {
    if (!entry || !state) return;
    if (entry.domain && typeof entry.domain.applyTransformState === 'function') {
      entry.domain.applyTransformState(state);
      return;
    }
    const snap = state._snapshotItem;
    if (snap && entry.paperItem) {
      if (Array.isArray(snap.segments) && Array.isArray(entry.paperItem.segments)) {
        if (snap.segments.length === entry.paperItem.segments.length) {
          snap.segments.forEach((s, idx) => {
            const targetSeg = entry.paperItem.segments[idx];
            targetSeg.point = s.point.clone();
            targetSeg.handleIn = s.handleIn.clone();
            targetSeg.handleOut = s.handleOut.clone();
          });
        } else {
          entry.paperItem.segments = snap.segments.map((s) => s.clone());
        }
        entry.paperItem.closed = snap.closed;
      }
      if (snap.matrix && entry.paperItem.matrix) {
        entry.paperItem.matrix = snap.matrix.clone();
      } else if (snap.position) {
        entry.paperItem.position = snap.position.clone();
      }
      return;
    }
    if (state.matrix && entry.paperItem?.matrix) {
      entry.paperItem.matrix = state.matrix.clone();
    } else if (entry.paperItem && state.position) {
      entry.paperItem.position = state.position.clone();
    }
  }

  _restoreInitialStates() {
    this.sourceEntries.forEach((entry) => {
      this._applyStateToEntry(entry, entry.initialState);
    });
    this.rectSubElementTargets.forEach((entry) => {
      entry.domain?.applyTransformState?.(entry.initialState);
    });
    this.subElementTargets.forEach((group) => {
      group.segments.forEach((s) => {
        s.segment.point = s.initialPt.clone();
        s.segment.handleIn = s.initialHandleIn.clone();
        s.segment.handleOut = s.initialHandleOut.clone();
      });
      group.handles.forEach((h) => {
        h.segment[h.handleType] = h.initialVector.clone();
      });
    });
  }

  _buildCopyPreviewGhosts() {
    this._clearCopyPreviewGhosts();
    const hudLayer = this.getHudLayer();
    if (!hudLayer || (this.sourceEntries.length === 0 && this.sourceSegmentChains.length === 0)) return;

    const entityGhosts = this.sourceEntries
      .map(({ paperItem }) => {
        if (!paperItem || typeof paperItem.clone !== 'function') return null;
        const ghost = paperItem.clone({ insert: false });
        ghost.guide = true;
        ghost.selected = false;
        if (Array.isArray(ghost.segments)) ghost.segments.forEach((s) => { s.selected = false; });

        if (paperItem.data?.origStrokeColor && ghost.strokeColor) {
          ghost.strokeColor = paperItem.data.origStrokeColor;
        }
        if (paperItem.data?.origFillColor && ghost.fillColor) {
          ghost.fillColor = paperItem.data.origFillColor;
        }
        if (paperItem.data?.origStrokeWidth !== undefined && ghost.strokeWidth !== undefined) {
          ghost.strokeWidth = paperItem.data.origStrokeWidth;
        }
        if (paperItem.data?.origDashArray !== undefined && ghost.dashArray !== undefined) {
          ghost.dashArray = Array.isArray(paperItem.data.origDashArray)
            ? [...paperItem.data.origDashArray]
            : paperItem.data.origDashArray;
        }

        ghost.data = { isAuxiliary: true };
        hudLayer.addChild(ghost);
        return {
          ghost,
          originSnapshot: ghost.clone({ insert: false })
        };
      })
      .filter(Boolean);

    const segmentGhosts = this.sourceSegmentChains
      .map((chain) => {
        const proto = this.chainCloner.createEntityFromSegmentChain(chain);
        const ghost = proto?.paperItem || proto;
        if (!ghost) return null;
        ghost.guide = true;
        ghost.selected = false;
        ghost.data = { isAuxiliary: true };
        hudLayer.addChild(ghost);
        return {
          ghost,
          originSnapshot: ghost.clone({ insert: false })
        };
      })
      .filter(Boolean);

    this.copyPreviewItems = [...entityGhosts, ...segmentGhosts];
  }

  _clearCopyPreviewGhosts() {
    this.copyPreviewItems.forEach(({ ghost }) => ghost?.remove?.());
    this.copyPreviewItems = [];
  }

  _clearRotationGuides() {
    if (this.guideLine1) { this.guideLine1.remove(); this.guideLine1 = null; }
    if (this.guideLine2) { this.guideLine2.remove(); this.guideLine2 = null; }
    if (this.guideArc) { this.guideArc.remove(); this.guideArc = null; }
    this.runtime.hud?.hideFeedbackLabels?.();
  }

  _clearVisualGuides() {
    this._clearCopyPreviewGhosts();
    this._clearRotationGuides();
    super._clearVisualGuides();
  }

  _beginRotationAtCenter(pt) {
    this._captureSourceEntries();
    if (this.sourceEntries.length === 0 && this.subElementTargets.length === 0 && this.rectSubElementTargets.length === 0) return;

    this.basePoint = pt.clone();
    this.refPoint = null;
    this.copiesPlacedCount = 0;
    this._clearDragHold();

    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(this.basePoint);
    }

    this.phase = 'PICK_REF_POINT';
    this._announceStep();
  }

  _setReferencePoint(pt) {
    if (!this.basePoint || !pt) return;
    if (this.basePoint.getDistance(pt) < MIN_VEC_LENGTH) {
      this.logTagged(CAD_CATALOG.tools.rotate.logs.samePoint);
      return;
    }

    this.refPoint = pt.clone();
    this.phase = 'PICK_DEST_POINT';
    if (this.copyMode) {
      this._buildCopyPreviewGhosts();
    }
    this._announceStep();
    this._previewRotationTo(pt, false);
  }

  _resolveRotationTargetPoint(rawPoint, isShift = false) {
    const origin = this.basePoint;
    if (!origin || !rawPoint) return rawPoint;

    const shouldIgnoreSelection = this.phase === 'PICK_DEST_POINT' && !this.copyMode;
    let ignoreItems = null;
    let ignoreSegments = null;
    let ignoreHandles = null;

    if (shouldIgnoreSelection) {
      const entitySet = new Set(
        this.sourceEntries.map((e) => e.paperItem).filter(Boolean)
      );
      const segSet = new Set();
      const handleList = [];

      this.subElementTargets.forEach((group) => {
        const pathSegs = group.paperItem?.segments || [];
        const movingSegs = (group.segments || []).map((s) => s.segment).filter(Boolean);
        movingSegs.forEach((seg) => segSet.add(seg));
        if (group.paperItem && pathSegs.length > 0 && movingSegs.length >= pathSegs.length) {
          entitySet.add(group.paperItem);
        }
        (group.handles || []).forEach((h) => {
          if (h.segment && h.handleType) {
            handleList.push({ segment: h.segment, type: h.handleType });
          }
        });
      });

      this.rectSubElementTargets.forEach((entry) => {
        const paperItem = entry.paperItem;
        const segs = paperItem?.segments || [];
        const editSession = entry.domain?._editSession;
        if (!editSession) return;
        if (entry.mode === 'edge') {
          const { i0, i1 } = editSession;
          if (segs[i0]) segSet.add(segs[i0]);
          if (segs[i1]) segSet.add(segs[i1]);
        } else if (entry.mode === 'vertex') {
          const { vIdx, uIdx, vAdjIdx } = editSession;
          if (segs[vIdx]) segSet.add(segs[vIdx]);
          if (segs[uIdx]) segSet.add(segs[uIdx]);
          if (segs[vAdjIdx]) segSet.add(segs[vAdjIdx]);
        }
      });

      ignoreItems = Array.from(entitySet);
      ignoreSegments = Array.from(segSet);
      ignoreHandles = handleList;
    }

    const resolved = this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: origin,
      disableFromPoint: true,
      isShift,
      ignoreEntities: ignoreItems,
      ignoreSegments,
      ignoreHandles
    });
    const pt = resolved || rawPoint;
    this.runtime.hud?.updateHUD?.(pt);
    return pt;
  }

  _resolveRotationAngleAndTarget(rawPoint, isShift = false) {
    const targetPt = this._resolveRotationTargetPoint(rawPoint, isShift);
    if (!this.basePoint || !this.refPoint || !targetPt) {
      return { targetPt, angleDeg: 0 };
    }
    const refVec = this.refPoint.subtract(this.basePoint);
    const curVec = targetPt.subtract(this.basePoint);
    if (refVec.length < MIN_VEC_LENGTH || curVec.length < MIN_VEC_LENGTH) {
      return { targetPt, angleDeg: 0 };
    }
    const angleDeg = this._computeSignedAngleDeg(refVec, curVec);
    return { targetPt, angleDeg };
  }

  _computeSignedAngleDeg(refVec, targetVec) {
    // En Paper.js (+Y hacia abajo), el ángulo visual antihorario positivo es -angle
    const mathRefAngle = Math.atan2(-refVec.y, refVec.x);
    const mathTargetAngle = Math.atan2(-targetVec.y, targetVec.x);
    let deltaDeg = ((mathTargetAngle - mathRefAngle) * 180) / Math.PI;
    while (deltaDeg <= -180) deltaDeg += 360;
    while (deltaDeg > 180) deltaDeg -= 360;
    return deltaDeg;
  }

  _applyRotationPreview(angleDeg) {
    if (!this.basePoint) return;
    // Paper.js rotate() gira en sentido horario cuando el ángulo es positivo; invertimos signo para antihorario CAD
    const paperAngle = -angleDeg;

    if (this.copyMode) {
      if (this.copyPreviewItems.length === 0) {
        this._buildCopyPreviewGhosts();
      }
      this.copyPreviewItems.forEach(({ ghost, originSnapshot }) => {
        if (originSnapshot) {
          if (Array.isArray(originSnapshot.segments) && Array.isArray(ghost.segments)) {
            ghost.segments = originSnapshot.segments.map((s) => s.clone());
            ghost.closed = originSnapshot.closed;
          }
          if (originSnapshot.matrix && ghost.matrix) {
            ghost.matrix = originSnapshot.matrix.clone();
          } else if (originSnapshot.position) {
            ghost.position = originSnapshot.position.clone();
          }
        }
        if (Math.abs(paperAngle) > 1e-6) {
          ghost.rotate(paperAngle, this.basePoint);
        }
      });
    } else {
      this._restoreInitialStates();
      if (Math.abs(paperAngle) > 1e-6) {
        this.sourceEntries.forEach(({ domain, paperItem }) => {
          paperItem?.rotate?.(paperAngle, this.basePoint);
          domain?.bakeTransformMatrix?.();
        });
        this.rectSubElementTargets.forEach((entry) => {
          const rotatedAnchor = entry.initialAnchorPt.rotate(paperAngle, this.basePoint);
          entry.domain?.updateRectEdit?.(rotatedAnchor);
        });
        this.subElementTargets.forEach((group) => {
          group.segments.forEach((s) => {
            const newPt = s.initialPt.rotate(paperAngle, this.basePoint);
            s.segment.point = newPt;
            const keepHandleInFixed = s.hasHandleOut && !s.hasHandleIn;
            const keepHandleOutFixed = s.hasHandleIn && !s.hasHandleOut;

            if (s.initialHandleIn && !s.initialHandleIn.isZero()) {
              s.segment.handleIn = keepHandleInFixed
                ? s.initialPt.add(s.initialHandleIn).subtract(newPt)
                : s.initialHandleIn.rotate(paperAngle);
            }
            if (s.initialHandleOut && !s.initialHandleOut.isZero()) {
              s.segment.handleOut = keepHandleOutFixed
                ? s.initialPt.add(s.initialHandleOut).subtract(newPt)
                : s.initialHandleOut.rotate(paperAngle);
            }
          });
          group.handles.forEach((h) => {
            const worldTip = h.segment.point.add(h.initialVector);
            const rotatedTip = worldTip.rotate(paperAngle, this.basePoint);
            h.segment[h.handleType] = rotatedTip.subtract(h.segment.point);
          });
        });
      }
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
    }
  }

  _extendRayToMinPx(origin, targetPt, minPx = 50) {
    if (!origin || !targetPt) return targetPt;
    const vec = targetPt.subtract(origin);
    if (vec.length < MIN_VEC_LENGTH) return targetPt;
    const minWorldLen = minPx / (this.paper?.view?.zoom || 1);
    return vec.length >= minWorldLen
      ? targetPt
      : origin.add(vec.normalize().multiply(minWorldLen));
  }

  _syncRotationGuides(cursorPt, refPt, angleDeg) {
    const hudLayer = this.getHudLayer();
    const baseStyle = this.resolvePreviewStyle({ valid: true });
    const guideColor =
      this.runtime.hud?.resolveSelectionRubberBandColor?.() ||
      baseStyle.color;

    const styleLine = (line, fromPt, toPt) => {
      const synced = this.syncLineGuide(line, fromPt, toPt, { valid: true });
      synced.strokeColor = guideColor;
      return synced;
    };

    if (!refPt) {
      this.guideLine1 = styleLine(this.guideLine1, this.basePoint, cursorPt);
      if (this.guideLine2) this.guideLine2.visible = false;
      if (this.guideArc) this.guideArc.visible = false;
      this.runtime.hud?.updateFeedbackLabels?.(this.basePoint, cursorPt, { color: guideColor });
      return;
    }

    const refEndPt = this._extendRayToMinPx(this.basePoint, refPt, 50);
    const curEndPt = this._extendRayToMinPx(this.basePoint, cursorPt, 50);

    this.guideLine1 = styleLine(this.guideLine1, this.basePoint, refEndPt);
    this.guideLine2 = styleLine(this.guideLine2, this.basePoint, curEndPt);

    const zoom = this.paper.view?.zoom || 1;
    const arcRadius = 35 / zoom;
    const refVec = refPt.subtract(this.basePoint);
    const curVec = cursorPt.subtract(this.basePoint);

    if (refVec.length < MIN_VEC_LENGTH || curVec.length < MIN_VEC_LENGTH || Math.abs(angleDeg) < 0.05) {
      if (this.guideArc) this.guideArc.visible = false;
    } else {
      const startRad = Math.atan2(refVec.y, refVec.x);
      const sweepRad = (-angleDeg * Math.PI) / 180;
      const midRad = startRad + sweepRad * 0.5;
      const endRad = startRad + sweepRad;

      const pStart = this.basePoint.add(new this.paper.Point(Math.cos(startRad) * arcRadius, Math.sin(startRad) * arcRadius));
      const pMid = this.basePoint.add(new this.paper.Point(Math.cos(midRad) * arcRadius, Math.sin(midRad) * arcRadius));
      const pEnd = this.basePoint.add(new this.paper.Point(Math.cos(endRad) * arcRadius, Math.sin(endRad) * arcRadius));

      if (this.guideArc) {
        this.guideArc.remove();
        this.guideArc = null;
      }

      this.guideArc = new this.paper.Path.Arc({
        from: pStart,
        through: pMid,
        to: pEnd,
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
      hudLayer.addChild(this.guideArc);
      this.guideArc.strokeColor = guideColor;
      this.guideArc.strokeWidth = baseStyle.strokeWidth;
      this.guideArc.dashArray = baseStyle.dashArray;
      this.guideArc.opacity = baseStyle.opacity;
    }

    this._renderAngleHudLabel(cursorPt, angleDeg, guideColor);
  }

  _renderAngleHudLabel(anchorPt, angleDeg, guideColor) {
    const hud = this.runtime.hud;
    if (!hud) return;
    if (!hud.feedbackEl || !hud.feedbackEl.isConnected) {
      hud.setupFeedbackLabels();
    }

    const { primaryCss, secondaryCss } = hud._resolveFeedbackColors(guideColor);
    const cursorVec = anchorPt.subtract(this.basePoint);
    let absWorldDeg = -cursorVec.angle;
    if (absWorldDeg < 0) absWorldDeg += 360;
    const relText = `${angleDeg.toFixed(1)}°`;
    const absText = `${absWorldDeg.toFixed(1)}°`;

    hud.feedbackTextDistance.style.color = primaryCss;
    hud.feedbackTextDistance.textContent = `Ángulo: ${relText}`;
    hud.feedbackTextAngle.style.color = secondaryCss;
    hud.feedbackTextAngle.textContent = `Abs: ${absText}`;
    hud.feedbackEl.style.display = 'flex';

    const viewPx = this.paper.view.projectToView(anchorPt);
    const viewSize = this.paper.view.viewSize;
    const boxW = hud.feedbackEl.offsetWidth || 74;
    const boxH = hud.feedbackEl.offsetHeight || 28;
    const gapX = 16;

    const leftPx = viewPx.x + gapX + boxW <= viewSize.width - 10
      ? viewPx.x + gapX
      : Math.max(10, viewPx.x - gapX - boxW);
    const topPx = Math.max(8, Math.min(viewSize.height - 8 - boxH, viewPx.y - boxH / 2));
    hud.feedbackEl.style.transform = `translate3d(${Math.round(leftPx)}px, ${Math.round(topPx)}px, 0)`;
  }

  _previewRotationTo(rawPoint, isShift = false) {
    if (!rawPoint || !this.basePoint) return;

    if (this.phase === 'PICK_REF_POINT') {
      const targetPt = this._resolveRotationTargetPoint(rawPoint, isShift);
      this._syncRotationGuides(targetPt, null, 0);
      this.paper?.view?.update?.();
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.refPoint) {
      const { targetPt, angleDeg } = this._resolveRotationAngleAndTarget(rawPoint, isShift);
      this._applyRotationPreview(angleDeg);
      this._syncRotationGuides(targetPt, this.refPoint, angleDeg);
      this.paper?.view?.update?.();
    }
  }

  _buildUniqueCloneName(baseName) {
    const cleanBase = String(baseName || 'Entidad').replace(/\s+\d+$/, '').trim() || 'Entidad';
    return this.runtime.generateNextEntityName(cleanBase);
  }

  _cloneEntityForRotation(domain, paperItem, nextName) {
    if (domain && typeof domain.clone === 'function') {
      const cloned = domain.clone();
      if (cloned) {
        cloned.name = nextName;
        if (cloned.data) cloned.data.name = nextName;
        if (cloned.paperItem) {
          cloned.paperItem.selected = false;
        }
      }
      return cloned;
    }

    if (!paperItem || typeof paperItem.clone !== 'function') return null;
    const clonedItem = paperItem.clone({ insert: false });
    clonedItem.selected = false;
    if (Array.isArray(clonedItem.segments)) clonedItem.segments.forEach((s) => { s.selected = false; });
    clonedItem.name = nextName;
    clonedItem.data = {
      ...(paperItem.data || {}),
      name: nextName
    };
    delete clonedItem.data.entity;
    delete clonedItem.data.controller;
    return clonedItem;
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _logRotatedResult({ count, angle, copied }) {
    const cm = this.runtime?.consoleManager;
    const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);
    if (!cm?.logInteractive || !esc) {
      this.logTaggedResult(CAD_CATALOG.tools.rotate.logs.rotated({ count, angle, copied }));
      return;
    }
    const tag = this.getCommandTag();
    const prefix = `${copied ? 'Copia rotada' : 'Rotación aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): `;
    const angleStr = `Ángulo = ${angle}°`;
    const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(tag ? `${tag} ${prefix}` : prefix)}</span>`;
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(angleStr)}</span>`;
    cm.logInteractive(`${prefixHtml}${valueHtml}`);
  }

  _commitRotationByAngle(angleDeg) {
    const { logs } = CAD_CATALOG.tools.rotate;
    if (!this.basePoint || (this.sourceEntries.length === 0 && this.subElementTargets.length === 0 && this.rectSubElementTargets.length === 0)) return;

    const cleanAngle = Math.abs(angleDeg) < 1e-6 ? 0 : angleDeg;
    if (cleanAngle === 0) {
      this.logTagged(logs.zeroAngle);
      return;
    }

    const paperAngle = -cleanAngle;

    if (this.copyMode) {
      this._commitRotatedCopies(cleanAngle, paperAngle);
      return;
    }

    this._commitInPlaceRotation(cleanAngle, paperAngle);
  }

  _commitRotatedCopies(cleanAngle, paperAngle) {
    const { logs } = CAD_CATALOG.tools.rotate;
    const createdClones = [];

    this.sourceEntries.forEach(({ domain, paperItem }) => {
      const srcName = paperItem?.name || paperItem?.data?.name || 'Entidad';
      const nextName = this._buildUniqueCloneName(srcName);
      const cloned = this._cloneEntityForRotation(domain, paperItem, nextName);
      if (!cloned) return;

      const targetItem = cloned.paperItem || cloned;
      if (typeof targetItem.rotate === 'function') {
        targetItem.rotate(paperAngle, this.basePoint);
      }
      cloned.bakeTransformMatrix?.();
      createdClones.push(cloned);
    });

    this.sourceSegmentChains.forEach((chain) => {
      const nextName = this._buildUniqueCloneName(chain.baseName);
      const created = this.chainCloner.createEntityFromSegmentChain(chain, nextName);
      if (!created) return;
      const targetItem = created.paperItem || created;
      if (typeof targetItem.rotate === 'function') {
        targetItem.rotate(paperAngle, this.basePoint);
      }
      createdClones.push(created);
    });

    if (createdClones.length === 0) {
      if (this.looseSubElementsCount > 0) {
        this.logTagged(logs.onlyLooseSubElements);
      }
      return;
    }

    const cmd = new CopyEntitiesCommand(this.service, createdClones, {
      tag: 'ROTAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);
    this.copiesPlacedCount += 1;

    this._logRotatedResult({
      count: createdClones.length,
      angle: this._formatHighPrecision(cleanAngle),
      copied: true
    });

    if (!this.refPoint) {
      this.refPoint = this.basePoint.add(new this.paper.Point(1, 0));
    }
    this.phase = 'PICK_DEST_POINT';
    if (this.copyPreviewItems.length === 0) {
      this._buildCopyPreviewGhosts();
    }
    this._announceStep();
    if (this.lastCursorPoint) {
      this._previewRotationTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
    }
  }

  _commitInPlaceRotation(cleanAngle, paperAngle) {
    // Modo normal (sin copiar): aplicar rotación in-place con BatchTransformCommand
    this._restoreInitialStates();
    const rectBatchEntries = [];
    this.rectSubElementTargets.forEach((entry) => {
      const rotatedAnchor = entry.initialAnchorPt.rotate(paperAngle, this.basePoint);
      entry.domain?.updateRectEdit?.(rotatedAnchor);
      const isValidSize = typeof entry.domain?.hasValidDimensions === 'function'
        ? entry.domain.hasValidDimensions()
        : true;
      const finalState = entry.domain?.getRectTransformState?.();
      entry.domain?.clearRectEdit?.();
      if (isValidSize && entry.initialState && finalState) {
        rectBatchEntries.push({
          entity: entry.domain,
          initialState: entry.initialState,
          finalState
        });
      } else if (entry.initialState) {
        entry.domain?.applyTransformState?.(entry.initialState);
      }
    });

    const allTransformTargets = [...this.sourceEntries, ...this.subElementTargets];
    const batchEntries = allTransformTargets.map((entry) => {
      if (entry.segments || entry.handles) {
        (entry.segments || []).forEach((s) => {
          const newPt = s.initialPt.rotate(paperAngle, this.basePoint);
          s.segment.point = newPt;
          const keepHandleInFixed = s.hasHandleOut && !s.hasHandleIn;
          const keepHandleOutFixed = s.hasHandleIn && !s.hasHandleOut;

          if (s.initialHandleIn && !s.initialHandleIn.isZero()) {
            s.segment.handleIn = keepHandleInFixed
              ? s.initialPt.add(s.initialHandleIn).subtract(newPt)
              : s.initialHandleIn.rotate(paperAngle);
          }
          if (s.initialHandleOut && !s.initialHandleOut.isZero()) {
            s.segment.handleOut = keepHandleOutFixed
              ? s.initialPt.add(s.initialHandleOut).subtract(newPt)
              : s.initialHandleOut.rotate(paperAngle);
          }
        });
        (entry.handles || []).forEach((h) => {
          const worldTip = h.segment.point.add(h.initialVector);
          const rotatedTip = worldTip.rotate(paperAngle, this.basePoint);
          h.segment[h.handleType] = rotatedTip.subtract(h.segment.point);
        });
      } else {
        entry.paperItem?.rotate?.(paperAngle, this.basePoint);
        entry.domain?.bakeTransformMatrix?.();
      }
      const hasDomainTransform = Boolean(entry.domain && typeof entry.domain.getTransformState === 'function');
      const finalSnapshot = !hasDomainTransform && typeof entry.paperItem?.clone === 'function'
        ? entry.paperItem.clone({ insert: false })
        : null;
      const finalState = hasDomainTransform
        ? entry.domain.getTransformState()
        : {
            position: entry.paperItem.position ? entry.paperItem.position.clone() : null,
            matrix: entry.paperItem.matrix ? entry.paperItem.matrix.clone() : null
          };
      if (finalSnapshot) finalState._snapshotItem = finalSnapshot;
      return {
        entity: entry.entity,
        initialState: entry.initialState,
        finalState
      };
    });

    batchEntries.push(...rectBatchEntries);

    const cmd = new BatchTransformCommand(this.service, batchEntries, {
      tag: 'ROTAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);

    this._logRotatedResult({
      count: batchEntries.length,
      angle: this._formatHighPrecision(cleanAngle),
      copied: false
    });

    this._clearVisualGuides();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  _toggleCopyMode() {
    const { logs } = CAD_CATALOG.tools.rotate;
    this.copyMode = !this.copyMode;
    if (this.copyMode) {
      this._restoreInitialStates();
      if (this.phase === 'PICK_DEST_POINT') {
        this._buildCopyPreviewGhosts();
      } else {
        this._clearCopyPreviewGhosts();
      }
    } else {
      this._clearCopyPreviewGhosts();
    }
    this._refreshView();
    this.logTagged(logs.copyModeChanged({ enabled: this.copyMode }));
    if (this.copyMode) {
      const plan = this.chainCloner.extractSelectionPlan();
      if (!plan.hasCopyableTarget && plan.looseCount > 0) {
        this.logTagged(logs.onlyLooseSubElements);
      } else if (plan.looseCount > 0) {
        this.logTagged(logs.ignoredLooseSubElements({ count: plan.looseCount }));
      }
    }
    this._announceStep();
    if (this.lastCursorPoint && (this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT')) {
      this._previewRotationTo(this.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
    } else {
      this._refreshView();
    }
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.rotate;
    if (this.phase === 'PICK_DEST_POINT') {
      if (this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
        this.service.undo({ silentLog: true });
        this.copiesPlacedCount -= 1;
        this.logTagged(logs.undoCopy);
        this._announceStep();
        return true;
      }
      if (!this.copyMode) {
        this._restoreInitialStates();
      } else {
        this._clearCopyPreviewGhosts();
        this._buildCopyPreviewGhosts();
      }
      this.refPoint = null;
      this._clearRotationGuides();
      this.phase = 'PICK_REF_POINT';
      this.logTagged(logs.undoRefPoint);
      this._announceStep();
      this._refreshView();
      return true;
    }

    if (this.phase === 'PICK_REF_POINT') {
      if (this.copyMode && this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
        this.service.undo({ silentLog: true });
        this.copiesPlacedCount -= 1;
        this._refreshView();
        return true;
      }
      this._clearVisualGuides();
      this.logTagged(logs.undoBasePoint);
      this._enterBasePointPhase();
      return true;
    }

    return false;
  }

  _finishRotateSession() {
    this._clearVisualGuides();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  onConfirmDefault() {
    const { logs } = CAD_CATALOG.tools.rotate;
    if (this.phase === 'SELECT_OBJECTS') {
      this._enterBasePointPhase();
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.logTagged(logs.needBasePoint);
      return;
    }
    if (this.copyMode && this.copiesPlacedCount > 0) {
      this._finishRotateSession();
    }
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.rotate;
    const hasCenter = Boolean(this.basePoint) && (this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT');
    const needStartMsg = this.phase === 'SELECT_OBJECTS' ? logs.needSelection : logs.needBasePoint;

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: hasCenter ? this.basePoint : null,
      numberAsDistance: false,
      logs: { needStart: needStartMsg }
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.copyOn) || this._isOption(parsed, options.copyOff)) {
        this._toggleCopyMode();
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      } else if (this._isOption(parsed, options.finish)) {
        this._finishRotateSession();
      }
      return true;
    }

    if (parsed.type === 'NUMBER') {
      if (!hasCenter) {
        this.logTagged(needStartMsg);
        return true;
      }
      this._commitRotationByAngle(parsed.value);
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.phase === 'SELECT_OBJECTS') {
        this.logTagged(logs.needSelection);
      } else if (this.phase === 'PICK_BASE_POINT') {
        this._beginRotationAtCenter(parsed.point);
      } else if (this.phase === 'PICK_REF_POINT') {
        this._setReferencePoint(parsed.point);
      } else if (this.phase === 'PICK_DEST_POINT' && this.refPoint) {
        const refVec = this.refPoint.subtract(this.basePoint);
        const destVec = parsed.point.subtract(this.basePoint);
        if (destVec.length < MIN_VEC_LENGTH) {
          this.logTagged(logs.samePoint);
        } else {
          this._commitRotationByAngle(this._computeSignedAngleDeg(refVec, destVec));
        }
      }
      return true;
    }

    return false;
  }

  onMouseDown(event) {
    if (!event || (event.event && (event.event.button === 2 || event.event.which === 3 || event.event.button !== 0))) {
      return;
    }

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDown(event);
      return;
    }

    if (this.phase === 'PICK_BASE_POINT') {
      const pickedCenter = this._resolveBaseOsnapPoint(event.point);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pickedCenter));
      this._beginRotationAtCenter(pickedCenter);
      return;
    }

    if (this.phase === 'PICK_REF_POINT' && this.basePoint) {
      const isShift = Boolean(event.event?.shiftKey);
      const refPt = this._resolveRotationTargetPoint(event.point, isShift);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(refPt));
      this._setReferencePoint(refPt);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this.refPoint) {
      this._clearDragHold();
      const isShift = Boolean(event.event?.shiftKey);
      const { targetPt, angleDeg } = this._resolveRotationAngleAndTarget(event.point, isShift);
      if (targetPt.subtract(this.basePoint).length < MIN_VEC_LENGTH) {
        this.logTagged(CAD_CATALOG.tools.rotate.logs.samePoint);
        return;
      }
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(targetPt));
      this._commitRotationByAngle(angleDeg);
    }
  }

  onMouseMove(event) {
    if (!event?.point) return;
    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseMove(event);
      return;
    }

    if (this.phase === 'PICK_BASE_POINT') {
      this._resolveBaseOsnapPoint(event.point);
      return;
    }

    if ((this.phase === 'PICK_REF_POINT' || this.phase === 'PICK_DEST_POINT') && this.basePoint) {
      const isShift = Boolean(event.event?.shiftKey);
      this._previewRotationTo(event.point, isShift);
    }
  }

  onMouseDrag(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDrag(event);
      return;
    }
    this.onMouseMove(event);
  }

  onMouseUp(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseUp(event);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this.refPoint && this._dragHoldTime) {
      const nativeEvt = event?.event;
      if (this._consumeDragHold(nativeEvt)) {
        const targetPoint = event?.point || this.runtime?.lastMousePoint;
        const isShift = Boolean(nativeEvt?.shiftKey);
        const destPt = this._resolveRotationTargetPoint(targetPoint, isShift);
        const refVec = this.refPoint.subtract(this.basePoint);
        const destVec = destPt.subtract(this.basePoint);
        if (destVec.length >= MIN_VEC_LENGTH) {
          this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
          this._commitRotationByAngle(this._computeSignedAngleDeg(refVec, destVec));
        }
      }
    }
  }

  onContextMenu(event) {
    if (this.phase === 'PICK_DEST_POINT' && this.copyMode && this.copiesPlacedCount > 0) {
      if (event?.preventDefault) event.preventDefault();
      if (event?.event?.preventDefault) event.event.preventDefault();
      this._finishRotateSession();
      return true;
    }
    return super.onContextMenu(event);
  }

  cancel() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    if (this.phase === 'PICK_DEST_POINT' && !this.copyMode) {
      this._restoreInitialStates();
    }
    this.rectSubElementTargets.forEach((entry) => entry.domain?.clearRectEdit?.());
    this._clearDragHold();
    this.sourceEntries = [];
    this.sourceSegmentChains = [];
    this.subElementTargets = [];
    this.rectSubElementTargets = [];
    this.looseSubElementsCount = 0;
    this.basePoint = null;
    this.refPoint = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
  }
}
