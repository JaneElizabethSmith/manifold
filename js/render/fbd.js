/*
 * Function block diagram (FBD) layout and drawing.
 *
 * layoutFbd(diagram, types) builds the block graph, assigns blocks to columns
 * ("layers") from left to right, and returns { w, h, draw(x, y) }.
 *
 * Steps: collectBlocks -> resolvePins -> buildEdges -> markFeedbackEdges -> assignLayers -> draw.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(
      require('./svg.js'),
      require('./block.js'),
      require('./fbd-layout.js'),
      require('../statefulness.js'),
    );
  else
    (root.IEC = root.IEC || {}).fbd = factory(
      root.IEC.svg,
      root.IEC.block,
      root.IEC.fbdLayout,
      root.IEC.statefulness,
    );
})(typeof self !== 'undefined' ? self : this, function (svg, block, layoutMeta, statefulness) {
  'use strict';

  const { CHAR_W, line, txt, hit, rect, esc } = svg;
  const escAttr = (value) => String(value).replace(/&/g, '&amp;').replace(/\"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const { pinsOf, PIN_PITCH, PIN_TOP, sizeOf, drawBlock } = block;

  // ---------- geometry ----------

  const BLOCK_GAP_Y = 36;
  // Keep a wide, dedicated corridor between block columns. Wires use evenly spaced
  // vertical lanes near the source column; the remaining space is reserved for
  // variable labels immediately to the left of destination pins. Busy columns grow
  // wider instead of squeezing another wire through the same narrow corridor.
  const LAYER_GAP_MIN_X = 340;
  const WIRE_LANE_START_X = 28;
  const WIRE_LANE_GAP_X = 28;
  const INPUT_LABEL_CLEARANCE_X = 160;
  const ROUTE_CLEARANCE_X = 24;
  const VARIABLE_BAR_W = 146;
  const VARIABLE_ROW_H = 34;
  const DEFAULT_VARIABLE_SLOTS = layoutMeta.DEFAULT_VARIABLE_SLOTS || 20;
  const FREE_BLOCK_OFFSET_X = 220;
  const FREE_BLOCK_OFFSET_Y = 38;
  const FREE_ROUTE_BLOCK_CLEARANCE = 18;
  const FREE_BLOCK_MIN_X = VARIABLE_BAR_W + FREE_ROUTE_BLOCK_CLEARANCE + 18;
  const FREE_ROUTE_PORT_LEAD = 22;
  const FREE_ROUTE_COLUMN_CLEARANCE = 8;
  const FREE_ROUTE_COLUMN_LEAD = FREE_ROUTE_COLUMN_CLEARANCE + 4;
  const FREE_ROUTE_DESTINATION_LANE_GAP_X = 16;
  const FREE_ROUTE_INPUT_LABEL_GAP_X = 8;
  const FREE_ROUTE_INPUT_LABEL_CLEARANCE_Y = 7;
  const FREE_ROUTE_TURN_COST = 28;
  const FREE_BACK_ROUTE_GAP = 28;
  // The VAR_OUTPUT column is a solid body, like the VAR_INPUT column: a block can
  // never be dragged through it. This is the smallest clear gap between a block's
  // right edge and the column, enough for the output wire's port lead and its
  // routing clearance. The default gap is only used to seed a new diagram.
  const FREE_OUTPUT_COLUMN_MIN_GAP =
    FREE_ROUTE_BLOCK_CLEARANCE + FREE_ROUTE_PORT_LEAD + FREE_ROUTE_COLUMN_CLEARANCE + 12;
  const FREE_OUTPUT_COLUMN_DEFAULT_GAP = 90;
  const FREE_OUTPUT_COLUMN_MAX_X = 20000;

  // ---------- building the graph ----------

  /**
   * FbCall statements become blocks. Each output wired to a variable inside a call
   * (`pin => variable`) becomes an entry of `assigns`: { block, target, value: 'block.pin', line, pin }.
   * Repeated direct calls share a visible name but get distinct internal keys.
   */
  function collectBlocks(d) {
    const blocks = [];
    const byName = {};
    const assigns = [];
    const callKeys = layoutMeta.diagramCallKeys(d);
    const nameCounts = new Map();
    d.body.forEach((s) => {
      if (s.type === 'FbCall') nameCounts.set(s.name, (nameCounts.get(s.name) || 0) + 1);
    });
    d.body.forEach((s, index) => {
      if (s.type !== 'FbCall') return;
      const key = callKeys[index] || s.name;
      const b = { n: s.name, key, node: s, args: {} };
      s.args.forEach((a) => {
        b.args[a.name] = a.value;
      });
      blocks.push(b);
      if ((nameCounts.get(s.name) || 0) === 1) byName[s.name] = b;
      (s.outputs || []).forEach((o) => {
        assigns.push({
          block: b,
          target: o.target,
          value: `${s.name}.${o.name}`,
          line: s.line,
          pin: o.name,
        });
      });
    });
    return { blocks, byName, assigns };
  }

  /** `block.pin` -> { b: block, pin }, or null when `v` is not a reference to a block in the diagram. */
  const makeSourceOf = (byName) => (v) => {
    const m = /^([A-Za-z_]\w*)\.(\w+)$/.exec(v);
    return m && byName[m[1]] ? { b: byName[m[1]], pin: m[2] } : null;
  };

  /**
   * Gives each block its input pins, output pins, type and size. Pins come from the
   * library, plus any pin that is wired up but unknown to it.
   */
  function resolvePins(blocks, assigns, types, sourceOf) {
    blocks.forEach((b) => {
      const lib = pinsOf(types[b.n]);
      const ins = lib ? lib.i.slice() : [];
      const outs = lib ? lib.o.slice() : [];
      Object.keys(b.args).forEach((p) => {
        if (ins.indexOf(p) < 0) ins.push(p);
      });
      const noteUse = (v) => {
        const m = sourceOf(v);
        if (m && m.b === b && outs.indexOf(m.pin) < 0) outs.push(m.pin);
      };
      blocks.forEach((c) => Object.keys(c.args).forEach((p) => noteUse(c.args[p])));
      assigns.forEach((a) => {
        if (a.block === b && outs.indexOf(a.pin) < 0) outs.push(a.pin);
      });
      b.ins = ins;
      b.outs = outs;
      b.type = types[b.n] || '?';
      Object.assign(b, sizeOf(b.n, b.type, ins, outs));
    });
  }

  /** One edge per input pin that is wired to another block's output pin. */
  function buildEdges(blocks, sourceOf) {
    const edges = [];
    blocks.forEach((b) => {
      b.ins.forEach((p) => {
        const s = b.args[p] !== undefined ? sourceOf(b.args[p]) : null;
        if (s) edges.push({ from: s.b, fp: s.pin, to: b, tp: p });
      });
    });
    return edges;
  }

  /** Marks the edges that close a loop (`e.back = true`); they are drawn as "previous scan" wires. */
  function markFeedbackEdges(blocks, edges, opts) {
    const state = {}; // block key -> 1 while on the DFS path, 2 when finished
    const visit = (b) => {
      state[b.key] = 1;
      edges.forEach((e) => {
        if (e.to !== b) return;
        if (state[e.from.key] === 1) e.back = true;
        else if (!state[e.from.key]) visit(e.from);
      });
      state[b.key] = 2;
    };
    const keepsState = (b) => statefulness.isStatefulType(b.type, opts);
    // Starting from the stateful blocks makes their outgoing wires the ones that become "back" wires.
    blocks
      .filter(keepsState)
      .concat(blocks.filter((b) => !keepsState(b)))
      .forEach((b) => {
        if (!state[b.key]) visit(b);
      });
  }

  /** Each block goes one layer right of its deepest source. Returns the layers as arrays of blocks. */
  function assignLayers(blocks, edges) {
    const depthOf = {};
    const depth = (b) => {
      if (depthOf[b.key] !== undefined) return depthOf[b.key];
      depthOf[b.key] = 0;
      let m = 0;
      edges.forEach((e) => {
        if (e.to === b && !e.back) m = Math.max(m, depth(e.from) + 1);
      });
      return (depthOf[b.key] = m);
    };
    const layers = [];
    blocks.forEach((b) => {
      b.layer = depth(b);
      (layers[b.layer] = layers[b.layer] || []).push(b);
    });
    return layers;
  }

  /** Sets x/y of every block and reserves routing lanes between its columns. */
  function placeBlocks(blocks, layers, edges, sourceOf) {
    let labelW = 0;
    blocks.forEach((b) => {
      b.ins.forEach((p) => {
        const v = b.args[p];
        if (v !== undefined && !sourceOf(v)) labelW = Math.max(labelW, v.length * CHAR_W);
      });
    });

    const outgoingByLayer = {};
    const inputLabelByLayer = {};
    edges.forEach((e) => {
      if (e.back) return;
      outgoingByLayer[e.from.layer] = (outgoingByLayer[e.from.layer] || 0) + 1;
      // Reserve enough room for the widest literal label on each destination block,
      // not just a fixed margin. Long variable names therefore remain clear too.
      let labelWidth = 0;
      e.to.ins.forEach((pin) => {
        const value = e.to.args[pin];
        if (value !== undefined && !sourceOf(value)) {
          labelWidth = Math.max(labelWidth, value.length * CHAR_W + 24);
        }
      });
      inputLabelByLayer[e.from.layer] = Math.max(
        inputLabelByLayer[e.from.layer] || 0,
        labelWidth,
      );
    });

    let cx = labelW + 40;
    let H = 0;
    let right = cx;
    const layerRight = {};
    layers.forEach((l, layerIndex) => {
      let yy = 0;
      let colW = 0;
      l.forEach((b) => {
        b.x = cx;
        b.y = yy;
        yy += b.h + BLOCK_GAP_Y;
        colW = Math.max(colW, b.w);
      });
      H = Math.max(H, yy - BLOCK_GAP_Y);
      right = cx + colW;
      layerRight[layerIndex] = right;

      const routeCount = outgoingByLayer[layerIndex] || 0;
      const lastLaneOffset = routeCount > 0 ? (routeCount - 1) * WIRE_LANE_GAP_X : 0;
      const labelClearance = Math.max(
        INPUT_LABEL_CLEARANCE_X,
        inputLabelByLayer[layerIndex] || 0,
      );
      const neededForRoutes =
        WIRE_LANE_START_X + lastLaneOffset + labelClearance + ROUTE_CLEARANCE_X;
      const gap = Math.max(LAYER_GAP_MIN_X, neededForRoutes);
      cx = right + gap;
    });
    return { H, right, layerRight };
  }

  /**
   * Reorders blocks inside their dependency layers with alternating barycenter sweeps.
   * The layer assignment fixes left-to-right data flow; these sweeps reduce crossings
   * while keeping unrelated blocks in their current relative slots.
   */
  function optimizeLayerOrder(layers, edges, passes) {
    const ordered = layers.map((layer) => layer.slice());
    const iterations = Number.isInteger(passes) ? Math.max(1, Math.min(16, passes)) : 8;
    let normalizedRank = new Map();
    const refreshRanks = () => {
      normalizedRank = new Map();
      ordered.forEach((layer) => {
        layer.forEach((item, index) => {
          normalizedRank.set(item.key, layer.length <= 1 ? 0.5 : index / (layer.length - 1));
        });
      });
    };
    const sweepLayer = (layerIndex, incoming) => {
      const layer = ordered[layerIndex];
      if (!layer || layer.length < 2) return;
      const ranked = layer.map((item, index) => {
        const neighbors = edges
          .filter((edge) => !edge.back && (incoming ? edge.to === item : edge.from === item))
          .map((edge) => incoming ? edge.from : edge.to)
          .filter((neighbor) => normalizedRank.has(neighbor.key));
        const score = neighbors.length
          ? neighbors.reduce((sum, neighbor) => sum + normalizedRank.get(neighbor.key), 0) / neighbors.length
          : null;
        return { item, index, score };
      });
      const movable = ranked.filter((entry) => entry.score !== null)
        .sort((a, b) => a.score - b.score || a.index - b.index);
      let nextMovable = 0;
      ordered[layerIndex] = ranked.map((entry) =>
        entry.score === null ? entry.item : movable[nextMovable++].item,
      );
      refreshRanks();
    };

    refreshRanks();
    for (let pass = 0; pass < iterations; pass++) {
      for (let index = 1; index < ordered.length; index++) sweepLayer(index, true);
      for (let index = ordered.length - 2; index >= 0; index--) sweepLayer(index, false);
    }
    return ordered;
  }

  /**
   * Computes a clean free-canvas arrangement without changing the source diagram.
   * Blocks are layered by data flow, reordered to reduce crossings, vertically
   * centered within each layer, and offset to leave room for the input variable bar.
   */
  function autoArrangeFbd(d, types, opts) {
    const { blocks, byName, assigns } = collectBlocks(d);
    const sourceOf = makeSourceOf(byName);
    resolvePins(blocks, assigns, types || {}, sourceOf);
    const edges = buildEdges(blocks, sourceOf);
    markFeedbackEdges(blocks, edges, opts);
    const layers = optimizeLayerOrder(assignLayers(blocks, edges), edges, opts && opts.passes);
    const { H } = placeBlocks(blocks, layers, edges, sourceOf);

    // A shorter layer is centered against the tallest layer instead of being
    // pinned to its top edge. This produces a more balanced visual flow.
    layers.forEach((layer) => {
      if (!layer.length) return;
      const columnHeight = layer.reduce((sum, item) => sum + item.h, 0) +
        Math.max(0, layer.length - 1) * BLOCK_GAP_Y;
      const offsetY = Math.max(0, Math.round((H - columnHeight) / 2));
      layer.forEach((item) => { item.y += offsetY; });
    });

    const positions = {};
    blocks.forEach((item) => {
      positions[item.key] = {
        x: Math.max(FREE_BLOCK_MIN_X, Math.round(item.x + FREE_BLOCK_OFFSET_X)),
        y: Math.max(0, Math.round(item.y + FREE_BLOCK_OFFSET_Y)),
      };
    });
    // `right` lets the caller keep the VAR_OUTPUT column clear of the arranged blocks.
    const right = Math.max(0, ...blocks.map((item) => positions[item.key].x + item.w));
    return { positions, layers: layers.map((layer) => layer.map((item) => item.key)), height: H, right, outputColumnGap: FREE_OUTPUT_COLUMN_DEFAULT_GAP };
  }

  // ---------- drawing ----------

  /** Builds orthogonal wire routes and records their horizontal/vertical segments. */
  function buildWireRoutes(ctx, x, y) {
    const { edges, H, pinY, layerRight } = ctx;
    const perLayer = {};
    let backCount = 0;
    return edges.map((e) => {
      const fx = x + e.from.x + e.from.w;
      const fy = pinY(y, e.from, e.from.outs, e.fp);
      const tx = x + e.to.x;
      const ty = pinY(y, e.to, e.to.ins, e.tp);
      const segments = [];
      let d;
      if (!e.back) {
        const k = perLayer[e.from.layer] || 0;
        perLayer[e.from.layer] = k + 1;
        // Use a separate vertical lane for every outgoing wire. Lanes start beyond
        // the widest block in the source column and stay well clear of destination
        // labels, so a busy diagram expands horizontally instead of bunching wires.
        const xm = x + layerRight[e.from.layer] + WIRE_LANE_START_X + k * WIRE_LANE_GAP_X;
        d = `M${fx} ${fy} H${xm} V${ty} H${tx}`;
        segments.push(
          { kind: 'h', x1: fx, x2: xm, y: fy },
          { kind: 'v', x: xm, y1: fy, y2: ty },
          { kind: 'h', x1: xm, x2: tx, y: ty },
        );
      } else {
        const yb = y + H + 14 + backCount * 10;
        const xa = fx + 12 + backCount * 4;
        const xb = tx - 14 - backCount * 4;
        backCount++;
        d = `M${fx} ${fy} H${xa} V${yb} H${xb} V${ty} H${tx}`;
        segments.push(
          { kind: 'h', x1: fx, x2: xa, y: fy },
          { kind: 'v', x: xa, y1: fy, y2: yb },
          { kind: 'h', x1: xa, x2: xb, y: yb },
          { kind: 'v', x: xb, y1: yb, y2: ty },
          { kind: 'h', x1: xb, x2: tx, y: ty },
        );
      }
      return { edge: e, d, segments, dashArray: e.back ? '5 4' : '' };
    });
  }

  /** Convert a polyline into the horizontal/vertical segments used by jump routing. */
  function segmentsFromPoints(points) {
    const segments = [];
    (points || []).slice(0, -1).forEach((a, index) => {
      const b = points[index + 1];
      if (a.y === b.y && a.x !== b.x) {
        segments.push({ kind: 'h', x1: a.x, x2: b.x, y: a.y });
      } else if (a.x === b.x && a.y !== b.y) {
        segments.push({ kind: 'v', x: a.x, y1: a.y, y2: b.y });
      }
    });
    return segments;
  }

  function routeDashArray(route) {
    return route.dashArray || (route.edge && route.edge.back ? '5 4' : '');
  }

  /**
   * Finds clean perpendicular crossings. A small clearance from segment endpoints
   * keeps jumps away from block pins and wire corners. Closely-spaced crossings on
   * the same horizontal segment are thinned so their arches cannot collide.
   */
  function findWireCrossings(routes) {
    const radius = 6;
    const clearance = 2;
    const crossings = [];
    routes.forEach((horizontalRoute) => {
      horizontalRoute.segments
        .filter((segment) => segment.kind === 'h')
        .forEach((h) => {
          const lo = Math.min(h.x1, h.x2);
          const hi = Math.max(h.x1, h.x2);
          const candidates = [];
          routes.forEach((verticalRoute) => {
            if (verticalRoute === horizontalRoute) return;
            verticalRoute.segments
              .filter((segment) => segment.kind === 'v')
              .forEach((v) => {
                const vy1 = Math.min(v.y1, v.y2);
                const vy2 = Math.max(v.y1, v.y2);
                if (
                  v.x > lo + radius + clearance &&
                  v.x < hi - radius - clearance &&
                  h.y > vy1 + clearance &&
                  h.y < vy2 - clearance
                ) {
                  candidates.push({
                    x: v.x,
                    y: h.y,
                    verticalRoute,
                    horizontalRoute,
                  });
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

  /** Adds a small bridge over the crossing wire, leaving the other wire continuous. */
  function drawWireJumps(crossings) {
    if (!crossings.length) return '';
    const radius = 6;
    const arch = 7;
    let masks = '';
    let verticals = '';
    let arches = '';
    crossings.forEach((crossing) => {
      const { x, y, verticalRoute } = crossing;
      const verticalDash = routeDashArray(verticalRoute);
      const dashed = verticalDash ? ` stroke-dasharray="${verticalDash}"` : '';
      // Clear the horizontal wire underneath the bridge, then restore the vertical
      // wire so it remains visually continuous through the crossing.
      masks += `<path class="fbd-jump-mask" d="M${x - radius} ${y} H${x + radius}"/>`;
      verticals +=
        `<path class="fbd-jump-vertical"${dashed} d="M${x} ${y - arch + 1} V${y + arch - 1}"/>`;
      const horizontalDash = routeDashArray(crossing.horizontalRoute);
      const horizontalDashed = horizontalDash ? ` stroke-dasharray="${horizontalDash}"` : '';
      arches +=
        `<path class="fbd-jump-arch"${horizontalDashed} d="M${x - radius} ${y} Q${x} ${y - arch * 1.8} ${x + radius} ${y}"/>`;
    });
    return masks + verticals + arches;
  }

  function drawWires(ctx, x, y) {
    const routes = buildWireRoutes(ctx, x, y);
    let wires = routes
      .map((route) => {
        const dashArray = routeDashArray(route);
        const dash = dashArray ? ` stroke-dasharray="${dashArray}"` : '';
        let out = `<path class="w"${dash} d="${route.d}"/>`;
        if (route.edge.back) {
          const labelSegment = route.segments[2];
          out += txt(labelSegment.x2 + 6, labelSegment.y - 3, 'previous scan', 'm', 'start');
        }
        return out;
      })
      .join('');
    if (ctx.wireJumps) wires += drawWireJumps(findWireCrossings(routes));
    return wires;
  }

  function drawBlocks(ctx, x, y) {
    const { blocks, sourceOf } = ctx;
    let boxes = '';
    blocks.forEach((b) => {
      const bx = x + b.x;
      const by = y + b.y;
      boxes +=
        `<g class="fbd-block fbd-node" data-line="${b.node.line}" data-fbd-block="${esc(b.key)}" data-diagram="${esc(ctx.diagramName)}">` +
        hit(bx - 6, by - 6, b.w + 12, b.h + 12) +
        drawBlock(b, bx, by, { literal: (p, v) => !sourceOf(v) });
      boxes += '</g>';
    });
    return boxes;
  }

  /** Outputs wired to variables (`pin => variable`): a short stub from the output pin, stacked when a pin has several. */
  function drawAssigns(ctx, x, y) {
    const { assigns, edges, pinY } = ctx;
    const slotsUsed = new Map(); // block -> { pin: next free slot }
    let out = '';
    assigns.forEach((a) => {
      const b = a.block;
      if (!b) return;
      const fx = x + b.x + b.w;
      const fy = pinY(y, b, b.outs, a.pin);
      if (!slotsUsed.has(b)) slotsUsed.set(b, {});
      const slots = slotsUsed.get(b);
      // The first slot is taken when another block already reads this output.
      if (slots[a.pin] === undefined) {
        slots[a.pin] = edges.some((e) => e.from === b && e.fp === a.pin) ? 1 : 0;
      }
      const n = slots[a.pin]++;
      out +=
        `<g data-line="${a.line}" data-out-pin="${a.pin}" data-out-target="${a.target}">` +
        hit(fx + 4, fy - 8 + n * 14, a.target.length * CHAR_W + 44, 16) +
        (n
          ? `<path class="w" d="M${fx} ${fy} H${fx + 8} V${fy + n * 14} H${fx + 24}"/>`
          : line(fx, fy, fx + 24, fy)) +
        txt(fx + 28, fy + 4 + n * 14, a.target, '', 'start') +
        '</g>';
    });
    return out;
  }

  // ---------- free-layout drawing ----------

  const wireKey = (edge) => layoutMeta.edgeKey(edge.from.key, edge.fp, edge.to.key, edge.tp);

  function variableRows(slots, y) {
    const rows = new Map();
    (slots || []).forEach((name, index) => {
      if (name) rows.set(name, y + index * VARIABLE_ROW_H + VARIABLE_ROW_H / 2);
    });
    return rows;
  }

  function drawVariableBars(ctx, x, y) {
    const {
      inputSlots, outputSlots, inputVariablesByName, outputVariablesByName,
      leftBarX, rightBarX, barY, barH,
    } = ctx;
    const column = (direction, slots, variables, x0) => {
      const name = direction;
      const title = txt(x + x0 + VARIABLE_BAR_W / 2, y + barY + 18, name === 'input' ? 'VAR_INPUT' : 'VAR_OUTPUT', 'b');
      // Only the VAR_OUTPUT column can be moved sideways. Its header is the grip:
      // the bar stays clear of the "+" button, and the rows below keep their own
      // vertical reorder drag.
      const gripX = x + x0 + 12;
      const gripY = y + barY + 11;
      const header = name === 'output'
        ? `<g class="fbd-variable-column-handle" data-direction="output" data-diagram="${esc(ctx.diagramName)}" ` +
          `data-column-x="${x0}" data-min-x="${ctx.outputColumnMinX}" data-max-x="${ctx.outputColumnMaxX}" ` +
          `tabindex="0" role="slider" aria-orientation="horizontal" aria-label="Move VAR_OUTPUT column horizontally" ` +
          `aria-valuemin="${ctx.outputColumnMinX}" aria-valuemax="${ctx.outputColumnMaxX}" aria-valuenow="${x0}">` +
          `<title>Drag to move the VAR_OUTPUT column (arrow keys also work)</title>` +
          rect('fbd-variable-column-handle-bg', x + x0 + 1, y + barY + 1, VARIABLE_BAR_W - 37, 32, 3) +
          [0, 5].map((dx) => [0, 6, 12].map((dy) =>
            `<circle class="fbd-variable-grip-dot" cx="${gripX + dx}" cy="${gripY + dy}" r="1.3"/>`).join('')).join('') +
          title +
          '</g>'
        : title;
      let out = `<g class="fbd-variable-column" data-column="${name}" data-row-step="${VARIABLE_ROW_H}" data-column-width="${VARIABLE_BAR_W}">` +
        rect('fbd-variable-column-bg', x + x0, y + barY, VARIABLE_BAR_W, barH, 4) +
        header +
        `<g class="fbd-variable-add" data-direction="${name}" data-diagram="${esc(ctx.diagramName)}" role="button" tabindex="0" aria-label="Add ${name === 'input' ? 'input' : 'output'} variable">` +
        rect('fbd-variable-add-bg', x + x0 + VARIABLE_BAR_W - 29, y + barY + 5, 22, 22, 4) +
        txt(x + x0 + VARIABLE_BAR_W - 18, y + barY + 21, '+', 'b') +
        '</g>';
      slots.forEach((variableName, index) => {
        const cy = y + barY + 42 + index * VARIABLE_ROW_H + VARIABLE_ROW_H / 2;
        if (!variableName || !variables.has(variableName)) {
          out += `<g class="fbd-variable-slot fbd-variable-placeholder" data-slot-index="${index}" data-direction="${name}" data-diagram="${esc(ctx.diagramName)}" aria-label="Empty ${name} variable slot ${index + 1}">` +
            rect('fbd-variable-placeholder-bg', x + x0 + 5, cy - 13, VARIABLE_BAR_W - 10, 26, 3) +
            '</g>';
          return;
        }
        const variable = variables.get(variableName);
        const label = variable.address || variable.name;
        const secondary = variable.address && variable.address !== variable.name;
        out += `<g class="fbd-variable-slot fbd-variable-row" data-variable="${esc(variable.name)}" data-direction="${name}" data-diagram="${esc(ctx.diagramName)}" data-slot-index="${index}" tabindex="0" role="button" aria-label="${esc(variable.name)}">` +
          rect('fbd-variable-row-bg', x + x0 + 5, cy - 13, VARIABLE_BAR_W - 10, 26, 3) +
          txt(x + x0 + 12, cy + 4, label, 'b', 'start') +
          (secondary ? txt(x + x0 + VARIABLE_BAR_W - 34, cy + 4, variable.name, 'm', 'end') : '') +
          `<g class="fbd-variable-move" data-direction="${name}" data-diagram="${esc(ctx.diagramName)}" data-slot-index="${index}" data-delta="-1" role="button" tabindex="0" aria-label="Move ${esc(variable.name)} up">` +
          txt(x + x0 + VARIABLE_BAR_W - 29, cy + 4, '↑', 'm') +
          '</g>' +
          `<g class="fbd-variable-move" data-direction="${name}" data-diagram="${esc(ctx.diagramName)}" data-slot-index="${index}" data-delta="1" role="button" tabindex="0" aria-label="Move ${esc(variable.name)} down">` +
          txt(x + x0 + VARIABLE_BAR_W - 13, cy + 4, '↓', 'm') +
          '</g>' +
          '</g>';
      });
      return out + '</g>';
    };
    return column('input', inputSlots, inputVariablesByName, leftBarX) +
      column('output', outputSlots, outputVariablesByName, rightBarX);
  }

  function freeBlockObstacles(ctx, x, y) {
    return ctx.blocks.map((blockItem) => ({
      left: x + blockItem.x - FREE_ROUTE_BLOCK_CLEARANCE,
      right: x + blockItem.x + blockItem.w + FREE_ROUTE_BLOCK_CLEARANCE,
      top: y + blockItem.y - FREE_ROUTE_BLOCK_CLEARANCE,
      bottom: y + blockItem.y + blockItem.h + FREE_ROUTE_BLOCK_CLEARANCE,
      kind: 'block',
    }));
  }

  /**
   * Variable bars are hard routing obstacles with a small visual clearance.
   * Their actual edges remain legal wire terminals, but routes must not use a
   * column edge as a long vertical lane. Variable wires leave/enter through a
   * short horizontal stub, then continue outside this clearance envelope.
   */
  function freeRouteObstacles(ctx, x, y) {
    const obstacles = freeBlockObstacles(ctx, x, y);

    // Free-layout blocks can show constants or external values immediately to
    // the left of an input pin (for example `clear` or `10`). Those labels sit
    // outside the block rectangle, so block-only obstacle checks let unrelated
    // wires run directly through their text. Treat the label and its short pin
    // stub as a small routing obstacle too. Input variables already shown in the
    // VAR_INPUT column and pins driven by another block are not drawn here.
    const inputNames = new Set((ctx.inputVars || []).map((variable) => variable.name));
    ctx.blocks.forEach((blockItem) => {
      blockItem.ins.forEach((pin) => {
        const value = blockItem.args[pin];
        if (value === undefined || ctx.sourceOf(value) || inputNames.has(value)) return;
        const pinY = ctx.pinY(y, blockItem, blockItem.ins, pin);
        const blockX = x + blockItem.x;
        const textWidth = String(value).length * CHAR_W;
        obstacles.push({
          left: blockX - 24 - textWidth - 4,
          right: blockX - 18 + 4,
          top: pinY - FREE_ROUTE_INPUT_LABEL_CLEARANCE_Y,
          bottom: pinY + FREE_ROUTE_INPUT_LABEL_CLEARANCE_Y,
          kind: 'input-label',
        });
      });
    });

    if (ctx.barH > 0) {
      obstacles.push(
        {
          left: x + ctx.leftBarX - FREE_ROUTE_COLUMN_CLEARANCE,
          right: x + ctx.leftBarX + VARIABLE_BAR_W + FREE_ROUTE_COLUMN_CLEARANCE,
          top: y + ctx.barY - FREE_ROUTE_COLUMN_CLEARANCE,
          bottom: y + ctx.barY + ctx.barH + FREE_ROUTE_COLUMN_CLEARANCE,
          kind: 'input-column',
          routeLeft: x + ctx.leftBarX,
          routeRight: x + ctx.leftBarX + VARIABLE_BAR_W,
        },
        {
          left: x + ctx.rightBarX - FREE_ROUTE_COLUMN_CLEARANCE,
          right: x + ctx.rightBarX + VARIABLE_BAR_W + FREE_ROUTE_COLUMN_CLEARANCE,
          top: y + ctx.barY - FREE_ROUTE_COLUMN_CLEARANCE,
          bottom: y + ctx.barY + ctx.barH + FREE_ROUTE_COLUMN_CLEARANCE,
          kind: 'output-column',
          routeLeft: x + ctx.rightBarX,
          routeRight: x + ctx.rightBarX + VARIABLE_BAR_W,
        },
      );
    }
    return obstacles;
  }

  function pointInsideObstacle(point, obstacle) {
    return point.x > obstacle.left && point.x < obstacle.right &&
      point.y > obstacle.top && point.y < obstacle.bottom;
  }

  function clearOfObstacles(a, b, obstacles) {
    if (a.y === b.y) {
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      return !obstacles.some((obstacle) =>
        a.y > obstacle.top && a.y < obstacle.bottom &&
        right > obstacle.left && left < obstacle.right,
      );
    }
    if (a.x === b.x) {
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      return !obstacles.some((obstacle) =>
        a.x > obstacle.left && a.x < obstacle.right &&
        bottom > obstacle.top && top < obstacle.bottom,
      );
    }
    return false;
  }

  function simplifyOrthogonalPoints(points) {
    const result = [];
    (points || []).forEach((point) => {
      const next = { x: point.x, y: point.y };
      const previous = result[result.length - 1];
      if (previous && previous.x === next.x && previous.y === next.y) return;
      if (result.length >= 2) {
        const before = result[result.length - 2];
        if ((before.x === previous.x && previous.x === next.x) ||
            (before.y === previous.y && previous.y === next.y)) {
          result.pop();
        }
      }
      result.push(next);
    });
    return result;
  }

  function heapPush(heap, item) {
    let index = heap.length;
    heap.push(item);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (heap[parent].f <= item.f) break;
      heap[index] = heap[parent];
      index = parent;
    }
    heap[index] = item;
  }

  function heapPop(heap) {
    if (!heap.length) return null;
    const first = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= heap.length) break;
        let child = left;
        if (right < heap.length && heap[right].f < heap[left].f) child = right;
        if (heap[child].f >= last.f) break;
        heap[index] = heap[child];
        index = child;
      }
      heap[index] = last;
    }
    return first;
  }

  /** Find a short Manhattan route whose segments do not cross any block obstacle. */
  function routeAroundBlocks(start, end, obstacles, maxX) {
    if (start.x === end.x && start.y === end.y) return [{ x: start.x, y: start.y }];
    if (obstacles.some((obstacle) => pointInsideObstacle(start, obstacle) || pointInsideObstacle(end, obstacle))) {
      return null;
    }

    if (Number.isFinite(maxX) && (start.x > maxX || end.x > maxX)) return null;
    const allX = [start.x, end.x];
    const allY = [start.y, end.y];
    obstacles.forEach((obstacle) => {
      allX.push(obstacle.left, obstacle.right);
      allY.push(obstacle.top, obstacle.bottom);
    });
    const minX = Math.min(...allX) - 32;
    const gridMaxX = Number.isFinite(maxX) ? maxX : Math.max(...allX) + 32;
    const minY = Math.min(...allY) - 32;
    const maxY = Math.max(...allY) + 32;
    allX.push(minX, gridMaxX);
    allY.push(minY, maxY);
    const xs = Array.from(new Set(allX.filter((value) => !Number.isFinite(maxX) || value <= maxX))).sort((a, b) => a - b);
    const ys = Array.from(new Set(allY)).sort((a, b) => a - b);
    const xIndex = new Map(xs.map((value, index) => [value, index]));
    const yIndex = new Map(ys.map((value, index) => [value, index]));
    const nx = xs.length;
    const nodeCount = nx * ys.length;
    const valid = new Uint8Array(nodeCount);
    for (let yi = 0; yi < ys.length; yi++) {
      for (let xi = 0; xi < nx; xi++) {
        const point = { x: xs[xi], y: ys[yi] };
        valid[yi * nx + xi] = obstacles.some((obstacle) => pointInsideObstacle(point, obstacle)) ? 0 : 1;
      }
    }

    const sx = xIndex.get(start.x);
    const sy = yIndex.get(start.y);
    const ex = xIndex.get(end.x);
    const ey = yIndex.get(end.y);
    const startNode = sy * nx + sx;
    const endNode = ey * nx + ex;
    if (!valid[startNode] || !valid[endNode]) return null;

    const stateOf = (node, direction) => node * 3 + direction;
    const startState = stateOf(startNode, 0);
    const scores = new Map([[startState, 0]]);
    const previous = new Map();
    const open = [];
    const heuristic = (xi, yi) => Math.abs(xs[xi] - end.x) + Math.abs(ys[yi] - end.y);
    heapPush(open, { state: startState, f: heuristic(sx, sy), g: 0 });
    let goalState = null;

    while (open.length) {
      const current = heapPop(open);
      if (current.g !== scores.get(current.state)) continue;
      const direction = current.state % 3;
      const node = Math.floor(current.state / 3);
      if (node === endNode) {
        goalState = current.state;
        break;
      }
      const yi = Math.floor(node / nx);
      const xi = node % nx;
      const neighbors = [
        [xi - 1, yi, 1], [xi + 1, yi, 1],
        [xi, yi - 1, 2], [xi, yi + 1, 2],
      ];
      neighbors.forEach(([nextX, nextY, nextDirection]) => {
        if (nextX < 0 || nextX >= nx || nextY < 0 || nextY >= ys.length) return;
        const nextNode = nextY * nx + nextX;
        if (!valid[nextNode]) return;
        const a = { x: xs[xi], y: ys[yi] };
        const b = { x: xs[nextX], y: ys[nextY] };
        if (!clearOfObstacles(a, b, obstacles)) return;
        const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        const bendCost = direction && direction !== nextDirection ? FREE_ROUTE_TURN_COST : 0;
        const nextG = current.g + length + bendCost;
        const nextState = stateOf(nextNode, nextDirection);
        if (nextG >= (scores.get(nextState) ?? Infinity)) return;
        scores.set(nextState, nextG);
        previous.set(nextState, current.state);
        heapPush(open, { state: nextState, g: nextG, f: nextG + heuristic(nextX, nextY) });
      });
    }

    if (goalState === null) return null;
    const route = [];
    let state = goalState;
    while (state !== undefined) {
      const node = Math.floor(state / 3);
      route.push({ x: xs[node % nx], y: ys[Math.floor(node / nx)] });
      if (state === startState) break;
      state = previous.get(state);
    }
    return simplifyOrthogonalPoints(route.reverse());
  }

  /**
   * Prefer a vertical riser beside an input block, followed by a short horizontal
   * pin lead. Without this local approach, the shortest path often runs for most
   * of the diagram at the exact Y coordinate of the first input pin, visually
   * appearing to run through the block's header/instance label.
   */
  function routeToInputApproach(start, endApproach, obstacles) {
    const offsets = [0, 8, 16, 28, 44, 64, 88, 120];
    for (const offset of offsets) {
      const laneX = endApproach.x - offset;
      const laneStart = { x: laneX, y: start.y };
      const laneEnd = { x: laneX, y: endApproach.y };
      if (!clearOfObstacles(laneStart, laneEnd, obstacles)) continue;
      if (!clearOfObstacles(laneEnd, endApproach, obstacles)) continue;
      const firstLeg = routeAroundBlocks(start, laneStart, obstacles);
      if (!firstLeg) continue;
      return simplifyOrthogonalPoints(firstLeg.concat([laneEnd, endApproach]));
    }
    // A crowded layout may not leave room for a vertical entry corridor. In that
    // case retain the ordinary A* route; it is still obstacle-safe and pin-attached.
    return routeAroundBlocks(start, endApproach, obstacles);
  }

  /** Keep destination-side vertical risers distinct without lengthening the pin stub. */
  function routeToInputLane(start, endApproach, obstacles, laneX) {
    if (!Number.isFinite(laneX) || laneX > endApproach.x || laneX <= start.x) return null;
    const laneStart = { x: laneX, y: start.y };
    const laneEnd = { x: laneX, y: endApproach.y };
    const firstLeg = routeAroundBlocks(start, laneStart, obstacles);
    if (
      !firstLeg ||
      !clearOfObstacles(laneStart, laneEnd, obstacles) ||
      !clearOfObstacles(laneEnd, endApproach, obstacles)
    ) return null;
    return simplifyOrthogonalPoints(firstLeg.concat([laneEnd, endApproach]));
  }

  function routeIsClear(points, obstacles) {
    return points.slice(0, -1).every((point, index) =>
      clearOfObstacles(point, points[index + 1], obstacles),
    );
  }

  /** Last-resort orthogonal detours for extremely crowded/overlapping layouts. */
  function orthogonalFallbackRoute(start, end, obstacles) {
    const candidates = [
      [start, { x: end.x, y: start.y }, end],
      [start, { x: start.x, y: end.y }, end],
    ];
    if (obstacles.length) {
      const top = Math.min(...obstacles.map((obstacle) => obstacle.top)) - 32;
      const bottom = Math.max(...obstacles.map((obstacle) => obstacle.bottom)) + 32;
      const left = Math.min(...obstacles.map((obstacle) => obstacle.left)) - 32;
      const right = Math.max(...obstacles.map((obstacle) => obstacle.right)) + 32;
      candidates.push(
        [start, { x: start.x, y: top }, { x: end.x, y: top }, end],
        [start, { x: start.x, y: bottom }, { x: end.x, y: bottom }, end],
        [start, { x: left, y: start.y }, { x: left, y: end.y }, end],
        [start, { x: right, y: start.y }, { x: right, y: end.y }, end],
      );
    }
    const safe = candidates.find((candidate) => routeIsClear(candidate, obstacles));
    // The renderer must never emit a diagonal, even in a physically impossible
    // arrangement where overlapping obstacles leave no collision-free corridor.
    return simplifyOrthogonalPoints(safe || candidates[0]);
  }

  /**
   * Route from live pin coordinates while treating every block as an obstacle.
   * Output pins leave to the right and input pins are approached from the left;
   * waypoints are kept when reachable, but never allowed to force a path through a block.
   */
  function routeFreeWire(ctx, x, y, start, end, options) {
    const opts = options || {};
    const obstacles = freeRouteObstacles(ctx, x, y);
    const startEscape = opts.startBlock
      ? { x: start.x + FREE_ROUTE_PORT_LEAD, y: start.y }
      : opts.startColumn
        ? { x: start.x + FREE_ROUTE_COLUMN_LEAD, y: start.y }
        : { x: start.x, y: start.y };
    // Output-variable connections must enter the VAR_OUTPUT bar horizontally.
    // Keep their vertical riser in the canvas, one port lead before the bar edge,
    // instead of routing vertically along the bar boundary.
    const endApproach = opts.endBlock || opts.endColumn
      ? { x: end.x - FREE_ROUTE_PORT_LEAD, y: end.y }
      : { x: end.x, y: end.y };
    // Output-variable routes must remain entirely on the canvas side of the
    // VAR_OUTPUT bar; obstacle avoidance alone can otherwise choose its far side.
    const outputColumn = opts.endColumn === 'output'
      ? obstacles.find((obstacle) => obstacle.kind === 'output-column')
      : null;
    const maxRouteX = outputColumn ? outputColumn.routeLeft - 1 : undefined;
    const waypoints = (opts.waypoints || []).filter((point) =>
      Number.isFinite(point.x) && Number.isFinite(point.y) &&
      (!Number.isFinite(maxRouteX) || point.x <= maxRouteX) &&
      !obstacles.some((obstacle) => pointInsideObstacle(point, obstacle)),
    );

    let route = [start];
    if (startEscape.x !== start.x || startEscape.y !== start.y) route.push(startEscape);
    let current = startEscape;
    waypoints.forEach((waypoint) => {
      const leg = routeAroundBlocks(current, waypoint, obstacles, maxRouteX);
      if (!leg) return;
      route.push(...leg.slice(1));
      current = waypoint;
    });
    const finalLeg = opts.endBlock && opts.verticalInputApproach !== false
      ? (routeToInputLane(current, endApproach, obstacles, opts.destinationLaneX) ||
        routeToInputApproach(current, endApproach, obstacles))
      : routeAroundBlocks(current, endApproach, obstacles, maxRouteX);
    if (finalLeg) {
      route.push(...finalLeg.slice(1));
    } else {
      // If a stale user waypoint became unreachable after blocks were moved,
      // discard it and recompute a safe route between the live pin leads.
      const safeRoute = opts.endBlock && opts.verticalInputApproach !== false
        ? routeToInputApproach(startEscape, endApproach, obstacles)
        : routeAroundBlocks(startEscape, endApproach, obstacles, maxRouteX);
      route = [start];
      if (startEscape.x !== start.x || startEscape.y !== start.y) route.push(startEscape);
      if (safeRoute) route.push(...safeRoute.slice(1));
      else {
        const fallback = orthogonalFallbackRoute(startEscape, endApproach, obstacles);
        const boundedFallback = Number.isFinite(maxRouteX) && fallback.some((point) => point.x > maxRouteX)
          ? routeAroundBlocks(startEscape, endApproach, obstacles, maxRouteX)
          : fallback;
        if (boundedFallback) route.push(...boundedFallback.slice(1));
      }
    }
    if (end.x !== endApproach.x || end.y !== endApproach.y) route.push(end);
    const simplified = simplifyOrthogonalPoints(route);
    return layoutMeta.isOrthogonalRoute(simplified)
      ? simplified
      : simplifyOrthogonalPoints(layoutMeta.orthogonalizeRoute(start, end, simplified.slice(1, -1)));
  }

  function buildVariableWireRoutes(ctx, x, y) {
    const { blocks, inputVars, outputVars, inputRows, outputRows, rightBarX } = ctx;
    const inputNames = new Set(inputVars.map((variable) => variable.name));
    const outputNames = new Set(outputVars.map((variable) => variable.name));
    const routes = [];
    blocks.forEach((blockItem) => {
      blockItem.ins.forEach((pin) => {
        const value = blockItem.args[pin];
        if (!inputNames.has(value)) return;
        const rowY = y + inputRows.get(value);
        const sx = x + VARIABLE_BAR_W;
        const tx = x + blockItem.x;
        const ty = ctx.pinY(y, blockItem, blockItem.ins, pin);
        const key = layoutMeta.edgeKey('@input', value, blockItem.key, pin);
        const saved = ctx.meta.wires[key];
        const bends = saved && Array.isArray(saved.bends)
          ? saved.bends.map((point) => ({ x: x + point.x, y: y + point.y }))
          : [];
        const points = routeFreeWire(ctx, x, y, { x: sx, y: rowY }, { x: tx, y: ty }, {
          startColumn: 'input',
          endBlock: blockItem,
          waypoints: bends,
        });
        routes.push({ key, points, segments: segmentsFromPoints(points), variable: true, edge: { back: false }, dashArray: '3 2', hasManualBends: !!(saved && Array.isArray(saved.bends) && saved.bends.length) });
      });
    });
    blocks.forEach((blockItem) => {
      blockItem.outs.forEach((pin) => {
        const assignment = ctx.assigns.find(
          (item) => item.block === blockItem && item.pin === pin && outputNames.has(item.target),
        );
        if (!assignment) return;
        const rowY = y + outputRows.get(assignment.target);
        const sx = x + blockItem.x + blockItem.w;
        const sy = ctx.pinY(y, blockItem, blockItem.outs, pin);
        const tx = x + rightBarX;
        const key = layoutMeta.edgeKey(blockItem.key, pin, '@output', assignment.target);
        const saved = ctx.meta.wires[key];
        const bends = saved && Array.isArray(saved.bends)
          ? saved.bends.map((point) => ({ x: x + point.x, y: y + point.y }))
          : [];
        const points = routeFreeWire(ctx, x, y, { x: sx, y: sy }, { x: tx, y: rowY }, {
          startBlock: blockItem,
          endColumn: 'output',
          waypoints: bends,
        });
        routes.push({ key, points, segments: segmentsFromPoints(points), variable: true, edge: { back: false }, dashArray: '3 2', hasManualBends: !!(saved && Array.isArray(saved.bends) && saved.bends.length) });
      });
    });
    return routes;
  }

  function buildFreeWireRoutes(ctx, x, y) {
    const { edges, H, pinY } = ctx;
    let backCount = 0;

    // Give each incoming connection in a block layer its own vertical riser.
    // Place the lane bank beyond the widest displayed input value in that layer,
    // so the risers cannot cut through labels like `clear` or `10` on other pins.
    const maxInputLabelWidthByLayer = new Map();
    const inputNames = new Set((ctx.inputVars || []).map((variable) => variable.name));
    ctx.blocks.forEach((blockItem) => {
      const widestLabel = Math.max(0, ...blockItem.ins.map((pin) => {
        const value = blockItem.args[pin];
        return value !== undefined && !ctx.sourceOf(value) && !inputNames.has(value)
          ? String(value).length * CHAR_W
          : 0;
      }));
      maxInputLabelWidthByLayer.set(
        blockItem.layer,
        Math.max(maxInputLabelWidthByLayer.get(blockItem.layer) || 0, widestLabel),
      );
    });

    const nextLaneByLayer = new Map();
    const destinationLaneByEdge = new Map();
    edges.forEach((edge) => {
      if (edge.back) return;
      const index = nextLaneByLayer.get(edge.to.layer) || 0;
      const labelClearance = (maxInputLabelWidthByLayer.get(edge.to.layer) || 0) +
        FREE_ROUTE_INPUT_LABEL_GAP_X;
      destinationLaneByEdge.set(
        edge,
        x + edge.to.x - FREE_ROUTE_PORT_LEAD - labelClearance -
          index * FREE_ROUTE_DESTINATION_LANE_GAP_X,
      );
      nextLaneByLayer.set(edge.to.layer, index + 1);
    });

    return edges.map((edge) => {
      const start = {
        x: x + edge.from.x + edge.from.w,
        y: pinY(y, edge.from, edge.from.outs, edge.fp),
      };
      const end = {
        x: x + edge.to.x,
        y: pinY(y, edge.to, edge.to.ins, edge.tp),
      };
      const manual = ctx.meta.wires[wireKey(edge)];
      const waypoints = manual && Array.isArray(manual.bends)
        ? manual.bends.map((point) => ({ x: x + point.x, y: y + point.y }))
        : [];
      if (!waypoints.length && edge.back) {
        const bottomY = y + H + FREE_BACK_ROUTE_GAP + backCount * 10;
        waypoints.push(
          { x: start.x + 18 + backCount * 4, y: bottomY },
          { x: end.x - 18 - backCount * 4, y: bottomY },
        );
        backCount++;
      }
      const points = routeFreeWire(ctx, x, y, start, end, {
        startBlock: edge.from,
        endBlock: edge.to,
        verticalInputApproach: !edge.back,
        destinationLaneX: waypoints.length || edge.back ? undefined : destinationLaneByEdge.get(edge),
        waypoints,
      });
      return { edge, key: wireKey(edge), points, segments: segmentsFromPoints(points), dashArray: edge.back ? '5 4' : '', hasManualBends: !!(manual && Array.isArray(manual.bends) && manual.bends.length) };
    });
  }

  function segmentMobilityScore(points, index, axis, obstacles, endpointColumnKind) {
    const range = layoutMeta.segmentMovementRange(points, index, axis, obstacles, 160, endpointColumnKind);
    const negative = range.negative || 0;
    const positive = range.positive || 0;
    const smaller = Math.min(negative, positive);
    const larger = Math.max(negative, positive);
    // Prefer handles that can move both ways, but still expose a useful handle
    // where the geometry only leaves room on one side of a block or column.
    return larger < 1 ? -1 : smaller * 2 + larger * 0.35;
  }

  function primaryVerticalHandleSegment(points, obstacles, endpointColumnKind) {
    // Pick the most useful movable interior vertical segment, not merely the
    // longest one. The old length-only choice could put the handle in a narrow
    // pocket where obstacle checks rejected every drag direction.
    let bestIndex = -1;
    let bestScore = -1;
    for (let index = 1; index < points.length - 2; index++) {
      const a = points[index];
      const b = points[index + 1];
      if (a.x !== b.x || a.y === b.y) continue;
      const score = segmentMobilityScore(points, index, 'x', obstacles, endpointColumnKind);
      const length = Math.abs(b.y - a.y);
      const adjustedScore = score < 0 ? -1 : score + Math.min(length, 240) * 0.002;
      if (adjustedScore > bestScore) {
        bestScore = adjustedScore;
        bestIndex = index;
      }
    }
    return bestIndex;
  }

  function movableManualHandleSegments(points, obstacles, endpointColumnKind) {
    const indexes = [];
    for (let index = 1; index < points.length - 2; index++) {
      const a = points[index];
      const b = points[index + 1];
      const horizontal = a.y === b.y && a.x !== b.x;
      const vertical = a.x === b.x && a.y !== b.y;
      if (!horizontal && !vertical) continue;
      if (segmentMobilityScore(points, index, horizontal ? 'y' : 'x', obstacles, endpointColumnKind) >= 0) indexes.push(index);
    }
    return indexes;
  }

  function drawFreeWires(ctx, x, y) {
    const routes = buildFreeWireRoutes(ctx, x, y).concat(buildVariableWireRoutes(ctx, x, y));
    const obstacles = freeRouteObstacles(ctx, x, y);
    const encodedObstacles = escAttr(JSON.stringify(obstacles));
    let out = '';
    let handleLayers = '';
    routes.forEach((route, routeIndex) => {
      const points = route.points;
      const d = points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join(' ');
      const dashArray = routeDashArray(route);
      const dash = dashArray ? ` stroke-dasharray="${dashArray}"` : '';
      const encoded = escAttr(JSON.stringify(points));
      const wireClass = route.variable ? 'w fbd-editable-wire fbd-variable-wire' : 'w fbd-editable-wire';
      out += `<g class="fbd-wire" data-route-id="${routeIndex}" data-wire="${esc(route.key)}" data-diagram="${esc(ctx.diagramName)}" data-origin-x="${x}" data-origin-y="${y}" data-obstacles="${encodedObstacles}">` +
        `<path class="${wireClass}"${dash} d="${d}" data-points="${encoded}"/>` +
        `<path class="fbd-wire-hit" d="${d}" data-points="${encoded}"/>`;
      if (route.edge.back) {
        const bottomSegment = route.segments
          .filter((segment) => segment.kind === 'h')
          .sort((a, b) => Math.abs(b.x2 - b.x1) - Math.abs(a.x2 - a.x1))[0];
        if (bottomSegment) {
          const labelX = (bottomSegment.x1 + bottomSegment.x2) / 2;
          out += txt(labelX + 6, bottomSegment.y - 3, 'previous scan', 'm', 'start');
        }
      }
      out += '</g>';

      // Handles are painted in a final overlay after line-jump bridges. This
      // keeps them visible and pointer-accessible even when a crossing arch or
      // mask happens to sit directly over the handle's center.
      const endpointColumnKind = route.key.startsWith('@input.')
        ? 'input-column'
        : (route.key.includes('->@output.') ? 'output-column' : '');
      const handleIndexes = route.hasManualBends
        ? movableManualHandleSegments(points, obstacles, endpointColumnKind)
        : [primaryVerticalHandleSegment(points, obstacles, endpointColumnKind)].filter((index) => index >= 0);
      if (handleIndexes.length) {
        handleLayers += `<g class="fbd-wire-handles" data-route-id="${routeIndex}" data-wire="${esc(route.key)}" data-diagram="${esc(ctx.diagramName)}" data-origin-x="${x}" data-origin-y="${y}" data-endpoint-obstacle="${endpointColumnKind}" data-obstacles="${encodedObstacles}" data-points="${encoded}">`;
        handleIndexes.forEach((index) => {
          const a = points[index];
          const b = points[index + 1];
          const horizontal = a.y === b.y;
          const cx = (a.x + b.x) / 2;
          const cy = (a.y + b.y) / 2;
          const movement = layoutMeta.segmentMovementRange(points, index, horizontal ? 'y' : 'x', obstacles, 160, endpointColumnKind);
          const movementTitle = horizontal
            ? `Move wire segment up ${Math.round(movement.negative)}px or down ${Math.round(movement.positive)}px`
            : `Move wire segment left ${Math.round(movement.negative)}px or right ${Math.round(movement.positive)}px`;
          handleLayers += `<circle class="fbd-route-handle" data-wire="${esc(route.key)}" data-diagram="${esc(ctx.diagramName)}" data-segment="${index}" data-axis="${horizontal ? 'y' : 'x'}" cx="${cx}" cy="${cy}" r="6.5"><title>${movementTitle}</title></circle>`;
        });
        handleLayers += '</g>';
      }
    });
    if (ctx.wireJumps) out += drawWireJumps(findWireCrossings(routes));
    return out + handleLayers;
  }

  function drawFreeBlocks(ctx, x, y) {
    let out = '';
    // External input variables are already named in the VAR_INPUT column and
    // connected to their pins by dashed routes. Drawing the same name beside
    // the destination pin makes it sit on top of that route, unlike outputs
    // which are named only in the VAR_OUTPUT column. Keep literals (constants)
    // beside pins, but do not duplicate names supplied by the input column.
    const inputNames = new Set((ctx.inputVars || []).map((variable) => variable.name));
    ctx.blocks.forEach((b) => {
      const bx = x + b.x;
      const by = y + b.y;
      out += `<g class="fbd-block fbd-node" data-line="${b.node.line}" data-fbd-block="${esc(b.key)}" data-diagram="${esc(ctx.diagramName)}" data-x="${b.x}" data-y="${b.y}" data-min-x="${FREE_BLOCK_MIN_X}" data-max-x="${Math.max(FREE_BLOCK_MIN_X, ctx.rightBarX - FREE_OUTPUT_COLUMN_MIN_GAP - b.w)}">` +
        hit(bx - 6, by - 6, b.w + 12, b.h + 12) +
        drawBlock(b, bx, by, {
          literal: (pin, value) => !ctx.sourceOf(value) && !inputNames.has(value),
        }) +
        '</g>';
    });
    return out;
  }

  // ---------- entry point ----------

  /**
   * @param d      a Diagram node
   * @param types  variable name -> type name, from the declarations
   * @returns      { w, h, draw(x, y) }
   */
  function layoutFbd(d, types, opts) {
    const options = opts || {};
    const { blocks, byName, assigns } = collectBlocks(d);
    const sourceOf = makeSourceOf(byName);
    resolvePins(blocks, assigns, types, sourceOf);
    const edges = buildEdges(blocks, sourceOf);
    markFeedbackEdges(blocks, edges, options);
    const layers = assignLayers(blocks, edges);
    const { H: lockedH, right: lockedRight, layerRight } = placeBlocks(blocks, layers, edges, sourceOf);

    const document = options.layoutDocument;
    let meta = document && document.diagrams && document.diagrams[d.name];
    const free = !!(meta && meta.layout === 'free');
    let H = lockedH;
    let right = lockedRight;
    let leftBarX = 0;
    let rightBarX = 0;
    let outputColumnMinX = 0;
    let outputColumnMaxX = 0;
    let inputVars = [];
    let outputVars = [];
    let inputSlots = [];
    let outputSlots = [];
    let inputVariablesByName = new Map();
    let outputVariablesByName = new Map();
    let inputRows = new Map();
    let outputRows = new Map();
    let barY = 10;
    let barH = 0;

    if (free) {
      if (!meta.blocks) meta.blocks = {};
      if (!meta.wires) meta.wires = {};
      const unplaced = [];
      blocks.forEach((b) => {
        if (!meta.blocks[b.key]) {
          meta.blocks[b.key] = { x: b.x + FREE_BLOCK_OFFSET_X, y: b.y + FREE_BLOCK_OFFSET_Y };
          unplaced.push(b);
        }
        // Older sidecars may contain blocks placed over the fixed input column.
        // Normalize them into the actual canvas so wires never need to cross it.
        meta.blocks[b.key].x = Math.max(FREE_BLOCK_MIN_X, Number(meta.blocks[b.key].x) || FREE_BLOCK_MIN_X);
        b.x = meta.blocks[b.key].x;
        b.y = meta.blocks[b.key].y;
      });
      const rightOf = (list) => Math.max(0, ...list.map((b) => b.x + b.w));

      // The VAR_OUTPUT column is placed by hand only. Block placement never moves
      // it, with two narrow exceptions: it is seeded once for a diagram that has
      // none yet, and it makes room for a block that appears without a saved
      // position (a freshly added block), since that block has nowhere else to go.
      let columnX = Number.isFinite(meta.outputColumnX) ? meta.outputColumnX : null;
      if (columnX === null) columnX = rightOf(blocks) + FREE_OUTPUT_COLUMN_DEFAULT_GAP;
      else if (unplaced.length && rightOf(unplaced) + FREE_OUTPUT_COLUMN_MIN_GAP > columnX)
        columnX = rightOf(unplaced) + FREE_OUTPUT_COLUMN_DEFAULT_GAP;
      columnX = Math.max(columnX, FREE_BLOCK_MIN_X + FREE_OUTPUT_COLUMN_MIN_GAP);
      // A block that sits beyond the column (hand-edited sidecar, or the column was
      // dragged left in an older session) is moved back in front of it.
      blocks.forEach((b) => {
        const limit = columnX - FREE_OUTPUT_COLUMN_MIN_GAP - b.w;
        if (b.x > limit) {
          b.x = Math.max(FREE_BLOCK_MIN_X, limit);
          meta.blocks[b.key].x = b.x;
        }
      });
      // If even the leftmost legal placement cannot fit, the column yields.
      columnX = Math.max(columnX, rightOf(blocks) + FREE_OUTPUT_COLUMN_MIN_GAP);
      meta.outputColumnX = Math.round(columnX);
      outputColumnMinX = Math.round(rightOf(blocks) + FREE_OUTPUT_COLUMN_MIN_GAP);
      outputColumnMaxX = Math.max(outputColumnMinX, FREE_OUTPUT_COLUMN_MAX_X);
      right = rightOf(blocks);
      H = Math.max(lockedH, ...blocks.map((b) => b.y + b.h), 0);

      const variables = options.variables || { input: [], output: [] };
      const inputByName = new Map(variables.input.map((variable) => [variable.name, variable]));
      const outputByName = new Map(variables.output.map((variable) => [variable.name, variable]));
      inputVariablesByName = inputByName;
      outputVariablesByName = outputByName;
      inputSlots = layoutMeta.arrangeVariableSlots(
        variables.input, meta.inputOrder, meta.inputSlots, DEFAULT_VARIABLE_SLOTS,
      );
      outputSlots = layoutMeta.arrangeVariableSlots(
        variables.output, meta.outputOrder, meta.outputSlots, DEFAULT_VARIABLE_SLOTS,
      );
      // Persist the expanded slot arrays in memory so reorder operations always
      // have stable row identities and are included in the companion JSON on save.
      meta.inputSlots = inputSlots.slice();
      meta.outputSlots = outputSlots.slice();
      inputVars = inputSlots.filter(Boolean).map((name) => inputByName.get(name)).filter(Boolean);
      outputVars = outputSlots.filter(Boolean).map((name) => outputByName.get(name)).filter(Boolean);
      const firstRowY = barY + 42;
      inputRows = variableRows(inputSlots, firstRowY);
      outputRows = variableRows(outputSlots, firstRowY);
      barH = Math.max(62, 42 + Math.max(inputSlots.length, outputSlots.length) * VARIABLE_ROW_H);
      H = Math.max(H, barY + barH + 8);
      rightBarX = meta.outputColumnX;
      right = rightBarX + VARIABLE_BAR_W;
    }

    let outLabelW = 0;
    assigns.forEach((a) => {
      outLabelW = Math.max(outLabelW, a.target.length * CHAR_W + 50);
    });
    const backCount = edges.filter((e) => e.back).length;
    const h = H + (backCount ? backCount * 10 + (free ? FREE_BACK_ROUTE_GAP : 14) : 0) + 8;
    const w = free ? right + 30 : Math.max(right + Math.max(outLabelW, 30), 240);

    const pinY = (y, b, list, p) => y + b.y + PIN_TOP + list.indexOf(p) * PIN_PITCH;
    const ctx = {
      blocks,
      assigns,
      edges,
      sourceOf,
      pinY,
      H,
      h,
      layerRight,
      wireJumps: options.wireJumps !== false,
      free,
      meta: meta || { wires: {} },
      diagramName: d.name,
      inputVars,
      outputVars,
      inputSlots,
      outputSlots,
      inputVariablesByName,
      outputVariablesByName,
      inputRows,
      outputRows,
      leftBarX,
      rightBarX,
      outputColumnMinX,
      outputColumnMaxX,
      barY,
      barH,
    };
    return {
      w,
      h,
      free,
      draw: (x, y) => {
        if (!free) {
          return (
            drawWires(ctx, x, y) +
            drawBlocks(ctx, x, y) +
            drawAssigns(ctx, x, y)
          );
        }
        // Variable columns are painted first, so their wire stubs remain visible above them.
        const outputNames = new Set(outputVars.map((variable) => variable.name));
        const regularAssignments = Object.assign({}, ctx, {
          assigns: assigns.filter((assignment) => !outputNames.has(assignment.target)),
        });
        return (
          drawVariableBars(ctx, x, y) +
          drawFreeWires(ctx, x, y) +
          drawFreeBlocks(ctx, x, y) +
          drawAssigns(regularAssignments, x, y)
        );
      },
    };
  }

  return { layoutFbd, autoArrangeFbd, pinsOf };
});
