/**
 * tools/measure/PointCoordsTool.js - Herramienta de consulta de coordenadas X, Y de un punto (ID)
 */

import { BaseTool } from '../BaseTool.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class PointCoordsTool extends BaseTool {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime);
    this.initFromCatalog('point_coords', { defaultPromptKey: 'pick' });
    this.preservesSelection = 'all';
    this.preservesEditMode = true;
  }

  onActivate() {
    this.setStep(CAD_CATALOG.tools.point_coords.prompts.pick);
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _inspectPoint(pt, { logInput = false } = {}) {
    if (!pt) return;

    const logs = CAD_CATALOG.tools.point_coords.logs;
    if (logInput) {
      this.runtime.consoleManager?.logStepInput?.(this.formatCoords(pt));
    }

    const x = this._formatHighPrecision(pt.x);
    const y = this._formatHighPrecision(-pt.y);

    this.logTaggedResult(logs.measured({ x, y }));
    this.runtime.hud.clear();
    this.completeTool();
  }

  onMouseDown(event) {
    if (event.event && event.event.button !== 0) return;

    const pt = this.runtime.resolveConstrainedPoint(event.point);
    this._inspectPoint(pt, { logInput: true });
  }

  onMouseMove(event) {
    const pt = this.runtime.resolveConstrainedPoint(event.point);
    this.runtime.hud.updateHUD(pt);
  }

  _finishOrCancel() {
    if (this.runtime.consoleManager) {
      this.runtime.consoleManager.handleCancel();
      return;
    }
    this.runtime.hud.clear();
    this.exitToSelect();
  }

  onConfirmDefault() {
    this._finishOrCancel();
  }

  onCommandInput(rawInput) {
    const logs = CAD_CATALOG.tools.point_coords.logs;
    const { handled, parsed } = this._parsePointInput(rawInput, {
      numberAsDistance: false
    });
    if (handled) return true;

    if (parsed.type === 'POINT') {
      this._inspectPoint(parsed.point);
      return true;
    }

    this.logTagged(logs.invalidCoords);
    return true;
  }

  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Enter' || key === 'NumpadEnter') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this._finishOrCancel();
      return true;
    }
    return super.onKeyDown(event);
  }

  onContextMenu(event) {
    if (event?.preventDefault) event.preventDefault();
    if (event?.event?.preventDefault) event.event.preventDefault();
    this._finishOrCancel();
    return true;
  }

  cancel() {
    this.runtime.hud.clear();
  }
}