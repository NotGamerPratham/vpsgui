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
  if (/Android/.test(userAgent)) return `${base}VPSGUI.Terminal_${version}_android-universal.apk`;
  if (/iPhone|iPad|iPod/.test(userAgent)) return `${RELEASES_URL}/tag/${tag}`;
  if (/Windows/.test(userAgent)) return `${base}VPSGUI.Terminal_${version}_x64-setup.exe`;
  if (/Mac/.test(userAgent)) return `${RELEASES_URL}/tag/${tag}`;
  if (/Linux|X11/.test(userAgent)) return `${base}VPSGUI.Terminal_${version}_amd64.AppImage`;
  return `${RELEASES_URL}/tag/${tag}`;
}

// ---- fonts, key extension validation, uptime & dangerous command guard -----------------------

export interface FontPreset {
  id: string;
  label: string;
  stack: string;
}

export const FONT_PRESETS: FontPreset[] = [
  { id: 'jetbrains', label: 'JetBrains Mono', stack: '"JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, monospace' },
  { id: 'cascadia', label: 'Cascadia Mono', stack: '"Cascadia Mono", "JetBrains Mono", "SF Mono", Menlo, Consolas, monospace' },
  { id: 'firacode', label: 'Fira Code', stack: '"Fira Code", "JetBrains Mono", "Cascadia Mono", Menlo, Consolas, monospace' },
  { id: 'sfmono', label: 'SF Mono / Menlo', stack: '"SF Mono", Menlo, Monaco, "JetBrains Mono", Consolas, monospace' },
  { id: 'consolas', label: 'Consolas', stack: 'Consolas, "Cascadia Mono", "JetBrains Mono", Menlo, monospace' },
  { id: 'ibmplex', label: 'IBM Plex Mono', stack: '"IBM Plex Mono", "JetBrains Mono", Menlo, Consolas, monospace' },
  { id: 'sourcecode', label: 'Source Code Pro', stack: '"Source Code Pro", "JetBrains Mono", Menlo, Consolas, monospace' },
  { id: 'system', label: 'System Monospace', stack: 'ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace' },
];

export function resolveFontStack(fontFamily: string): string {
  const preset = FONT_PRESETS.find((f) => f.id === fontFamily);
  if (preset) return preset.stack;
  const cleaned = fontFamily.replace(/["\\]/g, '').trim();
  return cleaned ? `"${cleaned}", monospace` : FONT_PRESETS[0].stack;
}

export const SUPPORTED_KEY_EXTENSIONS = ['pem', 'key', 'ppk', 'openssh', 'pk8'] as const;

export function isSupportedKeyFilename(rawPath: string): { ok: boolean; reason?: string } {
  const leaf = rawPath.trim().split(/[\\/]/).pop() ?? '';
  if (!leaf) return { ok: false, reason: 'Select an SSH private key file.' };

  const dotIdx = leaf.lastIndexOf('.');
  if (dotIdx > 0) {
    const ext = leaf.slice(dotIdx + 1).toLowerCase();
    if (ext === 'pub') {
      return {
        ok: false,
        reason: 'That is a public key (.pub). Select the private key file (.pem, .key, .ppk, .openssh, .pk8, or id_ed25519 / id_rsa) instead.',
      };
    }
    if ((SUPPORTED_KEY_EXTENSIONS as readonly string[]).includes(ext)) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: `Unsupported file extension '.${ext}'. Only SSH private key files (.pem, .key, .ppk, .openssh, .pk8, or id_ed25519 / id_ecdsa / id_rsa) are allowed.`,
    };
  }

  const lower = leaf.toLowerCase();
  if (
    lower.startsWith('id_') ||
    lower.endsWith('_ed25519') ||
    lower.endsWith('_ecdsa') ||
    lower.endsWith('_rsa') ||
    lower.endsWith('_key')
  ) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: 'Unsupported file type. Select an SSH private key with a supported extension (.pem, .key, .ppk, .openssh, .pk8) or standard id_ed25519 / id_rsa filename.',
  };
}

export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0m';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.max(1, Math.floor((seconds % 3600) / 60));
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export interface DangerWarning {
  severity: 'critical' | 'high';
  title: string;
  command: string;
  reason: string;
}

