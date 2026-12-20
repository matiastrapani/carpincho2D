/**
 * services/renderers/SelectionRenderer.js - Renderizado visual de tiradores Bézier, grips paramétricos y grosores dinámicos
 */
import { CAD_THEME } from '../../config/cadTheme.js';
import { CANVAS_LAYERS, DEFAULT_LAYER_ID } from '../../config/cadConstants.js';
import { BaseEntity } from '../../entities/BaseEntity.js';
import { BezierHandlesRenderer } from './BezierHandlesRenderer.js';
import { ParametricGripRenderer } from './ParametricGripRenderer.js';
import { PointLayerRenderer } from './PointLayerRenderer.js';

export class SelectionRenderer {
  constructor(cadService, cadRuntime = null, paperInst = null) {
    this._service = cadService;
    this._runtime = cadRuntime;
    this._paper = paperInst || cadRuntime?.paper || cadService?.runtime?.paper || null;
    if (!this._paper) {
      throw new Error('SelectionRenderer requiere una instancia válida de Paper.js.');
    }

    this.controlHandlesGroup = null;
    this.bezierHandlesRenderer = new BezierHandlesRenderer();
    this.parametricGripRenderer = new ParametricGripRenderer();
    this.pointLayerRenderer = new PointLayerRenderer(cadService, cadRuntime, this._paper);
    this._lastHoveredParametric = null;
  }

  get service() {
    return this._service;
  }

  get runtime() {
    return this._runtime || this.service?.runtime || null;
  }

  _getPaper() {
    return this._paper;
  }

  updatePointEntitiesScale() {
    this.pointLayerRenderer.updatePointEntitiesScale();
  }

  _resolvePaperItem(entityOrItem) {
    return BaseEntity.toPaperItem(entityOrItem);
  }

  _getDomainEntity(entity) {
    return BaseEntity.fromItem(entity);
  }

  _isParametricGripTarget(entity) {
    if (!entity) return false;
    const domain = this._getDomainEntity(entity);
    return Boolean(domain?.hasParametricGrips?.() || entity.data?.controller);
  }

  _getSelectionStyleConfig(entity) {
    if (!CAD_THEME?.selection) return {};
    const domain = this._getDomainEntity(entity);
    if (entity?.data?.groupId || domain?.data?.groupId) {
      return CAD_THEME.selection.group || CAD_THEME.selection.line || {};
    }
    const isCircle = domain?.type === 'circle' || Boolean(entity?.data?.isCircleEntity);
    return isCircle
      ? (CAD_THEME.selection.circle || {})
      : (CAD_THEME.selection.line || {});
  }

  _getSelectionMultiplier(entity) {
    return this._getSelectionStyleConfig(entity).widthMultiplier || 1.5;
  }

  _getResolvedStrokeWidth(entity, mult = 1, zoom = 1) {
    const propertyManager = this.service?.propertyManager || this.runtime?.propertyManager;
    const effectiveBaseWidth = propertyManager
      ? propertyManager.getResolvedStrokeWidth(entity)
      : (entity?.data?.baseStrokeWidth !== undefined ? entity.data.baseStrokeWidth : 0);

    return effectiveBaseWidth === 0 ? (1 * mult) / zoom : effectiveBaseWidth * mult;
  }

  _filterUnlockedEntities(entities, layerManager) {
    return (entities || [])
      .map((rawEnt) => this._resolvePaperItem(rawEnt))
      .filter((ent) => {
        if (!ent || !ent.parent) return false;
        if (layerManager) {
          return layerManager.isEntityInteractive(ent);
        }
        return !ent.data?.isHidden && !ent.data?.isLocked;
      });
  }

