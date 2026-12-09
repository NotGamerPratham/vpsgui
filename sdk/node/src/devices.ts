import { spawn, spawnSync } from 'child_process';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

import { configDir } from './config';

/**
 * Saved devices: the SSH side of the CLI, mirroring the VPSGUI Terminal app (minus its theme).
 *
 * One JSON file per device in `~/.vpsgui/devices/`, written 0600 inside a 0700 folder. A password
 * entered once is stored with the device and handed to OpenSSH through SSH_ASKPASS, so a saved
 * device never asks again. It never goes on a command line or into shell history. The file is
 * plain text protected by file permissions only: anyone who can read your home folder can read it,
 * so use `--key` where you can, and `--no-save-password` to be asked every time.
 */

export type Auth = 'password' | 'key';

export interface Proxy {
  kind: 'socks5' | 'http';
  host: string;
  port: number;
}

export interface Device {
  name: string;
  host: string;
  port: number;
  username: string;
  auth: Auth;
  /** Stored in plain text, 0600. Absent when the device asks every time. */
  password?: string;
  keyPath?: string;
  /** Passphrase for an encrypted key, stored like the password. */
  passphrase?: string;
  /** OpenSSH user certificate (`*-cert.pub`). */
  certPath?: string;
  /** Reach this device through another saved device (ssh -J). */
  jump?: string;
  proxy?: Proxy;
  agentForwarding?: boolean;
  /** Name of a snippet to run when an interactive session opens. */
  startup?: string;
  env?: Record<string, string>;
  /** Ask for a UTF-8 locale. */
  utf8?: boolean;
  createdAt?: string;
  lastConnected?: string;
}

export interface Snippet {
  name: string;
  command: string;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export const devicesDir = () => path.join(configDir(), 'devices');
export const keysDir = () => path.join(configDir(), 'keys');
export const knownHostsPath = () => path.join(configDir(), 'known_hosts');
const snippetsPath = () => path.join(configDir(), 'snippets.json');

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function validName(name: string): string {
  if (!NAME_RE.test(name)) {
    throw new Error(`"${name}" is not a valid name. Use letters, digits, dot, dash and underscore (max 64).`);
  }
  return name;
}

async function lockDown(file: string): Promise<void> {
  try {
    await fs.chmod(file, 0o600);
  } catch {
    /* Windows and some network filesystems have no POSIX modes. */
  }
  if (process.platform === 'win32') {
    // NTFS: drop inherited access and leave only the current user.
    const user = process.env.USERNAME;
    if (user) spawnSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { stdio: 'ignore' });
  }
}

async function writePrivate(file: string, data: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, data, { mode: 0o600 });
  await fs.rename(tmp, file);
  await lockDown(file);
}

const deviceFile = (name: string) => path.join(devicesDir(), `${validName(name)}.json`);

export async function readDevice(name: string): Promise<Device | null> {
  try {
    return JSON.parse(await fs.readFile(deviceFile(name), 'utf8')) as Device;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`${deviceFile(name)} is not valid JSON. Fix or delete it.`);
  }
}

export async function listDevices(): Promise<Device[]> {
  let names: string[];
  try {
    names = await fs.readdir(devicesDir());
  } catch {
    return [];
  }
  const out: Device[] = [];
  for (const f of names.filter((n) => n.endsWith('.json')).sort()) {
    const d = await readDevice(f.slice(0, -5)).catch(() => null);
    if (d) out.push(d);
  }
  return out;
}

export async function saveDevice(device: Device): Promise<void> {
  checkDevice(device);
  await writePrivate(deviceFile(device.name), JSON.stringify(device, null, 2) + '\n');
}

export async function removeDevice(name: string): Promise<boolean> {
  try {
    await fs.unlink(deviceFile(name));
    return true;
  } catch {
    return false;
  }
}

/** ssh runs ProxyCommand through the shell, so a proxy host is only ever a hostname or an IP address. */
export function checkProxyHost(host: string): void {
  if (!/^[A-Za-z0-9.-]+$/.test(host) && !/^\[[0-9A-Fa-f:.]+\]$/.test(host)) {
    throw new Error(`"${host}" is not a valid proxy host.`);
  }
}

