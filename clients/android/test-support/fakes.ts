/**
 * Stand-ins for what needs a phone: the native module, secure storage, the screen lock and SQLite.
 * The native module's requests are answered by a small fake host.
 */

// SQLite itself, built into Node, so that the queue's statements are really run. The app's own types
// do not include Node's, hence the few declared here.
interface Statement {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): unknown;
}
interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Database };

/** The one file on the fake phone, until it is deleted. */
let file: Database | null = null;
const database = () => (file ??= new DatabaseSync(':memory:'));
const cacheTable = () => {
  database().exec('CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  return database();
};

export const pin = 'n4bQgYhMfWWaL-qgxVrQFaO_TxsrC4Is0V1sFbDwCgg';
export const installationId = '0192f000-0000-7000-8000-00000000000a';
export const epoch = '0192f000-0000-7000-8000-00000000000b';
export const phoneId = '0192f000-0000-7000-8000-000000000001';

export interface Sent {
  method: string;
  path: string;
  address: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

type Reply = [status: number, body?: unknown];
type Route = (request: Sent) => Reply;

export const host = {
  sent: [] as Sent[],
  signed: [] as string[],
  /** What the certificate check says, when something else answers. */
  failure: null as null | 'unreachable' | 'certificate_mismatch',
  routes: {} as Record<string, Route>,
  scanned: null as string | null,
  secrets: new Map<string, string>(),
  cache: {
    set(key: string, value: string) {
      cacheTable().prepare('INSERT OR REPLACE INTO cache (key, value) VALUES (?, ?)').run(key, value);
    },
    get size() {
      return (cacheTable().prepare('SELECT COUNT(*) AS n FROM cache').get() as { n: number }).n;
    },
  },
  /** What was shared to the app and not yet taken. */
  shared: null as null | { text: string; title: string | null; app: string | null; files?: string[] },
  /** The files on the fake phone, by address. */
  files: {} as Record<string, { name: string; contentType: string; bytes: number }>,
  /** What the picker answers, and the camera. */
  picked: [] as string[],
  photo: null as string | null,
  /** Encrypted copies, by name. */
  staged: new Map<string, { bytes: number; digest: string }>(),
  cleaned: [] as string[],
  uploadListeners: new Set<(event: { id: string; sent: number }) => void>(),
  sentFiles: [] as { staged: string; url: string; headers: Record<string, string>; have: number[] }[],
  uploadReply: { status: 204, body: '' },
  downloads: [] as string[],
  shareListeners: new Set<() => void>(),
  clipboard: '',

  /** A file on the fake phone, and its address. */
  file(name: string, contentType = 'image/jpeg', bytes = 2048) {
    const uri = `content://synthetic/${name}`;
    this.files[uri] = { name, contentType, bytes };
    return uri;
  },

  /** Another app sharing text while this one is running. */
  share(text: string, files?: string[]) {
    this.shared = { text, title: null, app: 'com.example.reader', files };
    for (const listener of this.shareListeners) listener();
  },
  unlocks: true,
  screenLock: true,
  /** What the app listens to the change stream with. */
  listeners: new Set<(event: { id: string; data?: string }) => void>(),
  stream: '',

  /** A change notice arriving over the open stream. */
  announce(topic: string) {
    for (const listener of this.listeners) listener({ id: this.stream, data: JSON.stringify({ topic }) });
  },

  reset() {
    let refresh = 0;
    this.sent = [];
    this.listeners.clear();
    this.stream = '';
    this.signed = [];
    this.failure = null;
    this.scanned = null;
    this.unlocks = true;
    this.screenLock = true;
    this.secrets.clear();
    this.shared = null;
    this.shareListeners.clear();
    this.files = {};
    this.picked = [];
    this.photo = null;
    this.staged.clear();
    this.cleaned = [];
    this.uploadListeners.clear();
    this.sentFiles = [];
    this.uploadReply = { status: 204, body: '' };
    this.downloads = [];
    this.clipboard = '';
    const token = () => ({
      refreshToken: `refresh-${++refresh}`,
      accessToken: `access-${refresh}`,
      accessExpiresAt: '2030-01-01T00:00:00Z',
    });
    this.routes = {
      'GET /health/ready': () => [200, { status: 'ok' }],
      'POST /api/v1/pairings/redeem': () => [200, { ...token(), deviceId: phoneId, installationId, epoch }],
      'POST /api/v1/device/token': () => [200, token()],
      'POST /api/v1/auth/protected/close': () => [204],
      // A day with nothing in it, for the screen the app opens on.
      'GET /api/v1/today': () => [200, emptyDay()],
      'GET /api/v1/reminders': () => [200, { items: [], nextAt: null }],
      'GET /api/v1/reminders/upcoming': () => [200, { items: [] }],
      'GET /api/v1/capabilities': () => [
        200,
        { installationId, epoch, contractVersion: 1, minimumContractVersion: 1, addresses: ['192.168.0.10:5443'] },
      ],
    };
  },

  paired() {
    this.secrets.set(
      'omnethry.pairing',
      JSON.stringify({
        deviceId: phoneId,
        refreshToken: 'refresh-0',
        pin,
        addresses: ['192.168.0.10:5443'],
        installationId,
        epoch,
      }),
    );
  },
};

const nothing = () => ({ items: [], total: 0 });

export const emptyDay = () => ({
  date: '2026-05-01',
  today: '2026-05-01',
  zone: 'UTC',
  generatedAt: '2026-05-01T10:00:00Z',
  commitments: [],
  offerAgain: [],
  remaining: nothing(),
  pastDue: nothing(),
  plannedEarlier: nothing(),
  completed: nothing(),
  timeline: [],
  capacity: {
    configured: true,
    demandMinutes: 0,
    unestimated: 0,
    overdueMinutes: 0,
    overdueUnestimated: 0,
    availableMinutes: 0,
  },
  inboxCount: 0,
  due: [],
  nextChangeAt: null,
});

let ids = 0;

export const native = {
  async request(url: string, method: string, headers: Record<string, string>, body: string | null, expected: string) {
    if (host.failure) throw Object.assign(new Error(host.failure), { code: host.failure });
    if (expected !== pin) throw Object.assign(new Error('pin'), { code: 'certificate_mismatch' });
    const match = /^https:\/\/([^/]+)(\/.*)$/.exec(url)!;
    const request: Sent = {
      method,
      path: match[2],
      address: match[1],
      headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])),
      body: body ? (JSON.parse(body) as Record<string, unknown>) : {},
    };
    host.sent.push(request);
    // Routes are named without their query.
    const route = host.routes[`${method} ${request.path.split('?')[0]}`];
    const [status, content] = route ? route(request) : ([404, {}] as Reply);
    return {
      status,
      headers: { 'Content-Type': 'application/json' },
      body: content === undefined ? '' : JSON.stringify(content),
    };
  },
  probe: jest.fn(async () => pin),
  openStream: (id: string) => void (host.stream = id),
  closeStream: jest.fn(),
  addListener: (event: string, listener: (event: { id: string; data?: string }) => void) => {
    const sets = { onShare: host.shareListeners, onUpload: host.uploadListeners, onStream: host.listeners };
    const listeners = sets[event as keyof typeof sets] as unknown as Set<typeof listener>;
    listeners.add(listener);
    return { remove: () => void listeners.delete(listener) };
  },
  takeSharedText() {
    const shared = host.shared;
    host.shared = null;
    return shared;
  },
  leave: jest.fn(),
  pickFiles: async () => host.picked,
  takePhoto: jest.fn(async (_system: boolean) => host.photo),
  async stageFile(uri: string) {
    const file = host.files[uri];
    if (!file) throw Object.assign(new Error('file.unreadable'), { code: 'file.unreadable' });
    if (file.bytes > 25 * 1024 * 1024) throw Object.assign(new Error('large'), { code: 'file.too_large' });
    const id = native.randomUuid();
    const digest = 'ab'.repeat(32);
    host.staged.set(id, { bytes: file.bytes, digest });
    return { id, digest, ...file };
  },
  async removeLocation(id: string) {
    host.cleaned.push(id);
    return host.staged.get(id)!;
  },
  removeStaged: async (id: string) => void host.staged.delete(id),
  stagedFiles: async () => [...host.staged.keys()],
  clearStaged: async () => host.staged.clear(),
  async uploadFile(
    staged: string,
    _key: string,
    url: string,
    headers: Record<string, string>,
    _partBytes: number,
    have: number[],
  ) {
    if (host.failure) throw Object.assign(new Error(host.failure), { code: host.failure });
    host.sentFiles.push({ staged, url, headers, have });
    return host.uploadReply;
  },
  setReminders: jest.fn(),
  clearReminders: jest.fn(),
  showNotice: jest.fn(),
  clearNotice: jest.fn(),
  reminderAccess: jest.fn(() => ({ notifications: true, exact: true })),
  openNotificationSettings: jest.fn(),
  openExactAlarmSettings: jest.fn(),
  startUploadNotice: jest.fn(),
  stopUploadNotice: jest.fn(),
  async download(url: string) {
    host.downloads.push(url);
    return { status: 200, uri: `file:///cache/view/${host.downloads.length}` };
  },
  pdfPageCount: async () => 2,
  pdfPage: async (uri: string, page: number) => ({ uri: `${uri}-${page}`, width: 100, height: 140 }),
  openWith: jest.fn(async (_uri: string, _type: string) => undefined),
  saveCopy: jest.fn(async () => true),
  clearViewed: jest.fn(async () => undefined),
  createDeviceKey: async () => 'synthetic-public-key',
  async sign(message: string) {
    host.signed.push(message);
    return 'synthetic-signature';
  },
  deleteDeviceKey: jest.fn(async () => undefined),
  // A phone with no finger enrolled, unless a test says otherwise.
  canUseFingerprint: jest.fn(() => false),
  hasFingerprintKey: jest.fn(() => false),
  createFingerprintKey: jest.fn(async () => 'synthetic-fingerprint-key'),
  deleteFingerprintKey: jest.fn(async () => undefined),
  signWithFingerprint: jest.fn(async (_message: string): Promise<string | null> => 'synthetic-fingerprint-signature'),
  randomHex: () => 'ab'.repeat(32),
  randomUuid: () => `0192f000-0000-7000-8000-${String(++ids).padStart(12, '0')}`,
  setSecureScreen: jest.fn(),
  scanQrCode: async () => host.scanned,
};

