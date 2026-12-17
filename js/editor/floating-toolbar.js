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
 *   - double-click renaming, Ctrl+Y / Delete shortcuts, and the format and POU-wrapper
 *     view icons of the text pane
 *   - view option icons (line jumps, hide actions, return arrows, layout lock, auto-arrange)
 *   - the dashed "add a type" dock of a Declaration File and the empty project-file chooser
 */
(function (root) {
  'use strict';

  const ICONS = {
    select: '<path d="M5 3.5l10 6.5-4.2 1.1L8.8 16z"/>',
    connect: '<circle cx="4.5" cy="15.5" r="1.8"/><circle cx="15.5" cy="4.5" r="1.8"/><path d="M6.3 15.5H9a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 1 1.5-1.5h1.7"/>',
    add: '<path d="M10 4v12M4 10h12"/>',
    branch: '<path d="M3 10h3M14 10h3M6 7.5v5M14 7.5v5M6 7.5A1.5 1.5 0 0 1 7.5 6h5A1.5 1.5 0 0 1 14 7.5M6 12.5A1.5 1.5 0 0 0 7.5 14h5a1.5 1.5 0 0 0 1.5-1.5"/>',
    split: '<path d="M3 10h3M6 7.5v5M6 7.5A1.5 1.5 0 0 1 7.5 6H17M6 12.5A1.5 1.5 0 0 0 7.5 14H17"/>',
    join: '<path d="M17 10h-3M14 7.5v5M14 7.5A1.5 1.5 0 0 0 12.5 6H3M14 12.5a1.5 1.5 0 0 1-1.5 1.5H3"/>',
    nest: '<rect x="3" y="4" width="14" height="12" rx="1.5"/><path d="M6 10h1.5M12.5 10H14M7.5 8v4M12.5 8v4M7.5 8h5M7.5 12h5"/>',
    fork: '<path d="M10 3v4.5M4 7.5h12M4 11h12M6 11v6M14 11v6"/>',
    sync: '<path d="M10 17v-4.5M4 12.5h12M4 9h12M6 9V3M14 9V3"/>',
    more: '<circle cx="4.5" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="10" r="1.2" fill="currentColor" stroke="none"/>',
    format: '<path d="M3 5h14M3 8.5h9M3 12h14M3 15.5h9"/>',
    wrapper: '<path d="M7 4H4.5v12H7M13 4h2.5v12H13M8 10h4"/>',
    nodes: '<circle cx="5" cy="10" r="1.8"/><circle cx="15" cy="10" r="1.8"/><path d="M2.5 10h.7M6.8 10h6.4M16.8 10h.7"/>',
    adapters: '<rect x="3" y="5" width="4" height="10" rx="1.5"/><rect x="13" y="5" width="4" height="10" rx="1.5"/><path d="M7 8.5h6M7 11.5h6"/>',
    bundle: '<path d="M3 5h4a2 2 0 0 1 2 2v1a2 2 0 0 0 2 2h6M3 15h4a2 2 0 0 0 2-2v-1a2 2 0 0 1 2-2"/>',
    ungroup: '<path d="M17 5h-4a2 2 0 0 0-2 2v1a2 2 0 0 1-2 2H3M17 15h-4a2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2"/>',
    outline: '<rect x="3" y="3" width="10" height="10" rx="1.5" stroke-dasharray="2 2.2"/><path d="M11 11l6 6M17 12.5V17h-4.5"/>',
    jumps: '<path d="M10 3v14M3 12h4.5a2.5 2.5 0 0 1 5 0H17"/>',
    actions: '<rect x="3" y="4" width="8" height="12" rx="1.5"/><rect x="13" y="4" width="4" height="4" rx="1"/><rect x="13" y="12" width="4" height="4" rx="1"/><path d="M11 6h2M11 14h2"/>',
    returns: '<path d="M4 5h9a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3H5M8 9l-3 3 3 3"/>',
    lock: '<rect x="4.5" y="9" width="11" height="7.5" rx="1.5"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>',
    unlock: '<rect x="4.5" y="9" width="11" height="7.5" rx="1.5"/><path d="M7 9V6.5a3 3 0 0 1 5.5-1.6"/>',
    arrange: '<rect x="3" y="3" width="6" height="5" rx="1.5"/><rect x="11" y="12" width="6" height="5" rx="1.5"/><path d="M6 8v2h8v2"/>',
    crossdrag: '<path d="M4 6h8M9.5 3.5 12 6 9.5 8.5M16 14H8M10.5 11.5 8 14l2.5 2.5"/>',
  };
  const icon = (name) => {
    const glyph = ICONS[name] || ICONS.more;
    return `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph}</svg>`;
  };

  // Which tools each mode shows. `target` is the hidden command a tool maps to.
  const TOOLS = {
    ld: ['select', 'branch', 'split', 'join', 'nest', 'add', 'more'],
    fbd: ['select', 'connect', 'add', 'more'],
    sfc: ['select', 'fork', 'sync', 'add', 'more'],
    hd: ['select', 'connect', 'bundle', 'ungroup', 'outline', 'add', 'more'],
    proj: ['select', 'connect', 'add', 'more'],
  };
  const TOOL_INFO = {
    select: { title: 'Select element (Esc)' },
    connect: { title: 'Connect element', target: '#hdConnect' },
    bundle: { title: 'Bundle the Ctrl+clicked wires as an adapter', target: '#hdBundleCreate' },
    ungroup: { title: 'Ungroup the selected adapter', target: '#hdBundleUngroup' },
    outline: { title: 'Grow or shrink the outline of the holon block' },
    branch: { title: 'Branch element: add a parallel branch beside the selection', target: '#ldBranch' },
    split: { title: 'Split element: add a parallel output branch', target: '#ldOutput' },
    join: { title: 'Join: insert a JOIN after the selected branch (the group splits there)', target: '#ldJoinBranch' },
    nest: { title: 'Nest: wrap the selection in a new nested parallel branch', target: '#ldNestBranch' },
    fork: { title: 'Fork elements: one transition that activates several steps' },
    sync: { title: 'Sync elements: one transition that joins several steps' },
    add: { title: 'Add element' },
    more: { title: 'Additional controls' },
  };

  // ---- the add-element menu: icons, friendly names and the saved window layout
  const ICON_BASE = 'assets/block-icons/';
  // Item key (upper case) -> icon file under assets/block-icons, without the .svg extension.
  // The order here is the order inside a section of the add menu. A section is the folder the
  // icon lives in (see CATEGORY), so moving an icon between folders moves the entry with it.
  const ICON_FILES = {
    // arithmetic
    ADD: 'arithmetic/add', SUB: 'arithmetic/subtract', MUL: 'arithmetic/multiply',
    DIV: 'arithmetic/divide', MOD: 'arithmetic/modulus', NEG: 'arithmetic/negate',
    ABS: 'arithmetic/absolute',
    // coils
    OTE: 'coils/coil', OTD: 'coils/negated_coil', OTL: 'coils/set_coil', OTU: 'coils/reset_coil',
    OTP: 'coils/rising_coil', OTN: 'coils/falling_coil', NMO: 'coils/numeric_output',
    // common: timers, counters, triggers and the reset-dominant bistable
    TON: 'common/timer_on', TOF: 'common/timer_off', TP: 'common/timer_pulse',
    TONR: 'common/timer_on_reset', TOFR: 'common/timer_off_reset',
    RTO: 'common/retentive_timer_on', RTOR: 'common/retentive_timer_on_reset',
    CTU: 'common/counter_up', CTD: 'common/counter_down', CTUD: 'common/counter_up_down',
    R_TRIG: 'common/rising_trigger', F_TRIG: 'common/falling_trigger',
    // contacts
    XIC: 'contacts/contact', XIO: 'contacts/closed_contact', XIP: 'contacts/rising_contact',
    XIN: 'contacts/falling_contact', RISING: 'contacts/rising_contact',
    FALLING: 'contacts/falling_contact', LD_NOT: 'contacts/not', NMI: 'contacts/numeric_input',
    // gates
    AND: 'gates/and', OR: 'gates/or', NOT: 'gates/not', NAND: 'gates/not_and', NOR: 'gates/not_or',
    XOR: 'gates/exclusive_or', XNOR: 'gates/exclusive_not_or', IMPLY: 'gates/imply',
    NIMPLY: 'gates/not_imply', SEL: 'gates/select', SR: 'gates/set_reset', RS: 'gates/reset_set',
    // logic: comparisons
    EQ: 'logic/equal', GRT: 'logic/greater', GT: 'logic/greater', GEQ: 'logic/greater_equal',
    GE: 'logic/greater_equal', LES: 'logic/lesser', LT: 'logic/lesser', LEQ: 'logic/lesser_equal',
    LE: 'logic/lesser_equal', NEQ: 'logic/not_equal', NE: 'logic/not_equal',
    // miscellaneous
    MIN: 'miscellaneous/minimum', MAX: 'miscellaneous/maximum', LIMIT: 'miscellaneous/limit', MOV: 'miscellaneous/move', RES: 'miscellaneous/reset',
    // predefined IEC 61499 event function blocks
    E_SPLIT: 'events/split', E_MERGE: 'events/merge', E_REND: 'events/rend', E_PERMIT: 'events/permit',
    E_SELECT: 'events/select', E_SWITCH: 'events/switch', E_DELAY: 'events/delay',
    E_RESTART: 'events/restart', E_CYCLE: 'events/cycle', E_TRAIN: 'events/train',
    E_TABLE: 'events/table', E_N_TABLE: 'events/multi_table', E_SR: 'events/set_reset',
    E_RS: 'events/reset_set', E_D_FF: 'events/flip_flop', E_R_TRIG: 'events/rising',
    E_F_TRIG: 'events/falling', E_CTU: 'events/counter_up',
  };
  // The section title of each icon folder. Logic contains comparator signs; gates are separate.
  const CATEGORY = {
    arithmetic: 'Arithmetic', coils: 'Coils', common: 'Common', contacts: 'Contacts',
    events: 'Event Blocks', gates: 'Gates', logic: 'Logic', miscellaneous: 'Miscellaneous',
  };
  // Where the sections go; sections not listed come after these, user-defined blocks last.
  const CATEGORY_ORDER = ['Diagrams', 'Rungs', 'Arithmetic', 'Coils', 'Common', 'Contacts', 'Event Blocks', 'Gates', 'Logic', 'Miscellaneous'];
  // The blocks spelled out, instead of their IEC / Rockwell acronyms (which stay searchable).
  const SPELLED_OUT = {
    ADD: 'Add', SUB: 'Subtract', MUL: 'Multiply', DIV: 'Divide', MOD: 'Modulus', NEG: 'Negate',
    ABS: 'Absolute', NEQ: 'Not Equal', NE: 'Not Equal',
    OTE: 'Coil', OTD: 'Negated Coil', OTL: 'Set Coil', OTU: 'Reset Coil', OTP: 'Rising Coil',
    OTN: 'Falling Coil', NMO: 'Numeric Output',
    TON: 'Timer On', TOF: 'Timer Off', TP: 'Timer Pulse', TONR: 'Timer On Reset',
    TOFR: 'Timer Off Reset', RTO: 'Retentive Timer On', RTOR: 'Retentive Timer On Reset',
    CTU: 'Counter Up', CTD: 'Counter Down', CTUD: 'Counter Up/Down', R_TRIG: 'Rising Trigger',
    F_TRIG: 'Falling Trigger', RS: 'Reset-Set',
    XIC: 'Contact', XIO: 'Closed Contact', XIP: 'Rising Contact', XIN: 'Falling Contact',
    RISING: 'Rising Edge', FALLING: 'Falling Edge', LD_NOT: 'Not', NMI: 'Numeric Input',
    AND: 'And', OR: 'Or', NOT: 'Not', NAND: 'Not And', NOR: 'Not Or', XOR: 'Exclusive Or',
    XNOR: 'Exclusive Not Or', IMPLY: 'Imply', NIMPLY: 'Not Imply', SEL: 'Select', SR: 'Set-Reset',
    EQ: 'Equal', GRT: 'Greater', GT: 'Greater', GEQ: 'Greater Equal', GE: 'Greater Equal',
    LES: 'Lesser', LT: 'Lesser', LEQ: 'Lesser Equal', LE: 'Lesser Equal',
    MIN: 'Minimum', MAX: 'Maximum', LIMIT: 'Limit', MOV: 'Move', RES: 'Reset',
  };
  // The names the menu shows for the predefined event blocks (the IEC names stay in the tooltip).
  const EVENT_BLOCK_NAMES = {
    E_SPLIT: 'Split', E_MERGE: 'Merge', E_REND: 'Rend', E_PERMIT: 'Permit', E_SELECT: 'Select',
    E_SWITCH: 'Switch', E_DELAY: 'Delay', E_RESTART: 'Restart', E_CYCLE: 'Cycle', E_TRAIN: 'Train',
    E_TABLE: 'Table', E_N_TABLE: 'Multi-Table', E_SR: 'Set-Reset', E_RS: 'Reset-Set',
    E_D_FF: 'Flip-Flop', E_R_TRIG: 'Rising Trigger', E_F_TRIG: 'Falling Trigger', E_CTU: 'Counter-Up',
  };
  // Interface pins and block instances have no file in assets/block-icons; they are drawn here.
  // Match the event-wire green used by the graphical editor (styles/main.css).
  const PIN_GREEN = '#1b8a5a';
  const PIN_BLUE = '#5B9BE0';
  const pinIcon = (color, out) =>
    `<svg viewBox="0 0 64 64" fill="none" stroke-width="3" stroke-linecap="round" aria-hidden="true">${
      out
        ? `<line x1="14" y1="20" x2="14" y2="44" stroke="currentColor"/><circle cx="18" cy="32" r="5" stroke="${color}"/><line x1="23" y1="32" x2="54" y2="32" stroke="${color}"/>`
        : `<line x1="50" y1="20" x2="50" y2="44" stroke="currentColor"/><circle cx="46" cy="32" r="5" stroke="${color}"/><line x1="10" y1="32" x2="41" y2="32" stroke="${color}"/>`
    }</svg>`;
  const INSTANCE_ICON =
    '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 18h12v-4h16v4h12v8h-4a4 4 0 0 0 0 12h4v8H12z"/><path d="M32 28v12M26 34h12" stroke="currentColor"/></svg>';
  const INTERNAL_ICON =
    '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="12" y="16" width="40" height="32" rx="4"/><path d="M24 28l6 8M30 28l-6 8M36 36h6"/></svg>';
  const KIND_ICONS = {
    eventIn: pinIcon(PIN_GREEN, false),
    eventOut: pinIcon(PIN_GREEN, true),
    varIn: pinIcon(PIN_BLUE, false),
    varOut: pinIcon(PIN_BLUE, true),
    varInOut: `<svg viewBox="0 0 64 64" fill="none" stroke-width="3" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="20" x2="12" y2="44" stroke="currentColor"/><line x1="52" y1="20" x2="52" y2="44" stroke="currentColor"/><circle cx="17" cy="32" r="4.5" stroke="${PIN_BLUE}"/><circle cx="47" cy="32" r="4.5" stroke="${PIN_BLUE}"/><line x1="21.5" y1="32" x2="42.5" y2="32" stroke="${PIN_BLUE}"/></svg>`,
    local: INSTANCE_ICON,
  };

  // Structure elements (rungs, diagrams, SFC chart parts) are told apart by mode and label; the
  // project files by the kind they add. Their icons live in assets/block-icons like the others.
  const ELEMENT_ICONS = {
    ld: { Rung: 'structure/rung' },
    fbd: { Diagram: 'structure/diagram' },
    sfc: { Chart: 'sfc/chart', Step: 'sfc/step', Transition: 'sfc/transition', Action: 'sfc/action' },
  };
  // The ECC chart of a BASIC block (the holon editor): rounded states, drawn in assets/block-icons/ecc.
  const ECC_ICONS = { Step: 'ecc/step', Transition: 'ecc/transition', Action: 'ecc/action' };
  const PROJECT_ICONS = {
    resource: 'project/resource', task: 'project/task', program: 'project/program_instance', // IEC 61131
    device: 'project/device', dresource: 'project/resource', application: 'project/application', // IEC 61499
  };
  // The keyword each structure option writes into the file (RUNG, CHART, VAR, ...). It is the
  // tooltip of the option and the code the name toggle of the add menu shows.
  const KEYWORDS = {
    ld: { Rung: 'RUNG' },
    fbd: { Diagram: 'DIAGRAM' },
    sfc: { Chart: 'CHART', Step: 'STEP', Transition: 'TRANSITION', Action: 'ACTION' },
    ecc: { Step: 'STEP', Transition: 'TRANSITION', Action: 'ACTION' },
  };
  const HD_KEYWORDS = { eventIn: 'EVENT_INPUT', eventOut: 'EVENT_OUTPUT', varIn: 'VAR_INPUT', varOut: 'VAR_OUTPUT', varInOut: 'VAR_IN_OUT', local: 'VAR' };
  const PROJECT_KEYWORDS = {
    resource: 'RESOURCE', task: 'TASK', program: 'PROGRAM', device: 'DEVICE', dresource: 'RESOURCE', application: 'APPLICATION',
  };
  function keywordFor(item, currentMode) {
    const set = item.set || {};
    if (currentMode === 'proj') return PROJECT_KEYWORDS[set.projKind] || '';
    if (currentMode === 'hd') return set.hdKind ? HD_KEYWORDS[set.hdKind] || '' : (KEYWORDS.ecc[item.label] && item.group === 'Chart' ? KEYWORDS.ecc[item.label] : '');
    return (KEYWORDS[currentMode] || {})[item.label] || '';
  }
  const fileIcon = (name) => (name ? { file: ICON_BASE + name + '.svg' } : null);

  /** `Event input` -> `Event Input`; small joining words stay lower case. */
  const titleCase = (text) =>
    String(text).replace(/[A-Za-z][A-Za-z/]*/g, (w, at) =>
      at > 0 && /^(or|of|and|to|a|the)$/.test(w) ? w : w.replace(/(^|\/)([a-z])/g, (m, a, c) => a + c.toUpperCase()),
    );

  /** The icon of an add-menu item: { file } (an asset), { svg } (drawn here) or null. */
  function iconFor(item, currentMode) {
    const set = item.set || {};
    if (set.hdKind) {
      // the BASIC block's `local` kind is an internal variable, the COMPOSITE block's an instance
      const svg = set.hdKind === 'local' && !/instance/i.test(item.label) ? INTERNAL_ICON : KIND_ICONS[set.hdKind];
      return svg ? { svg } : null;
    }
    if (currentMode === 'proj') return fileIcon(PROJECT_ICONS[set.projKind]);
    if (currentMode === 'hd' && item.group === 'Chart') return fileIcon(ECC_ICONS[item.label]);
    const element = fileIcon((ELEMENT_ICONS[currentMode] || {})[item.label]);
    if (element) return element;
    const click = String(item.click || '');
    const dk = /data-k="([A-Z_]+)"/.exec(click);
    const raw = set.hdEventBlockType || set.ldMathOp || set.ldCompareOp || set.lop || set.bt || (dk && dk[1]) || '';
    let key = String(raw).toUpperCase();
    // typed FBD functions are named like `add_real`: drop the data type suffix
    if (!ICON_FILES[key]) key = key.replace(/_(S?U?[DL]?INT|REAL|LREAL|BYTE|D?L?WORD)$/, '');
    // the ladder NOT inverts the rung (a contact); the FBD NOT is a gate
    if (key === 'NOT' && currentMode === 'ld' && !Object.prototype.hasOwnProperty.call(set, 'lop')) key = 'LD_NOT';
    return ICON_FILES[key] ? { file: ICON_BASE + ICON_FILES[key] + '.svg', key, raw: String(raw) } : null;
  }

  // The window layout of the add menu (view mode and size) is remembered between openings.
  const PALETTE_KEY = 'manifold.addMenu';
  // names: how the options are named - `name` (Retentive Timer On Reset), `code` (RTOR) or both.
  const NAME_MODES = ['name', 'code', 'both'];
  const PALETTE_DEFAULT = { view: 'icons', names: 'name', w: 420, h: 560 };
  const PALETTE_MIN = { w: 240, h: 180 };
  function loadPaletteState(storage) {
    try {
      const saved = JSON.parse(storage.getItem(PALETTE_KEY) || 'null');
      if (saved && typeof saved === 'object')
        return {
          view: saved.view === 'compact' ? 'compact' : 'icons',
          names: NAME_MODES.includes(saved.names) ? saved.names : PALETTE_DEFAULT.names,
          w: Number.isFinite(saved.w) ? saved.w : PALETTE_DEFAULT.w,
          h: Number.isFinite(saved.h) ? saved.h : PALETTE_DEFAULT.h,
        };
    } catch (e) {
      // no storage, or unreadable: use the defaults
    }
    return Object.assign({}, PALETTE_DEFAULT);
  }
  function savePaletteState(storage, state) {
    try {
      storage.setItem(PALETTE_KEY, JSON.stringify(state));
    } catch (e) {
      // the layout is a convenience; losing it is fine
    }
  }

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

  /** Whether the add-element menu should offer the predefined event function blocks. */
  function showsEventBlockItems(block) {
    return !!block && block.type === 'CompositeBlock';
  }

  /**
   * The hidden button that resets the route of the connection under a Shift+click, or '' when
   * the click is not on a wire of the current graphical mode.
   */
  function routeResetTarget(modeName, target) {
    if (!target || typeof target.closest !== 'function') return '';
    if (modeName === 'fbd' && target.closest('.fbd-wire')) return '#fbdRouteReset';
    if (modeName === 'hd' && target.closest('.hd-wire-group, .hd-route-handle')) return '#hdRouteReset';
    return '';
  }

  /**
   * Coordinates (relative to the pane) for a popover just above `button`, kept inside the pane.
   * The left edge never crosses the pane's left edge, which is the divider beside the text editor.
   */
  function popoverAbove(button, pane, size, gap) {
    const margin = 4;
    const width = Math.max(0, Math.min(size.w, pane.width - margin * 2));
    const left = Math.max(margin, Math.min(button.left - pane.left, pane.width - width - margin));
    const top = Math.max(margin, button.top - pane.top - size.h - (gap === undefined ? 8 : gap));
    return { left, top, width };
  }

  /** The right-click menu of Ladder mode: chip label and the toolbar key of the element it adds. */
  const LD_CONTEXT_ADDS = [
    ['Add rung', 'RUNG'],
    ['Add coil', 'OTE'],
    ['Add contact', 'XIC'],
    ['Add not', 'NOT'],
    ['Add numeric input', 'NMI'],
    ['Add numeric output', 'NMO'],
    ['Add move', 'MOV'],
  ];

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
        // TON is the generic Timer button; the timers come from the function-block list below
        const skip = ['PAR', 'PARNEST', 'OUT', 'LD_MATH', 'LD_COMPARE', 'INS', 'TON'];
        doc.querySelectorAll('#bar [data-k]').forEach((b) => {
          const k = b.getAttribute('data-k');
          if (skip.includes(k)) return;
          const titleEl = b.closest('.tool-cluster') && b.closest('.tool-cluster').querySelector('.tool-cluster-title');
          items.push({
            label: k === 'RUNG' ? 'Rung' : textOf(b),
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
          items.push({ label: o.text, group: (o.parentElement && o.parentElement.label) || 'Function blocks', set: { lop: o.value }, click: '#bar [data-k="INS"]' }),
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
        items.push({
          label: 'Diagram',
          group: 'Diagrams',
          keepGroup: true,
          hint: 'Create a new function-block diagram',
          click: '#fbdAddDiagram',
          inputs: [text('nm', 'diagram name', { label: 'diagram name', sync: true })],
        });
      } else if (m === 'sfc') {
        items.push(
          {
            label: 'Chart',
            group: 'Charts',
            hint: 'Add an empty CHART with this name',
            click: '#sfcAddChart',
            inputs: [text('nm', 'chart name', { label: 'chart name' })],
          },
          { label: 'Step', group: 'Charts', click: '#asb', inputs: [text('nm', 'step name')] },
          {
            label: 'Transition',
            group: 'Charts',
            click: '#atr',
            inputs: [sel('sto', { label: 'to' }), text('sc', 'condition', { label: 'condition' })],
            needs: 'Select a step first.',
          },
          {
            label: 'Action',
            group: 'Charts',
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
        const hdAst = ed.tryParse ? ed.tryParse() : null;
        const hdBlock = hdAst && IEC.hdEdit && IEC.hdEdit.blockOf(hdAst);
        optionsOf('hdKind').forEach((o) =>
          items.push({ label: titleCase(o.text), group: 'Interface & Instances', set: { hdKind: o.value }, click: '#hdAdd', inputs: [text('hdName', 'name'), text('hdType', 'type', { optional: true })] }),
        );
        // Predefined event function blocks are instances, so only a COMPOSITE block can hold them.
        if (showsEventBlockItems(hdBlock)) {
          optionsOf('hdEventBlockType').forEach((o) =>
            items.push({ label: EVENT_BLOCK_NAMES[o.value] || o.text, group: 'Event Blocks', hint: o.value, set: { hdEventBlockType: o.value }, click: '#hdEventBlockAdd', inputs: [text('hdEventBlockName', 'instance name')] }),
          );
        }
        // The ECC chart belongs to a BASIC block; a COMPOSITE (or SERVICE) block has none to add to.
        if (showsEccItems(hdBlock)) {
          items.push(
            { label: 'Step', group: 'Chart', click: '#eccAddStep', inputs: [text('eccStepName', 'step name'), { id: 'eccInitial', kind: 'check', label: 'initial' }] },
            { label: 'Transition', group: 'Chart', click: '#eccAddTransition', inputs: [sel('eccTarget', { label: 'to' }), text('eccCondition', 'condition')], needs: 'Select a step first.' },
            { label: 'Action', group: 'Chart', click: '#eccAddAction', inputs: [text('eccAlgorithm', 'algorithm')], needs: 'Select a step first.' },
          );
        }
      } else if (m === 'proj') {
        const projAst = ed.proj && ed.proj.ast ? ed.proj.ast() : null;
        const addGroup = projAst && projAst.model === 'system' ? 'System' : 'Configuration';
        optionsOf('projKind').forEach((o) =>
          items.push({ label: o.text, group: addGroup, set: { projKind: o.value }, click: '#projAdd', inputs: [text('projName', 'name'), text('projArg', 'target / argument', { optional: true })] }),
        );
      }
      return organise(items, m);
    }

    /**
     * Icons for every item; in LD and FBD also the sections of the icon folders, the blocks
     * spelled out (`Timer On` for TON) and the section order of CATEGORY_ORDER.
     */
    function organise(items, m) {
      items.forEach((item) => {
        const icon = iconFor(item, m);
        if (icon) item.icon = icon;
        // the block's own name (TON, E_PERMIT, ...), for the code view of the add menu
        if (icon && icon.key) item.code = String(icon.raw).toUpperCase();
        else {
          const keyword = keywordFor(item, m);
          if (keyword) {
            item.code = keyword;
            item.hint = keyword;
          }
        }
      });
      if (m !== 'ld' && m !== 'fbd') return items;
      const rank = (group) => {
        const at = CATEGORY_ORDER.indexOf(group);
        return at >= 0 ? at : /user/i.test(group || '') ? 99 : 50;
      };
      const order = Object.keys(ICON_FILES);
      items.forEach((item, seq) => {
        item.seq = seq;
        const icon = item.icon;
        if (icon && icon.key) {
          item.alias = `${item.label} ${icon.raw}`;
          item.label = SPELLED_OUT[icon.key] || item.label;
          if (!item.hint) item.hint = String(icon.raw).toUpperCase();
          item.group = CATEGORY[icon.file.split('/').slice(-2)[0]] || item.group;
          item.order = order.indexOf(icon.key);
        } else if (m === 'fbd' && !item.keepGroup && !/user/i.test(item.group || '')) {
          // functions without an icon (such as conversions) go with the miscellaneous ones
          item.alias = item.label;
          item.code = item.label;
          item.label = titleCase(item.label.replace(/_/g, ' '));
          item.group = 'Miscellaneous';
        }
      });
      return items.sort(
        (x, y) =>
          rank(x.group) - rank(y.group) ||
          (x.order === undefined ? 1e6 : x.order) - (y.order === undefined ? 1e6 : y.order) ||
          x.seq - y.seq,
      );
    }

    const rename = () => {
      const m = mode();
      return m === 'proj'
        ? { label: 'Rename', click: '#projRen', inputs: [text('projRn', 'new name', { sync: true })] }
        : { label: 'Rename', click: '#ren', inputs: [text('rn', 'new name', { sync: true })] };
    };

    function contextItems() {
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
          { label: 'Update transition', click: '#eccUpdateTransition', inputs: [sel('eccTarget', { sync: true }), text('eccCondition', 'condition', { sync: true })] },
          { label: 'Bundle as adapter', click: '#hdBundleCreate' },
          { label: 'Ungroup bundle', click: '#hdBundleUngroup' },
          adapterToggleItem(ed.hd && ed.hd.selectedWire ? ed.hd.selectedWire() : null),
          { label: 'Reset wire route', click: '#hdRouteReset' },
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
    let popCleanup = null;
    let dismissStepHover = null;

    function clearPopCleanup() {
      if (!popCleanup) return;
      const cleanup = popCleanup;
      popCleanup = null;
      cleanup();
    }

    function showPop(kind) {
      clearPopCleanup();
      pop.hidden = false;
      popKind = kind;
      pop.classList.remove('ft-context', 'ft-palette', 'ft-card', 'ft-stepdelete');
      pop.removeAttribute('data-view');
      pop.style.left = '';
      pop.style.top = '';
      pop.style.right = '';
      pop.style.width = '';
      pop.style.height = '';
      pop.style.maxHeight = '';
      pop.style.transform = '';
    }

    function closePop() {
      clearPopCleanup();
      if (ed.hd && ed.hd.setPlacement && popKind === 'add') ed.hd.setPlacement(null);
      pop.hidden = true;
      pop.innerHTML = '';
      pop.classList.remove('ft-context', 'ft-palette', 'ft-card', 'ft-stepdelete');
      pop.removeAttribute('data-view');
      popKind = null;
      refresh();
    }

    /**
     * The input controls of an item (name, type, ...). `onEnter` runs when Enter is pressed in one
     * of them. Returns the field wrappers to show and a `values()` reader for them.
     */
    function fieldsFor(item, onEnter) {
      const controls = {};
      const nodes = [];
      (item.inputs || []).forEach((input) => {
        input.key = input.key || '';
        const wrap = make('label', 'ft-field' + (input.kind === 'check' ? ' ft-field-check' : ''));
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
          if (input.label) wrap.appendChild(make('span', 'ft-field-cap', input.label));
        } else if (input.kind === 'check') {
          control = make('input');
          control.type = 'checkbox';
          control.checked = input.sync && source ? source.checked : false;
          wrap.appendChild(make('span', 'ft-field-cap', input.label || ''));
        } else {
          const caption = input.label || input.placeholder;
          if (caption) wrap.appendChild(make('span', 'ft-field-cap', caption));
          control = make('input');
          control.type = 'text';
          control.autocomplete = 'off';
          control.spellcheck = false;
          control.placeholder = input.placeholder || '';
          control.value = input.sync && source ? source.value : '';
        }
        wrap.appendChild(control);
        nodes.push(wrap);
        controls[input.id + ':' + input.key] = control;
        control.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onEnter();
          }
        });
      });
      const values = () => {
        const out = {};
        Object.keys(controls).forEach((k) => {
          const c = controls[k];
          out[k] = c.type === 'checkbox' ? c.checked : c.value;
        });
        return out;
      };
      return { nodes, values, controls };
    }

    const sharedValuesOf = (shared) => {
      const out = {};
      Object.keys(shared || {}).forEach((id) => (out[id] = shared[id].type === 'checkbox' ? shared[id].checked : shared[id].value));
      return out;
    };

    /** One row of a palette/menu: the item's button, with its inputs when it has some. */
    function rowFor(item, shared) {
      const row = make('div', 'ft-row');
      const disabled = !!query(item.click) && query(item.click).disabled && !item.needs;
      const button = make('button', 'ft-item', item.label);
      button.type = 'button';
      if (item.hint) button.title = item.hint;
      if (disabled) button.classList.add('ft-off');
      row.appendChild(button);
      const fields = fieldsFor(item, go);
      fields.nodes.forEach((n) => row.appendChild(n));
      function go() {
        if (run(item, fields.values(), sharedValuesOf(shared))) closePop();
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
        operand.placeholder = 'optional';
        operand.setAttribute('aria-label', 'Name or operand for the new element');
        operand.value = $('nm') ? $('nm').value : '';
        shared.nm = operand;
        // label and input share one field, so they read as a single control
        const field = make('label', 'ft-field');
        field.appendChild(make('span', 'ft-field-label', 'name / operand'));
        field.appendChild(operand);
        wrap.appendChild(field);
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

    const store = (() => {
      try {
        return root.localStorage || null;
      } catch (e) {
        return null;
      }
    })();
    let paletteState = store ? loadPaletteState(store) : Object.assign({}, PALETTE_DEFAULT);
    const rememberPalette = () => store && savePaletteState(store, paletteState);

    const VIEW_BUTTONS = [
      { view: 'icons', title: 'Icon view', svg: '<rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="11" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="11" width="6" height="6" rx="1.5"/><rect x="11" y="11" width="6" height="6" rx="1.5"/>' },
      { view: 'compact', title: 'Compact view', svg: '<rect x="2.5" y="3.5" width="9" height="4" rx="2"/><rect x="13" y="3.5" width="4.5" height="4" rx="2"/><rect x="2.5" y="12.5" width="5" height="4" rx="2"/><rect x="9" y="12.5" width="8.5" height="4" rx="2"/>' },
    ];

    /** One option of the add menu: the item's name, with its icon in the icon view. */
    function optionFor(item, onPick) {
      const button = make('button', 'ft-opt');
      button.type = 'button';
      button.title = item.hint || item.label;
      const disabled = !!query(item.click) && query(item.click).disabled && !item.needs;
      if (disabled) button.classList.add('ft-off');
      const naming = paletteState.names;
      const name = make('span', 'ft-opt-name', naming === 'code' && item.code ? item.code : item.label);
      if (naming === 'both' && item.code) {
        name.appendChild(doc.createTextNode(' '));
        name.appendChild(make('code', 'ft-code', item.code));
      }
      button.appendChild(name);
      if (item.icon) {
        const art = make('span', 'ft-opt-art');
        if (item.icon.svg) art.innerHTML = item.icon.svg;
        else {
          const img = make('img', 'ft-ico');
          img.src = item.icon.file;
          img.alt = '';
          img.loading = 'lazy';
          img.draggable = false;
          art.appendChild(img);
        }
        button.appendChild(art);
      } else button.classList.add('ft-noicon');
      button.addEventListener('click', () => onPick(item, button));
      return button;
    }

    function openPalette(query) {
      pop.innerHTML = '';
      showPop('add');
      pop.classList.add('ft-palette');
      pop.setAttribute('data-view', paletteState.view);

      // header: search bar and the two view buttons
      const head = make('div', 'ft-head');
      const search = make('input', 'ft-search');
      search.type = 'search';
      search.placeholder = 'Search elements\u2026';
      search.setAttribute('aria-label', 'Search elements');
      if (query) search.value = query;
      head.appendChild(search);
      const viewButtons = VIEW_BUTTONS.map((v) => {
        const b = make('button', 'ft-viewbtn');
        b.type = 'button';
        b.title = v.title;
        b.setAttribute('aria-label', v.title);
        b.innerHTML = `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${v.svg}</svg>`;
        b.addEventListener('click', () => setView(v.view));
        head.appendChild(b);
        return { b, view: v.view };
      });
      // Third control: cycles the option names - full name, block code, full name with code.
      const NAME_TITLES = {
        name: 'Names: full names (click to show block codes)',
        code: 'Names: block codes (click to show both)',
        both: 'Names: full names with codes (click for full names only)',
      };
      const namesBtn = make('button', 'ft-viewbtn ft-namesbtn');
      namesBtn.type = 'button';
      namesBtn.innerHTML =
        '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 6L3 10l4 4M13 6l4 4-4 4M11.5 4l-3 12"/></svg>';
      head.appendChild(namesBtn);
      const applyNames = () => {
        const mode = paletteState.names;
        pop.setAttribute('data-names', mode);
        namesBtn.title = NAME_TITLES[mode];
        namesBtn.setAttribute('aria-label', NAME_TITLES[mode]);
        namesBtn.classList.toggle('ft-on', mode !== 'name');
        namesBtn.setAttribute('aria-pressed', String(mode !== 'name'));
      };
      namesBtn.addEventListener('click', () => {
        paletteState.names = NAME_MODES[(NAME_MODES.indexOf(paletteState.names) + 1) % NAME_MODES.length];
        applyNames();
        rememberPalette();
        draw();
      });
      applyNames();
      const setView = (view) => {
        paletteState.view = view;
        pop.setAttribute('data-view', view);
        viewButtons.forEach((x) => {
          x.b.classList.toggle('ft-on', x.view === view);
          x.b.setAttribute('aria-pressed', String(x.view === view));
        });
        rememberPalette();
      };

      const { shared, wrap } = sharedInputs();
      const scroll = make('div', 'ft-scroll');
      const composer = make('div', 'ft-composer');
      composer.hidden = true;
      const grip = make('div', 'ft-grip');
      grip.title = 'Drag to resize';
      grip.setAttribute('role', 'separator');
      grip.setAttribute('aria-label', 'Resize the add menu');
      grip.innerHTML = '<svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><path d="M1 5l8 8M1 9l4 4M1 1l12 12"/></svg>';

      pop.appendChild(head);
      if (wrap.children.length) pop.appendChild(wrap);
      pop.appendChild(scroll);
      pop.appendChild(composer);
      pop.appendChild(grip);
      setView(paletteState.view);

      // An item that needs a name (or other input) is finished in the composer under the list;
      // one without inputs is added at once.
      let picked = null;
      const closeComposer = () => {
        picked = null;
        composer.hidden = true;
        composer.innerHTML = '';
        scroll.querySelectorAll('.ft-opt.ft-picked').forEach((n) => n.classList.remove('ft-picked'));
      };
      const pick = (item, button) => {
        if (!(item.inputs || []).length) {
          if (run(item, {}, sharedValuesOf(shared))) closePop();
          return;
        }
        closeComposer();
        picked = item;
        button.classList.add('ft-picked');
        composer.hidden = false;
        // header: the element's icon, what is being added and where it lives, and a close button
        const top = make('div', 'ft-composer-head');
        const badge = make('span', 'ft-composer-badge');
        if (item.icon && item.icon.file) {
          const img = make('img', 'ft-ico');
          img.src = item.icon.file;
          img.alt = '';
          img.draggable = false;
          badge.appendChild(img);
        } else if (item.icon && item.icon.svg) badge.innerHTML = item.icon.svg;
        else badge.textContent = '+';
        top.appendChild(badge);
        const heading = make('div', 'ft-composer-heading');
        heading.appendChild(make('div', 'ft-composer-kicker', item.group ? `Add \u00B7 ${item.group}` : 'Add element'));
        const title = make('div', 'ft-composer-title', item.label);
        if (item.code) title.appendChild(make('code', 'ft-code', item.code));
        heading.appendChild(title);
        top.appendChild(heading);
        const x = make('button', 'ft-composer-x');
        x.type = 'button';
        x.title = 'Close (Esc)';
        x.setAttribute('aria-label', 'Close');
        x.innerHTML = '<svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12"/></svg>';
        x.addEventListener('click', dismiss);
        top.appendChild(x);
        composer.appendChild(top);

        const fields = fieldsFor(item, confirm);
        const body = make('div', 'ft-composer-body');
        fields.nodes.forEach((n) => body.appendChild(n));
        composer.appendChild(body);

        const actions = make('div', 'ft-composer-actions');
        const hint = make('span', 'ft-composer-keys');
        hint.innerHTML = '<kbd>\u21B5</kbd> add <kbd>Esc</kbd> cancel';
        actions.appendChild(hint);
        const cancel = make('button', 'ft-composer-cancel', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', dismiss);
        const add = make('button', 'ft-composer-add', 'Add');
        add.type = 'button';
        add.addEventListener('click', confirm);
        actions.appendChild(cancel);
        actions.appendChild(add);
        composer.appendChild(actions);
        function dismiss() {
          closeComposer();
          search.focus();
        }
        composer.onkeydown = (e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          dismiss();
        };
        function confirm() {
          if (run(item, fields.values(), sharedValuesOf(shared))) closePop();
        }
        const first = composer.querySelector('input[type="text"], select');
        if (first) first.focus();
        button.scrollIntoView && button.scrollIntoView({ block: 'nearest' });
      };

      const items = addItems();
      let firstVisible = null;
      const draw = () => {
        const needle = search.value.trim().toLowerCase();
        const shown = items.filter((i) => !needle || `${i.label} ${i.alias || ''} ${i.code || ''} ${i.group || ''} ${i.hint || ''}`.toLowerCase().includes(needle));
        scroll.innerHTML = '';
        firstVisible = null;
        let section = null;
        let group = null;
        shown.forEach((item) => {
          if (!section || item.group !== group) {
            group = item.group;
            if (group) scroll.appendChild(make('div', 'ft-group', group));
            section = make('div', 'ft-opts');
            scroll.appendChild(section);
          }
          const node = optionFor(item, pick);
          if (picked === item) node.classList.add('ft-picked');
          if (!firstVisible) firstVisible = { item, node };
          section.appendChild(node);
        });
        if (!shown.length) scroll.appendChild(make('div', 'ft-empty', 'No element matches your search.'));
      };
      search.addEventListener('input', draw);
      search.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && firstVisible && search.value.trim()) {
          e.preventDefault();
          pick(firstVisible.item, firstVisible.node);
        }
      });
      draw();

      // size: the saved size, kept inside the view; anchored by its top-right corner
      const pane = () => ({ w: viewpane.clientWidth || 0, h: viewpane.clientHeight || 0 });
      const RIGHT_GAP = 66; // clear of the tool strip
      const EDGE = 14;
      const place = () => {
        const { w: pw, h: ph } = pane();
        let w = paletteState.w;
        let h = paletteState.h;
        if (pw) w = Math.max(PALETTE_MIN.w, Math.min(w, pw - RIGHT_GAP - EDGE));
        if (ph) h = Math.max(PALETTE_MIN.h, Math.min(h, ph - 2 * EDGE));
        pop.style.width = w + 'px';
        pop.style.height = h + 'px';
        pop.style.top = (ph ? Math.max(EDGE, Math.round((ph - h) / 2)) : EDGE) + 'px';
      };
      place();

      // the handle at the bottom-left corner: the window grows leftwards and downwards
      grip.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const box = pop.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const { w: pw, h: ph } = pane();
        const top = box.top - viewpane.getBoundingClientRect().top;
        const maxW = pw ? pw - RIGHT_GAP - EDGE : Infinity;
        const maxH = ph ? ph - top - EDGE : Infinity;
        try {
          grip.setPointerCapture(e.pointerId);
        } catch (err) {
          // pointer capture is optional
        }
        const move = (ev) => {
          paletteState.w = Math.round(Math.max(PALETTE_MIN.w, Math.min(maxW, box.width + (startX - ev.clientX))));
          paletteState.h = Math.round(Math.max(PALETTE_MIN.h, Math.min(maxH, box.height + (ev.clientY - startY))));
          pop.style.width = paletteState.w + 'px';
          pop.style.height = paletteState.h + 'px';
        };
        const stop = () => {
          grip.removeEventListener('pointermove', move);
          grip.removeEventListener('pointerup', stop);
          grip.removeEventListener('pointercancel', stop);
          rememberPalette();
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', stop);
        grip.addEventListener('pointercancel', stop);
      });

      search.focus();
      refresh();
    }

    function openMore() {
      pop.innerHTML = '';
      showPop('more');
      const list = make('div', 'ft-list');
      pop.appendChild(list);
      // The three-dot menu is intentionally empty for now; the command list lives in the
      // right-click context menu (contextItems()).
      listInto(list, [], {});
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
      pop.classList.add('ft-card');
      pop.appendChild(make('div', 'ft-empty', 'Which transition (a variable or a value) triggers it?'));
      const condField = make('label', 'ft-field');
      condField.appendChild(make('span', 'ft-field-cap', 'Transition condition'));
      const cond = make('input');
      cond.type = 'text';
      cond.autocomplete = 'off';
      cond.spellcheck = false;
      cond.placeholder = 'e.g. start_pb';
      cond.setAttribute('aria-label', 'Transition condition');
      condField.appendChild(cond);
      pop.appendChild(condField);
      const go = make('button', 'ft-composer-add ft-wide', kind === 'fork' ? 'Add fork' : 'Add sync join');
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
      const go = make('button', 'ft-composer-add ft-wide', kind === 'fork' ? 'Add fork' : 'Add sync join');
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
      const wasOn = fbdConnectOn;
      fbdConnectOn = !!on && mode() === 'fbd';
      els.view.classList.toggle('fbd-connecting', fbdConnectOn);
      if (fbdConnectOn) ed.info('Connect element: click an output pin, then input pins of compatible type (it stays selected). Esc stops.');
      else if (wasOn && ed.restoreStatus) ed.restoreStatus();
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
      if (name === 'bundle') {
        closePop();
        if (!enabled('#hdBundleCreate'))
          return ed.note('Ctrl+click two or more wires between the same blocks first.');
        $('hdBundleCreate').click();
        return;
      }
      if (name === 'ungroup') {
        closePop();
        if (!enabled('#hdBundleUngroup')) return ed.note('Select a bundle first.');
        $('hdBundleUngroup').click();
        return;
      }
      if (name === 'outline') {
        closePop();
        return openOutline();
      }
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
        const composite = m === 'hd' && !!els.view.querySelector('.hd-composite');
        const tools = (TOOLS[m] || []).filter(
          (name) => !(m === 'hd' && !composite && ['bundle', 'ungroup', 'outline'].includes(name)),
        );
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
        const canWrap =
          !!(ed.workspace && typeof ed.workspace.canTogglePouWrapper === 'function' &&
            ed.workspace.canTogglePouWrapper());
        const wrapperShown =
          !!(canWrap && ed.workspace && typeof ed.workspace.isPouWrapperShown === 'function' &&
            ed.workspace.isPouWrapperShown());
        // Plain text files have no format command, but an .il source file is still a
        // wrapped IL file; keep both text-editor actions beside each other there.
        fmtFab.hidden = m === 'text' && !canWrap;
        wrapFab.hidden = !canWrap;
        wrapFab.classList.toggle('ft-on', wrapperShown);
        wrapFab.setAttribute('aria-pressed', String(wrapperShown));
        const wrapperTitle = wrapperShown
          ? 'Hide wrapper (show declarations and diagrams only)'
          : 'Show wrapper (PROGRAM, FUNCTION_BLOCK or FUNCTION)';
        wrapFab.title = wrapperTitle;
        wrapFab.setAttribute('aria-label', wrapperShown ? 'Hide wrapper' : 'Show wrapper');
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
    // The view-option strip uses one order in every mode: buttons shared by more modes come
    // first, so e.g. cross-drag is leftmost in LD, FBD and SFC. Ties keep creation order.
    const OPTION_MODES = {
      nodes: ['ld', 'sfc'],
      crossdrag: ['ld', 'fbd', 'sfc'],
      adapters: ['hd'],
      jumps: ['fbd', 'hd'],
      actions: ['sfc'],
      returns: ['sfc'],
      lock: ['fbd'],
      arrange: ['fbd'],
    };
    function orderOptionButtons() {
      Object.keys(optionButtons)
        .sort((a, b) => {
          const shared = (OPTION_MODES[b] || []).length - (OPTION_MODES[a] || []).length;
          if (shared) return shared;
          return Object.keys(optionButtons).indexOf(a) - Object.keys(optionButtons).indexOf(b);
        })
        .forEach((name) => viewOptions.appendChild(optionButtons[name]));
    }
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
    optionButton('nodes', 'nodes', 'Show / hide connection nodes (hold Ctrl to show them)', () => {
      if (ed.nodes) ed.nodes.toggle();
    });
    optionButton(
      'crossdrag',
      'crossdrag',
      'Allow cross-dragging of elements: move or swap across rungs, diagrams and charts in this file',
      () => {
        ed.crossDragEnabled = !ed.crossDragEnabled;
        ed.info(
          ed.crossDragEnabled
            ? 'Cross-dragging on: drag FBD blocks between diagrams; Shift-drag ladder or SFC elements across rungs/charts.'
            : 'Cross-dragging off.',
        );
      },
    );
    optionButton('adapters', 'adapters', 'Expand / collapse all adapters', () => {
      $('hdAdapterExpandAll').click();
    });
    optionButton('jumps', 'jumps', 'Line jumps in all diagrams (the buttons beside the names set one diagram)', () => {
      const next = !allJumpsOn();
      Object.keys(ed.wireJumpOverrides).forEach((k) => delete ed.wireJumpOverrides[k]);
      $('fbdJumps').checked = next;
      $('fbdJumps').dispatchEvent(new Event('change'));
    });
    optionButton('actions', 'actions', 'Hide SFC action boxes', () => $('acts').click());
    optionButton('returns', 'returns', 'Return arrows: loop arrows or compact labels', () => {
      setControl('sfcReturn', $('sfcReturn').value === 'loop' ? 'compact' : 'loop');
    });
    optionButton('lock', 'lock', 'Unlock / lock the layout of all diagrams (the buttons beside the names set one diagram)', () => {
      if (ed.fbd && ed.fbd.toggleLayoutAll) ed.fbd.toggleLayoutAll();
    });
    optionButton('arrange', 'arrange', 'Auto-arrange the unlocked diagram', () => {
      if ($('fbdAutoArrange').disabled) return ed.note('Unlock the diagram layout to use auto-arrange.');
      $('fbdAutoArrange').click();
    });

    function refreshViewOptions() {
      const m = mode();
      const composite = m === 'hd' && !!els.view.querySelector('.hd-composite');
      const show = {
        nodes: m === 'ld' || m === 'sfc',
        crossdrag: m === 'ld' || m === 'fbd' || m === 'sfc',
        adapters: composite,
        jumps: m === 'fbd' || m === 'hd',
        actions: m === 'sfc',
        returns: m === 'sfc',
        lock: m === 'fbd',
        arrange: m === 'fbd',
      };
      Object.keys(show).forEach((k) => (optionButtons[k].hidden = !show[k]));
      viewOptions.hidden = !Object.values(show).some(Boolean);
      orderOptionButtons();
      optionButtons.nodes.classList.toggle('ft-on', !!(ed.nodes && ed.nodes.isVisible()));
      optionButtons.crossdrag.classList.toggle('ft-on', !!ed.crossDragEnabled);
      optionButtons.crossdrag.setAttribute('aria-pressed', String(!!ed.crossDragEnabled));
      if (els.view && els.view.classList)
        els.view.classList.toggle('cross-drag-enabled', !!ed.crossDragEnabled);
      optionButtons.jumps.classList.toggle('ft-on', allJumpsOn());
      optionButtons.actions.classList.toggle('ft-on', $('acts').checked);
      optionButtons.returns.classList.toggle('ft-on', $('sfcReturn').value === 'compact');
      const free = allDiagramsFree();
      optionButtons.lock.innerHTML = icon(free ? 'unlock' : 'lock');
      optionButtons.lock.classList.toggle('ft-on', free);
      optionButtons.arrange.classList.toggle('ft-off', $('fbdAutoArrange').disabled);
      optionButtons.adapters.classList.toggle('ft-on', $('hdAdapterExpandAll').getAttribute('aria-pressed') === 'true');
    }

    const wrapFab = make('button', 'ft-tool ft-wrap');
    wrapFab.type = 'button';
    wrapFab.title = 'Show wrapper (PROGRAM, FUNCTION_BLOCK or FUNCTION)';
    wrapFab.setAttribute('aria-label', 'Show wrapper');
    wrapFab.setAttribute('aria-pressed', 'false');
    wrapFab.innerHTML = icon('wrapper');
    wrapFab.addEventListener('click', () => {
      if (!ed.workspace || typeof ed.workspace.togglePouWrapper !== 'function') return;
      const shown = ed.workspace.togglePouWrapper();
      refresh();
      if (ed.info) ed.info(shown ? 'Showing the POU wrapper' : 'Hiding the POU wrapper');
    });
    $('ed').appendChild(wrapFab);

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
    const dockHead = make('div', 'ft-dock-head');
    dockHead.appendChild(make('span', 'ft-dock-plus', '+'));
    const dockTitle = make('div', 'ft-dock-text');
    dockTitle.appendChild(make('strong', '', 'New type'));
    dockTitle.appendChild(make('span', '', 'Name it, then choose what kind of type it is'));
    dockHead.appendChild(dockTitle);
    dock.appendChild(dockHead);
    const dockName = make('input');
    dockName.type = 'text';
    dockName.placeholder = 'Type name, e.g. motor_state';
    dockName.autocomplete = 'off';
    dockName.spellcheck = false;
    dockName.setAttribute('aria-label', 'Name of the new type');
    dock.appendChild(dockName);
    const tiles = make('div', 'ft-tiles');
    [
      ['Structure', 'struct', '{ }', 'Named fields, such as a record'],
      ['Enumeration', 'enum', '\u2630', 'A fixed list of named values'],
      ['Array', 'array', '[ ]', 'Several elements of one type'],
      ['Subrange', 'subrange', '\u2025', 'A limited range of integers'],
      ['Alias', 'alias', '\u2192', 'Another name for an existing type'],
    ].forEach(([label, kind, glyph, hint]) => {
      const b = make('button', 'ft-tile');
      b.type = 'button';
      b.title = hint;
      b.appendChild(make('span', 'ft-tile-glyph', glyph));
      b.appendChild(make('span', 'ft-tile-label', label));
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
      // Double-clicking an ECC action's algorithm name opens its algorithm choices; the
      // underlying algorithm variable is renamed in the variable table.
      const hdActionMenu = m === 'hd' && on(FIELDS.eccAction.button);
      if (!hdActionMenu && on(rename.button) && $(rename.input).value && word && word === $(rename.input).value)
        return rename;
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

    /** Opens the rename field directly from a context-menu Rename chip. */
    function openRenamePrompt(x, y) {
      const ids = renameIds();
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
    function openChoice(kind, x, y, word, context) {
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
          if (
            button === 'uact' &&
            ed.sfc &&
            typeof ed.sfc.setActionQualifier === 'function'
          ) {
            if (ed.sfc.qualifierTimed && ed.sfc.qualifierTimed(value)) {
              openPromptAt(x, y, '', 'time, e.g. T#5s', (time) => {
                ed.sfc.setActionQualifier(value, context, time);
              });
              return;
            }
            ed.sfc.setActionQualifier(value, context);
            return;
          }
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

    /** The ECC action selected in the holon diagram, if the selection resolves to one. */
    function selectedHdAction() {
      const ast = ed.tryParse();
      const block = ast && IEC.hdEdit && IEC.hdEdit.blockOf(ast);
      const line = ed.sel && ed.sel.line;
      const found = block && line ? IEC.hdEdit.findAt(block, line) : null;
      if (!found || found.type !== 'ecc' || found.kind !== 'action') return null;
      return {
        line: found.node.line || line,
        action: found.node,
        eventIndex: Number.isInteger(found.eventIndex) ? found.eventIndex : null,
      };
    }

    /** Adds one output event on an ECC action, applied on the chip click. */
    function applyHdActionEvent(line, name) {
      let failure = '';
      const changed = ed.rewrite((ast) => {
        const block = IEC.hdEdit && IEC.hdEdit.blockOf(ast);
        const result = block
          ? IEC.hdEdit.addEccActionEvent(block, line, name)
          : { error: 'That ECC action is no longer there.' };
        if (!result || result.error) {
          failure = (result && result.error) || 'That ECC action is no longer there.';
          return false;
        }
        return true;
      });
      if (!changed) {
        if (failure) ed.note(failure);
        return false;
      }
      if (ed.selection && typeof ed.selection.pick === 'function') ed.selection.pick(line);
      ed.info(`Added output event ${name}`);
      return true;
    }

    /** Declared output-event chips for an action: highlighted when emitted, click keeps/adds. */
    function appendHdEventOptions(bar, target, declared) {
      declared.forEach((name) => {
        const active = target.action.events.indexOf(name) >= 0;
        const b = make('button', 'ft-chip' + (active ? ' ft-on' : ''), name);
        b.type = 'button';
        b.title = active
          ? `${name} is already an output event of this action`
          : `Add ${name} to this action`;
        b.addEventListener('click', () => {
          closePop();
          if (!active) applyHdActionEvent(target.line, name);
        });
        bar.appendChild(b);
      });
    }

    /** Right-click picker for the output events that can still be added to an ECC action. */
    function openHdAddEvent(x, y, target, available) {
      showPop('context');
      pop.classList.add('ft-context');
      pop.innerHTML = '';
      const bar = make('div', 'ft-ctxbar');
      available.forEach((name) => {
        const b = make('button', 'ft-chip', name);
        b.type = 'button';
        b.title = `Add FOR ${name}; to this action`;
        b.addEventListener('click', () => {
          closePop();
          applyHdActionEvent(target.line, name);
        });
        bar.appendChild(b);
      });
      pop.appendChild(bar);
      placeAt(x, y);
      return true;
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
      // Event rows are drawn as `→ event`; the drawn arrow is not part of the event name.
      const rawWord = String(word || '').trim();
      const eventWord = rawWord.replace(/^\u2192\s*/, '');
      if (/^\u2192/.test(rawWord) || events.includes(eventWord)) {
        const target = selectedHdAction();
        if (target) appendHdEventOptions(bar, target, events);
        else bar.appendChild(make('span', 'ft-empty', 'Select an ECC action first.'));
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

    /** A polished composer card for a context-menu Add command with fields (ECC/SFC transition/action). */
    function openAddCard(item, x, y, shared) {
      showPop('context');
      pop.classList.add('ft-context', 'ft-card', 'ft-add-pop');
      pop.innerHTML = '';
      const top = make('div', 'ft-composer-head');
      const badge = make('span', 'ft-composer-badge');
      if (item.icon && item.icon.file) {
        const img = make('img', 'ft-ico');
        img.src = item.icon.file;
        img.alt = '';
        img.draggable = false;
        badge.appendChild(img);
      } else if (item.icon && item.icon.svg) badge.innerHTML = item.icon.svg;
      else badge.textContent = '+';
      top.appendChild(badge);
      const heading = make('div', 'ft-composer-heading');
      heading.appendChild(make('div', 'ft-composer-kicker', `Add \u00B7 ${item.group || 'element'}`));
      heading.appendChild(make('div', 'ft-composer-title', item.label));
      top.appendChild(heading);
      const close = make('button', 'ft-composer-x');
      close.type = 'button';
      close.title = 'Close (Esc)';
      close.setAttribute('aria-label', 'Close');
      close.innerHTML = '<svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12"/></svg>';
      close.addEventListener('click', closePop);
      top.appendChild(close);
      pop.appendChild(top);

      const fields = fieldsFor(item, confirm);
      const body = make('div', 'ft-composer-body');
      fields.nodes.forEach((node) => body.appendChild(node));
      pop.appendChild(body);
      const actions = make('div', 'ft-composer-actions');
      const hint = make('span', 'ft-composer-keys');
      hint.innerHTML = '<kbd>\u21B5</kbd> add <kbd>Esc</kbd> cancel';
      actions.appendChild(hint);
      const cancel = make('button', 'ft-composer-cancel', 'Cancel');
      cancel.type = 'button';
      cancel.addEventListener('click', closePop);
      const add = make('button', 'ft-composer-add', 'Add');
      add.type = 'button';
      add.addEventListener('click', confirm);
      actions.appendChild(cancel);
      actions.appendChild(add);
      pop.appendChild(actions);
      function confirm() {
        if (run(item, fields.values(), sharedValuesOf(shared))) closePop();
      }
      const first = pop.querySelector('input[type="text"], select');
      if (first) first.focus();
      placeAt(x, y);
      return true;
    }

    /** Put a popover directly above one of the view-option buttons, inside the graphical pane. */
    function placeAbove(button) {
      const spot = popoverAbove(
        button.getBoundingClientRect(),
        viewpane.getBoundingClientRect(),
        { w: pop.offsetWidth || 320, h: pop.offsetHeight || 0 },
        8,
      );
      pop.style.width = spot.width + 'px';
      pop.style.left = spot.left + 'px';
      pop.style.top = spot.top + 'px';
      pop.style.right = 'auto';
      pop.style.transform = 'none';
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
      const holder = el.closest('g[data-action-body-line], g[data-action-line]');
      const actionLine = holder
        ? Number(holder.getAttribute('data-action-body-line') || holder.getAttribute('data-action-line'))
        : 0;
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

    let valueEditClick = false;

    /** Double-click on a block's input value or output target edits that pin's value. */
    function openPinValue(group, x, y) {
      const out = group.hasAttribute('data-out-target');
      const pin = out ? group.getAttribute('data-out-pin') : group.getAttribute('data-in-pin');
      const d = out ? 'o' : 'i';
      // The pin circles are siblings of the value label, inside the block's own group.
      const scope = group.parentNode || els.view;
      const circle = scope.querySelector(`circle.pin[data-p="${pin}"][data-d="${d}"]`) ||
        els.view.querySelector(`circle.pin[data-p="${pin}"][data-d="${d}"]`);
      if (circle) {
        // This click only selects the pin whose value is edited; it is not a press on the pin.
        valueEditClick = true;
        try {
          circle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        } finally {
          valueEditClick = false;
        }
      }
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
      const time = mode() === 'sfc' && near('.sfc-qualifier-time');
      if (time) {
        ev.preventDefault();
        const box = {
          actionLine: Number(time.getAttribute('data-sfc-action-time')),
          scopeLine: Number(time.getAttribute('data-sfc-action-scope')) || 0,
        };
        return openPromptAt(
          ev.clientX,
          ev.clientY,
          time.getAttribute('data-sfc-time-value') || '',
          'time, e.g. T#5s',
          (value) => {
            ed.sfc.setActionTime(box, value);
          },
        );
      }
      const qualifier = mode() === 'sfc' && near('.sfc-action-qualifier');
      if (qualifier) {
        ev.preventDefault();
        return openChoice('qualifier', ev.clientX, ev.clientY, '', {
          actionLine: Number(
            qualifier.getAttribute('data-sfc-action-line') ||
              qualifier.getAttribute('data-line'),
          ),
          scopeLine: Number(qualifier.getAttribute('data-sfc-action-scope')) || 0,
        });
      }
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

    // Ctrl+Enter renames the selected (highlighted) block: type the new name and press Enter.
    doc.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || !(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey || ev.isComposing) return;
      if (!TOOLS[mode()]) return;
      const active = doc.activeElement;
      if (active && /^(input|textarea|select|button)$/i.test(active.nodeName)) return;
      const ids = renameIds();
      if (!on(ids.button) || !$(ids.input) || !$(ids.input).value) return;
      ev.preventDefault();
      closePop();
      const lit = els.view.querySelector('.bframe.sel, g.sel, .sel');
      const box = lit && lit.getBoundingClientRect ? lit.getBoundingClientRect() : null;
      const pane = els.view.getBoundingClientRect();
      const x = box && box.width ? Math.max(box.left, pane.left) + 24 : pane.left + 48;
      const y = box && box.height ? Math.min(Math.max(box.top, pane.top) + 14, pane.bottom - 30) : pane.top + 48;
      openRenamePrompt(x, y);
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
      if (mode() === 'hd') {
        const target = selectedHdAction();
        if (target && target.eventIndex === null) {
          // Right-clicking the action row: adding an event is its own command. Output-event
          // selection itself lives in the double-click menu on the event row.
          const declared = hdChoices().events;
          const available = declared.filter((name) => target.action.events.indexOf(name) < 0);
          chip(
            'Add output event',
            () => {
              if (!declared.length) {
                closePop();
                return ed.note('Declare an EVENT_OUTPUT first to add output events to an action');
              }
              if (!available.length) {
                closePop();
                return ed.note('This action already emits every declared output event');
              }
              openHdAddEvent(x, y, target, available);
            },
            !declared.length
              ? 'Declare an EVENT_OUTPUT first to add output events to an action'
              : !available.length
                ? 'This action already emits every declared output event'
                : 'Add an output event to this action',
          );
        }
      }
      if (mode() === 'ld') {
        // The ladder menu is kept short: just the elements that are added most often.
        const addShared = sharedInputs();
        const all = addItems();
        LD_CONTEXT_ADDS.forEach(([label, key]) => {
          const item = all.find((it) => it.click === `#bar [data-k="${key}"]`);
          if (!item || !enabled(item.click)) return;
          chip(label, () => {
            showPop('context');
            pop.classList.add('ft-context');
            pop.innerHTML = '';
            if (addShared.wrap.children.length) pop.appendChild(addShared.wrap);
            pop.appendChild(rowFor(item, addShared.shared));
            placeAt(x, y);
          });
        });
        pop.appendChild(bar);
        placeAt(x, y);
        return;
      }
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
      const addShared = sharedInputs();
      addItems()
        .filter((item) => (mode() === 'proj' ? item.click === '#projAdd' : !!item.needs) && enabled(item.click))
        .forEach((item) =>
          chip(`Add ${item.label.toLowerCase()}`, () => {
            if ((mode() === 'hd' || mode() === 'sfc') && item.inputs && item.inputs.length) {
              openAddCard(item, x, y, addShared.shared);
              return;
            }
            showPop('context');
            pop.classList.add('ft-context');
            pop.innerHTML = '';
            if (addShared.wrap.children.length) pop.appendChild(addShared.wrap);
            pop.appendChild(rowFor(item, addShared.shared));
            placeAt(x, y);
          }),
        );
      const field = renameIds();
      if (on(field.button) && $(field.input).value)
        chip('Rename', () => {
          closePop();
          openRenamePrompt(x, y);
        });
      if ($('del') && !$('del').disabled) chip('Delete', () => (closePop(), $('del').click()));
      contextItems()
        .slice(1)
        .filter((item) => enabled(item.click))
        .forEach((item) =>
          chip(
            item.label,
            () => {
              if (item.inputs && item.inputs.length) {
                // Show just this command's fields, like the "Add ..." chips do.
                showPop('context');
                pop.classList.add('ft-context');
                pop.innerHTML = '';
                pop.appendChild(rowFor(item, {}));
                placeAt(x, y);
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
      slider.step = '1';
      slider.setAttribute('aria-label', 'Outline size in percent of its size when this menu opened');
      const label = make('div', 'ft-empty', `${info.w} \u00D7 ${info.h}`);
      // Keep the size at the start of this menu as the 100% base. The dot is capped by the
      // absolute canvas limits, so repeated drags cannot grow the outline without bound.
      const base = { w: info.w, h: info.h };
      const capW = Math.max(4000, base.w, info.minW + 400);
      const capH = Math.max(3000, base.h, info.minH + 400);
      const minPercent = Math.max(
        1,
        Math.ceil(Math.max((info.minW / base.w) * 100, (info.minH / base.h) * 100)),
      );
      const maxPercent = Math.max(
        minPercent,
        Math.floor(Math.min((capW / base.w) * 100, (capH / base.h) * 100)),
      );
      slider.min = String(minPercent);
      slider.max = String(maxPercent);
      slider.value = String(Math.max(minPercent, Math.min(maxPercent, 100)));
      const sizeFor = () => ({
        w: (base.w * Number(slider.value)) / 100,
        h: (base.h * Number(slider.value)) / 100,
      });
      const showActual = () => {
        const now = ed.hd.outlineInfo && ed.hd.outlineInfo();
        if (now) label.textContent = `${now.w} \u00D7 ${now.h}`;
      };
      slider.addEventListener('input', () => {
        const size = sizeFor();
        ed.hd.setOutline(size.w, size.h, true);
        showActual();
      });
      slider.addEventListener('change', () => {
        const size = sizeFor();
        ed.hd.setOutline(size.w, size.h);
        showActual();
      });
      pop.appendChild(slider);
      pop.appendChild(label);
      pop.appendChild(
        make('div', 'ft-empty', `Size stays between ${info.minW} \u00D7 ${info.minH} and ${capW} \u00D7 ${capH}.`),
      );
    }

    /** Ask whether an SFC step should be deleted locally (bypass it) or globally (remove all references). */
    function chooseStepDelete(line, done) {
      const stepEl = els.view.querySelector(`g[data-line="${line}"]`);
      const ast = ed.tryParse();
      const sf = ast && IEC.astQuery.sfcAt(ast, line);
      if (!stepEl || !sf || sf.k !== 'step') return false;
      if (dismissStepHover) dismissStepHover();
      showPop('sfc-step-delete');
      pop.classList.add('ft-stepdelete');
      pop.innerHTML = '';
      pop.appendChild(make('div', 'ft-group', `Delete ${sf.n.name}`));
      pop.appendChild(make('div', 'ft-empty', 'Choose whether the flow around the step should stay intact.'));
      const choices = make('div', 'ft-stepchoices');
      const pick = (choice) => {
        closePop();
        done(choice);
      };
      const choice = (kind, key, label, detail) => {
        const b = make('button', 'ft-stepchoice');
        b.type = 'button';
        b.setAttribute('role', 'menuitem');
        const text = make('span', 'ft-stepchoice-text');
        text.appendChild(make('strong', '', label));
        text.appendChild(make('span', '', detail));
        b.appendChild(text);
        b.appendChild(make('kbd', 'ft-stepkey', key));
        b.addEventListener('click', () => pick(kind));
        choices.appendChild(b);
        return b;
      };
      const local = choice('local', 'L', 'Delete locally', 'Bypass this step and keep the surrounding transitions and joins.');
      choice('global', 'G', 'Delete globally', 'Remove this step and every transition that refers to it.');
      pop.appendChild(choices);
      placeAbove(stepEl);

      const onKey = (ev) => {
        const key = String(ev.key || '').toLowerCase();
        if (key === 'l' || key === 'g') {
          ev.preventDefault();
          ev.stopPropagation();
          pick(key === 'l' ? 'local' : 'global');
        } else if (ev.key === 'Escape' || ev.key === 'Delete' || ev.key === 'Backspace') {
          ev.preventDefault();
          ev.stopPropagation();
          closePop();
        }
      };
      doc.addEventListener('keydown', onKey, true);
      popCleanup = () => doc.removeEventListener('keydown', onKey, true);
      try {
        local.focus({ preventScroll: true });
      } catch (error) {
        local.focus();
      }
      return true;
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
          // A ladder pin (or its white square) takes everything attached to it: its SCOPEs and
          // any direct value. That comes before the plain "clear pin value".
          if (pin.ld && $('pnet') && !$('pnet').disabled) {
            ev.preventDefault();
            $('pnet').click();
            return;
          }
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
    // Only a press on the pin circle itself shows the pins it can connect to; selecting the value
    // drawn at a pin (a literal or variable) is setting a value, not connecting a pin.
    let pinCircleSelected = false;
    els.view.addEventListener(
      'click',
      (ev) => {
        pinCircleSelected = !valueEditClick && !!(ev.target && ev.target.closest && ev.target.closest('circle.pin'));
      },
      true,
    );
    /** Outlines the pins of the opposite direction that the selected FBD pin can be connected to. */
    function markCompatible() {
      els.view.querySelectorAll('circle.pin.compat').forEach((c) => c.classList.remove('compat'));
      const pin = ed.sel.pin;
      if (!pinCircleSelected) return;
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

    // Shift+click on a wire of an unlocked FBD diagram, or on a holon wire, resets its
    // route to automatic routing. The timeout lets the click select the wire first.
    els.view.addEventListener('click', (ev) => {
      if (!ev.shiftKey) return;
      const reset = routeResetTarget(mode(), ev.target);
      if (!reset) return;
      setTimeout(() => {
        if (enabled(reset)) $(reset.slice(1)).click();
      }, 0);
    });

    /** An icon of the ICONS set drawn inside a diagram: a `size` px group with its corner at (x, y). */
    function svgIcon(name, x, y, size) {
      const g = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'ft-glyph');
      g.setAttribute('transform', `translate(${x} ${y}) scale(${size / 20})`);
      g.innerHTML = ICONS[name];
      return g;
    }
    /** A small button, like the ones of the floating strip, beside a name (`box` bounds the name text). */
    function iconButton(box, name, slot) {
      const g = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
      const x = box.x + box.width + 16 + (slot || 0) * 26;
      const y = box.y + box.height / 2 - 11;
      const frame = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
      frame.setAttribute('class', 'ft-btn');
      frame.setAttribute('x', String(x));
      frame.setAttribute('y', String(y));
      frame.setAttribute('width', '22');
      frame.setAttribute('height', '22');
      frame.setAttribute('rx', '6');
      g.appendChild(frame);
      g.appendChild(svgIcon(name, x + 4, y + 4, 14));
      return g;
    }
    /** Does this diagram or block draw line jumps? Its own setting, else the global one. */
    function jumpsOn(name) {
      const own = ed.wireJumpOverrides;
      return own && Object.prototype.hasOwnProperty.call(own, name) ? !!own[name] : $('fbdJumps').checked;
    }
    /** The local line-jump button of one diagram or block (slot 0 is the first button beside the name). */
    function jumpButton(box, name, slot) {
      const g = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'ft-jumpicon' + (jumpsOn(name) ? ' on' : ''));
      g.setAttribute('data-jump-name', name);
      const title = doc.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = `Line jumps in ${name} (click to toggle)`;
      g.appendChild(title);
      g.appendChild(iconButton(box, 'jumps', slot));
      return g;
    }
    /** Is every diagram unlocked (free placement)? */
    function allDiagramsFree() {
      const ast = ed.tryParse();
      const layout = ed.fbd && ed.fbd.getLayoutDocument ? ed.fbd.getLayoutDocument() : null;
      const names = ast ? ast.items.filter((it) => it.type === 'Diagram').map((it) => it.name) : [];
      return !!layout && names.length > 0 && names.every((n) => layout.diagrams[n] && layout.diagrams[n].layout === 'free');
    }
    /** Do all diagrams and blocks draw line jumps? */
    function allJumpsOn() {
      const icons = Array.from(els.view.querySelectorAll('.ft-jumpicon[data-jump-name]'));
      return icons.length ? icons.every((i) => i.classList.contains('on')) : $('fbdJumps').checked;
    }
    /** An icon beside the name of each FBD diagram: closed lock = automatic layout. */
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
        g.setAttribute('class', 'ft-lockicon' + (free ? ' on' : ''));
        g.setAttribute('data-diagram-line', String(line));
        const title = doc.createElementNS(NS, 'title');
        title.textContent = free ? 'Layout unlocked (free placement). Click to lock.' : 'Layout locked (automatic). Click to unlock.';
        g.appendChild(title);
        g.appendChild(iconButton(box, free ? 'unlock' : 'lock'));
        frame.parentNode.appendChild(g);
        frame.parentNode.appendChild(jumpButton(box, diagram.name, 1));
      });
    }
    /** A line-jump toggle beside the name of each COMPOSITE block. */
    function decorateHolon() {
      const ast = ed.tryParse();
      if (!ast) return;
      els.view.querySelectorAll('svg > rect.bframe[data-block-line]').forEach((frame) => {
        const line = frame.getAttribute('data-block-line');
        const label = frame.parentNode.querySelector(`:scope > g[data-line="${line}"]`);
        if (!label || !label.getBBox) return;
        const nameText = label.querySelector('text');
        const box = nameText && nameText.getBBox ? nameText.getBBox() : label.getBBox();
        // only a COMPOSITE draws wires; a BASIC or SERVICE block has nothing to jump
        const item = ast.items.find((it) => it.type === 'CompositeBlock' && String(it.line) === String(line));
        if (item) frame.parentNode.appendChild(jumpButton(box, item.name, 0));
      });
    }
    els.view.addEventListener(
      'click',
      (ev) => {
        const icon = ev.target.closest && ev.target.closest('.ft-jumpicon');
        if (!icon) return;
        ev.stopPropagation();
        const name = icon.getAttribute('data-jump-name');
        ed.wireJumpOverrides[name] = !jumpsOn(name);
        ed.update();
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
    dismissStepHover = () => {
      clearTimeout(hoverTimer);
      clearTimeout(hoverHide);
      hoverBar.classList.remove('in');
      hoverBar.hidden = true;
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
    // Pressing on the drawing starts a click or a drag (a branch, a step, a condition), and the
    // pointer then rests on a step for as long as the drag lasts: no chips while it does.
    els.view.addEventListener('pointerdown', () => dismissStepHover(), true);
    els.view.addEventListener('mouseover', (ev) => {
      if (mode() !== 'sfc') return;
      if (ev.buttons) return hideHover();
      if (!pop.hidden) return hideHover();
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
    ed.floating = { refresh, openPalette, openMore, nodeMenu, ask, chooseStepDelete };
    return ed.floating;
  }

  const api = { install, applyBlockType, applyScope, adapterToggleItem, showsEccItems, showsEventBlockItems, routeResetTarget, popoverAbove, LADDER_BLOCK_TYPES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.IEC = root.IEC || {}).floatingToolbar = api;
})(typeof self !== 'undefined' ? self : this);
