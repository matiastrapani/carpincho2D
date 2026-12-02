/**
 * tools/ExtendTool.js - Extensión paramétrica para líneas y curvas Bézier.
 * Soporta modos 'smooth' (M) y 'line' (M), entrada numérica de distancia por consola
 * con memoria de valor por defecto y registro en historial mediante ExtendCommand.
 */

import { BaseTool } from './BaseTool.js';
import { ExtendCommand } from '../services/commands/cadCommands.js';
import { applyPathSegmentsSnapshot } from '../services/commands/EditCommands.js';
import { CommandSelectionHandler } from './select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../config/cadConstants.js';
import { BaseEntity } from '../entities/BaseEntity.js';
import {
  extrapolateCubicBezier,
  solveBezierFactorForArcLength,
  computeExtendInfo,
  computeBezierExtensionSegment
} from '../services/engines/ExtendMath.js';

export class ExtendTool extends BaseTool {
  constructor(cadService, cadUtils) {
    super(cadService, cadUtils);
    this.initFromCatalog('extend', { defaultPromptKey: 'pick' });
    this.extendData = null;
    this.previewLine = null;
    this.pendingExtendDistance = null;
    this.lastCursorPoint = null;
    this.lastExtendDistance = null;
    this.extensionCount = 0;
    this.redoCount = 0;
    this.mode = 'smooth';
    this.cursorMode = 'pick';

    this.selectionHandler = new CommandSelectionHandler(cadService, cadUtils, {
      commandLabel: CAD_CATALOG.tools.extend.displayName,
      entitiesOnly: true,
      entityFilter: (ent) => this._isEntityEditable(ent)
    });
  }

  getCursorMode() {
    return this.extendData ? 'draw' : 'pick';
  }

  onActivate() {
    this.selectionHandler.reset();
    this.clearPreviews();
    this.extendData = null;
    this.pendingExtendDistance = null;
    this.lastCursorPoint = null;
    this.extensionCount = 0;
    this.redoCount = 0;
    this.refreshCursorMode();
    this._announceStep();
  }

  clearPreviews() {
    if (this.previewLine) {
      this.previewLine.remove();
      this.previewLine = null;
    }
  }

