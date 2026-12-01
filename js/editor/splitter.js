/*
 * The draggable divider between the IL text and the diagram.
 *
 *   install(document) makes #split resize #ed (the text pane) by dragging, with the arrow keys
 *   when it has focus, and back to the default size by a double click. In the side-by-side
 *   layout the divider moves horizontally and sets the width of #ed; when the page stacks the
 *   panes (narrow screens) it moves vertically and sets the height.
 *
 * `clampSize` is the pure part (unit tested): keeps both panes at least `min` pixels wide.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).splitter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN_PANE = 160;
  const KEY_STEP = 24;
  const STORAGE_KEY = 'iec-editor-split';

  /** `size` limited so that both panes (of `total` pixels together) keep at least `min`. */
  function clampSize(size, total, min) {
    const lo = Math.min(min === undefined ? MIN_PANE : min, total / 2);
    return Math.max(lo, Math.min(total - lo, size));
  }

  function install(doc) {
    const main = doc.querySelector('main');
    const ed = doc.getElementById('ed');
    const bar = doc.getElementById('split');
    const handle = doc.getElementById('splitHandle') || bar;
    if (!main || !ed || !bar || !handle) return null;
    const win = doc.defaultView;

    const vertical = () => win.getComputedStyle(main).flexDirection === 'column';
    const total = () => {
      const r = main.getBoundingClientRect();
      return (
        (vertical() ? r.height : r.width) -
        bar.getBoundingClientRect()[vertical() ? 'height' : 'width']
      );
    };
    const current = () => {
      const r = ed.getBoundingClientRect();
      return vertical() ? r.height : r.width;
    };

    /** Sets the size of the text pane, as a fraction of the space, so a resize keeps the ratio. */
    function setSize(px) {
      const t = total();
      if (t <= 0) return;
      const size = clampSize(px, t);
      ed.style.flex = '0 0 auto';
      ed.style[vertical() ? 'height' : 'width'] = size + 'px';
      ed.style[vertical() ? 'width' : 'height'] = '';
      handle.setAttribute('aria-valuenow', String(Math.round((size / t) * 100)));
      return size;
    }
    function reset() {
      ed.style.flex = ed.style.width = ed.style.height = '';
      handle.setAttribute('aria-valuenow', '42');
      remember(null);
    }
    function remember(fraction) {
      try {
        if (fraction === null) win.localStorage.removeItem(STORAGE_KEY);
        else win.localStorage.setItem(STORAGE_KEY, String(fraction));
      } catch (e) {
        /* storage may be unavailable: the divider still works, it is just not remembered */
      }
    }
    const save = () => {
      const t = total();
      if (t > 0) remember(current() / t);
    };

    const orient = () =>
      handle.setAttribute('aria-orientation', vertical() ? 'horizontal' : 'vertical');
    orient();

    let drag = null;
    handle.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      drag = { start: vertical() ? ev.clientY : ev.clientX, size: current() };
      handle.setPointerCapture(ev.pointerId);
      handle.classList.add('dragging');
      doc.body.classList.add('resizing');
      ev.preventDefault();
    });
    handle.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      setSize(drag.size + (vertical() ? ev.clientY : ev.clientX) - drag.start);
    });
    const end = (ev) => {
      if (!drag) return;
      drag = null;
      if (handle.hasPointerCapture && handle.hasPointerCapture(ev.pointerId))
        handle.releasePointerCapture(ev.pointerId);
      handle.classList.remove('dragging');
      doc.body.classList.remove('resizing');
      save();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', reset);
    handle.addEventListener('keydown', (ev) => {
      const dir = vertical() ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      const step = ev.shiftKey ? KEY_STEP * 4 : KEY_STEP;
      if (ev.key === dir[0]) setSize(current() - step);
      else if (ev.key === dir[1]) setSize(current() + step);
      else if (ev.key === 'Home') setSize(0);
      else if (ev.key === 'End') setSize(Infinity);
      else if (ev.key === 'Enter') reset();
      else return;
      ev.preventDefault();
      save();
    });

    // Keep the panes within bounds when the window is resized (or turned to the other layout).
    win.addEventListener('resize', () => {
      orient();
      const soloView =
        doc.body.classList.contains('editor-layout-text-only') ||
        doc.body.classList.contains('editor-layout-diagram-only') ||
        doc.body.classList.contains('plain-text-mode');
      // A hidden pane has no useful measured size; don't let a window resize
      // overwrite the user's saved split position while viewing one editor alone.
      if (!soloView && ed.style.flex) setSize(current());
    });

    let saved = null;
    try {
      saved = parseFloat(win.localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      saved = null;
    }
    if (saved > 0 && saved < 1) setSize(saved * total());
    return { setSize, reset };
  }

  return { clampSize, install, MIN_PANE };
});
