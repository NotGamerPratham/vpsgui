import { useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import { Github } from 'lucide-react';

import { PlatformLogo } from '@/components/platform-logos';
import { Button } from '@/components/ui/button';
import { latestReleaseUrl, platforms, TERMINAL_VERSION } from '@/data/downloads';
import { cn } from '@/lib/utils';

const screenshot = `${import.meta.env.BASE_URL}og.png`;

type GlassProps = Record<string, unknown>;

/**
 * The shader needs WebGL, which the build-time prerenderer does not have, so it is loaded after the
 * first client render. Until then (and for anyone without WebGL) the plain dark panel behind it is
 * the whole background, which is a fine page, not a broken one.
 */
function useFlutedGlass() {
  const [Glass, setGlass] = useState<ComponentType<GlassProps> | null>(null);

  useEffect(() => {
    let live = true;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    import('@paper-design/shaders-react')
      .then((m) => live && setGlass(() => m.FlutedGlass as unknown as ComponentType<GlassProps>))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  return Glass;
}

export function DownloadHero({ className }: { className?: string }) {
  const Glass = useFlutedGlass();
  const colorBack = '#0a0a0a';

  return (
    <section
      data-slot="fluted-glass-download"
      className={cn(
        'dark relative isolate grid w-full overflow-hidden rounded-3xl text-white md:min-h-[560px] md:grid-cols-2',
        className,
      )}
      style={{ backgroundColor: colorBack }}
    >
      <div className="flex flex-col justify-center gap-6 px-6 py-16 md:px-12">
        <span className="font-mono text-[11px] tracking-widest text-white/60 uppercase">
          VPSGUI Terminal {TERMINAL_VERSION}
        </span>
        <h1 className="text-4xl leading-[1.05] tracking-tight text-balance sm:text-6xl">
          Your servers, on every screen you own
        </h1>
        <p className="max-w-md text-base text-pretty text-white/70 sm:text-lg">
          An SSH terminal for desktop and phone, built in Rust. Pick your platform below, or take it
          straight from GitHub.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button asChild size="lg" className="bg-white text-black hover:bg-white/90">
            <a href={latestReleaseUrl} target="_blank" rel="noreferrer noopener">
              <Github aria-hidden />
              Download from GitHub
            </a>
          </Button>
          <a
            href="#platforms"
            className="rounded-full border border-white/20 px-5 py-2.5 text-sm text-white/80 transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none"
          >
            Choose a platform
          </a>
        </div>

        <ul className="flex items-center gap-3" aria-label="Supported platforms">
          {platforms.map((p) => (
            <li key={p.id} title={p.name} className="rounded-xl bg-white/10 p-2">
              <PlatformLogo id={p.id} className="size-5" />
            </li>
          ))}
        </ul>
      </div>

      <div className="relative flex min-h-[460px] items-center justify-center overflow-hidden py-14">
        {Glass ? (
          <Glass
            aria-hidden
            className="absolute inset-0 -z-10 size-full"
            image={screenshot}
            colorBack={colorBack}
            colorShadow="#000000"
            colorHighlight="#ffffff"
            shape="lines"
            distortionShape="prism"
            size={0.6}
            distortion={0.6}
            blur={0.4}
            shadows={0.3}
            highlights={0.08}
            edges={0.25}
            fit="cover"
          />
        ) : null}
        <PhoneMockup />
      </div>
    </section>
  );
}

function PhoneMockup() {
  return (
    <div className="relative aspect-[9/19.5] w-56 rounded-[2.75rem] bg-neutral-950 p-2.5 shadow-[0_40px_80px_-20px_rgb(0_0_0/0.7)] ring-1 ring-white/15 sm:w-60">
      <img
        src={screenshot}
        alt="VPSGUI Terminal on a phone"
        className="size-full rounded-[2.25rem] object-cover"
        loading="eager"
      />
      <span
        aria-hidden
        className="absolute top-5 left-1/2 h-6 w-20 -translate-x-1/2 rounded-full bg-black"
      />
    </div>
  );
}
