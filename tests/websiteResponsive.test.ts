import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Regression guards for two responsive bugs found by measuring the built site in a browser:
 *
 *  - 375px: the Quickstart OS tab bar was `w-fit` and 382px wide, so it pushed the whole page 51px
 *    sideways. A horizontal scrollbar on a phone is the classic "this site is broken" signal.
 *  - 768px: at the md breakpoint the desktop nav appears, but the Search label, key hint, Star link
 *    and Install button did not all fit beside it, overflowing the header by about 43px.
 *
 * These are class-level checks, because a unit test cannot lay out a page; the real verification is
 * the browser measurement (scrollWidth equal to clientWidth at 320, 375, 768, 900 and 1024).
 */

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf-8');
const TABS = read('website/src/components/ui/tabs.tsx');
const HEADER = read('website/src/components/site-header.tsx');

describe('tab bar', () => {
  const list = /function TabsList[\s\S]*?\n}\n/.exec(TABS)?.[0] ?? '';

  it('can never be wider than its container, and scrolls inside itself instead', () => {
    expect(list).toMatch(/max-w-full/);
    expect(list).toMatch(/overflow-x-auto/);
  });

  it('starts at the left, so overflow does not clip the first tab out of reach', () => {
    // justify-center on a scroll container makes the overflowing left edge unreachable.
    expect(list).toMatch(/justify-start/);
    expect(list).not.toMatch(/justify-center/);
  });

  it('keeps each tab its natural width rather than squashing the labels', () => {
    const trigger = /function TabsTrigger[\s\S]*?\n}\n/.exec(TABS)?.[0] ?? '';
    expect(trigger).toMatch(/\bshrink-0\b/);
  });
});

describe('header at tablet width', () => {
  it('shows the Search label and key hint, and the Star link, only from lg up', () => {
    expect(HEADER).toMatch(/<span className="hidden lg:inline">Search<\/span>/);
    expect(HEADER).toMatch(/<kbd className="hidden [^"]*lg:inline">/);
    // The Star link must not appear at sm/md, where it crowds the nav.
    const star = /href=\{site\.repo\}[\s\S]*?className="([^"]*)"/.exec(HEADER)?.[1] ?? '';
    expect(star).toMatch(/\bhidden\b/);
    expect(star).toMatch(/lg:inline-flex/);
    expect(star).not.toMatch(/\bsm:inline-flex\b|\bmd:inline-flex\b/);
  });

  it('tightens the nav gap below lg', () => {
    expect(HEADER).toMatch(/gap-4 md:flex lg:gap-6/);
  });
});
