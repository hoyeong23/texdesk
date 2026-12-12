// Project state and synchronisation with a GitHub branch.
//
// Model: every file remembers the blob it was last in sync with (`sha`, `base`). Local edits live in
// `text`. Saving creates one commit on top of the branch head; when a co-author has pushed in the
// meantime their commit is pulled first and merged line-by-line (diff3) into the local text.

import { diff3Merge } from '../lib/vendor.js';
import { GitHubError } from './github.js';
import { cacheBlob, getCachedBlob, loadLocalProject, saveLocalProject } from './store.js';
import { decodeUtf8, encodeUtf8, gitBlobSha, looksLikeText, readSetting, sleep, writeSetting } from './util.js';

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const POLL_MS = 5000;
const AUTOSAVE_IDLE_MS = 3000;
const AUTOSAVE_MAX_WAIT_MS = 20000;

export const CONFLICT_MARK = { start: '% <<<<<<<', middle: '% =======', end: '% >>>>>>>' };

/** Three-way merge. Overlapping edits are kept side by side between LaTeX comment markers, so the file still compiles. */
export function merge3(local, base, remote, labels = { mine: 'mine', theirs: 'theirs' }) {
  if (local === remote || base === remote) return { text: local, conflicts: 0 };
  if (base === local) return { text: remote, conflicts: 0 };
  const regions = diff3Merge(local.split('\n'), base.split('\n'), remote.split('\n'), { excludeFalseConflicts: true });
  const out = [];
  let conflicts = 0;
  for (const region of regions) {
    if (region.ok) {
      out.push(...region.ok);
    } else {
      conflicts += 1;
      out.push(`${CONFLICT_MARK.start} ${labels.mine}`, ...region.conflict.a, CONFLICT_MARK.middle, ...region.conflict.b, `${CONFLICT_MARK.end} ${labels.theirs}`);
    }
  }
  return { text: out.join('\n'), conflicts };
}

function normalizeEol(text) {
  if (!text.includes('\r')) return { text, eol: '\n' };
  return { text: text.replace(/\r\n?/g, '\n'), eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

async function mapLimit(items, limit, fn) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      await fn(items[current], current);
    }
  });
  await Promise.all(workers);
}

export class Project extends EventTarget {
  /** @param {{gh?: import('./github.js').GitHub, owner?: string, repo?: string, branch?: string, labels?: object}} options */
  constructor({ gh = null, owner = null, repo = null, branch = null, labels, author = null } = {}) {
    super();
    this.gh = gh;
    this.owner = owner;
    this.repo = repo;
    this.branch = branch;
    this.local = !gh;
    this.author = author;
    this.labels = labels || { mine: 'mine', theirs: 'theirs' };
    this.files = new Map();
    this.headSha = null;
    this.treeSha = null;
    this.canWrite = true;
    this.isPrivate = false;
    this.status = 'loading';
    this.lastError = null;
    this.autosave = () => true;
    this._queue = Promise.resolve();
    this._pollTimer = null;
    this._autosaveTimer = null;
    this._firstDirtyAt = 0;
    this._draftTimer = null;
    this._stopped = false;
  }

  get id() { return this.local ? 'local' : `${this.owner}/${this.repo}@${this.branch}`; }
  get draftKey() { return `texdesk.draft:${this.id}`; }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  setStatus(status, error = null) {
    this.status = status;
    this.lastError = error;
    this.emit('status', { status, error });
  }

  /** Runs tasks strictly one after another so pulls and pushes never interleave. */
  _enqueue(task) {
    const run = this._queue.then(task, task);
    this._queue = run.catch(() => {});
    return run;
  }

  // ---------------------------------------------------------------- loading

  async open(onProgress = () => {}) {
    if (this.local) return this._openLocal();

    const info = await this.gh.repo(this.owner, this.repo);
    this.isPrivate = !!info.private;
    this.canWrite = !!(info.permissions && info.permissions.push);
    if (!this.branch) this.branch = info.default_branch || 'main';

    let head;
    try {
      head = await this.gh.branch(this.owner, this.repo, this.branch);
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) {
        const empty = new Error('empty-repository');
        empty.code = 'empty';
        throw empty;
      }
      throw error;
    }

