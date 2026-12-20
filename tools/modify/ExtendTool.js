/**
 * tools/modify/ExtendTool.js - Extensión paramétrica para líneas y curvas Bézier.
 * Soporta modos 'smooth' (M) y 'line' (M), entrada numérica de distancia por consola
 * con memoria de valor por defecto y registro en historial mediante ExtendCommand.
 */

import { BaseTool } from '../BaseTool.js';
import { ExtendCommand } from '../../services/commands/cadCommands.js';
import { applyPathSegmentsSnapshot } from '../../services/commands/EditCommands.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { ExtendPreviewController } from './helpers/ExtendPreviewController.js';
import { ExtendBoundarySnapResolver } from './helpers/ExtendBoundarySnapResolver.js';
import {
  computeExtendInfo,
  computeBezierExtensionSegment,
  computeArcExtendInfo,
  computeArcExtensionFromCursor,
  computeArcExtensionByDistance,
  applyArcExtensionGeometry,
  applyPathExtensionByDistance,
  createClosedCircleFromArc,
  computeEllipticalArcExtendInfo,
  computeEllipticalArcExtensionFromCursor,
  computeEllipticalArcExtensionByDistance,
  applyEllipticalArcExtensionGeometry,
  createClosedEllipseFromArc,
  applyBezierExtension
} from '../../services/engines/modify/ExtendMath.js';
import {
  computeBSplineExtendInfo,
  computeBSplineExtensionState,
  applyBSplineExtensionState
} from '../../services/engines/modify/ExtendBSplineMath.js';

