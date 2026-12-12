"""A tiny in-memory stand-in for the GitHub REST API, for testing the editor locally.

Run:  python tests/mock_github.py   (listens on http://localhost:8174)
Then, in the browser console of the locally served app:
    localStorage.setItem('texdesk.apiBase', '"http://localhost:8174"')
and connect with the token  test-token.  Invite links use  github_pat_mock_invite  (test-user/paper only).
The app only honours that override when it is itself served from localhost.

POST /__test/commit  {"files": {"path": "text or null"}, "author": "Name"}  simulates a co-author's push.
POST /__test/reset   restores the initial repository.
"""
import base64
import hashlib
import json
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = 'test-token'
# A repository-scoped token as used in invite links: it only reaches test-user/paper.
INVITE_TOKEN = 'github_pat_mock_invite'
MAIN_TEX = r"""\documentclass{article}
\usepackage{amsmath}
\title{Shared Paper}
\author{Owner \and Coauthor}
\begin{document}
\maketitle

\section{Introduction}
First paragraph of the introduction.

\section{Method}
The method is described here.

\section{Results}
Results go here \cite{knuth1984}.

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
"""
REFS_BIB = """@book{knuth1984,
  author = {Donald E. Knuth},
  title = {The TeXbook},
  publisher = {Addison-Wesley},
  year = {1984}
}
"""


class Repo:
    def __init__(self, empty=False):
        self.blobs, self.trees, self.commits, self.refs = {}, {}, {}, {}
        if not empty:
            tree = self.put_tree({'main.tex': self.put_blob(MAIN_TEX.encode()), 'sections/notes.tex': self.put_blob(b'% notes\n'), 'refs.bib': self.put_blob(REFS_BIB.encode())})
            self.refs['main'] = self.put_commit('Initial commit', tree, [], 'Owner')

    def put_blob(self, data):
        sha = hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()
        self.blobs[sha] = data
        return sha

    def put_tree(self, files):
        sha = hashlib.sha1(json.dumps(sorted(files.items())).encode()).hexdigest()
        self.trees[sha] = dict(files)
        return sha

    def put_commit(self, message, tree, parents, author='Test User'):
        date = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        sha = hashlib.sha1(json.dumps([message, tree, parents, author, time.time_ns()]).encode()).hexdigest()
        self.commits[sha] = {'message': message, 'tree': tree, 'parents': parents, 'author': author, 'date': date}
        return sha

    def is_ancestor(self, old, new):
        seen, stack = set(), [new]
        while stack:
            sha = stack.pop()
            if sha == old:
                return True
            if sha in seen or sha not in self.commits:
                continue
            seen.add(sha)
            stack.extend(self.commits[sha]['parents'])
        return False


def fresh():
    return {'test-user/paper': Repo(), 'test-user/empty': Repo(empty=True)}


