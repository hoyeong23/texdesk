// Editing commands that know LaTeX: headings, lists, bold and italic that can be taken off again, folding.
// Each works on a CodeMirror view and says whether it did anything.

import { EditorSelection, codeFolding, foldGutter, foldService } from '../lib/vendor.js';
import { regionAt, regionsOf } from './preview.js';
import { ICONS, icon } from './util.js';

const HEADING_NAMES = 'part|chapter|section|subsection|subsubsection|paragraph|subparagraph';
const LEVEL = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 };
const HEADING_LINE = new RegExp(`^(\\s*)\\\\(${HEADING_NAMES})(\\*?)\\s*(\\[[^\\]]*\\])?\\s*\\{`);

/** Index just after the "}" that closes the "{" at `i`, or -1. */
function closing(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === '{') depth++;
    else if (text[j] === '}' && --depth === 0) return j + 1;
  }
  return -1;
}

const uncommented = (text) => text.replace(/(^|[^\\])%.*$/, '$1');

// ---------------------------------------------------------------- around the selection

/**
 * Put a command around the selection, or take it away when it is already there.
 * `before` ends with the opening brace or sign, as in "\\textbf{" and "}".
 */
export const surround = (before, after) => (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  view.dispatch(state.changeByRange((range) => {
    const { from, to } = range;
    const outside = state.sliceDoc(Math.max(0, from - before.length), from) === before && state.sliceDoc(to, to + after.length) === after;
    if (outside) {
      return {
        changes: [{ from: from - before.length, to: from }, { from: to, to: to + after.length }],
        range: EditorSelection.range(range.anchor - before.length, range.head - before.length),
      };
    }
    const inner = state.sliceDoc(from, to);
    if (inner.startsWith(before) && inner.endsWith(after) && inner.length >= before.length + after.length && (after !== '}' || closing(inner, before.length - 1) === inner.length)) {
      return {
        changes: [{ from, to: from + before.length }, { from: to - after.length, to }],
        range: EditorSelection.range(from, to - before.length - after.length),
      };
    }
    return {
      changes: [{ from, insert: before }, { from: to, insert: after }],
      range: EditorSelection.range(range.anchor + before.length, range.head + before.length),
    };
  }), { userEvent: 'input', scrollIntoView: true });
  return true;
};

const KEEP_CASE = /\\(?:[A-Za-z]*(?:cite|ref)[A-Za-z]*|label|begin|end|input|include|includegraphics|usepackage|documentclass|url|href)\*?(?:\[[^\]]*\])?\{[^}]*\}|\\[A-Za-z]+/g;

/** Upper or lower case for the selection (or the word at the cursor); commands, labels and citation keys stay as they are. */
export const changeCase = (upper) => (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const convert = (text) => (upper ? text.toUpperCase() : text.toLowerCase());
  view.dispatch(state.changeByRange((range) => {
    const target = range.empty ? state.wordAt(range.head) : range;
    if (!target) return { range };
    const text = state.sliceDoc(target.from, target.to);
    let out = '';
    let at = 0;
    for (const match of text.matchAll(KEEP_CASE)) { out += convert(text.slice(at, match.index)) + match[0]; at = match.index + match[0].length; }
    out += convert(text.slice(at));
    return { changes: { from: target.from, to: target.to, insert: out }, range: range.empty ? range : EditorSelection.range(target.from, target.from + out.length) };
  }), { userEvent: 'input' });
  return true;
};

/**
 * Put text in place of the selection.
 * @param {string} text  what is between two \u0001 marks is selected afterwards; a single mark is where the cursor goes
 * @param {{block?: boolean}} options  `block`: on lines of its own, indented like the line it goes to
 */
export function insertText(view, text, { block = false } = {}) {
  const { state } = view;
  if (state.readOnly) return false;
  let { from, to } = state.selection.main;
  if (block) {
    const line = state.doc.lineAt(from);
    const indent = /^\s*/.exec(line.text)[0];
    text = text.split('\n').join(`\n${indent}`);
    if (line.text.trim() && from === to) {
      // In the middle of a paragraph: after this line, not through a sentence.
      if (from > line.from + indent.length) { from = to = line.to; text = `\n${indent}${text}`; } else text = `${text}\n${indent}`;
    } else if (from === to) { from = line.from; to = line.to; text = indent + text; }
  }
  const first = text.indexOf('\u0001');
  const second = text.indexOf('\u0001', first + 1);
  const clean = text.replace(/\u0001/g, '');
  const selection = first < 0 ? { anchor: from + clean.length } : { anchor: from + first, head: from + (second < 0 ? first : second - 1) };
  view.dispatch({ changes: { from, to, insert: clean }, selection, scrollIntoView: true, userEvent: 'input' });
  view.focus();
  return true;
}

