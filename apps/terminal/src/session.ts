import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

import { asConnectError, type Api } from './api';
import { changedKeyDialog, credentialsDialog, type Credentials } from './dialogs';
import { h, icon, LITE, TOUCH } from './dom';
import { applyCtrl, toBytes } from './logic';
import type { Host } from './types';

export type SessionState = 'connecting' | 'open' | 'closed';

const FONT = '"Cascadia Mono", "JetBrains Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

/** One terminal and the connection behind it. */
export class Session {
  id: string | null = null;
  state: SessionState = 'connecting';
  readonly term: Terminal;
  readonly fit = new FitAddon();
  readonly el: HTMLElement;

  private chunks: Uint8Array[] = [];
  private frame = 0;
  private disposed = false;
  // Bytes drawn before the core told us this session's id; acknowledged as soon as it does.
  private owed = 0;

  constructor(
    readonly host: Host,
    theme: ITheme,
    private readonly api: Api,
    private readonly ctrl: () => boolean,
    private readonly clearCtrl: () => void,
  ) {
    this.el = h('div', { class: 'sess', hidden: true });
    this.term = new Terminal({
      theme,
      fontFamily: FONT,
      fontSize: TOUCH ? 13 : 14,
      cursorBlink: !LITE,
      // A full-screen app (top, vim) is unaffected; this only bounds what scrolls back, which is the
      // memory a long session costs. Smaller on small devices.
      scrollback: LITE ? 1000 : 5000,
      allowProposedApi: true,
      macOptionIsMeta: true,
      smoothScrollDuration: 0,
    });
    this.term.loadAddon(this.fit);
    this.term.open(this.el);

    this.term.onData((data) => {
      if (this.id === null) return;
      let out = data;
      if (this.ctrl()) {
        out = applyCtrl(data);
        this.clearCtrl();
      }
      void this.api.write(this.id, toBytes(out));
    });
    // Mouse reports in the legacy encoding arrive as binary strings, one char per byte.
    this.term.onBinary((data) => {
      if (this.id !== null) void this.api.write(this.id, Array.from(data, (c) => c.charCodeAt(0) & 0xff));
    });
    this.term.onResize(({ cols, rows }) => {
      if (this.id !== null) void this.api.resize(this.id, cols, rows);
    });
  }

  /** Output from the server. Joined and drawn once per frame, and acknowledged once drawn. */
  feed(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    if (!this.frame) this.frame = requestAnimationFrame(() => this.flush());
  }

  private flush(): void {
    this.frame = 0;
    if (this.disposed) return;
    const chunks = this.chunks;
    this.chunks = [];
    let size = 0;
    for (const c of chunks) size += c.length;
    const all = chunks.length === 1 ? chunks[0] : new Uint8Array(size);
    if (chunks.length > 1) {
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
    }
    this.term.write(all, () => this.drawn(size));
  }

  private drawn(bytes: number): void {
    if (this.id === null) this.owed += bytes;
    else void this.api.ack(this.id, bytes);
  }

  opened(id: string): void {
    this.id = id;
    this.state = 'open';
    if (this.owed) {
      void this.api.ack(id, this.owed);
      this.owed = 0;
    }
    void this.api.resize(id, this.term.cols, this.term.rows);
  }

  say(message: string, color: 'red' | 'dim' = 'dim'): void {
    const code = color === 'red' ? '31' : '2';
    this.term.write(`\r\n\x1b[${code}m${message}\x1b[0m\r\n`);
  }

  dispose(): void {
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.term.dispose();
    this.el.remove();
  }
}

/** The open sessions, the tab strip, and the sign-in flow that creates them. */
export class Sessions {
  readonly list: Session[] = [];
  active: Session | null = null;
  ctrl = false;
  private theme: ITheme;
  private glReady: Promise<typeof import('@xterm/addon-webgl') | null> | null = null;

  constructor(
    private readonly api: Api,
    private readonly stage: HTMLElement,
    private readonly tabs: HTMLElement,
    theme: ITheme,
    private readonly changed: () => void,
  ) {
    this.theme = theme;
    // Refit when the window or the soft keyboard changes the space, once per frame at most.
    let queued = 0;
    const refit = () => {
      if (queued) return;
      queued = requestAnimationFrame(() => {
        queued = 0;
        this.refit();
      });
    };
    new ResizeObserver(refit).observe(this.stage);
    window.visualViewport?.addEventListener('resize', refit);
  }

  private loadGl(): Promise<typeof import('@xterm/addon-webgl') | null> {
    // The GPU renderer is much faster on a busy screen but holds a texture atlas in memory, so it
    // is skipped on small devices and fetched only when used.
    if (LITE) return Promise.resolve(null);
    this.glReady ??= import('@xterm/addon-webgl').catch(() => null);
    return this.glReady;
  }

