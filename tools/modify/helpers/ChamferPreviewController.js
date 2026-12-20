/**
 * tools/modify/ChamferPreviewController.js
 * Previsualización anti-moiré (solapamiento cero) para ChamferTool:
 * - Muestra TODO lo que se recorta (con máscara de fondo + línea punteada, igual que ConnectTool)
 *   o todo lo que se extiende.
 * - Tramos compartidos entre la opción por defecto y la interactiva se dibujan una sola vez al 100%.
 * - Tramos diferenciales se dibujan una sola vez al 50% (por defecto) o 100% (interactivo).
 * - Cuando la distancia excede la entidad original (extensión contraria), dibuja la extensión y el chanfle en rojo.
 */

import { CAD_THEME } from '../../../config/cadTheme.js';
import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import { ArcEntity } from '../../../entities/ArcEntity.js';
import { EllipticalArcEntity } from '../../../entities/EllipticalArcEntity.js';
import { isClosedEntity } from '../../../services/engines/modify/ConnectEngine.js';
import { resolveExtendPreviewStyle } from '../../../services/engines/modify/ExtendMath.js';
import { buildSubPathSegmentsBetweenPoints } from '../../../services/engines/modify/ChamferEngine.js';

export class ChamferPreviewController {
  constructor(tool) {
    this.tool = tool;
    this.previewGroup = null;
  }

  get paper() {
    return this.tool.paper;
  }

  get runtime() {
    return this.tool.runtime;
  }

  clear() {
    if (this.previewGroup) {
      this.previewGroup.remove();
      this.previewGroup = null;
    }
    this.runtime?.hud?.hideFeedbackLabels?.();
  }

  _resolveEntityStyle(entity, { valid = true } = {}) {
    const baseStyle = this.tool.resolvePreviewStyle({ valid });
    if (!valid) {
      return baseStyle;
    }
    return resolveExtendPreviewStyle(baseStyle, BaseEntity.toPaperItem(entity), {
      propertyManager: this.tool.service?.propertyManager || this.runtime?.propertyManager,
      layerManager: this.runtime.layerManager,
      defaultLayerId: DEFAULT_LAYER_ID
    });
  }

  _buildPathFromMutation(mutation) {
    if (!mutation || mutation.kind === 'intact') return null;
    const p = this.paper;

    if (mutation.kind === 'path' && Array.isArray(mutation.rubberSegments) && mutation.rubberSegments.length >= 2) {
      return new p.Path({
        segments: mutation.rubberSegments.map((s) => new p.Segment(s.point.clone(), s.handleIn.clone(), s.handleOut.clone())),
        closed: false,
        insert: false
      });
    }
    if (mutation.kind === 'arc' && mutation.rubberArcState) {
      const { center, radius, startAngle, endAngle, anticlockwise } = mutation.rubberArcState;
      const mid = ArcEntity.computeMidAngle(startAngle, endAngle, anticlockwise);
      const from = ArcEntity._pointOnCircle(center, radius, startAngle, p.Point);
      const through = ArcEntity._pointOnCircle(center, radius, mid, p.Point);
      const to = ArcEntity._pointOnCircle(center, radius, endAngle, p.Point);
      return new p.Path.Arc({ from, through, to, insert: false });
    }
    if (mutation.kind === 'ellipticalArc' && mutation.rubberArcState) {
      const { center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise } = mutation.rubberArcState;
      const segs = EllipticalArcEntity.buildEllipticalArcSegments(
        p, center, radiusX, radiusY, rotationAngle, startAngle, endAngle, anticlockwise
      );
      return new p.Path({ segments: segs, closed: false, insert: false });
    }
    return null;
  }

  _appendStyledPath(group, previewPath, origItem, style, { opacity = 1, maskTrim = false } = {}) {
    if (!previewPath) return;
    if (maskTrim) {
      const baseWidth = Number(origItem?.strokeWidth) || style.strokeWidth || 1;
      const maskPath = previewPath.clone({ insert: false });
      maskPath.strokeColor = CAD_THEME.canvas.backgroundColor;
      maskPath.strokeWidth = baseWidth + 1.5;
      maskPath.dashArray = null;
      maskPath.opacity = 1;
      maskPath.guide = true;
      group.addChild(maskPath);
    }
    previewPath.strokeColor = style.color;
    previewPath.strokeWidth = style.strokeWidth;
    previewPath.dashArray = style.dashArray;
    previewPath.opacity = opacity;
    previewPath.guide = true;
    group.addChild(previewPath);
  }

