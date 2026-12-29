import type { MessageKey } from '@omnethry/design';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '../text';
import { useDevice } from '../device/context';
import { size } from '../files/size';
import { uploadStatus, uploadStopped } from '../files/status';
import { useFormat } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel, styles } from '../ui';
import { queue, type QueuedCapture, type ReviewReason } from './queue';
import { uploads, type QueuedUpload } from './uploads';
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
  const { pairing, send, restricted } = useDevice();
  const { colors } = useTheme();
  const format = useFormat();
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const { capturedAt, ...payload } = item.payload;
  // Waiting to be sent, and still not to be read until restricted records are shown.
  const withheld = !!payload.restricted && !restricted;
  const text = withheld ? '' : payload.text;
  const title = withheld ? t('sensitivity.restricted') : payload.title;
  const files = withheld ? [] : (payload.files ?? []);
  const long = text.length > 200 || text.split('\n').length > 4;
  const stopped = item.state === 'review' || item.state === 'held';
  const same = pairing?.installationId === item.installationId;
  // Enough to tell one button from another when read aloud.
  const name = (text || title || '').slice(0, 40);

  const resubmit = async () => {
    if (pairing && (await queue.resubmit(item.id, pairing, item.reason === 'conflict'))) send();
  };

  return (
    <Panel>
      <Body>{status(item, sending)}</Body>
      <Body muted>{t('phone.queue.savedAt', { when: format(capturedAt) })}</Body>
      <Text selectable numberOfLines={expanded ? undefined : 4} style={[styles.body, { color: colors.text }]}>
        {text || title}
      </Text>
      {files.map((file) => (
        <Body key={file.id} muted>{`${file.name} · ${size(file.bytes)}`}</Body>
      ))}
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
          {text ? (
            <Button
              label={t(copied ? 'codes.copied' : 'codes.copy')}
              accessibilityLabel={t('phone.queue.copyOne', { item: name })}
              onPress={() => void Clipboard.setStringAsync(text).then(() => setCopied(true))}
            />
          ) : null}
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

/** A file of a record the computer has, still to be sent. */
function Waiting({ file }: { file: QueuedUpload }) {
  const { pairing, send } = useDevice();
  const [confirming, setConfirming] = useState(false);
  const same = pairing?.installationId === file.installationId;

  return (
    <Panel>
      <Body>{uploadStatus(file)}</Body>
      <Body muted>{`${file.name} · ${size(file.bytes)}`}</Body>
      {confirming ? (
        <>
          <Body>{t('phone.queue.discardConfirm')}</Body>
          <View style={styles.actions}>
            <Button label={t('capture.discard')} primary onPress={() => void uploads.remove(file.id)} />
            <Button label={t('phone.queue.keep')} onPress={() => setConfirming(false)} />
          </View>
        </>
      ) : (
        <View style={styles.actions}>
          {uploadStopped(file) && same && (
            <Button
              label={t('file.retry')}
              accessibilityLabel={t('file.named', { action: t('file.retry'), name: file.name })}
              onPress={() => void uploads.retry(file.id).then(send)}
            />
          )}
          <Button
            label={t('capture.discard')}
            accessibilityLabel={t('phone.queue.discardOne', { item: file.name })}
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
  const { items, files, incomplete, waiting, sending, loaded, failed } = useQueue();
  const kept = items.filter((item) => item.state === 'held' && item.installationId === pairing?.installationId);

  if (failed) return <Body error>{t('error.unexpected')}</Body>;
  if (!loaded) return <Body muted>{t('common.loading')}</Body>;
  if (waiting === 0) return <Body muted>{t('phone.queue.empty')}</Body>;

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
      {files
        .filter((file) => incomplete.includes(file.recordId))
        .map((file) => (
          <Waiting key={file.id} file={file} />
        ))}
    </>
  );
}
