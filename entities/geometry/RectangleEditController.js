/**
 * entities/geometry/RectangleEditController.js
 * Controlador de edición interactiva para RectangleEntity:
 * - Edición paramétrica de radios de esquina (grips interiores)
 * - Edición de vértices, aristas y traslación en modo sub-elemento
 * - Renderizado del overlay de jaula virtual, aristas y grips
 */

import { CornerFilletHelper } from './CornerFilletHelper.js';

export class RectangleEditController {
  constructor(rectEntity) {
    this.entity = rectEntity;
    this._editSession = null;
    this._initialCornerRadiusState = null;
    this._activeCornerIndex = null;
  }

  get activeSession() {
    return this._editSession;
  }

  getCornerRadiusGrips(zoom = 1) {
    const rect = this.entity;
    if (!rect.isAffineRectangle()) return [];
    const PointCtor = rect.paper?.Point || rect.paperItem?.position?.constructor;
    return CornerFilletHelper.computeCornerRadiusGrips(rect.corners, rect.cornerRadii, {
      closed: true,
      zoom,
      PointCtor,
      affineFrame: rect._resolveAffineFrame(PointCtor)
    });
  }

  beginCornerRadiusEdit(cornerIndex) {
    const rect = this.entity;
    rect.bakeTransformMatrix();
    this._initialCornerRadiusState = rect._getSnapshot();
    this._activeCornerIndex = ((cornerIndex % 4) + 4) % 4;
  }

  updateCornerRadiusEdit(dragPt, { allCorners = false, cornerIndices = null } = {}) {
    const rect = this.entity;
    if (!dragPt || !Number.isInteger(this._activeCornerIndex)) return 0;

    const baseSnapshot = this._initialCornerRadiusState;
    const baseRadii = CornerFilletHelper.normalizeRadii(baseSnapshot?.cornerRadii || rect.cornerRadii, 4);
    const targetSet = new Set(
      allCorners
        ? [0, 1, 2, 3]
        : (Array.isArray(cornerIndices) && cornerIndices.length > 0 ? cornerIndices : [this._activeCornerIndex])
    );
    targetSet.add(this._activeCornerIndex);

    const corners = rect.corners;
    const affine = rect._resolveAffineFrame();
    const rawRadius = CornerFilletHelper.computeRadiusFromDragPoint(
      this._activeCornerIndex,
      corners,
      dragPt,
      { closed: true, allCorners: targetSet.size === 4, affineFrame: affine }
    );
    const nextRadii = baseRadii.map((r, idx) => (targetSet.has(idx) ? rawRadius : r));

    const effective = CornerFilletHelper.computeEffectiveRadii(
      affine ? affine.localCorners : corners,
      nextRadii,
      { closed: true }
    );
    const appliedRadius = effective[this._activeCornerIndex];
    rect.paperItem.data.cornerRadii = nextRadii.map((r, idx) => (targetSet.has(idx) ? appliedRadius : r));
    rect._rebuildGeometry();
    return appliedRadius;
  }

  endCornerRadiusEdit(shouldCommit = true, lastRadiusCallback = null) {
    const rect = this.entity;
    if (shouldCommit && Number.isInteger(this._activeCornerIndex) && typeof lastRadiusCallback === 'function') {
      const eff = rect.effectiveCornerRadii;
      lastRadiusCallback(eff[this._activeCornerIndex] || 0);
    }
    const initial = this._initialCornerRadiusState;
    this._initialCornerRadiusState = null;
    this._activeCornerIndex = null;
    return initial;
  }

  cancelCornerRadiusEdit() {
    if (this._initialCornerRadiusState) {
      this.entity.applyTransformState(this._initialCornerRadiusState);
    }
    this._initialCornerRadiusState = null;
    this._activeCornerIndex = null;
  }

