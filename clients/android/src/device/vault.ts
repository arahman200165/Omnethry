import * as SecureStore from 'expo-secure-store';

/** What this phone holds to reach its host and sign in. */
export interface Pairing {
  deviceId: string;
  refreshToken: string;
  pin: string;
  addresses: string[];
  installationId: string;
  epoch: string;
}

export interface LockSettings {
  enabled: boolean;
  afterSeconds: number;
}

export const defaultLock: LockSettings = { enabled: true, afterSeconds: 60 };

const keys = { pairing: 'omnethry.pairing', store: 'omnethry.storeKey', lock: 'omnethry.lock' };

async function read<T>(key: string): Promise<T | null> {
  const value = await SecureStore.getItemAsync(key);
  return value ? (JSON.parse(value) as T) : null;
}

const write = (key: string, value: unknown) => SecureStore.setItemAsync(key, JSON.stringify(value));

/** Secrets, encrypted by a key that stays in the Android Keystore. */
export const vault = {
  pairing: () => read<Pairing>(keys.pairing),
  savePairing: (pairing: Pairing) => write(keys.pairing, pairing),
  storeKey: () => read<string>(keys.store),
  saveStoreKey: (key: string) => write(keys.store, key),
  lock: async () => (await read<LockSettings>(keys.lock)) ?? defaultLock,
  saveLock: (settings: LockSettings) => write(keys.lock, settings),
  forgetStoreKey: () => SecureStore.deleteItemAsync(keys.store),
  /** Forgets the sign-in, and keeps the database key and lock for what has not been sent. */
  forgetPairing: () => SecureStore.deleteItemAsync(keys.pairing),
  async clear(): Promise<void> {
    await Promise.all(Object.values(keys).map((key) => SecureStore.deleteItemAsync(key)));
  },
};
