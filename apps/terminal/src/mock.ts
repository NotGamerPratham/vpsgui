/**
 * A stand-in for the Rust core, used only by `npm run dev` in a plain browser so the interface can
 * be built and checked without the app. It is not shipped: api.ts imports it only when
 * `import.meta.env.DEV` is true, and the production build drops it.
 */
import type { Api } from './api';
import { joinRemotePath } from './logic';
import type { Host, KeyEntry, RemoteEntry, Snippet, TransferProgress } from './types';

const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => Math.floor(Date.now() / 1000);

let hosts: Host[] = [];
let keys: KeyEntry[] = [];
let snippets: Snippet[] = [];
let theme = 'obsidian';

const sessions = new Map<string, { push: (b: Uint8Array) => void; line: string }>();
const enc = new TextEncoder();
const PROMPT = '\x1b[1;32mroot@web-1\x1b[0m:\x1b[1;34m~\x1b[0m# ';
let closedCb: (e: { id: string; reason: string | null }) => void = () => {};
let progressCb: (p: TransferProgress) => void = () => {};

const mockRemote = new Map<string, RemoteEntry[]>([
  [
    '/root',
    [
      { name: 'deployments', path: '/root/deployments', isDir: true, isSymlink: false, size: 4096, modified: now(), permissions: 0o040755 },
      { name: 'docker-compose.yml', path: '/root/docker-compose.yml', isDir: false, isSymlink: false, size: 1480, modified: now(), permissions: 0o100644 },
    ],
  ],
  ['/root/deployments', []],
  ['/', [{ name: 'root', path: '/root', isDir: true, isSymlink: false, size: 4096, modified: now(), permissions: 0o040700 }]],
]);

