/*
 * Semantic checks for IEC 61499 holon blocks (.hd files): BASIC, COMPOSITE and SERVICE.
 *
 *   validateHolon(block, { resolve })  ->  [ { severity, code, message, line } ]
 *
 * `resolve(typeName)` returns the parsed block (BasicBlock, CompositeBlock or ServiceBlock)
 * of a block type, or null when it is not known. Without it (or when it returns null) the
 * checks that need the other block's interface are skipped; the rest still run.
 *
 * Pure: no DOM, no editor state. Works in node and in a browser (global IEC.holonValidation).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).holonValidation = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BLOCK_TYPES = ['BasicBlock', 'CompositeBlock', 'ServiceBlock'];

  /**
   * The pins of a block as seen from outside.
   * events:  name -> { direction: 'input'|'output', eventType }
   * data:    name -> { direction: 'input'|'output', typeRef }
   * locals:  name -> typeRef            (the VAR block: data, algorithms or block instances)
   */
  function interfaceOf(block) {
    const events = {};
    const data = {};
    const locals = {};
    (block.body || []).forEach((item) => {
      if (item.type === 'EventBlock')
        item.events.forEach((e) => (events[e.name] = { direction: item.direction, eventType: e.eventType, line: e.line }));
      else if (item.type === 'VarBlock') {
        item.vars.forEach((v) => {
          if (item.kind === 'VAR_INPUT') data[v.name] = { direction: 'input', typeRef: v.typeRef, line: v.line };
          else if (item.kind === 'VAR_OUTPUT') data[v.name] = { direction: 'output', typeRef: v.typeRef, line: v.line };
          else if (item.kind === 'VAR_IN_OUT') data[v.name] = { direction: 'inout', typeRef: v.typeRef, line: v.line };
          else locals[v.name] = { typeRef: v.typeRef, line: v.line };
        });
      }
    });
    return { events, data, locals };
  }

  function validateHolon(block, options) {
    const resolve = (options && options.resolve) || (() => null);
    const diags = [];
    const add = (severity, code, message, line) => diags.push({ severity, code, message, line });
    if (!block || BLOCK_TYPES.indexOf(block.type) < 0) return diags;
    const kind = block.type;
    const self = interfaceOf(block);

    // ---- names must be unique within the block
    const seen = {};
    const claim = (name, line, what) => {
      if (seen[name]) add('error', 'DUPLICATE_NAME', `${what} ${name} is already declared on line ${seen[name]}`, line);
      else seen[name] = line;
    };
    (block.body || []).forEach((item) => {
      if (item.type === 'EventBlock') item.events.forEach((e) => claim(e.name, e.line, 'the event'));
      if (item.type === 'VarBlock') item.vars.forEach((v) => claim(v.name, v.line, 'the variable'));
    });

    // ---- composite instances must be block types (a SERVICE block may be an instance too)
    if (kind === 'CompositeBlock' && options && options.resolve) {
      Object.keys(self.locals).forEach((name) => {
        if (!resolve(self.locals[name].typeRef))
          add('warning', 'UNKNOWN_BLOCK_TYPE', `the block type ${self.locals[name].typeRef} of ${name} was not found`, self.locals[name].line);
      });
    }

    // ---- ECC
    const chart = (block.body || []).find((i) => i.type === 'Chart');
    if (kind === 'BasicBlock' && chart) {
      const steps = chart.body.filter((s) => s.type === 'Step');
      const names = {};
      steps.forEach((s) => {
        if (names[s.name]) add('error', 'DUPLICATE_STEP', `the step ${s.name} is declared twice`, s.line);
        names[s.name] = true;
      });
      const initials = steps.filter((s) => s.initial);
      if (steps.length && initials.length !== 1)
        add('error', 'INITIAL_STEP', `the ECC needs exactly one INITIAL STEP but has ${initials.length}`, chart.line);
      steps.forEach((s) =>
        s.body.forEach((e) => {
          if (e.type === 'Transition')
            e.to.forEach((t) => {
              if (!names[t]) add('error', 'UNKNOWN_STEP', `the transition goes to ${t}, which is not a step of this ECC`, e.line);
            });
          if (e.type === 'EccAction') {
            if (!e.algorithm)
              add('warning', 'ECC_ACTION_NO_ALGORITHM', 'this ECC action has no algorithm', e.line);
            if (e.algorithm && !self.locals[e.algorithm])
              add('error', 'UNKNOWN_ALGORITHM', `the algorithm ${e.algorithm} is not declared in the VAR block`, e.line);
            e.events.forEach((ev) => {
              if (!self.events[ev] || self.events[ev].direction !== 'output')
                add('error', 'UNKNOWN_OUTPUT_EVENT', `FOR ${ev}: it is not a declared EVENT_OUTPUT`, e.line);
            });
          }
        }),
      );
    } else if (kind === 'BasicBlock' && !chart) {
      add('warning', 'NO_ECC', 'this BASIC block has no CHART, so it never reacts to an event', block.line);
    }

    // ---- CONNECT
    // An endpoint is { side: 'source'|'target', ... } resolved to what it points at.
    function endpoint(ref, line) {
      const parts = ref.split('.');
      let base = parts[0];
      let pin = parts.length > 1 ? parts[1].replace(/\[.*$/, '') : null;
      if (base === 'self' || (pin === null && (self.events[base] || self.data[base]))) {
        const name = base === 'self' ? pin : base;
        if (name === null) {
          add('error', 'BAD_REFERENCE', 'self needs a pin name, like self.speed', line);
          return null;
        }
        if (self.events[name])
          return { kind: 'event', owner: 'self', name, eventType: self.events[name].eventType,
            // an input pin of the block feeds the inside, so inside it acts as a source
            source: self.events[name].direction === 'input', target: self.events[name].direction === 'output' };
        if (self.data[name])
          return { kind: 'data', owner: 'self', name, typeRef: self.data[name].typeRef,
            source: self.data[name].direction !== 'output', target: self.data[name].direction !== 'input' };
        add('error', 'UNKNOWN_PIN', `the block has no event or variable ${name}`, line);
        return null;
      }
      if (pin === null) {
        // a bare local variable, e.g. a struct shared between algorithms
        if (self.locals[base]) return { kind: 'local', owner: base, name: base, typeRef: self.locals[base].typeRef, source: true };
        add('error', 'UNKNOWN_NAME', `${base} is not declared in this block`, line);
        return null;
      }
      if (!self.locals[base]) {
        add('error', 'UNKNOWN_INSTANCE', `${base} is not an instance declared in the VAR block`, line);
        return null;
      }
      const target = resolve(self.locals[base].typeRef);
      if (!target || BLOCK_TYPES.indexOf(target.type) < 0) return { kind: 'unresolved', owner: base, name: pin };
      const other = interfaceOf(target);
      if (other.events[pin])
        return { kind: 'event', owner: base, name: pin, eventType: other.events[pin].eventType,
          // an output pin of an inner block is a source; an input pin is a target
          source: other.events[pin].direction === 'output', target: other.events[pin].direction === 'input' };
      if (other.data[pin])
        return { kind: 'data', owner: base, name: pin, typeRef: other.data[pin].typeRef,
          source: other.data[pin].direction !== 'input', target: other.data[pin].direction !== 'output' };
      add('error', 'UNKNOWN_PIN', `${self.locals[base].typeRef} has no event or variable ${pin}`, line);
      return null;
    }

    (block.body || []).forEach((item) => {
      if (item.type !== 'Connect') return;
      const from = endpoint(item.from, item.line);
      item.to.forEach((toRef) => {
        const to = endpoint(toRef, item.line);
        if (!from || !to) return;
        const what = `${item.from} to ${toRef}`;
        if (kind === 'CompositeBlock') {
          if (from.kind === 'unresolved' || to.kind === 'unresolved' || from.kind === 'local' || to.kind === 'local') return;
          if (!from.source) return add('error', 'WRONG_DIRECTION', `cannot connect ${what}: ${item.from} is not a source (use a block input or an inner block output)`, item.line);
          if (!to.target) return add('error', 'WRONG_DIRECTION', `cannot connect ${what}: ${toRef} is not a target (use a block output or an inner block input)`, item.line);
          if (from.kind !== to.kind)
            return add('error', 'EVENT_DATA_MIX', `cannot connect ${what}: an event cannot be wired to a variable in a COMPOSITE block`, item.line);
          if (from.kind === 'event' && from.eventType !== to.eventType)
            return add('error', 'EVENT_TYPE_MISMATCH', `cannot connect ${what}: ${from.eventType} event to ${to.eventType} event`, item.line);
          if (from.kind === 'data' && from.typeRef !== to.typeRef)
            add('error', 'TYPE_MISMATCH', `cannot connect ${what}: ${from.typeRef} to ${to.typeRef}`, item.line);
        } else if (kind === 'BasicBlock') {
          // 1. WITH association: an event of the block and a variable on the same side
          if (from.kind === 'event' || to.kind === 'event') {
            const ok = from.kind === 'event' && to.kind === 'data' && from.owner === 'self' && to.owner === 'self' &&
              from.source === to.source;
            if (!ok)
              add('error', 'BAD_EVENT_CONNECT', `cannot connect ${what}: in a BASIC block an event connects only to a variable on the same side (input event to VAR_INPUT, output event to VAR_OUTPUT)`, item.line);
            return;
          }
          // 2. data to an algorithm, or an algorithm result to the block's output.
          // VAR_IN_OUT is both a source and a target inside the BASIC.
          if (from.owner === 'self' && !from.source)
            add('error', 'WRONG_DIRECTION', `cannot connect ${what}: ${item.from} is a block output and cannot be read`, item.line);
          if (to.owner === 'self' && !to.target)
            add('error', 'WRONG_DIRECTION', `cannot connect ${what}: ${toRef} is a block input and cannot be written`, item.line);
        }
      });
    });

    // ---- events that can reach one block in the same scan
    // A block handles every event that is true in a scan one after the other, in the declaration
    // order of its input events, so the result depends on that order. Warn when two input events
    // of one block (or of this block's inner instances) are wired.
    if (kind === 'CompositeBlock') {
      const wired = {};
      (block.body || []).forEach((item) => {
        if (item.type !== 'Connect') return;
        item.to.forEach((toRef) => {
          const [owner, pin] = toRef.split('.');
          if (!pin || owner === 'self' || !self.locals[owner]) return;
          const target = resolve(self.locals[owner].typeRef);
          if (!target || BLOCK_TYPES.indexOf(target.type) < 0) return;
          const ev = interfaceOf(target).events[pin];
          if (!ev || ev.direction !== 'input') return;
          (wired[owner] = wired[owner] || { pins: {}, line: item.line }).pins[pin] = true;
        });
      });
      Object.keys(wired).forEach((owner) => {
        const pins = Object.keys(wired[owner].pins);
        if (pins.length > 1)
          add('warning', 'SIMULTANEOUS_EVENTS',
            `${owner} can receive ${pins.join(' and ')} in the same scan; they are handled in the declaration order of its input events`,
            wired[owner].line);
      });
    }
    return diags;
  }

  return { validateHolon, interfaceOf };
});
