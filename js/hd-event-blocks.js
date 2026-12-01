/*
 * Predefined IEC 61499 event function-block interfaces for the holon diagram editor.
 *
 * These definitions are interface metadata only: they make built-in FB instances selectable,
 * resolvable and drawable in COMPOSITE diagrams. They do not implement event execution.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).hdEventBlocks = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EVENT = 'manage';
  const block = (name, description, inputs, outputs, dataInputs, dataOutputs) => ({
    name,
    description,
    inputs: inputs || [],
    outputs: outputs || [],
    dataInputs: dataInputs || [],
    dataOutputs: dataOutputs || [],
  });

  const definitions = [
    block('E_SPLIT', 'Emits multiple output events for each input event.', ['EI'], ['EO1', 'EO2']),
    block('E_MERGE', 'Emits one output event when any input event occurs.', ['EI1', 'EI2'], ['EO']),
    block('E_REND', 'Waits until both input events have occurred, then emits EO; R clears the wait state.', ['EI1', 'EI2', 'R'], ['EO']),
    block('E_PERMIT', 'Forwards EI only while PERMIT is TRUE.', ['EI'], ['EO'], [{ name: 'PERMIT', type: 'bool' }]),
    block('E_SELECT', 'Forwards the selected input event: EI0 when G is FALSE, EI1 when G is TRUE.', ['EI0', 'EI1'], ['EO'], [{ name: 'G', type: 'bool' }]),
    block('E_SWITCH', 'Routes EI to EO0 when G is FALSE or EO1 when G is TRUE.', ['EI'], ['EO0', 'EO1'], [{ name: 'G', type: 'bool' }]),
    block('E_DELAY', 'Schedules EO after DT; STOP cancels a pending delay.', ['START', 'STOP'], ['EO'], [{ name: 'DT', type: 'time' }]),
    block('E_RESTART', 'Emits lifecycle events when the resource cold-starts, warm-starts or stops.', [], ['COLD', 'WARM', 'STOP']),
    block('E_CYCLE', 'Emits EO periodically at interval DT after START, until STOP.', ['START', 'STOP'], ['EO'], [{ name: 'DT', type: 'time' }]),
    block('E_TRAIN', 'Emits N events separated by DT; CV reports the current event count.', ['START', 'STOP'], ['EO'], [{ name: 'DT', type: 'time' }, { name: 'N', type: 'uint' }], [{ name: 'CV', type: 'uint' }]),
    block('E_TABLE', 'Emits a finite event sequence using successive intervals from a time array.', ['START', 'STOP'], ['EO'], [{ name: 'DT', type: 'array[*] of time' }, { name: 'N', type: 'uint' }], [{ name: 'CV', type: 'uint' }]),
    block('E_N_TABLE', 'Like E_TABLE, but sends each sequence event through a separate output port.', ['START', 'STOP'], ['EO0', 'EO1', 'EO2', 'EO3'], [{ name: 'DT', type: 'array[*] of time' }, { name: 'N', type: 'uint' }]),
    block('E_SR', 'Event-driven set/reset bistable; S sets Q and R clears Q.', ['S', 'R'], ['EO'], [], [{ name: 'Q', type: 'bool' }]),
    block('E_RS', 'Event-driven reset/set bistable; S sets Q and R clears Q.', ['S', 'R'], ['EO'], [], [{ name: 'Q', type: 'bool' }]),
    block('E_D_FF', 'Samples D on CLK and stores it in Q; EO indicates a state change.', ['CLK'], ['EO'], [{ name: 'D', type: 'bool' }], [{ name: 'Q', type: 'bool' }]),
    block('E_R_TRIG', 'Emits EO when QI changes from FALSE to TRUE.', ['EI'], ['EO'], [{ name: 'QI', type: 'bool' }]),
    block('E_F_TRIG', 'Emits EO when QI changes from TRUE to FALSE.', ['EI'], ['EO'], [{ name: 'QI', type: 'bool' }]),
    block('E_CTU', 'Increments CV on CU, resets it on R, and sets Q when CV reaches PV.', ['CU', 'R'], ['CUO', 'RO'], [{ name: 'PV', type: 'uint' }], [{ name: 'Q', type: 'bool' }, { name: 'CV', type: 'uint' }]),
  ];

  const byName = new Map(definitions.map((item) => [item.name, item]));
  const list = () => definitions.map((item) => ({ ...item }));
  const get = (name) => {
    const item = byName.get(String(name || '').toUpperCase());
    return item ? { ...item } : null;
  };

  // IEC block definitions stay in their canonical uppercase form in the palette, while
  // generated COMPOSITE instance type references use lowercase identifiers.
  const instanceType = (name) => {
    const item = byName.get(String(name || '').toUpperCase());
    return item ? item.name.toLowerCase() : null;
  };

  /** Returns a lightweight BasicBlock-shaped interface consumed by the renderer and validator. */
  function resolve(name) {
    const definition = byName.get(String(name || '').toUpperCase());
    if (!definition) return null;
    const body = [];
    if (definition.inputs.length)
      body.push({
        type: 'EventBlock', direction: 'input',
        events: definition.inputs.map((eventName) => ({ type: 'EventDecl', name: eventName, eventType: EVENT })),
      });
    if (definition.outputs.length)
      body.push({
        type: 'EventBlock', direction: 'output',
        events: definition.outputs.map((eventName) => ({ type: 'EventDecl', name: eventName, eventType: EVENT })),
      });
    if (definition.dataInputs.length)
      body.push({
        type: 'VarBlock',
        kind: 'VAR_INPUT',
        retain: false,
        persistent: false,
        vars: definition.dataInputs.map((pin) => ({ type: 'VarDecl', name: pin.name, typeRef: pin.type })),
      });
    if (definition.dataOutputs.length)
      body.push({
        type: 'VarBlock',
        kind: 'VAR_OUTPUT',
        retain: false,
        persistent: false,
        vars: definition.dataOutputs.map((pin) => ({ type: 'VarDecl', name: pin.name, typeRef: pin.type })),
      });
    return { type: 'BasicBlock', name: definition.name, body };
  }

  return { list, get, instanceType, resolve };
});