  applyLastCornerRadius(cornerIndex, lastAppliedRadius, { allCorners = false } = {}) {
    const rect = this.entity;
    const idx = ((cornerIndex % 4) + 4) % 4;
    const targetRadius = Number.isFinite(lastAppliedRadius) && lastAppliedRadius > 0 ? lastAppliedRadius : 0;
    const currentRadii = rect.cornerRadii;
    const nextRadii = allCorners
      ? [targetRadius, targetRadius, targetRadius, targetRadius]
      : currentRadii.map((r, i) => (i === idx ? targetRadius : r));

    const corners = rect.corners;
    const affine = rect._resolveAffineFrame();
    const effective = CornerFilletHelper.computeEffectiveRadii(
      affine ? affine.localCorners : corners,
      nextRadii,
      { closed: true }
    );
    rect.paperItem.data.cornerRadii = allCorners
      ? [effective[idx], effective[idx], effective[idx], effective[idx]]
      : nextRadii.map((r, i) => (i === idx ? effective[idx] : r));
    rect._rebuildGeometry();
    return effective[idx];
  }

  beginRectEdit(mode, target, startPt) {
    const rect = this.entity;
    rect.bakeTransformMatrix();
    const segs = rect.paperItem?.segments;
    const startPoints = rect._getCorners();
    if (startPoints.length < 4 || !startPt || !rect.isAffineRectangle()) return false;

    const center = startPoints[0].add(startPoints[2]).multiply(0.5);
    const width = startPoints[0].getDistance(startPoints[3]);
    const height = startPoints[0].getDistance(startPoints[1]);

    if (mode === 'edge' && (target?.curve || Number.isInteger(target?.edgeIndex))) {
      let i0 = -1;
      let i1 = -1;
      if (Number.isInteger(target.edgeIndex) && target.edgeIndex >= 0 && target.edgeIndex < 4) {
        i0 = target.edgeIndex;
        i1 = (i0 + 1) % 4;
      } else if (target?.curve) {
        const idx1 = rect.getSegmentCornerIndex(target.curve.segment1);
        const idx2 = rect.getSegmentCornerIndex(target.curve.segment2);
        if (idx1 >= 0 && idx2 >= 0 && idx1 !== idx2) {
          i0 = ((idx1 + 1) % 4) === idx2 ? idx1 : (((idx2 + 1) % 4) === idx1 ? idx2 : -1);
          i1 = i0 >= 0 ? (i0 + 1) % 4 : -1;
        }
      }
      if ((i0 < 0 || i1 < 0) && target?.curve) {
        const mid = target.curve.getPointAtTime?.(0.5) || target.curve.point1;
        let bestDist = Infinity;
        for (let e = 0; e < 4; e++) {
          const edgeMid = startPoints[e].add(startPoints[(e + 1) % 4]).multiply(0.5);
          const d = mid ? mid.getDistance(edgeMid) : Infinity;
          if (d < bestDist) {
            bestDist = d;
            i0 = e;
            i1 = (e + 1) % 4;
          }
        }
      }
      if (i0 < 0 || i1 < 0) return false;

      const opp1 = (i1 + 1) % 4;
      const opp0 = (i0 + 3) % 4;

      const spanVec = startPoints[i0].subtract(startPoints[opp0]);
      const spanLen = spanVec.length;
      if (spanLen < 1e-9) return false;
      const spanDir = spanVec.divide(spanLen);

      const perpVec = startPoints[i1].subtract(startPoints[i0]);
      const perpLen = perpVec.length;
      const perpDir = perpLen > 1e-9 ? perpVec.divide(perpLen) : null;

      let edgeNormal = perpDir
        ? new (rect.paper?.Point || startPt.constructor)(-perpDir.y, perpDir.x)
        : spanDir;
      const rawCos = spanDir.dot(edgeNormal);
      if (rawCos < 0) {
        edgeNormal = edgeNormal.multiply(-1);
      }
      const sinAngle = Math.max(0.15, Math.abs(rawCos));

      this._editSession = {
        mode: 'edge',
        startPt: startPt.clone(),
        startPoints,
        i0,
        i1,
        opp0,
        opp1,
        spanLen,
        perpLen,
        perpDir,
        spanDir,
        sinAngle,
        normalDir: edgeNormal,
        initialState: rect._getSnapshot()
      };
      return true;
    }

    if (mode === 'move') {
      this._editSession = {
        mode: 'move',
        startPt: startPt.clone(),
        startPoints,
        initialState: rect._getSnapshot()
      };
      return true;
    }

    if (mode === 'vertex' && (target?.segment || Number.isInteger(target?.cornerIndex))) {
      let vIdx = Number.isInteger(target.cornerIndex)
        ? target.cornerIndex
        : (Array.isArray(segs) ? rect.getSegmentCornerIndex(target.segment) : -1);
      if ((vIdx < 0 || vIdx > 3) && target?.segment?.point) {
        let minDist = Infinity;
        startPoints.forEach((pt, idx) => {
          const d = pt.getDistance(target.segment.point);
          if (d < minDist) {
            minDist = d;
            vIdx = idx;
          }
        });
      }
      if (vIdx < 0 || vIdx > 3) return false;

      this._editSession = {
        mode: 'vertex',
        startPt: startPt.clone(),
        startPoints,
        center,
        width,
        height,
        vIdx,
        uIdx: (vIdx + 1) % 4,
        vAdjIdx: (vIdx + 3) % 4,
        editedVertexPoint: startPoints[vIdx].clone(),
        oppIdx: (vIdx + 2) % 4,
        initialState: rect._getSnapshot()
      };
      return true;
    }

    return false;
  }

