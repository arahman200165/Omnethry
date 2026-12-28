import AsyncStorage from '@react-native-async-storage/async-storage';
import type { HostLink } from '../device/link';
import { native } from '../device/native';
import { t } from '../i18n';
import { fetchDue, fetchTrashReview, fetchUpcoming } from '../records/api';

/** Whether the owner asked this phone to notify. Nothing secret, and only this phone's. */
const key = 'omnethry.notify';

export const notifying = async () => (await AsyncStorage.getItem(key).catch(() => null)) === 'on';

/** Whether the owner asked to be told of what has sat in the trash. Set apart from reminders. */
const trashKey = 'omnethry.notifyTrash';
const toldKey = 'omnethry.trashTold';
const laterKey = 'omnethry.trashReviewLater';
const weekMs = 7 * 24 * 60 * 60 * 1000;

export const notifyingTrash = async () => (await AsyncStorage.getItem(trashKey).catch(() => null)) === 'on';

export async function setNotifyingTrash(on: boolean): Promise<void> {
  await AsyncStorage.setItem(trashKey, on ? 'on' : 'off');
  await AsyncStorage.removeItem(toldKey);
  if (!on) native.clearNotice();
}

/** Says once a week, at most, that the trash has items old enough to look over. */
export async function checkTrash(link: HostLink): Promise<void> {
  if (!(await notifyingTrash())) return;
  const { due } = await fetchTrashReview(link);
  if (link.closed) return;
  if (!Number(due)) return void native.clearNotice();
  if (Date.now() - Number(await AsyncStorage.getItem(toldKey)) < weekMs) return;
  await AsyncStorage.setItem(toldKey, String(Date.now()));
  native.showNotice(t('phone.trash.notice'), t('library.trash'));
}

/** How many have sat in the trash long enough to be looked over, unless put off. */
export async function trashDue(link: HostLink): Promise<number> {
  if (Number(await AsyncStorage.getItem(laterKey)) > Date.now()) return 0;
  return Number((await fetchTrashReview(link)).due);
}

export const reviewTrashLater = () => AsyncStorage.setItem(laterKey, String(Date.now() + weekMs));

export async function setNotifying(on: boolean): Promise<void> {
  await AsyncStorage.setItem(key, on ? 'on' : 'off');
  if (!on) native.clearReminders();
}

/**
 * Sets the phone's alarms to what the computer now has to come. A reminder completed, dismissed or
 * snoozed elsewhere stops here too, the next time this runs.
 */
export async function syncReminders(link: HostLink): Promise<void> {
  if (!(await notifying())) return;
  const [upcoming, queue] = await Promise.all([fetchUpcoming(link), fetchDue(link)]);
  // Turned off, or unpaired, while that was being read.
  if (link.closed || !(await notifying())) return;
  native.setReminders(
    upcoming.items.map((each) => each.reminderId),
    upcoming.items.map((each) => Date.parse(each.at)),
    queue.items.map((each) => each.reminderId),
    t('today.timeline.reminder'),
    t('reminder.heading'),
  );
}
