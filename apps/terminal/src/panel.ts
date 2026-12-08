import { asConnectError, type Api } from './api';
import {
  addKeyDialog,
  browseSupportedKeyFile,
  confirmDialog,
  generateKeyDialog,
  hostDialog,
  infoDialog,
  keyDetailDialog,
  snippetDialog,
} from './dialogs';
import { $, copyText, h, icon, toast, type IconName } from './dom';
import { openLiveVpsModal } from './live';
import { filterHosts, filterKeys, filterSnippets, hostLabel, keyShortType, recentHosts, snippetKeystrokes, timeAgo } from './logic';
import type { Sessions } from './session';
import { THEMES } from './themes';
import type { Host, KeyEntry, Snippet } from './types';

export type Tab = 'hosts' | 'keychain' | 'snippets' | 'history' | 'themes';

const TABS: Array<{ id: Tab; icon: IconName; label: string }> = [
  { id: 'hosts', icon: 'hosts', label: 'Hosts' },
  { id: 'keychain', icon: 'keychain', label: 'Keychain' },
  { id: 'snippets', icon: 'snippets', label: 'Snippets' },
  { id: 'history', icon: 'history', label: 'History' },
  { id: 'themes', icon: 'themes', label: 'Themes' },
];

interface Deps {
  api: Api;
  sessions: Sessions;
  theme: () => string;
  setTheme: (id: string) => void;
  /** A host was picked for SSH terminal: the window should show the terminal. */
  onOpened?: () => void;
  /** A host was picked for SFTP file transfer. */
  onOpenSftp?: (host: Host) => void;
  /** Open the full Settings page (fonts, accessibility, security). */
  onOpenSettings?: () => void;
  /** Called after hosts/keys/snippets mutated so sibling panel instances reload too. */
  onDataChanged?: () => void;
  /** The new-terminal chooser: a local shell, WSL or a serial port. */
  onNewTerminal?: () => void;
}

/** The panel: hosts, keychain, snippets, history, themes. Small lists, so each view is simply redrawn. */
export class Panel {
  private tab: Tab = 'hosts';
  private query = '';
  private searching = false;
  private hosts: Host[] = [];
  private keys: KeyEntry[] = [];
  private snippets: Snippet[] = [];
  private readonly body = h('div', { class: 'body' });
  private readonly pill = h('i', { class: 'pill' });
  private readonly bar = h('div', { class: 'tabbar', role: 'tablist' });

