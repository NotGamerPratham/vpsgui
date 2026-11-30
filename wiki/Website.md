# The Project Website

`website/` is the public marketing and documentation site. It is a **separate application** from the
console in `src/`: static, with no API client, no auth code and no agent URL, so it can sit on a CDN
while the console stays behind your firewall.

Live address (once GitHub Pages is enabled): **https://notgamerpratham.github.io/vpsgui/**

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

## Hosting on GitHub Pages

GitHub Pages serves the root of the `gh-pages` branch. A **project page** lives under a sub-path
(`/vpsgui/`), so the site is built with two build-time settings:

| Variable | Pages value | Effect |
|---|---|---|
| `SITE_BASE` | `/vpsgui/` | Vite's `base` (assets) and the router's `basename` (links) |
| `VITE_SITE_URL` | `https://notgamerpratham.github.io/vpsgui` | canonical URLs, sitemap, share-card images, `robots.txt`, JSON-LD |

Both default to the custom-domain values (`/` and `https://vpsgui.dev`), so a plain `npm run build`
is unchanged. The prerender step also writes `404.html` (the bare template, so an unknown path shows
the not-found page rather than the home page) and rewrites `robots.txt` to the right sitemap URL.

### The workflow

`.github/workflows/website.yml` runs on every push to `main` that touches `website/`:

1. builds with the Pages values above,
2. **checks every `src`/`href` in the output stays under the base path** (a root-absolute URL would
   404 on Pages),
3. publishes into the root of `gh-pages`.

Pull requests run the build and the check but do not publish.

### Sharing `gh-pages` with the package repositories

The signed apt and yum repositories live on the **same** branch (`apt/`, `rpm/`, `key.gpg`,
`vpsgui.repo`). Each workflow replaces only what it owns, and both push through one concurrency group
so they cannot race. A test asserts that the website deploy preserves those four names and that the
package publish never deletes the whole site.

### One-time setup

1. Settings, Pages, Source: **Deploy from a branch**, `gh-pages` / `(root)`.
2. Push to `main` (or run the workflow manually) to publish the first version.

### A custom domain

`vpsgui.dev` has **no DNS record today**. To use it: point DNS at GitHub Pages, add a `CNAME` file to
the published site, set the domain in Pages settings, and build with `SITE_BASE=/` and
`VITE_SITE_URL=https://vpsgui.dev`. The packages' repository URLs (`.../vpsgui/apt`) would then move
to the new host too, so decide that before publishing repositories you intend to keep stable.

## Verified

The Pages build was served from a `/vpsgui/` sub-path and exercised in a browser: the home page,
client-side navigation to `/docs`, a direct deep link to `/security` (correct canonical URL), and an
unknown path (the not-found page) all work with no failed assets. The deploy workflow itself has not
yet run on GitHub.
