/**
 * tools/BaseTool.js - Clase base para todas las herramientas del entorno CAD
 */
import { CommandInputParser } from '../services/input/CommandInputParser.js';
import { AddEntityCommand } from '../services/commands/cadCommands.js';
import { CAD_THEME } from '../config/cadTheme.js';
import { CAD_CATALOG, getToolCatalogEntry, normalizeCommandKey } from '../config/cadCatalog.js';
import { CREATE_CATALOG } from '../config/catalog/createCatalog.js';

export class BaseTool {
  constructor(cadService, cadRuntime) {
    if (!cadService || !cadRuntime) {
      throw new Error('BaseTool requiere instancias válidas de cadService y cadRuntime.');
    }
    this.service = cadService;
    this.runtime = cadRuntime;
    this.catalogId = null;
    this.commandName = '';
    this.commandAliases = [];
    this.promptText = 'Comando:';
    this.preservesSelection = false; // false | 'curves' | 'all'
    this.preservesEditMode = false;
    this.allowsGroupedEntities = true;
    this.isCreation = false;
    this.clearsHudOnActivate = false;
    this.cursorMode = 'draw';
    this.highlightGripsOnSelect = false;
    this.toolOptions = {};
  }

  initFromCatalog(toolId, { defaultPromptKey = null } = {}) {
    this.catalogId = toolId;
    const meta = getToolCatalogEntry(toolId);
    if (!meta) return null;

    this.commandName = normalizeCommandKey(meta.displayName);
    this.commandAliases = Array.isArray(meta.aliases) ? [...meta.aliases] : [];

    if (meta.prompts) {
      const promptValue = (defaultPromptKey && meta.prompts[defaultPromptKey])
        || Object.values(meta.prompts)[0];
      if (typeof promptValue === 'string') {
        this.promptText = `${promptValue}:`;
      }
    }

    return meta;
  }

  getCatalogMeta() {
    return this.catalogId ? getToolCatalogEntry(this.catalogId) : null;
  }

  refreshCursorMode() {
    this.runtime.syncToolCursor?.();
  }

  setToolOption(key, value) {
    if (!this.toolOptions) this.toolOptions = {};
    this.toolOptions[key] = value;
  }

  getToolOption(key, defaultValue = null) {
    if (!this.toolOptions || !(key in this.toolOptions)) {
      return defaultValue;
    }
    return this.toolOptions[key];
  }

  _isOption(parsed, optionDef) {
    if (!parsed || parsed.type !== 'OPTION' || !optionDef?.key) return false;
    return String(parsed.key).toUpperCase() === String(optionDef.key).toUpperCase();
  }

  formatCoords(pt) {
    if (!pt) return '0.00, 0.00';
    const x = pt.x.toFixed(2);
    const y = (pt.y === 0 ? 0 : -pt.y).toFixed(2);
    return `${x}, ${y}`;
  }

