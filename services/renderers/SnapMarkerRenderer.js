/**
 * services/renderers/SnapMarkerRenderer.js - Renderizado vectorial de marcadores OSNAP con contorno exterior configurable
 */

import { CAD_THEME } from '../../config/cadTheme.js';

export class SnapMarkerRenderer {
  static render(group, point, type, zoom, paperInst = null) {
    if (!group || !point || !type || type === 'none') return;
    const p = paperInst || group?.project?._scope || group?._project?._scope || null;
    if (!p) throw new Error('SnapMarkerRenderer.render: instancia de Paper.js requerida.');

    const {
      snapStrokeColor,
      snapFillColor,
      snapBgColor,
      snapStrokeWidthPx,
      snapOutlineWidthPx = 0.8,
      snapMarkerSizePx,
      intersectionWidthMultiplier = 1.4,
      intersectionExtensionEnabled = true,
      extensionFactor = 1.3
    } = CAD_THEME.hud;

    const px = 1 / zoom;
    const size = snapMarkerSizePx * px;
    const strokeWidth = snapStrokeWidthPx * px;
    const outlinePx = snapOutlineWidthPx * px;

    // Desplazamiento calibrado para que el anillo oscuro quede oculto bajo el trazo verde
    // y sobresalga exactamente `snapOutlineWidthPx` hacia el exterior sin invadir el relleno.
    const bleed = 0.15 * px;
    const outset = strokeWidth * 0.5 + outlinePx * 0.5 - bleed;
    const outerRingWidth = outlinePx + 2 * bleed;

    const bgItems = [];
    const fgItems = [];

    const addClosedOutline = (path) => {
      path.strokeColor = snapBgColor;
      path.strokeWidth = outerRingWidth;
      path.fillColor = null;
      bgItems.push(path);
    };

    const addClosedForeground = (path, fill = snapFillColor) => {
      path.strokeColor = snapStrokeColor;
      path.strokeWidth = strokeWidth;
      path.fillColor = fill;
      fgItems.push(path);
    };

    const addOpenLine = (from, to, {
      fgWidth = strokeWidth,
      extraTipPx = outlinePx
    } = {}) => {
      const dir = to.subtract(from);
      const ext = dir.length > 0 ? dir.normalize(extraTipPx) : new p.Point(0, 0);

      const bgLine = new p.Path.Line({ from: from.subtract(ext), to: to.add(ext), insert: false });
      bgLine.strokeColor = snapBgColor;
      bgLine.strokeWidth = fgWidth + 2 * outlinePx;
      bgLine.strokeCap = 'butt';
      bgItems.push(bgLine);

      const fgLine = new p.Path.Line({ from, to, insert: false });
      fgLine.strokeColor = snapStrokeColor;
      fgLine.strokeWidth = fgWidth;
      fgLine.strokeCap = 'butt';
      fgItems.push(fgLine);
    };

    if (type === 'node') {
      addClosedOutline(new p.Path.Circle({ center: point, radius: size * 0.5 + outset, insert: false }));
      addClosedForeground(new p.Path.Circle({ center: point, radius: size * 0.5, insert: false }));
      fgItems.push(new p.Path.Circle({
        center: point,
        radius: size * 0.15,
        fillColor: snapStrokeColor,
        insert: false
      }));
    } else if (type === 'endpoint') {
      addClosedOutline(new p.Path.Rectangle({
        center: point,
        size: [size + 2 * outset, size + 2 * outset],
        insert: false
      }));
      addClosedForeground(new p.Path.Rectangle({
        center: point,
        size: [size, size],
        insert: false
      }));
    } else if (type === 'midpoint') {
      const radius = size * 0.6;
      addClosedOutline(new p.Path.RegularPolygon({
        center: point,
        sides: 3,
        radius: radius + 2 * outset,
        insert: false
      }));
      addClosedForeground(new p.Path.RegularPolygon({
        center: point,
        sides: 3,
        radius,
        insert: false
      }));
    } else if (type === 'intersection') {
      const half = size * 0.5;
      const interWidth = strokeWidth * intersectionWidthMultiplier;
      const effectiveExtensionFactor = intersectionExtensionEnabled ? extensionFactor : 1;
      const tipExt = half * (effectiveExtensionFactor - 1) + outlinePx;

      addOpenLine(
        point.subtract(new p.Point(half, half)),
        point.add(new p.Point(half, half)),
        { fgWidth: interWidth, extraTipPx: tipExt }
      );
      addOpenLine(
        point.subtract(new p.Point(-half, half)),
        point.add(new p.Point(-half, half)),
        { fgWidth: interWidth, extraTipPx: tipExt }
      );
    } else if (type === 'grid') {
      const r = size * 0.35;
      bgItems.push(new p.Path.Circle({ center: point, radius: r + outlinePx, fillColor: snapBgColor, insert: false }));
      fgItems.push(new p.Path.Circle({ center: point, radius: r, fillColor: snapStrokeColor, insert: false }));
    } else if (type === 'center') {
      addClosedOutline(new p.Path.Circle({ center: point, radius: size * 0.5 + outset, insert: false }));
      addClosedForeground(new p.Path.Circle({ center: point, radius: size * 0.5, insert: false }));
    } else if (type === 'quadrant') {
      const radius = size * 0.55;
      const outer = new p.Path.RegularPolygon({
        center: point,
        sides: 4,
        radius: radius + Math.SQRT2 * outset,
        insert: false
      });
      outer.rotate(45, point);
      addClosedOutline(outer);

      const inner = new p.Path.RegularPolygon({ center: point, sides: 4, radius, insert: false });
      inner.rotate(45, point);
      addClosedForeground(inner);
    } else if (type === 'perpendicular') {
      const half = size * 0.5;
      const silhouette = new p.Path({
        segments: [
          point.add(new p.Point(-half - outset, -half - outlinePx)),
          point.add(new p.Point(-half - outset, half + outset)),
          point.add(new p.Point(half + outlinePx, half + outset)),
          point.add(new p.Point(half + outlinePx, half - outset)),
          point.add(new p.Point(outset, half - outset)),
          point.add(new p.Point(outset, -outset)),
          point.add(new p.Point(-half + outset, -outset)),
          point.add(new p.Point(-half + outset, -half - outlinePx))
        ],
        closed: true,
        insert: false
      });
      addClosedOutline(silhouette);

      const innerSquareFill = new p.Path.Rectangle({
        from: point.add(new p.Point(-half, 0)),
        to: point.add(new p.Point(0, half)),
        fillColor: snapFillColor,
        strokeColor: null,
        insert: false
      });
      const outerCorner = new p.Path({
        segments: [
          point.add(new p.Point(-half, -half)),
          point.add(new p.Point(-half, half)),
          point.add(new p.Point(half, half))
        ],
        strokeColor: snapStrokeColor,
        strokeWidth,
        strokeCap: 'butt',
        insert: false
      });
      const innerCorner = new p.Path({
        segments: [
          point.add(new p.Point(-half, 0)),
          point,
          point.add(new p.Point(0, half))
        ],
        strokeColor: snapStrokeColor,
        strokeWidth,
        strokeCap: 'butt',
        insert: false
      });
      fgItems.push(innerSquareFill, outerCorner, innerCorner);
    } else if (type === 'tangent') {
      const radius = size * 0.45;
      addClosedOutline(new p.Path.Circle({ center: point, radius: radius + outset, insert: false }));
      addClosedForeground(new p.Path.Circle({ center: point, radius, insert: false }));
      addOpenLine(
        point.add(new p.Point(-size * 0.55, -radius)),
        point.add(new p.Point(size * 0.55, -radius)),
        { fgWidth: strokeWidth, extraTipPx: outlinePx }
      );
    } else if (type === 'nearest') {
      const half = size * 0.5;
      const diagOutset = Math.SQRT2 * outset;
      const outerX = half + outset + diagOutset;
      const outerY = half + outset;

      const outerBowtie = new p.Path({
        segments: [
          point.add(new p.Point(-outerX, -outerY)),
          point.add(new p.Point(outerX, -outerY)),
          point.add(new p.Point(diagOutset, 0)),
          point.add(new p.Point(outerX, outerY)),
          point.add(new p.Point(-outerX, outerY)),
          point.add(new p.Point(-diagOutset, 0))
        ],
        closed: true,
        insert: false
      });
      addClosedOutline(outerBowtie);

      const innerBowtie = new p.Path({
        segments: [
          point.add(new p.Point(-half, -half)),
          point.add(new p.Point(half, -half)),
          point.add(new p.Point(-half, half)),
          point.add(new p.Point(half, half))
        ],
        closed: true,
        insert: false
      });
      addClosedForeground(innerBowtie);
    }

    group.addChildren(bgItems);
    group.addChildren(fgItems);
  }
}