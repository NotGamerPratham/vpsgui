export type AuthKind = 'password' | 'key';

/** What a tab is connected to. Only `ssh` is a saved host; the rest are made on the spot. */
export type HostKind = 'ssh' | 'local' | 'wsl' | 'serial';

export interface SerialSettings {
  port: string;
  baud: number;
  dataBits: 5 | 6 | 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'odd' | 'even';
  flow: 'none' | 'hardware' | 'software';
}

/** A shell on this computer, or a WSL distribution. */
export interface LocalShell {
  id: string;
  name: string;
  kind: 'local' | 'wsl';
}

export interface SerialPortInfo {
  name: string;
  description: string;
}

export interface Host {
  id: string;
  /** Absent means a saved SSH host. Local shells, WSL and serial ports are tabs, not saved hosts. */
  kind?: HostKind;
  /** For `local` and `wsl`: which shell. */
  shell?: string;
  serial?: SerialSettings;
  name: string;
  host: string;
  port: number;
  username: string;
  auth: AuthKind;
  keyPath?: string | null;
  lastConnected?: number | null;
  /** OpenSSH user certificate (`*-cert.pub`) signed for the key. */
  certPath?: string | null;
  agentForwarding?: boolean;
  startupSnippetId?: string | null;
  /** Reach this host through another saved host (ssh -J). */
  jumpHostId?: string | null;
  proxy?: HostProxy | null;
  env?: EnvVar[];
  /** Ask for a UTF-8 locale (LANG / LC_CTYPE=C.UTF-8). */
  utf8?: boolean;
}

export interface HostProxy {
  kind: 'socks5' | 'http';
  host: string;
  port: number;
}

export interface EnvVar {
  name: string;
  value: string;
}

export type KeyAlgorithm = 'ed25519' | 'ecdsa-p256' | 'ecdsa-p384' | 'rsa';

export interface KeyEntry {
  id: string;
  name: string;
  keyType: string;
  fingerprint: string;
  publicKey: string;
  path: string;
  encrypted: boolean;
  managed: boolean;
  createdAt: number;
}

export interface Snippet {
  id: string;
  name: string;
  command: string;
}

export type CursorStyle = 'block' | 'underline' | 'bar';
export type BellMode = 'visual' | 'none';
/** `paste`: right-click copies a selection, or pastes when nothing is selected. `menu`: opens the menu. */
export type RightClick = 'paste' | 'menu';

export interface Settings {
  theme: string;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  scrollback: number;
  uiScale: number;
  highContrast: boolean;
  reduceMotion: boolean;
  minimumContrast: number;
  screenReaderMode: boolean;
  bellMode: BellMode;
  copyOnSelect: boolean;
  rightClick: RightClick;
  commandGuard: boolean;
  idleTimeoutMins: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'obsidian',
  fontFamily: 'jetbrains',
  fontSize: 14,
  lineHeight: 1.2,
  letterSpacing: 0,
  cursorStyle: 'block',
  cursorBlink: true,
  scrollback: 5000,
  uiScale: 100,
  highContrast: false,
  reduceMotion: false,
  minimumContrast: 1.0,
  screenReaderMode: false,
  bellMode: 'visual',
  copyOnSelect: false,
  rightClick: 'paste',
  commandGuard: true,
  idleTimeoutMins: 0,
};

export interface KnownHostEntry {
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
}

export interface SessionSecurityInfo {
  sessionId: string;
  hostId: string;
  host: string;
  port: number;
  username: string;
  authMethod: string;
  serverKeyType: string;
  serverFingerprint: string;
  connectedAt: number;
  keepaliveSecs: number;
  strictHostKey: boolean;
  sharedChannels: number;
}

export interface LiveUser {
  username: string;
  tty: string;
  from: string;
  loginTime: string;
  idle: string;
  command: string;
}

export interface LiveProcess {
  pid: number;
  user: string;
  cpuPercent: number;
  memPercent: number;
  command: string;
}

export interface VpsLiveSnapshot {
  hostId: string;
  hostname: string;
  kernel: string;
  uptimeSecs: number;
  cpuCores: number;
  cpuPercent: number;
  load1: number;
  load5: number;
  load15: number;
  memTotalBytes: number;
  memUsedBytes: number;
  memPercent: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskPercent: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
  activeConnections: number;
  users: LiveUser[];
  topProcesses: LiveProcess[];
  sampledAtMs: number;
}

export type ForwardKind = 'local' | 'dynamic' | 'remote';

export interface TunnelInfo {
  id: string;
  /** `local` (-L), `dynamic` (-D, a SOCKS5 proxy) or `remote` (-R). Older cores omit it.
   *  For `remote`: the server listens on `remotePort`; each connection goes to `remoteHost:localPort` here. */
  kind?: ForwardKind;
  hostId: string;
  hostName: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  activeConnections: number;
  totalBytes: number;
}

/** Why a connection failed. `code` is what the UI acts on, `message` is what a person reads. */
export interface ConnectError {
  code: 'passphrase' | 'auth' | 'hostkey_changed' | 'rejected' | 'network' | 'key_missing' | 'other';
  message: string;
}

export interface ConnectArgs {
  hostId: string;
  password?: string;
  keyPem?: string;
  passphrase?: string;
  cols: number;
  rows: number;
  /** Lets the window show this attempt's connection log while it runs. */
  traceId?: string;
  /** Open a second shell on this host's signed-in connection when one is up, without signing in again. */
  reuse?: boolean;
}

export interface SftpConnectArgs {
  hostId: string;
  password?: string;
  keyPem?: string;
  passphrase?: string;
}

export interface SftpOpened {
  id: string;
  hostId: string;
  cwd: string;
}

export interface RemoteEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  modified?: number | null;
  permissions?: number | null;
}

export interface RemoteListing {
  cwd: string;
  entries: RemoteEntry[];
}

export interface LocalEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified?: number | null;
}

export interface LocalListing {
  cwd: string;
  parent?: string | null;
  entries: LocalEntry[];
}

export interface TransferProgress {
  transferId: string;
  direction: 'upload' | 'download';
  name: string;
  transferred: number;
  total: number;
  done: boolean;
  error?: string | null;
}

export interface HostKeyPrompt {
  requestId: string;
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
}

/** The app's own version, from package.json at build time. */
declare const __APP_VERSION__: string;
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
