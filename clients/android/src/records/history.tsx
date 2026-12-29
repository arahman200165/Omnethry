import { hiddenRecordKey, historyActionKey, receivedLater, type HistoryEntry } from '@omnethry/contracts/history';
import { fontSize, isMessageKey, spacing, touchTarget, type MessageKey } from '@omnethry/design';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useDevice, useFollow } from '../device/context';
import { describe } from '../errors';
import { useFormat } from '../format';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel } from '../ui';
import { fetchRecordHistory } from './api';
import { kindLabel } from './record-row';

/** A message that may name an action this version does not know. */
const known = (key: string, otherwise: MessageKey) => t(isMessageKey(key) ? key : otherwise);

/** One thing that happened. It names actions and records, never what a value was. */
export function HistoryRowView({ entry, showRecord }: { entry: HistoryEntry; showRecord: boolean }) {
  const router = useRouter();
  const { colors } = useTheme();
  const format = useFormat();
  const open = (id: string) => router.push({ pathname: '/record/[id]', params: { id } });
  const count = Number(entry.count);
  const device =
    entry.device.type === 'phone'
      ? (entry.device.name ?? t('history.device.phone'))
      : t(entry.device.type === 'browser' ? 'history.device.browser' : 'history.device.host');

  const link = (id: string, label: string) => (
    <Pressable key={id} accessibilityRole="link" onPress={() => open(id)} style={own.link}>
      <Text style={[own.text, { color: colors.accentText }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={[own.row, { borderColor: colors.border }]}>
      <Text style={[own.text, own.what, { color: colors.text }]}>
        {known(historyActionKey(entry), 'history.action.other')}
        {count > 1 ? ` · ${t('phone.history.times', { count })}` : ''}
      </Text>
      {entry.references.map((reference) =>
        reference.type === 'record' ? (
          reference.title ? (
            link(reference.id, reference.title)
          ) : (
            <Body key={reference.id} muted>
              {t('history.hiddenRecord')}
            </Body>
          )
        ) : reference.type === 'file' ? (
          reference.title ? (
            <Body key={reference.id} muted>
              {reference.title}
            </Body>
          ) : null
        ) : reference.type === 'tag' ? (
          <Body key={reference.id} muted>
            {reference.title ?? t('history.removedTag')}
          </Body>
        ) : null,
      )}
      {showRecord &&
        (entry.title ? (
          link(entry.recordId, entry.kind ? `${entry.title} · ${t(kindLabel(entry.kind))}` : entry.title)
        ) : (
          <Body muted>{t(hiddenRecordKey(entry.state))}</Body>
        ))}
      <Text style={[own.meta, { color: colors.textMuted }]}>
        {[
          format(entry.at),
          device,
          receivedLater(entry) ? t('history.receivedLater', { when: format(entry.recordedAt) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    </View>
  );
}

/** One record's history, read only when it is asked for. */
export function RecordHistory({ id }: { id: string }) {
  const { link } = useDevice();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);

  const read = (cursor?: string) => {
    if (!link) return;
    const mine = ++request.current;
    void fetchRecordHistory(link, id, cursor)
      .then((page) => {
        if (mine !== request.current) return;
        setEntries((old) => (cursor && old ? [...old, ...page.items] : page.items));
        setNext(page.nextCursor ?? null);
        setError('');
      })
      .catch((failure: unknown) => {
        if (mine === request.current) setError(describe(failure));
      });
  };

  useFollow(['record'], () => {
    if (open) read();
  });

  return (
    <Panel title={t('history.record')}>
      {!open ? (
        <Button
          label={t('phone.history.show')}
          onPress={() => {
            setOpen(true);
            read();
          }}
        />
      ) : (
        <>
          {error ? <Body error>{error}</Body> : null}
          {!entries && !error ? <Body muted>{t('common.loading')}</Body> : null}
          {entries?.map((entry) => (
            <HistoryRowView key={entry.id} entry={entry} showRecord={false} />
          ))}
          {next ? <Button label={t('list.loadMore')} onPress={() => read(next)} /> : null}
        </>
      )}
    </Panel>
  );
}

const own = StyleSheet.create({
  row: { gap: spacing.xs, paddingBottom: spacing.s, borderBottomWidth: 1 },
  what: { fontWeight: '600' },
  text: { fontSize: fontSize.body },
  meta: { fontSize: fontSize.small },
  link: { minHeight: touchTarget, justifyContent: 'center' },
});
