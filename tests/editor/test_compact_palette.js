'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles/main.css'), 'utf8');
const compactNameRule = css.match(/\.ft-palette\[data-view='compact'\] \.ft-opt-name\s*\{([^}]*)\}/);
const toolbar = fs.readFileSync(path.join(__dirname, '..', '..', 'js/editor/floating-toolbar.js'), 'utf8');

assert.ok(compactNameRule, 'compact palette needs a dedicated option-label rule');
assert.match(compactNameRule[1], /min-height:\s*0\s*;/, 'compact labels must not reserve the icon-view two-line height');
assert.match(compactNameRule[1], /line-height:\s*inherit\s*;/, 'compact labels must use the pill line height');

assert.match(toolbar, /const PIN_GREEN = '#1b8a5a';/, 'event pin icons must use the graphical editor event-wire green');
assert.match(
  toolbar,
  /<line x1="14" y1="20" x2="14" y2="44" stroke="currentColor"\/><circle cx="18" cy="32" r="5" stroke="\$\{color\}"\/><line x1="23" y1="32" x2="54" y2="32" stroke="\$\{color\}"\/>/,
  'output pin icon circles must be offset from the white vertical line, mirroring input pin geometry',
);

console.log('ok   compact palette labels and holon interface pin icons are aligned');
