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
      pickPoint: 'Especifique el punto sobre la entidad curva',
      end: 'Especifique punto final de la línea tangente'
    },
    options: {
      nextSolution: { key: 'S', label: 'Siguiente tangente' },
      pointOnCurve: { key: 'P', label: 'Punto en curva' },
      changeEntity: { key: 'E', label: 'Entidad' }
    },
    logs: {
      picked: ({ name }) => `Entidad base: ${name}.`,
      anchorLocked: ({ coords }) => `Punto de tangencia fijado en (${coords}).`,
      invalidPointOnEntity: 'Especifique un punto válido sobre la entidad seleccionada.',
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
  line_mediatrix: {
    id: 'line_mediatrix',
    displayName: 'Mediatriz',
    aliases: ['MEDIATRIZ', 'MED'],
    ui: { buttonId: 'btnLineGroup', iconId: 'currentLineIcon', iconName: 'custom:mediatriz' },
    prompts: {
      start: 'Seleccione segmento o especifique primer punto',
      secondPoint: 'Especifique segundo punto del segmento base',
      length: 'Especifique longitud o punto extremo de la mediatriz'
    },
    options: {
      bothSides: { key: 'A', label: 'Ambos lados' },
      undo: { key: 'D', label: 'Deshacer' }
    },
    logs: {
      segmentPicked: ({ name }) => `Segmento base: ${name}.`,
      created: ({ name, midCoords, length, angle }) =>
        `${name} (mediatriz) creada: Medio = (${midCoords}), Longitud = ${length}, Ángulo = ${angle}°`,
      modeChanged: ({ bothSides }) =>
        `Extensión de mediatriz: ${bothSides ? 'Ambos lados (simétrica)' : 'Un solo lado'}`,
      undoStep: 'Paso anterior deshecho.',
      samePoint: 'Los puntos del segmento base no pueden coincidir.',
      zeroLength: 'La longitud de la mediatriz debe ser mayor a cero.',
      invalidDistance: 'La distancia debe ser mayor a cero.',
      needDirection: 'Mueva el cursor a un lado del segmento para indicar la dirección.'
    }
  },
  line_bisector: {
    id: 'line_bisector',
    displayName: 'Bisectriz',
    aliases: ['BISECTRIZ', 'BIS', 'BISEC'],
    ui: { buttonId: 'btnLineGroup', iconId: 'currentLineIcon', iconName: 'custom:bisectriz' },
    prompts: {
      start: 'Seleccione primera línea o especifique primer punto del ángulo',
      secondLine: 'Seleccione segunda línea para definir el vértice',
      vertex: 'Especifique el vértice del ángulo',
      secondPoint: 'Especifique segundo punto del ángulo',
      length: 'Especifique longitud o punto extremo de la bisectriz'
    },
    options: {
      undo: { key: 'D', label: 'Deshacer' }
    },
    logs: {
      firstLinePicked: ({ name }) => `Primera línea: ${name}.`,
      created: ({ name, vertexCoords, angle, length }) =>
        `${name} (bisectriz) creada: Vértice = (${vertexCoords}), Ángulo dividido = ${angle}°, Longitud = ${length}`,
      undoStep: 'Paso anterior deshecho.',
      sameLine: 'Seleccione una segunda línea diferente de la primera.',
      parallelLines: 'Las líneas son paralelas o colineales; no definen un vértice.',
      invalidLine: 'Seleccione una línea o segmento recto válido.',
      samePoint: 'El punto coincide con el anterior.',
      zeroLength: 'La longitud de la bisectriz debe ser mayor a cero.'
    }
  },
  line_perp: {
    id: 'line_perp',
    displayName: 'Línea perpendicular desde',
    aliases: ['LINEAPERPENDICULAR', 'PERPENDICULARDESDE', 'LPERP'],
    ui: { buttonId: 'btnLineGroup', iconId: 'currentLineIcon', iconName: 'custom:perpendiculardesde' },
    prompts: {
      pick: 'Seleccione la entidad base para la perpendicular',
      pickPoint: 'Especifique el punto sobre la entidad base',
      end: 'Especifique punto final de la línea perpendicular'
    },
    options: {
      nextSolution: { key: 'S', label: 'Siguiente solución' },
      pointOnCurve: { key: 'P', label: 'Punto en curva' },
      changeEntity: { key: 'E', label: 'Entidad' }
    },
    logs: {
      picked: ({ name }) => `Entidad base: ${name}.`,
      anchorLocked: ({ coords }) => `Punto de inicio fijado en (${coords}).`,
      invalidPointOnEntity: 'Especifique un punto válido sobre la entidad seleccionada.',
      created: ({ name, startCoords, length, angle }) =>
        `${name} perpendicular creada: Inicio = (${startCoords}), Longitud = ${length}, Ángulo = ${angle}°`,
      invalidTarget: 'Seleccione una línea, polilínea, círculo o curva válida.',
      noPerpendicular: 'No es posible calcular una perpendicular desde esa ubicación.',
      undoPick: 'Selección de entidad base deshecha.',
      samePoint: 'El punto final coincide con el pie de la perpendicular.',
      needTarget: 'Seleccione primero una entidad en el lienzo.',
      invalidDistance: 'La distancia debe ser mayor a cero.',
      needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
    }
  },
  line_tan: {
    id: 'line_tan',
    displayName: 'Línea tangente a 2 curvas',
    aliases: ['LINEATANGENTE2', 'BITANGENTE', 'LTAN2'],
    ui: { buttonId: 'btnLineGroup', iconId: 'currentLineIcon', iconName: 'custom:lineatangente' },
    prompts: {
      pick: 'Seleccione la primera curva para la línea tangente',
      end: 'Seleccione segunda curva o especifique punto final'
    },
    options: {
      nextSolution: { key: 'S', label: 'Siguiente solución' },
      changeEntity: { key: 'E', label: 'Entidad' }
    },
    logs: {
      picked: ({ name }) => `Primera curva: ${name}.`,
      created: ({ name, startCoords, endCoords, length, angle }) =>
        `${name} tangente creada: Inicio = (${startCoords}), Fin = (${endCoords}), Longitud = ${length}, Ángulo = ${angle}°`,
      invalidTarget: 'Seleccione un círculo, arco, spline o curva válida.',
      noTangent: 'No existe una línea tangente válida entre las geometrías seleccionadas.',
      undoPick: 'Selección de primera curva deshecha.',
      samePoint: 'Los puntos de tangencia coinciden.',
      needTarget: 'Seleccione primero una curva en el lienzo.',
      invalidDistance: 'La distancia debe ser mayor a cero.',
      needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
    }
  },
  bspline: {
    id: 'bspline',
    displayName: 'B-Spline',
    aliases: ['BSPLINE', 'BSP', 'BS'],
    ui: { buttonId: 'btnCurveGroup', iconId: 'currentCurveIcon', iconName: 'custom:b-spline' },
    prompts: {
      start: 'Especifique primer punto de control de la B-Spline',
      next: 'Especifique el siguiente punto de control'
    },
    options: {
      undo: { key: 'D', label: 'Deshacer' },
      close: { key: 'C', label: 'Cerrar' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      created: ({ name, controlPointCount, totalLength, closed }) =>
        `${name} creada${closed ? ' (cerrada)' : ''}: Puntos de control = ${controlPointCount}, Longitud = ${totalLength}`,
      undoStart: ({ coords }) => `Deshacer: Punto inicial ${coords}`,
      undoPoint: ({ coords }) => `Deshacer: Último punto de control. Punto actual: ${coords}`,
      redoStart: ({ coords }) => `Rehacer: Punto inicial ${coords}`,
      redoPoint: ({ coords }) => `Rehacer: Punto de control restaurado en ${coords}`,
      samePoint: 'El punto coincide con el punto de control anterior.',
      needStart: 'Marque primero el punto de control inicial o ingrese coordenadas X,Y.',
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
      finish: { key: 'T', label: 'Terminar' },
      mode: { key: 'M', label: 'Modo' }
    },
    logs: {
      created: ({ name, vertexCount, totalLength, closed }) =>
        `${name} creada${closed ? ' (cerrada)' : ''}: Puntos = ${vertexCount}, Longitud = ${totalLength}`,
      modeChanged: ({ modeLabel }) => `Modo de spline: ${modeLabel}`,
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
    ui: { buttonId: 'btn-circle-tool', iconId: 'currentCircleIcon', iconName: 'custom:circulo' },
    prompts: {
      center: 'Especifique el centro del círculo',
      radius: 'Especifique el radio',
      diameter: 'Especifique el diámetro',
      twoPtStart: 'Especifique primer extremo del diámetro',
      twoPtEnd: 'Especifique segundo extremo del diámetro',
      threePtFirst: 'Especifique primer punto del círculo',
      threePtSecond: 'Especifique segundo punto del círculo',
      threePtThird: 'Especifique tercer punto del círculo'
    },
    options: {
      centerMode: { key: 'C', label: 'Centro' },
      twoPtMode: { key: '2', label: '2Puntos' },
      threePtMode: { key: '3', label: '3Puntos' },
      diameter: { key: 'D', label: 'Diámetro' },
      radius: { key: 'R', label: 'Radio' },
      undo: { key: 'Z', label: 'Deshacer' }
    },
    logs: {
      created: ({ name, center, radius }) => `${name} creado: Centro = (${center}), Radio = ${radius}`,
      modeChanged: ({ modeLabel }) => `Modo de círculo: ${modeLabel}`,
      undoPoint: ({ coords }) => `Deshacer: Punto ${coords}`,
      invalidRadius: 'El radio debe ser mayor a cero.',
      invalidDiameter: 'El diámetro debe ser mayor a cero.',
      samePoint: 'El punto coincide con el punto anterior.',
      collinearPoints: 'Los tres puntos son colineales y no definen un círculo.',
      needCenter: 'Indique primero el centro del círculo o ingrese coordenadas X,Y.',
      needStart: 'Marque primero el punto inicial o ingrese coordenadas X,Y.',
      needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
    }
  },
  circle_2pt: {
    id: 'circle_2pt',
    displayName: 'Círculo por 2 puntos',
    aliases: ['CIRCULO2P', 'CIR2P', 'C2P'],
    ui: { buttonId: 'btn-circle-tool', iconId: 'currentCircleIcon', iconName: 'custom:circulo2p' },
    prompts: {
      twoPtStart: 'Especifique primer extremo del diámetro',
      twoPtEnd: 'Especifique segundo extremo del diámetro'
    }
  },
  circle_3pt: {
    id: 'circle_3pt',
    displayName: 'Círculo por 3 puntos',
    aliases: ['CIRCULO3P', 'CIR3P', 'C3P'],
    ui: { buttonId: 'btn-circle-tool', iconId: 'currentCircleIcon', iconName: 'custom:circulo3p' },
    prompts: {
      threePtFirst: 'Especifique primer punto del círculo',
      threePtSecond: 'Especifique segundo punto del círculo',
      threePtThird: 'Especifique tercer punto del círculo'
    }
  },
  circle_3tan: {
    id: 'circle_3tan',
    displayName: 'Círculo tangente a 3 curvas',
    aliases: ['CIRCULO3TAN', 'CIR3TAN', 'TTT', '3TANGENTES', 'APOLONIO'],
    ui: { buttonId: 'btn-circle-tool', iconId: 'currentCircleIcon', iconName: 'custom:circulo3tang' },
    prompts: {
      firstTangent: 'Seleccione primera entidad tangente',
      secondTangent: 'Seleccione segunda entidad tangente',
      thirdTangent: 'Seleccione tercera entidad tangente',
      selectSolution: 'Haga clic o presione Enter para confirmar (Tab para cambiar solución)'
    },
    options: {
      nextSolution: { key: 'S', label: 'Siguiente solución' },
      undo: { key: 'D', label: 'Deshacer' }
    },
    logs: {
      firstPicked: ({ name }) => `Primera tangente: ${name}.`,
      secondPicked: ({ name }) => `Segunda tangente: ${name}.`,
      thirdPicked: ({ name }) => `Tercera tangente: ${name}.`,
      created: ({ name, center, radius }) => `${name} creado: Centro = (${center}), Radio = ${radius}`,
      undoStep: 'Paso anterior deshecho.',
      invalidTarget: 'Seleccione una línea, polilínea, círculo o curva válida.',
      sameEntity: 'Seleccione una entidad diferente de las anteriores.',
      noSolution: 'No existe un círculo tangente simultáneamente a las tres entidades.'
    }
  },
  circle_ttr: {
    id: 'circle_ttr',
    displayName: 'Círculo tangente, tangente, radio',
    aliases: ['CIRCULOTTR', 'CIRTTR', 'TTR', '2TANGENTESYRADIO'],
    ui: { buttonId: 'btn-circle-tool', iconId: 'currentCircleIcon', iconName: 'custom:circulotangenteradio' },
    prompts: {
      firstTangent: 'Seleccione primera entidad tangente',
      secondTangent: 'Seleccione segunda entidad tangente',
      radius: 'Especifique radio, seleccione 3.ª entidad tangente o haga clic en el lienzo',
      diameter: 'Especifique diámetro, seleccione 3.ª entidad tangente o haga clic en el lienzo'
    },
    options: {
      nextSolution: { key: 'S', label: 'Siguiente solución' },
      minRadius: { key: 'M', label: 'Radio mínimo' },
      maxRadius: { key: 'X', label: 'Radio máximo' },
      diameter: { key: 'D', label: 'Diámetro' },
      radius: { key: 'R', label: 'Radio' },
      undo: { key: 'Z', label: 'Deshacer' }
    },
    logs: {
      firstPicked: ({ name }) => `Primera tangente: ${name}.`,
      secondPicked: ({ name }) => `Segunda tangente: ${name}.`,
      thirdPicked: ({ name }) => `Tercera tangente: ${name}.`,
      created: ({ name, center, radius }) => `${name} creado: Centro = (${center}), Radio = ${radius}`,
      undoStep: 'Paso anterior deshecho.',
      invalidTarget: 'Seleccione una línea, polilínea, círculo o curva válida.',
      sameEntity: 'Seleccione una segunda entidad diferente de la primera.',
      needEntities: 'Seleccione primero las dos entidades tangentes en el lienzo.',
      invalidRadius: 'El radio debe ser mayor a cero.',
      invalidDiameter: 'El diámetro debe ser mayor a cero.',
      noMinRadius: 'No se pudo determinar un radio mínimo entre las entidades seleccionadas.',
      noMaxRadius: 'No se pudo determinar un radio máximo finito entre las entidades seleccionadas.',
      noSolution: ({ radius }) => `No existe un círculo de radio ${radius} tangente a ambas entidades.`
    }
  },
  arc: {
    id: 'arc',
    displayName: 'Arco',
    aliases: ['ARCO', 'ARC', 'A'],
    ui: { buttonId: 'btnArcGroup', iconId: 'currentArcIcon', iconName: 'custom:arco' },
    prompts: {
      center: 'Especifique el centro del arco',
      centerStart: 'Especifique punto inicial del arco',
      centerEnd: 'Especifique punto final del arco',
      threePtFirst: 'Especifique punto inicial del arco',
      threePtSecond: 'Especifique punto final del arco',
      threePtThird: 'Especifique punto sobre el arco',
      semiStart: 'Especifique primer extremo de la semicircunferencia',
      semiEnd: 'Especifique segundo extremo de la semicircunferencia',
      tanStart: 'Especifique punto inicial del arco',
      tanEnd: 'Especifique punto final del arco',
      tanDir: 'Especifique dirección tangente en el inicio'
    },
    options: {
      centerMode: { key: 'C', label: 'Centro' },
      threePtMode: { key: '3', label: '3Puntos' },
      semicircleMode: { key: 'S', label: 'Semicírculo' },
      tangentMode: { key: 'T', label: 'Tangente' },
      flip: { key: 'I', label: 'Invertir' },
      undo: { key: 'D', label: 'Deshacer' }
    },
    logs: {
      created: ({ name, center, radius, angle }) =>
        `${name} creado: Centro = (${center}), Radio = ${radius}, Ángulo = ${angle}°`,
      modeChanged: ({ modeLabel }) => `Modo de arco: ${modeLabel}`,
      undoPoint: ({ coords }) => `Deshacer: Punto ${coords}`,
      samePoint: 'El punto coincide con el punto anterior.',
      collinearPoints: 'Los tres puntos son colineales y no definen un arco.',
      collinearTangent: 'La dirección tangente no puede ser colineal con la cuerda del arco.',
      invalidSweep: 'El barrido angular del arco no puede ser nulo ni de 360°.'
    }
  },
  arc_3pt: {
    id: 'arc_3pt',
    displayName: 'Arco por 3 puntos',
    aliases: ['ARCO3P', 'ARC3P', 'A3P'],
    ui: { buttonId: 'btnArcGroup', iconId: 'currentArcIcon', iconName: 'custom:arco3p' },
    prompts: {
      threePtFirst: 'Especifique punto inicial del arco',
      threePtSecond: 'Especifique punto final del arco',
      threePtThird: 'Especifique punto sobre el arco'
    }
  },
  arc_semicircle: {
    id: 'arc_semicircle',
    displayName: 'Semicircunferencia',
    aliases: ['SEMICIRCULO', 'SEMICIRCUNFERENCIA', 'SEMI'],
    ui: { buttonId: 'btnArcGroup', iconId: 'currentArcIcon', iconName: 'custom:semicirculo' },
    prompts: {
      semiStart: 'Especifique primer extremo de la semicircunferencia',
      semiEnd: 'Especifique segundo extremo de la semicircunferencia'
    }
  },
  arc_tangent: {
    id: 'arc_tangent',
    displayName: 'Arco por tangente',
    aliases: ['ARCOTANGENTE', 'ARCTAN', 'AT'],
    ui: { buttonId: 'btnArcGroup', iconId: 'currentArcIcon', iconName: 'custom:arcotangente' },
    prompts: {
      tanStart: 'Especifique punto inicial del arco',
      tanEnd: 'Especifique punto final del arco',
      tanDir: 'Especifique dirección tangente en el inicio'
    }
  },
  rectangle: {
    id: 'rectangle',
    displayName: 'Rectángulo',
    aliases: ['RECTANGULO', 'REC'],
    ui: { buttonId: 'btnRectGroup', iconId: 'currentRectIcon', iconName: 'custom:rectangulo' },
    prompts: {
      start: 'Especifique primera esquina del rectángulo',
      corner: 'Especifique esquina opuesta',
      center: 'Especifique centro del rectángulo',
      centerCorner: 'Especifique esquina del rectángulo',
      baseStart: 'Especifique primer punto de la base',
      baseEnd: 'Especifique segundo punto de la base',
      heightPoint: 'Especifique altura del rectángulo',
      squareCorner: 'Especifique lado o esquina del cuadrado',
      squareCenterCorner: 'Especifique lado o esquina del cuadrado',
      squareBaseEnd: 'Especifique lado de la base del cuadrado'
    },
    options: {
      corner: { key: 'E', label: 'Esquinas' },
      center: { key: 'C', label: 'Centro' },
      threePt: { key: '3', label: '3Puntos' },
      square: { key: 'Q', label: 'Cuadrado' },
      undo: { key: 'D', label: 'Deshacer' }
    },
    logs: {
      created: ({ name, width, height }) =>
        `${name} creado: Ancho = ${width}, Alto = ${height}`,
      modeChanged: ({ modeLabel }) => `Modo de rectángulo: ${modeLabel}`,
      squareActivated: 'Modo cuadrado activado para esta figura.',
      undoStart: ({ coords }) => `Deshacer: Primera esquina ${coords}`,
      undoCenter: ({ coords }) => `Deshacer: Centro ${coords}`,
      undoBaseStart: ({ coords }) => `Deshacer: Primer punto de base ${coords}`,
      undoBaseEnd: ({ coords }) => `Deshacer: Segundo punto de base ${coords}`,
      samePoint: 'La esquina opuesta coincide con la esquina inicial.',
      sameBasePoint: 'El segundo punto coincide con el inicio de la base.',
      zeroDimension: 'El ancho y el alto deben ser mayores a cero.',
      invalidDistance: 'La distancia debe ser mayor a cero.',
      invalidSide: 'La medida del lado debe ser mayor a cero.',
      needStart: 'Marque primero la primera esquina o ingrese coordenadas X,Y.',
      needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
    }
  },
  rectangle_center: {
    id: 'rectangle_center',
    displayName: 'Rectángulo por centro',
    aliases: ['RECTANGULOCENTRO', 'RECCENTRO', 'RECC'],
    ui: { buttonId: 'btnRectGroup', iconId: 'currentRectIcon', iconName: 'custom:rectangulocentro' },
    prompts: {
      center: 'Especifique centro del rectángulo',
      centerCorner: 'Especifique esquina del rectángulo'
    }
  },
  rectangle_3pt: {
    id: 'rectangle_3pt',
    displayName: 'Rectángulo por 3 puntos',
    aliases: ['RECTANGULO3P', 'REC3P', 'REC3'],
    ui: { buttonId: 'btnRectGroup', iconId: 'currentRectIcon', iconName: 'custom:rectangulo3p' },
    prompts: {
      baseStart: 'Especifique primer punto de la base',
      baseEnd: 'Especifique segundo punto de la base',
      heightPoint: 'Especifique altura del rectángulo'
    }
  },
  ellipse: {
    id: 'ellipse',
    displayName: 'Elipse',
    aliases: ['ELIPSE', 'EL'],
    ui: { buttonId: 'btnEllipseGroup', iconId: 'currentEllipseIcon', iconName: 'custom:elipse' },
    prompts: {
      center: 'Especifique el centro de la elipse',
      centerAxis: 'Especifique el extremo del primer semieje',
      centerSecondAxis: 'Especifique longitud del otro semieje o punto sobre la elipse',
      verticesFirst: 'Especifique primer extremo del eje',
      verticesSecond: 'Especifique segundo extremo del eje',
      verticesPoint: 'Especifique longitud del otro semieje o punto sobre la elipse',
      fociFirst: 'Especifique primer foco de la elipse',
      fociSecond: 'Especifique segundo foco de la elipse',
      fociPoint: 'Especifique un punto sobre la elipse',
      rectFirst: 'Especifique primera esquina del rectángulo envolvente',
      rectSecond: 'Especifique esquina opuesta',
      quadFirst: 'Especifique primer vértice del cuadrilátero',
      quadSecond: 'Especifique segundo vértice del cuadrilátero',
      quadThird: 'Especifique tercer vértice del cuadrilátero',
      quadFourth: 'Especifique cuarto vértice del cuadrilátero'
    },
    options: {
      centerMode: { key: 'C', label: 'Centro' },
      verticesMode: { key: 'V', label: 'Vértices' },
      fociMode: { key: 'F', label: 'Focos' },
      rectMode: { key: 'R', label: 'Rectángulo' },
      quadMode: { key: 'Q', label: 'Cuadrilátero' },
      undo: { key: 'D', label: 'Deshacer' }
    },
    logs: {
      created: ({ name, center, rx, ry }) =>
        `${name} creada: Centro = (${center}), Rx = ${rx}, Ry = ${ry}`,
      modeChanged: ({ modeLabel }) => `Modo de elipse: ${modeLabel}`,
      undoPoint: ({ coords }) => `Deshacer: Punto ${coords}`,
      samePoint: 'El punto coincide con el punto anterior.',
      invalidGeometry: 'Los puntos ingresados no definen una elipse válida.',
      invalidQuad: 'El cuadrilátero debe ser convexo y no degenerado para inscribir una elipse.',
      needStart: 'Marque primero el punto inicial o ingrese coordenadas X,Y.',
      invalidDistance: 'La distancia debe ser mayor a cero.',
      needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.'
    }
  },
  ellipse_vertices: {
    id: 'ellipse_vertices',
    displayName: 'Elipse por vértices',
    aliases: ['ELIPSEVERTICES', 'ELV'],
    ui: { buttonId: 'btnEllipseGroup', iconId: 'currentEllipseIcon', iconName: 'custom:elipseeje' },
    prompts: {
      verticesFirst: 'Especifique primer extremo del eje',
      verticesSecond: 'Especifique segundo extremo del eje',
      verticesPoint: 'Especifique longitud del otro semieje o punto sobre la elipse'
    }
  },
  ellipse_foci: {
    id: 'ellipse_foci',
    displayName: 'Elipse por focos',
    aliases: ['ELIPSEFOCOS', 'ELF'],
    ui: { buttonId: 'btnEllipseGroup', iconId: 'currentEllipseIcon', iconName: 'custom:elipsefocos' },
    prompts: {
      fociFirst: 'Especifique primer foco de la elipse',
      fociSecond: 'Especifique segundo foco de la elipse',
      fociPoint: 'Especifique un punto sobre la elipse'
    }
  },
  ellipse_quad: {
    id: 'ellipse_quad',
    displayName: 'Elipse en cuadrilátero',
    aliases: ['ELIPSECUADRILATERO', 'ELQ'],
    ui: { buttonId: 'btnEllipseGroup', iconId: 'currentEllipseIcon', iconName: 'custom:elipsecuadrilatero' },
    prompts: {
      quadFirst: 'Especifique primer vértice del cuadrilátero',
      quadSecond: 'Especifique segundo vértice del cuadrilátero',
      quadThird: 'Especifique tercer vértice del cuadrilátero',
      quadFourth: 'Especifique cuarto vértice del cuadrilátero'
    }
  },
  ellipse_rect: {
    id: 'ellipse_rect',
    displayName: 'Elipse en rectángulo',
    aliases: ['ELIPSERECTANGULO', 'ELR'],
    ui: { buttonId: 'btnEllipseGroup', iconId: 'currentEllipseIcon', iconName: 'custom:elipserectangulo' },
    prompts: {
      rectFirst: 'Especifique primera esquina del rectángulo envolvente',
      rectSecond: 'Especifique esquina opuesta'
    }
  }
};
