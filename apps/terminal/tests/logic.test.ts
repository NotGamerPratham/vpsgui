import { describe, expect, it } from 'vitest';

import {
  applyCtrl,
  authorizedKeysCommand,
  filterHosts,
  filterKeys,
  filterSnippets,
  filterVisibleEntries,
  formatBytes,
  formatMode,
  hostLabel,
  installerUrl,
  isNewer,
  joinRemotePath,
  keyShortType,
  latestTerminalVersion,
  parentRemotePath,
  recentHosts,
  snippetKeystrokes,
  timeAgo,
  toBytes,
} from '../src/logic';
import { DEFAULT_THEME, THEMES, themeById } from '../src/themes';
import type { Host, KeyEntry, Snippet } from '../src/types';

const snip = (name: string, command: string): Snippet => ({ id: name, name, command });
const host = (over: Partial<Host>): Host => ({ id: 'x', name: 'web', host: '203.0.113.7', port: 22, username: 'root', auth: 'password', ...over });

describe('filtering', () => {
  const snippets = [snip('Update System', 'apt update && apt upgrade -y'), snip('Docker Containers', 'docker ps -a'), snip('Check Specs', 'neofetch')];

  it('matches every word, in any order, in the name or the command', () => {
    expect(filterSnippets(snippets, 'docker').map((s) => s.name)).toEqual(['Docker Containers']);
    expect(filterSnippets(snippets, 'upgrade system').map((s) => s.name)).toEqual(['Update System']);
    expect(filterSnippets(snippets, 'APT')).toHaveLength(1);
    expect(filterSnippets(snippets, 'nothing like this')).toEqual([]);
  });

  it('returns the list untouched for an empty or blank query', () => {
    expect(filterSnippets(snippets, '')).toBe(snippets);
    expect(filterSnippets(snippets, '   ')).toBe(snippets);
  });

  it('finds hosts by name, user, address or port', () => {
    const hosts = [host({ name: 'web-1' }), host({ id: 'b', name: 'db', host: '10.0.0.5', port: 2222, username: 'deploy' })];
    expect(filterHosts(hosts, 'deploy').map((h) => h.name)).toEqual(['db']);
    expect(filterHosts(hosts, '2222').map((h) => h.name)).toEqual(['db']);
    expect(filterHosts(hosts, 'web').map((h) => h.name)).toEqual(['web-1']);
  });
});

describe('snippet keystrokes', () => {
  it('inserting types the command and leaves the Enter to the person', () => {
    expect(snippetKeystrokes('ls -la', false)).toBe('ls -la');
  });

  it('running presses Enter', () => {
    expect(snippetKeystrokes('ls -la', true)).toBe('ls -la\r');
  });

  it('turns line feeds into the carriage returns a terminal expects', () => {
    expect(snippetKeystrokes('cd /tmp\nls', true)).toBe('cd /tmp\rls\r');
    expect(snippetKeystrokes('a\r\nb', false)).toBe('a\rb');
  });
});