  updateRectEdit(pt, options = {}) {
    if (!this._editSession || !pt) return false;

    const rect = this.entity;
    const { mode, startPt, startPoints } = this._editSession;
    const nextPoints = startPoints.map((p) => p.clone());

    if (mode === 'move') {
      const delta = pt.subtract(startPt);
      rect._applyOrderedPoints(startPoints.map((p) => p.add(delta)));
      return true;
    }

    if (mode === 'edge') {
      const { i0, i1, opp0, opp1, spanLen, perpLen, perpDir, spanDir, sinAngle, normalDir } = this._editSession;
      const delta = pt.subtract(startPt);
      const proj = delta.dot(normalDir) / sinAngle;

      const setCorner = (idx, value) => {
        if (idx >= 0 && idx < 4) nextPoints[idx] = value;
      };

      if (options.isCtrlPressed && perpDir && perpLen > 1e-9) {
        const halfSpan = spanLen * 0.5 + proj;
        const halfPerp = perpLen * 0.5;
        const center = startPoints[0].add(startPoints[2]).multiply(0.5);
        const nOff = spanDir.multiply(halfSpan);
        const pOff = perpDir.multiply(halfPerp);

        setCorner(i0, center.add(nOff).add(pOff));
        setCorner(i1, center.add(nOff).subtract(pOff));
        setCorner(opp0, center.subtract(nOff).add(pOff));
        setCorner(opp1, center.subtract(nOff).subtract(pOff));
      } else {
        const newSpan = spanLen + proj;
        const offset = spanDir.multiply(newSpan);

        setCorner(i0, startPoints[opp0].add(offset));
        setCorner(i1, startPoints[opp1].add(offset));
      }
      rect._applyOrderedPoints(nextPoints);
      return true;
    }

    if (mode === 'vertex') {
      const { vIdx, uIdx, vAdjIdx, oppIdx } = this._editSession;
      const anchorPt = startPoints[oppIdx];
      const uAxis = startPoints[uIdx].subtract(anchorPt);
      const vAxis = startPoints[vAdjIdx].subtract(anchorPt);
      const uLen = uAxis.length;
      const vLen = vAxis.length;
      if (uLen < 1e-9 || vLen < 1e-9) return false;

      const uDir = uAxis.divide(uLen);
      const vDir = vAxis.divide(vLen);
      const delta = pt.subtract(startPt);
      const targetVertexPt = startPoints[vIdx].add(delta);
      const dragVec = targetVertexPt.subtract(anchorPt);
      const det = uDir.x * vDir.y - uDir.y * vDir.x;

      if (options.isCtrlPressed) {
        const center = this._editSession.center;
        const centerVec = targetVertexPt.subtract(center);
        const halfU = Math.abs(det) > 1e-9
          ? (centerVec.x * vDir.y - centerVec.y * vDir.x) / det
          : centerVec.dot(uDir);
        const halfV = Math.abs(det) > 1e-9
          ? (uDir.x * centerVec.y - uDir.y * centerVec.x) / det
          : centerVec.dot(vDir);
        const vecU = uDir.multiply(halfU);
        const vecV = vDir.multiply(halfV);

        nextPoints[vIdx] = center.add(vecU).add(vecV);
        nextPoints[oppIdx] = center.subtract(vecU).subtract(vecV);
        nextPoints[uIdx] = center.add(vecU).subtract(vecV);
        nextPoints[vAdjIdx] = center.subtract(vecU).add(vecV);
      } else {
        const coeffU = Math.abs(det) > 1e-9
          ? (dragVec.x * vDir.y - dragVec.y * vDir.x) / det
          : dragVec.dot(uDir);
        const coeffV = Math.abs(det) > 1e-9
          ? (uDir.x * dragVec.y - uDir.y * dragVec.x) / det
          : dragVec.dot(vDir);
        const newU = uDir.multiply(coeffU);
        const newV = vDir.multiply(coeffV);

        nextPoints[vIdx] = anchorPt.add(newU).add(newV);
        nextPoints[uIdx] = anchorPt.add(newU);
        nextPoints[vAdjIdx] = anchorPt.add(newV);
        nextPoints[oppIdx] = anchorPt.clone();
      }

      this._editSession.editedVertexPoint = nextPoints[vIdx].clone();
      rect._applyOrderedPoints(nextPoints);
      return true;
    }

    return false;
  }

