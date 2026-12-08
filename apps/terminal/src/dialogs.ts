import { asConnectError, type Api } from './api';
import { copyText, h, icon, toast, $ } from './dom';
import {
  authorizedKeysCommand,
  envToText,
  formatBytes,
  jumpCandidates,
  parseEnvText,
  hostLabel,
  isSupportedKeyFilename,
  keyShortType,
  timeAgo,
  type DangerWarning,
} from './logic';
import type {
  AuthKind,
  Host,
  HostKeyPrompt,
  KeyAlgorithm,
  KeyEntry,
  SessionSecurityInfo,
  Snippet,
  TunnelInfo,
  ForwardKind,
  LocalShell,
  SerialPortInfo,
  SerialSettings,
} from './types';

let closeCurrent: (() => void) | null = null;

/** Show `content` in the modal layer. Returns a function that closes it. Esc and a click outside close it too. */
function open(content: HTMLElement, onDismiss: () => void, wide = false): () => void {
  closeCurrent?.();
  const layer = $('#modal');
  const card = h('div', { class: wide ? 'card card-wide' : 'card', role: 'dialog', 'aria-modal': 'true' }, content);
  layer.replaceChildren(card);
  layer.hidden = false;
  requestAnimationFrame(() => layer.classList.add('in'));

  const close = () => {
    layer.classList.remove('in');
    const finish = () => {
      layer.hidden = true;
      layer.replaceChildren();
    };
    // Wait for the fade-out, but never hang on it (reduced motion has no transition to end).
    card.addEventListener('transitionend', finish, { once: true });
    setTimeout(finish, 220);
    document.removeEventListener('keydown', onKey);
    layer.removeEventListener('pointerdown', onOutside);
    closeCurrent = null;
  };
  const dismiss = () => {
    close();
    onDismiss();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') dismiss();
  };
  const onOutside = (e: PointerEvent) => {
    if (e.target === layer) dismiss();
  };
  document.addEventListener('keydown', onKey);
  layer.addEventListener('pointerdown', onOutside);
  closeCurrent = close;
  queueMicrotask(() => card.querySelector<HTMLElement>('input:not([type=radio]), textarea, select, button.primary')?.focus());
  return close;
}

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'label', text: label }), control, hint ? h('span', { class: 'hint', text: hint }) : null);
}

function actions(cancelText: string, primary: HTMLButtonElement, onCancel: () => void): HTMLElement {
  return h('div', { class: 'actions' }, h('button', { type: 'button', class: 'ghost', onclick: onCancel, text: cancelText }), primary);
}

function formCard(title: string, body: HTMLElement[], buttons: HTMLElement, onSubmit: () => void, error?: string): HTMLElement {
  const form = h(
    'form',
    {
      class: 'form',
      novalidate: true,
      onsubmit: (e: Event) => {
        e.preventDefault();
        onSubmit();
      },
    },
    h('h2', { text: title }),
    error ? h('p', { class: 'error', role: 'alert', text: error }) : null,
    ...body,
    buttons,
  );
  return form;
}

const input = (props: Record<string, unknown>) => h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', ...props });

export type PickedKeyFile =
  | { mode: 'path'; path: string; suggestedName: string }
  | { mode: 'pem'; pem: string; suggestedName: string };

function stemName(rawPath: string): string {
  const leaf = rawPath.trim().split(/[\\/]/).pop() ?? 'SSH Key';
  const dot = leaf.lastIndexOf('.');
  return dot > 0 ? leaf.slice(0, dot) : leaf;
}

/**
 * Open the native OS file explorer (Windows Explorer on Windows, Finder on macOS, Zenity/KDialog on Linux)
 * filtered strictly to supported SSH private key extensions (.pem, .key, .ppk, .openssh, .pk8, id_*).
 * Falls back to a filtered `<input type="file">` on mobile / dev browser preview.
 */
export async function browseSupportedKeyFile(api: Api): Promise<PickedKeyFile | null> {
  try {
    const chosen = await api.pickKeyFile();
    if (!chosen) return null;
    const check = isSupportedKeyFilename(chosen);
    if (!check.ok) {
      toast(check.reason ?? 'Unsupported key file extension.');
      return null;
    }
    return { mode: 'path', path: chosen, suggestedName: stemName(chosen) };
  } catch (e) {
    const msg = asConnectError(e).message;
    if (!msg.includes('MOBILE_PICKER')) {
      toast(msg);
      return null;
    }
    return new Promise((resolve) => {
      const picker = h('input', {
        type: 'file',
        accept: '.pem,.key,.ppk,.openssh,.pk8',
        hidden: true,
      }) as HTMLInputElement;
      document.body.append(picker);
      let settled = false;
      const done = (val: PickedKeyFile | null) => {
        if (settled) return;
        settled = true;
        picker.remove();
        resolve(val);
      };
      picker.addEventListener('change', () => {
        const f = picker.files?.[0];
        if (!f) return done(null);
        const check = isSupportedKeyFilename(f.name);
        if (!check.ok) {
          toast(check.reason ?? 'Unsupported file extension.');
          return done(null);
        }
        void f.text().then(
          (pem) => done({ mode: 'pem', pem, suggestedName: stemName(f.name) }),
          () => {
            toast('Could not read selected key file.');
            done(null);
          },
        );
      });
      picker.addEventListener('cancel', () => done(null));
      picker.click();
    });
  }
}

// ---- host ------------------------------------------------------------------------------------

