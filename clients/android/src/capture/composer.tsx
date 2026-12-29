import { fontSize, radius, spacing } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useDevice } from '../device/context';
import { Attacher } from '../files/attacher';
import { drop, prepare } from '../files/choose';
import { useAttachments } from '../files/use-attachments';
import { t } from '../i18n';
import { Icon } from '../icon';
import { longestText, queue, type QueueState } from '../queue/queue';
import { uploads } from '../queue/uploads';
import { useTheme } from '../theme';
import { AddSheet } from '../today/add-sheet';
import { Body, Button, Field, Sheet, styles } from '../ui';
import { useProjects } from '../records/use-projects';
import { CapturePlanFields, noPlan, planFields, planReady } from './capture-planning';
import { ComposerContext } from './composer-context';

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

/** Whether a capture arrived without its project and the owner has not yet said they know. */
function useUnfiled(): boolean {
  const [unfiled, setUnfiled] = useState(false);

  useEffect(() => {
    const load = () => void queue.unfiled().then(setUnfiled, () => undefined);
    load();
    return queue.subscribe(load);
  }, []);

  return unfiled;
}

const size = 60;

/**
 * The capture button in the middle of the tab bar, its editor, and the word on what was just saved.
 * `bar` is the tab bar's height and `inset` the part of it under the system's own buttons.
 */
export function Composer({ bar, inset, children }: { bar: number; inset: number; children: ReactNode }) {
  const { pairing, send, host } = useDevice();
  const { colors } = useTheme();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  // Kept when the editor is closed, so that nothing typed is lost by accident.
  const [text, setText] = useState('');
  const [plan, setPlan] = useState(noPlan);
  const attached = useAttachments();
  // Read while a tab is up, so that the list is on the phone for capturing without the computer.
  useProjects();
  const unfiled = useUnfiled();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const state = useSaved(saved);
  const tooLong = text.length > longestText;
  const add = useCallback(() => setAdding(true), []);

  const save = async () => {
    if (!pairing) return;
    setSaving(true);
    setError('');
    if (attached.files.length && host === 'ready') uploads.startNotice();
    try {
      // Only once this returns is it on the phone for good.
      const files = await prepare(attached.files, attached.removeLocation);
      const id = await queue.add({ text, source: 'android', files, ...planFields(plan) }, pairing);
      setText('');
      setPlan(noPlan);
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
    <ComposerContext value={add}>
      <View style={styles.fill}>
        {children}
        <View pointerEvents="box-none" style={[own.dock, { bottom: bar + spacing.m }]}>
          {unfiled && (
            <View style={[own.notice, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
              <Text accessibilityLiveRegion="polite" style={[own.text, { color: colors.text }]}>
                {t('capture.savedWithoutProject')}
              </Text>
              <View style={styles.actions}>
                <Button
                  label={t('undo.dismiss')}
                  onPress={() => {
                    // It has been said; the plain word that it was stored would only repeat it.
                    setSaved(null);
                    void queue.seenUnfiled();
                  }}
                />
              </View>
            </View>
          )}

          {state && !(unfiled && state === 'stored') && (
            <View style={[own.notice, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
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
        </View>

        <View pointerEvents="box-none" style={[own.middle, { bottom: inset + (bar - inset - size) / 2 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('capture.title')}
            onPress={() => setOpen(true)}
            style={[own.capture, { backgroundColor: colors.accent }]}
          >
            <Icon name="add" color={colors.onAccent} size={30} />
          </Pressable>
        </View>

        {adding && (
          <AddSheet
            onClose={() => setAdding(false)}
            onCapture={() => {
              setAdding(false);
              setOpen(true);
            }}
          />
        )}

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
            <CapturePlanFields plan={plan} onChange={setPlan} />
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
                disabled={saving || (!text.trim() && !attached.files.length) || tooLong || !planReady(plan)}
                onPress={() => void save()}
              />
              <Button label={t('capture.close')} onPress={() => setOpen(false)} />
              <Button
                label={t('capture.discard')}
                disabled={!text && !attached.files.length && !plan.project && !plan.due && !plan.restricted}
                onPress={() => {
                  void drop(attached.files);
                  attached.reset();
                  setText('');
                  setPlan(noPlan);
                  setError('');
                  setOpen(false);
                }}
              />
            </View>
          </Sheet>
        )}
      </View>
    </ComposerContext>
  );
}

const own = StyleSheet.create({
  dock: { position: 'absolute', start: spacing.m, end: spacing.m, gap: spacing.s },
  notice: { alignSelf: 'stretch', padding: spacing.m, gap: spacing.s, borderWidth: 1, borderRadius: radius.panel },
  text: { fontSize: fontSize.body },
  middle: { position: 'absolute', start: 0, end: 0, alignItems: 'center' },
  capture: {
    width: size,
    height: size,
    borderRadius: size / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
});
