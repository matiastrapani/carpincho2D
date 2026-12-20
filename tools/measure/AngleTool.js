/**
 * tools/measure/AngleTool.js - Herramienta de medición de ángulo por 2 líneas o 3 puntos (vértice + 2 rayos)
 */

import { BaseTool } from '../BaseTool.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { CAD_THEME } from '../../config/cadTheme.js';

const PARALLEL_EPSILON = 1e-7;
const MIN_VEC_LENGTH = 1e-6;

export class AngleTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('measure_angle', { defaultPromptKey: 'start' });
    this.preservesSelection = false;
    this.preservesEditMode = true;
    this.cursorMode = 'pick';

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.measure_angle.displayName,
      entitiesOnly: true
    });

    // Estado compartido
    this.mode = 'initial'; // 'initial' | 'two_lines' | 'three_points'
    this.lastCursorPoint = null;

    // Estado modo 2 líneas
    this.firstLineData = null; // { entity, paperItem, p1, p2 }
    this.hoveredLineEntity = null;

    // Estado modo 3 puntos (Punto 1 -> Vértice -> Punto 2)
    this.firstRayPoint = null;
    this.vertexPoint = null;

    // Guías efímeras en hudLayer
    this.firstLineHighlight = null;
    this.previewLine1 = null;
    this.previewLine2 = null;
    this.previewArc = null;
  }

  onActivate() {
    this.resetMeasurement(true);
  }

  _setPhase(mode, cursorMode) {
    this.mode = mode;
    if (cursorMode && this.cursorMode !== cursorMode) {
      this.cursorMode = cursorMode;
      this.refreshCursorMode();
    }
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.measure_angle.prompts;
    if (this.mode === 'two_lines') {
      this.setStep(prompts.secondLine);
      return;
    }
    if (this.mode === 'three_points') {
      this.setStep(this.vertexPoint ? prompts.secondPoint : prompts.vertex);
      return;
    }
    this.setStep(prompts.start);
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  _setHoveredLine(entity) {
    if (this.hoveredLineEntity === entity) return;
    this.hoveredLineEntity = entity;
    this.service.hoveredEntity = entity || null;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _extractLinearSegment(entityOrItem, hitPoint = null) {
    const paperItem = this._resolvePaperItem(entityOrItem);
    if (!paperItem || !paperItem.visible) return null;

    const domain = paperItem.data?.entity || (entityOrItem?.paperItem ? entityOrItem : null) || paperItem;
    if (domain?.type === 'point' || paperItem.data?.isPointEntity) return null;

    const curves = paperItem.curves;
    if (!Array.isArray(curves) || curves.length === 0) return null;

    let targetCurve = null;
    let curveIndex = -1;
    if (curves.length === 1) {
      targetCurve = curves[0];
      curveIndex = 0;
    } else if (hitPoint) {
      let bestDist = Infinity;
      for (let i = 0; i < curves.length; i++) {
        const curve = curves[i];
        if (!curve.isStraight()) continue;
        const nearest = curve.getNearestPoint(hitPoint);
        const dist = nearest ? nearest.getDistance(hitPoint) : Infinity;
        if (dist < bestDist) {
          bestDist = dist;
          targetCurve = curve;
          curveIndex = i;
        }
      }
    }

    if (!targetCurve || !targetCurve.isStraight()) return null;

    const p1 = targetCurve.point1?.clone();
    const p2 = targetCurve.point2?.clone();
    if (!p1 || !p2 || p1.getDistance(p2) < MIN_VEC_LENGTH) return null;

    return {
      entity: domain,
      paperItem,
      curveIndex,
      isMultiSegment: curves.length > 1,
      p1,
      p2
    };
  }

  _isSameSegment(segA, segB) {
    if (!segA || !segB) return false;
    if (segA.paperItem !== segB.paperItem) return false;
    if (segA.curveIndex !== -1 && segB.curveIndex !== -1) {
      return segA.curveIndex === segB.curveIndex;
    }
    return segA.p1.getDistance(segB.p1) < 1e-6 && segA.p2.getDistance(segB.p2) < 1e-6;
  }

  _renderFirstSegmentHighlight(segData) {
    this._clearFirstSegmentHighlight();
    if (!segData) return;

    if (!segData.isMultiSegment && segData.entity) {
      this.service.selectEntity(segData.entity, false);
      return;
    }

    const hudLayer = this.getHudLayer();
    const item = segData.paperItem;
    const selLineCfg = CAD_THEME.selection?.line || {};
    const strokeColor = selLineCfg.strokeColor || '#88ff00';
    const widthMultiplier = selLineCfg.widthMultiplier || 1.5;
    const baseWidth = item?.strokeWidth || 1;

    this.firstLineHighlight = new this.paper.Path.Line({
      from: segData.p1.clone(),
      to: segData.p2.clone(),
      strokeColor,
      strokeWidth: baseWidth * widthMultiplier,
      strokeCap: item?.strokeCap || 'butt',
      dashArray: item?.dashArray ? [...item.dashArray] : undefined,
      guide: true,
      data: { isAuxiliary: true },
      insert: false
    });

    hudLayer.addChild(this.firstLineHighlight);
  }

  _clearFirstSegmentHighlight() {
    if (this.firstLineHighlight) {
      this.firstLineHighlight.remove();
      this.firstLineHighlight = null;
    }
    if (this.firstLineData && !this.firstLineData.isMultiSegment) {
      this.service.deselectAllEntities();
    }
  }

  _pickLinearTargetAt(point) {
    if (!point) return null;
    const zoom = this.paper.view?.zoom || 1;
    const tol = 10 / zoom;
    const hits = this.selectionHandler.selectionMenuHandler.getSortedHits(point, tol);
    for (const hit of hits) {
      const candidate = hit?.entity;
      if (!candidate || !this.selectionHandler._isEntityAllowed(candidate)) continue;
      const segData = this._extractLinearSegment(candidate, point);
      if (segData) return segData;
    }
    return null;
  }

  _intersectInfiniteLines(a1, a2, b1, b2) {
    const r = a2.subtract(a1);
    const s = b2.subtract(b1);
    const denom = r.cross(s);
    if (Math.abs(denom) < PARALLEL_EPSILON) return null;
    const t = b1.subtract(a1).cross(s) / denom;
    return a1.add(r.multiply(t));
  }

  _pickRayDirection(segData, vertex, referencePt = null) {
    const d1 = segData.p1.subtract(vertex);
    const d2 = segData.p2.subtract(vertex);
    const len1 = d1.length;
    const len2 = d2.length;

    if (len1 < MIN_VEC_LENGTH && len2 < MIN_VEC_LENGTH) return null;
    if (len1 < MIN_VEC_LENGTH) return d2.normalize();
    if (len2 < MIN_VEC_LENGTH) return d1.normalize();

    // Si el vértice cae dentro del segmento y hay punto de referencia (clic del usuario), elegir esa mitad
    if (referencePt && d1.dot(d2) < 0) {
      const clickVec = referencePt.subtract(vertex);
      if (clickVec.length >= MIN_VEC_LENGTH) {
        return clickVec.dot(d1) >= clickVec.dot(d2) ? d1.normalize() : d2.normalize();
      }
    }

    // Por defecto apuntar hacia el extremo más alejado del vértice
    return len1 >= len2 ? d1.normalize() : d2.normalize();
  }

  _computeAngleDetails(dir1, dir2) {
    const u1 = dir1.normalize();
    const u2 = dir2.normalize();
    const dot = Math.max(-1, Math.min(1, u1.dot(u2)));
    const angleRad = Math.acos(dot);
    const angleDeg = (angleRad * 180) / Math.PI;
    const supplementaryDeg = Math.max(0, 180 - angleDeg);

    return {
      angleDeg,
      supplementaryDeg
    };
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _getFixedScreenArcRadius() {
    const zoom = this.paper.view?.zoom || 1;
    const radiusPx = 35;
    return radiusPx / zoom;
  }

  _getMinRayWorldLength(minPx = 50) {
    const zoom = this.paper.view?.zoom || 1;
    return minPx / zoom;
  }

  _extendRayToMinPx(origin, targetPt, minPx = 50) {
    if (!origin || !targetPt) return targetPt;
    const vec = targetPt.subtract(origin);
    if (vec.length < MIN_VEC_LENGTH) return targetPt;
    const minWorldLen = this._getMinRayWorldLength(minPx);
    return vec.length >= minWorldLen
      ? targetPt
      : origin.add(vec.normalize().multiply(minWorldLen));
  }

  _syncAngleArcGuide(vertex, dir1, dir2, radius = this._getFixedScreenArcRadius()) {
    const hudLayer = this.getHudLayer();
    const style = this.resolvePreviewStyle({ valid: true });

    const u1 = dir1.normalize();
    const u2 = dir2.normalize();
    const dot = Math.max(-1, Math.min(1, u1.dot(u2)));
    const theta = Math.acos(dot);

    if (theta < 1e-4 || radius < 1e-6) {
      if (this.previewArc) this.previewArc.visible = false;
      return;
    }

    // En Paper.js (+Y hacia abajo), sentido antihorario visual = ángulo decreciente (ccwStart -> ccwEnd).
    // Elegimos cuál rayo es el inicio antihorario para cubrir el ángulo interior theta entre dir1 y dir2.
    const cross = u1.cross(u2);
    const ccwStartDir = cross <= 0 ? u1 : u2;
    const startAngleRad = Math.atan2(ccwStartDir.y, ccwStartDir.x);
    const midAngleRad = startAngleRad - theta * 0.5;
    const endAngleRad = startAngleRad - theta;

    const pStart = vertex.add(new this.paper.Point(Math.cos(startAngleRad) * radius, Math.sin(startAngleRad) * radius));
    const pMid = vertex.add(new this.paper.Point(Math.cos(midAngleRad) * radius, Math.sin(midAngleRad) * radius));
    const pEnd = vertex.add(new this.paper.Point(Math.cos(endAngleRad) * radius, Math.sin(endAngleRad) * radius));

    if (this.previewArc) {
      this.previewArc.remove();
      this.previewArc = null;
    }

    this.previewArc = new this.paper.Path.Arc({
      from: pStart,
      through: pMid,
      to: pEnd,
      guide: true,
      data: { isAuxiliary: true },
      insert: false
    });

    hudLayer.addChild(this.previewArc);
    this.previewArc.strokeColor = style.color;
    this.previewArc.strokeWidth = style.strokeWidth;
    this.previewArc.dashArray = style.dashArray;
    this.previewArc.opacity = style.opacity;
  }

  _updateAngleFeedback(anchorPt, angleDeg) {
    const pm = this.runtime.propertyManager;
    const lm = this.runtime.layerManager;
    const prevProp = pm;
    const prevLayer = lm;

    if (!this.runtime.hud.feedbackEl || !this.runtime.hud.feedbackEl.isConnected) {
      this.runtime.hud.setupFeedbackLabels();
    }

    const { primaryCss, secondaryCss } = this.runtime.hud._resolveFeedbackColors();
    const suplDeg = Math.max(0, 180 - angleDeg);

    this.runtime.hud.feedbackTextDistance.style.color = primaryCss;
    this.runtime.hud.feedbackTextDistance.textContent = `Ángulo: ${angleDeg.toFixed(1)}°`;

    this.runtime.hud.feedbackTextAngle.style.color = secondaryCss;
    this.runtime.hud.feedbackTextAngle.textContent = `Supl: ${suplDeg.toFixed(1)}°`;

    this.runtime.hud.feedbackEl.style.display = 'flex';

    const viewPx = this.paper.view.projectToView(anchorPt);
    const viewSize = this.paper.view.viewSize;
    const boxW = this.runtime.hud.feedbackEl.offsetWidth || 74;
    const boxH = this.runtime.hud.feedbackEl.offsetHeight || 28;
    const gapX = 16;

    const leftPx = viewPx.x + gapX + boxW <= viewSize.width - 10
      ? viewPx.x + gapX
      : Math.max(10, viewPx.x - gapX - boxW);
    const topPx = Math.max(8, Math.min(viewSize.height - 8 - boxH, viewPx.y - boxH / 2));

    this.runtime.hud.feedbackEl.style.transform = `translate3d(${Math.round(leftPx)}px, ${Math.round(topPx)}px, 0)`;
    void prevProp;
    void prevLayer;
  }

  _renderTwoLinesPreview(secondSegData, cursorPt) {
    if (!this.firstLineData || !secondSegData) {
      if (this.previewLine1) this.previewLine1.visible = false;
      if (this.previewLine2) this.previewLine2.visible = false;
      if (this.previewArc) this.previewArc.visible = false;
      this.runtime.hud.hideFeedbackLabels();
      return;
    }

    const vertex = this._intersectInfiniteLines(
      this.firstLineData.p1,
      this.firstLineData.p2,
      secondSegData.p1,
      secondSegData.p2
    );

    if (!vertex) {
      if (this.previewLine1) this.previewLine1.visible = false;
      if (this.previewLine2) this.previewLine2.visible = false;
      if (this.previewArc) this.previewArc.visible = false;
      this.runtime.hud.hideFeedbackLabels();
      return;
    }

    const dir1 = this._pickRayDirection(this.firstLineData, vertex, this.firstLineData.pickPoint);
    const dir2 = this._pickRayDirection(secondSegData, vertex, cursorPt);
    if (!dir1 || !dir2) return;

    const dist1 = Math.max(vertex.getDistance(this.firstLineData.p1), vertex.getDistance(this.firstLineData.p2));
    const dist2 = Math.max(vertex.getDistance(secondSegData.p1), vertex.getDistance(secondSegData.p2));
    const arcRadius = this._getFixedScreenArcRadius();
    const minRayLen = this._getMinRayWorldLength(50);

    const rayEnd1 = vertex.add(dir1.multiply(Math.max(minRayLen, dist1)));
    const rayEnd2 = vertex.add(dir2.multiply(Math.max(minRayLen, dist2)));

    this.previewLine1 = this.syncLineGuide(this.previewLine1, vertex, rayEnd1);
    this.previewLine2 = this.syncLineGuide(this.previewLine2, vertex, rayEnd2);
    this._syncAngleArcGuide(vertex, dir1, dir2, arcRadius);

    const { angleDeg } = this._computeAngleDetails(dir1, dir2);
    this._updateAngleFeedback(cursorPt || vertex, angleDeg);
  }

  _renderThreePointsPreview(cursorPt) {
    if (!this.firstRayPoint || !cursorPt) return;

    if (!this.vertexPoint) {
      this.previewLine1 = this.syncLineGuide(this.previewLine1, this.firstRayPoint, cursorPt);
      if (this.previewLine2) this.previewLine2.visible = false;
      if (this.previewArc) this.previewArc.visible = false;
      this.runtime.hud.updateFeedbackLabels(this.firstRayPoint, cursorPt);
      return;
    }

    const dir1 = this.firstRayPoint.subtract(this.vertexPoint);
    const dir2 = cursorPt.subtract(this.vertexPoint);
    if (dir1.length < MIN_VEC_LENGTH || dir2.length < MIN_VEC_LENGTH) {
      if (this.previewLine2) this.previewLine2.visible = false;
      if (this.previewArc) this.previewArc.visible = false;
      this.runtime.hud.hideFeedbackLabels();
      return;
    }

    const rayEnd1 = this._extendRayToMinPx(this.vertexPoint, this.firstRayPoint, 50);
    const rayEnd2 = this._extendRayToMinPx(this.vertexPoint, cursorPt, 50);
    this.previewLine1 = this.syncLineGuide(this.previewLine1, this.vertexPoint, rayEnd1);
    this.previewLine2 = this.syncLineGuide(this.previewLine2, this.vertexPoint, rayEnd2);

    const arcRadius = this._getFixedScreenArcRadius();
    this._syncAngleArcGuide(this.vertexPoint, dir1, dir2, arcRadius);

    const { angleDeg } = this._computeAngleDetails(dir1, dir2);
    this._updateAngleFeedback(cursorPt, angleDeg);
  }

  _emitAngleResult(dir1, dir2) {
    const logs = CAD_CATALOG.tools.measure_angle.logs;
    const { angleDeg, supplementaryDeg } = this._computeAngleDetails(dir1, dir2);

    this.logTaggedResult(logs.measured({
      angle: this._formatHighPrecision(angleDeg),
      supplementary: this._formatHighPrecision(supplementaryDeg)
    }));

    this.resetMeasurement(false);
    this.completeTool();
  }

  _selectFirstLine(segData, pickPoint) {
    this._setHoveredLine(null);
    this.firstLineData = {
      ...segData,
      pickPoint: pickPoint ? pickPoint.clone() : segData.p1.clone()
    };
    this._renderFirstSegmentHighlight(this.firstLineData);
    this._setPhase('two_lines', 'pick');
    this.logTagged(CAD_CATALOG.tools.measure_angle.logs.firstLinePicked({
      name: segData.entity?.name || 'Línea'
    }));
    this._announceStep();
    this._refreshPreviewFromMouse();
  }

  _completeWithSecondLine(segData, pickPoint) {
    const logs = CAD_CATALOG.tools.measure_angle.logs;
    if (!this.firstLineData || !segData) return;

    if (this._isSameSegment(this.firstLineData, segData)) {
      this.logTagged(logs.sameLine);
      return;
    }

    const vertex = this._intersectInfiniteLines(
      this.firstLineData.p1,
      this.firstLineData.p2,
      segData.p1,
      segData.p2
    );

    if (!vertex) {
      this.logTagged(logs.parallelLines);
      return;
    }

    const dir1 = this._pickRayDirection(this.firstLineData, vertex, this.firstLineData.pickPoint);
    const dir2 = this._pickRayDirection(segData, vertex, pickPoint);
    if (!dir1 || !dir2) {
      this.logTagged(logs.parallelLines);
      return;
    }

    this._emitAngleResult(dir1, dir2);
  }

  _advanceThreePoints(targetPt, { logInput = false } = {}) {
    const cm = this.runtime.consoleManager;
    const logs = CAD_CATALOG.tools.measure_angle.logs;

    if (!this.firstRayPoint) {
      if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));
      this.firstRayPoint = targetPt.clone();
      this._setPhase('three_points', 'draw');
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    if (!this.vertexPoint) {
      if (this.firstRayPoint.getDistance(targetPt) < 1e-9) {
        this.logTagged(logs.samePoint);
        return;
      }
      if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));
      this.vertexPoint = targetPt.clone();
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    if (this.vertexPoint.getDistance(targetPt) < 1e-9) {
      this.logTagged(logs.samePoint);
      return;
    }

    if (logInput) cm?.logStepInput?.(this.formatCoords(targetPt));

    const dir1 = this.firstRayPoint.subtract(this.vertexPoint);
    const dir2 = targetPt.subtract(this.vertexPoint);
    this._emitAngleResult(dir1, dir2);
  }

  _refreshPreviewFromMouse() {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) {
      this.clearPreviews();
      this.runtime.hud.clear();
      this.paper.view.update();
      return;
    }

    if (this.selectionHandler.isMenuOpen()) return;
    this.runtime.hud.clear();

    if (this.mode === 'initial') {
      const osnap = this.service.calculateOsnap(cursorPt);
      const hasEntityOsnap = Boolean(osnap && osnap.type && osnap.type !== 'grid');

      if (hasEntityOsnap) {
        this._setHoveredLine(null);
        this.runtime.hud.renderSnapMarker(osnap.point, osnap.type);
        this.runtime.hud.updateHUD(osnap.point);
      } else {
        this.runtime.hud.renderSnapMarker(
          osnap?.type === 'grid' ? osnap.point : null,
          osnap?.type === 'grid' ? 'grid' : null
        );
        const lineHit = this._pickLinearTargetAt(cursorPt);
        this._setHoveredLine(lineHit && !lineHit.isMultiSegment ? lineHit.entity : null);
        this.runtime.hud.updateHUD(osnap?.type === 'grid' ? osnap.point : cursorPt);
      }
      this.paper.view.update();
      return;
    }

    if (this.mode === 'two_lines') {
      const lineHit = this._pickLinearTargetAt(cursorPt);
      const isSameAsFirst = this._isSameSegment(this.firstLineData, lineHit);
      const validHover = !isSameAsFirst && lineHit && !lineHit.isMultiSegment ? lineHit.entity : null;
      this._setHoveredLine(validHover);
      this.runtime.hud.updateHUD(cursorPt);
      this._renderTwoLinesPreview(!isSameAsFirst ? lineHit : null, cursorPt);
      this.paper.view.update();
      return;
    }

    if (this.mode === 'three_points') {
      this._setHoveredLine(null);
      const origin = this.vertexPoint || this.firstRayPoint;
      const pt = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: origin,
        isShift: Boolean(this.runtime.isShiftPressed),
        selectedPointsCoords: origin ? [origin] : null
      });
      this.runtime.hud.updateHUD(pt);
      this._renderThreePointsPreview(pt);
      this.paper.view.update();
    }
  }

  _getCursorDirection() {
    const origin = this.vertexPoint || this.firstRayPoint;
    if (!origin) return null;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt) return null;

    const constrained = this.runtime.resolveConstrainedPoint(cursorPt, {
      fromPoint: origin,
      isShift: Boolean(this.runtime.isShiftPressed)
    });
    const vec = constrained.subtract(origin);
    return vec.length >= 0.001 ? vec : null;
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    const isShift = event.event ? Boolean(event.event.shiftKey) : false;

    if (this.mode === 'initial') {
      const clickPt = event.point.clone();
      const osnap = this.service.calculateOsnap(clickPt);
      const hasEntityOsnap = Boolean(osnap && osnap.type && osnap.type !== 'grid');

      if (hasEntityOsnap) {
        this.runtime.hud.renderSnapMarker(osnap.point, osnap.type);
        this._advanceThreePoints(osnap.point, { logInput: true });
        return;
      }

      const resolvedByMenu = this.selectionHandler.pickSingleEntity(event, {
        filter: (ent) => Boolean(this._extractLinearSegment(ent, clickPt)),
        onPicked: (chosenEntity) => {
          const segData = this._extractLinearSegment(chosenEntity, clickPt);
          if (segData) {
            this._selectFirstLine(segData, clickPt);
          }
        }
      });

      if (resolvedByMenu) return;

      const pt = this.runtime.resolveConstrainedPoint(clickPt, { isShift });
      this._advanceThreePoints(pt, { logInput: true });
      return;
    }

    if (this.mode === 'two_lines') {
      const clickPt = event.point.clone();
      const resolvedByMenu = this.selectionHandler.pickSingleEntity(event, {
        filter: (ent) => Boolean(this._extractLinearSegment(ent, clickPt)),
        onPicked: (chosenEntity) => {
          const segData = this._extractLinearSegment(chosenEntity, clickPt);
          if (segData) {
            this._completeWithSecondLine(segData, clickPt);
          }
        }
      });

      if (!resolvedByMenu) {
        this.logTagged(CAD_CATALOG.tools.measure_angle.logs.invalidLine);
      }
      return;
    }

    const origin = this.vertexPoint || this.firstRayPoint;
    const pt = this.runtime.resolveConstrainedPoint(event.point, {
      fromPoint: origin,
      isShift,
      selectedPointsCoords: origin ? [origin] : null
    });
    this._advanceThreePoints(pt, { logInput: true });
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse();
  }

  onUndo() {
    if (this.mode === 'two_lines') {
      this.resetMeasurement(true);
      return true;
    }
    if (this.mode === 'three_points') {
      if (this.vertexPoint) {
        this.vertexPoint = null;
        this._announceStep();
        this._refreshPreviewFromMouse();
        return true;
      }
      if (this.firstRayPoint) {
        this.resetMeasurement(true);
        return true;
      }
    }
    return false;
  }

  _finishOrCancel() {
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return;
    }
    this.resetMeasurement(false);
    this.exitToSelect();
  }

  onConfirmDefault() {
    this._finishOrCancel();
  }

  onCommandInput(rawInput) {
    const logs = CAD_CATALOG.tools.measure_angle.logs;
    if (this.mode === 'two_lines') {
      this.logTagged(logs.invalidLine);
      return true;
    }

    const refPoint = this.vertexPoint || this.firstRayPoint;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      referencePoint: refPoint,
      direction: () => this._getCursorDirection(),
      numberAsDistance: Boolean(refPoint),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'POINT') {
      this._advanceThreePoints(parsed.point);
      return true;
    }

    this.logTagged(logs.invalidCoords);
    return true;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if (key === 'Enter' || key === 'NumpadEnter') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this._finishOrCancel();
      return true;
    }
    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();
    this._finishOrCancel();
    return true;
  }

  clearPreviews() {
    if (this.previewLine1) {
      this.previewLine1.remove();
      this.previewLine1 = null;
    }
    if (this.previewLine2) {
      this.previewLine2.remove();
      this.previewLine2 = null;
    }
    if (this.previewArc) {
      this.previewArc.remove();
      this.previewArc = null;
    }
    this._setHoveredLine(null);
  }

  resetMeasurement(announce = false) {
    this.selectionHandler.reset();
    this.clearPreviews();
    this._clearFirstSegmentHighlight();
    this.firstLineData = null;
    this.vertexPoint = null;
    this.firstRayPoint = null;
    this.lastCursorPoint = null;
    this._setPhase('initial', 'pick');
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
  }

  cancel() {
    this.selectionHandler.cleanup();
    this.resetMeasurement(false);
  }
}