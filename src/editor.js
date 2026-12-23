// The source editor: CodeMirror 6 with LaTeX highlighting, completion, and remote-change patching.

import {
  Annotation, Compartment, Decoration, EditorState, EditorView, HighlightStyle, StateEffect, StateField,
  StreamLanguage, Transaction, WidgetType,
  autocompletion, bracketMatching, closeBrackets, closeBracketsKeymap, completionKeymap, defaultKeymap, diffIndices,
  drawSelection, dropCursor, foldAll, foldKeymap, highlightActiveLine, highlightActiveLineGutter, highlightSelectionMatches,
  highlightSpecialChars, history, historyKeymap, indentOnInput, indentUnit, indentWithTab, keymap, lineNumbers,
  lintGutter, openSearchPanel, redo, redoDepth, search, searchKeymap, setDiagnostics, snippetCompletion, stex, syntaxHighlighting, tags,
  toggleComment, undo, undoDepth, unfoldAll,
} from '../lib/vendor.js';
import { createFindBar } from './findbar.js';
import { t } from './i18n.js';
import { cursorPreview, hoverPreview } from './preview.js';
import { changeCase, continueList, headingAt, insertMath, insertText, latexFolding, listAt, setHeading, surround, toggleList } from './texedit.js';
import { extensionOf } from './util.js';
import { visualMode } from './visual.js';

const remoteChange = Annotation.define();
const TEX_FILES = new Set(['tex', 'sty', 'cls', 'bib', 'ltx', 'tikz', 'bst', 'def', 'bbl']);

// Lines lit up for a moment after a jump from the PDF or from an AI edit, so the eye finds them.
const setFlash = StateEffect.define(); // the starts of the lines, or null to clear
const flashLine = Decoration.line({ class: 'cm-flash-line' });
const flashField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setFlash)) return effect.value == null ? Decoration.none : Decoration.set(effect.value.map((start) => flashLine.range(start)));
    }
    return transaction.docChanged ? Decoration.none : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// Colours come from CSS variables, so one style serves the light and the dark theme.
const highlight = HighlightStyle.define([
  { tag: tags.tagName, color: 'var(--tok-command)' },
  { tag: tags.keyword, color: 'var(--tok-keyword)' },
  { tag: tags.atom, color: 'var(--tok-env)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--tok-string)' },
  { tag: tags.comment, color: 'var(--tok-comment)', fontStyle: 'italic' },
  { tag: tags.number, color: 'var(--tok-number)' },
  { tag: [tags.special(tags.variableName), tags.standard(tags.variableName), tags.variableName], color: 'var(--tok-math)' },
  { tag: [tags.bracket, tags.meta, tags.modifier], color: 'var(--tok-bracket)' },
  { tag: tags.invalid, color: 'var(--tok-error)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--editor-font-size)', color: 'var(--fg)', backgroundColor: 'var(--editor-bg)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--editor-font, var(--mono))', lineHeight: 'var(--editor-line-height, 1.6)' },
  '.cm-content': { caretColor: 'var(--fg)', padding: '10px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)' },
  '.cm-gutters': { backgroundColor: 'var(--editor-bg)', color: 'var(--fg-faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 4px 0 14px', minWidth: '34px' },
  '.cm-foldGutter .cm-gutterElement': { width: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  '.cm-foldPlaceholder': { margin: '0 4px', padding: '0 6px', border: '1px solid var(--border)', borderRadius: '6px', backgroundColor: 'var(--surface)', color: 'var(--fg-muted)' },
  // The selection is drawn underneath the text, so line and match backgrounds have to be see-through.
  '.cm-activeLine': { backgroundColor: 'var(--editor-active)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--editor-active)', color: 'var(--fg-muted)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--editor-selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--editor-match)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--editor-match)', outline: 'none' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--fg)', border: '1px solid var(--border)', borderRadius: '8px', boxShadow: 'var(--shadow)', overflow: 'hidden' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--mono)', fontSize: '12.5px', maxHeight: '260px' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '3px 10px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' },
  '.cm-completionDetail': { opacity: '0.7', fontStyle: 'normal', marginLeft: '12px' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--fg)', borderColor: 'var(--border)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-textfield': { backgroundColor: 'var(--bg)', color: 'var(--fg)', border: '1px solid var(--border)', borderRadius: '6px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--bg)', color: 'var(--fg)', border: '1px solid var(--border)', borderRadius: '6px' },
  '.cm-searchMatch': { backgroundColor: 'var(--editor-match)', outline: '1px solid var(--border-strong)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--editor-selection)' },
  '.cm-flash-line': { backgroundColor: 'var(--editor-flash)' },
  '.cm-comment': { backgroundColor: 'var(--comment-bg)', borderBottom: '2px solid var(--comment-line)', cursor: 'pointer' },
  '.cm-comment-active': { backgroundColor: 'var(--comment-active)' },
  '.cm-peer-caret': { position: 'relative', borderLeft: '2px solid', marginLeft: '-1px', marginRight: '-1px', pointerEvents: 'none' },
  '.cm-peer-label': { position: 'absolute', left: '-2px', bottom: '100%', padding: '0 5px', borderRadius: '4px 4px 4px 0', color: '#fff', fontFamily: 'var(--sans)', fontSize: '10.5px', fontWeight: '600', lineHeight: '1.5', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: '5', userSelect: 'none' },
  '.cm-gutter-lint': { width: '10px' },
  '.cm-lint-marker': { width: '8px', height: '8px' },
  '.cm-diagnostic': { fontFamily: 'var(--sans)', fontSize: '12.5px' },
});

