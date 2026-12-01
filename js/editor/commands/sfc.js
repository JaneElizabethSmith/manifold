/*
 * Sequential function chart toolbar: steps, transitions, synchronising joins and actions.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../il.js'),
      require('../validation.js'),
      require('../ast-query.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).sfc = factory(root.IL, iec.validation, iec.astQuery);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, validation, q) {
  'use strict';

  const { IDENT, REF, TIME, MESSAGES, normalizeTime, conditionError } = validation;

  function install(ed) {
    const { els, sel } = ed;

    // The qualifier list: "N – NOW", "SD – STO DEL", ...
    IL.QUALIFIERS.forEach((d) => {
      const option = els.sq.ownerDocument.createElement('option');
      option.value = d.qual;
      option.textContent = `${d.abbr} \u2013 ${d.qual}`;
      option.title = d.name;
      els.sq.appendChild(option);
    });

    function selectedValues(select) {
      if (!select) return [];
      if (Array.isArray(select.selectedValues)) return select.selectedValues.slice();
      if (select.selectedOptions)
        return Array.from(select.selectedOptions).map((option) => option.value);
      if (select.options)
        return Array.from(select.options)
          .filter((option) => option.selected)
          .map((option) => option.value);
      return Array.isArray(select.value) ? select.value.slice() : [];
    }

    function setSelectedValues(select, values) {
      if (!select) return;
      const wanted = new Set(values || []);
      if (select.options) {
        Array.from(select.options).forEach((option) => {
          option.selected = wanted.has(option.value);
        });
      } else {
        select.selectedValues = Array.from(wanted);
      }
    }

    function fillMultiSelect(select, names, selected) {
      if (!select) return;
      select.innerHTML = names.map((name) => `<option value="${name}">${name}</option>`).join('');
      setSelectedValues(
        select,
        (selected || []).filter((name) => names.indexOf(name) >= 0),
      );
    }

    /** Keeps all SFC step selectors in sync with the steps in the program. */
    function fillSteps(ast) {
      const current = els.sto.value;
      const forkCurrent = selectedValues(els.sfcForkTargets);
      const joinSourcesCurrent = selectedValues(els.sfcJoinSources);
      const joinTargetsCurrent = selectedValues(els.sfcJoinTargets);
      // Transitions can only point at steps of their own chart.
      const names = q.stepsOf(ast, q.activeChart(ast, sel.line)).map((s) => s.name);
      els.sto.innerHTML = names.map((n) => `<option value="${n}">${n}</option>`).join('');
      if (names.indexOf(current) >= 0) els.sto.value = current;
      fillMultiSelect(els.sfcForkTargets, names, forkCurrent);
      fillMultiSelect(els.sfcJoinSources, names, joinSourcesCurrent);
      fillMultiSelect(els.sfcJoinTargets, names, joinTargetsCurrent);
    }

    /** Selects the i-th SFC node (see sfcOrder) of the reprinted text. */
    function pickOrder(i) {
      const ast = ed.tryParse();
      const node = ast && q.sfcOrder(ast)[i];
      if (node) ed.selection.pick(node.line);
    }

    /** Applies `fn(ast)`, then selects the node it added or changed. */
    function sfcEdit(fn) {
      let idx = -1;
      ed.rewrite((ast) => {
        const node = fn(ast);
        if (node === false) return false;
        idx = node ? q.sfcOrder(ast).indexOf(node) : -1;
      });
      if (idx >= 0) pickOrder(idx);
    }

    /** The selected SFC node, or null. */
    const selectedNode = (ast) => (sel.line ? q.sfcAt(ast, sel.line) : null);

    /** The chart the tools act on: the selected node's chart, else the last chart. */
    const currentChart = (ast) => q.activeChart(ast, sel.line);

    /** The step to which a selected step/transition/action belongs. */
    function selectedStep(sf) {
      if (!sf) return null;
      if (sf.k === 'step') return sf.n;
      if (sf.k === 'tr' || sf.k === 'act' || sf.k === 'scope') return sf.st || null;
      return null;
    }

    function validStepNames(ast, chart, names, minimum, label) {
      const all = new Set(q.stepsOf(ast, chart).map((step) => step.name));
      const unique = names.filter((name, index) => names.indexOf(name) === index);
      if (unique.length < minimum) {
        ed.note(`${label} needs at least ${minimum} ${minimum === 1 ? 'step' : 'steps'}`);
        return null;
      }
      const unknown = unique.find((name) => !all.has(name));
      if (unknown) {
        ed.note(`Unknown step in chart ${chart ? chart.name : ''}: ${unknown}`.replace('chart : ', 'chart: '));
        return null;
      }
      return unique;
    }

    // ---------- charts ----------

    /** Adds a new, empty chart after the selected chart (or at the end of the file). */
    function addChart() {
      let name = els.nm.value.trim();
      sfcEdit((ast) => {
        const charts = q.chartsOf(ast);
        const used = {};
        charts.forEach((c) => {
          used[c.name] = 1;
        });
        if (!name) {
          let n = charts.length + 1;
          while (used[`chart${n}`]) n++;
          name = `chart${n}`;
        }
        if (!IDENT.test(name)) {
          ed.note(MESSAGES.identOnly);
          return false;
        }
        if (used[name]) {
          ed.note('A chart with that name exists');
          return false;
        }
        const node = { type: 'Chart', name, body: [] };
        const sf = selectedNode(ast);
        ast.items.splice(sf ? ast.items.indexOf(sf.chart) + 1 : ast.items.length, 0, node);
        els.nm.value = '';
        return node;
      });
    }

    if (els.sfcAddChart) els.sfcAddChart.addEventListener('click', addChart);

    // ---------- steps ----------

    els.asb.addEventListener('click', () => {
      let name = els.nm.value.trim();
      sfcEdit((ast) => {
        // Steps live in a chart; the first step of an empty file creates one.
        let chart = currentChart(ast);
        if (!chart) {
          chart = { type: 'Chart', name: 'chart1', body: [] };
          ast.items.push(chart);
        }
        const steps = q.stepsOf(ast, chart);
        const used = {};
        steps.forEach((s) => {
          used[s.name] = 1;
        });
        if (!name) {
          let n = steps.length + 1;
          while (used[`step${n}`]) n++;
          name = `step${n}`;
        }
        if (!IDENT.test(name)) {
          ed.note(MESSAGES.identOnly);
          return false;
        }
        if (used[name]) {
          ed.note('A step with that name exists');
          return false;
        }
        const node = { type: 'Step', name, initial: !steps.length, body: [] };
        const sf = selectedNode(ast);
        const anchor = selectedStep(sf);
        chart.body.splice(anchor ? chart.body.indexOf(anchor) + 1 : chart.body.length, 0, node);
        els.nm.value = '';
        return node;
      });
    });

    els.sinit.addEventListener('click', () => {
      sfcEdit((ast) => {
        const sf = q.sfcAt(ast, sel.line);
        if (!sf || sf.k !== 'step') return false;
        q.stepsOf(ast, sf.chart).forEach((s) => {
          s.initial = s === sf.n;
        });
        return sf.n;
      });
    });

    // ---------- single and fork transitions ----------

    function insertTransition(ast, to) {
      const cond = els.sc.value.trim();
      const problem = conditionError(cond);
      if (problem) {
        ed.note(problem);
        return false;
      }
      const sf = selectedNode(ast);
      const step = selectedStep(sf);
      if (!step) {
        ed.note('Select a source step or one of its transitions/actions first');
        return false;
      }
      const targets = validStepNames(ast, sf.chart, to, 1, 'A transition');
      if (!targets) return false;
      if (targets.length > 1 && targets.some((name) => targets.indexOf(name) !== targets.lastIndexOf(name))) {
        ed.note('A transition cannot target the same step more than once');
        return false;
      }
      const tr = { type: 'Transition', to: targets, cond };
      const body = step.body;
      const at = sf.k === 'tr' && sf.st === step ? body.indexOf(sf.n) + 1 : body.length;
      body.splice(at, 0, tr);
      return tr;
    }

    els.atr.addEventListener('click', () => {
      const to = els.sto.value;
      if (!to) return ed.note('There is no target step yet');
      sfcEdit((ast) => insertTransition(ast, [to]));
    });

    els.sfcAddFork.addEventListener('click', () => {
      const to = selectedValues(els.sfcForkTargets);
      if (to.length < 2) return ed.note('A fork needs at least two destination steps');
      sfcEdit((ast) => insertTransition(ast, to));
    });

    els.utr.addEventListener('click', () => {
      const cond = els.sc.value.trim();
      const problem = conditionError(cond);
      if (problem) return ed.note(problem);
      sfcEdit((ast) => {
        const sf = q.sfcAt(ast, sel.line);
        if (!sf || sf.k !== 'tr') return false;
        const selectedTargets = selectedValues(els.sfcForkTargets);
        const singleTarget = els.sto.value;
        const multiChanged =
          selectedTargets.length > 1 ||
          (selectedTargets.length === 1 && selectedTargets[0] !== sf.n.to[0]);
        const requested = multiChanged
          ? selectedTargets
          : singleTarget && singleTarget !== sf.n.to[0]
            ? [singleTarget]
            : selectedTargets.length
              ? selectedTargets
              : sf.n.to;
        const targets = validStepNames(ast, sf.chart, requested, 1, 'A transition');
        if (!targets) return false;
        sf.n.cond = cond;
        sf.n.to = targets;
        return sf.n;
      });
    });

    // ---------- synchronising joins ----------

    els.sfcAddJoin.addEventListener('click', () => {
      const from = selectedValues(els.sfcJoinSources);
      const to = selectedValues(els.sfcJoinTargets);
      const cond = els.sc.value.trim();
      const problem = conditionError(cond);
      if (problem) return ed.note(problem);
      sfcEdit((ast) => {
        const chart = currentChart(ast);
        if (!chart) {
          ed.note('Add a chart and its steps first');
          return false;
        }
        const sources = validStepNames(ast, chart, from, 2, 'A synchronising join');
        if (!sources) return false;
        const targets = validStepNames(ast, chart, to, 1, 'A synchronising join target');
        if (!targets) return false;
        const node = { type: 'JoinTransition', from: sources, to: targets, cond };
        chart.body.push(node);
        return node;
      });
    });

    els.sfcUpdateJoin.addEventListener('click', () => {
      const cond = els.sc.value.trim();
      const problem = conditionError(cond);
      if (problem) return ed.note(problem);
      sfcEdit((ast) => {
        const sf = q.sfcAt(ast, sel.line);
        if (!sf || sf.k !== 'join') return false;
        const sources = validStepNames(ast, sf.chart, selectedValues(els.sfcJoinSources), 2, 'A synchronising join');
        if (!sources) return false;
        const targets = validStepNames(ast, sf.chart, selectedValues(els.sfcJoinTargets), 1, 'A synchronising join target');
        if (!targets) return false;
        sf.n.from = sources;
        sf.n.to = targets;
        sf.n.cond = cond;
        return sf.n;
      });
    });

    // ---------- actions ----------

    /** True when `value` is one IEC operand, as required after FOR target :=. */
    function validActionValue(target, value) {
      try {
        IL.parse(
          `CHART __check\nINITIAL STEP __action_value_check\nACTION NOW\nFOR ${target} := ${value};\nEND_ACTION;\nEND_STEP;\nEND_CHART;`,
        );
        return true;
      } catch (e) {
        return false;
      }
    }


    /** Build atomic `FOR` operations from the primary fields plus one extra operation per line. */
    function actionTargetsFromFields() {
      const primary = els.nm.value.trim();
      const primaryValue = els.sfcActionValue.value.trim();
      if (!REF.test(primary)) {
        ed.note('Type the first action target in the name field');
        return null;
      }
      const targets = [];
      const add = (target, value) => {
        if (!REF.test(target)) {
          ed.note(`Invalid action target: ${target || '(empty)'}`);
          return false;
        }
        if (targets.some((entry) => entry.target === target)) {
          ed.note(`Action target ${target} is listed more than once`);
          return false;
        }
        if (value && !validActionValue(target, value)) {
          ed.note(`Invalid assigned value for ${target}: enter one variable or literal after :=`);
          return false;
        }
        targets.push({ target, value: value || null });
        return true;
      };
      if (!add(primary, primaryValue)) return null;
      const extraText = els.sfcActionTargets.value.trim();
      const extras = extraText
        .split(/\r?\n/)
        .map((entry) => entry.trim())
        .filter(Boolean);
      for (const entry of extras) {
        const assignment = /^([\s\S]*?)\s*:=\s*([\s\S]+)$/.exec(entry);
        const target = (assignment ? assignment[1] : entry).trim();
        const value = assignment ? assignment[2].trim() : '';
        if (!add(target, value)) return null;
      }
      return targets;
    }

    /** The qualifier and time typed in the toolbar, or null when the time is wrong. */
    function actionFields() {
      const qual = els.sq.value;
      let time = null;
      const def = IL.QUALIFIERS.filter((x) => x.qual === qual)[0];
      if (def && def.timed) {
        time = normalizeTime(els.sc.value);
        if (!TIME.test(time)) {
          ed.note(`${qual} needs a time like T#5s in the field next to the name`);
          return null;
        }
      }
      return { qual, time };
    }

    els.aact.addEventListener('click', () => {
      const f = actionFields();
      if (!f) return;
      const targets = actionTargetsFromFields();
      if (!targets) return;
      sfcEdit((ast) => {
        let sf = selectedNode(ast);
        // A new action goes after the action that holds the selected SCOPE.
        if (sf && sf.k === 'scope') sf = { k: 'act', n: sf.action, st: sf.st, list: sf.st.body };
        if (!sf || sf.k === 'join' || sf.k === 'chart') return false;
        const act = { type: 'Action', qual: f.qual, time: f.time, targets };
        const body = sf.st.body;
        let at = 0;
        if (sf.k === 'act' && sf.list === body) at = body.indexOf(sf.n) + 1;
        else
          body.forEach((b, i) => {
            if (b.type !== 'Transition') at = i + 1;
          });
        body.splice(at, 0, act);
        els.nm.value = '';
        els.sfcActionValue.value = '';
        els.sfcActionTargets.value = '';
        return act;
      });
    });

    els.uact.addEventListener('click', () => {
      const f = actionFields();
      if (!f) return;
      const targets = actionTargetsFromFields();
      if (!targets) return;
      sfcEdit((ast) => {
        const sf = q.sfcAt(ast, sel.line);
        if (!sf || (sf.k !== 'act' && sf.k !== 'scope')) return false;
        // The qualifier belongs to the action; a selected SCOPE gets the new FOR lines itself.
        const action = sf.k === 'scope' ? sf.action : sf.n;
        action.qual = f.qual;
        action.time = f.time;
        sf.n.targets = targets;
        return sf.n;
      });
    });

    function syncMultiButtons() {
      const ast = ed.tryParse();
      const sf = ast && sel.line ? q.sfcAt(ast, sel.line) : null;
      const inStep = !!(sf && ['step', 'tr', 'act', 'scope'].includes(sf.k));
      if (els.sfcAddFork)
        els.sfcAddFork.disabled = !inStep || selectedValues(els.sfcForkTargets).length < 2;
      if (els.sfcAddJoin)
        els.sfcAddJoin.disabled =
          selectedValues(els.sfcJoinSources).length < 2 ||
          selectedValues(els.sfcJoinTargets).length < 1;
      if (els.sfcUpdateJoin) els.sfcUpdateJoin.disabled = !(sf && sf.k === 'join');
    }

    [els.sfcForkTargets, els.sfcJoinSources, els.sfcJoinTargets].forEach((select) => {
      select.addEventListener('change', syncMultiButtons);
    });

    return { fillSteps, pickOrder, selectedValues, setSelectedValues, syncMultiButtons };
  }

  return { install };
});
