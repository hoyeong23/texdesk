// A local stand-in for the Claude API, for trying the AI panel without a real key and without being billed.
//
//   node tests/mock_anthropic.mjs [port]        (default 8176)
//
// Serve the app from localhost and, in the browser console, point it here:
//   localStorage.setItem('texdesk.ai.baseUrl', JSON.stringify('http://localhost:8176'))
// then connect with the made-up key below. (The published site ignores that setting.)
//
// It checks each request the way the real API would reject a malformed one (headers, alternating roles,
// tool results that answer every tool call, thinking blocks sent back untouched, no forced tool choice)
// and answers with a server-sent-event stream. What it answers depends on a word in the request:
//   QUESTION  text only                    WRONG     an edit that does not fit the file, then a corrected one
//   LOOSE     an edit with re-wrapped lines REFUSE    stop_reason "refusal"
//   BETA400   400 while the fallback beta is on       FALLBACK  a fallback model takes over part-way
//   TRUNC     a tool call cut off at max_tokens       SLOW      a slow stream, to try the stop button
//   anything else: two small edits to the open file (one, inside the selection, if there is one)
//
// It keeps its own copy of each file from what the app sends (full text first, then <file_update> passages)
// and rejects an update that does not fit that copy, so a wrong description of a change shows up as a 400.
//
// GET /__test/log returns a summary of every request received, with the open file as the mock understands
// it (`text`) and what the last user message said besides file contents (`briefing`); POST /__test/reset empties it.

import http from 'node:http';

const PORT = Number(process.argv[2] || 8176);
export const TEST_KEY = 'sk-ant-api03-texdesk-local-mock-key-not-a-real-key-000000';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Expose-Headers': 'request-id',
};

let log = [];
let counter = 0;
const issued = new Map(); // signature -> thinking text, to check that thinking blocks come back unchanged

const json = (res, status, body) => { res.writeHead(status, { ...CORS, 'Content-Type': 'application/json', 'request-id': `req_mock_${++counter}` }); res.end(JSON.stringify(body)); };
const fail = (res, status, type, message) => json(res, status, { type: 'error', error: { type, message } });

/** Returns a message describing what is wrong with the request, or null. */
function problem(req, body) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.headers['anthropic-version'] || '')) return 'anthropic-version header missing';
  if (req.headers['anthropic-dangerous-direct-browser-access'] !== 'true') return 'CORS requests need the anthropic-dangerous-direct-browser-access header';
  const betas = String(req.headers['anthropic-beta'] || '').split(',').map((value) => value.trim()).filter(Boolean);
  if (!MODELS.includes(body.model)) return `model: unknown model ${body.model}`;
  if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1 || body.max_tokens > 128000) return 'max_tokens: out of range';
  if (body.stream !== true) return 'this mock only streams';
  for (const field of ['temperature', 'top_p', 'top_k']) if (field in body) return `${field}: not supported on this model`;
  if (body.thinking && body.thinking.type !== 'adaptive') return `thinking.type: ${body.thinking.type} is not supported on this model`;
  if (body.thinking && 'budget_tokens' in body.thinking) return 'thinking.budget_tokens: not supported on this model';
  if (body.tool_choice && body.tool_choice.type !== 'auto') return 'tool_choice: forced tool use is not supported on this model';
  if (body.output_config && !['low', 'medium', 'high', 'xhigh', 'max'].includes(body.output_config.effort)) return 'output_config.effort: invalid';
  if ('fallbacks' in body) {
    if (!betas.includes(FALLBACK_BETA)) return 'fallbacks: Extra inputs are not permitted';
    if (body.model === 'claude-haiku-5-5') return 'fallbacks: not supported on this model';
  }
  if (typeof body.system !== 'string' || !body.system) return 'system: expected for this app';
  if (!Array.isArray(body.tools) || body.tools.length !== 1 || body.tools[0].name !== 'propose_edits') return 'tools: expected the propose_edits tool';
  if (!Array.isArray(body.messages) || !body.messages.length) return 'messages: at least one message is required';
  let pending = [];
  for (let index = 0; index < body.messages.length; index++) {
    const message = body.messages[index];
    const expected = index % 2 ? 'assistant' : 'user';
    if (message.role !== expected) return `messages.${index}: roles must alternate, expected ${expected}`;
    const content = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
    if (!Array.isArray(content) || !content.length) return `messages.${index}: content is empty`;
    if (message.role === 'user') {
      const results = content.filter((block) => block.type === 'tool_result');
      if (content.slice(0, results.length).some((block) => block.type !== 'tool_result')) return `messages.${index}: tool_result blocks must come first`;
      const ids = results.map((block) => block.tool_use_id).sort().join();
      if (ids !== [...pending].sort().join()) return `messages.${index}: tool_use ids were found without tool_result blocks immediately after: ${pending.join() || '(none expected, got ' + ids + ')'}`;
      for (const block of content) {
        if (!['text', 'tool_result'].includes(block.type)) return `messages.${index}: unexpected ${block.type} block`;
        if (block.type === 'text' && !block.text) return `messages.${index}: text content blocks must be non-empty`;
      }
      pending = [];
    } else {
      const lastFallback = content.map((block) => block.type).lastIndexOf('fallback');
      for (let at = 0; at < content.length; at++) {
        const block = content[at];
        if (!['text', 'thinking', 'tool_use', 'fallback'].includes(block.type)) return `messages.${index}: unexpected ${block.type} block`;
        if (at < lastFallback && block.type !== 'text' && block.type !== 'fallback') return `messages.${index}.content.${at}: ${block.type} blocks before a fallback block must be omitted`;
        if (block.type === 'thinking' && issued.get(block.signature) !== block.thinking) return `messages.${index}.content.${at}: thinking blocks cannot be modified`;
        if (block.type === 'text' && !block.text) return `messages.${index}: text content blocks must be non-empty`;
        if (block.type === 'tool_use') {
          if (!block.id || !block.input || typeof block.input !== 'object') return `messages.${index}.content.${at}: malformed tool_use`;
          pending.push(block.id);
        }
        const allowed = { text: ['type', 'text', 'citations'], thinking: ['type', 'thinking', 'signature'], tool_use: ['type', 'id', 'name', 'input', 'caller'], fallback: ['type', 'from', 'to', 'trigger'] }[block.type];
        const extra = Object.keys(block).filter((key) => !allowed.includes(key));
        if (extra.length) return `messages.${index}.content.${at}.${extra[0]}: Extra inputs are not permitted`;
      }
    }
  }
  if (body.messages.length % 2 === 0) return 'the conversation must end with a user message';
  return null;
}