// ---------------------------------------------------------------- comments and co-authors' cursors

const setComments = StateEffect.define(); // [{id, from, to, active}]
const setPeers = StateEffect.define();    // [{id, name, color, anchor, head}]

class PeerCaret extends WidgetType {
  constructor(name, color) { super(); this.name = name; this.color = color; }
  eq(other) { return other.name === this.name && other.color === this.color; }
  toDOM() {
    const caret = document.createElement('span');
    caret.className = 'cm-peer-caret';
    caret.style.borderLeftColor = this.color;
    const label = document.createElement('span');
    label.className = 'cm-peer-label';
    label.style.backgroundColor = this.color;
    label.textContent = this.name;
    caret.append(label);
    return caret;
  }
  ignoreEvent() { return true; }
}

function commentDecorations(doc, items) {
  const ranges = [];
  for (const item of items) {
    const from = Math.max(0, Math.min(item.from, doc.length));
    const to = Math.max(from, Math.min(item.to, doc.length));
    if (to > from) {
      ranges.push(Decoration.mark({
        class: item.active ? 'cm-comment cm-comment-active' : 'cm-comment', attributes: { 'data-comment': item.id }, commentId: item.id,
      }).range(from, to));
    }
  }
  return Decoration.set(ranges, true);
}

function peerDecorations(doc, peers) {
  const ranges = [];
  const clamp = (pos) => Math.max(0, Math.min(Number(pos) || 0, doc.length));
  for (const peer of peers) {
    if (peer.head == null) continue;
    const head = clamp(peer.head);
    const anchor = clamp(peer.anchor == null ? peer.head : peer.anchor);
    if (anchor !== head) {
      ranges.push(Decoration.mark({ class: 'cm-peer-selection', attributes: { style: `background-color: ${peer.color}3d` } }).range(Math.min(anchor, head), Math.max(anchor, head)));
    }
    ranges.push(Decoration.widget({ widget: new PeerCaret(peer.name, peer.color), side: 1 }).range(head));
  }
  return Decoration.set(ranges, true);
}

// Both sets move along with edits, so a mark stays on its text between refreshes.
const decorationField = (effect, build) => StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const item of transaction.effects) if (item.is(effect)) next = build(transaction.state.doc, item.value);
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
const commentField = decorationField(setComments, commentDecorations);
const peerField = decorationField(setPeers, peerDecorations);

// ---------------------------------------------------------------- completion data

const s = (label, template, detail) => snippetCompletion(template, { label, detail, type: 'keyword' });

