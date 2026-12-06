/**
 * Agent daemon integration tests.
 *
 * These boot the real agent/server.js in a child process and exercise it over HTTP, so they cover
 * the security properties that matter: authentication, path confinement, input validation, and
 * body limits. The previous version of this file asserted on object literals it had just written
 * (`expect(payload.cpuCores).toBeGreaterThan(0)` on a hard-coded `cpuCores: 4`), which could never
 * fail, and probed port 8080 where the agent has never listened.
 */

import { runCommandFor } from '../src/features/catalog/catalogLogic';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import path from 'path';
import os from 'os';
import fs from 'fs/promises';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '../agent/server.js');

const PORT = 46577;
const TOKEN = 'test-token-0123456789abcdef0123456789';
const BASE = `http://127.0.0.1:${PORT}`;
const AUTH = { Authorization: `Bearer ${TOKEN}` };

let child: ChildProcess;
let sandboxRoot: string;
let backupDir: string;
let usersDb: string;

async function waitForHealth(timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Agent did not become healthy in time');
}

beforeAll(async () => {
  sandboxRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-agent-test-'));
  await fs.writeFile(path.join(sandboxRoot, 'sample.txt'), 'hello world\n', 'utf-8');

  // Own backup directory, so restore tests never touch (or need write access to) /var/backups.
  backupDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-agent-backups-'));
  // Own account store, so account tests never write agent/users.db.
  usersDb = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-agent-users-')), 'users.db');

  child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      PORT: String(PORT),
      AGENT_HOST: '127.0.0.1',
      AGENT_TOKEN: TOKEN,
      AGENT_FILE_ROOTS: sandboxRoot,
      AGENT_BACKUP_DIR: backupDir,
      AGENT_USERS_DB: usersDb,
    },
    stdio: 'ignore',
  });

  await waitForHealth();
}, 30000);

afterAll(async () => {
  child?.kill();
  if (sandboxRoot) await fs.rm(sandboxRoot, { recursive: true, force: true });
  if (backupDir) await fs.rm(backupDir, { recursive: true, force: true });
  if (usersDb) await fs.rm(path.dirname(usersDb), { recursive: true, force: true });
});

