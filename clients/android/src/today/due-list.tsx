import type { DueReminder } from '@omnethry/contracts/today';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { moment } from '../records/dates';
import { usePlanningChanges } from '../records/planning-changes';
import { useRecordMenu } from '../records/record-menu';
import { Body, Button, styles } from '../ui';
import { useWhen } from './reminder-form';
import { useTodayChanges } from './today-changes';

/** The reminders that are waiting, and what can be done with each. */
export function DueList({
  reminders,
  disabled,
  changed,
}: {
  reminders: DueReminder[];
  disabled: boolean;
  changed: () => void;
}) {
  return reminders.map((reminder) => (
    <Waiting key={reminder.reminderId} reminder={reminder} disabled={disabled} changed={changed} />
  ));
}

function Waiting({ reminder, disabled, changed }: { reminder: DueReminder; disabled: boolean; changed: () => void }) {
  const router = useRouter();
  const owner = useOwner();
  const planning = usePlanningChanges();
  const changes = useTodayChanges();
  const menu = useRecordMenu();
  const [snoozing, setSnoozing] = useState(false);
  const until = useWhen();
  const blocked = disabled || changes.busy || planning.busy;
  const finishable = reminder.status && reminder.status !== 'done' && reminder.status !== 'cancelled';
  const after = (work: Promise<unknown>) => void work.then(changed);

  return (
    <View style={styles.field}>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: '/record/[id]', params: { id: reminder.recordId } })}
      >
        <Body>{reminder.title}</Body>
        <Body muted>{moment(reminder.firedAt, owner?.timeZone, owner?.region)}</Body>
      </Pressable>
      {!disabled && (
        <View style={styles.actions}>
          {finishable && (
            <Button
              label={t('task.complete')}
              accessibilityLabel={t('task.completeNamed', { title: reminder.title })}
              primary
              disabled={blocked}
              onPress={() =>
                after(
                  planning.status(
                    { id: reminder.recordId, revision: Number(reminder.revision), status: reminder.status! },
                    'done',
                  ),
                )
              }
            />
          )}
          <Button label={t('reminder.snooze')} disabled={blocked} onPress={() => setSnoozing(!snoozing)} />
          <Button label={t('reminder.dismiss')} disabled={blocked} onPress={() => after(changes.dismiss(reminder))} />
          <Button
            label="⋯"
            accessibilityLabel={t('menu.open', { title: reminder.title })}
            onPress={() => menu.open(reminder.recordId)}
          />
        </View>
      )}
      {snoozing && !disabled && (
        <>
          <View style={styles.actions}>
            <Button
              label={t('reminder.snooze.hour')}
              disabled={blocked}
              onPress={() => after(changes.snooze(reminder, 'hour'))}
            />
            <Button
              label={t('reminder.snooze.tomorrow')}
              disabled={blocked}
              onPress={() => after(changes.snooze(reminder, 'tomorrow'))}
            />
          </View>
          {until.fields(blocked)}
          <Button
            label={t('reminder.snooze.until')}
            disabled={blocked || !until.at}
            onPress={() => after(changes.snooze(reminder, 'at', until.at!))}
          />
        </>
      )}
    </View>
  );
}
