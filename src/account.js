// Error messages and the account dialog (name, password, and for the administrator the sign-up code).

import { adminInfo, changePassword, setName, setSignupCode } from './backend.js';
import { t } from './i18n.js';
import { modal, toast } from './ui.js';
import { el } from './util.js';

const ERROR_KEYS = {
  offline: 'errNetwork',
  tex_not_signed_in: 'errSignedOut',
  tex_not_member: 'errNoAccess',
  tex_read_only: 'errReadOnly',
  tex_owner_only: 'errOwnerOnly',
  tex_admin_only: 'errOwnerOnly',
  tex_user_not_found: 'errUserNotFound',
  tex_is_owner: 'errIsOwner',
  tex_bad_name: 'invalidName',
  tex_bad_path: 'invalidPath',
  tex_file_too_large: 'errTooLarge',
  tex_signup_code_invalid: 'errSignupCode',
  tex_bad_comment: 'errBadComment',
  tex_comment_gone: 'errCommentGone',
  tex_not_yours: 'errOwnerOnly',
  tex_too_many_comments: 'errTooManyComments',
  PGRST202: 'liveMissing',
  42883: 'liveMissing',
  bad_login: 'errBadLogin',
  email_taken: 'errEmailTaken',
  weak_password: 'errWeakPassword',
  same_password: 'errSamePassword',
  confirm_email: 'errConfirmEmail',
  bad_email: 'errBadEmail',
  rate_limited: 'errRateLimit',
};

export function describeError(error) {
  const key = error && ERROR_KEYS[error.code];
  if (key) return t(key);
  return error && error.message ? error.message : String(error);
}

/** @param {{id: string, email: string, name: string, is_admin: boolean}} user  `user.name` is updated in place when changed */
export function openAccount(user, { onLogout, onChange = () => {} }) {
  const nameInput = el('input', { class: 'input', type: 'text', maxlength: '60', value: user.name, autocomplete: 'name', 'aria-label': t('displayName') });
  const passwordInput = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: t('newPassword'), 'aria-label': t('newPassword') });
  const row = (label, ...controls) => el('div', { class: 'field' }, el('span', { class: 'field-label' }, label), el('div', { class: 'inline-form' }, controls));
  const run = (action, done) => async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await action();
      toast(done, { type: 'success' });
    } catch (error) {
      toast(describeError(error), { type: 'error' });
    } finally {
      button.disabled = false;
    }
  };

  const adminBox = el('div', { class: 'admin-box' });
  const dialog = modal({
    title: t('account'),
    body: [
      el('p', { class: 'modal-text' }, user.email, user.is_admin ? el('span', { class: 'chip chip-inline' }, t('admin')) : null),
      row(t('displayName'), nameInput, el('button', {
        class: 'btn', type: 'button',
        onclick: run(async () => {
          const name = nameInput.value.trim();
          if (!name) throw Object.assign(new Error(t('invalidName')), { code: 'tex_bad_name' });
          await setName(name);
          user.name = name;
          onChange();
        }, t('saved')),
      }, t('save'))),
      row(t('changePassword'), passwordInput, el('button', {
        class: 'btn', type: 'button',
        onclick: run(async () => {
          if (passwordInput.value.length < 8) throw Object.assign(new Error(t('errWeakPassword')), { code: 'weak_password' });
          await changePassword(passwordInput.value);
          passwordInput.value = '';
        }, t('passwordChanged')),
      }, t('save'))),
      adminBox,
    ],
    actions: [
      { label: t('logout'), run: () => { onLogout(); } },
      { label: t('close'), primary: true },
    ],
  });

  if (user.is_admin) {
    adminInfo().then((info) => {
      const codeInput = el('input', { class: 'input', type: 'text', maxlength: '100', value: info.signup_code, spellcheck: 'false', autocomplete: 'off', 'aria-label': t('signupCode') });
      const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
      adminBox.append(
        el('h3', { class: 'section-title' }, t('adminTitle')),
        row(t('signupCode'), codeInput, el('button', {
          class: 'btn', type: 'button',
          onclick: run(() => setSignupCode(codeInput.value.trim()), t('saved')),
        }, t('save'))),
        el('p', { class: 'hint' }, t('signupCodeNote')),
        el('h3', { class: 'section-title' }, t('adminUsers', { count: info.users.length })),
        el('div', { class: 'member-list' }, info.users.map((member) => el('div', { class: 'member' },
          el('span', { class: 'member-main' }, el('span', { class: 'member-name' }, member.name), el('span', { class: 'member-email' }, member.email)),
          member.is_admin ? el('span', { class: 'chip' }, t('admin')) : null,
          el('span', { class: 'repo-date' }, formatter.format(new Date(member.created_at)))))));
    }).catch((error) => adminBox.append(el('p', { class: 'field-error' }, describeError(error))));
  }
  return dialog;
}
