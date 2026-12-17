'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const modes = require(path.join(ROOT, 'js/editor/modes.js'));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    console.log('FAIL ' + name + '\n     ' + e.message);
    process.exitCode = 1;
  }
}

test('modeForFile maps each supported extension, case-insensitively', () => {
  assert.strictEqual(modes.modeForFile('a.il'), 'text', 'IL mode is gone: .il files open as plain text');
  assert.strictEqual(modes.modeForFile('rung.LD'), 'ld');
  assert.strictEqual(modes.modeForFile('x.y.fbd'), 'fbd');
  assert.strictEqual(modes.modeForFile('chart.sfc'), 'sfc');
  assert.strictEqual(modes.modeForFile('prog.st'), 'st');
  assert.strictEqual(modes.modeForFile('motor.hd'), 'hd');
  assert.strictEqual(modes.modeForFile('project.iec'), 'proj');
  assert.strictEqual(modes.modeForFile('Project-61499.IEC'), 'proj');
  assert.strictEqual(modes.modeForFile('user-types.DECL'), 'decl');
  assert.strictEqual(modes.modeForFile('x.proj'), 'text', 'proj is a mode name, not an extension');
  assert.strictEqual(modes.modeForFile('notes.txt'), 'text');
  assert.strictEqual(modes.modeForFile('readme.md'), 'text');
  assert.strictEqual(modes.modeForFile('il'), 'text');
  assert.strictEqual(modes.modeForFile('README'), 'text');
  assert.strictEqual(modes.modeForFile(''), null);
});

test('mode labels use the full IEC language names', () => {
  assert.deepStrictEqual(modes.LABELS, {
    ld: 'Ladder Diagram (LD)',
    fbd: 'Function Block Diagram (FBD)',
    sfc: 'Sequential Function Chart (SFC)',
    st: 'Structured Text (ST)',
    hd: 'Holon Diagram (HD)',
    proj: 'Project File',
    decl: 'Declaration File',
    text: 'Plain Text',
  });
});

test('status text is specific to the active language view', () => {
  const counts = { rungs: 3, diagrams: 2, steps: 5, loops: 4 };
  assert.strictEqual(modes.statusText('ld', counts), 'OK. 3 rungs');
  assert.strictEqual(modes.statusText('fbd', counts), 'OK. 2 diagrams');
  assert.strictEqual(modes.statusText('sfc', counts), 'OK. 5 steps');
  assert.strictEqual(modes.statusText('st', counts), 'OK. 4 loops');
  assert.strictEqual(modes.statusText('decl', { types: 3, globalVariables: 2 }), 'OK. 3 types, 2 global variables');
  assert.strictEqual(modes.statusText('text', counts), 'Plain text');
});

test('plain text is the default mode and the only one that can be toggled by hand', () => {
  assert.strictEqual(modes.DEFAULT, 'text');
  assert(!modes.MODES.includes('il'), 'there is no IL mode');
  assert.strictEqual(modes.canToggle('text'), true);
  ['ld', 'fbd', 'sfc', 'st', 'hd', 'proj', 'decl'].forEach((m) => assert.strictEqual(modes.canToggle(m), false));
});

test('isVisible: tagged controls show in exactly their modes', () => {
  assert.strictEqual(modes.isVisible('ld', 'ld'), true);
  assert.strictEqual(modes.isVisible('fbd', 'ld'), false);
  assert.strictEqual(modes.isVisible('sfc', 'ld sfc'), true);
  assert.strictEqual(modes.isVisible('decl', 'decl'), true);
  assert.strictEqual(modes.isVisible('decl', 'ld'), false);
  assert.strictEqual(modes.isVisible('st', 'ld fbd sfc'), false);
  assert.strictEqual(modes.isVisible('st', null), true);
  assert.strictEqual(modes.isVisible('text', null), false);
  assert.strictEqual(modes.isVisible('text', 'ld'), false);
});

test('status text of a project file names what the model holds', () => {
  assert.strictEqual(
    modes.statusText('proj', { project: { model: 'configuration', resources: 1, tasks: 3, programs: 1 } }),
    'OK. IEC 61131 configuration: 1 resource, 3 tasks, 1 program instance',
  );
  assert.strictEqual(
    modes.statusText('proj', { project: { model: 'system', devices: 2, resources: 3, applications: 1 } }),
    'OK. IEC 61499 system: 2 devices, 3 resources, 1 application',
  );
});

