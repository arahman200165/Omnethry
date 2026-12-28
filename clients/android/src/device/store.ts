import * as SQLite from 'expo-sqlite';
import { native } from './native';
import { vault } from './vault';

const name = 'omnethry.db';

/** The encrypted database cannot be opened: its key is gone or it is not ours. */
export class StoreUnreadable extends Error {}

/** One entry for each version of the schema, applied in order and never changed. */
const migrations = [
  'CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
  `CREATE TABLE capture (
     id TEXT PRIMARY KEY,
     command_id TEXT NOT NULL,
     occurred_at TEXT NOT NULL,
     installation_id TEXT NOT NULL,
     epoch TEXT NOT NULL,
     payload TEXT NOT NULL,
     state TEXT NOT NULL,
     reason TEXT,
     attempts INTEGER NOT NULL DEFAULT 0,
     next_try_at INTEGER NOT NULL DEFAULT 0,
     uncertain INTEGER NOT NULL DEFAULT 0,
     queued_at INTEGER NOT NULL
   );`,
  // Note text the computer does not have. Not part of the cache: it outlives an epoch and a pairing.
  `CREATE TABLE draft (
     note_id TEXT PRIMARY KEY,
     installation_id TEXT NOT NULL,
     epoch TEXT NOT NULL,
     version INTEGER NOT NULL,
     title TEXT NOT NULL,
     body TEXT NOT NULL,
     tags TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );`,
  // Files the computer does not have the bytes of. The bytes are kept apart, encrypted.
  `CREATE TABLE upload (
     id TEXT PRIMARY KEY,
     record_id TEXT NOT NULL,
     installation_id TEXT NOT NULL,
     staged TEXT NOT NULL,
     name TEXT NOT NULL,
     content_type TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     digest TEXT NOT NULL,
     state TEXT NOT NULL,
     attempts INTEGER NOT NULL DEFAULT 0,
     next_try_at INTEGER NOT NULL DEFAULT 0,
     queued_at INTEGER NOT NULL
   );`,
  'ALTER TABLE draft ADD COLUMN restricted INTEGER NOT NULL DEFAULT 0;',
];

let opened: Promise<SQLite.SQLiteDatabase> | null = null;
// Set once the data is destroyed, so that nothing still on its way brings it back.
let destroyed = false;
// Set once a pairing has ended but captures are kept: nothing of the computer's is cached again.
let sealed = false;

async function migrate(database: SQLite.SQLiteDatabase): Promise<void> {
  const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  for (let version = row?.user_version ?? 0; version < migrations.length; version++) {
    await database.execAsync(`BEGIN; ${migrations[version]} PRAGMA user_version = ${version + 1}; COMMIT;`);
  }
}

async function open(): Promise<SQLite.SQLiteDatabase> {
  let key = await vault.storeKey();
  if (!key) {
    key = native.randomHex(32);
    await vault.saveStoreKey(key);
  }

  const database = await SQLite.openDatabaseAsync(name);
  try {
    // A raw key, so no time goes on deriving one from it.
    await database.execAsync(`PRAGMA key = "x'${key}'"`);
    // Without SQLCipher this pragma says nothing, and the data would be written in the clear.
    if (!(await database.getFirstAsync('PRAGMA cipher_version'))) throw new StoreUnreadable();
    await migrate(database);
  } catch {
    await database.closeAsync();
    throw new StoreUnreadable();
  }
  return database;
}

function database(): Promise<SQLite.SQLiteDatabase> {
  opened ??= open().catch((error: unknown) => {
    opened = null;
    throw error;
  });
  return opened;
}

/** The phone's local data. Everything here is encrypted at rest. */
export const store = {
  /** Opens the database, which fails closed if it cannot be read. */
  async check(): Promise<void> {
    destroyed = false;
    sealed = false;
    await database();
  },

  /** Runs against the database, or answers `gone` once it has been destroyed. */
  async use<T>(work: (database: SQLite.SQLiteDatabase) => Promise<T>, gone: T): Promise<T> {
    if (destroyed) return gone;
    return work(await database());
  },

  async read<T>(key: string): Promise<T | null> {
    return store.use(async (db) => {
      const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM cache WHERE key = ?', key);
      return row ? (JSON.parse(row.value) as T) : null;
    }, null);
  },

  async write(key: string, value: unknown): Promise<void> {
    if (sealed) return;
    await store.use(async (db) => {
      await db.runAsync(
        'INSERT INTO cache (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        key,
        JSON.stringify(value),
      );
    }, undefined);
  },

  async forget(key: string): Promise<void> {
    await store.use(async (db) => {
      await db.runAsync('DELETE FROM cache WHERE key = ?', key);
    }, undefined);
  },

  async clearCache(): Promise<void> {
    await store.use((db) => db.execAsync('DELETE FROM cache'), undefined);
  },

  /** Drops everything that came from the computer and keeps what has not reached it. */
  async sealCache(): Promise<void> {
    sealed = true;
    await store.clearCache();
    await native.clearViewed().catch(() => undefined);
  },

  /** Removes the database and its key, and the files kept under it. */
  async destroy(): Promise<void> {
    destroyed = true;
    const current = opened;
    opened = null;
    if (current) await current.then((db) => db.closeAsync()).catch(() => undefined);
    // There may be no database yet.
    await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
    await vault.forgetStoreKey();
    await native.clearStaged().catch(() => undefined);
    await native.clearViewed().catch(() => undefined);
  },
};
