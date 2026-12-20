/**
 * tools/modify/ChamferStateManager.js
 * Máquina de estados de modos, parámetros por defecto, configuración paso a paso
 * y generación de opciones/prompts para ChamferTool.
 */

import { CAD_CATALOG } from '../../../config/cadCatalog.js';

export class ChamferStateManager {
  constructor() {
    this.mode = 'symmetric'; // 'symmetric' | 'twoDistances' | 'angle' | 'width'
    this.allowTrim = true;
    this.allowExtend = true;

    this.defaultDistance = null;
    this.defaultDistance1 = null;
    this.defaultDistance2 = null;
    this.defaultAngleDist = null;
    this.defaultAngle = null;
    this.defaultWidth = null;

    // null | 'config_d1' | 'config_d2' | 'config_angle_d1' | 'config_angle'
    this.configStep = null;
    this.isFixedDistance = false;
  }

  resetTransient() {
    this.configStep = null;
    this.isFixedDistance = false;
  }

  formatVal(val) {
    if (val === null || val === undefined || Number.isNaN(val) || val < 0) return null;
    return String(Number(val.toFixed(4)));
  }

  setMode(nextMode) {
    this.mode = nextMode;
    this.isFixedDistance = false;
    if (nextMode === 'twoDistances') {
      this.configStep = 'config_d1';
    } else if (nextMode === 'angle') {
      this.configStep = 'config_angle_d1';
    } else {
      this.configStep = null;
    }
  }

  getModeLabel(mode = this.mode) {
    const labels = {
      symmetric: 'Distancia (D1 = D2)',
      twoDistances: 'Dos distancias (D1 / D2)',
      angle: 'Distancia y ángulo (D / A)',
      width: 'Ancho / Largo de chanfle (L)'
    };
    return labels[mode] || labels.symmetric;
  }

  getOptions({ hasMultipleSolutions = false, currentSolutionNum = 1, totalSolutions = 1 } = {}) {
    const optsMeta = CAD_CATALOG.tools.chamfer.options || {};
    const options = [];

    if (this.configStep === 'config_d1' || this.configStep === 'config_d2') {
      const d1 = this.formatVal(this.defaultDistance1) ?? '?';
      const d2 = this.formatVal(this.defaultDistance2) ?? '?';
      if (optsMeta.modeTwoDistances) {
        options.push({
          ...optsMeta.modeTwoDistances,
          label: `${optsMeta.modeTwoDistances.label} <${d1}, ${d2}>`,
          active: true
        });
      }
      return options;
    }

    if (this.configStep === 'config_angle_d1' || this.configStep === 'config_angle') {
      const d1 = this.formatVal(this.defaultAngleDist) ?? '?';
      const ang = this.formatVal(this.defaultAngle) ?? '?';
      const angText = ang === '?' ? '?°' : `${ang}°`;
      if (optsMeta.modeAngle) {
        options.push({
          ...optsMeta.modeAngle,
          label: `${optsMeta.modeAngle.label} <${d1}, ${angText}>`,
          active: true
        });
      }
      return options;
    }

    if (optsMeta.modeSymmetric) {
      const isCurrent = this.mode === 'symmetric';
      const dStr = isCurrent ? this.formatVal(this.defaultDistance) : null;
      options.push({
        ...optsMeta.modeSymmetric,
        label: dStr ? `${optsMeta.modeSymmetric.label} <${dStr}>` : optsMeta.modeSymmetric.label,
        active: isCurrent
      });
    }
    if (optsMeta.modeTwoDistances) {
      const isCurrent = this.mode === 'twoDistances';
      const d1 = isCurrent ? this.formatVal(this.defaultDistance1) : null;
      const d2 = isCurrent ? this.formatVal(this.defaultDistance2) : null;
      const suffix = (d1 && d2) ? ` <${d1},${d2}>` : (d1 ? ` <${d1},?>` : '');
      options.push({
        ...optsMeta.modeTwoDistances,
        label: `${optsMeta.modeTwoDistances.label}${suffix}`,
        active: isCurrent
      });
    }
    if (optsMeta.modeAngle) {
      const isCurrent = this.mode === 'angle';
      const d1 = isCurrent ? this.formatVal(this.defaultAngleDist) : null;
      const ang = isCurrent ? this.formatVal(this.defaultAngle) : null;
      const suffix = (d1 && ang) ? ` <${d1},${ang}°>` : (ang ? ` <${ang}°>` : '');
      options.push({
        ...optsMeta.modeAngle,
        label: `${optsMeta.modeAngle.label}${suffix}`,
        active: isCurrent
      });
    }
    if (optsMeta.modeWidth) {
      const isCurrent = this.mode === 'width';
      const wStr = isCurrent ? this.formatVal(this.defaultWidth) : null;
      options.push({
        ...optsMeta.modeWidth,
        label: wStr ? `${optsMeta.modeWidth.label} <${wStr}>` : optsMeta.modeWidth.label,
        active: isCurrent
      });
    }

    const trimOpt = this.allowTrim ? optsMeta.trimOn : optsMeta.trimOff;
    if (trimOpt) {
      options.push({ key: trimOpt.key, aliases: trimOpt.aliases, label: trimOpt.label, active: this.allowTrim });
    }

    const extendOpt = this.allowExtend ? optsMeta.extendOn : optsMeta.extendOff;
    if (extendOpt) {
      options.push({ key: extendOpt.key, aliases: extendOpt.aliases, label: extendOpt.label, active: this.allowExtend });
    }

    if (hasMultipleSolutions && optsMeta.nextSolution) {
      options.push({
        key: optsMeta.nextSolution.key,
        label: `${optsMeta.nextSolution.label} (${currentSolutionNum}/${totalSolutions})`,
        active: false
      });
    }
    return options;
  }

