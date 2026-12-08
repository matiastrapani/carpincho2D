/**
 * ui/toolbar/ToolbarComponent.js - Componente de UI (OSNAP, HUD, Toolbar Vertical y Slots)
 */
export class ToolbarComponent {
  constructor(containerId = 'fixedConsoleContainer') {
    this.container = document.getElementById(containerId);
  }

  render() {
    if (!this.container) return;

    this.container.innerHTML = `${renderBottomControlBar()}${renderVerticalToolbar()}`;
  }
}

const OSNAP_CHIPS = [
  { id: 'chipEndpoint', label: 'Fin', active: true, svg: '<rect x="2" y="2" width="8" height="8"/>' },
  { id: 'chipNearest', label: 'Cerca', active: false, svg: '<path d="M2 2h8L2 10h8L2 2z"/>' },
  { id: 'chipNode', label: 'Punto', active: true, svg: '<circle cx="6" cy="6" r="3.5"/><circle cx="6" cy="6" r="1.1" fill="currentColor" stroke="none"/>' },
  { id: 'chipMidpoint', label: 'Medio', active: true, svg: '<polygon points="6,2 10.5,10 1.5,10"/>' },
  { id: 'chipCenter', label: 'Centro', active: true, svg: '<circle cx="6" cy="6" r="4"/>' },
  { id: 'chipIntersection', label: 'Int', active: true, svg: '<path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/>' },
  { id: 'chipPerpendicular', label: 'Perp', active: true, svg: '<path d="M2.5 2v7.5H10M2.5 6H6v3.5"/>' },
  { id: 'chipTangent', label: 'Tan', active: false, svg: '<line x1="1.5" y1="2.2" x2="10.5" y2="2.2"/><circle cx="6" cy="6.8" r="3.4"/>' },
  { id: 'chipQuadrant', label: 'Cuad', active: true, svg: '<polygon points="6,1.5 10.5,6 6,10.5 1.5,6"/>' }
];

