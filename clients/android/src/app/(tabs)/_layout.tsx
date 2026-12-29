import { fontFamily, fontSize, spacing, touchTarget, type IconName, type MessageKey } from '@omnethry/design';
import { Tabs } from 'expo-router/js-tabs';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Composer } from '../../capture/composer';
import { AddButton } from '../../capture/composer-context';
import { HostIndicator } from '../../host-status';
import { t } from '../../i18n';
import { Icon } from '../../icon';
import { useInboxCount } from '../../records/use-inbox-count';
import { useTheme } from '../../theme';
import { useDueCount } from '../../today/use-due-count';
import { useHeader } from '../../use-header';

type TabIcon = Extract<IconName, 'today' | 'inbox' | 'library' | 'more'>;

const tabs: { name: string; icon: TabIcon; label: MessageKey }[] = [
  { name: 'index', icon: 'today', label: 'nav.today' },
  { name: 'inbox', icon: 'inbox', label: 'nav.inbox' },
  { name: 'library', icon: 'library', label: 'nav.library' },
  { name: 'more', icon: 'more', label: 'nav.more' },
];

/** Half the room left in the middle of the bar for the capture button. */
const gap = 36;

export default function TabsLayout() {
  const { colors } = useTheme();
  const header = useHeader();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const due = useDueCount();
  const inbox = useInboxCount();
  // Room for the icon and a label that grows with the system text size.
  const tabBarHeight = Math.max(72, touchTarget + spacing.m + fontSize.caption * fontScale) + insets.bottom;

  return (
    <Composer bar={tabBarHeight} inset={insets.bottom}>
      <Tabs
        screenOptions={{
          ...header,
          headerRight: () => (
            <View style={own.actions}>
              <HostIndicator />
              <AddButton />
            </View>
          ),
          tabBarStyle: {
            backgroundColor: colors.rail,
            borderTopColor: colors.border,
            height: tabBarHeight,
            paddingTop: spacing.s,
          },
          tabBarActiveTintColor: colors.text,
          tabBarInactiveTintColor: colors.textMuted,
          tabBarLabelStyle: { fontSize: fontSize.caption, fontFamily: fontFamily.body, fontWeight: '600' },
          tabBarBadgeStyle: { backgroundColor: colors.coral, color: colors.canvas, fontFamily: fontFamily.body },
        }}
      >
        {tabs.map(({ name, icon, label }) => (
          <Tabs.Screen
            key={name}
            name={name}
            options={{
              title: t(label),
              // Today draws its own header, and More has its own stack, which draws its headers.
              headerShown: name !== 'more' && name !== 'index',
              tabBarItemStyle: name === 'inbox' ? { marginEnd: gap } : name === 'library' ? { marginStart: gap } : {},
              tabBarIcon: ({ color }) => <Icon name={icon} color={String(color)} />,
              tabBarBadge: name === 'index' && due ? due : name === 'inbox' ? inbox : undefined,
              tabBarAccessibilityLabel:
                name === 'index' && due
                  ? `${t(label)}. ${t('phone.today.dueCount', { count: due })}`
                  : name === 'inbox' && inbox
                    ? t('phone.today.inbox', { count: inbox })
                    : undefined,
            }}
          />
        ))}
      </Tabs>
    </Composer>
  );
}

const own = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.s, paddingEnd: spacing.m },
});
