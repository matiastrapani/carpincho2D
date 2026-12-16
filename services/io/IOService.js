/**
 * services/io/IOService.js - Exportación e Importación de archivos (Imágenes y SVG)
 */
import { ImageEntity } from '../../entities/ImageEntity.js';
import { ArcEntity } from '../../entities/ArcEntity.js';
import { CircleEntity } from '../../entities/CircleEntity.js';
import { EllipseEntity } from '../../entities/EllipseEntity.js';
import { EllipticalArcEntity } from '../../entities/EllipticalArcEntity.js';
import { RectangleEntity } from '../../entities/RectangleEntity.js';
import { SvgExportHelper } from './SvgExportHelper.js';
import { AddEntityCommand, ImportSVGCommand } from '../commands/cadCommands.js';
import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

// ============================================================================
// HEURÍSTICAS DE DETECCIÓN ANALÍTICA DESDE CURVAS BÉZIER
// TODO: Exponer como opción configurable en el importador SVG para archivos
//       provenientes de programas externos que exportan primitivas como Bézier
//       (p. ej. options.detectAnalyticalPrimitivesFromBezier = true).
// ============================================================================

function detectCircularArcFromPath(p, pathItem) {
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

function detectCircleFromPath(p, pathItem) {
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

function fitEllipseConicFromPoints(p, pts) {
  if (!Array.isArray(pts) || pts.length < 5) return null;

  // Construir matriz normal M^T * M (6x6) para A*x^2 + B*x*y + C*y^2 + D*x + E*y + F = 0
  const m = Array.from({ length: 6 }, () => new Array(6).fill(0));
  for (const pt of pts) {
    const row = [pt.x * pt.x, pt.x * pt.y, pt.y * pt.y, pt.x, pt.y, 1];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        m[r][c] += row[r] * row[c];
      }
    }
  }

  // Fijar F = 1 (o resolver sistema 5x5 con eliminación gaussiana)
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

function detectEllipseOrEllipticalArcFromPath(p, pathItem) {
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

  const solved = fitEllipseConicFromPoints(p, samplePts);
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

/**
 * Parsea estrictamente un comando SVG de arco único ("M x1,y1 A rx,ry xRot largeArc,sweep x2,y2")
 * y calcula su parametrización analítica exacta según la especificación W3C SVG (endpoint-to-center).
 */
function parseExactSvgArcCommand(dAttr) {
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

  // Corrección de radios según especificación W3C SVG F.6.6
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

function hasAncestorTransform(el) {
  let cur = el;
  while (cur && cur.nodeType === 1) {
    if (cur.hasAttribute('transform') && cur.getAttribute('transform').trim() !== '') {
      return true;
    }
    cur = cur.parentNode;
  }
  return false;
}

function parseRotateTransformDeg(transformAttr) {
  if (!transformAttr || typeof transformAttr !== 'string') return 0;
  const match = transformAttr.trim().match(/^rotate\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i);
  return match ? Number(match[1]) || 0 : 0;
}

function isOnlySimpleRotateOrEmpty(el) {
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

function detectClosedOrthogonalRectangle(p, pathItem) {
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

function extractExactSvgPrimitivesMap(svgString) {
  const primitiveSpecsById = new Map();
  if (!svgString || typeof DOMParser === 'undefined') return { sanitizedSvg: svgString, primitiveSpecsById };

  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return { sanitizedSvg: svgString, primitiveSpecsById };

  let counter = 0;

  doc.querySelectorAll('circle').forEach((el) => {
    if (hasAncestorTransform(el)) return;
    const cx = Number(el.getAttribute('cx') ?? 0);
    const cy = Number(el.getAttribute('cy') ?? 0);
    const r = Number(el.getAttribute('r') ?? 0);
    if (![cx, cy, r].every(Number.isFinite) || r <= 1e-6) return;
    const markerId = `__carpincho_exact_prim_${counter++}__`;
    primitiveSpecsById.set(markerId, { kind: 'circle', cx, cy, r });
    el.setAttribute('id', markerId);
  });

  doc.querySelectorAll('ellipse').forEach((el) => {
    if (!isOnlySimpleRotateOrEmpty(el)) return;
    const cx = Number(el.getAttribute('cx') ?? 0);
    const cy = Number(el.getAttribute('cy') ?? 0);
    const rx = Number(el.getAttribute('rx') ?? 0);
    const ry = Number(el.getAttribute('ry') ?? 0);
    const rotationAngle = parseRotateTransformDeg(el.getAttribute('transform'));
    if (![cx, cy, rx, ry, rotationAngle].every(Number.isFinite) || rx <= 1e-6 || ry <= 1e-6) return;
    const markerId = `__carpincho_exact_prim_${counter++}__`;
    primitiveSpecsById.set(markerId, { kind: 'ellipse', cx, cy, rx, ry, rotationAngle });
    el.setAttribute('id', markerId);
  });

  doc.querySelectorAll('rect').forEach((el) => {
    if (!isOnlySimpleRotateOrEmpty(el)) return;
    const x = Number(el.getAttribute('x') ?? 0);
    const y = Number(el.getAttribute('y') ?? 0);
    const width = Number(el.getAttribute('width') ?? 0);
    const height = Number(el.getAttribute('height') ?? 0);
    const rx = Number(el.getAttribute('rx') ?? 0);
    const ry = Number(el.getAttribute('ry') ?? 0);
    const rotationAngle = parseRotateTransformDeg(el.getAttribute('transform'));
    if (![x, y, width, height, rotationAngle].every(Number.isFinite) || width <= 1e-6 || height <= 1e-6) return;
    const cornerRadius = Math.max(0, Number.isFinite(rx) && rx > 0 ? rx : (Number.isFinite(ry) ? ry : 0));
    const markerId = `__carpincho_exact_prim_${counter++}__`;
    primitiveSpecsById.set(markerId, { kind: 'rect', x, y, width, height, rotationAngle, cornerRadius });
    el.setAttribute('id', markerId);
  });

  doc.querySelectorAll('path[d]').forEach((pathEl) => {
    if (hasAncestorTransform(pathEl)) return;
    const parsedArc = parseExactSvgArcCommand(pathEl.getAttribute('d'));
    if (!parsedArc) return;
    const markerId = `__carpincho_exact_prim_${counter++}__`;
    primitiveSpecsById.set(markerId, { kind: 'arc', ...parsedArc });
    pathEl.setAttribute('id', markerId);
  });

  if (primitiveSpecsById.size === 0) return { sanitizedSvg: svgString, primitiveSpecsById };
  return {
    sanitizedSvg: new XMLSerializer().serializeToString(doc),
    primitiveSpecsById
  };
}

export class IOService {
  constructor(cadService, cadRuntime) {
    if (!cadService || !cadRuntime) {
      throw new Error('IOService requiere cadService y cadRuntime.');
    }

    this.service = cadService;
    this.runtime = cadRuntime;

    this._attachedCanvas = null;
    this._preventDefaultHandler = (e) => { e.preventDefault(); e.stopPropagation(); };
    this._dragOverHandler = this._handleDragOver.bind(this);
    this._dragLeaveHandler = this._handleDragLeave.bind(this);
    this._dropHandler = this._handleDrop.bind(this);
  }

  _getPaper() {
    const paperInst = this.runtime?.paper || this.service?.paper;
    if (!paperInst) {
      throw new Error('IOService requiere una instancia válida de Paper.js.');
    }
    return paperInst;
  }

  _formatCoords(pt) {
    if (!pt) return '0.00, 0.00';
    const x = pt.x.toFixed(2);
    const y = (pt.y === 0 ? 0 : -pt.y).toFixed(2);
    return `${x}, ${y}`;
  }

  _logImport(message, { commandTitle = null } = {}) {
    const cm = this.runtime?.consoleManager;
    if (!cm) return;

    if (commandTitle) {
      cm.beginCompactBlock?.();
      cm.logUser(commandTitle, 'Comando: ', { grouped: true });
      cm.logSystem(`[IMPORTAR] ${message}`, { grouped: true });
      cm.endCompactBlock?.();
    } else if (cm.hasActiveCompactBlock?.()) {
      cm.logSystem(`[IMPORTAR] ${message}`, { grouped: true });
      cm.endCompactBlock?.();
    } else {
      cm.logSystem(`[IMPORTAR] ${message}`, { grouped: false });
    }
  }

  _syncUndoRedoUI() {
    this.runtime?.cadUI?.updateUndoRedoUI?.();
  }

  // --- SELECTOR Y LECTURA UNIFICADA DE ARCHIVOS ---

  promptFileImport({ accept = '.svg,image/*', source = 'console', mode = null } = {}) {
    const normalizedAccept = String(accept || '').toLowerCase();
    const resolvedMode = mode
      || (!normalizedAccept.includes('svg')
        ? 'image'
        : (normalizedAccept === '.svg,image/svg+xml' ? 'svg' : 'auto'));

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    Object.assign(input.style, {
      position: 'fixed',
      top: '0',
      left: '0',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none'
    });

    const cleanupInput = (cancelled = false) => {
      if (input.parentNode) input.remove();
      if (cancelled && source === 'console') {
        const cm = this.runtime?.consoleManager;
        if (cm?.hasActiveCompactBlock?.()) {
          cm.logSystem('[IMPORTAR] Cancelado.', { grouped: true });
          cm.endCompactBlock?.();
        }
      }
    };

    input.addEventListener('change', (e) => {
      const file = e.target?.files?.[0];
      cleanupInput(false);
      if (!file) return;
      this.importFile(file, null, { source, mode: resolvedMode });
    }, { once: true });

    input.addEventListener('cancel', () => cleanupInput(true), { once: true });

    document.body.appendChild(input);
    input.click();
  }

  importFile(file, dropPosition = null, { source = 'ui', mode = 'auto' } = {}) {
    if (!file) return;

    const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
    const isRasterImage = !isSvg && file.type.startsWith('image/');

    if (!isSvg && !isRasterImage) {
      this._logImport(`Formato no soportado: "${file.name}". Use SVG, PNG, JPG o WEBP.`);
      return;
    }

    if (mode === 'svg' && !isSvg) {
      this._logImport(`Formato no válido para Importar SVG: "${file.name}".`);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      this._logImport(`Error al leer el archivo "${file.name}".`);
    };

    const importAsVectorSvg = isSvg && mode !== 'image';

    if (importAsVectorSvg) {
      reader.onload = (event) => {
        this.importSVGToCanvas(event.target.result, dropPosition, {
          fileName: file.name,
          source
        });
      };
      reader.readAsText(file);
    } else {
      reader.onload = (event) => {
        this.importImageToCanvas(event.target.result, dropPosition, {
          fileName: file.name,
          source
        });
      };
      reader.readAsDataURL(file);
    }
  }

  // --- IMPORTACIÓN DE IMÁGENES Y SVG ---

  importImageToCanvas(imageSrc, dropPosition = null, options = {}) {
    const { fileName = '', source = 'ui' } = options;
    const p = this._getPaper();
    const raster = new p.Raster(imageSrc);

    raster.on('error', () => {
      raster.remove();
      const label = fileName ? ` "${fileName}"` : '';
      this._logImport(`No se pudo cargar la imagen${label}.`, {
        commandTitle: source !== 'console' ? 'Importar imagen' : null
      });
    });

    raster.on('load', () => {
      const cadRuntime = this.runtime;
      const cadService = this.service;
      const layerManager = cadService.layerManager || cadRuntime.layerManager || null;

      if (!raster.data) raster.data = {};
      raster.data.isImageEntity = true;
      raster.position = dropPosition ? dropPosition.clone() : p.view.center.clone();

      const imageName = cadRuntime.generateNextEntityName ? cadRuntime.generateNextEntityName('Imagen') : 'Imagen';
      raster.name = imageName;
      raster.data.name = imageName;

      cadRuntime.propertyManager?.applyDefaultSettings(raster);
      layerManager?.assignEntityToLayer?.(raster);

      raster.data.baseOpacity = raster.opacity;
      const imageEntity = new ImageEntity(raster, {
        paper: p,
        layerManager,
        name: imageName
      });

      cadService.executeCommand(new AddEntityCommand(cadService, imageEntity));
      layerManager?.syncZOrder?.();
      cadService.selectEntity(imageEntity, false);
      cadRuntime.selectionRenderer?.updateEntitiesStroke?.();
      cadRuntime.selectionRenderer?.renderBezierHandles?.();
      this._syncUndoRedoUI();

      const width = Math.round(raster.size?.width || raster.bounds?.width || 0);
      const height = Math.round(raster.size?.height || raster.bounds?.height || 0);
      const coords = this._formatCoords(raster.position);
      const fileLabel = fileName ? ` (${fileName})` : '';

      this._logImport(
        `${imageName}${fileLabel} importada en (${coords}) — ${width} × ${height} px.`,
        { commandTitle: source !== 'console' ? 'Importar imagen' : null }
      );
    });
  }

  importSVGToCanvas(svgString, dropPosition = null, options = {}) {
    // TODO: Exponer `detectAnalyticalPrimitivesFromBezier` en las opciones del diálogo/comando
    //       de importación SVG para reconstruir círculos/elipses/arcos desde trazados Bézier externos.
    const {
      fileName = '',
      source = 'ui',
      detectAnalyticalPrimitivesFromBezier = false
    } = options;
    const p = this._getPaper();
    const cadRuntime = this.runtime;
    const cadService = this.service;

    const layerManager = cadService.layerManager || cadRuntime.layerManager;
    const activeLayerId = String(layerManager?.activeLayerId || DEFAULT_LAYER_ID);

    const commandTitle = source !== 'console' ? 'Importar SVG' : null;
    const fileLabel = fileName ? `"${fileName}"` : 'SVG';

    const { sanitizedSvg, primitiveSpecsById } = extractExactSvgPrimitivesMap(svgString);

    p.project.importSVG(sanitizedSvg, {
      expandShapes: true,
      insert: false,
      onError: () => {
        this._logImport(`Error al interpretar el archivo ${fileLabel}.`, { commandTitle });
      },
      onLoad: (item) => {
        if (!item) {
          this._logImport(`El archivo ${fileLabel} está vacío o no es válido.`, { commandTitle });
          return;
        }

        const targetPos = dropPosition ? dropPosition.clone() : p.view.center.clone();
        item.applyMatrix = true;
        item.position = targetPos;
        const targetLayer = layerManager?.layers?.get(activeLayerId);
        const activeCadLayer = layerManager?.getActiveLayer?.();
        const fallbackLayerColor = activeCadLayer?.color || '#00e5ff';

        const importedEntities = [];

        const processVectorEntity = (ent) => {
          if (!ent || ent.clipMask) return;
          ent.clipMask = false;
          ent.locked = false;
          ent.selected = false;
          ent.visible = true;
          ent.data = ent.data || {};

          let targetEnt = ent;
          let baseLabel = 'Curva';
          const nativeShape = ent.data?._nativeSvgShape || null;
          const exactSpec = ent.name && primitiveSpecsById.has(ent.name) ? primitiveSpecsById.get(ent.name) : null;

          const copyImportedStyles = (targetItem) => {
            targetItem.strokeColor = ent.strokeColor;
            targetItem.fillColor = ent.fillColor;
            targetItem.strokeWidth = ent.strokeWidth;
            targetItem.opacity = ent.opacity;
            if (Array.isArray(ent.dashArray) && ent.dashArray.length > 0) {
              targetItem.dashArray = [...ent.dashArray];
            }
          };

          // 1. Primitivas analíticas explícitas del SVG (<circle>, <ellipse>, <rect>, <path d="M... A...">)
          if (exactSpec?.kind === 'circle' || nativeShape?.kind === 'circle') {
            const center = ent.bounds ? ent.bounds.center.clone() : nativeShape.center;
            const radius = ent.bounds
              ? (ent.bounds.width + ent.bounds.height) * 0.25
              : nativeShape.center;
            const circleDomain = CircleEntity.create(center, radius, {
              paper: p,
              layerManager,
              layerId: activeLayerId
            });
            if (circleDomain?.paperItem) {
              copyImportedStyles(circleDomain.paperItem);
              ent.remove();
              targetEnt = circleDomain.paperItem;
              baseLabel = 'Círculo';
            }
          } else if (exactSpec?.kind === 'ellipse' || nativeShape?.kind === 'ellipse') {
            const center = ent.bounds ? ent.bounds.center.clone() : nativeShape.center;
            const rotationAngle = exactSpec ? exactSpec.rotationAngle : nativeShape.rotationAngle;
            let rx = exactSpec ? exactSpec.rx : nativeShape.rx;
            let ry = exactSpec ? exactSpec.ry : nativeShape.ry;
            if (exactSpec && ent.bounds) {
              const rad = (rotationAngle * Math.PI) / 180;
              const cos = Math.abs(Math.cos(rad));
              const sin = Math.abs(Math.sin(rad));
              const rawW = 2 * (exactSpec.rx * cos + exactSpec.ry * sin);
              const scale = rawW > 1e-6 ? ent.bounds.width / rawW : 1;
              rx = exactSpec.rx * scale;
              ry = exactSpec.ry * scale;
            }
            const ellipseDomain = EllipseEntity.create(
              center,
              rx,
              ry,
              rotationAngle,
              { paper: p, layerManager, layerId: activeLayerId }
            );
            if (ellipseDomain?.paperItem) {
              copyImportedStyles(ellipseDomain.paperItem);
              ent.remove();
              targetEnt = ellipseDomain.paperItem;
              baseLabel = 'Elipse';
            }
          } else if (exactSpec?.kind === 'rect') {
            const b = ent.bounds;
            const rectPts = b && b.width > 1e-6 && b.height > 1e-6
              ? [
                  new p.Point(b.left, b.bottom),
                  new p.Point(b.left, b.top),
                  new p.Point(b.right, b.top),
                  new p.Point(b.right, b.bottom)
                ]
              : (Array.isArray(ent.segments) && ent.segments.length >= 4
                ? ent.segments.slice(0, 4).map((s) => s.point.clone())
                : null);
            const rVal = exactSpec.cornerRadius || 0;
            const rectDomain = rectPts
              ? RectangleEntity.create(null, null, {
                  points: rectPts,
                  cornerRadii: rVal > 0 ? [rVal, rVal, rVal, rVal] : [0, 0, 0, 0],
                  paper: p,
                  layerManager,
                  layerId: activeLayerId
                })
              : null;
            if (rectDomain?.paperItem) {
              copyImportedStyles(rectDomain.paperItem);
              ent.remove();
              targetEnt = rectDomain.paperItem;
              baseLabel = 'Rectángulo';
            }
          } else if (exactSpec?.kind === 'arc') {
            const startRad = (exactSpec.startAngle * Math.PI) / 180;
            const endRad = (exactSpec.endAngle * Math.PI) / 180;
            const rotRad = (exactSpec.rotationAngle * Math.PI) / 180;
            const cosRot = Math.cos(rotRad);
            const sinRot = Math.sin(rotRad);

            const xmlStartX = exactSpec.cx + (exactSpec.rx * Math.cos(startRad) * cosRot - exactSpec.ry * Math.sin(startRad) * sinRot);
            const xmlStartY = exactSpec.cy + (exactSpec.rx * Math.cos(startRad) * sinRot + exactSpec.ry * Math.sin(startRad) * cosRot);
            const xmlEndX = exactSpec.cx + (exactSpec.rx * Math.cos(endRad) * cosRot - exactSpec.ry * Math.sin(endRad) * sinRot);
            const xmlEndY = exactSpec.cy + (exactSpec.rx * Math.cos(endRad) * sinRot + exactSpec.ry * Math.sin(endRad) * cosRot);

            const pStartCanvas = ent.firstSegment?.point;
            const pEndCanvas = ent.lastSegment?.point;
            const xmlChord = Math.hypot(xmlEndX - xmlStartX, xmlEndY - xmlStartY);
            const canvasChord = (pStartCanvas && pEndCanvas) ? pStartCanvas.getDistance(pEndCanvas) : xmlChord;
            const scale = xmlChord > 1e-6 ? canvasChord / xmlChord : 1;

            const scaledRx = exactSpec.rx * scale;
            const scaledRy = exactSpec.ry * scale;
            const arcCenter = pStartCanvas
              ? new p.Point(
                  pStartCanvas.x - (xmlStartX - exactSpec.cx) * scale,
                  pStartCanvas.y - (xmlStartY - exactSpec.cy) * scale
                )
              : new p.Point(exactSpec.cx, exactSpec.cy);
            const domainObj = exactSpec.isCircular
              ? ArcEntity.create(
                  arcCenter,
                  scaledRx,
                  exactSpec.startAngle,
                  exactSpec.endAngle,
                  {
                    paper: p,
                    anticlockwise: exactSpec.anticlockwise,
                    layerManager,
                    layerId: activeLayerId
                  }
                )
              : EllipticalArcEntity.create(
                  arcCenter,
                  scaledRx,
                  scaledRy,
                  exactSpec.rotationAngle,
                  exactSpec.startAngle,
                  exactSpec.endAngle,
                  {
                    paper: p,
                    anticlockwise: exactSpec.anticlockwise,
                    layerManager,
                    layerId: activeLayerId
                  }
                );
            if (domainObj?.paperItem) {
              copyImportedStyles(domainObj.paperItem);
              ent.remove();
              targetEnt = domainObj.paperItem;
              baseLabel = exactSpec.isCircular ? 'Arco' : 'Arco elíptico';
            }
          } else {
            const rectPts = detectClosedOrthogonalRectangle(p, ent);
            if (rectPts) {
              const rectDomain = RectangleEntity.create(null, null, {
                points: rectPts,
                paper: p,
                layerManager,
                layerId: activeLayerId
              });
              if (rectDomain?.paperItem) {
                copyImportedStyles(rectDomain.paperItem);
                ent.remove();
                targetEnt = rectDomain.paperItem;
                baseLabel = 'Rectángulo';
              }
            }
          }

          // 2. Detección heurística opcional desde curvas Bézier (para SVGs de programas externos)
          if (targetEnt === ent && detectAnalyticalPrimitivesFromBezier) {
            const detectedCircle = detectCircleFromPath(p, ent);
            if (detectedCircle) {
              const circleDomain = CircleEntity.create(
                detectedCircle.center,
                detectedCircle.radius,
                { paper: p, layerManager, layerId: activeLayerId }
              );
              if (circleDomain?.paperItem) {
                const circleItem = circleDomain.paperItem;
                circleItem.strokeColor = ent.strokeColor;
                circleItem.fillColor = ent.fillColor;
                circleItem.strokeWidth = ent.strokeWidth;
                circleItem.opacity = ent.opacity;
                if (Array.isArray(ent.dashArray) && ent.dashArray.length > 0) {
                  circleItem.dashArray = [...ent.dashArray];
                }
                ent.remove();
                targetEnt = circleItem;
                baseLabel = 'Círculo';
              }
            } else {
              const detectedArc = detectCircularArcFromPath(p, ent);
              if (detectedArc) {
                const arcDomain = ArcEntity.create(
                  detectedArc.center,
                  detectedArc.radius,
                  detectedArc.startAngle,
                  detectedArc.endAngle,
                  {
                    paper: p,
                    anticlockwise: detectedArc.anticlockwise,
                    layerManager,
                    layerId: activeLayerId
                  }
                );
                if (arcDomain?.paperItem) {
                  const arcItem = arcDomain.paperItem;
                  arcItem.strokeColor = ent.strokeColor;
                  arcItem.fillColor = ent.fillColor;
                  arcItem.strokeWidth = ent.strokeWidth;
                  arcItem.opacity = ent.opacity;
                  if (Array.isArray(ent.dashArray) && ent.dashArray.length > 0) {
                    arcItem.dashArray = [...ent.dashArray];
                  }
                  ent.remove();
                  targetEnt = arcItem;
                  baseLabel = 'Arco';
                }
              } else {
                const detectedEllipse = detectEllipseOrEllipticalArcFromPath(p, ent);
                if (detectedEllipse) {
                  const domainObj = detectedEllipse.isClosed
                    ? EllipseEntity.create(
                        detectedEllipse.center,
                        detectedEllipse.rx,
                        detectedEllipse.ry,
                        detectedEllipse.rotationAngle,
                        { paper: p, layerManager, layerId: activeLayerId }
                      )
                    : EllipticalArcEntity.create(
                        detectedEllipse.center,
                        detectedEllipse.rx,
                        detectedEllipse.ry,
                        detectedEllipse.rotationAngle,
                        detectedEllipse.startAngle,
                        detectedEllipse.endAngle,
                        {
                          paper: p,
                          anticlockwise: detectedEllipse.anticlockwise,
                          layerManager,
                          layerId: activeLayerId
                        }
                      );
                  if (domainObj?.paperItem) {
                    const domainItem = domainObj.paperItem;
                    domainItem.strokeColor = ent.strokeColor;
                    domainItem.fillColor = ent.fillColor;
                    domainItem.strokeWidth = ent.strokeWidth;
                    domainItem.opacity = ent.opacity;
                    if (Array.isArray(ent.dashArray) && ent.dashArray.length > 0) {
                      domainItem.dashArray = [...ent.dashArray];
                    }
                    ent.remove();
                    targetEnt = domainItem;
                    baseLabel = detectedEllipse.isClosed ? 'Elipse' : 'Arco elíptico';
                  }
                }
              }
            }
          }

          if (targetEnt.data) delete targetEnt.data._nativeSvgShape;
          const entityName = cadRuntime.generateNextEntityName ? cadRuntime.generateNextEntityName(baseLabel) : baseLabel;
          targetEnt.name = entityName;
          targetEnt.data.name = entityName;

          const hasExplicitStroke = Boolean(targetEnt.strokeColor) && (targetEnt.strokeColor.alpha ?? 1) > 0;
          const hasExplicitFill = Boolean(targetEnt.fillColor) && (targetEnt.fillColor.alpha ?? 1) > 0;

          if (hasExplicitStroke) {
            const strokeHex = targetEnt.strokeColor.toCSS ? targetEnt.strokeColor.toCSS(false) : String(targetEnt.strokeColor);
            targetEnt.data.colorByLayer = false;
            targetEnt.data.origStrokeColor = strokeHex;
          } else if (hasExplicitFill) {
            targetEnt.data.colorByLayer = false;
            targetEnt.strokeColor = null;
            delete targetEnt.data.origStrokeColor;
          } else {
            targetEnt.data.colorByLayer = true;
            targetEnt.strokeColor = fallbackLayerColor;
            delete targetEnt.data.origStrokeColor;
          }

          if (hasExplicitFill) {
            targetEnt.data.origFillColor = targetEnt.fillColor.toCSS ? targetEnt.fillColor.toCSS() : targetEnt.fillColor;
          } else {
            delete targetEnt.data.origFillColor;
          }

          if (hasExplicitStroke && typeof targetEnt.strokeWidth === 'number' && targetEnt.strokeWidth > 0) {
            targetEnt.data.widthByLayer = false;
            targetEnt.data.baseStrokeWidth = targetEnt.strokeWidth;
          } else {
            targetEnt.data.widthByLayer = false;
            targetEnt.data.baseStrokeWidth = 0;
          }

          if (typeof targetEnt.opacity === 'number' && targetEnt.opacity < 1) {
            targetEnt.data.opacityByLayer = false;
            targetEnt.data.origOpacity = targetEnt.opacity;
          } else {
            targetEnt.data.opacityByLayer = true;
            delete targetEnt.data.origOpacity;
          }

          targetEnt.data.isSvgEntity = true;
          targetEnt.data.layerId = activeLayerId;

          if (layerManager?.assignEntityToLayer) {
            layerManager.assignEntityToLayer(targetEnt, activeLayerId);
          } else {
            cadRuntime.drawLayer?.addChild?.(targetEnt);
          }

          if (!cadService.registerEntity?.(targetEnt)) {
            targetEnt.remove();
            return;
          }
          const domainEntity = cadService._resolveDomainEntity?.(targetEnt) || targetEnt;
          importedEntities.push(domainEntity);
        };

        const collectVectorItems = (parent, outList) => {
          if (!parent || parent.clipMask) return;
          if (p.Shape && parent instanceof p.Shape) {
            if (parent.type === 'circle' && parent.radius > 0) {
              const converted = parent.toPath(true);
              if (converted) {
                converted.data = converted.data || {};
                converted.data._nativeSvgShape = {
                  kind: 'circle',
                  center: parent.position.clone(),
                  radius: parent.radius
                };
                collectVectorItems(converted, outList);
              }
              return;
            }
            if (parent.type === 'ellipse' && parent.size) {
              const converted = parent.toPath(true);
              if (converted) {
                converted.data = converted.data || {};
                converted.data._nativeSvgShape = {
                  kind: 'ellipse',
                  center: parent.position.clone(),
                  rx: parent.size.width * 0.5,
                  ry: parent.size.height * 0.5,
                  rotationAngle: parent.rotation || 0
                };
                collectVectorItems(converted, outList);
              }
              return;
            }
            const converted = parent.toPath(true);
            if (converted) collectVectorItems(converted, outList);
            return;
          }
          if (parent instanceof p.CompoundPath) {
            parent.applyMatrix = true;
            outList.push(parent);
          } else if (parent.children?.length > 0) {
            [...parent.children].forEach((child) => collectVectorItems(child, outList));
          } else if (parent instanceof p.Path) {
            parent.applyMatrix = true;
            outList.push(parent);
          }
        };

        const orderedItems = [];
        collectVectorItems(item, orderedItems);
        orderedItems.forEach((vecItem) => processVectorEntity(vecItem));
        item.remove();

        if (importedEntities.length === 0) {
          this._logImport(`No se encontraron trazados vectoriales válidos en ${fileLabel}.`, { commandTitle });
          return;
        }

        layerManager?.syncZOrder?.();
        if (targetLayer?.paperGroup) {
          importedEntities.forEach((domainEnt) => {
            const paperEnt = domainEnt?.paperItem || domainEnt;
            if (paperEnt && paperEnt.parent === targetLayer.paperGroup) {
              paperEnt.bringToFront();
            }
          });
        }
        cadService.executeCommand?.(new ImportSVGCommand(cadService, cadRuntime, importedEntities, []));

        if (cadService.selectionManager?.selectEntities) {
          cadService.selectionManager.selectEntities(importedEntities, false);
        } else {
          cadService.deselectAllEntities?.();
          importedEntities.forEach((ent, idx) => cadService.selectEntity?.(ent, idx > 0));
        }

        cadRuntime.selectionRenderer?.updateEntitiesStroke?.();
        cadRuntime.selectionRenderer?.renderBezierHandles?.();
        p.view?.update();
        this._syncUndoRedoUI();

        const layerName = activeCadLayer?.name || `Capa ${DEFAULT_LAYER_ID}`;
        const countLabel = importedEntities.length === 1 ? '1 trazado' : `${importedEntities.length} trazados`;
        this._logImport(
          `${fileLabel} importado en "${layerName}" (${this._formatCoords(targetPos)}): ${countLabel}.`,
          { commandTitle }
        );
      }
    });
  }

  setupDragAndDrop(canvasElement) {
    const canvas = canvasElement || this.runtime?.canvasElement;
    if (!canvas) return;

    if (this._attachedCanvas) {
      this.cleanup();
    }

    this._attachedCanvas = canvas;

    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
      canvas.addEventListener(eventName, this._preventDefaultHandler, false);
    });

    ['dragenter', 'dragover'].forEach(eventName => {
      canvas.addEventListener(eventName, this._dragOverHandler, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      canvas.addEventListener(eventName, this._dragLeaveHandler, false);
    });

    canvas.addEventListener('drop', this._dropHandler, false);
  }

  // --- EXPORTACIÓN DE ARCHIVOS ---

  async exportSVG(defaultFileName = 'dibujo_carpincho.svg') {
    const p = this._getPaper();
    if (!p.project) return;

    const svgString = SvgExportHelper.buildSVGString({
      paper: p,
      service: this.service,
      runtime: this.runtime
    });

    p.view?.update();
    const result = await SvgExportHelper.saveSVGBlob(svgString, defaultFileName);
    if (!result.saved) return;

    const hasSelection = (this.service?.selectionManager?.selectedEntities?.length || 0) > 0;
    const scopeLabel = hasSelection ? ' (selección)' : '';
    const actionLabel = result.method === 'picker' ? 'guardado correctamente' : 'descargado';

    this.runtime?.consoleManager?.logSystem(
      `[EXPORTAR] Archivo "${result.fileName}"${scopeLabel} ${actionLabel}.`,
      { grouped: false }
    );
  }

  _handleDragOver() {
    if (this._attachedCanvas) this._attachedCanvas.classList.add('drag-over');
  }

  _handleDragLeave() {
    if (this._attachedCanvas) this._attachedCanvas.classList.remove('drag-over');
  }

  _handleDrop(e) {
    if (this._attachedCanvas) this._attachedCanvas.classList.remove('drag-over');

    const file = e.dataTransfer?.files?.[0];
    if (file) {
      const viewPoint = this._getPaper().view.getEventPoint(e);
      this.importFile(file, viewPoint, { source: 'drop' });
    }
  }

  // --- LIMPIEZA Y DESTRUCCIÓN DE LISTENERS ---
  cleanup() {
    if (!this._attachedCanvas) return;

    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
      this._attachedCanvas.removeEventListener(eventName, this._preventDefaultHandler, false);
    });

    ['dragenter', 'dragover'].forEach(eventName => {
      this._attachedCanvas.removeEventListener(eventName, this._dragOverHandler, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      this._attachedCanvas.removeEventListener(eventName, this._dragLeaveHandler, false);
    });

    this._attachedCanvas.removeEventListener('drop', this._dropHandler, false);
    this._attachedCanvas = null;
  }
}