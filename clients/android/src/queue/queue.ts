/**
 * Captures the computer has not confirmed. Only new captures are ever queued. Each keeps the command
 * it was made with, for the installation and history it was made for, and is never moved to another.
 * Its files wait apart and follow it, in `uploads`.
 */
import { ApiError, type components } from '@omnethry/contracts';
import type { FileDeclaration } from '@omnethry/contracts/files';
import type { HostLink } from '../device/link';
import { native, type StagedFile } from '../device/native';
import { store } from '../device/store';
import type { Pairing } from '../device/vault';
import { t } from '../i18n';
import * as files from './uploads';

export type CaptureSource = components['schemas']['CaptureSource'];

export interface CapturePayload {
  text: string;
  source: CaptureSource;
  capturedAt: string;
  sourceTitle: string | null;
  sourceApp: string | null;
  /** Names the record where nothing was written. */
  title?: string;
  files?: FileDeclaration[];
  projectId?: string;
  due?: string;
  restricted?: boolean;
}

export interface Draft {
  text: string;
  source: CaptureSource;
  sourceTitle?: string | null;
  sourceApp?: string | null;
  files?: StagedFile[];
  projectId?: string;
  due?: string;
  restricted?: boolean;
}

/**
 * `pending` sends by itself, `paused` failed too often, `review` was refused or belongs to an
 * earlier history, and `held` was kept when a pairing ended. Only the owner moves the last three.
 */
export type QueueState = 'pending' | 'paused' | 'review' | 'held';

export type ReviewReason = 'expired' | 'epoch' | 'installation' | 'rejected' | 'conflict';

export interface QueuedCapture {
  /** The record's ID on the computer, which makes a repeat recognisable. */
  id: string;
  commandId: string;
  occurredAt: string;
  installationId: string;
  epoch: string;
  payload: CapturePayload;
  state: QueueState;
  reason: ReviewReason | null;
  attempts: number;
  nextTryAt: number;
  /** It was sent and no answer came, so the receipt is asked for before sending again. */
  uncertain: boolean;
}

export const longestText = 50_000;
const longestTitle = 500;
const longestApp = 100;
const failuresBeforePausing = 5;
const firstDelayMs = 5_000;
const longestDelayMs = 5 * 60_000;

interface Row {
  id: string;
  command_id: string;
  occurred_at: string;
  installation_id: string;
  epoch: string;
  payload: string;
  state: QueueState;
  reason: ReviewReason | null;
  attempts: number;
  next_try_at: number;
  uncertain: number;
}

const listeners = new Set<() => void>();
// Those the computer has confirmed since the app started, as opposed to those discarded.
const stored = new Set<string>();
let sending: string | null = null;

function changed(): void {
  for (const listener of listeners) listener();
}

const read = (row: Row): QueuedCapture => ({
  id: row.id,
  commandId: row.command_id,
  occurredAt: row.occurred_at,
  installationId: row.installation_id,
  epoch: row.epoch,
  payload: JSON.parse(row.payload) as CapturePayload,
  state: row.state,
  reason: row.reason,
  attempts: row.attempts,
  nextTryAt: row.next_try_at,
  uncertain: row.uncertain === 1,
});

/** At most `limit` characters, and never half of one. */
function cut(value: string | null | undefined, limit: number): string | null {
  const text = value?.replaceAll('\0', '').trim();
  if (!text) return null;
  if (text.length <= limit) return text;
  const code = text.charCodeAt(limit - 1);
  return text.slice(0, code >= 0xd800 && code < 0xdc00 ? limit - 1 : limit);
}

/** Set when a capture was stored without the project chosen for it, until the owner has read that. */
const unfiledKey = 'capture.unfiled';
/** Set when something typed here went with a record deleted for good, until the owner has been told. */
const removedKey = 'purge.removed';

async function noteRemoved(): Promise<void> {
  await store.write(removedKey, true);
  changed();
}

const list = () =>
  store.use(
    async (db) => (await db.getAllAsync<Row>('SELECT * FROM capture ORDER BY queued_at, rowid')).map(read),
    [] as QueuedCapture[],
  );

const find = (id: string) =>
  store.use(async (db) => {
    const row = await db.getFirstAsync<Row>('SELECT * FROM capture WHERE id = ?', id);
    return row ? read(row) : null;
  }, null);

/** How many things the computer lacks: captures, and records still waiting for files. */
const count = () =>
  store.use(
    async (db) =>
      (
        await db.getFirstAsync<{ n: number }>(
          `SELECT (SELECT COUNT(*) FROM capture)
             + (SELECT COUNT(DISTINCT record_id) FROM upload WHERE record_id NOT IN (SELECT id FROM capture)) AS n`,
        )
      )?.n ?? 0,
    0,
  );

async function run(sql: string, ...params: (string | number | null)[]): Promise<void> {
  await store.use(async (db) => {
    await db.runAsync(sql, ...params);
  }, undefined);
  changed();
}

