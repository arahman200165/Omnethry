/**
 * Drops what this phone still holds of records the computer has deleted for good, and puts out of
 * sight what it has since made restricted. Asked when the computer is back in reach and from the
 * background, so that a phone that was away catches up.
 */
import { call } from '@omnethry/contracts';
import { forgetViewed } from '../files/viewed';
import { drafts } from '../notes/drafts';
import { noteSessions } from '../notes/sessions';
import { queue } from '../queue/queue';
import { uploads } from '../queue/uploads';
import { syncReminders } from '../today/notify';
import type { HostLink } from './link';
import { native } from './native';
import { store } from './store';

/** When the computer last deleted anything for good, as far as this phone has acted on it. */
const seenKey = 'purge.seen';

/** How many records one question can be about. */
const largest = 1000;

/** The records named in something kept to be read while the computer is away. */
const named = (kept: unknown) =>
  [...JSON.stringify(kept ?? null).matchAll(/"(?:id|recordId|projectId)":"([0-9a-f-]{36})"/g)].map((match) => match[1]);

let running: Promise<void> | null = null;
let again = false;

async function drop(link: HostLink): Promise<void> {
  const here = link.pairing.installationId;
  const notes = (await drafts.list()).filter((draft) => draft.installationId === here);
  const files = (await uploads.list()).filter((file) => file.installationId === here);
  const captures = (await queue.list()).filter((capture) => capture.installationId === here);
  const cached = {
    today: named(await store.read('today')),
    projects: named(await store.read('projects')),
  };
  // What the owner typed comes first, should there ever be more than one question can hold.
  const held = [
    ...new Set([
      ...notes.map((draft) => draft.noteId),
      ...noteSessions.ids(),
      ...captures.map((capture) => capture.id),
      ...files.map((file) => file.recordId),
      ...cached.today,
      ...cached.projects,
    ]),
  ].slice(0, largest);

  const check = await call(link.client.POST('/api/v1/records/purge-check', { body: { ids: held } }));
  const purged = new Set(check.purged);
  const restricted = new Set(check.restricted);

  let lost = false;
  const drafted = new Set(notes.map((draft) => draft.noteId));
  for (const noteId of new Set([...drafted, ...noteSessions.ids()])) {
    if (purged.has(noteId)) {
      lost ||= drafted.has(noteId);
      await noteSessions.discard(noteId);
    } else if (restricted.has(noteId)) {
      await noteSessions.mark(noteId, true);
    }
  }
  for (const capture of captures) {
    if (!purged.has(capture.id)) continue;
    lost = true;
    await queue.discard(capture.id);
  }
  for (const file of files) {
    if (purged.has(file.recordId)) await uploads.remove(file.id);
  }
  for (const key of ['today', 'projects'] as const) {
    if (cached[key].some((id) => purged.has(id) || restricted.has(id))) await store.forget(key);
  }

  // Anything deleted since the last time may be in what is kept under no record's name.
  if (check.latest && check.latest !== (await store.read(seenKey))) {
    await store.forget('today');
    await store.forget('projects');
    // Searches may have been typed to find what is gone. Keeping them stays turned on.
    const recent = await store.read<{ list: string[] | null }>('recent-searches');
    if (recent?.list?.length) await store.write('recent-searches', { list: [] });
    await forgetViewed();
    // Alarms are set again from what the computer still has.
    native.clearReminders();
    await syncReminders(link);
    await store.write(seenKey, check.latest);
  }

  if (lost) await queue.noteRemoved();
}

/**
 * One at a time, and once more if asked meanwhile, as what was deleted may have been deleted after
 * the question left. A computer that cannot be asked is asked again later.
 */
export function dropPurged(link: HostLink): Promise<void> {
  if (running) {
    again = true;
    return running;
  }

  running = (async () => {
    do {
      again = false;
      await drop(link);
    } while (again);
  })()
    .catch(() => undefined)
    .finally(() => (running = null));
  return running;
}
