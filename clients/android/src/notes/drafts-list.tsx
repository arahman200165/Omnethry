/** Notes with text the computer does not have: all that can be read of notes while it is away. */
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../text';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel, styles } from '../ui';
import { drafts, type StoredDraft } from './drafts';
import { noteSessions, untitled } from './sessions';

export function useDrafts(): StoredDraft[] {
  const [items, setItems] = useState<StoredDraft[]>([]);
  const { restricted } = useDevice();

  useEffect(() => {
    let current = true;
    const load = () => {
      drafts
        .list()
        .then((found) => current && setItems(found))
        // The next change asks again.
        .catch(() => undefined);
    };
    load();
    const stop = drafts.subscribe(load);
    return () => {
      current = false;
      stop();
    };
  }, []);

  return restricted ? items : items.filter((draft) => !draft.restricted);
}

const name = (draft: StoredDraft) => draft.title.trim() || untitled(draft.body);

/** A draft that cannot be edited where it is: it can only be copied or thrown away. */
export function DraftCard({ draft, message }: { draft: StoredDraft; message?: string }) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const title = name(draft);

  return (
    <Panel title={title}>
      {message ? <Body muted>{message}</Body> : null}
      <Text selectable style={[styles.body, { color: colors.text }]}>
        {draft.body}
      </Text>
      {confirming ? (
        <>
          <Body>{t('note.discardConfirm')}</Body>
          <View style={styles.actions}>
            <Button label={t('note.discard')} primary onPress={() => void noteSessions.discard(draft.noteId)} />
            <Button label={t('common.cancel')} onPress={() => setConfirming(false)} />
          </View>
        </>
      ) : (
        <View style={styles.actions}>
          <Button
            label={t(copied ? 'note.copied' : 'note.copyDraft')}
            accessibilityLabel={t('phone.queue.copyOne', { item: title })}
            onPress={() => void Clipboard.setStringAsync(`${draft.title}\n\n${draft.body}`).then(() => setCopied(true))}
          />
          <Button
            label={t('note.discard')}
            accessibilityLabel={t('phone.queue.discardOne', { item: title })}
            onPress={() => setConfirming(true)}
          />
        </View>
      )}
    </Panel>
  );
}

export function DraftsList() {
  const { pairing } = useDevice();
  const router = useRouter();
  const items = useDrafts();
  if (items.length === 0) return null;

  const here = items.filter((draft) => draft.installationId === pairing?.installationId);
  const elsewhere = items.filter((draft) => draft.installationId !== pairing?.installationId);

  return (
    <>
      {here.length > 0 && (
        <Panel title={t('note.drafts')}>
          {here.map((draft) => (
            <Button
              key={draft.noteId}
              label={name(draft)}
              accessibilityLabel={`${t('note.open')}: ${name(draft)}`}
              onPress={() => router.push({ pathname: '/record/[id]', params: { id: draft.noteId } })}
            />
          ))}
        </Panel>
      )}
      {elsewhere.map((draft) => (
        <DraftCard key={draft.noteId} draft={draft} message={pairing ? t('phone.queue.otherComputer') : undefined} />
      ))}
    </>
  );
}
