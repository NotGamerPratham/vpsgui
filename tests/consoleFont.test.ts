import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The console uses Calibri and nothing else.
 *
 * Calibri is not a web font and cannot be bundled (it is licensed with Windows and Office), so the
 * stack leans on the operating system's own copy, with Carlito (the metric-compatible open clone
 * that Linux ships) as the fallback that keeps layout from shifting. These tests keep any other
 * typeface, and any request to a font CDN, from creeping back in.
 */

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');

const STACK = 'Calibri, Carlito, sans-serif';

/** Every source file under src/, so a stray inline font-family cannot hide in a component. */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const SRC = walk(resolve(root, 'src')).filter((f) => /\.(tsx?|css)$/.test(f));

describe('console font', () => {
  it('sets Calibri on the document', () => {
    expect(read('src/index.css')).toContain(`font-family: ${STACK};`);
  });

  it('maps both Tailwind families to Calibri, so the ~190 font-mono usages follow', () => {
    const cfg = read('tailwind.config.js');
    expect(cfg).toMatch(/sans: \['Calibri', 'Carlito', 'sans-serif'\]/);
    expect(cfg).toMatch(/mono: \['Calibri', 'Carlito', 'sans-serif'\]/);
  });

  it('lists no other typeface anywhere in the console source', () => {
    const banned = /JetBrains|Fira Code|Geist|Inter\b|Roboto|Helvetica|Arial|Segoe|SF Pro|SFMono|Menlo|Consolas|ui-monospace|ui-sans-serif|system-ui/;
    const offenders: string[] = [];
    for (const f of [...SRC, resolve(root, 'tailwind.config.js'), resolve(root, 'index.html')]) {
      for (const [i, line] of readFileSync(f, 'utf-8').split('\n').entries()) {
        // Comments may name a typeface to explain why it is gone.
        if (/^\s*(\/\/|\/\*|\*)/.test(line)) continue;
        if (banned.test(line) && /font/i.test(line)) offenders.push(`${f.replace(root, '')}:${i + 1}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('declares font-family only through the one stack', () => {
    for (const f of SRC) {
      for (const m of readFileSync(f, 'utf-8').matchAll(/font-family:\s*([^;]+);/g)) {
        expect(m[1].trim(), `${f.replace(root, '')} declares a different font-family`).toBe(STACK);
      }
    }
  });

  it('loads no web font: no Google Fonts or other font CDN request', () => {
    const html = read('index.html');
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|use\.typekit|fontawesome|@font-face/i);
    expect(read('src/index.css')).not.toMatch(/@font-face|@import\s+url\(/);
  });

  it('uses the sans utility on the body rather than the monospace one', () => {
    expect(read('index.html')).toMatch(/<body class="[^"]*\bfont-sans\b/);
  });
});