  getEditedVertexPoint() {
    if (!this._editSession || this._editSession.mode !== 'vertex') return null;
    const pt = this._editSession.editedVertexPoint;
    return pt ? pt.clone() : null;
  }

  getInitialRectTransformState() {
    return this._editSession?.initialState || null;
  }

  clearRectEdit() {
    this._editSession = null;
  }

  renderEditOverlay(controlHandlesGroup, {
    paperInst,
    service,
    selectedSegmentsSet,
    zoom,
    cfg,
    propertyManager,
    hoveredCurve,
    hoveredHandle,
    highlightWidth,
    isEntitySelected
  }) {
    const rect = this.entity;
    if (!rect.isAffineRectangle()) return false;
    const entity = rect.paperItem;
    const corners = rect.corners;
    if (!entity || !Array.isArray(corners) || corners.length < 4) return false;

    const resolvedBaseColor = propertyManager
      ? propertyManager.getResolvedColor(entity)
      : (entity.data?.origStrokeColor || '#00e5ff');
    const handleBaseColor = isEntitySelected
      ? (cfg.anchorStrokeSelected || '#ffff00')
      : resolvedBaseColor;
    const activeColor = cfg.anchorStrokeSelected || '#ffff00';
    const runtime = service?.runtime || null;
    const hoveredParametricGrip = runtime?.hoveredParametricGrip || null;
    const activeParametricGrip = runtime?.activeParametricGrip || null;
    const cornerRadiusSession = runtime?.rectCornerRadiusSession || null;

    // 1. Jaula virtual hasta los 4 nodos de esquina
    const cagePath = new paperInst.Path({
      segments: corners.map((pt) => new paperInst.Point(pt.x, pt.y)),
      closed: true,
      strokeColor: handleBaseColor,
      strokeWidth: (cfg.anchorStrokeWidthNormalPx || 1.0) / zoom,
      opacity: rect.hasRoundedCorners() ? 0.75 : 1.0,
      insert: false
    });
    cagePath.guide = true;
    controlHandlesGroup.addChild(cagePath);

    // 1b. Resaltado de aristas completas seleccionadas y en hover
    const getCornerSeg = (cIdx) => rect.getRepresentativeSegmentForCorner(cIdx);
    if (!isEntitySelected) {
      const strokeColorSelected = cfg.anchorStrokeSelected || '#ffff00';
      for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
        const s1 = getCornerSeg(edgeIdx);
        const s2 = getCornerSeg((edgeIdx + 1) % 4);
        const edgeCurve = {
          path: entity,
          entity,
          segment1: s1,
          segment2: s2,
          edgeIndex: edgeIdx,
          index: edgeIdx
        };
        const isEdgeSelected = typeof service?.isSelectedCurve === 'function'
          ? Boolean(s1 && s2 && service.isSelectedCurve(edgeCurve))
          : Boolean(s1 && s2 && selectedSegmentsSet.has(s1) && selectedSegmentsSet.has(s2));
        const isEdgeHovered = Boolean(
          !isEdgeSelected &&
          hoveredCurve &&
          (hoveredCurve.path === entity || hoveredCurve.entity === entity) &&
          (hoveredCurve.edgeIndex === edgeIdx || hoveredCurve.index === edgeIdx)
        );

        if (isEdgeSelected || isEdgeHovered) {
          const edgeLine = new paperInst.Path.Line({
            from: corners[edgeIdx],
            to: corners[(edgeIdx + 1) % 4],
            strokeColor: isEdgeSelected ? strokeColorSelected : resolvedBaseColor,
            strokeWidth: highlightWidth,
            insert: false
          });
          edgeLine.guide = true;
          controlHandlesGroup.addChild(edgeLine);
        }
      }
    }

