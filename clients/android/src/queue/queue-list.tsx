import type { MessageKey } from '@omnethry/design';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useDevice } from '../device/context';
import { useFormat } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel, styles } from '../ui';
import { queue, type QueuedCapture, type ReviewReason } from './queue';
import { useQueue } from './use-queue';

const reasons: Record<ReviewReason, MessageKey> = {
  expired: 'phone.queue.reason.expired',
  epoch: 'phone.queue.reason.epoch',
  installation: 'phone.queue.reason.installation',
  rejected: 'phone.queue.reason.rejected',
  conflict: 'phone.queue.reason.conflict',
};

/** How a waiting capture stands, in words. */
export function status(item: QueuedCapture, sending: boolean): string {
  if (sending) return t('phone.queue.sending');
  if (item.state === 'paused') return t('phone.queue.paused');
  if (item.state === 'held') return t('phone.queue.held');
  if (item.state === 'review') return t(reasons[item.reason ?? 'rejected']);
  return t(item.attempts > 0 ? 'phone.queue.retrying' : 'phone.capture.saved');
}

function Item({ item, sending }: { item: QueuedCapture; sending: boolean }) {
  const { pairing, send } = useDevice();
  const { colors } = useTheme();
  const format = useFormat();
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const { text, capturedAt } = item.payload;
  const long = text.length > 200 || text.split('\n').length > 4;
  const stopped = item.state === 'review' || item.state === 'held';
  const same = pairing?.installationId === item.installationId;
  // Enough to tell one button from another when read aloud.
  const name = text.slice(0, 40);

  const resubmit = async () => {
    if (pairing && (await queue.resubmit(item.id, pairing, item.reason === 'conflict'))) send();
  };

  return (
    <Panel>
      <Body>{status(item, sending)}</Body>
      <Body muted>{t('phone.queue.savedAt', { when: format(capturedAt) })}</Body>
      <Text selectable numberOfLines={expanded ? undefined : 4} style={[styles.body, { color: colors.text }]}>
        {text}
      </Text>
      {long && (
        <Button
          label={t(expanded ? 'phone.queue.showLess' : 'phone.queue.showAll')}
          onPress={() => setExpanded(!expanded)}
        />
      )}
      {stopped && pairing && !same && <Body muted>{t('phone.queue.otherComputer')}</Body>}
      {confirming ? (
        <>
          <Body>{t('phone.queue.discardConfirm')}</Body>
          <View style={styles.actions}>
            <Button label={t('capture.discard')} primary onPress={() => void queue.discard(item.id)} />
            <Button label={t('phone.queue.keep')} onPress={() => setConfirming(false)} />
          </View>
        </>
      ) : (
        <View style={styles.actions}>
          {!stopped && pairing && (
            <Button
              label={t('phone.queue.retryNow')}
              accessibilityLabel={t('phone.queue.retryOne', { item: name })}
              disabled={sending}
              onPress={() => void queue.retry(item.id).then(send)}
            />
          )}
          {stopped && same && (
            <Button
              label={t(item.reason === 'conflict' ? 'phone.queue.sendNew' : 'phone.queue.send')}
              accessibilityLabel={t('phone.queue.sendOne', { item: name })}
              primary
              onPress={() => void resubmit()}
            />
          )}
          <Button
            label={t(copied ? 'codes.copied' : 'codes.copy')}
            accessibilityLabel={t('phone.queue.copyOne', { item: name })}
            onPress={() => void Clipboard.setStringAsync(text).then(() => setCopied(true))}
          />
          <Button
            label={t('capture.discard')}
            accessibilityLabel={t('phone.queue.discardOne', { item: name })}
            disabled={sending}
            onPress={() => setConfirming(true)}
          />
        </View>
      )}
    </Panel>
  );
}

/** Everything still on this phone, with what can be done about each. */
export function QueueList() {
  const { pairing, send } = useDevice();
  const { items, sending, loaded, failed } = useQueue();
  const kept = items.filter((item) => item.state === 'held' && item.installationId === pairing?.installationId);

  if (failed) return <Body error>{t('error.unexpected')}</Body>;
  if (!loaded) return <Body muted>{t('common.loading')}</Body>;
  if (items.length === 0) return <Body muted>{t('phone.queue.empty')}</Body>;

  return (
    <>
      {kept.length > 1 && (
        <Button
          label={t('phone.queue.sendAll')}
          onPress={() =>
            void (async () => {
              for (const item of kept) await queue.resubmit(item.id, pairing!);
              send();
            })()
          }
        />
      )}
      {items.map((item) => (
        <Item key={item.id} item={item} sending={sending === item.id} />
      ))}
    </>
  );
}