export function hostDialog(
  existing?: Host,
  keys: KeyEntry[] = [],
  api?: Api,
  others: { hosts: Host[]; snippets: Snippet[] } = { hosts: [], snippets: [] },
): Promise<Partial<Host> | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: Partial<Host> | null) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };
    const name = input({ value: existing?.name ?? '', placeholder: 'web-1' }) as HTMLInputElement;
    const address = input({ value: existing?.host ?? '', placeholder: '203.0.113.7 or server.example.com', inputmode: 'url' }) as HTMLInputElement;
    const port = input({ value: String(existing?.port ?? 22), inputmode: 'numeric', pattern: '[0-9]*' }) as HTMLInputElement;
    const user = input({ value: existing?.username ?? 'root', placeholder: 'root' }) as HTMLInputElement;
    const keyPath = input({ value: existing?.keyPath ?? '', placeholder: '~/.ssh/id_ed25519' }) as HTMLInputElement;
    let auth: AuthKind = existing?.auth ?? 'password';

    const matchedKey = existing?.keyPath ? keys.find((k) => k.path === existing.keyPath) : undefined;
    const keySelect = h(
      'select',
      {
        class: 'select',
        onchange: () => {
          const val = keySelect.value;
          if (val === '__custom__') {
            keyPath.focus();
          } else if (val === '__paste__') {
            keyPath.value = '';
          } else {
            keyPath.value = val;
          }
          sync();
        },
      },
      h('option', { value: '__custom__', text: keys.length ? 'Custom key path...' : 'No Keychain keys yet (enter path below)' }),
      ...keys.map((k) =>
        h('option', {
          value: k.path,
          text: `${k.name} (${keyShortType(k.keyType)}${k.encrypted ? ', locked' : ''})`,
        }),
      ),
      h('option', { value: '__paste__', text: 'Paste key when connecting' }),
    ) as HTMLSelectElement;
    if (matchedKey) keySelect.value = matchedKey.path;
    else if (existing && existing.auth === 'key' && !existing.keyPath) keySelect.value = '__paste__';
    else keySelect.value = '__custom__';

    const browseBtn = api
      ? h(
          'button',
          {
            type: 'button',
            class: 'copybtn',
            onclick: async () => {
              const picked = await browseSupportedKeyFile(api);
              if (!picked) return;
              if (picked.mode === 'path') {
                keySelect.value = '__custom__';
                keyPath.value = picked.path;
                sync();
              } else {
                toast('Import the key in Keychain first on mobile.');
              }
            },
          },
          icon('folderOpen', 14),
          'Browse...',
        )
      : null;

    const keychainField = field('Keychain key', keySelect, 'Pick a saved key from Keychain, or choose a file below.');
    const keyInputWrap = browseBtn ? h('div', { class: 'input-with-btn' }, keyPath, browseBtn) : keyPath;
    const keyField = field(
      'Private key file',
      keyInputWrap,
      'Supported: .pem, .key, .ppk, .openssh, .pk8, id_ed25519, id_rsa. Leave empty to paste on connect.',
    );
    const radio = (value: AuthKind, label: string) =>
      h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'auth', value, checked: auth === value, onchange: () => { auth = value; sync(); } }), h('span', { text: label }));
    // ---- more options (the same set Termius-style clients offer, where this app can honour them) ----
    const certPath = input({ value: existing?.certPath ?? '', placeholder: '~/.ssh/id_ed25519-cert.pub' }) as HTMLInputElement;
    const certField = field('Certificate (optional)', certPath, 'An OpenSSH user certificate signed for the key above.');
    const agentFwd = h('input', { type: 'checkbox', checked: !!existing?.agentForwarding }) as HTMLInputElement;
    const utf8 = h('input', { type: 'checkbox', checked: !!existing?.utf8 }) as HTMLInputElement;
    const startup = h(
      'select',
      { class: 'select' },
      h('option', { value: '', text: others.snippets.length ? 'None' : 'None (save a snippet first)' }),
      ...others.snippets.map((s) => h('option', { value: s.id, text: s.name })),
    ) as HTMLSelectElement;
    startup.value = existing?.startupSnippetId ?? '';
    const jumpChoices = jumpCandidates(others.hosts, existing?.id).filter((x) => x.id !== existing?.id);
    const jump = h(
      'select',
      { class: 'select' },
      h('option', { value: '', text: 'Direct (no jump host)' }),
      ...jumpChoices.map((x) => h('option', { value: x.id, text: `${x.name} (${x.username}@${x.host})${x.auth === 'key' && x.keyPath ? '' : ' - needs a saved key'}` })),
    ) as HTMLSelectElement;
    jump.value = existing?.jumpHostId ?? '';
    const proxyKind = h('select', { class: 'select' }, h('option', { value: '', text: 'No proxy' }), h('option', { value: 'socks5', text: 'SOCKS5' }), h('option', { value: 'http', text: 'HTTP CONNECT' })) as HTMLSelectElement;
    proxyKind.value = existing?.proxy?.kind ?? '';
    const proxyHost = input({ value: existing?.proxy?.host ?? '', placeholder: '127.0.0.1' }) as HTMLInputElement;
    const proxyPort = input({ value: existing?.proxy ? String(existing.proxy.port) : '1080', inputmode: 'numeric' }) as HTMLInputElement;
    const proxyRow = h('div', { class: 'row' }, field('Proxy address', proxyHost), field('Port', proxyPort));
    const envText = h('textarea', { rows: '3', spellcheck: 'false', class: 'mono', placeholder: 'TZ=UTC\nEDITOR=vim' }) as HTMLTextAreaElement;
    envText.value = envToText(existing?.env);
    const check = (box: HTMLInputElement, label: string, hint: string) =>
      h('label', { class: 'check' }, box, h('span', {}, h('span', { text: label }), h('span', { class: 'hint', text: hint })));
    const hasMore =
      !!existing &&
      !!(existing.certPath || existing.agentForwarding || existing.startupSnippetId || existing.jumpHostId || existing.proxy || existing.env?.length || existing.utf8);
    const more = h(
      'details',
      { class: 'more', open: hasMore },
      h('summary', { text: 'More options' }),
      certField,
      field('Jump host', jump, 'Reach this server through another saved host (ssh -J). The jump host signs in with its saved key.'),
      field('Proxy', proxyKind, 'For the first hop. Proxies that need a password are not supported.'),
      proxyRow,
      field('Startup snippet', startup, 'Typed into the shell as soon as it opens.'),
      field('Environment variables', envText, 'NAME=value, one per line. The server keeps only the names its AcceptEnv setting allows.'),
      check(agentFwd, 'Agent forwarding', "Lets this server use your computer's SSH agent, for git or a further ssh. Only turn it on for servers you trust: anyone with root there can use your keys while you are connected."),
      check(utf8, 'UTF-8', 'Ask the server for a UTF-8 locale (LANG and LC_CTYPE=C.UTF-8), unless set above.'),
    );

    const sync = () => {
      const isKey = auth === 'key';
      keychainField.hidden = !isKey || keys.length === 0;
      keyField.hidden = !isKey || (keys.length > 0 && keySelect.value === '__paste__');
      certField.hidden = !isKey;
      proxyRow.hidden = proxyKind.value === '';
    };
    proxyKind.addEventListener('change', () => sync());
    const error = h('p', { class: 'error', role: 'alert', hidden: true });

    const save = h('button', { type: 'submit', class: 'primary', text: existing ? 'Save' : 'Add host' });
    const form = formCard(
      existing ? 'Edit host' : 'New host',
      [
        error,
        field('Name', name, 'Optional.'),
        h('div', { class: 'row' }, field('Address', address), field('Port', port)),
        field('User', user),
        h('div', { class: 'field' }, h('span', { class: 'label', text: 'Sign in with' }), h('div', { class: 'choices' }, radio('password', 'Password'), radio('key', 'Private key'))),
        keychainField,
        keyField,
        h('p', { class: 'note', text: 'Passwords are asked for when you connect and are never stored.' }),
        more,
      ],
      actions('Cancel', save, () => finish(null)),
      () => {
        const p = Number(port.value);
        if (!address.value.trim()) return show('Enter the server address.');
        if (!Number.isInteger(p) || p < 1 || p > 65535) return show('Port must be a number from 1 to 65535.');
        if (!user.value.trim()) return show('Enter the user name.');
        const env = parseEnvText(envText.value);
        if (env.error) {
          more.open = true;
          return show(`Environment variables: ${env.error}`);
        }
        let proxy: Host['proxy'] = null;
        if (proxyKind.value) {
          const pp = Number(proxyPort.value);
          if (!proxyHost.value.trim()) {
            more.open = true;
            return show("Enter the proxy's address.");
          }
          if (!Number.isInteger(pp) || pp < 1 || pp > 65535) {
            more.open = true;
            return show('The proxy port must be a number from 1 to 65535.');
          }
          proxy = { kind: proxyKind.value as 'socks5' | 'http', host: proxyHost.value.trim(), port: pp };
        }
        finish({
          certPath: auth === 'key' ? certPath.value.trim() || null : null,
          agentForwarding: agentFwd.checked,
          utf8: utf8.checked,
          startupSnippetId: startup.value || null,
          jumpHostId: jump.value || null,
          proxy,
          env: env.vars,
          ...(existing ? { id: existing.id } : {}),
          name: name.value,
          host: address.value,
          port: p,
          username: user.value,
          auth,
          keyPath: auth === 'key' ? keyPath.value.trim() || null : null,
        });
      },
    );
    const show = (m: string) => {
      error.textContent = m;
      error.hidden = false;
    };
    sync();
    const close = open(form, () => finish(null));
  });
}

