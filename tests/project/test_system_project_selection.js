'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PF = require('../../js/project-file.js');
const R = require('../../js/render/project.js');
const projectCommands = require('../../js/editor/commands/project.js');
const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'main.css'), 'utf8');

const sourceText = fs.readFileSync(path.join(__dirname, '..', '..', 'examples', 'project-61499.iec'), 'utf8');
const ast = PF.parse(sourceText);
const rendered = R.renderProject(ast).svg;

// DEVICE, RESOURCE and APPLICATION frames are structural wrappers without data-pid. Only their
// small title handles own selections; MAP groups remain independently clickable siblings.
assert.ok(rendered.includes('<g class="pj-device-wrap">'), 'device frame is a non-selectable wrapper');
assert.ok(rendered.includes('<rect class="pj-box pj-device pj-device-frame"'), 'device frame keeps its established appearance');
assert.ok(rendered.includes('<g class="pj pj-device-title" data-pid="dev|plc1"'), 'device name has its own handle');
assert.ok(rendered.includes('<g class="pj-device-resource-wrap">'), 'device resource frame is a non-selectable wrapper');
assert.ok(rendered.includes('<g class="pj pj-device-resource-title" data-pid="dres|plc1|res1"'), 'resource name has its own handle');
assert.ok(rendered.includes('<g class="pj-app-wrap"'), 'application frame is a non-selectable wrapper');
assert.ok(rendered.includes('<g class="pj pj-app-title" data-pid="app|line_control"'), 'application name has its own selectable handle');
assert.ok(rendered.includes('<g class="pj" data-pid="map|line_control|conveyor"'), 'mapped block stays independently selectable');
const appHandleAt = rendered.indexOf('<g class="pj pj-app-title" data-pid="app|line_control"');
const firstMapAt = rendered.indexOf('<g class="pj" data-pid="map|line_control|conveyor"');
assert.ok(appHandleAt >= 0 && rendered.indexOf('</g>', appHandleAt) < firstMapAt, 'the application title handle closes before its MAP rows');
assert.match(css, /\.pj-device-wrap,\s*svg\.pj-svg \.pj-device-resource-wrap \{\s*pointer-events: none;/, 'DEVICE and RESOURCE frames do not intercept pointer events');
assert.match(css, /\.pj-device-wrap > \.pj-device-title,\s*svg\.pj-svg \.pj-device-resource-wrap > \.pj,\s*svg\.pj-svg \.pj-app-wrap > \.pj \{\s*pointer-events: auto;/, 'title handles, application labels and MAP cards remain clickable');
assert.match(css, /svg\.pj-svg \.pj-app-wrap \{\s*pointer-events: none;/, 'application frames do not intercept clicks');

// Nested SYSTEM containers have deliberately generous insets so the DEVICE > RESOURCE >
// APPLICATION > MAP hierarchy reads as separated layers rather than tightly nested outlines.
function rects(className) {
  const re = new RegExp(`<rect class=\"${className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\" x=\"([^\"]+)\" y=\"([^\"]+)\" width=\"([^\"]+)\" height=\"([^\"]+)\"`, 'g');
  return [...rendered.matchAll(re)].map((m) => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }));
}
const devices = rects('pj-box pj-device pj-device-frame');
const resources = rects('pj-box pj-resblock');
const applications = [0, 1, 2, 3, 4, 5].flatMap((i) => rects(`pj-box pj-chip pj-app-${i}`));
const maps = rects('pj-box pj-fb');
assert.ok(devices.length && resources.length && applications.length && maps.length, 'all nested container levels render');
const plc1 = devices[0];
const plcResources = resources.filter((r) => r.x >= plc1.x && r.x + r.w <= plc1.x + plc1.w);
assert.ok(plcResources.length >= 2, 'plc1 has its nested resource frames');
assert.ok(plcResources[0].x - plc1.x >= 20 && plcResources[0].y - plc1.y >= 50, 'resource has generous horizontal and vertical clearance inside DEVICE');
assert.ok(plcResources[1].y - (plcResources[0].y + plcResources[0].h) >= 18, 'sibling resources have visible separation');
const firstResource = plcResources[0];
const firstApp = applications.find((a) => a.x >= firstResource.x && a.x + a.w <= firstResource.x + firstResource.w && a.y >= firstResource.y && a.y + a.h <= firstResource.y + firstResource.h);
assert.ok(firstApp, 'application frame is nested inside the first resource');
assert.ok(firstApp.x - firstResource.x >= 16 && firstApp.y - firstResource.y >= 34, 'application has clear spacing inside RESOURCE');
const firstMap = maps.find((m) => m.x >= firstApp.x && m.x + m.w <= firstApp.x + firstApp.w && m.y >= firstApp.y && m.y + m.h <= firstApp.y + firstApp.h);
assert.ok(firstMap, 'MAP row is nested inside the application frame');
assert.ok(firstMap.x - firstApp.x >= 16 && firstMap.y - firstApp.y >= 32, 'MAP rows have clear spacing inside APPLICATION');
const firstAppMaps = maps
  .filter((m) => m.x >= firstApp.x && m.x + m.w <= firstApp.x + firstApp.w && m.y >= firstApp.y && m.y + m.h <= firstApp.y + firstApp.h)
  .sort((a, b) => a.y - b.y);
assert.ok(firstAppMaps.length >= 2, 'the first application contains multiple mapped blocks');
assert.ok(firstAppMaps[1].y - (firstAppMaps[0].y + firstAppMaps[0].h) >= 6, 'consecutive MAP rows have a visible gap');
assert.ok(firstResource.y + firstResource.h - (firstApp.y + firstApp.h) >= 14, 'resource retains a visible bottom inset around its application');
assert.ok(plc1.y + plc1.h - (plcResources[1].y + plcResources[1].h) >= 20, 'DEVICE retains a visible bottom inset around its last resource');
const edgeDevice = devices[1];
const edgeApps = applications.filter((a) => a.x >= edgeDevice.x && a.x + a.w <= edgeDevice.x + edgeDevice.w).sort((a, b) => a.y - b.y);
assert.ok(edgeApps.length >= 2, 'edge1 resource contains more than one application');
assert.ok(edgeApps[1].y - (edgeApps[0].y + edgeApps[0].h) >= 14, 'sibling application groups have visible separation');

function classList(initial) {
  const values = new Set(initial || []);
  return {
    add(value) { values.add(value); },
    remove(value) { values.delete(value); },
    contains(value) { return values.has(value); },
  };
}
function control(value) {
  const handlers = {};
  return {
    value: value || '', disabled: false, placeholder: '', textContent: '', innerHTML: '', handlers,
    addEventListener(name, fn) { handlers[name] = fn; },
    appendChild() {}, focus() {},
  };
}
function drawnGroup(pid, parent) {
  return {
    parentElement: parent || null,
    classList: classList(['pj']),
    getAttribute(name) { return name === 'data-pid' ? pid : null; },
    scrollIntoView() {},
  };
}

const deviceWrap = { classList: classList(['pj-device-wrap']) };
const resourceWrap = { classList: classList(['pj-device-resource-wrap']) };
const appWrap = { classList: classList(['pj-app-wrap']) };
const deviceHandle = drawnGroup('dev|plc1', deviceWrap);
const resourceHandle = drawnGroup('dres|plc1|res1', resourceWrap);
const app = drawnGroup('app|line_control', appWrap);
const map = drawnGroup('map|line_control|conveyor', appWrap);
const allGroups = [deviceHandle, resourceHandle, app, map];
const drawn = Object.fromEntries(allGroups.map((g) => [g.getAttribute('data-pid'), g]));
const viewHandlers = {};
const view = {
  innerHTML: '',
  addEventListener(name, fn) { viewHandlers[name] = fn; },
  querySelector(selector) {
    const match = /data-pid="([^"]+)"/.exec(selector);
    return match ? drawn[match[1]] || null : null;
  },
  querySelectorAll(selector) {
    if (selector === '.pj.sel') return allGroups.filter((g) => g.classList.contains('sel'));
    if (selector === '.pj-resource-wrap.resource-selected') return [];
    if (selector === '.pj-device-wrap.device-selected') return deviceWrap.classList.contains('device-selected') ? [deviceWrap] : [];
    if (selector === '.pj-device-resource-wrap.device-resource-selected') return resourceWrap.classList.contains('device-resource-selected') ? [resourceWrap] : [];
    if (selector === '.pj-app-wrap.app-selected') return appWrap.classList.contains('app-selected') ? [appWrap] : [];
    return [];
  },
};

