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
