// Executable reference model for the SFC final-scan rules in lowered_form.ebnf.
// The repository has no SFC runtime yet; these tests lock down the agreed
// scan semantics so a future transpiler/runtime can be checked against them.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function finalScan(step) {
  return !step.x && step.p;
}

function visitAction(step) {
  return step.x || finalScan(step);
}

function qualifierEffect(qualifier, step, elapsed = 0, duration = 0) {
  const final = finalScan(step);
  switch (qualifier) {
    case 'NOW':
    case 'SET':
    case 'LIM':
    case 'DEL':
      return step.x &&
        (qualifier !== 'LIM' || elapsed < duration) &&
        (qualifier !== 'DEL' || elapsed >= duration);
    case 'RST':
      return step.x || final;
    case 'PUL':
    case 'PUL RIS':
      return step.x && !step.p;
    case 'PUL FAL':
      return final;
    default:
      throw new Error(`Unknown qualifier in reference model: ${qualifier}`);
  }
}

function commit(step, nextActive) {
  // The runtime commits the old X into P before making N the new X.
  return { x: Boolean(nextActive), p: Boolean(step.x) };
}

// Initially active: normal action visit, with PUL on entry.
let step = { x: true, p: false };
assert.equal(visitAction(step), true, 'active step visits its actions');
assert.equal(finalScan(step), false, 'active step is not in its final scan');
assert.equal(qualifierEffect('NOW', step), true, 'NOW drives while active');
assert.equal(qualifierEffect('PUL', step), true, 'PUL fires on entry');
assert.equal(qualifierEffect('PUL FAL', step), false, 'PUL FAL does not fire on entry');

// Transition fires in this scan, but only N changes. Current X still governs
// this scan; after commit, the next scan is the one final scan.
assert.equal(qualifierEffect('NOW', step), true, 'NOW remains on in transition scan');
step = commit(step, false);
assert.deepEqual(step, { x: false, p: true });

// Final scan: every action is visited, while normal active outputs are off.
assert.equal(visitAction(step), true, 'every action receives one final visit');
assert.equal(finalScan(step), true, 'inactive + previously active identifies final scan');
assert.equal(qualifierEffect('NOW', step), false, 'NOW output stops on deactivation');
assert.equal(qualifierEffect('SET', step), false, 'SET is not newly set on final scan');
assert.equal(qualifierEffect('LIM', step, 0, 5000), false, 'LIM ends with its step');
assert.equal(qualifierEffect('DEL', step, 5000, 2000), false, 'DEL ends with its step');
assert.equal(qualifierEffect('PUL', step), false, 'PUL does not repeat on exit');
assert.equal(qualifierEffect('PUL RIS', step), false, 'PUL RIS does not repeat on exit');
assert.equal(qualifierEffect('PUL FAL', step), true, 'PUL FAL fires on final scan');
assert.equal(qualifierEffect('RST', step), true, 'RST gets one final cleanup visit');

// RST is resolved after other actions and therefore wins regardless of order.
function resolveTarget({ priorLatch, setRequested, resetRequested }) {
  let value = priorLatch || setRequested;
  if (resetRequested) value = false;
  return value;
}
const finalPulseFromAnotherStep = qualifierEffect('PUL FAL', step);
assert.equal(finalPulseFromAnotherStep, true, 'a competing action can request its exit pulse');
assert.equal(
  resolveTarget({
    priorLatch: false,
    setRequested: finalPulseFromAnotherStep,
    resetRequested: qualifierEffect('RST', step),
  }),
  false,
  'a final-scan RST overrides another action running its final scan',
);
assert.equal(
  resolveTarget({ priorLatch: true, setRequested: false, resetRequested: qualifierEffect('RST', step) }),
  false,
  'a final-scan RST clears a previously stored target',
);

// Commit after the final scan clears P; the action is not visited again.
step = commit(step, false);
assert.deepEqual(step, { x: false, p: false });
assert.equal(finalScan(step), false, 'final scan lasts exactly one scan');
assert.equal(visitAction(step), false, 'actions are not visited after the final scan');
assert.equal(qualifierEffect('PUL FAL', step), false, 'exit pulse does not repeat');

console.log('ok   SFC final scan is derived from X/P and runs exactly once');
console.log('ok   final scan visits all actions without extending normal active outputs');
console.log('ok   PUL FAL and final RST cleanup behave correctly; RST wins');

// Keep this reference model tied to the normative documents until a runtime
// exists and can be tested directly.
const root = path.join(__dirname, '..', '..');
const lowered = fs.readFileSync(path.join(root, 'specification/lowered_form.ebnf'), 'utf8');
const reference = fs.readFileSync(path.join(root, 'specification/REFERENCE.md'), 'utf8');
assert.match(lowered, /final\(a\) := !a\.X & a\.P/);
assert.match(lowered, /visit\(a\) := a\.X \| final\(a\)/);
assert.match(lowered, /RST +-> \? \(a\.X \| final\(a\)\)/);
assert.match(reference, /PUL FAL.*final scan/);
assert.match(reference, /final cleanup visit/);
console.log('ok   lowered-form and language reference document the tested final-scan rules');
