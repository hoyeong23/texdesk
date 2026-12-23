// Search and replace over every text file of the project, in the side bar.

import { t } from './i18n.js';
import { confirmDialog, toast } from './ui.js';
import { ICONS, clear, debounce, el, icon, readSetting, writeSetting } from './util.js';

const MAX_MATCHES = 5000;  // counted
const MAX_ROWS = 1000;     // drawn
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @returns {RegExp|null}  throws SyntaxError for an expression that is not one */
export function searchPattern(query, { matchCase, regex, word }) {
  if (!query) return null;
  let source = regex ? query : escapeRegExp(query);
  // \b knows only Latin letters; these also hold next to Hangul, where a particle follows a word without a space.
  if (word) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  return new RegExp(source, `gmu${matchCase ? '' : 'i'}`);
}

/** Every match in a text: [{from, to, line}], at most `limit`. */
export function findMatches(text, pattern, limit = MAX_MATCHES) {
  const found = [];
  let line = 1;
  let counted = 0;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(text); match && found.length < limit; match = pattern.exec(text)) {
    if (!match[0].length) { pattern.lastIndex++; continue; }
    for (let at = text.indexOf('\n', counted); at >= 0 && at < match.index; at = text.indexOf('\n', at + 1)) { line++; counted = at + 1; }
    found.push({ from: match.index, to: match.index + match[0].length, line });
  }
  return found;
}

/**
 * @param {HTMLElement} host
 * @param {{files: () => {path: string, text: string}[], open: (path: string, from: number, to: number) => void,
 *          replace: (edits: {path: string, changes: {from: number, to: number, insert: string}[]}[]) => void, readOnly: boolean}} hooks
 */