    this.headSha = head.commit.sha;
    this.treeSha = head.commit.commit.tree.sha;
    const tree = await this.gh.tree(this.owner, this.repo, this.treeSha);
    const entries = tree.tree.filter((entry) => entry.type === 'blob');
    let done = 0;
    onProgress(0, entries.length);
    await mapLimit(entries, 6, async (entry) => {
      this.files.set(entry.path, await this._loadEntry(entry));
      onProgress(++done, entries.length);
    });
    await this._restoreDrafts();
    this._refreshStatus();
    if (this.dirtyFiles().length) this._scheduleAutosave();
    this._startPolling();
  }

  async _fetchBlob(sha) {
    const cached = await getCachedBlob(sha);
    if (cached) return cached;
    const bytes = await this.gh.blob(this.owner, this.repo, sha);
    cacheBlob(sha, bytes);
    return bytes;
  }

  async _loadEntry(entry) {
    const file = { path: entry.path, sha: entry.sha, binary: true, base: null, text: null, bytes: null, eol: '\n', pending: false, deleted: false, skipped: false };
    if (entry.size > MAX_FILE_BYTES) {
      file.skipped = true;
      return file;
    }
    const bytes = await this._fetchBlob(entry.sha);
    if (looksLikeText(entry.path, bytes)) {
      const { text, eol } = normalizeEol(decodeUtf8(bytes));
      file.binary = false;
      file.base = text;
      file.text = text;
      file.eol = eol;
    } else {
      file.bytes = bytes;
    }
    return file;
  }

  async _openLocal() {
    const saved = await loadLocalProject();
    if (saved) {
      for (const [path, content] of Object.entries(saved)) {
        const binary = typeof content !== 'string';
        this.files.set(path, { path, sha: 'local', binary, base: binary ? null : content, text: binary ? null : content, bytes: binary ? content : null, eol: '\n', pending: false, deleted: false, skipped: false });
      }
    }
    this.setStatus('synced');
  }

  async _restoreDrafts() {
    const drafts = readSetting(this.draftKey, null);
    if (!drafts) return;
    let conflicts = 0;
    for (const [path, draft] of Object.entries(drafts)) {
      const file = this.files.get(path);
      if (file && !file.binary && file.sha === draft.sha) {
        file.text = draft.text;
      } else if (file && !file.binary) {
        // The branch moved while this browser held unsaved edits: merge them onto the new version.
        let oldBase = null;
        try { oldBase = draft.sha ? normalizeEol(decodeUtf8(await this._fetchBlob(draft.sha))).text : ''; } catch { /* blob no longer reachable */ }
        const merged = merge3(draft.text, oldBase ?? file.base, file.base, this.labels);
        file.text = merged.text;
        conflicts += merged.conflicts;
      } else if (!file) {
        this.files.set(path, { path, sha: null, binary: false, base: '', text: draft.text, bytes: null, eol: '\n', pending: false, deleted: false, skipped: false });
      }
    }
    if (conflicts) this.emit('conflicts', { count: conflicts });
  }

  // ---------------------------------------------------------------- file access

  isDirty(file) {
    if (file.deleted || file.sha == null) return true;
    return file.binary ? file.pending : file.text !== file.base;
  }

  dirtyFiles() { return [...this.files.values()].filter((file) => this.isDirty(file)); }

  listFiles() {
    return [...this.files.values()].filter((file) => !file.deleted).sort((a, b) => a.path.localeCompare(b.path));
  }

  get(path) {
    const file = this.files.get(path);
    return file && !file.deleted ? file : null;
  }

  setText(path, text) {
    const file = this.get(path);
    if (!file || file.binary || file.text === text) return;
    file.text = text;
    this._touched();
  }

  createFile(path, content) {
    const existing = this.files.get(path);
    const binary = typeof content !== 'string';
    const file = {
      path,
      sha: existing ? existing.sha : null,
      binary,
      base: binary ? null : (existing && !existing.binary ? existing.base : ''),
      text: binary ? null : content,
      bytes: binary ? content : null,
      eol: '\n',
      pending: binary,
      deleted: false,
      skipped: false,
    };
    this.files.set(path, file);
    this.emit('tree');
    this._touched();
    return file;
  }

  deleteFile(path) {
    const file = this.files.get(path);
    if (!file) return;
    if (file.sha == null || this.local) this.files.delete(path);
    else file.deleted = true;
    this.emit('tree');
    this._touched();
  }

  renameFile(from, to) {
    const file = this.get(from);
    if (!file || this.get(to)) return false;
    this.createFile(to, file.binary ? file.bytes : file.text);
    this.deleteFile(from);
    return true;
  }

  /** Files handed to the TeX engine: current text (saved or not) plus binary assets. */
  compileFiles() {
    const out = [];
    for (const file of this.listFiles()) {
      if (file.skipped) continue;
      if (file.binary) { if (file.bytes) out.push({ path: file.path, content: file.bytes }); }
      else out.push({ path: file.path, content: file.text });
    }
    return out;
  }

  _touched() {
    this._refreshStatus();
    this._saveDraftsSoon();
    this._scheduleAutosave();
  }

  _refreshStatus() {
    if (this.status === 'saving' || this.status === 'pulling') return;
    const dirty = this.dirtyFiles().length > 0;
    if (!this.canWrite && !this.local) this.setStatus('readonly');
    else this.setStatus(dirty ? 'dirty' : 'synced');
  }

  // ---------------------------------------------------------------- drafts (unsaved edits survive a reload)

  _saveDraftsSoon() {
    if (this.local) return;
    clearTimeout(this._draftTimer);
    this._draftTimer = setTimeout(() => this.saveDraftsNow(), 800);
  }

  saveDraftsNow() {
    if (this.local) return;
    clearTimeout(this._draftTimer);
    const drafts = {};
    let any = false;
    for (const file of this.files.values()) {
      if (!file.binary && !file.deleted && this.isDirty(file)) {
        drafts[file.path] = { sha: file.sha, text: file.text };
        any = true;
      }
    }
    writeSetting(this.draftKey, any ? drafts : undefined);
  }

  // ---------------------------------------------------------------- autosave + polling

  _scheduleAutosave() {
    if (!this.local && (!this.autosave() || !this.canWrite)) return;
    const now = Date.now();
    if (!this._firstDirtyAt) this._firstDirtyAt = now;
    const wait = Math.max(0, Math.min(this.local ? 800 : AUTOSAVE_IDLE_MS, this._firstDirtyAt + AUTOSAVE_MAX_WAIT_MS - now));
    clearTimeout(this._autosaveTimer);
    this._autosaveTimer = setTimeout(() => { this.sync().catch(() => {}); }, wait);
  }

  _startPolling() {
    const tick = async () => {
      if (this._stopped) return;
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        try {
          const sha = await this.gh.headSha(this.owner, this.repo, this.branch);
          if (sha !== this.headSha && this.status !== 'saving') await this.pull();
          else if (this.status === 'offline') this._refreshStatus();
        } catch (error) {
          if (error instanceof GitHubError && error.status === 0) this.setStatus('offline', error);
        }
      }
      if (!this._stopped) this._pollTimer = setTimeout(tick, POLL_MS);
    };
    this._pollTimer = setTimeout(tick, POLL_MS);
    this._onVisible = () => {
      if (document.visibilityState === 'visible' && !this._stopped) {
        clearTimeout(this._pollTimer);
        tick();
      }
    };
    document.addEventListener('visibilitychange', this._onVisible);
  }

  stop() {
    this._stopped = true;
    clearTimeout(this._pollTimer);
    clearTimeout(this._autosaveTimer);
    clearTimeout(this._draftTimer);
    if (this._onVisible) document.removeEventListener('visibilitychange', this._onVisible);
  }

  // ---------------------------------------------------------------- pull

  pull() {
    if (this.local) return Promise.resolve(false);
    return this._enqueue(() => this._pull());
  }

  async _pull() {
    const head = await this.gh.branch(this.owner, this.repo, this.branch);
    if (head.commit.sha === this.headSha) return false;

    const previous = this.status;
    this.setStatus('pulling');
    try {
      const tree = await this.gh.tree(this.owner, this.repo, head.commit.commit.tree.sha);
      const remote = new Map(tree.tree.filter((entry) => entry.type === 'blob').map((entry) => [entry.path, entry]));

      // Download everything that changed before touching local state, so the merge below is atomic.
      const incoming = new Map();
      const wanted = [...remote.values()].filter((entry) => {
        const local = this.files.get(entry.path);
        return !local || local.sha !== entry.sha;
      });
      await mapLimit(wanted, 6, async (entry) => { incoming.set(entry.path, await this._loadEntry(entry)); });

      const changed = [];
      let conflicts = 0;
      let structure = false;

      for (const [path, fresh] of incoming) {
        const local = this.files.get(path);
        if (!local) {
          this.files.set(path, fresh);
          structure = true;
        } else if (local.deleted) {
          local.sha = fresh.sha; // we deleted it; keep the deletion, but against the new base
        } else if (fresh.binary || local.binary) {
          if (local.binary && local.pending) local.sha = fresh.sha; // our replacement wins on next save
          else if (!local.binary && this.isDirty(local)) { local.sha = fresh.sha; local.base = ''; }
          else { this.files.set(path, fresh); structure = true; }
        } else {
          const merged = merge3(local.text, local.base, fresh.base, this.labels);
          conflicts += merged.conflicts;
          local.text = merged.text;
          local.base = fresh.base;
          local.sha = fresh.sha;
          local.eol = fresh.eol;
        }
        changed.push(path);
      }

      for (const [path, local] of [...this.files]) {
        if (remote.has(path) || local.sha == null) continue;
        // Deleted on GitHub. Unsaved local edits survive as a new file; otherwise the file goes away.
        if (!local.deleted && this.isDirty(local)) {
          local.sha = null;
          local.base = local.binary ? null : '';
        } else {
          this.files.delete(path);
          changed.push(path);
        }
        structure = true;
      }

      this.headSha = head.commit.sha;
      this.treeSha = head.commit.commit.tree.sha;
      this.saveDraftsNow();
      this.status = previous;
      this._refreshStatus();
      const author = head.commit.commit && head.commit.commit.author ? head.commit.commit.author.name : null;
      this.emit('remote-change', { changed, structure, conflicts, author });
      if (structure) this.emit('tree');
      if (this.dirtyFiles().length) this._scheduleAutosave();
      return true;
    } catch (error) {
      this.status = previous;
      this.setStatus(error instanceof GitHubError && error.status === 0 ? 'offline' : 'error', error);
      throw error;
    }
  }

  // ---------------------------------------------------------------- push

  /** Pull if needed, then commit every local change in one commit. Resolves to true when a commit was made. */
  sync(message = null) {
    clearTimeout(this._autosaveTimer);
    if (this.local) return this._enqueue(() => this._saveLocal());
    return this._enqueue(() => this._push(message));
  }

  async _saveLocal() {
    const snapshot = {};
    for (const file of this.listFiles()) {
      snapshot[file.path] = file.binary ? file.bytes : file.text;
      file.sha = 'local';
      file.pending = false;
      if (!file.binary) file.base = file.text;
    }
    for (const [path, file] of [...this.files]) if (file.deleted) this.files.delete(path);
    await saveLocalProject(snapshot);
    this._firstDirtyAt = 0;
    this._refreshStatus();
    return true;
  }

  async _push(message) {
    if (!this.canWrite) return false;
    if (!this.dirtyFiles().length) { this._firstDirtyAt = 0; return false; }

    for (let attempt = 0; attempt < 4; attempt++) {
      await this._pull();
      const dirty = this.dirtyFiles();
      if (!dirty.length) { this._firstDirtyAt = 0; this._refreshStatus(); return false; }

      this.setStatus('saving');
      try {
        // Snapshot first: the user keeps typing while the requests are in flight.
        const snapshot = dirty.map((file) => ({
          file,
          path: file.path,
          deleted: file.deleted,
          text: file.binary ? null : file.text,
          bytes: file.deleted ? null : file.binary ? file.bytes : encodeUtf8(file.eol === '\r\n' ? file.text.replace(/\n/g, '\r\n') : file.text),
        }));

        const entries = [];
        await mapLimit(snapshot, 4, async (item) => {
          if (item.deleted) {
            entries.push({ path: item.path, mode: '100644', type: 'blob', sha: null });
            return;
          }
          item.sha = await this.gh.createBlob(this.owner, this.repo, item.bytes);
          cacheBlob(item.sha, item.bytes);
          entries.push({ path: item.path, mode: '100644', type: 'blob', sha: item.sha });
        });

        const tree = await this.gh.createTree(this.owner, this.repo, this.treeSha, entries);
        const commit = await this.gh.createCommit(this.owner, this.repo, message || describeChanges(snapshot), tree.sha, [this.headSha], this.author);
        try {
          await this.gh.updateRef(this.owner, this.repo, this.branch, commit.sha);
        } catch (error) {
          if (error instanceof GitHubError && (error.status === 422 || error.status === 409)) {
            // A co-author pushed between our pull and our push: pull their commit and try again.
            this.status = 'dirty';
            await sleep(300 * (attempt + 1));
            continue;
          }
          throw error;
        }

        this.headSha = commit.sha;
        this.treeSha = tree.sha;
        for (const item of snapshot) {
          if (item.deleted) { this.files.delete(item.path); continue; }
          item.file.sha = item.sha;
          if (item.file.binary) item.file.pending = item.file.bytes !== item.bytes;
          else item.file.base = item.text;
        }
        this._firstDirtyAt = 0;
        this.status = 'synced';
        this._refreshStatus();
        this.saveDraftsNow();
        this.emit('saved', { sha: commit.sha, count: snapshot.length });
        if (this.dirtyFiles().length) this._scheduleAutosave();
        return true;
      } catch (error) {
        this.status = 'dirty';
        this.setStatus(error instanceof GitHubError && error.status === 0 ? 'offline' : 'error', error);
        throw error;
      }
    }
    const error = new Error('could not save: the branch kept changing');
    this.setStatus('error', error);
    throw error;
  }
}

