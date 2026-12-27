import type { DueReminder, SnoozeChoice } from '@omnethry/contracts/today';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { t } from '../i18n';
import { useTriage } from '../records/triage';

export interface ReminderWhen {
  at?: { date: string; time: string };
  before?: { days: number; minutes: number };
}

/** Commitments, reminders and working hours. Each goes straight to the computer and is never queued. */
export function useTodayChanges() {
  const { link } = useDevice();
  const { perform, busy } = useTriage();

  const send = (type: string, payload: object, id?: string, revision?: number) =>
    perform(async () => {
      await link!.command(type, payload, { subjectId: id, expectedRevision: revision });
    });

  return {
    busy,

    /** `full` says that one of the three has to make way. */
    async pin(id: string, date: string, replaces?: string): Promise<'done' | 'full' | 'failed'> {
      let full = false;
      const done = await perform(async (say) => {
        try {
          await link!.command('commitment.pin', { date, replaces }, { subjectId: id });
          say({ text: t('done.pinned') });
        } catch (error) {
          if ((error as { code?: string }).code !== 'commitment.full') throw error;
          full = true;
          return false;
        }
      });
      return full ? 'full' : done ? 'done' : 'failed';
    },

    unpin: (id: string, date: string) => send('commitment.unpin', { date }, id),

    addReminder: (id: string, revision: number, when: ReminderWhen, reminderId = native.randomUuid()) =>
      send('reminder.add', { reminderId, ...when }, id, revision),

    removeReminder: (id: string, revision: number, reminderId: string) =>
      send('reminder.remove', { reminderId }, id, revision),

    dismiss: (reminder: DueReminder) =>
      send('reminder.dismiss', { reminderId: reminder.reminderId, firedAt: reminder.firedAt }, reminder.recordId),

    snooze: (reminder: DueReminder, until: SnoozeChoice, at?: { date: string; time: string }) =>
      send(
        'reminder.snooze',
        { reminderId: reminder.reminderId, firedAt: reminder.firedAt, until, at },
        reminder.recordId,
      ),
  };
}