REPOS = fresh()


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        sys.stderr.write('%s %s\n' % (self.command, self.path))

    def send(self, status, body=None, headers=None, raw=None):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else b'')
        self.send_response(status)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'authorization, content-type, accept, x-github-api-version, if-none-match')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, OPTIONS')
        self.send_header('Access-Control-Expose-Headers', 'ETag, x-ratelimit-remaining')
        self.send_header('x-ratelimit-remaining', '4999')
        self.send_header('Content-Type', 'application/octet-stream' if raw is not None else 'application/json')
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        if status != 304:
            self.wfile.write(data)

    def body(self):
        length = int(self.headers.get('Content-Length') or 0)
        return json.loads(self.rfile.read(length) or b'{}')

    def do_OPTIONS(self):
        self.send(204)

    def do_GET(self): self.route('GET')
    def do_POST(self): self.route('POST')
    def do_PATCH(self): self.route('PATCH')
    def do_PUT(self): self.route('PUT')

    def commit_json(self, repo, sha):
        c = repo.commits[sha]
        return {'sha': sha, 'html_url': 'https://github.com/test-user/paper/commit/' + sha, 'author': None,
                'commit': {'message': c['message'], 'tree': {'sha': c['tree']}, 'author': {'name': c['author'], 'date': c['date']}}}

    def route(self, method):
        global REPOS
        path = self.path.split('?')[0]
        if path == '/__test/reset':
            REPOS = fresh()
            return self.send(200, {'ok': True})
        if path == '/__test/commit':
            data = self.body()
            repo = REPOS[data.get('repo', 'test-user/paper')]
            head = repo.refs['main']
            files = dict(repo.trees[repo.commits[head]['tree']])
            for name, text in data['files'].items():
                if text is None:
                    files.pop(name, None)
                else:
                    files[name] = repo.put_blob(text.encode())
            repo.refs['main'] = repo.put_commit(data.get('message', 'Coauthor edit'), repo.put_tree(files), [head], data.get('author', 'Coauthor'))
            return self.send(200, {'sha': repo.refs['main']})
        if path == '/__test/file':
            repo = REPOS['test-user/paper']
            files = repo.trees[repo.commits[repo.refs['main']]['tree']]
            return self.send(200, {name: repo.blobs[sha].decode('utf-8', 'replace') for name, sha in files.items()})

        auth = self.headers.get('Authorization')
        if auth not in ('Bearer ' + TOKEN, 'Bearer ' + INVITE_TOKEN):
            return self.send(401, {'message': 'Bad credentials'})
        scoped = auth == 'Bearer ' + INVITE_TOKEN
        if scoped and not path.startswith('/repos/test-user/paper'):
            return self.send(404 if path.startswith('/repos/') else 403, {'message': 'Resource not accessible by personal access token'})
        if path == '/user':
            return self.send(200, {'login': 'test-user', 'name': 'Test User', 'avatar_url': ''})
        if path == '/user/repos':
            return self.send(200, [{'full_name': name, 'name': name.split('/')[1], 'owner': {'login': 'test-user'}, 'private': True, 'pushed_at': '2026-12-01T00:00:00Z'} for name in REPOS])

        match = re.match(r'^/repos/([^/]+/[^/]+)(/.*)?$', path)
        if not match or match.group(1) not in REPOS:
            return self.send(404, {'message': 'Not Found'})
        repo, rest = REPOS[match.group(1)], match.group(2) or ''

        if rest == '':
            return self.send(200, {'full_name': match.group(1), 'private': True, 'default_branch': 'main', 'permissions': {'push': True}})
        m = re.match(r'^/branches/(.+)$', rest)
        if m:
            if m.group(1) not in repo.refs:
                return self.send(404, {'message': 'Branch not found'})
            sha = repo.refs[m.group(1)]
            return self.send(200, {'name': m.group(1), 'commit': self.commit_json(repo, sha)})
        m = re.match(r'^/git/ref/heads/(.+)$', rest)
        if m:
            if m.group(1) not in repo.refs:
                return self.send(404, {'message': 'Not Found'})
            sha = repo.refs[m.group(1)]
            etag = '"%s"' % sha
            if self.headers.get('If-None-Match') == etag:
                return self.send(304, headers={'ETag': etag})
            return self.send(200, {'ref': 'refs/heads/' + m.group(1), 'object': {'sha': sha}}, {'ETag': etag})
        m = re.match(r'^/git/refs/heads/(.+)$', rest)
        if m and method == 'PATCH':
            sha = self.body()['sha']
            if not repo.is_ancestor(repo.refs[m.group(1)], sha):
                return self.send(422, {'message': 'Update is not a fast forward'})
            repo.refs[m.group(1)] = sha
            return self.send(200, {'object': {'sha': sha}})
        m = re.match(r'^/git/commits/([0-9a-f]+)$', rest)
        if m:
            return self.send(200, {'sha': m.group(1), 'tree': {'sha': repo.commits[m.group(1)]['tree']}})
        m = re.match(r'^/git/trees/([0-9a-f]+)$', rest)
        if m:
            files = repo.trees[m.group(1)]
            return self.send(200, {'sha': m.group(1), 'truncated': False, 'tree': [{'path': p, 'mode': '100644', 'type': 'blob', 'sha': s, 'size': len(repo.blobs[s])} for p, s in sorted(files.items())]})
        m = re.match(r'^/git/blobs/([0-9a-f]+)$', rest)
        if m:
            return self.send(200, raw=repo.blobs[m.group(1)])
        if rest == '/git/blobs' and method == 'POST':
            data = self.body()
            content = base64.b64decode(data['content']) if data.get('encoding') == 'base64' else data['content'].encode()
            return self.send(201, {'sha': repo.put_blob(content)})
        if rest == '/git/trees' and method == 'POST':
            data = self.body()
            files = dict(repo.trees[data['base_tree']]) if data.get('base_tree') else {}
            for entry in data['tree']:
                if entry['sha'] is None:
                    files.pop(entry['path'], None)
                else:
                    files[entry['path']] = entry['sha']
            return self.send(201, {'sha': repo.put_tree(files)})
        if rest == '/git/commits' and method == 'POST':
            data = self.body()
            author = (data.get('author') or {}).get('name', 'Test User')
            return self.send(201, {'sha': repo.put_commit(data['message'], data['tree'], data['parents'], author)})
        if rest == '/commits':
            out, sha = [], repo.refs.get('main')
            while sha and len(out) < 40:
                out.append(self.commit_json(repo, sha))
                parents = repo.commits[sha]['parents']
                sha = parents[0] if parents else None
            return self.send(200, out)
        m = re.match(r'^/contents/(.+)$', rest)
        if m and method == 'PUT':
            data = self.body()
            branch = data.get('branch') or 'main'
            head = repo.refs.get(branch)
            files = dict(repo.trees[repo.commits[head]['tree']]) if head else {}
            files[m.group(1)] = repo.put_blob(base64.b64decode(data['content']))
            repo.refs[branch] = repo.put_commit(data['message'], repo.put_tree(files), [head] if head else [])
            return self.send(201, {'commit': {'sha': repo.refs[branch]}})
        return self.send(404, {'message': 'Not Found'})


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8174
    print('mock GitHub API on http://localhost:%d  (token: %s)' % (port, TOKEN))
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