// ---- keychain dialogs ------------------------------------------------------------------------

export interface GenerateKeyInput {
  name: string;
  algorithm: KeyAlgorithm;
  comment: string;
  passphrase?: string;
}

export function generateKeyDialog(): Promise<GenerateKeyInput | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: GenerateKeyInput | null) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };

    const name = input({ placeholder: 'prod-server-key' }) as HTMLInputElement;
    const algSelect = h(
      'select',
      { class: 'select' },
      h('option', { value: 'ed25519', text: 'Ed25519 (recommended, fast)' }),
      h('option', { value: 'ecdsa-p256', text: 'ECDSA P-256' }),
      h('option', { value: 'ecdsa-p384', text: 'ECDSA P-384' }),
      h('option', { value: 'rsa', text: 'RSA 3072-bit (legacy compatible)' }),
    ) as HTMLSelectElement;
    const comment = input({ placeholder: 'vpsgui-terminal' }) as HTMLInputElement;
    const passphrase = input({ type: 'password', placeholder: 'Optional passphrase' }) as HTMLInputElement;
    const confirm = input({ type: 'password', placeholder: 'Confirm passphrase' }) as HTMLInputElement;
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const show = (m: string) => {
      error.textContent = m;
      error.hidden = false;
    };

    const btn = h('button', { type: 'submit', class: 'primary' }, icon('generate', 14), 'Generate key');
    const form = formCard(
      'Generate SSH keypair',
      [
        error,
        field('Key name', name, 'Shown in your Keychain and Host picker.'),
        field('Algorithm', algSelect),
        field('Comment', comment, 'Appended to the OpenSSH public key line. Optional.'),
        field('Passphrase', passphrase, 'Encrypts the private key on disk. Leave blank for passwordless key.'),
        field('Confirm passphrase', confirm),
      ],
      actions('Cancel', btn, () => finish(null)),
      () => {
        if (!name.value.trim()) return show('Give the key a name.');
        if (passphrase.value && passphrase.value !== confirm.value) return show('Passphrases do not match.');
        finish({
          name: name.value.trim(),
          algorithm: algSelect.value as KeyAlgorithm,
          comment: comment.value.trim(),
          passphrase: passphrase.value || undefined,
        });
      },
    );
    const close = open(form, () => finish(null));
  });
}