describe('agent: authentication', () => {
  it('serves /health without a token and leaks nothing about the host', async () => {
    const res = await fetch(`${BASE}/api/v1/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('rejects unauthenticated telemetry reads', async () => {
    const res = await fetch(`${BASE}/api/v1/system/telemetry`);
    expect(res.status).toBe(401);
  });

  it('rejects unauthenticated process, package and docker reads', async () => {
    for (const endpoint of ['/system/processes', '/system/packages', '/docker/containers', '/node']) {
      const res = await fetch(`${BASE}/api/v1${endpoint}`);
      expect(res.status, `${endpoint} must require a token`).toBe(401);
    }
  });

  it('rejects a wrong token', async () => {
    const res = await fetch(`${BASE}/api/v1/system/telemetry`, {
      headers: { Authorization: 'Bearer not-the-right-token-at-all' },
    });
    expect(res.status).toBe(401);
  });

  it('accepts the correct token and returns well-formed telemetry', async () => {
    const res = await fetch(`${BASE}/api/v1/system/telemetry`, { headers: AUTH });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.cpuPercent).toBeGreaterThanOrEqual(0);
    expect(body.cpuPercent).toBeLessThanOrEqual(100);
    expect(body.ramPercent).toBeGreaterThanOrEqual(0);
    expect(body.ramPercent).toBeLessThanOrEqual(100);
    expect(body.cpuCores).toBe(os.cpus().length);
    expect(body.memoryTotalBytes).toBe(os.totalmem());
    expect(typeof body.timestamp).toBe('string');
  });

  it('marks privileged responses no-store so they never reach a shared cache', async () => {
    const res = await fetch(`${BASE}/api/v1/system/telemetry`, { headers: AUTH });
    expect(res.headers.get('cache-control')).toContain('no-store');
  });
});

describe('agent: host inventory endpoints', () => {
  // These four backed pages that previously 404'd on every load, so the UI could only ever show
  // an empty state. They must return arrays (possibly empty on platforms lacking the tool) - not 404.
  it.each(['/storage/partitions', '/network/interfaces', '/security/firewall', '/security/ssh-keys'])(
    'implements %s and returns an array',
    async (endpoint) => {
      const res = await fetch(`${BASE}/api/v1${endpoint}`, { headers: AUTH });
      expect(res.status).toBe(200);
      expect(Array.isArray(await res.json())).toBe(true);
    }
  );

  it('reports at least one network interface with a MAC and a stable shape', async () => {
    const res = await fetch(`${BASE}/api/v1/network/interfaces`, { headers: AUTH });
    const interfaces = await res.json();
    expect(interfaces.length).toBeGreaterThan(0);

    for (const iface of interfaces) {
      expect(typeof iface.name).toBe('string');
      expect(['ethernet', 'wireless', 'virtual', 'loopback']).toContain(iface.type);
      expect(typeof iface.rxSpeedMbps).toBe('number');
      expect(iface.rxSpeedMbps).toBeGreaterThanOrEqual(0);
    }
  });

  it('reports a parsed version for every runtime it says is installed', async () => {
    const res = await fetch(`${BASE}/api/v1/system/packages`, { headers: AUTH });
    expect(res.status).toBe(200);
    const { languages, packages } = await res.json();

    expect(Array.isArray(languages)).toBe(true);
    expect(Array.isArray(packages)).toBe(true);

    // The agent runs on Node, so Node is installed by definition. This is the
    // one runtime that can be asserted on unconditionally.
    const node = languages.find((l: { binary: string }) => l.binary === 'node');
    expect(node.installed).toBe(true);

    // Versions used to be the raw first line of the banner: "v22.23.2",
    // "go version go1.22.0 linux/amd64", 'openjdk version "17.0.9"'. Go and
    // Java reported null outright, because `go --version` is not valid Go and
    // `java -version` writes to stderr, which the runner discarded.
    expect(node.version).toMatch(/^\d+\.\d+/);

    for (const lang of languages) {
      if (!lang.installed) {
        // Nothing is claimed about a tool that is not there.
        expect(lang.version).toBeNull();
        continue;
      }
      expect(typeof lang.version === 'string' || lang.version === null).toBe(true);
      if (typeof lang.version === 'string') {
        expect(lang.version).not.toMatch(/^v/);
        expect(lang.version.length).toBeLessThan(40);
      }
    }
  });

  it('probes a PATH wider than the one a service inherits', async () => {
    // Bun installs to ~/.bun/bin and Deno to ~/.deno/bin. A login shell adds
    // those from .bashrc; systemd and pm2 do not, so the agent reported them as
    // not installed on hosts where `bun -v` worked over ssh. There is no way to
    // assert the outcome portably, but the entries must at least be present and
    // well-formed so the UI can offer an install.
    const res = await fetch(`${BASE}/api/v1/system/packages`, { headers: AUTH });
    const { languages } = await res.json();

    for (const binary of ['bun', 'deno']) {
      const entry = languages.find((l: { binary: string }) => l.binary === binary);
      expect(entry).toBeDefined();
      expect(typeof entry.installed).toBe('boolean');
    }
  });

  it('never reports a fabricated SMART verdict', async () => {
    const res = await fetch(`${BASE}/api/v1/storage/partitions`, { headers: AUTH });
    for (const part of await res.json()) {
      // SMART needs smartctl and raw device access; claiming "passed" without checking is a lie.
      expect(part.smartHealth).toBeNull();
      expect(part.usagePercent).toBeGreaterThanOrEqual(0);
      expect(part.usagePercent).toBeLessThanOrEqual(100);
    }
  });

  it.each([
    '/proxy/rules',
    '/databases',
    '/catalog',
    '/deployments',
    '/backups',
    '/security/secrets',
  ])('answers %s with 200 and an array instead of 404', async (endpoint) => {
    // These six 404'd on every page load. Even the ones with no backing implementation return an
    // empty list, so the UI renders an explained empty state rather than logging console errors.
    const res = await fetch(`${BASE}/api/v1${endpoint}`, { headers: AUTH });
    expect(res.status).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  it('serves a catalog where every entry is actually deployable', async () => {
    const res = await fetch(`${BASE}/api/v1/catalog`, { headers: AUTH });
    const items = await res.json();
    expect(items.length).toBeGreaterThan(0);

    const ids = new Set<string>();
    for (const item of items) {
      expect(typeof item.id).toBe('string');

      // The real invariant. It used to be "every entry has an image", but OS
      // templates, VM appliances and multi-service stacks are not a single
      // container. The UI disables its copy button when neither field is
      // present, so an entry with neither renders as a dead button.
      const deployable =
        typeof item.image === 'string' || typeof item.installCommand === 'string';
      expect(deployable, `${item.id} has neither image nor installCommand`).toBe(true);

      // Duplicate ids would collide as React keys and silently drop cards.
      expect(ids.has(item.id), `duplicate catalog id ${item.id}`).toBe(false);
      ids.add(item.id);

      expect(typeof item.name).toBe('string');
      expect(Array.isArray(item.tags)).toBe(true);

      // Popularity metrics would need a registry the agent does not query. The UI called
      // .toLocaleString() on downloadsCount, so an invented number here would hide a real crash.
      expect(item.downloadsCount).toBeNull();
      expect(item.rating).toBeNull();
    }
  });

  it('generates no run command that collides with the ports VPSGUI itself holds', async () => {
    // The console's nginx is on 80 and 443 and the agent on 46509. A command that binds one of them
    // on the host fails with "address already in use" on every VPSGUI server.
    const items = await (await fetch(`${BASE}/api/v1/catalog`, { headers: AUTH })).json();
    const taken = new Set([80, 443, 46509]);
    let checked = 0;
    for (const item of items) {
      const cmd = runCommandFor(item);
      if (!cmd || item.installCommand) continue;
      for (const m of cmd.matchAll(/-p (\d+):\d+/g)) {
        checked += 1;
        expect(taken.has(Number(m[1])), `${item.id}: ${cmd}`).toBe(false);
      }
    }
    // Guards against a pattern that silently matches nothing, which is how this test once passed vacuously.
    expect(checked).toBeGreaterThan(0);
  });

  it('populates every catalog tab the UI renders', async () => {
    // The console shows a tab per category. A category with no items renders an
    // empty tab, which reads as broken rather than as "nothing here yet".
    const res = await fetch(`${BASE}/api/v1/catalog`, { headers: AUTH });
    const items = await res.json();
    const categories = new Set(items.map((i: { category: string }) => i.category));

    for (const expected of ['docker_images', 'applications', 'stacks', 'operating_systems', 'vm_images']) {
      expect(categories.has(expected), `no catalog items in ${expected}`).toBe(true);
    }
  });

  it('reports no unimplemented features now that all endpoints are backed', async () => {
    // deployments, backups and secrets were previously advertised here as having no
    // implementation; all three are now real, so the list must be empty.
    const res = await fetch(`${BASE}/api/v1/agent/info`, { headers: AUTH });
    const info = await res.json();
    expect(info.unimplementedFeatures).toEqual([]);
  });

  it('requires a token for the inventory endpoints too', async () => {
    for (const endpoint of ['/storage/partitions', '/network/interfaces', '/security/ssh-keys']) {
      const res = await fetch(`${BASE}/api/v1${endpoint}`);
      expect(res.status, `${endpoint} must require a token`).toBe(401);
    }
  });
});

describe('agent: filesystem confinement', () => {
  it('lists a directory inside an allowed root', async () => {
    const res = await fetch(`${BASE}/api/v1/files?path=${encodeURIComponent(sandboxRoot)}`, { headers: AUTH });
    expect(res.status).toBe(200);

    const items = await res.json();
    expect(items.some((i: { name: string }) => i.name === 'sample.txt')).toBe(true);
  });

  it('never embeds file contents in a directory listing', async () => {
    const res = await fetch(`${BASE}/api/v1/files?path=${encodeURIComponent(sandboxRoot)}`, { headers: AUTH });
    const items = await res.json();
    for (const item of items) {
      expect(item).not.toHaveProperty('content');
    }
  });

  it('does not treat a sibling directory as inside the root', async () => {
    // "/etc" must not match "/etcetera" - the separator in the prefix check guards against this.
    const sibling = `${sandboxRoot}-sibling`;
    await fs.mkdir(sibling, { recursive: true });
    try {
      const res = await fetch(`${BASE}/api/v1/files?path=${encodeURIComponent(sibling)}`, { headers: AUTH });
      expect(res.status).toBe(403);
    } finally {
      await fs.rm(sibling, { recursive: true, force: true });
    }
  });

  it('refuses traversal above the configured root', async () => {
    const escape = path.join(sandboxRoot, '..', '..');
    const res = await fetch(`${BASE}/api/v1/files?path=${encodeURIComponent(escape)}`, { headers: AUTH });
    expect(res.status).toBe(403);
  });

  it('refuses an absolute path outside the configured root', async () => {
    const outside = os.platform() === 'win32' ? 'C:\\Windows' : '/etc';
    const res = await fetch(`${BASE}/api/v1/files?path=${encodeURIComponent(outside)}`, { headers: AUTH });
    expect(res.status).toBe(403);
  });

  it('refuses to read credential files even inside an allowed root', async () => {
    const secret = path.join(sandboxRoot, 'id_rsa');
    await fs.writeFile(secret, 'PRIVATE KEY', 'utf-8');
    const res = await fetch(`${BASE}/api/v1/files/read?path=${encodeURIComponent(secret)}`, { headers: AUTH });
    expect(res.status).toBe(403);
  });

  it('reads a file in full and marks it editable', async () => {
    const target = path.join(sandboxRoot, 'sample.txt');
    const res = await fetch(`${BASE}/api/v1/files/read?path=${encodeURIComponent(target)}`, { headers: AUTH });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.content).toBe('hello world\n');
    expect(body.truncated).toBe(false);
    expect(body.editable).toBe(true);
  });

  it('round-trips a write without truncating', async () => {
    const target = path.join(sandboxRoot, 'roundtrip.txt');
    // Larger than the 5000-character prefix the old listing endpoint embedded, which is exactly
    // the case that used to be silently truncated on save.
    const content = 'x'.repeat(12000);

    const write = await fetch(`${BASE}/api/v1/files/write`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: target, content }),
    });
    expect(write.status).toBe(200);

    expect(await fs.readFile(target, 'utf-8')).toHaveLength(12000);
  });

  it('refuses to write outside the configured root', async () => {
    const outside = path.join(os.tmpdir(), 'vpsgui-should-not-exist.txt');
    const res = await fetch(`${BASE}/api/v1/files/write`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: outside, content: 'nope' }),
    });
    expect(res.status).toBe(403);
    await expect(fs.access(outside)).rejects.toBeTruthy();
  });
});

describe('agent: filesystem-root configuration', () => {
  const ROOT_PORT = 46578;
  const ROOT_BASE = `http://127.0.0.1:${ROOT_PORT}`;
  let rootChild: ChildProcess;

  beforeAll(async () => {
    // AGENT_FILE_ROOTS set to the filesystem root is a legitimate (if wide-open) configuration.
    // It used to reject every path because the containment prefix became "//".
    const fsRoot = path.parse(process.cwd()).root;
    rootChild = spawn(process.execPath, [SERVER_PATH], {
      env: {
        ...process.env,
        PORT: String(ROOT_PORT),
        AGENT_HOST: '127.0.0.1',
        AGENT_TOKEN: TOKEN,
        AGENT_FILE_ROOTS: fsRoot,
      },
      stdio: 'ignore',
    });

    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        if ((await fetch(`${ROOT_BASE}/api/v1/health`)).ok) return;
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('Agent with filesystem root did not start');
  }, 30000);

  afterAll(() => rootChild?.kill());

  it('allows browsing below the filesystem root when configured that way', async () => {
    const res = await fetch(`${ROOT_BASE}/api/v1/files?path=${encodeURIComponent(process.cwd())}`, {
      headers: AUTH,
    });
    expect(res.status).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  it('still blocks credential files even with the filesystem root configured', async () => {
    const secret = path.join(process.cwd(), 'agent', '.agent-token');
    const res = await fetch(`${ROOT_BASE}/api/v1/files/read?path=${encodeURIComponent(secret)}`, {
      headers: AUTH,
    });
    expect(res.status).toBe(403);
  });

  it.each([
    ['agent.env', 'agent.env'],
    ['secret store', '.secrets.json'],
    ['secret key', '.secrets-key'],
  ])("refuses to serve the agent's own %s", async (_label, filename) => {
    // AGENT_FILE_ROOTS now defaults to "/", so these files are reachable by path. Serving any of
    // them would hand over the bearer token or every stored secret in a single request.
    const target = path.join(process.cwd(), 'agent', filename);
    await fs.writeFile(target, 'canary', 'utf-8').catch(() => { });
    try {
      const read = await fetch(`${ROOT_BASE}/api/v1/files/read?path=${encodeURIComponent(target)}`, {
        headers: AUTH,
      });
      expect(read.status).toBe(403);

      // Writing over them must be refused too, or the token could simply be replaced.
      const write = await fetch(`${ROOT_BASE}/api/v1/files/write`, {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: target, content: 'overwritten' }),
      });
      expect(write.status).toBe(403);
    } finally {
      await fs.rm(target, { force: true }).catch(() => { });
    }
  });

  it('lists a directory but marks blocked entries unreadable', async () => {
    const res = await fetch(
      `${ROOT_BASE}/api/v1/files?path=${encodeURIComponent(path.join(process.cwd(), 'agent'))}`,
      { headers: AUTH }
    );
    expect(res.status).toBe(200);

    for (const entry of await res.json()) {
      if (/^(agent\.env|\.secrets\.json|\.secrets-key|\.agent-token)$/.test(entry.name)) {
        expect(entry.readable, `${entry.name} must be flagged unreadable`).toBe(false);
      }
    }
  });
});

describe('agent: input validation', () => {
  it('rejects prototype-chain values used as a docker action', async () => {
    for (const action of ['constructor', '__proto__', 'toString']) {
      const res = await fetch(`${BASE}/api/v1/docker/containers/action`, {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'abc123', action }),
      });
      expect(res.status, `action=${action} must be rejected`).toBe(400);
    }
  });

  it('rejects prototype-chain values used as a service action', async () => {
    const res = await fetch(`${BASE}/api/v1/system/services/action`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'nginx', action: '__proto__' }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects package names that could smuggle apt flags or paths', async () => {
    for (const packageName of ['--allow-downgrades', '../../etc/passwd', 'foo;rm -rf /', '-oDpkg::Options']) {
      const res = await fetch(`${BASE}/api/v1/system/packages/install`, {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageName }),
      });
      expect(res.status, `packageName=${packageName} must be rejected`).toBe(400);
    }
  });

  it('rejects a container id containing shell metacharacters', async () => {
    const res = await fetch(`${BASE}/api/v1/docker/containers/action`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'abc; rm -rf /', action: 'stop' }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects an oversized request body with 413 rather than dropping the connection', async () => {
    const res = await fetch(`${BASE}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'x'.repeat(200_000) }),
    });
    expect(res.status).toBe(413);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await fetch(`${BASE}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: '{not valid json',
    });
    expect(res.status).toBe(400);
  });

  it('rejects a cross-origin request from an origin that is not allowlisted', async () => {
    const res = await fetch(`${BASE}/api/v1/system/telemetry`, {
      headers: { ...AUTH, Origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
  });

  it('allows a same-origin write that carries an Origin header', async () => {
    // Browsers attach Origin to same-origin POSTs but not same-origin GETs. Rejecting on the mere
    // presence of Origin made every write from the app's own page fail with 403 while reads worked.
    const res = await fetch(`${BASE}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${PORT}` },
      body: JSON.stringify({ command: 'echo same-origin-write' }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).output).toContain('same-origin-write');
  });

  it('allows a same-host write when a proxy dropped the port from the Host header', async () => {
    // A proxy that forwards `Host $host` loses the port, so the agent can only compare hostnames
    // then. (With `Host $http_host`, as the bundled nginx sends, host AND port must match: see
    // agentRoles.test.ts.) Node's fetch will not let a test pick the Host header, so use the raw client.
    const status = await new Promise<number>((resolve, reject) => {
      const data = JSON.stringify({ command: 'echo proxied-write' });
      const req = http.request(
        {
          host: '127.0.0.1',
          port: PORT,
          path: '/api/v1/terminal/exec',
          method: 'POST',
          headers: { ...AUTH, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), Host: '127.0.0.1', Origin: 'http://127.0.0.1:8443' },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
    expect(status).toBe(200);
  });

  it('still rejects a write from a different host entirely', async () => {
    const res = await fetch(`${BASE}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ command: 'echo nope' }),
    });
    expect(res.status).toBe(403);
  });

  it('returns 404 for unknown endpoints', async () => {
    const res = await fetch(`${BASE}/api/v1/nodes/batch-exec`, { headers: AUTH });
    expect(res.status).toBe(404);
  });
});

describe('agent: shell execution', () => {
  it('runs a command and returns its output', async () => {
    const res = await fetch(`${BASE}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'echo vpsgui-test' }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.output).toContain('vpsgui-test');
  });

  it('reports a failing command as unsuccessful instead of "executed cleanly"', async () => {
    const res = await fetch(`${BASE}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'exit 3' }),
    });
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it('rejects an empty command', async () => {
    const res = await fetch(`${BASE}/api/v1/terminal/exec`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: '   ' }),
    });
    expect(res.status).toBe(400);
  });
});

describe('agent: failed-auth lockout is per-client', () => {
  const badAuth = { Authorization: 'Bearer wrong-token-aaaaaaaaaaaaaaaa' };

  it('does not lock out a second client when a first one sends bad tokens', async () => {
    // Behind nginx every request arrives from 127.0.0.1, so keying the lockout on the socket
    // address made it global: one browser with a stale token 429'd the entire application for
    // everyone. The agent trusts X-Forwarded-For only from a loopback peer, and uses the rightmost
    // hop - the one our own nginx appended.
    for (let i = 0; i < 15; i++) {
      await fetch(`${BASE}/api/v1/system/telemetry`, {
        headers: { ...badAuth, 'X-Forwarded-For': '203.0.113.10' },
      });
    }

    const offender = await fetch(`${BASE}/api/v1/system/telemetry`, {
      headers: { ...badAuth, 'X-Forwarded-For': '203.0.113.10' },
    });
    expect(offender.status).toBe(429);

    // A different client must be unaffected, and a valid token must still work.
    const bystander = await fetch(`${BASE}/api/v1/system/telemetry`, {
      headers: { ...AUTH, 'X-Forwarded-For': '203.0.113.99' },
    });
    expect(bystander.status).toBe(200);
  });

  it('ignores a forged leftmost X-Forwarded-For hop', async () => {
    // A client that spoofs XFF must not be able to pin the lockout on someone else: nginx appends
    // the real peer last, so only the rightmost entry is trustworthy.
    for (let i = 0; i < 15; i++) {
      await fetch(`${BASE}/api/v1/system/telemetry`, {
        headers: { ...badAuth, 'X-Forwarded-For': '198.51.100.7, 203.0.113.55' },
      });
    }

    const victim = await fetch(`${BASE}/api/v1/system/telemetry`, {
      headers: { ...AUTH, 'X-Forwarded-For': '198.51.100.7' },
    });
    expect(victim.status).toBe(200);
  });
});

describe('agent: previously-404 page endpoints', () => {
  it.each([
    '/users',
    '/security/audit-logs',
    '/health/matrix',
    '/topology',
    '/queue/jobs',
    '/automation/workflows',
  ])('implements %s and returns an array', async (endpoint) => {
    const res = await fetch(`${BASE}/api/v1${endpoint}`, { headers: AUTH });
    expect(res.status).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  it('requires a token for all of them', async () => {
    for (const endpoint of ['/users', '/security/audit-logs', '/health/matrix', '/topology']) {
      const res = await fetch(`${BASE}/api/v1${endpoint}`);
      expect(res.status, `${endpoint} must require a token`).toBe(401);
    }
  });

  it('computes health checks from measured state, with valid statuses', async () => {
    const res = await fetch(`${BASE}/api/v1/health/matrix`, { headers: AUTH });
    const checks = await res.json();
    expect(checks.length).toBeGreaterThan(0);

    for (const check of checks) {
      // Every check must carry a real verdict and the reading it was derived from.
      expect(['green', 'yellow', 'red']).toContain(check.status);
      expect(typeof check.message).toBe('string');
      expect(check.message.length).toBeGreaterThan(0);
      expect(Number.isNaN(new Date(check.lastCheck).getTime())).toBe(false);
    }

    // The agent reporting on itself must always be present.
    expect(checks.some((c: { id: string }) => c.id === 'health-agent')).toBe(true);
  });

  it('builds topology layers from the real host rather than a fixed graph', async () => {
    const res = await fetch(`${BASE}/api/v1/topology`, { headers: AUTH });
    const layers = await res.json();

    const host = layers.find((l: { level: string }) => l.level === 'Host');
    expect(host).toBeDefined();
    expect(host.items[0].title).toBe(os.hostname());
    expect(host.items[0].desc).toContain(`${os.cpus().length} vCPU`);
  });
});

describe('agent: firewall rule validation', () => {
  const post = (body: unknown) =>
    fetch(`${BASE}/api/v1/security/firewall/action`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it.each([
    ['shell metacharacters in port', { action: 'allow', port: '22; rm -rf /' }],
    ['prototype-chain action', { action: 'constructor', port: '22' }],
    ['port out of range', { action: 'allow', port: '99999' }],
    ['injection in source', { action: 'allow', port: '22', source: '1.2.3.4; ls' }],
    ['non-numeric rule number', { action: 'delete', ruleNumber: 'abc' }],
    ['unknown protocol', { action: 'allow', port: '22', protocol: 'evil' }],
  ])('rejects %s', async (_label, body) => {
    // Validation runs before the platform check, so a malformed payload is a 400 on any host.
    expect((await post(body)).status).toBe(400);
  });

  it('accepts a well-formed rule', async () => {
    const res = await post({ action: 'allow', port: '8080', protocol: 'tcp', source: 'any' });
    expect(res.status).toBe(200);
  });

  it('requires a token', async () => {
    const res = await fetch(`${BASE}/api/v1/security/firewall/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'allow', port: '22' }),
    });
    expect(res.status).toBe(401);
  });
});

