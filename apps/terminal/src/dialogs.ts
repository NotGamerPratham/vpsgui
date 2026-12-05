import { h, icon, $ } from './dom';
import { hostLabel } from './logic';
import type { AuthKind, Host, HostKeyPrompt, Snippet } from './types';

let closeCurrent: (() => void) | null = null;

/** Show `content` in the modal layer. Returns a function that closes it. Esc and a click outside close it too. */
function open(content: HTMLElement, onDismiss: () => void): () => void {
  closeCurrent?.();
  const layer = $('#modal');
  const card = h('div', { class: 'card', role: 'dialog', 'aria-modal': 'true' }, content);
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
  queueMicrotask(() => card.querySelector<HTMLElement>('input:not([type=radio]), textarea, button.primary')?.focus());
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

// ---- host ------------------------------------------------------------------------------------

export function hostDialog(existing?: Host): Promise<Partial<Host> | null> {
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

    const keyField = field('Private key file', keyPath, 'Leave empty to paste a key each time. The key is never copied or saved, only its path.');
    const radio = (value: AuthKind, label: string) =>
      h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'auth', value, checked: auth === value, onchange: () => { auth = value; sync(); } }), h('span', { text: label }));
    const sync = () => (keyField.hidden = auth !== 'key');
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
        keyField,
        h('p', { class: 'note', text: 'Passwords are asked for when you connect and are never stored.' }),
      ],
      actions('Cancel', save, () => finish(null)),
      () => {
        const p = Number(port.value);
        if (!address.value.trim()) return show('Enter the server address.');
        if (!Number.isInteger(p) || p < 1 || p > 65535) return show('Port must be a number from 1 to 65535.');
        if (!user.value.trim()) return show('Enter the user name.');
        finish({ ...(existing ? { id: existing.id } : {}), name: name.value, host: address.value, port: p, username: user.value, auth, keyPath: auth === 'key' ? keyPath.value : null });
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

// ---- confirm ---------------------------------------------------------------------------------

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