const TOOLBAR_ENTRIES = [
  { id: 'btnSelect', tooltip: 'Seleccionar', icon: 'custom:flecha' },
  {
    id: 'btnPointGroup', defaultTool: 'point', tooltip: 'Punto', icon: 'custom:punto', iconId: 'currentPointIcon', menuId: 'pointFlyoutMenu',
    items: [
      { tool: 'point', icon: 'custom:punto', title: 'Colocar punto', subtitle: 'Puntos independientes' },
      { tool: 'divide', icon: 'custom:dividir', title: 'Dividir', subtitle: 'Por cantidad o distancia' }
    ]
  },
  { id: 'btnImportImage', tooltip: 'Importar imagen', icon: 'custom:imagen', extraHtml: '<input type="file" id="inputImageFile" accept="image/*" style="display: none;" />' },
  { type: 'divider' },
  {
    id: 'btnLineGroup', defaultTool: 'line', tooltip: 'Línea', icon: 'custom:linea', iconId: 'currentLineIcon', menuId: 'lineFlyoutMenu',
    items: [
      { tool: 'line', icon: 'custom:linea', title: 'Línea simple', subtitle: 'Segmentos rectos individuales' },
      { tool: 'polyline', icon: 'custom:polilinea', title: 'Polilínea continua', subtitle: 'Secuencia de segmentos' },
      { tool: 'line_tan', icon: 'custom:lineatangente', title: 'Línea tangente a 2 curvas', subtitle: 'Tangente dinámica entre curvas' },
      { tool: 'line_tangent', icon: 'custom:tangentedesde', title: 'Línea tangente desde', subtitle: 'Tangente dinámica desde curva' },
      { tool: 'line_perp', icon: 'custom:perpendiculardesde', title: 'Línea perpendicular desde', subtitle: 'Normal a una curva' },
      { tool: 'line_bisector', icon: 'custom:bisectriz', title: 'Bisectriz', subtitle: 'Divide un ángulo en dos' },
      { tool: 'line_mediatrix', icon: 'custom:mediatriz', title: 'Mediatriz', subtitle: 'Perpendicular por punto medio' }
    ]
  },
  {
    id: 'btnRectGroup', defaultTool: 'rectangle', tooltip: 'Rectángulo', icon: 'custom:rectangulo', iconId: 'currentRectIcon',
    items: [
      { tool: 'rectangle', icon: 'custom:rectangulo', title: 'Rectángulo por extremos', subtitle: 'Esquina a esquina opuesta' },
      { tool: 'rectangle_center', icon: 'custom:rectangulocentro', title: 'Rectángulo por centro', subtitle: 'Centro y una esquina' },
      { tool: 'rectangle_3pt', icon: 'custom:rectangulo3p', title: 'Rectángulo por 3 puntos', subtitle: 'Base orientada y altura' },
      { tool: 'polygon', icon: 'custom:poligono', title: 'Polígono regular', subtitle: 'Inscrito o circunscrito', disabled: true }
    ]
  },
  {
    id: 'btn-circle-tool', defaultTool: 'circle', tooltip: 'Circunferencia', icon: 'custom:circulo', iconId: 'currentCircleIcon',
    items: [
      { tool: 'circle', icon: 'custom:circulo', title: 'Centro y radio', subtitle: 'Circunferencia por centro y radio o diámetro' },
      { tool: 'circle_2pt', icon: 'custom:circulo2p', title: 'Circunferencia por 2 puntos', subtitle: 'Por extremos opuestos del diámetro' },
      { tool: 'circle_3pt', icon: 'custom:circulo3p', title: 'Circunferencia por 3 puntos', subtitle: 'Por tres puntos de la curva' },
      { tool: 'circle_ttr', icon: 'custom:circulotangenteradio', title: 'Circunferencia por tangentes y punto', subtitle: 'Tangente a dos curvas y punto o radio' },
      { tool: 'circle_3tan', icon: 'custom:circulo3tang', title: 'Tangente a 3 curvas', subtitle: 'Ajustada por tangencia a tres entidades' }
      
    ]
  },
  {
    id: 'btnArcGroup', defaultTool: 'arc', tooltip: 'Arco', icon: 'custom:arco', disabled: true,
    items: [
      { tool: 'arc', icon: 'custom:arco', title: 'Arco por centro', subtitle: 'Centro, inicio y fin', disabled: true },
      { tool: 'arc_3pt', icon: 'custom:arco3p', title: 'Arco por 3 puntos', subtitle: 'Inicio, fin y punto en arco', disabled: true },
      { tool: 'arc_semicircle', icon: 'custom:semicirculo', title: 'Semicircunferencia (2 puntos)', subtitle: 'Arco por extremos del diámetro', disabled: true },
      { tool: 'arc_tangent', icon: 'custom:arcotangente', title: 'Arco por tangente', subtitle: 'Inicio, fin y dirección tangente', disabled: true }
    ]
  },
  {
    id: 'btnCurveGroup', defaultTool: 'spline', tooltip: 'Curvas', icon: 'custom:spline', iconId: 'currentCurveIcon', menuId: 'curveFlyoutMenu',
    items: [
      { tool: 'spline', icon: 'custom:spline', title: 'Curva Spline', subtitle: 'Curva suave por nodos' },
      { tool: 'bezier', icon: 'custom:bezier', title: 'Curva Bézier', subtitle: 'Bézier con manejadores' },
      { tool: 'bspline', icon: 'custom:b-spline', title: 'Curva B-Spline', subtitle: 'Por polígono de control', disabled: true }
    ]
  },
  {
    id: 'btnEllipseGroup', defaultTool: 'ellipse', tooltip: 'Elipse', icon: 'custom:elipse', disabled: true,
    items: [
      { tool: 'ellipse', icon: 'custom:elipse', title: 'Elipse por centro', subtitle: 'Centro, semieje y un punto de la curva', disabled: true },
      { tool: 'ellipse_vertices', icon: 'custom:elipseeje', title: 'Por vértices y punto', subtitle: 'Extremos de uno de los ejes y un punto de la curva', disabled: true },
      { tool: 'ellipse_foci', icon: 'custom:elipsefocos', title: 'Desde focos y punto', subtitle: 'Dos focos y un punto de la curva', disabled: true },
      { tool: 'ellipse_quad', icon: 'custom:elipsecuadrilatero', title: 'En cuadrilátero', subtitle: 'Inscrita en polígono', disabled: true },
      { tool: 'ellipse_rect', icon: 'custom:elipserectangulo', title: 'En rectángulo', subtitle: 'Inscrita en rectángulo definido por esquinas', disabled: true }
    ]
  },
  { type: 'divider' },
  { id: 'btnMove', tooltip: 'Mover', icon: 'custom:mover' },
  { id: 'btnCopy', tooltip: 'Copiar', icon: 'custom:copiar' },
  { id: 'btnRotate', tooltip: 'Rotar', icon: 'custom:rotar' },
  {
    id: 'btnScale', defaultTool: 'scale', tooltip: 'Escalar', icon: 'custom:escalar', disabled: true,
    items: [
      { tool: 'scale', icon: 'custom:escalar', title: 'Escala uniforme', subtitle: 'Escala proporcional', disabled: true },
      { tool: 'scale_1d', icon: 'custom:escalar1D', title: 'Escala 1D', subtitle: 'Escala en una dirección', disabled: true },
      { tool: 'scale_nu', icon: 'custom:escalarNu', title: 'Escala no uniforme', subtitle: 'Factores independientes X / Y', disabled: true }
    ]
  },
  {
    id: 'btnMirror', defaultTool: 'mirror', tooltip: 'Simetría', icon: 'custom:simetria', disabled: true,
    items: [
      { tool: 'mirror', icon: 'custom:simetria', title: 'Simetría axial', subtitle: 'Reflejar respecto a un eje', disabled: true },
      { tool: 'mirror_central', icon: 'custom:simetriacentral', title: 'Simetría central', subtitle: 'Reflejar respecto a un punto', disabled: true }
    ]
  },
  { id: 'btnOffset', tooltip: 'Desfasar', icon: 'custom:offset', disabled: true },
  { type: 'divider' },
  { id: 'btnTrim', tooltip: 'Recortar', icon: 'custom:recortar' },
  { id: 'btnSplit', tooltip: 'Partir', icon: 'custom:partir', disabled: true },
  { id: 'btnExtend', tooltip: 'Extender', icon: 'custom:extender' },
  { id: 'btnJoin', tooltip: 'Unir', icon: 'custom:unir', disabled: true },
  { id: 'btnExplode', tooltip: 'Explotar', icon: 'custom:explotar', disabled: true },
  {
    id: 'btnFillet', defaultTool: 'fillet', tooltip: 'Redondear', icon: 'custom:fillet', disabled: true,
    items: [
      { tool: 'fillet', icon: 'custom:fillet', title: 'Redondear (Fillet)', subtitle: 'Empalme curvo con radio', disabled: true },
      { tool: 'chamfer', icon: 'custom:chamfer', title: 'Chanfle (Chamfer)', subtitle: 'Bisel recto en esquina', disabled: true }
    ]
  },
  { id: 'btnGroup', tooltip: 'Agrupar', icon: 'custom:agrupar', disabled: true },
  { id: 'btnUngroup', tooltip: 'Desagrupar', icon: 'custom:desagrupar', disabled: true },
  { id: 'btnConnect', tooltip: 'Conectar', icon: 'custom:conectar', disabled: true },
  { type: 'divider' },
  {
    id: 'btnDimensionGroup', defaultTool: 'dim_linear', tooltip: 'Cotas', icon: 'custom:cotas', disabled: true,
    items: [
      { tool: 'dim_linear', icon: 'custom:cotas', title: 'Cota lineal', subtitle: 'Horizontal, vertical u oblicua', disabled: true },
      { tool: 'dim_angular', icon: 'custom:cotaangulo', title: 'Cota angular', subtitle: 'Ángulo entre líneas', disabled: true },
      { tool: 'dim_radius', icon: 'custom:cotaradio', title: 'Cota radial', subtitle: 'Acota radio o diámetro', disabled: true },
      { tool: 'dim_directriz', icon: 'custom:directriz', title: 'Directriz', subtitle: 'Anotación directriz con texto', disabled: true },
      { tool: 'dim_aligned', icon: 'custom:cotatexto', title: 'Texto', subtitle: 'Crea o edita texto de anotación', disabled: true }
    ]
  },
  {
    id: 'btnDistance', defaultTool: 'distance', tooltip: 'Medir', icon: 'custom:medir', iconId: 'currentMeasureIcon',
    items: [
      { tool: 'distance', icon: 'custom:medir', title: 'Medir distancia', subtitle: 'Distancia entre dos puntos' },
      { tool: 'measure_angle', icon: 'custom:anguloid', title: 'Medir ángulo', subtitle: 'Ángulo entre dos direcciones' },
      { tool: 'point_coords', icon: 'custom:puntoid', title: 'Posición de punto', subtitle: 'Coordenadas X, Y en consola' }
    ]
  },
  { id: 'btnList', tooltip: 'Lista / Propiedades de entidad', icon: 'custom:id', disabled: true }
];

