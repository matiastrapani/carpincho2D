// =========================================================================
// COMANDOS LAYER DE HISTORIAL (UNDO / REDO)
// =========================================================================

function _cloneLayerEntries(entries) {
  return Array.from(entries, ([id, layer]) => [
    String(id),
    layer ? { ...layer, paperGroup: null } : layer
  ]);
}

export class CreateLayerCommand {
  constructor(layerManager, layerData) {
    this.manager = layerManager;
    this.layerData = layerData;
    this.createdLayerId = layerData?.id || null;
  }

  getDescription() {
    const layer = this.createdLayerId ? this.manager.layers.get(this.createdLayerId) : null;
    const name = layer?.name || this.layerData?.name || 'Nueva';
    return `[CAPA] "${name}" creada`;
  }

  execute() {
    const layer = this.manager.createLayer({
      ...this.layerData,
      id: this.createdLayerId
    });
    if (layer) {
      this.createdLayerId = layer.id;
    }
  }

  undo() {
    if (this.createdLayerId) {
      this.manager.deleteLayer(this.createdLayerId);
    }
  }
}

// =========================================================================
// 2. COMANDO ACTIVAR CAPA (Recibe 4 parámetros)
// =========================================================================
export class SetActiveLayerCommand {
  constructor(layerManager, oldLayerId, newLayerId) {
    this.manager = layerManager;
    this.oldLayerId = oldLayerId != null ? String(oldLayerId) : null;
    this.newLayerId = newLayerId != null ? String(newLayerId) : null;

    // Guardar estados previos para deshacer con precisión
    const targetLayer = this.manager.layers.get(this.newLayerId);
    this.wasVisible = targetLayer ? targetLayer.visible : true;
    this.wasLocked = targetLayer ? targetLayer.locked : false;
  }

  getDescription() {
    const layer = this.manager.layers.get(this.newLayerId);
    const name = layer?.name || this.newLayerId;
    return `[CAPA] activa: "${name}"`;
  }

  execute() {
    this.manager.setActiveLayer(this.newLayerId);
  }

  undo() {
    const layer = this.manager.layers.get(this.newLayerId);
    if (layer && String(this.oldLayerId) !== String(this.newLayerId)) {
      layer.visible = this.wasVisible;
      layer.locked = this.wasLocked;

      if (!this.wasVisible && this.manager.service?.entities) {
        this.manager.service.entities.forEach((ent) => {
          if (ent.data && String(ent.data.layerId) === String(this.newLayerId)) {
            ent.visible = false;
          }
        });
      }
    }

    this.manager.setActiveLayer(this.oldLayerId);
  }
}

export class DeleteLayerCommand {
  constructor(layerManager, layerId, targetLayerId, cadService) {
    this.manager = layerManager;
    this.layerId = String(layerId);
    // Si targetLayerId es null/vacío, significa eliminar el contenido
    this.targetLayerId = targetLayerId ? String(targetLayerId) : null;
    this.cadService = cadService;

    this.oldEntries = _cloneLayerEntries(this.manager.layers.entries());
    const currentLayer = this.manager.layers.get(this.layerId);
    this.layerBackup = currentLayer ? { ...currentLayer, paperGroup: null } : null;
    this.oldActiveLayerId = String(this.manager.activeLayerId);
    this.affectedEntities = [];
  }

  getDescription() {
    const name = this.layerBackup?.name || this.layerId;
    return `[CAPA] "${name}" eliminada`;
  }

  _refreshView() {
    this.manager.utils?.selectionRenderEngine?.updateEntitiesStroke?.();
    const paperInst = this.manager.utils?.paper;
    paperInst?.view?.update();
  }

  execute() {
    this.affectedEntities = [];

    if (this.cadService && Array.isArray(this.cadService.entities)) {
      const matching = this.cadService.entities.filter(
        (ent) => ent.data && String(ent.data.layerId) === this.layerId
      );

      matching.forEach((ent) => {
        this.affectedEntities.push(ent);
        if (this.targetLayerId) {
          this.manager.assignEntityToLayer(ent, this.targetLayerId);
        } else {
          this.cadService.removeEntity(ent);
        }
      });
    }

    if (String(this.manager.activeLayerId) === this.layerId) {
      const fallbackId = this.targetLayerId || Array.from(this.manager.layers.keys()).find((id) => String(id) !== this.layerId);
      if (fallbackId) {
        this.manager.setActiveLayer(fallbackId);
      }
    }

    this.manager.deleteLayer(this.layerId);
    this.manager.syncZOrder();
    this._refreshView();
  }

