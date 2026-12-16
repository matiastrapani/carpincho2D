/**
 * tools/transform/TransformSnapshotHelper.js - Captura, restauración y rotación de snapshots de entidades, subelementos y rectángulos
 */

export class TransformSnapshotHelper {
  constructor(cadService) {
    if (!cadService) {
      throw new Error('TransformSnapshotHelper requiere una instancia válida de cadService.');
    }
    this.service = cadService;
  }

  buildSnapshotState(domain, paperItem) {
    const hasDomainTransform = Boolean(domain && typeof domain.getTransformState === 'function');
    const snapshotItem = !hasDomainTransform && typeof paperItem.clone === 'function'
      ? paperItem.clone({ insert: false })
      : null;
    const state = hasDomainTransform
      ? domain.getTransformState()
      : {
          position: paperItem.position ? paperItem.position.clone() : null,
          matrix: paperItem.matrix ? paperItem.matrix.clone() : null,
          rotation: paperItem.rotation || 0
        };
    if (snapshotItem) state._snapshotItem = snapshotItem;
    return state;
  }

  resolveRectDomain(ent) {
    if (!ent) return null;
    const domain =
      (ent.type === 'rectangle' ? ent : null) ||
      ent.data?.entity ||
      ent.paperItem?.data?.entity ||
      null;
    return domain?.type === 'rectangle' && typeof domain.beginRectEdit === 'function' ? domain : null;
  }

