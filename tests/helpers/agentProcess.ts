/**
 * Start a real agent in a child process, with its own account store, token file and file root, so a
 * test can change settings or burn through the failed-sign-in lockout without disturbing any other.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../agent/server.js');

export interface RunningAgent {
  base: string;
  token: string | null;
  /** Everything the agent has written to stdout and stderr so far. */
  logs(): string;
  root: string;
  usersDb: string;
  stop(): Promise<void>;
}

export interface StartOptions {
  port: number;
  /** Extra environment. `AGENT_TOKEN` is set for you unless you pass `token: null`. */
  env?: Record<string, string>;
  /** The agent token, or null to let the agent generate and persist one (to a temp file). */
  token?: string | null;
  /** Reuse these directories (to restart an agent against the same token file). */
  dir?: string;
}

export async function startAgent(opts: StartOptions): Promise<RunningAgent> {
  const token = opts.token === undefined ? `test-token-${opts.port}-0123456789abcdef0123456789` : opts.token;
  const dir = opts.dir ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-agent-iso-')));
  const root = path.join(dir, 'files');
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, 'sample.txt'), 'hello world\n', 'utf-8');
  const usersDb = path.join(dir, 'users.db');

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(opts.port),
    AGENT_HOST: '127.0.0.1',
    AGENT_FILE_ROOTS: root,
    AGENT_BACKUP_DIR: path.join(dir, 'backups'),
    AGENT_USERS_DB: usersDb,
    AGENT_TOKEN_FILE: path.join(dir, 'token'),
    ...opts.env,
  };
  delete env.AGENT_TOKEN;
  if (token !== null) env.AGENT_TOKEN = token;

  let output = '';
  const child: ChildProcess = spawn(process.execPath, [SERVER_PATH], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (d) => (output += d));
  child.stderr?.on('data', (d) => (output += d));

  const base = `http://127.0.0.1:${opts.port}`;
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      if ((await fetch(`${base}/api/v1/health`, { signal: AbortSignal.timeout(1000) })).ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) {
      child.kill();
      if (!opts.dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw new Error(`agent on ${opts.port} did not start:\n${output}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  return {
    base,
    token,
    logs: () => output,
    root,
    usersDb,
    async stop() {
      const alreadyGone = child.exitCode !== null || child.signalCode !== null;
      const exited = new Promise<void>((r) => child.once('exit', () => r()));
      if (!alreadyGone) child.kill();
      // The agent drains open requests for up to five seconds on shutdown; wait for it, not a guess.
      if (!alreadyGone) await Promise.race([exited, new Promise((r) => setTimeout(r, 7000))]);
      if (!opts.dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}
