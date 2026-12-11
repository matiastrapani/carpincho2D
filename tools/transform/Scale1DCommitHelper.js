/**
 * tools/transform/Scale1DCommitHelper.js - Adaptador de consolidación 1D sobre ScaleNUCommitHelper (factor2 = 1)
 */

import { ScaleNUCommitHelper } from './ScaleNUCommitHelper.js';
import { Scale1DGeometryHelper } from './Scale1DGeometryHelper.js';

export class Scale1DCommitHelper extends ScaleNUCommitHelper {
  constructor(tool) {
    super(tool, { toolId: 'scale_1d', commandTag: 'ESCALA1D' });
  }

  commitScaledCopies(factor, axisSpec) {
    super.commitScaledCopies(factor, 1, Scale1DGeometryHelper.toFrame(axisSpec));
  }

  commitInPlaceScale(factor, axisSpec) {
    super.commitInPlaceScale(factor, 1, Scale1DGeometryHelper.toFrame(axisSpec));
  }
}
