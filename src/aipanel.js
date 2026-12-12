// The AI tab of the preview pane: a conversation with Claude about the open file, and its edits to review.

import { diffIndices } from '../lib/vendor.js';
import {
  Conversation, DEFAULT_MODEL, MODELS, ask, forgetKey, keyIsRemembered, keyProblem, locate, modelById, replacementFor,
  storeKey, storedKey, testKey,
} from './ai.js';
import { t } from './i18n.js';
import { confirmDialog, popupMenu, toast } from './ui.js';
import { ICONS, clear, el, icon, readSetting, writeSetting } from './util.js';

const KEY_PAGE = 'https://platform.claude.com/keys/api-keys';
const SIZE_LIMIT = 1_500_000; // characters of source in one request; far below what the models accept, far above a paper

const QUICK = [
  ['aiQuickProof', 'aiQuickProofText'],
  ['aiQuickTighten', 'aiQuickTightenText'],
  ['aiQuickEnglish', 'aiQuickEnglishText'],
  ['aiQuickErrors', 'aiQuickErrorsText', true],
];

// ---------------------------------------------------------------- small renderers

/** The reply as paragraphs and "- " lists, with `code` and **bold**. Built from text nodes only. */
function renderText(host, text) {
  clear(host);
  const inline = (line) => line.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).filter(Boolean).map((piece) => {
    if (piece.length > 2 && piece.startsWith('`') && piece.endsWith('`')) return el('code', {}, piece.slice(1, -1));
    if (piece.length > 4 && piece.startsWith('**') && piece.endsWith('**')) return el('strong', {}, piece.slice(2, -2));
    return piece;
  });
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n').filter((line) => line.trim());
    if (!lines.length) continue;
    if (lines.every((line) => /^\s*[-*•]\s+/.test(line))) {
      host.append(el('ul', {}, lines.map((line) => el('li', {}, inline(line.replace(/^\s*[-*•]\s+/, ''))))));
    } else {
      host.append(el('p', {}, lines.flatMap((line, index) => (index ? [el('br'), ...inline(line)] : inline(line)))));
    }
  }
}

const pieces = (text) => text.match(/\s+|\\[A-Za-z@]+|[A-Za-z0-9]+|[가-힣]+|[^\s]/gu) || [];

/** Before and after in one block: removed words struck through, added words marked. */
function diffView(before, after) {
  const a = pieces(before);
  const b = pieces(after);
  const view = el('pre', { class: 'ai-diff' });
  let at = 0;
  for (const hunk of diffIndices(a, b)) {
    const [start, removed] = hunk.buffer1;
    const [insertAt, added] = hunk.buffer2;
    if (start > at) view.append(a.slice(at, start).join(''));
    if (removed) view.append(el('del', {}, a.slice(start, start + removed).join('')));
    if (added) view.append(el('ins', {}, b.slice(insertAt, insertAt + added).join('')));
    at = start + removed;
  }
  if (at < a.length) view.append(a.slice(at).join(''));
  return view;
}

const number = (value) => Math.round(value).toLocaleString();

// ---------------------------------------------------------------- the panel

/**
 * @param {HTMLElement} host
 * @param {{context: () => {files: string[], main: string|null, open: {path: string, text: string}|null,
 *            selection: {fromLine: number, toLine: number, text: string}|null, readOnly: boolean},
 *          readFile: (path: string) => string|null, otherSources: () => {path: string, text: string}[],
 *          issues: () => {text: string, errors: number, warnings: number},
 *          open: (path: string) => boolean,
 *          applyChanges: (path: string, changes: {from: number, to: number, insert: string, expect: string}[]) => boolean,
 *          show: (path: string, from: number, to: number) => void}} hooks
 */
