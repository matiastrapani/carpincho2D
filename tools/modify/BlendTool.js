/**
 * tools/modify/BlendTool.js - Herramienta Empalmar (BlendCrv) para generar una B-Spline
 * puente entre dos entidades abiertas con continuidad C0, C1 o C2.
 */

import { BaseTool } from '../BaseTool.js';
import { BlendCommand } from '../../services/commands/cadCommands.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { BSplineEntity } from '../../entities/BSplineEntity.js';
import {
  isBlendableEntity,
  extractEndpointKinematics,
  computeBlendBSpline
} from '../../services/engines/modify/BlendCurveEngine.js';

export class BlendTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('blend', { defaultPromptKey: 'first' });
    this.cursorMode = 'pick';
    this.allowsGroupedEntities = false;
    this.firstTarget = null;
    this.secondTarget = null;
    this.previewPath = null;
    this.continuity = 'c2';
    this.tension = 1;
    this.isSettingTension = false;
    this.hoveredCandidate = null;
    this.lastCursorPoint = null;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.blend.displayName,
      entitiesOnly: true,
      allowGrouped: false,
      entityFilter: (ent) => this._isEntityAllowed(ent)
    });
  }

  getCursorMode() {
    return this.secondTarget ? 'draw' : 'pick';
  }

  _isEntityAllowed(entityOrItem) {
    const item = BaseEntity.toPaperItem(entityOrItem);
    if (!isBlendableEntity(item)) return false;
    const inService = (this.service.entities || []).some(
      (entry) => BaseEntity.toPaperItem(entry) === item
    );
    if (!inService) return false;
    if (this.runtime.layerManager?.isEntityInteractive) {
      return this.runtime.layerManager.isEntityInteractive(item);
    }
    return true;
  }

  onActivate() {
    this.selectionHandler.reset();
    this.clearPreviews();
    this.firstTarget = null;
    this.secondTarget = null;
    this.isSettingTension = false;
    this.hoveredCandidate = null;
    this.lastCursorPoint = null;
    this.service.deselectAllEntities();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.refreshCursorMode();
    this._announceStep();
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.blend.options || {};
    return [
      {
        ...optsMeta.tension,
        label: `Tensión=${this.tension.toFixed(1)}`,
        active: this.isSettingTension
      },
      { ...optsMeta.c0, active: this.continuity === 'c0' },
      { ...optsMeta.c1, active: this.continuity === 'c1' },
      { ...optsMeta.c2, active: this.continuity === 'c2' }
    ];
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.blend.prompts;
    if (this.isSettingTension) {
      this.setStep(prompts.tension(this.tension.toFixed(1)), {
        defaultValue: this.tension.toFixed(1),
        options: this._getCurrentOptions()
      });
      return;
    }
    const promptText = this.secondTarget
      ? prompts.confirm
      : (this.firstTarget ? prompts.second : prompts.first);
    this.setStep(
      promptText,
      { options: this._getCurrentOptions() }
    );
  }

  setContinuity(mode) {
    const normalized = String(mode || '').toLowerCase();
    if (!['c0', 'c1', 'c2'].includes(normalized)) return;
    this.continuity = normalized;
    this.logTagged(CAD_CATALOG.tools.blend.logs.modeChanged({ mode: normalized }));
    this._announceStep();
    this._refreshPreview();
  }

  setTension(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0.05) {
      this.logTagged(CAD_CATALOG.tools.blend.logs.invalidTension);
      return;
    }
    this.tension = Math.min(num, 5);
    this.isSettingTension = false;
    this.logTagged(CAD_CATALOG.tools.blend.logs.tensionChanged({ value: this.tension }));
    this._announceStep();
    this._refreshPreview();
  }

  _refreshPreview() {
    if (this.firstTarget && this.secondTarget) {
      this._renderPreviewForCandidate(this.secondTarget.entity, this.secondTarget.hitPoint);
      this.paper?.view?.update?.();
    } else if (this.firstTarget && this.hoveredCandidate && this.lastCursorPoint) {
      this._renderPreviewForCandidate(this.hoveredCandidate, this.lastCursorPoint);
      this.paper?.view?.update?.();
    }
  }

  clearPreviews() {
    if (this.previewPath) {
      this.previewPath.remove();
      this.previewPath = null;
    }
  }

  _abortWithError(logMessage) {
    if (logMessage) this.logTagged(logMessage);
    this.cancel();
    this.exitToSelect();
  }

  _handleEntityPicked(chosenEntity, rawClickPoint) {
    const { logs } = CAD_CATALOG.tools.blend;
    const domainEntity = BaseEntity.fromItem(chosenEntity) || chosenEntity;
    const item = BaseEntity.toPaperItem(domainEntity);

    if (!this._isEntityAllowed(item)) {
      this._abortWithError(logs.invalidEntity);
      return;
    }

    if (!this.firstTarget) {
      const endA = extractEndpointKinematics(this.paper, item, rawClickPoint);
      if (!endA) {
        this._abortWithError(logs.invalidEntity);
        return;
      }
      this.firstTarget = { entity: domainEntity, item, kinematics: endA };
      this.service.selectEntity(domainEntity, false);
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper.view.update();
      this._announceStep();
      return;
    }

    this.secondTarget = { entity: domainEntity, item, hitPoint: rawClickPoint.clone() };
    this.hoveredCandidate = null;
    if (item !== this.firstTarget.item) {
      this.service.selectEntity(domainEntity, true);
    }
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.refreshCursorMode();
    this._announceStep();
    this._refreshPreview();
  }

  _commitBlend() {
    const { logs } = CAD_CATALOG.tools.blend;
    if (!this.firstTarget || !this.secondTarget) return;

    const isSameEntity = this.secondTarget.item === this.firstTarget.item;
    const endB = extractEndpointKinematics(
      this.paper,
      this.secondTarget.item,
      this.secondTarget.hitPoint,
      isSameEntity ? { forceIsStart: !this.firstTarget.kinematics.isStart } : undefined
    );
    const blendData = computeBlendBSpline(this.firstTarget.kinematics, endB, {
      continuity: this.continuity,
      tension: this.tension
    });
    if (!blendData?.controlPoints) {
      this._abortWithError(logs.invalidEntity);
      return;
    }

    const nameA = this.firstTarget.entity?.name || this.firstTarget.item?.name || 'Entidad 1';
    const nameB = this.secondTarget.entity?.name || this.secondTarget.item?.name || 'Entidad 2';
    const layerId = this.runtime.layerManager?.activeLayerId || this.firstTarget.entity?.layerId;
    const blendEntity = BSplineEntity.create(blendData.controlPoints, {
      paper: this.paper,
      layerManager: this.runtime.layerManager,
      layerId,
      closed: false,
      knots: blendData.knots
    });
    if (blendEntity) {
      blendEntity.name = this.runtime?.generateNextEntityName
        ? this.runtime.generateNextEntityName('B-Spline')
        : 'B-Spline';
    }

    this.clearPreviews();
    const cmd = new BlendCommand(this.service, blendEntity, nameA, nameB, this.continuity);
    this.service.executeCommand(cmd);
    this.firstTarget = null;
    this.secondTarget = null;
    this.runtime.hud.clear();
    this.logTagged(logs.created({ nameA, nameB, mode: this.continuity }));
    this.completeTool();
  }

  _renderPreviewForCandidate(candidateEntity, rawPoint) {
    this.clearPreviews();
    if (!this.firstTarget || !candidateEntity || !rawPoint) return;
    const candItem = BaseEntity.toPaperItem(candidateEntity);
    if (!candItem) return;

    const isSameEntity = candItem === this.firstTarget.item;
    const endB = extractEndpointKinematics(
      this.paper,
      candItem,
      rawPoint,
      isSameEntity ? { forceIsStart: !this.firstTarget.kinematics.isStart } : undefined
    );
    const blendData = computeBlendBSpline(this.firstTarget.kinematics, endB, {
      continuity: this.continuity,
      tension: this.tension
    });
    if (!blendData?.controlPoints) return;

    const tempEntity = BSplineEntity.create(blendData.controlPoints, {
      paper: this.paper,
      closed: false,
      knots: blendData.knots
    });
    const path = tempEntity?.paperItem;
    if (!path) return;

    const style = this.resolvePreviewStyle();
    path.strokeColor = style.color;
    path.strokeWidth = style.strokeWidth;
    path.dashArray = style.dashArray;
    path.opacity = style.opacity;
    path.guide = true;
    path.data = { ...(path.data || {}), isAuxiliary: true };

    this.getHudLayer().addChild(path);
    this.previewPath = path;
  }

  onMouseDown(event) {
    if ((event?.event && event.event.button !== 0) || this.isSettingTension) return;
    if (!event?.point) return;

    const clickPt = event.point.clone();
    this.runtime.lastMousePoint = clickPt.clone();

    if (this.secondTarget) {
      this._commitBlend();
      return;
    }

    this.selectionHandler.pickSingleEntity(event, {
      onPicked: (chosenEntity) => this._handleEntityPicked(chosenEntity, clickPt)
    });
  }

  onMouseMove(event) {
    if (!event?.point || this.selectionHandler.isMenuOpen()) return;
    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();
    this.runtime.hud.clear();
    this.runtime.hud.updateHUD(event.point);

    if (this.secondTarget) return;

    const zoom = this.paper?.view?.zoom || 1;
    this.selectionHandler.selectionMenuHandler.handleHover(event.point, zoom);

    if (this.firstTarget) {
      const hits = this.selectionHandler.selectionMenuHandler.getSortedHits(event.point, 8 / zoom);
      const validHit = hits.find((h) => this._isEntityAllowed(h?.entity));
      if (validHit?.entity) {
        this.hoveredCandidate = validHit.entity;
        this._renderPreviewForCandidate(validHit.entity, event.point);
      } else {
        this.hoveredCandidate = null;
        this.clearPreviews();
      }
      this.paper.view.update();
    }
  }

  onConfirmDefault() {
    if (this.isSettingTension) {
      if (!Number.isFinite(this.tension) || this.tension <= 0.05) {
        this.tension = 1.0;
      }
      this.isSettingTension = false;
      this._announceStep();
      return;
    }
    if (this.secondTarget) {
      this._commitBlend();
      return;
    }
    this._abortWithError(CAD_CATALOG.tools.blend.logs.cancelled);
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.blend.options || {};
    const clean = String(rawInput || '').trim().toUpperCase();

    if (this.isSettingTension) {
      if (!clean) {
        this.isSettingTension = false;
        this._announceStep();
        return true;
      }
      const numeric = Number(clean.replace(',', '.'));
      this.setTension(numeric);
      return true;
    }

    if (!clean) {
      this.onConfirmDefault();
      return true;
    }

    const matchesOpt = (opt) => opt && (clean === opt.key.toUpperCase() || (opt.aliases || []).includes(clean));
    if (matchesOpt(optsMeta.c0)) {
      this.setContinuity('c0');
      return true;
    }
    if (matchesOpt(optsMeta.c1)) {
      this.setContinuity('c1');
      return true;
    }
    if (matchesOpt(optsMeta.c2)) {
      this.setContinuity('c2');
      return true;
    }
    if (matchesOpt(optsMeta.tension)) {
      this.isSettingTension = true;
      this._announceStep();
      return true;
    }
    const numeric = Number(clean.replace(',', '.'));
    if (Number.isFinite(numeric)) {
      this.setTension(numeric);
      return true;
    }
    return false;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if (key === 'Escape') {
      this._abortWithError(CAD_CATALOG.tools.blend.logs.cancelled);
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
    if (this.isSettingTension || this.secondTarget) {
      this.onConfirmDefault();
      return true;
    }
    this._abortWithError(CAD_CATALOG.tools.blend.logs.cancelled);
    return true;
  }

  cancel() {
    this.selectionHandler.reset();
    this.clearPreviews();
    this.firstTarget = null;
    this.secondTarget = null;
    this.isSettingTension = false;
    this.hoveredCandidate = null;
    this.lastCursorPoint = null;
    this.service.deselectAllEntities();
    this.runtime.hud.clear();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.paper?.view?.update?.();
  }

  cleanup() {
    this.selectionHandler.cleanup();
    this.cancel();
    super.cleanup();
  }
}