/** A command for mathematics, such as \alpha: put between dollar signs when the cursor is not in a formula yet. */
export function insertMath(view, command) {
  const { state } = view;
  const { from, to, head } = state.selection.main;
  const region = regionAt(regionsOf(state.doc), head);
  const inMath = !!region && region.type === 'math' && region.from < head && head < region.to;
  const next = state.sliceDoc(to, to + 1);
  let text = command.endsWith('{}') ? `${command.slice(0, -1)}${state.sliceDoc(from, to)}\u0001}` : `${command}${/[A-Za-z]/.test(next) && inMath ? ' ' : ''}\u0001`;
  // Two commands in a row, "\alpha" then "x", need nothing; "\alpha" then a letter typed next would merge, so leave a space behind.
  if (/[A-Za-z]$/.test(command) && !/[A-Za-z]/.test(next)) text = `${command} \u0001`;
  if (!inMath) text = `$${text.replace(' \u0001', '\u0001')}$`;
  return insertText(view, text);
}

// ---------------------------------------------------------------- headings

/** The heading the cursor's line is, such as 'section', or null for ordinary text. */
export function headingAt(state) {
  const match = HEADING_LINE.exec(state.doc.lineAt(state.selection.main.head).text);
  return match ? match[2] : null;
}

/** Make the cursor's line a heading of that kind, or with null ordinary text again. */
export const setHeading = (name) => (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  const match = HEADING_LINE.exec(line.text);
  if (match) {
    const open = match[0].length - 1;
    const close = closing(line.text, open);
    if (close < 0) return false;
    const start = line.from + match[1].length;
    if (!name) {
      view.dispatch({ changes: [{ from: start, to: line.from + open + 1 }, { from: line.from + close - 1, to: line.from + close }], userEvent: 'input' });
    } else {
      const at = start + 1;
      view.dispatch({ changes: { from: at, to: at + match[2].length, insert: name }, userEvent: 'input' });
    }
    return true;
  }
  if (!name) return true;
  // Part of a line selected: that becomes the heading, on a line of its own. Otherwise the whole line does.
  const partial = !main.empty && state.doc.lineAt(main.from).number === state.doc.lineAt(main.to).number && (main.from > line.from || main.to < line.to);
  const indent = /^\s*/.exec(line.text)[0].length;
  const from = partial ? main.from : line.from + indent;
  const to = partial ? main.to : line.to;
  const text = state.sliceDoc(from, to).trim();
  const before = partial && state.sliceDoc(line.from, from).trim() ? '\n' : '';
  const after = partial && state.sliceDoc(to, line.to).trim() ? '\n' : '';
  const insert = `${before}\\${name}{${text}}${after}`;
  const cursor = from + before.length + name.length + 2;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: cursor + text.length }, scrollIntoView: true, userEvent: 'input' });
  return true;
};

// ---------------------------------------------------------------- lists

const LISTS = 'itemize|enumerate|description';

/** The innermost list the position is in: {name, begin: line, end: line}, or null. */
export function listAt(state, pos) {
  const { doc } = state;
  const here = doc.lineAt(pos).number;
  let depth = 0;
  let begin = null;
  let name = '';
  for (let number = here; number >= 1 && number > here - 600; number--) {
    const text = uncommented(doc.line(number).text);
    if (number < here && new RegExp(`\\\\end\\{(?:${LISTS})\\}`).test(text)) depth++;
    const open = new RegExp(`\\\\begin\\{(${LISTS})\\}`).exec(text);
    if (open) { if (depth) depth--; else { begin = doc.line(number); [, name] = open; break; } }
    if (/\\begin\{document\}/.test(text)) return null;
  }
  if (!begin) return null;
  depth = 0;
  for (let number = begin.number + 1; number <= doc.lines && number < begin.number + 2000; number++) {
    const text = uncommented(doc.line(number).text);
    if (new RegExp(`\\\\begin\\{(?:${LISTS})\\}`).test(text)) depth++;
    if (new RegExp(`\\\\end\\{(?:${LISTS})\\}`).test(text)) { if (depth) depth--; else return number >= here ? { name, begin, end: doc.line(number) } : null; }
  }
  return null;
}

