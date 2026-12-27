/**
 * Files whose bytes the computer does not have, each kept encrypted until it does. They are sent
 * after the captures, so that a large file never holds a thought back.
 */
import { ApiError, call } from '@omnethry/contracts';
import type { FileDeclaration } from '@omnethry/contracts/files';
import type { HostLink } from '../device/link';
import { native, type StagedFile } from '../device/native';
import { store } from '../device/store';
import { vault, type Pairing } from '../device/vault';
import { t } from '../i18n';

/**
 * `declaring` is waiting for the computer to hear of the file, `pending` sends by itself, `paused`
 * failed too often, `review` cannot be sent as it is, and `held` was kept when a pairing ended.
 */
export type UploadState = 'declaring' | 'pending' | 'paused' | 'review' | 'held';

export interface QueuedUpload {
  /** The attachment's ID on the computer. */
  id: string;
  recordId: string;
  installationId: string;
  /** The name of the encrypted copy. */
  staged: string;
  name: string;
  contentType: string;
  bytes: number;
  digest: string;
  state: UploadState;
  attempts: number;
  nextTryAt: number;
  queuedAt: number;
}

interface Row {
  id: string;
  record_id: string;
  installation_id: string;
  staged: string;
  name: string;
  content_type: string;
  bytes: number;
  digest: string;
  state: UploadState;
  attempts: number;
  next_try_at: number;
  queued_at: number;
}

const failuresBeforePausing = 5;
const firstDelayMs = 5_000;
const longestDelayMs = 5 * 60_000;
/** Long enough for the command that declares a file to be answered. */
const declaringMs = 2 * 60_000;

/** The computer has no room or cannot write: not the file's fault, and it waits however long. */
export const storageCodes = ['storage.critical', 'files.disk_reserve', 'files.quota_exceeded', 'files.storage_failed'];

const listeners = new Set<() => void>();
/** How much of each file being sent has gone. */
const progress = new Map<string, number>();

/** A staged file as a command names it. */
export const declaration = ({ id, name, contentType, bytes, digest }: StagedFile): FileDeclaration => ({
  id,
  name,
  contentType: contentType as FileDeclaration['contentType'],
  bytes,
  digest,
});

export function changed(): void {
  for (const listener of listeners) listener();
}

const read = (row: Row): QueuedUpload => ({
  id: row.id,
  recordId: row.record_id,
  installationId: row.installation_id,
  staged: row.staged,
  name: row.name,
  contentType: row.content_type,
  bytes: row.bytes,
  digest: row.digest,
  state: row.state,
  attempts: row.attempts,
  nextTryAt: row.next_try_at,
  queuedAt: row.queued_at,
});

const list = () =>
  store.use(
    async (db) => (await db.getAllAsync<Row>('SELECT * FROM upload ORDER BY queued_at, rowid')).map(read),
    [] as QueuedUpload[],
  );

const find = (id: string) =>
  store.use(async (db) => {
    const row = await db.getFirstAsync<Row>('SELECT * FROM upload WHERE id = ?', id);
    return row ? read(row) : null;
  }, null);

async function run(sql: string, ...params: (string | number | null)[]): Promise<void> {
  await store.use(async (db) => {
    await db.runAsync(sql, ...params);
  }, undefined);
  changed();
}