const SNIPPETS = [
  s('\\begin', '\\begin{${env}}\n\t${}\n\\end{${env}}', 'environment'),
  s('\\section', '\\section{${title}}', ''), s('\\subsection', '\\subsection{${title}}', ''),
  s('\\subsubsection', '\\subsubsection{${title}}', ''), s('\\paragraph', '\\paragraph{${title}}', ''),
  s('\\chapter', '\\chapter{${title}}', ''),
  s('\\textbf', '\\textbf{${text}}', 'bold'), s('\\textit', '\\textit{${text}}', 'italic'),
  s('\\emph', '\\emph{${text}}', ''), s('\\texttt', '\\texttt{${text}}', 'monospace'),
  s('\\underline', '\\underline{${text}}', ''), s('\\textsc', '\\textsc{${text}}', ''),
  s('\\textcolor', '\\textcolor{${color}}{${text}}', ''), s('\\footnote', '\\footnote{${text}}', ''),
  s('\\cite', '\\cite{${key}}', ''), s('\\citep', '\\citep{${key}}', ''), s('\\citet', '\\citet{${key}}', ''),
  s('\\ref', '\\ref{${label}}', ''), s('\\eqref', '\\eqref{${label}}', ''), s('\\cref', '\\cref{${label}}', ''),
  s('\\autoref', '\\autoref{${label}}', ''), s('\\pageref', '\\pageref{${label}}', ''),
  s('\\label', '\\label{${name}}', ''), s('\\caption', '\\caption{${text}}', ''),
  s('\\includegraphics', '\\includegraphics[width=${\\linewidth}]{${file}}', ''),
  s('\\input', '\\input{${file}}', ''), s('\\include', '\\include{${file}}', ''),
  s('\\usepackage', '\\usepackage{${package}}', ''), s('\\documentclass', '\\documentclass{${article}}', ''),
  s('\\bibliography', '\\bibliography{${file}}', ''), s('\\bibliographystyle', '\\bibliographystyle{${plain}}', ''),
  s('\\newcommand', '\\newcommand{\\${name}}[${1}]{${definition}}', ''),
  s('\\renewcommand', '\\renewcommand{\\${name}}{${definition}}', ''),
  s('\\frac', '\\frac{${num}}{${den}}', ''), s('\\sqrt', '\\sqrt{${x}}', ''),
  s('\\mathbf', '\\mathbf{${x}}', ''), s('\\mathrm', '\\mathrm{${x}}', ''), s('\\mathcal', '\\mathcal{${X}}', ''),
  s('\\mathbb', '\\mathbb{${R}}', ''), s('\\text', '\\text{${text}}', ''), s('\\hat', '\\hat{${x}}', ''),
  s('\\bar', '\\bar{${x}}', ''), s('\\tilde', '\\tilde{${x}}', ''), s('\\vec', '\\vec{${x}}', ''),
  s('\\overline', '\\overline{${x}}', ''), s('\\sum', '\\sum_{${i=1}}^{${n}}', ''),
  s('\\int', '\\int_{${a}}^{${b}}', ''), s('\\prod', '\\prod_{${i=1}}^{${n}}', ''),
  s('\\lim', '\\lim_{${x \\to \\infty}}', ''), s('\\left(', '\\left( ${} \\right)', ''),
  s('\\left[', '\\left[ ${} \\right]', ''), s('\\url', '\\url{${address}}', ''),
  s('\\href', '\\href{${address}}{${text}}', ''), s('\\item', '\\item ', ''),
  s('\\multicolumn', '\\multicolumn{${2}}{${c}}{${text}}', ''), s('\\hspace', '\\hspace{${1em}}', ''),
  s('\\vspace', '\\vspace{${1em}}', ''), s('\\title', '\\title{${text}}', ''), s('\\author', '\\author{${name}}', ''),
];

const PLAIN_COMMANDS = (
  'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega ' +
  'Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega ' +
  'times cdot cdots ldots dots pm mp leq geq neq approx equiv sim simeq propto infty partial nabla forall exists in notin subset subseteq cup cap ' +
  'rightarrow leftarrow Rightarrow Leftarrow leftrightarrow mapsto to quad qquad ' +
  'maketitle tableofcontents newpage clearpage noindent centering today hline toprule midrule bottomrule ' +
  'linewidth textwidth columnwidth small footnotesize large Large normalsize appendix displaystyle nonumber ' +
  'sin cos tan log ln exp max min arg det dim sup inf top ell hbar langle rangle mid parallel perp circ star'
).split(' ').map((name) => ({ label: `\\${name}`, type: 'variable' }));

const ENVIRONMENTS = [
  'document', 'abstract', 'equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline', 'split', 'cases',
  'figure', 'figure*', 'table', 'table*', 'tabular', 'tabularx', 'itemize', 'enumerate', 'description', 'center',
  'matrix', 'pmatrix', 'bmatrix', 'vmatrix', 'array', 'subfigure', 'minipage', 'quote', 'verbatim', 'lstlisting',
  'theorem', 'lemma', 'proof', 'definition', 'corollary', 'proposition', 'remark', 'algorithm', 'algorithmic', 'tikzpicture',
  'thebibliography', 'frame', 'columns', 'column', 'block',
];

