/**
 * tools/modify/OffsetTool.js - Herramienta interactiva CAD para desfase (Offset) de entidades.
 */

import { BaseTool } from '../BaseTool.js';
import { OffsetCommand } from '../../services/commands/cadCommands.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { resolveExtendPreviewStyle } from '../../services/engines/modify/ExtendMath.js';
import {
  isOffsetSupportedEntity,
  computeOffsetGeometry,
  instantiateOffsetEntity
} from '../../services/engines/modify/OffsetEngine.js';

export class OffsetTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('offset', { defaultPromptKey: 'select' });
    this.allowsGroupedEntities = false;

    this.targetEntity = null;
    this.previewPath = null;
    this.lastPreviewPath = null;
    this.pendingOffset = null;
    this.pendingLastOffset = null;
    this.lastCursorPoint = null;
    this.offsetDistance = null;
    this._overrideDistance = null;
    this.mode = 'through';
    this.eraseSource = false;
    this.joinType = 'miter';
    this.offsetCount = 0;
    this.redoCount = 0;
    this.distanceMeasureStep = null; // null | 'p1' | 'p2'
    this.distanceMeasurePt1 = null;
    this.measureGuideLine = null;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.offset.displayName,
      entitiesOnly: true,
      allowGrouped: false,
      entityFilter: (ent) => this._isEntityEligible(ent)
    });
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _resolveDomainEntity(entityOrItem) {
    return BaseEntity.fromItem(entityOrItem);
  }

  getCursorMode() {
    return (this.targetEntity || this.distanceMeasureStep) ? 'draw' : 'pick';
  }

  onActivate() {
    this.selectionHandler.reset();
    this.clearPreviews();
    this.targetEntity = null;
    this.pendingOffset = null;
    this.pendingLastOffset = null;
    this.lastCursorPoint = null;
    this._overrideDistance = null;
    this.offsetCount = 0;
    this.redoCount = 0;
    this._clearDistanceMeasure();

    const selected = (this.service.selectedEntities || []).filter((ent) => this._isEntityEligible(ent));
    if (selected.length === 1) {
      this.targetEntity = selected[0];
    } else {
      this.service.deselectAllEntities();
    }

    this.refreshCursorMode();
    this._announceStep();
  }

  clearPreviews() {
    if (this.previewPath) {
      this.previewPath.remove();
      this.previewPath = null;
    }
    if (this.lastPreviewPath) {
      this.lastPreviewPath.remove();
      this.lastPreviewPath = null;
    }
    if (this.measureGuideLine) {
      this.measureGuideLine.remove();
      this.measureGuideLine = null;
    }
  }

  _clearDistanceMeasure() {
    this.distanceMeasureStep = null;
    this.distanceMeasurePt1 = null;
    if (this.measureGuideLine) {
      this.measureGuideLine.remove();
      this.measureGuideLine = null;
    }
  }

  _isEntityEligible(item) {
    const paperItem = this._resolvePaperItem(item);
    if (!paperItem) return false;
    const inService = this.service.entities.some(
      (entry) => this._resolvePaperItem(entry) === paperItem
    );
    if (!inService || !isOffsetSupportedEntity(paperItem)) return false;
    if (this.runtime.layerManager?.isEntityInteractive) {
      return this.runtime.layerManager.isEntityInteractive(paperItem);
    }
    const layerId = String(paperItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    return !(layer && (layer.locked || layer.visible === false));
  }

  _formatDistance(val = this.offsetDistance) {
    if (!(val > 0)) return null;
    return String(Number(val.toFixed(4)));
  }

  _needsDistanceInput() {
    return this.mode === 'distance' && !(this.offsetDistance > 0);
  }

  _getCurrentOptions() {
    const {
      modeThrough, modeDistance, distanceByPoints, eraseOn, eraseOff, joinMiter, joinRound, undo, redo, finish
    } = CAD_CATALOG.tools.offset.options;

    if (this.distanceMeasureStep) {
      return [{ ...undo, active: false }];
    }

    const modeOpt = this.mode === 'through' ? modeThrough : modeDistance;
    const options = [
      { ...modeOpt, active: true },
      { ...distanceByPoints, active: false },
      { ...(this.eraseSource ? eraseOn : eraseOff), active: this.eraseSource },
      { ...(this.joinType === 'round' ? joinRound : joinMiter), active: true }
    ];
    if (this.offsetCount > 0) options.push({ ...undo, active: false });
    if (!this.targetEntity && this.redoCount > 0) options.push({ ...redo, active: false });
    if (this.offsetCount > 0) options.push({ ...finish, active: false });
    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.offset.prompts;
    const lastDist = this._formatDistance();
    const activeDist = this._formatDistance(this._overrideDistance ?? this.offsetDistance);
    let instruction;
    let defaultValue = null;

    if (this.distanceMeasureStep === 'p1') {
      instruction = prompts.distancePoint1;
    } else if (this.distanceMeasureStep === 'p2') {
      instruction = prompts.distancePoint2;
    } else if (this._needsDistanceInput()) {
      instruction = prompts.distanceInput(lastDist);
      defaultValue = lastDist;
    } else if (!this.targetEntity) {
      instruction = prompts.select(lastDist);
    } else if (this.mode === 'distance' || this._overrideDistance > 0) {
      instruction = prompts.side(activeDist || '0');
      defaultValue = lastDist;
    } else {
      instruction = prompts.throughOrDistance(lastDist);
      defaultValue = lastDist;
    }

    this.setStep(instruction, {
      defaultValue,
      options: this._getCurrentOptions()
    });
  }

  _resolveEntityPreviewStyle(entity) {
    const baseStyle = this.resolvePreviewStyle();
    return resolveExtendPreviewStyle(baseStyle, this._resolvePaperItem(entity), {
      propertyManager: this.service?.propertyManager || this.runtime?.propertyManager,
      layerManager: this.runtime.layerManager,
      defaultLayerId: DEFAULT_LAYER_ID
    });
  }

  _syncOffsetPreview(solution) {
    const hudLayer = this.getHudLayer();
    const style = this._resolveEntityPreviewStyle(this.targetEntity);
    const p = this.paper;
    const isMulti = Array.isArray(solution.previewPaths) && solution.previewPaths.length > 1;

    const needsRecreate = !this.previewPath ||
      (isMulti && !(this.previewPath instanceof p.CompoundPath)) ||
      (!isMulti && this.previewPath instanceof p.CompoundPath);

    if (needsRecreate) {
      if (this.previewPath) this.previewPath.remove();
      this.previewPath = isMulti
        ? new p.CompoundPath({ guide: true, data: { isAuxiliary: true }, insert: false })
        : new p.Path({ guide: true, data: { isAuxiliary: true }, insert: false });
    }
    if (this.previewPath.parent !== hudLayer) {
      hudLayer.addChild(this.previewPath);
    }

    if (isMulti) {
      this.previewPath.removeChildren();
      solution.previewPaths.forEach((sub) => {
        this.previewPath.addChild(new p.Path({
          segments: sub.segments.map((s) => s.clone()),
          closed: Boolean(sub.closed),
          insert: false
        }));
      });
    } else {
      this.previewPath.closed = Boolean(solution.closed);
      this.previewPath.segments = solution.previewSegments.map((s) => s.clone());
    }
    this.previewPath.visible = true;
    this.previewPath.strokeColor = style.color;
    this.previewPath.strokeWidth = style.strokeWidth;
    this.previewPath.dashArray = style.dashArray;
    this.previewPath.opacity = style.opacity;
    return style;
  }

  _syncLastDistancePreview(lastSolution, baseStyle) {
    if (!lastSolution?.isValid) {
      if (this.lastPreviewPath) {
        this.lastPreviewPath.remove();
        this.lastPreviewPath = null;
      }
      return;
    }

    const hudLayer = this.getHudLayer();
    const p = this.paper;
    const isMulti = Array.isArray(lastSolution.previewPaths) && lastSolution.previewPaths.length > 1;
    const needsRecreate = !this.lastPreviewPath ||
      (isMulti && !(this.lastPreviewPath instanceof p.CompoundPath)) ||
      (!isMulti && this.lastPreviewPath instanceof p.CompoundPath);

    if (needsRecreate) {
      if (this.lastPreviewPath) this.lastPreviewPath.remove();
      this.lastPreviewPath = isMulti
        ? new p.CompoundPath({ guide: true, data: { isAuxiliary: true }, insert: false })
        : new p.Path({ guide: true, data: { isAuxiliary: true }, insert: false });
    }
    if (this.lastPreviewPath.parent !== hudLayer) {
      hudLayer.addChild(this.lastPreviewPath);
    }

    if (isMulti) {
      this.lastPreviewPath.removeChildren();
      lastSolution.previewPaths.forEach((sub) => {
        this.lastPreviewPath.addChild(new p.Path({
          segments: sub.segments.map((s) => s.clone()),
          closed: Boolean(sub.closed),
          insert: false
        }));
      });
    } else {
      this.lastPreviewPath.closed = Boolean(lastSolution.closed);
      this.lastPreviewPath.segments = lastSolution.previewSegments.map((s) => s.clone());
    }
    this.lastPreviewPath.visible = true;
    this.lastPreviewPath.strokeColor = baseStyle.color;
    this.lastPreviewPath.strokeWidth = baseStyle.strokeWidth;
    this.lastPreviewPath.dashArray = baseStyle.dashArray;
    this.lastPreviewPath.opacity = (baseStyle.opacity ?? 1) * 0.5;
  }

  _previewOffsetFromPoint(rawPoint) {
    if (!this.targetEntity || !rawPoint) return;
    const isThrough = this.mode === 'through' && !(this._overrideDistance > 0);
    const effectiveDistance = this._overrideDistance ?? this.offsetDistance ?? 0;
    if (!isThrough && !(effectiveDistance > 0)) return;

    const hasPreviousDist = isThrough && this.offsetDistance > 0;
    const lastSolution = hasPreviousDist
      ? computeOffsetGeometry(this.paper, this.targetEntity, this.offsetDistance, {
          sidePoint: rawPoint,
          throughMode: false,
          join: this.joinType
        })
      : null;
    this.pendingLastOffset = lastSolution?.isValid ? lastSolution : null;

    let solution = computeOffsetGeometry(this.paper, this.targetEntity, effectiveDistance, {
      sidePoint: rawPoint,
      throughMode: isThrough,
      join: this.joinType
    });

    const snapTolerance = 6 / (this.paper?.view?.zoom || 1);
    const snappedToLast = Boolean(
      this.pendingLastOffset &&
      solution?.isValid &&
      Math.abs(solution.distance - this.pendingLastOffset.distance) <= snapTolerance
    );
    if (snappedToLast) {
      solution = this.pendingLastOffset;
    }

    if (!solution?.isValid) {
      this.pendingOffset = null;
      if (this.previewPath) {
        this.previewPath.remove();
        this.previewPath = null;
      }
      const fallbackStyle = this._resolveEntityPreviewStyle(this.targetEntity);
      this._syncLastDistancePreview(this.pendingLastOffset, fallbackStyle);
      this.runtime.hud.updateHUD(rawPoint);
      this.paper.view.update();
      return;
    }

    this.pendingOffset = solution;
    const style = this._syncOffsetPreview(solution);
    this._syncLastDistancePreview(snappedToLast ? null : this.pendingLastOffset, style);
    const fromPt = solution.anchorPoint || rawPoint;
    const toPt = solution.targetPoint || rawPoint;

    this.runtime.hud.updateHUD(rawPoint);
    this.runtime.hud.updateFeedbackLabels(fromPt, toPt, {
      force: true,
      primaryLabel: 'D',
      primaryValue: solution.distance,
      color: style.color
    });
    this.paper.view.update();
  }

  _refreshPreviewFromMouse() {
    if (this.targetEntity && this.lastCursorPoint) {
      this._previewOffsetFromPoint(this.lastCursorPoint);
    }
  }

  _activatePickedEntity(chosenEntity) {
    const domainEntity = this._resolveDomainEntity(chosenEntity) || chosenEntity;
    this.targetEntity = domainEntity;
    this.service.selectEntity(domainEntity, false);
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();

    this.refreshCursorMode();
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.paper.view.update();
  }

  _commitPendingOffset() {
    const { logs } = CAD_CATALOG.tools.offset;
    if (!this.targetEntity) return;

    if (!this.pendingOffset?.isValid) {
      this.logTagged(logs.invalidOffset);
      return;
    }

    const createdDomain = instantiateOffsetEntity(
      this.paper,
      this.targetEntity,
      this.pendingOffset.descriptor,
      {
        layerManager: this.runtime.layerManager,
        generateNextEntityName: (base) => this.runtime.generateNextEntityName(base)
      }
    );
    if (!createdDomain) {
      this.logTagged(logs.invalidOffset);
      return;
    }

    const appliedDistance = this.pendingOffset.distance;
    if (appliedDistance > 0) {
      this.offsetDistance = appliedDistance;
    }

    const cmd = new OffsetCommand(this.service, this.targetEntity, createdDomain, {
      eraseSource: this.eraseSource,
      distance: appliedDistance
    });
    this.service.executeCommand(cmd);

    this.offsetCount += 1;
    this.redoCount = 0;
    this.clearPreviews();
    this.targetEntity = null;
    this.pendingOffset = null;
    this.pendingLastOffset = null;
    this._overrideDistance = null;
    this.service.deselectAllEntities();
    this.runtime.hud.clear();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.refreshUndoRedoUI();
    this.refreshCursorMode();

    this.logTagged(logs.created({
      name: createdDomain.name || 'Entidad',
      distance: this._formatDistance(appliedDistance)
    }));
    this._announceStep();
  }

  _beginDistanceMeasure() {
    this.distanceMeasureStep = 'p1';
    this.distanceMeasurePt1 = null;
    this.clearPreviews();
    this.runtime.hud.clear();
    this.refreshCursorMode();
    this._announceStep();
    this.paper.view.update();
  }

  _resolveMeasurePoint(rawPoint, isShift = false) {
    if (typeof this.runtime?.resolveConstrainedPoint !== 'function') {
      return rawPoint;
    }
    if (this.distanceMeasureStep === 'p2' && this.distanceMeasurePt1) {
      return this.runtime.resolveConstrainedPoint(rawPoint, {
        fromPoint: this.distanceMeasurePt1,
        isShift,
        selectedPointsCoords: [this.distanceMeasurePt1]
      });
    }
    return this.runtime.resolveConstrainedPoint(rawPoint, { isShift });
  }

  _advanceDistanceMeasure(pt) {
    const { logs } = CAD_CATALOG.tools.offset;
    if (this.distanceMeasureStep === 'p1') {
      this.distanceMeasurePt1 = pt.clone();
      this.distanceMeasureStep = 'p2';
      this._announceStep();
      this.paper.view.update();
      return;
    }

    const dist = this.distanceMeasurePt1 ? this.distanceMeasurePt1.getDistance(pt) : 0;
    if (!Number.isFinite(dist) || dist <= 0.001) {
      this.logTagged(logs.invalidDistance);
      return;
    }

    this.offsetDistance = dist;
    if (this.targetEntity && this.mode === 'through') {
      this._overrideDistance = dist;
    }
    this._clearDistanceMeasure();
    this.logTagged(logs.distanceSet({ distance: this._formatDistance(dist) }));
    this.refreshCursorMode();
    this._announceStep();
    this._refreshPreviewFromMouse();
    this.paper.view.update();
  }

  onMouseDown(event) {
    if (event?.event && event.event.button !== 0) return;
    if (event?.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.distanceMeasureStep) {
      const isShift = Boolean(event?.event?.shiftKey);
      const pt = this._resolveMeasurePoint(event.point, isShift);
      this._advanceDistanceMeasure(pt);
      return;
    }

    if (this.targetEntity && !this._needsDistanceInput()) {
      this.runtime.hud.clear();
      const isThrough = this.mode === 'through' && !(this._overrideDistance > 0);
      const resolvedPt = isThrough && typeof this.runtime?.resolveConstrainedPoint === 'function'
        ? this.runtime.resolveConstrainedPoint(event.point, { ignoreContext: { ignorePath: this._resolvePaperItem(this.targetEntity) } })
        : event.point;
      this._previewOffsetFromPoint(resolvedPt);
      this._commitPendingOffset();
      return;
    }

    this.selectionHandler.pickSingleEntity(event, {
      onPicked: (chosenEntity) => {
        this._activatePickedEntity(chosenEntity);
      }
    });
  }

  onMouseMove(event) {
    if (!event?.point) return;
    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();

    if (this.distanceMeasureStep) {
      const isShift = Boolean(event?.event?.shiftKey);
      this.runtime.hud.clear();
      const pt = this._resolveMeasurePoint(event.point, isShift);
      this.runtime.hud.updateHUD(pt);
      if (this.distanceMeasureStep === 'p2' && this.distanceMeasurePt1) {
        const dist = this.distanceMeasurePt1.getDistance(pt);
        this.measureGuideLine = this.syncLineGuide(this.measureGuideLine, this.distanceMeasurePt1, pt, {
          valid: dist > 0.001
        });
        this.runtime.hud.updateFeedbackLabels(this.distanceMeasurePt1, pt, {
          primaryLabel: 'D',
          primaryValue: dist
        });
      }
      this.paper.view.update();
      return;
    }

    if (!this.targetEntity || this._needsDistanceInput()) {
      if (this.selectionHandler.isMenuOpen()) return;
      this.runtime.hud.clear();
      this.runtime.hud.updateHUD(event.point);
      const zoom = this.paper?.view?.zoom || 1;
      this.selectionHandler.selectionMenuHandler.handleHover(event.point, zoom);
      return;
    }

    this.runtime.hud.clear();
    const isThrough = this.mode === 'through' && !(this._overrideDistance > 0);
    const resolvedPt = isThrough && typeof this.runtime?.resolveConstrainedPoint === 'function'
      ? this.runtime.resolveConstrainedPoint(event.point, { ignoreContext: { ignorePath: this._resolvePaperItem(this.targetEntity) } })
      : event.point;
    this._previewOffsetFromPoint(resolvedPt);
  }

  _applyRepeatedDistanceAtCursor() {
    if (!this.targetEntity || !(this.offsetDistance > 0)) return false;
    const sidePt = this.lastCursorPoint || this.runtime?.lastMousePoint;
    if (!sidePt) return false;

    const solution = this.pendingLastOffset?.isValid
      ? this.pendingLastOffset
      : computeOffsetGeometry(this.paper, this.targetEntity, this.offsetDistance, {
          sidePoint: sidePt,
          throughMode: false,
          join: this.joinType
        });
    if (!solution?.isValid) {
      this.logTagged(CAD_CATALOG.tools.offset.logs.invalidOffset);
      return true;
    }
    this.pendingOffset = solution;
    this._commitPendingOffset();
    return true;
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.offset;
    const trimmed = String(rawInput ?? '').trim();

    if (!trimmed) {
      if (this.targetEntity && this.offsetDistance > 0 && this._applyRepeatedDistanceAtCursor()) {
        return true;
      }
      this._finishTool();
      return true;
    }

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: this.distanceMeasureStep === 'p2' ? this.distanceMeasurePt1 : this.lastCursorPoint,
      numberAsDistance: this.distanceMeasureStep === 'p2',
      acceptDefault: Boolean(this.targetEntity && this.offsetDistance > 0),
      logs
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.modeThrough) || this._isOption(parsed, options.modeDistance)) {
        this.mode = this.mode === 'through' ? 'distance' : 'through';
        this._overrideDistance = null;
        this.logTagged(logs.modeChanged({
          label: this.mode === 'through' ? 'Punto a través' : 'Distancia'
        }));
        if (this._needsDistanceInput()) this.clearPreviews();
        this.refreshCursorMode();
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, options.distanceByPoints)) {
        this._beginDistanceMeasure();
      } else if (this._isOption(parsed, options.eraseOn) || this._isOption(parsed, options.eraseOff)) {
        this.eraseSource = !this.eraseSource;
        this.logTagged(logs.eraseModeChanged({ enabled: this.eraseSource }));
        this._announceStep();
      } else if (this._isOption(parsed, options.joinMiter) || this._isOption(parsed, options.joinRound)) {
        this.joinType = this.joinType === 'miter' ? 'round' : 'miter';
        this.logTagged(logs.joinModeChanged({ label: this.joinType === 'miter' ? 'Aguda' : 'Redonda' }));
        this._announceStep();
        this._refreshPreviewFromMouse();
      } else if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      } else if (this._isOption(parsed, options.redo)) {
        this.onRedo();
      } else if (this._isOption(parsed, options.finish)) {
        this._finishTool();
      }
      return true;
    }

    if (parsed.type === 'NUMBER') {
      if (this.distanceMeasureStep) {
        if (!Number.isFinite(parsed.value) || parsed.value <= 0.001) {
          this.logTagged(logs.invalidDistance);
          return true;
        }
        this.offsetDistance = parsed.value;
        if (this.targetEntity && this.mode === 'through') {
          this._overrideDistance = parsed.value;
        }
        this._clearDistanceMeasure();
        this.logTagged(logs.distanceSet({ distance: this._formatDistance(parsed.value) }));
        this.refreshCursorMode();
        this._announceStep();
        this._refreshPreviewFromMouse();
        return true;
      }
      if (!Number.isFinite(parsed.value) || parsed.value <= 0.001) {
        this.logTagged(logs.invalidDistance);
        return true;
      }
      this.offsetDistance = parsed.value;
      if (this.targetEntity && this.mode === 'through') {
        this._overrideDistance = parsed.value;
      }
      this.logTagged(logs.distanceSet({ distance: this._formatDistance(parsed.value) }));
      this.refreshCursorMode();
      this._announceStep();
      this._refreshPreviewFromMouse();
      return true;
    }

    if (parsed.type === 'POINT' && this.distanceMeasureStep) {
      this._advanceDistanceMeasure(parsed.point);
      return true;
    }

    if (parsed.type === 'POINT' && this.targetEntity && !this._needsDistanceInput()) {
      this._previewOffsetFromPoint(parsed.point);
      this._commitPendingOffset();
      return true;
    }

    return false;
  }

  _finishTool() {
    if (this.offsetCount > 0) {
      this.completeTool();
      return;
    }
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return;
    }
    this.exitToSelect();
  }

  onConfirmDefault() {
    if (this.targetEntity && this.offsetDistance > 0 && this._applyRepeatedDistanceAtCursor()) {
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
    if (key === 'Escape') {
      if (this.distanceMeasureStep) {
        this._clearDistanceMeasure();
        this.logTagged(CAD_CATALOG.tools.offset.logs.distanceMeasureCancelled);
        this.refreshCursorMode();
        this._announceStep();
        return true;
      }
      if (this.targetEntity) {
        this.cancel();
        this.logTagged(CAD_CATALOG.tools.offset.logs.cancelled);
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
    if (this.distanceMeasureStep) {
      this._clearDistanceMeasure();
      this.logTagged(CAD_CATALOG.tools.offset.logs.distanceMeasureCancelled);
      this.refreshCursorMode();
      this._announceStep();
      return true;
    }
    if (this.targetEntity && this.offsetDistance > 0 && this._applyRepeatedDistanceAtCursor()) {
      return true;
    }
    if (this.targetEntity) {
      this.cancel();
      this.logTagged(CAD_CATALOG.tools.offset.logs.cancelled);
      this._announceStep();
      return true;
    }
    this._finishTool();
    return true;
  }

  onUndo() {
    const { logs } = CAD_CATALOG.tools.offset;
    if (this.distanceMeasureStep) {
      this._clearDistanceMeasure();
      this.logTagged(logs.distanceMeasureCancelled);
      this.refreshCursorMode();
      this._announceStep();
      return true;
    }
    if (this.targetEntity) {
      this.cancel();
      this.logTagged(logs.cancelled);
      this._announceStep();
      return true;
    }
    if (this.offsetCount <= 0) return false;
    if (!this.service.undo({ silentLog: true })) return false;

    this.offsetCount = Math.max(0, this.offsetCount - 1);
    this.redoCount += 1;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.logTagged(logs.undone);
    this.refreshUndoRedoUI();
    this._announceStep();
    return true;
  }

  onRedo() {
    if (this.targetEntity || this.redoCount <= 0) {
      this.logTagged(CAD_CATALOG.commands.redo.logs.empty);
      return true;
    }
    if (!this.service.redo({ silentLog: true })) return false;

    this.redoCount = Math.max(0, this.redoCount - 1);
    this.offsetCount += 1;
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper.view.update();
    this.logTagged(CAD_CATALOG.tools.offset.logs.redone);
    this.refreshUndoRedoUI();
    this._announceStep();
    return true;
  }

  cancel() {
    this.selectionHandler.reset();
    this.clearPreviews();
    this._clearDistanceMeasure();
    this.targetEntity = null;
    this.pendingOffset = null;
    this.pendingLastOffset = null;
    this._overrideDistance = null;
    this.service.deselectAllEntities();
    this.runtime.hud.clear();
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
