"""Checks tools/texdesk_sync.py against the local stand-in for Supabase.

    node tests/mock_supabase.mjs 8175
    python tests/sync_test.py http://localhost:8175

Only ever point this at the mock: it wipes the server's data first. Accounts and passwords are made up here.
"""

import contextlib
import io
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'tools'))
import texdesk_sync as sync  # noqa: E402

URL = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8175').rstrip('/')
if 'localhost' not in URL and '127.0.0.1' not in URL:
    sys.exit('This test only runs against a local mock server.')

failures = []


def check(name, condition, detail=''):
    print(('ok    ' if condition else 'FAIL  ') + name + (f'   {detail}' if detail and not condition else ''))
    if not condition:
        failures.append(name)


def run(folder, *argv):
    """Run one command in `folder`; returns (exit code, everything it printed)."""
    out = io.StringIO()
    here = os.getcwd()
    os.chdir(folder)
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = sync.main(list(argv))
    finally:
        os.chdir(here)
    return code, out.getvalue()


def sign_up(email, password, name, code=''):
    return sync.request('POST', URL + '/auth/v1/signup', {'apikey': 'local'}, {'email': email, 'password': password, 'data': {'name': name, 'signup_code': code}})


def as_user(email, password):
    """Sign the tool in as this user (what `login` does after asking for the password)."""
    backend = sync.Backend({'site': URL, 'url': URL, 'key': 'local'})
    backend.sign_in(email, password)
    return backend


with tempfile.TemporaryDirectory() as work:
    work = Path(work)
    sync.SESSIONS = work / 'sessions.json'  # never touch a real sign-in
    sync.request('POST', URL + '/__test/reset', {}, {})

    sign_up('owner@example.test', 'owner-test-pw', 'Owner')
    owner = as_user('owner@example.test', 'owner-test-pw')
    owner.rpc('tex_admin_set_code', p_code='join-me')
    sign_up('viewer@example.test', 'viewer-test-pw', 'Viewer', 'join-me')
    project = owner.rpc('tex_create_project', p_name='Paper A')
    owner.rpc('tex_invite', p_project=project, p_email='viewer@example.test', p_role='viewer')

    code, text = run(work, 'projects')
    check('projects lists the project', code == 0 and 'Paper A' in text, text)

    a, b = work / 'a', work / 'b'
    code, text = run(work, 'pull', 'Paper A', str(a))
    check('first pull makes the folder', code == 0 and (a / '.texdesk' / 'state.json').is_file(), text)

    main = 'line one\nline two\nline three\nline four\nline five\n'
    picture = bytes(range(256)) * 20
    (a / 'main.tex').write_bytes(main.encode())
    (a / 'sections').mkdir()
    (a / 'sections' / 'intro.tex').write_bytes('한글 서론\n'.encode('utf-8'))
    (a / 'fig.png').write_bytes(picture)
    (a / 'main.aux').write_text('build output')
    (a / 'main.pdf').write_bytes(b'%PDF local compile')
    (a / 'CLAUDE.md').write_text('notes for the local assistant')
    code, text = run(a, 'push')
    check('push uploads new files', code == 0 and 'main.tex' in text and 'fig.png' in text, text)
    check('build output and local notes stay local', 'main.aux' not in text and 'main.pdf' not in text and 'CLAUDE.md' not in text, text)

    code, text = run(work, 'pull', project, str(b))
    check('a second folder gets the same files', code == 0 and (b / 'main.tex').read_bytes() == main.encode() and (b / 'fig.png').read_bytes() == picture
          and (b / 'sections' / 'intro.tex').read_bytes() == '한글 서론\n'.encode('utf-8') and not (b / 'main.aux').exists(), text)

    code, text = run(a, 'status')
    check('status is clean after a push', code == 0 and '바꾼 것이 없습니다' in text and '같은 버전' in text, text)

    # two people change different lines: merged without a question
    (b / 'main.tex').write_bytes(main.replace('line one', 'LINE ONE (b)').encode())
    check('b pushes', run(b, 'push')[0] == 0)
    code, text = run(a, 'status')
    check('status sees the co-author\'s save', '새로 저장된 내용' in text, text)
    (a / 'main.tex').write_bytes(main.replace('line five', 'LINE FIVE (a)').encode())
    code, text = run(a, 'push')
    merged = main.replace('line one', 'LINE ONE (b)').replace('line five', 'LINE FIVE (a)').encode()
    check('different lines are merged on push', code == 0 and (a / 'main.tex').read_bytes() == merged, text)
    run(b, 'pull')
    check('the merge reaches the other folder', (b / 'main.tex').read_bytes() == merged)

    # the same line: nothing is uploaded until the conflict is settled
    (b / 'main.tex').write_bytes(merged.replace(b'line three', b'THREE from b'))
    run(b, 'push')
    (a / 'main.tex').write_bytes(merged.replace(b'line three', b'THREE from a'))
    code, text = run(a, 'push')
    marked = (a / 'main.tex').read_bytes()
    check('the same line is a conflict', code == 2 and b'% <<<<<<< local' in marked and b'THREE from a' in marked and b'THREE from b' in marked and b'% >>>>>>> TeXDesk' in marked, text)
    run(b, 'pull')
    check('a conflict uploads nothing', b'THREE from a' not in (b / 'main.tex').read_bytes())
    (a / 'main.tex').write_bytes(merged.replace(b'line three', b'THREE settled'))
    check('push works once it is settled', run(a, 'push')[0] == 0)
    run(b, 'pull')
    check('the settled text arrives', b'THREE settled' in (b / 'main.tex').read_bytes())

    # deleting, and a changed picture
    (b / 'sections' / 'intro.tex').unlink()
    (b / 'fig.png').write_bytes(picture[::-1])
    code, text = run(b, 'push')
    run(a, 'pull')
    check('a deletion and a new picture arrive', code == 0 and not (a / 'sections' / 'intro.tex').exists() and (a / 'fig.png').read_bytes() == picture[::-1], text)

    for name in ('main.tex', 'fig.png'):
        (a / name).unlink()
    code, text = run(a, 'push')
    check('losing most files is not uploaded by accident', code == 2 and '--allow-delete' in text, text)
    run(a, 'pull')  # nothing changed on the server, so the deleted files stay deleted locally
    (a / 'main.tex').write_bytes(b'restored\n')

    # a read-only member can pull but not push
    as_user('viewer@example.test', 'viewer-test-pw')
    v = work / 'v'
    code, text = run(work, 'pull', 'Paper A', str(v))
    check('a viewer can pull', code == 0 and (v / 'main.tex').exists(), text)
    (v / 'main.tex').write_bytes(b'changed by the viewer\n')
    code, text = run(v, 'push')
    check('a viewer cannot push', code == 2 and '읽기 전용' in text, text)

    code, text = run(work, 'logout')
    check('after logout nothing works', run(v, 'status')[0] == 2)

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
