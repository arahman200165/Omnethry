import { fontSize, spacing, touchTarget, type IconName, type MessageKey } from '@omnethry/design';
import { Tabs } from 'expo-router/js-tabs';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HostIndicator } from '../../host-status';
import { t } from '../../i18n';
import { Icon } from '../../icon';
import { useTheme } from '../../theme';
import { useHeader } from '../../use-header';

const tabs: { name: string; icon: IconName; label: MessageKey }[] = [
  { name: 'index', icon: 'today', label: 'nav.today' },
  { name: 'inbox', icon: 'inbox', label: 'nav.inbox' },
  { name: 'library', icon: 'library', label: 'nav.library' },
  { name: 'more', icon: 'more', label: 'nav.more' },
];

export default function TabsLayout() {
  const { colors } = useTheme();
  const header = useHeader();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  // Room for the icon and a label that grows with the system text size.
  const tabBarHeight = touchTarget + spacing.xs + fontSize.small * fontScale + insets.bottom;

  return (
    <Tabs
      screenOptions={{
        ...header,
        headerRight: () => <HostIndicator />,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, height: tabBarHeight },
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarActiveBackgroundColor: colors.surfaceRaised,
        tabBarLabelStyle: { fontSize: fontSize.small },
      }}
    >
      {tabs.map(({ name, icon, label }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: t(label),
            // More has its own stack, which draws its own headers.
            headerShown: name !== 'more',
            tabBarIcon: () => <Icon name={icon} color={colors[icon]} />,
          }}
        />
      ))}
    </Tabs>
  );
}