describe('agent: filesystem mutations', () => {
  const post = (endpoint: string, body: unknown) =>
    fetch(`${BASE}/api/v1/files/${endpoint}`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('creates, renames and deletes inside the sandbox', async () => {
    const dir = path.join(sandboxRoot, 'ops');
    expect((await post('mkdir', { path: dir })).status).toBe(200);

    const file = path.join(dir, 'a.txt');
    await post('write', { path: file, content: 'hi' });

    const renamed = path.join(dir, 'b.txt');
    expect((await post('rename', { from: file, to: renamed })).status).toBe(200);
    expect(await fs.readFile(renamed, 'utf-8')).toBe('hi');

    expect((await post('delete', { path: renamed })).status).toBe(200);
    expect((await post('delete', { path: dir })).status).toBe(200);
  });

  it('refuses to overwrite an existing path on rename', async () => {
    const a = path.join(sandboxRoot, 'x.txt');
    const b = path.join(sandboxRoot, 'y.txt');
    await post('write', { path: a, content: 'a' });
    await post('write', { path: b, content: 'b' });

    // rename() would silently clobber the destination.
    expect((await post('rename', { from: a, to: b })).status).toBe(409);
    expect(await fs.readFile(b, 'utf-8')).toBe('b');
  });

  it('refuses to delete a non-empty directory unless recursion is requested', async () => {
    const dir = path.join(sandboxRoot, 'tree');
    await post('mkdir', { path: dir });
    await post('write', { path: path.join(dir, 'child.txt'), content: 'c' });

    expect((await post('delete', { path: dir })).status).toBe(400);
    expect((await post('delete', { path: dir, recursive: true })).status).toBe(200);
  });

  it('refuses to delete a configured file root', async () => {
    expect((await post('delete', { path: sandboxRoot, recursive: true })).status).toBe(403);
  });

  it.each(['mkdir', 'delete'])('confines %s to the configured roots', async (endpoint) => {
    const outside = os.platform() === 'win32' ? path.join('C:', 'Windows', 'vpsgui-nope') : '/etc/vpsgui-nope';
    expect((await post(endpoint, { path: outside })).status).toBe(403);
  });

  it('confines both ends of a rename', async () => {
    const inside = path.join(sandboxRoot, 'sample.txt');
    const outside = os.platform() === 'win32' ? path.join('C:', 'Windows', 'escaped.txt') : '/etc/escaped.txt';
    expect((await post('rename', { from: inside, to: outside })).status).toBe(403);
  });
});

describe('agent: secrets are encrypted at rest', () => {
  const post = (endpoint: string, body: unknown) =>
    fetch(`${BASE}/api/v1/${endpoint}`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const SECRET_VALUE = 'plaintext-canary-value-9f3a';

  afterAll(async () => {
    await post('security/secrets/delete', { name: 'TEST_SECRET' }).catch(() => { });
  });

  it('never writes the plaintext value to disk', async () => {
    expect((await post('security/secrets', { name: 'TEST_SECRET', value: SECRET_VALUE })).status).toBe(200);

    const store = await fs.readFile(path.resolve(__dirname, '../agent/.secrets.json'), 'utf-8');
    // The whole point of the store: the value must not be recoverable by reading the file.
    expect(store).not.toContain(SECRET_VALUE);
    expect(store).toContain('TEST_SECRET');
  });

  it('omits values from the list and returns them only on explicit reveal', async () => {
    const list = await (await fetch(`${BASE}/api/v1/security/secrets`, { headers: AUTH })).json();
    const entry = list.find((s: { name: string }) => s.name === 'TEST_SECRET');
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain(SECRET_VALUE);

    const revealed = await (await post('security/secrets/reveal', { name: 'TEST_SECRET' })).json();
    expect(revealed.value).toBe(SECRET_VALUE);
  });

  it('rejects invalid names and oversized values', async () => {
    expect((await post('security/secrets', { name: 'bad name!', value: 'x' })).status).toBe(400);
    expect((await post('security/secrets', { name: 'OK_NAME', value: '' })).status).toBe(400);
    expect((await post('security/secrets', { name: 'OK_NAME', value: 'x'.repeat(9000) })).status).toBe(400);
  });

  it('404s on revealing or deleting an unknown secret', async () => {
    expect((await post('security/secrets/reveal', { name: 'NOPE' })).status).toBe(404);
    expect((await post('security/secrets/delete', { name: 'NOPE' })).status).toBe(404);
  });

  it('requires a token', async () => {
    const res = await fetch(`${BASE}/api/v1/security/secrets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'X', value: 'y' }),
    });
    expect(res.status).toBe(401);
  });
});

describe('agent: backups, deployments and image removal', () => {
  const post = (endpoint: string, body: unknown) =>
    fetch(`${BASE}/api/v1/${endpoint}`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it.each(['/deployments', '/backups'])('serves %s as an array', async (endpoint) => {
    const res = await fetch(`${BASE}/api/v1${endpoint}`, { headers: AUTH });
    expect(res.status).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  it('confines a backup source to the configured roots', async () => {
    const outside = os.platform() === 'win32' ? path.join('C:', 'Windows') : '/root';
    expect((await post('backups/create', { sourcePath: outside })).status).toBe(403);
  });

  it.each(['../../etc/passwd', 'x.tar.gz; ls', 'nope.txt'])('rejects archive name %s', async (name) => {
    // The name pattern excludes separators, so a delete cannot escape the backup directory.
    expect((await post('backups/delete', { name })).status).toBe(400);
  });

  it('refuses to pull a path that is not a known deployment', async () => {
    expect((await post('deployments/pull', { path: sandboxRoot })).status).toBe(403);
  });

  it.each([
    ['prototype-chain action', { id: 'abc', action: 'constructor' }],
    ['shell metacharacters in id', { id: 'a; rm -rf /', action: 'remove' }],
    ['missing id', { action: 'remove' }],
  ])('rejects docker image removal with %s', async (_label, body) => {
    expect((await post('docker/images/action', body)).status).toBe(400);
  });

  it('accepts a well-formed image reference', async () => {
    expect((await post('docker/images/action', { id: 'nginx:alpine', action: 'remove' })).status).toBe(200);
  });

  describe('catalog download (docker pull)', () => {
    it('refuses to pull an image that is not in the catalog', async () => {
      // An image reference is a network address. Only catalog entries may be fetched, so a caller
      // cannot make the agent pull whatever they name from whichever registry they name.
      for (const id of ['alpine:3.20', 'evil.example.com/miner:latest', 'nginx:not-the-catalog-tag']) {
        const res = await post('docker/images/action', { id, action: 'pull' });
        expect(res.status, id).toBe(403);
        expect((await res.json()).success).toBe(false);
      }
    });

    it.each([
      ['shell metacharacters', { id: 'nginx:stable-alpine; rm -rf /', action: 'pull' }],
      ['an option-looking id', { id: '--help', action: 'pull' }],
      ['a missing id', { action: 'pull' }],
      ['a non-string id', { id: ['nginx:stable-alpine'], action: 'pull' }],
    ])('rejects a pull with %s before it reaches docker', async (_label, body) => {
      expect((await post('docker/images/action', body)).status).toBe(400);
    });

    it('does not widen the other actions: only remove and pull exist', async () => {
      for (const action of ['push', 'save', 'build', 'prune', 'rmi']) {
        expect((await post('docker/images/action', { id: 'nginx:stable-alpine', action })).status, action).toBe(400);
      }
    });

    it('needs the agent token like every other endpoint', async () => {
      const res = await fetch(`${BASE}/api/v1/docker/images/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'nginx:stable-alpine', action: 'pull' }),
      });
      expect(res.status).toBe(401);
    });

    it('can pull every image the catalog advertises: each reference passes the id check', async () => {
      // If a catalog entry had an image the validator rejects, its Download button would always 400.
      const items = await (await fetch(`${BASE}/api/v1/catalog`, { headers: AUTH })).json();
      const images = items.map((i: { image?: string }) => i.image).filter(Boolean) as string[];
      expect(images.length).toBeGreaterThan(20);
      for (const image of images) {
        expect(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/.test(image), `${image} would be rejected as invalid`).toBe(true);
      }
    });
  });
});

