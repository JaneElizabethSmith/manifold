/*
 * Headless lowering: readable IL AST -> lowered form.
 *
 * The contract is specification/lowered_form.ebnf. This module is deliberately
 * independent of the DOM, the renderer and the file system: it takes an AST and
 * returns text, so the editor, the tests and a future CLI can share it.
 *
 * Supported by this first slice (anything else raises LowerError):
 *   declarations   VAR_INPUT, VAR_OUTPUT, VAR
 *   contacts       XIC, XIO
 *   elements       NOT
 *   coils          OTE, OTD, OTL, OTU
 *   graph          BRANCH ... JOIN OR, SPLIT
 *
 * Not supported yet, and rejected instead of guessed: edges (XIP/XIN/OTP/OTN),
 * function blocks, SCOPE, numeric operations, JOIN ADD/SUB/MUL/DIV, SFC, FBD
 * and ST.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).compiler = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  class LowerError extends Error {
    constructor(message, line) {
      super(line ? "line " + line + ": " + message : message);
      this.name = "LowerError";
      this.line = line || null;
    }
  }

  // ------------------------------------------------------------- expressions
  // A tiny expression tree, so printing never depends on string concatenation
  // order. Precedence follows lowered_form.ebnf.
  const PREC = {
    or: 1,
    xor: 2,
    and: 3,
    cmp: 4,
    add: 5,
    mul: 6,
    pow: 7,
    not: 8,
    atom: 9,
  };

  function ref(name) {
    return { kind: "ref", name };
  }

  function always() {
    return { kind: "always" };
  }

  // `explicit` marks a NOT element, which always prints `!(...)`. XIO uses the
  // minimal form `!x` instead, matching the examples in REFERENCE.md.
  function negate(operand, explicit) {
    return { kind: "not", operand, explicit: !!explicit };
  }

  function and(value, operand) {
    if (!value) return operand;
    const items = value.kind === "and" ? value.items.slice() : [value];
    if (operand.kind === "and") items.push(...operand.items);
    else items.push(operand);
    return { kind: "and", items };
  }

  function or(items) {
    const flat = [];
    for (const item of items) {
      if (item.kind === "or") flat.push(...item.items);
      else flat.push(item);
    }
    return flat.length === 1 ? flat[0] : { kind: "or", items: flat };
  }

  function precedence(e) {
    if (e.kind === "or") return PREC.or;
    if (e.kind === "and") return PREC.and;
    if (e.kind === "not") return PREC.not;
    return PREC.atom;
  }

  function print(e, parent) {
    const p = parent || 0;
    let text;
    switch (e.kind) {
      case "ref":
        text = e.name;
        break;
      case "always":
        text = "...";
        break;
      case "not":
        text = e.explicit
          ? "!(" + print(e.operand, 0) + ")"
          : "!" + print(e.operand, PREC.not);
        break;
      case "and":
        text = e.items.map((item) => print(item, PREC.and)).join(" & ");
        break;
      case "or":
        text = e.items.map((item) => print(item, PREC.or)).join(" | ");
        break;
      default:
        throw new LowerError(
          "cannot print expression of kind '" + e.kind + "'",
        );
    }
    return precedence(e) < p ? "(" + text + ")" : text;
  }

  // ---------------------------------------------------------------- elements
  function contactExpr(el) {
    if (el.op === "XIC") return ref(el.operand);
    if (el.op === "XIO") return negate(ref(el.operand), false);
    throw new LowerError(
      "contact '" + el.op + "' is not supported by this compiler version",
      el.line,
    );
  }

  function coilOperation(el, condition) {
    const cond = condition ? print(condition, 0) : "...";
    switch (el.op) {
      case "OTE":
        return "? (" + cond + ") : (" + el.operand + ")";
      case "OTD":
        return "? (!(" + cond + ")) : (" + el.operand + ")";
      case "OTL":
        return "? (" + cond + ") : (" + el.operand + "')";
      case "OTU":
        return "? (" + cond + ") : (" + el.operand + '")';
      default:
        throw new LowerError(
          "coil '" + el.op + "' is not supported by this compiler version",
          el.line,
        );
    }
  }

  function joinValues(op, values) {
    if (values.length === 0)
      throw new LowerError("a JOIN needs at least one branch");
    if (values.length === 1) return values[0];
    if (op === "OR") return or(values);
    throw new LowerError(
      "JOIN " + op + " is not supported by this compiler version",
    );
  }

  // Lower one series chain. `startValue` is the value arriving from the left,
  // or null at the rail.
  //
  // A SPLIT side path is deferred: its operations are emitted after the main
  // path, matching the SPLIT example in REFERENCE.md, which lists the main
  // target before the side target.
  function lowerChain(elements, startValue) {
    let value = startValue || null;
    const ops = [];
    const deferred = [];

    for (const el of elements) {
      switch (el.type) {
        case "Contact":
          value = and(value, contactExpr(el));
          break;
        case "Not":
          value = negate(value || always(), true);
          break;
        case "Coil":
          ops.push(coilOperation(el, value));
          break;
        case "BranchGroup": {
          const branchValues = [];
          for (const branch of el.branches) {
            const result = lowerChain(branch.body, value);
            ops.push(...result.ops);
            deferred.push(...result.deferred);
            branchValues.push(result.value || value || always());
          }
          value = joinValues((el.join && el.join.op) || "OR", branchValues);
          break;
        }
        case "Split": {
          const result = lowerChain(el.body, value);
          deferred.push(...result.ops, ...result.deferred);
          break;
        }
        default:
          throw new LowerError(
            "element '" +
              el.type +
              "' is not supported by this compiler version",
            el.line,
          );
      }
    }

    return { value, ops, deferred };
  }

  function lowerRung(rung) {
    const result = lowerChain(rung.body || [], null);
    return result.ops.concat(result.deferred);
  }

  // ----------------------------------------------------------- declarations
  function typeText(v) {
    if (typeof v.typeRef === "string") return v.typeRef;
    throw new LowerError(
      "declaration type of '" +
        v.name +
        "' is not supported by this compiler version",
      v.line,
    );
  }

  function initText(init) {
    if (typeof init === "string") return init;
    throw new LowerError(
      "initial value is not supported by this compiler version",
    );
  }

  function declEntry(v) {
    let text = v.name + ":" + typeText(v);
    if (v.address) text += " at " + String(v.address).toLowerCase();
    if (v.init !== null && v.init !== undefined)
      text += " := " + initText(v.init);
    return text;
  }

  // ---------------------------------------------------------------- program
  function format(inputs, states, outputs, ops) {
    const lines = ["{"];
    if (inputs.length) lines.push("inputs: [" + inputs.join(", ") + "],");
    if (states.length) lines.push("states: [" + states.join(", ") + "],");
    if (outputs.length) lines.push("outputs: [" + outputs.join(", ") + "],");
    lines.push("operations: [");
    for (const op of ops) lines.push(op);
    lines.push("]");
    lines.push("}");
    return lines.join("\n") + "\n";
  }

  function lowerProgram(ast) {
    if (!ast || ast.type !== "Program")
      throw new LowerError("expected a Program node");

    const inputs = [];
    const states = [];
    const outputs = [];
    const ops = [];

    for (const item of ast.items) {
      if (item.type === "VarBlock") {
        let target;
        if (item.kind === "VAR_INPUT") target = inputs;
        else if (item.kind === "VAR_OUTPUT") target = outputs;
        else if (item.kind === "VAR") target = states;
        else
          throw new LowerError(
            "variable block '" +
              item.kind +
              "' is not supported by this compiler version",
            item.line,
          );
        for (const v of item.vars) target.push(declEntry(v));
      } else if (item.type === "Rung") {
        ops.push(...lowerRung(item));
      } else {
        throw new LowerError(
          "'" + item.type + "' is not supported by this compiler version",
          item.line,
        );
      }
    }

    return format(inputs, states, outputs, ops);
  }

  return { LowerError, lowerProgram, lowerRung };
});