function completionSource(getProjectData) {
  return (context) => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);

    const argument = /\\([A-Za-z]+)\*?(?:\[[^\]]*\])?\{([^{}]*)$/.exec(before);
    if (argument) {
      const [, command, typed] = argument;
      const piece = typed.slice(typed.lastIndexOf(',') + 1).trimStart();
      const from = context.pos - piece.length;
      const data = getProjectData();
      let options = null;
      if (/^(begin|end)$/.test(command)) options = ENVIRONMENTS.map((label) => ({ label, type: 'class' }));
      else if (/ref$/i.test(command)) options = data.labels.map((label) => ({ label, type: 'constant' }));
      else if (/^[a-zA-Z]*cite[a-zA-Z]*$/.test(command) || command === 'nocite') options = data.citations.map((entry) => ({ label: entry.key, detail: entry.detail, type: 'text' }));
      else if (command === 'includegraphics') options = data.images.map((label) => ({ label, type: 'text' }));
      else if (/^(input|include|subfile)$/.test(command)) options = data.texFiles.map((label) => ({ label, type: 'text' }));
      else if (/^(bibliography|addbibresource)$/.test(command)) options = data.bibFiles.map((label) => ({ label, type: 'text' }));
      if (options) return { from, options, validFor: /^[^{},]*$/ };
      return null;
    }

    const command = context.matchBefore(/\\[A-Za-z]*$/);
    if (command && (command.text.length > 1 || context.explicit)) {
      return { from: command.from, options: [...SNIPPETS, ...PLAIN_COMMANDS], validFor: /^\\[A-Za-z]*$/ };
    }
    return null;
  };
}

// ---------------------------------------------------------------- minimal patches for remote edits

function lineOffsets(lines) {
  const offsets = new Array(lines.length + 1);
  let position = 0;
  for (let i = 0; i < lines.length; i++) { offsets[i] = position; position += lines[i].length + 1; }
  offsets[lines.length] = position;
  return offsets;
}

/** Changes that turn `oldText` into `newText`, hunk by hunk, so the cursor stays where the user is typing. */
export function computeChanges(oldText, newText) {
  if (oldText === newText) return [];
  const a = oldText.split('\n');
  const b = newText.split('\n');
  const offsets = lineOffsets(a);
  const total = oldText.length;
  const changes = [];
  for (const hunk of diffIndices(a, b)) {
    const [start, removed] = hunk.buffer1;
    const [insertAt, added] = hunk.buffer2;
    const inserted = b.slice(insertAt, insertAt + added).join('\n');
    if (removed > 0 && added > 0) {
      changes.push({ from: offsets[start], to: offsets[start + removed] - 1, insert: inserted });
    } else if (removed > 0) {
      if (start + removed < a.length) changes.push({ from: offsets[start], to: offsets[start + removed], insert: '' });
      else changes.push({ from: Math.max(0, offsets[start] - 1), to: total, insert: '' });
    } else if (added > 0) {
      if (start < a.length) changes.push({ from: offsets[start], to: offsets[start], insert: inserted + '\n' });
      else changes.push({ from: total, to: total, insert: '\n' + inserted });
    }
  }
  // Verify; fall back to one replacement if the hunks do not reproduce the target exactly.
  let rebuilt = '';
  let cursor = 0;
  for (const change of changes) { rebuilt += oldText.slice(cursor, change.from) + change.insert; cursor = change.to; }
  rebuilt += oldText.slice(cursor);
  if (rebuilt === newText) return changes;
  let prefix = 0;
  const limit = Math.min(oldText.length, newText.length);
  while (prefix < limit && oldText[prefix] === newText[prefix]) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]) suffix++;
  return [{ from: prefix, to: oldText.length - suffix, insert: newText.slice(prefix, newText.length - suffix) }];
}

// ---------------------------------------------------------------- editor

/** What can be switched while the editor is open, with the values it starts with. */
const DEFAULTS = { keys: null, wrap: true, blink: true, visual: false, complete: true, brackets: true, math: true, spell: true };

