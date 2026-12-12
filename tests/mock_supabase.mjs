// A local stand-in for a Supabase project, for testing without touching the real one.
//
//   node tests/mock_supabase.mjs [port]        (default 8175; needs `npm install` in build/)
//
// It runs the real supabase/schema.sql and live.sql in an in-memory Postgres (PGlite) and answers the handful of
// Supabase HTTP endpoints the app uses: sign-up / sign-in, rpc calls and Storage objects. Calls are
// made as the `authenticated` role with the caller's user id, so the SQL permission checks and the
// Storage policies are exercised for real. Everything is lost when the process stops.
//
// Extra helpers for tests:  POST /__test/reset   starts again with an empty database.

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const require = createRequire(new URL('../build/package.json', import.meta.url));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);

const PORT = Number(process.argv[2] || 8175);
const SCHEMA = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const LIVE = readFileSync(new URL('../supabase/live.sql', import.meta.url), 'utf8');
// MOCK_SKIP_LIVE=1 leaves live.sql out, to see how the editor behaves on a database that has not been updated yet.
const WITH_LIVE = !process.env.MOCK_SKIP_LIVE;

// The parts of a Supabase database that schema.sql expects to exist already.
const PRELUDE = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text unique,
    encrypted_password text,
    raw_user_meta_data jsonb,
    created_at timestamptz default now()
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant usage on schema public, auth, storage to anon, authenticated;
  grant select, insert, delete on storage.objects to authenticated;
`;

let db;
let objects;   // "bucket/name" -> Buffer
let passwords; // user id -> password
let refreshTokens; // refresh token -> user id

async function reset() {
  db = new PGlite();
  await db.exec(PRELUDE);
  await db.exec(SCHEMA);
  if (WITH_LIVE) { await db.exec(LIVE); await db.exec(LIVE); } // twice: it has to be safe to run again
  objects = new Map();
  passwords = new Map();
  refreshTokens = new Map();
}
await reset();

// ------------------------------------------------------------------ helpers

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function makeSession(user) {
  const now = Math.floor(Date.now() / 1000);
  const access = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })}.mock`;
  const refresh = randomUUID();
  refreshTokens.set(refresh, user.id);
  return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: refresh, user: publicUser(user) };
}

function publicUser(user) {
  return {
    id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email,
    email_confirmed_at: user.created_at, created_at: user.created_at, updated_at: user.created_at,
    app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: user.raw_user_meta_data || {}, identities: [],
  };
}

/** The user id inside the bearer token, or null for the anonymous key. */
function userIdOf(request) {
  const token = (request.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString()).sub || null; } catch { return null; }
}

/** Runs queries the way PostgREST does: inside a transaction, as the caller's role and user id. */
function asUser(uid, work) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || '']);
    await tx.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
    return work(tx);
  });
}

