/**
 * tools/point/DivisionSelectionHandler.js - Selección por clic/recuadro y marcadores de inicio para División
 */

import { CAD_CATALOG, normalizeCommandKey } from '../../../config/cadCatalog.js';
import { CommandSelectionHandler } from '../../select/CommandSelectionHandler.js';
import { DivideCommand } from '../../../services/commands/cadCommands.js';
import { CommandInputParser } from '../../../services/input/CommandInputParser.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import { DivisionStartPointMarker } from './DivisionStartPointMarker.js';

export class DivisionSelectionHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this._activeSetStepFn = null;

    this.selectionPhase = new CommandSelectionHandler(cadService, cadRuntime, {
      commandLabel: CAD_CATALOG.tools.divide?.displayName || 'DIVIDIR',
      entitiesOnly: true,
      entityFilter: (ent) => this.isEntitySelectable(ent),
      setPrompt: () => this._onSelectionChanged(),
      onRefresh: () => this._refreshSelectionView()
    });

    this.step = 'select';
    this.divisionMode = 'count'; // 'count' | 'distance'
    this.divisionCount = null;
    this.divisionDistance = null;
    this.lastDivisionCount = null;
    this.lastDivisionDistance = null;

    this.targetEntities = [];
    this.startPointMarkers = new DivisionStartPointMarker({
      cadService: cadService,
      cadRuntime: cadRuntime,
      getPaper: () => this._getPaper(),
      getTargets: () => this.getTargets()
    });
  }

  get customStartPoints() {
    return this.startPointMarkers.customStartPoints;
  }

  get startPointMarkersGroup() {
    return this.startPointMarkers.startPointMarkersGroup;
  }

  _refreshSelectionView() {
    this.runtime.selectionRenderer?.renderBezierHandles?.();
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    const p = this.runtime?.paper;
    if (p?.view) p.view.update();
  }

  _onSelectionChanged() {
    this._clearEditStateAndSync();
    const count = this.syncTargetsCache().length;
    if (this.step === 'select' && this._activeSetStepFn) {
      const prompts = CAD_CATALOG.tools.divide?.prompts;
      const msg = count > 0 ? prompts?.selectedCount?.(count) : prompts?.select;
      this._activeSetStepFn(msg, { options: this.getStepOptions() });
    }
  }

  bindStepCallback(setStepFn) {
    this._activeSetStepFn = typeof setStepFn === 'function' ? setStepFn : null;
  }

  isMenuOpen() {
    return this.selectionPhase.isMenuOpen();
  }

  closeMenu() {
    this.selectionPhase.closeMenu();
  }

  onMouseDown(event, setStepFn = null) {
    if (setStepFn) this.bindStepCallback(setStepFn);
    this.selectionPhase.onMouseDown(event);
  }

  onMouseMove(event) {
    this.selectionPhase.onMouseMove(event);
  }

  onMouseDrag(event) {
    this.selectionPhase.onMouseDrag(event);
  }

  onMouseUp(event, setStepFn = null) {
    if (setStepFn) this.bindStepCallback(setStepFn);
    this.selectionPhase.onMouseUp(event);
  }

  onKeyDown(event, { onConfirm } = {}) {
    return this.selectionPhase.onKeyDown(event, { onConfirm });
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.unwrap(entityOrItem);
  }

  _isSelected(paperItem) {
    const targetItem = this._resolvePaperItem(paperItem);
    if (!targetItem) return false;
    return (this.service.selectedEntities || []).some(
      (entry) => this._resolvePaperItem(entry) === targetItem
    );
  }

  _getPaper() {
    const p = this.runtime?.paper;
    if (!p) {
      throw new Error('DivisionSelectionHandler requiere una instancia válida de Paper.js.');
    }
    return p;
  }

  _getCurrentOptions() {
    const opts = CAD_CATALOG.tools.divide?.options;
    if (!opts) return [];
    return [this.divisionMode === 'distance' ? opts.modeDistance : opts.modeCount];
  }

  getStepOptions() {
    const opts = CAD_CATALOG.tools.divide?.options;
    if (!opts) return [];
    return [this.divisionMode === 'distance' ? opts.modeDistance : opts.modeCount];
  }

  setDivisionMode(newMode, setStepFn = null) {
    const targetMode = newMode === 'distance' ? 'distance' : 'count';
    if (this.divisionMode === targetMode) return;

    this.divisionMode = targetMode;
    const modeLabel = targetMode === 'distance' ? 'Distancia' : 'Cantidad';
    const logMsg = CAD_CATALOG.tools.divide?.logs?.modeChanged?.({ modeLabel })
      || `Modo de división: ${modeLabel}`;
    this._logTagged(logMsg);

    if (this.step === 'select') {
      const count = this.getTargets().length;
      const prompts = CAD_CATALOG.tools.divide?.prompts;
      const msg = count > 0
        ? prompts?.selectedCount?.(count)
        : prompts?.select;
      setStepFn?.(msg, { options: this.getStepOptions() });
    } else if (this.step === 'input') {
      this._promptDivisionValue(setStepFn);
    } else if (this.step === 'start_point' && targetMode === 'count') {
      const preservedTargets = this.getTargets();
      this.startPointMarkers.reset();
      preservedTargets.forEach((ent) => {
        if (!this._isSelected(ent)) {
          this.service.selectEntity(ent, true);
        }
      });
      this.step = 'input';
      this._promptDivisionValue(setStepFn);
    }
  }

  toggleDivisionMode(setStepFn = null) {
    const nextMode = this.divisionMode === 'count' ? 'distance' : 'count';
    this.setDivisionMode(nextMode, setStepFn);
  }

  _logTagged(msg) {
    const displayName = CAD_CATALOG.tools.divide?.displayName || 'DIVIDIR';
    const tag = `[${normalizeCommandKey(displayName)}]`;
    this.runtime.consoleManager?.logSystem(`${tag} ${msg}`);
  }

  _formatDefault() {
    if (this.divisionMode === 'count' && this.lastDivisionCount >= 2) {
      return String(this.lastDivisionCount);
    }
    if (this.divisionMode === 'distance' && this.lastDivisionDistance > 0) {
      return String(Number(this.lastDivisionDistance.toFixed(4)));
    }
    return null;
  }

  _clearEditStateAndSync() {
    const exited = this.service.selectionManager?.exitEditMode?.();
    if (!exited) {
      this.service.editingEntities = [];
      this.service.deselectAllSegments();
      this.service.deselectAllHandles?.();
      this.runtime.selectionRenderer?.renderBezierHandles?.();
      this.runtime.selectionRenderer?.updateEntitiesStroke?.();
    }
  }

  _promptDivisionValue(setStepFn) {
    const prompts = CAD_CATALOG.tools.divide?.prompts;
    const instruction = this.divisionMode === 'distance'
      ? (prompts?.inputDistance || 'Especifique la distancia de división')
      : (prompts?.inputCount || 'Especifique el número de segmentos');

    setStepFn?.(instruction, {
      defaultValue: this._formatDefault(),
      options: this.getStepOptions()
    });
    this.runtime.consoleManager?.focusInput?.();
  }

  repromptDivisionValue(setStepFn) {
    if (this.step !== 'input') return false;

    const logs = CAD_CATALOG.tools.divide?.logs;
    const msg = this.divisionMode === 'distance'
      ? (logs?.needDistance || 'Debe especificar una distancia de división válida.')
      : (logs?.needCount || 'Debe especificar un número de segmentos válido (mínimo 2).');

    this._logTagged(msg);
    this._promptDivisionValue(setStepFn);
    return true;
  }

  askForDivisionValue(setStepFn) {
    this.selectionPhase.reset();
    const p = this._getPaper();
    const count = this.syncTargetsCache().length;
    this.step = 'input';

    this._clearEditStateAndSync();
    if (p.view) p.view.update();

    const summaryMsg = CAD_CATALOG.tools.divide?.prompts?.selectedSummary?.(count)
      || `Objetivos seleccionados: ${count}.`;
    this._logTagged(summaryMsg);

    this._promptDivisionValue(setStepFn);
  }

  acceptDefaultValue(setStepFn, exitToSelectFn) {
    if (this.step !== 'input' || this.getTargets().length === 0) return false;
    const defaultStr = this._formatDefault();
    if (!defaultStr) return false;

    this.runtime.consoleManager?.logStepInput?.(defaultStr);
    this.handleCommandInput(defaultStr, setStepFn, exitToSelectFn);
    return true;
  }

  handleCommandInput(input, setStepFn, exitToSelectFn) {
    const p = this._getPaper();
    const opts = CAD_CATALOG.tools.divide?.options;
    const parsed = CommandInputParser.parse(input, {
      options: this.getStepOptions(),
      paper: p
    });

    const isModeOption = parsed.type === 'OPTION' && (
      parsed.key === opts?.modeDistance?.key ||
      parsed.key === opts?.modeCount?.key
    );

    if (isModeOption) {
      this.toggleDivisionMode(setStepFn);
      return true;
    }

    if (this.divisionMode === 'distance' && this.step === 'start_point') {
      this.executeDivision(exitToSelectFn);
      return true;
    }

    if (this.step === 'select') {
      if (parsed.type === 'ACCEPT_DEFAULT' && this.getTargets().length > 0) {
        this.askForDivisionValue(setStepFn);
        return true;
      }
      return false;
    }

    if (this.step !== 'input' || this.getTargets().length === 0) return false;

    if (parsed.type === 'ACCEPT_DEFAULT') {
      if (!this.acceptDefaultValue(setStepFn, exitToSelectFn)) {
        this._promptDivisionValue(setStepFn);
      }
      return true;
    }

    const meta = CAD_CATALOG.tools.divide;

    if (this.divisionMode === 'count') {
      const count = parsed.type === 'NUMBER' ? Math.floor(parsed.value) : NaN;
      if (Number.isNaN(count) || count < 2) {
        this._logTagged(meta?.logs?.invalidCount || 'El número de segmentos debe ser mayor o igual a 2.');
        this._promptDivisionValue(setStepFn);
        return true;
      }
      this.divisionCount = count;
      this.lastDivisionCount = count;
      this.executeDivision(exitToSelectFn);
      return true;
    }

    if (this.divisionMode === 'distance') {
      const dist = parsed.type === 'NUMBER' ? parsed.value : NaN;
      if (Number.isNaN(dist) || dist <= 0) {
        this._logTagged(meta?.logs?.invalidDistance || 'La distancia de división debe ser mayor que 0.');
        this._promptDivisionValue(setStepFn);
        return true;
      }
      this.divisionDistance = dist;
      this.lastDivisionDistance = dist;
      this.beginStartPointStep();
      setStepFn?.(
        meta?.prompts?.startPoint || 'Haga clic en una entidad para cambiar su punto de inicio, o presione Enter / clic derecho para ejecutar',
        { options: this.getStepOptions() }
      );
      return true;
    }

    return false;
  }

  executeDivision(exitToSelectFn) {
    const isCount = this.divisionMode === 'count';
    const val = isCount ? this.divisionCount : this.divisionDistance;
    const allCreatedPoints = [];

    this.getTargets().forEach((entity) => {
      const created = isCount && val >= 2
        ? this.service.divideEntityByCount(entity, val, null, null)
        : !isCount && val > 0
          ? this.service.divideEntityByDistance(entity, val, null, null, this.customStartPoints.get(entity))
          : [];

      (created || []).forEach((ptEnt) => {
        if (!ptEnt) return;
        ptEnt.data = ptEnt.data || {};
        const ptName = this.runtime.generateNextEntityName?.('Punto') || 'Punto';
        ptEnt.name = ptName;
        ptEnt.data.name = ptName;
        this.runtime.propertyManager?.applyDefaultSettings(ptEnt);
        allCreatedPoints.push(ptEnt);
      });
    });

    if (allCreatedPoints.length > 0) {
      this.service.executeCommand(new DivideCommand(this.service, allCreatedPoints));
      exitToSelectFn?.('completed');
      return;
    }

    exitToSelectFn?.('cancelled');
  }

  isEntitySelectable(entity) {
    const item = this._resolvePaperItem(entity);
    if (!item || item.data?.isPointEntity || item.visible === false) {
      return false;
    }
    if (typeof this.runtime.layerManager?.isEntityInteractive === 'function') {
      return this.runtime.layerManager.isEntityInteractive(item);
    }

    // TODO(sistémico): Delegar consulta de visibilidad/bloqueo exclusivamente en LayerManager.
    const layerId = String(item.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    if (layer && (layer.locked || layer.visible === false)) {
      return false;
    }

    return true;
  }

  getTargets() {
    if (this.step === 'start_point') {
      return (this.targetEntities || []).filter(
        (ent) => ent && ent.parent && this.isEntitySelectable(ent)
      );
    }
    return this.syncTargetsCache();
  }

  beginStartPointStep() {
    this.syncTargetsCache();
    this.step = 'start_point';
    this.customStartPoints.clear();
    this.service.deselectAllEntities();
    this._clearEditStateAndSync();
    this.renderStartPointMarkers();
  }

  syncTargetsCache() {
    this.targetEntities = (this.service.selectedEntities || [])
      .map((rawEnt) => this._resolvePaperItem(rawEnt))
      .filter((ent) => this.isEntitySelectable(ent));
    return this.targetEntities;
  }

  renderStartPointMarkers() {
    this.startPointMarkers.render();
  }

  clearStartPointMarkers() {
    this.startPointMarkers.clear();
  }

  resolveStartPointSnap(mousePoint, renderMarker = false) {
    return this.startPointMarkers.resolveSnap(mousePoint, renderMarker);
  }

  selectStartPointAt(mousePoint) {
    return this.startPointMarkers.selectAt(mousePoint);
  }

  reset() {
    this.selectionPhase.reset();
    this.startPointMarkers.reset();
    this.targetEntities = [];
    this.step = 'select';
    this.divisionCount = null;
    this.divisionDistance = null;
  }
}