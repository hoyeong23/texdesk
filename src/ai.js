// Claude as a co-author. The browser talks to the Claude API directly, with the reader's own API key:
// the key stays in this browser and never goes to TeXDesk's database or to the other authors.
//
// Anthropic does not allow other apps to sign people in with their Claude subscription (Pro, Max, the
// login Claude Code uses), so a key from the Claude Console is the only way in. Usage is billed to
// that Console account.

import { diffIndices } from '../lib/vendor.js';

const KEY_NAME = 'texdesk.ai.key';
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const TOOL = 'propose_edits';
const MAX_TOKENS = 64000;

/** Prices are US dollars per million tokens and only feed the rough cost shown under the conversation. */
export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', fallbacks: true, price: { input: 4, output: 20, cacheRead: 0.2 } },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', fallbacks: true, price: { input: 2, output: 10, cacheRead: 0.1 } },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', fallbacks: false, price: { input: 0.1, output: 0.5, cacheRead: 0.01 } },
];
export const DEFAULT_MODEL = MODELS[0].id;
export const modelById = (id) => MODELS.find((model) => model.id === id) || MODELS[0];

/** `code` names a message in i18n.js; `detail` is what the API itself said, when that is worth showing. */
export class AiError extends Error {
  constructor(code, detail = '') {
    super(detail || code);
    this.name = 'AiError';
    this.code = code;
    this.detail = detail;
  }
}

// ---------------------------------------------------------------- the key

const stores = () => {
  const out = [];
  try { out.push(sessionStorage); } catch { /* blocked */ }
  try { out.push(localStorage); } catch { /* blocked */ }
  return out;
};

export function storedKey() {
  for (const store of stores()) {
    try { const value = store.getItem(KEY_NAME); if (value) return value; } catch { /* ignore */ }
  }
  return '';
}

export function keyIsRemembered() {
  try { return !!localStorage.getItem(KEY_NAME); } catch { return false; }
}

export function forgetKey() {
  for (const store of stores()) { try { store.removeItem(KEY_NAME); } catch { /* ignore */ } }
}

/** Why a pasted value cannot be used, as a message name, or null when it looks like a Console API key. */
export function keyProblem(value) {
  const key = String(value || '').trim();
  if (!key) return 'aiKeyEmpty';
  if (/^sk-ant-oat/i.test(key)) return 'aiKeySubscription'; // a Claude subscription sign-in token: not allowed in other apps
  if (/^sk-ant-admin/i.test(key)) return 'aiKeyAdmin';       // can manage the whole organisation: far more than this needs
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) return 'aiKeyFormat';
  return null;
}

/** @param {boolean} remember keep it for later visits (this browser), or only until the tab is closed */
export function storeKey(value, remember) {
  forgetKey();
  try { (remember ? localStorage : sessionStorage).setItem(KEY_NAME, String(value).trim()); } catch { throw new AiError('aiKeyStorage'); }
}

/** A developer can point a locally served copy at a local stand-in for the API; the published site never honours this. */
function baseUrl() {
  if (!LOCAL_HOST.test(location.hostname)) return undefined;
  try {
    const override = JSON.parse(localStorage.getItem('texdesk.ai.baseUrl') || 'null');
    if (override && LOCAL_HOST.test(new URL(override).hostname)) return override;
  } catch { /* use the real API */ }
  return undefined;
}

let sdkPromise = null;
const loadSdk = () => (sdkPromise || (sdkPromise = import('../lib/anthropic.mjs').then((module) => module.default)));

// ---------------------------------------------------------------- what Claude is told