const CRITICAL_ROOT_TARGETS = new Set([
  '/',
  '/*',
  '/..',
  '~',
  '~/',
  '~/*',
  '$home',
  '${home}',
  '$home/*',
  '${home}/*',
  '/bin',
  '/bin/*',
  '/boot',
  '/boot/*',
  '/dev',
  '/dev/*',
  '/etc',
  '/etc/*',
  '/home',
  '/home/*',
  '/lib',
  '/lib/*',
  '/lib64',
  '/lib64/*',
  '/proc',
  '/root',
  '/root/*',
  '/sbin',
  '/sbin/*',
  '/sys',
  '/usr',
  '/usr/*',
  '/var',
  '/var/*',
]);

function stripWrappers(segment: string): string {
  let s = segment.trim();
  // Strip leading env assignments, sudo (+ flags like -u root, -E, -i), command, nohup
  let changed = true;
  while (changed) {
    changed = false;
    const next = s
      .replace(/^[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'[^']*'|\S+)\s+/, '')
      .replace(/^sudo(\s+(-[EniSHbP]|-u\s+\S+))*\s+/, '')
      .replace(/^(command|nohup|builtin)\s+/, '')
      .trim();
    if (next !== s) {
      s = next;
      changed = true;
    }
  }
  return s;
}

const ANSI_CSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

/**
 * Inspects a shell command before it runs and returns a warning when the command could destroy
 * data, wipe system files, execute unreviewed remote code, or lock the operator out of SSH.
 */
export function detectDangerousCommand(rawInput: string): DangerWarning | null {
  const cleaned = rawInput.replace(ANSI_CSI_RE, '').trim();
  if (!cleaned) return null;

  // 1. Classic fork bomb check across the full line
  if (/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&/.test(cleaned)) {
    return {
      severity: 'critical',
      title: 'Fork bomb detected',
      command: cleaned,
      reason: 'This command spawns processes exponentially until the VPS exhausts PIDs and RAM and freezes completely.',
    };
  }

  // 2. Remote script piped directly into a shell
  if (/\b(curl|wget)\b[^|\n]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/i.test(cleaned)) {
    return {
      severity: 'high',
      title: 'Uninspected remote script execution',
      command: cleaned,
      reason: 'Piping a remote URL directly into a shell runs remote code immediately without giving you a chance to inspect it first.',
    };
  }

  // 3. Direct block-device redirection (e.g. `> /dev/sda` or `cat foo > /dev/nvme0n1`)
  if (/>+\s*\/dev\/(sd[a-z]|vd[a-z]|xvd[a-z]|hd[a-z]|nvme\d+n\d+|mmcblk\d+)/i.test(cleaned)) {
    return {
      severity: 'critical',
      title: 'Raw disk device overwrite',
      command: cleaned,
      reason: 'Redirecting output directly to a raw block device overwrites partition tables and destroys the filesystem.',
    };
  }

  const segments = cleaned
    .split(/(?:\r?\n|;|&&|\|\|)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('#'));

  for (const seg of segments) {
    const core = stripWrappers(seg);
    if (!core) continue;
    const tokens = core.split(/\s+/);
    const bin = (tokens[0] ?? '').replace(/^\/(?:usr\/)?s?bin\//, '').toLowerCase();
    const args = tokens.slice(1);

    // 4. Destructive `rm`
    if (bin === 'rm') {
      if (args.some((a) => a === '--no-preserve-root')) {
        return {
          severity: 'critical',
          title: 'Destructive root filesystem deletion',
          command: seg,
          reason: '`--no-preserve-root` bypasses root directory protection and permanently deletes the operating system.',
        };
      }
      const recursive = args.some((a) => a === '--recursive' || (/^-[A-Za-z]+$/.test(a) && /[rR]/.test(a)));
      if (recursive) {
        for (const rawArg of args) {
          if (rawArg.startsWith('-')) continue;
          const norm = rawArg.replace(/['"]/g, '').replace(/\/+$/, (m) => (rawArg === m ? '/' : '')).toLowerCase();
          const check = norm === '' ? '/' : norm;
          if (CRITICAL_ROOT_TARGETS.has(check) || CRITICAL_ROOT_TARGETS.has( rawArg.replace(/['"]/g, '').toLowerCase() )) {
            return {
              severity: 'critical',
              title: 'Recursive deletion of critical path',
              command: seg,
              reason: `Running recursive \`rm\` on \`${rawArg}\` can permanently wipe the OS, user home directories, or critical configuration.`,
            };
          }
        }
      }
    }

    // 5. Filesystem formatters / disk shredders
    if (bin === 'mkfs' || bin.startsWith('mkfs.') || bin === 'wipefs') {
      return {
        severity: 'critical',
        title: 'Filesystem format / wipe command',
        command: seg,
        reason: `\`${bin}\` formats or erases filesystem signatures on the target partition or disk.`,
      };
    }

    if (bin === 'shred' && args.some((a) => a.startsWith('/dev/'))) {
      return {
        severity: 'critical',
        title: 'Disk shredder targeting /dev',
        command: seg,
        reason: '`shred` on a block device irreversibly overwrites raw disk sectors.',
      };
    }

    if (bin === 'dd' && args.some((a) => /^of=\/dev\/(sd|vd|xvd|hd|nvme|mmcblk|md|dm-)/i.test(a))) {
      return {
        severity: 'critical',
        title: 'Raw disk write via dd',
        command: seg,
        reason: '`dd` writing directly to a `/dev/` disk device overwrites raw partitions and destroys stored data.',
      };
    }

    // 6. Recursive root chmod / chown
    if (bin === 'chmod' || bin === 'chown') {
      const recursive = args.some((a) => a === '-R' || a === '--recursive' || (/^-[A-Za-z]+$/.test(a) && a.includes('R')));
      const hitsRoot = args.some((a) => {
        const clean = a.replace(/['"]/g, '');
        return clean === '/' || clean === '/*' || clean === '/etc' || clean === '/usr' || clean === '/bin';
      });
      if (recursive && hitsRoot) {
        return {
          severity: 'critical',
          title: `Recursive ${bin} on system root`,
          command: seg,
          reason: `Changing permissions or ownership recursively across system directories breaks \`sudo\`, \`sshd\`, and system binaries.`,
        };
      }
    }

    // 7. Server poweroff / reboot / SSH lockout
    if (bin === 'shutdown' || bin === 'poweroff' || bin === 'reboot' || bin === 'halt') {
      return {
        severity: 'high',
        title: `Server ${bin} command`,
        command: seg,
        reason: `This will immediately disconnect all active SSH users and ${bin === 'reboot' ? 'restart' : 'power off'} the VPS.`,
      };
    }
    if ((bin === 'init' || bin === 'telinit') && (args[0] === '0' || args[0] === '6')) {
      return {
        severity: 'high',
        title: 'Runlevel shutdown / reboot',
        command: seg,
        reason: 'Changing to runlevel 0 or 6 immediately halts or reboots the machine.',
      };
    }
    if (
      (bin === 'systemctl' && /^(stop|disable|mask)$/.test(args[0] ?? '') && /^(ssh|sshd|ssh\.service|sshd\.service|networking|systemd-networkd)$/.test(args[1] ?? '')) ||
      (bin === 'service' && /^(ssh|sshd|networking)$/.test(args[0] ?? '') && args[1] === 'stop')
    ) {
      return {
        severity: 'high',
        title: 'Potential SSH lockout',
        command: seg,
        reason: 'Stopping or disabling the SSH daemon or network service can lock you out of remote access to this VPS.',
      };
    }
    if (
      (bin === 'iptables' && ((args.includes('-P') && args.includes('INPUT') && args.includes('DROP')) || args.includes('-F'))) ||
      (bin === 'ufw' && args[0] === 'default' && args[1] === 'deny')
    ) {
      return {
        severity: 'high',
        title: 'Firewall SSH lockout risk',
        command: seg,
        reason: 'Flushing rules or setting a default DROP/deny policy before allowing port 22 can sever your SSH connection immediately.',
      };
    }
  }

  return null;
}

// ---- keyboard shortcuts ----------------------------------------------------------------------

export type ShortcutAction =
  | 'new'
  | 'close'
  | 'next'
  | 'prev'
  | 'reconnect'
  | 'duplicate'
  | 'copy'
  | 'paste'
  | 'search'
  | 'schedule'
  | 'install'
  | 'settings'
  | 'help'
  | 'local'
  | 'forward'
  | 'clear'
  | 'selectall'
  | 'panel'
  | 'zoomin'
  | 'zoomout'
  | 'zoomreset'
  | `tab${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;

export interface Shortcut {
  action: ShortcutAction;
  /** How it is written on screen; "Mod" is Ctrl, or Cmd on a Mac. */
  keys: string;
  label: string;
}

/**
 * The app's shortcuts. Each one needs Ctrl/Cmd together with Shift (or Alt for tab numbers), so
 * none of them takes a key the shell needs: Ctrl+C, Ctrl+W, Ctrl+R and friends still reach it.
 */
export const SHORTCUTS: Shortcut[] = [
  { action: 'new', keys: 'Mod+Shift+T', label: 'New connection (hosts)' },
  { action: 'close', keys: 'Mod+Shift+W', label: 'Close the tab' },
  { action: 'next', keys: 'Ctrl+Tab', label: 'Next tab' },
  { action: 'prev', keys: 'Ctrl+Shift+Tab', label: 'Previous tab' },
  { action: 'tab1', keys: 'Alt+1 ... Alt+9', label: 'Go to tab 1 to 9' },
  { action: 'reconnect', keys: 'Mod+Shift+R', label: 'Reconnect a closed tab' },
  { action: 'duplicate', keys: 'Mod+Shift+D', label: 'Open another tab on this host' },
  { action: 'copy', keys: 'Mod+Shift+C', label: 'Copy the selection' },
  { action: 'paste', keys: 'Mod+Shift+V', label: 'Paste' },
  { action: 'search', keys: 'Mod+Shift+F', label: 'Find in the output (in a tab) or find a host' },
  { action: 'schedule', keys: 'Mod+Shift+S', label: 'Schedule a command' },
  { action: 'install', keys: 'Mod+Shift+I', label: 'Install VPSGUI on this host' },
  { action: 'local', keys: 'Mod+Shift+L', label: 'New local, WSL or serial terminal' },
  { action: 'forward', keys: 'Mod+Shift+P', label: 'Port forwarding for this host' },
  { action: 'clear', keys: 'Mod+Shift+K', label: 'Clear the screen' },
  { action: 'selectall', keys: 'Mod+Shift+A', label: 'Select all output' },
  { action: 'panel', keys: 'Mod+Shift+E', label: 'Show or hide the side panel' },
  { action: 'zoomin', keys: 'Mod+Shift++', label: 'Bigger text' },
  { action: 'zoomout', keys: 'Mod+Shift+-', label: 'Smaller text' },
  { action: 'zoomreset', keys: 'Mod+Shift+0', label: 'Reset text size' },
  { action: 'settings', keys: 'Mod+,', label: 'Settings' },
  { action: 'help', keys: 'Mod+/', label: 'Show these shortcuts' },
];

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/** Which shortcut a key press is, if any. `mac` swaps Ctrl for Cmd as the modifier. */
export function matchShortcut(e: KeyLike, mac: boolean): ShortcutAction | null {
  const mod = mac ? e.metaKey : e.ctrlKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

  if (e.ctrlKey && !e.altKey && !e.metaKey && key === 'Tab') return e.shiftKey ? 'prev' : 'next';
  if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (key === 'PageDown' || key === 'PageUp')) return key === 'PageDown' ? 'next' : 'prev';
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    const digit = e.code?.startsWith('Digit') ? e.code.slice(5) : key;
    if (/^[1-9]$/.test(digit)) return `tab${Number(digit) as 1}`;
  }
  if (!mod || e.altKey) return null;
  if (!e.shiftKey) {
    if (key === ',') return 'settings';
    if (key === '/') return 'help';
    return null;
  }
  const code = e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : key;
  const byLetter: Record<string, ShortcutAction> = {
    t: 'new',
    w: 'close',
    r: 'reconnect',
    d: 'duplicate',
    c: 'copy',
    v: 'paste',
    f: 'search',
    s: 'schedule',
    i: 'install',
    l: 'local',
    p: 'forward',
    k: 'clear',
    a: 'selectall',
    e: 'panel',
  };
  if (key === '?') return 'help';
  // + and - and 0 sit on different keys per layout: go by what the key says, or its position.
  if (key === '+' || key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') return 'zoomin';
  if (key === '_' || key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') return 'zoomout';
  if (key === ')' || key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') return 'zoomreset';
  return byLetter[code] ?? null;
}

// ---- scheduled commands ----------------------------------------------------------------------

export interface ScheduleSpec {
  command: string;
  /** Run once after `delayMin` minutes, or every `everyMin` minutes starting after the first period. */
  kind: 'once' | 'every';
  minutes: number;
  /** For `every`: stop after this many runs. 0 means until the tab closes. */
  maxRuns: number;
}

export interface ScheduleState extends ScheduleSpec {
  id: string;
  nextAt: number;
  runs: number;
}

/** Check a schedule a person typed. Returns the problem as a sentence, or null when it is usable. */
export function validateSchedule(spec: ScheduleSpec): string | null {
  if (!spec.command.trim()) return 'Enter a command to run.';
  if (/[\r\n]/.test(spec.command.trim())) return 'One line only. Chain several commands with && or ;.';
  if (!Number.isFinite(spec.minutes) || spec.minutes <= 0) return 'The time must be more than zero minutes.';
  if (spec.minutes > 7 * 24 * 60) return 'Seven days is the longest wait.';
  if (spec.kind === 'every' && spec.minutes < 1) return 'Repeat at most once a minute.';
  if (!Number.isInteger(spec.maxRuns) || spec.maxRuns < 0) return 'The number of runs must be a whole number.';
  return null;
}

/**
 * After a run: when the schedule runs next, or null when it is finished. A repeat that fell behind
 * (the computer slept through it) runs once now and then keeps its rhythm from now, instead of
 * firing all the runs it missed in a burst.
 */
export function afterRun(s: ScheduleState, now: number): number | null {
  if (s.kind === 'once') return null;
  if (s.maxRuns > 0 && s.runs >= s.maxRuns) return null;
  const period = s.minutes * 60_000;
  let next = s.nextAt + period;
  if (next <= now) next = now + period;
  return next;
}

/** "in 4 min", "in 1 h 5 min", "in 12 s" */
export function untilText(at: number, now: number): string {
  const s = Math.max(0, Math.round((at - now) / 1000));
  if (s < 60) return `in ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `in ${m} min`;
  const hrs = Math.floor(m / 60);
  return m % 60 ? `in ${hrs} h ${m % 60} min` : `in ${hrs} h`;
}

// ---- connecting ------------------------------------------------------------------------------

/** A heading and what to do next, for each kind of connection failure. */
export function explainConnectError(code: string): { title: string; hint: string } {
  switch (code) {
    case 'network':
      return { title: "Can't reach the server", hint: 'Check the address and port, that the server is up, and that a firewall allows SSH from here.' };
    case 'auth':
      return { title: 'Sign-in refused', hint: 'Check the user name and password, or that your public key is in ~/.ssh/authorized_keys on the server.' };
    case 'passphrase':
      return { title: 'The key needs its passphrase', hint: 'Retry and enter the passphrase for this key.' };
    case 'key_missing':
      return { title: 'No key to sign in with', hint: 'Edit the host and choose a key from the Keychain, or paste one when asked.' };
    case 'hostkey_changed':
      return { title: "The server's key changed", hint: 'If the server was not rebuilt, someone may be intercepting the connection. Do not continue unless you know why.' };
    case 'rejected':
      return { title: 'Cancelled', hint: "You did not trust the server's key, so nothing was sent to it." };
    default:
      return { title: 'Connection failed', hint: 'Retry. If it keeps failing, the connection log above shows the last step that worked.' };
  }
}

/**
 * The one-click VPSGUI install, typed into the host's shell. It downloads the installer from
 * vpsgui.dev to a file first (so it can be read), then runs it as root: directly when already root,
 * with sudo otherwise.
 */
export const VPSGUI_INSTALL_COMMAND =
  'curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && if [ "$(id -u)" = 0 ]; then sh vpsgui-install.sh; else sudo sh vpsgui-install.sh; fi';

// ---- host options ----------------------------------------------------------------------------

/** "NAME=value" lines into variables, or the first problem as a sentence. Blank lines and # comments are skipped. */
export function parseEnvText(text: string): { vars: { name: string; value: string }[]; error: string | null } {
  const vars: { name: string; value: string }[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) return { vars, error: `Line ${i + 1}: write NAME=value.` };
    const name = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { vars, error: `Line ${i + 1}: ${name} is not a valid name (letters, digits and _, not starting with a digit).` };
    if (vars.some((v) => v.name === name)) return { vars, error: `Line ${i + 1}: ${name} is set twice.` };
    vars.push({ name, value: line.slice(eq + 1).trim() });
  }
  if (vars.length > 32) return { vars, error: 'At most 32 variables.' };
  return { vars, error: null };
}

export function envToText(vars: { name: string; value: string }[] | undefined): string {
  return (vars ?? []).map((v) => `${v.name}=${v.value}`).join('\n');
}

/** Hosts a host may jump through: not itself, and not one that (eventually) jumps through it. */
export function jumpCandidates<T extends { id: string; jumpHostId?: string | null }>(all: T[], selfId: string | undefined): T[] {
  if (!selfId) return all;
  const byId = new Map(all.map((h) => [h.id, h]));
  const reachesSelf = (h: T): boolean => {
    let cur: T | undefined = h;
    for (let hops = 0; cur && hops < 10; hops++) {
      if (cur.id === selfId) return true;
      cur = cur.jumpHostId ? byId.get(cur.jumpHostId) : undefined;
    }
    return false;
  };
  return all.filter((h) => !reachesSelf(h));
}
