'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../js/il.js');
const E = require('../js/editor/hd-edit.js');
const Holon = require('../js/render/holon.js');
const source = fs.readFileSync(path.join(__dirname, '..', 'examples', 'holon-block-basic.hd'), 'utf8');
const ast = IL.parse(source);
let block = E.blockOf(ast);
const chart = E.eccChart(block);
const idle = E.eccSteps(chart).find((step) => step.name === 'idle');
const added = E.addEccStep(block, 'stopping', false);
assert.ok(added.ok);
let parsed = IL.parse(IL.print(ast));
block = E.blockOf(parsed);
let stopping = E.eccSteps(E.eccChart(block)).find((step) => step.name === 'stopping');
assert.ok(stopping);
assert.strictEqual(stopping.initial, false);
const transition = E.addEccTransition(block, E.eccSteps(E.eccChart(block)).find((s) => s.name === 'idle').line, 'stopping', 'stop_event');
assert.ok(transition.ok);
parsed = IL.parse(IL.print(parsed));
block = E.blockOf(parsed);
const idleNow = E.eccSteps(E.eccChart(block)).find((step) => step.name === 'idle');
const tr = idleNow.body.find((node) => node.type === 'Transition' && node.to[0] === 'stopping');
assert.ok(tr);
assert.ok(E.editEccTransition(block, tr.line, 'running', 'client_request_event'));
const act = E.eccAction(block, idleNow.line, 'set_idle', 'configured_event');
assert.ok(act.ok);
parsed = IL.parse(IL.print(parsed));
block = E.blockOf(parsed);
const idleAgain = E.eccSteps(E.eccChart(block)).find((step) => step.name === 'idle');
const action = idleAgain.body.find((node) => node.type === 'EccAction');
assert.ok(action);
assert.ok(E.editEccAction(block, action.line, 'set_run', 'client_confirmed_event'));
assert.ok(E.editEccStep(block, idleAgain.line, 'standby', true));
const output = IL.print(IL.parse(IL.print(parsed)));
assert.ok(output.includes('INITIAL STEP standby'));
assert.ok(output.includes('TRANSITION TO running WHEN client_request_event;'));
assert.ok(output.includes('FOR client_confirmed_event;'));
const rendered = Holon.renderHolon(block, {});
assert.ok(rendered.out.includes(`data-line="${action.line}"`), 'ECC actions have their own graphical hit target');

// An output event row is drawn for its FOR line (not the ACTION line), and that line still
// resolves to the action for editing.
{
  const fresh = E.blockOf(IL.parse(source));
  const idleStep = E.eccSteps(E.eccChart(fresh)).find((step) => step.name === 'idle');
  const idleAction = idleStep.body.find((node) => node.type === 'EccAction');
  const forLine = idleAction.eventLines[0];
  assert.strictEqual(forLine, idleAction.line + 1, 'the FOR line follows the ACTION line');
  const drawn = Holon.renderHolon(fresh, {}).out;
  const row = new RegExp(`data-line="${forLine}"><rect class="hd-ecc-action-hit"[^>]*/><text[^>]*>\\u2192 configured_event`);
  assert.ok(row.test(drawn), 'the event row selects the FOR line');
  assert.strictEqual(E.findAt(fresh, forLine).node, idleAction, 'the FOR line resolves to its action');
  assert.ok(drawn.includes('class="hit hd-ecc-state-hit"'), 'a step is lit by its outline, not its box');
}
console.log('ECC graphical edit helpers passed');
