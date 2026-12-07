# Visión y Hoja de Ruta — Expansión de Entidades Geométricas

## 1. Propósito y enfoque general
El objetivo de esta etapa es incorporar nuevas entidades geométricas al CAD —**rectángulo**, **circunferencia** (consolidación y *completar circunferencia*), **arco de circunferencia**, **arco de parábola**, **B-spline** y **elipse** (más futuras figuras)— manteniendo la estabilidad lograda en selección, capas, recorte (`Trim`) y deshacer/rehacer (`Undo/Redo`).

El criterio rector es **pragmático y progresivo**:
* **No bloquear el avance** con refactors masivos o migraciones globales antes de tiempo.
* **Modelo híbrido controlado:** conviven `paper.Item` directos (para trazados libres, primitivas simples o segmentos recortados) y clases de dominio en `entities/` (cuando la entidad requiere parámetros propios, invariantes geométricos, grips específicos o conversiones), respetando la frontera de dominio acordada por cada subsistema y evitando adaptadores dispersos en herramientas o vistas.
* **Limpieza quirúrgica:** cada nueva entidad arrastra únicamente los ajustes necesarios en los archivos o motores que toca, aplicando las reglas de tamaño (< 300–350 líneas en módulos nuevos/refactorizados), inyección de `paper`, constantes de capa (`CANVAS_LAYERS` / `DEFAULT_LAYER_ID`) y comandos del historial.

## 2. Orden de incorporación de entidades
1. **Rectángulo** *(primera entidad nueva — validación end-to-end)*
   * Sirve para probar de punta a punta el ciclo completo de una entidad nueva: creación, registro, selección, asignación y conservación de capa (`Trim` / `restoreEntity`), propiedades e historial `Undo/Redo` sin la complejidad angular o paramétrica de curvas avanzadas.
2. **Circunferencia (consolidación y "completar circunferencia")**
   * Revisar y ordenar lo pendiente de la circunferencia actual (invariantes, parámetros, grips/edición y comportamiento en motores geométricos/OSNAP/`Trim`).
   * Incorporar la operación/comando para **completar una circunferencia** a partir de un arco (o geometría compatible), dejando sentada la base radial/angular.
3. **Arco de circunferencia**
   * Apoyarse en lo consolidado de circunferencia para definir parámetros (centro, radio, ángulos/extremos, orientación), previsualización, selección y comportamiento ante `Trim` / `Extend` / OSNAP.
4. **Elipse**
   * Definir su representación geométrica y paramétrica (ejes/radios, rotación/centro, `paper.Path` / `Shape` / `ellipse` según corresponda), grips y compatibilidad con selección, capas y cortes.
5. **Arco de parábola y B-spline**
   * Dejar para el final las curvas con definición matemática más exigente (parámetros focales/vértice/tramo en parábola; grado, nodos, puntos de control y evaluación/muestreo en B-spline), cuando el flujo de creación, grips y motores geométricos ya esté probado con figuras anteriores.

## 3. Checklist por cada nueva entidad
Antes de dar por cerrada una entidad nueva, verificar:
* **Creación, registro y catálogo:**
  1. Entidad en `entities/` (sobre `paper.Item` con `insert: false` e invariantes geométricas).
  2. Método creador en `EntityFactory` y fachada correspondiente en `CADService`.
  3. Comando en `services/commands/EntityCommands.js` (o módulo de comandos correspondiente) re-exportado en `services/commands/cadCommands.js`.
  4. Entrada en `CAD_CATALOG` (`config/cadCatalog.js`) con prompts, opciones, alias y logs.
  5. Herramienta en `tools/` (extendiendo `BaseTool` y usando `CommandInputParser` para coordenadas/opciones).
  6. Registro explícito de la herramienta en `CADRuntime._registerTools()` (`toolManager.registerTool(...)`).
  7. Habilitación del botón/ítem correspondiente en `ToolbarComponent.js` (y verificación de `ToolFlyoutController` / `UIManager` si usa desplegable).
* **Capas y persistencia:** respeta `entity.data.layerId`, no muta `paper.project.activeLayer` en previsualizaciones ni grillas, y conserva su capa al recortar o restaurar.
* **Selección y edición:** funciona por clic y recuadro, respeta capas bloqueadas/ocultas, y sus grips/edición (si los tiene) pasan por comandos con historial.
* **Motores geométricos:** se comporta de forma predecible en OSNAP, `Trim`, `Extend` y `Move`.
* **Higiene de código:** sin referencias a `paper` global ni `window.*` en módulos nuevos/tocados, sin strings mágicos de capa, con `project_areas.yaml` actualizado si se crean archivos y manteniendo los archivos nuevos o refactorizados acotados en tamaño.

## 4. Relación con el `backlog.md`
* **Cerrar como `OK` / acotar:** los ítems de selección directa en `paper.Item`, limpieza de adaptadores rotos y persistencia de `layerId` en `Trim` / `restoreEntity`.
* **Postergar o reevaluar:** el cierre estricto de `ROADMAP-03` (forzar `CADService.entities` a un único formato de instancia tocando todos los consumidores) hasta que las nuevas entidades muestren qué forma de dominio les conviene más.
* **Atacar de forma oportunista:** ítems como `MOD-05`, `IO-02` / `IO-03` o `MOTO-01` cuando su área interfiera con la entidad en curso, y modularizar archivos grandes (`> 350` líneas) cuando se intervengan.