  undo() {
    if (!this.layerBackup || !this.oldEntries) return;

    this.manager.layers = new Map(_cloneLayerEntries(this.oldEntries));
    this.manager.ensureLayerGroups();

    this.affectedEntities.forEach((ent) => {
      if (this.targetLayerId) {
        this.manager.assignEntityToLayer(ent, this.layerId);
      } else if (this.cadService) {
        this.cadService.restoreEntity(ent, this.layerId);
      }
    });

    if (this.oldActiveLayerId) {
      this.manager.setActiveLayer(this.oldActiveLayerId);
    }

    this.manager.syncZOrder();
    this.manager._notify();
    this._refreshView();
  }
}

export class UpdateLayerPropertyCommand {
  constructor(layerManager, layerId, propertyOrOldProps, oldValueOrNewProps, newValue) {
    this.manager = layerManager;
    this.layerId = layerId;

    if (propertyOrOldProps && typeof propertyOrOldProps === 'object') {
      this.oldProps = { ...propertyOrOldProps };
      this.newProps = { ...(oldValueOrNewProps || {}) };
      this.property = null;
    } else {
      this.property = propertyOrOldProps;
      this.oldValue = oldValueOrNewProps;
      this.newValue = newValue;
      this.oldProps = null;
      this.newProps = null;
    }
  }

  getDescription() {
    const layer = this.manager.layers.get(this.layerId);
    const name = layer?.name || this.layerId;

    if (this.newProps) {
      const keys = Object.keys(this.newProps);
      if (keys.includes('color') && keys.includes('opacity')) {
        return `Color y opacidad de capa "${name}" actualizados`;
      }
      if (keys.includes('color')) {
        return `Color de capa "${name}" actualizado`;
      }
      if (keys.includes('opacity')) {
        const pct = Math.round((this.newProps.opacity ?? 1) * 100);
        return `Opacidad de capa "${name}" actualizada a ${pct}%`;
      }
      return `Propiedades de capa "${name}" actualizadas`;
    }

    const propLabels = {
      visible: `Visibilidad de capa "${name}": ${this.newValue ? 'visible' : 'oculta'}`,
      locked: `Bloqueo de capa "${name}": ${this.newValue ? 'bloqueada' : 'desbloqueada'}`,
      color: `Color de capa "${name}" actualizado`,
      opacity: `Opacidad de capa "${name}" actualizada a ${Math.round((this.newValue ?? 1) * 100)}%`,
      strokeWidth: `Grosor de capa "${name}" actualizado a ${Number(this.newValue || 0).toFixed(2)} px`
    };

    return propLabels[this.property] || `Propiedad de capa "${name}" actualizada`;
  }

  execute() {
    if (this.newProps) {
      Object.entries(this.newProps).forEach(([prop, val]) => {
        this.manager.updateLayerProperty(this.layerId, prop, val);
      });
    } else {
      this.manager.updateLayerProperty(this.layerId, this.property, this.newValue);
    }
  }

  undo() {
    if (this.oldProps) {
      Object.entries(this.oldProps).forEach(([prop, val]) => {
        this.manager.updateLayerProperty(this.layerId, prop, val);
      });
    } else {
      this.manager.updateLayerProperty(this.layerId, this.property, this.oldValue);
    }
  }
}

export class RenameLayerCommand {
  constructor(layerManager, layerId, oldName, newName) {
    this.manager = layerManager;
    this.layerId = layerId;
    this.oldName = oldName;
    this.newName = newName;
  }

  getDescription() {
    return `[CAPA] renombrada: "${this.oldName}" -> "${this.newName}"`;
  }

  execute() {
    this.manager.updateLayerProperty(this.layerId, 'name', this.newName);
  }

  undo() {
    this.manager.updateLayerProperty(this.layerId, 'name', this.oldName);
  }
}

export class ReorderLayersCommand {
  constructor(layerManager, oldOrderEntries, newOrderEntries) {
    this.manager = layerManager;
    this.oldOrderEntries = _cloneLayerEntries(oldOrderEntries);
    this.newOrderEntries = _cloneLayerEntries(newOrderEntries);
  }

  getDescription() {
    return `[CAPA] Orden de capas actualizado`;
  }

  execute() {
    this.manager.layers = new Map(_cloneLayerEntries(this.newOrderEntries));
    this.manager.ensureLayerGroups();
    this.manager.syncZOrder();
    this.manager._notify();
  }

  undo() {
    this.manager.layers = new Map(_cloneLayerEntries(this.oldOrderEntries));
    this.manager.ensureLayerGroups();
    this.manager.syncZOrder();
    this.manager._notify();
  }
}