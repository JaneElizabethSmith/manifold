/*
 * Changes to an AST (see specification/AST.md). Every function edits the tree it is given in
 * place; none of them touch the page. The editor parses the text, calls one of
 * these, prints the tree and shows the result.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./ast-query.js'));
  else (root.IEC = root.IEC || {}).astEdit = factory(root.IEC.astQuery);
})(typeof self !== 'undefined' ? self : this, function (q) {
  'use strict';

  const swap = (list, i, j) => {
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  };

  // ---------- ladder ----------

  /**
   * Removes what spans lines f..t: a BRANCH path (an emptied group goes too), or the
   * elements inside that range. Returns true when something was removed.
   */
  function removeRange(list, f, t) {
    for (let g = 0; g < list.length; g++) {
      const c = list[g];
      // A SPLIT fan side is a complete selectable source range too. Removing that path
      // removes the SPLIT wrapper, leaving the remaining fan paths and main path intact.
      if (c.type === 'Split' && c.line === f && c.endLine === t) {
        list.splice(g, 1);
        return true;
      }
      if (c.branches) {
        for (let b = 0; b < c.branches.length; b++) {
          if (c.branches[b].line === f && c.branches[b].endLine === t) {
            c.branches.splice(b, 1);
            if (!c.branches.length) list.splice(g, 1);
            return true;
          }
        }
      }
    }
    let hit = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.line >= f && (e.endLine || e.line) <= t) {
        list.splice(i, 1);
        hit = true;
      }
    }
    if (hit) return true;
    for (let j = 0; j < list.length; j++) {
      const c = list[j];
      if (c.body && removeRange(c.body, f, t)) return true;
      if (c.branches) {
        for (let k = 0; k < c.branches.length; k++) {
          if (removeRange(c.branches[k].body, f, t)) return true;
        }
      }
    }
    return false;
  }

  /** The instance name that owns any SCOPEs immediately following a ladder block call. */
  function ladderBlockInstance(node) {
    if (!node) return null;
    if (node.type === 'FbCall') return node.name;
    if (
      node.type === 'FunCall' ||
      node.type === 'Timer' ||
      node.type === 'Counter' ||
      node.type === 'Trigger' ||
      node.type === 'Bistable' ||
      node.type === 'Select'
    )
      return node.instance;
    return null;
  }

  /**
   * Removes every SCOPE of `instance`'s `pin` from `list` and from everything nested in it.
   * Returns how many SCOPEs were removed.
   */
  function removeScopesOf(list, instance, pin) {
    let count = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.type === 'Scope' && e.instance === instance && e.pin === pin) {
        list.splice(i, 1);
        count++;
        continue;
      }
      if (e.body) count += removeScopesOf(e.body, instance, pin);
      if (e.branches) e.branches.forEach((br) => (count += removeScopesOf(br.body, instance, pin)));
    }
    return count;
  }

  /**
   * Removes the element that starts on line `n`, wherever it is nested. A ladder block
   * owns the consecutive SCOPE statements immediately after it, so deleting the block
   * also removes those scopes rather than leaving invalid references to a missing call.
   */
  function removeLine(list, n) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      // JOIN is metadata on a BranchGroup, but it has its own source line and
      // graphical hit target. Remove only the JOIN, preserving the branch paths.
      if (e.type === 'BranchGroup' && e.join && e.join.line === n) {
        e.join = null;
        e.endLine = e.branches.length
          ? e.branches[e.branches.length - 1].endLine
          : e.line;
        return true;
      }
      if (e.line === n) {
        const owner = ladderBlockInstance(e);
        let end = i + 1;
        if (owner !== null) {
          while (
            end < list.length &&
            list[end].type === 'Scope' &&
            list[end].instance === owner
          )
            end++;
        }
        list.splice(i, end - i);
        return true;
      }
      if (e.body && removeLine(e.body, n)) return true;
      if (e.branches) {
        for (let j = 0; j < e.branches.length; j++) {
          if (removeLine(e.branches[j].body, n)) return true;
        }
      }
    }
    return false;
  }

  // ---------- declarations ----------

  /**
   * Declares `name : typeRef` in the first plain VAR block, creating that block at the
   * top of the program when there is none.
   */
  function declareVar(ast, name, typeRef, init) {
    let first = ast.items.filter((it) => it.type === 'VarBlock' && it.kind === 'VAR')[0];
    if (!first) {
      first = { type: 'VarBlock', kind: 'VAR', retain: false, persistent: false, vars: [] };
      ast.items.unshift(first);
    }
    first.vars.push({ type: 'VarDecl', name, address: null, typeRef, init });
  }

  /**
   * Renames the whole-word uses of `old` (and of `old.member`) in expression text such as a
   * transition condition. A member of something else (`x.old`), a longer name (`old_2`), an
   * enumeration literal (`old#a`) and anything inside a string literal are left alone.
   */
  function renameInExpression(text, old, nw) {
    const escaped = old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const word = new RegExp(`(?<![\\w.#])${escaped}(?![\\w#])`, 'g');
    return String(text)
      .split(/('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/)
      .map((part, i) => (i % 2 ? part : part.replace(word, nw)))
      .join('');
  }

  /** Renames every use of `old` (and of `old.pin`) in the tree, including its declaration. */
  function renameAll(node, old, nw) {
    if (Array.isArray(node)) {
      node.forEach((x) => renameAll(x, old, nw));
      return;
    }
    if (!node || typeof node !== 'object') return;
    ['operand', 'instance', 'value', 'target'].forEach((k) => {
      if (typeof node[k] === 'string' && (node[k] === old || node[k].indexOf(`${old}.`) === 0)) {
        node[k] = nw + node[k].slice(old.length);
      }
    });
    if (typeof node.cond === 'string') node.cond = renameInExpression(node.cond, old, nw);
    if ((node.type === 'FbCall' || node.type === 'VarDecl') && node.name === old) node.name = nw;
    Object.keys(node).forEach((k) => {
      if (node[k] && typeof node[k] === 'object') renameAll(node[k], old, nw);
    });
  }

  // ---------- function block diagrams ----------

  /** Removes a declared interface variable and the FBD uses that depend on it. */
  function removeVariable(ast, name) {
    let removed = false;
    ast.items.forEach((item) => {
      if (item.type !== 'VarBlock') return;
      const before = item.vars.length;
      item.vars = item.vars.filter((variable) => variable.name !== name);
      if (item.vars.length !== before) removed = true;
    });
    ast.items = ast.items.filter((item) => item.type !== 'VarBlock' || item.vars.length);
    q.diagramsOf(ast).forEach((diagram) => {
      diagram.body.forEach((statement) => {
        if (statement.type === 'FbCall') {
          const before = statement.args.length;
          statement.args = statement.args.filter((argument) => argument.value !== name);
          if (statement.args.length !== before) removed = true;
        }
      });
      diagram.body.forEach((statement) => {
        if (statement.type === 'FbCall' && statement.outputs) {
          const before = statement.outputs.length;
          statement.outputs = statement.outputs.filter((output) => output.target !== name);
          if (statement.outputs.length !== before) removed = true;
        }
      });
    });
    // Ladder block calls can also assign their outputs directly to variables.
    // Keep those references in sync when a variable is removed graphically.
    q.flat(ast).forEach((statement) => {
      if (statement.args) {
        const before = statement.args.length;
        statement.args = statement.args.filter((argument) => argument.value !== name);
        if (statement.args.length !== before) removed = true;
      }
      if (statement.outputs) {
        const before = statement.outputs.length;
        statement.outputs = statement.outputs.filter((output) => output.target !== name);
        if (statement.outputs.length !== before) removed = true;
      }
    });
    return removed;
  }

  /** Sets (or adds) the argument for `pin` on a block call. */
  function setArg(call, pin, value) {
    const a = call.args.filter((x) => x.name === pin)[0];
    if (a) a.value = value;
    else call.args.push({ name: pin, value });
  }

  /**
   * Removes one output (`pin => target`) from the block call on `line`. Returns false when
   * the call has no such output.
   */
  function removeFbdOutput(ast, line, pin, target) {
    const s = q.stmtAt(ast, line);
    if (!s || s.type !== 'FbCall' || !s.outputs) return false;
    const at = s.outputs.findIndex((o) => o.name === pin && o.target === target);
    if (at < 0) return false;
    s.outputs.splice(at, 1);
    return true;
  }

  /** Removes one ladder output assignment (`pin => variable`) from its block-call line. */
  function removeLadderOutput(ast, line, pin, target) {
    const call = q.flat(ast).find(
      (node) => node.line === line && node.outputs &&
        ['FbCall', 'FunCall', 'Timer', 'Counter', 'Trigger', 'Bistable', 'Select'].includes(node.type),
    );
    if (!call) return false;
    const at = call.outputs.findIndex((output) => output.name === pin && output.target === target);
    if (at < 0) return false;
    call.outputs.splice(at, 1);
    return true;
  }

  /**
   * Removes one input argument (`pin := value`) from the block call on `line`. Returns false
   * when the call has no such argument.
   */
  function removeFbdInput(ast, line, pin) {
    const s = q.stmtAt(ast, line);
    if (!s || s.type !== 'FbCall' || !s.args) return false;
    const at = s.args.findIndex((a) => a.name === pin);
    if (at < 0) return false;
    s.args.splice(at, 1);
    return true;
  }

  /** Removes one direct ladder input value (`pin := value`) from its block-call line. */
  function removeLadderInput(ast, line, pin) {
    const call = q.flat(ast).find(
      (node) => node.line === line && node.args &&
        ['FbCall', 'FunCall', 'Timer', 'Counter', 'Trigger', 'Bistable', 'Select'].includes(node.type),
    );
    if (!call) return false;
    const at = call.args.findIndex((argument) => argument.name === pin);
    if (at < 0) return false;
    call.args.splice(at, 1);
    return true;
  }

  /**
   * Removes the diagram statement that starts on `line`. Deleting a block also removes
   * the wires, assignments and declaration that refer to it. Returns false when there
   * is no such statement.
   */
  function removeFbdStatement(ast, line) {
    const s = q.stmtAt(ast, line);
    if (!s) return false;
    const d = q.diagramsOf(ast).filter((x) => x.body.indexOf(s) >= 0)[0];
    d.body.splice(d.body.indexOf(s), 1);
    if (s.type === 'FbCall') {
      const n = s.name;
      const refersToBlock = (v) => v === n || v.indexOf(`${n}.`) === 0;
      q.diagramsOf(ast).forEach((x) => {
        x.body.forEach((t) => {
          if (t.type === 'FbCall') t.args = t.args.filter((a) => !refersToBlock(a.value));
        });
      });
      ast.items.forEach((it) => {
        if (it.type === 'VarBlock') it.vars = it.vars.filter((v) => v.name !== n);
      });
    }
    return true;
  }

  /**
   * Moves an FBD block call to the end of another diagram in the same file. The call keeps
   * its pin arguments and output assignments; its declaration stays in the VAR block.
   */
  function moveFbdBlockToDiagram(ast, line, diagramName) {
    let source = null;
    let index = -1;
    for (const diagram of q.diagramsOf(ast)) {
      const at = diagram.body.findIndex((node) => node.line === line);
      if (at >= 0) {
        source = diagram;
        index = at;
        break;
      }
    }
    const target = q.diagramsOf(ast).find((diagram) => diagram.name === diagramName);
    if (!source || !target || source === target || index < 0) return false;
    const [call] = source.body.splice(index, 1);
    target.body.push(call);
    return true;
  }

  // ---------- sequential function charts ----------

  /**
   * Removes the SFC node (chart, step, transition, action or join) that starts on `line`.
   * Deleting a step also removes the transitions that lead to it, and the initial
   * flag moves to the first remaining step of that chart. Returns false when there is
   * nothing to remove.
   */
  function removeSfcNode(ast, line) {
    const sf = q.sfcAt(ast, line);
    if (!sf) return false;
    sf.list.splice(sf.list.indexOf(sf.n), 1);
    if (sf.k === 'step') {
      const name = sf.n.name;
      const chart = sf.chart;
      q.stepsOf(ast, chart).forEach((s) => {
        s.body = s.body.filter((b) => !(b.type === 'Transition' && b.to.indexOf(name) >= 0));
      });
      chart.body = chart.body.filter(
        (it) =>
          !(
            it.type === 'JoinTransition' &&
            (it.from.indexOf(name) >= 0 || it.to.indexOf(name) >= 0)
          ),
      );
      const rest = q.stepsOf(ast, chart);
      if (sf.n.initial && rest.length) rest[0].initial = true;
    } else if (sf.k === 'scope') {
      // The last scope of an action with no FOR of its own leaves nothing to run: drop the action.
      if (!sf.action.scopes.length) delete sf.action.scopes;
      if (!sf.action.targets.length && !sf.action.scopes)
        sf.st.body.splice(sf.st.body.indexOf(sf.action), 1);
    }
    return true;
  }

  /**
   * Removes one SFC step without tearing its place in the chart apart: incoming transitions
   * are retargeted to the step's successors, join lists drop the step, and a predecessor with
   * no successor simply ends at its last step. This is the "local" counterpart of removeSfcNode.
   */
  function removeSfcStepLocally(ast, line) {
    const sf = q.sfcAt(ast, line);
    if (!sf || sf.k !== 'step') return false;
    const step = sf.n;
    const chart = sf.chart;
    const name = step.name;
    const successors = [];
    step.body.forEach((b) => {
      if (b.type !== 'Transition') return;
      b.to.forEach((n) => {
        if (n !== name && successors.indexOf(n) < 0) successors.push(n);
      });
    });
    const replace = (list) => {
      const out = [];
      list.forEach((n) => {
        const names = n === name ? successors : [n];
        names.forEach((x) => {
          if (x !== name && out.indexOf(x) < 0) out.push(x);
        });
      });
      return out;
    };
    q.stepsOf(ast, chart).forEach((other) => {
      if (other === step) return;
      other.body = other.body
        .map((b) => {
          if (b.type !== 'Transition' || b.to.indexOf(name) < 0) return b;
          return Object.assign({}, b, { to: replace(b.to) });
        })
        .filter((b) => b.type !== 'Transition' || b.to.length);
    });
    const converted = [];
    chart.body = chart.body
      .map((it) => {
        if (it.type !== 'JoinTransition') return it;
        const from = it.from.filter((n) => n !== name);
        const to = replace(it.to);
        if (!from.length || !to.length) return null;
        // With a single source left, the JOIN is no longer a synchronising edge: turn it back
        // into an ordinary transition on that step so the flow stays reachable.
        if (from.length === 1) {
          converted.push({ from: from[0], to, cond: it.cond, line: it.line });
          return null;
        }
        return Object.assign({}, it, { from, to });
      })
      .filter(Boolean);
    chart.body.splice(chart.body.indexOf(step), 1);
    converted.forEach((item) => {
      const source = q.stepsOf(ast, chart).find((s) => s.name === item.from);
      if (source)
        source.body.push({ type: 'Transition', to: item.to, cond: item.cond, line: item.line });
    });
    const rest = q.stepsOf(ast, chart);
    if (step.initial && rest.length) rest[0].initial = true;
    return true;
  }

  /**
   * Inserts a new step at a connection node of an SFC chart. `node` comes from the renderer:
   * `{ kind, line, target?, source? }`, where kind is transition-source, transition-target,
   * join-source or join-target. The existing transition or join edge is split around the new
   * step, which keeps the chart structure intact.
   */
  function insertSfcStepAtNode(ast, node, name, condition) {
    if (!node || !name) return null;
    const sf = q.sfcAt(ast, node.line);
    if (!sf || !sf.chart) return null;
    const chart = sf.chart;
    if (q.stepsOf(ast, chart).some((s) => s.name === name)) return null;
    const cond = condition || 'TRUE';
    const step = { type: 'Step', name, initial: false, body: [] };
    const findStep = (stepName) => q.stepsOf(ast, chart).find((s) => s.name === stepName) || null;
    let insertAfter = null;
    let insertBefore = null;
    if (node.kind === 'transition-source' && sf.k === 'tr') {
      const source = sf.st;
      const transition = sf.n;
      const at = source.body.indexOf(transition);
      if (at < 0) return null;
      source.body.splice(at, 1, { type: 'Transition', to: [name], cond });
      step.body.push(transition);
      insertAfter = source;
    } else if (node.kind === 'transition-after' && sf.k === 'tr') {
      const transition = sf.n;
      const targets = transition.to.slice();
      if (!targets.length) return null;
      transition.to = [name];
      step.body.push({ type: 'Transition', to: targets, cond });
      insertBefore = findStep(targets[0]);
      if (!insertBefore) insertAfter = sf.st;
    } else if (node.kind === 'transition-target' && sf.k === 'tr') {
      const transition = sf.n;
      const target = node.target;
      const at = transition.to.indexOf(target);
      if (at < 0) return null;
      transition.to[at] = name;
      step.body.push({ type: 'Transition', to: [target], cond });
      insertBefore = findStep(target);
    } else if (node.kind === 'join-source' && sf.k === 'join') {
      const sourceName = node.source;
      const at = sf.n.from.indexOf(sourceName);
      const source = findStep(sourceName);
      if (at < 0 || !source) return null;
      sf.n.from[at] = name;
      source.body.push({ type: 'Transition', to: [name], cond });
      insertAfter = source;
    } else if (node.kind === 'join-after' && sf.k === 'join') {
      const targets = sf.n.to.slice();
      if (!targets.length) return null;
      sf.n.to = [name];
      step.body.push({ type: 'Transition', to: targets, cond });
      insertBefore = findStep(targets[0]);
      if (!insertBefore) insertAfter = sf.chart.body[0];
    } else if (node.kind === 'join-target' && sf.k === 'join') {
      const target = node.target;
      const at = sf.n.to.indexOf(target);
      if (at < 0) return null;
      sf.n.to[at] = name;
      step.body.push({ type: 'Transition', to: [target], cond });
      insertBefore = findStep(target);
    } else if (node.kind === 'before-step' && sf.k === 'step') {
      const target = sf.n;
      step.body.push({ type: 'Transition', to: [target.name], cond });
      if (target.initial) {
        target.initial = false;
        step.initial = true;
      }
      insertBefore = target;
    } else if (node.kind === 'after-step' && sf.k === 'step') {
      const source = sf.n;
      source.body.push({ type: 'Transition', to: [name], cond });
      insertAfter = source;
    } else {
      return null;
    }
    const at = insertBefore
      ? chart.body.indexOf(insertBefore)
      : insertAfter
        ? chart.body.indexOf(insertAfter) + 1
        : chart.body.length;
    if (at < 0) return null;
    chart.body.splice(at, 0, step);
    return step;
  }

  /** The steps of the parallel branches under one fork transition or multi-target join. */
  function sfcBranchLists(ast, sourceLine, sourceKind, joinLine) {
    const sf = q.sfcAt(ast, sourceLine);
    if (!sf) return null;
    const kind = sourceKind || 'transition';
    const byName = Object.create(null);
    q.stepsOf(ast, sf.chart).forEach((step) => (byName[step.name] = step));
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
    if (kind === 'alternatives') {
      if (sf.k !== 'step') return null;
      const transitions = sf.n.body.filter(
        (item) => item.type === 'Transition' && item.to.length === 1,
      );
      if (transitions.length < 2) return null;
      const targets = transitions.map((tr) => tr.to[0]).filter((name) => byName[name]);
      if (targets.length !== transitions.length) return null;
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
      if (!common) return null;
      const lists = targets.map((target) => collectUntil(target, common));
      if (!lists.every(Boolean)) return null;
      return { kind, source: sf.n, transitions, chart: sf.chart, lists };
    }
    if (kind === 'join') {
      if (sf.k !== 'join') return null;
    } else if (sf.k !== 'tr') return null;
    const joinSf = joinLine ? q.sfcAt(ast, joinLine) : null;
    const join = joinSf && joinSf.k === 'join' ? joinSf.n : null;
    const stops = join ? new Set(join.from) : null;
    const collect = (start) => {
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
    const lists = sf.n.to.map(collect);
    if (!lists.every(Boolean)) return null;
    if (stops) {
      if (!lists.every((list) => stops.has(list[list.length - 1]))) return null;
    } else {
      const seen = new Set();
      for (const list of lists) {
        for (const name of list) {
          if (seen.has(name)) return null;
          seen.add(name);
        }
      }
    }
    return { kind, source: sf.n, join, chart: sf.chart, lists };
  }

  /**
   * Swaps two parallel branches of a fork/join pair. The fork target order, the join source
   * order and the source order of both branch step blocks are changed together, so the text
   * document and the drawing stay consistent.
   */
  function swapSfcBranches(ast, sourceLine, sourceKind, joinLine, fromIndex, toIndex) {
    const info = sfcBranchLists(ast, sourceLine, sourceKind, joinLine);
    if (!info) return false;
    const { source, join, chart, lists } = info;
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= lists.length ||
      toIndex >= lists.length
    )
      return false;
    const a = lists[fromIndex];
    const b = lists[toIndex];
    if (info.kind === 'alternatives') {
      const aStep = info.transitions[fromIndex];
      const bStep = info.transitions[toIndex];
      const atA = source.body.indexOf(aStep);
      const atB = source.body.indexOf(bStep);
      source.body[atA] = bStep;
      source.body[atB] = aStep;
    } else {
      const targetA = source.to[fromIndex];
      source.to[fromIndex] = source.to[toIndex];
      source.to[toIndex] = targetA;
    }
    if (join) {
      const endA = a[a.length - 1];
      const endB = b[b.length - 1];
      const atA = join.from.indexOf(endA);
      const atB = join.from.indexOf(endB);
      if (atA >= 0 && atB >= 0) {
        join.from[atA] = endB;
        join.from[atB] = endA;
      }
    }
    // Rewrite the step blocks. The i-th step of one branch trades places with the i-th step of
    // the other, so branches of equal length keep exactly the layout they had in the text. The
    // branches can have different lengths, though: the extra steps of the longer one have no
    // partner to trade with. Leaving them where they were would put them in front of steps they
    // lead to, and the chart would draw those transitions as backward jumps. They follow the
    // last traded step of their own branch instead.
    const inA = new Set(a);
    const bOnly = b.filter((name) => !inA.has(name));
    const inB = new Set(bOnly);
    const paired = Math.min(a.length, bOnly.length);
    const longer = a.length >= bOnly.length ? a : bOnly;
    const extra = new Set(longer.slice(paired));
    const byName = new Map();
    chart.body.forEach((node) => {
      if (node.type === 'Step') byName.set(node.name, node);
    });
    const slots = [];
    chart.body.forEach((node, index) => {
      if (node.type === 'Step' && (inA.has(node.name) || inB.has(node.name))) slots.push(index);
    });
    let ai = 0;
    let bi = 0;
    const sequence = slots
      .map((slot) => chart.body[slot].name)
      .filter((name) => !extra.has(name))
      .map((name) => (inA.has(name) ? bOnly[bi++] : a[ai++]));
    if (extra.size) {
      const anchor = sequence.indexOf(longer[paired - 1]);
      sequence.splice(anchor + 1, 0, ...longer.slice(paired));
    }
    slots.forEach((slot, index) => {
      const step = byName.get(sequence[index]);
      if (step) chart.body[slot] = step;
    });
    return true;
  }

  /**
   * Swaps the names and action bodies of two SFC steps while leaving their transitions in
   * place, so the graph keeps its shape and the two states exchange content at their positions.
   * With `allowAcross`, the steps may belong to different charts in the same file.
   */
  function swapSfcStepContents(ast, lineA, lineB, allowAcross) {
    const sa = q.sfcAt(ast, lineA);
    const sb = q.sfcAt(ast, lineB);
    if (!sa || !sb || sa.k !== 'step' || sb.k !== 'step') return false;
    if (!allowAcross && sa.chart !== sb.chart) return false;
    const a = sa.n;
    const b = sb.n;
    if (a === b) return false;
    const nameA = a.name;
    const nameB = b.name;
    const actionsA = a.body.filter((item) => item.type === 'Action');
    const actionsB = b.body.filter((item) => item.type === 'Action');
    if (sa.chart !== sb.chart) {
      // Step names are local to a chart and may already exist in the other one (several
      // charts can each have an `idle`). Before trading names, move the conflicting local step
      // aside with a generated unique name, so the dragged step still gets its new name.
      const usedA = new Set(q.stepsOf(ast, sa.chart).map((step) => step.name));
      const usedB = new Set(q.stepsOf(ast, sb.chart).map((step) => step.name));
      usedA.delete(nameA);
      usedB.delete(nameB);
      const freeName = (chart, base) => {
        const used = new Set(q.stepsOf(ast, chart).map((step) => step.name));
        let n = 2;
        while (used.has(`${base}_${n}`)) n++;
        return `${base}_${n}`;
      };
      const moveConflict = (chart, name, except) => {
        const clash = q.stepsOf(ast, chart).find((step) => step.name === name && step !== except);
        if (clash) renameStep(ast, clash, freeName(chart, name), chart);
      };
      if (usedA.has(nameB)) moveConflict(sa.chart, nameB, a);
      if (usedB.has(nameA)) moveConflict(sb.chart, nameA, b);
      renameStep(ast, a, nameB, sa.chart);
      renameStep(ast, b, nameA, sb.chart);
      a.body = actionsB.concat(a.body.filter((item) => item.type !== 'Action'));
      b.body = actionsA.concat(b.body.filter((item) => item.type !== 'Action'));
      return true;
    }
    let temp = `__swap_${lineA}_${lineB}`;
    const used = new Set(q.stepsOf(ast, sa.chart).map((step) => step.name));
    while (used.has(temp)) temp += '_';
    renameStep(ast, a, temp, sa.chart);
    renameStep(ast, b, nameA, sa.chart);
    renameStep(ast, a, nameB, sa.chart);
    a.body = actionsB.concat(a.body.filter((item) => item.type !== 'Action'));
    b.body = actionsA.concat(b.body.filter((item) => item.type !== 'Action'));
    return true;
  }

  /**
   * Change the qualifier of one rendered action box. When the action has several boxes, the
   * selected SCOPE (or plain target group) is split into its own Action so the other boxes
   * keep their original qualifier.
   */
  function setSfcActionBoxQualifier(ast, actionLine, scopeLine, qual, time) {
    const source = q.sfcAt(ast, actionLine);
    if (!source || source.k !== 'act') return false;
    const action = source.n;
    const body = source.st.body;
    if (scopeLine) {
      const index = (action.scopes || []).findIndex((scope) => scope.line === scopeLine);
      if (index < 0) return false;
      const boxes = (action.targets || []).length + (action.scopes || []).length;
      if (boxes <= 1) {
        action.qual = qual;
        action.time = time || null;
        return action;
      }
      const [scope] = action.scopes.splice(index, 1);
      const moved = {
        type: 'Action',
        qual,
        time: time || null,
        targets: [],
        scopes: [scope],
      };
      const at = body.indexOf(action);
      const plainFirst = (action.targets || []).length > 0;
      body.splice(plainFirst || index > 0 ? at + 1 : at, 0, moved);
      return moved;
    }
    if ((action.scopes || []).length && (action.targets || []).length) {
      const targets = action.targets;
      action.targets = [];
      const moved = { type: 'Action', qual, time: time || null, targets, scopes: [] };
      const at = body.indexOf(action);
      body.splice(at, 0, moved);
      return moved;
    }
    action.qual = qual;
    action.time = time || null;
    return action;
  }

  /** Move one SFC Action block to another step in the same chart, or another chart when allowed. */
  function moveSfcActionToStep(ast, actionLine, targetLine, allowAcross) {
    const source = q.sfcAt(ast, actionLine);
    const target = q.sfcAt(ast, targetLine);
    if (!source || !target || source.k !== 'act' || target.k !== 'step') return false;
    if (!allowAcross && source.chart !== target.chart) return false;
    const action = source.n;
    if (source.st === target.n) return false;
    const at = source.st.body.indexOf(action);
    if (at < 0) return false;
    source.st.body.splice(at, 1);
    let insert = 0;
    target.n.body.forEach((item, index) => {
      if (item.type === 'Action') insert = index + 1;
    });
    target.n.body.splice(insert, 0, action);
    return true;
  }

  /**
   * Move one action box to another step. A plain box moves its whole Action block; a SCOPE
   * box splits that scope out into a new Action on the target step, leaving the other boxes
   * of the source action untouched.
   */
  function moveSfcActionBoxToStep(ast, actionLine, scopeLine, targetLine, allowAcross) {
    const source = q.sfcAt(ast, actionLine);
    const target = q.sfcAt(ast, targetLine);
    if (!source || !target || source.k !== 'act' || target.k !== 'step') return false;
    if (!allowAcross && source.chart !== target.chart) return false;
    const action = source.n;
    if (source.st === target.n) return false;
    const insert = (node) => {
      let at = 0;
      target.n.body.forEach((item, index) => {
        if (item.type === 'Action') at = index + 1;
      });
      target.n.body.splice(at, 0, node);
    };
    if (scopeLine) {
      const index = (action.scopes || []).findIndex((scope) => scope.line === scopeLine);
      if (index < 0) return false;
      const [scope] = action.scopes.splice(index, 1);
      insert({
        type: 'Action',
        qual: action.qual,
        time: action.time,
        targets: [],
        scopes: [scope],
      });
      if (!(action.targets || []).length && !(action.scopes || []).length) {
        const at = source.st.body.indexOf(action);
        if (at >= 0) source.st.body.splice(at, 1);
      }
      return true;
    }
    if ((action.scopes || []).length) {
      const targets = action.targets || [];
      if (!targets.length) return false;
      action.targets = [];
      insert({
        type: 'Action',
        qual: action.qual,
        time: action.time,
        targets,
        scopes: [],
      });
      return true;
    }
    const at = source.st.body.indexOf(action);
    if (at < 0) return false;
    source.st.body.splice(at, 1);
    insert(action);
    return true;
  }

  /** Swap the condition expressions of two SFC transitions or joining transitions. */
  function swapSfcConditions(ast, lineA, lineB, allowAcross) {
    const a = q.sfcAt(ast, lineA);
    const b = q.sfcAt(ast, lineB);
    if (!a || !b) return false;
    if (!allowAcross && a.chart !== b.chart) return false;
    if (['tr', 'join'].indexOf(a.k) < 0 || ['tr', 'join'].indexOf(b.k) < 0) return false;
    const cond = a.n.cond;
    a.n.cond = b.n.cond;
    b.n.cond = cond;
    return true;
  }

  /**
   * Renames a step and every transition, join and `step.T` reference in conditions that
   * names it. Step names are local to a chart, so other charts are left alone.
   */
  function renameStep(ast, step, name, chart) {
    chart = chart || q.chartsOf(ast).find((c) => c.body.indexOf(step) >= 0);
    const old = step.name;
    const re = new RegExp(`\\b${old}(?=\\.)`, 'g');
    const rename = (n) => (n === old ? name : n);
    q.stepsOf(ast, chart).forEach((s) => {
      s.body.forEach((b) => {
        if (b.type === 'Transition') {
          b.to = b.to.map(rename);
          b.cond = b.cond.replace(re, name);
        }
      });
    });
    q.joinsOf(ast, chart).forEach((it) => {
      it.from = it.from.map(rename);
      it.to = it.to.map(rename);
      it.cond = it.cond.replace(re, name);
    });
    step.name = name;
  }

  return {
    swap,
    removeRange,
    removeScopesOf,
    removeLine,
    declareVar,
    renameAll,
    renameInExpression,
    removeVariable,
    setArg,
    removeFbdStatement,
    moveFbdBlockToDiagram,
    removeFbdOutput,
    removeFbdInput,
    removeLadderOutput,
    removeLadderInput,
    removeSfcNode,
    removeSfcStepLocally,
    insertSfcStepAtNode,
    sfcBranchLists,
    swapSfcBranches,
    swapSfcStepContents,
    swapSfcConditions,
    setSfcActionBoxQualifier,
    moveSfcActionToStep,
    moveSfcActionBoxToStep,
    renameStep,
  };
});
