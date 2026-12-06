/**
 * Dashboard roles are enforced, and a signed-in session cannot be driven from another web page.
 *
 * These boot a real agent in its own process (see helpers/agentProcess.ts). Before roles were
 * enforced, a "viewer" account could sign in and run `id -un` as root through /terminal/exec.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { startAgent, type RunningAgent } from './helpers/agentProcess';

const PORT = 46581;
const PASSWORD = 'correct horse battery staple';
const ROLES = ['viewer', 'developer', 'devops', 'admin', 'owner'] as const;
type Role = (typeof ROLES)[number];

let agent: RunningAgent;
const cookies = new Map<Role, string>();

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const asToken = () => ({ Authorization: `Bearer ${agent.token}` });

async function createAccount(role: Role): Promise<void> {
  const res = await fetch(`${agent.base}/api/v1/auth/accounts`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, ...asToken() },
    body: JSON.stringify({ username: `u-${role}`, password: PASSWORD, role }),
  });
  expect(res.status, `create ${role}`).toBe(201);
}

async function signIn(role: Role): Promise<string> {
  const res = await fetch(`${agent.base}/api/v1/auth/login`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ username: `u-${role}`, password: PASSWORD }),
  });
  expect(res.status, `sign in ${role}`).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

const call = (role: Role, method: string, urlPath: string, body?: unknown, extra: Record<string, string> = {}) =>
  fetch(`${agent.base}${urlPath}`, {
    method,
    headers: { Cookie: cookies.get(role) ?? '', ...(method === 'GET' ? {} : JSON_HEADERS), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeAll(async () => {
  agent = await startAgent({ port: PORT });
  for (const role of ROLES) await createAccount(role);
  for (const role of ROLES) cookies.set(role, await signIn(role));
}, 60000);

afterAll(async () => {
  await agent?.stop();
});

describe('roles', () => {
  // The spec, written out: who may do what. Requests are shaped to fail validation (a bad package
  // name, a bad service name) where doing the real thing would change the machine running the test,
  // so a role that is ALLOWED sees 400 or similar, and one that is not sees 403.
  const everyone: Role[] = [...ROLES];
  const cases: Array<{ name: string; method: string; path: () => string; body?: unknown | (() => unknown); allow: Role[] }> = [
    { name: 'read telemetry', method: 'GET', path: () => '/api/v1/system/telemetry', allow: everyone },
    { name: 'list services', method: 'GET', path: () => '/api/v1/system/services', allow: everyone },
    { name: 'list files', method: 'GET', path: () => `/api/v1/files?path=${encodeURIComponent(agent.root)}`, allow: ['developer', 'devops', 'admin', 'owner'] },
    { name: 'read a file', method: 'GET', path: () => `/api/v1/files/read?path=${encodeURIComponent(path.join(agent.root, 'sample.txt'))}`, allow: ['developer', 'devops', 'admin', 'owner'] },
    { name: 'control a container', method: 'POST', path: () => '/api/v1/docker/containers/action', body: { id: '!bad', action: 'start' }, allow: ['developer', 'devops', 'admin', 'owner'] },
    { name: 'write a file', method: 'POST', path: () => '/api/v1/files/write', body: () => ({ path: path.join(agent.root, 'written.txt'), content: 'x' }), allow: ['devops', 'admin', 'owner'] },
    { name: 'delete a file', method: 'POST', path: () => '/api/v1/files/delete', body: () => ({ path: path.join(agent.root, 'nothing-here') }), allow: ['devops', 'admin', 'owner'] },
    { name: 'install a package', method: 'POST', path: () => '/api/v1/system/packages/install', body: { packageName: '!!bad' }, allow: ['devops', 'admin', 'owner'] },
    { name: 'restart a service', method: 'POST', path: () => '/api/v1/system/services/action', body: { name: '!!bad', action: 'restart' }, allow: ['devops', 'admin', 'owner'] },
    { name: 'delete a backup', method: 'POST', path: () => '/api/v1/backups/delete', body: { name: '../bad' }, allow: ['devops', 'admin', 'owner'] },
    { name: 'list host users', method: 'GET', path: () => '/api/v1/users', allow: ['devops', 'admin', 'owner'] },
    { name: 'read the audit log', method: 'GET', path: () => '/api/v1/security/audit-logs', allow: ['devops', 'admin', 'owner'] },
    { name: 'list ssh keys', method: 'GET', path: () => '/api/v1/security/ssh-keys', allow: ['devops', 'admin', 'owner'] },
    { name: 'read the firewall', method: 'GET', path: () => '/api/v1/security/firewall', allow: ['devops', 'admin', 'owner'] },
    { name: 'run a command', method: 'POST', path: () => '/api/v1/terminal/exec', body: { command: 'echo role-test' }, allow: ['admin', 'owner'] },
    { name: 'list secrets', method: 'GET', path: () => '/api/v1/security/secrets', allow: ['admin', 'owner'] },
    { name: 'reveal a secret', method: 'POST', path: () => '/api/v1/security/secrets/reveal', body: { name: 'nope' }, allow: ['admin', 'owner'] },
    // A route nobody classified is admin-only, so a new endpoint is safe until someone decides.
    { name: 'an unclassified route', method: 'GET', path: () => '/api/v1/nodes/batch-exec', allow: ['admin', 'owner'] },
  ];

  for (const c of cases) {
    for (const role of ROLES) {
      const allowed = c.allow.includes(role);
      it(`${role} ${allowed ? 'can' : 'cannot'} ${c.name}`, async () => {
        const body = typeof c.body === 'function' ? (c.body as () => unknown)() : c.body;
        const res = await call(role, c.method, c.path(), body);
        if (allowed) {
          // Past the permission check: whatever the endpoint then says (200, 400, 404), not a refusal.
          expect([401, 403, 415], `${role} was refused ${c.name} with ${res.status}`).not.toContain(res.status);
        } else {
          expect(res.status).toBe(403);
          const body = await res.json();
          expect(body.error).toContain(`Your role (${role}) cannot do this`);
          expect(typeof body.permission).toBe('string');
        }
      });
    }
  }

  it('a deployment pull needs the operate permission, since a git hook in the checkout runs as the agent', async () => {
    const body = () => ({ path: path.join(agent.root, 'nope') });
    for (const role of ['viewer', 'developer'] as const) {
      const res = await call(role, 'POST', '/api/v1/deployments/pull', body());
      expect(res.status, role).toBe(403);
      expect((await res.json()).permission, role).toBe('operate');
    }
    // devops gets past the role check (the route itself may still say 4xx for a path that is no checkout).
    const res = await call('devops', 'POST', '/api/v1/deployments/pull', body());
    expect((await res.json()).permission).toBeUndefined();
  });

  it('a viewer who tries to run a command runs nothing', async () => {
    // The reported exploit: a viewer session reached /terminal/exec and `id -un` answered "root".
    const marker = path.join(agent.root, 'pwned');
    const res = await call('viewer', 'POST', '/api/v1/terminal/exec', { command: `touch "${marker}"; id -un` });
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toMatch(/root|output/);
    await expect(fs.stat(marker)).rejects.toThrow();
  });

  it('the agent token is not a role and still does everything', async () => {
    const res = await fetch(`${agent.base}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, ...asToken() },
      body: JSON.stringify({ command: 'echo token-still-works' }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).output).toContain('token-still-works');
  });

  it('an account whose role the agent does not know has no permissions at all', async () => {
    // Hand-edited or corrupted store: a role string outside the list must fail closed, not open.
    const db = JSON.parse(await fs.readFile(agent.usersDb, 'utf-8'));
    const viewer = db.users.find((u: { username: string }) => u.username === 'u-viewer');
    viewer.role = 'superuser';
    await fs.writeFile(agent.usersDb, JSON.stringify(db), 'utf-8');
    const cookie = await (async () => {
      const res = await fetch(`${agent.base}/api/v1/auth/login`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ username: 'u-viewer', password: PASSWORD }),
      });
      return (res.headers.get('set-cookie') ?? '').split(';')[0];
    })();
    const res = await fetch(`${agent.base}/api/v1/system/telemetry`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(403);
  });
});

describe('a session cannot be driven by another web page', () => {
  it('refuses a state-changing request on a cookie that is not JSON (the text/plain trick)', async () => {
    // A page can send text/plain cross-origin with no preflight. Parsed as JSON regardless, that ran
    // commands with the operator's cookie.
    const res = await fetch(`${agent.base}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { Cookie: cookies.get('admin')!, 'Content-Type': 'text/plain' },
      body: JSON.stringify({ command: 'echo should-not-run' }),
    });
    expect(res.status).toBe(415);
  });

  it('refuses a form-encoded or content-type-less POST on a cookie, even with no body', async () => {
    for (const headers of [{ 'Content-Type': 'application/x-www-form-urlencoded' }, {}] as Array<Record<string, string>>) {
      const res = await fetch(`${agent.base}/api/v1/backups/delete`, {
        method: 'POST',
        headers: { Cookie: cookies.get('admin')!, ...headers },
      });
      expect(res.status).toBe(415);
    }
  });

  it('refuses a JSON body that is not labelled JSON, token or not', async () => {
    const res = await fetch(`${agent.base}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...asToken(), 'Content-Type': 'text/plain' },
      body: JSON.stringify({ command: 'echo nope' }),
    });
    expect(res.status).toBe(415);
  });

  it('still accepts a token request with no body and no Content-Type (the CLI and SDKs do this)', async () => {
    const res = await fetch(`${agent.base}/api/v1/backups/delete`, { method: 'POST', headers: asToken() });
    expect([401, 403, 415]).not.toContain(res.status);
  });

  it('accepts JSON with a charset parameter', async () => {
    const res = await fetch(`${agent.base}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...asToken(), 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ command: 'echo charset-ok' }),
    });
    expect(res.status).toBe(200);
  });

  // Node's fetch will not let a test choose the Host header, so these use the raw client.
  function raw(headers: Record<string, string>, body: unknown): Promise<number> {
    return new Promise((resolve, reject) => {
      const data = JSON.stringify(body);
      const req = http.request(
        { host: '127.0.0.1', port: PORT, path: '/api/v1/terminal/exec', method: 'POST', headers: { ...JSON_HEADERS, ...asToken(), 'Content-Length': Buffer.byteLength(data), ...headers } },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  }
  const echo = { command: 'echo origin-test' };

  it('refuses another port of the same hostname', async () => {
    // SameSite treats ports as one site and sends the cookie; origins treat them as different.
    expect(await raw({ Host: '127.0.0.1:3000', Origin: 'http://127.0.0.1:9999' }, echo)).toBe(403);
  });

  it('accepts the same host and port', async () => {
    expect(await raw({ Host: '127.0.0.1:3000', Origin: 'http://127.0.0.1:3000' }, echo)).toBe(200);
  });

  it('still tolerates a proxy that dropped the port from Host (compares hostnames only then)', async () => {
    expect(await raw({ Host: '127.0.0.1', Origin: 'http://127.0.0.1:8443' }, echo)).toBe(200);
  });

  it('refuses a different host however the port lines up', async () => {
    expect(await raw({ Host: '127.0.0.1:3000', Origin: 'http://evil.example:3000' }, echo)).toBe(403);
  });
});
