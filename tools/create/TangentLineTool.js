/**
 * tools/create/TangentLineTool.js - Herramienta dedicada para líneas tangentes con origen dinámico
 */

import { ConstrainedLineToolBase } from './ConstrainedLineToolBase.js';
import { TangentSolver } from '../../services/engines/osnap/TangentSolver.js';
import { CAD_CATALOG } from '../../config/cadCatalog.js';

export class TangentLineTool extends ConstrainedLineToolBase {
  constructor(cadService, cadRuntime) {
    super(cadService, cadRuntime, {
      catalogKey: 'line_tangent',
      markerType: 'tangent',
      anchorDirectionKey: 'tangent',
      solver: TangentSolver,
      syncConsoleOnActivate: true
    });
    this._defaultTargetLabel = 'Curva';
    this._noSolutionLog = CAD_CATALOG.tools.line_tangent.logs.noTangent;
  }

  get tangentTracker() {
    return this.tracker;
  }

  _pickTarget(service, point, tol, layerManager) {
    return TangentSolver.pickCurvedTargetAt(service, point, tol, layerManager);
  }
}