export class Editor {
  /**
   * @param {HTMLElement} parent
   * @param {{onChange: (path: string, text: string, info: {remote: boolean}) => void, onSave: () => void, onCompile: () => void, getProjectData: () => object,
   *          onSelection?: () => void, onCommentClick?: (id: string) => void, onAddComment?: () => void,
   *          onGotoLine?: () => void, onFiles?: (files: File[]) => boolean}} hooks  `onFiles`: files pasted or dropped into the text; true when they were taken
   */
  constructor(parent, hooks) {
    this.hooks = { onSelection: () => {}, onCommentClick: () => {}, onAddComment: () => {}, onAskAi: () => {}, onGeometry: () => {}, onFiles: () => false, onGotoLine: () => {}, getPreviewContext: () => ({ sources: [], folders: [], getFile: () => null }), ...hooks };
    this._flashTimer = null;
    this.states = new Map();
    this.scrolls = new Map();
    this.path = null;
    this.readOnly = new Compartment();
    this.options = { ...DEFAULTS };
    this.compartments = Object.fromEntries(Object.keys(DEFAULTS).map((name) => [name, new Compartment()]));
    // Made once and used for every file: a new instance would lose its state each time a file is opened.
    const context = () => this.hooks.getPreviewContext();
    this.features = {
      visual: visualMode(context), math: cursorPreview(context),
      complete: autocompletion({ override: [completionSource(this.hooks.getProjectData)], icons: false }),
      steady: drawSelection({ cursorBlinkRate: 0 }), blinking: drawSelection(),
    };
    this.view = new EditorView({ parent, state: EditorState.create({ doc: '' }) });
  }

  /** The extension that stands for the present value of an option, in a file with that name. */
  _option(name, path) {
    const value = this.options[name];
    const isTex = TEX_FILES.has(extensionOf(path));
    switch (name) {
      case 'keys': return value || [];
      case 'wrap': return value ? EditorView.lineWrapping : [];
      case 'blink': return value ? this.features.blinking : this.features.steady;
      case 'visual': return value && /^(tex|ltx)$/.test(extensionOf(path)) ? this.features.visual : [];
      case 'complete': return value && isTex ? this.features.complete : [];
      case 'math': return value && isTex ? this.features.math : [];
      case 'brackets': return value ? closeBrackets() : [];
      default: return EditorView.contentAttributes.of({ spellcheck: String(!!value), autocorrect: 'off', autocapitalize: 'off' });
    }
  }

