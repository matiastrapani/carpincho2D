/**
 * config/cadCatalog.js - Catálogo centralizado de comandos, herramientas, alias y mensajes en español
 */

export function normalizeCommandKey(rawText) {
  return String(rawText || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

export function formatCommandDisplay(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export const CAD_CATALOG = {
  tools: {
    select: {
      id: 'select',
      displayName: 'Seleccionar',
      aliases: ['SELECCIONAR', 'SEL'],
      ui: { buttonId: 'btnSelect' }
    },
    pan: {
      id: 'pan',
      displayName: 'Encuadre',
      aliases: ['ENCUADRE'],
      ui: { buttonId: 'btnPan' }
    },
    point: {
      id: 'point',
      displayName: 'Punto',
      aliases: ['PUNTO', 'PT', 'P'],
      ui: { buttonId: 'btnPointGroup', iconId: 'currentPointIcon', iconName: 'custom:punto' },
      prompts: {
        start: 'Especifique ubicación del punto',
        next: 'Especifique siguiente ubicación del punto'
      },
      logs: {
        created: ({ name, coords }) => `${name} creado en (${coords})`,
        samePoint: 'El punto coincide con el último punto insertado.',
        invalidCoords: 'Sintaxis de coordenadas inválida. Use X,Y, @dx,dy o @dist<ang.'
      }
    },
    divide: {
      id: 'divide',
      displayName: 'Dividir',
      aliases: ['DIVIDIR', 'DIV', 'DIVIDIRDIST', 'GRADUAR'],
      ui: { buttonId: 'btnPointGroup', iconId: 'currentPointIcon', iconName: 'custom:dividir' },
      prompts: {
        select: 'Seleccione entidades a dividir y presione Enter / clic derecho',
        selectedCount: (count) => `Objetivos seleccionados: ${count}. Presione Enter / clic derecho para continuar`,
        selectedSummary: (count) => count === 1
          ? '1 entidad seleccionada.'
          : `${count} entidades seleccionadas.`,
        inputCount: 'Especifique el número de segmentos',
        inputDistance: 'Especifique la distancia de división',
        startPoint: 'Haga clic en una entidad para cambiar su punto de inicio, o presione Enter / clic derecho para ejecutar',
        startPointUpdated: 'Punto de inicio actualizado. Seleccione otra entidad o presione Enter / clic derecho para ejecutar'
      },
      options: {
        modeCount: { key: 'M', label: 'Modo=Cantidad' },
        modeDistance: { key: 'M', label: 'Modo=Distancia' }
      },
      logs: {
        modeChanged: ({ modeLabel }) => `Modo de división: ${modeLabel}`,
        invalidCount: 'El número de segmentos debe ser mayor o igual a 2.',
        invalidDistance: 'La distancia de división debe ser mayor que 0.'
      }
    },
    distance: {
      id: 'distance',
      displayName: 'Distancia',
      aliases: ['DISTANCIA', 'DIST', 'MEDIR'],
      ui: { buttonId: 'btnDistance', iconId: 'currentMeasureIcon', iconName: 'custom:medir' },
      prompts: {
        start: 'Especifique primer punto',
        end: 'Especifique segundo punto'
      },
      logs: {
        measured: ({ distance, dx, dy, angle }) =>
          `Distancia = ${distance}, Ángulo = ${angle}°, ΔX = ${dx}, ΔY = ${dy}`,
        samePoint: 'El segundo punto coincide con el punto inicial.',
        invalidCoords: 'Sintaxis de coordenadas inválida. Use X,Y, @dx,dy o @dist<ang.'
      }
    },
    point_coords: {
      id: 'point_coords',
      displayName: 'Posición de punto',
      aliases: ['ID', 'PUNTOID', 'COORDENADAS'],
      ui: { buttonId: 'btnDistance', iconId: 'currentMeasureIcon', iconName: 'custom:puntoid' },
      prompts: {
        pick: 'Especifique el punto a consultar'
      },
      logs: {
        measured: ({ x, y }) => `X = ${x}, Y = ${y}`,
        invalidCoords: 'Sintaxis de coordenadas inválida. Use X,Y, @dx,dy o @dist<ang.'
      }
    },
    line: {
      id: 'line',
      displayName: 'Línea',
      aliases: ['LINEA', 'L'],
      ui: { buttonId: 'btnLineGroup', iconId: 'currentLineIcon', iconName: 'custom:linea' },
      prompts: {
        start: 'Especifique punto de inicio',
        next: 'Especifique el siguiente punto'
      },
      options: {
        undo: { key: 'D', label: 'Deshacer' },
        finish: { key: 'T', label: 'Terminar' }
      },
      logs: {
        created: ({ name, length, angle }) => `${name} creada: Longitud = ${length}, Ángulo = ${angle}°`,
        undoStart: ({ coords }) => `Deshacer: Punto inicial ${coords}`,
        undoSegment: ({ coords }) => `Deshacer: Último tramo. Punto actual: ${coords}`,
        redoStart: ({ coords }) => `Rehacer: Punto inicial ${coords}`,
        redoSegment: ({ coords }) => `Rehacer: Último tramo. Punto actual: ${coords}`,
        samePoint: 'El punto coincide con el origen actual.',
        needStart: 'Marque primero el punto de inicio o ingrese coordenadas X,Y.',
        invalidDistance: 'La distancia debe ser mayor a cero.',
        needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
      }
    },
    polyline: {
      id: 'polyline',
      displayName: 'Polilínea',
      aliases: ['POLILINEA', 'PL'],
      ui: { buttonId: 'btnLineGroup', iconId: 'currentLineIcon', iconName: 'custom:polilinea' },
      prompts: {
        start: 'Punto de inicio',
        next: 'Especifique el siguiente punto'
      },
      options: {
        undo: { key: 'D', label: 'Deshacer' },
        close: { key: 'C', label: 'Cerrar' },
        finish: { key: 'T', label: 'Terminar' }
      },
      logs: {
        created: ({ name, vertexCount, totalLength, closed }) =>
          `${name} creada${closed ? ' (cerrada)' : ''}: Vértices = ${vertexCount}, Longitud = ${totalLength}`,
        undoStart: ({ coords }) => `Deshacer: Punto inicial ${coords}`,
        undoVertex: ({ coords }) => `Deshacer: Último vértice. Punto actual: ${coords}`,
        redoStart: ({ coords }) => `Rehacer: Punto inicial ${coords}`,
        redoVertex: ({ coords }) => `Rehacer: Último vértice. Punto actual: ${coords}`,
        samePoint: 'El punto coincide con el vértice anterior.',
        needStart: 'Marque primero el punto de inicio o ingrese coordenadas X,Y.',
        invalidDistance: 'La distancia debe ser mayor a cero.',
        needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
      }
    },
    line_tangent: {
      id: 'line_tangent',
      displayName: 'Línea tangente',
      aliases: ['LINEATANGENTE', 'LTG'],
      ui: { buttonId: 'btnLineGroup', iconId: 'currentLineIcon', iconName: 'custom:tangentedesde' },
      prompts: {
        pick: 'Seleccione la entidad curva para tangencia inicial',
        end: 'Especifique punto final de la línea tangente'
      },
      options: {
        nextSolution: { key: 'S', label: 'Siguiente tangente' },
        changeEntity: { key: 'E', label: 'Entidad' }
      },
      logs: {
        picked: ({ name }) => `Entidad base: ${name}.`,
        created: ({ name, startCoords, length, angle }) =>
          `${name} tangente creada: Inicio = (${startCoords}), Longitud = ${length}, Ángulo = ${angle}°`,
        invalidTarget: 'Seleccione un círculo, arco o tramo curvo válido.',
        noTangent: 'No es posible calcular una tangente desde esa ubicación.',
        undoPick: 'Selección de entidad base deshecha.',
        samePoint: 'El punto final coincide con el punto de tangencia.',
        needTarget: 'Seleccione primero una entidad curva en el lienzo.',
        invalidDistance: 'La distancia debe ser mayor a cero.',
        needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
      }
    },
    spline: {
      id: 'spline',
      displayName: 'Spline',
      aliases: ['SPLINE', 'SPL', 'S'],
      ui: { buttonId: 'btnCurveGroup', iconId: 'currentCurveIcon', iconName: 'custom:spline' },
      prompts: {
        start: 'Especifique punto inicial de la spline',
        next: 'Especifique el siguiente punto'
      },
      options: {
        undo: { key: 'D', label: 'Deshacer' },
        close: { key: 'C', label: 'Cerrar' },
        finish: { key: 'T', label: 'Terminar' }
      },
      logs: {
        created: ({ name, vertexCount, totalLength, closed }) =>
          `${name} creada${closed ? ' (cerrada)' : ''}: Puntos = ${vertexCount}, Longitud = ${totalLength}`,
        undoStart: ({ coords }) => `Deshacer: Punto inicial ${coords}`,
        undoVertex: ({ coords }) => `Deshacer: Último punto. Punto actual: ${coords}`,
        redoStart: ({ coords }) => `Rehacer: Punto inicial ${coords}`,
        redoVertex: ({ coords }) => `Rehacer: Punto restaurado en ${coords}`,
        samePoint: 'El punto coincide con el punto anterior.',
        needStart: 'Marque primero el punto inicial o ingrese coordenadas X,Y.',
        invalidDistance: 'La distancia debe ser mayor a cero.',
        needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
      }
    },
    bezier: {
      id: 'bezier',
      displayName: 'Bézier',
      aliases: ['BEZIER', 'BZ', 'B'],
      ui: { buttonId: 'btnCurveGroup', iconId: 'currentCurveIcon', iconName: 'custom:bezier' },
      prompts: {
        start: 'Especifique punto inicial de la curva',
        next: 'Especifique el siguiente punto (arrastre para definir tiradores)',
        handle: 'Especifique extremo de tirador (X,Y, @dx,dy, @dist<ang o distancia)'
      },
      options: {
        handle: { key: 'T', label: 'Tirador' },
        symmetric: { key: 'S', label: 'Modo=Simétrica' },
        asymmetric: { key: 'S', label: 'Modo=Asimétrica' },
        undo: { key: 'D', label: 'Deshacer' },
        close: { key: 'C', label: 'Cerrar' },
        finish: { key: 'R', label: 'Terminar' }
      },
      logs: {
        created: ({ name, vertexCount, totalLength, closed }) =>
          `${name} Bézier creada${closed ? ' (cerrada)' : ''}: Nodos = ${vertexCount}, Longitud = ${totalLength}`,
        handleSet: ({ coords, length, asymmetric }) =>
          `Tirador (${asymmetric ? 'asimétrico' : 'simétrico'}) fijado: Extremo = (${coords}), Longitud = ${length}`,
        handleModeChanged: ({ asymmetric }) =>
          `Modo de tirador: ${asymmetric ? 'Asimétrico (solo salida)' : 'Simétrico (entrada y salida)'}`,
        handleCancelled: 'Edición de tirador cancelada.',
        undoStart: ({ coords }) => `Deshacer: Punto inicial ${coords}`,
        undoVertex: ({ coords }) => `Deshacer: Último nodo. Punto actual: ${coords}`,
        redoStart: ({ coords }) => `Rehacer: Punto inicial ${coords}`,
        redoVertex: ({ coords }) => `Rehacer: Nodo restaurado en ${coords}`,
        samePoint: 'El punto coincide con el nodo anterior.',
        needStart: 'Marque primero el punto inicial o ingrese coordenadas X,Y.',
        invalidDistance: 'La distancia debe ser mayor a cero.',
        needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
      }
    },
    circle: {
      id: 'circle',
      displayName: 'Círculo',
      aliases: ['CIRCULO', 'C'],
      ui: { buttonId: 'btn-circle-tool' },
      prompts: {
        center: 'Especifique el centro del círculo',
        radius: 'Especifique el radio',
        diameter: 'Especifique el diámetro'
      },
      options: {
        diameter: { key: 'D', label: 'Diámetro' },
        radius: { key: 'R', label: 'Radio' }
      },
      logs: {
        created: ({ name, center, radius }) => `${name} creado: Centro = (${center}), Radio = ${radius}`,
        invalidRadius: 'El radio debe ser mayor a cero.',
        invalidDiameter: 'El diámetro debe ser mayor a cero.',
        needCenter: 'Indique primero el centro del círculo o ingrese coordenadas X,Y.'
      }
    },
    move: {
      id: 'move',
      displayName: 'Mover',
      aliases: ['MOVER', 'M'],
      ui: { buttonId: 'btnMove' },
      prompts: {
        select: 'Seleccione objetos y presione Enter o clic derecho',
        basePoint: 'Especifique punto base',
        destPoint: 'Especifique segundo punto o desplazamiento'
      },
      options: {
        cancel: { key: 'C', label: 'Cancelar' }
      },
      logs: {
        moved: ({ dx, dy, distance }) =>
          `Desplazamiento aplicado: ΔX = ${dx}, ΔY = ${dy}, Distancia = ${distance}`,
        undoBasePoint: 'Deshacer: Punto base reiniciado.',
        samePoint: 'El punto destino coincide con el punto base.',
        needSelection: 'Seleccione al menos un objeto antes de continuar.',
        needBasePoint: 'Especifique primero el punto base (clic o coordenadas X,Y).',
        invalidDistance: 'La distancia debe ser mayor a cero.',
        needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
      }
    },
    trim: {
      id: 'trim',
      displayName: 'Recortar',
      aliases: ['RECORTAR', 'TRIM', 'RR', 'R'],
      ui: { buttonId: 'btnTrim', iconId: 'currentModifyIcon', iconName: 'custom:trim' },
      prompts: {
        select: 'Seleccione entidades límite de corte y presione Enter o clic derecho',
        selectedCount: (count) => `Límites seleccionados: ${count}. Presione Enter o clic derecho para recortar`,
        selectedSummary: (count) => count === 1
          ? '1 entidad límite seleccionada.'
          : `${count} entidades límite seleccionadas.`,
        cut: 'Seleccione o encuadre los tramos a recortar'
      },
      options: {
        undo: { key: 'D', label: 'Deshacer' },
        redo: { key: 'R', label: 'Rehacer' },
        finish: { key: 'T', label: 'Terminar' }
      },
      logs: {
        needBoundaries: 'Seleccione al menos una entidad límite antes de continuar.',
        undone: 'Deshacer: Último recorte revertido.',
        redone: 'Recorte rehecho.'
      }
    },
    extend: {
      id: 'extend',
      displayName: 'Extender',
      aliases: ['EXTENDER', 'EXTEND', 'AL', 'EXT'],
      ui: { buttonId: 'btnExtend', iconId: 'currentModifyIcon', iconName: 'custom:extend' },
      prompts: {
        pick: 'Seleccione el extremo a extender',
        extend: 'Especifique longitud o punto destino'
      },
      options: {
        modeSmooth: { key: 'M', label: 'Modo=Suave' },
        modeLine: { key: 'M', label: 'Modo=Lineal' },
        undo: { key: 'D', label: 'Deshacer' },
        redo: { key: 'R', label: 'Rehacer' }
      },
      logs: {
        picked: ({ name }) => `Entidad seleccionada: ${name}.`,
        modeChanged: ({ modeLabel }) => `Modo de extensión: ${modeLabel}`,
        created: ({ name }) => `Extensión aplicada en ${name}.`,
        undone: 'Deshacer: Última extensión revertida.',
        redone: 'Extensión rehecha.',
        cancelled: 'Extensión cancelada.',
        needTarget: 'Seleccione primero el extremo de una entidad abierta.',
        invalidDistance: 'La distancia debe ser mayor a cero.'
      }
    }
  },
  commands: {
    import: {
      id: 'import',
      displayName: 'Importar',
      aliases: ['IMPORTAR', 'IMP']
    },
    import_image: {
      id: 'import_image',
      displayName: 'Importar imagen',
      aliases: ['IMAGEN', 'IMPORTARIMAGEN', 'IMG']
    },
    import_svg: {
      id: 'import_svg',
      displayName: 'Importar SVG',
      aliases: ['SVG', 'IMPORTARSVG']
    },
    export_svg: {
      id: 'export_svg',
      displayName: 'Exportar SVG',
      aliases: ['EXPORTAR', 'EXPORTARSVG', 'EXP']
    },
    undo: {
      id: 'undo',
      displayName: 'Deshacer',
      aliases: ['DESHACER', 'U'],
      logs: {
        empty: 'No hay acciones para deshacer.'
      }
    },
    redo: {
      id: 'redo',
      displayName: 'Rehacer',
      aliases: ['REHACER'],
      logs: {
        empty: 'No hay acciones para rehacer.'
      }
    },
    clear: {
      id: 'clear',
      displayName: 'Limpiar',
      aliases: ['LIMPIAR'],
      logs: {
        done: 'Lienzo limpiado.'
      }
    },
    hide: {
      id: 'hide',
      displayName: 'Ocultar',
      aliases: ['OCULTAR', 'HIDE', 'OC'],
      logs: {
        done: (count) => (count === 1 ? '1 entidad oculta.' : `${count} entidades ocultas.`)
      }
    },
    show: {
      id: 'show',
      displayName: 'Mostrar',
      aliases: ['MOSTRAR', 'SHOW', 'DESOCULTAR', 'MOS'],
      logs: {
        empty: 'No hay nada para mostrar.',
        done: (count) => (count === 1 ? '1 entidad mostrada.' : `${count} entidades mostradas.`)
      }
    },
    lock: {
      id: 'lock',
      displayName: 'Bloquear',
      aliases: ['BLOQUEAR', 'LOCK', 'BLQ'],
      logs: {
        done: (count) => (count === 1 ? '1 entidad bloqueada.' : `${count} entidades bloqueadas.`)
      }
    },
    unlock: {
      id: 'unlock',
      displayName: 'Desbloquear',
      aliases: ['DESBLOQUEAR', 'UNLOCK', 'DESBLQ'],
      logs: {
        empty: 'No hay nada para desbloquear.',
        done: (count) => (count === 1 ? '1 entidad desbloqueada.' : `${count} entidades desbloqueadas.`)
      }
    }
  },
  system: {
    cancelled: 'Cancelado',
    completed: 'Terminado',
    unknownCommand: (rawText) => `Comando desconocido: "${rawText}"`,
    editModeStarted: ({ summary, append }) =>
      append
        ? `[EDICIÓN] Agregado a edición: ${summary}.`
        : `[EDICIÓN] Modo edición iniciado: ${summary}.`,
    editModeEnded: ({ suffix }) => `[EDICIÓN] Modo edición finalizado${suffix}.`
  }
};

export function getToolCatalogEntry(toolId) {
  return CAD_CATALOG.tools[toolId] || null;
}

export function getCommandCatalogEntry(commandId) {
  return CAD_CATALOG.commands[commandId] || null;
}

export function resolveCatalogEntry(rawText) {
  const key = normalizeCommandKey(rawText);
  if (!key) return null;
  const compactKey = key.replace(/\s+/g, '');

  const matchesEntry = (id, entry) => {
    const normId = normalizeCommandKey(id);
    const normDisplay = normalizeCommandKey(entry.displayName);
    const compactDisplay = normDisplay.replace(/\s+/g, '');
    return (
      normId === key ||
      normDisplay === key ||
      compactDisplay === compactKey ||
      entry.aliases?.includes(key) ||
      entry.aliases?.includes(compactKey)
    );
  };

  for (const [id, entry] of Object.entries(CAD_CATALOG.commands)) {
    if (matchesEntry(id, entry)) {
      return { kind: 'command', id, entry };
    }
  }

  for (const [id, entry] of Object.entries(CAD_CATALOG.tools)) {
    if (matchesEntry(id, entry)) {
      return { kind: 'tool', id, entry };
    }
  }

  return null;
}