/**
 * tools/ToolManager.js - Administrador central del ciclo de vida de herramientas
 */
import {
  CAD_CATALOG,
  normalizeCommandKey,
  getToolCatalogEntry,
  resolveCatalogEntry
} from '../config/cadCatalog.js';

export class ToolManager {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.tools = {};
    this.commandAliases = {};
    this.activeTool = null;
    this.activeToolName = null;
  }

  _normalizeCommandKey(text) {
    return normalizeCommandKey(text);
  }

  registerTool(name, toolInstance) {
    this.tools[name] = toolInstance;

    const catalogEntry = getToolCatalogEntry(name);
    const aliases = catalogEntry
      ? (Array.isArray(catalogEntry.aliases) ? catalogEntry.aliases : [])
      : (Array.isArray(toolInstance?.commandAliases) ? toolInstance.commandAliases : []);

    aliases.forEach((alias) => {
      const normalized = normalizeCommandKey(alias);
      if (normalized) {
        this.commandAliases[normalized] = name;
      }
    });
  }

  resolveCommand(rawText) {
    const normalized = normalizeCommandKey(rawText);
    if (!normalized) return null;

    if (this.commandAliases[normalized]) {
      return this.commandAliases[normalized];
    }

    const resolved = resolveCatalogEntry(normalized);
    if (resolved?.kind === 'tool' && this.tools[resolved.id]) {
      return resolved.id;
    }

    return null;
  }

  getToolDisplayName(name) {
    const catalogEntry = getToolCatalogEntry(name);
    if (catalogEntry?.displayName) {
      return catalogEntry.displayName;
    }

    const tool = this.tools[name];
    if (tool?.commandName) {
      return tool.commandName;
    }

    return String(name || '');
  }

  getToolMetadata(name) {
    return getToolCatalogEntry(name);
  }

  /**
   * Cierra submenús desplegables y actualiza el estado activo de los botones en la UI
   */
  updateToolButtonsUI(name) {
    const openSubmenus = document.querySelectorAll('.toolbar-submenu.open, .toolbar-dropdown.open, .dropdown-menu.open');
    openSubmenus.forEach(menu => menu.classList.remove('open', 'active'));

    const toolButtons = document.querySelectorAll('[data-tool]');
    toolButtons.forEach(btn => {
      const isCurrent = btn.getAttribute('data-tool') === name;
      btn.classList.toggle('active', isCurrent);
    });
  }

  setTool(name, { reason = 'switched' } = {}) {
    // 1. Limpiar la interfaz (submenús desplegados y botones activos)
    this.updateToolButtonsUI(name);

    // 2. Consultar políticas declarativas de la herramienta entrante
    const nextTool = this.tools[name] || null;
    const isPanMode = name === 'pan';
    const selectionMode = isPanMode
      ? 'all'
      : (nextTool?.getSelectionPreserveMode?.(name) ?? nextTool?.preservesSelection ?? false);
    const allowsGroups = isPanMode || (nextTool?.canOperateOnGroups?.(name) ?? (nextTool?.allowsGroupedEntities !== false));
    const isCreation = Boolean(nextTool?.isCreationTool?.(name));
    const preservesEditMode = isPanMode ||
      name === 'select' ||
      Boolean(nextTool?.shouldPreserveEditMode?.(name) ?? nextTool?.preservesEditMode);

    const prevSelectedCount = this.service.selectedEntities?.length || 0;
    const preservedSelection = (selectionMode && this.service.selectedEntities)
      ? this.service.selectedEntities.filter((ent) => {
          if (!ent) return false;
          if (selectionMode !== 'all' && ent.data?.isPointEntity) return false;
          if (!allowsGroups && (ent.data?.groupId || ent.paperItem?.data?.groupId)) return false;
          return true;
        })
      : null;

    const preservedEditState = preservesEditMode
      ? {
          editingEntities: [...(this.service.editingEntities || [])],
          selectedSegments: isCreation ? [] : [...(this.service.selectedSegments || [])],
          selectedHandles: isCreation ? [] : [...(this.service.selectedHandles || [])],
          selectedCurves: isCreation ? [] : [...(this.service.selectedCurves || [])],
          selectedParametricGrips: isCreation ? [] : [...(this.service.selectedParametricGrips || [])]
        }
      : null;

    // 3. Registrar cancelación si sale una herramienta activa sin haber completado su tarea
    const prevName = this.activeToolName;
    const prevTool = this.activeTool;
    const isExitingInteractiveTool =
      prevTool &&
      prevName &&
      prevName !== 'select' &&
      prevName !== 'pan' &&
      prevName !== name &&
      !isPanMode &&
      reason !== 'completed';

    if (isExitingInteractiveTool && this.runtime?.consoleManager) {
      const cancelText = CAD_CATALOG.system?.cancelled || 'Cancelado.';
      if (typeof prevTool.logTagged === 'function') {
        prevTool.logTagged(cancelText);
      } else {
        const rawName = prevTool.commandName || this.getToolDisplayName(prevName);
        const tag = normalizeCommandKey(rawName);
        this.runtime.consoleManager.logSystem(tag ? `[${tag}] ${cancelText}` : cancelText);
      }
    }

    // 4. Limpieza de la herramienta saliente
    if (prevTool) {
      if (typeof prevTool.cleanup === 'function') {
        prevTool.cleanup();
      } else if (typeof prevTool.cancel === 'function') {
        prevTool.cancel();
      }
    }

    // 5. Restaurar la selección y el estado de edición resguardados
    if (preservedSelection && (preservedSelection.length > 0 || (!allowsGroups && prevSelectedCount > 0))) {
      this.service.selectedEntities = preservedSelection;
    }
    if (preservedEditState) {
      this.service.editingEntities = preservedEditState.editingEntities;
      this.service.selectedSegments = preservedEditState.selectedSegments;
      this.service.selectedHandles = preservedEditState.selectedHandles;
      this.service.selectedCurves = preservedEditState.selectedCurves;
      this.service.selectedParametricGrips = preservedEditState.selectedParametricGrips;
    }

    // 6. Cambiar a la nueva herramienta y ejecutar su onActivate
    this.activeToolName = name;
    this.activeTool = nextTool;

    if (this.activeTool && typeof this.activeTool.onActivate === 'function') {
      this.activeTool.onActivate();
    }
  }

  onMouseDown(event) {
    if (this.runtime && event?.point) {
      this.runtime.lastMousePoint = event.point.clone();
      if (!event.event || event.event.button === 0) {
        this.runtime.isPointerDown = true;
      }
    }
    if (this.activeTool) this.activeTool.onMouseDown(event);
  }

  onMouseDrag(event) {
    if (this.runtime && event?.point) {
      this.runtime.lastMousePoint = event.point.clone();
      this.runtime.isPointerDown = true;
    }
    if (this.activeTool) this.activeTool.onMouseDrag(event);
  }

  onMouseMove(event) {
    if (this.runtime && event?.point) {
      this.runtime.lastMousePoint = event.point.clone();
      this.runtime.isPointerDown = false;
    }
    if (this.activeTool) this.activeTool.onMouseMove(event);
  }

  onMouseUp(event) {
    if (this.runtime) {
      if (event?.point) this.runtime.lastMousePoint = event.point.clone();
      this.runtime.isPointerDown = false;
    }
    if (this.activeTool) this.activeTool.onMouseUp(event);

    if (
      this.runtime?.consoleManager &&
      this.activeToolName &&
      this.activeToolName !== 'select' &&
      this.activeToolName !== 'pan'
    ) {
      this.runtime.consoleManager.focusInput?.();
    }
  }
}