function renderOsnapChip({ id, label, active, svg }) {
  const activeCls = active ? ' active' : '';
  return `
    <button id="${id}" type="button" class="snap-chip${activeCls} rounded px-2 h-5 flex items-center justify-center gap-1.5 tooltip-top shrink-0">
      <svg class="shrink-0" width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        ${svg}
      </svg>
      <span class="text-[11px] font-medium leading-none">${label}</span>
    </button>`;
}

function renderFlyoutItem({ tool, icon, title, subtitle, disabled }) {
  const disabledCls = disabled ? ' disabled' : '';
  return `
    <div class="flyout-item${disabledCls}" data-tool="${tool}">
      <span class="iconify text-2xl leading-none shrink-0" data-icon="${icon}"></span>
      <div class="flex flex-col">
        <span class="font-medium text-zinc-200">${title}</span>
        <span class="text-[10px] text-zinc-400">${subtitle}</span>
      </div>
    </div>`;
}

function renderToolbarEntry(entry) {
  if (entry.type === 'divider') return '<div class="tool-divider"></div>';

  const disabledCls = entry.disabled ? ' disabled' : '';
  const iconIdAttr = entry.iconId ? ` id="${entry.iconId}"` : '';

  if (entry.items) {
    const menuIdAttr = entry.menuId ? ` id="${entry.menuId}"` : '';
    return `
      <div class="relative">
        <button id="${entry.id}" class="cad-button cad-button-square has-flyout${disabledCls}" data-default-tool="${entry.defaultTool}" data-tooltip="${entry.tooltip}">
          <span${iconIdAttr} class="iconify text-2xl leading-none shrink-0" data-icon="${entry.icon}"></span>
        </button>
        <div${menuIdAttr} class="flyout-menu">
          ${entry.items.map(renderFlyoutItem).join('')}
        </div>
      </div>`;
  }

  const btnHtml = `
    <button id="${entry.id}" class="cad-button cad-button-square${disabledCls}" data-tooltip="${entry.tooltip}">
      <span${iconIdAttr} class="iconify text-2xl leading-none shrink-0" data-icon="${entry.icon}"></span>
    </button>`;

  return entry.extraHtml ? `<div class="relative">${btnHtml}${entry.extraHtml}</div>` : btnHtml;
}

