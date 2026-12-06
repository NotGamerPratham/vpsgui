import type { Api } from './api';
import { confirmDialog, hostDialog, snippetDialog } from './dialogs';
import { $, h, icon, toast, type IconName } from './dom';
import { filterHosts, filterSnippets, hostLabel, recentHosts, snippetKeystrokes, timeAgo } from './logic';
import type { Sessions } from './session';
import { THEMES } from './themes';
import type { Host, Snippet } from './types';

export type Tab = 'hosts' | 'snippets' | 'history' | 'themes';

const TABS: Array<{ id: Tab; icon: IconName; label: string }> = [
  { id: 'hosts', icon: 'hosts', label: 'Hosts' },
  { id: 'snippets', icon: 'snippets', label: 'Snippets' },
  { id: 'history', icon: 'history', label: 'History' },
  { id: 'themes', icon: 'themes', label: 'Themes' },
];

interface Deps {
  api: Api;
  sessions: Sessions;
  theme: () => string;
  setTheme: (id: string) => void;
  /** A host was picked: the window should show the terminal. */
  onOpened?: () => void;
}

/** The right-hand panel: hosts, snippets, history, themes. Small lists, so each view is simply redrawn. */
export class Panel {
  private tab: Tab = 'hosts';
  private query = '';
  private searching = false;
  private hosts: Host[] = [];
  private snippets: Snippet[] = [];
  private readonly body = h('div', { class: 'body' });
  private readonly pill = h('i', { class: 'pill' });
  private readonly bar = h('div', { class: 'tabbar', role: 'tablist' });

  constructor(private readonly root: HTMLElement, private readonly d: Deps) {
    this.bar.append(
      this.pill,
      ...TABS.map((t) =>
        h('button', { type: 'button', role: 'tab', class: 'tabbtn', 'data-tab': t.id, 'aria-label': t.label, title: t.label, onclick: () => this.show(t.id) }, icon(t.icon, 17)),
      ),
    );
    this.root.append(this.bar, this.body);
    this.body.addEventListener('click', (e) => void this.onClick(e));
  }

  async load(): Promise<void> {
    [this.hosts, this.snippets] = await Promise.all([this.d.api.hosts(), this.d.api.snippets()]);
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
    for (const b of this.bar.querySelectorAll<HTMLElement>('.tabbtn')) b.setAttribute('aria-selected', String(b.dataset.tab === this.tab));

    const view = h('div', { class: 'view', 'data-tab': this.tab });
    if (this.tab === 'hosts' || this.tab === 'snippets') view.append(this.toolbar());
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
    const isSnip = this.tab === 'snippets';
    if (this.searching) {
      const field = h('input', {
        type: 'search',
        placeholder: isSnip ? 'Search snippets' : 'Search hosts',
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
      return h('div', { class: 'toolbar search' }, icon('search', 15), field, h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close search', onclick: () => this.stopSearch() }, icon('close', 15)));
    }
    return h(
      'div',
      { class: 'toolbar' },
      h('button', { type: 'button', class: 'newbtn', 'data-act': isSnip ? 'new-snippet' : 'new-host' }, icon(isSnip ? 'snippets' : 'plus', 15), isSnip ? 'New Snippet' : 'New Host'),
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
    return { hosts: 'No hosts yet. Add one to connect.', snippets: 'No snippets yet.', history: 'Hosts you connect to show up here.', themes: '' }[this.tab];
  }

  private rows(): HTMLElement[] {
    switch (this.tab) {
      case 'hosts':
        return filterHosts(this.hosts, this.query).map((x) => this.hostRow(x, false));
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
      history
        ? null
        : h(
            'span',
            { class: 'acts' },
            h('button', { type: 'button', class: 'iconbtn', 'data-act': 'edit-host', 'aria-label': `Edit ${x.name}` }, icon('edit', 14)),
            h('button', { type: 'button', class: 'iconbtn', 'data-act': 'delete-host', 'aria-label': `Delete ${x.name}` }, icon('trash', 14)),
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

  private async onClick(e: Event): Promise<void> {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    const id = target.closest<HTMLElement>('[data-id]')?.dataset.id ?? '';
    const host = this.hosts.find((x) => x.id === id);
    const snippet = this.snippets.find((x) => x.id === id);

    switch (act) {
      case 'new-host': {
        const v = await hostDialog();
        if (v) {
          await this.d.api.saveHost(v);
          await this.load();
        }
        break;
      }
      case 'edit-host': {
        if (!host) break;
        const v = await hostDialog(host);
        if (v) {
          await this.d.api.saveHost(v);
          await this.load();
        }
        break;
      }
      case 'delete-host': {
        if (host && (await confirmDialog(`Delete ${host.name}?`, 'The saved host is removed. Nothing changes on the server.', 'Delete'))) {
          await this.d.api.deleteHost(host.id);
          await this.load();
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
      case 'new-snippet': {
        const v = await snippetDialog();
        if (v) {
          await this.d.api.saveSnippet(v);
          await this.load();
        }
        break;
      }
      case 'edit-snippet': {
        if (!snippet) break;
        const v = await snippetDialog(snippet);
        if (v) {
          await this.d.api.saveSnippet(v);
          await this.load();
        }
        break;
      }
      case 'delete-snippet': {
        if (snippet && (await confirmDialog(`Delete ${snippet.name}?`, 'The snippet is removed.', 'Delete'))) {
          await this.d.api.deleteSnippet(snippet.id);
          await this.load();
        }
        break;
      }
      case 'insert':
      case 'run': {
        if (!snippet) break;
        const run = act === 'run';
        // Clicking the row types the command without Enter so it can be read first; the play
        // button also presses Enter.
        if (this.d.sessions.send(snippetKeystrokes(snippet.command, run))) {
          const row = target.closest<HTMLElement>('.row');
          row?.classList.remove('sent');
          void row?.offsetWidth;
          row?.classList.add('sent');
          if (matchMedia('(max-width: 820px)').matches) document.body.classList.remove('panel-open');
        } else {
          toast('Connect to a host first.');
        }
        break;
      }
      case 'theme':
        this.d.setTheme(id);
        this.render();
        break;
    }
  }
}

export const panelRoot = () => $('#panel');
