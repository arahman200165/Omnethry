/** Renaming, merging and deleting tags. Each says how many records it touches first. */
import { ApiError, type components } from '@omnethry/contracts';
import { useState } from 'react';
import { View } from 'react-native';
import { useDevice, useFollow } from './device/context';
import { describe } from './errors';
import { t } from './i18n';
import { fetchTags } from './records/api';
import { useChange } from './records/use-change';
import { Body, Button, Field, Panel, Screen, styles } from './ui';

type Tag = components['schemas']['TagInfo'];

export function TagsScreen() {
  const { link, host, retry } = useDevice();
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [failed, setFailed] = useState('');
  const offline = host !== 'ready' && host !== 'checking';

  const reload = () => {
    if (!link) return;
    void fetchTags(link)
      .then((found) => {
        setTags(found.items);
        setFailed('');
      })
      .catch((failure: unknown) => setFailed(describe(failure)));
  };
  useFollow(['record', 'tags'], reload);

  return (
    <Screen>
      {offline && (
        <Panel>
          <Body>{t('phone.offline')}</Body>
          <Button label={t('common.retry')} onPress={retry} />
        </Panel>
      )}
      {failed && !offline ? (
        <Panel>
          <Body error>{failed}</Body>
          <Button label={t('common.retry')} onPress={reload} />
        </Panel>
      ) : null}
      {!tags && !failed && !offline && <Body muted>{t('common.loading')}</Body>}
      {tags?.length === 0 && <Body muted>{t('tags.empty')}</Body>}
      {tags?.map((tag) => (
        <TagRow key={tag.id} tag={tag} disabled={offline} reload={reload} />
      ))}
    </Screen>
  );
}

function TagRow({ tag, disabled, reload }: { tag: Tag; disabled: boolean; reload: () => void }) {
  const { link } = useDevice();
  const { busy, error, run, clear } = useChange();
  const [doing, setDoing] = useState<'rename' | 'merge' | 'delete' | null>(null);
  const [path, setPath] = useState(tag.path);
  const count = Number(tag.count);

  const close = () => {
    setDoing(null);
    clear();
  };

  const rename = async (merge: boolean) => {
    let taken = false;
    const done = await run(async () => {
      try {
        await link!.command('tag.rename', { path: path.trim(), merge }, { subjectId: tag.id });
      } catch (failure) {
        if (!(failure instanceof ApiError) || failure.code !== 'tag.exists') throw failure;
        taken = true;
      }
    });
    if (!done) return;
    if (taken) setDoing('merge');
    else {
      setDoing(null);
      reload();
    }
  };

  const remove = async () => {
    if (await run(() => link!.command('tag.delete', {}, { subjectId: tag.id }))) reload();
  };

  return (
    <Panel title={tag.path}>
      <Body muted>{t('phone.tags.count', { count })}</Body>
      {!doing && (
        <View style={styles.actions}>
          <Button
            label={t('tags.rename')}
            accessibilityLabel={t('tags.renameOne', { tag: tag.path })}
            disabled={disabled}
            onPress={() => {
              setPath(tag.path);
              setDoing('rename');
            }}
          />
          <Button
            label={t('tags.delete')}
            accessibilityLabel={t('tags.deleteOne', { tag: tag.path })}
            disabled={disabled}
            onPress={() => setDoing('delete')}
          />
        </View>
      )}
      {(doing === 'rename' || doing === 'merge') && (
        <>
          <Field
            label={t('tags.newName')}
            value={path}
            onChangeText={(next) => {
              setPath(next);
              setDoing('rename');
              clear();
            }}
          />
          <Body muted>{t('tags.hint')}</Body>
          {doing === 'merge' && <Body>{t('phone.tags.mergeConfirm', { count })}</Body>}
          <View style={styles.actions}>
            <Button
              label={t(doing === 'merge' ? 'tags.merge' : 'tags.rename')}
              primary
              disabled={disabled || busy || !path.trim() || path.trim() === tag.path}
              onPress={() => void rename(doing === 'merge')}
            />
            <Button label={t('common.cancel')} onPress={close} />
          </View>
        </>
      )}
      {doing === 'delete' && (
        <>
          <Body>{t('phone.tags.deleteConfirm', { tag: tag.path, count })}</Body>
          <View style={styles.actions}>
            <Button label={t('tags.delete')} primary disabled={disabled || busy} onPress={() => void remove()} />
            <Button label={t('common.cancel')} onPress={close} />
          </View>
        </>
      )}
      {error ? <Body error>{error}</Body> : null}
    </Panel>
  );
}
