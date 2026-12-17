/*
 * Ladder diagram layout and drawing.
 *
 * Each layout function returns a "box" object:
 *
 *   { w, up, down, draw(x, y), fanned? }
 *
 * `w` is the width, `up`/`down` are how far it extends above/below the rung
 * wire at height `y`, and `draw(x, y)` returns the SVG for it. Boxes compose:
 * a `series` lays boxes left to right, a `group` stacks parallel branches.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./svg.js'), require('./block.js'));
  else (root.IEC = root.IEC || {}).ladder = factory(root.IEC.svg, root.IEC.block);
})(typeof self !== 'undefined' ? self : this, function (svg, blocks) {
  'use strict';

  const { CHAR_W, line, txt, rect, circle, hit, lineGroup } = svg;
  const { pinsOf, PIN_TOP, PIN_PITCH, sizeOf, drawBlock } = blocks;

  // The letter drawn inside the symbol, as in IEC 61131-3:
  //   contacts  --| |--  --|/|--  --|P|--  --|N|--
  //   coils     --( )--  --(/)--  --(S)--  --(R)--  --(P)--  --(N)--
  // RISING and FALLING are the older explicit-previous-value edge contacts.
  const CONTACT_GLYPHS = { XIC: '', XIO: '/', XIP: 'P', XIN: 'N', RISING: 'P', FALLING: 'N' };
  const COIL_GLYPHS = { OTE: '', OTD: '/', OTL: 'S', OTU: 'R', OTP: 'P', OTN: 'N' };

  const operandWidth = (operand) => Math.max(100, operand.length * CHAR_W + 24);

  // ---------- spacing rule (the one of Siemens TIA Portal) ----------
  //
  // Every cell of the ladder has the same width, PITCH, whatever its operand is called, and
  // every extra row of a parallel path is a whole number of ROW_PITCH below the one above:
  //
  //  - contacts, coils and NOT are centred in one column; a function block is centred in as
  //    many columns as its body needs;
  //  - the vertical bars of a BRANCH group stand on column boundaries, so a group spans whole
  //    columns and the element after it starts in the next column;
  //  - the coils are in a column of their own, at the same place in every rung (at least
  //    MIN_COLS columns of logic come before it).
  //
  // PITCH is chosen once per program (`gridColumns`): PITCH_MIN, or more when an operand name
  // is too long for it, rounded up to GRID so that all rungs still share it.
  const GRID = 10;
  const PITCH_MIN = 150;
  const ROW_PITCH = 100;
  const MIN_COLS = 4;
  // A function block always takes at least this many columns, so that blocks of different rungs
  // (with or without constants on their pins) stand at the same x and leave room for those constants.
  const BLOCK_MIN_COLS = 2;
  // The constants on a block's other pins hang to the left of it, over the free wire of the
  // column before. Up to this much of them does not widen the block's columns.
  const LABEL_ROOM = 100;
  const ROW_MIN_GAP = 20; // least clear space between two stacked paths
  const FAN_LEAD = 40; // wire between the left rail and a split bar that opens the rung
  let PITCH = PITCH_MIN;

  const snapUp = (v, unit) => Math.ceil(v / unit - 1e-9) * unit;
  /** Distance between the wires of two stacked paths: whole rows, never less than needed. */
  const rowStep = (down, up) => snapUp(down + up + ROW_MIN_GAP, ROW_PITCH);
  /** Number of whole columns of PITCH needed for `w` px. */
  const colsFor = (w, pitch) => Math.max(1, Math.ceil(w / pitch - 1e-9));

  /** Widest contact / coil / numeric symbol of a rung source: the pitch must hold it. */
  function widestLeaf(list) {
    let w = 0;
    (list || []).forEach((e) => {
      if (
        e.operand !== undefined &&
        !isBlock(e) &&
        /^(Contact|Edge|Coil|NumberIn|NumberOut)$/.test(e.type)
      )
        w = Math.max(w, operandWidth(e.operand));
      if (e.body) w = Math.max(w, widestLeaf(e.body));
      if (e.branches) e.branches.forEach((b) => (w = Math.max(w, widestLeaf(b.body))));
    });
    return w;
  }

  // ---------- leaf elements ----------

  function contact(e) {
    const glyph = CONTACT_GLYPHS[e.op];
    const w = operandWidth(e.operand);
    return {
      w,
      kind: 'leaf',
      anchor: w / 2,
      term: [w / 2 - 9, w / 2 + 9],
      up: 30,
      down: 12,
      draw(x, y) {
        const c = x + w / 2;
        return (
          line(x, y, c - 9, y) +
          line(c + 9, y, x + w, y) +
          line(c - 9, y - 12, c - 9, y + 12) +
          line(c + 9, y - 12, c + 9, y + 12) +
          (glyph ? txt(c, y + 4, glyph, 'b') : '') +
          txt(c, y - 18, e.operand)
        );
      },
    };
  }

  /** NOT: inverts the rung value. Drawn like the Siemens element, --| NOT |--. */
  function notElement() {
    const w = 100;
    return {
      w,
      kind: 'leaf',
      anchor: w / 2,
      term: [w / 2 - 22, w / 2 + 22],
      up: 16,
      down: 16,
      draw(x, y) {
        const c = x + w / 2;
        return (
          line(x, y, c - 22, y) +
          line(c + 22, y, x + w, y) +
          line(c - 22, y - 13, c - 22, y + 13) +
          line(c + 22, y - 13, c + 22, y + 13) +
          txt(c, y + 4, 'NOT', 'b')
        );
      },
    };
  }

  // Numeric rung endpoints are deliberately distinct from boolean contacts/coils.
  // NMI loads a numeric accumulator; NMO writes its final value.
  function numberIn(e) {
    const w = operandWidth(e.operand);
    return {
      w,
      kind: 'leaf',
      anchor: w / 2,
      term: [w / 2 - 12, w / 2 + 12],
      up: 30,
      down: 12,
      draw(x, y) {
        const c = x + w / 2;
        return (
          line(x, y, c - 12, y) +
          line(c + 12, y, x + w, y) +
          line(c - 12, y - 12, c - 12, y + 12) +
          line(c + 12, y - 12, c + 12, y + 12) +
          txt(c, y + 4, '#', 'b') +
          txt(c, y - 18, e.operand)
        );
      },
    };
  }

  function numberOut(e) {
    const w = operandWidth(e.operand);
    return {
      w,
      kind: 'leaf',
      anchor: w / 2,
      term: [w / 2 - 20, w / 2 + 20],
      up: 30,
      down: 14,
      draw(x, y) {
        const c = x + w / 2;
        return (
          line(x, y, c - 14, y) +
          line(c + 14, y, x + w, y) +
          `<path class="w" d="M${c - 8} ${y - 13} Q${c - 20} ${y} ${c - 8} ${y + 13}"/>` +
          `<path class="w" d="M${c + 8} ${y - 13} Q${c + 20} ${y} ${c + 8} ${y + 13}"/>` +
          txt(c, y + 4, '#', 'b') +
          txt(c, y - 20, e.operand)
        );
      },
    };
  }

  function coil(e) {
    const glyph = COIL_GLYPHS[e.op];
    const w = operandWidth(e.operand);
    return {
      w,
      kind: 'leaf',
      anchor: w / 2,
      term: [w / 2 - 16, w / 2 + 16],
      up: 30,
      down: 14,
      draw(x, y) {
        const c = x + w / 2;
        return (
          line(x, y, c - 12, y) +
          line(c + 12, y, x + w, y) +
          `<path class="w" d="M${c - 6} ${y - 13} Q${c - 16} ${y} ${c - 6} ${y + 13}"/>` +
          `<path class="w" d="M${c + 6} ${y - 13} Q${c + 16} ${y} ${c + 6} ${y + 13}"/>` +
          (glyph ? txt(c, y + 4, glyph, 'b') : '') +
          txt(c, y - 20, e.operand)
        );
      },
    };
  }

  /**
   * Variable name -> type name, so a function block called as `name(...)` (FbCall) knows its
   * pins. The program renderer sets it before laying out the rungs.
   */
  let TYPES = {};
  const setTypes = (types) => {
    TYPES = types || {};
  };

  /** Instructions drawn as function-block symbols: they name an instance. */
  const isBlock = (e) =>
    e.type === 'FbCall' || e.type === 'FunCall' || (e.instance !== undefined && e.op !== undefined);

  /** First and last function-block positions in one rung row. */
  function blockEdges(list) {
    const indexes = [];
    list.forEach((e, i) => {
      if (isBlock(e)) indexes.push(i);
    });
    return {
      first: indexes.length ? indexes[0] : -1,
      last: indexes.length ? indexes[indexes.length - 1] : -1,
    };
  }

  /** Name, type and pins of a function block instruction; `main`/`mainOut` carry the rung wire. */
  function scopeWritesOutput(sc) {
    const hasCoil = (list) =>
      list.some(
        (node) =>
          node.type === 'Coil' ||
          (node.body && hasCoil(node.body)) ||
          (node.branches && node.branches.some((branch) => hasCoil(branch.body))),
      );
    return hasCoil(sc.body);
  }

  function blockInfo(e, scopes) {
    const name = e.type === 'FbCall' ? e.name : e.instance;
    const declaredType = TYPES[name];
    const type =
      e.type === 'FunCall'
        ? declaredType || 'FUN'
        : e.type === 'FbCall'
          ? declaredType || '?'
          : e.op.toLowerCase();
    const lib = pinsOf(type);
    const ins = lib ? lib.i.slice() : ['in'];
    const outs = lib ? lib.o.slice() : ['out'];
    // A legacy FUN call without a known interface exposes a default boolean input.
    // A function call uses its declared VAR_INPUT pins; the rung wire feeds the
    // first input pin in that case.
    if (e.type === 'FunCall' && !(lib && lib.function) && ins.indexOf('in') < 0) ins.unshift('in');
    // A user-defined type may not be in the built-in pin library. Its SCOPEs
    // still describe the named pins: contacts drive inputs, coils read outputs.
    (scopes || []).forEach((sc) => {
      if (ins.indexOf(sc.pin) >= 0 || outs.indexOf(sc.pin) >= 0) return;
      (scopeWritesOutput(sc) ? outs : ins).push(sc.pin);
    });
    const args = {};
    (e.args || []).forEach((a) => {
      args[a.name] = a.value;
      if (ins.indexOf(a.name) < 0) ins.push(a.name);
    });
    (e.outputs || []).forEach((output) => {
      if (outs.indexOf(output.name) < 0) outs.push(output.name);
    });
    return {
      n: name,
      type,
      ins,
      outs,
      args,
      outputs: e.outputs || [],
      node: e,
      main: ins[0],
      mainOut: outs[0],
    };
  }

  /** A SCOPE that is drawn on its own row at its pin: a pin other than the two on the rung wire. */
  const rowScope = (info, sc) =>
    sc.type === 'Scope' &&
    sc.instance === info.n &&
    sc.pin !== info.main &&
    sc.pin !== info.mainOut &&
    (info.ins.indexOf(sc.pin) >= 0 || info.outs.indexOf(sc.pin) >= 0);

  const ROW_GAP = 8;

  /**
   * The little continuation square at the free end of a pin's row. It stays a plain
   * `stub` rect; a transparent, slightly larger hit target on top lets a click select
   * the whole network attached to that pin (data-b / data-p / data-d name the pin).
   */
  const netSquare = (x, y, b, p, d) =>
    rect('stub', x, y - 4, 8, 8) +
    `<rect class="nethit" data-b="${b}" data-p="${p}" data-d="${d}" x="${x - 5}" y="${y - 9}" width="18" height="18"/>`;

  /**
   * One row per scoped pin, in pin order: the logic of its SCOPEs in series.
   * The row sits at the height of its pin (`y`, below the rung wire), so the wire is straight.
   */
  function scopeRows(scopes, pins) {
    const byPin = {};
    scopes.forEach((sc) => {
      const i = pins.indexOf(sc.pin);
      if (i < 0) return;
      const row = byPin[i] || (byPin[i] = { body: [], scopes: [] });
      row.body.push(...sc.body);
      row.scopes.push(sc);
    });
    return Object.keys(byPin)
      .map(Number)
      .sort((a, b) => a - b)
      .map((idx) => {
        const row = byPin[idx];
        return {
          idx,
          s: series(row.body, false),
          y: 0,
          list: row.body,
          scope: row.scopes[0],
          lastScope: row.scopes[row.scopes.length - 1],
        };
      });
  }

  /**
   * Height of each pin below the first one. Pins are one pitch apart, except that a scoped
   * pin moves down as far as its row needs to clear `first` (the rung wire, or whatever is to
   * the left of an input row) and the row before it. Also
   * sets `y` of the rows. The block stretches to fit.
   */
  function pinOffsets(rows, count, first) {
    const offs = [];
    let prev = null;
    for (let i = 0; i < count; i++) {
      let o = i ? offs[i - 1] + PIN_PITCH : 0;
      const r = rows.find((x) => x.idx === i);
      if (r) {
        const clear = prev ? prev.y + prev.s.down + ROW_GAP : first;
        o = Math.max(o, clear + r.s.up);
        r.y = o;
        prev = r;
      }
      offs.push(o);
    }
    return offs;
  }

  /**
   * A function block instance in a rung, drawn exactly like in the FBD editor: name and type
   * on top, pin names inside, a clickable circle on every pin. The rung wire enters the first
   * input pin (IN, CU, CLK, S, ...) and leaves by the first output pin (Q, Q1).
   *
   * `scopes` are the SCOPEs of other pins. Each is drawn on its own row at its pin. The
   * first block's input rows start at the left rail; middle/last input rows start with a
   * square. First/middle output rows end in a coil plus square; the last block's output rows
   * continue to the right rail. The block stretches to preserve straight, non-overlapping wires.
   */
  function fbBlock(e, scopes, top, leftDown, opts) {
    // `grid` is set when the block is laid out in the column grid of a top-level rung: its
    // input rows then sit in the column before the block, and the last block's output coils
    // can occupy the final column next to the right power rail.
    const grid = !!(opts && opts.grid);
    const rightDownAfter = opts && opts.rightDown !== undefined ? opts.rightDown : Infinity;
    const b = blockInfo(e, scopes);
    const { args, main } = b;
    // The rung wire is the implicit value of the block's default input pin.
    // Keep the IL argument for round-tripping, but do not draw it as a second
    // source beside the wire (e.g. `XIC start; SR latch(S1 := start);`).
    delete args[main];
    const outRows = scopeRows(scopes, b.outs);
    const inRows = scopeRows(scopes, b.ins);
    const edge = (opts && opts.edge) || {};
    const firstBlock = !!edge.first;
    const lastBlock = !!edge.last;
    // A side input of the first block is powered from the real left rail. Every other
    // side input starts at a small continuation square before its contact/logic.
    const inputStubW = grid && top && firstBlock ? 0 : 18;
    // The last block owns the right-hand rail. Its output rows are moved below any logic
    // that follows the block, rather than being conditionally disconnected when they overlap.
    const outputClearance = Number.isFinite(rightDownAfter)
      ? Math.max(22, rightDownAfter + ROW_GAP)
      : 22;
    b.insY = pinOffsets(inRows, b.ins.length, Math.max(22, leftDown + ROW_GAP));
    b.outsY = pinOffsets(outRows, b.outs.length, lastBlock && top ? outputClearance : 22);
    Object.assign(b, sizeOf(b.n, b.type, b.ins, b.outs, b.insY, b.outsY));
    inRows.forEach((r) => {
      delete args[b.ins[r.idx]]; // a pin fed by logic does not also show a constant
    });

    outRows.forEach((r) => {
      r.aligned = false;
      if (!grid || !top || !lastBlock) return;
      const p = trailingOuts(r.list, r.list.length);
      if (p === r.list.length) return;
      r.aligned = true;
      r.rest = series(r.list.slice(0, p), false);
      r.coil = series(r.list.slice(p), false);
    });

    // Values given to the other input pins are drawn to the left of the box.
    let labelW = 0;
    b.ins.forEach((p) => {
      if (p !== main && args[p] !== undefined)
        labelW = Math.max(labelW, args[p].length * CHAR_W + 30);
    });
    const maxW = (rows) => Math.max(0, ...rows.map((r) => r.s.w));
    // In the grid the input rows stand in the column before the block, centred like contacts.
    const preLead = grid ? Math.max(0, ...inRows.map((r) => (r.s.anchor || 0) + inputStubW)) : 0;
    const preRest = grid ? Math.max(0, ...inRows.map((r) => r.s.w - (r.s.anchor || 0))) : 0;
    const preW = preLead + preRest;
    const leftZone = grid ? 0 : inRows.length ? 10 + maxW(inRows) + 14 + inputStubW : 0;
    const rightZone = outRows.length ? 14 : 0;
    const lead = leftZone + labelW + 20;
    // The tail leaves room for the stub (wire and square) that ends a row.
    const rowW = (r) => (r.aligned ? r.rest.w : r.s.w);
    const tailW = grid
      ? Math.max(
          20,
          rightZone +
            Math.max(0, ...outRows.map(rowW)) +
            (outRows.some((r) => !r.aligned) ? 28 : 8),
        )
      : Math.max(20, rightZone + maxW(outRows) + 28);
    const outputLabelW = Math.max(
      0,
      ...b.outputs.map((output) => String(output.target).length * CHAR_W + 30),
    );
    const w = lead + b.w + Math.max(tailW, outputLabelW);
    const alignedRows = outRows.filter((r) => r.aligned);
    const lowest = (rows) => Math.max(0, ...rows.map((r) => r.y + r.s.down));
    return {
      w,
      up: PIN_TOP,
      down: Math.max(b.h - PIN_TOP, lowest(outRows), lowest(inRows)),
      rows: outRows.length > 0,
      preW,
      preLead,
      preRest,
      labelW,
      lead,
      anchor: lead + b.w / 2,
      // The selection box surrounds only the block outline, not the pin logic around it.
      hitBox: (x, y) => ({ x: x + lead - 6, y: y - PIN_TOP - 6, w: b.w + 12, h: b.h + 12 }),
      zone: alignedRows.length > 0,
      coilW: Math.max(0, ...alignedRows.map((r) => r.coil.w)),
      draw(x, y, x0, context) {
        const bx = x + lead;
        const by = y - PIN_TOP;
        const right = bx + b.w;
        let s = line(x, y, bx, y) + line(right, y, x + w, y);
        // The wire of the rung enters the first input pin and leaves by the first output pin;
        // these two belong to the block itself. A pin with a row of its own is not the block's:
        // a node next to it goes into that row.
        mark(bx, y, { l: true, el: e.line });
        mark(right, y, { r: true, el: e.line });
        outRows.forEach((r) => {
          const rowY = y + r.y;
          const xs = right + rightZone;
          // A SCOPE line is the insertion anchor when the row is empty, so a node can still
          // add the first element inside that pin's SCOPE.
          mark(right, rowY, { r: true, before: r.scope ? r.scope.line : 0 });
          if (r.aligned && ZONE) {
            s += line(right, rowY, xs, rowY) + r.rest.draw(xs, rowY);
            s += zoneCoils(r.coil, xs + r.rest.w, rowY);
            ENDS.push({ x: ZONE.end, y: rowY });
            return;
          }
          s += line(right, rowY, xs, rowY) + r.s.draw(xs, rowY);
          // Only the last block's side outputs reach the right rail; all earlier outputs
          // end in a continuation square, independent of later block geometry.
          const endX = xs + r.s.w;
          if (top && lastBlock) ENDS.push({ x: endX, y: rowY });
          else {
            s +=
              line(endX, rowY, endX + 10, rowY) +
              netSquare(endX + 10, rowY, b.n, b.outs[r.idx], 'o');
            mark(endX + 10, rowY, {
              l: true,
              after: r.lastScope ? r.lastScope.line : 0,
            }); // the square that ends the row
          }
        });
        // Only the first function block in the rung is fed from the left power rail.
        // Side inputs on middle/last blocks, and blocks outside the top-level rung row,
        // start with a continuation square just like a coil row that cannot reach a rail.
        const hasRailSource =
          grid && top ? firstBlock : !grid && top && firstBlock && RAIL !== null && x0 === RAIL + 6;
        inRows.forEach((r) => {
          const rowY = y + r.y;
          const pre = grid && context && context.pre;
          const prefix = hasRailSource ? 0 : inputStubW;
          // In the grid, contact anchors remain aligned in the shared column even when a
          // continuation square is drawn before them.
          const bodyX = pre ? pre.cx - (r.s.anchor || 0) - prefix : x + 10;
          const logicX = bodyX + prefix;
          mark(bx, rowY, { l: true, after: r.lastScope ? r.lastScope.line : 0 });
          if (hasRailSource) {
            s += line(RAIL, rowY, bodyX, rowY);
            mark(RAIL, rowY, { r: true, before: r.scope ? r.scope.line : 0 });
          } else {
            s +=
              netSquare(bodyX, rowY, b.n, b.ins[r.idx], 'i') + line(bodyX + 8, rowY, logicX, rowY);
            mark(bodyX + 8, rowY, {
              r: true,
              before: r.scope ? r.scope.line : 0,
            }); // the square that starts the row
          }
          // Tell a leading BRANCH in a rail-fed input SCOPE that the real rail is already
          // present, so it can fan directly from it rather than adding a second splitter.
          s +=
            r.s.draw(logicX, rowY, logicX, hasRailSource ? { leftRail: RAIL } : null) +
            line(logicX + r.s.w, rowY, bx, rowY);
        });
        return (
          s +
          drawBlock(b, bx, by, {
            ld: true,
            literal: (p) => p !== main,
            outputTarget: (pin) => {
              const output = b.outputs.find((candidate) => candidate.name === pin);
              return output ? output.target : null;
            },
          })
        );
      },
    };
  }

  /** Other instructions (math, compare, reset, move): a plain box with the keyword and operand. */
  function box(e) {
    const lines = [e.op, e.operand];
    const inner = Math.max(...lines.map((s) => s.length)) * CHAR_W + 24;
    const w = inner + 20;
    const h = lines.length * 15 + 12;
    return {
      w,
      anchor: w / 2,
      term: [10, w - 10],
      up: h / 2,
      down: h / 2,
      draw(x, y) {
        let s =
          line(x, y, x + 10, y) +
          line(x + w - 10, y, x + w, y) +
          rect('bx', x + 10, y - h / 2, inner, h, 3);
        lines.forEach((t, i) => {
          s += txt(x + 10 + inner / 2, y - h / 2 + 17 + i * 15, t, i === 0 ? 'b' : '');
        });
        return s;
      },
    };
  }

  // ---------- composite elements ----------

  /**
   * Right-hand ends of the side paths of a top-level fan. A fanned rung does not
   * end in one point, so the renderer joins each of these to the right rail.
   * `fan` fills it while drawing; the caller empties it before drawing a rung.
   */
  const ENDS = [];

  /** x of the left power rail of the rung being drawn, or null when unknown (see the SCOPE input rows). */
  let RAIL = null;

  // ---------- connection nodes ----------
  //
  // A node is a small dot in the middle of a stretch of wire between two neighbours: the left
  // power rail, a symbol, a pin of a function block, a vertical bar where paths split or join,
  // or the right power rail. While a rung is drawn, every such neighbour records where a wire
  // touches it (`mark`); `nodesSvg` then puts one node in the middle of each pair of
  // neighbours that are joined by wire. Nothing else is a node: not the neighbours themselves
  // (symbols, pins, bars, rails, the little squares that end a pin row), and not the wire
  // inside a symbol.
  //
  // A mark is { x, y, l, r, el, after, before }:
  //   l / r   a wire arrives from the left / leaves to the right at this point
  //   el      source line of the element whose left or right edge this is
  //   after   (bars) the source line of the group the bar closes: a node after it goes there
  const MARKS = [];
  // Body elements drawn inline for a main-pin SCOPE remember that SCOPE line, so the nodes
  // just inside the SCOPE's first/last element insert into the SCOPE body instead of next to
  // the block. WeakMap keeps the AST source clean.
  const SCOPE_ANCHORS = new WeakMap();
  function anchorScopeBody(sc) {
    const body = (sc && sc.body) || [];
    body.forEach((child, index) => {
      if (child && typeof child === 'object')
        SCOPE_ANCHORS.set(child, {
          line: sc.line,
          first: index === 0,
          last: index === body.length - 1,
        });
    });
  }
  let NODES = false;
  const setNodes = (on) => {
    NODES = !!on;
  };
  const mark = (x, y, props) => {
    if (NODES) MARKS.push(Object.assign({ x, y, l: false, r: false, el: 0, after: 0 }, props));
  };
  /** The left and right end of an element's symbol (`term`: offsets from its x), on the wire at `y`. */
  const markLeaf = (e, box, x, y) => {
    if (!NODES || !box.term || !e.line || e.type === 'Split' || e.type === 'Scope') return;
    const anchor = SCOPE_ANCHORS.get(e);
    mark(
      x + box.term[0],
      y,
      Object.assign(
        { l: true, el: e.line },
        anchor && anchor.first
          ? { before: anchor.line, preferScope: true }
          : null,
      ),
    );
    mark(
      x + box.term[1],
      y,
      Object.assign(
        { r: true, el: e.line },
        anchor && anchor.last
          ? { after: anchor.line, preferScope: true }
          : null,
      ),
    );
  };

  /** The last column of the rung being drawn in the grid: { x, w, end }. Coils go there. */
  let ZONE = null;

  /** Call before drawing a rung. `rail` is the x of its left power rail. */
  const resetEnds = (rail) => {
    ENDS.length = 0;
    MARKS.length = 0;
    RAIL = rail === undefined ? null : rail;
    ZONE = null;
  };

  /** Index where the run of coils at the end of `list[0..end)` starts. */
  function trailingOuts(list, end) {
    let p = end;
    while (p > 0 && (list[p - 1].type === 'Coil' || list[p - 1].type === 'NumberOut')) p--;
    return p;
  }

  /** Wire from `fromX` to a coil centred in the last column, then on to the end of the column. */
  function zoneCoils(box, fromX, y) {
    const at = Math.max(fromX, ZONE.x + (ZONE.w - box.w) / 2);
    return line(fromX, y, at, y) + box.draw(at, y) + line(at + box.w, y, ZONE.end, y);
  }

  /** The wire(s) that join the end of a rung's content to the right rail at x = `rail`. */
  const railEnds = (s, endX, rail, y) =>
    s.fanned ? ENDS.map((e) => line(e.x, e.y, rail, e.y)).join('') : line(endX, y, rail, y);

  /**
   * The connection nodes of the rung that was just drawn (call it after `railEnds`):
   * `rung` is the source line of the RUNG, `left` / `right` the x of its power rails and `y`
   * the height of its main wire. Returns '' unless nodes are switched on (`setNodes`).
   */
  function nodesSvg(s, rung, left, right, y) {
    if (!NODES) return '';
    const points = MARKS.slice();
    points.push({ x: left, y, l: false, r: true, el: 0, after: 0, rail: true });
    (s.fanned ? ENDS.map((e) => e.y) : [y]).forEach((ey) =>
      points.push({ x: right, y: ey, l: true, r: false, el: 0, after: 0, rail: true }),
    );
    // One row of wire at a time. Marks at the same place (a bar drawn by a group and again by the
    // fan that follows it, a rail drawn twice) are one point that has everything of both.
    const rows = new Map();
    points.forEach((p) => {
      const key = Math.round(p.y * 10);
      if (!rows.has(key)) rows.set(key, []);
      const row = rows.get(key);
      const same = row.find((q) => Math.abs(q.x - p.x) < 0.5);
      if (!same) return row.push(Object.assign({}, p));
      same.l = same.l || p.l;
      same.r = same.r || p.r;
      same.rail = same.rail || p.rail;
      same.el = same.el || p.el;
      same.after = same.after || p.after;
      same.before = same.before || p.before;
      same.preferScope = same.preferScope || p.preferScope;
    });
    let out = '';
    const seen = new Set();
    rows.forEach((row) => {
      row.sort((a, b) => a.x - b.x);
      for (let i = 0; i + 1 < row.length; i++) {
        const a = row[i];
        const b = row[i + 1];
        // Only wire joins them: a leaves to the right, b takes it in, and there is room.
        if (!a.r || !b.l || b.x - a.x < 12) continue;
        // Which element the new one goes next to: after the one on the left, else before the
        // one on the right, else after the group a bar belongs to. A rung without any element
        // is a rung of its own.
        let attr = null;
        if (a.preferScope && a.after) attr = ['data-node-after', a.after];
        else if (b.preferScope && b.before) attr = ['data-node-before', b.before];
        else if (a.el && a.r && !a.l) attr = ['data-node-after', a.el];
        else if (b.el && b.l && !b.r) attr = ['data-node-before', b.el];
        else if (a.after) attr = ['data-node-after', a.after];
        else if (a.before) attr = ['data-node-before', a.before];
        else if (b.after) attr = ['data-node-after', b.after];
        else if (b.before) attr = ['data-node-before', b.before];
        else if (a.rail && b.rail && rung) attr = ['data-node-rung', rung];
        if (!attr) continue;
        const cx = (a.x + b.x) / 2;
        const id = `${attr[0]}:${attr[1]}`;
        if (seen.has(id)) continue; // one place, one node (e.g. a wire drawn twice)
        seen.add(id);
        out +=
          `<g class="ld-node" ${attr[0]}="${attr[1]}">` +
          `<circle class="ld-node-hit" cx="${cx}" cy="${a.y}" r="9"/>` +
          `<circle class="ld-node-dot" cx="${cx}" cy="${a.y}" r="4"/></g>`;
      }
    });
    return out;
  }

  /**
   * The stacking order of the paths of a fan, top to bottom. What follows the SPLITs (the tail)
   * is not a SPLIT: it carries on along the main rung line, so it stands on the main line and
   * the SPLITs drop below it. The paths are then stacked bottom-up in source order, which puts
   * the tail on top. A fan without a tail keeps the source order, the first path on the main line.
   */
  const fanOrder = (paths, hasTail) => (hasTail ? paths.slice().reverse() : paths);

  /**
   * Consecutive SPLITs, and whatever follows them, are drawn as one vertical fan from the same point.
   * A path has a keyword line of its own only when it is a SPLIT. The main path (the tail) and the
   * coils before the SPLITs are named after their first element, which is an element of its own:
   * clicking it selects that element, and the whole path is selected through the dot that starts
   * it. Those paths are therefore always drawn `data-multi`, even when they hold one element.
   */
  function fan(sides, tail, top) {
    const items = sides.map((sp) => ({
      m: series(sp.body, top),
      range: [sp.line, sp.endLine],
      kind: 'split',
    }));
    if (tail.length)
      items.push({
        m: series(tail, top),
        range: [tail[0].line, tail[tail.length - 1].endLine],
        multi: true,
        kind: 'tail',
      });
    const ordered = fanOrder(items, tail.length > 0);
    const ms = ordered.map((it) => it.m);
    const ranges = ordered.map((it) => it.range);
    const multis = ordered.map((it) => !!it.multi);
    const kinds = ordered.map((it) => it.kind);
    const w = 30 + Math.max(...ms.map((m) => m.w));
    const ys = [0];
    for (let i = 1; i < ms.length; i++) ys.push(ys[i - 1] + rowStep(ms[i - 1].down, ms[i].up));
    const last = ms.length - 1;
    return {
      w,
      up: ms[0].up,
      down: ys[last] + ms[last].down,
      fanned: true,
      draw(x, y) {
        let s = line(x, y, x + 14, y) + line(x + 14, y, x + 14, y + ys[last]);
        ms.forEach((m, i) => {
          const yy = y + ys[i];
          s +=
            `<g class="fm" data-from="${ranges[i][0]}" data-to="${ranges[i][1]}" data-ld-kind="${kinds[i]}" data-ld-from="${ranges[i][0]}" data-ld-to="${ranges[i][1]}"${multis[i] ? ' data-multi="1"' : ''}>` +
            rect('fbox', x + 6, yy - m.up - 10, m.w + 30, m.up + m.down + 20, 6) +
            line(x + 14, yy, x + 30, yy) +
            m.draw(x + 30, yy) +
            circle('dot', x + 14, yy, 3) +
            circle('fhit', x + 14, yy, 9) +
            '</g>';
          mark(x + 14, yy, { l: i === 0, r: true }); // the bar: the wire comes in on the first row
          if (top && !m.fanned) ENDS.push({ x: x + 30 + m.w, y: yy });
        });
        return s;
      },
    };
  }

  /** SCOPEs of a block's pins are drawn by the block, on their own rows: which ones, and for whom. */
  function scopeMap(list) {
    const consumed = new Set();
    const scopesOf = new Map();
    list.forEach((e, i) => {
      if (!isBlock(e)) return;
      const base = blockInfo(e);
      const mine = [];
      for (let j = i + 1; j < list.length && list[j].type === 'Scope'; j++) {
        if (list[j].instance === base.n) mine.push(list[j]);
      }
      if (mine.length) {
        const info = blockInfo(e, mine);
        mine.forEach((sc) => {
          const j = list.indexOf(sc, i + 1);
          if (rowScope(info, sc)) consumed.add(j);
        });
        scopesOf.set(
          i,
          mine.filter((sc) => rowScope(info, sc)),
        );
      }
    });
    return { consumed, scopesOf };
  }

  /** Whether a branch ends with a JOIN group whose output can share its parent group's bus. */
  const endsWithJoinedGroup = (list) => {
    const last = list[list.length - 1];
    return !!(last && last.type === 'BranchGroup' && last.join);
  };

  /** Elements in a row. A SPLIT ends the row: it and everything after it become a fan. */
  function series(list, top, cols, opts) {
    const parts = [];
    let fanned = false;
    let splitAt = false;
    const mergeLastGroup = !!(opts && opts.mergeLastJoin && endsWithJoinedGroup(list));
    const { first: firstBlockIndex, last: lastBlockIndex } = blockEdges(list);
    const { consumed, scopesOf } = scopeMap(list);
    let leftDown = 0; // how far the elements before this one reach below the rung wire
    for (let i = 0; i < list.length; i++) {
      if (consumed.has(i)) continue;
      if (list[i].type === 'Split') {
        let j = i;
        while (j < list.length && list[j].type === 'Split') j++;
        parts.push(fan(list.slice(i, j), list.slice(j), top));
        fanned = true;
        splitAt = true;
        break;
      }
      const mergeLastJoin = mergeLastGroup && i === list.length - 1;
      const edge = isBlock(list[i])
        ? { first: i === firstBlockIndex, last: i === lastBlockIndex }
        : undefined;
      const layOpts = Object.assign(
        { first: parts.length === 0 },
        mergeLastJoin ? { groupCtl: { mergeToParent: true } } : {},
        edge ? { edge } : {},
      );
      parts.push(lay(list[i], top, scopesOf.get(i), leftDown, layOpts));
      leftDown = Math.max(leftDown, parts[parts.length - 1].down);
    }
    // A block with scope rows ends in several places, like a fan: each goes to the right rail.
    const rows = parts.some((p) => p.rows);
    if (top && rows) fanned = true;
    let w = 0;
    let up = 0;
    let down = 0;
    parts.forEach((p) => {
      w += p.w;
      up = Math.max(up, p.up);
      down = Math.max(down, p.down);
    });
    // With `cols` (the shared columns of the paths of a BRANCH group) element k is placed so
    // that its anchor, the centre of its symbol, is in column k: the symbols of different
    // paths line up whatever the lengths of their names.
    let pos = null;
    if (cols) {
      pos = [];
      let cx = 0;
      parts.forEach((p, k) => {
        pos.push(cx + cols[k].A - (p.anchor || 0));
        cx += cols[k].A + cols[k].B;
      });
      // The path fills its columns: the wire runs on to the end of the last one.
      w = cx;
    }
    return {
      w,
      up,
      down,
      fanned,
      parts,
      joinBusDown: mergeLastGroup ? parts[parts.length - 1].joinBusDown || 0 : 0,
      kind: parts.length === 1 ? parts[0].kind : undefined,
      anchor: parts.length ? (pos ? pos[0] : 0) + (parts[0].anchor || 0) : 0,
      draw(x, y, rowStart, context) {
        let s = '';
        const x0 = rowStart === undefined ? x : rowStart; // where the row starts: input rows of a block reach back to it
        if (pos) {
          const start = x;
          parts.forEach((p, k) => {
            if (start + pos[k] > x) s += line(x, y, start + pos[k], y);
            s += p.draw(start + pos[k], y, x0, context);
            x = start + pos[k] + p.w;
          });
          if (!fanned && !mergeLastGroup && start + w > x + 0.01) s += line(x, y, start + w, y);
          x = start + w;
        } else {
          parts.forEach((p) => {
            s += p.draw(x, y, x0, context);
            x += p.w;
          });
        }
        if (top && rows && !splitAt) ENDS.push({ x, y });
        return s;
      },
    };
  }

  // ---------- column grid (the layout of Siemens-style ladder editors) ----------

  const lineEnd = (n) => (n.endLine !== undefined ? n.endLine : n.line);

  /**
   * Plans a top-level rung for the column grid. Elements are placed by position: the first
   * element of every rung is in column 0, the next in column 1, and so on, so that the
   * contacts, blocks and coils of different rungs line up. The coils that end a rung (and the
   * coils on the paths of a fan, and those that read the output pins of a block) go in the
   * last column, next to the right power rail.
   *
   * Returns `{ n, cells, needZone, zoneW, layout(grid) }`; `gridColumns` combines the plans of
   * all rungs into one `grid`, and `layout(grid)` gives the box of the rung in that grid.
   */
  function planRung(source, pitch) {
    const { consumed, scopesOf } = scopeMap(source);
    // A SCOPE on a main pin is drawn inline, without a frame: its body is part of the rung.
    // (The SCOPEs of the other pins belong to their block and are drawn as its rows.)
    const entries = [];
    const firstSplitSourceIndex = source.findIndex((e) => e.type === 'Split');
    source.forEach((e, i) => {
      if (consumed.has(i)) {
        // SCOPEs before the fan belong to the block laid out in the head section and are
        // supplied through `scopesOf`. A SCOPE after the SPLIT belongs to the fan's tail;
        // keep that node intact so the tail's own `series()` call can attach it to its block.
        // Dropping it here made side-branch scopes render correctly while silently removing
        // equivalent scopes from the final/main path.
        if (firstSplitSourceIndex >= 0 && i > firstSplitSourceIndex) entries.push({ e, i });
        return;
      }
      if (e.type === 'Scope') {
        anchorScopeBody(e);
        e.body.forEach((c) => entries.push({ e: c, i: -1 }));
      } else entries.push({ e, i });
    });
    const list = entries.map((x) => x.e);
    const { first: firstBlockIndex, last: lastBlockIndex } = blockEdges(list);
    const splitAt = list.findIndex((e) => e.type === 'Split');
    const hasFan = splitAt >= 0;
    const outStart = trailingOuts(list, hasFan ? splitAt : list.length);
    const outs = list.slice(outStart, hasFan ? splitAt : list.length);

    // The fan: the coils before the SPLITs, each SPLIT and what follows them are its paths.
    let fan = null;
    if (hasFan) {
      let j = splitAt;
      while (j < list.length && list[j].type === 'Split') j++;
      const tail = list.slice(j);
      const raw = [];
      if (outs.length)
        raw.push({
          body: outs,
          from: outs[0].line,
          to: lineEnd(outs[outs.length - 1]),
          multi: true,
          kind: 'outs',
        });
      list
        .slice(splitAt, j)
        .forEach((sp) => raw.push({ body: sp.body, from: sp.line, to: sp.endLine, kind: 'split' }));
      if (tail.length)
        raw.push({
          body: tail,
          from: tail[0].line,
          to: lineEnd(tail[tail.length - 1]),
          multi: true,
          kind: 'tail',
        });
      const paths = fanOrder(raw, tail.length > 0).map((r) => {
        const p = trailingOuts(r.body, r.body.length);
        const rest = series(r.body.slice(0, p), false);
        const coil = p < r.body.length ? series(r.body.slice(p), false) : null;
        return {
          rest,
          coil,
          from: r.from,
          to: r.to,
          multi: !!r.multi,
          kind: r.kind,
          up: Math.max(rest.up, coil ? coil.up : 0),
          down: Math.max(rest.down, coil ? coil.down : 0),
        };
      });
      const ys = [0];
      for (let i = 1; i < paths.length; i++)
        ys.push(ys[i - 1] + rowStep(paths[i - 1].down, paths[i].up));
      const last = paths.length - 1;
      const coilOnly = paths.every((p) => p.rest.w === 0);
      // A split that opens the rung would put its bar right against the power rail, so the
      // bar stands a little way in (a coil-only fan keeps its bar at the coil column).
      const lead = outStart === 0 && !coilOnly ? FAN_LEAD : 0;
      fan = {
        paths,
        ys,
        coilOnly,
        pitch,
        lead,
        // What the paths hold besides coils takes whole columns after the bar.
        w: coilOnly
          ? 16
          : colsFor(Math.max(...paths.map((p) => p.rest.w)) + 20 + lead, pitch) * pitch,
        up: paths[0].up,
        down: ys[last] + paths[last].down,
      };
    }
    const coilBox = !hasFan && outs.length ? series(outs, false) : null;

    // A BRANCH group directly followed by the fan: the JOIN bar of the group is also the bar of
    // the fan (as in Siemens), and path i leaves on the row of branch i.
    const mergeGroup = hasFan && outStart > 0 && list[outStart - 1].type === 'BranchGroup';
    let groupCtl;
    if (mergeGroup) {
      const ext = group(list[outStart - 1]).ext;
      const rows = Math.max(ext.length, fan.paths.length);
      const at = (i, k) => Math.max(ext[i] ? ext[i][k] : 0, fan.paths[i] ? fan.paths[i][k] : 0);
      const ys = [0];
      for (let i = 1; i < rows; i++) ys.push(ys[i - 1] + rowStep(at(i - 1, 'down'), at(i, 'up')));
      const np = fan.paths.length;
      fan.ys = ys.slice(0, np);
      fan.merged = true;
      fan.nb = ext.length;
      fan.w = fan.coilOnly
        ? 16
        : colsFor(Math.max(...fan.paths.map((p) => p.rest.w)) + 20, pitch) * pitch;
      fan.down = fan.ys[np - 1] + fan.paths[np - 1].down;
      groupCtl = { merged: true, ys: ys.slice(0, ext.length), bus: ys[rows - 1] };
    }

    // The heads are laid out twice: the second pass knows how far later rung content reaches
    // down, so the last block can stretch its output-pin rows below that content before they
    // continue to the right power rail.
    const idxs = [];
    for (let i = 0; i < outStart; i++) idxs.push(i);
    const buildHeads = (afterDown) => {
      const boxes = [];
      let leftDown = 0;
      idxs.forEach((i, k) => {
        const rightDown = afterDown ? afterDown[k] : Infinity;
        const b = lay(list[i], true, scopesOf.get(entries[i].i), leftDown, {
          grid: true,
          first: k === 0,
          rightDown,
          edge: isBlock(list[i])
            ? { first: i === firstBlockIndex, last: i === lastBlockIndex }
            : undefined,
          groupCtl: mergeGroup && i === outStart - 1 ? groupCtl : undefined,
        });
        boxes.push(b);
        leftDown = Math.max(leftDown, b.down);
      });
      return boxes;
    };
    const first = buildHeads(null);
    const trailDown = Math.max(fan ? fan.down : 0, coilBox ? coilBox.down : 0);
    const afterDown = first.map((b, k) =>
      Math.max(trailDown, 0, ...first.slice(k + 1).map((q) => q.down)),
    );
    const boxes = buildHeads(afterDown);

    // Cells: one per column, left to right. A block whose input pins have rows of their own
    // takes the column of the element before it (or gets a column of its own at the start
    // of the rung) so that these rows stand in one column with it.
    // A cell has `anchor`, the x of the centre of its first symbol; the cells of a column line
    // up on their anchors, `padL` and `padR` being what they need on either side of it. A block
    // is padded to be symmetric, so that it stands in the middle of its column.
    const cells = [];
    const cellOf = (b, pre) => {
      const anchor = b.anchor || 0;
      let padL = anchor;
      let padR = b.w - anchor;
      if (b.lead !== undefined) padL -= Math.min(b.labelW || 0, LABEL_ROOM);
      return { box: b, padL, padR, anchor, pre, edge: !!b.edge };
    };
    boxes.forEach((b) => {
      let pre;
      if (b.preW > 0) {
        if (!cells.length) cells.push({ box: null, padL: 0, padR: 0, anchor: 0 });
        pre = cells.length - 1;
        cells[pre].padL = Math.max(cells[pre].padL, b.preLead);
        cells[pre].padR = Math.max(cells[pre].padR, b.preRest);
      }
      cells.push(cellOf(b, pre));
    });
    if (fan && mergeGroup) {
      // The fan leaves the JOIN bar of the group before it: it only needs room of its own
      // when its paths hold more than coils.
      const c = cells[cells.length - 1];
      c.fan = fan;
      if (!fan.coilOnly) c.padR += fan.w;
    } else if (fan) {
      // Coils only: the bar of the fan stands on the boundary of the coil column.
      cells.push({ fan, padL: 0, padR: fan.w, anchor: 0, edge: true, zoneFan: fan.coilOnly });
    }
    // A cell takes whole columns. A cell that is centred (a symbol, a block) is centred in them;
    // an edge cell (a BRANCH group, a fan) starts on the boundary of its first column.
    cells.forEach((c) => {
      if (c.zoneFan) c.span = 0;
      else if (c.edge) c.span = colsFor(c.padL + c.padR, pitch);
      else {
        const isFb = c.box && c.box.lead !== undefined;
        c.span = Math.max(isFb ? BLOCK_MIN_COLS : 1, colsFor(2 * Math.max(c.padL, c.padR), pitch));
      }
    });
    const nCols = cells.reduce((n, c) => n + c.span, 0);

    const zoneW = Math.max(
      coilBox ? coilBox.w : 0,
      ...(fan ? fan.paths.map((p) => (p.coil ? p.coil.w : 0)) : [0]),
      ...boxes.map((b) => b.coilW || 0),
    );
    const needZone = zoneW > 0;
    const up = Math.max(0, ...boxes.map((b) => b.up), fan ? fan.up : 0, coilBox ? coilBox.up : 0);
    const down = Math.max(
      0,
      ...boxes.map((b) => b.down),
      fan ? fan.down : 0,
      coilBox ? coilBox.down : 0,
    );
    const fanned = hasFan || boxes.some((b) => b.rows);

    return {
      n: nCols,
      cells,
      needZone,
      zoneW,
      layout(grid) {
        const P = grid.P;
        const starts = [];
        let col = 0;
        cells.forEach((c) => {
          starts.push(col);
          col += c.span;
        });
        return {
          w: grid.W,
          up,
          down,
          fanned,
          draw(x, y) {
            // The coil column is the last one; the coils are centred in it, so the gap to the
            // right power rail mirrors the gap between the left rail and the first contact.
            ZONE = { x: x + grid.W - grid.zoneW, w: grid.zoneW, end: x + grid.W };
            let s = '';
            let mainEnd = x;
            // The x of the centre of a cell's column(s): a symbol or a block stands there (cells
            // line up on their anchors, the centre of the first symbol). An edge cell starts on
            // the boundary and keeps its anchor `padL` from it.
            const centreOf = (i) => {
              const c = cells[i];
              const left = x + starts[i] * P;
              return c.edge ? left + c.padL : left + (c.span * P) / 2;
            };
            const ats = cells.map((c, i) => {
              if (c.zoneFan) return ZONE.x;
              if (c.box) return centreOf(i) - c.anchor;
              if (!c.fan) return centreOf(i); // only holds the input rows of the block after it
              return x + starts[i] * P;
            });
            cells.forEach((c, i) => {
              if (c.box) {
                const at = ats[i];
                const ctx = c.pre === undefined ? undefined : { pre: { cx: centreOf(c.pre) } };
                s += line(mainEnd, y, at, y) + c.box.draw(at, y, x, ctx);
                mainEnd = at + c.box.w;
                if (c.fan) {
                  s += drawFan(c.fan, mainEnd, y, null);
                  mainEnd = null;
                }
              } else if (c.fan) {
                s += drawFan(c.fan, ats[i], y, mainEnd);
                mainEnd = null;
              }
            });
            if (mainEnd !== null) {
              s += coilBox ? zoneCoils(coilBox, mainEnd, y) : line(mainEnd, y, ZONE.end, y);
              if (fanned) ENDS.push({ x: ZONE.end, y });
            }
            ZONE = null;
            return s;
          },
        };
      },
    };
  }

  /**
   * Plans a top-level rung for the column grid. The plan is built once the pitch of the whole
   * program is known (`gridColumns` calls `build(pitch)`), because the width of a BRANCH group
   * and the number of columns of every cell depend on it. `minPitch` is the widest symbol.
   */
  function gridRung(source) {
    const plan = {
      minPitch: widestLeaf(source),
      n: 0,
      cells: [],
      needZone: false,
      zoneW: 0,
      build(pitch) {
        const before = PITCH;
        PITCH = pitch;
        try {
          const p = planRung(source, pitch);
          plan.n = p.n;
          plan.cells = p.cells;
          plan.needZone = p.needZone;
          plan.zoneW = p.zoneW;
          plan.layout = p.layout;
        } finally {
          PITCH = before;
        }
        return plan;
      },
      layout() {
        throw new Error('gridRung: call gridColumns() before layout()');
      },
    };
    return plan;
  }

  /** The fan of a grid rung: a bar at x + 14, and the paths, each ending in the last column. */
  function drawFan(fan, x0, y, mainEnd) {
    const { paths, ys, merged } = fan;
    // The bar stands `lead` in from the start of the fan's columns; the paths are centred in
    // what is left of them.
    const lead = fan.lead || 0;
    const x = x0 + lead;
    const fanW = fan.w - lead;
    // Merged with a BRANCH group: the bar is the group's JOIN bar, at x, and is drawn by it.
    // The bar stands at x, on a column boundary (merged: it is the JOIN bar of the group).
    const start = x + 16;
    let s = merged ? '' : line(mainEnd, y, x, y) + line(x, y, x, y + ys[ys.length - 1]);
    paths.forEach((p, i) => {
      const yy = y + ys[i];
      // What a path holds besides its coils is centred in the columns after the bar, like the
      // cells of the main row (a path without any logic is just a wire to the coil column).
      const restX = p.rest.w === 0 ? start : x + (fanW - p.rest.w) / 2;
      const restEnd = restX + p.rest.w;
      let end = restEnd;
      let wires;
      if (p.coil) {
        wires = zoneCoils(p.coil, restEnd, yy);
        end = Math.max(restEnd, ZONE.x + (ZONE.w - p.coil.w) / 2) + p.coil.w;
      } else {
        wires = line(restEnd, yy, ZONE.end, yy);
      }
      s +=
        `<g class="fm" data-from="${p.from}" data-to="${p.to}" data-ld-kind="${p.kind}" data-ld-from="${p.from}" data-ld-to="${p.to}"${p.multi ? ' data-multi="1"' : ''}>` +
        rect('fbox', x + 6, yy - p.up - 10, end - x - 6, p.up + p.down + 20, 6) +
        line(x, yy, start, yy) +
        (restX > start ? line(start, yy, restX, yy) : '') +
        p.rest.draw(restX, yy) +
        wires +
        (merged && i < fan.nb ? '' : circle('dot', x, yy, 3)) +
        circle('fhit', x, yy, 9) +
        '</g>';
      // The bar of the fan: the wire comes in on the first row, every path leaves from it.
      // (Merged with a group, the bar is the group's JOIN bar and the group marks it too.)
      mark(x, yy, { l: i === 0 && !merged, r: true });
      ENDS.push({ x: ZONE.end, y: yy });
    });
    return s;
  }

  /**
   * The columns shared by all rungs of a program, TIA-style: every column has the same width
   * `P` (the pitch), so contacts, blocks and coils of different rungs stand on the same x
   * whatever their names or neighbours are. The logic takes as many columns as the longest rung
   * needs (at least MIN_COLS), then comes the coil column(s), at the same place in every rung.
   * `minW` is the least total width.
   */
  function gridColumns(plans, minW) {
    const P = Math.max(PITCH_MIN, snapUp(Math.max(0, ...plans.map((p) => p.minPitch || 0)), GRID));
    plans.forEach((p) => p.build(P));
    const logic = Math.max(MIN_COLS, ...plans.map((p) => p.n));
    const zoneCols = Math.max(1, ...plans.map((p) => (p.needZone ? colsFor(p.zoneW, P) : 1)));
    let total = logic + zoneCols;
    if (minW && total * P < minW) total = Math.ceil(minW / P);
    return { P, N: total - zoneCols, W: total * P, zoneW: zoneCols * P, zoneCols };
  }

  /** A BRANCH group: parallel paths between two vertical bars, optionally closed by a JOIN. */
  function group(g, ctl) {
    const branchOpts = { mergeLastJoin: !!g.join };
    let bs = g.branches.map((b) => series(b.body, undefined, undefined, branchOpts));
    // The paths share columns: element k of every path is in column k. Every column is a whole
    // number of PITCH wide (the same cells as the rung around the group), so the symbols of
    // different paths line up whatever the lengths of their names. A symbol is centred in its
    // column; an element that is not symmetric (a nested group) starts at the column's edge.
    const cols = [];
    bs.forEach((b) =>
      b.parts.forEach((p, k) => {
        const a = p.anchor || 0;
        cols[k] = cols[k] || { A: 0, B: 0 };
        cols[k].A = Math.max(cols[k].A, a);
        cols[k].B = Math.max(cols[k].B, p.w - a);
      }),
    );
    cols.forEach((c, k) => {
      const W = colsFor(c.A + c.B, PITCH) * PITCH;
      cols[k] = Math.abs(c.A - c.B) < 1 ? { A: W / 2, B: W / 2 } : { A: c.A, B: W - c.A };
    });
    bs = g.branches.map((b) => series(b.body, undefined, cols, branchOpts));
    // The vertical bars stand on the column boundaries: no padding between a bar and the
    // first/last column, and two groups side by side share the bar between them.
    const pad = 0;
    const inner = Math.max(44, ...bs.map((b) => b.w));
    // `ctl` is set when the group's JOIN bar is also the bar of the output fan that follows it
    // (the Siemens look): `ys` are the shared row offsets, `bus` how far the bar reaches down.
    const merged = !!(ctl && ctl.merged);
    const mergeToParent = !!(ctl && ctl.mergeToParent);
    const compact = merged || mergeToParent;
    const w = compact ? pad + inner : inner + 2 * pad;
    const ys = [0];
    for (let i = 1; i < bs.length; i++) ys.push(ys[i - 1] + rowStep(bs[i - 1].down, bs[i].up));
    if (ctl && ctl.ys) ctl.ys.forEach((v, i) => (ys[i] = v));
    const last = bs.length - 1;
    const bus = Math.max(
      ctl && ctl.bus !== undefined ? ctl.bus : ys[last],
      ...bs.map((b, i) => ys[i] + (b.joinBusDown || 0)),
    );
    const joinBusDown = Math.max(...bs.map((b, i) => ys[i] + (b.joinBusDown || 0)));
    return {
      w,
      edge: true, // not centred in its column: it starts on the column boundary
      anchor: pad + (bs[0].anchor || 0),
      joinBusDown,
      ext: bs.map((b) => ({ up: b.up, down: b.down })),
      up: bs[0].up,
      down: ys[last] + bs[last].down + (g.join ? 20 : 0),
      draw(x, y, x0, context) {
        // The first branch group in a rung starts directly from the left rail.
        // The same applies to a leading branch inside an input SCOPE when that
        // pin row is itself fed from the left rail. In both cases the rail is
        // already the shared source, so an inner vertical splitter is redundant.
        // Groups later in a row (or in a branch) retain their local splitter.
        // (positions come from sums of name-dependent widths: compare with a tolerance)
        const same = (a, b) => Math.abs(a - b) < 0.01;
        const rungRail = RAIL !== null && same(x, RAIL + 6) && same(x0, RAIL + 6);
        const scopeRail = context && context.leftRail !== undefined && same(x, x0);
        const fromRail = rungRail || scopeRail;
        const sourceRail = scopeRail ? context.leftRail : RAIL;
        const localBusX = x + pad + inner;
        // Nested JOIN groups can send every branch directly to the parent group's bus.
        // Their own bars are then omitted, leaving one continuous convergence line.
        const busX =
          mergeToParent && context && context.joinBusX !== undefined ? context.joinBusX : localBusX;
        let s =
          (scopeRail ? line(sourceRail, y, x + pad, y) : pad ? line(x, y, x + pad, y) : '') +
          (compact || localBusX >= x + w ? '' : line(localBusX, y, x + w, y));
        if (!fromRail) {
          s += line(x + pad, y, x + pad, y + ys[last]);
        }
        if (!mergeToParent) s += line(localBusX, y, localBusX, y + bus);
        // A narrow grip on the convergence bar drags the whole parallel group. It sits under
        // the branch dots and contents, so selecting an individual path still wins.
        if (!mergeToParent)
          s += `<rect class="ld-group-grip" data-ld-group="${g.line}" x="${
            localBusX - 6
          }" y="${y - 8}" width="12" height="${bus + 16}" rx="4"/>`;
        bs.forEach((b, i) => {
          const yy = y + ys[i];
          const br = g.branches[i];
          // The frame goes first so its transparent, pointer-active area sits behind the
          // branch's elements: empty space and the border start a path drag, the symbols
          // themselves keep their own editing and move-to-node drags.
          let path =
            `<g class="fm" data-from="${br.line}" data-to="${br.endLine}">` +
            rect('fbox', x + pad - 8, yy - b.up - 8, inner + 16, b.up + b.down + 16, 6) +
            (fromRail ? '' : circle('dot', x + pad, yy, 3)) +
            circle('fhit', scopeRail ? sourceRail : fromRail ? RAIL : x + pad, yy, 8) +
            '</g>';
          if (fromRail && i > 0) {
            path += line(scopeRail ? sourceRail : RAIL, yy, x + pad, yy);
          }
          const mergeChild = !!(g.join && endsWithJoinedGroup(g.branches[i].body));
          const branchContext = mergeChild
            ? Object.assign({}, context || {}, { joinBusX: busX })
            : context;
          path +=
            b.draw(x + pad, yy, undefined, branchContext) +
            (b.fanned || mergeChild || x + pad + b.w >= busX - 0.01
              ? ''
              : line(x + pad + b.w, yy, busX, yy));
          // Left end of the path: the rail itself, or the bar where the paths split. Right end:
          // the bar where they join (the wire goes on from it on the first row only). A bar
          // carries the group's line, so a node after the group has a place even with nothing
          // after it.
          if (fromRail) mark(scopeRail ? sourceRail : RAIL, yy, { r: true });
          else mark(x + pad, yy, { l: i === 0, r: true });
          mark(busX, yy, { l: true, r: i === 0, after: g.line });
          // The whole path (its drawing and its frame) moves as one when branches are swapped.
          s +=
            `<g class="ld-path" data-ld-kind="branch" data-ld-from="${br.line}" data-ld-to="${br.endLine}" data-ld-group="${g.line}">` +
            path +
            '</g>';
        });
        if (g.join) {
          const label = `JOIN ${g.join.op}`;
          const labelY = y + ys[last] + bs[last].down + 13;
          const labelW = label.length * CHAR_W + 8;
          const drawJoin =
            hit(busX - labelW, labelY - 15, labelW, 20) + txt(busX, labelY, label, 'm', 'end');
          // Give JOIN its own data-line wrapper so it can be selected/deleted without
          // selecting the whole BRANCH group. Parsed source always supplies this line;
          // the fallback keeps programmatically-created ASTs renderable too.
          s += Number.isFinite(g.join.line) ? lineGroup(g.join.line, drawJoin) : drawJoin;
        }
        return s;
      },
    };
  }

  /** A single SPLIT outside a fan: a side path that drops below the wire. */
  function split(sp) {
    const s = series(sp.body);
    const d = 22 + s.up;
    const w = s.w + 30;
    return {
      w,
      up: 0,
      down: d + s.down,
      draw(x, y) {
        return (
          line(x, y, x + w, y) +
          circle('dot', x + 15, y, 3) +
          line(x + 15, y, x + 15, y + d) +
          line(x + 15, y + d, x + 30, y + d) +
          s.draw(x + 30, y + d) +
          txt(x + 21, y - 6, 'SPLIT', 'm', 'start')
        );
      },
    };
  }

  /** A SCOPE is a source-level connection only; its body is drawn without a frame or label. */
  function scope(sc) {
    anchorScopeBody(sc);
    return series(sc.body);
  }

  /** Lays out one element and wraps its drawing so a click selects its source line. */
  function lay(e, top, scopes, leftDown, opts) {
    const l = layoutElement(e, top, scopes, leftDown, opts);
    const drawBody = l.draw;
    l.draw = (x, y, x0, context) => {
      // A function block is selected by its own outline only: the logic wired to its pins
      // (and any SCOPE rows) belongs to other source lines and stays outside the highlight.
      const box = l.hitBox ? l.hitBox(x, y) : { x, y: y - l.up, w: l.w, h: l.up + l.down };
      markLeaf(e, l, x, y);
      const inner = hit(box.x, box.y, box.w, box.h) + drawBody(x, y, x0, context);
      // The whole BRANCH group is one draggable element; the marker lets CSS show that its
      // exposed edges and convergence bar belong to the group rather than to one path.
      return e.type === 'BranchGroup'
        ? `<g data-line="${e.line}" data-ld-group-block="1">${inner}</g>`
        : lineGroup(e.line, inner);
    };
    return l;
  }

  function layoutElement(e, top, scopes, leftDown, opts) {
    switch (e.type) {
      case 'Contact':
      case 'Edge':
        return contact(e);
      case 'Not':
        return notElement();
      case 'NumberIn':
        return numberIn(e);
      case 'Coil':
        return coil(e);
      case 'NumberOut':
        return numberOut(e);
      case 'BranchGroup':
        return group(e, opts && opts.groupCtl);
      case 'Split':
        return split(e);
      case 'Scope':
        return scope(e);
      default:
        return isBlock(e) ? fbBlock(e, scopes || [], top, leftDown || 0, opts) : box(e);
    }
  }

  return {
    series,
    gridRung,
    gridColumns,
    railEnds,
    nodesSvg,
    resetEnds,
    setTypes,
    setNodes,
    ENDS,
    PITCH_MIN,
    ROW_PITCH,
    MIN_COLS,
    BLOCK_MIN_COLS,
  };
});