export function createProjectSearch(host, hooks) {
  const options = { matchCase: false, regex: false, word: false, ...readSetting('texdesk.searchOptions', {}) };
  const closedFiles = new Set();
  let visible = false;
  let results = []; // [{path, text, matches}]
  let total = 0;

  const input = el('input', {
    class: 'input', type: 'search', placeholder: t('searchPlaceholder'), 'aria-label': t('searchPlaceholder'), spellcheck: 'false', autocomplete: 'off',
    oninput: () => later(),
    onkeydown: (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); later.cancel(); run(); const first = list.querySelector('.search-hit'); if (first) first.click(); }
      if (event.key === 'ArrowDown') { event.preventDefault(); const first = list.querySelector('.search-hit'); if (first) first.focus(); }
    },
  });
  const toggle = (key, text, label) => {
    const button = el('button', {
      class: `search-toggle ${options[key] ? 'active' : ''}`, type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(options[key]),
      onclick: () => {
        options[key] = !options[key];
        writeSetting('texdesk.searchOptions', options);
        button.classList.toggle('active', options[key]);
        button.setAttribute('aria-pressed', String(options[key]));
        run();
      },
    }, text);
    return button;
  };
  const replacement = el('input', { class: 'input', type: 'text', placeholder: t('replacePlaceholder'), 'aria-label': t('replacePlaceholder'), spellcheck: 'false', autocomplete: 'off' });
  const replaceButton = el('button', { class: 'btn btn-small', type: 'button', disabled: true, onclick: () => replaceAll() }, t('replaceAll'));
  const replaceRow = el('div', { class: 'search-row', hidden: true }, replacement, replaceButton);
  const replaceToggle = hooks.readOnly ? null : el('button', {
    class: 'icon-btn search-more', type: 'button', title: t('replaceToggle'), 'aria-label': t('replaceToggle'), 'aria-expanded': 'false',
    onclick: () => {
      replaceRow.hidden = !replaceRow.hidden;
      replaceToggle.setAttribute('aria-expanded', String(!replaceRow.hidden));
      replaceToggle.classList.toggle('open', !replaceRow.hidden);
    },
  }, icon(ICONS.chevron, 13));
  const summary = el('p', { class: 'search-summary', role: 'status' });
  const list = el('div', { class: 'search-results' });
  host.append(
    el('div', { class: 'search-form' },
      el('div', { class: 'search-row' }, replaceToggle, input),
      replaceRow,
      el('div', { class: 'search-options' }, toggle('matchCase', 'Aa', t('searchCase')), toggle('regex', '.*', t('searchRegex')), toggle('word', 'W', t('searchWord')))),
    summary, list);

  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...list.querySelectorAll('.search-hit')];
    const at = rows.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
    (next || input).focus();
  });

  function row(path, text, match) {
    const start = text.lastIndexOf('\n', match.from - 1) + 1;
    const newline = text.indexOf('\n', match.to);
    const end = newline < 0 ? text.length : newline;
    let from = Math.max(start, match.from - 24);
    if (from > start) { const space = text.slice(from, match.from).search(/\s/); if (space >= 0) from += space + 1; }
    return el('button', {
      class: 'search-hit', type: 'button', onclick: () => hooks.open(path, match.from, match.to),
    },
    el('span', { class: 'search-line' }, String(match.line)),
    el('span', { class: 'search-text' }, text.slice(from, match.from).trimStart(), el('mark', {}, text.slice(match.from, match.to)), text.slice(match.to, Math.min(end, match.to + 90))));
  }

  function draw() {
    const scroll = list.scrollTop;
    clear(list);
    let room = MAX_ROWS;
    for (const { path, text, matches } of results) {
      const closed = closedFiles.has(path);
      const group = el('div', { class: 'search-group' },
        el('button', {
          class: 'search-file', type: 'button', title: path, 'aria-expanded': String(!closed),
          onclick: () => { if (closedFiles.has(path)) closedFiles.delete(path); else closedFiles.add(path); draw(); },
        }, el('span', { class: `tree-chevron ${closed ? '' : 'open'}` }, icon(ICONS.chevron, 13)), el('span', { class: 'tree-name' }, path), el('span', { class: 'chip' }, String(matches.length))));
      if (!closed) for (const match of matches.slice(0, Math.max(0, room))) { group.append(row(path, text, match)); room--; }
      list.append(group);
    }
    if (room <= 0) list.append(el('p', { class: 'hint search-note' }, t('searchTooMany', { count: MAX_ROWS })));
    list.scrollTop = scroll;
  }

  function run() {
    results = [];
    total = 0;
    let pattern = null;
    summary.classList.remove('bad');
    try { pattern = searchPattern(input.value, options); } catch {
      summary.classList.add('bad');
      summary.textContent = t('searchBadRegex');
      replaceButton.disabled = true;
      clear(list);
      return;
    }
    if (pattern) {
      for (const { path, text } of hooks.files()) {
        if (total >= MAX_MATCHES) break;
        const matches = findMatches(text, pattern, MAX_MATCHES - total);
        if (matches.length) { results.push({ path, text, matches }); total += matches.length; }
      }
    }
    replaceButton.disabled = !total;
    summary.textContent = !pattern ? t('searchIntro') : total ? t('searchCount', { count: total, files: results.length }) : t('searchNone');
    draw();
  }
  const later = debounce(run, 180);
  const refresh = debounce(() => { if (visible && input.value) run(); }, 600);

  async function replaceAll() {
    run(); // the text may have changed since the list was drawn
    if (!total) return;
    const count = total;
    if (!await confirmDialog({
      title: t('replaceAll'), message: t(replacement.value ? 'replaceConfirm' : 'replaceConfirmEmpty', { count, files: results.length, from: input.value, to: replacement.value }), confirmLabel: t('replaceAll'),
    })) return;
    const pattern = searchPattern(input.value, options);
    const edits = results.map(({ path, text, matches }) => ({
      path,
      changes: matches.map(({ from, to }) => {
        let insert = replacement.value;
        if (options.regex) {
          // Run the expression at this very match, so $1 and the like stand for its own groups.
          pattern.lastIndex = from;
          const match = pattern.exec(text);
          if (match) insert = insert.replace(/\$(\$|&|\d{1,2})/g, (whole, key) => (key === '$' ? '$' : key === '&' ? match[0] : Number(key) < match.length ? match[Number(key)] || '' : whole));
        }
        return { from, to, insert };
      }),
    }));
    hooks.replace(edits);
    toast(t('replaceDone', { count, files: edits.length }), { type: 'success' });
    run();
  }

  run();
  return {
    /** Opens with `text` (the selection) in the box, ready to be typed over. */
    focus(text = '') {
      if (text && !text.includes('\n') && text.length <= 200) { input.value = options.regex ? escapeRegExp(text) : text; }
      run();
      input.focus();
      input.select();
    },
    setVisible(value) { if (value && !visible) { visible = true; run(); } visible = value; },
    refresh,
    destroy() { later.cancel(); refresh.cancel(); },
  };
}
