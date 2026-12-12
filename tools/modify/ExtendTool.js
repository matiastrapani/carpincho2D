/**
 * tools/modify/ExtendTool.js - Extensión paramétrica para líneas y curvas Bézier.
 * Soporta modos 'smooth' (M) y 'line' (M), entrada numérica de distancia por consola
 * con memoria de valor por defecto y registro en historial mediante ExtendCommand.
 */

import { BaseTool } from '../BaseTool.js';
import { ExtendCommand } from '../../services/commands/cadCommands.js';
import { applyPathSegmentsSnapshot } from '../../services/commands/EditCommands.js';
import { CommandSelectionHandler } from '../select/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import {
  computeExtendInfo,
  computeBezierExtensionSegment,
  resolveExtendPreviewStyle,
  computeArcExtendInfo,
  computeArcExtensionFromCursor,
  computeArcExtensionByDistance,
  applyArcExtensionGeometry,
  buildArcExtensionPreviewGeometry,
  applyPathExtensionByDistance,
  createClosedCircleFromArc,
  computeEllipticalArcExtendInfo,
  computeEllipticalArcExtensionFromCursor,
  computeEllipticalArcExtensionByDistance,
  applyEllipticalArcExtensionGeometry,
  buildEllipticalArcExtensionPreviewGeometry,
  createClosedEllipseFromArc
} from '../../services/engines/ExtendMath.js';

