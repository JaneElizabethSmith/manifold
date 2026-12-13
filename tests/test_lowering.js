/*
 * Lowering tests: readable IL AST -> lowered form.
 *
 * Each example is a golden pair: the source lives in examples/ and the agreed
 * lowered text lives in tests/lowering/. The comparisons are exact, so the
 * formatting conventions (section order, main-path-first SPLIT order, `!(...)`
 * for an explicit NOT) are part of the contract.
 */
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const IL = require("../js/il.js");
const compiler = require("../js/compiler/lower.js");
const { readExample } = require("./example_files.js");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("ok   " + name);
  } catch (e) {
    console.log("FAIL " + name + "\n     " + e.message);
    process.exitCode = 1;
  }
}

function lowerText(text) {
  return compiler.lowerProgram(IL.parse(text));
}

const NOT_ELEMENT = path.join(__dirname, "..", "examples", "not-element.ld");
const NOT_ELEMENT_GOLDEN = path.join(
  __dirname,
  "lowering",
  "not-element.lowered",
);

test("not-element.ld matches the agreed lowered form", () => {
  const actual = compiler.lowerProgram(IL.parse(readExample(NOT_ELEMENT)));
  const expected = fs.readFileSync(NOT_ELEMENT_GOLDEN, "utf8");
  assert.strictEqual(actual, expected);
});

test("not-element.ld omits the states section", () => {
  const lowered = compiler.lowerProgram(IL.parse(readExample(NOT_ELEMENT)));
  assert.ok(
    !/^states:/m.test(lowered),
    "states must be omitted when there is no state",
  );
});

test("not-element.ld emits four operations in main-path-first order", () => {
  const lowered = compiler.lowerProgram(IL.parse(readExample(NOT_ELEMENT)));
  const operations = lowered
    .split("\n")
    .filter((line) => line.startsWith("? "));
  assert.deepStrictEqual(operations, [
    "? (req_a) : (lamp_a)",
    "? (req_b) : (lamp_b)",
    "? (req_a | req_b) : (accepted)",
    "? (!(req_a | req_b)) : (rejected)",
  ]);
});

test("a single contact and coil is one ternary", () => {
  const lowered = lowerText("RUNG r\n\tXIC a;\n\tOTE y;\nEND_RUNG;\n");
  assert.strictEqual(lowered, "{\noperations: [\n? (a) : (y)\n]\n}\n");
});

test("XIO prints the minimal negation", () => {
  const lowered = lowerText(
    "RUNG r\n\tXIC a;\n\tXIO b;\n\tOTE y;\nEND_RUNG;\n",
  );
  assert.ok(lowered.includes("? (a & !b) : (y)"), lowered);
});

test("NOT parenthesises the whole incoming value", () => {
  const lowered = lowerText("RUNG r\n\tXIC a;\n\tNOT;\n\tOTE y;\nEND_RUNG;\n");
  assert.ok(lowered.includes("? (!(a)) : (y)"), lowered);
});

test("BRANCH with JOIN OR folds to a single expression", () => {
  const lowered = lowerText(
    "RUNG r\n\tBRANCH\n\t\tXIC a;\n\tEND_BRANCH;\n\tBRANCH\n\t\tXIC b;\n\tEND_BRANCH;\n\tJOIN OR;\n\tOTE y;\nEND_RUNG;\n",
  );
  assert.ok(lowered.includes("? (a | b) : (y)"), lowered);
});

test("a SPLIT side path is emitted after the main path", () => {
  const lowered = lowerText(
    "RUNG r\n\tXIC a;\n\tSPLIT\n\t\tOTE side;\n\tEND_SPLIT;\n\tOTE main;\nEND_RUNG;\n",
  );
  const operations = lowered
    .split("\n")
    .filter((line) => line.startsWith("? "));
  assert.deepStrictEqual(operations, ["? (a) : (main)", "? (a) : (side)"]);
});

test("VAR declarations go to the states section", () => {
  const lowered = lowerText(
    "VAR\n\tx : bool;\nEND_VAR;\nRUNG r\n\tXIC x;\n\tOTE y;\nEND_RUNG;\n",
  );
  assert.ok(lowered.includes("states: [x:bool],"), lowered);
});

test("an unsupported element is rejected instead of guessed", () => {
  assert.throws(
    () => lowerText("RUNG r\n\tXIC a;\n\tXIP b;\n\tOTE y;\nEND_RUNG;\n"),
    (e) =>
      e instanceof compiler.LowerError &&
      /not supported by this compiler version/.test(e.message),
  );
});

console.log("\n" + passed + " lowering checks passed");