  computeSegmentMetrics(fromPt, toPt) {
    if (!fromPt || !toPt) {
      return { length: 0, angleDeg: 0, dx: 0, dy: 0 };
    }
    const length = fromPt.getDistance(toPt);
    const dx = toPt.x - fromPt.x;
    const dy = -(toPt.y - fromPt.y);
    let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angleDeg < 0) angleDeg += 360;
    return { length, angleDeg, dx, dy };
  }

  getCommandTag() {
    const clean = normalizeCommandKey(this.commandName);
    return clean ? `[${clean}]` : '';
  }

  logTagged(message) {
    const tag = this.getCommandTag();
    const fullMsg = tag ? `${tag} ${message}` : message;
    this.runtime.consoleManager?.logSystem(fullMsg);
  }

  logTaggedResult(message) {
    const cm = this.runtime.consoleManager;
    if (!cm) return;

    const tag = this.getCommandTag();
    if (!cm.logInteractive || !cm.renderer?.escapeHtml) {
      this.logTagged(message);
      return;
    }

    const esc = (txt) => cm.renderer.escapeHtml(txt);
    const tagHtml = tag
      ? `<span class="cad-console-entry--system font-normal">${esc(tag)} </span>`
      : '';
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(message)}</span>`;
    cm.logInteractive(`${tagHtml}${valueHtml}`);
  }

  setStep(instruction, options = {}) {
    this.promptText = `${instruction}:`;
    const cm = this.runtime.consoleManager;
    if (cm?.setStepPrompt) {
      cm.setStepPrompt(instruction, options);
    } else {
      this.setPrompt(this.promptText);
    }
  }

  refreshUndoRedoUI() {
    this.runtime.cadUI?.updateUndoRedoUI?.();
  }
  
  get paper() {
    const paperInstance = this.runtime.paper || (typeof paper !== 'undefined' ? paper : null);
    if (!paperInstance) {
      throw new Error('Instancia de Paper.js no disponible en cadRuntime.');
    }
    return paperInstance;
  }

  getHudLayer() {
    if (this.runtime.hudLayer) {
      return this.runtime.hudLayer;
    }
    const project = this.paper.project;
    const hudLayer = project && project.layers ? project.layers['hudLayer'] : null;
    if (!hudLayer) {
      throw new Error('hudLayer no está disponible en el proyecto Paper.js.');
    }
    return hudLayer;
  }

  onActivate() {
    this.setPrompt(this.promptText);
  }

  _beginActivePath(initialPoint, nextPrompt, pathOptions = {}) {
    if (!this.runtime.drawLayer || !this.runtime.propertyManager || !this.runtime.selectionRenderer) {
      throw new Error('drawLayer, propertyManager y selectionRenderer son obligatorios en cadRuntime.');
    }

    const path = this.service.createPathEntity([initialPoint], {
      isDynamic: true,
      baseWidth: 1,
      ...pathOptions
    });

    this.runtime.propertyManager.applyDefaultSettings(path);
    this.runtime.drawLayer.addChild(path);
    this.runtime.activePath = path;
    this.runtime.selectionRenderer.updateEntitiesStroke();

    if (nextPrompt) {
      this.setPrompt(nextPrompt);
    }

    return path;
  }

  _commitOrDiscardActivePath(entityBaseName) {
    const path = this.runtime.activePath;
    this.runtime.activePath = null;

    if (path) {
      if (path.segments && path.segments.length >= 2 && path.length >= 0.001) {
        this.commitNewEntity(path, entityBaseName);
      } else {
        path.remove();
      }
    }

    this.runtime.hud.clear();
    this.setPrompt(this.promptText);
    this.paper.view.update();
  }

  resolvePreviewStyle({ valid = true } = {}) {
    const propMgr = this.runtime.propertyManager;
    const layerManager = this.runtime.layerManager;
    if (!propMgr || !layerManager) {
      throw new Error('propertyManager y layerManager son obligatorios en cadRuntime.');
    }

    const defaults = propMgr.defaultSettings;
    const activeLayer = layerManager.getActiveLayer();
    const fallbackColor = CAD_THEME.properties.customFallbackColor;

    const isColorByLayer = defaults.color === 'BYLAYER' || !defaults.color;
    const baseColor = isColorByLayer
      ? (activeLayer ? activeLayer.color : fallbackColor)
      : defaults.color;
    const color = valid
      ? baseColor
      : (CAD_THEME.rubberBand?.invalidStrokeColor || baseColor);

    const isOpacityByLayer = defaults.opacity === 'BYLAYER' || defaults.opacity === undefined;
    const opacity = isOpacityByLayer
      ? (activeLayer && activeLayer.opacity !== undefined ? activeLayer.opacity : 1)
      : (typeof defaults.opacity === 'number' ? defaults.opacity : 1);

    const zoom = this.paper.view.zoom || 1;
    const strokeWidth = 1 / zoom;
    const dashArray = [2 / zoom, 2 / zoom];

    return { color, opacity, strokeWidth, dashArray };
  }

  syncLineGuide(guideLine, fromPt, toPt, { valid = true } = {}) {
    const hudLayer = this.getHudLayer();
    const style = this.resolvePreviewStyle({ valid });

    let line = guideLine;
    if (!line) {
      line = new this.paper.Path.Line({
        from: [fromPt.x, fromPt.y],
        to: [toPt.x, toPt.y],
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
    }

    if (line.parent !== hudLayer) {
      hudLayer.addChild(line);
    }

    line.visible = true;
    line.segments[0].point.set(fromPt.x, fromPt.y);
    line.segments[1].point.set(toPt.x, toPt.y);
    line.strokeColor = style.color;
    line.strokeWidth = style.strokeWidth;
    line.dashArray = style.dashArray;
    line.opacity = style.opacity;

    return line;
  }

  setPrompt(text) {
    if (this.runtime && typeof this.runtime.setPrompt === 'function') {
      this.runtime.setPrompt(text);
      return;
    }
    const cmdPrompt = document.getElementById('commandPrompt');
    if (cmdPrompt) cmdPrompt.innerText = text;
  }

  onUndo() {
    return false;
  }

  onCommandInput(rawInput) {
    return false;
  }

  /**
   * Resuelve entradas de consola estándar (Enter por defecto, opciones, coordenadas
   * absolutas/relativas/polares y distancia escalar dirigida por el cursor).
   *
   * Devuelve:
   * - { handled: true } si la entrada ya fue procesada (Enter vacío, error o número inválido)
   * - { handled: false, parsed } con parsed.type en:
   *   'OPTION' | 'POINT' | 'NUMBER' | 'UNKNOWN'
   */
  _parsePointInput(
    rawInput,
    {
      options = [],
      referencePoint = null,
      direction = null,
      numberAsDistance = true,
      acceptDefault = true,
      minDistance = 0.001,
      logs = {}
    } = {}
  ) {
    const parsed = CommandInputParser.parse(rawInput, {
      options,
      referencePoint,
      paper: this.paper
    });

    if (parsed.type === 'ACCEPT_DEFAULT') {
      if (acceptDefault) {
        this.onConfirmDefault();
        return { handled: true };
      }
      return { handled: false, parsed };
    }

    if (parsed.type === 'ERROR') {
      this.logTagged(parsed.message);
      return { handled: true };
    }

    if (parsed.type === 'NUMBER' && numberAsDistance) {
      if (!referencePoint) {
        this.logTagged(logs.needStart || 'Especifique primero un punto de inicio.');
        return { handled: true };
      }
      if (Number.isNaN(parsed.value) || Math.abs(parsed.value) < minDistance) {
        this.logTagged(logs.invalidDistance || 'La distancia debe ser un número positivo.');
        return { handled: true };
      }
      const dir = typeof direction === 'function' ? direction() : direction;
      if (!dir || dir.length < minDistance) {
        this.logTagged(logs.needDirection || 'Mueva el cursor para indicar una dirección.');
        return { handled: true };
      }
      return {
        handled: false,
        parsed: {
          type: 'POINT',
          mode: 'distance',
          point: referencePoint.add(dir.normalize().multiply(parsed.value))
        }
      };
    }

    return { handled: false, parsed };
  }

  onConfirmDefault() {}

  onMouseDown(event) {}
  onMouseDrag(event) {}
  onMouseMove(event) {}
  onMouseUp(event) {}

  getSelectionPreserveMode(toolName) {
    return this.preservesSelection;
  }

  canOperateOnGroups(toolName) {
    return this.allowsGroupedEntities !== false;
  }

  isCreationTool(toolName = null) {
    if (this.isCreation) return true;
    const id = toolName || this.catalogId;
    return Boolean(id && id !== 'divide' && Object.prototype.hasOwnProperty.call(CREATE_CATALOG, id));
  }

  shouldPreserveEditMode(toolName) {
    return Boolean(this.preservesEditMode || this.isCreationTool(toolName));
  }

  shouldClearHudOnActivate(toolName) {
    return Boolean(this.clearsHudOnActivate);
  }

  getCursorMode(toolName) {
    return this.cursorMode || 'draw';
  }  

  // Captura ESC para salir y Tab / Shift+Tab para ciclar soluciones si la herramienta lo soporta
  onKeyDown(event) {
    const key = event.key || event.code;
    if (key === 'Escape') {
      this.exitToSelect();
      return true;
    }
    if ((key === 'Tab' || event.code === 'Tab') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (typeof this.cycleSolution === 'function') {
        const direction = event.shiftKey ? -1 : 1;
        this.cycleSolution(direction);
        if (typeof event.preventDefault === 'function') event.preventDefault();
        return true;
      }
    }
    return false;
  }

  // Clic derecho global -> Salir a la herramienta de selección
  onContextMenu(event) {
    this.exitToSelect();
    return true;
  }

  /**
   * Limpieza universal de ciclo de vida.
   * Se ejecuta al desinstalar/destruir la herramienta o cambiar a otra.
   */
  cleanup() {
    this.cancel();
  }
  
  /**
   * Se ejecuta al desinstalar/limpiar la herramienta (cada subclase limpia su previsualización)
   */
  cancel() {
    if (this.runtime.activePath) {
      this.runtime.activePath.remove();
      this.runtime.activePath = null;
    }
  }

  /**
   * Contrato declarativo previo a mutaciones globales del documento (ocultar/bloquear).
   * Permite cancelar limpiamente operaciones transaccionales en curso antes de aplicar el cambio.
   */
  onBeforeDocumentMutation(_affectedEntities = [], _action = '') {}

  completeTool() {
    //this.logTagged(CAD_CATALOG.system?.completed || 'Terminado.');
    if (this.runtime?.hud?.clear) {
      this.runtime.hud.clear();
    }
    this.exitToSelect('completed');
  }

  /**
   * Quita el foco del input, se lo devuelve al canvas y vuelve al selector
   */
  exitToSelect(reason = 'cancelled') {
    const cmdInput = document.getElementById('cmdInput');
    if (cmdInput) cmdInput.blur();

    const canvas = document.getElementById('cadCanvas');
    if (canvas) canvas.focus();

    if (typeof this.runtime.setTool !== 'function') {
      throw new Error('cadRuntime.setTool no está disponible.');
    }

    this.runtime.setTool('select', { reason });
  }

  commitNewEntity(entity, baseName, CommandClass = AddEntityCommand) {
    if (!entity) return null;

    if (!entity.data) {
      entity.data = {};
    }

    // 1. Asignar nombre correlativo único
    if (baseName) {
      if (typeof this.runtime.generateNextEntityName !== 'function') {
        throw new Error('cadRuntime.generateNextEntityName no está disponible.');
      }
      const entityName = this.runtime.generateNextEntityName(baseName);
      entity.name = entityName;
      entity.data.name = entityName;
    }

    // 2. Aplicar propiedades por defecto y capa activa
    if (!this.runtime.propertyManager) {
      throw new Error('cadRuntime.propertyManager no está disponible.');
    }
    this.runtime.propertyManager.applyDefaultSettings(entity);

    // 3. Ejecutar un único comando de historial (inserta en entities, asigna capa y actualiza Z-Order)
    const cmd = new CommandClass(this.service, entity);
    this.service.executeCommand(cmd);
    // 4. Sincronizar renderizado
    if (!this.runtime.selectionRenderer) {
      throw new Error('cadRuntime.selectionRenderer no está disponible.');
    }
    this.runtime.selectionRenderer.updateEntitiesStroke();
    this.runtime.selectionRenderer.renderBezierHandles();

    return entity;
  }
}