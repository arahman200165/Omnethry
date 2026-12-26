import { useState } from 'react';
import { View } from 'react-native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { Body, Button, Field, styles } from '../ui';
import { addDays, day, isLaterDate, nextWeek, today } from './dates';

/** A day to bring something back on. A typed date shows which day it is before it is used. */
export function DeferChoice({ busy, onChoose }: { busy?: boolean; onChoose: (until: string) => void }) {
  const owner = useOwner();
  const [typed, setTyped] = useState('');
  const now = today(owner?.timeZone);
  const date = typed.trim();
  const valid = isLaterDate(date, now);

  return (
    <View style={styles.field}>
      <View style={styles.actions}>
        <Button label={t('triage.tomorrow')} disabled={busy} onPress={() => onChoose(addDays(now, 1))} />
        <Button
          label={t('triage.nextWeek')}
          disabled={busy}
          onPress={() => onChoose(nextWeek(now, owner?.weekStart))}
        />
      </View>
      <Field
        label={t('phone.defer.date')}
        value={typed}
        onChangeText={setTyped}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        placeholder={addDays(now, 7)}
      />
      {date.length === 10 && (
        <Body muted>
          {valid ? t('triage.datePreview', { date: day(date, owner?.region) }) : t('triage.dateInvalid')}
        </Body>
      )}
      <Button label={t('triage.deferToDate')} disabled={busy || !valid} onPress={() => onChoose(date)} />
    </View>
  );
}
