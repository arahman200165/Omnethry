import { decideProject } from '@omnethry/contracts/planning';
import type { MessageKey, MessageValues } from '@omnethry/design';
import { fontSize, radius, spacing } from '@omnethry/design';
import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useDevice } from '../device/context';
import type { CommandReceipt, HostLink } from '../device/link';
import { describe } from '../errors';
import { useOwner } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Button } from '../ui';
import { day } from './dates';
import { usePlanningPrompts } from './planning-prompts';

/** What the owner was looking at when they asked for a change. */
export interface Target {
  id: string;
  revision: number;
}

interface Notice {
  text: string;
  failed?: boolean;
  undo?: () => Promise<void>;
}

/** Says what a change did, and how to put it back. */
export type Say = (notice: Notice) => void;

interface Triage {
  notice: Notice | null;
  busy: boolean;
  dismiss(): void;
  /**
   * One change at a time, with what it says about itself. A refusal is explained; returning false
   * says the owner turned back, and nothing is said.
   */
  perform(work: (say: Say) => Promise<boolean | void>): Promise<boolean>;
  file(target: Target): Promise<boolean>;
  reopen(target: Target): Promise<boolean>;
  defer(target: Target, until: string | null, before: string | null): Promise<boolean>;
  convert(target: Target, to: string, from: string): Promise<boolean>;
  rename(target: Target, title: string, before: string): Promise<boolean>;
  archive(target: Target): Promise<boolean>;
  unarchive(target: Target): Promise<boolean>;
  trash(target: Target): Promise<boolean>;
  restore(target: Target): Promise<boolean>;
  setSensitivity(target: Target, level: string, before: string): Promise<boolean>;
  /** One command for many records. Undo covers those it changed. */
  bulk(action: BulkAction, targets: Target[], extra?: { until?: string; tag?: string }): Promise<boolean>;
}

export type BulkAction = 'archive' | 'defer' | 'tag' | 'untag';

const inverses = { archive: 'unarchive', defer: 'defer', tag: 'untag', untag: 'tag' } as const;

const TriageContext = createContext<Triage | null>(null);

export function explain(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  // The owner turned back when asked to approve, which needs no explaining.
  if (code === 'auth.cancelled') return '';
  if (code === 'revision_conflict') return t('error.changedElsewhere');
  if (code === 'record.trashed') return t('phone.error.recordTrashed');
  if (code && ['inbox.none', 'inbox.closed', 'record.not_convertible', 'record.read_only'].includes(code)) {
    return t('phone.error.recordState');
  }
  return describe(error);
}

/**
 * The changes the owner makes to what is in front of them. They go straight to the computer and are
 * never queued. Each can be undone until the next one, and a change made elsewhere is not overwritten.
 */
