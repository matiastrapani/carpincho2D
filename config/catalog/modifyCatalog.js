/**
 * config/catalog/modifyCatalog.js - Catálogo de herramientas de transformación y modificación
 */

export const MODIFY_CATALOG = {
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
  copy: {
    id: 'copy',
    displayName: 'Copiar',
    aliases: ['COPIAR', 'COPY', 'CP', 'CO'],
    ui: { buttonId: 'btnCopy' },
    prompts: {
      select: 'Seleccione objetos y presione Enter o clic derecho',
      basePoint: 'Especifique punto base',
      destPoint: 'Especifique segundo punto o desplazamiento'
    },
    options: {
      undo: { key: 'D', label: 'Deshacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      copied: ({ count, dx, dy, distance }) =>
        `${count === 1 ? '1 copia creada' : `${count} copias creadas`}: ΔX = ${dx}, ΔY = ${dy}, Distancia = ${distance}`,
      undoCopy: 'Deshacer: Última copia revertida.',
      undoBasePoint: 'Deshacer: Punto base reiniciado.',
      samePoint: 'El punto destino coincide con el punto base.',
      needSelection: 'Seleccione al menos un objeto antes de continuar.',
      needBasePoint: 'Especifique primero el punto base (clic o coordenadas X,Y).',
      invalidDistance: 'La distancia debe ser mayor a cero.',
      needDirection: 'Mueva el cursor sobre el lienzo para indicar la dirección.',
      onlyLooseSubElements: 'No es posible copiar nodos o tiradores sueltos; seleccione entidades o segmentos.',
      ignoredLooseSubElements: ({ count }) =>
        count === 1
          ? '1 nodo o tirador suelto ignorado en la copia.'
          : `${count} nodos o tiradores sueltos ignorados en la copia.`
    }
  },
  rotate: {
    id: 'rotate',
    displayName: 'Rotar',
    aliases: ['ROTAR', 'GIRAR', 'ROTATE', 'RO', 'GI'],
    ui: { buttonId: 'btnRotate' },
    prompts: {
      select: 'Seleccione objetos y presione Enter o clic derecho',
      basePoint: 'Especifique centro de rotación',
      refPoint: 'Especifique punto de referencia o ángulo de rotación',
      destPoint: 'Especifique segundo punto de rotación'
    },
    options: {
      copyOn: { key: 'C', label: 'Copiar=Sí' },
      copyOff: { key: 'C', label: 'Copiar=No' },
      undo: { key: 'D', label: 'Deshacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      rotated: ({ count, angle, copied }) =>
        `${copied ? 'Copia rotada' : 'Rotación aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): Ángulo = ${angle}°`,
      copyModeChanged: ({ enabled }) =>
        `Modo copiar en rotación: ${enabled ? 'Activado' : 'Desactivado'}`,
      undoCopy: 'Deshacer: Última copia rotada revertida.',
      undoBasePoint: 'Deshacer: Centro de rotación reiniciado.',
      undoRefPoint: 'Deshacer: Punto de referencia reiniciado.',
      samePoint: 'El punto coincide con el centro de rotación.',
      zeroAngle: 'El ángulo de rotación debe ser distinto de cero.',
      needSelection: 'Seleccione al menos un objeto antes de continuar.',
      needBasePoint: 'Especifique primero el centro de rotación (clic o coordenadas X,Y).',
      onlyLooseSubElements: 'No es posible copiar nodos o tiradores sueltos en rotación; seleccione entidades o segmentos.',
      ignoredLooseSubElements: ({ count }) =>
        count === 1
          ? '1 nodo o tirador suelto ignorado en la copia rotada.'
          : `${count} nodos o tiradores sueltos ignorados en la copia rotada.`
    }
  },
  mirror: {
    id: 'mirror',
    displayName: 'Simetría',
    aliases: ['SIMETRIA', 'MIRROR', 'MI', 'SIM'],
    ui: { buttonId: 'btnMirror', iconId: 'currentMirrorIcon', iconName: 'custom:simetria' },
    prompts: {
      select: 'Seleccione objetos y presione Enter o clic derecho',
      axisStart: 'Especifique primer punto del eje de simetría',
      axisEnd: 'Especifique segundo punto del eje de simetría'
    },
    options: {
      modeAxial: { key: 'M', label: 'Modo=Axial' },
      modeCentral: { key: 'M', label: 'Modo=Central' },
      copyOn: { key: 'C', label: 'Copiar=Sí' },
      copyOff: { key: 'C', label: 'Copiar=No' },
      undo: { key: 'D', label: 'Deshacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      modeChanged: ({ label }) => `Modo de simetría: ${label}`,
      mirrored: ({ count, copied, central = false }) =>
        `${copied ? 'Copia simétrica' : 'Simetría aplicada'} ${central ? '(central)' : '(axial)'} (${count === 1 ? '1 entidad' : `${count} entidades`})`,
      copyModeChanged: ({ enabled }) =>
        `Modo copiar en simetría: ${enabled ? 'Activado' : 'Desactivado'}`,
      undoCopy: 'Deshacer: Última copia simétrica revertida.',
      undoAxisStart: 'Deshacer: Primer punto del eje reiniciado.',
      samePoint: 'El segundo punto coincide con el primer punto del eje.',
      needSelection: 'Seleccione al menos un objeto antes de continuar.',
      needAxisStart: 'Especifique primero el inicio del eje de simetría (clic o coordenadas X,Y).',
      needCenter: 'Especifique el punto de simetría central (clic o coordenadas X,Y).',
      onlyLooseSubElements: 'No es posible copiar nodos o tiradores sueltos en simetría; seleccione entidades o segmentos.',
      ignoredLooseSubElements: ({ count }) =>
        count === 1
          ? '1 nodo o tirador suelto ignorado en la copia simétrica.'
          : `${count} nodos o tiradores sueltos ignorados en la copia simétrica.`
    }
  },
  mirror_central: {
    id: 'mirror_central',
    displayName: 'Simetría central',
    aliases: ['SIMETRIACENTRAL', 'MIRRORCENTRAL', 'SIMC', 'MC'],
    ui: { buttonId: 'btnMirror', iconId: 'currentMirrorIcon', iconName: 'custom:simetriacentral' },
    prompts: {
      select: 'Seleccione objetos y presione Enter o clic derecho',
      centerPoint: 'Especifique punto de simetría central'
    },
    options: {
      modeAxial: { key: 'M', label: 'Modo=Axial' },
      modeCentral: { key: 'M', label: 'Modo=Central' },
      copyOn: { key: 'C', label: 'Copiar=Sí' },
      copyOff: { key: 'C', label: 'Copiar=No' },
      undo: { key: 'D', label: 'Deshacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      modeChanged: ({ label }) => `Modo de simetría: ${label}`,
      mirrored: ({ count, copied }) =>
        `${copied ? 'Copia simétrica' : 'Simetría aplicada'} (central) (${count === 1 ? '1 entidad' : `${count} entidades`})`,
      copyModeChanged: ({ enabled }) =>
        `Modo copiar en simetría: ${enabled ? 'Activado' : 'Desactivado'}`
    }
  },
  scale: {
    id: 'scale',
    displayName: 'Escala uniforme',
    aliases: ['ESCALAR', 'SCALE', 'SC', 'ESC'],
    ui: { buttonId: 'btnScale', iconId: 'currentScaleIcon', iconName: 'custom:escalar' },
    prompts: {
      select: 'Seleccione objetos y presione Enter o clic derecho',
      basePoint: 'Especifique punto base de escala',
      refPoint: 'Especifique punto de referencia o factor de escala',
      destPoint: 'Especifique segundo punto de referencia o nueva longitud'
    },
    options: {
      copyOn: { key: 'C', label: 'Copiar=Sí' },
      copyOff: { key: 'C', label: 'Copiar=No' },
      undo: { key: 'D', label: 'Deshacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      scaled: ({ count, factor, copied }) =>
        `${copied ? 'Copia escalada' : 'Escala aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): Factor = ${factor}x`,
      copyModeChanged: ({ enabled }) =>
        `Modo copiar en escala: ${enabled ? 'Activado' : 'Desactivado'}`,
      undoCopy: 'Deshacer: Última copia escalada revertida.',
      undoBasePoint: 'Deshacer: Punto base reiniciado.',
      undoRefPoint: 'Deshacer: Punto de referencia reiniciado.',
      samePoint: 'El punto coincide con el punto base.',
      zeroFactor: 'El factor de escala debe ser distinto de cero.',
      needSelection: 'Seleccione al menos un objeto antes de continuar.',
      needBasePoint: 'Especifique primero el punto base de escala (clic o coordenadas X,Y).',
      onlyLooseSubElements: 'No es posible copiar nodos o tiradores sueltos en escala; seleccione entidades o segmentos.',
      ignoredLooseSubElements: ({ count }) =>
        count === 1
          ? '1 nodo o tirador suelto ignorado en la copia escalada.'
          : `${count} nodos o tiradores sueltos ignorados en la copia escalada.`
    }
  },
  scale_1d: {
    id: 'scale_1d',
    displayName: 'Escala 1D',
    aliases: ['ESCALA1D', 'SCALE1D', 'SC1', 'ESC1'],
    ui: { buttonId: 'btnScale', iconId: 'currentScaleIcon', iconName: 'custom:escalar1D' },
    prompts: {
      select: 'Seleccione objetos y presione Enter o clic derecho',
      basePoint: 'Especifique punto base de escala 1D',
      refPoint: 'Especifique punto de referencia o factor de escala 1D',
      directionPoint: 'Especifique dirección para aplicar escala 1D',
      destPoint: 'Especifique segundo punto de referencia o nueva longitud'
    },
    options: {
      copyOn: { key: 'C', label: 'Copiar=Sí' },
      copyOff: { key: 'C', label: 'Copiar=No' },
      undo: { key: 'D', label: 'Deshacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      scaled: ({ count, factor, copied }) =>
        `${copied ? 'Copia escalada 1D' : 'Escala 1D aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): Factor = ${factor}x`,
      copyModeChanged: ({ enabled }) =>
        `Modo copiar en escala 1D: ${enabled ? 'Activado' : 'Desactivado'}`,
      undoCopy: 'Deshacer: Última copia escalada 1D revertida.',
      undoBasePoint: 'Deshacer: Punto base reiniciado.',
      undoRefPoint: 'Deshacer: Eje de referencia reiniciado.',
      samePoint: 'El punto coincide con el punto base.',
      zeroFactor: 'El factor de escala 1D debe ser distinto de cero.',
      needSelection: 'Seleccione al menos un objeto antes de continuar.',
      needBasePoint: 'Especifique primero el punto base de escala 1D (clic o coordenadas X,Y).',
      onlyLooseSubElements: 'No es posible copiar nodos o tiradores sueltos en escala 1D; seleccione entidades o segmentos.',
      ignoredLooseSubElements: ({ count }) =>
        count === 1
          ? '1 nodo o tirador suelto ignorado en la copia escalada 1D.'
          : `${count} nodos o tiradores sueltos ignorados en la copia escalada 1D.`
    }
  },
  scale_nu: {
    id: 'scale_nu',
    displayName: 'Escala no uniforme',
    aliases: ['ESCALANU', 'SCALENU', 'SCNU', 'ESCNU'],
    ui: { buttonId: 'btnScale', iconId: 'currentScaleIcon', iconName: 'custom:escalarNu' },
    prompts: {
      select: 'Seleccione objetos y presione Enter o clic derecho',
      basePoint: 'Especifique punto base de escala no uniforme',
      ref1: 'Especifique primer punto de referencia o factor de escala 1',
      direction1: 'Especifique dirección del primer eje de escala',
      dest1: 'Especifique segundo punto de referencia 1 o nueva longitud',
      ref2: 'Especifique primer punto de referencia perpendicular o factor de escala 2',
      dest2: 'Especifique segundo punto de referencia 2 o nueva longitud perpendicular'
    },
    options: {
      copyOn: { key: 'C', label: 'Copiar=Sí' },
      copyOff: { key: 'C', label: 'Copiar=No' },
      undo: { key: 'D', label: 'Deshacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      scaled: ({ count, factor1, factor2, copied }) =>
        `${copied ? 'Copia escalada NU' : 'Escala no uniforme aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): X = ${factor1}x, Y = ${factor2}x`,
      copyModeChanged: ({ enabled }) =>
        `Modo copiar en escala no uniforme: ${enabled ? 'Activado' : 'Desactivado'}`,
      undoCopy: 'Deshacer: Última copia escalada no uniforme revertida.',
      undoBasePoint: 'Deshacer: Punto base reiniciado.',
      undoRef1: 'Deshacer: Primer eje de referencia reiniciado.',
      undoAxis1: 'Deshacer: Factor del primer eje reiniciado.',
      undoRef2: 'Deshacer: Segundo punto de referencia perpendicular reiniciado.',
      samePoint: 'El punto coincide con el punto base.',
      zeroPerpRef: 'El punto de referencia debe tener distancia perpendicular distinta de cero.',
      zeroFactor: 'Los factores de escala deben ser distintos de cero.',
      needSelection: 'Seleccione al menos un objeto antes de continuar.',
      needBasePoint: 'Especifique primero el punto base de escala no uniforme (clic o coordenadas X,Y).',
      onlyLooseSubElements: 'No es posible copiar nodos o tiradores sueltos en escala no uniforme; seleccione entidades o segmentos.',
      ignoredLooseSubElements: ({ count }) =>
        count === 1
          ? '1 nodo o tirador suelto ignorado en la copia escalada no uniforme.'
          : `${count} nodos o tiradores sueltos ignorados en la copia escalada no uniforme.`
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
      cut: 'Seleccione o encuadre los tramos a recortar (Shift: extender)'
    },
    options: {
      all: { key: 'A', label: 'Todos' },
      undo: { key: 'D', label: 'Deshacer' },
      redo: { key: 'R', label: 'Rehacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      needBoundaries: 'Seleccione al menos una entidad límite antes de continuar.',
      allBoundariesSelected: (count) => `${count} entidades límite seleccionadas (todas las visibles).`,
      undone: 'Deshacer: Último recorte revertido.',
      redone: 'Recorte rehecho.'
    }
  },
  split: {
    id: 'split',
    displayName: 'Partir',
    aliases: ['PARTIR', 'SPLIT'],
    ui: { buttonId: 'btnSplit', iconId: 'currentModifyIcon', iconName: 'custom:partir' },
    prompts: {
      select: 'Seleccione entidades límite de corte y presione Enter o clic derecho',
      selectedCount: (count) => `Límites seleccionados: ${count}. Presione Enter o clic derecho para partir`,
      selectedSummary: (count) => count === 1
        ? '1 entidad límite seleccionada.'
        : `${count} entidades límite seleccionadas.`,
      cut: 'Seleccione o encuadre las entidades a partir',
      selectPointTarget: 'Seleccione la entidad a partir',
      pickSplitPoint: 'Especifique puntos de corte sobre la entidad y presione Enter o clic derecho'
    },
    options: {
      modeObjects: { key: 'M', label: 'Modo=Objetos' },
      modePoint: { key: 'M', label: 'Modo=Punto' },
      undo: { key: 'D', label: 'Deshacer' },
      redo: { key: 'R', label: 'Rehacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      modeChanged: ({ modeLabel }) => `Modo de partición: ${modeLabel}.`,
      needPointTarget: 'Seleccione primero una entidad para partir por punto.',
      needSplitPoints: 'Marque al menos un punto de corte (o dos puntos en una figura cerrada).',
      duplicateSplitPoint: 'Ya existe un punto de corte marcado en esa posición.',
      invalidSplitPoint: 'El punto debe ubicarse sobre el interior de la entidad (no en sus extremos).',
      needBoundaries: 'Seleccione al menos una entidad límite antes de continuar.',
      allBoundariesSelected: (count) => `${count} entidades límite seleccionadas (todas las visibles).`,
      undone: 'Deshacer: Última partición revertida.',
      redone: 'Partición rehecha.'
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
  },
  offset: {
    id: 'offset',
    displayName: 'Desfasar',
    aliases: ['DESFASAR', 'OFFSET', 'DF', 'O'],
    ui: { buttonId: 'btnOffset', iconId: 'currentModifyIcon', iconName: 'custom:offset' },
    prompts: {
      select: (dist) => dist
        ? `Seleccione entidad a desfasar <${dist}>`
        : 'Seleccione entidad a desfasar',
      throughOrDistance: (dist) => dist
        ? `Especifique punto a través o distancia <${dist}> (clic der. repite)`
        : 'Especifique punto a través o distancia',
      distanceInput: (dist) => dist
        ? `Especifique distancia de desfase <${dist}>`
        : 'Especifique distancia de desfase',
      side: (dist) => `Especifique lado a desfasar (D = ${dist}) o ingrese nueva distancia`,
      distancePoint1: 'Especifique primer punto para medir la distancia de desfase',
      distancePoint2: 'Especifique segundo punto para medir la distancia de desfase'
    },
    options: {
      modeThrough: { key: 'M', label: 'Modo=PuntoATravés' },
      modeDistance: { key: 'M', label: 'Modo=Distancia' },
      distanceByPoints: { key: 'D', aliases: ['DISTANCIA', 'DIST', 'D'], label: 'Distancia' },
      eraseOn: { key: 'B', label: 'BorrarOriginal=Sí' },
      eraseOff: { key: 'B', label: 'BorrarOriginal=No' },
      joinMiter: { key: 'A', label: 'Unión=Aguda' },
      joinRound: { key: 'A', label: 'Unión=Redonda' },
      undo: { key: 'Z', label: 'Deshacer' },
      redo: { key: 'Y', label: 'Rehacer' },
      finish: { key: 'T', label: 'Terminar' }
    },
    logs: {
      created: ({ name, distance }) =>
        `Desfase creado (${name}): Distancia = ${distance}`,
      modeChanged: ({ label }) => `Modo de desfase: ${label}`,
      distanceSet: ({ distance }) =>
        `Distancia de desfase: ${distance}`,
      throughMode: 'Modo de desfase: Punto a través.',
      eraseModeChanged: ({ enabled }) =>
        `Borrar entidad original en desfase: ${enabled ? 'Sí' : 'No'}`,
      joinModeChanged: ({ label }) =>
        `Tipo de unión en esquinas: ${label}`,
      undone: 'Deshacer: Último desfase revertido.',
      redone: 'Desfase rehecho.',
      cancelled: 'Desfase cancelado.',
      distanceMeasureCancelled: 'Medición de distancia cancelada.',
      invalidDistance: 'La distancia de desfase debe ser mayor a cero.',
      invalidOffset: 'No es posible desfasar la entidad a esa distancia (geometría colapsada).',
      unsupportedEntity: 'La entidad seleccionada no soporta desfase.'
    }
  },
  connect: {
    id: 'connect',
    displayName: 'Conectar',
    aliases: ['CONECTAR', 'CONNECT', 'CN', 'CON'],
    ui: { buttonId: 'btnConnect' },
    prompts: {
      first: 'Seleccione la primera entidad a conectar',
      second: 'Seleccione la segunda entidad a conectar'
    },
    options: {
      extendOn: { key: 'E', aliases: ['EXTENDER', 'EXT', 'E'], label: 'Extender=Sí' },
      extendOff: { key: 'E', aliases: ['EXTENDER', 'EXT', 'E'], label: 'Extender=No' },
      trimOn: { key: 'R', aliases: ['RECORTAR', 'REC', 'TRIM', 'R'], label: 'Recortar=Sí' },
      trimOff: { key: 'R', aliases: ['RECORTAR', 'REC', 'TRIM', 'R'], label: 'Recortar=No' },
      showSolutionsOn: { key: 'M', aliases: ['MOSTRARSOLUCIONES', 'SOLUCIONES', 'MOSTRAR', 'M'], label: 'MostrarSoluciones=Sí' },
      showSolutionsOff: { key: 'M', aliases: ['MOSTRARSOLUCIONES', 'SOLUCIONES', 'MOSTRAR', 'M'], label: 'MostrarSoluciones=No' },
      nextSolution: { key: 'Siguiente', aliases: ['SIGUIENTE', 'SIG', 'NEXT', 'S'], label: 'Siguiente' }
    },
    logs: {
      connected: ({ nameA, nameB }) => `Entidades conectadas: ${nameA} y ${nameB}.`,
      extendModeChanged: ({ enabled }) => `Extender en conectar: ${enabled ? 'Sí' : 'No'}.`,
      trimModeChanged: ({ enabled }) => `Recortar en conectar: ${enabled ? 'Sí' : 'No'}.`,
      showSolutionsChanged: ({ enabled }) => `Mostrar soluciones alternativas: ${enabled ? 'Sí' : 'No'}.`,
      invalidEntity: 'La entidad seleccionada no es válida para conectar.',
      sameEntity: 'Debe seleccionar dos entidades diferentes.',
      bothClosed: 'No es posible conectar dos figuras cerradas.',
      noIntersection: 'Las entidades no se cruzan al extenderlas.',
      operationDisabled: 'No es posible conectar con las opciones actuales de extender/recortar.',
      cancelled: 'Conexión cancelada.'
    }
  },
  chamfer: {
    id: 'chamfer',
    displayName: 'Chanfle',
    aliases: ['CHANFLE', 'CHAMFER', 'CHA', 'CH'],
    ui: { buttonId: 'btnFillet', iconId: 'currentFilletIcon', iconName: 'custom:chamfer' },
    prompts: {
      first: (modeInfo) => modeInfo
        ? `Seleccione la primera entidad [${modeInfo}]`
        : 'Seleccione la primera entidad para el chanfle',
      second: (modeInfo) => modeInfo
        ? `Seleccione la segunda entidad [${modeInfo}]`
        : 'Seleccione la segunda entidad para el chanfle',
      distance: (dist) => dist
        ? `Especifique distancia de chanfle <${dist}> (clic izq: cursor, clic der: por defecto)`
        : 'Especifique distancia de chanfle o posicione con el cursor',
      distance1: 'Especifique primera distancia D1',
      distance2: 'Especifique segunda distancia D2',
      angleDist: 'Especifique distancia D',
      angle: 'Especifique ángulo A',
      width: (w) => w
        ? `Especifique ancho (largo) de chanfle <${w}> (clic izq: cursor, clic der: por defecto)`
        : 'Especifique ancho (largo) de chanfle o posicione con el cursor'
    },
    options: {
      modeSymmetric: { key: 'D', aliases: ['DISTANCIA', 'DIST', 'SIMETRICO', 'D'], label: 'Distancia' },
      modeTwoDistances: { key: '2', aliases: ['DOSDISTANCIAS', 'DISTANCIAS', 'D1D2', '2'], label: '2Distancias' },
      modeAngle: { key: 'A', aliases: ['ANGULO', 'ANGLE', 'ANG', 'A'], label: 'Ángulo' },
      modeWidth: { key: 'L', aliases: ['ANCHO', 'LARGO', 'WIDTH', 'W', 'L'], label: 'Ancho' },
      trimOn: { key: 'R', aliases: ['RECORTAR', 'REC', 'TRIM', 'R'], label: 'Recortar=Sí' },
      trimOff: { key: 'R', aliases: ['RECORTAR', 'REC', 'TRIM', 'R'], label: 'Recortar=No' },
      extendOn: { key: 'E', aliases: ['EXTENDER', 'EXT', 'E'], label: 'Extender=Sí' },
      extendOff: { key: 'E', aliases: ['EXTENDER', 'EXT', 'E'], label: 'Extender=No' },
      nextSolution: { key: 'S', aliases: ['SIGUIENTE', 'SIG', 'NEXT', 'S'], label: 'Siguiente' }
    },
    logs: {
      created: ({ nameA, nameB, summary }) => `Chanfle aplicado entre ${nameA} y ${nameB} (${summary}).`,
      modeChanged: ({ label }) => `Modo de chanfle: ${label}.`,
      trimModeChanged: ({ enabled }) => `Recortar en chanfle: ${enabled ? 'Sí' : 'No'}.`,
      extendModeChanged: ({ enabled }) => `Extender en chanfle: ${enabled ? 'Sí' : 'No'}.`,
      distanceSet: ({ distance }) => `Distancia de chanfle fijada: ${distance}.`,
      angleDistSet: ({ distance }) => `Distancia D fijada: ${distance}.`,
      distance1Set: ({ distance }) => `Primera distancia D1 fijada: ${distance}.`,
      distance2Set: ({ distance }) => `Segunda distancia D2 fijada: ${distance}.`,
      angleSet: ({ angle }) => `Ángulo A fijado: ${angle}°.`,
      widthSet: ({ width }) => `Ancho de chanfle fijado: ${width}.`,
      invalidEntity: 'La entidad seleccionada no es válida para chanfle.',
      sameEntity: 'Debe seleccionar dos entidades diferentes.',
      bothClosed: 'No es posible aplicar chanfle entre dos figuras cerradas.',
      noIntersection: 'Las entidades no se cruzan al extenderlas.',
      invalidDistance: 'La distancia de chanfle debe ser mayor a cero.',
      invalidAngle: 'El ángulo de chanfle debe ser mayor a 0° y menor a 180°.',
      invalidWidth: 'El ancho de chanfle debe ser mayor a cero.',
      operationDisabled: 'Con Recortar=No y Extender=No el chanfle requiere una distancia mayor a cero.',
      noDefault: 'No hay una distancia de chanfle por defecto guardada todavía.',
      cancelled: 'Chanfle cancelado.'
    }
  },
  join: {
    id: 'join',
    displayName: 'Unir',
    aliases: ['UNIR', 'JOIN', 'J'],
    ui: { buttonId: 'btnJoin' },
    prompts: {
      select: 'Seleccione curvas o tramos abiertos a unir y presione Enter o clic derecho',
      selectedCount: (count) => `Tramos seleccionados: ${count}. Presione Enter o clic derecho para unir`
    },
    logs: {
      joined: ({ sourceCount, openCount = 0, closedCount = 0, unjoinedCount = 0 }) => {
        const srcText = sourceCount === 1 ? '1 entidad' : `${sourceCount} entidades`;
        const stateParts = [];
        if (closedCount > 0) {
          stateParts.push(closedCount === 1 ? '1 cerrada' : `${closedCount} cerradas`);
        }
        if (openCount > 0) {
          stateParts.push(openCount === 1 ? '1 abierta' : `${openCount} abiertas`);
        }
        const resText = stateParts.join(' y ');
        const unjoinedText = unjoinedCount > 0
          ? ` y ${unjoinedCount === 1 ? '1 entidad sin unir' : `${unjoinedCount} entidades sin unir`}`
          : '';
        return `${srcText} unidas en ${resText}${unjoinedText}.`;
      },
      needAtLeastTwo: 'Seleccione al menos dos entidades abiertas para unir.',
      noConnectedEndpoints: 'Ninguno de los tramos seleccionados comparte extremos coincidentes.',
      cancelled: 'Unión cancelada.'
    }
  },
  explode: {
    id: 'explode',
    displayName: 'Explotar',
    aliases: ['EXPLOTAR', 'EXPLODE', 'X'],
    ui: { buttonId: 'btnExplode' },
    prompts: {
      select: 'Seleccione policurvas, polilíneas o rectángulos a explotar y presione Enter o clic derecho',
      selectedCount: (count) => `Objetos seleccionados: ${count}. Presione Enter o clic derecho para explotar`
    },
    logs: {
      done: ({ sourceCount, resultCount }) => {
        const srcText = sourceCount === 1 ? '1 entidad' : `${sourceCount} entidades`;
        const resText = resultCount === 1 ? '1 entidad' : `${resultCount} entidades`;
        return `Se explotaron ${srcText} en ${resText}.`;
      },
      needSelection: 'Seleccione al menos una policurva, polilínea o rectángulo para explotar.',
      nothingExploded: 'Las entidades seleccionadas no se pueden descomponer.',
      cancelled: 'Operación explotar cancelada.'
    }
  },
  convert_bezier: {
    id: 'convert_bezier',
    displayName: 'Convertir a Bézier',
    aliases: ['CONVERTIR', 'CONVERT', 'BEZIERCONVERT', 'CV'],
    ui: { buttonId: 'btnExplode' },
    prompts: {
      select: 'Seleccione entidades a convertir en curvas Bézier libres y presione Enter o clic derecho',
      selectedCount: (count) => `Objetos seleccionados: ${count}. Presione Enter o clic derecho para convertir`
    },
    logs: {
      done: ({ sourceCount, resultCount }) =>
        `Convertidas ${sourceCount} ${sourceCount === 1 ? 'entidad' : 'entidades'} a ${resultCount === 1 ? 'curva Bézier libre' : `${resultCount} curvas Bézier libres`}.`,
      needSelection: 'Seleccione al menos una entidad válida para convertir.',
      nothingExploded: 'No fue posible convertir las entidades seleccionadas.',
      cancelled: 'Conversión cancelada.'
    }
  },
  blend: {
    id: 'blend',
    displayName: 'Empalmar',
    aliases: ['EMPALMAR', 'BLEND', 'BLENDCRV', 'BL'],
    ui: { buttonId: 'btnFillet', iconId: 'currentFilletIcon', iconName: 'custom:blend' },
    prompts: {
      first: 'Seleccione la primera entidad a empalmar',
      second: 'Seleccione la segunda entidad a empalmar',
      confirm: 'Ajuste opciones o confirme el empalme (clic izq, Enter o clic der)',
      tension: (val) => `Especifique tensión <${val}>`
    },
    options: {
      c0: { key: 'C0', aliases: ['C0', 'G0'], label: 'C0' },
      c1: { key: 'C1', aliases: ['C1', 'G1'], label: 'C1' },
      c2: { key: 'C2', aliases: ['C2', 'G2'], label: 'C2' },
      tension: { key: 'T', aliases: ['T', 'TENSION', 'TENSIÓN'], label: 'Tensión' }
    },
    logs: {
      created: ({ nameA, nameB, mode }) => `Empalme ${mode.toUpperCase()} creado entre ${nameA} y ${nameB}.`,
      modeChanged: ({ mode }) => `Continuidad de empalme: ${mode.toUpperCase()}.`,
      tensionChanged: ({ value }) => `Tensión de empalme: ${value.toFixed(2)}.`,
      invalidTension: 'La tensión debe ser un número mayor a 0 (ej. 0.5, 1, 1.5).',
      invalidEntity: 'La entidad seleccionada no es válida para empalmar (debe ser abierta).',
      sameEntity: 'Debe seleccionar dos entidades diferentes.',
      cancelled: 'Empalme cancelado.'
    }
  }
};
