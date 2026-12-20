/**
 * tools/select/RectCornerRadiusConsoleSession.js
 * Gestión polimórfica de selección persistente de tiradores de radio de vértice
 * y entrada numérica por consola.
 */

import { TransformEntityCommand } from '../../../services/commands/cadCommands.js';
import { RectangleEntity } from '../../../entities/RectangleEntity.js';
import { RectangleGeometryHelper } from '../../../entities/RectangleGeometryHelper.js';

export class RectCornerRadiusConsoleSession {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this._selected = []; // [{ entity, cornerIndex: number }]
  }

  get items() {
    this._pruneInvalid();
    return this._selected;
  }

  get count() {
    return this.items.length;
  }

  hasSelection() {
    return this.count > 0;
  }

  isSelected(entity, cornerIndex) {
    if (!entity || !Number.isInteger(cornerIndex)) return false;
    return this.items.some((e) => e.entity === entity && e.cornerIndex === cornerIndex);
  }

  getSelectedCornersForEntity(entity) {
    if (!entity) return [];
    return this.items
      .filter((e) => e.entity === entity)
      .map((e) => e.cornerIndex);
  }

  _pruneInvalid() {
    if (this._selected.length === 0) return;
    const editing = this.service?.editingEntities || [];
    this._selected = this._selected.filter(
      (e) => e?.entity && e.entity.paperItem?.parent && editing.includes(e.entity)
    );
  }

  _getVertexCount(entity) {
    if (Array.isArray(entity?.corners)) return entity.corners.length;
    if (Array.isArray(entity?.paperItem?.segments)) return entity.paperItem.segments.length;
    return 4;
  }

  select(entity, cornerIndex, { toggle = false, additive = false, selectAllOnEntity = false } = {}) {
    if (!entity || typeof entity.getCornerRadiusGrips !== 'function' || !Number.isInteger(cornerIndex)) return;
    const total = this._getVertexCount(entity);
    const idx = ((cornerIndex % total) + total) % total;
    this._pruneInvalid();

    if (selectAllOnEntity) {
      this.selectAllCornersOfRect(entity);
      return;
    }

    const existingPos = this._selected.findIndex((e) => e.entity === entity && e.cornerIndex === idx);

    if (toggle) {
      if (existingPos >= 0) {
        this._selected.splice(existingPos, 1);
      } else {
        this._selected.push({ entity, cornerIndex: idx });
      }
    } else if (additive) {
      if (existingPos < 0) {
        this._selected.push({ entity, cornerIndex: idx });
      }
    } else {
      this._selected = [{ entity, cornerIndex: idx }];
    }

    if (this._selected.length > 0) {
      this._clearControlPointsSelection();
    }
    this._syncPromptAndView();
  }

  selectMultiple(entries = [], { additive = false } = {}) {
    this._pruneInvalid();
    const base = additive ? [...this._selected] : [];
    const seen = new Set(base.map((e) => `${e.entity?.id}:${e.cornerIndex}`));

    (entries || []).forEach(({ entity, cornerIndex }) => {
      if (!entity || typeof entity.getCornerRadiusGrips !== 'function' || !Number.isInteger(cornerIndex)) return;
      const key = `${entity.id}:${cornerIndex}`;
      if (!seen.has(key)) {
        seen.add(key);
        base.push({ entity, cornerIndex });
      }
    });

    this._selected = base;
    if (this._selected.length > 0) {
      this._clearControlPointsSelection();
    }
    this._syncPromptAndView();
  }

  selectAllCornersOfRect(entity) {
    if (!entity || typeof entity.getCornerRadiusGrips !== 'function') return false;
    const total = this._getVertexCount(entity);
    const next = [];
    for (let c = 0; c < total; c++) {
      next.push({ entity, cornerIndex: c });
    }
    this._selected = next;
    this._clearControlPointsSelection();
    this._syncPromptAndView();
    return true;
  }

  selectAllCornersOfActive() {
    this._pruneInvalid();
    if (this._selected.length === 0) return false;
    const uniqueRects = Array.from(new Set(this._selected.map((e) => e.entity)));
    const next = [];
    uniqueRects.forEach((rect) => {
      const total = this._getVertexCount(rect);
      for (let c = 0; c < total; c++) {
        next.push({ entity: rect, cornerIndex: c });
      }
    });
    this._selected = next;
    this._clearControlPointsSelection();
    this._syncPromptAndView();
    return true;
  }

  _restoreDefaultPrompt() {
    const cm = this.runtime?.consoleManager;
    if (!cm || this.runtime?.currentToolMode !== 'select') return;
    if (typeof cm.setStepPrompt === 'function') {
      cm.setStepPrompt('Comando:', []);
    }
    cm.setPrompt('Comando:');
  }

  clear({ restorePrompt = true, refreshView = true } = {}) {
    if (this._selected.length === 0) return false;
    this._selected = [];
    if (restorePrompt) this._restoreDefaultPrompt();
    if (refreshView) {
      this._refreshView();
    }
    return true;
  }

  _clearControlPointsSelection() {
    const sm = this.service?.selectionManager;
    if (!sm) return;
    sm.deselectAllSegments?.();
    sm.deselectAllHandles?.();
    sm.deselectAllCurves?.();
    sm.deselectAllParametricGrips?.();
    if (typeof sm._clearSelectedEntitiesOnly === 'function') {
      sm._clearSelectedEntitiesOnly(false);
    }
    this._selected.forEach(({ entity }) => {
      if (entity?._selectedCorners) {
        entity._selectedCorners.clear();
        if (entity.paperItem?.data) entity.paperItem.data._rectSelectedCornerIndices = [];
      }
    });
  }

  _formatNum(val) {
    const clean = Math.abs(val) < 1e-9 ? 0 : val;
    return String(Number(clean.toFixed(4)));
  }

  _computeCurrentSummary() {
    const items = this.items;
    if (items.length === 0) return null;
    const values = items.map(({ entity, cornerIndex }) => entity.effectiveCornerRadii[cornerIndex] || 0);
    const first = values[0];
    const allEqual = values.every((v) => Math.abs(v - first) <= 1e-4);
    return allEqual ? this._formatNum(first) : 'varios';
  }

  syncPrompt() {
    const cm = this.runtime?.consoleManager;
    if (!cm || this.runtime?.currentToolMode !== 'select') return;
    if (!this.hasSelection()) {
      this._restoreDefaultPrompt();
      return;
    }

    const currentStr = this._computeCurrentSummary();
    const defaultRadius = Number.isFinite(RectangleEntity.lastAppliedCornerRadius)
      ? RectangleEntity.lastAppliedCornerRadius
      : 0;
    const defaultStr = this._formatNum(defaultRadius);
    const countLabel = this.count === 1 ? '1 vértice' : `${this.count} vértices`;
    const instruction = `RADIO ESQUINA (${countLabel}, actual: ${currentStr}) <${defaultStr}>`;

    const options = [{ label: 'Todos', cmd: '__rect_radius_all__' }];
    if (defaultRadius > 0) {
      options.push({ label: `Último (${defaultStr})`, cmd: defaultStr });
    }
    options.push({ label: 'Cancelar', cmd: '__rect_radius_cancel__' });

    if (typeof cm.setStepPrompt === 'function') {
      cm.setStepPrompt(instruction, options);
    } else {
      cm.setPrompt(`${instruction}:`);
    }
  }

  _syncPromptAndView() {
    this.syncPrompt();
    this._refreshView();
  }

  _refreshView() {
    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime?.selectionRenderer?.renderBezierHandles?.();
    this.runtime?.paper?.view?.update?.();
  }

  applyRadiusValue(rawRadius) {
    if (!Number.isFinite(rawRadius) || rawRadius < 0) return false;
    const items = this.items;
    if (items.length === 0) return false;

    const byRect = new Map();
    items.forEach(({ entity, cornerIndex }) => {
      if (!byRect.has(entity)) byRect.set(entity, new Set());
      byRect.get(entity).add(cornerIndex);
    });

    byRect.forEach((cornerSet, rect) => {
      const initialState = rect.getTransformState();
      const baseRadii = rect.cornerRadii;
      const nextRadii = baseRadii.map((r, idx) => (cornerSet.has(idx) ? rawRadius : r));
      const effective = RectangleGeometryHelper.computeEffectiveRadii(rect.corners, nextRadii);
      rect.paperItem.data.cornerRadii = nextRadii.map((r, idx) => (cornerSet.has(idx) ? effective[idx] : r));
      rect._rebuildGeometry();
      const finalState = rect.getTransformState();
      if (initialState && finalState) {
        const cmd = new TransformEntityCommand(this.service, rect, initialState, finalState);
        this.service.executeCommand(cmd);
      }
    });

    RectangleEntity.lastAppliedCornerRadius = rawRadius;
    this._syncPromptAndView();
    return true;
  }

  handleConsoleInput(rawText) {
    if (!this.hasSelection()) return false;
    const trimmed = String(rawText || '').trim();

    if (trimmed === '__rect_radius_cancel__') {
      this.clear();
      return true;
    }
    if (trimmed === '__rect_radius_all__' || /^(todos|all)$/i.test(trimmed)) {
      this.selectAllCornersOfActive();
      return true;
    }

    if (trimmed === '') {
      const fallback = Number.isFinite(RectangleEntity.lastAppliedCornerRadius)
        ? RectangleEntity.lastAppliedCornerRadius
        : 0;
      return this.applyRadiusValue(fallback);
    }

    const parsed = Number(trimmed.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0) {
      return false;
    }
    return this.applyRadiusValue(parsed);
  }
}