describe('agent: file upload', () => {
  it('requires a token', async () => {
    const res = await fetch(`${BASE}/api/v1/files/upload?path=${encodeURIComponent(sandboxRoot)}/nope.txt`, {
      method: 'POST',
      body: 'x',
    });
    expect(res.status).toBe(401);
  });

  it('writes raw bytes byte-for-byte, not through JSON', async () => {
    // The point of a separate endpoint: /files/write takes a string, so any byte
    // sequence that is not valid UTF-8 would be mangled on the way through.
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x01, 0x80]);
    const target = `${sandboxRoot}/binary.bin`;

    const res = await fetch(`${BASE}/api/v1/files/upload?path=${encodeURIComponent(target)}`, {
      method: 'POST',
      headers: AUTH,
      body: bytes,
    });
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);

    const onDisk = await fs.readFile(target);
    expect(Buffer.compare(onDisk, Buffer.from(bytes))).toBe(0);
  });

  it('refuses to overwrite unless asked, so a stray upload cannot destroy a file', async () => {
    const target = `${sandboxRoot}/keepme.txt`;
    await fs.writeFile(target, 'original', 'utf-8');

    const res = await fetch(`${BASE}/api/v1/files/upload?path=${encodeURIComponent(target)}`, {
      method: 'POST',
      headers: AUTH,
      body: 'replacement',
    });
    expect(res.status).toBe(409);
    // The original must be untouched.
    expect(await fs.readFile(target, 'utf-8')).toBe('original');
  });

  it('overwrites when explicitly told to', async () => {
    const target = `${sandboxRoot}/replaceme.txt`;
    await fs.writeFile(target, 'original', 'utf-8');

    const res = await fetch(
      `${BASE}/api/v1/files/upload?path=${encodeURIComponent(target)}&overwrite=1`,
      { method: 'POST', headers: AUTH, body: 'replacement' }
    );
    expect(res.status).toBe(200);
    expect(await fs.readFile(target, 'utf-8')).toBe('replacement');
  });

  it('confines the destination to the configured roots', async () => {
    const outside = path.join(os.tmpdir(), 'vpsgui-escape.txt');
    const res = await fetch(`${BASE}/api/v1/files/upload?path=${encodeURIComponent(outside)}`, {
      method: 'POST',
      headers: AUTH,
      body: 'should not land',
    });
    expect(res.status).toBe(403);
    await expect(fs.access(outside)).rejects.toThrow();
  });

  it('leaves no temp file behind on a rejected upload', async () => {
    // Uploads land on a `.vpsgui-upload-*` temp file first; a refused request
    // must not leave one orphaned in the directory.
    const entries = await fs.readdir(sandboxRoot);
    expect(entries.filter((e) => e.includes('vpsgui-upload'))).toEqual([]);
  });
});

