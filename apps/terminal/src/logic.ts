/**
 * The parts of the app that are plain logic, kept apart from the DOM so they can be tested.
 */
import type { Host, KeyEntry, LocalEntry, RemoteEntry, Snippet } from './types';

/** Snippets whose name or command contains every word typed, in any order, ignoring case. */
export function filterSnippets(list: Snippet[], query: string): Snippet[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return list;
  return list.filter((s) => {
    const hay = `${s.name}\n${s.command}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function filterHosts(list: Host[], query: string): Host[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return list;
  return list.filter((h) => {
    const hay = `${h.name} ${h.username}@${h.host}:${h.port}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function filterKeys(list: KeyEntry[], query: string): KeyEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return list;
  return list.filter((k) => {
    const hay = `${k.name} ${k.keyType} ${k.fingerprint} ${k.path}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Short display label for an OpenSSH algorithm string. */
export function keyShortType(keyType: string): string {
  const lower = keyType.toLowerCase();
  if (lower.includes('ed25519')) return 'ed25519';
  if (lower.includes('nistp256')) return 'ecdsa-256';
  if (lower.includes('nistp384')) return 'ecdsa-384';
  if (lower.includes('nistp521')) return 'ecdsa-521';
  if (lower.includes('rsa')) return 'rsa';
  return keyType;
}

/** One-line shell snippet to authorize a public key on a Linux server. */
export function authorizedKeysCommand(publicKey: string): string {
  const safe = publicKey.trim().replace(/'/g, "'\\''");
  return `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${safe}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;
}

/**
 * What to type into the terminal for a snippet. Inserting leaves the line for the person to read and
 * press Enter on; running adds the Enter. A terminal wants carriage returns, not line feeds.
 */
export function snippetKeystrokes(command: string, run: boolean): string {
  const text = command.replace(/\r\n|\n/g, '\r');
  return run ? text + '\r' : text;
}

/** "just now", "5 min ago", "3 h ago", "2 d ago", else the date. `now` is injectable for tests. */
export function timeAgo(unixSeconds: number, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.floor(now / 1000 - unixSeconds));
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  if (seconds < 86400 * 14) return `${Math.round(seconds / 86400)} d ago`;
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

/** Most recently connected first; hosts never connected are left out. */
export function recentHosts(list: Host[]): Host[] {
  return list
    .filter((h) => typeof h.lastConnected === 'number' && h.lastConnected > 0)
    .sort((a, b) => (b.lastConnected ?? 0) - (a.lastConnected ?? 0));
}

/** `user@host` and the port only when it is not 22. */
export function hostLabel(h: Pick<Host, 'username' | 'host' | 'port'>): string {
  return `${h.username}@${h.host}${h.port === 22 ? '' : `:${h.port}`}`;
}

/** Ctrl+letter as a terminal sends it: a-z and a few symbols map to control codes 1-31. */
export function applyCtrl(data: string): string {
  if (data.length !== 1) return data;
  const code = data.toUpperCase().charCodeAt(0);
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64); // @ A-Z [ \ ] ^ _
  if (data === ' ') return '\x00';
  if (data === '?') return '\x7f';
  return data;
}

/** The bytes to send for typed text. */
export function toBytes(text: string): number[] {
  return Array.from(new TextEncoder().encode(text));
}

// ---- SFTP path & formatting helpers ----------------------------------------------------------

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatMode(mode?: number | null): string {
  if (typeof mode !== 'number') return '';
  const bits = mode & 0o777;
  const chars = [
    bits & 0o400 ? 'r' : '-',
    bits & 0o200 ? 'w' : '-',
    bits & 0o100 ? 'x' : '-',
    bits & 0o040 ? 'r' : '-',
    bits & 0o020 ? 'w' : '-',
    bits & 0o010 ? 'x' : '-',
    bits & 0o004 ? 'r' : '-',
    bits & 0o002 ? 'w' : '-',
    bits & 0o001 ? 'x' : '-',
  ];
  return chars.join('');
}

export function joinRemotePath(dir: string, name: string): string {
  const clean = name.replace(/^\/+/, '');
  if (!dir || dir === '/') return `/${clean}`;
  return `${dir.replace(/\/+$/, '')}/${clean}`;
}

export function parentRemotePath(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return '/';
  const idx = trimmed.lastIndexOf('/');
  return idx <= 0 ? '/' : trimmed.slice(0, idx);
}

export function filterVisibleEntries<T extends { name: string }>(entries: T[], showHidden: boolean, query = ''): T[] {
  const q = query.trim().toLowerCase();
  return entries.filter((e) => {
    if (!showHidden && e.name.startsWith('.')) return false;
    if (q && !e.name.toLowerCase().includes(q)) return false;
    return true;
  });
}

export type EntryLike = RemoteEntry | LocalEntry;

// ---- updates ---------------------------------------------------------------------------------

export const RELEASES_URL = 'https://github.com/NotGamerPratham/vpsgui/releases';

/** True when `a` is a newer x.y.z than `b`. Anything that is not three plain numbers is never newer. */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

interface ReleaseInfo {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
}

/** The newest published terminal-v* release, as a bare version. GitHub lists newest first. */
export function latestTerminalVersion(releases: ReleaseInfo[]): string | null {
  const found = releases.find((r) => !r.draft && !r.prerelease && /^terminal-v\d+\.\d+\.\d+$/.test(r.tag_name));
  return found ? found.tag_name.slice('terminal-v'.length) : null;
}

/**
 * Where to send someone to get `version` on this device. A direct file where the file name is known
 * (Windows and Linux installers are one per platform), otherwise the release page: a Mac needs to
 * choose between the Apple silicon and Intel disk image, which a web view cannot tell apart.
 */
export function installerUrl(userAgent: string, version: string): string {
  const tag = `terminal-v${version}`;
  const base = `${RELEASES_URL}/download/${tag}/`;
  if (/Android|iPhone|iPad|iPod/.test(userAgent)) return `${RELEASES_URL}/tag/${tag}`;
  if (/Windows/.test(userAgent)) return `${base}VPSGUI.Terminal_${version}_x64-setup.exe`;
  if (/Mac/.test(userAgent)) return `${RELEASES_URL}/tag/${tag}`;
  if (/Linux|X11/.test(userAgent)) return `${base}VPSGUI.Terminal_${version}_amd64.AppImage`;
  return `${RELEASES_URL}/tag/${tag}`;
}
