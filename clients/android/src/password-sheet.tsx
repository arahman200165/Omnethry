import { ApiError } from '@omnethry/contracts';
import type { MessageKey } from '@omnethry/design';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, View } from 'react-native';
import { whileChoosing } from './device/activity';
import type { HostLink, ProofPurpose } from './device/link';
import { native } from './device/native';
import { describe } from './errors';
import { t } from './i18n';
import { useTheme } from './theme';
import { Body, Button, Field, Panel, styles } from './ui';

/** `confirm`: managing devices and the like, which only the password does. */
export type Purpose = 'confirm' | ProofPurpose;

const words: Record<Purpose, { title: MessageKey; intro: MessageKey }> = {
  confirm: { title: 'confirm.title', intro: 'confirm.intro' },
  open: { title: 'protected.title', intro: 'protected.intro' },
  approve: { title: 'approve.title', intro: 'approve.intro' },
};

/**
 * Asks the owner to prove who they are, for something the host will not do without it: with the
 * password, or for restricted records with a fingerprint where one has been set up.
 */
export function PasswordSheet({
  link,
  purpose,
  onDone,
}: {
  link: HostLink;
  purpose: Purpose;
  onDone: (confirmed: boolean) => void;
}) {
  const { colors } = useTheme();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fingerprint, setFingerprint] = useState(
    () => purpose !== 'confirm' && native.hasFingerprintKey() && native.canUseFingerprint(),
  );

  const touch = useCallback(async () => {
    if (purpose === 'confirm') return;
    setError('');
    try {
      const title = t(words[purpose].title);
      const proven = await whileChoosing(() =>
        link.proveByFingerprint(purpose, title, t('phone.fingerprint.usePassword')),
      );
      if (proven) onDone(true);
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : (failure as { code?: string }).code;
      // The enrolled fingers changed, or the computer no longer takes this key.
      if (code === 'fingerprint.invalidated' || code === 'auth.fingerprint_refused') {
        await link.removeFingerprint();
        setFingerprint(false);
        setError(t('phone.fingerprint.gone'));
      } else {
        setError(describe(failure));
      }
    }
  }, [link, purpose, onDone]);

  // Asked for at once: the password is for when the finger will not do.
  const asked = useRef(false);
  useEffect(() => {
    if (!fingerprint || asked.current) return;
    asked.current = true;
    void touch();
  }, [fingerprint, touch]);

  const confirm = async () => {
    setBusy(true);
    try {
      if (purpose === 'confirm') await link.confirmPassword(password);
      else await link.prove(purpose, { password });
      onDone(true);
    } catch (failure) {
      setError(describe(failure));
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="fade" onRequestClose={() => onDone(false)}>
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.fill, styles.content, { justifyContent: 'center', backgroundColor: colors.canvas }]}
      >
        <Panel title={t(words[purpose].title)}>
          <Body>{t(words[purpose].intro)}</Body>
          {fingerprint && <Button label={t('phone.fingerprint.use')} onPress={() => void touch()} />}
          <Field
            label={t('field.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoFocus={!fingerprint}
            autoComplete="current-password"
            onSubmitEditing={() => void confirm()}
            error={error}
          />
          <View style={styles.actions}>
            <Button label={t('confirm.submit')} primary disabled={busy || !password} onPress={() => void confirm()} />
            <Button label={t('common.cancel')} onPress={() => onDone(false)} />
          </View>
        </Panel>
      </KeyboardAvoidingView>
    </Modal>
  );
}
