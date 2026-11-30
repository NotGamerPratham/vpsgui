# The Project Website

`website/` is the public marketing and documentation site. It is a **separate application** from the
console in `src/`: static, with no API client, no auth code and no agent URL, so it can sit on a CDN
while the console stays behind your firewall.

Live address: **https://vpsgui.dev/** (also reachable on the other project domains, which redirect to it).

## Stack

| | |
|---|---|
| Build | Vite 5 |
| UI | React 18 and TypeScript |
| Styling | Tailwind CSS **v4** through `@tailwindcss/vite` (the console uses v3) |
| Components | shadcn/ui (`new-york`) on Radix primitives |
| Motion and icons | framer-motion, lucide-react |
| Routing | react-router-dom |
| Rendering | every route is **prerendered to static HTML** at build time |

Routes: `/` (home), `/docs`, `/api`, `/security`, and a not-found page.

Prerendering matters because a client-only SPA hands every crawler an empty `<div id="root">`. Each
route is rendered to real HTML with its own title, description, canonical URL and JSON-LD, then
hydrated in the browser.

## Build it

```bash
cd website
npm ci
npm run build        # typecheck, client bundle, SSR bundle, prerender
npm run dev          # dev server on port 3007
```

The output is in `website/dist`.

### Two Tailwind versions in one repo

The console runs Tailwind v3 with a root `postcss.config.js`; the website runs v4, configured in CSS.
Vite searches parent directories for a PostCSS config and would run the v3 plugin over v4 source, so
the website's Vite config sets `css.postcss: { plugins: [] }`. Do not remove it.

## Hosting on GitHub Pages, on vpsgui.dev

GitHub Pages serves the root of the `gh-pages` branch, and the site is served from the custom domain
**`vpsgui.dev`**. The file `website/public/CNAME` holds that domain and ships with every build.

Where the site is served from decides two build-time settings, and the deploy workflow derives them
from the `CNAME` file:

| | Custom domain (today) | Project page (no `CNAME`) |
|---|---|---|
| `SITE_BASE` | `/` | `/vpsgui/` |
| `VITE_SITE_URL` | `https://vpsgui.dev` | `https://<owner>.github.io/vpsgui` |
| Effect | Vite's `base` (assets) and the router's `basename` (links); canonical URLs, sitemap, share images, `robots.txt` and JSON-LD all follow `VITE_SITE_URL` | |

A plain `npm run build` defaults to the custom-domain values. The prerender step also writes
`404.html` (the bare template, so an unknown path shows the not-found page rather than the home page)
and rewrites `robots.txt` to the right sitemap URL.

### The workflow

`.github/workflows/website.yml` runs on every push to `main` that touches `website/`:

1. builds with the values above,
2. **checks the output**: every `src`/`href` stays under the base path, the `CNAME` shipped, and a
   custom-domain build contains no stale `/vpsgui/` paths,
3. publishes into the root of `gh-pages`.

Pull requests run the build and the checks but do not publish.

### The CNAME must survive every deploy

GitHub keeps the custom domain in a `CNAME` file on `gh-pages`. If a deploy deletes it, the site falls
off the domain. The workflow therefore preserves `CNAME`, and ships its own copy from
`website/public/CNAME`. A test asserts both.

### Sharing `gh-pages` with the package repositories

The signed apt and yum repositories live on the **same** branch (`apt/`, `rpm/`, `key.gpg`,
`vpsgui.repo`), now at `https://vpsgui.dev/apt`, `/rpm`, `/key.gpg` and `/vpsgui.repo`. Each workflow
replaces only what it owns, and both push through one concurrency group so they cannot race.

### The other domains

`vpsgui.com`, `vpsgui.org` and `vpsgui.online` are registered for the project. GitHub Pages accepts only
one custom domain per site, so they are **301 redirects to `https://vpsgui.dev`**, configured at the DNS
provider (Cloudflare redirect rules), not in this repository.

### DNS for the apex domain

| Type | Name | Value |
|---|---|---|
| A | `@` | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| AAAA | `@` | `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153` |
| CNAME | `www` | `notgamerpratham.github.io` |

Keep these records **DNS only** (not proxied) so GitHub can renew the HTTPS certificate. Then
Settings, Pages, Custom domain `vpsgui.dev`, with **Enforce HTTPS** on.

### Moving or removing the domain

Delete `website/public/CNAME` and the site builds as a project page under `/vpsgui/` again. Doing that
also changes every URL in the install instructions, so treat the domain as part of the project's public
interface: users' apt and dnf configuration points at it.

## Verified

The build was served from a sub-path and from the root in a browser: the home page, client-side
navigation to `/docs`, a direct deep link to `/security` (with the correct canonical URL) and an
unknown path (the not-found page) all work with no failed assets.
