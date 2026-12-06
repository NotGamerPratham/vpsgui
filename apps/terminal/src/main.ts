import { asConnectError, loadApi } from './api';
import { mountSponsor, mountUpdate } from './chrome';
import { hostKeyDialog } from './dialogs';
import { $, h, icon, LITE, toast } from './dom';
import { mountKeybar } from './keybar';
import { Panel } from './panel';
import { Sessions } from './session';
import { SftpView } from './sftp';
import { applyChrome, themeById } from './themes';
import type { Host } from './types';
import './style.css';

type View = 'home' | 'term' | 'sftp';

async function main(): Promise<void> {
  if (LITE) document.documentElement.dataset.lite = '';

  const api = await loadApi();
  let theme = themeById((await api.settings()).theme);
  applyChrome(theme);

  // Three views: start page (hosts/keychain/snippets/history/themes), SSH terminal with side panel,
  // and dual-pane SFTP file transfer.
  let view: View = 'home';
  let known = 0;
  const setView = (next: View) => {
    view = next;
    document.body.dataset.view = next;
    document.body.classList.remove('panel-open');
    if (next === 'term') requestAnimationFrame(() => sessions.refit());
    if (next === 'sftp') {
      sftp.syncHosts();
      void sftp.ensureLocalLoaded();
    }
  };
  document.body.dataset.view = view;

  const stage = $('#stage');
  const sessions = new Sessions(api, $('#term'), $('#tabs'), theme.terminal, () => {
    keybar.sync();
    home.refresh();
    side.refresh();
    if (sessions.list.length === 0 && view === 'term') setView('home');
    else if (sessions.list.length > known) setView('term');
    known = sessions.list.length;
  });
  const keybar = mountKeybar($('#keybar'), sessions);

  let home!: Panel;
  let side!: Panel;

  const openSftpFor = (host?: Host) => {
    setView('sftp');
    if (host) void sftp.openHost(host);
  };

  const sftp = new SftpView($('#sftp'), {
    api,
    sessions,
    getHosts: () => home.getHosts(),
    onHome: () => setView('home'),
    onOpenTerminal: (host) => {
      setView('term');
      void sessions.open(host).then(() => {
        home.refresh();
        side.refresh();
      });
    },
  });

  const syncAll = () => {
    void Promise.all([home.load(), side.load()]).then(() => sftp.syncHosts());
  };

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
    onOpenSftp: (host: Host) => openSftpFor(host),
    onDataChanged: syncAll,
  };
  home = new Panel($('#home-panel'), deps);
  side = new Panel($('#panel'), deps);

  mountSponsor($('#sponsor'), api);
  mountUpdate($('#update') as HTMLButtonElement, api);

  const homeSftpBtn = $('#home-sftp');
  homeSftpBtn.append(icon('sftp', 14), h('span', { text: 'SFTP' }));
  homeSftpBtn.addEventListener('click', () => {
    const active = sessions.active?.host;
    openSftpFor(active);
  });

  const homeBtn = $('#homebtn');
  homeBtn.append(icon('home', 18));
  homeBtn.addEventListener('click', () => setView('home'));

  const termSftpBtn = $('#term-sftp');
  termSftpBtn.append(icon('sftp', 16));
  termSftpBtn.addEventListener('click', () => {
    const active = sessions.active?.host;
    if (active) openSftpFor(active);
    else openSftpFor();
  });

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
  await api.onSftpProgress((p) => sftp.onProgress(p));

  try {
    await Promise.all([home.load(), side.load()]);
    sftp.syncHosts();
  } catch (e) {
    toast(asConnectError(e).message);
  }
  stage.append(h('span', { class: 'ready' }));
}

main().catch((e) => {
  document.body.append(h('p', { class: 'fatal', text: e instanceof Error ? e.message : String(e) }));
});