describe('agent: file download', () => {
  it('requires a token', async () => {
    const res = await fetch(
      `${BASE}/api/v1/files/download?path=${encodeURIComponent(sandboxRoot)}/sample.txt`
    );
    expect(res.status).toBe(401);
  });

  it('returns the whole file, past the editor read cap', async () => {
    // /files/read stops at MAX_READ_FILE_BYTES (2 MB) and returns a JSON string. Download exists
    // precisely so a bigger file comes off the host complete rather than silently truncated.
    const big = Buffer.alloc(3 * 1024 * 1024, 7);
    const target = `${sandboxRoot}/big.bin`;
    await fs.writeFile(target, big);

    const res = await fetch(`${BASE}/api/v1/files/download?path=${encodeURIComponent(target)}`, {
      headers: AUTH,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toContain('big.bin');

    const received = Buffer.from(await res.arrayBuffer());
    expect(received.length).toBe(big.length);
    expect(Buffer.compare(received, big)).toBe(0);
  });

  it('refuses a directory rather than streaming something nonsensical', async () => {
    const res = await fetch(`${BASE}/api/v1/files/download?path=${encodeURIComponent(sandboxRoot)}`, {
      headers: AUTH,
    });
    expect(res.status).toBe(400);
  });

  it('confines downloads to the configured roots', async () => {
    const outside = path.join(os.tmpdir(), 'vpsgui-outside-download.txt');
    await fs.writeFile(outside, 'secret', 'utf-8');
    try {
      const res = await fetch(`${BASE}/api/v1/files/download?path=${encodeURIComponent(outside)}`, {
        headers: AUTH,
      });
      expect(res.status).toBe(403);
    } finally {
      await fs.rm(outside, { force: true });
    }
  });
});

describe('agent: bulk delete', () => {
  it('requires a token', async () => {
    const res = await fetch(`${BASE}/api/v1/files/delete-many`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: [] }),
    });
    expect(res.status).toBe(401);
  });

  it('deletes what it may and reports what it refused, rather than failing whole', async () => {
    const ok1 = `${sandboxRoot}/bulk-a.txt`;
    const ok2 = `${sandboxRoot}/bulk-b.txt`;
    await fs.writeFile(ok1, 'a', 'utf-8');
    await fs.writeFile(ok2, 'b', 'utf-8');
    const outside = path.join(os.tmpdir(), 'vpsgui-bulk-outside.txt');

    const res = await fetch(`${BASE}/api/v1/files/delete-many`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: [ok1, ok2, outside] }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(false); // one entry was refused
    expect(body.deleted).toEqual(expect.arrayContaining([ok1, ok2]));
    expect(body.failed).toHaveLength(1);
    expect(body.failed[0].path).toBe(outside);

    // The two permitted deletions really happened.
    await expect(fs.access(ok1)).rejects.toThrow();
    await expect(fs.access(ok2)).rejects.toThrow();
  });

  it('rejects an empty or oversized batch', async () => {
    const empty = await fetch(`${BASE}/api/v1/files/delete-many`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: [] }),
    });
    expect(empty.status).toBe(400);

    const huge = await fetch(`${BASE}/api/v1/files/delete-many`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: Array.from({ length: 201 }, (_, i) => `${sandboxRoot}/x${i}`) }),
    });
    expect(huge.status).toBe(400);
  });
});

