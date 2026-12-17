/*
 * Function block symbol, shared by the FBD and the ladder renderer so a block
 * looks the same in both:
 *
 *        +----------------+
 *        |      t3        |   instance name (bold)
 *        |      tp        |   type
 *   (o)  | IN         Q   |  (o)   input pins left, output pins right,
 *   (o)  | PT        ET   |  (o)   each with a clickable circle
 *        +----------------+
 *
 * Also holds the pin names of the known block types.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./svg.js'));
  else (root.IEC = root.IEC || {}).block = factory(root.IEC.svg);
})(typeof self !== 'undefined' ? self : this, function (svg) {
  'use strict';

  const { CHAR_W, line, txt, rect, hit } = svg;

  // ---------- block library: pin names of the known block types ----------

  const P2 = { i: ['in1', 'in2'], o: ['out'] };
  const P1 = { i: ['in'], o: ['out'] };
  // IEC 61131-3 names. Inputs: IN start, R reset, PT preset time, PV preset value, CU/CD count,
  // LD load, CLK clock, S/R set and reset. Outputs: Q done, ET elapsed time, CV current count.
  const TMR = { i: ['IN', 'PT'], o: ['Q', 'ET'] }; // ton tof tp rto (RTO is reset by RES)
  const TMR_R = { i: ['IN', 'R', 'PT'], o: ['Q', 'ET'] }; // tonr tofr rtor: with a reset input

  const LIB = {
    add: P2,
    copy: P1,
    sub: P2,
    mul: P2,
    div: P2,
    mod: P2,
    min: P2,
    max: P2,
    and: P2,
    or: P2,
    xor: P2,
    nand: P2,
    nor: P2,
    xnor: P2,
    imply: P2,
    nimply: P2,
    gt: P2,
    ge: P2,
    lt: P2,
    le: P2,
    eq: P2,
    ne: P2,
    neg: P1,
    abs: P1,
    not: P1,
    ton: TMR,
    tof: TMR,
    tp: TMR,
    rto: TMR,
    tonr: TMR_R,
    tofr: TMR_R,
    rtor: TMR_R,
    ctu: { i: ['CU', 'R', 'PV'], o: ['Q', 'CV'] },
    ctd: { i: ['CD', 'LD', 'PV'], o: ['Q', 'CV'] },
    ctud: { i: ['CU', 'CD', 'R', 'LD', 'PV'], o: ['QU', 'QD', 'CV'] },
    sel: { i: ['g', 'in0', 'in1'], o: ['out'] },
    limit: { i: ['in', 'min', 'max'], o: ['out'] },
    r_trig: { i: ['CLK'], o: ['Q'] },
    f_trig: { i: ['CLK'], o: ['Q'] },
    sr: { i: ['S1', 'R'], o: ['Q1'] },
    rs: { i: ['S', 'R1'], o: ['Q1'] },
  };

  // User-defined function-block interfaces are registered by the program
  // renderer before layout. The interface shape matches the built-in library.
  let CUSTOM = {};
  const setCustomTypes = (types) => {
    CUSTOM = types || {};
  };

  /**
   * The numeric data types of IEC 61131-3 that a function can work on (`add_int`, `abs_lreal`):
   * floating point, signed integers and unsigned integers.
   */
  const NUM_TYPES = [
    ['Float', ['real', 'lreal']],
    ['Signed integer', ['sint', 'int', 'dint', 'lint']],
    ['Unsigned integer', ['usint', 'uint', 'udint', 'ulint']],
  ];
  const TYPE_SUFFIX = new RegExp(
    '_(' + NUM_TYPES.reduce((all, g) => all.concat(g[1]), []).join('|') + ')$',
  );

  /** `add_real`, `add_udint` and `add` share their pins. */
  const baseType = (type) => type.replace(TYPE_SUFFIX, '');

  /** Pin names of a block type, or null when the type is not in the library. */
  function pinsOf(type) {
    type = String(type || '');
    if (/^[a-z]+_to_[a-z]+$/.test(type)) return P1;
    return LIB[baseType(type)] || CUSTOM[type] || CUSTOM[baseType(type)] || null;
  }

  // ---------- geometry ----------

  const PIN_PITCH = 20; // vertical distance between two pins
  const PIN_TOP = 46; // from the top of a block to its first pin

  /**
   * Width and height of the box of a block with `ins` input and `outs` output pins. A side
   * with `insY`/`outsY` has its pins at those distances below the first pin instead of one
   * pitch apart (the ladder stretches a block so that a pin lines up with its scope row).
   */
  // Pin labels are drawn inside the block: inputs are left-aligned from the left
  // edge, outputs are right-aligned from the right edge. Reserve enough width for
  // the longest label on each side *at the same time*, plus a clear gap between
  // them. This matters especially for user-defined FB interfaces, whose pin names
  // are often much longer than built-in IEC pin names such as IN, PT, Q and ET.
  const PIN_LABEL_INSET = 8;
  const PIN_LABEL_GAP = 24;

  function sizeOf(name, type, ins, outs, insY, outsY) {
    const last = (ys, n) => (ys ? ys[ys.length - 1] || 0 : Math.max(n - 1, 0) * PIN_PITCH);
    const longest = (pins) => Math.max(0, ...pins.map((pin) => String(pin).length));
    const inputLabelWidth = longest(ins) * CHAR_W;
    const outputLabelWidth = longest(outs) * CHAR_W;
    const pinLabelsWidth =
      PIN_LABEL_INSET * 2 + inputLabelWidth + outputLabelWidth + PIN_LABEL_GAP;
    const headerWidth = Math.max(String(name).length * 7.5 + 24, String(type).length * 6.5 + 24);
    return {
      w: Math.max(110, headerWidth, pinLabelsWidth),
      h: PIN_TOP + Math.max(last(insY, ins.length), last(outsY, outs.length)) + 14,
    };
  }

  /** The y of pin number `i` of a block whose top is at `top`; `ys` are optional offsets. */
  const pinTop = (top, i, ys) => top + PIN_TOP + (ys ? ys[i] : i * PIN_PITCH);

  // ---------- drawing ----------

  /**
   * The box, the names and the pins of block `b` with its top-left corner at (bx, by).
   *   b      { n, type, ins, outs, args, w, h }
   *   opts   { ld, literal(pin, value) }
   *     ld       marks the pin circles as ladder pins (data-ld)
   *     literal  true when the value given to an input pin is drawn as a label with a stub
   *              on the left (a constant or a variable, not a wire from another block)
   */
  function drawBlock(b, bx, by, opts) {
    const o = opts || {};
    const literal = o.literal || (() => false);
    const outputTarget = o.outputTarget || (() => null);
    const mark = o.ld ? ' data-ld="1"' : '';
    const attr = (value) => svg.esc(value).replace(/"/g, '&quot;');
    // `n` is the visible block/instance name; `key` is the internal identity. They
    // differ only for repeated direct calls such as two `copy` statements.
    const key = b.key || b.n;
    let s =
      rect('bx', bx, by, b.w, b.h, 3) +
      `<text class="b" x="${bx + b.w / 2}" y="${by + 15}" text-anchor="middle" data-blockname="${attr(key)}">${svg.esc(b.n)}</text>` +
      `<text class="m" x="${bx + b.w / 2}" y="${by + 28}" text-anchor="middle" data-blockname="${attr(key)}" data-blocktype="${attr(b.type)}">${svg.esc(b.type)}</text>`;
    b.ins.forEach((p, i) => {
      const py = pinTop(by, i, b.insY);
      const v = b.args[p];
      s +=
        txt(bx + 8, py + 4, p, 'm', 'start') +
        `<circle class="pin" data-b="${attr(key)}" data-p="${p}" data-d="i"${mark} cx="${bx}" cy="${py}" r="6"/>`;
      if (v !== undefined && literal(p, v)) {
        const label = line(bx - 18, py, bx, py) + txt(bx - 24, py + 4, v, '', 'end');
        if (b.node && b.node.line) {
          // A direct pin value is independently selectable in both FBD and LD.
          const w = String(v).length * CHAR_W + 20;
          s +=
            `<g data-line="${b.node.line}" data-in-pin="${attr(p)}" data-in-value="${attr(v)}">` +
            hit(bx - 8 - w, py - 8, w, 16) +
            label +
            '</g>';
        } else s += label;
      }
    });
    b.outs.forEach((p, i) => {
      const py = pinTop(by, i, b.outsY);
      s +=
        txt(bx + b.w - 8, py + 4, p, 'm', 'end') +
        `<circle class="pin" data-b="${attr(key)}" data-p="${p}" data-d="o"${mark} cx="${bx + b.w}" cy="${py}" r="6"/>`;
      const target = outputTarget(p);
      if (target && b.node && b.node.line) {
        // Continue the output pin horizontally: the assigned variable belongs on
        // the same baseline as the pin name (for example, `CV -- count`), not
        // floating above the output lead.
        const labelWidth = String(target).length * CHAR_W + 24;
        s +=
          `<g data-line="${b.node.line}" data-out-pin="${attr(p)}" data-out-target="${attr(target)}">` +
          hit(bx + b.w + 4, py - 8, labelWidth, 16) +
          line(bx + b.w, py, bx + b.w + 12, py) +
          txt(bx + b.w + 16, py + 4, target, '', 'start') +
          '</g>';
      }
    });
    return s;
  }

  return {
    LIB,
    NUM_TYPES,
    baseType,
    pinsOf,
    setCustomTypes,
    PIN_PITCH,
    PIN_TOP,
    sizeOf,
    pinTop,
    drawBlock,
  };
});
