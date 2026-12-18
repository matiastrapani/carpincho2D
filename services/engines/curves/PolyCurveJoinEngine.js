/**
 * services/engines/PolyCurveJoinEngine.js
 * Motor geométrico puro para encadenar entidades abiertas por extremos coincidentes
 * y construir PolylineEntity, BezierEntity o PolyCurveEntity.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';
import { PolylineEntity } from '../../../entities/PolylineEntity.js';
import { BezierEntity } from '../../../entities/BezierEntity.js';
import { BSplineEntity } from '../../../entities/BSplineEntity.js';
import { PolyCurveEntity } from '../../../entities/PolyCurveEntity.js';
import { joinBSplines, reverseBSplineData } from './BSplineMath.js';

export const DEFAULT_JOIN_TOLERANCE = 1e-3;

function clonePt(p, pt) {
  if (!pt) return null;
  const Ctor = p?.Point || pt.constructor;
  return new Ctor(pt.x, pt.y);
}

function reverseSubCurve(p, sub) {
  const segs = Array.isArray(sub?.segments) ? sub.segments : [];
  const reversedSegs = [...segs].reverse().map((s) => ({
    point: clonePt(p, s.point),
    handleIn: s.handleOut ? clonePt(p, s.handleOut) : null,
    handleOut: s.handleIn ? clonePt(p, s.handleIn) : null
  }));

  const nextParams = sub?.params ? { ...sub.params } : {};
  if (sub?.domainType === 'arc' || sub?.domainType === 'elliptical_arc') {
    const prevStart = nextParams.startAngle;
    nextParams.startAngle = nextParams.endAngle;
    nextParams.endAngle = prevStart;
    nextParams.anticlockwise = !Boolean(nextParams.anticlockwise);
  }
  if (sub?.domainType === 'bspline' && Array.isArray(nextParams.controlPoints)) {
    const rev = reverseBSplineData(nextParams.controlPoints, nextParams.knots);
    nextParams.controlPoints = rev.controlPoints;
    if (rev.knots) nextParams.knots = rev.knots;
  }

  return {
    domainType: sub?.domainType || 'bezier',
    segments: reversedSegs,
    params: nextParams
  };
}

function getChainEndpoints(chainSubCurves) {
  const firstSub = chainSubCurves[0];
  const lastSub = chainSubCurves[chainSubCurves.length - 1];
  return {
    start: firstSub.segments[0].point,
    end: lastSub.segments[lastSub.segments.length - 1].point
  };
}

function copyInheritedStyles(sourcePaperItem, targetPaperItem) {
  if (!sourcePaperItem || !targetPaperItem) return;
  const srcData = sourcePaperItem.data || {};
  targetPaperItem.data = {
    ...(targetPaperItem.data || {}),
    layerId: srcData.layerId,
    colorByLayer: srcData.colorByLayer ?? true,
    opacityByLayer: srcData.opacityByLayer ?? true,
    widthByLayer: srcData.widthByLayer ?? true,
    isDynamicStroke: srcData.isDynamicStroke ?? true,
    baseStrokeWidth: srcData.baseStrokeWidth ?? 1,
    origStrokeColor: srcData.origStrokeColor ?? null,
    origFillColor: srcData.origFillColor ?? null,
    origStrokeWidth: srcData.origStrokeWidth ?? sourcePaperItem.strokeWidth
  };
  if (sourcePaperItem.strokeColor) targetPaperItem.strokeColor = sourcePaperItem.strokeColor.clone();
  if (sourcePaperItem.fillColor) targetPaperItem.fillColor = sourcePaperItem.fillColor.clone();
  targetPaperItem.strokeWidth = sourcePaperItem.strokeWidth;
  targetPaperItem.opacity = sourcePaperItem.opacity;
  if (Array.isArray(sourcePaperItem.dashArray) && sourcePaperItem.dashArray.length > 0) {
    targetPaperItem.dashArray = [...sourcePaperItem.dashArray];
  }
}

export class PolyCurveJoinEngine {
  static canEntityJoin(rawEntity) {
    const domain = BaseEntity.fromItem(rawEntity);
    if (!domain || typeof domain.canJoin !== 'function') return false;
    return domain.canJoin();
  }

  static buildJoinedGroups(rawEntities, {
    paper,
    layerManager = null,
    tolerance = DEFAULT_JOIN_TOLERANCE,
    nameGenerator = null
  } = {}) {
    if (!paper) throw new Error('PolyCurveJoinEngine.buildJoinedGroups requiere paper.');

    const candidates = [];
    const seenPaper = new Set();

    for (const raw of rawEntities || []) {
      const domain = BaseEntity.fromItem(raw);
      const paperItem = BaseEntity.toPaperItem(domain);
      if (!domain || !paperItem || seenPaper.has(paperItem)) continue;
      if (!domain.canJoin()) continue;

      const subCurves = domain.toPolyCurveSubCurves?.() || [];
      if (subCurves.length === 0) continue;

      seenPaper.add(paperItem);
      candidates.push({
        domain,
        paperItem,
        subCurves,
        used: false
      });
    }

    if (candidates.length < 2) {
      return { groups: [], unjoinedCount: candidates.length };
    }

    const groups = [];

    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].used) continue;
      candidates[i].used = true;
      const primaryMember = candidates[i];

      const chainMembers = [candidates[i]];
      let chainSubCurves = candidates[i].subCurves.map((s) => ({
        domainType: s.domainType,
        segments: s.segments.map((seg) => ({
          point: clonePt(paper, seg.point),
          handleIn: seg.handleIn ? clonePt(paper, seg.handleIn) : null,
          handleOut: seg.handleOut ? clonePt(paper, seg.handleOut) : null
        })),
        params: s.params ? { ...s.params } : {}
      }));

      let grew = true;
      while (grew) {
        grew = false;
        const { start: chainStart, end: chainEnd } = getChainEndpoints(chainSubCurves);

        // Si el contorno ya cerró sobre sí mismo, detener encadenamiento
        if (chainMembers.length >= 2 && chainStart.getDistance(chainEnd) <= tolerance) {
          break;
        }

        for (let j = 0; j < candidates.length; j++) {
          const cand = candidates[j];
          if (cand.used) continue;

          const candStart = cand.subCurves[0].segments[0].point;
          const candEnd = cand.subCurves[cand.subCurves.length - 1].segments[
            cand.subCurves[cand.subCurves.length - 1].segments.length - 1
          ].point;

          if (chainEnd.getDistance(candStart) <= tolerance) {
            chainSubCurves.push(...cand.subCurves);
            cand.used = true;
            chainMembers.push(cand);
            grew = true;
            break;
          }

          if (chainEnd.getDistance(candEnd) <= tolerance) {
            const reversed = [...cand.subCurves].reverse().map((s) => reverseSubCurve(paper, s));
            chainSubCurves.push(...reversed);
            cand.used = true;
            chainMembers.push(cand);
            grew = true;
            break;
          }

          if (chainStart.getDistance(candEnd) <= tolerance) {
            chainSubCurves = [...cand.subCurves, ...chainSubCurves];
            cand.used = true;
            chainMembers.unshift(cand);
            grew = true;
            break;
          }

          if (chainStart.getDistance(candStart) <= tolerance) {
            const reversed = [...cand.subCurves].reverse().map((s) => reverseSubCurve(paper, s));
            chainSubCurves = [...reversed, ...chainSubCurves];
            cand.used = true;
            chainMembers.unshift(cand);
            grew = true;
            break;
          }
        }
      }
    
      if (chainMembers.length < 2) continue;

      const templateMember = primaryMember;
      const layerId = templateMember.domain.layerId;
      const isLinearOnly = chainSubCurves.every(
        (s) => s.domainType === 'line' || s.domainType === 'polyline'
      );
      const isBSplineOnly = !isLinearOnly && chainSubCurves.every(
        (s) => s.domainType === 'bspline' && Array.isArray(s.params?.controlPoints)
      );
      const isBezierCompatible = (s) =>
        s.domainType === 'line' ||
        s.domainType === 'polyline' ||
        s.domainType === 'bezier' ||
        s.domainType === 'path' ||
        s.domainType === 'entity' ||
        Boolean(s.params?.isBezier);
      const isBezierOrLinearOnly = !isLinearOnly && chainSubCurves.every(isBezierCompatible);

      let resultEntity = null;
      let baseLabel = 'Policurva';

      if (isLinearOnly) {
        baseLabel = 'Polilínea';
        const pts = [];
        chainSubCurves.forEach((sub, idx) => {
          sub.segments.forEach((seg, sIdx) => {
            if (idx > 0 && sIdx === 0) return;
            pts.push(clonePt(paper, seg.point));
          });
        });

        let isClosed = false;
        if (pts.length >= 3 && pts[0].getDistance(pts[pts.length - 1]) <= tolerance) {
          pts.pop();
          isClosed = true;
        }

        resultEntity = PolylineEntity.create(pts, {
          paper,
          layerManager,
          layerId,
          closed: isClosed,
          isDynamic: templateMember.paperItem.data?.isDynamicStroke ?? true,
          baseWidth: templateMember.paperItem.data?.baseStrokeWidth ?? 1
        });
      } else if (isBSplineOnly) {
        baseLabel = 'B-Spline';
        const joined = joinBSplines(
          chainSubCurves.map((s) => ({
            controlPoints: s.params.controlPoints,
            knots: s.params.knots || null
          })),
          { tolerance }
        );
        if (joined?.controlPoints) {
          resultEntity = BSplineEntity.create(joined.controlPoints, {
            paper,
            layerManager,
            layerId,
            closed: false,
            knots: joined.knots,
            isDynamic: templateMember.paperItem.data?.isDynamicStroke ?? true,
            baseWidth: templateMember.paperItem.data?.baseStrokeWidth ?? 1
          });
        }
      } else if (isBezierOrLinearOnly) {
        baseLabel = 'Bézier';
        const anchors = [];
        chainSubCurves.forEach((sub) => {
          const segs = sub.segments || [];
          segs.forEach((seg, sIdx) => {
            const hIn = seg.handleIn ? clonePt(paper, seg.handleIn) : null;
            const hOut = seg.handleOut ? clonePt(paper, seg.handleOut) : null;
            if (anchors.length > 0 && sIdx === 0) {
              const prev = anchors[anchors.length - 1];
              if (hOut) prev.handleOut = hOut;
              return;
            }
            anchors.push({
              point: clonePt(paper, seg.point),
              handleIn: hIn,
              handleOut: hOut
            });
          });
        });

        let isClosed = false;
        if (anchors.length >= 3 && anchors[0].point.getDistance(anchors[anchors.length - 1].point) <= tolerance) {
          const lastAnchor = anchors.pop();
          if (lastAnchor?.handleIn) {
            anchors[0].handleIn = lastAnchor.handleIn;
          }
          isClosed = true;
        }

        resultEntity = BezierEntity.create(anchors, {
          paper,
          layerManager,
          layerId,
          closed: isClosed,
          isDynamic: templateMember.paperItem.data?.isDynamicStroke ?? true,
          baseWidth: templateMember.paperItem.data?.baseStrokeWidth ?? 1
        });
      } else {
        baseLabel = 'Policurva';
        resultEntity = PolyCurveEntity.create(chainSubCurves, {
          paper,
          layerManager,
          layerId,
          isDynamic: templateMember.paperItem.data?.isDynamicStroke ?? true,
          baseWidth: templateMember.paperItem.data?.baseStrokeWidth ?? 1
        });
      }

      if (!resultEntity?.paperItem) continue;

      copyInheritedStyles(templateMember.paperItem, resultEntity.paperItem);
      const entityName = typeof nameGenerator === 'function'
        ? nameGenerator(baseLabel)
        : baseLabel;
      resultEntity.name = entityName;

      groups.push({
        sourceEntities: chainMembers.map((m) => m.domain),
        resultEntity
      });
    }

    const joinedCount = groups.reduce((acc, g) => acc + g.sourceEntities.length, 0);
    return {
      groups,
      unjoinedCount: candidates.length - joinedCount
    };
  }
}