import { beforeChoices, type ReminderInfo } from '@omnethry/contracts/today';
import { useState } from 'react';
import { View } from 'react-native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { moment } from '../records/dates';
import { Body, Button, Panel, styles } from '../ui';
import { ReminderForm } from './reminder-form';
import { useTodayChanges } from './today-changes';

/** The reminders of one record. */
export function ReminderPanel({
  recordId,
  revision,
  reminders,
  dated,
  disabled,
  changed,
}: {
  recordId: string;
  revision: number;
  reminders: ReminderInfo[];
  dated: boolean;
  disabled: boolean;
  changed: () => void;
}) {
  const owner = useOwner();
  const changes = useTodayChanges();
  const [adding, setAdding] = useState(false);

  const describe = (reminder: ReminderInfo) => {
    const when = reminder.firesAt ? moment(reminder.firesAt, owner?.timeZone, owner?.region) : t('reminder.noDue');
    if (reminder.daysBefore === null || reminder.daysBefore === undefined) return when;
    const days = Number(reminder.daysBefore);
    const minutes = Number(reminder.minutesBefore);
    const known = beforeChoices.find((each) => each.days === days && each.minutes === minutes);
    const before = known ? t(known.key) : t('reminder.before.other', { days, minutes });
    return t('reminder.relative', { before, when });
  };

  return (
    <Panel title={t('reminder.heading')}>
      {reminders.map((reminder) => (
        <View key={reminder.id} style={styles.field}>
          <Body>{describe(reminder)}</Body>
          {reminder.state !== 'pending' && <Body muted>{t(`reminder.state.${reminder.state}`)}</Body>}
          <Button
            label={t('reminder.removeNamed', { when: describe(reminder) })}
            disabled={disabled || changes.busy}
            onPress={() => void changes.removeReminder(recordId, revision, reminder.id).then(changed)}
          />
        </View>
      ))}
      {adding && (
        <ReminderForm
          dated={dated}
          busy={disabled || changes.busy}
          onAdd={(when) =>
            void changes.addReminder(recordId, revision, when).then((done) => {
              if (done) setAdding(false);
              changed();
            })
          }
        />
      )}
      <Button
        label={t(adding ? 'common.cancel' : 'menu.remind')}
        disabled={disabled}
        onPress={() => setAdding(!adding)}
      />
    </Panel>
  );
}
