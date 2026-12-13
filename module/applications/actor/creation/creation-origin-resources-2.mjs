import { legacy2OriginResourceState, originResourceMetadata } from "../../../systems/legacy2-origin-resources.mjs";

/**
 * Read source metadata for a plain preview; final choices resolve before native preparation.
 * @param {object} origin  Selected origin source.
 * @param {object|null} [style=null]  Selected style source for origin caps.
 * @returns {object} Scaling base offsets before transferred effects.
 */
export function creationOriginResourceOffsets(origin, style = null) {
  return legacy2OriginResourceState([origin], { style })?.totalOffsets ?? originResourceMetadata(origin);
}

/**
 * Derive stored origin offsets from final selections without changing authored effects.
 * @param {Iterable<object>} items  Final selected item sources.
 * @returns {object} Source updates for origin resource offsets.
 */
export function creationOriginResourceUpdates(items) {
  const state = legacy2OriginResourceState(items);
  return state ? Object.fromEntries(Object.entries(state.offsets).map(([key, value]) => [`system.legacy2.${key}`, value])) : {};
}
