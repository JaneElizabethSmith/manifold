'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const IL = require('../../js/il.js');
const programFile = require('../../js/program-file.js');
const program = require('../../js/render/program.js');

// The double bar below a synchronising transition's condition selects the same line as the bar above it.
const text = fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'parallel-sync-actions.sfc'), 'utf8');
const ast = IL.parse(programFile.unwrap(text).body);
const svg = program.renderProgram(ast, { actions: true });
const join = /<g data-line="(\d+)">((?:(?!<\/g>).)*?both_ready.*?)<\/g>/s.exec(svg);
assert(join, 'the both_ready transition is drawn');
const hits = (join[2].match(/class="hit"/g) || []).length;
assert.strictEqual(hits, 3, 'join bar, fork bar and condition are all hit areas of the same line');
console.log('sfc fork bar selection: ok');
