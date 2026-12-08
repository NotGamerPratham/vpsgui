#!/usr/bin/env node
import * as readline from 'readline';
import { Writable } from 'stream';

import { VpsguiClient, VpsguiError } from './client';
import type { AccountRole } from './types';
import {
  Config,
  configPath,
  loadCredentials,
  normaliseUrl,
  readConfig,
  resolveProfileName,
  writeConfig,
} from './config';
import * as dev from './devices';
import { promises as fsp } from 'fs';
import { spawnSync } from 'child_process';
import * as nodePath from 'path';

/**
 * The `vpsgui` command.
 *
 * A deliberately small surface: sign in once, then run the handful of things an
 * operator wants from a terminal without opening the dashboard. Anything richer
 * belongs in a script against the SDK, which is what this shares its config
 * with.
 */

const VERSION = '1.4.0';

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

// Respect NO_COLOR, and never emit escapes when piped - `vpsgui ps | grep` and
// `vpsgui status > log` should produce plain text.
const useColor = process.stdout.isTTY === true && !process.env.NO_COLOR;
const ESC = String.fromCharCode(27);
const paint = (code: string) => (s: string) => (useColor ? ESC + '[' + code + 'm' + s + ESC + '[0m' : s);

const bold = paint('1');
const dim = paint('2');
const red = paint('31');
const green = paint('32');
const yellow = paint('33');
const cyan = paint('36');

function out(line = ''): void {
  process.stdout.write(line + '\n');
}

/** Errors go to stderr so they survive a pipe and do not corrupt parsed output. */
function fail(message: string, hint?: string): never {
  process.stderr.write(`${red('error')} ${message}\n`);
  if (hint) process.stderr.write(`${dim(hint)}\n`);
  process.exit(1);
}

function table(rows: string[][]): void {
  if (rows.length === 0) return;
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => (r[i] || '').length)));
  rows.forEach((row, rowIndex) => {
    const line = row
      .map((cell, i) => (i === row.length - 1 ? cell : (cell || '').padEnd(widths[i])))
      .join('  ');
    out(rowIndex === 0 ? bold(line) : line);
  });
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/**
 * Read a secret without echoing it.
 *
 * A muted writable swallows the keystrokes readline would otherwise echo, so
 * the token never lands in a screen recording or a shoulder-surfer's view. It
 * cannot reach the shell history either, which is the main reason this is a
 * prompt rather than an argument.
 */
function promptSecret(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    // Piped input (`echo $TOKEN | vpsgui login`) has nothing to echo anyway.
    return prompt('');
  }

  const muted = new Writable({
    write(chunk, encoding, callback) {
      // Let the question itself through; suppress everything typed after it.
      if (!(muted as unknown as { muting: boolean }).muting) process.stdout.write(chunk, encoding);
      callback();
    },
  });

  const rl = readline.createInterface({ input: process.stdin, output: muted, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
    (muted as unknown as { muting: boolean }).muting = true;
  });
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

interface Args {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const eq = body.indexOf('=');
    if (eq !== -1) {
      flags[body.slice(0, eq)] = body.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      flags[body] = argv[++i];
    } else {
      flags[body] = true;
    }
  }

  return { command: positional.shift() || 'help', positional, flags };
}

