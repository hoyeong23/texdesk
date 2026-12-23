// Entry point: routing, sign-in / sign-up, the project list, and opening a project.

import { describeError, openAccount } from './account.js';
import {
  Remote, createProject, currentUser, deleteProject, isConfigured, listProjects, removeMember, renameProject,
  signIn, signOut, signUp, signupInfo,
} from './backend.js';
import { copyProject } from './copyproject.js';
import { t } from './i18n.js';
import { Project, starterFiles } from './project.js';
import { clearLastPdfs } from './store.js';
import { applyFonts } from './fonts.js';
import { applyTheme } from './theme.js';
import { confirmDialog, popupMenu, promptDialog, toast } from './ui.js';
import { ICONS, clear, el, encodeUtf8, icon } from './util.js';
import { mountWorkspace } from './workspace.js';

const root = document.getElementById('app');
const session = { user: null, checked: false };
let mounted = null;
let renderId = 0;

const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

applyTheme();
applyFonts();
window.addEventListener('hashchange', () => render());
render();

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  if (hash === 'local') return { name: 'local' };
  const parts = hash.split('/').filter(Boolean);
  if (parts[0] === 'p' && PROJECT_ID.test(parts[1] || '')) return { name: 'project', id: parts[1] };
  return { name: 'home' };
}

async function logout() {
  await signOut();
  clearLastPdfs(); // the next person at this browser must not be shown this account's papers
  session.user = null;
  if (location.hash && location.hash !== '#/') location.hash = '#/';
  else render();
}

async function render() {
  const id = ++renderId;
  if (mounted) { mounted.destroy(); mounted = null; }
  const route = parseRoute();
  document.title = 'TeXDesk';
  try {
    if (route.name === 'local') return await openLocal(id);
    if (!isConfigured()) return renderNotConfigured();
    if (!session.checked) {
      renderLoading(t('loading'));
      session.user = await currentUser();
      session.checked = true;
      if (id !== renderId) return;
    }
    if (!session.user) return await renderAuth(id);
    if (route.name === 'project') return await openProject(route.id, id);
    return await renderProjects(id);
  } catch (error) {
    if (id !== renderId) return;
    if (error && error.code === 'tex_not_signed_in') {
      session.user = null;
      await signOut();
      clearLastPdfs();
      return renderAuth(id).catch(renderError);
    }
    renderError(error);
  }
}

// ---------------------------------------------------------------- simple screens

function shell(...children) {
  const user = session.user;
  clear(root).append(el('div', { class: 'screen home-screen' },
    el('header', { class: 'home-head' },
      el('a', { class: 'brand', href: '#/' }, el('span', { class: 'brand-mark' }, 'TeX'), el('span', { class: 'brand-name' }, 'Desk')),
      user ? el('div', { class: 'home-user' },
        el('button', { class: 'btn', type: 'button', onclick: () => openAccount(user, { onLogout: logout, onChange: () => render() }) },
          icon(ICONS.settings, 15), el('span', {}, user.name)),
        el('button', { class: 'btn', type: 'button', onclick: logout }, t('logout'))) : null),
    el('main', { class: 'home-main' }, children)));
}

function renderLoading(message, progress = null) {
  shell(el('div', { class: 'center-card' },
    el('div', { class: 'spinner' }),
    el('p', {}, message),
    progress ? el('div', { class: 'progress' }, el('div', { class: 'progress-bar', style: { width: `${progress}%` } })) : null));
}

function renderError(error) {
  shell(el('div', { class: 'center-card' },
    el('h2', {}, t('errTitle')),
    el('p', { class: 'field-error' }, describeError(error)),
    el('div', { class: 'row' },
      el('button', { class: 'btn btn-primary', type: 'button', onclick: () => render() }, t('retry')),
      el('a', { class: 'btn', href: '#/' }, t('allProjects')))));
}

function renderNotConfigured() {
  shell(el('div', { class: 'center-card' },
    el('h2', {}, t('notConfiguredTitle')),
    el('p', {}, t('notConfiguredText')),
    el('a', { class: 'btn', href: '#/local' }, icon(ICONS.play, 13), t('tryButton'))));
}

// ---------------------------------------------------------------- sign in / sign up

