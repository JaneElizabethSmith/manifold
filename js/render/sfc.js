/*
 * Sequential function chart (SFC) layout and drawing.
 *
 * layoutSfc(steps, joins, opts) returns { w, h, draw(x, y) }.
 *
 * Stages: buildGraph (edges, levels) -> buildCards (steps with their action boxes and transitions)
 *         -> place (columns and rows) -> draw (merges, transitions, joins, steps).
 *
 * Steps are laid out in horizontal levels along the forward flow. A backward
 * transition is an intentional SFC jump: it is drawn either as a compact annotation
 * or as a routed loop with an arrow into its destination step.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../il.js'), require('./svg.js'));
  } else (root.IEC = root.IEC || {}).sfc = factory(root.IL, root.IEC.svg);
})(typeof self !== 'undefined' ? self : this, function (IL, svg) {
  'use strict';

  const { line, txt, rect, arrowTipRight, hit, lineGroup } = svg;

  const STEP_W = 116;
  const STEP_H = 40;
  const ROW_H = 156;
  const TOP_M = 48;
  const LEFT_M = 28;
  const LEFT_M_WITH_JUMPS = 220; // minimum room for routed return transitions
  const ACTION_GAP = 12;
  const ACTION_H = 26;
  const ACTION_LINE_H = 18;
  const ACTION_GROUP_GAP = 4;
  const STACK_CLEARANCE = 64; // wire room between the bottom of an action stack and the next row

  // ---------- model ----------

  /**
   * Edges between known steps, and the horizontal level (rank) of each step.
   * Only forward edges (to a step later in the text) push a step down a level.
   */
  function buildGraph(steps, joins) {
    const byName = Object.create(null);
    const order = Object.create(null);
    const rank = Object.create(null);
    steps.forEach((st, i) => {
      byName[st.name] = st;
      order[st.name] = i;
      rank[st.name] = 0;
    });

    const edges = [];
    steps.forEach((st) => {
      st.body.forEach((node) => {
        if (node.type !== 'Transition') return;
        node.to.forEach((to) => {
          if (byName[to]) edges.push({ from: st.name, to, node });
        });
      });
    });
    joins.forEach((j) => {
      j.from.forEach((from) => {
        j.to.forEach((to) => {
          if (byName[from] && byName[to]) edges.push({ from, to, node: j, join: true });
        });
      });
    });

    for (let pass = 0; pass < steps.length; pass++) {
      let changed = false;
      edges.forEach((e) => {
        if (order[e.to] > order[e.from] && rank[e.to] < rank[e.from] + 1) {
          rank[e.to] = rank[e.from] + 1;
          changed = true;
        }
      });
      if (!changed) break;
    }

    const levels = [];
    steps.forEach((st) => {
      const r = rank[st.name];
      if (!levels[r]) levels[r] = [];
      levels[r].push(st);
    });
    const backwardEdges = edges.filter(
      (e) => !e.join && e.node.type === 'Transition' && order[e.to] <= order[e.from],
    );
    return { byName, rank, edges, levels, backwardEdges };
  }

  /** IEC letter code for the action box: NOW -> N, STO DEL -> SD, LIM T#5s -> L T#5s. */
  function qualLabel(a) {
    const d = IL.QUALIFIERS.filter((x) => x.qual === a.qual)[0];
    return (d ? d.abbr : a.qual) + (a.time ? ` ${a.time}` : '');
  }

  const targetText = (target) =>
    target.target + (target.value !== null ? ` := ${target.value}` : '');

  /**
   * The action boxes of a step, with each atomic FOR operation on its own row. An ACTION draws
   * one box for its own FOR lines (when it has any) and one box per SCOPE inside it, so
   * two scopes make two separate boxes that both carry the action's qualifier. A scope box is
   * labelled with the pin it drives, e.g. `controller1.setpoint`.
   */
  function actionsOf(st) {
    const acts = [];
    const box = (action, holder, scope) => {
      const label = scope ? `${scope.instance}.${scope.pin}:` : '';
      const values = (holder.targets || []).map(targetText);
      acts.push({
        node: action,
        scope: scope || null,
        q: qualLabel(action),
        label,
        values,
        lines: values.map((v) => (label ? `${label} ${v}` : v)),
        targets: holder.targets || [],
        forLines: (holder.targets || []).map((target) => target.line || 0),
      });
    };
    st.body.forEach((b) => {
      if (b.type !== 'Action') return;
      if ((b.targets || []).length || !(b.scopes || []).length) box(b, b, null);
      (b.scopes || []).forEach((sc) => box(b, sc, sc));
    });
    return acts;
  }

  /**
   * One card per step: its visible actions (with box widths), its transitions, and
   * how many actions are hidden. Also collects the transition groups to draw and the
   * single-target transitions that arrive at each step.
   */
  function buildCards(steps, graph, showActions) {
    const { byName, rank } = graph;
    const cards = Object.create(null);
    const transitionGroups = [];
    const incoming = Object.create(null);
    let maxTrailingW = 0;

    steps.forEach((st) => {
      let acts = actionsOf(st);
      const trs = st.body.filter((b) => b.type === 'Transition');
      const total = acts.length;
      if (!showActions) acts = [];
      acts.forEach((a) => {
        if (!a.lines.length) a.lines = [''];
        a.qw = Math.max(46, a.q.length * 7.5 + 16);
        a.tw = Math.max(46, ...a.lines.map((line) => line.length * 7.2 + 18));
        a.h = Math.max(ACTION_H, a.lines.length * ACTION_LINE_H + 8);
        maxTrailingW = Math.max(maxTrailingW, a.qw + a.tw);
      });
      const hidden = showActions ? 0 : total;
      const hiddenLabel = hidden ? `+ ${hidden}${hidden === 1 ? ' action' : ' actions'}` : '';
      const hiddenW = hiddenLabel ? hiddenLabel.length * 7.2 + 10 : 0;
      maxTrailingW = Math.max(maxTrailingW, hiddenW);
      let contentH = STEP_H;
      if (showActions && acts.length) {
        contentH = acts.reduce(
          (height, action, index) => height + action.h + (index ? ACTION_GROUP_GAP : 0),
          0,
        );
        let actionTop = 0;
        acts.forEach((action) => {
          action.y = actionTop;
          actionTop += action.h + ACTION_GROUP_GAP;
        });
      }
      cards[st.name] = {
        node: st,
        acts,
        hidden,
        hiddenLabel,
        contentH,
        trs,
        rank: rank[st.name],
      };
      if (trs.length)
        transitionGroups.push({ from: st.name, nodes: trs, alternative: trs.length > 1 });
      trs.forEach((tr) => {
        if (tr.to.length === 1 && byName[tr.to[0]] && rank[tr.to[0]] > rank[st.name]) {
          (incoming[tr.to[0]] || (incoming[tr.to[0]] = [])).push({ from: st.name, node: tr });
        }
      });
    });
    return { cards, transitionGroups, incoming, maxTrailingW };
  }

  /** Steps with several incoming transitions from different steps share one converging rail. */
  function buildMerges(incoming) {
    const mergeGroups = [];
    const mergeLines = Object.create(null);
    Object.keys(incoming).forEach((target) => {
      const sources = incoming[target]
        .map((e) => e.from)
        .filter((name, i, all) => all.indexOf(name) === i);
      if (sources.length > 1) {
        mergeGroups.push({ target, edges: incoming[target] });
        incoming[target].forEach((e) => {
          mergeLines[e.node.line] = true;
        });
      }
    });
    return { mergeGroups, mergeLines };
  }

  /** Centers each level on the chart and gives every step its (x, y) of the top middle of its box. */
  function place(steps, graph, cards, maxTrailingW) {
    const { levels, rank, backwardEdges } = graph;
    const longestJumpLabel = backwardEdges.reduce(
      (width, edge) => Math.max(width, (`${edge.node.cond} ◄ ${edge.to}`.length + 4) * 7.2),
      0,
    );
    // Every return route gets its own vertical lane. Grow the left gutter rather
    // than letting several routes or their condition labels collide.
    const leftM = backwardEdges.length
      ? Math.max(LEFT_M_WITH_JUMPS, 60 + longestJumpLabel + (backwardEdges.length - 1) * 24)
      : LEFT_M;
    const maxColumns = Math.max(...levels.map((a) => (a ? a.length : 0)).concat([1]));
    // Reserve enough width for the step and its trailing action/count area, but keep the
    // step anchored to the left edge of its column. Hiding actions may shrink the chart;
    // it must not move the step or the chart's left edge.
    const cardW = STEP_W + (maxTrailingW ? ACTION_GAP + maxTrailingW : 0);
    const colW = Math.max(178, cardW + 28);
    const cardInset = 0;
    // Keep the routed return gutter balanced with the right margin. The state
    // columns then stay centred on the chart canvas even when backward transitions
    // need extra room on the left.
    const rightM = leftM;
    const w = leftM + maxColumns * colW + rightM;

    // Rows with many actions need more height than the normal transition spacing.
    const levelHeights = levels.map((level) =>
      Math.max(STEP_H, ...level.map((st) => cards[st.name].contentH)),
    );
    const rowY = [];
    rowY[0] = TOP_M;
    for (let r = 1; r < levels.length; r++) {
      rowY[r] = rowY[r - 1] + Math.max(ROW_H, levelHeights[r - 1] + STACK_CLEARANCE);
    }
    const lastRank = Math.max(...steps.map((st) => rank[st.name]).concat([0]));
    const h = rowY[lastRank] + (levelHeights[lastRank] || STEP_H) + 28;
    const pos = Object.create(null);
    levels.forEach((level, r) => {
      if (!level) return;
      const span = level.length * colW;
      const startX = leftM + (w - leftM - rightM - span) / 2;
      level.forEach((st, c) => {
        pos[st.name] = {
          x: startX + c * colW + cardInset + STEP_W / 2,
          y: rowY[r],
        };
      });
    });
    return { w, h, pos, leftM };
  }

  // ---------- drawing ----------

  function doubleBar(x1, x2, y) {
    let lo = Math.min(x1, x2);
    let hi = Math.max(x1, x2);
    if (hi - lo < 34) {
      lo -= 17;
      hi += 17;
    }
    return line(lo, y - 3, hi, y - 3, 'r') + line(lo, y + 3, hi, y + 3, 'r');
  }

  /**
   * The rail (diverge or converge bar) of alternative transitions. It is not tied to one source
   * line: `data-rail` lists the lines of every transition it joins, so selecting the rail
   * selects all of them, and a click on a transition's own mark still selects only that one.
   */
  const railGroup = (nodes, inner) =>
    `<g data-rail="${nodes.map((n) => n.line).join(' ')}">${inner}</g>`;

  /** The short bar across a wire, with its condition beside it. */
  function transitionMark(x, y, label, node, side) {
    const left = side === 'left';
    const text = label;
    const textW = text.length * 7.2 + 12;
    return lineGroup(
      node.line,
      hit(left ? x - textW - 18 : x - 4, y - 13, textW + 22, 26) +
        line(x - 9, y, x + 9, y, 'r') +
        txt(left ? x - 14 : x + 14, y + 4, text, 'm', left ? 'end' : 'start'),
    );
  }

  /** Converging alternatives share a single (not double) rail; each condition stays on its own branch. */
  function drawMerges(f) {
    let out = '';
    f.model.mergeGroups.forEach((g) => {
      const target = f.top(g.target);
      const sourceY = Math.max(...g.edges.map((e) => f.bottom(e.from).y));
      const railY = sourceY + Math.max(14, (target.y - sourceY) / 2);
      const xs = g.edges.map((e) => f.bottom(e.from).x);
      const all = xs.concat([target.x]);
      const lo = Math.min(...all);
      const hi = Math.max(...all);
      // The rail is selected as a whole (all its transitions) through its own data-rail.
            out += railGroup(
        g.edges.map((e) => e.node),
        hit(lo - 12, railY - 10, hi - lo + 24, 20),
      );
      g.edges.forEach((e, i) => {
        const { x, y: sy } = f.bottom(e.from);
        const mid = sy + (railY - sy) / 2;
        out += line(x, sy, x, mid - 3, 'w');
        out += transitionMark(x, mid, e.node.cond, e.node, i === 0 ? 'left' : 'right');
        out += line(x, mid + 3, x, railY, 'w');
      });
      out += line(lo, railY, hi, railY, 'w');
      out += line(target.x, railY, target.x, target.y, 'w');
    });
    return out;
  }

  /** Alternative transitions share a horizontal divergence rail, with one condition per branch. */
  function drawAlternatives(f, g, source) {
    const { pos } = f.model;
    const targets = g.nodes.map((n) => n.to[0]).filter((n) => pos[n]);
    if (!targets.length) return '';
    const targetXs = targets.map((n) => f.x0 + pos[n].x);
    const railY = source.y + 20;
    const minX = Math.min(...targetXs);
    const maxX = Math.max(...targetXs);
    // The rail is selected as a whole (all its transitions) through its own data-rail.
        let out = railGroup(g.nodes, hit(minX - 16, railY - 10, maxX - minX + 32, 20));
    out += line(source.x, source.y, source.x, railY, 'w');
    out += line(Math.min(source.x, minX), railY, Math.max(source.x, maxX), railY, 'w');
    g.nodes.forEach((tr, i) => {
      const tp = pos[tr.to[0]];
      if (!tp) return;
      const x = f.x0 + tp.x;
      const top = f.y0 + tp.y;
      const mid = (railY + top) / 2;
      out += line(x, railY, x, mid - 3, 'w');
      out += transitionMark(x, mid, tr.cond, tr, i === 0 ? 'left' : 'right');
      out += line(x, mid + 3, x, top, 'w');
    });
    return out;
  }

  /** A transition to several steps at once: a double bar with a wire down to each target. */
  function drawFork(f, tr, source) {
    const { pos } = f.model;
    const xs = tr.to.filter((n) => pos[n]).map((n) => f.x0 + pos[n].x);
    if (!xs.length) return '';
    const railY = source.y + 20;
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    let out = line(source.x, source.y, source.x, railY - 3, 'r');
    out += doubleBar(minX, maxX, railY);
    if (source.x < minX || source.x > maxX) {
      out += line(Math.min(source.x, minX), railY, Math.max(source.x, maxX), railY, 'r');
    }
    // Keep the fork condition below the double bar. Centering it in the gap between
    // branch columns keeps it clear of the incoming stem.
    out += txt((minX + maxX) / 2, railY + 19, tr.cond, 'm');
    tr.to.forEach((n) => {
      if (!pos[n]) return;
      out += line(f.x0 + pos[n].x, railY + 3, f.x0 + pos[n].x, f.y0 + pos[n].y, 'r');
    });
    out += lineGroup(tr.line, hit(minX - 18, railY - 20, maxX - minX + 36, 40));
    return out;
  }

  /** A backward transition as a compact textual jump beside its source step. */
  function drawCompactReturn(f, tr, source) {
    const target = tr.to[0];
    const label = `${tr.cond}  ◄ ${target}`;
    const endX = source.x - STEP_W / 2 - 12;
    const y = source.boxY - STEP_H / 2 + 5;
    const width = label.length * 7.2 + 12;
    return lineGroup(
      tr.line,
      hit(endX - width, y - 15, width + 8, 28) + txt(endX, y, label, 'm', 'end'),
    );
  }

  /**
   * A backward transition routed through its own left-hand lane. The condition is
   * shown on the return wire, and the arrowhead points into the destination step.
   */
  function drawReturnLoop(f, tr, source) {
    const target = tr.to[0];
    const tp = f.model.pos[target];
    if (!tp) return '';
    const lane = f.model.jumpLanes[tr.line] || 0;
    const laneCount = f.model.backwardEdges.length;
    const laneX = f.x0 + f.model.leftM - 26 - (laneCount - 1 - lane) * 24;
    const sourceLeft = source.x - STEP_W / 2;
    const sourceY = source.boxY - STEP_H / 2;
    const targetX = f.x0 + tp.x - STEP_W / 2;
    // Several returns may land at the same step. Give each a distinct point on
    // its left edge so their arrowheads do not stack on top of one another.
    const sameTarget = f.model.backwardEdges.filter((edge) => edge.to === target);
    const targetIndex = sameTarget.findIndex((edge) => edge.node.line === tr.line);
    const targetY =
      f.y0 + tp.y + (STEP_H * (Math.max(0, targetIndex) + 1)) / (sameTarget.length + 1);
    const arrowX = targetX - 1;
    const routeEdge = f.model.backwardEdges.find((edge) => edge.node.line === tr.line);
    const sameRoute = f.model.backwardEdges.filter(
      (edge) => routeEdge && edge.from === routeEdge.from && edge.to === routeEdge.to,
    );
    const routeIndex = sameRoute.findIndex((edge) => edge.node.line === tr.line);
    const baseMarkY = sourceY - Math.min(36, (sourceY - targetY) / 3);
    const markOffset = (Math.max(0, routeIndex) - (sameRoute.length - 1) / 2) * 32;
    const markMinY = targetY + 8;
    const markMaxY = sourceY - 8;
    const markY =
      markMaxY >= markMinY
        ? Math.max(markMinY, Math.min(markMaxY, baseMarkY + markOffset))
        : (sourceY + targetY) / 2;
    const conditionLabel = tr.cond;
    const labelW = conditionLabel.length * 7.2 + 12;
    // All return conditions share a label column to the left of the outermost
    // route. Aligning each label to its own lane lets longer labels run across
    // neighbouring loop wires (for example, an inner label can cross the outer
    // lane). A common right edge keeps every condition clear of every lane.
    const outerLaneX = f.x0 + f.model.leftM - 26 - (laneCount - 1) * 24;
    const labelRight = outerLaneX - 12;
    let out = '';
    out += line(sourceLeft, sourceY, laneX, sourceY, 'w');
    out += line(laneX, sourceY, laneX, markY + 3, 'w');
    out += line(laneX - 7, markY - 3, laneX + 7, markY - 3, 'r');
    out += line(laneX - 7, markY + 3, laneX + 7, markY + 3, 'r');
    out += line(laneX, markY - 3, laneX, targetY, 'w');
    out += line(laneX, targetY, arrowX - 8, targetY, 'w');
    out += arrowTipRight(arrowX, targetY, 8);
    out += txt(labelRight, markY + 4, conditionLabel, 'm', 'end');
    return lineGroup(tr.line, hit(labelRight - labelW - 8, markY - 15, labelW + 16, 30) + out);
  }

  function drawBackward(f, tr, source) {
    return f.model.returnTransitions === 'compact'
      ? drawCompactReturn(f, tr, source)
      : drawReturnLoop(f, tr, source);
  }

  /** A transition to one step: straight down, kinked, or routed back to an earlier step. */
  function drawSingle(f, g, tr, source) {
    const target = tr.to[0];
    const tp = f.model.pos[target];
    if (!tp) return '';
    const x2 = f.x0 + tp.x;
    const y2 = f.y0 + tp.y;
    if (y2 <= source.y) return drawBackward(f, tr, source);
    if (Math.abs(source.x - x2) < 1) {
      const mid = (source.y + y2) / 2;
      return (
        line(source.x, source.y, source.x, mid - 3, 'r') +
        transitionMark(source.x, mid, tr.cond, tr, 'right') +
        line(x2, mid + 3, x2, y2, 'r')
      );
    }
    const rail = source.y + 18;
    return (
      line(source.x, source.y, source.x, rail, 'r') +
      line(Math.min(source.x, x2), rail, Math.max(source.x, x2), rail, 'r') +
      line(x2, rail, x2, y2, 'r') +
      transitionMark(x2, (rail + y2) / 2, tr.cond, tr, x2 >= source.x ? 'right' : 'left')
    );
  }

  function drawTransitions(f) {
    let out = '';
    f.model.transitionGroups.forEach((g) => {
      const source = f.bottom(g.from);
      if (g.alternative) {
        const backward = g.nodes.filter((tr) => {
          const target = f.model.pos[tr.to[0]];
          return target && f.y0 + target.y <= source.y;
        });
        const forward = g.nodes.filter((tr) => backward.indexOf(tr) === -1);
        backward.forEach((tr) => {
          out += drawBackward(f, tr, source);
        });
        if (forward.length > 1)
          out += drawAlternatives(f, { ...g, nodes: forward }, source);
        else if (forward.length === 1)
          out += drawSingle(f, g, forward[0], source);
        return;
      }
      const tr = g.nodes[0];
      if (tr.to.length === 1 && f.model.mergeLines[tr.line]) return; // drawn by drawMerges
      out += tr.to.length > 1 ? drawFork(f, tr, source) : drawSingle(f, g, tr, source);
    });
    return out;
  }

  /** All source steps connect to a double bar; the target(s) leave that bar together. */
  function drawJoins(f) {
    const { pos } = f.model;
    let out = '';
    f.model.joins.forEach((j) => {
      const sources = j.from.filter((n) => pos[n]);
      const targets = j.to.filter((n) => pos[n]);
      if (!sources.length || !targets.length) return;
      const sourceXs = sources.map((n) => f.x0 + pos[n].x);
      const targetXs = targets.map((n) => f.x0 + pos[n].x);
      const sourceY = Math.max(...sources.map((n) => f.bottom(n).y));
      const targetY = Math.min(...targets.map((n) => f.y0 + pos[n].y));
      const railY = sourceY + Math.max(14, (targetY - sourceY) / 2);
      const allXs = sourceXs.concat(targetXs);
      const lo = Math.min(...allXs);
      const hi = Math.max(...allXs);
      sources.forEach((n) => {
        const x = f.x0 + pos[n].x;
        out += line(x, f.bottom(n).y, x, railY - 3, 'r');
      });
      out += doubleBar(lo, hi, railY);
      targets.forEach((n) => {
        const x = f.x0 + pos[n].x;
        out += line(x, railY + 3, x, f.y0 + pos[n].y, 'r');
      });
      out += lineGroup(
        j.line,
        hit(lo - 12, railY - 22, hi - lo + 24, 42) + txt((lo + hi) / 2, railY - 12, j.cond, 'm'),
      );
    });
    return out;
  }

  /**
   * A step with a tall stack of action boxes keeps its outgoing wire running down
   * the left of the stack, so rails, bars and conditions start below the stack.
   */
  function drawStems(f) {
    let out = '';
    f.model.steps.forEach((st) => {
      if (!f.model.stemmed[st.name]) return;
      const from = f.top(st.name);
      const to = f.bottom(st.name);
      if (to.y > from.y + STEP_H) out += line(from.x, from.y + STEP_H, from.x, to.y, 'r');
    });
    return out;
  }

  /** Step boxes and actions are drawn last so connectors never obscure text. */
  function drawSteps(f) {
    let out = '';
    f.model.steps.forEach((st) => {
      const c = f.model.cards[st.name];
      const p = f.top(st.name);
      const bx = p.x - STEP_W / 2;
      const top = p.y;
      out += lineGroup(
        st.line,
        hit(bx - 5, top - 5, STEP_W + 10, 50) +
          rect('bx', bx, top, STEP_W, STEP_H) +
          (st.initial ? rect('bx', bx + 4, top + 4, STEP_W - 8, STEP_H - 8) : '') +
          txt(p.x, top + 25, st.name, 'b'),
      );
      if (c.hidden) {
        out += txt(bx + STEP_W + ACTION_GAP, top + 24, c.hiddenLabel, 'm', 'start');
      }
      const ax = bx + STEP_W + ACTION_GAP;
      c.acts.forEach((a) => {
        const ay = top + a.y;
        // Plain action rows are centred; a scope box is left-aligned so its pin label and its
        // FOR operation can each be lit up on their own.
        const textX = ax + a.qw + 9;
        const targetRows = a.lines
          .map((target, index) =>
            a.scope
              ? txt(textX, ay + 17 + index * ACTION_LINE_H, target, '', 'start')
              : txt(ax + a.qw + a.tw / 2, ay + 17 + index * ACTION_LINE_H, target, ''),
          )
          .join('');
        const rowY = (index) => ay + 3 + index * ACTION_LINE_H;
        const labelW = a.label ? (a.label.length + 1) * 7.2 : 0;
        // One band per FOR line (data-for-line), so the editor can light up the row of the FOR
        // that is selected in the text.
        const forRows = (a.forLines || [])
          .map((n, index) => {
            if (!n) return '';
            const x = a.scope ? textX + labelW - 3 : ax + a.qw + 2;
            const w = a.scope ? a.values[index].length * 7.2 + 6 : a.tw - 4;
            return `<rect class="forrow" data-for-line="${n}" x="${x}" y="${rowY(
              index,
            )}" width="${w}" height="${ACTION_LINE_H}" rx="2"/>`;
          })
          .join('');
        // One band over the `instance.pin:` label (data-scope-line), lit up when the SCOPE line
        // is selected in the text.
        const scopeRows = a.scope
          ? a.lines
              .map(
                (_, index) =>
                  `<rect class="scoperow" data-scope-line="${a.scope.line}" x="${
                    textX - 3
                  }" y="${rowY(index)}" width="${(a.label.length - 1) * 7.2 + 6}" height="${ACTION_LINE_H}" rx="2"/>`,
              )
              .join('')
          : '';
        // Editor only: the variable and the value of each row can be edited by double-click. A
        // plain row (no SCOPE) also gets a small bar before the variable, lit up on hover.
        const CW = 7.2;
        const varRows = !f.model.varBars
          ? ''
          : (a.targets || [])
              .map((t, index) => {
                const rowText = a.lines[index];
                const start = a.scope ? textX + labelW : ax + a.qw + a.tw / 2 - (rowText.length * CW) / 2;
                const common = `data-var-line="${t.line || 0}" y="${rowY(index)}" height="${ACTION_LINE_H}" rx="2"`;
                let r =
                  `<rect class="actvar" data-var-target="${svg.esc(t.target)}"${a.scope ? ' data-var-scope="1"' : ''} ${common} x="${a.scope ? start - 1 : start - 8}" width="${t.target.length * CW + (a.scope ? 2 : 9)}"/>`;
                if (!a.scope)
                  r += `<rect class="actvar-bar" x="${start - 6}" y="${rowY(index) + 2}" width="3" height="${ACTION_LINE_H - 4}" rx="1.5"/>`;
                else
                  r += `<rect class="actscope" data-scope="${svg.esc(a.scope.instance + '.' + a.scope.pin)}" data-scope-line="${a.scope.line}" x="${start - labelW - 2}" y="${rowY(index)}" width="${labelW + 1}" height="${ACTION_LINE_H}" rx="2"/>`;
                if (t.value !== null)
                  r += `<rect class="actval" data-var-value="${svg.esc(t.value)}" ${common} x="${start + (t.target.length + 4) * CW - 1}" width="${String(t.value).length * CW + 2}"/>`;
                return r;
              })
              .join('');
        // Every box of an action carries the action's line, so selecting the ACTION lights all of them.
        out +=
          `<g data-line="${a.node.line}" data-action-line="${a.node.line}">` +
          hit(ax, ay, a.qw + a.tw, a.h) +
          rect('bx', ax, ay, a.qw, a.h) +
          rect('bx', ax + a.qw, ay, a.tw, a.h) +
          scopeRows +
          forRows +
          txt(ax + a.qw / 2, ay + a.h / 2 + 5, a.q, 'm') +
          targetRows +
          varRows +
          '</g>';
      });
    });
    return out;
  }

  // ---------- entry point ----------

  /**
   * @param steps  Step nodes, in source order
   * @param joins  JoinTransition nodes
   * @param opts   { actions: false, returnTransitions: 'compact' | 'loop' }
   *               hides action boxes or chooses how backward transitions are drawn
   * @returns      { w, h, draw(x, y) }
   */
  function layoutSfcCore(steps, joins, opts) {
    joins = joins || [];
    const showActions = !opts || opts.actions !== false;
    const graph = buildGraph(steps, joins);
    const { cards, transitionGroups, incoming, maxTrailingW } = buildCards(
      steps,
      graph,
      showActions,
    );
    const { w, h, pos, leftM } = place(steps, graph, cards, maxTrailingW);
    const { mergeGroups, mergeLines } = buildMerges(incoming);
    // Route the longest return first so it takes the outer lane. This makes
    // nested returns non-crossing: a return from a lower step goes around the
    // outside, while a nearer return can use an inner lane. Keep this same
    // order for destination ports, so the arrowheads follow the same nesting.
    const backwardEdges = graph.backwardEdges.slice().sort((a, b) => {
      const aSpan = pos[a.from].y - pos[a.to].y;
      const bSpan = pos[b.from].y - pos[b.to].y;
      return (
        bSpan - aSpan ||
        pos[b.from].y - pos[a.from].y ||
        pos[a.to].y - pos[b.to].y ||
        a.node.line - b.node.line
      );
    });
    // Steps with a forward connector (not a backward return loop) need a stem
    // when their action stack is taller than the step box.
    const backwardNodes = new Set(graph.backwardEdges.map((edge) => edge.node));
    const stemmed = Object.create(null);
    graph.edges.forEach((edge) => {
      if (!backwardNodes.has(edge.node) || edge.join) stemmed[edge.from] = true;
    });
    const jumpLanes = Object.create(null);
    backwardEdges.forEach((edge, i) => {
      jumpLanes[edge.node.line] = i;
    });
    const model = {
      steps,
      joins,
      cards,
      transitionGroups,
      mergeGroups,
      mergeLines,
      pos,
      leftM,
      backwardEdges,
      jumpLanes,
      stemmed,
      returnTransitions: opts && opts.returnTransitions === 'compact' ? 'compact' : 'loop',
      varBars: !!(opts && opts.varBars),
    };

    return {
      w,
      h,
      draw(x0, y0) {
        const f = {
          model,
          x0,
          y0,
          top: (name) => ({ x: x0 + pos[name].x, y: y0 + pos[name].y }),
          // Connectors leave from below the step's action stack (never through it).
          // boxY is the bottom of the step box itself, for return routes.
          bottom: (name) => ({
            x: x0 + pos[name].x,
            y: y0 + pos[name].y + Math.max(STEP_H, cards[name].contentH),
            boxY: y0 + pos[name].y + STEP_H,
          }),
        };
        return drawStems(f) + drawMerges(f) + drawTransitions(f) + drawJoins(f) + drawSteps(f);
      },
    };
  }

  /**
   * Return the set of steps that can be reached from the initial step. Normal
   * transitions make all their destinations reachable; a synchronising join
   * makes its destinations reachable only after every source is reachable.
   * This is a static structural check: transition conditions are not evaluated.
   */
  function reachableSteps(steps, joins) {
    const known = new Set(steps.map((step) => step.name));
    const initial = steps.find((step) => step.initial) || steps[0];
    const reachable = new Set(initial ? [initial.name] : []);
    let changed = true;

    while (changed) {
      changed = false;
      steps.forEach((step) => {
        if (!reachable.has(step.name)) return;
        step.body.forEach((node) => {
          if (node.type !== 'Transition') return;
          node.to.forEach((name) => {
            if (known.has(name) && !reachable.has(name)) {
              reachable.add(name);
              changed = true;
            }
          });
        });
      });
      joins.forEach((join) => {
        if (!join.from.length || !join.from.every((name) => reachable.has(name))) return;
        join.to.forEach((name) => {
          if (known.has(name) && !reachable.has(name)) {
            reachable.add(name);
            changed = true;
          }
        });
      });
    }
    return reachable;
  }

  /**
   * Keep steps that are not reachable from the initial step in a separate,
   * dashed UNUSED section below the active chart. The AST is not changed: as
   * soon as a transition connects an unused step to the active flow, it moves
   * into the main chart on the next render.
   */
  function layoutSfc(steps, joins, opts) {
    steps = steps || [];
    joins = joins || [];
    if (steps.length < 2) return layoutSfcCore(steps, joins, opts);

    const reachable = reachableSteps(steps, joins);
    const activeSteps = steps.filter((step) => reachable.has(step.name));
    const unusedSteps = steps.filter((step) => !reachable.has(step.name));
    if (!unusedSteps.length) return layoutSfcCore(steps, joins, opts);

    const activeNames = new Set(activeSteps.map((step) => step.name));
    const unusedNames = new Set(unusedSteps.map((step) => step.name));
    const belongsTo = (join, names) =>
      join.from.length > 0 &&
      join.to.length > 0 &&
      join.from.every((name) => names.has(name)) &&
      join.to.every((name) => names.has(name));
    const activeJoins = joins.filter((join) => belongsTo(join, activeNames));
    const unusedJoins = joins.filter((join) => belongsTo(join, unusedNames));

    const activeLayout = layoutSfcCore(activeSteps, activeJoins, opts);
    const unusedLayout = layoutSfcCore(unusedSteps, unusedJoins, opts);
    const PAD = 22;
    const HEADER_H = 52;
    const SECTION_GAP = 32;
    const BOTTOM_PAD = 18;
    const frameW = unusedLayout.w + PAD * 2;
    const frameH = HEADER_H + unusedLayout.h + BOTTOM_PAD;
    const w = Math.max(activeLayout.w, frameW);
    const mainX = (w - activeLayout.w) / 2;
    const frameX = (w - frameW) / 2;
    const frameY = activeLayout.h + SECTION_GAP;
    const h = frameY + frameH + 8;

    return {
      w,
      h,
      draw(x0, y0) {
        const frameLeft = x0 + frameX;
        const frameTop = y0 + frameY;
        return (
          activeLayout.draw(x0 + mainX, y0) +
          `<rect class="sc" x="${frameLeft}" y="${frameTop}" width="${frameW}" height="${frameH}" rx="8"/>` +
          txt(frameLeft + PAD, frameTop + 24, 'UNUSED', 't', 'start') +
          txt(frameLeft + PAD, frameTop + 42, 'Not reachable from initial step', 'm', 'start') +
          unusedLayout.draw(frameLeft + PAD, frameTop + HEADER_H)
        );
      },
    };
  }

  return { layoutSfc };
});
