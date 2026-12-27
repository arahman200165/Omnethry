import { useCallback, useEffect, useRef, useState } from 'react';
import { ToastAndroid, View } from 'react-native';
import { useDevice } from '../device/context';
import { native, type SharedText } from '../device/native';
import { vault } from '../device/vault';
import { Attacher } from '../files/attacher';
import { drop, prepare, stage, type Chosen } from '../files/choose';
import { useAttachments } from '../files/use-attachments';
import { t } from '../i18n';
import { useLock } from '../lock';
import { longestText, queue } from '../queue/queue';
import { uploads } from '../queue/uploads';
import { Body, Button, Field, Sheet, styles } from '../ui';
import { CapturePlanFields, noPlan, planFields, planReady } from './capture-planning';

type Shared = SharedText & { chosen: Chosen };

/**
 * Text and files shared from another app: reviewed here, saved, and then back to where the owner was. It waits
 * behind the app lock like everything else. Files are copied at once, locked or not, since the other
 * app's leave to read them does not last. A link is kept as the text it is and never fetched.
 */
export function ShareReceiver() {
  const { phase } = useDevice();
  const { covered } = useLock();
  const [shared, setShared] = useState<Shared | null>(null);
  // Counts the shares, so that each has an editor of its own.
  const [count, setCount] = useState(0);
  const current = useRef<Shared | null>(null);

  const take = useCallback(() => {
    const next = native.takeSharedText();
    if (!next) return;
    void (async () => {
      let chosen: Chosen = { files: [], refused: [] };
      // Without a pairing there is nowhere for them to go, and nothing is copied.
      if (next.files?.length && (await vault.pairing())) {
        chosen = await stage(next.files).catch(() => ({
          files: [],
          refused: ['phone.file.refused.unreadable' as const],
        }));
      }
      // A second share replaces the first.
      if (current.current) await drop(current.current.chosen.files);
      current.current = { ...next, chosen };
      setShared(current.current);
      setCount((times) => times + 1);
    })();
  }, []);

  useEffect(() => {
    const subscription = native.addListener('onShare', take);
    // What the app was started with.
    void Promise.resolve().then(take);
    return () => subscription.remove();
  }, [take]);

  if (!shared || covered || phase === 'loading') return null;
  /** Saved files stay; those of a share given up are deleted. */
  const close = (saved: boolean) => {
    if (!saved && current.current) void drop(current.current.chosen.files);
    current.current = null;
    setShared(null);
    native.leave();
  };
  return <Review key={count} shared={shared} onClose={close} />;
}

function Review({ shared, onClose }: { shared: Shared; onClose: (saved: boolean) => void }) {
  const { pairing, send, host } = useDevice();
  const [text, setText] = useState(shared.text);
  const [plan, setPlan] = useState(noPlan);
  const attached = useAttachments(shared.chosen.files);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const tooLong = text.length > longestText;

  if (!pairing) {
    return (
      <Sheet title={t('phone.share.title')} onClose={() => onClose(false)}>
        <Body>{t('phone.share.notPaired')}</Body>
        <Button label={t('capture.close')} primary onPress={() => onClose(false)} />
      </Sheet>
    );
  }

  const save = async () => {
    setSaving(true);
    setError('');
    // Before leaving: saving a share sends the owner straight back where they were.
    if (attached.files.length && host === 'ready') uploads.startNotice();
    try {
      const files = await prepare(attached.files, attached.removeLocation);
      await queue.add(
        {
          text,
          source: 'androidShare',
          sourceTitle: shared.title,
          sourceApp: shared.app,
          files,
          ...planFields(plan),
        },
        pairing,
      );
      ToastAndroid.show(t('phone.share.saved'), ToastAndroid.SHORT);
      send();
      onClose(true);
    } catch {
      uploads.stopNotice();
      setSaving(false);
      setError(t('phone.capture.failed'));
    }
  };

  return (
    <Sheet title={t('phone.share.title')} onClose={() => onClose(false)}>
      {shared.app && <Body muted>{t('record.fromApp', { app: shared.app })}</Body>}
      <Field
        label={t('capture.label')}
        value={text}
        onChangeText={setText}
        multiline
        error={tooLong ? t('capture.tooLong', { limit: longestText }) : undefined}
      />
      <CapturePlanFields plan={plan} onChange={setPlan} />
      <Attacher
        files={attached.files}
        onChange={(change) => {
          attached.setFiles((files) => {
            const next = change(files);
            // So that giving the share up deletes what was added here too.
            shared.chosen.files = next;
            return next;
          });
        }}
        removeLocation={attached.removeLocation}
        onRemoveLocation={attached.setRemoveLocation}
        refused={shared.chosen.refused}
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
        <Button label={t('common.cancel')} onPress={() => onClose(false)} />
      </View>
    </Sheet>
  );
}
