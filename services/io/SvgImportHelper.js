/**
 * services/io/SvgImportHelper.js
 * Parseo XML de primitivas SVG exactas y heurísticas de detección analítica desde Bézier.
 */
import { ArcEntity } from '../../entities/ArcEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { EllipseEntity } from '../../entities/EllipseEntity.js';

export class SvgImportHelper {
  static detectCircularArcFromPath(p, pathItem) {
    if (!p || !(pathItem instanceof p.Path) || pathItem.closed) return null;
    if (!Array.isArray(pathItem.segments) || pathItem.segments.length < 2) return null;

    const totalLen = pathItem.length || 0;
    if (totalLen <= ArcEntity.MIN_RADIUS) return null;

    const pStart = pathItem.firstSegment.point;
    const pMid = pathItem.getPointAt(totalLen * 0.5);
    const pEnd = pathItem.lastSegment.point;
    if (!pStart || !pMid || !pEnd) return null;

    const solved = ArcEntity.circleFromThreePoints(pStart, pMid, pEnd, p.Point);
    if (!solved) return null;

    const sweep = ArcEntity.computeSweep(solved.startAngle, solved.endAngle, solved.anticlockwise);
    if (sweep < 0.01 || sweep > 359.99) return null;

    const expectedLen = solved.radius * (sweep * Math.PI / 180);
    const radialTol = Math.max(1e-3, solved.radius * 5e-4);
    if (Math.abs(totalLen - expectedLen) > Math.max(radialTol * 2, expectedLen * 2e-3)) {
      return null;
    }

    const samples = 12;
    let prevOffset = -1;
    for (let i = 0; i <= samples; i++) {
      const pt = i === 0 ? pStart : (i === samples ? pEnd : pathItem.getPointAt((totalLen * i) / samples));
      if (!pt) return null;
      if (Math.abs(pt.getDistance(solved.center) - solved.radius) > radialTol) return null;
      const ang = Math.atan2(pt.y - solved.center.y, pt.x - solved.center.x) * (180 / Math.PI);
      const offset = ArcEntity.computeSweep(solved.startAngle, ang, solved.anticlockwise);
      if (offset + 0.05 < prevOffset || offset > sweep + 0.05) return null;
      prevOffset = offset;
    }

    return solved;
  }

  static detectCircleFromPath(p, pathItem) {
    if (!p || !(pathItem instanceof p.Path) || !pathItem.closed) return null;
    if (!Array.isArray(pathItem.segments) || pathItem.segments.length < 4) return null;

    const totalLen = pathItem.length || 0;
    if (totalLen <= CircleEntity.MIN_RADIUS * 2 * Math.PI) return null;

    const bounds = pathItem.bounds;
    if (!bounds || Math.abs(bounds.width - bounds.height) > Math.max(1e-3, bounds.width * 1e-3)) {
      return null;
    }

    const center = bounds.center.clone();
    const radius = (bounds.width + bounds.height) * 0.25;
    if (!Number.isFinite(radius) || radius < CircleEntity.MIN_RADIUS) return null;

    const radialTol = Math.max(1e-3, radius * 5e-4);
    const samples = 16;
    for (let i = 0; i < samples; i++) {
      const pt = pathItem.getPointAt((totalLen * i) / samples);
      if (!pt || Math.abs(pt.getDistance(center) - radius) > radialTol) return null;
    }

    return { center, radius };
  }

