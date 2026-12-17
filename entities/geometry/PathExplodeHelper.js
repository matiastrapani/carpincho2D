/**
 * entities/geometry/PathExplodeHelper.js
 * Descompone un paper.Path (tramos rectos, arcos circulares y arcos elípticos)
 * en entidades CAD atómicas (LineEntity, ArcEntity, EllipticalArcEntity).
 */

import { LineEntity } from '../LineEntity.js';
import { ArcEntity } from '../ArcEntity.js';
import { EllipticalArcEntity } from '../EllipticalArcEntity.js';
import { CornerFilletHelper } from './CornerFilletHelper.js';

const KAPPA = 0.5522847498307936;

export class PathExplodeHelper {
  static explodePaperPath(sourceEntity, { paper, layerManager, layerId, preferCircularArcs = true } = {}) {
    const paperItem = sourceEntity?.paperItem || sourceEntity;
    const domainEntity = sourceEntity?.paperItem ? sourceEntity : (paperItem?.data?.entity || null);
    const p = paper || sourceEntity?.paper;
    if (!p || !paperItem || !Array.isArray(paperItem.curves)) return null;

    const data = paperItem.data || {};
    const baseOpts = {
      paper: p,
      layerManager: layerManager || sourceEntity?.layerManager,
      layerId: layerId ?? sourceEntity?.layerId,
      isDynamic: data.isDynamicStroke ?? true,
      baseWidth: data.baseStrokeWidth ?? 1
    };

    // Rectángulo isotrópico con esquinas redondeadas: emitir líneas y arcos analíticos exactos
    // (evita el error radial de ~0.027% de muestrear midPt sobre la Bézier cúbica).
    if (domainEntity?.type === 'rectangle' && domainEntity.hasRoundedCorners?.() && preferCircularArcs) {
      const corners = domainEntity.corners;
      const radii = domainEntity.effectiveCornerRadii || domainEntity.cornerRadii || [0, 0, 0, 0];
      const cornerData = CornerFilletHelper.computeCornerArcData(corners, radii, {
        closed: true,
        PointCtor: p.Point
      });
      const exactCreated = [];
      for (let i = 0; i < 4; i++) {
        const c = cornerData[i];
        const nextC = cornerData[(i + 1) % 4];
        if (c && c.radius > 1e-6) {
          const prevV = corners[(i - 1 + 4) % 4];
          const nextV = corners[(i + 1) % 4];
          const u1 = prevV.subtract(c.vertex).normalize();
          const u2 = nextV.subtract(c.vertex).normalize();
          const cosTheta = Math.max(-0.9999, Math.min(0.9999, u1.dot(u2)));
          const sinHalf = Math.sin(Math.acos(cosTheta) * 0.5);
          if (Math.abs(sinHalf) > 1e-6) {
            const center = c.vertex.add(c.bisectorDir.multiply(c.radius / sinHalf));
            const startDeg = Math.atan2(c.entryPt.y - center.y, c.entryPt.x - center.x) * (180 / Math.PI);
            const endDeg = Math.atan2(c.exitPt.y - center.y, c.exitPt.x - center.x) * (180 / Math.PI);
            const cross = (c.entryPt.x - center.x) * (c.exitPt.y - center.y) -
                          (c.entryPt.y - center.y) * (c.exitPt.x - center.x);
            const arcEnt = ArcEntity.create(center, c.radius, startDeg, endDeg, {
              ...baseOpts,
              anticlockwise: cross < 0
            });
            if (arcEnt?.paperItem) exactCreated.push(arcEnt);
          }
        }
        const lineStart = c && c.radius > 1e-6 ? c.exitPt : corners[i];
        const lineEnd = nextC && nextC.radius > 1e-6 ? nextC.entryPt : corners[(i + 1) % 4];
        if (lineStart.getDistance(lineEnd) > 1e-6) {
          const lineEnt = LineEntity.create(lineStart, lineEnd, baseOpts);
          if (lineEnt?.paperItem) exactCreated.push(lineEnt);
        }
      }
      for (const childEnt of exactCreated) {
        childEnt.paperItem.data = {
          ...(childEnt.paperItem.data || {}),
          layerId: baseOpts.layerId,
          colorByLayer: data.colorByLayer ?? true,
          opacityByLayer: data.opacityByLayer ?? true,
          widthByLayer: data.widthByLayer ?? true,
          isDynamicStroke: data.isDynamicStroke ?? true,
          baseStrokeWidth: data.baseStrokeWidth ?? 1,
          origStrokeColor: data.origStrokeColor ?? null,
          origFillColor: data.origFillColor ?? null,
          origStrokeWidth: data.origStrokeWidth ?? paperItem.strokeWidth
        };
        if (paperItem.strokeColor) childEnt.paperItem.strokeColor = paperItem.strokeColor.clone();
        childEnt.paperItem.strokeWidth = paperItem.strokeWidth;
        childEnt.paperItem.opacity = paperItem.opacity;
        if (Array.isArray(paperItem.dashArray) && paperItem.dashArray.length > 0) {
          childEnt.paperItem.dashArray = [...paperItem.dashArray];
        }
      }
      if (exactCreated.length > 0) return exactCreated;
    }

    const created = [];
    for (const curve of paperItem.curves) {
      if (!curve || curve.length <= 1e-6) continue;

      let childEnt = null;
      if (curve.isStraight()) {
        childEnt = LineEntity.create(curve.point1, curve.point2, baseOpts);
      } else {
        const midPt = curve.getPointAtTime?.(0.5);
        if (midPt && preferCircularArcs) {
          childEnt = ArcEntity.createFromThreePoints(curve.point1, midPt, curve.point2, baseOpts);
        } else if (midPt) {
          childEnt = PathExplodeHelper._createEllipticalArcFromBezierCurve(curve, midPt, baseOpts);
        }
      }

      if (!childEnt?.paperItem) continue;

      childEnt.paperItem.data = {
        ...(childEnt.paperItem.data || {}),
        layerId: baseOpts.layerId,
        colorByLayer: data.colorByLayer ?? true,
        opacityByLayer: data.opacityByLayer ?? true,
        widthByLayer: data.widthByLayer ?? true,
        isDynamicStroke: data.isDynamicStroke ?? true,
        baseStrokeWidth: data.baseStrokeWidth ?? 1,
        origStrokeColor: data.origStrokeColor ?? null,
        origFillColor: data.origFillColor ?? null,
        origStrokeWidth: data.origStrokeWidth ?? paperItem.strokeWidth
      };
      if (paperItem.strokeColor) {
        childEnt.paperItem.strokeColor = paperItem.strokeColor.clone();
      }
      childEnt.paperItem.strokeWidth = paperItem.strokeWidth;
      childEnt.paperItem.opacity = paperItem.opacity;
      if (Array.isArray(paperItem.dashArray) && paperItem.dashArray.length > 0) {
        childEnt.paperItem.dashArray = [...paperItem.dashArray];
      }

      created.push(childEnt);
    }

    return created.length > 0 ? created : null;
  }