function describeChanges(snapshot) {
  const names = snapshot.map((item) => item.path.split('/').pop());
  const verb = snapshot.every((item) => item.deleted) ? 'Delete' : snapshot.every((item) => item.file.sha == null) ? 'Add' : 'Update';
  if (names.length <= 3) return `${verb} ${names.join(', ')}`;
  return `${verb} ${names.length} files`;
}

/** A starter paper, used for the demo project and for empty repositories. */
export function starterFiles(title = 'Paper Title') {
  const main = String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{hyperref}

\title{__TITLE__}
\author{First Author \and Second Author}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
Write the abstract here.
\end{abstract}

\section{Introduction}
\label{sec:intro}
LaTeX compiles right in the browser. Edit this text and press \textbf{Compile}.
A citation looks like this~\cite{knuth1984}, and Section~\ref{sec:method} is a cross-reference.

\section{Method}
\label{sec:method}
An equation:
\begin{equation}
  \label{eq:gauss}
  \int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
\end{equation}

\begin{table}[h]
  \centering
  \begin{tabular}{lcc}
    \toprule
    Model & Accuracy & Time (s) \\
    \midrule
    Baseline & 0.81 & 12.4 \\
    Ours     & 0.93 & 9.7 \\
    \bottomrule
  \end{tabular}
  \caption{An example table.}
  \label{tab:results}
\end{table}

\section{Conclusion}
Equation~\eqref{eq:gauss} and Table~\ref{tab:results} are referenced here.

\bibliographystyle{plain}
\bibliography{references}

\end{document}
`.replace('__TITLE__', title);
  const bib = `@book{knuth1984,
  author    = {Donald E. Knuth},
  title     = {The {\\TeX}book},
  publisher = {Addison-Wesley},
  year      = {1984}
}
`;
  return { 'main.tex': main, 'references.bib': bib };
}