  _resolveEntityPreviewStyle(entity) {
    const baseStyle = this.resolvePreviewStyle();
    if (!entity) return baseStyle;

    const propertyManager = this.service?.propertyManager || this.utils?.propertyManager;
    if (propertyManager) {
      return {
        ...baseStyle,
        color: propertyManager.getResolvedColor(entity),
        opacity: propertyManager.getResolvedOpacity(entity)
      };
    }

    const layerId = String(entity.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.utils.layerManager?.layers?.get(layerId);

    const isColorByLayer = entity.data?.colorByLayer !== false;
    const color = isColorByLayer
      ? (layer?.color || baseStyle.color)
      : (entity.data?.origStrokeColor || baseStyle.color);

    const isOpacityByLayer = entity.data?.opacityByLayer !== false;
    const opacity = isOpacityByLayer
      ? (layer?.opacity !== undefined ? layer.opacity : baseStyle.opacity)
      : (entity.data?.origOpacity !== undefined ? Number(entity.data.origOpacity) : baseStyle.opacity);

    return {
      ...baseStyle,
      color,
      opacity
    };
  }

  _syncExtensionPreview(anchorPt, tipPt, bezierSeg = null) {
    const hudLayer = this.getHudLayer();
    const style = this._resolveEntityPreviewStyle(this.extendData?.path);
    const p = this.paper;

    if (!this.previewLine) {
      this.previewLine = new p.Path({
        segments: [
          new p.Segment(anchorPt.clone()),
          new p.Segment(tipPt.clone())
        ],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }

    if (this.previewLine.parent !== hudLayer) {
      hudLayer.addChild(this.previewLine);
    }

    const seg0 = this.previewLine.segments[0];
    const seg1 = this.previewLine.segments[1];

    if (bezierSeg) {
      seg0.point.set(bezierSeg.startPt.x, bezierSeg.startPt.y);
      seg0.handleIn.set(0, 0);
      seg0.handleOut.set(bezierSeg.handleOut.x, bezierSeg.handleOut.y);

      seg1.point.set(bezierSeg.endPt.x, bezierSeg.endPt.y);
      seg1.handleIn.set(bezierSeg.handleIn.x, bezierSeg.handleIn.y);
      seg1.handleOut.set(0, 0);
    } else {
      seg0.point.set(anchorPt.x, anchorPt.y);
      seg0.handleIn.set(0, 0);
      seg0.handleOut.set(0, 0);

      seg1.point.set(tipPt.x, tipPt.y);
      seg1.handleIn.set(0, 0);
      seg1.handleOut.set(0, 0);
    }

    this.previewLine.visible = true;
    this.previewLine.strokeColor = style.color;
    this.previewLine.strokeWidth = style.strokeWidth;
    this.previewLine.dashArray = style.dashArray;
    this.previewLine.opacity = style.opacity;

    return {
      length: this.previewLine.length || anchorPt.getDistance(tipPt),
      color: style.color
    };
  }

  _finishTool() {
    if (this.extensionCount > 0) {
      this.completeTool();
      return;
    }
    if (this.utils.consoleManager) {
      this.utils.consoleManager.handleCancel();
      return;
    }
    this.exitToSelect();
  }

  _formatDefaultDistance() {
    if (!(this.lastExtendDistance > 0)) return null;
    return String(Number(this.lastExtendDistance.toFixed(4)));
  }

  _getCurrentOptions() {
    const { modeSmooth, modeLine, undo, redo } = CAD_CATALOG.tools.extend.options;
    const modeOpt = this.mode === 'smooth' ? modeSmooth : modeLine;
    const options = [{ ...modeOpt, active: true }];

    if (this.extensionCount > 0) {
      options.push({ ...undo, active: false });
    }
    if (!this.extendData && this.redoCount > 0) {
      options.push({ ...redo, active: false });
    }
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.extend.prompts;
    const basePrompt = this.extendData ? prompts.extend : prompts.pick;
    const stepOpts = { options: this._getCurrentOptions() };
    if (this.extendData) {
      stepOpts.defaultValue = this._formatDefaultDistance();
    }
    this.setStep(basePrompt, stepOpts);
  }

  toggleMode() {
    this.setMode(this.mode === 'smooth' ? 'line' : 'smooth');
  }

  setMode(newMode) {
    if (newMode !== 'smooth' && newMode !== 'line') return;
    if (this.mode === newMode) return;
    this.mode = newMode;
    const modeLabel = this.mode === 'smooth' ? 'Suave' : 'Lineal';
    this.logTagged(CAD_CATALOG.tools.extend.logs.modeChanged({ modeLabel }));
    this._announceStep();

    if (this.extendData && this.lastCursorPoint) {
      this._previewExtendTo(this.lastCursorPoint);
    }
  }

  _isEntityEditable(item) {
    const paperItem = BaseEntity.unwrap(item);
    if (!paperItem || paperItem.closed) return false;
    const inService = this.service.entities.some(
      (entry) => BaseEntity.unwrap(entry) === paperItem
    );
    if (!inService) return false;
    if (paperItem.data?.isCircleEntity || paperItem.data?.isPointEntity) return false;
    if (this.utils.layerManager?.isEntityInteractive) {
      return this.utils.layerManager.isEntityInteractive(paperItem);
    }
    const layerId = String(paperItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.utils.layerManager?.layers?.get(layerId);
    return !(layer && (layer.locked || layer.visible === false));
  }

  _activatePickedEntity(entity, pickPoint) {
    const pathItem = BaseEntity.unwrap(entity);
    if (!pathItem || !pickPoint) return false;
    const extendInfo = computeExtendInfo(this.paper, pathItem, pickPoint);
    if (!extendInfo) return false;

    this.extendData = extendInfo;
    const domainEntity = BaseEntity.from(pathItem) || entity;
    this.service.selectEntity(domainEntity, false);
    this.utils.selectionRenderEngine?.updateEntitiesStroke?.();
    this.refreshCursorMode();
    this._announceStep();
    this.paper.view.update();
    return true;
  }

  onMouseDown(event) {
    if (event?.event && event.event.button !== 0) return;

    if (event?.point) {
      this.lastCursorPoint = event.point.clone();
      this.utils.lastMousePoint = event.point.clone();
    }

    if (this.extendData) {
      this._applyDefaultOrConfirm();
      return;
    }

    const clickPt = event.point.clone();
    this.selectionHandler.pickSingleEntity(event, {
      onPicked: (chosenEntity) => {
        this._activatePickedEntity(chosenEntity, clickPt);
      }
    });
  }

  _getActiveDirection() {
    if (!this.extendData) return null;
    const { isBezier, isSingular, straightDir, tangentVector, dirVector } = this.extendData;
    if (!isBezier) return dirVector;
    if (this.mode === 'line' || isSingular) {
      return isSingular ? straightDir : tangentVector;
    }
    return tangentVector;
  }

  _applyExtensionDistance(projDist, { exactArcLength = false } = {}) {
    if (!this.extendData) return;
    const dist = Math.max(0, projDist);
    const {
      isBezier, isSingular, isStart, path, startPt, endPt,
      straightDir, tangentVector, dirVector, tangentSpeed, initialControls
    } = this.extendData;

    this.restorePathToBackup(path, initialControls.segmentsBackup);

    if (dist <= 1e-6) {
      this.utils.selectionRenderEngine?.renderBezierHandles?.();
      this.utils.selectionRenderEngine?.updateEntitiesStroke?.();
      return;
    }

    if (!isBezier) {
      if (isStart) {
        path.firstSegment.point = startPt.add(dirVector.multiply(dist));
      } else {
        path.lastSegment.point = endPt.add(dirVector.multiply(dist));
      }
    } else if (this.mode === 'line' || isSingular) {
      const vectorToUse = isSingular ? straightDir : tangentVector;
      const newPt = (isStart ? startPt : endPt).add(vectorToUse.multiply(dist));

      if (isStart) {
        path.firstSegment.handleIn = new this.paper.Point(0, 0);
        path.insertSegment(0, new this.paper.Segment(newPt));
      } else {
        path.lastSegment.handleOut = new this.paper.Point(0, 0);
        path.addSegment(new this.paper.Segment(newPt));
      }
    } else {
      const k = exactArcLength
        ? solveBezierFactorForArcLength(this.paper, initialControls, isStart, dist)
        : 1 + (dist / (tangentSpeed || 1));
      this.applyBezierExtension(path, isStart, k, initialControls);
    }

    this.utils.selectionRenderEngine?.renderBezierHandles?.();
    this.utils.selectionRenderEngine?.updateEntitiesStroke?.();
  }

  _previewExtendTo(rawPoint) {
    if (!this.extendData || !rawPoint) return;

    const {
      isBezier, isSingular, isStart, path, startPt, endPt,
      tangentSpeed, initialControls
    } = this.extendData;

    this.restorePathToBackup(path, initialControls.segmentsBackup);

    const anchorPt = isStart ? startPt : endPt;
    const dir = this._getActiveDirection();
    if (!dir) return;

    const mouseVec = rawPoint.subtract(anchorPt);
    const projDist = Math.max(0, mouseVec.dot(dir));

    if (projDist <= 1e-6) {
      this.pendingExtendDistance = 0;
      this.clearPreviews();
      this.utils.hud.clear();
      this.utils.hud.updateHUD(anchorPt);
      this.paper.view.update();
      return;
    }

    let tipPt = anchorPt.add(dir.multiply(projDist));
    let bezierSeg = null;

    if (isBezier && this.mode === 'smooth' && !isSingular) {
      const k = 1 + (projDist / (tangentSpeed || 1));
      bezierSeg = computeBezierExtensionSegment(initialControls, isStart, k);
      tipPt = new this.paper.Point(bezierSeg.endPt.x, bezierSeg.endPt.y);
    }

    const { length: previewLength, color: previewColor } = this._syncExtensionPreview(anchorPt, tipPt, bezierSeg);
    this.pendingExtendDistance = previewLength;

    this.utils.hud.clear();
    this.utils.hud.updateHUD(tipPt);
    this.utils.hud.updateFeedbackLabels(anchorPt, tipPt, {
      force: true,
      primaryLabel: 'L',
      primaryValue: previewLength,
      color: previewColor
    });
    this.paper.view.update();
  }

  onMouseMove(event) {
    if (!event?.point) return;
    this.lastCursorPoint = event.point.clone();
    this.utils.lastMousePoint = event.point.clone();

    if (!this.extendData) {
      if (this.selectionHandler.isMenuOpen()) return;
      this.utils.hud.clear();
      this.utils.hud.updateHUD(event.point);
      const zoom = this.paper?.view?.zoom || 1;
      this.selectionHandler.selectionMenuHandler.handleHover(event.point, zoom);
      return;
    }

    this._previewExtendTo(event.point);
  }

  _applyDefaultOrConfirm() {
    if (!this.extendData) return;

    if (!(this.pendingExtendDistance > 1e-6) && this.lastExtendDistance > 0) {
      this.utils.consoleManager?.logStepInput?.(this._formatDefaultDistance());
      this._applyExtensionDistance(this.lastExtendDistance, { exactArcLength: true });
      this.confirm();
      return;
    }

    if (this.pendingExtendDistance > 1e-6) {
      this._applyExtensionDistance(this.pendingExtendDistance, { exactArcLength: true });
    }
    this.confirm();
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.extend;
    const anchorPt = this.extendData
      ? (this.extendData.isStart ? this.extendData.startPt : this.extendData.endPt)
      : null;

    if (this.extendData && !String(rawInput ?? '').trim()) {
      this._applyDefaultOrConfirm();
      return true;
    }

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: anchorPt,
      numberAsDistance: false,
      acceptDefault: Boolean(this.extendData),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.modeSmooth) || this._isOption(parsed, options.modeLine)) {
        this.toggleMode();
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      } else if (this._isOption(parsed, options.redo)) {
        this.onRedo();
      }
      return true;
    }

    if (parsed.type === 'POINT') {
      if (!this.extendData) {
        this.logTagged(logs.needTarget);
        return true;
      }
      this._previewExtendTo(parsed.point);
      this._applyDefaultOrConfirm();
      return true;
    }

    if (parsed.type === 'NUMBER') {
      if (!this.extendData) {
        this.logTagged(logs.needTarget);
        return true;
      }
      if (Number.isNaN(parsed.value) || parsed.value <= 0.001) {
        this.logTagged(logs.invalidDistance);
        return true;
      }
      this.lastExtendDistance = parsed.value;
      this._applyExtensionDistance(parsed.value, { exactArcLength: true });
      this.confirm();
      return true;
    }

    return false;
  }

  onConfirmDefault() {
    if (this.extendData) {
      this._applyDefaultOrConfirm();
      return;
    }
    this._finishTool();
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if (key === 'Enter' || key === 'NumpadEnter') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (this.extendData) {
        this._applyDefaultOrConfirm();
      } else {
        this._finishTool();
      }
      return true;
    }
    if (key === 'Escape') {
      if (this.extendData) {
        this.cancel();
        this.logTagged(CAD_CATALOG.tools.extend.logs.cancelled);
        this._announceStep();
      } else {
        this._finishTool();
      }
      return true;
    }
    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();

    if (this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }

    if (this.extendData) {
      this._applyDefaultOrConfirm();
      return true;
    }

    this._finishTool();
    return true;
  }

