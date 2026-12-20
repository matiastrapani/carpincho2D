/**
 * tools/modify/ConnectTool.js - Herramienta interactiva para conectar (empalmar/recortar) 2 entidades.
 */

import { BaseTool } from '../BaseTool.js';
import { ConnectCommand } from '../../services/commands/cadCommands.js';
import { CommandSelectionHandler } from '../select/helpers/CommandSelectionHandler.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';
import { CAD_THEME } from '../../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../entities/EllipticalArcEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { EllipseEntity } from '../../entities/EllipseEntity.js';
import { resolveExtendPreviewStyle } from '../../services/engines/modify/ExtendMath.js';
import {
  isClosedEntity,
  isConnectableEntity,
  solveConnectOperation
} from '../../services/engines/modify/ConnectEngine.js';

export class ConnectTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('connect', { defaultPromptKey: 'first' });
    this.cursorMode = 'pick';
    this.allowsGroupedEntities = false;
    this.firstTarget = null;
    this.previewGroup = null;
    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;
    this.hoveredCandidate = null;
    this.lastCursorPoint = null;
    this.lastCycleCursorPoint = null;
    this.allowExtend = true;
    this.allowTrim = true;
    this.showSolutions = false;

    this.selectionHandler = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.connect.displayName,
      entitiesOnly: true,
      allowGrouped: false,
      entityFilter: (ent) => this._isEntityAllowed(ent)
    });
  }

  getCursorMode() {
    return 'pick';
  }

  _isEntityAllowed(entityOrItem) {
    const item = BaseEntity.toPaperItem(entityOrItem);
    if (!isConnectableEntity(item)) return false;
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
    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;
    this.hoveredCandidate = null;
    this.lastCursorPoint = null;
    this.lastCycleCursorPoint = null;
    this.service.deselectAllEntities();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    this.refreshCursorMode();
    this._announceStep();
  }

  _getCurrentOptions() {
    const optsMeta = CAD_CATALOG.tools.connect.options || {};
    const options = [
      { ...(this.allowExtend ? optsMeta.extendOn : optsMeta.extendOff), active: this.allowExtend },
      { ...(this.allowTrim ? optsMeta.trimOn : optsMeta.trimOff), active: this.allowTrim },
      { ...(this.showSolutions ? optsMeta.showSolutionsOn : optsMeta.showSolutionsOff), active: this.showSolutions }
    ];

    if (this.firstTarget && this.lastSolutionCount > 1 && optsMeta.nextSolution) {
      const currentNum = (this.activeSolutionIndex % this.lastSolutionCount) + 1;
      options.push({
        key: optsMeta.nextSolution.key,
        label: `${optsMeta.nextSolution.label} (${currentNum}/${this.lastSolutionCount})`,
        active: false
      });
    }

    return options;
  }

  _announceStep() {
    const prompts = CAD_CATALOG.tools.connect.prompts;
    this.setStep(
      this.firstTarget ? prompts.second : prompts.first,
      { options: this._getCurrentOptions() }
    );
  }

  _refreshLivePreview() {
    if (this.firstTarget && this.hoveredCandidate && this.lastCursorPoint) {
      this._renderPreviewForCandidate(this.hoveredCandidate, this.lastCursorPoint);
      this.paper?.view?.update?.();
    }
  }

  toggleExtend() {
    this.allowExtend = !this.allowExtend;
    this.logTagged(CAD_CATALOG.tools.connect.logs.extendModeChanged({ enabled: this.allowExtend }));
    this._announceStep();
    this._refreshLivePreview();
  }

  toggleTrim() {
    this.allowTrim = !this.allowTrim;
    this.logTagged(CAD_CATALOG.tools.connect.logs.trimModeChanged({ enabled: this.allowTrim }));
    this._announceStep();
    this._refreshLivePreview();
  }

  toggleShowSolutions() {
    this.showSolutions = !this.showSolutions;
    this.logTagged(CAD_CATALOG.tools.connect.logs.showSolutionsChanged({ enabled: this.showSolutions }));
    this._announceStep();
    this._refreshLivePreview();
  }

  clearPreviews() {
    if (this.previewGroup) {
      this.previewGroup.remove();
      this.previewGroup = null;
    }
  }

  _abortWithError(logMessage) {
    if (logMessage) {
      this.logTagged(logMessage);
    }
    this.cancel();
    this.exitToSelect();
  }

  _resolveHitPointOnEntity(entity, rawPoint) {
    const item = BaseEntity.toPaperItem(entity);
    if (!item || !rawPoint) return rawPoint?.clone?.() || null;
    const loc = item.getNearestLocation(rawPoint);
    return loc?.point ? loc.point.clone() : rawPoint.clone();
  }

  _handleEntityPicked(chosenEntity, rawClickPoint) {
    const { logs } = CAD_CATALOG.tools.connect;
    const domainEntity = BaseEntity.fromItem(chosenEntity) || chosenEntity;
    const item = BaseEntity.toPaperItem(domainEntity);

    if (!this._isEntityAllowed(item)) {
      this._abortWithError(logs.invalidEntity);
      return;
    }

    const hitPoint = this._resolveHitPointOnEntity(item, rawClickPoint);

    if (!this.firstTarget) {
      this.firstTarget = { entity: domainEntity, item, hitPoint };
      this.activeSolutionIndex = 0;
      this.lastSolutionCount = 0;
      this.hoveredCandidate = null;
      this.lastCycleCursorPoint = null;
      this.service.selectEntity(domainEntity, false);
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
      this.paper.view.update();
      this._announceStep();
      return;
    }

    if (isClosedEntity(this.firstTarget.item) && isClosedEntity(item)) {
      this._abortWithError(logs.bothClosed);
      return;
    }

    const secondTarget = { entity: domainEntity, item, hitPoint };
    const sameHovered = this.hoveredCandidate && BaseEntity.toPaperItem(this.hoveredCandidate) === item;
    const solution = solveConnectOperation(this.paper, this.firstTarget, secondTarget, {
      activeIndex: sameHovered ? this.activeSolutionIndex : 0,
      allowExtend: this.allowExtend,
      allowTrim: this.allowTrim
    });
    if (!solution?.ok) {
      const errKey = solution?.error || 'noIntersection';
      this._abortWithError(logs[errKey] || logs.noIntersection);
      return;
    }

    const nameA = domainEntity.name || item.name || 'Entidad 2';
    const firstName = this.firstTarget.entity?.name || this.firstTarget.item?.name || 'Entidad 1';

    const hydratedMutations = (solution.mutations || []).map((m) => {
      if (!m) return m;
      const sourceEntity = BaseEntity.fromItem(m.entity) || m.entity;
      const sourceItem = BaseEntity.toPaperItem(sourceEntity);
      const baseOpts = {
        paper: this.paper,
        layerManager: this.runtime.layerManager,
        layerId: sourceEntity?.layerId || sourceItem?.data?.layerId || DEFAULT_LAYER_ID,
        name: sourceEntity?.name || sourceItem?.name
      };
      if (m.kind === 'arcToCircle' && m.center && Number.isFinite(m.radius)) {
        const circleEntity = CircleEntity.create(m.center, m.radius, baseOpts);
        return { ...m, circleEntity };
      }
      if (m.kind === 'ellipticalArcToEllipse' && m.center && Number.isFinite(m.radiusX) && Number.isFinite(m.radiusY)) {
        const ellipseEntity = EllipseEntity.create(m.center, m.radiusX, m.radiusY, m.rotationAngle || 0, baseOpts);
        return { ...m, ellipseEntity };
      }
      return m;
    });

    this.clearPreviews();
    const cmd = new ConnectCommand(this.service, hydratedMutations);
    this.service.executeCommand(cmd);
    this.firstTarget = null;
    this.runtime.hud.clear();
    this.logTagged(logs.connected({ nameA: firstName, nameB: nameA }));
    this.completeTool();
  }

  _resolveMutationRubberStyle(mutation, baseStyle) {
    const targetItem = BaseEntity.toPaperItem(mutation?.entity);
    return resolveExtendPreviewStyle(baseStyle, targetItem, {
      propertyManager: this.service?.propertyManager || this.runtime?.propertyManager,
      layerManager: this.runtime.layerManager,
      defaultLayerId: DEFAULT_LAYER_ID
    });
  }

  _buildMutationRubberPath(mutation) {
    const p = this.paper;
    const segsSource = (Array.isArray(mutation.rubberSegments) && mutation.rubberSegments.length >= 2)
      ? mutation.rubberSegments
      : mutation.finalSegments;
    const arcSource = mutation.rubberArcState || mutation.finalArcState;

    if ((mutation.kind === 'path' || mutation.kind === 'bspline') && Array.isArray(segsSource) && segsSource.length >= 2) {
      return new p.Path({
        segments: segsSource.map((s) => new p.Segment(s.point.clone(), s.handleIn.clone(), s.handleOut.clone())),
        closed: Boolean(mutation.finalClosed),
        insert: false
      });
    }
    if (mutation.kind === 'arc' && arcSource) {
      const { center, radius, startAngle, endAngle, anticlockwise } = arcSource;
      const midAngle = ArcEntity.computeMidAngle(startAngle, endAngle, anticlockwise);
      const from = ArcEntity._pointOnCircle(center, radius, startAngle, p.Point);
      const through = ArcEntity._pointOnCircle(center, radius, midAngle, p.Point);
      const to = ArcEntity._pointOnCircle(center, radius, endAngle, p.Point);
      return new p.Path.Arc({ from, through, to, insert: false });
    }
    if (mutation.kind === 'ellipticalArc' && arcSource) {
      const { center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = arcSource;
      const segs = EllipticalArcEntity.buildEllipticalArcSegments(
        p, center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise
      );
      return new p.Path({ segments: segs, closed: false, insert: false });
    }
    if (mutation.kind === 'arcToCircle' && mutation.center && Number.isFinite(mutation.radius)) {
      return new p.Path.Circle({ center: mutation.center.clone(), radius: mutation.radius, insert: false });
    }
    if (mutation.kind === 'ellipticalArcToEllipse' && mutation.center && Number.isFinite(mutation.radiusX) && Number.isFinite(mutation.radiusY)) {
      const ell = new p.Path.Ellipse({
        center: mutation.center.clone(),
        radius: [mutation.radiusX, mutation.radiusY],
        insert: false
      });
      if (mutation.rotationAngle) ell.rotate(mutation.rotationAngle, mutation.center);
      return ell;
    }
    return null;
  }

  _appendMutationsToGroup(group, mutations, baseStyle, { isAlternative = false } = {}) {
    (mutations || []).forEach((m) => {
      if (!m || m.kind === 'intact') return;
      const style = this._resolveMutationRubberStyle(m, baseStyle);
      const opacity = isAlternative ? 0.5 : style.opacity;
      const previewPath = this._buildMutationRubberPath(m);

      if (previewPath) {
        if (!isAlternative && m.opKind === 'trim') {
          const origItem = BaseEntity.toPaperItem(m.entity);
          const baseWidth = Number(origItem?.strokeWidth) || style.strokeWidth || 1;
          const maskPath = previewPath.clone({ insert: false });
          maskPath.strokeColor = CAD_THEME.canvas.backgroundColor;
          maskPath.strokeWidth = baseWidth + 1.5;
          maskPath.dashArray = null;
          maskPath.opacity = 1;
          maskPath.guide = true;
          group.addChild(maskPath);
        }
        previewPath.strokeColor = style.color;
        previewPath.strokeWidth = style.strokeWidth;
        previewPath.dashArray = style.dashArray;
        previewPath.opacity = opacity;
        previewPath.guide = true;
        group.addChild(previewPath);
      }
    });
  }

  _renderPreviewForCandidate(candidateEntity, rawPoint) {
    this.clearPreviews();
    const prevCount = this.lastSolutionCount;
    if (!this.firstTarget || !candidateEntity || !rawPoint) return;

    const candItem = BaseEntity.toPaperItem(candidateEntity);
    if (!candItem) return;
    if (isClosedEntity(this.firstTarget.item) && isClosedEntity(candItem)) return;

    const hitPoint = this._resolveHitPointOnEntity(candItem, rawPoint);
    const solution = solveConnectOperation(this.paper, this.firstTarget, {
      entity: candidateEntity,
      item: candItem,
      hitPoint
    }, {
      activeIndex: this.activeSolutionIndex,
      allowExtend: this.allowExtend,
      allowTrim: this.allowTrim
    });
    if (!solution?.ok) {
      this.lastSolutionCount = 0;
      if (prevCount !== 0) this._announceStep();
      return;
    }

    this.lastSolutionCount = solution.total || 0;
    this.activeSolutionIndex = solution.activeIndex || 0;
    if (prevCount !== this.lastSolutionCount) {
      this._announceStep();
    }

    const hudLayer = this.getHudLayer();
    const style = this.resolvePreviewStyle();
    const p = this.paper;
    const zoom = p.view?.zoom || 1;
    const group = new p.Group({ guide: true, data: { isAuxiliary: true }, insert: false });

    if (this.showSolutions) {
      (solution.alternatives || []).forEach((alt) => {
        this._appendMutationsToGroup(group, alt.mutations, style, { isAlternative: true });
        if (alt.vertex) {
          const dot = new p.Path.Circle({
            center: alt.vertex.clone(),
            radius: 3.5 / zoom,
            strokeColor: style.color,
            strokeWidth: style.strokeWidth,
            opacity: 0.5,
            guide: true,
            insert: false,
            data: { isAuxiliary: true }
          });
          group.addChild(dot);
        }
      });
    }

    this._appendMutationsToGroup(group, solution.mutations, style, { isAlternative: false });

    hudLayer.addChild(group);
    this.previewGroup = group;
  }

  cycleSolution(direction = 1) {
    if (!this.firstTarget || this.lastSolutionCount <= 1 || !this.hoveredCandidate || !this.lastCursorPoint) {
      return false;
    }
    this.activeSolutionIndex = ((this.activeSolutionIndex + direction) % this.lastSolutionCount + this.lastSolutionCount) % this.lastSolutionCount;
    this.lastCycleCursorPoint = this.lastCursorPoint.clone();
    this._announceStep();
    this._renderPreviewForCandidate(this.hoveredCandidate, this.lastCursorPoint);
    this.paper.view.update();
    return true;
  }

  onMouseDown(event) {
    if (event?.event && event.event.button !== 0) return;
    if (!event?.point) return;

    const clickPt = event.point.clone();
    this.runtime.lastMousePoint = clickPt.clone();

    const picked = this.selectionHandler.pickSingleEntity(event, {
      onPicked: (chosenEntity) => {
        this._handleEntityPicked(chosenEntity, clickPt);
      }
    });

    if (!picked && !this.selectionHandler.isMenuOpen()) {
      const zoom = this.paper?.view?.zoom || 1;
      const anyHits = this.selectionHandler.selectionMenuHandler.getSortedHits(clickPt, 8 / zoom);
      if (anyHits.length > 0) {
        this._abortWithError(CAD_CATALOG.tools.connect.logs.invalidEntity);
      }
    }
  }

  onMouseMove(event) {
    if (!event?.point || this.selectionHandler.isMenuOpen()) return;
    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();
    this.runtime.hud.clear();
    this.runtime.hud.updateHUD(event.point);

    const zoom = this.paper?.view?.zoom || 1;
    this.selectionHandler.selectionMenuHandler.handleHover(event.point, zoom);

    if (this.firstTarget) {
      const hits = this.selectionHandler.selectionMenuHandler.getSortedHits(event.point, 8 / zoom);
      const validHit = hits.find((h) => this._isEntityAllowed(h?.entity));
      if (validHit?.entity) {
        const prevItem = BaseEntity.toPaperItem(this.hoveredCandidate);
        const nextItem = BaseEntity.toPaperItem(validHit.entity);
        const movedAfterTab = this.lastCycleCursorPoint &&
          event.point.getDistance(this.lastCycleCursorPoint) > (12 / zoom);

        if (prevItem !== nextItem || movedAfterTab) {
          this.activeSolutionIndex = 0;
          this.lastCycleCursorPoint = null;
          this.hoveredCandidate = validHit.entity;
        }
        this._renderPreviewForCandidate(validHit.entity, event.point);
      } else {
        this.hoveredCandidate = null;
        this.lastSolutionCount = 0;
        this.activeSolutionIndex = 0;
        this.lastCycleCursorPoint = null;
        this.clearPreviews();
      }
      this.paper.view.update();
    }
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape' && this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    if (key === 'Escape') {
      this._abortWithError(CAD_CATALOG.tools.connect.logs.cancelled);
      return true;
    }
    if (key === 'Tab') {
      if (event.preventDefault) event.preventDefault();
      return this.cycleSolution(event.shiftKey ? -1 : 1);
    }
    return super.onKeyDown(event);
  }

  onCommandInput(rawInput) {
    const optsMeta = CAD_CATALOG.tools.connect.options || {};
    const clean = String(rawInput || '').trim().toUpperCase();
    if (!clean) return false;

    const matchesOpt = (opt) => opt && (clean === opt.key.toUpperCase() || (opt.aliases || []).includes(clean));

    if (matchesOpt(optsMeta.extendOn) || matchesOpt(optsMeta.extendOff)) {
      this.toggleExtend();
      return true;
    }
    if (matchesOpt(optsMeta.trimOn) || matchesOpt(optsMeta.trimOff)) {
      this.toggleTrim();
      return true;
    }
    if (matchesOpt(optsMeta.showSolutionsOn) || matchesOpt(optsMeta.showSolutionsOff)) {
      this.toggleShowSolutions();
      return true;
    }
    if (matchesOpt(optsMeta.nextSolution)) {
      this.cycleSolution(1);
      return true;
    }
    return false;
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();
    if (this.selectionHandler.isMenuOpen()) {
      this.selectionHandler.closeMenu();
      return true;
    }
    this._abortWithError(CAD_CATALOG.tools.connect.logs.cancelled);
    return true;
  }

  cancel() {
    this.selectionHandler.reset();
    this.clearPreviews();
    this.firstTarget = null;
    this.activeSolutionIndex = 0;
    this.lastSolutionCount = 0;
    this.hoveredCandidate = null;
    this.lastCursorPoint = null;
    this.lastCycleCursorPoint = null;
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
