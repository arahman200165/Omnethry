import { requireNativeModule, type EventSubscription } from 'expo-modules-core';

export interface NativeReply {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** Text another app shared to this one, and which app, where Android says. */
export interface SharedText {
  text: string;
  title: string | null;
  app: string | null;
}

/** One thing that happened on a stream: it opened, sent a line, or closed with an HTTP status. */
export interface StreamEvent {
  id: string;
  open?: boolean;
  data?: string;
  closed?: number;
}

export interface OmnethryNative {
  /** HTTPS to the holder of the pinned key only. Rejects with `certificate_mismatch` or `unreachable`. */
  request(
    url: string,
    method: string,
    headers: Record<string, string>,
    body: string | null,
    pin: string,
  ): Promise<NativeReply>;
  /** The fingerprint of whatever answers at an address. Sends nothing. */
  probe(host: string, port: number): Promise<string>;
  openStream(id: string, url: string, headers: Record<string, string>, pin: string): void;
  closeStream(id: string): void;
  addListener(event: 'onStream', listener: (event: StreamEvent) => void): EventSubscription;
  addListener(event: 'onShare', listener: () => void): EventSubscription;
  /** What was shared to this app and not yet taken. */
  takeSharedText(): SharedText | null;
  /** Puts this app behind the one the owner came from. */
  leave(): void;
  /** A new signing key in the Android Keystore. Returns the public half. */
  createDeviceKey(): Promise<string>;
  sign(message: string): Promise<string>;
  deleteDeviceKey(): Promise<void>;
  randomHex(bytes: number): string;
  randomUuid(): string;
  setSecureScreen(secure: boolean): void;
  /** The text of the first QR code seen, or nothing if the owner gave up. */
  scanQrCode(title: string, cancel: string): Promise<string | null>;
}

export default requireNativeModule<OmnethryNative>('OmnethryNative');