    // 2. Los 4 nodos virtuales de vértice
    corners.forEach((pt, idx) => {
      const seg = getCornerSeg(idx);
      const isSegSelected = !isEntitySelected && seg && selectedSegmentsSet.has(seg);
      const isAnchorHovered = !isEntitySelected && !isSegSelected && Boolean(hoveredHandle && hoveredHandle.cornerIndex === idx && hoveredHandle.type === 'anchor');
      const baseSide = isSegSelected
        ? (cfg.anchorSizeSelectedPx || 7.5)
        : (isAnchorHovered ? (cfg.anchorSizeNormalPx || 7.0) + 0.5 : (cfg.anchorSizeNormalPx || 7.0));
      const strokeW = isSegSelected
        ? (cfg.anchorStrokeWidthSelectedPx || 1.5)
        : (isAnchorHovered ? (cfg.anchorStrokeWidthHoverPx || 1.8) : (cfg.anchorStrokeWidthNormalPx || 1.0));

      const anchorSquare = new paperInst.Path.Rectangle({
        point: [pt.x - (baseSide / zoom) / 2, pt.y - (baseSide / zoom) / 2],
        size: [baseSide / zoom, baseSide / zoom],
        fillColor: isSegSelected ? (cfg.anchorFillSelected || '#10141D') : (cfg.anchorFillNormal || '#10141D'),
        strokeColor: isSegSelected ? activeColor : handleBaseColor,
        strokeWidth: strokeW / zoom,
        insert: false
      });
      anchorSquare.data = {
        type: 'anchor',
        segment: seg,
        cornerIndex: idx,
        vertexPoint: new paperInst.Point(pt.x, pt.y),
        entity: rect
      };
      controlHandlesGroup.addChild(anchorSquare);
    });

    // 3. Los 4 grips circulares de radio en el interior de cada esquina
    const cornerGrips = this.getCornerRadiusGrips(zoom);
    cornerGrips.forEach((grip) => {
      const isHovered = Boolean(
        hoveredParametricGrip &&
        hoveredParametricGrip.entity === rect &&
        hoveredParametricGrip.gripId === grip.id
      );
      const isActive = Boolean(
        activeParametricGrip &&
        activeParametricGrip.entity === rect &&
        activeParametricGrip.gripId === grip.id
      );
      const isSelectedGrip = Boolean(cornerRadiusSession?.isSelected?.(rect, grip.cornerIndex));
      const radiusPx = (isActive || isSelectedGrip) ? 4.2 : (isHovered ? 4.0 : 3.5);
      const strokeW = (isActive || isSelectedGrip)
        ? (cfg.anchorStrokeWidthSelectedPx || 1.5)
        : (isHovered ? (cfg.anchorStrokeWidthHoverPx || 1.8) : (cfg.anchorStrokeWidthNormalPx || 1.1));

      const gripCircle = new paperInst.Path.Circle({
        center: grip.point,
        radius: radiusPx / zoom,
        fillColor: (isActive || isSelectedGrip) ? (cfg.anchorFillSelected || '#10141D') : (cfg.anchorFillNormal || '#10141D'),
        strokeColor: (isActive || isSelectedGrip) ? activeColor : handleBaseColor,
        strokeWidth: strokeW / zoom,
        insert: false
      });
      gripCircle.data = {
        isParametricGrip: true,
        isRectCornerRadiusGrip: true,
        gripId: grip.id,
        cornerIndex: grip.cornerIndex,
        entity: rect,
        cursor: grip.cursor
      };
      controlHandlesGroup.addChild(gripCircle);
    });

    return true;
  }
}