function flagString(args: Args, name: string): string | undefined {
  const value = args.flags[name];
  return typeof value === 'string' ? value : undefined;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

async function connect(args: Args): Promise<VpsguiClient> {
  const creds = await loadCredentials(flagString(args, 'profile'));
  if (!creds) {
    fail('Not signed in.', 'Run: vpsgui login');
  }
  return new VpsguiClient({ baseUrl: creds.url, token: creds.token });
}

/** Translate agent failures into something an operator can act on. */
function describe(e: unknown): { message: string; hint?: string } {
  if (e instanceof VpsguiError) {
    if (e.status === 401) {
      return { message: 'The agent rejected the token (401).', hint: 'Run: vpsgui login' };
    }
    // 403 means two unrelated things. Path confinement is by far the more common
    // one, and telling someone to sign in again when the real problem is that
    // /etc is not a configured root sends them down the wrong path entirely.
    if (e.status === 403) {
      if (/root/i.test(e.message)) {
        return {
          message: e.message,
          hint: 'Run `vpsgui whoami` to see which paths this agent allows.',
        };
      }
      return { message: `${e.message} (403)`, hint: 'If this is unexpected, run: vpsgui login' };
    }
    if (e.status === 429) {
      return { message: 'Locked out after repeated failed attempts. Wait a few minutes.' };
    }
    if (e.status === 404) {
      return {
        message: `${e.endpoint} does not exist on this agent (404).`,
        hint: 'The agent is probably older than this CLI. Re-run the installer on the host: sudo ./run.sh',
      };
    }
    if (e.status === 0) {
      return {
        message: `Could not reach the agent: ${e.message}`,
        hint: 'Check the URL, that the agent is running, and that the port is open.',
      };
    }
    return { message: `${e.message} (${e.status})` };
  }
  return { message: e instanceof Error ? e.message : String(e) };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/**
 * Save credentials for a host, after proving they work.
 *
 * Verifying before writing matters: a saved-but-wrong token turns every later
 * command into a 401 that looks like the agent is broken, and the operator has
 * no way to tell which of the two values they got wrong.
 */
async function cmdLogin(args: Args): Promise<void> {
  const profileName = flagString(args, 'profile') || 'default';

  const rawUrl = args.positional[0] || flagString(args, 'url') || (await prompt('Agent URL: '));
  let url: string;
  try {
    url = normaliseUrl(rawUrl);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }

  // --token exists for automation, but it lands in shell history, so the
  // interactive path stays the default and the docs only show that one.
  let token = flagString(args, 'token') || process.env.VPSGUI_AGENT_TOKEN || '';
  if (!token) {
    out(dim('The agent token is in /opt/vpsgui/agent/agent.env on the host. It grants root-equivalent control.'));
    token = await promptSecret('Agent token: ');
  }
  if (!token) fail('No token entered.');

  out(dim(`Verifying ${url}...`));
  const client = new VpsguiClient({ baseUrl: url, token });

  let info;
  try {
    info = await client.info();
  } catch (e) {
    const { message, hint } = describe(e);
    fail(message, hint);
  }

  // Nice-to-have; a host that answers /agent/info but not /node is still usable.
  let hostname: string | undefined;
  try {
    hostname = (await client.nodes.get()).name;
  } catch {
    hostname = undefined;
  }

  const config = await readConfig();
  config.profiles[profileName] = {
    url,
    token,
    hostname,
    agentVersion: info.version,
    savedAt: new Date().toISOString(),
  };
  config.current = profileName;
  await writeConfig(config);

  out();
  out(`${green('Signed in')} to ${bold(hostname || url)}`);
  out(`${dim('agent')}    ${info.version} on ${info.platform}`);
  out(`${dim('profile')}  ${profileName}`);
  // NTFS ignores POSIX modes, so only claim the file is locked down where
  // that is actually true.
  const modeNote = process.platform === 'win32' ? '' : dim(' (mode 0600)');
  out(`${dim('saved')}    ${configPath()}${modeNote}`);
  if (!info.shellEnabled) {
    out(dim('Shell execution is disabled on this agent, so `vpsgui exec` will not work.'));
  }
}

async function cmdLogout(args: Args): Promise<void> {
  const config = await readConfig();
  const name = resolveProfileName(config, flagString(args, 'profile'));

  if (args.flags.all) {
    const count = Object.keys(config.profiles).length;
    config.profiles = {};
    config.current = 'default';
    await writeConfig(config);
    out(`Removed ${count} profile${count === 1 ? '' : 's'}.`);
    return;
  }

  if (!config.profiles[name]) {
    out(`No profile named "${name}".`);
    return;
  }

  delete config.profiles[name];
  if (config.current === name) {
    config.current = Object.keys(config.profiles)[0] || 'default';
  }
  await writeConfig(config);
  out(`Removed profile "${name}".`);
  out(dim('The token is gone from this machine. It is still valid on the host - rotate it there if it leaked.'));
}

async function cmdWhoami(args: Args): Promise<void> {
  const creds = await loadCredentials(flagString(args, 'profile'));
  if (!creds) {
    out('Not signed in.');
    out(dim('Run: vpsgui login'));
    process.exitCode = 1;
    return;
  }

  out(`${dim('url')}     ${creds.url}`);
  out(`${dim('source')}  ${creds.source}`);

  const client = new VpsguiClient({ baseUrl: creds.url, token: creds.token });
  try {
    const [info, node] = await Promise.all([client.info(), client.nodes.get()]);
    out(`${dim('host')}    ${node.name}`);
    out(`${dim('agent')}   ${info.version} on ${info.platform}`);
    out(`${dim('roots')}   ${info.fileRoots.join(', ')}`);
    out(green('Token accepted.'));
  } catch (e) {
    const { message, hint } = describe(e);
    out(`${yellow('Saved, but not working:')} ${message}`);
    if (hint) out(dim(hint));
    process.exitCode = 1;
  }
}

async function cmdProfiles(): Promise<void> {
  const config: Config = await readConfig();
  const names = Object.keys(config.profiles);
  if (names.length === 0) {
    out('No profiles. Run: vpsgui login');
    return;
  }

  const rows = [['', 'PROFILE', 'HOST', 'URL', 'AGENT']];
  for (const name of names) {
    const p = config.profiles[name];
    rows.push([
      name === config.current ? '*' : ' ',
      name,
      p.hostname || '-',
      p.url,
      p.agentVersion || '-',
    ]);
  }
  table(rows);
}

async function cmdUse(args: Args): Promise<void> {
  const name = args.positional[0];
  if (!name) fail('Which profile?', 'Usage: vpsgui use <profile>');

  const config = await readConfig();
  if (!config.profiles[name]) {
    fail(`No profile named "${name}".`, `Known: ${Object.keys(config.profiles).join(', ') || 'none'}`);
  }
  config.current = name;
  await writeConfig(config);
  out(`Now using "${name}" (${config.profiles[name].hostname || config.profiles[name].url}).`);
}

function bar(percent: number): string {
  const width = 20;
  const filled = Math.max(0, Math.min(width, Math.round((percent / 100) * width)));
  const glyph = '#'.repeat(filled) + '-'.repeat(width - filled);
  const colour = percent >= 90 ? red : percent >= 70 ? yellow : green;
  return colour(glyph);
}

async function cmdStatus(args: Args): Promise<void> {
  const client = await connect(args);
  try {
    const [node, telemetry, health] = await Promise.all([
      client.nodes.get(),
      client.system.telemetry(),
      client.nodes.health(),
    ]);

    const uptimeHours = Math.floor(node.os.uptimeSeconds / 3600);
    const uptime =
      uptimeHours >= 24
        ? `${Math.floor(uptimeHours / 24)}d ${uptimeHours % 24}h`
        : `${uptimeHours}h`;

    out(bold(node.name));
    out(dim(`${node.os.name} ${node.os.version} - kernel ${node.os.kernel} - up ${uptime}`));
    out();
    out(`cpu   ${bar(telemetry.cpuPercent)} ${String(telemetry.cpuPercent).padStart(3)}%  ${dim(`${node.hardware.cpuCores} cores`)}`);
    out(`mem   ${bar(telemetry.ramPercent)} ${String(telemetry.ramPercent).padStart(3)}%  ${dim(`${node.hardware.ramGb} GB`)}`);
    out(`disk  ${bar(telemetry.diskPercent)} ${String(telemetry.diskPercent).padStart(3)}%  ${dim(`${node.hardware.diskGb} GB`)}`);

    const failing = health.filter((h) => h.status !== 'green');
    if (failing.length > 0) {
      out();
      out(bold('Checks needing attention'));
      for (const check of failing) {
        const mark = check.status === 'red' ? red('x') : yellow('!');
        out(`  ${mark} ${check.name}${check.message ? dim(` - ${check.message}`) : ''}`);
      }
    }
  } catch (e) {
    const { message, hint } = describe(e);
    fail(message, hint);
  }
}

async function cmdPs(args: Args): Promise<void> {
  const client = await connect(args);
  try {
    const containers = await client.docker.listContainers();
    if (containers.length === 0) {
      out('No containers.');
      return;
    }
    const rows = [['NAME', 'IMAGE', 'STATUS', 'CPU', 'MEM']];
    for (const c of containers) {
      rows.push([
        c.name,
        c.image,
        c.status,
        c.cpuPercent == null ? '-' : `${c.cpuPercent}%`,
        c.memoryUsageMb ? `${c.memoryUsageMb} MB` : '-',
      ]);
    }
    table(rows);
  } catch (e) {
    const { message, hint } = describe(e);
    fail(message, hint);
  }
}

async function cmdExec(args: Args): Promise<void> {
  const command = args.positional.join(' ');
  if (!command) fail('Nothing to run.', 'Usage: vpsgui exec "systemctl status nginx"');

  const client = await connect(args);
  try {
    const result = await client.terminal.exec(command);
    if (result.output) process.stdout.write(result.output.endsWith('\n') ? result.output : result.output + '\n');
    // Mirror the remote command's disposition, so `vpsgui exec ... && next`
    // behaves the way it would over ssh.
    if (!result.success) process.exitCode = 1;
  } catch (e) {
    const { message, hint } = describe(e);
    fail(message, hint);
  }
}

async function cmdLs(args: Args): Promise<void> {
  const target = args.positional[0] || '/';
  const client = await connect(args);
  try {
    const items = await client.files.list(target);
    if (items.length === 0) {
      out(dim('(empty)'));
      return;
    }
    const rows = [['TYPE', 'SIZE', 'MODIFIED', 'NAME']];
    for (const item of items) {
      rows.push([
        item.type === 'directory' ? 'dir' : 'file',
        item.type === 'directory' ? '-' : String(item.size ?? '-'),
        item.modifiedAt
          ? new Date(item.modifiedAt).toISOString().slice(0, 16).replace('T', ' ')
          : '-',
        item.type === 'directory' ? cyan(item.name) : item.name,
      ]);
    }
    table(rows);
  } catch (e) {
    const { message, hint } = describe(e);
    fail(message, hint);
  }
}

async function cmdHealth(args: Args): Promise<void> {
  const client = await connect(args);
  try {
    const checks = await client.nodes.health();
    const rows = [['', 'CHECK', 'DETAIL']];
    for (const check of checks) {
      const mark =
        check.status === 'green' ? green('ok') : check.status === 'red' ? red('fail') : yellow('warn');
      rows.push([mark, check.name, check.message || '']);
    }
    table(rows);
    // A red check is a real problem on the host, so exit non-zero and let a
    // monitoring cron treat `vpsgui health` as a probe.
    if (checks.some((c) => c.status === 'red')) process.exitCode = 1;
  } catch (e) {
    const { message, hint } = describe(e);
    fail(message, hint);
  }
}

const ROLES = ['owner', 'admin', 'devops', 'developer', 'viewer'];

/**
 * Create a dashboard account: `vpsgui create <username> [password]`.
 *
 * The password is optional on purpose. Given on the command line it works (that is the quick form),
 * but it lands in shell history and the process list, so the command says so and the docs lead with
 * the prompt, which asks twice and echoes nothing.
 */
async function cmdCreate(args: Args): Promise<void> {
  const creds = await loadCredentials(flagString(args, 'profile'));
  if (!creds) fail('Not signed in.', 'Run: vpsgui login');

  const username = (args.positional[0] || (await prompt('Username: '))).trim();
  if (!username) fail('No username entered.');

  const role = flagString(args, 'role');
  if (role !== undefined && !ROLES.includes(role)) {
    fail(`Role must be one of: ${ROLES.join(', ')}`);
  }

  let password = args.positional[1];
  if (password !== undefined) {
    process.stderr.write(
      `${yellow('note')} ${dim('A password on the command line stays in shell history. Leave it off to be asked instead.')}\n`,
    );
  } else {
    password = await promptSecret('Password: ');
    if (process.stdin.isTTY) {
      const again = await promptSecret('Repeat password: ');
      if (again !== password) fail('The two passwords do not match.');
    }
  }
  if (!password) fail('No password entered.');

  // The password travels to the agent over whatever URL the profile uses. Plain HTTP to another
  // machine means it crosses the network readable, which is worth a line before it happens.
  const host = new URL(creds.url).hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (creds.url.startsWith('http://') && !local) {
    process.stderr.write(
      `${yellow('warning')} ${creds.url} is plain HTTP, so this password crosses the network unencrypted. ` +
        `Prefer https, or an SSH tunnel.\n`,
    );
  }

  const client = new VpsguiClient({ baseUrl: creds.url, token: creds.token });
  try {
    const account = await client.accounts.create({
      username,
      password,
      ...(role ? { role: role as AccountRole } : {}),
    });
    out(`${green('Created')} account ${bold(account.username)} ${dim(`(${account.role})`)}`);
    out(`${dim('dashboard')}  ${creds.url.replace(/\/api\/v1$/, '')}/`);
  } catch (e) {
    const { message, hint } = describe(e);
    fail(message, hint);
  }
}

// ---------------------------------------------------------------------------
// Devices: saved SSH hosts, the Terminal app's features from the command line
// ---------------------------------------------------------------------------

async function needDevice(name: string | undefined): Promise<{ device: dev.Device; all: dev.Device[] }> {
  if (!name) fail('Which device?', 'List them with: vpsgui device ls');
  const all = await dev.listDevices();
  const device = all.find((d) => d.name === name);
  if (!device) {
    fail(`No saved device named "${name}".`, `Saved: ${all.map((d) => d.name).join(', ') || 'none'}. Add one with: vpsgui device add ${name} --host <host>`);
  }
  return { device, all };
}

/** Apply add/edit flags onto a device. Shared so `device edit` accepts exactly what `device add` does. */
async function applyDeviceFlags(d: dev.Device, args: Args): Promise<void> {
  const host = flagString(args, 'host');
  if (host) {
    // Accept user@host:port in one go.
    const m = /^(?:([^@\s]+)@)?(\[[^\]]+\]|[^:\s]+)(?::(\d{1,5}))?$/.exec(host);
    if (!m) fail(`"${host}" is not a host. Use host, user@host or user@host:port.`);
    if (m[1]) d.username = m[1];
    d.host = m[2].replace(/^\[|\]$/g, '');
    if (m[3]) d.port = Number(m[3]);
  }
  const user = flagString(args, 'user');
  if (user) d.username = user;
  const port = flagString(args, 'port');
  if (port) d.port = Number(port);

  const key = flagString(args, 'key');
  if (key) {
    d.auth = 'key';
    d.keyPath = key;
    delete d.password;
  }
  const cert = flagString(args, 'cert');
  if (cert) d.certPath = cert;
  const pass = flagString(args, 'password');
  if (pass !== undefined || args.flags.password === true) {
    d.auth = 'password';
    delete d.keyPath;
    if (args.flags['no-save-password']) delete d.password;
    else d.password = pass || (await promptSecret(`Password for ${d.username}@${d.host}: `));
    if (!d.password && !args.flags['no-save-password']) fail('No password entered.');
  }
  const passphrase = args.flags.passphrase;
  if (passphrase !== undefined) {
    d.passphrase = typeof passphrase === 'string' ? passphrase : await promptSecret(`Passphrase for ${d.keyPath || 'the key'}: `);
  }
  const jump = flagString(args, 'jump');
  if (jump !== undefined) {
    if (jump === 'none') delete d.jump;
    else d.jump = jump;
  }
  const proxy = flagString(args, 'proxy');
  if (proxy !== undefined) {
    if (proxy === 'none') delete d.proxy;
    else d.proxy = dev.parseProxy(proxy);
  }
  if (args.flags['agent-forwarding'] !== undefined) d.agentForwarding = args.flags['agent-forwarding'] !== 'false';
  if (args.flags.utf8 !== undefined) d.utf8 = args.flags.utf8 !== 'false';
  const startup = flagString(args, 'startup');
  if (startup !== undefined) {
    if (startup === 'none') delete d.startup;
    else d.startup = startup;
  }
  const env = flagString(args, 'env');
  if (env !== undefined) d.env = env === 'none' ? undefined : { ...(d.env || {}), ...dev.parseEnv(env) };
}

async function cmdDevice(args: Args): Promise<void> {
  const sub = args.positional.shift() || 'ls';
  const name = args.positional[0];

  switch (sub) {
    case 'add': {
      if (!name) fail('Name the device.', 'Usage: vpsgui device add <name> --host user@host[:port] [--password | --key <path>]');
      if (await dev.readDevice(name)) fail(`"${name}" already exists.`, `Change it with: vpsgui device edit ${name} ...`);
      const d: dev.Device = {
        name: dev.validName(name),
        host: '',
        port: 22,
        username: process.env.USER || process.env.USERNAME || 'root',
        auth: 'password',
        createdAt: new Date().toISOString(),
      };
      await applyDeviceFlags(d, args);
      if (!d.host) fail('Which host?', 'Pass --host user@host[:port]');
      // Nothing chosen: ask once, here, and never again.
      if (d.auth === 'password' && !d.password && !args.flags['no-save-password']) {
        d.password = await promptSecret(`Password for ${d.username}@${d.host} (saved, asked once): `);
        if (!d.password) fail('No password entered.', 'Use --no-save-password to be asked on every connection instead.');
      }
      await dev.saveDevice(d);
      out(`${green('Saved')} ${bold(d.name)}  ${dim(`${d.username}@${d.host}:${d.port}`)}`);
      out(dim(`stored in ${nodePath.join(dev.devicesDir(), d.name + '.json')}${process.platform === 'win32' ? '' : ' (mode 0600)'}`));
      out(`Connect with: ${bold(`vpsgui ssh ${d.name}`)}`);
      return;
    }
    case 'edit': {
      const { device } = await needDevice(name);
      await applyDeviceFlags(device, args);
      await dev.saveDevice(device);
      out(`${green('Updated')} ${bold(device.name)}`);
      return;
    }
    case 'rename': {
      const to = args.positional[1];
      const { device } = await needDevice(name);
      if (!to) fail('New name?', 'Usage: vpsgui device rename <old> <new>');
      if (await dev.readDevice(to)) fail(`"${to}" already exists.`);
      await dev.removeDevice(device.name);
      device.name = dev.validName(to);
      await dev.saveDevice(device);
      const others = await dev.listDevices();
      for (const o of others.filter((x) => x.jump === name)) {
        o.jump = to;
        await dev.saveDevice(o);
      }
      out(`Renamed to ${bold(to)}.`);
      return;
    }
    case 'rm':
    case 'remove': {
      const { device, all } = await needDevice(name);
      const users = all.filter((d) => d.jump === device.name).map((d) => d.name);
      if (users.length) fail(`${users.join(', ')} jump through "${device.name}".`, 'Change those first: vpsgui device edit <name> --jump none');
      await dev.removeDevice(device.name);
      out(`Removed "${device.name}". The password went with it.`);
      return;
    }
    case 'show': {
      const { device } = await needDevice(name);
      const row = (k: string, v: unknown) => v !== undefined && v !== '' && out(`${dim(k.padEnd(10))} ${v}`);
      row('name', bold(device.name));
      row('address', `${device.username}@${device.host}:${device.port}`);
      row('auth', device.auth === 'key' ? `key ${device.keyPath}${device.passphrase ? ' (passphrase saved)' : ''}` : device.password ? 'password (saved)' : 'password (asks each time)');
      row('cert', device.certPath);
      row('jump', device.jump);
      row('proxy', device.proxy && `${device.proxy.kind}://${device.proxy.host}:${device.proxy.port}`);
      row('agent fwd', device.agentForwarding ? 'on' : undefined);
      row('startup', device.startup);
      row('env', device.env && Object.entries(device.env).map(([k, v]) => `${k}=${v}`).join(' '));
      row('utf-8', device.utf8 ? 'on' : undefined);
      row('last used', device.lastConnected);
      return;
    }
    case 'ls':
    case 'list': {
      const all = await dev.listDevices();
      if (all.length === 0) {
        out('No devices. Add one: vpsgui device add <name> --host user@host');
        return;
      }
      const rows = [['NAME', 'ADDRESS', 'AUTH', 'VIA', 'LAST USED']];
      for (const d of all) {
        rows.push([
          d.name,
          `${d.username}@${d.host}${d.port === 22 ? '' : ':' + d.port}`,
          d.auth === 'key' ? 'key' : d.password ? 'password*' : 'password',
          d.jump || (d.proxy ? d.proxy.kind : '-'),
          d.lastConnected ? d.lastConnected.slice(0, 16).replace('T', ' ') : '-',
        ]);
      }
      table(rows);
      out(dim('* saved: never asked again'));
      return;
    }
    default:
      fail(`Unknown device command "${sub}".`, 'add, edit, rename, rm, show, ls');
  }
}

async function startupFor(device: dev.Device): Promise<string | undefined> {
  if (!device.startup) return undefined;
  const snip = (await dev.readSnippets()).find((s) => s.name === device.startup);
  if (!snip) fail(`The startup snippet "${device.startup}" does not exist.`, 'Create it with: vpsgui snippet add ' + device.startup + ' "<command>"');
  return snip.command;
}

async function cmdSsh(args: Args): Promise<void> {
  const { device, all } = await needDevice(args.positional[0]);
  const command = args.positional.slice(1).join(' ') || undefined;
  const sshArgs = dev.sshArgs(device, all, {
    command,
    tty: args.flags.tty === true,
    startup: command ? undefined : await startupFor(device),
    verbose: args.flags.verbose === true,
  });
  process.exitCode = await dev.runTool('ssh', device, all, sshArgs);
}

async function cmdForward(args: Args): Promise<void> {
  const { device, all } = await needDevice(args.positional[0]);
  const forwards: string[] = [];
  const local = flagString(args, 'local');
  const remote = flagString(args, 'remote');
  const socks = flagString(args, 'socks');
  if (local) forwards.push('-L', local);
  if (remote) forwards.push('-R', remote);
  if (socks) forwards.push('-D', socks);
  if (forwards.length === 0) {
    fail('Nothing to forward.', 'Use --local 8080:localhost:80, --remote 9000:localhost:3000 or --socks 1080');
  }
  out(dim('Forwarding. Press Ctrl+C to stop.'));
  process.exitCode = await dev.runTool('ssh', device, all, dev.sshArgs(device, all, { forwards, noShell: true }));
}

/** `device:path` becomes `user@host:path`; plain paths are local. Exactly one device may appear. */
async function cmdScp(args: Args): Promise<void> {
  const all = await dev.listDevices();
  let target: dev.Device | undefined;
  const mapped = args.positional.map((a) => {
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*):(.*)$/.exec(a);
    const d = m && all.find((x) => x.name === m[1]);
    if (!m || !d || /^[A-Za-z]$/.test(m[1])) return a; // not a device (also leaves C:\\ paths alone)
    if (target && target.name !== d.name) fail('Copying between two devices is not supported. Copy via this machine in two steps.');
    target = d;
    return dev.remoteSpec(d, m[2] || '.');
  });
  if (!target || mapped.length < 2) fail('Usage: vpsgui scp <device>:<path> <local> | vpsgui scp <local> <device>:<path>');
  const extra = args.flags.recursive || args.flags.r ? ['-r'] : [];
  process.exitCode = await dev.runTool('scp', target, all, [...dev.commonArgs(target, all, '-P'), ...extra, ...mapped]);
}

