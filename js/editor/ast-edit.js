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
      node.type === 'Bistable'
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
        ['FbCall', 'FunCall', 'Timer', 'Counter', 'Trigger', 'Bistable'].includes(node.type),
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
        ['FbCall', 'FunCall', 'Timer', 'Counter', 'Trigger', 'Bistable'].includes(node.type),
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
    removeFbdOutput,
    removeFbdInput,
    removeLadderOutput,
    removeLadderInput,
    removeSfcNode,
    renameStep,
  };
});
