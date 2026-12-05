import { describe, expect, it } from 'vitest';

import { applyCtrl, filterHosts, filterSnippets, hostLabel, recentHosts, snippetKeystrokes, timeAgo, toBytes } from '../src/logic';
import { DEFAULT_THEME, THEMES, themeById } from '../src/themes';
import type { Host, Snippet } from '../src/types';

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