/** Turn the selected lines into a list, a list into the other kind, or a list of this kind back into text. */
export const toggleList = (kind) => (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const { doc } = state;
  const { main } = state.selection;
  const list = listAt(state, main.head);
  if (list && list.name !== kind) {
    const swap = (line, word) => { const from = line.from + line.text.indexOf(`\\${word}{${list.name}}`) + word.length + 2; return { from, to: from + list.name.length, insert: kind }; };
    view.dispatch({ changes: [swap(list.begin, 'begin'), swap(list.end, 'end')], userEvent: 'input' });
    return true;
  }
  if (list) {
    const changes = [];
    let depth = 0;
    for (let number = list.begin.number; number <= list.end.number; number++) {
      const line = doc.line(number);
      if (number === list.begin.number || number === list.end.number) {
        changes.push(line.to < doc.length ? { from: line.from, to: line.to + 1 } : { from: Math.max(0, line.from - 1), to: line.to });
        continue;
      }
      if (/\\begin\{/.test(line.text)) depth++;
      const item = depth ? null : /^(\s*)\\item\b\s*(?:\[[^\]]*\])?\s*/.exec(line.text);
      if (item) changes.push({ from: line.from, to: line.from + item[0].length, insert: item[1].replace(/ {2}$|\t$/, '') });
      if (/\\end\{/.test(line.text)) depth--;
    }
    view.dispatch({ changes, userEvent: 'input' });
    return true;
  }
  const first = doc.lineAt(main.from);
  let last = doc.lineAt(main.to);
  if (last.number > first.number && last.from === main.to) last = doc.line(last.number - 1); // the selection ends at the start of a line
  const indent = /^\s*/.exec(first.text)[0];
  const items = [];
  for (let number = first.number; number <= last.number; number++) {
    const text = doc.line(number).text.trim();
    if (text || first.number === last.number) items.push(`${indent}  \\item ${text}`);
  }
  if (!items.length) items.push(`${indent}  \\item `);
  const head = `${indent}\\begin{${kind}}\n${items.join('\n')}`;
  view.dispatch({
    changes: { from: first.from, to: last.to, insert: `${head}\n${indent}\\end{${kind}}` },
    selection: { anchor: first.from + head.length }, scrollIntoView: true, userEvent: 'input',
  });
  return true;
};

/** Enter in a list starts the next item; on an item with nothing in it, it ends the list. */
export function continueList(view) {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (state.readOnly || ranges.length > 1 || !main.empty) return false;
  const { doc } = state;
  const line = doc.lineAt(main.head);
  const item = /^(\s*)\\item\b(\s*\[[^\]]*\])?[ \t]*/.exec(line.text);
  if (!item || main.head < line.from + item[0].trimEnd().length) return false;
  const list = listAt(state, main.head);
  if (!list || list.begin.number === line.number) return false;
  if (line.text.trim() === '\\item') {
    const after = doc.sliceString(line.to, list.end.from);
    if (after.trim()) return false; // not the last item: an ordinary line break
    const nested = listAt(state, list.begin.from > 0 ? list.begin.from - 1 : 0);
    const outer = nested && nested.end.number > list.end.number ? nested : null;
    const indent = /^\s*/.exec(list.begin.text)[0];
    const tail = `\n${outer ? `${indent}\\item ` : indent}`;
    const removed = line.to + 1 - line.from;
    view.dispatch({
      changes: [{ from: line.from, to: line.to + 1 }, { from: list.end.to, insert: tail }],
      selection: { anchor: list.end.to - removed + tail.length }, scrollIntoView: true, userEvent: 'input',
    });
    return true;
  }
  const rest = state.sliceDoc(main.head, line.to);
  const insert = `\n${item[1]}\\item${item[2] ? '[]' : ''} `;
  view.dispatch({
    changes: { from: main.head, to: main.head + (rest.length - rest.trimStart().length), insert },
    selection: { anchor: main.head + insert.length - (item[2] ? 2 : 0) }, scrollIntoView: true, userEvent: 'input',
  });
  return true;
}

// ---------------------------------------------------------------- folding: headings and environments

const foldCache = new WeakMap(); // document (immutable) -> Map(line start -> {from, to})

function foldsOf(doc) {
  let folds = foldCache.get(doc);
  if (folds) return folds;
  folds = new Map();
  const open = [];     // environments: {name, line}
  const headings = []; // {level, line}
  const close = (heading, before) => { // `before`: the line the section stops in front of
    let last = before - 1;
    while (last > heading.line.number && !doc.line(last).text.trim()) last--;
    if (last > heading.line.number) folds.set(heading.line.from, { from: heading.line.to, to: doc.line(last).to });
  };
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    if (!line.text.includes('\\')) continue;
    const text = uncommented(line.text);
    const heading = HEADING_LINE.exec(text);
    if (heading || /\\(?:end\{document\}|appendix\b|bibliography\{|begin\{thebibliography\})/.test(text)) {
      const level = heading ? LEVEL[heading[2]] : -1;
      while (headings.length && headings[headings.length - 1].level >= level) close(headings.pop(), number);
      if (heading) headings.push({ level, line });
    }
    for (const match of text.matchAll(/\\(begin|end)\{([^}]*)\}/g)) {
      if (match[1] === 'begin') { open.push({ name: match[2], line }); continue; }
      const at = open.map((entry) => entry.name).lastIndexOf(match[2]);
      if (at < 0) continue;
      const [start] = open.splice(at);
      if (start.name !== 'document' && number > start.line.number + 1 && !folds.has(start.line.from)) folds.set(start.line.from, { from: start.line.to, to: doc.line(number - 1).to });
    }
  }
  while (headings.length) close(headings.pop(), doc.lines + 1);
  foldCache.set(doc, folds);
  return folds;
}

export const latexFolding = (label) => [
  codeFolding({ placeholderText: '…' }),
  foldService.of((state, lineStart) => foldsOf(state.doc).get(lineStart) || null),
  foldGutter({
    markerDOM: (open) => {
      const marker = document.createElement('span');
      marker.className = `cm-fold ${open ? 'open' : ''}`;
      marker.title = label(open);
      marker.append(icon(ICONS.chevron, 11));
      return marker;
    },
  }),
];