  updateEntitiesStroke() {
    const paperInst = this._getPaper();
    if (!paperInst?.view) return;


    const zoom = paperInst.view.zoom;
    const layerManager = this.service?.layerManager || this.runtime?.layerManager;
    const propertyManager = this.service?.propertyManager || this.runtime?.propertyManager;
    const activePath = this.runtime?.activePath;

    const entitiesToUpdate = [...(this.service?.entities || [])];
    if (activePath) entitiesToUpdate.push(activePath);

    const editingSet = new Set(
      (this.service?.editingEntities || []).map((e) => this._resolvePaperItem(e)).filter(Boolean)
    );
    const selectedSet = new Set(
      (this.service?.selectedEntities || []).map((e) => this._resolvePaperItem(e)).filter(Boolean)
    );
    const hoveredItem = this._resolvePaperItem(this.service?.hoveredEntity);
    const lockedColor = CAD_THEME?.locked?.strokeColor || '#71717a';
    const activeGroupId = this.service?.activeGroupId || null;
    const groupDimFactor = CAD_THEME?.selection?.group?.dimmedOpacity ?? 0.25;
    //const lockedRasterOpacity = CAD_THEME?.locked?.rasterOpacity ?? 0.45;
    const nonInteractiveSelected = [];

    entitiesToUpdate.forEach((rawEnt) => {
      const ent = this._resolvePaperItem(rawEnt);
      if (!ent) return;
      if (!ent.data) ent.data = {};
      const domain = this._getDomainEntity(ent);

      const layerId = String(ent.data.layerId || DEFAULT_LAYER_ID);
      const layer = layerManager?.layers?.get(layerId);
      const isVisible = layerManager
        ? layerManager.isEntityVisible(ent)
        : ((layer ? layer.visible !== false : true) && !ent.data.isHidden);
      const isInteractive = layerManager
        ? layerManager.isEntityInteractive(ent)
        : (isVisible && !(layer?.locked === true) && !ent.data.isLocked);
      const isLocked = isVisible && !isInteractive;

      if (!isInteractive && (selectedSet.has(ent) || editingSet.has(ent))) {
        nonInteractiveSelected.push(ent);
      }

      ent.visible = isVisible;
      if (!isVisible) return;

      const layerOpacity = layer?.opacity !== undefined ? layer.opacity : 1.0;
      const resolvedOpacity = ent.data.opacityByLayer !== false
        ? layerOpacity
        : (ent.data.origOpacity !== undefined ? ent.data.origOpacity : (ent.opacity ?? 1.0));
      const entityGroupId = ent.data?.groupId || domain?.data?.groupId || null;
      const isDimmedByGroup = Boolean(activeGroupId && entityGroupId !== activeGroupId);
      const effectiveOpacity = isDimmedByGroup ? (resolvedOpacity * groupDimFactor) : resolvedOpacity;

      const isEditing = isInteractive && editingSet.has(ent);
      const isSelected = isInteractive && selectedSet.has(ent);
      const isHovered = isInteractive && !isEditing && (hoveredItem === ent);

      // NODOS / PUNTOS
      if (domain?.type === 'point' || ent.data.isPointEntity) {
        const nodeTheme = CAD_THEME?.node || {};
        const nodeSelectionTheme = CAD_THEME?.selection?.node || {};

        ent.opacity = isDimmedByGroup ? groupDimFactor : 1.0;
        ent.fillColor = isSelected
          ? (nodeSelectionTheme.fillColor || nodeTheme.defaultFillColor || '#10141D')
          : (ent.data.origFillColor || nodeTheme.defaultFillColor || '#10141D');

        const resolvedPointColor = propertyManager
          ? propertyManager.getResolvedColor(ent)
          : (ent.data.origStrokeColor || nodeTheme.defaultStrokeColor || '#18fcf1');

        const strokeHex = isLocked
          ? lockedColor
          : (isSelected ? (nodeSelectionTheme.strokeColor || '#ffff00') : resolvedPointColor);

        const strokeColorObj = new paperInst.Color(strokeHex);
        strokeColorObj.alpha = isSelected ? 1.0 : effectiveOpacity;
        ent.strokeColor = strokeColorObj;
        return;
      }

      // RASTERS / IMÁGENES
      if (ent instanceof paperInst.Raster) {
        const isByLayer = ent.data.opacityByLayer !== false;
        const rasterOpacity = (isByLayer && layer?.opacity !== undefined)
          ? layer.opacity
          : (ent.data.baseOpacity ?? ent.data.origOpacity ?? ent.opacity ?? 1.0);

        ent.data.baseOpacity = rasterOpacity;
        ent.opacity = isDimmedByGroup ? (rasterOpacity * groupDimFactor) : rasterOpacity;
        return;
      }

      // LÍNEAS Y GEOMETRÍAS (el overlay de selección se dibuja en BezierHandlesRenderer.renderSelectionOverlays)
      if (ent instanceof paperInst.Path || ent instanceof paperInst.CompoundPath) {
        if (ent instanceof paperInst.Path) {
          ent.strokeJoin = 'miter';
          ent.miterLimit = 3;
        }

        if (ent.data.origFillColor !== undefined) {
          ent.fillColor = ent.data.origFillColor;
        }

        const effectiveColor = isLocked
          ? lockedColor
          : (propertyManager
            ? propertyManager.getResolvedColor(ent)
            : (ent.data.origStrokeColor || '#00e5ff'));

        ent.opacity = effectiveOpacity;
        ent.strokeColor = effectiveColor;
        if (ent.fillColor) {
          const fillCol = new paperInst.Color(ent.fillColor);
          fillCol.alpha = 1.0;
          ent.fillColor = fillCol;
        }

        const mult = isHovered ? this._getSelectionMultiplier(ent) : 1;
        ent.strokeWidth = this._getResolvedStrokeWidth(ent, mult, zoom);
      }
    });

    if (nonInteractiveSelected.length > 0 && !this._isPurgingNonInteractive && this.service?.selectionManager) {
      this._isPurgingNonInteractive = true;
      try {
        this.service.selectionManager.purgeEntitiesSelection(nonInteractiveSelected);
      } finally {
        this._isPurgingNonInteractive = false;
      }
    }

    this.updatePointEntitiesScale();

    const currentHoveredParametric = hoveredItem?.data?.controller ? hoveredItem : null;
    if (this._lastHoveredParametric !== currentHoveredParametric) {
      this._lastHoveredParametric = currentHoveredParametric;
      this.renderBezierHandles();
    }
  }

