import type { AttachmentInfo } from '@omnethry/contracts/files';
import { maximumFiles } from '@omnethry/contracts/files';
import { spacing } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { describe } from '../errors';
import { t } from '../i18n';
import { declaration, uploads, type QueuedUpload } from '../queue/uploads';
import { useQueue } from '../queue/use-queue';
import type { RecordDetail } from '../records/api';
import { Body, Button, Panel, styles } from '../ui';
import { Attacher } from './attacher';
import { prepare } from './choose';
import { size } from './size';
import { uploadStatus, uploadStopped } from './status';
import { useAttachments } from './use-attachments';
import { useCopy } from './viewed';

/** The small picture of a stored file, once it has been fetched. */
export function Thumbnail({ id }: { id: string }) {
  const { uri } = useCopy({ id, variant: 'preview', name: 'preview.jpg', contentType: 'image/jpeg' });
  // Its name is beside it.
  return uri ? <Image source={{ uri }} resizeMode="contain" accessibilityElementsHidden style={own.thumbnail} /> : null;
}

const problems = {
  typeMismatch: 'file.problem.typemismatch',
  damaged: 'file.problem.damaged',
  tooManyPixels: 'file.problem.toomanypixels',
  unreadable: 'file.problem.unreadable',
} as const;

export const problemKey = (problem: string) => problems[problem as keyof typeof problems] ?? problems.damaged;

function Row({
  file,
  upload,
  recordId,
  disabled,
  trashed,
  change,
}: {
  file: AttachmentInfo;
  upload: QueuedUpload | undefined;
  recordId: string;
  disabled: boolean;
  trashed: boolean;
  change: (type: 'attachment.remove', attachmentId: string) => void;
}) {
  const { send } = useDevice();
  const router = useRouter();
  const openable = file.state === 'ready' || file.state === 'quarantined';
  const state =
    file.state === 'pending'
      ? upload
        ? uploadStatus(upload)
        : t('file.state.pending')
      : file.state === 'missing'
        ? t('file.state.missing')
        : file.state === 'quarantined'
          ? [t('file.state.quarantined'), file.problem ? t(problemKey(file.problem)) : null].filter(Boolean).join(' ')
          : null;

  return (
    <View style={styles.field}>
      {file.state === 'ready' && file.hasPreview && <Thumbnail id={file.id} />}
      <Body>{file.name}</Body>
      <Body muted>{size(Number(file.bytes))}</Body>
      {state && <Body muted>{state}</Body>}
      <View style={styles.actions}>
        {openable && (
          <Button
            label={t('file.open')}
            accessibilityLabel={t('file.named', { action: t('file.open'), name: file.name })}
            onPress={() => router.push({ pathname: '/file/[id]', params: { id: file.id, record: recordId } })}
          />
        )}
        {file.state === 'pending' && upload && uploadStopped(upload) && (
          <Button
            label={t('file.retry')}
            accessibilityLabel={t('file.named', { action: t('file.retry'), name: file.name })}
            onPress={() => void uploads.retry(file.id).then(send)}
          />
        )}
        {!trashed && (
          <Button
            label={t('file.remove')}
            accessibilityLabel={t('file.unchoose', { name: file.name })}
            disabled={disabled}
            onPress={() => change('attachment.remove', file.id)}
          />
        )}
      </View>
    </View>
  );
}

/** A record's files: what each is, whether its bytes have arrived, and what can be done with it. */
export function RecordFiles({
  record,
  offline,
  reload,
}: {
  record: RecordDetail;
  offline: boolean;
  reload: () => void;
}) {
  const { link, pairing, send } = useDevice();
  const local = useQueue().files.filter((file) => file.recordId === record.id);
  const attached = useAttachments();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showRemoved, setShowRemoved] = useState(false);
  // One ID for one addition, so that pressing Add again after a lost reply cannot add twice.
  const pending = useRef<{ content: string; id: string; at: string } | null>(null);
  const waiting = useRef(local.length);

  // One that has arrived is no longer on this phone, and the record says what became of it.
  useEffect(() => {
    if (local.length < waiting.current) reload();
    waiting.current = local.length;
  }, [local.length, reload]);

  const files = record.files ?? [];
  const present = files.filter((file) => !file.removedAt);
  const removed = files.filter((file) => file.removedAt);
  const trashed = !!record.trashedAt;
  // Changes are never queued, so none can be made while the computer is away.
  const disabled = busy || offline;

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      uploads.stopNotice();
      setError(describe(failure));
    } finally {
      setBusy(false);
      reload();
    }
  };

  const change = (type: 'attachment.remove' | 'attachment.restore', attachmentId: string) =>
    void act(async () => {
      await link!.command(type, { attachmentId }, { subjectId: record.id });
      // Put back, it is sent again if this phone still has it.
      if (type === 'attachment.restore') send();
    });

  const add = () =>
    act(async () => {
      uploads.startNotice();
      const prepared = await prepare(attached.files, attached.removeLocation);
      const content = JSON.stringify(prepared.map((file) => [file.id, file.digest]));
      if (pending.current?.content !== content) {
        pending.current = { content, id: native.randomUuid(), at: new Date().toISOString() };
      }
      await uploads.declare(record.id, prepared, pairing!, () =>
        link!.command(
          'attachment.add',
          { files: prepared.map(declaration) },
          { subjectId: record.id, commandId: pending.current!.id, occurredAt: pending.current!.at },
        ),
      );
      attached.reset();
      send();
    });

  if (!present.length && !removed.length && (trashed || offline)) return null;

  return (
    <Panel title={t('file.section')}>
      {present.map((file) => (
        <Row
          key={file.id}
          file={file}
          upload={local.find((upload) => upload.id === file.id)}
          recordId={record.id}
          disabled={disabled}
          trashed={trashed}
          change={change}
        />
      ))}
      {removed.length > 0 && (
        <>
          <Button
            label={t('file.removedList', { count: removed.length })}
            onPress={() => setShowRemoved(!showRemoved)}
          />
          {showRemoved &&
            removed.map((file) => (
              <View key={file.id} style={styles.field}>
                <Body muted>{`${file.name} · ${size(Number(file.bytes))}`}</Body>
                {!trashed && (
                  <Button
                    label={t('file.restore')}
                    accessibilityLabel={t('file.named', { action: t('file.restore'), name: file.name })}
                    disabled={disabled}
                    onPress={() => change('attachment.restore', file.id)}
                  />
                )}
              </View>
            ))}
        </>
      )}
      {!trashed && offline && <Body muted>{t('phone.file.needsHost')}</Body>}
      {!trashed && !offline && present.length < maximumFiles && (
        <>
          <Attacher
            files={attached.files}
            onChange={attached.setFiles}
            removeLocation={attached.removeLocation}
            onRemoveLocation={attached.setRemoveLocation}
            held={present.length}
            disabled={busy}
          />
          {attached.files.length > 0 && (
            <Button label={t('phone.file.attach')} primary disabled={busy} onPress={() => void add()} />
          )}
        </>
      )}
      {error ? <Body error>{error}</Body> : null}
    </Panel>
  );
}

const own = StyleSheet.create({
  thumbnail: { width: spacing.xl * 4, height: spacing.xl * 4 },
});
