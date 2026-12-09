/**
 * Listing, re-roling and removing dashboard accounts.
 *
 * The agent could create accounts and change a password, but never remove an account or change its
 * role, so a leaver stayed an admin for good. These boot a real agent in its own process.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startAgent, type RunningAgent } from './helpers/agentProcess';

const PORT = 46583;
const PASSWORD = 'correct horse battery staple';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

let agent: RunningAgent;
const asToken = () => ({ Authorization: `Bearer ${agent.token}` });

async function create(username: string, role: string): Promise<string> {
  const res = await fetch(`${agent.base}/api/v1/auth/accounts`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, ...asToken() },
    body: JSON.stringify({ username, password: PASSWORD, role }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { user: { id: string } }).user.id;
}

async function signIn(username: string): Promise<string> {
  const res = await fetch(`${agent.base}/api/v1/auth/login`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

const withToken = (method: string, path: string, body?: unknown) =>
  fetch(`${agent.base}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : JSON_HEADERS), ...asToken() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const withCookie = (cookie: string, method: string, path: string, body?: unknown) =>
  fetch(`${agent.base}${path}`, {
    method,
    headers: { Cookie: cookie, ...(body === undefined ? {} : JSON_HEADERS) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

let ownerId = '';
let adminId = '';
let viewerId = '';

beforeAll(async () => {
  agent = await startAgent({ port: PORT });
  ownerId = await create('boss', 'owner');
  adminId = await create('ops', 'admin');
  viewerId = await create('watcher', 'viewer');
}, 60000);

afterAll(async () => {
  await agent?.stop();
});

describe('account management', () => {
  it('lists accounts without any password hash', async () => {
    const res = await withToken('GET', '/api/v1/auth/accounts');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { users: Array<Record<string, unknown>> };
    expect(body.users.map((u) => u.username).sort()).toEqual(['boss', 'ops', 'watcher']);
    expect(JSON.stringify(body)).not.toContain('passwordHash');
  });

  it('refuses anonymous callers and viewers', async () => {
    expect((await fetch(`${agent.base}/api/v1/auth/accounts`)).status).toBe(401);
    const viewer = await signIn('watcher');
    expect((await withCookie(viewer, 'GET', '/api/v1/auth/accounts')).status).toBe(403);
    expect((await withCookie(viewer, 'DELETE', `/api/v1/auth/accounts/${adminId}`)).status).toBe(403);
    expect((await withCookie(viewer, 'PATCH', `/api/v1/auth/accounts/${adminId}`, { role: 'viewer' })).status).toBe(403);
  });

  it('rejects a role that does not exist and an unknown account', async () => {
    expect((await withToken('PATCH', `/api/v1/auth/accounts/${adminId}`, { role: 'god' })).status).toBe(400);
    expect((await withToken('DELETE', '/api/v1/auth/accounts/00000000-0000-0000-0000-000000000000')).status).toBe(404);
  });

  it('will not remove or demote the last owner, nor let you remove yourself', async () => {
    expect((await withToken('DELETE', `/api/v1/auth/accounts/${ownerId}`)).status).toBe(409);
    expect((await withToken('PATCH', `/api/v1/auth/accounts/${ownerId}`, { role: 'admin' })).status).toBe(409);
    const admin = await signIn('ops');
    expect((await withCookie(admin, 'DELETE', `/api/v1/auth/accounts/${adminId}`)).status).toBe(409);
  });

  it('changes a role and signs that account out at once', async () => {
    const viewer = await signIn('watcher');
    expect((await withCookie(viewer, 'GET', '/api/v1/auth/me')).status).toBe(200);
    expect((await withToken('PATCH', `/api/v1/auth/accounts/${viewerId}`, { role: 'developer' })).status).toBe(200);
    expect((await withCookie(viewer, 'GET', '/api/v1/auth/me')).status).toBe(401);
    const list = (await (await withToken('GET', '/api/v1/auth/accounts')).json()) as { users: Array<{ username: string; role: string }> };
    expect(list.users.find((u) => u.username === 'watcher')?.role).toBe('developer');
  });

  it('removes an account: its session ends and it cannot sign in again', async () => {
    const admin = await signIn('ops');
    expect((await withToken('DELETE', `/api/v1/auth/accounts/${adminId}`)).status).toBe(200);
    expect((await withCookie(admin, 'GET', '/api/v1/auth/me')).status).toBe(401);
    const again = await fetch(`${agent.base}/api/v1/auth/login`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ username: 'ops', password: PASSWORD }),
    });
    expect(again.status).toBe(401);
  });

  it('lets an admin session manage other accounts', async () => {
    const helperId = await create('helper', 'admin');
    const helper = await signIn('helper');
    expect((await withCookie(helper, 'GET', '/api/v1/auth/accounts')).status).toBe(200);
    expect((await withToken('DELETE', `/api/v1/auth/accounts/${helperId}`)).status).toBe(200);
  });
});
