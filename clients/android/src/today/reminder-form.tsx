import { parseTime } from '@omnethry/contracts/time';
import { beforeChoices } from '@omnethry/contracts/today';
import { useState } from 'react';
import { View } from 'react-native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { day, isDate, today } from '../records/dates';
import { Body, Button, Field, Select, styles } from '../ui';
import type { ReminderWhen } from './today-changes';

/** A typed date and time, and what they come to once both are whole. */
export function useWhen(initialDate?: string) {
  const owner = useOwner();
  const [typedDate, setDate] = useState<string | null>(null);
  const [time, setTime] = useState('');
  const date = (typedDate ?? initialDate ?? today(owner?.timeZone)).trim();
  const parsed = parseTime(time);
  const at = isDate(date) && parsed ? { date, time: parsed } : null;

  const fields = (disabled?: boolean) => (
    <>
      <Field
        label={t('reminder.date')}
        value={typedDate ?? date}
        onChangeText={setDate}
        editable={!disabled}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        placeholder={t('phone.task.datePlaceholder')}
      />
      {date.length === 10 && <Body muted>{isDate(date) ? day(date, owner?.region) : t('error.date')}</Body>}
      <Field
        label={t('due.time')}
        value={time}
        onChangeText={setTime}
        editable={!disabled}
        keyboardType="numbers-and-punctuation"
        maxLength={5}
        placeholder={t('phone.today.timePlaceholder')}
        error={time.length >= 4 && !parsed ? t('error.time') : undefined}
      />
    </>
  );

  return { at, fields };
}

/** When to be reminded: at a set time, or a while before the record is due. */
export function ReminderForm({
  dated,
  busy,
  onAdd,
}: {
  /** The record has a due date to count back from. */
  dated: boolean;
  busy?: boolean;
  onAdd: (when: ReminderWhen) => void;
}) {
  const [choice, setChoice] = useState(-1);
  const when = useWhen();
  const before = dated ? beforeChoices[choice] : undefined;

  return (
    <View style={styles.field}>
      {dated && (
        <Select
          label={t('reminder.when')}
          value={String(choice)}
          options={[
            { value: '-1', label: t('reminder.atTime') },
            ...beforeChoices.map((each, index) => ({ value: String(index), label: t(each.key) })),
          ]}
          onChange={(value) => setChoice(Number(value))}
        />
      )}
      {before ? null : when.fields(busy)}
      <Button
        label={t('reminder.add')}
        primary
        disabled={busy || (!before && !when.at)}
        onPress={() => onAdd(before ? { before: { days: before.days, minutes: before.minutes } } : { at: when.at! })}
      />
    </View>
  );
}