export function TriageProvider({ children }: { children: ReactNode }) {
  const { link } = useDevice();
  const owner = useOwner();
  // Said about one pairing: nothing from an earlier one can be undone.
  const [said, setSaid] = useState<{ link: HostLink | null; notice: Notice } | null>(null);
  const notice = said && said.link === link ? said.notice : null;
  const setNotice = useCallback((next: Notice | null) => setSaid(next && { link, notice: next }), [link]);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const ask = usePlanningPrompts();

  const attempt = useCallback(
    async (work: () => Promise<boolean | void>): Promise<boolean> => {
      if (working.current) return false;
      working.current = true;
      setBusy(true);
      setNotice(null);
      try {
        return (await work()) !== false;
      } catch (error) {
        const text = explain(error);
        setNotice(text ? { text, failed: true } : null);
        return false;
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [setNotice],
  );

  const value = useMemo<Triage>(() => {
    const send = (type: string, payload: unknown, target?: Target): Promise<CommandReceipt> =>
      link!.command(type, payload, { subjectId: target?.id, expectedRevision: target?.revision });

    const undoing = (work: () => Promise<unknown>) => async () => {
      await attempt(async () => {
        await work();
        setNotice({ text: t('done.undone') });
      });
    };

    const run = (
      target: Target,
      type: string,
      payload: object,
      done: MessageKey,
      inverse: [string, object],
      values?: MessageValues,
    ) =>
      attempt(async () => {
        const receipt = await send(type, payload, target);
        const changed = { id: target.id, revision: receipt.revision ?? target.revision };
        setNotice({ text: t(done, values), undo: undoing(() => send(inverse[0], inverse[1], changed)) });
      });

    // A project with open tasks is not put away without saying what becomes of them.
    const away = async (target: Target, how: 'archive' | 'trash', inverse: string) => {
      const type = how === 'trash' ? 'record.trash' : 'record.archive';
      return attempt(async () => {
        try {
          const receipt = await send(type, {}, target);
          const changed = { id: target.id, revision: receipt.revision ?? target.revision };
          setNotice({
            text: t(how === 'trash' ? 'done.trashed' : 'done.archived'),
            undo: undoing(() => send(inverse, {}, changed)),
          });
          return true;
        } catch (error) {
          if ((error as { code?: string }).code !== 'project.has_open_tasks') throw error;
          const choice = await ask.openTasks(target.id, how);
          if (!choice) return false;
          const done = await decideProject(
            target.id,
            how,
            { how, ...choice },
            (body) => send('project.put_away', body, target),
            ask,
          );
          if (!done) return false;
          // What happened to its tasks cannot be taken back with one command.
          setNotice({ text: t(how === 'trash' ? 'done.trashed' : 'done.archived') });
          return true;
        }
      });
    };

    return {
      notice,
      busy,
      dismiss: () => setNotice(null),
      perform: (work) => attempt(() => work(setNotice)),
      file: (target) => run(target, 'inbox.file', {}, 'done.filed', ['inbox.reopen', {}]),
      reopen: (target) => run(target, 'inbox.reopen', {}, 'done.reopened', ['inbox.file', {}]),
      defer: (target, until, before) =>
        run(
          target,
          'inbox.defer',
          { until },
          until ? 'done.deferred' : 'done.undeferred',
          ['inbox.defer', { until: before }],
          until ? { date: day(until, owner?.region) } : undefined,
        ),
      convert: (target, to, from) =>
        run(target, 'record.convert', { to }, 'done.converted', ['record.convert', { to: from }]),
      rename: (target, title, before) =>
        run(target, 'record.rename', { title }, 'record.renamed', ['record.rename', { title: before }]),
      archive: (target) => away(target, 'archive', 'record.unarchive'),
      unarchive: (target) => run(target, 'record.unarchive', {}, 'done.unarchived', ['record.archive', {}]),
      trash: (target) => away(target, 'trash', 'record.restore'),
      restore: (target) => run(target, 'record.restore', {}, 'done.restored', ['record.trash', {}]),
      setSensitivity: (target, level, before) =>
        attempt(async () => {
          const receipt = await send('record.set_sensitivity', { sensitivity: level }, target);
          const changed = { id: target.id, revision: receipt.revision ?? target.revision };
          setNotice({
            text: t('sensitivity.done'),
            // What was just restricted may be out of reach, and could not be changed back from here.
            undo:
              level === 'restricted'
                ? undefined
                : undoing(() => send('record.set_sensitivity', { sensitivity: before }, changed)),
          });
        }),
      bulk: (action, targets, { until, tag } = {}) =>
        attempt(async () => {
          const receipt = await send('record.bulk', {
            action,
            items: targets.map(({ id, revision }) => ({ id, revision, until })),
            tag,
          });
          const items = receipt.items ?? [];
          const changed = items.filter((item) => item.outcome === 'changed');
          const skipped = items.filter((item) => item.outcome === 'conflict' || item.outcome === 'missing').length;
          // A project with open tasks is not archived here: it asks what becomes of them.
          const refused = items.filter((item) => item.outcome === 'refused').length;
          const back = changed.map((item) => ({
            id: item.id,
            revision: item.revision!,
            until: action === 'defer' ? (item.previousUntil ?? null) : undefined,
          }));
          setNotice({
            text: refused
              ? t('phone.bulk.resultRefused', { changed: changed.length, refused: refused + skipped })
              : skipped
                ? t('phone.bulk.resultSkipped', { changed: changed.length, skipped })
                : t('phone.bulk.result', { changed: changed.length }),
            undo:
              changed.length === 0
                ? undefined
                : undoing(() => send('record.bulk', { action: inverses[action], items: back, tag })),
          });
        }),
    };
  }, [link, owner, notice, setNotice, busy, attempt, ask]);

  return <TriageContext value={value}>{children}</TriageContext>;
}

export function useTriage(): Triage {
  const triage = use(TriageContext);
  if (!triage) throw new Error('TriageProvider is missing.');
  return triage;
}

/** What the last change did, and how to put it back. */
export function UndoBar() {
  const { notice, busy, dismiss } = useTriage();
  const { colors } = useTheme();
  if (!notice) return null;

  return (
    <View style={[styles.bar, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong }]}>
      <Text
        accessibilityLiveRegion="polite"
        accessibilityRole={notice.failed ? 'alert' : undefined}
        style={[styles.text, { color: notice.failed ? colors.danger : colors.text }]}
      >
        {notice.text}
      </Text>
      {notice.undo && <Button label={t('undo.action')} disabled={busy} onPress={() => void notice.undo!()} />}
      <Button label={t('undo.dismiss')} onPress={dismiss} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.s,
    padding: spacing.m,
    margin: spacing.s,
    borderWidth: 1,
    borderRadius: radius.panel,
  },
  text: { flexGrow: 1, flexShrink: 1, fontSize: fontSize.body },
});
