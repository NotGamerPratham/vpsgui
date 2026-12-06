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
 * The update button. It asks GitHub for the newest published terminal release. When there is a newer
 * one, one click opens that release's installer for this device in the browser. It does not replace
 * the running app by itself: that needs signed update bundles, which this project does not publish.
 */
export function mountUpdate(button: HTMLButtonElement, api: Api): void {
  let available: string | null = null;
  const label = h('span', { text: 'Check for updates' });
  button.replaceChildren(icon('download', 15), label);

  const set = (version: string | null) => {
    available = version;
    label.textContent = version ? `Update to ${version}` : 'Check for updates';
    button.dataset.state = version ? 'available' : 'idle';
  };

  async function check(loud: boolean): Promise<void> {
    button.disabled = true;
    try {
      const res = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const latest = latestTerminalVersion((await res.json()) as Array<{ tag_name: string; draft?: boolean; prerelease?: boolean }>);
      if (latest && isNewer(latest, APP_VERSION)) {
        set(latest);
        if (loud) toast(`Version ${latest} is available.`);
      } else {
        set(null);
        if (loud) toast(`You are on the latest version (${APP_VERSION}).`);
      }
    } catch {
      if (loud) toast('Could not reach GitHub to check for updates.');
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener('click', () => {
    if (available) void api.openLink(installerUrl(navigator.userAgent, available)).catch(() => toast(`Download it from ${RELEASES_URL}`));
    else void check(true);
  });
  button.title = `VPSGUI Terminal ${APP_VERSION}`;
  void check(false);
}
