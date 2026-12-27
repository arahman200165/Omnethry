import { parseTime } from '@omnethry/contracts/time';
import { workDays, type WeekDayName, type WorkingHours } from '@omnethry/contracts/today';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { t } from '../i18n';
import { fetchHours } from '../records/api';
import { useChange } from '../records/use-change';
import { Body, Button, Checkbox, Field, Panel, styles } from '../ui';

interface Day {
  day: WeekDayName;
  works: boolean;
  start: string;
  end: string;
}

interface Week {
  revision: number;
  buffer: string;
  days: Day[];
}

// 1 January 2024 was a Monday.
const weekday = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' });
const name = (day: WeekDayName) => weekday.format(Date.UTC(2024, 0, workDays.indexOf(day) + 1));

function toWeek(hours: WorkingHours): Week {
  const set = new Map(hours.days.map((day) => [day.day as WeekDayName, day]));
  // Nothing set yet: offer an ordinary week, which is stored only once saved.
  const fresh = Number(hours.revision) === 0;
  return {
    revision: Number(hours.revision),
    buffer: String(hours.bufferMinutes),
    days: workDays.map((day, index) => {
      const had = set.get(day);
      return { day, works: fresh ? index < 5 : !!had, start: had?.start ?? '09:00', end: had?.end ?? '17:00' };
    }),
  };
}

/** The hours Today counts as available, and what it keeps free of them. */
export function WorkingHoursPanel() {
  const { link, host } = useDevice();
  const { busy, error, run } = useChange();
  const [week, setWeek] = useState<Week | null>(null);
  const [edited, setEdited] = useState(false);
  const [saved, setSaved] = useState(false);
  const offline = host !== 'ready' && host !== 'checking';

  const read = useCallback(async () => {
    setWeek(toWeek(await fetchHours(link!)));
    setEdited(false);
  }, [link]);

  // A change made elsewhere must not throw away an unsaved edit.
  useFollow(['planning'], () => {
    if (link && !edited) void read().catch(() => undefined);
  });

  if (!week) {
    return (
      <Panel title={t('hours.title')}>
        <Body muted>{offline ? t('phone.offline') : t('common.loading')}</Body>
      </Panel>
    );
  }

  const edit = (next: Week) => {
    setWeek(next);
    setEdited(true);
    setSaved(false);
  };
  const change = (day: WeekDayName, patch: Partial<Day>) =>
    edit({ ...week, days: week.days.map((each) => (each.day === day ? { ...each, ...patch } : each)) });
  const working = week.days.filter((day) => day.works);
  const buffer = Number(week.buffer || 0);
  const bad =
    working.some((day) => !parseTime(day.start) || !parseTime(day.end)) || !Number.isInteger(buffer) || buffer < 0;

  const save = () =>
    void run(async () => {
      await link!.command(
        'planning.set_hours',
        {
          bufferMinutes: buffer,
          days: working.map(({ day, start, end }) => ({ day, start: parseTime(start), end: parseTime(end) })),
        },
        { expectedRevision: week.revision },
      );
      await read();
      setSaved(true);
    });

  return (
    <Panel title={t('hours.title')}>
      <Body muted>{t('hours.hint')}</Body>
      {week.days.map((day) => (
        <View key={day.day} style={styles.field}>
          <Checkbox label={name(day.day)} checked={day.works} onChange={(works) => change(day.day, { works })} />
          {day.works && (
            <>
              <Field
                label={`${name(day.day)}: ${t('hours.from')}`}
                value={day.start}
                onChangeText={(start) => change(day.day, { start })}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
              />
              <Field
                label={`${name(day.day)}: ${t('hours.to')}`}
                value={day.end}
                onChangeText={(end) => change(day.day, { end })}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
              />
            </>
          )}
        </View>
      ))}
      <Field
        label={t('hours.buffer')}
        value={week.buffer}
        onChangeText={(next) => edit({ ...week, buffer: next })}
        keyboardType="number-pad"
        maxLength={4}
      />
      {bad && <Body error>{t('error.time')}</Body>}
      {error ? <Body error>{error}</Body> : null}
      {error ? (
        <Button label={t('preferences.reload')} onPress={() => void read().catch((failure) => describe(failure))} />
      ) : null}
      <Button label={t('hours.save')} primary disabled={busy || offline || bad} onPress={save} />
      {saved && <Body muted>{t('done.hours')}</Body>}
    </Panel>
  );
}
