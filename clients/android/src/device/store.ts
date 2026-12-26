import * as SQLite from 'expo-sqlite';
import { native } from './native';
import { vault } from './vault';

const name = 'omnethry.db';

/** The encrypted database cannot be opened: its key is gone or it is not ours. */
export class StoreUnreadable extends Error {}

let opened: Promise<SQLite.SQLiteDatabase> | null = null;
// Set once the data is destroyed, so that nothing still on its way brings it back.
let destroyed = false;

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
    await database.execAsync('CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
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
    await database();
  },

  async read<T>(key: string): Promise<T | null> {
    if (destroyed) return null;
    const row = await (await database()).getFirstAsync<{ value: string }>('SELECT value FROM cache WHERE key = ?', key);
    return row ? (JSON.parse(row.value) as T) : null;
  },

  async write(key: string, value: unknown): Promise<void> {
    if (destroyed) return;
    await (
      await database()
    ).runAsync(
      'INSERT INTO cache (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value),
    );
  },

  async clearCache(): Promise<void> {
    if (destroyed) return;
    await (await database()).execAsync('DELETE FROM cache');
  },

  /** Removes the database and its key. */
  async destroy(): Promise<void> {
    destroyed = true;
    const current = opened;
    opened = null;
    if (current) await current.then((db) => db.closeAsync()).catch(() => undefined);
    // There may be no database yet.
    await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
    await vault.forgetStoreKey();
  },
};