  restorePathToBackup(path, backup) {
    applyPathSegmentsSnapshot(this.paper, path, backup);
  }

  applyBezierExtension(path, isStart, k, controls) {
    const p = this.paper;
    const totalSegs = path.segments.length;

    if (!isStart) {
      const res = extrapolateCubicBezier(
        controls.P0, controls.P1, controls.P2, controls.P3, k
      );

      const segFixed = path.segments[totalSegs - 2];
      const segMoving = path.segments[totalSegs - 1];

      segFixed.point = new p.Point(res.p0.x, res.p0.y);
      segFixed.handleOut = new p.Point(res.p1.x - res.p0.x, res.p1.y - res.p0.y);

      segMoving.point = new p.Point(res.p3.x, res.p3.y);
      segMoving.handleIn = new p.Point(res.p2.x - res.p3.x, res.p2.y - res.p3.y);
    } else {
      const res = extrapolateCubicBezier(
        controls.P3, controls.P2, controls.P1, controls.P0, k
      );

      const segFixed = path.segments[1];
      const segMoving = path.segments[0];

      segFixed.point = new p.Point(res.p0.x, res.p0.y);
      segFixed.handleIn = new p.Point(res.p1.x - res.p0.x, res.p1.y - res.p0.y);

      segMoving.point = new p.Point(res.p3.x, res.p3.y);
      segMoving.handleOut = new p.Point(res.p2.x - res.p3.x, res.p2.y - res.p3.y);
    }
  }

