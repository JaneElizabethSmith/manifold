const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PF = require(path.join(ROOT, 'js/project-file.js'));
const rp = require(path.join(ROOT, 'js/render/project.js'));

const svg = rp.renderProject(PF.parse(fs.readFileSync(path.join(ROOT, 'examples/project-61499.iec'), 'utf8')), {}).svg;

// A DEVICE is titled like a 61131 RESOURCE: an eyebrow, the name, and a green target pill.
assert(/class="pj-eyebrow"[^>]*>DEVICE</.test(svg), 'the DEVICE eyebrow is drawn');
assert(/<text class="pj-resource-name pj-device-title-text"[^>]*data-pj-field="name">plc1<\/text>/.test(svg), 'the device name is a name handle');
assert(/<rect class="pj-target-badge"[^>]*\/>/.test(svg), 'a target pill is drawn');
assert(/<text class="pj-target-text"[^>]*data-pj-field="value">plc_cpu<\/text>/.test(svg), 'the pill shows the target as a value handle');
// The old "DEVICE plc1 ON plc_cpu" title is gone (the ON only survives in the tooltip).
const visible = svg.replace(/<title>[\s\S]*?<\/title>/g, '');
assert(!/ ON /.test(visible), 'no "ON" in the visible text');

// Resources and applications use the same "grey description, white name" style.
assert(/class="pj-eyebrow"[^>]*>RESOURCE</.test(svg), 'a device RESOURCE has its eyebrow');
assert(/<text class="pj-resource-name pj-device-resource-title-text"[^>]*data-pj-field="name">res1<\/text>/.test(svg), 'the resource name is a white name handle');
assert(/class="pj-eyebrow"[^>]*>APPLICATION</.test(svg), 'an application has its eyebrow');
assert(/<text class="pj-resource-name pj-app-title-text"[^>]*data-pj-field="name">/.test(svg), 'the application name is a white name handle');

console.log('device header: ok');