export function createAiPanel(host, hooks) {
  let conversation = new Conversation();
  let busy = false;
  let abort = null;
  let groups = []; // one refresher per set of edit cards on screen, run when the file changes under them

  // ---- head

  const modelSelect = el('select', {
    class: 'input ai-model', 'aria-label': t('aiModel'), title: t('aiModel'),
    onchange: (event) => writeSetting('texdesk.ai.model', event.currentTarget.value),
  }, MODELS.map((model) => el('option', { value: model.id, selected: model.id === modelById(readSetting('texdesk.ai.model', DEFAULT_MODEL)).id }, model.label)));
  const newButton = el('button', { class: 'btn btn-small', type: 'button', onclick: () => reset() }, t('aiNew'));
  const keyButton = el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('aiKeyMenu'), title: t('aiKeyMenu'), onclick: () => openKeyMenu() }, icon(ICONS.key, 16));
  const head = el('div', { class: 'ai-head' }, modelSelect, el('span', { class: 'ai-spacer' }), newButton, keyButton);

  // ---- conversation

  const list = el('div', { class: 'ai-list', 'aria-live': 'polite' });

  function emptyState() {
    return el('div', { class: 'ai-empty' },
      el('p', { class: 'ai-empty-title' }, t('aiEmptyTitle')),
      el('p', { class: 'hint' }, t('aiEmptyText')),
      el('div', { class: 'ai-quick' }, QUICK.map(([label, text, withIssues]) => el('button', {
        class: 'btn btn-small', type: 'button', onclick: () => send(t(text), { withIssues }),
      }, t(label)))));
  }

  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const stick = (wasNear) => { if (wasNear) list.scrollTop = list.scrollHeight; };

  // ---- composer

  const scope = el('span', { class: 'ai-scope' });
  const othersBox = el('input', { type: 'checkbox', checked: readSetting('texdesk.ai.others', false), onchange: (event) => writeSetting('texdesk.ai.others', event.currentTarget.checked) });
  const othersLabel = el('span', {});
  const othersRow = el('label', { class: 'ai-option' }, othersBox, othersLabel);
  const issuesBox = el('input', { type: 'checkbox' });
  const issuesLabel = el('span', {});
  const issuesRow = el('label', { class: 'ai-option' }, issuesBox, issuesLabel);
  const input = el('textarea', { class: 'input ai-input', rows: '3', placeholder: t('aiPlaceholder'), 'aria-label': t('aiOpen') });
  const sendButton = el('button', { class: 'btn btn-primary', type: 'button', onclick: () => (busy ? stop() : send(input.value)) }, t('aiSend'));
  const usageLine = el('span', { class: 'ai-usage' });
  const composer = el('div', { class: 'ai-compose' },
    el('div', { class: 'ai-context' }, scope, othersRow, issuesRow),
    input,
    el('div', { class: 'ai-send-row' }, usageLine, sendButton));

  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!busy) send(input.value);
  });

  // ---- connect (no key yet)

  const setup = el('div', { class: 'ai-setup', hidden: true });

  function renderSetup() {
    const error = el('p', { class: 'field-error', role: 'alert' });
    const keyInput = el('input', { class: 'input', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'sk-ant-…', 'aria-label': t('aiKeyLabel') });
    const remember = el('input', { type: 'checkbox', checked: true });
    const connect = el('button', { class: 'btn btn-primary', type: 'submit' }, t('aiConnect'));
    const form = el('form', {
      class: 'ai-setup-form',
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = '';
        const problem = keyProblem(keyInput.value);
        if (problem) { error.textContent = t(problem); keyInput.focus(); return; }
        connect.disabled = true;
        connect.textContent = t('aiChecking');
        try {
          await testKey(keyInput.value);
          storeKey(keyInput.value, remember.checked);
          keyInput.value = '';
          showSetup(false);
          input.focus();
        } catch (failure) {
          error.textContent = describe(failure);
        } finally {
          connect.disabled = false;
          connect.textContent = t('aiConnect');
        }
      },
    },
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, t('aiKeyLabel')), keyInput),
    el('label', { class: 'check' }, remember, el('span', {}, el('span', {}, t('aiRemember')), el('span', { class: 'check-note' }, t('aiRememberNote')))),
    error,
    el('div', { class: 'ai-setup-actions' },
      connect,
      storedKey() ? el('button', { class: 'btn', type: 'button', onclick: () => showSetup(false) }, t('cancel')) : null,
      el('a', { class: 'ai-link', href: KEY_PAGE, target: '_blank', rel: 'noopener noreferrer' }, t('aiGetKey'), icon(ICONS.external, 13))));
    clear(setup).append(
      el('h3', { class: 'ai-setup-title' }, t('aiSetupTitle')),
      el('p', {}, t('aiSetupText')),
      el('ul', { class: 'ai-setup-notes' },
        el('li', {}, t('aiSetupBilling')),
        el('li', {}, t('aiSetupPrivacy')),
        el('li', {}, t('aiSetupSends'))),
      form);
    return keyInput;
  }

  function showSetup(show) {
    setup.hidden = !show;
    list.hidden = show;
    composer.hidden = show;
    head.hidden = show;
    if (show) renderSetup().focus();
  }

  function openKeyMenu() {
    popupMenu(keyButton, [
      { label: t('aiChangeKey'), icon: ICONS.key, run: () => showSetup(true) },
      {
        label: t('aiForgetKey'), icon: ICONS.trash, danger: true,
        run: async () => {
          if (!await confirmDialog({ title: t('aiForgetKey'), message: t(keyIsRemembered() ? 'aiForgetConfirm' : 'aiForgetConfirmTab'), confirmLabel: t('aiForgetKey'), danger: true })) return;
          forgetKey();
          showSetup(true);
        },
      },
    ], { align: 'right' });
  }

  // ---- messages

  function describe(error) {
    const code = error && error.code ? error.code : 'aiFailed';
    const text = t(code) === code ? t('aiFailed') : t(code);
    return error && error.detail && !['aiKeyEmpty', 'aiStopped', 'aiOffline'].includes(code) ? `${text} (${error.detail})` : text;
  }

  function addUserTurn(request, context, issues) {
    const tags = [context.open.path.split('/').pop(), context.selection ? t('aiScopeSelection', { from: context.selection.fromLine, to: context.selection.toLine }) : t('aiScopeFile')];
    if (context.extra.length) tags.push(t('aiTagOthers', { count: context.extra.length }));
    if (issues) tags.push(t('aiTagIssues'));
    const wasNear = true;
    list.querySelectorAll('.ai-empty').forEach((node) => node.remove());
    list.append(el('div', { class: 'ai-msg ai-user' }, el('div', { class: 'ai-bubble' }, request), el('div', { class: 'ai-tags' }, tags.join(' · '))));
    stick(wasNear);
  }

  function addAssistantTurn() {
    const text = el('div', { class: 'ai-text' });
    const status = el('div', { class: 'ai-status' }, el('span', { class: 'ai-dots' }), el('span', {}, t('aiThinking')));
    const edits = el('div', { class: 'ai-edits' });
    const meta = el('div', { class: 'ai-meta' });
    const node = el('div', { class: 'ai-msg ai-assistant' }, text, status, edits, meta);
    list.append(node);
    list.scrollTop = list.scrollHeight;
    let latest = '';
    let frame = 0;
    return {
      node, edits, meta,
      setStatus(label) { status.lastChild.textContent = label; },
      setText(value) {
        latest = value;
        if (frame) return;
        frame = requestAnimationFrame(() => { frame = 0; const wasNear = nearBottom(); renderText(text, latest); stick(wasNear); });
      },
      finish(value) {
        cancelAnimationFrame(frame);
        frame = 0;
        const wasNear = nearBottom();
        if (value != null) renderText(text, value);
        status.remove();
        stick(wasNear);
      },
      fail(message, action) {
        this.finish(null);
        node.append(el('div', { class: 'ai-error', role: 'alert' }, icon(ICONS.alert, 15), el('span', {}, message), action || null));
        list.scrollTop = list.scrollHeight;
      },
    };
  }

  // ---- edits

  function editCard(call, edit, index, refreshGroup) {
    const where = el('button', { class: 'ai-where', type: 'button', title: t('aiShowInEditor') });
    const state = el('span', { class: 'ai-state' });
    const applyButton = el('button', { class: 'btn btn-primary btn-small', type: 'button', onclick: () => { applyEdits(call, [edit]); refreshGroup(); } }, t('aiApply'));
    const skipButton = el('button', { class: 'btn btn-small', type: 'button', onclick: () => { edit.state = 'skipped'; refreshGroup(); } }, t('aiSkip'));
    const restoreButton = el('button', { class: 'btn btn-small', type: 'button', onclick: () => { edit.state = 'pending'; refreshGroup(); } }, t('aiRestore'));
    const node = el('div', { class: 'ai-edit' },
      el('div', { class: 'ai-edit-head' }, where, state),
      edit.note ? el('p', { class: 'ai-note' }, edit.note) : null,
      diffView(edit.old, edit.new),
      el('div', { class: 'ai-edit-actions' }, applyButton, skipButton, restoreButton));

    const place = () => {
      const text = hooks.readFile(call.path);
      return text == null ? { error: 'missing' } : { text, ...locate(text, edit.state === 'applied' ? edit.new : edit.old) };
    };
    where.addEventListener('click', () => {
      hooks.open(call.path);
      const found = place();
      if (found.error) { toast(t(edit.state === 'applied' ? 'aiMoved' : 'aiStale'), { type: 'warning' }); return; }
      hooks.show(call.path, found.from, found.to);
    });

    const card = {
      edit,
      refresh() {
        // An edit waiting for a verdict goes stale when someone rewrites that passage; it comes back if they undo.
        if (edit.state === 'pending' || edit.state === 'stale') edit.state = place().error ? 'stale' : 'pending';
        // An applied edit that was taken back in the editor (Ctrl+Z) waits for a verdict again: its new text is gone and the old is back.
        else if (edit.state === 'applied') {
          const text = hooks.readFile(call.path);
          if (text != null && (!edit.new || locate(text, edit.new).error === 'missing') && !locate(text, edit.old).error) edit.state = 'pending';
        }
        const found = edit.state === 'missing' || edit.state === 'skipped' ? { error: true } : place();
        const line = found.error ? null : found.text.slice(0, found.from).split('\n').length;
        clear(where).append(`${t('aiEditNumber', { index: index + 1 })}${line ? ` · ${t('aiLine', { line })}` : ''}`);
        where.disabled = !!found.error;
        node.dataset.state = edit.state;
        state.textContent = { applied: t('aiApplied'), skipped: t('aiSkipped'), missing: t('aiMissing'), stale: t('aiStale') }[edit.state] || '';
        applyButton.hidden = skipButton.hidden = edit.state !== 'pending';
        restoreButton.hidden = edit.state !== 'skipped';
        applyButton.disabled = hooks.context().readOnly;
      },
    };
    return { node, card };
  }

  function addCall(turn, call) {
    const title = el('span', { class: 'ai-group-title' });
    const applyAll = el('button', { class: 'btn btn-small', type: 'button' });
    const group = el('div', { class: 'ai-group' }, el('div', { class: 'ai-group-head' }, title, applyAll));
    const own = [];
    const refreshGroup = () => {
      const wasNear = nearBottom();
      own.forEach((card) => card.refresh());
      const pending = call.edits.filter((edit) => edit.state === 'pending');
      title.textContent = t('aiEditsTitle', { path: call.path, count: call.edits.length });
      applyAll.textContent = t('aiApplyAll', { count: pending.length });
      applyAll.hidden = pending.length < 2 || hooks.context().readOnly;
      stick(wasNear);
    };
    applyAll.addEventListener('click', () => { applyEdits(call, call.edits.filter((edit) => edit.state === 'pending')); refreshGroup(); });
    call.edits.forEach((edit, index) => {
      const { node, card } = editCard(call, edit, index, refreshGroup);
      own.push(card);
      group.append(node);
    });
    if (hooks.context().readOnly) group.append(el('p', { class: 'hint' }, t('aiReadOnly')));
    turn.edits.append(group);
    groups.push(refreshGroup);
    refreshGroup();
  }

  /** Put accepted edits into the file: one change to the document, so one Ctrl+Z takes them all back. */
  function applyEdits(call, edits) {
    if (hooks.context().readOnly) { toast(t('aiReadOnly'), { type: 'warning' }); return; }
    const text = hooks.open(call.path) ? hooks.readFile(call.path) : null;
    const changes = [];
    for (const edit of edits) {
      const place = text == null ? { error: 'missing' } : locate(text, edit.old);
      if (place.error) edit.state = 'stale';
      else changes.push({ from: place.from, to: place.to, insert: replacementFor(edit, place), edit });
    }
    changes.sort((a, b) => a.from - b.from);
    const usable = changes.filter((change, index) => {
      const fits = index === 0 || change.from >= changes[index - 1].to;
      if (!fits) change.edit.state = 'stale';
      return fits;
    });
    if (!usable.length) { toast(t('aiStale'), { type: 'warning' }); return; }
    const ok = hooks.applyChanges(call.path, usable.map(({ from, to, insert }) => ({ from, to, insert, expect: text.slice(from, to) })));
    for (const change of usable) change.edit.state = ok ? 'applied' : 'stale';
    if (!ok) toast(t('aiStale'), { type: 'warning' });
  }

  // ---- sending

  function setBusy(value) {
    busy = value;
    sendButton.textContent = value ? t('aiStop') : t('aiSend');
    sendButton.classList.toggle('btn-primary', !value);
    newButton.disabled = value;
    modelSelect.disabled = value;
  }

  function stop() { if (abort) abort.abort(); }

  function showUsage() {
    const usage = conversation.usage;
    usageLine.textContent = usage.requests
      ? t('aiUsage', { input: number(usage.input + usage.cacheRead + usage.cacheWrite), output: number(usage.output), cost: usage.cost < 0.01 ? usage.cost.toFixed(3) : usage.cost.toFixed(2) })
      : '';
    usageLine.title = usage.requests ? t('aiUsageNote', { cached: number(usage.cacheRead) }) : '';
  }

  async function send(value, { withIssues = false } = {}) {
    const request = String(value || '').trim();
    if (busy || !request) return;
    if (!storedKey()) { showSetup(true); return; }
    const base = hooks.context();
    if (!base.open) { toast(t('aiNoFile'), { type: 'warning' }); return; }
    const report = hooks.issues();
    const issues = (withIssues || issuesBox.checked) && report.text ? report.text : '';
    const extra = othersBox.checked ? hooks.otherSources().filter((file) => file.path !== base.open.path) : [];
    const context = {
      files: base.files, main: base.main, open: base.open, extra, issues,
      selection: base.selection ? { path: base.open.path, ...base.selection } : null,
    };
    const size = [base.open, ...extra].reduce((sum, file) => sum + (conversation.sent.has(file.path) ? 0 : file.text.length), 0);
    if (size > SIZE_LIMIT) { toast(t('aiTooLarge', { size: number(size / 1000) }), { type: 'warning', timeout: 8000 }); return; }

    addUserTurn(request, context, issues);
    input.value = '';
    issuesBox.checked = false;
    const turn = addAssistantTurn();
    abort = new AbortController();
    setBusy(true);
    try {
      const result = await ask(conversation, {
        modelId: modelSelect.value, request, context, readFile: hooks.readFile, signal: abort.signal,
        onEvent: (event) => {
          if (event.type === 'text') turn.setText(event.text);
          else if (event.type === 'phase') turn.setStatus(t({ thinking: 'aiThinking', writing: 'aiWriting', editing: 'aiEditing', fixing: 'aiFixing' }[event.phase] || 'aiThinking', { chars: 0 }));
          else if (event.type === 'progress') turn.setStatus(t('aiEditing', { chars: number(event.chars) }));
        },
      });
      if (result.kind === 'refusal') {
        turn.fail(t('aiRefused'));
      } else {
        turn.finish(result.text || (result.calls.length ? '' : t('aiNoAnswer')));
        for (const call of result.calls) addCall(turn, call);
        if (result.calls.length && !hooks.context().readOnly) turn.edits.append(el('p', { class: 'hint ai-undo' }, t('aiUndoHint')));
        const notes = [];
        if (result.truncated) notes.push(t('aiTruncated'));
        else if (result.unusable) notes.push(t('aiUnusable'));
        if (result.fellBack) notes.push(t('aiFellBack', { model: result.servedBy }));
        if (notes.length) clear(turn.meta).append(notes.join(' '));
        list.scrollTop = list.scrollHeight;
      }
    } catch (error) {
      const again = el('button', { class: 'btn btn-small', type: 'button', onclick: () => { input.value = request; input.focus(); } }, t('aiReuse'));
      const fix = error && error.code === 'aiKeyRejected'
        ? el('button', { class: 'btn btn-small', type: 'button', onclick: () => showSetup(true) }, t('aiChangeKey'))
        : again;
      turn.fail(describe(error), fix);
    } finally {
      abort = null;
      setBusy(false);
      showUsage();
      refresh();
    }
  }

  function reset() {
    if (busy) return;
    conversation = new Conversation();
    groups = [];
    clear(list).append(emptyState());
    showUsage();
    input.focus();
  }

  /** The open file, the selection or the compile result changed: say what the next request will be about. */
  function refresh() {
    const base = hooks.context();
    clear(scope);
    if (!base.open) scope.append(t('aiNoFile'));
    else {
      scope.append(
        el('span', { class: 'ai-scope-file' }, base.open.path.split('/').pop()),
        el('span', { class: `chip ${base.selection ? '' : 'chip-plain'}` }, base.selection ? t('aiScopeSelection', { from: base.selection.fromLine, to: base.selection.toLine }) : t('aiScopeFile')));
    }
    const others = hooks.otherSources().filter((file) => !base.open || file.path !== base.open.path).length;
    othersRow.hidden = !others;
    othersLabel.textContent = t('aiOthers', { count: others });
    const report = hooks.issues();
    issuesRow.hidden = !report.text;
    issuesLabel.textContent = t('aiIssues', { errors: report.errors, warnings: report.warnings });
    for (const refreshGroup of groups) refreshGroup();
  }

  host.append(head, list, setup, composer);
  clear(list).append(emptyState());
  showUsage();
  refresh();
  if (!storedKey()) showSetup(true);

  return {
    refresh,
    focus() { if (setup.hidden) input.focus(); else { const field = setup.querySelector('input[type=password]'); if (field) field.focus(); } },
    get busy() { return busy; },
    destroy() { stop(); clear(host); },
  };
}
