import { useState } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDevice } from './device/context';
import { normalizeCode, parseAddress, readInvitation, shortFingerprint, type Invitation } from './device/invitation';
import { native } from './device/native';
import { describe } from './errors';
import { t } from './i18n';
import { DraftsList } from './notes/drafts-list';
import { QueueList } from './queue/queue-list';
import { useTheme } from './theme';
import { Body, Button, Code, Field, Panel, Screen, styles, Wordmark } from './ui';

const phoneName = () => String((Platform.constants as { Model?: string } | undefined)?.Model ?? '').slice(0, 60);

type Step = { name: 'start' } | { name: 'manual' } | { name: 'confirm'; invitation: Invitation };

export function PairScreen() {
  const { colors } = useTheme();
  const { pair, ended, held, heldDrafts } = useDevice();
  const [step, setStep] = useState<Step>({ name: 'start' });
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [label, setLabel] = useState(phoneName);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  };

  const go = (next: Step) => {
    setError('');
    setStep(next);
  };

  const scan = () =>
    run(async () => {
      const text = await native.scanQrCode(t('phone.pair.aim'), t('common.cancel'));
      if (text === null) return;
      const invitation = readInvitation(text);
      if (invitation) go({ name: 'confirm', invitation });
      else setError(t('phone.pair.notOurs'));
    });

  /** Reads the fingerprint of what answers, for the owner to compare. Nothing is sent yet. */
  const look = () =>
    run(async () => {
      const parsed = parseAddress(address);
      if (!parsed || normalizeCode(code).length === 0) {
        setError(t('phone.pair.incomplete'));
        return;
      }
      const pin = await native.probe(parsed.host, parsed.port);
      go({ name: 'confirm', invitation: { addresses: [parsed.address], pin, code } });
    });

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <Screen>
        <Wordmark />
        {step.name === 'start' && ended?.how === 'revoked' && (
          <Panel>
            <Body>{t('phone.pair.revoked')}</Body>
          </Panel>
        )}
        {step.name === 'start' && ended?.how === 'ended' && (
          <Panel>
            <Body>
              {t(
                ended.held > 0
                  ? 'phone.pair.endedHeld'
                  : ended.drafts > 0
                    ? 'phone.pair.endedDrafts'
                    : 'phone.pair.ended',
              )}
            </Body>
          </Panel>
        )}

        {step.name === 'start' && (
          <Panel title={t('phone.pair.title')}>
            <Body>{t('phone.pair.intro')}</Body>
            <Button label={t('phone.pair.scan')} primary disabled={busy} onPress={() => void scan()} />
            <Button label={t('phone.pair.manual')} onPress={() => go({ name: 'manual' })} />
          </Panel>
        )}

        {step.name === 'manual' && (
          <Panel title={t('phone.pair.manual')}>
            <Body muted>{t('phone.pair.manual.intro')}</Body>
            <Field label={t('pair.address')} value={address} onChangeText={setAddress} keyboardType="url" />
            <Field label={t('pair.code')} value={code} onChangeText={setCode} autoCapitalize="characters" />
            <View style={styles.actions}>
              <Button label={t('phone.continue')} primary disabled={busy} onPress={() => void look()} />
              <Button label={t('common.cancel')} onPress={() => go({ name: 'start' })} />
            </View>
          </Panel>
        )}

        {step.name === 'confirm' && (
          <Panel title={t('phone.trust.title')}>
            <Body>{t('phone.trust.compare')}</Body>
            <Code>{shortFingerprint(step.invitation.pin)}</Code>
            <Body muted>{step.invitation.addresses[0]}</Body>
            <Field label={t('phone.trust.name')} value={label} onChangeText={setLabel} maxLength={60} />
            <View style={styles.actions}>
              <Button
                label={t('phone.trust.confirm')}
                primary
                disabled={busy || !label.trim()}
                onPress={() => void run(() => pair(step.invitation, label.trim()))}
              />
              <Button label={t('common.cancel')} disabled={busy} onPress={() => go({ name: 'start' })} />
            </View>
          </Panel>
        )}

        {busy && <Body muted>{t('common.loading')}</Body>}
        {error ? <Body error>{error}</Body> : null}

        {step.name === 'start' && held > 0 && (
          <>
            <Panel title={t('phone.queue.kept')}>
              <Body muted>{t('phone.queue.kept.intro')}</Body>
            </Panel>
            <QueueList />
          </>
        )}
        {step.name === 'start' && heldDrafts > 0 && <DraftsList />}
      </Screen>
    </SafeAreaView>
  );
}
