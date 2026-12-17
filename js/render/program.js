/*
 * Draws a whole program (an AST) as one SVG: one block per rung, diagram, ST loop or
 * SFC chart, in source order. Variable declarations are shown in the variable table.
 *
 * renderProgram(ast, { actions, returnTransitions }) returns the SVG markup as a string.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./svg.js'),
      require('./ladder.js'),
      require('./fbd.js'),
      require('./sfc.js'),
      require('./block.js'),
      require('./holon.js'),
    );
  } else {
    const iec = (root.IEC = root.IEC || {});
    iec.program = factory(iec.svg, iec.ladder, iec.fbd, iec.sfc, iec.block, iec.holon);
  }
})(typeof self !== 'undefined' ? self : this, function (svg, ladder, fbd, sfc, block, holon) {
  'use strict';

  const { line, txt, rect } = svg;

  const LEFT = 28;
  const MIN_RUNG_WIDTH = 200;
  // Every block starts with a `RUNG name`, `DIAGRAM name` or `CHART name` label. It is the
  // graphical handle of the block: click it to select the block, then rename, delete or
  // move it. (A LOOP card carries its `LOOP name` header and is clickable as a whole.)
  const LABEL_H = 26;
  /** Extra room below a `DIAGRAM name` label before the first FBD block. */
  const FBD_LABEL_GAP = 8;
  const LABEL_CHAR_W = 8;
  // Tight to the text: the name's box ends at its last letter, so the lock / jump icon hugs it.
  const labelWidth = (text) => text.length * 7.3 + 6;
  const labelText = (kind, node) => `${kind} ${node.name}`;

  /**
   * Collects comments attached to top-level variable declarations and drawable blocks.
   * The declarations themselves are represented by the variable table, not repeated
   * above the diagram. Each CHART is one SFC block, drawn where it appears in the source.
   */
  function collect(ast, opts) {
    const declarationComments = [];
    const blocks = [];
    const types = {}; // variable name -> type name, for the FBD/LD renderers
    const customTypes = {}; // user FB type name -> interface pins
    const localDeclarations = new Map();
    ast.items.forEach((it) => {
      if (it && (it.type === 'FunctionBlockDecl' || it.type === 'FunctionDecl') && it.name)
        localDeclarations.set(String(it.name).toLowerCase(), it);
    });
    const resolveType = (name) => {
      const key = String(name || '').trim().toLowerCase();
      if (localDeclarations.has(key)) return localDeclarations.get(key);
      return opts && typeof opts.resolveType === 'function' ? opts.resolveType(name) : null;
    };
    const variables = { input: [], output: [] }; // FBD side-column declarations
    const addCustomType = (decl, alias) => {
      if (!decl || (decl.type !== 'FunctionBlockDecl' && decl.type !== 'FunctionDecl')) return;
      const pins =
        decl.type === 'FunctionDecl'
          ? { i: [], o: ['out'], function: true }
          : { i: [], o: [] };
      (decl.blocks || []).forEach((section) =>
        section.vars.forEach((v) => {
          if (decl.type === 'FunctionDecl') {
            if (section.kind === 'VAR_INPUT') pins.i.push(v.name);
            return;
          }
          if (section.kind === 'VAR_INPUT' || section.kind === 'VAR_IN_OUT')
            pins.i.push(v.name);
          if (section.kind === 'VAR_OUTPUT' || section.kind === 'VAR_IN_OUT')
            pins.o.push(v.name);
        }),
      );
      customTypes[decl.name] = pins;
      if (alias) customTypes[alias] = pins;
    };
    ast.items.forEach((it) => {
      if (it.type === 'VarBlock') {
        it.vars.forEach((v) => {
          types[v.name] = v.typeRef;
          if (it.kind === 'VAR_INPUT' || it.kind === 'VAR_IN_OUT') variables.input.push(v);
          if (it.kind === 'VAR_OUTPUT' || it.kind === 'VAR_IN_OUT') variables.output.push(v);
        });
      }
      if (it.type === 'FunctionBlockDecl') addCustomType(it);
    });
    const considerCopyCall = (name) => {
      if (name === 'copy' && !types[name]) types[name] = 'copy';
    };
    const visitCopyLadder = (list) =>
      (list || []).forEach((element) => {
        if (!element) return;
        if (element.type === 'FunCall') considerCopyCall(element.instance);
        else if (element.type === 'FbCall') considerCopyCall(element.name);
        if (element.body) visitCopyLadder(element.body);
        if (element.branches) element.branches.forEach((branch) => visitCopyLadder(branch.body));
      });
    ast.items.forEach((item) => {
      if (item.type === 'Diagram') {
        (item.body || []).forEach((statement) => {
          if (statement.type === 'FbCall') considerCopyCall(statement.name);
        });
      } else if (item.type === 'Rung') visitCopyLadder(item.body);
    });
    // Automatic project lookup: custom block/function interfaces may be declared in another file.
    if (opts && typeof opts.resolveType === 'function') {
      Object.keys(types).forEach((name) => {
        const typeRef = String(types[name] || '').trim();
        const base = typeRef.replace(/^array\s*\[[^\]]+\]\s+of\s+/i, '').trim();
        if (!base || customTypes[base] || customTypes[typeRef]) return;
        const declaration = opts.resolveType(base);
        if (declaration && declaration.type === 'FunctionBlockDecl') addCustomType(declaration, base);
      });
      const considerCall = (name) => {
        if (!name || types[name]) return;
        const declaration = opts.resolveType(name);
        if (!declaration || declaration.type !== 'FunctionDecl') return;
        types[name] = name;
        addCustomType(declaration, name);
      };
      const visitLadder = (list) =>
        (list || []).forEach((element) => {
          if (!element) return;
          if (element.type === 'FunCall') considerCall(element.instance);
          else if (element.type === 'FbCall') considerCall(element.name);
          if (element.body) visitLadder(element.body);
          if (element.branches) element.branches.forEach((branch) => visitLadder(branch.body));
        });
      ast.items.forEach((item) => {
        if (item.type === 'Diagram') {
          (item.body || []).forEach((statement) => {
            if (statement.type === 'FbCall') considerCall(statement.name);
          });
        } else if (item.type === 'Rung') visitLadder(item.body);
      });
    }
    ladder.setTypes(types);
    if (block && block.setCustomTypes) block.setCustomTypes(customTypes);
    ast.items.forEach((it) => {
      if (it.type === 'VarBlock') {
        // Keep comments visible, but leave the variable overview to the table.
        declarationComments.push(...commentGroupsOf(it));
      } else if (it.type === 'StructType' ||
        it.type === 'EnumType' ||
        it.type === 'DerivedType' ||
        it.type === 'FunctionBlockDecl') {
        // not drawn
      } else if (it.type === 'Chart') {
        blocks.push({
          kind: 'sfc',
          node: it,
          steps: it.body.filter((n) => n.type === 'Step'),
          joins: it.body.filter((n) => n.type === 'JoinTransition'),
        });
      } else if (it.type === 'Diagram') {
        const fbdOpts = Object.assign({}, opts, {
          variables,
          resolveType,
          wireJumps: jumpsFor(opts, it.name),
        });
        blocks.push({ kind: 'diagram', node: it, layout: fbd.layoutFbd(it, types, fbdOpts) });
      } else if (it.type === 'Loop') {
        blocks.push({ kind: 'loop', node: it });
      } else if (HOLON_KINDS[it.type]) {
        blocks.push({ kind: 'holon', node: it });
      } else {
        blocks.push({ kind: 'rung', node: it, plan: ladder.gridRung(it.body) });
      }
    });
    return { declarationComments, blocks };
  }

  const COMMENT_LINE_H = 18;
  // Comment text uses a 12px monospace font. Eight pixels per column is a
  // conservative estimate that prevents long lines being clipped.
  const COMMENT_CHAR_W = 8;
  // Match the text editor's four-column tab stops inside comment text.
  const COMMENT_TAB_COLUMNS = 4;

  /** Comment lines of a node, formatted for display above its diagram block. */
  function commentsOf(node) {
    return commentGroupsOf(node).reduce((out, group) => out.concat(group.lines), []);
  }

  /**
   * Keep each source comment as one editable SVG group. A multiline block comment has
   * multiple visual rows, but all of them edit the same AST comment entry.
   */
  function commentGroupsOf(node) {
    const groups = [];
    const add = (slot, index, comment) => {
      const ranges = node._commentRanges && node._commentRanges[slot];
      const range = ranges && ranges[index];
      const startLine = range && range.startLine ? range.startLine : node.line;
      const endLine = range && range.endLine ? range.endLine : startLine;
      if (typeof comment === 'string') {
        groups.push({
          ownerLine: node.line,
          startLine,
          endLine,
          slot,
          index,
          kind: 'line',
          lines: [`//${comment}`],
        });
      } else if (comment && comment.kind === 'block') {
        groups.push({
          ownerLine: node.line,
          startLine,
          endLine,
          slot,
          index,
          kind: 'block',
          lines: comment.text.split('\n'),
        });
      }
    };
    (node.leading || []).forEach((comment, index) => add('leading', index, comment));
    if (node.trailing !== undefined && node.trailing !== null) add('trailing', 0, node.trailing);
    (node.dangling || []).forEach((comment, index) => add('dangling', index, comment));
    return groups;
  }

  /** Height taken by the comment lines above a block (0 when there are none). */
  const commentsHeight = (lines) => (lines.length ? lines.length * COMMENT_LINE_H + 6 : 0);

  /** Count visible monospace columns, expanding literal tabs to four-column stops. */
  function commentColumns(text) {
    let columns = 0;
    for (const character of String(text)) {
      if (character === '\t') columns += COMMENT_TAB_COLUMNS - (columns % COMMENT_TAB_COLUMNS);
      else columns += 1;
    }
    return columns;
  }

  /** Approximate width from the exact comment text, including its literal spaces and tabs. */
  const commentsWidth = (groups) =>
    groups.length
      ? Math.max(...groups.flatMap((group) => group.lines.map(commentColumns))) * COMMENT_CHAR_W + 8
      : 0;

  /** The comment lines, one text row each, starting at y. */
  function drawComments(groups, x, y) {
    let row = 0;
    return groups.map((group) => {
      const start = row;
      row += group.lines.length;
      const attrs =
        `class="diagram-comment" data-comment-owner-line="${group.ownerLine}" ` +
        `data-comment-start-line="${group.startLine}" data-comment-end-line="${group.endLine}" ` +
        `data-comment-slot="${group.slot}" data-comment-index="${group.index}" ` +
        `data-comment-kind="${group.kind}" tabindex="0" role="button" ` +
        `aria-label="Edit comment" title="Double-click to edit comment"`;
      return (
        `<g ${attrs}>` +
        group.lines
          .map((text, index) =>
            txt(
              x,
              y + 12 + (start + index) * COMMENT_LINE_H,
              text,
              'diagram-comment-text',
              'start',
              true,
            ),
          )
          .join('') +
        '</g>'
      );
    }).join('');
  }

  /** Draws a rung between two vertical power rails. Returns the SVG and the next free y. */
  function drawRung(block, y, rightRail) {
    const r = block.node;
    const s = block.layout;
    const commentGroups = commentGroupsOf(r);
    const lines = commentGroups.reduce((all, group) => all.concat(group.lines), []);
    const ch = commentsHeight(lines);
    const label = labelText('RUNG', r);
    const railTop = y + ch + LABEL_H;
    const wireY = railTop + 10 + s.up;
    const bottom = wireY + s.down + 16;
    ladder.resetEnds(LEFT);
    const body = s.draw(LEFT + 6, wireY);
    const textW = commentsWidth(commentGroups) + 4;
    // The label, the comment (if any) and a strip along the left rail make the rung clickable.
    const out =
      svg.blockFrame(r.line, LEFT - 14, y - 2, rightRail - LEFT + 28, bottom - y + 8) +
      `<g class="rt" data-rung="${r.line}">` +
      (lines.length ? rect('rhit', LEFT - 4, y, textW, ch - 4, 4) : '') +
      rect('rhit', LEFT - 4, y + ch, labelWidth(label), LABEL_H - 4, 4) +
      rect('rhit rrail', LEFT - 7, railTop, 14, bottom - railTop, 4) +
      drawComments(commentGroups, LEFT, y) +
      txt(LEFT, y + ch + 17, label, 'b', 'start') +
      '</g>' +
      line(LEFT, railTop, LEFT, bottom, 'r') +
      line(rightRail, railTop, rightRail, bottom, 'r') +
      line(LEFT, wireY, LEFT + 6, wireY) +
      body +
      ladder.railEnds(s, LEFT + 6 + s.w, rightRail, wireY) +
      ladder.nodesSvg(s, r.line, LEFT, rightRail, wireY);
    return { out, y: bottom + 26 };
  }

  /** Line jumps of one diagram or block: its own setting (opts.wireJumpOverrides) or the global one. */
  const jumpsFor = (opts, name) => {
    const own = opts && opts.wireJumpOverrides;
    if (own && Object.prototype.hasOwnProperty.call(own, name)) return !!own[name];
    return opts && opts.wireJumps;
  };

  const HOLON_KINDS = { BasicBlock: 'BASIC', CompositeBlock: 'COMPOSITE', ServiceBlock: 'SERVICE' };

  /** A BASIC, COMPOSITE or SERVICE block: its label (the handle of the block), then the drawing. */
  function drawHolon(block, y, opts) {
    const node = block.node;
    const comments = commentsOf(node);
    const commentGroups = commentGroupsOf(node);
    const ch = commentsHeight(comments);
    const label = labelText(HOLON_KINDS[node.type], node);
    const drawing = holon.renderHolon(node, {
      layoutDocument: opts && opts.hdLayoutDocument,
      resolveBlock: opts && opts.resolveBlock,
      resolveProgram: opts && opts.resolveProgram,
      resolveType: opts && opts.resolveType,
      wireJumps: jumpsFor(opts, node.name),
    });
    const top = y + ch + LABEL_H;
    const contentW = Math.max(drawing.w, commentsWidth(commentGroups), labelWidth(label));
    return {
      out:
        svg.blockFrame(node.line, LEFT - 14, y + ch - 2, contentW + 24, top + drawing.h - y - ch + 8) +
        drawComments(commentGroups, LEFT, y) +
        svg.lineGroup(
          node.line,
          svg.hit(LEFT - 4, y + ch, labelWidth(label), LABEL_H - 4) + txt(LEFT, y + ch + 17, label, 'b', 'start'),
        ) +
        `<g transform="translate(${LEFT} ${top})">${drawing.out}</g>`,
      y: top + drawing.h + 28,
      w: LEFT + contentW,
    };
  }

  /**
   * The layout options for the charts of one file: the shared ones plus one gutter, the widest
   * any chart needs, so every chart's spine sits at the same x.
   */
  function sfcOptions(opts, blocks) {
    const style = opts && opts.returnTransitions;
    const gutter = Math.max(
      0,
      ...blocks.filter((b) => b.kind === 'sfc').map((b) => sfc.gutterOf(b.steps, b.joins, style)),
    );
    return Object.assign({}, opts, { gutter });
  }

  function drawLoop(block, y) {
    const node = block.node;
    const comments = commentsOf(node);
    const commentGroups = commentGroupsOf(node);
    const commentH = commentsHeight(comments);
    const source = (node.source || '').replace(/^\s*\n/, '').replace(/\n[ \t]*$/, '');
    const rawLines = source ? source.split('\n') : [];
    const indents = rawLines
      .filter((line) => line.trim())
      .map((line) => (line.match(/^[ \t]*/) || [''])[0].length);
    const commonIndent = indents.length ? Math.min(...indents) : 0;
    const codeLines = rawLines.map((line) => line.slice(Math.min(commonIndent, line.length)));
    const header = `LOOP ${node.name}`;
    const width = Math.max(
      180,
      (Math.max(header.length, ...codeLines.map((line) => line.length)) + 4) * 7.3 + 24,
    );
    const top = y + commentH;
    const height = 40 + Math.max(1, codeLines.length) * 18 + 12;
    const inner =
      txt(LEFT + 12, top + 22, header, 'b', 'start') +
      (codeLines.length
        ? codeLines.map((line, i) => txt(LEFT + 24, top + 44 + i * 18, line, '', 'start')).join('')
        : txt(LEFT + 24, top + 44, '(empty)', 'm', 'start'));
    // The whole card is the handle of the loop.
    return {
      out:
        svg.blockFrame(node.line, LEFT - 8, top - 4, width + 16, height + 8) +
        drawComments(commentGroups, LEFT, y) +
        svg.lineGroup(node.line, svg.hit(LEFT, top, width, height) + rect('bx', LEFT, top, width, height, 4) + inner),
      y: top + height + 24,
      w: LEFT + Math.max(width, commentsWidth(commentGroups)),
    };
  }

  function renderProgram(ast, opts) {
    ladder.setNodes(!!(opts && opts.nodes));
    const { declarationComments, blocks } = collect(ast, opts);
    // All rungs share one column grid, so that contacts, blocks and coils line up.
    const rungs = blocks.filter((b) => b.kind === 'rung');
    const grid = ladder.gridColumns(
      rungs.map((b) => b.plan),
      MIN_RUNG_WIDTH,
    );
    rungs.forEach((b) => (b.layout = b.plan.layout(grid)));
    // The gap to the right rail mirrors the one between the left rail and the first contact.
    const rightRail = LEFT + 6 + grid.W + 6;
    const sfcOpts = sfcOptions(opts, blocks);
    let y = 12;
    let out = '';
    // Variable declarations are shown in the drawer above the diagram, not here.
    // Preserve any comments attached to those declarations without repeating the VAR rows.
    const declarationCommentLines = declarationComments.reduce((all, group) => all.concat(group.lines), []);
    let drawnW = LEFT + commentsWidth(declarationComments);
    if (declarationCommentLines.length) {
      out += drawComments(declarationComments, LEFT, y);
      y += commentsHeight(declarationCommentLines) + 10;
    }

    blocks.forEach((b) => {
      if (b.kind === 'rung') {
        const drawn = drawRung(b, y, rightRail);
        out += drawn.out;
        y = drawn.y;
        drawnW = Math.max(drawnW, LEFT + commentsWidth(commentGroupsOf(b.node)));
        return;
      }
      if (b.kind === 'holon') {
        const drawn = drawHolon(b, y, opts);
        out += drawn.out;
        y = drawn.y;
        drawnW = Math.max(drawnW, drawn.w);
        return;
      }
      if (b.kind === 'loop') {
        const drawn = drawLoop(b, y);
        out += drawn.out;
        y = drawn.y;
        drawnW = Math.max(drawnW, drawn.w);
        return;
      }
      const layout =
        b.kind === 'sfc' ? sfc.layoutSfc(b.steps, b.joins, sfcOpts) : b.layout;
      // Every comment above the chart's steps (or the diagram) is stacked above the drawing.
      // A chart's own comments come first, then those of its steps and joins.
      const commentGroups =
        b.kind === 'sfc'
          ? commentGroupsOf(b.node).concat(
              b.steps.concat(b.joins).reduce((acc, n) => acc.concat(commentGroupsOf(n)), []),
            )
          : commentGroupsOf(b.node);
      const lines = commentGroups.reduce((all, group) => all.concat(group.lines), []);
      const ch = commentsHeight(lines);
      // Keep the chart's left edge fixed beneath its comment block. Comments may widen the
      // surrounding frame, but must never recenter the drawing when actions are hidden/shown.
      const label = labelText(b.kind === 'sfc' ? 'CHART' : 'DIAGRAM', b.node);
      const contentW = Math.max(layout.w, commentsWidth(commentGroups), labelWidth(label));
      const chartX = LEFT;
      const labelGap = b.kind === 'diagram' ? FBD_LABEL_GAP : 0;
      const contentTop = y + ch + LABEL_H + labelGap;
      out +=
        svg.blockFrame(b.node.line, LEFT - 14, y + ch - 2, contentW + 24, LABEL_H + labelGap + layout.h + 8) +
        drawComments(commentGroups, LEFT, y) +
        svg.lineGroup(
          b.node.line,
          svg.hit(LEFT - 4, y + ch, labelWidth(label), LABEL_H - 4) +
            txt(LEFT, y + ch + 17, label, 'b', 'start'),
        ) +
        layout.draw(chartX, contentTop);
      y += ch + LABEL_H + labelGap + layout.h + 28;
      drawnW = Math.max(drawnW, LEFT + contentW);
    });
    if (!blocks.length) out += txt(LEFT, y + 20, 'No logic blocks yet.', 'm', 'start');

    ladder.setNodes(false);
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(rightRail, drawnW) + 24}" ` +
      `height="${y + 10}">${out}</svg>`
    );
  }

  return { renderProgram };
});
