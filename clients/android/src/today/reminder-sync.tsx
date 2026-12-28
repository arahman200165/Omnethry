import { useDevice, useFollow } from '../device/context';
import { checkTrash, syncReminders } from './notify';

/** Keeps the phone's alarms in step while the app is open. The background task does it otherwise. */
export function ReminderSync() {
  const { link, host } = useDevice();
  useFollow(['record', 'planning', 'preferences'], () => {
    if (link && host === 'ready') {
      void syncReminders(link).catch(() => undefined);
      void checkTrash(link).catch(() => undefined);
    }
  });
  return null;
}