async function cmdSftp(args: Args): Promise<void> {
  const { device, all } = await needDevice(args.positional[0]);
  process.exitCode = await dev.runTool('sftp', device, all, [...dev.commonArgs(device, all, '-P'), `${device.username}@${device.host}`]);
}

async function cmdSnippet(args: Args): Promise<void> {
  const sub = args.positional.shift() || 'ls';
  const list = await dev.readSnippets();
  switch (sub) {
    case 'add': {
      const [name, ...rest] = args.positional;
      const command = rest.join(' ');
      if (!name || !command) fail('Usage: vpsgui snippet add <name> "<command>"');
      const next = list.filter((s) => s.name !== dev.validName(name)).concat({ name, command });
      await dev.writeSnippets(next);
      out(`${green('Saved')} snippet ${bold(name)}`);
      return;
    }
    case 'rm': {
      const name = args.positional[0];
      if (!list.some((s) => s.name === name)) fail(`No snippet "${name}".`);
      await dev.writeSnippets(list.filter((s) => s.name !== name));
      out(`Removed snippet "${name}".`);
      return;
    }
    case 'run': {
      const [name, deviceName] = args.positional;
      const snip = list.find((s) => s.name === name);
      if (!snip) fail(`No snippet "${name}".`, `Saved: ${list.map((s) => s.name).join(', ') || 'none'}`);
      const { device, all } = await needDevice(deviceName);
      process.exitCode = await dev.runTool('ssh', device, all, dev.sshArgs(device, all, { command: snip.command }));
      return;
    }
    case 'ls':
    case 'list': {
      if (list.length === 0) {
        out('No snippets. Add one: vpsgui snippet add <name> "<command>"');
        return;
      }
      table([['NAME', 'COMMAND'], ...list.map((s) => [s.name, s.command])]);
      return;
    }
    default:
      fail(`Unknown snippet command "${sub}".`, 'add, rm, run, ls');
  }
}

