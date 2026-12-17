'use strict';
// Delete on a selected ladder pin (or its white square) must remove everything attached to the
// pin ("Clear pin network") before the plain "Clear pin value" gets a chance to swallow the key.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../js/editor/floating-toolbar.js'), 'utf8');
const handler = source.slice(source.indexOf("ev.key === 'Delete' && !field"));
const net = handler.indexOf("pin.ld && $('pnet') && !$('pnet').disabled");
const value = handler.indexOf("$('pclr') && !$('pclr').disabled");

assert.ok(net > 0, 'the Delete key clears the network of a selected ladder pin');
assert.ok(value > 0, 'the Delete key still clears the value of other pins');
assert.ok(net < value, 'the pin network is cleared before the pin value');
console.log('ladder pin Delete: ok');
