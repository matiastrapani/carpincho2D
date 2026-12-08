/**
 * tools/create/BisectorTool.js - Herramienta de construcción de bisectriz (2 líneas o 3 puntos)
 */

import { BaseTool } from '../BaseTool.js';
import { AddLineCommand } from '../../services/commands/cadCommands.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

const PARALLEL_EPSILON = 1e-7;
const MIN_VEC_LENGTH = 1e-6;

export class BisectorTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('line_bisector', { defaultPromptKey: 'start' });
    this.preservesSelection = false;
    this.preservesEditMode = true;
    this.cursorMode = 'pick';

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.line_bisector.displayName,
      entitiesOnly: true
    });

    this.mode = 'initial'; // 'initial' | 'two_lines' | 'three_points'
    this.step = 'start'; // 'start' | 'second_line' | 'vertex' | 'second_point' | 'extend'
    this.lastCursorPoint = null;

    this.firstLineData = null;
    this.secondLineData = null;
    this.hoveredLineEntity = null;

    this.firstRayPoint = null;
    this.vertexPoint = null;
    this.secondRayPoint = null;

    this.baseHighlight1 = null;
    this.baseHighlight2 = null;
    this.guideLine1 = null;
    this.guideLine2 = null;
    this.previewLine = null;
    this.previewArc = null;
  }

  onActivate() {
    this.resetTool(true);
  }

  _setPhase(mode, step, cursorMode) {
    this.mode = mode;
    this.step = step;
    if (cursorMode && this.cursorMode !== cursorMode) {
      this.cursorMode = cursorMode;
      this.refreshCursorMode();
    }
  }

  _getCurrentOptions() {
    if (this.step === 'start') return [];
    const optsMeta = CAD_CATALOG.tools.line_bisector.options;
    return [{ ...optsMeta.undo, active: false }];
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.line_bisector.prompts;
    const opts = this._getCurrentOptions();
    if (this.step === 'second_line') return this.setStep(prompts.secondLine, { options: opts });
    if (this.step === 'vertex') return this.setStep(prompts.vertex, { options: opts });
    if (this.step === 'second_point') return this.setStep(prompts.secondPoint, { options: opts });
    if (this.step === 'extend') return this.setStep(prompts.length, { options: opts });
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
    return { entity: domain, paperItem, curveIndex, isMultiSegment: curves.length > 1, p1, p2 };
  }

  _isSameSegment(segA, segB) {
    if (!segA || !segB || segA.paperItem !== segB.paperItem) return false;
    if (segA.curveIndex !== -1 && segB.curveIndex !== -1) return segA.curveIndex === segB.curveIndex;
    return segA.p1.getDistance(segB.p1) < 1e-6 && segA.p2.getDistance(segB.p2) < 1e-6;
  }

  _pickLinearTargetAt(point) {
    if (!point) return null;
    const zoom = this.paper.view?.zoom || 1;
    const hits = this.selectionHandler.selectionMenuHandler.getSortedHits(point, 10 / zoom);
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

  _syncSegmentHighlights() {
    this._clearSegmentHighlights();
    const lines = [this.firstLineData, this.secondLineData].filter(Boolean);
    lines.forEach((seg, idx) => {
      if (!seg.isMultiSegment && seg.entity) {
        this.service.selectEntity(seg.entity, idx > 0);
      } else if (idx === 0) {
        this.baseHighlight1 = this.syncLineGuide(this.baseHighlight1, seg.p1, seg.p2);
      } else {
        this.baseHighlight2 = this.syncLineGuide(this.baseHighlight2, seg.p1, seg.p2);
      }
    });
  }

  _clearSegmentHighlights() {
    if (this.baseHighlight1) { this.baseHighlight1.remove(); this.baseHighlight1 = null; }
    if (this.baseHighlight2) { this.baseHighlight2.remove(); this.baseHighlight2 = null; }
    if (this.firstLineData || this.secondLineData) {
      this.service.deselectAllEntities();
    }
  }

  _resolveBisectorSector(cursorPt) {
    if (!this.vertexPoint) return null;

    let u1 = null;
    let u2 = null;

    if (this.mode === 'two_lines' && this.firstLineData && this.secondLineData) {
      u1 = this.firstLineData.p2.subtract(this.firstLineData.p1).normalize();
      u2 = this.secondLineData.p2.subtract(this.secondLineData.p1).normalize();
    } else if (this.mode === 'three_points' && this.firstRayPoint && this.secondRayPoint) {
      const d1 = this.firstRayPoint.subtract(this.vertexPoint);
      const d2 = this.secondRayPoint.subtract(this.vertexPoint);
      if (d1.length < MIN_VEC_LENGTH || d2.length < MIN_VEC_LENGTH) return null;
      u1 = d1.normalize();
      u2 = d2.normalize();
    }

    if (!u1 || !u2) return null;

    const v = cursorPt ? cursorPt.subtract(this.vertexPoint) : u1.add(u2);
    const pairs = [
      [u1, u2],
      [u1, u2.negate()],
      [u1.negate(), u2],
      [u1.negate(), u2.negate()]
    ];

    let chosen = pairs[0];
    if (v.length >= MIN_VEC_LENGTH) {
      for (const [s1, s2] of pairs) {
        const cross = s1.cross(s2);
        if (Math.abs(cross) < PARALLEL_EPSILON) continue;
        const a = v.cross(s2) / cross;
        const c = s1.cross(v) / cross;
        if (a >= -1e-7 && c >= -1e-7) {
          chosen = [s1, s2];
          break;
        }
      }
    }

    const [ray1, ray2] = chosen;
    const sum = ray1.add(ray2);
    if (sum.length < MIN_VEC_LENGTH) return null;
    const bisectorDir = sum.normalize();
    const angleDeg = (Math.acos(Math.max(-1, Math.min(1, ray1.dot(ray2)))) * 180) / Math.PI;
    return { ray1, ray2, bisectorDir, angleDeg };
  }

  _syncAngleArc(vertex, ray1, ray2) {
    const hudLayer = this.getHudLayer();
    const style = this.resolvePreviewStyle({ valid: true });
    const radius = 32 / (this.paper.view?.zoom || 1);
    const dot = Math.max(-1, Math.min(1, ray1.dot(ray2)));
    const theta = Math.acos(dot);
    if (theta < 1e-4 || radius < 1e-6) {
      if (this.previewArc) this.previewArc.visible = false;
      return;
    }

    const ccwStart = ray1.cross(ray2) <= 0 ? ray1 : ray2;
    const startRad = Math.atan2(ccwStart.y, ccwStart.x);
    const pStart = vertex.add(new this.paper.Point(Math.cos(startRad) * radius, Math.sin(startRad) * radius));
    const pMid = vertex.add(new this.paper.Point(Math.cos(startRad - theta * 0.5) * radius, Math.sin(startRad - theta * 0.5) * radius));
    const pEnd = vertex.add(new this.paper.Point(Math.cos(startRad - theta) * radius, Math.sin(startRad - theta) * radius));

    if (this.previewArc) this.previewArc.remove();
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

  _buildExtendedRaySpan(vertex, rayDir, refPoints) {
    const minArcSpan = 48 / (this.paper.view?.zoom || 1);
    let backDist = 0;
    let fwdDist = minArcSpan;

    refPoints.forEach((pt) => {
      if (!pt) return;
      const proj = pt.subtract(vertex).dot(rayDir);
      if (proj < 0 && -proj > backDist) backDist = -proj;
      if (proj > 0 && proj > fwdDist) fwdDist = proj;
    });

    return {
      from: vertex.subtract(rayDir.multiply(backDist)),
      to: vertex.add(rayDir.multiply(fwdDist))
    };
  }

  _renderConstructionToVertex(secondSeg = null, sector = null) {
    if (this.mode === 'two_lines' && this.firstLineData && secondSeg) {
      const vertex = this._intersectInfiniteLines(this.firstLineData.p1, this.firstLineData.p2, secondSeg.p1, secondSeg.p2);
      if (!vertex) return null;
      const ray1 = sector?.ray1 || this.firstLineData.p2.subtract(this.firstLineData.p1).normalize();
      const ray2 = sector?.ray2 || secondSeg.p2.subtract(secondSeg.p1).normalize();
      const span1 = this._buildExtendedRaySpan(vertex, ray1, [this.firstLineData.p1, this.firstLineData.p2]);
      const span2 = this._buildExtendedRaySpan(vertex, ray2, [secondSeg.p1, secondSeg.p2]);
      this.guideLine1 = this.syncLineGuide(this.guideLine1, span1.from, span1.to);
      this.guideLine2 = this.syncLineGuide(this.guideLine2, span2.from, span2.to);
      return vertex;
    }
    if (this.mode === 'three_points' && this.firstRayPoint && this.vertexPoint) {
      const ray1 = sector?.ray1 || this.firstRayPoint.subtract(this.vertexPoint).normalize();
      const span1 = this._buildExtendedRaySpan(this.vertexPoint, ray1, [this.firstRayPoint]);
      this.guideLine1 = this.syncLineGuide(this.guideLine1, span1.from, span1.to);
      if (this.secondRayPoint) {
        const ray2 = sector?.ray2 || this.secondRayPoint.subtract(this.vertexPoint).normalize();
        const span2 = this._buildExtendedRaySpan(this.vertexPoint, ray2, [this.secondRayPoint]);
        this.guideLine2 = this.syncLineGuide(this.guideLine2, span2.from, span2.to);
      }
      return this.vertexPoint;
    }
    return null;
  }

  _consolidateBisector(endPt, angleDeg, { logInput = false } = {}) {
    const logs = CAD_CATALOG.tools.line_bisector.logs;
    if (!this.vertexPoint || !endPt || this.vertexPoint.getDistance(endPt) < 0.001) {
      this.logTagged(logs.zeroLength);
      return;
    }
    if (logInput) this.runtime.consoleManager?.logStepInput?.(this.formatCoords(endPt));

    const { length } = this.computeSegmentMetrics(this.vertexPoint, endPt);
    const lineEntity = this.service.createLineEntity(this.vertexPoint, endPt, true, 1);
    if (lineEntity) {
      this.commitNewEntity(lineEntity, 'Línea', AddLineCommand);
      this.logTagged(logs.created({
        name: lineEntity.name || 'Línea',
        vertexCoords: this.formatCoords(this.vertexPoint),
        angle: angleDeg.toFixed(1),
        length: length.toFixed(2)
      }));
    }
    this.service.suppressOsnapUntilLeave?.(endPt);
    this.resetTool(true);
  }

  _refreshPreviewFromMouse() {
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    if (!cursorPt || this.selectionHandler.isMenuOpen()) return;
    this.runtime.hud.clear();

    if (this.step === 'start') {
      const osnap = this.service.calculateOsnap(cursorPt);
      const hasEntityOsnap = Boolean(osnap && osnap.type && osnap.type !== 'grid');
      if (hasEntityOsnap) {
        this._setHoveredLine(null);
        this.runtime.hud.renderSnapMarker(osnap.point, osnap.type);
        this.runtime.hud.updateHUD(osnap.point);
      } else {
        this.runtime.hud.renderSnapMarker(osnap?.type === 'grid' ? osnap.point : null, osnap?.type === 'grid' ? 'grid' : null);
        const hit = this._pickLinearTargetAt(cursorPt);
        this._setHoveredLine(hit && !hit.isMultiSegment ? hit.entity : null);
        this.runtime.hud.updateHUD(osnap?.type === 'grid' ? osnap.point : cursorPt);
      }
      this.paper.view.update();
      return;
    }

    if (this.step === 'second_line') {
      const hit = this._pickLinearTargetAt(cursorPt);
      const validHit = hit && !this._isSameSegment(this.firstLineData, hit) ? hit : null;
      this._setHoveredLine(validHit && !validHit.isMultiSegment ? validHit.entity : null);
      this.runtime.hud.updateHUD(cursorPt);
      const vertex = this._renderConstructionToVertex(validHit);
      if (!vertex) {
        if (this.guideLine1) this.guideLine1.visible = false;
        if (this.guideLine2) this.guideLine2.visible = false;
      }
      this.paper.view.update();
      return;
    }

    if (this.step === 'vertex' || this.step === 'second_point') {
      this._setHoveredLine(null);
      const origin = this.vertexPoint || this.firstRayPoint;
      const pt = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: origin,
        isShift: Boolean(this.runtime.isShiftPressed),
        selectedPointsCoords: origin ? [origin] : null
      });
      this.runtime.hud.updateHUD(pt);
      if (this.step === 'vertex') {
        this.guideLine1 = this.syncLineGuide(this.guideLine1, this.firstRayPoint, pt);
      } else {
        this.guideLine1 = this.syncLineGuide(this.guideLine1, this.firstRayPoint, this.vertexPoint);
        this.guideLine2 = this.syncLineGuide(this.guideLine2, this.vertexPoint, pt);
      }
      this.runtime.hud.updateFeedbackLabels(origin, pt);
      this.paper.view.update();
      return;
    }

    if (this.step === 'extend' && this.vertexPoint) {
      this._setHoveredLine(null);
      const snapped = this.runtime.resolveConstrainedPoint(cursorPt, {
        fromPoint: this.vertexPoint,
        isShift: false,
        selectedPointsCoords: [this.vertexPoint]
      });
      const sector = this._resolveBisectorSector(snapped);
      this._renderConstructionToVertex(this.secondLineData, sector);
      if (sector) {
        const dist = Math.max(0, snapped.subtract(this.vertexPoint).dot(sector.bisectorDir));
        const endPt = this.vertexPoint.add(sector.bisectorDir.multiply(dist));
        this.runtime.hud.updateHUD(endPt);
        this._syncAngleArc(this.vertexPoint, sector.ray1, sector.ray2);
        if (dist >= MIN_VEC_LENGTH) {
          this.previewLine = this.syncLineGuide(this.previewLine, this.vertexPoint, endPt);
          this.runtime.hud.updateFeedbackLabels(this.vertexPoint, endPt);
        } else if (this.previewLine) {
          this.previewLine.visible = false;
        }
      }
      this.paper.view.update();
    }
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    const isShift = Boolean(event.event?.shiftKey);
    const logs = CAD_CATALOG.tools.line_bisector.logs;

    if (this.step === 'start') {
      const clickPt = event.point.clone();
      const osnap = this.service.calculateOsnap(clickPt);
      if (osnap && osnap.type && osnap.type !== 'grid') {
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(osnap.point));
        this.firstRayPoint = osnap.point.clone();
        this._setPhase('three_points', 'vertex', 'draw');
        this._announceStep();
        this._refreshPreviewFromMouse();
        return;
      }

      const picked = this.selectionHandler.pickSingleEntity(event, {
        filter: (ent) => Boolean(this._extractLinearSegment(ent, clickPt)),
        onPicked: (chosen) => {
          const seg = this._extractLinearSegment(chosen, clickPt);
          if (!seg) return;
          this.firstLineData = seg;
          this._syncSegmentHighlights();
          this._setPhase('two_lines', 'second_line', 'pick');
          this.logTagged(logs.firstLinePicked({ name: seg.entity?.name || 'Línea' }));
          this._announceStep();
          this._refreshPreviewFromMouse();
        }
      });
      if (picked) return;

      const pt = this.runtime.resolveConstrainedPoint(clickPt, { isShift });
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));
      this.firstRayPoint = pt.clone();
      this._setPhase('three_points', 'vertex', 'draw');
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    if (this.step === 'second_line') {
      const clickPt = event.point.clone();
      const picked = this.selectionHandler.pickSingleEntity(event, {
        filter: (ent) => Boolean(this._extractLinearSegment(ent, clickPt)),
        onPicked: (chosen) => {
          const seg = this._extractLinearSegment(chosen, clickPt);
          if (!seg) return;
          if (this._isSameSegment(this.firstLineData, seg)) return this.logTagged(logs.sameLine);
          const vertex = this._intersectInfiniteLines(this.firstLineData.p1, this.firstLineData.p2, seg.p1, seg.p2);
          if (!vertex) return this.logTagged(logs.parallelLines);
          this.secondLineData = seg;
          this.vertexPoint = vertex;
          this._syncSegmentHighlights();
          this._setPhase('two_lines', 'extend', 'draw');
          this._announceStep();
          this._refreshPreviewFromMouse();
        }
      });
      if (!picked) this.logTagged(logs.invalidLine);
      return;
    }

    if (this.step === 'vertex' || this.step === 'second_point') {
      const origin = this.vertexPoint || this.firstRayPoint;
      const pt = this.runtime.resolveConstrainedPoint(event.point, {
        fromPoint: origin,
        isShift,
        selectedPointsCoords: origin ? [origin] : null
      });
      if (origin.getDistance(pt) < MIN_VEC_LENGTH) return this.logTagged(logs.samePoint);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));

      if (this.step === 'vertex') {
        this.vertexPoint = pt.clone();
        this._setPhase('three_points', 'second_point', 'draw');
      } else {
        this.secondRayPoint = pt.clone();
        if (!this._resolveBisectorSector(pt)) {
          this.secondRayPoint = null;
          return this.logTagged(logs.parallelLines);
        }
        this._setPhase('three_points', 'extend', 'draw');
      }
      this._announceStep();
      this._refreshPreviewFromMouse();
      return;
    }

    if (this.step === 'extend' && this.vertexPoint) {
      const snapped = this.runtime.resolveConstrainedPoint(event.point, {
        fromPoint: this.vertexPoint,
        isShift: false,
        selectedPointsCoords: [this.vertexPoint]
      });
      const sector = this._resolveBisectorSector(snapped);
      if (!sector) return this.logTagged(logs.parallelLines);
      const dist = snapped.subtract(this.vertexPoint).dot(sector.bisectorDir);
      if (dist < MIN_VEC_LENGTH) return this.logTagged(logs.zeroLength);
      const endPt = this.vertexPoint.add(sector.bisectorDir.multiply(dist));
      this._consolidateBisector(endPt, sector.angleDeg, { logInput: true });
    }
  }

  onMouseMove(event) {
    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }
    this._refreshPreviewFromMouse();
  }

  onUndo() {
    if (this.step === 'start') return false;
    const logs = CAD_CATALOG.tools.line_bisector.logs;
    this.logTagged(logs.undoStep);

    if (this.step === 'extend' && this.mode === 'two_lines') {
      this.secondLineData = null;
      this.vertexPoint = null;
      if (this.guideLine1) { this.guideLine1.remove(); this.guideLine1 = null; }
      if (this.guideLine2) { this.guideLine2.remove(); this.guideLine2 = null; }
      if (this.previewLine) { this.previewLine.remove(); this.previewLine = null; }
      if (this.previewArc) { this.previewArc.remove(); this.previewArc = null; }
      this._syncSegmentHighlights();
      this._setPhase('two_lines', 'second_line', 'pick');
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }
    if (this.step === 'extend' && this.mode === 'three_points') {
      this.secondRayPoint = null;
      if (this.previewLine) { this.previewLine.remove(); this.previewLine = null; }
      if (this.previewArc) { this.previewArc.remove(); this.previewArc = null; }
      this._setPhase('three_points', 'second_point', 'draw');
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }
    if (this.step === 'second_point') {
      this.vertexPoint = null;
      if (this.guideLine2) { this.guideLine2.remove(); this.guideLine2 = null; }
      this._setPhase('three_points', 'vertex', 'draw');
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }

    this.resetTool(true);
    return true;
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.line_bisector.options;
    const logs = CAD_CATALOG.tools.line_bisector.logs;
    const cursorPt = this.runtime?.lastMousePoint || this.lastCursorPoint;
    const sector = this.step === 'extend' ? this._resolveBisectorSector(cursorPt) : null;
    const refPoint = this.step === 'extend' ? this.vertexPoint : (this.vertexPoint || this.firstRayPoint);

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: refPoint,
      direction: () => sector?.bisectorDir || null,
      numberAsDistance: this.step !== 'start' && this.step !== 'second_line',
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION' && this._isOption(parsed, optsMeta.undo)) {
      return this.onUndo();
    }
    if (parsed.type === 'POINT') {
      if (this.step === 'start') {
        this.firstRayPoint = parsed.point.clone();
        this._setPhase('three_points', 'vertex', 'draw');
      } else if (this.step === 'vertex') {
        this.vertexPoint = parsed.point.clone();
        this._setPhase('three_points', 'second_point', 'draw');
      } else if (this.step === 'second_point') {
        this.secondRayPoint = parsed.point.clone();
        if (!this._resolveBisectorSector(parsed.point)) {
          this.secondRayPoint = null;
          this.logTagged(logs.parallelLines);
          return true;
        }
        this._setPhase('three_points', 'extend', 'draw');
      } else if (this.step === 'extend' && sector) {
        const dist = parsed.point.subtract(this.vertexPoint).dot(sector.bisectorDir);
        if (dist < MIN_VEC_LENGTH) return this.logTagged(logs.zeroLength), true;
        const endPt = this.vertexPoint.add(sector.bisectorDir.multiply(dist));
        this._consolidateBisector(endPt, sector.angleDeg);
        return true;
      }
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }
    return false;
  }

  onConfirmDefault() {
    if (this.step === 'start') this.exitToSelect();
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if ((key === 'Enter' || key === 'NumpadEnter') && this.step === 'start') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this.exitToSelect();
      return true;
    }
    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();
    if (this.step !== 'start') {
      this.resetTool(true);
      return true;
    }
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return true;
    }
    this.cancel();
    this.exitToSelect();
    return true;
  }

  clearPreviews() {
    [this.guideLine1, this.guideLine2, this.previewLine, this.previewArc].forEach((item) => item?.remove());
    this.guideLine1 = null;
    this.guideLine2 = null;
    this.previewLine = null;
    this.previewArc = null;
    this._setHoveredLine(null);
  }

  resetTool(announce = false) {
    this.selectionHandler.reset();
    this.clearPreviews();
    this._clearSegmentHighlights();
    this.firstLineData = null;
    this.secondLineData = null;
    this.firstRayPoint = null;
    this.vertexPoint = null;
    this.secondRayPoint = null;
    this.lastCursorPoint = null;
    this._setPhase('initial', 'start', 'pick');
    this.runtime.hud.clear();
    if (announce) this._announceStep();
    this.paper.view.update();
  }

  cancel() {
    this.selectionHandler.cleanup();
    this.resetTool(false);
  }
}
