/**
 * tools/select/ParametricGripHandler.js - Gestor de interacción y transformaciones con Grips Paramétricos
 */

import { TransformEntityCommand, ReplaceEntityCommand } from '../../../services/commands/cadCommands.js';
import { CAD_THEME } from '../../../config/cadTheme.js';
import { RectCornerRadiusConsoleSession } from './RectCornerRadiusConsoleSession.js';
import { MixedDragSession } from './MixedDragSession.js';
import {
  collectEllipticalArcExtensionIntersections,
  createDestGripMarker,
  updateGripDragFeedback
} from './ParametricGripFeedback.js';
import { ParametricEntityConverter } from './ParametricEntityConverter.js';

export class ParametricGripHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.activeGripEntity = null;
    this.activeGripId = null;
    this.gripStartPoint = null;
    this._isDraggingEdge = false;
    this._wasAlreadySelectedOnDown = false;
    this._wasWholeEntitySelectedOnDown = false;
    this._isShiftOnDown = false;
    this._isMultiSelectionDrag = false;
    this._destGripMarker = null;
    if (this.runtime && !this.runtime.rectCornerRadiusSession) {
      this.runtime.rectCornerRadiusSession = new RectCornerRadiusConsoleSession(cadService, cadRuntime);
    }
    this.cornerRadiusSession = this.runtime?.rectCornerRadiusSession || new RectCornerRadiusConsoleSession(cadService, cadRuntime);
    this.converter = new ParametricEntityConverter(cadService, cadRuntime);
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  _resolveDomainTarget(entity) {
    if (!entity) return null;
    return entity.data?.entity || (entity.paperItem ? entity : null) || entity;
  }

  _isEntityEditableByGrips(entity) {
    if (!entity) return false;
    const domainEntity = this._resolveDomainTarget(entity);
    return Boolean(this.service.editingEntities?.includes(domainEntity));
  }

  hitTestAll(point) {
    const handlesGroup = this.runtime.controlHandlesGroup;
    if (!handlesGroup) return [];

    const zoom = this._getPaper()?.view?.zoom || 1;
    const tolerance = 8 / zoom;
    const results = [];
    const seen = new Set();

    const markerOptions = {
      fill: true,
      stroke: true,
      tolerance,
      match: (res) => Boolean(
        res.item?.data?.isParametricGrip &&
        !res.item.data.isParametricEdge &&
        this._isEntityEditableByGrips(res.item.data.entity)
      )
    };

    const rawMarkerHits = typeof handlesGroup.hitTestAll === 'function'
      ? handlesGroup.hitTestAll(point, markerOptions)
      : [handlesGroup.hitTest(point, markerOptions)].filter(Boolean);

    for (const res of rawMarkerHits) {
      const data = res?.item?.data;
      if (!data) continue;
      const key = `${data.entity?.id || ''}:${data.gripId || ''}:marker`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(res);
    }

    const edgeHits = [];
    (handlesGroup.children || []).forEach((item) => {
      if (!item?.data?.isParametricEdge || typeof item.getNearestLocation !== 'function') return;
      if (!this._isEntityEditableByGrips(item.data.entity)) return;

      const loc = item.getNearestLocation(point);
      if (loc?.point) {
        const dist = loc.point.getDistance(point);
        if (dist <= tolerance) {
          edgeHits.push({ item, point: loc.point, distance: dist });
        }
      }
    });

    edgeHits.sort((a, b) => a.distance - b.distance);
    for (const edge of edgeHits) {
      const data = edge.item.data;
      const key = `${data.entity?.id || ''}:${data.gripId || 'edge'}:edge`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ item: edge.item, point: edge.point });
    }

    return results;
  }

  hitTest(point) {
    const hits = this.hitTestAll(point);
    return hits.length > 0 ? hits[0] : null;
  }

  handleHover(point) {
    const hitGrip = this.hitTest(point);
    const paperInst = this._getPaper();

    if (hitGrip && hitGrip.item && hitGrip.item.data) {
      if (this.service.hoveredEntity) {
        this.runtime.clearHoverHighlight();
      }
      document.body.style.cursor = hitGrip.item.data.cursor || 'default';
      const newHover = {
        entity: hitGrip.item.data.entity,
        gripId: hitGrip.item.data.gripId
      };

      if (!this.runtime.hoveredParametricGrip ||
          this.runtime.hoveredParametricGrip.entity !== newHover.entity ||
          this.runtime.hoveredParametricGrip.gripId !== newHover.gripId) {
        this.runtime.hoveredParametricGrip = newHover;
        if (this.runtime.selectionRenderer?.renderBezierHandles) {
          this.runtime.selectionRenderer.renderBezierHandles();
        }
        if (paperInst?.view) {
          paperInst.view.update();
        }
      }
      return true;
    }

    if (this.runtime.hoveredParametricGrip) {
      this.runtime.hoveredParametricGrip = null;
      if (this.runtime.selectionRenderer?.renderBezierHandles) {
        this.runtime.selectionRenderer.renderBezierHandles();
      }
      if (paperInst?.view) {
        paperInst.view.update();
      }
    }
    return false;
  }

  _isParametricDomainEntity(target) {
    if (typeof target?.hasParametricGrips === 'function') return target.hasParametricGrips();
    return target?.type === 'circle' || target?.type === 'arc' || target?.type === 'ellipse' || target?.type === 'elliptical_arc' || target?.type === 'rectangle';
  }

  _isWholeParametricSelected(target) {
    if (!this._isParametricDomainEntity(target)) return false;
    const targetPaper = target?.paperItem || target;
    const inSelectedEntities = (this.service?.selectedEntities || []).some(
      (e) => (e?.paperItem || e) === targetPaper
    );
    if (inSelectedEntities) return true;
    const grips = (this.service?.selectedParametricGrips || []).filter(
      (g) => g?.entity === target || (g?.entity?.paperItem || g?.entity) === targetPaper
    );
    if (target?.type === 'image') {
      if (grips.some((g) => g.gripId === 'center')) return true;
      const cornerIds = ['nw', 'ne', 'se', 'sw'];
      const selectedCorners = grips.filter((g) => cornerIds.includes(g.gripId)).map((g) => g.gripId);
      const hasOppositeCorners =
        (selectedCorners.includes('nw') && selectedCorners.includes('se')) ||
        (selectedCorners.includes('ne') && selectedCorners.includes('sw'));
      return selectedCorners.length > 2 || hasOppositeCorners;
    }
    return grips.length >= 2 || grips.some((g) => g.gripId === 'center');
  }

  _hasMixedSubSelection() {
    const hasSegs = (this.service?.selectedSegments?.length || 0) > 0;
    const hasHandles = (this.service?.selectedHandles?.length || 0) > 0;
    const hasMultiGrips = (this.service?.selectedParametricGrips?.length || 0) > 1;
    return hasSegs || hasHandles || hasMultiGrips;
  }

  onMouseDown(event, hitGrip) {
    const point = event.point || event;
    const itemData = hitGrip?.item?.data || hitGrip?.data;
    if (!itemData) return;

    const target = this._resolveDomainTarget(itemData.entity);
    const isParametric = this._isParametricDomainEntity(target);
    const isShift = Boolean(event.event?.shiftKey);
    const isRectCornerGrip = Boolean(target?.type === 'rectangle' && itemData.isRectCornerRadiusGrip);
    const isParametricEdge = Boolean(isParametric && itemData.isParametricEdge);
    const isBSplineEdge = Boolean(isParametricEdge && itemData.isBSplineEdge && Array.isArray(itemData.cpIndices));
    const isGripMarker = Boolean(isParametric && !itemData.isParametricEdge && itemData.gripId);
    const sm = this.service.selectionManager;

    if (isRectCornerGrip) {
      const cornerIndex = Number.isInteger(itemData.cornerIndex) ? itemData.cornerIndex : 0;
      const isCmd = Boolean(event.event?.ctrlKey || event.event?.metaKey);
      const isShift = Boolean(event.event?.shiftKey);
      const wasSelectedBefore = this.cornerRadiusSession.isSelected(target, cornerIndex);

      if (isCmd) {
        this.cornerRadiusSession.selectAllCornersOfRect(target);
      } else if (isShift) {
        if (!wasSelectedBefore) {
          this.cornerRadiusSession.select(target, cornerIndex, { additive: true });
        }
      } else if (!wasSelectedBefore) {
        this.cornerRadiusSession.select(target, cornerIndex);
      }

      target.beginCornerRadiusEdit?.(cornerIndex);
      this.activeGripEntity = target;
      this.activeGripId = itemData.gripId;
      this.gripStartPoint = point.clone();
      this._isRectCornerDrag = true;
      this._rectCornerIndex = cornerIndex;
      this._rectCornerShiftToggleOnUp = Boolean(isShift && wasSelectedBefore);
      this._rectCornerIsolateOnUp = Boolean(!isCmd && !isShift && wasSelectedBefore);
      this._rectCornerUsedCmdDuringDrag = isCmd;
      this._lastRectCornerDragPt = point.clone();
      this._isDraggingEdge = false;
      this._isMultiSelectionDrag = false;
      this.session.begin(point, event.event || null);
      this.runtime.activeParametricGrip = { entity: target, gripId: itemData.gripId };
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      return;
    }

    this._isShiftOnDown = isShift;
    this._wasWholeEntitySelectedOnDown = (target?.type !== 'bspline' && target?.type !== 'image')
      ? this._isWholeParametricSelected(target)
      : false;
    this._wasAlreadySelectedOnDown = isGripMarker
      ? Boolean(
          sm?.isSelectedParametricGrip?.(target, itemData.gripId) ||
          (target?.type !== 'bspline' && target?.type !== 'image' && this._wasWholeEntitySelectedOnDown)
        )
      : false;

    if (isBSplineEdge) {
      const cpIds = itemData.cpIndices.map((idx) => `cp_${idx}`);
      const isEdgeSelected = cpIds.every((id) => sm?.isSelectedParametricGrip?.(target, id));
      if (isShift) {
        if (isEdgeSelected) {
          cpIds.forEach((id) => sm?.deselectParametricGrip?.(target, id));
          this.runtime.selectionRenderer?.renderBezierHandles?.();
          this._getPaper()?.view?.update?.();
          return;
        }
        cpIds.forEach((id) => sm?.selectParametricGrip?.(target, id, true));
      } else if (!isEdgeSelected) {
        sm?.selectParametricGrips?.(cpIds.map((id) => ({ entity: target, gripId: id })), false);
      }
      this._wasAlreadySelectedOnDown = isEdgeSelected;
    } else if (isParametricEdge) {
      const edgeCornerMap = { n: ['nw', 'ne'], e: ['ne', 'se'], s: ['se', 'sw'], w: ['sw', 'nw'] };
      const cornerIds = target?.type === 'image' ? edgeCornerMap[itemData.gripId] : null;
      if (cornerIds) {
        const targetPaper = target?.paperItem || target;
        const isWholeInEntities = (this.service?.selectedEntities || []).some(
          (e) => (e?.paperItem || e) === targetPaper
        );
        if (isShift && isWholeInEntities) {
          sm?.deselectEntity?.(target);
          const otherEdges = ['n', 'e', 's', 'w'].filter((id) => id !== itemData.gripId);
          const usedCorners = new Set();
          otherEdges.forEach((eid) => edgeCornerMap[eid].forEach((c) => usedCorners.add(c)));
          const remainingIds = [...usedCorners, ...otherEdges];
          sm?.selectParametricGrips?.(remainingIds.map((id) => ({ entity: target, gripId: id })), true);
          this.runtime.selectionRenderer?.renderBezierHandles?.();
          this._getPaper()?.view?.update?.();
          return;
        }
        const isEdgeSelected = Boolean(sm?.isSelectedParametricGrip?.(target, itemData.gripId));
        if (isShift) {
          if (isEdgeSelected) {
            sm?.deselectParametricGrip?.(target, itemData.gripId);
            sm?.deselectParametricGrip?.(target, 'center');
            cornerIds.forEach((cid) => {
              const stillUsed = Object.entries(edgeCornerMap).some(
                ([eid, cids]) =>
                  eid !== itemData.gripId &&
                  cids.includes(cid) &&
                  sm?.isSelectedParametricGrip?.(target, eid)
              );
              if (!stillUsed) sm?.deselectParametricGrip?.(target, cid);
            });
            this.runtime.selectionRenderer?.renderBezierHandles?.();
            this._getPaper()?.view?.update?.();
            return;
          }
          sm?.selectParametricGrip?.(target, itemData.gripId, true);
          cornerIds.forEach((id) => sm?.selectParametricGrip?.(target, id, true));
          Object.entries(edgeCornerMap).forEach(([eid, cids]) => {
            if (eid !== itemData.gripId && cids.every((c) => sm?.isSelectedParametricGrip?.(target, c))) {
              sm?.selectParametricGrip?.(target, eid, true);
            }
          });
        } else if (!isEdgeSelected) {
          const nextGrips = [itemData.gripId, ...cornerIds].map((id) => ({ entity: target, gripId: id }));
          sm?.selectParametricGrips?.(nextGrips, false);
        }
      } else if (isShift) {
        if (this._wasWholeEntitySelectedOnDown) sm?.deselectEntity?.(target);
        else sm?.selectEntity?.(target, true);
      } else if (!this._wasWholeEntitySelectedOnDown) {
        sm?.selectEntity?.(target, false);
      }
    } else if (isGripMarker) {
      if (isShift && target?.type === 'image') {
        const targetPaper = target?.paperItem || target;
        const isWholeInEntities = (this.service?.selectedEntities || []).some(
          (e) => (e?.paperItem || e) === targetPaper
        );
        if (isWholeInEntities) {
          sm?.deselectEntity?.(target);
          const edgeCornerMap = { n: ['nw', 'ne'], e: ['ne', 'se'], s: ['se', 'sw'], w: ['sw', 'nw'] };
          const remainingIds = itemData.gripId === 'center'
            ? ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w']
            : [
                ...['nw', 'ne', 'se', 'sw'].filter((id) => id !== itemData.gripId),
                ...Object.entries(edgeCornerMap)
                  .filter(([, cids]) => !cids.includes(itemData.gripId))
                  .map(([eid]) => eid)
              ];
          sm?.selectParametricGrips?.(remainingIds.map((id) => ({ entity: target, gripId: id })), true);
          this.runtime.selectionRenderer?.renderBezierHandles?.();
          this._getPaper()?.view?.update?.();
          return;
        }
      }
      if (isShift) {
        if (this._wasAlreadySelectedOnDown) {
          sm?.deselectParametricGrip?.(target, itemData.gripId);
          if (target?.type === 'image' && itemData.gripId !== 'center') {
            sm?.deselectParametricGrip?.(target, 'center');
            const edgeCornerMap = { n: ['nw', 'ne'], e: ['ne', 'se'], s: ['se', 'sw'], w: ['sw', 'nw'] };
            Object.entries(edgeCornerMap).forEach(([eid, cids]) => {
              if (cids.includes(itemData.gripId)) {
                sm?.deselectParametricGrip?.(target, eid);
              }
            });
          }
          this.runtime.selectionRenderer?.renderBezierHandles?.();
          this._getPaper()?.view?.update?.();
          return;
        }
        sm?.selectParametricGrip?.(target, itemData.gripId, true);
        if (target?.type === 'image' && itemData.gripId !== 'center') {
          const edgeCornerMap = { n: ['nw', 'ne'], e: ['ne', 'se'], s: ['se', 'sw'], w: ['sw', 'nw'] };
          Object.entries(edgeCornerMap).forEach(([eid, cids]) => {
            if (cids.every((c) => sm?.isSelectedParametricGrip?.(target, c))) {
              sm?.selectParametricGrip?.(target, eid, true);
            }
          });
        }
      } else if (!this._wasAlreadySelectedOnDown) {
        sm?.selectParametricGrip?.(target, itemData.gripId, false);
      }
    }

    let resolvedStartPt = point.clone();
    if (isParametric && typeof target.getGrips === 'function') {
      const rawGrips = target.getGrips();
      const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
      if (itemData.gripId === 'center' && grips.some((g) => g.id === 'center')) {
        const centerDef = grips.find((g) => g.id === 'center');
        if (centerDef?.point && centerDef.point.getDistance(point) <= (8 / (this._getPaper()?.view?.zoom || 1))) {
          itemData.gripId = 'center';
        }
      }
      if (Array.isArray(grips) && grips.length > 0) {
        let closestGrip = grips.find((g) => g.id === itemData.gripId) || null;
        const candidateGrips = isBSplineEdge
          ? grips.filter((g) => itemData.cpIndices.includes(Number(String(g.id).slice(3))))
          : grips;
        if (!closestGrip || isBSplineEdge) {
          let minDist = Infinity;
          candidateGrips.forEach((g) => {
            if (!g?.point) return;
            const d = g.point.getDistance(point);
            if (d < minDist) {
              minDist = d;
              closestGrip = g;
            }
          });
        }
        if (closestGrip?.point) {
          resolvedStartPt = closestGrip.point.clone();
        }
      }
    }

    this.activeGripEntity = itemData.entity;
    this.activeGripId = itemData.gripId;
    this.gripStartPoint = resolvedStartPt;
    this._isDraggingEdge = isParametricEdge;
    this._isMultiSelectionDrag = isBSplineEdge ? true : (target?.type === 'image' ? false : this._hasMixedSubSelection());
    this.session.begin(point, event.event || null);

    this.runtime.activeParametricGrip = { entity: itemData.entity, gripId: itemData.gripId };
    if (this.runtime.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }

    if (!this._isMultiSelectionDrag) {
      if (typeof target?.startTransform === 'function') {
        target.startTransform();
      } else if (typeof target?.data?.controller?.startTransform === 'function') {
        target.data.controller.startTransform();
      }
    }
  }

  onMouseDrag(event) {
    if (!this.activeGripEntity || !this.activeGripId || !this.gripStartPoint) {
      return false;
    }

    if (!this.session.hasExceededThreshold(event)) {
      return true;
    }

    if (this._isMultiSelectionDrag) {
      this.runtime.hud.clear();
      const isShift = Boolean(event.event?.shiftKey);
      const startPt = this.gripStartPoint;
      const rawTargetPivot = startPt.add(event.point.subtract(this.session.mouseStartPt));
      const currentPivotPos = this.session.resolveSnappedPoint(startPt, rawTargetPivot, isShift, {
        updateRubberBand: false
      });
      const globalDelta = currentPivotPos.subtract(startPt);
      this.runtime.renderPivotMarker?.(currentPivotPos);
      this.session.applyDelta(globalDelta);
      const isPrimaryInvalid = this._resolveDomainTarget(this.activeGripEntity)?._isGripSolutionValid === false;
      const rbColor = isPrimaryInvalid
        ? (CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444')
        : this.runtime.hud.resolveSelectionRubberBandColor();
      this.runtime.hud.updateDragRubberBand(startPt, currentPivotPos, { color: rbColor });
      this.runtime.hud.updateFeedbackLabels(startPt, currentPivotPos, { valid: !isPrimaryInvalid });
      this.session.renderParametricFeedback(globalDelta);
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      const paperInst = this._getPaper();
      if (paperInst?.view) {
        paperInst.view.update();
      }
      return true;
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const hasDomainDrag = typeof target?.onGripDrag === 'function';
    const controller = target?.data?.controller;

    if (this._isRectCornerDrag && target?.type === 'rectangle') {
      this.runtime.hud.clear();
      const isCmd = Boolean(event.event?.ctrlKey || event.event?.metaKey);
      if (isCmd) this._rectCornerUsedCmdDuringDrag = true;
      const selectedCorners = this.cornerRadiusSession.getSelectedCornersForEntity(target);
      const activeCorners = isCmd
        ? [0, 1, 2, 3]
        : (selectedCorners.length > 0 ? selectedCorners : [this._rectCornerIndex]);
      const targetPt = event.point.clone();
      this._lastRectCornerDragPt = targetPt;
      const appliedRadius = target.updateCornerRadiusEdit(targetPt, { allCorners: isCmd, cornerIndices: activeCorners });
      const rbColor = this.runtime.hud.resolveSelectionRubberBandColor();
      this.runtime.hud.updateHUD(targetPt);
      this.runtime.hud.updateFeedbackLabels(this.gripStartPoint, targetPt, {
        primaryLabel: 'R',
        primaryValue: appliedRadius,
        secondaryText: activeCorners.length > 1 ? `${activeCorners.length} esquinas` : 'Esquina',
        color: rbColor,
        hideAngle: true,
        force: true
      });
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
      return true;
    }

    if (!hasDomainDrag && (!controller || typeof controller.onGripDrag !== 'function')) {
      return false;
    }

    this.runtime.hud.clear();
    const isParametric = this._isParametricDomainEntity(target);
    const isShift = Boolean(event.event?.shiftKey);
    const isCtrl = Boolean(event.event?.ctrlKey || event.event?.metaKey);
    const isCenterGrip = this.activeGripId === 'center';
    const isWholeImageSelected = target?.type === 'image' && this._isWholeParametricSelected(target);
    const isWholeParametricDrag = isParametric && (
      isWholeImageSelected ||
      (!this._isDraggingEdge && (
        isCenterGrip ||
        this._wasWholeEntitySelectedOnDown ||
        this._isWholeParametricSelected(target)
      ))
    );

    const dragOpts = { isShiftPressed: isShift, isCtrlPressed: isCtrl };
    const targetPaper = target?.paperItem || (target?.segments ? target : null);
    const ignoreList = [target, targetPaper].filter(Boolean);
    const isArcAngleGrip = (target?.type === 'elliptical_arc' || target?.type === 'arc') &&
      (this.activeGripId === 'start' || this.activeGripId === 'end');
    const fixedSnaps = (!isWholeParametricDrag && typeof target?.getFixedSnapPoints === 'function')
      ? target.getFixedSnapPoints(this.activeGripId, dragOpts)
      : null;
    const intersectionSnaps = (target?.type === 'elliptical_arc' && isArcAngleGrip)
      ? collectEllipticalArcExtensionIntersections(this._getPaper(), this.service, this.runtime, target, targetPaper, event.point)
      : [];
    const customSnapPoints = [...(fixedSnaps || []), ...intersectionSnaps];
    const isFocalGrip = (target?.type === 'ellipse' || target?.type === 'elliptical_arc') &&
      (this.activeGripId === 'f1' || this.activeGripId === 'f2');
    if (isFocalGrip && !isWholeParametricDrag && target._initialEllipseState) {
      const init = target._initialEllipseState;
      const initRx = init.radiusX;
      const initRy = init.radiusY;
      const initRot = init.rotationAngle || 0;
      const isXMajor = initRx >= initRy;
      const majorSemi = isXMajor ? initRx : initRy;
      const minorSemi = isXMajor ? initRy : initRx;
      const majorRad = (isXMajor ? initRot : initRot + 90) * (Math.PI / 180);
      const PointCtor = this._getPaper()?.Point || event.point.constructor;
      const initMajorDir = new PointCtor(Math.cos(majorRad), Math.sin(majorRad));
      const initFocalDist = Math.sqrt(Math.max(0, majorSemi * majorSemi - minorSemi * minorSemi));
      const anchorCenter = init.center || target.center;
      const pivotPt = isCtrl
        ? (this.activeGripId === 'f1'
            ? anchorCenter.add(initMajorDir.multiply(initFocalDist))
            : anchorCenter.subtract(initMajorDir.multiply(initFocalDist)))
        : anchorCenter;
      const collapseRadius = isCtrl ? majorSemi * 2 : majorSemi;
      if (isShift) {
        const initMinorDir = new PointCtor(-initMajorDir.y, initMajorDir.x);
        customSnapPoints.push(
          { point: pivotPt.add(initMajorDir.multiply(collapseRadius)), type: 'quadrant', entity: targetPaper, priority: 0 },
          { point: pivotPt.subtract(initMajorDir.multiply(collapseRadius)), type: 'quadrant', entity: targetPaper, priority: 0 },
          { point: pivotPt.add(initMinorDir.multiply(majorSemi)), type: 'quadrant', entity: targetPaper, priority: 0 },
          { point: pivotPt.subtract(initMinorDir.multiply(majorSemi)), type: 'quadrant', entity: targetPaper, priority: 0 }
        );
      } else {
        const vec = event.point.subtract(pivotPt);
        if (vec.length > 1e-6) {
          customSnapPoints.push({
            point: pivotPt.add(vec.normalize().multiply(collapseRadius)),
            type: 'quadrant',
            entity: targetPaper,
            priority: 0
          });
        }
      }
    }
    let bsplineStaticPath = null;
    let bsplineTangentFromPt = null;
    if (target?.type === 'bspline' && !isWholeParametricDrag && this.activeGripId?.startsWith('cp_')) {
      const activeIdx = Number(this.activeGripId.slice(3));
      const cps = target.controlPoints || [];
      const isClosed = Boolean(target.closed) && cps.length >= 3;
      const count = cps.length;
      if (Number.isInteger(activeIdx) && activeIdx >= 0 && activeIdx < count) {
        if (!isClosed && count >= 2) {
          if (activeIdx === 0 && cps[1]) {
            bsplineTangentFromPt = cps[1].clone();
          } else if (activeIdx === count - 1 && cps[count - 2]) {
            bsplineTangentFromPt = cps[count - 2].clone();
          }
        }
        for (let i = 0; i < count; i += 1) {
          if (i !== activeIdx) {
            customSnapPoints.push({
              point: cps[i].clone(),
              type: 'endpoint',
              entity: targetPaper,
              priority: 1
            });
          }
        }
        const paperInst = this._getPaper();
        const curves = Array.isArray(targetPaper?.curves) ? targetPaper.curves : [];
        const staticSegs = [];
        for (let s = 0; s < curves.length; s += 1) {
          const d = (activeIdx - s + count) % count;
          const isStatic = isClosed
            ? (count >= 5 && d >= 3 && d <= count - 2)
            : (count >= 4 && (s < activeIdx - 3 || s > activeIdx));
          if (!isStatic) continue;
          const curve = curves[s];
          if (!curve) continue;
          if (staticSegs.length === 0) staticSegs.push(curve.segment1.clone());
          staticSegs.push(curve.segment2.clone());
        }
        if (paperInst && staticSegs.length >= 2) {
          bsplineStaticPath = new paperInst.Path({
            segments: staticSegs,
            strokeColor: '#000000',
            insert: false
          });
        }
      }
    }
    let targetPt;
    try {
      targetPt = this.runtime.resolveConstrainedPoint(event.point, {
        fromPoint: bsplineTangentFromPt || this.gripStartPoint,
        isShift: isWholeParametricDrag ? isShift : false,
        path: bsplineStaticPath || (isArcAngleGrip ? null : targetPaper),
        excludeEntity: target,
        ignoreEntities: ignoreList,
        disableFromPoint: isArcAngleGrip,
        customSnapPoints: customSnapPoints.length > 0 ? customSnapPoints : null
      });
    } finally {
      bsplineStaticPath?.remove();
    }

    this.runtime.hud.updateHUD(targetPt);

    if (isWholeParametricDrag) {
      if (target?.type === 'image' && hasDomainDrag) {
        target.onGripDrag('center', targetPt, this.gripStartPoint, dragOpts);
      } else {
        const startCenter =
          target._initialCircleState?.center ||
          target._initialArcState?.center ||
          target._initialEllipseState?.center ||
          target.center;
        target.center = startCenter.add(targetPt.subtract(this.gripStartPoint));
      }
    } else if (hasDomainDrag) {
      target.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
    } else {
      controller.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
    }

    if (this._destGripMarker) {
      this._destGripMarker.remove();
      this._destGripMarker = null;
    }

    if (isParametric && (target.center || target.type === 'bspline') && !this._isDraggingEdge && target.type !== 'image') {
      const feedback = updateGripDragFeedback(
        this._getPaper(), this.runtime, target, this.activeGripId, targetPt, this.gripStartPoint,
        isWholeParametricDrag, isCtrl, isShift, dragOpts
      );
      if (feedback?.point) {
        this._destGripMarker = createDestGripMarker(
          this._getPaper(), this.runtime, feedback.point, feedback.valid, feedback.style
        );
      }
    }

    if (this.runtime.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    const paperInst = this._getPaper();
    if (paperInst?.view) {
      paperInst.view.update();
    }

    return true;
  }

  onMouseUp() {
    if (!this.activeGripEntity || !this.activeGripId) return false;

    if (this._isMultiSelectionDrag) {
      if (this.session.isConfirmed) {
        this.session.commitMoveCommand();
      } else if (!this._isShiftOnDown && this._wasAlreadySelectedOnDown && this.activeGripId && this.activeGripId !== 'edge' && !String(this.activeGripId).startsWith('edge_')) {
        const target = this._resolveDomainTarget(this.activeGripEntity);
        this.service.selectionManager?.selectParametricGrip?.(target, this.activeGripId, false);
      }
      this.reset();
      this.runtime?.hud?.clearDragRubberBand?.();
      this.runtime?.selectionRenderer?.renderBezierHandles?.();
      return true;
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const controller = target?.data?.controller;
    const activeGripId = this.activeGripId;

    if (this._isRectCornerDrag && target?.type === 'rectangle') {
      const cornerIndex = this._rectCornerIndex;
      const shiftToggleOnUp = Boolean(this._rectCornerShiftToggleOnUp);
      const isolateOnUp = Boolean(this._rectCornerIsolateOnUp);
      const usedCmdDuringDrag = Boolean(this._rectCornerUsedCmdDuringDrag);
      const initialState = target.endCornerRadiusEdit(this.session.isConfirmed);
      const finalState = target.getTransformState();
      if (this.session.isConfirmed && initialState && finalState) {
        if (usedCmdDuringDrag) {
          this.cornerRadiusSession.selectAllCornersOfRect(target);
        }
        const cmd = new TransformEntityCommand(this.service, target, initialState, finalState);
        this.service.executeCommand(cmd);
        this.cornerRadiusSession.syncPrompt();
      } else {
        if (initialState) {
          target.applyTransformState(initialState);
        }
        if (shiftToggleOnUp) {
          this.cornerRadiusSession.select(target, cornerIndex, { toggle: true });
        } else if (isolateOnUp) {
          this.cornerRadiusSession.select(target, cornerIndex);
        }
      }
      this.reset();
      this.runtime?.hud?.clearDragRubberBand?.();
      this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
      this.runtime?.selectionRenderer?.renderBezierHandles?.();
      return true;
    }

    if (this.session.isConfirmed) {
      const initialState = typeof target?.getInitialTransformState === 'function'
        ? target.getInitialTransformState()
        : (controller?.getInitialTransformState?.() || null);
      const finalState = typeof target?.getTransformState === 'function'
        ? target.getTransformState()
        : (controller?.getTransformState?.() || null);

      const convertedEntity =
        this.converter.tryConvertCircleToEllipse(target, initialState) ||
        this.converter.tryConvertEllipseToLine(target, initialState) ||
        this.converter.tryConvertEllipseToCircle(target, initialState) ||
        this.converter.tryConvertEllipticalArcToArc(target, initialState) ||
        this.converter.tryConvertEllipticalArcToEllipse(target, initialState);

      if (!convertedEntity && initialState && finalState) {
        const cmd = new TransformEntityCommand(this.service, target, initialState, finalState);
        this.service.executeCommand(cmd);
      }
    } else if (this._isParametricDomainEntity(target) && !this._isShiftOnDown && this._wasAlreadySelectedOnDown && activeGripId && activeGripId !== 'edge') {
      this.service.selectionManager?.selectParametricGrip?.(target, activeGripId, false);
    }

    if (typeof target?.endTransform === 'function') {
      target.endTransform();
    } else if (controller && typeof controller.endTransform === 'function') {
      controller.endTransform();
    }

    this.reset();
    this.runtime?.hud?.clearDragRubberBand?.();
    if (this.runtime?.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    return true;
  }

  isActive() {
    return !!(this.activeGripEntity && this.activeGripId);
  }

  cancelDrag() {
    if (!this.activeGripEntity) return false;

    if (this._isMultiSelectionDrag) {
      this.session.cancel();
      this.reset();
      this.runtime?.hud?.clearDragRubberBand?.();
      this.runtime?.selectionRenderer?.renderBezierHandles?.();
      const paperInst = this._getPaper();
      if (paperInst?.view) paperInst.view.update();
      return true;
    }

    const target = this._resolveDomainTarget(this.activeGripEntity);
    const controller = target?.data?.controller;
    if (this.session?.isConfirmed) {
      if (this._isRectCornerDrag && target?.type === 'rectangle') {
        target.cancelCornerRadiusEdit?.();
        this.reset();
        this.runtime?.hud?.clearDragRubberBand?.();
        this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
        this.runtime?.selectionRenderer?.renderBezierHandles?.();
        const paperInst = this._getPaper();
        if (paperInst?.view) paperInst.view.update();
        return true;
      }

      if (typeof target?.cancelTransform === 'function') {
        target.cancelTransform();
      } else if (typeof controller?.cancelTransform === 'function') {
        controller.cancelTransform();
      }
    }

    this.reset();
    this.runtime?.hud?.clearDragRubberBand?.();
    if (this.runtime?.selectionRenderer?.renderBezierHandles) {
      this.runtime.selectionRenderer.renderBezierHandles();
    }
    const paperInst = this._getPaper();
    if (paperInst?.view) {
      paperInst.view.update();
    }
    return true;
  }

  reset() {
    const target = this._resolveDomainTarget(this.activeGripEntity);
    const controller = target?.data?.controller;
    if (!this._isMultiSelectionDrag) {
      if (typeof target?.endTransform === 'function') {
        target.endTransform();
      } else if (controller && typeof controller.endTransform === 'function') {
        controller.endTransform();
      }
    }

    if (this._destGripMarker) {
      this._destGripMarker.remove();
      this._destGripMarker = null;
    }

    this.session?.reset();
    this.activeGripEntity = null;
    this.activeGripId = null;
    this.gripStartPoint = null;
    this._isRectCornerDrag = false;
    this._rectCornerIndex = null;
    this._rectCornerShiftToggleOnUp = false;
    this._rectCornerIsolateOnUp = false;
    this._rectCornerUsedCmdDuringDrag = false;
    this._lastRectCornerDragPt = null;
    this._isDraggingEdge = false;
    this._wasAlreadySelectedOnDown = false;
    this._wasWholeEntitySelectedOnDown = false;
    this._isShiftOnDown = false;
    this._isMultiSelectionDrag = false;
    if (this.runtime) {
      this.runtime.activeParametricGrip = null;
      this.runtime.hoveredParametricGrip = null;
    }
  }

  refreshRectCornerDragModifiers(nativeEvent) {
    if (!this._isRectCornerDrag || !this._lastRectCornerDragPt) return false;
    return this.onMouseDrag({
      point: this._lastRectCornerDragPt,
      event: nativeEvent
    });
  }
}