describe('history', () => {
  it('lists connected hosts, most recent first, and leaves out the rest', () => {
    const list = [host({ id: 'a', lastConnected: 100 }), host({ id: 'b' }), host({ id: 'c', lastConnected: 300 }), host({ id: 'd', lastConnected: 0 })];
    expect(recentHosts(list).map((h) => h.id)).toEqual(['c', 'a']);
  });

  it('words elapsed time plainly', () => {
    const now = 1_800_000_000_000;
    const ago = (s: number) => timeAgo(now / 1000 - s, now);
    expect(ago(10)).toBe('just now');
    expect(ago(5 * 60)).toBe('5 min ago');
    expect(ago(3 * 3600)).toBe('3 h ago');
    expect(ago(2 * 86400)).toBe('2 d ago');
    expect(ago(40 * 86400)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('shows the port only when it is not the default', () => {
    expect(hostLabel(host({}))).toBe('root@203.0.113.7');
    expect(hostLabel(host({ port: 2222 }))).toBe('root@203.0.113.7:2222');
  });
});

describe('Ctrl and bytes', () => {
  it('turns Ctrl+letter into the control code a terminal sends', () => {
    expect(applyCtrl('c')).toBe('\x03');
    expect(applyCtrl('C')).toBe('\x03');
    expect(applyCtrl('d')).toBe('\x04');
    expect(applyCtrl('z')).toBe('\x1a');
    expect(applyCtrl('[')).toBe('\x1b');
    expect(applyCtrl(' ')).toBe('\x00');
  });

  it('leaves multi-character input and keys with no control code alone', () => {
    expect(applyCtrl('ab')).toBe('ab');
    expect(applyCtrl('1')).toBe('1');
    expect(applyCtrl('\x1b[A')).toBe('\x1b[A');
  });

  it('encodes text as UTF-8', () => {
    expect(toBytes('a')).toEqual([97]);
    expect(toBytes('é')).toEqual([0xc3, 0xa9]);
    expect(toBytes('\r')).toEqual([13]);
  });
});

// WCAG contrast of a hex colour against another.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('themes', () => {
  it('has unique ids and starts on Obsidian', () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(DEFAULT_THEME.id).toBe('obsidian');
    expect(themeById('nope')).toBe(DEFAULT_THEME);
    expect(themeById(undefined)).toBe(DEFAULT_THEME);
    expect(themeById('nord').name).toBe('Nord');
  });

  it('keeps text readable: terminal text and panel text both reach WCAG AA (4.5:1)', () => {
    for (const t of THEMES) {
      expect(contrast(t.terminal.foreground!, t.terminal.background!), `${t.id} terminal`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.chrome.fg, t.chrome.panel), `${t.id} panel text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.chrome.muted, t.chrome.panel), `${t.id} muted text`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('paints the terminal background the same as the window, so there is no seam', () => {
    for (const t of THEMES) expect(t.terminal.background, t.id).toBe(t.chrome.bg);
  });
});

describe('updates', () => {
  it('compares versions numerically, not as text', () => {
    expect(isNewer('0.1.1', '0.1.0')).toBe(true);
    expect(isNewer('0.10.0', '0.9.0')).toBe(true);
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.0.9', '0.1.0')).toBe(false);
    expect(isNewer('latest', '0.1.0')).toBe(false);
    expect(isNewer('0.2.0-rc1', '0.1.0')).toBe(false);
  });

  it('takes the newest published terminal release and ignores drafts, prereleases and the console', () => {
    const list = [
      { tag_name: 'terminal-v0.3.0', draft: true },
      { tag_name: 'v1.9.0' },
      { tag_name: 'terminal-v0.2.0-beta', prerelease: true },
      { tag_name: 'terminal-v0.2.0' },
      { tag_name: 'terminal-v0.1.0' },
    ];
    expect(latestTerminalVersion(list)).toBe('0.2.0');
    expect(latestTerminalVersion([{ tag_name: 'v1.9.0' }])).toBeNull();
    expect(latestTerminalVersion([])).toBeNull();
  });

  it('links the installer for the device, or the release page when it cannot tell', () => {
    const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    expect(installerUrl(win, '0.2.0')).toBe('https://github.com/NotGamerPratham/vpsgui/releases/download/terminal-v0.2.0/VPSGUI.Terminal_0.2.0_x64-setup.exe');
    expect(installerUrl('Mozilla/5.0 (X11; Linux x86_64)', '0.2.0')).toMatch(/_amd64\.AppImage$/);
    expect(installerUrl('Mozilla/5.0 (Macintosh; Intel Mac OS X)', '0.2.0')).toBe('https://github.com/NotGamerPratham/vpsgui/releases/tag/terminal-v0.2.0');
    expect(installerUrl('Mozilla/5.0 (Linux; Android 14)', '0.2.0')).toMatch(/\/tag\/terminal-v0\.2\.0$/);
  });
});

describe('keychain helpers', () => {
  const keys: KeyEntry[] = [
    {
      id: 'k1',
      name: 'prod-box',
      keyType: 'ssh-ed25519',
      fingerprint: 'SHA256:abc123',
      publicKey: 'ssh-ed25519 AAAA ops@prod',
      path: '~/.ssh/id_ed25519',
      encrypted: true,
      managed: true,
      createdAt: 1,
    },
    {
      id: 'k2',
      name: 'legacy-rsa',
      keyType: 'ssh-rsa',
      fingerprint: 'SHA256:xyz999',
      publicKey: 'ssh-rsa BBBB ops@old',
      path: '~/.ssh/id_rsa',
      encrypted: false,
      managed: false,
      createdAt: 2,
    },
  ];

  it('filters keys by name, type, fingerprint or path', () => {
    expect(filterKeys(keys, 'ed25519').map((k) => k.id)).toEqual(['k1']);
    expect(filterKeys(keys, 'xyz999').map((k) => k.id)).toEqual(['k2']);
    expect(filterKeys(keys, 'prod').map((k) => k.id)).toEqual(['k1']);
  });

  it('abbreviates algorithm names and builds safe authorized_keys commands', () => {
    expect(keyShortType('ssh-ed25519')).toBe('ed25519');
    expect(keyShortType('ecdsa-sha2-nistp256')).toBe('ecdsa-256');
    expect(keyShortType('ssh-rsa')).toBe('rsa');
    expect(authorizedKeysCommand("ssh-ed25519 AAAA bob's-laptop")).toContain("bob'\\''s-laptop");
  });
});

describe('SFTP path and formatting helpers', () => {
  it('joins and navigates POSIX remote paths cleanly', () => {
    expect(joinRemotePath('/', 'etc')).toBe('/etc');
    expect(joinRemotePath('/var/www/', 'index.html')).toBe('/var/www/index.html');
    expect(parentRemotePath('/var/www/html')).toBe('/var/www');
    expect(parentRemotePath('/var')).toBe('/');
    expect(parentRemotePath('/')).toBe('/');
  });

  it('formats sizes and POSIX permission bits', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(15 * 1024 * 1024)).toBe('15 MB');
    expect(formatMode(0o100644)).toBe('rw-r--r--');
    expect(formatMode(0o040755)).toBe('rwxr-xr-x');
  });

  it('hides dotfiles unless requested', () => {
    const entries = [{ name: '.env' }, { name: 'README.md' }, { name: '.ssh' }];
    expect(filterVisibleEntries(entries, false).map((e) => e.name)).toEqual(['README.md']);
    expect(filterVisibleEntries(entries, true).map((e) => e.name)).toEqual(['.env', 'README.md', '.ssh']);
  });
});
