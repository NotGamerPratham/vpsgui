import { asConnectError, loadApi } from './api';
import { mountSponsor, mountUpdate } from './chrome';
import { hostKeyDialog } from './dialogs';
import { $, h, icon, LITE, toast } from './dom';
import { mountKeybar } from './keybar';
import { Panel } from './panel';
import { Sessions } from './session';
import { applyChrome, themeById } from './themes';
import './style.css';

type View = 'home' | 'term';

async function main(): Promise<void> {
  if (LITE) document.documentElement.dataset.lite = '';

  const api = await loadApi();
  let theme = themeById((await api.settings()).theme);
  applyChrome(theme);

  // The start page lists hosts, and the terminal view is the only place with a side panel. Opening a
  // session shows the terminal; closing the last one, or the home button, shows the start page.
  let view: View = 'home';
  let known = 0;
  const setView = (next: View) => {
    view = next;
    document.body.dataset.view = next;
    document.body.classList.remove('panel-open');
    if (next === 'term') requestAnimationFrame(() => sessions.refit());
  };
  document.body.dataset.view = view;

  const stage = $('#stage');
  const sessions = new Sessions(api, $('#term'), $('#tabs'), theme.terminal, () => {
    keybar.sync();
    home.refresh();
    side.refresh();
    if (sessions.list.length === 0) setView('home');
    else if (sessions.list.length > known) setView('term');
    known = sessions.list.length;
  });
  const keybar = mountKeybar($('#keybar'), sessions);

  const deps = {
    api,
    sessions,
    theme: () => theme.id,
    setTheme: (id: string) => {
      theme = themeById(id);
      applyChrome(theme);
      sessions.setTheme(theme.terminal);
      void api.setTheme(theme.id);
      home.refresh();
      side.refresh();
    },
    onOpened: () => setView('term'),
  };
  const home = new Panel($('#home-panel'), deps);
  const side = new Panel($('#panel'), deps);

  mountSponsor($('#sponsor'), api);
  mountUpdate($('#update') as HTMLButtonElement, api);

  const homeBtn = $('#homebtn');
  homeBtn.append(icon('home', 18));
  homeBtn.addEventListener('click', () => setView('home'));

  // Side panel toggle: docked on a wide window, a bottom sheet on a narrow one.
  const toggle = $('#toggle');
  toggle.append(icon('panel', 18));
  toggle.addEventListener('click', () => {
    const narrow = matchMedia('(max-width: 820px)').matches;
    document.body.classList.toggle(narrow ? 'panel-open' : 'panel-collapsed');
    requestAnimationFrame(() => sessions.refit());
  });
  // Tapping the terminal on a phone closes an open sheet.
  stage.addEventListener('pointerdown', () => document.body.classList.remove('panel-open'));

  await api.onHostKeyPrompt(async (p) => {
    const trust = await hostKeyDialog(p);
    await api.hostKeyDecision(p.requestId, trust);
  });
  await api.onClosed((e) => sessions.closed(e.id, e.reason));

  try {
    await Promise.all([home.load(), side.load()]);
  } catch (e) {
    toast(asConnectError(e).message);
  }
  void view;
  stage.append(h('span', { class: 'ready' }));
}

main().catch((e) => {
  document.body.append(h('p', { class: 'fatal', text: e instanceof Error ? e.message : String(e) }));
});
