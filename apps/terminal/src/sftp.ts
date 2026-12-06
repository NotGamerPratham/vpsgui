import { asConnectError, type Api } from './api';
import { changedKeyDialog, confirmDialog, credentialsDialog, promptDialog, type Credentials } from './dialogs';
import { h, icon, toast } from './dom';
import {
  filterVisibleEntries,
  formatBytes,
  formatMode,
  hostLabel,
  joinRemotePath,
  parentRemotePath,
  timeAgo,
} from './logic';
import type { Sessions } from './session';
import type { Host, LocalEntry, RemoteEntry, TransferProgress } from './types';

interface SftpDeps {
  api: Api;
  sessions: Sessions;
  getHosts: () => Host[];
  onHome: () => void;
  onOpenTerminal: (host: Host) => void;
}

/** Dual-pane SFTP browser: local files on the left, remote server files on the right. */
export class SftpView {
  private sessionId: string | null = null;
  private host: Host | null = null;
  private connecting = false;
  private showHidden = false;

  private localCwd = '';
  private localParent: string | null = null;
  private localEntries: LocalEntry[] = [];
  private localError: string | null = null;

  private remoteCwd = '/';
  private remoteEntries: RemoteEntry[] = [];
  private remoteError: string | null = null;

  private transfers = new Map<string, TransferProgress>();

  private readonly hostSelect: HTMLSelectElement;
  private readonly hostPill: HTMLElement;
  private readonly termBtn: HTMLButtonElement;
  private readonly hiddenBtn: HTMLButtonElement;
  private readonly disconnectBtn: HTMLButtonElement;
  private readonly mobileTabs: HTMLElement;
  private readonly panesWrap: HTMLElement;
  private readonly localPathInput: HTMLInputElement;
  private readonly localListEl: HTMLElement;
  private readonly remotePathInput: HTMLInputElement;
  private readonly remoteListEl: HTMLElement;
  private readonly remotePane: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly transfersEl: HTMLElement;

  constructor(private readonly root: HTMLElement, private readonly d: SftpDeps) {
    this.fileInput = h('input', {
      type: 'file',
      multiple: true,
      hidden: true,
      onchange: () => {
        const files = this.fileInput.files;
        if (files && files.length > 0) void this.uploadBrowserFiles(files);
        this.fileInput.value = '';
      },
    }) as HTMLInputElement;

    const homeBtn = h(
      'button',
      { type: 'button', class: 'iconbtn', 'aria-label': 'Back to hosts', title: 'Hosts', onclick: () => this.d.onHome() },
      icon('home', 18),
    );

    this.termBtn = h(
      'button',
      {
        type: 'button',
        class: 'sftp-barbtn',
        title: 'Open SSH terminal for this host',
        onclick: () => {
          if (this.host) this.d.onOpenTerminal(this.host);
        },
      },
      icon('terminal', 15),
      h('span', { text: 'Terminal' }),
    ) as HTMLButtonElement;

    this.hostPill = h('span', { class: 'sftp-host-pill', text: 'Not connected' });

    this.hostSelect = h('select', {
      class: 'sftp-host-select',
      'aria-label': 'Switch SFTP host',
      onchange: () => {
        const picked = this.d.getHosts().find((x) => x.id === this.hostSelect.value);
        if (picked) void this.openHost(picked);
      },
    }) as HTMLSelectElement;

    this.hiddenBtn = h(
      'button',
      {
        type: 'button',
        class: 'sftp-barbtn',
        title: 'Show or hide dotfiles',
        onclick: () => {
          this.showHidden = !this.showHidden;
          this.hiddenBtn.setAttribute('aria-pressed', String(this.showHidden));
          this.renderLocal();
          this.renderRemote();
        },
      },
      icon('eye', 14),
      h('span', { text: 'Hidden' }),
    ) as HTMLButtonElement;

    this.disconnectBtn = h(
      'button',
      {
        type: 'button',
        class: 'iconbtn',
        'aria-label': 'Disconnect SFTP',
        title: 'Disconnect SFTP',
        onclick: () => void this.disconnect(),
      },
      icon('unplug', 16),
    ) as HTMLButtonElement;

    const topBar = h(
      'header',
      { class: 'sftp-bar' },
      h('div', { class: 'sftp-bar-left' }, homeBtn, this.termBtn, this.hostPill),
      h('div', { class: 'sftp-bar-right' }, this.hostSelect, this.hiddenBtn, this.disconnectBtn),
    );

    // Narrow / mobile switcher between Local and Remote panes.
    const localTabBtn = h('button', {
      type: 'button',
      class: 'sftp-mtab',
      'data-pane': 'local',
      onclick: () => this.setMobilePane('local'),
      text: 'Local',
    });
    const remoteTabBtn = h('button', {
      type: 'button',
      class: 'sftp-mtab',
      'data-pane': 'remote',
      onclick: () => this.setMobilePane('remote'),
      text: 'Remote',
    });
    this.mobileTabs = h('div', { class: 'sftp-mtabs' }, localTabBtn, remoteTabBtn);

    // ---- Local Pane ----
    this.localPathInput = h('input', {
      class: 'sftp-path',
      type: 'text',
      'aria-label': 'Local directory path',
      spellcheck: 'false',
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') void this.loadLocal(this.localPathInput.value);
      },
    }) as HTMLInputElement;
    this.localListEl = h('div', { class: 'sftp-list', role: 'list' });
    this.localListEl.addEventListener('click', (e) => void this.onLocalClick(e));

