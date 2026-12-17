/**
 * services/engines/modify/ExtendMath.js - Fachada de matemática geométrica para ExtendTool
 */

export {
  extrapolateCubicBezier,
  solveBezierFactorForArcLength,
  computeExtendInfo,
  computeBezierExtensionSegment,
  applyBezierExtension,
  resolveExtendPreviewStyle,
  applyPathExtensionByDistance
} from './ExtendBezierMath.js';

export {
  computeArcExtendInfo,
  computeArcExtensionFromCursor,
  computeArcExtensionByDistance,
  applyArcExtensionGeometry,
  buildArcExtensionPreviewGeometry,
  createClosedCircleFromArc,
  computeEllipticalArcExtendInfo,
  computeEllipticalArcExtensionFromCursor,
  computeEllipticalArcExtensionByDistance,
  applyEllipticalArcExtensionGeometry,
  buildEllipticalArcExtensionPreviewGeometry,
  createClosedEllipseFromArc
} from './ExtendArcMath.js';

export {
  computeExtendEntityIntersections
} from './ExtendIntersectionMath.js';