  refit(): void {
    if (!this.active) return;
    try {
      this.active.fit.fit();
    } catch {
      /* the element has no size yet */
    }
  }

  setTheme(theme: ITheme): void {
    this.theme = theme;
    for (const s of this.list) s.term.options.theme = theme;
  }

  activate(session: Session): void {
    this.active = session;
    for (const s of this.list) s.el.hidden = s !== session;
    this.refit();
    session.term.focus();
    this.render();
  }

  /** Send text to the active session as if typed. */
  send(text: string): boolean {
    const s = this.active;
    if (!s || s.id === null) return false;
    void this.api.write(s.id, toBytes(text));
    s.term.focus();
    return true;
  }

  sendKey(seq: string): void {
    this.send(seq);
  }

  isOpen(hostId: string): boolean {
    return this.list.some((s) => s.host.id === hostId && s.state !== 'closed');
  }

  private create(host: Host): Session {
    const s = new Session(host, this.theme, this.api, () => this.ctrl, () => {
      this.ctrl = false;
      this.changed();
    });
    this.list.push(s);
    this.stage.append(s.el);
    this.activate(s);
    void this.loadGl().then((gl) => {
      if (!gl || !s.el.isConnected) return;
      try {
        const addon = new gl.WebglAddon();
        addon.onContextLoss(() => addon.dispose());
        s.term.loadAddon(addon);
      } catch {
        /* no WebGL here: the default renderer carries on */
      }
    });
    return s;
  }

  remove(session: Session): void {
    const i = this.list.indexOf(session);
    if (i < 0) return;
    this.list.splice(i, 1);
    if (session.id !== null && session.state === 'open') void this.api.close(session.id);
    session.dispose();
    if (this.active === session) {
      const next = this.list[Math.min(i, this.list.length - 1)] ?? null;
      this.active = null;
      if (next) this.activate(next);
    }
    this.render();
  }

  /** The core reported the connection ended. */
  closed(id: string, reason: string | null): void {
    const s = this.list.find((x) => x.id === id);
    if (!s) return;
    s.state = 'closed';
    s.say(reason ? `[${reason}]` : '[connection closed]', reason ? 'red' : 'dim');
    this.render();
  }

  /** Connect to a host: ask for what is needed, retry on a fixable failure, show a failure in the terminal. */
  async open(host: Host): Promise<void> {
    const existing = this.list.find((s) => s.host.id === host.id);
    if (existing && existing.state !== 'closed') {
      this.activate(existing);
      return;
    }
    if (existing) this.remove(existing);

    let creds: Credentials = {};
    // A key file with no passphrase needs no question; a wrong guess is asked about below.
    if (host.auth === 'password' || !host.keyPath) {
      const first = await credentialsDialog(host);
      if (!first) return;
      creds = first;
    }

    const s = this.create(host);
    s.say(`Connecting to ${host.username}@${host.host}:${host.port}...`);
    for (let attempt = 0; attempt < 5; attempt++) {
      s.state = 'connecting';
      this.render();
      try {
        s.fit.fit();
        const id = await this.api.connect({ hostId: host.id, ...creds, cols: s.term.cols, rows: s.term.rows }, (b) => s.feed(b));
        // The tab was closed while this was connecting: nothing is left to show it, so hang up.
        if (!this.list.includes(s)) {
          void this.api.close(id);
          return;
        }
        s.term.reset();
        s.opened(id);
        this.render();
        s.term.focus();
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
            await this.api.forgetHostKey(host.host, host.port);
            continue;
          }
        }
        s.state = 'closed';
        s.say(err.message, 'red');
        this.render();
        return;
      }
    }
    s.state = 'closed';
    this.render();
  }

  private render(): void {
    this.tabs.hidden = this.list.length < 2;
    this.tabs.replaceChildren(
      ...this.list.map((s) =>
        h(
          'div',
          { class: 'tab', role: 'tab', 'aria-selected': String(s === this.active), 'data-state': s.state },
          h('button', { type: 'button', class: 'tab-main', onclick: () => this.activate(s) }, h('i', { class: 'dot' }), h('span', { text: s.host.name })),
          h('button', { type: 'button', class: 'tab-x', 'aria-label': `Close ${s.host.name}`, onclick: () => this.remove(s) }, icon('close', 13)),
        ),
      ),
    );
    document.body.classList.toggle('has-session', this.list.length > 0);
    document.body.classList.toggle('busy', this.active?.state === 'connecting');
    this.changed();
  }
}
