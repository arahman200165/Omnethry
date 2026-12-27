/** A note being written. It saves as it is typed, and says plainly when it has not. */
import { recordLink } from '@omnethry/contracts/markdown';
import type { NoteSync, NoteText } from '@omnethry/contracts/note-sync';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, View, type TextInputInstance } from 'react-native';
import { t } from '../i18n';
import type { RecordDetail } from '../records/api';
import { RecordPicker } from '../records/record-picker';
import { Body, Button, Field, Panel, Segments, styles } from '../ui';
import { Comparison } from './compare-view';
import { format, formats, insert, linkOpened, type Edited, type Format, type Selection } from './format';
import { History } from './history';
import { MarkdownView } from './markdown-view';
import { noteSessions, untitled, type Session } from './sessions';

const longestBody = 100_000;

const copy = (text: NoteText) => Clipboard.setStringAsync(`${text.title}\n\n${text.body}`);

export function NoteEditor({
  session,
  record,
  offline,
  reload,
  onDiscardNew,
}: {
  session: Session;
  /** Absent while the note does not exist, or the computer cannot be read. */
  record: RecordDetail | null;
  offline: boolean;
  reload: () => void;
  /** A note that was never created has been thrown away. */
  onDiscardNew: () => void;
}) {
  const { sync, noteId } = session;
  const router = useRouter();
  const changes = useSyncExternalStore(
    useCallback((listener: () => void) => sync.subscribe(listener), [sync]),
    () => session.changes,
  );
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  // `replaced` tells whether the text was swapped from outside while the picker was open.
  const [picking, setPicking] = useState<{ replace: Selection; initial: string; replaced: number } | null>(null);
  const [versionName, setVersionName] = useState('');
  const [discarding, setDiscarding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [restored, setRestored] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const cursor = useRef<Selection | null>(null);
  const seen = useRef(sync.version);

  const { state, current } = sync;
  const trashed = !!record?.trashedAt;
  // A task's or project's text is its description, and is called that.
  const describing = record?.kind === 'task' || record?.kind === 'project';
  const unsent = state === 'paused' || state === 'blocked' || state === 'conflict';

  useEffect(() => {
    // After an outage nothing is sent until the owner asks.
    if (offline) sync.pause();
  }, [offline, sync, changes]);

  // What the computer now holds changes the record around the text too.
  useEffect(() => {
    if (seen.current === sync.version) return;
    seen.current = sync.version;
    reload();
  });

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') void sync.flush();
    });
    return () => subscription.remove();
  }, [sync]);

  const edit = (next: Partial<NoteText>) => {
    setRestored(false);
    setCopied(false);
    sync.edit({ ...sync.current, ...next });
    if (offline) sync.pause();
  };

  const selection = (): Selection => {
    const length = sync.current.body.length;
    const { start, end } = cursor.current ?? { start: length, end: length };
    return { start: Math.min(start, length), end: Math.min(end, length) };
  };

  const put = (edited: Edited) => {
    edit({ body: edited.body });
    cursor.current = edited.selection;
    // Once the field holds the new text.
    setTimeout(() => input.current?.setSelection?.(edited.selection.start, edited.selection.end), 0);
  };

  const apply = (kind: Format) => put(format(sync.current.body, selection(), kind));

  const type = (body: string) => {
    const opened = linkOpened(sync.current.body, body);
    edit({ body });
    if (opened !== null && !offline) {
      setPicking({ replace: { start: opened - 2, end: opened }, initial: '', replaced: sync.replaced });
    }
  };

  const openPicker = () => {
    const { start, end } = selection();
    setPicking({ replace: { start, end }, initial: sync.current.body.slice(start, end), replaced: sync.replaced });
  };

  const discard = () => {
    const isNew = sync.version === 0;
    void noteSessions.discard(noteId).then(() => {
      if (isNew) onDiscardNew();
    });
  };

  const why =
    trashed && sync.dirty
      ? t('note.blocked.trashed')
      : current.body.length > longestBody
        ? t('note.blocked.tooLong', { limit: longestBody })
        : state === 'blocked'
          ? t(
              sync.error === 'record.trashed'
                ? 'note.blocked.trashed'
                : sync.error === 'record.not_note'
                  ? 'note.blocked.notNote'
                  : 'note.blocked.other',
            )
          : state === 'paused'
            ? t(
                offline || sync.error === 'host.unreachable'
                  ? 'note.paused.unreachable'
                  : sync.error
                    ? 'note.paused.other'
                    : 'note.paused.draft',
              )
            : null;

  const view = (
    <MarkdownView
      body={current.body}
      links={record?.links?.outgoing ?? []}
      onOpen={(id) => router.push({ pathname: '/record/[id]', params: { id } })}
    />
  );

  // In the trash with nothing unsaved, it is only to be read.
  if (trashed && !sync.dirty) return <Panel>{view}</Panel>;

  return (
    <>
      {state === 'conflict' && sync.theirs && <Collision sync={sync} offline={offline} />}

      <Panel>
        <View accessibilityLiveRegion="polite">
          <Body muted>{t(`note.state.${state}`)}</Body>
        </View>
        {why ? <Body error={state !== 'paused'}>{why}</Body> : null}
        {unsent && sync.dirty && <Body muted>{t('phone.note.draftKept')}</Body>}
        {restored && <Body>{t('history.restored')}</Body>}

        {state !== 'conflict' && (
          <>
            <Field
              label={t('note.title')}
              value={current.title}
              placeholder={untitled(current.body)}
              onChangeText={(title) => edit({ title })}
              maxLength={500}
              autoCorrect
              autoCapitalize="sentences"
            />
            <Segments
              label={`${t('note.write')}, ${t('note.preview')}`}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'write', label: t('note.write') },
                { value: 'preview', label: t('note.preview') },
              ]}
            />
            {mode === 'preview' ? (
              view
            ) : (
              <>
                <View accessibilityLabel={t('note.toolbar')} style={styles.actions}>
                  {formats.map((kind) => (
                    <Button key={kind} label={t(`note.format.${kind}`)} onPress={() => apply(kind)} />
                  ))}
                  <Button label={t('note.format.link')} disabled={offline} onPress={openPicker} />
                </View>
                <Field
                  ref={input}
                  label={t(describing ? 'task.descriptionLabel' : 'note.body')}
                  value={current.body}
                  onChangeText={type}
                  onSelectionChange={(event) => (cursor.current = event.nativeEvent.selection)}
                  multiline
                  autoCorrect
                  autoCapitalize="sentences"
                />
                <Body muted>{t('note.hint.phone')}</Body>
              </>
            )}
          </>
        )}

        <View style={styles.actions}>
          {(state === 'paused' || state === 'blocked') && (
            <Button label={t('note.save')} primary disabled={offline} onPress={() => void sync.save()} />
          )}
          {unsent && (
            <Button
              label={t(copied ? 'note.copied' : 'note.copyDraft')}
              onPress={() => void copy(current).then(() => setCopied(true))}
            />
          )}
          {unsent && !discarding && <Button label={t('note.discard')} onPress={() => setDiscarding(true)} />}
        </View>
        {unsent && discarding && (
          <>
            <Body>{t('note.discardConfirm')}</Body>
            <View style={styles.actions}>
              <Button
                label={t('note.discard')}
                primary
                onPress={() => {
                  setDiscarding(false);
                  discard();
                }}
              />
              <Button label={t('common.cancel')} onPress={() => setDiscarding(false)} />
            </View>
          </>
        )}

        {state !== 'conflict' && (
          <>
            <Field label={t('note.versionName')} value={versionName} onChangeText={setVersionName} maxLength={100} />
            <Button
              label={t('note.saveVersion')}
              disabled={offline || trashed || state === 'saving' || (sync.version === 0 && !sync.dirty)}
              onPress={() =>
                void sync.saveVersion(versionName.trim() || undefined).then(() => {
                  if (sync.state === 'saved') setVersionName('');
                })
              }
            />
          </>
        )}
        {record && sync.version > 0 && (
          <History
            session={session}
            offline={offline}
            restored={() => {
              setRestored(true);
              reload();
            }}
          />
        )}
      </Panel>

      {picking && (
        <RecordPicker
          exclude={noteId}
          initial={picking.initial}
          onClose={() => setPicking(null)}
          onPick={(id, title) => {
            setPicking(null);
            const end = sync.current.body.length;
            const place = picking.replaced === sync.replaced ? picking.replace : { start: end, end };
            put(insert(sync.current.body, place, recordLink(id, title)));
          }}
        />
      )}
    </>
  );
}

