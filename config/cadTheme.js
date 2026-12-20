const CANVAS_BG = '#10141D'; //#10141D

export const CAD_THEME = {
  fonts: {
    primary: "'Inter', system-ui, -apple-system, sans-serif"
  },

  // Fondo general del área de trabajo y ejes cartesianos
  canvas: {
    backgroundColor: CANVAS_BG,
    axisXColor: 'rgba(181, 217, 255, 0.2)', // #b5d9ff con opacidad 0.2
    axisYColor: 'rgba(181, 217, 255, 0.2)',
    axisWidthPx: 1.5
  },

  // Grilla dinámica del canvas
  grid: {
    majorColor: 'rgba(255, 255, 255, 0.08)',
    minorColor: 'rgba(255, 255, 255, 0.03)',
    majorWidthPx: 1.2,
    minorWidthPx: 1.0
  },

  // Línea auxiliar elastizada de trazado activo
  rubberBand: {
    strokeColor: '#34d399',
    invalidStrokeColor: '#ef4444',
    dashArrayPx: [2, 2]
  },

  node: {
    normalRadiusPx: 3.5,        
    selectedRadiusPx: 4.0,      
    strokeWidthPx: 1.0,         
    selectedStrokeWidthPx: 2.0, 
    defaultFillColor: CANVAS_BG, 
    defaultStrokeColor: '#88ff00'
  },
  selection: {
    line: {
      strokeColor: '#88ff00',
      widthMultiplier: 1.5
    },
    node: {
      fillColor: CANVAS_BG,       
      strokeColor: '#88ff00',     
      selectedRadiusPx: 4.0,      
      normalRadiusPx: 3.5,        
      selectedWidthPx: 2.0,
      normalWidthPx: 1.0
    },
    circle: {
      strokeColor: '#88ff00',
      widthMultiplier: 1.5
    },
    group: {
      strokeColor: '#88ff00',
      widthMultiplier: 1.5,
      boundsStrokeColor: '#88ff00',
      boundsStrokeWidthPx: 1.0,
      boundsDashArrayPx: [2, 2],
      boundsOpacity: 0.5,
      boundsPaddingPx: 6,
      dimmedOpacity: 0.25
    },
    raster: {
      selectedOpacity: 0.8,
      normalOpacity: 1.0
    }
  },
  handles: {
    anchorSizeNormalPx: 7.0,            
    anchorSizeSelectedPx: 7.5,        
    anchorStrokeWidthNormalPx: 1.0,   
    anchorStrokeWidthSelectedPx: 1.5, 
    anchorStrokeWidthHoverPx: 1.5,    
    anchorFillNormal: CANVAS_BG,      
    anchorFillSelected: CANVAS_BG,    
    anchorStrokeSelected: '#88ff00',  
    bezierHandleSizePx: 6.0,            
    bezierHandleStrokeWidthPx: 1.0,   
    bezierHandleStrokeWidthHoverPx: 1.5, 
    bezierHandleFill: CANVAS_BG,
    bezierHandleStrokeSelected: '#88ff00',
    bezierArmStrokeWidthPx: 0.5,
    bezierArmStrokeSelected: '#88ff00'
  },
  hud: {
    snapStrokeColor: '#88ff00', //'#34d399'
    snapFillColor: '#88ff0088', //'#34d39933'
    snapBgColor: `${CANVAS_BG}88`,
    snapStrokeWidthPx: 1.7,
    snapOutlineWidthPx: 0.8,
    snapMarkerSizePx: 12.0,
    intersectionWidthMultiplier: 1.4,
    intersectionExtensionEnabled: false,
    extensionFactor: 1.3
  },
  properties: {
    defaultColor: '#ffffff',
    customFallbackColor: '#AAAAAA',
    strokeWidthPresets: [0, 1, 1.5, 2, 2.5, 3],
    colorPresets: [
      '#008800', '#4c72fb', '#f35c54', '#ffcc00',
      '#3bcf1d', '#e148ae', '#93a115', '#7877d5'
    ]
  },
  locked: {
    strokeColor: '#48484e',
    rasterOpacity: 0.45
  },

  // Atajos globales de teclado estilo Rhino 3D y navegación
  shortcuts: {
    console: 'F2',
    osnap: 'F3',
    zoomExtents: 'F4 / Shift+Z',
    grid: 'F7',
    ortho: 'F8',
    gridSnap: 'F9',
    pointsOn: 'Tab',
    pointsOff: { win: 'F11', mac: 'Shift+F10' },
    zoomReset: { win: 'Ctrl+0', mac: '⌘0' },
    toggleSidebar: { win: 'Ctrl+B', mac: '⌘B' },
    undo: { win: 'Ctrl+Z', mac: '⌘Z' },
    redo: { win: 'Ctrl+Y', mac: '⇧⌘Z' },
    selectAll: { win: 'Ctrl+A', mac: '⌘A' },
    copy: { win: 'Ctrl+C', mac: '⌘C' },
    paste: { win: 'Ctrl+V', mac: '⌘V' }
  },

  // Tokens de interfaz sincronizados con variables CSS (--cad-*)
  ui: {
    bgRoot: '#121215',
    bgInput: '#17171c',
    bgChip: '#19191f',
    bgPanel: '#1e1e24',
    bgHover: '#27272a',
    bgActiveChip: '#32323c',
    borderSubtle: '#2f2f38',
    textBase: '#bbbbbb',
    textMuted: '#aaaaaa',
    textDisabled: '#666666', //#3c3c44
    textBright: '#ffffff',
    accent: '#008800',
    resizerAccent: '#44AA00',
    consoleSessionBorder: '#a1a1aa'
  },
};

export function applyThemeToDocument(theme = CAD_THEME, root = document.documentElement) {
  if (!root?.style) return;
  const { canvas, ui } = theme;
  const vars = {
    '--cad-bg-canvas': canvas.backgroundColor,
    '--cad-bg-root': ui.bgRoot,
    '--cad-bg-input': ui.bgInput,
    '--cad-bg-chip': ui.bgChip,
    '--cad-bg-panel': ui.bgPanel,
    '--cad-bg-hover': ui.bgHover,
    '--cad-bg-active-chip': ui.bgActiveChip,
    '--cad-border': ui.borderSubtle,
    '--cad-text-base': ui.textBase,
    '--cad-text-muted': ui.textMuted,
    '--cad-text-disabled': ui.textDisabled,
    '--cad-text-bright': ui.textBright,
    '--cad-accent': ui.accent,
    '--cad-resizerAccent': ui.resizerAccent,
    '--cad-console-session-border': ui.consoleSessionBorder
  };

  Object.entries(vars).forEach(([key, val]) => {
    root.style.setProperty(key, val);
  });
}
