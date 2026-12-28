import { requireNativeModule, type EventSubscription } from 'expo-modules-core';

export interface NativeReply {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** Text and files another app shared to this one, and which app, where Android says. */
export interface SharedText {
  text: string;
  title: string | null;
  app: string | null;
  /** Addresses of the shared files, readable while this app's screen lives. */
  files?: string[];
}

/** A file kept encrypted on the phone, as it will be declared to the computer. */
export interface StagedFile {
  id: string;
  name: string;
  contentType: string;
  bytes: number;
  digest: string;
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
  addListener(event: 'onUpload', listener: (event: { id: string; sent: number }) => void): EventSubscription;
  /** The addresses of the files the owner picked, none if they gave up. */
  pickFiles(): Promise<string[]>;
  /** A photo's address, or nothing if the owner gave up. Rejects with `camera_denied`. */
  takePhoto(system: boolean, shutter: string, cancel: string): Promise<string | null>;
  /** Rejects with `file.too_large`, `file.empty`, `file.type_unsupported` or `file.unreadable`. */
  stageFile(uri: string, key: string): Promise<StagedFile>;
  /** Takes the location out of a staged picture, and answers what it now is. */
  removeLocation(id: string, key: string): Promise<{ bytes: number; digest: string }>;
  removeStaged(id: string): Promise<void>;
  /** Copies not touched for a day. */
  stagedFiles(): Promise<string[]>;
  clearStaged(): Promise<void>;
  /** Sends the parts not in `have`. Answers the computer's status for the last part tried. */
  uploadFile(
    id: string,
    key: string,
    url: string,
    headers: Record<string, string>,
    partBytes: number,
    have: number[],
    pin: string,
  ): Promise<{ status: number; body: string }>;
  /**
   * Alarms for reminders, replacing those set before. `times` are in milliseconds, one for each ID,
   * and `due` are the reminders waiting now: a notification for any other is taken down.
   */
  setReminders(ids: string[], times: number[], due: string[], title: string, channel: string): void;
  /** One plain notification about the app as a whole, and taking it back. */
  showNotice(title: string, channel: string): void;
  clearNotice(): void;
  /** Cancels every alarm and takes down every reminder notification. */
  clearReminders(): void;
  /** Whether Android shows notifications from this app, and lets alarms be exact. */
  reminderAccess(): { notifications: boolean; exact: boolean };
  openNotificationSettings(): void;
  openExactAlarmSettings(): void;
  /** A notification that keeps the app running while files go up. */
  startUploadNotice(title: string): void;
  stopUploadNotice(): void;
  /** Fetches a copy to look at, into the app's cache. */
  download(
    url: string,
    headers: Record<string, string>,
    pin: string,
    name: string,
    type: string,
  ): Promise<{ status: number; uri: string | null }>;
  pdfPageCount(uri: string): Promise<number>;
  pdfPage(uri: string, page: number, width: number): Promise<{ uri: string; width: number; height: number }>;
  openWith(uri: string, type: string): Promise<void>;
  /** Writes a copy where the owner chooses. False if they gave up. */
  saveCopy(uri: string, name: string, type: string): Promise<boolean>;
  clearViewed(): Promise<void>;
  /** What was shared to this app and not yet taken. */
  takeSharedText(): SharedText | null;
  /** Puts this app behind the one the owner came from. */
  leave(): void;
  /** A new signing key in the Android Keystore. Returns the public half. */
  createDeviceKey(): Promise<string>;
  sign(message: string): Promise<string>;
  deleteDeviceKey(): Promise<void>;
  /** Whether this phone has a fingerprint, or another strong biometric, enrolled. */
  canUseFingerprint(): boolean;
  hasFingerprintKey(): boolean;
  /** A new key that signs only after a fingerprint. Returns the public half. */
  createFingerprintKey(): Promise<string>;
  deleteFingerprintKey(): Promise<void>;
  /**
   * Nothing if the owner gave up. Rejects with `fingerprint.invalidated` once the enrolled fingers
   * have changed, or `fingerprint.unavailable`.
   */
  signWithFingerprint(message: string, title: string, cancel: string): Promise<string | null>;
  randomHex(bytes: number): string;
  randomUuid(): string;
  setSecureScreen(secure: boolean): void;
  /** The text of the first QR code seen, or nothing if the owner gave up. */
  scanQrCode(title: string, cancel: string): Promise<string | null>;
}

export default requireNativeModule<OmnethryNative>('OmnethryNative');