// Which element ids are visible in a mode, read from the real index.html.
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const bar = html.slice(html.indexOf('<div id="bar">'), html.indexOf('<div class="workbench">'));
function tagged() {
  const out = {};
  let group = null;
  const tag = /<(div|input|button|select|textarea|span)\b([^>]*)>|<\/div>/g;
  let m;
  while ((m = tag.exec(bar))) {
    if (m[0] === '</div>') {
      group = null;
      continue;
    }
    const attrs = m[2] || '';
    const modesAttr = /data-modes="([^"]*)"/.exec(attrs);
    if (m[1] === 'div') {
      if (/class="grp"/.test(attrs)) group = modesAttr ? modesAttr[1] : null;
      continue;
    }
    const id = /\bid="([^"]+)"/.exec(attrs);
    const key = id
      ? id[1]
      : /data-k="([^"]+)"/.exec(attrs)
        ? 'k:' + /data-k="([^"]+)"/.exec(attrs)[1]
        : null;
    if (!key) continue;
    // A control inherits its group's modes unless it has its own.
    out[key] = modesAttr ? modesAttr[1] : group;
  }
  return out;
}
const ids = tagged();
const shown = (mode) => Object.keys(ids).filter((k) => modes.isVisible(mode, ids[k]));

test('index.html: ladder mode shows ladder controls and no FBD or SFC ones', () => {
  const s = shown('ld');
  [
    'k:XIC',
    'k:RISING',
    'k:FALLING',
    'k:OTE',
    'k:NMI',
    'k:NMO',
    'k:LD_MATH',
    'k:LD_COMPARE',
    'k:RES',
    'k:MOV',
    'k:RUNG',
    'ldJoinOp',
    'ldSetJoin',
    'ldMathOp',
    'ldCompareOp',
    'ldFbType',
    'ldFbAdd',
    'rup',
    'flip',
    'setpr',
    'mvp',
    'rn',
  ].forEach((k) =>
    assert(s.includes(k), k + ' should be shown'),
  );
  ['fbadd', 'bt', 'bty', 'pasg', 'fbdJumps', 'asb', 'atr', 'uact'].forEach((k) =>
    assert(!s.includes(k), k + ' should be hidden'),
  );
  ['pv', 'pinType', 'pset', 'pclr'].forEach((k) =>
    assert(s.includes(k), k + ' should be available for ladder function-block pins'),
  );
});

test('index.html: Events lid sits next to Variables and provides a Holon event table', () => {
  const variableLid = html.indexOf('id=\"vtLid\"');
  const eventLid = html.indexOf('id=\"eventLid\"');
  assert(variableLid >= 0 && eventLid > variableLid, 'Events lid follows Variables');
  const lid = /<button\s+id=\"eventLid\"([\s\S]*?)>([\s\S]*?)<\/button>/.exec(html);
  assert(lid, 'Events lid exists');
  assert(/data-modes=\"hd\"/.test(lid[1]), 'Events lid is shown in Holon mode');
  assert(lid[2].includes('Events'), 'Events lid is labelled Events');
  assert(html.includes('id=\"eventPanel\"'), 'Events drawer panel exists');
  assert(html.includes('id=\"eventCount\"'), 'Events lid has an event count');
});

test('index.html: hd mode shows Holon and ECC controls plus shared line-jump controls', () => {
  const s = shown('hd');
  ['hdKind', 'hdName', 'hdType', 'hdAdd', 'hdConnect', 'hdRouteReset', 'hdResetLayout', 'eccStepName', 'eccAddStep', 'eccAddTransition', 'eccAddAction', 'fbdJumps', 'rn', 'ren'].forEach((k) =>
    assert(s.includes(k), k + ' should be shown in Holon mode'),
  );
  ['fbadd', 'bt', 'bty', 'pasg', 'asb', 'atr', 'uact'].forEach((k) =>
    assert(!s.includes(k), k + ' should be hidden in Holon mode'),
  );
});

test('index.html: the shared formatter has a generic label and is available in Holon mode', () => {
  const button = /<button id="fmt"([^>]*)>([\s\S]*?)<\/button>/.exec(html);
  assert(button, 'format button exists');
  assert(/data-modes="[^"]*\bhd\b/.test(button[1]), 'format button is enabled in HD mode');
  assert(modes.isVisible('hd', /data-modes="([^"]+)"/.exec(button[1])[1]));
  assert.strictEqual(button[2].trim(), 'Format');
  assert(!button[2].includes('IL'));
});