  captureFromPlan(plan) {
    const sourceEntries = plan.rawEntities
      .map((raw) => {
        const domain = this.service._resolveDomainEntity(raw);
        const paperItem = raw?.paperItem || raw;
        if (!paperItem) return null;
        const initialState = this.buildSnapshotState(domain, paperItem);
        return { entity: domain || paperItem, domain, paperItem, initialState };
      })
      .filter(Boolean);

    const rectSubElementTargets = [];
    const handledRectPaperItems = new Set(
      sourceEntries.map((e) => e.paperItem).filter(Boolean)
    );

    const rectSegmentsByPath = new Map();
    plan.validSegments.forEach((seg) => {
      const pathItem = seg?.path;
      if (!pathItem || handledRectPaperItems.has(pathItem)) return;
      if (!rectSegmentsByPath.has(pathItem)) {
        rectSegmentsByPath.set(pathItem, []);
      }
      rectSegmentsByPath.get(pathItem).push(seg);
    });

    rectSegmentsByPath.forEach((rectSegs, rectPaperItem) => {
      const rectEnt = this.resolveRectDomain(rectPaperItem);
      if (!rectEnt || !(rectEnt.isAffineRectangle?.() || rectEnt.isOrthogonalRectangle?.())) return;

      const hasHandlesOnRect = plan.allSelectedHandles.some(
        (h) => h?.segment?.path === rectPaperItem
      );
      if (hasHandlesOnRect) return;

      const cornerIndices = Array.from(
        new Set(
          rectSegs
            .map((s) => rectEnt.getSegmentCornerIndex(s))
            .filter((idx) => idx >= 0 && idx < 4)
        )
      );
      const corners = rectEnt.corners || [];
      const selectedCurvesCount = Array.isArray(rectPaperItem.curves)
        ? rectPaperItem.curves.filter((c) => this.service.isSelectedCurve?.(c)).length
        : 0;

      const hasOppositePair =
        cornerIndices.length === 2 &&
        ((cornerIndices[0] + 2) % 4) === cornerIndices[1];

      const hasConsecutiveEdgesOrMulti =
        selectedCurvesCount >= 2 || cornerIndices.length >= 3;

      if (hasOppositePair || hasConsecutiveEdgesOrMulti) {
        const initialState = this.buildSnapshotState(rectEnt, rectPaperItem);
        sourceEntries.push({
          entity: rectEnt,
          domain: rectEnt,
          paperItem: rectPaperItem,
          initialState
        });
        handledRectPaperItems.add(rectPaperItem);
        return;
      }

      if (!rectEnt.isOrthogonalRectangle?.()) return;

      if (cornerIndices.length === 1) {
        const cIdx = cornerIndices[0];
        const initialAnchorPt = (corners[cIdx] || rectSegs[0].point).clone();
        if (rectEnt.beginRectEdit('vertex', { segment: rectSegs[0], cornerIndex: cIdx }, initialAnchorPt)) {
          rectSubElementTargets.push({
            domain: rectEnt,
            paperItem: rectPaperItem,
            mode: 'vertex',
            initialAnchorPt,
            initialState: rectEnt.getInitialRectTransformState()
          });
          handledRectPaperItems.add(rectPaperItem);
        }
      } else if (cornerIndices.length === 2) {
        const [c0, c1] = cornerIndices;
        const isAdjacent = ((c0 + 1) % 4) === c1 || ((c1 + 1) % 4) === c0;
        if (isAdjacent) {
          const edgeIndex = ((c0 + 1) % 4) === c1 ? c0 : c1;
          const pA = corners[edgeIndex] || rectSegs[0].point;
          const pB = corners[(edgeIndex + 1) % 4] || rectSegs[1].point;
          const initialAnchorPt = pA.add(pB).multiply(0.5);
          if (rectEnt.beginRectEdit('edge', { edgeIndex, segment: rectSegs[0] }, initialAnchorPt)) {
            rectSubElementTargets.push({
              domain: rectEnt,
              paperItem: rectPaperItem,
              mode: 'edge',
              initialAnchorPt,
              initialState: rectEnt.getInitialRectTransformState()
            });
            handledRectPaperItems.add(rectPaperItem);
          }
        }
      }
    });

    const pathMap = new Map();
    const ensurePathGroup = (pathItem) => {
      if (!pathMap.has(pathItem)) {
        const domain = this.service._resolveDomainEntity(pathItem);
        pathMap.set(pathItem, {
          entity: domain || pathItem,
          domain,
          paperItem: pathItem,
          initialState: this.buildSnapshotState(domain, pathItem),
          segments: [],
          handles: []
        });
      }
      return pathMap.get(pathItem);
    };

    plan.validSegments.forEach((seg) => {
      if (handledRectPaperItems.has(seg.path)) return;
      const group = ensurePathGroup(seg.path);
      const hasHandleIn = plan.allSelectedHandles.some((h) => h?.segment === seg && h.type === 'handleIn');
      const hasHandleOut = plan.allSelectedHandles.some((h) => h?.segment === seg && h.type === 'handleOut');
      group.segments.push({
        segment: seg,
        initialPt: seg.point.clone(),
        initialHandleIn: seg.handleIn.clone(),
        initialHandleOut: seg.handleOut.clone(),
        hasHandleIn,
        hasHandleOut
      });
    });

    plan.validHandles.forEach((h) => {
      if (handledRectPaperItems.has(h.segment.path)) return;
      const group = ensurePathGroup(h.segment.path);
      group.handles.push({
        segment: h.segment,
        handleType: h.type,
        initialVector: h.segment[h.type].clone()
      });
    });

    const parametricGripTargets = (plan.parametricGripTargets || [])
      .map((entry) => {
        const { domain, paperItem, gripId } = entry;
        if (!domain || !paperItem || !gripId || typeof domain.getGrips !== 'function') return null;
        const { grips } = domain.getGrips();
        const gripDef = (grips || []).find((g) => g.id === gripId);
        if (!gripDef?.point) return null;
        return {
          entity: domain,
          domain,
          paperItem,
          gripId,
          initialGripPt: gripDef.point.clone(),
          initialState: this.buildSnapshotState(domain, paperItem)
        };
      })
      .filter(Boolean);

    return {
      sourceEntries,
      sourceSegmentChains: plan.segmentChains,
      looseSubElementsCount: plan.looseCount,
      rectSubElementTargets,
      parametricGripTargets,
      subElementTargets: Array.from(pathMap.values())
    };
  }

  applyStateToEntry(entry, state) {
    if (!entry || !state) return;
    if (entry.domain && typeof entry.domain.applyTransformState === 'function') {
      entry.domain.applyTransformState(state);
      return;
    }
    const snap = state._snapshotItem;
    if (snap && entry.paperItem) {
      if (Array.isArray(snap.segments) && Array.isArray(entry.paperItem.segments)) {
        if (snap.segments.length === entry.paperItem.segments.length) {
          snap.segments.forEach((s, idx) => {
            const targetSeg = entry.paperItem.segments[idx];
            targetSeg.point = s.point.clone();
            targetSeg.handleIn = s.handleIn.clone();
            targetSeg.handleOut = s.handleOut.clone();
          });
        } else {
          entry.paperItem.segments = snap.segments.map((s) => s.clone());
        }
        entry.paperItem.closed = snap.closed;
      }
      if (snap.matrix && entry.paperItem.matrix) {
        entry.paperItem.matrix = snap.matrix.clone();
      } else if (snap.position) {
        entry.paperItem.position = snap.position.clone();
      }
      return;
    }
    if (state.matrix && entry.paperItem?.matrix) {
      entry.paperItem.matrix = state.matrix.clone();
    } else if (entry.paperItem && state.position) {
      entry.paperItem.position = state.position.clone();
    }
  }

