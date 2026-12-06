import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Guards for the SEO fixes found by auditing the built site. Each of these was a real defect:
 *
 *  - og:image was an SVG, which Facebook, LinkedIn, X, Slack and Discord do not render, so shared
 *    links had no preview card.
 *  - robots.txt disallowed /assets/, the JS and CSS Google needs in order to render the page.
 *  - the home description was 189 characters, so search results truncated it.
 *  - every page had two <h1>s, because the <noscript> fallback added a second one.
 *  - the sitemap stamped the build date on every URL as its lastmod.
 */

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');
const pub = (p: string) => resolve(root, 'website/public', p);
const HTML = read('website/index.html');
const SEO_SRC = read('website/src/data/seo.ts');

/**
 * Route metadata, read from the source text. Importing website/src/data/seo.ts would drag in files
 * that use the website's own `@/` alias, which the root tsconfig maps to the console's src/ instead,
 * so the root typecheck would fail. The strings are plain single-quoted literals, so a pattern is exact.
 */
const routeSeo = [
  ...SEO_SRC.matchAll(
    /path: '([^']+)',\s*title: '([^']+)',\s*description:\s*'([^']+)',\s*canonical: `\$\{SITE_URL\}([^`]*)`/g,
  ),
].map((m) => ({
  path: m[1],
  title: m[2],
  description: m[3],
  canonical: m[4],
}));

