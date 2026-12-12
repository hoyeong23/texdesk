// Invite links: a link that carries a repository-scoped GitHub token, so co-authors need no account.
//
// The token travels in the URL fragment (after "#"), which browsers never send to any server.
// Optionally it is encrypted with a password (PBKDF2 + AES-GCM), so link and password are both needed.

import { readSetting, writeSetting } from './util.js';

const INVITES_KEY = 'texdesk.invites';
const GUEST_KEY = 'texdesk.guestName';
const ENCRYPTED_PREFIX = 'enc.';
const PBKDF2_ROUNDS = 250000;

const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: PBKDF2_ROUNDS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** The value that goes after "?invite=": the token itself, or "enc.<data>" when a password is set. */
export async function encodeInvite(token, password) {
  if (!password) return token;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(password, salt), new TextEncoder().encode(token)));
  const packed = new Uint8Array(salt.length + iv.length + cipher.length);
  packed.set(salt, 0);
  packed.set(iv, salt.length);
  packed.set(cipher, salt.length + iv.length);
  return ENCRYPTED_PREFIX + toBase64Url(packed);
}

export const inviteNeedsPassword = (value) => value.startsWith(ENCRYPTED_PREFIX);

/** Resolves to the token, or throws when the password is wrong or the link is damaged. */
export async function decodeInvite(value, password) {
  if (!inviteNeedsPassword(value)) return value;
  const packed = fromBase64Url(value.slice(ENCRYPTED_PREFIX.length));
  const salt = packed.slice(0, 16);
  const iv = packed.slice(16, 28);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await deriveKey(password, salt), packed.slice(28));
  return new TextDecoder().decode(plain);
}

export function inviteUrl(owner, repo, branch, value) {
  return `${location.origin}${location.pathname}#/${owner}/${repo}${branch ? `/${branch}` : ''}?invite=${encodeURIComponent(value)}`;
}

const keyOf = (owner, repo) => `${owner}/${repo}`.toLowerCase();

/** Invites this browser has accepted: {"owner/repo": {owner, repo, branch, token}}. */
export const listInvites = () => Object.values(readSetting(INVITES_KEY, {}));
export const getInvite = (owner, repo) => readSetting(INVITES_KEY, {})[keyOf(owner, repo)] || null;

export function storeInvite(owner, repo, branch, token) {
  const invites = readSetting(INVITES_KEY, {});
  invites[keyOf(owner, repo)] = { owner, repo, branch: branch || null, token };
  writeSetting(INVITES_KEY, invites);
}

export function removeInvite(owner, repo) {
  const invites = readSetting(INVITES_KEY, {});
  delete invites[keyOf(owner, repo)];
  writeSetting(INVITES_KEY, Object.keys(invites).length ? invites : undefined);
}

export const getGuestName = () => readSetting(GUEST_KEY, null);
export const setGuestName = (name) => writeSetting(GUEST_KEY, name);

/** Commit author for someone editing through an invite link, so the history shows who made each change. */
export function guestAuthor(name) {
  return { name, email: 'guest@texdesk.invalid' };
}

/** Classic tokens reach every repository of their owner, so they must never be put in a link. */
export const isClassicToken = (token) => /^gh[opusr]_/.test(token);
