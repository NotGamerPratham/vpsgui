import { Link } from 'react-router-dom';

import { GridBackdrop } from '@/components/grid-backdrop';
import { Reveal } from '@/components/reveal';
import { site } from '@/data/site';
import { usePageMeta } from '@/hooks/use-page-meta';

const DATA_FLOWS: Array<{
  surface: string;
  storedLocally: string;
  networkRequests: string;
}> = [
  {
    surface: 'This website (vpsgui.dev)',
    storedLocally: 'One browser localStorage key (vpsgui-site-theme) for your dark/light preference.',
    networkRequests:
      'Served statically by GitHub Pages; loads Geist, Geist Mono and Instrument Serif from Google Fonts. No analytics, tracking scripts or advertising.',
  },
  {
    surface: 'VPSGUI console & agent',
    storedLocally:
      'Runs on your own server. Accounts (scrypt hashes in users.db), encrypted Vault secrets (AES-256-GCM), agent token and HttpOnly session cookies stay on your host.',
    networkRequests:
      'No telemetry or crash data is sent to VPSGUI. Optional host lookups query api.ipify.org (public IP), ipinfo.io (IP geolocation) and DoH resolvers when you run diagnostics.',
  },
  {
    surface: 'VPSGUI Terminal app',
    storedLocally:
      'Saved hosts, snippets, command history, theme choice and sponsor-banner preference stay on your device. Passwords and passphrases are never stored; private keys are referenced by path only.',
    networkRequests:
      'Connects directly to the SSH servers you configure. The update check queries GitHub’s public Releases API (api.github.com) to compare version numbers.',
  },
];

const SECTIONS: Array<{
  id: string;
  title: string;
  paragraphs: string[];
}> = [
  {
    id: 'website',
    title: '1. What this website collects',
    paragraphs: [
      'vpsgui.dev is a static documentation and download site hosted on GitHub Pages. It does not run analytics, ad networks, session replay, fingerprinting, or third-party tracking cookies, and it has no sign-up forms, newsletters, or contact forms.',
      'Your browser stores a single preference in localStorage (vpsgui-site-theme) when you switch between light and dark mode. That value never leaves your browser.',
      'Because the site is hosted on GitHub Pages and loads typefaces from Google Fonts (fonts.googleapis.com and fonts.gstatic.com), GitHub and Google receive standard HTTP request metadata such as your IP address, user agent and requested URL under their respective privacy policies.',
    ],
  },
  {
    id: 'self-hosted',
    title: '2. Self-hosted console, agent, CLI and SDKs',
    paragraphs: [
      'When you install VPSGUI on a Linux server, both the web console and the vpsgui-agent daemon run entirely on your own infrastructure. Neither the console nor the agent phones home, reports installation counts, or sends telemetry, logs or credentials to the maintainer.',
      'Dashboard accounts are stored on your server with scrypt password hashes and authenticate with an HttpOnly, SameSite=Strict session cookie. Secrets in the Vault are encrypted at rest on your server with AES-256-GCM. The console uses local system fonts and makes no web-font requests.',
      'Certain optional features make outbound requests directly from your server when triggered: public IP detection (api.ipify.org), IP geolocation enrichment (ipinfo.io), DNS diagnostic lookups, package manager operations (apt/dnf), and container image pulls from registries you choose.',
    ],
  },
  {
    id: 'terminal-app',
    title: '3. VPSGUI Terminal (desktop and mobile)',
    paragraphs: [
      'VPSGUI Terminal opens direct SSH connections from your device to the servers you configure. There is no cloud relay, sync service, or telemetry pipeline operated by VPSGUI.',
      'Host profiles, snippets, command history and UI preferences are stored locally on your device. SSH passwords and key passphrases are prompted at connection time and never saved to disk; private keys are remembered by local file path and never copied or uploaded.',
      'The app checks for updates when it starts and every few hours: it makes an unauthenticated read-only request to the update feed and GitHub’s Releases API to see whether a newer terminal-v* tag has been published. Nothing identifying is sent.',
    ],
  },
  {
    id: 'third-parties',
    title: '4. Third-party links and services',
    paragraphs: [
      'This site links to external services including GitHub (source code, releases, issues and discussions), npm, PyPI, notgamerpratham.com, and our hosting sponsor NGP Cloud (ngpcloud.in, which is operated by VPSGUI’s author). Once you follow an outbound link, the destination site’s own privacy policy governs how your data is handled.',
      'If you open a public GitHub issue, pull request or discussion, whatever you post is public under GitHub’s terms and privacy statement. For security reports, use GitHub’s private security advisory flow rather than a public issue.',
    ],
  },
  {
    id: 'changes',
    title: '5. Changes and questions',
    paragraphs: [
      'This privacy policy lives in the public VPSGUI repository, so every change is recorded in git history. If a future feature introduces any network call or data storage not described here, this page will be updated alongside the code.',
    ],
  },
];

