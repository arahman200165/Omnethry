import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from './device/context';
import { parseAddress, shortFingerprint } from './device/invitation';
import { describe } from './errors';
import { t } from './i18n';
import { Body, Button, Code, Field, Panel, Screen, styles } from './ui';

export function ConnectionScreen() {
  const { link, pairing, host, retry, unpair: leave, forget } = useDevice();
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState<'no' | 'asking' | 'unreachable'>('no');
  const [busy, setBusy] = useState(false);
  if (!link || !pairing) return null;

  const add = async () => {
    const parsed = parseAddress(address);
    if (!parsed) {
      setError(t('phone.connection.badAddress'));
      return;
    }
    setError('');
    setAddress('');
    // Tried first from now on.
    await link.setAddresses([parsed.address, ...pairing.addresses]);
    retry();
  };

  const unpair = async () => {
    setBusy(true);
    setError('');
    try {
      await leave();
    } catch (failure) {
      setBusy(false);
      setError(describe(failure));
      // The phone can still let go; the computer then lists it until it is unpaired there.
      setLeaving('unreachable');
    }
  };

  return (
    <Screen>
      <Panel title={t('phone.connection.host')}>
        {host === 'changed' && <Body error>{t('phone.error.changed')}</Body>}
        <Body muted>{t('network.fingerprint')}</Body>
        <Code>{shortFingerprint(pairing.pin)}</Code>
      </Panel>

      <Panel title={t('phone.connection.addresses')}>
        <Body muted>{t('phone.connection.addresses.intro')}</Body>
        {pairing.addresses.map((item) => (
          <View key={item} style={styles.actions}>
            <Code>{item}</Code>
            {pairing.addresses.length > 1 && (
              <Button
                label={t('phone.remove')}
                accessibilityLabel={t('phone.removeOne', { item })}
                onPress={() => void link.setAddresses(pairing.addresses.filter((other) => other !== item))}
              />
            )}
          </View>
        ))}
        <Field label={t('phone.connection.newAddress')} value={address} onChangeText={setAddress} keyboardType="url" />
        <Button label={t('phone.connection.use')} disabled={!address.trim()} onPress={() => void add()} />
      </Panel>

      <Panel title={t('phone.unpair.title')}>
        {leaving === 'no' && <Button label={t('phone.unpair')} onPress={() => setLeaving('asking')} />}
        {leaving !== 'no' && (
          <>
            <Body>{t(leaving === 'asking' ? 'phone.unpair.confirm' : 'phone.unpair.unreachable')}</Body>
            <View style={styles.actions}>
              <Button
                label={t(leaving === 'asking' ? 'phone.unpair' : 'phone.unpair.anyway')}
                primary
                disabled={busy}
                onPress={() => void (leaving === 'asking' ? unpair() : forget())}
              />
              <Button label={t('common.cancel')} onPress={() => setLeaving('no')} />
            </View>
          </>
        )}
        {error ? <Body error>{error}</Body> : null}
      </Panel>
    </Screen>
  );
}