const SYSTEM = `You are a co-author's assistant built into TeXDesk, a collaborative LaTeX editor that runs in the browser. An author is writing a paper and asks you to explain, check or change the LaTeX source.

How this works
- Each request comes with the project's file list, the full text of the file open in the editor, any other files the author chose to share, the passage they selected (if any) and compile messages (if they attached them). Later requests only say what changed in a file since you last saw it. You cannot compile, see figures or the PDF, or open files that were not shared; say so when a request depends on one of those.
- To change a file, call ${TOOL}. Each edit replaces one exact passage with new text. The author is shown every edit as a before/after diff and accepts or rejects each one separately; nothing changes until they accept. So keep each edit small and able to stand alone: one edit per place that changes, not one edit for a whole section. Put all edits for a request in a single call.
- old_text must be copied character for character from the current file (spaces, line breaks and LaTeX commands included) and must occur exactly once in that file. When a passage repeats, extend it with a little of the surrounding text until it is unique. Edits in one call must not overlap. To insert text, replace a short neighbouring passage with itself plus the insertion.
- If the author selected a passage, the request is about that passage unless they say otherwise; keep the changes inside it.
- When the request is a question or asks for feedback, answer in text. Propose edits then only if the author asked for changes, or the fix is beyond doubt (a typo, a missing brace).

What to change
- Change what the request calls for and nothing else. Keep the author's wording, notation, macros, labels, citation keys and commented-out lines unless asked to change them. Do not re-wrap lines or reformat text you are not changing: that hides the real change in the diff.
- The source must still compile: keep braces and environments balanced, escape special characters, and use only the packages and macros the preamble provides. If a change needs a new package, add the \\usepackage line as an edit of its own and say so.
- Never invent citations, numbers or results. When something is missing that only the author can supply, leave a clearly marked placeholder or ask.

How to write
- Answer in the language the author writes to you in. Text that goes into the paper stays in the language of the passage around it unless they ask for a translation.
- Be brief. Before the tool call, say in a sentence or two what you are changing; give the reason for each edit in its note, in the author's language. Do not repeat the edits in prose.
- Replies are shown as plain text with light formatting only: short paragraphs, "- " lists and \`code\` for LaTeX. No headings and no tables.`;

const EDIT_TOOL = {
  name: TOOL,
  description: 'Propose changes to one file of the LaTeX project. Each edit replaces one exact passage of that file. The author reviews the edits one by one and accepts or rejects each; nothing is changed until they accept. Call it once per file, with every edit for that file.',
  eager_input_streaming: true,
  input_schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path of the file to change, exactly as it appears in the project file list. It must be a file whose text you were given.' },
      edits: {
        type: 'array',
        description: 'The changes, in the order they occur in the file.',
        items: {
          type: 'object',
          properties: {
            old_text: { type: 'string', description: 'The passage to replace, copied exactly from the current file. It must occur exactly once in the file.' },
            new_text: { type: 'string', description: 'What replaces it. An empty string deletes the passage.' },
            note: { type: 'string', description: 'One short sentence, in the language the author writes in, saying what this edit changes and why.' },
          },
          required: ['old_text', 'new_text', 'note'],
          additionalProperties: false,
        },
      },
    },
    required: ['path', 'edits'],
    additionalProperties: false,
  },
};

// ---------------------------------------------------------------- finding a passage in a file

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Where `needle` is in `text`. It has to be there exactly once. If it is not found as written, differences in
 * spaces and line breaks are forgiven (models re-wrap lines now and then), still requiring a single match.
 * @returns {{from: number, to: number, loose?: boolean} | {error: 'empty'|'missing'|'ambiguous'}}
 */
export function locate(text, needle) {
  if (!needle) return { error: 'empty' };
  const first = text.indexOf(needle);
  if (first >= 0) {
    if (text.indexOf(needle, first + 1) >= 0) return { error: 'ambiguous' };
    return { from: first, to: first + needle.length };
  }
  const words = needle.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { error: 'missing' };
  const pattern = new RegExp(words.map(escapeRegExp).join('\\s+'), 'g');
  const match = pattern.exec(text);
  if (!match) return { error: 'missing' };
  pattern.lastIndex = match.index + 1;
  if (pattern.exec(text)) return { error: 'ambiguous' };
  return { from: match.index, to: match.index + match[0].length, loose: true };
}

/** The text to insert for an edit found by `locate`. A loose match leaves the outer blanks of the passage alone. */
export function replacementFor(edit, place) {
  let insert = edit.new;
  if (place.loose) {
    const lead = /^\s*/.exec(edit.old)[0];
    const trail = /\s*$/.exec(edit.old)[0];
    if (lead && insert.startsWith(lead)) insert = insert.slice(lead.length);
    if (trail && insert.endsWith(trail)) insert = insert.slice(0, insert.length - trail.length);
  }
  return insert;
}

// ---------------------------------------------------------------- telling Claude about the files

const fileBlock = (path, text, note = '') => `<file path="${path}"${note ? ` note="${note}"` : ''}>\n${text}\n</file>`;

