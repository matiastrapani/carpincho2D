/**
 * services/engines/GeometryEngine.js - Motor de operaciones geométricas y topológicas (Trim, División)
 */

import { TrimEngine } from './TrimEngine.js';

export class GeometryEngine {
  constructor(cadService) {
    this.service = cadService;
    this.trimEngine = new TrimEngine(cadService);
  }

  performTrim(targetPath, clickPt, renderBezierFn) {
    return this.trimEngine.performTrim(targetPath, clickPt, renderBezierFn);
  }

  performBoxTrim(boxBounds, isWindowSelection, renderBezierFn) {
    return this.trimEngine.performBoxTrim(boxBounds, isWindowSelection, renderBezierFn);
  }

  divideEntityByCount(entity, count, renderBezierFn, options = {}) {
    if (!entity || count < 2 || !entity.length) return [];
    const totalLen = entity.length;
    const step = totalLen / count;
    const pointsCreated = [];

    const isClosed = entity.closed || false;
    const maxIndex = isClosed ? (count - 1) : count;

    for (let i = 0; i <= maxIndex; i++) {
      let offset = i * step;
      if (i === count) offset = totalLen;

      const pt = entity.getPointAt(offset);
      if (pt) {
        const pointEntity = this.service.createPointEntity(pt, options);
        if (pointEntity) pointsCreated.push(pointEntity);
      }
    }

    if (renderBezierFn) renderBezierFn();
    return pointsCreated;
  }

  divideEntityByDistance(entity, distance, renderBezierFn, options = {}, customStartPt = null) {
    if (!entity || distance <= 0 || !entity.length) return [];
    const totalLen = entity.length;
    if (distance > totalLen + 1e-4) return [];

    const pointsCreated = [];
    const isClosed = entity.closed || false;
    const DUP_EPSILON = 1e-3;

    let startOffset = 0;
    if (customStartPt) {
      const loc = entity.getNearestLocation(customStartPt);
      if (loc) startOffset = loc.offset;
    }

    const startPt = entity.getPointAt(startOffset);
    if (startPt) {
      const pointEntity = this.service.createPointEntity(startPt, options);
      if (pointEntity) pointsCreated.push(pointEntity);
    }

    if (isClosed) {
      const count = Math.floor((totalLen + 1e-4) / distance);
      for (let i = 1; i <= count; i++) {
        const traveled = i * distance;
        if (totalLen - traveled <= DUP_EPSILON) break;

        const offset = (startOffset + traveled) % totalLen;
        const pt = entity.getPointAt(offset);
        if (pt && (!startPt || pt.getDistance(startPt) > DUP_EPSILON)) {
          const pointEntity = this.service.createPointEntity(pt, options);
          if (pointEntity) pointsCreated.push(pointEntity);
        }
      }
    } else {
      let fwdOffset = startOffset + distance;
      while (fwdOffset <= totalLen + 0.001) {
        const pt = entity.getPointAt(Math.min(fwdOffset, totalLen));
        if (pt) {
          const pointEntity = this.service.createPointEntity(pt, options);
          if (pointEntity) pointsCreated.push(pointEntity);
        }
        fwdOffset += distance;
      }

      let bwdOffset = startOffset - distance;
      while (bwdOffset >= -0.001) {
        const pt = entity.getPointAt(Math.max(bwdOffset, 0));
        if (pt) {
          const pointEntity = this.service.createPointEntity(pt, options);
          if (pointEntity) pointsCreated.push(pointEntity);
        }
        bwdOffset -= distance;
      }
    }

    if (renderBezierFn) renderBezierFn();
    return pointsCreated;
  }
}