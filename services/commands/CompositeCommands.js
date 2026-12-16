/**
 * services/commands/CompositeCommands.js - Comandos atómicos de composición y descomposición
 */

import { DEFAULT_LAYER_ID } from '../../config/cadConstants.js';

export class JoinEntitiesCommand {
  constructor(cadService, joinGroups = []) {
    this.service = cadService;
    this.groups = Array.isArray(joinGroups) ? joinGroups : [];
  }

  getDescription() {
    const totalSources = this.groups.reduce((acc, g) => acc + (g.sourceEntities?.length || 0), 0);
    const totalResults = this.groups.length;
    return {
      tag: 'UNIR',
      label: `${totalSources} tramos → ${totalResults === 1 ? '1 entidad' : `${totalResults} entidades`}`,
      skipExecuteLog: true
    };
  }

  _getPaper(runtime) {
    return this.service._getPaper ? this.service._getPaper() : runtime?.paper;
  }

  execute() {
    if (this.groups.length === 0) return;

    const runtime = this.service.runtime;
    const layerManager = runtime?.layerManager;
    const p = this._getPaper(runtime);

    this.service.deselectAllEntities?.();
    this.service.deselectAllSegments?.();
    this.service.deselectAllHandles?.();

    this.groups.forEach(({ sourceEntities, resultEntity }) => {
      const firstPaper = sourceEntities?.[0]?.paperItem || sourceEntities?.[0];
      const layerId = firstPaper?.data?.layerId || resultEntity?.layerId || DEFAULT_LAYER_ID;

      (sourceEntities || []).forEach((src) => {
        this.service.removeEntity(src, { dispose: false });
      });

      const resPaper = resultEntity?.paperItem || resultEntity;
      if (resPaper?.data) {
        resPaper.data.layerId = layerId;
      }
      this.service.registerEntity(resultEntity);
      this.service.restoreEntity(resultEntity, layerId);
    });

    layerManager?.syncZOrder?.();
    if (runtime?.selectionRenderer) {
      runtime.selectionRenderer.updateEntitiesStroke();
      runtime.selectionRenderer.renderBezierHandles();
    }
    p?.view?.update();
  }

  undo() {
    if (this.groups.length === 0) return;

    const runtime = this.service.runtime;
    const layerManager = runtime?.layerManager;
    const p = this._getPaper(runtime);

    this.service.deselectAllEntities?.();
    this.service.deselectAllSegments?.();
    this.service.deselectAllHandles?.();

    let selectAppend = false;
    this.groups.forEach(({ sourceEntities, resultEntity }) => {
      this.service.removeEntity(resultEntity, { dispose: false });

      (sourceEntities || []).forEach((src) => {
        const srcPaper = src?.paperItem || src;
        const layerId = srcPaper?.data?.layerId || DEFAULT_LAYER_ID;
        this.service.registerEntity(src);
        this.service.restoreEntity(src, layerId);
        this.service.selectEntity(src, selectAppend);
        selectAppend = true;
      });
    });

    layerManager?.syncZOrder?.();
    if (runtime?.selectionRenderer) {
      runtime.selectionRenderer.updateEntitiesStroke();
      runtime.selectionRenderer.renderBezierHandles();
    }
    p?.view?.update();
  }
}

export class ExplodeEntitiesCommand {
  constructor(cadService, explodeGroups = [], mode = 'explode') {
    this.service = cadService;
    this.groups = Array.isArray(explodeGroups) ? explodeGroups : [];
    this.mode = mode === 'convert' ? 'convert' : 'explode';
  }

  getDescription() {
    const totalSources = this.groups.length;
    const totalResults = this.groups.reduce((acc, g) => acc + (g.resultEntities?.length || 0), 0);
    const tag = this.mode === 'convert' ? 'CONVERTIR' : 'EXPLOTAR';
    return {
      tag,
      label: `${totalSources} ${totalSources === 1 ? 'entidad' : 'entidades'} → ${totalResults} ${totalResults === 1 ? 'curva' : 'curvas'}`,
      skipExecuteLog: true
    };
  }

  _getPaper(runtime) {
    return this.service._getPaper ? this.service._getPaper() : runtime?.paper;
  }

  execute() {
    if (this.groups.length === 0) return;

    const runtime = this.service.runtime;
    const layerManager = runtime?.layerManager;
    const p = this._getPaper(runtime);

    this.service.deselectAllEntities?.();
    this.service.deselectAllSegments?.();
    this.service.deselectAllHandles?.();

    this.groups.forEach(({ sourceEntity, resultEntities }) => {
      const srcPaper = sourceEntity?.paperItem || sourceEntity;
      const layerId = srcPaper?.data?.layerId || sourceEntity?.layerId || DEFAULT_LAYER_ID;

      this.service.removeEntity(sourceEntity, { dispose: false });

      (resultEntities || []).forEach((res) => {
        const resPaper = res?.paperItem || res;
        if (resPaper?.data) {
          resPaper.data.layerId = layerId;
        }
        this.service.registerEntity(res);
        this.service.restoreEntity(res, layerId);
      });
    });

    layerManager?.syncZOrder?.();
    if (runtime?.selectionRenderer) {
      runtime.selectionRenderer.updateEntitiesStroke();
      runtime.selectionRenderer.renderBezierHandles();
    }
    p?.view?.update();
  }

  undo() {
    if (this.groups.length === 0) return;

    const runtime = this.service.runtime;
    const layerManager = runtime?.layerManager;
    const p = this._getPaper(runtime);

    this.service.deselectAllEntities?.();
    this.service.deselectAllSegments?.();
    this.service.deselectAllHandles?.();

    this.groups.forEach(({ sourceEntity, resultEntities }, idx) => {
      (resultEntities || []).forEach((res) => {
        this.service.removeEntity(res, { dispose: false });
      });

      const srcPaper = sourceEntity?.paperItem || sourceEntity;
      const layerId = srcPaper?.data?.layerId || DEFAULT_LAYER_ID;
      this.service.registerEntity(sourceEntity);
      this.service.restoreEntity(sourceEntity, layerId);
      this.service.selectEntity(sourceEntity, idx > 0);
    });

    layerManager?.syncZOrder?.();
    if (runtime?.selectionRenderer) {
      runtime.selectionRenderer.updateEntitiesStroke();
      runtime.selectionRenderer.renderBezierHandles();
    }
    p?.view?.update();
  }
}