/**
 * services/renderers/ParametricGripRenderer.js - Renderizado visual de grips y bordes paramétricos
 */

import { CAD_THEME } from '../../config/cadTheme.js';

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
    const { grips, outlineSegments, complementSegments } = gripProvider.getGrips();

    const rawColor = propertyManager
      ? propertyManager.getResolvedColor(entity)
      : (entity.data?.origStrokeColor || '#00e5ff');

    const entityColor = new paperInst.Color(rawColor);
    entityColor.alpha = 1.0;
    const activeColor = cfg.anchorStrokeSelected || '#ffff00';

    if (showCornerGrips && outlineSegments && outlineSegments.length === 4 && entity?.type !== 'bspline') {
      const [nw, ne, se, sw] = outlineSegments;
      const edges = [
        { id: 'n', from: nw, to: ne, cursor: 'ns-resize', cornerIds: ['nw', 'ne'] },
        { id: 'e', from: ne, to: se, cursor: 'ew-resize', cornerIds: ['ne', 'se'] },
        { id: 's', from: se, to: sw, cursor: 'ns-resize', cornerIds: ['se', 'sw'] },
        { id: 'w', from: sw, to: nw, cursor: 'ew-resize', cornerIds: ['sw', 'nw'] }
      ];

      edges.forEach((edge) => {
        const isEdgeHovered = Boolean(
          hoveredParametricGrip &&
          hoveredParametricGrip.entity === entity &&
          hoveredParametricGrip.gripId === edge.id
        );
        const isEdgeSelected = Array.isArray(selectedParametricGrips) && (
          entity?.type === 'image'
            ? selectedParametricGrips.some(
                (g) => (g?.entity === entity || g?.entity?.paperItem === paperItem) && g.gripId === edge.id
              )
            : edge.cornerIds.every((id) =>
                selectedParametricGrips.some(
                  (g) => (g?.entity === entity || g?.entity?.paperItem === paperItem) && g.gripId === id
                )
              )
        );
        const isEdgeActive = forceActiveHighlight || isEdgeSelected || Boolean(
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
      const isBSpline = entity?.type === 'bspline';
      const highlightMult = typeof getSelectionMultiplier === 'function'
        ? getSelectionMultiplier(paperItem)
        : 1.5;
      const resolvedHighlightWidth = typeof getResolvedStrokeWidth === 'function'
        ? getResolvedStrokeWidth(paperItem, highlightMult, zoom)
        : ((cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom);
      const outlineWidth = forceActiveHighlight
        ? Math.max((cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom, resolvedHighlightWidth)
        : ((cfg.anchorStrokeWidthNormalPx || 1.0) / zoom);
      const finalOutlineWidth = isBSpline
        ? ((cfg.bezierArmStrokeWidthPx ?? 0.5) / zoom)
        : outlineWidth;

      if (isBSpline) {
        const isClosed = Boolean(entity.closed) && outlineSegments.length >= 3;
        const segCount = isClosed ? outlineSegments.length : outlineSegments.length - 1;
        for (let i = 0; i < segCount; i += 1) {
          const nextIdx = (i + 1) % outlineSegments.length;
          const edgeId = `edge_${i}`;
          const isEdgeHovered = Boolean(
            hoveredParametricGrip &&
            hoveredParametricGrip.entity === entity &&
            hoveredParametricGrip.gripId === edgeId
          );
          const isCp0Selected = Array.isArray(selectedParametricGrips) && selectedParametricGrips.some(
            (g) => (g?.entity === entity || g?.entity?.paperItem === paperItem) && g.gripId === `cp_${i}`
          );
          const isCp1Selected = Array.isArray(selectedParametricGrips) && selectedParametricGrips.some(
            (g) => (g?.entity === entity || g?.entity?.paperItem === paperItem) && g.gripId === `cp_${nextIdx}`
          );
          const isEdgeSelected = isCp0Selected && isCp1Selected;
          const isEdgeActive = forceActiveHighlight || isEdgeSelected || Boolean(
            activeParametricGrip &&
            activeParametricGrip.entity === entity &&
            activeParametricGrip.gripId === edgeId
          );

          const armBaseWidth = (cfg.bezierArmStrokeWidthPx ?? 0.5) / zoom;
          const armHoverWidth = (cfg.bezierHandleStrokeWidthPx ?? 1.0) / zoom;
          const edgeStrokeWidth = isEdgeActive
            ? ((cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom)
            : (isEdgeHovered ? armHoverWidth : armBaseWidth);

          const edgeLine = new paperInst.Path.Line({
            from: outlineSegments[i],
            to: outlineSegments[nextIdx],
            strokeColor: isEdgeActive ? activeColor : entityColor,
            strokeWidth: edgeStrokeWidth,
            opacity: isEdgeActive ? 1.0 : (isEdgeHovered ? 0.9 : 0.7),
            insert: false
          });
          edgeLine.guide = true;
          edgeLine.data = {
            isParametricGrip: true,
            isParametricEdge: true,
            isBSplineEdge: true,
            gripId: edgeId,
            edgeIndex: i,
            cpIndices: [i, nextIdx],
            entity,
            cursor: 'pointer'
          };
          controlHandlesGroup.addChild(edgeLine);
        }
      } else {
        const boundingOutline = new paperInst.Path({
          segments: outlineSegments,
          closed: true,
          strokeColor: forceActiveHighlight ? activeColor : entityColor,
          strokeWidth: finalOutlineWidth,
          opacity: 1.0,
          insert: false
        });
        boundingOutline.guide = true;
        controlHandlesGroup.addChild(boundingOutline);
      }
    }

    if (showCornerGrips && Array.isArray(complementSegments) && complementSegments.length > 1) {
      const rbCfg = CAD_THEME.rubberBand || {};
      const rbStrokeColor = propertyManager
        ? propertyManager.getResolvedColor(entity)
        : (rbCfg.strokeColor || entityColor);
      const dashArray = (rbCfg.dashArrayPx || [2, 2]).map((v) => v / zoom);
      const complementPath = new paperInst.Path({
        segments: complementSegments,
        closed: false,
        strokeColor: forceActiveHighlight ? activeColor : rbStrokeColor,
        strokeWidth: (rbCfg.strokeWidthPx ?? 1) / zoom,
        dashArray,
        opacity: 0.5,
        insert: false
      });
      complementPath.guide = true;
      controlHandlesGroup.addChild(complementPath);
    }

    const visibleGrips = showCornerGrips
      ? grips
      : grips.filter((grip) => grip.id === 'center');

    const focalGrips = visibleGrips.filter((g) => g.style === 'bezierHandle');
    if (focalGrips.length === 2) {
      const [f1Grip, f2Grip] = focalGrips;
      if (f1Grip.point.getDistance(f2Grip.point) > (1 / zoom)) {
        const edgeId = 'focal_axis';
        const isEdgeHovered = Boolean(
          hoveredParametricGrip &&
          hoveredParametricGrip.entity === entity &&
          hoveredParametricGrip.gripId === edgeId
        );
        const isF1Selected = Array.isArray(selectedParametricGrips) && selectedParametricGrips.some(
          (g) => (g?.entity === entity || g?.entity?.paperItem === paperItem) && g.gripId === 'f1'
        );
        const isF2Selected = Array.isArray(selectedParametricGrips) && selectedParametricGrips.some(
          (g) => (g?.entity === entity || g?.entity?.paperItem === paperItem) && g.gripId === 'f2'
        );
        const isEdgeSelected = isF1Selected && isF2Selected;
        const isEdgeActive = forceActiveHighlight || isEdgeSelected || Boolean(
          activeParametricGrip &&
          activeParametricGrip.entity === entity &&
          activeParametricGrip.gripId === edgeId
        );
        const armBaseWidth = (cfg.bezierArmStrokeWidthPx ?? 0.5) / zoom;
        const armHoverWidth = (cfg.bezierHandleStrokeWidthPx ?? 1.0) / zoom;
        const edgeStrokeWidth = isEdgeActive
          ? ((cfg.anchorStrokeWidthSelectedPx || 1.5) / zoom)
          : (isEdgeHovered ? armHoverWidth : armBaseWidth);
        const focalBand = new paperInst.Path.Line({
          from: f1Grip.point,
          to: f2Grip.point,
          strokeColor: isEdgeActive ? activeColor : entityColor,
          strokeWidth: edgeStrokeWidth,
          opacity: isEdgeActive ? 1.0 : (isEdgeHovered ? 0.9 : 0.7),
          insert: false
        });
        focalBand.guide = true;
        focalBand.data = {
          isParametricGrip: true,
          isParametricEdge: true,
          gripId: edgeId,
          entity,
          cursor: 'pointer'
        };
        controlHandlesGroup.addChild(focalBand);
      }
    }

    const orderedGrips = [
      ...visibleGrips.filter((g) => g.style === 'bezierHandle'),
      ...visibleGrips.filter((g) => g.style !== 'bezierHandle' && g.id !== 'center'),
      ...visibleGrips.filter((g) => g.id === 'center')
    ];

    orderedGrips.forEach((grip) => {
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
      const isBezierStyle = grip.style === 'bezierHandle';
      const isCenterCross = grip.style === 'centerCross';
      const handleBaseSize = cfg.bezierHandleSizePx || 6.0;

      let sizePx = isBezierStyle ? handleBaseSize : normalSide;
      let strokeW = baseStrokeW;
      let strokeColor = entityColor;
      const fillColor = isActiveGrip
        ? (cfg.anchorFillSelected || cfg.anchorFillNormal || '#10141D')
        : (cfg.anchorFillNormal || '#10141D');
      const gripOpacity = Number.isFinite(grip.opacity) ? grip.opacity : 1;

      if (isActiveGrip) {
        sizePx = isCenterCross ? 9.0 : (isBezierStyle ? (handleBaseSize + 0.5) : selectedSide);
        strokeW = isCenterCross ? baseStrokeW : (cfg.anchorStrokeWidthSelectedPx || 1.5);
        strokeColor = activeColor;
      } else if (isHovered) {
        sizePx = isCenterCross ? 8.5 : (isBezierStyle ? (handleBaseSize + 0.5) : (normalSide + 0.5));
        strokeW = isCenterCross ? baseStrokeW : (cfg.anchorStrokeWidthHoverPx || 1.8);
      } else if (isCenterCross) {
        sizePx = 8.0;
      }

      const size = sizePx / zoom;
      const gripMarker = isCenterCross
        ? new paperInst.CompoundPath({
            children: [
              new paperInst.Path.Circle({ center: grip.point, radius: size / 1.5 }),
              new paperInst.Path.Line(grip.point.subtract([size, 0]), grip.point.add([size, 0])),
              new paperInst.Path.Line(grip.point.subtract([0, size]), grip.point.add([0, size]))
            ],
            strokeColor,
            strokeWidth: strokeW / zoom,
            fillColor: null,
            opacity: gripOpacity
          })
        : new paperInst.Path.Rectangle({
            point: [grip.point.x - size / 2, grip.point.y - size / 2],
            size: [size, size],
            fillColor,
            strokeColor,
            strokeWidth: strokeW / zoom,
            opacity: gripOpacity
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