  getModeSummary() {
    if (this.mode === 'twoDistances') {
      const d1 = this.formatVal(this.defaultDistance1) ?? 'Sin definir';
      const d2 = this.formatVal(this.defaultDistance2) ?? 'Sin definir';
      return `2Distancias: D1=${d1}, D2=${d2}`;
    }
    if (this.mode === 'angle') {
      const d1 = this.formatVal(this.defaultAngleDist) ?? 'Sin definir';
      const ang = this.formatVal(this.defaultAngle) ?? '45';
      return `Ángulo: D=${d1}, A=${ang}°`;
    }
    if (this.mode === 'width') {
      const w = this.formatVal(this.defaultWidth) ?? 'Sin definir';
      return `Ancho: L=${w}`;
    }
    const d = this.formatVal(this.defaultDistance) ?? 'Sin definir';
    return `Distancia: D=${d}`;
  }

  resolveStepPrompt({ hasFirst, hasCorner }) {
    const prompts = CAD_CATALOG.tools.chamfer.prompts;

    if (this.configStep === 'config_d1') {
      return { text: prompts.distance1, defaultValue: this.formatVal(this.defaultDistance1) };
    }
    if (this.configStep === 'config_d2') {
      return { text: prompts.distance2, defaultValue: this.formatVal(this.defaultDistance2) };
    }
    if (this.configStep === 'config_angle_d1') {
      return { text: prompts.angleDist, defaultValue: this.formatVal(this.defaultAngleDist) };
    }
    if (this.configStep === 'config_angle') {
      const angStr = this.formatVal(this.defaultAngle);
      return { text: prompts.angle, defaultValue: angStr ? `${angStr}°` : null };
    }

    const modeInfo = this.getModeSummary();
    if (!hasFirst) {
      return {
        text: typeof prompts.first === 'function' ? prompts.first(modeInfo) : prompts.first,
        defaultValue: null
      };
    }
    if (!hasCorner) {
      return {
        text: typeof prompts.second === 'function' ? prompts.second(modeInfo) : prompts.second,
        defaultValue: null
      };
    }

    if (this.mode === 'twoDistances') {
      const d1 = this.formatVal(this.defaultDistance1);
      const d2 = this.formatVal(this.defaultDistance2);
      const pair = (d1 && d2) ? `${d1} / ${d2}` : null;
      return { text: prompts.distance(pair), defaultValue: d1 };
    }
    if (this.mode === 'angle') {
      const d1 = this.formatVal(this.defaultAngleDist);
      const ang = this.formatVal(this.defaultAngle);
      const pair = (d1 && ang) ? `${d1} / ${ang}°` : d1;
      return { text: prompts.distance(pair), defaultValue: d1 };
    }
    if (this.mode === 'width') {
      const w = this.formatVal(this.defaultWidth);
      return { text: prompts.width(w), defaultValue: w };
    }
    const d = this.formatVal(this.defaultDistance);
    return { text: prompts.distance(d), defaultValue: d };
  }

