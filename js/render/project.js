/*
 * Draws a project.iec (the AST of js/project-file.js) as one SVG. Pure: AST in, markup out.
 *
 *   renderProject(ast, { diagnostics }) -> { svg, w, h }
 *
 * IEC 61131 (CONFIGURATION): the configuration frame holds its resources side by side. In a
 * resource the tasks form the top row and the program instances the bottom row; a line runs
 * from a task to each program instance that runs in it. Instances of one task keep their text
 * order from left to right (numbered 1, 2, ...). Background instances stand at the right with
 * no line. Access paths and the links from tasks to function blocks are not drawn.
 *
 * IEC 61499 (SYSTEM): the same nesting as matrushka dolls: system > devices > resources, and the
 * applications are drawn inside the resources that run their function block instances (the MAP
 * lines): one box per application and resource, with a row per mapped instance. An application
 * on several resources is drawn in each of them in one colour, joined by a dashed line. Devices
 * that run parts of the same application are connected through it: a wire over the top of the
 * devices, in the colour and with the name of that application. Applications that map nothing
 * stand below the devices.
 *
 * Every selectable element is a <g class="pj" data-pid="..."> (see js/editor/project-edit.js for
 * the path syntax) with data-pline, the source line. DEVICE, RESOURCE and APPLICATION frames
 * are non-selectable wrappers; their name handles and contained child elements are independent
 * targets. The editor adds the class "sel" to the selected handle/element.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./svg.js'));
  else ((root.IEC = root.IEC || {}).projectRender = factory(root.IEC.svg));
})(typeof self !== 'undefined' ? self : this, function (svg) {
  'use strict';

  const { esc } = svg;
  const CH = 6.4; // width of one character of the small monospace text
  const CHB = 7.4; // ... of the bold title text

  const pid = (...parts) => parts.join('|');
  const clip = (s, max) => {
    s = String(s);
    return s.length <= max ? s : s.slice(0, Math.max(1, max - 1)) + '…';
  };
  /** A text that the editor can double-click to edit: `field` is 'name' or 'value'. */
  const textf = (x, y, s, cls, anchor, field, param) =>
    `<text class="${cls}" x="${x}" y="${y}"${anchor ? ` text-anchor="${anchor}"` : ''} data-pj-field="${field}"${
      param ? ` data-pj-param="${esc(param)}"` : ''
    }>${esc(s)}</text>`;
  /**
   * An editable project handle: the text plus a transparent hit box around it, so the whole
   * handle is easy to hover and double-click (not just the glyphs).
   */
  const fieldText = (x, y, s, cls, anchor, field, param) => {
    const width = String(s).length * CH + 8;
    const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width + 4 : x - 4;
    const hit = `<rect class="pj-field-hit" data-pj-field="${field}"${
      param ? ` data-pj-param="${esc(param)}"` : ''
    } x="${left}" y="${y - 11}" width="${width}" height="15"/>`;
    return hit + textf(x, y, s, cls, anchor, field, param);
  };
  const text = (x, y, s, cls, anchor) =>
    `<text class="${cls}" x="${x}" y="${y}"${anchor ? ` text-anchor="${anchor}"` : ''}>${esc(s)}</text>`;
  const box = (cls, x, y, w, h) => `<rect class="pj-box ${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="3"/>`;
  /** A label centred on x that hides what runs behind it (a wire of another lane, a stub). */
  const pill = (x, y, s) => {
    const w = s.length * CH + 12;
    return `<rect class="pj-pill" x="${x - w / 2}" y="${y - 9}" width="${w}" height="16" rx="8"/>` + text(x, y + 3, s, 'pj-s', 'middle');
  };
  const tip = (s) => `<title>${esc(s)}</title>`;
  /**
   * A connection point. It belongs to no selectable group: in the editor's connect mode two
   * points are joined (a task or the background to a program instance, a mapped block to a resource).
   */
  const port = (kind, a, b, cx, cy) =>
    `<g class="pj-port" data-port="${esc([kind, a, b].join('|'))}">` +
    `<circle class="pj-port-hit" cx="${cx}" cy="${cy}" r="10"/>` +
    `<circle class="pj-port-dot" cx="${cx}" cy="${cy}" r="4.5"/></g>`;

  /** line -> 'error' | 'warning' from the validator's diagnostics */
  function severityByLine(diagnostics) {
    const map = new Map();
    (diagnostics || []).forEach((d) => {
      if (d.global) return; // about the folder, not about an element
      if (map.get(d.line) !== 'error') map.set(d.line, d.severity);
    });
    return map;
  }

  function group(id, line, sev, inner, extraClass) {
    const cls = 'pj' + (extraClass ? ' ' + extraClass : '') + (sev.get(line) === 'error' ? ' pj-bad' : sev.get(line) === 'warning' ? ' pj-warn' : '');
    return `<g class="${cls}" data-pid="${esc(id)}" data-pline="${line}">${inner}</g>`;
  }

  /**
   * The project root is a visual frame, not a large mouse target. Its title is the only handle
   * for selecting the root, so hovering inside the frame never lights up the whole drawing.
   */
  function rootTitle(id, line, sev, title) {
    const hitW = title.length * CHB + 8;
    return group(
      id,
      line,
      sev,
      `<rect class="pj-title-hit" x="12" y="10" width="${hitW}" height="22"/>` + text(16, 27, title, 'pj-t pj-root-title-text'),
      'pj-root-title',
    );
  }

  // ======================================================================= IEC 61131

  const COLW = 176;
  const TASKW = 160;
  const TASKH = 110;
  const PROGW = 144;
  const PROGH = 62;
  const RESOURCE_HDR = 58;
  const ROWGAP = 46;

  /** The small text lines of a task box: its trigger, its priority and core, its watchdog. */
  function taskLines(t) {
    const get = (n) => (t.params.find((p) => p.name === n) || {}).value;
    const trigger = get('interval')
      ? `every ${get('interval')}`
      : get('single')
        ? `on ${get('single')}`
        : get('type') === 'freewheeling'
          ? 'freewheeling'
          : 'no trigger';
    const second = [get('priority') !== undefined ? `priority ${get('priority')}` : 'no priority'];
    if (get('core') !== undefined) second.push(`core ${get('core')}`);
    const lines = [trigger, second.join(' · ')];
    if (get('watchdog_time') !== undefined) {
      const sens = get('watchdog_sensitivity');
      lines.push(`watchdog ${get('watchdog_time')}${sens && sens !== '1' ? ' x' + sens : ''}`);
    }
    return lines;
  }

  /** Places the columns of one resource: tasks over their programs, background programs last. */
  function planResource(r) {
    const known = new Set(r.tasks.map((t) => t.name));
    const groups = r.tasks.map((t) => ({ task: t, progs: r.programs.filter((p) => p.task === t.name) }));
    const background = r.programs.filter((p) => !p.task || !known.has(p.task));
    let col = 0;
    groups.forEach((g) => {
      g.col = col;
      g.span = Math.max(1, g.progs.length);
      col += g.span;
    });
    const bgCol = col;
    col += background.length;
    const cols = Math.max(1, col);
    const innerW = cols * COLW;
    const title = `RESOURCE ${r.name} ON ${r.target}`;
    const w = Math.max(innerW + 32, title.length * CHB + 32);
    return { groups, background, bgCol, cols, innerW, w, h: RESOURCE_HDR + TASKH + ROWGAP + PROGH + 18, title };
  }

  function displayTime(value) {
    return String(value)
      .replace(/^(?:TIME|T)#/i, '')
      .replace(/([a-z])(?=\d)/gi, '$1 ')
      .replace(/(\d(?:\.\d+)?)(ms|us|ns|d|h|m|s)/gi, '$1 $2');
  }

  function taskPresentation(t) {
    const get = (n) => (t.params.find((p) => p.name === n) || {}).value;
    const interval = get('interval');
    const single = get('single');
    const type = get('type');
    let mode = 'UNSPECIFIED';
    let label = 'EXECUTION MODE';
    let value = 'No trigger';
    let param = 'interval';
    if (interval) {
      mode = 'PERIODIC';
      label = 'CYCLE TIME';
      value = displayTime(interval);
      param = 'interval';
    } else if (single) {
      mode = 'EVENT';
      label = 'EVENT TRIGGER';
      value = single;
      param = 'single';
    } else if (type === 'freewheeling') {
      mode = 'FREEWHEELING';
      label = 'EXECUTION MODE';
      value = 'Continuous';
    } else if (type === 'cyclic') {
      mode = 'CYCLIC';
      label = 'EXECUTION MODE';
      value = 'Cyclic';
    }
    const watchdog = get('watchdog_time');
    const sensitivity = get('watchdog_sensitivity');
    return {
      mode,
      label,
      value,
      param,
      priority: get('priority') === undefined ? '—' : get('priority'),
      core: get('core'),
      watchdog: watchdog === undefined ? null : `${displayTime(watchdog)}${sensitivity && sensitivity !== '1' ? ` × ${sensitivity}` : ''}`,
    };
  }

  /** Draws an information-first task card and the program instance cards below it. */
  function drawResource(r, plan, x, y, sev) {
    const x0 = x + (plan.w - plan.innerW) / 2;
    const colCenter = (c) => x0 + (c + 0.5) * COLW;
    const progX = (c) => colCenter(c) - PROGW / 2;
    const taskY = y + RESOURCE_HDR;
    const progY = taskY + TASKH + ROWGAP;
    let lines = '';
    let boxes = '';

    const drawProg = (p, c, order) => {
      const px = progX(c);
      boxes += group(
        pid('prog', r.name, p.name),
        p.line,
        sev,
        box('pj-prog', px, progY, PROGW, PROGH) +
          text(px + 9, progY + 15, 'PROGRAM INSTANCE', 'pj-eyebrow') +
          fieldText(px + 9, progY + 34, clip(p.name, order ? 13 : 16), 'pj-t pj-instance-name', null, 'name') +
          fieldText(px + 9, progY + 53, clip('TYPE: ' + p.program, 22), 'pj-s pj-program-type', null, 'value') +
          (order ? text(px + PROGW - 9, progY + 34, '#' + order, 'pj-order', 'end') : '') +
          tip(`PROGRAM ${p.name}${p.task ? ' WITH ' + p.task : ''} : ${p.program}`),
      );
      boxes += port('prog', r.name, p.name, px + PROGW / 2, progY);
    };

    plan.groups.forEach((g) => {
      const t = g.task;
      const cx = x0 + (g.col + g.span / 2) * COLW;
      const left = cx - TASKW / 2;
      const info = taskPresentation(t);
      const badgeW = Math.max(42, info.mode.length * 5.1 + 12);
      const badgeX = left + TASKW - badgeW - 8;
      const nameMax = Math.max(5, Math.floor((TASKW - badgeW - 28) / CHB));
      let taskCard =
        box('pj-task-card', left, taskY, TASKW, TASKH) +
        `<rect class="pj-mode-badge" x="${badgeX}" y="${taskY + 7}" width="${badgeW}" height="15" rx="7.5"/>` +
        text(badgeX + badgeW / 2, taskY + 18, info.mode, 'pj-mode-text', 'middle') +
        fieldText(left + 8, taskY + 19, clip(t.name, nameMax), 'pj-t pj-task-name', null, 'name') +
        fieldText(left + 8, taskY + 40, info.label, 'pj-eyebrow', null, 'param', info.param) +
        fieldText(left + 8, taskY + 64, clip(info.value, 14), 'pj-metric', null, 'param', info.param) +
        fieldText(left + 8, taskY + 85, `PRIORITY ${info.priority}`, 'pj-detail', null, 'param', 'priority');
      if (info.core !== undefined) {
        taskCard += fieldText(left + 91, taskY + 85, `CORE ${info.core}`, 'pj-detail', null, 'param', 'core');
      }
      if (info.watchdog !== null) {
        taskCard += fieldText(left + 8, taskY + 102, clip(`WATCHDOG ${info.watchdog}`, 23), 'pj-detail', null, 'param', 'watchdog_time');
      }
      boxes += group(
        pid('task', r.name, t.name),
        t.line,
        sev,
        taskCard + tip(`TASK ${t.name} (${t.params.map((p) => `${p.name} := ${p.value}`).join(', ')})`),
      );
      boxes += port('task', r.name, t.name, cx, taskY + TASKH);
      g.progs.forEach((p, i) => {
        const targetX = colCenter(g.col + i);
        // The task-to-program connector is selectable: deleting it unmaps the program (it then runs
        // in the background). Its source line is the program instance's own line.
        const wire = `x1="${cx}" y1="${taskY + TASKH}" x2="${targetX}" y2="${progY}"`;
        lines += group(
          pid('link', r.name, p.name),
          p.line,
          sev,
          `<line class="pj-linehit" ${wire}/><line class="pj-line" ${wire}/>` + tip(`${p.name} runs in task ${t.name}. Delete to run it in the background.`),
          'pj-wire',
        );
        drawProg(p, g.col + i, i + 1);
      });
    });
    if (plan.background.length) {
      // Programs without a task run in the background: a block of the size of a task card.
      const cx = x0 + (plan.bgCol + plan.background.length / 2) * COLW;
      const left = cx - TASKW / 2;
      boxes +=
        `<rect class="pj-background-card" data-bg-resource="${esc(r.name)}" x="${left}" y="${taskY}" width="${TASKW}" height="${TASKH}" rx="3"/>` +
        text(left + 8, taskY + 19, 'BACKGROUND', 'pj-t pj-background-text') +
        text(left + 8, taskY + 40, 'NO TASK', 'pj-eyebrow') +
        text(left + 8, taskY + 64, 'Runs when idle', 'pj-background-note') +
        tip('Programs without a task run in the background. Connect a program to a task to give it one.');
      boxes += port('bg', r.name, '', cx, taskY + TASKH);
      plan.background.forEach((p, i) => {
        const wire = `x1="${cx}" y1="${taskY + TASKH}" x2="${colCenter(plan.bgCol + i)}" y2="${progY}"`;
        lines += `<line class="pj-line pj-bg-line" ${wire}/>`;
        drawProg(p, plan.bgCol + i, 0);
      });
    }
    if (!r.tasks.length && !r.programs.length) boxes += text(x + plan.w / 2, taskY + TASKH / 2, 'EMPTY RESOURCE', 'pj-eyebrow', 'middle');

    const targetText = r.target;
    const targetW = targetText.length * CH + 18;
    const targetX = x + plan.w - targetW - 14;
    const nameRoom = Math.max(5, Math.floor((targetX - (x + 14) - 20) / CHB));
    const resourceName = clip(r.name, nameRoom);
    // Like the CONFIGURATION title, the resource is selectable only from its name handle.
    // The surrounding frame is a non-interactive layout wrapper, so it cannot intercept clicks
    // intended for TASK and PROGRAM INSTANCE cards inside it.
    const resourceHandle = group(
      pid('res', r.name),
      r.line,
      sev,
      `<rect class="pj-title-hit pj-resource-title-hit" x="${x + 9}" y="${y + 27}" width="${Math.max(28, resourceName.length * CHB + 14)}" height="22" rx="2"/>` +
        fieldText(x + 14, y + 42, resourceName, 'pj-resource-name pj-resource-title-text', null, 'name') +
        tip(`RESOURCE ${r.name} ON ${r.target}`),
      'pj-resource-title',
    );
    const resourceHeader =
      text(x + 14, y + 18, 'RESOURCE', 'pj-eyebrow') +
      resourceHandle +
      `<rect class="pj-target-badge" x="${targetX}" y="${y + 27}" width="${targetW}" height="19" rx="9.5"/>` +
      fieldText(targetX + targetW / 2, y + 40, targetText, 'pj-target-text', 'middle', 'value');

    const resourceSeverity = sev.get(r.line);
    const severityClass = resourceSeverity === 'error' ? ' pj-bad' : resourceSeverity === 'warning' ? ' pj-warn' : '';
    return `<g class="pj-resource-wrap${severityClass}">${box('pj-resource-frame', x, y, plan.w, plan.h)}${resourceHeader}${lines}${boxes}</g>`;
  }

  function globalNames(block) {
    const names = [];
    block.body.forEach((l) => {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(l);
      if (m) names.push(m[1]);
    });
    return names;
  }

  function renderConfiguration(ast, sev) {
    const plans = ast.resources.map(planResource);
    const top = 44;
    let x = 16;
    let body = '';
    ast.resources.forEach((r, i) => {
      body += drawResource(r, plans[i], x, top, sev);
      x += plans[i].w + 28;
    });
    const rowH = plans.reduce((m, p) => Math.max(m, p.h), 0);
    let y = top + rowH + 14;
    if (!ast.resources.length) {
      body += text(32, top + 24, 'No resources yet. Use Add > Resource.', 'pj-s');
      y = top + 44;
    }
    ast.globals.forEach((g, i) => {
      const names = globalNames(g);
      const label = `VAR_GLOBAL${g.kind ? ' ' + g.kind : ''}: ${names.length ? clip(names.join(', '), 90) : '(empty)'}`;
      body += group(pid('glob', i), g.line, sev, `<rect class="hit pj-glob" x="12" y="${y - 12}" width="${Math.max(220, label.length * CH + 16)}" height="18"/>` + text(20, y + 1, label, 'pj-s'));
      y += 22;
    });
    const w = Math.max(x - 28 + 16 + 16, (`CONFIGURATION ${ast.name}`.length * CHB) + 40, 240);
    const h = y + 6;
    const title = `CONFIGURATION ${ast.name}`;
    const frame = group(
      'config',
      ast.line,
      sev,
      box('pj-frame', 0, 0, w, h) + rootTitle('config', ast.line, sev, title) + body,
      'pj-root',
    );
    return { inner: frame, w: w + 4, h: h + 4 };
  }

  // ======================================================================= IEC 61499

  // Generous insets at each level keep the SYSTEM view's nested containers visually distinct.
  const RES_W = 190;
  const DEV_SIDE_INSET = 20;
  const DEV_CONTENT_TOP = 66;
  const DEV_CONTENT_BOTTOM = 20;
  const DEV_RESOURCE_GAP = 18;
  const RES_HDR = 46;
  const RES_APP_INSET = 16;
  const RES_BOTTOM_PAD = 14;
  const APP_HDR = 44;
  const APP_MAP_INSET = 32;
  const APP_ROW_STEP = 25;
  const APP_ROW_HEIGHT = 19;
  const APP_BOTTOM_PAD = 12;
  const APP_GROUP_GAP = 14;
  const EMPTY_RESOURCE_BODY = 42;
  const DEV_GAP = 70;
  const LANE_H = 34; // room for a wire and, above it, its label
  const PALETTE = 6;

  /** What one resource shows: for each application with blocks mapped here, those blocks. */
  function planDevice(d, ast) {
    const resBlocks = d.resources.map((r) => {
      const groups = [];
      ast.applications.forEach((a) => {
        const maps = a.maps.filter((m) => m.device === d.name && m.resource === r.name);
        if (maps.length) groups.push({ app: a, maps, h: APP_HDR + maps.length * APP_ROW_STEP + APP_BOTTOM_PAD });
      });
      const body = groups.length
        ? groups.reduce((sum, g) => sum + g.h, 0) + (groups.length - 1) * APP_GROUP_GAP
        : EMPTY_RESOURCE_BODY;
      return { r, groups, h: RES_HDR + body + RES_BOTTOM_PAD };
    });
    const title = `DEVICE ${d.name} ON ${d.target}`;
    const headerW = d.name.length * CHB + 14 + d.target.length * CH + 18 + 56;
    const w = Math.max(RES_W + DEV_SIDE_INSET * 2, headerW);
    const contentH = resBlocks.length
      ? resBlocks.reduce((sum, b) => sum + b.h, 0) + (resBlocks.length - 1) * DEV_RESOURCE_GAP
      : 30;
    const h = DEV_CONTENT_TOP + contentH + DEV_CONTENT_BOTTOM;
    return { d, resBlocks, title, w, h };
  }

  function renderSystem(ast, sev) {
    const plans = ast.devices.map((d) => planDevice(d, ast));
    const appIndex = new Map(ast.applications.map((a, i) => [a.name, i]));
    const colourIndex = (name) => (appIndex.has(name) ? appIndex.get(name) : 0) % PALETTE;
    const colour = (name) => 'pj-app-' + colourIndex(name);

    let x = 16;
    plans.forEach((p) => {
      p.x = x;
      x += p.w + DEV_GAP;
    });
    const devWidth = plans.length ? x - DEV_GAP + 16 : 240;
    const byName = new Map();
    plans.forEach((p, i) => {
      if (!byName.has(p.d.name)) byName.set(p.d.name, Object.assign(p, { index: i }));
    });

    // Devices that run blocks of the same application are connected through it: one wire per pair.
    const shared = new Map(); // "i,j" -> [application names]
    ast.applications.forEach((a) => {
      const on = [...new Set(a.maps.map((m) => m.device))].filter((n) => byName.has(n)).map((n) => byName.get(n));
      on.sort((u, v) => u.index - v.index);
      for (let i = 0; i < on.length; i++)
        for (let j = i + 1; j < on.length; j++) {
          const k = `${on[i].index},${on[j].index}`;
          if (!shared.has(k)) shared.set(k, { a: on[i], b: on[j], apps: [] });
          shared.get(k).apps.push(a.name);
        }
    });
    const links = [...shared.values()];

    // stub positions on the top edge of each device, then lanes above the devices
    plans.forEach((p) => {
      const mine = [];
      links.forEach((k) => {
        if (k.a === p) mine.push({ k, slot: 'xa', other: k.b });
        if (k.b === p) mine.push({ k, slot: 'xb', other: k.a });
      });
      mine.sort((u, v) => u.other.index - v.other.index);
      mine.forEach((m, i) => {
        m.k[m.slot] = p.x + (p.w * (i + 1)) / (mine.length + 1);
      });
    });
    const lanes = [];
    links
      .slice()
      .sort((u, v) => Math.abs(u.xa - u.xb) - Math.abs(v.xa - v.xb))
      .forEach((k) => {
        const lo = Math.min(k.xa, k.xb) - 8;
        const hi = Math.max(k.xa, k.xb) + 8;
        let lane = lanes.findIndex((list) => list.every((o) => hi < o.lo || lo > o.hi));
        if (lane < 0) lane = lanes.push([]) - 1;
        lanes[lane].push({ lo, hi });
        k.lane = lane;
      });
    const laneRegion = lanes.length ? lanes.length * LANE_H + 12 : 0;
    const devTop = 44 + laneRegion;

    let body = '';
    const groupAt = new Map(); // application -> [{ cx, cy, left, right, top, bottom, di, ri }]
    const drawn = new Set(); // applications that are drawn inside some resource
    plans.forEach((p, di) => {
      let y = devTop + DEV_CONTENT_TOP;
      let inner = '';
      p.resBlocks.forEach((b, ri) => {
        const rx = p.x + DEV_SIDE_INSET;
        const rw = p.w - DEV_SIDE_INSET * 2;
        let gy = y + RES_HDR;
        let groups = '';
        b.groups.forEach((g) => {
          const cls = appIndex.has(g.app.name) ? colour(g.app.name) : 'pj-unknown';
          let rows = '';
          g.maps.forEach((m, i) => {
            const ry = gy + APP_HDR + i * APP_ROW_STEP;
            const mapWidth = rw - APP_MAP_INSET * 2;
            rows += group(
              pid('map', g.app.name, m.block),
              m.line,
              sev,
              box('pj-fb', rx + APP_MAP_INSET, ry, mapWidth, APP_ROW_HEIGHT) +
                fieldText(rx + APP_MAP_INSET + 6, ry + 13, clip(m.block, Math.floor((mapWidth - 12) / CH)), 'pj-s pj-chiptext', null, 'name') +
                tip(`MAP ${m.block} TO ${m.device}.${m.resource}  (${g.app.name})`),
            );
          });
          // An application is a layout container like DEVICE/RESOURCE: only its name is a
          // selectable handle. MAP rows are siblings of that handle so they remain independently
          // clickable instead of being intercepted by the application frame.
          const appX = rx + RES_APP_INSET;
          const appWidth = rw - RES_APP_INSET * 2;
          const appName = clip(g.app.name, Math.floor((appWidth - 20) / CHB));
          const appSeverity = sev.get(g.app.line);
          const appSeverityClass = appSeverity === 'error' ? ' pj-bad' : appSeverity === 'warning' ? ' pj-warn' : '';
          const appHandle = group(
            pid('app', g.app.name),
            g.app.line,
            sev,
            `<rect class="pj-title-hit pj-app-title-hit" x="${appX + 4}" y="${gy + 18}" width="${Math.max(28, appName.length * CHB + 12)}" height="21" rx="2"/>` +
              fieldText(appX + 8, gy + 33, appName, 'pj-resource-name pj-app-title-text', null, 'name') +
              tip(`APPLICATION ${g.app.name}`),
            'pj-app-title',
          );
          groups +=
            `<g class="pj-app-wrap${appSeverityClass}">` +
            box('pj-chip ' + cls, appX, gy, appWidth, g.h) +
            text(appX + 8, gy + 15, 'APPLICATION', 'pj-eyebrow') +
            appHandle +
            rows +
            `</g>`;
          drawn.add(g.app.name);
          if (!groupAt.has(g.app.name)) groupAt.set(g.app.name, []);
          groupAt.get(g.app.name).push({ left: appX, right: appX + appWidth, cx: appX + appWidth / 2, top: gy, bottom: gy + g.h, cy: gy + g.h / 2, di, ri });
          gy += g.h + APP_GROUP_GAP;
        });
        if (!b.groups.length) groups = text(rx + rw / 2, y + RES_HDR + 24, 'nothing mapped', 'pj-s', 'middle');
        const resourceName = clip(b.r.name, Math.floor((rw - 30) / CHB));
        const resourceHandle = group(
          pid('dres', p.d.name, b.r.name),
          b.r.line,
          sev,
          `<rect class="pj-title-hit pj-device-resource-title-hit" x="${rx + 4}" y="${y + 18}" width="${Math.max(28, resourceName.length * CHB + 12)}" height="21" rx="2"/>` +
            fieldText(rx + 8, y + 33, resourceName, 'pj-resource-name pj-device-resource-title-text', null, 'name') +
            tip(`RESOURCE ${b.r.name} OF ${p.d.name}`),
          'pj-device-resource-title',
        );
        const resourceSeverity = sev.get(b.r.line);
        const resourceSeverityClass = resourceSeverity === 'error' ? ' pj-bad' : resourceSeverity === 'warning' ? ' pj-warn' : '';
        inner +=
          `<g class="pj-device-resource-wrap${resourceSeverityClass}">` +
          box('pj-resblock', rx, y, rw, b.h) +
          text(rx + 8, y + 15, 'RESOURCE', 'pj-eyebrow') +
          resourceHandle +
          groups +
          `</g>`;
        y += b.h + DEV_RESOURCE_GAP;
      });
      if (!p.resBlocks.length) inner += text(p.x + p.w / 2, devTop + DEV_CONTENT_TOP + 18, 'no resources', 'pj-s', 'middle');
      const targetText = p.d.target;
      const targetW = targetText.length * CH + 18;
      const targetX = p.x + p.w - targetW - 14;
      const nameRoom = Math.max(5, Math.floor((targetX - (p.x + 14) - 20) / CHB));
      const deviceName = clip(p.d.name, nameRoom);
      const deviceHandle = group(
        pid('dev', p.d.name),
        p.d.line,
        sev,
        `<rect class="pj-title-hit pj-device-title-hit" x="${p.x + 9}" y="${devTop + 27}" width="${Math.max(28, deviceName.length * CHB + 14)}" height="22" rx="2"/>` +
          fieldText(p.x + 14, devTop + 42, deviceName, 'pj-resource-name pj-device-title-text', null, 'name') +
          `<rect class="pj-target-badge" x="${targetX}" y="${devTop + 27}" width="${targetW}" height="19" rx="9.5"/>` +
          fieldText(targetX + targetW / 2, devTop + 40, targetText, 'pj-target-text', 'middle', 'value') +
          tip(`DEVICE ${p.d.name} ON ${p.d.target}`),
        'pj-device-title',
      );
      const deviceSeverity = sev.get(p.d.line);
      const deviceSeverityClass = deviceSeverity === 'error' ? ' pj-bad' : deviceSeverity === 'warning' ? ' pj-warn' : '';
      body +=
        `<g class="pj-device-wrap${deviceSeverityClass}">` +
        box('pj-device pj-device-frame', p.x, devTop, p.w, p.h) +
        text(p.x + 14, devTop + 18, 'DEVICE', 'pj-eyebrow') +
        deviceHandle +
        inner +
        `</g>`;
    });
    const devBottom = plans.reduce((m, p) => Math.max(m, devTop + p.h), devTop + 60);

    // an application on several resources: a dashed line through its groups
    let spans = '';
    groupAt.forEach((list, name) => {
      if (list.length < 2 || !appIndex.has(name)) return;
      list.sort((u, v) => u.di - v.di || u.ri - v.ri);
      for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i];
        const b = list[i + 1];
        spans += a.di === b.di
          ? `<line class="pj-span ${colour(name)}" x1="${a.cx}" y1="${a.bottom}" x2="${b.cx}" y2="${b.top}"/>`
          : `<line class="pj-span ${colour(name)}" x1="${a.right}" y1="${a.cy}" x2="${b.left}" y2="${b.cy}"/>`;
      }
    });

    // device connections (derived): up from the top edge, along the lane, down again.
    // The label sits on its wire where no other wire's stub crosses it (a wire in a higher lane
    // sends its stubs up through the lanes below), and all labels are drawn over all wires.
    let wires = '';
    let labels = '';
    links.forEach((k) => {
      const ly = devTop - 10 - k.lane * LANE_H;
      const d = `M${k.xa} ${devTop} V${ly} H${k.xb} V${devTop}`;
      const lo = Math.min(k.xa, k.xb);
      const hi = Math.max(k.xa, k.xb);
      const names = k.apps.join(', ');
      const label = clip(names, Math.max(8, Math.floor((hi - lo) / CH)));
      const half = (label.length * CH + 12) / 2 + 4;
      const stubs = [];
      links.forEach((o) => {
        if (o !== k && o.lane > k.lane) stubs.push(o.xa, o.xb);
      });
      let at = (lo + hi) / 2;
      const free = (x) => stubs.every((sx) => Math.abs(sx - x) > half);
      if (!free(at)) {
        let best = null;
        for (let x = lo + half; x <= hi - half; x += 4) if (free(x) && (best === null || Math.abs(x - (lo + hi) / 2) < Math.abs(best - (lo + hi) / 2))) best = x;
        if (best !== null) at = best;
      }
      const cls = k.apps.length === 1 ? ' ' + colour(k.apps[0]) : '';
      wires +=
        `<g class="pj-derived">` +
        `<path class="pj-linkhit" d="${d}"/><path class="pj-link${cls}" d="${d}"/>` +
        `<circle class="pj-dot" cx="${k.xa}" cy="${devTop}" r="3"/><circle class="pj-dot" cx="${k.xb}" cy="${devTop}" r="3"/>` +
        tip(`${k.a.d.name} and ${k.b.d.name} both run parts of ${names}`) +
        `</g>`;
      labels += pill(at, ly - 11, label);
    });
    wires += `<g class="pj-labels">${labels}</g>`;

    // applications that are drawn nowhere: no MAP, or only MAPs to missing resources
    let y = devBottom + 18;
    const loose = ast.applications.filter((a) => !drawn.has(a.name));
    if (loose.length) {
      body += text(16, y + 16, 'not mapped', 'pj-s');
      let cx = 16 + 'not mapped'.length * CH + 14;
      loose.forEach((a) => {
        const w = Math.max(90, a.name.length * CH + 24);
        const looseName = clip(a.name, Math.max(1, Math.floor((w - 20) / CH)));
        const looseSeverity = sev.get(a.line);
        const looseSeverityClass = looseSeverity === 'error' ? ' pj-bad' : looseSeverity === 'warning' ? ' pj-warn' : '';
        body +=
          `<g class="pj-app-wrap pj-app-loose${looseSeverityClass}">` +
          box('pj-chip pj-loose ' + colour(a.name), cx, y, w, 24) +
          group(
            pid('app', a.name),
            a.line,
            sev,
            `<rect class="pj-title-hit pj-app-title-hit" x="${cx + 4}" y="${y + 1}" width="${Math.max(28, looseName.length * CH + 12)}" height="22" rx="2"/>` +
              fieldText(cx + w / 2, y + 16, looseName, 'pj-s pj-chiptext', 'middle', 'name') +
              tip(`APPLICATION ${a.name}`),
            'pj-app-title',
          ) +
          `</g>`;
        cx += w + 10;
      });
      y += 32;
    }
    if (!ast.devices.length) body += text(32, devTop + 24, 'No devices yet. Use Add > Device.', 'pj-s');

    const title = `SYSTEM ${ast.name}`;
    const w = Math.max(devWidth, title.length * CHB + 40, loose.length ? 16 + 90 + loose.length * 100 + 80 : 0);
    const h = y + 12;
    const frame = group(
      'sys',
      ast.line,
      sev,
      box('pj-frame', 0, 0, w, h) + rootTitle('sys', ast.line, sev, title) + spans + body + wires,
      'pj-root',
    );
    return { inner: frame, w: w + 4, h: h + 4 };
  }

  // ======================================================================= entry

  function renderProject(ast, opts) {
    const sev = severityByLine(opts && opts.diagnostics);
    const drawn = ast.model === 'system' ? renderSystem(ast, sev) : renderConfiguration(ast, sev);
    const w = drawn.w + 24;
    const h = drawn.h + 24;
    return {
      w,
      h,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" class="pj-svg" width="${w}" height="${h}"><g transform="translate(12 12)">${drawn.inner}</g></svg>`,
    };
  }

  return { renderProject, planResource, taskLines };
});
