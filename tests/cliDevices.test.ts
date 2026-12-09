import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  Device,
  askpassEnv,
  commonArgs,
  jumpChain,
  listDevices,
  parseEnv,
  parseProxy,
  readDevice,
  remoteSpec,
  removeDevice,
  saveDevice,
  sshArgs,
} from '../sdk/node/src/devices';

let dir: string;
const saved = process.env.VPSGUI_CONFIG_DIR;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vpsgui-dev-'));
  process.env.VPSGUI_CONFIG_DIR = dir;
});
afterEach(async () => {
  if (saved === undefined) delete process.env.VPSGUI_CONFIG_DIR;
  else process.env.VPSGUI_CONFIG_DIR = saved;
  await fs.rm(dir, { recursive: true, force: true });
});

const dev = (over: Partial<Device> = {}): Device => ({
  name: 'web',
  host: 'web.example.com',
  port: 22,
  username: 'deploy',
  auth: 'password',
  password: 'hunter2',
  ...over,
});

describe('device storage', () => {
  it('round-trips a device and keeps the saved password', async () => {
    await saveDevice(dev());
    expect(await readDevice('web')).toMatchObject({ host: 'web.example.com', password: 'hunter2' });
    expect((await listDevices()).map((d) => d.name)).toEqual(['web']);
  });

  it.skipIf(process.platform === 'win32')('writes the file 0600 in a 0700 folder', async () => {
    await saveDevice(dev());
    expect((await fs.stat(path.join(dir, 'devices', 'web.json'))).mode & 0o777).toBe(0o600);
    expect((await fs.stat(path.join(dir, 'devices'))).mode & 0o777).toBe(0o700);
  });

  it('removes a device, password included', async () => {
    await saveDevice(dev());
    expect(await removeDevice('web')).toBe(true);
    expect(await readDevice('web')).toBeNull();
    expect(await removeDevice('web')).toBe(false);
  });

  it('refuses names that could escape the folder, and hosts that could inject options', async () => {
    await expect(saveDevice(dev({ name: '../evil' }))).rejects.toThrow(/valid name/);
    await expect(saveDevice(dev({ host: 'a;rm -rf /' }))).rejects.toThrow(/valid host/);
    await expect(saveDevice(dev({ username: 'x y' }))).rejects.toThrow(/valid username/);
    await expect(saveDevice(dev({ port: 70000 }))).rejects.toThrow(/Port/);
    await expect(saveDevice(dev({ auth: 'key' }))).rejects.toThrow(/--key/);
  });
});

describe('ssh arguments', () => {
  it('never puts the password on the command line', () => {
    const args = sshArgs(dev(), [dev()], { command: 'uptime' }).join(' ');
    expect(args).not.toContain('hunter2');
    expect(args).toContain('deploy@web.example.com');
    expect(args).toContain('NumberOfPasswordPrompts=1');
    expect(args).toContain('PubkeyAuthentication=no');
    expect(args.endsWith('uptime')).toBe(true);
  });

  it('uses the private known_hosts file and trusts first use only', () => {
    const args = commonArgs(dev(), [dev()], '-p');
    expect(args).toContain('StrictHostKeyChecking=accept-new');
    expect(args.some((a) => a.startsWith('UserKnownHostsFile=') && a.includes(dir))).toBe(true);
  });

  it('uses -P for scp and -p for ssh', () => {
    expect(commonArgs(dev({ port: 2222 }), [], '-P').slice(0, 2)).toEqual(['-P', '2222']);
    expect(commonArgs(dev({ port: 2222 }), [], '-p').slice(0, 2)).toEqual(['-p', '2222']);
  });

  it('adds key, certificate and agent forwarding', () => {
    const d = dev({ auth: 'key', keyPath: '/k/id', certPath: '/k/id-cert.pub', agentForwarding: true, password: undefined });
    const a = commonArgs(d, [d], '-p');
    expect(a).toContain('-i');
    expect(a).toContain('/k/id');
    expect(a).toContain('IdentitiesOnly=yes');
    expect(a).toContain('CertificateFile=/k/id-cert.pub');
    expect(a).toContain('-A');
    expect(a).not.toContain('PubkeyAuthentication=no');
  });

  it('sends env vars and a UTF-8 locale', () => {
    const a = commonArgs(dev({ env: { FOO: 'bar' }, utf8: true }), [], '-p');
    expect(a).toContain('SetEnv=FOO=bar');
    expect(a).toContain('SetEnv=LANG=C.UTF-8');
  });

  it('runs the startup snippet, then hands over to a login shell', () => {
    const a = sshArgs(dev(), [], { startup: 'cd /srv' });
    expect(a).toContain('-t');
    expect(a[a.length - 1]).toMatch(/^cd \/srv; exec /);
  });

  it('maps a proxy to nc and rejects proxy plus jump', () => {
    const a = commonArgs(dev({ proxy: { kind: 'socks5', host: 'p', port: 1080 } }), [], '-p');
    expect(a).toContain('ProxyCommand=nc -X 5 -x p:1080 %h %p');
    const bastion = dev({ name: 'bastion' });
    expect(() => commonArgs(dev({ jump: 'bastion', proxy: { kind: 'http', host: 'p', port: 3128 } }), [bastion], '-p')).toThrow(/proxy together/);
  });

  it('brackets IPv6 hosts for scp', () => {
    expect(remoteSpec(dev({ host: '::1' }), '/tmp')).toBe('deploy@[::1]:/tmp');
  });
});

