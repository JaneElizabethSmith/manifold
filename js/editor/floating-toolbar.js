/*
 * The floating toolbar and the other graphical replacements for the old button bar.
 *
 * The editor commands still live behind the controls of `#bar` (index.html keeps them as a
 * hidden command layer, so every command keeps one implementation and its enabled/disabled
 * state). This module is the only visible way to reach them:
 *
 *   - a floating tool strip (select, connect, branch, split, nest, fork, sync, add, more)
 *   - the "add element" palette and the "more" menu, both built from item lists below
 *   - a horizontal context menu on right-click
 *   - double-click renaming, Ctrl+Y / Delete shortcuts, and the format icon of the text pane
 *   - view option icons (line jumps, hide actions, return arrows, layout lock, auto-arrange)
 *   - the dashed "add a type" dock of a Declaration File and the empty project-file chooser
 */
(function (root) {
  'use strict';

  const ICONS = {
    select: '<path d="M5 3l11 7-5 1.5L8.5 17z"/>',
    connect: '<path d="M3 16l5-7 4 4 5-9"/><circle cx="3" cy="16" r="1.5"/><circle cx="17" cy="4" r="1.5"/>',
    add: '<path d="M10 4v12M4 10h12"/>',
    branch: '<path d="M3 10h5M8 10V5h9M8 10v5h9"/>',
    split: '<path d="M3 10h4M7 10l10-5M7 10l10 5"/>',
    nest: '<rect x="3" y="4" width="14" height="12" rx="1"/><path d="M6 10h3M9 10V8h5M9 10v3h5"/>',
    join: '<path d="M4 3v4l6 5 6-5V3"/><path d="M10 12v6"/>',
    fork: '<path d="M10 3v4M4 7h12M4 7v9M16 7v9"/>',
    sync: '<path d="M4 4v9M16 4v9M4 13h12M10 13v4M4 16h12"/>',
    more: '<circle cx="4" cy="10" r="1.3"/><circle cx="10" cy="10" r="1.3"/><circle cx="16" cy="10" r="1.3"/>',
    format: '<path d="M3 5h14M3 9h9M3 13h14M3 17h9"/>',
    jumps: '<path d="M2 12h5a3 3 0 0 1 6 0h5M10 3v4M10 13v4"/>',
    actions: '<rect x="3" y="4" width="7" height="12"/><rect x="12" y="6" width="5" height="3"/><path d="M12 13h5"/>',
    returns: '<path d="M6 4h8v12H6M6 16l-3-3M6 16l-3 3" transform="translate(0 -1)"/>',
    lock: '<rect x="4" y="9" width="12" height="8" rx="1"/><path d="M7 9V6a3 3 0 0 1 6 0v3"/>',
    unlock: '<rect x="4" y="9" width="12" height="8" rx="1"/><path d="M7 9V6a3 3 0 0 1 6 0"/>',
    nodes: '<path d="M2 10h16"/><circle cx="6" cy="10" r="2.2"/><circle cx="14" cy="10" r="2.2"/>',
    adapters: '<path d="M2 7h5v6H2zM13 7h5v6h-5zM7 8h6M7 12h6"/>',
    bundle: '<path d="M2 5h5c4 0 4 5 8 5h3M2 15h5c4 0 4-5 8-5"/>',
    ungroup: '<path d="M2 10h5c4 0 4-5 8-5h3M2 10h5c4 0 4 5 8 5h3"/>',
    outline: '<rect x="3" y="3" width="14" height="14" rx="2" stroke-dasharray="3 2"/><path d="M11 17l6-6M14 17l3-3"/>',
    arrange: '<rect x="3" y="3" width="6" height="5"/><rect x="11" y="9" width="6" height="5"/><path d="M6 8v3h5M3 17h14"/>',
  };
  const icon = (name) =>
    `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

  // Which tools each mode shows. `target` is the hidden command a tool maps to.
  const TOOLS = {
    ld: ['select', 'branch', 'split', 'join', 'nest', 'add', 'more'],
    fbd: ['select', 'connect', 'add', 'more'],
    sfc: ['select', 'add', 'fork', 'sync', 'more'],
    hd: ['select', 'connect', 'add', 'more'],
    proj: ['select', 'connect', 'add', 'more'],
  };
  const TOOL_INFO = {
    select: { title: 'Select element (Esc)' },
    connect: { title: 'Connect element', target: '#hdConnect' },
    branch: { title: 'Branch element: add a parallel branch beside the selection', target: '#ldBranch' },
    split: { title: 'Split element: add a parallel output branch', target: '#ldOutput' },
    join: { title: 'Join: insert a JOIN after the selected branch (the group splits there)', target: '#ldJoinBranch' },
    nest: { title: 'Nest: wrap the selection in a new nested parallel branch', target: '#ldNestBranch' },
    fork: { title: 'Fork elements: one transition that activates several steps' },
    sync: { title: 'Sync elements: one transition that joins several steps' },
    add: { title: 'Add element' },
    more: { title: 'Additional controls' },
  };

  // Ladder instruction op -> the AST node type it belongs to.
  const LADDER_BLOCK_TYPES = {
    TON: 'Timer', TOF: 'Timer', TP: 'Timer', TONR: 'Timer', TOFR: 'Timer', RTO: 'Timer', RTOR: 'Timer',
    CTU: 'Counter', CTD: 'Counter', CTUD: 'Counter',
    'R_TRIG': 'Trigger', 'F_TRIG': 'Trigger',
    SR: 'Bistable', RS: 'Bistable',
  };

  /**
   * Moves the FOR row at `targetLine` of the action at `actionLine` into a new SCOPE bound to
   * `instance.pin`. `targets` is left as an array (possibly empty) so the printer still works.
   */
  function applyScope(ast, actionLine, targetLine, instance, pin, Q) {
    const sf = Q.sfcAt(ast, actionLine);
    if (!sf || sf.k !== 'act') return false;
    const action = sf.n;
    const at = (action.targets || []).findIndex((t) => t.line === targetLine);
    if (at < 0) return false;
    const [target] = action.targets.splice(at, 1);
    action.scopes = action.scopes || [];
    action.scopes.push({ type: 'Scope', instance, pin, targets: [target], line: target.line });
    return true;
  }

  /** Keeps the pins (arguments or output assignments) whose name the new type still has. */
  function keepSharedPins(list, allowed) {
    if (!list || !list.length) return [];
    const names = new Set(allowed || []);
    return list.filter((x) => names.has(x.name));
  }

  /**
   * Changes the type of the block instance `name` to `type`. A ladder instruction (TON/CTU/...)
   * keeps its own op, which is what the source line shows (`TONR t_off(...)`); an FBD call
   * changes the declared type. Pins the new type shares with the old one (for example `PT`, which
   * every timer has) are kept; the rest are dropped.
   */
  function applyBlockType(ast, name, type, Q, pinsOf) {
    let pins = null;
    try {
      pins = pinsOf ? pinsOf(String(type).toLowerCase()) : null;
    } catch (e) {
      pins = null;
    }
    const ladderNode = Q
      .flat(ast)
      .find((n) => n.instance === name && ['Timer', 'Counter', 'Trigger', 'Bistable'].includes(n.type));
    if (ladderNode) {
      const oldOp = ladderNode.op;
      ladderNode.op = type;
      ladderNode.type = LADDER_BLOCK_TYPES[type] || ladderNode.type;
      ladderNode.args = keepSharedPins(ladderNode.args, pins && pins.i);
      if (ladderNode.outputs) ladderNode.outputs = keepSharedPins(ladderNode.outputs, pins && pins.o);
      // Keep the instance's declared type in step when it simply mirrors the instruction.
      const decl = Q.findDecl(ast, name);
      if (decl && decl.typeRef && String(decl.typeRef).toLowerCase() === String(oldOp).toLowerCase())
        decl.typeRef = type.toLowerCase();
      return true;
    }
    const call = Q.callNamed(ast, name) || Q.instanceCall(ast, name);
    if (!call) return false;
    const decl = Q.findDecl(ast, name);
    if (decl) decl.typeRef = type;
    if (call.s.type === 'FunCall') call.s.op = type;
    call.s.args = keepSharedPins(call.s.args, pins && pins.i);
    if (call.s.outputs) call.s.outputs = keepSharedPins(call.s.outputs, pins && pins.o);
    return true;
  }

  /**
   * The per-bundle adapter command, worded for the wire that is selected: a wire of an expanded
   * bundle (`bundleWire` false) offers to collapse it again; the collapsed plug/socket wire
   * (`bundleWire` true) offers to expand it. The action itself is the hidden button either way.
   */
  function adapterToggleItem(selected) {
    const collapsing = !!(selected && selected.bundle !== undefined && !selected.bundleWire);
    return {
      label: (collapsing ? 'Collapse' : 'Expand') + ' selected adapter',
      click: '#hdAdapterExpandOne',
    };
  }

  /** Whether the add-element menu should offer the ECC `Chart` items for this holon block. */
  function showsEccItems(block) {
    return !!block && block.type === 'BasicBlock';
  }

  function install(doc, ed) {
    const els = ed.els;
    const $ = (id) => doc.getElementById(id);
    const query = (sel) => doc.querySelector(sel);
    const viewpane = $('viewpane');
    const mode = () => ed.mode.get();
    const make = (tag, cls, text) => {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    // ------------------------------------------------------------ hidden command layer

    function setControl(id, value) {
      const control = $(id);
      if (!control) return;
      if (control.type === 'checkbox') control.checked = !!value;
      else control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const enabled = (selector) => {
      const b = query(selector);
      return !!b && !b.disabled;
    };

    /** Runs an item: apply the fixed values and the row inputs, then press the hidden control. */
    function run(item, values, shared) {
      const button = query(item.click);
      if (!button) return false;
      Object.keys(shared || {}).forEach((id) => setControl(id, shared[id]));
      Object.keys(item.set || {}).forEach((id) => setControl(id, item.set[id]));
      (item.inputs || []).forEach((input) => {
        const v = values[input.id + ':' + input.key];
        if (input.optional && (v === '' || v === undefined)) return;
        if (v !== undefined) setControl(input.id, v);
      });
      if (button.disabled) {
        ed.note(item.needs || 'Select an element in the diagram first.');
        return false;
      }
      button.click();
      return true;
    }

    // ------------------------------------------------------------ item lists

    const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
    const optionsOf = (id) => {
      const select = $(id);
      return select ? Array.from(select.options).filter((o) => o.value !== '' || o.text) : [];
    };
    const sel = (id, extra) => Object.assign({ id, kind: 'select' }, extra || {});
    const text = (id, placeholder, extra) => Object.assign({ id, kind: 'text', placeholder }, extra || {});

    function addItems() {
      const m = mode();
      const items = [];
      if (m === 'ld') {
        const skip = ['PAR', 'PARNEST', 'OUT', 'LD_MATH', 'LD_COMPARE', 'INS'];
        doc.querySelectorAll('#bar [data-k]').forEach((b) => {
          const k = b.getAttribute('data-k');
          if (skip.includes(k)) return;
          const titleEl = b.closest('.tool-cluster') && b.closest('.tool-cluster').querySelector('.tool-cluster-title');
          items.push({
            label: k === 'RUNG' ? 'New rung' : textOf(b),
            hint: b.title,
            group: k === 'RUNG' ? 'Rungs' : titleEl ? textOf(titleEl) : 'Elements',
            click: `#bar [data-k="${k}"]`,
            needs: 'Select a rung or element first.',
          });
        });
        optionsOf('ldMathOp').forEach((o) =>
          items.push({ label: `${o.text} (math)`, group: 'Instructions & blocks', set: { ldMathOp: o.value }, click: '#bar [data-k="LD_MATH"]' }),
        );
        optionsOf('ldCompareOp').forEach((o) =>
          items.push({ label: `${o.text} (compare)`, group: 'Instructions & blocks', set: { ldCompareOp: o.value }, click: '#bar [data-k="LD_COMPARE"]' }),
        );
        optionsOf('lop').forEach((o) =>
          items.push({ label: o.text, group: 'Function blocks', set: { lop: o.value }, click: '#bar [data-k="INS"]' }),
        );
        optionsOf('ldFbType')
          .filter((o) => o.value)
          .forEach((o) =>
            items.push({ label: o.text, group: 'User function blocks', set: { ldFbType: o.value }, click: '#ldFbAdd' }),
          );
      } else if (m === 'fbd') {
        const bt = $('bt');
        Array.from(bt ? bt.options : []).forEach((o) =>
          items.push({
            label: o.text,
            group: (o.parentElement && o.parentElement.label) || 'Functions & blocks',
            set: { bt: o.value },
            click: '#fbadd',
          }),
        );
      } else if (m === 'sfc') {
        items.push(
          {
            label: 'Chart',
            group: 'Chart & steps',
            hint: 'Add an empty CHART with this name',
            click: '#sfcAddChart',
            inputs: [text('nm', 'chart name', { label: 'chart name' })],
          },
          { label: 'Step', group: 'Chart & steps', click: '#asb' },
          {
            label: 'Transition',
            group: 'Chart & steps',
            click: '#atr',
            inputs: [sel('sto', { label: 'to' }), text('sc', 'condition', { label: 'condition' })],
            needs: 'Select a step first.',
          },
          {
            label: 'Action',
            group: 'Actions',
            hint: 'Add this action to the selected step',
            click: '#aact',
            inputs: [
              text('nm', 'action name / target', { label: 'action name / target' }),
              sel('sq', { label: 'qualifier' }),
              text('sc', 'time (timed qualifiers)', { key: 'time', label: 'time' }),
              text('sfcActionValue', 'assigned value', { label: 'assigned value' }),
            ],
            needs: 'Select a step first.',
          },
        );
      } else if (m === 'hd') {
        optionsOf('hdKind').forEach((o) =>
          items.push({ label: o.text, group: 'Interface & instances', set: { hdKind: o.value }, click: '#hdAdd', inputs: [text('hdName', 'name'), text('hdType', 'type', { optional: true })] }),
        );
        optionsOf('hdEventBlockType').forEach((o) =>
          items.push({ label: o.text, group: 'Event function blocks', hint: 'Predefined IEC 61499 event function block', set: { hdEventBlockType: o.value }, click: '#hdEventBlockAdd', inputs: [text('hdEventBlockName', 'instance name')] }),
        );
        // The ECC chart belongs to a BASIC block; a COMPOSITE (or SERVICE) block has none to add to.
        const hdAst = ed.tryParse ? ed.tryParse() : null;
        const hdBlock = hdAst && IEC.hdEdit && IEC.hdEdit.blockOf(hdAst);
        if (showsEccItems(hdBlock)) {
          items.push(
            { label: 'State', group: 'Chart (ECC)', click: '#eccAddStep', inputs: [text('eccStepName', 'state name'), { id: 'eccInitial', kind: 'check', label: 'initial' }] },
            { label: 'Transition', group: 'Chart (ECC)', click: '#eccAddTransition', inputs: [sel('eccTarget', { label: 'to' }), text('eccCondition', 'condition')], needs: 'Select a state first.' },
            { label: 'Action', group: 'Chart (ECC)', click: '#eccAddAction', inputs: [text('eccAlgorithm', 'algorithm'), text('eccEvents', 'output events')], needs: 'Select a state first.' },
          );
        }
      } else if (m === 'proj') {
        optionsOf('projKind').forEach((o) =>
          items.push({ label: o.text, group: 'Add', set: { projKind: o.value }, click: '#projAdd', inputs: [text('projName', 'name'), text('projArg', 'target / argument', { optional: true })] }),
        );
        items.push(
          { label: 'IEC 61131 configuration (cyclic)', group: 'Start a new file', click: '#projNewConfig' },
          { label: 'IEC 61499 system (events)', group: 'Start a new file', click: '#projNewSystem' },
        );
      }
      return items;
    }

    const rename = () => {
      const m = mode();
      return m === 'proj'
        ? { label: 'Rename', click: '#projRen', inputs: [text('projRn', 'new name', { sync: true })] }
        : { label: 'Rename', click: '#ren', inputs: [text('rn', 'new name', { sync: true })] };
    };

    function moreItems() {
      const m = mode();
      const common = [rename()];
      if (m === 'ld') {
        return common.concat([
          { label: 'Rung up', click: '#rup' },
          { label: 'Rung down', click: '#rdown' },
          { label: 'Move earlier', click: '#mvp' },
          { label: 'Move later', click: '#mvn' },
          { label: 'Flip type', hint: 'XIC/XIO/XIP/XIN, OTE/OTD/OTL/OTU/OTP/OTN', click: '#flip' },
          { label: 'Set timer preset', click: '#setpr', inputs: [text('pr', 'T#5s', { sync: true })] },
          { label: 'Set JOIN', click: '#ldSetJoin', inputs: [sel('ldJoinOp', { sync: true })] },
          { label: 'Set pin value', click: '#pset', inputs: [text('pv', 'literal or variable', { sync: true })] },
          { label: 'Clear pin value', click: '#pclr' },
          { label: 'Clear pin network', click: '#pnet' },
        ]);
      }
      if (m === 'fbd') {
        return common.concat([
          { label: 'Set pin value', click: '#pset', inputs: [text('pv', 'literal or variable', { sync: true })] },
          { label: 'Clear pin value', click: '#pclr' },
          { label: 'Assign output', click: '#pasg', inputs: [text('nm', 'variable')] },
          { label: 'Reset wire route', click: '#fbdRouteReset' },
        ]);
      }
      if (m === 'sfc') {
        return common.concat([
          { label: 'Make initial', click: '#sinit' },
          { label: 'Move earlier', click: '#mvp' },
          { label: 'Move later', click: '#mvn' },
          { label: 'Update transition', click: '#utr', inputs: [sel('sto', { sync: true, label: 'to' }), text('sc', 'condition', { sync: true })] },
          { label: 'Update action', click: '#uact', inputs: [sel('sq', { sync: true }), text('sc', 'time', { sync: true, key: 'time' }), text('sfcActionValue', 'value', { sync: true })] },
          { label: 'Update sync join', click: '#sfcUpdateJoin' },
        ]);
      }
      if (m === 'hd') {
        return common.concat([
          { label: 'Make state initial', click: '#eccMakeInitial' },
          { label: 'Update state', click: '#eccUpdateStep', inputs: [text('eccStepName', 'name', { sync: true })] },
          { label: 'Update transition', click: '#eccUpdateTransition', inputs: [sel('eccTarget', { sync: true }), text('eccCondition', 'condition', { sync: true })] },
          { label: 'Update action', click: '#eccUpdateAction', inputs: [text('eccAlgorithm', 'algorithm', { sync: true }), text('eccEvents', 'events', { sync: true })] },
          { label: 'VAR \u2192 algorithm', click: '#hdConnectVarToAlg' },
          { label: 'Algorithm \u2192 VAR', click: '#hdConnectAlgToVar' },
          { label: 'VAR \u2192 PORTS', click: '#hdConnectVarToPort' },
          { label: 'PORTS \u2192 VAR', click: '#hdConnectPortToVar' },
          { label: 'Bundle as adapter', click: '#hdBundleCreate' },
          { label: 'Ungroup bundle', click: '#hdBundleUngroup' },
          adapterToggleItem(ed.hd && ed.hd.selectedWire ? ed.hd.selectedWire() : null),
          { label: 'Reset wire route', click: '#hdRouteReset' },
          { label: 'Reset layout', click: '#hdResetLayout' },
        ]);
      }
      if (m === 'proj') {
        return common.concat([
          { label: 'Update field', click: '#projSet', inputs: [text('projVal', 'value', { sync: true })] },
          { label: 'Map to\u2026', click: '#projMap', inputs: [sel('projMapTarget', { label: 'target' })] },
          { label: 'Unmap', click: '#projUnmap' },
          { label: 'Move earlier', click: '#projEarlier' },
          { label: 'Move later', click: '#projLater' },
        ]);
      }
      return [];
    }

    // ------------------------------------------------------------ popovers

    const pop = make('div', 'ft-pop');
    pop.hidden = true;
    pop.setAttribute('role', 'dialog');
    viewpane.appendChild(pop);
    let popKind = null;

    function showPop(kind) {
      pop.hidden = false;
      popKind = kind;
      pop.classList.remove('ft-context');
      pop.style.left = '';
      pop.style.top = '';
      pop.style.right = '';
    }

    function closePop() {
      if (ed.hd && ed.hd.setPlacement && popKind === 'add') ed.hd.setPlacement(null);
      pop.hidden = true;
      pop.innerHTML = '';
      pop.classList.remove('ft-context');
      popKind = null;
      refresh();
    }

    /** One row of a palette/menu: the item's button, with its inputs when it has some. */
    function rowFor(item, shared) {
      const row = make('div', 'ft-row');
      const disabled = !!query(item.click) && query(item.click).disabled && !item.needs;
      const button = make('button', 'ft-item', item.label);
      button.type = 'button';
      if (item.hint) button.title = item.hint;
      if (disabled) button.classList.add('ft-off');
      row.appendChild(button);
      const controls = {};
      (item.inputs || []).forEach((input) => {
        input.key = input.key || '';
        const wrap = make('label', 'ft-field');
        const source = $(input.id);
        let control;
        if (input.kind === 'select') {
          control = make('select');
          const from = source ? Array.from(source.options) : [];
          from.forEach((o) => {
            const n = make('option', '', o.text);
            n.value = o.value;
            control.appendChild(n);
          });
          if (source) control.value = source.value;
          if (input.label) wrap.appendChild(make('span', '', input.label));
        } else if (input.kind === 'check') {
          control = make('input');
          control.type = 'checkbox';
          control.checked = input.sync && source ? source.checked : false;
          wrap.appendChild(make('span', '', input.label || ''));
        } else {
          if (input.label) wrap.appendChild(make('span', '', input.label));
          control = make('input');
          control.type = 'text';
          control.placeholder = input.placeholder || '';
          control.value = input.sync && source ? source.value : '';
        }
        wrap.appendChild(control);
        row.appendChild(wrap);
        controls[input.id + ':' + input.key] = control;
        control.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            go();
          }
        });
      });
      function go() {
        const values = {};
        Object.keys(controls).forEach((k) => {
          const c = controls[k];
          values[k] = c.type === 'checkbox' ? c.checked : c.value;
        });
        const sharedValues = {};
        Object.keys(shared || {}).forEach((id) => (sharedValues[id] = shared[id].type === 'checkbox' ? shared[id].checked : shared[id].value));
        if (run(item, values, sharedValues)) closePop();
      }
      button.addEventListener('click', go);
      return row;
    }

    function sharedInputs() {
      const m = mode();
      const shared = {};
      const wrap = make('div', 'ft-shared');
      if (m === 'ld' || m === 'fbd') {
        const operand = make('input');
        operand.type = 'text';
        operand.placeholder = 'name / operand (optional)';
        operand.setAttribute('aria-label', 'Name or operand for the new element');
        operand.value = $('nm') ? $('nm').value : '';
        shared.nm = operand;
        wrap.appendChild(make('span', '', 'name / operand'));
        wrap.appendChild(operand);
      }
      if (m === 'fbd' && $('bty')) {
        const type = make('select');
        Array.from($('bty').options).forEach((o) => {
          const n = make('option', '', o.text);
          n.value = o.value;
          type.appendChild(n);
        });
        type.value = $('bty').value;
        type.title = 'Data type';
        shared.bty = type;
        wrap.appendChild(type);
      }
      return { shared, wrap };
    }

    function listInto(container, items, shared) {
      container.innerHTML = '';
      let group = null;
      items.forEach((item) => {
        if (item.group && item.group !== group) {
          group = item.group;
          container.appendChild(make('div', 'ft-group', group));
        }
        container.appendChild(rowFor(item, shared));
      });
      if (!items.length) container.appendChild(make('div', 'ft-empty', 'Nothing to show.'));
    }

    function openPalette() {
      pop.innerHTML = '';
      showPop('add');
      const search = make('input', 'ft-search');
      search.type = 'search';
      search.placeholder = 'Search elements\u2026';
      search.setAttribute('aria-label', 'Search elements');
      const { shared, wrap } = sharedInputs();
      const list = make('div', 'ft-list');
      pop.appendChild(search);
      if (wrap.children.length) pop.appendChild(wrap);
      pop.appendChild(list);
      const items = addItems();
      const draw = () => {
        const needle = search.value.trim().toLowerCase();
        listInto(
          list,
          items.filter((i) => !needle || `${i.label} ${i.group || ''} ${i.hint || ''}`.toLowerCase().includes(needle)),
          shared,
        );
      };
      search.addEventListener('input', draw);
      draw();
      search.focus();
      refresh();
    }

    function openMore() {
      pop.innerHTML = '';
      showPop('more');
      const list = make('div', 'ft-list');
      pop.appendChild(list);
      listInto(list, moreItems(), {});
      refresh();
    }

    /** Fork / sync of the steps picked with Ctrl+click: ask for the transition condition, then add it. */
    function openPicked(kind) {
      const plan = kind === 'fork' ? ed.sfcMulti.forkPlan() : ed.sfcMulti.syncPlan();
      if (plan.error) return ed.note(plan.error);
      showPop('multi');
      pop.innerHTML = '';
      const names = (list) => list.map((s) => s.name).join(', ');
      pop.appendChild(
        make(
          'div',
          'ft-group',
          kind === 'fork'
            ? `Fork: ${plan.basis.name} \u2192 ${names(plan.targets)}`
            : `Sync: ${names(plan.sources)} \u2192 ${plan.target.name}`,
        ),
      );
      pop.appendChild(make('div', 'ft-empty', 'Which transition (a variable or a value) triggers it?'));
      const cond = make('input');
      cond.type = 'text';
      cond.placeholder = 'transition condition, e.g. start_pb';
      cond.setAttribute('aria-label', 'Transition condition');
      pop.appendChild(cond);
      const go = make('button', 'ft-item', kind === 'fork' ? 'Add fork' : 'Add sync join');
      go.type = 'button';
      const apply = () => {
        const first = kind === 'fork' ? plan.basis : plan.sources[0];
        // Selecting the first step refills the pickers; set them afterwards.
        ed.selection.mark(first.line, false);
        setControl('sc', cond.value.trim());
        const choose = (id, list) => {
          const wanted = new Set(list.map((s) => s.name));
          Array.from($(id).options).forEach((o) => (o.selected = wanted.has(o.value)));
          $(id).dispatchEvent(new Event('change', { bubbles: true }));
        };
        if (kind === 'fork') choose('sfcForkTargets', plan.targets);
        else {
          choose('sfcJoinSources', plan.sources);
          choose('sfcJoinTargets', [plan.target]);
        }
        const button = $(kind === 'fork' ? 'sfcAddFork' : 'sfcAddJoin');
        if (button.disabled) return ed.note('That selection cannot be used for a ' + kind + '.');
        ed.sfcMulti.clear();
        closePop();
        button.click();
      };
      go.addEventListener('click', apply);
      cond.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          apply();
        }
      });
      pop.appendChild(go);
      cond.focus();
    }

    function openMulti(kind) {
      pop.innerHTML = '';
      showPop(kind);
      const heading = make('div', 'ft-group', kind === 'fork' ? 'Fork: the selected step splits into the steps you tick' : 'Sync: the ticked steps converge on the target steps');
      pop.appendChild(heading);
      const boxes = (id, title) => {
        const section = make('div', 'ft-checks');
        section.appendChild(make('div', 'ft-group', title));
        const checks = [];
        Array.from($(id).options).forEach((o) => {
          const label = make('label', 'ft-check');
          const box = make('input');
          box.type = 'checkbox';
          box.checked = o.selected;
          label.appendChild(box);
          label.appendChild(make('span', '', o.text));
          section.appendChild(label);
          checks.push([o.value, box]);
        });
        if (!checks.length) section.appendChild(make('div', 'ft-empty', 'No steps.'));
        pop.appendChild(section);
        return checks;
      };
      let forks = [];
      let sources = [];
      let targets = [];
      if (kind === 'fork') forks = boxes('sfcForkTargets', 'Target steps (two or more)');
      else {
        sources = boxes('sfcJoinSources', 'Source steps (two or more)');
        targets = boxes('sfcJoinTargets', 'Target steps');
      }
      const cond = make('input');
      cond.type = 'text';
      cond.placeholder = 'transition condition';
      cond.value = $('sc').value;
      pop.appendChild(cond);
      const apply = (id, checks) => {
        const wanted = new Set(checks.filter(([, b]) => b.checked).map(([v]) => v));
        Array.from($(id).options).forEach((o) => (o.selected = wanted.has(o.value)));
        $(id).dispatchEvent(new Event('change', { bubbles: true }));
      };
      const go = make('button', 'ft-item', kind === 'fork' ? 'Add fork' : 'Add sync join');
      go.type = 'button';
      go.addEventListener('click', () => {
        setControl('sc', cond.value);
        if (kind === 'fork') apply('sfcForkTargets', forks);
        else {
          apply('sfcJoinSources', sources);
          apply('sfcJoinTargets', targets);
        }
        const button = $(kind === 'fork' ? 'sfcAddFork' : 'sfcAddJoin');
        if (button.disabled) {
          ed.note(kind === 'fork' ? 'Select a step, then tick two or more targets.' : 'Tick two or more sources and at least one target.');
          return;
        }
        button.click();
        closePop();
      });
      pop.appendChild(go);
      refresh();
    }

    // ------------------------------------------------------------ the floating strip

    const strip = make('div', 'ft-strip');
    strip.setAttribute('role', 'toolbar');
    strip.setAttribute('aria-label', 'Editing tools');
    strip.hidden = true;
    viewpane.appendChild(strip);
    const toolButtons = {};
    Object.keys(TOOL_INFO).forEach((name) => {
      const b = make('button', 'ft-tool');
      b.type = 'button';
      b.title = TOOL_INFO[name].title;
      b.setAttribute('aria-label', TOOL_INFO[name].title);
      b.innerHTML = icon(name);
      b.dataset.tool = name;
      toolButtons[name] = b;
      b.addEventListener('click', () => onTool(name));
    });

    function toggle(kind, open) {
      if (popKind === kind && !pop.hidden) return closePop();
      open();
    }

    let fbdConnectOn = false;
    ed.fbdConnectActive = () => fbdConnectOn && mode() === 'fbd';
    function setFbdConnect(on) {
      fbdConnectOn = !!on && mode() === 'fbd';
      els.view.classList.toggle('fbd-connecting', fbdConnectOn);
      if (fbdConnectOn) ed.info('Connect element: click an output pin, then input pins of compatible type (it stays selected). Esc stops.');
      refresh();
    }

    function onTool(name) {
      const info = TOOL_INFO[name];
      if (name === 'select') {
        closePop();
        const connect = $('hdConnect');
        if (connect && connect.getAttribute('aria-pressed') === 'true') connect.click();
        if (ed.connect && ed.connect.isActive()) ed.connect.stop();
        if (fbdConnectOn) setFbdConnect(false);
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      }
      if (name === 'connect' && mode() === 'fbd') {
        closePop();
        return setFbdConnect(!fbdConnectOn);
      }
      if (name === 'connect' && mode() === 'proj') {
        closePop();
        if (ed.connect) ed.connect.toggle();
        return refresh();
      }
      if (name === 'add') return toggle('add', openPalette);
      if (name === 'more') return toggle('more', openMore);
      if (name === 'fork' || name === 'sync') {
        // Steps picked with Ctrl+click are used directly; otherwise the tick-lists open.
        const picked = ed.sfcMulti ? ed.sfcMulti.count() : 0;
        if (picked >= 3) return toggle('multi', () => openPicked(name));
        if (picked > 0) ed.info('Fork: Ctrl+click the basis step and then two or more targets. Sync: two or more sources, then the target last.');
        return toggle(name, () => openMulti(name));
      }
      if (info.target) {
        const b = query(info.target);
        if (b && b.disabled) return ed.note('Select an element in the diagram first.');
        if (b) b.click();
      }
    }

    function refresh() {
      try {
        const m = mode();
        const tools = TOOLS[m] || [];
        strip.hidden = !tools.length;
        strip.innerHTML = '';
        tools.forEach((name) => {
          const b = toolButtons[name];
          const target = TOOL_INFO[name].target && query(TOOL_INFO[name].target);
          b.classList.toggle('ft-off', !!target && target.disabled && name !== 'connect');
          let on = popKind === name && !pop.hidden;
          const projConnect = !!(ed.connect && ed.connect.isActive()) || (m === 'fbd' && fbdConnectOn);
          if (name === 'connect') on = m === 'proj' || m === 'fbd' ? projConnect : !!target && target.getAttribute('aria-pressed') === 'true';
          if (name === 'select')
            on = !(($('hdConnect') || {}).getAttribute && $('hdConnect').getAttribute('aria-pressed') === 'true') && !projConnect && pop.hidden;
          b.classList.toggle('ft-on', on);
          strip.appendChild(b);
        });
        if (!tools.length && !pop.hidden) closePop();
        fmtFab.hidden = m === 'text';
        refreshViewOptions();
        refreshOverlays();
      } catch (e) {
        // The toolbar is a convenience layer; never let it break an update.
      }
    }

    // ------------------------------------------------------------ view options, overlays

    const viewOptions = make('div', 'ft-viewopts');
    viewOptions.setAttribute('role', 'group');
    viewOptions.setAttribute('aria-label', 'View options');
    viewpane.appendChild(viewOptions);
    const optionButtons = {};
    function optionButton(name, iconName, title, click) {
      const b = make('button', 'ft-tool ft-small');
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.innerHTML = icon(iconName);
      b.addEventListener('click', () => {
        click();
        refreshViewOptions();
      });
      optionButtons[name] = b;
      viewOptions.appendChild(b);
      return b;
    }
    optionButton('nodes', 'nodes', 'Show / hide the connection nodes of the rungs (hold Ctrl to show them)', () => {
      if (ed.nodes) ed.nodes.toggle();
    });
    optionButton('adapters', 'adapters', 'Expand / collapse all adapters', () => {
      $('hdAdapterExpandAll').click();
    });
    optionButton('bundle', 'bundle', 'Bundle the Ctrl+clicked wires as an adapter', () => {
      if (!enabled('#hdBundleCreate')) return ed.note('Ctrl+click two or more wires between the same blocks first.');
      $('hdBundleCreate').click();
    });
    optionButton('ungroup', 'ungroup', 'Ungroup the selected bundle', () => {
      if (!enabled('#hdBundleUngroup')) return ed.note('Select a bundle first.');
      $('hdBundleUngroup').click();
    });
    optionButton('outline', 'outline', 'Grow or shrink the outline of the holon block', () => openOutline());
    optionButton('jumps', 'jumps', 'Show line jumps at wire crossings', () => $('fbdJumps').click());
    optionButton('actions', 'actions', 'Hide SFC action boxes', () => $('acts').click());
    optionButton('returns', 'returns', 'Return arrows: loop arrows or compact labels', () => {
      setControl('sfcReturn', $('sfcReturn').value === 'loop' ? 'compact' : 'loop');
    });
    optionButton('lock', 'lock', 'Lock / unlock the diagram layout', () => $('fbdLayoutMode').click());
    optionButton('arrange', 'arrange', 'Auto-arrange the unlocked diagram', () => {
      if ($('fbdAutoArrange').disabled) return ed.note('Unlock the diagram layout to use auto-arrange.');
      $('fbdAutoArrange').click();
    });

    function refreshViewOptions() {
      const m = mode();
      const composite = m === 'hd' && !!els.view.querySelector('.hd-composite');
      const show = {
        nodes: m === 'ld',
        adapters: composite,
        bundle: composite,
        ungroup: composite,
        outline: composite,
        jumps: m === 'fbd' || m === 'hd',
        actions: m === 'sfc',
        returns: m === 'sfc',
        lock: false,
        arrange: m === 'fbd',
      };
      Object.keys(show).forEach((k) => (optionButtons[k].hidden = !show[k]));
      viewOptions.hidden = !Object.values(show).some(Boolean);
      optionButtons.nodes.classList.toggle('ft-on', !!(ed.nodes && ed.nodes.isVisible()));
      optionButtons.jumps.classList.toggle('ft-on', $('fbdJumps').checked);
      optionButtons.actions.classList.toggle('ft-on', $('acts').checked);
      optionButtons.returns.classList.toggle('ft-on', $('sfcReturn').value === 'compact');
      const locked = /unlock/i.test($('fbdLayoutMode').textContent);
      optionButtons.lock.innerHTML = icon(locked ? 'lock' : 'unlock');
      optionButtons.lock.classList.toggle('ft-on', !locked);
      optionButtons.arrange.classList.toggle('ft-off', $('fbdAutoArrange').disabled);
      optionButtons.adapters.classList.toggle('ft-on', $('hdAdapterExpandAll').getAttribute('aria-pressed') === 'true');
      optionButtons.bundle.classList.toggle('ft-off', $('hdBundleCreate').disabled);
      optionButtons.bundle.classList.toggle('ft-on', !$('hdBundleCreate').disabled);
      optionButtons.ungroup.classList.toggle('ft-off', $('hdBundleUngroup').disabled);
      optionButtons.ungroup.classList.toggle('ft-on', !$('hdBundleUngroup').disabled);
    }

    const fmtFab = make('button', 'ft-tool ft-fmt');
    fmtFab.type = 'button';
    fmtFab.title = 'Format the text (canonical form)';
    fmtFab.setAttribute('aria-label', 'Format the text');
    fmtFab.innerHTML = icon('format');
    fmtFab.addEventListener('click', () => $('fmt').click());
    $('ed').appendChild(fmtFab);

    // Empty .iec file: choose the kind of project file; Declaration File: the "add a type" dock.
    const chooser = make('div', 'ft-chooser');
    chooser.hidden = true;
    [
      ['Cyclic', 'IEC 61131 configuration', '#projNewConfig'],
      ['Events', 'IEC 61499 system', '#projNewSystem'],
    ].forEach(([label, sub, click]) => {
      const b = make('button', 'ft-choice');
      b.type = 'button';
      b.appendChild(make('strong', '', label));
      b.appendChild(make('span', '', sub));
      b.addEventListener('click', () => query(click).click());
      chooser.appendChild(b);
    });
    viewpane.appendChild(chooser);

    const dock = make('div', 'ft-dock');
    dock.hidden = true;
    const dockName = make('input');
    dockName.type = 'text';
    dockName.placeholder = '';
    dockName.setAttribute('aria-label', 'Name of the new type');
    dock.appendChild(dockName);
    const tiles = make('div', 'ft-tiles');
    [
      ['Structure', 'struct'],
      ['Enumeration', 'enum'],
      ['Array', 'array'],
      ['Subrange', 'subrange'],
      ['Alias', 'alias'],
    ].forEach(([label, kind]) => {
      const b = make('button', 'ft-tile', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        setControl('declKind', kind);
        setControl('declName', dockName.value.trim());
        $('declAddType').click();
        if (!els.status.classList.contains('err')) dockName.value = '';
      });
      tiles.appendChild(b);
    });
    dock.appendChild(tiles);
    viewpane.appendChild(dock);

    function refreshOverlays() {
      const m = mode();
      chooser.hidden = !(m === 'proj' && els.src.value.trim() === '');
      dock.hidden = m !== 'decl';
      if (m === 'decl') {
        // The "add a type" card belongs among the type cards, not below them.
        const grid = els.view.querySelector('.decl-card-grid');
        const home = grid || viewpane;
        if (dock.parentNode !== home) home.appendChild(dock);
      } else if (dock.parentNode !== viewpane) {
        viewpane.appendChild(dock);
      }
    }

    // ------------------------------------------------------------ rename on double-click

    const prompt = make('input', 'ft-rename');
    prompt.type = 'text';
    prompt.hidden = true;
    prompt.setAttribute('aria-label', 'New name');
    doc.body.appendChild(prompt);
    let promptField = null;
    let promptCustom = null;
    function closePrompt() {
      prompt.hidden = true;
      promptField = null;
      promptCustom = null;
    }
    const renameIds = () => (mode() === 'proj' ? { input: 'projRn', button: 'projRen', label: 'New name' } : { input: 'rn', button: 'ren', label: 'New name' });
    const FIELDS = {
      pin: { input: 'pv', button: 'pset', label: 'Pin value or variable' },
      condition: { input: 'sc', button: 'utr', label: 'Transition condition' },
      eccCondition: { input: 'eccCondition', button: 'eccUpdateTransition', label: 'Transition condition' },
      eccAction: { menu: 'hdAction', button: 'eccUpdateAction' },
      action: { input: 'sfcActionValue', button: 'uact', label: 'Assigned value' },
      preset: { input: 'pr', button: 'setpr', label: 'Timer preset, e.g. T#5s' },
      project: { input: 'projVal', button: 'projSet', label: 'New value' },
    };
    const on = (id) => !!$(id) && !$(id).disabled;

    /** The piece of text drawn under the pointer, if any. */
    function wordAt(x, y) {
      const hit = (doc.elementsFromPoint ? doc.elementsFromPoint(x, y) : []).find((n) => /^(text|tspan)$/i.test(n.nodeName));
      return hit ? hit.textContent.trim() : '';
    }

    /** What a double-click at this point edits: the name under it, else the value of the selection. */
    function fieldFor(word) {
      const m = mode();
      const rename = renameIds();
      if (on(rename.button) && $(rename.input).value && word && word === $(rename.input).value) return rename;
      if (m === 'ld' && on('ldSetJoin') && /^JOIN\b/.test(word)) return { menu: 'join' };
      if (m === 'sfc' && on('uact') && Array.from($('sq').options).some((o) => o.value === word || o.textContent.trim().split(/\s+/)[0] === word))
        return { menu: 'qualifier' };
      if (m === 'ld' && on('flip')) return { variants: true };
      const order = ['pin', 'condition', 'eccCondition', 'eccAction', 'action', 'preset'];
      for (const key of order) if (on(FIELDS[key].button)) return FIELDS[key];
      return on(rename.button) && $(rename.input).value ? rename : null;
    }

    function openPrompt(x, y, word) {
      const ids = fieldFor(word || '');
      if (!ids) return false;
      if (ids.variants) return openVariants(x, y);
      if (ids.menu) return openChoice(ids.menu, x, y, word);
      const field = { input: $(ids.input), button: $(ids.button) };
      promptField = field;
      prompt.value = field.input.value;
      prompt.placeholder = ids.label;
      prompt.title = ids.label;
      prompt.style.left = Math.max(4, x - 20) + 'px';
      prompt.style.top = Math.max(4, y - 14) + 'px';
      prompt.hidden = false;
      prompt.focus();
      prompt.select();
      return true;
    }

    /** A row of choices at the pointer: the JOIN operator, or the qualifier of an SFC action. */
    function openChoice(kind, x, y, word) {
      if (kind === 'hdAction') return openHdAction(x, y, word);
      showPop('context');
      pop.classList.add('ft-context');
      pop.innerHTML = '';
      const bar = make('div', 'ft-ctxbar');
      const choices =
        kind === 'join'
          ? [['\u2228 OR', 'OR'], ['+ ADD', 'ADD'], ['\u2212 SUB', 'SUB'], ['\u00D7 MUL', 'MUL'], ['\u00F7 DIV', 'DIV']].map(([label, v]) => [label, v, 'ldJoinOp', 'ldSetJoin'])
          : Array.from($('sq').options).map((o) => [o.text, o.value, 'sq', 'uact']);
      choices.forEach(([label, value, control, button]) => {
        const b = make('button', 'ft-chip', label);
        b.type = 'button';
        if ($(control).value === value) b.classList.add('ft-on');
        b.addEventListener('click', () => {
          closePop();
          setControl(control, value);
          $(button).click();
        });
        bar.appendChild(b);
      });
      pop.appendChild(bar);
      placeAt(x, y);
      return true;
    }

    /** The algorithms (VAR instances) and output events of the BASIC block, for the ECC action menus. */
    function hdChoices() {
      const ast = ed.tryParse();
      const block = ast && IEC.hdEdit.blockOf(ast);
      const out = { algorithms: [], events: [] };
      if (!block) return out;
      (block.body || []).forEach((item) => {
        if (item.type === 'EventBlock' && item.direction !== 'input') item.events.forEach((e) => out.events.push(e.name));
        if (item.type === 'VarBlock' && item.kind === 'VAR')
          item.vars.forEach((v) => {
            const isProgram = ed.resolveProgram ? !!ed.resolveProgram(v.typeRef) : true;
            if (isProgram) out.algorithms.push(v.name);
          });
      });
      return out;
    }

    /** Double-click on an ECC action: the algorithm to call, or (on an event name) the output events. */
    function openHdAction(x, y, word) {
      const { algorithms, events } = hdChoices();
      showPop('context');
      pop.classList.add('ft-context');
      pop.innerHTML = '';
      const bar = make('div', 'ft-ctxbar');
      const apply = () => {
        closePop();
        $('eccUpdateAction').click();
      };
      if (events.includes(word)) {
        const chosen = new Set(($('eccEvents').value || '').split(',').map((v) => v.trim()).filter(Boolean));
        events.forEach((name) => {
          const b = make('button', 'ft-chip', name);
          b.type = 'button';
          if (chosen.has(name)) b.classList.add('ft-on');
          b.addEventListener('click', () => {
            chosen.has(name) ? chosen.delete(name) : chosen.add(name);
            b.classList.toggle('ft-on', chosen.has(name));
          });
          bar.appendChild(b);
        });
        const ok = make('button', 'ft-chip', 'Apply');
        ok.type = 'button';
        ok.addEventListener('click', () => {
          setControl('eccEvents', Array.from(chosen).join(', '));
          apply();
        });
        bar.appendChild(ok);
      } else {
        algorithms.forEach((name) => {
          const b = make('button', 'ft-chip', name);
          b.type = 'button';
          if ($('eccAlgorithm').value === name) b.classList.add('ft-on');
          b.addEventListener('click', () => {
            setControl('eccAlgorithm', name);
            apply();
          });
          bar.appendChild(b);
        });
        if (!algorithms.length) bar.appendChild(make('span', 'ft-empty', 'No algorithm instances declared.'));
      }
      pop.appendChild(bar);
      placeAt(x, y);
      return true;
    }

    const VARIANT_CYCLES = [
      { XIC: 'Contact', XIO: 'Closed contact', XIP: 'Rising contact', XIN: 'Falling contact' },
      { RISING: 'RISING edge', FALLING: 'FALLING edge' },
      { OTE: 'Coil', OTD: 'Negated coil', OTL: 'Set coil', OTU: 'Reset coil', OTP: 'Rising coil', OTN: 'Falling coil' },
    ];
    function openVariants(x, y) {
      const ast = ed.tryParse();
      const element = ast && ed.sel.line ? IEC.astQuery.flat(ast).filter((n) => n.line === ed.sel.line).pop() : null;
      const cycle = element && VARIANT_CYCLES.find((c) => c[element.op]);
      if (!cycle) return false;
      showPop('context');
      pop.classList.add('ft-context');
      pop.innerHTML = '';
      const bar = make('div', 'ft-ctxbar');
      Object.keys(cycle).forEach((op) => {
        const b = make('button', 'ft-chip', cycle[op]);
        b.type = 'button';
        b.title = op;
        if (op === element.op) b.classList.add('ft-on');
        b.addEventListener('click', () => {
          closePop();
          ed.edit((el) => {
            el.op = op;
          });
        });
        bar.appendChild(b);
      });
      pop.appendChild(bar);
      placeAt(x, y);
      return true;
    }

    function placeAt(x, y) {
      const rect = viewpane.getBoundingClientRect();
      pop.style.left = Math.max(4, Math.min(x - rect.left, rect.width - 360)) + 'px';
      pop.style.top = Math.max(4, y - rect.top + 6) + 'px';
      pop.style.right = 'auto';
    }

    prompt.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const field = promptField;
        const custom = promptCustom;
        const value = prompt.value.trim();
        closePrompt();
        if (custom) return custom(value);
        if (field && value && value !== field.input.value) {
          field.input.value = value;
          field.button.click();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePrompt();
      }
    });
    prompt.addEventListener('blur', closePrompt);

    /**
     * SFC action rows: double-click on a variable renames it everywhere, double-click on its
     * assigned value sets a new value.
     */
    /** Asks for one name at a place of the screen: `done(name)` runs on Enter. */
    function ask(x, y, label, done) {
      promptField = null;
      promptCustom = (value) => value && done(value);
      prompt.value = '';
      prompt.placeholder = label;
      prompt.title = label;
      prompt.style.left = Math.max(4, x - 20) + 'px';
      prompt.style.top = Math.max(4, y - 14) + 'px';
      prompt.hidden = false;
      prompt.focus();
      ed.info(label);
    }

    /** Shows the shared prompt at (x, y) with a value and an Enter handler. */
    function openPromptAt(x, y, value, placeholder, done) {
      promptField = null;
      promptCustom = done;
      prompt.value = value;
      prompt.placeholder = placeholder;
      prompt.title = placeholder;
      prompt.style.left = Math.max(4, x - 20) + 'px';
      prompt.style.top = Math.max(4, y - 14) + 'px';
      prompt.hidden = false;
      prompt.focus();
      prompt.select();
    }

    /** The action/SCOPE that owns the FOR line `line` of the action at `actionLine`. */
    function forOwner(ast, actionLine, line) {
      const sf = IEC.astQuery.sfcAt(ast, actionLine);
      if (!sf) return null;
      const owners = [sf.n].concat(sf.n.scopes || []);
      return owners.find((o) => (o.targets || []).some((t) => t.line === line)) || null;
    }

    /** Sets the variable or the assigned value of one FOR row (a local edit, never a rename). */
    function openVarPrompt(el, x, y) {
      const isValue = el.classList.contains('actval');
      const scoped = el.getAttribute('data-var-scope') === '1';
      const old = el.getAttribute(isValue ? 'data-var-value' : 'data-var-target');
      const line = Number(el.getAttribute('data-var-line'));
      const holder = el.closest('g[data-action-line]');
      const actionLine = holder ? Number(holder.getAttribute('data-action-line')) : 0;
      const V = IEC.validation;
      if (!isValue && !scoped) {
        // A plain FOR row: the variable can be set, or the row can be given a SCOPE.
        showPop('context');
        pop.classList.add('ft-context');
        pop.innerHTML = '';
        const bar = make('div', 'ft-ctxbar');
        const chip = (label, fn) => {
          const b = make('button', 'ft-chip', label);
          b.type = 'button';
          b.addEventListener('click', fn);
          bar.appendChild(b);
        };
        chip('Set value\u2026', () => {
          closePop();
          openPromptAt(x, y, old, 'variable or value', (value) => {
            if (!value || value === old) return;
            if (!V.PIN_VALUE.test(value)) return ed.note(V.MESSAGES.refOnly);
            ed.rewrite((ast) => {
              const owner = forOwner(ast, actionLine, line);
              const target = owner && owner.targets.find((t) => t.line === line);
              if (!target) return false;
              target.target = value;
            });
          });
        });
        chip('Add scope\u2026', () => {
          closePop();
          openPromptAt(x, y, '', 'instance.pin', (value) => addScope(actionLine, line, value));
        });
        pop.appendChild(bar);
        placeAt(x, y);
        return;
      }
      openPromptAt(x, y, old, isValue ? 'New value' : 'Variable name', (value) => {
        if (!value || value === old) return;
        if (isValue) {
          if (!V.PIN_VALUE.test(value)) return ed.note(V.MESSAGES.refOnly);
          ed.rewrite((ast) => {
            const owner = forOwner(ast, actionLine, line);
            const target = owner && owner.targets.find((t) => t.line === line);
            if (!target) return false;
            target.value = value;
          });
        } else {
          if (!V.REF.test(value)) return ed.note(V.MESSAGES.refOnly);
          ed.rewrite((ast) => {
            const owner = forOwner(ast, actionLine, line);
            const target = owner && owner.targets.find((t) => t.line === line);
            if (!target) return false;
            target.target = value;
          });
        }
      });
    }

    /** Gives a plain FOR row a SCOPE bound to `instance.pin`. */
    function addScope(actionLine, targetLine, text) {
      const parts = String(text || '').split('.');
      if (parts.length !== 2 || !IEC.validation.IDENT.test(parts[0]) || !IEC.validation.IDENT.test(parts[1]))
        return ed.note('Use instance.pin, for example pid1.signal');
      ed.rewrite((ast) => applyScope(ast, actionLine, targetLine, parts[0], parts[1], IEC.astQuery));
    }

    /** Changes the SCOPE (instance.pin) of an already scoped action row. */
    function openScopePrompt(el, x, y) {
      const old = el.getAttribute('data-scope');
      const line = Number(el.getAttribute('data-scope-line'));
      openPromptAt(x, y, old, 'instance.pin', (value) => {
        if (!value || value === old) return;
        const parts = String(value).split('.');
        if (parts.length !== 2 || !IEC.validation.IDENT.test(parts[0]) || !IEC.validation.IDENT.test(parts[1]))
          return ed.note('Use instance.pin, for example pid1.signal');
        ed.rewrite((ast) => {
          const sf = IEC.astQuery.sfcAt(ast, line);
          const scope = sf && (sf.k === 'scope' ? sf.n : (sf.n.scopes || []).find((sc) => sc.line === line));
          if (!scope) return false;
          scope.instance = parts[0];
          scope.pin = parts[1];
          return true;
        });
      });
    }

    /** Double-click on a block's input value or output target edits that pin's value. */
    function openPinValue(group, x, y) {
      const out = group.hasAttribute('data-out-target');
      const pin = out ? group.getAttribute('data-out-pin') : group.getAttribute('data-in-pin');
      const d = out ? 'o' : 'i';
      // The pin circles are siblings of the value label, inside the block's own group.
      const scope = group.parentNode || els.view;
      const circle = scope.querySelector(`circle.pin[data-p="${pin}"][data-d="${d}"]`) ||
        els.view.querySelector(`circle.pin[data-p="${pin}"][data-d="${d}"]`);
      if (circle) circle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      setTimeout(() => {
        if (!on('pset')) return;
        promptField = { input: $('pv'), button: $('pset') };
        prompt.value = $('pv').value;
        prompt.placeholder = out ? 'variable or member reference' : 'literal or variable reference';
        prompt.title = prompt.placeholder;
        prompt.style.left = Math.max(4, x - 20) + 'px';
        prompt.style.top = Math.max(4, y - 14) + 'px';
        prompt.hidden = false;
        prompt.focus();
        prompt.select();
      }, 0);
    }

    /** The selected task, for editing one of its parameters. */
    function taskParamContext(param) {
      const sel = ed.proj && ed.proj.selection ? ed.proj.selection() : null;
      if (!sel || sel[0] !== 'task') return null;
      const ast = ed.proj.ast();
      const res = ast.resources.find((r) => r.name === sel[1]);
      const task = res && res.tasks.find((t) => t.name === sel[2]);
      if (!task) return null;
      const p = task.params.find((x) => x.name === param);
      return { resource: sel[1], task: sel[2], value: p ? p.value : '' };
    }

    /** Cleans a task-parameter value: times gain a `T#`, counts must be whole numbers. */
    function normalizeTaskParam(param, value) {
      const v = String(value == null ? '' : value).trim();
      if (!v) return '';
      if (param === 'interval' || param === 'watchdog_time') {
        const s = v.replace(/\s+/g, '');
        if (/^(?:T#|TIME#)/i.test(s)) return s.replace(/^TIME#/i, 'T#');
        if (/^\d+(?:\.\d+)?(?:ms|s|m|h|d)?$/i.test(s)) return 'T#' + s;
        return s;
      }
      if (param === 'priority' || param === 'core') return /^\d+$/.test(v) ? v : null;
      return v;
    }

    /** Asks for one task parameter and writes it (an empty value removes it). */
    function promptTaskParam(param, x, y) {
      const ctx = taskParamContext(param);
      if (!ctx) return ed.note('Select a task first.');
      openPromptAt(x, y, ctx.value, param, (value) => {
        const clean = normalizeTaskParam(param, value);
        if (clean === null) return ed.note(`Enter a whole number for ${param}`);
        ed.proj.apply((ast) => ed.proj.editor.setTaskParam(ast, ctx.resource, ctx.task, param, clean));
      });
    }

    /** Double-click on a project text edits the matching field (name, value or task parameter). */
    function openProjectField(el, x, y) {
      const which = el.getAttribute('data-pj-field');
      if (which === 'param') return promptTaskParam(el.getAttribute('data-pj-param'), x, y);
      const input = which === 'value' ? $('projVal') : $('projRn');
      const button = which === 'value' ? $('projSet') : $('projRen');
      setTimeout(() => {
        if (!input || !button || button.disabled) return;
        promptField = { input, button };
        prompt.value = input.value;
        prompt.placeholder = input.placeholder || (which === 'value' ? 'value' : 'New name');
        prompt.title = prompt.placeholder;
        prompt.style.left = Math.max(4, x - 20) + 'px';
        prompt.style.top = Math.max(4, y - 14) + 'px';
        prompt.hidden = false;
        prompt.focus();
        prompt.select();
      }, 0);
    }

    /** Double-click on a block's type name changes the block type. */
    function openBlockType(el, x, y) {
      const name = el.getAttribute('data-blockname');
      const candidates = mode() === 'fbd'
        ? Array.from(($('bt') || { options: [] }).options).map((o) => ({ value: o.value, label: o.text }))
        : Array.from(($('lop') || { options: [] }).options).map((o) => ({ value: o.value, label: o.text }));
      if (!candidates.length) return ed.note('No block types are available.');
      showPop('context');
      pop.classList.add('ft-context');
      pop.innerHTML = '';
      const bar = make('div', 'ft-ctxbar');
      candidates.forEach((c) => {
        const b = make('button', 'ft-chip', c.label);
        b.type = 'button';
        b.title = c.value;
        b.addEventListener('click', () => {
          closePop();
          const type = c.value.indexOf('user:') === 0 ? c.value.slice(5) : c.value;
          ed.rewrite((ast) => applyBlockType(ast, name, type, IEC.astQuery, IEC.block && IEC.block.pinsOf));
        });
        bar.appendChild(b);
      });
      pop.appendChild(bar);
      placeAt(x, y);
    }

    els.view.addEventListener('dblclick', (ev) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey) return;
      const near = (sel) => ev.target.closest && ev.target.closest(sel);
      const varEl = mode() === 'sfc' && near('.actvar, .actval');
      if (varEl) {
        ev.preventDefault();
        return openVarPrompt(varEl, ev.clientX, ev.clientY);
      }
      const scopeEl = mode() === 'sfc' && near('.actscope');
      if (scopeEl) {
        ev.preventDefault();
        return openScopePrompt(scopeEl, ev.clientX, ev.clientY);
      }
      const pinVal = near('[data-in-pin], [data-out-target]');
      if (pinVal) {
        ev.preventDefault();
        return openPinValue(pinVal, ev.clientX, ev.clientY);
      }
      const blockType = near('[data-blocktype]');
      if (blockType) {
        ev.preventDefault();
        return openBlockType(blockType, ev.clientX, ev.clientY);
      }
      const pjField = mode() === 'proj' && near('[data-pj-field]');
      if (pjField) {
        ev.preventDefault();
        return openProjectField(pjField, ev.clientX, ev.clientY);
      }
      if (near('.diagram-comment, input, select, textarea, button')) return;
      const x = ev.clientX;
      const y = ev.clientY;
      // Let the two clicks of the double-click finish selecting before the name is read.
      const word = wordAt(x, y);
      setTimeout(() => openPrompt(x, y, word), 0);
    });

    // ------------------------------------------------------------ context menu

    els.view.addEventListener('contextmenu', (ev) => {
      if (!TOOLS[mode()]) return;
      ev.preventDefault();
      const target = ev.target;
      if (target && target.dispatchEvent && target !== els.view) {
        target.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, clientX: ev.clientX, clientY: ev.clientY, view: doc.defaultView }),
        );
      }
      const x = ev.clientX;
      const y = ev.clientY;
      setTimeout(() => openContext(x, y), 0);
    });

    function openContext(x, y) {
      pop.innerHTML = '';
      showPop('context');
      pop.classList.add('ft-context');
      const bar = make('div', 'ft-ctxbar');
      const chip = (label, fn, hint) => {
        const b = make('button', 'ft-chip', label);
        b.type = 'button';
        if (hint) b.title = hint;
        b.addEventListener('click', fn);
        bar.appendChild(b);
      };
      chip('Add\u2026', () => {
        if (ed.hd && ed.hd.setPlacement && mode() === 'hd') ed.hd.setPlacement(x, y);
        openPalette();
      });
      const field = renameIds();
      if (on(field.button) && $(field.input).value)
        chip('Rename', () => {
          closePop();
          const name = $(field.input).value;
          openPrompt(x, y, name);
        });
      if ($('del') && !$('del').disabled) chip('Delete', () => (closePop(), $('del').click()));
      if (mode() === 'proj' && ed.proj && ed.proj.selection) {
        const sel = ed.proj.selection();
        if (sel && sel[0] === 'task')
          ['interval', 'priority', 'core', 'watchdog_time', 'single', 'type'].forEach((param) =>
            chip('Add ' + param, () => {
              closePop();
              promptTaskParam(param, x, y);
            }, 'Add the ' + param + ' task parameter'),
          );
      }
      if (mode() === 'ld') {
        // A branch selected by its dot can be closed with a JOIN right here.
        const ast = ed.tryParse();
        const hit = ast && ed.sel.from ? IEC.astQuery.findBranch(ast, ed.sel.from, ed.sel.to) : null;
        if (hit && $('ldJoinBranch'))
          ['OR', 'ADD', 'SUB', 'MUL', 'DIV'].forEach((op) =>
            chip(
              'Set JOIN ' + op,
              () => {
                closePop();
                setControl('ldJoinOp', op);
                $('ldJoinBranch').click();
              },
              'Insert a JOIN ' + op + ' after the selected branch',
            ),
          );
      }
      const addShared = sharedInputs();
      addItems()
        .filter((item) => (mode() === 'proj' ? item.group === 'Add' : !!item.needs) && enabled(item.click))
        .forEach((item) =>
          chip(`Add ${item.label.toLowerCase()}`, () => {
            showPop('context');
            pop.classList.add('ft-context');
            pop.innerHTML = '';
            if (addShared.wrap.children.length) pop.appendChild(addShared.wrap);
            pop.appendChild(rowFor(item, addShared.shared));
            placeAt(x, y);
          }),
        );
      moreItems()
        .slice(1)
        .filter((item) => enabled(item.click))
        .forEach((item) =>
          chip(
            item.label,
            () => {
              if (item.inputs && item.inputs.length) {
                openMore();
                return;
              }
              closePop();
              run(item, {}, {});
            },
            item.hint,
          ),
        );
      pop.appendChild(bar);
      placeAt(x, y);
    }

    function openOutline() {
      const info = ed.hd && ed.hd.outlineInfo && ed.hd.outlineInfo();
      if (!info) return ed.note('This block has no outline.');
      showPop('outline');
      pop.innerHTML = '';
      pop.appendChild(make('div', 'ft-group', 'Outline size'));
      const slider = make('input');
      slider.type = 'range';
      slider.min = '50';
      slider.max = '200';
      slider.step = '5';
      slider.value = '100';
      slider.setAttribute('aria-label', 'Outline size in percent of the current size');
      const label = make('div', 'ft-empty', `${info.w} \u00D7 ${info.h}`);
      slider.addEventListener('input', () => {
        label.textContent = `${Math.round((info.w * slider.value) / 100)} \u00D7 ${Math.round((info.h * slider.value) / 100)}`;
      });
      slider.addEventListener('change', () => {
        ed.hd.setOutline((info.w * slider.value) / 100, (info.h * slider.value) / 100);
        const now = ed.hd.outlineInfo();
        if (now) {
          info.w = now.w;
          info.h = now.h;
          slider.value = '100';
          label.textContent = `${now.w} \u00D7 ${now.h}`;
        }
      });
      pop.appendChild(slider);
      pop.appendChild(label);
      pop.appendChild(make('div', 'ft-empty', 'The outline never gets smaller than its blocks need.'));
    }

    /** The quick menu of a selected connection node: the common elements, tools and the full palette. */
    function nodeMenu(x, y) {
      showPop('context');
      pop.classList.add('ft-context');
      pop.innerHTML = '';
      const bar = make('div', 'ft-ctxbar');
      const chip = (label, fn, hint) => {
        const b = make('button', 'ft-chip', label);
        b.type = 'button';
        if (hint) b.title = hint;
        b.addEventListener('click', fn);
        bar.appendChild(b);
      };
      [
        ['Contact', 'XIC', '--| |--'],
        ['Closed contact', 'XIO', '--|/|--'],
        ['Coil', 'OTE', '--( )--'],
      ].forEach(([label, k, hint]) =>
        chip(label, () => {
          closePop();
          run({ click: `#bar [data-k="${k}"]` }, {}, {});
        }, hint),
      );
      [
        ['Branch', '#ldBranch'],
        ['Split', '#ldOutput'],
        ['Nest', '#ldNestBranch'],
      ].forEach(([label, click]) =>
        chip(label, () => {
          closePop();
          run({ click }, {}, {});
        }),
      );
      chip('Search\u2026', () => openPalette(), 'Search every element');
      chip('\u22EF', () => openPalette(), 'More elements');
      pop.appendChild(bar);
      placeAt(x, y);
    }

    // ------------------------------------------------------------ closing, shortcuts

    doc.addEventListener(
      'mousedown',
      (ev) => {
        if (pop.hidden) return;
        if (pop.contains(ev.target) || strip.contains(ev.target)) return;
        closePop();
      },
      true,
    );
    doc.addEventListener('keydown', (ev) => {
      // A project link shares the program's line, so remove it before the textarea's own Delete.
      if (
        (ev.key === 'Delete' || ev.key === 'Backspace') &&
        ed.proj &&
        typeof ed.proj.removeSelectedLink === 'function' &&
        ed.proj.removeSelectedLink()
      ) {
        ev.preventDefault();
        return;
      }
      if (ev.key === 'Escape' && fbdConnectOn) setFbdConnect(false);
      if (ev.key === 'Escape' && !pop.hidden && !promptField) closePop();
      const field = /^(TEXTAREA|INPUT|SELECT)$/.test((ev.target && ev.target.tagName) || '') || (ev.target && ev.target.isContentEditable);
      // Ctrl+Y / Ctrl+Shift+Z redo is handled by the document module (which also covers the
      // textarea after a graphical edit); only Delete is left to the floating toolbar here.
      if (ev.key === 'Delete' && !field && !(ev.target.closest && ev.target.closest('#fileExplorer, #vartable'))) {
        // A selected pin with a value or a network is cleared first; only then is the element deleted.
        const pin = ed.sel && ed.sel.pin;
        if (pin) {
          if ($('pclr') && !$('pclr').disabled) {
            ev.preventDefault();
            $('pclr').click();
            return;
          }
          if ($('pnet') && !$('pnet').disabled) {
            ev.preventDefault();
            $('pnet').click();
            return;
          }
          // A pin is selected but has nothing to clear: never fall through to deleting the block.
          ev.preventDefault();
          return;
        }
        if (TOOLS[mode()] && els.del && !els.del.disabled) {
          ev.preventDefault();
          els.del.click();
        }
      }
    });

    // ------------------------------------------------------------ pin tooltip, wire reset, diagram locks

    const pinTip = make('div', 'ft-pintip');
    pinTip.hidden = true;
    doc.body.appendChild(pinTip);
    function showPinTip(circle, text) {
      if (!circle || !text) {
        pinTip.hidden = true;
        return;
      }
      const r = circle.getBoundingClientRect();
      pinTip.textContent = text;
      pinTip.hidden = false;
      pinTip.style.left = r.left + r.width / 2 + 'px';
      pinTip.style.top = r.top - 6 + 'px';
    }
    /** Outlines the pins of the opposite direction that the selected FBD pin can be connected to. */
    function markCompatible() {
      els.view.querySelectorAll('circle.pin.compat').forEach((c) => c.classList.remove('compat'));
      const pin = ed.sel.pin;
      if (mode() !== 'fbd' || !pin || pin.ld || !ed.fbd || !ed.fbd.pinConnectionError) return;
      const ast = ed.tryParse();
      if (!ast) return;
      els.view.querySelectorAll('circle.pin').forEach((c) => {
        if (c.hasAttribute('data-ld') || c.getAttribute('data-d') === pin.d) return;
        const other = { b: c.getAttribute('data-b'), p: c.getAttribute('data-p') };
        const output = pin.d === 'o' ? pin : other;
        const input = pin.d === 'i' ? pin : other;
        let error = 'x';
        try {
          error = ed.fbd.pinConnectionError(ast, output, input);
        } catch (e) {
          error = 'x';
        }
        if (!error) c.classList.add('compat');
      });
    }

    /** The tooltip text of a pin: its owner, its declared type and its direction. */
    function pinTipText(circle) {
      if (!circle) return '';
      const b = circle.getAttribute('data-b');
      const p = circle.getAttribute('data-p');
      const d = circle.getAttribute('data-d');
      let type = '';
      try {
        const ast = ed.tryParse();
        if (ast && ed.fbd && typeof ed.fbd.pinType === 'function') type = ed.fbd.pinType(ast, b, p, d) || '';
      } catch (e) {
        type = '';
      }
      return `${b}.${p}${type ? ' \u00B7 ' + type : ' \u00B7 type not declared'} \u00B7 ${d === 'i' ? 'input' : 'output'}`;
    }
    function updatePinTip() {
      markCompatible();
      showPinTip(els.view.querySelector('circle.pin.sel'), pinTipText(els.view.querySelector('circle.pin.sel')));
    }
    els.view.addEventListener('mouseover', (ev) => {
      const c = ev.target.closest && ev.target.closest('circle.pin');
      if (!c) return;
      showPinTip(c, pinTipText(c));
    });
    els.view.addEventListener('mouseout', (ev) => {
      if (ev.target.closest && ev.target.closest('circle.pin')) updatePinTip();
    });
    els.view.addEventListener('click', () => setTimeout(updatePinTip, 0));

    // Shift+click on a wire of an unlocked FBD diagram resets it to automatic routing.
    els.view.addEventListener('click', (ev) => {
      if (!ev.shiftKey || mode() !== 'fbd' || !ev.target.closest || !ev.target.closest('.fbd-wire')) return;
      setTimeout(() => {
        if (enabled('#fbdRouteReset')) $('fbdRouteReset').click();
      }, 0);
    });

    /** A lock icon beside the name of each FBD diagram: closed = automatic layout. */
    function decorateDiagrams() {
      if (mode() === 'hd') return decorateHolon();
      if (mode() !== 'fbd') return;
      const ast = ed.tryParse();
      const layout = ed.fbd && ed.fbd.getLayoutDocument ? ed.fbd.getLayoutDocument() : null;
      if (!ast) return;
      els.view.querySelectorAll('svg > rect.bframe[data-block-line]').forEach((frame) => {
        const line = Number(frame.getAttribute('data-block-line'));
        const diagram = ast.items.find((it) => it.type === 'Diagram' && it.line === line);
        const label = frame.parentNode.querySelector(`:scope > g[data-line="${line}"]`);
        if (!diagram || !label || !label.getBBox) return;
        const nameText = label.querySelector('text');
        const box = nameText && nameText.getBBox ? nameText.getBBox() : label.getBBox();
        const free = !!(layout && layout.diagrams && layout.diagrams[diagram.name] && layout.diagrams[diagram.name].layout === 'free');
        const NS = 'http://www.w3.org/2000/svg';
        const g = doc.createElementNS(NS, 'g');
        g.setAttribute('class', 'ft-lockicon');
        g.setAttribute('data-diagram-line', String(line));
        const title = doc.createElementNS(NS, 'title');
        title.textContent = free ? 'Layout unlocked (free placement). Click to lock.' : 'Layout locked (automatic). Click to unlock.';
        const t = doc.createElementNS(NS, 'text');
        t.setAttribute('x', String(box.x + box.width + 10));
        t.setAttribute('y', String(box.y + box.height - 4));
        t.textContent = free ? '\u{1F513}' : '\u{1F512}';
        g.appendChild(title);
        g.appendChild(t);
        frame.parentNode.appendChild(g);
      });
    }
    /** A line-jump toggle beside the name of each holon block. */
    function decorateHolon() {
      const NS = 'http://www.w3.org/2000/svg';
      els.view.querySelectorAll('svg > rect.bframe[data-block-line]').forEach((frame) => {
        const line = frame.getAttribute('data-block-line');
        const label = frame.parentNode.querySelector(`:scope > g[data-line="${line}"]`);
        if (!label || !label.getBBox) return;
        const nameText = label.querySelector('text');
        const box = nameText && nameText.getBBox ? nameText.getBBox() : label.getBBox();
        const g = doc.createElementNS(NS, 'g');
        g.setAttribute('class', 'ft-jumpicon' + ($('fbdJumps').checked ? ' on' : ''));
        const title = doc.createElementNS(NS, 'title');
        title.textContent = 'Line jumps at wire crossings (click to toggle)';
        const hit = doc.createElementNS(NS, 'rect');
        hit.setAttribute('x', String(box.x + box.width + 6));
        hit.setAttribute('y', String(box.y));
        hit.setAttribute('width', '26');
        hit.setAttribute('height', String(box.height));
        hit.setAttribute('fill', 'transparent');
        const path = doc.createElementNS(NS, 'path');
        const px = box.x + box.width + 10;
        const py = box.y + box.height / 2;
        path.setAttribute('d', `M${px} ${py}h5a3 3 0 0 1 6 0h5`);
        g.appendChild(title);
        g.appendChild(hit);
        g.appendChild(path);
        frame.parentNode.appendChild(g);
      });
    }
    els.view.addEventListener(
      'click',
      (ev) => {
        if (!(ev.target.closest && ev.target.closest('.ft-jumpicon'))) return;
        ev.stopPropagation();
        $('fbdJumps').click();
      },
      true,
    );
    els.view.addEventListener(
      'click',
      (ev) => {
        const icon = ev.target.closest && ev.target.closest('.ft-lockicon');
        if (!icon) return;
        ev.stopPropagation();
        const line = icon.getAttribute('data-diagram-line');
        const label = els.view.querySelector(`svg > g[data-line="${line}"]`);
        if (label) label.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        setTimeout(() => $('fbdLayoutMode').click(), 0);
      },
      true,
    );

    // ------------------------------------------------------------ hover chips on SFC steps

    const hoverBar = make('div', 'ft-hoverbar');
    hoverBar.hidden = true;
    doc.body.appendChild(hoverBar);
    let hoverLine = 0;
    let hoverTimer = null;
    let hoverHide = null;
    const hideHover = () => {
      clearTimeout(hoverTimer);
      hoverBar.classList.remove('in');
      hoverHide = setTimeout(() => (hoverBar.hidden = true), 320);
      hoverLine = 0;
    };
    function showHover(g, line) {
      clearTimeout(hoverHide);
      hoverBar.innerHTML = '';
      const r = g.getBoundingClientRect();
      const choose = () => g.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const chip = (label, fn) => {
        const b = make('button', 'ft-chip', label);
        b.type = 'button';
        b.addEventListener('click', () => {
          choose();
          fn();
          hideHover();
        });
        hoverBar.appendChild(b);
      };
      chip('+ Action', () => {
        const item = addItems().find((i) => i.click === '#aact');
        if (!item) return;
        showPop('context');
        pop.classList.add('ft-context');
        pop.innerHTML = '';
        pop.appendChild(rowFor(item, {}));
        placeAt(r.left, r.bottom);
      });
      chip('Make initial', () => $('sinit').click());
      hoverBar.hidden = false;
      hoverBar.style.left = r.left + r.width / 2 + 'px';
      hoverBar.style.top = r.top - 4 + 'px';
      requestAnimationFrame(() => hoverBar.classList.add('in'));
    }
    els.view.addEventListener('mouseover', (ev) => {
      if (mode() !== 'sfc') return;
      const g = ev.target.closest && ev.target.closest('g[data-line]');
      const line = g ? Number(g.getAttribute('data-line')) : 0;
      if (line === hoverLine) return;
      clearTimeout(hoverTimer);
      if (!line) return hideHover();
      const ast = ed.tryParse();
      if (!ast || !IEC.astQuery.stepNode(ast, line)) return hideHover();
      hoverLine = line;
      hoverTimer = setTimeout(() => showHover(g, line), 450);
    });
    els.view.addEventListener('mouseleave', () => (hoverBar.matches(':hover') ? null : hideHover()));
    hoverBar.addEventListener('mouseenter', () => {
      clearTimeout(hoverHide);
      hoverBar.hidden = false;
      hoverBar.classList.add('in');
    });
    hoverBar.addEventListener('mouseleave', hideHover);
    // Right-click on a step shows the same little menu as hovering it.
    els.view.addEventListener(
      'contextmenu',
      (ev) => {
        if (mode() !== 'sfc') return;
        const g = ev.target.closest && ev.target.closest('g[data-line]');
        const line = g ? Number(g.getAttribute('data-line')) : 0;
        const ast = line ? ed.tryParse() : null;
        if (!ast || !IEC.astQuery.stepNode(ast, line)) return;
        ev.preventDefault();
        ev.stopPropagation();
        showHover(g, line);
      },
      true,
    );

    // ------------------------------------------------------------ keep in step with the editor

    const baseUpdate = ed.update;
    ed.update = function () {
      const result = baseUpdate.apply(this, arguments);
      try {
        markCompatible();
        decorateDiagrams();
      } catch (e) {
        // decoration is optional
      }
      refresh();
      return result;
    };
    const baseSync = ed.toolbar.sync;
    ed.toolbar.sync = function () {
      const result = baseSync.apply(this, arguments);
      refresh();
      return result;
    };
    ['set', 'setForFile'].forEach((name) => {
      const base = ed.mode[name];
      ed.mode[name] = function () {
        const result = base.apply(this, arguments);
        closePop();
        refresh();
        return result;
      };
    });
    els.src.addEventListener('input', refreshOverlays);
    refresh();
    ed.floating = { refresh, openPalette, openMore, nodeMenu, ask };
    return ed.floating;
  }

  const api = { install, applyBlockType, applyScope, adapterToggleItem, showsEccItems, LADDER_BLOCK_TYPES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.IEC = root.IEC || {}).floatingToolbar = api;
})(typeof self !== 'undefined' ? self : this);
