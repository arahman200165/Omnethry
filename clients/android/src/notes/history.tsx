/** Earlier versions of a note: compared with what is on screen, and restored. */
import type { components } from '@omnethry/contracts';
import { useState } from 'react';
import { View } from 'react-native';
import { useDevice } from '../device/context';
import { describe } from '../errors';
import { useFormat } from '../format';
import { t } from '../i18n';
import { fetchRevision, fetchRevisions } from '../records/api';
import { useChange } from '../records/use-change';
import { Body, Button, Panel, Sheet, styles } from '../ui';
import { Comparison } from './compare-view';
import type { Session } from './sessions';

type Summary = components['schemas']['NoteRevisionSummary'];
type Detail = components['schemas']['NoteRevisionDetail'];

export function History({ session, offline, restored }: { session: Session; offline: boolean; restored: () => void }) {
  const { link } = useDevice();
  const format = useFormat();
  const { busy, error, run, clear } = useChange();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<{ items: Summary[]; next: string | null; oldest: string | null } | null>(null);
  const [chosen, setChosen] = useState<Detail | null>(null);
  const [failed, setFailed] = useState('');
  const { sync, noteId } = session;

  const load = (cursor?: string) =>
    void fetchRevisions(link!, noteId, cursor)
      .then((page) => {
        setList((before) => ({
          items: cursor && before ? [...before.items, ...page.items] : page.items,
          next: page.nextCursor ?? null,
          oldest: page.oldest ?? null,
        }));
        setFailed('');
      })
      .catch((failure: unknown) => setFailed(describe(failure)));

  const show = () => {
    setList(null);
    setChosen(null);
    setFailed('');
    clear();
    setOpen(true);
    load();
  };

  const choose = (revisionId: string) =>
    void fetchRevision(link!, noteId, revisionId)
      .then((found) => {
        setChosen(found);
        setFailed('');
      })
      .catch((failure: unknown) => setFailed(describe(failure)));

  const restore = async (revision: Detail) => {
    const done = await run(() =>
      link!.command('note.restore', { revisionId: revision.id, baseVersion: sync.version }, { subjectId: noteId }),
    );
    if (!done) return;
    setOpen(false);
    restored();
  };

  return (
    <>
      <Button label={t('history.show')} disabled={offline} onPress={show} />
      {open && (
        <Sheet title={t('history.title')} onClose={() => setOpen(false)}>
          {chosen ? (
            <>
              <Body>{t('history.compareWith', { when: format(chosen.at) })}</Body>
              <Comparison
                before={{ label: t('history.earlier'), title: chosen.title, body: chosen.body }}
                after={{ label: t('history.current'), ...sync.current }}
              />
              {sync.dirty && <Body muted>{t('history.saveFirst')}</Body>}
              <Button
                label={t('history.restore')}
                primary
                disabled={busy || offline || sync.dirty}
                onPress={() => void restore(chosen)}
              />
              <Button label={t('note.back')} onPress={() => setChosen(null)} />
            </>
          ) : (
            <>
              {!list && !failed && <Body muted>{t('common.loading')}</Body>}
              {list?.items.length === 0 && <Body muted>{t('history.empty')}</Body>}
              {list?.oldest ? <Body muted>{t('history.kept', { when: format(list.oldest) })}</Body> : null}
              {list?.items.map((item) => (
                <Panel key={item.id}>
                  <View style={styles.field}>
                    <Body>{t('history.version', { when: format(item.at) })}</Body>
                    {item.name ? <Body>{item.name}</Body> : null}
                    <Body muted>{item.title}</Body>
                  </View>
                  <Button
                    label={t('history.compare')}
                    accessibilityLabel={t('history.compareWith', { when: format(item.at) })}
                    onPress={() => choose(item.id)}
                  />
                </Panel>
              ))}
              {list?.next && <Button label={t('list.loadMore')} onPress={() => load(list.next!)} />}
            </>
          )}
          {failed || error ? <Body error>{error || failed}</Body> : null}
          <Button label={t('history.close')} onPress={() => setOpen(false)} />
        </Sheet>
      )}
    </>
  );
}
