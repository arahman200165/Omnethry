import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { NoteDraft } from '@omnethry/contracts/note-sync';
import { Session } from './session';

const flag = 'omnethry.drafts';
const database = 'omnethry-drafts';
const table = 'drafts';
export const draftLifetimeMs = 7 * 24 * 60 * 60 * 1000;

/** A draft as it is stored. Each editor writes its own, so that two tabs never share one. */
export interface KeptDraft extends NoteDraft {
  key: string;
  savedAt: number;
}

interface Stored {
  key: string;
  noteId: string;
  savedAt: number;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

/**
 * Unsaved note text kept in this browser, only if the owner turned it on. It is encrypted with a
 * key the host gives to an unlocked session, so a locked or signed-out browser cannot read it.
 */
@Injectable({ providedIn: 'root' })
export class DraftStore {
  private readonly session = inject(Session);
  private readonly on = signal(readFlag());
  private secret: Promise<CryptoKey> | null = null;
  private readonly refused = signal(false);

  readonly enabled = this.on.asReadonly();
  /** A draft could not be stored, so the text is only in this tab. */
  readonly failing = this.refused.asReadonly();

  constructor() {
    effect(() => {
      // Asked for again after a lock or a new sign-in. Fetched ahead of need, so that a draft can
      // still be written once the host has gone.
      const shell = this.session.view() === 'shell';
      const on = this.on();
      untracked(() => {
        if (!shell) this.secret = null;
        else if (on) void this.cryptoKey().catch(() => undefined);
      });
    });
    // Signing out throws stored drafts away, and so does a host with no owner.
    effect(() => {
      if (this.session.signOuts() > 0 || this.session.view() === 'setup') untracked(() => void this.clear());
    });
    // Turned on or off in another tab.
    addEventListener('storage', (event) => {
      if (event.key === flag || event.key === null) this.on.set(readFlag());
    });
  }

  async enable(on: boolean): Promise<void> {
    this.on.set(on);
    try {
      if (on) localStorage.setItem(flag, '1');
      else localStorage.removeItem(flag);
    } catch {
      this.on.set(false);
    }
    if (!on) await this.clear();
  }

  async put(draft: NoteDraft, key: string): Promise<void> {
    if (!this.on()) return;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plain = new TextEncoder().encode(JSON.stringify(draft));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.cryptoKey(), plain);
      const stored: Stored = { key, noteId: draft.noteId, savedAt: Date.now(), iv, data };
      await this.run('readwrite', (store) => store.put(stored));
      this.refused.set(false);
    } catch (error) {
      this.refused.set(true);
      throw error;
    }
  }

  /** With `savedAt`, only if nothing has been written there since it was read. */
  async delete(key: string, savedAt?: number): Promise<void> {
    await this.run('readwrite', (store) => {
      if (savedAt === undefined) return store.delete(key);
      const found = store.get(key);
      found.onsuccess = () => {
        if ((found.result as Stored | undefined)?.savedAt === savedAt) store.delete(key);
      };
      return found;
    });
  }

  /** The draft written last for a note. */
  async get(noteId: string): Promise<KeptDraft | undefined> {
    return (await this.all()).find((draft) => draft.noteId === noteId);
  }

  /** Every draft that can still be read, newest first. Old and unreadable ones are removed. */
  async all(): Promise<KeptDraft[]> {
    if (!this.on()) return [];
    const stored = await this.run<Stored[]>('readonly', (store) => store.getAll() as IDBRequest<Stored[]>);
    if (!stored?.length) return [];

    const secret = await this.cryptoKey();
    const drafts: KeptDraft[] = [];
    for (const { key, savedAt, iv, data } of stored.sort((x, y) => y.savedAt - x.savedAt)) {
      try {
        if (Date.now() - savedAt > draftLifetimeMs) throw new Error('expired');
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, secret, data);
        drafts.push({ ...(JSON.parse(new TextDecoder().decode(plain)) as NoteDraft), key, savedAt });
      } catch {
        // Expired, or written under a key the host no longer has.
        await this.delete(key, savedAt);
      }
    }

    return drafts;
  }

  /** How many are stored. A locked browser can tell this much. */
  async count(): Promise<number> {
    if (!this.on()) return 0;
    return (await this.run<number>('readonly', (store) => store.count())) ?? 0;
  }

  /** Set by the note editors once one has been opened, so that signing out can ask about them. */
  openEdits: () => boolean = () => false;

  /** Whether signing out would throw text away. */
  async hasUnsaved(): Promise<boolean> {
    return this.openEdits() || (await this.count().catch(() => 0)) > 0;
  }

  async clear(): Promise<void> {
    await this.run('readwrite', (store) => store.clear());
  }

  private cryptoKey(): Promise<CryptoKey> {
    this.secret ??= this.session.draftKey().then((value) => {
      const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
    });
    this.secret.catch(() => (this.secret = null));
    return this.secret;
  }

  private run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(database, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(table, { keyPath: 'key' });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const transaction = db.transaction(table, mode);
        const request = work(transaction.objectStore(table));
        transaction.oncomplete = () => {
          db.close();
          resolve(request.result as T);
        };
        transaction.onerror = () => {
          db.close();
          reject(transaction.error);
        };
      };
    });
  }
}

function readFlag(): boolean {
  try {
    return localStorage.getItem(flag) !== null;
  } catch {
    return false;
  }
}
