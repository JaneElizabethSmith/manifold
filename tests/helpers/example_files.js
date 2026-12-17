// Example source files are stored the way any other editor shows them, inside
// a POU wrapper (PROGRAM, FUNCTION_BLOCK or FUNCTION). The editor (and so the tests
// that check what the editor sees) works on the text without that wrapper.
'use strict';

const fs = require('node:fs');
const programFile = require('../../js/program-file.js');

/** The text of a file as the editor shows it: without its POU wrapper. */
function readExample(file) {
  const text = fs.readFileSync(file, 'utf8');
  return programFile.appliesTo(file) ? programFile.unwrap(text).body : text;
}

module.exports = { readExample };