export type AddKeyInput =
  | { mode: 'path'; name: string; path: string; passphrase?: string }
  | { mode: 'pem'; name: string; pem: string; passphrase?: string };

export function addKeyDialog(api?: Api, initialPicked?: PickedKeyFile): Promise<AddKeyInput | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: AddKeyInput | null) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };

    let mode: 'path' | 'pem' = initialPicked?.mode ?? 'path';
    const name = input({
      value: initialPicked?.suggestedName ?? '',
      placeholder: 'My workstation key',
    }) as HTMLInputElement;
    const pathInput = input({
      value: initialPicked?.mode === 'path' ? initialPicked.path : '',
      placeholder: '~/.ssh/id_ed25519 or C:\\Users\\you\\.ssh\\server.pem',
    }) as HTMLInputElement;
    const pemInput = h('textarea', {
      rows: 6,
      placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----\n...\n-----END OPENSSH PRIVATE KEY-----',
      spellcheck: 'false',
      autocapitalize: 'off',
    }) as HTMLTextAreaElement;
    if (initialPicked?.mode === 'pem') pemInput.value = initialPicked.pem;
    const passphrase = input({ type: 'password', placeholder: 'Only needed for encrypted .ppk / legacy PEM keys' }) as HTMLInputElement;
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const show = (m: string) => {
      error.textContent = m;
      error.hidden = false;
    };

    const pickBtn = api
      ? h(
          'button',
          {
            type: 'button',
            class: 'copybtn',
            onclick: async () => {
              const picked = await browseSupportedKeyFile(api);
              if (!picked) return;
              error.hidden = true;
              if (!name.value.trim()) name.value = picked.suggestedName;
              if (picked.mode === 'path') {
                mode = 'path';
                pathInput.value = picked.path;
              } else {
                mode = 'pem';
                pemInput.value = picked.pem;
              }
              sync();
            },
          },
          icon('folderOpen', 14),
          'Add from File...',
        )
      : null;

    const pathRow = pickBtn ? h('div', { class: 'input-with-btn' }, pathInput, pickBtn) : pathInput;
    const pathField = field(
      'Private key file',
      pathRow,
      'Allowed extensions: .pem, .key, .ppk, .openssh, .pk8 (and id_ed25519 / id_ecdsa / id_rsa). File stays in place.',
    );
    const pemField = field('Private key PEM', pemInput, 'Saved with 0600 permissions inside the app keys directory.');

    const radio = (val: 'path' | 'pem', label: string) =>
      h(
        'label',
        { class: 'choice' },
        h('input', {
          type: 'radio',
          name: 'keymode',
          value: val,
          checked: mode === val,
          onchange: () => {
            mode = val;
            sync();
          },
        }),
        h('span', { text: label }),
      );
    const modeGroup = h('div', { class: 'choices' }, radio('path', 'From file'), radio('pem', 'Paste private key'));
    const sync = () => {
      pathField.hidden = mode !== 'path';
      pemField.hidden = mode !== 'pem';
      for (const r of modeGroup.querySelectorAll<HTMLInputElement>('input[type=radio]')) {
        r.checked = r.value === mode;
      }
    };

    const btn = h('button', { type: 'submit', class: 'primary', text: 'Add to Keychain' });
    const form = formCard(
      'Add SSH key',
      [
        error,
        field('Name', name, 'Optional.'),
        h('div', { class: 'field' }, h('span', { class: 'label', text: 'Source' }), modeGroup),
        pathField,
        pemField,
        field('Passphrase (optional)', passphrase),
      ],
      actions('Cancel', btn, () => finish(null)),
      () => {
        if (mode === 'path') {
          const raw = pathInput.value.trim();
          if (!raw) return show('Select a private key file or enter its path.');
          const extCheck = isSupportedKeyFilename(raw);
          if (!extCheck.ok) return show(extCheck.reason ?? 'Unsupported file extension.');
          finish({ mode: 'path', name: name.value.trim(), path: raw, passphrase: passphrase.value || undefined });
        } else {
          if (!pemInput.value.trim()) return show('Paste the private key PEM.');
          finish({ mode: 'pem', name: name.value.trim(), pem: pemInput.value.trim(), passphrase: passphrase.value || undefined });
        }
      },
    );
    sync();
    const close = open(form, () => finish(null));
  });
}

