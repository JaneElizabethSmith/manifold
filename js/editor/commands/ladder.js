/*
 * Ladder toolbar: add contacts, coils, function block instructions, parallel and nested
 * branches, output paths and rungs; flip a contact or coil; set a timer preset.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../il.js'),
      require('../validation.js'),
      require('../ast-query.js'),
      require('../ast-edit.js'),
      require('../../render/block.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).ladder = factory(
      root.IL,
      iec.validation,
      iec.astQuery,
      iec.astEdit,
      iec.block,
    );
  }
})(typeof self !== 'undefined' ? self : this, function (IL, validation, q, edit, block) {
  'use strict';

  const { IDENT, REF, PIN_VALUE, TIME, MESSAGES, normalizeTime } = validation;

  /** Function block instruction -> AST node type. */
  const BLOCK_TYPES = {
    TON: 'Timer',
    TOF: 'Timer',
    TP: 'Timer',
    RTO: 'Timer',
    TONR: 'Timer',
    TOFR: 'Timer',
    RTOR: 'Timer',
    CTU: 'Counter',
    CTD: 'Counter',
    CTUD: 'Counter',
    R_TRIG: 'Trigger',
    F_TRIG: 'Trigger',
    SR: 'Bistable',
    RS: 'Bistable',
    SEL: 'Select',
  };

  /** Function-block gates that can also be inserted as calls in a ladder rung. */
  const GATE_BLOCKS = ['AND', 'OR', 'NOT', 'NAND', 'NOR', 'XOR', 'XNOR', 'IMPLY', 'NIMPLY'];

  /** How the "Add block" list is grouped. Gates are not offered in ladder; SEL is a keyword call. */
  const BLOCK_GROUPS = [
    ['Counters', ['CTD', 'CTU', 'CTUD']],
    ['Timers', ['TOF', 'TOFR', 'TON', 'TONR', 'TP', 'RTO', 'RTOR']],
    ['Triggers', ['F_TRIG', 'R_TRIG']],
    ['Bistables', ['SR', 'RS']],
    ['Select', ['SEL']],
  ];

  const JOIN_OPERATORS = ['OR', 'ADD', 'SUB', 'MUL', 'DIV'];

  /** What "Flip type" turns each instruction into. */
  const FLIP = {
    XIC: 'XIO',
    XIO: 'XIP',
    XIP: 'XIN',
    XIN: 'XIC',
    RISING: 'FALLING',
    FALLING: 'RISING',
    OTE: 'OTD',
    OTD: 'OTL',
    OTL: 'OTU',
    OTU: 'OTP',
    OTP: 'OTN',
    OTN: 'OTE',
  };

  /** Default name prefix per button. */
  const DEFAULT_NAMES = {
    PAR: 'input',
    PARNEST: 'input',
    OUT: 'output',
    NMI: 'input_number',
    NMO: 'output_number',
  };
  DEFAULT_NAMES.RISING = 'previous_value';
  DEFAULT_NAMES.FALLING = 'previous_value';
  IL.CONTACTS.forEach((op) => (DEFAULT_NAMES[op] = 'input'));
  IL.COILS.forEach((op) => (DEFAULT_NAMES[op] = 'output'));

  const OPERAND_DEFAULTS = {
    RISING: 'previous_value',
    FALLING: 'previous_value',
    ADD: 'operand',
    SUB: 'operand',
    MUL: 'operand',
    DIV: 'operand',
    EQ: 'operand',
    NEQ: 'operand',
    GRT: 'operand',
    GEQ: 'operand',
    LES: 'operand',
    LEQ: 'operand',
    RES: 'timer',
    MOV: 'value',
  };

  const REFERENCE_OPERANDS = new Set(['RISING', 'FALLING', 'RES']);
  const VALUE_OPERANDS = new Set([
    'ADD', 'SUB', 'MUL', 'DIV', 'EQ', 'NEQ', 'GRT', 'GEQ', 'LES', 'LEQ', 'MOV',
  ]);

  /** The node a button adds. `blockOp` is the function block instruction for INS/TON, else null. */
  function buildNode(kind, name, blockOp) {
    if (kind === 'NOT') return { type: 'Not', op: 'NOT' };
    if (kind === 'OUT')
      return { type: 'Split', body: [{ type: 'Coil', op: 'OTE', operand: name }] };
    if (kind === 'NMI') return { type: 'NumberIn', op: 'NMI', operand: name };
    if (kind === 'NMO') return { type: 'NumberOut', op: 'NMO', operand: name };
    if (IL.EDGES && IL.EDGES.indexOf(kind) >= 0)
      return { type: 'Edge', op: kind, operand: name };
    if (IL.MATH && IL.MATH.indexOf(kind) >= 0)
      return { type: 'Math', op: kind, operand: name };
    if (IL.COMPARE && IL.COMPARE.indexOf(kind) >= 0)
      return { type: 'Compare', op: kind, operand: name };
    if (kind === 'RES') return { type: 'Reset', op: kind, operand: name };
    if (kind === 'MOV') return { type: 'Move', op: kind, operand: name };
    if (IL.COILS.indexOf(kind) >= 0) return { type: 'Coil', op: kind, operand: name };
    if (blockOp && GATE_BLOCKS.includes(blockOp)) return { type: 'FbCall', name, args: [] };
    if (blockOp) return { type: BLOCK_TYPES[blockOp], op: blockOp, instance: name, args: [] };
    return { type: 'Contact', op: IL.CONTACTS.indexOf(kind) >= 0 ? kind : 'XIC', operand: name };
  }

  /**
   * Attaches a contact (to an input pin) or a coil (to an output pin) of a function block.
   * `pin` is { b: instance, p: pin name, d: 'i' | 'o' }.
   *  - The main pins are the ones the rung wire runs through: a contact on the main input goes
   *    in front of the block, a coil on the main output behind it, in the rung itself.
   *  - Any other pin gets a SCOPE of that pin right after the block (drawn on its own row at
   *    the pin). More logic for the same pin goes into the same SCOPE.
   * Returns { node } or { error }.
   */
  function attachToPin(ast, pin, kind, name) {
    if (kind === 'NOT') return { error: 'NOT goes into the rung, not onto a pin' };
    const isContact = IL.CONTACTS.indexOf(kind) >= 0 || IL.EDGES.indexOf(kind) >= 0;
    if (pin.d === 'i' && !isContact)
      return { error: `${pin.b}.${pin.p} is an input pin: it takes a contact` };
    if (pin.d === 'o' && isContact)
      return { error: `${pin.b}.${pin.p} is an output pin: it takes a coil` };
    const call = q.instanceCall(ast, pin.b);
    if (!call) return { error: `Block ${pin.b} is not in a rung` };

    const node = buildNode(kind, name || uniqueOperand(ast, DEFAULT_NAMES[kind] || 'input'), null);
    const decl =
      call.s.type === 'FbCall' || call.s.type === 'FunCall' ? q.findDecl(ast, pin.b) : null;
    const lib = block.pinsOf(decl ? decl.typeRef : String(call.s.op || '').toLowerCase());
    const main =
      call.s.type === 'FunCall' && pin.d === 'i'
        ? 'in'
        : lib
          ? pin.d === 'i'
            ? lib.i[0]
            : lib.o[0]
          : pin.d === 'i'
            ? 'in'
            : 'out';
    if (pin.p === main) {
      call.list.splice(pin.d === 'i' ? call.i : call.i + 1, 0, node);
      return { node };
    }

    let scope = null;
    let end = call.i + 1; // after the block and the scopes already attached to it
    while (call.list[end] && call.list[end].type === 'Scope' && call.list[end].instance === pin.b) {
      if (call.list[end].pin === pin.p) scope = call.list[end];
      end++;
    }
    if (scope) scope.body.push(node);
    else call.list.splice(end, 0, { type: 'Scope', instance: pin.b, pin: pin.p, body: [node] });
    return { node };
  }

  /**
   * Resolve a diagram selection to its owning source list. A clicked parallel-path frame
   * selects the complete BRANCH/SPLIT range; a clicked instruction selects its source line.
   * `branchContext` identifies the nearest enclosing BRANCH group when the instruction is
   * inside one. This is what lets the toolbar add a sibling path instead of accidentally
   * nesting a second group inside the selected path.
   */
  function locateSelection(ast, selection) {
    let found = null;

    function visit(list, branchContext) {
      for (let i = 0; i < list.length && !found; i++) {
        const e = list[i];

        if (e.type === 'BranchGroup') {
          for (let k = 0; k < e.branches.length && !found; k++) {
            const branch = e.branches[k];
            if (
              selection.from &&
              branch.line === selection.from &&
              branch.endLine === selection.to
            ) {
              found = { kind: 'branch', group: e, branch, branchIndex: k, list, index: i };
              return;
            }
            visit(branch.body, { group: e, branch, branchIndex: k });
          }
          continue;
        }

        // A SPLIT path is a selectable, self-contained source range.
        if (
          selection.from &&
          e.type === 'Split' &&
          e.line === selection.from &&
          (e.endLine || e.line) === selection.to
        ) {
          found = { kind: 'node', node: e, list, index: i, branchContext, range: true };
          return;
        }

        // The start of a fan's final (main) path is a range of ordinary sibling elements.
        if (selection.from && e.line === selection.from) {
          found = { kind: 'node', node: e, list, index: i, branchContext, range: true };
          return;
        }

        if (!selection.from && selection.line && e.line === selection.line) {
          found = { kind: 'node', node: e, list, index: i, branchContext, range: false };
          return;
        }

        if (e.body) visit(e.body, branchContext);
      }
    }

    q.rungsOf(ast).some((rung) => {
      visit(rung.body, null);
      return !!found;
    });
    return found;
  }

  /** Add a contact in parallel with the selected instruction/path. */
  function addParallelBranch(ast, selection, node) {
    const hit = locateSelection(ast, selection);
    if (!hit)
      return { error: 'Select a contact or parallel path first, then add a parallel branch' };

    if (hit.kind === 'branch') {
      hit.group.branches.splice(hit.branchIndex + 1, 0, { type: 'Branch', body: [node] });
    } else if (hit.node.type === 'BranchGroup') {
      hit.node.branches.push({ type: 'Branch', body: [node] });
    } else if (hit.branchContext) {
      hit.branchContext.group.branches.splice(hit.branchContext.branchIndex + 1, 0, {
        type: 'Branch',
        body: [node],
      });
    } else {
      const selected = hit.list[hit.index];
      hit.list[hit.index] = {
        type: 'BranchGroup',
        join: null,
        branches: [
          { type: 'Branch', body: [selected] },
          { type: 'Branch', body: [node] },
        ],
      };
    }
    return { node };
  }

  /** Wrap one selected instruction in a nested parallel group. */
  function nestParallelBranch(ast, selection, node) {
    if (!selection.line || selection.from)
      return { error: 'Select one instruction to create a nested parallel branch' };
    const hit = locateSelection(ast, selection);
    if (!hit || hit.kind !== 'node')
      return { error: 'Select one instruction to create a nested parallel branch' };
    const selected = hit.list[hit.index];
    hit.list[hit.index] = {
      type: 'BranchGroup',
      join: null,
      branches: [
        { type: 'Branch', body: [selected] },
        { type: 'Branch', body: [node] },
      ],
    };
    return { node };
  }

  /**
   * Add a separate output path. Selecting an existing SPLIT path inserts its sibling next
   * to it; selecting a normal instruction inserts a split immediately after that instruction.
   * Selecting a branch frame adds the output split inside that branch.
   */
  function addOutputBranch(ast, selection, node) {
    const hit = locateSelection(ast, selection);
    if (!hit) return { error: 'Select an instruction or path first, then add an output branch' };

    if (hit.kind === 'branch') {
      hit.branch.body.push(node);
    } else {
      // A selected SPLIT is a complete side path: insert after it so the new path
      // appears beside it. A selected main/tail range gets a new side path before it.
      const pos = selection.insertBefore
        ? hit.index
        : hit.node.type === 'Split' || !hit.range
          ? hit.index + 1
          : hit.index;
      hit.list.splice(pos, 0, node);
    }
    return { node };
  }

  /** Set or replace the JOIN operator on the branch group addressed by a selection. */
  function setBranchJoin(ast, selection, op) {
    if (JOIN_OPERATORS.indexOf(op) < 0)
      return { error: 'Choose a JOIN operator: ' + JOIN_OPERATORS.join(', ') };
    const group = q.branchGroupForSelection(ast, selection);
    if (!group) return { error: 'Select a branch path, an instruction inside it, or a JOIN label first' };
    // Preserve the JOIN's source comments/line when only changing its operator.
    group.join = Object.assign({}, group.join || {}, { op });
    return { group };
  }

  /**
   * Nest the branch a selection points at: split its group there so a JOIN OR sits right after
   * the selected branch. The branches up to and including it become one group; the rest carry on
   * as the next group, in series. A branch that is already last just closes its group.
   */
  function addJoinAtBranch(ast, selection, op) {
    const operator = JOIN_OPERATORS.indexOf(op) >= 0 ? op : 'OR';
    const hit = q.findBranch(ast, selection.from, selection.to);
    if (!hit) return { error: 'Select a parallel branch first' };
    const G = hit.group;
    if (hit.k >= G.branches.length - 1) {
      // The selected branch is already last: closing the group is enough.
      G.join = Object.assign({}, G.join || {}, { op: operator });
      return { ok: true };
    }
    // Otherwise split the group there, so the JOIN sits right after the selected branch.
    const list = listContaining(ast, G);
    if (!list) return { error: 'Could not find the branch group' };
    const first = {
      type: 'BranchGroup',
      line: G.line,
      branches: G.branches.slice(0, hit.k + 1),
      join: Object.assign({}, G.join || {}, { op: operator }),
    };
    G.branches = G.branches.slice(hit.k + 1);
    G.join = null; // the JOIN moves to the group that now ends at the selected branch
    list.splice(list.indexOf(G), 0, first);
    return { ok: true };
  }

  /** The list that directly contains `node`, searching rungs, branches and nested groups. */
  function listContaining(node, target) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      if (node.indexOf(target) >= 0) return node;
      for (const e of node) {
        const r = listContaining(e, target);
        if (r) return r;
      }
      return null;
    }
    for (const key of Object.keys(node)) {
      if (key === 'join' || key === 'line' || key === 'endLine') continue;
      const r = listContaining(node[key], target);
      if (r) return r;
    }
    return null;
  }

  function uniqueOperand(ast, prefix) {
    const used = new Set(
      q
        .flat(ast)
        .map((e) => q.nameOf(e))
        .filter(Boolean),
    );
    let i = 1;
    while (used.has(prefix + i) || q.isDeclared(ast, prefix + i)) i++;
    return prefix + i;
  }

  /** Insert a standalone ladder element after the selection, or at the end of the chosen rung. */
  function insertAfterSelection(ast, selection, node) {
    if (!q.rungsOf(ast).length) ast.items.push({ type: 'Rung', name: 'rung1', body: [] });
    const rungs = q.rungsOf(ast);
    const hit = locateSelection(ast, selection);
    if (hit && hit.kind === 'branch') {
      hit.branch.body.push(node);
    } else if (hit && hit.node && hit.node.type === 'Scope') {
      // A node on an empty pin row is anchored to the SCOPE line: its first/last element
      // belongs inside that SCOPE body, not beside the SCOPE in the rung.
      if (!hit.node.body) hit.node.body = [];
      hit.node.body.splice(selection.insertBefore ? 0 : hit.node.body.length, 0, node);
    } else if (hit && hit.node) {
      hit.list.splice(hit.index + (selection.insertBefore ? 0 : 1), 0, node);
    } else {
      let target = rungs[rungs.length - 1];
      rungs.forEach((rung) => {
        if (selection.rung && rung.line === selection.rung) target = rung;
      });
      target.body.push(node);
    }
    return node;
  }

  /** Create a rung call for a declared user FUNCTION_BLOCK type, declaring the instance if needed. */
  function addUserFunctionBlock(ast, selection, typeName, instanceName, resolveType) {
    const definition = q.findType(ast, typeName, resolveType);
    if (!definition || (definition.type !== 'FunctionBlockDecl' && definition.type !== 'FunctionDecl'))
      return { error: 'Choose a user-defined FUNCTION_BLOCK or FUNCTION type declared in the project' };

    if (definition.type === 'FunctionDecl') {
      const node = { type: 'FunCall', instance: typeName, args: [], outputs: [] };
      insertAfterSelection(ast, selection, node);
      return { node, name: typeName, typeName };
    }

    const name = (instanceName || '').trim() || uniqueOperand(ast, typeName.toLowerCase());
    if (!IDENT.test(name)) return { error: MESSAGES.identOnly };

    const declaration = q.findDecl(ast, name);
    if (declaration && declaration.typeRef !== typeName)
      return { error: `${name} is already declared as ${declaration.typeRef}, not ${typeName}` };
    if (q.instanceCall(ast, name) || q.callNamed(ast, name))
      return { error: `${name} already has a function-block call in this program` };

    if (!declaration) edit.declareVar(ast, name, typeName, null);
    const node = { type: 'FbCall', name, args: [] };
    insertAfterSelection(ast, selection, node);
    return { node, name, typeName };
  }

  function install(ed) {
    const { els, sel } = ed;

    els.lop.innerHTML = BLOCK_GROUPS.map(
      ([label, ops]) =>
        `<optgroup label="${label}">${ops.map((o) => `<option>${o}</option>`).join('')}</optgroup>`,
    ).join('');
    els.lop.value = 'TON';

    /** New rung after the selected one, or at the end. */
    function addRung(ast, name) {
      const rungs = () => q.rungsOf(ast);
      const unique = (prefix, n) => {
        let candidate = prefix + n;
        while (rungs().some((r) => r.name === candidate)) candidate = prefix + ++n;
        return candidate;
      };
      let pos = ast.items.length;
      ast.items.forEach((it, i) => {
        if (it.type === 'Rung' && it.line === sel.rung) pos = i + 1;
      });
      ast.items.splice(pos, 0, {
        type: 'Rung',
        name: name || unique('rung', rungs().length + 1),
        body: [],
      });
    }

    /**
     * Adds the node for button `kind`. Returns { node } on success or { error } with a
     * message when the current selection does not allow it.
     */
    function addElement(ast, kind, name) {
      if (!q.rungsOf(ast).length) ast.items.push({ type: 'Rung', name: 'rung1', body: [] });
      const rungs = q.rungsOf(ast);
      const count = rungs.length;
      const blockOp = kind === 'INS' ? els.lop.value : kind === 'TON' ? 'TON' : null;
      if (REFERENCE_OPERANDS.has(kind) && name && !REF.test(name))
        return { error: `${kind} needs a variable reference, such as previous_value` };
      if (VALUE_OPERANDS.has(kind) && name && !PIN_VALUE.test(name))
        return { error: `${kind} needs a literal or variable operand, such as 10 or speed_target` };

      if (!name && OPERAND_DEFAULTS[kind]) {
        name = uniqueOperand(ast, OPERAND_DEFAULTS[kind]);
      } else if (!name) {
        const namePrefix = DEFAULT_NAMES[kind] || 'element';
        name =
          kind === 'PAR' || kind === 'PARNEST' || kind === 'OUT'
            ? uniqueOperand(ast, namePrefix)
            : (blockOp ? blockOp.toLowerCase() : namePrefix) + count;
      }
      const node = buildNode(kind, name, blockOp);
      if (kind === 'PAR') {
        const result = addParallelBranch(ast, sel, node);
        if (result.error) return result;
      } else if (kind === 'PARNEST') {
        // Nest wraps a single instruction in a new nested parallel group.
        const result = nestParallelBranch(ast, sel, node);
        if (result.error) return result;
      } else if (kind === 'OUT') {
        const result = addOutputBranch(ast, sel, node);
        if (result.error) return result;
      } else {
        insertAfterSelection(ast, sel, node);
      }

      if (blockOp && !q.isDeclared(ast, name)) {
        edit.declareVar(
          ast,
          name,
          blockOp.toLowerCase(),
          BLOCK_TYPES[blockOp] === 'Timer' ? 'T#1s' : null,
        );
      }
      return { node };
    }

    /**
     * A selected connection node stands for "after that element" (or "before it" at the start of
     * a path): make it the selection for the one command that is about to run.
     */
    function useNode() {
      const node = ed.nodes && ed.nodes.take();
      if (!node) return;
      if (node.rung) {
        // A rung without elements: the new element goes into that rung.
        sel.line = sel.from = sel.to = 0;
        sel.rung = node.rung;
        return;
      }
      sel.line = node.after || node.before;
      sel.insertBefore = !node.after;
      Promise.resolve().then(() => {
        sel.insertBefore = false;
      });
    }

    els.bar.addEventListener('click', (ev) => {
      const button = ev.target.closest('button[data-k]');
      if (!button) return;
      useNode();
      let kind = button.getAttribute('data-k');
      if (kind === 'LD_MATH') kind = els.ldMathOp.value;
      if (kind === 'LD_COMPARE') kind = els.ldCompareOp.value;
      let name = els.nm.value.trim();
      const ast = ed.parseOrNote();
      if (!ast) return;
      if (
        name &&
        !REFERENCE_OPERANDS.has(kind) &&
        !VALUE_OPERANDS.has(kind) &&
        !IDENT.test(name)
      )
        return ed.note(MESSAGES.identOnly);

      let node = null;
      if (kind === 'RUNG') {
        addRung(ast, name);
      } else {
        const onPin =
          sel.pin &&
          sel.pin.ld &&
          kind in DEFAULT_NAMES &&
          kind !== 'NMI' &&
          kind !== 'NMO' &&
          kind !== 'PAR' &&
          kind !== 'PARNEST' &&
          kind !== 'OUT';
        const result = onPin ? attachToPin(ast, sel.pin, kind, name) : addElement(ast, kind, name);
        if (result.error) return ed.note(result.error);
        node = result.node;
      }

      const index = node ? q.flat(ast).indexOf(node) : -1;
      ed.write(ast);
      sel.line = sel.from = sel.to = 0;
      els.nm.value = '';
      ed.update();
      if (index >= 0) {
        const again = q.flat(IL.parse(els.src.value))[index];
        if (again) {
          if (kind === 'OUT') ed.selection.pickRange(again.line, again.endLine);
          else ed.selection.pick(again.line);
        }
        els.nm.focus();
      }
    });

    els.ldFbAdd.addEventListener('click', () => {
      useNode();
      const ast = ed.parseOrNote();
      if (!ast) return;
      const result = addUserFunctionBlock(
        ast,
        sel,
        els.ldFbType.value,
        els.nm.value,
        typeof ed.resolveType === 'function' ? ed.resolveType : null,
      );
      if (result.error) return ed.note(result.error);
      const index = q.flat(ast).indexOf(result.node);
      ed.write(ast);
      sel.line = sel.from = sel.to = 0;
      els.nm.value = '';
      ed.update();
      if (index >= 0) {
        const again = q.flat(IL.parse(els.src.value))[index];
        if (again) ed.selection.pick(again.line);
        els.nm.focus();
      }
    });

    els.flip.addEventListener('click', () => {
      ed.edit((el) => {
        if (!FLIP[el.op]) {
          ed.note('Nothing to flip on this element');
          return false;
        }
        el.op = FLIP[el.op];
      });
    });

    els.setpr.addEventListener('click', () => {
      const preset = normalizeTime(els.pr.value);
      if (!TIME.test(preset)) return ed.note('Preset like T#5s, T#1m30s or 250ms');
      ed.edit((el, ast) => {
        if (el.type !== 'Timer') return false;
        const decl = q.findDecl(ast, el.instance);
        const arg = q.presetArg(el);
        if (arg) arg.value = preset;
        if (decl) decl.init = preset;
        if (!arg && !decl) edit.declareVar(ast, el.instance, el.op.toLowerCase(), preset);
      });
    });

    // "Join": insert a JOIN after the selected branch (the group splits there).
    if (els.ldJoinBranch) els.ldJoinBranch.addEventListener('click', () => {
      const ast = ed.parseOrNote();
      if (!ast) return;
      const r = addJoinAtBranch(ast, sel, els.ldJoinOp.value);
      if (r.error) return ed.note(r.error);
      ed.write(ast);
      sel.clear();
      ed.update();
    });

    els.ldSetJoin.addEventListener('click', () => {
      const ast = ed.parseOrNote();
      if (!ast) return;
      const result = setBranchJoin(ast, sel, els.ldJoinOp.value);
      if (result.error) return ed.note(result.error);

      // The group stays at the same position in the depth-first list when a JOIN is
      // added or its operator changes. Re-select its newly parsed JOIN source line.
      const groupIndex = q.flat(ast).indexOf(result.group);
      ed.write(ast);
      sel.line = sel.from = sel.to = 0;
      ed.update();
      const again = ed.tryParse();
      const group = again && q.flat(again)[groupIndex];
      if (group && group.type === 'BranchGroup' && group.join)
        ed.selection.pick(group.join.line);
    });
  }

  return {
    install,
    buildNode,
    GATE_BLOCKS,
    BLOCK_GROUPS,
    attachToPin,
    locateSelection,
    addParallelBranch,
    nestParallelBranch,
    addJoinAtBranch,
    addOutputBranch,
    setBranchJoin,
    addUserFunctionBlock,
    insertAfterSelection,
    FLIP,
  };
});
