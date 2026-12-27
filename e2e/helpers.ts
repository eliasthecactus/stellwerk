import { createHash, createHmac } from 'node:crypto';
import type { APIRequestContext, Locator, Page } from '@playwright/test';

/**
 * The administrator of the test server. Its password is made for each run by `playwright.config.ts` and handed on in
 * the environment: nothing that opens an installation is written down in the repository.
 */
export const ADMIN = {
  email: 'admin@e2e.example',
  get password() {
    const made = process.env.E2E_ADMIN_PASSWORD;
    if (!made) throw new Error('E2E_ADMIN_PASSWORD is not set: start the tests with Playwright, not on their own');
    return made;
  },
};

/**
 * The key of the test server, which signs the personal links it mails. `e2e/server.mjs` makes the same key from the
 * same password, so it is new with each run as well and stands nowhere.
 */
export const serverKey = (password: string) => createHash('sha256').update(`e2e key ${password}`).digest('hex');

/**
 * The token of a personal link the server only ever sends by mail, for example `acknowledgement:<recipient id>` for
 * the page `/a/<token>`. The tests send no mail, so they work the link out the way the server does.
 */
export const personalToken = (what: string) =>
  createHmac('sha256', serverKey(ADMIN.password)).update(what).digest('hex');

/** Where the sessions of the two test users are kept between the set-up and the tests. */
export const SESSION = { admin: 'e2e/.auth/admin.json', second: 'e2e/.auth/second.json' };

/** The second person: a four-eyes approval needs somebody other than the author. Made by the set-up. */
export const SECOND = { name: 'Petra Approver', email: 'petra@e2e.example' };

// The server refuses a request that changes something without this header: a plain form on another site cannot send it.
const HEADERS = { 'X-Requested-With': 'stellwerk' };

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** Calls the API with the session of `request`, the way the web app does, and returns the parsed answer. */
export async function api<T = unknown>(
  request: APIRequestContext,
  method: Method,
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await request.fetch(path, { method, headers: HEADERS, data });
  if (!res.ok()) throw new Error(`${method} ${path} answered ${res.status()}: ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** Signs in through the API. The session cookie stays in `request`. */
export async function signIn(request: APIRequestContext, email: string, password: string) {
  await api(request, 'POST', '/api/auth/login', { email, password });
}

/** A title no other test and no other run of the same test uses. */
export const unique = (what: string) =>
  `${what} ${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

type Created = { id: string; ref: string; title: string };

/** Makes a record through the API: what a test needs to exist before it starts, and no other test touches. */
export function createRecord(
  request: APIRequestContext,
  module: string,
  title: string,
  data: Record<string, unknown> = {},
  more: Record<string, unknown> = {},
): Promise<Created> {
  return api<Created>(request, 'POST', `/api/records/${module}`, { title, data, ...more });
}

/** The row of a form with this caption: its fields, buttons and hint. */
export const row = (scope: Page | Locator, caption: string | RegExp) =>
  scope.locator('label').filter({ hasText: caption });
