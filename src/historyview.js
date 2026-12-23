// The history window: who changed which file when, and what exactly was different.

import { historyItem, projectHistory } from './backend.js';
import { fileDiff } from './diff.js';
import { getLanguage, t } from './i18n.js';
import { modal } from './ui.js';
import { clear, el, formatBytes } from './util.js';

const ACTION = { add: 'historyAdd', update: 'historyUpdate', delete: 'historyDelete' };

/**
 * @param {{projectId: string, currentPath: string|null, readOnly: boolean, describeError: (error: unknown) => string,
 *          textOf: (path: string) => string|null, restore: (item: object) => Promise<void>}} options
 */
export function openHistoryView({ projectId, currentPath, readOnly, describeError, textOf, restore }) {
  const time = new Intl.DateTimeFormat(getLanguage(), { timeStyle: 'short' });
  const day = new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'full' });
  const items = new Map(); // id -> Promise of the item
  let entries = [];
  let onlyPath = null;
  let picked = null;
  let mode = 'changes';
  let turn = 0;

  const list = el('div', { class: 'history-list' }, el('p', { class: 'hint' }, t('loading')));
  const detail = el('div', { class: 'history-detail' }, el('p', { class: 'hint history-pick' }, t('historyPick')));
  const filter = el('select', { class: 'input', 'aria-label': t('files'), onchange: () => { onlyPath = filter.value || null; drawList(); } });
  const dialog = modal({ title: t('history'), size: 'huge', body: el('div', { class: 'history-view' }, el('div', { class: 'history-side' }, filter, list), detail), actions: [{ label: t('close') }] });

  const load = (id) => {
    if (!items.has(id)) { const loading = historyItem(id); items.set(id, loading); loading.catch(() => items.delete(id)); }
    return items.get(id);
  };

  function drawList() {
    clear(list);
    const shown = entries.filter((entry) => !onlyPath || entry.path === onlyPath);
    let lastDay = '';
    for (const entry of shown) {
      const at = new Date(entry.at);
      const today = day.format(at);
      if (today !== lastDay) { lastDay = today; list.append(el('h3', { class: 'section-title' }, today)); }
      list.append(el('button', {
        class: `history-row ${picked === entry ? 'selected' : ''}`, type: 'button', onclick: (event) => {
          picked = entry;
          for (const row of list.querySelectorAll('.history-row')) row.classList.toggle('selected', row === event.currentTarget);
          show();
        },
      },
      el('span', { class: 'history-path' }, entry.path),
      el('span', { class: 'history-meta' }, el('span', { class: `chip history-${entry.action}` }, t(ACTION[entry.action])), `${entry.user} · ${time.format(at)} · ${formatBytes(entry.size)}`)));
    }
    list.append(el('p', { class: 'hint' }, t(shown.length ? 'historyNote' : 'noHistory')));
  }

  async function show() {
    const mine = ++turn;
    const entry = picked;
    const body = el('div', { class: 'history-body' }, el('p', { class: 'hint' }, t('loading')));
    const error = el('p', { class: 'field-error', role: 'alert' });
    const modes = el('div', { class: 'segments' }, [['changes', 'historyChanges'], ['now', 'historyVersusNow'], ['whole', 'historyWhole']].map(([key, label]) => el('button', {
      class: `segment ${mode === key ? 'active' : ''}`, type: 'button', 'aria-pressed': String(mode === key), onclick: () => { mode = key; show(); },
    }, t(label))));
    const counts = el('span', { class: 'diff-counts' });
    const restoreButton = readOnly ? null : el('button', {
      class: 'btn btn-primary btn-small', type: 'button', disabled: true,
      onclick: async () => {
        restoreButton.disabled = true;
        try { await restore(await load(entry.id)); dialog.close(); } catch (failure) { error.textContent = describeError(failure); restoreButton.disabled = false; }
      },
    }, t('historyRestore'));
    clear(detail).append(el('div', { class: 'history-head' }, el('span', { class: 'history-title' }, entry.path), modes, counts, restoreButton), error, body);
    try {
      const item = await load(entry.id);
      if (mine !== turn) return;
      if (restoreButton) restoreButton.disabled = false;
      if (!item.text) { modes.hidden = true; clear(body).append(el('p', { class: 'hint' }, t('historyBinary'))); return; }
      let pair = null;
      let note = '';
      if (mode === 'now') pair = [item.content, textOf(entry.path) || ''];
      else if (mode === 'changes') {
        if (entry.action === 'delete') pair = [item.content, ''];
        else if (entry.action === 'add') pair = ['', item.content];
        else {
          const older = entries.slice(entries.indexOf(entry) + 1).find((candidate) => candidate.path === entry.path);
          if (older) {
            const before = await load(older.id);
            if (mine !== turn) return;
            if (before.text) pair = [older.action === 'delete' ? '' : before.content, item.content];
          } else note = t('historyOlder');
        }
      }
      clear(body);
      if (pair) {
        const diff = fileDiff(pair[0], pair[1]);
        counts.append(el('span', { class: 'diff-plus' }, `+${diff.added}`), ' ', el('span', { class: 'diff-minus' }, `−${diff.removed}`));
        body.append(diff.el);
      } else {
        if (note) body.append(el('p', { class: 'hint' }, note));
        body.append(el('pre', { class: 'history-content' }, item.content));
      }
    } catch (failure) {
      if (mine === turn) clear(body).append(el('p', { class: 'field-error' }, describeError(failure)));
    }
  }

  projectHistory(projectId).then((found) => {
    entries = found;
    const paths = [...new Set(entries.map((entry) => entry.path))].sort((a, b) => a.localeCompare(b));
    filter.append(el('option', { value: '' }, t('historyAllFiles')), ...paths.map((path) => el('option', { value: path }, path === currentPath ? `${path} · ${t('wordCountFile')}` : path)));
    drawList();
    const first = list.querySelector('.history-row');
    if (first) first.click();
  }, (failure) => clear(list).append(el('p', { class: 'field-error' }, describeError(failure))));
}
