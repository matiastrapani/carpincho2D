/**
 * tools/select/ParametricGripHandler.js - Gestor de interacción y transformaciones con Grips Paramétricos
 */

import { TransformEntityCommand, ReplaceEntityCommand } from '../../services/commands/cadCommands.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { EllipseEntity } from '../../entities/EllipseEntity.js';
import { CAD_THEME } from '../../config/cadTheme.js';
import { RectCornerRadiusConsoleSession } from './RectCornerRadiusConsoleSession.js';
import { MixedDragSession } from './MixedDragSession.js';
import {
  intersectEllipseEllipse,
  intersectEllipseWithPath
} from '../../services/engines/EllipseIntersectionMath.js';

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
    this._wasWholeEntitySelectedOnDown = this._isWholeParametricSelected(target);
    this._wasAlreadySelectedOnDown = isGripMarker
      ? Boolean(this._wasWholeEntitySelectedOnDown || sm?.isSelectedParametricGrip?.(target, itemData.gripId))
      : false;

    if (isParametricEdge) {
      if (isShift) {
        if (this._wasWholeEntitySelectedOnDown) {
          sm?.deselectEntity?.(target);
        } else {
          sm?.selectEntity?.(target, true);
        }
      } else if (!this._wasWholeEntitySelectedOnDown) {
        sm?.selectEntity?.(target, false);
      }
    } else if (isGripMarker) {
      if (isShift) {
        if (this._wasAlreadySelectedOnDown) {
          sm?.deselectParametricGrip?.(target, itemData.gripId);
          return;
        }
        sm?.selectParametricGrip?.(target, itemData.gripId, true);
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
        if (!closestGrip) {
          let minDist = Infinity;
          grips.forEach((g) => {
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
    this._isMultiSelectionDrag = this._hasMixedSubSelection();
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

  _collectEllipticalArcExtensionIntersections(target, targetPaper, rawPoint) {
    const p = this._getPaper();
    if (!p || !target || !rawPoint || !this.service?.entities) return [];
    const snapFilters = this.service.snapFilters || {};
    if (this.service.isSnapMasterEnabled === false || snapFilters.intersection === false) return [];

    const init = target._initialEllipseState;
    const center = init?.center || target.center;
    const rx = Number.isFinite(init?.radiusX) ? init.radiusX : target.radiusX;
    const ry = Number.isFinite(init?.radiusY) ? init.radiusY : target.radiusY;
    const rot = Number.isFinite(init?.rotationAngle) ? init.rotationAngle : target.rotationAngle;
    if (!center || !Number.isFinite(rx) || !Number.isFinite(ry)) return [];

    const snapRadius = 14 / (p.view?.zoom || 1);
    const fullEllipseProbe = {
      data: {
        isEllipseEntity: true,
        centerPt: center.clone(),
        radiusX: rx,
        radiusY: ry,
        rotationAngle: rot
      }
    };

    const results = [];
    const layerManager = this.runtime?.layerManager || null;
    for (const rawEnt of this.service.entities) {
      const item = rawEnt?.paperItem || rawEnt;
      if (!item || item === targetPaper || item.visible === false) continue;
      if (item.data?.isGrid || item.data?.isAuxiliary || item.data?.isHandle || item.data?.isPointEntity) continue;
      if (layerManager && !layerManager.isEntityVisible(item)) continue;
      if (!(item instanceof p.Path)) continue;

      const isItemElliptical = Boolean(
        item.data?.isEllipseEntity ||
        item.data?.isEllipticalArcEntity ||
        item.data?.entity?.type === 'ellipse' ||
        item.data?.entity?.type === 'elliptical_arc'
      );
      const pts = isItemElliptical
        ? intersectEllipseEllipse(p, fullEllipseProbe, item)
        : intersectEllipseWithPath(p, fullEllipseProbe, item);

      pts.forEach((pt) => {
        if (pt.getDistance(rawPoint) <= snapRadius) {
          results.push({ point: pt.clone(), type: 'intersection', entity: targetPaper, priority: 0 });
        }
      });
    }
    return results;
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
    const isWholeParametricDrag = isParametric &&
      !this._isDraggingEdge &&
      (
        isCenterGrip ||
        this._wasWholeEntitySelectedOnDown ||
        this._isWholeParametricSelected(target)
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
      ? this._collectEllipticalArcExtensionIntersections(target, targetPaper, event.point)
      : [];
    const customSnapPoints = [...(fixedSnaps || []), ...intersectionSnaps];
    const targetPt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: this.gripStartPoint,
      isShift: isWholeParametricDrag ? isShift : false,
      path: isArcAngleGrip ? null : targetPaper,
      excludeEntity: target,
      ignoreEntities: ignoreList,
      disableFromPoint: isArcAngleGrip,
      customSnapPoints: customSnapPoints.length > 0 ? customSnapPoints : null
    });

    this.runtime.hud.updateHUD(targetPt);

    if (isWholeParametricDrag) {
      const startCenter =
        target._initialCircleState?.center ||
        target._initialArcState?.center ||
        target._initialEllipseState?.center ||
        target.center;
      target.center = startCenter.add(targetPt.subtract(this.gripStartPoint));
    } else if (hasDomainDrag) {
      target.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
    } else {
      controller.onGripDrag(this.activeGripId, targetPt, this.gripStartPoint, dragOpts);
    }

    if (this._destGripMarker) {
      this._destGripMarker.remove();
      this._destGripMarker = null;
    }

    if (isParametric && target.center) {
      const rbColor = this.runtime.hud.resolveSelectionRubberBandColor();
      const invalidColor = CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444';
      const renderDestGripMarker = (pt, valid = true, style = 'square') => {
        const p = this._getPaper();
        const hudLayer = this.runtime?.hudLayer || this.runtime?.controlHandlesGroup;
        if (!p || !hudLayer || !pt) return;
        const zoom = p.view?.zoom || 1;
        const cfg = CAD_THEME.handles || {};
        const basePx = style === 'bezierHandle'
          ? ((cfg.bezierHandleSizePx || 6.0) + 0.5)
          : (cfg.anchorSizeSelectedPx || 7.5);
        const side = basePx / zoom;
        const strokeColor = valid ? (cfg.anchorStrokeSelected || '#ffff00') : invalidColor;
        const marker = new p.Path.Rectangle({
          point: [pt.x - side / 2, pt.y - side / 2],
          size: [side, side],
          fillColor: cfg.anchorFillSelected || '#10141D',
          strokeColor,
          strokeWidth: (cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom,
          insert: false,
          guide: true,
          data: { isAuxiliary: true }
        });
        hudLayer.addChild(marker);
        this._destGripMarker = marker;
      };

      if (target.type === 'image' && !isWholeParametricDrag) {
        const rawGrips = target.getGrips();
        const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
        const activeGripDef = (grips || []).find((g) => g.id === this.activeGripId);
        const gripPt = activeGripDef?.point || targetPt;
        if (!this._isDraggingEdge) {
          renderDestGripMarker(gripPt, true, 'square');
        }
        this.runtime.hud.updateDragRubberBand(this.gripStartPoint, targetPt, { color: rbColor });
        this.runtime.hud.updateFeedbackLabels(this.gripStartPoint, targetPt, {
          color: rbColor,
          force: true
        });
      } else
      if (isWholeParametricDrag) {
        const pivotStartPt = this.gripStartPoint;
        this.runtime?.renderPivotMarker?.(targetPt);
        this.runtime.hud.updateDragRubberBand(pivotStartPt, targetPt, { color: rbColor });
        this.runtime.hud.updateFeedbackLabels(pivotStartPt, targetPt, {
          primaryLabel: 'L',
          color: rbColor,
          force: true
        });
      } else if (target.type === 'circle') {
        const rawGrips = target.getGrips();
        const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
        const activeGripDef = (grips || []).find((g) => g.id === this.activeGripId);
        const gripPt = activeGripDef?.point || targetPt;
        const oppositeMap = { e: 'w', w: 'e', n: 's', s: 'n' };
        const oppGripDef = isCtrl
          ? (grips || []).find((g) => g.id === oppositeMap[this.activeGripId])
          : null;
        const fromPt = oppGripDef?.point || target.center;

        renderDestGripMarker(gripPt, true);
        this.runtime.hud.updateDragRubberBand(fromPt, gripPt, { color: rbColor });
        this.runtime.hud.updateFeedbackLabels(fromPt, gripPt, {
          primaryLabel: isCtrl ? 'D' : 'R',
          primaryValue: isCtrl ? target.diameter : target.radius,
          color: rbColor,
          force: true
        });
      } else if (target.type === 'arc') {
        const rawGrips = target.getGrips();
        const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
        const activeGripDef = (grips || []).find((g) => g.id === this.activeGripId);
        const gripPt = activeGripDef?.point || targetPt;
        renderDestGripMarker(gripPt, true);
        this.runtime.hud.updateDragRubberBand(target.center, gripPt, { color: rbColor });
        this.runtime.hud.updateFeedbackLabels(target.center, gripPt, {
          primaryLabel: 'R',
          primaryValue: target.radius,
          color: rbColor,
          force: true
        });
      } else if (target.type === 'ellipse' || target.type === 'elliptical_arc') {
        const rawGrips = target.getGrips();
        const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
        const activeGripDef = (grips || []).find((g) => g.id === this.activeGripId);

        if (target.type === 'elliptical_arc' && (this.activeGripId === 'start' || this.activeGripId === 'end')) {
          const isClosingToEllipse = Boolean(target._pendingCloseToEllipse);
          const oppGripDef = (grips || []).find((g) => g.id === (this.activeGripId === 'start' ? 'end' : 'start'));
          const gripPt = activeGripDef?.point || target.pointAtParametricAngle(this.activeGripId === 'start' ? target.startAngle : target.endAngle) || targetPt;
          const displayPt = isClosingToEllipse ? (oppGripDef?.point || targetPt) : gripPt;
          const currentAng = isClosingToEllipse
            ? (this.activeGripId === 'start' ? target.endAngle : target.startAngle)
            : (this.activeGripId === 'start' ? target.startAngle : target.endAngle);
          renderDestGripMarker(displayPt, true, 'square');
          this.runtime.hud.updateDragRubberBand(target.center, displayPt, { color: rbColor });
          this.runtime.hud.updateFeedbackLabels(target.center, displayPt, {
            primaryLabel: 'Áng',
            primaryValue: currentAng,
            secondaryText: isClosingToEllipse ? 'Barrido: 360.0° (Elipse)' : `Barrido: ${target.sweepAngle.toFixed(1)}°`,
            color: rbColor,
            hideAngle: false,
            force: true
          });
        } else {
        
        const isFocalGrip = this.activeGripId === 'f1' || this.activeGripId === 'f2';
        const isSolutionValid = target._isGripSolutionValid !== false;
        const ellipseFeedbackColor = isSolutionValid ? rbColor : invalidColor;

        if (isFocalGrip) {
          const oppFocusId = this.activeGripId === 'f1' ? 'f2' : 'f1';
          const oppFocusDef = (grips || []).find((g) => g.id === oppFocusId);
          const fromPt = isShift ? target.center : (oppFocusDef?.point || target.center);
          const gripPt = targetPt;
          const focalSep = isShift ? (fromPt.getDistance(gripPt) * 2) : fromPt.getDistance(gripPt);
          const axisVec = gripPt.subtract(fromPt);
          let majorAngle = -axisVec.angle;
          if (majorAngle < 0) majorAngle += 360;

          renderDestGripMarker(gripPt, isSolutionValid, 'bezierHandle');
          this.runtime.hud.updateDragRubberBand(fromPt, gripPt, { color: ellipseFeedbackColor });
          this.runtime.hud.updateFeedbackLabels(fromPt, gripPt, {
            primaryLabel: '2c',
            primaryValue: focalSep,
            secondaryText: `A: ${majorAngle.toFixed(1)}°`,
            color: ellipseFeedbackColor,
            hideAngle: false,
            force: true
          });
        } else {

          const gripPt = (isCtrl || isShift) ? (activeGripDef?.point || targetPt) : targetPt;
          const oppositeMap = { e: 'w', w: 'e', n: 's', s: 'n' };
          const oppGripDef = isCtrl
            ? (grips || []).find((g) => g.id === oppositeMap[this.activeGripId])
            : null;
          const fromPt = oppGripDef?.point || target.center;
          const isXAxis = this.activeGripId === 'e' || this.activeGripId === 'w';
          const semiVal = isXAxis ? target.radiusX : target.radiusY;
          renderDestGripMarker(gripPt, isSolutionValid, 'square');
          this.runtime.hud.updateDragRubberBand(fromPt, gripPt, { color: ellipseFeedbackColor });
          this.runtime.hud.updateFeedbackLabels(fromPt, gripPt, {
            primaryLabel: isCtrl ? (isXAxis ? 'Dx' : 'Dy') : (isXAxis ? 'Rx' : 'Ry'),
            primaryValue: isCtrl ? semiVal * 2 : semiVal,
            color: ellipseFeedbackColor,
            hideAngle: true,
            force: true
          });
        }
        }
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

  _tryConvertEllipticalArcToArc(target, initialState) {
    if (!target || target.type !== 'elliptical_arc') return false;
    const isCircleProportions =
      target.focalDistance <= 1e-9 &&
      Math.abs(target.radiusX - target.radiusY) <= 1e-9;
    if (!target._pendingConvertToCircle && !isCircleProportions) return false;
    if (target.focalDistance > 1e-9) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const radius = (target.radiusX + target.radiusY) * 0.5;
    const arcEntity = ArcEntity.create(target.center, radius, target.startAngle, target.endAngle, {
      paper: p,
      anticlockwise: target.anticlockwise,
      isDynamic: oldPaper.data?.isDynamicStroke !== false,
      baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
      layerId: oldPaper.data?.layerId
    });
    if (!arcEntity) return false;

    const newPaper = arcEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data?.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    arcEntity.name = this.runtime?.generateNextEntityName?.('Arco') || 'Arco';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    const replaceCmd = new ReplaceEntityCommand(this.service, target, arcEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  _tryConvertEllipticalArcToArc(target, initialState) {
    if (!target || target.type !== 'elliptical_arc') return false;
    const isCircleProportions =
      target.focalDistance <= 1e-9 &&
      Math.abs(target.radiusX - target.radiusY) <= 1e-9;
    if (!target._pendingConvertToCircle && !isCircleProportions) return false;
    if (target.focalDistance > 1e-9) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const radius = (target.radiusX + target.radiusY) * 0.5;
    const rot = target.rotationAngle || 0;
    const startAngle = target.startAngle + rot;
    const endAngle = target.endAngle + rot;

    const arcEntity = ArcEntity.create(target.center, radius, startAngle, endAngle, {
      paper: p,
      anticlockwise: target.anticlockwise,
      isDynamic: oldPaper.data?.isDynamicStroke !== false,
      baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
      layerId: oldPaper.data?.layerId
    });
    if (!arcEntity) return false;

    const newPaper = arcEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data?.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    arcEntity.name = this.runtime?.generateNextEntityName?.('Arco') || 'Arco';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    const replaceCmd = new ReplaceEntityCommand(this.service, target, arcEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  _tryConvertEllipseToCircle(target, initialState) {
    if (!target || target.type !== 'ellipse') return false;
    if (target.focalDistance > 1e-3) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const avgRadius = (target.radiusX + target.radiusY) * 0.5;
    const circleEntity = CircleEntity.create(target.center, avgRadius, {
      paper: p,
      isDynamic: oldPaper.data?.isDynamicStroke !== false,
      baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
      rotationAngle: target.rotationAngle,
      layerId: oldPaper.data?.layerId
    });
    if (!circleEntity) return false;

    const newPaper = circleEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data?.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    circleEntity.name = this.runtime?.generateNextEntityName?.('Círculo') || 'Círculo';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    const replaceCmd = new ReplaceEntityCommand(this.service, target, circleEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  _tryConvertEllipticalArcToEllipse(target, initialState) {
    if (!target || target.type !== 'elliptical_arc') return false;
    if (!target._pendingCloseToEllipse) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const ellipseEntity = EllipseEntity.create(
      target.center,
      target.radiusX,
      target.radiusY,
      target.rotationAngle,
      {
        paper: p,
        isDynamic: oldPaper.data?.isDynamicStroke !== false,
        baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
        layerId: oldPaper.data?.layerId
      }
    );
    if (!ellipseEntity) return false;

    const newPaper = ellipseEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data?.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    ellipseEntity.name = this.runtime?.generateNextEntityName?.('Elipse') || 'Elipse';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    const replaceCmd = new ReplaceEntityCommand(this.service, target, ellipseEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  onMouseUp() {
    if (!this.activeGripEntity || !this.activeGripId) return false;

    if (this._isMultiSelectionDrag) {
      if (this.session.isConfirmed) {
        this.session.commitMoveCommand();
      } else if (!this._isShiftOnDown && this._wasAlreadySelectedOnDown && this.activeGripId && this.activeGripId !== 'edge') {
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
        this._tryConvertEllipseToCircle(target, initialState) ||
        this._tryConvertEllipticalArcToArc(target, initialState) ||
        this._tryConvertEllipticalArcToEllipse(target, initialState);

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