export function keyDetailDialog(key: KeyEntry, freshlyGenerated = false): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      close();
      resolve();
    };

    const pubArea = h('textarea', { rows: 3, readonly: true, class: 'mono' }) as HTMLTextAreaElement;
    pubArea.value = key.publicKey;
    const cmdText = authorizedKeysCommand(key.publicKey);
    const cmdArea = h('textarea', { rows: 3, readonly: true, class: 'mono' }) as HTMLTextAreaElement;
    cmdArea.value = cmdText;

    const copyPub = h(
      'button',
      {
        type: 'button',
        class: 'copybtn',
        onclick: async () => {
          if (await copyText(key.publicKey)) toast('Public key copied.');
        },
      },
      icon('copy', 14),
      'Copy public key',
    );

    const copyCmd = h(
      'button',
      {
        type: 'button',
        class: 'copybtn',
        onclick: async () => {
          if (await copyText(cmdText)) toast('Install command copied.');
        },
      },
      icon('copy', 14),
      'Copy install command',
    );

    const doneBtn = h('button', { type: 'submit', class: 'primary', text: 'Done' });
    const form = formCard(
      freshlyGenerated ? `Key generated: ${key.name}` : key.name,
      [
        freshlyGenerated
          ? h('p', { class: 'note', text: 'Private key saved securely with 0600 permissions. Copy the public key below to your server.' })
          : null,
        h(
          'dl',
          { class: 'facts' },
          h('dt', { text: 'Type & Protection' }),
          h('dd', { class: 'mono', text: `${key.keyType}${key.encrypted ? ' · passphrase protected' : ' · no passphrase'}` }),
          h('dt', { text: 'SHA-256 Fingerprint', style: 'margin-top:8px' }),
          h('dd', { class: 'mono', text: key.fingerprint }),
          h('dt', { text: 'Private Key Path', style: 'margin-top:8px' }),
          h('dd', { class: 'mono', text: key.path }),
        ),
        field('Public key (OpenSSH)', pubArea),
        h('div', { class: 'inline-acts' }, copyPub),
        field('Authorize on a Linux server', cmdArea, 'Run this on the remote host to trust this key.'),
        h('div', { class: 'inline-acts' }, copyCmd),
      ].filter(Boolean) as HTMLElement[],
      h('div', { class: 'actions' }, doneBtn),
      finish,
    );
    const close = open(form, finish, true);
  });
}

// ---- sign in ---------------------------------------------------------------------------------

export interface Credentials {
  password?: string;
  keyPem?: string;
  passphrase?: string;
}

export function credentialsDialog(host: Host, error?: string): Promise<Credentials | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: Credentials | null) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };
    const password = input({ type: 'password', autocomplete: 'current-password', placeholder: 'Password' }) as HTMLInputElement;
    const pem = h('textarea', { rows: 5, placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----', spellcheck: 'false', autocapitalize: 'off' }) as HTMLTextAreaElement;
    const pass = input({ type: 'password', placeholder: 'Passphrase, if the key has one' }) as HTMLInputElement;

    const body: HTMLElement[] = [h('p', { class: 'target', text: hostLabel(host) })];
    if (host.auth === 'password') body.push(field('Password', password));
    else {
      if (!host.keyPath) body.push(field('Private key', pem, 'Pasted keys are used for this connection only.'));
      body.push(field('Passphrase', pass));
    }
    const go = h('button', { type: 'submit', class: 'primary' }, 'Connect', icon('enter', 14));
    const form = formCard(
      host.name,
      body,
      actions('Cancel', go, () => finish(null)),
      () => finish({ password: password.value || undefined, keyPem: pem.value || undefined, passphrase: pass.value || undefined }),
      error,
    );
    const close = open(form, () => finish(null));
  });
}

// ---- host key --------------------------------------------------------------------------------

export function hostKeyDialog(p: HostKeyPrompt): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };
    const trust = h('button', { type: 'submit', class: 'primary', text: 'Trust and connect' });
    const form = formCard(
      'First time connecting',
      [
        h('p', { class: 'target', text: `${p.host}:${p.port}` }),
        h('p', { text: 'Check that this fingerprint is your server before you continue. It is the only protection against someone sitting in the middle.' }),
        h('dl', { class: 'facts' }, h('dt', { text: p.keyType }), h('dd', { class: 'mono', text: p.fingerprint })),
        h('p', { class: 'note', text: 'On the server: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub' }),
      ],
      actions('Cancel', trust, () => finish(false)),
      () => finish(true),
    );
    const close = open(form, () => finish(false));
  });
}

/** A server whose key changed. The default is to stop; forgetting the old key is a deliberate act. */
export function changedKeyDialog(host: Host, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };
    const forget = h('button', { type: 'submit', class: 'danger', text: 'Forget the old key' });
    const form = formCard(
      'Server key changed',
      [h('p', { class: 'target', text: `${host.host}:${host.port}` }), h('p', { class: 'error', role: 'alert', text: message }), h('p', { class: 'note', text: 'Forgetting the old key lets you trust the new one on the next connection.' })],
      actions('Stop', forget, () => finish(false)),
      () => finish(true),
    );
    const close = open(form, () => finish(false));
  });
}

// ---- snippet ---------------------------------------------------------------------------------

export function snippetDialog(existing?: Snippet): Promise<Partial<Snippet> | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: Partial<Snippet> | null) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };
    const name = input({ value: existing?.name ?? '', placeholder: 'Update System' }) as HTMLInputElement;
    const command = h('textarea', { rows: 5, placeholder: 'apt update && apt upgrade -y', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }) as HTMLTextAreaElement;
    command.value = existing?.command ?? '';
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const save = h('button', { type: 'submit', class: 'primary', text: existing ? 'Save' : 'Add snippet' });
    const form = formCard(
      existing ? 'Edit snippet' : 'New snippet',
      [error, field('Name', name, 'Optional.'), field('Command', command)],
      actions('Cancel', save, () => finish(null)),
      () => {
        if (!command.value.trim()) {
          error.textContent = 'Enter the command.';
          error.hidden = false;
          return;
        }
        finish({ ...(existing ? { id: existing.id } : {}), name: name.value, command: command.value });
      },
    );
    const close = open(form, () => finish(null));
  });
}

// ---- generic text prompt (SFTP mkdir / rename) -----------------------------------------------