/** The note changed elsewhere: both texts, and the owner's choice between them. */
function Collision({ sync, offline }: { sync: NoteSync; offline: boolean }) {
  // A merge is written straight into the editor's text, so that it is kept like any typing.
  // What was there before is remembered, to go back to if the merge is given up.
  const [before, setBefore] = useState<NoteText | null>(null);
  const theirs = sync.theirs!;
  const mine = { title: sync.current.title.trim() || untitled(sync.current.body), body: sync.current.body };

  return (
    <Panel title={t('collision.title')}>
      {before ? (
        <>
          <Field
            label={t('note.title')}
            value={sync.current.title}
            onChangeText={(title) => sync.edit({ ...sync.current, title })}
            maxLength={500}
            autoCorrect
          />
          <Field
            label={t('collision.mergeLabel')}
            value={sync.current.body}
            onChangeText={(body) => sync.edit({ ...sync.current, body })}
            multiline
            autoCorrect
            autoCapitalize="sentences"
          />
          <View style={styles.actions}>
            <Button
              label={t('collision.saveMerged')}
              primary
              disabled={offline}
              onPress={() => void sync.resolve('mine')}
            />
            <Button
              label={t('common.cancel')}
              onPress={() => {
                sync.edit(before);
                setBefore(null);
              }}
            />
          </View>
        </>
      ) : (
        <>
          <Comparison
            before={{ label: t('collision.saved'), title: theirs.title, body: theirs.body }}
            after={{ label: t('collision.mine'), ...mine }}
          />
          <Body muted>{t('collision.savedStays')}</Body>
          <View style={styles.actions}>
            <Button label={t('collision.keepMine')} disabled={offline} onPress={() => void sync.resolve('mine')} />
            <Button label={t('collision.takeSaved')} onPress={() => void sync.resolve('theirs')} />
            <Button
              label={t('collision.merge')}
              onPress={() => {
                sync.edit(mine);
                setBefore(mine);
              }}
            />
          </View>
        </>
      )}
    </Panel>
  );
}
