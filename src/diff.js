// Showing what changed between two texts.

import { diffIndices } from '../lib/vendor.js';
import { t } from './i18n.js';
import { el } from './util.js';

const pieces = (text) => text.match(/\s+|\\[A-Za-z@]+|[A-Za-z0-9]+|[가-힣]+|[^\s]/gu) || [];

/** The pieces of both texts in reading order: [{kind: 'same'|'del'|'ins', text}]. */
function wordDiff(before, after) {
  const a = pieces(before);
  const b = pieces(after);
  const out = [];
  let at = 0;
  const put = (kind, list) => { if (list.length) out.push({ kind, text: list.join('') }); };
  for (const hunk of diffIndices(a, b)) {
    const [start, removed] = hunk.buffer1;
    const [insertAt, added] = hunk.buffer2;
    put('same', a.slice(at, start));
    put('del', a.slice(start, start + removed));
    put('ins', b.slice(insertAt, insertAt + added));
    at = start + removed;
  }
  put('same', a.slice(at));
  return out;
}

const drawn = (parts, skip) => parts.filter((part) => part.kind !== skip).map((part) => (part.kind === 'same' ? part.text : el(part.kind, {}, part.text)));

/** Before and after in one block: removed words struck through, added words marked. */
export const diffView = (before, after) => el('pre', { class: 'ai-diff' }, drawn(wordDiff(before, after)));

const CONTEXT = 3;

/**
 * Two versions of a file, changed lines only with a few lines around them.
 * @returns {{el: HTMLElement, added: number, removed: number}}
 */
export function fileDiff(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const root = el('div', { class: 'file-diff' });
  let added = 0;
  let removed = 0;
  const line = (kind, number, content) => root.append(el('div', { class: `diff-line diff-${kind}` }, el('span', { class: 'diff-number' }, number), el('span', { class: 'diff-text' }, content)));
  const gap = (count) => { if (count > 0) root.append(el('div', { class: 'diff-gap' }, t('diffGap', { count }))); };

  let shownTo = 0; // lines of the new text drawn or skipped so far
  const hunks = diffIndices(a, b);
  hunks.forEach((hunk, index) => {
    const [start, gone] = hunk.buffer1;
    const [insertAt, come] = hunk.buffer2;
    const from = Math.max(shownTo, insertAt - CONTEXT);
    gap(from - shownTo);
    for (let i = from; i < insertAt; i++) line('same', String(i + 1), b[i]);
    const old = a.slice(start, start + gone);
    const fresh = b.slice(insertAt, insertAt + come);
    removed += gone;
    added += come;
    // Lines that were edited rather than replaced: the words that differ are marked inside them.
    const paired = gone === come && gone <= 40;
    const words = paired ? old.map((text, i) => wordDiff(text, fresh[i])) : null;
    old.forEach((text, i) => line('del', '', words ? drawn(words[i], 'ins') : text));
    fresh.forEach((text, i) => line('ins', String(insertAt + i + 1), words ? drawn(words[i], 'del') : text));
    shownTo = insertAt + come;
    const until = Math.min(b.length, index + 1 < hunks.length ? Math.min(shownTo + CONTEXT, hunks[index + 1].buffer2[0]) : shownTo + CONTEXT);
    for (; shownTo < until; shownTo++) line('same', String(shownTo + 1), b[shownTo]);
  });
  if (hunks.length) gap(b.length - shownTo);
  else root.append(el('p', { class: 'hint' }, t('diffNone')));
  return { el: root, added, removed };
}
