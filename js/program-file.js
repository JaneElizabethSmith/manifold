/*
 * The POU wrapper of a source file.
 *
 * In the editor a file is normally its declarations and rungs, diagrams, charts or loops:
 * the enclosing POU is hidden. On disk the same file is written the way any other
 * editor shows it, as one of:
 *
 *     PROGRAM name
 *         ...the text the editor shows, indented one level...
 *     END_PROGRAM;
 *
 *     FUNCTION_BLOCK name
 *         ...
 *     END_FUNCTION_BLOCK;
 *
 *     FUNCTION name
 *         ...
 *     END_FUNCTION;
 *
 * The extension chooses the language (.ld, .fbd, .sfc, .st, .il), while the outer
 * wrapper chooses the POU kind and its name. `unwrap` strips the wrapper when a file is
 * opened with the wrapper hidden and `wrap` puts it back on save. The editor can also
 * show the wrapper in the text area; then the text is parsed and printed directly.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).programFile = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const INDENT = '\t';
  const POU_KINDS = ['PROGRAM', 'FUNCTION_BLOCK', 'FUNCTION'];
  const END_KEYWORDS = {
    PROGRAM: 'END_PROGRAM',
    FUNCTION_BLOCK: 'END_FUNCTION_BLOCK',
    FUNCTION: 'END_FUNCTION',
  };
  // Files in these languages are wrapped; plain text and other files are left alone.
  const WRAPPED_EXTENSIONS = new Set(['il', 'ld', 'fbd', 'sfc', 'st']);

  /** Whether a file with this name is stored with a POU wrapper. */
  function appliesTo(fileName) {
    const match = /\.([^.]+)$/.exec(String(fileName || ''));
    return !!match && WRAPPED_EXTENSIONS.has(match[1].toLowerCase());
  }

  /** The canonical wrapper keyword, or null when `kind` is not a supported POU kind. */
  function normalizeKind(kind) {
    const value = String(kind || '').trim().toUpperCase();
    return POU_KINDS.includes(value) ? value : null;
  }

  /** The closing keyword for a POU kind, for example `END_FUNCTION_BLOCK`. */
  function endKeyword(kind) {
    return END_KEYWORDS[normalizeKind(kind)] || null;
  }

  /**
   * Canonical file-name form: lowercase-kebab-case, with a lowercase extension.
   * The final extension is kept separate so names such as `hello-world-type.decl`
   * retain their language/type suffix.
   */
  function kebabCaseFileName(fileName) {
    const value = String(fileName || '').trim();
    const match = /^(.*?)(\.[^.]+)?$/.exec(value);
    let stem = match ? match[1] : value;
    let extension = (match && match[2]) || '';
    if (!stem && extension) {
      stem = extension.slice(1);
      extension = '';
    }
    const base = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (base || 'untitled') + extension.toLowerCase();
  }

  /** A lowercase_snake_case POU name for a file that has none yet. */
  function defaultName(fileName) {
    const base = String(fileName || '')
      .replace(/^.*[\\/]/, '')
      .replace(/\.[^.]*$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!base) return 'program';
    return /^[a-z_]/.test(base) ? base : '_' + base;
  }

  /**
   * Finds the words that are real code (not inside a // or (* *) comment) and returns
   * { word, start, end } for each identifier-like word, so keywords can be located
   * without being fooled by comments.
   */
  function codeWords(text) {
    const words = [];
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === '/' && text[i + 1] === '/') {
        while (i < text.length && text[i] !== '\n') i++;
      } else if (c === '(' && text[i + 1] === '*') {
        const close = text.indexOf('*)', i + 2);
        i = close < 0 ? text.length : close + 2;
      } else if (/[A-Za-z_]/.test(c)) {
        const start = i;
        while (i < text.length && /[A-Za-z0-9_]/.test(text[i])) i++;
        words.push({ word: text.slice(start, i), start, end: i });
      } else if (c === ';' || c === ':') {
        words.push({ word: c, start: i, end: i + 1 });
        i++;
      } else i++;
    }
    return words;
  }

  /** True when `text` holds only whitespace and comments. */
  function onlyTrivia(text) {
    let i = 0;
    while (i < text.length) {
      if (/\s/.test(text[i])) i++;
      else if (text[i] === '/' && text[i + 1] === '/') {
        while (i < text.length && text[i] !== '\n') i++;
      } else if (text[i] === '(' && text[i + 1] === '*') {
        const close = text.indexOf('*)', i + 2);
        if (close < 0) return false;
        i = close + 2;
      } else return false;
    }
    return true;
  }

  /** Removes the indentation that all non-blank lines share. */
  function dedent(text) {
    const lines = text.split('\n');
    let common = null;
    lines.forEach((line) => {
      if (!line.trim()) return;
      const lead = /^[ \t]*/.exec(line)[0];
      if (common === null) common = lead;
      else {
        let n = 0;
        while (n < common.length && n < lead.length && common[n] === lead[n]) n++;
        common = common.slice(0, n);
      }
    });
    if (!common) return text;
    return lines.map((line) => (line.startsWith(common) ? line.slice(common.length) : line)).join('\n');
  }

  /**
   * Splits file text into the POU kind/name and the text the editor shows.
   *   { kind, name, body, wrapped: true }   the file had KIND name ... END_KIND;
   *   { kind: null, name: null, body: text, wrapped: false }  there is no wrapper (an older file)
   *   { kind: null, name: null, body: text, wrapped: false, error }  a wrapper that is incomplete;
   *       the text is kept exactly as it is so that nothing is lost
   * Comments before the wrapper or after its end stay in the text, at its start or end.
   */
  function unwrap(text) {
    const words = codeWords(text);
    const first = words[0];
    if (!first || !POU_KINDS.includes(first.word))
      return { kind: null, name: null, body: text, wrapped: false };

    const kind = first.word;
    const endKw = END_KEYWORDS[kind];
    const nameWord = words[1];
    if (!nameWord || !IDENT.test(nameWord.word) || /^END_/.test(nameWord.word)) {
      return {
        kind: null,
        name: null,
        body: text,
        wrapped: false,
        error: kind + ' needs a name',
      };
    }
    let endIndex = -1;
    for (let k = words.length - 2; k >= 2; k--) {
      if (words[k].word === endKw && words[k + 1].word === ';') {
        endIndex = k;
        break;
      }
    }
    if (endIndex < 0) {
      return {
        kind: null,
        name: null,
        body: text,
        wrapped: false,
        error: 'missing ' + endKw + ';',
      };
    }
    if (!onlyTrivia(text.slice(words[endIndex + 1].end))) {
      return {
        kind: null,
        name: null,
        body: text,
        wrapped: false,
        error: 'only comments may follow ' + endKw + ';',
      };
    }

    const head = text.slice(0, first.start).trim();
    const inner = text.slice(nameWord.end, words[endIndex].start).replace(/^[ \t]*\r?\n/, '');
    const tail = text.slice(words[endIndex + 1].end).trim();
    const parts = [];
    if (head) parts.push(head);
    const body = dedent(inner).replace(/\s+$/, '');
    if (body) parts.push(body);
    if (tail) parts.push(tail);
    return {
      kind,
      name: defaultName(nameWord.word),
      body: parts.length ? parts.join('\n\n') + '\n' : '',
      wrapped: true,
    };
  }

  /**
   * The file text for a POU: the editor text indented inside KIND ... END_KIND;.
   * `wrap(kind, name, body)` writes the chosen POU kind; the two-argument form
   * `wrap(name, body)` is kept for older callers and writes a PROGRAM wrapper.
   */
  function wrap(kindOrName, nameOrBody, maybeBody) {
    let kind = 'PROGRAM';
    let name;
    let body;
    if (maybeBody === undefined) {
      name = kindOrName;
      body = nameOrBody;
    } else {
      const normalized = normalizeKind(kindOrName);
      if (!normalized) throw new Error('unknown POU kind: ' + kindOrName);
      kind = normalized;
      name = nameOrBody;
      body = maybeBody;
    }
    const endKw = END_KEYWORDS[kind];
    // POU identifiers use lowercase_snake_case even when the source file name
    // is lowercase-kebab-case (or an older file has a non-canonical wrapper name).
    const identifier = defaultName(name);
    const text = String(body == null ? '' : body).replace(/\s+$/, '');
    const inner = text
      ? text
          .split('\n')
          .map((line) => (line.trim() ? INDENT + line : ''))
          .join('\n') + '\n'
      : '';
    return kind + ' ' + identifier + '\n' + inner + endKw + ';\n';
  }

  return {
    POU_KINDS,
    END_KEYWORDS,
    appliesTo,
    defaultName,
    endKeyword,
    kebabCaseFileName,
    normalizeKind,
    unwrap,
    wrap,
  };
});
