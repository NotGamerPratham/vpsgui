import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The documentation lives in several places (README, docs/, the wiki, the website's data files,
 * llms.txt) and they drifted: for months several of them said VPSGUI had "no user accounts" and a
 * "local profile gate" after real sign-in had shipped. These tests keep the claims that matter
 * consistent, and the wiki's links alive.
 */

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8').replace(/\r\n/g, '\n');

function walk(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const name of readdirSync(resolve(root, dir))) {
    const rel = join(dir, name);
    const full = resolve(root, rel);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === 'dist') continue;
      out.push(...walk(rel, exts));
    } else if (exts.some((e) => name.endsWith(e))) {
      out.push(rel.replace(/\\/g, '/'));
    }
  }
  return out;
}

const DOCS = [
  'README.md',
  ...walk('docs', ['.md']),
  ...walk('wiki', ['.md']),
  ...walk('website/src', ['.ts', '.tsx']),
  'website/public/llms.txt',
];

describe('authentication claims', () => {
  // Real sign-in shipped in August (scrypt, HttpOnly session). These phrases describe the login page
  // before that, and are wrong now.
  const STALE = [
    /local profile gate/i,
    /no user database/i,
    /no user accounts/i,
    /ships no user database/i,
    /the gate is not authentication/i,
    /there is no user authentication/i,
    /no session management/i,
  ];

  it('no document still says there is no real sign-in', () => {
    for (const file of DOCS) {
      const text = read(file);
      for (const phrase of STALE) expect(text, `${file} matches ${phrase}`).not.toMatch(phrase);
    }
  });

  it('every place that documents roles says they are labels the agent does not enforce', () => {
    const mentions = ['README.md', 'wiki/Authentication.md', 'wiki/CLI-and-SDKs.md', 'sdk/node/README.md', 'sdk/python/README.md'];
    for (const file of mentions) {
      const text = read(file);
      expect(text, file).toMatch(/--role/);
      expect(text, file).toMatch(/not enforce|not enforced|labels/i);
    }
    expect(read('docs/SECURITY.md')).toMatch(/it is a label/i);
    expect(read('website/src/data/faq.ts')).toMatch(/roles are labels/i);
  });
});

describe('the wiki', () => {
  const pages = new Set(readdirSync(resolve(root, 'wiki')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));

  it('every [[link]] and (Page) link points at a page that exists', () => {
    for (const file of walk('wiki', ['.md'])) {
      const text = read(file);
      for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
        const target = m[1].includes('|') ? m[1].split('|')[1] : m[1];
        expect(pages.has(target.trim().replace(/ /g, '-')), `${file}: [[${m[1]}]]`).toBe(true);
      }
      for (const m of text.matchAll(/\]\(([A-Z][A-Za-z-]+)(?:#[^)]*)?\)/g)) {
        expect(pages.has(m[1]), `${file}: (${m[1]})`).toBe(true);
      }
    }
  });

  it('lists the terminal app page in the sidebar and on the home page', () => {
    expect(existsSync(resolve(root, 'wiki/Terminal-App.md'))).toBe(true);
    expect(read('wiki/_Sidebar.md')).toContain('[[Terminal App|Terminal-App]]');
    expect(read('wiki/Home.md')).toContain('(Terminal-App)');
  });
});

describe('the terminal app is described the same way everywhere', () => {
  const surfaces = ['README.md', 'apps/terminal/README.md', 'wiki/Terminal-App.md', 'website/src/data/docs.ts'];

  it('says what has not been run, not just what has', () => {
    for (const file of surfaces) {
      expect(read(file), file).toMatch(/not yet (been )?(built or )?(run|measured)|has not (yet )?(been )?(measured|run)|Not built/i);
    }
  });

  it('never claims a 1 GB device was measured', () => {
    for (const file of [...surfaces, 'website/src/data/faq.ts']) {
      // A positive claim ("it runs on a 1 GB device"), not the disclaimer "has not been run on one".
      expect(read(file), file).not.toMatch(/\bit runs on a 1 GB (phone|device)|\bruns on a 1 GB (phone|device)/i);
    }
  });

  it('distinguishes the SSH app from the console terminal that runs over HTTP', () => {
    expect(read('website/src/data/limits.ts')).toMatch(/not an SSH client/i);
    expect(read('website/src/data/limits.ts')).toMatch(/VPSGUI Terminal/);
    expect(read('wiki/Terminal-App.md')).toMatch(/over\s+HTTP/);
  });
});