async function cmdKey(args: Args): Promise<void> {
  const sub = args.positional.shift() || 'ls';
  const dir = dev.keysDir();
  switch (sub) {
    case 'gen':
    case 'generate': {
      const name = args.positional[0];
      if (!name) fail('Usage: vpsgui key gen <name> [--type ed25519|ecdsa|rsa] [--bits 4096] [--passphrase]');
      dev.validName(name);
      const type = flagString(args, 'type') || 'ed25519';
      if (!['ed25519', 'ecdsa', 'rsa'].includes(type)) fail(`Key type "${type}" is not supported.`, 'ed25519, ecdsa or rsa');
      if (!dev.findBinary('ssh-keygen')) fail('ssh-keygen is not installed.', 'Install the OpenSSH client.');
      await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
      const file = nodePath.join(dir, name);
      const pass = args.flags.passphrase ? await promptSecret('Passphrase for the new key: ') : '';
      const gen = ['-q', '-t', type, '-N', pass, '-C', `vpsgui ${name}`, '-f', file];
      if (type !== 'ed25519') gen.push('-b', flagString(args, 'bits') || (type === 'rsa' ? '4096' : '384'));
      const r = spawnSync('ssh-keygen', gen, { stdio: 'inherit' });
      if (r.status !== 0) fail('ssh-keygen failed.');
      out(`${green('Created')} ${file}`);
      out((await fsp.readFile(file + '.pub', 'utf8')).trim());
      out(dim(`Use it: vpsgui device add <name> --host user@host --key ${file}`));
      return;
    }
    case 'pub': {
      const name = args.positional[0];
      try {
        out((await fsp.readFile(nodePath.join(dir, name + '.pub'), 'utf8')).trim());
      } catch {
        fail(`No key "${name}".`, 'List them with: vpsgui key ls');
      }
      return;
    }
    case 'rm': {
      const name = args.positional[0];
      const f = nodePath.join(dir, dev.validName(name || ''));
      await Promise.all([fsp.unlink(f), fsp.unlink(f + '.pub')].map((p) => p.catch(() => undefined)));
      out(`Removed key "${name}".`);
      return;
    }
    case 'copy': {
      // Install a key on the device: the ssh-copy-id step, using the saved password once.
      const [keyName, deviceName] = args.positional;
      const { device, all } = await needDevice(deviceName);
      let pub: string;
      try {
        pub = (await fsp.readFile(nodePath.join(dir, keyName + '.pub'), 'utf8')).trim();
      } catch {
        return fail(`No key "${keyName}".`, 'Create it with: vpsgui key gen ' + keyName);
      }
      const script = `umask 077; mkdir -p ~/.ssh; grep -qxF '${pub.replace(/'/g, "'\\''")}' ~/.ssh/authorized_keys 2>/dev/null || echo '${pub.replace(/'/g, "'\\''")}' >> ~/.ssh/authorized_keys`;
      const code = await dev.runTool('ssh', device, all, dev.sshArgs(device, all, { command: script }));
      if (code === 0) out(green('Key installed.') + dim(` Switch to it: vpsgui device edit ${device.name} --key ${nodePath.join(dir, keyName)}`));
      process.exitCode = code;
      return;
    }
    case 'ls':
    case 'list': {
      let files: string[] = [];
      try {
        files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.pub')).map((f) => f.slice(0, -4));
      } catch {
        /* none yet */
      }
      if (files.length === 0) {
        out('No keys. Create one: vpsgui key gen <name>');
        return;
      }
      const rows = [['NAME', 'TYPE', 'FINGERPRINT']];
      for (const f of files) {
        const r = spawnSync('ssh-keygen', ['-l', '-f', nodePath.join(dir, f + '.pub')], { encoding: 'utf8' });
        const parts = (r.stdout || '').trim().split(/\s+/);
        rows.push([f, (parts[parts.length - 1] || '').replace(/[()]/g, '') || '-', parts[1] || '-']);
      }
      table(rows);
      return;
    }
    default:
      fail(`Unknown key command "${sub}".`, 'gen, pub, copy, rm, ls');
  }
}

