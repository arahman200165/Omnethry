import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from './device/context';
import { parseAddress, shortFingerprint } from './device/invitation';
import { describe } from './errors';
import { t } from './i18n';
import { useDrafts } from './notes/drafts-list';
import { useQueue } from './queue/use-queue';
import { Body, Button, Code, Field, Panel, Screen, styles } from './ui';

export function ConnectionScreen() {
  const { link, pairing, host, retry, unpair: leave, forget } = useDevice();
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState<'no' | 'asking' | 'unreachable'>('no');
  const [busy, setBusy] = useState(false);
  // Kept from the attempt to tell the computer, for letting go without it.
  const [keeping, setKeeping] = useState(true);
  const waiting = useQueue().items.length;
  const notes = useDrafts().length;
  // Whether the phone holds anything the computer does not.
  const unsent = waiting + notes;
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

  // Without an answer from the owner, what has not been sent is kept.
  const unpair = async (keep: boolean) => {
    setBusy(true);
    setError('');
    setKeeping(keep);
    try {
      await leave(keep);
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
            {leaving === 'asking' && waiting > 0 && <Body>{t('phone.unpair.waiting', { count: waiting })}</Body>}
            {leaving === 'asking' && notes > 0 && <Body>{t('phone.unpair.drafts', { count: notes })}</Body>}
            <View style={styles.actions}>
              {leaving === 'asking' && unsent === 0 && (
                <Button label={t('phone.unpair')} primary disabled={busy} onPress={() => void unpair(true)} />
              )}
              {leaving === 'asking' && unsent > 0 && (
                <>
                  <Button label={t('phone.unpair.keep')} primary disabled={busy} onPress={() => void unpair(true)} />
                  <Button label={t('phone.unpair.delete')} disabled={busy} onPress={() => void unpair(false)} />
                </>
              )}
              {leaving === 'unreachable' && (
                <Button label={t('phone.unpair.anyway')} primary disabled={busy} onPress={() => void forget(keeping)} />
              )}
              <Button label={t('common.cancel')} onPress={() => setLeaving('no')} />
            </View>
          </>
        )}
        {error ? <Body error>{error}</Body> : null}
      </Panel>
    </Screen>
  );
}
