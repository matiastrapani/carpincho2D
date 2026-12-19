/**
 * services/selection/SubSelectionManager.js - Gestor de sub-selección (segmentos, curvas, handles y grips paramétricos)
 */

export class SubSelectionManager {
  constructor({
    resolveEntity,
    resolvePaperItem,
    isEntityInteractive,
    isParametricPath
  } = {}) {
    if (
      typeof resolveEntity !== 'function' ||
      typeof resolvePaperItem !== 'function' ||
      typeof isEntityInteractive !== 'function' ||
      typeof isParametricPath !== 'function'
    ) {
      throw new Error('SubSelectionManager requiere resolveEntity, resolvePaperItem, isEntityInteractive e isParametricPath.');
    }

    this._resolveEntity = resolveEntity;
    this._resolvePaperItem = resolvePaperItem;
    this._isEntityInteractive = isEntityInteractive;
    this._isParametricPath = isParametricPath;

    this.selectedSegments = [];
    this.selectedHandles = [];
    this.selectedCurves = [];
    this.selectedParametricGrips = [];
    this._explicitlyDeselectedCurves = new Set();
  }

  get totalCount() {
    return (
      this.selectedSegments.length +
      this.selectedHandles.length +
      this.selectedCurves.length +
      this.selectedParametricGrips.length
    );
  }

  _syncRectangleCornersFromSegments(affectedPaths = null) {
    const paths = affectedPaths
      ? Array.from(affectedPaths)
      : Array.from(new Set((this.selectedSegments || []).map((s) => s?.path).filter(Boolean)));

    paths.forEach((path) => {
      const domain = this._resolveEntity(path);
      if (domain?.type !== 'rectangle' || typeof domain.setSelectedCorners !== 'function') return;
      const cornerIndices = Array.from(
        new Set(
          this.selectedSegments
            .filter((s) => s?.path === path)
            .map((s) => domain.getSegmentCornerIndex(s))
            .filter((idx) => idx >= 0 && idx < 4)
        )
      );
      domain.setSelectedCorners(cornerIndices);
    });
  }

  clearAll({ clearExplicitCurves = true } = {}) {
    const prevPaths = new Set((this.selectedSegments || []).map((s) => s?.path).filter(Boolean));
    this.selectedSegments = [];
    this.selectedHandles = [];
    this.selectedParametricGrips = [];
    this.deselectAllCurves({ clearExplicit: clearExplicitCurves });
    this._syncRectangleCornersFromSegments(prevPaths);
  }

  // --- HANDLES (TIRADORES BÉZIER) ---

  selectHandle(segment, type, addToSelection = false) {
    if (!segment || !segment.path || !type) return false;
    if (!this._isEntityInteractive(segment.path)) return false;
    if (this._isParametricPath(segment.path)) return false;

    if (!addToSelection) {
      this.deselectAllHandles();
      this.selectedParametricGrips = [];
    }

    const exists = this.selectedHandles.some((h) => h.segment === segment && h.type === type);
    if (!exists) {
      this.selectedHandles.push({ segment, type });
    }

    return true;
  }

  selectHandles(handles, addToSelection = false) {
    const list = Array.isArray(handles) ? handles : [];

    if (!addToSelection) {
      this.selectedSegments = [];
      this.deselectAllHandles();
      this.selectedParametricGrips = [];
      this.deselectAllCurves();
    }

    let changed = !addToSelection;

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const segment = item?.segment;
      const type = item?.type;
      if (!segment || !segment.path || !type) continue;
      if (!this._isEntityInteractive(segment.path)) continue;
      if (this._isParametricPath(segment.path)) continue;

      const exists = this.selectedHandles.some((h) => h.segment === segment && h.type === type);
      if (exists) continue;

      this.selectedHandles.push({ segment, type });
      changed = true;
    }

