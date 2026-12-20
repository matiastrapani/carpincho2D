/**
 * services/persistence/PersistenceEntityRegistry.js
 * Registro desacoplado de tipos de entidad para serialización y deserialización.
 */

export class EntityRegistry {
  constructor() {
    this._entries = new Map();
  }

  register(type, descriptor) {
    if (typeof type !== 'string' || !type.trim()) {
      throw new Error('EntityRegistry.register requiere un "type" string no vacío.');
    }
    if (!descriptor || typeof descriptor.fromJSON !== 'function') {
      throw new Error(`EntityRegistry.register('${type}') requiere un objeto con la función fromJSON.`);
    }
    if (descriptor.toJSON !== undefined && typeof descriptor.toJSON !== 'function') {
      throw new Error(`EntityRegistry.register('${type}'): toJSON debe ser una función si se define.`);
    }

    const key = type.trim();
    this._entries.set(key, {
      type: key,
      fromJSON: descriptor.fromJSON,
      toJSON: descriptor.toJSON || null
    });
    return this;
  }

  get(type) {
    if (typeof type !== 'string') return null;
    return this._entries.get(type.trim()) || null;
  }

  has(type) {
    if (typeof type !== 'string') return false;
    return this._entries.has(type.trim());
  }

  unregister(type) {
    if (typeof type !== 'string') return false;
    return this._entries.delete(type.trim());
  }

  listTypes() {
    return Array.from(this._entries.keys());
  }
}

export const defaultEntityRegistry = new EntityRegistry();
