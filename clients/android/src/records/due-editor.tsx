import { call } from '@omnethry/contracts';
import { parseTime } from '@omnethry/contracts/time';
import { useState } from 'react';
import { View } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { useOwner } from '../format';
import { t } from '../i18n';
import { Body, Button, Checkbox, Field, Select, styles } from '../ui';
import { day, isDate } from './dates';

export interface Due {
  due: string | null;
  dueTime: string | null;
  dueZone: string | null;
  dueLater: boolean;
}

/** The zones the computer knows, read only once a time makes the choice matter. */
function useZones(wanted: boolean, own: string) {
  const { link } = useDevice();
  const [zones, setZones] = useState<string[]>([]);
  useFollow(wanted ? ['preferences'] : [], () => {
    if (!wanted || !link) return;
    void call(link.client.GET('/api/v1/preferences/options')).then(
      (options) => setZones(options.timeZones),
      () => undefined,
    );
  });
  return zones.length ? zones : [own];
}

/**
 * A due date, with a time and its zone when it has one, typed and then saved together. A date alone
 * stays that date anywhere.
 */
export function DueEditor({
  value,
  repeats,
  disabled,
  onSave,
}: {
  value: Due;
  /** The clock shows the saved time twice that day. */
  repeats: boolean;
  disabled?: boolean;
  onSave: (due: Due) => Promise<boolean>;
}) {
  const owner = useOwner();
  const own = owner?.timeZone ?? 'UTC';
  // Null while untouched, so that a value changed elsewhere shows and typing is not lost.
  const [typed, setTyped] = useState<{ date?: string; time?: string; zone?: string; later?: boolean } | null>(null);
  const date = (typed?.date ?? value.due ?? '').trim();
  const time = (typed?.time ?? value.dueTime ?? '').trim();
  const zone = typed?.zone ?? value.dueZone ?? own;
  const later = typed?.later ?? value.dueLater;
  const zones = useZones(time !== '', zone);
  const parsed = time === '' ? null : parseTime(time);
  const badDate = date !== '' && !isDate(date);
  const badTime = time !== '' && (parsed === null || date === '');
  const changed = typed !== null;
  const edit = (patch: NonNullable<typeof typed>) => setTyped({ ...typed, ...patch });

  const save = async (due: Due) => {
    if (await onSave(due)) setTyped(null);
  };

  return (
    <View style={styles.field}>
      <Field
        label={t('task.due')}
        value={typed?.date ?? value.due ?? ''}
        onChangeText={(next) => edit({ date: next, later: false })}
        editable={!disabled}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        placeholder={t('phone.task.datePlaceholder')}
      />
      {date.length === 10 && <Body muted>{badDate ? t('error.date') : day(date, owner?.region)}</Body>}
      {date !== '' && (
        <Field
          label={t('due.time')}
          value={typed?.time ?? value.dueTime ?? ''}
          onChangeText={(next) => edit({ time: next, later: false })}
          editable={!disabled}
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          placeholder={t('phone.today.timePlaceholder')}
          error={badTime && time.length >= 4 ? t('error.time') : undefined}
        />
      )}
      {time !== '' && date !== '' && (
        <Select
          label={t('due.zone')}
          value={zone}
          options={zones.map((each) => ({ value: each, label: each }))}
          onChange={(next) => {
            if (!disabled) edit({ zone: next, later: false });
          }}
        />
      )}
      {repeats && !changed && value.dueTime ? (
        <Checkbox
          label={t('due.later')}
          checked={later}
          onChange={(next) => {
            if (!disabled) void save({ ...value, dueLater: next });
          }}
        />
      ) : null}
      <View style={styles.actions}>
        {changed && (
          <Button
            label={t('capture.save')}
            accessibilityLabel={`${t('capture.save')}: ${t('task.due')}`}
            disabled={disabled || badDate || badTime}
            onPress={() =>
              void save(
                date
                  ? { due: date, dueTime: parsed, dueZone: parsed ? zone : null, dueLater: parsed ? later : false }
                  : { due: null, dueTime: null, dueZone: null, dueLater: false },
              )
            }
          />
        )}
        {value.due && !changed && (
          <Button
            label={t('phone.task.clearDate')}
            accessibilityLabel={`${t('phone.task.clearDate')}: ${t('task.due')}`}
            disabled={disabled}
            onPress={() => void save({ due: null, dueTime: null, dueZone: null, dueLater: false })}
          />
        )}
      </View>
    </View>
  );
}
