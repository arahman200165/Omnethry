import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { Body, Button, Field, styles } from '../ui';
import { fetchTags } from './api';

const most = 8;

/** A tag being typed, with those already in use offered. */
export function TagField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { link } = useDevice();
  const [known, setKnown] = useState<string[]>([]);

  useEffect(() => {
    if (!link) return;
    fetchTags(link)
      .then((found) => setKnown(found.items.map((item) => item.path)))
      // It can still be typed.
      .catch(() => undefined);
  }, [link]);

  const typed = value.trim().toLowerCase();
  const offered = known.filter((path) => path.toLowerCase().includes(typed) && path.toLowerCase() !== typed);

  return (
    <View style={styles.field}>
      <Field label={t('tags.name')} value={value} onChangeText={onChange} />
      <Body muted>{t('tags.hint')}</Body>
      <View style={styles.actions}>
        {offered.slice(0, most).map((path) => (
          <Button key={path} label={path} onPress={() => onChange(path)} />
        ))}
      </View>
    </View>
  );
}
