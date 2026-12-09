import { relaunch } from '@tauri-apps/plugin-process';
import { check as checkUpdate, type Update } from '@tauri-apps/plugin-updater';

import type { Api } from './api';
import { h, icon, toast } from './dom';
import { installerUrl, isNewer, latestTerminalVersion, RELEASES_URL } from './logic';
import { APP_VERSION } from './types';
import sponsorLogo from './assets/ngp-cloud.svg';

const SPONSOR_KEY = 'vpsgui-terminal.sponsor-hidden';
const RELEASES_API = 'https://api.github.com/repos/NotGamerPratham/vpsgui/releases?per_page=30';

/**
 * The sponsor banner on the start page. It can be closed, and stays closed. NGP Cloud is run by this
 * project's author, so the banner says so.
 */
export function mountSponsor(root: HTMLElement, api: Api): void {
  let hidden = false;
  try {
    hidden = localStorage.getItem(SPONSOR_KEY) === '1';
  } catch {
    /* storage unavailable: show it each launch */
  }
  if (hidden) {
    root.hidden = true;
    return;
  }
  const close = h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Hide this banner', title: 'Hide' }, icon('close', 15));
  close.addEventListener('click', () => {
    root.hidden = true;
    try {
      localStorage.setItem(SPONSOR_KEY, '1');
    } catch {
      /* ignore */
    }
  });
  const link = h(
    'button',
    { type: 'button', class: 'sponsor-link' },
    h('img', { src: sponsorLogo, alt: 'NGP Cloud', height: '28' }),
    h('span', { class: 'sponsor-text' }, h('b', { text: 'Hosted with NGP Cloud' }), h('span', { text: 'Game server, VPS and Discord bot hosting. Run by the author of VPSGUI.' })),
  );
  link.addEventListener('click', () => void api.openLink('https://ngpcloud.in').catch(() => toast('Could not open the link.')));
  root.replaceChildren(link, close);
}

/**
 * The update button. It is shown only when a newer version exists; with none it is hidden.
 *
 * On a desktop it is a full update: it asks the update feed for a newer release, then one click
 * downloads it, checks its signature against the key built into the app (a file that does not match
 * is refused), installs it and relaunches. If the feed cannot be reached or does not cover this kind
 * of install (a .deb or .rpm, say), it falls back to opening the installer in the browser.
 *
 * On Android it opens the new APK, which Android's own installer takes from there; an app cannot
 * replace itself on a phone.
 */
export function mountUpdate(button: HTMLButtonElement, api: Api, beforeRestart: () => Promise<boolean>): void {
  const desktop = '__TAURI_INTERNALS__' in window && !/Android|iPhone|iPad|iPod/.test(navigator.userAgent);
  let available: string | null = null;
  let pending: Update | null = null;
  let busy = false;
  const label = h('span', { text: '' });
  button.replaceChildren(icon('download', 15), label);
  // Hidden (see style.css) until a check finds a newer version: there is nothing to press before that.
  button.dataset.state = 'idle';

  const set = (version: string | null) => {
    available = version;
    label.textContent = version ? `Update to ${version}` : '';
    button.setAttribute('aria-label', label.textContent);
    button.dataset.state = version ? 'available' : 'idle';
  };

  /** The newest terminal release from GitHub, for installs the update feed does not cover. */
  async function latestFromGitHub(): Promise<string | null> {
    const res = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const latest = latestTerminalVersion((await res.json()) as Array<{ tag_name: string; draft?: boolean; prerelease?: boolean }>);
    return latest && isNewer(latest, APP_VERSION) ? latest : null;
  }

  async function checkNow(): Promise<void> {
    button.disabled = true;
    try {
      pending = null;
      let found: string | null = null;
      if (desktop) {
        try {
          pending = await checkUpdate();
          found = pending?.version ?? null;
        } catch {
          pending = null;
          found = await latestFromGitHub();
        }
      } else {
        found = await latestFromGitHub();
      }
      set(found);
    } catch {
      // Offline or rate limited: stay as we were and try again at the next check.
    } finally {
      button.disabled = false;
    }
  }

  async function install(): Promise<void> {
    if (!pending) {
      // No signed update for this install: hand over to the installer (Android, or a .deb / .rpm).
      if (available) void api.openLink(installerUrl(navigator.userAgent, available)).catch(() => toast(`Download it from ${RELEASES_URL}`));
      return;
    }
    if (!(await beforeRestart())) return;
    busy = true;
    button.disabled = true;
    let total = 0;
    let got = 0;
    try {
      await pending.downloadAndInstall((ev) => {
        if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
        else if (ev.event === 'Progress') {
          got += ev.data.chunkLength;
          label.textContent = total ? `Downloading ${Math.min(100, Math.round((got / total) * 100))}%` : `Downloading ${(got / 1048576).toFixed(1)} MB`;
        } else if (ev.event === 'Finished') label.textContent = 'Installing...';
      });
      label.textContent = 'Restarting...';
      await relaunch();
    } catch (e) {
      busy = false;
      button.disabled = false;
      set(available);
      toast(`The update did not install: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  button.addEventListener('click', () => {
    if (busy) return;
    if (available) void install();
  });
  button.title = `VPSGUI Terminal ${APP_VERSION}`;
  void checkNow();
  // A window left open for days still finds out: look again every few hours. Once the button shows
  // there is nothing more to look for, and a download in flight must not be interrupted.
  window.setInterval(() => {
    if (!available && !busy) void checkNow();
  }, 6 * 60 * 60 * 1000);
}