/** What changed between the copy Claude has and the file now: the new lines of each changed stretch, with line numbers. */
function updateBlock(path, before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const hunks = diffIndices(a, b);
  let changed = 0;
  const parts = hunks.map((hunk) => {
    const [oldStart, oldCount] = hunk.buffer1;
    const [newStart, newCount] = hunk.buffer2;
    const was = a.slice(oldStart, oldStart + oldCount).join('\n');
    const now = b.slice(newStart, newStart + newCount).join('\n');
    changed += was.length + now.length;
    const where = newCount ? `lines ${newStart + 1}-${newStart + newCount}` : `after line ${newStart}`;
    return `@@ ${where} of the current file\n${oldCount ? `- was:\n${was}\n` : '- was: (nothing; new lines)\n'}${newCount ? `+ now:\n${now}` : '+ now: (deleted)'}`;
  });
  if (!hunks.length) return '';
  if (hunks.length > 60 || changed > 0.4 * (before.length + after.length)) {
    return fileBlock(path, after, 'current version; it replaces the earlier copy of this file');
  }
  return `<file_update path="${path}">\nThis file has changed since the copy you have (edits of yours that the author accepted, and edits made by the authors themselves). Everything outside these passages is unchanged.\n${parts.join('\n')}\n</file_update>`;
}

/**
 * One conversation with Claude about a project. `messages` is exactly what the API has been sent and has
 * answered, and is only ever added to: models tie their reasoning to the history they produced it in.
 */
export class Conversation {
  constructor() {
    this.messages = [];
    this.sent = new Map(); // path -> the text of that file as Claude last saw it
    this.open = [];        // edit proposals whose outcome Claude has not been told yet
    this.plain = false;    // the API refused the optional request extras once; do without them
    this.usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, requests: 0 };
  }
}

function verdict(call) {
  if (!call.edits.length) return 'The author was not shown these edits.';
  const words = {
    applied: 'accepted by the author and applied to the file',
    skipped: 'rejected by the author; not applied',
    pending: 'not decided yet; not applied so far',
    missing: 'could not be located in the file, so the author was not shown it',
    stale: 'no longer matched the file when the author tried to apply it; not applied',
  };
  return call.edits.map((edit, index) => `Edit ${index + 1}: ${words[edit.state] || words.pending}.`).join('\n');
}

/**
 * @param {{files: string[], main: string|null, open: {path: string, text: string}|null, extra: {path: string, text: string}[],
 *          selection: {path: string, fromLine: number, toLine: number, text: string}|null, issues: string}} context
 */
function userBlocks(conversation, request, context, sent) {
  const blocks = conversation.open.map((call) => ({ type: 'tool_result', tool_use_id: call.id, content: verdict(call) }));
  const parts = [];
  if (!conversation.messages.length) {
    parts.push(`<project>\nFiles: ${context.files.join(', ') || '(none)'}\nMain file: ${context.main || '(not set)'}\n</project>`);
  }
  for (const file of [context.open, ...context.extra].filter(Boolean)) {
    if (!sent.has(file.path)) parts.push(fileBlock(file.path, file.text));
    else if (sent.get(file.path) !== file.text) parts.push(updateBlock(file.path, sent.get(file.path), file.text));
    sent.set(file.path, file.text);
  }
  if (context.open) parts.push(`The file open in the editor is ${context.open.path}.`);
  if (context.selection) {
    const { path, fromLine, toLine, text } = context.selection;
    parts.push(`<selection path="${path}" lines="${fromLine}-${toLine}">\n${text}\n</selection>`);
  }
  if (context.issues) parts.push(`<compile_messages>\n${context.issues}\n</compile_messages>`);
  const briefing = parts.filter(Boolean).join('\n\n');
  if (briefing) blocks.push({ type: 'text', text: briefing });
  blocks.push({ type: 'text', text: `Request from the author:\n${request}` });
  return blocks;
}

// ---------------------------------------------------------------- reading the answer

/** Blocks that may be sent back after a fallback model took over part-way: only text survives from before the switch. */
function echoable(content) {
  const boundary = content.map((block) => block.type).lastIndexOf('fallback');
  if (boundary < 0) return { content, boundary };
  const kept = content.filter((block, index) => index >= boundary || block.type === 'text');
  // The caller tells the blocks of the two models apart by position, so the boundary has to be counted in what is kept.
  return { content: kept, boundary: kept.map((block) => block.type).lastIndexOf('fallback') };
}

function readCall(block) {
  const input = block.input;
  if (!input || typeof input !== 'object' || typeof input.path !== 'string' || !Array.isArray(input.edits) || !input.edits.length) return null;
  const edits = [];
  for (const edit of input.edits) {
    if (!edit || typeof edit.old_text !== 'string' || typeof edit.new_text !== 'string') return null;
    edits.push({ old: edit.old_text, new: edit.new_text, note: typeof edit.note === 'string' ? edit.note : '', state: 'pending' });
  }
  return { id: block.id, path: input.path, edits };
}

