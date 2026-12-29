/** A note's Markdown drawn with the phone's own text. Nothing is fetched and no markup is run. */
import { parseMarkdown, type Block, type Inline } from '@omnethry/contracts/markdown';
import { fontSize, radius, spacing } from '@omnethry/design';
import { useMemo, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Text } from '../text';
import { t } from '../i18n';
import type { LinkInfo } from '../records/api';
import { linkTitle } from '../records/links-panel';
import { useTheme } from '../theme';
import { Body } from '../ui';

export function MarkdownView({
  body,
  links,
  onOpen,
}: {
  body: string;
  /** What is known about the records the text links to. */
  links: LinkInfo[];
  onOpen: (id: string) => void;
}) {
  const { colors } = useTheme();
  const blocks = useMemo(() => parseMarkdown(body), [body]);
  const text = [own.text, { color: colors.text }];
  const linked = [own.linked, { color: colors.accentText }];

  const web = (href: string, children: ReactNode, key: number) => (
    <Text
      key={key}
      accessibilityRole="link"
      style={linked}
      // Only web and mail addresses get this far.
      onPress={() => void Linking.openURL(href).catch(() => undefined)}
    >
      {children}
    </Text>
  );

  const inline = (items: Inline[]): ReactNode =>
    items.map((item, index) => {
      switch (item.type) {
        case 'text':
          return item.text;
        case 'break':
          return '\n';
        case 'code':
          return (
            <Text key={index} style={[own.code, { backgroundColor: colors.surfaceRaised }]}>
              {item.text}
            </Text>
          );
        case 'emphasis':
        case 'strong':
        case 'strike':
          return (
            <Text key={index} style={own[item.type]}>
              {inline(item.children)}
            </Text>
          );
        case 'link':
          return web(item.href, inline(item.children), index);
        case 'image': {
          const name = t('note.image', { description: item.alt });
          return item.href ? web(item.href, name, index) : name;
        }
        case 'record': {
          const known = links.find((link) => link.id === item.id);
          const open = !known || known.state === 'active' || known.state === 'trashed';
          const label = !known
            ? item.label
            : known.state === 'active' && !item.follows
              ? item.label
              : linkTitle(known, item.label);
          return (
            <Text
              key={index}
              accessibilityRole={open ? 'link' : undefined}
              style={open ? linked : { color: colors.textMuted }}
              onPress={open ? () => onOpen(item.id) : undefined}
            >
              {label}
            </Text>
          );
        }
      }
    });

  const block = (item: Block, key: number): ReactNode => {
    switch (item.type) {
      case 'paragraph':
        return (
          <Text key={key} selectable style={text}>
            {inline(item.children)}
          </Text>
        );
      case 'heading':
        return (
          <Text key={key} selectable accessibilityRole="header" style={[...text, own.heading]}>
            {inline(item.children)}
          </Text>
        );
      case 'code':
        return (
          <View key={key} style={[own.block, { backgroundColor: colors.surfaceRaised }]}>
            <Text selectable style={[...text, own.code]}>
              {item.text}
            </Text>
          </View>
        );
      case 'quote':
        return (
          <View key={key} style={[own.quote, { borderColor: colors.borderStrong }]}>
            {item.children.map(block)}
          </View>
        );
      case 'list':
        return (
          <View key={key} style={own.list}>
            {item.items.map((entry, index) => (
              <View key={index} style={own.item}>
                <Text
                  accessibilityLabel={
                    entry.checked === undefined ? undefined : t(entry.checked ? 'note.task.done' : 'note.task.open')
                  }
                  style={text}
                >
                  {entry.checked !== undefined
                    ? entry.checked
                      ? '☑'
                      : '☐'
                    : item.ordered
                      ? `${item.start + index}.`
                      : '•'}
                </Text>
                <View style={own.itemBody}>{entry.children.map(block)}</View>
              </View>
            ))}
          </View>
        );
      case 'table':
        return (
          <View key={key} style={[own.table, { borderColor: colors.border }]}>
            {[item.header, ...item.rows].map((cells, row) => (
              <View key={row} style={[own.cells, { borderColor: colors.border }]}>
                {cells.map((cell, index) => (
                  <Text key={index} selectable style={[...text, own.cell, row === 0 && own.strong]}>
                    {inline(cell)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        );
      case 'rule':
        return <View key={key} style={[own.rule, { backgroundColor: colors.borderStrong }]} />;
    }
  };

  if (blocks.length === 0) return <Body muted>{t('note.empty')}</Body>;
  return <View style={own.all}>{blocks.map(block)}</View>;
}

const own = StyleSheet.create({
  all: { gap: spacing.m },
  text: { fontSize: fontSize.body },
  heading: { fontSize: fontSize.title, fontWeight: 'bold' },
  emphasis: { fontStyle: 'italic' },
  strong: { fontWeight: 'bold' },
  strike: { textDecorationLine: 'line-through' },
  linked: { textDecorationLine: 'underline' },
  code: { fontFamily: 'monospace' },
  block: { padding: spacing.m, borderRadius: radius.control },
  quote: { gap: spacing.s, paddingStart: spacing.m, borderStartWidth: 3 },
  list: { gap: spacing.xs },
  item: { flexDirection: 'row', gap: spacing.s },
  itemBody: { flex: 1, gap: spacing.xs },
  table: { borderWidth: 1 },
  cells: { flexDirection: 'row', borderBottomWidth: 1 },
  cell: { flex: 1, padding: spacing.xs },
  rule: { height: 1 },
});
