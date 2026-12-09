/**
 * services/renderers/ParametricGripRenderer.js - Renderizado visual de grips y bordes paramétricos
 */

export class ParametricGripRenderer {
  render(
    entity,
    controlHandlesGroup,
    {
      paper: paperArg,
      zoom,
      cfg,
      propertyManager,
      hoveredParametricGrip,
      activeParametricGrip,
      selectedParametricGrips = [],
      showCornerGrips = true,
      forceActiveHighlight = false,
      getSelectionMultiplier = null,
      getResolvedStrokeWidth = null
    }
  ) {
    const paperInst = paperArg;
    const gripProvider = typeof entity?.getGrips === 'function' ? entity : entity?.data?.controller;
    if (!paperInst || !gripProvider || !controlHandlesGroup) return;

    const paperItem = entity?.paperItem || entity;
    const { grips, outlineSegments } = gripProvider.getGrips();

    const rawColor = propertyManager
      ? propertyManager.getResolvedColor(entity)
      : (entity.data?.origStrokeColor || '#00e5ff');

    const entityColor = new paperInst.Color(rawColor);
    entityColor.alpha = 1.0;
    const activeColor = cfg.anchorStrokeSelected || '#ffff00';

    if (showCornerGrips && outlineSegments && outlineSegments.length === 4) {
      const [nw, ne, se, sw] = outlineSegments;
      const edges = [
        { id: 'n', from: nw, to: ne, cursor: 'ns-resize' },
        { id: 'e', from: ne, to: se, cursor: 'ew-resize' },
        { id: 's', from: se, to: sw, cursor: 'ns-resize' },
        { id: 'w', from: sw, to: nw, cursor: 'ew-resize' }
      ];

      edges.forEach((edge) => {
        const isEdgeHovered = Boolean(
          hoveredParametricGrip &&
          hoveredParametricGrip.entity === entity &&
          hoveredParametricGrip.gripId === edge.id
        );
        const isEdgeActive = forceActiveHighlight || Boolean(
          activeParametricGrip &&
          activeParametricGrip.entity === entity &&
          activeParametricGrip.gripId === edge.id
        );

        const edgeStrokeColor = isEdgeActive ? activeColor : entityColor;
        const edgeStrokeWidthPx = isEdgeActive
          ? (cfg.anchorStrokeWidthSelectedPx || 1.5)
          : (isEdgeHovered ? (cfg.anchorStrokeWidthHoverPx || 1.8) : (cfg.anchorStrokeWidthNormalPx || 1.0));
        const highlightMult = typeof getSelectionMultiplier === 'function'
          ? getSelectionMultiplier(paperItem)
          : 1.5;
        const resolvedHighlightWidth = typeof getResolvedStrokeWidth === 'function'
          ? getResolvedStrokeWidth(paperItem, highlightMult, zoom)
          : (edgeStrokeWidthPx / zoom);
        const edgeStrokeWidth = isEdgeActive
          ? Math.max(edgeStrokeWidthPx / zoom, resolvedHighlightWidth)
          : (edgeStrokeWidthPx / zoom);

        const edgeLine = new paperInst.Path.Line({
          from: edge.from,
          to: edge.to,
          strokeColor: edgeStrokeColor,
          strokeWidth: edgeStrokeWidth,
          insert: false
        });
        edgeLine.guide = true;
        edgeLine.data = {
          isParametricGrip: true,
          isParametricEdge: true,
          gripId: edge.id,
          entity,
          cursor: edge.cursor
        };
        controlHandlesGroup.addChild(edgeLine);
      });
    } else if (outlineSegments && outlineSegments.length > 1) {
      const highlightMult = typeof getSelectionMultiplier === 'function'
        ? getSelectionMultiplier(paperItem)
        : 1.5;
      const resolvedHighlightWidth = typeof getResolvedStrokeWidth === 'function'
        ? getResolvedStrokeWidth(paperItem, highlightMult, zoom)
        : ((cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom);
      const outlineWidth = forceActiveHighlight
        ? Math.max((cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom, resolvedHighlightWidth)
        : ((cfg.anchorStrokeWidthNormalPx || 1.0) / zoom);

      const boundingOutline = new paperInst.Path({
        segments: outlineSegments,
        closed: true,
        strokeColor: forceActiveHighlight ? activeColor : entityColor,
        strokeWidth: outlineWidth,
        insert: false
      });
      boundingOutline.guide = true;
      controlHandlesGroup.addChild(boundingOutline);
    }

    const visibleGrips = showCornerGrips
      ? grips
      : grips.filter((grip) => grip.id === 'center');

    visibleGrips.forEach((grip) => {
      const isCenter = grip.id === 'center';
      const isHovered = Boolean(
        hoveredParametricGrip &&
        hoveredParametricGrip.entity === entity &&
        hoveredParametricGrip.gripId === grip.id
      );
      const isSelectedGrip = Array.isArray(selectedParametricGrips) && selectedParametricGrips.some(
        (g) => (g?.entity === entity || g?.entity?.paperItem === paperItem) && g.gripId === grip.id
      );
      const isActiveGrip = forceActiveHighlight || isSelectedGrip || Boolean(
        activeParametricGrip &&
        activeParametricGrip.entity === entity &&
        activeParametricGrip.gripId === grip.id
      );

      const normalSide = cfg.anchorSizeNormalPx || 7.0;
      const selectedSide = cfg.anchorSizeSelectedPx || 7.5;
      const baseStrokeW = cfg.anchorStrokeWidthNormalPx || 1.0;

      let sizePx = normalSide;
      let strokeW = baseStrokeW;
      let strokeColor = entityColor;
      const fillColor = isActiveGrip
        ? (cfg.anchorFillSelected || cfg.anchorFillNormal || '#10141D')
        : (cfg.anchorFillNormal || '#10141D');

      if (isActiveGrip) {
        sizePx = selectedSide;
        strokeW = cfg.anchorStrokeWidthSelectedPx || 1.5;
        strokeColor = activeColor;
      } else if (isHovered) {
        sizePx = normalSide + 0.5;
        strokeW = cfg.anchorStrokeWidthHoverPx || 1.8;
      }

      const size = sizePx / zoom;
      const gripMarker = new paperInst.Path.Rectangle({
        point: [grip.point.x - size / 2, grip.point.y - size / 2],
        size: [size, size],
        fillColor,
        strokeColor,
        strokeWidth: strokeW / zoom
      });

      gripMarker.data = {
        isParametricGrip: true,
        gripId: grip.id,
        entity,
        cursor: grip.cursor
      };

      controlHandlesGroup.addChild(gripMarker);
    });
  }
}