/** Check every edit against the file as it is now. Returns the problems, worded for Claude. */
function checkCall(call, readFile) {
  const text = readFile(call.path);
  if (text == null) return [`There is no text file "${call.path}" in the project, or you were not given its text. Use a path from the project file list.`];
  const problems = [];
  const places = [];
  call.edits.forEach((edit, index) => {
    const place = locate(text, edit.old);
    if (place.error) {
      edit.state = 'missing';
      problems.push(`Edit ${index + 1}: old_text ${place.error === 'ambiguous' ? 'occurs more than once in the file; add surrounding text until it is unique' : place.error === 'empty' ? 'is empty' : 'was not found in the file; copy it exactly from the current text'}.`);
    } else if (edit.old === edit.new) {
      edit.state = 'missing';
      problems.push(`Edit ${index + 1}: new_text is identical to old_text.`);
    } else {
      places.push({ index, ...place });
    }
  });
  places.sort((x, y) => x.from - y.from);
  for (let i = 1; i < places.length; i++) {
    if (places[i].from < places[i - 1].to) {
      call.edits[places[i].index].state = 'missing';
      problems.push(`Edit ${places[i].index + 1} overlaps edit ${places[i - 1].index + 1}; merge them into one edit.`);
    }
  }
  return problems;
}

function addUsage(total, usage, model) {
  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  total.input += input;
  total.output += output;
  total.cacheRead += cacheRead;
  total.cacheWrite += cacheWrite;
  total.requests += 1;
  total.cost += (input * model.price.input + cacheWrite * model.price.input * 1.25 + cacheRead * model.price.cacheRead + output * model.price.output) / 1e6;
}

function toAiError(error, sdk) {
  if (error instanceof AiError) return error;
  if (error instanceof sdk.APIUserAbortError || (error && error.name === 'AbortError')) return new AiError('aiStopped');
  const detail = error && error.error && error.error.error && error.error.error.message ? String(error.error.error.message) : '';
  if (error instanceof sdk.AuthenticationError) return new AiError('aiKeyRejected', detail);
  if (error instanceof sdk.PermissionDeniedError) return new AiError('aiDenied', detail);
  if (error instanceof sdk.NotFoundError) return new AiError('aiModelMissing', detail);
  if (error instanceof sdk.RateLimitError) return new AiError('aiRateLimit', detail);
  if (error instanceof sdk.BadRequestError) return new AiError('aiBadRequest', detail);
  if (error instanceof sdk.APIConnectionError) return new AiError('aiOffline');
  if (error instanceof sdk.APIError) return new AiError(error.status === 529 || error.status >= 500 ? 'aiOverloaded' : 'aiFailed', detail || `HTTP ${error.status}`);
  return new AiError('aiFailed', String((error && error.message) || error));
}

/**
 * Send one request and wait for the answer. Nothing about the conversation changes unless it succeeds.
 *
 * @param {Conversation} conversation
 * @param {{modelId: string, request: string, context: object, readFile: (path: string) => string|null,
 *          signal?: AbortSignal, onEvent?: (event: {type: 'phase', phase: string}|{type: 'text', text: string}|{type: 'progress', chars: number}) => void}} options
 * @returns {Promise<{kind: 'answer', text: string, calls: object[], truncated: boolean, unusable: boolean, servedBy: string, fellBack: boolean}|{kind: 'refusal', category: string|null}>}
 *   `truncated`: the reply ended at the length limit; `unusable`: Claude proposed edits but none could be read.
 */
