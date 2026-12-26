import { useCallback, useEffect, useState } from 'react';
import { ToastAndroid, View } from 'react-native';
import { useDevice } from '../device/context';
import { native, type SharedText } from '../device/native';
import { t } from '../i18n';
import { useLock } from '../lock';
import { longestText, queue } from '../queue/queue';
import { Body, Button, Field, Sheet, styles } from '../ui';

/**
 * Text shared from another app: reviewed here, saved, and then back to where the owner was. It waits
 * behind the app lock like everything else. A link is kept as the text it is and never fetched.
 */
export function ShareReceiver() {
  const { phase } = useDevice();
  const { covered } = useLock();
  const [shared, setShared] = useState<SharedText | null>(null);

  const take = useCallback(() => {
    const next = native.takeSharedText();
    if (next) setShared(next);
  }, []);

  useEffect(() => {
    const subscription = native.addListener('onShare', take);
    // What the app was started with.
    void Promise.resolve().then(take);
    return () => subscription.remove();
  }, [take]);

  if (!shared || covered || phase === 'loading') return null;
  const close = () => {
    setShared(null);
    native.leave();
  };
  // A second share replaces the first, with its own text in the editor.
  return <Review key={`${shared.app}\n${shared.text}`} shared={shared} onClose={close} />;
}

function Review({ shared, onClose }: { shared: SharedText; onClose: () => void }) {
  const { pairing, send } = useDevice();
  const [text, setText] = useState(shared.text);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const tooLong = text.length > longestText;

  if (!pairing) {
    return (
      <Sheet title={t('phone.share.title')} onClose={onClose}>
        <Body>{t('phone.share.notPaired')}</Body>
        <Button label={t('capture.close')} primary onPress={onClose} />
      </Sheet>
    );
  }

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await queue.add({ text, source: 'androidShare', sourceTitle: shared.title, sourceApp: shared.app }, pairing);
      ToastAndroid.show(t('phone.share.saved'), ToastAndroid.SHORT);
      send();
      onClose();
    } catch {
      setSaving(false);
      setError(t('phone.capture.failed'));
    }
  };

  return (
    <Sheet title={t('phone.share.title')} onClose={onClose}>
      {shared.app && <Body muted>{t('record.fromApp', { app: shared.app })}</Body>}
      <Field
        label={t('capture.label')}
        value={text}
        onChangeText={setText}
        multiline
        error={tooLong ? t('capture.tooLong', { limit: longestText }) : undefined}
      />
      {error ? <Body error>{error}</Body> : null}
      <View style={styles.actions}>
        <Button
          label={t(saving ? 'capture.saving' : 'capture.save')}
          primary
          disabled={saving || !text.trim() || tooLong}
          onPress={() => void save()}
        />
        <Button label={t('common.cancel')} onPress={onClose} />
      </View>
    </Sheet>
  );
}