export function promptDialog(
  title: string,
  label: string,
  initial: string,
  confirmLabel: string,
  placeholder = '',
): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };
    const textInput = input({ value: initial, placeholder }) as HTMLInputElement;
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'primary', text: confirmLabel });
    const form = formCard(
      title,
      [error, field(label, textInput)],
      actions('Cancel', go, () => finish(null)),
      () => {
        const val = textInput.value.trim();
        if (!val) {
          error.textContent = 'Enter a value.';
          error.hidden = false;
          return;
        }
        finish(val);
      },
    );
    const close = open(form, () => finish(null));
  });
}

// ---- information ---------------------------------------------------------------------------

/** Show `content` with a title and a Close button. */
export function infoDialog(title: string, content: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      close();
      resolve();
    };
    const ok = h('button', { type: 'submit', class: 'primary', text: 'Close' });
    const form = formCard(title, [content], h('div', { class: 'actions' }, ok), finish);
    const close = open(form, finish);
  });
}

// ---- confirm & dangerous command guard -------------------------------------------------------

export function confirmDialog(title: string, text: string, confirmLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      close();
      resolve(value);
    };
    const yes = h('button', { type: 'submit', class: 'danger', text: confirmLabel });
    const form = formCard(title, [h('p', { text })], actions('Cancel', yes, () => finish(false)), () => finish(true));
    const close = open(form, () => finish(false));
  });
}

/**
 * Intercepts destructive shell commands (`rm -rf /`, `mkfs`, `dd of=/dev/sda`, fork bombs, etc.)
 * before they execute. Focuses "Cancel" by default so pressing Enter or Esc safely aborts.
 */
export function dangerousCommandDialog(warning: DangerWarning, hostName?: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (allow: boolean) => {
      if (done) return;
      done = true;
      close();
      resolve(allow);
    };

    const cancelBtn = h('button', {
      type: 'button',
      class: 'primary',
      onclick: () => finish(false),
      text: 'Cancel Command',
    }) as HTMLButtonElement;

    const runBtn = h('button', {
      type: 'button',
      class: 'danger',
      onclick: () => finish(true),
      text: 'Run Anyway',
    }) as HTMLButtonElement;

    const card = h(
      'div',
      { class: 'form danger-guard' },
      h(
        'div',
        { class: 'danger-head' },
        h('span', { class: 'danger-icon' }, icon('warning', 20)),
        h(
          'div',
          {},
          h('h2', { text: warning.title }),
          hostName ? h('p', { class: 'target', text: `Target server: ${hostName}` }) : null,
        ),
      ),
      h('p', { class: 'error', role: 'alert', text: warning.reason }),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'label', text: 'Intercepted command' }),
        h('pre', { class: 'danger-cmd mono', text: warning.command }),
      ),
      h(
        'p',
        {
          class: 'note',
          text: 'Cancelling prevents this command from executing on your server. You can configure Command Guard in Settings.',
        },
      ),
      h('div', { class: 'actions' }, runBtn, cancelBtn),
    );

    const close = open(card, () => finish(false), true);
    queueMicrotask(() => cancelBtn.focus());
  });
}

// ---- connection security & encrypted SSH port tunnels ----------------------------------------

