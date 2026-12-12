// Entry point: routing, GitHub sign-in, project list, and opening a project.

import { GitHub, GitHubError } from './github.js';
import { t } from './i18n.js';
import { decodeInvite, getGuestName, getInvite, guestAuthor, inviteNeedsPassword, listInvites, removeInvite, setGuestName, storeInvite } from './invite.js';
import { Project, starterFiles } from './project.js';
import { applyTheme } from './theme.js';
import { toast } from './ui.js';
import { ICONS, clear, el, encodeUtf8, icon, readSetting, writeSetting } from './util.js';
import { mountWorkspace } from './workspace.js';

const root = document.getElementById('app');
const session = { gh: null, user: null };
let mounted = null;
let renderId = 0;
let guestSession = false;

const TOKEN_KEY = 'texdesk.token';
const CLASSIC_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=TeXDesk';
const FINE_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=TeXDesk&description=LaTeX+editor&contents=write';

applyTheme();
window.addEventListener('hashchange', () => render());
render();

function parseRoute() {
  let hash = location.hash.replace(/^#\/?/, '');
  let invite = null;
  const query = hash.indexOf('?');
  if (query >= 0) {
    invite = new URLSearchParams(hash.slice(query + 1)).get('invite');
    hash = hash.slice(0, query);
  }
  try { hash = decodeURIComponent(hash); } catch { /* keep raw */ }
  if (hash === 'local') return { name: 'local' };
  const parts = hash.split('/').filter(Boolean);
  const valid = /^[A-Za-z0-9_.-]+$/;
  if (parts.length >= 2 && valid.test(parts[0]) && valid.test(parts[1])) {
    return { name: 'repo', owner: parts[0], repo: parts[1], branch: parts.slice(2).join('/') || null, invite };
  }
  return { name: 'home' };
}

const routeHash = (route) => `#/${route.owner}/${route.repo}${route.branch ? `/${route.branch}` : ''}`;

function describeError(error) {
  if (error instanceof GitHubError) {
    if (error.status === 0) return t('errNetwork');
    if (error.status === 401) return guestSession ? t('errInvite') : t('errToken');
    if (error.message === 'rate-limit') return t('errRateLimit');
    if (error.status === 403) return t('errForbidden');
    if (error.status === 404) return t('errNotFound');
    return `GitHub ${error.status}: ${error.message}`;
  }
  return error && error.message ? error.message : String(error);
}

async function restoreSession() {
  const token = readSetting(TOKEN_KEY, null);
  if (!token) return;
  const gh = new GitHub(token);
  try {
    session.user = await gh.user();
    session.gh = gh;
  } catch (error) {
    if (error instanceof GitHubError && error.status === 401) {
      writeSetting(TOKEN_KEY, undefined);
      toast(t('errToken'), { type: 'error' });
    } else {
      throw error;
    }
  }
}

function logout() {
  writeSetting(TOKEN_KEY, undefined);
  session.gh = null;
  session.user = null;
  if (location.hash && location.hash !== '#/') location.hash = '#/';
  else render();
}

async function render() {
  const id = ++renderId;
  if (mounted) { mounted.destroy(); mounted = null; }
  const route = parseRoute();
  document.title = route.name === 'repo' ? `${route.repo} · TeXDesk` : 'TeXDesk';
  try {
    if (route.name === 'local') return await openLocal(id);
    if (!session.gh && readSetting(TOKEN_KEY, null)) {
      renderLoading(t('loading'));
      await restoreSession();
      if (id !== renderId) return;
    }
    if (route.name === 'repo') {
      if (route.invite && !(await acceptInvite(route))) return;
      const access = await resolveAccess(route);
      if (id !== renderId) return;
      if (!access) return renderConnect(route);
      if (access.guest && !getGuestName()) return renderGuestName();
      return await openRepo(route, id, access);
    }
    guestSession = false;
    return session.gh ? await renderProjects(id) : renderConnect(null);
  } catch (error) {
    if (id === renderId) renderError(error);
  }
}

// ---------------------------------------------------------------- invite links

/** Keep the token from an invite link in this browser and remove it from the address bar. */
async function acceptInvite(route) {
  if (inviteNeedsPassword(route.invite)) {
    renderInvitePassword(route);
    return false;
  }
  storeInvite(route.owner, route.repo, route.branch, route.invite);
  history.replaceState(null, '', location.pathname + location.search + routeHash(route));
  return true;
}

/** Use the visitor's own GitHub login when it can write to the repository; otherwise fall back to an invite. */
async function resolveAccess(route) {
  const invite = getInvite(route.owner, route.repo);
  if (session.gh) {
    if (!invite) return { gh: session.gh, guest: false };
    try {
      const info = await session.gh.repo(route.owner, route.repo);
      if (info.permissions && info.permissions.push) return { gh: session.gh, guest: false };
    } catch { /* no access with the personal login: use the invite */ }
  }
  return invite ? { gh: new GitHub(invite.token), guest: true } : null;
}

function renderInvitePassword(route) {
  const input = el('input', { class: 'input', type: 'password', autocomplete: 'off', 'aria-label': t('invitePassword') });
  const error = el('p', { class: 'field-error', role: 'alert' });
  shell(el('div', { class: 'center-card' },
    el('h2', {}, t('invitePasswordTitle')),
    el('p', {}, t('invitePasswordText', { repo: `${route.owner}/${route.repo}` })),
    el('form', {
      class: 'token-form',
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          const token = await decodeInvite(route.invite, input.value);
          storeInvite(route.owner, route.repo, route.branch, token);
          history.replaceState(null, '', location.pathname + location.search + routeHash(route));
          render();
        } catch {
          error.textContent = t('invitePasswordWrong');
          input.select();
        }
      },
    }, input, el('button', { class: 'btn btn-primary', type: 'submit' }, t('open'))),
    error));
  input.focus();
}