  static _createEllipticalArcFromBezierCurve(curve, midPt, baseOpts) {
    const h1 = curve.handle1;
    const h2 = curve.handle2;
    const p1 = curve.point1;
    const p2 = curve.point2;

    let e1 = null;
    let e2 = null;
    let centerPt = null;

    if (h1 && h2 && h1.length > 1e-9 && h2.length > 1e-9) {
      const det = h1.x * h2.y - h1.y * h2.x;
      if (Math.abs(det) > 1e-9) {
        const dp = p2.subtract(p1);
        const t = (dp.x * h2.y - dp.y * h2.x) / det;
        if (t > 1e-6) {
          const vertexPt = p1.add(h1.multiply(t));
          const vp1 = vertexPt.subtract(p1);
          const vp1Len = vp1.length;
          if (vp1Len > 1e-9) {
            const k = h1.length / vp1Len;
            const alpha = 4 * Math.atan(0.75 * k);
            const halfAlpha = alpha * 0.5;
            const tanHalf = Math.tan(halfAlpha);
            const cosMinusOne = Math.cos(alpha) - 1;
            if (Math.abs(tanHalf) > 1e-6 && Math.abs(cosMinusOne) > 1e-6) {
              e2 = vp1.divide(tanHalf);
              e1 = p2.subtract(p1).subtract(e2.multiply(Math.sin(alpha))).divide(cosMinusOne);
              centerPt = p1.subtract(e1);
            }
          }
        }
      }
    }

    if (!e1 || !e2 || !centerPt) {
      e2 = h1 ? h1.divide(KAPPA) : p2.subtract(p1);
      e1 = h2 ? h2.divide(KAPPA) : p1.subtract(p2);
      centerPt = p1.subtract(e1);
    }

    const uVec = { x: e1.x, y: e1.y };
    const vVec = { x: e2.x, y: e2.y };

    const g00 = uVec.x * uVec.x + vVec.x * vVec.x;
    const g01 = uVec.x * uVec.y + vVec.x * vVec.y;
    const g11 = uVec.y * uVec.y + vVec.y * vVec.y;
    const trace = g00 + g11;
    const disc = Math.hypot(g00 - g11, 2 * g01);
    const rx = Math.sqrt(Math.max(1e-6, 0.5 * (trace + disc)));
    const ry = Math.sqrt(Math.max(1e-6, 0.5 * (trace - disc)));
    const rotDeg = (((0.5 * Math.atan2(2 * g01, g00 - g11) * (180 / Math.PI)) % 360) + 360) % 360;

    const a1 = EllipticalArcEntity.parametricAngleOfPoint(centerPt, rx, ry, rotDeg, p1);
    const aMid = EllipticalArcEntity.parametricAngleOfPoint(centerPt, rx, ry, rotDeg, midPt);
    const a2 = EllipticalArcEntity.parametricAngleOfPoint(centerPt, rx, ry, rotDeg, p2);
    const cwSweep = EllipticalArcEntity.computeSweep(a1, a2, false);
    const cwMid = EllipticalArcEntity.computeSweep(a1, aMid, false);
    const ccwSweep = EllipticalArcEntity.computeSweep(a1, a2, true);
    const ccwMid = EllipticalArcEntity.computeSweep(a1, aMid, true);

    return EllipticalArcEntity.create(centerPt, rx, ry, rotDeg, a1, a2, {
      ...baseOpts,
      anticlockwise: ccwMid < ccwSweep && ccwSweep < cwSweep
    });
  }
}