/** Finds a record to link to by its title, or makes a note with that title. */
import { fontSize, radius, spacing, touchTarget } from '@omnethry/design';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { describe } from '../errors';
import { t } from '../i18n';
import { useTheme } from '../theme';
import { Body, Button, Field, Sheet } from '../ui';
import { lookupRecords } from './api';
import { tagsForNew, useLens } from './lens';
import { kindLabel } from './record-row';
import { useChange } from './use-change';

/** Waits for a pause in typing before asking. */
const delayMs = 200;

export function RecordPicker({
  exclude,
  initial = '',
  header,
  onPick,
  onClose,
}: {
  exclude?: string;
  initial?: string;
  header?: ReactNode;
  onPick: (id: string, title: string) => void;
  onClose: () => void;
}) {
  const { link, host } = useDevice();
  const { colors } = useTheme();
  const { lens } = useLens();
  const { busy, error, run } = useChange();
  const [query, setQuery] = useState(initial);
  const [found, setFound] = useState<{ query: string; items: { id: string; title: string; kind: string }[] } | null>(
    null,
  );
  const [failed, setFailed] = useState('');
  const offline = host !== 'ready' && host !== 'checking';
  const title = query.trim();

  useEffect(() => {
    if (!link) return;
    let current = true;
    const timer = setTimeout(() => {
      lookupRecords(link, title, exclude, lens)
        .then((result) => {
          if (!current) return;
          setFound({ query: title, items: result.items });
          setFailed('');
        })
        .catch((failure: unknown) => current && setFailed(describe(failure)));
    }, delayMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [link, title, exclude, lens]);

  const create = () =>
    void run(async () => {
      const id = native.randomUuid();
      const tags = await tagsForNew(link!, lens);
      await link!.command('note.create', { title, body: '', editorId: native.randomUuid(), tags }, { subjectId: id });
      onPick(id, title);
    });

  return (
    <Sheet title={t('picker.title')} onClose={onClose}>
      {header}
      <Field label={t('picker.search')} value={query} onChangeText={setQuery} maxLength={500} autoFocus />
      <View accessibilityLabel={t('picker.results')} style={own.results}>
        {found?.items.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            disabled={busy}
            onPress={() => onPick(item.id, item.title)}
            style={[own.result, { borderColor: colors.border }]}
          >
            <Text style={[own.title, { color: colors.text }]}>{item.title}</Text>
            <Text style={[own.kind, { color: colors.textMuted }]}>{t(kindLabel(item.kind))}</Text>
          </Pressable>
        ))}
      </View>
      {found && found.query === title && title && found.items.length === 0 && <Body muted>{t('picker.empty')}</Body>}
      {failed || error ? <Body error>{error || failed}</Body> : null}
      {title ? <Button label={t('picker.create', { title })} disabled={busy || offline} onPress={create} /> : null}
      <Button label={t('common.cancel')} onPress={onClose} />
    </Sheet>
  );
}

const own = StyleSheet.create({
  results: { gap: spacing.xs },
  result: {
    minHeight: touchTarget,
    justifyContent: 'center',
    padding: spacing.s,
    borderWidth: 1,
    borderRadius: radius.control,
  },
  title: { fontSize: fontSize.body },
  kind: { fontSize: fontSize.small },
});