  confirm() {
    if (!this.extendData) return;

    const { path, isStart, startPt, endPt, initialControls } = this.extendData;
    const anchorBefore = isStart ? startPt : endPt;
    const anchorAfter = isStart ? path.firstSegment.point : path.lastSegment.point;

    if (anchorBefore.getDistance(anchorAfter) <= 1e-6) {
      this.cancel();
      this._announceStep();
      return;
    }

    const finalSegments = path.segments.map((s) => ({
      point: s.point.clone(),
      handleIn: s.handleIn.clone(),
      handleOut: s.handleOut.clone()
    }));

    const targetDomain = BaseEntity.from(path) || path;
    const extendCmd = new ExtendCommand(this.service, targetDomain, initialControls.segmentsBackup, finalSegments);
    this.service.executeCommand(extendCmd);
    this.extensionCount += 1;
    this.redoCount = 0;

    this.clearPreviews();
    this.extendData = null;
    this.pendingExtendDistance = null;
    this.lastCursorPoint = null;
    this.service.deselectAllEntities();
    this.utils.hud.clear();
    this.utils.selectionRenderEngine?.renderBezierHandles?.();
    this.utils.selectionRenderEngine?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.refreshUndoRedoUI();
    this.refreshCursorMode();

    this.logTagged(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'Entidad' }));
    this._announceStep();
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.extend;
    if (this.extendData) {
      this.cancel();
      this.logTagged(logs.cancelled);
      this._announceStep();
      return true;
    }
    if (this.extensionCount <= 0) return false;
    if (!this.service.undo({ silentLog: true })) return false;

    this.extensionCount = Math.max(0, this.extensionCount - 1);
    this.redoCount += 1;
    this.utils.selectionRenderEngine?.renderBezierHandles?.();
    this.utils.selectionRenderEngine?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.logTagged(logs.undone);
    this.refreshUndoRedoUI();
    this._announceStep();
    return true;
  }

  onRedo() {
    if (this.extendData || this.redoCount <= 0) {
      this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
      return true;
    }
    if (!this.service.redo({ silentLog: true })) return false;

    this.redoCount = Math.max(0, this.redoCount - 1);
    this.extensionCount += 1;
    this.utils.selectionRenderEngine?.renderBezierHandles?.();
    this.utils.selectionRenderEngine?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.logTagged(CAD_CATALOG.tools.extend.logs.redone);
    this.refreshUndoRedoUI();
    this._announceStep();
    return true;
  }

  onBeforeDocumentMutation(affectedEntities = []) {
    if (!this.extendData) return;
    const activePath = BaseEntity.unwrap(this.extendData.path);
    const affectsTarget = !affectedEntities.length ||
      affectedEntities.some((ent) => BaseEntity.unwrap(ent) === activePath);

    if (affectsTarget) {
      this.cancel();
      this.logTagged(CAD_CATALOG.tools.extend.logs.cancelled);
      this._announceStep();
    }
  }

  cancel() {
    this.selectionHandler.reset();
    this.clearPreviews();
    this.pendingExtendDistance = null;
    if (!this.extendData) return;
    const { path, initialControls } = this.extendData;

    this.restorePathToBackup(path, initialControls.segmentsBackup);
    this.extendData = null;
    this.lastCursorPoint = null;
    this.service.deselectAllEntities();
    this.utils.hud.clear();
    this.utils.selectionRenderEngine?.renderBezierHandles?.();
    this.utils.selectionRenderEngine?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.refreshCursorMode();
  }

  cleanup() {
    this.selectionHandler.cleanup();
    this.cancel();
    super.cleanup();
  }
}