/** Fingerprints the CLI has accepted. A changed key makes ssh refuse until you forget the old one. */
async function cmdKnownHosts(args: Args): Promise<void> {
  const file = dev.knownHostsPath();
  if (args.positional[0] === 'rm' || args.positional[0] === 'forget') {
    const host = args.positional[1];
    if (!host) fail('Which host?', 'Usage: vpsgui known-hosts rm <host>');
    const r = spawnSync('ssh-keygen', ['-R', host, '-f', file], { encoding: 'utf8' });
    out(r.status === 0 ? `Forgot ${host}.` : (r.stderr || 'Nothing to forget.').trim());
    return;
  }
  let text = '';
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch {
    out('No trusted hosts yet. The first connection to a device records its fingerprint.');
    return;
  }
  const rows = [['HOST', 'TYPE', 'FINGERPRINT']];
  for (const line of text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'))) {
    const [host, type] = line.split(/\s+/);
    const r = spawnSync('ssh-keygen', ['-l', '-f', '-'], { input: line + '\n', encoding: 'utf8' });
    rows.push([host.length > 40 ? host.slice(0, 37) + '...' : host, type, (r.stdout || '').trim().split(/\s+/)[1] || '-']);
  }
  table(rows);
}

function cmdHelp(): void {
  out(`${bold('vpsgui')} ${dim(VERSION)} - control a VPSGUI agent from the terminal`);
  out();
  out(bold('Usage'));
  out('  vpsgui <command> [options]');
  out();
  out(bold('Getting started'));
  out(`  login [url]        Save credentials for a host, after checking they work`);
  out(`  logout             Forget this machine's copy of the token`);
  out(`  whoami             Show the active profile and confirm the agent accepts it`);
  out();
  out(bold('Accounts'));
  out(`  create <user> [pass] Create a dashboard account (asks for the password if omitted)`);
  out();
  out(bold('Hosts'));
  out(`  profiles           List saved hosts`);
  out(`  use <profile>      Switch the default host`);
  out();
  out(bold('Devices (SSH, like the Terminal app)'));
  out(`  device add <name> --host user@host[:port]   Save a device; asks for the password once, then never again`);
  out(`  device ls|show|edit|rename|rm               Manage saved devices (stored in ~/.vpsgui/devices)`);
  out(`  ssh <device> [command]                      Open a shell or run a command, no password prompt`);
  out(`  scp <device>:<path> <local> | <local> <device>:<path>   Copy files (-r with --recursive)`);
  out(`  sftp <device>                               Interactive file transfer`);
  out(`  forward <device> --local 8080:localhost:80  Port forward (--remote, --socks too)`);
  out(`  snippet add|ls|run|rm                       Saved commands; run on a device or at login (--startup)`);
  out(`  key gen|ls|pub|copy|rm                      Create SSH keys and install them on a device`);
  out(`  known-hosts [rm <host>]                     Trusted host fingerprints`);
  out();
  out(bold('Operations'));
  out(`  status             CPU, memory, disk, and any failing checks`);
  out(`  health             Every health check, one per line`);
  out(`  ps                 Docker containers`);
  out(`  ls [path]          List a directory on the host`);
  out(`  exec <command>     Run a shell command on the host`);
  out();
  out(bold('Options'));
  out(`  --profile <name>   Act on a specific saved host`);
  out(`  --role <role>      Role for create: owner, admin, devops, developer, viewer (default: owner for a host's first account, admin after)`);
  out(`  --url <url>        Agent URL, for login`);
  out(`  --password [pw] / --key <path> / --jump <device> / --proxy socks5://h:p / --agent-forwarding / --startup <snippet> / --env A=1,B=2 / --utf8 / --no-save-password   device add|edit`);
  out(`  --token <token>    Agent token, for login ${dim('(ends up in shell history)')}`);
  out(`  --version          Print the version`);
  out();
  out(bold('Environment'));
  out(`  VPSGUI_API_URL, VPSGUI_AGENT_TOKEN   Use instead of a saved profile`);
  out(`  VPSGUI_PROFILE                       Default profile name`);
  out(`  VPSGUI_CONFIG_DIR                    Override ~/.vpsgui`);
  out(`  NO_COLOR                             Disable colour`);
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.flags.version || args.command === 'version') {
    out(VERSION);
    return;
  }
  if (args.flags.help) {
    cmdHelp();
    return;
  }

  switch (args.command) {
    case 'login':
      return cmdLogin(args);
    case 'logout':
      return cmdLogout(args);
    case 'whoami':
    case 'me':
      return cmdWhoami(args);
    case 'create':
      return cmdCreate(args);
    case 'profiles':
      return cmdProfiles();
    case 'use':
      return cmdUse(args);
    case 'status':
      return cmdStatus(args);
    case 'health':
      return cmdHealth(args);
    case 'ps':
      return cmdPs(args);
    case 'ls':
      return cmdLs(args);
    case 'exec':
    case 'run':
      return cmdExec(args);
    case 'device':
    case 'devices':
      return cmdDevice(args);
    case 'ssh':
    case 'connect':
      return cmdSsh(args);
    case 'scp':
      return cmdScp(args);
    case 'sftp':
      return cmdSftp(args);
    case 'forward':
      return cmdForward(args);
    case 'snippet':
    case 'snippets':
      return cmdSnippet(args);
    case 'key':
    case 'keys':
      return cmdKey(args);
    case 'known-hosts':
      return cmdKnownHosts(args);
    case 'help':
      cmdHelp();
      return;
    default:
      process.stderr.write(`${red('error')} Unknown command "${args.command}".\n`);
      process.stderr.write(dim('Run: vpsgui help\n'));
      process.exit(1);
  }
}

main().catch((e) => {
  const { message, hint } = describe(e);
  fail(message, hint);
});
