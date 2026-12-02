/*
 * Sequential function chart toolbar: steps, transitions, synchronising joins and actions.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../il.js'),
      require('../validation.js'),
      require('../ast-query.js'),
      require('../ast-edit.js'),
      require('../dialog.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).sfc = factory(
      root.IL,
      iec.validation,
      iec.astQuery,
      iec.astEdit,
      iec.dialog,
    );
  }
})(typeof self !== 'undefined' ? self : this, function (IL, validation, q, edit, dialogUi) {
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

    /** Whether this qualifier needs a duration after it. */
    function qualifierTimed(qual) {
      const def = IL.QUALIFIERS.find((item) => item.qual === qual);
      return !!(def && def.timed);
    }

    /** Change only the qualifier/time of the selected action or SCOPE box. */
    function setActionQualifier(qual, box, time) {
      if (!qual) return false;
      const timed = qualifierTimed(qual);
      const value = timed ? normalizeTime(time || '') : null;
      if (timed && !TIME.test(value)) {
        ed.note(`${qual} needs a time like T#5s`);
        return false;
      }
      els.sq.value = qual;
      if (timed) els.sc.value = value;
      sfcEdit((ast) => {
        if (box && box.actionLine) {
          const moved = edit.setSfcActionBoxQualifier(
            ast,
            box.actionLine,
            box.scopeLine || 0,
            qual,
            value,
          );
          if (moved) return moved;
        }
        const sf = q.sfcAt(ast, sel.line);
        if (!sf || (sf.k !== 'act' && sf.k !== 'scope')) return false;
        const action = sf.k === 'scope' ? sf.action : sf.n;
        action.qual = qual;
        action.time = value;
        return sf.n;
      });
      return true;
    }

    /** Change only the duration beside a timed qualifier, leaving its qualifier and targets. */
    function setActionTime(box, time) {
      const value = normalizeTime(time || '');
      if (!TIME.test(value)) {
        ed.note('Enter a duration like T#5s');
        return false;
      }
      const ast = ed.tryParse();
      const sf = ast
        ? box && box.actionLine
          ? q.sfcAt(ast, box.actionLine)
          : sel.line
            ? q.sfcAt(ast, sel.line)
            : null
        : null;
      if (!sf || (sf.k !== 'act' && sf.k !== 'scope')) return false;
      const action = sf.k === 'scope' ? sf.action : sf.n;
      if (!qualifierTimed(action.qual)) return false;
      const target =
        box && box.actionLine
          ? box
          : sf.k === 'scope'
            ? { actionLine: action.line, scopeLine: sf.n.line }
            : { actionLine: action.line, scopeLine: 0 };
      return setActionQualifier(action.qual, target, value);
    }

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

    /** The small form that defines the step and transition being inserted at an SFC node. */
    function openStepNodeDialog(nodeEl, info) {
      const doc = els.view && els.view.ownerDocument;
      if (!dialogUi || !doc) return false;
      const ast = ed.tryParse();
      const sf = ast && q.sfcAt(ast, info.line);
      const chart = sf && sf.chart;
      if (!chart) return false;
      const steps = q.stepsOf(ast, chart);
      const used = new Set(steps.map((step) => step.name));
      let suggestion = `step${steps.length + 1}`;
      for (let n = steps.length + 1; used.has(suggestion); n++) suggestion = `step${n}`;
      const descriptions = {
        'before-step': `Insert a new initial step before ${info.target || 'this step'}.`,
        'after-step': `Insert a new step after ${info.source || 'this step'}.`,
        'transition-source': 'Insert a step before this transition. The new transition takes the condition below.',
        'transition-target': 'Insert a step after this transition. The new transition takes the condition below.',
        'transition-after': 'Insert a step just after this fork; the original branches stay behind it.',
        'join-source': 'Insert a step before the join. The new transition takes the condition below.',
        'join-after': 'Insert a step after the join; the original targets stay behind it.',
        'join-target': 'Insert a step after the join. The new transition takes the condition below.',
      };
      return dialogUi
        .open(doc, {
          anchor: nodeEl,
          title: 'Add step and transition',
          subtitle: descriptions[info.kind] || 'Insert a step and transition at this connection.',
          badge: 'STEP',
          tone: 'input',
          confirmLabel: 'Add step',
          fields: [
            {
              id: 'name',
              label: 'Step name',
              value: suggestion,
              placeholder: 'step_name',
              help: 'Letters, digits and _ only. Must be unique in this chart.',
              validate: (value) => {
                const latest = ed.tryParse() || ast;
                if (!IDENT.test(value)) return MESSAGES.identOnly;
                const latestSf = q.sfcAt(latest, info.line);
                const latestChart = latestSf && latestSf.chart;
                if (latestChart && q.stepsOf(latest, latestChart).some((step) => step.name === value))
                  return 'That step name is already used in this chart';
                return '';
              },
            },
            {
              id: 'condition',
              label: 'Transition condition',
              value: 'TRUE',
              placeholder: 'e.g. start_button',
              help: 'The expression after WHEN. The existing transition keeps its own condition.',
              validate: (value) => conditionError(value) || '',
            },
          ],
        })
        .then((values) => {
          if (!values) return false;
          sfcEdit((next) => {
            const placed = edit.insertSfcStepAtNode(
              next,
              info,
              values.name.trim(),
              values.condition.trim(),
            );
            if (!placed) {
              ed.note('That connection node is gone. Select another node.');
              return false;
            }
            return placed;
          });
          return true;
        });
    }

    // Double-click a connection node to define the step and transition that will be inserted there.
    if (els.view && typeof els.view.addEventListener === 'function') {
      els.view.addEventListener('dblclick', (ev) => {
        if (ed.mode.get() !== 'sfc') return;
        const node = ev.target.closest && ev.target.closest('.sfc-node');
        if (!node) return;
        ev.preventDefault();
        const info = {
          kind: node.getAttribute('data-sfc-node'),
          line: Number(node.getAttribute('data-sfc-line')),
          source: node.getAttribute('data-sfc-source') || undefined,
          target: node.getAttribute('data-sfc-target') || undefined,
        };
        if (!info.kind || !info.line) return;
        openStepNodeDialog(node, info);
      });
    }

    // Drag a parallel branch sideways to trade places with its sibling. The branch elements
    // carry data-sfc-branch from the renderer; all of them follow the pointer together.
    let branchDrag = null;
    let swallowBranchClick = false;
    const branchSelector = (key) => `[data-sfc-branch="${key}"]`;
    const branchElements = (key) =>
      els.view && els.view.querySelectorAll
        ? Array.from(els.view.querySelectorAll(branchSelector(key)))
        : [];
    const branchCenters = () => {
      const centers = new Map();
      if (!els.view || !els.view.querySelectorAll) return centers;
      els.view.querySelectorAll('.sfc-step[data-sfc-branch]').forEach((el) => {
        const key = el.getAttribute('data-sfc-branch');
        const rect = el.getBoundingClientRect();
        const entry = centers.get(key) || {
          x: 0,
          n: 0,
          index: Number(el.getAttribute('data-sfc-branch-index')) || 0,
          sourceKind: el.getAttribute('data-sfc-source-kind') || 'transition',
          sourceLine: Number(el.getAttribute('data-sfc-source-line')) || 0,
        };
        entry.x += rect.left + rect.width / 2;
        entry.n++;
        centers.set(key, entry);
      });
      centers.forEach((entry) => (entry.x /= entry.n));
      return centers;
    };
    const moveBranch = (key, dx, shifting) => {
      branchElements(key).forEach((el) => {
        el.classList.toggle('sfc-branch-shifting', !!shifting);
        el.style.transform = `translateX(${dx}px)`;
      });
    };
    const resetBranch = (key) => {
      branchElements(key).forEach((el) => {
        el.classList.remove('sfc-branch-shifting', 'sfc-branch-dragging');
        el.style.transform = '';
      });
    };
    const resetAllBranches = () => {
      if (!els.view || !els.view.querySelectorAll) return;
      const keys = new Set();
      els.view.querySelectorAll('[data-sfc-branch]').forEach((el) => keys.add(el.getAttribute('data-sfc-branch')));
      keys.forEach(resetBranch);
    };
    const onBranchMove = (ev) => {
      if (!branchDrag) return;
      const rawDx = ev.clientX - branchDrag.startX;
      const dx = Math.max(branchDrag.minDx, Math.min(branchDrag.maxDx, rawDx));
      if (!branchDrag.active) {
        if (Math.abs(dx) < 6) return;
        branchDrag.active = true;
        swallowBranchClick = true;
        ev.preventDefault();
      }
      const centers = branchDrag.centers;
      const source = centers.get(branchDrag.key);
      if (!source) return;
      let targetKey = branchDrag.key;
      let target = null;
      let nearest = Infinity;
      centers.forEach((entry, key) => {
        if (key === branchDrag.key) return;
        if (
          entry.sourceKind !== branchDrag.sourceKind ||
          entry.sourceLine !== branchDrag.sourceLine
        )
          return;
        const distance = Math.abs(entry.x - (source.x + dx));
        if (distance < nearest) {
          nearest = distance;
          targetKey = key;
          target = entry;
        }
      });
      if (target && Math.abs(dx) <= Math.abs(target.x - source.x) / 2) {
        targetKey = branchDrag.key;
        target = null;
      }
      branchDrag.targetKey = targetKey;
      branchDrag.target = target;
      moveBranch(branchDrag.key, dx, false);
      branchElements(branchDrag.key).forEach((el) => el.classList.add('sfc-branch-dragging'));
      centers.forEach((entry, key) => {
        if (key === branchDrag.key) return;
        if (targetKey === key) moveBranch(key, source.x - entry.x, true);
        else moveBranch(key, 0, true);
      });
    };
    const finishBranchMove = (commit) => {
      const drag = branchDrag;
      branchDrag = null;
      if (!drag) return;
      els.view.ownerDocument.removeEventListener('pointermove', onBranchMove);
      els.view.ownerDocument.removeEventListener('pointerup', onBranchUp);
      els.view.ownerDocument.removeEventListener('pointercancel', onBranchCancel);
      if (!drag.active) {
        resetAllBranches();
        return;
      }
      // If the browser does not send the click that ends the drag, do not swallow a later one.
      setTimeout(() => (swallowBranchClick = false), 350);
      const source = drag.centers.get(drag.key);
      const target = drag.target;
      if (commit && target && drag.targetKey !== drag.key) {
        const index = target.index;
        // Like a declaration-file card, the sibling is already in its new slot. Only the
        // dragged branch has to settle the last few pixels into the target column.
        moveBranch(drag.targetKey, source.x - target.x, false);
        branchElements(drag.targetKey).forEach((el) => {
          el.classList.remove('sfc-branch-shifting', 'sfc-branch-dragging');
        });
        branchElements(drag.key).forEach((el) => {
          el.classList.remove('sfc-branch-dragging');
          el.classList.add('sfc-branch-settling');
          el.style.transform = `translateX(${target.x - source.x}px)`;
        });
        setTimeout(() => {
          const changed = ed.rewrite((ast) =>
            edit.swapSfcBranches(
              ast,
              drag.sourceLine,
              drag.sourceKind,
              drag.joinLine,
              drag.index,
              index,
            ),
          );
          if (!changed) resetAllBranches();
        }, 110);
        return;
      }
      moveBranch(drag.key, 0, true);
      drag.centers.forEach((entry, key) => {
        if (key !== drag.key) moveBranch(key, 0, true);
      });
      setTimeout(resetAllBranches, 110);
    };
    function onBranchUp() {
      finishBranchMove(true);
    }
    function onBranchCancel() {
      finishBranchMove(false);
    }
    if (els.view && typeof els.view.addEventListener === 'function') {
      els.view.addEventListener('pointerdown', (ev) => {
        if (ed.mode.get() !== 'sfc' || ev.button > 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
        const branchEl = ev.target.closest && ev.target.closest('[data-sfc-branch]');
        if (!branchEl) return;
        const key = branchEl.getAttribute('data-sfc-branch');
        const sourceKind = branchEl.getAttribute('data-sfc-source-kind') || 'transition';
        const sourceLine = Number(branchEl.getAttribute('data-sfc-source-line'));
        const joinLine = Number(branchEl.getAttribute('data-sfc-join-line')) || 0;
        if (!key || !sourceLine) return;
        const centers = branchCenters();
        const source = centers.get(key);
        if (!source || centers.size < 2) return;
        const svg = els.view.querySelector && els.view.querySelector('svg');
        const graph =
          svg && typeof svg.getBoundingClientRect === 'function'
            ? svg.getBoundingClientRect()
            : null;
        const viewRect =
          typeof els.view.getBoundingClientRect === 'function'
            ? els.view.getBoundingClientRect()
            : null;
        const box = branchElements(key).reduce(
          (all, el) => {
            const rect = el.getBoundingClientRect();
            if (!all) return { left: rect.left, right: rect.right };
            return {
              left: Math.min(all.left, rect.left),
              right: Math.max(all.right, rect.right),
            };
          },
          null,
        );
        let minDx = -Infinity;
        let maxDx = Infinity;
        if (box) {
          const leftEdge = Math.max(graph ? graph.left : -Infinity, viewRect ? viewRect.left : -Infinity);
          const rightEdge = Math.min(graph ? graph.right : Infinity, viewRect ? viewRect.right : Infinity);
          if (Number.isFinite(leftEdge)) minDx = leftEdge - box.left + 6;
          if (Number.isFinite(rightEdge)) maxDx = rightEdge - box.right - 6;
          if (maxDx < minDx) minDx = maxDx = 0;
        }
        // Stop the browser from starting a text selection on the SVG labels while dragging.
        ev.preventDefault();
        branchDrag = {
          key,
          index: source.index,
          sourceKind,
          sourceLine,
          joinLine,
          startX: ev.clientX,
          startY: ev.clientY,
          active: false,
          centers,
          minDx,
          maxDx,
          targetKey: key,
          target: null,
        };
        const doc = els.view.ownerDocument;
        doc.addEventListener('pointermove', onBranchMove);
        doc.addEventListener('pointerup', onBranchUp);
        doc.addEventListener('pointercancel', onBranchCancel);
      });
      els.view.addEventListener(
        'click',
        (ev) => {
          if (!swallowBranchClick) return;
          swallowBranchClick = false;
          ev.preventDefault();
          ev.stopPropagation();
        },
        true,
      );
    }

    // Shift-drag one step vertically onto another to exchange their names and actions while
    // leaving the transition skeleton in place.
    let stepDrag = null;
    const stepElements = (line) =>
      els.view && els.view.querySelectorAll
        ? Array.from(els.view.querySelectorAll(`[data-sfc-step-line="${line}"]`))
        : [];
    const stepCenters = () => {
      if (!els.view || !els.view.querySelectorAll) return [];
      return Array.from(els.view.querySelectorAll('.sfc-step[data-sfc-step-line]')).map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          line: Number(el.getAttribute('data-sfc-step-line')),
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      });
    };
    const moveStep = (line, dx, dy, shifting) => {
      stepElements(line).forEach((el) => {
        el.classList.toggle('sfc-step-shifting', !!shifting);
        el.style.transform = `translate(${dx}px, ${dy}px)`;
      });
    };
    const resetSteps = () => {
      if (!els.view || !els.view.querySelectorAll) return;
      const lines = new Set();
      els.view.querySelectorAll('[data-sfc-step-line]').forEach((el) => lines.add(el.getAttribute('data-sfc-step-line')));
      lines.forEach((line) => {
        stepElements(line).forEach((el) => {
          el.classList.remove('sfc-step-shifting', 'sfc-step-dragging', 'sfc-step-settling');
          el.style.transform = '';
        });
      });
    };
    const onStepMove = (ev) => {
      if (!stepDrag) return;
      const rawDx = ev.clientX - stepDrag.startX;
      const rawDy = ev.clientY - stepDrag.startY;
      const dx = Math.max(stepDrag.minDx, Math.min(stepDrag.maxDx, rawDx));
      const dy = Math.max(stepDrag.minDy, Math.min(stepDrag.maxDy, rawDy));
      if (!stepDrag.active) {
        if (Math.hypot(dx, dy) < 6) return;
        stepDrag.active = true;
        swallowBranchClick = true;
        ev.preventDefault();
      }
      const source = stepDrag.source;
      let target = null;
      let nearest = Infinity;
      stepDrag.centers.forEach((entry) => {
        if (entry.line === stepDrag.line) return;
        if (!ed.crossDragEnabled && entry.chart !== stepDrag.chartName) return;
        const distance = Math.hypot(entry.x - (source.x + dx), entry.y - (source.y + dy));
        if (distance < nearest) {
          nearest = distance;
          target = entry;
        }
      });
      if (
        target &&
        Math.hypot(dx, dy) <= Math.hypot(target.x - source.x, target.y - source.y) / 2
      )
        target = null;
      stepDrag.targetLine = target ? target.line : stepDrag.line;
      stepDrag.target = target;
      moveStep(stepDrag.line, dx, dy, false);
      stepElements(stepDrag.line).forEach((el) => el.classList.add('sfc-step-dragging'));
      stepDrag.centers.forEach((entry) => {
        if (entry.line === stepDrag.line) return;
        if (target && entry.line === target.line)
          moveStep(entry.line, source.x - entry.x, source.y - entry.y, true);
        else moveStep(entry.line, 0, 0, true);
      });
    };
    const finishStepMove = (commit) => {
      const drag = stepDrag;
      stepDrag = null;
      if (!drag) return;
      els.view.ownerDocument.removeEventListener('pointermove', onStepMove);
      els.view.ownerDocument.removeEventListener('pointerup', onStepUp);
      els.view.ownerDocument.removeEventListener('pointercancel', onStepCancel);
      if (!drag.active) {
        resetSteps();
        return;
      }
      setTimeout(() => (swallowBranchClick = false), 350);
      const source = drag.source;
      const target = drag.target;
      if (commit && target && drag.targetLine !== drag.line) {
        moveStep(drag.targetLine, source.x - target.x, source.y - target.y, false);
        stepElements(drag.targetLine).forEach((el) => {
          el.classList.remove('sfc-step-shifting', 'sfc-step-dragging');
        });
        stepElements(drag.line).forEach((el) => {
          el.classList.remove('sfc-step-dragging');
          el.classList.add('sfc-step-settling');
          el.style.transform = `translate(${target.x - source.x}px, ${target.y - source.y}px)`;
        });
        setTimeout(() => {
          const changed = ed.rewrite((ast) =>
            edit.swapSfcStepContents(ast, drag.line, drag.targetLine, !!ed.crossDragEnabled),
          );
          if (!changed) resetSteps();
        }, 110);
        return;
      }
      moveStep(drag.line, 0, 0, true);
      drag.centers.forEach((entry) => {
        if (entry.line !== drag.line) moveStep(entry.line, 0, 0, true);
      });
      setTimeout(resetSteps, 110);
    };
    function onStepUp() {
      finishStepMove(true);
    }
    function onStepCancel() {
      finishStepMove(false);
    }
    if (els.view && typeof els.view.addEventListener === 'function') {
      els.view.addEventListener('pointerdown', (ev) => {
        if (ed.mode.get() !== 'sfc' || ev.button > 0 || !ev.shiftKey || ev.ctrlKey || ev.metaKey)
          return;
        if (ev.target.closest && ev.target.closest('[data-sfc-action-line]')) return;
        const el = ev.target.closest && ev.target.closest('[data-sfc-step-line]');
        if (!el || !el.classList.contains('sfc-step')) return;
        const line = Number(el.getAttribute('data-sfc-step-line'));
        const stepEl = els.view.querySelector(`.sfc-step[data-sfc-step-line="${line}"]`);
        if (!line || !stepEl) return;
        const sourceRect = stepEl.getBoundingClientRect();
        const centers = stepCenters();
        if (centers.length < 2) return;
        const ast = ed.tryParse();
        const chartOf = (n) => {
          const sf = ast && q.sfcAt(ast, n);
          return sf && sf.chart ? sf.chart.name : '';
        };
        const chartName = chartOf(line);
        centers.forEach((entry) => (entry.chart = chartOf(entry.line)));
        const elements = stepElements(line);
        const box = elements.reduce(
          (all, item) => {
            const rect = item.getBoundingClientRect();
            if (!all)
              return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
            return {
              left: Math.min(all.left, rect.left),
              right: Math.max(all.right, rect.right),
              top: Math.min(all.top, rect.top),
              bottom: Math.max(all.bottom, rect.bottom),
            };
          },
          null,
        );
        const svg = els.view.querySelector('svg');
        const graph =
          svg && typeof svg.getBoundingClientRect === 'function'
            ? svg.getBoundingClientRect()
            : null;
        const viewRect =
          typeof els.view.getBoundingClientRect === 'function'
            ? els.view.getBoundingClientRect()
            : null;
        let minDx = -Infinity;
        let maxDx = Infinity;
        let minDy = -Infinity;
        let maxDy = Infinity;
        if (box) {
          const leftEdge = Math.max(graph ? graph.left : -Infinity, viewRect ? viewRect.left : -Infinity);
          const rightEdge = Math.min(graph ? graph.right : Infinity, viewRect ? viewRect.right : Infinity);
          const topEdge = Math.max(graph ? graph.top : -Infinity, viewRect ? viewRect.top : -Infinity);
          const bottomEdge = Math.min(graph ? graph.bottom : Infinity, viewRect ? viewRect.bottom : Infinity);
          if (Number.isFinite(leftEdge)) minDx = leftEdge - box.left + 6;
          if (Number.isFinite(rightEdge)) maxDx = rightEdge - box.right - 6;
          if (Number.isFinite(topEdge)) minDy = topEdge - box.top + 6;
          if (Number.isFinite(bottomEdge)) maxDy = bottomEdge - box.bottom - 6;
          if (maxDx < minDx) minDx = maxDx = 0;
          if (maxDy < minDy) minDy = maxDy = 0;
        }
        ev.preventDefault();
        stepDrag = {
          line,
          startX: ev.clientX,
          startY: ev.clientY,
          active: false,
          centers,
          chartName,
          source: {
            x: sourceRect.left + sourceRect.width / 2,
            y: sourceRect.top + sourceRect.height / 2,
          },
          targetLine: line,
          target: null,
          minDx,
          maxDx,
          minDy,
          maxDy,
        };
        const doc = els.view.ownerDocument;
        doc.addEventListener('pointermove', onStepMove);
        doc.addEventListener('pointerup', onStepUp);
        doc.addEventListener('pointercancel', onStepCancel);
      });
    }

    // Shift-drag an action box onto another step to move that action there.
    let actionDrag = null;
    const actionElements = (boxKey) =>
      els.view && els.view.querySelectorAll
        ? Array.from(els.view.querySelectorAll(`[data-sfc-action-box="${boxKey}"]`))
        : [];
    const moveAction = (boxKey, dx, dy, shifting) => {
      actionElements(boxKey).forEach((el) => {
        el.classList.toggle('sfc-action-shifting', !!shifting);
        el.style.transform = `translate(${dx}px, ${dy}px)`;
      });
    };
    const resetActions = () => {
      if (!els.view || !els.view.querySelectorAll) return;
      els.view.querySelectorAll('[data-sfc-action-box]').forEach((el) => {
        el.classList.remove('sfc-action-shifting', 'sfc-action-dragging', 'sfc-action-settling');
        el.style.transform = '';
      });
      els.view.querySelectorAll('.sfc-action-drop-target').forEach((el) => {
        el.classList.remove('sfc-action-drop-target');
      });
    };
    const onActionMove = (ev) => {
      if (!actionDrag) return;
      const rawDx = ev.clientX - actionDrag.startX;
      const rawDy = ev.clientY - actionDrag.startY;
      const dx = Math.max(actionDrag.minDx, Math.min(actionDrag.maxDx, rawDx));
      const dy = Math.max(actionDrag.minDy, Math.min(actionDrag.maxDy, rawDy));
      if (!actionDrag.active) {
        if (Math.hypot(dx, dy) < 6) return;
        actionDrag.active = true;
        swallowBranchClick = true;
        ev.preventDefault();
      }
      const source = actionDrag.source;
      let target = null;
      let nearest = Infinity;
      actionDrag.centers.forEach((entry) => {
        if (entry.line === actionDrag.stepLine) return;
        if (!ed.crossDragEnabled && entry.chart !== actionDrag.chartName) return;
        const distance = Math.hypot(entry.x - (source.x + dx), entry.y - (source.y + dy));
        if (distance < nearest) {
          nearest = distance;
          target = entry;
        }
      });
      if (
        target &&
        Math.hypot(dx, dy) <= Math.hypot(target.x - source.x, target.y - source.y) / 2
      )
        target = null;
      actionDrag.targetLine = target ? target.line : 0;
      actionDrag.target = target;
      moveAction(actionDrag.boxKey, dx, dy, false);
      actionElements(actionDrag.boxKey).forEach((el) =>
        el.classList.add('sfc-action-dragging'),
      );
      els.view.querySelectorAll('.sfc-action-drop-target').forEach((el) => {
        el.classList.remove('sfc-action-drop-target');
      });
      if (target) {
        const stepEl = els.view.querySelector(`.sfc-step[data-sfc-step-line="${target.line}"]`);
        if (stepEl) stepEl.classList.add('sfc-action-drop-target');
      }
    };
    const finishActionMove = (commit) => {
      const drag = actionDrag;
      actionDrag = null;
      if (!drag) return;
      els.view.ownerDocument.removeEventListener('pointermove', onActionMove);
      els.view.ownerDocument.removeEventListener('pointerup', onActionUp);
      els.view.ownerDocument.removeEventListener('pointercancel', onActionCancel);
      if (!drag.active) {
        resetActions();
        return;
      }
      setTimeout(() => (swallowBranchClick = false), 350);
      const target = drag.target;
      if (commit && target && drag.targetLine) {
        const stepEl = els.view.querySelector(`.sfc-step[data-sfc-step-line="${drag.targetLine}"]`);
        const rect = stepEl ? stepEl.getBoundingClientRect() : null;
        const existing = Array.from(
          els.view.querySelectorAll(
            `[data-sfc-action-box][data-sfc-step-line="${drag.targetLine}"]`,
          ),
        );
        const left = existing.length
          ? Math.min(...existing.map((el) => el.getBoundingClientRect().left))
          : rect
            ? rect.right + 7
            : drag.box.left;
        let top = rect ? rect.top + 5 : drag.box.top;
        if (existing.length) {
          top = Math.max(...existing.map((el) => el.getBoundingClientRect().bottom)) + 4;
        }
        actionElements(drag.boxKey).forEach((el) => {
          el.classList.remove('sfc-action-dragging');
          el.classList.add('sfc-action-settling');
          el.style.transform = `translate(${left - drag.box.left}px, ${top - drag.box.top}px)`;
        });
        setTimeout(() => {
          const changed = ed.rewrite((ast) =>
            edit.moveSfcActionBoxToStep(ast, drag.actionLine, drag.scopeLine, drag.targetLine, !!ed.crossDragEnabled),
          );
          if (!changed) resetActions();
        }, 110);
        return;
      }
      moveAction(drag.boxKey, 0, 0, true);
      setTimeout(resetActions, 110);
    };
    function onActionUp() {
      finishActionMove(true);
    }
    function onActionCancel() {
      finishActionMove(false);
    }
    if (els.view && typeof els.view.addEventListener === 'function') {
      els.view.addEventListener('pointerdown', (ev) => {
        if (ed.mode.get() !== 'sfc' || ev.button > 0 || !ev.shiftKey || ev.ctrlKey || ev.metaKey)
          return;
        const el = ev.target.closest && ev.target.closest('[data-sfc-action-box]');
        if (!el) return;
        const boxKey = el.getAttribute('data-sfc-action-box');
        const actionLine = Number(el.getAttribute('data-sfc-action-line'));
        const scopeLine = Number(el.getAttribute('data-sfc-action-scope')) || 0;
        const stepLine = Number(el.getAttribute('data-sfc-step-line'));
        const sourceEl = els.view.querySelector(`[data-sfc-action-box="${boxKey}"]`);
        if (!boxKey || !actionLine || !stepLine || !sourceEl) return;
        const centers = stepCenters();
        if (centers.length < 2) return;
        const ast = ed.tryParse();
        const chartOf = (n) => {
          const sf = ast && q.sfcAt(ast, n);
          return sf && sf.chart ? sf.chart.name : '';
        };
        const chartName = chartOf(stepLine);
        centers.forEach((entry) => (entry.chart = chartOf(entry.line)));
        const box = actionElements(boxKey).reduce(
          (all, item) => {
            const rect = item.getBoundingClientRect();
            if (!all)
              return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
            return {
              left: Math.min(all.left, rect.left),
              right: Math.max(all.right, rect.right),
              top: Math.min(all.top, rect.top),
              bottom: Math.max(all.bottom, rect.bottom),
            };
          },
          null,
        );
        const svg = els.view.querySelector('svg');
        const graph =
          svg && typeof svg.getBoundingClientRect === 'function'
            ? svg.getBoundingClientRect()
            : null;
        const viewRect =
          typeof els.view.getBoundingClientRect === 'function'
            ? els.view.getBoundingClientRect()
            : null;
        let minDx = -Infinity;
        let maxDx = Infinity;
        let minDy = -Infinity;
        let maxDy = Infinity;
        if (box) {
          const leftEdge = Math.max(graph ? graph.left : -Infinity, viewRect ? viewRect.left : -Infinity);
          const rightEdge = Math.min(graph ? graph.right : Infinity, viewRect ? viewRect.right : Infinity);
          const topEdge = Math.max(graph ? graph.top : -Infinity, viewRect ? viewRect.top : -Infinity);
          const bottomEdge = Math.min(graph ? graph.bottom : Infinity, viewRect ? viewRect.bottom : Infinity);
          if (Number.isFinite(leftEdge)) minDx = leftEdge - box.left + 6;
          if (Number.isFinite(rightEdge)) maxDx = rightEdge - box.right - 6;
          if (Number.isFinite(topEdge)) minDy = topEdge - box.top + 6;
          if (Number.isFinite(bottomEdge)) maxDy = bottomEdge - box.bottom - 6;
          if (maxDx < minDx) minDx = maxDx = 0;
          if (maxDy < minDy) minDy = maxDy = 0;
        }
        const sourceRect = sourceEl.getBoundingClientRect();
        ev.preventDefault();
        actionDrag = {
          boxKey,
          actionLine,
          scopeLine,
          stepLine,
          startX: ev.clientX,
          startY: ev.clientY,
          active: false,
          centers,
          chartName,
          source: {
            x: sourceRect.left + sourceRect.width / 2,
            y: sourceRect.top + sourceRect.height / 2,
          },
          box,
          targetLine: 0,
          target: null,
          minDx,
          maxDx,
          minDy,
          maxDy,
        };
        const doc = els.view.ownerDocument;
        doc.addEventListener('pointermove', onActionMove);
        doc.addEventListener('pointerup', onActionUp);
        doc.addEventListener('pointercancel', onActionCancel);
      });
    }

    // Shift-drag a transition condition onto another one to exchange the WHEN expressions.
    let conditionDrag = null;
    const conditionElements = (line) =>
      els.view && els.view.querySelectorAll
        ? Array.from(els.view.querySelectorAll(`[data-sfc-condition-line="${line}"]`))
        : [];
    const conditionCenters = () => {
      if (!els.view || !els.view.querySelectorAll) return [];
      return Array.from(els.view.querySelectorAll('[data-sfc-condition-line]')).map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          line: Number(el.getAttribute('data-sfc-condition-line')),
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      });
    };
    const moveCondition = (line, dx, dy, shifting) => {
      conditionElements(line).forEach((el) => {
        el.classList.toggle('sfc-condition-shifting', !!shifting);
        el.style.transform = `translate(${dx}px, ${dy}px)`;
      });
    };
    const resetConditions = () => {
      if (!els.view || !els.view.querySelectorAll) return;
      const lines = new Set();
      els.view
        .querySelectorAll('[data-sfc-condition-line]')
        .forEach((el) => lines.add(el.getAttribute('data-sfc-condition-line')));
      lines.forEach((line) => {
        conditionElements(line).forEach((el) => {
          el.classList.remove('sfc-condition-shifting', 'sfc-condition-dragging', 'sfc-condition-settling');
          el.style.transform = '';
        });
      });
    };
    const onConditionMove = (ev) => {
      if (!conditionDrag) return;
      const rawDx = ev.clientX - conditionDrag.startX;
      const rawDy = ev.clientY - conditionDrag.startY;
      const dx = Math.max(conditionDrag.minDx, Math.min(conditionDrag.maxDx, rawDx));
      const dy = Math.max(conditionDrag.minDy, Math.min(conditionDrag.maxDy, rawDy));
      if (!conditionDrag.active) {
        if (Math.hypot(dx, dy) < 6) return;
        conditionDrag.active = true;
        swallowBranchClick = true;
        ev.preventDefault();
      }
      const source = conditionDrag.source;
      let target = null;
      let nearest = Infinity;
      conditionDrag.centers.forEach((entry) => {
        if (entry.line === conditionDrag.line) return;
        if (!ed.crossDragEnabled && entry.chart !== conditionDrag.chartName) return;
        const distance = Math.hypot(entry.x - (source.x + dx), entry.y - (source.y + dy));
        if (distance < nearest) {
          nearest = distance;
          target = entry;
        }
      });
      if (
        target &&
        Math.hypot(dx, dy) <= Math.hypot(target.x - source.x, target.y - source.y) / 2
      )
        target = null;
      conditionDrag.targetLine = target ? target.line : conditionDrag.line;
      conditionDrag.target = target;
      moveCondition(conditionDrag.line, dx, dy, false);
      conditionElements(conditionDrag.line).forEach((el) =>
        el.classList.add('sfc-condition-dragging'),
      );
      conditionDrag.centers.forEach((entry) => {
        if (entry.line === conditionDrag.line) return;
        if (target && entry.line === target.line)
          moveCondition(entry.line, source.x - entry.x, source.y - entry.y, true);
        else moveCondition(entry.line, 0, 0, true);
      });
    };
    const finishConditionMove = (commit) => {
      const drag = conditionDrag;
      conditionDrag = null;
      if (!drag) return;
      els.view.ownerDocument.removeEventListener('pointermove', onConditionMove);
      els.view.ownerDocument.removeEventListener('pointerup', onConditionUp);
      els.view.ownerDocument.removeEventListener('pointercancel', onConditionCancel);
      if (!drag.active) {
        resetConditions();
        return;
      }
      setTimeout(() => (swallowBranchClick = false), 350);
      const source = drag.source;
      const target = drag.target;
      if (commit && target && drag.targetLine !== drag.line) {
        moveCondition(drag.targetLine, source.x - target.x, source.y - target.y, false);
        conditionElements(drag.targetLine).forEach((el) => {
          el.classList.remove('sfc-condition-shifting', 'sfc-condition-dragging');
        });
        conditionElements(drag.line).forEach((el) => {
          el.classList.remove('sfc-condition-dragging');
          el.classList.add('sfc-condition-settling');
          el.style.transform = `translate(${target.x - source.x}px, ${target.y - source.y}px)`;
        });
        setTimeout(() => {
          const changed = ed.rewrite((ast) =>
            edit.swapSfcConditions(ast, drag.line, drag.targetLine, !!ed.crossDragEnabled),
          );
          if (!changed) resetConditions();
        }, 110);
        return;
      }
      moveCondition(drag.line, 0, 0, true);
      drag.centers.forEach((entry) => {
        if (entry.line !== drag.line) moveCondition(entry.line, 0, 0, true);
      });
      setTimeout(resetConditions, 110);
    };
    function onConditionUp() {
      finishConditionMove(true);
    }
    function onConditionCancel() {
      finishConditionMove(false);
    }
    if (els.view && typeof els.view.addEventListener === 'function') {
      els.view.addEventListener('pointerdown', (ev) => {
        if (ed.mode.get() !== 'sfc' || ev.button > 0 || !ev.shiftKey || ev.ctrlKey || ev.metaKey)
          return;
        const el = ev.target.closest && ev.target.closest('[data-sfc-condition-line]');
        if (!el) return;
        const line = Number(el.getAttribute('data-sfc-condition-line'));
        const sourceEl = els.view.querySelector(`[data-sfc-condition-line="${line}"]`);
        if (!line || !sourceEl) return;
        const sourceRect = sourceEl.getBoundingClientRect();
        const centers = conditionCenters();
        if (centers.length < 2) return;
        const ast = ed.tryParse();
        const chartOf = (n) => {
          const sf = ast && q.sfcAt(ast, n);
          return sf && sf.chart ? sf.chart.name : '';
        };
        const chartName = chartOf(line);
        centers.forEach((entry) => (entry.chart = chartOf(entry.line)));
        const box = conditionElements(line).reduce(
          (all, item) => {
            const rect = item.getBoundingClientRect();
            if (!all)
              return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
            return {
              left: Math.min(all.left, rect.left),
              right: Math.max(all.right, rect.right),
              top: Math.min(all.top, rect.top),
              bottom: Math.max(all.bottom, rect.bottom),
            };
          },
          null,
        );
        const svg = els.view.querySelector('svg');
        const graph =
          svg && typeof svg.getBoundingClientRect === 'function'
            ? svg.getBoundingClientRect()
            : null;
        const viewRect =
          typeof els.view.getBoundingClientRect === 'function'
            ? els.view.getBoundingClientRect()
            : null;
        let minDx = -Infinity;
        let maxDx = Infinity;
        let minDy = -Infinity;
        let maxDy = Infinity;
        if (box) {
          const leftEdge = Math.max(graph ? graph.left : -Infinity, viewRect ? viewRect.left : -Infinity);
          const rightEdge = Math.min(graph ? graph.right : Infinity, viewRect ? viewRect.right : Infinity);
          const topEdge = Math.max(graph ? graph.top : -Infinity, viewRect ? viewRect.top : -Infinity);
          const bottomEdge = Math.min(graph ? graph.bottom : Infinity, viewRect ? viewRect.bottom : Infinity);
          if (Number.isFinite(leftEdge)) minDx = leftEdge - box.left + 6;
          if (Number.isFinite(rightEdge)) maxDx = rightEdge - box.right - 6;
          if (Number.isFinite(topEdge)) minDy = topEdge - box.top + 6;
          if (Number.isFinite(bottomEdge)) maxDy = bottomEdge - box.bottom - 6;
          if (maxDx < minDx) minDx = maxDx = 0;
          if (maxDy < minDy) minDy = maxDy = 0;
        }
        ev.preventDefault();
        conditionDrag = {
          line,
          startX: ev.clientX,
          startY: ev.clientY,
          active: false,
          centers,
          chartName,
          source: {
            x: sourceRect.left + sourceRect.width / 2,
            y: sourceRect.top + sourceRect.height / 2,
          },
          targetLine: line,
          target: null,
          minDx,
          maxDx,
          minDy,
          maxDy,
        };
        const doc = els.view.ownerDocument;
        doc.addEventListener('pointermove', onConditionMove);
        doc.addEventListener('pointerup', onConditionUp);
        doc.addEventListener('pointercancel', onConditionCancel);
      });
    }

    return {
      fillSteps,
      pickOrder,
      selectedValues,
      setSelectedValues,
      syncMultiButtons,
      setActionQualifier,
      setActionTime,
      qualifierTimed,
    };
  }

  return { install };
});