export async function ask(conversation, { modelId, request, context, readFile, signal, onEvent = () => {} }) {
  const key = storedKey();
  if (!key) throw new AiError('aiKeyEmpty');
  const model = modelById(modelId);
  const Anthropic = await loadSdk();
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2, baseURL: baseUrl() });

  const sent = new Map(conversation.sent);
  const messages = [...conversation.messages, { role: 'user', content: userBlocks(conversation, request, context, sent) }];
  const usage = { ...conversation.usage };
  let plain = conversation.plain || !model.fallbacks;
  let spoken = '';
  let lastText = '';
  let brokenStreams = 0;

  for (let round = 0; ; round++) {
    const params = {
      model: model.id,
      max_tokens: MAX_TOKENS,
      system: SYSTEM,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      tools: [EDIT_TOOL],
      messages,
    };

    let message;
    try {
      // A request the safety filters decline is retried by the API on the model Anthropic recommends for that case.
      const stream = plain
        ? client.messages.stream(params, { signal })
        : client.beta.messages.stream({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' }, { signal });
      let streamed = '';
      let chars = 0;
      stream.on('text', (delta) => { streamed += delta; onEvent({ type: 'text', text: spoken + streamed }); });
      stream.on('streamEvent', (event) => {
        if (event.type === 'content_block_start') {
          const kind = event.content_block.type;
          if (kind === 'fallback') streamed = '';
          onEvent({ type: 'phase', phase: kind === 'tool_use' ? 'editing' : kind === 'text' ? 'writing' : 'thinking' });
        } else if (event.type === 'content_block_delta' && event.delta.type === 'input_json_delta') {
          chars += event.delta.partial_json.length;
          onEvent({ type: 'progress', chars });
        }
      });
      message = await stream.finalMessage();
    } catch (error) {
      if (signal && signal.aborted) throw new AiError('aiStopped');
      // The fallback option is a beta: if this key's organisation cannot use it, carry on without.
      if (!plain && error instanceof Anthropic.BadRequestError) { plain = true; round--; continue; }
      // Not an API error: the stream broke, or a tool input arrived as text that is not JSON. Ask again.
      if (!(error instanceof Anthropic.APIError) && brokenStreams++ < 2) { round--; continue; }
      throw toAiError(error, Anthropic);
    }

    addUsage(usage, message.usage || {}, model);
    if (message.stop_reason === 'refusal') {
      // Declined: the exchange is left out of the conversation, so the author can rephrase and go on.
      conversation.usage = usage;
      conversation.plain = plain;
      return { kind: 'refusal', category: (message.stop_details && message.stop_details.category) || null };
    }

    const { content, boundary } = echoable(JSON.parse(JSON.stringify(message.content)));
    // What the declined model had begun to say is dropped from view, as it was while streaming; the fallback model answers in full.
    const text = content.filter((block, index) => block.type === 'text' && index > boundary).map((block) => block.text).join('\n\n').trim();
    const toolUses = content.filter((block, index) => block.type === 'tool_use' && index > boundary);
    const truncated = message.stop_reason === 'max_tokens';
    messages.push({ role: 'assistant', content });
    // When Claude is asked again it may repeat its introduction word for word; once is enough.
    if (text && text !== lastText) spoken += (spoken ? '\n\n' : '') + text;
    if (text) lastText = text;

    const calls = [];
    const results = [];
    let faulty = false;
    for (const block of toolUses) {
      const call = block.name === TOOL && !truncated ? readCall(block) : null;
      const problems = call ? checkCall(call, readFile) : [truncated
        ? 'The call was cut off because the reply reached its length limit. Send fewer or smaller edits.'
        : `The input did not match the tool's schema: ${JSON.stringify(block.input).slice(0, 2000)}`];
      if (problems.length) faulty = true;
      calls.push(call || { id: block.id, path: '', edits: [] });
      results.push({ block, problems });
    }

    const done = () => {
      conversation.messages = messages;
      conversation.sent = sent;
      conversation.open = calls;
      conversation.plain = plain;
      conversation.usage = usage;
      onEvent({ type: 'text', text: spoken });
      return { kind: 'answer', text: spoken, calls: calls.filter((call) => call.edits.length), truncated, unusable: toolUses.length > 0 && !calls.some((call) => call.edits.length), servedBy: boundary >= 0 ? content.find((block) => block.type === 'fallback').to.model : message.model, fellBack: boundary >= 0 };
    };
    if (!faulty || round >= 2) return done();

    // Some edits do not fit the file. Claude gets one line per problem and proposes the whole set again.
    onEvent({ type: 'phase', phase: 'fixing' });
    messages.push({
      role: 'user',
      content: results.map(({ block, problems }) => ({
        type: 'tool_result',
        tool_use_id: block.id,
        is_error: true,
        content: problems.length
          ? `Nothing was shown to the author.\n${problems.join('\n')}\nCall ${TOOL} again with the complete, corrected list of edits for this file.`
          : `These edits were fine, but nothing was shown to the author because another call in the same reply had problems. Call ${TOOL} again with the same edits.`,
      })),
    });
  }
}

/** A rough check that a key works: asks the API for its model list, which costs nothing. */
export async function testKey(value) {
  const Anthropic = await loadSdk();
  const client = new Anthropic({ apiKey: String(value).trim(), dangerouslyAllowBrowser: true, maxRetries: 1, baseURL: baseUrl() });
  try {
    await client.models.list({ limit: 1 });
  } catch (error) {
    throw toAiError(error, Anthropic);
  }
}
