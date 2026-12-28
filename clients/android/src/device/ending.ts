/**
 * What happens to this phone's data when a pairing ends, from the app or from the background task.
 * Only a deliberate revocation, or the owner saying so here, deletes captures that were not sent and
 * text of notes that was not saved.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { drafts } from '../notes/drafts';
import { queue } from '../queue/queue';
import { unschedule } from '../schedule';
import { native } from './native';
import { store } from './store';
import { vault } from './vault';

/**
 * `revoked`: unpaired from elsewhere, on purpose. `ended`: any other way the computer stopped
 * knowing this phone. `keep` and `delete`: the owner unpaired it here and chose.
 */
export type Ending = 'revoked' | 'ended' | 'keep' | 'delete';

export interface Ended {
  how: Ending;
  /** Captures kept on the phone. */
  held: number;
  /** Notes with unsaved text kept on the phone. */
  drafts: number;
}

interface Listener {
  /** Before anything is removed: whatever serves the pairing must stop. */
  starting(): void;
  ended(ended: Ended): void;
}

const noticeKey = 'omnethry.ended';

/**
 * Why the computer stopped knowing this phone, kept until it is paired again. A pairing can end while
 * the app is closed, and the owner still has to be told where their captures went. Nothing secret.
 */
export const lastEnding = {
  read: async () => (await AsyncStorage.getItem(noticeKey)) as 'revoked' | 'ended' | null,
  forget: () => AsyncStorage.removeItem(noticeKey),
};

const listeners = new Set<Listener>();
let leaving = false;
let running: Promise<void> | null = null;

async function finish(how: Ending): Promise<void> {
  for (const listener of listeners) listener.starting();
  let held = 0;
  let notes = 0;
  if (how === 'ended' || how === 'keep') {
    // If they cannot be counted, they are kept.
    held = await queue.hold().catch(() => -1);
    notes = await drafts.count().catch(() => -1);
  }

  if (held === 0 && notes === 0) {
    await store.destroy();
    await vault.clear();
  } else {
    await store.sealCache().catch(() => undefined);
    await vault.forgetPairing();
  }
  // What the owner chose here needs no explaining later.
  if (how === 'revoked' || how === 'ended') await AsyncStorage.setItem(noticeKey, how);
  else await lastEnding.forget();
  await native.deleteDeviceKey();
  await native.deleteFingerprintKey();
  // Nothing from the computer goes on being said.
  native.clearReminders();
  await unschedule();
  for (const listener of listeners) listener.ended({ how, held: Math.max(held, 0), drafts: Math.max(notes, 0) });
}

function end(how: Ending): Promise<void> {
  running ??= finish(how).finally(() => (running = null));
  return running;
}

export const ending = {
  end,
  /** The computer no longer knows this phone. */
  async byHost(how: 'revoked' | 'ended'): Promise<void> {
    // While this phone is unpairing itself, that is no news.
    if (!leaving) await end(how);
  },
  setLeaving(value: boolean): void {
    leaving = value;
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