const els = {};
[
  'projKind', 'projArg', 'projArgs', 'projName', 'projAdd', 'projNewConfig', 'projNewSystem', 'projRn',
  'projRen', 'projVal', 'projSet', 'projMapTarget', 'projMap', 'projUnmap', 'projEarlier', 'projLater',
  'projHint', 'del', 'fmt',
].forEach((name) => { els[name] = control(); });
els.src = control(sourceText);
els.src.ownerDocument = { activeElement: null, createElement: () => ({ value: '', textContent: '' }) };
els.src.selectionStart = 0;
els.src.selectionEnd = 0;
let selectedLine = null;
const source = { lineAt: () => 1, select: (line) => { selectedLine = line; } };
const ed = {
  els: Object.assign({ view }, els),
  source,
  mode: { get: () => 'proj' },
  selection: { clearTextMarks() {} },
  vars: { render: () => false, stale() {} },
  projectContext: () => ({}),
  note() {}, info() {}, describeDiagnostic: () => '', update() {},
};
const api = projectCommands.install(ed);
api.update();
function click(group) {
  viewHandlers.click({ target: { closest: (selector) => selector === 'g[data-pid]' ? group : null } });
}

click(app);
assert.deepStrictEqual(api.selection(), ['app', 'line_control'], 'clicking line_control selects the application, not its DEVICE');
assert.strictEqual(selectedLine, 22, 'application selection moves the text caret to its declaration');
assert.ok(!deviceWrap.classList.contains('device-selected'), 'application selection does not outline the parent DEVICE');
assert.ok(appWrap.classList.contains('app-selected'), 'application title handle outlines its application frame');

