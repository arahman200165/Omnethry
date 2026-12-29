import { ApiError } from '@omnethry/contracts';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../text';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { RecordFiles } from '../files/record-files';
import { useFormat, useOwner } from '../format';
import { t } from '../i18n';
import { DraftCard } from '../notes/drafts-list';
import { MarkdownView } from '../notes/markdown-view';
import { NoteEditor } from '../notes/note-editor';
import { noteSessions, type Opened, type Session } from '../notes/sessions';
import { useTheme } from '../theme';
import { Body, Button, Field, Panel, Screen, styles } from '../ui';
import { fetchRecord, savedNote, type RecordDetail } from './api';
import { day } from './dates';
import { DeferChoice } from './defer-choice';
import { RecordHistory } from './history';
import { useRecordMenu } from './record-menu';
import { RecordPlanningPanel } from './record-planning';
import { LastContact } from './inbox-screen';
import { LinksPanel } from './links-panel';
import { NewTask } from './new-task';
import { kindLabel } from './record-row';
import { TagsPanel } from './tags-panel';
import { UndoBar, useTriage } from './triage';

/** The note's editing session, or the draft that cannot have one, found when there is enough to go on. */
function useNote(id: string, record: RecordDetail | null, failure: Failure | null, offline: boolean): Opened {
  const { link } = useDevice();
  const [opened, setOpened] = useState<{ id: string; value: Opened } | null>(null);
  const [dropped, setDropped] = useState(0);
  const missing = !!failure?.missing;
  const failed = !!failure && !failure.missing;

  useEffect(() => noteSessions.subscribe(() => setDropped((times) => times + 1)), []);
  useEffect(() => noteSessions.show(id), [id]);

  const sensitivity = record?.sensitivity;
  const open = !!opened;
  useEffect(() => {
    if (sensitivity) void noteSessions.mark(id, sensitivity === 'restricted').catch(() => undefined);
  }, [id, sensitivity, open]);

  useEffect(() => {
    if (!link) return;
    let current = true;
    // Undefined until the computer has answered, and null where it has no note.
    const saved = record ? savedNote(record) : missing ? null : undefined;
    const unreachable = !record && (offline || failed);
    void noteSessions
      .open(link, id, { saved, unreachable })
      .then((value) => current && setOpened({ id, value }))
      // Without the phone's own data there is no draft to show.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [link, id, record, missing, failed, offline, dropped]);

  return opened?.id === id ? opened.value : null;
}

interface Failure {
  text: string;
  /** The computer answered that there is nothing under this ID. */
  missing: boolean;
}

export function RecordScreen({ id }: { id: string }) {
  const { link, host, retry } = useDevice();
  const router = useRouter();
  const { colors } = useTheme();
  const [record, setRecord] = useState<RecordDetail | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const request = useRef(0);

  const reload = useCallback(() => {
    if (!link) return;
    const mine = ++request.current;
    void fetchRecord(link, id)
      .then((found) => {
        if (mine !== request.current) return;
        setRecord(found);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (mine !== request.current) return;
        if (failure instanceof ApiError && failure.status === 404) {
          setRecord(null);
          setError({ text: t('record.missing'), missing: true });
        } else {
          setError({ text: describe(failure), missing: false });
        }
      });
  }, [link, id]);

  useFollow(['record', 'tags'], reload);

  const offline = host !== 'ready' && host !== 'checking';
  const opened = useNote(id, record, error, offline);
  const session = opened && 'session' in opened ? opened.session : null;
  const orphan = opened && 'orphan' in opened ? opened.orphan : null;
  // A task's or project's description is a note's text, opened only when asked for.
  const [describing, setDescribing] = useState(false);
  const described = !!record?.note && record.kind !== 'note';
  const editor = session && (!record || record.kind === 'note' || session.sync.dirty || (described && describing)) && (
    <NoteEditor
      key={session.noteId}
      session={session}
      record={record}
      offline={offline}
      reload={reload}
      onDiscardNew={() => router.back()}
    />
  );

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
        {/* A note being made is not there yet, which is no fault. */}
        {error && !offline && !(error.missing && session) ? (
          <Panel>
            <Body error>{error.text}</Body>
            <Button label={t('common.retry')} onPress={reload} />
          </Panel>
        ) : null}
        {!record && !session && !error && !offline && <Body muted>{t('common.loading')}</Body>}
        {orphan && (
          <DraftCard
            draft={orphan}
            message={t(
              orphan.installationId !== link?.pairing.installationId
                ? 'phone.queue.otherComputer'
                : record
                  ? 'note.blocked.notNote'
                  : 'note.blocked.other',
            )}
          />
        )}
        {/* The editor keeps its place as the record around it arrives, or the keyboard would be lost. */}
        {/* A note's editor already shows its title, and nothing may push it down while it is typed in. */}
        {record && record.kind !== 'note' ? (
          <Heading
            record={record}
            session={session}
            offline={offline}
            reload={reload}
            // The open description has the title in it.
            titled={!!editor}
          />
        ) : null}
        {described && !describing && !session?.sync.dirty ? (
          <Panel title={t('task.description')}>
            {record!.note!.body ? (
              <MarkdownView
                body={record!.note!.body}
                links={record!.links?.outgoing ?? []}
                onOpen={(other) => router.push({ pathname: '/record/[id]', params: { id: other } })}
              />
            ) : null}
            <Button label={t('task.descriptionEdit')} onPress={() => setDescribing(true)} />
          </Panel>
        ) : null}
        {editor}
        {record && record.kind === 'note' ? (
          <Heading record={record} session={session} offline={offline} reload={reload} />
        ) : null}
        {record ? <Details record={record} session={session} offline={offline} reload={reload} /> : null}
      </Screen>
    </View>
  );
}

interface Shown {
  record: RecordDetail;
  session: Session | null;
  offline: boolean;
  reload: () => void;
}

/** Makes a change to the record, saving any text still on its way first. */
function useAct({ record, session, reload }: Shown) {
  const { link } = useDevice();

  return async (change: (target: RecordDetail) => Promise<boolean>) => {
    let target = record;
    const sync = session?.sync;
    // The change is then made to what saving leaves.
    if (sync && (sync.state === 'pending' || sync.state === 'saving' || sync.version > (record.note?.version ?? 0))) {
      await sync.flush();
      target = await fetchRecord(link!, record.id).catch(() => record);
    }

    const done = await change(target);
    // Also after a refusal, which usually means it changed elsewhere.
    reload();
    return done;
  };
}

/** What the record is, and a task's or project's title. */
function Heading({ titled, ...shown }: Shown & { titled?: boolean }) {
  const { record, offline } = shown;
  const triage = useTriage();
  const owner = useOwner();
  const act = useAct(shown);
  // Null while untouched, so that a title changed elsewhere shows and typing is not lost.
  const [typed, setTyped] = useState<string | null>(null);
  const title = typed ?? record.title;
  const { inbox, kind } = record;
  const trashed = !!record.trashedAt;
  const until = inbox?.state === 'deferred' ? (inbox.until ?? null) : null;

  const state = [
    t(kindLabel(kind)),
    until ? t('record.deferredUntil', { date: day(until, owner?.region) }) : null,
    inbox?.state === 'filed' ? t('record.filed') : null,
    record.archivedAt ? t('record.archivedState') : null,
    trashed ? t('record.trashedState') : null,
    record.sensitivity && record.sensitivity !== 'ordinary' ? t(`sensitivity.${record.sensitivity}`) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Panel title={kind === 'note' ? undefined : record.title}>
      <Body muted>{state}</Body>
      {record.sensitivity !== record.ownSensitivity && <Body muted>{t('sensitivity.inherited')}</Body>}
      {(kind === 'task' || kind === 'project') && !trashed && !titled && (
        <>
          <Field label={t('record.title')} value={title} onChangeText={setTyped} maxLength={500} autoCorrect />
          <Button
            label={t('record.rename')}
            disabled={triage.busy || offline || !title.trim() || title === record.title}
            onPress={() =>
              void act((target) => triage.rename(target, title, target.title)).then((done) => done && setTyped(null))
            }
          />
        </>
      )}
    </Panel>
  );
}

function Details(shown: Shown) {
  const { record, offline, reload } = shown;
  const triage = useTriage();
  const { colors } = useTheme();
  const format = useFormat();
  const act = useAct(shown);
  const menu = useRecordMenu();
  const [deferring, setDeferring] = useState(false);
  const [copied, setCopied] = useState(false);
  const [linked, setLinked] = useState(false);
  const [acting, setActing] = useState(false);
  const router = useRouter();
  const { capture, inbox, kind } = record;
  const trashed = !!record.trashedAt;
  const archived = !!record.archivedAt;
  const editable = kind === 'note' || kind === 'task';
  // Changes are never queued, so none can be made while the computer is away.
  const disabled = triage.busy || offline;
  const until = inbox?.state === 'deferred' ? (inbox.until ?? null) : null;

  return (
    <>
      {capture && (
        <Panel title={capture.text ? t('record.original') : undefined}>
          <Body muted>
            {t('record.captured', { when: format(capture.capturedAt), source: t(`source.${capture.source}`) })}
          </Body>
          {capture.sourceTitle ? <Body muted>{capture.sourceTitle}</Body> : null}
          {capture.sourceApp ? <Body muted>{t('record.fromApp', { app: capture.sourceApp })}</Body> : null}
          {/* A capture of files alone has no words to show. */}
          {capture.text ? (
            <>
              <Text selectable style={[styles.body, { color: colors.text }]}>
                {capture.text}
              </Text>
              <Button
                label={t(copied ? 'codes.copied' : 'codes.copy')}
                onPress={() => void Clipboard.setStringAsync(capture.text).then(() => setCopied(true))}
              />
            </>
          ) : null}
        </Panel>
      )}

      <RecordPlanningPanel record={record} offline={offline} reload={reload} />

      <RecordFiles record={record} offline={offline} reload={reload} />

      <Panel title={t('record.actions')}>
        <Button label={t('menu.all')} disabled={offline} onPress={() => menu.open(record.id)} />
        {trashed ? (
          <>
            <Button label={t('triage.restore')} disabled={disabled} onPress={() => void act(triage.restore)} />
            <Button
              label={t('purge.action')}
              destructive
              disabled={disabled}
              onPress={() => menu.open(record.id, 'purge')}
            />
          </>
        ) : (
          <>
            {inbox && (
              <View style={styles.actions}>
                {inbox.state !== 'filed' && (
                  <Button label={t('triage.file')} primary disabled={disabled} onPress={() => void act(triage.file)} />
                )}
                {inbox.state !== 'filed' && (
                  <Button label={t('triage.defer')} disabled={disabled} onPress={() => setDeferring(!deferring)} />
                )}
                {inbox.state === 'deferred' && (
                  <Button
                    label={t('triage.undefer')}
                    disabled={disabled}
                    onPress={() => void act((target) => triage.defer(target, null, until))}
                  />
                )}
                {inbox.state === 'filed' && (
                  <Button label={t('triage.reopen')} disabled={disabled} onPress={() => void act(triage.reopen)} />
                )}
              </View>
            )}
            {deferring && (
              <DeferChoice
                busy={disabled}
                onChoose={(date) =>
                  void act((target) => triage.defer(target, date, until)).then((done) => done && setDeferring(false))
                }
              />
            )}
            <View style={styles.actions}>
              {kind === 'capture' && (
                <>
                  <Button
                    label={t('triage.toTask')}
                    disabled={disabled}
                    onPress={() => void act((target) => triage.convert(target, 'task', kind))}
                  />
                  <Button
                    label={t('triage.toNote')}
                    disabled={disabled}
                    onPress={() => void act((target) => triage.convert(target, 'note', kind))}
                  />
                </>
              )}
              {editable && capture && (
                <Button
                  label={t('triage.toCapture')}
                  disabled={disabled}
                  onPress={() => void act((target) => triage.convert(target, 'capture', kind))}
                />
              )}
              {(kind === 'capture' || kind === 'note') && (
                <Button label={t('task.linked')} disabled={disabled} onPress={() => setActing(true)} />
              )}
              <Button
                label={t(archived ? 'triage.unarchive' : 'triage.archive')}
                disabled={disabled}
                onPress={() => void act(archived ? triage.unarchive : triage.archive)}
              />
              <Button label={t('triage.trash')} disabled={disabled} onPress={() => void act(triage.trash)} />
            </View>
          </>
        )}
      </Panel>

      {acting && (
        <NewTask
          fromId={record.id}
          onClose={() => setActing(false)}
          onCreated={(id) => {
            setActing(false);
            router.push({ pathname: '/record/[id]', params: { id } });
          }}
        />
      )}

      {!trashed && <TagsPanel id={record.id} tags={record.tags ?? []} disabled={offline} reload={reload} />}
      <LinksPanel record={record} disabled={offline} reload={reload} />
      {!offline && <RecordHistory id={record.id} />}
      {/* The link holds the record's ID and nothing else about it. */}
      <Button
        label={t(linked ? 'record.linkCopied' : 'action.copyLink')}
        onPress={() => void Clipboard.setStringAsync(`omnethry://record/${record.id}`).then(() => setLinked(true))}
      />
    </>
  );
}
