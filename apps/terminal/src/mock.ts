/**
 * A stand-in for the Rust core, used only by `npm run dev` in a plain browser so the interface can
 * be built and checked without the app. It is not shipped: api.ts imports it only when
 * `import.meta.env.DEV` is true, and the production build drops it.
 */
import type { Api } from './api';
import type { Host, Snippet } from './types';

const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => Math.floor(Date.now() / 1000);

let hosts: Host[] = [
  { id: 'h1', name: 'web-1', host: '203.0.113.7', port: 22, username: 'root', auth: 'password', lastConnected: now() - 300 },
  { id: 'h2', name: 'db-1', host: '203.0.113.21', port: 2222, username: 'deploy', auth: 'key', keyPath: '~/.ssh/id_ed25519', lastConnected: now() - 86400 * 2 },
  { id: 'h3', name: 'home-lab', host: '192.168.1.10', port: 22, username: 'vps', auth: 'password' },
];
let snippets: Snippet[] = [
  { id: 's1', name: 'Check Specs', command: 'uname -a && free -h && df -h /' },
  { id: 's2', name: 'Update System', command: 'apt update && apt upgrade -y' },
  { id: 's3', name: 'Docker Containers', command: 'docker ps -a' },
  { id: 's4', name: 'Listening Ports', command: 'ss -tlnp' },
  { id: 's5', name: 'Failed Services', command: 'systemctl --failed' },
];
let theme = 'obsidian';

const sessions = new Map<string, { push: (b: Uint8Array) => void; line: string }>();
const enc = new TextEncoder();
const PROMPT = '\x1b[1;32mroot@web-1\x1b[0m:\x1b[1;34m~\x1b[0m# ';
let closedCb: (e: { id: string; reason: string | null }) => void = () => {};

export const mockApi: Api = {
  hosts: async () => structuredClone(hosts),
  async saveHost(host) {
    const saved = { id: host.id || uid(), port: 22, auth: 'password', ...host, name: host.name || host.host || '' } as Host;
    hosts = host.id ? hosts.map((h) => (h.id === host.id ? { ...h, ...saved } : h)) : [...hosts, saved];
    return saved;
  },
  deleteHost: async (id) => void (hosts = hosts.filter((h) => h.id !== id)),
  forgetHostKey: async () => {},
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
    await new Promise((r) => setTimeout(r, 900)); // long enough to see the connecting state
    const id = uid();
    sessions.set(id, { push: onBytes, line: '' });
    const h = hosts.find((x) => x.id === args.hostId);
    if (h) h.lastConnected = now();
    setTimeout(() => onBytes(enc.encode(`Welcome to Ubuntu 24.04.1 LTS\r\n\r\nLast login: Fri Dec  5 09:12:44 2026\r\n${PROMPT}`)), 60);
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
  onHostKeyPrompt: async () => () => {},
  onClosed: async (cb) => ((closedCb = cb), () => {}),
};
