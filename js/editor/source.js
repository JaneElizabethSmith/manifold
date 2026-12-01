/*
 * The IL textarea and its line-number gutter: line lookups, selecting whole lines,
 * and keeping the selection in view.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).source = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Height of one text line in the textarea, in px. Matches the CSS line-height. */
  const LINE_HEIGHT = 19.5;

  function createSource(textarea, gutterEl) {
    let gutterLines = 0;
    let highlightLines = null;

    return {
      /** Redraws the line numbers when the line count changed, and scrolls them with the text. */
      syncGutter() {
        const n = textarea.value.split('\n').length;
        if (n !== gutterLines) {
          gutterLines = n;
          gutterEl.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
        }
        gutterEl.scrollTop = textarea.scrollTop;
      },

      scrollGutter() {
        gutterEl.scrollTop = textarea.scrollTop;
      },

      /** The 1-based line number that contains character offset `pos`. */
      lineAt(pos) {
        return textarea.value.slice(0, pos).split('\n').length;
      },

      /** Use the editor's painted line overlay instead of a native textarea text selection. */
      setLineHighlighter(fn) {
        highlightLines = typeof fn === 'function' ? fn : null;
      },

      /** Highlights lines `from`..`to` (1-based, inclusive) and scrolls them into view. */
      select(from, to) {
        const lines = textarea.value.split('\n');
        const first = Math.max(1, Math.min(lines.length, Math.floor(Number(from) || 1)));
        const last = Math.max(first, Math.min(lines.length, Math.floor(Number(to) || first)));
        const len = (k) => (lines[k] || '').length + 1; // text plus its line break
        let start = 0;
        for (let k = 0; k < first - 1; k++) start += len(k);
        let end = start;
        for (let k = first - 1; k < last; k++) end += len(k);

        // With the overlay enabled, leave only a caret in the textarea. This keeps native
        // editing and keyboard input available while the painted strips show the line group.
        textarea.setSelectionRange(start, highlightLines ? start : end - 1);

        const top = textarea.scrollTop;
        if ((first - 1) * LINE_HEIGHT < top || last * LINE_HEIGHT > top + textarea.clientHeight) {
          const targetTop = Math.max(0, (first - 4) * LINE_HEIGHT);
          if (typeof textarea.scrollTo === 'function') {
            try {
              textarea.scrollTo({ top: targetTop, left: textarea.scrollLeft, behavior: 'smooth' });
            } catch (error) {
              textarea.scrollTop = targetTop;
            }
          } else {
            textarea.scrollTop = targetTop;
          }
        }

        if (highlightLines) {
          highlightLines(
            Array.from({ length: last - first + 1 }, (_, index) => first + index),
            { scroll: false },
          );
        }
      },
    };
  }

  return { createSource, LINE_HEIGHT };
});
