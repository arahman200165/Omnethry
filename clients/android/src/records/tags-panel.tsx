import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { Body, Button, Panel, styles } from '../ui';
import { TagField } from './tag-field';
import { useChange } from './use-change';

export function TagsPanel({
  id,
  tags,
  disabled,
  reload,
}: {
  id: string;
  tags: string[];
  disabled: boolean;
  reload: () => void;
}) {
  const { link } = useDevice();
  const { busy, error, run } = useChange();
  const [adding, setAdding] = useState<string | null>(null);

  const change = async (payload: { add?: string[]; remove?: string[] }) => {
    const done = await run(() => link!.command('record.tag', payload, { subjectId: id }));
    if (done) reload();
    return done;
  };

  return (
    <Panel title={t('tags.title')}>
      {tags.length === 0 && <Body muted>{t('tags.none')}</Body>}
      {tags.map((tag) => (
        <View key={tag} style={styles.actions}>
          <Body>{tag}</Body>
          <Button
            label={t('phone.remove')}
            accessibilityLabel={t('tags.remove', { tag })}
            disabled={disabled || busy}
            onPress={() => void change({ remove: [tag] })}
          />
        </View>
      ))}
      {adding === null ? (
        <Button label={t('tags.add')} disabled={disabled} onPress={() => setAdding('')} />
      ) : (
        <>
          <TagField value={adding} onChange={setAdding} />
          <View style={styles.actions}>
            <Button
              label={t('tags.add')}
              primary
              disabled={disabled || busy || !adding.trim()}
              onPress={() => void change({ add: [adding.trim()] }).then((done) => done && setAdding(null))}
            />
            <Button label={t('common.cancel')} onPress={() => setAdding(null)} />
          </View>
        </>
      )}
      {error ? <Body error>{error}</Body> : null}
    </Panel>
  );
}