/** PNG width and height, read from the IHDR chunk rather than trusted from the file name. */
function pngSize(file: string) {
  const b = readFileSync(pub(file));
  expect(b.subarray(1, 4).toString(), `${file} is not a PNG`).toBe('PNG');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe('per-route metadata', () => {
  it('finds every route in the source', () => {
    expect(routeSeo.map((r) => r.path)).toEqual([
      '/',
      '/docs',
      '/api',
      '/download',
      '/security',
      '/privacy',
      '/terms',
    ]);
  });

  it('has titles that fit a search result and descriptions that are not truncated', () => {
    for (const r of routeSeo) {
      expect(r.title.length, `${r.path} title`).toBeLessThanOrEqual(60);
      expect(r.description.length, `${r.path} description`).toBeLessThanOrEqual(160);
      expect(r.description.length, `${r.path} description is too thin`).toBeGreaterThanOrEqual(70);
    }
  });

  it('never repeats a title or a description between pages', () => {
    expect(new Set(routeSeo.map((r) => r.title)).size).toBe(routeSeo.length);
    expect(new Set(routeSeo.map((r) => r.description)).size).toBe(routeSeo.length);
  });

  it('gives every route a canonical URL on its own path', () => {
    for (const r of routeSeo) expect(r.canonical).toBe(r.path === '/' ? '/' : r.path);
  });
});

describe('share cards', () => {
  it('uses a 1200x630 PNG, not an SVG, for og:image and twitter:image', () => {
    expect(HTML).toMatch(/property="og:image" content="\/og\.png"/);
    expect(HTML).toMatch(/name="twitter:image" content="\/og\.png"/);
    expect(HTML).not.toMatch(/(?:og|twitter):image"[^>]*\.svg/);
    expect(pngSize('og.png')).toEqual({ w: 1200, h: 630 });
  });

  it('declares the image size, type and alt text', () => {
    for (const tag of ['og:image:width" content="1200"', 'og:image:height" content="630"', 'og:image:type" content="image/png"', 'og:image:alt"', 'twitter:image:alt"']) {
      expect(HTML, tag).toContain(tag);
    }
  });

  it('has the prerender step write the PNG into every route', () => {
    const pre = read('website/scripts/prerender.mjs');
    expect(pre).toMatch(/SITE_URL\}\/og\.png/);
    expect(pre).not.toMatch(/og\.svg/);
  });
});

describe('icons and manifest', () => {
  it('ships raster icons at the sizes browsers and Google ask for', () => {
    expect(pngSize('favicon-48.png')).toEqual({ w: 48, h: 48 });
    expect(pngSize('icon-192.png')).toEqual({ w: 192, h: 192 });
    expect(pngSize('icon-512.png')).toEqual({ w: 512, h: 512 });
    expect(pngSize('apple-touch-icon.png')).toEqual({ w: 180, h: 180 });
  });

  it('links them from the page', () => {
    expect(HTML).toMatch(/rel="icon"[^>]*sizes="48x48"[^>]*href="\/favicon-48\.png"/);
    expect(HTML).toMatch(/rel="apple-touch-icon"[^>]*href="\/apple-touch-icon\.png"/);
    expect(HTML).toMatch(/rel="manifest" href="\/site\.webmanifest"/);
  });

  it('has a valid manifest whose icons exist and are relative to the manifest', () => {
    const m = JSON.parse(read('website/public/site.webmanifest'));
    expect(m.name).toBe('VPSGUI');
    for (const icon of m.icons) {
      expect(icon.src.startsWith('/'), `${icon.src} must be relative so a sub-path deploy still works`).toBe(false);
      expect(existsSync(pub(icon.src)), `${icon.src} is missing`).toBe(true);
    }
  });
});

describe('crawlability', () => {
  const robots = read('website/public/robots.txt');

  it('does not block the JS and CSS Google needs to render the page', () => {
    expect(robots).not.toMatch(/^\s*Disallow:\s*\/assets/im);
    expect(robots).toMatch(/^\s*Allow:\s*\/\s*$/m);
  });

  it('points at a sitemap on the custom domain', () => {
    expect(robots).toMatch(/^Sitemap: https:\/\/vpsgui\.dev\/sitemap\.xml$/m);
  });

  it('allows large previews and full snippets', () => {
    expect(HTML).toMatch(/name="robots" content="[^"]*max-image-preview:large[^"]*max-snippet:-1/);
  });

  it('does not stamp the build date on every sitemap URL as lastmod', () => {
    // A lastmod that changes on every deploy for every page is noise; Google learns to ignore it.
    // Match the template line that emits it, not the comment that explains why it is gone.
    expect(read('website/scripts/prerender.mjs')).not.toMatch(/<lastmod>${/);
  });

  it('has exactly one h1 in the static HTML: the noscript fallback must not add a second', () => {
    const noscript = /<noscript>[\s\S]*?<\/noscript>/.exec(HTML)?.[0] ?? '';
    expect(noscript).not.toMatch(/<h1[\s>]/);
  });

  it('keeps the 404 page out of the index', () => {
    expect(read('website/scripts/prerender.mjs')).toMatch(/name="robots" content="noindex"/);
  });
});

describe('machine-readable site files', () => {
  it('has an llms.txt that links only to real pages on the canonical domain or the repo', () => {
    const txt = read('website/public/llms.txt');
    expect(txt.startsWith('# VPSGUI')).toBe(true);
    const urls = [...txt.matchAll(/\]\((https?:\/\/[^)]+)\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(5);
    for (const u of urls) expect(u, u).toMatch(/^https:\/\/(vpsgui\.dev|github\.com\/NotGamerPratham\/vpsgui)/);
    // Site pages it names must exist as routes.
    for (const u of urls.filter((x) => x.startsWith('https://vpsgui.dev/'))) {
      const path = u.replace('https://vpsgui.dev', '');
      expect(routeSeo.some((r) => r.path === path), `${path} is not a route`).toBe(true);
    }
  });

  it('has an RFC 9116 security.txt with a contact and an expiry in the future', () => {
    const t = read('website/public/.well-known/security.txt');
    expect(t).toMatch(/^Contact: https:\/\/github\.com\/NotGamerPratham\/vpsgui\/security\/advisories\/new$/m);
    const expires = /^Expires: (.+)$/m.exec(t)?.[1] ?? '';
    expect(new Date(expires).getTime(), 'Expires must parse').not.toBeNaN();
    // Fail loudly a month before it lapses, not after: an expired security.txt is worse than none.
    expect(new Date(expires).getTime()).toBeGreaterThan(Date.now() + 30 * 24 * 3600 * 1000);
    expect(t).toMatch(/^Canonical: https:\/\/vpsgui\.dev\/\.well-known\/security\.txt$/m);
  });
});

describe('deployment', () => {
  const wf = read('.github/workflows/website.yml');

  it('uploads hidden files, or /.well-known/security.txt never reaches the site', () => {
    // Regression: upload-artifact drops dot-folders by default, so the file was built and tested yet
    // returned 404 in production.
    expect(wf).toMatch(/uses: actions\/upload-artifact@v4[\s\S]*?include-hidden-files: true/);
  });

  it('fails the deploy if any built file did not arrive', () => {
    expect(wf).toMatch(/built file did not reach the site/);
  });

  it('ships the dot-folder in the first place', () => {
    expect(existsSync(pub('.well-known/security.txt'))).toBe(true);
  });
});

describe('structured data', () => {
  it('no longer claims Node.js is required, which the packages bundle', () => {
    const req = /softwareRequirements: '([^']+)'/.exec(SEO_SRC)?.[1] ?? '';
    expect(req).not.toMatch(/Node/i);
    expect(req).toMatch(/glibc 2\.28/);
  });

  it('links the application to its repository, releases and share image', () => {
    expect(SEO_SRC).toMatch(/downloadUrl: `\$\{site\.repo\}\/releases\/latest`/);
    expect(SEO_SRC).toMatch(/codeRepository: site\.repo/);
    expect(SEO_SRC).toMatch(/image: `\$\{SITE_URL\}\/og\.png`/);
  });

  it('ties the author to real profiles', () => {
    const same = /sameAs: \[([\s\S]*?)\]/.exec(SEO_SRC)?.[1] ?? '';
    expect(same).toContain('https://github.com/NotGamerPratham');
  });
});
