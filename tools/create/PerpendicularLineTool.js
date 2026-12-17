/**
 * tools/create/PerpendicularLineTool.js - Herramienta para líneas perpendiculares desde curvas o rectas
 */

import { ConstrainedLineToolBase } from './ConstrainedLineToolBase.js';
import { PerpendicularSolver } from '../../services/engines/osnap/PerpendicularSolver.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class PerpendicularLineTool extends ConstrainedLineToolBase {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, {
      catalogKey: 'line_perp',
      markerType: 'perpendicular',
      anchorDirectionKey: 'normal',
      solver: PerpendicularSolver,
      syncConsoleOnActivate: false
    });
    this._defaultTargetLabel = 'Entidad';
    this._noSolutionLog = CAD_CATALOG.tools.line_perp.logs.noPerpendicular;
  }

  get perpTracker() {
    return this.tracker;
  }

  _pickTarget(service, point, tol, layerManager) {
    return PerpendicularSolver.pickTargetAt(service, point, tol, layerManager);
  }
}
