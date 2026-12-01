/*
 * Undo/redo history for the editor document. Entries can include both source
 * text and presentation metadata, so graphical FBD edits share the normal
 * Undo/Redo controls with source edits.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).history = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Keeps the last `limit` distinct editor states. */
  function createHistory(limit = 100) {
    const items = [];
    let index = -1;

    function sameState(a, b) {
      return !!a && !!b && a.text === b.text && a.layout === b.layout;
    }

    function pushState(text, layout) {
      const entry = { text: String(text == null ? '' : text), layout };
      if (sameState(items[index], entry)) return;
      items.length = index + 1;
      items.push(entry);
      index++;
      if (items.length > limit) {
        items.shift();
        index--;
      }
    }

    function goState(delta) {
      const target = index + delta;
      if (target < 0 || target >= items.length) return null;
      index = target;
      return { ...items[index] };
    }

    return {
      /** Records text-only state for existing callers. */
      push(text) {
        pushState(text, undefined);
      },
      /** Records a compound source + layout state. Layout is an opaque serializable snapshot. */
      pushState,
      /** Starts a fresh document history, optionally recording its initial state. */
      reset(text, layout) {
        items.length = 0;
        index = -1;
        if (text !== undefined) {
          items.push({ text: String(text == null ? '' : text), layout });
          index = 0;
        }
      },
      canUndo: () => index > 0,
      canRedo: () => index < items.length - 1,
      /** Moves through history and returns the full entry, or null when out of range. */
      goState,
      /** Backwards-compatible text-only navigation. */
      go(delta) {
        const entry = goState(delta);
        return entry ? entry.text : null;
      },
    };
  }

  return { createHistory };
});
