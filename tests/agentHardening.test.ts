/**
 * The smaller agent findings: the lockout can't be dodged by rotating X-Forwarded-For, the token is
 * not repeated in the service log, concurrent password changes don't lose accounts, and the Windows
 * path list holds real paths. Each starts its own agent, so burning through the lockout here cannot
 * affect any other test.
 */

import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startAgent, type RunningAgent } from './helpers/agentProcess';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_SOURCE = await fs.readFile(path.resolve(here, '../agent/server.js'), 'utf-8');

const started: RunningAgent[] = [];
const start = async (...args: Parameters<typeof startAgent>) => {
  const a = await startAgent(...args);
  started.push(a);
  return a;
};
afterAll(async () => {
  for (const a of started) await a.stop();
});

const BAD = { Authorization: 'Bearer wrong-token-aaaaaaaaaaaaaaaa' };

describe('the failed-auth lockout and X-Forwarded-For', () => {
  it('stops a loop that rotates the header: the table is capped, so rotation runs out', async () => {
    // The reported bypass: twelve wrong passwords from loopback, each with a different
    // X-Forwarded-For, were all 401 and never 429. A forged value costs the attacker nothing, so the
    // agent only tracks so many distinct claimed addresses, then files new ones under the peer.
    const agent = await start({ port: 46582 });
    let first429 = -1;
    for (let i = 0; i < 90; i++) {
      const res = await fetch(`${agent.base}/api/v1/system/telemetry`, {
        headers: { ...BAD, 'X-Forwarded-For': `198.51.100.${i}` },
      });
      if (res.status === 429) {
        first429 = i;
        break;
      }
    }
    expect(first429, 'rotating X-Forwarded-For must not be able to guess forever').toBeGreaterThan(0);
    expect(first429).toBeLessThan(80);
  });

  it('with AGENT_TRUST_PROXY=0 the header is ignored and ten failures lock the client out', async () => {
    const agent = await start({ port: 46583, env: { AGENT_TRUST_PROXY: '0' } });
    const statuses: number[] = [];
    for (let i = 0; i < 13; i++) {
      const res = await fetch(`${agent.base}/api/v1/system/telemetry`, {
        headers: { ...BAD, 'X-Forwarded-For': `203.0.113.${i}` },
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[statuses.length - 1]).toBe(429);
  });

  it('by default still keeps one noisy client from locking out another (the bundled nginx case)', async () => {
    const agent = await start({ port: 46584 });
    for (let i = 0; i < 12; i++) {
      await fetch(`${agent.base}/api/v1/system/telemetry`, { headers: { ...BAD, 'X-Forwarded-For': '203.0.113.10' } });
    }
    const offender = await fetch(`${agent.base}/api/v1/system/telemetry`, { headers: { ...BAD, 'X-Forwarded-For': '203.0.113.10' } });
    expect(offender.status).toBe(429);
    const bystander = await fetch(`${agent.base}/api/v1/system/telemetry`, {
      headers: { Authorization: `Bearer ${agent.token}`, 'X-Forwarded-For': '203.0.113.99' },
    });
    expect(bystander.status).toBe(200);
  });
});

describe('the agent token in the service log', () => {
  const TOKEN_RE = /[0-9a-f]{64}/;

  it('is shown once, when it is first generated, and never again on a restart', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-token-log-'));
    const running: RunningAgent[] = [];
    try {
      const first = await startAgent({ port: 46585, token: null, dir });
      running.push(first);
      const firstLog = first.logs();
      expect(firstLog).toMatch(TOKEN_RE);
      expect(firstLog).toContain('shown once');
      const generated = firstLog.match(TOKEN_RE)![0];
      await first.stop();

      // The same token file, a fresh process: the log names the file, not the secret.
      const second = await startAgent({ port: 46585, token: null, dir });
      running.push(second);
      const secondLog = second.logs();
      expect(secondLog).not.toMatch(TOKEN_RE);
      expect(secondLog).not.toContain(generated);
      expect(secondLog).toContain(path.join(dir, 'token'));
      // ...and the persisted token still works.
      const ok = await fetch(`${second.base}/api/v1/agent/info`, { headers: { Authorization: `Bearer ${generated}` } });
      expect(ok.status).toBe(200);
      await second.stop();
    } finally {
      for (const a of running) await a.stop().catch(() => {});
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('never prints a token that was supplied through the environment', async () => {
    const agent = await start({ port: 46586, token: 'supplied-token-0123456789abcdef0123456789' });
    expect(agent.logs()).not.toContain('supplied-token');
    expect(agent.logs()).toContain('from the environment');
  });
});

describe('the file reader and the agent token', () => {
  it('never serves the token file, even inside a file root with the sensitive-file override on', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-token-read-'));
    const tokenFile = path.join(dir, 'files', 'bootstrap.txt');
    try {
      await fs.mkdir(path.dirname(tokenFile), { recursive: true });
      const agent = await start({
        port: 46590,
        token: null,
        dir,
        env: { AGENT_TOKEN_FILE: tokenFile, AGENT_ALLOW_SENSITIVE_FILES: '1' },
      });
      const token = (await fs.readFile(tokenFile, 'utf-8')).trim();
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      const res = await fetch(`${agent.base}/api/v1/files/read?path=${encodeURIComponent(tokenFile)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain(token);
      // An ordinary file in the same root is still readable.
      const ok = await fetch(`${agent.base}/api/v1/files/read?path=${encodeURIComponent(path.join(dir, 'files', 'sample.txt'))}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(ok.status).toBe(200);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('never serves an agent.env, even with the sensitive-file override on', async () => {
    const agent = await start({ port: 46591, env: { AGENT_ALLOW_SENSITIVE_FILES: '1' } });
    const envFile = path.join(agent.root, 'agent.env');
    await fs.writeFile(envFile, 'AGENT_TOKEN=secret-value', 'utf-8');
    const res = await fetch(`${agent.base}/api/v1/files/read?path=${encodeURIComponent(envFile)}`, {
      headers: { Authorization: `Bearer ${agent.token}` },
    });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('secret-value');
  });

  it('refuses a process environment under /proc by path', () => {
    expect(SERVER_SOURCE).toContain('const PROC_SECRET = ');
    expect(SERVER_SOURCE).toContain('(environ|cmdline');
  });
});

describe('the account store under concurrent writes', () => {
  it('a password change overlapping account creation drops neither', async () => {
    const agent = await start({ port: 46587 });
    const json = { 'Content-Type': 'application/json' };
    const create = (username: string, password: string) =>
      fetch(`${agent.base}/api/v1/auth/accounts`, {
        method: 'POST',
        headers: { ...json, Authorization: `Bearer ${agent.token}` },
        body: JSON.stringify({ username, password }),
      });
    expect((await create('changer', 'old password long enough')).status).toBe(201);
    const login = await fetch(`${agent.base}/api/v1/auth/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'changer', password: 'old password long enough' }),
    });
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];

    const names = ['acct-1', 'acct-2', 'acct-3', 'acct-4'];
    const [change, ...created] = await Promise.all([
      fetch(`${agent.base}/api/v1/auth/password`, {
        method: 'POST',
        headers: { ...json, Cookie: cookie },
        body: JSON.stringify({ currentPassword: 'old password long enough', newPassword: 'brand new password long' }),
      }),
      ...names.map((n) => create(n, 'some other long password')),
    ]);
    expect(change.status).toBe(200);
    expect(created.map((r) => r.status)).toEqual([201, 201, 201, 201]);

    const signIn = async (username: string, password: string) =>
      (
        await fetch(`${agent.base}/api/v1/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ username, password }) })
      ).status;
    expect(await signIn('changer', 'brand new password long')).toBe(200); // the change stuck
    expect(await signIn('changer', 'old password long enough')).toBe(401);
    for (const n of names) expect(await signIn(n, 'some other long password'), n).toBe(200); // none dropped
  });
});

describe('the Windows system path list', () => {
  it('holds real paths: every backslash is escaped in the source', () => {
    // 'C:\Windows' in JavaScript is the string "C:Windows" (\W is just W), which resolves relative to the
    // working directory, so the console never warned before an edit under Program Files.
    const line = SERVER_SOURCE.split('\n').find((l) => l.includes('Program Files (x86)') && l.includes('SystemRoot'));
    expect(line).toBeTruthy();
    expect(line).toContain("'C:\\\\Windows'");
    expect(line).toContain("'C:\\\\Program Files'");
    expect(line).toContain("'C:\\\\Program Files (x86)'");
  });
});
