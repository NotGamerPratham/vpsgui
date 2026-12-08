import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

import { asConnectError, type Api } from './api';
import {
  changedKeyDialog,
  credentialsDialog,
  dangerousCommandDialog,
  type Credentials,
  type NewTerminal,
} from './dialogs';
import { copyText, h, icon, LITE, toast, TOUCH } from './dom';
import { applyCtrl, detectDangerousCommand, explainConnectError, resolveFontStack, toBytes } from './logic';
import { DEFAULT_SETTINGS, type Host, type Settings } from './types';

export type SessionState = 'connecting' | 'open' | 'closed';

/** One terminal and the connection behind it. */
export class Session {
  id: string | null = null;
  state: SessionState = 'connecting';
  readonly term: Terminal;
  readonly fit = new FitAddon();
  readonly search = new SearchAddon();
  private findEl: HTMLElement | null = null;
  private menuEl: HTMLElement | null = null;
  private menuOff: (() => void) | null = null;
  readonly el: HTMLElement;

  private chunks: Uint8Array[] = [];
  private frame = 0;
  private disposed = false;
  // Bytes drawn before the core told us this session's id; acknowledged as soon as it does.
  private owed = 0;
  private lineBuf = '';
  private guarding = false;
  /** This tab's connection log, kept so a failure can be copied in full. */
  readonly log: string[] = [];
  private failEl: HTMLElement | null = null;

