import { useState } from 'react';
import { KeyboardAvoidingView, Modal, View } from 'react-native';
import type { HostLink } from './device/link';
import { describe } from './errors';
import { t } from './i18n';
import { useTheme } from './theme';
import { Body, Button, Field, Panel, styles } from './ui';

/** Asks for the owner's password, for a change the host will not take without it. */
export function PasswordSheet({ link, onDone }: { link: HostLink; onDone: (confirmed: boolean) => void }) {
  const { colors } = useTheme();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    try {
      await link.confirmPassword(password);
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
        <Panel title={t('confirm.title')}>
          <Body>{t('confirm.intro')}</Body>
          <Field
            label={t('field.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoFocus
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