/**
 * Bring this mock's copy of a file up to date from a <file_update>, reading it the way Claude is meant to:
 * each passage names lines of the current file, what was there and what is there now. Throws when a
 * passage does not fit the copy, which means the app described the change wrongly.
 */
function applyUpdate(text, body) {
  const lines = text.split('\n');
  const parts = body.split(/^@@ (lines \d+-\d+|after line \d+) of the current file\n/m);
  for (let at = 1; at < parts.length; at += 2) {
    const where = parts[at];
    const hunk = at + 2 < parts.length ? parts[at + 1].replace(/\n$/, '') : parts[at + 1];
    const added = '- was: (nothing; new lines)\n';
    const cut = hunk.lastIndexOf('\n+ now:');
    let was = [];
    let rest = hunk.slice(added.length);
    if (!hunk.startsWith(added)) {
      if (!hunk.startsWith('- was:\n') || cut < 0) throw new Error(`${where}: unreadable`);
      was = hunk.slice('- was:\n'.length, cut).split('\n');
      rest = hunk.slice(cut + 1);
    }
    if (rest !== '+ now: (deleted)' && !rest.startsWith('+ now:\n')) throw new Error(`${where}: unreadable`);
    const now = rest === '+ now: (deleted)' ? [] : rest.slice('+ now:\n'.length).split('\n');
    const range = /^lines (\d+)-(\d+)$/.exec(where);
    const start = range ? Number(range[1]) - 1 : Number(/\d+/.exec(where)[0]);
    if (range ? Number(range[2]) - start !== now.length : now.length > 0) throw new Error(`${where}: the line numbers do not match the ${now.length} lines given`);
    if (lines.slice(start, start + was.length).join('\n') !== was.join('\n')) throw new Error(`${where}: "was" is not what the earlier copy has at that place`);
    lines.splice(start, was.length, ...now);
  }
  return lines.join('\n');
}