const remove = (id: string) => run('DELETE FROM capture WHERE id = ?', id);

/** The owner gave a capture up, and its files with it. */
async function discard(id: string): Promise<void> {
  for (const file of await files.uploads.list()) if (file.recordId === id) await files.uploads.remove(file.id);
  await remove(id);
}

// Only what is still pending: the pairing may have ended while it was being sent.
const review = (id: string, reason: ReviewReason) =>
  run(`UPDATE capture SET state = 'review', reason = ?, uncertain = 0 WHERE id = ? AND state = 'pending'`, reason, id);

/** Keeps a new capture. It is durable once this returns, and only then may the phone say so. */
async function add(draft: Draft, pairing: Pairing): Promise<string> {
  const text = draft.text.replaceAll('\0', '');
  const attached = draft.files ?? [];
  if ((!text.trim() && !attached.length) || text.length > longestText) throw new Error('capture.invalid');

  const now = new Date().toISOString();
  const payload: CapturePayload = {
    text,
    source: draft.source,
    capturedAt: now,
    sourceTitle: cut(draft.sourceTitle, longestTitle),
    sourceApp: cut(draft.sourceApp, longestApp),
    projectId: draft.projectId,
    due: draft.due,
    restricted: draft.restricted,
  };
  if (attached.length) {
    payload.files = attached.map(files.declaration);
    if (!text.trim()) {
      const pictures = attached.some((file) => file.contentType !== 'application/pdf');
      payload.title = t(pictures ? 'file.title.photo' : 'file.title.pdf');
    }
  }
  const id = native.randomUuid();
  const kept = await store.use(async (db) => {
    // Together, so that a capture is never kept without its files, nor files without their capture.
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO capture (id, command_id, occurred_at, installation_id, epoch, payload, state, queued_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
        id,
        native.randomUuid(),
        now,
        pairing.installationId,
        pairing.epoch,
        JSON.stringify(payload),
        Date.now(),
      );
      await files.insert(db, id, attached, pairing, 'pending');
    });
    return true;
  }, false);
  // The pairing ended while this was being typed.
  if (!kept) throw new Error('capture.not_paired');
  changed();
  return id;
}

/** The pairing ended: nothing is sent by itself again. Returns how many are kept. */
async function hold(): Promise<number> {
  await run(`UPDATE capture SET state = 'held', reason = NULL, attempts = 0, next_try_at = 0`);
  await run(`UPDATE upload SET state = 'held', attempts = 0, next_try_at = 0`);
  return count();
}

/** The owner asked for a waiting or paused capture to be tried now. It is the same submission. */
const retry = (id: string) =>
  run(
    `UPDATE capture SET state = 'pending', attempts = 0, next_try_at = 0 WHERE id = ? AND state IN ('pending', 'paused')`,
    id,
  );

/**
 * The owner asked for a kept or refused capture to be sent: a new command for the computer as it is
 * now, with the same record ID so that one already there is not stored twice. Never for another
 * installation. Returns whether it may be sent.
 */
async function resubmit(id: string, pairing: Pairing, asNew = false): Promise<boolean> {
  const item = await find(id);
  if (!item || item.installationId !== pairing.installationId) return false;
  const recordId = asNew ? native.randomUuid() : id;
  const payload = { ...item.payload };
  if (asNew && payload.files) {
    // A record of its own needs files of its own. The encrypted copies stay where they are.
    const renamed = payload.files.map((file) => ({ ...file, id: native.randomUuid() }));
    for (const [at, file] of payload.files.entries()) {
      await run('UPDATE upload SET id = ? WHERE id = ?', renamed[at].id, file.id);
    }
    payload.files = renamed;
  }
  await run(
    "UPDATE upload SET record_id = ?, state = 'pending', attempts = 0, next_try_at = 0 WHERE record_id = ?",
    recordId,
    id,
  );
  await run(
    `UPDATE capture SET id = ?, command_id = ?, occurred_at = ?, epoch = ?, payload = ?, state = 'pending',
       reason = NULL, attempts = 0, next_try_at = 0, uncertain = 0 WHERE id = ?`,
    recordId,
    native.randomUuid(),
    new Date().toISOString(),
    pairing.epoch,
    JSON.stringify(payload),
    id,
  );
  return true;
}

