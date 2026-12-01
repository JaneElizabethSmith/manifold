/*
 * SVG string helpers shared by the ladder, FBD and SFC renderers.
 *
 * Everything here is pure string building: no DOM access, so the renderers can
 * be tested in node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).svg = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Approximate width of one monospace character, used to size boxes around labels. */
  const CHAR_W = 7.3;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /** A straight line. Class "w" is a wire, "r" is a heavy rail. */
  const line = (x1, y1, x2, y2, cls) =>
    `<line class="${cls || 'w'}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;

  /** A text label. Defaults to centered, no class. */
  const txt = (x, y, s, cls, anchor, preserveWhitespace) =>
    `<text class="${cls || ''}" x="${x}" y="${y}" text-anchor="${anchor || 'middle'}"${
      preserveWhitespace ? ' xml:space="preserve"' : ''
    }>${esc(s)}</text>`;

  const rect = (cls, x, y, w, h, rx) =>
    `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}"${
      rx === undefined ? '' : ` rx="${rx}"`
    }/>`;

  const circle = (cls, cx, cy, r) => `<circle class="${cls}" cx="${cx}" cy="${cy}" r="${r}"/>`;

  /** A filled arrow tip pointing to the right, used at the destination of a return loop. */
  const arrowTipRight = (x, y, size) => {
    const s = size || 8;
    const points = `${x},${y} ${x - s},${y - s * 0.65} ${x - s},${y + s * 0.65}`;
    return `<polygon class="arrowhead" points="${points}"/>`;
  };

  /** The transparent rectangle that makes a drawn element clickable and highlightable. */
  const hit = (x, y, w, h) => rect('hit', x, y, w, h);

  /** Wraps drawn parts so a click on them selects the source line `n`. */
  const lineGroup = (n, inner) => `<g data-line="${n}">${inner}</g>`;

  /**
   * An invisible frame around a whole top-level block (RUNG, CHART, DIAGRAM, LOOP, BASIC,
   * COMPOSITE, SERVICE). `n` is the source line of the block's keyword. The editor adds the
   * class "sel" to it when that keyword line is selected, so the whole drawn block lights up.
   */
  const blockFrame = (n, x, y, w, h) =>
    `<rect class=\"bframe\" data-block-line=\"${n}\" x=\"${x}\" y=\"${y}\" width=\"${w}\" height=\"${h}\" rx=\"6\"/>`;

  return { CHAR_W, esc, line, txt, rect, circle, arrowTipRight, hit, lineGroup, blockFrame };
});
