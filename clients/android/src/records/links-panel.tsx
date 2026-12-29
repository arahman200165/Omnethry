/** How a record is related to others, both ways, and the adding and removing of relations. */
import { isMessageKey, spacing, fontSize, touchTarget, type MessageKey } from '@omnethry/design';
import { ApiError } from '@omnethry/contracts';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useDevice } from '../device/context';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Panel, Select, styles } from '../ui';
import { fetchRecord, type LinkInfo, type RecordDetail } from './api';
import { useLens } from './lens';
import { RecordPicker } from './record-picker';
import { useChange } from './use-change';

export const predicates = [
  'references',
  'part-of',
  'supports',
  'depends-on',
  'documents',
  'paid-by',
  'located-in',
  'derived-from',
  'supersedes',
] as const;

function relation(predicate: string, inverse: boolean): string {
  const key = `relation.${predicate}${inverse ? '.inverse' : ''}`;
  // A newer computer may know a relation this phone does not.
  return isMessageKey(key) ? t(key as MessageKey) : predicate;
}

/** What to call the other end, which may no longer be something that can be shown. */
export function linkTitle(link: LinkInfo, label?: string): string {
  if (link.state === 'hidden') return t('links.hidden');
  if (link.state === 'missing') return t('links.missing');
  const title = link.title ?? label ?? '';
  return link.state === 'trashed' ? t('links.trashed', { title }) : title;
}

export function LinksPanel({
  record,
  disabled,
  reload,
}: {
  record: RecordDetail;
  disabled: boolean;
  reload: () => void;
}) {
  const { link } = useDevice();
  const router = useRouter();
  const { colors } = useTheme();
  const { lens } = useLens();
  const { busy, error, run, clear } = useChange();
  const [adding, setAdding] = useState(false);
  const [predicate, setPredicate] = useState<string>(predicates[0]);
  const [showAll, setShowAll] = useState(false);
  const [cycle, setCycle] = useState('');
  const trashed = !!record.trashedAt;
  const { outgoing = [], incoming = [] } = record.links ?? {};
  const shown = lens && !showAll ? incoming.filter((item) => item.lenses.includes(lens)) : incoming;
  const hidden = incoming.length - shown.length;

  // The way round that the computer refused to close, in titles where they can be read.
  const explainCycle = async (ids: string[]) => {
    const titles = await Promise.all(
      ids.slice(0, 10).map((id) =>
        id === record.id
          ? record.title
          : fetchRecord(link!, id)
              .then((found) => found.title)
              .catch(() => t('links.hidden')),
      ),
    );
    setCycle(t('links.cycle', { path: titles.join(' → ') }));
  };

  const change = async (type: 'relation.add' | 'relation.remove', from: string, payload: object) => {
    setCycle('');
    const done = await run(async () => {
      try {
        await link!.command(type, payload, { subjectId: from });
      } catch (failure) {
        if (!(failure instanceof ApiError) || failure.code !== 'relation.cycle') throw failure;
        await explainCycle(failure.path);
      }
    });
    if (done) reload();
  };

  const row = (item: LinkInfo, inverse: boolean) => {
    const name = linkTitle(item);
    const words = relation(item.predicate, inverse);
    const open = item.state === 'active' || item.state === 'trashed';
    return (
      <View key={`${inverse}:${item.id}:${item.predicate}:${item.origin}`} style={own.row}>
        <Pressable
          accessibilityRole={open ? 'link' : undefined}
          accessibilityLabel={`${words}: ${name}`}
          disabled={!open}
          onPress={() => router.push({ pathname: '/record/[id]', params: { id: item.id } })}
          style={own.words}
        >
          <Text style={[own.meta, { color: colors.textMuted }]}>
            {[words, item.origin === 'text' ? t('links.inText') : null].filter(Boolean).join(' · ')}
          </Text>
          <Text style={[own.title, { color: open ? colors.accentText : colors.textMuted }]}>{name}</Text>
        </Pressable>
        {/* A link written in the text is removed by editing the text. */}
        {item.origin === 'manual' && !trashed && (
          <Button
            label={t('links.remove')}
            accessibilityLabel={t('links.removeOne', { title: name })}
            disabled={disabled || busy}
            onPress={() =>
              void change('relation.remove', inverse ? item.id : record.id, {
                predicate: item.predicate,
                toId: inverse ? record.id : item.id,
              })
            }
          />
        )}
      </View>
    );
  };

  return (
    <Panel title={t('links.title')}>
      {outgoing.length === 0 && incoming.length === 0 && <Body muted>{t('links.none')}</Body>}
      {outgoing.length > 0 && <Body muted>{t('links.outgoing')}</Body>}
      {outgoing.map((item) => row(item, false))}
      {shown.length > 0 && <Body muted>{t('links.incoming')}</Body>}
      {shown.map((item) => row(item, true))}
      {hidden > 0 && (
        <View style={styles.actions}>
          <Body muted>{t('phone.links.hiddenByLens', { count: hidden })}</Body>
          <Button label={t('links.showAll')} onPress={() => setShowAll(true)} />
        </View>
      )}
      {!trashed && (
        <Button
          label={t('links.add')}
          disabled={disabled || busy}
          onPress={() => {
            clear();
            setCycle('');
            setAdding(true);
          }}
        />
      )}
      {cycle ? <Body error>{cycle}</Body> : null}
      {error ? <Body error>{error}</Body> : null}
      {adding && (
        <RecordPicker
          exclude={record.id}
          header={
            <Select
              label={t('links.type')}
              value={predicate}
              onChange={setPredicate}
              options={predicates.map((value) => ({ value, label: relation(value, false) }))}
            />
          }
          onClose={() => setAdding(false)}
          onPick={(toId) => {
            setAdding(false);
            void change('relation.add', record.id, { predicate, toId });
          }}
        />
      )}
    </Panel>
  );
}

const own = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.s },
  words: { flex: 1, minHeight: touchTarget, justifyContent: 'center' },
  meta: { fontSize: fontSize.small },
  title: { fontSize: fontSize.body },
});
