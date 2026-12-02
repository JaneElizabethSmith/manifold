/*
 * "Rename": renames the selected rung, step, function block instance or ladder element.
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
    (iec.commands = iec.commands || {}).rename = factory(
      root.IL,
      iec.validation,
      iec.astQuery,
      iec.astEdit,
    );
  }
})(typeof self !== 'undefined' ? self : this, function (IL, validation, q, edit) {
  'use strict';

  const { IDENT, REF, PIN_VALUE, MESSAGES } = validation;

  function install(ed) {
    const { els, sel } = ed;

    /** Renames the selected rung and keeps it selected. */
    function renameRung(name) {
      const ast = ed.parseOrNote();
      if (!ast) return;
      const rungs = q.rungsOf(ast);
      const k = rungs.findIndex((r) => r.line === sel.rung);
      if (k < 0) return;
      if (rungs.some((r, i) => i !== k && r.name === name)) {
        return ed.note('Another rung already has this name');
      }
      rungs[k].name = name;
      ed.commit(ast);
      reselectRung(k);
    }

    /** Selects the k-th rung again after a reprint. */
    function reselectRung(k) {
      const ast = ed.tryParse();
      const rung = ast && q.rungsOf(ast)[k];
      if (rung) ed.selection.markRung(rung.line);
    }

    /** Reports a problem. Returns true: the rename request was handled, nothing else should run. */
    function reject(message) {
      ed.note(message);
      return true;
    }

    function renameStep(ast, step, name, chart) {
      if (!IDENT.test(name)) return reject(MESSAGES.identOnly);
      if (q.stepsOf(ast, chart).some((s) => s !== step && s.name === name)) {
        return reject('A step with that name exists');
      }
      const chartIndex = q.chartsOf(ast).indexOf(chart);
      edit.renameStep(ast, step, name, chart);
      ed.write(ast);
      sel.line = 0;
      ed.update();
      const again = ed.tryParse();
      const sameChart = again && q.chartsOf(again)[chartIndex];
      const moved = sameChart && q.stepsOf(again, sameChart).filter((s) => s.name === name)[0];
      if (moved) ed.selection.pick(moved.line);
      return true;
    }

    /**
     * Renames a CHART, DIAGRAM or LOOP. Names are unique among the blocks of the same kind,
     * like rung names. A renamed diagram keeps its FBD layout.
     */
    function renameBlock(ast, block, name) {
      if (!IDENT.test(name)) return reject(MESSAGES.identOnly);
      const kind = block.type.toLowerCase();
      const same = ast.items.filter((it) => it.type === block.type);
      if (same.some((it) => it !== block && it.name === name)) {
        return reject(`A ${kind} with that name exists`);
      }
      const index = same.indexOf(block);
      if (block.type === 'Diagram' && ed.fbd && ed.fbd.getLayoutDocument) {
        const layout = ed.fbd.getLayoutDocument();
        if (layout && layout.diagrams && layout.diagrams[block.name]) {
          layout.diagrams[name] = layout.diagrams[block.name];
          delete layout.diagrams[block.name];
        }
      }
      block.name = name;
      ed.write(ast);
      sel.line = 0;
      ed.update();
      const again = ed.tryParse();
      const moved = again && again.items.filter((it) => it.type === block.type)[index];
      if (moved) ed.selection.pick(moved.line);
      return true;
    }

    function renameBlockCall(ast, call, name) {
      if (!IDENT.test(name)) return reject(MESSAGES.identOnly);
      const oldName = call.name || q.nameOf(call.s);
      if (name !== oldName && q.isDeclared(ast, name))
        return reject('That name is already declared');
      edit.renameAll(ast, oldName, name);
      if (ed.fbd && ed.fbd.renameLayoutBlock) ed.fbd.renameLayoutBlock(oldName, name);
      ed.write(ast);
      sel.line = 0;
      ed.update();
      const again = ed.tryParse();
      const moved = again && (q.callNamed(again, name) || q.instanceCall(again, name));
      if (moved) ed.selection.pick(moved.s.line);
      return true;
    }

    /**
     * Renames a step or an FBD block when one is selected. Returns true when it handled
     * the request (even if it only reported a problem), false when something else is selected.
     */
    function renameSelectedBlock(name) {
      const ast = ed.tryParse();
      if (!ast) return false;
      const sf = sel.line ? q.sfcAt(ast, sel.line) : null;
      if (sf && sf.k === 'step') return renameStep(ast, sf.n, name, sf.chart);
      const block = sel.line ? q.blockAt(ast, sel.line) : null;
      if (block) return renameBlock(ast, block, name);
      const ladderNode = sel.line
        ? q.flat(ast).find((node) => node.line === sel.line)
        : null;
      if (
        ladderNode &&
        ['FbCall', 'FunCall', 'Timer', 'Counter', 'Trigger', 'Bistable', 'Select'].includes(
          ladderNode.type,
        )
      ) {
        return renameBlockCall(ast, { s: ladderNode }, name);
      }
      const call = sel.line ? q.stmtAt(ast, sel.line) : null;
      if (!call || call.type !== 'FbCall') return false;
      return renameBlockCall(ast, call, name);
    }

    els.ren.addEventListener('click', () => {
      if (ed.mode && ed.mode.get() === 'hd') return; // the holon commands handle .hd files
      const name = els.rn.value.trim();
      const ast = ed.tryParse();
      const selected = ast && sel.line ? q.flat(ast).find((node) => node.line === sel.line) : null;
      const acceptsLiteral = selected && ['Math', 'Compare', 'Move'].includes(selected.type);
      if (!REF.test(name) && !(acceptsLiteral && PIN_VALUE.test(name)))
        return ed.note(MESSAGES.refOnly);
      if (renameSelectedBlock(name)) return;
      if (sel.rung) return renameRung(name);
      // A ladder element: rename it, and its declaration too when it is the only one with that name.
      ed.edit((el, ast) => {
        const old = q.nameOf(el);
        if (el.type === 'Not') return; // NOT has no name
        if (el.operand !== undefined) el.operand = name;
        else if (el.instance !== undefined) el.instance = name;
        else el.name = name;
        const decls = [];
        ast.items.forEach((it) => {
          if (it.type === 'VarBlock') it.vars.forEach((v) => v.name === old && decls.push(v));
        });
        if (el.instance !== undefined && decls.length === 1) decls[0].name = name;
      });
    });
  }

  return { install };
});