  _extensions(path, readOnly) {
    const isTex = TEX_FILES.has(extensionOf(path));
    return [
      Object.entries(this.compartments).map(([name, compartment]) => compartment.of(this._option(name, path))),
      lintGutter(), lineNumbers(), isTex ? latexFolding((open) => t(open ? 'fold' : 'unfold')) : [],
      highlightActiveLineGutter(), highlightSpecialChars(), history(), dropCursor(),
      EditorState.allowMultipleSelections.of(true), indentOnInput(), bracketMatching(),
      highlightActiveLine(), highlightSelectionMatches(), search({ top: true, createPanel: createFindBar }),
      indentUnit.of('  '), EditorState.tabSize.of(2),
      syntaxHighlighting(highlight), theme, commentField, peerField, flashField,
      isTex ? hoverPreview(() => this.hooks.getPreviewContext()) : [],
      isTex ? StreamLanguage.define(stex) : [],
      this.readOnly.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
      keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => { this.hooks.onSave(); return true; } },
        { key: 'Mod-Enter', preventDefault: true, run: () => { this.hooks.onCompile(); return true; } },
        { key: 'Mod-b', preventDefault: true, run: surround('\\textbf{', '}') },
        { key: 'Mod-i', preventDefault: true, run: surround('\\textit{', '}') },
        { key: 'Mod-u', preventDefault: true, run: changeCase(true) },
        { key: 'Mod-Shift-u', preventDefault: true, run: changeCase(false) },
        ...(isTex ? [{ key: 'Enter', run: continueList }] : []),
        { key: 'Mod-Alt-g', preventDefault: true, run: () => { this.hooks.onGotoLine(); return true; } },
        { key: 'Mod-Alt-m', preventDefault: true, run: () => { this.hooks.onAddComment(); return true; } },
        { key: 'Mod-Alt-a', preventDefault: true, run: () => { this.hooks.onAskAi(); return true; } },
        ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab,
      ]),
      EditorView.updateListener.of((update) => {
        if (!this.path) return; // while files are being switched
        // Not the name this state was made for: the file may have been renamed since.
        if (update.docChanged) {
          const remote = update.transactions.some((transaction) => transaction.annotation(remoteChange));
          this.hooks.onChange(this.path, update.state.doc.toString(), { remote });
        }
        if (update.selectionSet || update.docChanged || update.focusChanged) this.hooks.onSelection();
        if (update.geometryChanged || update.heightChanged || update.viewportChanged) this.hooks.onGeometry();
      }),
      EditorView.domEventHandlers({
        click: (event, view) => {
          const mark = event.target instanceof Element ? event.target.closest('[data-comment]') : null;
          if (mark && view.state.selection.main.empty) this.hooks.onCommentClick(mark.dataset.comment);
          return false;
        },
        paste: (event) => {
          const files = event.clipboardData ? [...event.clipboardData.files] : [];
          // A copied table cell or paragraph often carries a picture of itself along; the text is what is meant then.
          if (!files.length || event.clipboardData.getData('text/plain')) return false;
          if (!this.hooks.onFiles(files)) return false;
          event.preventDefault();
          return true;
        },
        drop: (event, view) => {
          const files = event.dataTransfer ? [...event.dataTransfer.files] : [];
          if (!files.length || view.state.readOnly) return false;
          const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (at != null) view.dispatch({ selection: { anchor: at } });
          if (!this.hooks.onFiles(files)) return false;
          event.preventDefault();
          event.stopPropagation(); // the page would upload it once more
          return true;
        },
      }),
    ];
  }

  /** Show a file. Each file keeps its own undo history and scroll position while the project stays open. */
  open(path, text, readOnly = false) {
    if (this.path) {
      this.states.set(this.path, this.view.state);
      this.scrolls.set(this.path, this.view.scrollSnapshot());
    }
    this.path = null;
    let state = this.states.get(path);
    const known = state && state.doc.toString() === text;
    if (!known) state = EditorState.create({ doc: text, extensions: this._extensions(path, readOnly) });
    this.view.setState(state);
    this.path = path;
    // The options may have changed since this file was last on screen.
    const effects = Object.entries(this.compartments).map(([name, compartment]) => compartment.reconfigure(this._option(name, path)));
    if (known && this.scrolls.has(path)) effects.push(this.scrolls.get(path));
    this.view.dispatch({ effects });
  }

  close(path) {
    this.states.delete(path);
    this.scrolls.delete(path);
    if (this.path === path) {
      this.path = null;
      this.view.setState(EditorState.create({ doc: '' }));
    }
  }

  rename(from, to) {
    const same = extensionOf(from) === extensionOf(to); // otherwise it is highlighted by other rules and needs a fresh state
    if (this.path === from) {
      if (same) this.path = to;
      else { this.path = null; this.view.setState(EditorState.create({ doc: '' })); }
    }
    for (const kept of [this.states, this.scrolls]) {
      if (same && kept.has(from)) kept.set(to, kept.get(from));
      kept.delete(from);
    }
  }

  /** Apply text that arrived from GitHub without disturbing the cursor or the undo history. */
  applyRemote(path, text) {
    if (this.path !== path) { this.states.delete(path); return; }
    const current = this.view.state.doc.toString();
    const changes = computeChanges(current, text);
    if (changes.length) {
      this.view.dispatch({ changes, annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)] });
    }
  }

  /** @param {keyof typeof DEFAULTS} name  switches one of the options for the open file and every other */
  setOption(name, value) {
    if (this.options[name] === value) return;
    this.options[name] = value;
    if (this.path) this.view.dispatch({ effects: this.compartments[name].reconfigure(this._option(name, this.path)) });
  }

  /** 'default', 'vim' or 'emacs'. The latter two are a download of their own. */
  async setKeys(mode) {
    this.keysWanted = mode;
    if (mode !== 'vim' && mode !== 'emacs') { this.setOption('keys', null); return; }
    const keys = await import('../lib/keymaps.mjs');
    if (this.keysWanted === mode) this.setOption('keys', mode === 'vim' ? keys.vim({ status: true }) : keys.emacs());
  }

  // ---- commands for the tool bar and the menus

  _run(command) {
    if (!this.path) return false;
    const done = command(this.view);
    this.view.focus();
    return done;
  }
  undo() { return this._run(undo); }
  redo() { return this._run(redo); }
  get canUndo() { return !!this.path && undoDepth(this.view.state) > 0; }
  get canRedo() { return !!this.path && redoDepth(this.view.state) > 0; }
  surround(before, after) { return this._run(surround(before, after)); }
  changeCase(upper) { return this._run(changeCase(upper)); }
  toggleComment() { return this._run(toggleComment); }
  foldAll() { return this._run(foldAll); }
  unfoldAll() { return this._run(unfoldAll); }
  find() { if (this.path) openSearchPanel(this.view); }
  setHeading(name) { return this._run(setHeading(name)); }
  heading() { return this.path ? headingAt(this.view.state) : null; }
  toggleList(kind) { return this._run(toggleList(kind)); }
  listKind() { const list = this.path ? listAt(this.view.state, this.view.state.selection.main.head) : null; return list ? list.name : null; }
  insert(text, options) { return !!this.path && insertText(this.view, text, options); }
  insertMath(command) { return !!this.path && insertMath(this.view, command); }

  /**
   * The {…} of a \cite or \ref the cursor is in, so that a key can be added to it.
   * @param {RegExp} command  matches the command's name
   * @returns {{from: number, to: number, keys: string[]}|null}
   */
  argumentAt(command) {
    if (!this.path) return null;
    const { state } = this.view;
    const { head } = state.selection.main;
    const line = state.doc.lineAt(head);
    for (const match of line.text.matchAll(/\\([A-Za-z]+)\*?(?:\[[^\]]*\])*\{([^{}]*)\}/g)) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      if (from < head && head < to && command.test(match[1])) return { from: to - 1 - match[2].length, to: to - 1, keys: match[2].split(',').map((key) => key.trim()).filter(Boolean) };
    }
    return null;
  }

  replaceRange(from, to, insert) {
    if (!this.path || this.view.state.readOnly) return;
    this.view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' });
    this.view.focus();
  }

  /** Changes elsewhere in the file, as one step to undo. The cursor and what is on screen stay where they are. */
  patch(changes) {
    if (this.path && !this.view.state.readOnly) this.view.dispatch({ changes, userEvent: 'input' });
  }

  /** Select a passage and bring it into view, as after a click in the search results. */
  select(from, to, { focus = true } = {}) {
    const { length } = this.view.state.doc;
    const anchor = Math.min(from, length);
    this.view.dispatch({ selection: { anchor, head: Math.min(to, length) }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
    this._flash(anchor);
    if (focus) this.view.focus();
  }

  gotoLine(lineNumber) {
    const doc = this.view.state.doc;
    const line = doc.line(Math.min(Math.max(1, lineNumber), doc.lines));
    this.view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
    this.view.focus();
  }

  /**
   * Go to a line and light it up briefly. If `word` occurs on that line (or right next to it), select it:
   * TeX only knows the line a piece of the PDF came from, and the word narrows it down.
   */
  reveal(lineNumber, word = '') {
    const doc = this.view.state.doc;
    const number = Math.min(Math.max(1, lineNumber), doc.lines);
    let line = doc.line(number);
    let selection = { anchor: line.from };
    if (word && word.length > 1) {
      for (const offset of [0, -1, 1, -2, 2]) {
        const candidate = number + offset >= 1 && number + offset <= doc.lines ? doc.line(number + offset) : null;
        const at = candidate ? candidate.text.indexOf(word) : -1;
        if (at >= 0) {
          line = candidate;
          selection = { anchor: line.from + at, head: line.from + at + word.length };
          break;
        }
      }
    }
    this.view.dispatch({ selection, effects: EditorView.scrollIntoView(selection.anchor, { y: 'center' }) });
    this.view.focus();
    this._flash(line.from);
  }

  /** Light up the lines from `from` to `to` for a moment. A passage that ends at a line break does not include the next line. */
  _flash(from, to = from) {
    const doc = this.view.state.doc;
    const end = to > from && doc.sliceString(to - 1, to) === '\n' ? to - 1 : to;
    const starts = [];
    for (let number = doc.lineAt(from).number, last = Math.min(doc.lineAt(end).number, number + 400); number <= last; number++) starts.push(doc.line(number).from);
    this.view.dispatch({ effects: setFlash.of(starts) });
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => { this.view.dispatch({ effects: setFlash.of(null) }); }, 1600);
  }

  /**
   * Bring a passage of the open file into view and light it up. The selection is left alone: it is the
   * author's way of saying what the next AI request is about, and looking at an edit must not change that.
   */
  showRange(from, to) {
    const length = this.view.state.doc.length;
    const start = Math.max(0, Math.min(from, length));
    this.view.dispatch({ effects: EditorView.scrollIntoView(start, { y: 'center' }) });
    this._flash(start, Math.max(start, Math.min(to, length)));
  }

  /**
   * Replace passages of the open file in one step (one Ctrl+Z undoes them all), then light up the first.
   * Positions refer to the text as it is now. Returns false, changing nothing, if they do not fit it
   * or if a passage is not the text the caller expected to replace.
   * @param {{from: number, to: number, insert: string, expect?: string}[]} changes
   */
  applyChanges(changes) {
    if (!this.path || !changes.length || this.view.state.readOnly) return false;
    const length = this.view.state.doc.length;
    const sorted = [...changes].sort((a, b) => a.from - b.from);
    const fits = sorted.every((change, index) => change.from >= 0 && change.to >= change.from && change.to <= length && (!index || change.from >= sorted[index - 1].to));
    if (!fits || sorted.some((change) => change.expect != null && this.slice(change.from, change.to) !== change.expect)) return false;
    const first = sorted[0];
    // No selection is set: the author's own selection moves along with the text, as it does when they type.
    this.view.dispatch({
      changes: sorted.map(({ from, to, insert }) => ({ from, to, insert })), userEvent: 'input.ai',
      effects: EditorView.scrollIntoView(first.from, { y: 'center' }),
    });
    this._flash(first.from, first.from + first.insert.length);
    return true;
  }

  /** Mark compile errors and warnings in the gutter of the open file. */
  showIssues(issues) {
    if (!this.path) return;
    const doc = this.view.state.doc;
    const diagnostics = [];
    for (const issue of issues) {
      if (issue.file !== this.path || !issue.line || issue.line > doc.lines || issue.severity === 'info') continue;
      const line = doc.line(issue.line);
      diagnostics.push({ from: line.from, to: line.to, severity: issue.severity, message: issue.message });
    }
    this.view.dispatch(setDiagnostics(this.view.state, diagnostics));
  }

  focus() { this.view.focus(); }
  /**
   * The letters may have changed their widths. The cursor and the selection are drawn over the text, and CodeMirror looks for their
   * places again only after a transaction; one that sets the selection to what it is does that. Not while Hangul is being composed,
   * which it would interrupt: a font that comes in pieces fetches another just when a new syllable is typed.
   */
  measure() {
    if (this.view.composing || this.view.compositionStarted) {
      if (!this._measureLater) this.view.contentDOM.addEventListener('compositionend', () => setTimeout(() => { this._measureLater = false; this.measure(); }, 60), { once: true });
      this._measureLater = true;
      return;
    }
    this.view.dispatch({ selection: this.view.state.selection });
    this.view.requestMeasure();
  }

  // ---- comments and co-authors' cursors (only ever about the file that is open)

  /** @param {{id: string, from: number, to: number, active?: boolean}[]} items */
  setComments(items) {
    if (this.path) this.view.dispatch({ effects: setComments.of(items) });
  }

  /** @param {{id: string, name: string, color: string, anchor: number|null, head: number|null}[]} peers */
  setPeers(peers) {
    if (this.path) this.view.dispatch({ effects: setPeers.of(peers) });
  }

  /** Where each comment mark is now, after any typing since it was placed: id -> {from, to}. */
  commentRanges() {
    const out = new Map();
    const marks = this.path ? this.view.state.field(commentField, false) : null;
    if (marks) marks.between(0, this.view.state.doc.length, (from, to, value) => { out.set(value.spec.commentId, { from, to }); });
    return out;
  }

  text() { return this.view.state.doc.toString(); }
  slice(from, to) { return this.view.state.sliceDoc(from, to); }
  get hasFocus() { return this.view.hasFocus; }
  get scroller() { return this.view.scrollDOM; }

  selection() {
    const range = this.view.state.selection.main;
    return { anchor: range.anchor, head: range.head, from: range.from, to: range.to, empty: range.empty };
  }

  /** Screen rectangle of a position, or null while it is scrolled far out of view. */
  coords(position) {
    return this.view.coordsAtPos(Math.max(0, Math.min(position, this.view.state.doc.length)));
  }

  /** Screen y of the top of the line a position is on. Unlike coords() this also answers for text far out of view (estimated there). */
  topOf(position) {
    const target = Math.max(0, Math.min(position, this.view.state.doc.length));
    const at = this.view.coordsAtPos(target);
    return at ? at.top : this.view.documentTop + this.view.lineBlockAt(target).top;
  }

  lineOf(position) {
    return this.view.state.doc.lineAt(Math.max(0, Math.min(position, this.view.state.doc.length))).number;
  }

  scrollTo(position) {
    const target = Math.max(0, Math.min(position, this.view.state.doc.length));
    this.view.dispatch({ effects: EditorView.scrollIntoView(target, { y: 'center' }) });
  }
}
