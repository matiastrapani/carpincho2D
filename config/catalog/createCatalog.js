/**
 * config/catalog/createCatalog.js - Catálogo de herramientas de creación geométrica
 */

export const CREATE_CATALOG = {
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
  rectangle: {
    id: 'rectangle',
    displayName: 'Rectángulo',
    aliases: ['RECTANGULO', 'REC'],
    ui: { buttonId: 'btnRectGroup', iconName: 'custom:rectangulo' },
    prompts: {
      start: 'Especifique primera esquina del rectángulo',
      corner: 'Especifique esquina opuesta'
    },
    options: {
      undo: { key: 'D', label: 'Deshacer' }
    },
    logs: {
      created: ({ name, width, height }) =>
        `${name} creado: Ancho = ${width}, Alto = ${height}`,
      undoStart: ({ coords }) => `Deshacer: Primera esquina ${coords}`,
      samePoint: 'La esquina opuesta coincide con la esquina inicial.',
      zeroDimension: 'El ancho y el alto deben ser mayores a cero.',
      needStart: 'Marque primero la primera esquina o ingrese coordenadas X,Y.',
      needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
    }
  }
};
