import { describe, expect, it, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { VpsguiClient, VpsguiError } from '../sdk/node/src/client';

/**
 * `vpsgui create <username> [password]` exists twice, once in each published package, and only one
 * of them wins on PATH. These tests pin the parts an operator can see so the two cannot drift, and
 * check what the SDK sends. The agent end of it (the endpoint itself) is in agentServer.test.ts, and
 * the Python half in sdk/python/tests/test_create.py.
 */

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8').replace(/\r\n/g, '\n');

const NODE_CLI = read('sdk/node/src/cli.ts');
const PY_CLI = read('sdk/python/vpsgui/cli.py');

const NOTE = 'A password on the command line stays in shell history. Leave it off to be asked instead.';
// Each source wraps the sentence across string literals in its own place, so check the pieces.
const HTTP_WARNING = ['is plain HTTP, so this password crosses the network', 'unencrypted', 'Prefer https, or an SSH tunnel.'];
const ROLES = ['owner', 'admin', 'devops', 'developer', 'viewer'];

describe('vpsgui create: both CLIs behave the same', () => {
  it('is wired up in each CLI with the same name and the optional password', () => {
    expect(NODE_CLI).toMatch(/case 'create':\s+return cmdCreate\(args\)/);
    expect(PY_CLI).toMatch(/add\("create",[^\n]*cmd_create\)/);
    expect(PY_CLI).toMatch(/create\.add_argument\("password", nargs="\?"/);
    expect(PY_CLI).toMatch(/create\.add_argument\("username", nargs="\?"/);
  });

  it('warns about a password on the command line, in the same words', () => {
    expect(NODE_CLI).toContain(NOTE);
    expect(PY_CLI).toContain(NOTE);
  });

  it('warns before sending a password over plain HTTP to another machine, in the same words', () => {
    for (const half of HTTP_WARNING) {
      expect(NODE_CLI).toContain(half);
      expect(PY_CLI).toContain(half);
    }
    // Loopback is exempt: nothing crosses a network.
    for (const src of [NODE_CLI, PY_CLI]) {
      expect(src).toContain('127.0.0.1');
      expect(src).toContain('localhost');
    }
  });

  it('asks for the password twice when it is typed, and never echoes it', () => {
    expect(NODE_CLI).toContain("promptSecret('Password: ')");
    expect(NODE_CLI).toContain("promptSecret('Repeat password: ')");
    expect(PY_CLI).toContain('getpass.getpass("Password: ")');
    expect(PY_CLI).toContain('getpass.getpass("Repeat password: ")');
    expect(NODE_CLI).toContain('The two passwords do not match.');
    expect(PY_CLI).toContain('The two passwords do not match.');
  });

  it('offers the same roles and the same --role flag', () => {
    for (const role of ROLES) {
      expect(NODE_CLI).toContain(`'${role}'`);
      expect(PY_CLI).toContain(`"${role}"`);
    }
    expect(NODE_CLI).toContain("flagString(args, 'role')");
    expect(PY_CLI).toContain('"--role"');
  });

  it('prints the same success line', () => {
    expect(NODE_CLI).toContain('account ${bold(account.username)}');
    expect(PY_CLI).toContain("account {bold(account['username'])}");
  });

  it('keeps the two CLIs on one version', () => {
    const node = /const VERSION = '([\d.]+)'/.exec(NODE_CLI)?.[1];
    const py = /^VERSION = "([\d.]+)"/m.exec(PY_CLI)?.[1];
    expect(node).toBeTruthy();
    expect(py).toBe(node);
    expect(JSON.parse(read('sdk/node/package.json')).version).toBe(node);
    expect(read('sdk/python/pyproject.toml')).toMatch(new RegExp(`^version = "${node}"`, 'm'));
  });
});

describe('SDK accounts.create', () => {
  afterEach(() => vi.unstubAllGlobals());

  const client = () => new VpsguiClient({ baseUrl: 'http://127.0.0.1:46509/api/v1', token: 'tok' });

  it('posts to /auth/accounts with the token and returns the account', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ user: { id: 'u1', username: 'alice', role: 'admin' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const account = await client().accounts.create({ username: 'alice', password: 'a long enough password', role: 'admin' });
    expect(account).toEqual({ id: 'u1', username: 'alice', role: 'admin' });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:46509/api/v1/auth/accounts');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(String(init.body))).toEqual({ username: 'alice', password: 'a long enough password', role: 'admin' });
  });

  it('surfaces the agent’s reason and status for a taken name or a weak password', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Password must be at least 12 characters' }), { status: 400 })),
    );
    await expect(client().accounts.create({ username: 'bob', password: 'short' })).rejects.toMatchObject({
      status: 400,
      message: 'Password must be at least 12 characters',
    });
    await expect(client().accounts.create({ username: 'bob', password: 'short' })).rejects.toBeInstanceOf(VpsguiError);
  });
});

describe('SDK account management', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists, re-roles and removes accounts with the right methods and paths', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ users: [{ id: 'u1', username: 'alice', role: 'admin' }], success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new VpsguiClient({ baseUrl: 'http://127.0.0.1:46509/api/v1', token: 'tok' });

    expect(await client.accounts.list()).toEqual([{ id: 'u1', username: 'alice', role: 'admin' }]);
    await client.accounts.setRole('u1', 'viewer');
    await client.accounts.remove('u1');

    const seen = (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>).map(([url, init]) => [init.method, url]);
    expect(seen).toEqual([
      ['GET', 'http://127.0.0.1:46509/api/v1/auth/accounts'],
      ['PATCH', 'http://127.0.0.1:46509/api/v1/auth/accounts/u1'],
      ['DELETE', 'http://127.0.0.1:46509/api/v1/auth/accounts/u1'],
    ]);
    const patch = (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>)[1][1];
    expect(JSON.parse(String(patch.body))).toEqual({ role: 'viewer' });
  });
});
