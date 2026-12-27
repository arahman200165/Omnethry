import { fontSize, radius, spacing, touchTarget } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useDevice } from '../device/context';
import { Attacher } from '../files/attacher';
import { drop, prepare } from '../files/choose';
import { useAttachments } from '../files/use-attachments';
import { t } from '../i18n';
import { longestText, queue, type QueueState } from '../queue/queue';
import { uploads } from '../queue/uploads';
import { useTheme } from '../theme';
import { Body, Button, Field, Sheet, styles } from '../ui';

/** What became of the capture just saved. Nothing once it was discarded. */
function useSaved(id: string | null): QueueState | 'stored' | null {
  const [state, setState] = useState<{ id: string; is: QueueState | 'stored' | null } | null>(null);

  useEffect(() => {
    if (!id) return;
    const load = () => {
      void queue.list().then((items) => {
        const item = items.find((other) => other.id === id);
        setState({ id, is: item?.state ?? (queue.wasStored(id) ? 'stored' : null) });
      });
    };
    load();
    return queue.subscribe(load);
  }, [id]);

  if (!id) return null;
  // It is on this phone until something says otherwise.
  return state?.id === id ? state.is : 'pending';
}

/** The capture button on every tab, its editor, and the word on what was just saved. */
export function Composer({ bottom }: { bottom: number }) {
  const { pairing, send, host } = useDevice();
  const { colors } = useTheme();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Kept when the editor is closed, so that nothing typed is lost by accident.
  const [text, setText] = useState('');
  const attached = useAttachments();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const state = useSaved(saved);
  const tooLong = text.length > longestText;

  const save = async () => {
    if (!pairing) return;
    setSaving(true);
    setError('');
    if (attached.files.length && host === 'ready') uploads.startNotice();
    try {
      // Only once this returns is it on the phone for good.
      const files = await prepare(attached.files, attached.removeLocation);
      const id = await queue.add({ text, source: 'android', files }, pairing);
      setText('');
      attached.reset();
      setOpen(false);
      setSaved(id);
      send();
    } catch {
      uploads.stopNotice();
      setError(t('phone.capture.failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View pointerEvents="box-none" style={[own.dock, { bottom: bottom + spacing.m }]}>
      {state && (
        <View style={[own.notice, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong }]}>
          <Text accessibilityLiveRegion="polite" style={[own.text, { color: colors.text }]}>
            {t(
              state === 'stored'
                ? 'phone.capture.stored'
                : state === 'pending'
                  ? 'phone.capture.saved'
                  : 'phone.capture.attention',
            )}
          </Text>
          <View style={styles.actions}>
            {state === 'pending' && (
              <Button label={t('phone.capture.retry')} onPress={() => void queue.retry(saved!).then(send)} />
            )}
            {state !== 'stored' && (
              <Button label={t('phone.capture.viewQueue')} onPress={() => router.push('/queue')} />
            )}
            <Button label={t('undo.dismiss')} onPress={() => setSaved(null)} />
          </View>
        </View>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('capture.title')}
        onPress={() => setOpen(true)}
        style={[own.button, { backgroundColor: colors.accent }]}
      >
        <Text style={[own.buttonText, { color: colors.onAccent }]}>{t('capture.open')}</Text>
      </Pressable>

      {open && (
        <Sheet title={t('capture.title')} onClose={() => setOpen(false)}>
          <Field
            label={t('capture.label')}
            value={text}
            onChangeText={setText}
            multiline
            autoFocus
            autoCapitalize="sentences"
            autoCorrect
            error={tooLong ? t('capture.tooLong', { limit: longestText }) : undefined}
          />
          <Attacher
            files={attached.files}
            onChange={attached.setFiles}
            removeLocation={attached.removeLocation}
            onRemoveLocation={attached.setRemoveLocation}
            disabled={saving}
          />
          {error ? <Body error>{error}</Body> : null}
          <View style={styles.actions}>
            <Button
              label={t(saving ? 'capture.saving' : 'capture.save')}
              primary
              disabled={saving || (!text.trim() && !attached.files.length) || tooLong}
              onPress={() => void save()}
            />
            <Button label={t('capture.close')} onPress={() => setOpen(false)} />
            <Button
              label={t('capture.discard')}
              disabled={!text && !attached.files.length}
              onPress={() => {
                void drop(attached.files);
                attached.reset();
                setText('');
                setError('');
                setOpen(false);
              }}
            />
          </View>
        </Sheet>
      )}
    </View>
  );
}

const own = StyleSheet.create({
  dock: { position: 'absolute', start: spacing.m, end: spacing.m, alignItems: 'flex-end', gap: spacing.s },
  notice: { alignSelf: 'stretch', padding: spacing.m, gap: spacing.s, borderWidth: 1, borderRadius: radius.panel },
  text: { fontSize: fontSize.body },
  button: {
    minHeight: touchTarget + spacing.s,
    minWidth: touchTarget + spacing.s,
    paddingHorizontal: spacing.l,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: touchTarget,
    elevation: 4,
  },
  buttonText: { fontSize: fontSize.body },
});
