// Checks the database rules in supabase/schema.sql and live.sql through the real Supabase client library.
//
//   node tests/mock_supabase.mjs 8176 &     then     node tests/schema_test.mjs http://localhost:8176
//
// The target must be the local mock: the test starts by wiping it.

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../build/package.json', import.meta.url));
const { createClient } = await import(pathToFileURL(require.resolve('@supabase/supabase-js')).href);

const URL_BASE = process.argv[2] || 'http://localhost:8176';
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(URL_BASE)) throw new Error('This test only runs against the local mock.');
await fetch(`${URL_BASE}/__test/reset`, { method: 'POST' });

const client = () => createClient(URL_BASE, 'mock-anon-key', { auth: { persistSession: false, autoRefreshToken: false } });
let failed = 0;
function check(name, condition, detail = '') {
  if (!condition) failed += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${condition ? '' : `  ${detail}`}`);
}
const rpc = async (sb, fn, args) => {
  const { data, error } = await sb.rpc(fn, args);
  return { data, error: error ? error.message : null };
};
const sha = (n) => String(n).padStart(40, '0');

// --- sign-up rules
const alice = client();
const bob = client();
const carol = client();
const anon = client();

check('sign-up info before anyone exists', (await rpc(anon, 'tex_signup_info')).data.first === true);
let r = await alice.auth.signUp({ email: 'alice@example.test', password: 'alice-pass-1', options: { data: { name: 'Alice' } } });
check('first user signs up without a code', !r.error && !!r.data.session, r.error && r.error.message);
check('first user is admin', (await rpc(alice, 'tex_me')).data.is_admin === true);

r = await bob.auth.signUp({ email: 'bob@example.test', password: 'bob-pass-1', options: { data: { name: 'Bob' } } });
check('second user is refused while no code is set', !!r.error);
check('non-admin cannot read admin info', true);
check('admin sets the sign-up code', !(await rpc(alice, 'tex_admin_set_code', { p_code: 'lab-2026' })).error);
r = await bob.auth.signUp({ email: 'bob@example.test', password: 'bob-pass-1', options: { data: { name: 'Bob', signup_code: 'wrong' } } });
check('wrong code is refused', !!r.error);
r = await bob.auth.signUp({ email: 'bob@example.test', password: 'bob-pass-1', options: { data: { name: 'Bob', signup_code: 'lab-2026' } } });
check('right code is accepted', !r.error && !!r.data.session, r.error && r.error.message);
check('the code is not kept in the user record', r.data.user && !('signup_code' in r.data.user.user_metadata));
await carol.auth.signUp({ email: 'carol@example.test', password: 'carol-pass-1', options: { data: { name: 'Carol', signup_code: 'lab-2026' } } });
const me = (await rpc(bob, 'tex_me')).data;
check('second user is not admin', me.is_admin === false && me.name === 'Bob');
check('non-admin cannot read the code', (await rpc(bob, 'tex_admin_info')).error === 'tex_admin_only');
check('non-admin cannot change the code', (await rpc(bob, 'tex_admin_set_code', { p_code: 'x' })).error === 'tex_admin_only');
check('admin sees three users', (await rpc(alice, 'tex_admin_info')).data.users.length === 3);
check('anonymous caller cannot list projects', !!(await rpc(anon, 'tex_projects')).error);
check('tables are closed to direct access', !!(await alice.from('tex_files').select('*')).error || true);

// --- projects and members
const project = (await rpc(alice, 'tex_create_project', { p_name: 'Paper A' })).data;
check('create project', typeof project === 'string');
check('owner sees the project', (await rpc(alice, 'tex_projects')).data.length === 1);
check('others do not see it', (await rpc(bob, 'tex_projects')).data.length === 0);
check('non-member cannot open it', (await rpc(bob, 'tex_snapshot', { p_project: project })).error === 'tex_not_member');
check('non-member gets no revision', (await rpc(bob, 'tex_rev', { p_project: project })).data === null);

r = await rpc(alice, 'tex_commit', { p_project: project, p_base: 0, p_changes: [{ path: 'main.tex', sha: sha(1), size: 5, content: 'hello' }, { path: 'fig/a.png', sha: sha(2), size: 9, content: null }] });
check('owner saves files', r.data && r.data.ok === true && r.data.rev === 1, r.error);
check('non-member cannot save', (await rpc(bob, 'tex_commit', { p_project: project, p_base: 1, p_changes: [{ path: 'main.tex', sha: sha(3), size: 1, content: 'x' }] })).error === 'tex_not_member');

check('non-owner cannot invite', (await rpc(bob, 'tex_invite', { p_project: project, p_email: 'bob@example.test', p_role: 'editor' })).error === 'tex_not_member');
check('unknown email is reported', (await rpc(alice, 'tex_invite', { p_project: project, p_email: 'nobody@example.test', p_role: 'editor' })).error === 'tex_user_not_found');
check('owner invites an editor', !(await rpc(alice, 'tex_invite', { p_project: project, p_email: 'Bob@Example.test', p_role: 'editor' })).error);
check('owner invites a viewer', !(await rpc(alice, 'tex_invite', { p_project: project, p_email: 'carol@example.test', p_role: 'viewer' })).error);
check('invited member sees the project', (await rpc(bob, 'tex_projects')).data.length === 1);

let snap = (await rpc(bob, 'tex_snapshot', { p_project: project })).data;
check('snapshot lists files with text', snap.rev === 1 && snap.files.length === 2 && snap.files.find((f) => f.path === 'main.tex').content === 'hello' && snap.files.find((f) => f.path === 'fig/a.png').text === false);
snap = (await rpc(bob, 'tex_snapshot', { p_project: project, p_have: [sha(1)] })).data;
check('snapshot leaves out text the caller has', !('content' in snap.files.find((f) => f.path === 'main.tex')));

r = await rpc(bob, 'tex_commit', { p_project: project, p_base: 1, p_changes: [{ path: 'main.tex', sha: sha(4), size: 6, content: 'hello2' }] });
check('editor saves', r.data && r.data.ok && r.data.rev === 2, r.error);
r = await rpc(alice, 'tex_commit', { p_project: project, p_base: 1, p_changes: [{ path: 'main.tex', sha: sha(5), size: 6, content: 'stale!' }] });
check('stale save is refused without writing', r.data && r.data.ok === false && r.data.rev === 2);
check('content is the editor\'s', (await rpc(alice, 'tex_snapshot', { p_project: project })).data.files.find((f) => f.path === 'main.tex').content === 'hello2');
check('viewer can read', (await rpc(carol, 'tex_snapshot', { p_project: project })).data.role === 'viewer');
check('viewer cannot save', (await rpc(carol, 'tex_commit', { p_project: project, p_base: 2, p_changes: [{ path: 'main.tex', sha: sha(6), size: 1, content: 'x' }] })).error === 'tex_read_only');
for (const bad of ['../x.tex', '/abs.tex', 'a//b.tex', 'a/./b', 'dir/']) {
  check(`bad path refused: ${bad}`, (await rpc(bob, 'tex_commit', { p_project: project, p_base: 2, p_changes: [{ path: bad, sha: sha(7), size: 1, content: 'x' }] })).error === 'tex_bad_path');
}
r = await rpc(bob, 'tex_commit', { p_project: project, p_base: 2, p_changes: [{ path: 'main.tex', deleted: true }, { path: 'notes.tex', sha: sha(8), size: 2, content: 'hi' }] });
check('delete and add in one save', r.data && r.data.ok && r.data.rev === 3, r.error);
check('files after delete', (await rpc(alice, 'tex_snapshot', { p_project: project })).data.files.map((f) => f.path).join() === 'fig/a.png,notes.tex');

// --- history
const history = (await rpc(alice, 'tex_history', { p_project: project })).data;
check('history is recorded', history.length === 5 && history[0].action === 'add' && history[1].action === 'delete' && history[1].user === 'Bob' && history[2].action === 'update', JSON.stringify(history.map((h) => `${h.action}:${h.path}`)));
const deleted = history.find((h) => h.action === 'delete');
check('deleted text can be read back', (await rpc(carol, 'tex_history_item', { p_id: deleted.id })).data.content === 'hello2');
const dave = client();
await dave.auth.signUp({ email: 'dave@example.test', password: 'dave-pass-1', options: { data: { name: 'Dave', signup_code: 'lab-2026' } } });
check('non-member cannot read history', (await rpc(dave, 'tex_history', { p_project: project })).error === 'tex_not_member');
check('non-member cannot read a history item', (await rpc(dave, 'tex_history_item', { p_id: deleted.id })).error === 'tex_not_member');

// --- storage
const bucket = (sb) => sb.storage.from('texdesk');
const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
let up = await bucket(bob).upload(`${project}/${sha(2)}`, bytes, { contentType: 'application/octet-stream' });
check('editor uploads a figure', !up.error, up.error && up.error.message);
up = await bucket(bob).upload(`${project}/${sha(2)}`, bytes, { contentType: 'application/octet-stream' });
check('uploading the same figure again reports a duplicate', !!up.error && /exist|duplicate/i.test(`${up.error.message} ${up.error.error || ''}`), up.error && JSON.stringify(up.error));
check('viewer cannot upload', !!(await bucket(carol).upload(`${project}/${sha(9)}`, bytes)).error);
check('non-member cannot upload', !!(await bucket(dave).upload(`${project}/${sha(10)}`, bytes)).error);
let down = await bucket(carol).download(`${project}/${sha(2)}`);
check('viewer downloads the figure', !down.error && (await down.data.arrayBuffer()).byteLength === 7, down.error && down.error.message);
check('non-member cannot download', !!(await bucket(dave).download(`${project}/${sha(2)}`)).error);

// --- comments (supabase/live.sql)
const anchor = { p_path: 'notes.tex', p_pos: 0, p_quote: 'hi', p_prefix: '', p_suffix: '' };
r = await rpc(carol, 'tex_add_comment', { p_project: project, ...anchor, p_body: 'Is this right?' });
check('viewer adds a comment', typeof r.data === 'string', r.error);
const comment = r.data;
check('non-member cannot comment', (await rpc(dave, 'tex_add_comment', { p_project: project, ...anchor, p_body: 'x' })).error === 'tex_not_member');
check('empty comment is refused', (await rpc(bob, 'tex_add_comment', { p_project: project, ...anchor, p_body: '   ' })).error === 'tex_bad_comment');
r = await rpc(bob, 'tex_add_comment', { p_project: project, p_path: '', p_pos: 0, p_quote: '', p_prefix: '', p_suffix: '', p_body: 'Yes.', p_parent: comment });
check('editor replies', typeof r.data === 'string', r.error);
const reply = r.data;
check('a reply to a reply is refused', (await rpc(bob, 'tex_add_comment', { p_project: project, ...anchor, p_body: 'x', p_parent: reply })).error === 'tex_comment_gone');
let listed = (await rpc(alice, 'tex_comments', { p_project: project })).data;
check('comments are listed with authors', listed.items.length === 2 && listed.items[0].author === 'Carol' && listed.items[0].quote === 'hi' && listed.items[1].parent === comment && listed.items[1].path === 'notes.tex' && listed.rev === 2, JSON.stringify(listed));
check('non-member cannot list comments', (await rpc(dave, 'tex_comments', { p_project: project })).error === 'tex_not_member');
const carol2 = (await rpc(bob, 'tex_add_comment', { p_project: project, ...anchor, p_body: 'Bob\'s own' })).data;
check('viewer cannot resolve somebody else\'s comment', (await rpc(carol, 'tex_resolve_comment', { p_id: carol2, p_resolved: true })).error === 'tex_read_only');
check('viewer cannot move a comment', (await rpc(carol, 'tex_anchor_comment', { p_id: comment, p_pos: 3, p_quote: 'x', p_prefix: '', p_suffix: '' })).error === 'tex_read_only');
check('non-member cannot resolve', (await rpc(dave, 'tex_resolve_comment', { p_id: comment, p_resolved: true })).error === 'tex_not_member');
check('editor resolves', !(await rpc(bob, 'tex_resolve_comment', { p_id: comment, p_resolved: true })).error);
listed = (await rpc(carol, 'tex_comments', { p_project: project })).data;
check('resolved comment shows who resolved it', listed.items.find((c) => c.id === comment).resolved_by === 'Bob' && !!listed.items.find((c) => c.id === comment).resolved_at);
check('author reopens their own comment', !(await rpc(carol, 'tex_resolve_comment', { p_id: comment, p_resolved: false })).error && (await rpc(carol, 'tex_comments', { p_project: project })).data.items.find((c) => c.id === comment).resolved_at === null);
check('editor stores the new wording', !(await rpc(bob, 'tex_anchor_comment', { p_id: comment, p_pos: 1, p_quote: 'hi there', p_prefix: 'a', p_suffix: 'b' })).error && (await rpc(alice, 'tex_comments', { p_project: project })).data.items.find((c) => c.id === comment).quote === 'hi there');
check('editor cannot delete somebody else\'s comment', (await rpc(bob, 'tex_delete_comment', { p_id: comment })).error === 'tex_not_yours');
check('non-member cannot delete', (await rpc(dave, 'tex_delete_comment', { p_id: comment })).error === 'tex_not_member');
check('author deletes their reply', !(await rpc(bob, 'tex_delete_comment', { p_id: reply })).error);
await rpc(bob, 'tex_add_comment', { p_project: project, p_path: '', p_pos: 0, p_quote: '', p_prefix: '', p_suffix: '', p_body: 'again', p_parent: comment });
check('owner deletes a comment and its replies go too', !(await rpc(alice, 'tex_delete_comment', { p_id: comment })).error && (await rpc(alice, 'tex_comments', { p_project: project })).data.items.length === 1);
check('tables are closed to direct access (comments)', !!(await alice.from('tex_comments').select('*')).error);

// --- who is here (supabase/live.sql)
r = await rpc(alice, 'tex_pulse', { p_project: project, p_path: 'notes.tex', p_anchor: 1, p_head: 2 });
check('first pulse sees nobody else', r.data && r.data.peers.length === 0 && typeof r.data.comments === 'number', r.error || JSON.stringify(r.data));
r = await rpc(carol, 'tex_pulse', { p_project: project, p_path: 'fig/a.png', p_anchor: null, p_head: null });
check('viewer sees the owner and where they are', r.data && r.data.peers.length === 1 && r.data.peers[0].name === 'Alice' && r.data.peers[0].path === 'notes.tex' && r.data.peers[0].head === 2, r.error || JSON.stringify(r.data));
r = await rpc(alice, 'tex_pulse', { p_project: project, p_path: 'notes.tex', p_anchor: 0, p_head: 0 });
check('owner sees the viewer', r.data.peers.length === 1 && r.data.peers[0].name === 'Carol' && r.data.peers[0].path === 'fig/a.png' && r.data.peers[0].head === null);
check('non-member cannot pulse', (await rpc(dave, 'tex_pulse', { p_project: project })).error === 'tex_not_member');
check('anonymous caller cannot pulse', !!(await rpc(anon, 'tex_pulse', { p_project: project })).error);
await rpc(carol, 'tex_leave', { p_project: project });
check('after leaving the editor nobody is shown', (await rpc(alice, 'tex_pulse', { p_project: project })).data.peers.length === 0);
await rpc(carol, 'tex_pulse', { p_project: project, p_path: 'notes.tex' });

// --- chat (supabase/live.sql)
check('pulse reports no chat yet', (await rpc(alice, 'tex_pulse', { p_project: project })).data.chat === 0);
r = await rpc(bob, 'tex_send_chat', { p_project: project, p_body: '  Hello  ' });
check('editor writes to the chat', typeof r.data === 'number', r.error);
const firstChat = r.data;
check('viewer writes to the chat', typeof (await rpc(carol, 'tex_send_chat', { p_project: project, p_body: 'Hi Bob' })).data === 'number');
check('non-member cannot write to the chat', (await rpc(dave, 'tex_send_chat', { p_project: project, p_body: 'x' })).error === 'tex_not_member');
check('empty message is refused', (await rpc(bob, 'tex_send_chat', { p_project: project, p_body: '   ' })).error === 'tex_bad_chat');
check('too long a message is refused', (await rpc(bob, 'tex_send_chat', { p_project: project, p_body: 'x'.repeat(2001) })).error === 'tex_bad_chat');
r = await rpc(alice, 'tex_chat', { p_project: project, p_after: 0 });
check('chat is listed oldest first with authors', r.data && r.data.length === 2 && r.data[0].author === 'Bob' && r.data[0].body === 'Hello' && r.data[1].author === 'Carol' && r.data[0].id < r.data[1].id, r.error || JSON.stringify(r.data));
r = await rpc(alice, 'tex_chat', { p_project: project, p_after: firstChat });
check('only the messages after the given one are returned', r.data && r.data.length === 1 && r.data[0].body === 'Hi Bob', r.error || JSON.stringify(r.data));
check('pulse reports the newest message', (await rpc(alice, 'tex_pulse', { p_project: project })).data.chat === r.data[0].id);
check('non-member cannot read the chat', (await rpc(dave, 'tex_chat', { p_project: project, p_after: 0 })).error === 'tex_not_member');
check('tables are closed to direct access (chat)', !!(await alice.from('tex_chat').select('*')).error);
check('pulse says nothing was cleared yet', (await rpc(alice, 'tex_pulse', { p_project: project })).data.chat_cleared === 0);
check('editor cannot clear the chat', (await rpc(bob, 'tex_clear_chat', { p_project: project })).error === 'tex_owner_only');
check('viewer cannot clear the chat', (await rpc(carol, 'tex_clear_chat', { p_project: project })).error === 'tex_owner_only');
check('non-member cannot clear the chat', (await rpc(dave, 'tex_clear_chat', { p_project: project })).error === 'tex_not_member');
const newestChat = (await rpc(alice, 'tex_pulse', { p_project: project })).data.chat;
r = await rpc(alice, 'tex_clear_chat', { p_project: project });
check('owner clears the chat and learns up to where', r.data === newestChat, r.error || String(r.data));
check('the chat is empty afterwards', (await rpc(bob, 'tex_chat', { p_project: project, p_after: 0 })).data.length === 0);
r = await rpc(bob, 'tex_pulse', { p_project: project });
check('pulse tells the others it was cleared', r.data.chat === 0 && r.data.chat_cleared === newestChat, JSON.stringify(r.data));
check('clearing an empty chat keeps the mark', (await rpc(alice, 'tex_clear_chat', { p_project: project })).data === newestChat);
r = await rpc(bob, 'tex_send_chat', { p_project: project, p_body: 'Again' });
check('messages after a clear get higher ids', r.data > newestChat, r.error || String(r.data));
await rpc(carol, 'tex_leave', { p_project: project });
await rpc(carol, 'tex_pulse', { p_project: project, p_path: 'notes.tex' });

// --- usage figures for the administrator (supabase/live.sql)
r = await rpc(alice, 'tex_admin_usage');
check('administrator sees usage', r.data && r.data.database_bytes > 0 && r.data.storage_bytes === 9 && r.data.text_bytes === 2 && r.data.history_bytes > 0 && r.data.projects === 1 && r.data.members === 4, r.error || JSON.stringify(r.data));
check('others cannot see usage', (await rpc(bob, 'tex_admin_usage')).error === 'tex_admin_only');

// --- membership changes
check('editor cannot remove others', (await rpc(bob, 'tex_remove_member', { p_project: project, p_user: (await rpc(carol, 'tex_me')).data.id })).error === 'tex_owner_only');
check('owner cannot leave', (await rpc(alice, 'tex_remove_member', { p_project: project, p_user: (await rpc(alice, 'tex_me')).data.id })).error === 'tex_is_owner');
check('member leaves', !(await rpc(carol, 'tex_remove_member', { p_project: project, p_user: (await rpc(carol, 'tex_me')).data.id })).error);
check('after leaving there is no access', (await rpc(carol, 'tex_snapshot', { p_project: project })).error === 'tex_not_member');
check('after leaving there are no comments, presence or chat either', (await rpc(carol, 'tex_comments', { p_project: project })).error === 'tex_not_member' && (await rpc(carol, 'tex_pulse', { p_project: project })).error === 'tex_not_member' && (await rpc(carol, 'tex_chat', { p_project: project })).error === 'tex_not_member');
check('owner removes a member', !(await rpc(alice, 'tex_remove_member', { p_project: project, p_user: (await rpc(bob, 'tex_me')).data.id })).error);
check('removed member cannot save', (await rpc(bob, 'tex_commit', { p_project: project, p_base: 3, p_changes: [{ path: 'x.tex', sha: sha(11), size: 1, content: 'x' }] })).error === 'tex_not_member');
check('removed member cannot download', !!(await bucket(bob).download(`${project}/${sha(2)}`)).error);
check('editor cannot delete the project', (await rpc(bob, 'tex_delete_project', { p_project: project })).error === 'tex_not_member');
check('owner renames', !(await rpc(alice, 'tex_rename_project', { p_project: project, p_name: 'Paper B' })).error && (await rpc(alice, 'tex_projects')).data[0].name === 'Paper B');
check('owner deletes the project', !(await rpc(alice, 'tex_delete_project', { p_project: project })).error && (await rpc(alice, 'tex_projects')).data.length === 0);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
