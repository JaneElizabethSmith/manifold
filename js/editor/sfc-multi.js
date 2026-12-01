/*
 * Ctrl+click multi-selection of SFC steps, for the Fork and Sync tools of the floating toolbar.
 *
 *   Fork  the first selected step is the basis; every later one is a target of the fork
 *   Sync  every selected step but the last is a source; the last one is the target
 *
 * The order of the clicks matters. The tools ask for the transition condition and then use the
 * ordinary "Add fork" / "Add sync join" commands, so the edit is the one the tick-lists made.
 */
(function (root) {
  'use strict';

  /** The step picks that make a fork: { basis, targets } or an error message. */
  function forkPlan(steps) {
    if (steps.length < 3) return { error: 'Ctrl+click the basis step, then two or more target steps.' };
    return { basis: steps[0], targets: steps.slice(1) };
  }

  /** The step picks that make a synchronising join: { sources, target } or an error message. */
  function syncPlan(steps) {
    if (steps.length < 3) return { error: 'Ctrl+click two or more source steps, then the target step last.' };
    return { sources: steps.slice(0, -1), target: steps[steps.length - 1] };
  }

  function install(doc, ed) {
    const view = ed.els.view;
    const q = root.IEC.astQuery;
    let steps = []; // { name, line, chart } in the order they were picked

    const stepAt = (line) => {
      const ast = line ? ed.tryParse() : null;
      const sf = ast && q.sfcAt(ast, line);
      return sf && sf.k === 'step' ? { name: sf.n.name, line: sf.n.line, chart: sf.chart.name } : null;
    };

    function paint() {
      view.querySelectorAll('.multisel, .multisel-first').forEach((n) => n.classList.remove('multisel', 'multisel-first'));
      steps.forEach((s, i) => {
        view.querySelectorAll(`g[data-line="${s.line}"]`).forEach((g) => g.classList.add(i === 0 ? 'multisel-first' : 'multisel'));
      });
    }
    function clear() {
      steps = [];
      paint();
    }

    view.addEventListener(
      'click',
      (ev) => {
        if (ed.mode.get() !== 'sfc') return;
        if (!(ev.ctrlKey || ev.metaKey)) return clear();
        const g = ev.target.closest && ev.target.closest('g[data-line]');
        const info = g ? stepAt(Number(g.getAttribute('data-line'))) : null;
        if (!info) return;
        if (!steps.length) {
          // The step that is already selected counts as the first pick.
          const current = stepAt(ed.sel.line);
          if (!current || current.name === info.name) {
            steps = [info];
            return; // an ordinary selection of the first step goes on
          }
          steps = [current];
        }
        ev.stopPropagation();
        ev.preventDefault();
        const at = steps.findIndex((s) => s.name === info.name);
        if (at >= 0) steps.splice(at, 1);
        else if (info.chart !== steps[0].chart) return ed.note('Pick steps of one chart.');
        else steps.push(info);
        paint();
        ed.info(steps.length ? 'Picked: ' + steps.map((s) => s.name).join(' \u2192 ') : 'No steps picked.');
        if (ed.floating) ed.floating.refresh();
      },
      true,
    );
    doc.addEventListener('keydown', (ev) => ev.key === 'Escape' && clear());

    const baseUpdate = ed.update;
    ed.update = function () {
      steps = [];
      return baseUpdate.apply(this, arguments);
    };

    ed.sfcMulti = {
      count: () => steps.length,
      steps: () => steps.slice(),
      forkPlan: () => forkPlan(steps),
      syncPlan: () => syncPlan(steps),
      clear,
    };
    return ed.sfcMulti;
  }

  const api = { install, forkPlan, syncPlan };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.IEC = root.IEC || {}).sfcMulti = api;
})(typeof self !== 'undefined' ? self : this);
