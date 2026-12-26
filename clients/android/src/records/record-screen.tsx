import { ApiError } from '@omnethry/contracts';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { useFormat, useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Field, Panel, Screen, styles } from '../ui';
import { fetchRecord, type RecordDetail } from './api';
import { day } from './dates';
import { DeferChoice } from './defer-choice';
import { LastContact } from './inbox-screen';
import { kindLabel } from './record-row';
import { UndoBar, useTriage } from './triage';

export function RecordScreen({ id }: { id: string }) {
  const { link, host, retry } = useDevice();
  const { colors } = useTheme();
  const [record, setRecord] = useState<RecordDetail | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);

  const reload = useCallback(() => {
    if (!link) return;
    const mine = ++request.current;
    void fetchRecord(link, id)
      .then((found) => {
        if (mine !== request.current) return;
        setRecord(found);
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine !== request.current) return;
        if (failure instanceof ApiError && failure.status === 404) {
          setRecord(null);
          setError(t('record.missing'));
        } else {
          setError(describe(failure));
        }
      });
  }, [link, id]);

  useFollow(['record'], reload);

  const offline = host !== 'ready' && host !== 'checking';

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      <UndoBar />
      <Screen>
        {offline && (
          <Panel>
            <Body>{t('phone.offline')}</Body>
            <LastContact />
            <Button label={t('common.retry')} onPress={retry} />
          </Panel>
        )}
        {error && !offline ? (
          <Panel>
            <Body error>{error}</Body>
            <Button label={t('common.retry')} onPress={reload} />
          </Panel>
        ) : null}
        {!record && !error && !offline && <Body muted>{t('common.loading')}</Body>}
        {/* Editors start again from what is now stored. */}
        {record && <Detail key={record.revision} record={record} offline={offline} reload={reload} />}
      </Screen>
    </View>
  );
}

function Detail({ record, offline, reload }: { record: RecordDetail; offline: boolean; reload: () => void }) {
  const triage = useTriage();
  const { colors } = useTheme();
  const format = useFormat();
  const owner = useOwner();
  const [title, setTitle] = useState(record.title);
  const [deferring, setDeferring] = useState(false);
  const [copied, setCopied] = useState(false);
  const { capture, inbox, kind } = record;
  const trashed = !!record.trashedAt;
  const archived = !!record.archivedAt;
  const editable = kind === 'note' || kind === 'task';
  // Changes are never queued, so none can be made while the computer is away.
  const disabled = triage.busy || offline;
  const until = inbox?.state === 'deferred' ? (inbox.until ?? null) : null;

  const act = async (change: Promise<boolean>) => {
    await change;
    // Also after a refusal, which usually means it changed elsewhere.
    reload();
  };

  const state = [
    t(kindLabel(kind)),
    until ? t('record.deferredUntil', { date: day(until, owner?.region) }) : null,
    inbox?.state === 'filed' ? t('record.filed') : null,
    archived ? t('record.archivedState') : null,
    trashed ? t('record.trashedState') : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <Panel title={record.title}>
        <Body muted>{state}</Body>
        {editable && !trashed && (
          <>
            <Field label={t('record.title')} value={title} onChangeText={setTitle} maxLength={500} autoCorrect />
            <Button
              label={t('record.rename')}
              disabled={disabled || !title.trim() || title === record.title}
              onPress={() => void act(triage.rename(record, title, record.title))}
            />
          </>
        )}
      </Panel>

      {capture && (
        <Panel title={t('record.original')}>
          <Body muted>
            {t('record.captured', { when: format(capture.capturedAt), source: t(`source.${capture.source}`) })}
          </Body>
          {capture.sourceTitle ? <Body muted>{capture.sourceTitle}</Body> : null}
          {capture.sourceApp ? <Body muted>{t('record.fromApp', { app: capture.sourceApp })}</Body> : null}
          <Text selectable style={[styles.body, { color: colors.text }]}>
            {capture.text}
          </Text>
          <Button
            label={t(copied ? 'codes.copied' : 'codes.copy')}
            onPress={() => void Clipboard.setStringAsync(capture.text).then(() => setCopied(true))}
          />
        </Panel>
      )}

      <Panel title={t('record.actions')}>
        {trashed ? (
          <Button label={t('triage.restore')} disabled={disabled} onPress={() => void act(triage.restore(record))} />
        ) : (
          <>
            {inbox && (
              <View style={styles.actions}>
                {inbox.state !== 'filed' && (
                  <Button
                    label={t('triage.file')}
                    primary
                    disabled={disabled}
                    onPress={() => void act(triage.file(record))}
                  />
                )}
                {inbox.state !== 'filed' && (
                  <Button label={t('triage.defer')} disabled={disabled} onPress={() => setDeferring(!deferring)} />
                )}
                {inbox.state === 'deferred' && (
                  <Button
                    label={t('triage.undefer')}
                    disabled={disabled}
                    onPress={() => void act(triage.defer(record, null, until))}
                  />
                )}
                {inbox.state === 'filed' && (
                  <Button
                    label={t('triage.reopen')}
                    disabled={disabled}
                    onPress={() => void act(triage.reopen(record))}
                  />
                )}
              </View>
            )}
            {deferring && (
              <DeferChoice busy={disabled} onChoose={(date) => void act(triage.defer(record, date, until))} />
            )}
            <View style={styles.actions}>
              {kind === 'capture' && (
                <>
                  <Button
                    label={t('triage.toTask')}
                    disabled={disabled}
                    onPress={() => void act(triage.convert(record, 'task', kind))}
                  />
                  <Button
                    label={t('triage.toNote')}
                    disabled={disabled}
                    onPress={() => void act(triage.convert(record, 'note', kind))}
                  />
                </>
              )}
              {editable && capture && (
                <Button
                  label={t('triage.toCapture')}
                  disabled={disabled}
                  onPress={() => void act(triage.convert(record, 'capture', kind))}
                />
              )}
              <Button
                label={t(archived ? 'triage.unarchive' : 'triage.archive')}
                disabled={disabled}
                onPress={() => void act(archived ? triage.unarchive(record) : triage.archive(record))}
              />
              <Button label={t('triage.trash')} disabled={disabled} onPress={() => void act(triage.trash(record))} />
            </View>
          </>
        )}
      </Panel>
    </>
  );
}
