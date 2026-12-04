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

  const consoleManager = new ConsoleManager('fixedConsoleSlot');

  // 2. Inicializar Servicios CAD y vincular consola
  const paperInstance = window.paper;
  const cadService = new CADService();
  cadService.setPaper(paperInstance);

  const cadUtils = new CADUtils('cadCanvas', cadService, paperInstance);
  cadUtils.headerToolbar = headerToolbar;
  cadUtils.tooltipManager = new TooltipManager(document.body);
  consoleManager.setUtils(cadUtils);

  const canvasViewportManager = cadUtils.viewportManager;

  // 3. Inicializar Administradores de UI
  const cadUI = new CADUIManager(cadUtils, cadService);
  cadUtils.uiManager = cadUI;
  cadUtils.cadUI = cadUI;
  cadService.onHistoryChange = () => cadUI.updateUndoRedoUI();

  const layerPanelUI = new LayerPanelUI(cadUtils, 'layerPanelContainer');
  const propertyPanelUI = new PropertyPanelUI(cadUtils, 'propertyPanelContainer', {
    layerPanelUI,
    paperInstance
  });

  cadUtils.layerManager.subscribe(() => {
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

  cadUtils.selectionRenderEngine.renderBezierHandles();
  cadUtils.setTool('select');
  consoleManager.showWelcomeMessage();
};

window.addEventListener('load', onLoadHandler);