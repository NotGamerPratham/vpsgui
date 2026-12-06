export type AuthKind = 'password' | 'key';

export interface Host {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth: AuthKind;
  keyPath?: string | null;
  lastConnected?: number | null;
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

export interface Settings {
  theme: string;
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
