import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The installer is published at https://vpsgui.dev/install.sh. scripts/install.sh is the only copy
 * anyone edits; website/public/install.sh is what the site ships. These tests keep them identical
 * and keep the script safe to pipe, whatever order the checks run in.
 */

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8').replace(/\r\n/g, '\n');

const SOURCE = read('scripts/install.sh');
const PUBLISHED = read('website/public/install.sh');
const WORKFLOW = read('.github/workflows/website.yml');
const SITE_PKG = JSON.parse(read('website/package.json'));

describe('installer on the website', () => {
  it('serves exactly the script in scripts/install.sh', () => {
    // Fix it with: npm run sync:installer --prefix website
    expect(PUBLISHED).toBe(SOURCE);
  });

  it('copies the script before every build, so a deploy cannot serve a stale one', () => {
    expect(SITE_PKG.scripts.prebuild).toBe('node scripts/sync-installer.mjs');
    expect(SITE_PKG.scripts['sync:installer']).toBe('node scripts/sync-installer.mjs');
  });

  it('rebuilds the site when only the installer changes, and fails the deploy on a mismatch', () => {
    expect(WORKFLOW.match(/- 'scripts\/install\.sh'/g)?.length).toBe(2); // push and pull_request
    expect(WORKFLOW).toContain('cmp dist/install.sh ../scripts/install.sh');
  });

  it('is documented at the short URL everywhere, with the download-then-run one-liner', () => {
    const ONE_LINE = 'curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh';
    for (const doc of ['README.md', 'docs/LINUX_INSTALLATION.md', 'wiki/Installation.md', 'wiki/Getting-Started.md']) {
      expect(read(doc), doc).toContain(ONE_LINE);
    }
    expect(SOURCE).toContain(ONE_LINE);
  });
});

describe('installer is safe to pipe and to type at', () => {
  const code = SOURCE.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

  it('runs nothing until the whole script has arrived', () => {
    // Everything executable is inside main(), whose only call is the very last line. A download
    // that stops halfway is then a syntax error, not half an installer running as root.
    expect(SOURCE.trimEnd().endsWith('main "$@"')).toBe(true);
    const top = code.split('\nmain() {')[0];
    expect(top).not.toMatch(/\bsystemctl\b|\bapt-get\b|\btar -x|\brm -rf\b|\bcurl -f/);
  });

  it('accepts only a release number into the download URL and file name', () => {
    expect(SOURCE).toMatch(/valid_version\(\) \{/);
    expect(SOURCE).toMatch(/\*\[!0-9A-Za-z\.\+-\]\*/);
    // Both the --version flag and the menu prompt go through it, and so does the version GitHub reports.
    expect(SOURCE.match(/valid_version "\$\{VERSION\}"/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('never removes files a package manager owns', () => {
    expect(SOURCE).toMatch(/pkg_owner\(\) \{/);
    const uninstall = SOURCE.slice(SOURCE.indexOf('if [ "${UNINSTALL}" = 1 ]; then'));
    expect(uninstall.indexOf('pkg_owner')).toBeGreaterThan(-1);
    expect(uninstall.indexOf('pkg_owner')).toBeLessThan(uninstall.indexOf('rm -rf'));
    expect(SOURCE).toContain('sudo apt remove vpsgui');
    expect(SOURCE).toContain('sudo dnf remove vpsgui');
  });

  it('does not end the installer on a lone Esc, and needs room to redraw', () => {
    // A split arrow-key sequence over slow SSH must not quit; only q does.
    expect(SOURCE).toMatch(/\*\) KEY=other ;; esac ;;/);
    expect(SOURCE).not.toContain('"") KEY=quit ;; *) KEY=other');
    expect(SOURCE).toMatch(/"\$\{ROWS:-0\}" -ge 14/);
  });

  it('uses the portable four-digit escape in printf %b data', () => {
    const art = /sponsor_art\(\) \{ cat <<'ART'\n([\s\S]*?)\nART/.exec(SOURCE)?.[1] ?? '';
    expect(art).toContain('\\0033[');
    expect(art).not.toMatch(/\\033\[/);
  });

  it('says why there is no release, and points at the source install', () => {
    expect(SOURCE).toMatch(/no published release found at https:\/\/github\.com\/\$\{REPO\}\/releases/);
    expect(SOURCE).toContain('#setup');
    expect(read('README.md')).toMatch(/^## Setup$/m);
  });
});