function renderGuestName() {
  const input = el('input', { class: 'input', type: 'text', maxlength: '40', autocomplete: 'name', 'aria-label': t('guestNameLabel'), placeholder: t('guestNamePlaceholder') });
  shell(el('div', { class: 'center-card' },
    el('h2', {}, t('guestNameTitle')),
    el('p', {}, t('guestNameText')),
    el('form', {
      class: 'token-form',
      onsubmit: (event) => {
        event.preventDefault();
        const name = input.value.trim();
        if (!name) { input.focus(); return; }
        setGuestName(name);
        render();
      },
    }, input, el('button', { class: 'btn btn-primary', type: 'submit' }, t('start')))));
  input.focus();
}

// ---------------------------------------------------------------- simple screens

function shell(...children) {
  clear(root).append(el('div', { class: 'screen home-screen' },
    el('header', { class: 'home-head' },
      el('a', { class: 'brand', href: '#/' }, el('span', { class: 'brand-mark' }, 'TeX'), el('span', { class: 'brand-name' }, 'Desk')),
      session.user ? el('div', { class: 'home-user' },
        session.user.avatar_url ? el('img', { class: 'avatar', src: session.user.avatar_url, alt: '' }) : null,
        el('span', {}, session.user.login),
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
    error instanceof GitHubError && error.status === 404 ? el('p', { class: 'hint' }, t('errNotFoundHint')) : null,
    el('div', { class: 'row' },
      el('button', { class: 'btn btn-primary', type: 'button', onclick: () => render() }, t('retry')),
      el('a', { class: 'btn', href: '#/' }, t('allProjects')))));
}

function renderConnect(route) {
  const input = el('input', { class: 'input', type: 'password', placeholder: 'ghp_… / github_pat_…', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('tokenLabel') });
  const error = el('p', { class: 'field-error', role: 'alert' });
  const button = el('button', { class: 'btn btn-primary', type: 'submit' }, t('connect'));
  const form = el('form', {
    class: 'token-form',
    onsubmit: async (event) => {
      event.preventDefault();
      const token = input.value.trim();
      if (!token) { error.textContent = t('tokenEmpty'); return; }
      button.disabled = true;
      error.textContent = '';
      try {
        const gh = new GitHub(token);
        session.user = await gh.user();
        session.gh = gh;
        writeSetting(TOKEN_KEY, token);
        render();
      } catch (failure) {
        error.textContent = describeError(failure);
      } finally {
        button.disabled = false;
      }
    },
  }, input, button);

  const invites = listInvites();
  shell(
    el('section', { class: 'hero' },
      el('h1', {}, t('heroTitle')),
      el('p', { class: 'hero-lead' }, t('heroLead'))),
    !route && invites.length ? el('section', { class: 'card card-wide' },
      el('h2', {}, t('invitedProjects')),
      el('div', { class: 'repo-list' }, invites.map((invite) => el('a', { class: 'repo', href: `#/${invite.owner}/${invite.repo}${invite.branch ? `/${invite.branch}` : ''}` },
        icon(ICONS.folder, 16),
        el('span', { class: 'repo-name' }, el('span', { class: 'repo-owner' }, `${invite.owner} / `), invite.repo))))) : null,
    el('div', { class: 'home-grid' },
      el('section', { class: 'card' },
        el('h2', {}, route ? t('connectTitleRepo', { repo: `${route.owner}/${route.repo}` }) : t('connectTitle')),
        el('ol', { class: 'steps' },
          el('li', {}, t('connectStep1'), ' ',
            el('a', { href: CLASSIC_TOKEN_URL, target: '_blank', rel: 'noopener' }, t('tokenClassic'), icon(ICONS.external, 12)), ' · ',
            el('a', { href: FINE_TOKEN_URL, target: '_blank', rel: 'noopener' }, t('tokenFine'), icon(ICONS.external, 12))),
          el('li', {}, t('connectStep2'))),
        form, error,
        el('p', { class: 'hint' }, t('tokenNote'))),
      el('section', { class: 'card' },
        el('h2', {}, t('tryTitle')),
        el('p', {}, t('tryText')),
        el('a', { class: 'btn', href: '#/local' }, icon(ICONS.play, 13), t('tryButton'))),
      el('section', { class: 'card card-wide' },
        el('h2', {}, t('howTitle')),
        el('ul', { class: 'feature-list' },
          el('li', {}, el('strong', {}, t('how1Title')), el('span', {}, t('how1Text'))),
          el('li', {}, el('strong', {}, t('how2Title')), el('span', {}, t('how2Text'))),
          el('li', {}, el('strong', {}, t('how3Title')), el('span', {}, t('how3Text')))))));
  input.focus();
}

async function renderProjects(id) {
  renderLoading(t('loadingRepos'));
  const repos = await session.gh.listRepos();
  if (id !== renderId) return;

  const list = el('div', { class: 'repo-list' });
  const draw = (query) => {
    const needle = query.trim().toLowerCase();
    const shown = repos.filter((repo) => !needle || repo.full_name.toLowerCase().includes(needle));
    clear(list).append(...shown.map((repo) => el('a', { class: 'repo', href: `#/${repo.full_name}` },
      icon(ICONS.folder, 16),
      el('span', { class: 'repo-name' }, el('span', { class: 'repo-owner' }, `${repo.owner.login} / `), repo.name),
      repo.private ? el('span', { class: 'chip' }, t('private')) : el('span', { class: 'chip chip-warn' }, t('public')),
      el('span', { class: 'repo-date' }, new Date(repo.pushed_at || repo.updated_at).toLocaleDateString()))));
    if (!shown.length) list.append(el('p', { class: 'hint' }, t('noRepos')));
  };
  const search = el('input', { class: 'input', type: 'search', placeholder: t('searchRepos'), 'aria-label': t('searchRepos'), oninput: (event) => draw(event.currentTarget.value) });
  const direct = el('input', { class: 'input', type: 'text', placeholder: 'owner/repository', spellcheck: 'false', 'aria-label': t('openByName') });
  draw('');

  shell(
    el('section', { class: 'card card-wide' },
      el('div', { class: 'card-head' }, el('h2', {}, t('projectsTitle')), search),
      list),
    el('div', { class: 'home-grid' },
      el('section', { class: 'card' },
        el('h2', {}, t('openByName')),
        el('form', {
          class: 'token-form',
          onsubmit: (event) => {
            event.preventDefault();
            const value = direct.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
            if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) location.hash = `#/${value}`;
            else toast(t('invalidRepo'), { type: 'warning' });
          },
        }, direct, el('button', { class: 'btn btn-primary', type: 'submit' }, t('open')))),
      el('section', { class: 'card' },
        el('h2', {}, t('newProjectTitle')),
        el('p', {}, t('newProjectText')),
        el('a', { class: 'btn', href: 'https://github.com/new', target: '_blank', rel: 'noopener' }, t('newProjectButton'), icon(ICONS.external, 12)))));
}

// ---------------------------------------------------------------- opening projects

function mount(project, access = null) {
  const guest = !!(access && access.guest);
  mounted = mountWorkspace(root, {
    project,
    user: guest ? { login: getGuestName(), guest: true } : session.user,
    onHome: () => { location.hash = '#/'; },
    onLogout: guest ? () => { removeInvite(project.owner, project.repo); location.hash = '#/'; } : logout,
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

async function openRepo(route, id, access) {
  renderLoading(t('openingRepo', { repo: `${route.owner}/${route.repo}` }));
  guestSession = access.guest;
  const invite = access.guest ? getInvite(route.owner, route.repo) : null;
  const project = new Project({
    gh: access.gh, owner: route.owner, repo: route.repo, branch: route.branch || (invite && invite.branch) || null,
    labels: { mine: t('conflictMine'), theirs: t('conflictTheirs') },
    author: access.guest ? guestAuthor(getGuestName()) : null,
  });
  try {
    await project.open((done, total) => {
      if (id === renderId && total) renderLoading(t('downloadingFiles', { done, total }), (done / total) * 100);
    });
  } catch (error) {
    project.stop();
    if (id !== renderId) return;
    if (error && error.code === 'empty') return renderEmptyRepo(route, access.gh);
    // A revoked or expired invite is useless: forget it so the visitor is not stuck on it.
    if (access.guest && error instanceof GitHubError && error.status === 401) removeInvite(route.owner, route.repo);
    throw error;
  }
  if (id !== renderId) { project.stop(); return; }
  mount(project, access);
}

function renderEmptyRepo(route, gh) {
  const button = el('button', {
    class: 'btn btn-primary', type: 'button',
    onclick: async () => {
      button.disabled = true;
      try {
        for (const [path, text] of Object.entries(starterFiles(route.repo))) {
          await gh.putFile(route.owner, route.repo, path, encodeUtf8(text), `Add ${path}`, route.branch);
        }
        render();
      } catch (error) {
        button.disabled = false;
        toast(describeError(error), { type: 'error' });
      }
    },
  }, t('emptyRepoButton'));
  shell(el('div', { class: 'center-card' },
    el('h2', {}, t('emptyRepoTitle')),
    el('p', {}, t('emptyRepoText', { repo: `${route.owner}/${route.repo}` })),
    el('div', { class: 'row' }, button, el('a', { class: 'btn', href: '#/' }, t('allProjects')))));
}
