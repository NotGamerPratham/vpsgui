import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Download, ExternalLink, Github } from 'lucide-react';

import { PlatformLogo } from '@/components/platform-logos';
import { Reveal } from '@/components/reveal';
import { DownloadHero } from '@/components/sections/download-hero';
import { Button } from '@/components/ui/button';
import { platforms, releasesUrl, type PlatformId } from '@/data/downloads';
import { usePageMeta } from '@/hooks/use-page-meta';
import { cn } from '@/lib/utils';

/** Best guess at the visitor's platform, applied after hydration so the prerendered HTML matches. */
function detect(): PlatformId | null {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'iphone';
  if (/Android/.test(ua)) return 'android';
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac/.test(ua)) return 'macos';
  if (/Linux|X11/.test(ua)) return 'linux';
  return null;
}

export default function DownloadPage() {
  usePageMeta('/download');
  const [selected, setSelected] = useState<PlatformId>('windows');
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  /** Arrow keys, Home and End move between tabs, as the ARIA tabs pattern expects. */
  function onTabKey(e: KeyboardEvent, index: number) {
    const last = platforms.length - 1;
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : -1;
    if (next < 0) return;
    e.preventDefault();
    setSelected(platforms[next].id);
    tabs.current[next]?.focus();
  }

  useEffect(() => {
    const hash = window.location.hash.slice(1) as PlatformId;
    const fromHash = platforms.find((p) => p.id === hash)?.id;
    setSelected(fromHash ?? detect() ?? 'windows');
  }, []);

  const current = platforms.find((p) => p.id === selected) ?? platforms[0];

  return (
    <div className="px-5 py-10 sm:px-8 sm:py-14">
      <div className="mx-auto w-full max-w-5xl">
        <DownloadHero />

        <Reveal>
          <section id="platforms" className="scroll-mt-24 pt-16">
            <h2 className="text-[1.75rem] sm:text-[2rem]">Pick your platform</h2>
            <p className="mt-3 max-w-xl text-[0.9375rem] leading-relaxed text-muted-foreground">
              Windows, Linux, macOS and Android builds are attached to GitHub releases, and each button below downloads the file directly. None of them is on an app store, and
              there is no iPhone build yet; the status under each one says exactly what exists.
            </p>

            <div role="tablist" aria-label="Platform" className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {platforms.map((p, i) => {
                const active = p.id === selected;
                return (
                  <button
                    key={p.id}
                    role="tab"
                    id={`tab-${p.id}`}
                    aria-selected={active}
                    aria-controls="platform-panel"
                    tabIndex={active ? 0 : -1}
                    ref={(el) => {
                      tabs.current[i] = el;
                    }}
                    onKeyDown={(e) => onTabKey(e, i)}
                    type="button"
                    onClick={() => setSelected(p.id)}
                    className={cn(
                      'flex flex-col items-center gap-2 rounded-2xl px-3 py-4 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40',
                      active ? 'clay-inset text-foreground' : 'clay text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <PlatformLogo id={p.id} className="size-8" />
                    {p.name}
                  </button>
                );
              })}
            </div>

            <div
              id="platform-panel"
              role="tabpanel"
              aria-labelledby={`tab-${current.id}`}
              className="clay-lg mt-6 rounded-3xl p-6 sm:p-10"
            >
              <div className="flex items-center gap-4">
                <PlatformLogo id={current.id} className="size-12" />
                <div>
                  <h3 className="text-xl">{current.name}</h3>
                  <p className="text-sm text-muted-foreground">{current.blurb}</p>
                </div>
              </div>

              <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-subtle">What to get</dt>
                  <dd className="mt-1">{current.asset}</dd>
                </div>
                <div>
                  <dt className="text-subtle">Status</dt>
                  <dd className="mt-1">{current.status}</dd>
                </div>
              </dl>

              <ol className="mt-6 list-decimal space-y-2 pl-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
                {current.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                {current.direct?.map((d, i) => (
                  <Button asChild size="lg" variant={i === 0 ? 'default' : 'outline'} key={d.href}>
                    <a href={d.href} rel="noreferrer noopener">
                      <Download aria-hidden />
                      {d.label}
                    </a>
                  </Button>
                ))}
                <Button asChild size="lg" variant={current.direct ? 'outline' : 'default'}>
                  <a href={current.href} target="_blank" rel="noreferrer noopener">
                    <Github aria-hidden />
                    {current.cta}
                  </a>
                </Button>
                <Button asChild variant="outline" size="lg">
                  <a href={releasesUrl} target="_blank" rel="noreferrer noopener">
                    All releases
                    <ExternalLink aria-hidden />
                  </a>
                </Button>
              </div>
            </div>

            <p className="mt-6 max-w-2xl text-[0.8125rem] leading-relaxed text-subtle">
              Looking for the server console instead? That is VPSGUI itself, installed on your VPS
              with one command from the <a className="underline underline-offset-4" href="/docs">docs</a>.
              The terminal app is a separate SSH client and does not need it.
            </p>
          </section>
        </Reveal>
      </div>
    </div>
  );
}
