// The project chat: short messages between the members of a project.
//
// There is no connection of its own. The pulse every open editor already sends (live.js) reports the id of the
// newest message; when that is ahead of what this browser has, the missing messages are fetched.

import { clearChat, isMissingFunction, listChat, sendChat } from './backend.js';
import { t } from './i18n.js';
import { colorOf, when } from './live.js';
import { confirmDialog, toast } from './ui.js';
import { ICONS, clear, el, icon, readSetting, writeSetting } from './util.js';

/**
 * @param {{
 *   project: import('./project.js').Project, user: {id: string}, host: HTMLElement, toolsEl: HTMLElement, badgeEl: HTMLElement,
 *   describeError: (error: unknown) => string,
 * }} options  host: the panel to fill; toolsEl: the panel's row of header buttons; badgeEl: shows how many messages have not been read
 */
export function createChat({ project, user, host, toolsEl, badgeEl, describeError }) {
  const readKey = `texdesk.chatRead:${project.id}`;
  let messages = [];
  let lastId = 0;                       // newest message this browser has
  let readId = Number(readSetting(readKey, 0)) || 0;
  let latest = null;                    // newest message the server has, as far as the pulse told us
  let clearedTo = 0;                    // messages up to this id were cleared by the owner
  let available = true;
  let visible = false;
  let loading = false;
  let stopped = false;

  const listEl = el('div', { class: 'chat-list', role: 'log', 'aria-live': 'polite' });
  const error = el('p', { class: 'field-error', role: 'alert' });
  const input = el('textarea', {
    class: 'input chat-input', rows: '2', maxlength: '2000', placeholder: t('chatPlaceholder'), 'aria-label': t('chatPlaceholder'), title: t('chatHint'),
    onkeydown: (event) => {
      // Enter sends; Shift+Enter starts a new line. While a Korean syllable is still being composed, Enter only finishes it.
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      submit();
    },
  });
  const sendButton = el('button', { class: 'btn btn-primary chat-send', type: 'button', title: t('chatSend'), 'aria-label': t('chatSend'), onclick: () => submit() }, icon(ICONS.send, 15));
  const compose = el('div', { class: 'chat-compose' }, error, el('div', { class: 'chat-row' }, input, sendButton));
  clear(host).append(listEl, compose);

  // Emptying the chat takes it away from everybody, so only the owner gets the button.
  const clearButton = project.role === 'owner'
    ? el('button', { class: 'icon-btn', type: 'button', title: t('chatClear'), 'aria-label': t('chatClear'), onclick: () => clearAll() }, icon(ICONS.trash, 15))
    : null;
  if (clearButton) toolsEl.prepend(clearButton);

  const nearBottom = () => listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 60;

  function renderBadge() {
    const unread = visible ? 0 : messages.filter((message) => message.id > readId && message.author_id !== user.id).length;
    badgeEl.textContent = unread ? (unread > 99 ? '99+' : String(unread)) : '';
    badgeEl.hidden = !unread;
  }

  function markRead() {
    if (lastId <= readId) return;
    readId = lastId;
    writeSetting(readKey, readId);
  }

  function messageView(message, previous) {
    const mine = message.author_id === user.id;
    // Messages one person sends in a row share one name line.
    const follows = previous && previous.author_id === message.author_id && new Date(message.at) - new Date(previous.at) < 5 * 60000;
    return el('div', { class: `chat-message ${mine ? 'mine' : ''} ${follows ? 'follows' : ''}` },
      follows ? null : el('div', { class: 'comment-meta' },
        el('span', { class: 'comment-dot', style: { backgroundColor: colorOf(message.author_id || message.author) } }),
        el('span', { class: 'comment-author' }, mine ? t('you') : (message.author || '?')),
        el('span', { class: 'comment-time' }, when(message.at))),
      el('div', { class: 'chat-body', title: when(message.at) }, message.body));
  }

  function render(stick) {
    clear(listEl);
    if (clearButton) { clearButton.hidden = !available; clearButton.disabled = !messages.length; }
    if (!available) { listEl.append(el('p', { class: 'hint chat-empty' }, t('chatMissing'))); compose.hidden = true; return; }
    compose.hidden = false;
    if (!messages.length) listEl.append(el('p', { class: 'hint chat-empty' }, t('chatEmpty')));
    messages.forEach((message, index) => listEl.append(messageView(message, messages[index - 1])));
    if (stick) listEl.scrollTop = listEl.scrollHeight;
  }

  async function load() {
    if (loading || stopped || !available) return;
    loading = true;
    try {
      const items = await listChat(project.id, lastId);
      if (stopped) return;
      if (items && items.length) {
        const stick = nearBottom();
        messages = messages.concat(items.filter((item) => item.id > lastId)).slice(-500);
        if (messages.length) lastId = messages[messages.length - 1].id;
        if (visible) markRead();
        render(stick || items[items.length - 1].author_id === user.id);
      }
    } catch (failure) {
      if (isMissingFunction(failure)) { available = false; render(false); }
    } finally {
      loading = false;
      renderBadge();
    }
    if (latest != null && latest > lastId && !stopped && available) load(); // more arrived meanwhile
  }

  async function submit() {
    const body = input.value.trim();
    if (!body || sendButton.disabled) { input.focus(); return; }
    error.textContent = '';
    sendButton.disabled = true;
    try {
      await sendChat(project.id, body);
      input.value = '';
      await load();
    } catch (failure) {
      error.textContent = describeError(failure);
    } finally {
      sendButton.disabled = false;
      input.focus();
    }
  }

  // Drops what the owner cleared. lastId moves along too, so nothing older is ever asked for again.
  function applyCleared(upTo) {
    if (!(upTo > clearedTo)) return;
    clearedTo = upTo;
    lastId = Math.max(lastId, upTo);
    if (!messages.length) return;
    messages = messages.filter((message) => message.id > upTo);
    render(true);
    renderBadge();
  }

  async function clearAll() {
    if (!messages.length || clearButton.dataset.busy) return;
    if (!await confirmDialog({ title: t('chatClear'), message: t('chatClearConfirm'), confirmLabel: t('chatClearConfirmLabel'), danger: true })) return;
    if (stopped) return;
    clearButton.dataset.busy = '1';
    try {
      applyCleared(Number(await clearChat(project.id)) || 0);
      toast(t('chatCleared'));
    } catch (failure) {
      toast(isMissingFunction(failure) ? t('chatClearMissing') : describeError(failure), { type: 'error' });
    } finally {
      delete clearButton.dataset.busy;
    }
  }

  render(false);
  renderBadge();

  return {
    /** @param {object|null} result what tex_pulse answered; null when the database has no live.sql at all */
    onPulse(result) {
      if (stopped) return;
      // A database whose live.sql is older than the chat answers without the counter.
      if (!result || result.chat == null) {
        if (available) { available = false; render(false); renderBadge(); }
        return;
      }
      if (!available) { available = true; render(true); }
      applyCleared(Number(result.chat_cleared) || 0); // absent on a database whose live.sql is older than the button
      latest = Number(result.chat) || 0;
      if (latest > lastId) load();
    },
    setVisible(shown) {
      visible = shown;
      if (shown) {
        markRead();
        listEl.scrollTop = listEl.scrollHeight;
      }
      renderBadge();
    },
    focus() { if (available) input.focus(); },
    destroy() { stopped = true; },
  };
}