click(map);
assert.deepStrictEqual(api.selection(), ['map', 'line_control', 'conveyor'], 'mapped function block remains independently selectable');
assert.strictEqual(selectedLine, 23, 'MAP selection moves the text caret to its own declaration');
assert.ok(!deviceWrap.classList.contains('device-selected'), 'MAP selection does not select the DEVICE');
assert.ok(!appWrap.classList.contains('app-selected'), 'MAP selection does not select its enclosing application frame');

click(resourceHandle);
assert.deepStrictEqual(api.selection(), ['dres', 'plc1', 'res1'], 'resource name handle selects only that resource');
assert.ok(resourceWrap.classList.contains('device-resource-selected'), 'selected resource handle outlines its resource frame');
assert.ok(!deviceWrap.classList.contains('device-selected'), 'resource selection does not outline the DEVICE');

click(deviceHandle);
assert.deepStrictEqual(api.selection(), ['dev', 'plc1'], 'DEVICE title handle selects the DEVICE');
assert.ok(deviceWrap.classList.contains('device-selected'), 'selected DEVICE handle outlines the DEVICE frame');
assert.ok(!resourceWrap.classList.contains('device-resource-selected'), 'selecting DEVICE clears the resource-frame highlight');
assert.ok(!appWrap.classList.contains('app-selected'), 'selecting DEVICE clears the application-frame highlight');

// A click on a frame/background has no nearest selectable group, so it clears rather than
// selecting the DEVICE/resource container.
viewHandlers.click({ target: { closest: () => null } });
assert.strictEqual(api.selection(), null, 'clicking a non-handle frame area does not select its container');
assert.ok(!deviceWrap.classList.contains('device-selected'), 'background click clears the DEVICE frame highlight');
assert.ok(!appWrap.classList.contains('app-selected'), 'background click clears the application frame highlight');

console.log('IEC 61499 project selection keeps DEVICE/resource/application frames non-selectable except through their name handles.');
