import { Channel, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ConnectArgs,
  ConnectError,
  ForwardKind,
  Host,
  HostKeyPrompt,
  KeyAlgorithm,
  KeyEntry,
  KnownHostEntry,
  LocalListing,
  LocalShell,
  RemoteListing,
  SerialPortInfo,
  SerialSettings,
  SessionSecurityInfo,
  Settings,
  SftpConnectArgs,
  SftpOpened,
  Snippet,
  TransferProgress,
  TunnelInfo,
  VpsLiveSnapshot,
} from './types';

/** Everything the window asks of the Rust core. */
export interface Api {
  hosts(): Promise<Host[]>;
  saveHost(host: Partial<Host>): Promise<Host>;
  deleteHost(id: string): Promise<void>;
  forgetHostKey(host: string, port: number): Promise<void>;
  knownHosts(): Promise<KnownHostEntry[]>;

  // Keychain (SSH keys)
  keys(): Promise<KeyEntry[]>;
  pickKeyFile(): Promise<string | null>;
  addKeyPath(name: string, path: string, passphrase?: string): Promise<KeyEntry>;
  importKeyPem(name: string, pem: string, passphrase?: string): Promise<KeyEntry>;
  generateKey(name: string, algorithm: KeyAlgorithm, comment: string, passphrase?: string): Promise<KeyEntry>;
  deleteKey(id: string): Promise<void>;

  // Snippets & settings
  snippets(): Promise<Snippet[]>;
  saveSnippet(snippet: Partial<Snippet>): Promise<Snippet>;
  deleteSnippet(id: string): Promise<void>;
  settings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;
  setTheme(theme: string): Promise<Settings>;

  // SSH terminal sessions, security & live VPS telemetry
  connect(args: ConnectArgs, onBytes: (bytes: Uint8Array) => void): Promise<string>;
  write(id: string, data: number[]): Promise<void>;
  ack(id: string, bytes: number): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
  hostKeyDecision(requestId: string, trust: boolean): Promise<void>;
  securityInfo(id: string): Promise<SessionSecurityInfo | null>;
  vpsLiveStatus(hostId: string): Promise<VpsLiveSnapshot>;
  tunnelOpen(hostId: string, localPort: number, remoteHost: string, remotePort: number, kind?: ForwardKind): Promise<TunnelInfo>;
  /** Shells on this computer and WSL distributions (empty on a phone). */
  localShells(): Promise<LocalShell[]>;
  localOpen(shell: string, cols: number, rows: number, onBytes: (bytes: Uint8Array) => void): Promise<string>;
  serialPorts(): Promise<SerialPortInfo[]>;
  serialOpen(args: SerialSettings, onBytes: (bytes: Uint8Array) => void): Promise<string>;
  tunnelList(): Promise<TunnelInfo[]>;
  tunnelClose(id: string): Promise<void>;

  // SFTP file transfer & local filesystem browsing
  sftpOpen(args: SftpConnectArgs): Promise<SftpOpened>;
  sftpClose(id: string): Promise<void>;
  sftpList(id: string, path: string): Promise<RemoteListing>;
  sftpMkdir(id: string, path: string): Promise<void>;
  sftpRename(id: string, from: string, to: string): Promise<void>;
  sftpDelete(id: string, path: string, isDir: boolean): Promise<void>;
  sftpUpload(id: string, localPath: string, remoteDir: string, transferId: string): Promise<string>;
  sftpUploadBytes(id: string, remoteDir: string, fileName: string, bytes: number[], transferId: string): Promise<string>;
  sftpDownload(id: string, remotePath: string, localDir: string, transferId: string): Promise<string>;
  localHome(): Promise<string>;
  localList(path: string): Promise<LocalListing>;

  /** Open an allowed link (the sponsor, this project on GitHub) in the system browser. */
  openLink(url: string): Promise<void>;
  /** Scheduled commands are pending or not: hold off sleep, and ask before the window closes. */
  keepAwake(on: boolean): Promise<void>;
  quitApp(): Promise<void>;
  onConnectProgress(cb: (p: { trace: string; line: string }) => void): Promise<UnlistenFn>;
  onCloseRequested(cb: () => void): Promise<UnlistenFn>;
  onHostKeyPrompt(cb: (p: HostKeyPrompt) => void): Promise<UnlistenFn>;
  onClosed(cb: (e: { id: string; reason: string | null }) => void): Promise<UnlistenFn>;
  onSftpProgress(cb: (p: TransferProgress) => void): Promise<UnlistenFn>;
}