  restoreInitialStates({ sourceEntries = [], rectSubElementTargets = [], parametricGripTargets = [], subElementTargets = [] }) {
    sourceEntries.forEach((entry) => {
      this.applyStateToEntry(entry, entry.initialState);
    });
    rectSubElementTargets.forEach((entry) => {
      entry.domain?.applyTransformState?.(entry.initialState);
    });
    parametricGripTargets.forEach((entry) => {
      this.applyStateToEntry(entry, entry.initialState);
    });
    subElementTargets.forEach((group) => {
      group.segments.forEach((s) => {
        s.segment.point = s.initialPt.clone();
        s.segment.handleIn = s.initialHandleIn.clone();
        s.segment.handleOut = s.initialHandleOut.clone();
      });
      group.handles.forEach((h) => {
        h.segment[h.handleType] = h.initialVector.clone();
      });
    });
  }

  rotateSubElements(subElementTargets, paperAngle, pivotPoint) {
    subElementTargets.forEach((group) => {
      group.segments.forEach((s) => {
        const newPt = s.initialPt.rotate(paperAngle, pivotPoint);
        s.segment.point = newPt;
        const keepHandleInFixed = s.hasHandleOut && !s.hasHandleIn;
        const keepHandleOutFixed = s.hasHandleIn && !s.hasHandleOut;

        if (s.initialHandleIn && !s.initialHandleIn.isZero()) {
          s.segment.handleIn = keepHandleInFixed
            ? s.initialPt.add(s.initialHandleIn).subtract(newPt)
            : s.initialHandleIn.rotate(paperAngle);
        }
        if (s.initialHandleOut && !s.initialHandleOut.isZero()) {
          s.segment.handleOut = keepHandleOutFixed
            ? s.initialPt.add(s.initialHandleOut).subtract(newPt)
            : s.initialHandleOut.rotate(paperAngle);
        }
      });
      group.handles.forEach((h) => {
        const worldTip = h.segment.point.add(h.initialVector);
        const rotatedTip = worldTip.rotate(paperAngle, pivotPoint);
        h.segment[h.handleType] = rotatedTip.subtract(h.segment.point);
      });
    });
  }

  rotateParametricGrips(parametricGripTargets, paperAngle, pivotPoint) {
    (parametricGripTargets || []).forEach((entry) => {
      if (!entry?.domain) return;
      if (typeof entry.domain.rotate === 'function') {
        if (entry.initialState) {
          this.applyStateToEntry(entry, entry.initialState);
        }
        entry.domain.rotate(paperAngle, pivotPoint);
        return;
      }
      const rotatedGripPt = entry.initialGripPt.rotate(paperAngle, pivotPoint);
      entry.domain.startTransform();
      entry.domain.onGripDrag(entry.gripId, rotatedGripPt, entry.initialGripPt, {});
      entry.domain.endTransform();
    });
  }

  buildIgnoreContext({ sourceEntries = [], subElementTargets = [], rectSubElementTargets = [], parametricGripTargets = [] }) {
    const entitySet = new Set(
      [
        ...sourceEntries.map((e) => e.paperItem),
        ...parametricGripTargets.map((e) => e.paperItem)
      ].filter(Boolean)
    );
    const segSet = new Set();
    const handleList = [];

    subElementTargets.forEach((group) => {
      const pathSegs = group.paperItem?.segments || [];
      const movingSegs = (group.segments || []).map((s) => s.segment).filter(Boolean);
      movingSegs.forEach((seg) => segSet.add(seg));
      if (group.paperItem && pathSegs.length > 0 && movingSegs.length >= pathSegs.length) {
        entitySet.add(group.paperItem);
      }
      (group.handles || []).forEach((h) => {
        if (h.segment && h.handleType) {
          handleList.push({ segment: h.segment, type: h.handleType });
        }
      });
    });

    rectSubElementTargets.forEach((entry) => {
      const paperItem = entry.paperItem;
      const segs = paperItem?.segments || [];
      const editSession = entry.domain?._editSession;
      if (!editSession) return;
      if (entry.mode === 'edge') {
        const { i0, i1 } = editSession;
        if (segs[i0]) segSet.add(segs[i0]);
        if (segs[i1]) segSet.add(segs[i1]);
      } else if (entry.mode === 'vertex') {
        const { vIdx, uIdx, vAdjIdx } = editSession;
        if (segs[vIdx]) segSet.add(segs[vIdx]);
        if (segs[uIdx]) segSet.add(segs[uIdx]);
        if (segs[vAdjIdx]) segSet.add(segs[vAdjIdx]);
      }
    });

    return {
      ignoreEntities: Array.from(entitySet),
      ignoreSegments: Array.from(segSet),
      ignoreHandles: handleList
    };
  }
}
