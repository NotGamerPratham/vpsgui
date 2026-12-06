import { Channel, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { ConnectArgs, ConnectError, Host, HostKeyPrompt, Settings, Snippet } from './types';

/** Everything the window asks of the Rust core. */
export interface Api {
  hosts(): Promise<Host[]>;
  saveHost(host: Partial<Host>): Promise<Host>;
  deleteHost(id: string): Promise<void>;
  forgetHostKey(host: string, port: number): Promise<void>;
  snippets(): Promise<Snippet[]>;
  saveSnippet(snippet: Partial<Snippet>): Promise<Snippet>;
  deleteSnippet(id: string): Promise<void>;
  settings(): Promise<Settings>;
  setTheme(theme: string): Promise<Settings>;
  connect(args: ConnectArgs, onBytes: (bytes: Uint8Array) => void): Promise<string>;
  write(id: string, data: number[]): Promise<void>;
  ack(id: string, bytes: number): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
  hostKeyDecision(requestId: string, trust: boolean): Promise<void>;
  /** Open an allowed link (the sponsor, this project on GitHub) in the system browser. */
  openLink(url: string): Promise<void>;
  onHostKeyPrompt(cb: (p: HostKeyPrompt) => void): Promise<UnlistenFn>;
  onClosed(cb: (e: { id: string; reason: string | null }) => void): Promise<UnlistenFn>;
}

const real: Api = {
  hosts: () => invoke('list_hosts'),
  saveHost: (host) => invoke('save_host', { host: { id: '', port: 22, auth: 'password', ...host } }),
  deleteHost: (id) => invoke('delete_host', { id }),
  forgetHostKey: (host, port) => invoke('forget_host_key', { host, port }),
  snippets: () => invoke('list_snippets'),
  saveSnippet: (snippet) => invoke('save_snippet', { snippet: { id: '', ...snippet } }),
  deleteSnippet: (id) => invoke('delete_snippet', { id }),
  settings: () => invoke('get_settings'),
  setTheme: (theme) => invoke('set_theme', { theme }),
  connect(args, onBytes) {
    const channel = new Channel<ArrayBuffer | number[]>();
    // Raw output arrives as an ArrayBuffer; no JSON, no copy through a string.
    channel.onmessage = (m) => onBytes(m instanceof ArrayBuffer ? new Uint8Array(m) : Uint8Array.from(m));
    return invoke('ssh_connect', { args, onData: channel });
  },
  write: (id, data) => invoke('ssh_write', { id, data }),
  ack: (id, bytes) => invoke('ssh_ack', { id, bytes }),
  resize: (id, cols, rows) => invoke('ssh_resize', { id, cols, rows }),
  close: (id) => invoke('ssh_close', { id }),
  hostKeyDecision: (requestId, trust) => invoke('host_key_decision', { requestId, trust }),
  openLink: (url) => invoke('open_link', { url }),
  onHostKeyPrompt: (cb) => listen<HostKeyPrompt>('hostkey-prompt', (e) => cb(e.payload)),
  onClosed: (cb) => listen<{ id: string; reason: string | null }>('ssh-closed', (e) => cb(e.payload)),
};

const inTauri = '__TAURI_INTERNALS__' in window;

/** In the app this is the Rust core. In a plain browser during development it is a small fake. */
export async function loadApi(): Promise<Api> {
  if (inTauri) return real;
  if (import.meta.env.DEV) return (await import('./mock')).mockApi;
  throw new Error('VPSGUI Terminal runs inside its app window.');
}

export function asConnectError(e: unknown): ConnectError {
  if (e && typeof e === 'object' && 'code' in e && 'message' in e) return e as ConnectError;
  return { code: 'other', message: typeof e === 'string' ? e : e instanceof Error ? e.message : 'Something went wrong.' };
}
