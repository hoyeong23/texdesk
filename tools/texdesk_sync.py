#!/usr/bin/env python3
"""Keep a local folder in step with a TeXDesk project.

This is for working on a paper outside the browser, for example with Claude Code or another local
editor: pull the project into a folder, change the files there, push them back. Co-authors' saves
are merged the same way the site does it (three-way, per file); a save never overwrites one that
came first.

    python texdesk_sync.py login <site address>     sign in (asks for the e-mail and password)
    python texdesk_sync.py projects                 list your projects
    python texdesk_sync.py pull <project> [folder]  first time: download a project into a folder
    python texdesk_sync.py pull                     in that folder: bring in co-authors' changes
    python texdesk_sync.py status                   what has changed here and on the server
    python texdesk_sync.py push                     upload what you changed
    python texdesk_sync.py logout

Only the Python standard library is needed, plus `git` on the PATH (its merge-file does the merging).
The password is typed into this program and sent only to the site's own Supabase project; what is
kept on disk afterwards (~/.texdesk/sessions.json) is the sign-in session, not the password.
"""

import argparse
import getpass
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BUCKET = 'texdesk'
STATE_DIR = '.texdesk'
SESSIONS = Path.home() / '.texdesk' / 'sessions.json'
MAX_FILE = 50 * 1024 * 1024

# The same lists as src/util.js, so a file is text here exactly when it is text on the site.
TEXT_EXT = set('''tex bib sty cls bst bbx cbx lbx def cfg clo ltx dtx ins tikz pgf txt md markdown csv tsv dat json yml yaml
toml xml svg py r m jl sh gitignore gitattributes latexmkrc bbl ist gls glo lua asy mp eps_tex pdf_tex'''.split())
BINARY_EXT = set('''pdf png jpg jpeg gif bmp tif tiff eps ps webp ico zip gz tar ttf otf woff woff2 pfb tfm vf docx xlsx
pptx mp4 npy npz mat h5'''.split())
# What a local LaTeX run leaves behind; never uploaded.
BUILD_EXT = set('aux log out toc lof lot fls fdb_latexmk blg nav snm vrb bcf xdv'.split())
BUILD_SUFFIX = ('.synctex.gz', '.run.xml')
LOCAL_ONLY = {'CLAUDE.md', 'AGENTS.md'}

MESSAGES = {
    'tex_not_signed_in': '로그인이 필요합니다. `login`을 먼저 실행하세요.',
    'tex_not_member': '이 프로젝트의 멤버가 아니거나 프로젝트가 없습니다.',
    'tex_read_only': '읽기 전용 멤버라 올릴 수 없습니다.',
    'invalid_credentials': '이메일 또는 비밀번호가 맞지 않습니다.',
}


class Problem(Exception):
    """Something the person should read, not a traceback."""


def say(text=''):
    print(text, flush=True)


# ---------------------------------------------------------------- talking to Supabase

def request(method, url, headers=None, body=None, raw=False):
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode('utf-8')
    headers = dict(headers or {})
    if body is not None and not isinstance(body, bytes):
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=120) as response:
            payload = response.read()
    except urllib.error.HTTPError as error:
        text = error.read().decode('utf-8', 'replace')
        try:
            detail = json.loads(text)
        except ValueError:
            detail = {'message': text}
        message = str(detail.get('message') or detail.get('msg') or detail.get('error_description') or detail.get('error') or text)
        code = str(detail.get('error_code') or detail.get('code') or '')
        own = re.search(r'tex_[a-z_]+', message)
        failure = Problem(MESSAGES.get(own.group(0) if own else code, message or f'HTTP {error.code}'))
        failure.status = error.code
        failure.text = f'{code} {message}'
        raise failure from None
    except urllib.error.URLError as error:
        raise Problem(f'서버에 연결할 수 없습니다: {error.reason}') from None
    if raw:
        return payload
    return json.loads(payload) if payload.strip() else None


