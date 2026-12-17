/*
 * Read-only questions about an AST (see specification/AST.md): find a node by its source line,
 * list rungs, steps and diagrams, look up declarations.
 *
 * Nodes carry the `line` they start on. The editor identifies the selected
 * element by that number, so most lookups take a line.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('../render/fbd-layout.js'));
  else (root.IEC = root.IEC || {}).astQuery = factory(root.IEC.fbdLayout || {});
})(typeof self !== 'undefined' ? self : this, function (layoutMeta) {
  'use strict';

  const itemsOfType = (ast, type) => ast.items.filter((it) => it.type === type);
  const rungsOf = (ast) => itemsOfType(ast, 'Rung');
  const chartsOf = (ast) => itemsOfType(ast, 'Chart');
  /** The steps of `chart`, or of every chart when no chart is given. */
  const stepsOf = (ast, chart) =>
    (chart ? [chart] : chartsOf(ast)).reduce(
      (all, c) => all.concat(c.body.filter((n) => n.type === 'Step')),
      [],
    );
  /** The synchronising joins of `chart`, or of every chart when no chart is given. */
  const joinsOf = (ast, chart) =>
    (chart ? [chart] : chartsOf(ast)).reduce(
      (all, c) => all.concat(c.body.filter((n) => n.type === 'JoinTransition')),
      [],
    );
  const diagramsOf = (ast) => itemsOfType(ast, 'Diagram');
  const loopsOf = (ast) => itemsOfType(ast, 'Loop');
  const holonBlocksOf = (ast) =>
    ast.items.filter((i) => ['BasicBlock', 'CompositeBlock', 'ServiceBlock'].indexOf(i.type) >= 0);

  // ---------- ladder ----------

  /** Every element of `list` and everything nested in it, depth first, appended to `out`. */
  function walk(list, out = []) {
    list.forEach((e) => {
      out.push(e);
      if (e.body) walk(e.body, out);
      if (e.branches) e.branches.forEach((br) => walk(br.body, out));
    });
    return out;
  }

  /** All elements of all rungs in source order. Indexes into this list survive a reprint. */
  function flat(ast) {
    const out = [];
    rungsOf(ast).forEach((r) => walk(r.body, out));
    return out;
  }

  /** The first element matching `pred`, as { list, i }: the array holding it and its index. */
  function find(list, pred) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (pred(e)) return { list, i };
      let r = e.body ? find(e.body, pred) : null;
      if (e.branches)
        for (let j = 0; j < e.branches.length && !r; j++) r = find(e.branches[j].body, pred);
      if (r) return r;
    }
    return null;
  }

  /** The BRANCH path that spans lines f..t, as { group, k } (k = index of the path in the group). */
  function findBranch(ast, f, t) {
    let res = null;
    flat(ast).forEach((e) => {
      if (e.branches) {
        e.branches.forEach((b, k) => {
          if (b.line === f && b.endLine === t) res = { group: e, k };
        });
      }
    });
    return res;
  }

  /**
   * The branch group affected by a ladder selection, or null when the selection is
   * outside a parallel group. A JOIN label selects its own group; a branch frame or
   * an instruction inside a branch selects the nearest enclosing group.
   */
  function branchGroupForSelection(ast, selection) {
    if (!selection) return null;
    const line = selection.line || 0;
    const from = selection.from || 0;
    const to = selection.to || 0;
    let found = null;

    function visit(list, parents) {
      for (let i = 0; i < list.length && !found; i++) {
        const element = list[i];

        if (element.type === 'BranchGroup') {
          if (line && element.join && element.join.line === line) {
            found = element;
            return;
          }
          // Selecting a nested group from within an outer branch refers to the outer
          // group unless one of the nested group's own paths/children was selected. A
          // top-level group header, however, identifies that group itself (not its first path).
          if (line && element.line === line) {
            found = parents.length ? parents[parents.length - 1] : element;
            return;
          }
          for (let j = 0; j < element.branches.length && !found; j++) {
            const branch = element.branches[j];
            if (from && branch.line === from && branch.endLine === to) {
              found = element;
              return;
            }
            visit(branch.body, parents.concat(element));
          }
          continue;
        }

        if (line && element.line === line && parents.length) {
          found = parents[parents.length - 1];
          return;
        }
        if (element.body) visit(element.body, parents);
      }
    }

    rungsOf(ast).some((rung) => {
      visit(rung.body, []);
      return !!found;
    });
    return found;
  }

  /** The name an element is known by: its operand, its block instance, or its own name. */
  const nameOf = (e) =>
    e.operand !== undefined ? e.operand : e.instance !== undefined ? e.instance : e.name;

  // ---------- declarations ----------

  function findDecl(ast, name) {
    let d = null;
    itemsOfType(ast, 'VarBlock').forEach((it) =>
      it.vars.forEach((v) => {
        if (v.name === name) d = v;
      }),
    );
    return d;
  }

  function findType(ast, name, resolveType) {
    const local =
      ast.items.find(
        (item) =>
          (item.type === 'StructType' ||
            item.type === 'EnumType' ||
            item.type === 'DerivedType' ||
            item.type === 'FunctionBlockDecl' ||
            item.type === 'FunctionDecl') &&
          item.name === name,
      ) || null;
    if (local) return local;
    if (typeof resolveType === 'function') {
      const external = resolveType(name);
      if (
        external &&
        (external.type === 'StructType' ||
          external.type === 'EnumType' ||
          external.type === 'DerivedType' ||
          external.type === 'FunctionBlockDecl' ||
          external.type === 'FunctionDecl')
      )
        return external;
    }
    return null;
  }

  /** Remove any outer ARRAY layers to obtain the type of an array element. */
  function baseTypeRef(typeRef) {
    let type = String(typeRef || '').trim();
    let match;
    while ((match = /^array\s*\[[^\]]+\]\s+of\s+/i.exec(type)))
      type = type.slice(match[0].length).trim();
    return type;
  }

  /** A named member of a STRUCT or user-defined FUNCTION_BLOCK interface. */
  function memberOfType(ast, typeRef, memberName, resolveType) {
    const definition = findType(ast, baseTypeRef(typeRef), resolveType);
    if (!definition) return null;
    if (definition.type === 'StructType')
      return definition.vars.find((member) => member.name === memberName) || null;
    if (definition.type === 'FunctionBlockDecl') {
      for (const section of definition.blocks) {
        const member = section.vars.find((candidate) => candidate.name === memberName);
        if (member) return member;
      }
    }
    if (definition.type === 'FunctionDecl') {
      if (memberName === 'out')
        return { type: 'VarDecl', name: 'out', address: null, typeRef: definition.returnType || '?', init: null };
      for (const section of definition.blocks || []) {
        if (section.kind !== 'VAR_INPUT') continue;
        const member = section.vars.find((candidate) => candidate.name === memberName);
        if (member) return member;
      }
    }
    return null;
  }

  /**
   * Resolve a dotted variable path such as `drive.actual` or
   * `machine.channels[2].temperature`. Array indexes are syntactic selectors;
   * this helper follows only the declared member types and returns the final
   * VarDecl, or null when the path cannot be resolved from known declarations.
   */
  function resolveMember(ast, accessPath, resolveType) {
    const path = String(accessPath || '');
    const rootMatch = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(path);
    if (!rootMatch) return null;
    let declaration = findDecl(ast, rootMatch[1]);
    if (!declaration) return null;
    const suffix = path.slice(rootMatch[0].length);
    const memberNames = [];
    let bracketDepth = 0;
    for (let index = 0; index < suffix.length; index++) {
      if (suffix[index] === '[') bracketDepth++;
      else if (suffix[index] === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (suffix[index] === '.' && bracketDepth === 0) {
        const member = /^[A-Za-z_][A-Za-z0-9_]*/.exec(suffix.slice(index + 1));
        if (member) {
          memberNames.push(member[0]);
          index += member[0].length;
        }
      }
    }
    if (!memberNames.length) return null;
    for (const memberName of memberNames) {
      declaration = memberOfType(ast, declaration.typeRef, memberName, resolveType);
      if (!declaration) return null;
    }
    return declaration;
  }

  /** Resolve a complete variable/member/array reference to its declared type. */
  function typeOfReference(ast, accessPath, resolveType) {
    const path = String(accessPath || '').trim();
    const rootMatch = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(path);
    if (!rootMatch) return null;
    const root = findDecl(ast, rootMatch[1]);
    if (!root) return null;
    let typeRef = root.typeRef;
    let index = rootMatch[0].length;
    while (index < path.length) {
      if (path[index] === '[') {
        const close = path.indexOf(']', index + 1);
        if (close < 0) return null;
        const array = /^array\s*\[[^\]]+\]\s+of\s+/i.exec(String(typeRef || ''));
        // An index selects one outer ARRAY layer. Do not treat a scalar as an array.
        if (!array) return null;
        typeRef = String(typeRef).slice(array[0].length).trim();
        index = close + 1;
        continue;
      }
      if (path[index] === '.') {
        const memberMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(path.slice(index + 1));
        if (!memberMatch) return null;
        const member = memberOfType(ast, typeRef, memberMatch[0], resolveType);
        if (!member) return null;
        typeRef = member.typeRef;
        index += memberMatch[0].length + 1;
        continue;
      }
      return null;
    }
    return typeRef;
  }

  const isDeclared = (ast, name) => findDecl(ast, name) !== null;

  /** The `PT` (preset time) argument of a timer instruction, or null. */
  function presetArg(e) {
    const hits = (e.args || []).filter((x) => x.name === 'PT');
    return hits.length ? hits[hits.length - 1] : null;
  }

  // ---------- function block diagrams ----------

  /** The statement of a diagram that starts on `line`. */
  function stmtAt(ast, line) {
    let r = null;
    diagramsOf(ast).forEach((d) =>
      d.body.forEach((s) => {
        if (s.line === line) r = s;
      }),
    );
    return r;
  }

  /** The block call named `name`, as { d: diagram, s: call }. */
  function callNamed(ast, name) {
    let r = null;
    diagramsOf(ast).forEach((d) => {
      const keys = layoutMeta && typeof layoutMeta.diagramCallKeys === 'function'
        ? layoutMeta.diagramCallKeys(d)
        : [];
      d.body.forEach((s, index) => {
        if (s.type !== 'FbCall') return;
        const key = keys[index] || s.name;
        if (s.name === name || key === name) r = { d, s };
      });
    });
    return r;
  }

  /**
   * The function block named `name` in a rung (a TON/CTU/... instruction or an FbCall), as
   * { d: null, s: node, list, i }. Same shape as callNamed, so pin commands handle both.
   */
  function instanceCall(ast, name) {
    let r = null;
    rungsOf(ast).forEach((rung) => {
      const at = r ? null : find(rung.body, (e) => isBlockOf(e, name));
      if (at) r = { d: null, s: at.list[at.i], list: at.list, i: at.i };
    });
    return r;
  }

  const isBlockOf = (e, name) =>
    (e.type === 'FbCall' && e.name === name) ||
    ((e.type === 'FunCall' || e.instance !== undefined) &&
      e.instance === name &&
      Array.isArray(e.args));

  // ---------- sequential function charts ----------

  /**
   * What starts on `line` in an SFC, as { k, n, st, list, chart }:
   *   k     'chart' | 'join' | 'step' | 'tr' (transition) | 'act' (action) | 'scope'
   *   n     the node
   *   st    the step it belongs to (not set for a chart or a join)
   *   list  the array holding the node
   *   chart the CHART that contains it (the node itself for k === 'chart')
   */
  function sfcAt(ast, line) {
    let r = null;
    chartsOf(ast).forEach((chart) => {
      if (chart.line === line) r = { k: 'chart', n: chart, chart, list: ast.items };
      chart.body.forEach((it) => {
        if (it.type === 'JoinTransition' && it.line === line)
          r = { k: 'join', n: it, chart, list: chart.body };
        if (it.type !== 'Step') return;
        const s = it;
        if (s.line === line) r = { k: 'step', n: s, st: s, chart, list: chart.body };
        s.body.forEach((b) => {
          if (b.line === line) {
            const k = b.type === 'Transition' ? 'tr' : 'act';
            r = { k, n: b, st: s, chart, list: s.body };
          }
          // A SCOPE sits inside an action: k 'scope', with the action that holds it.
          (b.scopes || []).forEach((sc) => {
            if (sc.line === line) r = { k: 'scope', n: sc, st: s, chart, list: b.scopes, action: b };
          });
        });
      });
    });
    return r;
  }

  /**
   * The named block (CHART, DIAGRAM or LOOP) whose label or header is on `line`. These are
   * the blocks whose graphical handle is their label; a rung is selected as a rung.
   */
  function blockAt(ast, line) {
    return (
      ast.items.find(
        (it) => (it.type === 'Chart' || it.type === 'Diagram' || it.type === 'Loop') && it.line === line,
      ) || null
    );
  }

  function stepNode(ast, line) {
    const r = sfcAt(ast, line);
    return r && r.k === 'step' ? r.n : null;
  }

  /**
   * The chart the SFC tools work on: the one containing the selected line, otherwise the
   * last chart in the file (where new steps are appended). null when there is no chart.
   */
  function activeChart(ast, line) {
    const sf = line ? sfcAt(ast, line) : null;
    if (sf) return sf.chart;
    const charts = chartsOf(ast);
    return charts.length ? charts[charts.length - 1] : null;
  }

  /** The SFC nodes in a stable order: each chart, then its joins, then each step followed by its content. */
  function sfcOrder(ast) {
    const out = [];
    chartsOf(ast).forEach((chart) => {
      out.push(chart);
      chart.body.forEach((it) => {
        if (it.type === 'JoinTransition') out.push(it);
      });
      chart.body.forEach((s) => {
        if (s.type !== 'Step') return;
        out.push(s);
        s.body.forEach((b) => {
          out.push(b);
          (b.scopes || []).forEach((x) => out.push(x));
        });
      });
    });
    return out;
  }

  return {
    rungsOf,
    chartsOf,
    stepsOf,
    joinsOf,
    activeChart,
    diagramsOf,
    loopsOf,
    holonBlocksOf,
    blockAt,
    walk,
    flat,
    find,
    findBranch,
    branchGroupForSelection,
    nameOf,
    findDecl,
    findType,
    memberOfType,
    resolveMember,
    typeOfReference,
    isDeclared,
    presetArg,
    stmtAt,
    callNamed,
    instanceCall,
    sfcAt,
    stepNode,
    sfcOrder,
  };
});