test('index.html: fbd mode shows only FBD controls plus the shared ones', () => {
  const s = shown('fbd');
  ['fbadd', 'pset', 'pclr', 'pasg', 'bt', 'bty', 'pinType', 'pv', 'fbdJumps', 'nm', 'rn', 'ren'].forEach((k) =>
    assert(s.includes(k), k),
  );
  ['k:XIC', 'rup', 'flip', 'setpr', 'asb', 'mvp'].forEach((k) => assert(!s.includes(k), k));
});

test('index.html: sfc mode shows only SFC controls plus the shared ones', () => {
  const s = shown('sfc');
  ['asb', 'atr', 'aact', 'sto', 'sq', 'sfcActionValue', 'sfcReturn', 'mvp', 'nm', 'rn'].forEach((k) =>
    assert(s.includes(k), k),
  );
  ['k:XIC', 'rup', 'fbadd', 'fbdJumps', 'flip', 'setpr'].forEach((k) => assert(!s.includes(k), k));
});

test('index.html: proj mode shows the project file tools and the shared header buttons only', () => {
  const s = shown('proj');
  ['projKind', 'projName', 'projArg', 'projAdd', 'projMapTarget', 'projMap', 'projUnmap', 'projEarlier', 'projLater', 'projRn', 'projRen', 'projVal', 'projSet', 'projNewConfig', 'projNewSystem'].forEach((k) =>
    assert(s.includes(k), k + ' should be shown in the project file mode'),
  );
  ['k:XIC', 'fbadd', 'asb', 'hdAdd', 'eccAddStep', 'rn', 'ren', 'fbdJumps'].forEach((k) =>
    assert(!s.includes(k), k + ' should be hidden in the project file mode'),
  );
  assert.deepStrictEqual(shown('text'), [], 'plain text shows no tool controls');
  // Delete and Format live in the header, outside the toolbar, and are shared with the project file mode.
  ['del', 'fmt'].forEach((id) => {
    const button = new RegExp('<button id="' + id + '"([^>]*)>').exec(html);
    assert(button, id + ' exists');
    assert(modes.isVisible('proj', /data-modes="([^"]+)"/.exec(button[1])[1]), id + ' is shown in the project file mode');
  });
});

test('index.html: declaration mode exposes only the custom type creation controls', () => {
  const s = shown('decl');
  ['declKind', 'declName', 'declAddType'].forEach((id) => assert(s.includes(id), id + ' should be available in Declaration File mode'));
  ['k:XIC', 'projAdd', 'hdAdd', 'fbadd'].forEach((id) => assert(!s.includes(id), id + ' should be hidden in Declaration File mode'));
  assert(html.includes('Global variables are managed in the Variables table.'));
});

test('index.html: st mode shows only the rename field, to rename a LOOP', () => {
  assert.deepStrictEqual(shown('st').sort(), ['ren', 'rn']);
});