def site_connection(site):
    """The Supabase address and public key a deployed TeXDesk uses, read from its config.js."""
    site = site.strip()
    if not re.match(r'^https?://', site):
        site = 'https://' + site
    site = site.split('#')[0].rstrip('/')
    local = (urllib.parse.urlparse(site).hostname or '') in ('localhost', '127.0.0.1')
    try:
        text = request('GET', site + '/config.js', raw=True).decode('utf-8', 'replace')
    except Problem:
        if not local:
            raise
        return {'site': site, 'url': site, 'key': 'local'}  # a local stand-in for Supabase (tests/mock_supabase.mjs), addressed directly
    found = {name: re.search(r"SUPABASE_%s\s*=\s*['\"]([^'\"]*)['\"]" % name, text) for name in ('URL', 'KEY')}
    url = (found['URL'].group(1) if found['URL'] else '').strip().rstrip('/')
    url = re.sub(r'/rest/v1$', '', url)
    key = (found['KEY'].group(1) if found['KEY'] else '').strip()
    if not url or not key:
        raise Problem(f'{site}/config.js 에서 Supabase 주소를 찾지 못했습니다. TeXDesk 사이트 주소가 맞는지 확인하세요.')
    return {'site': site, 'url': url, 'key': key}


def load_sessions():
    try:
        return json.loads(SESSIONS.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def save_sessions(sessions):
    SESSIONS.parent.mkdir(parents=True, exist_ok=True)
    SESSIONS.write_text(json.dumps(sessions, indent=1), encoding='utf-8')
    try:
        os.chmod(SESSIONS, 0o600)
    except OSError:
        pass


class Backend:
    def __init__(self, connection):
        self.url = connection['url']
        self.key = connection['key']
        self.site = connection.get('site', self.url)
        self.session = load_sessions().get(self.url)

    def _keep(self, data):
        self.session = {
            'site': self.site, 'key': self.key, 'email': (data.get('user') or {}).get('email', ''),
            'access_token': data['access_token'], 'refresh_token': data['refresh_token'],
            'expires_at': time.time() + int(data.get('expires_in', 3600)),
        }
        sessions = load_sessions()
        sessions[self.url] = self.session
        sessions['_last'] = self.url
        save_sessions(sessions)

    def sign_in(self, email, password):
        self._keep(request('POST', f'{self.url}/auth/v1/token?grant_type=password', {'apikey': self.key}, {'email': email, 'password': password}))

    def sign_out(self):
        sessions = load_sessions()
        sessions.pop(self.url, None)
        if sessions.get('_last') == self.url:
            sessions.pop('_last')
        save_sessions(sessions)

    def _refresh(self):
        if not self.session:
            raise Problem(MESSAGES['tex_not_signed_in'])
        try:
            self._keep(request('POST', f'{self.url}/auth/v1/token?grant_type=refresh_token', {'apikey': self.key}, {'refresh_token': self.session['refresh_token']}))
        except Problem:
            raise Problem('로그인이 만료되었습니다. `login`을 다시 실행하세요.') from None

    def _headers(self):
        if not self.session:
            raise Problem(MESSAGES['tex_not_signed_in'])
        if self.session['expires_at'] - 60 < time.time():
            self._refresh()
        return {'apikey': self.key, 'Authorization': 'Bearer ' + self.session['access_token']}

    def _call(self, method, path, body=None, raw=False, extra=None):
        for attempt in (0, 1):
            try:
                return request(method, self.url + path, {**self._headers(), **(extra or {})}, body, raw)
            except Problem as problem:
                if getattr(problem, 'status', 0) != 401 or attempt:
                    raise
                self._refresh()

    def rpc(self, name, **args):
        return self._call('POST', f'/rest/v1/rpc/{name}', args)

    def download(self, project, sha):
        return self._call('GET', f'/storage/v1/object/{BUCKET}/{project}/{sha}', raw=True)

    def upload(self, project, sha, data):
        try:
            self._call('POST', f'/storage/v1/object/{BUCKET}/{project}/{sha}', data, raw=True, extra={'Content-Type': 'application/octet-stream', 'x-upsert': 'false'})
        except Problem as problem:
            if not re.search(r'exist|duplicate|409', getattr(problem, 'text', '') + str(getattr(problem, 'status', '')), re.I):
                raise  # anything else than "the same content is already stored"


# ---------------------------------------------------------------- files

def blob_sha(data):
    return hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()


def extension(path):
    name = path.rsplit('/', 1)[-1]
    return name.rsplit('.', 1)[-1].lower() if '.' in name else name.lower()


def is_text(path, data):
    ext = extension(path)
    if ext in TEXT_EXT:
        return True
    if ext in BINARY_EXT or len(data) > 2_000_000:
        return False
    try:
        return '\0' not in data.decode('utf-8')
    except UnicodeDecodeError:
        return False


def valid_path(path):
    parts = path.split('/')
    return bool(path) and parts[0] != '.git' and not any(
        part in ('', '.', '..') or part.strip() != part or re.search(r'[\x00-\x1f:*?"<>|]', part) for part in parts)


class Folder:
    """A local copy of one project. `.texdesk/` remembers the server's version it was last in step with."""

    def __init__(self, root):
        self.root = Path(root)
        self.meta = self.root / STATE_DIR
        self.state = json.loads((self.meta / 'state.json').read_text(encoding='utf-8'))

    @staticmethod
    def find(start='.'):
        here = Path(start).resolve()
        for folder in (here, *here.parents):
            if (folder / STATE_DIR / 'state.json').is_file():
                return Folder(folder)
        raise Problem('이 폴더는 TeXDesk 프로젝트가 아닙니다. 먼저 `pull <프로젝트 이름> [폴더]`로 받으세요.')

    @staticmethod
    def create(root, connection, project):
        root = Path(root)
        if (root / STATE_DIR / 'state.json').exists():
            raise Problem(f'{root} 에는 이미 받은 프로젝트가 있습니다. 그 폴더 안에서 `pull`만 실행하세요.')
        if root.exists() and any(root.iterdir()):
            raise Problem(f'{root} 폴더가 비어 있지 않습니다. 빈 폴더나 새 폴더 이름을 지정하세요.')
        (root / STATE_DIR / 'base').mkdir(parents=True)
        state = {'site': connection['site'], 'url': connection['url'], 'key': connection['key'], 'project': project['id'], 'name': project['name'], 'rev': None, 'files': {}}
        (root / STATE_DIR / 'state.json').write_text(json.dumps(state), encoding='utf-8')
        return Folder(root)

    def save(self):
        (self.meta / 'state.json').write_text(json.dumps(self.state, indent=1, ensure_ascii=False), encoding='utf-8')

    def base(self, sha):
        return (self.meta / 'base' / sha).read_bytes()

    def keep_base(self, sha, data):
        (self.meta / 'base').mkdir(exist_ok=True)
        (self.meta / 'base' / sha).write_bytes(data)

    def read(self, path):
        return (self.root / path).read_bytes()

    def write(self, path, data):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    def remove(self, path):
        target = self.root / path
        if target.exists():
            target.unlink()
        for parent in target.parents:
            if parent == self.root or any(parent.iterdir()):
                break
            parent.rmdir()

    def scan(self):
        """Every local file that belongs to the project -> its content hash. Second value: files left out, with the reason."""
        found, skipped = {}, []
        tracked = self.state['files']
        for folder, dirs, names in os.walk(self.root):
            dirs[:] = [name for name in dirs if not name.startswith('.')]
            for name in names:
                full = Path(folder) / name
                path = full.relative_to(self.root).as_posix()
                if path in tracked:
                    pass  # a file the project already has is never left out by the rules below
                elif name.startswith('.') or name in LOCAL_ONLY or extension(path) in BUILD_EXT or name.endswith(BUILD_SUFFIX):
                    continue
                elif name.lower().endswith('.pdf') and (full.with_suffix('.tex').exists() or path[:-4] + '.tex' in tracked):
                    continue  # the PDF a local compile made of main.tex
                elif not valid_path(path):
                    skipped.append((path, '파일 이름에 쓸 수 없는 글자가 있습니다'))
                    continue
                if full.stat().st_size > MAX_FILE:
                    skipped.append((path, '50 MB를 넘습니다'))
                    continue
                found[path] = blob_sha(full.read_bytes())
        return found, skipped

    def changes(self):
        """What differs from the server's version this folder was last in step with."""
        local, skipped = self.scan()
        tracked = self.state['files']
        changed = sorted(path for path, sha in local.items() if path in tracked and tracked[path]['sha'] != sha)
        added = sorted(path for path in local if path not in tracked)
        deleted = sorted(path for path in tracked if path not in local)
        return {'changed': changed, 'added': added, 'deleted': deleted, 'skipped': skipped}


def merge_text(mine, base, theirs):
    """Three-way merge with git. Returns (bytes, had_conflicts). Conflict markers become LaTeX comments, as on the site."""
    with tempfile.TemporaryDirectory() as folder:
        paths = []
        for name, data in (('mine', mine), ('base', base), ('theirs', theirs)):
            paths.append(os.path.join(folder, name))
            Path(paths[-1]).write_bytes(data)
        try:
            done = subprocess.run(['git', 'merge-file', '-p', '-L', 'local', '-L', 'base', '-L', 'TeXDesk', *paths], capture_output=True)
        except FileNotFoundError:
            raise Problem('git을 찾을 수 없습니다. 두 사람이 같은 파일을 고친 경우 병합에 git이 필요합니다.') from None
    if done.returncode < 0 or done.returncode > 127:
        raise Problem('병합에 실패했습니다: ' + done.stderr.decode('utf-8', 'replace'))
    if done.returncode == 0:
        return done.stdout, False
    marked = re.sub(rb'(?m)^(<<<<<<< local|=======|>>>>>>> TeXDesk)(\r?)$', rb'% \1\2', done.stdout)
    return marked, True


def sync_down(folder, backend):
    """Bring the folder up to the server's current version, keeping local changes. Returns a report."""
    state = folder.state
    tracked = state['files']
    snap = backend.rpc('tex_snapshot', p_project=state['project'], p_have=[info['sha'] for info in tracked.values() if info['text']])
    if not snap:
        raise Problem(MESSAGES['tex_not_member'])
    report = {'updated': [], 'merged': [], 'conflicts': [], 'removed': [], 'notes': [], 'role': snap.get('role'), 'rev': str(snap['rev'])}
    local, _ = folder.scan()
    remote = {item['path']: item for item in snap['files']}

    def content(item):
        if isinstance(item.get('content'), str):
            return item['content'].encode('utf-8')
        if item['text']:
            try:
                return folder.base(item['sha'])
            except OSError:
                text = backend.rpc('tex_text', p_project=state['project'], p_sha=item['sha'])
                if text is not None:
                    return text.encode('utf-8')
        return backend.download(state['project'], item['sha'])

    for path, item in sorted(remote.items()):
        known = tracked.get(path)
        mine = local.get(path)
        if known and known['sha'] == item['sha']:
            continue  # nothing new on the server for this file
        theirs = content(item)
        if item['text']:
            folder.keep_base(item['sha'], theirs)
        if mine is None and not known:
            folder.write(path, theirs)
            report['updated'].append(path)
        elif mine is None:
            folder.write(path, theirs)  # deleted here, changed there: the change wins, nothing is lost
            report['notes'].append(f'{path}: 여기서 지웠지만 서버에서 바뀌어 다시 받았습니다')
        elif mine == item['sha']:
            pass  # both sides arrived at the same content
        elif known and mine == known['sha']:
            folder.write(path, theirs)
            report['updated'].append(path)
        elif item['text'] and is_text(path, folder.read(path)):
            base = folder.base(known['sha']) if known and known['text'] else b''
            merged, conflict = merge_text(folder.read(path), base, theirs)
            folder.write(path, merged)
            report['conflicts' if conflict else 'merged'].append(path)
        else:
            report['notes'].append(f'{path}: 양쪽에서 바뀐 그림/바이너리 파일입니다. 이 폴더의 것을 두었고, push하면 서버 것을 덮어씁니다')
        tracked[path] = {'sha': item['sha'], 'text': bool(item['text']), 'size': item['size']}

    for path in sorted(set(tracked) - set(remote)):
        known = tracked.pop(path)
        if local.get(path) == known['sha']:
            folder.remove(path)
            report['removed'].append(path)
        elif path in local:
            report['notes'].append(f'{path}: 서버에서 지워졌지만 여기서 고친 파일이라 남겨 두었습니다(push하면 다시 올라갑니다)')

    state['rev'] = report['rev']
    state['name'] = snap.get('name', state.get('name'))
    folder.save()
    return report


def show_report(report):
    for label, key in (('받음', 'updated'), ('자동 병합', 'merged'), ('삭제됨', 'removed')):
        for path in report[key]:
            say(f'  {label}: {path}')
    for path in report['conflicts']:
        say(f'  충돌: {path}  ← 파일 안의 "% <<<<<<<" 표시를 정리하세요')
    for note in report['notes']:
        say(f'  참고: {note}')


# ---------------------------------------------------------------- commands

def backend_for(folder=None, site=None):
    if folder:
        return Backend({'site': folder.state['site'], 'url': folder.state['url'], 'key': folder.state['key']})
    if site:
        return Backend(site_connection(site))
    sessions = load_sessions()
    last = sessions.get(sessions.get('_last', ''))
    if not last:
        raise Problem('먼저 `login <사이트 주소>`를 실행하세요. 예: login https://hoyeong23.github.io/texdesk/')
    return Backend({'site': last['site'], 'url': sessions['_last'], 'key': last['key']})


def cmd_login(args):
    backend = Backend(site_connection(args.site))
    say(f'{backend.site} 에 로그인합니다. (비밀번호는 화면에 보이지 않습니다)')
    email = input('이메일: ').strip()
    backend.sign_in(email, getpass.getpass('비밀번호: '))
    say(f'로그인했습니다: {backend.session["email"] or email}')


def cmd_logout(args):
    backend_for(site=args.site).sign_out()
    say('이 컴퓨터에 저장된 로그인 정보를 지웠습니다.')


def cmd_projects(args):
    projects = backend_for(site=args.site).rpc('tex_projects') or []
    if not projects:
        say('프로젝트가 없습니다.')
    for project in projects:
        say(f'{project["name"]}    [{project["role"]}]    id: {project["id"]}')


def cmd_pull(args):
    if not args.project:
        folder = Folder.find()
        report = sync_down(folder, backend_for(folder))
        show_report(report)
        if not any(report[key] for key in ('updated', 'merged', 'conflicts', 'removed', 'notes')):
            say('이미 최신입니다.')
        return 1 if report['conflicts'] else 0
    backend = backend_for(site=args.site)
    projects = backend.rpc('tex_projects') or []
    wanted = args.project.strip().lower()
    matches = [p for p in projects if p['id'] == args.project] or [p for p in projects if p['name'].strip().lower() == wanted]
    if len(matches) != 1:
        names = ', '.join(f'"{p["name"]}"' for p in projects) or '(없음)'
        raise Problem(f'"{args.project}" 프로젝트를 {"찾지 못했습니다" if not matches else "하나로 정할 수 없습니다(id로 지정하세요)"}. 내 프로젝트: {names}')
    project = matches[0]
    target = args.folder or re.sub(r'[\\/:*?"<>|]+', '_', project['name']).strip() or 'texdesk-project'
    folder = Folder.create(target, {'site': backend.site, 'url': backend.url, 'key': backend.key}, project)
    report = sync_down(folder, backend)
    say(f'"{project["name"]}" 을(를) {folder.root.resolve()} 에 받았습니다. 파일 {len(report["updated"])}개' + (' (읽기 전용 멤버: push는 할 수 없습니다)' if report['role'] == 'viewer' else ''))
    return 0


def show_changes(changes):
    for label, key in (('고침', 'changed'), ('새 파일', 'added'), ('지움', 'deleted')):
        for path in changes[key]:
            say(f'  {label}: {path}')
    for path, why in changes['skipped']:
        say(f'  제외: {path} ({why})')


def cmd_status(args):
    folder = Folder.find()
    backend = backend_for(folder)
    changes = folder.changes()
    say(f'프로젝트: {folder.state["name"]}  ({folder.state["site"]})')
    show_changes(changes)
    if not (changes['changed'] or changes['added'] or changes['deleted']):
        say('  이 폴더에서 바꾼 것이 없습니다.')
    head = backend.rpc('tex_rev', p_project=folder.state['project'])
    say('서버: ' + ('새로 저장된 내용이 있습니다. `pull`로 받으세요.' if str(head) != str(folder.state['rev']) else '이 폴더와 같은 버전입니다.'))


def cmd_push(args):
    folder = Folder.find()
    backend = backend_for(folder)
    project = folder.state['project']
    for _ in range(4):
        report = sync_down(folder, backend)  # first take in what co-authors saved, so the upload is made on top of it
        show_report(report)
        if report['conflicts']:
            raise Problem('다른 사람의 수정과 겹친 곳이 있습니다. 위 파일의 "% <<<<<<<" 표시를 정리한 뒤 다시 push 하세요. (아직 아무것도 올리지 않았습니다)')
        changes = folder.changes()
        if not (changes['changed'] or changes['added'] or changes['deleted']):
            say('올릴 것이 없습니다.')
            return 0
        if report['role'] == 'viewer':
            raise Problem(MESSAGES['tex_read_only'])
        tracked = folder.state['files']
        if len(changes['deleted']) >= 2 and len(changes['deleted']) * 2 > len(tracked) and not args.allow_delete:
            raise Problem(f'프로젝트 파일 {len(tracked)}개 중 {len(changes["deleted"])}개가 이 폴더에 없습니다. 정말 지우려면 `push --allow-delete`로 실행하세요.')
        items, fresh = [], {}
        for path in changes['changed'] + changes['added']:
            data = folder.read(path)
            text = is_text(path, data)
            if text:
                content = data.decode('utf-8', 'replace').replace('\0', '')  # Postgres text cannot hold NUL
                data = content.encode('utf-8')
            sha = blob_sha(data)
            if not text:
                backend.upload(project, sha, data)
            items.append({'path': path, 'sha': sha, 'size': len(data), 'content': content if text else None})
            fresh[path] = (sha, text, data)
        items += [{'path': path, 'deleted': True} for path in changes['deleted']]
        result = backend.rpc('tex_commit', p_project=project, p_base=int(folder.state['rev']), p_changes=items)
        if not result or not result.get('ok'):
            say('  그 사이에 다른 사람이 저장했습니다. 다시 받아서 시도합니다…')
            continue
        for path, (sha, text, data) in fresh.items():
            tracked[path] = {'sha': sha, 'text': text, 'size': len(data)}
            if text:
                folder.keep_base(sha, data)
        for path in changes['deleted']:
            tracked.pop(path, None)
        folder.state['rev'] = str(result['rev'])
        folder.save()
        show_changes(changes)
        say(f'올렸습니다. ({len(items)}개 파일)')
        return 0
    raise Problem('다른 사람의 저장이 계속 이어져 올리지 못했습니다. 잠시 뒤 다시 시도하세요.')


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(errors='replace')
    parser = argparse.ArgumentParser(description='TeXDesk 프로젝트를 로컬 폴더와 맞춥니다.')
    sub = parser.add_subparsers(dest='command', required=True)
    login = sub.add_parser('login', help='로그인 (이메일과 비밀번호를 묻습니다)')
    login.add_argument('site', help='TeXDesk 사이트 주소, 예: https://hoyeong23.github.io/texdesk/')
    for name, text in (('logout', '저장된 로그인 지우기'), ('projects', '내 프로젝트 목록')):
        sub.add_parser(name, help=text).add_argument('--site', help='여러 사이트에 로그인한 경우 그 주소')
    pull = sub.add_parser('pull', help='프로젝트 받기 / 다른 사람의 수정 받기')
    pull.add_argument('project', nargs='?', help='처음 받을 때: 프로젝트 이름 또는 id')
    pull.add_argument('folder', nargs='?', help='받을 폴더 (기본: 프로젝트 이름)')
    pull.add_argument('--site', help='여러 사이트에 로그인한 경우 그 주소')
    sub.add_parser('status', help='이 폴더와 서버에서 바뀐 것')
    sub.add_parser('push', help='고친 파일 올리기').add_argument('--allow-delete', action='store_true', help='많은 파일이 지워지는 것을 허용')
    args = parser.parse_args(argv)
    try:
        return {'login': cmd_login, 'logout': cmd_logout, 'projects': cmd_projects, 'pull': cmd_pull, 'status': cmd_status, 'push': cmd_push}[args.command](args) or 0
    except Problem as problem:
        print(f'오류: {problem}', file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    sys.exit(main())