    return changed;
  }

  deselectHandle(segment, type) {
    this.selectedHandles = this.selectedHandles.filter((h) => !(h.segment === segment && h.type === type));
  }

  deselectAllHandles() {
    this.selectedHandles = [];
  }

  isSelectedHandle(segment, type) {
    return this.selectedHandles.some((h) => h.segment === segment && h.type === type);
  }

  // --- SEGMENTOS Y CURVAS ---

  _getCurveSignature(curve) {
    if (!curve) return null;
    const s1 = curve.segment1;
    const s2 = curve.segment2;
    const path = s1?.path || s2?.path || curve.path || null;
    if (!path) return null;
    const i1 = typeof s1?.index === 'number' && s1.index >= 0 ? s1.index : -1;
    const i2 = typeof s2?.index === 'number' && s2.index >= 0 ? s2.index : -1;
    if (i1 !== -1 && i2 !== -1) {
      const [a, b] = i1 < i2 ? [i1, i2] : [i2, i1];
      return `${path.id ?? 'p'}:${a}-${b}`;
    }
    return null;
  }

  _isSameCurve(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    const sigA = this._getCurveSignature(a);
    const sigB = this._getCurveSignature(b);
    return Boolean(sigA && sigB && sigA === sigB);
  }

  _isExplicitlyDeselectedCurve(curve) {
    if (!curve || this._explicitlyDeselectedCurves.size === 0) return false;
    if (this._explicitlyDeselectedCurves.has(curve)) return true;
    const sig = this._getCurveSignature(curve);
    if (!sig) return false;
    for (const entry of this._explicitlyDeselectedCurves) {
      if (entry && entry._sig === sig) return true;
    }
    return false;
  }

  _clearExplicitDeselectionForSegment(segment) {
    if (!segment || this._explicitlyDeselectedCurves.size === 0) return;
    for (const curve of Array.from(this._explicitlyDeselectedCurves)) {
      if (curve && (curve.segment1 === segment || curve.segment2 === segment)) {
        this._explicitlyDeselectedCurves.delete(curve);
      }
    }
  }

  _syncCurvesForSelectedSegments(path) {
    if (!path || !Array.isArray(path.curves)) return;
    path.curves.forEach((curve) => {
      const s1 = curve?.segment1;
      const s2 = curve?.segment2;
      if (!s1 || !s2) return;
      if (this.selectedSegments.includes(s1) && this.selectedSegments.includes(s2)) {
        const explicitlyDeselected = this._isExplicitlyDeselectedCurve(curve);
        if (!explicitlyDeselected && !this.selectedCurves.some((c) => this._isSameCurve(c, curve))) {
          this.selectedCurves.push(curve);
        }
      } else if (this.selectedCurves.includes(curve)) {
        const idx = this.selectedCurves.indexOf(curve);
        if (idx !== -1) this.selectedCurves.splice(idx, 1);
      }
    });
  }

  selectSegment(segment, addToSelection = false) {
    if (!segment || !segment.path) return false;
    if (!this._isEntityInteractive(segment.path)) return false;
    if (this._isParametricPath(segment.path)) return false;

    const prevPaths = new Set((this.selectedSegments || []).map((s) => s?.path).filter(Boolean));
    if (!addToSelection) {
      this.selectedSegments = [];
      this.selectedParametricGrips = [];
      this.deselectAllCurves();
    }

    if (!this.selectedSegments.includes(segment)) {
      this.selectedSegments.push(segment);
    }
    prevPaths.add(segment.path);

    this._clearExplicitDeselectionForSegment(segment);
    this._syncCurvesForSelectedSegments(segment.path);
    this._syncRectangleCornersFromSegments(prevPaths);
    return true;
  }

  selectSegments(segments, addToSelection = false) {
    const list = Array.isArray(segments) ? segments : [];
    const prevPaths = new Set((this.selectedSegments || []).map((s) => s?.path).filter(Boolean));

    if (!addToSelection) {
      this.selectedSegments = [];
      this.selectedParametricGrips = [];
      this.deselectAllCurves();
    }

    const selectedSet = new Set(this.selectedSegments);
    const affectedPaths = new Set();
    let changed = !addToSelection;

    for (let i = 0; i < list.length; i++) {
      const segment = list[i];
      if (!segment || !segment.path || selectedSet.has(segment)) continue;
      if (!this._isEntityInteractive(segment.path)) continue;
      if (this._isParametricPath(segment.path)) continue;

      this.selectedSegments.push(segment);
      selectedSet.add(segment);
      affectedPaths.add(segment.path);
      this._clearExplicitDeselectionForSegment(segment);
      changed = true;
    }

    affectedPaths.forEach((p) => prevPaths.add(p));
    affectedPaths.forEach((path) => this._syncCurvesForSelectedSegments(path));
    this._syncRectangleCornersFromSegments(prevPaths);
    return changed;
  }

  deselectSegment(segment) {
    let changed = false;
    const affectedPaths = new Set();
    if (segment?.path) affectedPaths.add(segment.path);
    const index = this.selectedSegments.indexOf(segment);
    if (index !== -1) {
      this.selectedSegments.splice(index, 1);
      changed = true;
    }

    const seenCurves = new Set();
    const addAffectedCurve = (curve) => {
      if (!curve || seenCurves.has(curve)) return;
      if (curve.segment1 === segment || curve.segment2 === segment) {
        seenCurves.add(curve);
        this._explicitlyDeselectedCurves.add(curve);
        const curveIdx = this.selectedCurves.indexOf(curve);
        if (curveIdx !== -1) {
          this.selectedCurves.splice(curveIdx, 1);
          changed = true;
        }
      }
    };

    if (segment && Array.isArray(this.selectedCurves) && this.selectedCurves.length > 0) {
      this.selectedCurves = this.selectedCurves.filter((curve) => {
        if (!curve) return false;
        if (curve.segment1 === segment || curve.segment2 === segment) {
          addAffectedCurve(curve);
          changed = true;
          return false;
        }
        return true;
      });
    }
    if (segment && Array.isArray(segment.path?.curves)) {
      segment.path.curves.forEach((curve) => {
        if (curve && (curve.segment1 === segment || curve.segment2 === segment)) {
          addAffectedCurve(curve);
          changed = true;
        }
      });
    }

    if (segment && this._explicitlyDeselectedCurves.size > 0) {
      const segPath = segment.path || null;
      const segIdx = typeof segment.index === 'number' ? segment.index : -1;
      for (const curve of Array.from(this._explicitlyDeselectedCurves)) {
        if (
          curve &&
          (curve.segment1 === segment ||
            curve.segment2 === segment ||
            (segPath &&
              curve.path === segPath &&
              segIdx !== -1 &&
              typeof curve._a === 'number' &&
              typeof curve._b === 'number' &&
              (curve._a === segIdx || curve._b === segIdx)))
        ) {
          this._explicitlyDeselectedCurves.delete(curve);
          changed = true;
        }
      }
    }

    if (changed) {
      this._syncRectangleCornersFromSegments(affectedPaths);
    }
    return changed;
  }

  deselectAllSegments() {
    const prevPaths = new Set((this.selectedSegments || []).map((s) => s?.path).filter(Boolean));
    this.selectedSegments = [];
    this.deselectAllCurves();
    this._syncRectangleCornersFromSegments(prevPaths);
  }

  isSelectedCurve(curve) {
    if (!curve) return false;
    if (this.selectedCurves.some((c) => this._isSameCurve(c, curve))) return true;
    if (this._isExplicitlyDeselectedCurve(curve)) return false;
    const s1 = curve.segment1;
    const s2 = curve.segment2;
    return Boolean(s1 && s2 && this.selectedSegments.includes(s1) && this.selectedSegments.includes(s2));
  }

  selectCurve(curve, addToSelection = false) {
    if (!curve) return false;
    const parentPath = curve.segment1?.path || curve.segment2?.path;
    if (!parentPath || !this._isEntityInteractive(parentPath)) return false;
    if (this._isParametricPath(parentPath)) return false;

    if (!addToSelection) {
      this.selectedCurves = [];
      this.selectedParametricGrips = [];
    }

    if (!this.selectedCurves.some((c) => this._isSameCurve(c, curve))) {
      this.selectedCurves.push(curve);
    }

    this._explicitlyDeselectedCurves.delete(curve);
    const sig = this._getCurveSignature(curve);
    if (sig && this._explicitlyDeselectedCurves.size > 0) {
      for (const entry of Array.from(this._explicitlyDeselectedCurves)) {
        if (entry && entry._sig === sig) {
          this._explicitlyDeselectedCurves.delete(entry);
        }
      }
    }

    return true;
  }

  _isSegmentStillActive(segment, excludedCurve) {
    if (!segment) return false;
    const hasSelectedHandle = this.selectedHandles.some((h) => h && h.segment === segment);
    if (hasSelectedHandle) return true;

    const curves = segment.path?.curves;
    if (Array.isArray(curves)) {
      return curves.some((otherCurve) => {
        if (!otherCurve || this._isSameCurve(otherCurve, excludedCurve)) return false;
        if (otherCurve.segment1 !== segment && otherCurve.segment2 !== segment) return false;
        return this.isSelectedCurve(otherCurve);
      });
    }

    return false;
  }

  deselectCurve(curve) {
    if (!curve) return false;
    let changed = false;
    const prevLen = this.selectedCurves.length;
    this.selectedCurves = this.selectedCurves.filter((c) => !this._isSameCurve(c, curve));
    if (this.selectedCurves.length !== prevLen) {
      changed = true;
    }
    const sig = this._getCurveSignature(curve);
    const s1 = curve.segment1;
    const s2 = curve.segment2;
    const i1 = typeof s1?.index === 'number' ? s1.index : -1;
    const i2 = typeof s2?.index === 'number' ? s2.index : -1;
    const [a, b] = i1 !== -1 && i2 !== -1 ? (i1 < i2 ? [i1, i2] : [i2, i1]) : [-1, -1];
    const alreadyMarked =
      this._explicitlyDeselectedCurves.has(curve) ||
      (sig && Array.from(this._explicitlyDeselectedCurves).some((e) => e && e._sig === sig));
    if (!alreadyMarked) {
      const record = {
        curve,
        path: s1?.path || s2?.path || curve.path || null,
        _sig: sig,
        _a: a,
        _b: b
      };
      this._explicitlyDeselectedCurves.add(record);
      changed = true;
    }
    [curve.segment1, curve.segment2].filter(Boolean).forEach((seg) => {
      if (this.selectedSegments.includes(seg) && !this._isSegmentStillActive(seg, curve)) {
        const segIdx = this.selectedSegments.indexOf(seg);
        if (segIdx !== -1) {
          this.selectedSegments.splice(segIdx, 1);
          changed = true;
        }
      }
    });
    return changed;
  }

  deselectAllCurves({ clearExplicit = true } = {}) {
    this.selectedCurves = [];
    if (clearExplicit) {
      this._explicitlyDeselectedCurves.clear();
    }
  }

  // --- GRIPS PARAMÉTRICOS ---

  isSelectedParametricGrip(entity, gripId) {
    const paperItem = this._resolvePaperItem(entity);
    if (!paperItem || !gripId) return false;
    return this.selectedParametricGrips.some(
      (g) => this._resolvePaperItem(g.entity) === paperItem && g.gripId === gripId
    );
  }

  selectParametricGrip(entity, gripId, addToSelection = false) {
    const domain = this._resolveEntity(entity);
    const paperItem = this._resolvePaperItem(domain);
    const isParametric = typeof domain?.hasParametricGrips === 'function'
      ? domain.hasParametricGrips()
      : (domain?.type === 'circle' || domain?.type === 'arc' || domain?.type === 'ellipse');
    if (!domain || !isParametric || !paperItem || !gripId || !this._isEntityInteractive(paperItem)) {
      return false;
    }

    if (!addToSelection) {
      this.selectedSegments = [];
      this.selectedHandles = [];
      this.deselectAllCurves();
      this.selectedParametricGrips = [];
    }

    if (!this.isSelectedParametricGrip(domain, gripId)) {
      this.selectedParametricGrips.push({ entity: domain, gripId });
    }

    return true;
  }

  selectParametricGrips(entries, addToSelection = false) {
    const list = Array.isArray(entries) ? entries : [];

    if (!addToSelection) {
      this.selectedSegments = [];
      this.selectedHandles = [];
      this.deselectAllCurves();
      this.selectedParametricGrips = [];
    }

    let changed = !addToSelection;
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const domain = this._resolveEntity(entry?.entity);
      const gripId = entry?.gripId;
      const paperItem = this._resolvePaperItem(domain);
      const isParametric = typeof domain?.hasParametricGrips === 'function'
        ? domain.hasParametricGrips()
        : (domain?.type === 'circle' || domain?.type === 'arc' || domain?.type === 'ellipse');
      if (!domain || !isParametric || !paperItem || !gripId || !this._isEntityInteractive(paperItem)) continue;
      if (this.isSelectedParametricGrip(domain, gripId)) continue;

      this.selectedParametricGrips.push({ entity: domain, gripId });
      changed = true;
    }

    return changed;
  }

  deselectParametricGrip(entity, gripId) {
    const paperItem = this._resolvePaperItem(entity);
    if (!paperItem || !gripId) return false;
    const prevLen = this.selectedParametricGrips.length;
    this.selectedParametricGrips = this.selectedParametricGrips.filter(
      (g) => !(this._resolvePaperItem(g.entity) === paperItem && g.gripId === gripId)
    );
    return this.selectedParametricGrips.length !== prevLen;
  }

  deselectAllParametricGrips() {
    if (this.selectedParametricGrips.length === 0) return false;
    this.selectedParametricGrips = [];
    return true;
  }

  // --- PURGA POR PREDICADO ---

  purgeByPredicate(keepPaperItemFn) {
    this.selectedSegments = this.selectedSegments.filter((seg) => seg?.path && keepPaperItemFn(seg.path));
    this.selectedHandles = this.selectedHandles.filter((h) => h?.segment?.path && keepPaperItemFn(h.segment.path));
    this.selectedParametricGrips = this.selectedParametricGrips.filter((g) => {
      const pItem = this._resolvePaperItem(g?.entity);
      return Boolean(pItem && keepPaperItemFn(pItem));
    });
    this.selectedCurves = this.selectedCurves.filter((curve) => {
      const path = curve?.segment1?.path || curve?.segment2?.path;
      return Boolean(path && keepPaperItemFn(path));
    });
    for (const curve of Array.from(this._explicitlyDeselectedCurves)) {
      const path = curve?.segment1?.path || curve?.segment2?.path;
      if (!path || !keepPaperItemFn(path)) {
        this._explicitlyDeselectedCurves.delete(curve);
      }
    }
  }
}
