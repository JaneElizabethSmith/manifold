/*
 * project.iec: parser, printer and validator. One file, two models (see specification/project_iec.ebnf):
 *
 *   CONFIGURATION ... END_CONFIGURATION;   IEC 61131-3: resources, tasks, program instances
 *   SYSTEM        ... END_SYSTEM;          IEC 61499:   devices with resources, applications with MAP
 *
 *   text --parse--> AST --print--> canonical text        validate(ast, ctx) -> diagnostics
 *
 * The first keyword of the file decides the model. Comments (// and (* *)) are kept: each one
 * belongs to the node that follows it, and the printer writes it back on its own line above that
 * node. VAR_GLOBAL blocks retain canonical body lines plus their raw body slice; the shared
 * variable table adapts that slice through the IEC program parser when a CONFIGURATION is open.
 *
 * AST (every node has `line`; blocks also `endLine`; `comments` is [{ kind, text }]):
 *
 *   { type: 'ProjectFile', model: 'configuration', name, globals: [{ kind, body: [string], bodySource }],
 *     resources: [{ name, target, tasks: [{ name, params: [{ name, value, line }] }],
 *                   programs: [{ name, task | null, program }] }] }
 *
 *   { type: 'ProjectFile', model: 'system', name,
 *     devices: [{ name, target, resources: [{ name }] }],
 *     applications: [{ name, maps: [{ block, device, resource }] }] }
 *
 * `block` of a MAP is the name of a function block instance of the application. Devices that run
 * parts of the same application are connected through it; there is no keyword for that.
 *
 * Pure: no DOM, works in node and in the browser (global IEC.projectFile).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).projectFile = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class ParseError extends Error {
    constructor(message, line, col) {
      super('line ' + line + ':' + col + ': ' + message);
      this.name = 'ParseError';
      this.line = line;
      this.col = col;
    }
  }

  const KEYWORDS = [
    'CONFIGURATION', 'END_CONFIGURATION', 'RESOURCE', 'END_RESOURCE', 'ON', 'TASK', 'PROGRAM', 'WITH',
    'VAR_GLOBAL', 'RETAIN', 'PERSISTENT', 'END_VAR',
    'SYSTEM', 'END_SYSTEM', 'DEVICE', 'END_DEVICE', 'APPLICATION', 'END_APPLICATION', 'MAP', 'TO',
  ];
  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const TASK_PARAMS = ['interval', 'single', 'priority', 'watchdog_time', 'watchdog_sensitivity', 'core', 'type'];
  const isIdent = (s) => IDENT.test(String(s)) && KEYWORDS.indexOf(String(s)) < 0;

  // ---------------------------------------------------------------- tokens

  function tokenize(src) {
    const toks = [];
    let pending = [];
    let i = 0;
    let line = 1;
    let col = 1;
    const push = (t, v, start, end, l, c) => {
      toks.push({ t, v, line: l, col: c, start, end, comments: pending });
      pending = [];
    };
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\n') {
        line++;
        col = 1;
        i++;
        continue;
      }
      if (/\s/.test(ch)) {
        i++;
        col++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        let j = i + 2;
        while (j < src.length && src[j] !== '\n') j++;
        pending.push({ kind: 'line', text: src.slice(i + 2, j).replace(/^ /, '').replace(/\s+$/, '') });
        col += j - i;
        i = j;
        continue;
      }
      if (ch === '(' && src[i + 1] === '*') {
        const close = src.indexOf('*)', i + 2);
        if (close < 0) throw new ParseError('unterminated block comment', line, col);
        const body = src.slice(i + 2, close);
        if (body.indexOf('(*') >= 0) throw new ParseError('nested block comments are not supported', line, col);
        pending.push({ kind: 'block', text: body.trim() });
        const lines = src.slice(i, close + 2).split('\n');
        if (lines.length > 1) {
          line += lines.length - 1;
          col = lines[lines.length - 1].length + 1;
        } else col += close + 2 - i;
        i = close + 2;
        continue;
      }
      if (ch === ':' && src[i + 1] === '=') {
        push('punct', ':=', i, i + 2, line, col);
        i += 2;
        col += 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== ch && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
        if (src[j] !== ch) throw new ParseError('unterminated string literal', line, col);
        push('string', src.slice(i, j + 1), i, j + 1, line, col);
        col += j + 1 - i;
        i = j + 1;
        continue;
      }
      if (/[A-Za-z0-9_#.%]/.test(ch)) {
        let j = i + 1;
        while (j < src.length && /[A-Za-z0-9_#.%]/.test(src[j])) j++;
        push('word', src.slice(i, j), i, j, line, col);
        col += j - i;
        i = j;
        continue;
      }
      push('punct', ch, i, i + 1, line, col);
      i++;
      col++;
    }
    toks.push({ t: 'eof', v: '', line, col, start: src.length, end: src.length, comments: pending });
    return toks;
  }

  // ---------------------------------------------------------------- parser

  function parse(src) {
    src = String(src == null ? '' : src);
    const toks = tokenize(src);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const fail = (msg, tok) => {
      const t = tok || peek();
      throw new ParseError(msg, t.line, t.col);
    };
    const describe = (t) => (t.t === 'eof' ? 'end of file' : `"${t.v}"`);
    const isWord = (v) => peek().t === 'word' && peek().v === v;
    const word = (v) => {
      if (!isWord(v)) fail(`expected ${v}, found ${describe(peek())}`);
      return next();
    };
    const punct = (v) => {
      if (peek().t !== 'punct' || peek().v !== v) fail(`expected "${v}", found ${describe(peek())}`);
      return next();
    };
    const ident = (what) => {
      const t = peek();
      if (t.t !== 'word' || !IDENT.test(t.v)) fail(`expected ${what || 'a name'}, found ${describe(t)}`);
      if (KEYWORDS.indexOf(t.v) >= 0) fail(`${t.v} is a keyword and cannot be used as ${what || 'a name'}`);
      return next().v;
    };
    const semi = () => punct(';');

    if (peek().t === 'eof' && !peek().comments.length) throw new ParseError('the file is empty; start with CONFIGURATION or SYSTEM', 1, 1);
    const first = peek();
    if (first.t !== 'word' || (first.v !== 'CONFIGURATION' && first.v !== 'SYSTEM'))
      fail('a project file starts with CONFIGURATION (IEC 61131-3) or SYSTEM (IEC 61499)');

    const head = next();
    const base = { type: 'ProjectFile', line: head.line, comments: head.comments };

    function globalBlock() {
      const t = next(); // VAR_GLOBAL
      let kind = '';
      let last = t;
      if (isWord('RETAIN') || isWord('PERSISTENT')) {
        last = next();
        kind = last.v;
      }
      const bodyStart = last.end;
      while (peek().t !== 'eof' && !isWord('END_VAR')) next();
      if (peek().t === 'eof') fail('VAR_GLOBAL is not closed: expected END_VAR');
      const endTok = next();
      semi();
      const bodySource = src.slice(bodyStart, endTok.start);
      const body = bodySource
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      return { kind, body, bodySource, line: t.line, endLine: endTok.line, comments: t.comments };
    }

    function parseConfiguration() {
      const node = Object.assign(base, {
        model: 'configuration',
        name: ident('the configuration name'),
        globals: [],
        resources: [],
        endComments: [],
      });
      for (;;) {
        if (isWord('END_CONFIGURATION')) break;
        if (isWord('VAR_GLOBAL')) node.globals.push(globalBlock());
        else if (isWord('RESOURCE')) node.resources.push(resource());
        else if (peek().t === 'eof') fail('CONFIGURATION is not closed: expected END_CONFIGURATION');
        else fail(`expected VAR_GLOBAL, RESOURCE or END_CONFIGURATION, found ${describe(peek())}`);
      }
      const end = next();
      node.endComments = end.comments;
      node.endLine = end.line;
      semi();
      return node;
    }

    function resource() {
      const t = next(); // RESOURCE
      const res = { name: ident('the resource name'), target: null, tasks: [], programs: [], line: t.line, comments: t.comments, endComments: [] };
      word('ON');
      res.target = ident('the target name');
      for (;;) {
        if (isWord('END_RESOURCE')) break;
        if (isWord('TASK')) res.tasks.push(task());
        else if (isWord('PROGRAM')) res.programs.push(programInstance());
        else if (peek().t === 'eof') fail('RESOURCE is not closed: expected END_RESOURCE');
        else fail(`expected TASK, PROGRAM or END_RESOURCE, found ${describe(peek())}`);
      }
      const end = next();
      res.endComments = end.comments;
      res.endLine = end.line;
      semi();
      return res;
    }

    function task() {
      const t = next(); // TASK
      const node = { name: ident('the task name'), params: [], line: t.line, comments: t.comments };
      punct('(');
      for (;;) {
        const pt = peek();
        if (pt.t !== 'word' || !IDENT.test(pt.v)) fail(`expected a parameter name, found ${describe(pt)}`);
        next();
        punct(':=');
        const v = peek();
        if (v.t !== 'word') fail(`expected a value for ${pt.v}, found ${describe(v)}`);
        next();
        node.params.push({ name: pt.v, value: v.v, line: pt.line });
        if (peek().t === 'punct' && peek().v === ',') {
          next();
          continue;
        }
        break;
      }
      punct(')');
      semi();
      return node;
    }

    function programInstance() {
      const t = next(); // PROGRAM
      const node = { name: ident('the program instance name'), task: null, program: null, line: t.line, comments: t.comments };
      if (isWord('WITH')) {
        next();
        node.task = ident('the task name');
      }
      punct(':');
      node.program = ident('the program name');
      semi();
      return node;
    }

    function parseSystem() {
      const node = Object.assign(base, {
        model: 'system',
        name: ident('the system name'),
        devices: [],
        applications: [],
        endComments: [],
      });
      for (;;) {
        if (isWord('END_SYSTEM')) break;
        if (isWord('DEVICE')) node.devices.push(device());
        else if (isWord('APPLICATION')) node.applications.push(application());
        else if (peek().t === 'eof') fail('SYSTEM is not closed: expected END_SYSTEM');
        else fail(`expected DEVICE, APPLICATION or END_SYSTEM, found ${describe(peek())}`);
      }
      const end = next();
      node.endComments = end.comments;
      node.endLine = end.line;
      semi();
      return node;
    }

    function application() {
      const t = next(); // APPLICATION
      const app = { name: ident('the application name'), maps: [], line: t.line, comments: t.comments, endComments: [] };
      for (;;) {
        if (isWord('END_APPLICATION')) break;
        if (isWord('MAP')) {
          const m = next();
          const block = ident('the function block instance');
          word('TO');
          const target = peek();
          if (target.t !== 'word') fail(`expected device.resource, found ${describe(target)}`);
          next();
          const parts = target.v.split('.');
          if (parts.length !== 2 || !IDENT.test(parts[0]) || !IDENT.test(parts[1]))
            fail(`expected device.resource, found "${target.v}"`, target);
          semi();
          app.maps.push({ block, device: parts[0], resource: parts[1], line: m.line, comments: m.comments });
        } else if (peek().t === 'eof') fail('APPLICATION is not closed: expected END_APPLICATION');
        else fail(`expected MAP or END_APPLICATION, found ${describe(peek())}`);
      }
      const end = next();
      app.endComments = end.comments;
      app.endLine = end.line;
      semi();
      return app;
    }

    function device() {
      const t = next(); // DEVICE
      const dev = { name: ident('the device name'), target: null, resources: [], line: t.line, comments: t.comments, endComments: [] };
      word('ON');
      dev.target = ident('the target name');
      for (;;) {
        if (isWord('END_DEVICE')) break;
        if (isWord('RESOURCE')) {
          const rt = next();
          dev.resources.push({ name: ident('the resource name'), line: rt.line, comments: rt.comments });
          semi();
        } else if (peek().t === 'eof') fail('DEVICE is not closed: expected END_DEVICE');
        else fail(`expected RESOURCE or END_DEVICE, found ${describe(peek())}`);
      }
      const end = next();
      dev.endComments = end.comments;
      dev.endLine = end.line;
      semi();
      return dev;
    }

    const ast = head.v === 'CONFIGURATION' ? parseConfiguration() : parseSystem();
    if (peek().t !== 'eof') fail(`unexpected ${describe(peek())} after ${head.v === 'SYSTEM' ? 'END_SYSTEM' : 'END_CONFIGURATION'};`);
    ast.trailingComments = peek().comments;
    return ast;
  }

  // ---------------------------------------------------------------- printer

  function print(ast) {
    const out = [];
    const comments = (list, ind) =>
      (list || []).forEach((c) => {
        if (c.kind === 'line') out.push(ind + ('// ' + c.text).replace(/\s+$/, ''));
        else out.push(ind + '(* ' + c.text + ' *)');
      });
    const taskText = (t) => `TASK ${t.name} (${t.params.map((p) => `${p.name} := ${p.value}`).join(', ')});`;

    comments(ast.comments, '');
    if (ast.model === 'configuration') {
      out.push(`CONFIGURATION ${ast.name}`);
      ast.globals.forEach((g) => {
        comments(g.comments, '\t');
        out.push('\tVAR_GLOBAL' + (g.kind ? ' ' + g.kind : '') + (g.headerTrailing ? ' //' + String(g.headerTrailing) : ''));
        g.body.forEach((l) => out.push('\t\t' + l));
        out.push('\tEND_VAR;');
        out.push('');
      });
      ast.resources.forEach((r, i) => {
        comments(r.comments, '\t');
        out.push(`\tRESOURCE ${r.name} ON ${r.target}`);
        r.tasks.forEach((t) => {
          comments(t.comments, '\t\t');
          out.push('\t\t' + taskText(t));
        });
        if (r.tasks.length && r.programs.length) out.push('');
        r.programs.forEach((p) => {
          comments(p.comments, '\t\t');
          out.push(`\t\tPROGRAM ${p.name}${p.task ? ' WITH ' + p.task : ''} : ${p.program};`);
        });
        comments(r.endComments, '\t\t');
        out.push('\tEND_RESOURCE;');
        if (i < ast.resources.length - 1) out.push('');
      });
      comments(ast.endComments, '\t');
      out.push('END_CONFIGURATION;');
    } else {
      out.push(`SYSTEM ${ast.name}`);
      ast.devices.forEach((d, i) => {
        comments(d.comments, '\t');
        out.push(`\tDEVICE ${d.name} ON ${d.target}`);
        d.resources.forEach((r) => {
          comments(r.comments, '\t\t');
          out.push(`\t\tRESOURCE ${r.name};`);
        });
        comments(d.endComments, '\t\t');
        out.push('\tEND_DEVICE;');
        if (i < ast.devices.length - 1 || ast.applications.length) out.push('');
      });
      ast.applications.forEach((a, i) => {
        comments(a.comments, '\t');
        out.push(`\tAPPLICATION ${a.name}`);
        a.maps.forEach((m) => {
          comments(m.comments, '\t\t');
          out.push(`\t\tMAP ${m.block} TO ${m.device}.${m.resource};`);
        });
        comments(a.endComments, '\t\t');
        out.push('\tEND_APPLICATION;');
        if (i < ast.applications.length - 1) out.push('');
      });
      comments(ast.endComments, '\t');
      out.push('END_SYSTEM;');
    }
    comments(ast.trailingComments, '');
    return out.join('\n') + '\n';
  }

  // ------------------------------------------------------------ validation

  const UNIT_MS = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1, us: 0.001, ns: 0.000001 };

  /** A TIME literal (T#10ms, T#1m30s) in milliseconds, or null when it is not one. */
  function timeMs(text) {
    const m = /^(?:T|TIME)#(.+)$/i.exec(String(text));
    if (!m) return null;
    const re = /(\d+(?:\.\d+)?)(ms|us|ns|d|h|m|s)/gy;
    let total = 0;
    let used = 0;
    let part;
    while ((part = re.exec(m[1]))) {
      total += parseFloat(part[1]) * UNIT_MS[part[2]];
      used = re.lastIndex;
    }
    return used === m[1].length && used > 0 ? total : null;
  }

  /**
   * Checks the semantic rules of the file (specification/project_iec.ebnf). Returns
   * [{ severity: 'error' | 'warning', code, message, line }] in source order. A diagnostic with
   * `global: true` is about the folder, not about an element (the drawing does not mark it).
   * ctx (all optional): { programs: [names of the runnable files], blocks: [names of the .hd blocks] }.
   * Without ctx.programs the existence of the program files is not checked.
   */
  function validate(ast, ctx) {
    ctx = ctx || {};
    const out = [];
    const add = (severity, code, message, line, extra) => out.push(Object.assign({ severity, code, message, line: line || 1 }, extra));
    const dup = (seen, name, what, line) => {
      if (seen.has(name)) add('error', 'DUPLICATE_NAME', `${what} ${name} is declared twice`, line);
      seen.add(name);
    };

    if (ast.model === 'configuration') validateConfiguration(ast, ctx, add, dup);
    else validateSystem(ast, ctx, add, dup);
    return out.sort((a, b) => a.line - b.line);
  }

  function validateConfiguration(ast, ctx, add, dup) {
    if (!ast.resources.length) add('error', 'NO_RESOURCE', 'a CONFIGURATION needs at least one RESOURCE', ast.line);
    if (ast.resources.length > 1)
      add('warning', 'MULTIPLE_RESOURCES', 'the runtime runs exactly one RESOURCE for now; the others are not started', ast.resources[1].line);
    const resNames = new Set();
    const instanced = new Map(); // program -> first instance line
    ast.resources.forEach((res) => {
      dup(resNames, res.name, 'the resource', res.line);
      const names = new Set();
      const taskNames = new Set(res.tasks.map((t) => t.name));
      res.tasks.forEach((t) => {
        dup(names, t.name, 'the task', t.line);
        validateTask(t, add);
      });
      res.programs.forEach((p) => {
        dup(names, p.name, 'the program instance', p.line);
        if (p.task && !taskNames.has(p.task))
          add('error', 'UNKNOWN_TASK', `${p.name} runs in task ${p.task}, which is not declared in resource ${res.name}`, p.line);
        if (instanced.has(p.program))
          add('error', 'DUPLICATE_PROGRAM_INSTANCE', `program ${p.program} already has an instance (line ${instanced.get(p.program)}); all variables are global, so a second instance would drive the same outputs`, p.line);
        else instanced.set(p.program, p.line);
        if (ctx.programs && ctx.programs.indexOf(p.program) < 0)
          add('error', 'UNKNOWN_PROGRAM', `there is no runnable file for program ${p.program}`, p.line);
      });
      // A freewheeling task is always due: it starves everything with a higher priority number.
      res.tasks.forEach((t) => {
        const type = t.params.find((p) => p.name === 'type');
        if (!type || type.value !== 'freewheeling') return;
        const prio = Number((t.params.find((p) => p.name === 'priority') || {}).value);
        const starved = res.tasks.some((o) => o !== t && Number((o.params.find((p) => p.name === 'priority') || {}).value) > prio);
        if (starved || res.programs.some((p) => !p.task))
          add('warning', 'FREEWHEELING_STARVES', `freewheeling task ${t.name} is always due and starves every task and background program of a higher priority number`, t.line);
      });
    });
    if (ctx.programs) {
      // One summary, not one warning per file: with a big folder open most files are not in this
      // configuration. It is about the folder, not about a line, so the drawing does not mark it.
      const unused = ctx.programs.filter((name) => !instanced.has(name));
      if (unused.length) {
        add('warning', 'UNUSED_PROGRAMS', `${unused.length} runnable ${unused.length === 1 ? 'file has' : 'files have'} no instance`, ast.line, {
          global: true,
          programs: unused,
        });
      }
    }
  }

  function validateTask(t, add) {
    const get = (n) => t.params.find((p) => p.name === n);
    const seen = new Set();
    t.params.forEach((p) => {
      if (TASK_PARAMS.indexOf(p.name) < 0) add('error', 'UNKNOWN_PARAMETER', `${p.name} is not a task parameter (${TASK_PARAMS.join(', ')})`, p.line);
      if (seen.has(p.name)) add('error', 'DUPLICATE_PARAMETER', `${p.name} appears twice in task ${t.name}`, p.line);
      seen.add(p.name);
    });
    const time = (p) => {
      const ms = timeMs(p.value);
      if (ms === null) add('error', 'BAD_TIME', `${p.name} needs a time such as T#10ms, found ${p.value}`, p.line);
      else if (!(ms > 0)) add('error', 'BAD_TIME', `${p.name} must be greater than T#0ms`, p.line);
    };
    const whole = (p, min, max) => {
      const n = /^\d+$/.test(p.value) ? Number(p.value) : NaN;
      if (isNaN(n) || n < min || (max !== undefined && n > max))
        add('error', 'BAD_NUMBER', `${p.name} must be a whole number ${max !== undefined ? `from ${min} to ${max}` : `of ${min} or more`}, found ${p.value}`, p.line);
    };
    const interval = get('interval');
    const single = get('single');
    const type = get('type');
    const prio = get('priority');
    const wd = get('watchdog_time');
    const sens = get('watchdog_sensitivity');
    const core = get('core');
    if (interval) time(interval);
    if (wd) time(wd);
    if (single && !/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(single.value))
      add('error', 'BAD_VARIABLE', `single needs the name of a bool variable, found ${single.value}`, single.line);
    if (type && type.value !== 'cyclic' && type.value !== 'freewheeling')
      add('error', 'BAD_TYPE', `type is cyclic or freewheeling, found ${type.value}`, type.line);
    if (!prio) add('error', 'MISSING_PRIORITY', `task ${t.name} needs a priority (0 is the highest)`, t.line);
    else whole(prio, 0, 31);
    if (sens) {
      whole(sens, 1);
      if (!wd) add('error', 'SENSITIVITY_WITHOUT_WATCHDOG', 'watchdog_sensitivity needs watchdog_time', sens.line);
    }
    if (core) whole(core, 0);

    const triggers = [interval, single, type && type.value === 'freewheeling' ? type : null].filter(Boolean);
    if (triggers.length === 0) add('error', 'NO_TRIGGER', `task ${t.name} has no trigger: give interval, single or type := freewheeling`, t.line);
    else if (triggers.length > 1) add('error', 'MULTIPLE_TRIGGERS', `task ${t.name} has more than one trigger (${triggers.map((x) => x.name).join(', ')})`, t.line);
    if (type && type.value === 'cyclic' && !interval) add('error', 'CYCLIC_WITHOUT_INTERVAL', 'type := cyclic needs interval', type.line);
    if (type && single) add('error', 'TYPE_WITH_SINGLE', 'type is not allowed together with single', type.line);
  }

  function validateSystem(ast, ctx, add, dup) {
    const devs = new Map();
    ast.devices.forEach((d) => {
      if (devs.has(d.name)) add('error', 'DUPLICATE_NAME', `the device ${d.name} is declared twice`, d.line);
      const res = new Set();
      d.resources.forEach((r) => dup(res, r.name, `the resource of ${d.name}`, r.line));
      if (!devs.has(d.name)) devs.set(d.name, res);
    });
    if (!ast.devices.length) add('warning', 'NO_DEVICE', 'a SYSTEM without devices runs nothing', ast.line);
    const apps = new Set();
    ast.applications.forEach((a) => {
      dup(apps, a.name, 'the application', a.line);
      if (!a.maps.length) add('warning', 'UNMAPPED_APPLICATION', `application ${a.name} maps nothing to a resource, so it does not run`, a.line);
      const placed = new Map(); // function block instance -> target
      a.maps.forEach((m) => {
        const target = `${m.device}.${m.resource}`;
        if (!devs.has(m.device)) add('error', 'UNKNOWN_DEVICE', `MAP names the device ${m.device}, which is not declared`, m.line);
        else if (!devs.get(m.device).has(m.resource)) add('error', 'UNKNOWN_RESOURCE', `device ${m.device} has no resource ${m.resource}`, m.line);
        if (placed.has(m.block)) {
          if (placed.get(m.block) === target) add('warning', 'DUPLICATE_MAP', `${m.block} is mapped to ${target} twice`, m.line);
          else add('error', 'BLOCK_ON_TWO_RESOURCES', `${m.block} is already mapped to ${placed.get(m.block)}; one function block instance runs on one resource`, m.line);
        } else placed.set(m.block, target);
      });
    });
  }

  /** Counts for the status line. */
  function summary(ast) {
    if (ast.model === 'configuration') {
      return {
        model: 'configuration',
        resources: ast.resources.length,
        tasks: ast.resources.reduce((n, r) => n + r.tasks.length, 0),
        programs: ast.resources.reduce((n, r) => n + r.programs.length, 0),
      };
    }
    return {
      model: 'system',
      devices: ast.devices.length,
      resources: ast.devices.reduce((n, d) => n + d.resources.length, 0),
      applications: ast.applications.length,
    };
  }

  /** The starting text of a new project file. */
  function template(model, name) {
    const n = isIdent(name) ? name : model === 'system' ? 'plant' : 'config';
    return model === 'system'
      ? `SYSTEM ${n}\n\tDEVICE device1 ON plc_cpu\n\t\tRESOURCE resource1;\n\tEND_DEVICE;\n\n\tAPPLICATION main\n\t\tMAP main_fb TO device1.resource1;\n\tEND_APPLICATION;\nEND_SYSTEM;\n`
      : `CONFIGURATION ${n}\n\tRESOURCE resource1 ON plc\n\t\tTASK main_task (interval := T#100ms, priority := 1);\n\n\t\tPROGRAM main_instance WITH main_task : main;\n\tEND_RESOURCE;\nEND_CONFIGURATION;\n`;
  }

  return { ParseError, KEYWORDS, TASK_PARAMS, parse, print, validate, summary, template, timeMs, isIdent };
});
