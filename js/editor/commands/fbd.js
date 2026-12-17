/*
 * Function-block pin editor shared by FBD and ladder modes. It can add built-in
 * or declared custom function blocks, configure typed inputs, connect block pins,
 * and assign block outputs to variables.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../../il.js'),
      require('../../render/block.js'),
      require('../validation.js'),
      require('../ast-query.js'),
      require('../ast-edit.js'),
      require('../../render/fbd-layout.js'),
      require('../../render/fbd.js'),
      require('../dialog.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    (iec.commands = iec.commands || {}).fbd = factory(
      root.IL,
      iec.block,
      iec.validation,
      iec.astQuery,
      iec.astEdit,
      iec.fbdLayout,
      iec.fbd,
      iec.dialog,
    );
  }
})(typeof self !== 'undefined' ? self : this, function (IL, block, validation, q, edit, layoutMeta, fbdRenderer, dialogUi) {
  'use strict';

  const { IDENT, REF, PIN_VALUE } = validation;
  const NUMERIC_TYPES = new Set([
    'sint', 'usint', 'int', 'uint', 'dint', 'udint', 'lint', 'ulint', 'real', 'lreal',
    'byte', 'word', 'dword', 'lword',
  ]);
  const BOOL_PINS = {
    and: ['in1', 'in2'], or: ['in1', 'in2'], xor: ['in1', 'in2'], not: ['in'],
    nand: ['in1', 'in2'], nor: ['in1', 'in2'], xnor: ['in1', 'in2'], imply: ['in1', 'in2'], nimply: ['in1', 'in2'],
    ton: ['IN'], tof: ['IN'], tp: ['IN'], rto: ['IN'], tonr: ['IN', 'R'],
    tofr: ['IN', 'R'], rtor: ['IN', 'R'], ctu: ['CU', 'R'], ctd: ['CD', 'LD'],
    ctud: ['CU', 'CD', 'R', 'LD'], r_trig: ['CLK'], f_trig: ['CLK'],
    sr: ['S1', 'R'], rs: ['S', 'R1'],
  };

  /** The functions and function blocks offered by Add block, grouped by category. */
  const BLOCK_GROUPS = [
    ['Math', ['add', 'sub', 'mul', 'div', 'mod', 'min', 'max', 'neg', 'abs']],
    ['Logic', ['gt', 'ge', 'lt', 'le', 'eq', 'ne']],
    ['Selection', ['sel', 'limit']],
    ['Gates', ['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'imply', 'nimply']],
    ['Counters', ['ctd', 'ctu', 'ctud']],
    ['Timers', ['tof', 'tofr', 'ton', 'tonr', 'tp', 'rto', 'rtor']],
    ['Triggers', ['f_trig', 'r_trig']],
    ['Bistables', ['sr', 'rs']],
  ];
  const isTyped = (fn) => BLOCK_GROUPS.slice(0, 3).some((g) => g[1].indexOf(fn) >= 0);
  const DEFAULT_TYPE = 'real';
  const TIMER_TYPES = /^(ton|tof|tonr|tofr|tp|rto|rtor)$/;
  const blockType = (fn, dt) => (isTyped(fn) ? `${fn}_${dt}` : fn);
  const optGroups = (groups, option) =>
    groups
      .map(([label, items]) => `<optgroup label="${label}">${items.map(option).join('')}</optgroup>`)
      .join('');
  const html = (value) => String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);

  function stripArrays(typeRef) {
    let type = String(typeRef || '').trim();
    let match;
    while ((match = /^array\s*\[[^\]]+\]\s+of\s+/i.exec(type))) type = type.slice(match[0].length).trim();
    return type;
  }

  function typeInfo(ast, typeRef, resolveType) {
    const original = String(typeRef || '').trim();
    if (!original) return null;
    if (/^array\s*\[[^\]]+\]\s+of\s+/i.test(original))
      return { family: 'array', ref: original };
    const ref = stripArrays(original);
    const lower = ref.toLowerCase();
    if (lower === 'bool' || lower === 'boolean') return { family: 'boolean', ref };
    if (NUMERIC_TYPES.has(lower)) return { family: 'numeric', ref };
    if (lower === 'time' || lower === 'ltime' || lower === 'date' || lower === 'tod' || lower === 'dt')
      return { family: 'time', ref };
    if (lower === 'string' || lower === 'wstring' || lower === 'char' || lower === 'wchar')
      return { family: 'string', ref };
    const definition = q.findType(ast, ref, resolveType);
    if (definition && definition.type === 'EnumType') return { family: 'enum', ref };
    return { family: 'other', ref };
  }

  /** Accept either a source instance name or an internal repeated-call key (`copy#2`). */
  function rawBlockName(name) {
    return String(name || '').replace(/#\d+$/, '');
  }

  /** Infer an FBD/LD block or function pin's declared type. */
  function pinType(ast, instance, pin, direction, resolveType) {
    const baseName = rawBlockName(instance);
    const declaration = q.findDecl(ast, baseName);
    const declaredType = declaration && stripArrays(declaration.typeRef);
    let custom = declaredType ? q.findType(ast, declaredType, resolveType) : null;
    if (!custom && !declaration && typeof resolveType === 'function') {
      const resolved = resolveType(baseName);
      if (resolved && resolved.type === 'FunctionDecl') custom = resolved;
    }
    if (custom && custom.type === 'FunctionBlockDecl') {
      for (const section of custom.blocks) {
        if (section.kind !== 'VAR_INPUT' && section.kind !== 'VAR_OUTPUT' && section.kind !== 'VAR_IN_OUT')
          continue;
        const variable = section.vars.find((candidate) => candidate.name === pin);
        if (!variable) continue;
        const isInput = section.kind === 'VAR_INPUT' || section.kind === 'VAR_IN_OUT';
        const isOutput = section.kind === 'VAR_OUTPUT' || section.kind === 'VAR_IN_OUT';
        if ((direction === 'i' && isInput) || (direction === 'o' && isOutput)) return variable.typeRef;
      }
      return null;
    }
    if (custom && custom.type === 'FunctionDecl') {
      if (pin === 'out') return direction === 'o' ? custom.returnType || null : null;
      if (direction !== 'i') return null;
      for (const section of custom.blocks || []) {
        if (section.kind !== 'VAR_INPUT') continue;
        const variable = section.vars.find((candidate) => candidate.name === pin);
        if (variable) return variable.typeRef;
      }
      return null;
    }

    let type = declaredType;
    if (!type) {
      const call = q.instanceCall(ast, baseName);
      type = call && call.s ? String(call.s.op || '').toLowerCase() : '';
    }
    const conversion = /^([a-z]+)_to_([a-z]+)$/i.exec(type || '');
    if (conversion) return (direction === 'i' ? conversion[1] : conversion[2]).toUpperCase();
    const suffix = /_(sint|usint|int|uint|dint|udint|lint|ulint|real|lreal)$/i.exec(type || '');
    const numericType = suffix ? suffix[1].toLowerCase() : 'real';
    const base = block.baseType(String(type || '').toLowerCase());

    if (['gt', 'ge', 'lt', 'le', 'eq', 'ne'].includes(base) && direction === 'o') return 'BOOL';
    if (['add', 'sub', 'mul', 'div', 'mod', 'min', 'max', 'neg', 'abs', 'gt', 'ge', 'lt', 'le', 'eq', 'ne', 'sel', 'limit'].includes(base)) {
      if (base === 'sel' && pin === 'g') return 'BOOL';
      return numericType.toUpperCase();
    }
    if (BOOL_PINS[base] && BOOL_PINS[base].includes(pin)) return 'BOOL';
    if (['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor', 'imply', 'nimply', 'r_trig', 'f_trig', 'sr', 'rs'].includes(base) && direction === 'o')
      return 'BOOL';
    if (/^(ton|tof|tp|rto|tonr|tofr|rtor)$/.test(base)) {
      if (pin === 'PT') return 'TIME';
      if (pin === 'Q') return 'BOOL';
      if (pin === 'ET') return 'TIME';
    }
    if (/^(ctu|ctd|ctud)$/.test(base)) {
      if (pin === 'PV' || pin === 'CV') return 'DINT';
      if (pin === 'Q' || pin === 'QU' || pin === 'QD') return 'BOOL';
    }
    return null;
  }

  function literalInfo(value, ast, resolveType) {
    const v = String(value || '').trim();
    if (/^(TRUE|FALSE)$/i.test(v)) return { family: 'boolean', ref: 'BOOL' };
    if (/^-?\d+(?:\.\d+)?$/.test(v)) return { family: 'numeric', ref: 'REAL' };
    if (/^T#(?:\d+(?:ms|s|m|h|d))+$/i.test(v)) return { family: 'time', ref: 'TIME' };
    if (/^(?:'(?:[^'\r\n]|'')*'|"(?:[^"\r\n]|"")*")$/.test(v))
      return { family: 'string', ref: v[0] === '"' ? 'WSTRING' : 'STRING' };
    const enumLiteral = /^([A-Za-z_]\w*)#([A-Za-z_]\w*)$/.exec(v);
    if (enumLiteral && q.findType(ast, enumLiteral[1], resolveType))
      return { family: 'enum', ref: enumLiteral[1] };
    const referenceType = q.typeOfReference(ast, v, resolveType);
    return referenceType ? typeInfo(ast, referenceType, resolveType) : null;
  }

  function compatibilityError(expectedRef, actual, ast, context, resolveType) {
    const expected = typeInfo(ast, expectedRef, resolveType);
    if (!expected || !actual) return null; // External symbols and untyped pins remain editable.
    if (expected.family === actual.family) {
      if (!['enum', 'other', 'array'].includes(expected.family)) return null;
      if (expected.ref.toLowerCase() === actual.ref.toLowerCase()) return null;
    }
    return `${context} expects ${expected.ref}, but the supplied value is ${actual.ref}`;
  }

  /** The default output pin that continues the ladder wire, or null when it cannot be told. */
  function ladderMainOutput(ast, instance, resolveType) {
    const call = q.instanceCall(ast, instance);
    if (!call || call.s.type === 'FunCall') return null;
    const declaration = q.findDecl(ast, instance);
    let type = declaration
      ? stripArrays(declaration.typeRef)
      : call.s.type === 'FunCall'
        ? String(call.s.instance || '').toLowerCase()
        : String(call.s.name || call.s.op || '').toLowerCase();
    let custom = q.findType(ast, type, resolveType);
    if (!custom && !declaration && typeof resolveType === 'function') {
      const resolved = resolveType(type);
      if (resolved && resolved.type === 'FunctionDecl') custom = resolved;
    }
    let outputs;
    if (custom && custom.type === 'FunctionBlockDecl') {
      outputs = custom.blocks
        .filter((section) => section.kind === 'VAR_OUTPUT')
        .flatMap((section) => section.vars.map((variable) => variable.name));
    } else if (custom && custom.type === 'FunctionDecl') {
      outputs = ['out'];
    } else {
      const pins = block.pinsOf(type);
      outputs = pins ? pins.o.slice() : [];
    }
    return outputs.length ? outputs[0] : null;
  }

  /**
   * The rung elements that feed a block's main input (`side` -1: the contacts, branches ... right
   * before the block in the same series) or that its main output feeds (`side` +1: the elements
   * right after it). The walk stops at another block or at a SCOPE, which belong to those blocks.
   */
  function ladderMainNeighbours(ast, instance, side) {
    const call = q.instanceCall(ast, instance);
    if (!call) return [];
    const out = [];
    const isBlock = (e) => e.type === 'FbCall' || e.type === 'FunCall' || (e.instance !== undefined && Array.isArray(e.args));
    let i = call.i + side;
    if (side > 0) {
      // SCOPEs of this very block are drawn on its pin rows, not as the wire's continuation.
      while (call.list[i] && call.list[i].type === 'Scope' && call.list[i].instance === instance) i++;
    }
    for (; i >= 0 && i < call.list.length; i += side) {
      const e = call.list[i];
      if (e.type === 'Scope' || isBlock(e)) break;
      out.push(e);
    }
    return side < 0 ? out.reverse() : out;
  }

  /** The default input pin driven by the ladder wire (not a constant argument). */
  function ladderMainInput(ast, instance, resolveType) {
    const call = q.instanceCall(ast, instance);
    if (!call) return null;
    if (call.s.type === 'FunCall') return 'in';
    const declaration = q.findDecl(ast, instance);
    let type = declaration ? stripArrays(declaration.typeRef) : String(call.s.name || call.s.op || '').toLowerCase();
    let custom = q.findType(ast, type, resolveType);
    if (!custom && !declaration && typeof resolveType === 'function') {
      const resolved = resolveType(call.s.type === 'FunCall' ? call.s.instance : call.s.name || type);
      if (resolved && resolved.type === 'FunctionDecl') custom = resolved;
    }
    let inputs;
    if (custom && custom.type === 'FunctionBlockDecl') {
      inputs = custom.blocks
        .filter((section) => section.kind === 'VAR_INPUT' || section.kind === 'VAR_IN_OUT')
        .flatMap((section) => section.vars.map((variable) => variable.name));
    } else if (custom && custom.type === 'FunctionDecl') {
      inputs = (custom.blocks || [])
        .filter((section) => section.kind === 'VAR_INPUT')
        .flatMap((section) => section.vars.map((variable) => variable.name));
    } else {
      const pins = block.pinsOf(type);
      inputs = pins ? pins.i.slice() : call.s.type === 'FunCall' ? ['in'] : [];
    }

    // Match the renderer: when a custom type has no declared input pins, the first
    // input SCOPE (or explicit input argument) becomes the rung's default pin.
    const writesOutput = (nodes) => nodes.some(
      (node) => node.type === 'Coil' || (node.body && writesOutput(node.body)) ||
        (node.branches && node.branches.some((branch) => writesOutput(branch.body))),
    );
    for (let index = call.i + 1; index < call.list.length; index++) {
      const scope = call.list[index];
      if (scope.type !== 'Scope' || scope.instance !== instance) break;
      if (!writesOutput(scope.body) && !inputs.includes(scope.pin)) inputs.push(scope.pin);
    }
    (call.s.args || []).forEach((argument) => {
      if (!inputs.includes(argument.name)) inputs.push(argument.name);
    });
    return inputs.length ? inputs[0] : null;
  }

  function pinValueError(ast, pin, value, resolveType) {
    if (!PIN_VALUE.test(value)) return 'Value must be a literal or a variable/member reference';
    const enumLiteral = /^([A-Za-z_]\w*)#([A-Za-z_]\w*)$/.exec(value);
    if (enumLiteral) {
      const definition = q.findType(ast, enumLiteral[1], resolveType);
      if (definition && definition.type === 'EnumType' && !definition.values.includes(enumLiteral[2]))
        return `${enumLiteral[2]} is not a member of ${enumLiteral[1]}`;
    }
    const expected = pinType(ast, pin.b, pin.p, 'i', resolveType);
    if (!expected) return null;
    return compatibilityError(expected, literalInfo(value, ast, resolveType), ast, `${pin.b}.${pin.p}`, resolveType);
  }

  function pinConnectionError(ast, output, input, resolveType) {
    const sourceType = pinType(ast, output.b, output.p, 'o', resolveType);
    const targetType = pinType(ast, input.b, input.p, 'i', resolveType);
    return compatibilityError(targetType, sourceType ? typeInfo(ast, sourceType, resolveType) : null, ast,
      `${input.b}.${input.p}`, resolveType);
  }

  /** Add an empty FBD diagram, choosing a stable default name when none is supplied. */
  function addDiagram(ast, requestedName) {
    const diagrams = q.diagramsOf(ast);
    let name = String(requestedName || '').trim();
    if (!name) {
      let index = 1;
      do name = `diagram${index++}`;
      while (diagrams.some((diagram) => diagram.name === name));
    }
    if (!IDENT.test(name)) return { error: 'Enter a valid diagram name' };
    if (diagrams.some((diagram) => diagram.name === name))
      return { error: `Diagram ${name} already exists` };
    const diagram = { type: 'Diagram', name, body: [] };
    ast.items.push(diagram);
    return { diagram };
  }

  function install(ed) {
    const { els, sel } = ed;
    let layoutDocument = layoutMeta.normalizeDocument(null);
    let pendingVariable = null;
    let selectedWire = null;
    let activeDiagramName = null;
    const resolveType = (name) => (typeof ed.resolveType === 'function' ? ed.resolveType(name) : null);

    els.bt.innerHTML = optGroups(BLOCK_GROUPS, (fn) => `<option value="${fn}">${fn}</option>`);
    els.bt.value = 'add';
    els.bty.innerHTML = optGroups(
      block.NUM_TYPES,
      (type) => `<option value="${type}">${type.toUpperCase()}</option>`,
    );
    els.bty.value = DEFAULT_TYPE;

    function selectedBlockType() {
      if (els.bt.value.indexOf('fn:') === 0) return els.bt.value.slice(3);
      return els.bt.value.indexOf('user:') === 0 ? els.bt.value.slice(5) : blockType(els.bt.value, els.bty.value);
    }

    function syncTypes(ast) {
      if (!ast) return;
      const previous = els.bt.value;
      const customTypes = [];
      const functions = [];
      const seenTypes = new Set();
      const includeType = (item) => {
        if (!item || (item.type !== 'FunctionBlockDecl' && item.type !== 'FunctionDecl')) return;
        const key = String(item.name).toLowerCase();
        if (seenTypes.has(key)) return;
        seenTypes.add(key);
        (item.type === 'FunctionDecl' ? functions : customTypes).push(item);
      };
      (ast.items || []).forEach(includeType);
      if (typeof ed.projectTypes === 'function') (ed.projectTypes() || []).forEach(includeType);
      els.bt.innerHTML =
        optGroups(BLOCK_GROUPS, (fn) => `<option value="${fn}">${fn}</option>`) +
        (customTypes.length
          ? `<optgroup label="User-defined function blocks">${customTypes
              .map((item) => `<option value="user:${html(item.name)}">${html(item.name)}</option>`)
              .join('')}</optgroup>`
          : '') +
        (functions.length
          ? `<optgroup label="Functions">${functions
              .map((item) => `<option value="fn:${html(item.name)}">${html(item.name)}</option>`)
              .join('')}</optgroup>`
          : '');
      const available = Array.from(els.bt.options || []).some((option) => option.value === previous);
      els.bt.value = available ? previous : 'add';
      syncType();
    }

    const syncType = () => {
      const custom = els.bt.value.indexOf('user:') === 0 || els.bt.value.indexOf('fn:') === 0;
      els.bty.disabled = custom || !isTyped(els.bt.value);
    };
    els.bt.addEventListener('change', syncType);
    syncType();

    function describePin(pin) {
      if (!pin) {
        if (els.pinType) els.pinType.textContent = 'Select a function-block input or output pin';
        return;
      }
      const ast = ed.tryParse();
      const type = ast && pinType(ast, pin.b, pin.p, pin.d, resolveType);
      if (els.pinType)
        els.pinType.textContent = `${pin.b}.${pin.p} · ${type || 'type not declared'} · ${pin.d === 'i' ? 'input' : 'output'}`;
      if (type) {
        els.pv.placeholder = pin.d === 'i' ? `${type} literal or variable reference` : 'variable/member reference';
        els.pv.title = pin.d === 'i'
          ? `Enter a ${type} literal or a variable/member reference of compatible type`
          : `Enter a variable/member reference compatible with ${type}`;
      } else {
        els.pv.placeholder = pin.d === 'i' ? 'literal or variable reference' : 'variable/member reference';
        els.pv.title = pin.d === 'i'
          ? 'A Boolean, numeric, time, string, enum literal or a variable/member reference'
          : 'A variable/member reference that receives this output';
      }
    }

    /** Highlights the selected pin and enables the buttons that fit its direction. */
    function markPin() {
      els.view.querySelectorAll('circle.pin.sel').forEach((c) => c.classList.remove('sel'));
      const pin = sel.pin;
      const c = pin
        ? els.view.querySelector(
            `circle.pin[data-b="${pin.b}"][data-p="${pin.p}"][data-d="${pin.d}"]`,
          )
        : null;
      if (c) c.classList.add('sel');
      const ast = pin && pin.ld ? ed.tryParse() : null;
      const rungDriven = !!(
        pin && pin.ld && pin.d === 'i' && ast && ladderMainInput(ast, pin.b, resolveType) === pin.p
      );
      // Set/Clear value handles both := inputs and => output assignments. The
      // main input is not editable because its value comes from the rung wire.
      els.pset.disabled = els.pclr.disabled = !pin || rungDriven;
      // Everything attached to a ladder pin (its SCOPEs and a direct value) can be cleared at once.
      const net = pin && pin.ld && ast ? pinNetwork(ast, pin) : null;
      if (els.pnet)
        els.pnet.disabled = !(net && (net.scopes.length || net.hasArg || net.hasOutput));
      els.view.querySelectorAll('.nethit.netsel').forEach((r) => r.classList.remove('netsel'));
      const square =
        pin && pin.net
          ? els.view.querySelector(
              `.nethit[data-b="${pin.b}"][data-p="${pin.p}"][data-d="${pin.d}"]`,
            )
          : null;
      if (square) square.classList.add('netsel');
      // The legacy Assign output button remains FBD-only; Set value handles both modes.
      els.pasg.disabled = !(pin && pin.d === 'o' && !pin.ld);
      describePin(pin);
      if (rungDriven && els.pinType) els.pinType.textContent += ' · driven by rung';
    }

    function selectedDiagram(ast) {
      const diagrams = q.diagramsOf(ast);
      if (sel.line) {
        const match = diagrams.find(
          (diagram) =>
            diagram.line === sel.line || diagram.body.some((statement) => statement.line === sel.line),
        );
        if (match) return match;
      }
      if (activeDiagramName) {
        const active = diagrams.find((diagram) => diagram.name === activeDiagramName);
        if (active) return active;
      }
      if (selectedWire) {
        const wired = diagrams.find((diagram) => diagram.name === selectedWire.diagram);
        if (wired) return wired;
      }
      return diagrams[diagrams.length - 1] || null;
    }

    function diagramForBlock(ast, blockName) {
      return q.diagramsOf(ast).find((diagram) => {
        const keys = layoutMeta.diagramCallKeys(diagram);
        return diagram.body.some(
          (statement, index) =>
            statement.type === 'FbCall' &&
            (statement.name === blockName || keys[index] === blockName),
        );
      }) || null;
    }

    function diagramMeta(name) {
      if (!layoutDocument.diagrams[name]) layoutDocument.diagrams[name] = layoutMeta.emptyDiagram();
      return layoutDocument.diagrams[name];
    }

    function moveVariableColumnSlot(diagramName, direction, fromIndex, toIndex) {
      const meta = diagramMeta(diagramName);
      const slotsKey = direction === 'input' ? 'inputSlots' : 'outputSlots';
      const orderKey = direction === 'input' ? 'inputOrder' : 'outputOrder';
      const slots = Array.isArray(meta[slotsKey]) ? meta[slotsKey] : [];
      const next = layoutMeta.moveVariableSlot(slots, fromIndex, toIndex);
      if (!next) return false;
      meta[slotsKey] = next;
      // Keep the original compact order field populated for older sidecar readers.
      meta[orderKey] = next.filter(Boolean);
      activeDiagramName = diagramName;
      notifyLayoutChange();
      return true;
    }

    /**
     * A move redraws the whole diagram, which replaces the focused row or arrow with a new
     * element and drops keyboard focus. Without this the arrow keys (or Enter on an arrow) work
     * once and then stop. Focus goes back to the same variable, on the same control, in its
     * new slot, so the move can be repeated.
     */
    function moveVariableAndKeepFocus(control, diagramName, direction, fromIndex, toIndex) {
      const row = control.closest && control.closest('.fbd-variable-row');
      const variable = row && row.getAttribute('data-variable');
      const delta = control.getAttribute && control.getAttribute('data-delta');
      const moved = moveVariableColumnSlot(diagramName, direction, fromIndex, toIndex);
      if (!moved || !variable || typeof view.querySelectorAll !== 'function') return moved;
      const again = Array.from(view.querySelectorAll('.fbd-variable-row')).find(
        (candidate) =>
          candidate.getAttribute('data-variable') === variable &&
          candidate.getAttribute('data-direction') === direction &&
          candidate.getAttribute('data-diagram') === diagramName,
      );
      if (!again) return moved;
      const target = delta
        ? Array.from(again.querySelectorAll('.fbd-variable-move')).find(
            (arrow) => arrow.getAttribute('data-delta') === delta,
          ) || again
        : again;
      if (typeof target.focus === 'function') {
        try {
          target.focus({ preventScroll: true });
        } catch (error) {
          target.focus();
        }
      }
      return moved;
    }

    function notifyLayoutChange() {
      if (typeof ed.onLayoutUpdate === 'function') ed.onLayoutUpdate();
      if (typeof ed.update === 'function') ed.update();
    }

    function updateLayoutButton(ast) {
      if (!els.fbdLayoutMode) return;
      const diagram = ast && selectedDiagram(ast);
      const meta = diagram && layoutDocument.diagrams[diagram.name];
      const free = !!(meta && meta.layout === 'free');
      els.fbdLayoutMode.disabled = !diagram;
      els.fbdLayoutMode.textContent = free ? 'Lock layout' : 'Unlock layout';
      els.fbdLayoutMode.title = diagram
        ? `${diagram.name}: ${free ? 'return to automatic locked layout' : 'enable free block placement and variable columns'}`
        : 'Select an FBD diagram first';
      if (els.fbdRouteReset) els.fbdRouteReset.disabled = !free || !selectedWire;
      if (els.fbdAutoArrange) {
        els.fbdAutoArrange.disabled = !diagram || !free;
        els.fbdAutoArrange.title = diagram
          ? (free ? 'Automatically arrange blocks and optimize their connections' : 'Unlock this diagram to use Auto-arrange')
          : 'Select an FBD diagram first';
      }
    }

    function setInputVariable(pin, name) {
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const valueError = pinValueError(ast, pin, name, resolveType);
      if (valueError) return ed.note(valueError);
      const changed = ed.rewrite((next) => {
        const call = callOf(next, pin.b);
        if (!call) return false;
        edit.setArg(call.s, pin.p, name);
      });
      if (changed) ed.info(`Connected ${name} to ${pin.b}.${pin.p}`);
      return changed;
    }

    function assignOutputVariable(pin, name) {
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      if (!REF.test(name)) return ed.note('Type a variable or member reference');
      const targetType = q.typeOfReference(ast, name, resolveType);
      const sourceType = pinType(ast, pin.b, pin.p, 'o', resolveType);
      const error = compatibilityError(targetType, sourceType ? typeInfo(ast, sourceType, resolveType) : null, ast, name, resolveType);
      if (error) return ed.note(error);
      const changed = ed.rewrite((next) => {
        const call = callOf(next, pin.b);
        if (!call) return false;
        if (call.d) {
          // In an FBD diagram a variable is written by one output: move it away
          // from any other pin that used to write it.
          call.d.body.forEach((statement) => {
            if (statement.type === 'FbCall' && statement.outputs)
              statement.outputs = statement.outputs.filter((output) => output.target !== name);
          });
        } else {
          // A ladder output is either wired through a SCOPE or assigned with =>.
          // Replacing the connection removes the older SCOPE for this pin.
          edit.removeScopesOf(call.list, pin.b, pin.p);
          call.s.outputs = (call.s.outputs || []).filter((output) => output.name !== pin.p);
        }
        call.s.outputs = call.s.outputs || [];
        call.s.outputs.push({ name: pin.p, target: name });
      });
      if (changed) ed.info(`Assigned ${pin.b}.${pin.p} to ${name}`);
      return changed;
    }

    function clickVariable(name, direction, diagramName) {
      if (diagramName) activeDiagramName = diagramName;
      selectVariableRow(name, direction, diagramName);
      const ast = ed.tryParse();
      const pinDiagram = sel.pin && ast && diagramForBlock(ast, sel.pin.b);
      if (diagramName && sel.pin && (!pinDiagram || pinDiagram.name !== diagramName)) sel.pin = null;
      sel.line = 0;
      const pin = sel.pin;
      if (direction === 'input' && pin && pin.d === 'i' && !pin.ld) return setInputVariable(pin, name);
      if (direction === 'output' && pin && pin.d === 'o' && !pin.ld) return assignOutputVariable(pin, name);
      updateLayoutButton(ast);
      pendingVariable = { name, direction, diagram: diagramName || null };
      ed.info(
        direction === 'input'
          ? `Variable ${name} selected: click a block input pin to connect it, or press Del to delete it`
          : `Variable ${name} selected: click a block output pin to assign it, or press Del to delete it`,
      );
      return true;
    }

    /** The data types offered as one-click choices in the Add variable dialog. */
    const COMMON_VARIABLE_TYPES = ['BOOL', 'INT', 'DINT', 'REAL', 'TIME', 'STRING'];

    /** `input1`, `input2`... : the first name that is not declared yet. */
    function suggestVariableName(ast, direction) {
      const base = direction === 'input' ? 'input' : 'output';
      let index = 1;
      while (q.isDeclared(ast, `${base}${index}`)) index++;
      return `${base}${index}`;
    }

    /** User-defined data types (structures, enumerations...) declared in this file. */
    function declaredTypeNames(ast) {
      const names = [];
      const add = (item) => {
        if (item && (item.type === 'FunctionBlockDecl' || /Type$/.test(item.type || '')) && item.name && names.indexOf(item.name) < 0)
          names.push(item.name);
      };
      (ast.items || []).forEach(add);
      if (typeof ed.projectTypes === 'function') (ed.projectTypes() || []).forEach(add);
      return names;
    }

    function variableNameError(ast, name) {
      if (!name) return 'Enter a name for the variable';
      if (!IDENT.test(name)) return validation.MESSAGES.identOnly;
      if (q.isDeclared(ast, name)) return 'That variable name is already declared';
      return '';
    }

    function variableTypeError(typeRef) {
      if (!typeRef) return 'Choose or type a data type';
      if (!IDENT.test(typeRef)) return 'Enter a simple IEC or user-defined type name';
      return '';
    }

    /** Declares the variable in its VAR_INPUT / VAR_OUTPUT section and refreshes the diagram. */
    function commitVariable(direction, diagramName, variableName, variableType) {
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const nameError = variableNameError(ast, variableName);
      if (nameError) return ed.note(nameError);
      const typeError = variableTypeError(variableType);
      if (typeError) return ed.note(typeError);
      const kind = direction === 'input' ? 'VAR_INPUT' : 'VAR_OUTPUT';
      activeDiagramName = diagramName || activeDiagramName;
      const changed = ed.rewrite((next) => {
        let section = next.items.find((item) => item.type === 'VarBlock' && item.kind === kind);
        if (!section) {
          section = { type: 'VarBlock', kind, retain: false, persistent: false, vars: [] };
          const first = next.items.findIndex((item) => item.type === 'VarBlock');
          next.items.splice(first < 0 ? 0 : first, 0, section);
        }
        section.vars.push({ type: 'VarDecl', name: variableName, address: null, typeRef: variableType, init: null });
      });
      if (changed) ed.info(`Added ${variableName} to ${kind}`);
      return changed;
    }

    /**
     * The "+" button of a variable column. The application shows its own dialog (not the
     * browser's prompt) so the name is validated as you type and the type is a click away.
     * Resolves to true when a variable was added.
     */
    function addVariableFromColumn(direction, diagramName, anchor) {
      const doc = els.view && els.view.ownerDocument;
      if (!dialogUi || !doc || typeof doc.createElement !== 'function') return Promise.resolve(false);
      const ast = ed.tryParse();
      if (!ast) {
        ed.note(validation.MESSAGES.fixText);
        return Promise.resolve(false);
      }
      const isInput = direction === 'input';
      const kind = isInput ? 'VAR_INPUT' : 'VAR_OUTPUT';
      const userTypes = declaredTypeNames(ast);
      const chips = [{ label: 'Common', items: COMMON_VARIABLE_TYPES.map((value) => ({ value })) }];
      if (userTypes.length) chips.push({ label: 'Your types', items: userTypes.map((value) => ({ value })) });
      return dialogUi.open(doc, {
        anchor,
        title: isInput ? 'Add input variable' : 'Add output variable',
        subtitle: isInput
          ? 'Declare a value that enters this program. Wire it to any block input pin.'
          : 'Declare a value that leaves this program. Assign any block output pin to it.',
        badge: kind,
        tone: isInput ? 'input' : 'output',
        confirmLabel: 'Add variable',
        fields: [
          {
            id: 'name',
            label: 'Name',
            value: suggestVariableName(ast, direction),
            placeholder: isInput ? 'e.g. start_button' : 'e.g. valve_open',
            help: 'Letters, digits and _ only. Must not start with a digit.',
            validate: (value) => {
              // The source can change while the dialog is open; check against the latest text.
              const latest = ed.tryParse() || ast;
              return variableNameError(latest, value);
            },
          },
          {
            id: 'type',
            label: 'Data type',
            value: 'BOOL',
            placeholder: 'BOOL',
            help: 'Pick a common type, or type any IEC type (LREAL, WORD...) or one of your own.',
            chips,
            validate: (value) => variableTypeError(value),
          },
        ],
      }).then((values) => {
        if (!values) return false;
        return !!commitVariable(direction, diagramName, values.name, values.type);
      });
    }

    /** Highlight the variable row and focus it so Delete acts on that variable. */
    function selectVariableRow(name, direction, diagramName) {
      clearVariableSelection();
      if (!view || typeof view.querySelectorAll !== 'function') return;
      const row = Array.from(view.querySelectorAll('.fbd-variable-row')).find(
        (candidate) =>
          candidate.getAttribute('data-variable') === name &&
          candidate.getAttribute('data-direction') === direction &&
          (!diagramName || candidate.getAttribute('data-diagram') === diagramName),
      );
      if (!row) return;
      if (row.classList) row.classList.add('sel');
      if (typeof row.focus === 'function') {
        try {
          row.focus({ preventScroll: true });
        } catch (error) {
          row.focus();
        }
      }
    }

    function clearVariableSelection() {
      if (!view || typeof view.querySelectorAll !== 'function') return;
      view.querySelectorAll('.fbd-variable-row.sel').forEach((row) => {
        if (row.classList) row.classList.remove('sel');
      });
    }

    /**
     * Rename a variable in its VAR_INPUT/VAR_OUTPUT column with the in-app dialog. The old
     * name is accepted so an unchanged value is harmless; every other name is checked
     * against the latest parsed source.
     */
    function renameVariableFromColumn(oldName, diagramName, anchor, direction) {
      const doc = els.view && els.view.ownerDocument;
      if (!dialogUi || !doc || typeof doc.createElement !== 'function') return Promise.resolve(false);
      const isInput = direction === 'input';
      const checkName = (value) => {
        if (!value) return 'Enter a name for the variable';
        if (value === oldName) return '';
        if (!IDENT.test(value)) return validation.MESSAGES.identOnly;
        const latest = ed.tryParse();
        if (!latest) return validation.MESSAGES.fixText;
        if (q.isDeclared(latest, value)) return 'That variable name is already declared';
        return '';
      };
      return dialogUi
        .open(doc, {
          anchor,
          title: isInput ? 'Rename input variable' : 'Rename output variable',
          subtitle: 'The new name is written back to the VAR block and all of its uses.',
          badge: isInput ? 'VAR_INPUT' : 'VAR_OUTPUT',
          tone: isInput ? 'input' : 'output',
          confirmLabel: 'Rename',
          fields: [
            {
              id: 'name',
              label: 'Name',
              value: oldName,
              placeholder: 'variable name',
              help: 'Letters, digits and _ only. Must stay unique in this file.',
              validate: checkName,
            },
          ],
        })
        .then((values) => {
          if (!values) return false;
          const newName = values.name;
          if (newName === oldName) return false;
          const error = checkName(newName);
          if (error) return ed.note(error);
          activeDiagramName = diagramName || activeDiagramName;
          pendingVariable = null;
          layoutDocument = layoutMeta.renameVariable(layoutDocument, oldName, newName);
          const changed = ed.rewrite((next) => edit.renameAll(next, oldName, newName));
          if (changed) ed.info(`Renamed ${oldName} to ${newName}`);
          return changed;
        });
    }

    /** Delete a variable from its column and remove its FBD connections and assignments. */
    function deleteVariableFromColumn(name, diagramName) {
      clearVariableSelection();
      activeDiagramName = diagramName || activeDiagramName;
      pendingVariable = null;
      const changed = ed.rewrite((ast) => edit.removeVariable(ast, name));
      if (changed) ed.info(`Deleted variable ${name}`);
      return changed;
    }

    function consumeVariablePin(b, p, d) {
      if (!pendingVariable) return false;
      const currentAst = ed.tryParse();
      const diagram = currentAst && diagramForBlock(currentAst, b);
      if (diagram) activeDiagramName = diagram.name;
      updateLayoutButton(currentAst);
      const pending = pendingVariable;
      if ((pending.direction === 'input' && d !== 'i') || (pending.direction === 'output' && d !== 'o'))
        return false;
      pendingVariable = null;
      const pin = { b, p, d };
      if (d === 'i') setInputVariable(pin, pending.name);
      else assignOutputVariable(pin, pending.name);
      return true;
    }

    function renameLayoutBlock(oldName, newName) {
      const ast = ed.tryParse();
      const diagram = ast && selectedDiagram(ast);
      if (!diagram) return;
      layoutDocument = layoutMeta.renameBlock(layoutDocument, diagram.name, oldName, newName);
      if (typeof ed.onLayoutUpdate === 'function') ed.onLayoutUpdate();
    }

    function setLayoutDocument(document) {
      layoutDocument = layoutMeta.normalizeDocument(document);
      pendingVariable = null;
      selectedWire = null;
      activeDiagramName = null;
      updateLayoutButton(ed.tryParse());
    }

    function getLayoutDocument() {
      return layoutDocument;
    }

    /** Stable serialized snapshot used by the editor's shared Undo/Redo history. */
    function getLayoutHistorySnapshot() {
      return layoutMeta.serialize(layoutDocument);
    }

    /** Restores graphical metadata without changing the FBD source text. */
    function restoreLayoutHistorySnapshot(snapshot) {
      layoutDocument = snapshot ? layoutMeta.parse(snapshot) : layoutMeta.normalizeDocument(null);
      pendingVariable = null;
      selectedWire = null;
      activeDiagramName = null;
      updateLayoutButton(ed.tryParse());
    }

    function syncLayoutDocument() {
      const ast = ed.tryParse();
      if (ast) layoutDocument = layoutMeta.syncWithAst(layoutDocument, ast);
      return layoutDocument;
    }

    function autoArrangeFreeLayout() {
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const diagram = selectedDiagram(ast);
      if (!diagram) return ed.note('Select an FBD diagram first');
      const meta = diagramMeta(diagram.name);
      if (meta.layout !== 'free') return ed.note('Unlock the FBD diagram before using Auto-arrange');
      if (!fbdRenderer || typeof fbdRenderer.autoArrangeFbd !== 'function')
        return ed.note('Auto-arrange is unavailable in this editor build');

      const types = {};
      (ast.items || []).filter((item) => item.type === 'VarBlock').forEach((section) => {
        (section.vars || []).forEach((variable) => { types[variable.name] = variable.typeRef; });
      });
      const result = fbdRenderer.autoArrangeFbd(diagram, types, {
        resolveType: typeof ed.resolveType === 'function' ? ed.resolveType : null,
      });
      if (!result || !Object.keys(result.positions || {}).length)
        return ed.note('There are no function blocks to arrange in this diagram');

      activeDiagramName = diagram.name;
      meta.blocks = result.positions;
      // The VAR_OUTPUT column stays where the user put it. Only when the arranged
      // blocks no longer fit in front of it does it move, and then only as far as needed.
      if (Number.isFinite(result.right)) {
        const needed = result.right + (result.outputColumnGap || 90);
        meta.outputColumnX = Math.max(Number.isFinite(meta.outputColumnX) ? meta.outputColumnX : 0, needed);
      }
      // Manual bends are reset as part of Auto-arrange so the new block geometry can
      // be routed from scratch. A single Undo restores both the previous positions
      // and the previous hand-adjusted routes.
      meta.wires = {};
      selectedWire = null;
      notifyLayoutChange();
      updateLayoutButton(ed.tryParse());
      ed.info(`${diagram.name}: automatically arranged ${Object.keys(result.positions).length} blocks and optimized wire routing. Undo restores the previous layout.`);
      return true;
    }

    function toggleLayout() {
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const diagram = selectedDiagram(ast);
      if (!diagram) return ed.note('Select an FBD diagram first');
      activeDiagramName = diagram.name;
      const meta = diagramMeta(diagram.name);
      meta.layout = meta.layout === 'free' ? 'locked' : 'free';
      selectedWire = null;
      notifyLayoutChange();
      updateLayoutButton(ed.tryParse());
      ed.info(`${diagram.name}: ${meta.layout === 'free' ? 'FBD (free) enabled' : 'FBD (locked) enabled'}`);
    }

    /** The global lock: unlock every diagram, or lock them all again when none is locked. */
    function toggleLayoutAll() {
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const diagrams = q.diagramsOf(ast);
      if (!diagrams.length) return ed.note('There is no FBD diagram.');
      const next = diagrams.some((d) => diagramMeta(d.name).layout !== 'free') ? 'free' : 'locked';
      diagrams.forEach((d) => (diagramMeta(d.name).layout = next));
      selectedWire = null;
      notifyLayoutChange();
      updateLayoutButton(ed.tryParse());
      ed.info(`All diagrams: FBD (${next}) enabled`);
    }

    function selectWire(diagram, key) {
      selectedWire = { diagram, key };
      activeDiagramName = diagram;
      els.view.querySelectorAll('.fbd-editable-wire.selected').forEach((path) => path.classList.remove('selected'));
      const selected = Array.from(els.view.querySelectorAll('.fbd-editable-wire')).find((path) => {
        const group = path.closest('.fbd-wire');
        return group && group.getAttribute('data-diagram') === diagram && group.getAttribute('data-wire') === key;
      });
      if (selected) selected.classList.add('selected');
      updateLayoutButton(ed.tryParse());
    }

    function clearSelection() {
      pendingVariable = null;
      selectedWire = null;
      if (sel.pin) {
        sel.pin = null;
        markPin();
      }
      els.view.querySelectorAll('.fbd-editable-wire.selected').forEach((path) => path.classList.remove('selected'));
      updateLayoutButton(ed.tryParse());
    }

    function resetSelectedRoute() {
      if (!selectedWire) return;
      const meta = layoutDocument.diagrams[selectedWire.diagram];
      if (meta && meta.wires) delete meta.wires[selectedWire.key];
      selectedWire = null;
      notifyLayoutChange();
    }

    if (els.fbdLayoutMode) els.fbdLayoutMode.addEventListener('click', toggleLayout);
    if (els.fbdAutoArrange) els.fbdAutoArrange.addEventListener('click', autoArrangeFreeLayout);
    if (els.fbdRouteReset) els.fbdRouteReset.addEventListener('click', resetSelectedRoute);

    /** Pin click: selecting opposite directions wires output to input after type checking. */
    function clickPin(b, p, d, ld) {
      if (ld) return clickLadderPin(b, p, d);
      const currentAst = ed.tryParse();
      const diagram = currentAst && diagramForBlock(currentAst, b);
      if (diagram) activeDiagramName = diagram.name;
      updateLayoutButton(currentAst);
      if (sel.pin && sel.pin.d !== d) {
        const output = d === 'o' ? { b, p } : sel.pin;
        const input = d === 'i' ? { b, p } : sel.pin;
        const ast = ed.tryParse();
        if (!ast) return ed.note(validation.MESSAGES.fixText);
        const error = pinConnectionError(ast, output, input, resolveType);
        if (error) return ed.note(error);
        const stitch = d === 'i' && !!(ed.fbdConnectActive && ed.fbdConnectActive());
        const done = ed.rewrite((next) => {
          const call = q.callNamed(next, input.b);
          if (!call) return false;
          edit.setArg(call.s, input.p, `${output.b}.${output.p}`);
        });
        // In the Connect tool one output pin keeps feeding the next input pins you click.
        if (done && stitch) {
          sel.pin = { b: output.b, p: output.p, d: 'o' };
          markPin();
        }
        return;
      }
      sel.pin = { b, p, d };
      if (d === 'i') {
        const ast = ed.tryParse();
        const call = ast && q.callNamed(ast, b);
        const arg = call && call.s.args.filter((x) => x.name === p)[0];
        els.pv.value = arg ? arg.value : '';
      } else {
        const ast = ed.tryParse();
        const call = ast && q.callNamed(ast, b);
        const output = call && (call.s.outputs || []).find((x) => x.name === p);
        els.pv.value = output ? output.target : '';
      }
      markPin();
      ed.info(
        `Pin ${b}.${p}` +
          (d === 'i'
            ? ': click an output pin to connect it, or type a compatible literal/variable and press Set value'
            : ': click an input pin to connect it, or type a variable reference and press Set value'),
      );
    }

    /** Selects a rung block pin so the shared value editor works in LD as well as FBD. */
    function clickLadderPin(b, p, d) {
      els.view.querySelectorAll('g.sel').forEach((g) => g.classList.remove('sel'));
      sel.clear();
      sel.pin = { b, p, d, ld: true };
      // Side-pin SCOPEs are drawn as separate rows. Selecting the pin circle should
      // select that same SCOPE in the source, just as selecting its continuation
      // square does. The square exists only for non-main SCOPE rows, so it also
      // keeps the main rung-driven pins from selecting unrelated inline logic.
      const ast = ed.tryParse();
      const call = ast && callOf(ast, b);
      const network = ast
        ? pinNetwork(ast, { b, p, d })
        : { scopes: [], hasArg: false, hasOutput: false };
      const scopes = network.scopes;
      if (d === 'i') {
        const arg = call && (call.s.args || []).find((x) => x.name === p);
        els.pv.value = arg ? arg.value : '';
      } else {
        const output = call && (call.s.outputs || []).find((x) => x.name === p);
        els.pv.value = output ? output.target : '';
      }
      const attached = scopes.length || network.hasArg || network.hasOutput;
      if (attached) sel.pin.net = true;
      els.del.disabled = !attached;
      ed.toolbar.sync();
      markPin();
      if (scopes.length && ed.source && typeof ed.source.select === 'function') {
        const lo = Math.min(...scopes.map((sc) => sc.line));
        const hi = Math.max(...scopes.map((sc) => sc.endLine || sc.line));
        // Mark explicitly as well: the painted source overlay does not emit a native
        // `select` event when the same pin is clicked twice. `mark` can resolve the SCOPE
        // back to its pin, so restore the exact pin afterwards for consistent
        // toolbar/Delete state even when several SCOPEs share the same pin.
        if (ed.selection && typeof ed.selection.mark === 'function')
          ed.selection.mark(lo, true);
        sel.pin = { b, p, d, ld: true, net: true };
        markPin();
        ed.source.select(lo, hi);
      } else if (!attached && call && selectMainPinNeighbours(ast, b, p, d)) {
        // A main pin has no SCOPE of its own: the rung wire runs through it, so what feeds it
        // (input) or what it feeds (output) is lit instead, like the logic of a side pin.
      } else if (attached && call && ed.source && typeof ed.source.select === 'function') {
        // A direct := or => assignment lives on the block-call line, so select
        // that source line when the user picks its pin circle.
        if (ed.selection && typeof ed.selection.mark === 'function')
          ed.selection.mark(call.s.line, true);
        sel.pin = { b, p, d, ld: true, net: true };
        markPin();
        ed.source.select(call.s.line, call.s.line);
      }
      ed.info(
        `Pin ${b}.${p}` +
          (d === 'i'
            ? ': type a compatible literal or variable and press Set value, or add a contact to drive it'
            : ': type a variable to assign this output, or add a coil to read it'),
      );
    }

    const callOf = (ast, name) => q.callNamed(ast, name) || q.instanceCall(ast, name);

    /**
     * Click on a main pin of a block in a rung (the one the rung wire runs through): lights the
     * elements that precede the block (main input) or follow it (main output), in the diagram
     * and in the text. Returns false when the pin is not a main pin or nothing is attached.
     */
    function selectMainPinNeighbours(ast, b, p, d) {
      if (!ast) return false;
      const main = d === 'i' ? ladderMainInput(ast, b, resolveType) : ladderMainOutput(ast, b, resolveType);
      if (main !== p) return false;
      const neighbours = ladderMainNeighbours(ast, b, d === 'i' ? -1 : 1);
      if (!neighbours.length) return false;
      neighbours.forEach((e) =>
        els.view
          .querySelectorAll(`g[data-line="${e.line}"]`)
          .forEach((g) => !g.classList.contains('fm') && g.classList.add('sel')),
      );
      const lo = Math.min(...neighbours.map((e) => e.line));
      const hi = Math.max(...neighbours.map((e) => e.endLine || e.line));
      if (ed.source && typeof ed.source.select === 'function') ed.source.select(lo, hi);
      return true;
    }

    /**
     * What is attached to a ladder pin: the SCOPEs that drive (input) or read (output) it,
     * and, for an input, a value given directly in the call. The pin the rung wire runs
     * through is the rung itself, so its value is not part of the pin's network.
     */
    function pinNetwork(ast, pin) {
      const scopes = q
        .flat(ast)
        .filter((e) => e.type === 'Scope' && e.instance === pin.b && e.pin === pin.p);
      const call = callOf(ast, pin.b);
      const hasArg =
        pin.d === 'i' && !!call &&
        ladderMainInput(ast, pin.b, resolveType) !== pin.p &&
        (call.s.args || []).some((x) => x.name === pin.p);
      const hasOutput =
        pin.d === 'o' && !!call &&
        (call.s.outputs || []).some((x) => x.name === pin.p);
      return { scopes, hasArg, hasOutput };
    }

    /** Source lines of every element nested in `list`, as a flat list of numbers. */
    function linesOf(list, out = []) {
      list.forEach((e) => {
        out.push(e.line);
        if (e.endLine) out.push(e.endLine);
        if (e.body) linesOf(e.body, out);
        if (e.branches) e.branches.forEach((br) => linesOf(br.body, out));
      });
      return out;
    }

    /**
     * Click on the little square of a pin row: selects the pin and the whole network
     * attached to it (every contact, coil and branch in its SCOPEs), so it can be deleted.
     */
    function selectNetwork(b, p, d) {
      clickLadderPin(b, p, d);
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const { scopes } = pinNetwork(ast, sel.pin);
      if (!scopes.length) return ed.info(`Nothing is attached to ${b}.${p}`);
      sel.pin.net = true;
      const lines = scopes.flatMap((sc) => linesOf(sc.body.concat([sc])));
      const lo = Math.min(...lines);
      const hi = Math.max(...lines);
      scopes.forEach((sc) =>
        linesOf(sc.body).forEach((n) =>
          els.view.querySelectorAll(`g[data-line="${n}"]`).forEach((g) => g.classList.add('sel')),
        ),
      );
      els.view.querySelectorAll('g.fm').forEach((g) => {
        const from = +g.getAttribute('data-from');
        const to = +g.getAttribute('data-to');
        if (from > lo && to < hi && lines.includes(from)) g.classList.add('sel');
      });
      els.del.disabled = false;
      markPin();
      if (ed.source) ed.source.select(lo, hi);
      ed.info(
        `Selected everything attached to ${b}.${p}: press Delete selected or Clear pin network to remove it`,
      );
    }

    /**
     * Shows a SCOPE that was picked in the text: the pin it belongs to (like a click on the little
     * square of the pin row) and the contacts, coils and branches in its body. Unlike
     * selectNetwork it leaves the text selection alone and covers only this one SCOPE. The
     * caller (selection.mark) runs markPin() afterwards, which draws the pin and its square.
     * Returns the pin circle, when the pin is drawn, so the caller can scroll to it.
     */
    function showScope(scope) {
      const b = scope.instance;
      const p = scope.pin;
      const circle = els.view.querySelector(`circle.pin[data-b="${b}"][data-p="${p}"]`);
      sel.pin = { b, p, d: circle ? circle.getAttribute('data-d') : 'i', ld: true, net: true };
      // The scope is a removable pin network even when it was selected from the text.
      els.del.disabled = false;
      // Only the outermost elements of the body are lit. Each of them already has a box that
      // covers what it contains (a BRANCH group covers its branches, contacts and JOIN), so
      // lighting the nested elements and branch paths too would stack several boxes.
      scope.body.forEach((e) =>
        els.view
          .querySelectorAll(`g[data-line="${e.line}"]`)
          .forEach((g) => !g.classList.contains('fm') && g.classList.add('sel')),
      );
      return circle;
    }

    /** Removes everything attached to the selected ladder pin: its SCOPEs and any direct value. */
    function clearNetwork() {
      const pin = sel.pin;
      if (!pin || !pin.ld) return ed.note('Select a function-block pin in a rung first');
      let removed = 0;
      const changed = ed.rewrite((ast) => {
        q.rungsOf(ast).forEach((rung) => {
          removed += edit.removeScopesOf(rung.body, pin.b, pin.p);
        });
        const call = callOf(ast, pin.b);
        if (call && pin.d === 'i' && ladderMainInput(ast, pin.b, resolveType) !== pin.p) {
          const before = (call.s.args || []).length;
          call.s.args = (call.s.args || []).filter((x) => x.name !== pin.p);
          removed += before - call.s.args.length;
        }
        if (call && pin.d === 'o') {
          const before = (call.s.outputs || []).length;
          call.s.outputs = (call.s.outputs || []).filter((x) => x.name !== pin.p);
          removed += before - call.s.outputs.length;
        }
        if (!removed) {
          ed.note(`Nothing is attached to ${pin.b}.${pin.p}`);
          return false;
        }
      });
      if (changed) ed.info(`Removed everything attached to ${pin.b}.${pin.p}`);
    }

    if (els.pnet) els.pnet.addEventListener('click', clearNetwork);

    els.pset.addEventListener('click', () => {
      const value = els.pv.value.trim();
      const pin = sel.pin;
      if (!pin) return ed.note('Select a function-block pin first');
      if (pin.d === 'o') return assignOutputVariable(pin, value);
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const error = pinValueError(ast, pin, value, resolveType);
      if (error) return ed.note(error);
      ed.rewrite((next) => {
        const call = callOf(next, pin.b);
        if (!call) return false;
        edit.setArg(call.s, pin.p, value);
      });
    });

    els.pclr.addEventListener('click', () => {
      const pin = sel.pin;
      if (!pin) return ed.note('Select a function-block pin first');
      ed.rewrite((ast) => {
        const call = callOf(ast, pin.b);
        if (!call) return false;
        if (pin.d === 'i') call.s.args = (call.s.args || []).filter((x) => x.name !== pin.p);
        else call.s.outputs = (call.s.outputs || []).filter((x) => x.name !== pin.p);
      });
    });

    els.pasg.addEventListener('click', () => {
      const name = els.nm.value.trim();
      const pin = sel.pin;
      if (!pin || pin.d !== 'o' || pin.ld) return ed.note('Select an FBD output pin first');
      if (!REF.test(name)) return ed.note('Type the variable name in the name field first');
      const ast = ed.tryParse();
      if (!ast) return ed.note(validation.MESSAGES.fixText);
      const targetType = q.typeOfReference(ast, name, resolveType);
      const sourceType = pinType(ast, pin.b, pin.p, 'o', resolveType);
      const error = compatibilityError(targetType, sourceType ? typeInfo(ast, sourceType, resolveType) : null, ast, name, resolveType);
      if (error) return ed.note(error);
      const changed = ed.rewrite((next) => {
        const call = q.callNamed(next, pin.b);
        if (!call) return false;
        call.s.outputs = call.s.outputs || [];
        call.s.outputs.push({ name: pin.p, target: name });
      });
      if (changed) els.nm.value = '';
    });

    if (els.fbdAddDiagram) els.fbdAddDiagram.addEventListener('click', () => {
      const requestedName = els.nm.value;
      const ok = ed.rewrite((ast) => {
        const result = addDiagram(ast, requestedName);
        if (result.error) {
          ed.note(result.error);
          return false;
        }
        activeDiagramName = result.diagram.name;
      });
      if (ok) els.nm.value = '';
    });

    function targetDiagram(ast) {
      const diagrams = q.diagramsOf(ast);
      let diagram = null;
      if (sel.line) diagrams.forEach((item) => {
        if (item.line === sel.line || item.body.some((statement) => statement.line === sel.line)) diagram = item;
      });
      diagram = diagram || diagrams[diagrams.length - 1];
      if (!diagram) {
        diagram = { type: 'Diagram', name: 'diagram1', body: [] };
        ast.items.push(diagram);
      }
      return diagram;
    }

    function nameInUse(ast, name) {
      return q.isDeclared(ast, name) || q.diagramsOf(ast).some((diagram) =>
        diagram.body.some((statement) => statement.type === 'FbCall' && statement.name === name),
      ) || q.flat(ast).some((node) => node.instance === name);
    }

    els.fbadd.addEventListener('click', () => {
      const type = selectedBlockType();
      const isFunctionCall = els.bt.value.indexOf('fn:') === 0;
      let name = els.nm.value.trim();
      const base = (isFunctionCall ? type : els.bt.value.indexOf('user:') === 0 ? type : els.bt.value).toLowerCase();
      const ok = ed.rewrite((ast) => {
        const definition = q.findType(ast, type, resolveType);
        if (!definition && (els.bt.value.indexOf('user:') === 0 || isFunctionCall)) {
          ed.note(`${isFunctionCall ? 'Function' : 'Function-block type'} ${type} is no longer declared`);
          return false;
        }
        if (isFunctionCall) {
          if (definition.type !== 'FunctionDecl') {
            ed.note(`${type} is not a function`);
            return false;
          }
          targetDiagram(ast).body.push({ type: 'FbCall', name: type, args: [], outputs: [] });
          return;
        }
        if (!name) {
          let number = 1;
          while (nameInUse(ast, `${base}${number}`)) number++;
          name = `${base}${number}`;
        }
        if (!IDENT.test(name)) {
          ed.note(validation.MESSAGES.identOnly);
          return false;
        }
        if (nameInUse(ast, name)) {
          ed.note('That instance name is already in use');
          return false;
        }
        targetDiagram(ast).body.push({ type: 'FbCall', name, args: [], outputs: [] });
        edit.declareVar(ast, name, type, TIMER_TYPES.test(type) ? 'T#1s' : null);
      });
      if (ok) {
        els.nm.value = '';
        const ast = ed.tryParse();
        const call = ast && q.callNamed(ast, name);
        if (call) ed.selection.pick(call.s.line);
      }
    });

    const view = els.view;

    /**
     * Right-click: the diagram under (or nearest to) the pointer becomes the selected one, so
     * that \"Add...\" in the context menu adds to the diagram the user clicked in rather than to
     * the last one. A click on one of the diagram's own parts already selects that diagram.
     */
    const VICINITY = 60;
    function diagramAtPoint(ast, clientX, clientY) {
      if (!view.querySelectorAll) return null;
      let best = null;
      let bestDistance = Infinity;
      view.querySelectorAll('.bframe[data-block-line]').forEach((frame) => {
        const line = Number(frame.getAttribute('data-block-line'));
        const diagram = q.diagramsOf(ast).find((item) => item.line === line);
        if (!diagram) return;
        const box = frame.getBoundingClientRect();
        const dx = Math.max(box.left - clientX, 0, clientX - box.right);
        const dy = Math.max(box.top - clientY, 0, clientY - box.bottom);
        const distance = Math.hypot(dx, dy);
        if (distance < bestDistance) {
          best = diagram;
          bestDistance = distance;
        }
      });
      return bestDistance <= VICINITY ? best : null;
    }
    if (view && typeof view.addEventListener === 'function')
    view.addEventListener(
      'contextmenu',
      (event) => {
        if (ed.mode.get() !== 'fbd') return;
        const x = event.clientX;
        const y = event.clientY;
        // Runs before the context menu opens (its timer is scheduled after this one).
        setTimeout(() => {
          const ast = ed.tryParse();
          const diagram = ast && diagramAtPoint(ast, x, y);
          if (!diagram) return;
          const inside = (item) => item.line === sel.line || item.body.some((statement) => statement.line === sel.line);
          if (sel.line && inside(diagram)) return;
          activeDiagramName = diagram.name;
          ed.selection.pick(diagram.line);
        }, 0);
      },
      true,
    );

    // Free-layout canvas interactions: drag blocks, adjust wire segments and add/reset bends.
    let pointerAction = null;
      if (view && typeof view.addEventListener === 'function') {
  
      function svgPoint(event) {
        const svgRoot = view.querySelector('svg');
        if (!svgRoot) return { x: event.clientX, y: event.clientY };
        if (typeof svgRoot.createSVGPoint === 'function' && svgRoot.getScreenCTM) {
          const point = svgRoot.createSVGPoint();
          point.x = event.clientX;
          point.y = event.clientY;
          const matrix = svgRoot.getScreenCTM();
          if (matrix) {
            const mapped = point.matrixTransform(matrix.inverse());
            return { x: mapped.x, y: mapped.y };
          }
        }
        const bounds = svgRoot.getBoundingClientRect();
        return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      }
  
      function pathData(points) {
        return points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join(' ');
      }
  
      function redrawWireGroup(group, handleGroup, points) {
        const d = pathData(points);
        const encoded = JSON.stringify(points);
        group.querySelectorAll('.fbd-editable-wire, .fbd-wire-hit').forEach((path) => {
          path.setAttribute('d', d);
          path.setAttribute('data-points', encoded);
        });
        handleGroup.setAttribute('data-points', encoded);
        let obstacles = [];
        try { obstacles = JSON.parse(handleGroup.getAttribute('data-obstacles') || '[]'); } catch (_) { obstacles = []; }
        const endpointColumnKind = handleGroup.getAttribute('data-endpoint-obstacle') || '';
        handleGroup.querySelectorAll('.fbd-route-handle').forEach((handle) => {
          const index = Number(handle.getAttribute('data-segment'));
          const a = points[index];
          const b = points[index + 1];
          if (!a || !b) return;
          handle.setAttribute('cx', (a.x + b.x) / 2);
          handle.setAttribute('cy', (a.y + b.y) / 2);
          const axis = handle.getAttribute('data-axis');
          const movement = layoutMeta.segmentMovementRange(points, index, axis, obstacles, 160, endpointColumnKind);
          const title = handle.querySelector('title');
          if (title) {
            title.textContent = axis === 'y'
              ? `Move wire segment up ${Math.round(movement.negative)}px or down ${Math.round(movement.positive)}px`
              : `Move wire segment left ${Math.round(movement.negative)}px or right ${Math.round(movement.positive)}px`;
          }
        });
      }

      function variableDropPinAt(clientX, clientY, direction) {
        const doc = view.ownerDocument;
        if (!doc || typeof doc.elementFromPoint !== 'function') return null;
        const target = doc.elementFromPoint(clientX, clientY);
        const pin = target && target.closest && target.closest('circle.pin');
        if (!pin) return null;
        const expected = direction === 'input' ? 'i' : 'o';
        return pin.getAttribute('data-d') === expected ? pin : null;
      }

      function clearVariableDragPreview(action) {
        (action.slots || []).forEach((slot) => {
          slot.removeAttribute('transform');
          slot.classList.remove('fbd-variable-drop-target', 'fbd-variable-dragging');
        });
        if (action.pinTarget) action.pinTarget.classList.remove('fbd-variable-pin-target');
        if (action.indicator && action.indicator.parentNode) action.indicator.parentNode.removeChild(action.indicator);
        action.indicator = null;
      }

      /**
       * Marks the cell the dragged variable will land in. The neighbouring slots slide by one row
       * to open a gap, so the slot element at the target index has already moved away from the
       * landing position. The marker is therefore its own rectangle, drawn at that slot's
       * original geometry, which is exactly where the drop puts the variable.
       * Returns false when the DOM cannot build one (the caller falls back to a class).
       */
      function showVariableDropIndicator(action) {
        const slot = action.slots[action.targetIndex];
        const column = action.column;
        const doc = view.ownerDocument;
        if (!slot || !column || !doc || typeof doc.createElementNS !== 'function') return false;
        if (typeof slot.querySelector !== 'function' || typeof column.insertBefore !== 'function') return false;
        const bg = slot.querySelector('.fbd-variable-row-bg, .fbd-variable-placeholder-bg');
        if (!bg) return false;
        if (!action.indicator) {
          action.indicator = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
          action.indicator.setAttribute('class', 'fbd-variable-drop-indicator');
          action.indicator.setAttribute('pointer-events', 'none');
          column.insertBefore(action.indicator, action.slots[0]);
        }
        ['x', 'y', 'width', 'height', 'rx'].forEach((name) => {
          const value = bg.getAttribute(name);
          if (value != null) action.indicator.setAttribute(name, value);
        });
        return true;
      }

      function updateVariableDragPreview(action, point, event) {
        const dx = point.x - action.start.x;
        const dy = point.y - action.start.y;
        if (!action.dragging && Math.hypot(dx, dy) < 5) return;
        action.dragging = true;
        event.preventDefault();

        const dropPin = variableDropPinAt(event.clientX, event.clientY, action.direction);
        if (action.pinTarget && action.pinTarget !== dropPin)
          action.pinTarget.classList.remove('fbd-variable-pin-target');
        action.pinTarget = dropPin;
        if (dropPin) dropPin.classList.add('fbd-variable-pin-target');

        if (dropPin) {
          action.targetIndex = action.fromIndex;
        } else {
          let closestIndex = action.fromIndex;
          let closestDistance = Infinity;
          // The cell is dragged by the point where it was grabbed, so the slot it covers is
          // decided by the cell's own centre, not by the pointer (which can be near its edge).
          const cellCenter = Number.isFinite(action.startClientY)
            ? action.slotCenters[action.fromIndex] + (event.clientY - action.startClientY)
            : event.clientY;
          action.slotCenters.forEach((center, index) => {
            const distance = Math.abs(cellCenter - center);
            if (distance < closestDistance) {
              closestDistance = distance;
              closestIndex = index;
            }
          });
          action.targetIndex = closestIndex;
        }

        const rowStep = Number(action.column.getAttribute('data-row-step')) || 34;
        action.slots.forEach((slot, index) => {
          slot.classList.remove('fbd-variable-drop-target');
          if (slot === action.group) {
            slot.classList.add('fbd-variable-dragging');
            slot.setAttribute('transform', `translate(${dx} ${dy})`);
            return;
          }
          slot.classList.remove('fbd-variable-dragging');
          let shift = 0;
          if (action.targetIndex > action.fromIndex && index > action.fromIndex && index <= action.targetIndex)
            shift = -rowStep;
          else if (action.targetIndex < action.fromIndex && index >= action.targetIndex && index < action.fromIndex)
            shift = rowStep;
          if (shift) slot.setAttribute('transform', `translate(0 ${shift})`);
          else slot.removeAttribute('transform');
        });
        if (dropPin) {
          if (action.indicator) action.indicator.setAttribute('class', 'fbd-variable-drop-indicator fbd-variable-drop-indicator-hidden');
        } else if (action.slots[action.targetIndex]) {
          if (showVariableDropIndicator(action)) action.indicator.setAttribute('class', 'fbd-variable-drop-indicator');
          else action.slots[action.targetIndex].classList.add('fbd-variable-drop-target'); // no DOM to draw in
        }
      }
  
      /**
       * A block may travel between the VAR_INPUT column (data-min-x) and the VAR_OUTPUT
       * column (data-max-x). Both limits are solid: the block stops at the edge instead
       * of passing through. A missing attribute means that side is unbounded.
       */
      function clampBlockX(group, wanted) {
        const read = (name) => {
          const raw = group.getAttribute(name);
          if (raw === null || raw === undefined || raw === '') return null;
          const value = Number(raw);
          return Number.isFinite(value) ? value : null;
        };
        const min = read('data-min-x') || 0;
        const max = read('data-max-x');
        let next = Math.max(min, wanted);
        if (max !== null) next = Math.min(Math.max(min, max), next);
        return next;
      }

      /** Wires that end in the VAR_OUTPUT column are re-routed on drop, so fade them while it moves. */
      function setOutputWiresDimmed(dimmed) {
        if (typeof view.querySelectorAll !== 'function') return;
        Array.from(view.querySelectorAll('.fbd-wire[data-wire*="->@output."]')).forEach((wire) => {
          if (wire.classList) wire.classList[dimmed ? 'add' : 'remove']('fbd-wire-dim');
        });
      }

      function clearColumnDragPreview(action) {
        if (!action || !action.group) return;
        action.group.removeAttribute('transform');
        if (action.svgEl && action.svgWidth)
          action.svgEl.setAttribute('width', String(action.svgWidth));
        if (action.group.classList) {
          action.group.classList.remove('fbd-column-dragging');
          action.group.classList.remove('fbd-column-blocked');
        }
        setOutputWiresDimmed(false);
      }

      /** Grow the SVG canvas while the output column is dragged past its old right edge. */
      function growColumnDragCanvas(action, nextX) {
        const svg = action.svgEl;
        if (!svg || !action.svgWidth) return;
        const needed = Math.ceil(nextX + (action.columnWidth || 146) + 30);
        const width = Math.max(action.svgWidth, needed);
        if (svg.getAttribute('width') !== String(width)) svg.setAttribute('width', String(width));
      }

      /** Move the VAR_OUTPUT column to `nextX` (diagram coordinates) and keep keyboard focus on its handle. */
      function setOutputColumnX(diagramName, nextX) {
        const meta = layoutDocument.diagrams[diagramName];
        if (!meta || meta.layout !== 'free' || !Number.isFinite(nextX)) return false;
        if (meta.outputColumnX === nextX) return false;
        meta.outputColumnX = nextX;
        activeDiagramName = diagramName;
        notifyLayoutChange();
        return true;
      }

      // Cross-drag in locked FBD mode: drag a block onto another DIAGRAM and the call moves
      // to the end of that diagram. Free mode keeps its in-diagram positional drag.
      let diagramMove = null;
      let swallowDiagramMoveClick = false;
      const diagramMoveDoc = view.ownerDocument;

      function diagramMoveTargets(ast, sourceDiagram) {
        return q
          .diagramsOf(ast)
          .filter((diagram) => diagram.name !== sourceDiagram)
          .map((diagram) => {
            const el = view.querySelector(`rect.bframe[data-block-line="${diagram.line}"]`);
            return el
              ? { el, name: diagram.name, rect: el.getBoundingClientRect() }
              : null;
          })
          .filter(Boolean);
      }

      function clearDiagramMoveTargets() {
        view.querySelectorAll('.fbd-diagram-drop-target').forEach((el) => {
          el.classList.remove('fbd-diagram-drop-target');
        });
      }

      function resetDiagramMove(d) {
        if (!d) return;
        d.sourceEl.classList.remove('fbd-block-diagram-dragging', 'fbd-block-diagram-flip');
        d.sourceEl.style.transform = '';
        d.sourceEl.style.pointerEvents = '';
        clearDiagramMoveTargets();
      }

      function startDiagramMove(event, sourceEl) {
        const line = Number(sourceEl.getAttribute('data-line'));
        const diagram = sourceEl.getAttribute('data-diagram');
        const ast = ed.tryParse();
        if (!line || !ast) return false;
        const targets = diagramMoveTargets(ast, diagram);
        if (!targets.length) return false;
        const rect = sourceEl.getBoundingClientRect();
        const viewRect = view.getBoundingClientRect();
        event.preventDefault();
        diagramMove = {
          sourceEl,
          sourceLine: line,
          sourceDiagram: diagram,
          startX: event.clientX,
          startY: event.clientY,
          active: false,
          target: null,
          rect,
          targets,
          minDx: viewRect.left - rect.left + 6,
          maxDx: viewRect.right - rect.right - 6,
          minDy: viewRect.top - rect.top + 6,
          maxDy: viewRect.bottom - rect.bottom - 6,
        };
        if (diagramMove.maxDx < diagramMove.minDx) diagramMove.minDx = diagramMove.maxDx = 0;
        if (diagramMove.maxDy < diagramMove.minDy) diagramMove.minDy = diagramMove.maxDy = 0;
        diagramMoveDoc.addEventListener('pointermove', onDiagramMove);
        diagramMoveDoc.addEventListener('pointerup', onDiagramMoveUp);
        diagramMoveDoc.addEventListener('pointercancel', onDiagramMoveCancel);
        if (event.pointerId !== undefined && sourceEl.setPointerCapture) {
          try {
            sourceEl.setPointerCapture(event.pointerId);
          } catch (e) {
            // Pointer capture is an optimization; document listeners still handle the drag.
          }
        }
        return true;
      }

      /**
       * The diagram frame under the pointer. Read the frames' live rectangles rather than the
       * ones captured at drag start: scrolling the pane during a drag must not leave the drop
       * target at a stale place.
       */
      function diagramTargetAt(event) {
        const d = diagramMove;
        if (!d) return null;
        for (const candidate of d.targets) {
          const r = candidate.el.getBoundingClientRect();
          candidate.rect = r;
          if (
            event.clientX >= r.left &&
            event.clientX <= r.right &&
            event.clientY >= r.top &&
            event.clientY <= r.bottom
          )
            return candidate;
        }
        return null;
      }

      function setDiagramTarget(target) {
        const d = diagramMove;
        if (!d || target === d.target) return;
        clearDiagramMoveTargets();
        d.target = target;
        if (target) target.el.classList.add('fbd-diagram-drop-target');
      }

      function onDiagramMove(event) {
        const d = diagramMove;
        if (!d) return;
        const dx = Math.max(d.minDx, Math.min(d.maxDx, event.clientX - d.startX));
        const dy = Math.max(d.minDy, Math.min(d.maxDy, event.clientY - d.startY));
        if (!d.active) {
          if (Math.hypot(dx, dy) < 6) return;
          d.active = true;
          event.preventDefault();
          d.sourceEl.classList.add('fbd-block-diagram-dragging');
          d.sourceEl.style.pointerEvents = 'none';
        }
        event.preventDefault();
        d.sourceEl.style.transform = `translate(${dx}px, ${dy}px)`;
        setDiagramTarget(diagramTargetAt(event));
      }

      function finishDiagramMove(commit) {
        const d = diagramMove;
        diagramMove = null;
        if (!d) return;
        diagramMoveDoc.removeEventListener('pointermove', onDiagramMove);
        diagramMoveDoc.removeEventListener('pointerup', onDiagramMoveUp);
        diagramMoveDoc.removeEventListener('pointercancel', onDiagramMoveCancel);
        if (!d.active) {
          resetDiagramMove(d);
          return;
        }
        swallowDiagramMoveClick = true;
        setTimeout(() => (swallowDiagramMoveClick = false), 350);
        if (commit && d.target) {
          const oldRect = d.sourceEl.getBoundingClientRect();
          const targetName = d.target.name;
          const changed = ed.rewrite((ast) => {
            if (!edit.moveFbdBlockToDiagram(ast, d.sourceLine, targetName)) return false;
            try {
              IL.parse(IL.print(ast));
            } catch (e) {
              ed.note('That move would make the diagram invalid');
              return false;
            }
            return true;
          });
          if (changed) {
            const el = view.querySelector(`g.fbd-block[data-line="${d.sourceLine}"]`);
            const now = el && el.getBoundingClientRect();
            if (!el || !now) return;
            const fdx = oldRect.left - now.left;
            const fdy = oldRect.top - now.top;
            if (Math.abs(fdx) >= 0.5 || Math.abs(fdy) >= 0.5) {
              el.classList.add('fbd-block-diagram-flip');
              el.style.transform = `translate(${fdx}px, ${fdy}px)`;
              el.getBoundingClientRect();
              const win = diagramMoveDoc.defaultView;
              const nextFrame =
                win && win.requestAnimationFrame
                  ? win.requestAnimationFrame.bind(win)
                  : (fn) => setTimeout(fn, 16);
              nextFrame(() => {
                el.style.transform = '';
              });
              setTimeout(() => {
                el.classList.remove('fbd-block-diagram-flip');
                el.style.transform = '';
              }, 300);
            }
            return;
          }
          resetDiagramMove(d);
          return;
        }
        d.sourceEl.classList.remove('fbd-block-diagram-dragging');
        d.sourceEl.classList.add('fbd-block-diagram-shifting');
        d.sourceEl.style.transform = '';
        setTimeout(() => resetDiagramMove(d), 110);
      }

      function onDiagramMoveUp(event) {
        // A quick drag can end without a final pointermove over the target. Resolve the frame
        // from the release point as well, so the drop is not lost.
        if (diagramMove && diagramMove.active && event)
          setDiagramTarget(diagramTargetAt(event));
        finishDiagramMove(true);
      }
      function onDiagramMoveCancel() {
        finishDiagramMove(false);
      }

      view.addEventListener(
        'click',
        (event) => {
          if (!swallowDiagramMoveClick) return;
          swallowDiagramMoveClick = false;
          event.preventDefault();
          event.stopPropagation();
        },
        true,
      );

      // Take the cross-diagram block drag in the capture phase, before the free-layout
      // handlers decide what a press means. This keeps the gesture working even when another
      // handler has already claimed the event for a different FBD interaction.
      view.addEventListener(
        'pointerdown',
        (event) => {
          if (!ed.crossDragEnabled || event.button !== 0 || event.shiftKey) return;
          const block = event.target.closest && event.target.closest('g.fbd-block');
          if (!block || event.target.classList.contains('pin')) return;
          if (event.target.closest('g[data-in-pin], g[data-out-target]')) return;
          const name = block.getAttribute('data-diagram');
          const meta = diagramMeta(name);
          if (!meta || meta.layout === 'free') return;
          if (startDiagramMove(event, block)) event.stopPropagation();
        },
        true,
      );

      view.addEventListener('pointerdown', (event) => {
        const handle = event.target.closest && event.target.closest('.fbd-route-handle');
        if (handle) {
          const handleGroup = handle.closest('.fbd-wire-handles');
          if (!handleGroup) return;
          const routeId = handleGroup.getAttribute('data-route-id');
          const diagramName = handleGroup.getAttribute('data-diagram');
          const group = view.querySelector(`.fbd-wire[data-route-id="${routeId}"][data-diagram="${diagramName}"]`);
          if (!group) return;
          const meta = layoutDocument.diagrams[diagramName];
          if (!meta || meta.layout !== 'free') return;
          activeDiagramName = diagramName;
          let points;
          try { points = JSON.parse(handleGroup.getAttribute('data-points')); } catch (_) { return; }
          let obstacles = [];
          try { obstacles = JSON.parse(handleGroup.getAttribute('data-obstacles') || '[]'); } catch (_) { obstacles = []; }
          pointerAction = {
            kind: 'wire',
            group,
            handleGroup,
            points,
            changed: false,
            obstacles,
            endpointColumnKind: handleGroup.getAttribute('data-endpoint-obstacle') || '',
            index: Number(handle.getAttribute('data-segment')),
            axis: handle.getAttribute('data-axis'),
            start: svgPoint(event),
            diagram: diagramName,
            key: handleGroup.getAttribute('data-wire'),
            originX: Number(handleGroup.getAttribute('data-origin-x')) || 0,
            originY: Number(handleGroup.getAttribute('data-origin-y')) || 0,
          };
          handle.setPointerCapture && handle.setPointerCapture(event.pointerId);
          event.preventDefault();
          return;
        }

        const columnHandle = event.target.closest && event.target.closest('.fbd-variable-column-handle');
        if (columnHandle) {
          const diagramName = columnHandle.getAttribute('data-diagram');
          const meta = layoutDocument.diagrams[diagramName];
          if (!meta || meta.layout !== 'free') return;
          const column = columnHandle.closest('.fbd-variable-column');
          if (!column) return;
          const startX = Number(columnHandle.getAttribute('data-column-x'));
          if (!Number.isFinite(startX)) return;
          const minAttr = Number(columnHandle.getAttribute('data-min-x'));
          const maxAttr = Number(columnHandle.getAttribute('data-max-x'));
          activeDiagramName = diagramName;
          const svgEl = column.ownerSVGElement || columnHandle.ownerSVGElement || null;
          const svgWidth =
            svgEl && typeof svgEl.getAttribute === 'function'
              ? Number(svgEl.getAttribute('width')) || 0
              : 0;
          pointerAction = {
            kind: 'column',
            group: column,
            handle: columnHandle,
            start: svgPoint(event),
            x: startX,
            nextX: startX,
            minX: Number.isFinite(minAttr) ? minAttr : 0,
            maxX: Number.isFinite(maxAttr) ? maxAttr : Infinity,
            svgEl,
            svgWidth,
            columnWidth: Number(column.getAttribute('data-column-width')) || 146,
            diagram: diagramName,
          };
          columnHandle.setPointerCapture && columnHandle.setPointerCapture(event.pointerId);
          // Dragging must not start a text selection or scroll the canvas on touch.
          event.preventDefault();
          return;
        }

        if (event.target.closest && event.target.closest('.fbd-variable-move')) return;
        const variableRow = event.target.closest && event.target.closest('.fbd-variable-row');
        if (variableRow) {
          const diagramName = variableRow.getAttribute('data-diagram');
          const meta = layoutDocument.diagrams[diagramName];
          if (!meta || meta.layout !== 'free') return;
          const column = variableRow.closest('.fbd-variable-column');
          if (!column) return;
          const slots = Array.from(column.querySelectorAll('.fbd-variable-slot'));
          const fromIndex = Number(variableRow.getAttribute('data-slot-index'));
          const slotCenters = slots.map((slot) => {
            const rect = slot.getBoundingClientRect();
            return (rect.top + rect.bottom) / 2;
          });
          if (!Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex >= slots.length) return;
          activeDiagramName = diagramName;
          pointerAction = {
            kind: 'variable',
            group: variableRow,
            column,
            slots,
            slotCenters,
            start: svgPoint(event),
            startClientY: event.clientY,
            direction: variableRow.getAttribute('data-direction'),
            diagram: diagramName,
            fromIndex,
            targetIndex: fromIndex,
            dragging: false,
            pinTarget: null,
          };
          variableRow.setPointerCapture && variableRow.setPointerCapture(event.pointerId);
          return;
        }
  
        const blockGroup = event.target.closest && event.target.closest('g.fbd-block');
        if (!blockGroup || event.target.classList.contains('pin')) return;
        const diagramName = blockGroup.getAttribute('data-diagram');
        const meta = diagramMeta(diagramName);
        if (!meta) return;
        if (meta.layout !== 'free') {
          // Locked diagrams only accept this drag as a cross-diagram move, never free positioning.
          if (
            ed.crossDragEnabled &&
            !event.shiftKey &&
            !(event.target.closest && event.target.closest('g[data-in-pin], g[data-out-target]'))
          )
            startDiagramMove(event, blockGroup);
          return;
        }
        activeDiagramName = diagramName;
        const point = svgPoint(event);
        // A pin's own variable / constant (input side) and the variable an output pin feeds are
        // drawn inside the block, but they are separate selectable items. Pressing on one must
        // stay a click (so it can be selected, and deleted on its own); it only becomes a block
        // drag once the pointer really moves. Capturing the pointer right away would redirect the
        // click to the block and make these labels a mere part of the drag handle.
        const pinItem = !!(event.target.closest && event.target.closest('g[data-in-pin], g[data-out-target]'));
        pointerAction = {
          deferred: pinItem,
          pointerId: event.pointerId,
          kind: 'block',
          group: blockGroup,
          start: point,
          x: Number(blockGroup.getAttribute('data-x')) || 0,
          y: Number(blockGroup.getAttribute('data-y')) || 0,
          diagram: blockGroup.getAttribute('data-diagram'),
          name: blockGroup.getAttribute('data-fbd-block'),
          line: Number(blockGroup.getAttribute('data-line')) || 0,
        };
        if (!pinItem) blockGroup.setPointerCapture && blockGroup.setPointerCapture(event.pointerId);
        // Do not prevent the pointer's default action here: the click that follows
        // pointerup is what lets selection.js select this block for Delete.
      });
  
      view.addEventListener('pointermove', (event) => {
        if (!pointerAction) return;
        const point = svgPoint(event);
        const dx = point.x - pointerAction.start.x;
        const dy = point.y - pointerAction.start.y;
        if (pointerAction.kind === 'block') {
          if (pointerAction.deferred) {
            // Still a click on a pin variable until the pointer has clearly moved.
            if (Math.hypot(dx, dy) < 5) return;
            pointerAction.deferred = false;
            if (pointerAction.group.setPointerCapture && pointerAction.pointerId !== undefined)
              pointerAction.group.setPointerCapture(pointerAction.pointerId);
          }
          const nextX = clampBlockX(pointerAction.group, pointerAction.x + dx);
          pointerAction.group.setAttribute('transform', `translate(${nextX - pointerAction.x} ${dy})`);
        } else if (pointerAction.kind === 'column') {
          const action = pointerAction;
          const nextX = Math.round(Math.min(action.maxX, Math.max(action.minX, action.x + dx)));
          action.nextX = nextX;
          action.group.setAttribute('transform', `translate(${nextX - action.x} 0)`);
          growColumnDragCanvas(action, nextX);
          const blocked = nextX !== Math.round(action.x + dx);
          if (action.group.classList) {
            action.group.classList.add('fbd-column-dragging');
            // Accent while free, warning tone while a block is "body blocking" the column.
            action.group.classList[blocked ? 'add' : 'remove']('fbd-column-blocked');
          }
          setOutputWiresDimmed(true);
        } else if (pointerAction.kind === 'wire') {
          const { index, axis, group, handleGroup } = pointerAction;
          const delta = axis === 'x' ? dx : dy;
          const moved = layoutMeta.moveOrthogonalSegment(
            pointerAction.points, index, axis, delta, pointerAction.obstacles,
            pointerAction.endpointColumnKind,
          );
          // Advance the pointer baseline even when the geometry is at a hard
          // boundary. Otherwise every later move is measured from an obsolete
          // pointer coordinate and the handle can feel stuck after one rejected
          // drag event.
          pointerAction.start = point;
          if (!moved) return;
          const changed = moved.some((item, itemIndex) =>
            item.x !== pointerAction.points[itemIndex].x || item.y !== pointerAction.points[itemIndex].y,
          );
          if (!changed) return;
          pointerAction.points = moved;
          pointerAction.changed = true;
          redrawWireGroup(group, handleGroup, moved);
        } else if (pointerAction.kind === 'variable') {
          updateVariableDragPreview(pointerAction, point, event);
        }
      });
  
      function finishPointerAction(event) {
        if (!pointerAction) return;
        const action = pointerAction;
        if (
          action.kind === 'variable' &&
          event && event.type === 'pointerup' &&
          Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
        ) updateVariableDragPreview(action, svgPoint(event), event);
        pointerAction = null;
        const meta = layoutDocument.diagrams[action.diagram];
        if (action.kind === 'column') {
          clearColumnDragPreview(action);
          if (event && event.type === 'pointercancel') return;
          if (!meta || action.nextX === action.x) return;
          setOutputColumnX(action.diagram, action.nextX);
          return;
        }
        if (action.kind === 'variable') {
          clearVariableDragPreview(action);
          if (event && event.type === 'pointercancel') return;
          if (!action.dragging) return;
          if (action.pinTarget) {
            const pin = {
              b: action.pinTarget.getAttribute('data-b'),
              p: action.pinTarget.getAttribute('data-p'),
              d: action.pinTarget.getAttribute('data-d'),
            };
            if (action.direction === 'input') setInputVariable(pin, action.group.getAttribute('data-variable'));
            else assignOutputVariable(pin, action.group.getAttribute('data-variable'));
            return;
          }
          if (action.targetIndex !== action.fromIndex)
            moveVariableColumnSlot(action.diagram, action.direction, action.fromIndex, action.targetIndex);
          return;
        }
        if (!meta) return;
        if (action.kind === 'block') {
          const transform = action.group.getAttribute('transform') || '';
          const point = transform.match(/translate\(([-\d.]+)\s+([-\d.]+)\)/);
          const dx = point ? Number(point[1]) : 0;
          const dy = point ? Number(point[2]) : 0;
          const nextX = Math.max(0, clampBlockX(action.group, action.x + dx));
          const nextY = action.y + dy;
          action.group.removeAttribute('transform');

          // A click must not redraw the SVG: replacing the pressed element before
          // the browser dispatches click prevents selection.js from seeing it.
          // Only persist and redraw when the block actually changed position.
          if (nextX === action.x && nextY === action.y) return;
          meta.blocks[action.name] = { x: nextX, y: nextY };
          notifyLayoutChange();

          // A real drag does redraw the SVG, so its original click target is
          // replaced. Re-select the block after the redraw using its source line.
          if (action.line && ed.selection && typeof ed.selection.pick === 'function') {
            ed.selection.pick(action.line);
          }
          return;
        } else {
          if (!action.changed) return;
          meta.wires[action.key] = {
            bends: action.points.slice(1, -1).map((point) => ({
              x: point.x - action.originX,
              y: point.y - action.originY,
            })),
          };
        }
        notifyLayoutChange();
      }
      view.addEventListener('pointerup', finishPointerAction);
      view.addEventListener('pointercancel', finishPointerAction);
  
      view.addEventListener('dblclick', (event) => {
        // Ctrl/Cmd is the multi-select modifier: it must never add a bend by double-click.
        if (event.ctrlKey || event.metaKey) return;
        const path = event.target.closest && event.target.closest('.fbd-editable-wire, .fbd-wire-hit');
        if (!path) return;
        const group = path.closest('.fbd-wire');
        const diagramName = group && group.getAttribute('data-diagram');
        const meta = diagramName && layoutDocument.diagrams[diagramName];
        if (!meta || meta.layout !== 'free') return;
        let points;
        try { points = JSON.parse(path.getAttribute('data-points')); } catch (_) { return; }
        const next = layoutMeta.insertOrthogonalBend(points, svgPoint(event), 24);
        if (!next) return;
        const originX = Number(group.getAttribute('data-origin-x')) || 0;
        const originY = Number(group.getAttribute('data-origin-y')) || 0;
        meta.wires[group.getAttribute('data-wire')] = {
          bends: next.slice(1, -1).map((point) => ({
            x: point.x - originX,
            y: point.y - originY,
          })),
        };
        notifyLayoutChange();
        event.preventDefault();
      });

      view.addEventListener('click', (event) => {
        const handle = event.target.closest && event.target.closest('.fbd-route-handle');
        if (handle) {
          const handleGroup = handle.closest('.fbd-wire-handles');
          if (handleGroup) selectWire(handleGroup.getAttribute('data-diagram'), handleGroup.getAttribute('data-wire'));
          return;
        }
        const path = event.target.closest && event.target.closest('.fbd-editable-wire, .fbd-wire-hit');
        if (path) {
          const group = path.closest('.fbd-wire');
          if (group) selectWire(group.getAttribute('data-diagram'), group.getAttribute('data-wire'));
        }
      });
  
      view.addEventListener('click', (event) => {
        const move = event.target.closest && event.target.closest('.fbd-variable-move');
        if (move) {
          event.preventDefault();
          event.stopPropagation();
          const index = Number(move.getAttribute('data-slot-index'));
          const delta = Number(move.getAttribute('data-delta'));
          moveVariableAndKeepFocus(
            move, move.getAttribute('data-diagram'), move.getAttribute('data-direction'), index, index + delta,
          );
          return;
        }
        const add = event.target.closest && event.target.closest('.fbd-variable-add');
        if (!add) return;
        event.preventDefault();
        event.stopPropagation();
        addVariableFromColumn(add.getAttribute('data-direction'), add.getAttribute('data-diagram'), add);
      });

      view.addEventListener('keydown', (event) => {
        const variableRow = event.target.closest && event.target.closest('.fbd-variable-row');
        if (variableRow && event.key === 'Delete') {
          event.preventDefault();
          event.stopPropagation();
          deleteVariableFromColumn(
            variableRow.getAttribute('data-variable'),
            variableRow.getAttribute('data-diagram'),
          );
          return;
        }
        const columnHandle = event.target.closest && event.target.closest('.fbd-variable-column-handle');
        if (columnHandle && (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End')) {
          event.preventDefault();
          const diagramName = columnHandle.getAttribute('data-diagram');
          const current = Number(columnHandle.getAttribute('data-column-x'));
          const min = Number(columnHandle.getAttribute('data-min-x'));
          const max = Number(columnHandle.getAttribute('data-max-x'));
          if (!Number.isFinite(current)) return;
          const step = event.shiftKey ? 40 : 10;
          let wanted = current;
          if (event.key === 'ArrowLeft') wanted = current - step;
          else if (event.key === 'ArrowRight') wanted = current + step;
          else if (event.key === 'Home') wanted = min;
          else wanted = Math.min(max, current + 400);
          if (Number.isFinite(min)) wanted = Math.max(min, wanted);
          if (Number.isFinite(max)) wanted = Math.min(max, wanted);
          if (!setOutputColumnX(diagramName, Math.round(wanted))) return;
          // The redraw replaced the handle; put focus back so the key can repeat.
          const again = typeof view.querySelectorAll === 'function'
            ? Array.from(view.querySelectorAll('.fbd-variable-column-handle')).find(
                (candidate) => candidate.getAttribute('data-diagram') === diagramName)
            : null;
          if (again && typeof again.focus === 'function') {
            try { again.focus({ preventScroll: true }); } catch (error) { again.focus(); }
          }
          return;
        }
        const move = event.target.closest && event.target.closest('.fbd-variable-move');
        if (move && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          const index = Number(move.getAttribute('data-slot-index'));
          const delta = Number(move.getAttribute('data-delta'));
          moveVariableAndKeepFocus(
            move, move.getAttribute('data-diagram'), move.getAttribute('data-direction'), index, index + delta,
          );
          return;
        }
        const row = event.target.closest && event.target.closest('.fbd-variable-row');
        if (!row || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        const index = Number(row.getAttribute('data-slot-index'));
        moveVariableAndKeepFocus(
          row, row.getAttribute('data-diagram'), row.getAttribute('data-direction'),
          index, index + (event.key === 'ArrowUp' ? -1 : 1),
        );
      });
      // Clicking anywhere except a variable row drops the row highlight; a row that is
      // highlighted and focused can be deleted with Del.
      view.addEventListener(
        'pointerdown',
        (event) => {
          if (!(event.target.closest && event.target.closest('.fbd-variable-row')))
            clearVariableSelection();
        },
        true,
      );
      view.addEventListener('dblclick', (event) => {
        if (event.target.closest && event.target.closest('.fbd-variable-move')) return;
        const row = event.target.closest && event.target.closest('.fbd-variable-row');
        if (!row) return;
        event.preventDefault();
        event.stopPropagation();
        renameVariableFromColumn(
          row.getAttribute('data-variable'),
          row.getAttribute('data-diagram'),
          row,
          row.getAttribute('data-direction'),
        );
      });

    }

    const boundPinType = (ast, b, p, d) => pinType(ast, b, p, d, resolveType);
    const boundPinValueError = (ast, pin, value) => pinValueError(ast, pin, value, resolveType);
    const boundPinConnectionError = (ast, output, input) => pinConnectionError(ast, output, input, resolveType);
    const boundLadderMainInput = (ast, instance) => ladderMainInput(ast, instance, resolveType);

    return {
      markPin, clickPin, selectNetwork, showScope, clearNetwork, clearSelection, syncTypes, pinType: boundPinType, pinValueError: boundPinValueError, pinConnectionError: boundPinConnectionError, ladderMainInput: boundLadderMainInput,
      clickVariable, consumeVariablePin, setLayoutDocument, getLayoutDocument, getLayoutHistorySnapshot,
      restoreLayoutHistorySnapshot, syncLayoutDocument, toggleLayout, toggleLayoutAll, updateLayoutButton,
      renameLayoutBlock, selectWire, resetSelectedRoute, autoArrangeFreeLayout, get pendingVariable() { return pendingVariable; },
    };
  }

  return { install, BLOCK_GROUPS, isTyped, blockType, pinType, pinValueError, pinConnectionError, ladderMainInput, addDiagram };
});