function renderBottomControlBar() {
  return `
    <div class="relative w-full p-2 bg-[#121215] flex flex-col gap-hud z-10 pointer-events-auto">
      <div class="flex flex-wrap items-center justify-between gap-2 w-full h-5">
        <div class="h-5 flex items-center gap-1 max-w-full shrink-0 z-11">
          <button id="btnSnap" type="button" class="cad-button cad-button-square snap-btn active h-5 w-6 tooltip-top-left" data-tooltip="Refobj [{shortcut:osnap}]">
            <span class="iconify text-xs icon-crisp shrink-0" data-icon="lucide:magnet"></span>
          </button>
          <button id="btnGrid" type="button" class="cad-button cad-button-square snap-btn active h-5 w-6 tooltip-top" data-tooltip="Grilla [{shortcut:grid}]">
            <span class="iconify text-xs shrink-0" data-icon="lucide:grid-3x3"></span>
          </button>
          <div class="flat-divider h-4"></div>
          <div class="flex items-center gap-1 text-xs h-5">
            ${OSNAP_CHIPS.map(renderOsnapChip).join('')}
          </div>
          <div class="flat-divider h-4"></div>
          <button id="btnOrtho" type="button" class="snap-chip rounded px-2 h-5 flex items-center justify-center gap-1.5 tooltip-top shrink-0" data-tooltip="Ortogonal [{shortcut:ortho}]">
            <span class="text-[11px] font-medium leading-none">Orto</span>
          </button>
          <button id="chipGrid" type="button" class="snap-chip rounded px-2 h-5 flex items-center justify-center gap-1.5 tooltip-top shrink-0" data-tooltip="Ajustar a grilla [{shortcut:gridSnap}]">
            <span class="text-[11px] font-medium leading-none">Ajustar a grilla</span>
          </button>
        </div>

        <div class="h-5 flex items-center gap-1 text-xs shrink-0 font-sans ml-auto">
          <div class="flat-divider h-4 shrink-0 hidden sm:block"></div>
          <div class="hidden sm:flex items-center gap-1 px-1 h-5 shrink-0">
            <div class="flex items-center gap-1 h-5">
              <span class="text-zinc-500 font-bold leading-none">X:</span>
              <span id="hudX" class="hud-value text-zinc-300 min-w-[55px] text-right font-medium text-[11px] leading-none">0.00</span>
            </div>
          </div>
          <div class="flat-divider h-4 shrink-0 hidden sm:block"></div>
          <div class="hidden sm:flex items-center gap-1 px-1 h-5 shrink-0">
            <div class="flex items-center gap-1 h-5">
              <span class="text-zinc-500 font-bold leading-none">Y:</span>
              <span id="hudY" class="hud-value text-zinc-300 min-w-[55px] text-right font-medium text-[11px] leading-none">0.00</span>
            </div>
          </div>
          <div class="flat-divider h-4 shrink-0 hidden sm:block"></div>
          <button id="btnZoomReset" class="hidden md:flex cad-button rounded items-center gap-1.5 px-2 h-5 shrink-0 text-zinc-400 hover:text-zinc-100 tooltip-top cursor-pointer" data-tooltip="Restablecer vista a 100%\n(Origen 0,0) [{shortcut:zoomReset}]">
            <span class="text-zinc-500 font-medium text-[10px] leading-none pointer-events-none">ZOOM:</span>
            <span id="hudZoom" class="hud-value text-zinc-300 min-w-[32px] text-right font-medium text-[11px] leading-none pointer-events-none">100%</span>
          </button>
          <div class="flat-divider h-4 shrink-0 hidden sm:block"></div>
          <div class="hidden md:flex items-center gap-1 h-5 shrink-0">
            <button id="btnExtents" class="cad-button cad-button-square h-5 w-6 text-zinc-400 hover:text-zinc-100 tooltip-top shrink-0" data-tooltip="Ajustar a vista (extensión)\n[{shortcut:zoomExtents}]">
              <span id="btnSnapIcon" class="iconify text-zinc-200 text-sm shrink-0" data-icon="lucide:shrink"></span>
            </button>
          </div>
        </div>
      </div>
      <div id="fixedConsoleSlot" class="w-full"></div>
    </div>`;
}

function renderVerticalToolbar() {
  return `
    <div id="verticalToolbar" style="top: 16px; left: 16px; --tool-cols: 3;" class="toolbar-floating dock-left absolute cad-panel p-1 flex flex-col items-center gap-1 z-50 transition-none pointer-events-auto">
      <div id="toolbarDragHandle" class="drag-handle w-full h-4 pb-1 flex items-center justify-center text-zinc-500 select-none tracking-widest text-[10px] font-bold leading-none" data-tooltip="Arrastrar para mover">
        ::::
      </div>
      <div id="toolbarWidthResizer" class="toolbar-resizer" data-tooltip="Arrastrar para cambiar ancho y columnas"></div>
      <div id="toolGridContainer" class="tool-grid">
        ${TOOLBAR_ENTRIES.map(renderToolbarEntry).join('')}
      </div>
    </div>`;
}