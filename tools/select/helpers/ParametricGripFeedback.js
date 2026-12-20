/**
 * tools/select/ParametricGripFeedback.js
 * Gestión de HUD, rubber-bands, etiquetas y marcadores visuales para ParametricGripHandler.
 */

import { CAD_THEME } from '../../../config/cadTheme.js';
import { intersectEllipseEllipse, intersectEllipseWithPath } from '../../../services/engines/modify/EllipseIntersectionMath.js';

export function collectEllipticalArcExtensionIntersections(paper, service, runtime, target, targetPaper, rawPoint) {
  if (!paper || !target || !rawPoint || !service?.entities) return [];
  const snapFilters = service.snapFilters || {};
  if (service.isSnapMasterEnabled === false || snapFilters.intersection === false) return [];

  const init = target._initialEllipseState;
  const center = init?.center || target.center;
  const rx = Number.isFinite(init?.radiusX) ? init.radiusX : target.radiusX;
  const ry = Number.isFinite(init?.radiusY) ? init.radiusY : target.radiusY;
  const rot = Number.isFinite(init?.rotationAngle) ? init.rotationAngle : target.rotationAngle;
  if (!center || !Number.isFinite(rx) || !Number.isFinite(ry)) return [];

  const snapRadius = 14 / (paper.view?.zoom || 1);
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
  const layerManager = runtime?.layerManager || null;
  for (const rawEnt of service.entities) {
    const item = rawEnt?.paperItem || rawEnt;
    if (!item || item === targetPaper || item.visible === false) continue;
    if (item.data?.isGrid || item.data?.isAuxiliary || item.data?.isHandle || item.data?.isPointEntity) continue;
    if (layerManager && !layerManager.isEntityVisible(item)) continue;
    if (!(item instanceof paper.Path)) continue;

    const isItemElliptical = Boolean(
      item.data?.isEllipseEntity ||
      item.data?.isEllipticalArcEntity ||
      item.data?.entity?.type === 'ellipse' ||
      item.data?.entity?.type === 'elliptical_arc'
    );
    const pts = isItemElliptical
      ? intersectEllipseEllipse(paper, fullEllipseProbe, item)
      : intersectEllipseWithPath(paper, fullEllipseProbe, item);

    pts.forEach((pt) => {
      if (pt.getDistance(rawPoint) <= snapRadius) {
        results.push({ point: pt.clone(), type: 'intersection', entity: targetPaper, priority: 0 });
      }
    });
  }
  return results;
}

