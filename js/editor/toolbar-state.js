/*
 * Enables and disables the toolbar controls, and fills the fields (name, preset,
 * condition, ...) to match whatever is selected.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('../il.js'), require('./ast-query.js'));
  else {
    const iec = (root.IEC = root.IEC || {});
    iec.toolbarState = factory(root.IL, iec.astQuery);
  }
})(typeof self !== 'undefined' ? self : this, function (IL, q) {
  'use strict';

  /** Brings the toolbar in line with the current selection. Call after every selection change. */
  function sync(ed) {
    const { els, sel } = ed;
    let e = null; // the selected ladder element, diagram statement or step
    let ast = null;
    try {
      ast = IL.parse(els.src.value);
      if (sel.line || sel.rung || sel.from) {
        e =
          q
            .flat(ast)
            .filter((x) => x.line === sel.line)
            .pop() ||
          q.stmtAt(ast, sel.line) ||
          q.stepNode(ast, sel.line);
      }
    } catch (x) {
      // The text does not parse: treat the selection and type list as empty.
    }

    // Keep the FBD block picker in sync with declared user FUNCTION_BLOCK types.
    if (ed.fbd && typeof ed.fbd.syncTypes === 'function') ed.fbd.syncTypes(ast);
    if (ed.fbd && typeof ed.fbd.updateLayoutButton === 'function') ed.fbd.updateLayoutButton(ast);

    // Only declared user FUNCTION_BLOCK types can be inserted from the ladder toolbar.
    if (els.ldFbType) {
      const types = [];
      const seenTypes = new Set();
      const includeType = (item) => {
        if (!item || (item.type !== 'FunctionBlockDecl' && item.type !== 'FunctionDecl')) return;
        const key = String(item.name).toLowerCase();
        if (seenTypes.has(key)) return;
        seenTypes.add(key);
        types.push(item);
      };
      if (ast) ast.items.forEach(includeType);
      if (typeof ed.projectTypes === 'function') (ed.projectTypes() || []).forEach(includeType);
      const previous = els.ldFbType.value;
      els.ldFbType.innerHTML =
        '<option value="">Choose user POU type</option>' +
        types
          .map((item) => `<option value="${item.name}">${item.name}</option>`)
          .join('');
      els.ldFbType.value = types.some((item) => item.name === previous)
        ? previous
        : types.length
          ? types[0].name
          : '';
      els.ldFbType.disabled = types.length === 0;
      if (els.ldFbAdd) els.ldFbAdd.disabled = types.length === 0;
    }

    // Rename / flip / timer preset
    const renamable = !!e && e.type !== 'Scope' && q.nameOf(e) !== undefined;
    const flippable = !!e && ['Contact', 'Edge', 'Coil'].includes(e.type);
    const isTimer = !!e && e.type === 'Timer';
    els.rn.disabled = els.ren.disabled = !renamable;
    els.flip.disabled = !flippable;
    els.rn.value = renamable ? q.nameOf(e) : '';
    const decl = isTimer ? q.findDecl(ast, e.instance) : null;
    const preset = isTimer ? q.presetArg(e) : null;
    els.pr.disabled = els.setpr.disabled = !isTimer;
    els.pr.value = isTimer ? (preset ? preset.value : decl && decl.init ? decl.init : '') : '';

    // A selected rung can be renamed and moved, but not flipped
    const rung =
      sel.rung && ast ? q.rungsOf(ast).filter((it) => it.line === sel.rung)[0] || null : null;
    if (rung) {
      els.rn.disabled = els.ren.disabled = false;
      els.rn.value = rung.name;
      els.flip.disabled = true;
    }
    els.rup.disabled = els.rdown.disabled = !rung;

    // A selected CHART, DIAGRAM or LOOP label can be renamed, moved and deleted
    const block = sel.line && ast ? q.blockAt(ast, sel.line) : null;
    if (block) {
      els.rn.disabled = els.ren.disabled = false;
      els.rn.value = block.name;
      els.flip.disabled = true;
    }

    // Ladder branch tools need a selected instruction or parallel path as an anchor.
    const atNode = !!(ed.nodes && ed.nodes.current());
    const ldAnchor = !!(sel.line || sel.from || atNode);
    if (els.ldBranch) els.ldBranch.disabled = !ldAnchor;
    // Nest works on one instruction, or on a selected parallel path (then it inserts a JOIN).
    if (els.ldNestBranch) els.ldNestBranch.disabled = !(sel.line || sel.from || atNode);
    if (els.ldOutput) els.ldOutput.disabled = !ldAnchor;
    const joinGroup = ast ? q.branchGroupForSelection(ast, sel) : null;
    if (els.ldSetJoin) els.ldSetJoin.disabled = !joinGroup;
    // "Join" needs a branch path selected by its dot (it splits the group there).
    const branchHit = ast && sel.from ? q.findBranch(ast, sel.from, sel.to) : null;
    if (els.ldJoinBranch) els.ldJoinBranch.disabled = !branchHit;
    if (els.ldJoinOp) els.ldJoinOp.value = joinGroup && joinGroup.join ? joinGroup.join.op : 'OR';

    // SFC controls
    const branch = sel.from && ast ? q.findBranch(ast, sel.from, sel.to) : null;
    const sf = sel.line && ast ? q.sfcAt(ast, sel.line) : null;
    const inStep = !!(sf && ['step', 'tr', 'act'].includes(sf.k));
    const inAction = !!(sf && ['act', 'scope'].includes(sf.k));
    // Keep the step pickers on the selected node's chart before filling in its values.
    if (ast && ed.sfc && ed.sfc.fillSteps) ed.sfc.fillSteps(ast);
    const stepCount = ast ? q.stepsOf(ast, q.activeChart(ast, sel.line)).length : 0;
    els.sinit.disabled = !(sf && sf.k === 'step');
    els.atr.disabled = !inStep;
    els.aact.disabled = !inAction;
    els.utr.disabled = !(sf && sf.k === 'tr');
    els.uact.disabled = !inAction;
    if (els.sfcForkTargets) els.sfcForkTargets.disabled = !inStep;
    if (els.sfcJoinSources) els.sfcJoinSources.disabled = stepCount < 2 && !(sf && sf.k === 'join');
    if (els.sfcJoinTargets) els.sfcJoinTargets.disabled = stepCount < 1 && !(sf && sf.k === 'join');
    els.sfcActionValue.disabled = !inAction;
    if (els.sfcActionTargets) els.sfcActionTargets.disabled = !inAction;
    els.sfcActionValue.value = '';
    if (els.sfcActionTargets) els.sfcActionTargets.value = '';
    if (sf && sf.k === 'tr') {
      els.sc.value = sf.n.cond;
      els.sto.value = sf.n.to[0] || '';
      if (els.sfcForkTargets && els.sfcForkTargets.options) {
        const targets = new Set(sf.n.to);
        Array.from(els.sfcForkTargets.options).forEach((option) => {
          option.selected = targets.has(option.value);
        });
      }
    }
    if (sf && sf.k === 'join') {
      els.sc.value = sf.n.cond;
      els.sto.value = sf.n.to[0] || '';
      [
        [els.sfcJoinSources, sf.n.from],
        [els.sfcJoinTargets, sf.n.to],
      ].forEach(([select, values]) => {
        if (select && select.options) {
          const selected = new Set(values);
          Array.from(select.options).forEach((option) => {
            option.selected = selected.has(option.value);
          });
        }
      });
    }
    if (sf && (sf.k === 'act' || sf.k === 'scope')) {
      const action = sf.k === 'scope' ? sf.action : sf.n;
      els.sq.value = action.qual;
      els.sc.value = action.time || '';
      const targets = (sf.k === 'scope' ? sf.n.targets : action.targets) || [];
      const firstTarget = targets[0];
      if (firstTarget) els.nm.value = firstTarget.target;
      els.sfcActionValue.value = firstTarget && firstTarget.value !== null ? firstTarget.value : '';
      if (els.sfcActionTargets)
        els.sfcActionTargets.value = targets
          .slice(1)
          .map((target) => target.target + (target.value !== null ? ` := ${target.value}` : ''))
          .join('\n');
    }

    const selectedIn = (select) =>
      select && select.options
        ? Array.from(select.options).filter((option) => option.selected).length
        : 0;
    if (els.sfcAddFork)
      els.sfcAddFork.disabled = !inStep || selectedIn(els.sfcForkTargets) < 2;
    if (els.sfcAddJoin)
      els.sfcAddJoin.disabled =
        selectedIn(els.sfcJoinSources) < 2 || selectedIn(els.sfcJoinTargets) < 1;
    if (els.sfcUpdateJoin) els.sfcUpdateJoin.disabled = !(sf && sf.k === 'join');

    const movable = !!e && e.type !== 'Scope';
    els.mvp.disabled = els.mvn.disabled = !(movable || branch || inStep || block);

    // Holon blocks (.hd): the add list, and rename/delete of a selected declaration or wire
    if (ed.hd && typeof ed.hd.syncToolbar === 'function') ed.hd.syncToolbar(ast);
  }

  return { sync };
});
