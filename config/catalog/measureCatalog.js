/**
 * config/catalog/measureCatalog.js - Catálogo de herramientas de consulta y medición
 */

export const MEASURE_CATALOG = {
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
  measure_angle: {
    id: 'measure_angle',
    displayName: 'Medir ángulo',
    aliases: ['MEDIRANGULO', 'ANGULO', 'ANG'],
    ui: { buttonId: 'btnDistance', iconId: 'currentMeasureIcon', iconName: 'custom:anguloid' },
    prompts: {
      start: 'Seleccione una línea o especifique primer punto del ángulo',
      secondLine: 'Seleccione la segunda línea',
      vertex: 'Especifique vértice (intersección) del ángulo',
      secondPoint: 'Especifique segundo punto del ángulo'
    },
    logs: {
      firstLinePicked: ({ name }) => `Primera línea seleccionada: ${name}.`,
      measured: ({ angle, supplementary }) =>
        `Ángulo = ${angle}°, Suplementario = ${supplementary}°`,
      samePoint: 'El punto coincide con el punto anterior.',
      sameLine: 'Seleccione una línea distinta a la primera.',
      parallelLines: 'Las líneas son paralelas; no forman un ángulo único.',
      invalidLine: 'Seleccione una entidad línea o segmento recto válido.',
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
  }
};
