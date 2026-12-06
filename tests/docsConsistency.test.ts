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
    // Roles are enforced by the agent on every request, so "labels" is wrong now.
    /roles are labels/i,
    /labels the agent does not enforce/i,
    /roles? (is|are) not enforced/i,
    // The console no longer holds the agent token, so nobody is told to paste it into Settings.
    /Settings\s*(→|->|&rarr;)\s*Agent Token/i,
    /paste (it|the (agent )?token)[^.\n]{0,40}\bunder\b[^.\n]{0,20}Settings/i,
  ];

  it('no document still says there is no real sign-in', () => {
    for (const file of DOCS) {
      const text = read(file);
      for (const phrase of STALE) expect(text, `${file} matches ${phrase}`).not.toMatch(phrase);
    }
  });

  it('every place that documents roles says the agent enforces them', () => {
    const mentions = ['README.md', 'wiki/Authentication.md', 'wiki/CLI-and-SDKs.md', 'sdk/node/README.md', 'sdk/python/README.md'];
    for (const file of mentions) {
      const text = read(file);
      expect(text, file).toMatch(/--role/);
      expect(text, file).toMatch(/enforce/i);
    }
    expect(read('docs/SECURITY.md')).toMatch(/^## Roles$/m);
    expect(read('website/src/data/faq.ts')).toMatch(/enforces five roles/i);
    expect(read('website/public/llms.txt')).toMatch(/five roles the agent enforces/i);
  });

  it('the role table in the docs agrees with the agent: the same roles, and the root-equivalent ones', () => {
    const agent = read('agent/server.js');
    const block = agent.slice(agent.indexOf('const ROLE_PERMISSIONS = {'), agent.indexOf('};', agent.indexOf('const ROLE_PERMISSIONS = {')));
    const roles = [...block.matchAll(/^\s{2}(\w+): \[/gm)].map((m) => m[1]);
    expect(roles).toEqual(['viewer', 'developer', 'devops', 'admin', 'owner']);
    const perms = (role: string) => new RegExp(`\\s${role}: \\[([^\\]]*)\\]`).exec(block)![1];
    // viewer and developer cannot write files or run anything; devops can write files; only admin and owner get the shell and secrets.
    for (const role of ['viewer', 'developer']) {
      expect(perms(role), role).not.toMatch(/files:write|operate|shell|secrets/);
    }
    expect(perms('devops')).toMatch(/files:write/);
    expect(perms('devops')).not.toMatch(/shell|secrets/);
    for (const role of ['admin', 'owner']) expect(perms(role), role).toMatch(/shell/);
    // And every doc table names devops as root-equivalent.
    for (const file of ['README.md', 'docs/SECURITY.md', 'wiki/Authentication.md', 'wiki/Security-Model.md']) {
      expect(read(file), file).toMatch(/\| `devops` \|[^\n]*\*\*Yes\*\*/);
      expect(read(file), file).toMatch(/\| `viewer` \|[^\n]*\| No \|/);
    }
  });
});

describe('the console and the agent token', () => {
  const SRC = walk('src', ['.ts', '.tsx']);

  it('never writes the token to storage or reads it back to send', () => {
    for (const file of SRC) {
      const text = read(file);
      expect(text, `${file} stores the token`).not.toMatch(/setItem\(\s*(AGENT_TOKEN|['"]vpsgui_auth_token)/);
    }
    // The client's only contact with the old key is deleting it.
    const client = read('src/api/client.ts');
    expect(client).not.toMatch(/getItem\(/);
    expect(client).not.toMatch(/Authorization: `Bearer \$\{token\}`/);
    expect(client).toMatch(/removeItem\(AGENT_TOKEN_STORAGE_KEY\)/);
  });

  it('has no Settings field for it, and the first-run screen asks for it once', () => {
    expect(read('src/features/settings/SettingsPage.tsx')).not.toMatch(/type="password"/);
    expect(read('src/auth/AuthPage.tsx')).toMatch(/htmlFor="vpsgui-agent-token"/);
    expect(read('src/auth/AuthPage.tsx')).toMatch(/setAgentToken\(''\)/);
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
