/*
 * Syntax highlighting for the text editor (the source textarea).
 *
 * A textarea cannot colour its own text, so this module paints a read-only copy of the
 * source in a <pre> layer that sits behind the textarea (styles/main.css makes the
 * textarea's own text transparent and keeps its caret). The layer is rebuilt on every
 * edit and scrolls with the textarea, so both always show the same characters.
 *
 * Three token classes are painted: keywords (purple), types (teal) and comments (green).
 * Everything else keeps the normal text colour. Tokenizing is deliberately tolerant: it
 * runs on every intermediate state while a person is typing, so it never throws and just
 * treats unfinished strings or block comments as running to the end of their line or text.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).highlight = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Structural words, instructions and the ST control words (inside raw LOOP bodies).
  const KEYWORDS = [
    // declarations and program structure
    'VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR_GLOBAL', 'VAR_EXTERNAL', 'VAR_CONST',
    'RETAIN', 'PERSISTENT', 'END_VAR', 'AT',
    'TYPE', 'END_TYPE', 'STRUCT', 'END_STRUCT',
    'FUNCTION_BLOCK', 'END_FUNCTION_BLOCK',
    'PROGRAM', 'END_PROGRAM',
    // rungs, diagrams, charts, loops and holon blocks
    'RUNG', 'END_RUNG', 'DIAGRAM', 'END_DIAGRAM', 'LOOP', 'END_LOOP',
    'CHART', 'END_CHART', 'INITIAL', 'STEP', 'END_STEP', 'TRANSITION', 'TO', 'WHEN', 'FROM',
    'ACTION', 'END_ACTION', 'SCOPE', 'END_SCOPE', 'FOR',
    'BRANCH', 'END_BRANCH', 'JOIN', 'SPLIT', 'END_SPLIT',
    'EVENT_INPUT', 'EVENT_OUTPUT', 'END_EVENT', 'CONNECT',
    'BASIC', 'END_BASIC', 'COMPOSITE', 'END_COMPOSITE', 'SERVICE', 'END_SERVICE', 'FUN',
    // ladder instructions
    'XIC', 'XIO', 'XIP', 'XIN', 'NOT', 'NMI', 'NMO', 'RISING', 'FALLING',
    'OTE', 'OTD', 'OTL', 'OTU', 'OTP', 'OTN',
    'ADD', 'SUB', 'MUL', 'DIV', 'EQ', 'NEQ', 'GRT', 'GEQ', 'LES', 'LEQ', 'RES', 'MOV',
    // structured text
    'IF', 'THEN', 'ELSIF', 'ELSE', 'END_IF', 'CASE', 'OF', 'END_CASE',
    'WHILE', 'DO', 'END_WHILE', 'REPEAT', 'UNTIL', 'END_REPEAT', 'BY',
    'EXIT', 'CONTINUE', 'RETURN', 'AND', 'OR', 'XOR', 'MOD', 'TRUE', 'FALSE',
    // project files (.iec)
    'CONFIGURATION', 'END_CONFIGURATION', 'RESOURCE', 'END_RESOURCE', 'ON',
    'TASK', 'DEVICE', 'END_DEVICE', 'APPLICATION', 'END_APPLICATION', 'MAP',
    'SYSTEM', 'END_SYSTEM', 'WITH',
  ];

  // Elementary data types, array types and the standard function-block types.
  const TYPES = [
    'BOOL', 'SINT', 'INT', 'DINT', 'LINT', 'USINT', 'UINT', 'UDINT', 'ULINT',
    'BYTE', 'WORD', 'DWORD', 'LWORD', 'REAL', 'LREAL', 'TIME', 'STRING', 'WSTRING', 'ARRAY',
    'TON', 'TOF', 'TP', 'RTO', 'TONR', 'TOFR', 'RTOR',
    'CTU', 'CTD', 'CTUD', 'R_TRIG', 'F_TRIG', 'SR', 'RS',
  ];

  // IEC 61499 event types are written in lower case, so they match exactly.
  const EVENT_TYPES = ['manage', 'call', 'respond'];

  const KEYWORD_SET = new Set(KEYWORDS);
  const TYPE_SET = new Set(TYPES);
  const EVENT_TYPE_SET = new Set(EVENT_TYPES);

  /** The token class of an identifier, or null when it is ordinary text. */
  function classify(word) {
    if (KEYWORD_SET.has(word.toUpperCase())) return 'keyword';
    if (TYPE_SET.has(word.toUpperCase())) return 'type';
    if (EVENT_TYPE_SET.has(word)) return 'type';
    return null;
  }

  const isDigit = (ch) => ch >= '0' && ch <= '9';
  const isIdentStart = (ch) =>
    (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
  const isIdentPart = (ch) => isIdentStart(ch) || isDigit(ch);

  const CLASS_OF = { keyword: 'hl-kw', type: 'hl-type', comment: 'hl-comment' };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /**
   * Splits `text` into segments that together cover it exactly, each with a `kind` of
   * 'keyword', 'type', 'comment' or null (ordinary text).
   */
  function tokenize(text) {
    const value = String(text == null ? '' : text);
    const out = [];
    let plain = '';
    let i = 0;
    const n = value.length;

    const flush = () => {
      if (plain) {
        out.push({ kind: null, text: plain });
        plain = '';
      }
    };
    const push = (kind, part) => {
      flush();
      out.push({ kind, text: part });
    };

    while (i < n) {
      const ch = value[i];

      // // line comment, to the end of the line
      if (ch === '/' && value[i + 1] === '/') {
        let j = value.indexOf('\n', i);
        if (j < 0) j = n;
        push('comment', value.slice(i, j));
        i = j;
        continue;
      }

      // (* ... *) block comment; an unfinished one runs to the end of the text
      if (ch === '(' && value[i + 1] === '*') {
        const close = value.indexOf('*)', i + 2);
        const end = close < 0 ? n : close + 2;
        push('comment', value.slice(i, end));
        i = end;
        continue;
      }

      // String literal: skipped so keywords and comment starters inside it stay inert.
      // Doubled quotes and $-escapes are skipped; an unfinished string ends the line.
      if (ch === "'" || ch === '"') {
        let j = i + 1;
        let closed = false;
        while (j < n) {
          const q = value[j];
          if (q === '\n') break;
          if (q === '$') {
            // A $-escape hides the next character; a trailing $ ends the line.
            if (value[j + 1] === undefined || value[j + 1] === '\n') break;
            j += 2;
            continue;
          }
          if (q === ch) {
            if (value[j + 1] === ch) {
              j += 2;
              continue;
            }
            j++;
            closed = true;
            break;
          }
          j++;
        }
        let end = j;
        if (!closed) {
          const newline = value.indexOf('\n', i);
          end = newline < 0 ? n : newline;
        }
        plain += value.slice(i, end);
        i = end;
        continue;
      }

      if (isIdentStart(ch)) {
        let j = i + 1;
        while (j < n && isIdentPart(value[j])) j++;
        const word = value.slice(i, j);
        const kind = classify(word);
        if (kind) push(kind, word);
        else plain += word;
        i = j;
        continue;
      }

      plain += ch;
      i++;
    }
    flush();
    return out;
  }

  /** The highlighted HTML of `text`, ready for the backdrop layer's innerHTML. */
  function highlightHtml(text) {
    return tokenize(text)
      .map((segment) =>
        segment.kind
          ? `<span class="${CLASS_OF[segment.kind]}">${esc(segment.text)}</span>`
          : esc(segment.text),
      )
      .join('');
  }

  /**
   * Creates the highlight layer for `ed.els.src` and keeps it in sync. Returns
   * { refresh, syncScroll, layer }; without a DOM the functions do nothing, so the module
   * stays safe in tests and other hosts.
   */
  function install(ed) {
    const src = ed && ed.els ? ed.els.src : null;
    const api = { refresh() {}, syncScroll() {}, layer: null };
    if (!src) return api;

    const host = src.parentNode;
    const doc = src.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (host && doc && typeof doc.createElement === 'function' && typeof host.insertBefore === 'function') {
      api.layer = doc.createElement('pre');
      api.layer.className = 'src-highlight';
      api.layer.setAttribute('aria-hidden', 'true');
      host.insertBefore(api.layer, src);
    }

    api.syncScroll = () => {
      if (!api.layer) return;
      api.layer.scrollTop = src.scrollTop || 0;
      api.layer.scrollLeft = src.scrollLeft || 0;
    };
    // update() runs for layout and selection changes too; repaint only a changed source.
    let painted = null;
    api.refresh = () => {
      if (!api.layer || src.value === painted) return;
      painted = src.value;
      api.layer.innerHTML = highlightHtml(src.value);
      api.syncScroll();
    };

    if (typeof src.addEventListener === 'function') {
      src.addEventListener('input', api.refresh);
      src.addEventListener('scroll', api.syncScroll);
    }
    api.refresh();
    return api;
  }

  return { install, tokenize, highlightHtml, KEYWORDS, TYPES, EVENT_TYPES };
});