    const localPane = h(
      'section',
      { class: 'sftp-pane', 'data-pane': 'local', 'aria-label': 'Local files' },
      h(
        'div',
        { class: 'sftp-pane-head' },
        h('span', { class: 'sftp-pane-title' }, icon('hardDrive', 14), h('span', { text: 'Local' })),
        h(
          'div',
          { class: 'sftp-pane-acts' },
          h(
            'button',
            {
              type: 'button',
              class: 'sftp-chip',
              title: 'Choose files to upload to remote folder',
              onclick: () => this.fileInput.click(),
            },
            icon('upload', 13),
            'Upload file',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'iconbtn',
              'aria-label': 'Parent local folder',
              title: 'Up one level',
              onclick: () => {
                if (this.localParent) void this.loadLocal(this.localParent);
              },
            },
            icon('arrowUp', 15),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'iconbtn',
              'aria-label': 'Refresh local folder',
              title: 'Refresh',
              onclick: () => void this.loadLocal(this.localCwd),
            },
            icon('refresh', 14),
          ),
        ),
      ),
      h('div', { class: 'sftp-pathbar' }, this.localPathInput),
      this.localListEl,
    );

    // ---- Remote Pane ----
    this.remotePathInput = h('input', {
      class: 'sftp-path',
      type: 'text',
      'aria-label': 'Remote directory path',
      spellcheck: 'false',
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') void this.loadRemote(this.remotePathInput.value);
      },
    }) as HTMLInputElement;
    this.remoteListEl = h('div', { class: 'sftp-list', role: 'list' });
    this.remoteListEl.addEventListener('click', (e) => void this.onRemoteClick(e));

    this.remotePane = h(
      'section',
      { class: 'sftp-pane', 'data-pane': 'remote', 'aria-label': 'Remote files' },
      h(
        'div',
        { class: 'sftp-pane-head' },
        h('span', { class: 'sftp-pane-title' }, icon('server', 14), h('span', { text: 'Remote' })),
        h(
          'div',
          { class: 'sftp-pane-acts' },
          h(
            'button',
            {
              type: 'button',
              class: 'sftp-chip',
              title: 'Create a folder on the server',
              onclick: () => void this.createRemoteFolder(),
            },
            icon('folderPlus', 13),
            'New folder',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'iconbtn',
              'aria-label': 'Parent remote folder',
              title: 'Up one level',
              onclick: () => {
                if (this.sessionId) void this.loadRemote(parentRemotePath(this.remoteCwd));
              },
            },
            icon('arrowUp', 15),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'iconbtn',
              'aria-label': 'Refresh remote folder',
              title: 'Refresh',
              onclick: () => {
                if (this.sessionId) void this.loadRemote(this.remoteCwd);
              },
            },
            icon('refresh', 14),
          ),
        ),
      ),
      h('div', { class: 'sftp-pathbar' }, this.remotePathInput),
      this.remoteListEl,
    );

    // Drag-and-drop OS files straight onto the remote pane to upload.
    this.remotePane.addEventListener('dragover', (e) => {
      if (!this.sessionId) return;
      e.preventDefault();
      this.remotePane.classList.add('dragover');
    });
    this.remotePane.addEventListener('dragleave', (e) => {
      if (!this.remotePane.contains(e.relatedTarget as Node | null)) {
        this.remotePane.classList.remove('dragover');
      }
    });
    this.remotePane.addEventListener('drop', (e) => {
      e.preventDefault();
      this.remotePane.classList.remove('dragover');
      if (!this.sessionId) {
        toast('Connect to a host first.');
        return;
      }
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) void this.uploadBrowserFiles(files);
    });

    this.panesWrap = h('div', { class: 'sftp-panes' }, localPane, this.remotePane);
    this.transfersEl = h('div', { class: 'sftp-transfers', hidden: true });

    this.root.append(this.fileInput, topBar, this.mobileTabs, this.panesWrap, this.transfersEl);
    this.setMobilePane('remote');
    this.syncChrome();
  }

  private setMobilePane(pane: 'local' | 'remote'): void {
    this.panesWrap.dataset.activePane = pane;
    for (const btn of this.mobileTabs.querySelectorAll<HTMLElement>('.sftp-mtab')) {
      btn.setAttribute('aria-selected', String(btn.dataset.pane === pane));
    }
  }

  syncHosts(): void {
    const hosts = this.d.getHosts();
    this.hostSelect.replaceChildren(
      h('option', { value: '', text: hosts.length ? 'Switch host...' : 'No saved hosts' }),
      ...hosts.map((x) => h('option', { value: x.id, text: `${x.name} (${hostLabel(x)})` })),
    );
    this.hostSelect.value = this.host?.id ?? '';
  }

  onProgress(p: TransferProgress): void {
    this.transfers.set(p.transferId, p);
    this.renderTransfers();
  }

  private syncChrome(): void {
    this.syncHosts();
    this.termBtn.disabled = !this.host;
    this.disconnectBtn.disabled = !this.sessionId;
    if (this.connecting && this.host) {
      this.hostPill.textContent = `Connecting to ${hostLabel(this.host)}...`;
      this.hostPill.dataset.state = 'connecting';
    } else if (this.sessionId && this.host) {
      this.hostPill.textContent = `${this.host.name} · ${hostLabel(this.host)}`;
      this.hostPill.dataset.state = 'open';
    } else {
      this.hostPill.textContent = 'Not connected';
      this.hostPill.dataset.state = 'closed';
    }
  }

  async ensureLocalLoaded(): Promise<void> {
    if (this.localCwd) return;
    try {
      const home = await this.d.api.localHome();
      await this.loadLocal(home);
    } catch (e) {
      this.localError = asConnectError(e).message;
      this.renderLocal();
    }
  }

  async openHost(host: Host): Promise<void> {
    void this.ensureLocalLoaded();

    // Already open on this host: simply refresh listing.
    if (this.sessionId && this.host?.id === host.id) {
      await this.loadRemote(this.remoteCwd);
      return;
    }

    if (this.sessionId) {
      await this.d.api.sftpClose(this.sessionId);
      this.sessionId = null;
    }

    this.host = host;
    this.remoteEntries = [];
    this.remoteError = null;
    const reuseLiveSsh = this.d.sessions.isOpen(host.id);

    let creds: Credentials = {};
    // If an SSH terminal is already connected to this host, Rust reuses the authenticated handle
    // with zero extra credential prompt!
    if (!reuseLiveSsh && (host.auth === 'password' || !host.keyPath)) {
      const first = await credentialsDialog(host);
      if (!first) {
        this.host = null;
        this.syncChrome();
        this.renderRemote();
        return;
      }
      creds = first;
    }

    this.connecting = true;
    this.syncChrome();
    this.renderRemote();

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const opened = await this.d.api.sftpOpen({ hostId: host.id, ...creds });
        this.sessionId = opened.id;
        this.remoteCwd = opened.cwd;
        this.connecting = false;
        this.syncChrome();
        await this.loadRemote(opened.cwd);
        return;
      } catch (e) {
        const err = asConnectError(e);
        if (err.code === 'passphrase' || err.code === 'auth' || err.code === 'key_missing') {
          const next = await credentialsDialog(host, err.message);
          if (next) {
            creds = next;
            continue;
          }
        } else if (err.code === 'hostkey_changed') {
          if (await changedKeyDialog(host, err.message)) {
            await this.d.api.forgetHostKey(host.host, host.port);
            continue;
          }
        }
        this.connecting = false;
        this.remoteError = err.message;
        this.syncChrome();
        this.renderRemote();
        return;
      }
    }
    this.connecting = false;
    this.syncChrome();
    this.renderRemote();
  }

  async disconnect(): Promise<void> {
    if (this.sessionId) {
      await this.d.api.sftpClose(this.sessionId);
      this.sessionId = null;
    }
    this.host = null;
    this.remoteEntries = [];
    this.remoteError = null;
    this.syncChrome();
    this.renderRemote();
  }

  private async loadLocal(path: string): Promise<void> {
    try {
      const res = await this.d.api.localList(path);
      this.localCwd = res.cwd;
      this.localParent = res.parent ?? null;
      this.localEntries = res.entries;
      this.localError = null;
    } catch (e) {
      this.localError = asConnectError(e).message;
    }
    this.renderLocal();
  }

  private async loadRemote(path: string): Promise<void> {
    if (!this.sessionId) return;
    try {
      const res = await this.d.api.sftpList(this.sessionId, path);
      this.remoteCwd = res.cwd;
      this.remoteEntries = res.entries;
      this.remoteError = null;
    } catch (e) {
      this.remoteError = asConnectError(e).message;
    }
    this.renderRemote();
  }

  private renderLocal(): void {
    this.localPathInput.value = this.localCwd;
    if (this.localError) {
      this.localListEl.replaceChildren(h('p', { class: 'sftp-msg error', text: this.localError }));
      return;
    }
    const items = filterVisibleEntries(this.localEntries, this.showHidden);
    if (items.length === 0) {
      this.localListEl.replaceChildren(h('p', { class: 'sftp-msg', text: 'Folder is empty.' }));
      return;
    }
    this.localListEl.replaceChildren(
      ...items.map((e) =>
        h(
          'div',
          {
            class: 'sftp-row',
            role: 'listitem',
            tabindex: '0',
            'data-act': e.isDir ? 'local-open' : 'local-upload',
            'data-path': e.path,
            'data-name': e.name,
            title: e.path,
          },
          h(
            'span',
            { class: 'sftp-name' },
            icon(e.isDir ? 'folder' : 'file', 15),
            h('span', { class: 'sftp-label', text: e.name }),
          ),
          h(
            'span',
            { class: 'sftp-meta mono' },
            e.isDir ? 'dir' : formatBytes(e.size),
          ),
          e.isDir
            ? null
            : h(
                'span',
                { class: 'sftp-acts' },
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'iconbtn run',
                    'data-act': 'local-upload',
                    'aria-label': `Upload ${e.name}`,
                    title: 'Upload to remote folder',
                  },
                  icon('upload', 14),
                ),
              ),
        ),
      ),
    );
  }

  private renderRemote(): void {
    this.remotePathInput.value = this.remoteCwd;
    if (this.connecting) {
      this.remoteListEl.replaceChildren(h('p', { class: 'sftp-msg', text: 'Opening SFTP session...' }));
      return;
    }
    if (this.remoteError) {
      this.remoteListEl.replaceChildren(h('p', { class: 'sftp-msg error', text: this.remoteError }));
      return;
    }
    if (!this.sessionId) {
      this.remoteListEl.replaceChildren(
        h('p', { class: 'sftp-msg', text: 'Pick a host above (or click the SFTP icon on any host) to start transferring files.' }),
      );
      return;
    }
    const items = filterVisibleEntries(this.remoteEntries, this.showHidden);
    if (items.length === 0) {
      this.remoteListEl.replaceChildren(
        h('p', { class: 'sftp-msg', text: 'Remote folder is empty. Drop files here or upload from the Local pane.' }),
      );
      return;
    }
    this.remoteListEl.replaceChildren(
      ...items.map((e) => {
        const metaParts = [e.isDir ? 'dir' : formatBytes(e.size)];
        const perm = formatMode(e.permissions);
        if (perm) metaParts.push(perm);
        else if (e.modified) metaParts.push(timeAgo(e.modified));
        return h(
          'div',
          {
            class: 'sftp-row',
            role: 'listitem',
            tabindex: '0',
            'data-act': e.isDir ? 'remote-open' : 'remote-download',
            'data-path': e.path,
            'data-name': e.name,
            'data-dir': String(e.isDir),
            title: `${e.path}${perm ? ` (${perm})` : ''}`,
          },
          h(
            'span',
            { class: 'sftp-name' },
            icon(e.isDir ? 'folder' : 'file', 15),
            h('span', { class: 'sftp-label', text: e.name }),
          ),
          h('span', { class: 'sftp-meta mono', text: metaParts.join(' · ') }),
          h(
            'span',
            { class: 'sftp-acts' },
            e.isDir
              ? null
              : h(
                  'button',
                  {
                    type: 'button',
                    class: 'iconbtn run',
                    'data-act': 'remote-download',
                    'aria-label': `Download ${e.name}`,
                    title: 'Download to local folder',
                  },
                  icon('download', 14),
                ),
            h(
              'button',
              {
                type: 'button',
                class: 'iconbtn',
                'data-act': 'remote-rename',
                'aria-label': `Rename ${e.name}`,
                title: 'Rename',
              },
              icon('edit', 14),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'iconbtn',
                'data-act': 'remote-delete',
                'aria-label': `Delete ${e.name}`,
                title: 'Delete',
              },
              icon('trash', 14),
            ),
          ),
        );
      }),
    );
  }

  private renderTransfers(): void {
    const list = Array.from(this.transfers.values()).slice(-4).reverse();
    this.transfersEl.hidden = list.length === 0;
    if (list.length === 0) return;

    const allDone = list.every((t) => t.done);
    this.transfersEl.replaceChildren(
      h(
        'div',
        { class: 'sftp-transfers-head' },
        h('span', { text: 'Transfers' }),
        allDone
          ? h('button', {
              type: 'button',
              class: 'sftp-clear',
              text: 'Clear',
              onclick: () => {
                this.transfers.clear();
                this.renderTransfers();
              },
            })
          : null,
      ),
      ...list.map((t) => {
        const pct = t.total > 0 ? Math.min(100, Math.round((t.transferred / t.total) * 100)) : t.done ? 100 : 0;
        const status = t.error
          ? t.error
          : t.done
            ? `${formatBytes(t.transferred)} · Done`
            : `${formatBytes(t.transferred)} / ${formatBytes(t.total)} (${pct}%)`;
        return h(
          'div',
          { class: `sftp-xfer${t.error ? ' fail' : t.done ? ' done' : ''}` },
          h(
            'div',
            { class: 'sftp-xfer-row' },
            h(
              'span',
              { class: 'sftp-xfer-name' },
              icon(t.direction === 'upload' ? 'upload' : 'download', 13),
              h('span', { text: t.name }),
            ),
            h('span', { class: 'sftp-xfer-stat mono', text: status }),
          ),
          h('div', { class: 'sftp-bar-track' }, h('i', { class: 'sftp-bar-fill', style: `width:${pct}%` })),
        );
      }),
    );
  }

  private async onLocalClick(e: Event): Promise<void> {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    const row = target.closest<HTMLElement>('.sftp-row');
    const path = row?.dataset.path ?? '';
    const name = row?.dataset.name ?? '';
    if (!path) return;

    if (act === 'local-open') {
      await this.loadLocal(path);
    } else if (act === 'local-upload') {
      if (!this.sessionId) {
        toast('Connect to a host before uploading.');
        return;
      }
      const transferId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      try {
        await this.d.api.sftpUpload(this.sessionId, path, this.remoteCwd, transferId);
        toast(`Uploaded ${name}`);
        await this.loadRemote(this.remoteCwd);
      } catch (err) {
        toast(asConnectError(err).message);
      }
    }
  }

  private async onRemoteClick(e: Event): Promise<void> {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!target || !this.sessionId) return;
    const act = target.dataset.act;
    const row = target.closest<HTMLElement>('.sftp-row');
    const path = row?.dataset.path ?? '';
    const name = row?.dataset.name ?? '';
    const isDir = row?.dataset.dir === 'true';
    if (!path) return;

    try {
      switch (act) {
        case 'remote-open':
          await this.loadRemote(path);
          break;
        case 'remote-download': {
          await this.ensureLocalLoaded();
          if (!this.localCwd) {
            toast('Select a local destination folder first.');
            return;
          }
          const transferId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          await this.d.api.sftpDownload(this.sessionId, path, this.localCwd, transferId);
          toast(`Downloaded ${name}`);
          await this.loadLocal(this.localCwd);
          break;
        }
        case 'remote-rename': {
          const nextName = await promptDialog('Rename on server', 'New name', name, 'Rename');
          if (!nextName || nextName === name) break;
          if (nextName.includes('/')) {
            toast('Name cannot contain /.');
            break;
          }
          const dest = joinRemotePath(this.remoteCwd, nextName);
          await this.d.api.sftpRename(this.sessionId, path, dest);
          toast(`Renamed to ${nextName}`);
          await this.loadRemote(this.remoteCwd);
          break;
        }
        case 'remote-delete': {
          const msg = isDir
            ? `Delete folder "${name}" and everything inside it on ${this.host?.name ?? 'the server'}? This cannot be undone.`
            : `Delete "${name}" on ${this.host?.name ?? 'the server'}? This cannot be undone.`;
          if (!(await confirmDialog(`Delete ${name}?`, msg, 'Delete'))) break;
          await this.d.api.sftpDelete(this.sessionId, path, isDir);
          toast(`Deleted ${name}`);
          await this.loadRemote(this.remoteCwd);
          break;
        }
      }
    } catch (err) {
      toast(asConnectError(err).message);
    }
  }

  private async createRemoteFolder(): Promise<void> {
    if (!this.sessionId) {
      toast('Connect to a host first.');
      return;
    }
    const name = await promptDialog('New remote folder', 'Folder name', '', 'Create', 'releases');
    if (!name) return;
    if (name.includes('/')) {
      toast('Folder name cannot contain /.');
      return;
    }
    try {
      await this.d.api.sftpMkdir(this.sessionId, joinRemotePath(this.remoteCwd, name));
      toast(`Created ${name}`);
      await this.loadRemote(this.remoteCwd);
    } catch (err) {
      toast(asConnectError(err).message);
    }
  }

  private async uploadBrowserFiles(files: FileList): Promise<void> {
    if (!this.sessionId) {
      toast('Connect to a host before uploading.');
      return;
    }
    for (const file of Array.from(files)) {
      const transferId = `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      try {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        await this.d.api.sftpUploadBytes(this.sessionId, this.remoteCwd, file.name, bytes, transferId);
        toast(`Uploaded ${file.name}`);
      } catch (err) {
        toast(`Upload failed (${file.name}): ${asConnectError(err).message}`);
      }
    }
    await this.loadRemote(this.remoteCwd);
  }
}