async function findUser(where, value) {
  const { rows } = await db.query(`select id, email, raw_user_meta_data, created_at from auth.users where ${where} = $1`, [value]);
  return rows[0] || null;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function send(response, status, body, headers = {}) {
  const payload = body == null ? '' : Buffer.isBuffer(body) ? body : JSON.stringify(body);
  response.writeHead(status, { 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json', ...headers });
  response.end(payload);
}

const pgArray = (items) => `{${items.map((item) => `"${String(item).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;

// ------------------------------------------------------------------ routes

async function handleAuth(request, response, url, body) {
  const path = url.pathname.replace('/auth/v1', '');
  const data = body.length ? JSON.parse(body.toString()) : {};

  if (path === '/signup' && request.method === 'POST') {
    const email = String(data.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) return send(response, 400, { code: 400, error_code: 'validation_failed', msg: 'Unable to validate email address: invalid format' });
    if (String(data.password || '').length < 6) return send(response, 422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
    if (await findUser('email', email)) return send(response, 422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
    try {
      await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2)`, [email, JSON.stringify(data.data || {})]);
    } catch (error) {
      console.log('signup rejected:', error.message);
      return send(response, 500, { code: 500, error_code: 'unexpected_failure', msg: 'Database error saving new user' });
    }
    const user = await findUser('email', email);
    passwords.set(user.id, data.password);
    return send(response, 200, makeSession(user));
  }

  if (path === '/token' && request.method === 'POST') {
    if (url.searchParams.get('grant_type') === 'refresh_token') {
      const uid = refreshTokens.get(data.refresh_token);
      const user = uid && await findUser('id', uid);
      if (!user) return send(response, 400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
      return send(response, 200, makeSession(user));
    }
    const user = await findUser('email', String(data.email || '').trim().toLowerCase());
    if (!user || passwords.get(user.id) !== data.password) return send(response, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    return send(response, 200, makeSession(user));
  }

  const uid = userIdOf(request);
  const user = uid && await findUser('id', uid);
  if (path === '/logout') return send(response, 204, null);
  if (!user) return send(response, 401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' });
  if (path === '/user' && request.method === 'GET') return send(response, 200, publicUser(user));
  if (path === '/user' && request.method === 'PUT') {
    if (data.password) {
      if (String(data.password).length < 6) return send(response, 422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
      passwords.set(user.id, data.password);
    }
    return send(response, 200, publicUser(user));
  }
  return send(response, 404, { msg: 'not found' });
}

async function handleRpc(request, response, url, body) {
  const name = url.pathname.split('/').pop();
  if (!/^tex_[a-z_]+$/.test(name)) return send(response, 404, { code: 'PGRST202', message: 'function not found' });
  const args = body.length ? JSON.parse(body.toString()) : {};
  const { rows: signature } = await db.query(
    `select unnest(p.proargnames) as name, unnest(p.proargtypes::regtype[])::text as type
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name]);
  const types = Object.fromEntries(signature.map((row) => [row.name, row.type]));
  const names = Object.keys(args);
  const values = names.map((key) => {
    const value = args[key];
    if (value == null) return null;
    if (types[key] === 'jsonb') return JSON.stringify(value);
    if (Array.isArray(value)) return pgArray(value);
    return String(value);
  });
  const call = `select public.${name}(${names.map((key, index) => `${key} => $${index + 1}`).join(', ')}) as result`;
  try {
    const result = await asUser(userIdOf(request), (tx) => tx.query(call, values));
    const value = result.rows[0].result;
    return send(response, 200, typeof value === 'bigint' ? Number(value) : value ?? null);
  } catch (error) {
    const status = error.code === '42501' ? 403 : 400;
    return send(response, status, { code: error.code || 'P0001', message: error.message, details: null, hint: null });
  }
}

async function handleStorage(request, response, url, body) {
  const uid = userIdOf(request);
  const path = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''));
  const storageError = (status, error, message) => send(response, 400, { statusCode: String(status), error, message });

  if (path.startsWith('list/') && request.method === 'POST') {
    const bucket = path.slice(5);
    const { prefix = '' } = JSON.parse(body.toString() || '{}');
    const folder = prefix.replace(/\/?$/, '/');
    const { rows } = await asUser(uid, (tx) => tx.query(`select name, id from storage.objects where bucket_id = $1 and name like $2`, [bucket, `${folder}%`]));
    return send(response, 200, rows.map((row) => ({ name: row.name.slice(folder.length), id: row.id })));
  }

  const [bucket, ...rest] = path.split('/');
  const name = rest.join('/');

  if (request.method === 'POST') {
    try {
      await asUser(uid, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, name]));
    } catch (error) {
      if (error.code === '23505') return storageError(409, 'Duplicate', 'The resource already exists');
      return storageError(403, 'Unauthorized', 'new row violates row-level security policy');
    }
    objects.set(`${bucket}/${name}`, body);
    return send(response, 200, { Key: `${bucket}/${name}`, Id: randomUUID() });
  }

  if (request.method === 'GET') {
    const key = path.replace(/^authenticated\//, '');
    const [getBucket, ...getRest] = key.split('/');
    const { rows } = await asUser(uid, (tx) => tx.query(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [getBucket, getRest.join('/')]));
    if (!rows.length || !objects.has(key)) return storageError(404, 'not_found', 'Object not found');
    return send(response, 200, objects.get(key));
  }

  if (request.method === 'DELETE') {
    const { prefixes = [] } = JSON.parse(body.toString() || '{}');
    const { rows } = await asUser(uid, (tx) => tx.query(`delete from storage.objects where bucket_id = $1 and name = any($2::text[]) returning name`, [bucket, pgArray(prefixes)]));
    for (const row of rows) objects.delete(`${bucket}/${row.name}`);
    return send(response, 200, rows.map((row) => ({ name: row.name })));
  }
  return send(response, 404, { message: 'not found' });
}

// One request at a time: PGlite is a single connection.
let queue = Promise.resolve();

http.createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] || '*');
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }

  queue = queue.then(async () => {
    const url = new URL(request.url, `http://localhost:${PORT}`);
    const body = await readBody(request);
    try {
      if (url.pathname === '/__test/reset') { await reset(); return send(response, 200, { ok: true }); }
      if (url.pathname.startsWith('/auth/v1/')) return await handleAuth(request, response, url, body);
      if (url.pathname.startsWith('/rest/v1/rpc/')) return await handleRpc(request, response, url, body);
      if (url.pathname.startsWith('/storage/v1/object/')) return await handleStorage(request, response, url, body);
      return send(response, 404, { message: 'not found' });
    } catch (error) {
      console.error(error);
      return send(response, 500, { message: String(error && error.message || error) });
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Mock Supabase on http://localhost:${PORT}`));
