/*
 * The execution control chart (ECC) of a BASIC block as a state chart. Pure: AST in, SVG out.
 *
 *   renderEcc(chart) -> { out, w, h }
 *
 *   +-----------+  client_request_event AND speed   +-----------+
 *   | ((idle))  | ---------------------------------> |  running  |
 *   | set_idle  |                                     | set_run   |
 *   |  -> ev    | <-- (arc below for backward steps)  |  -> ev    |
 *   +-----------+                                     +-----------+
 *
 * States stand in one row in source order. A transition to the next state is a straight arrow;
 * a transition that skips ahead is an arc above the row, one that goes back (or loops to the
 * same state) is an arc below / above. Arcs that would overlap get their own lane. The initial
 * state has a double border. Inside a state: the action algorithm, then `-> event` for each
 * output event of the action.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./svg.js'));
  else (root.IEC = root.IEC || {}).ecc = factory(root.IEC.svg);
})(typeof self !== 'undefined' ? self : this, function (svg) {
  'use strict';

  const { txt, rect, line, esc } = svg;
  const CH = 7.3; // one monospace character
  const LANE_H = 30;
  const PAD = 12;
  const MIN_GAP = 64;
  const ARROW = 7;

  /** The text lines inside a state box under its name. */
  function actionLines(step) {
    const lines = [];
    step.body.forEach((e) => {
      if (e.type !== 'EccAction') return;
      if (e.algorithm) lines.push({ text: e.algorithm, cls: '', line: e.line });
      // An output event row stands for its FOR line, the algorithm row for the ACTION line.
      e.events.forEach((ev, i) =>
        lines.push({ text: '\u2192 ' + ev, cls: 'hd-ecc-event', line: (e.eventLines && e.eventLines[i]) || e.line }),
      );
    });
    return lines;
  }

  const arrowRight = (x, y) =>
    `<polygon class="arrowhead" points="${x},${y} ${x - ARROW},${y - ARROW * 0.6} ${x - ARROW},${y + ARROW * 0.6}"/>`;
  const arrowDown = (x, y) =>
    `<polygon class="arrowhead" points="${x},${y} ${x - ARROW * 0.6},${y - ARROW} ${x + ARROW * 0.6},${y - ARROW}"/>`;
  const arrowUp = (x, y) =>
    `<polygon class="arrowhead" points="${x},${y} ${x - ARROW * 0.6},${y + ARROW} ${x + ARROW * 0.6},${y + ARROW}"/>`;

  /** Gives each arc the lowest lane in which it does not overlap an arc already there. */
  function assignLanes(arcs) {
    const lanes = [];
    arcs
      .slice()
      .sort((a, b) => a.hi - a.lo - (b.hi - b.lo))
      .forEach((arc) => {
        let k = 0;
        while (lanes[k] && lanes[k].some((o) => !(arc.hi + 6 < o.lo || arc.lo - 6 > o.hi))) k++;
        (lanes[k] = lanes[k] || []).push(arc);
        arc.lane = k;
      });
    return lanes.length;
  }

  function renderEcc(chart) {
    const steps = chart.body.filter((s) => s.type === 'Step');
    if (!steps.length) return { out: '', w: 0, h: 0 };
    const index = {};
    steps.forEach((s, i) => (index[s.name] = i));

    // transitions with a known target
    const trans = [];
    steps.forEach((s, i) =>
      s.body.forEach((e) => {
        if (e.type === 'Transition' && e.to.length && index[e.to[0]] !== undefined)
          trans.push({ from: i, to: index[e.to[0]], cond: String(e.cond), line: e.line });
      }),
    );

    // boxes
    const boxes = steps.map((s) => {
      const lines = actionLines(s);
      const textW = Math.max(s.name.length, ...lines.map((l) => l.text.length)) * CH;
      return { step: s, lines, w: Math.max(112, Math.round(textW + 30)) };
    });
    // A chart reads more clearly when every state has the same footprint. The
    // longest action row determines the shared width; the tallest state below
    // determines the shared height.
    const stateW = Math.max(...boxes.map((b) => b.w));
    boxes.forEach((b) => (b.w = stateW));
    // adjacent forward transitions stack their arrows inside the box height
    const adjacent = {};
    trans.forEach((t) => {
      if (t.to === t.from + 1) (adjacent[t.from] = adjacent[t.from] || []).push(t);
    });
    const stackMax = Math.max(1, ...Object.values(adjacent).map((l) => l.length));
    boxes.forEach((b) => (b.h = Math.max(36 + (b.lines.length ? 8 + b.lines.length * 17 : 0), 26 + stackMax * 18)));
    const rowH = Math.max(...boxes.map((b) => b.h));

    // positions along the row; the gap holds the labels of the straight arrows
    let x = PAD;
    boxes.forEach((b, i) => {
      b.x = x;
      b.cx = x + b.w / 2;
      const labels = (adjacent[i] || []).map((t) => t.cond.length * CH);
      x += b.w + Math.max(MIN_GAP, (labels.length ? Math.max(...labels) : 0) + 28);
    });
    const width = x - Math.max(MIN_GAP, 0) + PAD;

    // arcs: forward skips go above, backward moves below, a loop on one state goes above
    const above = [];
    const below = [];
    // each arc leaves and enters a box at its own x, so arrowheads and lines do not pile up
    const used = {};
    const slot = (box, side, dir) => {
      const key = `${box}:${side}:${dir}`;
      used[key] = (used[key] || 0) + 1;
      return 14 + (used[key] - 1) * 12;
    };
    trans.forEach((t) => {
      if (t.to === t.from + 1) return;
      const a = boxes[t.from];
      const b = boxes[t.to];
      const lw = t.cond.length * CH;
      const arc = { t, side: t.to > t.from ? 'above' : 'below', lw };
      if (t.to === t.from) {
        arc.side = 'above';
        arc.xa = a.x + a.w - 34;
        arc.xb = a.x + a.w - 12;
      } else {
        // leave and enter the box edges at different x so arcs of one state do not share a point
        const fwd = t.to > t.from;
        const side = fwd ? 'above' : 'below';
        arc.xa = a.cx + (fwd ? 1 : -1) * slot(t.from, side, 'out');
        arc.xb = b.cx + (fwd ? -1 : 1) * slot(t.to, side, 'in');
      }
      const mid = (arc.xa + arc.xb) / 2;
      arc.lo = Math.min(arc.xa, arc.xb, mid - lw / 2);
      arc.hi = Math.max(arc.xa, arc.xb, mid + lw / 2);
      (arc.side === 'above' ? above : below).push(arc);
    });
    const lanesAbove = assignLanes(above);
    const lanesBelow = assignLanes(below);
    const y0 = 14 + lanesAbove * LANE_H;
    const bottom = y0 + rowH;

    let s = '';
    // the states
    boxes.forEach((b) => {
      const st = b.step;
      // Every visible state shares the row height. Transitions attach to the common
      // row baseline below, so drawing a shorter state at b.h leaves return arrows
      // visibly detached from its outline (especially the initial state's double border).
      let g = rect('hit hd-ecc-state-hit', b.x, y0, b.w, rowH) + rect('hd-ecc-state', b.x, y0, b.w, rowH, 14);
      if (st.initial) g += rect('hd-ecc-initial', b.x + 4, y0 + 4, b.w - 8, rowH - 8, 11);
      g += txt(b.cx, y0 + 22, st.name, 'b');
      if (b.lines.length) {
        g += line(b.x + 10, y0 + 32, b.x + b.w - 10, y0 + 32, 'hd-ecc-sep');
        b.lines.forEach((l, k) => {
        const rowY = y0 + 36 + k * 17;
        g += svg.lineGroup(
          l.line,
          rect('hd-ecc-action-hit', b.x + 8, rowY, b.w - 16, 17, 2) +
            txt(b.x + 14, y0 + 48 + k * 17, l.text, l.cls, 'start'),
        );
      });
      }
      s += svg.lineGroup(st.line, g);
    });

    // the transitions
    const seen = {};
    const draw = (t, pts, head, label) => {
      const p = pts.map((q) => q.join(',')).join(' ');
      s += svg.lineGroup(
        t.line,
        `<polyline class="hd-ecc-hit" points="${p}"/><polyline class="hd-ecc-t" points="${p}"/>${head}${label}`,
      );
    };
    trans.forEach((t) => {
      if (t.to !== t.from + 1) return;
      const a = boxes[t.from];
      const b = boxes[t.to];
      const k = (seen[t.from] = (seen[t.from] || 0) + 1) - 1;
      const y = y0 + 20 + k * 18;
      draw(
        t,
        [[a.x + a.w, y], [b.x - 1, y]],
        arrowRight(b.x, y),
        txt((a.x + a.w + b.x) / 2, y - 5, t.cond, 'hd-ecc-cond'),
      );
    });
    above.concat(below).forEach((arc) => {
      const t = arc.t;
      const up = arc.side === 'above';
      const yy = up ? y0 - 12 - arc.lane * LANE_H : bottom + 14 + arc.lane * LANE_H;
      const edge = up ? y0 : bottom;
      const pts = [[arc.xa, edge], [arc.xa, yy], [arc.xb, yy], [arc.xb, edge]];
      const mid = (arc.xa + arc.xb) / 2;
      draw(
        t,
        pts,
        up ? arrowDown(arc.xb, edge) : arrowUp(arc.xb, edge),
        txt(mid, up ? yy - 5 : yy + 14, t.cond, 'hd-ecc-cond'),
      );
    });

    return { out: s, w: Math.round(Math.max(width, ...above.concat(below).map((a) => a.hi + PAD))), h: Math.round(bottom + 16 + lanesBelow * LANE_H) };
  }

  return { renderEcc, actionLines };
});