async function renderAuth(id, mode = 'login') {
  let info = { first: false, open: true };
  try { info = await signupInfo(); } catch { /* the form still works; the server decides */ }
  if (id !== renderId) return;
  if (info.first) mode = 'signup';

  const field = (label, input) => el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), input);
  const name = el('input', { class: 'input', type: 'text', maxlength: '60', autocomplete: 'name', placeholder: t('namePlaceholder') });
  const email = el('input', { class: 'input', type: 'email', autocomplete: 'email', placeholder: 'name@example.com', required: true });
  const password = el('input', { class: 'input', type: 'password', autocomplete: mode === 'signup' ? 'new-password' : 'current-password', required: true });
  const code = el('input', { class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false' });
  const error = el('p', { class: 'field-error', role: 'alert' });
  const submit = el('button', { class: 'btn btn-primary btn-wide', type: 'submit' }, mode === 'signup' ? t('signUp') : t('signIn'));
  const signupClosed = mode === 'signup' && !info.first && !info.open;

  const form = el('form', {
    class: 'auth-form',
    onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = '';
      if (mode === 'signup' && !name.value.trim()) { error.textContent = t('invalidName'); name.focus(); return; }
      if (mode === 'signup' && password.value.length < 8) { error.textContent = t('errWeakPassword'); password.focus(); return; }
      submit.disabled = true;
      try {
        session.user = mode === 'signup'
          ? await signUp({ email: email.value.trim(), password: password.value, name: name.value.trim(), code: code.value.trim() })
          : await signIn({ email: email.value.trim(), password: password.value });
        if (!session.user) throw new Error(t('errSignedOut'));
        render();
      } catch (failure) {
        error.textContent = describeError(failure);
        submit.disabled = false;
      }
    },
  },
  mode === 'signup' ? field(t('displayName'), name) : null,
  field(t('email'), email),
  field(mode === 'signup' ? t('passwordNew') : t('password'), password),
  mode === 'signup' && !info.first ? field(t('signupCode'), code) : null,
  mode === 'signup' && info.first ? el('p', { class: 'hint' }, t('firstUserNote')) : null,
  mode === 'signup' && !info.first ? el('p', { class: 'hint' }, signupClosed ? t('signupClosed') : t('signupCodeHelp')) : null,
  error, submit);

  const switchLink = el('button', { class: 'link-btn', type: 'button', onclick: () => renderAuth(id, mode === 'signup' ? 'login' : 'signup') },
    mode === 'signup' ? t('haveAccount') : t('noAccount'));

  shell(
    el('section', { class: 'hero' },
      el('h1', {}, t('heroTitle')),
      el('p', { class: 'hero-lead' }, t('heroLead'))),
    el('div', { class: 'home-grid' },
      el('section', { class: 'card' },
        el('h2', {}, mode === 'signup' ? t('signUpTitle') : t('signInTitle')),
        form,
        info.first ? null : switchLink),
      el('section', { class: 'card' },
        el('h2', {}, t('howTitle')),
        el('ul', { class: 'feature-list' },
          el('li', {}, el('strong', {}, t('how1Title')), el('span', {}, t('how1Text'))),
          el('li', {}, el('strong', {}, t('how2Title')), el('span', {}, t('how2Text'))),
          el('li', {}, el('strong', {}, t('how3Title')), el('span', {}, t('how3Text')))),
        el('a', { class: 'btn', href: '#/local' }, icon(ICONS.play, 13), t('tryButton')))));
  (mode === 'signup' ? name : email).focus();
}

// ---------------------------------------------------------------- project list

const ROLE_LABEL = { owner: 'roleOwner', editor: 'roleEditor', viewer: 'roleViewer' };

