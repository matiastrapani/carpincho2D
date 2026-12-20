/**
 * entities/CompoundPathEntity.js
 * Entidad de dominio sobre paper.CompoundPath para contornos múltiples con huecos
 * (fillRule 'evenodd' / 'nonzero'), SVGs complejos y futuras operaciones booleanas.
 */

import { BaseEntity } from './BaseEntity.js';
import { CAD_THEME } from '../config/cadTheme.js';

function clonePointLike(p, pt) {
  if (!pt) return null;
  const PointCtor = p?.Point || pt.constructor;
  return new PointCtor(pt.x, pt.y);
}

export class CompoundPathEntity extends BaseEntity {
  constructor(paperItem, options = {}) {
    super(paperItem, { ...options, type: 'compound_path' });
    this.paperItem.data.isCompoundPath = true;
  }

  static create(childrenData = [], options = {}) {
    const p = options.paper;
    if (!p) {
      throw new Error('CompoundPathEntity.create requiere options.paper.');
    }
    if (!Array.isArray(childrenData) || childrenData.length === 0) {
      return null;
    }

    const childPaths = [];
    for (const child of childrenData) {
      const rawSegs = Array.isArray(child?.segments) ? child.segments : [];
      if (rawSegs.length < 2) continue;

      const segments = rawSegs
        .map((s) => {
          const pt = clonePointLike(p, s?.point);
          if (!pt) return null;
          const hIn = clonePointLike(p, s?.handleIn) || new p.Point(0, 0);
          const hOut = clonePointLike(p, s?.handleOut) || new p.Point(0, 0);
          return new p.Segment(pt, hIn, hOut);
        })
        .filter(Boolean);

      if (segments.length < 2) continue;

      childPaths.push(new p.Path({
        segments,
        closed: Boolean(child.closed),
        insert: false
      }));
    }

    if (childPaths.length === 0) {
      return null;
    }

    const isDynamic = options.isDynamic !== undefined ? options.isDynamic : true;
    const baseWidth = options.baseWidth !== undefined ? options.baseWidth : 1;
    const zoom = p.view?.zoom || 1;
    const initialWidth = isDynamic ? (baseWidth / zoom) : baseWidth;
    const defaultColor = CAD_THEME.properties.customFallbackColor;

    const compound = new p.CompoundPath({
      children: childPaths,
      fillRule: options.fillRule || 'nonzero',
      strokeColor: defaultColor,
      strokeWidth: initialWidth,
      fillColor: null,
      insert: false
    });

    compound.data = {
      isCompoundPath: true,
      isDynamicStroke: isDynamic,
      baseStrokeWidth: baseWidth,
      origStrokeColor: defaultColor,
      origStrokeWidth: initialWidth
    };

    return new CompoundPathEntity(compound, options);
  }

  get fillRule() {
    return this.paperItem?.fillRule || 'nonzero';
  }

  set fillRule(value) {
    if (this.paperItem && (value === 'evenodd' || value === 'nonzero')) {
      this.paperItem.fillRule = value;
    }
  }

  isEditable() {
    return false;
  }

  hasParametricGrips() {
    return false;
  }

  getGrips() {
    return { grips: [], outlineSegments: [] };
  }

  toJSON() {
    const base = super.toJSON();
    const children = (this.paperItem?.children || [])
      .filter((ch) => Array.isArray(ch?.segments) && ch.segments.length >= 2)
      .map((ch) => ({
        closed: Boolean(ch.closed),
        segments: ch.segments.map((s) => ({
          point: { x: s.point.x, y: s.point.y },
          handleIn: s.handleIn ? { x: s.handleIn.x, y: s.handleIn.y } : { x: 0, y: 0 },
          handleOut: s.handleOut ? { x: s.handleOut.x, y: s.handleOut.y } : { x: 0, y: 0 }
        }))
      }));

    return {
      ...base,
      fillRule: this.fillRule,
      children
    };
  }
}
