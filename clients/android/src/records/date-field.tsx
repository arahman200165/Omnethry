import { useState } from 'react';
import { View } from 'react-native';
import { useOwner } from '../format';
import { t } from '../i18n';
import { Body, Button, Field, styles } from '../ui';
import { day, isDate } from './dates';

/**
 * A day that is typed, shown in words before it is kept, and can be cleared. A value changed
 * elsewhere shows unless something is being typed.
 */
export function DateField({
  label,
  value,
  disabled,
  onSave,
}: {
  label: string;
  value: string | null;
  disabled?: boolean;
  onSave: (date: string | null) => Promise<boolean> | void;
}) {
  const owner = useOwner();
  const [typed, setTyped] = useState<string | null>(null);
  const shown = (typed ?? value ?? '').trim();
  const valid = isDate(shown);
  const changed = typed !== null && shown !== (value ?? '');

  const save = async (date: string | null) => {
    if ((await onSave(date)) !== false) setTyped(null);
  };

  return (
    <View style={styles.field}>
      <Field
        label={label}
        value={typed ?? value ?? ''}
        onChangeText={setTyped}
        editable={!disabled}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        // The form to type, not a sample day: a greyed date reads as one already set.
        placeholder={t('phone.task.datePlaceholder')}
      />
      {shown.length === 10 && <Body muted>{valid ? day(shown, owner?.region) : t('error.date')}</Body>}
      <View style={styles.actions}>
        {changed && (
          <Button
            label={t('capture.save')}
            accessibilityLabel={`${t('capture.save')}: ${label}`}
            disabled={disabled || (shown !== '' && !valid)}
            onPress={() => void save(shown || null)}
          />
        )}
        {value && !changed && (
          <Button
            label={t('phone.task.clearDate')}
            accessibilityLabel={`${t('phone.task.clearDate')}: ${label}`}
            disabled={disabled}
            onPress={() => void save(null)}
          />
        )}
      </View>
    </View>
  );
}
