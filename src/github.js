// Thin GitHub REST client. The token is only ever sent to the API base below.

import { bytesToBase64, readSetting } from './util.js';

const DEFAULT_API = 'https://api.github.com';

/**
 * The API base can be overridden only when the app itself runs on a local development host.
 * A hosted copy always talks to api.github.com, so a crafted link can never redirect a token elsewhere.
 */
export function apiBase() {
  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (local) {
    const override = readSetting('texdesk.apiBase', null);
    if (typeof override === 'string' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(override)) return override;
  }
  return DEFAULT_API;
}

export class GitHubError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
    this.body = body;
  }
}

export class GitHub {
  constructor(token) {
    this.token = token;
    this.base = apiBase();
    this.etags = new Map();
  }

  async request(method, path, { body, accept, etagKey, raw } = {}) {
    const headers = {
      Accept: accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (etagKey && this.etags.has(etagKey)) headers['If-None-Match'] = this.etags.get(etagKey).etag;

    let response;
    try {
      response = await fetch(this.base + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        // GitHub marks responses cacheable for 60s; we need the live branch head every time.
        cache: 'no-store',
      });
    } catch (error) {
      throw new GitHubError(0, 'network', String(error));
    }

    if (response.status === 304 && etagKey) return this.etags.get(etagKey).value;

    if (!response.ok) {
      let payload = null;
      try { payload = await response.json(); } catch { /* not JSON */ }
      const remaining = response.headers.get('x-ratelimit-remaining');
      const message = remaining === '0' ? 'rate-limit' : (payload && payload.message) || response.statusText;
      throw new GitHubError(response.status, message, payload);
    }

    if (response.status === 204) return null;
    const value = raw ? new Uint8Array(await response.arrayBuffer()) : await response.json();
    const etag = response.headers.get('etag');
    if (etagKey && etag) this.etags.set(etagKey, { etag, value });
    return value;
  }

  repoPath(owner, repo) {
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  }

  user() { return this.request('GET', '/user'); }

  listRepos() {
    return this.request('GET', '/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
  }

  repo(owner, repo) { return this.request('GET', this.repoPath(owner, repo)); }

  branch(owner, repo, branch) {
    return this.request('GET', `${this.repoPath(owner, repo)}/branches/${encodeURIComponent(branch)}`);
  }

  /** Cheap poll: answers 304 (not counted against the rate limit) while the branch has not moved. */
  async headSha(owner, repo, branch) {
    const ref = await this.request('GET', `${this.repoPath(owner, repo)}/git/ref/heads/${branch.split('/').map(encodeURIComponent).join('/')}`, {
      etagKey: `ref:${owner}/${repo}@${branch}`,
    });
    return ref.object.sha;
  }

  commit(owner, repo, sha) { return this.request('GET', `${this.repoPath(owner, repo)}/git/commits/${sha}`); }

  tree(owner, repo, sha) { return this.request('GET', `${this.repoPath(owner, repo)}/git/trees/${sha}?recursive=1`); }

  blob(owner, repo, sha) {
    return this.request('GET', `${this.repoPath(owner, repo)}/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json', raw: true });
  }

  async createBlob(owner, repo, bytes) {
    const result = await this.request('POST', `${this.repoPath(owner, repo)}/git/blobs`, {
      body: { content: bytesToBase64(bytes), encoding: 'base64' },
    });
    return result.sha;
  }

  createTree(owner, repo, baseTree, entries) {
    return this.request('POST', `${this.repoPath(owner, repo)}/git/trees`, { body: { base_tree: baseTree, tree: entries } });
  }

  /** `author` ({name, email}) is set for guests on an invite link; otherwise GitHub uses the token's owner. */
  createCommit(owner, repo, message, tree, parents, author = null) {
    const body = { message, tree, parents };
    if (author) body.author = { name: author.name, email: author.email, date: new Date().toISOString() };
    return this.request('POST', `${this.repoPath(owner, repo)}/git/commits`, { body });
  }

  updateRef(owner, repo, branch, sha) {
    return this.request('PATCH', `${this.repoPath(owner, repo)}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`, {
      body: { sha, force: false },
    });
  }

  /** Contents API: the only write call that works on a completely empty repository. */
  putFile(owner, repo, path, bytes, message, branch) {
    const body = { message, content: bytesToBase64(bytes) };
    if (branch) body.branch = branch;
    return this.request('PUT', `${this.repoPath(owner, repo)}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, { body });
  }

  commits(owner, repo, branch, perPage = 40) {
    return this.request('GET', `${this.repoPath(owner, repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=${perPage}`);
  }
}
