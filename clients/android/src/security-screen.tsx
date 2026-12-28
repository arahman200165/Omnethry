import { call, type components } from '@omnethry/contracts';
import { useState } from 'react';
import { View } from 'react-native';
import { useDevice, useFollow } from './device/context';
import { native } from './device/native';
import { describe } from './errors';
import { useFormat } from './format';
import { t } from './i18n';
import { Body, Button, Checkbox, Field, Panel, Screen, styles } from './ui';

type Device = components['schemas']['DeviceSummary'];
type Session = components['schemas']['SessionSummary'];

export function SecurityScreen() {
  const { link, pairing } = useDevice();
  const format = useFormat();
  const [devices, setDevices] = useState<Device[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [unpairToo, setUnpairToo] = useState(false);

  const load = async () => {
    if (!link) return;
    try {
      const [paired, signedIn] = await Promise.all([
        call(link.client.GET('/api/v1/devices')),
        call(link.client.GET('/api/v1/sessions')),
      ]);
      setDevices(paired);
      setSessions(signedIn);
      setLoadError('');
    } catch (failure) {
      setLoadError(describe(failure));
    }
  };
  useFollow(['devices', 'session'], () => void load());

  const change = async (type: string, payload: unknown, subjectId?: string) => {
    if (!link) return;
    setBusy(true);
    setError('');
    try {
      await link.command(type, payload, { subjectId });
      setRenaming(null);
      await load();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {loadError ? (
        <Panel>
          <Body error>{loadError}</Body>
          <Button label={t('common.retry')} onPress={() => void load()} />
        </Panel>
      ) : null}
      {error ? <Body error>{error}</Body> : null}

      <Fingerprint />

      <Panel title={t('devices.title')}>
        {devices.map((device) => (
          <View key={device.id} style={styles.field}>
            <Body>
              {device.label}
              {device.id === pairing?.deviceId ? ` (${t('phone.thisPhone')})` : ''}
            </Body>
            <Body muted>{t('devices.lastContact', { when: format(device.lastContactAt) })}</Body>
            {renaming?.id === device.id ? (
              <>
                <Field
                  label={t('devices.name')}
                  value={renaming.label}
                  maxLength={60}
                  onChangeText={(label) => setRenaming({ id: device.id, label })}
                />
                <View style={styles.actions}>
                  <Button
                    label={t('preferences.save')}
                    primary
                    disabled={busy || !renaming.label.trim()}
                    onPress={() => void change('device.rename', { label: renaming.label.trim() }, device.id)}
                  />
                  <Button label={t('common.cancel')} onPress={() => setRenaming(null)} />
                </View>
              </>
            ) : (
              <View style={styles.actions}>
                <Button
                  label={t('devices.rename')}
                  accessibilityLabel={t('devices.renameOne', { device: device.label })}
                  onPress={() => setRenaming({ id: device.id, label: device.label })}
                />
                {/* This phone is unpaired from Connection, which also clears it. */}
                {device.id !== pairing?.deviceId && (
                  <Button
                    label={t('devices.unpair')}
                    accessibilityLabel={t('devices.unpairOne', { device: device.label })}
                    disabled={busy}
                    onPress={() => void change('device.revoke', {}, device.id)}
                  />
                )}
              </View>
            )}
          </View>
        ))}
      </Panel>

      <Panel title={t('security.sessions')}>
        {sessions.map((session) => (
          <View key={session.id} style={styles.field}>
            <Body>{session.client}</Body>
            <Body muted>{t('security.lastActive', { when: format(session.lastActiveAt) })}</Body>
            <View style={styles.actions}>
              <Button
                label={t('security.signOut')}
                accessibilityLabel={t('security.signOutSession', {
                  client: session.client,
                  when: format(session.lastActiveAt),
                })}
                disabled={busy}
                onPress={() => void change('session.revoke', {}, session.id)}
              />
            </View>
          </View>
        ))}
        <Checkbox label={t('security.unpair')} checked={unpairToo} onChange={setUnpairToo} />
        <Button
          label={t('security.signOutAll')}
          disabled={busy}
          onPress={() => void change('session.revoke_all', { unpairDevices: unpairToo })}
        />
      </Panel>
    </Screen>
  );
}

/** Lets this phone show and approve restricted records after a fingerprint instead of the password. */
function Fingerprint() {
  const { link } = useDevice();
  const [set, setSet] = useState(() => native.hasFingerprintKey());
  // Null until the owner asks to set it up.
  const [password, setPassword] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const usable = native.canUseFingerprint();

  const add = async () => {
    if (!link || !password) return;
    setBusy(true);
    setError('');
    try {
      await link.addFingerprint(password);
      setSet(true);
      setPassword(null);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={t('phone.fingerprint.title')}>
      <Body muted>{t(usable ? 'phone.fingerprint.intro' : 'phone.fingerprint.none')}</Body>
      {set && <Body>{t('phone.fingerprint.on')}</Body>}
      {set && (
        <Button
          label={t('phone.fingerprint.remove')}
          onPress={() => void link?.removeFingerprint().then(() => setSet(false))}
        />
      )}
      {!set && usable && password === null && (
        <Button label={t('phone.fingerprint.add')} onPress={() => setPassword('')} />
      )}
      {!set && password !== null && (
        <>
          <Field
            label={t('field.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoFocus
            autoComplete="current-password"
            onSubmitEditing={() => void add()}
            error={error}
          />
          <View style={styles.actions}>
            <Button
              label={t('phone.fingerprint.add')}
              primary
              disabled={busy || !password}
              onPress={() => void add()}
            />
            <Button label={t('common.cancel')} onPress={() => setPassword(null)} />
          </View>
        </>
      )}
    </Panel>
  );
}
