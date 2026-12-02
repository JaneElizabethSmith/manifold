/*
 * "Move earlier / later" for ladder elements, branch paths and SFC nodes, and
 * "Rung up / down" for rungs.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../il.js'),
      require('../validation.js'),
      require('../ast-query.js'),
      require('../ast-edit.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).move = factory(
      root.IL,
      iec.validation,
      iec.astQuery,
      iec.astEdit,
    );
  }
})(typeof self !== 'undefined' ? self : this, function (IL, validation, q, edit) {
  'use strict';

  function install(ed) {
    const { els, sel } = ed;

    /** The instance whose immediately following SCOPE blocks belong to this instruction. */
    function scopeOwner(node) {
      if (!node) return null;
      if (node.type === 'FbCall') return node.name;
      if (['FunCall', 'Timer', 'Counter', 'Trigger', 'Bistable', 'Select'].includes(node.type))
        return node.instance;
      return null;
    }

    /** End of the movable unit: a block call plus all of its consecutive SCOPEs. */
    function unitEnd(list, start) {
      const owner = scopeOwner(list[start]);
      let end = start + 1;
      if (owner !== null) {
        while (
          end < list.length &&
          list[end].type === 'Scope' &&
          list[end].instance === owner
        )
          end++;
      }
      return end;
    }

    /** Move a sibling one position while keeping attached SCOPEs with their block. */
    function moveLadderUnit(list, start, delta) {
      const end = unitEnd(list, start);
      if (delta < 0) {
        let previous = start - 1;
        while (previous >= 0 && list[previous].type === 'Scope') previous--;
        if (previous < 0) return false;
        const moving = list.splice(start, end - start);
        const prior = list.splice(previous, start - previous);
        list.splice(previous, 0, ...moving, ...prior);
        return true;
      }
      if (end >= list.length) return false;
      const moving = list.splice(start, end - start);
      const nextEnd = unitEnd(list, start);
      const next = list.splice(start, nextEnd - start);
      list.splice(start, 0, ...next, ...moving);
      return true;
    }

    /** Swaps an SFC node with its previous/next sibling of the same kind. */
    function moveSfcNode(ast, sf, delta) {
      const sameKind = (b) =>
        sf.k === 'chart'
          ? b.type === 'Chart'
          : sf.k === 'step'
          ? b.type === 'Step'
          : sf.k === 'tr'
            ? b.type === 'Transition'
            : b.type === 'Action' || b.type === 'Scope';
      const from = sf.list.indexOf(sf.n);
      let to = from + delta;
      while (to >= 0 && to < sf.list.length && !sameKind(sf.list[to])) to += delta;
      if (to < 0 || to >= sf.list.length) return;
      edit.swap(sf.list, from, to);
      const order = q.sfcOrder(ast).indexOf(sf.n);
      ed.commit(ast);
      ed.sfc.pickOrder(order);
    }

    /** Swaps a BRANCH path with its neighbour inside the same group. */
    function moveBranch(ast, delta) {
      const br = q.findBranch(ast, sel.from, sel.to);
      if (!br) return ed.note('Only elements and branch paths can be moved');
      const target = br.k + delta;
      const paths = br.group.branches;
      if (target < 0 || target >= paths.length) return;
      edit.swap(paths, br.k, target);
      const groupIndex = q.flat(ast).indexOf(br.group);
      ed.commit(ast);
      try {
        const group = q.flat(IL.parse(els.src.value))[groupIndex];
        ed.selection.pickRange(group.branches[target].line, group.branches[target].endLine);
      } catch (e) {
        // Nothing to re-select.
      }
    }

    /** Swaps a ladder element with its neighbour in the same list. */
    function moveElement(ast, delta) {
      let at = null;
      q.rungsOf(ast).forEach((r) => {
        if (!at) at = q.find(r.body, (e) => e.line === sel.line);
      });
      if (!at) return;
      const el = at.list[at.i];
      if (!moveLadderUnit(at.list, at.i, delta)) return;
      const idx = q.flat(ast).indexOf(el);
      ed.commit(ast);
      try {
        ed.selection.pick(q.flat(IL.parse(els.src.value))[idx].line);
      } catch (e) {
        // Nothing to re-select.
      }
    }

    /** Swaps a CHART, DIAGRAM or LOOP with the previous/next block of the same kind. */
    function moveBlock(ast, block, delta) {
      const same = ast.items.filter((it) => it.type === block.type);
      const k = same.indexOf(block);
      const target = k + delta;
      if (target < 0 || target >= same.length) return;
      edit.swap(ast.items, ast.items.indexOf(block), ast.items.indexOf(same[target]));
      ed.commit(ast);
      const again = ed.tryParse();
      const moved = again && again.items.filter((it) => it.type === block.type)[target];
      if (moved) ed.selection.pick(moved.line);
    }

    function move(delta) {
      const ast = ed.parseOrNote();
      if (!ast) return;
      const block = sel.line ? q.blockAt(ast, sel.line) : null;
      if (block) return moveBlock(ast, block, delta);
      const selected = sel.line ? q.flat(ast).find((node) => node.line === sel.line) : null;
      if (selected && selected.type === 'Scope') {
        return ed.note('A SCOPE is attached to its function block and cannot be moved independently');
      }
      const sf = sel.line ? q.sfcAt(ast, sel.line) : null;
      if (sf && sf.k !== 'scope') return moveSfcNode(ast, sf, delta);
      if (sel.from) return moveBranch(ast, delta);
      moveElement(ast, delta);
    }

    function moveRung(delta) {
      const ast = ed.parseOrNote();
      if (!ast) return;
      const rungs = q.rungsOf(ast);
      const k = rungs.findIndex((r) => r.line === sel.rung);
      const target = k + delta;
      if (k < 0 || target < 0 || target >= rungs.length) return;
      edit.swap(ast.items, ast.items.indexOf(rungs[k]), ast.items.indexOf(rungs[target]));
      ed.commit(ast);
      const again = ed.tryParse();
      const moved = again && q.rungsOf(again)[target];
      if (moved) ed.selection.markRung(moved.line);
    }

    els.mvp.addEventListener('click', () => move(-1));
    els.mvn.addEventListener('click', () => move(1));
    els.rup.addEventListener('click', () => moveRung(-1));
    els.rdown.addEventListener('click', () => moveRung(1));
  }

  return { install };
});