async function renderProjects(id) {
  renderLoading(t('loadingProjects'));
  const projects = await listProjects();
  if (id !== renderId) return;
  const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  const list = el('div', { class: 'repo-list' });
  const draw = (query) => {
    const needle = query.trim().toLowerCase();
    const shown = projects.filter((project) => !needle || project.name.toLowerCase().includes(needle));
    clear(list).append(...shown.map((project) => el('div', { class: 'repo-row' },
      el('a', { class: 'repo', href: `#/p/${project.id}` },
        icon(ICONS.folder, 16),
        el('span', { class: 'repo-name' }, project.name),
        project.role === 'owner' ? null : el('span', { class: 'repo-owner' }, project.owner),
        el('span', { class: `chip ${project.role === 'viewer' ? 'chip-warn' : ''}` }, t(ROLE_LABEL[project.role])),
        project.members > 1 ? el('span', { class: 'repo-date' }, t('memberCount', { count: project.members })) : null,
        el('span', { class: 'repo-date' }, formatter.format(new Date(project.updated_at)))),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': t('projectMenu', { name: project.name }), onclick: (event) => openProjectMenu(event.currentTarget, project) }, icon(ICONS.more, 16)))));
    if (!shown.length) list.append(el('p', { class: 'hint' }, projects.length ? t('noMatch') : t('noProjects')));
  };
  const search = el('input', { class: 'input', type: 'search', placeholder: t('searchProjects'), 'aria-label': t('searchProjects'), oninput: (event) => draw(event.currentTarget.value) });
  draw('');

  shell(el('section', { class: 'card card-wide' },
    el('div', { class: 'card-head' },
      el('h2', {}, t('projectsTitle')),
      el('div', { class: 'card-tools' },
        projects.length > 6 ? search : null,
        el('button', { class: 'btn btn-primary', type: 'button', onclick: newProject }, icon(ICONS.plus, 14), t('newProject')))),
    list));
}

async function newProject() {
  const name = await promptDialog({
    title: t('newProject'), label: t('projectName'), placeholder: t('projectNamePlaceholder'), confirmLabel: t('create'),
    validate: (value) => (value.trim() && value.trim().length <= 120 ? null : t('invalidName')),
  });
  if (name == null) return;
  try {
    const id = await createProject(name.trim());
    const items = Object.entries(starterFiles(name.trim())).map(([path, text]) => ({ path, deleted: false, isText: true, bytes: encodeUtf8(text) }));
    await new Remote(id).commit('0', items);
    location.hash = `#/p/${id}`;
  } catch (error) {
    toast(describeError(error), { type: 'error' });
  }
}

function openProjectMenu(button, project) {
  const act = (work) => async () => {
    try { if (await work() !== false) render(); } catch (error) { toast(describeError(error), { type: 'error' }); }
  };
  const copy = {
    label: t('copyProject'), icon: ICONS.copy,
    run: async () => {
      const name = await promptDialog({
        title: t('copyProject'), label: t('projectName'), value: t('copyProjectName', { name: project.name }).slice(0, 120), confirmLabel: t('copyProject'),
        validate: (value) => (value.trim() && value.trim().length <= 120 ? null : t('invalidName')),
      });
      if (name == null) return;
      const done = toast(t('copyingProject'), { timeout: 0 });
      try {
        await copyProject(project.id, name.trim());
        toast(t('projectCopied'), { type: 'success' });
        if (/^#?\/?$/.test(location.hash)) render(); // unless they have gone somewhere else meanwhile
      } catch (error) { toast(describeError(error), { type: 'error' }); } finally { done(); }
    },
  };
  const items = project.role === 'owner' ? [
    copy,
    {
      label: t('rename'), icon: ICONS.edit,
      run: act(async () => {
        const name = await promptDialog({ title: t('rename'), label: t('projectName'), value: project.name, confirmLabel: t('ok'), validate: (value) => (value.trim() ? null : t('invalidName')) });
        if (name == null) return false;
        await renameProject(project.id, name.trim());
        return true;
      }),
    },
    {
      label: t('deleteProject'), icon: ICONS.trash, danger: true,
      run: act(async () => {
        if (!await confirmDialog({ title: t('deleteProject'), message: t('deleteProjectConfirm', { name: project.name }), confirmLabel: t('delete'), danger: true })) return false;
        await deleteProject(project.id);
        return true;
      }),
    },
  ] : [
    copy,
    {
      label: t('leaveProject'), icon: ICONS.trash, danger: true,
      run: act(async () => {
        if (!await confirmDialog({ title: t('leaveProject'), message: t('leaveProjectConfirm', { name: project.name }), confirmLabel: t('leaveProject'), danger: true })) return false;
        await removeMember(project.id, session.user.id);
        return true;
      }),
    },
  ];
  popupMenu(button, items, { align: 'right' });
}

// ---------------------------------------------------------------- opening projects

function mount(project) {
  if (!project.local) document.title = `${project.name} · TeXDesk`;
  mounted = mountWorkspace(root, {
    project,
    user: project.local ? null : session.user,
    onHome: () => { location.hash = '#/'; },
    onLogout: logout,
    describeError,
  });
}

async function openLocal(id) {
  renderLoading(t('loading'));
  const project = new Project({ labels: { mine: t('conflictMine'), theirs: t('conflictTheirs') } });
  await project.open();
  if (id !== renderId) return;
  if (!project.listFiles().length) {
    for (const [path, text] of Object.entries(starterFiles())) project.createFile(path, text);
    await project.sync();
  }
  mount(project);
}

async function openProject(projectId, id) {
  renderLoading(t('openingProject'));
  const project = new Project({
    remote: new Remote(projectId), id: projectId,
    labels: { mine: t('conflictMine'), theirs: t('conflictTheirs') },
  });
  try {
    await project.open((done, total) => {
      if (id === renderId && total) renderLoading(t('downloadingFiles', { done, total }), (done / total) * 100);
    });
  } catch (error) {
    project.stop();
    throw error;
  }
  if (id !== renderId) { project.stop(); return; }
  mount(project);
}