  constructor(
    readonly host: Host,
    theme: ITheme,
    settings: Settings,
    private readonly getSettings: () => Settings,
    private readonly api: Api,
    private readonly ctrl: () => boolean,
    private readonly clearCtrl: () => void,
    private readonly dispatchBytes: (origin: Session, bytes: number[]) => void,
    private readonly onActivity: () => void,
  ) {
    this.el = h('div', { class: 'sess', hidden: true });
    const defaultSize = TOUCH ? Math.max(12, settings.fontSize - 1) : settings.fontSize;
    this.term = new Terminal({
      theme,
      fontFamily: resolveFontStack(settings.fontFamily),
      fontSize: defaultSize,
      lineHeight: settings.lineHeight,
      letterSpacing: settings.letterSpacing,
      cursorStyle: settings.cursorStyle,
      cursorBlink: LITE || settings.reduceMotion ? false : settings.cursorBlink,
      // A full-screen app (top, vim) is unaffected; this only bounds what scrolls back, which is the
      // memory a long session costs. Smaller on small devices.
      scrollback: LITE ? Math.min(settings.scrollback, 2000) : settings.scrollback,
      minimumContrastRatio: settings.minimumContrast,
      screenReaderMode: settings.screenReaderMode,
      allowProposedApi: true,
      macOptionIsMeta: true,
      smoothScrollDuration: 0,
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.open(this.el);

    this.term.onSelectionChange(() => {
      if (this.getSettings().copyOnSelect) {
        const sel = this.term.getSelection();
        if (sel) void copyText(sel);
      }
    });

    this.term.onBell(() => {
      if (this.getSettings().bellMode === 'visual') {
        this.el.classList.remove('bell-flash');
        void this.el.offsetWidth;
        this.el.classList.add('bell-flash');
      }
    });

    this.term.onData((data) => {
      void this.handleInput(data);
    });
    // Mouse reports in the legacy encoding arrive as binary strings, one char per byte.
    this.term.onBinary((data) => {
      this.onActivity();
      if (this.id !== null) {
        this.dispatchBytes(
          this,
          Array.from(data, (c) => c.charCodeAt(0) & 0xff),
        );
      }
    });
    this.term.onResize(({ cols, rows }) => {
      if (this.id !== null) void this.api.resize(this.id, cols, rows);
    });
  }

  applySettings(settings: Settings): void {
    const o = this.term.options;
    o.fontFamily = resolveFontStack(settings.fontFamily);
    o.fontSize = TOUCH ? Math.max(12, settings.fontSize - 1) : settings.fontSize;
    o.lineHeight = settings.lineHeight;
    o.letterSpacing = settings.letterSpacing;
    o.cursorStyle = settings.cursorStyle;
    o.cursorBlink = LITE || settings.reduceMotion ? false : settings.cursorBlink;
    o.scrollback = LITE ? Math.min(settings.scrollback, 2000) : settings.scrollback;
    o.minimumContrastRatio = settings.minimumContrast;
    o.screenReaderMode = settings.screenReaderMode;
  }

  private async handleInput(data: string): Promise<void> {
    if (this.id === null || this.guarding) return;
    this.onActivity();

    let out = data;
    if (this.ctrl()) {
      out = applyCtrl(data);
      this.clearCtrl();
    }

    const guardOn = this.getSettings().commandGuard;

    // Multi-character input (paste / IME): inspect before sending a single byte.
    if (out.length > 1) {
      if (guardOn) {
        const warn = detectDangerousCommand(this.lineBuf + out);
        if (warn) {
          this.guarding = true;
          const allow = await dangerousCommandDialog(warn, this.host.name);
          this.guarding = false;
          this.term.focus();
          if (!allow) return;
        }
      }
      const parts = (this.lineBuf + out).split(/\r\n|\r|\n/);
      this.lineBuf = (parts[parts.length - 1] ?? '').slice(-1024);
      this.dispatchBytes(this, toBytes(out));
      return;
    }

    // Enter pressed: inspect the accumulated command line before sending `\r`.
    if (out === '\r' || out === '\n') {
      const cmd = this.lineBuf.trim();
      this.lineBuf = '';
      if (guardOn && cmd) {
        const warn = detectDangerousCommand(cmd);
        if (warn) {
          this.guarding = true;
          const allow = await dangerousCommandDialog(warn, this.host.name);
          this.guarding = false;
          this.term.focus();
          if (!allow) {
            // Abort the unexecuted command line on the remote shell prompt cleanly.
            this.dispatchBytes(this, [0x03]);
            return;
          }
        }
      }
      this.dispatchBytes(this, toBytes(out));
      return;
    }

    if (out === '\x7f' || out === '\x08') {
      this.lineBuf = this.lineBuf.slice(0, -1);
    } else if (out === '\x03' || out === '\x15') {
      this.lineBuf = '';
    } else if (out === '\x17') {
      this.lineBuf = this.lineBuf.replace(/\S+\s*$/, '');
    } else if (out.startsWith('\x1b')) {
      // Escape / arrow history sequence resets our local line guess safely.
      this.lineBuf = '';
    } else if (out >= ' ' && out <= '~') {
      this.lineBuf = (this.lineBuf + out).slice(-1024);
    }

    this.dispatchBytes(this, toBytes(out));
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

  /** One line of the connection log, drawn dim in the terminal while it connects. */
  logStep(line: string): void {
    this.log.push(line);
    // Control characters from a server name or error text must not drive the terminal.
    const clean = Array.from(line, (c) => (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f ? ' ' : c)).join('');
    this.term.write(`\x1b[2m${clean}\x1b[0m\r\n`);
  }

  /**
   * A failed connection: what went wrong, what to do about it, and buttons to act, over the
   * terminal (whose log above shows the last step that worked).
   */
  showFailure(code: string, message: string, actions: { retry: () => void; close: () => void }): void {
    this.clearFailure();
    const { title, hint } = explainConnectError(code);
    const copy = h('button', { type: 'button', class: 'ghost', text: 'Copy details' });
    copy.addEventListener('click', () => {
      const details = [`${title}: ${message}`, `Host: ${this.host.username}@${this.host.host}:${this.host.port}`, '', ...this.log].join('\n');
      void copyText(details).then(() => toast('Copied.'));
    });
    const retry = h('button', { type: 'button', class: 'primary', text: 'Retry' });
    retry.addEventListener('click', () => actions.retry());
    const close = h('button', { type: 'button', class: 'ghost', text: 'Close tab' });
    close.addEventListener('click', () => actions.close());
    this.failEl = h(
      'div',
      { class: 'sess-fail', role: 'alert', 'data-code': code },
      h('div', { class: 'sess-fail-head' }, icon('warning', 18), h('strong', { text: title })),
      h('p', { class: 'sess-fail-msg', text: message }),
      h('p', { class: 'sess-fail-hint', text: hint }),
      h('div', { class: 'sess-fail-acts' }, retry, copy, close),
    );
    this.el.append(this.failEl);
    retry.focus();
  }

  clearFailure(): void {
    this.failEl?.remove();
    this.failEl = null;
  }

  say(message: string, color: 'red' | 'dim' = 'dim'): void {
    // Output still waiting for the next frame came first: write it before the note, or a server's
    // last words ("logout") land under "[connection closed]".
    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.flush();
    }
    const code = color === 'red' ? '31' : '2';
    this.term.write(`\r\n\x1b[${code}m${message}\x1b[0m\r\n`);
  }

  /** A bar across the bottom: the session ended. Reconnect or close, instead of a dead tab. */
  showEnded(reason: string | null, actions: { reconnect: () => void; close: () => void }): void {
    this.clearFailure();
    const again = h('button', { type: 'button', class: 'primary', text: 'Reconnect' });
    again.addEventListener('click', () => actions.reconnect());
    const close = h('button', { type: 'button', class: 'ghost', text: 'Close tab' });
    close.addEventListener('click', () => actions.close());
    this.failEl = h(
      'div',
      { class: 'sess-fail sess-ended', role: 'status', 'data-code': reason ? 'lost' : 'ended' },
      h('div', { class: 'sess-fail-head' }, icon(reason ? 'warning' : 'unplug', 18), h('strong', { text: reason ? 'Disconnected' : 'Session ended' })),
      h('p', { class: 'sess-fail-msg', text: reason ?? `The shell on ${this.host.name} exited.` }),
      h('div', { class: 'sess-fail-acts' }, again, close),
    );
    this.el.append(this.failEl);
  }

  /** Find in this tab's output (and scrollback). Enter: next, Shift+Enter: previous, Esc: close. */
  showFind(): void {
    if (this.findEl) {
      this.findEl.querySelector<HTMLInputElement>('input')?.select();
      return;
    }
    const field = h('input', { type: 'search', placeholder: 'Find in output', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Find in output' }) as HTMLInputElement;
    const count = h('span', { class: 'find-count', 'aria-live': 'polite' });
    const opts = { decorations: { matchOverviewRuler: '#8a8a8a', activeMatchColorOverviewRuler: '#39e85f', matchBackground: '#3a3a1a', matchBorder: '#6b6b2a', activeMatchBackground: '#1d5c2c', activeMatchBorder: '#39e85f' } };
    const next = (back = false) => {
      const q = field.value;
      if (!q) return;
      const found = back ? this.search.findPrevious(q, opts) : this.search.findNext(q, opts);
      if (!found) count.textContent = 'No matches';
    };
    const sub = this.search.onDidChangeResults(({ resultIndex, resultCount }) => {
      count.textContent = resultCount ? `${resultIndex + 1} of ${resultCount}` : 'No matches';
    });
    const close = () => {
      sub.dispose();
      this.search.clearDecorations();
      this.findEl?.remove();
      this.findEl = null;
      this.term.focus();
    };
    field.addEventListener('input', () => {
      if (field.value) this.search.findNext(field.value, { ...opts, incremental: true });
      else {
        this.search.clearDecorations();
        count.textContent = '';
      }
    });
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        next(e.shiftKey);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    });
    const btn = (label: string, name: 'arrowUp' | 'close', fn: () => void, flip = false) => {
      const b = h('button', { type: 'button', class: 'iconbtn', 'aria-label': label, title: label }, icon(name, 15));
      if (flip) b.classList.add('flip');
      b.addEventListener('click', fn);
      return b;
    };
    this.findEl = h(
      'div',
      { class: 'find-bar', role: 'search' },
      field,
      count,
      btn('Previous match (Shift+Enter)', 'arrowUp', () => next(true)),
      btn('Next match (Enter)', 'arrowUp', () => next(false), true),
      btn('Close (Esc)', 'close', close),
    );
    this.el.append(this.findEl);
    field.focus();
  }

  /** Right-click menu: copy, paste, select all, find, clear, and a second tab on this host. */
  showMenu(x: number, y: number, extra: { duplicate: () => void }): void {
    this.hideMenu();
    const sel = this.term.getSelection();
    const item = (label: string, fn: () => void, disabled = false) => {
      const b = h('button', { type: 'button', role: 'menuitem', text: label, disabled });
      b.addEventListener('click', () => {
        this.hideMenu();
        fn();
      });
      return b;
    };
    const menu = h(
      'div',
      { class: 'ctx-menu', role: 'menu' },
      item('Copy', () => void copyText(sel).then(() => toast('Copied.')), !sel),
      item('Paste', () => {
        navigator.clipboard
          .readText()
          .then((t) => t && this.term.paste(t))
          .catch(() => toast('The clipboard could not be read here. Use Ctrl+Shift+V.'));
      }, this.state !== 'open'),
      item('Select all', () => this.term.selectAll()),
      h('hr'),
      item('Find…', () => this.showFind()),
      item('Clear screen', () => this.term.clear()),
      h('hr'),
      item('Open another tab here', () => extra.duplicate(), this.state !== 'open'),
    );
    this.el.append(menu);
    const box = this.el.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    menu.style.left = `${Math.max(4, Math.min(x - box.left, box.width - mw - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y - box.top, box.height - mh - 4))}px`;
    this.menuEl = menu;
    // Close on a press outside the menu, a key, a scroll or the window losing focus. The listeners
    // stay until the menu goes, so a press on a divider or a disabled item does not use them up.
    const outside = (e: Event) => {
      if (!menu.contains(e.target as Node)) this.hideMenu();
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
  }

  hideMenu(): void {
    this.menuOff?.();
    this.menuOff = null;
    this.menuEl?.remove();
    this.menuEl = null;
  }

  dispose(): void {
    this.disposed = true;
    this.hideMenu();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.term.dispose();
    this.el.remove();
  }
}

/** The open sessions, the tab strip, and the sign-in flow that creates them. */
export class Sessions {
  readonly list: Session[] = [];
  /** Asked before a tab is closed; false keeps it open (scheduled commands wait in it). */
  beforeClose: (s: Session) => Promise<boolean> = async () => true;
  /** True when the tab has scheduled commands, which must not be auto-locked away. */
  hasSchedules: (s: Session) => boolean = () => false;
  /** The + on the tab strip. */
  onNew: () => void = () => {};
  private traces = new Map<string, Session>();
  active: Session | null = null;
  ctrl = false;
  broadcast = false;
  private theme: ITheme;
  private settings: Settings = { ...DEFAULT_SETTINGS };
  private lastActivityMs = Date.now();
  private glReady: Promise<typeof import('@xterm/addon-webgl') | null> | null = null;

  constructor(
    private readonly api: Api,
    private readonly stage: HTMLElement,
    private readonly tabs: HTMLElement,
    theme: ITheme,
    initialSettings: Settings,
    private readonly changed: () => void,
  ) {
    this.theme = theme;
    this.settings = { ...initialSettings };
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

    // Idle auto-lock timer: disconnects unattended open SSH sessions when configured in Settings.
    window.setInterval(() => this.checkIdleTimeout(), 20_000);
  }

  private touchActivity(): void {
    this.lastActivityMs = Date.now();
  }

  private checkIdleTimeout(): void {
    const mins = this.settings.idleTimeoutMins;
    if (!mins || mins <= 0) return;
    const openOnes = this.list.filter((s) => s.state === 'open' && s.id !== null && !this.hasSchedules(s));
    if (openOnes.length === 0) return;
    if (Date.now() - this.lastActivityMs < mins * 60_000) return;

    for (const s of openOnes) {
      if (s.id !== null) void this.api.close(s.id);
      s.state = 'closed';
      s.say(`[Session auto-locked after ${mins} min of inactivity]`, 'dim');
    }
    this.lastActivityMs = Date.now();
    toast(`Closed idle SSH sessions (${mins}m timeout).`);
    this.render();
  }

  setSettings(next: Settings): void {
    this.settings = { ...next };
    for (const s of this.list) s.applySettings(this.settings);
    this.refit();
  }

  getSettings(): Settings {
    return this.settings;
  }

  /** A line of a connection attempt's log, from the core. */
  progress(trace: string, line: string): void {
    const s = this.traces.get(trace);
    if (s && this.list.includes(s)) s.logStep(line);
  }

  /** Type `text` into one tab only (never broadcast). False when that tab is not connected. */
  sendTo(s: Session, text: string): boolean {
    if (s.state !== 'open' || s.id === null || !this.list.includes(s)) return false;
    void this.api.write(s.id, toBytes(text));
    return true;
  }

  /** Close a tab, asking first when something is waiting in it. */
  async requestRemove(s: Session): Promise<void> {
    if (!(await this.beforeClose(s))) return;
    this.remove(s);
  }

  /** Open a closed tab's host again. */
  reconnect(s: Session | null = this.active): void {
    if (s && s.state === 'closed') void this.open(s.host, { replace: s });
  }

  /** A second tab on the active tab's host, sharing its signed-in connection when there is one. */
  duplicate(s: Session | null = this.active): void {
    if (s) void this.open(s.host, { duplicate: true });
  }

  /** Find in the active tab's output. */
  find(): void {
    this.active?.showFind();
  }

  /** Switch to the tab `delta` away, wrapping around. */
  cycle(delta: number): void {
    if (this.list.length < 2 || !this.active) return;
    const i = this.list.indexOf(this.active);
    this.activate(this.list[(i + delta + this.list.length) % this.list.length]);
  }

  private writeTargets(origin: Session, bytes: number[]): void {
    if (this.broadcast && this.list.length > 1) {
      for (const s of this.list) {
        if (s.state === 'open' && s.id !== null) void this.api.write(s.id, bytes);
      }
    } else if (origin.id !== null) {
      void this.api.write(origin.id, bytes);
    }
  }

  private loadGl(): Promise<typeof import('@xterm/addon-webgl') | null> {
    // The GPU renderer is much faster on a busy screen but holds a texture atlas in memory, so it
    // is skipped on small devices and fetched only when used. Phones and tablets (a touch screen)
    // skip it too: a phone-sized terminal draws quickly without it, and their web views rotate and
    // change pixel density under it, which left the GPU canvas sized for the old density and blank.
    if (LITE || TOUCH) return Promise.resolve(null);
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
    if (this.list.length < 2 && this.broadcast) {
      this.broadcast = false;
    }
    this.render();
  }

  /** Send text to the active session (or all open sessions if broadcast is on), checking Command Guard first. */
  async sendGuarded(text: string, checkDanger = true): Promise<boolean> {
    const s = this.active;
    if (!s || s.id === null || s.state !== 'open') return false;
    this.touchActivity();
    if (checkDanger && this.settings.commandGuard) {
      const warn = detectDangerousCommand(text);
      if (warn) {
        const targetLabel = this.broadcast && this.list.length > 1 ? `All ${this.list.length} open hosts` : s.host.name;
        const allow = await dangerousCommandDialog(warn, targetLabel);
        s.term.focus();
        if (!allow) return false;
      }
    }
    this.writeTargets(s, toBytes(text));
    s.term.focus();
    return true;
  }

  /** Send text immediately (used for mobile modifier keys like Esc, Tab, arrows). */
  send(text: string): boolean {
    const s = this.active;
    if (!s || s.id === null || s.state !== 'open') return false;
    this.touchActivity();
    this.writeTargets(s, toBytes(text));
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
    const s = new Session(
      host,
      this.theme,
      this.settings,
      () => this.settings,
      this.api,
      () => this.ctrl,
      () => {
        this.ctrl = false;
        this.changed();
      },
      (origin, bytes) => this.writeTargets(origin, bytes),
      () => this.touchActivity(),
    );
    this.list.push(s);
    this.stage.append(s.el);
    s.el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // Like a terminal on Windows: with a selection right-click copies it, without one it pastes.
      // Shift+right-click (or the "menu" setting) opens the full menu instead.
      if (this.settings.rightClick === 'paste' && !e.shiftKey && !TOUCH) {
        const sel = s.term.getSelection();
        if (sel) {
          void copyText(sel).then(() => toast('Copied.'));
          s.term.clearSelection();
        } else if (s.state === 'open') {
          navigator.clipboard
            .readText()
            .then((t) => t && s.term.paste(t))
            .catch(() => toast('The clipboard could not be read here. Use Ctrl+Shift+V.'));
        }
        return;
      }
      s.showMenu(e.clientX, e.clientY, { duplicate: () => this.duplicate(s) });
    });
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
    if (this.list.length < 2 && this.broadcast) {
      this.broadcast = false;
    }
    this.render();
  }

  /** The core reported the connection ended. */
  closed(id: string, reason: string | null): void {
    const s = this.list.find((x) => x.id === id);
    if (!s) return;
    s.state = 'closed';
    s.say(reason ? `[${reason}]` : '[connection closed]', reason ? 'red' : 'dim');
    s.showEnded(reason, { reconnect: () => this.reconnect(s), close: () => this.remove(s) });
    if (this.list.length < 2 && this.broadcast) {
      this.broadcast = false;
    }
    this.render();
  }

  /** Connect to a host: ask for what is needed, retry on a fixable failure, show a failure in the terminal. */
  async open(host: Host, opts: { duplicate?: boolean; replace?: Session } = {}): Promise<void> {
    if (host.kind && host.kind !== 'ssh') return this.openLocal(host, opts.replace);
    if (opts.replace) {
      this.remove(opts.replace);
    } else if (!opts.duplicate) {
      const existing = this.list.find((s) => s.host.id === host.id);
      if (existing && existing.state !== 'closed') {
        this.activate(existing);
        return;
      }
      if (existing) this.remove(existing);
    }

    // A duplicate first asks the core for a shell on the connection that is already signed in, so
    // nothing is typed again; when there is none it connects as usual and asks below if it must.
    let reuse = !!opts.duplicate && this.list.some((x) => x.host.id === host.id && x.state === 'open');
    let creds: Credentials = {};
    // A key file with no passphrase needs no question; a wrong guess is asked about below.
    if (!reuse && (host.auth === 'password' || !host.keyPath)) {
      const first = await credentialsDialog(host);
      if (!first) return;
      creds = first;
    }

    const s = this.create(host);
    s.logStep(`Connecting to ${host.username}@${host.host}:${host.port}`);
    for (let attempt = 0; attempt < 5; attempt++) {
      s.state = 'connecting';
      s.clearFailure();
      this.render();
      const traceId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      this.traces.set(traceId, s);
      try {
        s.fit.fit();
        const id = await this.api.connect({ hostId: host.id, ...creds, cols: s.term.cols, rows: s.term.rows, traceId, reuse }, (b) => s.feed(b));
        this.traces.delete(traceId);
        // The tab was closed while this was connecting: nothing is left to show it, so hang up.
        if (!this.list.includes(s)) {
          void this.api.close(id);
          return;
        }
        // The log stays above the shell's first output, so how the connection went can be read back.
        s.term.write('\r\n');
        s.opened(id);
        this.render();
        s.term.focus();
        return;
      } catch (e) {
        this.traces.delete(traceId);
        const err = asConnectError(e);
        s.logStep(`Failed: ${err.message}`);
        if (reuse) {
          // The shared connection went away in between: sign in afresh, asking for what that needs.
          reuse = false;
          if (host.auth === 'password' || !host.keyPath) {
            const next = await credentialsDialog(host);
            if (!next) {
              this.remove(s);
              return;
            }
            creds = next;
          }
          continue;
        }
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
        s.showFailure(err.code, err.message, {
          retry: () => void this.open(host),
          close: () => this.remove(s),
        });
        this.render();
        return;
      }
    }
    s.state = 'closed';
    if (this.list.length < 2 && this.broadcast) {
      this.broadcast = false;
    }
    this.render();
  }

  /** A tab for a shell on this computer, a WSL distribution or a serial port. */
  async openLocal(host: Host, replace?: Session): Promise<void> {
    if (replace) this.remove(replace);
    const s = this.create(host);
    s.state = 'connecting';
    this.render();
    try {
      s.fit.fit();
      const feed = (b: Uint8Array) => s.feed(b);
      const id = host.kind === 'serial' && host.serial
        ? await this.api.serialOpen(host.serial, feed)
        : await this.api.localOpen(host.shell ?? '', s.term.cols, s.term.rows, feed);
      if (!this.list.includes(s)) {
        void this.api.close(id);
        return;
      }
      s.opened(id);
      this.render();
      s.term.focus();
    } catch (e) {
      const err = asConnectError(e);
      s.state = 'closed';
      s.showFailure(err.code, err.message, { retry: () => void this.openLocal(host, s), close: () => this.remove(s) });
      this.render();
    }
  }

  /** Open what the new-terminal dialog picked. */
  openChoice(choice: NewTerminal): Promise<void> {
    const id = choice.kind === 'serial' ? `serial:${choice.serial.port}` : `${choice.kind}:${choice.shell}`;
    const host: Host = {
      id,
      kind: choice.kind,
      name: choice.name,
      host: choice.kind === 'serial' ? choice.serial.port : 'localhost',
      port: 0,
      username: '',
      auth: 'password',
      shell: choice.kind === 'serial' ? undefined : choice.shell,
      serial: choice.kind === 'serial' ? choice.serial : undefined,
    };
    // Several shells of one kind are normal, so each gets its own tab.
    return this.openLocal({ ...host, id: `${id}#${Date.now().toString(36)}` });
  }

  /** Type `text` into every open tab. Returns how many received it. */
  sendAll(text: string): number {
    let n = 0;
    const bytes = toBytes(text);
    for (const s of this.list) {
      if (s.state === 'open' && s.id !== null) {
        void this.api.write(s.id, bytes);
        n++;
      }
    }
    if (n) this.touchActivity();
    return n;
  }

  /** Redraw the tab strip (a schedule was added or finished). */
  refreshTabs(): void {
    this.render();
  }

  private render(): void {
    this.tabs.hidden = this.list.length < 1;
    this.tabs.replaceChildren(
      ...this.list.map((s) =>
        h(
          'div',
          { class: 'tab', role: 'tab', 'aria-selected': String(s === this.active), 'data-state': s.state },
          h('button', { type: 'button', class: 'tab-main', onclick: () => this.activate(s) }, h('i', { class: 'dot' }), icon(s.host.kind === 'serial' ? 'serial' : s.host.kind === 'local' ? 'local' : s.host.kind === 'wsl' ? 'server' : 'terminal', 13), h('span', { text: s.host.name }), this.hasSchedules(s) ? h('span', { class: 'tab-sched', title: 'Has scheduled commands' }, icon('history', 12)) : null),
          h('button', { type: 'button', class: 'tab-x', 'aria-label': `Close ${s.host.name}`, onclick: () => void this.requestRemove(s) }, icon('close', 13)),
        ),
      ),
      h('button', { type: 'button', class: 'tab-new', title: 'New terminal (Ctrl+Shift+L)', 'aria-label': 'New terminal', onclick: () => this.onNew() }, icon('plus', 15)),
    );
    document.body.classList.toggle('has-session', this.list.length > 0);
    document.body.classList.toggle('busy', this.active?.state === 'connecting');
    this.changed();
  }
}
