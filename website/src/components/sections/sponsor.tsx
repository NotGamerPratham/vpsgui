import { ExternalLink } from 'lucide-react';

import { Reveal } from '@/components/reveal';
import { Button } from '@/components/ui/button';
import { site } from '@/data/site';

/**
 * Hosting sponsor.
 *
 * NGP Cloud is run by the author of VPSGUI, so the section says that plainly instead of presenting
 * it as an outside endorsement. The link is marked rel="sponsored": it is a commercial relationship,
 * and search engines ask for that to be declared.
 *
 * The logo is rendered at 56px tall. NGP Cloud's brand rules forbid anything under 24px, any
 * recolouring or effects, and a busy background - so it sits on the plain card surface, unmodified.
 */
export function Sponsor() {
  const { sponsor, author } = site;

  return (
    <section className="px-5 pb-4 sm:px-8" aria-labelledby="sponsor-heading">
      <Reveal className="mx-auto w-full max-w-5xl">
        <div className="clay rounded-3xl p-8 sm:p-10">
          <div className="flex flex-wrap items-center justify-between gap-8">
            <div className="flex flex-wrap items-center gap-6">
              <a
                href={sponsor.url}
                target="_blank"
                rel="sponsored noreferrer noopener"
                aria-label={`${sponsor.name} (opens in a new tab)`}
                className="shrink-0 rounded-xl p-2"
              >
                <img
                  src={sponsor.logo}
                  alt={`${sponsor.name} logo`}
                  width={63}
                  height={56}
                  className="h-14 w-auto"
                  loading="lazy"
                  decoding="async"
                />
              </a>

              <div>
                <p className="eyebrow">Hosting sponsor</p>
                <h2 id="sponsor-heading" className="mt-3 text-[1.5rem] leading-tight sm:text-[1.75rem]">
                  Hosting by {sponsor.name}
                </h2>
                <p className="mt-3 max-w-md text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty">
                  {sponsor.blurb} {sponsor.name} is run by{' '}
                  <a
                    href={author.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="underline underline-offset-4 hover:text-foreground"
                  >
                    {author.name}
                  </a>
                  , who also builds VPSGUI.
                </p>
              </div>
            </div>

            <Button asChild variant="outline" className="gap-2">
              <a href={sponsor.url} target="_blank" rel="sponsored noreferrer noopener">
                Visit {sponsor.name}
                <ExternalLink aria-hidden className="size-4" />
              </a>
            </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
