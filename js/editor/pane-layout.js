/*
 * Switches the workspace between the normal split view and either editor on its own.
 * Toolbar controls and the divider arrows share data-editor-layout, so both stay in sync.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).paneLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MODES = ['split', 'text', 'diagram'];
  const STORAGE_KEY = 'iec-editor-pane-layout';

  function apply(doc, mode) {
    if (!doc || !doc.body || !MODES.includes(mode)) return false;

    doc.body.classList.toggle('editor-layout-text-only', mode === 'text');
    doc.body.classList.toggle('editor-layout-diagram-only', mode === 'diagram');

    Array.from(doc.querySelectorAll('[data-editor-layout]')).forEach((button) => {
      const active = button.getAttribute('data-editor-layout') === mode;
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    return true;
  }

  function install(doc) {
    if (!doc || !doc.body) return null;
    const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
    let mode = 'split';

    try {
      const saved = win && win.localStorage.getItem(STORAGE_KEY);
      if (MODES.includes(saved)) mode = saved;
    } catch (e) {
      // A blocked or unavailable storage area should not prevent layout switching.
    }

    function set(next) {
      if (!apply(doc, next)) return false;
      mode = next;
      try {
        if (win && win.localStorage) win.localStorage.setItem(STORAGE_KEY, mode);
      } catch (e) {
        // The layout still changes for this session when persistence is unavailable.
      }
      return true;
    }

    Array.from(doc.querySelectorAll('[data-editor-layout]')).forEach((button) => {
      button.addEventListener('click', () => set(button.getAttribute('data-editor-layout')));
    });

    apply(doc, mode);
    return { get: () => mode, set };
  }

  return { MODES, STORAGE_KEY, apply, install };
});
