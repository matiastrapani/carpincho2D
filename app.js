import { ToolbarComponent } from './ui/toolbar/ToolbarComponent.js';
import { ConsoleManager } from './ui/console/ConsoleManager.js';

import { CADService } from './services/CADService.js';
import { CADRuntime } from './services/CADRuntime.js';
import { UIManager } from './ui/UIManager.js';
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
  const toolbar = new ToolbarComponent('fixedConsoleContainer');
  toolbar.render();
  const headerToolbar = new HeaderToolbarComponent('headerToolbarContainer');
  headerToolbar.render();

  const consoleManager = new ConsoleManager('fixedConsoleSlot');

  // 2. Inicializar Servicios CAD y vincular consola
  const paperInstance = window.paper;
  const cadService = new CADService();
  cadService.setPaper(paperInstance);

  const cadRuntime = new CADRuntime('cadCanvas', cadService, paperInstance);
  cadRuntime.headerToolbar = headerToolbar;
  cadRuntime.tooltipManager = new TooltipManager(document.body);
  consoleManager.setRuntime(cadRuntime);

  const canvasViewportManager = cadRuntime.viewportManager;

  // 3. Inicializar Administradores de UI
  const cadUI = new UIManager(cadRuntime, cadService);
  cadRuntime.uiManager = cadUI;
  cadRuntime.cadUI = cadUI;
  cadService.onHistoryChange = () => cadUI.updateUndoRedoUI();

  const layerPanelUI = new LayerPanelUI(cadRuntime, 'layerPanelContainer');
  const propertyPanelUI = new PropertyPanelUI(cadRuntime, 'propertyPanelContainer', {
    layerPanelUI,
    paperInstance
  });

  cadRuntime.layerManager.subscribe(() => {
    layerPanelUI.refresh();
    propertyPanelUI.refresh();
  });

  // 4. Cargar entidades iniciales y refrescar visuales
  cadUI.init();
  canvasViewportManager.initPaper();
  cadService.setPaper(window.paper || paperInstance);
  populateEntities(cadService);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      canvasViewportManager.handleCanvasResize();
      paperInstance.view.center = new paperInstance.Point(0, 0);
      paperInstance.view.update();
    });
  }

  layerPanelUI.refresh();
  propertyPanelUI.refresh();

  cadRuntime.selectionRenderer.renderBezierHandles();
  cadRuntime.setTool('select');
  consoleManager.showWelcomeMessage();
};

window.addEventListener('load', onLoadHandler);