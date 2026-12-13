// Everything that talks to Supabase: accounts, projects, members, files and history.
//
// The database is only reachable through the tex_* functions defined in supabase/schema.sql; each of
// them checks the caller's identity and role, so nothing here is trusted by the server.

import { createClient } from '../lib/vendor.js';
import { SUPABASE_KEY, SUPABASE_URL } from '../config.js';
import { decodeUtf8, encodeUtf8, gitBlobSha } from './util.js';

const BUCKET = 'texdesk';
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;

/** `code` is a stable identifier (for example tex_not_member) that the UI turns into a message. */
export class BackendError extends Error {
  constructor(code, message, { offline = false } = {}) {
    super(message || code);
    this.name = 'BackendError';
    this.code = code;
    this.offline = offline;
  }
}

/** A developer can point a locally served copy at a local mock server; the published site never honours this. */
function connection() {
  if (LOCAL_HOST.test(location.hostname)) {
    try {
      const override = JSON.parse(localStorage.getItem('texdesk.backend') || 'null');
      if (override && LOCAL_HOST.test(new URL(override.url).hostname)) return { url: override.url, key: override.key || 'local' };
    } catch { /* fall through to the configured project */ }
  }
  return { url: SUPABASE_URL, key: SUPABASE_KEY };
}

export const isConfigured = () => !!connection().url;

let client = null;
function sb() {
  if (!client) {
    const { url, key } = connection();
    client = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'texdesk.session' },
    });
  }
  return client;
}

function toError(error) {
  if (error instanceof BackendError) return error;
  const message = String((error && error.message) || error);
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message) || (error && error.name === 'AuthRetryableFetchError')) {
    return new BackendError('offline', message, { offline: true });
  }
  // A function the database does not have yet (supabase/live.sql not run): its name is in the message, so test this first.
  if (error && (error.code === 'PGRST202' || error.code === '42883')) return new BackendError(error.code, message);
  const own = /tex_[a-z_]+/.exec(message);
  if (own) return new BackendError(own[0], message);
  if (error && (error.code === 'PGRST301' || error.code === 'PGRST303' || error.status === 401)) return new BackendError('tex_not_signed_in', message);
  return new BackendError((error && error.code) || 'error', message);
}

async function rpc(name, args) {
  let result;
  try {
    result = await sb().rpc(name, args);
  } catch (error) {
    throw toError(error);
  }
  if (result.error) throw toError(result.error);
  return result.data;
}

// ---------------------------------------------------------------- account

/** The signed-in member ({id, email, name, is_admin}) or null. */
export async function currentUser() {
  const { data } = await sb().auth.getSession();
  if (!data || !data.session) return null;
  try {
    const me = await rpc('tex_me');
    if (me) return me;
  } catch (error) {
    if (error.code !== 'tex_not_signed_in') throw error;
  }
  await sb().auth.signOut({ scope: 'local' }).catch(() => {});
  return null;
}

/** {first: nobody has signed up yet, open: a sign-up code has been set}. */
export const signupInfo = () => rpc('tex_signup_info');

function authError(error, { signup = false } = {}) {
  const base = toError(error);
  if (base.offline) return base;
  const code = error.code || '';
  const message = String(error.message || '');
  if (code === 'invalid_credentials' || /invalid login/i.test(message)) return new BackendError('bad_login', message);
  if (code === 'user_already_exists' || code === 'email_exists' || /already registered/i.test(message)) return new BackendError('email_taken', message);
  if (code === 'weak_password' || /password should/i.test(message)) return new BackendError('weak_password', message);
  if (code === 'same_password') return new BackendError('same_password', message);
  if (code === 'email_not_confirmed') return new BackendError('confirm_email', message);
  if (code === 'email_address_invalid' || code === 'validation_failed' || /invalid format|is invalid/i.test(message)) return new BackendError('bad_email', message);
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || error.status === 429) return new BackendError('rate_limited', message);
  // The sign-up rule in the database (wrong or missing code) surfaces as a generic server error.
  if (signup && (code === 'unexpected_failure' || error.status === 500 || /database error/i.test(message))) return new BackendError('tex_signup_code_invalid', message);
  return new BackendError(code || 'error', message);
}

