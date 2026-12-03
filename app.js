import { CADToolbarComponent } from './ui/ToolbarComponent.js';
import { ConsoleManager } from './ui/console/ConsoleManager.js';

import { CADService } from './services/CADService.js';
import { CADUtils } from './CADUtils.js';
import { CADUIManager } from './ui/UIManager.js';
import { LayerPanelUI } from './ui/LayerPanelUI.js';
import { PropertyPanelUI } from './ui/PropertyPanelUI.js';
import { CAD_THEME, applyThemeToDocument } from './config/cadTheme.js';
import { populateEntities } from './services/demoScene.js';
import { TooltipManager } from './ui/components/TooltipManager.js';
import { HeaderToolbarComponent } from './ui/components/HeaderToolbarComponent.js';

const onLoadHandler = () => {
  window.removeEventListener('load', onLoadHandler);
  applyThemeToDocument(CAD_THEME);

  // 1. Inyectar la UI visual (Toolbar base + Consolas)
  const toolbar = new CADToolbarComponent('fixedConsoleContainer');
  toolbar.render();
  const headerToolbar = new HeaderToolbarComponent('headerToolbarContainer');
  headerToolbar.render();
  window.headerToolbar = headerToolbar;
  window.consoleManager = new ConsoleManager('fixedConsoleSlot');
  window.fixedConsoleUI = window.consoleManager.fixedUI;
  window.floatingConsoleUI = window.consoleManager.floatingUI;

  // 2. Inicializar Servicios CAD y vincular consola
  const paperInstance = window.paper;
  window.cadService = new CADService();
  window.cadService.setPaper(paperInstance);
  window.cadUtils = new CADUtils('cadCanvas', window.cadService, paperInstance);
  window.cadUtils.headerToolbar = headerToolbar;
  window.cadUtils.tooltipManager = new TooltipManager(document.body);
  window.consoleManager.setUtils(window.cadUtils);
  window.cadIO = window.cadUtils.ioService;
  window.canvasViewportManager = window.cadUtils.viewportManager;

  // 3. Inicializar Administradores de UI
  window.cadUI = new CADUIManager(window.cadUtils, window.cadService);
  window.cadUtils.uiManager = window.cadUI;
  window.cadUtils.cadUI = window.cadUI;
  window.cadService.onHistoryChange = () => window.cadUI.updateUndoRedoUI();
  window.layerPanelUI = new LayerPanelUI(window.cadUtils, 'layerPanelContainer');

  window.propertyPanelUI = new PropertyPanelUI(window.cadUtils, 'propertyPanelContainer', {
    layerPanelUI: window.layerPanelUI,
    paperInstance
  });

  window.cadUtils.layerManager.subscribe(() => {
    window.layerPanelUI.refresh();
    window.propertyPanelUI.refresh();
  });

  // 4. Cargar entidades iniciales y refrescar visuales
  window.cadUI.init();
  window.canvasViewportManager.initPaper();
  window.cadService.setPaper(window.paper || paperInstance);
  populateEntities(window.cadService);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      window.canvasViewportManager.handleCanvasResize();
      paperInstance.view.center = new paperInstance.Point(0, 0);
      paperInstance.view.update();
    });
  }

  window.layerPanelUI.refresh();
  window.propertyPanelUI.refresh();

  window.cadUtils.selectionRenderEngine.renderBezierHandles();
  window.cadUtils.setTool('select');
  window.consoleManager.showWelcomeMessage();
};

window.addEventListener('load', onLoadHandler);