/*
 * Edits of a holon block (BASIC, COMPOSITE or SERVICE) on its AST: add an event, a variable or an
 * instance, add a connection, delete a declaration or a connection together with everything that
 * refers to it, and rename a declaration together with its references.
 *
 * Pure: every function takes the block node, changes it in place and returns { ok, ... } or
 * { error } with a message for the status line. The caller prints the AST and redraws.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../il.js'));
  else (root.IEC = root.IEC || {}).hdEdit = factory(root.IL);
})(typeof self !== 'undefined' ? self : this, function (IL) {
  'use strict';

  const HOLON = ['BasicBlock', 'CompositeBlock', 'ServiceBlock'];
  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
  // No "variable in/out": an in-out value is not a variable-data port, so the editor never adds one.
  const KINDS = ['eventIn', 'eventOut', 'varIn', 'varOut', 'local'];
  const VAR_KIND = { varIn: 'VAR_INPUT', varOut: 'VAR_OUTPUT', varInOut: 'VAR_IN_OUT', local: 'VAR' };

  const blockOf = (ast) => (ast && ast.items.find((i) => HOLON.indexOf(i.type) >= 0)) || null;

  /** Which kinds of declaration a block accepts. A SERVICE shows its interface only. */
  const allowedKinds = (type) =>
    type === 'ServiceBlock' ? ['eventIn', 'eventOut', 'varIn', 'varOut'] : KINDS.slice();

  /** The label of the `local` kind: an instance in a COMPOSITE, a variable in a BASIC. */
  const localLabel = (type) => (type === 'CompositeBlock' ? 'Block instance' : 'Variable');

  // ---- where things go: events, VAR_INPUT, VAR_OUTPUT, VAR, the ECC, the CONNECT lines
  function rankOf(item) {
    if (item.type === 'EventBlock') return item.direction === 'input' ? 0 : 1;
    if (item.type === 'VarBlock') return { VAR_INPUT: 2, VAR_OUTPUT: 3, VAR_IN_OUT: 3, VAR: 4 }[item.kind] || 4;
    return item.type === 'Chart' ? 5 : 6;
  }
  function insertByRank(body, node) {
    const r = rankOf(node);
    let at = body.findIndex((i) => rankOf(i) > r);
    if (at < 0) at = body.length;
    body.splice(at, 0, node);
  }

  function declarations(block) {
    const list = [];
    (block.body || []).forEach((item) => {
      if (item.type === 'EventBlock')
        item.events.forEach((e) => list.push({ node: e, container: item, kind: item.direction === 'input' ? 'eventIn' : 'eventOut' }));
      else if (item.type === 'VarBlock')
        item.vars.forEach((v) =>
          list.push({ node: v, container: item, kind: { VAR_INPUT: 'varIn', VAR_OUTPUT: 'varOut', VAR_IN_OUT: 'varInOut', VAR: 'local' }[item.kind] }),
        );
    });
    return list;
  }

  const namesInUse = (block) => new Set(declarations(block).map((d) => d.node.name));

  function checkName(block, name, except) {
    if (!IDENT.test(name)) return 'The name must start with a letter or underscore and contain only letters, digits and underscores';
    if (name !== except && namesInUse(block).has(name)) return `${name} is already declared in this block`;
    return null;
  }

  /** Adds an event, a variable or an instance. spec: { kind, name, type }. */
  function addDeclaration(block, spec, ctx) {
    const name = String(spec.name || '').trim();
    const type = String(spec.type || '').trim();
    if (allowedKinds(block.type).indexOf(spec.kind) < 0)
      return { error: `A ${block.type.replace('Block', '').toUpperCase()} block cannot have this kind of declaration` };
    const bad = checkName(block, name, null);
    if (bad) return { error: bad };
    const isEvent = spec.kind === 'eventIn' || spec.kind === 'eventOut';
    if (isEvent) {
      if (IL.EVENT_TYPES.indexOf(type) < 0) return { error: `The event type must be ${IL.EVENT_TYPES.join(', ')}` };
      const direction = spec.kind === 'eventIn' ? 'input' : 'output';
      let container = block.body.find((i) => i.type === 'EventBlock' && i.direction === direction);
      if (!container) {
        container = { type: 'EventBlock', direction, events: [] };
        insertByRank(block.body, container);
      }
      container.events.push({ type: 'EventDecl', name, eventType: type });
      return { ok: true, name };
    }
    if (!type || /[;:]/.test(type)) return { error: 'Give a type for the variable' };
    if (block.type === 'CompositeBlock' && spec.kind === 'local') {
      if (type === block.name) return { error: 'A block cannot contain an instance of itself' };
      const isDataType =
        IL.SIMPLE_TYPES.indexOf(type.toLowerCase()) >= 0 ||
        /^(array|string|wstring)\b/i.test(type) ||
        !!(ctx && typeof ctx.resolveType === 'function' && (ctx.resolveType(type) || ctx.resolveType(type.toLowerCase())));
      if (isDataType)
        return { error: `A COMPOSITE holds block instances, not the data type ${type}: choose a BASIC, COMPOSITE or SERVICE block` };
    }
    const kind = VAR_KIND[spec.kind];
    let container = block.body.find((i) => i.type === 'VarBlock' && i.kind === kind);
    if (!container) {
      container = { type: 'VarBlock', kind, retain: false, persistent: false, vars: [] };
      insertByRank(block.body, container);
    }
    container.vars.push({ type: 'VarDecl', name, address: null, typeRef: type, init: null });
    return { ok: true, name };
  }

  // ---- clustering of CONNECT lines (the same grouping the Format button uses, see js/il.js)
  const ownerOfRef = (ref) => (String(ref).indexOf('.') < 0 ? null : String(ref).slice(0, String(ref).indexOf('.')));
  const pinOfRef = (ref) => String(ref).slice(String(ref).lastIndexOf('.') + 1).replace(/\[.*$/, '');
  const isEventRef = (ref) => /_event$/i.test(pinOfRef(ref));

  /** The names of the block instances declared in a COMPOSITE. */
  function instanceNames(block) {
    const names = new Set();
    if (block.type !== 'CompositeBlock') return names;
    (block.body || []).forEach((i) => {
      if (i.type === 'VarBlock' && i.kind === 'VAR') i.vars.forEach((v) => names.add(v.name));
    });
    return names;
  }

  /**
   * Describes a connection that runs between two block instances: `pair` is the two names as one
   * key whatever the direction, `event` says whether it is an event wire. Null for a connection of
   * the block's own pins or of an algorithm, which are not clustered by pair.
   */
  function pairInfo(names, from, targets) {
    if (!names.size) return null;
    const owners = [ownerOfRef(from)].concat(targets.map(ownerOfRef));
    if (!owners.every((o) => o !== null && names.has(o))) return null;
    return { pair: [owners[0], owners[1]].sort().join('|'), event: isEventRef(from) || targets.some(isEventRef) };
  }

  /**
   * Adds CONNECT FROM from TO to, next to the other wires of the same two block instances: an
   * event wire after the pair's event wires, a data wire after its data wires. A pair with no
   * wires yet starts a cluster of its own, separated by a blank line. A second target of one
   * source joins the existing line when that line already runs to the same instance.
   */
  function addConnection(block, from, to) {
    const connects = block.body.filter((i) => i.type === 'Connect');
    if (connects.some((c) => c.from === from && c.to.indexOf(to) >= 0)) return { error: `${from} is already connected to ${to}` };
    const names = instanceNames(block);
    const info = pairInfo(names, from, [to]);
    const sameInfo = (c) => pairInfo(names, c.from, c.to);
    const same = connects.find((c) => {
      if (c.from !== from) return false;
      const ci = sameInfo(c);
      return !info || !ci || ci.pair === info.pair;
    });
    if (same) {
      same.to.push(to);
      return { ok: true };
    }
    const node = { type: 'Connect', from, to: [to] };
    if (!info) {
      insertByRank(block.body, node);
      return { ok: true };
    }
    const ofPair = block.body.filter((i) => i.type === 'Connect' && (sameInfo(i) || {}).pair === info.pair);
    const ofKind = ofPair.filter((i) => sameInfo(i).event === info.event);
    if (ofKind.length) {
      // inside the cluster: no blank line of its own
      block.body.splice(block.body.indexOf(ofKind[ofKind.length - 1]) + 1, 0, node);
    } else if (ofPair.length && info.event) {
      // the pair has data wires only: its events go first, as a cluster of their own
      const first = ofPair[0];
      node.blankBefore = first.blankBefore === undefined ? true : first.blankBefore;
      first.blankBefore = true;
      block.body.splice(block.body.indexOf(first), 0, node);
    } else if (ofPair.length) {
      // the pair has event wires only: its data wires follow, as a cluster of their own
      node.blankBefore = true;
      block.body.splice(block.body.indexOf(ofPair[ofPair.length - 1]) + 1, 0, node);
    } else {
      // a pair that is not wired yet: a new cluster after the last CONNECT
      insertByRank(block.body, node);
      if (connects.length) node.blankBefore = true;
    }
    return { ok: true };
  }

  // ---- references to a name
  // A pin of the block is written `name` or `self.name`; an instance or a shared variable is
  // written `name` or `name.pin`.
  const refersToPin = (ref, name) => ref === name || ref === 'self.' + name;
  const refersToOwner = (ref, name) => ref === name || ref.indexOf(name + '.') === 0;
  const matcherFor = (kind, name) => (kind === 'local' ? (r) => refersToOwner(r, name) : (r) => refersToPin(r, name));

  function eccActions(block) {
    const out = [];
    block.body.forEach((i) => {
      if (i.type === 'Chart') i.body.forEach((st) => st.body.forEach((e) => e.type === 'EccAction' && out.push({ step: st, action: e })));
    });
    return out;
  }

  /** Removes the connections that use `matches`, and the ECC references to the name. */
  function purge(block, kind, name) {
    const matches = matcherFor(kind, name);
    block.body = block.body.filter((item) => {
      if (item.type !== 'Connect') return true;
      if (matches(item.from)) return false;
      item.to = item.to.filter((t) => !matches(t));
      return item.to.length > 0;
    });
    eccActions(block).forEach(({ step, action }) => {
      if (kind === 'eventOut') action.events = action.events.filter((e) => e !== name);
      if (kind === 'local' && action.algorithm === name) action.algorithm = null;
      if (action.algorithm === null && !action.events.length) step.body.splice(step.body.indexOf(action), 1);
    });
    // A transition condition can refer to an input event. Removing that declaration also
    // removes the transition, rather than leaving a syntactically valid but unresolved name.
    if (kind === 'eventIn' || kind === 'eventOut') {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const reference = new RegExp('\\b' + escaped + '\\b');
      (block.body || []).forEach((item) => {
        if (item.type !== 'Chart') return;
        item.body.forEach((step) => {
          step.body = step.body.filter(
            (node) => node.type !== 'Transition' || !reference.test(String(node.cond || '')),
          );
        });
      });
    }
  }


  const eccChart = (block) => (block.body || []).find((item) => item.type === 'Chart') || null;
  const eccSteps = (chart) => chart ? chart.body.filter((item) => item.type === 'Step') : [];
  function eccFind(block, line) {
    const chart = eccChart(block);
    if (!chart) return null;
    for (const step of eccSteps(chart)) {
      if (step.line === line) return { kind: 'step', node: step, step, chart };
      for (const node of step.body) {
        if (node.type === 'EccAction') {
          const eventIndex = Array.isArray(node.eventLines)
            ? node.eventLines.indexOf(line)
            : -1;
          if (eventIndex >= 0)
            return {
              kind: 'action',
              node,
              step,
              chart,
              eventIndex,
              event: node.events[eventIndex],
            };
        }
        // The ACTION/algorithm line still selects the whole action; a FOR event line
        // records which single emission it represents.
        if (node.line === line)
          return { kind: node.type === 'Transition' ? 'transition' : 'action', node, step, chart };
      }
    }
    return null;
  }
  function addEccStep(block, name, initial) {
    name = String(name || '').trim();
    if (!IDENT.test(name)) return { error: 'Enter a valid ECC step name' };
    const chart = eccChart(block);
    if (!chart) return { error: 'This BASIC block has no ECC chart' };
    if (eccSteps(chart).some((step) => step.name === name)) return { error: `${name} is already an ECC step` };
    const steps = eccSteps(chart);
    const step = { type: 'Step', name, initial: !!initial || !steps.length, body: [] };
    if (step.initial) steps.forEach((s) => (s.initial = false));
    chart.body.push(step);
    return { ok: true, node: step };
  }
  function editEccStep(block, line, name, initial) {
    const found = eccFind(block, line);
    if (!found || found.kind !== 'step') return { error: 'Select an ECC step in the diagram first' };
    name = String(name || '').trim();
    if (!IDENT.test(name)) return { error: 'Enter a valid ECC step name' };
    if (eccSteps(found.chart).some((s) => s !== found.node && s.name === name)) return { error: `${name} is already an ECC step` };
    const old = found.node.name;
    found.node.name = name;
    if (initial) eccSteps(found.chart).forEach((s) => (s.initial = s === found.node));
    if (old !== name) {
      eccSteps(found.chart).forEach((step) => step.body.forEach((node) => {
        if (node.type === 'Transition') node.to = node.to.map((to) => to === old ? name : to);
        if (node.type === 'Transition') node.cond = String(node.cond).replace(new RegExp('\\b' + old + '\\b', 'g'), name);
      }));
    }
    return { ok: true, node: found.node };
  }
  function addEccTransition(block, fromLine, target, cond) {
    const found = eccFind(block, fromLine);
    if (!found || found.kind !== 'step') return { error: 'Select the source ECC step first' };
    target = String(target || '').trim();
    if (!eccSteps(found.chart).some((s) => s.name === target)) return { error: `Unknown ECC target step: ${target}` };
    cond = String(cond || '').trim();
    if (!cond) return { error: 'Enter a transition condition' };
    const node = { type: 'Transition', to: [target], cond };
    found.step.body.push(node);
    return { ok: true, node };
  }
  function editEccTransition(block, line, target, cond) {
    const found = eccFind(block, line);
    if (!found || found.kind !== 'transition') return { error: 'Select an ECC transition first' };
    target = String(target || '').trim();
    if (!eccSteps(found.chart).some((s) => s.name === target)) return { error: `Unknown ECC target step: ${target}` };
    cond = String(cond || '').trim();
    if (!cond) return { error: 'Enter a transition condition' };
    found.node.to = [target]; found.node.cond = cond;
    return { ok: true, node: found.node };
  }
  function eccAction(block, line, algorithm, events) {
    const found = eccFind(block, line);
    if (!found || found.kind !== 'step') return { error: 'Select the ECC step that owns the action' };
    algorithm = String(algorithm || '').trim() || null;
    events = String(events || '').split(/[,\s]+/).map((e) => e.trim()).filter(Boolean);
    if (!algorithm && !events.length) return { error: 'Enter an algorithm' };
    if (algorithm && !declarations(block).some((d) => d.kind === 'local' && d.node.name === algorithm))
      return { error: `Unknown algorithm: ${algorithm}` };
    const outputs = new Set(declarations(block).filter((d) => d.kind === 'eventOut').map((d) => d.node.name));
    const unknown = events.find((e) => !outputs.has(e));
    if (unknown) return { error: `Unknown output event: ${unknown}` };
    const node = { type: 'EccAction', algorithm, events };
    found.step.body.push(node);
    return { ok: true, node };
  }
  function editEccAction(block, line, algorithm, events) {
    const found = eccFind(block, line);
    if (!found || found.kind !== 'action') return { error: 'Select an ECC action first' };
    algorithm = String(algorithm || '').trim() || null;
    events = String(events || '').split(/[,\s]+/).map((e) => e.trim()).filter(Boolean);
    if (!algorithm && !events.length) return { error: 'Enter an algorithm, output event, or both' };
    if (algorithm && !declarations(block).some((d) => d.kind === 'local' && d.node.name === algorithm))
      return { error: `Unknown algorithm: ${algorithm}` };
    const outputs = new Set(declarations(block).filter((d) => d.kind === 'eventOut').map((d) => d.node.name));
    const unknown = events.find((e) => !outputs.has(e));
    if (unknown) return { error: `Unknown output event: ${unknown}` };
    found.node.algorithm = algorithm; found.node.events = events;
    return { ok: true, node: found.node };
  }
  /** Adds one FOR output event to an existing ECC action. */
  function addEccActionEvent(block, line, eventName) {
    const found = eccFind(block, line);
    if (!found || found.kind !== 'action') return { error: 'Select an ECC action first' };
    const name = String(eventName || '').trim();
    if (!name) return { error: 'Choose an output event to add' };
    const outputs = new Set(declarations(block).filter((d) => d.kind === 'eventOut').map((d) => d.node.name));
    if (!outputs.has(name)) return { error: `Unknown output event: ${name}` };
    if (found.node.events.indexOf(name) >= 0)
      return { error: `${name} is already an output event of this action` };
    found.node.events.push(name);
    return { ok: true, node: found.node, event: name };
  }
  /** Removes one named FOR output event from an existing ECC action. */
  function removeEccActionEvent(block, line, eventName) {
    const found = eccFind(block, line);
    if (!found || found.kind !== 'action') return { error: 'Select an ECC action first' };
    const name = String(eventName || '').trim();
    const eventIndex = found.node.events.indexOf(name);
    if (eventIndex < 0) return { error: `${name} is not an output event of this action` };
    return removeEccEvent(Object.assign({}, found, { eventIndex }));
  }
  function findAt(block, line) {
    const ecc = eccFind(block, line);
    if (ecc) return { type: 'ecc', ...ecc };
    const d = declarations(block).find((x) => x.node.line === line);
    if (d) return { type: 'declaration', ...d };
    const c = block.body.find((i) => i.type === 'Connect' && i.line === line);
    return c ? { type: 'connect', node: c } : null;
  }

  /** Removes one FOR event emission from an ECC action, dropping an action left empty. */
  function removeEccEvent(found) {
    const action = found.node;
    const index = found.eventIndex;
    const name = action.events[index];
    action.events.splice(index, 1);
    if (Array.isArray(action.eventLines)) action.eventLines.splice(index, 1);
    if (!action.algorithm && !action.events.length) {
      found.step.body.splice(found.step.body.indexOf(action), 1);
      return { ok: true, what: 'ECC action', name, event: true };
    }
    return { ok: true, what: 'ECC event', name, event: true };
  }

  /** Deletes the declaration or connection at `line`. `target` limits a connection to one wire. */
  function removeAt(block, line, target) {
    const found = findAt(block, line);
    if (found && found.type === 'ecc') {
      if (found.kind === 'step') {
        const name = found.node.name;
        found.chart.body = found.chart.body.filter((n) => n !== found.node);
        found.chart.body.filter((n) => n.type === 'Step').forEach((step) => {
          step.body = step.body.filter((n) => !(n.type === 'Transition' && n.to.includes(name)));
        });
        const rest = eccSteps(found.chart);
        if (found.node.initial && rest.length) rest[0].initial = true;
        return { ok: true, what: 'ECC step' };
      }
      if (found.kind === 'action' && Number.isInteger(found.eventIndex))
        return removeEccEvent(found);
      found.step.body.splice(found.step.body.indexOf(found.node), 1);
      return { ok: true, what: 'ECC ' + found.kind };
    }
    if (!found) return { error: 'Select an event, a variable, an instance or a wire first' };
    if (found.type === 'connect') {
      const c = found.node;
      if (target && c.to.length > 1 && c.to.indexOf(target) >= 0) c.to.splice(c.to.indexOf(target), 1);
      else block.body.splice(block.body.indexOf(c), 1);
      return { ok: true, what: 'connection' };
    }
    const { node, container, kind } = found;
    const list = container.events || container.vars;
    list.splice(list.indexOf(node), 1);
    if (!list.length) block.body.splice(block.body.indexOf(container), 1);
    purge(block, kind, node.name);
    return { ok: true, what: kind === 'local' && block.type === 'CompositeBlock' ? 'instance' : 'declaration', name: node.name, kind };
  }

  /** Renames a declaration and every reference to it (connections, ECC actions, transitions). */
  function renameDecl(block, line, newName) {
    const found = findAt(block, line);
    if (!found || found.type !== 'declaration') return { error: 'Select an event, a variable or an instance to rename' };
    const name = String(newName || '').trim();
    const old = found.node.name;
    if (name === old) return { error: 'The name is the same' };
    const bad = checkName(block, name, old);
    if (bad) return { error: bad };
    found.node.name = name;
    const owner = found.kind === 'local';
    const sub = (ref) =>
      owner
        ? ref === old ? name : ref.indexOf(old + '.') === 0 ? name + ref.slice(old.length) : ref
        : ref === old ? name : ref === 'self.' + old ? 'self.' + name : ref;
    block.body.forEach((item) => {
      if (item.type !== 'Connect') return;
      item.from = sub(item.from);
      item.to = item.to.map(sub);
    });
    const word = new RegExp('(?<![\\w.])' + old + '(?!\\w)', 'g');
    eccActions(block).forEach(({ action }) => {
      if (owner && action.algorithm === old) action.algorithm = name;
      if (found.kind === 'eventOut') action.events = action.events.map((e) => (e === old ? name : e));
    });
    block.body.forEach((i) => {
      if (i.type === 'Chart')
        i.body.forEach((st) =>
          st.body.forEach((e) => {
            // transition conditions can name events and input variables
            if (e.type === 'Transition' && !owner) e.cond = String(e.cond).replace(word, name);
          }),
        );
    });
    return { ok: true, old, name, kind: found.kind };
  }

  return {
    blockOf, allowedKinds, localLabel, addDeclaration, addConnection, removeAt, renameDecl,
    findAt, declarations, checkName, eccChart, eccSteps, addEccStep, editEccStep, addEccTransition, editEccTransition, eccAction, editEccAction, addEccActionEvent, removeEccActionEvent, rankOf, IDENT,
  };
});