export const mockApi: Api = {
  hosts: async () => structuredClone(hosts),
  async saveHost(host) {
    const saved = { id: host.id || uid(), port: 22, auth: 'password', ...host, name: host.name || host.host || '' } as Host;
    hosts = host.id ? hosts.map((h) => (h.id === host.id ? { ...h, ...saved } : h)) : [...hosts, saved];
    return saved;
  },
  openLink: async (url) => void window.open(url, '_blank', 'noopener'),
  deleteHost: async (id) => void (hosts = hosts.filter((h) => h.id !== id)),
  forgetHostKey: async () => {},

  keys: async () => structuredClone(keys),
  async addKeyPath(name, path) {
    const entry: KeyEntry = {
      id: uid(),
      name: name.trim() || path.split(/[\\/]/).pop() || 'SSH Key',
      keyType: 'ssh-ed25519',
      fingerprint: `SHA256:mock${uid()}`,
      publicKey: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKeyDataForBrowserPreview ${name || 'key'}`,
      path,
      encrypted: false,
      managed: false,
      createdAt: now(),
    };
    keys = [entry, ...keys];
    return entry;
  },
  async importKeyPem(name, _pem) {
    const id = uid();
    const entry: KeyEntry = {
      id,
      name: name.trim() || 'Imported Key',
      keyType: 'ssh-ed25519',
      fingerprint: `SHA256:mock${id}`,
      publicKey: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockImportedKeyPreview ${name || 'imported'}`,
      path: `~/.vpsgui/keys/${id}`,
      encrypted: false,
      managed: true,
      createdAt: now(),
    };
    keys = [entry, ...keys];
    return entry;
  },
  async generateKey(name, algorithm, comment, passphrase) {
    const id = uid();
    const keyType = algorithm === 'rsa' ? 'ssh-rsa' : algorithm.startsWith('ecdsa') ? `ecdsa-sha2-nistp${algorithm.slice(-3)}` : 'ssh-ed25519';
    const entry: KeyEntry = {
      id,
      name: name.trim() || 'New Key',
      keyType,
      fingerprint: `SHA256:mock${id}`,
      publicKey: `${keyType} AAAAC3NzaC1lZDI1NTE5AAAAIMockGeneratedKeyPreview ${comment || name}`,
      path: `~/.vpsgui/keys/${id}`,
      encrypted: Boolean(passphrase),
      managed: true,
      createdAt: now(),
    };
    keys = [entry, ...keys];
    return entry;
  },
  deleteKey: async (id) => void (keys = keys.filter((k) => k.id !== id)),

  snippets: async () => structuredClone(snippets),
  async saveSnippet(s) {
    const saved = { id: s.id || uid(), name: s.name || String(s.command).slice(0, 30), command: String(s.command) };
    snippets = s.id ? snippets.map((x) => (x.id === s.id ? saved : x)) : [saved, ...snippets];
    return saved;
  },
  deleteSnippet: async (id) => void (snippets = snippets.filter((s) => s.id !== id)),
  settings: async () => ({ theme }),
  setTheme: async (t) => ((theme = t), { theme }),

  async connect(args, onBytes) {
    await new Promise((r) => setTimeout(r, 400));
    const id = uid();
    sessions.set(id, { push: onBytes, line: '' });
    const h = hosts.find((x) => x.id === args.hostId);
    if (h) h.lastConnected = now();
    setTimeout(() => onBytes(enc.encode(`Welcome to Ubuntu 24.04.1 LTS\r\n\r\n${PROMPT}`)), 60);
    return id;
  },
  async write(id, data) {
    const s = sessions.get(id);
    if (!s) return;
    for (const b of data) {
      if (b === 13) {
        const out = s.line.trim() ? `\r\n(mock) ran: ${s.line}\r\n` : '\r\n';
        s.line = '';
        s.push(enc.encode(out + PROMPT));
      } else if (b === 127) {
        if (s.line) { s.line = s.line.slice(0, -1); s.push(enc.encode('\b \b')); }
      } else if (b >= 32) {
        s.line += String.fromCharCode(b);
        s.push(new Uint8Array([b]));
      }
    }
  },
  ack: async () => {},
  resize: async () => {},
  async close(id) {
    sessions.delete(id);
    closedCb({ id, reason: null });
  },
  hostKeyDecision: async () => {},

  async sftpOpen(args) {
    await new Promise((r) => setTimeout(r, 250));
    return { id: uid(), hostId: args.hostId, cwd: '/root' };
  },
  sftpClose: async () => {},
  async sftpList(_id, path) {
    const cwd = path && path !== '.' ? path : '/root';
    return { cwd, entries: structuredClone(mockRemote.get(cwd) ?? []) };
  },
  async sftpMkdir(_id, path) {
    const idx = path.lastIndexOf('/');
    const parent = idx <= 0 ? '/' : path.slice(0, idx);
    const name = path.slice(idx + 1);
    const list = mockRemote.get(parent) ?? [];
    list.push({ name, path, isDir: true, isSymlink: false, size: 4096, modified: now(), permissions: 0o040755 });
    mockRemote.set(parent, list);
    mockRemote.set(path, []);
  },
  async sftpRename(_id, from, to) {
    const idx = from.lastIndexOf('/');
    const parent = idx <= 0 ? '/' : from.slice(0, idx);
    const newName = to.slice(to.lastIndexOf('/') + 1);
    const list = mockRemote.get(parent) ?? [];
    for (const e of list) {
      if (e.path === from) {
        e.name = newName;
        e.path = to;
      }
    }
  },
  async sftpDelete(_id, path) {
    const idx = path.lastIndexOf('/');
    const parent = idx <= 0 ? '/' : path.slice(0, idx);
    mockRemote.set(parent, (mockRemote.get(parent) ?? []).filter((e) => e.path !== path));
  },
  async sftpUpload(_id, localPath, remoteDir, transferId) {
    const name = localPath.split(/[\\/]/).pop() || 'file';
    const dest = joinRemotePath(remoteDir, name);
    progressCb({ transferId, direction: 'upload', name, transferred: 1024, total: 1024, done: true, error: null });
    const list = mockRemote.get(remoteDir) ?? [];
    list.push({ name, path: dest, isDir: false, isSymlink: false, size: 1024, modified: now(), permissions: 0o100644 });
    mockRemote.set(remoteDir, list);
    return dest;
  },
  async sftpUploadBytes(_id, remoteDir, fileName, bytes, transferId) {
    const dest = joinRemotePath(remoteDir, fileName);
    progressCb({ transferId, direction: 'upload', name: fileName, transferred: bytes.length, total: bytes.length, done: true, error: null });
    const list = mockRemote.get(remoteDir) ?? [];
    list.push({ name: fileName, path: dest, isDir: false, isSymlink: false, size: bytes.length, modified: now(), permissions: 0o100644 });
    mockRemote.set(remoteDir, list);
    return dest;
  },
  async sftpDownload(_id, remotePath, localDir, transferId) {
    const name = remotePath.split('/').pop() || 'file';
    progressCb({ transferId, direction: 'download', name, transferred: 1024, total: 1024, done: true, error: null });
    return `${localDir}/${name}`;
  },
  localHome: async () => '/home/user',
  localList: async (path) => ({
    cwd: path || '/home/user',
    parent: path === '/' ? null : '/',
    entries: [
      { name: 'Downloads', path: '/home/user/Downloads', isDir: true, size: 0, modified: now() },
      { name: 'notes.txt', path: '/home/user/notes.txt', isDir: false, size: 2048, modified: now() },
    ],
  }),

  onHostKeyPrompt: async () => () => {},
  onClosed: async (cb) => ((closedCb = cb), () => {}),
  onSftpProgress: async (cb) => ((progressCb = cb), () => {}),
};
