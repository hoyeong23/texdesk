// The find and replace bar over the editor.

import {
  SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, runScopeHandlers, setSearchQuery,
} from '../lib/vendor.js';
import { t } from './i18n.js';
import { ICONS, el, icon, readSetting, writeSetting } from './util.js';

const COUNT_LIMIT = 2000; // beyond this only "2000+" is said

/** For CodeMirror's `search({createPanel})`. */
export function createFindBar(view) {
  const button = (label, glyph, run) => el('button', { class: 'icon-btn', type: 'button', title: label, 'aria-label': label, onclick: run }, glyph);
  const input = el('input', { class: 'input find-input', type: 'text', placeholder: t('find'), 'aria-label': t('find'), 'main-field': 'true', spellcheck: 'false', autocomplete: 'off', oninput: () => commit() });
  const replacement = el('input', { class: 'input find-input', type: 'text', placeholder: t('replacePlaceholder'), 'aria-label': t('replacePlaceholder'), spellcheck: 'false', autocomplete: 'off', oninput: () => commit() });
  const count = el('span', { class: 'find-count', role: 'status' });
  const options = { caseSensitive: false, regexp: false, wholeWord: false };
  const toggles = [['caseSensitive', 'Aa', 'searchCase'], ['regexp', '.*', 'searchRegex'], ['wholeWord', 'W', 'searchWord']].map(([key, text, label]) => {
    const node = el('button', {
      class: 'search-toggle', type: 'button', title: t(label), 'aria-label': t(label), 'aria-pressed': 'false',
      onclick: () => { options[key] = !options[key]; paint(); commit(); input.focus(); },
    }, text);
    node.dataset.key = key;
    return node;
  });
  const paint = () => toggles.forEach((node) => { node.classList.toggle('active', options[node.dataset.key]); node.setAttribute('aria-pressed', String(options[node.dataset.key])); });

  const replaceRow = el('div', { class: 'find-row', hidden: true },
    replacement,
    el('button', { class: 'btn btn-small', type: 'button', onclick: () => { replaceNext(view); } }, t('replaceOne')),
    el('button', { class: 'btn btn-small', type: 'button', onclick: () => { replaceAll(view); } }, t('replaceAll')));
  const more = view.state.readOnly ? null : button(t('replaceToggle'), icon(ICONS.chevron, 13), () => { setReplace(replaceRow.hidden); writeSetting('texdesk.findReplace', !replaceRow.hidden); });
  const setReplace = (open) => { replaceRow.hidden = !open; more.classList.toggle('open', open); more.setAttribute('aria-expanded', String(open)); };
  if (more) { more.classList.add('search-more'); setReplace(readSetting('texdesk.findReplace', false) === true); }

  const dom = el('div', {
    class: 'find-bar',
    onkeydown: (event) => {
      if (event.isComposing) return;
      if (runScopeHandlers(view, event, 'search-panel')) { event.preventDefault(); return; }
      if (event.key === 'Enter' && event.target === input) { event.preventDefault(); (event.shiftKey ? findPrevious : findNext)(view); }
      else if (event.key === 'Enter' && event.target === replacement) { event.preventDefault(); replaceNext(view); }
    },
  },
  el('div', { class: 'find-row' }, more, input, el('div', { class: 'search-options' }, toggles), count,
    button(t('findPrevious'), icon(ICONS.up, 15), () => findPrevious(view)),
    button(t('findNext'), icon(ICONS.down, 15), () => findNext(view)),
    button(t('close'), icon(ICONS.close, 15), () => closeSearchPanel(view))),
  replaceRow);

  function commit() {
    const query = new SearchQuery({ search: input.value, replace: replacement.value, ...options, literal: !options.regexp });
    if (!query.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(query) });
  }

  /** "3 / 12": which of the matches is selected. */
  function recount(state) {
    const query = getSearchQuery(state);
    input.classList.toggle('bad', !!query.search && !query.valid);
    if (!query.search || !query.valid) { count.textContent = ''; return; }
    const { from, to } = state.selection.main;
    let total = 0;
    let current = 0;
    const cursor = query.getCursor(state);
    for (let next = cursor.next(); !next.done && total <= COUNT_LIMIT; next = cursor.next()) {
      total++;
      if (next.value.from === from && next.value.to === to) current = total;
    }
    count.textContent = total > COUNT_LIMIT ? `${COUNT_LIMIT}+` : total ? `${current || '–'} / ${total}` : t('searchNone');
  }

  function adopt(query) {
    if (query.search !== input.value) input.value = query.search;
    if (query.replace !== replacement.value) replacement.value = query.replace;
    for (const key of Object.keys(options)) options[key] = !!query[key];
    paint();
  }

  adopt(getSearchQuery(view.state));
  recount(view.state);
  return {
    dom, top: true,
    mount() { input.select(); },
    update(update) {
      let changed = update.docChanged || update.selectionSet;
      for (const transaction of update.transactions) {
        for (const effect of transaction.effects) if (effect.is(setSearchQuery)) { adopt(effect.value); changed = true; }
      }
      if (changed) recount(update.state);
    },
  };
}