/** What the app has told "Claude" so far: the current text of each file, the selection and the request. */
function read(body) {
  const files = new Map();
  let last = '';
  let lastHadError = false;
  let updateProblem = null;
  for (const message of body.messages) {
    if (message.role !== 'user') continue;
    const content = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
    lastHadError = content.some((block) => block.type === 'tool_result' && block.is_error);
    const said = content.filter((block) => block.type === 'text').map((block) => block.text).join('\n\n');
    if (!said) continue; // only tool results: the app is asking again after edits that did not fit; the request stands
    last = said;
    for (const match of last.matchAll(/<file path="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/file>/g)) files.set(match[1], match[2]);
    for (const match of last.matchAll(/<file_update path="([^"]+)">\n[^\n]*\n([\s\S]*?)\n<\/file_update>/g)) {
      try {
        if (!files.has(match[1])) throw new Error('no earlier copy of this file was sent');
        files.set(match[1], applyUpdate(files.get(match[1]), match[2]));
      } catch (error) { updateProblem = `file_update for ${match[1]}: ${error.message}`; }
    }
  }
  const open = /The file open in the editor is (.+)\.\n/.exec(`${last}\n`);
  const selection = /<selection path="[^"]+" lines="(\d+)-(\d+)">\n([\s\S]*?)\n<\/selection>/.exec(last);
  const request = (/Request from the author:\n([\s\S]*)$/.exec(last) || [, ''])[1];
  const path = open ? open[1] : [...files.keys()][0];
  return { path, text: files.get(path) || '', files, selection: selection ? selection[3] : null, request, lastHadError, hasUpdate: /<file_update /.test(last), updateProblem, briefing: last };
}

/** Lines that occur exactly once in the file and are worth editing. */
function uniqueLines(text, within) {
  const lines = (within == null ? text : within).split('\n').map((line) => line.trim());
  return lines.filter((line) => line.length > 12 && !line.startsWith('%') && text.split(line).length === 2);
}

