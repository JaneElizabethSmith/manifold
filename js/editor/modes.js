/*
 * Editor modes: which toolbar controls are shown for which IEC language.
 *
 *   ld   ladder controls only
 *   fbd  function block diagram controls only
 *   sfc  sequential function chart controls only
 *   st   Structured Text source with read-only previews for named LOOP blocks
 *   hd   Holon Diagram: IEC 61499 BASIC, COMPOSITE and SERVICE blocks
 *   proj Project File: a .iec file (project.iec), the IEC 61131 configuration or the IEC 61499 system
 *   decl Declaration File: graphical editor for user-defined types and global variables in .decl files
 *   text Plain text, the default mode: no IEC-specific toolbar controls or diagram preview
 *
 * The page marks a control (or a group of controls) with `data-modes="ld sfc"`: it is
 * shown in exactly those modes. A control without `data-modes` is shown in every mode
 * except plain text.
 *
 * Loading a file picks the mode from its extension. Files without a language of their own
 * (including .il files) open as plain text, the default mode, and may switch mode by hand
 * (the mode select in the header); the other extensions fix the mode.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).modes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT = 'text';
  const MODES = ['ld', 'fbd', 'sfc', 'st', 'hd', 'proj', 'decl', 'text'];
  // Extensions that name a mode directly. `.iec` is the project file, whose mode is called proj.
  const EXTENSION_MODES = { ld: 'ld', fbd: 'fbd', sfc: 'sfc', st: 'st', hd: 'hd', iec: 'proj', decl: 'decl' };

  /** Text for the mode select. */
  const LABELS = {
    ld: 'Ladder Diagram (LD)',
    fbd: 'Function Block Diagram (FBD)',
    sfc: 'Sequential Function Chart (SFC)',
    st: 'Structured Text (ST)',
    hd: 'Holon Diagram (HD)',
    proj: 'Project File',
    decl: 'Declaration File',
    text: 'Plain Text',
  };

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

  /** Status text of a project file: what the IEC 61131 configuration or IEC 61499 system holds. */
  function projectStatus(c) {
    if (!c) return 'OK';
    if (c.model === 'system')
      return `OK. IEC 61499 system: ${plural(c.devices, 'device')}, ${plural(c.resources, 'resource')}, ${plural(c.applications, 'application')}`;
    return `OK. IEC 61131 configuration: ${plural(c.resources, 'resource')}, ${plural(c.tasks, 'task')}, ${plural(c.programs, 'program instance')}`;
  }

  /** Status text for a successfully parsed document in the active editor mode. */
  function statusText(mode, counts) {
    if (mode === 'ld') return `OK. ${counts.rungs} rungs`;
    if (mode === 'fbd') return `OK. ${counts.diagrams} diagrams`;
    if (mode === 'sfc')
      return counts.charts === undefined
        ? `OK. ${counts.steps} steps`
        : `OK. ${counts.charts} ${counts.charts === 1 ? 'chart' : 'charts'}, ${counts.steps} steps`;
    if (mode === 'st') return `OK. ${counts.loops || 0} loops`;
    if (mode === 'hd') return `OK. ${counts.blocks || 0} ${counts.blocks === 1 ? 'block' : 'blocks'}`;
    if (mode === 'proj') return projectStatus(counts.project);
    if (mode === 'decl') {
      const types = counts.types || 0;
      const variables = counts.globalVariables || 0;
      return `OK. ${plural(types, 'type')}, ${plural(variables, 'global variable')}`;
    }
    if (mode === 'text') return 'Plain text';
    return 'OK';
  }

  /** The mode for a file name, or null when the name has no extension. */
  function modeForFile(name) {
    const match = /\.([^.]+)$/.exec(String(name || ''));
    if (!match) return String(name || '').trim() ? 'text' : null;
    const extension = match[1].toLowerCase();
    return EXTENSION_MODES[extension] || 'text';
  }

  /** Whether the mode may be switched by hand: only for a file opened as plain text. */
  function canToggle(fileMode) {
    return fileMode === DEFAULT;
  }

  /** Whether a control marked `data-modes="<attr>"` is shown in `mode`. */
  function isVisible(mode, attr) {
    if (mode === 'text') return false;
    if (attr === null || attr === undefined) return true;
    const list = String(attr).split(/\s+/).filter(Boolean);
    return list.includes(mode);
  }

  /** Builds the mode state on the page: `ed.mode`, and the select in the header. */
  function install(ed) {
    const { els } = ed;
    const doc = els.bar.ownerDocument;
    const items = Array.from(doc.querySelectorAll('[data-modes]'));
    const groups = Array.from(els.bar.querySelectorAll(':scope > .grp'));
    let mode = DEFAULT; // the mode in use
    let fileMode = DEFAULT; // the mode of the loaded file's extension; plain text may switch freely
    let fileName = null;

    els.mode.innerHTML = '';
    MODES.forEach((m) => {
      const option = doc.createElement('option');
      option.value = m;
      option.textContent = LABELS[m];
      els.mode.appendChild(option);
    });

    function apply() {
      els.bar.classList.toggle('plain-text-mode', mode === 'text');
      doc.body.classList.toggle('sfc-mode', mode === 'sfc');
      doc.body.classList.toggle('proj-mode', mode === 'proj');
      doc.body.classList.toggle('decl-mode', mode === 'decl');
      doc.body.classList.toggle('hd-mode', mode === 'hd');
      items.forEach((el) => {
        el.hidden = !isVisible(mode, el.getAttribute('data-modes'));
      });
      // A separator closes each group; the last group shown does not need one.
      const shown = groups.filter((g) => !g.hidden);
      shown.forEach((g, i) => {
        const sep = g.querySelector(':scope > .sep');
        if (sep) sep.hidden = i === shown.length - 1;
      });
      els.mode.value = mode;
      els.mode.disabled = !canToggle(fileMode);
      els.mode.title = canToggle(fileMode)
        ? 'Choose which language tools are shown'
        : `Fixed by the file type${fileName ? ` of ${fileName}` : ''}. Open a plain-text file to switch modes`;
      ed.toolbar.sync();
      // The header's mode picker redraws from the select; tell it something changed.
      try {
        if (typeof els.mode.dispatchEvent === 'function' && typeof Event === 'function') els.mode.dispatchEvent(new Event('modesync'));
      } catch (e) {
        // no DOM events here (a test double): nothing to redraw
      }
    }

    ed.mode = {
      get: () => mode,
      /** Switches the mode by hand. Refused unless the file was opened as plain text. */
      set(next) {
        if (!MODES.includes(next) || !canToggle(fileMode)) {
          apply();
          return false;
        }
        mode = next;
        apply();
        return true;
      },
      /** Picks the mode for a loaded file. Returns false for an unsupported extension. */
      setForFile(name) {
        const next = modeForFile(name);
        if (!next) return false;
        mode = fileMode = next;
        fileName = name;
        apply();
        return true;
      },
    };

    els.mode.addEventListener('change', () => {
      // Redraw so the status text and the diagram count match the newly selected mode.
      if (ed.mode.set(els.mode.value)) ed.update();
    });

    apply();
    return ed.mode;
  }

  return { DEFAULT, MODES, LABELS, statusText, modeForFile, canToggle, isVisible, install };
});