describe('agent: backup upload', () => {
  it('requires a token', async () => {
    const res = await fetch(`${BASE}/api/v1/backups/upload?name=x.tar.gz`, {
      method: 'POST',
      body: 'x',
    });
    expect(res.status).toBe(401);
  });

  it('rejects a name that could escape the backup directory', async () => {
    for (const name of ['../escape.tar.gz', 'a/b.tar.gz', 'noSuffix']) {
      const res = await fetch(
        `${BASE}/api/v1/backups/upload?name=${encodeURIComponent(name)}`,
        { method: 'POST', headers: AUTH, body: 'x' }
      );
      // 400 either for the name, or for the platform guard on Windows - both refuse the write.
      expect([400].includes(res.status), `${name} must be refused`).toBe(true);
    }
  });
});

describe('agent: request hardening', () => {
  it('answers a non-object JSON body with 400, not a 500 from a failed property read', async () => {
    for (const body of ['null', '[]', '5', '"text"']) {
      const res = await fetch(`${BASE}/api/v1/docker/containers/action`, {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body,
      });
      expect(res.status, `body ${body}`).toBe(400);
    }
  });

  it('survives a malformed percent-escape in a cookie instead of failing the request', async () => {
    // decodeURIComponent throws on a stray "%"; the cookie header is entirely client-controlled.
    const withToken = await fetch(`${BASE}/api/v1/system/telemetry`, {
      headers: { ...AUTH, Cookie: 'vpsgui_session=%E0%A4%A; other=%' },
    });
    expect(withToken.status).toBe(200);

    const anonymous = await fetch(`${BASE}/api/v1/system/telemetry`, {
      headers: { Cookie: 'vpsgui_session=%' },
    });
    expect(anonymous.status).toBe(401);
  });
});