export function createDestGripMarker(paper, runtime, pt, valid = true, style = 'square') {
  const hudLayer = runtime?.hudLayer || runtime?.controlHandlesGroup;
  if (!paper || !hudLayer || !pt) return null;
  const zoom = paper.view?.zoom || 1;
  const cfg = CAD_THEME.handles || {};
  const basePx = style === 'bezierHandle'
    ? ((cfg.bezierHandleSizePx || 6.0) + 0.5)
    : (cfg.anchorSizeSelectedPx || 7.5);
  const side = basePx / zoom;
  const invalidColor = CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444';
  const strokeColor = valid ? (cfg.anchorStrokeSelected || '#ffff00') : invalidColor;
  const marker = new paper.Path.Rectangle({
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
  return marker;
}

export function updateGripDragFeedback(paper, runtime, target, activeGripId, targetPt, gripStartPoint, isWholeParametricDrag, isCtrl, isShift, dragOpts) {
  const hud = runtime.hud;
  const rbColor = hud.resolveSelectionRubberBandColor();
  const invalidColor = CAD_THEME.rubberBand?.invalidStrokeColor || '#ef4444';
  const isSolutionValid = target._isGripSolutionValid !== false;
  const ellipseFeedbackColor = isSolutionValid ? rbColor : invalidColor;

  let markerPt = null;
  let markerStyle = 'square';
  let markerValid = true;

  const rawGrips = typeof target.getGrips === 'function' ? target.getGrips() : null;
  const grips = Array.isArray(rawGrips) ? rawGrips : (rawGrips?.grips || []);
  const activeGripDef = grips.find((g) => g.id === activeGripId);

  if (target.type === 'image' && !isWholeParametricDrag) {
    const gripPt = activeGripDef?.point || targetPt;
    markerPt = gripPt;
    hud.updateDragRubberBand(gripStartPoint, targetPt, { color: rbColor });
    hud.updateFeedbackLabels(gripStartPoint, targetPt, { color: rbColor, force: true });
  } else if (target.type === 'bspline' && !isWholeParametricDrag) {
    const gripPt = activeGripDef?.point || targetPt;
    markerPt = gripPt;
    hud.updateDragRubberBand(gripStartPoint, gripPt, { color: rbColor });
    hud.updateFeedbackLabels(gripStartPoint, gripPt, { color: rbColor, force: true });
  } else if (isWholeParametricDrag) {
    runtime?.renderPivotMarker?.(targetPt);
    hud.updateDragRubberBand(gripStartPoint, targetPt, { color: rbColor });
    hud.updateFeedbackLabels(gripStartPoint, targetPt, {
      primaryLabel: 'L',
      color: rbColor,
      force: true
    });
  } else if (target.type === 'circle') {
    const gripPt = activeGripDef?.point || targetPt;
    const oppositeMap = { e: 'w', w: 'e', n: 's', s: 'n' };
    const oppGripDef = isCtrl ? grips.find((g) => g.id === oppositeMap[activeGripId]) : null;
    const fromPt = oppGripDef?.point || target.center;
    markerPt = gripPt;
    hud.updateDragRubberBand(fromPt, gripPt, { color: rbColor });
    const pendingEllipse = target._pendingConvertToEllipse;
    if (pendingEllipse) {
      const isXAxis = activeGripId === 'e' || activeGripId === 'w';
      hud.updateFeedbackLabels(fromPt, gripPt, {
        primaryLabel: isXAxis ? 'Rx' : 'Ry',
        primaryValue: isXAxis ? pendingEllipse.radiusX : pendingEllipse.radiusY,
        color: rbColor,
        hideAngle: true,
        force: true
      });
    } else {
      hud.updateFeedbackLabels(fromPt, gripPt, {
        primaryLabel: isCtrl ? 'D' : 'R',
        primaryValue: isCtrl ? target.diameter : target.radius,
        color: rbColor,
        force: true
      });
    }
  } else if (target.type === 'arc') {
    const gripPt = activeGripDef?.point || targetPt;
    markerPt = gripPt;
    hud.updateDragRubberBand(target.center, gripPt, { color: rbColor });
    hud.updateFeedbackLabels(target.center, gripPt, {
      primaryLabel: 'R',
      primaryValue: target.radius,
      color: rbColor,
      force: true
    });
  } else if (target.type === 'ellipse' || target.type === 'elliptical_arc') {
    if (target.type === 'elliptical_arc' && (activeGripId === 'start' || activeGripId === 'end')) {
      const isClosingToEllipse = Boolean(target._pendingCloseToEllipse);
      const oppGripDef = grips.find((g) => g.id === (activeGripId === 'start' ? 'end' : 'start'));
      const gripPt = activeGripDef?.point || target.pointAtParametricAngle(activeGripId === 'start' ? target.startAngle : target.endAngle) || targetPt;
      const displayPt = isClosingToEllipse ? (oppGripDef?.point || targetPt) : gripPt;
      const currentAng = isClosingToEllipse
        ? (activeGripId === 'start' ? target.endAngle : target.startAngle)
        : (activeGripId === 'start' ? target.startAngle : target.endAngle);
      markerPt = displayPt;
      hud.updateDragRubberBand(target.center, displayPt, { color: rbColor });
      hud.updateFeedbackLabels(target.center, displayPt, {
        primaryLabel: 'Áng',
        primaryValue: currentAng,
        secondaryText: isClosingToEllipse ? 'Barrido: 360.0° (Elipse)' : `Barrido: ${target.sweepAngle.toFixed(1)}°`,
        color: rbColor,
        hideAngle: false,
        force: true
      });
    } else {
      const isFocalGrip = activeGripId === 'f1' || activeGripId === 'f2';
      markerValid = isSolutionValid;
      if (isFocalGrip) {
        const oppFocusId = activeGripId === 'f1' ? 'f2' : 'f1';
        const oppFocusDef = grips.find((g) => g.id === oppFocusId);
        const fromPt = isCtrl ? (oppFocusDef?.point || target.center) : target.center;
        const gripPt = targetPt;
        const focalSep = isCtrl ? fromPt.getDistance(gripPt) : (fromPt.getDistance(gripPt) * 2);
        const axisVec = gripPt.subtract(fromPt);
        let majorAngle = -axisVec.angle;
        if (majorAngle < 0) majorAngle += 360;
        markerPt = gripPt;
        markerStyle = 'bezierHandle';
        hud.updateDragRubberBand(fromPt, gripPt, { color: ellipseFeedbackColor });
        hud.updateFeedbackLabels(fromPt, gripPt, {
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
        const oppGripDef = isCtrl ? grips.find((g) => g.id === oppositeMap[activeGripId]) : null;
        const fromPt = oppGripDef?.point || target.center;
        const isXAxis = activeGripId === 'e' || activeGripId === 'w';
        const semiVal = isXAxis ? target.radiusX : target.radiusY;
        markerPt = gripPt;
        hud.updateDragRubberBand(fromPt, gripPt, { color: ellipseFeedbackColor });
        hud.updateFeedbackLabels(fromPt, gripPt, {
          primaryLabel: isCtrl ? (isXAxis ? 'Dx' : 'Dy') : (isXAxis ? 'Rx' : 'Ry'),
          primaryValue: isCtrl ? semiVal * 2 : semiVal,
          color: ellipseFeedbackColor,
          hideAngle: true,
          force: true
        });
      }
    }
  }

  return markerPt ? { point: markerPt, valid: markerValid, style: markerStyle } : null;
}