  _appendSubPathBetween(group, basePath, origItem, fromPt, toPt, style, { opacity = 1, maskTrim = false } = {}) {
    if (!basePath || !fromPt || !toPt || fromPt.getDistance(toPt) <= 1e-4) return;
    const segs = buildSubPathSegmentsBetweenPoints(this.paper, basePath, fromPt, toPt);
    if (segs.length < 2) return;
    const path = new this.paper.Path({
      segments: segs.map((s) => new this.paper.Segment(s.point.clone(), s.handleIn.clone(), s.handleOut.clone())),
      closed: false,
      insert: false
    });
    this._appendStyledPath(group, path, origItem, style, { opacity, maskTrim });
  }

  _renderLegAntiMoire(group, legCorner, evalDef, evalInt) {
    const item = legCorner.item;

    // Caso 1: solo hay una solución activa (primera vez o medida fija)
    if (!evalDef || !evalInt) {
      const single = evalInt || evalDef;
      if (!single || !single.mutation || single.mutation.kind === 'intact') return;
      const style = this._resolveEntityStyle(item, { valid: single.isValid });
      const opacity = evalInt ? style.opacity : (style.opacity * 0.5);
      const path = this._buildPathFromMutation(single.mutation);
      this._appendStyledPath(group, path, item, style, {
        opacity,
        maskTrim: single.opKind === 'trim' && single.isValid
      });
      return;
    }

    // Caso 2: ambas soluciones activas y comparten la misma naturaleza y validez sobre el mismo anclaje
    const sameOpAndState = evalDef.isValid === evalInt.isValid &&
      evalDef.opKind === evalInt.opKind &&
      evalDef.mutation?.kind === 'path' &&
      evalInt.mutation?.kind === 'path' &&
      evalDef.origAnchorPt && evalInt.origAnchorPt &&
      evalDef.origAnchorPt.getDistance(evalInt.origAnchorPt) <= 1e-3;

    if (sameOpAndState) {
      const anchorPt = evalInt.origAnchorPt;
      const dAnchorDef = anchorPt.getDistance(evalDef.cutPt);
      const dAnchorInt = anchorPt.getDistance(evalInt.cutPt);
      const styleInt = this._resolveEntityStyle(item, { valid: evalInt.isValid });
      const styleDef = this._resolveEntityStyle(item, { valid: evalDef.isValid });
      const baseTrack = !evalInt.isValid
        ? legCorner.extendedTrackPath
        : (evalInt.opKind === 'trim' ? item : legCorner.trackPath);

      const sharedCutPt = dAnchorDef <= dAnchorInt ? evalDef.cutPt : evalInt.cutPt;
      const maskTrimShared = evalInt.opKind === 'trim' && evalInt.isValid;

      // Tramo compartido (una sola vez al 100%)
      this._appendSubPathBetween(group, baseTrack, item, anchorPt, sharedCutPt, styleInt, {
        opacity: styleInt.opacity,
        maskTrim: maskTrimShared
      });

      // Tramo diferencial (una sola vez al 100% si es interactivo o 50% si es por defecto)
      if (dAnchorInt > dAnchorDef + 1e-4) {
        this._appendSubPathBetween(group, baseTrack, item, evalDef.cutPt, evalInt.cutPt, styleInt, {
          opacity: styleInt.opacity,
          maskTrim: evalInt.opKind === 'trim' && evalInt.isValid
        });
      } else if (dAnchorDef > dAnchorInt + 1e-4) {
        this._appendSubPathBetween(group, baseTrack, item, evalInt.cutPt, evalDef.cutPt, styleDef, {
          opacity: styleDef.opacity * 0.5,
          maskTrim: false
        });
      }
      return;
    }

    // Caso 3: operaciones distintas (ej. una es trim y la otra es extend, o una es extensión contraria roja)
    if (evalDef.mutation && evalDef.mutation.kind !== 'intact') {
      const defStyle = this._resolveEntityStyle(item, { valid: evalDef.isValid });
      const defPath = this._buildPathFromMutation(evalDef.mutation);
      this._appendStyledPath(group, defPath, item, defStyle, {
        opacity: defStyle.opacity * 0.5,
        maskTrim: false
      });
    }
    if (evalInt.mutation && evalInt.mutation.kind !== 'intact') {
      const intStyle = this._resolveEntityStyle(item, { valid: evalInt.isValid });
      const intPath = this._buildPathFromMutation(evalInt.mutation);
      this._appendStyledPath(group, intPath, item, intStyle, {
        opacity: intStyle.opacity,
        maskTrim: evalInt.opKind === 'trim' && evalInt.isValid
      });
    }
  }

