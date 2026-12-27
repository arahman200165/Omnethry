import AsyncStorage from '@react-native-async-storage/async-storage';
import type { HostLink } from '../device/link';
import { native } from '../device/native';
import { t } from '../i18n';
import { fetchDue, fetchUpcoming } from '../records/api';

/** Whether the owner asked this phone to notify. Nothing secret, and only this phone's. */
const key = 'omnethry.notify';

export const notifying = async () => (await AsyncStorage.getItem(key).catch(() => null)) === 'on';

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
