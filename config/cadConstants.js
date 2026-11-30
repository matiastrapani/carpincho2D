/**
 * config/cadConstants.js
 * Constantes estructurales centralizadas del dominio CAD (capas base y capas de escena).
 */

export const DEFAULT_LAYER_ID = '0';

export const CANVAS_LAYERS = Object.freeze({
  DRAW: 'drawLayer',
  NODES: 'nodesLayer',
  POINTS: 'pointsLayer',
  HUD: 'hudLayer'
});