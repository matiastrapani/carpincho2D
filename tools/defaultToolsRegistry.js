/**
 * tools/defaultToolsRegistry.js
 * Registro declarativo de herramientas estándar del entorno CAD.
 */

import { SelectTool } from './select/SelectTool.js';
import { LineTool } from './create/LineTool.js';
import { TangentLineTool } from './create/TangentLineTool.js';
import { PerpendicularBisectorTool } from './create/PerpendicularBisectorTool.js';
import { BisectorTool } from './create/BisectorTool.js';
import { PerpendicularLineTool } from './create/PerpendicularLineTool.js';
import { BitangentLineTool } from './create/BitangentLineTool.js';
import { PolylineTool } from './create/PolylineTool.js';
import { RectangleTool } from './create/RectangleTool.js';
import { CircleTool } from './create/CircleTool.js';
import { Circle3TanTool } from './create/Circle3TanTool.js';
import { CircleTtrTool } from './create/CircleTtrTool.js';
import { ArcTool } from './create/ArcTool.js';
import { EllipseTool } from './create/EllipseTool.js';
import { SplineTool } from './curve/SplineTool.js';
import { BezierTool } from './curve/BezierTool.js';
import { BSplineTool } from './curve/BSplineTool.js';
import { PointTool } from './point/PointTool.js';
import { DistanceTool } from './measure/DistanceTool.js';
import { AngleTool } from './measure/AngleTool.js';
import { PointCoordsTool } from './measure/PointCoordsTool.js';
import { TrimTool } from './modify/TrimTool.js';
import { ExtendTool } from './modify/ExtendTool.js';
import { OffsetTool } from './modify/OffsetTool.js';
import { ConnectTool } from './modify/ConnectTool.js';
import { ChamferTool } from './modify/ChamferTool.js';
import { BlendTool } from './modify/BlendTool.js';
import { JoinTool } from './modify/JoinTool.js';
import { ExplodeTool } from './modify/ExplodeTool.js';
import { MoveTool } from './transform/MoveTool.js';
import { CopyTool } from './transform/CopyTool.js';
import { RotateTool } from './transform/RotateTool.js';
import { MirrorTool } from './transform/MirrorTool.js';
import { ScaleTool } from './transform/ScaleTool.js';
import { Scale1DTool } from './transform/Scale1DTool.js';
import { ScaleNUTool } from './transform/ScaleNUTool.js';
import { VisibilityLockTool } from './utility/VisibilityLockTool.js';
import { GroupTool } from './utility/GroupTool.js';

export function registerDefaultTools(toolManager, service, runtime) {
  // Selección
  toolManager.registerTool('select', new SelectTool(service, runtime));

  // Geometría Básica y Líneas
  toolManager.registerTool('line', new LineTool(service, runtime));
  toolManager.registerTool('line_tangent', new TangentLineTool(service, runtime));
  toolManager.registerTool('line_mediatrix', new PerpendicularBisectorTool(service, runtime));
  toolManager.registerTool('line_bisector', new BisectorTool(service, runtime));
  toolManager.registerTool('line_perp', new PerpendicularLineTool(service, runtime));
  toolManager.registerTool('line_tan', new BitangentLineTool(service, runtime));
  toolManager.registerTool('polyline', new PolylineTool(service, runtime));

  const rectangleToolInstance = new RectangleTool(service, runtime);
  toolManager.registerTool('rectangle', rectangleToolInstance);
  toolManager.registerTool('rectangle_center', rectangleToolInstance);
  toolManager.registerTool('rectangle_3pt', rectangleToolInstance);

  const circleToolInstance = new CircleTool(service, runtime);
  toolManager.registerTool('circle', circleToolInstance);
  toolManager.registerTool('circle_2pt', circleToolInstance);
  toolManager.registerTool('circle_3pt', circleToolInstance);
  toolManager.registerTool('circle_3tan', new Circle3TanTool(service, runtime));
  toolManager.registerTool('circle_ttr', new CircleTtrTool(service, runtime));

  const arcToolInstance = new ArcTool(service, runtime);
  toolManager.registerTool('arc', arcToolInstance);
  toolManager.registerTool('arc_3pt', arcToolInstance);
  toolManager.registerTool('arc_semicircle', arcToolInstance);
  toolManager.registerTool('arc_tangent', arcToolInstance);

  const ellipseToolInstance = new EllipseTool(service, runtime);
  toolManager.registerTool('ellipse', ellipseToolInstance);
  toolManager.registerTool('ellipse_vertices', ellipseToolInstance);
  toolManager.registerTool('ellipse_foci', ellipseToolInstance);
  toolManager.registerTool('ellipse_quad', ellipseToolInstance);
  toolManager.registerTool('ellipse_rect', ellipseToolInstance);

  // Curvas Complejas
  toolManager.registerTool('spline', new SplineTool(service, runtime));
  toolManager.registerTool('bezier', new BezierTool(service, runtime));
  toolManager.registerTool('bspline', new BSplineTool(service, runtime));

  // Puntos y Herramienta de División
  const pointToolInstance = new PointTool(service, runtime);
  toolManager.registerTool('point', pointToolInstance);
  toolManager.registerTool('divide', pointToolInstance);

  // Modificación y Edición
  toolManager.registerTool('move', new MoveTool(service, runtime));
  toolManager.registerTool('copy', new CopyTool(service, runtime));
  toolManager.registerTool('rotate', new RotateTool(service, runtime));

  toolManager.registerTool('scale', new ScaleTool(service, runtime));
  toolManager.registerTool('scale_1d', new Scale1DTool(service, runtime));
  toolManager.registerTool('scale_nu', new ScaleNUTool(service, runtime));

  const mirrorToolInstance = new MirrorTool(service, runtime);
  toolManager.registerTool('mirror', mirrorToolInstance);
  toolManager.registerTool('mirror_central', mirrorToolInstance);

  toolManager.registerTool('trim', new TrimTool(service, runtime));
  toolManager.registerTool('split', new TrimTool(service, runtime, 'split'));
  toolManager.registerTool('extend', new ExtendTool(service, runtime));
  toolManager.registerTool('offset', new OffsetTool(service, runtime));
  toolManager.registerTool('connect', new ConnectTool(service, runtime));
  toolManager.registerTool('chamfer', new ChamferTool(service, runtime));
  toolManager.registerTool('blend', new BlendTool(service, runtime));
  toolManager.registerTool('join', new JoinTool(service, runtime));
  toolManager.registerTool('explode', new ExplodeTool(service, runtime, 'explode'));
  toolManager.registerTool('convert_bezier', new ExplodeTool(service, runtime, 'convert'));
  toolManager.registerTool('hide', new VisibilityLockTool(service, runtime, 'hide'));
  toolManager.registerTool('lock', new VisibilityLockTool(service, runtime, 'lock'));
  toolManager.registerTool('group', new GroupTool(service, runtime, 'group'));
  toolManager.registerTool('ungroup', new GroupTool(service, runtime, 'ungroup'));

  // Consulta y Medición
  toolManager.registerTool('distance', new DistanceTool(service, runtime));
  toolManager.registerTool('measure_angle', new AngleTool(service, runtime));
  toolManager.registerTool('point_coords', new PointCoordsTool(service, runtime));
}
