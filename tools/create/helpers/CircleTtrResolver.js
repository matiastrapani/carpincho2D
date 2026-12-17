/**
 * tools/create/helpers/CircleTtrResolver.js - Resolución de candidatos TTR, TTP y TTT para CircleTtrTool
 */

import { CircleTangentSolver } from '../../../services/engines/tangent/CircleTangentSolver.js';

export class CircleTtrResolver {
  constructor({ service, runtime, paper }) {
    if (!service || !runtime || !paper) {
      throw new Error('CircleTtrResolver requiere service, runtime y paper.');
    }
    this.service = service;
    this.runtime = runtime;
    this.paper = paper;

    this.lockedRadius = null;
    this.lockedSolutions = [];
    this.lockedSolutionIndex = 0;

    this.hoveredThirdHit = null;
    this.hoveredPassPoint = null;
    this.pinnedPassPoint = null;
    this.tttSolutions = [];
    this.tttSolutionIndex = 0;
    this._tttCacheKey = null;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  clearLockedRadius() {
    this.lockedRadius = null;
    this.lockedSolutions = [];
    this.lockedSolutionIndex = 0;
  }

  clearThirdTangentState() {
    this.hoveredThirdHit = null;
    this.hoveredPassPoint = null;
    this.pinnedPassPoint = null;
    this.tttSolutions = [];
    this.tttSolutionIndex = 0;
    this._tttCacheKey = null;
  }

  reset() {
    this.clearLockedRadius();
    this.clearThirdTangentState();
  }

  getActiveSolutionsList() {
    return this.lockedRadius !== null ? this.lockedSolutions : this.tttSolutions;
  }

  getActiveSolutionIndex() {
    return this.lockedRadius !== null ? this.lockedSolutionIndex : this.tttSolutionIndex;
  }

  cycleSolution(direction = 1) {
    if (this.lockedRadius !== null && this.lockedSolutions.length > 1) {
      const total = this.lockedSolutions.length;
      this.lockedSolutionIndex = ((this.lockedSolutionIndex + direction) % total + total) % total;
      return true;
    }
    if (this.lockedRadius === null && this.tttSolutions.length > 1) {
      const total = this.tttSolutions.length;
      this.tttSolutionIndex = ((this.tttSolutionIndex + direction) % total + total) % total;
      return true;
    }
    return false;
  }

  isSamePrimitiveTarget(hitA, hitB) {
    if (!hitA?.entity || !hitB?.entity) return false;
    const entA = this._resolvePaperItem(hitA.entity);
    const entB = this._resolvePaperItem(hitB.entity);
    if (!entA || entA !== entB) return false;
    if (entA.data?.isCircleEntity || entA.data?.isArcEntity || entA.data?.isEllipseEntity || entA.data?.entity?.type === 'ellipse' || entA.data?.isEllipticalArcEntity || entA.data?.entity?.type === 'elliptical_arc') return true;
    return hitA.kind === 'line' && hitB.kind === 'line' && hitA.curveIndex === hitB.curveIndex;
  }

  selectNearestLockedIndex(targetPt) {
    if (!this.lockedSolutions.length) return 0;
    if (!targetPt) return Math.min(this.lockedSolutionIndex, this.lockedSolutions.length - 1);

    let bestIdx = 0;
    let bestScore = Infinity;
    this.lockedSolutions.forEach((cand, idx) => {
      const score = cand.center.getDistance(targetPt);
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    this.lockedSolutionIndex = bestIdx;
    return bestIdx;
  }

  getActiveLockedSolution() {
    if (this.lockedRadius === null || !this.lockedSolutions.length) return null;
    const idx = Math.max(0, Math.min(this.lockedSolutionIndex, this.lockedSolutions.length - 1));
    return this.lockedSolutions[idx] || null;
  }

  resolveSolutionNearPoint(firstHit, secondHit, targetPt) {
    if (!firstHit || !secondHit || !targetPt) return null;
    if (this.lockedRadius !== null) {
      this.selectNearestLockedIndex(targetPt);
      return this.getActiveLockedSolution();
    }
    const solved = CircleTangentSolver.solveTTRNearCenter(firstHit, secondHit, targetPt, this.service);
    return solved?.active || null;
  }

  resolveSolutionForRadius(firstHit, secondHit, radius, refPt = null) {
    if (!firstHit || !secondHit || !Number.isFinite(radius) || radius <= 0.001) {
      return null;
    }
    const solved = CircleTangentSolver.solveTTR(firstHit, secondHit, radius, this.service);
    if (!solved || solved.total === 0) return null;

    let idx = 0;
    if (refPt) {
      let bestScore = Infinity;
      solved.solutions.forEach((cand, i) => {
        const score = cand.center.getDistance(refPt);
        if (score < bestScore) {
          bestScore = score;
          idx = i;
        }
      });
    }

    return solved.solutions[idx];
  }

  lockRadius(firstHit, secondHit, radius, refPt = null) {
    const solved = CircleTangentSolver.solveTTR(firstHit, secondHit, radius, this.service);
    if (!solved || solved.total === 0) return false;

    this.clearThirdTangentState();
    this.lockedRadius = radius;
    this.lockedSolutions = solved.solutions;
    this.selectNearestLockedIndex(refPt);
    return true;
  }

  pinPassPoint(point, solutions) {
    this.pinnedPassPoint = point.clone();
    this.hoveredPassPoint = point.clone();
    this.tttSolutions = solutions;
    this.tttSolutionIndex = 0;
    this._tttCacheKey = `TTP:${point.x.toFixed(4)},${point.y.toFixed(4)}`;
  }

  _buildTttCacheKey(firstHit, secondHit, hit3) {
    const p1 = this._resolvePaperItem(firstHit?.entity);
    const p2 = this._resolvePaperItem(secondHit?.entity);
    const p3 = this._resolvePaperItem(hit3?.entity);
    const id1 = p1?.data?.id || p1?.id || '1';
    const id2 = p2?.data?.id || p2?.id || '2';
    const id3 = p3?.data?.id || p3?.id || '3';
    return `${id1}:${firstHit?.kind}:${firstHit?.curveIndex}|${id2}:${secondHit?.kind}:${secondHit?.curveIndex}|${id3}:${hit3?.kind}:${hit3?.curveIndex}`;
  }

  _findClosestSolutionIndex(solutions, refSolution) {
    if (!Array.isArray(solutions) || solutions.length === 0 || !refSolution?.center) return 0;
    let bestIdx = 0;
    let bestScore = Infinity;
    solutions.forEach((cand, idx) => {
      const score = cand.center.getDistance(refSolution.center) + Math.abs(cand.radius - refSolution.radius);
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  _findPassPointTarget(firstHit, secondHit, targetPt, activeSnap = null) {
    if (!targetPt || !firstHit || !secondHit) return null;
    const ignoredSnapTypes = new Set(['nearest', 'tangent', 'perpendicular', 'grid']);

    if (activeSnap?.point && activeSnap.type && !ignoredSnapTypes.has(activeSnap.type)) {
      return { point: activeSnap.point.clone(), snapType: activeSnap.type };
    }

    const osnapEngine = this.service?.osnapEngine || this.runtime?.osnapEngine;
    if (osnapEngine && typeof osnapEngine.calculateOsnap === 'function') {
      const snap = osnapEngine.calculateOsnap(targetPt, null, {
        filterOverrides: { nearest: false, tangent: false, perpendicular: false }
      });
      if (snap?.point && snap.type && !ignoredSnapTypes.has(snap.type)) {
        return { point: snap.point.clone(), snapType: snap.type };
      }
    }

    const tol = 14 / (this.paper.view?.zoom || 1);
    let bestPt = null;
    let bestDist = tol;
    for (const rawEnt of this.service?.entities || []) {
      const ent = rawEnt?.paperItem || rawEnt;
      if (!ent || ent.visible === false || !ent.data?.isPointEntity || !ent.position) continue;
      if (this.runtime.layerManager && !this.runtime.layerManager.isEntityInteractive(ent)) continue;
      const d = ent.position.getDistance(targetPt);
      if (d <= bestDist) {
        bestDist = d;
        bestPt = ent.position.clone();
      }
    }
    return bestPt ? { point: bestPt, snapType: 'point' } : null;
  }

  _resolveHoveredTtp(firstHit, secondHit, targetPt, activeSnap = null) {
    const passTarget = this.pinnedPassPoint
      ? { point: this.pinnedPassPoint.clone(), snapType: 'point' }
      : this._findPassPointTarget(firstHit, secondHit, targetPt, activeSnap);
    if (!passTarget) return null;

    const pt = passTarget.point;
    const cacheKey = `TTP:${pt.x.toFixed(4)},${pt.y.toFixed(4)}`;
    if (cacheKey !== this._tttCacheKey) {
      const prevActive = this.tttSolutions[this.tttSolutionIndex] || null;
      const solved = CircleTangentSolver.solveTTP(firstHit, secondHit, pt, this.service);
      this._tttCacheKey = cacheKey;
      this.tttSolutions = solved?.solutions || [];
      this.tttSolutionIndex = prevActive
        ? this._findClosestSolutionIndex(this.tttSolutions, prevActive)
        : 0;
    }
    if (!this.tttSolutions.length) return null;
    return { passPoint: pt, snapType: passTarget.snapType, solutions: this.tttSolutions };
  }

  _resolveHoveredTtt(firstHit, secondHit, targetPt) {
    if (!targetPt || !firstHit || !secondHit) return null;
    const tol = 14 / (this.paper.view?.zoom || 1);
    const hit3 = CircleTangentSolver.pickTangentTargetAt(this.service, targetPt, tol, this.runtime.layerManager);
    if (!hit3?.entity) return null;
    if (this.isSamePrimitiveTarget(hit3, firstHit) || this.isSamePrimitiveTarget(hit3, secondHit)) {
      return null;
    }

    const cacheKey = this._buildTttCacheKey(firstHit, secondHit, hit3);
    if (cacheKey !== this._tttCacheKey) {
      const prevActive = this.tttSolutions[this.tttSolutionIndex] || null;
      const solved = CircleTangentSolver.solveTTT(firstHit, secondHit, hit3, this.service);
      this._tttCacheKey = cacheKey;
      this.tttSolutions = solved?.solutions || [];
      this.tttSolutionIndex = prevActive
        ? this._findClosestSolutionIndex(this.tttSolutions, prevActive)
        : 0;
    }
    if (!this.tttSolutions.length) return null;
    return { hit3, solutions: this.tttSolutions };
  }

  resolveRadiusStepPreview(firstHit, secondHit, targetPt, { preserveLockedIndex = false, activeSnap = null } = {}) {
    if (this.lockedRadius !== null) {
      this.clearThirdTangentState();
      if (!preserveLockedIndex && targetPt) {
        this.selectNearestLockedIndex(targetPt);
      }
      const active = this.getActiveLockedSolution();
      const alternatives = this.lockedSolutions.filter((_, idx) => idx !== this.lockedSolutionIndex);
      return { active, alternatives, hoveredEntity: null, snapMarker: null, hudPoint: targetPt, countChanged: false };
    }

    if (preserveLockedIndex && this.tttSolutions.length > 0 && (this.hoveredPassPoint || this.hoveredThirdHit)) {
      const idx = Math.max(0, Math.min(this.tttSolutionIndex, this.tttSolutions.length - 1));
      this.tttSolutionIndex = idx;
      if (this.hoveredPassPoint) {
        const rawSol = this.tttSolutions[idx];
        return {
          active: rawSol ? { ...rawSol, tan3: null } : null,
          alternatives: this.tttSolutions.filter((_, i) => i !== idx),
          hoveredEntity: null,
          snapMarker: { point: this.hoveredPassPoint, type: 'point' },
          hudPoint: this.hoveredPassPoint,
          countChanged: false
        };
      }
      return {
        active: this.tttSolutions[idx],
        alternatives: this.tttSolutions.filter((_, i) => i !== idx),
        hoveredEntity: this.hoveredThirdHit.entity,
        snapMarker: null,
        hudPoint: this.hoveredThirdHit.point,
        countChanged: false
      };
    }

    const prevTttCount = this.tttSolutions.length;
    const ttpRes = this._resolveHoveredTtp(firstHit, secondHit, targetPt, activeSnap);
    const tttRes = ttpRes ? null : this._resolveHoveredTtt(firstHit, secondHit, targetPt);

    if (ttpRes) {
      this.hoveredThirdHit = null;
      this.hoveredPassPoint = ttpRes.passPoint;
      if (this.pinnedPassPoint && !preserveLockedIndex && targetPt && ttpRes.solutions.length > 1) {
        let bestIdx = 0;
        let bestDist = Infinity;
        ttpRes.solutions.forEach((cand, i) => {
          const d = cand.center.getDistance(targetPt);
          if (d < bestDist) { bestDist = d; bestIdx = i; }
        });
        this.tttSolutionIndex = bestIdx;
      }
      const idx = Math.max(0, Math.min(this.tttSolutionIndex, ttpRes.solutions.length - 1));
      this.tttSolutionIndex = idx;
      const rawSol = ttpRes.solutions[idx];
      return {
        active: rawSol ? { ...rawSol, tan3: null } : null,
        alternatives: ttpRes.solutions.filter((_, i) => i !== idx),
        hoveredEntity: null,
        snapMarker: { point: ttpRes.passPoint, type: ttpRes.snapType },
        hudPoint: ttpRes.passPoint,
        countChanged: prevTttCount !== ttpRes.solutions.length
      };
    }

    if (tttRes) {
      this.hoveredPassPoint = null;
      this.hoveredThirdHit = tttRes.hit3;
      const idx = Math.max(0, Math.min(this.tttSolutionIndex, tttRes.solutions.length - 1));
      this.tttSolutionIndex = idx;
      return {
        active: tttRes.solutions[idx],
        alternatives: tttRes.solutions.filter((_, i) => i !== idx),
        hoveredEntity: tttRes.hit3.entity,
        snapMarker: null,
        hudPoint: tttRes.hit3.point,
        countChanged: prevTttCount !== tttRes.solutions.length
      };
    }

    this.clearThirdTangentState();
    return {
      active: this.resolveSolutionNearPoint(firstHit, secondHit, targetPt),
      alternatives: [],
      hoveredEntity: null,
      snapMarker: null,
      hudPoint: targetPt,
      countChanged: prevTttCount > 0
    };
  }
}
