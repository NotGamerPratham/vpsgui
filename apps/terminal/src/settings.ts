import { asConnectError, type Api } from './api';
import { confirmDialog } from './dialogs';
import { h, icon, toast } from './dom';
import { FONT_PRESETS, resolveFontStack } from './logic';
import { THEMES, themeById } from './themes';
import {
  DEFAULT_SETTINGS,
  type BellMode,
  type CursorStyle,
  type KnownHostEntry,
  type Settings,
} from './types';

/** Apply typography and accessibility preferences to the document root. */
export function applyGlobalAccessibility(settings: Settings): void {
  const root = document.documentElement;
  root.style.setProperty('--mono', resolveFontStack(settings.fontFamily));
  root.style.fontSize = `${(14 * (settings.uiScale / 100)).toFixed(2)}px`;
  if (settings.highContrast) root.dataset.hc = '';
  else delete root.dataset.hc;
  if (settings.reduceMotion) root.dataset.rm = '';
  else delete root.dataset.rm;
}

interface SettingsDeps {
  api: Api;
  getSettings: () => Settings;
  onChange: (next: Settings) => Promise<void>;
  onBack: () => void;
}

/** Full-page Settings view covering fonts, terminal display, accessibility, themes, and SSH security. */
export class SettingsView {
  private readonly bodyEl: HTMLElement;
  private knownHosts: KnownHostEntry[] = [];

  constructor(private readonly root: HTMLElement, private readonly d: SettingsDeps) {
    const backBtn = h(
      'button',
      {
        type: 'button',
        class: 'iconbtn',
        'aria-label': 'Back',
        title: 'Back',
        onclick: () => this.d.onBack(),
      },
      icon('home', 18),
    );

    const resetBtn = h(
      'button',
      {
        type: 'button',
        class: 'sftp-barbtn',
        onclick: async () => {
          if (await confirmDialog('Reset all settings?', 'Fonts, accessibility toggles, and security options will return to defaults. Your hosts and SSH keys are kept.', 'Reset')) {
            await this.d.onChange({ ...DEFAULT_SETTINGS });
            this.render();
            toast('Settings restored to defaults.');
          }
        },
      },
      icon('refresh', 14),
      h('span', { text: 'Reset defaults' }),
    );

    const header = h(
      'header',
      { class: 'settings-bar' },
      h(
        'div',
        { class: 'sftp-bar-left' },
        backBtn,
        h('span', { class: 'sftp-title' }, icon('settings', 16), h('span', { text: 'Settings' })),
      ),
      h('div', { class: 'sftp-bar-right' }, resetBtn),
    );

    this.bodyEl = h('div', { class: 'settings-scroll' });
    this.root.append(header, this.bodyEl);
  }

  async open(): Promise<void> {
    try {
      this.knownHosts = await this.d.api.knownHosts();
    } catch {
      this.knownHosts = [];
    }
    this.render();
  }

  private async update(patch: Partial<Settings>): Promise<void> {
    const next: Settings = { ...this.d.getSettings(), ...patch };
    try {
      await this.d.onChange(next);
      this.render();
    } catch (e) {
      toast(asConnectError(e).message);
    }
  }

