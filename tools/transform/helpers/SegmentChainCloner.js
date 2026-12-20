/**
 * tools/transform/SegmentChainCloner.js - Extracción y clonado de cadenas contiguas de aristas en modo edición
 */

import { ImageGripHelper } from '../../../entities/ImageGripHelper.js';

export class SegmentChainCloner {
  constructor(cadService, cadRuntime, selectionPhase) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.selectionPhase = selectionPhase;
  }

  get paper() {
    return this.runtime?.paper || this.service?.paper || null;
  }

  isCurveSelected(curve) {
    if (!curve) return false;
    if (typeof this.service.isSelectedCurve === 'function') {
      return this.service.isSelectedCurve(curve);
    }
    const s1 = curve.segment1;
    const s2 = curve.segment2;
    return Boolean(
      s1 && s2 &&
      (this.service.selectedSegments || []).includes(s1) &&
      (this.service.selectedSegments || []).includes(s2)
    );
  }

  collectContiguousCurveChains(pathItem, usedSegmentsSet) {
    const paperInst = this.paper;
    if (!paperInst || !(pathItem instanceof paperInst.Path) || pathItem.data?.isPointEntity) {
      return [];
    }
    if (!this.selectionPhase._isLayerEditable(pathItem)) {
      return [];
    }

    const curves = Array.isArray(pathItem.curves) ? pathItem.curves : [];
    if (curves.length === 0) return [];

    const rawChains = [];
    let currentChain = [];

    curves.forEach((curve) => {
      if (this.isCurveSelected(curve) && curve.segment1 && curve.segment2) {
        usedSegmentsSet.add(curve.segment1);
        usedSegmentsSet.add(curve.segment2);
        if (
          currentChain.length > 0 &&
          currentChain[currentChain.length - 1].segment2 === curve.segment1
        ) {
          currentChain.push(curve);
        } else {
          if (currentChain.length > 0) rawChains.push(currentChain);
          currentChain = [curve];
        }
      } else if (currentChain.length > 0) {
        rawChains.push(currentChain);
        currentChain = [];
      }
    });

    if (currentChain.length > 0) {
      rawChains.push(currentChain);
    }

    if (
      pathItem.closed &&
      rawChains.length > 1 &&
      rawChains[rawChains.length - 1][rawChains[rawChains.length - 1].length - 1].segment2 === rawChains[0][0].segment1
    ) {
      const tail = rawChains.pop();
      rawChains[0] = [...tail, ...rawChains[0]];
    }

    const sourceDomain = this.service._resolveDomainEntity(pathItem);
    const baseName = sourceDomain?.name || pathItem.name || pathItem.data?.name || 'Entidad';

    return rawChains.map((chainCurves) => {
      const isFullClosedLoop = Boolean(pathItem.closed && chainCurves.length === curves.length);
      const orderedSegments = isFullClosedLoop
        ? chainCurves.map((c) => c.segment1)
        : [chainCurves[0].segment1, ...chainCurves.map((c) => c.segment2)];

      const vertices = orderedSegments.map((seg, idx) => {
        const isFirst = !isFullClosedLoop && idx === 0;
        const isLast = !isFullClosedLoop && idx === orderedSegments.length - 1;
        return {
          point: seg.point.clone(),
          handleIn: isFirst || !seg.handleIn ? new paperInst.Point(0, 0) : seg.handleIn.clone(),
          handleOut: isLast || !seg.handleOut ? new paperInst.Point(0, 0) : seg.handleOut.clone()
        };
      });

      return {
        sourcePaperItem: pathItem,
        baseName,
        closed: isFullClosedLoop,
        curveCount: chainCurves.length,
        vertices
      };
    });
  }

  extractSelectionPlan() {
    const rawEntities = (this.service.selectedEntities || [])
      .filter((ent) => this.selectionPhase._isEntityAllowed(ent));
    const entities = rawEntities
      .map((item) => this.service._resolveDomainEntity(item) || item)
      .filter(Boolean);
    const fullPaperSet = new Set(rawEntities.map((e) => e?.paperItem || e).filter(Boolean));

    const editingPaperSet = new Set(
      (this.service.editingEntities || []).map((e) => e?.paperItem || e).filter(Boolean)
    );

    // Promover rectángulos en modo edición cuyas 4 esquinas estén seleccionadas a entidad completa
    const selectedSegs = this.service.selectedSegments || [];
    (this.service.editingEntities || []).forEach((rawEnt) => {
      const paperItem = rawEnt?.paperItem || rawEnt;
      if (!paperItem || fullPaperSet.has(paperItem)) return;
      const domain = this.service._resolveDomainEntity(paperItem) || rawEnt;
      if (domain?.type !== 'rectangle' || typeof domain.getSegmentCornerIndex !== 'function') return;
      if (!this.selectionPhase._isEntityAllowed(domain)) return;

      const cornersSelected = new Set();
      selectedSegs.forEach((seg) => {
        if (seg?.path !== paperItem) return;
        const cIdx = domain.getSegmentCornerIndex(seg);
        if (Number.isInteger(cIdx) && cIdx >= 0 && cIdx < 4) cornersSelected.add(cIdx);
      });
      if (cornersSelected.size === 4) {
        rawEntities.push(domain);
        entities.push(domain);
        fullPaperSet.add(paperItem);
      }
    });
    const parametricGripTargets = [];
    const gripsByPaper = new Map();
    (this.service.selectedParametricGrips || []).forEach((entry) => {
      const domain = entry?.entity?.paperItem ? entry.entity : entry?.entity?.data?.entity;
      const paperItem = domain?.paperItem;
      const isSupported = domain?.type === 'circle' || domain?.type === 'arc' || domain?.type === 'ellipse' || domain?.type === 'bspline';
      if (!domain || !isSupported || !paperItem || fullPaperSet.has(paperItem) || !editingPaperSet.has(paperItem)) return;
      if (!this.selectionPhase._isEntityAllowed(domain)) return;
      if (!gripsByPaper.has(paperItem)) {
        gripsByPaper.set(paperItem, { domain, paperItem, gripIds: new Set() });
      }
      if (entry.gripId) gripsByPaper.get(paperItem).gripIds.add(entry.gripId);
    });

    gripsByPaper.forEach(({ domain, paperItem, gripIds }) => {
      const ids = Array.from(gripIds);
      if (ids.length === 0) return;
      if (domain.type !== 'bspline' && (ids.length >= 2 || ids.includes('center'))) {
        rawEntities.push(domain);
        entities.push(domain);
        fullPaperSet.add(paperItem);
      } else {
        ids.forEach((gripId) => {
          parametricGripTargets.push({ entity: domain, domain, paperItem, gripId });
        });
      }
    });

    const usedSegmentsSet = new Set();
    const segmentChains = [];
    const paperInst = this.paper;

    (this.service.editingEntities || []).forEach((rawEnt) => {
      const item = rawEnt?.paperItem || rawEnt;
      if (!item || fullPaperSet.has(item)) return;
      if (paperInst && item instanceof paperInst.CompoundPath && Array.isArray(item.children)) {
        item.children.forEach((child) => {
          segmentChains.push(...this.collectContiguousCurveChains(child, usedSegmentsSet));
        });
      } else {
        segmentChains.push(...this.collectContiguousCurveChains(item, usedSegmentsSet));
      }
    });

    const validSegments = (this.service.selectedSegments || []).filter(
      (seg) => seg && seg.path && !fullPaperSet.has(seg.path) && this.selectionPhase._isLayerEditable(seg.path)
    );
    const validSegmentSet = new Set(validSegments);
    const allSelectedHandles = this.service.selectedHandles || [];

    const validHandles = allSelectedHandles.filter(
      (h) =>
        h?.segment &&
        h.segment.path &&
        !fullPaperSet.has(h.segment.path) &&
        !validSegmentSet.has(h.segment) &&
        this.selectionPhase._isLayerEditable(h.segment.path)
    );

    const looseNodes = validSegments.filter((seg) => !usedSegmentsSet.has(seg)).length;
    const looseHandles = validHandles.filter((h) => !usedSegmentsSet.has(h.segment)).length;
    const looseCount = looseNodes + looseHandles;

    const hasCopyableTarget = rawEntities.length > 0 || segmentChains.length > 0;
    const hasAnyTarget = hasCopyableTarget || validSegments.length > 0 || validHandles.length > 0 || parametricGripTargets.length > 0;

    return {
      entities,
      rawEntities,
      segmentChains,
      allSelectedHandles,
      validSegments,
      validHandles,
      parametricGripTargets,
      looseCount,
      hasCopyableTarget,
      hasAnyTarget
    };
  }

  applySourceStyleToClone(sourcePaperItem, targetPaperItem) {
    if (!sourcePaperItem || !targetPaperItem) return;
    const srcData = sourcePaperItem.data || {};
    const targetData = targetPaperItem.data || (targetPaperItem.data = {});

    const styleKeys = [
      'layerId',
      'color',
      'colorByLayer',
      'opacity',
      'opacityByLayer',
      'widthByLayer',
      'strokeWidth',
      'baseStrokeWidth',
      'isDynamicStroke',
      'dashArray'
    ];

    styleKeys.forEach((key) => {
      if (srcData[key] !== undefined) {
        targetData[key] = Array.isArray(srcData[key]) ? [...srcData[key]] : srcData[key];
      }
    });

    if (srcData.origStrokeColor !== undefined) {
      targetData.origStrokeColor = srcData.origStrokeColor;
      if (targetPaperItem.strokeColor !== undefined) targetPaperItem.strokeColor = srcData.origStrokeColor;
    } else if (sourcePaperItem.strokeColor) {
      const clonedColor = sourcePaperItem.strokeColor.clone
        ? sourcePaperItem.strokeColor.clone()
        : sourcePaperItem.strokeColor;
      targetPaperItem.strokeColor = clonedColor;
      targetData.origStrokeColor = clonedColor.toCSS ? clonedColor.toCSS() : clonedColor;
    }

    if (srcData.origStrokeWidth !== undefined) {
      targetData.origStrokeWidth = srcData.origStrokeWidth;
      targetPaperItem.strokeWidth = srcData.origStrokeWidth;
    } else if (sourcePaperItem.strokeWidth !== undefined) {
      targetPaperItem.strokeWidth = sourcePaperItem.strokeWidth;
      targetData.origStrokeWidth = sourcePaperItem.strokeWidth;
    }

    if (srcData.origDashArray !== undefined) {
      const dash = Array.isArray(srcData.origDashArray) ? [...srcData.origDashArray] : srcData.origDashArray;
      targetData.origDashArray = dash;
      targetPaperItem.dashArray = Array.isArray(dash) ? [...dash] : dash;
    } else if (Array.isArray(sourcePaperItem.dashArray)) {
      targetPaperItem.dashArray = [...sourcePaperItem.dashArray];
      targetData.origDashArray = [...sourcePaperItem.dashArray];
    }

    if (sourcePaperItem.opacity !== undefined) {
      targetPaperItem.opacity = sourcePaperItem.opacity;
    }

    const domain = this.service._resolveDomainEntity(targetPaperItem);
    if (domain && typeof domain.applyLayerStyles === 'function') {
      domain.applyLayerStyles();
    }
  }

  createEntityFromSegmentChain(chain, newName = null) {
    const paperInst = this.paper;
    if (!paperInst || !chain || !Array.isArray(chain.vertices) || chain.vertices.length < 2) {
      return null;
    }

    const hasHandles = chain.vertices.some(
      (v) => (v.handleIn && v.handleIn.length >= 1e-6) || (v.handleOut && v.handleOut.length >= 1e-6)
    );
    const isDynamic = chain.sourcePaperItem?.data?.isDynamicStroke !== false;
    const baseWidth = chain.sourcePaperItem?.data?.baseStrokeWidth ?? 1;

    let createdPaperItem = null;
    if (!chain.closed && chain.vertices.length === 2 && !hasHandles) {
      createdPaperItem = this.service.createLineEntity(
        chain.vertices[0].point.clone(),
        chain.vertices[1].point.clone(),
        isDynamic,
        baseWidth
      );
    } else {
      const segs = chain.vertices.map(
        (v) => new paperInst.Segment(v.point.clone(), v.handleIn.clone(), v.handleOut.clone())
      );
      createdPaperItem = this.service.createPathEntity(segs, {
        isBezier: hasHandles,
        closed: Boolean(chain.closed),
        isDynamic,
        baseWidth
      });
    }

    if (!createdPaperItem) return null;
    this.applySourceStyleToClone(chain.sourcePaperItem, createdPaperItem);
    createdPaperItem.selected = false;
    if (newName) {
      createdPaperItem.name = newName;
      createdPaperItem.data.name = newName;
    }
    return this.service._resolveDomainEntity(createdPaperItem) || createdPaperItem;
  }

  cloneEntityDetached(sourceEnt, newName = null) {
    const domain = this.service._resolveDomainEntity(sourceEnt);
    const isDomainWrapper = Boolean(domain && domain.paperItem && typeof domain.clone === 'function');
    if (isDomainWrapper) {
      const cloned = domain.clone();
      if (cloned && newName) {
        cloned.name = newName;
        if (cloned.data) cloned.data.name = newName;
        if (cloned.paperItem) {
          cloned.paperItem.selected = false;
          cloned.paperItem.name = newName;
          if (!cloned.paperItem.data) cloned.paperItem.data = {};
          cloned.paperItem.data.name = newName;
        }
      }
      return cloned;
    }

    const paperItem = sourceEnt?.paperItem || sourceEnt;
    if (!paperItem || typeof paperItem.clone !== 'function') return null;
    const clonedItem = paperItem.clone({ insert: false });
    clonedItem.selected = false;
    if (Array.isArray(clonedItem.segments)) clonedItem.segments.forEach((s) => { s.selected = false; });
    if (clonedItem.data) {
      delete clonedItem.data.entity;
      delete clonedItem.data.controller;
      if (
        clonedItem.data.isImageEntity ||
        paperItem.data?.controller instanceof ImageGripHelper ||
        (this.paper?.Raster && clonedItem instanceof this.paper.Raster)
      ) {
        clonedItem.data.controller = new ImageGripHelper(clonedItem, this.runtime?.layerManager);
      }
    }
    if (newName) {
      clonedItem.name = newName;
      if (!clonedItem.data) clonedItem.data = {};
      clonedItem.data.name = newName;
    }
    return clonedItem;
  }

  static resolvePreviewStrokeWidth(sourceItem, propertyManager, zoom = 1) {
    const safeZoom = zoom || 1;
    const effectiveBaseWidth = propertyManager
      ? propertyManager.getResolvedStrokeWidth(sourceItem)
      : (sourceItem?.data?.baseStrokeWidth !== undefined ? sourceItem.data.baseStrokeWidth : 0);
    return effectiveBaseWidth === 0 ? (1 / safeZoom) : effectiveBaseWidth;
  }

  buildPreviewGhosts(hudLayer, itemsOrEntries = [], segmentChains = []) {
    if (!hudLayer || (itemsOrEntries.length === 0 && segmentChains.length === 0)) return [];

    const zoom = this.paper?.view?.zoom || 1;
    const propertyManager = this.service?.propertyManager || this.runtime?.propertyManager;

    const entityGhosts = itemsOrEntries
      .map((entry) => {
        const rawItem = entry?.paperItem || entry;
        if (!rawItem || typeof rawItem.clone !== 'function') return null;
        const ghost = rawItem.clone({ insert: false });
        ghost.guide = true;
        ghost.selected = false;
        if (Array.isArray(ghost.segments)) ghost.segments.forEach((s) => { s.selected = false; });

        if (rawItem.data?.origStrokeColor && ghost.strokeColor) {
          ghost.strokeColor = rawItem.data.origStrokeColor;
        }
        if (rawItem.data?.origFillColor && ghost.fillColor) {
          ghost.fillColor = rawItem.data.origFillColor;
        }
        if (ghost.strokeWidth !== undefined) {
          ghost.strokeWidth = SegmentChainCloner.resolvePreviewStrokeWidth(rawItem, propertyManager, zoom);
        }
        if (rawItem.data?.origDashArray !== undefined && ghost.dashArray !== undefined) {
          ghost.dashArray = Array.isArray(rawItem.data.origDashArray)
            ? [...rawItem.data.origDashArray]
            : rawItem.data.origDashArray;
        }

        ghost.data = { isAuxiliary: true, previewSourceItem: rawItem };
        hudLayer.addChild(ghost);
        return ghost;
      })
      .filter(Boolean);

    const segmentGhosts = segmentChains
      .map((chain) => {
        const proto = this.createEntityFromSegmentChain(chain);
        const ghost = proto?.paperItem || proto;
        if (!ghost) return null;
        ghost.guide = true;
        ghost.selected = false;
        if (ghost.strokeWidth !== undefined) {
          ghost.strokeWidth = SegmentChainCloner.resolvePreviewStrokeWidth(chain.sourcePaperItem, propertyManager, zoom);
        }
        ghost.data = { isAuxiliary: true, previewSourceItem: chain.sourcePaperItem };
        hudLayer.addChild(ghost);
        return ghost;
      })
      .filter(Boolean);

    return [...entityGhosts, ...segmentGhosts];
  }
}