// A minimal ustar writer: the agent's restore guard needs archives that `tar` itself would never create
// (a symlink followed by a file inside it), so they are assembled by hand.
function tarEntry(name: string, opts: { type?: string; content?: string; link?: string } = {}): Buffer {
  const { type = '0', content = '', link = '' } = opts;
  const body = Buffer.from(content);
  const h = Buffer.alloc(512);
  h.write(name, 0);
  h.write('0000755\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write(link, 157);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const byte of h) sum += byte;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([h, body, pad]);
}

function tarGz(entries: Buffer[]): Buffer {
  return zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}

describe.skipIf(process.platform === 'win32')('agent: backup restore confinement', () => {
  async function restore(archiveName: string, archive: Buffer, destination: string) {
    const up = await fetch(`${BASE}/api/v1/backups/upload?name=${archiveName}`, {
      method: 'POST',
      headers: AUTH,
      body: new Uint8Array(archive),
    });
    expect(up.status).toBe(200);
    return fetch(`${BASE}/api/v1/backups/restore`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: archiveName, destination }),
    });
  }

  it('refuses an archive that writes through one of its own symlinks', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-outside-'));
    const dest = path.join(sandboxRoot, 'restore-evil');
    await fs.mkdir(dest);
    try {
      const evil = tarGz([
        tarEntry('link', { type: '2', link: outside }),
        tarEntry('link/pwned.txt', { content: 'escaped' }),
      ]);
      const res = await restore('evil-link.tar.gz', evil, dest);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/symlink/i);
      // The point of the guard: nothing landed outside the configured roots.
      await expect(fs.stat(path.join(outside, 'pwned.txt'))).rejects.toThrow();
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it('refuses a member with a path-traversal name', async () => {
    const dest = path.join(sandboxRoot, 'restore-dots');
    await fs.mkdir(dest);
    const res = await restore('evil-dots.tar.gz', tarGz([tarEntry('../escaped.txt', { content: 'x' })]), dest);
    expect(res.status).toBe(400);
  });

  it('still restores an ordinary archive, including a symlink that nothing is written through', async () => {
    const dest = path.join(sandboxRoot, 'restore-ok');
    await fs.mkdir(dest);
    const ok = tarGz([
      tarEntry('site/', { type: '5' }),
      tarEntry('site/index.html', { content: '<h1>hi</h1>' }),
      tarEntry('site/current', { type: '2', link: '/srv/releases/1' }),
    ]);
    const res = await restore('good-site.tar.gz', ok, dest);
    expect(res.status).toBe(200);
    expect(await fs.readFile(path.join(dest, 'site', 'index.html'), 'utf-8')).toBe('<h1>hi</h1>');
  });
});

describe('agent: backup download', () => {
  it('requires a token', async () => {
    const res = await fetch(`${BASE}/api/v1/backups/download?name=any.tar.gz`);
    expect(res.status).toBe(401);
  });

  it('rejects a name that could escape the backup directory', async () => {
    for (const name of ['../../etc/passwd', '/etc/shadow.tar.gz', 'a/b.tar.gz', 'no-suffix']) {
      const res = await fetch(
        `${BASE}/api/v1/backups/download?name=${encodeURIComponent(name)}`,
        { headers: AUTH }
      );
      expect(res.status, `${name} must be rejected`).toBe(400);
    }
  });

  it('404s for a well-formed name that does not exist', async () => {
    const res = await fetch(`${BASE}/api/v1/backups/download?name=not-here.tar.gz`, { headers: AUTH });
    expect(res.status).toBe(404);
  });
});

describe('agent: deployments', () => {
  it('identifies a checkout by its path, not its position in the scan', async () => {
    // The id used to be `repo-${index}`. Scan order comes from readdir, which is
    // filesystem-defined and can change between calls, so the same id could mean
    // a different repository on the next scan. The UI keys a pull's output by
    // that id, so a failed pull's error rendered under the wrong checkout.
    const first = await fetch(`${BASE}/api/v1/deployments`, { headers: AUTH });
    expect(first.status).toBe(200);
    const a = await first.json();
    expect(Array.isArray(a)).toBe(true);

    // Windows reports no deployments at all, so there is nothing to assert there.
    if (a.length === 0) return;

    for (const d of a) {
      expect(typeof d.id).toBe('string');
      expect(d.id).not.toMatch(/^repo-\d+$/);
    }

    // Ids must be unique, or two cards collide on one React key and one result.
    const ids = a.map((d: { id: string }) => d.id);
    expect(new Set(ids).size).toBe(ids.length);

    // And stable: a second scan must map every id to the same path.
    const b = await (await fetch(`${BASE}/api/v1/deployments`, { headers: AUTH })).json();
    const pathById = new Map(b.map((d: { id: string; path: string }) => [d.id, d.path]));
    for (const d of a) {
      expect(pathById.get(d.id), `id ${d.id} moved between scans`).toBe(d.path);
    }
  });

  it('reports checkouts in a deterministic order', async () => {
    const a = await (await fetch(`${BASE}/api/v1/deployments`, { headers: AUTH })).json();
    if (a.length < 2) return;
    const paths = a.map((d: { path: string }) => d.path);
    expect(paths).toEqual([...paths].sort());
  });
});

