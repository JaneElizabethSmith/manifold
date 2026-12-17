/*
 * IEC 61499 blocks (.hd) as SVG. Pure: AST in, SVG string out, no DOM.
 *
 *   renderHolon(node, { layoutDocument, resolveBlock, resolveProgram, resolveType }) -> { out, w, h }
 *
 * BASIC and SERVICE blocks are drawn as the block symbol:
 *
 *      stub  +--------------------+  stub
 *   event ---| in : type  out : t |--- event      events in the top part, one row each
 *            +---+            +---+
 *                |  <name>    |                    the name sits in the neck
 *            +---+            +---+
 *   data  ---| in : type  out : t |--- data       variables in the bottom part
 *            +--------------------+
 *
 * Input pins are on the left and output pins on the right. A name is shown with its type in
 * a smaller font. In a BASIC block a CONNECT from an event to variables of the same side is
 * drawn as a vertical association line with a small square on the event and on each variable.
 *
 * Under a BASIC block's symbol the ECC is drawn as a state chart (see ecc.js), followed by a
 * three-column data-flow view: ALGORITHMS, local VAR (with expanded STRUCT members), and PORTS
 * (VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT). CONNECT statements are drawn between the matching pins.
 *
 * Adapter bundles (see hd-bundles.js): the layout can say that several wires between two instances
 * are drawn as one. A collapsed bundle hides the pins that only its wires use, shows a plug (filled,
 * output side) on the first block and a socket (hollow, input side) on the second, and joins them
 * with one orange wire. An expanded bundle (its own flag or the layout's `expandAdapters`) draws all
 * pins and wires as usual, and marks the wires that belong to a bundle. The source never changes.
 *
 * A COMPOSITE is drawn as the same outline, larger, with its own pins on the border and the
 * instances placed inside; the wires are orthogonal. Positions and the size of the outline
 * come from the layout document (see hd-layout.js); missing ones are placed automatically.
 * `resolveBlock(typeName)` may return the parsed block of an instance's type. Predefined
 * IEC 61499 event-block interfaces are also resolved from hd-event-blocks.js; other unresolved
 * instances show only the pins that the CONNECT lines use.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./svg.js'), require('./hd-layout.js'), require('./ecc.js'), require('./fbd-layout.js'), require('../hd-event-blocks.js'), require('../hd-bundles.js'));
  else (root.IEC = root.IEC || {}).holon = factory(root.IEC.svg, root.IEC.hdLayout, root.IEC.ecc, root.IEC.fbdLayout, root.IEC.hdEventBlocks, root.IEC.hdBundles);
})(typeof self !== 'undefined' ? self : this, function (svg, hdLayout, ecc, fbdLayout, eventBlocks, bundles) {
  'use strict';

  const { line, txt, rect, esc } = svg;

  const ROW = 28; // height of one pin row
  const PAD = 14; // space above the first and below the last row of a part
  const NECK_H = 56; // the part between events and variables that carries the name
  const NOTCH = 34; // how far the neck steps in
  const NAME_W = 7.3; // one character of 12px monospace
  const SMALL_W = 6.2; // one character of the small type text
  const PIN_BOX = 12; // composite border pins and association squares
  const BASE_STUB = 26;
  const LANE = 11;
  const HOLON_KINDS = { BasicBlock: 'BASIC', CompositeBlock: 'COMPOSITE', ServiceBlock: 'SERVICE' };
  const plugKey = (b) => `Plug#${b.index}`;
  const socketKey = (b) => `Socket#${b.index}`;
  const GLYPH = 10; // the plug and socket glyphs of a collapsed bundle

  const wireClass = (kind) => (kind === 'event' ? 'hd-event-wire' : kind === 'adapter' ? 'hd-adapter-wire' : 'hd-data-wire');
  const handleClass = (kind) => (kind === 'event' ? 'hd-event-route-handle' : kind === 'adapter' ? 'hd-adapter-route-handle' : 'hd-data-route-handle');

  // ------------------------------------------------------------ models

  /** The pins of a block node as lists, in declaration order. */
  function modelOf(node) {
    const m = { name: node.name, events: { in: [], out: [] }, data: { in: [], out: [] }, ports: [], locals: [], connects: [] };
    (node.body || []).forEach((item) => {
      if (item.type === 'EventBlock')
        item.events.forEach((e) =>
          m.events[item.direction === 'input' ? 'in' : 'out'].push({ name: e.name, type: e.eventType, line: e.line }),
        );
      else if (item.type === 'VarBlock') {
        if (item.kind === 'VAR_INPUT' || item.kind === 'VAR_OUTPUT' || item.kind === 'VAR_IN_OUT')
          item.vars.forEach((v) => {
            const direction = item.kind === 'VAR_INPUT' ? 'input' : item.kind === 'VAR_OUTPUT' ? 'output' : 'inout';
            const port = { name: v.name, type: v.typeRef, kind: item.kind, direction, line: v.line };
            m.ports.push(port);
            if (direction === 'input' || direction === 'inout')
              m.data.in.push({ name: v.name, type: v.typeRef, line: v.line });
            if (direction === 'output' || direction === 'inout')
              m.data.out.push({ name: v.name, type: v.typeRef, line: v.line });
          });
        else if (item.kind === 'VAR') item.vars.forEach((v) => m.locals.push({ name: v.name, type: v.typeRef, line: v.line }));
      } else if (item.type === 'Connect') m.connects.push(item);
    });
    return m;
  }

  /** The WITH associations of a BASIC block: event -> variables of the same side. */
  function associations(m) {
    const out = { in: [], out: [] };
    ['in', 'out'].forEach((side) => {
      const byEvent = {};
      const linesOf = {}; // the source lines of the CONNECTs that make up one association
      m.connects.forEach((c) => {
        const from = c.from.replace(/^self\./, '');
        if (!m.events[side].some((e) => e.name === from)) return;
        c.to.forEach((t) => {
          const v = t.replace(/^self\./, '');
          if (m.data[side].some((d) => d.name === v)) {
            (byEvent[from] = byEvent[from] || []).push(v);
            const l = (linesOf[from] = linesOf[from] || []);
            if (c.line && l.indexOf(c.line) < 0) l.push(c.line);
          }
        });
      });
      m.events[side].forEach(
        (e) => byEvent[e.name] && out[side].push({ event: e.name, vars: byEvent[e.name], lines: linesOf[e.name] || [] }),
      );
    });
    return out;
  }

  /**
   * A model for an instance inside a composite: from its resolved block when known, otherwise
   * from the pins the CONNECT lines use (a pin used as a target is an input, as a source an output).
   */
  function baseInstanceModel(inst, own, opts) {
    const resolved = (opts.resolveBlock ? opts.resolveBlock(inst.type) : null) || (eventBlocks && eventBlocks.resolve(inst.type));
    if (resolved && HOLON_KINDS[resolved.type]) {
      const m = modelOf(resolved);
      m.title = inst.type;
      m.resolved = true;
      return m;
    }
    const m = { name: inst.name, title: inst.type, events: { in: [], out: [] }, data: { in: [], out: [] }, resolved: false };
    const kindOf = (ref) => {
      const pin = ref.replace(/^self\./, '');
      const e = own.events.in.concat(own.events.out).find((x) => x.name === pin);
      if (e && (ref.indexOf('.') < 0 || ref.indexOf('self.') === 0)) return { kind: 'event', type: e.type };
      const d = own.data.in.concat(own.data.out).find((x) => x.name === pin);
      if (d && (ref.indexOf('.') < 0 || ref.indexOf('self.') === 0)) return { kind: 'data', type: d.type };
      return null;
    };
    const add = (ref, other, side) => {
      const [owner, pin] = ref.split('.');
      if (owner !== inst.name || !pin) return;
      const k = kindOf(other) || { kind: 'data', type: '?' };
      const list = k.kind === 'event' ? m.events[side] : m.data[side];
      if (!list.some((p) => p.name === pin)) list.push({ name: pin, type: k.type });
    };
    own.connects.forEach((c) => {
      add(c.from, c.to[0], 'out');
      c.to.forEach((t) => add(t, c.from, 'in'));
    });
    return m;
  }

  /**
   * The model of an instance as drawn: the pins that only collapsed bundles use are left out and
   * the plugs and sockets of those bundles are added as one extra row each.
   */
  function instanceModel(inst, own, opts, view) {
    const m = baseInstanceModel(inst, own, opts);
    m.adapters = { socket: [], plug: [] };
    if (!view) return m;
    const keep = (list) => list.filter((p) => !view.hidden.has(`${inst.name}.${p.name}`));
    m.events.in = keep(m.events.in);
    m.events.out = keep(m.events.out);
    m.data.in = keep(m.data.in);
    m.data.out = keep(m.data.out);
    (view.rows[inst.name] || []).forEach((r) => m.adapters[r.role].push(r));
    return m;
  }

  // ------------------------------------------------------------ the symbol

  const labelW = (p) => p.name.length * NAME_W + (p.type ? (p.type.length + 2) * SMALL_W + 6 : 0);
  const maxLabel = (list) => list.reduce((w, p) => Math.max(w, labelW(p)), 0);

  /** Geometry of a block symbol, relative to its own top-left corner. */
  function layoutSymbol(m, assoc) {
    const nEI = m.events.in.length;
    const nEO = m.events.out.length;
    const nDI = m.data.in.length;
    const nDO = m.data.out.length;
    const ad = m.adapters || { socket: [], plug: [] };
    const adapterRows = Math.max(ad.socket.length, ad.plug.length);
    const dataRows = Math.max(nDI, nDO, 1);
    const topH = Math.max(nEI, nEO, 1) * ROW + PAD;
    // the plug and socket of a bundle are one more band under the variables
    const botH = dataRows * ROW + PAD + (adapterRows ? adapterRows * ROW + PAD / 2 : 0);
    const left = Math.max(maxLabel(m.events.in), maxLabel(m.data.in), maxLabel(ad.socket));
    const right = Math.max(maxLabel(m.events.out), maxLabel(m.data.out), maxLabel(ad.plug));
    const title = m.title || m.name;
    const w = Math.round(Math.max(190, left + right + 44, title.length * NAME_W + 2 * NOTCH + 20));
    const lanes = { in: assoc ? assoc.in.length : 0, out: assoc ? assoc.out.length : 0 };
    const g = {
      w,
      h: topH + NECK_H + botH,
      topH,
      botH,
      adapterY: adapterRows ? topH + NECK_H + dataRows * ROW + PAD / 2 : null,
      stub: { in: BASE_STUB + lanes.in * LANE, out: BASE_STUB + lanes.out * LANE },
      pins: [],
    };
    const place = (list, side, kind, y0) =>
      list.forEach((p, i) =>
        g.pins.push({ ...p, side, kind, y: y0 + PAD / 2 + i * ROW + ROW / 2, x: side === 'in' ? 0 : w }),
      );
    place(m.events.in, 'in', 'event', 0);
    place(m.events.out, 'out', 'event', 0);
    place(m.data.in, 'in', 'data', topH + NECK_H);
    place(m.data.out, 'out', 'data', topH + NECK_H);
    if (adapterRows) {
      place(ad.socket, 'in', 'adapter', g.adapterY);
      place(ad.plug, 'out', 'adapter', g.adapterY);
    }
    return g;
  }

  /** The outline of the stepped block shape as an SVG path. */
  function outlinePath(w, h, topH, neckH, notch) {
    const t = topH;
    const b = topH + neckH;
    return (
      `M0 0 H${w} V${t} H${w - notch} V${b} H${w} V${h} H0 V${b} H${notch} V${t} H0 Z`
    );
  }

  /**
   * Draws a symbol with its top-left corner at (x, y). `opts.instance` draws the instance name
   * above and the type in the neck; `lineOf` gives pins a source line to select.
   */
  function drawSymbol(m, g, x, y, opts) {
    const o = opts || {};
    let s = '';
    const title = m.title || m.name;
    s += `<path class="hd-body" d="${outlinePath(g.w, g.h, g.topH, NECK_H, NOTCH)}" transform="translate(${x} ${y})"/>`;
    if (o.instanceName) s += txt(x, y - 7, o.instanceName, 'b', 'start');
    s += txt(x + g.w / 2, y + g.topH + NECK_H / 2 + 4, title, o.instanceName ? 'hd-type' : 'b');
    const pos = {};
    g.pins.forEach((p) => {
      const py = y + p.y;
      const inward = p.side === 'in';
      const edge = x + (inward ? 0 : g.w);
      const tip = inward ? edge - g.stub.in : edge + g.stub.out;
      const cls = wireClass(p.kind);
      pos[`${p.side}:${p.key || p.name}`] = { x: tip, y: py, kind: p.kind, type: p.type };
      let row = line(tip, py, edge, py, 'hd-stub ' + cls);
      if (p.kind === 'adapter') {
        // a plug is a filled block with a prong on the output side, a socket a hollow one on the input side
        const plug = p.side === 'out';
        row += rect(`hd-adapter-glyph ${plug ? 'hd-plug' : 'hd-socket'}`, edge - GLYPH / 2, py - GLYPH / 2, GLYPH, GLYPH, 2);
        row += plug ? rect('hd-adapter-prong', edge + GLYPH / 2, py - 2.5, 4, 5) : rect('hd-adapter-slot', edge + 1.5, py - 2.5, 3, 5);
      } else row += `<circle class="hd-pin ${cls}" cx="${edge}" cy="${py}" r="4.2"/>`;
      const typeText = p.type ? `: ${p.type}` : '';
      const tw = typeText ? (typeText.length) * SMALL_W : 0;
      if (inward) {
        row += txt(edge + 10, py + 4, p.name, '', 'start');
        if (typeText) row += txt(edge + 10 + p.name.length * NAME_W + 4, py + 4, typeText, 'hd-small', 'start');
      } else {
        if (typeText) {
          row += txt(edge - 10, py + 4, typeText, 'hd-small', 'end');
          row += txt(edge - 10 - tw - 4, py + 4, p.name, '', 'end');
        } else row += txt(edge - 10, py + 4, p.name, '', 'end');
      }
      const hitX = inward ? tip : x + g.w / 2;
      const hit = svg.hit(hitX, py - ROW / 2 + 2, g.w / 2 + (inward ? g.stub.in : g.stub.out), ROW - 4);
      // the data-pin attributes tell the editor what a click on the row means (connect mode)
      const owner = o.refPrefix || 'self';
      // the plug or socket of a bundle is not a pin to connect: it stands for the bundled wires
      if (p.kind === 'adapter') {
        s += `<g class="hd-pinrow hd-bundle-pin" data-bundle="${p.bundle}">${hit + row}</g>`;
        return;
      }
      const attrs =
        `class="hd-pinrow" data-pin="${esc(owner + '.' + p.name)}" data-pin-side="${p.side}" ` +
        `data-pin-kind="${p.kind}" data-pin-type="${esc(p.type || '')}" data-pin-owner="${owner === 'self' ? 'self' : 'inst'}"`;
      s += `<g ${attrs}>${p.line && !o.noSelect ? svg.lineGroup(p.line, hit + row) : hit + row}</g>`;
    });
    return { svg: s, pins: pos };
  }

  /** The vertical association lines between an event and its variables (BASIC blocks). */
  function drawAssociations(assoc, g, x, y, pins) {
    let s = '';
    ['in', 'out'].forEach((side) =>
      assoc[side].forEach((a, k) => {
        const laneX = side === 'in' ? x - 12 - k * LANE : x + g.w + 12 + k * LANE;
        const ys = [pins[`${side}:${a.event}`].y].concat(a.vars.map((v) => pins[`${side}:${v}`].y));
        let part = line(laneX, Math.min(...ys), laneX, Math.max(...ys), 'hd-with');
        ys.forEach((py) => (part += rect('hd-with-box', laneX - 4.5, py - 4.5, 9, 9)));
        if (a.lines && a.lines.length) {
          // The association is the drawing of its CONNECT line(s): clicking it selects the first
          // one, and the editor lights it up when any of those lines is selected in the text.
          const hitLine = line(laneX, Math.min(...ys) - 5, laneX, Math.max(...ys) + 5, 'hd-assoc-hit');
          s += `<g class="hd-assoc" data-line="${a.lines[0]}" data-assoc-lines="${a.lines.join(' ')}">${hitLine}${part}</g>`;
        } else s += part;
      }),
    );
    return s;
  }

  // ------------------------------------------------------------ BASIC algorithm connections

  /** The data ports exposed by a Structured Text program used as a BASIC algorithm. */
  function algorithmPorts(program) {
    const ports = [];
    (program && program.body ? program.body : []).forEach((item) => {
      if (item.type !== 'VarBlock') return;
      if (item.kind !== 'VAR_INPUT' && item.kind !== 'VAR_OUTPUT' && item.kind !== 'VAR_IN_OUT') return;
      const direction = item.kind === 'VAR_INPUT' ? 'input' : item.kind === 'VAR_OUTPUT' ? 'output' : 'inout';
      item.vars.forEach((v) => ports.push({
        name: v.name,
        type: v.typeRef,
        kind: item.kind,
        direction,
        line: v.line,
      }));
    });
    return ports;
  }

  const baseTypeName = (typeRef) => String(typeRef || '').replace(/^array\s*\[[^\]]+\]\s+of\s+/i, '').trim();

  /** Expands the members of a declared STRUCT while avoiding recursive type loops. */
  function structMemberRows(typeRef, prefix, opts, depth, ancestors) {
    if (!opts || typeof opts.resolveType !== 'function') return [];
    const definition = opts.resolveType(baseTypeName(typeRef));
    if (!definition || definition.type !== 'StructType' || ancestors.has(definition.name.toLowerCase())) return [];
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(definition.name.toLowerCase());
    const rows = [];
    (definition.vars || []).forEach((member) => {
      const ref = `${prefix}.${member.name}`;
      rows.push({ name: member.name, ref, type: member.typeRef, depth: depth + 1, member: true });
      rows.push(...structMemberRows(member.typeRef, ref, opts, depth + 1, nextAncestors));
    });
    return rows;
  }

  const pinSideForDirection = (direction) => direction === 'input' ? 'in' : direction === 'output' ? 'out' : 'io';
  const portSourceSide = (direction) => direction === 'input' ? 'out' : direction === 'output' ? 'in' : 'io';

  /** Draws the three-column BASIC data-flow view: ALGORITHMS -> VAR -> PORTS. */
  function renderBasicAlgorithmDiagram(node, model, opts, x, y) {
    opts = opts || {};
    const algorithms = model.locals
      .map((local) => ({ local, program: typeof opts.resolveProgram === 'function' ? opts.resolveProgram(local.type) : null }))
      .filter((entry) => entry.program);
    const algorithmNames = new Set(algorithms.map((entry) => entry.local.name));
    const variables = model.locals.filter((local) => !algorithmNames.has(local.name));
    const ports = model.ports || [];
    if (!algorithms.length && !variables.length && !ports.length) return { out: '', w: 0, h: 0, y };

    const varRowsByName = new Map();
    variables.forEach((variable) => {
      varRowsByName.set(variable.name, [
        { name: variable.name, ref: variable.name, type: variable.type, depth: 0, member: false },
        ...structMemberRows(variable.type, variable.name, opts, 0, new Set()),
      ]);
    });

    const algorithmRowsByName = new Map();
    algorithms.forEach(({ local, program }) => {
      const rows = [];
      algorithmPorts(program).forEach((port) => {
        const ref = `${local.name}.${port.name}`;
        rows.push({ ...port, ref, depth: 0, member: false });
        rows.push(...structMemberRows(port.type, ref, opts, 0, new Set()).map((member) => ({
          ...member,
          kind: port.kind,
          direction: port.direction,
        })));
      });
      algorithmRowsByName.set(local.name, rows);
    });

    const portRows = [];
    ports.forEach((port) => {
      const ref = `self.${port.name}`;
      portRows.push({ ...port, ref, depth: 0, member: false });
      portRows.push(...structMemberRows(port.type, ref, opts, 0, new Set()).map((member) => ({
        ...member,
        kind: port.kind,
        direction: port.direction,
      })));
    });

    const ROOT_ROW_H = 38;
    const MEMBER_ROW_H = 23;
    const CARD_GAP = 10;
    const COL_GAP = 76;
    const ALGORITHM_HEADER_H = 30;
    const CARD_INSET = 7;
    const TOP = y + 20;
    const directionLabel = (kind) => {
      if (kind === 'VAR_INPUT') return 'INPUT';
      if (kind === 'VAR_OUTPUT') return 'OUTPUT';
      if (kind === 'VAR_IN_OUT') return 'IN_OUT';
      return '';
    };
    const badgeWidth = (kind) => directionLabel(kind).length * 5.3 + 14;
    const rowHeight = (row) => row.member ? MEMBER_ROW_H : ROOT_ROW_H;
    const rowsHeight = (rows) => rows.reduce((total, row) => total + rowHeight(row), 0);
    const layoutRows = (rows, top) => {
      let cursor = top;
      return rows.map((row) => {
        const h = rowHeight(row);
        const positioned = { ...row, y: cursor, h, cy: cursor + h / 2 };
        cursor += h;
        return positioned;
      });
    };
    const measureMember = (row) =>
      (row.depth || 1) * 12 +
      42 +
      String(row.name || '').length * NAME_W +
      String(row.type || '').length * SMALL_W;
    const measureRoot = (row, withBadge) =>
      Math.max(String(row.name || '').length * NAME_W, String(row.type || '').length * SMALL_W) +
      (withBadge ? badgeWidth(row.kind) : 0) +
      48;

    const algorithmWidths = algorithms.map(({ local }) => {
      const rows = algorithmRowsByName.get(local.name) || [];
      return Math.max(
        local.name.length * NAME_W + 32,
        220,
        ...rows.map((row) => (row.member ? measureMember(row) : measureRoot(row, true))),
      );
    });
    const variableWidths = variables.map((variable) => {
      const rows = varRowsByName.get(variable.name) || [];
      return Math.max(
        190,
        ...rows.map((row) => (row.member ? measureMember(row) : measureRoot(row, false))),
      );
    });
    const portWidths = portRows.map((port) => (port.member ? measureMember(port) : measureRoot(port, true)));
    const algorithmW = Math.max(220, ...algorithmWidths);
    const varW = Math.max(190, ...variableWidths);
    const portW = Math.max(190, ...portWidths);
    const algX = x;
    const varX = algX + algorithmW + COL_GAP;
    const portX = varX + varW + COL_GAP;

    const algorithmPins = new Map();
    const variablePins = new Map();
    const basicPortPins = new Map();
    const algorithmPositions = new Map();
    const variablePositions = new Map();
    const basicPortPositions = new Map();
    let algorithmY = TOP;
    algorithms.forEach(({ local }) => {
      const rows = layoutRows(
        algorithmRowsByName.get(local.name) || [],
        algorithmY + ALGORITHM_HEADER_H,
      );
      const h = ALGORITHM_HEADER_H + rowsHeight(rows) + CARD_INSET;
      algorithmPositions.set(local.name, { x: algX, y: algorithmY, h, rows, local });
      rows.forEach((row) => {
        const point = { x: algX + algorithmW, y: row.cy, row };
        algorithmPins.set(row.ref, point);
      });
      algorithmY += h + CARD_GAP;
    });

    let variableY = TOP;
    variables.forEach((variable) => {
      const rows = layoutRows(varRowsByName.get(variable.name) || [], variableY + CARD_INSET);
      const h = rowsHeight(rows) + CARD_INSET * 2;
      variablePositions.set(variable.name, { x: varX, y: variableY, h, rows, variable });
      rows.forEach((row) => {
        variablePins.set(row.ref, {
          left: { x: varX, y: row.cy },
          right: { x: varX + varW, y: row.cy },
          centerX: varX + varW / 2,
          row,
        });
      });
      variableY += h + CARD_GAP;
    });

    let portY = TOP;
    ports.forEach((port) => {
      const rows = portRows.filter(
        (row) => row.ref === `self.${port.name}` || row.ref.startsWith(`self.${port.name}.`),
      );
      const positionedRows = layoutRows(rows, portY + CARD_INSET);
      const h = rowsHeight(positionedRows) + CARD_INSET * 2;
      basicPortPositions.set(port.name, { x: portX, y: portY, h, rows: positionedRows, port });
      positionedRows.forEach((row) => {
        basicPortPins.set(row.ref, { x: portX, y: row.cy, row });
      });
      portY += h + CARD_GAP;
    });

    function endpointCenterX(ref) {
      const variable = variablePins.get(ref);
      if (variable) return variable.centerX;
      const algorithm = algorithmPins.get(ref);
      if (algorithm) return algorithm.x;
      const port = basicPortPins.get(ref);
      if (port) return port.x;
      return null;
    }
    function endpointPoint(ref, otherRef) {
      const variable = variablePins.get(ref);
      if (variable) {
        const otherX = endpointCenterX(otherRef);
        return otherX !== null && otherX > variable.centerX ? variable.right : variable.left;
      }
      return algorithmPins.get(ref) || basicPortPins.get(ref) || null;
    }

    let out = '';
    out += txt(algX + algorithmW / 2, y + 11, 'ALGORITHMS', 'hd-algorithm-heading');
    out += txt(varX + varW / 2, y + 11, 'VAR', 'hd-algorithm-heading');
    out += txt(portX + portW / 2, y + 11, 'PORTS', 'hd-algorithm-heading');

    const wires = [];
    (node.body || []).forEach((item) => {
      if (item.type !== 'Connect') return;
      item.to.forEach((targetRef) => {
        const a = endpointPoint(item.from, targetRef);
        const b = endpointPoint(targetRef, item.from);
        if (!a || !b) return;
        const key = `${item.from}->${targetRef}`;
        wires.push(svg.lineGroup(
          item.line,
          `<g class="hd-wire-group hd-algorithm-wire" data-line="${item.line}" data-from="${esc(item.from)}" data-to="${esc(targetRef)}" data-wire="${esc(key)}">` +
            line(a.x, a.y, b.x, b.y, 'hd-wire hd-data-wire hd-algorithm-wire-line') +
            `<line class="hd-wire-hit" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>` +
            '</g>',
        ));
      });
    });
    out += wires.join('');

    const pin = (ref, side, owner, type, cx, cy) =>
      `<g class="hd-pinrow hd-algorithm-pin" data-pin="${esc(ref)}" data-pin-side="${side}" ` +
      `data-pin-kind="data" data-pin-type="${esc(type || '?')}" data-pin-owner="${owner}" ` +
      'data-pin-context="algorithm">' +
        `<circle class="hd-pin-hit" cx="${cx}" cy="${cy}" r="10"/>` +
        `<circle class="hd-pin hd-data-wire" cx="${cx}" cy="${cy}" r="5.2"/>` +
        '</g>';
    const renderBadge = (cx, cy, kind) => {
      const label = directionLabel(kind);
      if (!label) return '';
      const width = badgeWidth(kind);
      const left = cx - width;
      const top = cy - 8;
      const style =
        kind === 'VAR_INPUT' ? 'input' : kind === 'VAR_OUTPUT' ? 'output' : 'inout';
      return (
        rect(`hd-algorithm-badge hd-algorithm-badge-${style}`, left, top, width, 16, 5) +
        txt(left + width / 2, cy + 3, label, 'hd-algorithm-badge-text')
      );
    };
    const renderRootText = (row, left, right, cy) =>
      txt(left, cy - 4, row.name, 'hd-algorithm-row-name', 'start') +
      txt(left, cy + 10, row.type || '', 'hd-algorithm-row-type', 'start') +
      renderBadge(right, cy, row.kind);
    const renderMemberText = (row, left, right, cy) =>
      txt(left + (row.depth || 1) * 12, cy + 4, `↳ ${row.name}`, 'hd-algorithm-member-name', 'start') +
      txt(right, cy + 4, row.type || '', 'hd-algorithm-member-type', 'end');

    // ALGORITHMS: the program name is the card heading; its interface rows are grouped below.
    algorithms.forEach(({ local }) => {
      const position = algorithmPositions.get(local.name);
      out += svg.lineGroup(
        local.line,
        rect('hd-algorithm-card hd-algorithm-block', position.x, position.y, algorithmW, position.h) +
          txt(position.x + 14, position.y + 20, local.name, 'hd-algorithm-name', 'start') +
          line(
            position.x + 10,
            position.y + ALGORITHM_HEADER_H,
            position.x + algorithmW - 10,
            position.y + ALGORITHM_HEADER_H,
            'hd-algorithm-divider',
          ),
      );
      position.rows.forEach((row) => {
        const side = pinSideForDirection(row.direction);
        out += pin(row.ref, side, 'inst', row.type, position.x + algorithmW, row.cy);
        if (row.member) {
          out += renderMemberText(row, position.x + 13, position.x + algorithmW - 14, row.cy);
        } else {
          out += renderRootText(row, position.x + 14, position.x + algorithmW - 14, row.cy);
        }
      });
    });

    // VAR: one prominent root row, followed by indented STRUCT members when available.
    variables.forEach((variable) => {
      const position = variablePositions.get(variable.name);
      out += svg.lineGroup(
        variable.line,
        rect('hd-algorithm-card hd-algorithm-var', position.x, position.y, varW, position.h),
      );
      position.rows.forEach((row) => {
        out += pin(row.ref, 'io', 'local', row.type, position.x, row.cy);
        out += pin(row.ref, 'io', 'local', row.type, position.x + varW, row.cy);
        if (row.member) {
          out += renderMemberText(row, position.x + 13, position.x + varW - 14, row.cy);
        } else {
          out += renderRootText(row, position.x + 14, position.x + varW - 14, row.cy);
        }
      });
    });

    // PORTS: interface direction is a compact badge; STRUCT members are secondary rows.
    ports.forEach((port) => {
      const position = basicPortPositions.get(port.name);
      out += svg.lineGroup(
        port.line,
        rect('hd-algorithm-card hd-algorithm-port-card', position.x, position.y, portW, position.h),
      );
      position.rows.forEach((row) => {
        const side = portSourceSide(row.direction);
        out += pin(row.ref, side, 'port', row.type, position.x, row.cy);
        if (row.member) {
          out += renderMemberText(row, position.x + 13, position.x + portW - 14, row.cy);
        } else {
          out += renderRootText(row, position.x + 14, position.x + portW - 14, row.cy);
        }
      });
    });

    const height = Math.max(
      algorithms.length ? algorithmY - TOP - CARD_GAP : 0,
      variables.length ? variableY - TOP - CARD_GAP : 0,
      ports.length ? portY - TOP - CARD_GAP : 0,
    );
    return { out, w: portX + portW - x, h: height + 20, y };
  }

  // ------------------------------------------------------------ BASIC and SERVICE

  function renderBlock(node, opts) {
    const m = modelOf(node);
    const assoc = node.type === 'BasicBlock' ? associations(m) : { in: [], out: [] };
    const g = layoutSymbol(m, assoc);
    const padL = g.stub.in + 14;
    const padR = g.stub.out + 14;
    const top = 8;
    const drawn = drawSymbol(m, g, padL, top, {});
    let out = drawn.svg + drawAssociations(assoc, g, padL, top, drawn.pins);
    let w = padL + g.w + padR;
    let h = top + g.h + 8;
    // the ECC under the symbol
    const chart = (node.body || []).find((i) => i.type === 'Chart');
    if (chart && chart.body.length) {
      const e = ecc.renderEcc(chart);
      const y = h + 22;
      out += txt(8, y - 6, 'CHART', 'hd-algorithm-heading', 'start') + `<g transform="translate(8 ${y})">${e.out}</g>`;
      w = Math.max(w, e.w + 16);
      h = y + e.h + 8;
    }
    if (node.type === 'BasicBlock') {
      const algorithms = renderBasicAlgorithmDiagram(node, m, opts || {}, 8, h + 22);
      if (algorithms.out) {
        out += algorithms.out;
        w = Math.max(w, algorithms.w + 16);
        h = algorithms.y + algorithms.h + 8;
      }
    }
    return { out, w, h };
  }

  // ------------------------------------------------------------ COMPOSITE

  /** Longest path from the block's inputs through the wired instances: the column of each. */
  function columns(names, edges) {
    const depth = {};
    names.forEach((n) => (depth[n] = 0));
    for (let pass = 0; pass < names.length; pass++)
      edges.forEach(([a, b]) => {
        if (a !== b && depth[b] < depth[a] + 1 && depth[a] < names.length) depth[b] = depth[a] + 1;
      });
    return depth;
  }

  /**
   * Moves the vertical segment of a forward route out of a partial boundary wall: the stepped
   * neck of a COMPOSITE outline leaves a shoulder on each side, and a border-pin wire would
   * otherwise run along the outside of the step. Only `boundary` obstacles are considered, so
   * the caller's own block layout is not disturbed.
   */
  function clearPartialWalls(x, y0, y1, obstacles, bounds) {
    if (!Array.isArray(obstacles)) return x;
    const lo = Math.min(y0, y1);
    const hi = Math.max(y0, y1);
    const hits = obstacles.filter(
      (o) => o.kind === 'boundary' && x > o.left && x < o.right && lo < o.bottom && hi > o.top,
    );
    if (!hits.length) return x;
    const options = [];
    hits.forEach((o) => {
      if (o.left - 6 >= bounds.left + 6) options.push(Math.round(o.left - 6));
      if (o.right + 6 <= bounds.right - 6) options.push(Math.round(o.right + 6));
    });
    if (!options.length) return x;
    return options.reduce((best, candidate) =>
      Math.abs(candidate - x) < Math.abs(best - x) ? candidate : best,
    );
  }

  // `lane` offsets forward routes between the same columns. Manual bends are local to the
  // composite drawing; live pin coordinates always win.
  function route(a, b, lane, bends, origin, obstacles, bounds) {
    if (Array.isArray(bends) && bends.length && fbdLayout) {
      const absolute = bends.map((point) => ({
        x: Math.max(bounds.left + 8, Math.min(bounds.right - 8, point.x + origin.x)),
        y: Math.max(bounds.top + 8, Math.min(bounds.bottom - 8, point.y + origin.y)),
      }));
      return fbdLayout.orthogonalizeRoute(a, b, absolute);
    }
    const dx = b.x - a.x;
    if (dx >= 24) {
      // Keep neighbouring route lanes far enough apart for a crossing bridge to clear
      // the next bend. The jump detector needs 14px (arch radius + bend clearance),
      // so 16px lane spacing avoids suppressing otherwise valid automatic crossings.
      const mid = Math.round(a.x + dx / 2 + lane * 16);
      const at = clearPartialWalls(mid, a.y, b.y, obstacles, bounds);
      return [{ x: a.x, y: a.y }, { x: at, y: a.y }, { x: at, y: b.y }, { x: b.x, y: b.y }];
    }
    // A feedback or backwards wire leaves to the right and enters from the left. Event
    // connections take the upper corridor; data connections keep the lower corridor. Use
    // the outer block bounds rather than pin-relative clearance, so neither return segment
    // crosses a block body and the straight segment remains available for route handles.
    const x1 = a.x + 14;
    const x2 = b.x - 14;
    if (a.kind === 'event') {
      const highestBlock = Array.isArray(obstacles)
        ? obstacles.reduce(
            (top, obstacle) =>
              obstacle.kind === 'boundary'
                ? top
                : Math.min(top, obstacle.top === undefined ? Infinity : obstacle.top),
            Infinity,
          )
        : Infinity;
      const upperLane = Number.isFinite(highestBlock) ? highestBlock - 16 : Math.min(a.y, b.y) - 3 * ROW;
      const ym = Math.max(bounds.top + 16, upperLane);
      return [
        { x: a.x, y: a.y },
        { x: x1, y: a.y },
        { x: x1, y: ym },
        { x: x2, y: ym },
        { x: x2, y: b.y },
        { x: b.x, y: b.y },
      ];
    }
    const lowestBlock = Array.isArray(obstacles)
      ? obstacles.reduce(
          (bottom, obstacle) =>
            obstacle.kind === 'boundary' ? bottom : Math.max(bottom, obstacle.bottom || 0),
          0,
        )
      : 0;
    const ym = Math.min(bounds.bottom - 16, Math.max(Math.max(a.y, b.y) + 3 * ROW, lowestBlock + 16));
    return [
      { x: a.x, y: a.y },
      { x: x1, y: a.y },
      { x: x1, y: ym },
      { x: x2, y: ym },
      { x: x2, y: b.y },
      { x: b.x, y: b.y },
    ];
  }

  const pointsText = (points) => points.map((point) => `${point.x},${point.y}`).join(' ');
  const jsonAttr = (value) => esc(JSON.stringify(value)).replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /** A small bridge is drawn where the routes' horizontal and vertical segments cross. */
  function findWireCrossings(routes) {
    const crossings = [];
    const radius = 6;
    const clearance = 8;
    routes.forEach((horizontalRoute) => {
      horizontalRoute.points.slice(1).forEach((point, index) => {
        const previous = horizontalRoute.points[index];
        if (previous.y !== point.y || previous.x === point.x) return;
        const lo = Math.min(previous.x, point.x);
        const hi = Math.max(previous.x, point.x);
        const candidates = [];
        routes.forEach((verticalRoute) => {
          if (verticalRoute === horizontalRoute) return;
          verticalRoute.points.slice(1).forEach((vPoint, vIndex) => {
            const vPrevious = verticalRoute.points[vIndex];
            if (vPrevious.x !== vPoint.x || vPrevious.y === vPoint.y) return;
            const top = Math.min(vPrevious.y, vPoint.y);
            const bottom = Math.max(vPrevious.y, vPoint.y);
            if (vPrevious.x > lo + radius + clearance && vPrevious.x < hi - radius - clearance &&
                previous.y > top + clearance && previous.y < bottom - clearance) {
              candidates.push({ x: vPrevious.x, y: previous.y, verticalRoute, horizontalRoute });
            }
          });
        });
        candidates.sort((a, b) => a.x - b.x);
        let lastX = -Infinity;
        candidates.forEach((crossing) => {
          if (crossing.x - lastX >= radius * 2 + 4) {
            crossings.push(crossing);
            lastX = crossing.x;
          }
        });
      });
    });
    return crossings;
  }

  function drawWireJumps(crossings) {
    if (!crossings.length) return '';
    const radius = 6;
    const arch = 7;
    let masks = '';
    let verticals = '';
    let arches = '';
    crossings.forEach((crossing) => {
      const { x, y, verticalRoute, horizontalRoute } = crossing;
      masks += `<path class="hd-jump-mask" d="M${x - radius} ${y} H${x + radius}"/>`;
      verticals += `<path class="hd-jump-vertical ${wireClass(verticalRoute.kind)}" d="M${x} ${y - arch + 1} V${y + arch - 1}"/>`;
      arches += `<path class="hd-jump-arch ${wireClass(horizontalRoute.kind)}" d="M${x - radius} ${y} Q${x} ${y - arch * 1.8} ${x + radius} ${y}"/>`;
    });
    return masks + verticals + arches;
  }

  function renderComposite(node, opts) {
    const own = modelOf(node);
    const layout = hdLayout.normalize((opts && opts.layoutDocument) || null).document;
    const insts = own.locals.map((l) => ({ ...l, type: l.type }));

    // Adapter bundles. A pin is hidden when every wire that touches it is in a collapsed bundle.
    const liveBundles = bundles ? bundles.live(layout, node) : [];
    const isCollapsed = (b) => !b.expanded && layout.expandAdapters !== true;
    const collapsed = liveBundles.filter(isCollapsed);
    const touching = {};
    const bundled = {};
    bundles && bundles.wiresOf(node).forEach((w) => [w.from, w.to].forEach((r) => (touching[r] = (touching[r] || 0) + 1)));
    collapsed.forEach((b) => b.wires.forEach((w) => [w.from, w.to].forEach((r) => (bundled[r] = (bundled[r] || 0) + 1))));
    const hidden = new Set(Object.keys(bundled).filter((r) => bundled[r] === touching[r]));
    const collapsedKeys = new Set();
    collapsed.forEach((b) => b.wires.forEach((w) => collapsedKeys.add(w.key)));
    const bundleOf = {};
    liveBundles.forEach((b) => b.wires.forEach((w) => (bundleOf[w.key] = b)));
    const rows = {};
    collapsed.forEach((b) => {
      // Every bundle owns its row. The label is always Plug / Socket, but the `key` is unique, so a
      // block with two bundles has two separate plugs and each wire ends on its own.
      (rows[b.a] = rows[b.a] || []).push({ name: 'Plug', key: plugKey(b), role: 'plug', bundle: b.index });
      (rows[b.b] = rows[b.b] || []).push({ name: 'Socket', key: socketKey(b), role: 'socket', bundle: b.index });
    });
    const view = { hidden, rows };
    const models = {};
    insts.forEach((i) => (models[i.name] = instanceModel({ name: i.name, type: i.type }, own, opts || {}, view)));
    const geo = {};
    insts.forEach((i) => (geo[i.name] = layoutSymbol(models[i.name], null)));

    // the outline: pins of the composite itself on its border, labels inside
    const topH = Math.max(own.events.in.length, own.events.out.length, 1) * ROW + PAD;
    const dataRows = Math.max(own.data.in.length, own.data.out.length, 1) * ROW + PAD;
    const marginL = Math.max(maxLabel(own.events.in), maxLabel(own.data.in), 40) + 28;
    const marginR = Math.max(maxLabel(own.events.out), maxLabel(own.data.out), 40) + 28;

    // automatic placement of the instances that have no stored position
    const edges = [];
    node.body.forEach((c) => {
      if (c.type !== 'Connect') return;
      const owner = (r) => r.split('.')[0];
      c.to.forEach((t) => models[owner(c.from)] && models[owner(t)] && edges.push([owner(c.from), owner(t)]));
    });
    const depth = columns(insts.map((i) => i.name), edges);
    const colX = {};
    const colY = {};
    let cursorX = marginL + 30;
    const maxDepth = Math.max(0, ...Object.values(depth));
    for (let d = 0; d <= maxDepth; d++) {
      colX[d] = cursorX;
      colY[d] = topH + NECK_H + 20;
      const w = Math.max(0, ...insts.filter((i) => depth[i.name] === d).map((i) => geo[i.name].w + geo[i.name].stub.in + geo[i.name].stub.out));
      cursorX += w + 70;
    }
    const ox = 40;
    const oy = 28;
    const pos = {};
    insts.forEach((i) => {
      const d = depth[i.name];
      const g = geo[i.name];
      if (layout.blocks[i.name]) {
        // Keep saved symbols safely inside the enclosing outline, leaving room for their stubs
        // and for the upper feedback corridor used by event wires.
        pos[i.name] = {
          x: Math.max(g.stub.in + 12, layout.blocks[i.name].x),
          y: Math.max(40, layout.blocks[i.name].y),
        };
      } else {
        pos[i.name] = { x: colX[d] + g.stub.in, y: colY[d] };
        colY[d] += g.h + 36;
      }
    });

    // The outline must enclose the block bodies, pin stubs and any automatic feedback corridor.
    // A reverse data/adapter route uses the lower corridor; include its exact endpoint-based y
    // coordinate when calculating the minimum outline height so it cannot cross the boundary.
    let needW = marginL + marginR + 240;
    let needH = topH + NECK_H + dataRows;
    insts.forEach((i) => {
      const g = geo[i.name];
      needW = Math.max(needW, pos[i.name].x + g.w + g.stub.out + marginR + 20);
      needH = Math.max(needH, pos[i.name].y + g.h + 32);
    });
    const pinPoint = (ref, asSource) => {
      const [owner, pinName] = String(ref || '').split('.');
      const g = geo[owner];
      const p = g && g.pins.find((item) => (item.key || item.name) === pinName && item.side === (asSource ? 'out' : 'in'));
      if (!p) return null;
      return {
        x: ox + pos[owner].x + (p.side === 'in' ? -g.stub.in : g.w + g.stub.out),
        y: oy + pos[owner].y + p.y,
        kind: p.kind,
      };
    };
    const lowestBlock = insts.reduce((bottom, i) => Math.max(bottom, oy + pos[i.name].y + geo[i.name].h + 8), oy);
    const reserveReturnLane = (a, b) => {
      if (!a || !b || b.x - a.x >= 24 || a.kind === 'event') return;
      const laneY = Math.max(Math.max(a.y, b.y) + 3 * ROW, lowestBlock + 16);
      needH = Math.max(needH, laneY + 20 - oy);
    };
    node.body.forEach((item) => {
      if (item.type !== 'Connect') return;
      item.to.forEach((target) => {
        const key = `${item.from}->${target}`;
        if (collapsedKeys.has(key)) return;
        reserveReturnLane(pinPoint(item.from, true), pinPoint(target, false));
      });
    });
    collapsed.forEach((bundle) => {
      const a = pinPoint(`${bundle.a}.${plugKey(bundle)}`, true);
      const b = pinPoint(`${bundle.b}.${socketKey(bundle)}`, false);
      reserveReturnLane(a, b);
    });
    const W = Math.round(Math.max(layout.outline ? layout.outline.w : 0, needW, 240));
    const H = Math.round(Math.max(layout.outline ? layout.outline.h : 0, needH, topH + NECK_H + dataRows));
    const botH = H - topH - NECK_H;

    let s = `<path class="hd-outline" d="${outlinePath(W, H, topH, NECK_H, NOTCH)}" transform="translate(${ox} ${oy})"/>`;

    // the composite's own pins
    const self = {};
    const ownPin = (list, side, kind, y0) =>
      list.forEach((p, i) => {
        const py = oy + y0 + PAD / 2 + i * ROW + ROW / 2;
        const edge = ox + (side === 'in' ? 0 : W);
        const cls = kind === 'event' ? 'hd-event-wire' : 'hd-data-wire';
        // an input of the block is a source for the wires inside; an output is a target
        self[`${side}:${p.name}`] = { x: edge + (side === 'in' ? PIN_BOX / 2 : -PIN_BOX / 2), y: py, kind };
        let row = rect('hd-border-pin ' + cls, edge - PIN_BOX / 2, py - PIN_BOX / 2, PIN_BOX, PIN_BOX);
        row += line(edge + (side === 'in' ? -PIN_BOX / 2 : PIN_BOX / 2), py, edge + (side === 'in' ? -26 : 26), py, 'hd-stub ' + cls);
        // the label sits above the wire, so the wire never runs through the text
        const typeText = p.type ? `: ${p.type}` : '';
        if (side === 'in') {
          row += txt(edge + PIN_BOX, py - 6, p.name, '', 'start');
          if (typeText) row += txt(edge + PIN_BOX + p.name.length * NAME_W + 4, py - 6, typeText, 'hd-small', 'start');
        } else {
          row += txt(edge - PIN_BOX, py - 6, typeText, 'hd-small', 'end');
          row += txt(edge - PIN_BOX - typeText.length * SMALL_W - 4, py - 6, p.name, '', 'end');
        }
        const attrs =
          `class="hd-pinrow" data-pin="self.${esc(p.name)}" data-pin-side="${side}" data-pin-kind="${kind}" ` +
          `data-pin-type="${esc(p.type || '')}" data-pin-owner="self"`;
        s += `<g ${attrs}>${svg.lineGroup(p.line, svg.hit(ox + (side === 'in' ? 0 : W - marginR), py - ROW / 2 + 2, marginR, ROW - 4) + row)}</g>`;
      });
    ownPin(own.events.in, 'in', 'event', 0);
    ownPin(own.events.out, 'out', 'event', 0);
    ownPin(own.data.in, 'in', 'data', topH + NECK_H);
    ownPin(own.data.out, 'out', 'data', topH + NECK_H);

    // the instances
    const pins = {};
    insts.forEach((i) => {
      const drawn = drawSymbol(models[i.name], geo[i.name], ox + pos[i.name].x, oy + pos[i.name].y, {
        instanceName: i.name,
        refPrefix: i.name,
        noSelect: true,
      });
      const tag = models[i.name].resolved ? '' : ' hd-unresolved';
      const g = geo[i.name];
      // the data-* values let the editor drag the block and keep it inside the outline
      const dims = `data-x="${pos[i.name].x}" data-y="${pos[i.name].y}" data-bw="${g.w}" data-bh="${g.h}" data-stub-in="${g.stub.in}" data-stub-out="${g.stub.out}"`;
      s += `<g class="hd-instance${tag}" data-line="${i.line}" data-instance="${esc(i.name)}" ${dims}>${drawn.svg}</g>`;
      Object.keys(drawn.pins).forEach((k) => (pins[`${i.name}.${k}`] = drawn.pins[k]));
    });

    // the wires: a block input or inner output is a source, a block output or inner input a target
    const point = (ref, asSource) => {
      const [owner, pin0] = ref.split('.');
      const isSelf = owner === 'self' || (ref.indexOf('.') < 0 && (self[`in:${owner}`] || self[`out:${owner}`]));
      const pin = ref.indexOf('.') < 0 ? owner : pin0;
      if (isSelf) return self[`${asSource ? 'in' : 'out'}:${pin}`] || null;
      return pins[`${owner}.${asSource ? 'out' : 'in'}:${pin}`] || null;
    };
    let wires = '';
    let routeHandles = '';
    const routes = [];
    const lanes = {};
    const obstacles = insts.map((instance) => {
      const g = geo[instance.name];
      const pos0 = pos[instance.name];
      return {
        left: ox + pos0.x - 8,
        top: oy + pos0.y - 8,
        right: ox + pos0.x + g.w + 8,
        bottom: oy + pos0.y + g.h + 8,
        kind: 'block',
      };
    });
    const bounds = { left: ox, top: oy, right: ox + W, bottom: oy + H };
    const wall = 100000;
    const inset = 4; // keep the wire stroke inside the outline while allowing border-pin leads
    const inner = {
      left: bounds.left + inset,
      top: bounds.top + inset,
      right: bounds.right - inset,
      bottom: bounds.bottom - inset,
    };
    // Treat the outside of the enclosing Holon outline as a hard obstacle for wire handles.
    // Keeping these separate from block obstacles preserves the block-clearance calculations.
    const boundaryObstacles = [
      {
        left: bounds.left - wall,
        top: bounds.top - wall,
        right: inner.left,
        bottom: bounds.bottom + wall,
        kind: 'boundary',
      },
      {
        left: inner.right,
        top: bounds.top - wall,
        right: bounds.right + wall,
        bottom: bounds.bottom + wall,
        kind: 'boundary',
      },
      {
        left: bounds.left - wall,
        top: bounds.top - wall,
        right: bounds.right + wall,
        bottom: inner.top,
        kind: 'boundary',
      },
      {
        left: bounds.left - wall,
        top: inner.bottom,
        right: bounds.right + wall,
        bottom: bounds.bottom + wall,
        kind: 'boundary',
      },
      // The stepped neck leaves a shoulder on each side of the outline. Without these, a
      // forward route's vertical segment can sit just outside the step (see clearPartialWalls).
      {
        left: bounds.left - wall,
        top: bounds.top + topH,
        right: bounds.left + NOTCH,
        bottom: bounds.top + topH + NECK_H,
        kind: 'boundary',
      },
      {
        left: bounds.right - NOTCH,
        top: bounds.top + topH,
        right: bounds.right + wall,
        bottom: bounds.top + topH + NECK_H,
        kind: 'boundary',
      },
    ];
    const routeObstacles = obstacles.concat(boundaryObstacles);
    /**
     * One editable wire between two pins: the polylines, the selection hit area and the route
     * handles. `w` is { key, a, b, kind, line, from, to, attrs, cls } with the attributes and class
     * that identify it to the editor.
     */
    function emitWire(w) {
      const laneKey = `${w.a.x}:${w.b.x}`;
      lanes[laneKey] = (lanes[laneKey] || 0) + 1;
      const saved = layout.wires[w.key];
      const pts = route(
        w.a,
        w.b,
        ((lanes[laneKey] - 1) % 5) - 2,
        saved && saved.bends,
        { x: ox, y: oy },
        routeObstacles,
        bounds,
      );
      routes.push({ key: w.key, points: pts, kind: w.kind, line: w.line, from: w.from, to: w.to });
      const encoded = jsonAttr(pts);
      const encodedObstacles = jsonAttr(routeObstacles);
      wires += `<g class="hd-wire-group${w.cls || ''}" data-line="${w.line}" data-from="${esc(w.from)}" data-to="${esc(w.to)}" data-wire="${esc(w.key)}"${w.attrs || ''} data-origin-x="${ox}" data-origin-y="${oy}" data-obstacles="${encodedObstacles}">` +
        `<polyline class="hd-wire-hit" points="${pointsText(pts)}" data-points="${encoded}"/>` +
        `<polyline class="hd-wire ${wireClass(w.kind)} hd-editable-wire" points="${pointsText(pts)}" data-points="${encoded}"/>`;
      const movable = [];
      for (let index = 1; index <= pts.length - 3; index++) {
        const p0 = pts[index];
        const p1 = pts[index + 1];
        const axis = p0.y === p1.y ? 'y' : 'x';
        if (fbdLayout && fbdLayout.segmentMovementRange(pts, index, axis, routeObstacles, 160).negative +
            fbdLayout.segmentMovementRange(pts, index, axis, routeObstacles, 160).positive > 0.5) movable.push(index);
      }
      if (movable.length) {
        routeHandles += `<g class="hd-wire-handles" data-wire-kind="${w.kind}" data-line="${w.line}" data-wire="${esc(w.key)}" data-points="${encoded}" data-origin-x="${ox}" data-origin-y="${oy}" data-obstacles="${encodedObstacles}">`;
        movable.forEach((index) => {
          const p0 = pts[index];
          const p1 = pts[index + 1];
          const horizontal = p0.y === p1.y;
          const movement = fbdLayout.segmentMovementRange(pts, index, horizontal ? 'y' : 'x', routeObstacles, 160);
          const title = horizontal
            ? `Move wire segment up ${Math.round(movement.negative)}px or down ${Math.round(movement.positive)}px`
            : `Move wire segment left ${Math.round(movement.negative)}px or right ${Math.round(movement.positive)}px`;
          routeHandles += `<circle class="hd-route-handle ${handleClass(w.kind)}" data-wire="${esc(w.key)}" data-segment="${index}" data-axis="${horizontal ? 'y' : 'x'}" cx="${(p0.x + p1.x) / 2}" cy="${(p0.y + p1.y) / 2}" r="6.5"><title>${title}</title></circle>`;
        });
        routeHandles += '</g>';
      }
      wires += '</g>';
    }

    node.body.forEach((c) => {
      if (c.type !== 'Connect') return;
      const a = point(c.from, true);
      c.to.forEach((t) => {
        const wireKey = `${c.from}->${t}`;
        if (collapsedKeys.has(wireKey)) return; // drawn as part of its bundle
        const b = point(t, false);
        if (!a || !b) return;
        // a wire of an expanded bundle is marked, so it can be collapsed again from the drawing
        const member = bundleOf[wireKey];
        emitWire({
          key: wireKey, a, b, kind: a.kind, line: c.line, from: c.from, to: t,
          cls: member ? ' hd-in-bundle' : '', attrs: member ? ` data-bundle="${member.index}"` : '',
        });
      });
    });

    // a collapsed bundle is one orange wire from the plug of the first block to the socket of the second
    collapsed.forEach((b) => {
      const a = pins[`${b.a}.out:${plugKey(b)}`];
      const z = pins[`${b.b}.in:${socketKey(b)}`];
      if (!a || !z) return;
      emitWire({
        key: b.key, a, b: z, kind: 'adapter', line: 0, from: `${b.a}.adapter`, to: `${b.b}.adapter`,
        // the source lines of the CONNECTs it stands for: the editor lights them up with the wire,
        // and lights the wire up when one of them is selected in the text
        cls: ' hd-bundle-wire',
        attrs:
          ` data-bundle="${b.index}" data-bundle-size="${b.wires.length}"` +
          ` data-bundle-lines="${Array.from(new Set(b.wires.map((w) => w.line))).sort((x, y) => x - y).join(' ')}"`,
      });
    });
    const jumps = opts && opts.wireJumps === false ? '' : drawWireJumps(findWireCrossings(routes));

    // a handle in the bottom-right corner to resize the outline (the editor makes it draggable)
    const handle = rect('hd-resize', ox + W - 14, oy + H - 14, 14, 14);
    const data =
      `data-outline-w="${W}" data-outline-h="${H}" data-origin-x="${ox}" data-origin-y="${oy}" ` +
      `data-margin-l="${marginL}" data-margin-r="${marginR}" data-min-w="${Math.round(needW)}" data-min-h="${Math.round(needH)}"`;
    return {
      out: `<g class="hd-composite" ${data}>${s}${wires}${jumps}${routeHandles}${handle}</g>`,
      w: ox + W + 40,
      h: oy + H + 20,
      outline: { w: W, h: H },
      positions: pos,
      bundles: liveBundles.map((b) => ({ index: b.index, a: b.a, b: b.b, size: b.wires.length, collapsed: isCollapsed(b) })),
    };
  }

  function renderHolon(node, opts) {
    return node.type === 'CompositeBlock' ? renderComposite(node, opts) : renderBlock(node, opts);
  }

  return { renderHolon, modelOf, associations, layoutSymbol, HOLON_KINDS };
});