  renderBezierHandles() {
    const paperInst = this._getPaper();
    if (!paperInst) return;

    if (this.controlHandlesGroup) this.controlHandlesGroup.remove();
    this.controlHandlesGroup = new paperInst.Group({ insert: false });

    const cadRuntime = this.runtime || {};
    const nodesLayer = cadRuntime.nodesLayer || paperInst.project?.layers.find((l) => l.name === CANVAS_LAYERS.NODES);
    if (nodesLayer) {
      nodesLayer.addChild(this.controlHandlesGroup);
    } else if (paperInst.project?.activeLayer) {
      paperInst.project.activeLayer.addChild(this.controlHandlesGroup);
    }

    const service = this.service;
    if (!service) return;

    const layerManager = service.layerManager || cadRuntime.layerManager;
    const propertyManager = service.propertyManager || cadRuntime.propertyManager;
    const { hoveredCurve, hoveredHandle, hoveredParametricGrip, activeParametricGrip } = cadRuntime;

    if (service.editingEntities?.length > 0) {
      const invalidEditing = service.editingEntities.filter((rawEnt) => {
        const ent = this._resolvePaperItem(rawEnt);
        if (!ent || !ent.parent) return true;
        return !service.entities?.some((entry) => this._resolvePaperItem(entry) === ent);
      });

      if (invalidEditing.length > 0) {
        if (service.selectionManager) {
          service.selectionManager.purgeEntitiesSelection(invalidEditing);
        } else if (typeof service.deselectAllEditingEntities === 'function') {
          service.deselectAllEditingEntities();
        }
      }
    }

    const zoom = paperInst.view?.zoom || 1;
    const cfg = CAD_THEME?.handles || {};
    const activeEntities = this._filterUnlockedEntities(service.editingEntities, layerManager);
    const selectableEntities = this._filterUnlockedEntities(service.selectedEntities, layerManager);

    // Re-enlazar segmentos seleccionados de rectángulos si _rebuildGeometry regeneró el Path
    if (Array.isArray(service.selectedSegments) && service.selectedSegments.length > 0) {
      activeEntities.forEach((ent) => {
        const domain = this._getDomainEntity(ent);
        if (domain?.type !== 'rectangle' || typeof domain.getRepresentativeSegmentForCorner !== 'function') return;
        const savedIndices = ent.data?._rectSelectedCornerIndices;
        const hasOrphanSegs = service.selectedSegments.some((s) => s && !s.path);
        if (hasOrphanSegs && Array.isArray(savedIndices) && savedIndices.length > 0) {
          const aliveSegs = service.selectedSegments.filter((s) => s && s.path && s.path !== ent);
          const reboundSegs = savedIndices
            .map((cIdx) => domain.getRepresentativeSegmentForCorner(cIdx))
            .filter(Boolean);
          service.selectedSegments = [...aliveSegs, ...reboundSegs];
        }
      });
    }

    const styleHelpers = {
      getSelectionStyleConfig: (ent) => this._getSelectionStyleConfig(ent),
      getSelectionMultiplier: (ent) => this._getSelectionMultiplier(ent),
      getResolvedStrokeWidth: (ent, mult, z) => this._getResolvedStrokeWidth(ent, mult, z)
    };

    this.bezierHandlesRenderer.renderEditingEntities(activeEntities, this.controlHandlesGroup, {
      paper: paperInst,
      service,
      zoom,
      cfg,
      propertyManager,
      hoveredCurve,
      hoveredHandle,
      ...styleHelpers
    });

    this._renderGroupSelectionBounds(selectableEntities, this.controlHandlesGroup, paperInst, zoom);

    this.bezierHandlesRenderer.renderSelectionOverlays(
      selectableEntities,
      activeEntities,
      this.controlHandlesGroup,
      { paper: paperInst, zoom, ...styleHelpers }
    );

    const renderedParametric = new Set();
    const selectableSet = new Set(selectableEntities);

    activeEntities.forEach((entity) => {
      if (entity.visible && this._isParametricGripTarget(entity)) {
        renderedParametric.add(entity);
        const domainEntity = this._getDomainEntity(entity) || entity;
        const allSelectedGrips = service.selectedParametricGrips || [];
        const entitySelectedGrips = allSelectedGrips.filter(
          (g) => g?.entity === domainEntity || this._resolvePaperItem(g?.entity) === entity
        );
        const isCircularWholeSelected =
          Boolean(domainEntity?.usesCenterTransform?.()) &&
          (entitySelectedGrips.length >= 2 || entitySelectedGrips.some((g) => g.gripId === 'center'));
        const isForceHighlighted = selectableSet.has(entity) || isCircularWholeSelected;

        if (isForceHighlighted && entity instanceof paperInst.Path) {
          const styleConfig = this._getSelectionStyleConfig(entity);
          const mult = this._getSelectionMultiplier(entity);
          const selOverlay = entity.clone({ insert: false });
          selOverlay.data = {};
          selOverlay.guide = true;
          selOverlay.opacity = styleConfig.opacity ?? 1.0;
          selOverlay.strokeColor = styleConfig.strokeColor || '#ffff00';
          selOverlay.strokeWidth = this._getResolvedStrokeWidth(entity, mult, zoom);
          if (Array.isArray(styleConfig.dashArrayPx) && styleConfig.dashArrayPx.length > 0) {
            selOverlay.dashArray = styleConfig.dashArrayPx.map((v) => v / zoom);
          }
          this.controlHandlesGroup.addChild(selOverlay);
        }

        this.parametricGripRenderer.render(domainEntity, this.controlHandlesGroup, {
          paper: paperInst,
          zoom,
          cfg,
          propertyManager,
          hoveredParametricGrip,
          activeParametricGrip,
          selectedParametricGrips: allSelectedGrips,
          showCornerGrips: true,
          showCenterGrip: true,
          forceActiveHighlight: isForceHighlighted,
          ...styleHelpers
        });
      }
    });

    selectableEntities.forEach((entity) => {
      if (entity.visible && entity.data?.controller && !renderedParametric.has(entity)) {
        renderedParametric.add(entity);
        const domainEntity = this._getDomainEntity(entity) || entity;
        this.parametricGripRenderer.render(domainEntity, this.controlHandlesGroup, {
          paper: paperInst,
          zoom,
          cfg,
          propertyManager,
          hoveredParametricGrip,
          activeParametricGrip,
          showCornerGrips: false,
          showCenterGrip: true,
          forceActiveHighlight: true,
          ...styleHelpers
        });
      }
    });

    const hoveredEntity = this._resolvePaperItem(service.hoveredEntity);
    const hoveredDomain = hoveredEntity?.data?.controller ? (this._getDomainEntity(hoveredEntity) || hoveredEntity) : null;
    this._lastHoveredParametric = hoveredDomain;

    if (hoveredEntity?.visible && hoveredEntity.data?.controller && !renderedParametric.has(hoveredEntity)) {
      const unlockedHovered = this._filterUnlockedEntities([hoveredEntity], layerManager);
      if (unlockedHovered.length > 0) {
        this.parametricGripRenderer.render(hoveredDomain, this.controlHandlesGroup, {
          paper: paperInst,
          zoom,
          cfg,
          propertyManager,
          hoveredParametricGrip,
          activeParametricGrip,
          showCornerGrips: false,
          showCenterGrip: false,
          forceActiveHighlight: false,
          ...styleHelpers
        });
      }
    }

    this.pointLayerRenderer.ensurePointsLayer();
  }