  static fitEllipseConicFromPoints(p, pts) {
    if (!Array.isArray(pts) || pts.length < 5) return null;

    const m = Array.from({ length: 6 }, () => new Array(6).fill(0));
    for (const pt of pts) {
      const row = [pt.x * pt.x, pt.x * pt.y, pt.y * pt.y, pt.x, pt.y, 1];
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) {
          m[r][c] += row[r] * row[c];
        }
      }
    }

    const a = Array.from({ length: 5 }, (_, r) => [...m[r].slice(0, 5), -m[r][5]]);
    for (let col = 0; col < 5; col++) {
      let pivot = col;
      for (let r = col + 1; r < 5; r++) {
        if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
      }
      if (Math.abs(a[pivot][col]) < 1e-12) return null;
      [a[col], a[pivot]] = [a[pivot], a[col]];
      const div = a[col][col];
      for (let c = col; c <= 5; c++) a[col][c] /= div;
      for (let r = 0; r < 5; r++) {
        if (r === col) continue;
        const factor = a[r][col];
        for (let c = col; c <= 5; c++) a[r][c] -= factor * a[col][c];
      }
    }

    const [A, B, C, D, E] = a.map((row) => row[5]);
    const F = 1;
    const disc = B * B - 4 * A * C;
    if (disc >= -1e-9) return null;

    const cx = (2 * C * D - B * E) / disc;
    const cy = (2 * A * E - B * D) / disc;
    const rotRad = 0.5 * Math.atan2(B, A - C);
    const cosT = Math.cos(rotRad);
    const sinT = Math.sin(rotRad);

    const Ap = A * cosT * cosT + B * cosT * sinT + C * sinT * sinT;
    const Cp = A * sinT * sinT - B * cosT * sinT + C * cosT * cosT;
    const Fp = A * cx * cx + B * cx * cy + C * cy * cy + D * cx + E * cy + F;

    if (Math.abs(Ap) < 1e-12 || Math.abs(Cp) < 1e-12) return null;
    const rxSq = -Fp / Ap;
    const rySq = -Fp / Cp;
    if (rxSq <= 0 || rySq <= 0) return null;

    const rx = Math.sqrt(rxSq);
    const ry = Math.sqrt(rySq);
    if (!Number.isFinite(rx) || !Number.isFinite(ry)) return null;
    if (rx < EllipseEntity.MIN_RADIUS || ry < EllipseEntity.MIN_RADIUS) return null;
    if (Math.abs(rx - ry) <= Math.max(1e-3, Math.max(rx, ry) * 1e-3)) return null;

    return {
      center: new p.Point(cx, cy),
      rx,
      ry,
      rotationAngle: (rotRad * 180) / Math.PI
    };
  }

  static detectEllipseOrEllipticalArcFromPath(p, pathItem) {
    if (!p || !(pathItem instanceof p.Path)) return null;
    if (!Array.isArray(pathItem.segments) || pathItem.segments.length < 2) return null;

    const totalLen = pathItem.length || 0;
    if (totalLen <= EllipseEntity.MIN_RADIUS) return null;

    const fitSamples = 7;
    const samplePts = [];
    for (let i = 0; i < fitSamples; i++) {
      const offset = pathItem.closed ? (totalLen * i) / fitSamples : (totalLen * i) / (fitSamples - 1);
      const pt = pathItem.getPointAt(offset);
      if (!pt) return null;
      samplePts.push(pt);
    }

    const solved = SvgImportHelper.fitEllipseConicFromPoints(p, samplePts);
    if (!solved) return null;

    const { center, rx, ry, rotationAngle } = solved;
    const rotRad = (rotationAngle * Math.PI) / 180;
    const cosT = Math.cos(rotRad);
    const sinT = Math.sin(rotRad);
    const radialTol = Math.max(2e-3, Math.max(rx, ry) * 1.5e-3);

    const localParamAngle = (pt) => {
      const dx = pt.x - center.x;
      const dy = pt.y - center.y;
      const lx = (dx * cosT + dy * sinT) / rx;
      const ly = (-dx * sinT + dy * cosT) / ry;
      return {
        normRadius: Math.hypot(lx, ly),
        angleDeg: (Math.atan2(ly, lx) * 180) / Math.PI
      };
    };

    const verifySamples = 16;
    const angles = [];
    for (let i = 0; i <= verifySamples; i++) {
      if (pathItem.closed && i === verifySamples) break;
      const pt = i === 0
        ? pathItem.firstSegment.point
        : (!pathItem.closed && i === verifySamples ? pathItem.lastSegment.point : pathItem.getPointAt((totalLen * i) / verifySamples));
      if (!pt) return null;
      const { normRadius, angleDeg } = localParamAngle(pt);
      if (Math.abs(normRadius - 1) * Math.max(rx, ry) > radialTol) return null;
      angles.push(angleDeg);
    }

    if (pathItem.closed) {
      return { isClosed: true, center, rx, ry, rotationAngle };
    }

    const startAngle = angles[0];
    const endAngle = angles[angles.length - 1];
    const midAngle = angles[Math.floor(angles.length / 2)];
    const cwSweep = ArcEntity.computeSweep(startAngle, endAngle, false);
    const cwMidOffset = ArcEntity.computeSweep(startAngle, midAngle, false);
    const anticlockwise = cwMidOffset > cwSweep;
    const totalSweep = ArcEntity.computeSweep(startAngle, endAngle, anticlockwise);
    if (totalSweep < 0.01 || totalSweep > 359.99) return null;

    let prevOffset = -1;
    for (const ang of angles) {
      const offset = ArcEntity.computeSweep(startAngle, ang, anticlockwise);
      if (offset + 0.1 < prevOffset || offset > totalSweep + 0.1) return null;
      prevOffset = offset;
    }

    return { isClosed: false, center, rx, ry, rotationAngle, startAngle, endAngle, anticlockwise };
  }

  static parseExactSvgArcCommand(dAttr) {
    if (!dAttr || typeof dAttr !== 'string') return null;
    const match = dAttr.trim().match(
      /^M\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[,\s]+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*A\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[,\s]+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[,\s]+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[,\s]+([01])[,\s]*([01])[,\s]+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[,\s]+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)$/i
    );
    if (!match) return null;

    const x1 = Number(match[1]);
    const y1 = Number(match[2]);
    let rx = Math.abs(Number(match[3]));
    let ry = Math.abs(Number(match[4]));
    const xAxisRotationDeg = Number(match[5]);
    const largeArcFlag = Number(match[6]);
    const sweepFlag = Number(match[7]);
    const x2 = Number(match[8]);
    const y2 = Number(match[9]);

    if (![x1, y1, rx, ry, xAxisRotationDeg, x2, y2].every(Number.isFinite)) return null;
    if (rx <= 1e-6 || ry <= 1e-6) return null;
    if (Math.hypot(x2 - x1, y2 - y1) <= 1e-6) return null;

    const phi = (xAxisRotationDeg * Math.PI) / 180;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);

    const dx2 = (x1 - x2) * 0.5;
    const dy2 = (y1 - y2) * 0.5;
    const x1p = cosPhi * dx2 + sinPhi * dy2;
    const y1p = -sinPhi * dx2 + cosPhi * dy2;

    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
      const scale = Math.sqrt(lambda);
      rx *= scale;
      ry *= scale;
    }

    const rxSq = rx * rx;
    const rySq = ry * ry;
    const x1pSq = x1p * x1p;
    const y1pSq = y1p * y1p;
    const num = Math.max(0, rxSq * rySq - rxSq * y1pSq - rySq * x1pSq);
    const den = rxSq * y1pSq + rySq * x1pSq;
    if (den <= 1e-12) return null;

    const sign = largeArcFlag === sweepFlag ? -1 : 1;
    const coef = sign * Math.sqrt(num / den);
    const cxp = coef * ((rx * y1p) / ry);
    const cyp = coef * (-(ry * x1p) / rx);

    const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
    const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;

    const vecAngle = (ux, uy, vx, vy) => {
      const dot = ux * vx + uy * vy;
      const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
      if (len <= 1e-12) return 0;
      const ang = Math.acos(Math.max(-1, Math.min(1, dot / len)));
      return ux * vy - uy * vx < 0 ? -ang : ang;
    };

    const ux = (x1p - cxp) / rx;
    const uy = (y1p - cyp) / ry;
    const vx = (-x1p - cxp) / rx;
    const vy = (-y1p - cyp) / ry;

    const theta1Rad = vecAngle(1, 0, ux, uy);
    let dThetaRad = vecAngle(ux, uy, vx, vy);
    if (sweepFlag === 0 && dThetaRad > 0) dThetaRad -= Math.PI * 2;
    if (sweepFlag === 1 && dThetaRad < 0) dThetaRad += Math.PI * 2;

    const startAngle = (theta1Rad * 180) / Math.PI;
    const endAngle = ((theta1Rad + dThetaRad) * 180) / Math.PI;
    const anticlockwise = sweepFlag === 0;
    const isCircular = Math.abs(rx - ry) <= 1e-6;

    return {
      isCircular,
      cx,
      cy,
      rx,
      ry,
      rotationAngle: xAxisRotationDeg,
      startAngle,
      endAngle,
      anticlockwise
    };
  }

  static hasAncestorTransform(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute('transform') && cur.getAttribute('transform').trim() !== '') {
        return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  static parseRotateTransformDeg(transformAttr) {
    if (!transformAttr || typeof transformAttr !== 'string') return 0;
    const match = transformAttr.trim().match(/^rotate\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i);
    return match ? Number(match[1]) || 0 : 0;
  }

  static isOnlySimpleRotateOrEmpty(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const tr = (cur.getAttribute('transform') || '').trim();
      if (tr !== '') {
        if (cur !== el) return false;
        if (!/^rotate\(\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:\s*[,\s]\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*[,\s]\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)?\s*\)$/i.test(tr)) {
          return false;
        }
      }
      cur = cur.parentNode;
    }
    return true;
  }

  static detectClosedOrthogonalRectangle(p, pathItem) {
    if (!p || !(pathItem instanceof p.Path) || !pathItem.closed) return null;
    if (!Array.isArray(pathItem.segments) || pathItem.segments.length !== 4) return null;

    for (const seg of pathItem.segments) {
      if ((seg.handleIn && seg.handleIn.length > 1e-4) || (seg.handleOut && seg.handleOut.length > 1e-4)) {
        return null;
      }
    }

    const pts = pathItem.segments.map((s) => s.point);
    const edges = [
      pts[1].subtract(pts[0]),
      pts[2].subtract(pts[1]),
      pts[3].subtract(pts[2]),
      pts[0].subtract(pts[3])
    ];

    const lengths = edges.map((e) => e.length);
    if (lengths.some((len) => len <= 1e-4)) return null;

    for (let i = 0; i < 4; i++) {
      const u1 = edges[i].normalize();
      const u2 = edges[(i + 1) % 4].normalize();
      if (Math.abs(u1.dot(u2)) > 1e-3) return null;
    }

    return pts.map((pt) => pt.clone());
  }

  static hasBezierHandles(pathItem) {
    if (!Array.isArray(pathItem?.segments)) return false;
    return pathItem.segments.some(
      (seg) => (seg.handleIn && seg.handleIn.length > 1e-4) || (seg.handleOut && seg.handleOut.length > 1e-4)
    );
  }

  static extractExactSvgPrimitivesMap(svgString) {
    const primitiveSpecsById = new Map();
    const groupMetaById = new Map();
    if (!svgString || typeof DOMParser === 'undefined') {
      return { sanitizedSvg: svgString, primitiveSpecsById, groupMetaById };
    }

    const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
    if (doc.querySelector('parsererror')) {
      return { sanitizedSvg: svgString, primitiveSpecsById, groupMetaById };
    }

    let counter = 0;

    const findAncestorGroupMeta = (el) => {
      let cur = el?.parentNode;
      while (cur && cur.nodeType === 1) {
        if (cur.tagName && cur.tagName.toLowerCase() === 'g' && cur.hasAttribute('data-group-id')) {
          return {
            groupId: cur.getAttribute('data-group-id'),
            groupName: cur.getAttribute('data-group-name') || cur.getAttribute('id') || 'Grupo'
          };
        }
        cur = cur.parentNode;
      }
      return null;
    };

    const ensureMarkerId = (el) => {
      const existing = el.getAttribute('id') || '';
      if (existing.startsWith('__carpincho_exact_prim_')) return existing;
      const markerId = `__carpincho_exact_prim_${counter++}__`;
      el.setAttribute('id', markerId);
      return markerId;
    };

    doc.querySelectorAll('circle').forEach((el) => {
      const isPoint = el.getAttribute('data-entity-type') === 'point';
      if (SvgImportHelper.hasAncestorTransform(el)) return;
      const cx = Number(el.getAttribute('cx') ?? 0);
      const cy = Number(el.getAttribute('cy') ?? 0);
      const r = Number(el.getAttribute('r') ?? 0);
      if (![cx, cy, r].every(Number.isFinite) || r <= 1e-6) return;
      const markerId = ensureMarkerId(el);
      primitiveSpecsById.set(markerId, { kind: isPoint ? 'point' : 'circle', cx, cy, r });
    });

    doc.querySelectorAll('ellipse').forEach((el) => {
      if (!SvgImportHelper.isOnlySimpleRotateOrEmpty(el)) return;
      const cx = Number(el.getAttribute('cx') ?? 0);
      const cy = Number(el.getAttribute('cy') ?? 0);
      const rx = Number(el.getAttribute('rx') ?? 0);
      const ry = Number(el.getAttribute('ry') ?? 0);
      const rotationAngle = SvgImportHelper.parseRotateTransformDeg(el.getAttribute('transform'));
      if (![cx, cy, rx, ry, rotationAngle].every(Number.isFinite) || rx <= 1e-6 || ry <= 1e-6) return;
      const markerId = ensureMarkerId(el);
      primitiveSpecsById.set(markerId, { kind: 'ellipse', cx, cy, rx, ry, rotationAngle });
    });

    doc.querySelectorAll('rect').forEach((el) => {
      if (!SvgImportHelper.isOnlySimpleRotateOrEmpty(el)) return;
      const x = Number(el.getAttribute('x') ?? 0);
      const y = Number(el.getAttribute('y') ?? 0);
      const width = Number(el.getAttribute('width') ?? 0);
      const height = Number(el.getAttribute('height') ?? 0);
      const rx = Number(el.getAttribute('rx') ?? 0);
      const ry = Number(el.getAttribute('ry') ?? 0);
      const rotationAngle = SvgImportHelper.parseRotateTransformDeg(el.getAttribute('transform'));
      if (![x, y, width, height, rotationAngle].every(Number.isFinite) || width <= 1e-6 || height <= 1e-6) return;
      const cornerRadius = Math.max(0, Number.isFinite(rx) && rx > 0 ? rx : (Number.isFinite(ry) ? ry : 0));
      const markerId = ensureMarkerId(el);
      primitiveSpecsById.set(markerId, { kind: 'rect', x, y, width, height, rotationAngle, cornerRadius });
    });

    doc.querySelectorAll('path[d]').forEach((pathEl) => {
      if (SvgImportHelper.hasAncestorTransform(pathEl)) return;
      const parsedArc = SvgImportHelper.parseExactSvgArcCommand(pathEl.getAttribute('d'));
      if (!parsedArc) return;
      const markerId = ensureMarkerId(pathEl);
      primitiveSpecsById.set(markerId, { kind: 'arc', ...parsedArc });
    });

    doc.querySelectorAll('circle, ellipse, rect, path, line, polyline, polygon').forEach((el) => {
      const groupMeta = findAncestorGroupMeta(el);
      if (!groupMeta) return;
      const markerId = ensureMarkerId(el);
      groupMetaById.set(markerId, groupMeta);
    });

    if (primitiveSpecsById.size === 0 && groupMetaById.size === 0) {
      return { sanitizedSvg: svgString, primitiveSpecsById, groupMetaById };
    }
    return {
      sanitizedSvg: new XMLSerializer().serializeToString(doc),
      primitiveSpecsById,
      groupMetaById
    };
  }
}