export const secureStore = {
  getItemAsync: async (key: string) => host.secrets.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void host.secrets.set(key, value),
  deleteItemAsync: async (key: string) => void host.secrets.delete(key),
};

export const localAuthentication = {
  SecurityLevel: { NONE: 0, SECRET: 1 },
  getEnrolledLevelAsync: async () => (host.screenLock ? 1 : 0),
  authenticateAsync: jest.fn(async () => ({ success: host.unlocks })),
};

export const sqlite = {
  openDatabaseAsync: async () => {
    const opened = database();
    return {
      execAsync: async (sql: string) => {
        if (!sql.startsWith('PRAGMA key')) opened.exec(sql);
      },
      getFirstAsync: async (sql: string, ...params: unknown[]) =>
        sql === 'PRAGMA cipher_version' ? { cipher_version: '4.0.0' } : (opened.prepare(sql).get(...params) ?? null),
      getAllAsync: async (sql: string, ...params: unknown[]) => opened.prepare(sql).all(...params),
      runAsync: async (sql: string, ...params: unknown[]) => void opened.prepare(sql).run(...params),
      withTransactionAsync: async (work: () => Promise<void>) => {
        opened.exec('BEGIN');
        try {
          await work();
          opened.exec('COMMIT');
        } catch (error) {
          opened.exec('ROLLBACK');
          throw error;
        }
      },
      closeAsync: async () => undefined,
    };
  },
  deleteDatabaseAsync: async () => void (file = null),
};

export const clipboard = {
  setStringAsync: async (text: string) => {
    host.clipboard = text;
    return true;
  },
};

export const backgroundTask = {
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  registerTaskAsync: jest.fn(async () => undefined),
  unregisterTaskAsync: jest.fn(async () => undefined),
};

export const taskManager = { defineTask: jest.fn() };