export async function signUp({ email, password, name, code }) {
  const { data, error } = await sb().auth.signUp({ email, password, options: { data: { name, signup_code: code || '' } } });
  if (error) throw authError(error, { signup: true });
  if (!data.session) throw new BackendError('confirm_email', 'email confirmation required');
  return currentUser();
}

export async function signIn({ email, password }) {
  const { error } = await sb().auth.signInWithPassword({ email, password });
  if (error) throw authError(error);
  return currentUser();
}

export async function signOut() {
  await sb().auth.signOut({ scope: 'local' }).catch(() => {});
}

export async function changePassword(password) {
  const { error } = await sb().auth.updateUser({ password });
  if (error) throw authError(error);
}

export const setName = (name) => rpc('tex_set_name', { p_name: name });
export const adminInfo = () => rpc('tex_admin_info');
export const setSignupCode = (code) => rpc('tex_admin_set_code', { p_code: code });
/** Bytes used in the database and in Storage (administrator only; needs supabase/live.sql). */
export const adminUsage = () => rpc('tex_admin_usage');

// ---------------------------------------------------------------- projects and members

export const listProjects = () => rpc('tex_projects');
export const createProject = (name) => rpc('tex_create_project', { p_name: name });
export const renameProject = (id, name) => rpc('tex_rename_project', { p_project: id, p_name: name });
export const projectInfo = (id) => rpc('tex_project', { p_project: id });
export const inviteMember = (id, email, role) => rpc('tex_invite', { p_project: id, p_email: email, p_role: role });
export const removeMember = (id, userId) => rpc('tex_remove_member', { p_project: id, p_user: userId });
export const projectHistory = (id) => rpc('tex_history', { p_project: id, p_limit: 200 });
export const historyItem = (id) => rpc('tex_history_item', { p_id: id });

// Comments and presence come from supabase/live.sql, which a database set up earlier may not have yet.
export const isMissingFunction = (error) => !!error && ['PGRST202', '42883'].includes(error.code);
export const pulse = (id, path, anchor, head) => rpc('tex_pulse', { p_project: id, p_path: path, p_anchor: anchor, p_head: head });
export const leaveProject = (id) => rpc('tex_leave', { p_project: id });
export const listComments = (id) => rpc('tex_comments', { p_project: id });
export const addComment = (id, { path, pos, quote, prefix, suffix, body, parent = null }) => rpc('tex_add_comment', {
  p_project: id, p_path: path, p_pos: pos, p_quote: quote, p_prefix: prefix, p_suffix: suffix, p_body: body, p_parent: parent,
});
export const listChat = (id, after) => rpc('tex_chat', { p_project: id, p_after: after });
export const sendChat = (id, body) => rpc('tex_send_chat', { p_project: id, p_body: body });
export const clearChat = (id) => rpc('tex_clear_chat', { p_project: id });
export const resolveComment = (commentId, resolved) => rpc('tex_resolve_comment', { p_id: commentId, p_resolved: resolved });
export const deleteComment = (commentId) => rpc('tex_delete_comment', { p_id: commentId });
export const anchorComment = (commentId, { pos, quote, prefix, suffix }) => rpc('tex_anchor_comment', {
  p_id: commentId, p_pos: pos, p_quote: quote, p_prefix: prefix, p_suffix: suffix,
});

export async function deleteProject(id) {
  // Figures live in Storage; remove them first, while this account is still the owner.
  try {
    for (;;) {
      const { data, error } = await sb().storage.from(BUCKET).list(id, { limit: 100 });
      if (error || !data || !data.length) break;
      const removed = await sb().storage.from(BUCKET).remove(data.map((item) => `${id}/${item.name}`));
      if (removed.error || !removed.data || !removed.data.length) break;
    }
  } catch { /* leftover figures are unreachable once the project is gone */ }
  await rpc('tex_delete_project', { p_project: id });
}

/** A stored binary file (a figure), addressed by its content hash. */
export async function downloadObject(projectId, sha) {
  const { data, error } = await sb().storage.from(BUCKET).download(`${projectId}/${sha}`);
  if (error) throw toError(error);
  return new Uint8Array(await data.arrayBuffer());
}