export function checkDevice(d: Device): void {
  validName(d.name);
  if (!d.host.trim()) throw new Error('A device needs a host.');
  if (!Number.isInteger(d.port) || d.port < 1 || d.port > 65535) throw new Error(`Port ${d.port} is not valid.`);
  if (!d.username.trim()) throw new Error('A device needs a username.');
  if (/[\s'"`$;&|<>]/.test(d.host)) throw new Error(`"${d.host}" is not a valid host.`);
  if (/[\s'"`$;&|<>]/.test(d.username)) throw new Error(`"${d.username}" is not a valid username.`);
  if (d.auth === 'key' && !d.keyPath) throw new Error('Key authentication needs --key <path>.');
  if (d.proxy) checkProxyHost(d.proxy.host);
}

export async function readSnippets(): Promise<Snippet[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(snippetsPath(), 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function writeSnippets(list: Snippet[]): Promise<void> {
  await writePrivate(snippetsPath(), JSON.stringify(list, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

/** `socks5://host:1080` or `http://host:3128`. */
export function parseProxy(input: string): Proxy {
  const m = /^(socks5|http):\/\/([^:/\s]+):(\d{1,5})$/i.exec(input.trim());
  if (!m) throw new Error('Proxy looks like socks5://host:1080 or http://host:3128.');
  checkProxyHost(m[2]);
  return { kind: m[1].toLowerCase() as Proxy['kind'], host: m[2], port: Number(m[3]) };
}

/** `A=1,B=two` into a record. */
export function parseEnv(input: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const pair of input.split(',').map((s) => s.trim()).filter(Boolean)) {
    const eq = pair.indexOf('=');
    if (eq < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(pair.slice(0, eq))) {
      throw new Error(`"${pair}" is not NAME=value.`);
    }
    env[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return env;
}

export function expandHome(p: string): string {
  return p === '~' ? os.homedir() : p.startsWith('~/') || p.startsWith('~\\') ? path.join(os.homedir(), p.slice(2)) : p;
}

// ---------------------------------------------------------------------------
// Building the ssh command line
// ---------------------------------------------------------------------------

/** Follow `jump` links outwards. Chains are capped at three hops and may not loop. */
export function jumpChain(device: Device, all: Device[]): Device[] {
  const chain: Device[] = [];
  const seen = new Set([device.name]);
  let cur = device;
  while (cur.jump) {
    if (seen.has(cur.jump)) throw new Error(`Jump hosts loop back to "${cur.jump}".`);
    const next = all.find((d) => d.name === cur.jump);
    if (!next) throw new Error(`"${cur.name}" jumps through "${cur.jump}", which is not a saved device.`);
    chain.unshift(next);
    seen.add(next.name);
    cur = next;
    if (chain.length > 3) throw new Error('Jump chains are limited to three hops.');
  }
  return chain;
}

export interface BuildOptions {
  /** Remote command. Absent for an interactive shell. */
  command?: string;
  /** Allocate a terminal (default: true when there is no command). */
  tty?: boolean;
  /** Extra forwards: `-L`, `-R` or `-D` specs, e.g. ['-L','8080:localhost:80']. */
  forwards?: string[];
  /** No remote command, just forwards. */
  noShell?: boolean;
  /** Snippet commands, resolved by the caller, to run before the interactive shell. */
  startup?: string;
  verbose?: boolean;
}

/** Options shared by ssh, scp and sftp. `portFlag` differs: ssh -p, scp -P. */
export function commonArgs(device: Device, all: Device[], portFlag: '-p' | '-P'): string[] {
  const chain = jumpChain(device, all);
  const hops = [...chain, device];
  const args: string[] = [
    portFlag, String(device.port),
    '-o', `UserKnownHostsFile=${knownHostsPath()}`,
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=4',
  ];

  if (hops.some((h) => h.auth === 'password')) {
    args.push('-o', 'PreferredAuthentications=publickey,password,keyboard-interactive');
    if (!hops.some((h) => h.auth === 'key')) args.push('-o', 'PubkeyAuthentication=no');
    args.push('-o', 'NumberOfPasswordPrompts=1');
  }

  const keys = [...new Set(hops.filter((h) => h.auth === 'key' && h.keyPath).map((h) => expandHome(h.keyPath!)))];
  for (const k of keys) args.push('-i', k);
  if (keys.length) args.push('-o', 'IdentitiesOnly=yes');
  for (const h of hops) if (h.certPath) args.push('-o', `CertificateFile=${expandHome(h.certPath)}`);

  if (chain.length) {
    args.push('-J', chain.map((h) => `${h.username}@${h.host}:${h.port}`).join(','));
  }
  if (device.proxy) {
    if (chain.length) throw new Error('A proxy together with a jump host is not supported here. Put the proxy on the first jump host instead.');
    const mode = device.proxy.kind === 'socks5' ? '5' : 'connect';
    args.push('-o', `ProxyCommand=nc -X ${mode} -x ${device.proxy.host}:${device.proxy.port} %h %p`);
  }
  if (device.agentForwarding) args.push('-A');

  const env: Record<string, string> = { ...(device.env || {}) };
  if (device.utf8) {
    env.LANG = env.LANG || 'C.UTF-8';
    env.LC_CTYPE = env.LC_CTYPE || 'C.UTF-8';
  }
  for (const [k, v] of Object.entries(env)) args.push('-o', `SetEnv=${k}=${v}`);
  return args;
}

export function sshArgs(device: Device, all: Device[], opts: BuildOptions = {}): string[] {
  const args = commonArgs(device, all, '-p');
  if (opts.verbose) args.push('-v');
  for (const f of opts.forwards || []) args.push(f);
  if (opts.noShell) args.push('-N');
  args.push(`${device.username}@${device.host}`);

  if (opts.noShell) return args;
  if (opts.command) {
    if (opts.tty) args.splice(args.length - 1, 0, '-t');
    args.push(opts.command);
  } else if (opts.startup) {
    // Run the startup snippet, then hand over to a login shell.
    args.splice(args.length - 1, 0, '-t');
    args.push(`${opts.startup}; exec "\${SHELL:-/bin/sh}" -l`);
  }
  return args;
}

/** `user@host:path` for scp/sftp. Hosts with a colon (IPv6) are bracketed. */
export function remoteSpec(device: Device, remotePath: string): string {
  const host = device.host.includes(':') ? `[${device.host}]` : device.host;
  return `${device.username}@${host}:${remotePath}`;
}

// ---------------------------------------------------------------------------
// Passwords without prompts
// ---------------------------------------------------------------------------

/**
 * OpenSSH asks a program named by SSH_ASKPASS for each secret. This writes a tiny launcher and a
 * node script into the config folder; the passwords themselves travel only in the child's
 * environment (a JSON map keyed `user@host`), never as arguments.
 */
export async function askpassEnv(device: Device, all: Device[]): Promise<NodeJS.ProcessEnv> {
  const hops = [...jumpChain(device, all), device];
  const secrets: Record<string, string> = {};
  for (const h of hops) {
    if (h.auth === 'password' && h.password) secrets[`${h.username}@${h.host}`] = h.password;
    if (h.auth === 'key' && h.passphrase && h.keyPath) secrets[`key:${path.basename(expandHome(h.keyPath))}`] = h.passphrase;
  }
  if (Object.keys(secrets).length === 0) return {};

  const dir = configDir();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const script = path.join(dir, 'askpass.js');
  await fs.writeFile(
    script,
    [
      "const s = JSON.parse(process.env.VPSGUI_ASKPASS_SECRETS || '{}');",
      "const p = process.argv[2] || '';",
      "let m = /([^\\s@'`]+@[^\\s'`:]+)(?::\\d+)?'?s? password/i.exec(p) || /([^\\s@'`]+@[^\\s'`:]+)/.exec(p);",
      "const key = /passphrase for key '([^']+)'/i.exec(p);",
      "let v;",
      "if (key) v = s['key:' + key[1].split(/[\\\\/]/).pop()];",
      "else if (m) v = s[m[1]];",
      "if (v === undefined) process.exit(1);",
      "process.stdout.write(v + '\\n');",
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  const launcher = path.join(dir, process.platform === 'win32' ? 'askpass.cmd' : 'askpass.sh');
  const body =
    process.platform === 'win32'
      ? `@echo off\r\n"${process.execPath}" "%~dp0askpass.js" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/askpass.js" "$@"\n`;
  await fs.writeFile(launcher, body, { mode: 0o700 });

  return {
    SSH_ASKPASS: launcher,
    SSH_ASKPASS_REQUIRE: 'force',
    VPSGUI_ASKPASS_SECRETS: JSON.stringify(secrets),
    // Older OpenSSH only consults SSH_ASKPASS when DISPLAY is set and there is no tty.
    DISPLAY: process.env.DISPLAY || 'vpsgui:0',
  };
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

export function findBinary(name: string): string | null {
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
  return probe.status === 0 ? probe.stdout.split(/\r?\n/)[0].trim() : null;
}

/** Run an OpenSSH tool for a device with the password supplied, inheriting the terminal. */
export async function runTool(tool: 'ssh' | 'scp' | 'sftp', device: Device, all: Device[], args: string[]): Promise<number> {
  if (!findBinary(tool)) {
    throw new Error(`"${tool}" is not installed. Install the OpenSSH client (Windows: Settings > Optional features > OpenSSH Client).`);
  }
  await fs.mkdir(configDir(), { recursive: true, mode: 0o700 });
  const env = { ...process.env, ...(await askpassEnv(device, all)) };
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(tool, args, { stdio: 'inherit', env });
    child.on('error', reject);
    child.on('close', (c) => resolve(c ?? 1));
  });
  if (code === 0) {
    device.lastConnected = new Date().toISOString();
    await saveDevice(device).catch(() => undefined);
  }
  return code;
}
