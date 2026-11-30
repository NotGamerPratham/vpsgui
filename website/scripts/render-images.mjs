/**
 * Regenerates the raster images in public/ from the two SVG sources.
 *
 *   npm i --no-save @resvg/resvg-js geist
 *   node scripts/render-images.mjs
 *
 * Why this exists: og.svg is the source of truth for the share card, but Facebook, LinkedIn, X, Slack
 * and Discord will not render an SVG for a link preview, so the page has to point at a PNG. The same
 * goes for the touch icon and the manifest icons. The PNGs are committed (the build does not run
 * this), which keeps the build free of a native image dependency; run it again whenever og.svg or
 * favicon.svg changes, and commit the result.
 *
 * Both packages are installed with --no-save on purpose: they are only needed for this one-off, so
 * they stay out of package.json and the lockfile. Geist is the typeface the site and og.svg use; it
 * is open source (SIL OFL) and ships TTFs, which the renderer needs (it cannot read woff2).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pub = resolve(here, '../public');

const { Resvg } = await import('@resvg/resvg-js');
// By path, not require.resolve: the geist package does not export its package.json.
const geist = resolve(here, '../node_modules/geist');
const fontFiles = [
  `${geist}/dist/fonts/geist-sans/Geist-Medium.ttf`,
  `${geist}/dist/fonts/geist-sans/Geist-Regular.ttf`,
  `${geist}/dist/fonts/geist-mono/GeistMono-Regular.ttf`,
];

function render(svgFile, width, out, opts = {}) {
  const svg = readFileSync(resolve(pub, svgFile), 'utf8');
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    // System fonts stay on so the serif italic accent in og.svg falls back to Georgia.
    font: { loadSystemFonts: true, fontFiles },
    ...opts,
  })
    .render()
    .asPng();
  writeFileSync(resolve(pub, out), png);
  console.log(out.padEnd(22), `${width}px`, `${png.length} bytes`);
}

render('og.svg', 1200, 'og.png'); // share card, 1200x630
render('favicon.svg', 48, 'favicon-48.png'); // Google builds the result favicon from a multiple of 48px
render('favicon.svg', 192, 'icon-192.png'); // web app manifest
render('favicon.svg', 512, 'icon-512.png'); // web app manifest
// iOS fills transparency with black anyway; make that explicit and the icon square.
render('favicon.svg', 180, 'apple-touch-icon.png', { background: '#000000' });