/** A channel the core streams raw output into. */
function channelOf(onBytes: (bytes: Uint8Array) => void): Channel<ArrayBuffer | number[]> {
  const channel = new Channel<ArrayBuffer | number[]>();
  channel.onmessage = (m) => onBytes(m instanceof ArrayBuffer ? new Uint8Array(m) : Uint8Array.from(m));
  return channel;
}

const real: Api = {
  hosts: () => invoke('list_hosts'),
  saveHost: (host) => invoke('save_host', { host: { id: '', port: 22, auth: 'password', ...host } }),
  deleteHost: (id) => invoke('delete_host', { id }),
  forgetHostKey: (host, port) => invoke('forget_host_key', { host, port }),
  knownHosts: () => invoke('list_known_hosts'),

  keys: () => invoke('list_keys'),
  pickKeyFile: () => invoke('pick_key_file'),
  addKeyPath: (name, path, passphrase) => invoke('add_key_path', { name, path, passphrase: passphrase || null }),
  importKeyPem: (name, pem, passphrase) => invoke('import_key_pem', { name, pem, passphrase: passphrase || null }),
  generateKey: (name, algorithm, comment, passphrase) =>
    invoke('generate_key', { name, algorithm, comment, passphrase: passphrase || null }),
  deleteKey: (id) => invoke('delete_key', { id }),

  snippets: () => invoke('list_snippets'),
  saveSnippet: (snippet) => invoke('save_snippet', { snippet: { id: '', ...snippet } }),
  deleteSnippet: (id) => invoke('delete_snippet', { id }),
  settings: () => invoke('get_settings'),
  saveSettings: (settings) => invoke('save_settings', { settings }),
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
  securityInfo: (id) => invoke('ssh_security_info', { id }),
  vpsLiveStatus: (hostId) => invoke('vps_live_status', { hostId }),
  tunnelOpen: (hostId, localPort, remoteHost, remotePort, kind) =>
    invoke('tunnel_open', { hostId, localPort, remoteHost, remotePort, kind: kind ?? 'local' }),
  localShells: () => invoke('local_shells'),
  localOpen: (shell, cols, rows, onBytes) => invoke('local_open', { shell, cols, rows, onData: channelOf(onBytes) }),
  serialPorts: () => invoke('serial_ports'),
  serialOpen: (args, onBytes) => invoke('serial_open', { args, onData: channelOf(onBytes) }),
  tunnelList: () => invoke('tunnel_list'),
  tunnelClose: (id) => invoke('tunnel_close', { id }),

  sftpOpen: (args) => invoke('sftp_open', { args }),
  sftpClose: (id) => invoke('sftp_close', { id }),
  sftpList: (id, path) => invoke('sftp_list', { id, path }),
  sftpMkdir: (id, path) => invoke('sftp_mkdir', { id, path }),
  sftpRename: (id, from, to) => invoke('sftp_rename', { id, from, to }),
  sftpDelete: (id, path, isDir) => invoke('sftp_delete', { id, path, isDir }),
  sftpUpload: (id, localPath, remoteDir, transferId) =>
    invoke('sftp_upload', { id, localPath, remoteDir, transferId }),
  sftpUploadBytes: (id, remoteDir, fileName, bytes, transferId) =>
    invoke('sftp_upload_bytes', { id, remoteDir, fileName, bytes, transferId }),
  sftpDownload: (id, remotePath, localDir, transferId) =>
    invoke('sftp_download', { id, remotePath, localDir, transferId }),
  localHome: () => invoke('local_home'),
  localList: (path) => invoke('local_list', { path }),

  openLink: (url) => invoke('open_link', { url }),
  keepAwake: (on) => invoke('keep_awake', { on }),
  quitApp: () => invoke('quit_app'),
  onConnectProgress: (cb) => listen<{ trace: string; line: string }>('ssh-progress', (e) => cb(e.payload)),
  onCloseRequested: (cb) => listen('close-requested', () => cb()),
  onHostKeyPrompt: (cb) => listen<HostKeyPrompt>('hostkey-prompt', (e) => cb(e.payload)),
  onClosed: (cb) => listen<{ id: string; reason: string | null }>('ssh-closed', (e) => cb(e.payload)),
  onSftpProgress: (cb) => listen<TransferProgress>('sftp-progress', (e) => cb(e.payload)),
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