export default function PrivacyPage() {
  usePageMeta('/privacy');

  return (
    <>
      <section className="relative px-5 pt-16 pb-12 sm:px-8 sm:pt-20">
        <GridBackdrop />

        <div className="mx-auto w-full max-w-5xl">
          <p className="eyebrow">Privacy policy</p>

          <h1 className="mt-5 max-w-2xl text-[2.25rem] sm:text-[3rem]">
            No tracking, no <span className="accent-word">telemetry</span> home.
          </h1>

          <p className="mt-5 max-w-xl text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty">
            VPSGUI is self-hosted open-source software. This page explains, in plain terms, what
            this website, the self-hosted console and agent, and the VPSGUI Terminal app store
            locally and what touches the network.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[0.8125rem] text-muted-foreground">
            <span>Last updated: December 6, 2026</span>
            <Link
              to="/terms"
              className="underline underline-offset-4 transition-colors hover:text-foreground"
            >
              Terms of use
            </Link>
            <Link
              to="/security"
              className="underline underline-offset-4 transition-colors hover:text-foreground"
            >
              Security model
            </Link>
          </div>
        </div>
      </section>

      <section className="px-5 pb-20 sm:px-8">
        <div className="mx-auto w-full max-w-5xl space-y-14">
          <Reveal>
            <div className="clay-inset max-w-3xl rounded-2xl border-l-4 border-foreground p-7">
              <p className="mb-3 inline-block rounded-md bg-foreground px-2 py-0.5 font-mono text-[0.6875rem] tracking-wide text-background uppercase">
                Summary
              </p>
              <h2 className="text-[1.0625rem]">We do not collect personal data or usage analytics</h2>
              <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty">
                We run no analytics on vpsgui.dev and receive no metrics, credentials, or server data
                from self-hosted VPSGUI installations or the VPSGUI Terminal app. Everything you
                manage stays on your own hardware.
              </p>
            </div>
          </Reveal>

          <div>
            <h2 className="text-[1.5rem]">At a glance</h2>
            <p className="mt-2 max-w-2xl text-[0.875rem] leading-relaxed text-muted-foreground">
              What each part of the project stores locally and what network requests it makes.
            </p>

            <Reveal className="mt-8">
              <div className="clay overflow-x-auto rounded-2xl p-2">
                <table className="w-full min-w-3xl border-collapse text-left text-[0.875rem]">
                  <thead>
                    <tr className="border-b border-border">
                      <th scope="col" className="eyebrow px-5 py-4 text-left">
                        Surface
                      </th>
                      <th scope="col" className="eyebrow px-5 py-4 text-left">
                        Stored locally
                      </th>
                      <th scope="col" className="eyebrow px-5 py-4 text-left">
                        Network requests
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {DATA_FLOWS.map((row) => (
                      <tr key={row.surface} className="align-top">
                        <th scope="row" className="px-5 py-4 text-left font-medium text-pretty">
                          {row.surface}
                        </th>
                        <td className="px-5 py-4 text-muted-foreground text-pretty">
                          {row.storedLocally}
                        </td>
                        <td className="px-5 py-4 text-muted-foreground text-pretty">
                          {row.networkRequests}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Reveal>
          </div>

          <div className="space-y-6">
            {SECTIONS.map((section) => (
              <Reveal key={section.id}>
                <article id={section.id} className="clay max-w-3xl scroll-mt-24 rounded-2xl p-7">
                  <h2 className="text-[1.125rem]">{section.title}</h2>
                  <div className="mt-3 space-y-3 text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty [overflow-wrap:anywhere]">
                    {section.paragraphs.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                  </div>
                </article>
              </Reveal>
            ))}
          </div>

          <Reveal>
            <div className="clay max-w-3xl rounded-2xl p-7">
              <h2 className="text-[1.0625rem]">Contact</h2>
              <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty">
                Questions about this policy can be raised on{' '}
                <a
                  href={site.issues}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-foreground underline underline-offset-4 transition-opacity hover:opacity-65"
                >
                  GitHub Issues
                </a>{' '}
                or sent directly to the maintainer via{' '}
                <a
                  href={site.author.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-foreground underline underline-offset-4 transition-opacity hover:opacity-65"
                >
                  notgamerpratham.com
                </a>
                .
              </p>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}
