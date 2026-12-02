/*
 * Sequential function chart (SFC) layout and drawing.
 *
 * layoutSfc(steps, joins, opts) returns { w, h, draw(x, y) }.
 *
 * Stages: buildGraph (edges, levels) -> buildCards (steps with their action boxes and transitions)
 *         -> place (columns and rows) -> draw (merges, transitions, joins, steps).
 *
 * Layout is a left-anchored grid. Row = level along the forward flow; column = branch. The main
 * flow runs down column 0 (the spine) at a fixed x, so every chart of a file shares one spine.
 * The first successor of a step stays in its column and each further successor takes the next
 * free column to its right. Nothing is centred and nothing is remembered: the layout is a pure
 * function of the chart. A backward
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
  const LANE_INSET = 8; // the outermost return lane, from the chart's left edge
  const LANE_GAP = 24; // between neighbouring return lanes
  const ACTION_GAP = 12;
  const ACTION_H = 26;
  const ACTION_LINE_H = 18;
  const ACTION_GROUP_GAP = 4;
  const QUALIFIER_W = 46;
  const BAR_OVERHANG = 40; // how far a double bar sticks out beyond its outermost wire
  const STEP_RX = 8; // rounded corners of a step box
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

    // A synchronising join waits for all its sources, so they share one level (the deepest
    // one): the branches then line up above the join bar even when one branch is longer.
    const joinSources = joins
      .map((j) => j.from.filter((name) => byName[name]))
      .filter((names) => names.length > 1);
    for (let pass = 0; pass < steps.length * 2 + 2; pass++) {
      let changed = false;
      edges.forEach((e) => {
        if (order[e.to] > order[e.from] && rank[e.to] < rank[e.from] + 1) {
          rank[e.to] = rank[e.from] + 1;
          changed = true;
        }
      });
      joinSources.forEach((names) => {
        const deepest = Math.max(...names.map((name) => rank[name]));
        names.forEach((name) => {
          if (rank[name] < deepest) {
            rank[name] = deepest;
            changed = true;
          }
        });
      });
      if (!changed) break;
    }

    const levels = [];
    steps.forEach((st) => {
      const r = rank[st.name];
      if (!levels[r]) levels[r] = [];
      levels[r].push(st);
    });
    for (let r = 0; r < levels.length; r++) if (!levels[r]) levels[r] = [];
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
        const space = a.q.indexOf(' ');
        a.qualText = space < 0 ? a.q : a.q.slice(0, space);
        a.timeText = space < 0 ? '' : a.q.slice(space + 1);
        // Every qualifier letter box is the same width, so stacked actions line up whether
        // they show `L` or `DS`. A duration gets its own rectangle beside it.
        a.qw = QUALIFIER_W;
        a.timeW = a.timeText ? Math.max(44, a.timeText.length * 7.2 + 12) : 0;
        a.tw = Math.max(46, ...a.lines.map((line) => line.length * 7.2 + 18));
        a.h = Math.max(ACTION_H, a.lines.length * ACTION_LINE_H + 8);
        maxTrailingW = Math.max(maxTrailingW, a.qw + a.timeW + a.tw);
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
        transitionGroups.push({
          from: st.name,
          nodes: trs,
          alternative: trs.length > 1,
        });
      trs.forEach((tr) => {
        if (tr.to.length === 1 && byName[tr.to[0]] && rank[tr.to[0]] > rank[st.name]) {
          (incoming[tr.to[0]] || (incoming[tr.to[0]] = [])).push({
            from: st.name,
            node: tr,
          });
        }
      });
    });
    return { cards, transitionGroups, incoming, maxTrailingW };
  }

  /**
   * Steps and transitions belonging to the parallel branches of a fork that reconverge at a
   * join. The map is keyed by step name and also gives the fork/join lines and branch index
   * used by the drag-reorder preview.
   */
  function parallelBranchMap(steps, joins) {
    const byName = Object.create(null);
    steps.forEach((step) => (byName[step.name] = step));
    const out = Object.create(null);
    const joinCandidates = joins.filter((join) => join.from.length > 1);
    const collect = (start, stops) => {
      const names = [];
      const seen = new Set();
      const visit = (name) => {
        if (seen.has(name) || !byName[name]) return;
        seen.add(name);
        names.push(name);
        if (stops && stops.has(name)) return;
        byName[name].body.forEach((item) => {
          if (item.type === 'Transition') item.to.forEach((next) => visit(next));
        });
      };
      visit(start);
      return names.length ? names : null;
    };
    const distances = (start) => {
      const map = new Map();
      const visit = (name, distance) => {
        if (!byName[name] || (map.has(name) && map.get(name) <= distance)) return;
        map.set(name, distance);
        byName[name].body.forEach((item) => {
          if (item.type === 'Transition') item.to.forEach((next) => visit(next, distance + 1));
        });
      };
      visit(start, 0);
      return map;
    };
    const collectUntil = (start, stop) => {
      const names = [];
      const seen = new Set();
      const visit = (name) => {
        if (name === stop || seen.has(name) || !byName[name]) return;
        seen.add(name);
        names.push(name);
        byName[name].body.forEach((item) => {
          if (item.type === 'Transition') item.to.forEach(visit);
        });
      };
      visit(start);
      return names.length ? names : null;
    };
    const sources = [];
    steps.forEach((step) =>
      step.body.forEach((tr) => {
        if (tr.type === 'Transition' && tr.to.length > 1) sources.push({ kind: 'transition', node: tr });
      }),
    );
    joins.forEach((join) => {
      if (join.to.length > 1) sources.push({ kind: 'join', node: join });
    });
    sources.forEach(({ kind, node }) => {
      const targets = node.to.filter((name) => byName[name]);
      if (targets.length < 2) return;
      let stops = null;
      let convergence = null;
      if (kind === 'transition') {
        for (const join of joinCandidates) {
          const candidate = new Set(join.from);
          const lists = targets.map((target) => collect(target, candidate));
          if (lists.every((list) => list && candidate.has(list[list.length - 1]))) {
            stops = candidate;
            convergence = join;
            break;
          }
        }
      }
      const lists = targets.map((target) => collect(target, stops));
      if (!lists.every(Boolean)) return;
      if (!stops) {
        const seen = new Set();
        if (lists.some((list) => list.some((name) => seen.has(name) || !seen.add(name)))) return;
      }
      const baseKey = `${kind}:${node.line}`;
      lists.forEach((list, index) =>
        list.forEach((name) => {
          if (out[name]) return;
          out[name] = {
            key: `${baseKey}:${index}`,
            index,
            count: lists.length,
            sourceKind: kind,
            sourceLine: node.line,
            joinLine: convergence ? convergence.line : 0,
          };
        }),
      );
    });
    steps.forEach((step) => {
      const transitions = step.body.filter(
        (item) => item.type === 'Transition' && item.to.length === 1,
      );
      if (transitions.length < 2) return;
      const targets = transitions.map((tr) => tr.to[0]).filter((name) => byName[name]);
      if (targets.length !== transitions.length) return;
      const maps = targets.map((target) => distances(target));
      let common = null;
      let best = Infinity;
      maps[0].forEach((distance, name) => {
        if (targets.indexOf(name) >= 0) return;
        if (!maps.every((map) => map.has(name))) return;
        const total = maps.reduce((sum, map) => sum + map.get(name), 0);
        if (total < best) {
          best = total;
          common = name;
        }
      });
      if (!common) return;
      const lists = targets.map((target) => collectUntil(target, common));
      if (!lists.every(Boolean)) return;
      const baseKey = `alternatives:${step.line}`;
      lists.forEach((list, index) =>
        list.forEach((name) => {
          if (out[name]) return;
          out[name] = {
            key: `${baseKey}:${index}`,
            index,
            count: lists.length,
            sourceKind: 'alternatives',
            sourceLine: step.line,
            joinLine: 0,
          };
        }),
      );
    });
    return out;
  }

  /** Steps with several incoming transitions from different sources share one converging rail. */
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

  /**
   * The grid column of every step. Steps are visited level by level, so a step's sources are
   * always placed before it.
   *  - The first successor of a step takes its column; every further one takes the next free
   *    column to the right.
   *  - A step reached from several sources (a merge or a join) takes the leftmost of their columns.
   *  - A column is free for a step when no other step sits in it on the same level, or (for a
   *    branch) on a level the branch skips over. A column is therefore reused as soon as the
   *    branch that held it has ended.
   * A join counts as one source whose column is its leftmost source.
   */
  function assignColumns(steps, graph) {
    const { rank, levels, backwardEdges } = graph;
    const order = Object.create(null);
    steps.forEach((st, i) => (order[st.name] = i));
    const backward = new Set(backwardEdges);
    const fwd = graph.edges.filter((e) => !backward.has(e) && rank[e.to] > rank[e.from]);

    // Forward successors of each source, in the order the chart lists them. A join is its own
    // source, keyed by its node, whose members are all its `from` steps.
    const succ = new Map(); // source key -> ordered distinct targets
    const into = Object.create(null); // target -> [{ key, from: [names] }]
    fwd.forEach((e) => {
      const key = e.join ? e.node : e.from;
      if (!succ.has(key)) succ.set(key, []);
      if (succ.get(key).indexOf(e.to) < 0) succ.get(key).push(e.to);
      const list = into[e.to] || (into[e.to] = []);
      if (!list.some((x) => x.key === key))
        list.push({
          key,
          from: e.join ? e.node.from.filter((n) => rank[n] !== undefined) : [e.from],
        });
    });

    const col = Object.create(null);
    const used = []; // level -> columns taken
    const taken = (r, c) => !!(used[r] && used[r].has(c));
    const claim = (name, c) => {
      col[name] = c;
      (used[rank[name]] || (used[rank[name]] = new Set())).add(c);
    };

    levels.forEach((level) => {
      level
        .slice()
        .sort((a, b) => order[a.name] - order[b.name])
        .forEach((st) => {
          const r = rank[st.name];
          const sources = (into[st.name] || []).filter((x) =>
            x.from.every((n) => col[n] !== undefined),
          );
          // The column each source offers: its own for a first successor, the next one otherwise.
          let want = Infinity;
          let from = r;
          sources.forEach((x) => {
            const base = Math.min(...x.from.map((n) => col[n]));
            const first = succ.get(x.key)[0] === st.name;
            const c = first ? base : base + 1;
            if (c < want) want = c;
            from = Math.min(from, Math.max(...x.from.map((n) => rank[n])) + 1);
          });
          if (want === Infinity) want = 0;
          const first = sources.length && sources.some((x) => succ.get(x.key)[0] === st.name);
          let c = want;
          const free = (v) => {
            for (let k = first ? r : from; k <= r; k++) if (taken(k, v)) return false;
            return true;
          };
          while (!free(c)) c++;
          claim(st.name, c);
        });
    });
    return col;
  }

  /**
   * Gives every step its (x, y) of the top middle of its box. Column 0 sits at a fixed x (the
   * spine); column c sits c column widths to the right of it.
   */
  function place(steps, graph, cards, maxTrailingW, gutter) {
    const { levels, rank } = graph;
    const leftM = gutter;
    // Reserve enough width for the step and its trailing action/count area, but keep the
    // step anchored to the left edge of its column. Hiding actions may shrink the chart;
    // it must not move the step or the chart's left edge.
    const cardW = STEP_W + (maxTrailingW ? ACTION_GAP + maxTrailingW : 0);
    const colW = Math.max(178, cardW + 28);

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

    const col = assignColumns(steps, graph);
    const columns = Math.max(0, ...steps.map((st) => col[st.name])) + 1;
    const w = leftM + columns * colW;

    const pos = Object.create(null);
    steps.forEach((st) => {
      pos[st.name] = {
        x: leftM + col[st.name] * colW + STEP_W / 2,
        y: rowY[rank[st.name]],
        col: col[st.name],
      };
    });
    return { w, h, pos, leftM };
  }

  /**
   * The left margin a chart needs: a plain margin, or room for its routed return lanes and
   * condition labels. A file draws all its charts with the widest of these, so their spines
   * line up and stay put when a jump is added or removed.
   */
  function gutterOf(steps, joins, returnStyle) {
    const { backwardEdges } = buildGraph(steps || [], joins || []);
    if (!backwardEdges.length) return LEFT_M;
    const widest = (text) =>
      backwardEdges.reduce((width, edge) => Math.max(width, text(edge).length * 7.2 + 12), 0);
    if (returnStyle === 'compact') {
      // The jump is a text beside its source step, running left from it.
      return Math.max(LEFT_M, 24 + widest((edge) => `${edge.node.cond}  ◄ ${edge.to}`));
    }
    // Lanes on the left edge, then the shared label column, then a gap to the spine.
    const lanes = LANE_INSET + (backwardEdges.length - 1) * LANE_GAP;
    return Math.max(LEFT_M, lanes + 14 + widest((edge) => edge.node.cond) + 22);
  }

  // ---------- drawing ----------

  /** Data attributes for an element that belongs to a draggable parallel branch. */
  function branchAttrs(f, name) {
    const b = f.model.branchOf && f.model.branchOf[name];
    return b
      ? ` data-sfc-branch="${svg.esc(b.key)}" data-sfc-branch-index="${b.index}" ` +
          `data-sfc-branch-count="${b.count}" data-sfc-source-kind="${b.sourceKind}" ` +
          `data-sfc-source-line="${b.sourceLine}" data-sfc-join-line="${b.joinLine}"`
      : '';
  }

  const withBranch = (f, name, content) => {
    const attrs = branchAttrs(f, name);
    return attrs ? `<g${attrs}>${content}</g>` : content;
  };

  function doubleBar(x1, x2, y) {
    // The bar always overhangs the outermost wires, so it reads as a bar rather than a wire.
    const lo = Math.min(x1, x2) - BAR_OVERHANG;
    const hi = Math.max(x1, x2) + BAR_OVERHANG;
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
    return (
      `<g data-line="${node.line}">` +
      line(x - 9, y, x + 9, y, 'r') +
      `<g data-sfc-condition-line="${node.line}">` +
      hit(left ? x - textW - 18 : x - 4, y - 13, textW + 22, 26) +
      txt(left ? x - 14 : x + 14, y + 4, text, 'm', left ? 'end' : 'start') +
      '</g></g>'
    );
  }

  /** The y of the single rail where the alternatives of a merge group converge. */
  function mergeRailY(f, g) {
    const target = f.top(g.target);
    const sourceY = Math.max(...g.edges.map((e) => f.bottom(e.from).y));
    return sourceY + Math.max(14, (target.y - sourceY) / 2);
  }

  /** Converging alternatives share a single (not double) rail; each condition stays on its own branch. */
  function drawMerges(f) {
    let out = '';
    f.model.mergeGroups.forEach((g) => {
      const target = f.top(g.target);
      const railY = mergeRailY(f, g);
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
        // The wire into the rail belongs to the branch it ends, so it follows that branch
        // while the branch is dragged; the rail itself stays where it is.
        out += withBranch(
          f,
          e.from,
          line(x, sy, x, mid - 3, 'w') +
            transitionMark(x, mid, e.node.cond, e.node, 'right') +
            line(x, mid + 3, x, railY, 'w'),
        );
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
      // The wire from the divergence rail belongs to the branch it starts.
      out += withBranch(
        f,
        tr.to[0],
        line(x, railY, x, mid - 3, 'w') +
          transitionMark(x, mid, tr.cond, tr, 'right') +
          line(x, mid + 3, x, top, 'w'),
      );
    });
    return out;
  }

  /**
   * A transition to several steps at once (a simultaneous divergence): the transition tick and
   * its condition sit on the wire leaving the source, above a wide double bar with one wire
   * down to each target.
   */
  function drawFork(f, tr, source) {
    const { pos } = f.model;
    const xs = tr.to.filter((n) => pos[n]).map((n) => f.x0 + pos[n].x);
    if (!xs.length) return '';
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const targetTop = Math.min(...tr.to.filter((n) => pos[n]).map((n) => f.y0 + pos[n].y));
    const gap = Math.max(40, targetTop - source.y);
    const tickY = source.y + gap * 0.25;
    const railY = source.y + gap * 0.55;
    // The wire from the bar down to each target; the source wire ends at the bar.
    let out = line(source.x, source.y, source.x, tickY - 3, 'r');
    out += line(source.x, tickY + 3, source.x, railY - 3, 'r');
    out += doubleBar(Math.min(minX, source.x), Math.max(maxX, source.x), railY);
    tr.to.forEach((n) => {
      if (!pos[n]) return;
      const wire = line(f.x0 + pos[n].x, railY + 3, f.x0 + pos[n].x, f.y0 + pos[n].y, 'r');
      const attrs = branchAttrs(f, n);
      out += attrs ? `<g${attrs}>${wire}</g>` : wire;
    });
    const barLo = Math.min(minX, source.x) - BAR_OVERHANG;
    const barHi = Math.max(maxX, source.x) + BAR_OVERHANG;
    out += lineGroup(
      tr.line,
      hit(barLo - 6, railY - 12, barHi - barLo + 12, 24) +
        transitionMark(source.x, tickY, tr.cond, tr, 'right'),
    );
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
    // Lane 0 (the longest return) is the outermost and sits on the chart's left edge; the
    // others follow towards the spine.
    const laneX = f.x0 + LANE_INSET + lane * LANE_GAP;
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
    const markMinY = targetY + 16;
    const markMaxY = sourceY - 8;
    const markY =
      markMaxY >= markMinY
        ? Math.max(markMinY, Math.min(markMaxY, baseMarkY + markOffset))
        : (sourceY + targetY) / 2;
    const conditionLabel = tr.cond;
    const labelW = conditionLabel.length * 7.2 + 12;
    // All return conditions share one label column to the right of the innermost lane, so
    // no label runs over a lane's own mark or its wire. Labels are left-aligned there.
    const labelLeft = f.x0 + LANE_INSET + (laneCount - 1) * LANE_GAP + 14;
    let out = '';
    out += line(sourceLeft, sourceY, laneX, sourceY, 'w');
    out += line(laneX, sourceY, laneX, markY + 3, 'w');
    out += line(laneX - 7, markY - 3, laneX + 7, markY - 3, 'r');
    out += line(laneX - 7, markY + 3, laneX + 7, markY + 3, 'r');
    out += line(laneX, markY - 3, laneX, targetY, 'w');
    out += line(laneX, targetY, arrowX - 8, targetY, 'w');
    out += arrowTipRight(arrowX, targetY, 8);
    out += txt(labelLeft, markY + 4, conditionLabel, 'm', 'start');
    return lineGroup(
      tr.line,
      hit(laneX - 10, markY - 15, labelLeft - laneX + labelW + 10, 30) + out,
    );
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
      let piece = '';
      if (g.alternative) {
        const backward = g.nodes.filter((tr) => {
          const target = f.model.pos[tr.to[0]];
          return target && f.y0 + target.y <= source.y;
        });
        const forward = g.nodes.filter((tr) => backward.indexOf(tr) === -1);
        backward.forEach((tr) => {
          piece += drawBackward(f, tr, source);
        });
        if (forward.length > 1) piece += drawAlternatives(f, { ...g, nodes: forward }, source);
        else if (forward.length === 1) piece += drawSingle(f, g, forward[0], source);
        out += withBranch(f, g.from, piece);
        return;
      }
      const tr = g.nodes[0];
      if (tr.to.length === 1 && f.model.mergeLines[tr.line]) return; // drawn by drawMerges
      piece = tr.to.length > 1 ? drawFork(f, tr, source) : drawSingle(f, g, tr, source);
      out += withBranch(f, g.from, piece);
    });
    return out;
  }

  /**
   * A synchronising join: all source steps end on a double bar; below it the transition tick and
   * its condition sit on a single wire. With several targets that wire continues into a second
   * double bar (the divergence) with one wire down to each target.
   */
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
      const gap = Math.max(60, targetY - sourceY);
      const multi = targets.length > 1;
      const joinY = sourceY + gap * 0.2;
      const tickY = sourceY + gap * 0.45;
      const forkY = sourceY + gap * 0.7;
      const cx = multi ? Math.min(...sourceXs) : targetXs[0];
      const joinXs = sourceXs.concat([cx]);
      const joinLo = Math.min(...joinXs);
      const joinHi = Math.max(...joinXs);
      sources.forEach((n) => {
        const x = f.x0 + pos[n].x;
        const wire = line(x, f.bottom(n).y, x, joinY - 3, 'r');
        const attrs = branchAttrs(f, n);
        out += attrs ? `<g${attrs}>${wire}</g>` : wire;
      });
      out += doubleBar(joinLo, joinHi, joinY);
      let hitLo = joinLo - BAR_OVERHANG;
      let hitHi = joinHi + BAR_OVERHANG;
      // The divergence bar below the condition selects the same transition as the join bar above.
      let forkHit = '';
      if (multi) {
        const forkXs = targetXs.concat([cx]);
        const forkLo = Math.min(...forkXs);
        const forkHi = Math.max(...forkXs);
        out += line(cx, joinY + 3, cx, tickY - 3, 'r');
        out += line(cx, tickY + 3, cx, forkY - 3, 'r');
        out += doubleBar(forkLo, forkHi, forkY);
        targets.forEach((n) => {
          const x = f.x0 + pos[n].x;
          out += line(x, forkY + 3, x, f.y0 + pos[n].y, 'r');
        });
        forkHit = hit(
          forkLo - BAR_OVERHANG - 6,
          forkY - 12,
          forkHi - forkLo + BAR_OVERHANG * 2 + 12,
          24,
        );
      } else {
        out += line(cx, joinY + 3, cx, tickY - 3, 'r');
        out += line(cx, tickY + 3, cx, f.y0 + pos[targets[0]].y, 'r');
      }
      out += lineGroup(
        j.line,
        hit(hitLo - 6, joinY - 12, hitHi - hitLo + 12, 24) +
          forkHit +
          transitionMark(cx, tickY, j.cond, j, 'right'),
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
      if (to.y > from.y + STEP_H)
        out += withBranch(f, st.name, line(from.x, from.y + STEP_H, from.x, to.y, 'r'));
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
      out +=
        `<g class="sfc-step" data-line="${st.line}" data-sfc-step-line="${st.line}"${branchAttrs(f, st.name)}>` +
        hit(bx - 5, top - 5, STEP_W + 10, 50) +
        rect('bx', bx, top, STEP_W, STEP_H, STEP_RX) +
        (st.initial ? rect('bx', bx + 4, top + 4, STEP_W - 8, STEP_H - 8, STEP_RX - 3) : '') +
        txt(p.x, top + 25, st.name, 'b') +
        '</g>';
      if (c.hidden) {
        out += txt(bx + STEP_W + ACTION_GAP, top + 24, c.hiddenLabel, 'm', 'start');
      }
      const ax = bx + STEP_W + ACTION_GAP;
      c.acts.forEach((a, boxIndex) => {
        const ay = top + a.y;
        const bodyX = ax + a.qw + a.timeW;
        // Plain action rows are centred; a scope box is left-aligned so its pin label and its
        // FOR operation can each be lit up on their own.
        const textX = bodyX + 9;
        const rowY = (index) => ay + 3 + index * ACTION_LINE_H;
        const labelW = a.label ? (a.label.length + 1) * 7.2 : 0;
        const CW = 7.2;
        const rows = a.lines
          .map((lineText, index) => {
            const target = (a.targets || [])[index] || null;
            const line = target ? target.line : 0;
            let content = '';
            if (line) {
              const x = a.scope ? textX + labelW - 3 : bodyX + 2;
              const w = a.scope ? a.values[index].length * 7.2 + 6 : a.tw - 4;
              content += `<rect class="forrow" data-for-line="${line}" x="${x}" y="${rowY(
                index,
              )}" width="${w}" height="${ACTION_LINE_H}" rx="2"/>`;
            }
            if (a.scope) {
              content += `<rect class="scoperow" data-scope-line="${a.scope.line}" x="${
                textX - 3
              }" y="${rowY(index)}" width="${(a.label.length - 1) * 7.2 + 6}" height="${ACTION_LINE_H}" rx="2"/>`;
            }
            content += a.scope
              ? txt(textX, ay + 17 + index * ACTION_LINE_H, lineText, '', 'start')
              : txt(bodyX + a.tw / 2, ay + 17 + index * ACTION_LINE_H, lineText, '');
            if (f.model.varBars && target) {
              const start = a.scope
                ? textX + labelW
                : bodyX + a.tw / 2 - (lineText.length * CW) / 2;
              const common = `data-var-line="${target.line || 0}" y="${rowY(index)}" height="${ACTION_LINE_H}" rx="2"`;
              content += `<rect class="actvar" data-var-target="${svg.esc(target.target)}"${a.scope ? ' data-var-scope="1"' : ''} ${common} x="${a.scope ? start - 1 : start - 8}" width="${target.target.length * CW + (a.scope ? 2 : 9)}"/>`;
              if (!a.scope)
                content += `<rect class="actvar-bar" x="${start - 6}" y="${rowY(index) + 2}" width="3" height="${ACTION_LINE_H - 4}" rx="1.5"/>`;
              else
                content += `<rect class="actscope" data-scope="${svg.esc(a.scope.instance + '.' + a.scope.pin)}" data-scope-line="${a.scope.line}" x="${start - labelW - 2}" y="${rowY(index)}" width="${labelW + 1}" height="${ACTION_LINE_H}" rx="2"/>`;
              if (target.value !== null)
                content += `<rect class="actval" data-var-value="${svg.esc(target.value)}" ${common} x="${start + (target.target.length + 4) * CW - 1}" width="${String(target.value).length * CW + 2}"/>`;
            }
            return line
              ? `<g class="sfc-action-row" data-line="${line}" data-for-line="${line}">` +
                  hit(bodyX, rowY(index), a.tw, ACTION_LINE_H) +
                  content +
                  '</g>'
              : content;
          })
          .join('');
        const bodyLine = (a.targets || [])[0] ? a.targets[0].line : a.node.line;
        const centerY = ay + a.h / 2 + 5;
        // The qualifier letter, its duration and the FOR block are separate rectangles joined
        // edge to edge. Qualifier boxes keep one width so stacked actions line up.
        let qualifier = txt(ax + a.qw / 2, centerY, a.qualText, 'm');
        if (a.timeText) {
          qualifier +=
            `<g class="sfc-qualifier-time" data-sfc-action-time="${a.node.line}" data-sfc-action-scope="${a.scope ? a.scope.line : 0}" data-sfc-time-value="${svg.esc(a.timeText)}">` +
            hit(ax + a.qw, ay, a.timeW, a.h) +
            rect('bx', ax + a.qw, ay, a.timeW, a.h) +
            txt(ax + a.qw + a.timeW / 2, centerY, a.timeText, 'sfc-qualifier-time-text') +
            '</g>';
        }
        out +=
          `<g class="sfc-action-qualifier" data-line="${a.node.line}" data-action-line="${a.node.line}" data-sfc-action-line="${a.node.line}" data-sfc-action-box="${st.line}:${boxIndex}" data-sfc-action-scope="${a.scope ? a.scope.line : 0}" data-sfc-step-line="${st.line}"${branchAttrs(f, st.name)}>` +
          hit(ax, ay, a.qw, a.h) +
          rect('bx', ax, ay, a.qw, a.h) +
          qualifier +
          '</g>' +
          `<g class="sfc-action-body" data-line="${bodyLine}" data-action-body-line="${a.node.line}" data-sfc-action-line="${a.node.line}" data-sfc-action-box="${st.line}:${boxIndex}" data-sfc-action-scope="${a.scope ? a.scope.line : 0}" data-sfc-step-line="${st.line}"${branchAttrs(f, st.name)}>` +
          hit(bodyX, ay, a.tw, a.h) +
          rect('bx', bodyX, ay, a.tw, a.h) +
          rows +
          '</g>';
      });
    });
    return out;
  }

  /**
   * Connection nodes of an SFC: one on each side of every forward transition or joining edge.
   * A source-side node belongs to the step leaving the transition; a target-side node belongs
   * to the step arriving from it. Their data attributes identify the edge for insertion.
   */
  function drawNodes(f) {
    const dot = (x, y, attrs) =>
      `<g class="sfc-node" ${attrs}>` +
      `<circle class="sfc-node-hit" cx="${x}" cy="${y}" r="9"/>` +
      `<circle class="sfc-node-dot" cx="${x}" cy="${y}" r="4"/></g>`;
    const groups = new Map();
    f.model.edges.forEach((edge) => {
      if (f.model.backwardEdges.indexOf(edge) >= 0) return;
      const line = edge.node.line;
      const entry = groups.get(line) || {
        node: edge.node,
        join: !!edge.join,
        edges: [],
      };
      entry.edges.push(edge);
      groups.set(line, entry);
    });
    // Alternatives that converge on one step share a rail, so their edges have no stretch of
    // wire of their own below it. Each gets its node on its own branch instead, midway between
    // its transition mark and the rail. (Both edges would otherwise put their node on the same
    // spot above the target, and the one drawn last would take every click.)
    const branchNodes = new Map();
    f.model.mergeGroups.forEach((g) => {
      const railY = mergeRailY(f, g);
      g.edges.forEach((e) => {
        const { x, y: sy } = f.bottom(e.from);
        const mid = sy + (railY - sy) / 2;
        branchNodes.set(e.node.line, { x, y: (mid + railY) / 2 });
      });
    });
    let out = '';
    groups.forEach(({ node, join, edges }) => {
      const line = node.line;
      if (!join && branchNodes.has(line)) {
        const at = branchNodes.get(line);
        out += dot(
          at.x,
          at.y,
          `data-sfc-node="transition-target" data-sfc-line="${line}" data-sfc-target="${svg.esc(edges[0].to)}"`,
        );
        return;
      }
      if (join) {
        const sources = Array.from(new Set(edges.map((edge) => edge.from)));
        const targets = Array.from(new Set(edges.map((edge) => edge.to)));
        const sourceY = Math.max(...sources.map((from) => f.bottom(from).y));
        const targetY = Math.min(...targets.map((to) => f.top(to).y));
        const gap = Math.max(60, targetY - sourceY);
        const tickY = sourceY + gap * 0.45;
        const cx =
          targets.length > 1
            ? Math.min(...sources.map((from) => f.bottom(from).x))
            : f.top(targets[0]).x;
        // A join with one target keeps a single node (the target side), like a plain
        // transition. Only a join that forks again needs a node behind its condition.
        if (targets.length > 1)
          if (targets.length > 1)
          out += dot(cx, tickY + 18, `data-sfc-node="join-after" data-sfc-line="${line}"`);
        targets.forEach((to) => {
          const target = f.top(to);
          out += dot(
            target.x,
            target.y - 14,
            `data-sfc-node="join-target" data-sfc-line="${line}" data-sfc-target="${svg.esc(to)}"`,
          );
        });
        return;
      }
      const from = edges[0].from;
      const targets = Array.from(new Set(edges.map((edge) => edge.to)));
      const source = f.bottom(from);
      if (targets.length > 1) {
        const minTop = Math.min(...targets.map((to) => f.top(to).y));
        const tickY = source.y + Math.max(40, minTop - source.y) * 0.25;
        out += dot(
          source.x,
          tickY + 18,
          `data-sfc-node="transition-after" data-sfc-line="${line}"`,
        );
      }
      targets.forEach((to) => {
        const target = f.top(to);
        out += dot(
          target.x,
          target.y - 14,
          `data-sfc-node="transition-target" data-sfc-line="${line}" data-sfc-target="${svg.esc(to)}"`,
        );
      });
    });
    const incoming = new Set();
    const outgoing = new Set();
    // Backward edges are return jumps, not a connection above the step: a step that is only
    // jumped back to (such as an initial step that a loop returns to) still gets its top node.
    f.model.edges.forEach((edge) => {
      if (f.model.backwardEdges.indexOf(edge) < 0) incoming.add(edge.to);
      outgoing.add(edge.from);
    });
    f.model.steps.forEach((step) => {
      const top = f.top(step.name);
      const bottom = f.bottom(step.name);
      if (!incoming.has(step.name)) {
        out += dot(
          top.x,
          top.y - 4,
          `data-sfc-node="before-step" data-sfc-line="${step.line}" data-sfc-target="${svg.esc(step.name)}"`,
        );
      }
      if (!outgoing.has(step.name)) {
        out += dot(
          bottom.x,
          bottom.y + 4,
          `data-sfc-node="after-step" data-sfc-line="${step.line}" data-sfc-source="${svg.esc(step.name)}"`,
        );
      }
    });
    return out;
  }

  // ---------- entry point ----------

  /**
   * @param steps  Step nodes, in source order
   * @param joins  JoinTransition nodes
   * @param opts   { actions: false, returnTransitions: 'compact' | 'loop', gutter: number }
   *               hides action boxes, chooses how backward transitions are drawn, and sets the
   *               left margin (see gutterOf) so that several charts share one spine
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
    const { w, h, pos, leftM } = place(
      steps,
      graph,
      cards,
      maxTrailingW,
      opts && typeof opts.gutter === 'number'
        ? opts.gutter
        : gutterOf(steps, joins, opts && opts.returnTransitions),
    );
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
      edges: graph.edges,
      branchOf: parallelBranchMap(steps, joins),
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
        return (
          drawStems(f) +
          drawMerges(f) +
          drawTransitions(f) +
          drawJoins(f) +
          drawSteps(f) +
          (opts && opts.nodes ? drawNodes(f) : '')
        );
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
    // The active chart stays on the left edge, so a wider UNUSED section (or one appearing after
    // a deletion) never slides it sideways; a narrower section is centred beneath it.
    const mainX = 0;
    const frameX = Math.max(0, (activeLayout.w - frameW) / 2);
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

  return { layoutSfc, gutterOf };
});