  _renderGroupSelectionBounds(selectableEntities, targetGroup, paperInst, zoom = 1) {
    if (!targetGroup || !paperInst || !Array.isArray(selectableEntities) || selectableEntities.length === 0) {
      return;
    }

    const activeGroupId = this.service?.activeGroupId || null;
    const groupedBounds = new Map();
    selectableEntities.forEach((entity) => {
      if (!entity || !entity.visible || !entity.bounds) return;
      const domain = this._getDomainEntity(entity);
      const groupId = entity.data?.groupId || domain?.data?.groupId;
      if (!groupId || groupId === activeGroupId) return;

      const existing = groupedBounds.get(groupId);
      groupedBounds.set(groupId, existing ? existing.unite(entity.bounds) : entity.bounds.clone());
    });

    if (groupedBounds.size === 0) return;

    const groupStyle = CAD_THEME?.selection?.group || {};
    const padding = (groupStyle.boundsPaddingPx ?? 6) / zoom;
    const strokeWidth = (groupStyle.boundsStrokeWidthPx ?? 1.0) / zoom;
    const dashArray = (groupStyle.boundsDashArrayPx || [4, 4]).map((v) => v / zoom);

    groupedBounds.forEach((bounds) => {
      const rect = new paperInst.Path.Rectangle({
        point: [bounds.left - padding, bounds.top - padding],
        size: [bounds.width + padding * 2, bounds.height + padding * 2],
        fillColor: null,
        strokeColor: groupStyle.boundsStrokeColor || groupStyle.strokeColor || '#88ff00',
        strokeWidth,
        dashArray,
        opacity: groupStyle.boundsOpacity ?? 0.5,
        insert: false,
        guide: true,
        data: { isAuxiliary: true }
      });
      targetGroup.addChild(rect);
    });
  }
}