/*
 * Headless lowering: readable IL AST -> lowered form.
 *
 * The contract is specification/lowered_form.ebnf. This module is deliberately
 * independent of the DOM, the renderer and the file system: it takes an AST and
 * returns text, so the editor, the tests and a future CLI can share it.
 *
 * Parentheses are precedence-minimal, like `x <| a + b * c` in REFERENCE.md.
 * That is only safe because the printer tracks precedence AND associativity:
 *   - `a - (b + c)` keeps its parentheses, `a - b - c` does not;
 *   - `a ** (b ** c)` prints flat (right-associative), `(a ** b) ** c` does not;
 *   - comparisons are non-associative, so `(a < b) = c` keeps its parentheses;
 *   - a nested unary keeps its parentheses because the grammar allows one.
 *
 * Declaration names are unique within a unit and across its sections. A dotted
 * name (first._go) is a member of a named container, such as an LD rung; the
 * container name may not also name a variable. A leading "_" marks generated
 * state, and a double "_" (first.__x) marks the previous rung condition at a
 * transition coil.
 *
 * Supported by this slice (anything else raises LowerError):
 *   declarations   VAR_INPUT, VAR_OUTPUT, VAR
 *   contacts       XIC, XIO, XIP, XIN
 *   elements       NOT
 *   coils          OTE, OTD, OTL, OTU, OTP, OTN
 *   blocks         TON/TOF/TP/RTO/TONR/TOFR/RTOR, CTU/CTD/CTUD,
 *                  R_TRIG/F_TRIG, SR/RS, and SCOPE on their pins
 *   numeric rail   NMI, ADD, SUB, MUL, DIV, NMO
 *   comparison     EQ, NEQ, GRT, GEQ, LES, LEQ
 *   graph          BRANCH ... JOIN OR / ADD / SUB / MUL / DIV, SPLIT
 *   diagrams       DIAGRAM ... FbCall, including the built-in OR block
 *
 * Not supported yet, and rejected instead of guessed: user-defined function
 * blocks and FUN calls, SFC and ST.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).compiler = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class LowerError extends Error {
    constructor(message, line) {
      super(line ? 'line ' + line + ': ' + message : message);
      this.name = 'LowerError';
      this.line = line || null;
    }
  }

  // ------------------------------------------------------------- expressions
  // Precedence follows lowered_form.ebnf: lowest first.
  const PREC = { or: 1, xor: 2, and: 3, cmp: 4, add: 5, mul: 6, pow: 7, unary: 8, atom: 9 };

  function ref(name) {
    return { kind: 'ref', name };
  }

  function literal(text) {
    return { kind: 'literal', text };
  }

  // The empty path: a wire with no elements. It passes the incoming value
  // through, and at the rail it is true.
  function empty() {
    return { kind: 'empty' };
  }

  // `explicit` marks a NOT element, which always prints `!(...)`. XIO uses the
  // minimal form `!x` instead, matching the examples in REFERENCE.md.
  function negate(operand, explicit) {
    return { kind: 'not', operand, explicit: !!explicit };
  }

  function binary(op, left, right) {
    return { kind: 'binary', op, left, right };
  }

  function compare(op, left, right) {
    return { kind: 'cmp', op, left, right };
  }

  // `x^prev` is a rising edge and `x~prev` a falling edge. The left side may be
  // a whole condition; the OTP/OTN form always parenthesises it.
  function edge(op, left, right, alwaysParen) {
    return { kind: 'edge', op, left, right, alwaysParen: !!alwaysParen };
  }

  function and(value, operand) {
    if (!value) return operand;
    const items = value.kind === 'and' ? value.items.slice() : [value];
    if (operand.kind === 'and') items.push(...operand.items);
    else items.push(operand);
    return { kind: 'and', items };
  }

  function or(items) {
    const flat = [];
    for (const item of items) {
      if (item.kind === 'or') flat.push(...item.items);
      else flat.push(item);
    }
    return flat.length === 1 ? flat[0] : { kind: 'or', items: flat };
  }

  function precedence(e) {
    switch (e.kind) {
      case 'or':
        return PREC.or;
      case 'xor':
        return PREC.xor;
      case 'and':
        return PREC.and;
      case 'cmp':
        return PREC.cmp;
      case 'binary':
        if (e.op === '+' || e.op === '-') return PREC.add;
        if (e.op === '**') return PREC.pow;
        return PREC.mul;
      case 'not':
        return PREC.unary;
      case 'edge':
        return PREC.atom;
      default:
        return PREC.atom;
    }
  }

  function associativity(e) {
    if (e.kind === 'binary' && e.op === '**') return 'right';
    if (e.kind === 'cmp') return 'none';
    return 'left';
  }

  // Whether `child` needs parentheses when printed as the `side` operand of
  // `parent`. Same precedence is the interesting case:
  //   left-associative  -> the right operand needs parentheses
  //   right-associative -> the left operand needs parentheses
  //   non-associative   -> either operand needs parentheses
  function needsParens(child, parent, side) {
    const childPrec = precedence(child);
    const parentPrec = precedence(parent);
    if (childPrec < parentPrec) return true;
    if (childPrec > parentPrec) return false;
    const assoc = associativity(parent);
    if (assoc === 'none') return true;
    return assoc === 'right' ? side === 'left' : side === 'right';
  }

  function print(e, parent, side) {
    let text;
    switch (e.kind) {
      case 'ref':
        text = e.name;
        break;
      case 'literal':
        text = e.text;
        break;
      case 'empty':
        text = '...';
        break;
      case 'not':
        // The grammar allows one unary operator per primary, so `!!a` must be
        // printed as `!(!a)`; the side/precedence check adds that parenthesis.
        text = e.explicit ? '!(' + print(e.operand, null, 'right') + ')' : '!' + print(e.operand, e, 'right');
        break;
      case 'and':
        text = e.items.map((item) => print(item, e, 'left')).join(' & ');
        break;
      case 'or':
        text = e.items.map((item) => print(item, e, 'left')).join(' | ');
        break;
      case 'cmp':
      case 'binary':
        text = print(e.left, e, 'left') + ' ' + e.op + ' ' + print(e.right, e, 'right');
        break;
      case 'edge': {
        const left =
          e.alwaysParen || e.left.kind !== 'ref'
            ? '(' + print(e.left, null, 'right') + ')'
            : print(e.left, null, 'left');
        text = left + e.op + e.right;
        break;
      }
      default:
        throw new LowerError("cannot print expression of kind '" + e.kind + "'");
    }
    return parent && needsParens(e, parent, side) ? '(' + text + ')' : text;
  }

  // A source operand is text. Numeric, boolean, time/date and string literals
  // become literal nodes; everything else is a reference.
  const LITERAL =
    /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|TRUE|FALSE|T#\S+|TIME#\S+|D#\S+|DATE#\S+|TOD#\S+|DT#\S+|'.*'|".*")$/;

  // A leading "_" is reserved for compiler-generated state, at every position a
  // source name can appear: declarations, container names, operands and members.
  // Literals are skipped so a string such as '_x' is not mistaken for a name.
  function checkSourceName(text, line) {
    const value = String(text).trim();
    if (LITERAL.test(value)) return;
    const tokens = value.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    for (const token of tokens) {
      if (token.charAt(0) === '_')
        throw new LowerError(
          "name '" + token + "' starts with '_', which is reserved for generated state",
          line,
        );
    }
  }

  function sourceRef(text, line) {
    checkSourceName(text, line);
    return ref(String(text).trim());
  }

  function valueExpr(text, line) {
    const value = String(text).trim();
    return LITERAL.test(value) ? literal(value) : sourceRef(value, line);
  }

  // ------------------------------------------------------------ hidden state
  // A dotted operand is flattened into one identifier: timer1.done -> timer1_done.
  function flattenName(text) {
    return String(text).trim().replace(/[^A-Za-z0-9_]+/g, '_');
  }

  // Allocates the hidden cells owned by one rung. Contact cells are keyed by
  // operand and shared; coil cells are keyed by element. Both live in the rung
  // namespace, and a "used" set resolves the rare flattened-name collision.
  function makeAllocator(rungName, addState) {
    const used = new Set();
    const contacts = new Map();
    function member(base, line) {
      let name = base;
      let n = 2;
      while (used.has(name)) name = base + '_' + n++;
      used.add(name);
      const full = rungName + '.' + name;
      addState(full, line);
      return full;
    }
    return {
      contact(operand, line) {
        const key = String(operand).trim();
        if (contacts.has(key)) return contacts.get(key);
        const full = member('_' + flattenName(key), line);
        contacts.set(key, full);
        return full;
      },
      coil(operand, line) {
        return member('__' + flattenName(operand), line);
      },
    };
  }

  // ---------------------------------------------------------------- elements
  const MATH_OPS = { ADD: '+', SUB: '-', MUL: '*', DIV: '/' };
  const CMP_OPS = { EQ: '=', NEQ: '!=', GRT: '>', GEQ: '>=', LES: '<', LEQ: '<=' };

  function contactExpr(el, allocator) {
    switch (el.op) {
      case 'XIC':
        return sourceRef(el.operand, el.line);
      case 'XIO':
        return negate(sourceRef(el.operand, el.line), false);
      case 'XIP':
        return edge('^', sourceRef(el.operand, el.line), allocator.contact(el.operand, el.line), false);
      case 'XIN':
        return edge('~', sourceRef(el.operand, el.line), allocator.contact(el.operand, el.line), false);
      default:
        throw new LowerError("contact '" + el.op + "' is not supported by this compiler version", el.line);
    }
  }

  function coilOperation(el, condition, allocator) {
    checkSourceName(el.operand, el.line);
    const current = condition || empty();
    const cond = print(current, null, 'right');
    switch (el.op) {
      case 'OTE':
        return '? (' + cond + ') : (' + el.operand + ')';
      case 'OTD':
        return '? (!(' + cond + ')) : (' + el.operand + ')';
      case 'OTL':
        return "? (" + cond + ") : (" + el.operand + "')";
      case 'OTU':
        return '? (' + cond + ') : (' + el.operand + '")';
      case 'OTP':
      case 'OTN': {
        const cell = allocator.coil(el.operand, el.line);
        const transition = edge(el.op === 'OTP' ? '^' : '~', current, cell, true);
        return '? (' + print(transition, null, 'right') + ') : (' + el.operand + ')';
      }
      default:
        throw new LowerError("coil '" + el.op + "' is not supported by this compiler version", el.line);
    }
  }

  const JOIN_MATH_OPS = { ADD: '+', SUB: '-', MUL: '*', DIV: '/' };

  function joinValues(op, values) {
    if (values.length === 0) throw new LowerError('a JOIN needs at least one branch');
    if (values.length === 1) return values[0];
    if (op === 'OR') return or(values);
    const symbol = JOIN_MATH_OPS[op];
    if (!symbol) throw new LowerError('JOIN ' + op + ' is not supported by this compiler version');
    let result = values[0];
    for (let i = 1; i < values.length; i++) result = binary(symbol, result, values[i]);
    return result;
  }

  // --------------------------------------------------------------- blocks
  // Built-in block pins: inputs, outputs, the first input the rung wire
  // enters, and the first output used as the expression value. The lowered
  // form always names the pin.
  function blockPins(inputs, outputs, firstInput, value) {
    return { inputs, outputs, firstInput, value };
  }
  const TMR = blockPins(['IN', 'PT'], ['Q', 'ET'], 'IN', 'Q');
  const TMR_R = blockPins(['IN', 'R', 'PT'], ['Q', 'ET'], 'IN', 'Q');
  const BLOCK_OPS = {
    TON: TMR,
    TOF: TMR,
    TP: TMR,
    RTO: TMR,
    TONR: TMR_R,
    TOFR: TMR_R,
    RTOR: TMR_R,
    CTU: blockPins(['CU', 'R', 'PV'], ['Q', 'CV'], 'CU', 'Q'),
    CTD: blockPins(['CD', 'LD', 'PV'], ['Q', 'CV'], 'CD', 'Q'),
    CTUD: blockPins(['CU', 'CD', 'R', 'LD', 'PV'], ['QU', 'QD', 'CV'], 'CU', 'QU'),
    R_TRIG: blockPins(['CLK'], ['Q'], 'CLK', 'Q'),
    F_TRIG: blockPins(['CLK'], ['Q'], 'CLK', 'Q'),
    SR: blockPins(['S1', 'R'], ['Q1'], 'S1', 'Q1'),
    RS: blockPins(['S', 'R1'], ['Q1'], 'S', 'Q1'),
  };

  // Built-in FBD logic blocks. They have no implicit rung feed or value pin;
  // every used pin is wired explicitly in the call.
  const FBD_BLOCKS = {
    OR: { inputs: ['in1', 'in2'], outputs: ['out'] },
  };

  function fbdBlockSpec(typeName, line) {
    const key = String(typeName).trim().toUpperCase();
    if (FBD_BLOCKS[key]) return FBD_BLOCKS[key];
    const spec = BLOCK_OPS[key];
    if (spec) return { inputs: spec.inputs, outputs: spec.outputs };
    throw new LowerError(
      "block type '" + typeName + "' is not supported by this compiler version",
      line,
    );
  }

  // A literal attached to a pin is a set, keeping the affected pin on the
  // left; a wire, block output or empty path drives the pin from the left.
  function pinDrive(value, instance, pin) {
    if (value.kind === 'literal')
      return instance + '.' + pin + ' <| ' + print(value, null, 'right');
    return print(value, null, 'right') + ' |> ' + instance + '.' + pin;
  }

  // A block call drives its first input and yields its first output. Named
  // arguments and output assignments are written as their own pin drives.
  function blockCall(el, incoming, blocks) {
    const spec = BLOCK_OPS[el.op];
    if (!spec)
      throw new LowerError("block '" + el.op + "' is not supported by this compiler version", el.line);
    checkSourceName(el.instance, el.line);
    blocks.set(el.instance, spec);

    const ops = [pinDrive(incoming || empty(), el.instance, spec.firstInput)];

    for (const arg of el.args || []) {
      checkSourceName(arg.name, el.line);
      if (arg.name === spec.firstInput)
        throw new LowerError(
          "block '" +
            el.instance +
            "' first input '" +
            arg.name +
            "' follows the rung wire and cannot also be a named argument",
          el.line,
        );
      if (spec.inputs.indexOf(arg.name) < 0)
        throw new LowerError(
          "block '" + el.instance + "' has no input pin '" + arg.name + "'",
          el.line,
        );
      ops.push(pinDrive(valueExpr(arg.value, el.line), el.instance, arg.name));
    }

    for (const out of el.outputs || []) {
      checkSourceName(out.name, el.line);
      if (spec.outputs.indexOf(out.name) < 0)
        throw new LowerError(
          "block '" + el.instance + "' has no output pin '" + out.name + "'",
          el.line,
        );
      checkSourceName(out.target, el.line);
      ops.push(String(out.target).trim() + ' <| ' + el.instance + '.' + out.name);
    }

    return { value: ref(el.instance + '.' + spec.value), ops };
  }

  // A SCOPE body drives an input pin and reads an output pin.
  function lowerScope(el, allocator, blocks) {
    const spec = blocks.get(el.instance);
    if (!spec)
      throw new LowerError(
        "SCOPE for '" + el.instance + "' must follow its block call",
        el.line,
      );
    checkSourceName(el.instance, el.line);
    checkSourceName(el.pin, el.line);

    if (spec.inputs.indexOf(el.pin) >= 0) {
      const result = lowerChain(el.body || [], null, allocator, blocks);
      return { ops: result.ops.concat([pinDrive(result.value || empty(), el.instance, el.pin)]) };
    }
    if (spec.outputs.indexOf(el.pin) >= 0) {
      const result = lowerChain(
        el.body || [],
        ref(el.instance + '.' + el.pin),
        allocator,
        blocks,
      );
      return { ops: result.ops };
    }
    throw new LowerError("block '" + el.instance + "' has no pin '" + el.pin + "'", el.line);
  }

  // Lower one series chain. `startValue` is the value arriving from the left,
  // or null at the rail.
  //
  // A SPLIT fan is emitted in the editor's top-to-bottom path order: the main
  // tail stays on the main rung line and comes first, then the side paths as
  // the editor stacks them. Consecutive SPLITs with a tail therefore appear in
  // reverse source order; without a tail the first SPLIT keeps the main line
  // and source order is unchanged.
  function lowerChain(elements, startValue, allocator, blocks) {
    let value = startValue || null;
    const ops = [];

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (el.type === 'Split') {
        const splits = [];
        while (i < elements.length && elements[i].type === 'Split') splits.push(elements[i++]);
        const fanStart = value;
        const sideResults = splits.map((sp) =>
          lowerChain(sp.body || [], fanStart, allocator, blocks),
        );
        const tail = elements.slice(i);
        if (tail.length) {
          const tailResult = lowerChain(tail, fanStart, allocator, blocks);
          value = tailResult.value;
          ops.push(...tailResult.ops);
          for (let k = sideResults.length - 1; k >= 0; k--) ops.push(...sideResults[k].ops);
        } else {
          for (const result of sideResults) ops.push(...result.ops);
        }
        break;
      }
      switch (el.type) {
        case 'Contact':
          value = and(value, contactExpr(el, allocator));
          break;
        case 'Not':
          value = negate(value || empty(), true);
          break;
        case 'Coil':
          ops.push(coilOperation(el, value, allocator));
          break;
        case 'NumberIn':
          value = valueExpr(el.operand, el.line);
          break;
        case 'Math': {
          const op = MATH_OPS[el.op];
          if (!op) throw new LowerError("math '" + el.op + "' is not supported by this compiler version", el.line);
          if (!value) throw new LowerError("'" + el.op + "' needs a value from NMI", el.line);
          value = binary(op, value, valueExpr(el.operand, el.line));
          break;
        }
        case 'Compare': {
          const op = CMP_OPS[el.op];
          if (!op)
            throw new LowerError("comparison '" + el.op + "' is not supported by this compiler version", el.line);
          if (!value) throw new LowerError("'" + el.op + "' needs a value from NMI", el.line);
          value = compare(op, value, valueExpr(el.operand, el.line));
          break;
        }
        case 'NumberOut':
          if (!value) throw new LowerError('NMO needs a value from NMI', el.line);
          checkSourceName(el.operand, el.line);
          ops.push(el.operand + ' <| ' + print(value, null, 'right'));
          break;
        case 'BranchGroup': {
          const branchValues = [];
          for (const branch of el.branches) {
            const result = lowerChain(branch.body, value, allocator, blocks);
            ops.push(...result.ops);
            branchValues.push(result.value || value || empty());
          }
          value = joinValues((el.join && el.join.op) || 'OR', branchValues);
          break;
        }
        case 'Timer':
        case 'Counter':
        case 'Trigger':
        case 'Bistable': {
          const result = blockCall(el, value, blocks);
          ops.push(...result.ops);
          value = result.value;
          break;
        }
        case 'Scope': {
          const result = lowerScope(el, allocator, blocks);
          ops.push(...result.ops);
          break;
        }
        default:
          throw new LowerError("element '" + el.type + "' is not supported by this compiler version", el.line);
      }
    }

    return { value, ops };
  }

  // --------------------------------------------------------------- diagrams
  // An FBD call lowers to one named-pin operation per wired input followed by
  // one assignment per wired output. Calls are emitted in dependency order:
  // a call that consumes another call's output comes after it, and calls that
  // do not depend on each other keep their text order.
  function fbdCallsInOrder(calls, diagram) {
    const byName = new Map();
    calls.forEach((call, index) => {
      if (byName.has(call.name))
        throw new LowerError(
          "block '" + call.name + "' is called more than once in diagram '" + diagram.name + "'",
          call.line,
        );
      byName.set(call.name, index);
    });

    const deps = calls.map(() => new Set());
    const dependents = calls.map(() => []);
    const sourcePin = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/;
    calls.forEach((call, i) => {
      for (const arg of call.args || []) {
        const match = sourcePin.exec(String(arg.value).trim());
        if (!match || !byName.has(match[1])) continue;
        const j = byName.get(match[1]);
        if (deps[i].has(j)) continue;
        deps[i].add(j);
        dependents[j].push(i);
      }
    });

    const indegree = deps.map((set) => set.size);
    const used = new Set();
    const ordered = [];
    while (ordered.length < calls.length) {
      let next = -1;
      for (let i = 0; i < calls.length; i++) {
        if (!used.has(i) && indegree[i] === 0) {
          next = i;
          break;
        }
      }
      if (next < 0)
        throw new LowerError(
          "diagram '" + diagram.name + "' has a feedback loop that is not supported by this compiler version",
          diagram.line,
        );
      used.add(next);
      ordered.push(calls[next]);
      for (const dependent of dependents[next]) indegree[dependent]--;
    }
    return ordered;
  }

  function lowerFbdCall(call, spec) {
    const ops = [];
    for (const arg of call.args || []) {
      checkSourceName(arg.name, call.line);
      if (spec.inputs.indexOf(arg.name) < 0)
        throw new LowerError(
          "block '" + call.name + "' has no input pin '" + arg.name + "'",
          call.line,
        );
      ops.push(pinDrive(valueExpr(arg.value, call.line), call.name, arg.name));
    }
    for (const out of call.outputs || []) {
      checkSourceName(out.name, call.line);
      if (spec.outputs.indexOf(out.name) < 0)
        throw new LowerError(
          "block '" + call.name + "' has no output pin '" + out.name + "'",
          call.line,
        );
      checkSourceName(out.target, call.line);
      ops.push(String(out.target).trim() + ' <| ' + call.name + '.' + out.name);
    }
    return ops;
  }

  function lowerDiagram(diagram, declared) {
    const calls = [];
    for (const item of diagram.body || []) {
      if (item.type !== 'FbCall')
        throw new LowerError(
          "element '" + item.type + "' is not supported inside a diagram",
          item.line,
        );
      calls.push(item);
    }
    const ops = [];
    for (const call of fbdCallsInOrder(calls, diagram)) {
      const decl = declared.get(call.name);
      if (!decl)
        throw new LowerError("block '" + call.name + "' is not declared", call.line);
      const spec = fbdBlockSpec(decl.type, call.line);
      ops.push(...lowerFbdCall(call, spec));
    }
    return ops;
  }

  function lowerRung(rung, addState) {
    const allocator = makeAllocator(rung.name, addState || function () {});
    const blocks = new Map();
    const result = lowerChain(rung.body || [], null, allocator, blocks);
    return result.ops;
  }

  // ----------------------------------------------------------- declarations
  function typeText(v) {
    if (typeof v.typeRef === 'string') return v.typeRef;
    throw new LowerError("declaration type of '" + v.name + "' is not supported by this compiler version", v.line);
  }

  function initText(init) {
    if (typeof init === 'string') return init;
    throw new LowerError('initial value is not supported by this compiler version');
  }

  function declEntry(v) {
    let text = v.name + ':' + typeText(v);
    if (v.address) text += ' at ' + String(v.address).toLowerCase();
    if (v.init !== null && v.init !== undefined) text += ' := ' + initText(v.init);
    return text;
  }

  // ---------------------------------------------------------------- program
  function format(inputs, states, outputs, ops) {
    const lines = ['{'];
    if (inputs.length) lines.push('inputs: [' + inputs.join(', ') + '],');
    if (states.length) lines.push('states: [' + states.join(', ') + '],');
    if (outputs.length) lines.push('outputs: [' + outputs.join(', ') + '],');
    lines.push('operations: [');
    for (const op of ops) lines.push(op);
    lines.push(']');
    lines.push('}');
    return lines.join('\n') + '\n';
  }

  function lowerProgram(ast) {
    if (!ast || ast.type !== 'Program') throw new LowerError('expected a Program node');

    // One flat namespace per unit, plus a namespace per named container. The
    // form cannot represent a duplicate, so refuse to emit an ambiguous result
    // instead of passing one through.
    const declared = new Map();
    const containers = new Map();
    for (const item of ast.items) {
      if (item.type === 'VarBlock') {
        for (const v of item.vars) {
          checkSourceName(v.name, v.line);
          if (declared.has(v.name)) {
            const first = declared.get(v.name);
            throw new LowerError("duplicate declaration '" + v.name + "' (first on line " + first.line + ')', v.line);
          }
          declared.set(v.name, { line: v.line, type: v.typeRef });
        }
      } else if (item.type === 'Rung' || item.type === 'Diagram') {
        const kind = item.type === 'Rung' ? 'rung' : 'diagram';
        checkSourceName(item.name, item.line);
        if (containers.has(item.name)) {
          const first = containers.get(item.name);
          throw new LowerError(
            'duplicate ' + first.kind + " '" + item.name + "' (first on line " + first.line + ')',
            item.line,
          );
        }
        containers.set(item.name, { line: item.line, kind });
      }
    }
    for (const [name, container] of containers) {
      if (declared.has(name))
        throw new LowerError(
          container.kind + " '" + name + "' collides with a declared variable",
          container.line,
        );
    }

    const inputs = [];
    const states = [];
    const outputs = [];
    const ops = [];

    for (const item of ast.items) {
      if (item.type === 'VarBlock') {
        let target;
        if (item.kind === 'VAR_INPUT') target = inputs;
        else if (item.kind === 'VAR_OUTPUT') target = outputs;
        else if (item.kind === 'VAR') target = states;
        else
          throw new LowerError(
            "variable block '" + item.kind + "' is not supported by this compiler version",
            item.line,
          );
        for (const v of item.vars) target.push(declEntry(v));
      } else if (item.type === 'Rung') {
        ops.push(...lowerRung(item, (name) => states.push(name + ':bool')));
      } else if (item.type === 'Diagram') {
        ops.push(...lowerDiagram(item, declared));
      } else {
        throw new LowerError("'" + item.type + "' is not supported by this compiler version", item.line);
      }
    }

    return format(inputs, states, outputs, ops);
  }

  return {
    LowerError,
    lowerProgram,
    lowerRung,
    // Expression helpers, exported so the printer's precedence and
    // associativity rules can be tested directly.
    expr: { ref, literal, binary, compare, negate, edge, empty, print },
  };
});