export class ExtendTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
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

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.extend.displayName,
      entitiesOnly: true,
      entityFilter: (ent) => this._isEntityEditable(ent)
    });
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _resolveDomainEntity(entityOrItem) {
    return BaseEntity.fromItem(entityOrItem);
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
    return resolveExtendPreviewStyle(baseStyle, entity, {
      propertyManager: this.service?.propertyManager || this.runtime?.propertyManager,
      layerManager: this.runtime.layerManager,
      defaultLayerId: DEFAULT_LAYER_ID
    });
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
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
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
    const paperItem = this._resolvePaperItem(item);
    if (!paperItem || paperItem.closed) return false;
    const inService = this.service.entities.some(
      (entry) => this._resolvePaperItem(entry) === paperItem
    );
    if (!inService) return false;
    if (paperItem.data?.isCircleEntity || paperItem.data?.isPointEntity) return false;
    if (this.runtime.layerManager?.isEntityInteractive) {
      return this.runtime.layerManager.isEntityInteractive(paperItem);
    }
    const layerId = String(paperItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    return !(layer && (layer.locked || layer.visible === false));
  }

  _activatePickedEntity(entity, pickPoint) {
    const pathItem = this._resolvePaperItem(entity);
    if (!pathItem || !pickPoint) return false;
    const extendInfo = pathItem.data?.isEllipticalArcEntity
      ? computeEllipticalArcExtendInfo(this.paper, pathItem, pickPoint)
      : pathItem.data?.isArcEntity
      ? computeArcExtendInfo(this.paper, pathItem, pickPoint)
      : computeExtendInfo(this.paper, pathItem, pickPoint);
    if (!extendInfo) return false;

    this.extendData = extendInfo;
    const domainEntity = this._resolveDomainEntity(pathItem) || entity;
    this.service.selectEntity(domainEntity, false);
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.refreshCursorMode();
    this._announceStep();
    this.paper.view.update();
    return true;
  }

  onMouseDown(event) {
    if (event?.event && event.event.button !== 0) return;

    if (event?.point) {
      if (this.extendData) {
        const targetPt = this._resolveExtendTargetPoint(event.point);
        this._previewExtendTo(targetPt);
      }
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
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
    if (this.extendData.isEllipticalArc) {
      const nextState = computeEllipticalArcExtensionByDistance(this.extendData, dist);
      this.extendData.pendingArcState = nextState;
      applyEllipticalArcExtensionGeometry(this.paper, this.extendData.path, nextState);
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      return;
    }
    if (this.extendData.isArc) {
      const nextState = computeArcExtensionByDistance(this.extendData, dist);
      this.extendData.pendingArcState = nextState;
      applyArcExtensionGeometry(this.paper, this.extendData.path, nextState);
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      return;
    }

    applyPathExtensionByDistance(this.paper, this.extendData, this.mode, dist, { exactArcLength });

    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _previewExtendTo(rawPoint) {
    if (!this.extendData || !rawPoint) return;

    if (this.extendData.isEllipticalArc) {
      const { isStart, path, startPt, endPt, initialArcState } = this.extendData;
      const nextState = computeEllipticalArcExtensionFromCursor(this.extendData, rawPoint);
      this.extendData.pendingArcState = nextState;
      applyEllipticalArcExtensionGeometry(this.paper, path, initialArcState);

      const anchorPt = isStart ? startPt : endPt;
      if (nextState.deltaDeg <= 1e-4) {
        this.pendingExtendDistance = 0;
        this.clearPreviews();
        this.runtime.hud.clear();
        this.runtime.hud.updateHUD(anchorPt);
        this.paper.view.update();
        return;
      }

      const { tipPt, segSweep, segments } = buildEllipticalArcExtensionPreviewGeometry(this.paper, this.extendData, nextState);
      const style = this._resolveEntityPreviewStyle(path);
      this._syncExtensionPreview(anchorPt, tipPt);
      this.previewLine.closed = false;
      this.previewLine.segments = segments;
      this.previewLine.strokeCap = path.strokeCap || 'butt';
      this.previewLine.strokeColor = style.color;
      this.previewLine.strokeWidth = style.strokeWidth;
      this.previewLine.dashArray = style.dashArray;
      this.previewLine.opacity = style.opacity;

      this.pendingExtendDistance = nextState.arcDeltaLength;
      this.runtime.hud.clear();
      this.runtime.hud.updateHUD(tipPt);
      this.runtime.hud.updateFeedbackLabels(anchorPt, tipPt, {
        force: true,
        primaryLabel: 'L',
        primaryValue: nextState.arcDeltaLength,
        secondaryLabel: 'Áng',
        secondaryValue: `${segSweep.toFixed(1)}°`,
        color: style.color
      });
      this.paper.view.update();
      return;
    }

    if (this.extendData.isArc) {
      const { isStart, path, startPt, endPt, initialArcState } = this.extendData;
      const nextState = computeArcExtensionFromCursor(this.extendData, rawPoint);
      this.extendData.pendingArcState = nextState;
      applyArcExtensionGeometry(this.paper, path, initialArcState);

      const anchorPt = isStart ? startPt : endPt;
      if (nextState.deltaDeg <= 1e-4) {
        this.pendingExtendDistance = 0;
        this.clearPreviews();
        this.runtime.hud.clear();
        this.runtime.hud.updateHUD(anchorPt);
        this.paper.view.update();
        return;
      }

      const { tipPt, segSweep, segments } = buildArcExtensionPreviewGeometry(this.paper, this.extendData, nextState);

      const style = this._resolveEntityPreviewStyle(path);
      this._syncExtensionPreview(anchorPt, tipPt);
      this.previewLine.closed = false;
      this.previewLine.segments = segments;
      this.previewLine.strokeCap = path.strokeCap || 'butt';
      this.previewLine.strokeColor = style.color;
      this.previewLine.strokeWidth = style.strokeWidth;
      this.previewLine.dashArray = style.dashArray;
      this.previewLine.opacity = style.opacity;

      this.pendingExtendDistance = nextState.arcDeltaLength;
      this.runtime.hud.clear();
      this.runtime.hud.updateHUD(tipPt);
      this.runtime.hud.updateFeedbackLabels(anchorPt, tipPt, {
        force: true,
        primaryLabel: 'L',
        primaryValue: nextState.arcDeltaLength,
        secondaryLabel: 'Áng',
        secondaryValue: `${segSweep.toFixed(1)}°`,
        color: style.color
      });
      this.paper.view.update();
      return;
    }

    const {
      isBezier, isSingular, isStart, path, startPt, endPt,
      tangentSpeed, initialControls
    } = this.extendData;

    applyPathSegmentsSnapshot(this.paper, path, initialControls.segmentsBackup);

    const anchorPt = isStart ? startPt : endPt;
    const dir = this._getActiveDirection();
    if (!dir) return;

    const mouseVec = rawPoint.subtract(anchorPt);
    const projDist = Math.max(0, mouseVec.dot(dir));

    if (projDist <= 1e-6) {
      this.pendingExtendDistance = 0;
      this.clearPreviews();
      this.runtime.hud.clear();
      this.runtime.hud.updateHUD(anchorPt);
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

    this.runtime.hud.clear();
    this.runtime.hud.updateHUD(tipPt);
    this.runtime.hud.updateFeedbackLabels(anchorPt, tipPt, {
      force: true,
      primaryLabel: 'L',
      primaryValue: previewLength,
      color: previewColor
    });
    this.paper.view.update();
  }

  _resolveExtendTargetPoint(rawPoint) {
    if (!rawPoint) return null;
    if (!this.extendData || typeof this.runtime?.resolveConstrainedPoint !== 'function') {
      return rawPoint.clone();
    }
    const { isStart, path, startPt, endPt } = this.extendData;
    const anchorPt = isStart ? endPt : startPt;
    const selfPt = isStart ? startPt : endPt;
    return this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: anchorPt,
      disableOrtho: true,
      ignoreContext: {
        ignorePath: path,
        ignorePoint: selfPt
      }
    });
  }

  onMouseMove(event) {
    if (!event?.point) return;
    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();

    if (!this.extendData) {
      if (this.selectionHandler.isMenuOpen()) return;
      this.runtime.hud.clear();
      this.runtime.hud.updateHUD(event.point);
      const zoom = this.paper?.view?.zoom || 1;
      this.selectionHandler.selectionMenuHandler.handleHover(event.point, zoom);
      return;
    }

    const targetPt = this._resolveExtendTargetPoint(event.point);
    this._previewExtendTo(targetPt);
  }

  _applyDefaultOrConfirm() {
    if (!this.extendData) return;

    if (!(this.pendingExtendDistance > 1e-6) && this.lastExtendDistance > 0) {
      this.runtime.consoleManager?.logStepInput?.(this._formatDefaultDistance());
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

  confirm() {
    if (!this.extendData) return;

    if (this.extendData.isEllipticalArc) {
      const { path, initialArcState, pendingArcState } = this.extendData;
      if (!pendingArcState || pendingArcState.deltaDeg <= 1e-4) {
        this.cancel();
        this._announceStep();
        return;
      }

      applyEllipticalArcExtensionGeometry(this.paper, path, initialArcState);
      const targetDomain = this._resolveDomainEntity(path) || path;

      if (pendingArcState.closesToEllipse) {
        const ellipseDomain = createClosedEllipseFromArc(this.paper, path, initialArcState, {
          layerManager: this.runtime.layerManager,
          generateNextEntityName: (base) => this.runtime.generateNextEntityName(base)
        });

        const extendCmd = new ExtendCommand(this.service, targetDomain, null, null, {
          mode: 'ellipticalArcToEllipse',
          ellipseEntity: ellipseDomain
        });
        this.service.executeCommand(extendCmd);
      } else {
        const extendCmd = new ExtendCommand(this.service, targetDomain, null, null, {
          mode: 'ellipticalArc',
          initialArcState,
          finalArcState: {
            center: pendingArcState.center,
            radiusX: pendingArcState.radiusX,
            radiusY: pendingArcState.radiusY,
            rotationAngle: pendingArcState.rotationAngle,
            startAngle: pendingArcState.startAngle,
            endAngle: pendingArcState.endAngle,
            anticlockwise: pendingArcState.anticlockwise
          }
        });
        this.service.executeCommand(extendCmd);
      }

      this.extensionCount += 1;
      this.redoCount = 0;
      this.clearPreviews();
      this.extendData = null;
      this.pendingExtendDistance = null;
      this.lastCursorPoint = null;
      this.service.deselectAllEntities();
      this.runtime.hud.clear();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper.view.update();
      this.refreshUndoRedoUI();
      this.refreshCursorMode();
      this.logTagged(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'Arco de elipse' }));
      this._announceStep();
      return;
    }

    if (this.extendData.isArc) {
      const { path, initialArcState, pendingArcState } = this.extendData;
      if (!pendingArcState || pendingArcState.deltaDeg <= 1e-4) {
        this.cancel();
        this._announceStep();
        return;
      }

      applyArcExtensionGeometry(this.paper, path, initialArcState);
      const targetDomain = this._resolveDomainEntity(path) || path;

      if (pendingArcState.closesToCircle) {
        const circleDomain = createClosedCircleFromArc(this.paper, path, initialArcState, {
          layerManager: this.runtime.layerManager,
          generateNextEntityName: (base) => this.runtime.generateNextEntityName(base)
        });

        const extendCmd = new ExtendCommand(this.service, targetDomain, null, null, {
          mode: 'arcToCircle',
          circleEntity: circleDomain
        });
        this.service.executeCommand(extendCmd);
      } else {
        const extendCmd = new ExtendCommand(this.service, targetDomain, null, null, {
          mode: 'arc',
          initialArcState,
          finalArcState: {
            center: pendingArcState.center,
            radius: pendingArcState.radius,
            startAngle: pendingArcState.startAngle,
            endAngle: pendingArcState.endAngle,
            anticlockwise: pendingArcState.anticlockwise
          }
        });
        this.service.executeCommand(extendCmd);
      }

      this.extensionCount += 1;
      this.redoCount = 0;
      this.clearPreviews();
      this.extendData = null;
      this.pendingExtendDistance = null;
      this.lastCursorPoint = null;
      this.service.deselectAllEntities();
      this.runtime.hud.clear();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper.view.update();
      this.refreshUndoRedoUI();
      this.refreshCursorMode();
      this.logTagged(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'Arco' }));
      this._announceStep();
      return;
    }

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

    const targetDomain = this._resolveDomainEntity(path) || path;
    const extendCmd = new ExtendCommand(this.service, targetDomain, initialControls.segmentsBackup, finalSegments);
    this.service.executeCommand(extendCmd);
    this.extensionCount += 1;
    this.redoCount = 0;

    this.clearPreviews();
    this.extendData = null;
    this.pendingExtendDistance = null;
    this.lastCursorPoint = null;
    this.service.deselectAllEntities();
    this.runtime.hud.clear();
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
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
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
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
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.logTagged(CAD_CATALOG.tools.extend.logs.redone);
    this.refreshUndoRedoUI();
    this._announceStep();
    return true;
  }

  onBeforeDocumentMutation(affectedEntities = []) {
    if (!this.extendData) return;
    const activePath = this._resolvePaperItem(this.extendData.path);
    const affectsTarget = !affectedEntities.length ||
      affectedEntities.some((ent) => this._resolvePaperItem(ent) === activePath);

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

    if (this.extendData.isEllipticalArc) {
      applyEllipticalArcExtensionGeometry(this.paper, path, this.extendData.initialArcState);
    } else if (this.extendData.isArc) {
      applyArcExtensionGeometry(this.paper, path, this.extendData.initialArcState);
    } else {
      applyPathSegmentsSnapshot(this.paper, path, initialControls.segmentsBackup);
    }
    this.extendData = null;
    this.lastCursorPoint = null;
    this.service.deselectAllEntities();
    this.runtime.hud.clear();
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.refreshCursorMode();
  }

  cleanup() {
    this.selectionHandler.cleanup();
    this.cancel();
    super.cleanup();
  }
}