async function uploadObject(projectId, sha, bytes) {
  const { error } = await sb().storage.from(BUCKET).upload(`${projectId}/${sha}`, bytes, { contentType: 'application/octet-stream', upsert: false });
  if (!error) return;
  const text = `${error.message || ''} ${error.error || ''} ${error.statusCode || ''} ${error.status || ''}`;
  if (/exist|duplicate|409/i.test(text)) return; // the same content is already stored
  throw toError(error);
}

// ---------------------------------------------------------------- files of one project

/**
 * The storage side of a Project: a snapshot of all files at a revision, and saves that only succeed
 * on top of the revision they were based on (so two people can never silently overwrite each other).
 */
export class Remote {
  constructor(projectId) {
    this.projectId = projectId;
    this.inline = new Map();   // sha -> bytes of text that arrived with a snapshot
    this.textShas = new Set();
    this.channel = null;
  }

  /** @param {string[]} have hashes of text the caller already holds, so it is not sent again */
  async snapshot(have = []) {
    const data = await rpc('tex_snapshot', { p_project: this.projectId, p_have: have });
    if (!data) throw new BackendError('tex_not_member');
    for (const file of data.files) {
      if (file.text) this.textShas.add(file.sha);
      if (typeof file.content === 'string') this.inline.set(file.sha, encodeUtf8(file.content));
    }
    return {
      head: String(data.rev),
      name: data.name,
      role: data.role,
      author: data.author,
      entries: data.files.map((file) => ({ path: file.path, sha: file.sha, size: file.size, text: file.text })),
    };
  }

  /** The current revision; cheap enough to ask every few seconds. */
  async head() {
    const rev = await rpc('tex_rev', { p_project: this.projectId });
    if (rev == null) throw new BackendError('tex_not_member');
    return String(rev);
  }

  async blob(sha) {
    const inline = this.inline.get(sha);
    if (inline) { this.inline.delete(sha); return inline; }
    if (this.textShas.has(sha)) {
      const text = await rpc('tex_text', { p_project: this.projectId, p_sha: sha });
      if (text != null) return encodeUtf8(text);
    }
    return downloadObject(this.projectId, sha);
  }

  /**
   * @param {string} base revision the changes were made on
   * @param {{path: string, deleted: boolean, bytes: Uint8Array|null, isText: boolean, sha?: string}[]} items  `sha` is filled in
   * @returns {Promise<{ok: true, head: string} | {ok: false}>} ok=false: somebody saved first; pull and try again
   */
  async commit(base, items) {
    const changes = [];
    for (const item of items) {
      if (item.deleted) { changes.push({ path: item.path, deleted: true }); continue; }
      let bytes = item.bytes;
      let content = null;
      if (item.isText) {
        content = decodeUtf8(bytes).replace(/\u0000/g, ''); // Postgres text cannot hold NUL
        bytes = encodeUtf8(content);
      }
      item.sha = await gitBlobSha(bytes);
      if (!item.isText) await uploadObject(this.projectId, item.sha, bytes);
      else this.textShas.add(item.sha);
      changes.push({ path: item.path, sha: item.sha, size: bytes.length, content });
    }
    const result = await rpc('tex_commit', { p_project: this.projectId, p_base: Number(base), p_changes: changes });
    if (!result || !result.ok) return { ok: false };
    this._announce(result.rev);
    return { ok: true, head: String(result.rev) };
  }

  /** Calls back as soon as a co-author saves. Polling still runs underneath, so a missed message only costs seconds. */
  watch(onSaved) {
    try {
      this.channel = sb().channel(`texdesk:${this.projectId}`, { config: { broadcast: { self: false } } });
      this.channel.on('broadcast', { event: 'saved' }, () => onSaved()).subscribe();
    } catch { this.channel = null; }
  }

  _announce(rev) {
    try {
      const sent = this.channel && this.channel.send({ type: 'broadcast', event: 'saved', payload: { rev } });
      if (sent && sent.catch) sent.catch(() => {});
    } catch { /* polling covers it */ }
  }

  stop() {
    if (this.channel) { try { sb().removeChannel(this.channel); } catch { /* already closed */ } }
    this.channel = null;
  }
}