export class ExtendTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('extend', { defaultPromptKey: 'pick' });
    this.extendData = null;
    this.pendingExtendDistance = null;
    this.lastCursorPoint = null;
    this.lastExtendDistance = null;
    this.extensionCount = 0;
    this.redoCount = 0;
    this.mode = 'smooth';
    this.cursorMode = 'pick';
    this.allowsGroupedEntities = false;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.extend.displayName,
      entitiesOnly: true,
      allowGrouped: false,
      entityFilter: (ent) => this._isEntityEditable(ent)
    });
    this.previewController = new ExtendPreviewController(this);
    this.boundarySnapResolver = new ExtendBoundarySnapResolver(cadService, cadRuntime, this.selectionHandler);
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
    this.boundarySnapResolver.reset();
    this.refreshCursorMode();
    this._announceStep();
  }

  clearPreviews() {
    this.previewController?.clear();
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

    let extendInfo = null;
    if (pathItem.data?.isPolyCurve && !pathItem.closed && Array.isArray(pathItem.data.subCurves) && pathItem.data.subCurves.length > 0) {
      const nearestLoc = pathItem.getNearestLocation(pickPoint);
      const isStart = (nearestLoc && pathItem.length > 0)
        ? nearestLoc.offset < (pathItem.length * 0.5)
        : pathItem.firstSegment.point.getDistance(pickPoint) < pathItem.lastSegment.point.getDistance(pickPoint);
      const subIdx = isStart ? 0 : (pathItem.data.subCurves.length - 1);
      const sub = pathItem.data.subCurves[subIdx];

      if (sub?.domainType === 'arc' && sub.params?.center && Number.isFinite(sub.params?.radius)) {
        const center = new this.paper.Point(sub.params.center.x, sub.params.center.y);
        const radius = sub.params.radius;
        const startAngle = sub.params.startAngle ?? 0;
        const endAngle = sub.params.endAngle ?? 90;
        const anticlockwise = Boolean(sub.params.anticlockwise);

        const startPt = ArcEntity._pointOnCircle(center, radius, startAngle, this.paper.Point);
        const endPt = ArcEntity._pointOnCircle(center, radius, endAngle, this.paper.Point);
        const cloneMeta = (arr) => arr.map((s) => ({
          ...s,
          params: s?.params
            ? {
                ...s.params,
                ...(s.params.center ? { center: { x: s.params.center.x, y: s.params.center.y } } : {})
              }
            : {}
        }));

        extendInfo = {
          path: pathItem,
          isArc: true,
          isPolyCurveArc: true,
          polySubIndex: subIdx,
          isStart,
          startPt,
          endPt,
          initialArcState: {
            center: center.clone(),
            radius,
            startAngle,
            endAngle,
            anticlockwise
          },
          initialSegmentsBackup: pathItem.segments.map((s) => ({
            point: s.point.clone(),
            handleIn: s.handleIn.clone(),
            handleOut: s.handleOut.clone()
          })),
          initialSubCurvesBackup: cloneMeta(pathItem.data.subCurves)
        };
      }
    }

    if (!extendInfo) {
      extendInfo = pathItem.data?.isEllipticalArcEntity
      ? computeEllipticalArcExtendInfo(this.paper, pathItem, pickPoint)
      : pathItem.data?.isArcEntity
      ? computeArcExtendInfo(this.paper, pathItem, pickPoint)
      : pathItem.data?.isBSpline
      ? computeBSplineExtendInfo(this.paper, pathItem, pickPoint)
      : computeExtendInfo(this.paper, pathItem, pickPoint);
    }
    if (!extendInfo) return false;

    this.extendData = extendInfo;
    this.boundarySnapResolver.reset();
    const domainEntity = this._resolveDomainEntity(pathItem) || entity;
    this.service.selectEntity(domainEntity, false);
    this.runtime.hud.clear();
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
        this._previewExtendTo(event.point.clone(), { preserveTabCycle: true });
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

  _getActiveDirection(info = this.extendData) {
    if (!info) return null;
    const { isBezier, isSingular, straightDir, tangentVector, dirVector } = info;
    if (!isBezier) return dirVector;
    if (this.mode === 'line' || isSingular) {
      return isSingular ? straightDir : tangentVector;
    }
    return tangentVector;
  }

  _applyPolyCurveArcState(extendInfo, nextState) {
    const { path, polySubIndex, isStart, initialSegmentsBackup, initialSubCurvesBackup } = extendInfo;
    const sub = initialSubCurvesBackup[polySubIndex];
    if (!sub || !nextState) return;

    const rebuiltArc = ArcEntity.create(
      nextState.center,
      nextState.radius,
      nextState.startAngle,
      nextState.endAngle,
      { paper: this.paper, anticlockwise: nextState.anticlockwise }
    );
    const newArcSegs = rebuiltArc?.paperItem?.segments
      ? rebuiltArc.paperItem.segments.map((s) => ({
          point: s.point.clone(),
          handleIn: s.handleIn ? s.handleIn.clone() : new this.paper.Point(0, 0),
          handleOut: s.handleOut ? s.handleOut.clone() : new this.paper.Point(0, 0)
        }))
      : [];
    rebuiltArc?.paperItem?.remove?.();
    if (newArcSegs.length < 2) return;

    const segStart = sub.segmentStart;
    const segCount = sub.segmentCount;
    const before = isStart ? [] : initialSegmentsBackup.slice(0, segStart);
    const after = isStart ? initialSegmentsBackup.slice(segStart + segCount) : [];

    if (!isStart && initialSegmentsBackup[segStart]) {
      newArcSegs[0].handleIn = initialSegmentsBackup[segStart].handleIn.clone();
    }
    const sharedEndIdx = segStart + segCount - 1;
    if (isStart && initialSegmentsBackup[sharedEndIdx]) {
      newArcSegs[newArcSegs.length - 1].handleOut = initialSegmentsBackup[sharedEndIdx].handleOut.clone();
    }

    const merged = [...before, ...newArcSegs, ...after];
    applyPathSegmentsSnapshot(this.paper, path, merged);

    const nextMeta = initialSubCurvesBackup.map((m) => ({
      ...m,
      params: m.params ? { ...m.params, ...(m.params.center ? { center: { x: m.params.center.x, y: m.params.center.y } } : {}) } : {}
    }));
    nextMeta[polySubIndex].segmentCount = newArcSegs.length;
    nextMeta[polySubIndex].params.startAngle = nextState.startAngle;
    nextMeta[polySubIndex].params.endAngle = nextState.endAngle;
    if (!isStart) {
      // segmentStart del último tramo se mantiene; si fuera el primero, desplazaríamos el resto
    } else {
      const delta = newArcSegs.length - segCount;
      for (let i = 1; i < nextMeta.length; i++) {
        nextMeta[i].segmentStart += delta;
      }
    }
    path.data.subCurves = nextMeta;
  }

  _applyExtensionDistance(projDist, { exactArcLength = false } = {}) {
    if (!this.extendData) return;
    const dist = Math.max(0, projDist);
    if (this.extendData.isBSpline) {
      const nextState = computeBSplineExtensionState(this.extendData, this.mode, dist, { exactArcLength });
      this.extendData.pendingState = nextState;
      applyBSplineExtensionState(this.paper, this.extendData.path, nextState);
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      return;
    }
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
      if (this.extendData.isPolyCurveArc) {
        this._applyPolyCurveArcState(this.extendData, nextState);
      } else {
        applyArcExtensionGeometry(this.paper, this.extendData.path, nextState);
      }
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      return;
    }

    applyPathExtensionByDistance(this.paper, this.extendData, this.mode, dist, { exactArcLength });

    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  _cycleBoundarySnapSolution() {
    if (!this.extendData || !this.boundarySnapResolver.cycle()) return false;
    if (this.lastCursorPoint) {
      this._previewExtendTo(this.lastCursorPoint, { preserveTabCycle: true });
    }
    return true;
  }

  _previewExtendTo(rawPoint, { preserveTabCycle = false } = {}) {
    if (!this.extendData || !rawPoint) return;

    if (this.extendData.isEllipticalArc) {
      applyEllipticalArcExtensionGeometry(this.paper, this.extendData.path, this.extendData.initialArcState);
    } else if (this.extendData.isPolyCurveArc) {
      applyPathSegmentsSnapshot(this.paper, this.extendData.path, this.extendData.initialSegmentsBackup);
      this.extendData.path.data.subCurves = this.extendData.initialSubCurvesBackup;
    } else if (this.extendData.isArc) {
      applyArcExtensionGeometry(this.paper, this.extendData.path, this.extendData.initialArcState);
    } else if (this.extendData.isBSpline) {
      applyBSplineExtensionState(this.paper, this.extendData.path, this.extendData.initialState);
    } else {
      applyPathSegmentsSnapshot(this.paper, this.extendData.path, this.extendData.initialControls.segmentsBackup);
    }

    const snappedSolution = this.boundarySnapResolver.resolve(this.extendData, rawPoint, this.mode, { preserveTabCycle });
    if (snappedSolution?.extendInfo) {
      this.extendData = snappedSolution.extendInfo;
    }
    this.previewController.syncProjectionGuide(snappedSolution);
    const effectivePoint = snappedSolution ? snappedSolution.point : rawPoint;

    const cycleSuffix = this.boundarySnapResolver.getCycleSuffix();

    if (this.extendData.isBSpline) {
      const anchorPt = this.extendData.isStart ? this.extendData.startPt : this.extendData.endPt;
      const dir = this.extendData.dirVector;
      const projDist = snappedSolution
        ? snappedSolution.distance
        : Math.max(0, effectivePoint.subtract(anchorPt).dot(dir));
      if (projDist <= 1e-6) {
        this.pendingExtendDistance = 0;
        this.clearPreviews();
        this.runtime.hud.hideFeedbackLabels();
        this.runtime.hud.updateHUD(anchorPt);
        this.paper.view.update();
        return;
      }
      const nextState = computeBSplineExtensionState(this.extendData, this.mode, projDist);
      this.extendData.pendingState = nextState;
      this.pendingExtendDistance = this.previewController.syncPathPreview(
        this.extendData.path, anchorPt, nextState.tipPt, nextState.previewBezierSeg || null, cycleSuffix
      );
      this.paper.view.update();
      return;
    }

    if (this.extendData.isEllipticalArc) {
      const nextState = snappedSolution
        ? computeEllipticalArcExtensionByDistance(this.extendData, snappedSolution.distance)
        : computeEllipticalArcExtensionFromCursor(this.extendData, effectivePoint);
      this.extendData.pendingArcState = nextState;
      this.pendingExtendDistance = this.previewController.syncEllipticalArcPreview(
        this.extendData, nextState, snappedSolution, cycleSuffix
      );
      this.paper.view.update();
      return;
    }

    if (this.extendData.isArc) {
      const nextState = snappedSolution
        ? computeArcExtensionByDistance(this.extendData, snappedSolution.distance)
        : computeArcExtensionFromCursor(this.extendData, effectivePoint);
      this.extendData.pendingArcState = nextState;
      this.pendingExtendDistance = this.previewController.syncArcPreview(
        this.extendData, nextState, snappedSolution, cycleSuffix
      );
      this.paper.view.update();
      return;
    }

    const {
      isBezier, isSingular, isStart, path, startPt, endPt,
      tangentSpeed, initialControls
    } = this.extendData;

    const anchorPt = isStart ? startPt : endPt;
    const dir = this._getActiveDirection(this.extendData);
    if (!dir) return;

    const mouseVec = effectivePoint.subtract(anchorPt);
    const projDist = snappedSolution
      ? snappedSolution.distance
      : Math.max(0, mouseVec.dot(dir));

    if (projDist <= 1e-6) {
      this.pendingExtendDistance = 0;
      this.clearPreviews();
      this.runtime.hud.hideFeedbackLabels();
      this.runtime.hud.updateHUD(anchorPt);
      this.paper.view.update();
      return;
    }

    let tipPt = anchorPt.add(dir.multiply(projDist));
    let bezierSeg = null;

    if (isBezier && this.mode === 'smooth' && !isSingular) {
      const k = typeof snappedSolution?.bezierK === 'number'
        ? snappedSolution.bezierK
        : 1 + (projDist / (tangentSpeed || 1));
      bezierSeg = computeBezierExtensionSegment(initialControls, isStart, k);
      tipPt = snappedSolution
        ? snappedSolution.point.clone()
        : new this.paper.Point(bezierSeg.endPt.x, bezierSeg.endPt.y);
    }

    this.pendingExtendDistance = this.previewController.syncPathPreview(
      path, anchorPt, tipPt, bezierSeg, cycleSuffix
    );
    this.paper.view.update();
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

    this._previewExtendTo(event.point.clone());
  }

  _applyDefaultOrConfirm() {
    if (!this.extendData) return;

    if (this.extendData.isBSpline && this.extendData.pendingState && this.extendData.pendingState.addedLength > 1e-6) {
      const addedLen = this.previewController.getPreviewLength() || this.extendData.pendingState.addedLength;
      if (addedLen > 1e-6) {
        this.lastExtendDistance = addedLen;
      }
      applyBSplineExtensionState(this.paper, this.extendData.path, this.extendData.pendingState);
      this.confirm();
      return;
    }

    if (this.boundarySnapResolver.activeSnap) {
      const snap = this.boundarySnapResolver.activeSnap;
      if (this.extendData.isArc || this.extendData.isEllipticalArc) {
        if (snap.distance > 1e-6) {
          this.lastExtendDistance = snap.distance;
          this._applyExtensionDistance(snap.distance, { exactArcLength: true });
        }
      } else if (this.extendData.isBezier && this.mode === 'smooth' && !this.extendData.isSingular && typeof snap.bezierK === 'number') {
        applyPathSegmentsSnapshot(this.paper, this.extendData.path, this.extendData.initialControls.segmentsBackup);
        applyBezierExtension(this.paper, this.extendData.path, this.extendData.isStart, snap.bezierK, this.extendData.initialControls);
        const addedLen = this.previewController.getPreviewLength() || snap.distance;
        if (addedLen > 1e-6) {
          this.lastExtendDistance = addedLen;
        }
        this.runtime.selectionRenderer?.renderBezierHandles?.();
        this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      } else {
        this.lastExtendDistance = snap.distance;
        this._applyExtensionDistance(snap.distance, { exactArcLength: true });
      }
      this.confirm();
      return;
    }

    if (!(this.pendingExtendDistance > 1e-6) && this.lastExtendDistance > 0) {
      this.runtime.consoleManager?.logStepInput?.(this._formatDefaultDistance());
      this._applyExtensionDistance(this.lastExtendDistance, { exactArcLength: true });
      this.confirm();
      return;
    }

    if (this.pendingExtendDistance > 1e-6) {
      this.lastExtendDistance = this.pendingExtendDistance;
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
    if (key === 'Tab') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (this.extendData && this._cycleBoundarySnapSolution()) {
        return true;
      }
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

  _finalizeConfirmedExtension(logMessage) {
    this.extensionCount += 1;
    this.redoCount = 0;
    this.clearPreviews();
    this.boundarySnapResolver.reset();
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
    this.logTagged(logMessage);
    this._announceStep();
  }

  confirm() {
    if (!this.extendData) return;

    if (this.extendData.isBSpline) {
      const { path, initialState, pendingState } = this.extendData;
      if (!pendingState || pendingState.addedLength <= 1e-6) {
        this.cancel();
        this._announceStep();
        return;
      }
      applyBSplineExtensionState(this.paper, path, initialState);
      const targetDomain = this._resolveDomainEntity(path) || path;
      const extendCmd = new ExtendCommand(this.service, targetDomain, null, null, {
        mode: 'bspline',
        initialState,
        finalState: {
          closed: false,
          controlPoints: pendingState.controlPoints,
          knots: pendingState.knots
        }
      });
      this.service.executeCommand(extendCmd);
      this._finalizeConfirmedExtension(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'B-Spline' }));
      return;
    }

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

      this._finalizeConfirmedExtension(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'Arco de elipse' }));
      return;
    }

    if (this.extendData.isArc) {
      const { path, initialArcState, pendingArcState } = this.extendData;
      if (!pendingArcState || pendingArcState.deltaDeg <= 1e-4) {
        this.cancel();
        this._announceStep();
        return;
      }

      if (this.extendData.isPolyCurveArc) {
        this._applyPolyCurveArcState(this.extendData, pendingArcState);
        const finalSegments = path.segments.map((s) => ({
          point: s.point.clone(),
          handleIn: s.handleIn.clone(),
          handleOut: s.handleOut.clone()
        }));
        const finalSubCurves = path.data.subCurves;
        const targetDomain = this._resolveDomainEntity(path) || path;
        const extendCmd = new ExtendCommand(
          this.service,
          targetDomain,
          this.extendData.initialSegmentsBackup,
          finalSegments,
          null,
          {
            initialSubCurves: this.extendData.initialSubCurvesBackup,
            finalSubCurves
          }
        );
        this.service.executeCommand(extendCmd);
        this._finalizeConfirmedExtension(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'Policurva' }));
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

      this._finalizeConfirmedExtension(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'Arco' }));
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

    let subCurvesPayload = null;
    if (path.data?.isPolyCurve && Array.isArray(path.data.subCurves) && path.data.subCurves.length > 0) {
      const cloneMeta = (arr) => arr.map((s) => ({
        ...s,
        params: s?.params
          ? {
              ...s.params,
              ...(s.params.center ? { center: { x: s.params.center.x, y: s.params.center.y } } : {})
            }
          : {}
      }));
      const initialSubCurves = cloneMeta(path.data.subCurves);
      const finalSubCurves = cloneMeta(path.data.subCurves);
      const targetIdx = isStart ? 0 : (finalSubCurves.length - 1);
      const targetSub = finalSubCurves[targetIdx];
      if (targetSub?.domainType === 'arc' && targetSub.params?.center && Number.isFinite(targetSub.params?.radius)) {
        const c = targetSub.params.center;
        const deg = Math.atan2(anchorAfter.y - c.y, anchorAfter.x - c.x) * (180 / Math.PI);
        const normDeg = ((deg % 360) + 360) % 360;
        if (isStart) {
          targetSub.params.startAngle = normDeg;
        } else {
          targetSub.params.endAngle = normDeg;
        }
      }
      subCurvesPayload = { initialSubCurves, finalSubCurves };
    }

    const targetDomain = this._resolveDomainEntity(path) || path;
    const extendCmd = new ExtendCommand(this.service, targetDomain, initialControls.segmentsBackup, finalSegments, null, subCurvesPayload);
    this.service.executeCommand(extendCmd);
    this._finalizeConfirmedExtension(CAD_CATALOG.tools.extend.logs.created({ name: path.name || 'Entidad' }));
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
    this.boundarySnapResolver.reset();
    this.pendingExtendDistance = null;
    if (!this.extendData) return;
    const { path, initialControls } = this.extendData;

    if (this.extendData.isEllipticalArc) {
      applyEllipticalArcExtensionGeometry(this.paper, path, this.extendData.initialArcState);
    } else if (this.extendData.isPolyCurveArc) {
      applyPathSegmentsSnapshot(this.paper, path, this.extendData.initialSegmentsBackup);
      path.data.subCurves = this.extendData.initialSubCurvesBackup;
    } else if (this.extendData.isArc) {
      applyArcExtensionGeometry(this.paper, path, this.extendData.initialArcState);
    } else if (this.extendData.isBSpline) {
      applyBSplineExtensionState(this.paper, path, this.extendData.initialState);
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