  _addBevelLine(group, fromPt, toPt, style, opacity) {
    if (!fromPt || !toPt || fromPt.getDistance(toPt) <= 1e-4) return;
    const line = new this.paper.Path.Line({
      from: fromPt.clone(),
      to: toPt.clone(),
      strokeColor: style.color,
      strokeWidth: style.strokeWidth,
      dashArray: style.dashArray,
      opacity,
      guide: true,
      insert: false
    });
    group.addChild(line);
  }

  render(corner, { defaultSolution = null, interactiveSolution = null } = {}) {
    this.clear();
    if (!corner?.ok || (!defaultSolution && !interactiveSolution)) return;

    const hudLayer = this.tool.getHudLayer();
    const group = new this.paper.Group({ guide: true, data: { isAuxiliary: true }, insert: false });

    // 1. Rubbers de recorte / extensión sobre cada entidad
    this._renderLegAntiMoire(group, corner.legA, defaultSolution?.legA || null, interactiveSolution?.legA || null);
    this._renderLegAntiMoire(group, corner.legB, defaultSolution?.legB || null, interactiveSolution?.legB || null);

    const bevelSourceItem = (isClosedEntity(corner.legA?.item) && !isClosedEntity(corner.legB?.item))
      ? corner.legB.item
      : corner.legA.item;

    // 2. Línea de chaflán por defecto (50% transparencia, con el color/estilo de la entidad activa)
    if (defaultSolution && !defaultSolution.isConnectMode) {
      const defStyle = this._resolveEntityStyle(bevelSourceItem, { valid: defaultSolution.isValid });
      this._addBevelLine(group, defaultSolution.cutPtA, defaultSolution.cutPtB, defStyle, defStyle.opacity * 0.5);
    }

    // 3. Línea de chaflán interactiva / fijada (100% opacidad, con el color/estilo de la entidad activa; rojo si isValid === false)
    const activeSol = interactiveSolution || defaultSolution;
    if (interactiveSolution && !interactiveSolution.isConnectMode) {
      const intStyle = this._resolveEntityStyle(bevelSourceItem, { valid: interactiveSolution.isValid });
      this._addBevelLine(group, interactiveSolution.cutPtA, interactiveSolution.cutPtB, intStyle, intStyle.opacity);
    }

    if (activeSol) {
      const labelStyle = this.tool.resolvePreviewStyle({ valid: activeSol.isValid });
      if (activeSol.isConnectMode) {
        this.runtime.hud.updateFeedbackLabels(corner.vertex, corner.vertex, {
          force: true,
          primaryLabel: 'D',
          primaryText: 'D: 0.00 (Conectar)',
          color: labelStyle.color
        });
      } else if (activeSol.mode === 'twoDistances') {
        this.runtime.hud.updateFeedbackLabels(activeSol.cutPtA, activeSol.cutPtB, {
          force: true,
          primaryLabel: 'D1',
          primaryText: `D1: ${activeSol.distance1.toFixed(2)}`,
          secondaryLabel: 'D2',
          secondaryValue: activeSol.distance2.toFixed(2),
          color: labelStyle.color
        });
      } else if (activeSol.mode === 'angle') {
        this.runtime.hud.updateFeedbackLabels(activeSol.cutPtA, activeSol.cutPtB, {
          force: true,
          primaryLabel: 'D1',
          primaryText: `D1: ${activeSol.distance1.toFixed(2)}`,
          secondaryLabel: 'A',
          secondaryValue: `${(activeSol.angleDeg ?? 0).toFixed(1)}°`,
          color: labelStyle.color
        });
      } else if (activeSol.mode === 'width') {
        this.runtime.hud.updateFeedbackLabels(activeSol.cutPtA, activeSol.cutPtB, {
          force: true,
          primaryLabel: 'L',
          primaryText: `L: ${activeSol.chamferLength.toFixed(2)}`,
          secondaryLabel: 'D',
          secondaryValue: activeSol.distance.toFixed(2),
          color: labelStyle.color
        });
      } else {
        this.runtime.hud.updateFeedbackLabels(activeSol.cutPtA, activeSol.cutPtB, {
          force: true,
          primaryLabel: 'D',
          primaryText: `D: ${activeSol.distance.toFixed(2)}`,
          secondaryLabel: 'L',
          secondaryValue: activeSol.chamferLength.toFixed(2),
          color: labelStyle.color
        });
      }
    }

    hudLayer.addChild(group);
    this.previewGroup = group;
  }
}