describe('agent: IP geolocation proxy', () => {
  it('requires a token', async () => {
    expect((await fetch(`${BASE}/api/v1/network/ip-info?ip=8.8.8.8`)).status).toBe(401);
  });

  it('returns a stable shape and never fabricates a location', async () => {
    // Network-dependent, so the values are not asserted - only that every field is present and
    // that a field the provider did not supply is null rather than a plausible-looking guess.
    const res = await fetch(`${BASE}/api/v1/network/ip-info?ip=8.8.8.8`, { headers: AUTH });
    expect(res.status).toBe(200);

    const info = await res.json();
    const keys = [
      'ip', 'city', 'region', 'country', 'countryCode', 'org', 'asn',
      'latitude', 'longitude', 'timezone', 'postal', 'hostname', 'source',
    ];
    for (const key of keys) {
      expect(info, `missing key: ${key}`).toHaveProperty(key);
    }
    for (const key of ['city', 'region', 'country', 'countryCode', 'org', 'asn', 'timezone', 'postal', 'hostname']) {
      expect(info[key] === null || typeof info[key] === 'string').toBe(true);
    }
    for (const key of ['latitude', 'longitude']) {
      expect(info[key] === null || typeof info[key] === 'number').toBe(true);
    }
    // No provider answered => nothing may be reported as if it had.
    if (info.source === null) {
      expect(info.city).toBeNull();
      expect(info.country).toBeNull();
    }
  });

  it('reports a country as a name, not the raw two-letter code', async () => {
    // ipinfo's standard endpoint returns `country: "US"`. Rendering that raw put
    // "US" where the server card expects "United States", so the agent resolves
    // it through Intl before returning.
    const res = await fetch(`${BASE}/api/v1/network/ip-info?ip=8.8.8.8`, { headers: AUTH });
    const info = await res.json();

    if (info.country !== null) {
      expect(info.country.length).toBeGreaterThan(2);
      expect(info.countryCode).toMatch(/^[A-Z]{2}$/);
    }
  });

  it('splits the ASN out of the provider org string', async () => {
    // ipinfo sends one combined field: "AS15169 Google LLC". Leaving it joined
    // meant the node card printed the ASN inside the hosting provider's name.
    const res = await fetch(`${BASE}/api/v1/network/ip-info?ip=8.8.8.8`, { headers: AUTH });
    const info = await res.json();

    if (info.asn !== null) {
      expect(info.asn).toMatch(/^AS\d+$/);
      // The operator name must no longer carry the ASN prefix.
      expect(info.org ?? '').not.toMatch(/^AS\d+\s/);
    }
  });

  it('reports nothing rather than guessing for a reserved address', async () => {
    // ipinfo answers 200 with `bogon: true` and no location for reserved ranges.
    // That is "asked, nothing known" - not a provider failure, and not grounds
    // for inventing a city.
    const res = await fetch(`${BASE}/api/v1/network/ip-info?ip=0.0.0.1`, { headers: AUTH });
    expect(res.status).toBe(200);

    const info = await res.json();
    expect(info.city).toBeNull();
    expect(info.country).toBeNull();
    expect(info.latitude).toBeNull();
  });

  it('reports whether a token is configured without disclosing it', async () => {
    const info = await (await fetch(`${BASE}/api/v1/agent/info`, { headers: AUTH })).json();
    expect(typeof info.ipinfoConfigured).toBe('boolean');
    // The token is an API credential; the info endpoint must never carry it.
    expect(JSON.stringify(info)).not.toMatch(/token/i);
  });
});

describe('agent: account creation (vpsgui create)', () => {
  const PW = 'correct horse battery staple';
  const post = (body: unknown, headers: Record<string, string> = AUTH) =>
    fetch(`${BASE}/api/v1/auth/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const login = (username: string, password: string) =>
    fetch(`${BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

  it('needs the agent token, not just any request', async () => {
    const res = await post({ username: 'nobody', password: PW }, {});
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/agent token/i);
  });

  it('makes the first account on a host its owner, and opens no session', async () => {
    const res = await post({ username: 'Owner.One', password: PW });
    expect(res.status).toBe(201);
    const body = await res.json();
    // Names are stored lower-case, and nothing secret comes back.
    expect(body.user).toMatchObject({ username: 'owner.one', role: 'owner' });
    expect(JSON.stringify(body)).not.toMatch(/hash|password/i);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('makes later accounts admins unless told otherwise, and honours a role', async () => {
    const admin = await (await post({ username: 'second', password: PW })).json();
    expect(admin.user.role).toBe('admin');
    const viewer = await (await post({ username: 'watcher', password: PW, role: 'viewer' })).json();
    expect(viewer.user.role).toBe('viewer');
  });

  it('lets the new account sign in with the password it was given', async () => {
    const ok = await login('second', PW);
    expect(ok.status).toBe(200);
    expect((await ok.json()).user.username).toBe('second');
    expect((await login('second', `${PW}x`)).status).toBe(401);
  });

  it('refuses a duplicate name, case-insensitively', async () => {
    const res = await post({ username: 'SECOND', password: PW });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/already exists/);
  });

  it('refuses a weak password, a bad name and an unknown role, saying which', async () => {
    const weak = await post({ username: 'weakling', password: 'short' });
    expect(weak.status).toBe(400);
    expect((await weak.json()).error).toMatch(/at least 12/);

    const name = await post({ username: 'no spaces!', password: PW });
    expect(name.status).toBe(400);
    expect((await name.json()).error).toMatch(/Username/);

    const role = await post({ username: 'roleless', password: PW, role: 'god' });
    expect(role.status).toBe(400);
    expect((await role.json()).error).toMatch(/Role must be one of/);

    // None of the refusals left an account behind.
    expect((await login('weakling', PW)).status).toBe(401);
    expect((await login('roleless', PW)).status).toBe(401);
  });

  it('does not let a dashboard session create accounts, only the token can', async () => {
    const session = await login('second', PW);
    const cookie = (session.headers.get('set-cookie') ?? '').split(';')[0];
    expect(cookie).toMatch(/=/);
    const res = await post({ username: 'sneaky', password: PW }, { Cookie: cookie });
    expect(res.status).toBe(401);
    expect((await login('sneaky', PW)).status).toBe(401);
  });

  it('keeps every account when several are created at once', async () => {
    const names = ['par1', 'par2', 'par3', 'par4', 'par5'];
    const results = await Promise.all(names.map((n) => post({ username: n, password: PW })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    // The store is read-modify-write; without a lock the later writes would drop the earlier ones.
    for (const n of names) expect((await login(n, PW)).status, n).toBe(200);
  });

  it('stores only a salted hash, never the password', async () => {
    const raw = await fs.readFile(usersDb, 'utf-8');
    expect(raw).not.toContain(PW);
    expect(raw).toMatch(/"passwordHash"/);
  });
});
