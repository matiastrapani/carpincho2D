# PERSISTENCE_GUIDE.md — Contrato de Formato de Archivo y Persistencia

## 1. Principio General: Formato Extensible (`.vcad` + IndexedDB)
- El archivo `.vcad` es un paquete **ZIP estándar** compuesto por:
  - `document.json`: sobre versionado con metadatos, vista, configuración, capas, catálogo de assets y entidades.
  - `preview.png`: miniatura opcional para selección/continuación de sesión.
  - `assets/`: binarios reales de imágenes/recursos referenciados por `assetId` (sin Base64 dentro del JSON).
- En **IndexedDB**, el documento se almacena en el object store `sessions` y los binarios (`Blob`) en `assets`. Cada guardado automático escribe únicamente el JSON liviano sin reescribir imágenes.

## 2. Regla de Versionado (`schemaVersion`)
- **Cambios aditivos (NO suben `schemaVersion`, NO tocan `save`/`open`):**
  - Agregar una nueva entidad (`polygon`, `text`, `dimension`, `group`, cónicas, etc.).
  - Agregar propiedades opcionales a una entidad existente (con valor por defecto en `fromJSON`).
  - Agregar campos opcionales en `settings` o `metadata`.
- **Cambios destructivos (SÍ suben `schemaVersion`):**
  - Renombrar o cambiar el tipo de campos existentes, invertir ejes o alterar la estructura de capas/sobre.
  - Todo cambio destructivo agrega una función pura en `DocumentMigrations.js` (`vN → vN+1`). El módulo de apertura ejecuta la cadena hasta `CURRENT_SCHEMA_VERSION` antes de instanciar entidades.

## 3. Registro Desacoplado (`EntityRegistry`)
- **Prohibido usar `switch (entity.type)`** en `DocumentSerializer.js` o en los módulos de apertura/guardado.
- Cada entidad de dominio es dueña de su propia serialización (`toJSON` / `fromJSON`) y se registra en `EntityRegistry` mapeando `type -> { fromJSON }`.
- **Compatibilidad hacia adelante:** Si al abrir un archivo existe un `type` no registrado en esta versión de la app, su JSON crudo se conserva intacto en `_unknownEntities` (emitiendo una advertencia en consola) y se reescribe tal cual al volver a guardar para evitar pérdida de datos.

## 4. Separación Sobre / Estilo / Geometría
- **ID estable (`uid`):** `paperItem.id` es efímero de sesión y **nunca** se serializa como identidad. Cada entidad persiste un `uid` único (UUID) en `paperItem.data.uid`, respetado al restaurar para soportar futuros **Grupos** y **Cotas asociativas**.
- **Sobre común de entidad:** `uid`, `type`, `layerId`, `name`, `visible`, `locked`, `parentId` (reservado para grupos futuros), `style` (`colorByLayer`, `opacityByLayer`, `widthByLayer`, `strokeColor`, `fillColor`, `strokeWidth`, `opacity`, `dashArray`, `isDynamicStroke`, `baseStrokeWidth`) y `matrix`.
- **Geometría pura:** Cada subclase serializa únicamente sus datos geométricos en `geometry` (ej.: `controlPoints`, `knots`, `closed`, `radius`, `assetId`).
- **Cero estado de runtime:** Prohibido serializar instancias de `paper.Item`, `paperGroup`, `controller`, `entity`, funciones o referencias circulares.

## 5. Capas y Orden de Apilamiento
- `layers` guarda el array ordenado de capas: `id`, `name`, `color`, `opacity`, `strokeWidth`, `visible`, `locked`, `order`.
- `activeLayerId` se persiste en `document.json`.
- El orden del array `entities` representa el orden de apilamiento (z-index).
- Las entidades punto (`isPointEntity`) mantienen su `layerId` lógico y se ubican visualmente en `CANVAS_LAYERS.POINTS` al restaurar.

## 6. Assets e Imágenes (`ImageEntity`)
- Las imágenes se incrustan en `assets/` dentro del `.vcad` identificadas por `assetId` (hash SHA-256 de los bytes).
- La entidad imagen solo guarda `assetId`, `matrix`, `width`, `height` y su estilo (`opacity` / `baseOpacity`).
- El descriptor en `document.json -> assets[assetId]` incluye `storage: "embedded" | "external"`, `path`, `mimeType`, `width`, `height` y `byteLength`, dejando abierta la opción de enlaces externos a futuro.

## 7. Higiene Modular (Alineado a `ARCHITECTURE.md`)
- Módulos base en `services/persistence/`:
  - `DocumentSchema.js` — `CURRENT_SCHEMA_VERSION`, creación de sobre vacío y defaults.
  - `DocumentMigrations.js` — cadena de migraciones puras.
  - `EntityRegistry.js` — registro `type -> { fromJSON }`.
  - `DocumentSerializer.js` — `serializeDocument` / `deserializeDocument`.
  - `PackageIO.js` — lectura/escritura del paquete ZIP `.vcad`.
  - `SessionStorage.js` — persistencia automática en IndexedDB y recuperación al inicio.
- Todos los módulos respetan el límite de ~300–350 líneas, no usan `paper` ni `window.*` global y deben registrarse en `areas.yaml`.