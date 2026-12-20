/**
 * tools/select/ParametricEntityConverter.js
 * Conversiones automáticas entre entidades geométricas paramétricas al finalizar grip drag.
 */

import { ReplaceEntityCommand } from '../../../services/commands/cadCommands.js';
import { ArcEntity } from '../../../entities/ArcEntity.js';
import { CircleEntity } from '../../../entities/CircleEntity.js';
import { EllipseEntity } from '../../../entities/EllipseEntity.js';
import { LineEntity } from '../../../entities/LineEntity.js';

export class ParametricEntityConverter {
  constructor(service, runtime) {
    this.service = service;
    this.runtime = runtime;
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  tryConvertCircleToEllipse(target, initialState) {
    if (!target || target.type !== 'circle') return false;
    const pending = target._pendingConvertToEllipse;
    if (!pending) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const ellipseEntity = EllipseEntity.create(
      pending.center,
      pending.radiusX,
      pending.radiusY,
      pending.rotationAngle,
      {
        paper: p,
        isDynamic: oldPaper.data?.isDynamicStroke !== false,
        baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
        layerId: oldPaper.data?.layerId
      }
    );
    if (!ellipseEntity) return false;

    const newPaper = ellipseEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data?.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    ellipseEntity.name = this.runtime?.generateNextEntityName?.('Elipse') || 'Elipse';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    const replaceCmd = new ReplaceEntityCommand(this.service, target, ellipseEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  tryConvertEllipseToLine(target, initialState) {
    if (!target || (target.type !== 'ellipse' && target.type !== 'elliptical_arc')) return false;
    const pending = target._pendingConvertToLine;
    if (!pending?.fromPt || !pending?.toPt) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const lineEntity = LineEntity.create(pending.fromPt, pending.toPt, {
      paper: p,
      isDynamic: oldPaper.data?.isDynamicStroke !== false,
      baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
      layerId: oldPaper.data?.layerId
    });
    if (!lineEntity) return false;

    const newPaper = lineEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    lineEntity.name = this.runtime?.generateNextEntityName?.('Línea') || 'Línea';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    target._pendingConvertToLine = null;
    target._pendingConvertToCircle = false;
    target._pendingCloseToEllipse = false;
    target._wasClosedPreview = false;
    target._closedSnapGripId = null;
    target._isGripSolutionValid = true;
    const replaceCmd = new ReplaceEntityCommand(this.service, target, lineEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  tryConvertEllipseToCircle(target, initialState) {
    if (!target || target.type !== 'ellipse') return false;
    if (target.focalDistance > 1e-3) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const avgRadius = (target.radiusX + target.radiusY) * 0.5;
    const circleEntity = CircleEntity.create(target.center, avgRadius, {
      paper: p,
      isDynamic: oldPaper.data?.isDynamicStroke !== false,
      baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
      rotationAngle: target.rotationAngle,
      layerId: oldPaper.data?.layerId
    });
    if (!circleEntity) return false;

    const newPaper = circleEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data?.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    circleEntity.name = this.runtime?.generateNextEntityName?.('Círculo') || 'Círculo';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    const replaceCmd = new ReplaceEntityCommand(this.service, target, circleEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  tryConvertEllipticalArcToArc(target, initialState) {
    if (!target || target.type !== 'elliptical_arc') return false;
    const isCircleProportions =
      target.focalDistance <= 1e-9 &&
      Math.abs(target.radiusX - target.radiusY) <= 1e-9;
    if (!target._pendingConvertToCircle && !isCircleProportions) return false;
    if (target.focalDistance > 1e-9) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const radius = (target.radiusX + target.radiusY) * 0.5;
    const rot = target.rotationAngle || 0;
    const startAngle = target.startAngle + rot;
    const endAngle = target.endAngle + rot;

    const arcEntity = ArcEntity.create(target.center, radius, startAngle, endAngle, {
      paper: p,
      anticlockwise: target.anticlockwise,
      isDynamic: oldPaper.data?.isDynamicStroke !== false,
      baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
      layerId: oldPaper.data?.layerId
    });
    if (!arcEntity) return false;

    const newPaper = arcEntity.paperItem;
    newPaper.data.origStrokeColor = oldPaper.data?.origStrokeColor;
    newPaper.data.origFillColor = oldPaper.data?.origFillColor;
    newPaper.data.colorByLayer = oldPaper.data?.colorByLayer;
    newPaper.data.strokeWidthByLayer = oldPaper.data?.strokeWidthByLayer;
    newPaper.data.opacityByLayer = oldPaper.data?.opacityByLayer;
    newPaper.data.origOpacity = oldPaper.data?.origOpacity;
    arcEntity.name = this.runtime?.generateNextEntityName?.('Arco') || 'Arco';

    if (initialState) {
      target.applyTransformState(initialState);
    }
    const replaceCmd = new ReplaceEntityCommand(this.service, target, arcEntity);
    this.service.executeCommand(replaceCmd);
    return true;
  }

  tryConvertEllipticalArcToEllipse(target, initialState) {
    if (!target || target.type !== 'elliptical_arc') return false;
    if (!target._pendingCloseToEllipse) return false;

    const p = this._getPaper();
    const oldPaper = target.paperItem;
    if (!p || !oldPaper) return false;

    const ellipseEntity = EllipseEntity.create(target.center, target.radiusX, target.radiusY, target.rotationAngle, {
      paper: p,
      isDynamic: oldPaper.data?.isDynamicStroke !== false,
      baseWidth: oldPaper.data?.baseStrokeWidth ?? 1,
      layerId: oldPaper.data?.layerId
    });
    if (!ellipseEntity) return false;
    ellipseEntity.name = this.runtime?.generateNextEntityName?.('Elipse') || 'Elipse';
    if (initialState) target.applyTransformState(initialState);
    this.service.executeCommand(new ReplaceEntityCommand(this.service, target, ellipseEntity));
    return true;
  }
}
