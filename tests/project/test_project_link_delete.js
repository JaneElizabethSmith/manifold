const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PF = require(path.join(ROOT, 'js/project-file.js'));
const E = require(path.join(ROOT, 'js/editor/project-edit.js'));

const text = fs.readFileSync(path.join(ROOT, 'examples/project-61131.iec'), 'utf8');
const ast = PF.parse(text);

// find a task-to-program link
let link = null;
ast.resources.forEach((r) => r.programs.forEach((p) => { if (p.task) link = ['link', r.name, p.name]; }));
assert(link, 'the example has at least one linked program');
const before = E.resolve(ast, link);
assert(before, 'the link resolves to its program');
const name = before.name;
const task = before.task;

const r = E.remove(ast, link);
assert(!r.error, r.error);
const after = E.resolve(ast, ['prog', link[1], name]);
assert(after, 'deleting a link keeps the program instance');
assert.strictEqual(after.task, null, 'the program now runs in the background');
assert.ok(!E.resolve(ast, link), 'the link is gone');
console.log('project link delete: ok (' + name + ' was in ' + task + ')');
