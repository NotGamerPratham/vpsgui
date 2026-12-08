import { asConnectError, loadApi } from './api';
import { mountSponsor, mountUpdate } from './chrome';
import { confirmDialog, hostKeyDialog, infoDialog, newTerminalDialog, securityAndTunnelsDialog } from './dialogs';
import { $, copyText, h, icon, LITE, toast } from './dom';
import { mountKeybar } from './keybar';
import { LiveHud } from './live';
import { matchShortcut, SHORTCUTS, VPSGUI_INSTALL_COMMAND } from './logic';
import { Panel } from './panel';
import { Scheduler, scheduleDialog } from './schedule';
import { Sessions, type Session } from './session';
import { applyGlobalAccessibility, SettingsView } from './settings';
import { SftpView } from './sftp';
import { applyChrome, themeById } from './themes';
import { DEFAULT_SETTINGS, type Host, type Settings } from './types';
import './style.css';

type View = 'home' | 'term' | 'sftp' | 'settings';

async function main(): Promise<void> {
  if (LITE) document.documentElement.dataset.lite = '';

  const api = await loadApi();
  let settings: Settings = { ...DEFAULT_SETTINGS, ...(await api.settings()) };
  let theme = themeById(settings.theme);
  applyChrome(theme);
  applyGlobalAccessibility(settings);

  // Four views: start page, SSH terminal with side panel, dual-pane SFTP, and Settings page.
  let view: View = 'home';
  let prevView: View = 'home';
  let known = 0;

  const setView = (next: View) => {
    if (next === 'settings' && view !== 'settings') {
      prevView = view;
    }
    view = next;
    document.body.dataset.view = next;
    document.body.classList.remove('panel-open');
    if (next === 'term') requestAnimationFrame(() => sessions.refit());
    if (next === 'sftp') {
      sftp.syncHosts();
      void sftp.ensureLocalLoaded();
    }
    if (next === 'settings') {
      void settingsView.open();
    }
  };
  document.body.dataset.view = view;

  const stage = $('#stage');
  const sessions = new Sessions(api, $('#term'), $('#tabs'), theme.terminal, settings, () => {
    keybar.sync();
    liveHud.sync();
    home.refresh();
    side.refresh();
    scheduler?.prune();
    if (sessions.list.length === 0 && view === 'term') setView('home');
    else if (sessions.list.length > known) setView('term');
    known = sessions.list.length;
  });
  const keybar = mountKeybar($('#keybar'), sessions);

  // Scheduled commands live in their tab: closing it asks first, and auto-lock leaves it alone.
  const scheduler: Scheduler = new Scheduler(api, sessions, () => {
    sessions.refreshTabs();
    scheduleBtn.dataset.count = String(sessions.active ? scheduler.count(sessions.active) : 0);
  });
  sessions.hasSchedules = (s) => scheduler.count(s) > 0;
  sessions.beforeClose = async (s) => {
    const n = scheduler.count(s);
    if (n === 0) return true;
    return confirmDialog(
      'Close this tab?',
      `${n} scheduled command${n === 1 ? ' is' : 's are'} waiting in ${s.host.name}. Closing the tab cancels ${n === 1 ? 'it' : 'them'}.`,
      'Close and cancel',
    );
  };

  /** Pick a local shell, a WSL distribution or a serial port, and open it in a new tab. */
  const newTerminal = async () => {
    const choice = await newTerminalDialog(api);
    if (!choice) return;
    setView('term');
    await sessions.openChoice(choice);
  };
  sessions.onNew = () => void newTerminal();
  const securityDialogFor = async (s: Session) => {
    const sec = s.id ? await api.securityInfo(s.id).catch(() => null) : null;
    await securityAndTunnelsDialog(api, s.host, sec);
  };

  /** Type the VPSGUI installer into a tab, after showing exactly what will run. */
  const installVpsgui = async (s: Session | null) => {
    if (s?.host.kind) return toast('That installs on a server over SSH. Open an SSH host first.');
    if (!s || s.state !== 'open') {
      toast('Connect to a host first.');
      return;
    }
    const ok = await confirmDialog(
      `Install VPSGUI on ${s.host.name}?`,
      `This types into the terminal: ${VPSGUI_INSTALL_COMMAND}  — it downloads the installer from vpsgui.dev, then runs it as root. It installs the VPSGUI agent and nginx, and prints the agent token at the end. The installer asks before it changes anything.`,
      'Install',
    );
    s.term.focus();
    if (ok) sessions.sendTo(s, `${VPSGUI_INSTALL_COMMAND}\r`);
  };
  const liveHud = new LiveHud(api, sessions);
  $('#bar-hud').append(liveHud.el);

  const openSftpFor = (host?: Host) => {
    if (host?.kind) return toast('SFTP needs an SSH host.');
    setView('sftp');
    if (host) void sftp.openHost(host);
  };

  const syncAll = () => {
    void Promise.all([home.load(), side.load()]).then(() => sftp.syncHosts());
  };

  const applyAndSaveSettings = async (next: Settings) => {
    settings = await api.saveSettings(next);
    theme = themeById(settings.theme);
    applyChrome(theme);
    applyGlobalAccessibility(settings);
    sessions.setTheme(theme.terminal);
    sessions.setSettings(settings);
    home.refresh();
    side.refresh();
  };

  const deps = {
    api,
    sessions,
    theme: () => theme.id,
    setTheme: (id: string) => {
      void applyAndSaveSettings({ ...settings, theme: id });
    },
    onOpened: () => setView('term'),
    onOpenSftp: (host: Host) => openSftpFor(host),
    onOpenSettings: () => setView('settings'),
    onDataChanged: syncAll,
    onNewTerminal: () => void newTerminal(),
  };
  const home = new Panel($('#home-panel'), deps);
  const side = new Panel($('#panel'), deps);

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

  const settingsView = new SettingsView($('#settings'), {
    api,
    getSettings: () => settings,
    onChange: applyAndSaveSettings,
    onBack: () => {
      const target = prevView === 'term' && sessions.list.length === 0 ? 'home' : prevView;
      setView(target);
    },
  });

  mountSponsor($('#sponsor'), api);
  mountUpdate($('#update') as HTMLButtonElement, api, async () => {
    const open = sessions.list.filter((s) => s.state !== 'closed').length;
    const waiting = scheduler.count();
    if (open === 0 && waiting === 0) return true;
    const parts = [
      open ? `${open} open session${open === 1 ? '' : 's'}` : '',
      waiting ? `${waiting} scheduled command${waiting === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    return confirmDialog('Update and restart?', `The app restarts to finish the update, which ends ${parts.join(' and ')}.`, 'Update and restart');
  });

  const homeSftpBtn = $('#home-sftp');
  homeSftpBtn.append(icon('sftp', 14), h('span', { text: 'SFTP' }));
  homeSftpBtn.addEventListener('click', () => {
    openSftpFor(sessions.active?.host);
  });

  const homeSettingsBtn = $('#home-settings');
  homeSettingsBtn.append(icon('settings', 14), h('span', { text: 'Settings' }));
  homeSettingsBtn.addEventListener('click', () => setView('settings'));

  const scheduleBtn = $('#term-schedule');
  scheduleBtn.append(icon('history', 16));
  scheduleBtn.addEventListener('click', () => {
    if (sessions.active) scheduleDialog(sessions.active, scheduler);
  });
  const installBtn = $('#term-install');
  installBtn.append(icon('install', 16));
  installBtn.addEventListener('click', () => void installVpsgui(sessions.active));

  // ---- keyboard shortcuts --------------------------------------------------------------------
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const shortcutsHelp = () => {
    const mod = mac ? 'Cmd' : 'Ctrl';
    const rows = SHORTCUTS.map((s) => h('tr', {}, h('td', {}, h('kbd', { text: s.keys.replace(/Mod/g, mod) })), h('td', { text: s.label })));
    void infoDialog('Keyboard shortcuts', h('table', { class: 'keys' }, ...rows)).then(() => sessions.active?.term.focus());
  };
  window.addEventListener(
    'keydown',
    (e) => {
      if (!$('#modal').hidden) return; // a dialog has the keyboard
      const action = matchShortcut(e, mac);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      const s = sessions.active;
      switch (action) {
        case 'new':
          setView('home');
          break;
        case 'close':
          if (s && view === 'term') void sessions.requestRemove(s);
          break;
        case 'next':
          setView(sessions.list.length ? 'term' : view);
          sessions.cycle(1);
          break;
        case 'prev':
          setView(sessions.list.length ? 'term' : view);
          sessions.cycle(-1);
          break;
        case 'reconnect':
          sessions.reconnect();
          break;
        case 'duplicate':
          if (s && view === 'term') sessions.duplicate(s);
          break;
        case 'copy': {
          const sel = s?.term.getSelection();
          if (sel) void copyText(sel).then(() => toast('Copied.'));
          break;
        }
        case 'paste':
          if (s && s.state === 'open') {
            navigator.clipboard
              .readText()
              .then((t) => t && s.term.paste(t))
              .catch(() => toast('The clipboard could not be read here. Right-click to paste.'));
          }
          break;
        case 'search':
          if (s && view === 'term') {
            sessions.find();
          } else {
            setView('home');
            home.startSearch();
          }
          break;
        case 'schedule':
          if (s) scheduleDialog(s, scheduler);
          else toast('Connect to a host first.');
          break;
        case 'install':
          void installVpsgui(s);
          break;
        case 'settings':
          setView('settings');
          break;
        case 'local':
          void newTerminal();
          break;
        case 'forward':
          if (s && s.state === 'open' && !s.host.kind) void securityDialogFor(s);
          else toast('Connect to an SSH host first.');
          break;
        case 'clear':
          if (s && view === 'term') s.term.clear();
          break;
        case 'selectall':
          if (s && view === 'term') s.term.selectAll();
          break;
        case 'panel':
          toggle.click();
          break;
        case 'zoomin':
        case 'zoomout':
        case 'zoomreset': {
          const cur = settings.fontSize;
          const next = action === 'zoomreset' ? DEFAULT_SETTINGS.fontSize : Math.min(32, Math.max(8, cur + (action === 'zoomin' ? 1 : -1)));
          if (next !== cur) void applyAndSaveSettings({ ...settings, fontSize: next });
          break;
        }
        case 'help':
          shortcutsHelp();
          break;
        default: {
          const n = Number(action.slice(3));
          const target = sessions.list[n - 1];
          if (target) {
            setView('term');
            sessions.activate(target);
          }
        }
      }
    },
    true,
  );

  const homeBtn = $('#homebtn');
  homeBtn.append(icon('home', 18));
  homeBtn.addEventListener('click', () => setView('home'));

  const termSftpBtn = $('#term-sftp');
  termSftpBtn.append(icon('sftp', 16));
  termSftpBtn.addEventListener('click', () => {
    openSftpFor(sessions.active?.host);
  });

  const termSettingsBtn = $('#term-settings');
  termSettingsBtn.append(icon('settings', 16));
  termSettingsBtn.addEventListener('click', () => setView('settings'));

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
  await api.onConnectProgress((p) => sessions.progress(p.trace, p.line));
  // The core holds the window open while schedules wait; ask, then quit for real.
  await api.onCloseRequested(async () => {
    const n = scheduler.count();
    const ok = await confirmDialog(
      'Quit VPSGUI Terminal?',
      `${n} scheduled command${n === 1 ? ' is' : 's are'} waiting. Quitting cancels ${n === 1 ? 'it' : 'them'} and lets the computer sleep again.`,
      'Quit and cancel',
    );
    if (ok) await api.quitApp();
  });
  // Anything that fails without its own handler still tells the person, instead of failing silently.
  window.addEventListener('unhandledrejection', (e) => {
    e.preventDefault();
    toast(asConnectError(e.reason).message);
  });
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
