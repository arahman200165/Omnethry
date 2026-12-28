import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { ending } from './device/ending';
import { HostLink } from './device/link';
import { native } from './device/native';
import { dropPurged } from './device/purge';
import { store } from './device/store';
import { vault } from './device/vault';
import { drafts } from './notes/drafts';
import { queue } from './queue/queue';
import { sendTask } from './schedule';
import { checkTrash, notifying, notifyingTrash, syncReminders } from './today/notify';

/**
 * Sends what is waiting, drops what has been deleted for good and sets the phone's alarms, without
 * the app on screen.
 */
export async function sendInBackground(): Promise<void> {
  const pairing = await vault.pairing();
  if (!pairing) return;
  await store.check();
  const waiting = await queue.count();
  // Text and lists kept here may be of records since deleted.
  const holding = (await drafts.count()) > 0 || (await store.read('today')) !== null;
  if (waiting === 0 && !holding && !(await notifying()) && !(await notifyingTrash())) return;

  const link = new HostLink(native, pairing, {
    load: vault.pairing,
    // A renewal that outlives the pairing must not write it back.
    async save(next) {
      if (await vault.pairing()) await vault.savePairing(next);
    },
    unpaired: () => ending.byHost('ended'),
    revoked: () => ending.byHost('revoked'),
    // There is nobody to ask.
    askPassword: async () => false,
  });
  // Nothing is sent until the computer shows it is the same installation and history.
  const { state, epochChanged } = await link.check();
  if (epochChanged) {
    await store.clearCache();
    native.clearReminders();
  }
  if (state !== 'ready') return;
  // Before anything is sent, so that nothing of a deleted record goes back.
  await dropPurged(link);
  if (waiting > 0) {
    await queue.drain(link);
    await queue.report(link);
  }
  await syncReminders(link);
  await checkTrash(link);
}

// Defined as the bundle loads, which is all that has happened when Android starts the task.
TaskManager.defineTask(sendTask, async () => {
  try {
    await sendInBackground();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