/** Inserts the rows of one record's files. The caller keeps them with whatever declares them. */
export async function insert(
  db: { runAsync(sql: string, ...params: (string | number)[]): Promise<unknown> },
  recordId: string,
  files: StagedFile[],
  pairing: Pairing,
  state: UploadState,
): Promise<void> {
  for (const file of files) {
    await db.runAsync(
      `INSERT INTO upload (id, record_id, installation_id, staged, name, content_type, bytes, digest, state, queued_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      file.id,
      recordId,
      pairing.installationId,
      file.id,
      file.name,
      file.contentType,
      file.bytes,
      file.digest,
      state,
      Date.now(),
    );
  }
}

/** Forgets a file here: it has arrived, or the owner gave it up. */
async function remove(id: string): Promise<void> {
  const item = await find(id);
  if (!item) return;
  await run('DELETE FROM upload WHERE id = ?', id);
  progress.delete(item.staged);
  await native.removeStaged(item.staged).catch(() => undefined);
}

/**
 * Queues files for a record the computer has, once it has taken the change that declares them. If it
 * does not, the copies stay with whoever chose them.
 */
async function declare(
  recordId: string,
  files: StagedFile[],
  pairing: Pairing,
  command: () => Promise<unknown>,
): Promise<void> {
  await store.use((db) => insert(db, recordId, files, pairing, 'declaring'), undefined);
  changed();
  try {
    await command();
  } catch (error) {
    for (const file of files) await run('DELETE FROM upload WHERE id = ?', file.id);
    throw error;
  }
  await run(`UPDATE upload SET state = 'pending' WHERE record_id = ? AND state = 'declaring'`, recordId);
}

const retry = (id: string) =>
  run(
    `UPDATE upload SET state = 'pending', attempts = 0, next_try_at = 0 WHERE id = ? AND state IN ('pending', 'paused', 'review', 'held')`,
    id,
  );

const park = (id: string, state: 'review') => run('UPDATE upload SET state = ? WHERE id = ?', state, id);

/** What to do after a send failed. Returns whether the rest should wait too. */
async function failed(item: QueuedUpload, error: unknown): Promise<boolean> {
  progress.delete(item.staged);
  const code = error instanceof ApiError ? error.code : (error as { code?: string }).code;
  const status = error instanceof ApiError ? error.status : 0;
  // Away, unpaired, or in another history than the link holds: it waits as long as it takes.
  if (code === 'unreachable' || code === 'certificate_mismatch' || code === 'epoch_mismatch') return true;
  if (error instanceof ApiError && (status === 0 || status === 401)) return true;

  if (code && storageCodes.includes(code)) {
    await run('UPDATE upload SET next_try_at = ? WHERE id = ?', Date.now() + longestDelayMs, item.id);
    return true;
  }

  // The owner took it off the record elsewhere, or it was never declared.
  if (code === 'file.removed' || (status === 404 && item.state === 'declaring')) {
    await remove(item.id);
    return false;
  }

  if (
    code === 'file.unreadable' ||
    (status >= 400 && status < 500 && status !== 429 && code !== 'upload.digest_mismatch')
  ) {
    await park(item.id, 'review');
    return false;
  }

  const attempts = item.attempts + 1;
  const delay = Math.min(firstDelayMs * 2 ** (attempts - 1), longestDelayMs);
  await run(
    'UPDATE upload SET state = ?, attempts = ?, next_try_at = ? WHERE id = ?',
    attempts >= failuresBeforePausing ? 'paused' : 'pending',
    attempts,
    Date.now() + delay,
    item.id,
  );
  return false;
}

/** Reserves, sends the parts the computer lacks, and asks it to check and keep the file. */
async function send(link: HostLink, item: QueuedUpload): Promise<void> {
  const headers = { 'If-Omnethry-Epoch': link.pairing.epoch };
  const status = await call(
    link.client.POST('/api/v1/uploads', {
      body: { attachmentId: item.id, bytes: item.bytes, digest: item.digest },
      headers,
    }),
  );
  // Kept or held back already.
  if (status.state !== 'pending') return remove(item.id);

  const key = await vault.storeKey();
  if (!key) throw new ApiError(0, 'host.unreachable');
  const target = await link.target(`/api/v1/uploads/${status.uploadId!}/parts/`);
  progress.set(item.staged, 0);
  changed();
  const reply = await native.uploadFile(
    item.staged,
    key,
    target.url,
    target.headers,
    status.partBytes!,
    status.parts ?? [],
    target.pin,
  );
  if (reply.status !== 204) {
    if (reply.status === 401) link.stale();
    const problem = JSON.parse(reply.body || '{}') as { code?: string };
    throw new ApiError(reply.status, problem.code ?? 'server.error');
  }

  await call(
    link.client.POST('/api/v1/uploads/{id}/complete', { params: { path: { id: status.uploadId! } }, headers }),
  );
  await remove(item.id);
}

/**
 * Keeps the app running while files go up. Android only allows this to begin while the app is in
 * front, so it is asked for as the owner saves, before there is anything to send.
 */
export const startNotice = () => native.startUploadNotice(t('phone.upload.notice'));
export const stopNotice = () => native.stopUploadNotice();

/** Sends what is waiting, oldest first, except the files of captures not yet stored. */
export async function pass(link: HostLink, unsent: ReadonlySet<string>): Promise<void> {
  let noticed = false;
  const progressed = native.addListener('onUpload', ({ id, sent }) => {
    // Named for the encrypted copy, which is the attachment's ID until it is submitted anew.
    progress.set(id, sent);
    changed();
  });
  try {
    for (const { id } of await list()) {
      if (link.closed) return;
      const item = await find(id);
      const due =
        item?.state === 'pending' || (item?.state === 'declaring' && Date.now() - item.queuedAt > declaringMs);
      if (!item || !due || unsent.has(item.recordId) || item.nextTryAt > Date.now()) continue;
      if (item.installationId !== link.pairing.installationId) {
        await park(item.id, 'review');
        continue;
      }

      if (!noticed) {
        noticed = true;
        startNotice();
      }
      try {
        await send(link, item);
      } catch (error) {
        if (await failed(item, error)) return;
      }
    }
  } finally {
    progressed.remove();
    progress.clear();
    changed();
  }
}

/** Deletes encrypted copies that nothing waits to send, left by an app that was stopped. */
async function sweep(): Promise<void> {
  const [kept, rows] = await Promise.all([native.stagedFiles(), list()]);
  const wanted = new Set(rows.map((row) => row.staged));
  await Promise.all(kept.filter((name) => !wanted.has(name)).map((name) => native.removeStaged(name)));
}

export const uploads = {
  list,
  declare,
  retry,
  remove,
  sweep,
  startNotice,
  stopNotice,
  /** Bytes sent of a file on its way, if it is, by the name of its copy. */
  sent: (staged: string) => progress.get(staged),
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
