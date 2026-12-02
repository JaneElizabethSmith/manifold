/*
 * "Delete selected": removes the selected rung, element, branch path, FBD statement
 * or SFC node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../il.js'),
      require('../ast-query.js'),
      require('../ast-edit.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).remove = factory(root.IL, iec.astQuery, iec.astEdit);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, q, edit) {
  'use strict';

  function install(ed) {
    const { els, sel } = ed;

    els.del.addEventListener('click', () => {
      if (ed.mode && (ed.mode.get() === 'hd' || ed.mode.get() === 'proj')) return; // the holon and project commands handle those files
      try {
        // A selected ladder pin network (pin circle, continuation square or SCOPE line) is deleted as a whole.
        if (sel.pin && sel.pin.net) {
          ed.fbd.clearNetwork();
          return;
        }
        const ast = IL.parse(els.src.value);
        const line = sel.line;

        // A selected rail of alternative transitions removes all the transitions it joins.
        if (sel.rail && sel.rail.length) {
          const removed = sel.rail.filter((n) => edit.removeSfcNode(ast, n));
          if (removed.length) {
            ed.write(ast);
            sel.clear();
          }
          ed.update();
          return;
        }

        // A CHART, DIAGRAM or LOOP selected by its label goes with everything in it.
        const block = line ? q.blockAt(ast, line) : null;
        if (block) {
          ast.items.splice(ast.items.indexOf(block), 1);
          ed.write(ast);
          sel.line = 0;
          ed.update();
          return;
        }

        // A selected output stub (pin => variable) removes just that output from its call.
        if (
          line &&
          sel.output &&
          (edit.removeFbdOutput(ast, line, sel.output.pin, sel.output.target) ||
            edit.removeLadderOutput(ast, line, sel.output.pin, sel.output.target))
        ) {
          ed.write(ast);
          sel.line = 0;
          sel.output = null;
          ed.update();
          return;
        }

        // A selected input argument (pin := value) removes just that argument from its call.
        if (
          line &&
          sel.input &&
          (edit.removeFbdInput(ast, line, sel.input.pin) ||
            edit.removeLadderInput(ast, line, sel.input.pin))
        ) {
          ed.write(ast);
          sel.line = 0;
          sel.input = null;
          ed.update();
          return;
        }

        if (
          line &&
          ed.floating &&
          typeof ed.floating.chooseStepDelete === 'function' &&
          q.sfcAt(ast, line) &&
          q.sfcAt(ast, line).k === 'step' &&
          ed.floating.chooseStepDelete(line, (choice) => {
            const latest = IL.parse(els.src.value);
            const ok =
              choice === 'local'
                ? edit.removeSfcStepLocally(latest, line)
                : edit.removeSfcNode(latest, line);
            if (!ok) return;
            ed.write(latest);
            sel.line = 0;
            ed.update();
          })
        ) {
          return;
        }

        if (line && (edit.removeSfcNode(ast, line) || edit.removeFbdStatement(ast, line))) {
          ed.write(ast);
          sel.line = 0;
          ed.update();
          return;
        }

        if (sel.rung) {
          const at = ast.items.findIndex((it) => it.type === 'Rung' && it.line === sel.rung);
          if (at >= 0) {
            ast.items.splice(at, 1);
            ed.write(ast);
            sel.rung = 0;
            ed.update();
          }
          return;
        }

        // Ladder: a branch path / fan side path (a line range) or a single element.
        let done = false;
        q.rungsOf(ast).forEach((rung) => {
          if (done) return;
          done = sel.from
            ? edit.removeRange(rung.body, sel.from, sel.to)
            : edit.removeLine(rung.body, line);
        });
        if (done) {
          ed.write(ast);
          sel.line = 0;
          ed.update();
        }
      } catch (e) {
        ed.update();
      }
    });
  }

  return { install };
});