export function securityAndTunnelsDialog(
  api: Api,
  host: Host,
  sec: SessionSecurityInfo | null,
): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      close();
      resolve();
    };

    const tunnelListEl = h('div', { class: 'tunnel-list' });
    const kindSel = h(
      'select',
      { 'aria-label': 'Forward type' },
      h('option', { value: 'local', text: 'Local (-L): a port here reaches a service on the server' }),
      h('option', { value: 'dynamic', text: 'Dynamic (-D): a SOCKS5 proxy here, out through the server' }),
      h('option', { value: 'remote', text: 'Remote (-R): a port on the server reaches a service here' }),
    ) as HTMLSelectElement;
    const localPortIn = input({ value: '15432', placeholder: 'Local port (e.g. 15432)', inputmode: 'numeric' }) as HTMLInputElement;
    const remoteHostIn = input({ value: '127.0.0.1', placeholder: '127.0.0.1' }) as HTMLInputElement;
    const remotePortIn = input({ value: '5432', placeholder: 'Remote port (e.g. 5432)', inputmode: 'numeric' }) as HTMLInputElement;
    const errEl = h('p', { class: 'error', role: 'alert', hidden: true });

    const refreshTunnels = async () => {
      const all: TunnelInfo[] = await api.tunnelList();
      const mine = all.filter((t) => t.hostId === host.id);
      if (mine.length === 0) {
        tunnelListEl.replaceChildren(
          h('p', { class: 'note', text: 'No active port tunnels for this host. Forward internal VPS services (PostgreSQL, Redis, Docker, web panels) securely to 127.0.0.1 without opening firewall ports.' }),
        );
        return;
      }
      tunnelListEl.replaceChildren(
        ...mine.map((t) =>
          h(
            'div',
            { class: 'tunnel-row' },
            h(
              'div',
              { class: 'tunnel-meta' },
              h('span', { class: 'mono', text: t.kind === 'dynamic' ? `127.0.0.1:${t.localPort} (SOCKS5 proxy)` : t.kind === 'remote' ? `server 127.0.0.1:${t.remotePort} -> ${t.remoteHost}:${t.localPort}` : `127.0.0.1:${t.localPort} -> ${t.remoteHost}:${t.remotePort}` }),
              h('span', { class: 'sub', text: `${t.activeConnections} active · ${formatBytes(t.totalBytes)} transferred` }),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'ghost',
                onclick: async () => {
                  await api.tunnelClose(t.id);
                  await refreshTunnels();
                },
              },
              'Stop',
            ),
          ),
        ),
      );
    };

    type Preset = { kind: ForwardKind; lp: number; host: string; rp: number };
    const presetKey = `vpsgui.forwards.${host.id}`;
    const loadPresets = (): Preset[] => {
      try {
        const v = JSON.parse(localStorage.getItem(presetKey) ?? '[]');
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    };
    const describe = (p: Preset) =>
      p.kind === 'dynamic'
        ? `SOCKS5 proxy on 127.0.0.1:${p.lp}`
        : p.kind === 'remote'
          ? `server ${p.rp || 'any port'} -> ${p.host}:${p.lp}`
          : `127.0.0.1:${p.lp} -> ${p.host}:${p.rp}`;

    const start = async (p: Preset) => {
      errEl.hidden = true;
      try {
        const opened = await api.tunnelOpen(host.id, p.lp, p.host, p.rp, p.kind);
        toast(
          p.kind === 'dynamic'
            ? `SOCKS5 proxy open on 127.0.0.1:${opened.localPort}`
            : p.kind === 'remote'
              ? `The server is listening on 127.0.0.1:${opened.remotePort}`
              : `Encrypted tunnel open on 127.0.0.1:${opened.localPort}`,
        );
        await refreshTunnels();
      } catch (e) {
        errEl.textContent = asConnectError(e).message;
        errEl.hidden = false;
      }
    };

    /** The form as a forward, or null (with the reason shown) when a port is not valid. */
    const readForm = (): Preset | null => {
      errEl.hidden = true;
      const kind = kindSel.value as ForwardKind;
      const lp = Number(localPortIn.value);
      const rp = kind === 'dynamic' ? 0 : Number(remotePortIn.value);
      // -R: the server's port may be 0 (its choice) but the local target needs a real one.
      const badLocal = !Number.isInteger(lp) || lp < (kind === 'remote' ? 1 : 0) || lp > 65535;
      const badRemote = kind !== 'dynamic' && (!Number.isInteger(rp) || rp < (kind === 'remote' ? 0 : 1) || rp > 65535);
      if (badLocal || badRemote) {
        errEl.textContent = 'Enter valid port numbers (1-65535).';
        errEl.hidden = false;
        return null;
      }
      return { kind, lp, host: remoteHostIn.value.trim() || '127.0.0.1', rp };
    };

    const savedEl = h('div', { class: 'tunnel-list' });
    const renderSaved = () => {
      const all = loadPresets();
      savedEl.replaceChildren(
        ...all.map((p, i) =>
          h(
            'div',
            { class: 'tunnel-row' },
            h('div', { class: 'tunnel-meta' }, h('span', { class: 'mono', text: describe(p) }), h('span', { class: 'sub', text: 'Saved on this computer' })),
            h('button', { type: 'button', class: 'copybtn', onclick: () => void start(p) }, 'Start'),
            h(
              'button',
              {
                type: 'button',
                class: 'ghost',
                onclick: () => {
                  localStorage.setItem(presetKey, JSON.stringify(all.filter((_, j) => j !== i)));
                  renderSaved();
                },
              },
              'Remove',
            ),
          ),
        ),
      );
    };
    renderSaved();

    const addTunnelBtn = h(
      'button',
      { type: 'button', class: 'copybtn', onclick: () => { const p = readForm(); if (p) void start(p); } },
      icon('tunnel', 14),
      'Start tunnel',
    );
    const saveTunnelBtn = h(
      'button',
      {
        type: 'button',
        class: 'ghost',
        onclick: () => {
          const p = readForm();
          if (!p) return;
          const all = loadPresets().filter((q) => describe(q) !== describe(p));
          localStorage.setItem(presetKey, JSON.stringify([...all, p]));
          renderSaved();
          toast('Forward saved for this host');
        },
      },
      'Save for later',
    );

    // The same three inputs mean different things per type, so the form is laid out again on a change.
    const formEl = h('div', { class: 'tunnel-form' });
    const layoutForm = () => {
      const kind = kindSel.value as ForwardKind;
      formEl.replaceChildren(
        ...(kind === 'remote'
          ? [field('Port on the server (0: it picks)', remotePortIn), field('Local target host', remoteHostIn), field('Local target port', localPortIn)]
          : kind === 'dynamic'
            ? [field('Local 127.0.0.1 port', localPortIn)]
            : [field('Local 127.0.0.1 port', localPortIn), field('Remote target host', remoteHostIn), field('Remote port', remotePortIn)]),
      );
    };
    kindSel.addEventListener('change', () => {
      if (kindSel.value === 'remote') {
        localPortIn.value = '3000';
        remotePortIn.value = '8080';
      } else {
        localPortIn.value = '15432';
        remotePortIn.value = '5432';
      }
      layoutForm();
    });
    layoutForm();

    const secFacts = sec
      ? h(
          'dl',
          { class: 'facts' },
          h('dt', { text: 'Transport & Identity' }),
          h('dd', { class: 'mono', text: `SSH-2 (${sec.authMethod}) · ${sec.username}@${sec.host}:${sec.port}` }),
          h('dt', { text: 'Verified Server Host Key', style: 'margin-top:8px' }),
          h('dd', { class: 'mono', text: `${sec.serverKeyType} · ${sec.serverFingerprint || 'Pinned in known_hosts'}` }),
          h('dt', { text: 'Protections Active', style: 'margin-top:8px' }),
          h('dd', {
            text: `Strict MITM changed-key refusal · ${sec.keepaliveSecs}s encrypted keepalive · ${sec.sharedChannels} multiplexed channel(s) · Zero stored passwords`,
          }),
          h('dt', { text: 'Connected', style: 'margin-top:8px' }),
          h('dd', { text: timeAgo(sec.connectedAt) }),
        )
      : h('p', { class: 'note', text: 'Encrypted SSH-2 transport verified via pinned SHA-256 host key.' });

    const doneBtn = h('button', { type: 'submit', class: 'primary', text: 'Done' });
    const content = formCard(
      `Connection Security · ${host.name}`,
      [
        secFacts,
        h('h3', { class: 'subhead', text: 'Port forwarding' }),
        errEl,
        field('Type', kindSel, 'Remote (-R) listens on 127.0.0.1 of the server only, and needs AllowTcpForwarding there.'),
        formEl,
        h('div', { class: 'inline-acts' }, addTunnelBtn, saveTunnelBtn),
        tunnelListEl,
        savedEl,
      ],
      h('div', { class: 'actions' }, doneBtn),
      finish,
    );

    void refreshTunnels();
    const close = open(content, finish, true);
  });
}


