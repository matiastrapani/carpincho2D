/**
 * tools/transform/CopyTool.js - Herramienta Copiar con bucle continuo y vista previa en hudLayer
 */

import { BaseTransformTool } from './BaseTransformTool.js';
import { SegmentChainCloner } from './SegmentChainCloner.js';
import { CopyEntitiesCommand } from '../../services/commands/BatchTransformCommands.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { ImageGripHelper } from '../../entities/ImageGripHelper.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class CopyTool extends BaseTransformTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, 'copy', { allowSubElements: true });
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, this.selectionPhase);
    this.sourceEntities = [];
    this.sourceSegmentChains = [];
    this.previewItems = [];
    this.copiesPlacedCount = 0;
  }

  _getCurrentOptions() {
    const { options } = CAD_CATALOG.tools.copy;
    if (this.phase === 'PICK_DEST_POINT') {
      const list = [{ ...options.undo, active: false }];
      if (this.copiesPlacedCount > 0) {
        list.push({ ...options.finish, active: false });
      }
      return list;
    }
    return [];
  }

  _announceStep() {
    const { prompts } = CAD_CATALOG.tools.copy;
    const options = this._getCurrentOptions();
    if (this.phase === 'SELECT_OBJECTS') {
      this.setStep(prompts.select, { options });
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.setStep(prompts.basePoint, { options });
      return;
    }
    this.setStep(prompts.destPoint, { options });
  }

  onActivate() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.sourceEntities = [];
    this.sourceSegmentChains = [];
    this.basePoint = null;
    this.lastCursorPoint = null;
    this.copiesPlacedCount = 0;
    this._clearDragHold();

    const plan = this.chainCloner.extractSelectionPlan();
    if (plan.entities.length > 0 || plan.segmentChains.length > 0) {
      this._enterBasePointPhase(plan);
    } else if (plan.looseCount > 0) {
      const { logs } = CAD_CATALOG.tools.copy;
      this.logTagged(logs.onlyLooseSubElements || 'No es posible copiar nodos o tiradores sueltos; seleccione entidades o segmentos.');
      this.completeTool();
    } else {
      this.phase = 'SELECT_OBJECTS';
      this.refreshCursorMode();
      this.selectionPhase.refreshSelectionVisuals();
    }
  }

  _hasValidSelection() {
    const plan = this.chainCloner.extractSelectionPlan();
    return plan.entities.length > 0 || plan.segmentChains.length > 0;
  }

  _getSelectionSummary(plan = null) {
    const activePlan = plan || this.chainCloner.extractSelectionPlan();
    const entCount = activePlan.entities.length;
    const segCount = activePlan.segmentChains.reduce((acc, ch) => acc + ch.curveCount, 0);
    const parts = [];

    if (entCount === 1) {
      parts.push(activePlan.entities[0]?.name || activePlan.entities[0]?.data?.name || '1 entidad');
    } else if (entCount > 1) {
      parts.push(`${entCount} entidades`);
    }

    if (segCount === 1) {
      parts.push('1 segmento');
    } else if (segCount > 1) {
      parts.push(`${segCount} segmentos`);
    }

    return parts.length > 0 ? parts.join(', ') : '1 entidad';
  }

  _enterBasePointPhase(precomputedPlan = null) {
    const { logs } = CAD_CATALOG.tools.copy;
    const plan = precomputedPlan || this.chainCloner.extractSelectionPlan();

    if (plan.entities.length === 0 && plan.segmentChains.length === 0) {
      if (plan.looseCount > 0) {
        this.logTagged(logs.onlyLooseSubElements || 'No es posible copiar nodos o tiradores sueltos; seleccione entidades o segmentos.');
        this.completeTool();
      } else {
        this.logTagged(logs.needSelection);
      }
      return false;
    }

    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.phase = 'PICK_BASE_POINT';
    this.basePoint = null;
    this.refreshCursorMode();
    this._refreshView();

    const summary = this._getSelectionSummary(plan);
    const emitInsideGroup = () => {
      const cm = this.runtime?.consoleManager;
      if (cm && !cm.hasActiveCommandGroup?.()) {
        cm.beginCommandGroup();
      }
      this.logTagged(summary);
      if (plan.looseCount > 0) {
        const warnMsg = typeof logs.ignoredLooseSubElements === 'function'
          ? logs.ignoredLooseSubElements({ count: plan.looseCount })
          : `${plan.looseCount} nodo(s)/tirador(es) suelto(s) ignorado(s) en la copia.`;
        this.logTagged(warnMsg);
      }
      this._announceStep();
    };

    if (this.runtime?.isChangingTool) {
      queueMicrotask(emitInsideGroup);
    } else {
      emitInsideGroup();
    }
    return true;
  }

  _captureSourceEntities() {
    const plan = this.chainCloner.extractSelectionPlan();
    this.sourceEntities = plan.entities;
    this.sourceSegmentChains = plan.segmentChains;
    return plan;
  }

  _cloneEntityDetached(sourceEnt, newName = null) {
    const domain = this.service._resolveDomainEntity(sourceEnt);
    const isDomainWrapper = Boolean(domain && domain.paperItem && typeof domain.clone === 'function');
    if (isDomainWrapper) {
      const cloned = domain.clone();
      if (cloned && newName) {
        cloned.name = newName;
        if (cloned.paperItem) {
          cloned.paperItem.name = newName;
          if (!cloned.paperItem.data) cloned.paperItem.data = {};
          cloned.paperItem.data.name = newName;
        }
      }
      return cloned;
    }

    const paperItem = sourceEnt?.paperItem || sourceEnt;
    if (!paperItem || typeof paperItem.clone !== 'function') return null;
    const clonedItem = paperItem.clone(false);
    clonedItem.remove();
    if (clonedItem.data) {
      delete clonedItem.data.entity;
      if (
        clonedItem.data.isImageEntity ||
        clonedItem.data.controller instanceof ImageGripHelper ||
        (this.paper?.Raster && clonedItem instanceof this.paper.Raster)
      ) {
        clonedItem.data.controller = new ImageGripHelper(clonedItem, this.runtime?.layerManager);
      }
    }
    if (newName) {
      clonedItem.name = newName;
      if (!clonedItem.data) clonedItem.data = {};
      clonedItem.data.name = newName;
    }
    return clonedItem;
  }

  _buildPreviewGhosts() {
    this._clearPreviewGhosts();
    const hudLayer = this.getHudLayer();
    if (!hudLayer || (this.sourceEntities.length === 0 && this.sourceSegmentChains.length === 0)) return;

    const entityGhosts = this.sourceEntities
      .map((src) => {
        const rawItem = src?.paperItem || src;
        if (!rawItem || typeof rawItem.clone !== 'function') return null;
        const ghost = rawItem.clone(false);
        ghost.guide = true;
        ghost.selected = false;

        if (rawItem.data?.origStrokeColor && ghost.strokeColor) {
          ghost.strokeColor = rawItem.data.origStrokeColor;
        }
        if (rawItem.data?.origFillColor && ghost.fillColor) {
          ghost.fillColor = rawItem.data.origFillColor;
        }
        if (rawItem.data?.origStrokeWidth !== undefined && ghost.strokeWidth !== undefined) {
          ghost.strokeWidth = rawItem.data.origStrokeWidth;
        }
        if (rawItem.data?.origDashArray !== undefined && ghost.dashArray !== undefined) {
          ghost.dashArray = Array.isArray(rawItem.data.origDashArray) ? [...rawItem.data.origDashArray] : rawItem.data.origDashArray;
        }

        ghost.data = { isAuxiliary: true };
        hudLayer.addChild(ghost);
        return { ghost, originPos: rawItem.position.clone() };
      })
      .filter(Boolean);

    const segmentGhosts = this.sourceSegmentChains
      .map((chain) => {
        const proto = this.chainCloner.createEntityFromSegmentChain(chain);
        const ghost = proto?.paperItem || proto;
        if (!ghost) return null;
        ghost.guide = true;
        ghost.selected = false;
        ghost.data = { isAuxiliary: true };
        hudLayer.addChild(ghost);
        return { ghost, originPos: ghost.position.clone() };
      })
      .filter(Boolean);

    this.previewItems = [...entityGhosts, ...segmentGhosts];
  }

  _clearPreviewGhosts() {
    this.previewItems.forEach(({ ghost }) => ghost?.remove?.());
    this.previewItems = [];
  }

  _clearVisualGuides() {
    this._clearPreviewGhosts();
    super._clearVisualGuides();
  }

  _beginCopyFromBasePoint(pt, nativeEvent = null) {
    this._captureSourceEntities();
    if (this.sourceEntities.length === 0 && this.sourceSegmentChains.length === 0) return;

    this.basePoint = pt.clone();
    this.copiesPlacedCount = 0;
    this._beginDragHold(nativeEvent);
    this._buildPreviewGhosts();

    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(this.basePoint);
    }

    this.phase = 'PICK_DEST_POINT';
    this._announceStep();
  }

  _previewCopyAt(rawPoint, isShift = false) {
    if (!rawPoint || !this.basePoint) return;
    const destPoint = this._resolveCopyTargetPoint(rawPoint, isShift, { updateHud: true });
    const delta = destPoint.subtract(this.basePoint);

    this.previewItems.forEach(({ ghost, originPos }) => {
      ghost.position = originPos.add(delta);
    });

    if (typeof this.runtime.renderPivotMarker === 'function') {
      this.runtime.renderPivotMarker(destPoint);
    }

    this.paper?.view?.update?.();
  }

  _resolveCopyTargetPoint(rawPoint, isShift = false, { updateHud = true } = {}) {
    const resolved = this.runtime.resolveConstrainedPoint(rawPoint, {
      fromPoint: this.basePoint,
      isShift
    });
    const pt = resolved || rawPoint;
    if (updateHud && this.basePoint && pt) {
      const rbColor = this.runtime.hud?.resolveSelectionRubberBandColor?.();
      this.runtime.hud?.updateHUD?.(pt);
      this.runtime.hud?.updateDragRubberBand?.(this.basePoint, pt, { color: rbColor });
      this.runtime.hud?.updateFeedbackLabels?.(this.basePoint, pt, { color: rbColor });
    }
    return pt;
  }

  _buildUniqueCloneName(baseName) {
    const cleanBase = String(baseName || 'Entidad').replace(/\s+\d+$/, '').trim() || 'Entidad';
    return this.runtime.generateNextEntityName(cleanBase);
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _logCopiedResult({ count, dx, dy, distance }) {
    const cm = this.runtime?.consoleManager;
    const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);
    if (!cm?.logInteractive || !esc) {
      this.logTagged(CAD_CATALOG.tools.copy.logs.copied({ count, dx, dy, distance }));
      return;
    }
    const tag = this.getCommandTag();
    const prefix = `${count === 1 ? '1 copia creada' : `${count} copias creadas`}: `;
    const metricsStr = `ΔX = ${dx}, ΔY = ${dy}, Distancia = ${distance}`;
    const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(tag ? `${tag} ${prefix}` : prefix)}</span>`;
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(metricsStr)}</span>`;
    cm.logInteractive(`${prefixHtml}${valueHtml}`);
  }

  _commitCopyAt(rawPoint, isShift = false, { snap = true } = {}) {
    if (!rawPoint || !this.basePoint) return;

    const destPoint = snap
      ? this._resolveCopyTargetPoint(rawPoint, isShift, { updateHud: false })
      : rawPoint;
    const delta = destPoint.subtract(this.basePoint);

    const translateClone = (cloned) => {
      if (cloned instanceof BaseEntity) {
        cloned.moveBy(delta);
      } else if (typeof cloned.translate === 'function') {
        cloned.translate(delta);
      } else if (cloned.position) {
        cloned.position = cloned.position.add(delta);
      }
    };

    const entityClones = [];
    this.sourceEntities.forEach((src) => {
      const srcName = src?.name || src?.data?.name || 'Entidad';
      const nextName = this.runtime.generateCopyEntityName(srcName);
      const cloned = this._cloneEntityDetached(src, nextName);
      if (!cloned) return;
      translateClone(cloned);
      entityClones.push(cloned);
    });

    const segmentClones = [];
    this.sourceSegmentChains.forEach((chain) => {
      const nextName = this.runtime.generateCopyEntityName(chain.baseName);
      const created = this.chainCloner.createEntityFromSegmentChain(chain, nextName);
      if (!created) return;
      translateClone(created);
      segmentClones.push(created);
    });

    const createdClones = [...entityClones, ...segmentClones];
    if (createdClones.length === 0) return;

    const cmd = new CopyEntitiesCommand(this.service, createdClones, {
      tag: 'COPIAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);
    this.copiesPlacedCount += 1;

    const metrics = this.computeSegmentMetrics(this.basePoint, destPoint) || {};
    const rawDist = metrics.length ?? this.basePoint.getDistance(destPoint);

    this._logCopiedResult({
      count: createdClones.length,
      dx: this._formatHighPrecision(metrics.dx),
      dy: this._formatHighPrecision(metrics.dy),
      distance: this._formatHighPrecision(rawDist)
    });

    this._announceStep();
    this._previewCopyAt(this.lastCursorPoint || destPoint, Boolean(this.runtime.isShiftPressed));
  }

  onUndo() {
    if (this.phase === 'PICK_DEST_POINT') {
      if (this.copiesPlacedCount > 0 && this.service.history?.canUndo?.()) {
        this.service.undo({ silentLog: true });
        this.copiesPlacedCount -= 1;
        this.logTagged(CAD_CATALOG.tools.copy.logs.undoCopy);
        this._announceStep();
        return true;
      }
      this._clearVisualGuides();
      this.logTagged(CAD_CATALOG.tools.copy.logs.undoBasePoint);
      this._enterBasePointPhase();
      return true;
    }
    return false;
  }

  onConfirmDefault() {
    const { logs } = CAD_CATALOG.tools.copy;
    if (this.phase === 'SELECT_OBJECTS') {
      this._enterBasePointPhase();
      return;
    }
    if (this.phase === 'PICK_BASE_POINT') {
      this.logTagged(logs.needBasePoint);
      return;
    }
    if (this.phase === 'PICK_DEST_POINT') {
      this._finishCopySession();
    }
  }

  _finishCopySession() {
    this._clearVisualGuides();
    this.sourceEntities = [];
    this.sourceSegmentChains = [];
    this.basePoint = null;
    this.copiesPlacedCount = 0;
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
    this.completeTool();
  }

  onCommandInput(rawInput) {
    const { options, logs } = CAD_CATALOG.tools.copy;
    const isDestPhase = this.phase === 'PICK_DEST_POINT' && Boolean(this.basePoint);
    const needStartMsg = this.phase === 'SELECT_OBJECTS' ? logs.needSelection : logs.needBasePoint;

    const { handled, parsed } = this._parsePointInput(rawInput, {
      options: this._getCurrentOptions(),
      referencePoint: isDestPhase ? this.basePoint : null,
      direction: () => this._getCursorDirection(),
      numberAsDistance: !isDestPhase,
      logs: {
        needStart: needStartMsg,
        invalidDistance: logs.invalidDistance,
        needDirection: logs.needDirection
      }
    });
    if (handled) return true;

    if (parsed.type === 'OPTION') {
      if (this._isOption(parsed, options.undo)) {
        this.onUndo();
      } else if (this._isOption(parsed, options.finish)) {
        this._finishCopySession();
      }
      return true;
    }

    if (parsed.type === 'NUMBER' && isDestPhase) {
      if (Number.isNaN(parsed.value)) {
        this.logTagged(logs.invalidDistance || 'La distancia debe ser un número válido.');
        return true;
      }
      if (Math.abs(parsed.value) < 1e-9) {
        this._commitCopyAt(this.basePoint.clone(), false, { snap: false });
        return true;
      }
      const dir = this._getCursorDirection();
      if (!dir || dir.length < 0.001) {
        this.logTagged(logs.needDirection || 'Mueva el cursor para indicar una dirección.');
        return true;
      }
      const targetPt = this.basePoint.add(dir.normalize().multiply(parsed.value));
      this._commitCopyAt(targetPt, false, { snap: false });
      return true;
    }

    if (parsed.type === 'POINT') {
      if (this.phase === 'SELECT_OBJECTS') {
        this.logTagged(logs.needSelection);
      } else if (this.phase === 'PICK_BASE_POINT') {
        this._beginCopyFromBasePoint(parsed.point);
      } else if (this.phase === 'PICK_DEST_POINT') {
        this._commitCopyAt(parsed.point, false, { snap: false });
      }
      return true;
    }

    return false;
  }

  onMouseDown(event) {
    if (!event || (event.event && (event.event.button === 2 || event.event.which === 3 || event.event.button !== 0))) {
      return;
    }

    if (event.point) {
      this.lastCursorPoint = event.point.clone();
      this.runtime.lastMousePoint = event.point.clone();
    }

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDown(event);
      return;
    }

    if (this.phase === 'PICK_BASE_POINT') {
      const pickedBase = this._resolveBaseOsnapPoint(event.point);
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pickedBase));
      this._beginCopyFromBasePoint(pickedBase, event.event || null);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint) {
      this._clearDragHold();
      const isShift = Boolean(event.event?.shiftKey);
      const destPt = this._resolveCopyTargetPoint(event.point, isShift, { updateHud: false });
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
      this._commitCopyAt(destPt, isShift, { snap: false });
    }
  }

  onMouseMove(event) {
    if (!event?.point) return;

    this.lastCursorPoint = event.point.clone();
    this.runtime.lastMousePoint = event.point.clone();

    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseMove(event);
      return;
    }

    if (this.phase === 'PICK_BASE_POINT') {
      this._resolveBaseOsnapPoint(event.point);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint) {
      const isShift = Boolean(event.event?.shiftKey);
      this._previewCopyAt(event.point, isShift);
    }
  }

  onMouseDrag(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseDrag(event);
      return;
    }
    this.onMouseMove(event);
  }

  onMouseUp(event) {
    if (this.phase === 'SELECT_OBJECTS') {
      this.selectionPhase.onMouseUp(event);
      return;
    }

    if (this.phase === 'PICK_DEST_POINT' && this.basePoint && this._dragHoldTime) {
      const nativeEvt = event?.event;
      const isHoldDrag = this._consumeDragHold(nativeEvt);

      if (isHoldDrag) {
        const targetPoint = event?.point || this.runtime?.lastMousePoint;
        const isShift = Boolean(nativeEvt?.shiftKey);
        const destPt = this._resolveCopyTargetPoint(targetPoint, isShift, { updateHud: false });
        this.runtime.consoleManager?.logStepInput?.(this.formatCoords(destPt));
        this._commitCopyAt(destPt, isShift, { snap: false });
      }
    }
  }

  onContextMenu(event) {
    if (this.phase === 'PICK_DEST_POINT' && this.copiesPlacedCount > 0) {
      if (event?.preventDefault) event.preventDefault();
      if (event?.event?.preventDefault) event.event.preventDefault();
      this._finishCopySession();
      return true;
    }
    return super.onContextMenu(event);
  }

  cancel() {
    this._clearVisualGuides();
    this.selectionPhase.reset();
    this.sourceEntities = [];
    this.sourceSegmentChains = [];
    this.basePoint = null;
    this.copiesPlacedCount = 0;
    this._clearDragHold();
    this.phase = 'SELECT_OBJECTS';
    this._refreshView();
  }
}