  confirmDefaultStep(logs) {
    if (this.configStep === 'config_d1') {
      if (this.defaultDistance1 === null) return { status: 'error', log: logs.noDefault };
      this.configStep = 'config_d2';
      return { status: 'next' };
    }
    if (this.configStep === 'config_d2') {
      if (this.defaultDistance2 === null) return { status: 'error', log: logs.noDefault };
      this.configStep = null;
      return { status: 'done' };
    }
    if (this.configStep === 'config_angle_d1') {
      if (this.defaultAngleDist === null) return { status: 'error', log: logs.noDefault };
      this.configStep = 'config_angle';
      return { status: 'next' };
    }
    if (this.configStep === 'config_angle') {
      if (this.defaultAngle === null) return { status: 'error', log: logs.noDefault };
      this.configStep = null;
      return { status: 'done' };
    }
    return { status: 'not_configuring' };
  }

  applyNumericInput(val, logs) {
    if (Number.isNaN(val)) return { ok: false, log: logs.invalidDistance };

    if (this.configStep === 'config_d1') {
      if (val < 0) return { ok: false, log: logs.invalidDistance };
      this.defaultDistance1 = val;
      this.configStep = 'config_d2';
      return { ok: true, log: logs.distance1Set({ distance: val.toFixed(2) }) };
    }
    if (this.configStep === 'config_d2') {
      if (val < 0) return { ok: false, log: logs.invalidDistance };
      this.defaultDistance2 = val;
      this.configStep = null;
      return { ok: true, log: logs.distance2Set({ distance: val.toFixed(2) }) };
    }
    if (this.configStep === 'config_angle_d1') {
      if (val < 0) return { ok: false, log: logs.invalidDistance };
      this.defaultAngleDist = val;
      this.configStep = 'config_angle';
      return { ok: true, log: logs.angleDistSet({ distance: val.toFixed(2) }) };
    }
    if (this.configStep === 'config_angle') {
      if (val <= 0 || val >= 180) return { ok: false, log: logs.invalidAngle };
      this.defaultAngle = val;
      this.configStep = null;
      return { ok: true, log: logs.angleSet({ angle: val.toFixed(1) }) };
    }

    if (val < 0) {
      return { ok: false, log: this.mode === 'width' ? logs.invalidWidth : logs.invalidDistance };
    }

    if (this.mode === 'twoDistances') {
      const ratio = (this.defaultDistance1 !== null && this.defaultDistance2 !== null && this.defaultDistance1 > 1e-6)
        ? (this.defaultDistance2 / this.defaultDistance1)
        : 1;
      this.defaultDistance1 = val;
      this.defaultDistance2 = val * ratio;
      this.isFixedDistance = true;
      return {
        ok: true,
        log: `${logs.distance1Set({ distance: val.toFixed(2) })} ${logs.distance2Set({ distance: this.defaultDistance2.toFixed(2) })}`
      };
    }
    if (this.mode === 'angle') {
      this.defaultAngleDist = val;
      this.isFixedDistance = true;
      return { ok: true, log: logs.angleDistSet({ distance: val.toFixed(2) }) };
    }
    if (this.mode === 'width') {
      this.defaultWidth = val;
      this.isFixedDistance = true;
      return { ok: true, log: logs.widthSet({ width: val.toFixed(2) }) };
    }

    this.defaultDistance = val;
    this.isFixedDistance = true;
    return { ok: true, log: logs.distanceSet({ distance: val.toFixed(2) }) };
  }

  saveCommittedSolution(solution) {
    if (solution.mode === 'twoDistances') {
      this.defaultDistance1 = solution.distance1;
      this.defaultDistance2 = solution.distance2;
      return `D1 = ${solution.distance1.toFixed(2)}, D2 = ${solution.distance2.toFixed(2)}`;
    }
    if (solution.mode === 'angle') {
      this.defaultAngleDist = solution.distance1;
      this.defaultAngle = solution.angleDeg;
      return `D = ${solution.distance1.toFixed(2)}, A = ${solution.angleDeg.toFixed(1)}°`;
    }
    if (solution.mode === 'width') {
      this.defaultWidth = solution.chamferLength;
      return `L = ${solution.chamferLength.toFixed(2)}`;
    }
    this.defaultDistance = solution.distance;
    return `D = ${solution.distance.toFixed(2)}`;
  }
}