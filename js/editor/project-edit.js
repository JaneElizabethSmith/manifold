/*
 * Pure edits of a project.iec AST (see js/project-file.js). No DOM; the editor commands in
 * commands/project.js parse the text, call one of these, print the result and redraw.
 *
 * Selection paths name a drawn element. They are arrays, joined with "|" in the SVG's data-pid:
 *
 *   IEC 61131   ['config']  ['res', resource]  ['task', resource, task]  ['prog', resource, instance]  ['link', resource, instance]  ['glob', index]
 *   IEC 61499   ['sys']  ['dev', device]  ['dres', device, resource]  ['app', application]
 *               ['map', application, block]   (a function block instance mapped onto a resource)
 *
 * Every edit returns { error } (and changes nothing) or { path } (what to select afterwards).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../project-file.js'));
  else ((root.IEC = root.IEC || {}).projectEdit = factory(root.IEC.projectFile));
})(typeof self !== 'undefined' ? self : this, function (PF) {
  'use strict';

  const ok = (path) => ({ path: path || null });
  const err = (error) => ({ error });
  const isIdent = PF.isIdent;
  const nameError = (what, name) =>
    isIdent(name) ? null : `${what} must be a name of letters, digits and _ that does not start with a digit and is not a keyword`;

  // -------------------------------------------------------------- lookup

  const resourceOf = (ast, name) => (ast.resources || []).find((r) => r.name === name) || null;
  const deviceOf = (ast, name) => (ast.devices || []).find((d) => d.name === name) || null;
  const applicationOf = (ast, name) => (ast.applications || []).find((a) => a.name === name) || null;

  /** The node a path names, or null. */
  function resolve(ast, path) {
    if (!path || !ast) return null;
    const [k, a, b] = path;
    if (ast.model === 'configuration') {
      if (k === 'config') return ast;
      if (k === 'res') return resourceOf(ast, a);
      if (k === 'task') return ((resourceOf(ast, a) || { tasks: [] }).tasks.find((t) => t.name === b)) || null;
      if (k === 'prog') return ((resourceOf(ast, a) || { programs: [] }).programs.find((p) => p.name === b)) || null;
      // The connector between a task and the program instance that runs in it.
      if (k === 'link') return ((resourceOf(ast, a) || { programs: [] }).programs.find((p) => p.name === b && p.task)) || null;
      if (k === 'glob') return ast.globals[Number(a)] || null;
      return null;
    }
    if (k === 'sys') return ast;
    if (k === 'dev') return deviceOf(ast, a);
    if (k === 'dres') return ((deviceOf(ast, a) || { resources: [] }).resources.find((r) => r.name === b)) || null;
    if (k === 'app') return applicationOf(ast, a);
    if (k === 'map') return ((applicationOf(ast, a) || { maps: [] }).maps.find((m) => m.block === b)) || null;
    return null;
  }

  /** The path of the innermost drawn element that contains source line `line`, or null. */
  function pathAtLine(ast, line) {
    if (!ast || !line) return null;
    const within = (n) => n && line >= n.line && line <= (n.endLine || n.line);
    // The model name is drawn as the title of the outermost frame. Treat its source line
    // as a selectable element too, so clicking either title selects that exact line.
    if (line === ast.line) return [ast.model === 'configuration' ? 'config' : 'sys'];
    if (ast.model === 'configuration') {
      for (let i = 0; i < ast.globals.length; i++) if (within(ast.globals[i])) return ['glob', String(i)];
      for (const r of ast.resources) {
        if (!within(r)) continue;
        for (const t of r.tasks) if (within(t)) return ['task', r.name, t.name];
        for (const p of r.programs) if (within(p)) return ['prog', r.name, p.name];
        return ['res', r.name];
      }
      return null;
    }
    for (const d of ast.devices) {
      if (!within(d)) continue;
      for (const r of d.resources) if (within(r)) return ['dres', d.name, r.name];
      return ['dev', d.name];
    }
    for (const a of ast.applications) {
      if (!within(a)) continue;
      for (const m of a.maps) if (within(m)) return ['map', a.name, m.block];
      return ['app', a.name];
    }
    return null;
  }

  // ------------------------------------------------------------- params

  /** "interval := T#10ms, priority := 1" -> { params } or { error }. */
  function parseParams(text) {
    const parts = String(text || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return err('give at least one task parameter, for example interval := T#10ms, priority := 1');
    const params = [];
    for (const part of parts) {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:?=\s*([A-Za-z0-9_#.]+)$/.exec(part);
      if (!m) return err(`"${part}" is not a parameter; write name := value`);
      params.push({ name: m[1], value: m[2], line: 0 });
    }
    return { params };
  }

  const paramsText = (task) => task.params.map((p) => `${p.name} := ${p.value}`).join(', ');

  // --------------------------------------------------------------- add

  function addResource(ast, name, target) {
    if (ast.model !== 'configuration') return err('resources of a configuration need an IEC 61131 file');
    const bad = nameError('the resource name', name) || nameError('the target', target);
    if (bad) return err(bad);
    if (resourceOf(ast, name)) return err(`the resource ${name} already exists`);
    ast.resources.push({ name, target, tasks: [], programs: [], line: 0, comments: [], endComments: [] });
    return ok(['res', name]);
  }

  function addTask(ast, resName, name, paramsInput) {
    const res = resourceOf(ast, resName);
    if (!res) return err('select a resource first');
    const bad = nameError('the task name', name);
    if (bad) return err(bad);
    if (res.tasks.some((t) => t.name === name) || res.programs.some((p) => p.name === name))
      return err(`${name} is already used in resource ${resName}`);
    const parsed = parseParams(paramsInput || 'interval := T#100ms, priority := 1');
    if (parsed.error) return parsed;
    res.tasks.push({ name, params: parsed.params, line: 0, comments: [] });
    return ok(['task', resName, name]);
  }

  function addProgram(ast, resName, name, program, taskName) {
    const res = resourceOf(ast, resName);
    if (!res) return err('select a resource first');
    const bad = nameError('the instance name', name) || nameError('the program name', program);
    if (bad) return err(bad);
    if (res.tasks.some((t) => t.name === name) || res.programs.some((p) => p.name === name))
      return err(`${name} is already used in resource ${resName}`);
    if (taskName && !res.tasks.some((t) => t.name === taskName)) return err(`resource ${resName} has no task ${taskName}`);
    res.programs.push({ name, task: taskName || null, program, line: 0, comments: [] });
    return ok(['prog', resName, name]);
  }

  function addDevice(ast, name, target) {
    if (ast.model !== 'system') return err('devices need an IEC 61499 file');
    const bad = nameError('the device name', name) || nameError('the target', target);
    if (bad) return err(bad);
    if (deviceOf(ast, name)) return err(`the device ${name} already exists`);
    ast.devices.push({ name, target, resources: [], line: 0, comments: [], endComments: [] });
    return ok(['dev', name]);
  }

  function addDeviceResource(ast, deviceName, name) {
    const dev = deviceOf(ast, deviceName);
    if (!dev) return err('select a device first');
    const bad = nameError('the resource name', name);
    if (bad) return err(bad);
    if (dev.resources.some((r) => r.name === name)) return err(`device ${deviceName} already has a resource ${name}`);
    dev.resources.push({ name, line: 0, comments: [] });
    return ok(['dres', deviceName, name]);
  }

  function addApplication(ast, name) {
    if (ast.model !== 'system') return err('applications need an IEC 61499 file');
    const bad = nameError('the application name', name);
    if (bad) return err(bad);
    if (applicationOf(ast, name)) return err(`the application ${name} already exists`);
    ast.applications.push({ name, maps: [], line: 0, comments: [], endComments: [] });
    return ok(['app', name]);
  }

  // ----------------------------------------------------------- mapping

  /** Runs a program instance in a task (or in the background when `taskName` is empty). */
  function mapProgram(ast, resName, instance, taskName) {
    const res = resourceOf(ast, resName);
    const prog = res && res.programs.find((p) => p.name === instance);
    if (!prog) return err('select a program instance first');
    if (taskName && !res.tasks.some((t) => t.name === taskName)) return err(`resource ${resName} has no task ${taskName}`);
    prog.task = taskName || null;
    return ok(['prog', resName, instance]);
  }

  /**
   * Maps a function block instance of an application onto a resource of a device. A block that
   * is already mapped in that application is moved to the new resource.
   */
  function mapBlock(ast, app, block, device, resource) {
    const a = applicationOf(ast, app);
    if (!a) return err(`there is no application ${app}`);
    const bad = nameError('the function block instance', block);
    if (bad) return err(bad);
    const dev = deviceOf(ast, device);
    if (!dev || !dev.resources.some((r) => r.name === resource)) return err(`there is no resource ${device}.${resource}`);
    const old = a.maps.find((m) => m.block === block);
    if (old) {
      if (old.device === device && old.resource === resource) return err(`${block} is already mapped to ${device}.${resource}`);
      old.device = device;
      old.resource = resource;
    } else a.maps.push({ block, device, resource, line: 0, comments: [] });
    return ok(['map', app, block]);
  }

  function unmapBlock(ast, app, block) {
    const a = applicationOf(ast, app);
    const i = a ? a.maps.findIndex((m) => m.block === block) : -1;
    if (i < 0) return err(`${block} is not mapped in ${app}`);
    a.maps.splice(i, 1);
    return ok(['app', app]);
  }

  // ------------------------------------------------------------ rename

  function rename(ast, path, name) {
    const bad = nameError('the new name', name);
    if (bad) return err(bad);
    const node = resolve(ast, path);
    if (!node) return err('nothing is selected');
    const [k, a, b] = path;
    if (node.name === name || (k === 'dres' && b === name) || (k === 'map' && b === name)) return ok(path);
    if (k === 'res') {
      if (resourceOf(ast, name)) return err(`the resource ${name} already exists`);
      node.name = name;
      return ok(['res', name]);
    }
    if (k === 'task' || k === 'prog') {
      const res = resourceOf(ast, a);
      if (res.tasks.some((t) => t.name === name) || res.programs.some((p) => p.name === name))
        return err(`${name} is already used in resource ${a}`);
      if (k === 'task') res.programs.forEach((p) => p.task === node.name && (p.task = name));
      node.name = name;
      return ok([k, a, name]);
    }
    if (k === 'dev') {
      if (deviceOf(ast, name)) return err(`the device ${name} already exists`);
      ast.applications.forEach((x) => x.maps.forEach((m) => m.device === node.name && (m.device = name)));
      node.name = name;
      return ok(['dev', name]);
    }
    if (k === 'dres') {
      const dev = deviceOf(ast, a);
      if (dev.resources.some((r) => r.name === name)) return err(`device ${a} already has a resource ${name}`);
      ast.applications.forEach((x) => x.maps.forEach((m) => m.device === a && m.resource === b && (m.resource = name)));
      node.name = name;
      return ok(['dres', a, name]);
    }
    if (k === 'app') {
      if (applicationOf(ast, name)) return err(`the application ${name} already exists`);
      node.name = name;
      return ok(['app', name]);
    }
    if (k === 'map') {
      const app = applicationOf(ast, a);
      if (app.maps.some((m) => m.block === name)) return err(`${name} is already mapped in ${a}`);
      node.block = name;
      return ok(['map', a, name]);
    }
    return err('this element has no name to change');
  }

  // ------------------------------------------------------------- value

  /** Changes the second field of an element: target, task parameters, program file, block. */
  function setValue(ast, path, text) {
    const node = resolve(ast, path);
    if (!node) return err('nothing is selected');
    const value = String(text || '').trim();
    const k = path[0];
    if (k === 'res') {
      const bad = nameError('the target', value);
      if (bad) return err(bad);
      node.target = value;
    } else if (k === 'task') {
      const parsed = parseParams(value);
      if (parsed.error) return parsed;
      node.params = parsed.params;
    } else if (k === 'prog') {
      const bad = nameError('the program name', value);
      if (bad) return err(bad);
      node.program = value;
    } else if (k === 'dev') {
      const bad = nameError('the target', value);
      if (bad) return err(bad);
      node.target = value;
    } else return err('this element has no value to change');
    return ok(path);
  }

  /**
   * Sets one task parameter (`interval`, `priority`, `core`, `watchdog_time`, `single`, `type`, ...).
   * An empty value removes the parameter. Returns the task path.
   */
  function setTaskParam(ast, resName, taskName, param, value) {
    const res = resourceOf(ast, resName);
    const task = res && res.tasks.find((t) => t.name === taskName);
    if (!task) return err('select a task first');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(param || ''))) return err('unknown task parameter');
    const clean = String(value == null ? '' : value).trim();
    const at = task.params.findIndex((p) => p.name === param);
    if (!clean) {
      if (at >= 0) task.params.splice(at, 1);
      return ok(['task', resName, taskName]);
    }
    if (!/^[A-Za-z0-9_#.]+$/.test(clean)) return err(`"${clean}" is not a valid value`);
    if (at >= 0) task.params[at].value = clean;
    else task.params.push({ name: param, value: clean, line: 0 });
    return ok(['task', resName, taskName]);
  }

  // ------------------------------------------------------------ remove

  function remove(ast, path) {
    const node = resolve(ast, path);
    if (!node) return err('nothing is selected');
    const [k, a, b] = path;
    const drop = (list, item) => list.splice(list.indexOf(item), 1);
    if (k === 'link') {
      node.task = null; // the program stays, as a background program
      return ok(['prog', a, b]);
    }
    if (k === 'res') drop(ast.resources, node);
    else if (k === 'task') {
      const res = resourceOf(ast, a);
      res.programs.forEach((p) => p.task === b && (p.task = null)); // the programs stay, in the background
      drop(res.tasks, node);
    } else if (k === 'prog') drop(resourceOf(ast, a).programs, node);
    else if (k === 'glob') drop(ast.globals, node);
    else if (k === 'dev') {
      ast.applications.forEach((x) => (x.maps = x.maps.filter((m) => m.device !== a)));
      drop(ast.devices, node);
    } else if (k === 'dres') {
      ast.applications.forEach((x) => (x.maps = x.maps.filter((m) => !(m.device === a && m.resource === b))));
      drop(deviceOf(ast, a).resources, node);
    } else if (k === 'app') drop(ast.applications, node);
    else if (k === 'map') drop(applicationOf(ast, a).maps, node);
    return ok(null);
  }

  // -------------------------------------------------------------- move

  function swap(list, i, j) {
    const t = list[i];
    list[i] = list[j];
    list[j] = t;
  }

  /** Moves an element one place earlier (-1) or later (1) among its siblings. */
  function move(ast, path, delta) {
    const node = resolve(ast, path);
    if (!node) return err('nothing is selected');
    const [k, a] = path;
    let list;
    if (k === 'res') list = ast.resources;
    else if (k === 'task') list = resourceOf(ast, a).tasks;
    else if (k === 'prog') list = resourceOf(ast, a).programs;
    else if (k === 'dev') list = ast.devices;
    else if (k === 'dres') list = deviceOf(ast, a).resources;
    else if (k === 'app') list = ast.applications;
    else if (k === 'map') list = applicationOf(ast, a).maps;
    else return err('this element has no order');
    let i = list.indexOf(node);
    let j = i + delta;
    if (k === 'prog') {
      // Only programs of the same task trade places; the others are drawn elsewhere.
      while (list[j] && list[j].task !== node.task) j += delta;
    }
    if (j < 0 || j >= list.length) return err(delta < 0 ? 'it is already the first one' : 'it is already the last one');
    swap(list, i, j);
    return ok(path);
  }

  /**
   * Moves every MAP of an application onto another resource of a device: the whole application
   * (all its mapped function block instances) runs on that resource. Used by dragging an
   * application onto a resource in the IEC 61499 system view.
   */
  function moveApplication(ast, app, device, resource) {
    const a = applicationOf(ast, app);
    if (!a) return err(`there is no application ${app}`);
    const dev = deviceOf(ast, device);
    if (!dev || !dev.resources.some((r) => r.name === resource)) return err(`there is no resource ${device}.${resource}`);
    if (!a.maps.length) return err(`${app} has nothing mapped to move`);
    a.maps.forEach((m) => {
      m.device = device;
      m.resource = resource;
    });
    return ok(['app', app]);
  }

  /** Moves a RESOURCE from one DEVICE to another, together with the MAPs that point at it. */
  function moveDeviceResource(ast, fromDevice, name, toDevice) {
    const from = deviceOf(ast, fromDevice);
    const to = deviceOf(ast, toDevice);
    if (!from || !to) return err('no such device');
    if (from === to) return err('the resource is already in that device');
    if (to.resources.some((r) => r.name === name)) return err(`device ${toDevice} already has a resource ${name}`);
    const i = from.resources.findIndex((r) => r.name === name);
    if (i < 0) return err(`device ${fromDevice} has no resource ${name}`);
    const [res] = from.resources.splice(i, 1);
    to.resources.push(res);
    ast.applications.forEach((a) =>
      a.maps.forEach((m) => {
        if (m.device === fromDevice && m.resource === name) m.device = toDevice;
      }),
    );
    return ok(['dres', toDevice, name]);
  }

  return {
    resolve, pathAtLine, parseParams, paramsText,
    addResource, addTask, addProgram, addDevice, addDeviceResource, addApplication,
    mapProgram, mapBlock, unmapBlock, moveApplication, moveDeviceResource, setTaskParam,
    rename, setValue, remove, move,
  };
});