  constructor(private readonly root: HTMLElement, private readonly d: Deps) {
    this.bar.append(
      this.pill,
      ...TABS.map((t) =>
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            class: 'tabbtn',
            'data-tab': t.id,
            'aria-label': t.label,
            title: t.label,
            onclick: () => this.show(t.id),
          },
          icon(t.icon, 17),
        ),
      ),
    );
    this.root.append(this.bar, this.body);
    this.body.addEventListener('click', (e) => void this.onClick(e));
    this.body.addEventListener('contextmenu', (e) => this.onContextMenu(e));
  }

  async load(): Promise<void> {
    [this.hosts, this.keys, this.snippets] = await Promise.all([
      this.d.api.hosts(),
      this.d.api.keys(),
      this.d.api.snippets(),
    ]);
    this.render();
  }

  getHosts(): Host[] {
    return this.hosts;
  }

  /** Show the hosts list with its search box focused. */
  startSearch(): void {
    this.show('hosts');
    this.searching = true;
    this.render();
  }

  show(tab: Tab): void {
    if (tab === this.tab) return;
    this.tab = tab;
    this.query = '';
    this.searching = false;
    this.render();
  }

  /** Redraw after something outside the panel changed (a session opened or closed). */
  refresh(): void {
    this.render();
  }

  private render(): void {
    const i = TABS.findIndex((t) => t.id === this.tab);
    this.pill.style.transform = `translateX(${i * 100}%)`;
    for (const b of this.bar.querySelectorAll<HTMLElement>('.tabbtn')) {
      b.setAttribute('aria-selected', String(b.dataset.tab === this.tab));
    }

    const view = h('div', { class: 'view', 'data-tab': this.tab });
    if (this.tab === 'hosts' || this.tab === 'keychain' || this.tab === 'snippets' || this.tab === 'themes') {
      view.append(this.toolbar());
    }
    const list = h('div', { class: 'list', role: 'list' });
    const rows = this.rows();
    rows.forEach((r, n) => {
      r.style.setProperty('--i', String(Math.min(n, 9)));
      list.append(r);
    });
    if (rows.length === 0) list.append(h('p', { class: 'none', text: this.emptyText() }));
    view.append(list);
    this.body.replaceChildren(view);
    if (this.searching) this.body.querySelector<HTMLInputElement>('.search input')?.focus();
  }

  private toolbar(): HTMLElement {
    if (this.searching) {
      const placeholder =
        this.tab === 'snippets' ? 'Search snippets' : this.tab === 'keychain' ? 'Search keys' : 'Search hosts';
      const field = h('input', {
        type: 'search',
        placeholder,
        value: this.query,
        autocomplete: 'off',
        spellcheck: 'false',
        oninput: (e: Event) => {
          this.query = (e.target as HTMLInputElement).value;
          this.renderList();
        },
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Escape') this.stopSearch();
        },
      });
      return h(
        'div',
        { class: 'toolbar search' },
        icon('search', 15),
        field,
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close search', onclick: () => this.stopSearch() }, icon('close', 15)),
      );
    }

    if (this.tab === 'themes') {
      return h(
        'div',
        { class: 'toolbar' },
        h(
          'button',
          { type: 'button', class: 'newbtn', 'data-act': 'open-settings' },
          icon('settings', 15),
          'Fonts & Accessibility',
        ),
      );
    }

    if (this.tab === 'keychain') {
      return h(
        'div',
        { class: 'toolbar' },
        h(
          'div',
          { class: 'toolbar-group' },
          h('button', { type: 'button', class: 'newbtn accent', 'data-act': 'generate-key' }, icon('generate', 14), 'Generate'),
          h(
            'button',
            {
              type: 'button',
              class: 'newbtn',
              'data-act': 'add-key-file',
              title: 'Open file explorer (.pem, .key, .ppk, .openssh, .pk8)',
            },
            icon('folderOpen', 14),
            'Add from File',
          ),
          h('button', { type: 'button', class: 'newbtn', 'data-act': 'add-key' }, icon('plus', 15), 'Paste Key'),
        ),
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Search', onclick: () => ((this.searching = true), this.render()) }, icon('search', 16)),
      );
    }

    const isSnip = this.tab === 'snippets';
    return h(
      'div',
      { class: 'toolbar' },
      h(
        'button',
        { type: 'button', class: 'newbtn', 'data-act': isSnip ? 'new-snippet' : 'new-host' },
        icon(isSnip ? 'snippets' : 'plus', 15),
        isSnip ? 'New Snippet' : 'New Host',
      ),
      isSnip ? null : h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'New terminal: local, WSL or serial', title: 'New terminal: local, WSL or serial', onclick: () => this.d.onNewTerminal?.() }, icon('local', 16)),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Search', onclick: () => ((this.searching = true), this.render()) }, icon('search', 16)),
    );
  }

  private stopSearch(): void {
    this.searching = false;
    this.query = '';
    this.render();
  }

  /** While typing in the search box only the list is rebuilt, so the box keeps focus. */
  private renderList(): void {
    const list = this.body.querySelector('.list');
    if (!list) return;
    const rows = this.rows();
    rows.forEach((r, n) => r.style.setProperty('--i', String(Math.min(n, 9))));
    list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'none', text: this.emptyText() })]));
  }

  private emptyText(): string {
    if (this.query) return 'Nothing matches.';
    return {
      hosts: 'No hosts yet. Add one to connect via SSH or SFTP.',
      keychain: 'No SSH keys yet. Generate a new keypair or add an existing key.',
      snippets: 'No snippets yet.',
      history: 'Hosts you connect to show up here.',
      themes: '',
    }[this.tab];
  }

  private rows(): HTMLElement[] {
    switch (this.tab) {
      case 'hosts':
        return filterHosts(this.hosts, this.query).map((x) => this.hostRow(x, false));
      case 'keychain':
        return filterKeys(this.keys, this.query).map((k) => this.keyRow(k));
      case 'snippets':
        return filterSnippets(this.snippets, this.query).map((s) => this.snippetRow(s));
      case 'history':
        return recentHosts(this.hosts).map((x) => this.hostRow(x, true));
      case 'themes':
        return THEMES.map((t) =>
          h(
            'div',
            { class: 'row theme', role: 'listitem', 'data-act': 'theme', 'data-id': t.id, 'aria-current': String(t.id === this.d.theme()) },
            h('span', { class: 'swatch', style: `background:${t.chrome.bg};color:${t.chrome.accent}` }, h('i', { style: `background:${t.chrome.fg}` }), h('i', { style: `background:${t.chrome.accent}` })),
            h('span', { class: 'head' }, h('span', { class: 'name', text: t.name })),
          ),
        );
    }
  }

  private hostRow(x: Host, history: boolean): HTMLElement {
    const live = this.d.sessions.isOpen(x.id);
    return h(
      'div',
      { class: 'row', role: 'listitem', tabindex: '0', 'data-act': 'connect', 'data-id': x.id },
      h('span', { class: 'head' }, live ? h('i', { class: 'live', title: 'Connected' }) : icon('server', 14), h('span', { class: 'name', text: x.name })),
      h('span', { class: 'sub', text: history && x.lastConnected ? `${hostLabel(x)}  ·  ${timeAgo(x.lastConnected)}` : hostLabel(x) }),
      h(
        'span',
        { class: 'acts' },
        live
          ? h(
              'button',
              {
                type: 'button',
                class: 'iconbtn run',
                'data-act': 'open-live',
                'aria-label': `Live VPS metrics and users on ${x.name}`,
                title: 'Live VPS & connected users',
              },
              icon('activity', 14),
            )
          : null,
        h('button', { type: 'button', class: 'iconbtn sftp-act', 'data-act': 'open-sftp', 'aria-label': `Open SFTP for ${x.name}`, title: 'SFTP files' }, icon('sftp', 14)),
        history ? null : h('button', { type: 'button', class: 'iconbtn', 'data-act': 'edit-host', 'aria-label': `Edit ${x.name}`, title: 'Edit host' }, icon('edit', 14)),
        history ? null : h('button', { type: 'button', class: 'iconbtn', 'data-act': 'delete-host', 'aria-label': `Delete ${x.name}`, title: 'Delete host' }, icon('trash', 14)),
      ),
    );
  }

  private keyRow(k: KeyEntry): HTMLElement {
    return h(
      'div',
      { class: 'row', role: 'listitem', tabindex: '0', 'data-act': 'inspect-key', 'data-id': k.id, title: k.fingerprint },
      h(
        'span',
        { class: 'head' },
        icon('keychain', 14),
        h('span', { class: 'name', text: k.name }),
        h('span', { class: 'badge', text: keyShortType(k.keyType) }),
        k.encrypted ? h('span', { class: 'lock-badge', title: 'Passphrase protected' }, icon('lock', 11)) : null,
      ),
      h('span', { class: 'sub mono', text: k.fingerprint }),
      h(
        'span',
        { class: 'acts' },
        h('button', { type: 'button', class: 'iconbtn run', 'data-act': 'copy-pubkey', 'aria-label': `Copy public key for ${k.name}`, title: 'Copy public key' }, icon('copy', 14)),
        h('button', { type: 'button', class: 'iconbtn', 'data-act': 'inspect-key', 'aria-label': `View ${k.name}`, title: 'View details' }, icon('eye', 14)),
        h('button', { type: 'button', class: 'iconbtn', 'data-act': 'delete-key', 'aria-label': `Delete ${k.name}`, title: 'Delete key' }, icon('trash', 14)),
      ),
    );
  }

  private snippetRow(s: Snippet): HTMLElement {
    return h(
      'div',
      { class: 'row', role: 'listitem', tabindex: '0', 'data-act': 'insert', 'data-id': s.id, title: s.command },
      h('span', { class: 'head' }, icon('snippets', 14), h('span', { class: 'name', text: s.name })),
      h('span', { class: 'sub mono', text: s.command.split('\n')[0] }),
      h(
        'span',
        { class: 'acts' },
        h('button', { type: 'button', class: 'iconbtn run', 'data-act': 'run', 'aria-label': `Run ${s.name}` }, icon('play', 14)),
        h('button', { type: 'button', class: 'iconbtn', 'data-act': 'edit-snippet', 'aria-label': `Edit ${s.name}` }, icon('edit', 14)),
        h('button', { type: 'button', class: 'iconbtn', 'data-act': 'delete-snippet', 'aria-label': `Delete ${s.name}` }, icon('trash', 14)),
      ),
    );
  }

  /** Right-click a snippet: the same choices as its buttons, plus the ones that need a menu. */
  private onContextMenu(e: MouseEvent): void {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.row[data-id]');
    const snippet = row && this.tab === 'snippets' ? this.snippets.find((x) => x.id === row.dataset.id) : undefined;
    if (!snippet) return;
    e.preventDefault();
    this.hideMenu();
    const sessions = this.d.sessions;
    const item = (label: string, fn: () => void | Promise<void>, danger = false, disabled = false) => {
      const b = h('button', { type: 'button', role: 'menuitem', text: label, disabled, class: danger ? 'danger' : '' });
      b.addEventListener('click', () => {
        this.hideMenu();
        void Promise.resolve(fn()).catch((err) => toast(asConnectError(err).message));
      });
      return b;
    };
    const open = sessions.active?.state === 'open';
    const menu = h(
      'div',
      { class: 'ctx-menu float', role: 'menu' },
      item('Run', async () => {
        if (!(await sessions.sendGuarded(snippetKeystrokes(snippet.command, true), true))) toast('Connect to a host first.');
      }, false, !open),
      item('Edit', async () => {
        const v = await snippetDialog(snippet);
        if (v) {
          await this.d.api.saveSnippet(v);
          await this.notifyChanged();
        }
      }),
      item('Run in all tabs', async () => {
        const n = sessions.list.filter((s) => s.state === 'open').length;
        if (n === 0) return void toast('No open tabs.');
        if (await confirmDialog(`Run "${snippet.name}" in ${n} tab${n === 1 ? '' : 's'}?`, snippet.command, 'Run in all')) {
          toast(`Sent to ${sessions.sendAll(snippetKeystrokes(snippet.command, true))} tab(s).`);
        }
      }, false, !open),
      item('Paste', async () => {
        if (!(await sessions.sendGuarded(snippetKeystrokes(snippet.command, false), false))) toast('Connect to a host first.');
      }, false, !open),
      item('Copy', () => copyText(snippet.command).then(() => toast('Copied.'))),
      item('View more', () => infoDialog(snippet.name, h('pre', { class: 'mono snippet-full', text: snippet.command }))),
      h('hr'),
      item('Remove', async () => {
        if (await confirmDialog(`Delete ${snippet.name}?`, 'The snippet is removed.', 'Delete')) {
          await this.d.api.deleteSnippet(snippet.id);
          await this.notifyChanged();
        }
      }, true),
    );
    document.body.append(menu);
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    menu.style.left = `${Math.max(4, Math.min(e.clientX, innerWidth - mw - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(e.clientY, innerHeight - mh - 4))}px`;
    this.menuEl = menu;
    const outside = (ev: Event) => {
      if (!menu.contains(ev.target as Node)) this.hideMenu();
    };
    const close = () => this.hideMenu();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', close, true);
    document.addEventListener('wheel', close, true);
    window.addEventListener('blur', close);
    this.menuOff = () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', close, true);
      document.removeEventListener('wheel', close, true);
      window.removeEventListener('blur', close);
    };
    menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }

  private menuEl: HTMLElement | null = null;
  private menuOff: (() => void) | null = null;
  private hideMenu(): void {
    this.menuOff?.();
    this.menuOff = null;
    this.menuEl?.remove();
    this.menuEl = null;
  }

  private async notifyChanged(): Promise<void> {
    await this.load();
    this.d.onDataChanged?.();
  }

  private async onClick(e: Event): Promise<void> {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    const id = target.closest<HTMLElement>('[data-id]')?.dataset.id ?? '';
    const host = this.hosts.find((x) => x.id === id);
    const key = this.keys.find((x) => x.id === id);
    const snippet = this.snippets.find((x) => x.id === id);

    try {
      switch (act) {
        case 'new-host': {
          const v = await hostDialog(undefined, this.keys, this.d.api, { hosts: this.hosts, snippets: this.snippets });
          if (v) {
            await this.d.api.saveHost(v);
            await this.notifyChanged();
          }
          break;
        }
        case 'edit-host': {
          if (!host) break;
          const v = await hostDialog(host, this.keys, this.d.api, { hosts: this.hosts, snippets: this.snippets });
          if (v) {
            await this.d.api.saveHost(v);
            await this.notifyChanged();
          }
          break;
        }
        case 'delete-host': {
          if (host && (await confirmDialog(`Delete ${host.name}?`, 'The saved host is removed. Nothing changes on the server.', 'Delete'))) {
            await this.d.api.deleteHost(host.id);
            await this.notifyChanged();
          }
          break;
        }
        case 'connect':
          if (host) {
            this.d.onOpened?.();
            void this.d.sessions.open(host).then(() => this.refresh());
          }
          document.body.classList.remove('panel-open');
          break;
        case 'open-sftp':
          if (host) {
            document.body.classList.remove('panel-open');
            this.d.onOpenSftp?.(host);
          }
          break;
        case 'open-live':
          if (host) {
            document.body.classList.remove('panel-open');
            await openLiveVpsModal(this.d.api, host);
          }
          break;
        case 'open-settings':
          document.body.classList.remove('panel-open');
          this.d.onOpenSettings?.();
          break;
        case 'generate-key': {
          const input = await generateKeyDialog();
          if (input) {
            toast('Generating keypair...');
            const created = await this.d.api.generateKey(input.name, input.algorithm, input.comment, input.passphrase);
            await this.notifyChanged();
            await keyDetailDialog(created, true);
          }
          break;
        }
        case 'add-key-file': {
          const picked = await browseSupportedKeyFile(this.d.api);
          if (!picked) break;
          const input = await addKeyDialog(this.d.api, picked);
          if (input) {
            const added =
              input.mode === 'path'
                ? await this.d.api.addKeyPath(input.name, input.path, input.passphrase)
                : await this.d.api.importKeyPem(input.name, input.pem, input.passphrase);
            await this.notifyChanged();
            toast(`Added "${added.name}" to Keychain.`);
          }
          break;
        }
        case 'add-key': {
          const input = await addKeyDialog(this.d.api);
          if (input) {
            const added =
              input.mode === 'path'
                ? await this.d.api.addKeyPath(input.name, input.path, input.passphrase)
                : await this.d.api.importKeyPem(input.name, input.pem, input.passphrase);
            await this.notifyChanged();
            toast(`Added "${added.name}" to Keychain.`);
          }
          break;
        }
        case 'copy-pubkey': {
          if (key && (await copyText(key.publicKey))) {
            toast(`Copied public key for ${key.name}.`);
          }
          break;
        }
        case 'inspect-key': {
          if (key) await keyDetailDialog(key, false);
          break;
        }
        case 'delete-key': {
          if (!key) break;
          const detail = key.managed
            ? 'This key was created or imported by VPSGUI Terminal. Removing it permanently deletes its private key file from the app keys folder.'
            : 'This removes the entry from Keychain. The key file on your disk will not be deleted.';
          if (await confirmDialog(`Remove "${key.name}"?`, detail, 'Remove')) {
            await this.d.api.deleteKey(key.id);
            await this.notifyChanged();
            toast(`Removed "${key.name}".`);
          }
          break;
        }
        case 'new-snippet': {
          const v = await snippetDialog();
          if (v) {
            await this.d.api.saveSnippet(v);
            await this.notifyChanged();
          }
          break;
        }
        case 'edit-snippet': {
          if (!snippet) break;
          const v = await snippetDialog(snippet);
          if (v) {
            await this.d.api.saveSnippet(v);
            await this.notifyChanged();
          }
          break;
        }
        case 'delete-snippet': {
          if (snippet && (await confirmDialog(`Delete ${snippet.name}?`, 'The snippet is removed.', 'Delete'))) {
            await this.d.api.deleteSnippet(snippet.id);
            await this.notifyChanged();
          }
          break;
        }
        case 'insert':
        case 'run': {
          if (!snippet) break;
          const run = act === 'run';
          if (await this.d.sessions.sendGuarded(snippetKeystrokes(snippet.command, run), run)) {
            const row = target.closest<HTMLElement>('.row');
            row?.classList.remove('sent');
            void row?.offsetWidth;
            row?.classList.add('sent');
            if (matchMedia('(max-width: 820px)').matches) document.body.classList.remove('panel-open');
          } else if (!this.d.sessions.active || this.d.sessions.active.state !== 'open') {
            toast('Connect to a host first.');
          }
          break;
        }
        case 'theme':
          this.d.setTheme(id);
          this.render();
          break;
      }
    } catch (err) {
      toast(asConnectError(err).message);
    }
  }
}

export const panelRoot = () => $('#panel');