describe('jump hosts', () => {
  const a = dev({ name: 'a', host: 'a.example.com' });
  const b = dev({ name: 'b', host: 'b.example.com', jump: 'a' });
  const c = dev({ name: 'c', host: 'c.example.com', jump: 'b' });

  it('orders the chain outermost first and renders -J', () => {
    expect(jumpChain(c, [a, b, c]).map((d) => d.name)).toEqual(['a', 'b']);
    const args = commonArgs(c, [a, b, c], '-p');
    expect(args[args.indexOf('-J') + 1]).toBe('deploy@a.example.com:22,deploy@b.example.com:22');
  });

  it('rejects loops, missing hops and chains over three', () => {
    expect(() => jumpChain(dev({ name: 'x', jump: 'y' }), [dev({ name: 'y', jump: 'x' })])).toThrow(/loop/);
    expect(() => jumpChain(dev({ jump: 'ghost' }), [])).toThrow(/not a saved device/);
    const long = ['1', '2', '3', '4'].map((n, i, arr) => dev({ name: n, jump: arr[i - 1] }));
    expect(() => jumpChain(dev({ name: 'end', jump: '4' }), long)).toThrow(/three hops/);
  });
});

describe('askpass', () => {
  it('hands each hop its own password through the environment, not arguments', async () => {
    const jump = dev({ name: 'j', host: 'j.example.com', username: 'root', password: 'jump-pw' });
    const target = dev({ name: 't', jump: 'j', password: 'target-pw' });
    const env = await askpassEnv(target, [jump, target]);
    expect(env.SSH_ASKPASS_REQUIRE).toBe('force');
    expect(JSON.parse(env.VPSGUI_ASKPASS_SECRETS!)).toEqual({
      'root@j.example.com': 'jump-pw',
      'deploy@web.example.com': 'target-pw',
    });
  });

  it('sets nothing for a device that asks every time', async () => {
    expect(await askpassEnv(dev({ password: undefined }), [])).toEqual({});
  });

  it('answers a prompt from the right secret and fails on an unknown one', async () => {
    const { spawnSync } = await import('child_process');
    const target = dev();
    const env = await askpassEnv(target, [target]);
    const script = path.join(dir, 'askpass.js');
    const run = (prompt: string) => spawnSync(process.execPath, [script, prompt], { env: { ...process.env, ...env }, encoding: 'utf8' });
    expect(run("deploy@web.example.com's password: ").stdout).toBe('hunter2\n');
    const other = run("stranger@elsewhere's password: ");
    expect(other.status).toBe(1);
    expect(other.stdout).toBe('');
  });
});

describe('parsers', () => {
  it('parses proxies and env lists', () => {
    expect(parseProxy('socks5://h:1080')).toEqual({ kind: 'socks5', host: 'h', port: 1080 });
    expect(() => parseProxy('ftp://h:1')).toThrow();
    // ssh runs ProxyCommand through a shell: nothing but a hostname or an IP may get through.
    expect(() => parseProxy('socks5://x;touch${IFS}pwned;y:1080')).toThrow(/proxy host/);
    expect(() => parseProxy('http://`id`:1')).toThrow(/proxy host/);
    expect(parseProxy('socks5://proxy-1.example.com:1080').host).toBe('proxy-1.example.com');
    expect(parseEnv('A=1,B=two=2')).toEqual({ A: '1', B: 'two=2' });
    expect(() => parseEnv('1BAD=x')).toThrow();
  });
});