test('index.html: ladder toolbar exposes parallel branch and output branch commands', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert(/id=\"ldBranch\"[^>]*data-k=\"PAR\"/.test(html));
  assert(/id=\"ldOutput\"[^>]*data-k=\"OUT\"/.test(html));
  assert(/id=\"ldNestBranch\"[^>]*data-k=\"PARNEST\"/.test(html));
  assert(html.includes('Nest parallel branch'));
  assert(html.includes('Add parallel branch'));
  assert(html.includes('Add output branch'));
});

test('index.html: ladder toolbar exposes NMI, NMO and JOIN controls', () => {
  assert(/<button data-k="NMI"/.test(html));
  assert(/<button data-k="NMO"/.test(html));
  assert(html.includes('Numeric contact (NMI)'));
  assert(html.includes('Numeric coil (NMO)'));
  assert(/<select id="ldJoinOp"/.test(html));
  ['OR', 'ADD', 'SUB', 'MUL', 'DIV'].forEach((op) =>
    assert(new RegExp(`<option value="${op}">${op}</option>`).test(html), op),
  );
  assert(/<button id="ldSetJoin"/.test(html));
});

test('index.html: SFC toolbar exposes fork, synchronising join and one-per-line action controls', () => {
  [
    'sfcForkTargets', 'sfcAddFork', 'sfcJoinSources', 'sfcJoinTargets',
    'sfcAddJoin', 'sfcUpdateJoin', 'sfcActionTargets',
  ].forEach((id) => {
    assert(ids[id], `missing SFC control ${id}`);
    assert(modes.isVisible('sfc', ids[id]), `${id} must be visible in SFC mode`);
    assert(!modes.isVisible('ld', ids[id]), `${id} must not be visible in LD mode`);
  });
  assert(/<textarea[^>]*id="sfcActionTargets"/.test(html));
  assert(html.includes('additional FOR operations (one per line)'));
});

test('index.html: ladder toolbar exposes all Stage 1 instructions and custom FB insertion', () => {
  ['RISING', 'FALLING', 'RES', 'MOV', 'LD_MATH', 'LD_COMPARE'].forEach((op) =>
    assert(new RegExp(`data-k="${op}"`).test(html), op),
  );
  ['ADD', 'SUB', 'MUL', 'DIV'].forEach((op) =>
    assert(new RegExp(`<option value="${op}">${op}</option>`).test(html), op),
  );
  ['EQ', 'NEQ', 'GRT', 'GEQ', 'LES', 'LEQ'].forEach((op) =>
    assert(new RegExp(`<option value="${op}">${op}</option>`).test(html), op),
  );
  assert(/id="ldFbType"/.test(html));
  assert(/id="ldFbAdd"/.test(html));
});

test('index.html: shared FBD and Holon line-jump toggle is enabled by default', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert(/<div class="grp" data-modes="fbd hd">[\s\S]*?id="fbdJumps"[\s\S]*?checked/.test(html));
  assert(html.includes('aria-label="Show line jumps at wire crossings"'));
});

test('index.html: every graphical editor toolbar groups its tools into named action categories', () => {
  [
    'Ladder contacts and coils', 'Ladder instructions and function blocks', 'Ladder branches and joins', 'Ladder rungs',
    'Holon interface and instances', 'Holon connections and layout', 'ECC states', 'ECC transitions', 'ECC actions',
    'Function blocks and layout', 'Function block output assignments', 'FBD wire routing', 'Wire display options',
    'SFC chart and steps', 'SFC branches and joins', 'SFC actions', 'SFC display options',
  ].forEach((label) => assert.ok(html.includes(`aria-label="${label}"`), `${label} group is present`));
  assert.ok(html.includes('class="tool-cluster-title"'), 'groups use the shared visual heading style');
});

console.log('\n' + passed + ' mode tests passed');

test('index.html: SFC hide-actions checkbox lives in the lower action bar', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const header = /<header>[\s\S]*?<\/header>/.exec(html)[0];
  const bar = html.slice(html.indexOf('<div id="bar">'), html.indexOf('<div class="workbench">'));
  assert(!header.includes('id="acts"'), 'hide-actions control is not in the header');
  assert(
    /<label class="toolbar-toggle" data-modes="sfc"[^>]*>[\s\S]*?<input id="acts" type="checkbox"[^>]*\/>\s*Hide actions\s*<\/label>/.test(
      bar,
    ),
    'hide-actions is a checkbox in the lower toolbar',
  );
  assert(!/id="acts"[^>]*checked/.test(bar), 'unchecked by default so actions stay visible');
});

test('SFC hide-actions checkbox change handler updates visibility state', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/editor/commands/document.js'), 'utf8');
  assert(
    /els\.acts\.addEventListener\('change',\s*\(\)\s*=>\s*\{[\s\S]*?ed\.showActions\s*=\s*!els\.acts\.checked;[\s\S]*?ed\.update\(\);/.test(
      source,
    ),
  );
  assert(!/els\.acts\.addEventListener\('click'/.test(source));
});