  render(): void {
    const s = this.d.getSettings();
    const activeTheme = themeById(s.theme);

    // ---- 1. Fonts & Terminal Display ----------------------------------------------------------
    const fontSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ fontFamily: fontSelect.value }),
      },
      ...FONT_PRESETS.map((f) => h('option', { value: f.id, text: f.label })),
    ) as HTMLSelectElement;
    fontSelect.value = FONT_PRESETS.some((f) => f.id === s.fontFamily) ? s.fontFamily : 'jetbrains';

    const sizeMinus = h(
      'button',
      {
        type: 'button',
        class: 'step-btn',
        disabled: s.fontSize <= 11,
        onclick: () => void this.update({ fontSize: Math.max(11, s.fontSize - 1) }),
        text: '-',
      },
    );
    const sizePlus = h(
      'button',
      {
        type: 'button',
        class: 'step-btn',
        disabled: s.fontSize >= 26,
        onclick: () => void this.update({ fontSize: Math.min(26, s.fontSize + 1) }),
        text: '+',
      },
    );
    const sizeRange = h('input', {
      type: 'range',
      min: '11',
      max: '26',
      step: '1',
      value: String(s.fontSize),
      class: 'range-input',
      onchange: () => void this.update({ fontSize: Number(sizeRange.value) }),
    }) as HTMLInputElement;

    const lineHeightSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ lineHeight: Number(lineHeightSelect.value) }),
      },
      h('option', { value: '1', text: '1.0 (Compact)' }),
      h('option', { value: '1.2', text: '1.2 (Default)' }),
      h('option', { value: '1.35', text: '1.35 (Comfortable)' }),
      h('option', { value: '1.5', text: '1.5 (Spacious)' }),
      h('option', { value: '1.7', text: '1.7 (Extra wide)' }),
    ) as HTMLSelectElement;
    lineHeightSelect.value = String(s.lineHeight);
    if (!lineHeightSelect.value) lineHeightSelect.value = '1.2';

    const letterSpacingSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ letterSpacing: Number(letterSpacingSelect.value) }),
      },
      h('option', { value: '0', text: '0 px (Normal)' }),
      h('option', { value: '0.5', text: '0.5 px' }),
      h('option', { value: '1', text: '1.0 px (Readable)' }),
      h('option', { value: '1.5', text: '1.5 px' }),
      h('option', { value: '2', text: '2.0 px (Wide)' }),
    ) as HTMLSelectElement;
    letterSpacingSelect.value = String(s.letterSpacing);
    if (!letterSpacingSelect.value) letterSpacingSelect.value = '0';

    const cursorSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ cursorStyle: cursorSelect.value as CursorStyle }),
      },
      h('option', { value: 'block', text: 'Block' }),
      h('option', { value: 'bar', text: 'Vertical bar' }),
      h('option', { value: 'underline', text: 'Underline' }),
    ) as HTMLSelectElement;
    cursorSelect.value = s.cursorStyle;

    const scrollbackSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ scrollback: Number(scrollbackSelect.value) }),
      },
      h('option', { value: '1000', text: '1,000 lines (Low memory)' }),
      h('option', { value: '5000', text: '5,000 lines (Default)' }),
      h('option', { value: '10000', text: '10,000 lines' }),
      h('option', { value: '25000', text: '25,000 lines (Deep history)' }),
    ) as HTMLSelectElement;
    scrollbackSelect.value = String(s.scrollback);
    if (!scrollbackSelect.value) scrollbackSelect.value = '5000';

    const cursorGlyph =
      s.cursorStyle === 'bar'
        ? 'border-left:2px solid var(--accent);padding-left:2px'
        : s.cursorStyle === 'underline'
          ? 'border-bottom:2px solid var(--accent)'
          : `background:${activeTheme.chrome.accent};color:${activeTheme.chrome.bg};padding:0 3px`;

    const fontPreview = h(
      'div',
      {
        class: 'font-preview',
        style: `background:${activeTheme.chrome.bg};color:${activeTheme.chrome.fg};font-family:${resolveFontStack(s.fontFamily)};font-size:${s.fontSize}px;line-height:${s.lineHeight};letter-spacing:${s.letterSpacing}px`,
      },
      h(
        'div',
        {},
        h('span', { style: `color:${activeTheme.chrome.accent}`, text: 'root@prod-vps' }),
        h('span', { text: ':~# ssh -p 22 deploy@10.0.0.12 ' }),
        h('span', { style: cursorGlyph, text: ' ' }),
      ),
      h(
        'div',
        { style: `color:${activeTheme.chrome.muted}` },
        'Distinguish glyphs: 0O 1lI {} [] () != === -> :: SHA256:9f86d08',
      ),
    );

    const fontCard = this.section(
      'Fonts & Terminal Display',
      'Customize monospace font family, size, spacing, and cursor appearance across all SSH tabs and code views.',
      [
        fontPreview,
        this.rowControl('Font family', 'Applied to the SSH terminal, key fingerprints, and file paths.', fontSelect),
        this.rowControl(
          'Terminal font size',
          `Currently ${s.fontSize} px`,
          h('div', { class: 'stepper-wrap' }, sizeMinus, sizeRange, sizePlus, h('span', { class: 'mono step-val', text: `${s.fontSize}px` })),
        ),
        this.rowControl('Line height', 'Vertical breathing room between terminal rows.', lineHeightSelect),
        this.rowControl('Letter spacing', 'Extra horizontal space between monospace characters.', letterSpacingSelect),
        this.rowControl('Cursor shape', 'Shape of the active terminal prompt cursor.', cursorSelect),
        this.toggleRow('Blinking cursor', 'Blink the terminal cursor when motion is enabled.', s.cursorBlink, (v) => void this.update({ cursorBlink: v })),
        this.rowControl('Scrollback buffer', 'Maximum lines kept in memory per open SSH session.', scrollbackSelect),
      ],
    );

    // ---- 2. Accessibility ---------------------------------------------------------------------
    const scaleSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ uiScale: Number(scaleSelect.value) }),
      },
      h('option', { value: '90', text: '90% (Compact)' }),
      h('option', { value: '100', text: '100% (Default)' }),
      h('option', { value: '110', text: '110% (Large)' }),
      h('option', { value: '120', text: '120% (Extra Large)' }),
      h('option', { value: '130', text: '130% (Maximum)' }),
    ) as HTMLSelectElement;
    scaleSelect.value = String(s.uiScale);
    if (!scaleSelect.value) scaleSelect.value = '100';

    const contrastSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ minimumContrast: Number(contrastSelect.value) }),
      },
      h('option', { value: '1', text: 'Theme colours as-is (1:1)' }),
      h('option', { value: '4.5', text: 'WCAG AA legible (4.5:1)' }),
      h('option', { value: '7', text: 'WCAG AAA high contrast (7:1)' }),
    ) as HTMLSelectElement;
    contrastSelect.value = String(s.minimumContrast);
    if (!contrastSelect.value) contrastSelect.value = '1';

    const bellSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ bellMode: bellSelect.value as BellMode }),
      },
      h('option', { value: 'visual', text: 'Visual border flash (Deaf / quiet friendly)' }),
      h('option', { value: 'none', text: 'Muted (Off)' }),
    ) as HTMLSelectElement;
    bellSelect.value = s.bellMode;

    const rightClickSelect = h(
      'select',
      { class: 'select', onchange: (e: Event) => void this.update({ rightClick: (e.target as HTMLSelectElement).value as Settings['rightClick'] }) },
      h('option', { value: 'paste', text: 'Copy / paste' }),
      h('option', { value: 'menu', text: 'Open the menu' }),
    ) as HTMLSelectElement;
    rightClickSelect.value = s.rightClick;

    const a11yCard = this.section(
      'Accessibility',
      'Screen reader support, contrast enforcement, motion reduction, and interface scaling.',
      [
        this.rowControl('Interface zoom', 'Scales panels, buttons, dialogs, and SFTP file lists.', scaleSelect),
        this.rowControl('Minimum terminal contrast', 'Automatically brightens dim ANSI colours to meet WCAG contrast targets.', contrastSelect),
        this.toggleRow('High contrast chrome', 'Stronger borders, brighter secondary labels, and thicker focus outlines.', s.highContrast, (v) => void this.update({ highContrast: v })),
        this.toggleRow('Reduce motion', 'Disable UI transitions, sweep animations, and cursor blinking.', s.reduceMotion, (v) => void this.update({ reduceMotion: v })),
        this.toggleRow('Screen reader mode', 'Expose terminal output buffer to NVDA, VoiceOver, and TalkBack.', s.screenReaderMode, (v) => void this.update({ screenReaderMode: v })),
        this.rowControl('Terminal bell alert', 'Visual indicator when a terminal program emits BEL (\\a).', bellSelect),
        this.rowControl('Right-click', 'Paste: copies a selection, or pastes when nothing is selected. Shift+right-click always opens the menu.', rightClickSelect),
        this.toggleRow('Copy on select', 'Automatically copy highlighted terminal text to the clipboard.', s.copyOnSelect, (v) => void this.update({ copyOnSelect: v })),
      ],
    );

    // ---- 3. Themes ----------------------------------------------------------------------------
    const themeGrid = h(
      'div',
      { class: 'settings-themes' },
      ...THEMES.map((t) =>
        h(
          'button',
          {
            type: 'button',
            class: 'theme-tile',
            'aria-pressed': String(t.id === s.theme),
            onclick: () => void this.update({ theme: t.id }),
          },
          h(
            'span',
            { class: 'swatch', style: `background:${t.chrome.bg};color:${t.chrome.accent}` },
            h('i', { style: `background:${t.chrome.fg}` }),
            h('i', { style: `background:${t.chrome.accent}` }),
          ),
          h('span', { text: t.name }),
        ),
      ),
    );
    const themeCard = this.section('Color Theme', 'Every built-in palette meets WCAG AA foreground contrast.', [themeGrid]);

    // ---- 4. Security, Command Guard & Trusted Host Keys ---------------------------------------
    const idleSelect = h(
      'select',
      {
        class: 'select',
        onchange: () => void this.update({ idleTimeoutMins: Number(idleSelect.value) }),
      },
      h('option', { value: '0', text: 'Never disconnect idle sessions' }),
      h('option', { value: '15', text: 'After 15 minutes idle' }),
      h('option', { value: '30', text: 'After 30 minutes idle' }),
      h('option', { value: '60', text: 'After 60 minutes idle' }),
      h('option', { value: '120', text: 'After 2 hours idle' }),
    ) as HTMLSelectElement;
    idleSelect.value = String(s.idleTimeoutMins);
    if (!idleSelect.value) idleSelect.value = '0';

    const knownList =
      this.knownHosts.length === 0
        ? h('p', { class: 'note', text: 'No trusted server host keys pinned yet. Fingerprints appear here once you verify your first SSH server.' })
        : h(
            'div',
            { class: 'known-list' },
            ...this.knownHosts.map((kh) =>
              h(
                'div',
                { class: 'known-row' },
                h(
                  'div',
                  { class: 'known-meta' },
                  h('span', { class: 'mono known-host', text: `${kh.host}:${kh.port} (${kh.keyType})` }),
                  h('span', { class: 'mono sub', text: kh.fingerprint }),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'ghost',
                    onclick: async () => {
                      if (await confirmDialog(`Revoke ${kh.host}:${kh.port}?`, 'You will be asked to verify its SHA-256 fingerprint again on the next connection.', 'Revoke')) {
                        await this.d.api.forgetHostKey(kh.host, kh.port);
                        this.knownHosts = await this.d.api.knownHosts();
                        this.render();
                        toast(`Revoked host key for ${kh.host}:${kh.port}.`);
                      }
                    },
                  },
                  'Revoke',
                ),
              ),
            ),
          );

    const secCard = this.section(
      'Security & Command Safety',
      'Protect production VPS servers against accidental destructive commands, unattended sessions, and host-key spoofing.',
      [
        this.toggleRow(
          'Dangerous Command Guard',
          'Show a warning confirmation dialog before executing destructive commands such as rm -rf /, mkfs, dd raw disk writes, fork bombs, or SSH lockouts.',
          s.commandGuard,
          (v) => void this.update({ commandGuard: v }),
        ),
        this.rowControl('Idle session auto-disconnect', 'Automatically close open SSH connections when your machine is left unattended.', idleSelect),
        h('div', { class: 'subblock' }, h('h4', { class: 'subhead', text: 'Pinned SSH Server Host Keys (known_hosts)' }), knownList),
      ],
    );

    this.bodyEl.replaceChildren(
      h('div', { class: 'settings-container' }, fontCard, a11yCard, themeCard, secCard),
    );
  }

  private section(title: string, subtitle: string, children: HTMLElement[]): HTMLElement {
    return h(
      'section',
      { class: 'settings-card' },
      h('div', { class: 'settings-card-head' }, h('h2', { text: title }), h('p', { text: subtitle })),
      h('div', { class: 'settings-card-body' }, ...children),
    );
  }

  private rowControl(label: string, desc: string, control: HTMLElement): HTMLElement {
    return h(
      'div',
      { class: 'setting-row' },
      h('div', { class: 'setting-text' }, h('span', { class: 'setting-label', text: label }), h('span', { class: 'setting-desc', text: desc })),
      h('div', { class: 'setting-ctrl' }, control),
    );
  }

  private toggleRow(label: string, desc: string, checked: boolean, onToggle: (next: boolean) => void): HTMLElement {
    const btn = h(
      'button',
      {
        type: 'button',
        role: 'switch',
        'aria-checked': String(checked),
        class: checked ? 'switch on' : 'switch',
        onclick: () => onToggle(!checked),
      },
      h('i', { class: 'switch-knob' }),
    );
    return this.rowControl(label, desc, btn);
  }
}
