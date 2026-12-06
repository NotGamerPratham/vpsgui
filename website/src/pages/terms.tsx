import { Link } from 'react-router-dom';

import { GridBackdrop } from '@/components/grid-backdrop';
import { Reveal } from '@/components/reveal';
import { site } from '@/data/site';
import { usePageMeta } from '@/hooks/use-page-meta';

const TERMS_SECTIONS: Array<{
  id: string;
  title: string;
  paragraphs: string[];
}> = [
  {
    id: 'scope',
    title: '1. Scope',
    paragraphs: [
      'These terms apply to your use of the vpsgui.dev website, the self-hosted VPSGUI console and vpsgui-agent daemon, the official Node.js and Python CLI/SDK packages, the Linux packages and installer script, and the VPSGUI Terminal desktop and mobile application.',
      'VPSGUI is an independent open-source project maintained by NotGamerPratham. There is no hosted SaaS control plane, paid subscription, or service-level agreement included with the software.',
    ],
  },
  {
    id: 'license',
    title: '2. Open-source license (MIT)',
    paragraphs: [
      'The VPSGUI source code is distributed under the MIT License (Copyright (c) 2026 NotGamerPratham). You are free to use, copy, modify, merge, publish, distribute, sublicense, and sell copies of the software, provided the copyright notice and permission notice remain included in substantial portions of the software.',
      'Where these terms and the MIT License overlap regarding software rights, the MIT License governs.',
    ],
  },
  {
    id: 'operator-responsibility',
    title: '3. Root access and operator responsibility',
    paragraphs: [
      'The VPSGUI agent executes real commands on your server — including shell access, file edits, package installation, firewall rules, reverse proxy configuration, systemd units, Docker containers, secrets and backups. Anyone holding the agent token or a root-equivalent dashboard role has full control of the host.',
      'You are solely responsible for securing every server where you run VPSGUI: terminating TLS, keeping the agent bound to loopback, restricting network access with a firewall or VPN, protecting tokens and account passwords, assigning least-privilege roles, and maintaining independent backups.',
    ],
  },
  {
    id: 'authorized-use',
    title: '4. Authorized systems only',
    paragraphs: [
      'You may install and use VPSGUI and VPSGUI Terminal only on servers, containers and networks that you own or have explicit authorization to administer. You are responsible for complying with applicable laws and your hosting provider’s acceptable-use policies.',
    ],
  },
  {
    id: 'installers',
    title: '5. Releases, installers and verification',
    paragraphs: [
      'Official releases are published on GitHub under github.com/NotGamerPratham/vpsgui/releases, with SHA256SUMS published alongside Linux packages and the portable installer script. Always inspect install scripts and verify checksums before running commands as root.',
      "The VPSGUI Terminal desktop installers are not signed with an Apple or Microsoft developer certificate, so your system may warn before the first run. In-app updates are signed with the project's own key, which the app checks before installing anything, and the Android APK is signed with the project's key. You choose whether to trust these builds or compile from source yourself.",
    ],
  },
  {
    id: 'warranty',
    title: '6. No warranty and limitation of liability',
    paragraphs: [
      'As stated in the MIT License, the software and this website are provided "AS IS", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, and noninfringement.',
      'To the maximum extent permitted by law, the authors and copyright holders are not liable for any claim, damages, downtime, data loss, misconfiguration, security breach, or other liability arising from or in connection with the software or its use.',
    ],
  },
  {
    id: 'trademarks',
    title: '7. Third-party trademarks and sponsor disclosure',
    paragraphs: [
      'Platform names and marks referenced on this site — including Linux, Tux, Windows, Apple, macOS, iPhone, Android, Docker and GitHub — are trademarks of their respective owners and are used solely to identify compatibility.',
      'Hosting for project testing and infrastructure is sponsored by NGP Cloud (ngpcloud.in), which is operated by VPSGUI’s author. Using VPSGUI does not require NGP Cloud, and sponsorship does not create a commercial support contract for VPSGUI.',
    ],
  },
  {
    id: 'updates',
    title: '8. Updates to these terms',
    paragraphs: [
      'These terms are maintained in the public GitHub repository so all revisions are visible in git history. Continued use of vpsgui.dev or new releases after an update indicates acceptance of the revised terms.',
    ],
  },
];

const MIT_LICENSE_TEXT = `MIT License

Copyright (c) 2026 NotGamerPratham

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

export default function TermsPage() {
  usePageMeta('/terms');

  return (
    <>
      <section className="relative px-5 pt-16 pb-12 sm:px-8 sm:pt-20">
        <GridBackdrop />

        <div className="mx-auto w-full max-w-5xl">
          <p className="eyebrow">Terms of use</p>

          <h1 className="mt-5 max-w-2xl text-[2.25rem] sm:text-[3rem]">
            MIT licensed, run at your <span className="accent-word">own</span> discretion.
          </h1>

          <p className="mt-5 max-w-xl text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty">
            Plain terms for using vpsgui.dev, the self-hosted VPSGUI console and agent, the CLI and
            SDKs, and the VPSGUI Terminal app.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[0.8125rem] text-muted-foreground">
            <span>Last updated: December 6, 2026</span>
            <Link
              to="/privacy"
              className="underline underline-offset-4 transition-colors hover:text-foreground"
            >
              Privacy policy
            </Link>
            <Link
              to="/security"
              className="underline underline-offset-4 transition-colors hover:text-foreground"
            >
              Security model
            </Link>
            <a
              href={`${site.repo}/blob/main/LICENSE`}
              target="_blank"
              rel="noreferrer noopener"
              className="underline underline-offset-4 transition-colors hover:text-foreground"
            >
              LICENSE
            </a>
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
              <h2 className="text-[1.0625rem]">Free open-source software, no warranty</h2>
              <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty">
                VPSGUI is free under the MIT License and runs on servers you control. You own your
                infrastructure, your security configuration, and any actions executed through the
                agent or terminal. Read the{' '}
                <Link
                  to="/security"
                  className="text-foreground underline underline-offset-4 transition-opacity hover:opacity-65"
                >
                  security model
                </Link>{' '}
                before exposing the console on a public interface.
              </p>
            </div>
          </Reveal>

          <div className="space-y-6">
            {TERMS_SECTIONS.map((section) => (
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
              <p className="eyebrow">Full license text</p>
              <pre className="mt-4 overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-muted-foreground">
                {MIT_LICENSE_TEXT}
              </pre>
            </div>
          </Reveal>

          <Reveal>
            <div className="clay max-w-3xl rounded-2xl p-7">
              <h2 className="text-[1.0625rem]">Questions</h2>
              <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted-foreground text-pretty">
                For questions regarding licensing or these terms, open a topic on{' '}
                <a
                  href={site.discussions}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-foreground underline underline-offset-4 transition-opacity hover:opacity-65"
                >
                  GitHub Discussions
                </a>{' '}
                or contact{' '}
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