function plan(body) {
  const seen = read(body);
  const word = (name) => seen.request.includes(name);
  const lines = uniqueLines(seen.text, seen.selection);
  const edit = (old, fresh, note) => ({ old_text: old, new_text: fresh, note });
  const call = (edits, id = `toolu_mock_${++counter}`) => ({ type: 'tool_use', id, name: 'propose_edits', input: { path: seen.path, edits } });
  const thinking = { type: 'thinking', thinking: '', signature: `sig_mock_${++counter}` };
  issued.set(thinking.signature, thinking.thinking);

  if (word('REFUSE')) return { content: [], stop: 'refusal', details: { type: 'refusal', category: 'cyber', explanation: null } };
  if (word('QUESTION')) return { content: [thinking, { type: 'text', text: `**${seen.path}** has ${seen.text.split('\n').length} lines.\n\n- This is a mock answer.\n- Nothing was changed; \`\\section\` commands were left alone.` }], stop: 'end_turn' };
  if (word('TRUNC')) return { content: [thinking, { type: 'text', text: 'Rewriting the section.' }, call([edit(lines[0], 'x', 'cut off')])], stop: 'max_tokens', cut: true };
  if (word('WRONG') && !seen.lastHadError) {
    return { content: [thinking, { type: 'text', text: 'Fixing the wording.' }, call([edit('this passage is not in the file at all', 'replacement', 'mock: a passage that does not exist'), edit(lines[0], `${lines[0]} % ok`, 'mock: a good edit')])], stop: 'tool_use' };
  }
  if (word('WRONG')) return { content: [{ type: 'text', text: 'Corrected: the passage is now copied exactly.' }, call([edit(lines[0], `${lines[0]} % corrected by mock`, 'mock: corrected edit')])], stop: 'tool_use' };
  if (word('LOOSE')) {
    const all = seen.text.split('\n');
    const at = all.findIndex((line, index) => line.trim().length > 12 && all[index + 1] && all[index + 1].trim().length > 12 && seen.text.split(line.trim()).length === 2);
    const joined = `${all[at].trim()}   ${all[at + 1].trim()}`; // the two lines re-wrapped onto one
    return { content: [thinking, call([edit(joined, `${all[at].trim()} % loosely matched\n${all[at + 1].trim()}`, 'mock: old_text with different line breaks')])], stop: 'tool_use' };
  }
  if (word('FALLBACK')) {
    return {
      model: 'claude-opus-4-8',
      content: [
        thinking, { type: 'text', text: 'Starting on the request.' }, call([edit(lines[0], 'never shown', 'from the declined model')]),
        { type: 'fallback', from: { model: body.model }, to: { model: 'claude-opus-4-8' }, trigger: { type: 'refusal', category: 'cyber' } },
        { type: 'text', text: 'Here is the change.' }, call([edit(lines[0], `${lines[0]} % by the fallback model`, 'mock: edit from the fallback model')]),
      ],
      stop: 'tool_use',
    };
  }
  const edits = [edit(lines[0], `${lines[0]} % edited by mock`, 'mock: adds a trailing comment')];
  const flipCase = (line) => (line === line.toUpperCase() ? line.toLowerCase() : line.toUpperCase());
  if (!seen.selection && lines.length > 3) edits.push(edit(lines[3], flipCase(lines[3]), 'mock: other letter case, to show a word-level diff'));
  return { content: [thinking, { type: 'text', text: `Proposing ${edits.length} small edit${edits.length > 1 ? 's' : ''} to \`${seen.path}\`.` }, call(edits)], stop: 'tool_use', slow: word('SLOW') };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function stream(res, body, answer) {
  res.writeHead(200, { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'request-id': `req_mock_${++counter}` });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const pause = answer.slow ? 700 : 25;
  const inputTokens = Math.round(JSON.stringify(body.messages).length / 4);
  const cached = body.messages.length > 1 ? Math.round(inputTokens * 0.8) : 0;
  send('message_start', { message: { id: `msg_mock_${++counter}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: inputTokens - cached, cache_read_input_tokens: cached, cache_creation_input_tokens: 0, output_tokens: 1 } } });
  for (let index = 0; index < answer.content.length; index++) {
    if (res.destroyed) return;
    const block = answer.content[index];
    await sleep(pause);
    if (block.type === 'text') {
      send('content_block_start', { index, content_block: { type: 'text', text: '' } });
      for (const piece of block.text.match(/[\s\S]{1,14}/g) || []) { send('content_block_delta', { index, delta: { type: 'text_delta', text: piece } }); await sleep(pause / 2); }
    } else if (block.type === 'thinking') {
      send('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
      await sleep(pause * 4);
      send('content_block_delta', { index, delta: { type: 'signature_delta', signature: block.signature } });
    } else if (block.type === 'tool_use') {
      send('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
      let text = JSON.stringify(block.input);
      if (answer.cut) text = text.slice(0, Math.floor(text.length * 0.6));
      for (const piece of text.match(/[\s\S]{1,40}/g) || []) { send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: piece } }); await sleep(pause / 2); }
    } else {
      send('content_block_start', { index, content_block: block });
    }
    send('content_block_stop', { index });
  }
  send('message_delta', { delta: { stop_reason: answer.stop, stop_sequence: null, ...(answer.details ? { stop_details: answer.details } : {}), ...(answer.model ? { model: answer.model } : {}) }, usage: { output_tokens: 40 + JSON.stringify(answer.content).length / 4 | 0 } });
  send('message_stop', {});
  res.end();
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  if (url.pathname === '/__test/log') { json(res, 200, log); return; }
  if (url.pathname === '/__test/reset') { log = []; json(res, 200, { ok: true }); return; }
  // The SDK sends an API key as a bearer token; the API takes it in either header.
  if (req.headers['x-api-key'] !== TEST_KEY && req.headers.authorization !== `Bearer ${TEST_KEY}`) { fail(res, 401, 'authentication_error', 'invalid x-api-key'); return; }
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    json(res, 200, { data: MODELS.slice(0, 1).map((id) => ({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' })), has_more: true, first_id: MODELS[0], last_id: MODELS[0] });
    return;
  }
  if (req.method !== 'POST' || url.pathname !== '/v1/messages') { fail(res, 404, 'not_found_error', 'no such endpoint'); return; }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body;
  try { body = JSON.parse(raw); } catch { fail(res, 400, 'invalid_request_error', 'the body is not JSON'); return; }
  const beta = String(req.headers['anthropic-beta'] || '');
  const seen = read(body);
  const entry = {
    model: body.model, beta, fallbacks: body.fallbacks ?? null, messages: body.messages.length, request: seen.request.slice(0, 80),
    files: [...seen.briefing.matchAll(/<file path="([^"]+)"/g)].map((match) => match[1]), update: seen.hasUpdate, selection: seen.selection ? seen.selection.length : 0,
    issues: /<compile_messages>/.test(seen.briefing), results: (Array.isArray(body.messages.at(-1).content) ? body.messages.at(-1).content : []).filter((block) => block.type === 'tool_result').map((block) => `${block.is_error ? 'error: ' : ''}${String(block.content).slice(0, 140)}`),
    cache: body.cache_control ?? null, thinking: body.thinking ?? null, effort: body.output_config?.effort ?? null, eager: body.tools?.[0]?.eager_input_streaming ?? null,
    text: seen.text, briefing: seen.briefing.replace(/<file path[\s\S]*?<\/file>/g, '<file …/>').slice(0, 6000),
  };
  log.push(entry);
  const wrong = problem(req, body) || seen.updateProblem;
  if (wrong) { entry.rejected = wrong; fail(res, 400, 'invalid_request_error', wrong); return; }
  if (seen.request.includes('BETA400') && beta.includes(FALLBACK_BETA)) { entry.rejected = 'beta refused on purpose'; fail(res, 400, 'invalid_request_error', `Unexpected value(s) \`${FALLBACK_BETA}\` for the \`anthropic-beta\` header.`); return; }
  const answer = plan(body);
  entry.answered = answer.stop;
  await stream(res, body, answer);
}).listen(PORT, '127.0.0.1', () => console.log(`mock Claude API on http://localhost:${PORT}`));