// ---- new local / WSL / serial tab --------------------------------------------------------------

export type NewTerminal = { kind: 'local' | 'wsl'; shell: string; name: string } | { kind: 'serial'; serial: SerialSettings; name: string };

const BAUDS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

/** A row of mutually exclusive buttons (the serial "advanced" options), returning how to read it. */
function segmented<T extends string | number>(label: string, options: [T, string][], initial: T): { el: HTMLElement; value: () => T } {
  let value = initial;
  const buttons = options.map(([v, text]) =>
    h('button', {
      type: 'button',
      class: 'seg',
      'aria-pressed': String(v === initial),
      text,
      onclick: () => {
        value = v;
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)));
      },
    }),
  );
  return { el: h('div', { class: 'field' }, h('span', { class: 'label', text: label }), h('div', { class: 'segmented', role: 'group', 'aria-label': label }, ...buttons)), value: () => value };
}

/** Pick a shell on this computer, a WSL distribution, or a serial port. Resolves null when dismissed. */
export function newTerminalDialog(api: Api): Promise<NewTerminal | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: NewTerminal | null) => {
      if (done) return;
      done = true;
      close();
      resolve(v);
    };
    const list = h('div', { class: 'shell-list' }, h('p', { class: 'note', text: 'Looking for shells...' }));
    const serialHost = h('div', { class: 'serial-form' });

    void api.localShells().then((shells: LocalShell[]) => {
      if (done) return;
      if (shells.length === 0) {
        list.replaceChildren(h('p', { class: 'note', text: 'No local shells here. This needs the desktop app.' }));
        return;
      }
      list.replaceChildren(
        ...shells.map((s) =>
          h(
            'button',
            { type: 'button', class: 'shell-row', onclick: () => finish({ kind: s.kind, shell: s.id, name: s.name }) },
            icon(s.kind === 'wsl' ? 'server' : 'local', 16),
            h('span', { text: s.name }),
          ),
        ),
      );
    });

    const portSel = h('select', { 'aria-label': 'Serial port' }) as HTMLSelectElement;
    const baudSel = h('select', { 'aria-label': 'Baud rate' }, ...BAUDS.map((b) => h('option', { value: String(b), text: String(b) }))) as HTMLSelectElement;
    baudSel.value = '9600';
    const data = segmented<5 | 6 | 7 | 8>('Data bits', [[8, '8'], [7, '7'], [6, '6'], [5, '5']], 8);
    const stop = segmented<1 | 2>('Stop bits', [[1, '1'], [2, '2']], 1);
    const flow = segmented<SerialSettings['flow']>('Flow control', [['none', 'None'], ['hardware', 'RTS/CTS'], ['software', 'XON/XOFF']], 'none');
    const parity = segmented<SerialSettings['parity']>('Parity', [['none', 'No'], ['odd', 'Odd'], ['even', 'Even']], 'none');
    const err = h('p', { class: 'error', role: 'alert', hidden: true });
    const connect = h('button', { type: 'submit', class: 'primary', text: 'Connect', disabled: true }) as HTMLButtonElement;

    const loadPorts = async () => {
      let ports: SerialPortInfo[] = [];
      try {
        ports = await api.serialPorts();
      } catch (e) {
        err.textContent = asConnectError(e).message;
        err.hidden = false;
      }
      portSel.replaceChildren(
        ...(ports.length ? ports.map((p) => h('option', { value: p.name, text: p.description ? `${p.name} - ${p.description}` : p.name })) : [h('option', { value: '', text: 'No serial ports found' })]),
      );
      connect.disabled = ports.length === 0;
    };
    void loadPorts();

    serialHost.append(
      field('Serial port', portSel),
      field('Baud rate', baudSel),
      h('details', { class: 'advanced' }, h('summary', { text: 'Advanced' }), data.el, stop.el, flow.el, parity.el),
      h('div', { class: 'inline-acts' }, h('button', { type: 'button', class: 'ghost', onclick: () => void loadPorts(), text: 'Refresh ports' })),
      err,
    );

    const content = formCard(
      'New terminal',
      [h('h3', { class: 'subhead', text: 'On this computer' }), list, h('h3', { class: 'subhead', text: 'Serial' }), serialHost],
      actions('Cancel', connect, () => finish(null)),
      () => {
        if (!portSel.value) return;
        finish({
          kind: 'serial',
          name: portSel.value,
          serial: { port: portSel.value, baud: Number(baudSel.value), dataBits: data.value(), stopBits: stop.value(), parity: parity.value(), flow: flow.value() },
        });
      },
    );
    const close = open(content, () => finish(null), true);
  });
}
