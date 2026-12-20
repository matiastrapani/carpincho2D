/**
 * tools/modify/TrimStateManager.js
 * Gestión de snapshots, contadores undo/redo y fronteras de corte para TrimTool.
 */

import { BaseEntity } from '../../../entities/BaseEntity.js';

export class TrimStateManager {
  constructor(tool) {
    this.tool = tool;
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];
  }

  get service() {
    return this.tool.service;
  }

  get runtime() {
    return this.tool.runtime;
  }

  reset() {
    this.sessionCutCount = 0;
    this.redoCount = 0;
    this._cutSnapshots = [];
  }

  captureSnapshot() {
    const normalizeList = (list = []) => list
      .map((ent) => BaseEntity.fromItem(ent) || ent)
      .filter(Boolean);

    return {
      selectedEntities: normalizeList(this.service.selectedEntities),
      trimCuttingBoundaries: normalizeList(this.service.trimCuttingBoundaries)
    };
  }

  applySnapshot(snapshot) {
    if (!snapshot) return;

    const isAlive = (ent) => {
      const item = BaseEntity.toPaperItem(ent);
      if (!item || !item.parent) return false;
      return (this.service.entities || []).some(
        (entry) => BaseEntity.toPaperItem(entry) === item || entry === ent
      );
    };

    const boundaries = (snapshot.trimCuttingBoundaries || [])
      .filter(isAlive)
      .map((ent) => BaseEntity.fromItem(ent) || ent);
    this.service.trimCuttingBoundaries = boundaries;

    const selected = (snapshot.selectedEntities || [])
      .filter(isAlive)
      .map((ent) => BaseEntity.fromItem(ent) || ent);

    this.service.deselectAllEntities();
    selected.forEach((ent) => this.service.selectEntity(ent, true));
    this.runtime.selectionRenderer?.updateEntitiesStroke?.();
  }

  recordSimpleCut() {
    this.sessionCutCount += 1;
    this.redoCount = 0;
  }

  recordCutWithSnapshots(beforeSnapshot) {
    this.sessionCutCount += 1;
    this.redoCount = 0;
    this._cutSnapshots = this._cutSnapshots.slice(0, this.sessionCutCount);
    this._cutSnapshots[this.sessionCutCount - 1] = beforeSnapshot;
    this._cutSnapshots[this.sessionCutCount] = this.captureSnapshot();
  }

  undoWithSnapshots() {
    if (this.sessionCutCount <= 0) return false;
    if (!this.service.undo({ silentLog: true })) return false;
    this.sessionCutCount = Math.max(0, this.sessionCutCount - 1);
    this.redoCount += 1;
    this.applySnapshot(this._cutSnapshots[this.sessionCutCount]);
    return true;
  }

  redoWithSnapshots() {
    if (this.redoCount <= 0) return false;
    if (!this.service.redo({ silentLog: true })) return false;
    this.redoCount = Math.max(0, this.redoCount - 1);
    this.sessionCutCount += 1;
    this.applySnapshot(this._cutSnapshots[this.sessionCutCount]);
    return true;
  }

  undoSimple() {
    if (this.sessionCutCount <= 0) return false;
    if (!this.service.undo({ silentLog: true })) return false;
    this.sessionCutCount = Math.max(0, this.sessionCutCount - 1);
    this.redoCount += 1;
    return true;
  }

  redoSimple() {
    if (this.redoCount <= 0) return false;
    if (!this.service.redo({ silentLog: true })) return false;
    this.redoCount = Math.max(0, this.redoCount - 1);
    this.sessionCutCount += 1;
    return true;
  }

  handleBeforeBoundaryMutation(affectedSet) {
    const boundaries = this.service.trimCuttingBoundaries || [];
    if (!boundaries.length || !affectedSet.size) return false;

    const remaining = boundaries.filter((ent) => !affectedSet.has(BaseEntity.toPaperItem(ent)));
    if (remaining.length === boundaries.length) return false;

    this.service.trimCuttingBoundaries = remaining;
    return true;
  }
}
