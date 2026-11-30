import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The hosting sponsor (NGP Cloud) appears on four surfaces: the README, the website, the wiki, and
 * the logo file they share. NGP Cloud is run by the project's author, so every surface has to say
 * so, and the logo has to stay a clean, unmodified, safely embeddable file.
 */

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');

const LOGO = 'website/public/sponsors/ngp-cloud.svg';
const SITE_DATA = read('website/src/data/site.ts');
const SECTION = read('website/src/components/sections/sponsor.tsx');
const FOOTER = read('website/src/components/site-footer.tsx');
const HOME = read('website/src/pages/home.tsx');
const README = read('README.md');
const WIKI_SPONSORS = read('wiki/Sponsors.md');

describe('sponsor logo', () => {
  it('is present and small', () => {
    expect(existsSync(resolve(root, LOGO))).toBe(true);
    expect(statSync(resolve(root, LOGO)).size).toBeLessThan(64 * 1024);
  });

  it('is a plain image: no script, handlers, foreign objects or external references', () => {
    // It was downloaded from a third-party host. An SVG can carry script, so assert it does not.
    const svg = read(LOGO);
    expect(svg).toMatch(/^<svg\b/);
    for (const bad of [/<script/i, /\son[a-z]+\s*=/i, /<foreignObject/i, /javascript:/i, /@import/i, /(?:xlink:)?href\s*=\s*["']https?:/i, /url\(\s*["']?https?:/i]) {
      expect(svg, `unexpected ${bad}`).not.toMatch(bad);
    }
  });
});

describe('website', () => {
  it('has a sponsor record that points at NGP Cloud over https', () => {
    expect(SITE_DATA).toMatch(/name: 'NGP Cloud'/);
    expect(SITE_DATA).toMatch(/url: 'https:\/\/ngpcloud\.in'/);
  });

  it('builds the logo path from the base URL, so it works at the root and under a sub-path', () => {
    expect(SITE_DATA).toMatch(/logo: `\$\{import\.meta\.env\.BASE_URL\}sponsors\/ngp-cloud\.svg`/);
  });

  it('shows the section on the home page and credits it in the footer', () => {
    expect(HOME).toContain("components/sections/sponsor");
    expect(HOME).toContain('<Sponsor />');
    expect(FOOTER).toContain('Hosting sponsored by');
  });

  it('no longer claims independence from every hosting provider', () => {
    // The footer used to say "Not affiliated with any hosting provider", which a sponsor makes false.
    expect(FOOTER).not.toMatch(/not affiliated/i);
  });

  it('discloses that the sponsor is run by the author, and marks the link as sponsored', () => {
    expect(SECTION).toMatch(/is run by/);
    expect(SECTION).toMatch(/rel="sponsored/);
    expect(FOOTER).toMatch(/rel="sponsored/);
  });

  it('keeps the logo at or above the 24px minimum NGP Cloud requires', () => {
    // Tailwind height classes on the <img>; h-6 is 24px, anything smaller breaks the brand rules.
    const img = /<img[\s\S]*?\/>/.exec(SECTION)?.[0] ?? '';
    const h = /\bh-(\d+)\b/.exec(img)?.[1];
    expect(Number(h)).toBeGreaterThanOrEqual(6);
    expect(img).not.toMatch(/\b(grayscale|opacity-|blur|drop-shadow|invert|hue-rotate)/);
  });
});

describe('README and wiki', () => {
  it('credit NGP Cloud, with the disclosure, using the shared logo file', () => {
    expect(README).toContain('website/public/sponsors/ngp-cloud.svg');
    expect(README).toMatch(/NGP Cloud is run by VPSGUI's author/);
    expect(WIKI_SPONSORS).toMatch(/NGP Cloud is run by/);
    expect(WIKI_SPONSORS).toContain('website/public/sponsors/ngp-cloud.svg');
  });

  it('link the sponsor from the wiki footer and sidebar', () => {
    expect(read('wiki/_Footer.md')).toContain('NGP Cloud');
    expect(read('wiki/_Sidebar.md')).toContain('[[Sponsors]]');
  });
});