/** What to do after a send failed. Returns whether the rest should wait too. */
async function failed(item: QueuedCapture, error: unknown): Promise<boolean> {
  const failure = error instanceof ApiError ? error : null;
  // Away, or the pairing is gone: not the capture's fault, and it waits as long as it takes.
  if (failure && (failure.status === 0 || failure.status === 401)) return true;
  // The computer's disk is full: that passes, and counts against nothing.
  if (failure && files.storageCodes.includes(failure.code)) {
    await run('UPDATE capture SET next_try_at = ? WHERE id = ?', Date.now() + longestDelayMs, item.id);
    return true;
  }

  // It arrived, and was since deleted for good: nothing of it is kept here either.
  if (failure?.code === 'record.purged') {
    await discard(item.id);
    await noteRemoved();
    return false;
  }

  if (failure && failure.status < 500 && failure.status !== 429) {
    await review(
      item.id,
      failure.code === 'epoch_mismatch'
        ? 'epoch'
        : failure.code === 'command.expired'
          ? 'expired'
          : failure.code === 'record.id_in_use'
            ? 'conflict'
            : 'rejected',
    );
    return false;
  }

  const attempts = item.attempts + 1;
  const backoff = Math.min(firstDelayMs * 2 ** (attempts - 1), longestDelayMs);
  // Spread out, and never sooner than the computer asked.
  const delay = Math.max(backoff * (0.75 + Math.random() / 2), (failure?.retryAfterSeconds ?? 0) * 1000);
  await run(
    `UPDATE capture SET state = ?, attempts = ?, next_try_at = ? WHERE id = ? AND state = 'pending'`,
    attempts >= failuresBeforePausing ? 'paused' : 'pending',
    attempts,
    Math.round(Date.now() + delay),
    item.id,
  );
  return true;
}

/** Sends one capture and, once the computer has it, forgets it here. */
async function send(link: HostLink, item: QueuedCapture): Promise<void> {
  const done = async () => {
    stored.add(item.id);
    await remove(item.id);
  };
  if (item.uncertain && (await link.hasReceipt(item.commandId, item.epoch))) return done();

  // Written before the request leaves, so that an app killed mid-way asks first next time.
  await run('UPDATE capture SET uncertain = 1 WHERE id = ?', item.id);
  const receipt = await link.command('capture.create', item.payload, {
    subjectId: item.id,
    commandId: item.commandId,
    occurredAt: item.occurredAt,
    epoch: item.epoch,
  });
  // Kept, so that it is said even if nobody was looking when the capture arrived.
  if (receipt.warnings?.includes('capture.project_unavailable')) await store.write(unfiledKey, true);
  await done();
}

async function pass(link: HostLink): Promise<void> {
  for (const { id } of await list()) {
    if (link.closed) return;
    // Read again: the owner may have discarded it, or the pairing ended, while others were sent.
    const item = await find(id);
    if (item?.state !== 'pending') continue;
    if (item.installationId !== link.pairing.installationId) {
      await review(item.id, 'installation');
      continue;
    }
    if (item.epoch !== link.pairing.epoch) {
      await review(item.id, 'epoch');
      continue;
    }
    if (item.nextTryAt > Date.now()) continue;

    sending = item.id;
    changed();
    try {
      await send(link, item);
    } catch (error) {
      if (await failed(item, error)) return;
    } finally {
      sending = null;
      changed();
    }
  }
  if (!link.closed) await files.pass(link, new Set((await list()).map((item) => item.id)));
}

let draining: Promise<void> | null = null;
let again: HostLink | null = null;

/**
 * Sends what is waiting, oldest first. Call only once the computer has just shown it is the paired
 * installation, in the history the link holds. One runs at a time.
 */
function drain(link: HostLink): Promise<void> {
  if (draining) {
    again = link;
    return draining;
  }
  draining = (async () => {
    let next: HostLink | null = link;
    while (next) {
      again = null;
      await pass(next);
      next = again;
    }
  })().finally(() => {
    draining = null;
    files.stopNotice();
  });
  return draining;
}

// What the computer was last told, and about which pairing and history.
let reported = '';

/** Tells the computer how many are still waiting, so the owner sees it before unpairing. */
async function report(link: HostLink): Promise<void> {
  const waiting = await count();
  const telling = `${link.pairing.deviceId} ${link.pairing.epoch} ${waiting}`;
  if (link.closed || reported === telling) return;
  try {
    await link.reportPending(waiting);
    reported = telling;
  } catch {
    // The next contact will tell it.
  }
}

export const queue = {
  /** Whether a capture was stored without its project and the owner has not yet read so. */
  async unfiled(): Promise<boolean> {
    return (await store.read<boolean>(unfiledKey)) === true;
  },
  async seenUnfiled(): Promise<void> {
    await store.write(unfiledKey, false);
    changed();
  },
  add,
  list,
  count,
  hold,
  retry,
  resubmit,
  drain,
  report,
  discard,
  noteRemoved,
  async removed(): Promise<boolean> {
    return (await store.read<boolean>(removedKey)) === true;
  },
  async dismissRemoved(): Promise<void> {
    await store.forget(removedKey);
    changed();
  },
  wasStored: (id: string) => stored.has(id),
  /** The capture being sent at this moment. */
  sending: () => sending,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    const stop = files.uploads.subscribe(listener);
    return () => {
      listeners.delete(listener);
      stop();
    };
  },
};
