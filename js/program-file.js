/*
 * The PROGRAM wrapper of a source file.
 *
 * In the editor a file is just its declarations and rungs, diagrams, charts or loops: the
 * enclosing program is implicit. On disk the same file is written the way any other
 * editor shows it:
 *
 *     PROGRAM name
 *         ...the text the editor shows, indented one level...
 *     END_PROGRAM;
 *
 * `unwrap` strips that wrapper when a file is opened and `wrap` puts it back on save, so
 * the parser and every editor module only ever see the text without it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).programFile = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const INDENT = '\t';
  // Files in these languages are wrapped; plain text and other files are left alone.
  const WRAPPED_EXTENSIONS = new Set(['il', 'ld', 'fbd', 'sfc', 'st']);

  /** Whether a file with this name is stored with a PROGRAM wrapper. */
  function appliesTo(fileName) {
    const match = /\.([^.]+)$/.exec(String(fileName || ''));
    return !!match && WRAPPED_EXTENSIONS.has(match[1].toLowerCase());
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

  /** A lowercase_snake_case PROGRAM name for a file that has none yet. */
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
   * Splits file text into the program name and the text the editor shows.
   *   { name, body, wrapped: true }   the file had PROGRAM name ... END_PROGRAM;
   *   { name: null, body: text, wrapped: false }  there is no wrapper (an older file)
   *   { name: null, body: text, wrapped: false, error }  a wrapper that is incomplete;
   *       the text is kept exactly as it is so that nothing is lost
   * Comments before PROGRAM or after END_PROGRAM; stay in the text, at its start or end.
   */
  function unwrap(text) {
    const words = codeWords(text);
    const first = words[0];
    if (!first || first.word !== 'PROGRAM') return { name: null, body: text, wrapped: false };

    const nameWord = words[1];
    if (!nameWord || !IDENT.test(nameWord.word) || /^END_PROGRAM$/.test(nameWord.word)) {
      return { name: null, body: text, wrapped: false, error: 'PROGRAM needs a name' };
    }
    let endIndex = -1;
    for (let k = words.length - 2; k >= 2; k--) {
      if (words[k].word === 'END_PROGRAM' && words[k + 1].word === ';') {
        endIndex = k;
        break;
      }
    }
    if (endIndex < 0) return { name: null, body: text, wrapped: false, error: 'missing END_PROGRAM;' };
    if (!onlyTrivia(text.slice(words[endIndex + 1].end))) {
      return {
        name: null,
        body: text,
        wrapped: false,
        error: 'only comments may follow END_PROGRAM;',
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
      name: defaultName(nameWord.word),
      body: parts.length ? parts.join('\n\n') + '\n' : '',
      wrapped: true,
    };
  }

  /** The file text for a program: the editor text indented inside PROGRAM ... END_PROGRAM;. */
  function wrap(name, body) {
    // PROGRAM identifiers use lowercase_snake_case even when the source file name
    // is lowercase-kebab-case (or an older file has a non-canonical wrapper name).
    const program = defaultName(name);
    const text = String(body).replace(/\s+$/, '');
    const inner = text
      ? text
          .split('\n')
          .map((line) => (line.trim() ? INDENT + line : ''))
          .join('\n') + '\n'
      : '';
    return 'PROGRAM ' + program + '\n' + inner + 'END_PROGRAM;\n';
  }

  return { appliesTo, defaultName, kebabCaseFileName, unwrap, wrap };
});
