'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const toolbar = fs.readFileSync(path.join(root, 'js/editor/floating-toolbar.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles/main.css'), 'utf8');

// the toggle cycles name -> code -> both -> name, and is remembered with the other menu settings
assert.match(toolbar, /const NAME_MODES = \['name', 'code', 'both'\];/, 'three naming modes in the order of the clicks');
assert.match(toolbar, /NAME_MODES\.indexOf\(paletteState\.names\) \+ 1\) % NAME_MODES\.length/, 'each click moves to the next mode and wraps around');
assert.match(toolbar, /names: NAME_MODES\.includes\(saved\.names\)/, 'the naming mode is restored from storage, ignoring bad values');
assert.match(toolbar, /ft-viewbtn ft-namesbtn/, 'the toggle is styled like the view buttons beside it');

// the code goes in a gray inline code box after the name; the icon tiles may grow wider
assert.match(toolbar, /make\('code', 'ft-code', item\.code\)/, 'both mode puts the code in an inline code element');
assert.match(css, /\.ft-code\s*\{[^}]*background:[^}]*var\(--muted\)/, 'the code box is gray');
assert.match(css, /data-names='both'\][^{]*\.ft-opts\s*\{[^}]*minmax\(230px/, 'icon tiles are wider while codes are shown');

// event block tooltips carry only the block name (E_PERMIT), not the description
assert.match(toolbar, /group: 'Event Blocks', hint: o\.value,/, 'event block tooltip is just the block name');
assert.ok(!/\$\{o\.value\}: \$\{o\.title/.test(toolbar), 'no description in the event block tooltip');

// structure options carry the keyword they write: tooltip and code of the name toggle
[['Rung', 'RUNG'], ['Diagram', 'DIAGRAM'], ['Chart', 'CHART'], ['Step', 'STEP'], ['Transition', 'TRANSITION'], ['Action', 'ACTION']].forEach(([label, word]) =>
  assert.match(toolbar, new RegExp(`${label}: '${word}'`), `${label} has the keyword ${word}`),
);
assert.match(toolbar, /local: 'VAR'/, 'an instance or internal variable is VAR');
assert.match(toolbar, /item\.code = keyword;\s*item\.hint = keyword;/, 'the keyword is the tooltip and the code');

console.log('ok   add menu name toggle and event block tooltips');
